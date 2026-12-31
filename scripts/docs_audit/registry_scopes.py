"""The check registry, commit path, suite lock, browser, spec, serve and guard scopes, audit invocation."""

from __future__ import annotations

import ast
import contextlib
import io
import json
import os
import re
import shlex
from pathlib import Path
from typing import Dict, FrozenSet, Iterable, List, Optional, Sequence, Set, Tuple

from . import core
from .core import (
    EXIT_USAGE,
    Finding,
    MECHANICAL,
    ROOT,
    Report,
    Row,
    SELF,
    _STAGED_PATHS,
    _nul_list,
    _sibling,
    _walk,
    entry_parser,
    exists,
    glob_files,
    literals_from_module,
    read,
    rel,
)
from .hygiene import _blank_ts_comments, _make_recipe
from .screens import APP_SRC, APP_TESTS

# ------------------------------------------------------- what `make check` actually runs

CHECKS_REGISTRY = ROOT / "scripts" / "checks.py"
PRE_COMMIT = ROOT / "scripts" / "githooks" / "pre-commit"

# A path inside the repo that a `runs` command names. Used to ask whether the pre-commit hook
# invokes the same thing, which is the only honest way to check the `commit_path` field: the
# hook runs `python3 scripts/docs-audit.py --staged`, never `make docs-audit`, so matching on
# the target name would answer no for the one entry that is genuinely on the commit path.
_RUNS_PATH_RE = re.compile(r"[A-Za-z0-9_./-]+\.(?:py|sh|mjs)")

# AND ITS FLAGS, BECAUSE ONE SCRIPT IS TWO CHECKS HERE. `docs-audit` and `audit-self-test` run
# the same file in different modes, and the hook runs a third — so a path match alone answers
# "on the commit path" for both, which this row caught on its first run against the tree it
# was written for. A check is on that path when the hook invokes its script IN ITS MODE.
#
# MATCHED PER LINE, AND IT WAS MATCHED OVER THE WHOLE FILE UNTIL D92. The sentence above is
# what this always meant; `path in hook and flag in hook` is not that, because the two can sit
# on different lines and mean nothing about each other. Adding a SECOND self-testing check to
# the hook proved it: `--self-test` then appeared in the file for `sigil-check`, and this row
# immediately reported `audit-self-test` — which the hook does not run, and which D18 requires
# it not to — as being on the commit path. A false negative would be worse than the loose
# match: it would report a check as gating commits when nothing runs it.
_RUNS_FLAG_RE = re.compile(r"--[a-z][a-z-]*")

CHECK_ENTRY_KEYS = (
    "target", "runs", "asserts", "needs", "writes",
    "commit_path", "why_off_commit_path", "gates", "governed_by", "shard",
)

# Each entry no shard runs, and the job of `checks.yml` whose step runs it instead. Any other None
# is a silent CI gap. The six in `checks`, and `docs-audit` in `records`, are there because the merge
# tool reads only the named steps of a job (`merge.readyChecks` in .github/stamp.json), so a shard
# would run them again.
SHARDLESS: Dict[str, str] = {
    "unit": "checks",
    "docs-audit": "records",
    "revert-guard": "revert-guard",
    "screen-freshness": "checks",
    "screen-freshness-selftest": "checks",
    "css-var-check": "checks",
    "token-literal-check": "checks",
    "typecheck": "checks",
}

# Each `*-selftest` rule of the Makefile that no registry entry and no workflow runs, with the
# reason. An empty reason counts as none.
UNRUN_SELFTESTS: Dict[str, str] = {}

# The parallel shards `.github/workflows/checks.yml` runs in place of one `make ci-check`.
# A registry entry's `shard` names one of these (without the `ci-check-` prefix), or is None.
CI_SHARD_RULES = ("ci-check-product", "ci-check-product-2", "ci-check-product-3", "ci-check-static", "ci-check-guards-1", "ci-check-guards-2")
CHECK_WORKFLOW = ROOT / ".github" / "workflows" / "checks.yml"


# The marker a non-gating target's recipe has to print, so a reader of a green `make check`
# is not counting a slot that cannot fail among the ones that can (`gates: False` in
# scripts/checks.py). Paired in BOTH directions: a marker in a gating target's recipe is as
# wrong as a missing one in `vale`'s.
_NOT_A_GATE_MARKER = "NOT A GATE:"


def _checks_registry() -> Optional[Tuple[List[dict], dict]]:
    """(CHECKS, NEEDS) out of scripts/checks.py, by literal_eval and never by import.

    Same access `scripts/status.py`'s SOURCES gets, for the same reason: a
    read-only check must not execute the code it is checking.
    """
    if not exists(CHECKS_REGISTRY):
        return None
    values = literals_from_module(CHECKS_REGISTRY)
    entries, needs = values.get("CHECKS"), values.get("NEEDS")
    if not isinstance(entries, (list, tuple)) or not isinstance(needs, dict):
        return None
    return [dict(entry) for entry in entries], dict(needs)


# The one step shape a shard's `run:` may take. Make's own exit code reaches the job (`rc`), the
# skip count is read by `scripts/ci-skip-count.sh`, and nothing else can run in the block: a
# make line in dead code (`if`, a heredoc, after an `exit`) or an `|| true` would let a red
# shard read green. `{target}` is the make target as the step writes it (`ci-check-static`, or
# MATRIX_TARGET in the matrix step) and `{log}` is that target's name in the log path.
SKIP_COUNT_STEP = (
    "set -o pipefail",
    'log="$RUNNER_TEMP/make-{log}.log"',
    "rc=0",
    'make {target} 2>&1 | tee "$log" || rc=$?',
    'scripts/ci-skip-count.sh {target} "$log"',
    'exit "$rc"',
)
MATRIX_TARGET = '"$TARGET"'

# The job-level `if:` of each job the rollup of `checks.yml` needs, by name, of the `queue-deferred`
# marker, and of the rollup itself (claude-settings decision child-ci-split). The shared wiring rule
# passes any of these forms on any job, so this table is what holds each job to its own.
# A lint job runs on a draft, and skips the ready run of a head the draft run already passed.
LINT_IF = "${{ !cancelled() && (github.event.action != 'ready_for_review' || needs.scope.outputs.draft_proven != 'true') }}"
# A heavy job waits for the merge queue's run where the base has one. A failed `scope` runs it.
HEAVY_IF = "${{ !cancelled() && needs.scope.outputs.pr_full != 'false' }}"
# The pass recorder takes no status function, so a failed or skipped need writes no record.
RECORDER_IF = "${{ needs.scope.outputs.pr_full != 'false' }}"
# The marker runs on a pull request run that leaves the full run to the merge queue. The merge tool reads
# its passing row: a marker that never runs would let a head with only that run merge with the queue off.
MARKER_IF = ("${{ !cancelled() && github.event_name == 'pull_request' && needs.scope.outputs.pr_full == 'false' "
             "&& needs.scope.outputs.draft_unqueued == 'false' }}")
# The rollup never runs on a push. It does run on a by-hand run: that run is the remedy for a run
# GitHub never started, and GitHub reads a skipped required check as passing.
ROLLUP_IF = ("${{ always() && github.event_name != 'push' && (github.event_name != 'pull_request' "
             "|| !github.event.pull_request.draft || needs.scope.outputs.draft_unqueued == 'false') }}")
#: None: the job carries no `if:`. Every stage answer comes from `scope`, so it runs on every event.
JOB_IFS: Dict[str, Optional[str]] = {
    "scope": None,
    "ci-static": LINT_IF,
    "revert-guard": LINT_IF,
    "records": LINT_IF,
    "checks": LINT_IF,
    "zizmor": LINT_IF,
    "ci-check": HEAVY_IF,
    "mutation-report": HEAVY_IF,
    "already-passed": HEAVY_IF,
    "browser-scope": HEAVY_IF,
    "design-check": HEAVY_IF,
    "design-check-passed": RECORDER_IF,
    "queue-deferred": MARKER_IF,
}
# The step and job keys that could end a red run green.
_STEP_BAD_KEYS = ("if", "continue-on-error", "shell")
_JOB_BAD_KEYS = ("continue-on-error", "defaults")


def _is_skippable(line: str) -> bool:
    return not line.strip() or line.lstrip().startswith("#")


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _key_of(line: str) -> Tuple[int, str, str]:
    """(column, key, value) of a `key: value` line, past any `- ` list dash."""
    stripped = line.lstrip()
    col = _indent(line)
    dash = re.match(r"-\s+", stripped)
    if dash:
        col, stripped = col + dash.end(), stripped[dash.end():]
    key = re.match(r"([\w-]+)\s*:\s*(.*?)\s*$", stripped)
    return (col, key.group(1), key.group(2)) if key else (col, "", "")


def _expected_step(target: str) -> List[str]:
    log = "$TARGET" if target == MATRIX_TARGET else target
    return [ln.format(target=target, log=log) for ln in SKIP_COUNT_STEP]


def _run_body(lines: List[str], i: int, col: int, rest: str) -> List[str]:
    """The command lines of the `run:` key at line i: its block scalar, or its inline value.
    Blank and comment lines are dropped. A folded `>` block joins its lines into one command
    line, so make never runs as the shape says: its body leads with the indicator, which no
    shape holds, and the caller reports it."""
    if rest[:1] not in ("|", ">"):
        return [rest] if rest else []
    body: List[str] = [rest] if rest[:1] == ">" else []
    for follow in lines[i + 1:]:
        if follow.strip() and _indent(follow) <= col:
            break
        if not _is_skippable(follow):
            body.append(follow.strip())
    return body


def _step_start(lines: List[str], i: int, col: int) -> Optional[int]:
    """The line of the list dash that opens the step holding the key at line i."""
    if re.match(r"\s*-\s", lines[i]):
        return i
    for j in range(i - 1, -1, -1):
        if not _is_skippable(lines[j]) and re.match(r"\s*-\s", lines[j]) and _key_of(lines[j])[0] == col:
            return j
    return None


def _wanted_if(name: str) -> str:
    """What a finding says about the job-level `if:` the job `name` must carry."""
    want = JOB_IFS.get(name)
    if want:
        return "it must be exactly `{0}`.".format(want)
    if name in JOB_IFS:
        return "it must carry no `if:`."
    return "no form is pinned for it in JOB_IFS: name the one it takes."


def _step_end(lines: List[str], start: int) -> int:
    """The line after the step that the list dash at line `start` opens."""
    dash = _indent(lines[start])
    return next((j for j in range(start + 1, len(lines))
                 if not _is_skippable(lines[j]) and _indent(lines[j]) <= dash), len(lines))


def _step_env(lines: List[str], i: int, col: int) -> Dict[str, str]:
    """The `env:` block of the step that holds the key at line i, name to value as written."""
    start = _step_start(lines, i, col)
    if start is None:
        return {}
    env: Dict[str, str] = {}
    inside = False
    for line in lines[start:_step_end(lines, start)]:
        if _is_skippable(line):
            continue
        kcol, key, value = _key_of(line)
        if kcol <= col:
            inside = kcol == col and key == "env" and not value
        elif inside:
            env[key] = value
    return env


def _context_problems(lines: List[str], i: int, col: int, where: str) -> List[str]:
    """What in the step and job around the `run:` at line i could end a red run green."""
    start = _step_start(lines, i, col)
    if start is None:
        return ["{0} is not inside a step of a job.".format(where)]
    dash = _indent(lines[start])
    end = _step_end(lines, start)
    found =["{0}: its step sets `{1}:`, which can end a red run green.".format(where, key)
             for kcol, key, _ in (_key_of(lines[j]) for j in range(start, end) if not _is_skippable(lines[j]))
             if kcol == col and key in _STEP_BAD_KEYS]
    steps = next((j for j in range(start - 1, -1, -1)
                  if re.match(r"\s*steps:\s*$", lines[j]) and _indent(lines[j]) <= dash), None)
    if steps is None:
        return found + ["{0} is not inside a job's `steps:`.".format(where)]
    scol = _indent(lines[steps])
    head = next((j for j in range(steps - 1, -1, -1)
                 if not _is_skippable(lines[j]) and _indent(lines[j]) < scol), None)
    if head is None:
        return found + ["{0} is not inside a job.".format(where)]
    name = lines[head].strip().split(":", 1)[0]
    for j in range(head + 1, len(lines)):
        if _is_skippable(lines[j]):
            continue
        if _indent(lines[j]) <= _indent(lines[head]):
            break
        kcol, key, value = _key_of(lines[j])
        if kcol != scol:
            continue
        if key == "if" and name in EXCLUDED:
            found.append("{0}: its job `{1}` is not in `{2}`'s needs, so a red step there fails nothing.".format(
                where, name, ROLLUP_JOB))
        elif key == "if" and value != JOB_IFS.get(name):
            found.append("{0}: its job `{1}` has the job-level `if: {2}`, and {3}".format(
                where, name, value, _wanted_if(name)))
        elif key in _JOB_BAD_KEYS:
            found.append("{0}: its job sets `{1}:`, which can end a red run green.".format(where, key))
    return found


def _scan_shard_steps(workflow: str) -> Tuple[Set[str], List[str]]:
    """(shards run as a job of their own, problems). A `run:` whose command names a
    `make ci-check-*` target, or MATRIX_TARGET, must be exactly SKIP_COUNT_STEP, in a step with
    no `if:`, `continue-on-error` or `shell:`, in a job outside EXCLUDED whose only `if:` is its own
    form in JOB_IFS and with no `continue-on-error`. Anything else is a problem and the target is no shard."""
    lines = workflow.splitlines()
    shards: Set[str] = set()
    problems: List[str] = []
    for i, line in enumerate(lines):
        col, name, rest = _key_of(line)
        if name != "run" or line.lstrip().startswith("#"):
            continue
        body = _run_body(lines, i, col, rest)
        targets = sorted(set(re.findall(r'\bmake\s+(ci-check-[\w-]+|"\$TARGET")', "\n".join(body))))
        if not targets:
            continue
        where = "`run:` at line {0}".format(i + 1)
        bad: List[str] = []
        if len(targets) != 1 or body != _expected_step(targets[0]):
            bad.append("{0} runs {1} but is not the counted-skip step. Expected exactly, blank and "
                       "comment lines aside:\n{2}".format(
                           where, targets, "\n".join("      " + ln for ln in _expected_step(targets[0]))))
        bad += _context_problems(lines, i, col, where)
        problems += bad
        if not bad and MATRIX_TARGET not in targets:
            shards |= set(targets)
    return shards, problems


def workflow_step_problems(workflow: str) -> List[str]:
    """What is wrong with a shard step in `checks.yml`: not the counted-skip shape, or in a step or
    job that can end a red run green. See SKIP_COUNT_STEP."""
    return _scan_shard_steps(workflow)[1]


def workflow_shards(workflow: str) -> Set[str]:
    """The shards `checks.yml` runs: the matrix targets, and each job that runs one as a
    `make ci-check-*` step of the exact counted-skip shape (`workflow_step_problems` names the
    rest). A commented line is not a run."""
    live = "\n".join(ln for ln in workflow.splitlines() if not ln.lstrip().startswith("#"))
    matrix = re.search(r"target:\s*\[([^\]]*)\]", live)
    listed = {t.strip() for t in matrix.group(1).split(",")} if matrix else set()
    # a shard that runs as a job of its own (`ci-static`, beside the browser matrix)
    return listed | _scan_shard_steps(workflow)[0]


# A step that stands in for a shard runs `make <target>`, exactly. The one exception is pinned here
# whole, because a flag can change what a script checks: the revert guard names its base.
SHARDLESS_COMMANDS: Dict[str, str] = {
    "revert-guard": 'python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"',
}


# A path-gated recipe asks this first, and skips its check when the branch diff does not reach it.
# A push to main and a nightly have no branch diff, so a step that runs such a target sets the env
# that the shard steps set, and those runs take the check whole.
PATH_GATE = "guard-scope.py classify"
WHOLE_RUN_ENV = ("BANCHI_GUARD_SCOPE", "${{ github.event_name != 'pull_request' && 'all' || '' }}")


