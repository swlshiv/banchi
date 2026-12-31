#!/usr/bin/env python3
"""`banchi session` (cli/cmd_session.py, server/tcg_session.py) and `envfile.set_value`: the TCGplayer
cookie header goes into `.env` from a Chrome profile or the clipboard, prints no cookie value, and
leaves every other line of `.env` as it was.

Protects: `banchi session` puts the TCGplayer cookie in .env, prints no cookie value, and keeps every other line of .env byte for byte.
Governs: D069, D138

WHAT THIS PROVES, one case per id. `python3 scripts/session-cookie-selftest.py <id>` runs one case.
The S cases (the Session button's route) send real HTTP requests to the capture server in this process, on a
loopback port. They import no route module, so a route that is not there fails an assert, never an import.
  a1  two signed-in Chrome profiles stop the command until --profile names one
  a2  the list of profiles names only the signed-in ones
  a3  --profile takes a display name in any case and writes that profile's own ticket; a space at the end of a value Chrome gives is removed
  a4  a Chrome folder this terminal cannot read is chrome_unreadable, not no_chrome; a missing folder still says no_chrome
  a5  a profile folder or its Network folder at mode 0, or a Chrome folder that lists but cannot be searched, is chrome_unreadable, on Python 3.14 too
  a6  a Cookies file at mode 0 in a listed profile is chrome_unreadable; a readable file that is not a database stays chrome_db_unreadable
  b1  the write replaces the one line in place and keeps every other byte (CRLF, comments, no final newline); a temporary copy of .env that cannot be removed is named by its path, never its content
  b2  the key is never written twice
  b3  the file keeps its mode
  b4  a second run changes no byte
  b5  a missing key is appended on its own line after a file with no final newline
  c1  a successful run and a dry run print no cookie value and no full header
  c2  a wrong Keychain key with a bad clipboard prints no cookie value; with --profile it exits 2 and never reads the clipboard, without it it exits 1 after reading it
  c3  a bad pasted header prints no cookie value and no full header
  c4  a host check that raises is reported by its class name, never its text
  d1  a v10 value without the host-hash prefix decrypts
  d2  a v10 value with the SHA-256 host-hash prefix decrypts
  d3  a wrong key is refused with decrypt_failed
  d4  a run lists the hashed ticket at its own length, so the prefix was stripped
  e1  a pasted header with no TCGAuthTicket_Production is refused, and nothing is written
  e2  that refusal names TCGAuthTicket_Production as the missing cookie
  f1  an expired cookie is left out of the header
  f2  a cookie on a lookalike host (nottcgplayer.com) is left out of the header
  g1  a session the export host refuses writes nothing
  g2  an unreachable host and an inconclusive host are each printed as "not verified live"
  g3  when both hosts are unreachable or inconclusive, the write goes ahead
  g4  the new header is sent to the export host and to the order host before it is saved
  F1  a 200 HTML login page from the export host is unclear, not dead: the cookie is written and the line says not verified live
  F2  --profile NAME with any Chrome failure (no profile, no sign-in, Keychain refused, cookie not decrypted) exits 2, names the profile, never reads the clipboard
  F3  --dry-run leaves the bytes of .env identical
  F4  an order-host refusal blocks the write while the export host accepts the session
  F5  with two cookie lines, the last one is the one written, and the parser returns its value
  F6  a host that only starts with tcgplayer.com (tcgplayer.com.evil.example) is left out
  F7  _Quiet replaces every cookie value and the header in what it prints
  F8a --clipboard writes the clipboard's header and never reads Chrome first; with --profile it is refused
  F8b a real environment variable of the same name is warned about
  F8c a second cookie line in .env is noted, by count
  F8d a symlinked .env is written through, and the link is kept
  F8e a cookie name set twice in Chrome keeps the one set for the whole domain
  F9  a Latin-1 byte in .env does not stop the write, holders, is_shadowed or the app's read of the new value
  F12 two profiles with one display name refuse with exit 2 and list both
  F14 Ctrl-C during session prints "interrupted." and no batch-ids line
  H1  a 200 HTML page from the order host is unclear: the cookie is written and the line says not verified live
  H2  a logon redirect (302) or a 401 from either host is a dead session: exit 1, .env unchanged
  H3  a 403 from either host is unclear: the cookie is written and the line says not verified live
  R1  the app's own refusal codes for a 200 HTML page: filters gives tcg_filters_unreadable, search gives order_session_expired
  R2  no saved sign-in, or a bad one, names Use Chrome's Sign-in on the orders host, and no header or .env edit
  S1  before any save, GET /session answers 200 with no save time and says the caller is the Mac
  S2  a save from Chrome answers saved: the header is written, the profile and both hosts are named
  S3  a web page from a host answers unverified, and the session is still written and timed
  S4  a session the export host refuses answers 409 refused, writes nothing and records no time
  S5  several signed-in profiles answer 409 with a label and a folder each, and the picked folder is written
  S6  an unreadable Chrome folder never falls back to the clipboard
  S7  a profile with no TCGplayer sign-in never falls back to the clipboard; beside an unread cookie file it is not "no sign-in"
  S8  a Keychain refusal is named and never falls back to the clipboard
  S9  the clipboard press writes the copied header as copied
  S10 a clipboard with no TCGAuthTicket_Production is refused and writes nothing
  S11 undo puts back the exact .env bytes the last save replaced, and no earlier save time
  S12 undo needs a save, works once, and puts back the earlier sign-in and save time, however often the same sign-in was pressed
  S13 undo is refused after .env changed since the save, and leaves .env alone
  S14 undo removes the line a first save added
  S15 the undo slot is held in memory only: the old value is in no file under the run folder
  S16 a caller that is not the Mac is refused on every write and reads no source
  S17 the loopback addresses ::1 and ::ffff:127.0.0.1 are the Mac
  S18 a forwarded request is not the Mac, even from loopback
  S19 a LAN host name on a loopback caller is not the Mac
  S20 the LAN origin is refused by the route though the write gate admits it
  S21 a foreign origin never reaches a source
  S22 the save time is stored under the store home and reported in days, floored
  S23 an unexpected error names its class and carries no value
  S24 a save by `./banchi session` is reported by the button's status
  S25 the Mac's own LAN address, through its LAN name, is the Mac and may save; another device, a forwarded save and a foreign origin are refused
  S26 the press and the command ask before they take a profile other than the one of the last confirmed save
  S27 an unreadable cookie file in one profile offers the readable ones as a choice; a file the Mac may not open stops the press

EVERY FIXTURE IS SYNTHETIC: a Chrome cookie file built here, a Keychain password made up for the
run, and a clock fixed at NOW. Both hosts are replaced with fakes, and the clipboard and the
Keychain are replaced too, so nothing reaches the network, a real Keychain, the clipboard or a
real Chrome. The `.env` path is redirected before any other repo module is imported, so no
module can read the owner's real `.env` at import.
"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import logging
import os
import re
import sqlite3
import stat
import sys
import types
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, List, Optional, Tuple
from unittest import mock

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import envfile  # noqa: E402  the .env path is redirected per case, before any other repo module loads
from harness.tests.home import run_folder  # noqa: E402  the one home of a run folder (test-temp-standard)

PASS = 0
FAIL = 0

COOKIE = "TCGPLAYER_STORE_COOKIE"
TICKET = "TCGAuthTicket_Production"
TICKET_VALUE = "synthetic-ticket-" + "x" * 24
SESS_B = "synthetic-sessb-0001"
SESS_2 = "synthetic-sess2-0002"
OLD_VALUE = "synthetic-old-0003"
LOOK_VALUE = "synthetic-look-0004"
SHOP_TICKET = "synthetic-shop-ticket-" + "y" * 20
OTHER_VALUE = "synthetic-other-0005"
EVIL_VALUE = "synthetic-evil-0008"
WORK_VALUE = "synthetic-work-0007"
PASSWORD = b"synthetic-keychain-password"
# The Keychain password is a secret too: no output may hold it.
SECRETS = (TICKET_VALUE, SESS_B, SESS_2, OLD_VALUE, LOOK_VALUE, SHOP_TICKET, OTHER_VALUE, EVIL_VALUE, WORK_VALUE,
           PASSWORD.decode())

WRONG_PASSWORD = b"synthetic-wrong-password"
# The key Chrome derives from its Keychain password, written out here so the test does not
# lean on the product's own derivation: PBKDF2-HMAC-SHA1, salt "saltysalt", 1003 rounds, 16 bytes.
KEY = hashlib.pbkdf2_hmac("sha1", PASSWORD, b"saltysalt", 1003, 16)
WRONG_KEY = hashlib.pbkdf2_hmac("sha1", WRONG_PASSWORD, b"saltysalt", 1003, 16)

NOW = 1_800_000_000  # the synthetic clock, seconds since 1970
DAY = 86_400
CHROME_EPOCH_US = 11_644_473_600 * 1_000_000  # Chrome counts microseconds from 1601-01-01

# host, name, value, shape ("hashed" or "plain" for a v10 value, None for a value in the clear),
# expiry in days from NOW (negative is expired).
PERSON_1 = (
    "Default",
    "Person 1",
    [
        (".tcgplayer.com", TICKET, TICKET_VALUE, "hashed", 365),
        (".tcgplayer.com", "SessB", SESS_B, "plain", 365),
        ("store.tcgplayer.com", "Sess2", SESS_2, None, 365),
        (".tcgplayer.com", "Old", OLD_VALUE, "plain", -30),
        (".nottcgplayer.com", "Look", LOOK_VALUE, "plain", 365),
        ("tcgplayer.com.evil.example", "Evil", EVIL_VALUE, "plain", 365),
    ],
)
SHOP = ("Profile 2", "Shop", [(".tcgplayer.com", TICKET, SHOP_TICKET, "plain", 365)])
NO_LOGIN = ("Profile 3", "NoLogin", [(".example.com", "Other", OTHER_VALUE, "plain", 365)])
PROFILES = (PERSON_1, SHOP, NO_LOGIN)
# Two cookies of one name, the domain-wide one listed first (F8e).
DUP_PROFILE = (
    "Profile 9",
    "Dup",
    [
        (".tcgplayer.com", TICKET, TICKET_VALUE, "hashed", 365),
        (".tcgplayer.com", "SessB", SESS_B, "plain", 365),
        ("store.tcgplayer.com", "SessB", SESS_2, None, 365),
    ],
)
# Two profiles under one display name (F12).
SAME_NAME = (
    ("Profile 4", "Work", [(".tcgplayer.com", TICKET, WORK_VALUE, "plain", 365)]),
    ("Profile 5", "Work", [(".tcgplayer.com", TICKET, WORK_VALUE, "plain", 365)]),
)

ENV_LINES = (
    b"# top comment\r\nFOO = bar baz\r\n\r\n"
    + COOKIE.encode() + b"=old\r\n  # indented comment\r\nSTRAY\r\nLAST=1"
)


def ok(condition: bool, label: str, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"FAIL   {label}  {detail}".rstrip())  # column 0: the red-run classifier reads FAIL lines there


def encrypt(value: str, host: str, hashed: bool) -> bytes:
    """A v10 value as Chrome stores it: an optional SHA-256 of the host, the text, PKCS#7
    padding, AES-128-CBC under a 16-space IV."""
    plain = (hashlib.sha256(host.encode()).digest() if hashed else b"") + value.encode()
    pad = 16 - len(plain) % 16
    plain += bytes([pad]) * pad
    encryptor = Cipher(algorithms.AES(KEY), modes.CBC(b" " * 16)).encryptor()
    return b"v10" + encryptor.update(plain) + encryptor.finalize()


def write_profile(chrome: Path, folder: str, display: str, rows) -> None:
    database = chrome / folder / "Network" / "Cookies"
    database.parent.mkdir(parents=True, exist_ok=True)
    database.unlink(missing_ok=True)  # a second write is the same profile after he signed in or out
    connection = sqlite3.connect(str(database))
    try:
        connection.execute(
            "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, "
            "encrypted_value BLOB, path TEXT, expires_utc INTEGER, creation_utc INTEGER)"
        )
        for index, (host, name, value, shape, days) in enumerate(rows):
            encrypted = encrypt(value, host, shape == "hashed") if shape else b""
            clear = "" if shape else value
            expires = int((NOW + days * DAY) * 1_000_000) + CHROME_EPOCH_US
            connection.execute(
                "INSERT INTO cookies VALUES (?,?,?,?,?,?,?)",
                (host, name, clear, encrypted, "/", expires, index),
            )
        connection.commit()
    finally:
        connection.close()
    state_file = chrome / "Local State"
    state = json.loads(state_file.read_text("utf-8")) if state_file.exists() else {"profile": {"info_cache": {}}}
    state["profile"]["info_cache"][folder] = {"name": display}
    state_file.write_text(json.dumps(state), "utf-8")


class Ctx:
    """One case's fixture: its Chrome folder, its `.env`, the fakes, and the modules under test."""

    def __init__(self, run: Path) -> None:
        self.run = run
        self.answers: List[str] = []  # every route answer, header and log line the S cases read back
        self.chrome = run / "Chrome"
        self.env = run / ".env"
        self.password = PASSWORD
        self.clipboard = ""
        self.clipboard_reads = 0
        self.export: Callable[[Optional[str]], None] = lambda cookie: None
        self.search: Callable[[Optional[str]], None] = lambda cookie: None
        self.seen: List[Tuple[str, Optional[str]]] = []


