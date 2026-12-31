#!/usr/bin/env python3
"""One supervisor, two children, one bookmark.

`make server` and `make dev` are two blocking terminals and a discipline nobody can keep.
The discipline is the expensive half: `docs/GATES.md` records `store/master.py:now()` moving
to milliseconds at 20:16 while box 95's 22:08 run still wrote whole-second stamps, because
the server process predated the fix — "a long-running `make server` outlives the fix that was
written for it." That file files it as a restart discipline. This file is the machinery that
replaces it, which is the move D42 already made when a rule nobody had written let main move
under three live worktrees twice in one day.

WHAT THIS IS NOT: a process manager with opinions. It starts two children, keeps them alive,
watches the Python trees the capture server imports, and restarts that child when they move.
`make server` and `make dev` still work exactly as they did — this is additive, and a session
that wants a foreground server with its own terminal should still use them.

STDLIB ONLY, and the reason is the Makefile's, not a preference: its header states that the
capture server must never NEED `make venv`, because every route it serves is stdlib. A
supervisor that imported `watchdog` to watch files would make that false by the back door. It
may import `store.files`, `store.records` and `server.ports` — all stdlib at module scope — and
may never import `capture_server`, which pulls in the whole server.

FSEvents was the other option and buys nothing here: it coalesces and delivers directory-level
events with its own latency, so the debounce below would still be needed, and an `os.walk` plus
`stat` over six trees costs under a millisecond once a second.
"""

from __future__ import annotations

import argparse
import contextlib
import ctypes
import hashlib
import json
import shutil
import os
import signal
import socket
import subprocess
import sys
import time
from collections import OrderedDict
from pathlib import Path
from typing import Iterable, List, NamedTuple, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]

# `server/ports.py` is the single derivation of both ports (D43) and `store/files.py` owns the
# lock timeout the drain grace is computed from. Importing them rather than restating either is
# the whole point: a second spelling of a port is the defect D43 exists to close, and a second
# spelling of 30 seconds would silently turn a legitimate `store_busy` into a dead socket.
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import envfile  # noqa: E402
import primary_sync  # noqa: E402
import reap_mark  # noqa: E402 — `do_up` marks its detached child directly, see that file's header
from server import ports  # noqa: E402
from store import files as store_files  # noqa: E402
from store import records  # noqa: E402

# The name the owner's own DNS answers with — `banchi.lan` on their UniFi. Documented in
# docs/specs/capture-server.md beside the allowlist variable it feeds.
LAN_NAME_ENV = "BANCHI_LAN_NAME"

# ---------------------------------------------------------------------------- state on disk

# `.serve` and deliberately not `.run`, which would sit beside `runs/` — `cli/runs.py`'s
# namespace, and a distinction nobody holds in their head at a grep. Inside the checkout so it
# is per-checkout for free and dies with a deleted worktree.
STATE_DIRNAME = ".serve"

SUPERVISOR_PID = "supervisor.pid"
SUPERVISOR_LOG = records.SUPERVISOR_LOG
CAPTURE_PID = "capture.pid"
CAPTURE_LOG = records.CAPTURE_LOG

# THE APP'S BUILD STATE, WRITTEN HERE AND READ BY `make status` (D138). One file, the shape
# `.serve/design-check.json` already uses: a verdict, a stamp, and the first line of what went
# wrong. `make status` is the only reader; nothing in the product asks, because the app cannot
# report on the build that produced it.
APP_BUILD_VERDICT = store_files.APP_BUILD_PATH[-1]

# launchd appends to StandardOutPath forever, so a Mac left on for a month grows a few hundred
# megabytes in a directory nobody looks at. The supervisor's own log is rotated at startup rather
# than on every write: the check is one `stat` and the failure it prevents is slow. The capture
# server turns its own log over while it runs (`store/records.py`).
LOG_MAX_BYTES = 5 * 1024 * 1024

# ---------------------------------------------------------------------------- timing

POLL_SECONDS = 1.0

# The fingerprint must be unchanged this long before a restart. An editor writing a file is
# several syscalls, and a formatter-on-save is a second write a beat later; restarting between
# them would restart on half a change and then again on the rest.
QUIET_SECONDS = 0.75

# DERIVED, NEVER CHOSEN. `store/files.py:LOCK_TIMEOUT_SECONDS` is 30, and a capture posted
# while `./banchi identify` holds the store lock legitimately takes that long before it
# answers `store_busy`. A shorter grace would convert a true refusal into a killed request —
# the same argument `app/src/server.ts` makes one process over for having no client timeout
# below 30s.
DRAIN_GRACE_SECONDS = store_files.LOCK_TIMEOUT_SECONDS + 10

# How long a fresh child gets to bind before we say so. Not a failure if it overruns — the
# crash path below covers a child that dies — but silence while a page will not load is worse
# than a line saying what is being waited for.
READY_SECONDS = 10.0

# A ceiling on one build, so a hung `npm ci` cannot make the supervisor stop reaping children.
# Generous against the measurement — a cold `vite build` of this app is 1.2s and an `npm ci`
# about thirty seconds — because the cost of being wrong in one direction is a spurious
# failure and in the other is a supervisor that has stopped supervising.
BUILD_TIMEOUT_SECONDS = 300.0

# THE AUTO-RESTART AND THE APP BUILD WAIT FOR AN IDLE OWNER (D176). A restart drains in-flight
# requests and then drops the open tab's screen, so it goes ahead only once the owner's last change
# (`store_files.mark_activity`) is this old. A wedged server (DEBT11) still gets its fix: a hold
# longer than the cap ends it anyway, and `restart-now` ends it at once.
IDLE_SECONDS = 300
HOLD_CAP_SECONDS = 2 * 60 * 60
SKIP_FILE = "restart-now"
WAITING_FILE = "waiting"

RESTART_BACKOFF = (1, 2, 4, 8, 15, 30)

# How long a refused sync is left before it is asked again, and only while NO SERVER RUNS. The
# reason for a refusal can go (the edit is committed, the merge is finished) with nobody telling
# this process, and then the app would stay down.
SYNC_RETRY_SECONDS = 300.0

# After this many fast failures, stop respawning and KEEP WATCHING. See `_note_exit`.
#
# FAST IS THE LOAD-BEARING WORD AND IT WAS DECLARED AND NEVER READ. `FAST_FAILURE_SECONDS`
# sat in this file from the day it was written with no reader anywhere in `scripts/`, so
# `_note_exit` counted EVERY exit alike — and this supervisor is started at login by
# `make launch-agent` and runs for days. Measured on the owner's rig 2026-09-06: two clean
# exits nineteen minutes apart had already spent 2 of the 5, and nothing but editing a
# watched Python file would ever have given them back. Five such deaths, however far apart,
# and the capture server stops coming back while the log claims it "failed to stay up".
#
# A variable nothing sets is not a fallback, and a constant nothing reads is not a
# policy.
FAST_FAILURE_LIMIT = 5
FAST_FAILURE_SECONDS = 5.0

# ---------------------------------------------------------------------------- the watch set

# Every tree the capture server imports at runtime. `envfile.py` is here because
# `identify/batch.py` imports it and identify runs inside this process; `harness/` is not,
# because nothing the server serves imports it.
WATCH_DIRS = (
    "server",
    "store",
    "pipeline",
    "cli",
    "identify",
    "geometry",
    # THE CODE-CARD TRACK, ADDED 2026-08-30 WITH D70, AND ITS ABSENCE WAS CAUGHT THE ONLY
    # WAY AN ABSENCE FROM THIS TUPLE EVER IS — by an edit that did nothing. `codes/` landed
    # as a new package, `server/codes_routes.py` imports it, and a fix to
    # `codes/products.py` was invisible to the running server while the screen kept drawing
    # the old answer and looking exactly like a client bug. A tree the capture server
    # imports and this tuple does not name is a tree whose edits silently do not take.
    "codes",
)
# `requirements.txt` restarts the child once its packages are installed (`install_python_packages`).
WATCH_FILES = ("envfile.py", "scripts/serve.py", "requirements.txt")

# ---------------------------------------------------------------- the app's own watch set

# WHAT A `vite build` READS, AND IT IS A SEPARATE SET ON PURPOSE (D138). A change here does
# not restart anything — it schedules a BUILD, and a change under `WATCH_DIRS` restarts the
# capture child and never builds. Two loops that cannot trip each other: the alternative is a
# `.tsx` save bouncing the server the owner is capturing with.
#
# `app/dist/` is deliberately absent, and it is the one exclusion that matters: the build
# WRITES there, so watching it would make every build schedule the next one forever.
APP_SOURCE_DIRS = ("app/src", "app/public")
APP_SOURCE_FILES = (
    "app/index.html",
    "app/vite.config.ts",
    "app/devPort.ts",
    "app/tsconfig.json",
    "app/package.json",
    "app/package-lock.json",
)

# Where the build lands, and the two names beside it. NEVER BUILT IN PLACE: `vite build`
# empties its output directory before it writes, so building into `dist/` would 404 every
# asset for the second it takes and race any tab mid-load. Build into `dist.next/`, then
# exchange the two names in one step (`exchange_folders`), so `dist/` is never missing. No build
# writes `dist.prev/`: it is a last bundle left set aside (`restore_previous_app`).
DIST = "app/dist"
DIST_NEXT = "app/dist.next"
DIST_PREV = "app/dist.prev"

# What `exchange_folders` passes: macOS `RENAME_SWAP` and Linux `RENAME_EXCHANGE` are both 2,
# and Linux wants `AT_FDCWD` before each path.
RENAME_EXCHANGE = 2
AT_FDCWD = -100

# The stamp a successful build leaves inside `dist/`, holding the newest source mtime it built
# from. Inside rather than beside, so the atomic swap carries it: a stamp outside `dist/` would
# survive a failed swap and claim a build that is not there.
BUILD_STAMP = ".built"

# The stamp is also the build's NAME. A build carries it in its own page, under this meta name, and the
# server sends it on every answer (`server/capture_server.py` `build_name`): an open tab that reads
# another name than its own page's offers a reload (`app/src/server.ts` `onNewerBuild`).
BUILD_META = "banchi-build"

# THIS SUPERVISOR'S OWN RECEIPT FOR WHAT IT INSTALLED: the sha256 of the `package-lock.json`
# that `npm ci` last ran against, written inside `node_modules` so it is removed with it.
#
# A DIGEST AND NOT AN MTIME, WHICH IS THE OPPOSITE OF WHAT THE BUILD STAMP DOES, and the
# asymmetry is deliberate. Git rewrites a file's mtime on checkout whether or not its bytes
# changed, so `git switch` between two branches with identical dependencies would make the
# lockfile look newer than any receipt and fire an `npm ci` every time. A spurious BUILD costs
# 1.2 seconds and is measured; a spurious INSTALL costs about thirty and would land on every
# branch switch, which is often enough to teach the operator to distrust the supervisor.
NPM_RECEIPT = "app/node_modules/.banchi-lock"

# THE MARKS OF AN OWED INSTALL, in `.serve/` and never inside what the install rewrites: `npm ci`
# deletes `node_modules` before it installs. A mark is written before the install and removed when
# one succeeds, so a failed or cut-off install stays owed.
NPM_OWED = "npm-owed"
PIP_OWED = store_files.PIP_OWED_PATH[-1]

# Every line the build child writes is prefixed, because it shares the supervisor's log with
# the restart lines and a bare `vite` banner in there reads as the supervisor talking.
BUILD_PREFIX = "[build]"

# THE FILES THIS SUPERVISOR IS ITSELF MADE OF, and a change to any of them means the running
# process is stale no matter how many times it restarts its children.
#
# THE SILENT CASE IS THE ONE THAT MATTERS. `server/ports.py` and `store/files.py` are already
# watched, so editing one restarts the CAPTURE CHILD — visibly, in the log, looking exactly
# like the fix landing. But Python caches an imported module, so the supervisor goes on using
# the code it loaded at boot: the child restarts and the parent stays wrong. That reads as
# working, which is worse than not restarting at all.
#
# `scripts/serve.py` is the loud case and the one the owner asked about: nothing watched it,
# so a `git pull` that changed this file left the old image running with no signal at all.
#
# The Makefile is deliberately NOT here. Three comments in this file mention it and nothing
# reads it — `make` re-reads it from disk on every invocation, so it cannot make a running
# process stale. That was claimed once in conversation and is wrong.
# THE FILES THIS SUPERVISOR IS MADE OF. A change to any one re-execs it (D138), so nothing
# here goes stale on a `git pull`.
#
# `scripts/primary_sync.py` JOINED THEM WITH THE SELF-SYNC and had to: it is called at all four
# adoption moments below, and a supervisor that had re-read `serve.py` but not the module it
# decides with would be running half of one version. It is stdlib plus `server.ports`, which is
# the import budget this file's header sets.
SELF_FILES = (
    "scripts/serve.py",
    "scripts/primary_sync.py",
    "envfile.py",
    "server/ports.py",
    "store/files.py",
    "store/records.py",
)
SKIP_DIRS = {"__pycache__", ".git", "node_modules", ".venv"}


class Fingerprint(dict):
    """`{path: (mtime_ns, size)}`.

    A dict rather than a digest so a restart can NAME the file that caused it. That is the only
    thing that connects a restart the operator did not ask for to the save they just made, and
    a hash cannot say it.
    """


