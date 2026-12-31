"""How this package touches disk: where the store lives, the lock, the atomic replace.

Everything here exists to make one promise true — a crash never leaves a half-written
inventory, and two writers never silently overwrite each other.
"""

from __future__ import annotations

import errno
import json
import os
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional, Sequence

from store import records

# The store's root. Defaults to the repo, overridable so the inventory and its photos can
# live on a different disk from the code — the same knob D15 gives the image mirror, for
# the same reason: where bulk state lands is the operator's call, not the repo's.
HOME_ENV = "BANCHI_HOME"

INVENTORY_DIRNAME = "inventory"
# The pricing corpus (D86). `prices` and not `pricing`, because `runs/<n>/pricing.json` is
# the join's derived TABLE and this is the operator's ANSWER — two files a session will
# otherwise conflate, and one of them is authoritative.
PRICES_NAME = "prices.json"
RUNS_DIRNAME = "runs"

# WHAT A MESSAGE SAYS OF A FILE THAT IS GONE OR CANNOT BE READ. It promises only what
# `make restore` does: a backup that holds no copy brings none back. The price settings file
# has one other way out, default settings, which every lower layer's message can name too.
BACKUP_HOLDS_IT = (
    "If your backup holds it, make restore puts it back, but the whole store goes back to that backup "
    "with it and your newer store is kept aside."
)
ACCEPT_DEFAULTS = "./banchi prices defaults --write"
DEFAULTS_DROP = "That drops every typed price and releases every card you keep off TCGplayer."
DEFAULT_SETTINGS_WAY_OUT = (
    f"Or move it aside and accept the default price settings with {ACCEPT_DEFAULTS}. {DEFAULTS_DROP}"
)

# WHERE A FETCHED CATALOGUE EXPORT LIVES, AND IT IS HERE BECAUSE BOTH LAYERS READ IT
# (D166). `server/pipeline_routes.py` WRITES the file and `cli/resolve.py` READS
# a run's record of one back; the server imports the cli and never the reverse, so the one
# name they must agree on cannot live in either of them. `inventory/.exports/<game>/`, keyed
# by game because `exports_for` maps game -> exactly one file and a category id is scalar.
#
# NEVER SWEPT, which is `LIVE_DIR`'s rule one directory over: the file is the evidence for
# the reading a run was joined against, and a run's manifest names it by path and digest.
EXPORTS_DIRNAME = ".exports"

# WHERE A FETCHED LIVE EXPORT IS KEPT, AND HERE FOR `EXPORTS_DIRNAME`'S OWN REASON
# (D189). `server/pipeline_routes.py:do_live_export` WRITES the file and
# `pipeline/readings.py:collect` READS every fetch under it to arbitrate a market reading —
# the server imports the pipeline and never the reverse, so the one name they must agree on
# cannot live in either of them. Derived, per checkout, and never swept: the file is the
# evidence for the reading the store wrote off it.
LIVE_DIRNAME = ".live"
# What a fetched file is named, and the prefix a reader requires. A name that could be
# anything is a file-read primitive behind an origin header.
LIVE_PREFIX = "live-tcgplayer-"

LOCK_NAME = ".lock"

# The code ledger (docs/specs/code-cards/ C8): one line per code card, the transcribed
# code beside the position its photograph is keyed by, so a disputed code is looked up and
# its photo re-read by eye. A LEDGER OF UNREDEEMED CODES IS A FILE OF BEARER INSTRUMENTS —
# C8's own sentence — which is why it lives under `inventory/` beside the master store:
# that directory is gitignored whole, never committed, and already holds the one other
# file that must not leave this machine. The runtime writing codes into this gitignored
# file is the sanctioned path; the commit-time opsec rules exist so nothing here ever
# crosses into a tracked one.
CODES_LEDGER_NAME = "codes.jsonl"

LOCK_TIMEOUT_SECONDS = 30
LOCK_POLL_SECONDS = 0.05

# HOW LONG THIS THREAD HAS WAITED FOR THE STORE LOCK, summed over every `exclusive` it entered
# since the last reset. The server's slow-request line reads it to say whether a stall was the lock.
_lock_waited = threading.local()


def lock_wait_reset(spent: float = 0.0) -> None:
    """Start this thread's count of store-lock waits. `spent` is what the request already waited for
    its turn: its FIRST wait for the store lock is that much shorter, so the two make one limit. A later
    wait keeps its whole timeout, because by then the request may have done what cannot be done again (a
    send that has reached the marketplace still has its receipt to write)."""
    _lock_waited.seconds = 0.0
    _lock_waited.spent = spent


def lock_wait_seconds() -> float:
    return getattr(_lock_waited, "seconds", 0.0)

REPO_ROOT = Path(__file__).resolve().parents[1]

# THE OWNER'S LAST CHANGE, for the supervisor (`scripts/serve.py`): its mtime is the time. The capture
# server touches it when a request changes state and when the price refresh reports progress; the supervisor
# holds an auto-restart and an app build while it is fresh. Here because the server and the pipeline
# both reach `store.files` and the supervisor already imports it: one path, one writer.
ACTIVITY_PATH = (".serve", "activity")
# The supervisor's two notes about an install, which `GET /status` reads: the app build's verdict,
# and the mark of an owed `pip install`.
APP_BUILD_PATH = (".serve", records.APP_BUILD)
PIP_OWED_PATH = (".serve", "pip-owed")