@contextlib.contextmanager
def fixture(env: Optional[bytes] = ENV_LINES, profiles: tuple = PROFILES):
    with run_folder() as run:
        ctx = Ctx(run)
        for folder, display, rows in profiles:
            write_profile(ctx.chrome, folder, display, rows)
        if env is not None:
            ctx.env.write_bytes(env)
        saved_env_file = envfile.ENV_FILE
        saved_loaded, saved_from_file, saved_environ = envfile._loaded, set(envfile._from_file), dict(os.environ)
        envfile._loaded = False  # each case starts unloaded, so a load() here never leaks into the next case
        envfile._from_file.clear()
        envfile.ENV_FILE = ctx.env  # before any other repo module loads, so none reads the real .env
        from server import capture_server
        from store import files

        # The store home and the origin list are this case's own. Unset, a CLI save writes its save time into
        # the checkout's inventory, and a shell's BANCHI_ALLOWED_ORIGINS admits origins this case did not set.
        home = ctx.run / "home"
        home.mkdir(parents=True, exist_ok=True)
        os.environ[files.HOME_ENV] = str(home)
        os.environ.pop(capture_server.ORIGINS_ENV, None)
        from cli import __main__ as entry
        from server import order_transport, portal_http, tcg_export, tcg_session

        ctx.entry = entry
        ctx.tcg_session = tcg_session
        ctx.tcg_export = tcg_export
        ctx.order_transport = order_transport
        ctx.cookie_name = portal_http.COOKIE_ENV
        assert ctx.cookie_name == COOKIE, "the product names the cookie differently"
        ctx.real_filters = tcg_export.filters  # the product's own, for a case that runs it
        ctx.real_search = order_transport.search  # the same, for the order host

        def filters(category_id, *, cookie=None):
            ctx.seen.append(("export", cookie))
            return ctx.export(cookie)

        def search(*args, **kwargs):
            ctx.seen.append(("order", kwargs.get("cookie")))
            return ctx.search(kwargs.get("cookie"))

        saved = (
            tcg_session.keychain_password,
            tcg_session.clipboard_text,
            tcg_session.time,
            tcg_export.filters,
            order_transport.search,
        )
        saved_chrome_dir = tcg_session.CHROME_DIR
        tcg_session.CHROME_DIR = ctx.chrome  # a run without --chrome-dir must not reach the owner's Chrome
        tcg_session.keychain_password = lambda: ctx.password
        def clipboard() -> str:
            ctx.clipboard_reads += 1
            return ctx.clipboard

        tcg_session.clipboard_text = clipboard
        tcg_session.time = types.SimpleNamespace(time=lambda: float(NOW))
        tcg_export.filters = filters
        order_transport.search = search
        os.environ.pop(COOKIE, None)
        os.environ.pop(envfile.FROM_FILE_ENV, None)
        try:
            yield ctx
        finally:
            (
                tcg_session.keychain_password,
                tcg_session.clipboard_text,
                tcg_session.time,
                tcg_export.filters,
                order_transport.search,
            ) = saved
            envfile.ENV_FILE = saved_env_file
            tcg_session.CHROME_DIR = saved_chrome_dir
            for name in set(os.environ) - set(saved_environ):
                os.environ.pop(name, None)
            os.environ.update(saved_environ)
            envfile._loaded = saved_loaded
            envfile._from_file.clear()
            envfile._from_file.update(saved_from_file)


def session(ctx: Ctx, *args: str) -> Tuple[int, str]:
    """`banchi session ARGS` with its output captured: (exit code, output)."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            code = ctx.entry.main(["session", *args])
        except SystemExit as stopped:  # argparse's own refusal of a flag
            code = stopped.code
    return code, out.getvalue()


def from_chrome(ctx: Ctx, *args: str) -> Tuple[int, str]:
    return session(ctx, "--chrome-dir", str(ctx.chrome), *args)


def raised_code(call: Callable[[], object]) -> Tuple[str, str]:
    """(code, message) of what `call` raises. A SessionProblem gives its code; any other exception gives
    "raised <class>", so a crash fails an assert in the case instead of ending the run. A call that
    returns gives ("returned", "")."""
    try:
        call()
    except Exception as caught:
        code = getattr(caught, "code", None)
        return (code if isinstance(code, str) else f"raised {type(caught).__name__}"), str(caught)
    return "returned", ""


def written_header(ctx: Ctx) -> str:
    """The value on the `TCGPLAYER_STORE_COOKIE=` line of `.env`, read here without the product's parser."""
    for line in ctx.env.read_bytes().decode("utf-8", "surrogateescape").splitlines():
        if line.startswith(COOKIE + "="):
            return line[len(COOKIE) + 1:]
    return ""


def leaks(text: str, header: str = "") -> List[str]:
    """Every secret (and the header, when given) that appears in `text`."""
    return [secret for secret in (*SECRETS, header) if secret and secret in text]


def listed_names(text: str) -> List[str]:
    return re.findall(r"^\s+(\S+)\s+\d+ characters$", text, re.M)


def listed_length(text: str, name: str) -> Optional[int]:
    match = re.search(rf"^\s+{re.escape(name)}\s+(\d+) characters$", text, re.M)
    return int(match.group(1)) if match else None


def decrypt(ctx: Ctx, blob: bytes, host: str, key: bytes = KEY) -> Tuple[bool, str]:
    """(True, text) or (False, error code). A failure never carries the value."""
    try:
        return True, ctx.tcg_session.decrypt_value(blob, key, host)
    except Exception as caught:
        return False, str(getattr(caught, "code", type(caught).__name__))


def bad_clipboard() -> str:
    """A pasted header with a real-looking ticket and one part that is not a cookie."""
    return f"{TICKET}={TICKET_VALUE}; junk-without-equals"


EXPORT_OK = (200, {"Content-Type": "application/json"}, b'{"Sets": [], "Rarities": [], "Conditions": [], "Printings": []}')
ORDER_OK = (200, {"Content-Type": "application/json"}, b'{"orders": [], "totalOrders": 0}')


@contextlib.contextmanager
def real_hosts(ctx: Ctx, export_reply: tuple, order_reply: tuple):
    """The product's own host checks, each of its one request answered by a fixed reply
    (status, headers, body). `_open` in tcg_export and `_call` in order_transport are the only
    senders in those modules, so nothing reaches a network. Yields each (host, cookie) sent."""
    sent: List[Tuple[str, Optional[str]]] = []

    def answer(host: str, reply: tuple):
        def send(url, **kwargs):
            sent.append((host, kwargs.get("cookie")))
            return reply

        return send

    saved_open, saved_call = ctx.tcg_export._open, ctx.order_transport._call
    saved_seller, saved_export, saved_search = ctx.order_transport._seller_key, ctx.export, ctx.search
    ctx.tcg_export._open = answer("export", export_reply)
    ctx.order_transport._call = answer("order", order_reply)
    ctx.order_transport._seller_key = lambda: "synthetic-seller-0003"  # the fixture .env holds no seller key
    ctx.export = lambda cookie: ctx.real_filters(89, cookie=cookie)
    ctx.search = lambda cookie: ctx.real_search(page_size=1, cookie=cookie)
    try:
        yield sent
    finally:
        ctx.tcg_export._open, ctx.order_transport._call = saved_open, saved_call
        ctx.order_transport._seller_key = saved_seller
        ctx.export, ctx.search = saved_export, saved_search


CASES: List[Tuple[str, Callable[[], None]]] = []


def case(case_id: str):
    def register(fn: Callable[[], None]) -> Callable[[], None]:
        CASES.append((case_id, fn))
        return fn

    return register


# ------------------------------------------------------------------------------ a: profiles


@case("a1")
def two_profiles_need_profile() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()
        code, text = from_chrome(ctx)
        ok(code == 2, "two signed-in profiles stop the command with exit 2", f"exit {code}")
        ok("--profile" in text, "the refusal says to run again with --profile", "")
        ok("--clipboard" in text, "in the terminal the refusal also names --clipboard", "")
        ok(ctx.env.read_bytes() == before, "the refused run writes nothing", "")


@case("a2")
def list_names_signed_in_only() -> None:
    with fixture() as ctx:
        _code, text = from_chrome(ctx)
        ok("Person 1" in text and "Shop" in text, "the list names both signed-in profiles", "")
        ok("NoLogin" not in text, "the list leaves out the profile with no sign-in", "")


@case("a3")
def profile_flag_picks_by_name() -> None:
    with fixture() as ctx:
        code, _text = from_chrome(ctx, "--profile", "shop")
        ok(code == 0, "--profile shop (a display name, any case) runs", f"exit {code}")
        ok(
            written_header(ctx) == f"{TICKET}={SHOP_TICKET}",
            "--profile writes that profile's own ticket, not another profile's",
            "",
        )
    spaced = (
        "Profile 8",
        "Spaced",
        [
            (".tcgplayer.com", TICKET, TICKET_VALUE + " ", "hashed", 365),
            (".tcgplayer.com", "SessB", SESS_B + " ", None, 365),
        ],
    )
    with fixture(profiles=(spaced,)) as ctx:
        code, text = from_chrome(ctx)
        ok(code == 0, "a sign-in with a space at the end of a value is written", f"exit {code}")
        ok(
            written_header(ctx) == f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}",
            "neither the decrypted value nor the clear one keeps its end space",
            "",
        )
        ok(not leaks(text), "the run prints no cookie value", f"{len(leaks(text))} leaked")


@case("a4")
def unreadable_chrome_folder_is_not_no_chrome() -> None:
    @contextlib.contextmanager
    def locked(folder: Path):
        """`folder` at mode 000, so this run cannot list it. The mode comes back on exit."""
        mode = stat.S_IMODE(os.stat(folder).st_mode)
        os.chmod(folder, 0)
        try:
            try:
                os.listdir(folder)
                readable = True
            except PermissionError:
                readable = False
            ok(not readable, "the synthetic Chrome folder is unreadable to this run", "it could be listed, so the case proves nothing")
            yield
        finally:
            os.chmod(folder, mode)

    with fixture(profiles=()) as missing:
        control_code, control_text = raised_code(lambda: missing.tcg_session.choose_profile(missing.chrome))
    ok(control_code == "no_chrome", "a Chrome folder that is missing still says no_chrome", f"got {control_code}")
    clipboard = f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}"

    with fixture() as ctx, locked(ctx.chrome):
        code, reason = raised_code(lambda: ctx.tcg_session.choose_profile(ctx.chrome))
        ok(code == "chrome_unreadable", "a Chrome folder this terminal cannot read is chrome_unreadable", f"got {code}")
        ctx.clipboard = clipboard
        _code, text = from_chrome(ctx)
        ok(ctx.clipboard_reads == 1, "without --profile the clipboard is read once", f"read {ctx.clipboard_reads} time(s)")
        ok(bool(reason) and reason in text, "without --profile the run prints the unreadable reason", "")
        ok(control_text not in text, "without --profile the run does not print the no-profile sentence", "")

    with fixture() as ctx, locked(ctx.chrome):
        from cli import cmd_session

        ctx.clipboard = clipboard
        before = ctx.env.read_bytes()
        code, _text = from_chrome(ctx, "--profile", "person 1")
        ok(code == 2, "--profile with an unreadable Chrome folder exits 2", f"exit {code}")
        args = types.SimpleNamespace(clipboard=False, chrome_dir=str(ctx.chrome), profile="person 1")
        profile_code, _message = raised_code(lambda: cmd_session._source(args, lambda text: None))
        ok(profile_code == "chrome_unreadable", "--profile carries chrome_unreadable, not another code", f"got {profile_code}")
        ok(ctx.clipboard_reads == 0, "--profile never reads the clipboard", f"read {ctx.clipboard_reads} time(s)")
        ok(not ctx.seen, "--profile sends no header to a host", f"{len(ctx.seen)} host call(s)")
        ok(ctx.env.read_bytes() == before, "the refused --profile run writes nothing", "")


