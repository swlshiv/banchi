"""The background reader's watcher: `banchi match --sweep` (`docs/specs/identify-engine-pick.md`, section 8).

THE OWNER'S RULING: the free read may run in the background, and always, if its idle memory is
barely any. So it is two processes.

  the watcher   this module. The standard library and `sqlite3` only: no `store` package (about
                17 MB), no numpy, no Pillow, no onnxruntime. It polls the queue and starts a
                worker only while cards wait.
  the worker    `cli/cmd_match.py:sweep_worker`. It loads the model, reads the queue to empty and
                exits, which is what gives the memory back (freeing the session inside one
                process does not).

It lives outside the capture server and takes no request slot. It reads photographs from disk and
writes one thing: an `identifications` row with engine `marqo-b`, through the cache's own `put`,
which never overwrites a Haiku or a cleared row. It never writes card state and it NEVER SPENDS:
a card the reader cannot accept is remembered as tried and waits for a press. A CRASH IS NOT A READ: it never marks a card tried.

THE QUEUE is every card in state `captured`, in a game the matcher serves, with no identifications
row, other than an unhinted Pokemon card (D170: its pool is the whole category) and a card already
tried against this photograph and this model. A card with the reader's own row that no export could
be put on stays in it, held back (`hold`) until its game's export folder changes.

EVEN MID-FEED, on the owner's ruling. The capture gate (`scripts/capture-gate.py`) measured a capture
request's p99 at 30.5 ms with the reader on and 30.6 ms with it off, so `QUIET_SECONDS` is 0: the
worker starts as soon as a card waits and is never stopped for a capture. A `quiet` above 0 still
works (`--quiet`): the worker then starts only when the newest capture is that old, and is stopped
at the next one. The measuring script uses it for its other arms.

IT CANNOT CRASH-LOOP. A worker that exits non-zero is waited out for longer each time (30 s doubling
to 30 minutes) and its stderr goes to `.serve/match-sweep.log`. The cards it was reading stay queued
(a crash never moves a card to the paid pile). The next chunk is half the size. A card's own failures
are one met while its photograph is read, and one in its own data as its answer is put on it. Any
other (the store, the disk, a shared file) is named for the screen (`set_fault`) and retried. A price
list that cannot be read holds its own game's cards only: the worker reads the other games, the fault
names the game it stops, and a newer capture ends the wait, because it may be another game's. A card
that crashes a chunk of one is SET ASIDE: out of the free queue, never tried, never paid, and counted
in `.serve/match-sweep` state as `aside` until it is re-shot or the model changes. So is a card of a
run whose own data stops a later join of that run; one that keeps a product is let go when it is corrected.

ONE WATCHER, BY ONE LOCK. The watcher holds an `flock` on `inventory/match-sweep.lock` for its whole
life. A held lock is the only thing that reads as running: a pid is reused and a lock is not. The
watcher also writes `.serve/match-sweep.json` (its pid and the lock's path) so `make down` can stop it
from the tree alone, and a reap owner mark so `make reap` stops it and its worker (D305).
It exits when its store or its tree is gone, and a SIGTERM stops the worker first.

THE SWITCH is a row in the store's `meta` table (`db.MATCH_SWEEP`), set from the Capture screen's
Setup. The watcher exits when it reads "off". Nothing here downloads: with no model file or no
index the queue is never worked.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import signal
import sqlite3
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

from identify.matchconst import ENGINE_MATCHER, MODEL_BYTES, MODEL_FILENAME, MODEL_SHA256, REPO_ROOT, SERVED_GAMES, inventory_dir

QUIET_SECONDS = 0.0
POLL_SECONDS = 5.0
# The wait after a worker exits non-zero: this, doubled for each one in a row, up to the cap.
FAILURE_BACKOFF_SECONDS = 30.0
FAILURE_BACKOFF_CAP_SECONDS = 1800.0
# The worker's log is rotated once it passes this.
LOG_MAX_BYTES = 1_000_000
# How long the watcher waits for a stopped worker before it kills it.
STOP_GRACE_SECONDS = 5.0
# How often the watcher looks for a newer capture while a worker runs.
WATCH_WORKER_SECONDS = 0.5
# The worker's exit code for "the model file or the index is not ready", and how long the watcher
# leaves the queue alone after it. The press that prepares the reader is the owner's.
EXIT_NOT_READY = 3
NOT_READY_BACKOFF_SECONDS = 300.0
# One game's price list cannot be read, and the other games' cards were read. It backs off as a failure
# does, but a capture newer than that read ends the wait.
EXIT_PRICE_LIST = 4
# `db.MATCH_SWEEP` and `db.DB_NAME`, spelled here because `store.db` cannot be imported (see above).
# `cli/selftest` cases keep the copies equal.
META_KEY = "match_sweep"
DB_FILENAME = "store.sqlite"
INDEX_FILENAME = "fingerprints.sqlite"


def state_path() -> Path:
    """The watcher's pid and last figures. Derived data beside the store, like the index."""
    return inventory_dir() / "match-sweep.json"


