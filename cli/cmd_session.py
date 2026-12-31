"""`banchi session` — refresh `TCGPLAYER_STORE_COOKIE` in `.env` from the Chrome the owner signed
in to TCGplayer with (`docs/specs/order-pipeline.md`, "Refreshing the session").

THE WHOLE JOB IS ONE COMMAND: sign in to TCGplayer in Chrome, run `./banchi session`, and the
cookie header lands in `.env`. No preview step, so it writes by default; `--dry-run` writes
nothing. The app rereads `.env` through `envfile.get_live`, so nothing restarts.

THE SOURCE IS CHROME FIRST, THE CLIPBOARD SECOND. When Chrome holds no sign-in, or its cookies do
not decrypt, the clipboard is read instead and the output says which source was used and why the
first failed. `--clipboard` goes straight there. Two Chrome profiles that both hold a sign-in is
not guessed at: the command stops and lists their names, and `--profile NAME` picks one. It stops
the same way when a profile's cookie file cannot be read, or the profile of the last confirmed
save is signed out, and another profile holds a sign-in.

NO COOKIE VALUE IS EVER PRINTED, and neither is the whole header. Output carries each cookie's
NAME and the LENGTH of its value. Every line goes through `_Quiet`, which replaces any cookie
value that reaches it, and no exception text is printed: a failure prints a sentence written in
`server/tcg_session.py` or the exception's class name.

THE SESSION IS CHECKED BEFORE IT IS SAVED, by the two modules that own those hosts
(`server/tcg_export.py` `filters`, `server/order_transport.py` `search`), each given the new
header. A host that DEFINITELY says the session is dead (a redirect to the logon page, or a 401)
stops the write: replacing a cookie with a dead one helps nobody. Any other answer is reported as
"not verified live" and the write goes ahead: an unreachable host, a 403 (on the order host that
is usually the seller key), and a 200 web page, which a login page and a maintenance page both
look like.
"""

from __future__ import annotations

from pathlib import Path
from typing import Callable, List, Sequence, Tuple

import envfile
from server import portal_http, tcg_session

#: What the terminal can do about a refusal. The refusal itself names no flag and no terminal, since the app
#: shows it too.
_WAYS = {
    "needs_profile": "Run again with --profile NAME, or copy the store's header and run with --clipboard.",
    "ambiguous_profile": "Run again with --profile and a folder name.",
    "chrome_unreadable": "Allow this terminal there, or run this from a terminal that can read the folder.",
    "dependency_missing": "Run `make venv`, then try again.",
}


def with_session_hint(message: str, code: object) -> str:
    """`message` with the command that takes a new sign-in, where `code` is a refusal a sign-in fixes. A command adds
    this where it prints such a refusal: the refusal itself names no terminal, since screens show it."""
    return message + portal_http.SESSION_HINT if code in tcg_session.SIGN_IN_CODES else message


class _Quiet:
    """`say`, with every cookie value that reaches it replaced. A second line of defence: no code
    path here prints a value."""

    def __init__(self, say: Callable[[str], None]):
        self._say = say
        self._secrets: List[str] = []

    def hide(self, cookies: Sequence[tcg_session.Cookie], header: str) -> None:
        self._secrets = sorted({header, *(c.value for c in cookies if len(c.value) >= 8)}, key=len, reverse=True)

    def __call__(self, message: str = "") -> None:
        for secret in self._secrets:
            message = message.replace(secret, "[hidden]")
        self._say(message)