@case("a5")
def unreadable_profile_or_network_folder_is_chrome_unreadable() -> None:
    def cannot_stat(path: Path) -> bool:
        try:
            os.stat(path)
        except PermissionError:
            return True
        return False

    scenarios = (
        ("a profile folder at mode 0", "Default", 0, "Default/Network/Cookies"),
        ("a profile's Network folder at mode 0", "Default/Network", 0, "Default/Network/Cookies"),
        ("the Chrome folder listed but not searched", "", 0o444, "Default"),
    )
    # Python 3.14's `Path.is_dir` and `Path.is_file` answer False for a path the Mac refuses to
    # open, where 3.12 (the pinned one) raises. Each scenario runs under both.
    @contextlib.contextmanager
    def python(version: str):
        if version == "3.12":
            yield
            return
        with mock.patch.object(Path, "is_dir", lambda path: os.path.isdir(path)), \
                mock.patch.object(Path, "is_file", lambda path: os.path.isfile(path)):
            yield

    with fixture() as ctx, python("3.14"):
        code, _message = raised_code(lambda: ctx.tcg_session.choose_profile(ctx.chrome, "person 1"))
        ok(code == "returned", "on 3.14 a readable Chrome folder still gives the named profile", f"got {code}")
    with fixture(profiles=()) as ctx, python("3.14"):
        code, _message = raised_code(lambda: ctx.tcg_session.choose_profile(ctx.chrome))
        ok(code == "no_chrome", "on 3.14 a Chrome folder that is missing still says no_chrome", f"got {code}")

    for (label, target, mode, probe), version in ((s, v) for s in scenarios for v in ("3.12", "3.14")):
        label = f"{label} (Python {version})"
        with fixture() as ctx:
            folder = ctx.chrome / target if target else ctx.chrome
            saved = stat.S_IMODE(os.stat(folder).st_mode)
            os.chmod(folder, mode)
            try:
                ok(cannot_stat(ctx.chrome / probe), f"{label}: the probe path is out of reach for this run", "it could be stat'ed, so the case proves nothing")
                with python(version):
                    code, _message = raised_code(lambda: ctx.tcg_session.choose_profile(ctx.chrome))
                ok(code == "chrome_unreadable", f"{label} is chrome_unreadable", f"got {code}")
            finally:
                os.chmod(folder, saved)


@case("a6")
def unreadable_cookies_file_is_chrome_unreadable() -> None:
    def read_default(ctx: Ctx):
        profile = ctx.tcg_session.choose_profile(ctx.chrome, "person 1")
        return ctx.tcg_session.read_chrome(profile, lambda: ctx.password)

    with fixture() as ctx:
        database = ctx.chrome / "Default" / "Network" / "Cookies"
        saved = stat.S_IMODE(os.stat(database).st_mode)
        os.chmod(database, 0)
        try:
            try:
                with open(database, "rb"):
                    pass
                openable = True
            except PermissionError:
                openable = False
            ok(not openable, "the Cookies file is unreadable to this run", "it could be opened, so the case proves nothing")
            code, _message = raised_code(lambda: read_default(ctx))
            ok(code == "chrome_unreadable", "a Cookies file at mode 0 in a listed profile is chrome_unreadable", f"got {code}")
        finally:
            os.chmod(database, saved)

    with fixture() as ctx:
        database = ctx.chrome / "Default" / "Network" / "Cookies"
        database.write_bytes(b"synthetic: not a database\n")
        code, _message = raised_code(lambda: read_default(ctx))
        ok(code == "chrome_db_unreadable", "a readable Cookies file that is not a database stays chrome_db_unreadable", f"got {code}")


# ------------------------------------------------------------------------------ b: the .env write


@case("b1")
def replace_keeps_other_bytes() -> None:
    with fixture() as ctx:
        code, _text = from_chrome(ctx, "--profile", "person 1")
        header = written_header(ctx)
        expect = ENV_LINES.replace(
            f"{COOKIE}=old\r\n".encode(), f"{COOKIE}={header}\r\n".encode()
        )
        ok(code == 0, "the write runs", f"exit {code}")
        ok(
            ctx.env.read_bytes() == expect,
            "every other line keeps its bytes (CRLF, comments, stray line, no final newline)",
            "",
        )
    os_replace = os.replace
    for removable in (False, True):
        with fixture() as ctx:
            before = ctx.env.read_bytes()
            target = os.path.realpath(ctx.env)
            saved = stat.S_IMODE(os.stat(ctx.run).st_mode)
            def failing_replace(source, destination, *args, target=target, removable=removable, **kwargs):
                if os.path.realpath(destination) != target:
                    return os_replace(source, destination, *args, **kwargs)
                if not removable:
                    os.chmod(ctx.run, 0o500)  # the folder now refuses the removal of the temporary copy
                raise OSError("synthetic: the rename failed")

            try:
                with mock.patch.object(envfile.os, "replace", failing_replace):
                    code, text = from_chrome(ctx, "--profile", "person 1")
            finally:
                os.chmod(ctx.run, saved)
            left = list(ctx.run.glob(".env-*"))
            ok(code != 0, "a write whose rename fails does not exit 0", f"exit {code}")
            ok(ctx.env.read_bytes() == before, "the failed write leaves .env as it was", "")
            if removable:
                ok(not left and ".env-" not in text, "a temporary copy that was removed is not warned about (guard)", "")
                continue
            ok(len(left) == 1, "the temporary copy could not be removed and is still there", f"{len(left)} left")
            ok(
                bool(left) and os.path.realpath(left[0]) in text,
                "the output names the leftover temporary copy by its full path",
                "",
            )
            content = [part for part in ("bar baz", "# top comment", "STRAY") if part in text]
            ok(not content and not leaks(text), "the output shows nothing the copy holds", f"{len(content) + len(leaks(text))} found")


@case("b2")
def key_is_never_written_twice() -> None:
    with fixture() as ctx:
        from_chrome(ctx, "--profile", "person 1")
        ok(
            ctx.env.read_bytes().count(COOKIE.encode() + b"=") == 1,
            "the key is written once after a replace",
            "",
        )


@case("b3")
def write_keeps_the_mode() -> None:
    with fixture() as ctx:
        os.chmod(ctx.env, 0o640)
        from_chrome(ctx, "--profile", "person 1")
        mode = stat.S_IMODE(ctx.env.stat().st_mode)
        ok(mode == 0o640, "the file keeps its mode", f"mode {oct(mode)}")


@case("b4")
def second_run_changes_no_byte() -> None:
    with fixture() as ctx:
        from_chrome(ctx, "--profile", "person 1")
        first = ctx.env.read_bytes()
        code, _text = from_chrome(ctx, "--profile", "person 1")
        ok(code == 0 and ctx.env.read_bytes() == first, "a second run changes no byte", f"exit {code}")


@case("b5")
def missing_key_appended_after_no_final_newline() -> None:
    with fixture(env=b"A=1") as ctx:
        code, _text = from_chrome(ctx, "--profile", "person 1")
        data = ctx.env.read_bytes()
        ok(code == 0, "the write runs when the key is absent", f"exit {code}")
        ok(
            data.startswith(b"A=1\n" + COOKIE.encode() + b"=") and data.endswith(b"\n"),
            "a missing key goes on its own line after a file with no final newline",
            "",
        )


# ------------------------------------------------------------------------------ c: no value printed


@case("c1")
def success_prints_no_value() -> None:
    with fixture() as ctx:
        _dry_code, dry = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        code, wrote = from_chrome(ctx, "--profile", "person 1")
        found = leaks(dry + wrote, written_header(ctx))
        ok(code == 0, "the write runs", f"exit {code}")
        ok(not found, "a dry run and a write print no cookie value and no full header", f"{len(found)} leaked")


@case("c2")
def wrong_key_and_bad_clipboard_print_no_value() -> None:
    with fixture() as ctx:
        ctx.password = WRONG_PASSWORD
        ctx.clipboard = bad_clipboard()
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok(code == 2, "--profile with a wrong key and a bad clipboard exits 2", f"exit {code}")
        ok(ctx.clipboard_reads == 0, "--profile never reads the clipboard", f"read {ctx.clipboard_reads} time(s)")
        ok(not leaks(text), "the --profile failure prints no cookie value", f"{len(leaks(text))} leaked")
    with fixture(profiles=(PERSON_1,)) as ctx:  # one signed-in profile, so no --profile is needed to choose it
        ctx.password = WRONG_PASSWORD
        ctx.clipboard = bad_clipboard()
        code, text = from_chrome(ctx)
        ok(code == 1, "without --profile, a wrong key and a bad clipboard still fall back and exit 1", f"exit {code}")
        ok(ctx.clipboard_reads == 1, "without --profile, the clipboard is read once", f"read {ctx.clipboard_reads} time(s)")
        ok(not leaks(text), "the fallback failure prints no cookie value", f"{len(leaks(text))} leaked")


@case("c3")
def bad_pasted_header_prints_no_value() -> None:
    with fixture() as ctx:
        ctx.clipboard = bad_clipboard()
        code, text = session(ctx, "--clipboard")
        ok(code == 1, "a bad pasted header fails with exit 1", f"exit {code}")
        ok(not leaks(text), "the bad pasted header prints no cookie value", f"{len(leaks(text))} leaked")


@case("c4")
def host_exception_reported_by_class_name() -> None:
    with fixture() as ctx:

        def raises(cookie):
            raise RuntimeError("synthetic exception text carrying " + TICKET_VALUE)

        ctx.export = raises
        code, text = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        ok(code == 0, "a host check that raises does not stop a dry run", f"exit {code}")
        ok("RuntimeError" in text, "the host check is reported by its exception's class name", "")
        ok(not leaks(text), "the exception's own text is never printed", f"{len(leaks(text))} leaked")


# ------------------------------------------------------------------------------ d: the v10 shapes


@case("d1")
def plain_shape_decrypts() -> None:
    with fixture() as ctx:
        good, text = decrypt(ctx, encrypt(SESS_B, ".tcgplayer.com", hashed=False), ".tcgplayer.com")
        ok(
            good and text == SESS_B,
            "a v10 value without the host-hash prefix decrypts to its text",
            f"returned {len(text)} characters" if good else f"raised {text}",
        )


@case("d2")
def hashed_shape_decrypts() -> None:
    with fixture() as ctx:
        good, text = decrypt(ctx, encrypt(TICKET_VALUE, ".tcgplayer.com", hashed=True), ".tcgplayer.com")
        ok(
            good and text == TICKET_VALUE,
            "a v10 value with the SHA-256 host-hash prefix decrypts to its text",
            f"returned {len(text)} characters" if good else f"raised {text}",
        )


@case("d3")
def wrong_key_refused() -> None:
    with fixture() as ctx:
        good, text = decrypt(ctx, encrypt(SESS_B, ".tcgplayer.com", hashed=False), ".tcgplayer.com", key=WRONG_KEY)
        ok(
            not good and text == "decrypt_failed",
            "a wrong key is refused with decrypt_failed",
            "returned a value" if good else f"raised {text}",
        )


@case("d4")
def listing_shows_the_stripped_length() -> None:
    with fixture() as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        length = listed_length(text, TICKET)
        ok(code == 0, "the dry run lists the cookies", f"exit {code}")
        ok(
            length == len(TICKET_VALUE),
            "the listed ticket has its own length, so the host-hash prefix was stripped",
            f"listed {length}",
        )


# ------------------------------------------------------------------------------ e: the pasted header


@case("e1")
def clipboard_without_ticket_refused() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()
        ctx.clipboard = "Cookie: a=1; b=2"
        code, _text = session(ctx, "--clipboard")
        ok(code == 1, "a clipboard header with no ticket is refused with exit 1", f"exit {code}")
        ok(ctx.env.read_bytes() == before, "the refused clipboard writes nothing", "")
    # A pair with a ticket beside a name that is no cookie name, or a value that is not printable ASCII.
    for label, part in (("a name with a space", "bad name=1"), ("a value with a control character", "SessB=a\x01b")):
        with fixture() as ctx:
            code, _message = raised_code(lambda part=part: ctx.tcg_session.parse_header(f"{TICKET}={TICKET_VALUE}; {part}"))
            ok(code == "clipboard_not_cookie", f"{label} is refused as no Cookie header", code)


@case("e2")
def ticketless_refusal_names_the_ticket() -> None:
    with fixture() as ctx:
        ctx.clipboard = "Cookie: a=1; b=2"
        _code, text = session(ctx, "--clipboard")
        ok(TICKET in text, f"the refusal names {TICKET} as the missing cookie", "")


# ------------------------------------------------------------------------------ f: what is left out


@case("f1")
def expired_cookie_left_out() -> None:
    with fixture() as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        names = listed_names(text)
        ok(code == 0 and names, "the dry run lists the live cookies", f"exit {code}, {len(names)} names")
        ok("Old" not in names, "an expired cookie is left out of the header", "")


@case("f2")
def lookalike_host_left_out() -> None:
    with fixture() as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        names = listed_names(text)
        ok(code == 0 and names, "the dry run lists the live cookies", f"exit {code}, {len(names)} names")
        ok("Look" not in names, "a cookie on a lookalike host (nottcgplayer.com) is left out", "")


# ------------------------------------------------------------------------------ g: the host check


def refusal(module, code: str) -> Callable[[Optional[str]], None]:
    def raise_it(cookie):
        raise module.FetchRefusal(code, "synthetic refusal")

    return raise_it


@case("g1")
def dead_session_writes_nothing() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()
        ctx.export = refusal(ctx.tcg_export, "tcg_session_expired")
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok(
            code == 1 and "REFUSED (tcg_session_expired)" in text,
            "a session the export host refuses exits 1 and says so",
            f"exit {code}",
        )
        ok(ctx.env.read_bytes() == before, "a dead session writes nothing", "")


@case("g2")
def unreachable_and_inconclusive_say_not_verified() -> None:
    with fixture() as ctx:

        def unreachable(cookie):
            raise OSError("synthetic: no route to host")

        ctx.export = unreachable
        ctx.search = refusal(ctx.order_transport, "order_seller_key_rejected")
        _code, text = from_chrome(ctx, "--profile", "person 1")
        count = text.count("not verified live")
        ok(count == 2, "an unreachable host and an inconclusive host are each printed as not verified live", f"count {count}")