def lock_path() -> Path:
    return inventory_dir() / "match-sweep.lock"


def inflight_path() -> Path:
    """The cards the worker is reading right now. A worker that dies mid-chunk leaves it behind."""
    return inventory_dir() / "match-sweep-inflight.json"


def serve_dir() -> Path:
    """`.serve/` of the tree this code runs from: the log, the pid file, the reap marks."""
    return REPO_ROOT / ".serve"


def log_path() -> Path:
    return serve_dir() / "match-sweep.log"


def tried_path() -> Path:
    """Cards the reader looked at and did not accept, keyed by position and the photograph's id."""
    return inventory_dir() / "match-sweep-tried.json"


def crash_path() -> Path:
    """The chunk size after a crash, and the cards set aside for crashing a chunk of one."""
    return inventory_dir() / "match-sweep-crash.json"


# The crash record's key for the cards set aside, and the key the marks were under while one run could
# hold two games. A second game crashed the worker then, and those marks do not say which card did it. So
# the next worker or watcher drops every mark under the old key (`release_old_marks`).
ASIDE_KEY = "set_aside"
OLD_ASIDE_KEY = "aside"


def _crash_record() -> dict:
    record = _read_json(crash_path())
    if not isinstance(record, dict) or record.get("model") != MODEL_SHA256:
        return {}
    return record


def aside() -> Dict[str, str]:
    record = _crash_record()
    held: Dict[str, str] = {}
    for name in (OLD_ASIDE_KEY, ASIDE_KEY):
        keys = record.get(name)
        if isinstance(keys, dict):
            held.update({str(k): str(v) for k, v in keys.items()})
    return held


def release_old_marks() -> None:
    """Drop every set-aside mark under the old key, whatever made it, so those cards are read again. Once:
    nothing writes under that key."""
    record = _crash_record()
    if OLD_ASIDE_KEY in record:
        record.pop(OLD_ASIDE_KEY)
        _write_json(crash_path(), record)


def aside_causes() -> Dict[str, str]:
    """`{key: cause}` of the set-aside cards whose cause was kept. A card set aside after the reader
    stopped on it has none."""
    causes = _crash_record().get("causes")
    return {str(k): str(v) for k, v in causes.items()} if isinstance(causes, dict) else {}


def set_aside(cards: Dict[str, Tuple[str, str]]) -> None:
    """`{key: (capture id, cause)}`: add to `aside`, keeping each cause beside its mark."""
    record = _crash_record()
    causes = record.get("causes") if isinstance(record.get("causes"), dict) else {}
    _write_json(crash_path(), {
        **record,
        "model": MODEL_SHA256,
        ASIDE_KEY: {**(record.get(ASIDE_KEY) or {}), **{key: capture_id for key, (capture_id, _) in cards.items()}},
        "causes": {**causes, **{key: cause for key, (_, cause) in cards.items()}},
    })