def shardless_step_problems(workflow: str, job: str, target: str, gated: bool) -> List[str]:
    """Why job `job` of `checks.yml` does not stand in for a shard for `target`. It is [] when a
    step of the job runs `make <target>`, or its command in SHARDLESS_COMMANDS, and nothing else,
    and nothing in the step or the job can skip it or end it green. The job's `if:` is its own form
    in JOB_IFS, which must be LINT_IF: it runs on every head that a shard runs on. Where the
    target's recipe is path gated (`gated`), the step's `env:` also holds WHOLE_RUN_ENV."""
    command = SHARDLESS_COMMANDS.get(target, "make " + target)
    block = _yaml_job_block(workflow, job)
    if block is None:
        return ["`checks.yml` has no job `{0}`, which is to run `{1}`.".format(job, target)]
    found: List[str] = []
    if JOB_IFS.get(job) != LINT_IF:
        found.append("job `{0}` is not pinned to run on every head, so it cannot stand in for a "
                     "shard for `{1}`.".format(job, target))
    lines = block.split("\n")
    blanked = _blank_block_scalars(block)
    for i, line in enumerate(blanked):
        col, key, _ = _key_of(line)
        if key != "run" or line.lstrip().startswith("#"):
            continue
        if _run_body(lines, i, col, _key_of(lines[i])[2]) != [command]:
            continue
        where = "the `{0}` step of job `{1}`".format(target, job)
        found += _context_problems(lines, i, col, where)
        name, value = WHOLE_RUN_ENV
        if gated and _step_env(blanked, i, col).get(name) != value:
            found.append("{0}: the `{1}` recipe is path gated and the step's `env:` does not set "
                         "`{2}: {3}`, so it can skip on a push to main and a nightly.".format(
                             where, target, name, value))
        return found
    return found +["job `{0}` has no step that runs `{1}`, and no shard runs `{2}`.".format(job, command, target)]


# What may stand before `make` in a shell command and still run it.
_SHELL_LEAD = ("then", "do", "else", "time", "exec", "env", "!", "{")


def _make_targets(line: str) -> Set[str]:
    """The targets of each `make` command in one shell line. A `make` inside a string or after a `#`
    is no command. A line that `shlex` cannot split runs nothing, so it can only add a finding."""
    lexer = shlex.shlex(line, posix=True, punctuation_chars=True)
    try:
        words = list(lexer)
    except ValueError:
        return set()
    targets: Set[str] = set()
    at_start, in_make = True, False
    for word in words:
        if word and set(word) <= set(lexer.punctuation_chars):
            at_start, in_make = True, False
        elif in_make:
            targets.add(word)
        elif at_start and word == "make":
            in_make = True
        else:
            at_start = at_start and (word in _SHELL_LEAD or re.match(r"[A-Za-z_]\w*=", word) is not None)
    return targets


def _workflow_make_targets() -> Set[str]:
    """Each target that a `run:` of a workflow beside CHECK_WORKFLOW hands to `make`."""
    targets: Set[str] = set()
    for flow in sorted(CHECK_WORKFLOW.parent.glob("*.yml")):
        lines = read(flow).splitlines()
        for i, line in enumerate(lines):
            col, key, rest = _key_of(line)
            if key == "run" and not line.lstrip().startswith("#"):
                for command in _run_body(lines, i, col, rest):
                    targets |= _make_targets(command)
    return targets


def _check_registry() -> Row:
    """scripts/checks.py, the one list `make check`, `make ci-check` and the CI shards run.

    The suite's composition is DERIVED from the registry, so only what is still hand-kept is
    read here, each leg able to go red on its own:

      - every entry has the full shape, and its `needs` tokens are defined in NEEDS (and NEEDS
        holds no token nobody uses, D80);
      - every entry's target is a rule in the Makefile, so a typo is a finding here and not a
        `make` error on the runner;
      - every `shard` is None or one of CI_SHARD_RULES, every shard has an entry (a shard
        with none fails its job), and `checks.yml`'s matrix lists exactly those shards;
      - an entry with no shard is in SHARDLESS, and the job it names there runs it on every
        head (`shardless_step_problems`);
      - a slot that cannot fail (`gates: False`) says so in its recipe, in both directions;
      - every `*-selftest` rule of the Makefile has an entry, is run by a workflow, or has its
        reason in UNRUN_SELFTESTS.
    """
    loaded = _checks_registry()
    if loaded is None:
        return Row("check registry", MECHANICAL, [Finding(
            rel(CHECKS_REGISTRY),
            "CHECKS and NEEDS could not be read as module-level literals. They are parsed "
            "with `ast.literal_eval` and never imported, so every entry must stay a plain "
            "literal — no helper class, no call, no comprehension.")],
            "the registry file is missing or unreadable, so nothing was checked")

    entries, needs = loaded
    findings: List[Finding] = []
    makefile_text = read(ROOT / "Makefile") if exists(ROOT / "Makefile") else ""
    rules = set(re.findall(r"^([a-z][a-z0-9-]*):", makefile_text, flags=re.M))
    shard_names = {rule[len("ci-check-"):] for rule in CI_SHARD_RULES}
    workflow = read(CHECK_WORKFLOW) if exists(CHECK_WORKFLOW) else ""

    for entry in entries:
        name = str(entry.get("target", "<unnamed>"))
        where = "{0} — {1}".format(rel(CHECKS_REGISTRY), name)
        missing = [key for key in CHECK_ENTRY_KEYS if key not in entry]
        if missing:
            findings.append(Finding(where, "entry is missing: {0}".format(", ".join(missing))))
            continue
        for token in entry["needs"]:
            if token not in needs:
                findings.append(Finding(where, (
                    "`needs` names `{0}`, which NEEDS does not define.\n"
                    "  A token nobody defined is a token nobody can reason about."
                ).format(token)))
        if name not in rules:
            findings.append(Finding(where, (
                "is not a rule in the Makefile, so `make check` would fail on it."
            )))
        if entry["shard"] is None and name not in SHARDLESS:
            findings.append(Finding(where, (
                "`shard` is None, and no CI job runs it. Only {0} may have no shard."
            ).format(", ".join(SHARDLESS))))
        elif entry["shard"] is None:
            gated = any(PATH_GATE in line for line in _make_recipe(makefile_text, name) or [])
            findings += [Finding(where, problem) for problem in
                         shardless_step_problems(workflow, SHARDLESS[name], name, gated)]
        if entry["shard"] is not None and entry["shard"] not in shard_names:
            findings.append(Finding(where, (
                "`shard` is `{0}`. It is None or one of: {1}."
            ).format(entry["shard"], ", ".join(sorted(shard_names)))))

    for shard in sorted(shard_names):
        if not any(entry.get("shard") == shard for entry in entries):
            findings.append(Finding(rel(CHECKS_REGISTRY), (
                "no entry runs in shard `{0}`, so `ci-check-{0}` fails on an empty list."
            ).format(shard)))
    # Each shard is a Makefile rule, or the matrix job fails on the runner and nowhere else.
    for rule in CI_SHARD_RULES:
        if rule not in rules:
            findings.append(Finding("Makefile", (
                "has no `{0}` rule, and `checks.yml` runs it as a shard."
            ).format(rule)))
    # The harness slices: harness/run.py's PARTS and the `harness-K` entries must agree, or a
    # slice of T7 runs in no shard (or twice).
    run_py = read(ROOT / "harness" / "run.py") if exists(ROOT / "harness" / "run.py") else ""
    parts = re.search(r"^PARTS = (\d+)$", run_py, flags=re.M)
    want = {"harness-{0}".format(k) for k in range(1, int(parts.group(1)) + 1)} if parts else None
    have = {str(e.get("target")) for e in entries if re.fullmatch(r"harness-\d+", str(e.get("target")))}
    if want is None or have != want:
        findings.append(Finding(rel(CHECKS_REGISTRY), (
            "the `harness-K` entries are {0} and harness/run.py's PARTS wants {1}.\n"
            "  A missing slice drops its T7 checks from every shard."
        ).format(sorted(have), sorted(want) if want else "a `PARTS = N` line")))
    # Each `harness-K` rule hands the shared recipe its own K, or slice K runs in no shard.
    for name in sorted(want or ()):
        body = _make_recipe(makefile_text, name) or []
        if not any("PART={0}".format(name.rsplit("-", 1)[1]) in line for line in body):
            findings.append(Finding("Makefile - {0}".format(name), (
                "does not pass `PART={0}`, so T7 slice {0} runs in no shard."
            ).format(name.rsplit("-", 1)[1])))
    listed = workflow_shards(workflow)
    if listed != set(CI_SHARD_RULES):
        findings.append(Finding(rel(CHECK_WORKFLOW), (
            "the `ci-check` job's matrix lists {0}, and the shards are {1}.\n"
            "  A shard in no job gates nothing on a pull request."
        ).format(sorted(listed) or "nothing", sorted(CI_SHARD_RULES))))
    for problem in workflow_step_problems(workflow):
        findings.append(Finding(rel(CHECK_WORKFLOW), problem))

    # A self-test that nothing runs proves nothing.
    run_elsewhere = {str(entry.get("target")) for entry in entries} | _workflow_make_targets()
    for name in sorted(rules - run_elsewhere):
        if re.search(r"-self-?test$", name) and not UNRUN_SELFTESTS.get(name):
            findings.append(Finding("Makefile — {0}".format(name), (
                "is a self-test that no entry of {0} and no workflow runs.\n"
                "  Add an entry, or give its reason in `UNRUN_SELFTESTS`."
            ).format(rel(CHECKS_REGISTRY))))

    # NEEDS is a section of this file in D80's sense, and the same rule applies one level
    # down: a vocabulary entry no check claims is a definition with no reader.
    claimed = {token for entry in entries for token in entry.get("needs", ())}
    for token in sorted(set(needs) - claimed):
        findings.append(Finding(rel(CHECKS_REGISTRY), (
            "NEEDS defines `{0}` and no check needs it. Delete it or use it (D80)."
        ).format(token)))

    # ---- a slot in `make check` that cannot fail says so where the run is read ----------
    for entry in entries:
        name = str(entry.get("target", ""))
        if "gates" not in entry:
            continue
        body = _make_recipe(makefile_text, name)
        if body is None:
            continue  # the Makefile-rule leg above already names a missing rule
        printed = any(_NOT_A_GATE_MARKER in line for line in body)
        if not entry["gates"] and not printed:
            findings.append(Finding(
                "Makefile — {0}".format(name),
                "is declared `gates: False` and its recipe never says so.\n"
                "  It occupies a slot in `make check` that cannot fail, and a reader of a "
                "green run counts it among the ones that can. Print `{0}` in the recipe — "
                "the disclosure is the point, not removing the target.".format(
                    _NOT_A_GATE_MARKER),
            ))
        elif entry["gates"] and printed:
            findings.append(Finding(
                "Makefile — {0}".format(name),
                "prints `{0}` and its entry declares `gates: True`. One of the two is "
                "wrong, and the recipe is what a session reads.".format(_NOT_A_GATE_MARKER),
            ))

    ungated = sum(1 for entry in entries if entry.get("gates") is False)
    return Row("check registry", MECHANICAL, findings,
               "{0} checks in run order, {1} declared non-gating".format(len(entries), ungated),
               scanned=len(entries))


## ---- commit-path writes, read from the AST rather than from `checks.py`'s own sentence ----
#
# The row below used to take `writes` on faith: an empty string passed, any text failed. That
# reads the registry's OPINION of itself, never the check's actual Python — a check on the
# commit path could open a file for writing and this row would still print "none of them
# writing", because `writes` and this row's verdict were the same claim typed twice.
#
# WHAT COUNTS AS A WRITE, decided here because it is the hard part:
#
#   - `open(...)` (or its `mode=` keyword) with a mode containing "w", "a", "x" or "+".
#   - `Path`-shaped methods, matched BY NAME because AST carries no types: `write_text`,
#     `write_bytes`, `write`, `writelines`, `touch`, `unlink`, `rmdir`, `mkdir`, `rename`,
#     `chmod`, `symlink_to`, `hardlink_to`. `replace` is dropped from this unresolved-name
#     bucket on purpose — `str.replace()` is common through this file and `Path.replace()` is
#     not, so counting it here would fail the row on ordinary string code. It is still caught
#     as `os.replace(...)`, which is unambiguous.
#   - `os.remove/replace/rename/mkdir/makedirs/rmdir/unlink/chmod/symlink/system/popen`, and
#     `shutil.copy*/move/rmtree/make_archive`, resolved through the file's own top-level
#     `import os` / `import shutil` (or `as` alias) so a same-named method on an unrelated
#     object is not mistaken for the stdlib one.
#   - `subprocess.run/call/Popen/check_call/check_output`, but ONLY when every element of its
#     argv is a literal string and one of those literals is a write-shaped git verb (commit,
#     push, checkout, reset, merge, rm, mv, stash, rebase, cherry-pick, apply, clean, gc,
#     prune, init, add). An argv built from a variable, `*args`, or an f-string is invisible
#     to this reader — see the blind spots below, it is not treated as clean.
#
# MODE-SCOPED, NOT WHOLE-FILE: `docs-audit.py` dispatches on `args.self_test` inside `main()`
# and only ONE branch runs for a given invocation. Scanning the whole file would find every
# `write_text` call inside `--self-test`'s own fixtures and blame them on the plain
# `python3 scripts/docs-audit.py` invocation that never reaches that branch — the same shape
# of false claim this row exists to stop, aimed at itself. So this walks `main()`'s own
# top-level `if` statements, keeps only the branch(es) whose test names a flag this
# INVOCATION actually passes (an `if` testing no flag is not a mode gate and both its arms are
# kept), takes the calls named there as seeds, and closes over every LOCALLY DEFINED function
# reachable from those seeds by a plain `name(...)` call, or by a plain reference to the name
# of a MODULE-LEVEL function, recursively. Module top-level statements (imports, regex `re.compile`, constant tables) are
# always included; they run at import time regardless of mode.
#
# A SCRIPT THAT KEEPS ITS CODE IN A PACKAGE BESIDE IT IS READ THROUGH THE PACKAGE. `docs-audit.py`
# is a thin entry point and every row lives in `scripts/docs_audit/`, so reading the entry alone
# would close over three functions and find no write in code it never opened: a pass that proves
# nothing. Every package the entry imports from its own directory is read as one program, each
# function against its own module's imports. The rows are reached by name reference, not by
# call: `rows.ROWS` names each check and `rows.audit` calls it through the table. Every name a
# package module's top-level statements mention seeds the closure, which is how the checks come
# in. A reference counts as reachable because a function handed around as a value runs. Only a
# module-level function is followed by reference: a nested function or a method shares its name
# with variables and modules (`dispatch`, `error`), and a call is the only proof it is meant.
#
# WHAT THIS CANNOT SEE, stated rather than assumed away:
#   - A write behind an alias this file cannot resolve: `f = Path.write_text; f(p, s)`,
#     or a write reached only through a base class's overridden method (argparse calling
#     `self.error()`, which calls `sys.stderr.write()`, is invisible here for exactly that
#     reason — it is never named as a plain call in this file's own control flow).
#   - A write inside a called LIBRARY. `json.dumps` is read, not written; if a project
#     dependency writes a file on its own initiative, nothing here follows it in.
#   - A write performed by a `subprocess` call whose argv is computed — `git(*args)` in this
#     very file is exactly that shape, called throughout with read-only git subcommands, and
#     every one of those calls is invisible to this reader rather than cleared by it.
#   - A dispatch this file's `main()` does not shape as "an `if` testing a flag, calling one
#     function, then returning" — a script with a different mode-switch shape gets read as
#     whole-file, which over-reports rather than under-reports.
#   - Mode-scoping ITSELF only runs on the invoked script's own `main()`. A write two calls
#     deep inside a function that is only reachable from a *different* branch than the one
#     analyzed is correctly excluded; a write reachable from BOTH branches by different
#     names (unusual) is correctly included once either branch is taken.
#
# Measured against the two checks this applies to: `docs-audit` (`python3 scripts/docs-audit.py`,
# no flags) closes over the package's check functions and finds no write evidence — `self_test()`
# and its fixture writers are provably excluded, not merely assumed off-path, and the two opaque
# `subprocess` calls in its reachable set (`git(*args)` and a `node scripts/user-strings.mjs ...`
# invocation whose argv is spread from a `*args` parameter) are named above rather than
# cleared. `sigil-check` (both `--self-test` and its bare invocation, since the hook runs both)
# contains no write-shaped call of any kind — it does not import `os`, `shutil` or `subprocess`
# at all. So `scripts/docs-audit.py`'s own docstring claim, "THE AUDIT NEVER WRITES", HOLDS for
# the reachable code this reads, with the blind spots above never having been asked to clear it.

_WRITE_METHODS_UNRESOLVED_ROOT = frozenset({
    "write_text", "write_bytes", "write", "writelines", "touch",
    "unlink", "rmdir", "mkdir", "rename", "chmod", "symlink_to", "hardlink_to",
})
_OS_WRITE_FUNCS = frozenset({
    "remove", "replace", "rename", "mkdir", "makedirs", "rmdir", "unlink",
    "chmod", "symlink", "system", "popen",
})
_SHUTIL_WRITE_FUNCS = frozenset({"copy", "copyfile", "copy2", "copytree", "move", "rmtree",
                                 "make_archive"})