@case("g3")
def unreachable_write_goes_ahead() -> None:
    with fixture() as ctx:

        def unreachable(cookie):
            raise OSError("synthetic: no route to host")

        ctx.export = unreachable
        ctx.search = refusal(ctx.order_transport, "order_seller_key_rejected")
        code, _text = from_chrome(ctx, "--profile", "person 1")
        ok(
            code == 0 and written_header(ctx).startswith(f"{TICKET}={TICKET_VALUE}"),
            "when both hosts are unreachable or inconclusive, the new header is written",
            f"exit {code}",
        )


@case("g4")
def new_header_sent_to_both_hosts() -> None:
    with fixture() as ctx:
        from_chrome(ctx, "--profile", "person 1")
        header = written_header(ctx)
        ok(
            ctx.seen == [("export", header), ("order", header)],
            "the new header goes to the export host and to the order host before it is saved",
            f"{len(ctx.seen)} host calls",
        )


# ------------------------------------------------------------------------------ F: the session's edge cases


@case("F1")
def login_page_served_as_a_200_is_unclear_and_written() -> None:
    with fixture() as ctx:
        page = (200, {"Content-Type": "text/html; charset=utf-8"}, b"<!DOCTYPE html><title>Sign in</title>")
        with real_hosts(ctx, page, ORDER_OK) as sent:
            code, text = from_chrome(ctx, "--profile", "person 1")
        header = written_header(ctx)
        ok(code == 0, "a 200 login page from the export host does not stop the write", f"exit {code}")
        ok(
            "not verified live: export host sent a web page" in text,
            "the line says the export host sent a web page and the session is not verified live",
            "",
        )
        ok(("export", header) in sent, "the written header is the one the export host was sent", "")
        ok(header.startswith(f"{TICKET}={TICKET_VALUE}"), "the cookie is written", "")
        ok(not leaks(text, header), "that line prints no cookie value", f"{len(leaks(text, header))} leaked")


@case("F2")
def named_profile_chrome_failure_never_falls_back() -> None:
    def keychain_refused(ctx: Ctx) -> None:
        def refuse() -> bytes:
            raise ctx.tcg_session.SessionProblem("keychain_refused", "synthetic: the Keychain refused")

        ctx.tcg_session.keychain_password = refuse

    def wrong_key(ctx: Ctx) -> None:
        ctx.password = WRONG_PASSWORD

    scenarios = (
        ("no Chrome profile", {"profiles": ()}, "person 1", None),
        ("no sign-in in the named profile", {}, "NoLogin", None),
        ("a Keychain refusal", {}, "person 1", keychain_refused),
        ("a cookie that does not decrypt", {}, "person 1", wrong_key),
    )
    for label, options, profile, setup in scenarios:
        with fixture(**options) as ctx:
            before = ctx.env.read_bytes()
            ctx.clipboard = f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}"
            if setup:
                setup(ctx)
            code, text = from_chrome(ctx, "--profile", profile)
            ok(code == 2, f"{label}: --profile exits 2", f"exit {code}")
            named = text.count(f"Chrome profile {profile!r}")
            ok(named == 1, f"{label}: the refusal names the profile, once", f"{named} time(s)")
            ok(ctx.clipboard_reads == 0, f"{label}: the clipboard is never read", f"read {ctx.clipboard_reads} time(s)")
            ok(not ctx.seen, f"{label}: no clipboard header is sent to a host", f"{len(ctx.seen)} host calls")
            ok(ctx.env.read_bytes() == before, f"{label}: the refused run writes nothing", "")


@case("F3")
def dry_run_leaves_env_bytes_identical() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()
        code, text = from_chrome(ctx, "--profile", "person 1", "--dry-run")
        ok(code == 0 and "Nothing was written" in text, "the dry run exits 0 and says nothing was written", f"exit {code}")
        ok(ctx.env.read_bytes() == before, "--dry-run leaves the bytes of .env identical", "")


@case("F4")
def order_host_refusal_blocks_write_while_export_accepts() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()
        ctx.search = refusal(ctx.order_transport, "order_session_expired")
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok("export host: the session was accepted" in text, "the export host accepts the session", "")
        ok(
            code == 1 and "REFUSED (order_session_expired)" in text,
            "the order host's dead-session refusal exits 1 and says so",
            f"exit {code}",
        )
        ok(ctx.env.read_bytes() == before, "the order host's refusal writes nothing", "")


@case("F5")
def last_of_two_cookie_lines_is_the_one_written_and_read() -> None:
    env = b"FOO=1\r\nTCGPLAYER_STORE_COOKIE=first-old\r\nBAR=2\r\nTCGPLAYER_STORE_COOKIE=last-old\r\n"
    with fixture(env=env) as ctx:
        code, _text = from_chrome(ctx, "--profile", "person 1")
        header = ctx.seen[0][1]
        expect = env.replace(b"TCGPLAYER_STORE_COOKIE=last-old\r\n", f"{COOKIE}={header}\r\n".encode())
        ok(code == 0, "the write runs", f"exit {code}")
        ok(ctx.env.read_bytes() == expect, "the last cookie line is replaced and the first is kept", "")
        ok(envfile._parse(ctx.env).get(COOKIE) == header, "the parser returns the last cookie line's value", "")
    # `.env` reading strips a quote at the end of a line, so a value that ends in one must not end the line.
    with fixture() as ctx:
        ctx.clipboard = f'{TICKET}={TICKET_VALUE}; SessB={SESS_B}"'
        code, _text = session(ctx, "--clipboard")
        ok(code == 0, "a header whose last value ends in a quote is saved", f"exit {code}")
        ok(
            envfile._parse(ctx.env).get(COOKIE) == f'SessB={SESS_B}"; {TICKET}={TICKET_VALUE}',
            "the value that ends in a quote reads back whole from .env",
            "",
        )


@case("F6")
def host_that_starts_with_the_domain_is_left_out() -> None:
    with fixture() as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok(
            code == 0 and f"{TICKET}={TICKET_VALUE}" in written_header(ctx),
            "the write runs and keeps the real ticket",
            f"exit {code}",
        )
        ok("Evil" not in listed_names(text), "a cookie on tcgplayer.com.evil.example is not listed", "")
        ok(EVIL_VALUE not in written_header(ctx), "a cookie on tcgplayer.com.evil.example is not in the header", "")


@case("F7")
def quiet_replaces_every_cookie_value_and_the_header() -> None:
    with fixture() as ctx:
        from cli import cmd_session

        printed: List[str] = []
        quiet = cmd_session._Quiet(printed.append)
        header = f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}"
        quiet.hide([ctx.tcg_session.Cookie(TICKET, TICKET_VALUE), ctx.tcg_session.Cookie("SessB", SESS_B)], header)
        quiet(f"header {header} and ticket {TICKET_VALUE}")
        ok(
            printed == ["header [hidden] and ticket [hidden]"],
            "_Quiet prints [hidden] for the header and for each cookie value",
            f"{len(printed)} line(s) printed",
        )


@case("F8a")
def clipboard_flag_writes_the_clipboard_header() -> None:
    with fixture() as ctx:
        ctx.clipboard = f"{TICKET}={WORK_VALUE}; SessB={SESS_B}"
        code, text = session(ctx, "--clipboard")
        ok(code == 0, "--clipboard with a good header writes and exits 0", f"exit {code}")
        ok("asked for with --clipboard" in text, "the output names the clipboard as the source", "")
        ok(
            sorted(written_header(ctx).split("; ")) == sorted(ctx.clipboard.split("; ")),
            "the written header is the clipboard's, not Chrome's",
            "",
        )
    with fixture() as ctx:
        ctx.clipboard = f"{TICKET}={WORK_VALUE}; SessB={SESS_B}"
        before = ctx.env.read_bytes()
        code, text = from_chrome(ctx, "--clipboard", "--profile", "shop")
        ok(code == 2, "--clipboard with --profile is refused with exit 2", f"exit {code}")
        ok("--clipboard" in text and "--profile" in text, "the refusal names both flags", "")
        ok(ctx.clipboard_reads == 0 and not ctx.seen, "the refused pair reads no clipboard and asks no host", f"{ctx.clipboard_reads} read(s), {len(ctx.seen)} call(s)")
        ok(ctx.env.read_bytes() == before, "the refused pair writes nothing", "")


@case("F8b")
def shell_variable_of_the_same_name_is_warned_about() -> None:
    with fixture() as ctx:
        os.environ[COOKIE] = "synthetic-shell-0006"
        try:
            code, text = from_chrome(ctx, "--profile", "person 1")
        finally:
            os.environ.pop(COOKIE, None)
        ok(code == 0, "the write runs with a shell variable of that name set", f"exit {code}")
        ok(
            "WARNING" in text and "also set in this shell" in text,
            "a real shell variable of that name is warned about",
            "",
        )


@case("F8c")
def second_cookie_line_is_noted_by_count() -> None:
    env = b"TCGPLAYER_STORE_COOKIE=old-one\r\nTCGPLAYER_STORE_COOKIE=old-two\r\n"
    with fixture(env=env) as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok(code == 0, "the write runs", f"exit {code}")
        ok("holds 1 other line(s)" in text, "a second cookie line is noted by count", "")


@case("F8d")
def symlinked_env_is_written_through() -> None:
    with fixture() as ctx:
        real = ctx.env.with_name("real.env")
        real.write_bytes(ENV_LINES)
        ctx.env.unlink()
        ctx.env.symlink_to(real)
        code, _text = from_chrome(ctx, "--profile", "person 1")
        header = written_header(ctx)
        ok(code == 0, "the write runs through a symlinked .env", f"exit {code}")
        ok(ctx.env.is_symlink(), "the .env link is kept", "")
        ok(
            f"{COOKIE}={header}\r\n".encode() in real.read_bytes(),
            "the new cookie line is written into the file the link names",
            "",
        )


@case("F8e")
def cookie_set_twice_keeps_the_domain_wide_one() -> None:
    with fixture(profiles=(DUP_PROFILE,)) as ctx:
        code, text = from_chrome(ctx)
        header = written_header(ctx)
        ok(code == 0, "the write runs", f"exit {code}")
        ok(f"SessB={SESS_B}" in header and SESS_2 not in header, "the cookie set for the whole domain is kept", "")
        ok("SessB was set twice; kept one" in text, "the note says the name was set twice", "")


@case("F9")
def latin1_byte_in_env_does_not_stop_the_reads() -> None:
    with fixture(env=ENV_LINES + b"\r\nCAFE=caf\xe9\r\n") as ctx:
        code, text = from_chrome(ctx, "--profile", "person 1")
        last = text.strip().splitlines()[-1] if text.strip() else ""
        ok(code == 0 and "WROTE" in text, "the write runs past a Latin-1 byte", f"exit {code}: {last}")
        ok(b"CAFE=caf\xe9\r\n" in ctx.env.read_bytes(), "the Latin-1 line keeps its byte", "")
        try:
            count = envfile.holders(COOKIE)
            shadowed = envfile.is_shadowed(COOKIE)
        except Exception as caught:
            ok(False, "holders and is_shadowed answer without raising", type(caught).__name__)
        else:
            ok(count == 1 and shadowed is False, "holders counts one line and is_shadowed is False", f"{count}, {shadowed}")
        header = written_header(ctx)
        envfile._loaded = False  # a new process, which reads the file that holds the byte
        envfile._from_file.clear()
        os.environ.pop(COOKIE, None)
        os.environ.pop(envfile.FROM_FILE_ENV, None)
        try:
            read = (envfile.get_live(COOKIE), envfile.get_live("LAST"))
        except Exception as caught:
            ok(False, "the app reads .env past a Latin-1 byte", type(caught).__name__)
        else:
            ok(read == (header, "1") and header.startswith(TICKET), "the app reads .env past a Latin-1 byte", "")


@case("F12")
def two_profiles_with_one_name_refuse() -> None:
    with fixture(profiles=SAME_NAME) as ctx:
        before = ctx.env.read_bytes()
        code, text = from_chrome(ctx, "--profile", "work")
        ok(code == 2, "two profiles with the display name Work exit 2", f"exit {code}")
        ok("Profile 4" in text and "Profile 5" in text, "the refusal lists both profiles", "")
        ok("--profile" in text, "in the terminal the refusal of a shared name says to run with --profile", "")
        ok(ctx.env.read_bytes() == before, "the refused run writes nothing", "")
        # The command says which of the two it took, and which one is signed out.
        _code, text = from_chrome(ctx, "--profile", "Profile 5", "--dry-run")
        source = next((line for line in text.splitlines() if "source:" in line), "")
        ok("Profile 5" in source, "the source line tells the two profiles of one name apart", source)
    with fixture(profiles=((*SAME_NAME[0][:2], NO_LOGIN[2]), SAME_NAME[1])) as ctx:
        code, text = from_chrome(ctx, "--profile", "Profile 4")
        ok(code == 2 and "holds no" in text, "control: the signed-out profile is refused", f"exit {code}")
        ok("Profile 4" in text, "and the refusal tells which of the two is signed out", text)