def release_aside(keys: Sequence[str]) -> None:
    """Drop the set-aside marks of the named positions, and their causes. For a card that keeps its product and was
    corrected: the reader never reads it again, so the mark would only keep it listed."""
    gone = set(keys) & set(aside())
    if not gone:
        return
    record = _crash_record()
    causes = record.get("causes") if isinstance(record.get("causes"), dict) else {}
    _write_json(crash_path(), {
        **record,
        **{
            name: {k: v for k, v in record[name].items() if k not in gone}
            for name in (OLD_ASIDE_KEY, ASIDE_KEY) if isinstance(record.get(name), dict)
        },
        "causes": {k: v for k, v in causes.items() if k not in gone},
    })


def chunk_limit(default: int) -> int:
    """The worker's chunk size: `default`, or half the chunk that last crashed."""
    chunk = _crash_record().get("chunk")
    return min(default, chunk) if isinstance(chunk, int) and chunk >= 1 else default


def reset_chunk() -> None:
    record = _crash_record()
    if "chunk" in record:
        record.pop("chunk")
        _write_json(crash_path(), {"model": MODEL_SHA256, **{k: v for k, v in record.items() if k != "model"}})


def blocked_path() -> Path:
    """Why the worker could not run. A file of its own: `_write_state` carries the watcher's pid."""
    return inventory_dir() / "match-sweep-blocked.json"


def blocked() -> Optional[str]:
    record = _read_json(blocked_path())
    return record.get("cause") if isinstance(record, dict) else None


def set_blocked(cause: Optional[str]) -> None:
    if cause is None:
        blocked_path().unlink(missing_ok=True)
    elif blocked() != cause:
        _write_json(blocked_path(), {"cause": cause})


def pid_alive(pid: int) -> bool:
    """Whether the process `pid` is running. The one home of that question for a pid read off a file."""
    if pid == os.getpid():
        return True  # alive by definition, and no `ps` needed
    # `kill -0` succeeds on a zombie, so ask for the state: an exited child is not running.
    try:
        state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True, timeout=2).stdout.strip()
    except Exception:  # noqa: BLE001  any ps failure, however it shows, falls back to the alive check
        try:
            os.kill(pid, 0)  # ps unavailable: the old alive check beats a 500 on a polled route
        except OSError:
            return False
        return True
    return bool(state) and not state.startswith("Z")


def fault_path() -> Path:
    """What stopped the last read, when it was not the photograph's fault."""
    return inventory_dir() / "match-sweep-fault.json"


def fault() -> Optional[str]:
    record = _read_json(fault_path())
    return record.get("cause") if isinstance(record, dict) else None


def fault_games() -> Optional[str]:
    """The games whose cards alone the fault stops, as the screen names them, or None where it stops the reader."""
    record = _read_json(fault_path())
    return record.get("games") if isinstance(record, dict) else None


def set_fault(cause: Optional[str], games: Optional[str] = None) -> None:
    if cause is None:
        fault_path().unlink(missing_ok=True)
    elif (fault(), fault_games()) != (cause, games):
        _write_json(fault_path(), {"cause": cause, **({"games": games} if games else {})})


def held_path() -> Path:
    """Cards with a banked free read that could not be put on them, each with the export folder looked in."""
    return inventory_dir() / "match-sweep-held.json"


def folder_signature(folder: str) -> str:
    """Changes when a file in the folder lands, is replaced or leaves."""
    try:
        with os.scandir(folder) as entries:
            seen = sorted((e.name, e.stat().st_mtime_ns, e.stat().st_size) for e in entries)
    except OSError:
        return ""
    return hashlib.sha256(repr(seen).encode("utf-8")).hexdigest()