def fingerprint(root: Path = REPO_ROOT) -> Fingerprint:
    seen = Fingerprint()
    for name in WATCH_DIRS:
        base = root / name
        if not base.is_dir():
            continue
        # followlinks=False: a worktree provisions symlinks (D47), and walking through one
        # would fingerprint another tree's files and restart this tree's server for them.
        for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for filename in filenames:
                if not filename.endswith(".py"):
                    continue
                path = Path(dirpath) / filename
                try:
                    stat = path.stat()
                except OSError:
                    # Vanished between walk and stat. Not an error: the next pass sees the
                    # truth, and a watcher that raises on a deleted file is a watcher that dies
                    # the first time someone runs `git checkout`.
                    continue
                seen[str(path)] = (stat.st_mtime_ns, stat.st_size)
    for name in set(WATCH_FILES) | set(SELF_FILES):
        path = root / name
        try:
            stat = path.stat()
        except OSError:
            continue
        seen[str(path)] = (stat.st_mtime_ns, stat.st_size)
    return seen


def app_fingerprint(root: Path = REPO_ROOT) -> Fingerprint:
    """The app's sources as `{path: (mtime_ns, size)}`, the same shape `fingerprint` uses.

    A SECOND FINGERPRINT RATHER THAN A WIDER FIRST ONE, because the two answer different
    questions and produce different actions: a Python change RESTARTS the capture child and an
    app change BUILDS. Folding them into one set would mean a `.tsx` save bouncing the server
    the owner is capturing with, which is the one thing this supervisor exists not to do.
    """
    seen = Fingerprint()
    for path in app_sources(root):
        try:
            stat = path.stat()
        except OSError:
            continue
        seen[str(path)] = (stat.st_mtime_ns, stat.st_size)
    return seen


def changed_between(old: Fingerprint, new: Fingerprint) -> list[str]:
    names = set(old) | set(new)
    return sorted(name for name in names if old.get(name) != new.get(name))


# ---------------------------------------------------------------------------- pidfiles

class Child(NamedTuple):
    label: str
    pidfile: str
    logfile: str


CAPTURE = Child("capture", CAPTURE_PID, CAPTURE_LOG)


def state_dir(root: Path = REPO_ROOT) -> Path:
    return root / STATE_DIRNAME


def _pid_path(child: Child, root: Path = REPO_ROOT) -> Path:
    return state_dir(root) / child.pidfile