_SUBPROCESS_FUNCS = frozenset({"run", "call", "Popen", "check_call", "check_output"})
_SUBPROCESS_WRITE_TOKENS = frozenset({
    "commit", "push", "checkout", "reset", "merge", "rm", "mv", "stash", "rebase",
    "cherry-pick", "apply", "clean", "gc", "prune", "init", "add",
})


def _import_aliases(tree: ast.Module) -> Dict[str, str]:
    """Every `import x` / `import x as y` in the file -> real module name, for `os`/`shutil`/
    etc. Walked over the WHOLE module rather than only its top level, because a local
    `import shutil as _sh` inside a function is exactly as real as one at the top."""
    aliases: Dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                aliases[alias.asname or root] = root
    return aliases


def _attr_root_module(value: ast.expr, aliases: Dict[str, str]) -> Optional[str]:
    """For `os.remove(...)`'s `os`, the real module name behind the name — or None."""
    if isinstance(value, ast.Name):
        return aliases.get(value.id)
    return None


def _static_str_list(node: Optional[ast.expr]) -> Optional[List[str]]:
    """A `[...]`/`(...)` of only string literals, or None if any element is not one."""
    if not isinstance(node, (ast.List, ast.Tuple)):
        return None
    out: List[str] = []
    for elt in node.elts:
        if isinstance(elt, ast.Constant) and isinstance(elt.value, str):
            out.append(elt.value)
        else:
            return None
    return out


_PARSED: Dict[str, ast.Module] = {}


def _parse(source: str) -> ast.Module:
    """`ast.parse`, once per distinct source text: the commit-path row reads the same few
    files for every `checks.py` entry, and the self-test runs that row a dozen times."""
    if source not in _PARSED:
        _PARSED[source] = ast.parse(source)
    return _PARSED[source]


def _write_evidence(nodes: Iterable[ast.AST], aliases: Dict[str, str]) -> List[str]:
    """Write-shaped `Call` nodes under `nodes`, per the vocabulary argued above."""
    evidence: List[str] = []
    for root in nodes:
        for node in ast.walk(root):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            line = getattr(node, "lineno", "?")
            if isinstance(func, ast.Name) and func.id == "open":
                mode = None
                if len(node.args) >= 2 and isinstance(node.args[1], ast.Constant):
                    mode = node.args[1].value
                for kw in node.keywords:
                    if kw.arg == "mode" and isinstance(kw.value, ast.Constant):
                        mode = kw.value.value
                if isinstance(mode, str) and any(c in mode for c in "wax+"):
                    evidence.append("open(..., mode={0!r}) at line {1}".format(mode, line))
                continue
            if not isinstance(func, ast.Attribute):
                continue
            attr = func.attr
            root_mod = _attr_root_module(func.value, aliases)
            if root_mod == "os" and attr in _OS_WRITE_FUNCS:
                evidence.append("os.{0}(...) at line {1}".format(attr, line))
            elif root_mod == "shutil" and attr in _SHUTIL_WRITE_FUNCS:
                evidence.append("shutil.{0}(...) at line {1}".format(attr, line))
            elif root_mod == "subprocess" and attr in _SUBPROCESS_FUNCS:
                argv = _static_str_list(node.args[0] if node.args else None)
                if argv is None:
                    continue  # opaque argv — a named blind spot, never counted as clean
                if any(tok in _SUBPROCESS_WRITE_TOKENS for tok in argv):
                    evidence.append("subprocess.{0}({1!r}) at line {2}".format(attr, argv, line))
            elif root_mod is None and attr in _WRITE_METHODS_UNRESOLVED_ROOT:
                evidence.append(".{0}(...) at line {1}".format(attr, line))
    return sorted(set(evidence))


def _mode_test_flags(test: ast.expr) -> Set[str]:
    """Flags an `if` test names, either as a literal (`"--self-test" in argv`) or as an
    `args.<dest>` attribute (`if args.self_test:`), normalized to `--dashed-form`."""
    flags: Set[str] = set()
    for node in ast.walk(test):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if node.value.startswith("--"):
                flags.add(node.value)
        elif isinstance(node, ast.Attribute) and not node.attr.startswith("__"):
            flags.add("--" + node.attr.replace("_", "-"))
    return flags


def _calls_in(stmts: Sequence[ast.stmt]) -> Set[str]:
    """Plain `name(...)` call targets under `stmts` — never `obj.method(...)`, which this
    reader cannot resolve to a local function without running the program."""
    names: Set[str] = set()
    for stmt in stmts:
        for node in ast.walk(stmt):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                names.add(node.func.id)
    return names


def _has_return(stmts: Sequence[ast.stmt]) -> bool:
    return any(isinstance(n, ast.Return) for stmt in stmts for n in ast.walk(stmt))


def _entry_point_seeds(main_fn: ast.FunctionDef, invocation_flags: FrozenSet[str]) -> Set[str]:
    """Which of `main()`'s own calls actually run for one invocation, given its flags.

    Reads `main()`'s top-level statements in order. A plain statement always contributes its
    calls. An `if` whose test names no flag (`_mode_test_flags` finds nothing) is not a mode
    gate — both its arms are read, conservatively, since this reader cannot evaluate the
    condition. An `if` that DOES name a flag is a mode gate: its body's calls are taken only
    when that flag is in `invocation_flags`, and if that body contains a `return`, nothing
    after it in `main()` runs for this invocation either (the common `if args.x: return y()`
    early-exit shape both scripts here use).
    """
    seeds: Set[str] = set()
    for stmt in main_fn.body:
        if isinstance(stmt, ast.If):
            flags_here = _mode_test_flags(stmt.test)
            if not flags_here:
                seeds |= _calls_in(stmt.body)
                seeds |= _calls_in(stmt.orelse)
                continue
            if flags_here & invocation_flags:
                seeds |= _calls_in(stmt.body)
                if _has_return(stmt.body):
                    return seeds
            continue
        seeds |= _calls_in([stmt])
    return seeds


def _local_functions(tree: ast.Module) -> Dict[str, ast.AST]:
    return {n.name: n for n in ast.walk(tree)
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}


def _call_closure(seed_names: Iterable[str], funcs: Dict[str, List[Tuple[ast.AST, Dict[str, str]]]],
                  module_level: Optional[Set[str]] = None,
                  ) -> List[Tuple[ast.AST, Dict[str, str]]]:
    """Every locally defined function reachable from `seed_names`, transitively, each with the
    import aliases of the module it is defined in. A function is reached by a plain `name(...)`
    call, or, when it is module-level, by a plain reference to its name; `obj.method(...)` is not
    followed — see the blind spots above. Every function of a given name is taken, since two
    modules may define one.
    """
    by_reference = module_level if module_level is not None else set()
    visited: Set[str] = set()
    frontier: Set[str] = set(seed_names)
    nodes: List[Tuple[ast.AST, Dict[str, str]]] = []
    while frontier:
        name = frontier.pop()
        if name in visited:
            continue
        visited.add(name)
        for fn, aliases in funcs.get(name, []):
            nodes.append((fn, aliases))
            for node in ast.walk(fn):
                if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                        and node.func.id not in visited):
                    frontier.add(node.func.id)
                elif isinstance(node, ast.Name) and node.id in by_reference and node.id not in visited:
                    frontier.add(node.id)
    return nodes


def _package_trees(script: Path, tree: ast.Module) -> List[ast.Module]:
    """The parsed modules of every package `script` imports from its own directory.

    A package here is a directory beside the script that holds an `__init__.py`. Read through
    `read` and `glob_files`, so `--staged` sees the index, the same as every other source.
    """
    roots: Set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and not node.level:
            roots.add(node.module.split(".")[0])
        elif isinstance(node, ast.Import):
            roots.update(alias.name.split(".")[0] for alias in node.names)
    trees: List[ast.Module] = []
    for root in sorted(roots):
        directory = script.parent / root
        if not exists(directory / "__init__.py"):
            continue
        for module_path in glob_files(directory, "*.py"):
            try:
                trees.append(_parse(read(module_path)))
            except SyntaxError:
                continue
    return trees


def _split_invocations(runs: str) -> List[Tuple[str, FrozenSet[str]]]:
    """`entry["runs"]` into (script path, flags) pairs, one per `&&`/`;`-joined command.

    `sigil-check` runs its script TWICE in one hook step, once with `--self-test` and once
    bare, and the hook literally executes both — so both are separate invocations to analyze,
    not one union of flags. A `|` pipeline or a subshell would not be split correctly; neither
    shape appears in `scripts/checks.py` today.
    """
    out: List[Tuple[str, FrozenSet[str]]] = []
    for part in re.split(r"&&|;", runs):
        paths = _RUNS_PATH_RE.findall(part)
        script = next((p for p in paths if p.endswith(".py")), None)
        if script is None:
            continue
        flags = frozenset(_RUNS_FLAG_RE.findall(part))
        out.append((script, flags))
    return out


def _commit_path_write_evidence(entry: dict) -> Optional[List[str]]:
    """Write evidence for one `checks.py` entry's `runs`, mode-scoped per invocation.

    None means no `.py` invocation could be read at all (a shell pipeline, a missing file,
    a syntax error) — the caller reports that as its own finding rather than guessing clean.
    """
    invocations = _split_invocations(str(entry.get("runs", "")))
    if not invocations:
        return None
    evidence: List[str] = []
    saw_any = False
    for script, flags in invocations:
        path = ROOT / script
        if not exists(path):
            continue
        try:
            tree = _parse(read(path))
        except SyntaxError:
            continue
        saw_any = True
        aliases = _import_aliases(tree)
        own_funcs = _local_functions(tree)
        funcs: Dict[str, List[Tuple[ast.AST, Dict[str, str]]]] = {
            name: [(fn, aliases)] for name, fn in own_funcs.items()}
        main_fn = own_funcs.get("main")
        top_level = [s for s in tree.body
                     if not isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef,
                                            ast.ClassDef, ast.Import, ast.ImportFrom))]
        package_top: List[Tuple[ast.stmt, Dict[str, str]]] = []
        package_seeds: Set[str] = set()
        module_level: Set[str] = {n.name for n in tree.body if isinstance(n, ast.FunctionDef)}
        for package_tree in _package_trees(path, tree):
            package_aliases = _import_aliases(package_tree)
            module_level.update(n.name for n in package_tree.body if isinstance(n, ast.FunctionDef))
            for name, fn in _local_functions(package_tree).items():
                funcs.setdefault(name, []).append((fn, package_aliases))
            for stmt in package_tree.body:
                if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef,
                                     ast.Import, ast.ImportFrom)):
                    continue
                package_top.append((stmt, package_aliases))
                package_seeds.update(n.id for n in ast.walk(stmt) if isinstance(n, ast.Name))
        package_seeds &= module_level
        if main_fn is None:
            # No `main()` to mode-scope from — read the whole module rather than guess a mode.
            nodes = [pair for pairs in funcs.values() for pair in pairs]
        else:
            seeds = _entry_point_seeds(main_fn, flags) | package_seeds
            nodes = _call_closure(seeds, funcs, module_level)
        for fn, fn_aliases in nodes:
            evidence.extend(_write_evidence([fn], fn_aliases))
        evidence.extend(_write_evidence(top_level, aliases))
        for stmt, stmt_aliases in package_top:
            evidence.extend(_write_evidence([stmt], stmt_aliases))
    if not saw_any:
        return None
    return sorted(set(evidence))


def check_commit_path(report: Report) -> None:
    """D18, asserted mechanically for the first time.

    **Nothing that writes may run on the path that decides whether a commit proceeds.** That
    rule is quoted in five Makefile comments, in `docs/decisions/` D18 and D16, and in the
    header of every self-test it governs — and until this row it was enforced by nobody. It is
    the most-cited rule in this repo with the least machinery behind it.

    Four claims, and the fourth is the one with teeth — and reads the CODE, not `checks.py`'s
    own sentence about itself (see the block comment above this function for what "reads" is
    defined to mean, and what it cannot see):

      1. `commit_path` agrees with `scripts/githooks/pre-commit`. Asked of the SCRIPT the
         entry runs and never of the target name: the hook invokes
         `python3 scripts/docs-audit.py --staged`, so a name match would answer no for the one
         entry that is genuinely on that path.
      2. `why_off_commit_path` is present exactly where `commit_path` is false. An entry
         claiming both, or neither, is describing nothing.
      3. A commit-path entry whose AST shows write evidence and whose `writes` field is empty
         fails. This is the defect this row exists to fix: `writes` was read as true/false
         with nobody ever inspecting the source it claims to summarize.
      4. A commit-path entry whose `writes` field is non-empty and whose AST shows no write
         evidence fails too — a stale declaration is checked in both directions, the same
         discipline `t3_join_coverage`'s own docstring argues for the join
         ("a one-directional check passes on that bug").

    A check whose `runs` names no repository path — `npm --prefix app run lint`, the vale
    pipeline — cannot be on the commit path, because the hook runs a bare python3 with nothing
    installed. So the absence of a path is itself the answer, rather than a case this row
    declines to judge.
    """
    loaded = _checks_registry()
    if loaded is None:
        report.add("commit path", MECHANICAL, [Finding(
            rel(CHECKS_REGISTRY), "CHECKS could not be read; see the `check registry` row.")])
        return
    if not exists(PRE_COMMIT):
        report.add("commit path", MECHANICAL, [Finding(
            rel(PRE_COMMIT),
            "does not exist, and every entry's `commit_path` is a claim about it.")])
        return

    entries, _ = loaded
    hook = read(PRE_COMMIT)
    findings: List[Finding] = []
    on_path = 0
    verified = 0

    for entry in entries:
        if not all(key in entry for key in CHECK_ENTRY_KEYS):
            continue  # `check registry` reports the shape; this row does not repeat it
        name = entry["target"]
        where = "{0} — {1}".format(rel(CHECKS_REGISTRY), name)
        paths = _RUNS_PATH_RE.findall(entry["runs"])
        flags = _RUNS_FLAG_RE.findall(entry["runs"])
        invoked = any(
            any(path in line for path in paths) and all(flag in line for flag in flags)
            for line in hook.splitlines()
        )
        claimed = bool(entry["commit_path"])

        if claimed and not invoked:
            findings.append(Finding(where, (
                "claims the commit path, and {0} invokes none of {1}."
            ).format(rel(PRE_COMMIT), ", ".join(paths) or "the commands it runs")))
        elif invoked and not claimed:
            findings.append(Finding(where, (
                "says it is off the commit path, but {0} runs {1} in that mode.\n"
                "  Whichever is wrong, D18 is being reasoned about from a false premise."
            ).format(rel(PRE_COMMIT), ", ".join(p for p in paths if p in hook))))

        if claimed:
            on_path += 1
            declared_writes = bool(entry["writes"])
            evidence = _commit_path_write_evidence(entry)
            if evidence is None:
                findings.append(Finding(where, (
                    "claims the commit path, and no `.py` invocation in `runs` could be "
                    "parsed to check it — nothing here says clean, and this row will not "
                    "guess. Fix `runs`, or read it by hand and record why not.")))
            else:
                verified += 1
                code_writes = bool(evidence)
                if code_writes and declared_writes:
                    findings.append(Finding(where, (
                        "IS ON THE COMMIT PATH AND WRITES: {0}\n"
                        "  D18: nothing that writes may run on the path that decides whether "
                        "a\n  commit proceeds. An agent that can edit what its own gate reads "
                        "will."
                    ).format(entry["writes"])))
                elif code_writes and not declared_writes:
                    findings.append(Finding(where, (
                        "IS ON THE COMMIT PATH AND WRITES, AND `writes` SAYS NOTHING: {0}\n"
                        "  This is the defect `commit path` exists to catch: `writes` was "
                        "read\n  as true/false with nobody inspecting the source it claims "
                        "to summarize.\n  D18: nothing that writes may run on the path that "
                        "decides whether a\n  commit proceeds."
                    ).format("; ".join(evidence))))
                elif declared_writes and not code_writes:
                    findings.append(Finding(where, (
                        "declares `writes`: {0!r}, and the AST reads no write on this "
                        "invocation's reachable path.\n"
                        "  A stale declaration is checked in both directions here — see this "
                        "row's own comment for what the read can and cannot see before "
                        "trusting either side."
                    ).format(entry["writes"])))
            if entry["why_off_commit_path"]:
                findings.append(Finding(where, (
                    "claims the commit path and also carries `why_off_commit_path`.")))
        elif not entry["why_off_commit_path"]:
            findings.append(Finding(where, (
                "is off the commit path and says nothing about why.\n"
                "  D18 or a toolchain — the reason is what a later session needs, and it is\n"
                "  the field that stops one being moved back on to the path by tidiness.")))

    report.add("commit path", MECHANICAL, findings,
               "{0} of {1} on the commit path, {2} of them read against source, none "
               "writing".format(on_path, len(entries), verified),
               scanned=len(entries))


