#!/usr/bin/env python3
"""Refuse three shell mistakes this repo has already made and paid for.

EVERY CLAUSE HERE HAS AN INCIDENT BEHIND IT, and not one of them was a lapse of care: each
was a rule somebody had already written down, in a memory file or in CLAUDE.md, and then
broken by a session that had read it. That is not a reason to write the rule again; it is
what D171 rules a rule IS. A rule is read once, at the start, and then competes with the
work. So these three are mechanical. Their numbers are stable ids: 1 (`git checkout <path>`),
3 (`gh api -f`), 4 (`ln -s` over a path), 6 (`git push`), 7 (`git stash`) and 8 (`git reset --hard`)
are retired on the owner's word, and nothing renumbers.

CLAUDE CODE RUNS EVERY CLAUSE HERE, with no skip. The shared layer's guard
(`claude-settings/hooks/guard.py`, rule 1, shared-tree) owns the checkout, stash and reset
refusals, so those three clauses are gone from this script (D135). Clause 6 (`git push`) is
gone too: the shared push-stray-branch ask (`plain-push-asks`) asks on a bare or `HEAD` stray
push; a `-u` push of the branch's own name is silent there.

    2. A write outside the checkout this session is standing in
       2026-09-06: an absolute-path `cd` prefix wrote ~1,500 lines into the owner's MAIN
       checkout, on `main`, for most of a session — and `make launch-agent`'s supervisor
       hot-reloaded that uncommitted branch code into their live `:8000` capture server
       repeatedly while they were using the app over their real store.

    5. A polling loop
       2026-09-12, twice. A session that had read the rule four days earlier wrote
       `until ! pgrep -f 'scratchpad/drive.sh'`, whose `pgrep -f` matched the loop's own
       command line, so the condition was never false and the work chained after it never
       ran. The same day a backgrounded `while`/`sleep` merge driver ran 119 rounds over
       3h58m — across a compaction — racing the session's own merges. Nothing in this repo
       could see it: `make janitor` reads a live process as live, and `make reap` acts only
       when asked. A human noticed it in their UI.

    9. A command that waits for minutes and NARRATES while it does, piped into `tail` or
       redirected away
       2026-09-20. `make merge` pushes a claim commit and waits for that commit's checks;
       `checks.yml` takes four to five minutes, measured across 12 consecutive runs the same
       day, and the wait prints a line a minute saying what it is waiting on. Sessions
       habitually type `… 2>&1 | tail -18`, which block-buffers that heartbeat and then keeps
       only the end of it, so five to twenty minutes of correct waiting is indistinguishable
       from a hang. One session did it twice in an evening while knowing better, and other
       sessions reached the same wrong conclusion about the same working merge. The parent
       rule "never discard a command's output" already covers this in spirit — but a pipe to
       `tail` does not READ as discarding, which is why the rule alone stopped nobody.
       THIS ONE CLAUSE DOES NOT RESOLVE ITS SUBJECT FROM THE SYSTEM and says so in its own
       section: whether a command blocks and narrates is not a question the filesystem or the
       process table can answer in advance, so the roster is named, short, per-incident, and
       reconciled by the self-test against the heartbeat constant in the file that runs it.

AND ONE ASK, which is no refusal and has no hatch: `make up`, `make down` and `make restart-now`
over the checkout that holds the live store are the owner's call. `server_ask` holds it.

THE STANDARD IS D127'S (THE RETIRED `reap.py` HOOK) AND IT IS NOT NEGOTIABLE HERE EITHER:

    a broken GUARD fails OPEN — any parse error, any bug here, an unreadable payload, a
                                missing `git`: exit 0 and refuse nothing
    an unreadable TARGET fails CLOSED — but only where "unreadable" is this file being right
                                that it does not know AND the harm is unrecoverable, which is
                                true of none of these three: two of them RESOLVE
                                their subject and clause 9 names a roster of two, and a subject
                                a clause cannot resolve is a command it has no opinion about

RESOLUTION, NEVER SPELLING, wherever the question has a real answer. A write is right or
wrong by the checkout it lands in, and only the filesystem can say which. That is reap.py's
whole argument, applied to two more commands — and clause 9, which cannot be resolved that way, argues its own roster instead of
pretending otherwise.

FALSE POSITIVES ARE THE ONLY WAY A GUARD LIKE THIS DIES, and it dies silently — the hatch
goes into a shell profile and nobody ever sees the refusal again. So every clause is narrow on
purpose, every legitimate shape this repo actually types is pinned as PASSING in
`scripts/guard-shell-selftest.sh`, and each is RUN there before it is scored, because a case
that is secretly a typo passes for the wrong reason.

THREE CLAUSES, THREE HATCHES, AND THAT IS DELIBERATE. One switch for the whole hook would mean
disarming the tree clause in order to pipe one merge, which is how a guard
stops being one. Each refusal prints only its own, each is honoured in the environment and
inline, and all three are documented in CLAUDE.md (`make docs-audit`'s `env names` row refuses
a variable the code reads and no markdown names).

    scripts/guard-shell.py --hook            the PreToolUse hook. Payload on stdin.
    scripts/guard-shell.py --explain CMD     the verdict for one command. Presses nothing.
    scripts/guard-shell.py --explain-write PATH   the verdict for one write target.

D18: this writes nothing and signals nothing, so it could gate a commit — but it is a hook
rather than a check, and its SELF-TEST is what `make check` runs.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import List, NamedTuple, Optional, Sequence, Set, Tuple

# THE PARSER IS SHARED WITH `scripts/silent-write-guard.py`, and the import is guarded because
# a guard that cannot load its parser has no opinion rather than an objection. Without this
# the module would raise at import time, and an exit code that is neither 0 nor 2 is a
# harness-defined behaviour this file should not be relying on.
try:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import shell_parse
except Exception:                                             # noqa: BLE001 — fail open
    shell_parse = None                                        # type: ignore[assignment]
try:
    import refusal_log                                        # the one refusal log
except Exception:                                             # noqa: BLE001 — fail open
    refusal_log = None                                        # type: ignore[assignment]


# ----------------------------------------------------------------------------- the clauses
#
# DECLARED, because three clauses each with their own hatch is three names a reader has to be
# able to find. The selftest reads this table so a clause added without a hatch, or a hatch
# named in one place and printed in another, is a failing case rather than a silent hole.

class Clause(NamedTuple):
    name: str
    hatch: str
    rule: str


CLAUSES = (
    Clause("tree", "BANCHI_TREE",
           "never write outside the checkout this session is standing in, and never `cd` "
           "into another one"),
    Clause("wait", "BANCHI_WAIT",
           "never poll in a loop — background the work and take its notification"),
    Clause("narrate", "BANCHI_NARRATE",
           "never hide the heartbeat of a command that waits for minutes — let its output "
           "reach the session as it happens"),
)

HATCH = {clause.name: clause.hatch for clause in CLAUSES}


class Refusal(NamedTuple):
    clause: str
    lines: List[str]        # the body; the heading and the hatch are added by `render`
    heading: str


class Verdict(NamedTuple):
    refusals: List[Refusal]
    notes: List[str]        # printed, exit 0 — what this file looked at and could not read


def _off(clause: str, command: str) -> bool:
    """Whether this clause's hatch is set, in either form: environment or inline."""
    name = HATCH[clause]
    return os.environ.get(name) == "off" or name in _hatches_set(command)