def _held_record() -> Dict[str, list]:
    record = _read_json(held_path())
    if not isinstance(record, dict) or record.get("model") != MODEL_SHA256 or not isinstance(record.get("keys"), dict):
        return {}
    return record["keys"]


def held() -> Dict[str, str]:
    """`{key: capture id}` of the banked cards still to be left alone: the folder reads as it did."""
    seen: Dict[str, str] = {}
    out: Dict[str, str] = {}
    for key, (capture_id, folder, signature) in _held_record().items():
        if folder not in seen:
            seen[folder] = folder_signature(folder)
        if seen[folder] == signature:
            out[key] = capture_id
    return out


def hold(entries: Dict[str, Tuple[str, str, str]]) -> None:
    """`{key: (capture id, export folder, its signature before the export was looked for)}`."""
    if entries:
        _write_json(held_path(), {"model": MODEL_SHA256, "keys": {**_held_record(), **{k: list(v) for k, v in entries.items()}}})


def release_held(keys: Sequence[str]) -> None:
    record = _held_record()
    left = {k: v for k, v in record.items() if k not in set(keys)}
    if len(left) != len(record):
        _write_json(held_path(), {"model": MODEL_SHA256, "keys": left})


def _read_json(path: Path):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def _write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    scratch = path.with_name(path.name + f".{os.getpid()}.tmp")
    scratch.write_text(json.dumps(value, sort_keys=True), "utf-8")
    os.replace(scratch, path)


# ----------------------------------------------------------------------------- the queue


def open_store() -> Optional[sqlite3.Connection]:
    """A read-only connection onto the store, or None when it cannot be opened this moment.

    PLAIN `mode=ro`, and a failure is "try again at the next poll". `store.db.open_read_only` is
    the careful door but lives in the heavy package. A store the capture server is using opens
    here; the cold, fully committed file may not, and a watcher with nothing to do loses nothing."""
    path = inventory_dir() / DB_FILENAME
    if not path.is_file():
        return None
    try:
        return sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5)
    except sqlite3.Error:
        return None


def switched_on(conn: sqlite3.Connection) -> bool:
    try:
        row = conn.execute("select value from meta where key = ?", (META_KEY,)).fetchone()
    except sqlite3.Error:
        return False
    return bool(row) and row[0] == "on"


def _live_record():
    """The tried record and the keys marked while a Prepare ran (and so held back), or None when the record is stale: another
    model, or an index stamp that a finished Prepare has moved. `tried` and `why` share these rules."""
    record = _read_json(tried_path())
    if not isinstance(record, dict) or record.get("model") != MODEL_SHA256:
        return None
    from identify import match  # lazy: match pulls the heavy readers

    running = match.prepare_pid() is not None
    if not running and record.get("stamp") != match.index_stamp():
        return None  # a set was read since: cards tried before it are tried again
    # A mark made while a Prepare ran was made against a half-built index: it holds only until the Prepare ends.
    return record, (set(record.get("building") or ()) if not running else set())


def tried() -> Dict[str, str]:
    live = _live_record()
    keys = live[0].get("keys") if live else None
    if not isinstance(keys, dict):
        return {}
    return {str(k): str(v) for k, v in keys.items() if k not in live[1]}


def why() -> Dict[str, dict]:
    """`{key: {code, margin, floor, candidates}}`: why the free reader did not accept a tried card. Same record, same
    validity rules as `tried`, so a stale mark drops its reason with it. A mark made before reasons were kept has none."""
    live = _live_record()
    kept = live[0].get("why") if live else None
    if not isinstance(kept, dict):
        return {}
    return {str(k): v for k, v in kept.items() if isinstance(v, dict) and k not in live[1]}


def _reason(result) -> dict:
    """The part of an unaccepted `Result` the band's sheet shows: the code, the two numbers, and two candidates."""
    return {
        "code": result.code,
        "margin": result.margin,
        "floor": result.floor,
        "candidates": [
            {"name": str(c.get("name") or ""), "set": str(c.get("set") or ""), "number": str(c.get("number") or "")}
            for c in (result.candidates or [])[:2]
        ],
    }