# ------------------------------------------------ the browser fleet, and the lock it takes
#
# `make design-check` is the one target here that spends the whole machine — Playwright's
# `fullyParallel` at half the cores, each worker a Chromium context over its own Vite dev
# server. D43 gave every checkout its own ports and its own store; the CPU is what it could
# not copy, and two trees running the fleet at once starve each other into failures that are
# not in the code (D122, and `scripts/suite-lock.py` carries the 2026-09-07 measurement).
#
# THE GUARD IS ONE LINE OF ONE RECIPE, WHICH IS EXACTLY THE KIND OF LINE THAT GOES MISSING.
# A second browser suite landing under its own target would be unguarded and green, and the
# only symptom would be somebody else's re-run. So this row reads the RUNNER rather than the
# target name: any npm script whose command is `playwright test` is a fleet, and every
# Makefile recipe that reaches one has to go through the lock.
SUITE_LOCK_SCRIPT = ROOT / "scripts" / "suite-lock.py"

#: What makes a script a fleet: `playwright test`, the only runner here that draws pages in
#: PARALLEL. `scripts/screenshot.sh` and `scripts/screenshot.mjs` render one page at a time and
#: are deliberately NOT covered — see D122, which argues the exclusion on the SHAPE of the run
#: rather than on a command name, having named a stale one for a day and been corrected.
_FLEET_RUNNER_RE = re.compile(r"\bplaywright\s+test\b")

#: The unit tier runs the same runner with NO browser and NO dev server (`app/playwright.unit.config.ts`),
#: a two-second single process that starves nothing. Only a script that IS exactly this command is
#: not a fleet: a substring match let `<unit command> && playwright test` hide a real one.
UNIT_COMMAND = "playwright test -c playwright.unit.config.ts"


def fleet_scripts(scripts: "Dict[str, str]") -> List[str]:
    """The npm scripts that start a Playwright fleet: every `playwright test` but the unit command."""
    return sorted(name for name, body in scripts.items()
                  if _FLEET_RUNNER_RE.search(body) and body.strip() != UNIT_COMMAND)

#: The runners this row reads besides the Makefile and app/package.json. A fleet does not have to
#: arrive as an npm script: `scripts/screenshot.sh` is a shell script that shells out to a node
#: script that drives Playwright, and either could grow `playwright test` without touching a
#: recipe. Reading them is what makes the previous comment a checked claim rather than a promise.
FLEET_RUNNER_SCRIPTS = ("screenshot.sh", "screenshot.mjs")


def _npm_run_re(script: str) -> "re.Pattern[str]":
    """A recipe line reaching an npm script, with or without `--prefix`."""
    return re.compile(r"\bnpm\b[^\n]*\brun\s+" + re.escape(script) + r"\b")


def check_suite_lock(report: Report) -> None:
    """Every Makefile recipe that starts a Playwright fleet goes through the lock.

    MECHANICAL, and in both directions: a fleet script no recipe reaches is reported as much
    as a recipe that reaches one without the lock. The first is the drift that would happen —
    a new browser target, written from the old one, without the line that matters.

    IT REFUSES TO GO QUIET, on `check census`'s reasoning. If `app/package.json` holds no
    script this row recognises as a fleet, that is REPORTED rather than passed: the runner
    was renamed or the suite moved, and either way a guard that silently starts covering
    nothing is the failure it exists to prevent.

    IT READS THE OTHER RUNNERS TOO, AND THAT IS THE DIRECTION D122 GOT WRONG ONCE. A fleet does
    not have to arrive as an npm script — `scripts/screenshot.sh` shells out to
    `scripts/screenshot.mjs`, which drives Playwright directly, and either could grow
    `playwright test` without a recipe changing. D122's first draft excluded that path by NAME
    (`playwright screenshot`), and the name was stale the day it merged. Reading the files is
    what turns "those render one page at a time" from a promise into a checked claim.

    WHAT IT DOES NOT CHECK: that the lock WORKS. `make suite-lock-selftest` does that, by
    violating it. This row settles only that the thing which spends the machine is behind it.
    """
    findings: List[Finding] = []

    if not exists(SUITE_LOCK_SCRIPT):
        report.add("suite lock", MECHANICAL, [Finding(
            rel(SUITE_LOCK_SCRIPT),
            "does not exist, and `make design-check` is written to run through it.")])
        return

    try:
        package = json.loads(read(ROOT / "app" / "package.json"))
        scripts = {str(k): str(v) for k, v in (package.get("scripts") or {}).items()}
    except (OSError, ValueError) as exc:
        report.add("suite lock", MECHANICAL, [Finding(
            "app/package.json", "could not be read, so no fleet can be identified.\n%s" % exc)])
        return

    fleets = fleet_scripts(scripts)
    if not fleets:
        report.add("suite lock", MECHANICAL, [Finding(
            "app/package.json", (
                "holds no script that runs `playwright test`, so this row is watching\n"
                "  nothing. Either the fleet moved or the runner was renamed — the pattern\n"
                "  has to move with it, or the guard covers a suite that no longer exists."))])
        return

    lines = read(ROOT / "Makefile").splitlines()
    for script in fleets:
        pattern = _npm_run_re(script)
        callers = [(n + 1, line) for n, line in enumerate(lines)
                   if line.startswith("\t") and pattern.search(line)]
        if not callers:
            findings.append(Finding("app/package.json", (
                "`{0}` runs a Playwright fleet and no Makefile recipe reaches it.\n"
                "  A fleet nobody can start is dead, and a fleet started from somewhere this\n"
                "  row cannot see is unguarded. Either is worth a look."
            ).format(script)))
            continue
        for line_no, line in callers:
            if "suite-lock.py" not in line:
                findings.append(Finding("Makefile:{0}".format(line_no), (
                    "starts the `{0}` fleet without taking the machine-wide lock.\n"
                    "  Two fleets at once starve each other and BOTH report failures that are\n"
                    "  not in the code. Run it through `python3 scripts/suite-lock.py run -- "
                    "…` (D122)."
                ).format(script)))

    # The direct form, which no npm script mediates: a recipe calling the runner itself.
    for n, line in enumerate(lines):
        if not line.startswith("\t") or not _FLEET_RUNNER_RE.search(line):
            continue
        if "suite-lock.py" not in line:
            findings.append(Finding("Makefile:{0}".format(n + 1), (
                "runs `playwright test` directly without taking the machine-wide lock "
                "(D122).")))

    # The runners D122 excludes by SHAPE. Each is expected to exist and to stay serial; a
    # `playwright test` appearing in one is a fleet that reaches no recipe this row can read.
    for name in FLEET_RUNNER_SCRIPTS:
        target = ROOT / "scripts" / name
        if not exists(target):
            findings.append(Finding("scripts/{0}".format(name), (
                "does not exist, and D122 excludes `make screenshot` from the lock on the\n"
                "  strength of what this file does. Either it moved, or the exclusion needs\n"
                "  re-arguing against whatever replaced it.")))
            continue
        for n, line in enumerate(read(target).splitlines()):
            if _FLEET_RUNNER_RE.search(line) and "suite-lock.py" not in line:
                findings.append(Finding("scripts/{0}:{1}".format(name, n + 1), (
                    "runs `playwright test`, so it is a fleet. D122 excludes this file from\n"
                    "  the machine-wide lock because it renders one page at a time; that\n"
                    "  argument does not survive a parallel runner. Take the lock, or reopen\n"
                    "  D122's exclusion.")))

    report.add("suite lock", MECHANICAL, findings,
               "{0} fleet script{1} behind the lock, {2} serial renderers still serial".format(
                   len(fleets), "" if len(fleets) == 1 else "s", len(FLEET_RUNNER_SCRIPTS)),
               scanned=len(fleets) + len(FLEET_RUNNER_SCRIPTS))


# ------------------------------------------------------------ the browser matrix's scope
#
# `.github/workflows/checks.yml` runs its browser matrix on a pull request only when the change
# touches a path `scripts/browser-scope.py:SCOPE` names (D141). A path filter is the one gate
# whose failure is INVISIBLE: too narrow, and the matrix stops running for a class of change,
# the run is green because it never happened, and the green is believed. That is the armed
# hook's defect from `scripts/githooks/pre-commit`'s own header, one level up — and the reason
# D141 rules that the filter does not ship without this row.
#
# THE LIST IS RECONCILED AGAINST WHAT THE SUITE LOADS, NOT AGAINST A SECOND LIST. Each
# dependency below is READ from the thing that creates it: Playwright's `testDir`, its reporter
# and its imports out of `app/playwright.config.ts`; Vite's root out of `app/vite.config.ts`,
# with any relative literal there that reaches outside `app/`; every code string in a spec or
# a module that names a tracked file outside `app/` (how `cadence.spec.ts`'s traces are found);
# every `scripts/` file the `design-check` recipe names; and the gate's own two files. A
# dependency the scope does not cover fails; an entry that covers nothing tracked fails; a
# `within` narrowing that names a recipe the Makefile no longer has fails.
#
# AND THE WIRING IS READ, because a list nothing consults is a list. The workflow must run the
# classifier from some job, `design-check` must need that job and read its answer in the
# FAIL-OPEN spelling — `!= 'false'` under `!cancelled()` — the `on:` block may carry no path
# filter (that would gate `ci-check`, `revert-guard` and `already-passed` too, which D141
# forbids), and `design-check-passed` may not run on a skipped matrix, or a tree no browser
# saw would earn D136's pass record.
#
# WHAT IT CANNOT SEE, by name: a path a spec composes at runtime from pieces; a Vite
# `server.fs.allow` widening written in a form these regexes do not read; and a code string
# on the same line as a `//` inside a URL, which the comment blanker takes with it. Each is a
# miss and never a false finding.
BROWSER_SCOPE_SCRIPT = ROOT / "scripts" / "browser-scope.py"
SERVE_SCOPE_SCRIPT = ROOT / "scripts" / "serve-scope.py"
SERVE_SELFTEST_SCRIPT = ROOT / "scripts" / "serve-selftest.py"
GUARD_SCOPE_SCRIPT = ROOT / "scripts" / "guard-scope.py"
CHECK_WORKFLOW = ROOT / ".github" / "workflows" / "checks.yml"
PLAYWRIGHT_CONFIG = ROOT / "app" / "playwright.config.ts"
VITE_CONFIG = ROOT / "app" / "vite.config.ts"
APP_DIR = ROOT / "app"

#: A code string naming something tracked outside `app/` — the shape `cadence.spec.ts` keys
#: its TRACES table by. The prefixes are the tree's top-level directories a spec could plausibly
#: read; a literal that resolves to nothing tracked is prose and is ignored.
_REPO_LITERAL_RE = re.compile(
    r"""['"`]((?:harness|docs|fixtures|scripts|server|store|pipeline|cli|identify|geometry|"""
    r"""codes|demo-assets|inventory)/[\w./@+-]+)['"`]"""
)
#: A `./x` or `../x` literal in one of the two configs — an import, a `testDir`, a reporter
#: path, an alias target. Resolved against `app/`; the ones that leave it are dependencies.
_RELATIVE_LITERAL_RE = re.compile(r"""['"`](\.\.?/[^'"`\n]*)['"`]""")
_TESTDIR_RE = re.compile(r"\btestDir:\s*['\"]([^'\"]+)['\"]")
_VITE_ROOT_RE = re.compile(r"^\s*root:\s*['\"]([^'\"]+)['\"]", re.M)
_SCOPE_STEP_RE = re.compile(r"python3\s+scripts/browser-scope\.py\s+classify\b")
_YAML_JOB_KEY_RE = re.compile(r"^  ([a-z][\w-]*):\s*$")


def _tracked_paths() -> Set[str]:
    """Every tracked path, from the index in staged mode and from git otherwise."""
    return set(core._INDEX_PATHS) if core._INDEX_PATHS is not None else _nul_list("ls-files", "-z")


def _app_relative(literal: str, base_dir: Path = APP_DIR) -> str:
    """A relative literal from a file in `base_dir`, as a repo-relative path (never resolved
    through the filesystem, so a target that does not exist still has a name)."""
    return os.path.relpath(os.path.normpath(str(base_dir / literal)), str(ROOT))


def _import_target(name: str, tracked: Set[str]) -> str:
    """`./devPort` is `app/devPort.ts` on disk; try the resolutions Node would."""
    for suffix in ("", ".ts", ".tsx", "/index.ts"):
        candidate = _app_relative(name + suffix)
        if candidate in tracked:
            return candidate
    return _app_relative(name)


def _yaml_top_block(text: str, key: str) -> Optional[str]:
    """The lines of one top-level key of a workflow file, up to the next top-level key."""
    lines = text.split("\n")
    out: List[str] = []
    inside = False
    for line in lines:
        if re.match(r"^" + re.escape(key) + r":", line):
            inside = True
            out.append(line)
            continue
        if inside:
            if re.match(r"^[a-z]", line):
                break
            out.append(line)
    return "\n".join(out) if out else None


def _yaml_job_block(text: str, name: str) -> Optional[str]:
    """One job's lines, from its key to the next job key at the same indent."""
    lines = text.split("\n")
    out: List[str] = []
    inside = False
    for line in lines:
        key = _YAML_JOB_KEY_RE.match(line)
        if key and key.group(1) == name:
            inside = True
            out.append(line)
            continue
        if inside:
            if key:
                break
            out.append(line)
    return "\n".join(out) if out else None


#: What the pass recorder's own gate step must read: the six conditions a tree needs before a
#: browser-tested record may be written for it. `{job}` is the classifier's job.
_RECORD_GATE_ANSWER = "steps.gate.outputs.record == 'true'"
#: The checkout and the shard times warning may also run off a pull request: neither writes a record.
_RECORD_OR_OFF_PR = f"({_RECORD_GATE_ANSWER} || github.event_name != 'pull_request')"


def _never_runs(step: str) -> bool:
    """A step under `if: false` never runs, so no gate need hold it. Such a step is how a job
    downloads claude-settings for the hang stop."""
    return re.search(r"^ {8}if: false\s*$", step, re.M) is not None


def _writes_no_record(step: str) -> bool:
    """A step that may take the wider gate, read off its own keys: its `uses:` is the checkout, or a
    command of its `run:` is the shard times warning. Text a step only prints does not count."""
    if re.search(r"^(?: {8})?uses:\s*actions/checkout@", step, re.M):
        return True
    lines = step.split("\n")
    return any(
        command.startswith("python3 scripts/browser-scope.py shard-drift ")
        for i, line in enumerate(lines) if (key := re.match(r"(?: {8})?run:\s*(.*)$", line))
        for command in _run_body(lines, i, 8, key.group(1)))


