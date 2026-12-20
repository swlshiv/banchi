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
the last save replaced, so it is written to no file, works once, and goes with a restart.
"""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from http import HTTPStatus
from typing import Optional
from urllib.parse import urlsplit

import envfile
from server import portal_http, tcg_session
from server.refusal import BadRequest

SOURCES = ("chrome", "clipboard")

_LOOPBACK_PEERS = ("127.0.0.1", "::1", "::ffff:127.0.0.1")
_LOOPBACK_NAMES = ("localhost", "127.0.0.1", "::1")
_FORWARDED = ("Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP")

#: One press at a time: a second one would ask the Keychain again while the first still waits.
_press = threading.Lock()

# A `SessionProblem` code, as the state the screen draws. A code not here is `unreadable`, or
# `clipboard_refused` on the clipboard press.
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


def on_mac(peer: str, headers) -> bool:
    """Is this request from the Mac itself? Its address is loopback, nothing forwarded it, and it
    was both addressed to and sent from a loopback name."""
    if peer not in _LOOPBACK_PEERS or any(headers.get(name) is not None for name in _FORWARDED):
        return False
    if _name_of("//" + (headers.get("Host") or "")) not in _LOOPBACK_NAMES:
        return False
    origin = headers.get("Origin")
    return origin is None or _name_of(origin) in _LOOPBACK_NAMES


def _require_mac(peer: str, headers) -> None:
    if not on_mac(peer, headers):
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


def do_status(peer: str, headers) -> dict:
    """`GET /session`: whether this caller can press, and when the sign-in was last saved."""
    return {"on_mac": on_mac(peer, headers), **_when()}


def _refused(code: str, message: str, state: str, **data) -> BadRequest:
    return BadRequest(HTTPStatus.CONFLICT, code, message, data={"state": state, **data})


def do_save(server, peer: str, headers, payload: dict) -> dict:
    """`POST /session/save` `{source?, profile?}`. 200 `saved` or `unverified`, else a refusal that
    names its state and has written nothing."""
    _require_mac(peer, headers)
    source = payload.get("source") or "chrome"
    wanted = payload.get("profile") or ""
    if source not in SOURCES or not isinstance(wanted, str):
        raise BadRequest(
            HTTPStatus.BAD_REQUEST, "body_invalid", "The request content was not in a shape the server reads."
        )
    if not _press.acquire(blocking=False):
        raise _refused(
            "session_busy",
            "The sign-in is already being saved. Wait for that press to finish.",
            "busy",
        )
    try:
        return _save(server, source, wanted)
    except BadRequest:
        raise
    except tcg_session.SessionProblem as problem:
        fallback = "clipboard_refused" if source == "clipboard" else "unreadable"
        data = {"profiles": list(problem.names)} if _STATES.get(problem.code) == "profiles" else {}
        raise _refused(problem.code, str(problem), _STATES.get(problem.code, fallback), **data) from None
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
    finally:
        _press.release()


def _save(server, source: str, wanted: str) -> dict:
    name = None
    if source == "clipboard":
        cookies = tcg_session.parse_header(tcg_session.clipboard_text())
    else:
        profile = tcg_session.choose_profile(tcg_session.CHROME_DIR, wanted)
        cookies, _notes = tcg_session.read_chrome(profile, tcg_session.keychain_password)
        name = profile.names()[-1]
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

    previous = tcg_session.saved_at()
    before, mode = envfile.read_whole()
    envfile.set_value(portal_http.COOKIE_ENV, header)
    after, _mode = envfile.read_whole()
    server.session_undo = (before, after, mode, previous)
    tcg_session.record_saved()
    return {
        "state": "saved" if all(verdict == "ok" for _h, verdict, _c in verdicts) else "unverified",
        "source": source,
        "profile": name,
        "checks": checks,
        # A real environment variable of the same name wins over `.env`, as the command warns.
        "shadowed": envfile.is_shadowed(portal_http.COOKIE_ENV),
        **_when(),
    }


def do_undo(server, peer: str, headers) -> dict:
    """`POST /session/undo`: put back the `.env` the last save replaced, once, and only while the
    file is still as that save left it."""
    _require_mac(peer, headers)
    with _press:
        slot = server.session_undo
        if slot is None:
            raise _refused("nothing_to_undo", "There is no save to undo.", "nothing_to_undo")
        before, after, mode, previous = slot
        server.session_undo = None
        if envfile.read_whole()[0] != after:
            raise _refused(
                "env_changed",
                "The settings file changed after that save, so it was left as it is.",
                "env_changed",
            )
        try:
            envfile.write_whole(before, mode)
        except OSError as caught:
            server.session_undo = slot
            raise BadRequest(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "unexpected",
                "The settings file could not be written, so it was left as it was.",
                data={"state": "unexpected", "cause": type(caught).__name__},
            ) from None
        if previous is None:
            tcg_session.forget_saved()
        else:
            tcg_session.record_saved(previous)
    return {"state": "undone", **_when()}