def remember_tried(additions: Dict[str, str], results: Sequence = ()) -> None:
    """Mark cards tried at a capture id. `results` are the unaccepted `Result`s: each one's reason is kept beside its mark
    in the same atomic write (about 250 bytes a card)."""
    if not additions:
        return
    from identify import match

    record = _read_json(tried_path())
    valid = isinstance(record, dict) and record.get("model") == MODEL_SHA256
    keys = tried()
    kept = why()
    keys.update(additions)
    for key in additions:
        kept.pop(key, None)  # a new mark replaces the old reason
    kept.update({r.key: _reason(r) for r in results if r.key in additions and not r.accepted})
    if match.prepare_pid() is not None:
        building = set(record.get("building") or ()) if valid else set()
        building |= set(additions)
        stamp = record.get("stamp") if valid else match.index_stamp()  # older marks keep the stamp they had
    else:
        building, stamp = set(), match.index_stamp()
    _write_json(tried_path(), {"model": MODEL_SHA256, "stamp": stamp, "building": sorted(building), "keys": keys, "why": kept})


def forget_tried(keys: Sequence[str]) -> None:
    """Drop the tried marks of the named positions, and their reasons, so the free reader reads them again. Same atomic write as
    `remember_tried`, over the record as it is now, with the stamp and building list kept. A held mark goes too. A set-aside card
    stays set aside."""
    release_held(keys)
    record = _read_json(tried_path())
    if not isinstance(record, dict) or not isinstance(record.get("keys"), dict):
        return
    gone = set(keys)
    left = {k: v for k, v in record["keys"].items() if k not in gone}
    kept = record.get("why")
    left_why = {k: v for k, v in kept.items() if k not in gone} if isinstance(kept, dict) else kept
    if len(left) != len(record["keys"]) or left_why != kept:
        _write_json(tried_path(), {**record, "keys": left, **({"why": left_why} if isinstance(kept, dict) else {})})


def clear_unexplained() -> None:
    """ONCE: drop every tried mark that has no reason, so the free reader reads those cards again (it spends nothing) and they gain
    one. It then writes the `why` field, even empty: a record that carries it is never cleared again. A set-aside mark is the
    crash record's, and stays. Runs as the watcher's worker starts, under the watcher's lock."""
    record = _read_json(tried_path())
    if not isinstance(record, dict) or record.get("model") != MODEL_SHA256 or "why" in record:
        return
    keys = record.get("keys") if isinstance(record.get("keys"), dict) else {}
    _write_json(tried_path(), {**record, "keys": {}, "why": {}} if keys else {**record, "why": {}})


_QUEUE_WHERE = (
    "c.state = 'captured' "
    "and coalesce(c.game, 'pokemon') in ({games}) "
    "and not (coalesce(c.game, 'pokemon') = 'pokemon' and trim(coalesce(c.set_hint, '')) = '') "
    "and not exists (select 1 from identifications i where i.key = c.key and not "
    "(coalesce(json_extract(i.payload, '$.engine'), '') = '" + ENGINE_MATCHER + "' and coalesce(i.cleared_by_human, 0) = 0)) "
)
_QUEUE_SQL = "select c.key, coalesce(c.capture_id, '') from cards c where " + _QUEUE_WHERE + "order by c.captured_at, c.key"


def queued_among(conn: sqlite3.Connection, keys: Sequence[str]) -> Dict[str, str]:
    """`{key: capture id}` of the named keys that pass the queue's own filter (served game, hinted, captured, no
    identification), before the tried and set-aside marks. The band reads it, so it never restates the filter."""
    marks = ",".join("?" for _ in SERVED_GAMES)
    out: Dict[str, str] = {}
    for at in range(0, len(keys), 500):  # under SQLite's variable cap
        chunk = list(keys[at : at + 500])
        sql = "select c.key, coalesce(c.capture_id, '') from cards c where " + _QUEUE_WHERE.format(games=marks)
        sql += f"and c.key in ({','.join('?' * len(chunk))})"
        out.update((str(k), str(v)) for k, v in conn.execute(sql, (*SERVED_GAMES, *chunk)))
    return out