def _recorder_findings(where: str, passed: str, job: Optional[str]) -> List[Tuple[str, str]]:
    """The pass recorder read off its own steps: a gate first, every later step that can run gated on it."""
    out: List[Tuple[str, str]] = []
    # Comment lines never count: a comment that quotes the gate is not the gate.
    body = "\n".join(ln for ln in passed.split("\n") if not ln.lstrip().startswith("#"))
    needs = re.search(r"^\s*needs:\s*(.+)$", body, re.M)
    wanted_jobs = ["design-check", "already-passed", "ci-static", "scope"] + ([job] if job else [])
    missing_needs = [n for n in wanted_jobs if needs is None or not re.search(rf"[\[\s,]{re.escape(n)}[\],\s]", needs.group(1))]
    if missing_needs:
        out.append((where, (
            f"`design-check-passed` does not `need` `{missing_needs[0]}`, so its gate or its `if:` would\n"
            "  read an empty answer from it.")))
    steps = re.split(r"^      - ", body.split("\n    steps:\n", 1)[-1], flags=re.M)[1:]
    gate = next((s for s in steps if re.search(r"^\s*id:\s*gate\s*$", s, re.M)), None)
    if gate is None:
        return out + [(where, (
            "`design-check-passed` has no step with `id: gate`, so nothing decides once whether this\n"
            "  tree earns a pass record and the steps below each decide for themselves."))]
    if steps[0] is not gate:
        out.append((where, "`design-check-passed`'s gate is not its first step, so a step before it runs unconditionally."))
    conditions = [
        "needs.design-check.result == 'success'",
        "needs.already-passed.outputs.skip != 'true'",
        "needs.ci-static.result == 'success'",
        "needs.browser-scope.outputs.partial != 'true'",
        "github.event_name != 'push'",
    ]
    if job:
        conditions.insert(1, f"needs.{job}.outputs.run != 'false'")
    # The job-level `if:` is the `pr_full` clause and nothing else. It takes no status function: with
    # one, a failed or skipped need would no longer stop the job that writes the record.
    job_if = re.search(r"^    if:\s*(.+?)\s*$", body, re.M)
    if job_if is None or " ".join(job_if.group(1).split()) != RECORDER_IF:
        out.append((where, (
            f"`design-check-passed` has no job-level `if:` that is exactly `{RECORDER_IF}`.\n"
            "  It skips with the matrix and takes no status function; the other conditions sit in its gate step.")))
    # RECORD is the six conditions joined by top-level `&&`, matched as whole atoms: a substring
    # test would pass `... || true` or a seventh atom, which change what earns a record.
    record = re.search(r"^\s*RECORD:\s*\$\{\{\s*(.+?)\s*\}\}\s*$", gate, re.M)
    atoms = [a.strip() for a in record.group(1).split("&&")] if record else []
    for cond in conditions:
        if cond not in atoms:
            out.append((where, (
                f"`design-check-passed`'s gate step does not read `{cond}` as a whole `&&` atom, so a tree no\n"
                "  browser fully saw (a skipped, partial or push run) could earn a pass record.")))
    if sorted(atoms) != sorted(conditions):
        out.append((where, (
            "`design-check-passed`'s gate `RECORD` is not exactly the six conditions joined by `&&`: an extra\n"
            "  atom or an `||` changes which trees earn a pass record.")))
    # The gate's output line is the env-derived value, never a literal.
    out_lines = [ln.strip() for ln in gate.split("\n") if re.search(r"record=.*\$\w+_OUTPUT", ln)]
    if out_lines != ['echo "record=${RECORD}" >> "$' + 'GITHUB_OUTPUT"']:
        out.append((where, (
            "`design-check-passed`'s gate does not write exactly the line `record=${RECORD}` to its step output,\n"
            "  so the answer is not the one computed from the six conditions (a literal records or refuses every tree).")))
    for step in steps:
        if step is gate or _never_runs(step):
            continue
        label = step.split("\n", 1)[0].strip() or "a step"
        # A step-level `if:` sits at the step's own key indent (8 spaces), never inside a block
        # scalar or a `with:` map, which are indented deeper.
        own = re.search(r"^ {8}if:\s*(.+?)\s*$", step, re.M)
        allowed = (_RECORD_GATE_ANSWER, _RECORD_OR_OFF_PR) if _writes_no_record(step) else (_RECORD_GATE_ANSWER,)
        if own is None or own.group(1) not in allowed:
            kind = "upload step" if "upload-artifact" in step else "step"
            out.append((where, (
                f"`design-check-passed` {kind} `{label}` is not gated on `{_RECORD_GATE_ANSWER}`.\n"
                "  On a tree the gate refused it would still run, and the upload step would write a pass record.")))
    return out


_EXPR_TOKEN_RE = re.compile(
    r"\s+|'(?:[^']|'')*'|&&|\|\||!=|==|[()]|(?:needs|github|steps|inputs|matrix)(?:\.[A-Za-z_][\w-]*)+")


def _expression_answer(expr: str, values: Dict[str, str]) -> Optional[str]:
    """What GitHub computes for a `${{ }}` body of quoted strings, names, `==`, `!=`, `&&`, `||` and brackets.

    A name absent from `values` is empty, as on GitHub. None for any other form: unread, never a pass.
    """
    words: List[str] = []
    at = 0
    while at < len(expr):
        token = _EXPR_TOKEN_RE.match(expr, at)
        if token is None:
            return None
        at, word = token.end(), token.group(0)
        if word[0] == "'":
            words.append(repr(word[1:-1].replace("''", "'").lower()))
        elif word[0].isalpha():
            words.append(repr(values.get(word, "").lower()))
        elif word.strip():
            words.append({"&&": " and ", "||": " or "}.get(word, word))
    try:
        answer = eval("".join(words), {"__builtins__": {}})  # noqa: S307  only the tokens above reach it
    except (SyntaxError, TypeError):
        return None
    return str(answer).lower() if isinstance(answer, bool) else str(answer)


def queue_run_findings(where: str, design: str, job: str) -> List[Tuple[str, str]]:
    """A merge queue run proves what lands, so no answer of a gate job may skip or narrow its matrix."""
    out: List[Tuple[str, str]] = []
    values = {
        "github.event_name": "merge_group",
        f"needs.{job}.outputs.run": "false",
        f"needs.{job}.outputs.specs": "app/tests/one.spec.ts",
        "needs.already-passed.outputs.skip": "true",
    }
    for name, pattern, wanted in (
        ("gate step's `RUN`", r"^\s*RUN:\s*\$\{\{(.+)\}\}\s*$", lambda a: a == "true"),
        ("matrix's `shard`", r"^\s*shard:\s*\$\{\{\s*fromJSON\((.+)\)\s*\}\}\s*$", lambda a: "," in a),
        ("`SPECS`", r"^\s*SPECS:\s*\$\{\{(.+)\}\}\s*$", lambda a: a == ""),
    ):
        found = re.search(pattern, design, re.M)
        answer = _expression_answer(found.group(1), values) if found else None
        if answer is None:
            out.append((where, f"`design-check`'s {name} could not be read, so its answer on a merge queue run is unknown."))
        elif not wanted(answer):
            out.append((where, (
                f"`design-check`'s {name} obeys a gate job on a merge queue run, so a wrong answer there\n"
                "  lands a tree that no browser tested. Read `github.event_name` for `merge_group` first.")))
    return out


def browser_gate_findings(text: str) -> List[Tuple[str, str]]:
    """The workflow's wiring, as (where, message) pairs. Pure, so `--self-test` can mutate it."""
    where = rel(CHECK_WORKFLOW)
    out: List[Tuple[str, str]] = []

    step = _SCOPE_STEP_RE.search(text)
    job: Optional[str] = None
    if step is None:
        out.append((where, (
            "no job runs `python3 scripts/browser-scope.py classify`, so the scope list is\n"
            "  consulted by nothing and `design-check` is gated by whatever its `if:` says.")))
    else:
        for line in text[: step.start()].split("\n"):
            key = _YAML_JOB_KEY_RE.match(line)
            if key:
                job = key.group(1)
        if job is None:
            out.append((where, "the classifier step is not inside a job this reader can name."))

    on = _yaml_top_block(text, "on")
    if on is None:
        out.append((where, "has no `on:` block."))
    elif re.search(r"^\s*paths(?:-ignore)?:", on, re.M):
        out.append((where, (
            "the `on:` block carries a `paths` filter. That gates EVERY job — `ci-check`,\n"
            "  `revert-guard` and `already-passed` included — and D141 scopes the browser\n"
            "  matrix alone. The filter is `browser-scope`'s output, which `design-check`'s matrix and\n"
            "  gate step and the pass recorder read.")))

    design = _yaml_job_block(text, "design-check")
    if design is None:
        out.append((where, "has no `design-check` job for the scope to gate."))
    elif job is not None:
        # Comment lines never count: a comment that quotes the gate is not the gate.
        design = "\n".join(ln for ln in design.split("\n") if not ln.lstrip().startswith("#"))
        needs = re.search(r"^\s*needs:.*?(?=^\s*(?:if|runs-on):)", design, re.M | re.S)
        if needs is None or job not in needs.group(0):
            out.append((where, f"`design-check` does not `need` `{job}`, so its answer is not waited for."))
        cond = re.search(r"^\s*if:\s*(.+)$", design, re.M)
        if cond is None or not re.search(r"always\(\)|!cancelled\(\)", cond.group(1)):
            out.append((where, (
                "`design-check`'s job-level `if:` calls no status function, so GitHub prepends `success()`\n"
                "  and a FAILED gate job skips the matrix instead of releasing it, so " + _wanted_if("design-check"))))
        # The gate is the job's first step, and the one place the three answers are read.
        answer = f"needs.{job}.outputs.run"
        steps = re.split(r"^      - ", design.split("\n    steps:\n", 1)[-1], flags=re.M)[1:]
        gate = next((s for s in steps if re.search(r"^\s*id:\s*gate\s*$", s, re.M)), None)
        if gate is None:
            out.append((where, (
                "`design-check` has no step with `id: gate`, so nothing computes the three answers\n"
                "  once and the steps below it each decide for themselves.")))
        else:
            if f"{answer} != 'false'" not in gate:
                out.append((where, (
                    f"`design-check`'s gate step does not read `{answer} != 'false'`.\n"
                    "  That spelling is the fail-open one: a classifier that errored, a job that\n"
                    "  never ran and an empty output all RUN the matrix. `== 'true'` would skip it\n"
                    "  on every one of those, silently (D141).")))
            if steps and steps[0] is not gate:
                out.append((where, "`design-check`'s gate is not its first step, so a step before it runs unconditionally."))
            ungated = [s.split("\n", 1)[0].strip() or "a step" for s in steps
                       if s is not gate and "steps.gate.outputs.run" not in s and not _never_runs(s)]
            if ungated:
                out.append((where, (
                    f"`design-check` has {len(ungated)} step(s) that do not read the gate, first: `{ungated[0]}`.\n"
                    "  On a skip it would run anyway, in a job meant to do nothing.")))
        # The matrix spells the gate out too, so a skip starts one runner and not twelve.
        matrix = re.search(r"^\s*shard:\s*(.+)$", design, re.M)
        if matrix is not None and f"{answer} != 'false'" not in matrix.group(1):
            out.append((where, (
                f"`design-check`'s matrix does not read `{answer} != 'false'`, so it would not shrink\n"
                "  to one shard on the same answer the gate gives, or would on a different one.")))

        out.extend(queue_run_findings(where, design, job))

    passed = _yaml_job_block(text, "design-check-passed")
    if passed is not None:
        cond = re.search(r"^\s*if:\s*(.+)$", passed, re.M)
        if cond is not None and re.search(r"always\(\)|cancelled\(\)", cond.group(1)):
            out.append((where, (
                "`design-check-passed` runs on a skipped matrix, so a tree no browser saw\n"
                "  would earn D136's pass record and skip the matrix on main too.")))
        # The recorder is a NEEDED job, so it decides the rest in its steps. `design-check` ends green when
        # its gate skipped every step, so its result alone is not proof the matrix ran: the gate step
        # reads the six conditions, and every later step that can run reads the gate's `record` answer.
        out.extend(_recorder_findings(where, passed, job))
    return out


def _repo_literals(code: str, tracked: Set[str]) -> List[str]:
    """Tracked paths outside `app/` that a file's CODE names. Comments are blanked first."""
    found: List[str] = []
    for match in _REPO_LITERAL_RE.finditer(_blank_ts_comments(code)):
        candidate = match.group(1)
        # A tracked file, or a directory literal (trailing `/`) with tracked files under it.
        is_dir = candidate.endswith("/") and any(p.startswith(candidate) for p in tracked)
        if candidate in tracked or is_dir:
            found.append(candidate)
    return found


def _browser_requirements(module, tracked: Set[str], makefile: str) -> List[Tuple[str, str]]:
    """Every path the browser suite depends on, with where the dependency was read from.

    A path ending in `/` is a directory and means every tracked file under it.
    """
    out: List[Tuple[str, str]] = [
        (rel(CHECK_WORKFLOW), "the gate's own workflow"),
        (rel(BROWSER_SCOPE_SCRIPT), "the classifier the workflow runs"),
        ("Makefile", "holds the `design-check` recipe the job runs"),
    ]
    recipe = module.recipe_text(makefile, "design-check") or ""
    for name in sorted(set(re.findall(r"scripts/[\w.-]+", recipe))):
        out.append((name, "named in the Makefile's `design-check` recipe"))

    if exists(PLAYWRIGHT_CONFIG):
        code = _blank_ts_comments(read(PLAYWRIGHT_CONFIG))
        out.append((rel(PLAYWRIGHT_CONFIG), "Playwright's config"))
        test_dir = _TESTDIR_RE.search(code)
        if test_dir:
            out.append((_app_relative(test_dir.group(1)).rstrip("/") + "/", "Playwright's `testDir`"))
        for literal in _RELATIVE_LITERAL_RE.findall(code):
            target = _import_target(literal, tracked)
            if target in tracked:
                out.append((target, f"named in app/playwright.config.ts as `{literal}`"))
            elif not target.startswith("app/"):
                out.append((target, f"named in app/playwright.config.ts as `{literal}`, outside app/"))

    if exists(VITE_CONFIG):
        code = _blank_ts_comments(read(VITE_CONFIG))
        out.append((rel(VITE_CONFIG), "Vite's config"))
        root = _VITE_ROOT_RE.search(code)
        root_dir = _app_relative(root.group(1)) if root else "app"
        out.append((root_dir.rstrip("/") + "/", "Vite's root, which is what the dev server serves"))
        for literal in _RELATIVE_LITERAL_RE.findall(code):
            target = _import_target(literal, tracked)
            if not target.startswith("app/"):
                out.append((target, f"named in app/vite.config.ts as `{literal}`, outside app/"))

    for anchor, why in (("app/index.html", "the page Vite serves"),
                        ("app/package.json", "the `dev` and `design-check` scripts and the pins"),
                        ("app/package-lock.json", "what `npm ci` installs, Playwright included")):
        out.append((anchor, why))

    for path in _walk(APP_TESTS, (".ts",)) + _walk(APP_SRC, (".ts", ".tsx")):
        for literal in _repo_literals(read(path), tracked):
            out.append((literal, f"read by {rel(path)}"))
    return out


def sparse_checkout_findings(where: str, job: str, block: str, needed: Iterable[str],
                             texts: Iterable[Tuple[str, str]] = ()) -> List[Tuple[str, str]]:
    """A browser job may leave a folder out of its checkout only when the suite needs nothing under it.

    `needed` holds the paths the suite depends on and the patterns of SCOPE. `texts` holds each file the suite loads
    with its code: one that names the folder is refused too, since a path joined from pieces is no literal that
    `needed` could hold. A line this cannot read is a finding."""
    out: List[Tuple[str, str]] = []
    lines = block.split("\n")
    keys = [i for i, line in enumerate(lines) if re.match(r"^\s*sparse-checkout:", line)]
    texts = list(texts)
    for key in keys:
        if not re.fullmatch(r"\s*sparse-checkout: \|[+-]?", lines[key]):
            out.append((where, f"`{job}` has a `sparse-checkout` this reader cannot read. Write it as a `|` block."))
            continue
        depth = len(lines[key]) - len(lines[key].lstrip())
        for raw in lines[key + 1:]:
            line = raw.strip()
            if line and len(raw) - len(raw.lstrip()) <= depth:
                break
            if line in ("", "/*"):  # the action drops a blank line and reads on
                continue
            folder = re.fullmatch(r"!/([\w./-]+/)", line)
            if folder is None:
                out.append((where, f"`{job}` has the sparse-checkout line `{line}`. Only `/*` and `!/<folder>/` are read."))
                continue
            left_out = folder.group(1)
            lost = sorted(path for path in needed if path.startswith(left_out) or left_out.startswith(path))
            name = left_out.rstrip("/").rsplit("/", 1)[-1]
            named = sorted(path for path, code in texts if name in code)
            if lost:
                out.append((where, (
                    f"`{job}` leaves `{left_out}` out of its checkout, and the browser suite needs `{lost[0]}`.\n"
                    "  Its cases would meet a missing file, or pass without it.")))
            elif named:
                out.append((where, (
                    f"`{job}` leaves `{left_out}` out of its checkout, and `{named[0]}` names `{name}`.\n"
                    "  A case that reads it would meet a missing file, or skip.")))
    return out


def shard_checkout_findings(flows: Iterable[Tuple[str, str, Optional[str]]], needed: Iterable[str],
                            texts: Iterable[Tuple[str, str]]) -> List[Tuple[str, str]]:
    """Every job that runs the browser suite, as (file, job, workflow text or None for no such file)."""
    out: List[Tuple[str, str]] = []
    needed, texts = list(needed), list(texts)
    for where, job, text in flows:
        block = _yaml_job_block(text, job) if text is not None else None
        if block is None:
            out.append((where, f"has no `{job}` job, so what its checkout leaves out is unknown."))
        else:
            out.extend(sparse_checkout_findings(where, job, block, needed, texts))
    return out


#: The jobs that run the browser suite, by workflow file.
SHARD_JOBS = (("checks.yml", "design-check"), ("try.yml", "specs"))