def activity_path(root: Path = REPO_ROOT) -> Path:
    return root.joinpath(*ACTIVITY_PATH)


def mark_activity() -> None:
    """Say the owner just changed something. Best effort: a failed touch must not fail the request."""
    path = activity_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
    except OSError:
        pass


class StoreError(RuntimeError):
    """The store could not be read or written."""


class UnreadableClaim(StoreError):
    """A live claim row will not parse. Raised by `SendClaims.live` and `Submissions.live`, so a
    caller can tell it from every other store failure and give it the claim's own sentence."""


class LockTimeout(StoreError):
    """Someone else is holding the store lock. Almost always the capture server."""


def log_note(message: str) -> None:
    """One line to the server log (stderr). The screen says it plainly; this keeps the facts."""
    print(message, file=sys.stderr, flush=True)


def log_cause(what: str, exc: BaseException) -> None:
    """The exception behind a plain refusal, kept in the server log."""
    log_note(f"{what}: {type(exc).__name__}: {exc}")


def plain_cause(exc: BaseException) -> str:
    """Why the store could not be read, in words that read after "because"."""
    if isinstance(exc, LockTimeout):
        return "another job is holding it"
    if isinstance(exc, (json.JSONDecodeError, UnicodeDecodeError)):
        return "a file in it is damaged"
    if type(exc).__module__ == "sqlite3":
        return "its database reported a problem"
    if isinstance(exc, PermissionError):
        return "the app is not allowed to open a file in it"
    if isinstance(exc, FileNotFoundError):
        return "a file in it is missing"
    if isinstance(exc, OSError):
        return "the disk could not be read"
    if isinstance(exc, StoreError):
        return "the store reported a problem"
    if isinstance(exc, (KeyError, TypeError, ValueError)):
        return "a record in it is not in the shape Banchi expects"
    return "something unexpected went wrong"


