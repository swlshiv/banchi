"""Every record of what happened, and the one helper that stamps and writes a log line.

`RECORDS` is the list: each record's name, where it is, how it is read, who reads it and why it stays
apart. Writers take their file names from here, and `scripts/what-happened.py` is built from the list.
A Python file that writes a log of its own anywhere else fails `make docs-audit`, unless that check names
it with its reason (`scripts/docs_audit/code_invariants.py` `LOG_WRITES_ALLOWED`). It does not read the
tests: `harness/` and the selftests.

A line is `<UTC time in ms> <text>`, with every secret cut out of it, at most 2 KB long. The server,
the reader's worker and `match prepare` get that form for all they print (`stamp_output`).

A log line never stops what it reports on: a line added to a log is written through `write_line`. Three
writes are not, and are never counted as lost lines: the line that opens a run's console
(`server/pipeline_routes.py` `_start_child`, where no child starts without it), the rescue log, written
whole after the rescue (`server/pipeline_routes.py` `do_run_rescue`, whose answer fails with it), and
`backup-last-run`, which the backup job replaces whole and whose failure it says on standard error.
What a job itself prints into a run's console or a `.out` file is its output, not a line of this kind.

THE STANDARD LIBRARY ONLY AT MODULE SCOPE, AND NOTHING FROM `store`: the reader's watcher
(`identify/sweep.py`) loads this file by its path, because it must not import the `store` package.
"""

from __future__ import annotations

import atexit
import contextlib
import functools
import io
import json
import os
import re
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, Iterator, Mapping, NamedTuple, Optional, Tuple

# ----------------------------------------------------------------------------------- the file names

CAPTURE_LOG = "capture.log"
SUPERVISOR_LOG = "supervisor.log"
MATCH_SWEEP_LOG = "match-sweep.log"
MATCH_PREPARE_LOG = "match-prepare.log"
CONSOLE = "console.log"
RESCUE_DIR = "logs"
APP_BUILD = "app-build.json"
SENDS_DIR = "sends"
SEND_RECEIPT = "send.json"
MARKDOWNS_DIR = "markdowns"
PUSH_RECEIPT = "push.json"
ROLLBACK_RECEIPT = "rollback.json"
MANIFEST = "manifest.json"
PRICE_JOB_LOG = "price-refresh-daily.log"
DEMO_JOB_LOG = "demo-mirror-daily.log"
BACKUP_LAST_RUN = "backup-last-run"


def rescue_log(stamp: str) -> str:
    """A rescue's own log, named for the UTC moment it ran."""
    return f"rescue-{stamp}.log"


def out_path(log: Path) -> Path:
    """Where launchd writes what a scheduled job prints, beside that job's log."""
    return Path(log).with_suffix(".out")


def turned(log: Path, number: int) -> Path:
    """A log's turned file: 1 is the newest."""
    return log.with_name(f"{log.name}.{number}")


# ----------------------------------------------------------------------------------------- the list

LINES = "lines"  # a time opens each line; a file whose lines have none is one entry
TABLE = "table"  # a store table, read and never copied: the time column, then the columns shown
EPOCH_TABLE = "epoch-table"  # a `TABLE` whose time column is a number: seconds since 1970, not text
STAMPS = "stamps"  # a JSON file whose `at` and `*_at` keys are times
OUTPUT = "output"  # no line times: one entry
NAMED = "named"  # the time is in the file's name
STATE = "state"  # what is true now: one entry
UNREAD = "unread"  # nothing here can read it
NEVER = "never"  # not the app's own: never read


class Record(NamedTuple):
    name: str
    kind: str
    root: str  # `tree` the checkout, `home` the store's home, `machine` `~/.banchi`, `git`, `store` or ""
    path: str  # under that root, a glob where there are many; a table's name in the store
    columns: Tuple[str, ...]
    reader: str
    apart: str  # why it is not folded into the one log