@case("F14")
def ctrl_c_during_session_says_interrupted() -> None:
    with fixture() as ctx:
        before = ctx.env.read_bytes()

        def interrupt():
            raise KeyboardInterrupt

        ctx.tcg_session.keychain_password = interrupt
        code, text = from_chrome(ctx, "--profile", "person 1")
        ok(code == 130, "Ctrl-C exits 130", f"exit {code}")
        ok("interrupted." in text, "Ctrl-C prints interrupted.", "")
        ok("Batch ids" not in text, "the batch-ids line is not printed for session", "")
        ok(ctx.env.read_bytes() == before, "an interrupted run writes nothing", "")


# ------------------------------------------------------------------------------ H: what each host answers

LOGON = {"Location": "https://www.tcgplayer.com/account/logon?returnUrl=%2f"}


@case("H1")
def order_page_served_as_a_200_is_unclear_and_written() -> None:
    with fixture() as ctx:
        page = (200, {"Content-Type": "text/html"}, b"<html><title>Sign in</title></html>")
        with real_hosts(ctx, EXPORT_OK, page) as sent:
            code, text = from_chrome(ctx, "--profile", "person 1")
        header = written_header(ctx)
        ok(code == 0, "a 200 HTML page from the order host does not stop the write", f"exit {code}")
        ok(
            "not verified live: order host sent a web page" in text,
            "the line says the order host sent a web page and the session is not verified live",
            "",
        )
        ok(("order", header) in sent, "the written header is the one the order host was sent", "")
        ok(header.startswith(f"{TICKET}={TICKET_VALUE}"), "the cookie is written", "")
        ok(not leaks(text, header), "that line prints no cookie value", f"{len(leaks(text, header))} leaked")


@case("H2")
def logon_redirect_and_401_on_either_host_stop_the_write() -> None:
    answers = (
        ("the export host's logon redirect", (302, LOGON, b""), ORDER_OK, "tcg_session_expired"),
        ("the export host's 401", (401, {}, b""), ORDER_OK, "tcg_session_expired"),
        ("the order host's logon redirect", EXPORT_OK, (302, LOGON, b""), "order_session_expired"),
        ("the order host's 401", EXPORT_OK, (401, {}, b""), "order_session_expired"),
    )
    for label, export_reply, order_reply, named in answers:
        with fixture() as ctx:
            before = ctx.env.read_bytes()
            with real_hosts(ctx, export_reply, order_reply):
                exit_code, text = from_chrome(ctx, "--profile", "person 1")
            ok(
                exit_code == 1 and f"REFUSED ({named})" in text,
                f"{label} exits 1 and says REFUSED ({named})",
                f"exit {exit_code}",
            )
            ok(ctx.env.read_bytes() == before, f"{label} leaves .env unchanged", "")
    # The logon redirect is an answer to read: the one sender must not follow it with the cookie.
    with fixture():
        from server import portal_http

        with mock.patch.object(portal_http.net, "open") as opened:
            portal_http.send(
                urllib.request.Request("https://store.tcgplayer.com/synthetic"), timeout=1, max_bytes=10,
                unreachable=lambda caught: caught, dropped=lambda: OSError(),
            )
        followed = opened.call_args.kwargs.get("follow_redirects")
        ok(followed is False, "the portal sender does not follow a redirect", f"follow_redirects={followed}")


@case("H3")
def forbidden_on_either_host_is_unclear_and_written() -> None:
    answers = (
        ("the export host's 403", (403, {}, b""), ORDER_OK, "tcg_blocked"),
        ("the order host's 403", EXPORT_OK, (403, {}, b""), "order_seller_key_rejected"),
    )
    for label, export_reply, order_reply, named in answers:
        with fixture() as ctx:
            with real_hosts(ctx, export_reply, order_reply):
                exit_code, text = from_chrome(ctx, "--profile", "person 1")
            ok(exit_code == 0, f"{label} does not stop the write", f"exit {exit_code}")
            ok(f"not verified live ({named})" in text, f"{label} is printed as not verified live ({named})", "")
            ok(written_header(ctx).startswith(f"{TICKET}={TICKET_VALUE}"), f"{label} lets the cookie be written", "")


@case("R1")
def app_refusal_codes_for_a_200_web_page() -> None:
    def code_of(call: Callable[[], object]) -> str:
        try:
            with contextlib.redirect_stderr(io.StringIO()):  # the order host prints a line to stderr
                call()
        except Exception as caught:
            return str(getattr(caught, "code", type(caught).__name__))
        return "no refusal"

    cookie = f"{TICKET}={TICKET_VALUE}"
    page = (200, {"Content-Type": "text/html; charset=utf-8"}, b"<!DOCTYPE html><title>Sign in</title>")
    with fixture() as ctx, real_hosts(ctx, page, page):
        filters_code = code_of(lambda: ctx.real_filters(89, cookie=cookie))
        search_code = code_of(lambda: ctx.real_search(page_size=1, cookie=cookie))
    ok(
        filters_code == "tcg_filters_unreadable",
        "filters on a 200 HTML page refuses with tcg_filters_unreadable",
        f"gave {filters_code}",
    )
    ok(
        search_code == "order_session_expired",
        "search on a 200 HTML page refuses with order_session_expired",
        f"gave {search_code}",
    )


# ------------------------------------------------------------------------ s: the Session button's routes
#
# `GET /session`, `POST /session/save` and `POST /session/undo` (docs/design/session-button/). Each case
# drives the REAL capture server over loopback HTTP, in process, with the store under the case's run
# folder. A tree with no such route answers 404 and each assert fails on that answer, so the red is an
# assert and never an import. The route reads these fakes at call time, through the modules: the
# Chrome folder, the Keychain, the clipboard, the clock (`tcg_session.time`), the two hosts and `.env`.

ENV_OLD = "synthetic-envold-0011"  # only ever in `.env` before a save; no Chrome folder holds it
CLIPBOARD_OK = f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}"
CLIPBOARD_NO_TICKET = f"SessB={SESS_B}"
LAN_ORIGIN = "http://banchi.lan:8000"
ALIEN_ORIGIN = "http://evil.example"
UTC_DATE = datetime.fromtimestamp(NOW, tz=timezone.utc).strftime("%Y-%m-%d").encode()


def clock_days(days: float) -> float:
    return float(NOW) + days * DAY


def set_clock(ctx: Ctx, at: float) -> None:
    """The route's clock: `tcg_session.time`, which the fixture already puts at NOW and restores on exit."""
    ctx.tcg_session.time = types.SimpleNamespace(time=lambda: at)


@contextlib.contextmanager
def running(ctx: Ctx, peer: str = ""):
    """The real capture server on a loopback port, with its store under this case's run folder.

    `peer`, when given, is the address the handler is told the caller has, so one loopback socket stands
    in for a phone or another machine on the LAN. Every answer and every log record lands in `ctx.answers`."""
    from harness.tests.t7.common import QuietHandler, _spawn_server
    from server import capture_server

    handler = QuietHandler
    if peer:

        class AsPeer(QuietHandler):
            def __init__(self, request, client_address, server):
                super().__init__(request, (peer, client_address[1]), server)

        handler = AsPeer

    class Logs(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            ctx.answers.append(self.format(record))

    logs = Logs()
    root = logging.getLogger()
    root.addHandler(logs)
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), handler)
    thread = _spawn_server(httpd)
    try:
        yield httpd.server_address[1]
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(5)
        root.removeHandler(logs)


def as_dict(raw: bytes) -> dict:
    try:
        value = json.loads(raw.decode("utf-8", "replace"))
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def call(ctx: Ctx, port: int, method: str, path: str, *, payload=None, origin=None, extra=None) -> Tuple[int, dict]:
    """One request. Its status and parsed body; its body, headers and any console output go to `ctx.answers`."""
    from harness.tests.t7.common import request

    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        status, raw, headers = request(port, method, path, origin=origin, payload=payload, extra_headers=extra)
    ctx.answers.append(out.getvalue() + raw.decode("utf-8", "replace") + " ".join(f"{k}: {v}" for k, v in headers.items()))
    return status, as_dict(raw)


def answers_leak(ctx: Ctx, header: str = "") -> List[str]:
    return leaks("\n".join(ctx.answers), header)


def error_of(body: dict) -> dict:
    error = body.get("error")
    return error if isinstance(error, dict) else {}


def state_of(body: dict) -> Optional[str]:
    """A success's `state`, or a refusal's `error.data.state`."""
    if "state" in body:
        return body.get("state")
    data = error_of(body).get("data")
    return data.get("state") if isinstance(data, dict) else None


@contextlib.contextmanager
def spy(ctx: Ctx, name: str):
    """Records each call to `tcg_session.<name>` and still makes it. The attribute is put back on exit."""
    calls: List[str] = []
    real = getattr(ctx.tcg_session, name)

    def watch(*args, **kwargs):
        calls.append(name)
        return real(*args, **kwargs)

    setattr(ctx.tcg_session, name, watch)
    try:
        yield calls
    finally:
        setattr(ctx.tcg_session, name, real)


@case("S1")
def status_before_any_save_is_empty() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        with running(ctx) as port:
            status, body = call(ctx, port, "GET", "/session")
        ok(status == 200, "GET /session answers 200 before any save", f"status {status}")
        ok(body.get("on_mac") is True, "GET /session says the caller is the Mac", f"on_mac {body.get('on_mac')!r}")
        ok(
            body.get("saved_at") is None and body.get("saved_days_ago") is None,
            "with no save recorded, saved_at and saved_days_ago are null",
            "",
        )


@case("S2")
def save_from_chrome_writes_and_answers_saved() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={"source": "chrome"})
        header = written_header(ctx)
        ok(
            status == 200 and body.get("state") == "saved",
            "a save from Chrome answers 200 with state saved",
            f"status {status}, state {body.get('state')!r}",
        )
        ok(ctx.env.read_bytes() != before and header.startswith(f"{TICKET}={TICKET_VALUE}"), "the cookie header is written to .env", "")
        checks = {row.get("host"): row.get("verdict") for row in body.get("checks", []) if isinstance(row, dict)}
        ok(
            checks == {"export host": "ok", "order host": "ok"},
            "both hosts accepted the session, and the answer says so",
            f"checks {checks}",
        )
        ok(
            body.get("source") == "chrome" and body.get("profile") == "Person 1",
            "the answer names the source and the one profile it came from",
            f"source {body.get('source')!r}, profile {body.get('profile')!r}",
        )
        ok(
            not answers_leak(ctx, header),
            "the answer, its headers and the log carry no cookie value and no full header",
            f"{len(answers_leak(ctx, header))} leaked",
        )


@case("S3")
def page_from_a_host_is_saved_and_not_confirmed() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        page = (200, {"Content-Type": "text/html; charset=utf-8"}, b"<!DOCTYPE html><title>Sign in</title>")
        with real_hosts(ctx, page, ORDER_OK), running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            _, seen = call(ctx, port, "GET", "/session")
        header = written_header(ctx)
        ok(
            status == 200 and body.get("state") == "unverified",
            "a web page from a host answers 200 with state unverified",
            f"status {status}, state {body.get('state')!r}",
        )
        ok(header.startswith(f"{TICKET}={TICKET_VALUE}"), "an unverified session is still written", "")
        ok(seen.get("saved_days_ago") == 0, "an unverified save records its time, as a saved one does", f"{seen.get('saved_days_ago')!r}")
        ok(not answers_leak(ctx, header), "that answer carries no cookie value and no full header", "")


@case("S4")
def dead_session_is_refused_and_writes_nothing() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        ctx.export = refusal(ctx.tcg_export, "tcg_session_expired")
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            _, seen = call(ctx, port, "GET", "/session")
        error = error_of(body)
        ok(
            status == 409 and error.get("code") == "tcg_session_expired",
            "a session the export host refuses answers 409 tcg_session_expired",
            f"status {status}, code {error.get('code')!r}",
        )
        ok(state_of(body) == "refused", "that refusal names the state refused", f"state {state_of(body)!r}")
        ok(ctx.env.read_bytes() == before, "a dead session writes nothing to .env", "")
        ok(seen.get("saved_at") is None, "a dead session records no save time", "")


def offered(body: dict) -> List[Tuple[object, object]]:
    """The (label, folder) of each profile choice a refusal offers. A choice that is not exactly those two
    fields reads as (None, the choice), so an assert fails and names it."""
    data = error_of(body).get("data")
    choices = data.get("profiles") if isinstance(data, dict) else None
    return [
        (one["label"], one["folder"]) if isinstance(one, dict) and set(one) == {"label", "folder"} else (None, one)
        for one in choices or []
    ]


def folders_of(body: dict) -> List[object]:
    return [folder for _label, folder in offered(body)]


def labeled(body: dict, *names: str) -> bool:
    """One text label per name, each holding its name, and no two alike."""
    labels = [label for label, _folder in offered(body)]
    return (
        len(labels) == len(names)
        and len(set(map(str, labels))) == len(labels)
        and all(isinstance(label, str) and name in label for label, name in zip(labels, names))
    )


def names_no_flag(said: str) -> bool:
    """A refusal the app shows holds no terminal instruction: the app has nothing to run."""
    return bool(said) and not re.search(r"--[a-z]|run again", said, re.I)


def names_no_terminal(said: str) -> bool:
    """And nothing that only a person at a terminal can do: no "this terminal" and no `make` target."""
    return bool(said) and not re.search(r"\bterminal\b|`make |\bmake venv\b", said, re.I)