# ---------------------------------------------------------------------- the hatch log
#
# EVERY `BANCHI_<NAME>=off` A COMMAND SETS IS LOGGED (D179), because a hatch that lifts a
# guard prints nothing while it does. One line per name, tab-separated: time, hatch, checkout,
# branch, the first 120 characters of the command. The file lives in git's common dir, so every
# worktree of this clone writes one log; `scripts/status.py` reads it back through
# `recent_hatch_uses`. LOG ONLY: no verdict reads it, and any error here is swallowed.

HATCH_LOG = "banchi-hatches.log"
# `$V=off` (a variable naming the switch) counts as a setting too: the name is unknowable here.
_HATCH_TOKEN = re.compile(r"^(?:(BANCHI_[A-Z0-9_]+)|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)=\$?off$")
UNRESOLVED = "BANCHI_(unresolved)"

# Words that run or carry another command, so the assignment after them reaches that command's
# environment: the wrappers shell_parse already knows, plus the ones that SET one.
_CARRIERS = set(shell_parse.COMMAND_WRAPPERS if shell_parse else ()) | {
    "declare", "typeset", "export", "local", "readonly"}
_KEYWORDS = set(shell_parse.LOOP_KEYWORDS if shell_parse else ())
_MAKES = {"make", "gmake"}
_HEREDOC_BODY = re.compile(
    r"<<-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n(.*?)\n[ \t]*\2[ \t]*(?:\n|$)", re.S)
_SUBSTITUTION = re.compile(r"`([^`]*)`|\$\(([^()]*)\)")


def _named(match: "re.Match[str]") -> str:
    return match.group(1) or UNRESOLVED


def _scan_stage(argv: Sequence[str]) -> Set[str]:
    """Names set by one simple command: its prefix region, an `eval` string, `env -S`, and a
    `make` command line (make exports command-line variables to its recipes)."""
    names: Set[str] = set()
    after_flag = False
    index = 0
    while index < len(argv):
        token = argv[index].lstrip("({")
        index += 1
        if not token:
            continue
        found = _HATCH_TOKEN.match(token)
        if found:
            names.add(_named(found))
            after_flag = False
            continue
        base = shell_parse._basename(token)
        if base == "eval":
            names |= set(_hatches_set(" ".join(argv[index:])))
            return names
        if base in _MAKES:
            for word in argv[index:]:
                hit = _HATCH_TOKEN.match(word)
                if hit:
                    names.add(_named(hit))
            return names
        if token in ("-S", "--split-string") and index < len(argv):
            names |= set(_hatches_set(argv[index]))
            index += 1
            continue
        if token.startswith("-"):
            after_flag = True              # may take a value: `env -u F`, `sudo -u root`
            continue
        if base in _CARRIERS or token in _KEYWORDS or shell_parse.ASSIGNMENT.match(token):
            after_flag = False
            continue
        if after_flag:                     # a flag's value, not the command
            after_flag = False
            continue
        break
    return names


@lru_cache(maxsize=64)
def _hatches_set(command: str) -> Tuple[str, ...]:
    """Hatch names a command REALLY sets, read from the parsed stages, never from raw text.

    A real setting is an assignment in a stage's prefix region (`X=off cmd`, `export X=off`,
    `env -u F X=off`, `sudo`/`nohup`/`time`/`declare -x` ahead of it, inside `{ }`, `if`,
    `while`), an `eval` string, `env -S`, backticks or `$( )`, the body of a heredoc piped to
    a shell, or a `make` command-line variable. A mention inside an argument, a comment, a
    heredoc body fed to a non-shell or a quoted string is not one.
    """
    if shell_parse is None or not command:
        return ()
    names: Set[str] = set()
    reading = shell_parse.read(command)
    for stage in reading.every:
        names |= _scan_stage(stage.argv)
    for found in _SUBSTITUTION.finditer(command):
        names |= set(_hatches_set(found.group(1) or found.group(2) or ""))
    if "<<" in command and any(
            (words := shell_parse.strip_prefixes(stage.argv)) and
            shell_parse._basename(words[0]) in shell_parse.SHELLS for stage in reading.every):
        for body in _HEREDOC_BODY.finditer(command):
            names |= set(_hatches_set(body.group(3)))
    return tuple(sorted(names))


_STAMP = "%Y-%m-%dT%H:%M:%S%z"


def hatch_log_path(cwd: str) -> str:
    ok, out = _run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=cwd)
    return os.path.join(out.strip(), HATCH_LOG) if ok and out.strip() else ""


def log_hatches(command: str, cwd: str) -> None:
    try:
        names = _hatches_set(command)
        path = hatch_log_path(cwd) if names else ""
        if not path:
            return
        _, branch = _run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=cwd)
        stamp = datetime.now().astimezone().strftime(_STAMP)
        head = " ".join(command.split())[:120]
        with open(path, "a", encoding="utf-8") as handle:
            for name in names:
                handle.write("\t".join([stamp, name, checkout_root(cwd), branch.strip(), head]) + "\n")
    except Exception:
        pass                              # fails open: a log is never a reason to block


def recent_hatch_uses(cwd: str, hours: int = 24) -> List[Tuple[str, str, str]]:
    """(hatch, checkout, branch) for each use in the last `hours`, oldest first."""
    path = hatch_log_path(cwd)
    found: List[Tuple[str, str, str]] = []
    if not path or not os.path.isfile(path):
        return found
    cutoff = datetime.now().astimezone().timestamp() - hours * 3600
    with open(path, encoding="utf-8", errors="replace") as handle:
        for line in handle:
            parts = line.rstrip("\n").split("\t")
            try:
                if len(parts) >= 4 and datetime.strptime(parts[0], _STAMP).timestamp() >= cutoff:
                    found.append((parts[1], parts[2], parts[3]))
            except ValueError:
                continue
    return found


# ------------------------------------------------------------------------------- the system

