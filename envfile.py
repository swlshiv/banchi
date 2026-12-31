"""Read `KEY=value` from the gitignored `.env`, and replace one value in it. Shared by everything
that needs a secret.

Deliberately not a dotenv dependency: it reads a handful of `KEY=value` lines and writes one
(`set_value`, which `banchi session` uses) — no interpolation, no `export` syntax, no shell-out.
`_parse_line` is the one answer to what a line means, for the readers and the writer alike. A
real environment variable always wins, so CI can set one without editing a file.

`.env` is the repo's secret location by existing convention: `.gitignore` excludes it,
and `.claude/settings.json` denies reading it, which keeps keys out of an agent's context
while still letting the code use them. `.gitignore` matches `.env*` rather than `.env`
because an editor that saves as `.env.rtf` otherwise leaves a live key one `git add -A`
from being committed — which is exactly what happened once.
"""

from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent / ".env"

_loaded = False

# THE NAMES THIS MODULE PUT INTO `os.environ`, so `get_live` can tell them from the ones that
# were already there. Without it the two are indistinguishable a moment after `load` runs,
# and "a real environment variable always wins" becomes uncheckable rather than merely
# unchecked.
_from_file: set = set()

# THE SAME SET, CARRIED ACROSS A SPAWN, BECAUSE HALF THE PRECEDENCE RULE WAS A PROCESS GLOBAL
# AND EVERY CHILD HERE IS HANDED `dict(os.environ)` (2026-09-11). `scripts/serve.py:_child_env`
# and `server/pipeline_routes.py:_env` copy the environment wholesale, which is right — a child
# must inherit `BANCHI_HOME` or it would run against another store — and it is also how the
# distinction above is lost at the first process boundary: the child sees a value this module
# lifted out of `.env` and cannot tell it from one the operator exported, so `get_live` returns
# it and never reads the file. The rotation the whole of `get_live` exists for stops working one
# process down.
#
# MEASURED ON THE OWNER'S OWN MACHINE, 2026-09-11. The capture server under the main checkout
# carried `ANTHROPIC_API_KEY`, `TCGPLAYER_STORE_COOKIE` and `BANCHI_LAN_NAME` in its initial
# environment — all three lifted out of `.env` by D138's supervisor, which reads exactly one of
# them. The sibling checkout, which has no `.env`, carried none of the three. So this was not a
# hazard waiting to happen: it was the state of the process the owner was using.
#
# NAMES ONLY, NEVER VALUES. The values are already in the environment beside it and a secret
# copied to a second place is a second place to leak it. `ps eww` shows a process's initial
# environment, which is how the measurement above was taken without reading `.env` at all.
FROM_FILE_ENV = "BANCHI_ENV_FROM_FILE"


def _read_text(path: Path) -> str:
    """`.env` as text, the one decode for every reader and the writer. `surrogateescape` carries a
    byte that is not UTF-8 through, so one such byte stops no read and is written back unchanged."""
    return path.read_bytes().decode("utf-8", "surrogateescape")


def _parse(path: Path) -> dict:
    """`.env` as a plain dict. No environment, no cache, no side effect.

    Split out of `load` so `get_live` can read the file without the two caches that make
    `load` wrong for a rotating secret, and so both readers agree byte for byte about what a
    line means — a second parser here would be a second answer to "is `FOO = bar` a value
    with a space in it".
    """
    out: dict = {}
    try:
        text = _read_text(path)
    except OSError:
        return out
    for line in text.splitlines():
        pair = _parse_line(line)
        if pair is not None:
            out[pair[0]] = pair[1]
    return out


def _parse_line(line: str):
    """`(name, value)` for one `.env` line, or None for a blank line, a comment or a line with
    no usable name. The one answer to "what does this line mean": `_parse` reads every line
    through it, and `set_value` finds and checks its line through it."""
    line = line.strip()
    if not line or line.startswith("#") or "=" not in line:
        return None
    name, _, value = line.partition("=")
    name = name.strip()
    if not name:
        return None
    return name, value.strip().strip('"').strip("'")


def _inherited() -> set:
    """The names a parent process lifted out of `.env`. See `FROM_FILE_ENV`."""
    return {name for name in os.environ.get(FROM_FILE_ENV, "").split() if name}


def _publish() -> None:
    """Put `_from_file` where a child will find it, since children are spawned with a copy of
    `os.environ` and nothing else travels. Written into the environment rather than passed at
    each spawn site so a spawn site added later inherits the rule instead of having to know it.
    """
    _from_file.discard(FROM_FILE_ENV)
    if _from_file:
        os.environ[FROM_FILE_ENV] = " ".join(sorted(_from_file))