def queue(conn: sqlite3.Connection, limit: Optional[int] = None, skip: Sequence = ()) -> List[Tuple[str, str]]:
    """`(position key, capture id)` of the cards waiting, oldest first, minus those already tried, those held
    back and the `(key, capture id)` pairs in `skip`."""
    marks = ",".join("?" for _ in SERVED_GAMES)
    seen = {**aside(), **tried()}
    waiting_on_export = held()
    out: List[Tuple[str, str]] = []
    for key, capture_id in conn.execute(_QUEUE_SQL.format(games=marks), tuple(SERVED_GAMES)):
        if capture_id in (seen.get(key), waiting_on_export.get(key)) or (key, capture_id) in skip:
            continue
        out.append((key, capture_id))
        if limit is not None and len(out) >= limit:
            break
    return out


def newest_capture(conn: sqlite3.Connection) -> float:
    """The epoch second of the newest capture, 0 when there is none."""
    row = conn.execute("select max(captured_at) from cards").fetchone()
    if not row or not row[0]:
        return 0.0
    try:
        return datetime.fromisoformat(str(row[0])).timestamp()
    except ValueError:
        return 0.0


def files_present() -> bool:
    """A cheap look for the model file and the index, without hashing 372 MB. The worker checks
    the hash and that the index was built by this model, and says so when it fails."""
    model = inventory_dir() / "models" / MODEL_FILENAME
    try:
        return model.stat().st_size == MODEL_BYTES and (inventory_dir() / INDEX_FILENAME).is_file()
    except OSError:
        return False


# --------------------------------------------------------------------------- the watcher


def acquire_lock():
    """The open lock file with `flock` held, or None when another process holds it."""
    import fcntl

    lock_path().parent.mkdir(parents=True, exist_ok=True)
    handle = open(lock_path(), "a+")  # noqa: SIM115 - held for the watcher's life
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


def running() -> bool:
    """Whether a watcher is alive: the lock is held. A reused pid cannot read as running."""
    handle = acquire_lock()
    if handle is None:
        return True
    handle.close()  # closing releases the flock
    return False


def running_pid() -> Optional[int]:
    """The live watcher's pid, from its state file, or None when no lock is held."""
    if not running():
        return None
    record = _read_json(state_path())
    pid = record.get("pid") if isinstance(record, dict) else None
    return pid if isinstance(pid, int) else None


def _write_state(**values) -> None:
    _write_json(state_path(), {"pid": os.getpid(), "at": time.time(), **values})


def _write_serve_file(lock: Path) -> None:
    """`.serve/match-sweep.json`: what `make down` needs to stop this watcher from the tree alone."""
    _write_json(serve_dir() / "match-sweep.json", {"pid": os.getpid(), "lock": str(lock)})


def _mark_for_reap() -> None:
    """The reap owner mark (D305), so `make reap` stops this watcher and, through its descendants,
    its worker. Fails open: a watcher that cannot be marked still runs, untagged."""
    try:
        scripts = str(REPO_ROOT / "scripts")
        if scripts not in sys.path:
            sys.path.insert(0, scripts)
        import reap_mark

        reap_mark.write_mark(str(REPO_ROOT), os.getpid(), "match-sweep")
    except Exception:  # noqa: BLE001
        pass