def write_pidfile(child: Child, pid: int, argv: list[str], root: Path = REPO_ROOT) -> None:
    """The pid AND the argv it belongs to.

    `server/pipeline_routes.py:_live_pid` is the house pattern and it only ever READS — a
    recycled pid makes it wrongly report a run as busy, which is annoying. `down` SIGNALS, and
    `os.killpg` on a recycled pid kills an unrelated process tree on the owner's Mac. So the
    marker carries enough to prove the pid is still the process we started.
    """
    payload = {"pid": pid, "argv": argv, "started_at": time.time()}
    path = _pid_path(child, root)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def read_pidfile(child: Child, root: Path = REPO_ROOT) -> Optional[dict]:
    try:
        return json.loads(_pid_path(child, root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def clear_pidfile(child: Child, root: Path = REPO_ROOT) -> None:
    with contextlib.suppress(OSError):
        _pid_path(child, root).unlink()


_command_of = store_files.command_line


def _needle(argv: List[str]) -> str:
    """The one argument that says WHICH TREE this child belongs to.

    THE LAST ABSOLUTE PATH, NOT THE LAST ARGUMENT, AND VITE IS WHY. This was `argv[-1]` until
    2026-09-06, which is right for the two children whose last argument IS the path — the
    supervisor's `/abs/scripts/serve.py` and capture's `/abs/server/capture_server.py` — and
    degenerate for the third. Vite's argv is

        ["npm", "--prefix", "/abs/app", "run", "dev"]

    so the needle was `"dev"`, a substring of essentially every `npm run dev` on the machine,
    in any tree. That is exactly the basename check `live_pid` spends a paragraph forbidding,
    and `_sweep_orphans` signals a process group on the strength of it: a recycled pid landing
    on any Vite anywhere would have been swept as ours. Found by reading, not by an incident —
    there is live material for it, an `npm run dev --prefix app` the Browser pane starts from
    `.claude/launch.json` in a tree that has no `.serve/` pidfiles at all.

    Searching from the END keeps the two that were already right: the interpreter is absolute
    too, and it is the argument a path check would otherwise find first.
    """
    for item in reversed(argv):
        if item.startswith("/"):
            return item
    return argv[-1] if len(argv) > 1 else argv[0]


def live_pid(child: Child, root: Path = REPO_ROOT) -> Optional[int]:
    """The pid if it is alive AND is still the process we recorded, else None.

    Two gates, and the second is the one that matters. `os.kill(pid, 0)` proves something is
    running; it does not prove it is ours. A Mac that slept through a run leaves a pid that
    belongs to nobody — and, eventually, to somebody else.
    """
    record = read_pidfile(child, root)
    if not record:
        return None
    pid = record.get("pid")
    if not isinstance(pid, int):
        return None
    try:
        os.kill(pid, 0)
    except OSError:
        return None
    argv = record.get("argv") or []
    if argv:
        command = _command_of(pid)
        if not command:
            # `ps` said nothing about a pid `os.kill(pid, 0)` accepted. Refuse rather than
            # assume: the caller may be about to signal a process group.
            return None
        # THE FULL PATH, NEVER THE BASENAME, AND THIS REPO IS THE REASON. Every checkout runs
        # a file called `capture_server.py` and an `npm run dev` under a directory called
        # `app`, so a basename check answers "yes, that's ours" for ANOTHER TREE'S SERVER —
        # and `_sweep_orphans` signals a process group on the strength of it. A recycled pid
        # would then take down the main checkout's real server from a worktree, which is D43's
        # cross-tree failure with a kill instead of a write.
        #
        # `ps -o command=` prints the full argv, so the absolute path really is there to match.
        # A worktree's path contains the main tree's as a prefix, so the match has to be on the
        # distinguishing argument rather than on the root.
        needle = _needle(argv)
        if needle not in command:
            return None
    return pid


def supervisor_pid(root: Path = REPO_ROOT) -> Optional[int]:
    return live_pid(Child("supervisor", SUPERVISOR_PID, SUPERVISOR_LOG), root)


# ---------------------------------------------------------------------------- logging

def _rotate(path: Path) -> None:
    try:
        if path.exists() and path.stat().st_size > LOG_MAX_BYTES:
            path.replace(path.with_suffix(path.suffix + ".1"))
    except OSError:
        pass


def log(message: str) -> None:
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    records.write_line(records.stream_writer(sys.stdout), records.clean(f"[{stamp}] {message}"))


# ---------------------------------------------------------------------------- spawning

def python_executable(root: Path = REPO_ROOT) -> str:
    """The Makefile's own rule, resolved AT SPAWN rather than baked.

    That timing is what lets the LaunchAgent name the system `python3` for the supervisor while
    `POST /pipeline/crop-preview` still gets Pillow out of the venv — and it means a rebuilt
    venv is picked up on the next restart with no plist to regenerate.
    """
    candidate = root / ".venv" / "bin" / "python"
    return str(candidate) if os.access(candidate, os.X_OK) else "python3"


def _origins_env_name(root: Path = REPO_ROOT) -> str:
    """`ORIGINS_ENV` lifted out of the capture server WITHOUT importing it.

    Two rules meet here. This file may not import `capture_server` — the supervisor would then
    hold a copy of the code it supervises, and would itself need restarting to pick up a change
    it exists to apply to something else. And a second hand-written spelling of an environment
    variable is the drift `docs/decisions/` D16 is about: the two would agree until the day
    one moved, and the symptom would be writes silently 403ing from the LAN.

    So it is read with `ast`, which is this repo's own answer to exactly this — the docs audit
    parses rather than imports for the same reason, and runs no project code doing it. The
    literal below is a fallback for an unreadable tree, not a second source of truth: if the
    parse fails the name is still right today, and the failure it protects against is the file
    being absent rather than the constant being renamed.
    """
    import ast

    try:
        tree = ast.parse((root / "server" / "capture_server.py").read_text(encoding="utf-8"))
    except (OSError, SyntaxError):
        return "BANCHI_ALLOWED_ORIGINS"
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if (
                    isinstance(target, ast.Name)
                    and target.id == "ORIGINS_ENV"
                    and isinstance(node.value, ast.Constant)
                    and isinstance(node.value.value, str)
                ):
                    return node.value.value
    return "BANCHI_ALLOWED_ORIGINS"


ORIGINS_ENV = _origins_env_name()


def lan_hostnames() -> list[str]:
    """The names this Mac answers to on the network, for the origin allowlist.

    Bonjour publishes `<LocalHostName>.local`, and the owner's UniFi maps a chosen name at a
    reserved address. Both are collected because they are different paths to the same machine
    and either may be the one in the address bar.
    """
    names: list[str] = []
    try:
        out = subprocess.run(
            ["scutil", "--get", "LocalHostName"],
            capture_output=True, text=True, timeout=5,
        )
        local = out.stdout.strip()
        if local:
            names.append(f"{local}.local")
    except (OSError, subprocess.SubprocessError):
        pass
    # THE OWNER'S CHOSEN NAME, FROM `.env` RATHER THAN A SHELL PROFILE. D47's amendment
    # settled that: an export in `~/.zshenv` fixes an interactive shell and does nothing for a
    # process launchd starts, which reads no profile at all — and `.env` is what every reader
    # of this repo already consults regardless of shell. `envfile.get` still lets a real
    # environment variable win.
    extra = envfile.get(LAN_NAME_ENV) or os.environ.get(LAN_NAME_ENV, "")
    for name in extra.replace(",", " ").split():
        if name:
            names.append(name)
    return names


def _child_env(root: Path = REPO_ROOT) -> dict:
    """The capture server's environment, with the LAN origins added.

    THE ALLOWLIST IS SET HERE RATHER THAN EDITED IN THE SERVER, and that is the whole of the
    LAN change on this side. `BANCHI_ALLOWED_ORIGINS` already exists, is already documented,
    is read fresh on every request, and EXTENDS the two defaults rather than replacing them —
    so a name added here can never turn the gate off. `*` is not a wildcard in that reader; it
    is compared as an exact string and therefore refuses everything, which T7 asserts.
    Composing the value is all this needs to do.
    """
    env = dict(os.environ)
    dev = ports.dev_port(root)
    names = lan_hostnames()
    if not names:
        return env
    # BOTH PORTS PER NAME, SINCE D138. The app is served from the CAPTURE port now, so the
    # phone at `http://banchi.lan:8000` is same-origin with the server it writes to and its
    # Origin is that, not the dev port. Naming only the dev port here is what made the owner's
    # first real write 403 on localhost; the LAN path had the identical hole one step further
    # out, where `make lan-check` presses a write precisely because looking at a screen cannot
    # tell you. The dev port stays: `make dev` still runs on it, against this server.
    capture = ports.capture_port(root)
    origins = [f"http://{name}:{port}" for name in names for port in (capture, dev)]
    # EXTEND whatever the operator already set rather than replacing it — the same rule the
    # variable itself follows one process over. Somebody who exported their own origin for a
    # reason should not lose it by starting the server a different way.
    existing = env.get(ORIGINS_ENV, "").strip()
    if existing:
        origins = [existing] + origins
    env[ORIGINS_ENV] = " ".join(origins)
    return env


def spawn_capture(root: Path = REPO_ROOT) -> Optional[subprocess.Popen]:
    argv = [python_executable(root), str(root / "server" / "capture_server.py")]
    logfile = state_dir(root) / CAPTURE_LOG
    logfile.parent.mkdir(parents=True, exist_ok=True)
    # NOT ROTATED HERE: the server turns this log over itself, five kept, while it runs.
    handle = records.open_append(logfile, text=True)  # outlives this function as the detached child's stdout
    try:
        # start_new_session so the child leads its own process group. Not a detail: `killpg` is
        # the only way to take down a tree, and without it a `kill` reaches the parent alone.
        child = subprocess.Popen(
            argv, cwd=str(root), env=_child_env(root),
            stdin=subprocess.DEVNULL, stdout=handle, stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    except OSError as exc:
        log(f"could not start the capture server: {exc}")
        return None
    write_pidfile(CAPTURE, child.pid, argv, root)
    return child


# ---------------------------------------------------------------------------- the build

def app_sources(root: Path = REPO_ROOT) -> list[Path]:
    """Every file a `vite build` reads. Walked, not globbed, so a new screen is covered."""
    found: list[Path] = []
    for name in APP_SOURCE_DIRS:
        base = root / name
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            found.extend(Path(dirpath) / f for f in filenames)
    found.extend(root / name for name in APP_SOURCE_FILES)
    return [path for path in found if path.exists()]


def newest_source(root: Path = REPO_ROOT) -> int:
    """The newest mtime across the app's sources, in nanoseconds. 0 if there are none."""
    newest = 0
    for path in app_sources(root):
        try:
            newest = max(newest, path.stat().st_mtime_ns)
        except OSError:
            # Vanished between the walk and the stat, which `fingerprint` also tolerates and
            # for the same reason: the next pass sees the truth.
            continue
    return newest


def built_stamp(root: Path = REPO_ROOT) -> Optional[int]:
    """What the last successful build recorded, or None if there has not been one."""
    try:
        return int((root / DIST / BUILD_STAMP).read_text("utf-8").strip())
    except (OSError, ValueError):
        return None


def app_built(root: Path = REPO_ROOT) -> bool:
    return (root / DIST / "index.html").is_file()


def app_stale(root: Path = REPO_ROOT) -> bool:
    """Is the bundle behind its source?

    ONE COMPARISON AND NOT A FINGERPRINT DIFF, which is the difference between this and
    `_check_files`. That watcher has to NAME the file that caused a restart, because a restart
    nobody asked for is otherwise unexplainable. A build needs no such story: either the bundle
    is current or it is not, and an mtime against a stamp answers that after a fresh clone, a
    `git pull`, a branch switch and a checkout of an older commit — all four of which move
    mtimes without the supervisor having been running to see them.
    """
    stamp = built_stamp(root)
    if stamp is None or not app_built(root):
        return True
    return newest_source(root) > stamp


def lock_digest(root: Path = REPO_ROOT) -> str:
    try:
        return hashlib.sha256((root / "app" / "package-lock.json").read_bytes()).hexdigest()
    except OSError:
        return ""


def npm_install_owed(root: Path = REPO_ROOT) -> bool:
    """Do the installed packages match the lockfile? The owner's ruling, 2026-09-11.

    A merged PR that bumps a dependency is otherwise a build failure with a fix the operator
    has to know, so the supervisor runs `npm ci` itself and a pull becomes fully
    self-applying. See `NPM_RECEIPT` for why this compares bytes where `app_stale` compares
    mtimes — a spurious install is twenty-five times more expensive than a spurious build, and
    a branch switch would fire one on every hop.

    A `node_modules` WITH NO RECEIPT IS LEFT ALONE. It is what `make worktree-setup` and a
    hand-run `npm install` produce, both of which are current by construction; adopting it —
    writing the receipt on the next successful build — is what makes the first install after
    this lands silent rather than a thirty-second surprise.
    """
    if not (root / "app" / "package-lock.json").is_file():
        return False
    if (state_dir(root) / NPM_OWED).is_file() or not (root / "app" / "node_modules").is_dir():
        return True
    try:
        return (root / NPM_RECEIPT).read_text("utf-8").strip() != lock_digest(root)
    except OSError:
        return False


def mark_install_owed(name: str, root: Path = REPO_ROOT, said: str = "") -> None:
    """Write the mark of an owed install. `said` is empty while it runs, else why it failed."""
    path = state_dir(root) / name
    with contextlib.suppress(OSError):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(said, "utf-8")


def clear_install_owed(name: str, root: Path = REPO_ROOT) -> None:
    with contextlib.suppress(OSError):
        (state_dir(root) / name).unlink()


def pip_install_owed(root: Path = REPO_ROOT) -> bool:
    """Is `.venv` behind `requirements.txt`? The Makefile's `VENV_GUARD` rule (`.venv/.deps-stamp`),
    plus the mark of an install that did not finish. A tree with no `.venv` of its own is left
    alone: a linked one would install into another checkout."""
    venv = root / ".venv"
    requirements = root / "requirements.txt"
    if venv.is_symlink() or not (venv / "bin" / "python").is_file() or not requirements.is_file():
        return False
    if (state_dir(root) / PIP_OWED).is_file():
        return True
    try:
        return requirements.stat().st_mtime_ns > (venv / ".deps-stamp").stat().st_mtime_ns
    except OSError:
        return True


def install_python_packages(root: Path = REPO_ROOT) -> None:
    """Install a moved `requirements.txt` into `.venv`, as `make venv` does, before a server starts.

    A FAILURE NEVER STOPS A START: the server runs on the packages it has, the mark keeps the
    install owed, and `GET /status` says it failed.
    """
    if not pip_install_owed(root):
        return
    log(f"{BUILD_PREFIX} requirements.txt moved — pip install")
    mark_install_owed(PIP_OWED, root)
    # The session-start step's digest of the last install is now stale; it records a new one with no install.
    with contextlib.suppress(OSError):
        (root / ".venv" / ".requirements-digest").unlink()
    started = time.time()
    code, first = _run_build_step(
        [str(root / ".venv" / "bin" / "python"), "-m", "pip", "install", "--quiet",
         "-r", str(root / "requirements.txt")],
        root, "pip install", cwd=root,
    )
    if code != 0:
        log(f"{BUILD_PREFIX} pip install failed ({code}) — the server starts on the packages it has")
        mark_install_owed(PIP_OWED, root, f"failed: {first or code}\n")
        return
    stamp = root / ".venv" / ".deps-stamp"
    with contextlib.suppress(OSError):
        stamp.touch()
        # The time the install BEGAN: a requirements file that moved while pip ran stays owed.
        os.utime(stamp, (started, started))
    clear_install_owed(PIP_OWED, root)


def write_build_verdict(verdict: str, detail: str = "", root: Path = REPO_ROOT) -> None:
    """What `make status` reads. Written on every outcome, including the ones that are fine."""
    path = state_dir(root) / APP_BUILD_VERDICT
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"verdict": verdict, "at": time.time(), "detail": detail}
    with contextlib.suppress(OSError):
        path.write_text(json.dumps(payload) + "\n", "utf-8")


def mark_busy(what: str, root: Path = REPO_ROOT) -> None:
    """Say what the supervisor is doing, for the capture server's slow-request line.

    `server/capture_server.py:SUPERVISOR_BUSY_FILE` reads this file. A stall while the app builds
    or a branch syncs then names that cause. `clear_busy` removes it; a crash's leftover expires.
    """
    path = state_dir(root) / "busy"
    with contextlib.suppress(OSError):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(what + "\n", "utf-8")


def clear_busy(root: Path = REPO_ROOT) -> None:
    with contextlib.suppress(OSError):
        (state_dir(root) / "busy").unlink()


def read_waiting_since(root: Path = REPO_ROOT) -> Optional[float]:
    try:
        return float((state_dir(root) / WAITING_FILE).read_text("utf-8"))
    except (OSError, ValueError):
        return None


def activity_age(root: Path = REPO_ROOT) -> Optional[float]:
    """Seconds since the owner's last change, or None when no change is on record."""
    try:
        return max(0.0, time.time() - store_files.activity_path(root).stat().st_mtime)
    except OSError:
        return None


def read_build_verdict(root: Path = REPO_ROOT) -> dict:
    try:
        loaded = json.loads((state_dir(root) / APP_BUILD_VERDICT).read_text("utf-8"))
        return loaded if isinstance(loaded, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _run_build_step(argv: list[str], root: Path, label: str,
                    cwd: Optional[Path] = None) -> tuple[int, str]:
    """One child, its output into the supervisor's log under `BUILD_PREFIX`.

    CAPTURED RATHER THAN INHERITED, because the verdict has to carry the first line of what
    went wrong and a child writing straight into the log leaves nothing to quote. The whole
    output still reaches the log; only the ORDER changes, which is the price of being able to
    say on `make status` what the failure was.
    """
    try:
        finished = subprocess.run(  # noqa: S603
            argv, cwd=str(cwd or root / "app"), env=_child_env(root),
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, timeout=BUILD_TIMEOUT_SECONDS,
        )
    except FileNotFoundError:
        # THE ONE FAILURE THAT IS NOT THE CODE'S FAULT, and D138's plist section already names
        # it: launchd hands an agent a minimal PATH and `npm` is routinely not on it.
        log(f"{BUILD_PREFIX} {argv[0]}: not found — is node on PATH?")
        log(f"{BUILD_PREFIX}   under launchd it often is not; see `make launch-agent`.")
        return (127, f"{argv[0]}: not found on PATH")
    except subprocess.TimeoutExpired:
        log(f"{BUILD_PREFIX} {label} timed out after {BUILD_TIMEOUT_SECONDS:.0f}s")
        return (124, f"{label} timed out")
    for line in (finished.stdout or "").splitlines():
        if line.strip():
            log(f"{BUILD_PREFIX} {line.rstrip()}")
    first = ""
    if finished.returncode != 0:
        for line in (finished.stdout or "").splitlines():
            if line.strip():
                first = line.strip()
                break
    return (finished.returncode, first)


def name_page(page: Path, stamp: int) -> None:
    """Write the build's name into the built page. A page with no `</head>` is left as it is.

    The new bytes are written beside the page and renamed over it, so a write that fails part way, as
    on a full disk, leaves the old page whole.
    """
    tag = f'<meta name="{BUILD_META}" content="{stamp}">'.encode()
    beside = page.with_name(f"{page.name}.new")
    try:
        beside.write_bytes(page.read_bytes().replace(b"</head>", tag + b"</head>", 1))
        os.replace(beside, page)
    finally:
        beside.unlink(missing_ok=True)


def exchange_folders(one: Path, other: Path) -> None:
    """Give each of two folders the other's name in one step, so neither name is ever missing.

    macOS `renamex_np`, Linux `renameat2`. Raises OSError, and moves nothing, where the file
    system cannot do it.
    """
    libc = ctypes.CDLL(None, use_errno=True)
    first, second = os.fsencode(one), os.fsencode(other)
    if sys.platform == "darwin":
        failed = libc.renamex_np(first, second, RENAME_EXCHANGE)
    else:
        failed = libc.renameat2(AT_FDCWD, first, AT_FDCWD, second, RENAME_EXCHANGE)
    if failed:
        number = ctypes.get_errno()
        raise OSError(number, os.strerror(number), str(one), None, str(other))


def restore_previous_app(root: Path = REPO_ROOT) -> None:
    """Put `app/dist.prev/` back as `app/dist/` where there is no `app/dist/`.

    A supervisor killed between moving the old bundle aside and moving the new one in leaves
    that tree, and `dist.prev/` is then the only bundle that worked.
    """
    dist, prev = root / DIST, root / DIST_PREV
    if dist.exists() or not (prev / "index.html").is_file():
        return
    try:
        os.replace(prev, dist)
    except OSError as exc:
        log(f"{BUILD_PREFIX} could not put the last bundle back: {exc}")


def build_app(root: Path = REPO_ROOT) -> bool:
    """Compile the app into `dist/`, atomically. True if `dist/` now holds a current build.

    THE SWAP IS ONE STEP AND THAT IS THE WHOLE DESIGN. `vite build` empties its output
    directory before writing, so building into `dist/` directly would 404 every asset for the
    second the build takes — against a live rig, mid-capture. Building into `dist.next/` and
    then exchanging the two names (`exchange_folders`) means every request finds a whole bundle
    at `dist/`, the old one or the new one, and a swap that fails leaves the old one there. Not
    a `dist` that is a link: `server/capture_server.py` `do_app_file` resolves the file and
    the folder separately, and a link moved between the two would read as outside the app.

    A FAILED BUILD CHANGES NOTHING. `dist.next/` is removed and `dist/` is not touched, so the
    last bundle that compiled goes on serving — which is `_restart_for`'s parse pre-check
    applied to the other language, for its reason: auto-build guarantees this sees half-written
    code, and taking the app down for it would be worse than serving yesterday's.
    """
    # Before anything that can return early: a failed install must still leave an app.
    restore_previous_app(root)
    if npm_install_owed(root):
        log(f"{BUILD_PREFIX} package-lock.json moved — npm ci")
        mark_install_owed(NPM_OWED, root)
        code, first = _run_build_step(["npm", "ci"], root, "npm ci")
        if code != 0:
            log(f"{BUILD_PREFIX} npm ci failed ({code}) — the app was NOT rebuilt")
            write_build_verdict("install-failed", first or f"npm ci exited {code}", root)
            return app_built(root)
        clear_install_owed(NPM_OWED, root)
    elif not (root / "app" / "node_modules").is_dir():
        # Deliberately not an install. The Makefile's NPM_GUARD argument stands and predates
        # this: an implicit 80 MB fetch inside a command that says "serve" is a surprise. What
        # changed is only the case ABOVE — a lockfile that moved under an install that already
        # exists, which is a pull applying itself rather than a first install.
        log(f"{BUILD_PREFIX} app/node_modules is missing — not building.")
        log(f"{BUILD_PREFIX}   fix: npm --prefix app install")
        write_build_verdict("no-modules", "app/node_modules is missing", root)
        return app_built(root)

    stamp = newest_source(root)
    nxt, prev = root / DIST_NEXT, root / DIST_PREV
    # A previous build that was killed. Removed before rather than after, so a supervisor that
    # was SIGKILLed does not leave a directory that poisons every later build with `--outDir`
    # refusing a non-empty target. `dist.prev/` goes only while there is an app without it.
    shutil.rmtree(nxt, ignore_errors=True)
    if app_built(root):
        shutil.rmtree(prev, ignore_errors=True)

    started = time.monotonic()
    code, first = _run_build_step(
        ["npx", "vite", "build", "--outDir", "dist.next", "--emptyOutDir"], root, "vite build"
    )
    if code != 0 or not (nxt / "index.html").is_file():
        shutil.rmtree(nxt, ignore_errors=True)
        log(f"{BUILD_PREFIX} FAILED ({code}) — serving the last bundle that compiled")
        write_build_verdict("fail", first or f"vite build exited {code}", root)
        return app_built(root)

    with contextlib.suppress(OSError):
        name_page(nxt / "index.html", stamp)
    with contextlib.suppress(OSError):
        (nxt / BUILD_STAMP).write_text(f"{stamp}\n", "utf-8")
    try:
        if (root / DIST).exists():
            exchange_folders(nxt, root / DIST)
        else:
            os.replace(nxt, root / DIST)
    except OSError as exc:
        log(f"{BUILD_PREFIX} could not swap the build in: {exc}")
        write_build_verdict("fail", f"swap failed: {exc}", root)
        return app_built(root)
    finally:
        # The old bundle after an exchange, the refused new one after a failure.
        shutil.rmtree(nxt, ignore_errors=True)
    # THE RECEIPT IS WRITTEN ON A SUCCESSFUL BUILD AND NOT AFTER THE INSTALL, because a build
    # that compiled is the only proof the installed tree actually works. It also adopts an
    # existing `node_modules` that predates this file, which is what keeps the first run after
    # this lands from spending thirty seconds re-installing a current tree.
    with contextlib.suppress(OSError):
        (root / NPM_RECEIPT).write_text(lock_digest(root) + "\n", "utf-8")
    log(f"{BUILD_PREFIX} app built in {time.monotonic() - started:.1f}s")
    write_build_verdict("pass", "", root)
    return True


def stop_child(child: subprocess.Popen, grace: float, label: str) -> bool:
    """SIGTERM the group, wait, SIGKILL. True if it went down gracefully.

    `npm run dev` is npm wrapping node, so signalling the child alone orphans a node process
    still holding the dev port — where `strictPort: true` turns that into a failed start rather
    than a silent move to 5174. The group is the unit.
    """
    try:
        pgid = os.getpgid(child.pid)
    except OSError:
        return True
    try:
        os.killpg(pgid, signal.SIGTERM)
    except OSError:
        return True
    deadline = time.monotonic() + grace
    while time.monotonic() < deadline:
        if child.poll() is not None:
            return True
        time.sleep(0.05)
    log(f"{label} did not stop within {grace:.0f}s — killing it.")
    log("  a request in flight was cut. If the store looks wrong, check history.jsonl.")
    with contextlib.suppress(OSError):
        os.killpg(pgid, signal.SIGKILL)
    with contextlib.suppress(subprocess.TimeoutExpired):
        child.wait(timeout=5)
    return False


def port_answering(port: int, timeout: float = 0.25) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout):
            return True
    except OSError:
        return False


def port_holder(port: int) -> Optional[Tuple[int, str]]:
    """The pid and command line of whatever is listening, or None.

    Asked only when something has ALREADY gone wrong, so the cost of shelling out to `lsof`
    is paid once on a path that is about to print a paragraph anyway. It exists because
    "port is busy" is not an actionable sentence: the operator needs to know whether the
    holder is their own supervisor, a stray foreground server, or another checkout — and
    those three have three different remedies.
    """
    try:
        out = subprocess.run(
            ["lsof", "-nP", "-tiTCP:%d" % port, "-sTCP:LISTEN"],
            capture_output=True, text=True, timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    first = out.stdout.split()
    if not first:
        return None
    try:
        pid = int(first[0])
    except ValueError:
        return None
    return pid, _command_of(pid)


def port_listeners(port: int) -> Optional[List[Tuple[int, str, str]]]:
    """Every LISTEN socket on this port, both families: `(pid, family, command)`.

    `None` is "not known" — `lsof` missing or erroring, the same fail-open `port_holder`
    above already uses — and is never confused with an empty list, which means `lsof` ran
    cleanly and nothing is listening. Same tool, same shell-out shape as `port_holder`,
    minus its `-t` (terse, pid-only) so this can also read the `TYPE` (`IPv4`/`IPv6`) and
    `COMMAND` columns `port_holder` throws away — the two things needed to say WHICH pid
    holds WHICH family, for `port_split` below.
    """
    try:
        out = subprocess.run(
            ["lsof", "-nP", "-iTCP:%d" % port, "-sTCP:LISTEN"],
            capture_output=True, text=True, timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    rows: List[Tuple[int, str, str]] = []
    for line in out.stdout.splitlines()[1:]:  # header: COMMAND PID USER FD TYPE ...
        fields = line.split()
        if len(fields) < 5:
            continue
        try:
            pid = int(fields[1])
        except ValueError:
            continue
        rows.append((pid, fields[4], _command_of(pid)))
    return rows


def port_split(port: int) -> Tuple[str, List[str]]:
    """Is `localhost` and `127.0.0.1` at risk of reaching two different processes here.

    `("unknown", [])` | `("ok", [])` | `("split", <lines>)`. THE 2026-09-23 INCIDENT: a
    stray IPv4-only and a stray IPv6-only listener can BOTH bind one port (measured), so
    macOS resolving `localhost` to `::1` first sends every request to whichever one holds
    the IPv6 half while `127.0.0.1` keeps reaching the other. Grouped by PID, not by
    family: Task 1's own dual-stack bind is ONE process answering both families over ONE
    socket, which `lsof` reports as two rows sharing a pid, and that is not a split.

    ONLY EVER WARNS (D127). Nothing here kills, signals, or restarts anything — it reads
    `lsof`'s answer and says what it found. `"unknown"` (missing/erroring `lsof`) is never
    reported as `"ok"`: a probe that fails silently into "clear" is a worse signal than no
    probe.
    """
    listeners = port_listeners(port)
    if listeners is None:
        return "unknown", []
    pids: "OrderedDict[int, List[str]]" = OrderedDict()
    commands: dict = {}
    for pid, family, command in listeners:
        families = pids.setdefault(pid, [])
        if family not in families:
            families.append(family)
        commands[pid] = command
    if len(pids) <= 1:
        return "ok", []
    lines = [
        f":{port} is SPLIT across {len(pids)} processes — `localhost` may reach a "
        "different one than `127.0.0.1` does:"
    ]
    for pid, families in pids.items():
        lines.append(f"  pid {pid} ({'/'.join(families)}) {short_command(commands[pid])}")
    return "split", lines


def short_command(command: str, width: int = 108) -> str:
    """The TAIL of a command line, not the head.

    `ps` prints the interpreter first, and on this machine that is a 96-character path into
    CommandLineTools before the script name is even reached — so a head-truncated line
    identified the process as "Python" and nothing else, on the one screen whose entire job is
    telling you WHICH process to go and kill. The distinguishing part of every command this
    supervisor deals with is at the end.
    """
    command = command.strip()
    if len(command) <= width:
        return command
    return "…" + command[-(width - 1):]


def wait_for_port(port: int, timeout: float,
                  child: Optional[subprocess.Popen] = None) -> float:
    """Wait for the port to answer — and, given a child, that OUR child is what answers.

    THE CHILD ARGUMENT IS THE WHOLE POINT, AND ITS ABSENCE WAS A REAL DEFECT. This probed the
    socket alone, so a port held by somebody else satisfied it: a stray `make server` on :8000
    answered, `make up` reported "banchi is up", and the capture child it had just spawned
    was in a retry loop that would never succeed. Observed on the owner's machine — the app
    served fine off the squatter and silently stopped reloading on edit, which is the exact
    failure the supervisor exists to prevent.

    A liveness probe another process can satisfy is not a liveness probe. So with a child, an
    answering port counts only when the child is one of its listeners: another server on the
    port answers while ours is still importing.
    """
    started = time.monotonic()
    deadline = started + timeout
    while time.monotonic() < deadline:
        if child is not None and child.poll() is not None:
            # Our child is gone. Anything answering now belongs to someone else, and reporting
            # success on it is how the half-started stack got called started.
            return -1.0
        if port_answering(port):
            if child is None or _holds_port(port, child.pid):
                return time.monotonic() - started
            time.sleep(0.25)
        time.sleep(0.1)
    return -1.0


def _holds_port(port: int, pid: int) -> bool:
    """Is `pid` one of the listeners on `port`? Unknown (no `lsof`, or it names nobody) counts as
    yes: a probe that cannot be made must not keep a good server from reading as ready."""
    listeners = port_listeners(port)
    return not listeners or any(row[0] == pid for row in listeners)


# ---------------------------------------------------------------------------- report

def report(root: Path = REPO_ROOT) -> dict:
    """Read-only. `scripts/status.py` calls this and nothing else.

    Opens no file for writing, signals nothing, starts nothing. `make status` is the one
    surface whose whole job is saying what state you are actually in, and a status command
    with a side effect is a status command nobody can trust.
    """
    capture_port = ports.capture_port(root)
    dev_port = ports.dev_port(root)
    sup = supervisor_pid(root)
    capture = live_pid(CAPTURE, root)
    verdict = read_build_verdict(root)
    split_status, split_lines = port_split(capture_port)
    return {
        "supervisor": sup,
        "capture_pid": capture,
        "capture_port": capture_port,
        "capture_answering": port_answering(capture_port),
        # `"split"` — more than one process is listening on this port, over the two
        # families, and `localhost` may reach a different one than `127.0.0.1` does (the
        # 2026-09-23 incident). `"unknown"` when `lsof` could not be asked — never folded
        # into `"ok"`, which is reserved for an actual clean read.
        "capture_port_split": split_status,
        "capture_port_split_lines": split_lines,
        # THE APP IS THIS PROCESS NOW, so what there is to report is the BUILD rather than a
        # second pid and a second port (D138). `dev_port` stays because `make dev` still uses
        # it and `make status` still has to say which port that would be.
        "app_built": app_built(root),
        "app_stale": app_stale(root),
        "app_build_verdict": verdict.get("verdict"),
        "app_build_at": verdict.get("at"),
        "app_build_detail": verdict.get("detail"),
        "dev_port": dev_port,
        "dev_answering": port_answering(dev_port),
        "worktree": ports.is_linked_worktree(root),
        # The branch this PRIMARY checkout stands on when serving is refused, else None
        # (D158). `scripts/status.py:serving_branch()` already names the branch;
        # this is the second half of that line — whether the refusal is in force — and it is
        # read from the same function the supervisor decides on rather than re-derived.
        "off_main": off_main(root),
        "state_dir": str(state_dir(root)),
        # The held restart (D176): when the supervisor began waiting for an idle owner, and how
        # old the owner's last change is. None when nothing waits.
        "restart_waiting_since": read_waiting_since(root) if sup else None,
        "last_change_age": activity_age(root),
        # PRESENCE, LABELLED AS SUCH — not "running under launchd". `launchctl print` is slow
        # and its output is not stable enough to parse in a status tool, and a status line that
        # guesses is worse than one that says less.
        "agent_installed": agent_installed(root),
        "agent_label": ports.agent_label(root),
        "lan_names": lan_hostnames(),
    }


def urls(root: Path = REPO_ROOT) -> tuple[str, str]:
    return (
        f"http://localhost:{ports.dev_port(root)}",
        f"http://localhost:{ports.capture_port(root)}",
    )


def print_where(root: Path = REPO_ROOT) -> None:
    """ONE LINK, because there is one server (D138). The app and the API are the same origin
    now, which is also what makes the bundle's own composition trivially right: it bakes the
    capture port and resolves the host from the address bar (D138)."""
    _, capture_url = urls(root)
    print("banchi is up.")
    print(f"  banchi    {capture_url}     <- bookmark this")
    for name in lan_hostnames():
        print(f"            http://{name}:{ports.capture_port(root)}")
    if not app_built(root):
        print(f"  app       NOT BUILT — the API is up; see {STATE_DIRNAME}/{SUPERVISOR_LOG}")
    elif app_stale(root):
        print("  app       rebuilding; the previous bundle is being served meanwhile")
    print(f"  logs      {STATE_DIRNAME}/{SUPERVISOR_LOG} · {STATE_DIRNAME}/{CAPTURE_LOG}")
    print("  stop      make down")
    if not ports.is_primary_checkout(root):
        # The same sentence `serve()` prints, for the same reason: a worktree's server over a
        # worktree's empty store looks exactly like the real one until a capture lands
        # somewhere that gets deleted with the branch. Gated on "not the primary checkout",
        # so a copy with no `.git` says so too (D261).
        print(f"  WORKTREE  {root.name} — this is NOT the main checkout's store")
        print(f"            main tree serves :{ports.CAPTURE_BASE_PORT}")


# ---------------------------------------- the primary checkout serves main
# D158

SERVE_MAIN_ENV = "BANCHI_SERVE_MAIN"


def off_main(root: Path = REPO_ROOT) -> Optional[str]:
    """The branch this PRIMARY checkout stands on, when that is not `main`. `None` otherwise.

    THE HARM IS NOT THE BRANCH, IT IS THE SERVER. D138 keeps one supervisor alive at login out
    of the primary checkout over the owner's real `inventory/store.sqlite`, and since D138 that
    process serves the built app as well — so the branch this ONE directory stands on decides
    which code photographs real cards into a real store. D158 put three readers on that fact
    and made every one of them a WARNING, on the ground that git has no `pre-checkout` hook.
    That ceiling was right about git and wrong about where the guard goes: the checkout is not
    the thing to refuse, the SERVING is, and this is the function that refuses it.

    A LINKED WORKTREE IS NOT THE SUBJECT and must never be caught by this — it has its own
    store and its own ports to be wrong on its own, which is what D43 bought. The test is
    `server/ports.py:is_linked_worktree`, CALLED rather than respelled: D158 is emphatic that
    the primary/linked question has exactly one answer in this repo, and a fourth spelling of
    it here would be a fourth place for it to be written backwards.

    IT READS `.git/HEAD` RATHER THAN SHELLING OUT, and that is this file's standing rule rather
    than a micro-optimisation: the module docstring commits to stdlib only and to not paying
    for a subprocess once a second, and `.git/HEAD` is plumbing — either `ref: refs/heads/<name>`
    or a raw object id, stable across every git this repo has run on.

    IT FAILS OPEN ON EVERYTHING IT CANNOT READ, for `scripts/githooks/reference-transaction`'s
    stated reason one register over: this answer stops a server from starting, so a bug in it
    must cost a warning that never fires rather than a rig that will not come up. No `.git` at
    all — a container copy, the throwaway tree `scripts/serve-selftest.py` builds — has no
    branch to be wrong about and reads as `None`.

    AND IT IS GATED ON `main` BEING A REAL LOCAL BRANCH, the same gate `scripts/primary_sync.py` uses, so
    a checkout of another repository that happens to run this file is not in violation for
    calling its trunk something else. It is also what keeps this quiet on CI, where the checkout
    is a primary one standing on a detached HEAD with no local `main` — measured, and the reason
    that case is not a refusal waiting to happen on every pull request.
    """
    if os.environ.get(SERVE_MAIN_ENV) == "off":
        return None
    if ports.is_linked_worktree(root):
        return None
    # NO `git_dir.is_dir()` TEST, AND THE MUTATION SWEEP IS WHY IT IS NOT HERE. One was written
    # — it read well and it could not decide anything: a linked worktree has already returned
    # above, and a tree with no `.git` at all reaches `_has_local_main`, which finds neither a
    # loose ref nor a readable `packed-refs` and answers False. Deleting it changed no verdict
    # in any arm, which is this repo's own test for a line that is a guard rather than a
    # sentence about one.
    git_dir = root / ".git"
    if not _has_local_main(git_dir):
        return None
    try:
        head = (git_dir / "HEAD").read_text("utf-8").strip()
    except OSError:
        return None
    if head.startswith("ref: "):
        ref = head[5:].strip()
        if ref == "refs/heads/main":
            return None
        return ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ref
    # A raw object id is a detached HEAD, which is off main as surely as a branch is and is
    # named as what it is rather than reported as a branch called `HEAD` (D158's own arm).
    if len(head) >= 7 and all(c in "0123456789abcdef" for c in head.lower()):
        return f"a detached HEAD at {head[:9]}"
    return None


def _has_local_main(git_dir: Path) -> bool:
    """Loose and packed both, because `git gc` moves a ref between the two without warning."""
    if (git_dir / "refs" / "heads" / "main").exists():
        return True
    try:
        packed = (git_dir / "packed-refs").read_text("utf-8")
    except OSError:
        return False
    return any(line.rstrip().endswith(" refs/heads/main") for line in packed.splitlines())


def stand_down_lines(branch: str, running: bool) -> list[str]:
    """The refusal, in one place, because `do_up` prints it and the supervisor logs it."""
    out = [
        f"NOT SERVING: this is the PRIMARY checkout and it is on {branch}, not main.",
        "  D138 keeps THIS directory's server alive over the owner's REAL store, and since",
        "  D138 it serves the built app too — so serving this branch would photograph real",
        "  cards through code that is not main's.",
    ]
    if running:
        # THE SAME BARGAIN `_first_syntax_error` ALREADY MAKES, and deliberately the same
        # sentence: what is already serving is left alone. Stopping the owner's capture server
        # to enforce this would be the repair that cuts a write in flight.
        out += [
            "  The server already running is NOT stopped and NOT reloaded — it goes on serving",
            "  the code it started with, the way a file that will not parse leaves the last",
            "  code that parsed running.",
        ]
    out += [
        # THIS REFUSAL IS THE FALLBACK NOW, AND SAYING SO IS THE POINT
        # (D176). Without a line here it reads as though nobody
        # attempted the obvious repair, which is no longer true.
        #
        # WORDED AS THE MECHANISM AND NOT AS A CLAIM ABOUT THIS INSTANCE, deliberately: the
        # first draft said "a sync was attempted; its reason is printed above", which is FALSE
        # under `BANCHI_SYNC=off` — the sync returns silently and prints nothing, so the
        # refusal would have pointed at an explanation that was not there. A stand-down is read
        # by somebody already confused about why their rig is down; a sentence in it that can be
        # wrong is worse than no sentence.
        f"  The self-sync ({primary_sync.SYNC_ENV}=off disables it) runs ahead of this and",
        "  prints its own reason whenever it declines. It never runs in a cloud session.",
        "  Back on main:  git switch main      (serving resumes by itself)",
        f'  Anyway:        {SERVE_MAIN_ENV}=off make up ARGS="--restart --confirm"',
    ]
    return out


# ---------------------------------------------------------------------------- the supervisor

class Supervisor:
    def __init__(self, root: Path = REPO_ROOT, watch: bool = True) -> None:
        self.root = root
        self.watch = watch
        self.capture: Optional[subprocess.Popen] = None
        self.stopping = False
        self.fingerprint = fingerprint(root) if watch else Fingerprint()
        self.app_fingerprint = app_fingerprint(root) if watch else Fingerprint()
        self.app_pending = False
        self.app_quiet_since = 0.0
        self.pending: set[str] = set()
        self.quiet_since = 0.0
        self.held_since: Optional[float] = None
        self.released = False
        self.fast_failures = 0
        self.giving_up = False
        self.restarts = 0
        self.capture_started = 0.0
        self.last_syntax_error: Optional[tuple[str, str]] = None
        # The branch this primary checkout was standing on when serving was last refused, or
        # None. Held rather than recomputed so the refusal is said once per branch instead of
        # once per second — `last_syntax_error` beside it exists for exactly that reason.
        self.stood_down: Optional[str] = None
        # The branch a SYNC was last attempted for, or None. Memoised for `stood_down`'s reason
        # and a sharper one: this loop ticks once a second, and a sync retried every tick would
        # run `git switch` against a tree somebody is standing in, sixty times a minute, for as
        # long as it kept refusing. One attempt per distinct branch, re-armed by `_recover`,
        # which also asks again every `SYNC_RETRY_SECONDS` while no server runs.
        self.sync_tried: Optional[str] = None
        self.sync_at = 0.0
        self.sync_said: list = []
        # WHAT A STAND-DOWN REFUSED TO ADOPT, kept until the tree is on main again. Its files are
        # the same after the switch back, so no watcher would ever notice them.
        self.owed_files: set[str] = set()
        self.owed_app = False

    # -- lifecycle ---------------------------------------------------------

    def start(self) -> None:
        """One child, and the app built into the directory it serves from (D138).

        THE ORDER IS DECIDED BY WHETHER THERE IS ANYTHING TO SERVE. With no build at all — a
        fresh clone, a fresh worktree — the build runs FIRST, because `make up` blocking for
        the 1.2 seconds it takes is cheaper than opening a port that answers 503. With a build
        already there, the capture server comes up immediately and a stale bundle is rebuilt
        behind it: the old one answers every request meanwhile, which is the whole point of
        the swap in `build_app`.

        A FAILED BUILD NEVER STOPS THE CAPTURE SERVER, in either order. A TypeScript file that
        will not compile may not take the API down with it — that is one process holding the
        other hostage, and the half that matters to a rig mid-capture is the half that has
        nothing to do with the app.

        The half-started-stack rule this method has always carried is unchanged and now has
        nothing to guard: there is no second long-lived child to start after capture. What
        replaced it is `_refuse_capture` below, which still stops rather than retrying a wall.
        """
        # BEFORE THE BUILD AND BEFORE THE PORT, because both are ways of adopting this tree's
        # code and neither is worth doing for a tree that must not be served (D158). The
        # supervisor stays ALIVE and watching rather than exiting: `git switch main` brings it
        # back by itself, and exiting would also hand launchd a process to think about — the
        # plist's `KeepAlive: {SuccessfulExit: false}` restarts anything that exits non-zero,
        # which would be a refusal on a ten-second loop.
        branch = off_main(self.root)
        if branch is not None:
            # SYNC BEFORE REFUSING, at every one of the four adoption moments
            # (D176). The refusal is the fallback now, not the
            # answer: this is the login path, so a Mac booting with the tree parked on a merged
            # branch comes up on main instead of coming up refusing.
            branch = self._sync_attempt(branch)
        if branch is not None:
            self._stand_down(branch)
            return
        # After the refusal above, never before it: a refused start leaves a server that answers.
        clear_orphan(self.root)
        install_python_packages(self.root)
        # With or without the watch: a bundle left set aside is served from the first request.
        restore_previous_app(self.root)
        if self.watch and not app_built(self.root):
            log("no build to serve — building the app before opening the port")
            build_app(self.root)
        capture_port = ports.capture_port(self.root)
        self.capture_started = 0.0
        self.capture = spawn_capture(self.root)
        if self.capture is None:
            return
        took = wait_for_port(capture_port, READY_SECONDS, self.capture)
        if took < 0:
            self._refuse_capture(capture_port)
            if self.giving_up:
                return
        else:
            self.capture_started = time.time()
            log(f"capture server ready on :{capture_port} (pid {self.capture.pid}) in {took:.1f}s")

        if self.watch and app_stale(self.root):
            # Behind the capture server rather than in front of it: the old bundle is already
            # answering, so nothing waits on this.
            log("the bundle is behind its source — rebuilding")
            build_app(self.root)

    def _refuse_capture(self, capture_port: int) -> None:
        """The capture server did not come up in time. Say why, and stop only for a held port.

        A PORT SOMEBODY ELSE HOLDS IS NOT A CRASH, and treating it as one is what burned five
        retries and a backoff on a condition that cannot change without a human. `_note_exit`
        below is right for a child that started and died; this is for one that never got to
        start, and the two want opposite behaviour.

        A SLOW START IS NEITHER. The child is alive and may serve a second later, so it stays
        watched: `_reap` starts it again if it dies.
        """
        held = port_holder(capture_port)
        if held is not None and (self.capture is None or held[0] != self.capture.pid):
            self.giving_up = True
            pid, command = held
            log(f"NOT STARTING: :{capture_port} is already held by pid {pid}")
            if command:
                log(f"  {short_command(command)}")
            log("  So this supervisor did not start, and neither did the app — a stack that")
            log("  is half up reads as working and does not reload when you edit Python.")
            log("  `make status` says whose it is. `make down` if it is a supervisor;")
            log("  `kill` it if it is a stray `make server`.")
        else:
            log(f"capture server did not answer :{capture_port} within "
                f"{READY_SECONDS:.0f}s — see {STATE_DIRNAME}/{CAPTURE_LOG}")
            self._tail(CAPTURE_LOG)

    def _stand_down(self, branch: str) -> None:
        """Refuse to adopt this tree's code, and say so once per branch (D158).

        IT STOPS NOTHING. Every other arm of this guard refuses an ADOPTION — a spawn, a
        restart, a re-exec, a build. Killing the capture server the owner may be mid-capture
        against would be the repair that cuts the write, which is the 2026-09-04 incident
        `refuse_unconfirmed` carries the account of, and it would make this guard the thing
        they switch off.
        """
        if self.stood_down == branch:
            return
        self.stood_down = branch
        for line in stand_down_lines(branch, self.capture is not None):
            log(line)

    def _sync_attempt(self, branch: str) -> Optional[str]:
        """Try to put this tree back on main, and return what is STILL off main afterwards.

        `None` means the tree is on main now and the caller may go on adopting its code, which
        is the whole difference between this and the refusal it precedes. The owner's ruling is
        the reason it exists at all: offered a guard that only refused, they answered *"why
        can't both parts sync, remember this is a one man show, it's just me working."*

        ONE ATTEMPT PER DISTINCT BRANCH. This is called from a loop that ticks once a second,
        and a sync retried every tick would run `git switch` against a tree somebody is working
        in sixty times a minute for as long as it kept refusing — noise, and a write attempt
        per second at a directory the refusal has already established is not this process's.
        `_recover` re-arms it, so `git switch main` followed by a re-park is tried again.

        IT READS `off_main` WHATEVER THE VERDICT SAYS. A sync can switch to main and then fail to
        fast-forward, so a verdict that moved nothing does not mean the tree is where it was.
        """
        if self.sync_tried == branch:
            return branch
        self.sync_tried = branch
        self.sync_at = time.monotonic()
        mark_busy("sync", self.root)
        verdict = primary_sync.sync(self.root, confirm=True)
        # SAID ONCE: a retry refused for the same reason adds no lines.
        if verdict.lines != self.sync_said:
            self.sync_said = list(verdict.lines)
            for line in verdict.lines:
                log(line)
        still = off_main(self.root)
        if still is None:
            # The stand-down that was about to happen is cancelled, so the memo behind it goes
            # too — otherwise a later re-park onto the same branch would be silent.
            self.stood_down = None
            self.sync_tried = None
            self.sync_said = []
            self._hand_back()
        return still

    def _hand_back(self) -> None:
        """The tree is on main again: what a stand-down refused goes back to the watchers, so the
        restart and the build still wait for an idle owner (`_held`)."""
        if self.owed_files:
            self.pending.update(self.owed_files)
            self.owed_files = set()
            self.quiet_since = time.monotonic()
        if self.owed_app:
            self.owed_app = False
            self.app_pending = True
            self.app_quiet_since = time.monotonic()

    def _recover(self) -> None:
        """Standing down is not terminal: `git switch main` undoes it with nothing typed.

        Called only while standing down, so the ordinary tick pays nothing for it.
        """
        branch = off_main(self.root)
        if branch is not None:
            # WITH NO SERVER, ASK AGAIN ON A TIMER. With one, never: a sync switches the tree,
            # and a session may be working in it.
            if self.capture is not None or time.monotonic() - self.sync_at < SYNC_RETRY_SECONDS:
                return
            self.sync_tried = None
            still = self._sync_attempt(branch)
            clear_busy(self.root)
            if still is not None:
                self._stand_down(still)
                return
        self.stood_down = None
        # RE-ARMED HERE, so a tree that goes back to main by hand and is parked again later gets
        # a fresh sync attempt rather than one memo standing for the rest of the process's life.
        self.sync_tried = None
        self.sync_said = []
        self._hand_back()
        if self.capture is not None:
            # Never stopped, so it is still serving main's code. What the stand-down refused is
            # pending again, and the watchers restart and build into it.
            log("back on main — the watcher will reload into it.")
            return
        mine = self._touches_self(sorted(self.pending))
        if mine:  # `start` alone would leave this process running the old image of these
            self._reexec(mine)
            return
        log("back on main — serving again.")
        self.start()
        # AND THE FINGERPRINTS ARE RE-TAKEN HERE, WHICH `_check_app` FORBIDS ITSELF. The rule
        # there is that a build adopts `app/src` alone, so absorbing the whole tree afterwards
        # would swallow an edit that landed mid-build. `start()` adopts the tree ENTIRE — it is
        # what the child was just spawned from — so the tree as it stands is exactly what is
        # being served, and not re-taking would restart the child a second time for one switch.
        if self.capture is not None:
            self.fingerprint = fingerprint(self.root)
            self.app_fingerprint = app_fingerprint(self.root)
            self.pending.clear()
            self.app_pending = False

    def stop(self) -> None:
        self.stopping = True
        if self.capture is not None:
            stop_child(self.capture, DRAIN_GRACE_SECONDS, "capture server")
            clear_pidfile(CAPTURE, self.root)
        log("stopped.")

    # -- the loop ----------------------------------------------------------

    def run(self) -> int:
        def _term(_signum, _frame):
            # Always a clean exit. launchd's KeepAlive is {SuccessfulExit: false}, and a
            # process terminated BY A SIGNAL is an unsuccessful exit to launchd — which would
            # restart the very thing `make down` just stopped.
            self.stop()
            sys.exit(0)

        # ONE SUPERVISOR PER CHECKOUT. A second one would report another's server as its own and
        # take over its pidfiles. Exit 0, so launchd does not start this one again. A re-exec keeps
        # the pid, so its own record passes.
        other = supervisor_pid(self.root)
        if other is not None and other != os.getpid():
            log(f"a supervisor is already running in this checkout (pid {other}) — not starting.")
            return 0

        signal.signal(signal.SIGTERM, _term)
        signal.signal(signal.SIGINT, _term)

        write_pidfile(
            Child("supervisor", SUPERVISOR_PID, SUPERVISOR_LOG),
            os.getpid(), [sys.executable, __file__], self.root,
        )
        log(f"supervisor up (pid {os.getpid()}) in {self.root}")
        for name in (SKIP_FILE, WAITING_FILE):  # leftovers of a supervisor that died
            with contextlib.suppress(OSError):
                (state_dir(self.root) / name).unlink()
        self.start()
        if self.watch:
            log(f"watching {', '.join(WATCH_DIRS)} for changes")
            log(f"watching {', '.join(APP_SOURCE_DIRS)} to rebuild the app")

        try:
            while True:
                time.sleep(POLL_SECONDS)
                self._reap()
                if self.watch:
                    if self.stood_down is not None:
                        self._recover()
                    self._check_files()
                    self._check_app()
                    if not (self.pending or self.app_pending):
                        self._end_hold()
        except KeyboardInterrupt:
            self.stop()
        return 0

    def _reap(self) -> None:
        """A child that exited without us asking, and one that came up later than the wait for it."""
        if self.capture is not None and not self.capture_started and not self.giving_up:
            self._note_late_ready()
        if self.capture is not None and self.capture.poll() is not None:
            code = self.capture.returncode
            log(f"capture server exited ({code}).")
            self._tail(CAPTURE_LOG)
            clear_pidfile(CAPTURE, self.root)
            self.capture = None
            self._note_exit()
            if not self.giving_up:
                delay = RESTART_BACKOFF[min(self.fast_failures, len(RESTART_BACKOFF) - 1)]
                log(f"restarting in {delay}s")
                time.sleep(delay)
                # A RESPAWN IS AN ADOPTION (D158): the new child loads whatever the tree holds
                # now. So it syncs first, and a tree still off main gets no server.
                branch = off_main(self.root)
                if branch is not None:
                    branch = self._sync_attempt(branch)
                if branch is not None:
                    # Set, so `_recover` starts the server once the tree is on main.
                    self.stood_down = branch
                    log(f"NOT RESTARTING: the server exited and this checkout is on {branch}, not main.")
                    log("  A new one would run that branch's code over the real store.")
                    log("  `git switch main` starts it again.")
                    return
                self.capture_started = 0.0
                self.capture = spawn_capture(self.root)
                # AND SAY WHETHER IT WORKED. This path used to end here, so the log's last
                # word on a recovery was "restarting in 4s" and nothing ever confirmed the
                # server came back — a healthy rig and a wedged one read identically, and
                # telling them apart meant going to `ps` for the child's parent. The watcher
                # path has always probed and logged; this one is the half that matters more,
                # because nobody chose to be here.
                self._await_capture()

    def _await_capture(self) -> None:
        """Wait for the child THIS supervisor just spawned, and record when it came up.

        `wait_for_port` takes the child rather than only the port, which is D138's own
        correction: a port another process holds answers exactly like one of ours does, so
        asking the socket alone reports a squatter as success.
        """
        if self.capture is None:
            return
        port = ports.capture_port(self.root)
        took = wait_for_port(port, READY_SECONDS, self.capture)
        if took >= 0:
            self.capture_started = time.time()
            log(f"capture server ready on :{port} (pid {self.capture.pid}) in {took:.1f}s")
        else:
            log("capture server did not come back up:")
            self._tail(CAPTURE_LOG)

    def _note_late_ready(self) -> None:
        """A start slower than `READY_SECONDS` was logged as no answer, so the log says when it does
        come up. `lsof` runs only once the port answers."""
        if self.capture.poll() is not None:
            return
        port = ports.capture_port(self.root)
        if port_answering(port) and _holds_port(port, self.capture.pid):
            self.capture_started = time.time()
            log(f"capture server ready on :{port} (pid {self.capture.pid}), later than {READY_SECONDS:.0f}s")

    def _note_exit(self) -> None:
        """Count this death only if it was a FAST one, which is what the limit is about.

        The counter exists to stop a crash LOOP — a child that dies as fast as it is started,
        forever. A child that served for nineteen minutes and then died is not in that loop,
        and counting it means a supervisor alive for days accumulates unrelated deaths until
        it gives up on a server that is fine.
        """
        lived = time.time() - self.capture_started if self.capture_started else 0.0
        if lived >= FAST_FAILURE_SECONDS:
            self.fast_failures = 0
        self.fast_failures += 1
        if self.fast_failures >= FAST_FAILURE_LIMIT:
            self.giving_up = True
            log("the capture server has failed to stay up 5 times — not retrying.")
            log("  the supervisor is STILL RUNNING and still watching. Fix the code and")
            log("  save any watched file to try again.")

    def _tail(self, name: str, lines: int = 20) -> None:
        path = state_dir(self.root) / name
        try:
            text = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        for line in text[-lines:]:
            log(f"  | {line}")

    # -- the watcher -------------------------------------------------------

    def _held(self) -> bool:
        """True while a restart or app build should wait for the owner to stop changing things.

        ONE PREDICATE FOR BOTH WATCHERS, so the screen and the server change at the same moment.
        A missing or unreadable activity file counts as idle: the hold must not depend on the
        state it guards. The cap is measured from the first hold. ONE HOLD, ONE RELEASE: whatever
        fires it (idle, cap or skip) sets `released`, so the build goes with the restart and does
        not start a second wait. `released` ends when nothing is pending (`_end_hold`).
        """
        if self.released or ports.is_linked_worktree(self.root):
            return False  # the owner's idle rule covers only the primary's server (D176)
        state = state_dir(self.root)
        now = time.time()
        reason = None
        try:
            armed = os.path.getmtime(state / SKIP_FILE)
        except OSError:
            armed = None  # also an unreadable folder
        if armed is not None and (self.held_since is None or armed >= self.held_since):
            reason = "skip"  # an older file was armed before this hold began: it is not for it
        else:
            try:
                age = now - store_files.activity_path(self.root).stat().st_mtime
            except OSError:
                age = None
            if age is None or age >= IDLE_SECONDS:
                reason = "idle"
            elif self.held_since is not None and now - self.held_since >= HOLD_CAP_SECONDS:
                reason = "cap"
        if reason is None:
            if self.held_since is None:
                self.held_since = now
                log(f"restart waiting since {time.strftime('%H:%M', time.localtime(now))}"
                    f" — last change {int(age)}s ago")
                with contextlib.suppress(OSError):
                    (state / WAITING_FILE).write_text(f"{now}\n", "utf-8")
            return True
        if self.held_since is not None or reason == "skip":
            log(f"restart going ahead — {reason}")
        if reason == "skip":
            with contextlib.suppress(OSError):
                (state / SKIP_FILE).unlink()
        self.released = True
        self._end_hold(keep_released=True)
        return False

    def _end_hold(self, keep_released: bool = False) -> None:
        self.held_since = None
        if not keep_released:
            self.released = False
        with contextlib.suppress(OSError):
            (state_dir(self.root) / WAITING_FILE).unlink()

    def _check_files(self) -> None:
        current = fingerprint(self.root)
        if current != self.fingerprint:
            self.pending.update(changed_between(self.fingerprint, current))
            self.fingerprint = current
            self.quiet_since = time.monotonic()
            mark_busy("source-change", self.root)
            return
        if self.pending and time.monotonic() - self.quiet_since >= QUIET_SECONDS:
            if self._held():
                return
            changed = sorted(self.pending)
            self.pending.clear()
            mark_busy("restart", self.root)
            try:
                self._restart_for(changed)
            finally:
                clear_busy(self.root)

    def _check_app(self) -> None:
        """The app's own watch: a change here builds, and restarts nothing (D138).

        THE SAME DEBOUNCE AND FOR THE SAME REASON. An editor saves twice — once mid-keystroke
        and once when a formatter runs a beat later — and a build fired on the first save is a
        build of half a file. The Python watcher has always waited out the quiet window; this
        waits out the same one.

        NO PARSE PRE-CHECK, BECAUSE THE BUILD IS ITS OWN. `_restart_for` compiles a `.py` file
        before restarting into it because a restart into a SyntaxError leaves NOTHING serving.
        A `vite build` that fails leaves the previous bundle exactly where it was, so the
        failure is already contained and a pre-check would be a second, worse TypeScript
        parser living in this file.
        """
        current = app_fingerprint(self.root)
        if current != self.app_fingerprint:
            self.app_fingerprint = current
            self.app_pending = True
            self.app_quiet_since = time.monotonic()
            mark_busy("app-change", self.root)
            return
        if self.app_pending and time.monotonic() - self.app_quiet_since >= QUIET_SECONDS:
            if self._held():
                return
            self.app_pending = False
            # THE APP HALF NEEDS ITS OWN ARM, because the two watch sets are independent by
            # design (D138) and a branch that differs only under `app/src` reaches this method
            # and never `_restart_for`. Since D138 the bundle IS what a person looks at, so a
            # rebuild here is as much an adoption of branch code as a child restart is.
            branch = off_main(self.root)
            if branch is not None:
                # ITS OWN ARM, because the two watch sets are independent by design (D138) and a
                # branch differing only under `app/src` reaches this method and no other — while
                # being exactly what a person LOOKS at.
                branch = self._sync_attempt(branch)
            if branch is not None:
                clear_busy(self.root)
                self.owed_app = True
                self._stand_down(branch)
                return
            if app_stale(self.root):
                log("app source changed — rebuilding")
                mark_busy("app-build", self.root)
                build_app(self.root)
                # THE FINGERPRINT IS NOT RE-TAKEN HERE, and the temptation to is a real bug.
                # A build takes a second or more and an edit can land inside it; re-reading
                # the tree afterwards would absorb that edit as though it had been built, and
                # the operator's last save would silently never reach the bundle. Nothing the
                # build writes is in this watch set — `app/dist/` is excluded by
                # `APP_SOURCE_DIRS` precisely so that it cannot schedule itself — so leaving
                # the fingerprint alone is both safe and what catches the edit.
            clear_busy(self.root)

    def _touches_self(self, changed: list[str]) -> list[str]:
        """Which of the changed paths are files this supervisor is made of."""
        mine = {str((self.root / name).resolve()) for name in SELF_FILES}
        return sorted(name for name in changed if str(Path(name).resolve()) in mine)

    def _reexec(self, changed: list[str]) -> None:
        """Replace this process with a fresh one running the new code.

        `os.execv` REPLACES THE IMAGE AND KEEPS THE PID, which is the whole reason to use it
        rather than spawning and exiting: `supervisor.pid` stays valid, and launchd sees the
        same process it started rather than an unexpected exit it would try to restart.

        CHILDREN ARE STOPPED FIRST, because exec throws away every Popen handle — anything
        still running would be orphaned, holding the ports the new image is about to want, and
        unreachable from the pidfiles it will write. The drain applies as it always does.
        """
        shown = ", ".join(Path(c).name for c in changed)
        log(f"restarting MYSELF: {shown} changed — the supervisor is made of that file")
        self.stop()
        argv = [python_executable(self.root), str(Path(__file__).resolve()), "run"]
        if not self.watch:
            argv.append("--no-watch")
        try:
            os.execv(argv[0], argv)
        except OSError as exc:
            # Exec failed, and the children are already down. Say so and rebuild them rather
            # than leaving a supervisor that supervises nothing.
            log(f"could not restart myself: {exc}")
            log("  running on with the OLD code. `make up ARGS=--restart` picks it up.")
            self.stopping = False
            self.start()

    def _restart_for(self, changed: list[str]) -> None:
        # FIRST IN THIS METHOD, AND THAT ORDER IS THE LOAD-BEARING PART (D158). The arm below
        # re-execs this process into the `scripts/serve.py` ON DISK, and a branch switch is
        # exactly how a DIFFERENT serve.py arrives — one cut before this guard existed and
        # carrying no guard at all. Asked here, the question is answered by the image already
        # running, which is main's, so a branch cannot ship the code that disables it. Asked
        # after `_reexec`, it would be answered by the branch's own copy, which is no guard.
        branch = off_main(self.root)
        if branch is not None:
            # THE ORDER ABOVE IS STILL THE LOAD-BEARING PART AND THE SYNC DOES NOT DISTURB IT.
            # `off_main` is asked by the image already running, which is main's, so a branch
            # cannot ship code that disables the guard against it — and the sync that follows
            # is main's sync, deciding about main's rules. Once it succeeds the tree IS main,
            # so the re-exec below adopts main's `serve.py` rather than a branch's.
            branch = self._sync_attempt(branch)
        if branch is not None:
            self.owed_files.update(changed)
            self._stand_down(branch)
            return
        self.stood_down = None
        # One restart covers what a sync just handed back.
        changed = sorted(set(changed) | self.pending)
        self.pending.clear()
        bad = self._first_syntax_error(changed)
        if bad is not None:
            path, message = bad
            # THE HIGHEST-VALUE BRANCH IN THIS FILE. Auto-restart guarantees the watcher
            # observes half-written code — an editor saves mid-keystroke and a formatter writes
            # again a beat later. Restarting into a SyntaxError would take the server down and
            # leave nothing serving; refusing leaves the last code that parsed running.
            #
            # Its honest limit, which belongs here rather than in a doc: this catches PARSE
            # errors only. An ImportError, a module-scope NameError or a bad constant still
            # kills the new child, and there is no rolling back to the old one. The fast-failure
            # cap in `_note_exit` is the containment for those.
            #
            # SAID ONCE PER DISTINCT ERROR, not once per retry. The retry below re-arms every
            # QUIET_SECONDS, so logging unconditionally wrote the same two lines every second
            # for as long as the file was broken — which buries the restart lines that are the
            # only reason anyone opens this log. Observed before it was fixed.
            if (path, message) != self.last_syntax_error:
                log(f"not restarting — {path} does not parse: {message}")
                log("  the server is still serving the last code that parsed. Save again.")
                self.last_syntax_error = (path, message)
            # Keep them pending so the next quiet window retries without another edit.
            self.pending.update(changed)
            self.quiet_since = time.monotonic()
            return
        self.last_syntax_error = None

        # A file this supervisor IMPORTS takes priority over the child restart: re-execing
        # rebuilds the children anyway, so doing both would restart them twice.
        mine = self._touches_self(changed)
        if mine:
            self._reexec(mine)
            return

        shown = ", ".join(Path(p).relative_to(self.root).as_posix()
                          if Path(p).is_absolute() else p for p in changed[:3])
        more = f" (+{len(changed) - 3} more)" if len(changed) > 3 else ""
        log(f"restarting: {len(changed)} file(s) changed — {shown}{more}")

        # Before the stop, so the old server answers while pip runs.
        install_python_packages(self.root)
        if self.capture is not None:
            stop_child(self.capture, DRAIN_GRACE_SECONDS, "capture server")
            clear_pidfile(CAPTURE, self.root)
        self.capture_started = 0.0
        self.capture = spawn_capture(self.root)
        self.restarts += 1
        self.fast_failures = 0
        self.giving_up = False
        self._await_capture()

    def _first_syntax_error(self, changed: Iterable[str]) -> Optional[tuple[str, str]]:
        for name in changed:
            path = Path(name)
            if path.suffix != ".py" or not path.exists():
                continue
            try:
                source = path.read_bytes()
            except OSError:
                continue
            try:
                compile(source, str(path), "exec")
            except SyntaxError as exc:
                where = f"{path.name}:{exc.lineno}" if exc.lineno else path.name
                return (where, exc.msg or "syntax error")
            except ValueError as exc:
                return (path.name, str(exc))
        return None


# ---------------------------------------------------------------------------- verbs

def do_run(args: argparse.Namespace) -> int:
    logfile = state_dir(REPO_ROOT) / SUPERVISOR_LOG
    logfile.parent.mkdir(parents=True, exist_ok=True)
    _rotate(logfile)
    return Supervisor(REPO_ROOT, watch=not args.no_watch).run()


def do_up(args: argparse.Namespace) -> int:
    # Through `do_down`, which is the only stop path, so there is one refusal and not two to
    # keep in step. A refusal there must not go on to start a second supervisor over the one
    # still running.
    if getattr(args, "restart", False) and do_down(args) != 0:
        return 1
    existing = supervisor_pid()
    if existing is not None:
        print(f"already running (pid {existing}).")
        print_where()
        return 0
    # AND BEFORE THE PORT, because a tree that must not be served is refused whoever holds the
    # socket (D158). Non-zero here where the supervisor's own arm stays alive and silent: a
    # person typed this and an exit status is what they are reading.
    branch = off_main()
    if branch is not None:
        # SYNCED FIRST, AND THEN SERVED IF THAT WORKED. A person typed this and is waiting on
        # it, so the useful outcome is a rig that comes up rather than a status code about why
        # it did not (D176). Printed rather than logged, for
        # `do_up`'s standing reason: the reader is at the terminal.
        verdict = primary_sync.sync(REPO_ROOT, confirm=True)
        for line in verdict.lines:
            print(line)
        # Whatever the verdict says: a sync can switch and then fail to fast-forward.
        branch = off_main()
    if branch is not None:
        for line in stand_down_lines(branch, running=False):
            print(line)
        return 1
    # THIS TREE'S OWN ORPHAN FIRST, so the preflight below does not refuse on it.
    clear_orphan(REPO_ROOT)
    # PREFLIGHT, BEFORE ANYTHING IS SPAWNED. `supervisor_pid()` above answers "is OUR
    # supervisor up"; it says nothing about the port, and the port is what actually decides
    # whether a capture server can start. Checking here means the refusal costs no processes
    # at all, where discovering it after the spawn left a supervisor and an app running
    # around a capture server that never bound.
    capture_port = ports.capture_port()
    held = port_holder(capture_port)
    if held is not None:
        pid, command = held
        print(f":{capture_port} is already held by pid {pid}")
        if command:
            print(f"  {short_command(command)}")
        print()
        print("  Started nothing. A stack that is half up reads as working and does not")
        print("  reload when you edit Python, so this refuses rather than joining it.")
        print()
        print("  make status   says whose it is")
        print("  make down     if it is a supervisor in this checkout")
        print(f"  kill {pid}       if it is a stray `make server`")
        return 1

    _sweep_orphans()
    state_dir(REPO_ROOT).mkdir(parents=True, exist_ok=True)
    logfile = state_dir(REPO_ROOT) / SUPERVISOR_LOG
    _rotate(logfile)
    handle = records.open_append(logfile, text=True)  # outlives this function as the detached child's stdout
    argv = [python_executable(), str(Path(__file__).resolve()), "run"]
    if args.no_watch:
        argv.append("--no-watch")
    # A moved requirements.txt is installed before the port opens, so that wait is no failure.
    wait = READY_SECONDS + (BUILD_TIMEOUT_SECONDS if pip_install_owed(REPO_ROOT) else 0.0)
    supervisor = subprocess.Popen(
        argv, cwd=str(REPO_ROOT),
        stdin=subprocess.DEVNULL, stdout=handle, stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    # MARK THE REAL CHILD, NOT THIS PROCESS. `do_up` itself returns within about a second of
    # here — D138's whole point, a detached supervisor rather than a blocking terminal — so a
    # mark on `os.getppid()` (the `make up` recipe's own shell) would name a process that is
    # already gone by the time anyone reads it, and the supervisor it orphaned is unreachable
    # from it (2026-09-27 review, reproduced: a mark on the wrapper, the server on another
    # pid). `reap_mark.write_mark` is the same writer every foreground launcher uses; this is
    # the one caller that must hand it a pid instead of reading `os.getppid()` itself.
    reap_mark.write_mark(str(REPO_ROOT), supervisor.pid, "up")
    took = wait_for_port(ports.capture_port(), wait)
    if took < 0:
        print(f"the capture server did not answer within {wait:.0f}s.")
        print(f"  see {STATE_DIRNAME}/{SUPERVISOR_LOG} and {STATE_DIRNAME}/{CAPTURE_LOG}")
        return 1
    print_where()
    return 0


def _sweep_orphans(root: Path = REPO_ROOT) -> None:
    """Children of a supervisor that was killed with -9, in `root`'s own `.serve/`.

    This is why there is a pidfile per child rather than one for the supervisor alone: without
    it an orphaned capture server holds the port, and the next start fails to bind rather than
    moving somewhere quieter. There were two children until D138 made the app a build instead
    of a process; the loop keeps its shape because the argument is per-child, not per-count.

    IT ANSWERS FOR ONE TREE AND CANNOT REACH ANOTHER, WHICH IS THE POINT OF THE ARGUMENT.
    `root` was `REPO_ROOT` and nothing else until 2026-09-06, so `scripts/janitor.py` — which
    is handed a tree — had no way to ask this question without reimplementing it. What it
    still does NOT cover is the supervisor itself, and it never can: a supervisor whose tree
    was deleted has no `.serve/` left to read, because `.serve/` lives inside the tree. That
    case is the janitor's, and it is answered from the process table instead.
    """
    for child in (CAPTURE,):
        pid = live_pid(child, root)
        if pid is None:
            clear_pidfile(child, root)
            continue
        print(f"sweeping orphaned {child.label} (pid {pid})")
        with contextlib.suppress(OSError):
            os.killpg(os.getpgid(pid), signal.SIGTERM)
        clear_pidfile(child, root)
    # THE BACKGROUND READER'S WATCHER (`identify/sweep.py`) is detached from the capture server and
    # outlives it, so `make down` stops it here. It is judged by its flock and never by a pid; the
    # watcher stops its own worker on SIGTERM.
    from identify import sweep as match_sweep

    stopped = match_sweep.stop_watcher_of(root)
    if stopped is not None:
        print(f"stopping the background reader (pid {stopped})")


def clear_orphan(root: Path = REPO_ROOT) -> None:
    """Stop a capture server that a supervisor of this tree left behind, and wait until it is gone,
    so the port is judged after it. Nothing reloads that server, and it may drain for a while."""
    pid = live_pid(CAPTURE, root)
    if pid is None:
        return
    _sweep_orphans(root)
    deadline = time.monotonic() + DRAIN_GRACE_SECONDS
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return
        time.sleep(0.1)
    log(f"the orphaned capture server (pid {pid}) did not stop — killing it.")
    with contextlib.suppress(OSError):
        os.killpg(os.getpgid(pid), signal.SIGKILL)
    time.sleep(1.0)


def owned_by_agent(root: Path = REPO_ROOT) -> bool:
    """Is the server on this checkout's port the OWNER'S, kept alive at login?

    Two conditions, and both are needed. A linked worktree's server is its own — its store and
    its ports are per-checkout (D43) — so stopping one costs nobody anything and a refusal there
    would only teach sessions to reach past this guard. The main tree with an agent installed is
    the case where a stop reaches a process somebody else is using.
    """
    return not ports.is_linked_worktree(root) and agent_installed(root)


def refuse_unconfirmed(args: argparse.Namespace, verb: str) -> bool:
    """True when this stop must not proceed. Shaped on `make merge` (D42), deliberately.

    THE COMMAND IS RIGHT AND THE MOMENT IS WRONG, which is the same class D42 built the
    preview/confirm shape for, so this reuses it rather than inventing a second vocabulary for
    it. A bare `make down` in the main tree previews and presses nothing; `--confirm` performs
    it, and the word is still the operator's.

    WHY IT EXISTS. On 2026-09-04 a session ran `make design-check` about eight times against the
    owner's live server, degraded it the way DEBT11 describes, and then ran
    the `restart` target to fix what it had done — since removed by D138, the bounce now being
    `make up ARGS=--restart`. The drain expired and the supervisor killed the process with a
    request in flight, which crashed Python out from under the owner mid-use. The
    wedge is survivable; the kill past the drain is what was not. Nothing on this path said a
    word, because nothing on it knew the process was anyone else's.
    """
    if getattr(args, "confirm", False) or not owned_by_agent():
        return False
    print("refusing: this is the main checkout and a launch agent keeps its server alive.")
    print()
    print("  That server is the one the bookmark points at, over the real store, and something")
    print("  may be mid-request against it right now. Stopping it drains for")
    print(f"  {DRAIN_GRACE_SECONDS:.0f}s and then KILLS whatever is still in flight.")
    print()
    print("  If it stopped answering under load, that is section 11 of docs/debts/ and a")
    print("  restart is not the repair — it is how the write gets cut.")
    print()
    print(f"  make {verb} ARGS=--confirm     do it anyway")
    print("  make launch-agent ARGS=--remove  stop it coming back at login")
    return True


def do_down(_args: argparse.Namespace) -> int:
    # THIS SIGNALS THE SUPERVISOR THAT IS RUNNING, WHATEVER STARTED IT, and the special case
    # that used to sit here is deleted rather than repaired.
    #
    # It read: where an agent is installed, launchctl is the one that has to be told, because
    # `bootout` is how you say "and stay down". Both halves were wrong.
    #
    # WRONG ABOUT THE PREMISE. `KeepAlive` is `{SuccessfulExit: false}` and the SIGTERM handler
    # exits 0, so a signalled supervisor is a SUCCESSFUL exit and launchd leaves it alone.
    # Measured: SIGTERM to a launchd-started supervisor left no process, no pid in `launchctl
    # print`, and no listener. Signalling was always safe.
    #
    # WRONG ABOUT WHICH PROCESS. `bootout` acts on the SERVICE, not on whatever is running —
    # so when the live supervisor had been started by `make up` rather than by launchd, bootout
    # applied to nothing and this printed `stopped.` over a supervisor that was still up.
    # `make launch-agent` then bootstrapped a second one, whose capture child could not bind,
    # gave up after five retries, and overwrote `supervisor.pid` with its own pid. Observed on
    # the owner's machine 2026-08-30.
    #
    # That is the SAME defect as the liveness probe one commit earlier — an action reporting
    # success on the strength of something that did not apply to the process in question — and
    # it survived that fix by living in a branch nobody re-read. Deleting the branch is the
    # repair: one path, and it acts on the pid that is actually there.

    if refuse_unconfirmed(_args, "down"):
        return 1

    pid = supervisor_pid()
    if pid is None:
        _sweep_orphans()
        print("not running.")
        return 0
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError as exc:
        print(f"could not stop the supervisor (pid {pid}): {exc}")
        return 1
    deadline = time.monotonic() + DRAIN_GRACE_SECONDS + 5
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            break
        time.sleep(0.1)
    else:
        print(f"supervisor (pid {pid}) did not stop — killing it.")
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGKILL)
    clear_pidfile(Child("supervisor", SUPERVISOR_PID, SUPERVISOR_LOG))
    _sweep_orphans()
    print("stopped.")
    # Said here rather than left to be discovered tomorrow morning. The service stays loaded
    # with no process, which is harmless — a clean exit does not trip KeepAlive — and RunAtLoad
    # starts it again at the next login.
    if agent_installed():
        print("  the launch agent starts it again at your next login —")
        print("  `make launch-agent ARGS=--remove` to stop that.")
    return 0


# ---------------------------------------------------------------------------- launch agent

def agent_plist_path(root: Path = REPO_ROOT) -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{ports.agent_label(root)}.plist"


def agent_installed(root: Path = REPO_ROOT) -> bool:
    return agent_plist_path(root).is_file()


def do_launch_agent(args: argparse.Namespace) -> int:
    """Start at login, so the bookmark is always live.

    WRITTEN OUTSIDE THE REPO AND GENERATED RATHER THAN TRACKED. A plist names an absolute path
    on one Mac; a tracked one would be D47's failure verbatim — a machine-specific absolute
    path committed and then checked out somewhere it means something else. `~/Library` is
    strictly better than gitignoring it, because there is no file in the tree to commit by
    accident at all. `plistlib.dump` rather than a here-doc, for `make launch-config`'s own
    stated reason: a hand-built plist is one escaping mistake from a file that presents as
    "the app does not start" rather than as a syntax error.
    """
    import plistlib

    root = REPO_ROOT
    plist = agent_plist_path(root)
    label = ports.agent_label(root)

    if args.remove:
        ports.remove_old_agent(label)
        if not plist.exists():
            print(f"no launch agent installed for this checkout ({label}).")
            return 0
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{label}"],
                       capture_output=True)
        plist.unlink()
        print(f"launch agent removed ({label}).")
        print("  the servers keep running until `make down`.")
        return 0

    # MAIN TREE ONLY, AND THE REFUSAL IS THE POINT. A worktree is deleted routinely and its
    # plist is an absolute path that would outlive it — launchd then retries a directory that
    # is not there, forever, with nothing on screen to say so. Every other verb here works in
    # any tree; only login-persistence is refused, because only it survives the tree.
    if ports.is_linked_worktree(root):
        print(f"refusing: {root.name} is a linked worktree.")
        print("  A worktree is deleted routinely and its launch agent would outlive it —")
        print("  launchd would retry a path that is gone. Install this from the main")
        print("  checkout instead. `make up` works here and does not persist.")
        return 1

    state = state_dir(root)
    state.mkdir(parents=True, exist_ok=True)
    payload = {
        "Label": label,
        "ProgramArguments": [python_executable(root), str(Path(__file__).resolve()), "run"],
        "WorkingDirectory": str(root),
        "RunAtLoad": True,
        # {SuccessfulExit: false} AND NOT `true`, WHICH IS WHAT LETS `make down` WIN. A process
        # terminated by a signal is an UNSUCCESSFUL exit to launchd, so `KeepAlive: true` would
        # restart the very thing `make down` had just stopped, forever. With this, the SIGTERM
        # handler's clean `sys.exit(0)` is what tells launchd to leave it alone — and a genuine
        # crash still comes back.
        "KeepAlive": {"SuccessfulExit": False},
        "ThrottleInterval": 10,
        "StandardOutPath": str(state / SUPERVISOR_LOG),
        "StandardErrorPath": str(state / SUPERVISOR_LOG),
        # THE CLASSIC FAILURE OF THIS EXACT PLIST. launchd gives an agent a minimal PATH that
        # does not include Homebrew or nvm, so `npm` is simply not found and the app half never
        # starts while the capture server looks fine. Baking the generating shell's PATH is the
        # fix; its limit is honest and named in the decision entry — if npm comes from nvm, a
        # `nvm install` moves it and this needs regenerating.
        "EnvironmentVariables": {"PATH": os.environ.get("PATH", "/usr/bin:/bin")},
    }
    plist.parent.mkdir(parents=True, exist_ok=True)
    with open(plist, "wb") as handle:
        plistlib.dump(payload, handle)

    # bootstrap/bootout/kickstart rather than the deprecated `load -w`.
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{label}"], capture_output=True)
    result = subprocess.run(
        ["launchctl", "bootstrap", f"gui/{os.getuid()}", str(plist)],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        print(f"wrote {plist}")
        print(f"  but launchctl bootstrap failed: {result.stderr.strip() or result.returncode}")
        print("  it will still load at your next login.")
        return 1
    print(f"launch agent installed ({label}).")
    print(f"  plist     {plist}")
    print("  starts at login, and restarts on a crash.")
    print("  remove    make launch-agent ARGS=--remove")
    return 0


FOREGROUND_ENV = "BANCHI_FOREGROUND"


def do_guard_foreground(_args: argparse.Namespace) -> int:
    """`make server` refuses while this checkout's supervisor is up. `make dev` no longer does.

    THE NARROWING IS D138's, AND IT IS THE POINT RATHER THAN A RELAXATION. This guard existed
    because both ways of starting a server wanted the same two ports; the supervisor no longer
    holds the dev port at all, so `make dev` can no longer collide with it. What it now does
    is the thing the owner alternates between sessions to do: run Vite with hot reload on its
    own port, against the live capture server on :8000, over the same store.

    `make server` is unchanged and still refused, because :8000 is still the supervisor's and
    the squatter below is still exactly what would happen.

    THIS IS WHERE THE SQUATTER COMES FROM. Both ways of starting a server are legitimate and
    neither knew about the other, so a foreground `make server` would take :8000 and the
    supervisor's own capture child could then never bind — leaving the app served by a process
    that watches no files. The collision itself stays loud and deliberate (D43: a server that
    quietly moved would serve a DIFFERENT store); what this removes is the ability to create it
    by accident.

    `BANCHI_FOREGROUND=off` bypasses, in the shape `BANCHI_MAIN=off` already uses — a guard
    with no visible way past it gets disarmed somewhere worse.
    """
    if os.environ.get(FOREGROUND_ENV, "").strip().lower() == "off":
        return 0
    pid = supervisor_pid()
    if pid is None:
        return 0
    _, capture_url = urls()
    print(f"a supervisor is already running in this checkout (pid {pid}).")
    print(f"  banchi    {capture_url}")
    print()
    print("  Starting a foreground server now would take the port its capture child needs,")
    print("  and you would be left with an app that does not reload when you edit Python.")
    print()
    print("  make dev              hot reload on its own port, against this server")
    print("  make up ARGS=--restart   bounce the supervisor instead")
    print("  make down             stop it, then run this again")
    print("  Bypass: owner-only: ask the owner to run this command.")
    return 1


def do_report(args: argparse.Namespace) -> int:
    data = report()
    if args.json:
        print(json.dumps(data, indent=2))
        return 0
    for key, value in data.items():
        print(f"{key:20} {value}")
    return 0


def restart_target(root: Path = REPO_ROOT) -> Path:
    """The checkout whose supervisor serves the owner's :8000: the primary tree, from any tree.

    `primary_sync.primary_checkout` is the one home for that question. A linked worktree has its
    own `.serve/`, and a skip file written there reaches no supervisor.
    """
    return primary_sync.primary_checkout(root) or root


def restart_now(root: Path) -> bool:
    """Write the skip file, but only while a restart or build waits; True when it was written.

    A skip armed while nothing waits would skip a LATER hold the owner never cleared. A
    `waiting` file left by a dead supervisor is not a wait.
    """
    if supervisor_pid(root) is None or read_waiting_since(root) is None:
        return False
    state_dir(root).mkdir(parents=True, exist_ok=True)
    (state_dir(root) / SKIP_FILE).write_text("", "utf-8")
    return True


def do_restart_now(_args: argparse.Namespace) -> int:
    """End a held restart and app build now. ONLY AFTER THE OWNER SAID YES (D176)."""
    root = restart_target()
    if restart_now(root):
        print(f"the held restart and build in {root} will go ahead within a second or two.")
    else:
        print(f"nothing is waiting in {root}; nothing was changed.")
    print("Run this only after the owner agreed to the restart.")
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run the banchi servers.")
    sub = parser.add_subparsers(dest="verb")

    run = sub.add_parser("run", help="foreground; what the LaunchAgent execs")
    run.add_argument("--no-watch", action="store_true", help="do not restart on file changes")
    run.set_defaults(func=do_run)

    up = sub.add_parser("up", help="start detached")
    up.add_argument("--no-watch", action="store_true")
    # `--restart` folds `restart` into the verb a person already types (D138 §1.3). The
    # `--confirm` guard rides with it, because bouncing the main tree's server is the thing
    # that cut a write in flight — fewer words never means fewer guards.
    up.add_argument("--restart", action="store_true",
                    help="stop it first if it is already running")
    up.add_argument("--confirm", action="store_true",
                    help="bounce the main tree's agent-kept server anyway")
    up.set_defaults(func=do_up)

    down = sub.add_parser("down", help="stop")
    down.add_argument("--confirm", action="store_true",
                      help="stop the main tree's agent-kept server anyway")
    down.set_defaults(func=do_down)

    rep = sub.add_parser("report", help="read-only state, for `make status`")
    rep.add_argument("--json", action="store_true")
    rep.set_defaults(func=do_report)

    now = sub.add_parser("restart-now", help="let a held auto-restart and build go ahead now")
    now.set_defaults(func=do_restart_now)

    guard = sub.add_parser("guard-foreground",
                           help="refuse a foreground server while the supervisor is up")
    guard.set_defaults(func=do_guard_foreground)

    agent = sub.add_parser("launch-agent", help="start at login (main tree only)")
    agent.add_argument("--remove", action="store_true")
    agent.set_defaults(func=do_launch_agent)

    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 2
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
