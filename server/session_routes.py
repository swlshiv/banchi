"""The Session button's routes: `GET /session`, `POST /session/save` and `POST /session/undo`.

They do what `./banchi session` does (`cli/cmd_session.py`) from a press, through the same
functions in `server/tcg_session.py`: read the sign-in Chrome holds, check it at both TCGplayer
hosts, write it to `.env`, record when.

SAVE AND UNDO ANSWER ON THE MAC ONLY (`on_mac`). The Keychain asks the Mac's own screen, and a
sign-in is not something another device on the network may replace. The check runs before any
read of Chrome or the clipboard.

A CHROME PRESS NEVER FALLS BACK TO THE CLIPBOARD, which is where this differs from the command:
the Mac's clipboard can hold another account's sign-in. `{"source": "clipboard"}` is its own press.

NO COOKIE VALUE IS IN ANY ANSWER OR LOG LINE. A refusal carries a sentence written here or in
`server/tcg_session.py`, and an unexpected exception gives its class name in `data`, never its text.

THE UNDO SLOT IS THIS PROCESS'S MEMORY (`CaptureServer.session_undo`). It holds the `.env` bytes
the last new sign-in replaced, so it is written to no file, works once, and goes with a restart. A
press that repeats the saved sign-in keeps the slot, or Undo would put back what is already there.
"""

from __future__ import annotations

import contextlib
import ctypes
import ipaddress
import socket
import sys
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from typing import Iterator, NamedTuple, Optional, Sequence, Tuple
from urllib.parse import urlsplit

import envfile
from server import portal_http, tcg_session
from server.refusal import BadRequest

SOURCES = ("chrome", "clipboard")

_LOOPBACK_PEERS = ("127.0.0.1", "::1", "::ffff:127.0.0.1")
_LOOPBACK_NAMES = ("localhost", "127.0.0.1", "::1")
_FORWARDED = (
    "Forwarded",
    "Via",
    "X-Forwarded-For",
    "X-Forwarded-Host",
    "X-Forwarded-Proto",
    "X-Real-IP",
    "CF-Connecting-IP",
    "True-Client-IP",
    "X-Client-IP",
)

#: One press at a time: a second one would ask the Keychain again while the first still waits.
_press = threading.Lock()


class _Undo(NamedTuple):
    """What Undo puts back, and what it checks first."""

    before: Optional[bytes]  # `.env` before the sign-in was new, None for no file
    after: bytes  # `.env` as the last save left it
    mode: int
    saved_at: Optional[int]
    profile: str  # `tcg_session.saved_profile` before the sign-in was new
    ticket: str  # the sign-in the slot's saves wrote


@contextlib.contextmanager
def _one_press() -> Iterator[None]:
    """A save or an undo, alone. A second press is refused at once, never queued behind the Keychain dialog."""
    if not _press.acquire(blocking=False):
        raise _refused(
            "session_busy",
            "The sign-in is already being saved. Wait for that press to finish.",
            "busy",
        )
    try:
        yield
    finally:
        _press.release()

# A `SessionProblem` code, as the state the screen draws. A code not here is `unreadable`, or
# `clipboard_refused` on the clipboard press. A refusal that offers choices is `profiles`, whatever its code.
# One that offers none and left a cookie file unread is `unreadable`, whatever its code.
_STATES = {
    "needs_profile": "profiles",
    "unknown_profile": "profiles",
    "ambiguous_profile": "profiles",
    "no_chrome_login": "no_login",
    "keychain_refused": "keychain_refused",
    "keychain_unavailable": "keychain_refused",
}


def _name_of(url: str) -> Optional[str]:
    try:
        return urlsplit(url).hostname
    except ValueError:
        return None


class _Interface(ctypes.Structure):
    """The head of `struct ifaddrs`, the same on macOS and Linux up to the address."""


_Interface._fields_ = [
    ("next", ctypes.POINTER(_Interface)),
    ("name", ctypes.c_char_p),
    ("flags", ctypes.c_uint),
    ("address", ctypes.c_void_p),
]


def _plain(address: str):
    """An address as one comparable value: no interface suffix, and an IPv4 address the dual-stack
    socket mapped into IPv6 read as IPv4. None when it is not an address."""
    try:
        parsed = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return None
    return getattr(parsed, "ipv4_mapped", None) or parsed