@case("R2")
def no_saved_sign_in_names_the_press_on_the_orders_host() -> None:
    """Orders draws these two sentences as they are, so they say the press and not the browser's inner parts."""
    with fixture(env=b"FOO=bar\n") as ctx:
        cookie_line = f"{COOKIE}=not a cookie\n".encode()
        for code, env in (("order_cookie_missing", b"FOO=bar\n"), ("order_cookie_malformed", cookie_line)):
            ctx.env.write_bytes(env)
            os.environ.pop(COOKIE, None)
            envfile._loaded = False
            envfile._from_file.clear()
            got, said = raised_code(ctx.order_transport._session)
            ok(got == code, f"control: the saved value is refused as {code}", f"got {got}")
            ok("Use Chrome" in said, f"{code} names the Use Chrome's Sign-in press", said)
            ok(
                not re.search(r"cookie header|network tab|\.env\b", said, re.I),
                f"{code} asks for no header, network tab or .env edit",
                said,
            )


@case("R3")
def no_session_refusal_of_a_route_names_the_terminal() -> None:
    """Screens show these sentences, so each names the press and nothing that a terminal or a settings file does."""
    with fixture(env=b"FOO=bar\n") as ctx:
        from server import tcg_import

        export, orders = ctx.tcg_export, ctx.order_transport
        bad_line = f"{COOKIE}=not a cookie\n".encode()
        live_line = f"{COOKIE}={TICKET}={TICKET_VALUE}\n".encode()
        page = {"Content-Type": "text/html; charset=utf-8"}

        def with_env(env: bytes, call: Callable[[], object]) -> Callable[[], object]:
            def run():
                ctx.env.write_bytes(env)
                os.environ.pop(COOKIE, None)
                envfile._loaded = False
                envfile._from_file.clear()
                return call()

            return run

        def redirected_write():
            saved = export._open
            export._open = lambda url, **kwargs: (302, {"Location": "https://store.tcgplayer.com/login"}, b"")
            try:
                return tcg_import._post("/admin/synthetic", {})
            finally:
                export._open = saved

        for what, code, call in (
            ("export, no saved sign-in", "tcg_cookie_missing", with_env(b"FOO=bar\n", export._session)),
            ("export, a bad saved sign-in", "tcg_cookie_malformed", with_env(bad_line, export._session)),
            ("export, refused", "tcg_session_expired", lambda: export._check_response(401, {}, "https://store.tcgplayer.com/x")),
            ("export, a web page", "tcg_session_expired", lambda: export._check_body(b"<!DOCTYPE html><title>Log in</title>", page)),
            ("import, the login redirect", "tcg_session_expired", with_env(live_line, redirected_write)),
            ("orders, refused", "order_session_expired", lambda: orders._check_status(401, {}, b"")),
            ("orders, a web page", "order_session_expired", lambda: orders._parse(b"<!DOCTYPE html>", page)),
        ):
            got, said = raised_code(call)
            ok(got == code, f"control: {what} is refused as {code}", f"got {got}")
            ok("Use Chrome" in said, f"{what} names the Use Chrome's Sign-in press", said)
            ok(
                names_no_terminal(said) and not re.search(r"cookie header|network tab|\.env\b|\./banchi|TCGPLAYER_|settings file", said),
                f"{what} names no terminal, variable, .env or network tab",
                said,
            )