def check_browser_scope(report: Report) -> None:
    """`scripts/browser-scope.py:SCOPE` against what the browser suite loads, both ways (D141).

    MECHANICAL: a dependency the scope does not cover is a class of change the browser matrix
    has silently stopped running for, and an entry covering nothing tracked is a pattern that
    was renamed away. Neither is a judgement. The wiring findings are the same kind — the
    fail-open spelling either is in the `if:` or it is not.
    """
    if not exists(BROWSER_SCOPE_SCRIPT):
        report.add("browser scope", MECHANICAL, [Finding(
            rel(BROWSER_SCOPE_SCRIPT),
            "does not exist, and `.github/workflows/checks.yml` gates its browser matrix on it.")])
        return
    if not exists(CHECK_WORKFLOW):
        report.add("browser scope", MECHANICAL, [Finding(
            rel(CHECK_WORKFLOW), "does not exist, so nothing consults the scope list.")])
        return
    module = _sibling("browser-scope.py")
    scope = literals_from_module(BROWSER_SCOPE_SCRIPT).get("SCOPE")
    if module is None or not isinstance(scope, tuple) or not scope or not all(
        isinstance(entry, dict) and isinstance(entry.get("path"), str) for entry in scope
    ):
        report.add("browser scope", MECHANICAL, [Finding(
            rel(BROWSER_SCOPE_SCRIPT),
            "`SCOPE` is not a tuple of `{\"path\": …}` literals this row can read, or the\n"
            "  module does not import. A list nothing can read gates nothing knowingly.")])
        return

    findings: List[Finding] = []
    tracked = _tracked_paths()
    makefile = read(ROOT / "Makefile") if exists(ROOT / "Makefile") else ""

    def covered(path: str) -> bool:
        return any(module.matches(str(entry["path"]), path) for entry in scope)

    for entry in scope:
        pattern = str(entry["path"])
        if not any(module.matches(pattern, path) for path in tracked):
            findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                f"`{pattern}` matches nothing tracked. A pattern that covers nothing is one\n"
                "  that was renamed away, and the class of change it named now runs no browser.")))
        within = entry.get("within")
        if within is not None:
            kind, _, target = str(within).partition(":")
            if kind != "recipe":
                findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                    f"`{pattern}` narrows with `{within}`, which is not a narrowing the\n"
                    "  classifier knows; it will count the whole file, which is safe and unmeant.")))
            elif module.recipe_text(makefile, target) is None:
                findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                    f"`{pattern}` is narrowed to the `{target}` recipe, and the Makefile has no\n"
                    "  such rule. The classifier answers RUN for every Makefile change until it does.")))

    required = _browser_requirements(module, tracked, makefile)
    seen: Set[str] = set()
    for path, why in required:
        if path in seen:
            continue
        seen.add(path)
        if path.endswith("/"):
            files = [p for p in tracked if p.startswith(path)]
            if not files:
                findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                    f"the suite depends on `{path}` ({why}) and nothing tracked is under it.")))
                continue
            missing = [p for p in files if not covered(p)]
            if missing:
                findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                    f"`{path}` is {why}, and {len(missing)} of its {len(files)} tracked files are\n"
                    f"  outside SCOPE — first: `{missing[0]}`. A change there would run no browser.")))
        elif not covered(path):
            findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                f"`{path}` is {why}, and no SCOPE entry covers it. A change to it would run\n"
                "  no browser, and the green would be believed.")))

    for where, message in browser_gate_findings(read(CHECK_WORKFLOW)):
        findings.append(Finding(where, message))
    flows = [(rel(CHECK_WORKFLOW.with_name(name)), job,
              read(CHECK_WORKFLOW.with_name(name)) if exists(CHECK_WORKFLOW.with_name(name)) else None)
             for name, job in SHARD_JOBS]
    needed = seen | {str(entry["path"]).split("*")[0] for entry in scope}
    texts = [(rel(path), _blank_ts_comments(read(path)))
             for path in _walk(APP_TESTS, (".ts", ".tsx")) + _walk(APP_SRC, (".ts", ".tsx"))]
    for where, message in shard_checkout_findings(flows, needed, texts):
        findings.append(Finding(where, message))

    report.add("browser scope", MECHANICAL, findings,
               f"{len(scope)} entries cover {len(seen)} derived dependencies, read fail-open",
               scanned=len(scope))


# ---- THE REQUIRED CHECK'S WIRING (the `all jobs passed` row) --------------------------------
#
# Protection requires ONE check, `all-jobs-passed`, built on claude-settings' shared action
# (claude-settings decision same-check-kinds). The action fails a needed job that failed, was
# cancelled or was skipped with no reason it accepts, so the ways to make it lie are in the wiring: leave
# a job out of `needs`, give a needed job another job's `if:`, drop `always()` so a red need skips
# the rollup itself, drop `workflow:` so the shared wiring rule never runs, or call any claude-settings
# action or workflow at a ref other than `stable`. Each of those reads green on the day it lands and wrong on the day it matters.
#
# The reader is `all_jobs_passed_findings`, pure over the workflow texts and the stamp, so the
# self-test mutates one defect at a time. It reads a workflow the way the rest of this file does,
# as lines, never through a YAML library, and it blanks block scalars first so a `run: |` body that
# quotes a `uses:` line is not read as one.

ROLLUP_JOB = "all-jobs-passed"
ROLLUP_ACTION = "swlshiv/claude-settings/actions/all-jobs-passed"
# Any call into claude-settings: an action (`actions/<name>`) or a reusable workflow
# (`.github/workflows/<file>`). Group 1 is the action's name, or the workflow's path; group 2 is the ref.
_CLAUDE_SETTINGS_USES_RE = re.compile(r"^swlshiv/claude-settings/(?:actions/)?([^@\s]+)@(\S+)$")
_FLOW_USES_RE = re.compile(r"(?:^|[{,])\s*uses:\s*")

#: The one ref every claude-settings action is called at: child repos follow the shared `stable` branch, so a
#: shared fix reaches this CI without a pin bump (restart-plan R44 part 1, P7).
#: `stable` is a branch of claude-settings that moves only to a main commit whose checks ran their
#: suites and passed. A sha or any other ref is a second version of the gate.
CLAUDE_SETTINGS_REF = "stable"
STAMP_FILE = ROOT / ".github" / "stamp.json"

#: Jobs the rollup does not need, each with its reason. A job missing here AND from the rollup's
#: `needs` is a finding, so a new job cannot quietly sit outside the required check.
EXCLUDED = {
    "nightly-alarm": "a reporter: it skips unless a nightly run failed, and a skip is its normal answer",
    "ci-done": "the last job: it reads every other job's result and comments on a red pull request run; it needs the rollup, so the rollup cannot need it",
    "queue-deferred": "the marker: it runs only on a head that leaves the full run to the merge queue, and a skip is its normal answer",
}

_BLOCK_HEADER_RE = re.compile(r"^[|>][+-]?[0-9]?[+-]?$")
_KEY_LINE_RE = re.compile(r"^(\s*(?:-\s+)*)([\w.-]+):(?:\s+(.*))?$")


def _yaml_value(raw: str) -> str:
    """One scalar as a reader of the key would take it: a quoted value is its inside, and a
    trailing ` # comment` is cut. A `#` with no space before it is text, a `#` inside a quote or
    inside `${{ }}` is text, and a lone quote after the comment starts is part of the comment."""
    text = raw.strip()
    if text[:1] in ("'", '"'):
        quote = text[0]
        i = 1
        while i < len(text):
            if text[i] == "\\" and quote == '"':
                i += 2
                continue
            if text[i] == quote:
                if quote == "'" and text[i + 1:i + 2] == "'":
                    i += 2
                    continue
                rest = text[i + 1:].strip()
                if rest == "" or rest.startswith("#"):
                    return text[1:i]
                break
            i += 1
        return text
    depth = 0
    for i, ch in enumerate(text):
        if text.startswith("${{", i):
            depth += 1
        elif text.startswith("}}", i) and depth:
            depth -= 1
        elif ch == "#" and depth == 0 and (i == 0 or text[i - 1] in " \t"):
            return text[:i].rstrip()
    return text


def _flow_scalar(raw: str) -> str:
    """One value up to the `,` or `}` that ends it inside a flow mapping. A `,` or `}` inside a
    quoted value or inside `${{ }}` is text. A block-style value has neither, so it comes back whole."""
    text = raw.lstrip()
    i = 0
    if text[:1] in ("'", '"'):
        quote = text[0]
        i = 1
        while i < len(text):
            if text[i] == "\\" and quote == '"':
                i += 2
                continue
            if text[i] == quote:
                if quote == "'" and text[i + 1:i + 2] == "'":
                    i += 2
                    continue
                i += 1
                break
            i += 1
    depth = 0
    while i < len(text):
        if text.startswith("${{", i):
            depth += 1
            i += 3
        elif text.startswith("}}", i) and depth:
            depth -= 1
            i += 2
        elif text[i] in ",}" and depth == 0:
            return text[:i]
        else:
            i += 1
    return text


def _blank_block_scalars(text: str) -> List[str]:
    """The lines of `text`, with the body of every block scalar (`run: |`, `if: >-`) emptied.
    The header line stays, so a reader can still see that the value is a block. Line numbers are
    kept: a finding names a line it can find again."""
    out: List[str] = []
    in_block = False
    key_indent = 0
    for line in text.split("\n"):
        if in_block:
            indent = len(line) - len(line.lstrip())
            if line.strip() == "" or indent > key_indent:
                out.append("")
                continue
            in_block = False
        out.append(line)
        if line.lstrip().startswith("#"):
            continue
        match = _KEY_LINE_RE.match(line)
        if match and match.group(3) is not None and _BLOCK_HEADER_RE.match(_yaml_value(match.group(3))):
            in_block = True
            key_indent = len(match.group(1))
    return out


# A token where a YAML node can start. A quote, `{` or `#` inside a plain value is part of that value,
# so each is read only here, at a start. Flow style adds `,` and the closing marks as ends of a value.
def _yaml_token_re(marks: str, ends: str) -> "re.Pattern[str]":
    return re.compile(
        r"""(?P<space>[ \t\r\n]+)|(?P<comment>\#[^\n]*)|(?P<quoted>"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')"""
        + marks
        + r"|(?P<plain>(?:\$\{\{[^\n]*?\}\}|(?!:(?:[ \t\n]|$)|[ \t]+\#)[^\n" + ends + r"])+)|(?P<other>.)")


_YAML_BLOCK_TOKEN_RE = _yaml_token_re(r"|(?P<dash>-(?=[ \t\n]|$))|(?P<open>[{\[])", "")
_YAML_FLOW_TOKEN_RE = _yaml_token_re(r"|(?P<open>[{\[])|(?P<close>[}\]])|(?P<comma>,)", r",{}\[\]")
_YAML_COLON_RE = re.compile(r"[ \t]*:(?=[ \t\n,}\]]|$)")


def _yaml_keys(text: str) -> List[Tuple[int, Tuple[object, ...], str, str]]:
    """Every `key:` of a workflow as (line number, path, key, value), block and flow style. `path`
    holds the keys above it and a number for each list item, so two steps of a job have two paths.
    Comments, quoted values and the bodies of block scalars are never read as keys."""
    src = "\n".join(_blank_block_scalars(text))
    found: List[Tuple[int, Tuple[object, ...], str, str]] = []
    block: List[Tuple[int, object]] = []  # (column, key or list item number)
    flow: List[List[object]] = []  # [opening mark, the key or item number that values sit under]
    pos, line, line_start, items = 0, 1, 0, 0
    while pos < len(src):
        match = (_YAML_FLOW_TOKEN_RE if flow else _YAML_BLOCK_TOKEN_RE).match(src, pos)
        assert match is not None  # `space` takes a newline and `other` takes the rest
        start, pos = pos, match.end()
        kind, word, col = match.lastgroup, match.group(), start - line_start
        if kind == "dash":
            while block and (block[-1][0] > col or (block[-1][0] == col and isinstance(block[-1][1], int))):
                block.pop()
            items += 1
            block.append((col, items))
        elif kind == "open":
            items += 1
            flow.append([word, items if word == "[" else None])
        elif kind == "close":
            flow.pop()
        elif kind == "comma":
            items += 1
            flow[-1][1] = items if flow[-1][0] == "[" else None
        elif kind in ("quoted", "plain"):
            colon = _YAML_COLON_RE.match(src, pos)
            if colon:
                key, pos = word.strip().strip("\"'"), colon.end()
                if not flow:
                    while block and block[-1][0] >= col:
                        block.pop()
                elif flow[-1][0] == "{":
                    flow[-1][1] = None
                path = tuple(part for _, part in block) + tuple(part for _, part in flow if part is not None)
                rest = src[pos:].split("\n", 1)[0]
                found.append((line, path, key, _yaml_value(_flow_scalar(rest) if flow else rest)))
                if flow:
                    flow[-1][1] = key
                else:
                    block.append((col, key))
        newlines = src.count("\n", start, pos)
        if newlines:
            line, line_start = line + newlines, src.rindex("\n", start, pos) + 1
    return found


# NO TIME CAP, AND THE HANG STOP ON EVERY `run:` STEP (claude-settings decision hang-stop). A cap stops
# a slow, healthy run. A step's shell is its own, else its job's default, else the workflow's. The
# shell line finds hang-shell only in a job that downloads claude-settings through a `uses:` step.
# The line names one fixed path, because each claude-settings `uses:` line is at `@stable`, which
# this row already checks.
HANG_NAME = "bin/hang-shell"
HANG_SHELL = f"_actions/swlshiv/claude-settings/{CLAUDE_SETTINGS_REF}/{HANG_NAME}"


def _default_shell(text: str) -> Optional[Tuple[int, str]]:
    """The line and value of a workflow's `defaults.run.shell`, or None. A `bash` before `{0}` is
    left out of the value: it keeps `pipefail` and changes nothing else."""
    return next(((line, re.sub(r" bash \{0\}$", " {0}", value))
                 for line, path, key, value in _yaml_keys(text)
                 if key == "shell" and path == ("defaults", "run")), None)


def _hang_findings(where: str, text: str) -> List[Tuple[str, str]]:
    """One workflow's `timeout-minutes` keys, its `run:` steps whose shell has no hang stop, and its
    jobs that have a `run:` step and no claude-settings `uses:` step."""
    keys = _yaml_keys(text)
    shells = {path: value for _, path, key, value in keys if key == "shell"}
    downloads = {path[1] for _, path, key, value in keys
                 if key == "uses" and len(path) == 4 and path[0] == "jobs" and path[2] == "steps"
                 and _CLAUDE_SETTINGS_USES_RE.match(value)}
    named: Set[object] = set()  # a job with no download is one finding, not one a step
    out: List[Tuple[str, str]] = []
    for line, path, key, _ in keys:
        if key == "timeout-minutes":
            out.append((f"{where}:{line}", (
                "sets `timeout-minutes`. A time cap stops a slow, healthy run. The hang stop ends a hung\n"
                "  step, so no job and no step has a cap.")))
        if key != "run" or len(path) != 4 or path[0] != "jobs" or path[2] != "steps":
            continue
        if path[1] not in downloads and path[1] not in named:
            named.add(path[1])
            out.append((f"{where}:{line}", (
                f"the job `{path[1]}` has a `run:` step and no `uses: swlshiv/claude-settings/...` step, so the\n"
                f"  runner never downloads `{HANG_NAME}` and nothing stops a hung step there. Add the download\n"
                "  step that other jobs hold under `if: false`.")))
        shell = next((shells[at] for at in (path, ("jobs", path[1], "defaults", "run"), ("defaults", "run"))
                      if at in shells), "")
        if _BLOCK_HEADER_RE.match(shell):
            out.append((f"{where}:{line}", (
                f"a `run:` step of `{path[1]}` whose `shell:` is written as a `{shell}` block. This row reads a\n"
                f"  `shell:` written on one line only. Write it on one line, through `{HANG_NAME}`.")))
        elif HANG_SHELL not in shell:
            out.append((f"{where}:{line}", (
                f"a `run:` step of `{path[1]}` whose shell does not go through `{HANG_NAME}` at its fixed path,\n"
                f"  `{HANG_SHELL}`, so nothing is sure to stop it when it hangs. Give the workflow the\n"
                "  `defaults.run.shell` line the other workflows have; a `shell:` of a step or a job replaces that\n"
                "  line, so it must name the same path.")))
    return out


def _jobs_block(text: str) -> List[str]:
    """The lines under the top-level `jobs:` key, block scalars blanked. `on:` triggers such as
    `push` and `schedule` sit at the same indent as jobs and are not under it."""
    lines = _blank_block_scalars(text)
    out: List[str] = []
    inside = False
    for line in lines:
        if not inside:
            inside = re.match(r"^jobs:\s*(?:#.*)?$", line) is not None
            continue
        if re.match(r"^[A-Za-z_]", line):
            break
        out.append(line)
    return out


_JOB_KEY_RE = re.compile(r"^  ([A-Za-z_][\w-]*):\s*(?:#.*)?$")


def _job_names(jobs: List[str]) -> List[str]:
    return [m.group(1) for m in (_JOB_KEY_RE.match(line) for line in jobs) if m]


def _job_lines(jobs: List[str], name: str) -> Optional[List[str]]:
    out: List[str] = []
    inside = False
    for line in jobs:
        key = _JOB_KEY_RE.match(line)
        if key:
            if inside:
                break
            inside = key.group(1) == name
        if inside:
            out.append(line)
    return out if inside else None


