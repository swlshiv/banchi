#!/usr/bin/env python3
"""Kill what this session started, and refuse to kill anything else.

WHY THIS EXISTS. Twice in one session on 2026-09-09/10, a session cleaning up dev servers it
had itself launched killed a process belonging to somebody else:

  1. `pkill -f "capture_server.py"` — meant for a scratch server the session had started in a
     worktree. `pkill -f` matches on the WHOLE MACHINE, so it also matched
     `/Users/shivinate/Developer/banchi/server/capture_server.py`: the owner's live capture
     server on :8000 over their real 1,625-card store, the process D138 exists to keep alive.
     The supervisor restored it 25s later and D88 meant the store survived, but any request in
     flight was severed mid-write.
  2. `for p in $(lsof -ti tcp:5439); do kill $p; done` — meant for the session's own Vite
     server. `lsof -ti tcp:PORT` returns every process HOLDING A SOCKET on that port, which
     includes CLIENTS: the second pid was the Claude desktop app's network-service helper.

Neither was a lapse of care. Both commands are the obvious spelling of the intent, and both
have a blast radius that is invisible in the text you type.

THREE SESSION NOTES ALREADY WARNED ABOUT THIS AND IT HAPPENED ANYWAY.
`pkill-f-is-machine-wide.md`, `dont-bounce-the-owners-servers.md` and
`a-pgrep-waiter-matches-itself.md` are all in this project's memory, all written after earlier
instances of the same class. A note that has to be remembered is not a guard — which is this
repo's standing preference everywhere else (D16, D17, D42, and claude-settings decisions/the-janitor-is-one-machine-wide-sweep.md, "The janitor is one machine-wide sweep").

THE RULE THAT MAKES A MECHANICAL GUARD POSSIBLE, and the whole reason this is not a heuristic:
every process an agent session legitimately needs to kill was STARTED BY THAT SESSION and lives
under the checkout it is working in. Everything it must never kill lives somewhere else — the
main checkout's server, another worktree's servers, the desktop app, Chrome. So the question is
not "did you mean this?" but "does the target live under this checkout?", which has an answer.

The guard therefore does not pattern-match intent. It RESOLVES the command's actual targets —
running `pgrep` and `lsof` itself, read-only — and judges each pid. `pkill -f capture_server.py`
is allowed when the only match is yours and refused when it is not, which is the same command
being right on Monday and wrong on Tuesday. That is exactly the fact the text cannot carry.

    scripts/reap.py                   preview everything running under this checkout.
    scripts/reap.py --confirm         stop it.
    scripts/reap.py port:5484 --confirm      whatever holds that port, if it is ours.
    scripts/reap.py match:vite --confirm     whatever `pgrep -f vite` finds, if it is ours.
    scripts/reap.py pid:12345 --confirm      that pid, if it is ours.
    scripts/reap.py --explain pid:12345      why one pid is or is not ours. Presses nothing.
    scripts/reap.py --root PATH       judge against another checkout. Repo-agnostic on purpose.

`scripts/janitor.py` already owns the neighbouring notion — what a FINISHED session left
behind — and this file deliberately does not duplicate it: the janitor sweeps trees, branches and
orphans on its own schedule, this decides one signal at the moment it is sent. What they share is
the reasoning (D138's server is untouchable, liveness is read and never guessed) and, where the
shapes matched, the code was copied with its argument rather than re-derived (`_real`, the
process table, the leader-only `killpg`).

IT IS REPO-AGNOSTIC AND IMPORTS NOTHING FROM THIS TREE, for `janitor.py`'s reason: it can point at
any checkout, and an import from this one would break there.

THERE IS NO PreToolUse HOOK. This file once also judged a Bash `kill` command before it ran. The
owner ruled that mode out (D135); the shared layer's machine-wide-kill rule owns that guard for
Claude Code, so this file only stops what it is asked to stop.

D18: this writes (it signals processes), so it is never on the commit path. Its SELF-TEST is,
and that self-test writes only under `mktemp -d` and signals only processes it spawned there.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Sequence, Set, Tuple


# Every absolute path in a command line, as `ps -o command=` prints argv space-joined. A path
# containing a space cannot be recovered from that, which is why a miss here resolves to
# UNKNOWN — refused — rather than to a guess.
_ABS_PATH_RE = re.compile(r"(/[^\s]+)")

# The verdicts. Only OURS is ever signalled.
OURS = "ours"
OUTSIDE = "outside"
MAIN = "main"
UNKNOWN = "unknown"
GONE = "gone"


class Ran(NamedTuple):
    ok: bool
    out: str
    err: str


def run(args: Sequence[str], cwd: Optional[str] = None) -> Ran:
    """A subprocess, never a shell. Failure is a value here, not an exception."""
    try:
        done = subprocess.run(
            list(args), cwd=cwd, capture_output=True, text=True, check=False, timeout=10
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return Ran(False, "", str(exc))
    return Ran(done.returncode == 0, done.stdout.strip(), done.stderr.strip())


def _real(path: str) -> str:
    """A path in the one spelling every comparison in this file uses.

    Copied from `scripts/janitor.py:_real` with its argument, because the trap is the same one:
    on this machine `/tmp` is `/private/tmp` and `/var` is `/private/var`, so `git` and `lsof`
    answer with the resolved spelling while a `cwd` and a `--root` carry whatever was typed.
    Comparing those as strings judges every target OUTSIDE its own checkout — which here would
    refuse a session every legitimate kill, and is precisely how a guard gets switched off.
    """
    try:
        return os.path.realpath(path)
    except OSError:
        return path


def _under(path: str, root: str) -> bool:
    return bool(root) and (path == root or path.startswith(root + os.sep))


# ------------------------------------------------------------------------- the two checkouts


# A directory that is not a WORKSPACE, and so may never be adopted as a root. Everything a
# person owns lives under one of these, so treating one as "this checkout" clears the whole
# machine in a single step — see `checkout_root` for the measurement that put this list here.
def _too_broad(path: str) -> bool:
    # ONE SET AND ONE TEST, deliberately. The first build had two arms — a fixed list, and a
    # separate check for the home directory and its ancestors — and every case the self-test
    # could pose was caught by EITHER, so removing one arm at a time changed nothing and two
    # mutation arms survived. Redundancy that no test can distinguish is not defence in depth;
    # it is code whose deletion nothing would notice.
    home = _real(str(Path.home()))
    broad = {home, "/", "/Users", "/home", "/tmp", "/private", "/private/tmp", "/private/var",
             "/var", "/usr", "/opt", "/Applications", "/System", "/Library"}
    broad.update(str(parent) for parent in Path(home).parents)   # `/Users`, `/home`, `/`
    return path in broad


def checkout_root(start: str) -> str:
    """The checkout `start` sits in — its git toplevel, or `start` itself when that is a
    workspace. EMPTY when there is no honest answer, and empty means nothing is ours.

    NOT `$PWD` FLAT. A session that runs a command from `app/` is standing in the same checkout
    as one standing at the top, and a server launched from the root would read as OUTSIDE for
    the first and OURS for the second. A guard whose answer depends on which subdirectory you
    happen to be in is a guard that is wrong half the time.

    AND THE FALLBACK MAY NOT BE A DIRECTORY THAT CONTAINS EVERYTHING, which is a hole this file
    shipped with and which only the USER-LEVEL install could expose. Inside a clone
    `git rev-parse` always answers, so the fallback never ran; the moment a user-level hook
    put this hook in the user's own `~/.claude/settings.json` it began firing in directories that
    are not repositories at all. **Measured from `/Users/shivinate` on 2026-09-10**: the fallback
    adopted the home directory as "this checkout", and `pgrep -f capture_server.py` — the exact
    command of incident 1 — resolved the owner's live `:8000` server to **OURS**, because
    `~/Developer/banchi/server/capture_server.py` is under `~`.

    So a root has to be a place work is DONE, not a place work is KEPT. With no such root the
    answer is not a wider guess, it is that this file has nothing to reason with, and `_under`
    already reads an empty root as "nothing is under it" — every target is then refused and the
    hatch is printed, which is the direction every other unknown here resolves in.
    """
    got = run(["git", "rev-parse", "--show-toplevel"], cwd=start)
    if got.ok and got.out:
        return _real(got.out)
    here = _real(start)
    return "" if _too_broad(here) else here


def main_checkout(root: str) -> str:
    """The main working tree of this clone — the one whose `.git` is a directory.

    The main working tree is the one whose `.git` is a directory. From a linked worktree this is a DIFFERENT directory,
    which is what makes incident 1 mechanically detectable rather than a matter of judgement.
    """
    got = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=root)
    return _real(str(Path(got.out).parent)) if got.ok and got.out else ""


def linked_worktrees(root: str) -> List[str]:
    """This clone's LINKED worktrees — every working tree except the one `root` is.

    A LINKED WORKTREE LIVES INSIDE THE MAIN CHECKOUT ON THIS MACHINE, which makes it nested by
    path and separate by every rule this project has: D43 gives it its own store, its own
    `inventory/`, its own derived ports, and `checkout_root` called from inside one answers with
    the worktree rather than with main. So "under this checkout", asked from the main tree, must
    not mean "and everything in `.claude/worktrees/` too" — those are other sessions' checkouts,
    and their servers are other sessions' servers.

    Measured from the main checkout on 2026-09-12: a blanket sweep proposed to stop four
    processes, and ALL FOUR were worktrees' — two capture servers and a supervisor belonging to
    three other trees, one of them holding a live session. Two of the four were already reachable
    before the relative-path arm landed, so this is an older hole that the arm widens rather than
    opens; it is closed here because closing it is what keeps the widening safe.

    Empty from inside a linked worktree, which is correct and not a special case: `git worktree
    list` names every tree, and the only one excluded is `root` itself.
    """
    got = run(["git", "worktree", "list", "--porcelain"], cwd=root)
    if not got.ok:
        return []
    trees = [_real(line[len("worktree "):]) for line in got.out.splitlines()
             if line.startswith("worktree ")]
    return [tree for tree in trees if tree and tree != root and _under(tree, root)]


# ---------------------------------------------------------------------------- the processes


def process_table() -> List[Tuple[int, str]]:
    got = run(["ps", "-axww", "-o", "pid=,command="])
    if not got.ok:
        return []
    rows: List[Tuple[int, str]] = []
    for line in got.out.splitlines():
        head, _, command = line.strip().partition(" ")
        try:
            pid = int(head)
        except ValueError:
            continue
        if command.strip():
            rows.append((pid, command.strip()))
    return rows


def _commands_of(pids: Sequence[int]) -> Dict[int, str]:
    table = dict(process_table())
    return {pid: table.get(pid, "") for pid in pids}


def _parse_lsof_cwd(text: str) -> Dict[int, str]:
    """`lsof -Fpn` output as {pid: cwd}. One parser, because two callers ask `lsof` the same
    question over different pid sets and a second copy of this loop is a second thing to fix."""
    found: Dict[int, str] = {}
    pid: Optional[int] = None
    for line in text.splitlines():
        if line.startswith("p"):
            try:
                pid = int(line[1:])
            except ValueError:
                pid = None
        elif line.startswith("n") and pid is not None:
            found.setdefault(pid, _real(line[1:]))
    return found


def _cwds_of(pids: Sequence[int]) -> Dict[int, str]:
    """Each pid's working directory, for the pids `lsof` will answer about.

    A process launched by a relative path carries no absolute path in its argv at all — `npm`
    and `node` routinely do — so argv alone leaves those UNKNOWN and therefore refused, which
    would refuse a session the Vite server it started. The cwd is what rescues them.

    A pid `lsof` declines to answer about simply does not appear here, and the caller treats a
    pid with no evidence as UNKNOWN. Missing evidence is never read as absence of a problem.
    """
    if not pids:
        return {}
    got = run(["lsof", "-a", "-d", "cwd", "-p", ",".join(str(p) for p in pids), "-Fpn"])
    if not got.ok and not got.out:
        return {}
    return _parse_lsof_cwd(got.out)


def _all_cwds() -> Dict[int, str]:
    """Every process's working directory, in ONE call — 0.1s for 1,458 rows on the rig.

    The blanket sweep cannot name the pids it wants to ask about; that is what makes it the
    blanket sweep. So it reads the whole table and filters, exactly as `pids_under` already
    reads the whole process table and filters.

    An `lsof` that is absent or refuses answers with nothing, and the sweep then falls back to
    argv alone — the behaviour this file shipped with. Degrading is right here for the same
    reason a missing `lsof` leaves a pid UNKNOWN rather than OURS: less evidence never becomes
    more permission.
    """
    got = run(["lsof", "-a", "-d", "cwd", "-Fpn"])
    return _parse_lsof_cwd(got.out) if got.out else {}


def _descendants(roots: Set[int]) -> Set[int]:
    """`roots` and everything below them in the process tree.

    D138's supervisor RE-EXECS itself and replaces its children — twice inside twenty minutes on
    the day `janitor.py` was written — so a child can be running before the pidfile naming it
    has been rewritten. Walking down from the pids the pidfiles DO name closes that window
    without depending on the window being small.
    """
    if not roots:
        return set()
    got = run(["ps", "-axo", "pid=,ppid="])
    if not got.ok:
        return set(roots)
    parent: Dict[int, int] = {}
    for line in got.out.splitlines():
        bits = line.split()
        if len(bits) == 2:
            with contextlib.suppress(ValueError):
                parent[int(bits[0])] = int(bits[1])
    family = set(roots)
    for pid in parent:
        walk, seen = pid, 0
        while walk in parent and seen < 64:
            if walk in family:
                family.add(pid)
                break
            walk = parent[walk]
            seen += 1
    return family


def _ancestors(pid: int) -> Set[int]:
    """`pid` and everything above it in the process tree. `_descendants` pointed the other way.

    THE SWEEP MAY NOT SIGNAL THE SESSION THAT IS RUNNING IT. Once the blanket form places a
    process by its working directory, the session's own chain qualifies: measured in a worktree
    on 2026-09-12, five processes had a cwd under the checkout and THREE of them were the
    session — the Claude Code process, its launcher, and the shell the sweep was typed into.
    Signalling those stops the sweep, the turn and the session, which is a worse outcome than
    the leak this rule exists to close.

    It is the CHAIN and not the whole tree, deliberately. Excluding everything below the top
    ancestor would exclude the servers themselves: a `make server` backgrounded from a session's
    shell is a descendant of that session, and it is exactly what a sweep is for. The residue is
    a SIBLING shell — another tool call running concurrently in the same checkout — which this
    cannot tell from any other process working out of the tree. `make reap` previews by default,
    so that one is seen before it is signalled rather than discovered afterwards.
    """
    got = run(["ps", "-axo", "pid=,ppid="])
    if not got.ok:
        return {pid}
    parent: Dict[int, int] = {}
    for line in got.out.splitlines():
        bits = line.split()
        if len(bits) == 2:
            with contextlib.suppress(ValueError):
                parent[int(bits[0])] = int(bits[1])
    chain = {pid}
    walk, seen = pid, 0
    while walk in parent and seen < 64:
        walk = parent[walk]
        if walk <= 1 or walk in chain:
            break
        chain.add(walk)
        seen += 1
    return chain


def protected_pids(main: str) -> Set[int]:
    """The main checkout's supervisor, its children, and everything below them.

    THIS IS D138 WRITTEN AS A SET OF INTEGERS. `make launch-agent` keeps that process alive at
    login over the owner's real store; it is SUPPOSED to outlive every session, and a session
    standing in the main checkout would otherwise find it under its own root and judge it fair
    game. `scripts/serve.py` records the pid of each child it starts under `.serve/*.pid`, so
    the answer is on disk and does not have to be inferred from a command line.

    A pid here is refused even when it IS under this checkout, which is the one place this file
    overrules its own rule. The sanctioned way to stop that server is `make down ARGS=--confirm`,
    which drains rather than severing a write in flight — the refusal names it.
    """
    if not main:
        return set()
    roots: Set[int] = set()
    for marker in sorted((Path(main) / ".serve").glob("*.pid")):
        try:
            record = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        pid = record.get("pid")
        if isinstance(pid, int):
            with contextlib.suppress(OSError):
                os.kill(pid, 0)
                roots.add(pid)
    return _descendants(roots)


# --------------------------------------------------------------------------- session ownership
#
# D127 answers "is this pid under this checkout". IT SAYS NOTHING ABOUT WHICH SESSION, because
# D43's premise was that one checkout holds one session — every process a session needs to kill
# is under ITS checkout, and everything it must not kill is under somebody else's. THE 2026-09-27
# INCIDENT BROKE THAT PREMISE: an agent's own worktree vanished, it carried on inside ANOTHER
# session's worktree, and `make reap ARGS=--confirm` there stopped that session's own
# `scripts/revert-audit.py` pre-push check along with everything else it found. Two sessions CAN
# stand in one checkout, so "under the checkout" is no longer a fine enough question, and this
# section answers the finer one: under the checkout AND started by THIS session.
#
# THE OWNER'S OWN SKETCH — AN ENV VAR, READ BACK WITH `ps -E`/`ps eww` ON A PID THIS FILE DID NOT
# START — WAS MEASURED AND FOUND FALSE ON THIS MACHINE. `ps eww -p <pid>` prints no environment
# column at all for a process this session did not invoke `ps` from directly, root or not
# (macOS 26, Darwin 27.0.0) — a real `subprocess.Popen` child carrying a marker in its own
# environment came back with nothing readable. So an owner tag cannot be read back from the
# process table after the fact, whatever the sketch assumed about an older macOS.
#
# WHAT WORKS INSTEAD NEEDED NO NEW PRIMITIVE, ONLY THIS FILE'S OWN PATTERN ONE REGISTER DOWN.
# `protected_pids` above already solves this exact shape for D138's one supervisor: a marker FILE
# under `.serve/`, holding a pid, walked DOWN with `_descendants` to reach children the marker was
# written before. `scripts/reap_mark.py` generalises it from "the one supervisor" to "whichever
# session's launcher wrote it" — one JSON file per launched root under `.serve/owners/`, and this
# reads the whole directory rather than one fixed name. See that file's own docstring for why the
# mark is written from the SAME shell that becomes, or stays the parent of, the real process —
# a sibling Make recipe line would record a pid already gone by the time anyone reads it.
#
# THE OWNER IS `CLAUDE_CODE_SESSION_ID` — A PRIMITIVE THAT ALREADY EXISTS AND ALREADY PROPAGATES.
# Every child of a Claude Code session inherits it by ordinary fork/exec, which is not the
# `ps -E` read-back the sketch assumed and which this file measured does not work. It answers
# WHICH session; D305's Bash-wrapper argv fragment only ever answered ANY session, because no
# per-session id existed on this machine when D305 was written. This does not replace that
# fragment — it answers a question D305 never asked.
_OWNER_MARKS_DIRNAME = os.path.join(".serve", "owners")


def caller_id() -> str:
    """This process's own session id, or "" when it has none — a bare terminal, a CI runner, or
    a Claude Code version that has not shipped this env var. An empty id matches no tag, ever
    (see `_ownership_verdict`): the direction of every unknown in this file is refusal, never a
    guess that an empty caller and an empty owner are somehow the same session."""
    return os.environ.get("CLAUDE_CODE_SESSION_ID", "")


def is_top_level_caller() -> bool:
    """Is THIS process the orchestrator — the session a person is directly driving — rather than
    a subagent doing bounded work in a lane?

    MEASURED, NOT ASSUMED, on a real spawned subagent (this file's own author, while building
    this section): Claude Code sets `CLAUDE_CODE_CHILD_SESSION=1` on a subagent and leaves it
    unset on the session a person types into, and `CLAUDE_CODE_HOST_SESSION_ID` corroborates it
    — on a subagent it names the ORCHESTRATOR's own session id, which differs from
    `CLAUDE_CODE_SESSION_ID` (this process's own); a top-level session has nothing above it to
    name, so the host id is absent or equal to its own.

    THE DEFAULT IS THE NARROW READING. Absence of the child-session marker is not proof of the
    top level — a bare terminal, CI, or a future Claude Code build that spells this differently
    all read that way too — so this returns true only when EVERY signal available agrees. A
    false "narrow" costs an orchestrator one refused blanket sweep it can still target
    explicitly; a false "top level" is the incident this section exists to close.
    """
    if os.environ.get("CLAUDE_CODE_CHILD_SESSION") == "1":
        return False
    session = caller_id()
    if not session:
        return False  # nothing to be a top-level SESSION about
    host = os.environ.get("CLAUDE_CODE_HOST_SESSION_ID", "")
    return not host or host == session


def proc_start_epoch(pid: int) -> Optional[float]:
    """When the OS says `pid` started, in epoch seconds, or None if that cannot be read.

    COPIED FROM `janitor.py:_proc_start`, WITH ITS ARGUMENT: `ps -o lstart=` renders in LOCAL
    time and `startedAt` is written in the same local `time.mktime` space, so the two compare
    directly. D305's own entry records the trap in the other direction — comparing a UTC
    string against a local one read every session as five hours stale — and the fix there was
    the same one taken here: pick ONE space and never let a raw string cross into it unparsed.
    """
    got = run(["ps", "-o", "lstart=", "-p", str(pid)])
    if not got.ok or not got.out.strip():
        return None
    try:
        return time.mktime(time.strptime(got.out.strip()))
    except (ValueError, OverflowError):
        return None


def _read_owner_marks(root: str) -> Dict[int, str]:
    """pid -> the session id recorded for its launched root, walked down to every descendant.

    Reads every `.serve/owners/*.json` `scripts/reap_mark.py` (or `serve.py:do_up`, for the
    one launcher that cannot mark itself — see that file's own note) left behind, and walks
    `_descendants` from each surviving one to cover children spawned after the mark was
    written (`make dev`'s Vite, `make design-check`'s Playwright).

    A MARK NAMES A PROCESS, NOT A PID, AND A PID IS REUSED. `os.kill(pid, 0)` alone cannot
    tell today's occupant of a number from the one the mark was written about — the exact gap
    the 2026-09-27 review found: a mark left behind by a process that has since exited reads
    as "alive" the moment some unrelated later process is handed the same pid by the OS. So
    every mark also carries `startedAt`, the marked pid's own process-start time, read at
    WRITE time; a live pid whose CURRENT start time does not match is not the process the mark
    was about, and is treated exactly like the mark was never written — MISSING EVIDENCE IS
    NEVER A GUESS, the same rule `verdict_for` already keeps for a target it cannot place.

    A STALE OR MISMATCHED MARK IS DELETED HERE, on the read that discovers it, rather than
    left to keep answering the same wrong question on every later read. `reap.py` already
    walks this whole directory each time it is asked; nothing else ever will.
    """
    marks: Dict[int, str] = {}
    if not root:
        return marks
    owners_dir = Path(root) / _OWNER_MARKS_DIRNAME
    if not owners_dir.is_dir():
        return marks
    roots: Dict[int, str] = {}
    for marker in sorted(owners_dir.glob("*.json")):
        try:
            record = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        pid = record.get("pid")
        owner = record.get("owner")
        started = record.get("startedAt")
        valid = isinstance(pid, int) and isinstance(owner, str)
        current = False
        if valid:
            with contextlib.suppress(OSError):
                os.kill(pid, 0)
                # A TOLERANCE OF FIVE SECONDS, NOT JANITOR.PY'S 120: that entry's record is
                # written by a session sometime after the process it describes already
                # started, so its gap is real and can be minutes wide. This mark is written
                # by `write_mark` in the same breath it resolves `pid`, against the same `ps`
                # this reads back — the only drift possible is `ps`'s own one-second rounding.
                actual = proc_start_epoch(pid)
                current = (isinstance(started, (int, float)) and actual is not None
                           and abs(actual - started) <= 5.0)
        if current:
            roots[pid] = owner
        else:
            # Dead, reused, or a record this file cannot trust — never guessed into OURS,
            # and removed so the next read is not answering this same question again.
            with contextlib.suppress(OSError):
                marker.unlink()
    for root_pid, owner in roots.items():
        for descendant in _descendants({root_pid}):
            # First writer wins on a genuine collision. The ordinary case is disjoint trees —
            # one live server per marked root — and this file has no way to prefer one claim
            # over another when it is not, so it does not pretend to.
            marks.setdefault(descendant, owner)
    return marks


def _ownership_verdict(pid: int, owner_map: Dict[int, str], caller: str,
                        explicit: bool, top_level: bool) -> Tuple[bool, str]:
    """May THIS caller stop `pid`, given who marked it? Returns (allowed, why).

    THE ORCHESTRATOR'S BLANKET SWEEP IS UNTOUCHED, ON THE OWNER'S OWN WORD, 2026-09-27: "Blanket
    for the orchestrator and limited to its own tagged processes for an agent." So `make reap
    ARGS=--confirm` with no target named, run by the top-level session, is exactly D127's
    original behaviour — the checkout, minus the caller's own chain — with NO ownership check at
    all, tagged-by-another included. That is a deliberate, informed gap: it does not close the
    exact incident if the wandering session had been the orchestrator itself rather than a
    subagent, and this file's own header and the amendment on D127 both say so rather than
    burying it in this one `if`.

    EVERY OTHER CASE IS NARROWED, IN THE ORDER THAT MATTERS:

    1. Tagged with the caller's OWN id — always allowed. The ordinary case: a session stopping
       the server it just started.
    2. Tagged with a DIFFERENT, non-empty id — never allowed. Naming a pid on purpose does not
       un-own it, and D127's own asymmetry says a false refusal costs one sentence where a false
       permission costs somebody their process.
    3. Untagged (no mark, or a mark with an empty owner — started before this change, by hand,
       or by a launcher run outside a Claude Code session) and NAMED EXPLICITLY (`pid:`, `port:`
       or `match:`) — allowed. The caller pointed at exactly this process; that is the same act
       of judgement `pid:`/`port:`/`match:` already stood for before ownership existed.
    4. Untagged and reached only by a subagent's BLANKET sweep (no target named) — refused. THE
       INCIDENT ITSELF: a subagent that wandered into the wrong checkout and ran a bare
       `--confirm` must not clear everything it finds there merely because none of it carries a
       tag yet (every process started before this change is exactly that).
    """
    if not explicit and top_level:
        return True, "the orchestrator's blanket sweep covers the checkout (D127, unchanged)"
    owner = owner_map.get(pid, "")
    if owner and caller and owner == caller:
        return True, "started by this session"
    if owner and owner != caller:
        return False, "owned by another session ({0})".format(owner)
    if explicit:
        return True, "untagged, named explicitly"
    return False, ("untagged; a subagent's blanket sweep never stops an untagged process — "
                    "name it directly with pid:/port:/match: to stop it")


# ------------------------------------------------------------------------------- the verdict


class Target(NamedTuple):
    pid: int
    verdict: str
    command: str
    where: str    # the path the verdict was reached on, or "" when there was none


def verdict_for(pids: Sequence[int], root: str, main: str) -> List[Target]:
    """The one predicate. Both faces of this file ask it and nothing else decides a signal.

    THE ORDER MATTERS AND THE DEFAULT IS REFUSAL. A protected pid loses before anything else is
    read; a pid with no readable evidence is UNKNOWN and therefore refused, never allowed on the
    strength of not having been disproved. `janitor.py:_same_process` takes the same direction
    for the same reason — a false refusal costs a session one extra sentence, a false permission
    costs the owner a process they were using.
    """
    guarded = protected_pids(main)
    nested = linked_worktrees(root) if root else []
    live = [pid for pid in dict.fromkeys(pids) if pid > 0]
    commands = _commands_of(live)
    cwds = _cwds_of(live)
    out: List[Target] = []
    for pid in live:
        command = commands.get(pid, "")
        if pid in guarded:
            out.append(Target(pid, MAIN, command, main))
            continue
        if not command and pid not in cwds:
            # Gone between the resolve and now. There is nothing to judge and nothing left to
            # kill, and refusing a corpse would teach a session that the guard fires at random.
            # GONE is separated from UNKNOWN for exactly that reason: UNKNOWN is a live process
            # this file could not place, which is a refusal.
            out.append(Target(pid, GONE, "", ""))
            continue
        argv_paths = [_real(raw) for raw in _ABS_PATH_RE.findall(command)]
        here = cwds.get(pid, "")
        seen = argv_paths + ([here] if here else [])
        tree = _nested_tree(command, here, nested)
        if tree:
            out.append(Target(pid, OUTSIDE, command, tree))
            continue
        inside = next((path for path in seen if _under(path, root)), "")
        if inside:
            out.append(Target(pid, OURS, command, inside))
            continue
        if not seen:
            out.append(Target(pid, UNKNOWN, command, ""))
            continue
        # WHICH PATH THE REFUSAL QUOTES IS THE WHOLE VALUE OF THE REFUSAL. Every interpreted
        # process carries its INTERPRETER's absolute path first in argv — `/Library/.../Python`
        # — and quoting that says nothing about whose process it is. The main checkout beats
        # everything (it names D138 outright), then the cwd, then the LAST argv path, which for
        # `python3 /a/b/server.py` is the script rather than the interpreter.
        elsewhere = next((path for path in seen if _under(path, main)), "") if main else ""
        out.append(Target(pid, OUTSIDE, command,
                          elsewhere or here or (argv_paths[-1] if argv_paths else "")))
    return out


# -------------------------------------------------------------------- resolving what to kill


def pids_for_port(port: int) -> List[int]:
    """Everything holding a socket on `port` — LISTENERS AND CLIENTS ALIKE, which is the point.

    This is incident 2 in one function. `lsof -ti tcp:5439` is the obvious way to find "my dev
    server", and it is not what it returns: on 2026-09-10 the second pid was the Claude desktop
    app's network-service helper, which had merely connected to the page. The guard does not
    narrow this to listeners — narrowing would hide the very pid that needs judging. It resolves
    the same set the operator's command would have signalled, and refuses on the outsider.
    """
    got = run(["lsof", "-ti", "tcp:{0}".format(port)])
    return _ints(got.out)


def pids_for_pattern(pattern: str, full: bool = True) -> List[int]:
    got = run(["pgrep", "-f", pattern] if full else ["pgrep", pattern])
    return _ints(got.out)


def pids_for_name(name: str) -> List[int]:
    return _ints(run(["pgrep", "-x", name]).out)


def _ints(text: str) -> List[int]:
    found: List[int] = []
    for token in text.split():
        with contextlib.suppress(ValueError):
            found.append(int(token))
    return found


class Sweep(NamedTuple):
    pids: List[int]
    skipped: List[Tuple[int, str]]    # pid and why, printed rather than dropped in silence


def _placed_under(command: str, cwd: str, root: str) -> bool:
    """Does this process run code out of `root`? Two arms, and the second one is the fix.

    ARM ONE — an ABSOLUTE path in argv under the root. What this file shipped with, unchanged,
    and it stands on its own: a process can run this checkout's code from anywhere, and one
    whose script has since been DELETED still names it. Requiring existence would drop both.

    ARM TWO — a RELATIVE token in argv that, resolved against the process's own working
    directory, names an existing FILE under the root. This is the arm that was missing, and
    `make server` is the whole of why it is needed: the Makefile runs
    `$(PYTHON) server/capture_server.py`, `$(PYTHON)` is `.venv/bin/python`, and neither token
    is absolute — so the command line of a live capture server carries nothing under any
    checkout at all.

    "AN EXISTING FILE" IS THE WHOLE OF ARM TWO'S PRECISION, AND BOTH HALVES WERE MEASURED ON THE
    RIG'S OWN PROCESS TABLE ON 2026-09-12. `ps -o command=` prints argv space-joined, so a word
    is not a path just because it looks like one:

      * without EXISTENCE, the redirection inside a `zsh -c` script arrives as the word
        `2>/dev/null`, joins onto any working directory, and places every shell in the tree —
        it selected the Claude Code session itself and the sweep's own shell.
      * without FILE, the bare word `server` in `make server` resolves to the package DIRECTORY
        and places `make`, the shell around it, and anything else merely working in the tree.

    With both, the same table yields one process per real server and nothing else. A token is
    tried whether or not it holds a `/`, because a script run by its bare name in its own
    directory is as ordinary as one run by a path — and that is what the self-test's own subject
    is, so requiring a separator made the arm miss its own fixture.

    A FLAG IS NOT SKIPPED BY NAME, and that is not an oversight. An early build passed over any
    token starting with `-`; every mutation of that arm survived, because `<root>/-v` and
    `<root>/--shard=1/3` are not files and the test above already rejects them. This file's own
    `_too_broad` makes the ruling for cases like it: redundancy no test can distinguish is not
    defence in depth, it is code whose deletion nothing would notice.

    THE COST IS A DELETED SCRIPT, and arm one is why that is affordable: a process whose file has
    since been removed is still placed when its argv names it absolutely, and `scripts/janitor.py`
    owns the deleted-script class outright as its Tier 1.
    """
    for raw in _ABS_PATH_RE.findall(command):
        if _under(_real(raw), root):
            return True
    if not cwd:
        return False
    for token in command.split():
        if token.startswith("/"):
            continue
        joined = _real(os.path.join(cwd, token))
        if _under(joined, root) and os.path.isfile(joined):
            return True
    return False


def _nested_tree(command: str, cwd: str, nested: Sequence[str]) -> str:
    """The nested worktree this process runs in or out of, or "". A nested worktree is another
    checkout, so one path inside it places the process there, for a sweep and a named stop alike.
    """
    return next(
        (tree for tree in nested if _under(cwd, tree) or _placed_under(command, cwd, tree)), ""
    )


def pids_under(root: str, mine: int) -> Sweep:
    """Everything running out of this checkout. `servers_under` in janitor.py, by pid.

    THE BLANKET FORM COULD NOT SEE A PROCESS LAUNCHED BY A RELATIVE PATH, AND THAT IS THE WHOLE
    DEFECT. `verdict_for` places a pid by an argv path under the root OR by a working directory
    under it, and says in as many words why the second arm is there — `npm` and `node` routinely
    carry no absolute path at all. This resolver read argv alone, so it could only ever offer the
    verdict the pids the verdict's FIRST arm would have caught, and every process the second arm
    exists for was invisible to the sweep.

    MEASURED IN A WORKTREE ON 2026-09-12, with a live capture server on that tree's own derived
    port: `make reap` resolved **0 processes** and printed `nothing to stop`, while
    `make reap ARGS=port:8235` resolved the same pid and judged it OURS. Three orphaned
    `capture_server.py` from three different trees were running on the machine at that moment,
    which is what the miss leaves behind. `make dev` was resolved throughout, because npm writes
    its argv absolutely — so the gap presented as "reap sees Vite and not Python", which reads
    like a carve-out and is not one.

    IT IS NOT D138'S CARVE-OUT, and that was established before anything here was changed.
    `protected_pids` globs `<main checkout>/.serve/*.pid` and nothing else; from a worktree it
    spares the main tree's supervisor and its children, correctly, and has nothing to say about
    a worktree's own server. The same measurement confirms it from both sides: the main
    checkout's live server judged MAIN, this worktree's judged OURS the moment it was named.

    AND THE SWEEP DOES NOT SIGNAL THE SESSION RUNNING IT. That hazard is older than this fix and
    reachable from the main checkout today: an agent's shell carries an absolute `cd` into the
    checkout in its own argv, so arm one already places it, and a bare `--confirm` would stop the
    shell the sweep was typed into. `_ancestors` is what keeps that from happening, and the
    skipped pids are printed rather than dropped in silence.
    """
    family = _ancestors(mine)
    nested = linked_worktrees(root)
    cwds = _all_cwds()
    found: List[int] = []
    skipped: List[Tuple[int, str]] = []
    for pid, command in process_table():
        if pid == mine:
            continue
        cwd = cwds.get(pid, "")
        if not _placed_under(command, cwd, root):
            continue
        if pid in family:
            skipped.append((pid, "this session's own chain"))
            continue
        tree = _nested_tree(command, cwd, nested)
        if tree:
            skipped.append((pid, "another checkout of this clone: {0}".format(tree)))
            continue
        found.append(pid)
    return Sweep(found, skipped)


# ------------------------------------------------------------------------------ the refusals

_REFUSED = {
    MAIN: "the main checkout's own server (D138) — it is the owner's product, kept alive at "
          "login, over their real store",
    OUTSIDE: "outside this checkout",
    UNKNOWN: "not placeable — no absolute path in its argv and no readable cwd",
}


def _short(command: str, width: int = 96) -> str:
    """A long command line, ELIDED IN THE MIDDLE rather than at the end.

    Trimming the tail is the obvious spelling and it hides the only informative part: every
    interpreted process starts with its interpreter's long absolute path, so
    `python3 /Library/…/Python3.framework/…/Python /a/b/listen.py` truncates to the framework
    and never reaches `listen.py`. The refusal exists to tell you WHICH process it means.
    """
    if len(command) <= width:
        return command
    head = (width - 3) // 3
    return command[:head] + "…" + command[-(width - 3 - head):]


# -------------------------------------------------------------------------------- the reaper


def _targets_from_args(specs: Sequence[str], root: str, mine: int) -> Tuple[List[int], List[str]]:
    pids: List[int] = []
    how: List[str] = []
    for spec in specs:
        kind, _, value = spec.partition(":")
        if not value:
            kind, value = "match", spec
        if kind == "pid":
            pids.extend(_ints(value))
            how.append("pid {0}".format(value))
        elif kind == "port":
            found = pids_for_port(int(value)) if value.isdigit() else []
            pids.extend(found)
            how.append("port {0} -> {1} process(es)".format(value, len(found)))
        elif kind == "match":
            found = pids_for_pattern(value)
            pids.extend(found)
            how.append("pgrep -f {0} -> {1} process(es)".format(value, len(found)))
        else:
            how.append("unknown target `{0}` — use pid:, port: or match:".format(spec))
    if not specs:
        sweep = pids_under(root, mine)
        pids = sweep.pids
        how.append("everything running under this checkout -> {0} process(es)".format(len(pids)))
        # SAY WHAT IS BEING PASSED OVER. A sweep that silently omits something is the defect
        # this resolver had, one register up: each of these is skipped for a real reason, and a
        # reader who is not told cannot tell a reason from the process not having been seen.
        for reason in sorted({why for _, why in sweep.skipped}):
            these = sorted(pid for pid, why in sweep.skipped if why == reason)
            how.append("skipped {0} — {1}: {2}".format(
                len(these), reason, ", ".join(str(p) for p in these)))
    return pids, how


def reap(specs: Sequence[str], root: str, main: str, confirm: bool) -> int:
    """Signal what is ours and owned by this session; report, in full, what is not.

    THE REFUSALS ARE PRINTED RATHER THAN SWALLOWED, and that is the difference between this and
    a `pkill` that quietly does the right thing on a good day. A session that asked for a port
    and got one kill and one refusal has learned the thing the incident had to teach.

    OWNERSHIP NARROWS `OURS`, IT NEVER WIDENS IT. A pid still has to be under this checkout
    first (`verdict_for`, unchanged) — this only decides which of THOSE this particular caller
    may actually stop. See `_ownership_verdict` for the four cases, and its own docstring for
    the 2026-09-27 narrowing: a bare `--confirm` (no target named) is the orchestrator's full
    checkout sweep exactly as D127 built it, and a subagent's own tag alone otherwise.
    """
    mine = os.getpid()
    pids, how = _targets_from_args(specs, root, mine)
    pids = [pid for pid in dict.fromkeys(pids) if pid != mine]
    targets = verdict_for(pids, root, main)
    owner_map = _read_owner_marks(root)
    caller = caller_id()
    explicit = bool(specs)
    top_level = is_top_level_caller()

    print("reap — this checkout is {0}".format(
        root or "NOWHERE: {0} is not a workspace, so nothing here is ours".format(os.getcwd())))
    for note in how:
        print("  resolved: {0}".format(note))
    print("  caller: {0}, {1}".format(
        "session {0}".format(caller) if caller else "no session id",
        "orchestrator (blanket sweep unrestricted)" if top_level else "subagent (tag-only "
        "blanket sweep)"))
    print("")

    ours_all = [t for t in targets if t.verdict == OURS]
    killable = []
    owner_blocked = []
    for target in ours_all:
        allowed, reason = _ownership_verdict(target.pid, owner_map, caller, explicit, top_level)
        (killable if allowed else owner_blocked).append((target, reason))
    refused = [t for t in targets if t.verdict in (MAIN, OUTSIDE, UNKNOWN)]

    for target, reason in killable:
        print("  {0}  pid {1}  {2}".format(
            "stopped   " if confirm else "would stop", target.pid, _short(target.command)))
        print("              {0}".format(target.where))
        print("              {0}".format(reason))
        if confirm:
            # THE GROUP ONLY WHEN THIS PROCESS LEADS IT — `janitor.py`'s rule, and its argument
            # applies unchanged: a supervisor's children should go with it, and `serve.py`
            # starts every one `start_new_session=True` so each IS its own leader; a process
            # that is merely a MEMBER of somebody else's group would have that whole group
            # signalled on its behalf, which is a stranger's shell and everything in it.
            with contextlib.suppress(OSError):
                if os.getpgid(target.pid) == target.pid:
                    os.killpg(target.pid, signal.SIGTERM)
                else:
                    os.kill(target.pid, signal.SIGTERM)
    for target, reason in owner_blocked:
        print("  REFUSED     pid {0}  {1}".format(target.pid, _short(target.command)))
        print("              {0}".format(reason))
        if target.where:
            print("              {0}".format(target.where))
    for target in refused:
        print("  REFUSED     pid {0}  {1}".format(target.pid, _short(target.command)))
        print("              {0}".format(_REFUSED[target.verdict]))
        if target.where:
            print("              {0}".format(target.where))
    if not killable and not owner_blocked and not refused:
        print("  nothing to stop.")
    print("")
    if killable and not confirm:
        print("  --confirm to stop the {0} above.".format(len(killable)))
        return 1
    return 0


def explain(specs: Sequence[str], root: str, main: str) -> int:
    mine = os.getpid()
    pids, _ = _targets_from_args(specs, root, mine)
    owner_map = _read_owner_marks(root)
    caller = caller_id()
    explicit = bool(specs)
    top_level = is_top_level_caller()
    for target in verdict_for(pids, root, main):
        print("pid {0}  {1}".format(target.pid, target.verdict.upper()))
        print("  {0}".format(_short(target.command) or "(gone)"))
        print("  {0}".format(target.where or "no path this file could place"))
        if target.verdict == OURS:
            allowed, reason = _ownership_verdict(target.pid, owner_map, caller, explicit,
                                                  top_level)
            print("  {0} — {1}".format("KILLABLE" if allowed else "OWNERSHIP-BLOCKED", reason))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="reap",
        description="Stop what this session started, and refuse to stop anything else.",
    )
    parser.add_argument("targets", nargs="*", metavar="TARGET",
                        help="pid:N, port:N or match:SUBSTRING. Omit for everything running "
                             "under this checkout.")
    parser.add_argument("--confirm", action="store_true",
                        help="actually signal. Without it this previews and presses nothing.")
    parser.add_argument("--explain", action="store_true",
                        help="say why each target is or is not ours. Presses nothing.")
    parser.add_argument("--root", default="",
                        help="judge against this checkout instead of the current directory.")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    root = _real(args.root) if args.root else checkout_root(os.getcwd())
    main_tree = main_checkout(root)
    if args.explain:
        return explain(args.targets, root, main_tree)
    return reap(args.targets, root, main_tree, args.confirm)


if __name__ == "__main__":
    sys.exit(main())
