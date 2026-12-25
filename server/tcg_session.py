"""The TCGplayer session cookie: read it from the owner's Chrome, or from a pasted header, and
build the one-line `Cookie:` value `TCGPLAYER_STORE_COOKIE` holds (`banchi session`).

WHAT IT REPLACES is the owner copying the header out of the browser's network tab by hand. The
value that is built here is the same value (`server/portal_http.py` `read_cookie` reads it
whole), so nothing downstream changes.

NO VALUE LEAVES THIS MODULE IN A MESSAGE. A `SessionProblem` carries a sentence written here
and nothing taken from a cookie, a key, the clipboard or an exception. The caller prints names
and lengths, which `describe` returns.

CHROME ON macOS, AS IT STORES A COOKIE. The profile folder holds a SQLite file, `Cookies`
(`Network/Cookies` in a current Chrome). A value that is not stored in the clear sits in
`encrypted_value`: the three bytes `v10`, then AES-128-CBC with a 16-space IV. The key is
PBKDF2-HMAC-SHA1 of the Keychain's "Chrome Safe Storage" password, salt `saltysalt`, 1003 rounds,
16 bytes. A newer Chrome puts SHA-256 of the cookie's `host_key` in front of the plain text;
`decrypt_value` strips it when it is there and only then.

CHROME LOCKS ITS DATABASE, so the file is copied (with its journal sidecars) into a private
temporary folder, read there, and the folder is removed in a `finally`.

THE CIPHER IS `cryptography` (`requirements.txt` says why), imported inside `decrypt_value` only,
so a run without it answers a named refusal and the rest of the app never needs it.
"""

from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, List, Optional, Sequence, Tuple

TICKET = "TCGAuthTicket_Production"
HOST = "tcgplayer.com"
KEYCHAIN_SERVICE = "Chrome Safe Storage"
CHROME_DIR = Path.home() / "Library" / "Application Support" / "Google" / "Chrome"

# Microseconds from 1601-01-01 (Chrome's epoch) to 1970-01-01.
_CHROME_EPOCH_US = 11644473600 * 1_000_000
_NAME = re.compile(r"[!#$%&'*+\-.^_`|~0-9A-Za-z]+")
_SIDECARS = ("-wal", "-journal")


class SessionProblem(Exception):
    """A refusal with a fixed sentence. `code` names it; `exit_code` is the command's exit status
    (2 when the owner must choose, 1 otherwise). The message never carries a value."""

    def __init__(
        self, code: str, message: str, exit_code: int = 1, choices: Sequence[Profile] = (), unread: bool = False
    ):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code
        #: A cookie file the refusal did not read may hold the sign-in, so it cannot say Chrome holds none.
        self.unread = unread
        #: The profiles the owner is asked to choose between, each as `(label, folder)`. The label is
        #: what he reads; the folder is what picks it, since two profiles may share a name.
        self.choices = tuple((_label(profile), profile.folder) for profile in choices)


@dataclass(frozen=True)
class Cookie:
    name: str
    value: str
    host: str = ""
    path: str = "/"
    created: int = 0


@dataclass(frozen=True)
class Profile:
    folder: str
    display: str
    database: Path

    def names(self) -> Tuple[str, ...]:
        return (self.folder,) if self.display in ("", self.folder) else (self.folder, self.display)


# ----------------------------------------------------------------------------------- Chrome


def _host_ok(host_key: str) -> bool:
    host = host_key.lstrip(".").lower()
    return host == HOST or host.endswith("." + HOST)


def _label(profile: Profile) -> str:
    """A profile as the owner can name it: the display name, and the folder when that differs."""
    names = profile.names()
    return names[-1] if len(names) == 1 else f"{names[-1]} ({names[0]})"