def _job_field(job: List[str], key: str) -> Optional[str]:
    """A job-level scalar (indent 4), read as `_yaml_value` reads it; None when absent."""
    for line in job:
        match = re.match(r"^    " + re.escape(key) + r":(?:\s+(.*))?$", line)
        if match:
            return _yaml_value(match.group(1) or "")
    return None


def _job_needs(job: List[str]) -> Optional[List[str]]:
    for i, line in enumerate(job):
        match = re.match(r"^    needs:(?:\s+(.*))?$", line)
        if not match:
            continue
        value = _yaml_value(match.group(1) or "")
        if value.startswith("["):
            return [part.strip().strip("'\"") for part in value.strip("[]").split(",") if part.strip()]
        if value:
            return [value]
        names: List[str] = []
        for follow in job[i + 1:]:
            item = re.match(r"^\s+-\s+(\S.*)$", follow)
            if not item:
                break
            names.append(_yaml_value(item.group(1)))
        return names
    return None


def _uses_values(line: str) -> List[str]:
    """The `uses:` values on one line: a block step or job key has one, and a flow-style step
    (`- { uses: x@y }`, `- { name: n, uses: x@y }`) has the value after each `uses:` key."""
    block = re.match(r"^\s*(?:-\s+)?uses:\s+(\S.*)$", line)
    if block:
        return [_yaml_value(block.group(1))]
    if not re.match(r"^\s*(?:-\s+)?\{", line):
        return []
    body = line.split("{", 1)[1]
    return [_yaml_value(_flow_scalar(body[m.end():])) for m in _FLOW_USES_RE.finditer(body)]


def _rollup_steps(job: List[str]) -> List[Tuple[str, List[str]]]:
    """Every step of `job` that runs the rollup action: its `uses:` value and its lines."""
    found: List[Tuple[str, List[str]]] = []
    for i, line in enumerate(job):
        value = next((v for v in _uses_values(line) if v.startswith(ROLLUP_ACTION + "@")), None)
        if value is None:
            continue
        start = i
        while start > 0 and not re.match(r"^\s*-\s", job[start]):
            start -= 1
        dash = len(job[start]) - len(job[start].lstrip())
        end = i + 1
        while end < len(job):
            indent = len(job[end]) - len(job[end].lstrip())
            if job[end].strip() and indent <= dash:
                break
            end += 1
        found.append((value, job[start:end]))
    return found


#: The one job and the two step names whose upload may set `continue-on-error`: they only keep
#: measurements, and nothing reads their result.
UPLOAD_JOB = "design-check"
UNREAD_UPLOADS = ("Keep the shard's timings", "Keep the failing cases' traces")
_PINNED_UPLOAD_RE = re.compile(r"actions/upload-artifact@[0-9a-f]{40}")


def _unread_upload_lines(job: List[str]) -> Set[int]:
    """The indexes of the lines of `job` that are a `continue-on-error` key of an allowed upload step:
    a `uses:` of actions/upload-artifact at a full commit id, under one of UNREAD_UPLOADS, and no
    `run:`. Only keys at the step's own column count, so a `with:` input names nothing."""
    allowed: Set[int] = set()
    i = 0
    while i < len(job):
        dash = re.match(r"^(\s*)-\s+", job[i])
        if dash is None:
            i += 1
            continue
        end = i + 1
        while end < len(job) and (not job[end].strip() or _indent(job[end]) > len(dash.group(1))):
            end += 1
        keys: Dict[str, str] = {}
        at: List[int] = []
        for j in range(i, end):
            col, key, value = _key_of(job[j])
            if col == len(dash.group(0)) and key:
                keys[key] = _yaml_value(value)
                if key == "continue-on-error":
                    at.append(j)
        if ("run" not in keys and keys.get("name") in UNREAD_UPLOADS
                and _PINNED_UPLOAD_RE.fullmatch(keys.get("uses", ""))):
            allowed.update(at)
        i = end
    return allowed


def all_jobs_passed_findings(files: Dict[str, str], stamp: Optional[str],
                             excluded: Optional[Dict[str, str]] = None) -> List[Tuple[str, str]]:
    """The required check's wiring, as (where, message) pairs. `files` maps each workflow's
    repo-relative path to its text, and must hold `checks.yml`; `stamp` is the text of the stamp
    config or None. Pure, so `--self-test` can mutate one defect at a time."""
    excluded = EXCLUDED if excluded is None else excluded
    out: List[Tuple[str, str]] = []
    where = rel(CHECK_WORKFLOW)
    text = files.get(where)
    if text is None:
        out.append((where, "does not exist or cannot be read, so nothing wires the required check."))
    else:
        out.extend(_rollup_findings(where, text, files, excluded))
    shared = None if text is None else _default_shell(text)
    for path, body in sorted(files.items()):
        out.extend(_hang_findings(path, body))
        own = _default_shell(body)
        if shared and own and own[1] != shared[1]:
            out.append((f"{path}:{own[0]}", (
                f"its `defaults.run.shell` line differs from the one in `{where}`. GitHub has no default\n"
                "  that workflows share, so each holds a copy. Make the copies the same; only a `bash` before\n"
                "  `{0}` may differ.")))
    out.extend(_stamp_findings(stamp))
    return out


def _rollup_findings(where: str, text: str, files: Dict[str, str],
                     excluded: Dict[str, str]) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    jobs = _jobs_block(text)
    names = _job_names(jobs)
    for name in sorted(set(excluded) - set(names)):
        out.append((where, (
            f"EXCLUDED names `{name}`, which is not a job here. A job that was renamed or deleted\n"
            "  leaves an exclusion that excuses whatever takes the name next.")))

    rollup = _job_lines(jobs, ROLLUP_JOB)
    if rollup is None:
        out.append((where, (
            f"has no `{ROLLUP_JOB}` job, so protection has no single check to require and a job\n"
            "  that does not run reads as green.")))
        return out

    # The rollup runs under always(), or a red need skips it and a skipped check reads green.
    cond = _job_field(rollup, "if")
    if cond is None:
        out.append((where, (
            f"`{ROLLUP_JOB}` has no job-level `if:`. Without `always()` GitHub skips it when a\n"
            "  needed job fails, and a skipped required check reads as green.")))
    elif " ".join(cond.split()) != ROLLUP_IF:
        out.append((where, (
            f"`{ROLLUP_JOB}` has the job-level `if: {cond}`, and it must be exactly\n"
            f"  `{ROLLUP_IF}`: `always()` so a red need cannot skip it, no run on a push, and a\n"
            "  by-hand run kept, since it is the remedy for a run GitHub never started.")))

    # Each step that runs the shared action is handed `toJSON(needs)`, and this file's own path, which
    # is what makes the action run the shared wiring rule. The ref of every call, this one too, is read
    # once below.
    steps = _rollup_steps(rollup)
    if not steps:
        out.append((where, (
            f"`{ROLLUP_JOB}` does not run `{ROLLUP_ACTION}`. A rollup that runs something\n"
            "  else is not the contract the shared action tests.")))
    for _, step in steps:
        given: Dict[str, str] = {}
        in_with = False
        for line in step:
            if re.match(r"^\s+with:\s*$", line):
                in_with = True
                continue
            if in_with:
                match = re.match(r"^\s+(needs|workflow):(?:\s+(.*))?$", line)
                if match:
                    given[match.group(1)] = _yaml_value(match.group(2) or "")
        with_needs = given.get("needs")
        if given.get("workflow") != where:
            out.append((where, (
                f"`{ROLLUP_JOB}` does not pass `workflow: {where}` to the action, so the shared wiring\n"
                "  rule never runs on this file.")))
        if with_needs is None:
            out.append((where, (
                f"`{ROLLUP_JOB}` passes no `needs:` to the action, so it has nothing to check\n"
                "  and passes on an empty list.")))
        elif "toJSON(needs)" not in with_needs:
            out.append((where, (
                f"`{ROLLUP_JOB}` passes `needs: {with_needs}`, and the action reads `${{{{ toJSON(needs) }}}}`.")))

    # Every claude-settings action is called at `stable`, here and in every workflow.
    for path, body in sorted(files.items()):
        for line in _blank_block_scalars(body):
            for value in _uses_values(line):
                found = _CLAUDE_SETTINGS_USES_RE.match(value)
                if found and found.group(2) != CLAUDE_SETTINGS_REF:
                    out.append((path, (
                        f"uses `{found.group(1)}` at `{found.group(2)}`, and it must be exactly `{CLAUDE_SETTINGS_REF}`.\n"
                        "  `stable` moves only to a claude-settings main commit whose suites passed; a sha, a tag\n"
                        "  or `main` is a second version of the gate.")))

    # `needs` is exactly the jobs that are not excluded. The two reads agree both ways.
    needed_jobs = [name for name in names if name != ROLLUP_JOB and name not in excluded]
    needs = _job_needs(rollup) or []
    for name in needed_jobs:
        if name not in needs:
            out.append((where, (
                f"`{ROLLUP_JOB}` does not need `{name}`, so a red or skipped `{name}` cannot fail the\n"
                "  required check. Add it to `needs`, or to EXCLUDED with a reason.")))
    for name in needs:
        if name in excluded:
            out.append((where, (
                f"`{ROLLUP_JOB}` needs `{name}`, which is excluded: {excluded[name]}.")))
        elif name not in names:
            out.append((where, f"`{ROLLUP_JOB}` needs `{name}`, which is not a job here."))

    # Each needed job takes its own form of `if:` (JOB_IFS), and so does an excluded job the table names.
    # The shared rule passes a lint job under the heavy form, a heavy job under the lint form, and a lint
    # job that runs on every event.
    for name in needed_jobs + [n for n in names if n in excluded and n in JOB_IFS]:
        value = _job_field(_job_lines(jobs, name) or [], "if")
        if name in JOB_IFS and (None if value is None else " ".join(value.split())) == JOB_IFS[name]:
            continue
        said = "has no job-level `if:`" if value is None else f"has the job-level `if: {value}`"
        out.append((where, f"`{name}` {said}, and {_wanted_if(name)}"))

    # `continue-on-error` turns a failed job or step into a success, so the rollup would read green
    # over it. Only a literal `false` is allowed: an expression or `true` can hide a failure.
    # A flow-style step (`- { name: x, continue-on-error: true }`) puts the key after `{` or `,`.
    watched = needed_jobs + [ROLLUP_JOB]
    for name in watched:
        job = _job_lines(jobs, name) or []
        allowed = _unread_upload_lines(job) if name == UPLOAD_JOB else set()
        for i, line in enumerate(job):
            if i in allowed or line.lstrip().startswith("#"):
                continue
            match = re.search(r"(?:^\s*(?:-\s+)?|[{,]\s*)continue-on-error:(?:\s+(.*))?$", line)
            value = _yaml_value(_flow_scalar(match.group(1) or "")) if match else ""
            if match and value.lower() != "false":
                out.append((where, (
                    f"`{name}` sets `continue-on-error: {value}`, which turns a failure\n"
                    f"  into a success the rollup cannot see. Only `false` is allowed on a job `{ROLLUP_JOB}` reads, save the\n"
                    f"  two measurement uploads of `{UPLOAD_JOB}` (UNREAD_UPLOADS).")))
                break
    return out


def _stamp_findings(stamp: Optional[str]) -> List[Tuple[str, str]]:
    where = rel(STAMP_FILE)
    unknown = (where, (
        "the required check is unknown: the stamp config is missing or is not JSON this row can\n"
        "  read, so nothing says which check the merge tool waits for."))
    if stamp is None:
        return [unknown]
    try:
        merge = json.loads(stamp).get("merge", {})
        required = merge.get("requiredChecks") if isinstance(merge, dict) else None
    except (ValueError, AttributeError):
        return [unknown]
    if required == "protection" or required == [ROLLUP_JOB]:
        return []
    return [(where, (
        f"`merge.requiredChecks` is {json.dumps(required)}. It must be \"protection\" (read what branch\n"
        f"  protection requires) or exactly [\"{ROLLUP_JOB}\"], or the merge tool waits on another check."))]


def check_all_jobs_passed(report: Report) -> None:
    """`checks.yml`'s rollup against its jobs, its ref and the stamp config (claude-settings
    decision same-check-kinds), and every workflow against the hang stop (decision hang-stop).

    MECHANICAL: a job missing from `needs`, a needed job or the marker with another `if:`, a second
    ref, a time cap, a `run:` step with no hang shell, a default shell line unlike the one in
    `checks.yml` and a job with a `run:` step and no claude-settings `uses:` are each present or
    absent in the text. The row cannot read what branch protection names on GitHub; it reads the
    repo's own half of that answer.
    """
    files: Dict[str, str] = {}
    for pattern in ("*.yml", "*.yaml"):
        for path in glob_files(ROOT / ".github" / "workflows", pattern):
            files[rel(path)] = read(path)
    if exists(CHECK_WORKFLOW):
        files[rel(CHECK_WORKFLOW)] = read(CHECK_WORKFLOW)
    stamp = read(STAMP_FILE) if exists(STAMP_FILE) else None
    findings = [Finding(where, message) for where, message in all_jobs_passed_findings(files, stamp)]
    report.add("all jobs passed", MECHANICAL, findings,
               f"{ROLLUP_JOB} needs every job but {len(EXCLUDED)} excluded, read both ways; no time cap, the hang stop on every run step, and one default shell line",
               scanned=len(files))


def _spec_map_should_run() -> bool:
    """Whether `check_spec_map` should run this pass (test-audit plan S3).

    Full mode always runs it, matching CI. Staged mode runs it only when the commit touches
    `app/` or `scripts/browser-scope.py` — its own subjects: the map is BUILT from
    `app/tests/*.spec.ts` and `app/src/`, and it is `scripts/browser-scope.py`'s own data.
    A commit touching neither cannot change what this row would find.

    FAILS OPEN, on `serve-scope.py`'s own precedent: an empty staged set (nothing staged, or
    the diff could not be read) runs the row too, rather than skip on doubt.
    """
    if core._INDEX_PATHS is None:
        return True
    if not _STAGED_PATHS:
        return True
    return any(path == "scripts/browser-scope.py" or path.startswith("app/")
               for path in _STAGED_PATHS)