RECORDS: Tuple[Record, ...] = (
    Record("capture", LINES, "tree", f".serve/{CAPTURE_LOG}", (), "make status", "it is the one log"),
    Record("events", TABLE, "store", "events", ("at", "event", "position"), "Undo and the counts",
           "they stand on it"),
    Record("price-postings", EPOCH_TABLE, "store", "price_postings", ("at", "sku", "price", "source", "run"),
           "the price code and screens", "app data"),
    Record("send-claims", TABLE, "store", "send_claims", ("started_at", "kind", "state"), "a send", "app data"),
    Record("read-claims", TABLE, "store", "submissions", ("started_at", "state", "run"), "a paid read", "app data"),
    Record("send-receipts", STAMPS, "home", f"inventory/{SENDS_DIR}/*/{SEND_RECEIPT}", (), "Pricing", "app data"),
    Record("markdown-pushes", STAMPS, "home", f"inventory/{MARKDOWNS_DIR}/*/{PUSH_RECEIPT}", (), "Pricing",
           "app data"),
    Record("markdown-rollbacks", STAMPS, "home", f"inventory/{MARKDOWNS_DIR}/*/{ROLLBACK_RECEIPT}", (), "Pricing",
           "app data"),
    Record("run-manifests", STAMPS, "home", f"runs/*/{MANIFEST}", (), "Runs", "app data"),
    Record("console", OUTPUT, "home", f"runs/*/{CONSOLE}", (), "Runs", "the screen serves each job's own text"),
    Record("rescue", NAMED, "home", f"runs/*/{RESCUE_DIR}/{rescue_log('*')}", (), "a person at the Mac",
           "the screen serves each job's own text"),
    Record("match-prepare", LINES, "home", f"inventory/{MATCH_PREPARE_LOG}", (), "a session",
           "a detached child outlives the server"),
    Record("match-sweep", LINES, "tree", f".serve/{MATCH_SWEEP_LOG}", (), "a session",
           "that process holds its own handle"),
    Record("supervisor", LINES, "tree", f".serve/{SUPERVISOR_LOG}", (), "make status and a session",
           "it must record a server that cannot start"),
    Record("app-build", STATE, "tree", f".serve/{APP_BUILD}", (), "make status", "current state"),
    Record("price-refresh-job", LINES, "machine", PRICE_JOB_LOG, (), "make status and a session",
           "jobs run with the server down"),
    Record("demo-mirror-job", LINES, "machine", DEMO_JOB_LOG, (), "make status and a session",
           "jobs run with the server down"),
    Record("backup-job", LINES, "machine", BACKUP_LAST_RUN, (), "make status and a session",
           "jobs run with the server down"),
    Record("launchd-output", OUTPUT, "machine", "*.out", (), "a session", "launchd writes it"),
    Record("motion trace", UNREAD, "", "", (), "a session he hands it to", "it is in the browser tab"),
    Record("dev-guards", NEVER, "git", "banchi-*.log", (), "the dev tools", "not the app"),
    Record("old-logs", NEVER, "tree", ".serve/{vite,janitor}.log, .serve/heartbeat/", (), "nothing",
           "no writer is left"),
)

#: The one kind of append that is a data ledger and not a log: (file, function).
LEDGERS = (("store/files.py", "append_jsonl"),)

#: The kinds the browser's lines open with, each with the fields it may hold, in the order the line says them.
#: Any of them may also hold `cannot`, what that browser cannot report. `app/src/pressLog.ts` sends them.
BROWSER_FIELDS = {
    "press": ("screen", "control", "position", "value", "paint", "done", "waiting"),
    "load": ("screen", "rows", "net", "draw"),
    "slow-input": ("screen", "field", "ms"),
    "freeze": ("screen", "ms", "rows"),
    "error": ("screen", "message", "path", "stack", "build"),
    "dropped": ("screen", "dropped"),
}
BROWSER_KINDS = tuple(BROWSER_FIELDS)
#: Those of the fields that are numbers. The rest are text.
BROWSER_NUMBERS = frozenset(("paint", "done", "waiting", "rows", "net", "draw", "ms", "dropped"))

# ------------------------------------------------------------------------------------------- a line

#: What the server's slow-request line starts with. It is never counted against the repeat limit.
SLOW_PREFIX = "slow request:"
LINE_MAX_BYTES = 2048

_UTC_LINE = re.compile(r"(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d\.\d{3})Z (.*)")
_LOCAL_LINE = re.compile(r"\[?(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)\]? (.*)")