def own_addresses() -> Tuple[str, ...]:
    """This Mac's addresses that are not loopback, as its interfaces hold them now.

    `getifaddrs(3)`: one system call, with no name lookup and no child process. Read at each ask,
    because the network gives the Mac a new address whenever it likes. A read that fails answers
    nothing, so the caller refuses."""
    try:
        libc = ctypes.CDLL(None)
        head = ctypes.POINTER(_Interface)()
        if libc.getifaddrs(ctypes.byref(head)) != 0:
            return ()
    except (OSError, AttributeError):
        return ()
    found = []
    try:
        entry = head
        while entry:
            pointer = entry.contents.address
            entry = entry.contents.next
            if not pointer:
                continue
            # `struct sockaddr` starts with a length byte and a family byte on macOS, and with a
            # two-byte family on Linux.
            start = ctypes.string_at(pointer, 2)
            family = start[1] if sys.platform == "darwin" else int.from_bytes(start, sys.byteorder)
            if family == socket.AF_INET:
                raw = ctypes.string_at(pointer + 4, 4)
            elif family == socket.AF_INET6:
                raw = bytearray(ctypes.string_at(pointer + 8, 16))
                if raw[0] == 0xFE and raw[1] & 0xC0 == 0x80:
                    raw[2:4] = b"\0\0"  # macOS keeps a link-local address's interface number in these bytes
                raw = bytes(raw)
            else:
                continue
            address = ipaddress.ip_address(raw)
            if not address.is_loopback:
                found.append(str(address))
    finally:
        libc.freeifaddrs(head)
    return tuple(found)


def _is_own(address) -> bool:
    """Is this parsed address one of the Mac's own on a network?"""
    return address in {_plain(one) for one in own_addresses()}


def from_this_mac(peer: str) -> bool:
    """Is the other end of this connection this Mac: a loopback address, or one of the Mac's own?

    It reads the connection's address alone, which a caller cannot choose as it can a header."""
    caller = _plain(peer)
    return caller is not None and (caller.is_loopback or _is_own(caller))


def names_this_mac(host: Optional[str], origins: Sequence[str] = ()) -> bool:
    """Is the `Host` a request was addressed to one of this Mac's names? A page that points its own
    domain at this Mac sends that domain, and it is same-origin, so no CORS rule holds it.

    A loopback name, one of the Mac's addresses, the host of an entry in `origins`, or a name that ends
    in `.local` or `.lan`, which no public domain can. A request with no `Host` passes: a browser
    always sends one."""
    if host is None:
        return True
    name = _name_of("//" + host)
    if name is None:
        return False
    # `my-mac.local.` is the fully written form of `my-mac.local`.
    name = name.removesuffix(".")
    if name in _LOOPBACK_NAMES or name.endswith((".local", ".lan")):
        return True
    if name in {_name_of(one) for one in origins}:
        return True
    address = _plain(name)
    return address is not None and (address.is_loopback or _is_own(address))


def on_mac(peer: str, headers, origins: Sequence[str] = ()) -> bool:
    """Is this request from the Mac itself? Nothing forwarded it, and either:

    - its address is loopback, and it was addressed to and sent from a loopback name; or
    - its address is one of this Mac's own (`own_addresses`), and it was addressed to and sent from
      one of the Mac's names on the network. Those names are the hosts of `origins`, the write
      gate's list, so another name that resolves here is refused."""
    if any(headers.get(name) is not None for name in _FORWARDED):
        return False
    host = _name_of("//" + (headers.get("Host") or ""))
    origin = headers.get("Origin")
    sent_from = None if origin is None else _name_of(origin)
    if peer in _LOOPBACK_PEERS:
        return host in _LOOPBACK_NAMES and (origin is None or sent_from in _LOOPBACK_NAMES)
    if host in _LOOPBACK_NAMES or host not in {_name_of(one) for one in origins}:
        return False
    if origin is not None and sent_from != host:
        return False
    # Last, and only for a request that passed every other check: the one that reads the interfaces.
    caller = _plain(peer)
    return caller is not None and _is_own(caller)


def _require_mac(peer: str, headers, origins: Sequence[str]) -> None:
    if not on_mac(peer, headers, origins):
        raise BadRequest(
            HTTPStatus.FORBIDDEN,
            "not_the_mac",
            "The TCGplayer sign-in is saved on the Mac only. Open Banchi on the Mac and press it there. "
            "Nothing was read or written.",
        )