def check_spec_map(report: Report) -> None:
    """`scripts/browser-scope.py`'s spec map (`specs`), against `app/tests/` and the shared
    surfaces it names, both ways (D215).

    MECHANICAL, `browser scope`'s reasoning one level down. Four things, none of them
    "a spec reaches its own file" — every spec's own closure trivially contains its own
    path, so that check passes on a spec import-graph that resolves nothing real:

    - every spec's closure reaches at least one file under `app/src/` — a spec that only
      ever reaches test helpers and itself is a spec the map cannot narrow FOR, and every
      change to the screen it claims to test would silently widen to every spec instead;
    - every `ROUTES` view file is reached by at least one spec that NAMES its hash
      explicitly (never a `routesFromNav(` sweep alone — `unnamed_route_views()`'s own
      argument, checked here rather than trusted to it);
    - every file the map's reverse index names must still exist;
    - the shell's own closure (`App.tsx`/`main.tsx`, cut off at the screens) must be covered
      by `is_shared_surface`, or a shared file has quietly stopped being treated as one.

    **PATH-GATED IN STAGED MODE** (test-audit plan S3): see `_spec_map_should_run`. A skip
    still emits the row, at `scanned=0`, pinned in `EXPECTED_EMPTY`.
    """
    if not _spec_map_should_run():
        report.add(
            "spec map", MECHANICAL, [],
            "skipped: staged commit touches neither app/ nor scripts/browser-scope.py",
            scanned=0,
        )
        return
    if not exists(BROWSER_SCOPE_SCRIPT):
        report.add("spec map", MECHANICAL, [Finding(
            rel(BROWSER_SCOPE_SCRIPT), "does not exist, so there is no spec map to reconcile.")])
        return
    module = _sibling("browser-scope.py")
    if module is None:
        report.add("spec map", MECHANICAL, [Finding(
            rel(BROWSER_SCOPE_SCRIPT), "does not import, so the spec map cannot be read.")])
        return

    findings: List[Finding] = []
    try:
        specs = module.all_specs()
        module.build_reverse_map()
    except Exception as exc:  # noqa: BLE001 - a broken map must be a finding, not a crash
        report.add("spec map", MECHANICAL, [Finding(
            rel(BROWSER_SCOPE_SCRIPT), f"the spec map raised building it: {exc!r}.")])
        return

    if not specs:
        findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT),
                                "`all_specs()` found no `app/tests/*.spec.ts` files."))

    routes = module.route_views()
    reached_by: Dict[str, Set[str]] = {}
    spec_closures: Dict[str, Set[str]] = {}
    for spec_path in specs:
        files = module.spec_reach(spec_path, routes)
        spec_closures[spec_path] = files
        for path in files:
            reached_by.setdefault(path, set()).add(spec_path)

    for spec_path in specs:
        if not any(path.startswith("app/src/") for path in spec_closures[spec_path]):
            findings.append(Finding(spec_path, (
                "reaches no file under `app/src/` at all — its own path is not that (a "
                "spec's closure always contains itself, which proves nothing). A change to "
                "whatever screen this spec claims to test would never narrow to it.")))

    named_views: Set[str] = set()
    for spec_path in specs:
        named_views |= module.spec_named_views(spec_path, routes)
    for route_path, view in sorted(routes.items()):
        if view not in named_views:
            findings.append(Finding(view, (
                f"the `{route_path}` route's view file is never named by hash in any "
                "spec's own body — only ever, at best, by a `routesFromNav(` sweep. "
                "`unnamed_route_views()` must then cover it as a shared surface (checked "
                "in the shell-closure loop below); either way this is worth seeing.")))

    # A gated spec (a pull request runs it only when its closure is touched) must be a real
    # spec whose closure reaches `app/src/`, or no change could ever run it.
    for gated in getattr(module, "GATED_SPECS", ()):
        if gated not in spec_closures:
            findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                f"`GATED_SPECS` names `{gated}`, which is not an `app/tests/*.spec.ts` file, "
                "so the gate covers nothing.")))
        elif not any(path.startswith("app/src/") for path in spec_closures[gated]):
            findings.append(Finding(gated, (
                "is gated to its own closure and that closure holds nothing under `app/src/`, "
                "so no pull request would ever run it.")))

    for path in reached_by:
        if not exists(ROOT / path):
            findings.append(Finding(rel(BROWSER_SCOPE_SCRIPT), (
                f"the map's reverse index names `{path}`, which is not tracked.")))

    # `App.tsx`'s SHELL, cut off at the screens it renders: `shell_closure()`'s own BFS,
    # which stops at a route's view file rather than expanding into it. Every file in that
    # closure must answer `is_shared_surface` — a change to the sidebar or the palette is a
    # change every spec answers to — while the screens themselves are deliberately excluded,
    # because THEY are the whole reason a map exists rather than "App.tsx reaches
    # everything, so everything is shared".
    for path in sorted(module.shell_closure()):
        if module.is_shared_surface(path):
            continue
        findings.append(Finding(path, (
            "is in the shell's own closure (`App.tsx`/`main.tsx`, cut off at the screens) "
            "and `is_shared_surface` does not cover it. A change here would narrow to "
            "whatever spec's closure happens to reach it, when it should select every "
            "spec.")))

    for config in ("app/playwright.config.ts", "app/vite.config.ts"):
        if exists(ROOT / config) and not module.is_shared_surface(config):
            findings.append(Finding(config, (
                "is a config the browser suite reads and `is_shared_surface` does not cover "
                "it, so a change here would narrow instead of selecting every spec.")))

    report.add("spec map", MECHANICAL, findings,
               f"{len(specs)} specs, {len(reached_by)} files reached, shell closure checked",
               scanned=len(specs))


def check_serve_scope(report: Report) -> None:
    """`scripts/serve-scope.py:SCOPE` against `serve-selftest.py:CARRY`, both ways.

    MECHANICAL, on `browser scope`'s reasoning exactly. `CARRY` is the literal list of what
    the self-test copies into its throwaway tree, which IS the definition of what that test
    can observe. A carried name with no SCOPE entry is a class of change the gate has
    silently stopped running for, and a SCOPE entry that is not carried and does not say why
    is a filter covering something the test cannot see. Neither is a judgement.

    THE ONE PATH-GATED TARGET IN THE REPO, and the row exists because of what makes it
    dangerous rather than what makes it useful. `make serve-selftest` is 70.1s of `make
    check`'s 187.5, and the owner ruled it in and path gating in general out
    (D247, guard self-test scope). A second gated target needs the owner's word
    again, so this row is deliberately written about THIS gate and not as a framework.
    """
    if not exists(SERVE_SCOPE_SCRIPT):
        report.add("serve scope", MECHANICAL, [Finding(
            rel(SERVE_SCOPE_SCRIPT),
            "does not exist, and the Makefile gates `serve-selftest` on it.")])
        return
    if not exists(SERVE_SELFTEST_SCRIPT):
        report.add("serve scope", MECHANICAL, [Finding(
            rel(SERVE_SELFTEST_SCRIPT), "does not exist, so there is nothing to scope.")])
        return

    scope = literals_from_module(SERVE_SCOPE_SCRIPT).get("SCOPE")
    carry = literals_from_module(SERVE_SELFTEST_SCRIPT).get("CARRY")
    if not isinstance(scope, tuple) or not scope or not all(
        isinstance(entry, dict) and isinstance(entry.get("path"), str) for entry in scope
    ):
        report.add("serve scope", MECHANICAL, [Finding(
            rel(SERVE_SCOPE_SCRIPT),
            "`SCOPE` is not a tuple of `{\"path\": …}` literals this row can read.")])
        return
    if not isinstance(carry, tuple) or not carry:
        report.add("serve scope", MECHANICAL, [Finding(
            rel(SERVE_SELFTEST_SCRIPT),
            "`CARRY` is not a tuple of names this row can read, so nothing defines what the\n"
            "  self-test observes and the scope list is unreconcilable.")])
        return

    findings: List[Finding] = []
    carried = {str(name) for name in carry}

    def stands_for(entry: dict) -> str:
        path = str(entry["path"])
        return path[:-3] if path.endswith("/**") else path

    declared = {stands_for(entry) for entry in scope if "beyond_carry" not in entry}

    for name in sorted(carried - declared):
        findings.append(Finding(rel(SERVE_SCOPE_SCRIPT), (
            f"`{name}` is carried into the self-test's tree and no SCOPE entry stands for it.\n"
            "  A change to it would skip the self-test, and the green would be believed.")))

    for name in sorted(declared - carried):
        findings.append(Finding(rel(SERVE_SCOPE_SCRIPT), (
            f"`{name}` is in SCOPE but `CARRY` does not carry it. Either add `beyond_carry`\n"
            "  saying why the test depends on something it never copies, or drop the entry.")))

    for entry in scope:
        if not str(entry.get("why") or "").strip():
            findings.append(Finding(rel(SERVE_SCOPE_SCRIPT),
                                    f"`{entry['path']}` gives no reason for being in the list."))
        beyond = entry.get("beyond_carry")
        if beyond is not None and not str(beyond).strip():
            findings.append(Finding(rel(SERVE_SCOPE_SCRIPT), (
                f"`{entry['path']}` declares `beyond_carry` with no argument in it. The whole\n"
                "  point of the field is the sentence.")))

    # THE WIRING. A classifier nothing consults is a list, not a gate.
    makefile = read(ROOT / "Makefile") if exists(ROOT / "Makefile") else ""
    recipe = ""
    for line in makefile.split("\n"):
        if line.startswith("serve-selftest:"):
            recipe = makefile.split("serve-selftest:", 1)[1].split("\n\n", 1)[0]
            break
    if "serve-scope.py" not in recipe:
        findings.append(Finding(
            "Makefile",
            "the `serve-selftest` recipe does not consult `scripts/serve-scope.py`. The scope\n"
            "  list then gates nothing and is a list somebody maintains for no reader."))
    elif "serve-selftest.py" not in recipe:
        findings.append(Finding(
            "Makefile",
            "the `serve-selftest` recipe consults the scope but never runs the self-test."))

    report.add("serve scope", MECHANICAL, findings,
               f"{len(scope)} entries against {len(carry)} carried names, both ways",
               scanned=len(scope))


def check_guard_scope(report: Report) -> None:
    """`scripts/guard-scope.py:ROSTER` against the Makefile's own wiring, both ways.

    THE SECOND PATH-GATED TARGET, on the owner's word, 2026-09-20 — see
    D247. Unlike `check_serve_scope` above, there is
    no separate subject list to reconcile here: `guard-scope.py` derives each self-test's
    subject from its own source on every call, so the only thing left to drift is which
    targets are gated AT ALL. A roster entry nothing consults is a list, not a gate — `serve
    scope`'s own wiring check, repeated. A recipe calling this classifier for a target the
    roster does not name would classify against an empty scope and always RUN, which is safe
    but silently pointless — the same "green is believed" failure the row exists to catch.
    """
    if not exists(GUARD_SCOPE_SCRIPT):
        report.add("guard scope", MECHANICAL, [Finding(
            rel(GUARD_SCOPE_SCRIPT),
            "does not exist, and fifteen Makefile recipes gate on it.")])
        return

    roster = literals_from_module(GUARD_SCOPE_SCRIPT).get("ROSTER")
    if not isinstance(roster, tuple) or not roster or not all(
        isinstance(entry, dict) and isinstance(entry.get("target"), str)
        and isinstance(entry.get("test"), str) for entry in roster
    ):
        report.add("guard scope", MECHANICAL, [Finding(
            rel(GUARD_SCOPE_SCRIPT),
            "`ROSTER` is not a tuple of `{\"target\": …, \"test\": …}` literals this row can "
            "read.")])
        return

    findings: List[Finding] = []
    targets = {str(entry["target"]) for entry in roster}

    for entry in roster:
        test_path = ROOT / str(entry["test"])
        if not exists(test_path):
            findings.append(Finding(
                rel(GUARD_SCOPE_SCRIPT),
                f"`{entry['target']}`'s `test` names `{entry['test']}`, which does not "
                "exist."))

    makefile = read(ROOT / "Makefile") if exists(ROOT / "Makefile") else ""
    wired = set(re.findall(r"guard-scope\.py classify --target (\S+)", makefile))

    for target in sorted(targets - wired):
        findings.append(Finding(rel(GUARD_SCOPE_SCRIPT), (
            f"`{target}` is on ROSTER and no Makefile recipe calls "
            f"`guard-scope.py classify --target {target}`. The roster entry gates nothing.")))

    for target in sorted(wired - targets):
        findings.append(Finding(
            "Makefile",
            f"a recipe calls `guard-scope.py classify --target {target}`, but `{target}` is "
            "not on ROSTER — it would classify against an unscoped target and always RUN, "
            "which is safe but means the gate was copied without its subject."))

    for entry in roster:
        recipe = ""
        target = str(entry["target"])
        marker = f"\n{target}:"
        if marker in ("\n" + makefile):
            recipe = ("\n" + makefile).split(marker, 1)[1].split("\n\n", 1)[0]
        if recipe and f"guard-scope.py classify --target {target}" not in recipe:
            findings.append(Finding(
                "Makefile",
                f"the `{target}` recipe exists but does not consult `guard-scope.py` — it "
                "always runs, ungated."))

    report.add("guard scope", MECHANICAL, findings,
               f"{len(roster)} roster entries against {len(wired)} wired Makefile recipes, "
               "both ways",
               scanned=len(roster))


# `check census` is CUT (test-audit plan Q2, 2026-09-28): every OTHER published list of
# what `make check` runs, once reconciled against the recipe here, repeated a membership
# question `check registry` already answers for the recipe's own declaration.



# -------------------------------------------------------------- how callers invoke this

# Every file that runs this script as a gate or a build step. Each is checked for flags
# this script does not declare.
INVOKERS = ["Makefile", "scripts/githooks/pre-commit", ".claude/commands/docs-audit.md"]

_INVOCATION_RE = re.compile(r"docs-audit\.py((?:\s+--[a-z][a-z-]*)*)")


def check_check_registry(report: Report) -> None:
    """`scripts/checks.py` against the Makefile rules and CI jobs it drives.

    Membership and order are derived from the registry, so only the hand-kept legs remain.
    """
    result = _check_registry()
    report.add("check registry", result.severity, result.findings, result.summary,
               scanned=result.scanned)


def check_audit_invocation(report: Report) -> None:
    """Every flag a caller passes this script must be one this script declares.

    The invocation string in the pre-commit hook is a second, independent decision about
    this script's interface, and nothing reconciled it with the argparse definition. That
    is the repo's recurring failure class — two decisions that must agree, only one of
    which moves — sitting on the commit gate itself.

    The consequence is worse than a broken flag. Renaming or dropping an option makes
    argparse reject the hook's command line, and argparse's own exit code for that is 2 —
    which is this script's ADVISORY code, the one the hook prints and allows. So the gate
    would stop running and report the routine coupling question while doing it. `EXIT_USAGE`
    makes that failure loud; this check makes it not happen.

    Flags only. Reconciling positional arguments or values would mean modelling argparse,
    and this script has none to model.

    **The question is asked of argparse, not of a list scraped out of it.** An earlier draft
    read `parser._actions` — a private attribute, and the coupling of a coupling check. It
    was also wrong: argparse accepts unambiguous abbreviations, so `--stag` really does run
    and set membership would have called it a finding. `parse_known_args` returns unmatched
    optionals in its second element, which IS the property this check is about — would this
    command line be rejected — and it is public API. The declared list below is pulled from
    `format_usage()` for the human message only; nothing decides on it.
    """
    parser = entry_parser()

    def rejected(flag: str) -> bool:
        with contextlib.redirect_stderr(io.StringIO()):
            try:
                _, extras = parser.parse_known_args([flag])
            except SystemExit:  # a flag that parses but demands a value
                return True
        return flag in extras

    declared = parser.format_usage().split(":", 1)[-1].strip().replace("\n", " ")
    findings: List[Finding] = []
    for name in INVOKERS:
        path = ROOT / name
        if not exists(path):
            continue
        for number, line in enumerate(read(path).splitlines(), start=1):
            for match in _INVOCATION_RE.finditer(line):
                for flag in match.group(1).split():
                    if rejected(flag):
                        findings.append(
                            Finding(
                                f"{name}:{number}",
                                f"invokes `docs-audit.py {flag}`, which argparse rejects.\n"
                                f"  Accepts: {declared}\n"
                                f"  The invocation would exit {EXIT_USAGE}; a caller "
                                f"reading that as a finding would stop gating.",
                            )
                        )
    # THE EXIT CODES THE ARGUMENT ABOVE RESTS ON, READ OUT OF `main()` RATHER THAN TRUSTED.
    #
    # The docstring's whole case for `_Parser` is a COLLISION: argparse's usage exit is 2, and
    # 2 is this script's advisory code, so an undeclared flag would make the gate stop running
    # while reporting the routine coupling question. That case is only true while `main()`
    # still maps advisory to 2 and `EXIT_USAGE` is something else. Nothing read either, so the
    # override could have outlived its reason with the comment still explaining it.
    #
    # A NOTE ON WHAT THIS IS NOT. The plan that scheduled this row expected it to land red on
    # "exit 2 bound to coupling without `--staged`". That was wrong and is recorded rather
    # than quietly dropped: `check_coupling` is not the only ADVISORY row — `entry budget`,
    # `game coverage` and `views exposure` among others emit one on every plain run — so exit
    # 2 is reachable without `--staged` and always was. The row below pins the collision,
    # which is the fact that was actually unread.
    advisory_code: Optional[int] = None
    try:
        for node in ast.walk(ast.parse(read(SELF))):
            if not (isinstance(node, ast.FunctionDef) and node.name == "main"):
                continue
            for inner in ast.walk(node):
                if not isinstance(inner, ast.IfExp):
                    continue
                orelse = inner.orelse
                if isinstance(orelse, ast.IfExp) and isinstance(orelse.body, ast.Constant):
                    advisory_code = orelse.body.value
    except (SyntaxError, OSError):
        advisory_code = None

    if advisory_code is None:
        findings.append(
            Finding(
                "scripts/docs-audit.py",
                "`main()` no longer maps severities to exit codes in a shape this row can "
                "read. `_Parser` exists because argparse's usage exit collides with the "
                "advisory code; re-point this, or the override outlives its reason.",
            )
        )
    elif advisory_code != 2:
        findings.append(
            Finding(
                "scripts/docs-audit.py",
                f"the advisory exit code is {advisory_code}, not 2, so argparse's default no "
                f"longer collides with it — and `_Parser`'s docstring still says it does. "
                f"Either the override is now unnecessary, or its argument needs rewriting.",
            )
        )
    elif advisory_code == EXIT_USAGE:
        findings.append(
            Finding(
                "scripts/docs-audit.py",
                f"`EXIT_USAGE` is {EXIT_USAGE}, which IS the advisory code. A caller cannot "
                f"tell a broken command line from a routine question, which is the exact "
                f"failure `_Parser` was written to prevent.",
            )
        )

    report.add(
        "audit invocation",
        MECHANICAL,
        findings,
        f"{len(INVOKERS)} callers, flags all declared, usage {EXIT_USAGE} clear of advisory "
        f"{advisory_code}",
        scanned=len(INVOKERS),
    )