def _chrome_unreadable() -> SessionProblem:
    # The app shows this too, so it names no terminal. The command adds its own ways (`cli/cmd_session.py`).
    return SessionProblem(
        "chrome_unreadable",
        "The Mac did not let Banchi read Chrome's folder. Allow it under System Settings, Privacy & Security, "
        "Full Disk Access.",
    )


def _mode(path: Path) -> int:
    """`os.stat`'s mode of `path`, or 0 when nothing is there (a missing name, a dead or looping
    link). A path the Mac refuses raises `PermissionError` on every Python: 3.14's `Path.is_dir` and
    `Path.is_file` answer False for it, which reads as "no profile"."""
    try:
        return os.stat(path).st_mode
    except (FileNotFoundError, NotADirectoryError):
        return 0
    except OSError as caught:
        if caught.errno == errno.ELOOP:
            return 0
        raise


def profiles(chrome_dir: Path) -> List[Profile]:
    """Every profile folder under `chrome_dir` that holds a cookie database, sorted by folder."""
    display = {}
    try:
        state = json.loads((chrome_dir / "Local State").read_text("utf-8"))
        for folder, info in state["profile"]["info_cache"].items():
            display[folder] = str(info.get("name") or "")
    except (OSError, ValueError, KeyError, AttributeError):
        pass
    found = []
    try:
        for folder in sorted(path for path in chrome_dir.iterdir() if stat.S_ISDIR(_mode(path))):
            for relative in ("Network/Cookies", "Cookies"):
                database = folder / relative
                if stat.S_ISREG(_mode(database)):
                    found.append(Profile(folder.name, display.get(folder.name, ""), database))
                    break
    except PermissionError:
        raise _chrome_unreadable() from None
    except OSError:
        return []
    return found


def _rows(database: Path):
    """Every row of `cookies` for the TCGplayer hosts: `(host_key, name, value, encrypted_value,
    path, expires_utc, creation_utc)`. Read from a private copy."""
    scratch = Path(tempfile.mkdtemp(prefix="banchi-session-"))
    try:
        copy = scratch / "Cookies"
        try:
            shutil.copyfile(database, copy)
            for suffix in _SIDECARS:
                sidecar = database.with_name(database.name + suffix)
                if stat.S_ISREG(_mode(sidecar)):
                    shutil.copyfile(sidecar, scratch / ("Cookies" + suffix))
            connection = sqlite3.connect(str(copy))
            try:
                found = connection.execute(
                    "SELECT host_key, name, value, encrypted_value, path, expires_utc, creation_utc FROM cookies"
                ).fetchall()
            finally:
                connection.close()
        except PermissionError:
            raise _chrome_unreadable() from None
        except (OSError, sqlite3.Error):
            raise SessionProblem(
                "chrome_db_unreadable",
                "Chrome's cookie file could not be read.",
            ) from None
        return [row for row in found if _host_ok(str(row[0]))]
    finally:
        # A COPY OF THE COOKIE DATABASE (encrypted values) IS LEFT BEHIND ONLY IF THIS FAILS, and a
        # failure is said, by name and never by path or content.
        shutil.rmtree(scratch, ignore_errors=True)
        if scratch.exists():
            print("session: could not remove the temporary copy of Chrome's cookie file", file=sys.stderr, flush=True)


def _live(row, now_us: int) -> bool:
    expires = row[5] or 0
    return expires == 0 or expires > now_us


def has_login(profile: Profile, now: Optional[float] = None) -> bool:
    """True when the profile holds an unexpired ticket. Reads names only, so it asks the Keychain
    nothing."""
    now_us = int((time.time() if now is None else now) * 1_000_000) + _CHROME_EPOCH_US
    return any(row[1] == TICKET and _live(row, now_us) for row in _rows(profile.database))


def shown_name(profile: Profile, everything: Sequence[Profile]) -> str:
    """What a save calls the profile it took: its name, or the label a choice draws where another of
    `everything` has that name."""
    name = profile.names()[-1]
    shared = sum(other.names()[-1].casefold() == name.casefold() for other in everything) > 1
    return _label(profile) if shared else name