def load(path: Path | None = None, *, force: bool = False) -> None:
    """Populate os.environ from `path`, once per process. Missing file is not an error.

    THE DEFAULT RESOLVES AT CALL TIME, NEVER AT DEFINITION TIME. `path: Path = ENV_FILE` in
    the signature would bind the module global's value the moment Python reads this `def`,
    so a caller that later redirects `envfile.ENV_FILE` (as harness/tests/t7_store_and_seams.py
    does, seven times) would find a bare `load()` still reading the ORIGINAL file. `get_live`
    below already got this right one line after its own `load()` call, by reading `ENV_FILE`
    at call time through `_parse(ENV_FILE)` — this function disagreed with itself.
    """
    global _loaded
    if _loaded and not force:
        return
    _loaded = True
    if path is None:
        path = ENV_FILE

    # A PARENT'S LIFTED NAMES ARE THIS PROCESS'S LIFTED NAMES. Adopted before the file is read
    # so a name the parent lifted and this `.env` no longer carries is still known to have come
    # from a file rather than from a shell.
    _from_file.update(_inherited())

    for name, value in _parse(path).items():
        if name == FROM_FILE_ENV:
            continue  # a `.env` line may not forge the marker
        if name not in os.environ:
            os.environ[name] = value
            _from_file.add(name)

    _publish()


def get(name: str) -> str:
    """Value for `name` from the environment or `.env`, or "" if unset.

    READ ONCE PER PROCESS, which is right for a value that is placed before anything starts
    and does not change under it — a mirror path, a LAN name. IT IS NOT RIGHT FOR A SECRET:
    both of this repo's rotate, and `ANTHROPIC_API_KEY` was read through here until 2026-09-11
    on the judgement corrected in `get_live` below. For a value that changes while the process
    runs, see `get_live`.
    """
    load()
    return os.environ.get(name, "").strip()


def get_live(name: str) -> str:
    """Value for `name`, re-read from `.env` every time. For a secret that ROTATES.

    `get` CANNOT SEE A REPLACED VALUE, AND THAT MADE A REFUSAL'S OWN REMEDY NOT WORK (D65).
    Two caches sit in the way and they fail differently, so both had to go:

      - `load` returns early once `_loaded` is set, so a value ADDED to `.env` while the
        process runs is never seen at all; and
      - it only assigns a name that is not already in `os.environ`, so even `force=True`
        cannot REPLACE one it set earlier.

    `TCGPLAYER_STORE_COOKIE` is a session that EXPIRES: `server/tcg_export.py` refuses
    `tcg_session_expired` and tells the operator to sign in again and replace the value in
    `.env` — and under D138's supervisor, which runs for days and does not watch `.env`, `get`
    would have handed back the dead cookie forever. A refusal whose printed remedy does not
    work is worse than one that says nothing.

    THIS DOCSTRING JUDGED `ANTHROPIC_API_KEY` A VALUE THAT "DOES NOT CHANGE UNDER A RUNNING
    PROCESS", AND THAT WAS WRONG. An API key is placed before anything starts and it also
    EXPIRES, and the operator does the same thing about it that they do about the cookie: paste
    a new one into `.env`. Measured 2026-09-11, on the owner's: the key expired, they replaced
    it, and `./banchi identify` and the `#/runs` press both kept failing with the dead one —
    `make down` / `make up` was the only thing that picked up the new key, which is the restart
    discipline D138 exists to make unnecessary. `BANCHI_IMAGE_MIRROR` keeps the judgement and
    keeps `get`: a path to a disk is not a credential and does not expire.

    THE PRECEDENCE IS UNCHANGED, which is the whole reason `_from_file` exists. A real
    environment variable still wins — that is what lets CI set one without editing a file —
    and it is told apart from a value this module lifted out of `.env`, which after `load`
    are the same thing to anyone reading `os.environ`. The file is consulted only for names
    the caller's environment did not already own.

    NOTHING IS WRITTEN BACK. Assigning the fresh value into `os.environ` would make it look
    like a real environment variable to the next call, and the rotation after that would be
    ignored — the same defect one turn later.
    """
    load()
    if name in os.environ and name not in _from_file:
        return os.environ[name].strip()
    fresh = _parse(ENV_FILE).get(name)
    if fresh is not None:
        return fresh
    return os.environ.get(name, "").strip()


#: A setting whose name ends like this holds a secret.
_SECRET_NAME = re.compile(r"(?:KEY|TOKEN|COOKIE|SECRET|PASSWORD)$")
#: The seller key opens every order number, which the screens show: cutting it would cut the orders.
_NOT_SECRET = frozenset({"BANCHI_TCG_SELLER_KEY"})
#: A shorter value is no credential, and cutting it would cut ordinary words.
_SECRET_MIN = 8


def secret_values(path: Path | None = None) -> frozenset:
    """Every secret value the settings hold, from the environment and `.env`, and each part of a cookie.
    For cutting them out of a log line (`store/records.py`); a caller never prints them."""
    found = set()
    for source in (dict(os.environ), _parse(path or ENV_FILE)):
        for name, value in source.items():
            if name in _NOT_SECRET or not _SECRET_NAME.search(name):
                continue
            value = value.strip()
            parts = [value] + [part.strip() for part in value.split(";")]
            parts += [part.partition("=")[2] for part in parts]
            found.update(part for part in parts if len(part) >= _SECRET_MIN)
    return frozenset(found)