def command_line(pid: int) -> str:
    """The full command line `ps` reports for this pid, or "" where it will not answer. It says which process
    a pid names now, which signal 0 cannot: a pid is reused."""
    try:
        got = subprocess.run(  # noqa: S603 — argv list, no shell, one integer argument
            ["ps", "-ww", "-p", str(int(pid)), "-o", "command="],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return (got.stdout or "").strip()


def home() -> Path:
    override = os.environ.get(HOME_ENV, "").strip()
    return Path(override).expanduser().resolve() if override else REPO_ROOT


def inventory_dir() -> Path:
    return home() / INVENTORY_DIRNAME


def runs_dir() -> Path:
    return home() / RUNS_DIRNAME


def codes_ledger_path() -> Path:
    return inventory_dir() / CODES_LEDGER_NAME


def prices_path() -> Path:
    """The pricing corpus — every listing answer this operator has given, keyed by SKU (D86).

    THREE FILES IN THIS REPO ARE ABOUT PRICE AND THEY ARE NOT THE SAME FILE. `runs/<n>/
    pricing.json` is the TABLE a join wrote — what the export said about the cards in one run,
    and it is derived, rewritten on every join, and read-only to a person. `runs/<n>/
    decisions.json` was the per-run ANSWER file and is legacy: `banchi prices adopt` folds
    it in and retires it, and the per-lot override is `policy.per_run` in THIS file.
    This is the ANSWER, once, for every card the operator has ever priced.

    UNDER `inventory/` AND THEREFORE PER CHECKOUT (D43), beside `inventory.json` and the codes
    ledger, because it is the same kind of fact: something this operator decided about their
    own stock, which a worktree must not inherit and must not write into the main tree.
    """
    return inventory_dir() / PRICES_NAME


@contextmanager
def exclusive(directory: Path, timeout: float = LOCK_TIMEOUT_SECONDS, *, name: str = LOCK_NAME):
    """Hold the store's exclusive lock, or fail saying who to blame. `name` is the lock file:
    a run's manifest lock (`cli/runs.MANIFEST_LOCK`) is the same bounded flock on its own file.

    `flock` and not a lock *file whose existence* is the lock: a process that dies holding
    a flock releases it, while a stale lockfile has to be cleaned up by a human who does not
    know whether it is stale.

    `name` is the lock file inside `directory`: another lock of the same kind (a run's `match.lock`) is the
    same primitive under its own name. `timeout=0` is a try-lock: it raises `LockTimeout` at once if held.
    """
    import fcntl

    from identify.pidalive import open_lock

    directory.mkdir(parents=True, exist_ok=True)
    path = directory / name
    handle = open_lock(path)  # the flock lives as long as this fd stays open
    if name == LOCK_NAME and timeout > 0:
        timeout = max(0.0, timeout - getattr(_lock_waited, "spent", 0.0))
        _lock_waited.spent = 0.0
    began = time.monotonic()
    deadline = began + timeout
    try:
        while True:
            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                _lock_waited.seconds = lock_wait_seconds() + (time.monotonic() - began)
                break
            except OSError as exc:
                if exc.errno not in (errno.EACCES, errno.EAGAIN):
                    log_note(f"store lock: {type(exc).__name__}: {exc}")
                    raise StoreError("The store could not be locked for writing because the disk or its folder is not available. Check that the disk is available, then try again.") from exc
                if time.monotonic() > deadline:
                    _lock_waited.seconds = lock_wait_seconds() + (time.monotonic() - began)
                    raise LockTimeout(
                        f"{path} is locked by another process after {timeout:.0f}s — the "
                        f"capture server holds this lock while it writes. Retry, or stop it."
                    ) from exc
                time.sleep(LOCK_POLL_SECONDS)
        yield
    finally:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        finally:
            handle.close()


def write_atomic(path: Path, data: bytes) -> None:
    """Replace `path` whole, or leave the old file entirely intact.

    Temp file in the SAME directory — `os.replace` is only atomic within one filesystem,
    and /tmp is regularly a different one.
    """
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        with open(temp, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    except Exception:
        if temp.exists():
            temp.unlink()
        raise


def write_json(path: Path, payload: Any) -> None:
    write_atomic(
        Path(path), (json.dumps(payload, indent=2, sort_keys=True) + "\n").encode("utf-8")
    )


def file_version(path) -> tuple:
    """`(path, inode, modification time in ns, change time in ns, size)`: the key every file-keyed
    cache uses. A file replaced, or rewritten in place, has a new key, even when the rewrite keeps
    the size and sets the modification time back (`os.utime`, as `cmd_join` does for `pricing.json`):
    the change time moves on every write and no caller can set it. Raises `OSError` for a file that
    is not there."""
    stat = Path(path).stat()
    return (str(path), stat.st_ino, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)


class FileMemo:
    """One value derived from a file, computed once per `file_version`.

    It holds one entry per path, replaced when the file changes, so it grows with the files
    seen, never with the calls. `misses` counts the calls to `compute`: a reader's tests
    assert it, and a repeat call over unchanged files adds none.

    THE VALUE IS SHARED, NEVER COPIED, SO NO CALLER MAY CHANGE IT. A caller that edits what it
    reads copies the levels it edits (a shallow `dict(value)` for a top-level key, one copy
    per level below) and never writes into the value. Hold only what depends on the file
    alone: a figure that also reads the store or the corpus is computed on every call from the
    value. Keep the value as small as the reader allows; a whole parsed file is held only
    where the site that holds it says what it costs.

    Safe across the capture server's threads. `get` raises `OSError` for a missing file, and
    an exception that `compute` raises is passed on and never kept."""

    def __init__(self) -> None:
        self._held: dict = {}
        self._lock = threading.Lock()
        self.misses = 0

    def get(self, path, compute):
        version = file_version(path)
        with self._lock:
            hit = self._held.get(version[0])
        if hit is not None and hit[0] == version:
            return hit[1]
        value = compute(Path(path))
        with self._lock:
            self._held[version[0]] = (version, value)
            self.misses += 1
        return value


def read_json(path: Path, default: Optional[Any] = None) -> Any:
    path = Path(path)
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text("utf-8"))
    except json.JSONDecodeError as exc:
        raise StoreError(f"The store file {Path(path).name} is damaged and could not be read. {BACKUP_HOLDS_IT}") from exc


def append_jsonl(path: Path, record: Any) -> None:
    """Append one record. Never rewritten, so no atomic dance — just an append and a flush."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, sort_keys=True) + "\n")
        handle.flush()
        os.fsync(handle.fileno())


def upsert_jsonl(path: Path, records: Sequence, key_fields: Sequence[str]) -> None:
    """Replace-or-append by key, rewriting the file whole through the atomic replace.

    For a JSONL that is an INDEX rather than a log — one line per key, latest write wins —
    where `append_jsonl` would accumulate a history nothing reads and every consumer would
    have to learn "last line per key is the truth". The code ledger is the first consumer:
    a re-identified code card replaces its own line, so "one line per code card" stays
    literally true and a lookup needs no dedup rule.

    Existing lines keep their order; replaced lines keep their place; genuinely new keys
    append in the order given. Callers hold the store lock exactly as they would for any
    other write under `inventory/` — this function does not take it for them, because the
    callers that exist are already inside a locked session.
    """

    def key_of(record: Any):
        return tuple(record.get(field) for field in key_fields)

    fresh = {key_of(record): record for record in records}
    out = []
    for record in read_jsonl(path):
        replacement = fresh.pop(key_of(record), None)
        out.append(record if replacement is None else replacement)
    out.extend(fresh.values())
    write_atomic(
        Path(path),
        "".join(json.dumps(record, sort_keys=True) + "\n" for record in out).encode("utf-8"),
    )


def read_jsonl(path: Path):
    path = Path(path)
    if not path.is_file():
        return []
    out = []
    for lineno, line in enumerate(path.read_text("utf-8").splitlines(), start=1):
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError as exc:
            raise StoreError(f"Line {lineno} of the store file {Path(path).name} is damaged and could not be read. {BACKUP_HOLDS_IT}") from exc
    return out