@case("S5")
def several_profiles_are_named_and_one_is_picked() -> None:
    with fixture(profiles=(PERSON_1, SHOP, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(
                status == 409 and state_of(body) == "profiles",
                "two signed-in profiles answer 409 with state profiles",
                f"status {status}, state {state_of(body)!r}",
            )
            ok(
                folders_of(body) == ["Default", "Profile 2"] and labeled(body, "Person 1", "Shop"),
                "each signed-in profile is offered as a label and a folder, and nothing more",
                f"{offered(body)}",
            )
            said = str(error_of(body).get("message"))
            ok(names_no_flag(said), "the app's refusal for two signed-in profiles names no terminal flag", said)
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Nobody"})
            ok(
                folders_of(body) == ["Default", "Profile 2"] and labeled(body, "Person 1", "Shop"),
                "a name no profile has offers the signed-in profiles only",
                f"{offered(body)}",
            )
            ok(ctx.env.read_bytes() == before, "the refused saves write nothing", "")
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
        ok(
            status == 200 and body.get("profile") == "Shop",
            "a save that sends one folder answers 200 for that profile",
            f"status {status}, profile {body.get('profile')!r}",
        )
        ok(written_header(ctx).startswith(f"{TICKET}={SHOP_TICKET}"), "that profile's sign-in is the one written", "")

    same_name = (
        ("Profile 4", "Work", [(".tcgplayer.com", TICKET, WORK_VALUE, "plain", 365)]),
        ("Profile 5", "Work", [(".tcgplayer.com", TICKET, SHOP_TICKET, "plain", 365)]),
    )
    with fixture(profiles=same_name) as ctx:
        with running(ctx) as port:
            _, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(
                folders_of(body) == ["Profile 4", "Profile 5"] and labeled(body, "Work", "Work"),
                "two profiles of one name are two different choices, each with its own folder",
                f"{offered(body)}",
            )
            label = {folder: label for label, folder in offered(body)}.get("Profile 5")
            _, by_name = call(ctx, port, "POST", "/session/save", payload={"profile": "Work"})
            said = str(error_of(by_name).get("message"))
            ok(
                error_of(by_name).get("code") == "ambiguous_profile" and names_no_flag(said),
                "the app's refusal for a shared name names no terminal flag",
                said,
            )
            status, saved = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 5"})
        ok(
            status == 200 and written_header(ctx) == f"{TICKET}={SHOP_TICKET}",
            "and the second one's folder writes the second one's sign-in",
            f"status {status}",
        )
        ok(
            saved.get("profile") == label,
            "the answer names the taken profile by the label its choice drew, so two of one name stay apart",
            f"profile {saved.get('profile')!r}, choice {label!r}",
        )


@case("S26")
def another_accounts_profile_is_never_taken_without_asking() -> None:
    signed_out = NO_LOGIN[2]
    store = ("Default", "Person 1")
    other = ("Profile 2", "Shop")

    with fixture(profiles=(PERSON_1, (*other, signed_out))) as ctx:
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(
                status == 200 and body.get("state") == "saved",
                "with no save on record, the only signed-in profile is taken",
                f"status {status}, state {body.get('state')!r}",
            )
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(status == 200, "the profile of the last confirmed save is taken again without asking", f"status {status}")
        write_profile(ctx.chrome, *store, signed_out)
        write_profile(ctx.chrome, *other, SHOP[2])
        before = ctx.env.read_bytes()
        with running(ctx) as port:  # a new server: the profile of the last save outlives a restart
            status, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(
                status == 409 and state_of(body) == "profiles",
                "with the store's profile signed out, the press asks before it takes another one",
                f"status {status}, state {state_of(body)!r}",
            )
            ok(
                folders_of(body) == ["Profile 2"] and labeled(body, "Shop"),
                "and offers that one profile as a choice",
                f"{offered(body)}",
            )
            ok(ctx.env.read_bytes() == before, "and writes nothing", "")
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
            ok(status == 200 and body.get("profile") == "Shop", "the chosen profile is saved", f"status {status}")
            status, _ = call(ctx, port, "POST", "/session/save", payload={})
            ok(status == 200, "after that confirmed save, the chosen profile is taken without asking", f"status {status}")

    with fixture(profiles=(PERSON_1, (*other, signed_out))) as ctx:
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            write_profile(ctx.chrome, *store, signed_out)
            write_profile(ctx.chrome, *other, SHOP[2])
            with real_hosts(ctx, EXPORT_OK, (403, {}, b"")):
                status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
            ok(
                status == 200 and body.get("state") == "unverified",
                "a chosen profile the order host does not confirm is saved as unverified",
                f"status {status}, state {body.get('state')!r}",
            )
            before = ctx.env.read_bytes()
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        ok(
            status == 409 and state_of(body) == "profiles" and ctx.env.read_bytes() == before,
            "an unconfirmed save does not make its profile the one taken without asking",
            f"status {status}, state {state_of(body)!r}",
        )

    work = SAME_NAME[0]
    with fixture(profiles=(PERSON_1, (*other, signed_out), (*work[:2], signed_out))) as ctx:
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            write_profile(ctx.chrome, *store, signed_out)
            write_profile(ctx.chrome, *other, SHOP[2])
            write_profile(ctx.chrome, *work)
            before = ctx.env.read_bytes()
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        said = str(error_of(body).get("message"))
        ok(
            status == 409 and folders_of(body) == ["Profile 2", "Profile 4"] and ctx.env.read_bytes() == before,
            "with the store's profile signed out and two others signed in, both are offered and nothing is written",
            f"status {status}, {offered(body)}",
        )
        ok("used last is not signed in" in said, "and the message says the profile used last is not signed in", said)
        ok(names_no_flag(said), "and the app's message names no terminal flag (signed out)", said)

    # The command asks in the same state, with the same record of the last confirmed save.
    with fixture(profiles=(PERSON_1, (*other, signed_out))) as ctx:
        code, _text = from_chrome(ctx)
        ok(code == 0, "the command saves the only signed-in profile", f"exit {code}")
        write_profile(ctx.chrome, *store, signed_out)
        write_profile(ctx.chrome, *other, SHOP[2])
        ctx.clipboard = f"{TICKET}={TICKET_VALUE}; SessB={SESS_B}"
        before = ctx.env.read_bytes()
        for args in ((), ("--dry-run",)):
            how = " ".join(("session", *args))
            code, text = from_chrome(ctx, *args)
            ok(code == 2, f"{how}: with the profile used last signed out, the command stops with exit 2", f"exit {code}")
            ok("used last is not signed in" in text and "Shop" in text, f"{how}: and names the other signed-in profile", "")
            ok("--profile" in text and "--clipboard" in text, f"{how}: and says how to choose", "")
            ok(ctx.env.read_bytes() == before, f"{how}: and writes nothing", "")
        ok(ctx.clipboard_reads == 0, "and the clipboard is not read", f"read {ctx.clipboard_reads} time(s)")
        code, _text = from_chrome(ctx, "--profile", "shop")
        ok(
            code == 0 and written_header(ctx) == f"{TICKET}={SHOP_TICKET}",
            "the named profile is then saved",
            f"exit {code}",
        )


@case("S27")
def a_profile_that_cannot_be_read_never_stops_or_steers_the_press() -> None:
    def cookie_file(ctx: Ctx, folder: str) -> Path:
        return ctx.chrome / folder / "Network" / "Cookies"

    # (the broken file's bytes, the broken profile, the readable one)
    for broken, bad, good in (
        (b"synthetic: not a database\n", "Profile 2", PERSON_1),
        (b"", "Default", SHOP),
    ):
        with fixture(profiles=(PERSON_1, SHOP)) as ctx:
            cookie_file(ctx, bad).write_bytes(broken)
            before = ctx.env.read_bytes()
            with running(ctx) as port:
                status, body = call(ctx, port, "POST", "/session/save", payload={})
                ok(
                    status == 409 and state_of(body) == "profiles",
                    f"with an unreadable cookie file in {bad}, the press offers a choice",
                    f"status {status}, code {error_of(body).get('code')!r}",
                )
                ok(
                    folders_of(body) == [good[0]] and labeled(body, good[1]),
                    f"the choice holds the readable profile {good[1]} alone",
                    f"{offered(body)}",
                )
                ok(ctx.env.read_bytes() == before, f"and takes nothing until he picks ({bad} unreadable)", "")
                status, body = call(ctx, port, "POST", "/session/save", payload={"profile": good[0]})
            ok(
                status == 200 and body.get("profile") == good[1],
                f"the picked profile {good[1]} is saved",
                f"status {status}, profile {body.get('profile')!r}",
            )

    with fixture(profiles=(PERSON_1, SHOP, SAME_NAME[0])) as ctx:
        cookie_file(ctx, "Default").write_bytes(b"synthetic: not a database\n")
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        said = str(error_of(body).get("message"))
        ok(
            status == 409 and folders_of(body) == ["Profile 2", "Profile 4"] and ctx.env.read_bytes() == before,
            "with an unreadable cookie file and two readable sign-ins, both are offered and nothing is written",
            f"status {status}, {offered(body)}",
        )
        ok(
            "cookie file could not be read" in said,
            "and the message names the unread cookie file, however many others are signed in",
            said,
        )
        ok(names_no_flag(said), "and the app's message names no terminal flag (unread)", said)

    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        cookie_file(ctx, "Default").write_bytes(b"synthetic: not a database\n")
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        ok(
            status == 409 and error_of(body).get("code") == "chrome_db_unreadable" and ctx.env.read_bytes() == before,
            "with no readable signed-in profile, the unreadable file is still what is said",
            f"status {status}, code {error_of(body).get('code')!r}",
        )

    with fixture(profiles=(PERSON_1, SHOP)) as ctx:
        database = cookie_file(ctx, "Profile 2")
        mode = stat.S_IMODE(os.stat(database).st_mode)
        before = ctx.env.read_bytes()
        os.chmod(database, 0)
        try:
            with running(ctx) as port:
                status, body = call(ctx, port, "POST", "/session/save", payload={})
        finally:
            os.chmod(database, mode)
        ok(
            status == 409 and error_of(body).get("code") == "chrome_unreadable" and ctx.env.read_bytes() == before,
            "a cookie file this Mac may not open is not skipped: chrome_unreadable, nothing written",
            f"status {status}, code {error_of(body).get('code')!r}",
        )


@case("S6")
def unreadable_chrome_folder_never_falls_back_to_clipboard() -> None:
    with fixture(profiles=(PERSON_1,)) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        before = ctx.env.read_bytes()
        mode = stat.S_IMODE(os.stat(ctx.chrome).st_mode)
        os.chmod(ctx.chrome, 0)
        try:
            with running(ctx) as port:
                status, body = call(ctx, port, "POST", "/session/save", payload={})
        finally:
            os.chmod(ctx.chrome, mode)
        error = error_of(body)
        ok(
            status == 409 and error.get("code") == "chrome_unreadable",
            "an unreadable Chrome folder answers 409 chrome_unreadable",
            f"status {status}, code {error.get('code')!r}",
        )
        ok(state_of(body) == "unreadable", "that refusal names the state unreadable", f"state {state_of(body)!r}")
        ok(ctx.clipboard_reads == 0, "a Chrome press never reads the clipboard", f"read {ctx.clipboard_reads} time(s)")
        ok(ctx.env.read_bytes() == before, "and writes nothing", "")
        said = str(error.get("message"))
        ok(names_no_terminal(said), "the app's refusal for an unreadable folder speaks of no terminal", said)
        ok("Full Disk Access" in said, "and keeps the Full Disk Access remedy", said)

    # The command keeps its terminal way for the same refusal.
    with fixture(profiles=(PERSON_1,)) as ctx:
        mode = stat.S_IMODE(os.stat(ctx.chrome).st_mode)
        os.chmod(ctx.chrome, 0)
        try:
            _code, text = from_chrome(ctx, "--profile", "person 1")
        finally:
            os.chmod(ctx.chrome, mode)
        ok("terminal" in text, "in the terminal the refusal still says what to do with the terminal", text)

    # The cipher package is missing: the app has no terminal to run `make` in, and the command does.
    missing = {"cryptography.hazmat.primitives.ciphers": None}
    with fixture(profiles=(PERSON_1,)) as ctx:
        with running(ctx) as port, mock.patch.dict(sys.modules, missing):
            _, body = call(ctx, port, "POST", "/session/save", payload={})
        error = error_of(body)
        said = str(error.get("message"))
        ok(error.get("code") == "dependency_missing", "a missing cipher package is dependency_missing", f"{error.get('code')!r}")
        ok(names_no_terminal(said), "the app's refusal for a missing package names no terminal command", said)
        with mock.patch.dict(sys.modules, missing):
            _code, text = from_chrome(ctx, "--profile", "person 1")
        ok("make venv" in text, "in the terminal the refusal still says to run make venv", text)


@case("S7")
def no_login_is_refused_without_a_clipboard_fallback() -> None:
    with fixture(profiles=(NO_LOGIN,)) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        error = error_of(body)
        ok(
            status == 409 and error.get("code") == "no_chrome_login" and state_of(body) == "no_login",
            "a profile with no TCGplayer sign-in answers 409 no_chrome_login, state no_login",
            f"status {status}, code {error.get('code')!r}",
        )
        ok(ctx.clipboard_reads == 0, "the clipboard is not read when Chrome holds no sign-in", f"read {ctx.clipboard_reads} time(s)")
        ok(ctx.env.read_bytes() == before, "and nothing is written", "")
        # A name no profile has, with none signed in: no choice of signed-out profiles is drawn.
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Nobody"})
        ok(
            status == 409 and state_of(body) == "no_login" and not offered(body),
            "an unknown name with no profile signed in offers no choice",
            f"status {status}, state {state_of(body)!r}, {offered(body)}",
        )

    # A profile holds an unexpired ticket that no header can carry, while another is signed out. Chrome is not
    # without a sign-in, so the refusal does not say so.
    unusable = ("Default", "Person 1", [(".tcgplayer.com", TICKET, "synthetic;unusable", None, 365)])
    with fixture(profiles=(unusable, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        code = error_of(body).get("code")
        ok(
            status == 409 and code != "no_chrome_login" and state_of(body) not in ("no_login", "profiles"),
            "an unusable sign-in is not answered as Chrome holding none",
            f"status {status}, code {code!r}, state {state_of(body)!r}",
        )
        ok(ctx.env.read_bytes() == before, "and nothing is written", "")

    # A profile offered as a choice signs out before its press, while two others stay signed in.
    with fixture(profiles=(PERSON_1, SHOP, SAME_NAME[0])) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            _, body = call(ctx, port, "POST", "/session/save", payload={})
            ok(folders_of(body) == ["Default", "Profile 2", "Profile 4"], "three profiles are offered", f"{offered(body)}")
            write_profile(ctx.chrome, *SHOP[:2], NO_LOGIN[2])
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
            said = str(error_of(body).get("message"))
            ok(
                status == 409 and error_of(body).get("code") == "no_chrome_login" and state_of(body) == "profiles",
                "a pressed profile that signed out answers 409 no_chrome_login with a choice",
                f"status {status}, code {error_of(body).get('code')!r}, state {state_of(body)!r}",
            )
            ok(
                folders_of(body) == ["Default", "Profile 4"] and labeled(body, "Person 1", "Work"),
                "the choice holds the profiles that are still signed in, not the signed-out one",
                f"{offered(body)}",
            )
            ok(names_no_flag(said), "and its message names no terminal flag", said)
            ok(ctx.clipboard_reads == 0 and ctx.env.read_bytes() == before, "nothing is read from the clipboard or written", "")
            write_profile(ctx.chrome, *PERSON_1[:2], NO_LOGIN[2])
            write_profile(ctx.chrome, *SAME_NAME[0][:2], NO_LOGIN[2])
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
        ok(
            status == 409 and state_of(body) == "no_login" and not offered(body),
            "with no profile signed in, the press offers no choice",
            f"status {status}, state {state_of(body)!r}, {offered(body)}",
        )

    # The pressed profile is signed out and another's cookie file is broken.
    with fixture(profiles=(PERSON_1, SHOP, SAME_NAME[0])) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        (ctx.chrome / "Default" / "Network" / "Cookies").write_bytes(b"synthetic: not a database\n")
        write_profile(ctx.chrome, *SHOP[:2], NO_LOGIN[2])
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            _, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
            ok(
                state_of(body) == "profiles" and folders_of(body) == ["Profile 4"],
                "beside an unread file, a readable signed-in profile is still offered",
                f"state {state_of(body)!r}, {offered(body)}",
            )
            write_profile(ctx.chrome, *SAME_NAME[0][:2], NO_LOGIN[2])
            status, body = call(ctx, port, "POST", "/session/save", payload={"profile": "Profile 2"})
        said = str(error_of(body).get("message"))
        ok(
            status == 409 and error_of(body).get("code") == "no_chrome_login" and state_of(body) == "unreadable",
            "with none to offer and a file unread, the signed-out press answers state unreadable, not no_login",
            f"status {status}, code {error_of(body).get('code')!r}, state {state_of(body)!r}",
        )
        ok(not offered(body), "and offers no profile", f"{offered(body)}")
        ok("cookie file could not be read" in said, "and its message names the unread cookie file", said)
        ok(names_no_flag(said), "and the message names no terminal flag (signed out, unread)", said)
        ok(ctx.clipboard_reads == 0 and ctx.env.read_bytes() == before, "and reads no clipboard and writes nothing", "")


@case("S8")
def keychain_refusal_is_named_and_never_falls_back() -> None:
    with fixture(profiles=(PERSON_1,)) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        before = ctx.env.read_bytes()

        def refuse() -> bytes:
            raise ctx.tcg_session.SessionProblem("keychain_refused", "synthetic: the Keychain refused")

        ctx.tcg_session.keychain_password = refuse
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={})
        error = error_of(body)
        ok(
            status == 409 and error.get("code") == "keychain_refused" and state_of(body) == "keychain_refused",
            "a Keychain refusal answers 409 keychain_refused, state keychain_refused",
            f"status {status}, code {error.get('code')!r}",
        )
        ok(ctx.clipboard_reads == 0, "the clipboard is not read after a Keychain refusal", f"read {ctx.clipboard_reads} time(s)")
        ok(ctx.env.read_bytes() == before, "and nothing is written", "")


@case("S9")
def clipboard_press_writes_the_copied_header() -> None:
    with fixture(profiles=(PERSON_1, SHOP)) as ctx:
        ctx.clipboard = CLIPBOARD_OK
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={"source": "clipboard"})
        header = written_header(ctx)
        ok(
            status == 200 and body.get("state") == "saved" and body.get("source") == "clipboard",
            "the clipboard press answers 200 saved, with source clipboard",
            f"status {status}, state {body.get('state')!r}",
        )
        ok(header == CLIPBOARD_OK, "the copied header is written as it was copied", "")
        ok(ctx.clipboard_reads == 1, "the clipboard is read once", f"read {ctx.clipboard_reads} time(s)")


@case("S10")
def clipboard_without_the_ticket_is_refused() -> None:
    with fixture(profiles=(PERSON_1,)) as ctx:
        ctx.clipboard = CLIPBOARD_NO_TICKET
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={"source": "clipboard"})
        error = error_of(body)
        ok(
            status == 409 and error.get("code") == "clipboard_no_ticket" and state_of(body) == "clipboard_refused",
            "a clipboard with no TCGAuthTicket_Production answers 409 clipboard_no_ticket",
            f"status {status}, code {error.get('code')!r}",
        )
        ok(ctx.env.read_bytes() == before, "and nothing is written", "")


@case("S11")
def undo_puts_back_the_exact_bytes() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:  # ENV_LINES holds an old cookie line in the middle
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            save_status, _ = call(ctx, port, "POST", "/session/save", payload={})
            after_save = ctx.env.read_bytes()  # read before the undo: after it, .env is back to `before`
            status, body = call(ctx, port, "POST", "/session/undo")
            _, seen = call(ctx, port, "GET", "/session")
        ok(save_status == 200 and after_save != before, "the save before the undo changed .env", f"save status {save_status}")
        ok(status == 200 and body.get("state") == "undone", "undo answers 200 with state undone", f"status {status}, state {body.get('state')!r}")
        ok(ctx.env.read_bytes() == before, "undo puts back the .env bytes exactly, the old cookie line included", "")
        ok(seen.get("saved_at") is None, "with no earlier save, undo leaves no save time", "")


@case("S12")
def undo_needs_a_save_works_once_and_puts_back_the_earlier_time() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx, running(ctx) as port:
        status, body = call(ctx, port, "POST", "/session/undo")
        ok(
            status == 409 and error_of(body).get("code") == "nothing_to_undo",
            "an undo before any save answers 409 nothing_to_undo",
            f"status {status}, code {error_of(body).get('code')!r}",
        )
        call(ctx, port, "POST", "/session/save", payload={})
        set_clock(ctx, clock_days(5))
        before_last = ctx.env.read_bytes()
        _folder, _name, rows = PERSON_1
        fresh = [(".tcgplayer.com", TICKET, WORK_VALUE, "hashed", 365), *rows[1:]]  # he signed in again
        write_profile(ctx.chrome, "Default", "Person 1", fresh)
        call(ctx, port, "POST", "/session/save", payload={})
        set_clock(ctx, clock_days(8))
        fresh[1] = (".tcgplayer.com", "SessB", OTHER_VALUE, "plain", 365)  # same ticket, another cookie moved
        write_profile(ctx.chrome, "Default", "Person 1", fresh)
        call(ctx, port, "POST", "/session/save", payload={})
        status, _ = call(ctx, port, "POST", "/session/undo")
        _, seen = call(ctx, port, "GET", "/session")
        ok(status == 200, "undo answers 200 after a press that repeated the sign-in", f"status {status}")
        ok(ctx.env.read_bytes() == before_last, "undo puts back the sign-in from before this one, not this one", "")
        ok(seen.get("saved_days_ago") == 8, "with the first save's time, eight days ago", f"{seen.get('saved_days_ago')!r}")
        status, body = call(ctx, port, "POST", "/session/undo")
        ok(
            status == 409 and error_of(body).get("code") == "nothing_to_undo",
            "a second undo answers 409 nothing_to_undo",
            f"status {status}, code {error_of(body).get('code')!r}",
        )

    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            call(ctx, port, "POST", "/session/save", payload={})
            status, _ = call(ctx, port, "POST", "/session/undo")
            _, seen = call(ctx, port, "GET", "/session")
        ok(
            status == 200 and ctx.env.read_bytes() == before,
            "after two presses that wrote the same sign-in, undo puts back the one before the first",
            f"status {status}",
        )
        ok(seen.get("saved_at") is None, "and no save time, as before the first", f"{seen.get('saved_at')!r}")

    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            envfile.set_value(COOKIE, "edited-by-hand", path=ctx.env)
            edited = ctx.env.read_bytes()
            call(ctx, port, "POST", "/session/save", payload={})
            status, _ = call(ctx, port, "POST", "/session/undo")
        ok(
            status == 200 and ctx.env.read_bytes() == edited,
            "a press over a hand edit keeps that edit for undo, though the sign-in repeats",
            f"status {status}",
        )


@case("S13")
def undo_refuses_when_env_changed_since_the_save() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            envfile.set_value(COOKIE, "edited-by-hand", path=ctx.env)
            before = ctx.env.read_bytes()
            status, body = call(ctx, port, "POST", "/session/undo")
        ok(
            status == 409 and error_of(body).get("code") == "env_changed",
            "an undo after .env changed answers 409 env_changed",
            f"status {status}, code {error_of(body).get('code')!r}",
        )
        ok(ctx.env.read_bytes() == before, "the refused undo leaves the edited .env alone", "")


@case("S14")
def undo_removes_the_line_a_first_save_added() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN), env=b"FOO = bar\r\nLAST=1") as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            call(ctx, port, "POST", "/session/save", payload={})
            status, _ = call(ctx, port, "POST", "/session/undo")
        ok(status == 200, "undo answers 200", f"status {status}")
        ok(ctx.env.read_bytes() == before, "undo removes the line the save added, and nothing else changes", "")