def _run(args: Sequence[str], cwd: Optional[str] = None) -> Tuple[bool, str]:
    """A subprocess, never a shell. Failure is a value here, not an exception.

    `reap.py:run`'s shape. Read-only by construction: every caller below passes a `git`
    query, and a guard that wrote anything would be a guard on the commit path (D18).
    """
    try:
        done = subprocess.run(list(args), cwd=cwd, capture_output=True, text=True,
                              check=False, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return False, ""
    return done.returncode == 0, done.stdout


def _real(path: str) -> str:
    """A path in the one spelling every comparison here uses.

    `reap.py:_real` verbatim, for its reason: on this machine `/tmp` is `/private/tmp` and
    `/var` is `/private/var`, so git and the filesystem answer with the resolved spelling
    while a cwd carries whatever was typed. Comparing those as strings judges every target
    OUTSIDE its own checkout, which is precisely how a guard gets switched off.
    """
    try:
        return os.path.realpath(path)
    except OSError:
        return path


def _under(path: str, root: str) -> bool:
    return bool(root) and (path == root or path.startswith(root + os.sep))


def _too_broad(path: str) -> bool:
    """A directory that is not a WORKSPACE, and so may never be adopted as a root.

    `reap.py:_too_broad`, and its measurement is the reason it is copied rather than
    simplified: from `/Users/shivinate` the fallback adopted the HOME directory as "this
    checkout", which would make every path on the machine `_under` the root and this file's
    second clause vacuous.
    """
    home = _real(str(Path.home()))
    broad = {home, "/", "/Users", "/home", "/tmp", "/private", "/private/tmp", "/private/var",
             "/var", "/usr", "/opt", "/Applications", "/System", "/Library"}
    broad.update(str(parent) for parent in Path(home).parents)
    return path in broad


def checkout_root(start: str) -> str:
    """The checkout `start` sits in — its git toplevel, or `start` when that is a workspace.

    EMPTY when there is no honest answer, and empty means this file cannot place anything.
    `reap.py:checkout_root`'s contract, with the one difference that matters here: an empty
    root makes the `tree` clause ALLOW and say so, where reap.py's makes it refuse. The
    asymmetry is the harm — a signal sent to a stranger's process cannot be taken back, and a
    file written in a directory that is not a checkout is a file somebody can move.
    """
    ok, out = _run(["git", "rev-parse", "--show-toplevel"], cwd=start)
    if ok and out.strip():
        return _real(out.strip())
    here = _real(start)
    return "" if _too_broad(here) else here


def _temp_roots() -> List[str]:
    """Where a throwaway file legitimately goes, resolved.

    `mktemp -d` is how every self-test in this repo works and where a session's scratchpad
    lives, so these are not an exemption so much as the other half of the rule: a temp
    directory belongs to no checkout, which is the whole reason it is used.
    """
    roots = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"]
    for name in ("TMPDIR", "TMP", "TEMP"):
        value = os.environ.get(name)
        if value:
            roots.append(value)
    roots.append(tempfile.gettempdir())
    return [_real(root).rstrip(os.sep) or "/" for root in roots]


def _repo_holding(target: str) -> str:
    """The checkout a path lives in, asked of git at its nearest existing parent, or `""`."""
    directory = os.path.dirname(target)
    for _ in range(24):
        if os.path.isdir(directory):
            ok, out = _run(["git", "rev-parse", "--show-toplevel"], cwd=directory)
            return _real(out.strip()) if ok and out.strip() else ""
        parent = os.path.dirname(directory)
        if parent == directory:
            return ""
        directory = parent
    return ""


def _sanctioned_outside(target: str) -> str:
    """Why a path outside this checkout is nevertheless a legitimate write, or `""`.

    THE USER'S OWN `~/.claude` IS NOT THIS CHECKOUT AND IS NOT A MISTAKE: memory files live
    there, and user-level settings are the point of it.

    A TEMP DIRECTORY IS SANCTIONED ONLY WHILE IT IS NOT ITSELF A CHECKOUT, and that
    qualification is load-bearing twice over. Every self-test in this repo builds its fixture
    with `mktemp -d` and `git init` — including this guard's own — so a flat temp exemption
    would make the fixture for THIS clause unable to pose its case, which is D157's rule
    about a fixture that collides with a machine-wide subject arriving one register up. And
    it is the honest reading anyway: what makes a scratch file safe is that it belongs to no
    checkout, not the directory it happens to sit in.
    """
    if _under(target, "/dev"):
        return "a device, which is not a file in any checkout"
    dot_claude = _real(str(Path.home() / ".claude"))
    if _under(target, dot_claude):
        return "the user's own ~/.claude — memory and settings"
    # The folder holds a space. `_under` compares resolved strings, so quoted and
    # backslash-escaped spellings both reach it already unquoted by `shell_parse`.
    # One folder of each app profile, never the profile itself: that one holds the app's own config.
    for profile in ("Claude-Work", "Claude"):
        notes = _real(str(Path.home() / "Library" / "Application Support" / profile
                          / "side-session-notes"))
        if _under(target, notes):
            return "the side-session notes folder — notes saved outside any checkout"
    for root in _temp_roots():
        if _under(target, root):
            holder = _repo_holding(target)
            if not holder:
                return "a temporary directory, which belongs to no checkout"
            return ""
    return ""


# ------------------------------------------------------------ 2. a write outside this tree

def _absolute(where: str, shell_cwd: str) -> str:
    """Expand and absolutize one directory taken from a command.

    LIFTED from the parent's `hooks/guard.py:_absolute`, minus its Git Bash drive-letter
    branch, which has no subject on this machine.
    """
    where = os.path.expandvars(os.path.expanduser(where))
    if not os.path.isabs(where) and shell_cwd:
        where = os.path.join(shell_cwd, where)
    return where


def _cd_operand(argv: Sequence[str]) -> Optional[str]:
    """The directory a `cd` stage moves to, or None when this stage is not a resolvable `cd`.

    `cd` alone goes home and `cd -` goes back: both are somewhere this parse cannot name, and
    they return `""` so the caller stops resolving relative targets rather than resolving
    them against the wrong directory. A flag (`cd -P dir`) is stepped over.
    """
    words = shell_parse.strip_prefixes(argv)
    if not words or words[0] != "cd":
        return None
    operands = [word for word in words[1:] if not word.startswith("-") or word == "-"]
    if not operands or operands[0] == "-":
        return ""
    target = operands[0]
    if "$" in target or "*" in target or "?" in target or "`" in target:
        return ""                          # unexpanded by this parse; no honest answer
    return target


class Write(NamedTuple):
    target: str
    cwd: str            # what a relative target is relative to; `""` when that is unknown


def _write_targets(reading: "shell_parse.Reading", cwd: str) -> Tuple[List[Write], List[str]]:
    """Every path this command would WRITE, as far as a parse can say, and every `cd`.

    TWO POSITIONS AND A DECLARED GAP. A redirection target is unambiguous, and `tee`'s
    operands are its whole purpose. `cp`, `mv`, `install`, `rsync` and `sed -i` are NOT read
    here: their destination is positional and mixed in with patterns and flags, and a clause
    that guessed wrong would refuse an ordinary copy. The Write|Edit half of this clause needs
    no parsing at all, which is why it is the half that cannot be skirted, and
    D179 names this gap rather than leaving it to be discovered.

    THE STAGES ARE WALKED IN ORDER AND A `cd` MOVES THE DIRECTORY EVERY LATER RELATIVE TARGET
    RESOLVES AGAINST. The 2026-09-06 incident this clause exists for was spelled
    `cd <main checkout> && …`, with every write after it RELATIVE — and until 2026-09-19 a
    relative target was resolved against the session's own cwd, so that exact shape passed.
    The parent's `hooks/guard.py:_run_dir` reads the last `cd` with a regular expression; this
    reads it off the parsed stage instead, because a regex over the raw string would find a
    `cd` inside a quoted script body, which is the defect this same change fixes.
    """
    writes: List[Write] = []
    moves: List[str] = []
    here: str = cwd
    for placed in reading.placed:
        stage = placed.stage
        moved = _cd_operand(stage.argv)
        if moved is not None:
            here = _absolute(moved, here) if moved and here else ""
            if here:
                moves.append(here)
            continue
        for redirect in (stage.fd1, stage.fd2):
            if redirect.kind == shell_parse.FILE and redirect.path:
                writes.append(Write(redirect.path, here))
        argv = shell_parse.strip_prefixes(stage.argv)
        if argv and (argv[0] == "tee" or argv[0].endswith("/tee")):
            writes.extend(Write(word, here) for word in argv[1:] if not word.startswith("-"))
    return writes, moves


def _resolve_target(target: str, cwd: str) -> str:
    """A write target resolved without requiring it to exist yet."""
    path = target if os.path.isabs(target) else os.path.join(cwd, target)
    parent = _real(os.path.dirname(path) or cwd)
    return os.path.join(parent, os.path.basename(path))


def _outside(target: str, cwd: str, root: str) -> Optional[Tuple[str, str]]:
    """(resolved target, why it is outside) — or None when the write is in bounds."""
    if "$" in target or "*" in target or "?" in target:
        return None                        # unexpanded by this parse; no honest answer
    if not cwd and not os.path.isabs(target):
        return None                        # relative to a directory this parse cannot name
    resolved = _resolve_target(target, cwd)
    if _under(resolved, root):
        return None
    if _sanctioned_outside(resolved):
        return None
    return resolved, ""


def _tree_refusal(resolved: str, root: str, how: str,
                  heading: str = "BLOCKED: this would write outside the checkout this session "
                                 "is standing in.") -> Refusal:
    return Refusal("tree", [
        "  {0}".format(how),
        "      resolves to  {0}".format(resolved),
        "      this checkout is  {0}".format(root),
        "",
        "  On 2026-09-06 an absolute-path `cd` prefix wrote ~1,500 lines into the owner's "
        "MAIN",
        "  checkout, on `main`, for most of a session — and `make launch-agent`'s supervisor",
        "  hot-reloaded that uncommitted branch code into their live :8000 capture server "
        "while",
        "  they were using the app over their real store. The symptom was silent: this "
        "tree's",
        "  own dev server went on serving this tree's unedited app.",
        "",
        "  Every checkout has its own store, its own ports and its own inventory (D43), so "
        "the",
        "  tree you are standing in is the tree to edit — write the same path relative to "
        "it.",
        "  When you genuinely need another checkout, keep it READ-ONLY: `git show`,",
        "  `sqlite3 -readonly`, `git -C <tree> log`.",
    ], heading)


def clause_tree_bash(reading: "shell_parse.Reading", cwd: str, root: str) -> Verdict:
    if not root:
        return Verdict([], ["this guard could not resolve a checkout root for {0}, so it has "
                            "no opinion about where a write lands".format(cwd)])
    refusals: List[Refusal] = []
    writes, moves = _write_targets(reading, cwd)
    for write in writes:
        verdict = _outside(write.target, write.cwd, root)
        if verdict:
            refusals.append(_tree_refusal(verdict[0], root, "`{0}`".format(write.target)))
    # A `cd` INTO ANOTHER CHECKOUT IS THE INCIDENT'S FIRST WORD, and it is refused as an act
    # rather than as a prefix: the Bash tool's working directory persists between calls, so a
    # bare `cd <other tree>` leaves the session standing there for every command after it,
    # and `cd <other tree> && npm run build` writes that tree's `app/dist/` with no `>` for
    # the redirect reader to see. The predicate is resolution — `git rev-parse` at the target
    # — so a temp directory, `~/.claude` and a plain directory that is no checkout all pass,
    # and only a DIFFERENT checkout is refused. The read-only forms the refusal recommends
    # (`git -C <tree> log`, `git show`) never needed the `cd`.
    for moved in moves:
        resolved = _real(moved)
        if _under(resolved, root) or not os.path.isdir(resolved):
            continue
        # `_sanctioned_outside` and `_repo_holding` ask about a FILE's parent, so a directory
        # is posed as `<dir>/.` — otherwise a temp checkout's own root would read as "a temp
        # directory that belongs to no checkout", and this clause's own fixture could not pose
        # its case (D157, one register up).
        probe = os.path.join(resolved, ".")
        if _sanctioned_outside(probe):
            continue
        other = _repo_holding(probe)
        if not other or other == root:
            continue
        refusals.append(_tree_refusal(
            resolved, root, "`cd {0}` stands this session in another checkout".format(moved),
            "BLOCKED: this would stand in another checkout, and everything after the `cd` "
            "runs there."))
    return Verdict(refusals, [])


def clause_tree_write(file_path: str, cwd: str, root: str) -> Verdict:
    """The Write|Edit half: no command parsing at all, so no shell form can skirt it."""
    if not file_path:
        return Verdict([], [])
    if not root:
        return Verdict([], ["this guard could not resolve a checkout root for {0}, so it has "
                            "no opinion about {1}".format(cwd, file_path)])
    verdict = _outside(file_path, cwd, root)
    if not verdict:
        return Verdict([], [])
    return Verdict([_tree_refusal(verdict[0], root, file_path)], [])


# ------------------------------------------------------------------------ 5. a polling loop

_PATTERN_POLLERS = {"pgrep", "pkill", "lsof"}
_BOUND_TOKENS = {"-ge", "-gt", "-le", "-lt", "-eq", "-ne", "break", "date", "seq", "timeout",
                 "SECONDS", "-m", "--max-time", "return", "exit"}
_SCRIPT_RUNNERS = {"bash", "sh", "zsh", "ksh", "dash"}


class Loop(NamedTuple):
    condition: List[str]
    body: List[str]
    kind: str                  # `while` or `until`
    text: str


def _loops(tokens: Sequence[str]) -> List[Loop]:
    """Every `while`/`until` … `do` … `done` in a token stream, nesting respected.

    `for` IS ABSENT ON PURPOSE. A `for` walks a word list and ends; it is bounded by
    construction, and the coordinator's own must-pass case (`for i in 1 2 3; do … sleep 2;
    done`) is a bounded retry this repo writes deliberately. Refusing one would be refusing
    the shape the refusal recommends.
    """
    found: List[Loop] = []
    for start, token in enumerate(tokens):
        if token not in ("while", "until"):
            continue
        depth = 0
        do_at = -1
        end = -1
        for index in range(start + 1, len(tokens)):
            word = tokens[index]
            if word in ("while", "until", "for") and do_at >= 0:
                depth += 1
            elif word == "do" and do_at < 0:
                do_at = index
            elif word == "done":
                if depth:
                    depth -= 1
                else:
                    end = index
                    break
        if do_at < 0 or end < 0:
            continue
        found.append(Loop(list(tokens[start + 1:do_at]), list(tokens[do_at + 1:end]), token,
                          " ".join(tokens[start:end + 1])))
    return found


def _sleeps(body: Sequence[str]) -> bool:
    return any(word == "sleep" or word.endswith("/sleep") for word in body)


def _polls_a_pattern(condition: Sequence[str]) -> str:
    """The pattern poller in a loop's condition, or `""`.

    `ps` IS CLASSIFIED BY ITS FLAGS AND NOT BY ITS NAME, because the sanctioned wait is a
    `ps`: `ps -p $PID` asks about one process this session started and `ps -ef` asks the whole
    machine. Reading them alike would refuse the one form the memory file names as allowed.
    """
    for index, word in enumerate(condition):
        if word in _PATTERN_POLLERS or any(word.endswith("/" + p) for p in _PATTERN_POLLERS):
            return word
        if word == "ps" or word.endswith("/ps"):
            # THE FLAGS ARE `ps`'S OWN AND STOP AT THE PIPE. `while ps -ef | grep -q x` puts a
            # `-q` in the token stream that belongs to `grep`, and reading it as ps's pid
            # selector made this exact case pass — the one shape the incident's author would
            # most plausibly reach for after being refused a `pgrep`.
            selector = False
            for token in condition[index + 1:]:
                if shell_parse.is_operator(token):
                    break
                if token.startswith("-p") or token.startswith("-q"):
                    selector = True
            if not selector:
                return "ps"
    return ""


def _bounded(loop: Loop) -> str:
    """What bounds this loop, or `""` — and `""` is the only thing that can be refused."""
    words = loop.condition + loop.body
    if any(word in _BOUND_TOKENS for word in words):
        return "a counter, a deadline or a break"
    for index, word in enumerate(loop.condition):
        if (word == "ps" or word.endswith("/ps")) and any(
                token.startswith("-p") for token in loop.condition[index + 1:]):
            return "a pid"
        if word == "kill" and "-0" in loop.condition:
            return "a pid"
    return ""


def _script_loops(argv: Sequence[str], cwd: str) -> List[Tuple[str, Loop]]:
    """The loops inside a shell script this command runs, read from the file.

    THE INCIDENT'S COMMAND CARRIED NO LOOP AT ALL: it was `bash scratchpad/autodrive.sh`, and
    the `while`/`sleep` was in the file. Resolving the file is reap.py's standard — ask the
    system rather than the string — and it is the only reading that can see the thing that
    ran for four hours.

    ONLY A SHELL SCRIPT IS READ. A Python supervisor's loop is a different grammar and is not
    guessed at: `make up` runs one on purpose, and `make design-check ARGS=--wait` queues on
    another. Neither is a `make` target this file resolves, and both are shapes CLAUDE.md
    tells a session to background.
    """
    words = list(argv)
    if words and (words[0] in _SCRIPT_RUNNERS or os.path.basename(words[0]) in _SCRIPT_RUNNERS):
        words = [w for w in words[1:] if not w.startswith("-")]
    out: List[Tuple[str, Loop]] = []
    for word in words[:4]:
        if not word.endswith((".sh", ".bash")) and "/" not in word:
            continue
        path = word if os.path.isabs(word) else os.path.join(cwd, word)
        try:
            if not os.path.isfile(path) or os.path.getsize(path) > 262144:
                continue
            text = Path(path).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if not (word.endswith((".sh", ".bash")) or text.startswith("#!") and "sh" in
                text.splitlines()[0]):
            continue
        tokens, _ = shell_parse.tokenize(text)
        for loop in _loops(tokens):
            out.append((word, loop))
    return out


def detached(command: str, backgrounded: bool) -> bool:
    """Whether this command outlives the turn that typed it.

    TWO DOORS AND ONE NOTION: the harness's own `run_in_background`, and a trailing `&`. The
    2026-09-12 runaway came through the first, which is the door a session reaches for when a
    command is slow — so a reading that saw only the shell's `&` would have been blind to the
    incident it exists for.
    """
    return backgrounded or bool(re.search(r"&\s*$", command.strip()))


def clause_wait(reading: "shell_parse.Reading", command: str, cwd: str,
                backgrounded: bool) -> Verdict:
    refusals: List[Refusal] = []
    tokens, _ = shell_parse.tokenize(command)
    inline = _loops(tokens)
    outliving = detached(command, backgrounded)

    for loop in inline:
        if not _sleeps(loop.body):
            continue
        poller = _polls_a_pattern(loop.condition)
        if poller:
            refusals.append(Refusal("wait", [
                "  {0}".format(shell_parse.short(loop.text)),
                "      the condition polls a PATTERN with `{0}`, which matches every process "
                "whose".format(poller),
                "      command line NAMES it — an editor with that file open, a `grep` for "
                "it, this",
                "      session's own wrapper for this very command, a second copy of the "
                "thing you",
                "      are waiting for. The pattern is not the process, so the condition can "
                "stay",
                "      true long after the work has finished and whatever is chained after "
                "the loop",
                "      never runs.",
                "      (And WHICH of those matches is platform-dependent: BSD `pgrep` "
                "excludes itself",
                "      and its own ancestors unless `-a` is given, so the answer depends on "
                "the process",
                "      tree your harness happens to build. That is the argument, not a "
                "detail.)",
                "",
                "  On 2026-09-12 a session that had read that rule four days earlier wrote",
                "  `until ! pgrep -f 'scratchpad/drive.sh'`. The loop never fired, a second "
                "copy of",
                "  the driver raced a live one for ~15 minutes, and the owner caught it.",
            ] + _WAIT_ADVICE, "BLOCKED: a polling loop over a pattern cannot know what it "
                              "matched."))
            continue
        if outliving and not _bounded(loop):
            refusals.append(Refusal("wait", [
                "  {0}".format(shell_parse.short(loop.text)),
                "      backgrounded, and the loop has no counter, no deadline and no pid to",
                "      outlive — so nothing ends it and nothing in this repo can see it "
                "afterwards.",
            ] + _RUNAWAY + _WAIT_ADVICE,
                "BLOCKED: a backgrounded polling loop with nothing to end it."))

    if outliving:
        # EVERY STAGE, NOT THE FIRST. `cd /x && bash driver.sh &` puts the `cd` in stage one
        # and the driver in stage two, and a session backgrounding a script very often spells
        # it that way. Reading only the head would have been blind to the incident's command
        # wearing one extra word.
        scripts: List[Tuple[str, Loop]] = []
        for placed in reading.placed:
            scripts.extend(_script_loops(shell_parse.strip_prefixes(placed.stage.argv), cwd))
        for name, loop in scripts:
            if not _sleeps(loop.body) or _bounded(loop):
                continue
            refusals.append(Refusal("wait", [
                "  {0}".format(shell_parse.short(command.strip().replace("\n", " "))),
                "      `{0}` contains {1}".format(name, shell_parse.short(loop.text, 60)),
                "      backgrounded, and that loop has no counter, no deadline and no pid to",
                "      outlive — so nothing ends it and nothing in this repo can see it "
                "afterwards.",
            ] + _RUNAWAY + _WAIT_ADVICE,
                "BLOCKED: a backgrounded script whose loop has nothing to end it."))
    return Verdict(refusals, [])


_RUNAWAY = [
    "",
    "  On 2026-09-12 a backgrounded `while`/`sleep` merge driver ran 119 rounds over 3h58m,",
    "  across a compaction of the session that started it, racing that session's own merges "
    "and",
    "  re-resolving branches it was resolving. A human noticed a four-hour bash in their own "
    "UI.",
    "  (`make janitor` finds a poller that is ALREADY running and that nobody owns any more "
    "— D305.",
    "  This refuses the one being created, which is the half no sweep can reach.)",
]

_WAIT_ADVICE = [
    "",
    "  Background the WORK and take its completion notification. A backgrounded command",
    "  re-invokes this session when it EXITS, and carries its result; a poll produces one "
    "wake-up",
    "  per round, none of which carry anything.",
    "",
    "  A wait on a pid this session started is the sanctioned form, and it is bounded by the",
    "  process rather than by a pattern:",
    "      while ps -p $PID >/dev/null; do sleep 5; done",
]


# ------------------------------------------------ 9. a narrated wait with nobody watching it
#
# `make merge` pushes a claim commit (when a record is pending) and then waits for the checks, which take four
# to five minutes on this repo (measured across 12 consecutive runs, 2026-09-20). Five to ten
# minutes of waiting is CORRECT and this clause does not touch it. What it refuses is the one
# spelling that makes correct waiting indistinguishable from a hang:
#
#     make merge ARGS="437 --confirm" 2>&1 | tail -18
#
# The wait narrates — the shared merge tool prints a line a minute naming what it is
# waiting on. A pipe makes the writer's stdout a pipe, Python block-buffers it, and `tail`
# then keeps only the last few lines of whatever finally arrives. Both halves of the
# heartbeat's job are lost: nothing appears WHILE it waits, and most of it is thrown away when
# it ends. On 2026-09-20 one session did this twice in an evening while knowing better, and
# the owner reports other sessions reaching the same conclusion — that the merge had hung —
# about a merge that was working.
#
# THE ROSTER IS NAMED AND IT IS DELIBERATELY SHORT, and this is the one clause in this file
# that does NOT resolve its subject from the system. It cannot: "does this command block for
# minutes while printing a heartbeat" is not a question the filesystem, `git` or the process
# table can answer about an arbitrary command before it runs. The alternative — refuse every
# pipe into `tail` — would fire on `git log | tail`, `make check | tail -40` and a hundred
# honest lines a day, and the house rule is explicit that a guard which goes red when nothing
# is wrong is SPENT, because the reader learns to scroll past it. So this follows
# `silent-write-guard.py`'s precedent instead: a roster of the acts that have actually gone
# wrong, one entry per incident, and a new entry when something new goes wrong through one.
# `make design-check` is the nearest candidate and is deliberately absent — it BACKGROUNDS
# itself and writes `.serve/design-check.json`, so its verdict survives a pipe.
#
# AND THE ROSTER IS RECONCILED RATHER THAN TRUSTED. `scripts/guard-shell-selftest.sh` asserts
# that every command named here still carries a heartbeat constant in the file that runs it —
# an entry that stops narrating stops being this clause's business, and that is a failing case
# rather than a stale sentence.
#
# WHAT COUNTS AS LOSING IT: stdout discarded (`/dev/null`, a closed descriptor, a file nothing
# in the same command reads back), or piped into a filter that keeps only an end of the
# stream. `| tee <file>` is NOT refused: it delays the narration but keeps every byte of it,
# and refusing the careful spelling of "keep the output" is how a guard teaches people to
# switch it off.

_TRUNCATING = {"tail", "head"}

# THE TABLE IS THE ROSTER, AND THE RESOLVER BELOW READS IT rather than carrying its own copy
# of the same names — the house rule that an allow list points at the constant the code emits,
# never at a duplicate of it. Each entry: the name a refusal prints, the `make` goal that runs
# it, and the command that runs underneath that goal. The self-test reconciles the entry
# against the Makefile's own recipe. The heartbeat itself belongs to the shared merge tool
# (claude-settings), which tests it.
NARRATORS = (
    ("make merge", "merge", "~/.claude/bin/merge", ""),
)


def _narrating(argv: Sequence[str]) -> str:
    """The name of the long, heartbeat-emitting command this stage runs, or `""`.

    `merge` EXACTLY, the way `silent-write-guard.py` reads the same word: `make
    revert-selftest` is a test and is over in seconds, and a prefix match would
    refuse it for being quiet — which is the finding that teaches a session to reach for the
    hatch.
    """
    argv = list(argv)
    if not argv:
        return ""
    # A PREVIEW IS NOT A WAIT, and that is resolved rather than assumed. `make merge ARGS=437`
    # presses nothing, asks GitHub two questions and returns in seconds — there is no
    # heartbeat to hide, so piping it is not this clause's business. Only `--confirm` reaches
    # the claim commit's wait. This is the narrowest the clause can be while still covering
    # the act that went wrong.
    if not any("--confirm" in word for word in argv):
        return ""
    head = argv[0]
    if head == "make" or head.endswith("/make"):
        goals = [word for word in argv[1:]
                 if not word.startswith("-") and not re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", word)]
        for name, goal, _, _ in NARRATORS:
            if goal in goals:
                return name
        return ""
    # THE SCRIPT RUN DIRECTLY IS THE SAME ACT. `make merge` is a one-line recipe around
    # `~/.claude/bin/merge`, and a session that has been refused the first spelling
    # reaches for the second.
    for _, _, script, _ in NARRATORS:
        tail = "/" + "/".join(script.split("/")[-2:])
        if any(word.endswith(tail) for word in argv):
            return script
    return ""


def _sink(placed: "shell_parse.Placed", every: Sequence["shell_parse.Stage"]) -> Tuple[str, str]:
    """Where this stage's narration actually goes: `("", "")` when the session gets it.

    THE FATE IS THE PIPELINE'S AND NOT THE STAGE'S, which is why this takes a `Placed` rather
    than a `Stage` — `silent-write-guard.py` learned the same thing about the same parser.

    THE LINE IS LOSS, NEVER DELAY, and drawing it anywhere else makes this clause fire on
    honest work. `| tee <file>` and `> <file>` followed by a read of that same file both
    BUFFER the heartbeat — neither delivers it while the waiting is happening — and neither
    loses a byte of it. Refusing the careful spelling of "keep the output" is how a guard
    teaches a session to reach for its hatch. What is refused is the narration being GONE:
    thrown away, or cut down to one end of itself. (This is a different line from
    `silent-write-guard.py`'s, which asks whether EVIDENCE survives rather than whether a
    stream arrives, and the two agree on the file case for different reasons.)
    """
    where = placed.stage.fd1
    if where.kind == shell_parse.NULL:
        return "discarded", "/dev/null"
    if where.kind == shell_parse.CLOSED:
        return "discarded", "a closed descriptor"
    if where.kind == shell_parse.FILE:
        for other in every:
            if other is not placed.stage and where.path in other.argv:
                return "", ""
        return "redirected", "`{0}`, which nothing in this command reads back".format(where.path)
    if placed.pipe_op in shell_parse.PIPE_OPS:
        tail = shell_parse.strip_prefixes(placed.tail.argv)
        word = os.path.basename(tail[0]) if tail else ""
        if word in _TRUNCATING:
            return "truncated", "`{0}`, which keeps one end of the stream".format(word)
    return "", ""


def clause_narrate(reading: "shell_parse.Reading") -> Verdict:
    refusals: List[Refusal] = []
    seen: Set[str] = set()
    for placed in reading.placed:
        name = _narrating(shell_parse.strip_prefixes(placed.stage.argv))
        if not name:
            continue
        how, detail = _sink(placed, reading.every)
        if not how or name in seen:
            continue
        seen.add(name)
        refusals.append(Refusal("narrate", [
            "  {0}".format(shell_parse.short(placed.stage.text)),
            "      `{0}` blocks for MINUTES and narrates while it does — a line a minute "
            "naming".format(name),
            "      what it is waiting on. Here its stdout is {0} to {1}.".format(how, detail),
            "",
            "  A pipe or a redirect makes that stdout a pipe or a file, so Python "
            "block-buffers it:",
            "  nothing appears until the command EXITS, and a truncating filter then keeps "
            "only the",
            "  end of what finally arrives. Correct waiting and a hang look identical from "
            "outside.",
            "",
            "  THE WAIT IS NOT THE PROBLEM AND IS NOT WORTH SHORTENING. `checks.yml` takes "
            "four to",
            "  five minutes, measured across 12 consecutive runs on 2026-09-20, and the "
            "claim commit's",
            "  checks are what a merge is waiting for. Five to ten minutes is the job "
            "working.",
            "",
            "  Run it so its output reaches you as it happens: nothing after it — no pipe, "
            "no redirect,",
            "  no filter. Read the heartbeat. It says which checks are still running and "
            "how long it",
            "  has been.",
            "",
            "  If you truly need a copy on disk afterwards, `tee` keeps every byte and is "
            "not refused",
            "  here — but it buffers too, so the heartbeat still will not reach you while "
            "it waits.",
        ], "BLOCKED: this would hide the heartbeat of a command that waits for minutes."))
    return Verdict(refusals, [])


# ------------------------------------------------------- the server over the live store: an ASK
#
# `make up`, `make down`, `make up ARGS=--restart` and `make restart-now` start or stop the capture
# server that holds the live store. None is a mistake by itself, so the hook asks and never refuses.
# `up` and `down` act on the checkout `make` runs in, so they ask only in the primary one: a linked
# worktree has its own store and ports (D43). `restart-now` reaches the primary checkout's supervisor
# from every checkout (`scripts/serve.py` `restart_target`), so it asks from a linked worktree too.
# A folder this parse cannot name asks as well: it may be the primary checkout.

_SERVER_ACTS = {
    "up": "starts the server that the store runs on. With ARGS=--restart it stops the running one first.",
    "down": "stops the server that the store runs on.",
    "restart-now": "releases a waiting restart or app build of the server that the store runs on, "
                   "without waiting for it to be idle. When nothing is waiting, it changes nothing.",
}
_UNNAMED = "The guard cannot read which folder this runs in, so it may be the one with the live store."
_DIR_VERBS = ("cd", "pushd", "popd")
_PWD = re.compile(r"\$(?:\{PWD\}|PWD(?![A-Za-z0-9_]))")
# `-C dir`, `-Cdir`, `-sC dir` and `--directory[=dir]`; the group is the directory when it is attached.
_MAKE_DIR = re.compile(r"^(?:-[A-Za-z]*?C|--directory(?:=|$))(.*)$")
# The other `make` flags whose value is the next word, so that word is no goal.
_MAKE_VALUE_FLAGS = {"-f", "--file", "--makefile", "-I", "--include-dir", "-o", "--old-file",
                     "-W", "--what-if"}


def _past_runners(argv: Sequence[str]) -> List[str]:
    """argv from the command that really runs: past the wrappers `shell_parse` knows, and past
    `verdict <cmd>` and `compile-queue run ... -- <cmd>`."""
    words = shell_parse.strip_prefixes(argv)
    while words:
        head = os.path.basename(words[0])
        if head == "verdict":
            words = shell_parse.strip_prefixes(words[1:])
        elif head == "compile-queue" and "--" in words:
            words = shell_parse.strip_prefixes(words[words.index("--") + 1:])
        else:
            break
    return words


def _named_dir(word: str, here: str) -> str:
    """The directory `word` names from `here`, or `""` when this parse cannot name it."""
    if here:
        word = _PWD.sub(lambda _: here, word)
    word = os.path.expandvars(os.path.expanduser(word))
    if not word or any(mark in word for mark in "$`*?"):
        return ""
    if os.path.isabs(word):
        return word
    return os.path.join(here, word) if here else ""


def _follow(words: Sequence[str], here: str, pushed: List[str]) -> str:
    """Where the shell stands after a `cd`, `pushd` or `popd`, or `""` when this parse cannot name
    it. `pushed` is the directory stack, changed in place."""
    verb = words[0]
    operands = [word for word in words[1:] if word == "-" or not word.startswith("-")]
    if verb == "popd":
        return pushed.pop() if pushed else here
    if not operands:
        if verb == "cd":
            return _named_dir("~", here)
        if pushed:                              # a bare `pushd` swaps the top two
            here, pushed[-1] = pushed[-1], here
        return here
    if verb == "pushd":
        pushed.append(here)
    return "" if operands[0] == "-" else _named_dir(operands[0], here)


def _make_call(args: Sequence[str], cwd: str) -> Tuple[List[str], str]:
    """A `make` call's goals, and the directory it runs in (`""` when this parse cannot name it)."""
    goals: List[str] = []
    directory = cwd
    rest = iter(args)
    for word in rest:
        found = _MAKE_DIR.match(word)
        if found:
            directory = _named_dir(found.group(1) or next(rest, ""), directory)
        elif word in _MAKE_VALUE_FLAGS:
            next(rest, None)
        elif not word.startswith("-") and not shell_parse.ASSIGNMENT.match(word):
            goals.append(word)
    return goals, directory


def server_ask(command: str, cwd: str) -> str:
    """Why the owner is asked before this command runs, or `""`."""
    if shell_parse is None or "make" not in command:
        return ""
    here = cwd
    pushed: List[str] = []
    outer: List[Tuple[str, List[str]]] = []      # what each open subshell hands back when it closes
    for step in shell_parse.steps(command):
        if step.paren == "(":
            outer.append((here, list(pushed)))
        elif step.paren == ")" and outer:
            here, pushed = outer.pop()
        if step.stage is None:
            continue
        words = shell_parse.strip_prefixes(step.stage.argv)
        if words and words[0] in _DIR_VERBS:
            if not step.apart:
                here = _follow(words, here, pushed)
            continue
        words = _past_runners(step.stage.argv)
        if not words or os.path.basename(words[0]) not in _MAKES:
            continue
        goals, directory = _make_call(words[1:], here)
        asked = [goal for goal in goals if goal in _SERVER_ACTS]
        if not asked:
            continue
        if not directory:
            return "`make {0}` {1} {2}".format(asked[0], _SERVER_ACTS[asked[0]], _UNNAMED)
        root = checkout_root(directory)
        if not root:
            continue
        # The question `server/ports.py` `is_primary_checkout` answers, asked without the import:
        # this guard loads from `scripts/` alone (`scripts/mutate-guards.py` copies that folder and the Makefile).
        dot_git = os.path.join(root, ".git")
        primary = os.path.isdir(dot_git)
        for goal in asked:
            if primary or (goal == "restart-now" and os.path.isfile(dot_git)):
                return "`make {0}` {1}".format(goal, _SERVER_ACTS[goal])
    return ""


# ------------------------------------------------------------------------------ the verdict

#: THE RECOVERY LEVERS: the hatches an agent may still set, because each one frees a stuck
#: session (a wedged process, a held lock, a main that will not sync). Every other
#: `BANCHI_*=off` is the owner's to set, from the owner's terminal, never from a tool call.
RECOVERY_LEVERS = frozenset({"BANCHI_SUITE_LOCK", "BANCHI_SERVE_MAIN", "BANCHI_SYNC"})
OWNER_ONLY = "owner-only: ask the owner to run this command"


def clause_owner_only(command: str) -> Verdict:
    """Refuse a REAL `BANCHI_*=off` in an agent's command, naming no switch (owner's word).

    Read by `_hatches_set`, so a mention is not a setting. A tool call is the only thing this
    sees: the owner's terminal, CI and the self-tests (subprocesses, not tool calls) pass.
    """
    blocked = [name for name in _hatches_set(command) if name not in RECOVERY_LEVERS]
    if not blocked:
        return Verdict([], [])
    return Verdict([Refusal("owner-only", ["  This command switches a guard off. " + OWNER_ONLY + "."],
                            "REFUSED: a guard switch is the owner's to set.")], [])


def read_command(command: str, cwd: str, backgrounded: bool = False) -> Verdict:
    """Every refusal this command earns, and every note about what could not be read.

    THE DEFAULT IS "NO OPINION", and it returns as early as it can: this runs on every Bash
    call in the session, and the overwhelming majority of them name none of these commands.
    """
    if shell_parse is None:
        return Verdict([], ["scripts/shell_parse.py could not be imported, so this guard has "
                            "no opinion about anything"])
    # A BACKGROUNDED COMMAND IS NEVER SKIPPED, and that is not caution — it is the fifth
    # clause's whole subject. `bash scratchpad/autodrive.sh` names none of these words: the
    # `while`/`sleep` was in the FILE, and the early return read the command as uninteresting
    # and let the four-hour runaway through. Measured as a failing case in the self-test
    # before this line existed.
    if not detached(command, backgrounded) and not any(word in command for word in
                                ("git", "tee", "while", "until", ">", "cd",
                                 "merge")):
        return Verdict([], [])

    reading = shell_parse.read(command)
    if not reading.placed:
        return Verdict([], [])

    refusals: List[Refusal] = []
    notes: List[str] = []
    root = checkout_root(cwd)
    for clause, verdict in (
        ("tree", lambda: clause_tree_bash(reading, cwd, root)),
        ("wait", lambda: clause_wait(reading, command, cwd, backgrounded)),
        ("narrate", lambda: clause_narrate(reading)),
    ):
        if _off(clause, command):
            continue
        got = verdict()
        refusals.extend(got.refusals)
        notes.extend(got.notes)
    return Verdict(refusals, notes)


def read_write(file_path: str, cwd: str) -> Verdict:
    if shell_parse is None or _off("tree", ""):
        return Verdict([], [])
    return clause_tree_write(file_path, cwd, checkout_root(cwd))


def render(refusals: Sequence[Refusal]) -> str:
    lines: List[str] = []
    for index, refusal in enumerate(refusals):
        if index:
            lines.append("")
        lines.append(refusal.heading)
        lines.extend(refusal.lines)
        lines.append("")
        if refusal.clause != "owner-only":
            lines.append("  Bypass: owner-only: ask the owner to run this command.")
    return "\n".join(lines)


def hook(payload: dict, owner_only: bool = True) -> int:
    """The PreToolUse hook. Exit 2 blocks the call and hands stderr to the session.

    IT FAILS OPEN ON ITS OWN BUGS. D127's standard (the retired `reap.py` hook) is the contract and it is not
    negotiable here: a guard that blocks every shell command when its parser throws is a
    guard somebody switches off inside a day, and a switched-off guard protects nothing.
    """
    tool_input = payload.get("tool_input") or {}
    if not isinstance(tool_input, dict):
        return 0
    cwd = str(payload.get("cwd") or "") or os.getcwd()
    command = str(tool_input.get("command") or "")
    if command:
        log_hatches(command, cwd)
        # THE OWNER-ONLY CLAUSE IS THE HOOK'S, NOT `read_command`'s: it judges who is typing.
        # `owner_only=False` is for the self-test's older cases, which judge the other clauses.
        verdict = clause_owner_only(command) if owner_only else Verdict([], [])
        if not verdict.refusals:
            verdict = read_command(command, cwd, bool(tool_input.get("run_in_background")))
    else:
        target = str(tool_input.get("file_path") or tool_input.get("notebook_path") or "")
        if not target:
            return 0
        verdict = read_write(target, cwd)
    if verdict.refusals:
        print(render(verdict.refusals), file=sys.stderr)
        sys.stderr.flush()               # the refusal is out before any log work
        for refusal in verdict.refusals:
            if refusal_log:
                refusal_log.log("guard-shell", refusal.clause, refusal.heading,
                                str(payload.get("session_id") or ""), cwd)
        return 2
    for note in verdict.notes:
        print("guard-shell: {0}".format(note), file=sys.stderr)
    reason = server_ask(command, cwd) if command else ""
    if reason:
        # An ask exits 0 and answers on stdout, in the harness's permission reply.
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "ask",
            "permissionDecisionReason": reason,
        }}))
        sys.stdout.flush()                # the ask is out before any log work
        if refusal_log:
            refusal_log.log("guard-shell", "server", reason,
                            str(payload.get("session_id") or ""), cwd)
    return 0