def stop_watcher_of(root: Path) -> Optional[int]:
    """`make down`'s half: SIGTERM the watcher of the tree `root` if its lock is held, and wait for the
    lock to come free, so the next server can start its own. The pid it stopped, or None. It trusts the
    lock and not the pid, so a reused pid is never signalled."""
    import fcntl

    record = _read_json(Path(root) / ".serve" / "match-sweep.json")
    if not isinstance(record, dict) or not isinstance(record.get("pid"), int):
        return None
    try:
        handle = open(record["lock"], "a+")  # noqa: SIM115
    except (OSError, KeyError, TypeError):
        return None
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        pid = record["pid"]  # held: this watcher is alive
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            return None
        # The watcher stops its worker first, which takes up to `STOP_GRACE_SECONDS`.
        deadline = time.monotonic() + STOP_GRACE_SECONDS + 3
        while time.monotonic() < deadline:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                time.sleep(0.05)
        return pid
    finally:
        handle.close()
    return None


def _open_log():
    serve_dir().mkdir(parents=True, exist_ok=True)
    path = log_path()
    try:
        if path.stat().st_size > LOG_MAX_BYTES:
            os.replace(path, path.with_name(path.name + ".1"))
    except OSError:
        pass
    return open(path, "ab")  # noqa: SIM115 - handed to the worker


