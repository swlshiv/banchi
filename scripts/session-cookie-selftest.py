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
  b1  the write replaces the one line in place and keeps every other byte (CRLF, comments, no final newline)
  b2  the key is never written twice
  b3  the file keeps its mode
  b4  a second run changes no byte
  b5  a missing key is appended on its own line after a file with no final newline
  c1  a successful run and a dry run print no cookie value and no full header
  c2  a wrong Keychain key with a bad clipboard prints no cookie value and no full header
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
SECRETS = (TICKET_VALUE, SESS_B, SESS_2, OLD_VALUE, LOOK_VALUE, SHOP_TICKET, OTHER_VALUE)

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
    ],
)
SHOP = ("Profile 2", "Shop", [(".tcgplayer.com", TICKET, SHOP_TICKET, "plain", 365)])
NO_LOGIN = ("Profile 3", "NoLogin", [(".example.com", "Other", OTHER_VALUE, "plain", 365)])
PROFILES = (PERSON_1, SHOP, NO_LOGIN)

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
        self.export: Callable[[Optional[str]], None] = lambda cookie: None
        self.search: Callable[[Optional[str]], None] = lambda cookie: None
        self.seen: List[Tuple[str, Optional[str]]] = []


@contextlib.contextmanager
def fixture(env: Optional[bytes] = ENV_LINES):
    with run_folder() as run:
        ctx = Ctx(run)
        for folder, display, rows in PROFILES:
            write_profile(ctx.chrome, folder, display, rows)
        if env is not None:
            ctx.env.write_bytes(env)
        saved_env_file = envfile.ENV_FILE
        envfile.ENV_FILE = ctx.env  # before any other repo module loads, so none reads the real .env
        from cli import __main__ as entry
        from server import order_transport, portal_http, tcg_export, tcg_session

        ctx.entry = entry
        ctx.tcg_session = tcg_session
        ctx.tcg_export = tcg_export
        ctx.order_transport = order_transport
        ctx.cookie_name = portal_http.COOKIE_ENV
        assert ctx.cookie_name == COOKIE, "the product names the cookie differently"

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
        tcg_session.keychain_password = lambda: ctx.password
        tcg_session.clipboard_text = lambda: ctx.clipboard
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


def session(ctx: Ctx, *args: str) -> Tuple[int, str]:
    """`banchi session ARGS` with its output captured: (exit code, output)."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = ctx.entry.main(["session", *args])
    return code, out.getvalue()


def from_chrome(ctx: Ctx, *args: str) -> Tuple[int, str]:
    return session(ctx, "--chrome-dir", str(ctx.chrome), *args)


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
        ok(code == 1, "a wrong key with a bad clipboard fails with exit 1", f"exit {code}")
        ok(not leaks(text), "the wrong-key and bad-clipboard failure prints no cookie value", f"{len(leaks(text))} leaked")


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
