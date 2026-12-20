#!/usr/bin/env python3
"""`banchi session` (cli/cmd_session.py, server/tcg_session.py) and `envfile.set_value`: the TCGplayer
cookie header goes into `.env` from a Chrome profile or the clipboard, prints no cookie value, and
leaves every other line of `.env` as it was.

Protects: `banchi session` puts the TCGplayer cookie in .env, prints no cookie value, and keeps every other line of .env byte for byte.
Governs: D069, D138

WHAT THIS PROVES, one case per id. `python3 scripts/session-cookie-selftest.py <id>` runs one case.
  a1  two signed-in Chrome profiles stop the command until --profile names one
  a2  the list of profiles names only the signed-in ones
  a3  --profile takes a display name in any case and writes that profile's own ticket
  a4  a Chrome folder this terminal cannot read is chrome_unreadable, not no_chrome; a missing folder still says no_chrome
  a5  a profile folder or its Network folder at mode 0, or a Chrome folder that lists but cannot be searched, is chrome_unreadable
  a6  a Cookies file at mode 0 in a listed profile is chrome_unreadable; a readable file that is not a database stays chrome_db_unreadable
  b1  the write replaces the one line in place and keeps every other byte (CRLF, comments, no final newline)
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
  F8a --clipboard writes the clipboard's header and never reads Chrome first
  F8b a real environment variable of the same name is warned about
  F8c a second cookie line in .env is noted, by count
  F8d a symlinked .env is written through, and the link is kept
  F8e a cookie name set twice in Chrome keeps the one set for the whole domain
  F9  a Latin-1 byte in .env does not stop the write, holders or is_shadowed
  F12 two profiles with one display name refuse with exit 2 and list both
  F14 Ctrl-C during session prints "interrupted." and no batch-ids line
  H1  a 200 HTML page from the order host is unclear: the cookie is written and the line says not verified live
  H2  a logon redirect (302) or a 401 from either host is a dead session: exit 1, .env unchanged
  H3  a 403 from either host is unclear: the cookie is written and the line says not verified live
  R1  the app's own refusal codes for a 200 HTML page: filters gives tcg_filters_unreadable, search gives order_session_expired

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
import os
import re
import sqlite3
import stat
import sys
import types
from pathlib import Path
from typing import Callable, List, Optional, Tuple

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
SECRETS = (TICKET_VALUE, SESS_B, SESS_2, OLD_VALUE, LOOK_VALUE, SHOP_TICKET, OTHER_VALUE, EVIL_VALUE, WORK_VALUE)

PASSWORD = b"synthetic-keychain-password"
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
    database.parent.mkdir(parents=True)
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
        code = ctx.entry.main(["session", *args])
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
    for line in ctx.env.read_text("utf-8").splitlines():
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
    for label, target, mode, probe in scenarios:
        with fixture() as ctx:
            folder = ctx.chrome / target if target else ctx.chrome
            saved = stat.S_IMODE(os.stat(folder).st_mode)
            os.chmod(folder, mode)
            try:
                ok(cannot_stat(ctx.chrome / probe), f"{label}: the probe path is out of reach for this run", "it could be stat'ed, so the case proves nothing")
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
            ok(profile in text, f"{label}: the refusal names the profile", "")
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


@case("F12")
def two_profiles_with_one_name_refuse() -> None:
    with fixture(profiles=SAME_NAME) as ctx:
        before = ctx.env.read_bytes()
        code, text = from_chrome(ctx, "--profile", "work")
        ok(code == 2, "two profiles with the display name Work exit 2", f"exit {code}")
        ok("Profile 4" in text and "Profile 5" in text, "the refusal lists both profiles", "")
        ok(ctx.env.read_bytes() == before, "the refused run writes nothing", "")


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