def _when() -> dict:
    """`saved_at` (ISO, UTC) and `saved_days_ago` (whole days, floored), or two nulls."""
    at = tcg_session.saved_at()
    if at is None:
        return {"saved_at": None, "saved_days_ago": None}
    return {
        "saved_at": datetime.fromtimestamp(at, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "saved_days_ago": max(0, int((tcg_session.time.time() - at) // 86400)),
    }


def do_status(peer: str, headers, origins: Sequence[str]) -> dict:
    """`GET /session`: whether this caller can press, and when the sign-in was last saved."""
    return {"on_mac": on_mac(peer, headers, origins), **_when()}


def _refused(code: str, message: str, state: str, **data) -> BadRequest:
    return BadRequest(HTTPStatus.CONFLICT, code, message, data={"state": state, **data})


def do_save(server, peer: str, headers, payload: dict, origins: Sequence[str]) -> dict:
    """`POST /session/save` `{source?, profile?}`. 200 `saved` or `unverified`, else a refusal that
    names its state and has written nothing."""
    _require_mac(peer, headers, origins)
    source = payload.get("source") or "chrome"
    wanted = payload.get("profile") or ""
    if source not in SOURCES or not isinstance(wanted, str):
        raise BadRequest(
            HTTPStatus.BAD_REQUEST, "body_invalid", "The request content was not in a shape the server reads."
        )
    try:
        with _one_press():
            return _save(server, source, wanted)
    except BadRequest:
        raise
    except tcg_session.SessionProblem as problem:
        fallback = "clipboard_refused" if source == "clipboard" else "unreadable"
        if problem.choices:
            state = "profiles"
        elif problem.unread:
            state = "unreadable"
        else:
            state = _STATES.get(problem.code, fallback)
        data = {}
        if state == "profiles":
            data["profiles"] = [{"label": label, "folder": folder} for label, folder in problem.choices]
        raise _refused(problem.code, str(problem), state, **data) from None
    except envfile.WriteRefused as problem:
        raise _refused(
            "env_write_refused", f"The settings file was not written: {problem}.", "write_refused"
        ) from None
    except Exception as caught:  # never let an exception's text reach an answer or a log
        # The class travels beside the sentence, never in it: no refusal message carries
        # exception text (`scripts/error-words.py`).
        raise BadRequest(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "unexpected",
            "The sign-in could not be saved. The settings file may or may not have changed.",
            data={"state": "unexpected", "cause": type(caught).__name__},
        ) from None


def _save(server, source: str, wanted: str) -> dict:
    name = folder = None
    if source == "clipboard":
        cookies = tcg_session.parse_header(tcg_session.clipboard_text())
    else:
        profile = tcg_session.choose_profile(tcg_session.CHROME_DIR, wanted, usual=tcg_session.saved_profile())
        cookies, _notes = tcg_session.read_chrome(profile, tcg_session.keychain_password)
        name = tcg_session.shown_name(profile, tcg_session.profiles(tcg_session.CHROME_DIR))
        folder = profile.folder
    header = tcg_session.build_header(cookies)

    verdicts = tcg_session.verify(header)
    checks = [{"host": host, "verdict": verdict, "code": code} for host, verdict, code in verdicts]
    dead = [code for _host, verdict, code in verdicts if verdict == "rejected"]
    if dead:
        raise _refused(
            dead[0],
            "TCGplayer refused that sign-in too, so nothing was saved. Sign in again in Chrome.",
            "refused",
            checks=checks,
        )

    confirmed = all(verdict == "ok" for _host, verdict, _code in verdicts)
    ticket = next((cookie.value for cookie in cookies if cookie.name == tcg_session.TICKET), "")
    previous, previous_profile = tcg_session.saved_at(), tcg_session.saved_profile()
    before, mode = envfile.read_whole()
    envfile.set_value(portal_http.COOKIE_ENV, header)
    after, _mode = envfile.read_whole()
    slot = server.session_undo
    # The same sign-in over the file the last save left keeps the slot. A hand edit made in between
    # is not that file, so this save replaces it and Undo gives it back.
    if slot is not None and slot.ticket == ticket and slot.after == before:
        server.session_undo = slot._replace(after=after)
    else:
        server.session_undo = _Undo(before, after, mode, previous, previous_profile, ticket)
    tcg_session.record_saved(profile=folder if confirmed else None)
    return {
        "state": "saved" if confirmed else "unverified",
        "source": source,
        "profile": name,
        "checks": checks,
        # A real environment variable of the same name wins over `.env`, as the command warns.
        "shadowed": envfile.is_shadowed(portal_http.COOKIE_ENV),
        **_when(),
    }


def do_undo(server, peer: str, headers, origins: Sequence[str]) -> dict:
    """`POST /session/undo`: put back the `.env` the last new sign-in replaced, once, and only while
    the file is still as the last save left it."""
    _require_mac(peer, headers, origins)
    with _one_press():
        slot = server.session_undo
        if slot is None:
            raise _refused("nothing_to_undo", "There is no save to undo.", "nothing_to_undo")
        server.session_undo = None
        if envfile.read_whole()[0] != slot.after:
            raise _refused(
                "env_changed",
                "The settings file changed after that save, so it was left as it is.",
                "env_changed",
            )
        try:
            envfile.write_whole(slot.before, slot.mode)
        except OSError as caught:
            server.session_undo = slot
            raise BadRequest(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "unexpected",
                "The settings file could not be written, so it was left as it was.",
                data={"state": "unexpected", "cause": type(caught).__name__},
            ) from None
        if slot.saved_at is None:
            tcg_session.forget_saved()
        else:
            tcg_session.record_saved(slot.saved_at, profile=slot.profile)
    return {"state": "undone", **_when()}