def explain(command: str, write: str, cwd: str) -> int:
    verdict = read_write(write, cwd) if write else read_command(command, cwd)
    for note in verdict.notes:
        print("no opinion: {0}".format(note))
    if not verdict.refusals:
        reason = "" if write else server_ask(command, cwd)
        print("{0}  {1}".format("ASKS   " if reason else "ALLOWED",
                                shell_parse.short((command or write).replace("\n", " "))
                                if shell_parse else (command or write)))
        if reason:
            print(reason)
        return 0
    print(render(verdict.refusals))
    return 2


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="guard-shell",
        description="Refuse three shell mistakes this repo has already paid for.",
    )
    parser.add_argument("--hook", action="store_true",
                        help="run as a PreToolUse hook; reads the payload on stdin")
    parser.add_argument("--explain", metavar="CMD", default="",
                        help="the verdict for one command, and why")
    parser.add_argument("--explain-write", metavar="PATH", default="",
                        help="the verdict for one write target")
    parser.add_argument("--clauses", action="store_true",
                        help="the clause table: name, rule, escape hatch")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args, unknown = build_parser().parse_known_args(list(argv) if argv is not None else None)
    if unknown:
        if not args.hook:
            build_parser().error("unrecognized arguments: " + " ".join(unknown))
        # A hook's flags come from the session's settings, its script from this branch: an older copy
        # must ignore a newer flag, never block the tool call (docs/agent-traps.md).
        print("warning: hook ignores unknown flags: " + " ".join(unknown), file=sys.stderr)
    if args.clauses:
        for clause in CLAUSES:
            print("{0:<10} {1:<22} {2}".format(clause.name, clause.hatch + "=off", clause.rule))
        return 0
    if args.hook:
        try:
            payload = json.loads(sys.stdin.read() or "{}")
        except ValueError:
            return 0
        if not isinstance(payload, dict):
            return 0
        return hook(payload)
    if args.explain or args.explain_write:
        return explain(args.explain, args.explain_write, os.getcwd())
    build_parser().print_help()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except BaseException:  # noqa: BLE001 — the fail-open floor; see the module docstring
        # A HOOK THAT CRASHES MUST NOT BLOCK A SHELL. A broken guard that exits 0 protects
        # nothing, which is strictly better than a broken guard that stops the session from
        # working and gets removed.
        if "--hook" in sys.argv:
            sys.exit(0)
        raise