def _source(args, say) -> Tuple[List[tcg_session.Cookie], str, str]:
    """The cookies, a plain label for where they came from, and the Chrome profile folder ("" for
    the clipboard). Raises `SessionProblem`."""
    why = ""
    if not args.clipboard:
        chrome_dir = Path(args.chrome_dir) if args.chrome_dir else tcg_session.CHROME_DIR
        try:
            profile = tcg_session.choose_profile(chrome_dir, args.profile or "", usual=tcg_session.saved_profile())
            cookies, notes = tcg_session.read_chrome(profile, tcg_session.keychain_password)
            for note in notes:
                say(f"  note: {note}")
            say(tcg_session.keychain_password().decode())
            name = tcg_session.shown_name(profile, tcg_session.profiles(chrome_dir))
            return cookies, f"Chrome profile {name!r}", profile.folder
        except tcg_session.SessionProblem as problem:
            if problem.exit_code == 2:
                raise
            if args.profile:
                # FAIL CLOSED, FOR EVERY CHROME FAILURE. The owner named this profile, so a sign-in
                # found elsewhere is not what they asked for, and the clipboard may hold another
                # account's session. `--clipboard` is the explicit way to read it.
                said = str(problem)
                # The refusal of a signed-out profile names the profile itself.
                if not said.startswith("Chrome profile "):
                    said = f"Chrome profile {args.profile!r}: {said}"
                raise tcg_session.SessionProblem(
                    problem.code,
                    f"{said} Nothing was written, and the clipboard was not tried. Fix that, or run again "
                    "without --profile, or with --clipboard in its place.",
                    exit_code=2,
                ) from None
            why = str(problem)
            ways = _WAYS.get(problem.code)
            say(f"  Chrome did not give a session: {why}" + (f" {ways}" if ways else ""))
            say("  Trying the clipboard instead.")
    try:
        cookies = tcg_session.parse_header(tcg_session.clipboard_text())
    except tcg_session.SessionProblem as problem:
        if why:
            raise tcg_session.SessionProblem(
                problem.code, f"Chrome: {why} Clipboard: {problem}"
            ) from None
        raise
    return cookies, "the clipboard" + (" (Chrome failed)" if why else " (asked for with --clipboard)"), ""


def _run(args, say: _Quiet) -> int:
    say("SESSION -> refresh the TCGplayer cookie in the settings file")
    say(f"  {'DRY RUN, nothing will be written' if args.dry_run else 'WRITING'}")
    cookies, label, folder = _source(args, say)
    header = tcg_session.build_header(cookies)
    say.hide(cookies, header)

    say(f"  source: {label}")
    say(f"  {len(cookies)} cookies, names and value lengths only:")
    for name, length in tcg_session.describe(cookies):
        say(f"    {name}  {length} characters")

    verdicts = tcg_session.verify(header)
    for host, verdict, code in verdicts:
        detail = {
            "ok": "the session was accepted",
            "rejected": f"the session was REFUSED ({code})",
            "page": f"not verified live: {host} sent a web page, not data; if the next fetch is refused the session is dead",
        }.get(verdict, f"not verified live ({code})")
        say(f"  {host}: {detail}")
    if any(verdict == "rejected" for _host, verdict, _code in verdicts):
        say("  Nothing was written: that session is already dead. Sign in again in the browser and run this again.")
        return 1

    if args.dry_run:
        say("")
        say("  Nothing was written (--dry-run). Run again without it to save this session.")
        return 0

    outcome = envfile.set_value(portal_http.COOKIE_ENV, header)
    # The command and the press both ask before they take a profile other than the last confirmed one.
    confirmed = folder and all(verdict == "ok" for _host, verdict, _code in verdicts)
    tcg_session.record_saved(profile=folder if confirmed else None)
    say("")
    say(f"  WROTE {portal_http.COOKIE_ENV} ({outcome}) in .env. The running app reads it on its next call; no restart.")
    stray = envfile.holders(portal_http.COOKIE_ENV) - 1
    if stray > 0:
        say(f"  note: .env holds {stray} other line(s) for {portal_http.COOKIE_ENV}; they were left alone.")
    if envfile.is_shadowed(portal_http.COOKIE_ENV):
        say(f"  WARNING: {portal_http.COOKIE_ENV} is also set in this shell's environment, and that one wins over .env.")
        say("  Unset it where it is exported, or the app keeps using the old session.")
    return 0


def run(args, say) -> int:
    quiet = _Quiet(say)
    try:
        return _run(args, quiet)
    except tcg_session.SessionProblem as problem:
        ways = _WAYS.get(problem.code)
        quiet(f"  Stopped: {problem}" + (f" {ways}" if ways else ""))
        return problem.exit_code
    except envfile.WriteRefused as problem:
        quiet(f"  Stopped: .env was not written: {problem}.")
        return 1
    except Exception as caught:  # never let a traceback carry a value
        quiet(f"  Stopped: unexpected {type(caught).__name__}. Nothing more is known; .env may or may not have changed.")
        return 1