def stamp(moment: Optional[datetime] = None) -> str:
    """A moment as the time that opens a line: UTC, to the millisecond."""
    at = moment or datetime.now(timezone.utc)
    return f"{at:%Y-%m-%dT%H:%M:%S}.{at.microsecond // 1000:03d}Z"


def read_line(line: str) -> Tuple[Optional[datetime], str]:
    """The time that opens a line, and the rest. A time with no zone is the Mac's local one (the jobs'
    and the supervisor's). A line that opens with no time comes back whole."""
    found = _UTC_LINE.match(line)
    zone = "+00:00"
    if found is None:
        found, zone = _LOCAL_LINE.match(line), ""
    if found is None:
        return None, line
    day, clock_time, rest = found.groups()
    try:
        return datetime.fromisoformat(f"{day}T{clock_time}{zone}"), rest
    except ValueError:
        return None, line


# ------------------------------------------------------------------------------------------ secrets

_CUT_MARK = "[secret]"
#: A code card's printed groups. A COPY OF `codes/qr.py`'s shape, on purpose: that file needs Pillow, so
#: this one cannot import it, and the commit hook runs it alone, so it cannot import this one.
_CODE_CARD = re.compile(
    r"(?<![A-Za-z0-9])" + "-".join("[A-Za-z0-9]{%d}" % n for n in (3, 4, 3, 3)) + r"(?![A-Za-z0-9])"
)
_PATTERNS = tuple((re.compile(pattern), keep) for pattern, keep in (
    # A cookie header's whole value, and an authorization header's.
    (r"(?i)\b((?:set-)?cookie[\"']?\s*:\s*[\"']?)[^\s\"';=]+=[^\"'\n]*", r"\1" + _CUT_MARK),
    (r"(?i)\b(authorization[\"']?\s*[:=]\s*[\"']?(?:(?:bearer|basic|token|apikey)\s+)?)[^\s\"',;]+",
     r"\1" + _CUT_MARK),
    (r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{12,}", r"\1" + _CUT_MARK),
    (r"\b(TCG[A-Za-z]*(?:Auth|Ticket|Session)[A-Za-z_]*=)[^;\s\"']+", r"\1" + _CUT_MARK),
    # Keys and tokens by their own shape, and by the name they travel under.
    (r"\bsk-ant-[A-Za-z0-9_-]{8,}", _CUT_MARK),
    (r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+", _CUT_MARK),
    (r"(?i)\b((?:access_token|refresh_token|id_token|api_key|apikey|x-api-key|password)[\"']?\s*[:=]\s*[\"']?)"
     r"[^\s\"',;&}\]]+", r"\1" + _CUT_MARK),
    (r"(?i)([?&](?:key|token)=)[^&\s\"']+", r"\1" + _CUT_MARK),
))
_SECRETS_SECONDS = 1.0
_held: list = [float("-inf"), frozenset()]  # when the settings were last read, and every secret seen


def _code_card(found: "re.Match") -> str:
    """A code is printed in capitals. Four words joined by hyphens in small letters are not one."""
    text = found.group(0)
    return _CUT_MARK if text == text.upper() or any(c.isdigit() for c in text) else text


def secrets(env_file: Optional[Path] = None) -> frozenset:
    """The settings' secret values (`envfile.secret_values`), read again at most once a second, and every
    one this process has seen: a replaced sign-in is still cut. `env_file` is another checkout's `.env`."""
    try:
        import envfile  # noqa: PLC0415 — this file is also loaded by path, with no repo root to import from
    except ImportError:
        return _held[1]
    now = time.monotonic()
    if env_file is not None or now - _held[0] >= _SECRETS_SECONDS:
        _held[0] = now
        _held[1] = _held[1] | envfile.secret_values(env_file)
    return _held[1]


def scrub(text: str) -> str:
    """`text` with every secret cut out: the settings' secret values, cookie and authorization values,
    keys, tokens and code-card codes. Everything else stays."""
    for value in sorted(secrets(), key=len, reverse=True):
        if value in text:
            text = text.replace(value, _CUT_MARK)
    for pattern, keep in _PATTERNS:
        text = pattern.sub(keep, text)
    return _CODE_CARD.sub(_code_card, text)


def cut(line: str) -> str:
    """`line` as at most 2 KB, its newline counted."""
    data = line.encode("utf-8", "replace")
    if len(data) < LINE_MAX_BYTES:
        return data.decode("utf-8")
    return data[: LINE_MAX_BYTES - 4].decode("utf-8", "ignore") + "..."


def clean(text: str) -> str:
    """`text` as a line may hold it: scrubbed, then cut."""
    return cut(scrub(text))


def entry(text: str, moment: Optional[datetime] = None) -> str:
    """`text` as one whole line: the time (now, or `moment`), then the text, scrubbed and cut. No newline."""
    return cut(f"{stamp(moment)} {scrub(text)}")


#: A value that a line may hold with no quotes (`scripts/what-happened.py` reads either form).
_BARE = re.compile(r"[A-Za-z0-9_./:#+-]+")


def browser_text(kind: str, fields: Mapping[str, Any], load: float) -> str:
    """`<kind> key=value…` for one line of the browser's: its fields in `BROWSER_FIELDS`' order, then
    `cannot`, then the Mac's load average. Text is scrubbed before it is quoted, so a quote cannot hide a
    secret, and it stays on one line."""
    words = [kind]
    for name in BROWSER_FIELDS[kind] + ("cannot",):
        value = fields.get(name)
        if value is None:
            continue
        if isinstance(value, str):
            said = scrub(value)
            if not _BARE.fullmatch(said):
                said = json.dumps(said, ensure_ascii=False)
                # The two breaks JSON leaves as they are.
                said = said.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029").replace("\x85", "\\u0085")
        else:
            said = str(int(value)) if value == int(value) else f"{value:.1f}"
        words.append(f"{name}={said}")
    words.append(f"load={load:.1f}")
    return " ".join(words)


# --------------------------------------------------------------------------------------- the writers


def open_append(path: Path, *, text: bool = False):
    """A log opened at its end, to hand to a child process or to write into. `text` is line-buffered."""
    if text:
        return open(path, "a", buffering=1, encoding="utf-8")  # noqa: SIM115 — the caller holds it
    return open(path, "ab", buffering=0)  # noqa: SIM115 — the caller holds it


_lost: list = [0, ""]  # how many log lines could not be written since one last was, and why


def write_line(write: Callable[[str], object], line: str) -> None:
    """Hand `line`, with its newline, to `write`. A write that fails (a full disk, a closed or unwritable
    file) is counted and not raised, and the first one that works again says how many lines were lost.
    For a log only: a command whose output is its answer must raise."""
    try:
        write(("\n" if _lost[0] else "") + line + "\n")  # a failed write may have left the start of a line
    except (OSError, ValueError) as exc:  # ValueError: a closed file
        _lost[:] = _lost[0] + 1, str(exc)
        return
    if _lost[0]:
        with contextlib.suppress(OSError, ValueError):  # still owed: the next line says it
            write(entry(f"{_lost[0]} lines were not written: {_lost[1]}") + "\n")
            _lost[:] = 0, ""


def stream_writer(stream) -> Callable[[str], None]:
    """The `write` that `write_line` takes for a standard stream. A failed line leaves nothing in the stream's
    buffer: Python would write it after a later good one, though it was counted as lost."""

    def write(line: str) -> None:
        if not isinstance(stream, io.TextIOWrapper):  # a stand-in for a stream is written through itself
            if stream is not None:  # a process with no standard output, as `print` has it
                stream.write(line)
                stream.flush()
            return
        stream.flush()  # what was printed past this writer stays ahead of the line
        data = line.encode(stream.encoding, stream.errors)
        while data:
            data = data[os.write(stream.fileno(), data):]

    return write


def say_unwritten(path: Path, exc: Exception) -> None:
    """Say on standard error that a one-shot job's log was not written. The job ends before a later write
    could count the loss (`write_line`). It raises nothing, so the job's exit code stands."""
    with contextlib.suppress(OSError, ValueError):
        stream_writer(sys.stderr)(entry(f"{path} was not written: {exc}") + "\n")


def append(path: Path, text: str) -> None:
    """One line, in the caller's own time form, to a job's log: scrubbed, cut and written once."""

    def write(line: str) -> None:
        try:
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(line)
        except (OSError, ValueError) as exc:
            say_unwritten(path, exc)
            raise

    write_line(write, clean(text))


# --------------------------------------------------------------------------- all a process prints

TURN_BYTES = 10 * 1024 * 1024
TURNED_KEPT = 5
TURNED_DAYS = 14
#: Lines of one shape (digits ignored) written in one window. The rest are counted, in one `dropped` line.
REPEAT_MAX = 100
REPEAT_SECONDS = 60.0

_DIGITS = re.compile(r"\d+")
_local = threading.local()


@contextlib.contextmanager
def kept() -> Iterator[None]:
    """A line printed inside is never dropped as a repeat. For the one line each request has."""
    before = getattr(_local, "kept", False)
    _local.kept = True
    try:
        yield
    finally:
        _local.kept = before


class _Turnover:
    """Turns over the log that this process's standard output goes into. It counts the bytes written
    through it, so no line costs a `stat`."""

    def __init__(self, path: Path, size: int) -> None:
        self.path, self.size = path, size
        self._owed = False  # the log was renamed, and no new one is open yet
        self.prune()

    @classmethod
    def of(cls, path: Path) -> Optional["_Turnover"]:
        """None when standard output is not that file: somebody else's log is left alone."""
        try:
            ours, theirs = os.fstat(1), os.stat(path)
        except OSError:
            return None
        return cls(path, ours.st_size) if os.path.samestat(ours, theirs) else None

    def wrote(self, count: int) -> None:
        self.size += count
        if self.size >= TURN_BYTES:
            self.turn()

    def turn(self) -> None:
        """`.1` to `.5`, then a new log. Nothing moves while a new one is owed: the lines are going into
        `.1`, which must not move on."""
        if not self._owed:
            try:
                for number in range(TURNED_KEPT - 1, 0, -1):
                    with contextlib.suppress(FileNotFoundError):
                        os.replace(turned(self.path, number), turned(self.path, number + 1))
                os.replace(self.path, turned(self.path, 1))
                self._owed = True
            except OSError:
                pass  # a full or read-only disk: the next try is another 10 MB away
        self.size = 0
        self.reopen()
        self.prune()

    def reopen(self) -> None:
        """The two standard descriptors onto a new log, so a child's and a library's output follows. Asked
        before every line: an open that failed after the rename is tried again, and until it works the
        lines go on into `.1`."""
        if not self._owed:
            return
        with contextlib.suppress(OSError):
            handle = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
            try:
                os.dup2(handle, 1)
                os.dup2(handle, 2)
                self._owed = False
            finally:
                os.close(handle)

    def prune(self) -> None:
        oldest = time.time() - TURNED_DAYS * 86400
        for number in range(1, TURNED_KEPT + 1):
            with contextlib.suppress(OSError):
                if turned(self.path, number).stat().st_mtime < oldest:
                    turned(self.path, number).unlink()


class _Gate:
    """The one way out for both streams: whole lines, one at a time, each written and flushed once."""

    def __init__(self, turnover: Optional[_Turnover]) -> None:
        self._lock = threading.RLock()
        self._turnover = turnover
        self._partial: Dict[tuple, tuple] = {}  # (stream, thread) -> (stream, text with no newline yet)
        self._seen: Dict[str, list] = {}  # shape -> [window start, written, dropped, stream]
        self._next_report = 0.0

    def write(self, stream, text: str) -> None:
        key = (id(stream), threading.get_ident())
        with self._lock:
            *whole, rest = (self._partial.pop(key, (stream, ""))[1] + text).split("\n")
            if rest:
                self._partial[key] = (stream, rest)
            for chunk in whole:
                for line in chunk.splitlines() or [""]:
                    self._line(stream, line)

    def _line(self, stream, text: str) -> None:
        if self._admit(stream, text):
            self._put(stream, text)

    def _admit(self, stream, text: str) -> bool:
        """Count `text` against the repeat limit. False where it is past the limit and is only counted."""
        now = time.monotonic()
        if now >= self._next_report:
            self._next_report = now + 1.0
            self._report(lambda seen: now - seen[0] >= REPEAT_SECONDS)
        if getattr(_local, "kept", False) or text.startswith(SLOW_PREFIX):
            return True
        shape = _DIGITS.sub("#", text[:LINE_MAX_BYTES])
        seen = self._seen.get(shape)
        if seen is not None and now - seen[0] >= REPEAT_SECONDS:
            self._close_window(shape)
            seen = None
        if seen is None:
            seen = self._seen[shape] = [now, 0, 0, stream]
        if seen[1] >= REPEAT_MAX:
            seen[2] += 1
            return False
        seen[1] += 1
        return True

    def block(self, stream, said: Iterable[Tuple[datetime, str, bool]]) -> None:
        """Lines of given times, in one write. Each says whether the repeat limit counts it."""
        with self._lock:
            lines = [entry(text, moment) for moment, text, limited in said
                     if not limited or self._admit(stream, text)]
            if lines:
                self._out(stream, "\n".join(lines))

    def _report(self, over: Callable[[list], bool]) -> None:
        for shape in [shape for shape, seen in self._seen.items() if over(seen)]:
            self._close_window(shape)

    def _close_window(self, shape: str) -> None:
        _, _, dropped, stream = self._seen.pop(shape)
        if dropped:
            self._put(stream, f'dropped dropped={dropped} like="{shape[:200]}"')

    def _put(self, stream, text: str) -> None:
        self._out(stream, entry(text))

    def _out(self, stream, line: str) -> None:
        into_stream = stream_writer(stream)

        def write(line: str) -> None:
            into_stream(line)
            if self._turnover is not None:
                self._turnover.wrote(len(line.encode("utf-8", "replace")))

        if self._turnover is not None:
            self._turnover.reopen()
        write_line(write, line)

    def close(self) -> None:
        """Write what is held back: a line with no newline, and the counts of dropped lines."""
        with self._lock, contextlib.suppress(OSError, ValueError):
            for stream, rest in list(self._partial.values()):
                self._line(stream, rest)
            self._partial.clear()
            self._report(lambda seen: True)


class _Stamped:
    """A standard stream whose every write goes through the gate."""

    def __init__(self, stream, gate: _Gate) -> None:
        self._stream, self._gate = stream, gate

    def write(self, text: str) -> int:
        self._gate.write(self._stream, text)
        return len(text)

    def writelines(self, lines: Iterable[str]) -> None:
        for line in lines:
            self.write(line)

    def flush(self) -> None:
        with contextlib.suppress(OSError, ValueError):  # a log never stops its caller (`write_line`)
            self._stream.flush()

    def __getattr__(self, name: str):
        return getattr(self._stream, name)


def write_block(said: Iterable[Tuple[datetime, str, bool]]) -> None:
    """Lines of given times to standard output, all in one write. Each says whether the repeat limit counts
    it. Where standard output is not stamped, no limit is kept."""
    stream = sys.stdout
    if isinstance(stream, _Stamped):
        stream._gate.block(stream._stream, said)
    else:
        write_line(stream_writer(stream), "\n".join(entry(text, moment) for moment, text, _ in said))


def stamp_output(turn_over: Optional[Path] = None) -> Callable[[], None]:
    """Stamp, scrub and gate every line this process prints, tracebacks too. Returns the undo.

    ONLY THE PROCESS'S OWN STREAMS: a caller that redirected one reads it as it was printed.
    `turn_over` names the log to turn over at 10 MB, where standard output is that file.
    """
    gate = _Gate(_Turnover.of(turn_over) if turn_over is not None else None)
    wrapped = []
    for name in ("stdout", "stderr"):
        stream = getattr(sys, name)
        if stream is not None and stream is getattr(sys, f"__{name}__"):
            setattr(sys, name, _Stamped(stream, gate))
            wrapped.append((name, stream))
    atexit.register(gate.close)

    def undo() -> None:
        gate.close()
        atexit.unregister(gate.close)
        for name, stream in wrapped:
            setattr(sys, name, stream)

    return undo


def stamped(turn_over: Path) -> Callable:
    """`stamp_output` for the length of one call. A call that RAISES keeps the streams stamped, so the
    traceback the interpreter prints after it has its time too."""

    def wrap(run: Callable) -> Callable:
        @functools.wraps(run)
        def running(*args, **kwargs):
            undo = stamp_output(turn_over)
            result = run(*args, **kwargs)
            undo()
            return result

        return running

    return wrap