class WriteRefused(Exception):
    """`set_value` would not write. The message names the problem and never carries the value."""


def is_shadowed(name: str) -> bool:
    """True when a real environment variable owns `name`, so a value in `.env` is never read
    (`get_live`'s precedence). Names only: it returns no value."""
    # NO `.env` READ HERE. `_from_file` and the inherited marker already say which names came from
    # the file, so a name outside both is a real variable.
    return name in os.environ and name not in _from_file and name not in _inherited()


def holders(name: str, path: Path | None = None) -> int:
    """How many lines of `.env` define `name`. More than one is a stray: `_parse` keeps the
    last, and `set_value` replaces that one."""
    try:
        text = _read_text(path or ENV_FILE)
    except OSError:
        return 0
    return sum(1 for line in text.splitlines() if (_parse_line(line) or ("",))[0] == name)


def set_value(name: str, value: str, path: Path | None = None) -> str:
    """Put `name=value` in `.env`: replace the line that holds `name`, or append one. Returns
    "replaced" or "added". The inverse of `_parse`, through `_parse_line`.

    EVERY OTHER LINE KEEPS ITS BYTES. The file is split on `splitlines(keepends=True)`, the cut
    `_parse` uses, so a CRLF file, a comment, a blank line and a stray line all come back as
    they were, and only the one line changes. The line that wins is the last one holding the
    name, which is the one `_parse` returns. An earlier line for the same name is not touched
    (`holders` counts them); this never adds a second.

    THE WRITE IS ATOMIC: a temporary file in the same folder, flushed to disk, given the old
    file's mode (`0600` for a new file), then renamed over it. A reader sees the old file or
    the new one, never half of one. A symlinked `.env` is written through, not replaced.

    A VALUE THAT `_parse` COULD NOT READ BACK IS REFUSED BEFORE ANYTHING IS WRITTEN: a line
    break of any kind, a quote at either end (`_parse` strips it), or an empty name. The
    refusal names the problem, never the value.
    """
    if path is None:
        path = ENV_FILE
    name = str(name)
    value = str(value)
    if not name or "=" in name or name != name.strip() or len(name.splitlines()) != 1 or name.startswith("#"):
        raise WriteRefused("the setting name is not a name `.env` can hold")
    if len(value.splitlines()) > 1 or value != value.strip() or "\x00" in value or value.endswith(("\n", "\r")):
        raise WriteRefused("the value holds a line break or a leading or trailing space")
    new_line = f"{name}={value}"
    if _parse_line(new_line) != (name, value):
        raise WriteRefused("the value would not read back the same (a quote at either end is stripped)")

    target = Path(os.path.realpath(path))
    try:
        text = _read_text(target)
        mode = target.stat().st_mode & 0o7777
    except FileNotFoundError:
        text, mode = "", 0o600
    lines = text.splitlines(keepends=True)

    winner = None
    for index, line in enumerate(lines):
        pair = _parse_line(line)
        if pair is not None and pair[0] == name:
            winner = index
    if winner is not None:
        ending = lines[winner][len(lines[winner].splitlines()[0]):]
        lines[winner] = new_line + ending
        outcome = "replaced"
    else:
        newline = "\r\n" if lines and lines[0].endswith("\r\n") else "\n"
        if lines and not lines[-1].endswith(("\n", "\r")):
            lines[-1] += newline
        lines.append(new_line + newline)
        outcome = "added"

    _replace(target, "".join(lines).encode("utf-8", "surrogateescape"), mode)
    return outcome


def _replace(target: Path, data: bytes, mode: int) -> None:
    """Put `data` in `target` whole: a temporary file beside it, flushed, given `mode`, renamed
    over it."""
    handle, temp_name = tempfile.mkstemp(prefix=".env-", dir=str(target.parent))
    try:
        with os.fdopen(handle, "wb") as out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        os.chmod(temp_name, mode)
        os.replace(temp_name, target)
    except BaseException:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass
        except OSError:
            # THE COPY HOLDS EVERY SECRET IN THE FILE, so the owner is told where it is. Its path
            # only, never a byte of it.
            print(
                f"settings: a temporary copy of .env could not be removed. Delete it: {temp_name}",
                file=sys.stderr,
                flush=True,
            )
        raise


def read_whole(path: Path | None = None):
    """`(bytes, mode)` of `.env` as it is on disk, or `(None, 0o600)` when there is none. For an
    undo that must put back exactly what a `set_value` replaced; no value is parsed out."""
    target = Path(os.path.realpath(path or ENV_FILE))
    try:
        return target.read_bytes(), target.stat().st_mode & 0o7777
    except FileNotFoundError:
        return None, 0o600


def write_whole(data: bytes | None, mode: int, path: Path | None = None) -> None:
    """The inverse of `read_whole`: put those bytes back, or remove a file that was not there."""
    target = Path(os.path.realpath(path or ENV_FILE))
    if data is None:
        target.unlink(missing_ok=True)
        return
    _replace(target, data, mode)