def _spawn_worker() -> "subprocess.Popen":
    log = _open_log()
    try:
        return subprocess.Popen(  # noqa: S603
            [sys.executable, "-m", "cli", "match", "--sweep-worker"],
            cwd=str(REPO_ROOT),
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
    finally:
        log.close()  # the child holds its own copy


def _stop(worker) -> None:
    worker.send_signal(signal.SIGTERM)
    try:
        worker.wait(timeout=STOP_GRACE_SECONDS)
    except subprocess.TimeoutExpired:
        worker.kill()
        worker.wait()


def settle_inflight(crashed: bool = False, cause: str = "") -> int:
    """Settle the chunk a dead worker was reading. A crash is not a read, so no card is tried.

    ONLY `crashed=True` counts: the watcher saw a worker exit that our own stop did not cause, or the
    worker caught its own exception. The chunk is then halved, and a chunk of one is set aside (see
    `aside`), with `cause` where the worker caught one. Any other leftover (our stop, a server restart, a
    dead watcher) is an interruption: the file is removed and the chunk is retried whole.

    The worker writes the chunk it is about to read and clears it afterwards. A file still here
    belongs to a worker that died inside the chunk (a crash, an out-of-memory kill). Returns how
    many cards it settled."""
    record = _read_json(inflight_path())
    if not isinstance(record, dict) or record.get("model") != MODEL_SHA256:
        with_error = inflight_path()
        if with_error.exists():
            with_error.unlink()
        return 0
    keys = record.get("keys")
    settled = {str(k): str(v) for k, v in keys.items()} if isinstance(keys, dict) else {}
    record = _crash_record()
    if not crashed:
        pass
    elif len(settled) == 1:
        record[ASIDE_KEY] = {**(record.get(ASIDE_KEY) or {}), **settled}
        # A cause kept for an earlier mark on the same key is not about this one.
        causes = record.get("causes") if isinstance(record.get("causes"), dict) else {}
        causes = {k: v for k, v in causes.items() if k not in settled}
        record["causes"] = {**causes, **({k: cause for k in settled} if cause else {})}
        record.pop("chunk", None)
    elif settled:
        record["chunk"] = max(1, len(settled) // 2)
    _write_json(crash_path(), {**record, "model": MODEL_SHA256})
    inflight_path().unlink()
    return len(settled)


def mark_inflight(keys: Dict[str, str]) -> None:
    _write_json(inflight_path(), {"model": MODEL_SHA256, "keys": keys})


def clear_inflight() -> None:
    with contextlib.suppress(OSError):
        inflight_path().unlink()


def _gone() -> bool:
    """Whether the store or the tree this watcher serves is gone."""
    return not REPO_ROOT.exists() or not (inventory_dir() / DB_FILENAME).is_file()


def watch(
    quiet: float = QUIET_SECONDS,
    poll: float = POLL_SECONDS,
    *,
    sleep: Callable[[float], None] = time.sleep,
    now: Callable[[], float] = time.time,
    spawn: Callable[[], "subprocess.Popen"] = _spawn_worker,
    max_polls: Optional[int] = None,
) -> int:
    """Poll the queue until the switch reads off. Returns 0, or 1 when another watcher runs."""
    lock = acquire_lock()
    if lock is None:
        return 1
    import threading

    current: list = []
    previous = None
    if threading.current_thread() is threading.main_thread():
        def terminate(_signum, _frame):
            # THE WORKER FIRST, then the watcher: a watcher that dies and leaves its worker would
            # leave a 900 MB process that nothing is polling.
            if current and current[0].poll() is None:
                _stop(current[0])
            raise SystemExit(0)

        previous = signal.signal(signal.SIGTERM, terminate)
    try:
        _write_state(worker=None)
        _write_serve_file(lock_path())
        _mark_for_reap()
        settle_inflight()
        release_old_marks()  # here too: a queue of set-aside cards alone never starts a worker
        polls = 0
        backoff_until = 0.0
        failures = 0
        newer_ends_wait = None  # when a read ended on one game's price list: a capture after it is read at once
        while max_polls is None or polls < max_polls:
            polls += 1
            if _gone():
                break
            conn = open_store()
            if conn is None:
                sleep(poll)
                continue
            try:
                if not switched_on(conn):
                    break
                waiting = bool(queue(conn, limit=1))
                last = newest_capture(conn)
            finally:
                conn.close()
            if not waiting:
                set_fault(None)  # nothing is left for the fault to hold up
            waited = now() >= backoff_until or (newer_ends_wait is not None and last > newer_ends_wait)
            if waiting and waited and now() - last >= quiet and files_present():
                started = now()
                worker = spawn()
                current[:] = [worker]
                _write_state(worker=worker.pid)
                stopped_by_us = False
                while worker.poll() is None:
                    sleep(WATCH_WORKER_SECONDS)
                    conn = open_store()
                    if conn is None:
                        if _gone():
                            _stop(worker)
                            stopped_by_us = True
                            break
                        continue
                    try:
                        interrupted = (quiet > 0 and newest_capture(conn) > started) or not switched_on(conn)
                    finally:
                        conn.close()
                    if interrupted:
                        _stop(worker)
                        stopped_by_us = True
                        break
                current[:] = []
                code = worker.returncode
                newer_ends_wait = started if code == EXIT_PRICE_LIST else None
                if code == EXIT_NOT_READY:
                    backoff_until = now() + NOT_READY_BACKOFF_SECONDS
                elif code != 0 and not stopped_by_us:
                    # EVERY OTHER FAILURE WAITS LONGER EACH TIME, and the next chunk is smaller, so
                    # a bad photograph ends up alone and set aside. Never tried, never paid.
                    settle_inflight(crashed=True)
                    delay = min(FAILURE_BACKOFF_CAP_SECONDS, FAILURE_BACKOFF_SECONDS * (2 ** failures))
                    failures += 1
                    backoff_until = now() + delay
                else:
                    failures = 0
                    if stopped_by_us:
                        clear_inflight()  # our stop is not a crash: retry the chunk whole
                _write_state(worker=None)
                continue
            sleep(poll)
        _write_state(worker=None, stopped=True)
        return 0
    finally:
        if current:  # stopped with a worker running: the state file must not go on naming it
            with contextlib.suppress(OSError):
                _write_state(worker=None)
        if previous is not None:
            signal.signal(signal.SIGTERM, previous)
        lock.close()


def watch_main(argv: Sequence[str]) -> int:
    """`match --sweep [--quiet SECONDS]`: the fast path in `cli/__main__.py`, before any heavy import."""
    quiet = QUIET_SECONDS
    if "--quiet" in argv:
        quiet = float(argv[list(argv).index("--quiet") + 1])
    return watch(quiet=quiet)