@case("S15")
def undo_slot_is_held_in_memory_only() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN), env=f"{COOKIE}={ENV_OLD}\r\n".encode()) as ctx:
        with running(ctx) as port:
            save_status, _ = call(ctx, port, "POST", "/session/save", payload={})
            ok(save_status == 200, "the save answers 200 before the leak is checked", f"save status {save_status}")
            found = [path.name for path in ctx.run.rglob("*") if path.is_file() and ENV_OLD.encode() in path.read_bytes()]
            ok(not found, "after a save, the old cookie value is in no file under the run folder", f"found in {len(found)} file(s)")
            status, _ = call(ctx, port, "POST", "/session/undo")
        ok(status == 200 and ENV_OLD.encode() in ctx.env.read_bytes(), "the same process can still undo the save", f"status {status}")


@case("S16")
def a_caller_that_is_not_the_mac_is_refused_and_reads_nothing() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        for peer in ("192.168.1.50", "::ffff:192.168.1.50"):
            with running(ctx, peer) as port:
                _, seen = call(ctx, port, "GET", "/session")
                ok(seen.get("on_mac") is False, f"a caller at {peer} is seen as not the Mac", f"on_mac {seen.get('on_mac')!r}")
                with spy(ctx, "read_chrome") as reads, spy(ctx, "choose_profile") as choices:
                    status, body = call(ctx, port, "POST", "/session/save", payload={})
                    undo_status, undo_body = call(ctx, port, "POST", "/session/undo")
            ok(
                status == 403 and error_of(body).get("code") == "not_the_mac",
                f"a save from {peer} answers 403 not_the_mac",
                f"status {status}, code {error_of(body).get('code')!r}",
            )
            ok(
                undo_status == 403 and error_of(undo_body).get("code") == "not_the_mac",
                f"an undo from {peer} answers 403 not_the_mac",
                f"status {undo_status}",
            )
            ok(not reads and not choices and ctx.clipboard_reads == 0, f"the refusal to {peer} reads no Chrome folder and no clipboard", "")
            ok(ctx.env.read_bytes() == before, f"and writes nothing for {peer}", "")


@case("S17")
def loopback_callers_are_the_mac() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        for peer in ("::1", "::ffff:127.0.0.1"):
            with running(ctx, peer) as port:
                status, seen = call(ctx, port, "GET", "/session")
            ok(status == 200 and seen.get("on_mac") is True, f"a caller at {peer} is the Mac", f"status {status}, on_mac {seen.get('on_mac')!r}")


@case("S18")
def a_forwarded_request_is_not_the_mac() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            for header in ({"X-Forwarded-For": "203.0.113.9"}, {"Forwarded": "for=203.0.113.9"}):
                name = next(iter(header))
                _, seen = call(ctx, port, "GET", "/session", extra=header)
                ok(seen.get("on_mac") is False, f"a loopback request carrying {name} is seen as not the Mac", f"on_mac {seen.get('on_mac')!r}")
                status, body = call(ctx, port, "POST", "/session/save", payload={}, extra=header)
                ok(
                    status == 403 and error_of(body).get("code") == "not_the_mac",
                    f"a save carrying {name} answers 403 not_the_mac",
                    f"status {status}, code {error_of(body).get('code')!r}",
                )
        ok(ctx.env.read_bytes() == before, "the forwarded saves write nothing", "")


@case("S19")
def a_lan_host_name_on_a_loopback_caller_is_not_the_mac() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port:
            _, seen = call(ctx, port, "GET", "/session", extra={"Host": "banchi.lan:8000"})
            ok(seen.get("on_mac") is False, "a request addressed to banchi.lan is seen as not the Mac", f"on_mac {seen.get('on_mac')!r}")
            status, body = call(ctx, port, "POST", "/session/save", payload={}, extra={"Host": "banchi.lan:8000"})
        ok(
            status == 403 and error_of(body).get("code") == "not_the_mac",
            "a save addressed to banchi.lan answers 403 not_the_mac",
            f"status {status}, code {error_of(body).get('code')!r}",
        )
        ok(ctx.env.read_bytes() == before, "and writes nothing", "")


@case("S20")
def the_lan_origin_is_refused_though_the_write_gate_admits_it() -> None:
    from server import capture_server

    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        os.environ[capture_server.ORIGINS_ENV] = LAN_ORIGIN  # the write gate now admits this origin
        with running(ctx) as port:
            status, body = call(ctx, port, "POST", "/session/save", payload={}, origin=LAN_ORIGIN)
            _, seen = call(ctx, port, "GET", "/session", origin=LAN_ORIGIN)
        ok(
            status == 403 and error_of(body).get("code") == "not_the_mac",
            "a save from the LAN origin is refused by this route, not by the write gate",
            f"status {status}, code {error_of(body).get('code')!r}",
        )
        ok(seen.get("on_mac") is False, "a read from the LAN origin is seen as not the Mac", f"on_mac {seen.get('on_mac')!r}")


@case("S21")
def a_foreign_origin_never_reaches_a_source() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        before = ctx.env.read_bytes()
        with running(ctx) as port, spy(ctx, "read_chrome") as reads, spy(ctx, "choose_profile") as choices:
            status, _ = call(ctx, port, "POST", "/session/save", payload={}, origin=ALIEN_ORIGIN)
        ok(status == 403, "a save from a foreign origin answers 403", f"status {status}")
        ok(not reads and not choices and ctx.clipboard_reads == 0, "and reads no Chrome folder and no clipboard", "")
        ok(ctx.env.read_bytes() == before, "and writes nothing", "")


@case("S22")
def save_time_is_stored_and_reported_in_whole_days() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        with running(ctx) as port:
            save_status, _ = call(ctx, port, "POST", "/session/save", payload={})
            set_clock(ctx, clock_days(12) + 5 * 3600)
            _, seen = call(ctx, port, "GET", "/session")
        ok(save_status == 200, "the save answers 200 before its time is checked", f"save status {save_status}")
        stamped = [
            path.name
            for path in (ctx.run / "home").rglob("*")
            if path.is_file() and (str(NOW).encode() in path.read_bytes() or UTC_DATE in path.read_bytes())
        ]
        ok(seen.get("saved_days_ago") == 12, "twelve days and five hours after a save, it reads twelve days ago", f"{seen.get('saved_days_ago')!r}")
        ok(isinstance(seen.get("saved_at"), str) and bool(seen.get("saved_at")), "the save time is reported as a string", "")
        ok(bool(stamped), "the save time is written under the store home, not held in memory only", "")


@case("S23")
def an_unexpected_error_names_its_class_and_no_value() -> None:
    with fixture(profiles=(PERSON_1,)) as ctx:

        def broke(*args, **kwargs):
            raise RuntimeError(f"synthetic failure carrying {TICKET}={TICKET_VALUE}")

        real = ctx.tcg_session.read_chrome
        ctx.tcg_session.read_chrome = broke
        try:
            with running(ctx) as port:
                status, body = call(ctx, port, "POST", "/session/save", payload={})
        finally:
            ctx.tcg_session.read_chrome = real
        error = error_of(body)
        ok(status == 500 and error.get("code") == "unexpected", "an unexpected error answers 500 unexpected", f"status {status}")
        data = error.get("data") if isinstance(error.get("data"), dict) else {}
        ok(data.get("cause") == "RuntimeError", "its data names the exception class in cause", f"cause {data.get('cause')!r}")
        ok(not answers_leak(ctx), "and no value reaches the answer, its headers or the log", f"{len(answers_leak(ctx))} leaked")


@case("S24")
def a_save_from_the_command_is_reported_by_the_button() -> None:
    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        with running(ctx) as port:
            code, text = from_chrome(ctx)
            ok(code == 0, "the command writes the session", f"exit {code}")
            set_clock(ctx, clock_days(3))
            _, seen = call(ctx, port, "GET", "/session")
        ok(seen.get("saved_days_ago") == 3, "a save by the command reads three days ago through the button's status", f"{seen.get('saved_days_ago')!r}")
        ok(not leaks(text, written_header(ctx)), "the command's own output carries no cookie value and no full header", "")


# S25: the Mac reached at its own LAN address, through the LAN name its browser sends. The route is told
# what this Mac's addresses are through `session_routes.own_addresses`; the other device is a documentation
# address, never this Mac's.
OWN_LAN_ADDRESS = "198.51.100.7"
OTHER_DEVICE = "192.0.2.50"
LAN_HOST = LAN_ORIGIN.split("//", 1)[1]  # banchi.lan:8000, the Host the LAN name sends


@case("S25")
def the_macs_own_lan_address_through_its_lan_name_is_the_mac_and_may_save() -> None:
    from server import capture_server, session_routes

    with fixture(profiles=(PERSON_1, NO_LOGIN)) as ctx:
        os.environ[capture_server.ORIGINS_ENV] = LAN_ORIGIN  # the write gate admits the LAN origin, as in S20
        ok(
            LAN_ORIGIN in capture_server.allowed_origins(),
            "the write gate admits the LAN origin, so each refusal below is the route's own",
            "",
        )
        before = ctx.env.read_bytes()
        with mock.patch.object(session_routes, "own_addresses", create=True, new=lambda: (OWN_LAN_ADDRESS,)):
            with running(ctx, OWN_LAN_ADDRESS) as port:
                _, seen = call(ctx, port, "GET", "/session", extra={"Host": LAN_HOST})
                ok(
                    seen.get("on_mac") is True,
                    "a request from this Mac's own LAN address, through its LAN name, is the Mac",
                    f"on_mac {seen.get('on_mac')!r}",
                )
                status, body = call(
                    ctx, port, "POST", "/session/save", payload={}, origin=LAN_ORIGIN, extra={"Host": LAN_HOST}
                )
                ok(
                    status == 200 and body.get("state") == "saved",
                    "and its save answers 200 saved",
                    f"status {status}, state {body.get('state')!r}",
                )
                ok(ctx.env.read_bytes() != before, "and writes the sign-in to .env", "")
                written = ctx.env.read_bytes()

                status, body = call(
                    ctx,
                    port,
                    "POST",
                    "/session/save",
                    payload={},
                    origin=LAN_ORIGIN,
                    extra={"Host": LAN_HOST, "X-Forwarded-For": "203.0.113.9"},
                )
                ok(
                    status == 403 and error_of(body).get("code") == "not_the_mac",
                    "a save from this Mac's own address that carries a forwarded header is refused",
                    f"status {status}, code {error_of(body).get('code')!r}",
                )
                with spy(ctx, "read_chrome") as reads, spy(ctx, "choose_profile") as choices:
                    status, _ = call(
                        ctx, port, "POST", "/session/save", payload={}, origin=ALIEN_ORIGIN, extra={"Host": LAN_HOST}
                    )
                ok(
                    status == 403 and not reads and not choices,
                    "a save from a foreign origin is refused and reads no Chrome folder",
                    f"status {status}",
                )
            with running(ctx, OTHER_DEVICE) as port:
                _, seen = call(ctx, port, "GET", "/session", extra={"Host": LAN_HOST})
                status, body = call(
                    ctx, port, "POST", "/session/save", payload={}, origin=LAN_ORIGIN, extra={"Host": LAN_HOST}
                )
            ok(
                seen.get("on_mac") is False and status == 403 and error_of(body).get("code") == "not_the_mac",
                "another device at a LAN address, through the same LAN name, is not the Mac and is refused",
                f"on_mac {seen.get('on_mac')!r}, status {status}",
            )
        ok(ctx.env.read_bytes() == written, "the refused requests wrote nothing after the allowed save", "")


def main(argv: List[str]) -> int:
    wanted = argv[1] if len(argv) > 1 else ""
    chosen = [(case_id, fn) for case_id, fn in CASES if not wanted or case_id == wanted]
    if wanted and not chosen:
        print(f"no case {wanted!r}; ids: {', '.join(case_id for case_id, _fn in CASES)}")
        return 2
    for case_id, fn in chosen:
        print(case_id)
        fn()
    print(f"\n{PASS} passed, {FAIL} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