def _signed_in(candidates: Sequence[Profile], now: Optional[float]) -> Tuple[List[Profile], Optional[SessionProblem]]:
    """Those of `candidates` that hold a ticket, and the refusal of a cookie file that could not be read."""
    signed_in: List[Profile] = []
    unreadable: Optional[SessionProblem] = None
    for profile in candidates:
        try:
            if has_login(profile, now):
                signed_in.append(profile)
        except SessionProblem as problem:
            # Only a broken cookie file is passed over. A file this Mac may not open stops the read.
            if problem.code != "chrome_db_unreadable":
                raise
            unreadable = problem
    return signed_in, unreadable


def choose_profile(chrome_dir: Path, wanted: str = "", now: Optional[float] = None, usual: str = "") -> Profile:
    """The one profile to read. With `wanted`, the folder it names, else the display name (any case).
    A named profile that holds no ticket is refused, and the refusal's choices are those that do.

    Without it, the only profile that holds a ticket, when that is a sure answer. Otherwise it is a
    refusal that lists the choices and exits 2, because the right one is the owner's to say: a
    cookie file could not be read, so that profile may be the store's; `usual`, the folder to
    expect, holds no ticket while another does; or two or more hold a ticket."""
    everything = profiles(chrome_dir)
    if not everything:
        raise SessionProblem("no_chrome", "Chrome has no profile with a cookie file on this Mac.")
    if wanted:
        folded = wanted.casefold()
        # The folder first: a profile may be named what another one's folder is called.
        picked = [p for p in everything if folded == p.folder.casefold()]
        picked = picked or [p for p in everything if folded == p.display.casefold()]
        if len(picked) > 1:
            label = ", ".join(_label(p) for p in picked)
            raise SessionProblem(
                "ambiguous_profile",
                f"More than one Chrome profile has that name: {label}.",
                exit_code=2,
                choices=picked,
            )
        if not picked:
            signed_in, unreadable = _signed_in(everything, now)
            # A CHOICE HOLDS ONLY PROFILES THAT ARE SIGNED IN. With none, and every file read, none holds a sign-in.
            raise SessionProblem(
                "unknown_profile" if signed_in or unreadable is not None else "no_chrome_login",
                "No Chrome profile has that name. Profiles: " + ", ".join(_label(p) for p in everything) + ".",
                exit_code=2,
                choices=signed_in,
                unread=unreadable is not None,
            )
        profile = picked[0]
        if not has_login(profile, now):
            others, unreadable = _signed_in([p for p in everything if p != profile], now)
            why = f"Chrome profile {shown_name(profile, everything)!r} holds no TCGplayer sign-in."
            if unreadable is not None:
                why += " Another profile's cookie file could not be read, and it may hold one."
            raise SessionProblem("no_chrome_login", why, choices=others, unread=unreadable is not None)
        return profile
    signed_in, unreadable = _signed_in(everything, now)
    if not signed_in:
        if unreadable is not None:
            raise unreadable
        raise SessionProblem("no_chrome_login", "No Chrome profile holds a TCGplayer sign-in.")
    label = ", ".join(_label(p) for p in signed_in)
    # What may keep the store's profile out of the choices comes first: the count alone would hide it.
    if unreadable is not None:
        why = f"A Chrome profile's cookie file could not be read, and it may be the store's. Signed in: {label}."
    elif usual and usual not in [p.folder for p in signed_in]:
        why = f"The Chrome profile used last is not signed in to TCGplayer. Signed in: {label}."
    elif len(signed_in) > 1:
        why = f"More than one Chrome profile holds a TCGplayer sign-in: {label}."
    else:
        return signed_in[0]
    # The sentence says only why it asks: the screens show it, and they have no command to run.
    raise SessionProblem("needs_profile", why, exit_code=2, choices=signed_in)


def keychain_password() -> bytes:
    """Chrome's Safe Storage password, from the login Keychain. macOS asks the owner to allow it.

    THE OUTPUT IS CAPTURED AS BYTES AND RETURNED, never printed or logged, and the tool's own
    error text is dropped: it is not needed and nothing is gained by risking it."""
    if sys.platform != "darwin":
        raise SessionProblem("keychain_unavailable", "Reading Chrome's cookies needs macOS and its Keychain.")
    try:
        done = subprocess.run(
            ["security", "find-generic-password", "-w", "-s", KEYCHAIN_SERVICE],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=120,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        raise SessionProblem("keychain_unavailable", "The Keychain tool could not run.") from None
    password = done.stdout.rstrip(b"\n")
    if done.returncode != 0 or not password:
        raise SessionProblem(
            "keychain_refused",
            f"The Keychain did not give up Chrome's key (exit {done.returncode}). If macOS asked, choose Allow.",
        )
    return password


def derive_key(password: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha1", password, b"saltysalt", 1003, 16)


def _text(plain: bytes) -> bool:
    return all(0x20 <= byte < 0x7F for byte in plain)


def decrypt_value(blob: bytes, key: bytes, host_key: str) -> str:
    """One `encrypted_value` as text. Both shapes of a `v10` value decrypt: the plain text alone,
    and SHA-256 of `host_key` followed by the plain text.

    THE PREFIX IS STRIPPED ONLY WHEN IT IS THERE: when the first 32 bytes are exactly that hash,
    or, for a prefix that is not that hash, when the whole is not text and the rest is. A wrong key
    ends in bad padding or in bytes that are not text, and both answer one refusal."""
    failed = SessionProblem("decrypt_failed", "A Chrome cookie value did not decrypt with the Keychain key.")
    if blob[:3] != b"v10" or len(blob) < 19 or (len(blob) - 3) % 16:
        raise failed
    try:
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    except ImportError:
        raise SessionProblem(
            "dependency_missing",
            "The cipher package `cryptography` is not installed, so Chrome's cookies cannot be read.",
        ) from None
    decryptor = Cipher(algorithms.AES(key), modes.CBC(b" " * 16)).decryptor()
    plain = decryptor.update(blob[3:]) + decryptor.finalize()
    pad = plain[-1]
    if not 1 <= pad <= 16 or plain[-pad:] != bytes([pad]) * pad:
        raise failed
    plain = plain[:-pad]
    hashed = plain[:32] == hashlib.sha256(host_key.encode("utf-8")).digest()
    if hashed or (not _text(plain) and _text(plain[32:])):
        plain = plain[32:]
    if not _text(plain):
        raise failed
    return plain.decode("ascii")


def read_chrome(
    profile: Profile,
    password: Callable[[], bytes] = keychain_password,
    now: Optional[float] = None,
) -> Tuple[List[Cookie], List[str]]:
    """The profile's unexpired TCGplayer cookies, decrypted, and notes naming what was left out.

    A value that does not decrypt, or holds a character a Cookie header cannot carry, is left out
    and named; a ticket that does not decrypt is the whole read failing."""
    now_us = int((time.time() if now is None else now) * 1_000_000) + _CHROME_EPOCH_US
    rows = [row for row in _rows(profile.database) if _live(row, now_us)]
    key: Optional[bytes] = None
    best: dict = {}
    notes: List[str] = []
    for host_key, name, value, blob, path, _expires, created in rows:
        if not _NAME.fullmatch(name):
            notes.append(f"left out {name!r}: not a cookie name")
            continue
        try:
            if value:
                text = value
            else:
                if key is None:
                    key = derive_key(password())
                text = decrypt_value(bytes(blob), key, host_key)
        except SessionProblem as problem:
            if name == TICKET or problem.code in ("dependency_missing", "keychain_refused", "keychain_unavailable"):
                raise
            notes.append(f"left out {name}: did not decrypt")
            continue
        text = text.strip()  # as `parse_header` does: `envfile.set_value` refuses an end space
        if ";" in text or not _text(text.encode("utf-8", "replace")):
            notes.append(f"left out {name}: value is not header text")
            continue
        # TWO COOKIES OF ONE NAME: a header may carry both, and the server reads the first. The one
        # set for the whole domain wins, then the newer.
        rank = (host_key.startswith("."), created)
        if name in best:
            notes.append(f"{name} was set twice; kept one")
            if rank <= best[name][0]:
                continue
        best[name] = (rank, Cookie(name, text, host_key, path, created))
    cookies = [entry[1] for entry in best.values()]
    cookies.sort(key=lambda cookie: (-len(cookie.path), cookie.created, cookie.name))
    if not any(cookie.name == TICKET and cookie.value for cookie in cookies):
        # A ticket is there and no header can carry it, so Chrome is not without a sign-in.
        raise SessionProblem("unusable_login", "Chrome's TCGplayer sign-in cannot be used.")
    return cookies, notes


# --------------------------------------------------------------------------------- clipboard


def clipboard_text() -> str:
    """The clipboard as text, by `pbpaste`."""
    if sys.platform != "darwin":
        raise SessionProblem("clipboard_unavailable", "Reading the clipboard needs macOS (`pbpaste`).")
    try:
        done = subprocess.run(["pbpaste"], capture_output=True, stdin=subprocess.DEVNULL, timeout=10, check=False)
    except (OSError, subprocess.SubprocessError):
        raise SessionProblem("clipboard_unavailable", "The clipboard could not be read.") from None
    return done.stdout.decode("utf-8", "replace")


def parse_header(text: str) -> List[Cookie]:
    """A pasted `Cookie` header as cookies. Accepts a leading `Cookie:`, one pair of quotes round
    the whole, and line breaks inside it. Refuses anything with no `TCGAuthTicket_Production`.
    The refusal names the problem and never quotes the text."""
    bad = SessionProblem("clipboard_not_cookie", "The clipboard does not hold a TCGplayer Cookie header.")
    text = text.strip()
    for _ in range(2):  # the quotes may sit outside `Cookie:` or inside it
        if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
            text = text[1:-1].strip()
        text = re.sub(r"^cookie\s*:\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"[\r\n]+", "", text)
    cookies = []
    for part in text.split(";"):
        part = part.strip()
        if not part:
            continue
        name, equals, value = part.partition("=")
        name, value = name.strip(), value.strip()
        if not equals or not _NAME.fullmatch(name) or not _text(value.encode("utf-8", "replace")):
            raise bad
        cookies.append(Cookie(name, value))
    if not any(cookie.name == TICKET and cookie.value for cookie in cookies):
        raise SessionProblem(
            "clipboard_no_ticket",
            f"The clipboard holds no {TICKET} cookie, so it is not a TCGplayer sign-in.",
        )
    return cookies


# ----------------------------------------------------------------------------------- header


def build_header(cookies: Sequence[Cookie]) -> str:
    """`name=value; name=value`, on one line. A cookie whose value ends in a quote goes first:
    `.env` reading strips a quote at the end of a line, and the last cookie ends the line."""
    ordered = sorted(cookies, key=lambda cookie: cookie.value.endswith(("'", '"')), reverse=True)
    if ordered and ordered[-1].value.endswith(("'", '"')):
        raise SessionProblem("header_unsafe", "Every cookie value ends in a quote, which the settings file cannot hold.")
    return "; ".join(f"{cookie.name}={cookie.value}" for cookie in ordered)


def describe(cookies: Sequence[Cookie]) -> List[Tuple[str, int]]:
    """Each cookie's name and the length of its value. The only view of a cookie that is printed."""
    return [(cookie.name, len(cookie.value)) for cookie in cookies]


# ------------------------------------------------------------------------------- the check
# ONE HOME FOR BOTH SAVERS: `./banchi session` (`cli/cmd_session.py`) and `POST /session/save`
# (`server/session_routes.py`). The hosts are imported at call time.

#: `search`'s and `filters`'s refusal codes that mean the session itself is dead. Any other code
#: (a 403 that is usually the seller key, an unreachable host) proves nothing either way.
DEAD = ("order_session_expired", "tcg_session_expired")

#: The refusal codes that a fresh sign-in fixes: the session is dead, or no usable one is saved. A route that
#: passes a refusal on keeps such a code, so the screen draws the sign-in press. `app/src/server.ts`
#: `needsSignIn` names the same codes, as TypeScript cannot read this tuple.
SIGN_IN_CODES = DEAD + ("order_cookie_missing", "order_cookie_malformed", "tcg_cookie_missing", "tcg_cookie_malformed")


def verify(header: str) -> List[Tuple[str, str, str]]:
    """`(host, verdict, code)` for each host: verdict is `ok`, `rejected` (definitely dead), `page`
    (a 200 web page: unclear) or `unknown`."""
    from pipeline import games
    from server import order_transport, tcg_export

    category = int(games.get(games.DEFAULT_GAME)["tcgplayer_category_id"])
    calls = (
        ("export host", tcg_export.FetchRefusal, lambda: tcg_export.filters(category, cookie=header)),
        ("order host", order_transport.FetchRefusal, lambda: order_transport.search(page_size=1, cookie=header)),
    )
    results = []
    for label, refusal, call in calls:
        try:
            call()
            results.append((label, "ok", ""))
        except refusal as caught:
            code = str(getattr(caught, "code", "refused"))
            if code in DEAD and not getattr(caught, "web_page", False):
                results.append((label, "rejected", code))
            elif getattr(caught, "web_page", False):
                results.append((label, "page", code))
            else:
                results.append((label, "unknown", code))
        except Exception as caught:  # a verdict is never worth a traceback that may carry a value
            results.append((label, "unknown", type(caught).__name__))
    return results


# --------------------------------------------------------------------------- the save time

#: When the sign-in was last saved, and the Chrome profile folder of the last save that both hosts
#: confirmed, in the store home. No sign-in value.
SAVED_NAME = "session-saved.json"


def _saved_path() -> Path:
    from store import files

    return files.inventory_dir() / SAVED_NAME


def _saved() -> dict:
    """The record, or empty: none, or one that cannot be read, is "not known"."""
    from store import files

    try:
        return dict(files.read_json(_saved_path(), default={}) or {})
    except Exception:
        return {}


def saved_at() -> Optional[int]:
    """Seconds since 1970 of the last save, or None when none is recorded."""
    try:
        return int(_saved()["saved_at"])
    except Exception:
        return None


def saved_profile() -> str:
    """The Chrome profile folder of the last confirmed save, or "" when none is recorded."""
    folder = _saved().get("profile")
    return folder if isinstance(folder, str) else ""


def record_saved(at: Optional[int] = None, profile: Optional[str] = None) -> bool:
    """Record a save, now or at `at`. The one writer of the record. `profile` is the folder
    `saved_profile` answers from here on; None keeps the one on record, and "" forgets it. A failure
    never undoes or fails the save it follows: it is said by class name and answers False."""
    from store import files

    try:
        folder = saved_profile() if profile is None else profile
        record = {"saved_at": int(time.time() if at is None else at)}
        files.write_json(_saved_path(), {**record, "profile": folder} if folder else record)
    except Exception as caught:
        print(f"session: the save time was not recorded ({type(caught).__name__})", file=sys.stderr, flush=True)
        return False
    return True


def forget_saved() -> None:
    """No save is on record: what an undo of the first save leaves."""
    try:
        _saved_path().unlink(missing_ok=True)
    except OSError as caught:
        print(f"session: the save time was not cleared ({type(caught).__name__})", file=sys.stderr, flush=True)
