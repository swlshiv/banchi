"""Self-test cases, registry scopes rows. Called by `selftest.self_test`."""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path
from typing import Dict, List, Optional, Set

from .core import (
    EXIT_USAGE,
    MECHANICAL,
    Finding,
    ROOT,
    Report,
    _strip_ts_comments,
    entry_parser,
    rel,
)
from .dispatch import UNDISPATCHED, check_dispatch
from .hygiene import ROSTER_MARK, ROUTE_HASH, _balanced, expected_rosters
from . import registry_scopes
from .registry_scopes import workflow_shards, workflow_step_problems, INVOKERS, UNIT_COMMAND, check_audit_invocation, check_check_registry, fleet_scripts

# The job-level `if:` of each kind of job, written out: a lint job also runs on a draft, a heavy job
# waits for the queue where the base has one, and the recorder takes no status function. `_DRAFT` is
# the guard none of them may carry.
_DRAFT = "${{ !github.event.pull_request.draft }}"
_LINT = "${{ !cancelled() && (github.event.action != 'ready_for_review' || needs.scope.outputs.draft_proven != 'true') }}"
_HEAVY = "${{ !cancelled() && needs.scope.outputs.pr_full != 'false' }}"
_RECORDER = "${{ needs.scope.outputs.pr_full != 'false' }}"
# The marker runs only on a pull request run that leaves the full run to the merge queue.
_MARKER = ("${{ !cancelled() && github.event_name == 'pull_request' && needs.scope.outputs.pr_full == 'false' "
           "&& needs.scope.outputs.draft_unqueued == 'false' }}")
# The rollup also runs on a by-hand run and on a merge group, and never on a push.
_ROLLUP = ("${{ always() && github.event_name != 'push' && (github.event_name != 'pull_request' "
           "|| !github.event.pull_request.draft || needs.scope.outputs.draft_unqueued == 'false') }}")
# The default shell of every workflow with a run step: claude-settings' `bin/hang-shell` runs the
# script and stops it only on a hang, so no job and no step carries a time cap. It is a copy of the line
# in claude-settings `skills/ci-hygiene/snippets.md`, "Hang stop in a child repo": another repository
# holds that file, so no pointer can work here.
_HANG = r'''python3 -I -c "import os,runpy,shutil,subprocess,sys; p=os.path.dirname(os.environ['RUNNER_WORKSPACE'])+'/_actions/swlshiv/claude-settings/stable/bin/hang-shell'; os.path.exists(p) and runpy.run_path(p,run_name='__main__'); print('::warning::bin/hang-shell is missing, this step has no hang stop',flush=True); s=sys.argv[-1]; h=sys.argv[-2]; q=chr(39); n=os.name=='nt'; n and shutil.copy(s,s+'.ps1'); sys.exit(subprocess.call(['powershell' if h=='powershell' else 'pwsh','-command','$ErrorActionPreference='+q+'stop'+q+'; . '+q+s+'.ps1'+q+'; exit $LASTEXITCODE'] if n else ['bash','--noprofile','--norc','-e','-o','pipefail',s] if h=='bash' else ['bash','-e',s]))" {0}'''
# The counted-skip shape written out as literal lines. A change to SKIP_COUNT_STEP must show up
# here as a red case, never as a silent re-pin of the expectation.
_STATIC_STEP = [
    "set -o pipefail",
    'log="$RUNNER_TEMP/make-ci-check-static.log"',
    "rc=0",
    'make ci-check-static 2>&1 | tee "$log" || rc=$?',
    'scripts/ci-skip-count.sh ci-check-static "$log"',
    'exit "$rc"',
]
_MATRIX_STEP = [
    "set -o pipefail",
    'log="$RUNNER_TEMP/make-$TARGET.log"',
    "rc=0",
    'make "$TARGET" 2>&1 | tee "$log" || rc=$?',
    'scripts/ci-skip-count.sh "$TARGET" "$log"',
    'exit "$rc"',
]


def _wf(body, step_keys="", job_if=None, inline=None, indicator="|", job="ci-static") -> str:
    """A workflow with one matrix job (target `a`) and a job named `job` holding one step, under
    that job's own form of `if:` unless `job_if` is given.
    `indicator` is the block scalar's header: `|` (literal), or `>`, `>-`, `>+` (folded)."""
    job_if = job_if or (_HEAVY if job == "ci-check" else _LINT)
    run = ("        run: " + inline + "\n") if inline else (
        "        run: " + indicator + "\n" + "".join("          " + ln + "\n" for ln in body))
    return ("jobs:\n  m:\n    strategy:\n      matrix:\n        target: [a]\n"
            "  " + job + ":\n    if: " + job_if + "\n    runs-on: x\n    steps:\n      - name: make ci-check-static\n"
            + step_keys + run)


def _shard_step_cases(ok) -> None:
    """A shard's `run:` must be the one counted-skip shape; anything else is a finding, and a
    block that is not that shape is no shard. Each case is a way a red run could read green."""
    def swap(old, new):
        return [new if ln == old else ln for ln in _STATIC_STEP]
    make = _STATIC_STEP[3]
    cases = [
        ("the exact step shape is a shard and no problem", _STATIC_STEP, {"a", "ci-check-static"}, False),
        ("blank and comment lines inside the block are allowed, a lone quote in one included",
         ["# don't stop", ""] + _STATIC_STEP + ["# end"], {"a", "ci-check-static"}, False),
        ("`|| true` in place of `|| rc=$?` is a problem and no shard", swap(make, make.replace("|| rc=$?", "|| true")), {"a"}, True),
        ('`exit 0` in place of `exit "$rc"` is a problem', swap('exit "$rc"', "exit 0"), {"a"}, True),
        ("an extra line is a problem", _STATIC_STEP + ["echo done"], {"a"}, True),
        ("a second make line after the exit is a problem", _STATIC_STEP + [make], {"a"}, True),
        ("a make line inside `if false` is a problem", swap(make, "if false; then " + make + "; fi"), {"a"}, True),
        ("a make line inside a heredoc is a problem", ["cat <<'EOF'"] + _STATIC_STEP + ["EOF"], {"a"}, True),
        ("a comment opener in a quoted string does not hide a line",
         _STATIC_STEP + ['msg="# make ci-check-static"'], {"a"}, True),
        ("a make line inside a multi-line quoted string is a problem and no shard",
         ['msg="start', "make ci-check-static", 'end"'], {"a"}, True),
        ("a trailing comment on the make line is a problem", swap(make, make + " # || true"), {"a"}, True),
        ("an echo that names the make line is a problem and no shard",
         ['echo "# make ci-check-static"'], {"a"}, True),
    ]
    matrix_cases = [
        ("the matrix step's own shape is no problem", _MATRIX_STEP, {"a"}, False),
        ("the matrix step with `|| true` is a problem",
         [ln.replace("|| rc=$?", "|| true") for ln in _MATRIX_STEP], {"a"}, True),
    ]
    for job, rows in (("ci-static", cases), ("ci-check", matrix_cases)):
        for label, body, shards, problem in rows:
            text = _wf(body, job=job)
            got = (workflow_shards(text), bool(workflow_step_problems(text)))
            ok(got == (shards, problem), label, str(got))
    for label, text, form in (
        ("the heavy form on `ci-static` is a problem that names the lint form, and no shard",
         _wf(_STATIC_STEP, job_if=_HEAVY), _LINT),
        ("the lint form on the matrix job `ci-check` is a problem that names the heavy form",
         _wf(_MATRIX_STEP, job="ci-check", job_if=_LINT), _HEAVY),
        ("a shard step inside the `queue-deferred` marker is a problem and no shard: the rollup does not need that job",
         _wf(_STATIC_STEP, job="queue-deferred", job_if=_MARKER), "is not in `all-jobs-passed`'s needs"),
    ):
        problems = workflow_step_problems(text)
        ok(workflow_shards(text) == {"a"} and any(form in p for p in problems), label, str(problems))
    for label, text in (
        ("a job `if: false` is a problem and no shard", _wf(_STATIC_STEP, job_if="false")),
        ("a step `if:` is a problem", _wf(_STATIC_STEP, step_keys="        if: false\n")),
        ("a step `continue-on-error` is a problem", _wf(_STATIC_STEP, step_keys="        continue-on-error: true\n")),
        ("a step `shell:` is a problem", _wf(_STATIC_STEP, step_keys="        shell: bash {0}\n")),
        ("an inline `run: make ci-check-static` in a job is a problem and no shard", _wf([], inline="make ci-check-static")),
    ):
        got = (workflow_shards(text), bool(workflow_step_problems(text)))
        ok(got == ({"a"}, True), label, str(got))
    for indicator in (">", ">-", ">+"):
        text = _wf(_STATIC_STEP, indicator=indicator)
        got = (workflow_shards(text), len(workflow_step_problems(text)))
        ok(got == ({"a"}, 1), f"a folded `run: {indicator}` block of the counted-skip step is one problem and no shard", str(got))


# The checks that the merge tool reads from named steps of a job (`registry_scopes.SHARDLESS` names it), so
# no shard runs them too.
_RUN_ONCE = ("unit", "docs-audit", "screen-freshness", "screen-freshness-selftest", "css-var-check",
             "token-literal-check", "typecheck")


def _check_registry_findings(tmp: Path, entries: List[dict], needs: dict, workflow: str) -> Set[Finding]:
    """What the `check registry` row says of this registry beside this workflow."""
    registry, checks_yml = tmp / "checks.py", tmp / "checks.yml"
    registry.write_text(f"CHECKS = {tuple(entries)!r}\nNEEDS = {needs!r}\n", encoding="utf-8")
    checks_yml.write_text(workflow, encoding="utf-8")
    saved = registry_scopes.CHECKS_REGISTRY, registry_scopes.CHECK_WORKFLOW
    registry_scopes.CHECKS_REGISTRY, registry_scopes.CHECK_WORKFLOW = registry, checks_yml
    try:
        report = Report()
        check_check_registry(report)
    finally:
        registry_scopes.CHECKS_REGISTRY, registry_scopes.CHECK_WORKFLOW = saved
    return {found for row in report.checks if row.check == "check registry" for found in row.findings}


def _in_job(workflow: str, job: str, pattern: str, new: str) -> str:
    """`workflow` with the one match of `pattern` inside job `job` replaced; unchanged when the
    job does not hold exactly one, so a caller can tell that its edit did not land."""
    block = re.search(rf"^  {job}:\n(?:(?:    .*)?\n)+", workflow, re.M)
    if block is None or len(re.findall(pattern, block.group(0), re.M)) != 1:
        return workflow
    edited = re.sub(pattern, lambda _: new, block.group(0), flags=re.M)
    return workflow[:block.start()] + edited + workflow[block.end():]


def _mac_step_targets(workflow: str) -> Set[str]:
    """The `make` targets that the `mac-product` job of `mac.yml` runs through `TARGET:`, each in a
    step of the counted-skip shape. A commented line is not a run."""
    block = registry_scopes._yaml_job_block(workflow, "mac-product") or ""
    targets: Set[str] = set()
    for step in re.split(r"(?m)^(?=      - )", block):
        lines = step.split("\n")
        target = re.search(r"(?m)^          TARGET: (\S+)$", step)
        for i, line in enumerate(lines):
            col, key, rest = registry_scopes._key_of(line)
            if target and key == "run" and not line.lstrip().startswith("#") \
                    and registry_scopes._run_body(lines, i, col, rest) == _MATRIX_STEP:
                targets.add(target.group(1))
    return targets


def _run_once_cases(ok) -> None:
    """A check that a job runs as a named step runs in no shard, and the audit holds the job
    that stands in for the shard: its step must be there, and the job must not skip."""
    loaded = registry_scopes._checks_registry()
    if loaded is None:
        ok(False, "the live checks registry reads", "")
        return
    entries, needs = loaded
    live = registry_scopes.CHECK_WORKFLOW.read_text(encoding="utf-8")
    everywhere = [str(e["target"]) for e in entries]
    ok(set(_RUN_ONCE) <= set(everywhere), "`make ci-check` on the Mac still lists the seven checks",
       str(sorted(set(_RUN_ONCE) - set(everywhere))))
    sharded = [str(e["target"]) for e in entries if e["target"] in _RUN_ONCE and e["shard"] is not None]
    ok(not sharded, "no shard runs a check a named step already runs", f"still in a shard: {sharded}")
    # The Mac job runs the product shards, so a product check that left them needs its own step there.
    mac = _mac_step_targets(registry_scopes.CHECK_WORKFLOW.with_name("mac.yml").read_text(encoding="utf-8"))
    ok("unit" in mac, "the Mac job still runs the unit tier, which no shard holds", str(sorted(mac)))

    once = [dict(e, shard=None) if e["target"] in _RUN_ONCE else e for e in entries]
    with tempfile.TemporaryDirectory() as tmp:
        def findings(workflow: str) -> Set[Finding]:
            return _check_registry_findings(Path(tmp), once, needs, workflow)

        intact = findings(live)
        ok(not intact, "the seven with no shard are clean while their named steps run them", str(sorted(intact)))

        def adds(label: str, workflow: str, name: str) -> None:
            """The edit of the live workflow must land, and add a finding that names `name`."""
            if workflow == live:
                ok(False, label, "the fixture edit did not land in the live workflow")
                return
            added = findings(workflow) - intact
            ok(any(name in f"{f.where} {f.message}" for f in added), label, str(sorted(added)))

        def step(target: str, new: str) -> str:
            return _in_job(live, registry_scopes.SHARDLESS[target], rf"^        run: make {target}\n", new)

        for target in _RUN_ONCE:
            adds(f"with no `make {target}` step in the `{registry_scopes.SHARDLESS[target]}` job it is a finding",
                 step(target, "        run: echo skipped\n"), target)
        adds("with no step left in the `revert-guard` job that runs it, `revert-guard` is a finding",
             _in_job(live, "revert-guard", r"^        run: .*\n", "        run: echo skipped\n"), "revert-guard")
        for label, new in (
            ("a commented `run:` line, after a lone quote, is no step",
             "        # don't run: make unit\n        run: echo skipped\n"),
            ("an echo that names the make line is no step", '        run: echo "# make unit"\n'),
            ("a make line inside a multi-line quoted string is no step",
             '        run: |\n          echo "start\n          make unit\n          end"\n'),
            ("a step under `if: false` does not run it", "        if: false\n        run: make unit\n"),
        ):
            adds(label, step("unit", new), "unit")

        # The self-test's recipe is path gated, so without the shards' scope its step skips where
        # there is no branch diff: a push to main and a nightly.
        run_line = "        run: make screen-freshness-selftest\n"
        gated_step = r"^        env:\n          BANCHI_GUARD_SCOPE: .*\n" + run_line
        scope = "BANCHI_GUARD_SCOPE: ${{ github.event_name != 'pull_request' && 'all' || '' }}\n"
        for label, new in (
            ("a path-gated step with no `env:` is a finding", ""),
            ("a path-gated step with another scope value is a finding",
             "        env:\n          BANCHI_GUARD_SCOPE: ''\n"),
            ("a path-gated step with its scope line commented out is a finding",
             "        env:\n          # " + scope),
            ("a scope line under `with:` is no `env:` of the step, and a finding",
             "        with:\n          " + scope),
        ):
            adds(label, _in_job(live, "checks", gated_step, new + run_line), "BANCHI_GUARD_SCOPE")

        # A job that skips where a shard would have run drops the check on that event.
        for label, form in (("`false`", "false"), ("the heavy form, which skips a queued draft", _HEAVY)):
            adds(f"the `checks` job under `if:` {label} is a finding",
                 _in_job(live, "checks", r"^    if: .*\n", f"    if: {form}\n"), "css-var-check")


def _selftest_run_cases(ok) -> None:
    """A `*-selftest` rule of the Makefile that no registry entry and no workflow runs is a finding,
    unless `registry_scopes.UNRUN_SELFTESTS` gives its reason."""
    loaded = registry_scopes._checks_registry()
    if loaded is None:
        ok(False, "the live checks registry reads", "")
        return
    entries, needs = loaded
    live = registry_scopes.CHECK_WORKFLOW.read_text(encoding="utf-8")
    name = "cid-selftest"
    without = [e for e in entries if e["target"] != name]
    ok(len(without) == len(entries) - 1, f"fixture: the live registry holds one `{name}` entry", "")
    listed = getattr(registry_scopes, "UNRUN_SELFTESTS", None)
    ok(isinstance(listed, dict), "`UNRUN_SELFTESTS` names each self-test that nothing runs, with its reason", "")

    def job(step: str) -> str:
        return live + "\n  extra-selftest:\n    runs-on: x\n    steps:\n" + step

    with tempfile.TemporaryDirectory() as tmp:
        intact = _check_registry_findings(Path(tmp), entries, needs, live)

        def named(workflow: str = live, reasons: Optional[Dict[str, str]] = None) -> List[Finding]:
            """The findings the dropped entry adds that name the target."""
            saved = getattr(registry_scopes, "UNRUN_SELFTESTS", None)
            registry_scopes.UNRUN_SELFTESTS = dict(saved or {}, **(reasons or {}))
            try:
                added = _check_registry_findings(Path(tmp), without, needs, workflow) - intact
            finally:
                if saved is None:
                    del registry_scopes.UNRUN_SELFTESTS
                else:
                    registry_scopes.UNRUN_SELFTESTS = saved
            return [f for f in added if re.search(rf"(?<![\w-]){name}(?![\w-])", f"{f.where} {f.message}")]

        ok(bool(named()), "a self-test with no entry and no workflow step is a finding", "")
        for label, step in (
            ("a commented `run:` line, after a lone quote, does not run it",
             f"      # don't run: make {name}\n      - run: echo skipped\n"),
            ("an echo that names the make line, behind a `#` in a string, does not run it",
             f'      - run: echo "# make {name}"\n'),
        ):
            ok(bool(named(job(step))), label, "no finding")
        found = named(job(f"      - run: make {name}\n"))
        ok(not found, "a workflow step that runs it is enough", str(found))
        found = named(reasons={name: "a stated reason"})
        ok(not found, "a reason in `UNRUN_SELFTESTS` accounts for it", str(found))
        ok(bool(named(reasons={name: ""})), "an empty reason in `UNRUN_SELFTESTS` does not", "")


def _trigger_inputs(workflow: str, trigger: str) -> Optional[Dict[str, str]]:
    """`{name: type}` of the inputs one trigger under `on:` declares; None when `on:` has no such trigger."""
    found: Optional[Dict[str, str]] = None
    block = current = name = None
    for line in registry_scopes._blank_block_scalars(workflow):
        key = re.match(r"^( *)([\w-]+):(.*)$", line)
        if not key:
            continue
        indent, word = len(key.group(1)), key.group(2)
        value = registry_scopes._yaml_value(key.group(3))
        if indent == 0:
            block = word
        elif block != "on":
            continue
        elif indent == 2:
            current, name = word, None
            if word == trigger:
                found = {}
        elif indent == 6 and current == trigger:
            name = word
            found[name] = ""
        elif indent == 8 and current == trigger and name and word == "type":
            found[name] = value
    return found


def _try_is_callable_cases(ok) -> None:
    """Another workflow runs the named specs through `try.yml`, so its steps have one home. A call
    needs `workflow_call` with the inputs a run by hand takes."""
    live = (ROOT / ".github" / "workflows" / "try.yml").read_text(encoding="utf-8")
    by_hand = _trigger_inputs(live, "workflow_dispatch")
    ok(by_hand == dict.fromkeys(("specs", "grep", "shard", "harness", "make"), "string"),
       "try.yml run by hand takes specs, grep, shard, harness and make, each a string", str(by_hand))
    called = _trigger_inputs(live, "workflow_call")
    ok(called == by_hand, "another workflow can call try.yml with the same inputs as a run by hand",
       "try.yml has no `workflow_call` trigger" if called is None else f"workflow_call takes {called}")


_THROWAWAY = "(github.event_name != 'workflow_dispatch' || startsWith(github.ref_name, 'tmp-run-')) && ("


def _on_the_lane_head(text: str) -> List[str]:
    """The jobs of `try.yml` that a run by hand could start on a lane's own branch, where a red blocks its pull request."""
    jobs = re.split(r"^  (?=[\w-]+:$)", text.split("\njobs:\n", 1)[-1], flags=re.M)[1:]
    return [job.split(":", 1)[0] for job in jobs if not re.search(
        r"^    if: \$\{\{ " + re.escape(_THROWAWAY) + r".*\) \}\}$", job, re.M)]


def _try_stays_off_the_lane_head_cases(ok) -> None:
    live = (ROOT / ".github" / "workflows" / "try.yml").read_text(encoding="utf-8")
    ok(_THROWAWAY in live and not _on_the_lane_head(live),
       "every job of try.yml skips a run by hand off a `tmp-run-` branch", str(_on_the_lane_head(live)))
    ok("REFUSED, nothing ran" in live.split("\non:\n", 1)[0], "the run's title says that nothing ran")
    open_job = live.replace(_THROWAWAY, "(", 1)
    ok(_on_the_lane_head(open_job) == ["usage"], "a job with no such clause is named", str(_on_the_lane_head(open_job)))


def _jobs_started(text: str, inputs: Dict[str, str]) -> List[str]:
    """The jobs of `try.yml` whose `if:` holds for a run by hand on a `tmp-run-` branch with these inputs."""
    values = dict.fromkeys(("specs", "grep", "shard", "harness", "make"), "")
    values.update(inputs)
    scope = {"inputs": values, "event": "workflow_dispatch", "ref": "tmp-run-x",
             "startsWith": lambda whole, start: whole.startswith(start)}
    started = []
    for job in re.findall(r"(?m)^  ([\w-]+):$", text.split("\njobs:\n", 1)[-1]):
        found = re.search(r"(?m)^    if: \$\{\{ (.*) \}\}$", _job_block(text, job))
        expr = found.group(1).replace("github.event_name", "event").replace("github.ref_name", "ref")
        expr = re.sub(r"inputs\.(\w+)", r"inputs['\1']", expr.replace("&&", " and ").replace("||", " or "))
        if eval(re.sub(r"!(?!=)", " not ", expr).strip(), {}, scope):
            started.append(job)
    return started


def _step_env(step: Dict[str, str], values: Dict[str, str]) -> Dict[str, str]:
    """The step's `env:` entries that read an input, each with that input's value."""
    return {key: values.get(name, "") for key, name in re.findall(r"(\w+): \$\{\{ inputs\.(\w+) \}\}", step["env"])}


def _try_shard_cases(ok) -> None:
    """`shard` runs one part of the named specs. Each step runs with its own shell text from the workflow."""
    from .selftest_paths_commands_2 import _run_folder
    text = (ROOT / ".github" / "workflows" / "try.yml").read_text(encoding="utf-8")
    title = text.split("\non:\n", 1)[0].partition("\nrun-name:")[2]
    ok("inputs.shard" in title, "the title of a try.yml run names its shard", title)

    for label, inputs, wanted in (
        ("control: shard alone only says how to call try.yml", {"shard": "1/2"}, ["usage"]),
        ("shard with harness and no specs is refused, and no check runs", {"shard": "1/2", "harness": "t7_x c"},
         ["usage"]),
        ("shard with make and no specs is refused, and no target runs", {"shard": "1/2", "make": "docs-audit"},
         ["usage"]),
        ("control: shard with specs starts the specs job alone", {"shard": "1/2", "specs": "tests/a.spec.ts"},
         ["specs"]),
    ):
        got = _jobs_started(text, inputs)
        ok(got == wanted, label, f"jobs started: {got}")

    safe = re.search(r"(?m)^  SAFE: '(.*)'$", text).group(1)
    steps = _job_steps(text, "specs")
    check = next((s for s in steps if "inputs.shard }}" in s["env"]), None)
    early = check is not None and _job_block(text, "specs").find(f"- name: {check['name']}\n") < \
        _job_block(text, "specs").find("uses: actions/checkout@")
    ok(early, "try.yml checks `shard` before the checkout", "no step of the job `specs` reads inputs.shard before it")
    with _run_folder() as run_dir:
        for value, accepted in (("", True), ("3/3", True), ("10/12", True), ("0/2", False),
                                ("3/2", False), ("1/2; ls", False), ("a/b", False)):
            label = (f"try.yml's check accepts the shard `{value}`" if accepted
                     else f"try.yml's check refuses the shard `{value}`")
            if not early:
                ok(False, label, "no check of `shard` to run")
                continue
            done = _run_step(check["run"], run_dir, {
                "SAFE": safe, **_step_env(check, {"specs": "tests/orders.spec.ts", "shard": value})})
            ok((done.returncode == 0) is accepted, label, f"exit {done.returncode}: {done.stdout}{done.stderr}")

        (run_dir / "app" / "tests").mkdir(parents=True)
        (run_dir / "app" / "tests" / "orders.spec.ts").write_text("\n", encoding="utf-8")
        (run_dir / "bin").mkdir()
        (run_dir / "bin" / "npm").write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$NPM_LOG"\n', encoding="utf-8")
        (run_dir / "bin" / "npm").chmod(0o755)
        play = next(s for s in steps if "design-check" in s["run"] and "npm " in s["run"])
        for label, shard, wanted in (
            ("try.yml hands Playwright `--shard=I/N` beside `--grep`", "2/3", ["--shard=2/3"]),
            ("control: with no shard Playwright gets no `--shard`", "", []),
        ):
            log = run_dir / "npm.log"
            log.unlink(missing_ok=True)
            done = _run_step(play["run"], run_dir, {
                "NPM_LOG": str(log), "PATH": f"{run_dir / 'bin'}{os.pathsep}{os.environ['PATH']}",
                **_step_env(play, {"specs": "tests/orders.spec.ts", "grep": "undo", "shard": shard})})
            args = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
            ok(done.returncode == 0 and "--grep=undo" in args and "tests/orders.spec.ts" in args
               and [a for a in args if a.startswith("--shard")] == wanted, label,
               f"exit {done.returncode}, npm got {args}: {done.stderr}")


def _live_hang_line_cases(ok) -> None:
    """The eight workflows with a run step hold the shared line itself. The row holds them equal to
    `checks.yml` and no more, so all eight may hold an older form and pass it."""
    wrong = []
    for name in ("cancel-on-close.yml", "checks.yml", "demo.yml", "dropped-start-alarm.yml", "lane-touched-tests.yml",
                 "mac.yml", "try-cleanup.yml", "try.yml"):
        text = (ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8")
        # try.yml's line names `bash` before `{0}`, which keeps `pipefail` in its steps.
        want = _HANG.replace("{0}", "bash {0}") if name == "try.yml" else _HANG
        if "\ndefaults:\n  run:\n" not in text or f"    shell: {want}\n" not in text:
            wrong.append(name)
    ok(not wrong, "each workflow's default shell is the shared hang line word for word, and try.yml's keeps `bash`",
       f"another line in: {wrong}")


def _proven_run_cases(ok) -> None:
    """A full run by hand is not paid twice. `scope` asks the shared action `full-run-once`, whose rules and cases live
    in claude-settings, so banchi keeps no script of its own for the answer. The action judges the jobs whose job-level
    `if:` ends in the `pr_full` clause, and the `all jobs passed` row holds each heavy job to that form."""
    live = registry_scopes.CHECK_WORKFLOW.read_text(encoding="utf-8")

    def keys(text: str, indent: int) -> Dict[str, str]:
        found = re.findall(rf"(?m)^ {{{indent}}}([\w-]+):(.*)$", text)
        return {key: registry_scopes._yaml_value(value) for key, value in found}

    declared = re.search(r"(?m)^      again:\n((?:        .*\n)+)", live)
    again = keys(declared.group(1) if declared else "", 8)
    ok((again.get("type"), again.get("default")) == ("boolean", "false") and bool(again.get("description")),
       "a run by hand has a boolean input `again`, off by default, with a description", str(again or "no input `again`"))

    scope = "\n".join(line for line in _job_block(live, "scope").split("\n") if not line.lstrip().startswith("#"))
    steps = ["        " + chunk for chunk in re.split(r"(?m)^      - ", scope)[1:]]
    asking = next((step for step in steps if keys(step, 8).get("id") == "proven"), "")
    step, given = keys(asking, 8), keys(asking, 10)
    step.pop("name", None)
    ok(step == {"id": "proven", "uses": "swlshiv/claude-settings/actions/full-run-once@stable", "with": ""}
       and given == {"again": "${{ inputs.again || inputs.long_sitting }}"},
       "the step `proven` of `scope` asks the shared action `full-run-once` at `stable`, and gives it `again`",
       asking or "no step with `id: proven`")
    checkouts = [value for value in (keys(one, 8).get("uses", "") for one in steps) if "actions/checkout@" in value]
    ok(bool(steps) and not checkouts, "`scope` has no checkout step of its own: the action checks out the history",
       str(checkouts or "no step in `scope`"))
    job = keys(scope, 6)
    ok((job.get("contents"), job.get("actions")) == ("read", "read"),
       "`scope` may read the code and the runs, or the action's answer is always to run in full",
       f"contents: {job.get('contents')}, actions: {job.get('actions')}")
    # The whole value: another operator or word turns an unasked or unproven run into a skip of the heavy jobs.
    wanted = "${{ steps.proven.outputs.skip == 'true' && 'false' || steps.stage.outputs.pr_full }}"
    ok(job.get("pr_full") == wanted,
       "scope's `pr_full` is false only when the answer is `skip=true`, and the stage's own answer otherwise",
       job.get("pr_full", "no `pr_full` output"))

    own = "full-run-proof"
    left = [f"{name} exists" for name in (f"scripts/{own}.py", f"scripts/{own}-selftest.py") if (ROOT / name).exists()]
    left += [f"{name} names it" for name in (
        "Makefile", ".github/workflows/checks.yml", "scripts/checks.py", "docs/TESTS.md", "docs/map/scripts.md",
        "docs/decisions/D136-suite-sharded-never-widened.md") if own in (ROOT / name).read_text(encoding="utf-8")]
    ok(not left, "banchi keeps no proof script of its own beside the shared action, and no line that names one",
       ", ".join(left))


def _audit_recipe_cases(ok) -> None:
    """The `make docs-audit` recipe, which a required CI step runs, run for real. A stand-in
    `scripts/docs-audit.py` ends the way the case names, or is absent (127). Only 0 (clean) and 2
    (the advisory question) pass. Every other end fails the target with the script's own status."""
    stand_in = ("import os, sys\n"
                "print('stand-in audit ran', flush=True)\n"
                "end = os.environ['STAND_IN_END']\n"
                "os.kill(os.getpid(), 9) if end == '137' else sys.exit(int(end))\n")
    env = {k: v for k, v in os.environ.items() if k not in ("MAKEFLAGS", "MFLAGS")}
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "scripts").mkdir()
        (folder / "Makefile").write_bytes((ROOT / "Makefile").read_bytes())
        script = folder / "scripts" / "docs-audit.py"
        for end in (0, 2, 1, 64, 137, 127):
            if end == 127:
                script.unlink()
            else:
                script.write_text(stand_in, encoding="utf-8")
            got = subprocess.run(["make", "-C", str(folder), "docs-audit"], env={**env, "STAND_IN_END": str(end)},
                                 capture_output=True, text=True)
            seen = got.stdout + got.stderr
            if end != 127:
                ok("stand-in audit ran" in seen, f"fixture: the stand-in audit ran for end {end}", seen)
            if end in (0, 2):
                ok(got.returncode == 0, f"`make docs-audit` passes when the audit ends {end}", seen)
            else:
                ok(got.returncode != 0 and f"Error {end}" in seen,
                   f"`make docs-audit` fails with status {end} when the audit ends so", seen)


_SELFTEST_WORDS = re.compile(r"self-?tests?", re.IGNORECASE)
_DRAFT_WORKFLOW = ROOT / ".github" / "workflows" / "lane-touched-tests.yml"
# A stand-in for claude-settings' `actions/touched-tests`, with the names the summary step reads. The
# patterns are those of its `banchi` profile: the real module is in no checkout of this repository.
_FAKE_ACTION = r"""
import re
import subprocess


class mutate_guard:
    REPLAY_PROFILES = {"banchi": {"parts": {
        "harness": {"tests": r"^harness/tests/[^/]+\.py$"},
        "selftest_py": {"tests": r"^scripts/(?!map-check-selftest\.)[^/]*-selftest\.py$"},
        "selftest_sh": {"tests": r"^scripts/(?!githooks-selftest\.)[^/]*-selftest\.sh$"},
    }}}


def picked_suites(repo, profile, files):
    parts = profile["parts"].values()
    return None, [p for part in parts for p in mutate_shared.edited_suites(repo, "HEAD", part, files)]


class mutate_shared:
    @staticmethod
    def _changed_files(repo, base, head):
        out = subprocess.check_output(["git", "-C", repo, "diff", "--name-status", "--no-renames", base, head], text=True)
        return {path: status for status, path in (line.split("\t", 1) for line in out.splitlines())}

    @staticmethod
    def edited_suites(repo, sha, part, files):
        return sorted(p for p, s in files.items() if s != "D" and re.search(part["tests"], p))


def batch_prefix():
    return "batch/"
"""


def _job_block(text: str, job: str) -> str:
    """The lines under one job's key, up to the next job. A job that is not there has none."""
    after = text.partition(f"\n  {job}:\n")[2]
    return re.split(r"\n  (?=[A-Za-z_][\w-]*:[ \t]*\n)", after)[0]


def _job_steps(text: str, job: str) -> List[Dict[str, str]]:
    """Each step of one job as its `name`, its `env:` block and its `run:` script, block bodies dedented."""
    steps = []
    for chunk in re.split(r"(?m)^      - ", _job_block(text, job))[1:]:
        chunk = "        " + chunk
        name = re.search(r"(?m)^        name: (.*)$", chunk)
        run = re.search(r"(?m)^        run: \|\n((?:(?:          .*)?\n)*(?:          .*)?)", chunk)
        one = re.search(r"(?m)^        run: (?!\|)(.+)$", chunk)
        script = textwrap.dedent(run.group(1)) if run else (one.group(1) if one else "")
        env = re.search(r"(?m)^        env:\n((?:          .*\n)*)", chunk)
        steps.append({"name": name.group(1) if name else "", "run": script, "env": env.group(1) if env else ""})
    return steps


def _change_repo(repo: Path, paths) -> None:
    """A repository whose HEAD^1..HEAD adds `paths`."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}

    def git(*args):
        subprocess.run(["git", "-C", str(repo), "-c", "user.email=check@example.com", "-c", "user.name=check",
                        "-c", "core.hooksPath=/dev/null", *args], check=True, capture_output=True, env=env)

    repo.mkdir(parents=True)
    git("init", "-q")
    git("commit", "-q", "--allow-empty", "-m", "base")
    for path in paths:
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / path).write_text("\n", encoding="utf-8")
    git("add", "-A")
    git("commit", "-q", "--allow-empty", "-m", "change")


def _run_step(script: str, repo: Path, env: Dict[str, str]) -> subprocess.CompletedProcess:
    base = {k: v for k, v in os.environ.items() if not k.startswith(("GIT_", "GITHUB_", "RUNNER_"))}
    return subprocess.run(["bash", "-e", "-c", script], cwd=repo, env={**base, **env}, capture_output=True,
                          text=True)


def _draft_install_cases(ok, run_dir: Path) -> None:
    """A self-test can start `./banchi` or import the app's packages with the runner's own `python3`, so
    the draft installs them for an edited one, and still installs nothing for any other change."""
    steps = [s for s in _job_steps(_DRAFT_WORKFLOW.read_text(encoding="utf-8"), "parts")
             if "pip install" in s["run"]]
    ok(len(steps) == 1, "control: the job `parts` has one step that installs the packages", str(steps))
    if len(steps) != 1:
        return
    step = steps[0]
    bin_dir = run_dir / "bin"
    bin_dir.mkdir()
    stub = bin_dir / "python3"
    stub.write_text('#!/bin/sh\ncase "$*" in *"pip install"*) echo "$*" >> "$PIP_LOG"; exit 0;; esac\n'
                    f'exec "{sys.executable}" "$@"\n', encoding="utf-8")
    stub.chmod(0o755)

    def installs(name, path):
        _change_repo(run_dir / name, [path])
        log = run_dir / f"{name}.pip"
        done = _run_step(step["run"], run_dir / name,
                         {"PIP_LOG": str(log), "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}"})
        return log.exists(), done

    for name, path, label, wanted in (
        ("py", "scripts/serve-selftest.py", "an edited Python self-test installs the packages", True),
        ("sh", "scripts/janitor-selftest.sh", "an edited shell self-test installs the packages", True),
        ("harness", "harness/tests/t7_x.py", "control: an edited harness module installs the packages", True),
        ("other", "scripts/serve.py", "control: a script that is no self-test installs nothing", False),
        ("docs", "docs/notes/x.md", "control: a change with no test file installs nothing", False),
    ):
        got, done = installs(name, path)
        ok(done.returncode == 0 and got is wanted, label,
           f"exit {done.returncode}, installed {got}: {done.stdout}{done.stderr}")
        if name == "docs":
            ok(bool(_SELFTEST_WORDS.search(done.stdout)), "the line for a skipped install names the self-tests",
               done.stdout)
    ok(bool(_SELFTEST_WORDS.search(step["name"])), "the install step's name names the self-tests", step["name"])


def _fake_action(run_dir: Path) -> None:
    """The stand-in action where a runner of `run_dir / "work" / "repo"` holds claude-settings."""
    action = run_dir / "work" / "_actions" / "swlshiv" / "claude-settings" / "stable" / "actions" / "touched-tests"
    action.mkdir(parents=True)
    (action / "touched_tests.py").write_text(_FAKE_ACTION, encoding="utf-8")


def _draft_split_cases(ok, run_dir: Path) -> None:
    """`touched` only picks and waits for no job, so its check exists from the start of the run. The
    shared merge tool reads the test runners by name (claude-settings `merge/merge_host.py`,
    `DRAFT_TEST_JOB`), and a draft with no edited test file still starts one, which runs no test."""
    text = _DRAFT_WORKFLOW.read_text(encoding="utf-8")
    touched, parts = _job_block(text, "touched"), _job_block(text, "parts")
    ok(not re.search(r"(?m)^    needs:", touched), "the job `touched` needs no job", touched)
    names = re.findall(r"(?m)^    name: (.*)$", parts)
    ok(len(names) == 1 and names[0].startswith("run (ubuntu"),
       "the name of the job `parts` starts with `run (ubuntu`", str(names))
    ok("\n      parts: ${{ steps.count.outputs.parts }}\n" in touched,
       "`touched` hands on the count from its step `count`", touched)
    ok("    if: ${{ github.event.pull_request.draft }}" in parts.splitlines(),
       "the job `parts` runs on every draft", parts)
    ok("        shard: ${{ fromJSON(needs.touched.outputs.parts) }}" in parts.splitlines(),
       "the job `parts` starts one runner per counted part", parts)

    steps = [s for s in _job_steps(text, "touched") if "picked_suites" in s["run"]]
    ok(len(steps) == 1, "control: the job `touched` has one step that counts the parts", str(steps))
    if len(steps) != 1:
        return
    _fake_action(run_dir)
    for name, label, paths, wanted in (
        ("zero", "with no edited test file the count starts one part", ["docs/notes/x.md"], "[1]"),
        ("one", "control: one edited test file counts one part", ["scripts/janitor-selftest.sh"], "[1]"),
        ("three", "control: a harness module and both kinds of self-test count three parts",
         ["harness/tests/t7_x.py", "scripts/serve-selftest.py", "scripts/janitor-selftest.sh"], "[1, 2, 3]"),
        ("five", "five edited test files count three parts at most",
         [f"harness/tests/t{n}_x.py" for n in range(5)], "[1, 2, 3]"),
    ):
        _change_repo(run_dir / name, paths)
        out = run_dir / f"{name}.out"
        done = _run_step(steps[0]["run"], run_dir / name, {
            "RUNNER_WORKSPACE": str(run_dir / "work" / "repo"), "GITHUB_OUTPUT": str(out),
            "PYTHONDONTWRITEBYTECODE": "1"})
        got = out.read_text(encoding="utf-8") if out.exists() else ""
        ok(done.returncode == 0 and got == f"parts={wanted}\n", label,
           f"exit {done.returncode}, output {got!r}: {done.stderr}")


def _draft_summary_cases(ok, run_dir: Path) -> None:
    """The summary says what a green draft run proves: it names the self-tests beside the unit files and
    harness modules, and each one the profile leaves out stands as not run, with why."""
    text = _DRAFT_WORKFLOW.read_text(encoding="utf-8")
    head = text.split("\nname:", 1)[0]
    ok(bool(_SELFTEST_WORDS.search(head)), "the head comment of the draft workflow names the self-tests", head)
    script = next((s["run"] for s in _job_steps(text, "summary") if s["run"]), "")
    _fake_action(run_dir)
    ok("\n          TOUCHED: ${{ needs.parts.result }}\n" in _job_block(text, "summary"),
       "the summary reads the result of the job `parts`", _job_block(text, "summary"))

    def summary(name, *paths, touched="success"):
        _change_repo(run_dir / name, paths)
        out = run_dir / f"{name}.md"
        done = _run_step(script, run_dir / name, {
            "RUNNER_WORKSPACE": str(run_dir / "work" / "repo"), "GITHUB_STEP_SUMMARY": str(out), "SHARDS": "[]",
            "PICK": "success", "TOUCHED": touched, "BROWSER": "skipped", "PYTHONDONTWRITEBYTECODE": "1"})
        said = out.read_text(encoding="utf-8") if out.exists() else ""
        ran, _, left = said.partition("### Changed test files this run did not run")
        return done, ran.split("### Browser specs")[0], left

    left_out = ("scripts/map-check-selftest.py", "scripts/githooks-selftest.sh")
    picked = ("scripts/serve-selftest.py", "scripts/janitor-selftest.sh")
    done, ran, left = summary("edited", *picked, *left_out)
    listed = all(f"`{p}`" in ran and f"`{p}`" not in left for p in picked)
    ok(done.returncode == 0 and listed, "control: a self-test that ran is named as run, not as not run",
       f"{ran}{left}{done.stderr}")
    bare = [p for p in left_out
            if not re.search(rf"(?m)^- `{re.escape(p)}`(?! \(deleted\)$)[^\w\n]*\w.*$", left)]
    ok(not bare and not any(f"`{p}`" in ran for p in left_out),
       "each self-test the profile leaves out is listed as not run, with why", f"no reason for {bare}: {left}")
    heading = ran.strip().splitlines()[0] if ran.strip() else ""
    ok(bool(_SELFTEST_WORDS.search(heading)), "the summary's heading for what ran names the self-tests", heading)
    done, ran, left = summary("none", "docs/notes/x.md")
    none = ran.strip().partition("\n")[2]
    ok(done.returncode == 0 and bool(_SELFTEST_WORDS.search(none)),
       "with nothing picked, the summary says that no self-test is proved", f"{ran}{done.stderr}")
    done, ran, _ = summary("skipped", *picked, touched="skipped")
    said = "did not run" in ran and "Ran and passed" not in ran and all(f"`{p}`" in ran for p in picked)
    ok(done.returncode == 0 and said, "picked files of a skipped job are said to have not run",
       f"{ran}{done.stderr}")

    cut = json.dumps([{"specs": "tests/pricing.spec.ts", "shard": f"{n}/3"} for n in (1, 2, 3)]
                     + [{"specs": "tests/brand.spec.ts tests/cursor.spec.ts", "shard": ""}])
    for name, label, result, wanted in (
        ("cut", "the summary lists a spec that ran in parts once", "success", "Ran and passed"),
        ("cut-red", "a red part makes the summary say that not all specs passed", "failure", "not all passed"),
    ):
        _change_repo(run_dir / name, ["docs/notes/x.md"])
        out = run_dir / f"{name}.md"
        done = _run_step(script, run_dir / name, {
            "RUNNER_WORKSPACE": str(run_dir / "work" / "repo"), "GITHUB_STEP_SUMMARY": str(out), "SHARDS": cut,
            "PICK": "success", "TOUCHED": "success", "BROWSER": result, "PYTHONDONTWRITEBYTECODE": "1"})
        said = out.read_text(encoding="utf-8") if out.exists() else ""
        block = said.partition("### Browser specs")[2].split("###")[0]
        once = all(block.count(f"`app/tests/{n}.spec.ts`") == 1 for n in ("pricing", "brand", "cursor"))
        ok(done.returncode == 0 and once and wanted in block, label,
           f"exit {done.returncode}: {block}{done.stderr[-300:]}")

    browser = _job_block(text, "browser")
    key = re.search(r"(?m)^        (\w+): \$\{\{ fromJSON\(needs\.touched\.outputs\.shards\) \}\}$", browser)
    passed = key is not None and all(
        f"\n      {field}: ${{{{ matrix.{key.group(1)}.{field} }}}}" in browser for field in ("specs", "shard"))
    ok(passed, "the job `browser` hands try.yml each runner's specs and its shard", browser)


def _draft_workflow_cases(ok) -> None:
    from .selftest_paths_commands_2 import _run_folder
    with _run_folder() as run_dir:
        for name, cases in (("install", _draft_install_cases), ("split", _draft_split_cases),
                            ("summary", _draft_summary_cases)):
            (run_dir / name).mkdir()
            cases(ok, run_dir / name)


def run(ok) -> None:
    _try_is_callable_cases(ok)
    _try_stays_off_the_lane_head_cases(ok)
    _try_shard_cases(ok)
    _live_hang_line_cases(ok)
    _proven_run_cases(ok)
    _audit_recipe_cases(ok)
    _draft_workflow_cases(ok)
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            entry_parser().parse_args(["--no-such-flag"])
        code: Optional[int] = None
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else None
    ok(code == EXIT_USAGE, f"an unknown flag exits {EXIT_USAGE}, never 2", f"exited {code}")
    ok(fleet_scripts({"unit": UNIT_COMMAND, "design-check": "playwright test"}) == ["design-check"],
       "the exact unit command is not a fleet, and a bare `playwright test` is", "")
    ok(fleet_scripts({"sneaky": UNIT_COMMAND + " && playwright test"}) == ["sneaky"],
       "a fleet chained after the unit command is still a fleet", "")
    inline = "matrix:\n  target: [a, b]\n    run: make ci-check-static\n"
    ok(workflow_shards(inline) == {"a", "b"} and bool(workflow_step_problems(inline)),
       "a bare inline `run: make ci-check-static` adds no shard and is a problem", "")
    commented = "matrix:\n  target: [a]\n    # run: make ci-check-static\n"
    ok(workflow_shards(commented) == {"a"} and not workflow_step_problems(commented),
       "a commented `run:` line is not a shard and no problem", "")
    block = ("jobs:\n  s:\n    steps:\n      - name: x\n        run: |\n"
             + "".join("          " + ln + "\n" for ln in _STATIC_STEP))
    ok(workflow_shards("matrix:\n  target: [a]\n" + block) == {"a", "ci-check-static"},
       "the exact counted-skip step, as a `run: |` block, is a shard", "")
    ok(workflow_shards("matrix:\n  target: [a]\n" + block.replace("make ci-check-static", "echo ci-check-static")) == {"a"},
       "a block with no make line is not a shard", "")
    ok(workflow_shards("matrix:\n  target: [a]\n" + block.replace("make ci-check-static", "# make ci-check-static")) == {"a"},
       "a commented make line inside a block is not a shard", "")
    ok(workflow_shards("matrix:\n  target: [a]\n" + block + "      - name: y\n        run: echo done\n          make ci-check-other\n") == {"a", "ci-check-static"},
       "text after the block's own indent is not read as the block", "")
    _shard_step_cases(ok)
    report = Report()
    check_audit_invocation(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(not by_label["audit invocation"], "every caller's flags are declared", str(by_label))

    # The reason this check asks argparse instead of reading a list out of it: argparse
    # accepts unambiguous abbreviations, so a caller passing `--stag` really does run and
    # is not a finding. Set membership against the declared options called it one.
    with tempfile.TemporaryDirectory() as tmp:
        caller = Path(tmp) / "caller.sh"
        caller.write_text("python3 scripts/docs-audit.py --stag\n", encoding="utf-8")
        saved, INVOKERS[:] = list(INVOKERS), [rel(caller)]
        try:
            report = Report()
            check_audit_invocation(report)
            rows = {row.check: row.findings for row in report.checks}
            ok(
                not rows["audit invocation"],
                "an abbreviation argparse accepts is not a finding",
                str(rows["audit invocation"]),
            )
            caller.write_text("python3 scripts/docs-audit.py --stagx\n", encoding="utf-8")
            report = Report()
            check_audit_invocation(report)
            rows = {row.check: row.findings for row in report.checks}
            ok(
                len(rows["audit invocation"]) == 1,
                "a flag argparse rejects is",
                str(rows["audit invocation"]),
            )
        finally:
            INVOKERS[:] = saved

    # A registry file that is absent must be a red row with a summary, never a crash.
    saved_registry = registry_scopes.CHECKS_REGISTRY
    registry_scopes.CHECKS_REGISTRY = Path(tempfile.gettempdir()) / "no-such-checks-registry.py"
    try:
        report = Report()
        check_check_registry(report)
        rows = [row for row in report.checks if row.check == "check registry"]
        ok(
            len(rows) == 1 and rows[0].severity == MECHANICAL and bool(rows[0].findings)
            and bool(rows[0].summary),
            "a missing checks registry is a red row with a summary, not a crash",
            str(rows),
        )
    except Exception as exc:  # the old code raised here
        ok(False, "a missing checks registry is a red row with a summary, not a crash", repr(exc))
    finally:
        registry_scopes.CHECKS_REGISTRY = saved_registry

    _run_once_cases(ok)
    _selftest_run_cases(ok)

    # A check that is defined and never dispatched prints nothing at all, so this row is the
    # only one whose failure mode is an ABSENT row. Every case below is a way for the
    # reconciliation to look like it ran: a reader that cannot see a loop, a check renamed
    # out of the prefix, an exemption nobody re-read.
    print("\nthe route-roster reader survives the shapes the specs actually take")
    # THE `[number]` CASE IS HERE BECAUSE IT SHIPPED BROKEN FOR ONE RUN. `Record<(typeof
    # RING)[number], string>` puts a bracket in the TYPE, and a reader that took the first
    # bracket after the marker read `[number]`, found no routes in it, and reported "you
    # pinned nothing" — a finding that is not what is wrong and that nobody could act on.
    # A reader that reports the wrong defect is worse than one that reports none, because
    # the first thing a person does with it is stop believing the row.
    shaped = (
        "/* ROUTE-ROSTER hotkey */\n"
        "const RING = [\n  '#/',\n  '#/runs',\n] as const\n"
        "/* ROUTE-ROSTER all */\n"
        "const VIEW: Record<(typeof RING)[number], string> = {\n"
        "  '#/': 'main.capture',\n  '#/codes': 'main.codes',\n}\n"
    )
    marks = list(ROSTER_MARK.finditer(shaped))
    ok(len(marks) == 2, "two markers in one file are both found", f"found {len(marks)}")
    read_back = []
    for mark in marks:
        assign = shaped.find("=", mark.end())
        opening = min(
            (found for found in (shaped.find(bracket, assign) for bracket in "[{") if found != -1),
            default=-1,
        )
        read_back.append(ROUTE_HASH.findall(_strip_ts_comments(_balanced(shaped, opening))))
    ok(read_back[0] == ["#/", "#/runs"], "an array roster reads in order", str(read_back[0]))
    ok(
        read_back[1] == ["#/", "#/codes"],
        "an object roster reads its KEYS, past a `[number]` in the type",
        str(read_back[1]),
    )

    # A route named in prose is not a route the file pins. Both specs discuss routes they
    # deliberately do not walk, and counting those would fire the "declare a roster" arm at
    # a file that is behaving.
    ok(
        ROUTE_HASH.findall(_strip_ts_comments("// the ring cannot reach '#/gallery'\nopen('/#/runs')"))
        == ["#/runs"],
        "a route named in a comment is not counted as pinned",
    )

    # The live table, read the way the check reads it. An extractor that silently returns
    # nothing would make every roster below it "missing everything" — loud, but wrong about
    # which side moved.
    live, live_findings = expected_rosters()
    ok(
        bool(live.get("all")) and live["all"][0] == "#/",
        "App.tsx's ROUTES table is readable and starts at the capture screen",
        f"{live.get('all')} / {[f.message for f in live_findings]}",
    )
    ok(
        set(live.get("hotkey", [])) <= set(live.get("all", [])) and live.get("hotkey") != live.get("all"),
        "the hotkey ring is a proper subset of the registered routes",
        f"ring {live.get('hotkey')} of {live.get('all')}",
    )

    print("\nevery check defined is reconciled against the ones audit() calls")
    with tempfile.TemporaryDirectory() as tmp:
        fixture = Path(tmp) / "fixture.py"

        def dispatch(source: str, exempt: Optional[Dict[str, str]] = None) -> List[Finding]:
            fixture.write_text(source, encoding="utf-8")
            saved_exempt = dict(UNDISPATCHED)
            UNDISPATCHED.clear()
            UNDISPATCHED.update(exempt or {})
            try:
                report = Report()
                check_dispatch(report, fixture)
                return {row.check: row.findings for row in report.checks}["check dispatch"]
            finally:
                UNDISPATCHED.clear()
                UNDISPATCHED.update(saved_exempt)

        emit = "def {0}(report):\n    report.add('{0}', 'mechanical', [])\n\n"
        wired = (
            emit.format("check_one")
            + emit.format("check_two")
            + "def audit():\n    report = Report()\n    check_one(report)\n    check_two(report)\n"
        )
        ok(not dispatch(wired), "two checks defined, both called, is clean", str(dispatch(wired)))

        forgotten = wired.replace("    check_two(report)\n", "")
        found = dispatch(forgotten)
        ok(
            len(found) == 1 and "check_two" in found[0].message,
            "the one whose call was forgotten is named, and only it",
            str(found),
        )
        ok(
            not dispatch(forgotten, {"check_two": "deliberately not run"}),
            "an UNDISPATCHED entry accounts for it — the loud escape route",
            str(dispatch(forgotten, {"check_two": "deliberately not run"})),
        )
        found = dispatch(wired, {"check_two": "stale reason"})
        ok(
            len(found) == 1 and "check_two" in found[0].message,
            "and the entry is reported the moment audit() calls it after all",
            str(found),
        )
        found = dispatch(wired, {"check_ghost": "renamed away"})
        ok(
            len(found) == 1 and "check_ghost" in found[0].message,
            "an entry naming nothing defined here is dangling, so the list cannot only grow",
            str(found),
        )

        # Dispatch through a loop: the exact restructuring whose halfway version defeated the
        # retired statement-reading registry. A name is a name wherever it appears.
        looped = (
            emit.format("check_one")
            + emit.format("check_two")
            + "def audit():\n    report = Report()\n"
            + "    for run in (check_one, check_two):\n        run(report)\n"
        )
        ok(not dispatch(looped), "dispatch through a loop is dispatch", str(dispatch(looped)))

        # The shape `rows.py` really has: a `ROWS` table of entries, no `audit()` naming a check.
        tabled = (
            emit.format("check_one")
            + emit.format("check_two")
            + "ROWS = (\n    Row('one', 1, check_one),\n    Row('two', 1, check_two),\n)\n"
        )
        ok(not dispatch(tabled), "a check named in the ROWS table is dispatched", str(dispatch(tabled)))
        found = dispatch(tabled.replace("    Row('two', 1, check_two),\n", ""))
        ok(
            len(found) == 1 and "check_two" in found[0].message,
            "the check whose ROWS entry was forgotten is named, and only it",
            str(found),
        )

        # The rename hole, closed by reading both signals. `audit_two` emits a row and no
        # longer looks like a check by name — which is what a diff that reads as tidying does.
        renamed = (
            emit.format("check_one")
            + emit.format("audit_two")
            + "def audit():\n    report = Report()\n    check_one(report)\n"
        )
        found = dispatch(renamed)
        ok(
            len(found) == 1 and "audit_two" in found[0].message,
            "a check renamed out of the prefix still emits a row, and is still found",
            str(found),
        )

        moved = (
            emit.format("check_one")
            + "CHECKS = (check_one,)\n\n"
            + "def audit():\n    report = Report()\n    for run in CHECKS:\n        run(report)\n"
        )
        found = dispatch(moved)
        ok(
            len(found) == 1 and "none of the checks" in found[0].message,
            "dispatch moved out of audit() is one finding about the reader, not one per check",
            str(found),
        )
        found = dispatch(emit.format("check_one"))
        ok(
            len(found) == 1 and "no `audit()`" in found[0].message,
            "a file with no audit() at all says so, rather than reporting every check unrun",
            str(found),
        )
        found = dispatch("def audit(:\n")
        ok(
            len(found) == 1 and "cannot be parsed" in found[0].message,
            "and a source that will not parse is a finding, not an empty roster",
            str(found),
        )

    # `route census` is CUT (test-audit plan Q2, 2026-09-28): it reconciled a hand-typed
    # route/screen count against ROUTES, and the count it watched is now deleted from
    # prose rather than kept in step. Its helpers (`_bridge_literals`, `_census_pattern`,
    # `_route_personas`, `_census_text`) go with it.

    # THE REQUIRED CHECK'S WIRING (the `all jobs passed` row). The reader is
    # `registry_scopes.all_jobs_passed_findings`, a pure function over checks.yml's text, the other
    # workflows and the stamp. It is fetched by name, so a reader not yet built fails each case with
    # a plain label rather than a crash. The fixture is ONE valid checks.yml; each red case is ONE
    # mutation of it, and asserts the finding its mutation must raise, because "any finding" passes
    # vacuously when the fixture itself is broken.
    print("\nthe required check's wiring is read both ways, and each defect is a finding")
    NOT_BUILT = "not built: registry_scopes has no such reader yet (a builder adds it)"
    wiring_fn = getattr(registry_scopes, "all_jobs_passed_findings", None)
    jobs_fn = getattr(registry_scopes, "_jobs_block", None)
    names_fn = getattr(registry_scopes, "_job_names", None)
    value_fn = getattr(registry_scopes, "_yaml_value", None)
    blank_fn = getattr(registry_scopes, "_blank_block_scalars", None)
    check_fn = getattr(registry_scopes, "check_all_jobs_passed", None)
    PIN = "stable"  # the one ref every claude-settings call takes (CLAUDE_SETTINGS_REF)
    OTHER = "2" * 40
    DEMO = ".github/workflows/demo.yml"
    CHECK_PATH = rel(registry_scopes.CHECK_WORKFLOW)
    # The pin of EXCLUDED: the jobs the rollup does not need. The pass recorder is needed, so it is
    # not on this list (D136).
    WANTED = {
        "nightly-alarm": "a reporter: it skips unless a nightly run failed, and a skip is its normal answer",
        "ci-done": "the last job: it reads every other job's result and comments on a red pull request run; it needs the rollup, so the rollup cannot need it",
        "queue-deferred": "the marker: it runs only on a head that leaves the full run to the merge queue, and a skip is its normal answer",
    }
    # The jobs the rollup needs, and the needed jobs that carry the `pr_full` clause.
    NEEDED = [
        "scope", "ci-check", "ci-static", "revert-guard", "records", "checks", "zizmor", "mutation-report",
        "already-passed", "browser-scope", "design-check", "design-check-passed",
    ]
    DEFERRED = ["ci-check", "mutation-report", "already-passed", "browser-scope", "design-check", "design-check-passed"]

    def needs_line(drop=(), add=()):
        return "needs: [" + ", ".join([n for n in NEEDED if n not in drop] + list(add)) + "]"

    def skips_line(drop=(), add=()):
        names = [n for n in DEFERRED if n not in drop] + list(add)
        return "scope-skips: '{" + ",".join(f'"{n}":["pr_full"]' for n in names) + "}'"
    GREEN_STAMP = '{"merge": {"requiredChecks": "protection"}}'

    def fill(text: str) -> str:
        for mark, value in (("@PIN@", PIN), ("@OTHER@", OTHER), ("@LINT@", _LINT), ("@HEAVY@", _HEAVY),
                            ("@RECORDER@", _RECORDER), ("@MARKER@", _MARKER), ("@ROLLUP@", _ROLLUP), ("@DRAFT@", _DRAFT),
                            ("@NEEDS@", needs_line()), ("@SKIPS@", skips_line()), ("@HANG@", _HANG)):
            text = text.replace(mark, value)
        return text

    FIXTURE = fill("""name: check
on:
  push:
    branches: [main]
  pull_request:
  merge_group:
  workflow_dispatch:
permissions:
  contents: read
defaults:
  run:
    shell: @HANG@
jobs:
  # A comment with a lone quote, don't read it as a key or as a job.
  scope:
    runs-on: ubuntu-latest
    outputs:
      pr_full: ${{ steps.stage.outputs.pr_full }}
    steps:
      - uses: swlshiv/claude-settings/actions/queue-scope@@PIN@
        id: stage
  ci-check:
    needs: [scope]
    if: @HEAVY@ # the shards, don't skip them
    runs-on: ubuntu-latest
    steps:
      - run: make ci-check
        if: ${{ github.event_name == 'push' }}
  ci-static:
    needs: [scope]
    if: @LINT@
    runs-on: ubuntu-latest
    steps:
      - name: a script whose body reads like keys
        run: |
          echo "a # inside a string is not a comment"
          uses: swlshiv/claude-settings/actions/stamp@@OTHER@
          needs: ${{ toJSON(needs) }}
  revert-guard:
    needs: [scope]
    if: @LINT@
    runs-on: ubuntu-latest
    steps:
      - run: echo guard
  records:
    needs: [scope]
    if: @LINT@
    runs-on: ubuntu-latest
    steps:
      # - uses: swlshiv/claude-settings/actions/stamp@@OTHER@
      - uses: swlshiv/claude-settings/actions/code-check@@PIN@
  checks:
    needs: [scope]
    if: @LINT@
    runs-on: ubuntu-latest
    steps:
      - run: make unit
  zizmor:
    needs: [scope]
    if: @LINT@
    runs-on: ubuntu-latest
    steps:
      - run: echo zizmor
  mutation-report:
    needs: [scope]
    if: @HEAVY@
    runs-on: ubuntu-latest
    steps:
      - run: echo mutants
  already-passed:
    needs: [scope]
    if: @HEAVY@
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
  browser-scope:
    needs: [scope]
    if: @HEAVY@
    runs-on: ubuntu-latest
    steps:
      - run: echo classify
  design-check:
    needs: [scope, already-passed, browser-scope]
    if: @HEAVY@
    runs-on: ubuntu-latest
    steps:
      - run: make design-check
  design-check-passed:
    needs: [scope, design-check]
    if: @RECORDER@
    runs-on: ubuntu-latest
    steps:
      - run: echo recorded
  queue-deferred:
    needs: [scope]
    if: @MARKER@
    runs-on: ubuntu-latest
    steps:
      - run: echo deferred
  nightly-alarm:
    needs: [ci-check]
    if: ${{ always() && github.event_name == 'schedule' }}
    runs-on: ubuntu-latest
    steps:
      - run: echo alarm
  all-jobs-passed:
    @NEEDS@
    if: @ROLLUP@
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          persist-credentials: false
      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@
        with:
          needs: ${{ toJSON(needs) }}
          workflow: .github/workflows/checks.yml
          @SKIPS@
  ci-done:
    needs: [scope, queue-deferred, all-jobs-passed]
    if: ${{ !cancelled() && github.event_name == 'pull_request' && (!github.event.pull_request.draft || needs.scope.outputs.draft_unqueued == 'false') }}
    runs-on: ubuntu-latest
    steps:
      - run: echo recorded
""")
    # Each job with a `run:` step downloads claude-settings, or nothing puts `bin/hang-shell` there.
    download = fill("      - uses: swlshiv/claude-settings/actions/ci-alarm@@PIN@\n        if: false\n")
    for first in ("      - run:", "      - name: a script"):
        FIXTURE = FIXTURE.replace("    steps:\n" + first, "    steps:\n" + download + first)
    DEMO_TEXT = fill("""jobs:
  playwright:
    runs-on: ubuntu-latest
    steps:
      - uses: swlshiv/claude-settings/actions/playwright-setup@@PIN@
""")

    def findings_for(check_text, stamp=GREEN_STAMP, excluded=WANTED):
        if wiring_fn is None:
            return None
        return wiring_fn({CHECK_PATH: check_text, DEMO: DEMO_TEXT}, stamp, excluded)

    def module_findings(check_text):
        """The rollup read with the module's OWN EXCLUDED, not the test's pin (WANTED above)."""
        if wiring_fn is None:
            return None
        return wiring_fn({CHECK_PATH: check_text, DEMO: DEMO_TEXT}, GREEN_STAMP)

    def red(label, old, new, needle, read=findings_for, also=(), alone=False):
        """One mutation of the fixture, `also` holding the edits that go with it. One finding must
        hold `needle`, or each of its strings, and every edit must apply. With `alone`, that
        finding is the only one."""
        mutated, applied = FIXTURE, True
        for before, after in ((old, new),) + tuple(also):
            changed = mutated.replace(fill(before), fill(after), 1)
            applied = applied and changed != mutated
            mutated = changed
        got = read(mutated)
        needles = (needle,) if isinstance(needle, str) else needle
        ok(
            applied and got is not None and (len(got) == 1 or not alone)
            and any(all(n in message for n in needles) for _, message in got),
            label,
            NOT_BUILT if got is None else f"mutation applied: {applied}; findings: {got}",
        )

    got = findings_for(FIXTURE)
    ok(got is not None and got == [], "the valid fixture reads clean", NOT_BUILT if got is None else str(got))

    expected_jobs = NEEDED + ["queue-deferred", "nightly-alarm", "all-jobs-passed", "ci-done"]
    names = names_fn(jobs_fn(FIXTURE)) if names_fn and jobs_fn else None
    ok(
        names == expected_jobs,
        "only the jobs block names jobs: `on:` triggers such as push and schedule are not jobs",
        NOT_BUILT if names is None else str(names),
    )
    ok(
        registry_scopes.__dict__.get("EXCLUDED") is not None
        and set(registry_scopes.EXCLUDED) == set(WANTED)
        and all(str(reason).strip() for reason in registry_scopes.EXCLUDED.values()),
        "EXCLUDED names exactly nightly-alarm, ci-done and queue-deferred, each with a reason",
        NOT_BUILT if not hasattr(registry_scopes, "EXCLUDED") else str(sorted(registry_scopes.EXCLUDED)),
    )

    # Scanner cases: a comment opener inside a string, a multi-line block scalar, a lone quote in text.
    ok(
        value_fn is not None and value_fn('"a # b" # note') == "a # b",
        "a comment opener inside a quoted value is text, and the comment after it is cut",
        NOT_BUILT if value_fn is None else repr(value_fn('"a # b" # note')),
    )
    ok(
        value_fn is not None and value_fn("${{ x }} # don't stop") == "${{ x }}",
        "a lone quote in a trailing comment does not change the value",
        NOT_BUILT if value_fn is None else repr(value_fn("${{ x }} # don't stop")),
    )
    ok(
        value_fn is not None and value_fn("${{ a#b }}") == "${{ a#b }}",
        "a # with no space before it is text, not a comment",
        NOT_BUILT if value_fn is None else repr(value_fn("${{ a#b }}")),
    )
    blanked = blank_fn(FIXTURE) if blank_fn else None
    ok(
        blanked is not None and not any(line.strip().startswith("uses: swlshiv/") for line in blanked),
        "a run block's body that reads like a uses key is blanked, so it is not a pin",
        NOT_BUILT if blanked is None else "a script line was read as a key",
    )
    ok(
        blanked is not None and len(blanked) == len(FIXTURE.split("\n")),
        "blanking a block scalar keeps every line number",
        NOT_BUILT if blanked is None else f"{len(blanked)} lines for {len(FIXTURE.split(chr(10)))}",
    )

    if wiring_fn is not None:
        mutated_no_rollup = FIXTURE.split("  all-jobs-passed:")[0]
        got = findings_for(mutated_no_rollup)
        ok(
            got is not None and any("has no `all-jobs-passed` job" in m for _, m in got),
            "a checks.yml with no rollup job is a finding that names the missing job",
            NOT_BUILT if got is None else str(got),
        )
    else:
        ok(False, "a checks.yml with no rollup job is a finding that names the missing job", NOT_BUILT)

    red(
        "a pin that differs from the rollup's pin is a finding that names the action",
        "actions/code-check@@PIN@",
        "actions/code-check@@OTHER@",
        "uses `code-check`",
    )
    red(
        "a needed job with a job-level skip is a finding that names the job",
        "  already-passed:\n    needs: [scope]\n    if: @HEAVY@",
        "  already-passed:\n    needs: [scope]\n    if: ${{ github.event_name == 'push' }}",
        "`already-passed` has the job-level `if:",
    )
    red(
        "a needed job missing from needs is a finding that names the job",
        "@NEEDS@",
        needs_line(drop=("records",)),
        "does not need `records`",
    )
    red(
        "design-check, now needed, missing from needs is a finding that names it",
        "@NEEDS@",
        needs_line(drop=("design-check",)),
        "does not need `design-check`",
    )
    red(
        "an excluded job named in needs is a finding (ci-done would be a cycle)",
        "@NEEDS@",
        needs_line(add=("ci-done",)),
        "needs `ci-done`, which is excluded",
    )
    # THE RECORDER IS A NEEDED JOB (D136). Off the rollup's needs and not in EXCLUDED, a recorder
    # that skips would fail nothing, so the rollup must name it. The rollup is read with the
    # module's own EXCLUDED, the one this check pins.
    red(
        "a recorder off the rollup's needs, and not in EXCLUDED, is a finding that names it",
        "@NEEDS@",
        needs_line(drop=("design-check-passed",)),
        "does not need `design-check-passed`",
        read=module_findings,
    )
    # THE GOOD SHAPE, READ WITH THE MODULE'S OWN EXCLUDED: the recorder is needed, has the `pr_full`
    # clause as its only job-level `if:`, and is not excused by EXCLUDED.
    got = module_findings(FIXTURE)
    ok(
        got == [],
        "the good shape reads clean against the module's own EXCLUDED, with the recorder needed",
        NOT_BUILT if got is None else str(got),
    )
    # A CONTROL: a needed job whose job-level `if:` reads the record answers is a finding, so a
    # recorder that keeps its long `if:` while needed cannot slip through.
    red(
        "control: a needed recorder whose job-level if reads the record answers is a finding",
        "  design-check-passed:\n    needs: [scope, design-check]\n    if: @RECORDER@",
        "  design-check-passed:\n    needs: [scope, design-check]\n    if: ${{ needs.scope.outputs.pr_full != 'false' && github.event_name != 'push' }}",
        "`design-check-passed` has the job-level `if:",
    )
    got = findings_for(FIXTURE, excluded={k: v for k, v in WANTED.items() if k != "ci-done"})
    ok(
        got is not None and any("does not need `ci-done`" in m for _, m in got),
        "ci-done left out of the exclusion and absent from needs is a finding that names it",
        NOT_BUILT if got is None else str(got),
    )
    red(
        "design-check's job-level if that reads needs outputs is a finding",
        "  design-check:\n    needs: [scope, already-passed, browser-scope]\n    if: @HEAVY@",
        "  design-check:\n    needs: [scope, already-passed, browser-scope]\n    if: ${{ !cancelled() && needs.already-passed.outputs.skip != 'true' }}",
        "`design-check` has the job-level `if:",
    )
    red(
        "a rollup not under always() is a finding",
        "if: @ROLLUP@",
        "if: " + _ROLLUP.replace("always() && ", ""),
        "`all-jobs-passed` has the job-level `if:",
    )
    # WHICH FORM EACH JOB TAKES. The shared wiring rule passes each shape below, so this row is the
    # only reader of them. Each finding names the job and the `if:` that job must carry.
    red(
        "the heavy form on the lint job `ci-static`, named in scope-skips, is a finding that names the lint form",
        "  ci-static:\n    needs: [scope]\n    if: @LINT@",
        "  ci-static:\n    needs: [scope]\n    if: @HEAVY@",
        ("`ci-static`", _LINT),
        also=(("@SKIPS@", skips_line(add=("ci-static",))),),
    )
    red(
        "the lint form on the heavy job `ci-check`, dropped from scope-skips, is a finding that names the heavy form",
        "  ci-check:\n    needs: [scope]\n    if: @HEAVY@",
        "  ci-check:\n    needs: [scope]\n    if: @LINT@",
        ("`ci-check`", _HEAVY),
        also=(("@SKIPS@", skips_line(drop=("ci-check",))),),
    )
    red(
        "a lint job with no job-level if is a finding that names the lint form",
        "  records:\n    needs: [scope]\n    if: @LINT@\n",
        "  records:\n    needs: [scope]\n",
        ("`records`", _LINT),
    )
    red(
        "the draft guard left on a lint job is a finding that names the lint form",
        "  revert-guard:\n    needs: [scope]\n    if: @LINT@",
        "  revert-guard:\n    needs: [scope]\n    if: @DRAFT@",
        ("`revert-guard`", _LINT),
    )
    red(
        "`always()` in place of `!cancelled()` on `design-check` is a finding that names the heavy form",
        "  design-check:\n    needs: [scope, already-passed, browser-scope]\n    if: @HEAVY@",
        "  design-check:\n    needs: [scope, already-passed, browser-scope]\n    if: ${{ always() && needs.scope.outputs.pr_full != 'false' }}",
        ("`design-check`", _HEAVY),
    )
    red(
        "`false &&` on the `queue-deferred` marker is one finding that names the job and its whole form",
        "  queue-deferred:\n    needs: [scope]\n    if: @MARKER@",
        "  queue-deferred:\n    needs: [scope]\n    if: " + _MARKER.replace("${{ ", "${{ false && "),
        ("`queue-deferred`", _MARKER),
        alone=True,
    )
    red(
        "a job-level if on `scope` is a finding that names it: every stage answer comes from that job",
        "  scope:\n    runs-on: ubuntu-latest",
        "  scope:\n    if: @DRAFT@\n    runs-on: ubuntu-latest",
        ("`scope`", "`if:"),
    )
    red(
        "a rollup that skips a by-hand run is a finding that names the whole required `if:`",
        "@ROLLUP@",
        "${{ always() && (github.event_name == 'merge_group' || (github.event_name == 'pull_request' && "
        "(!github.event.pull_request.draft || needs.scope.outputs.draft_unqueued == 'false'))) }}",
        ("`all-jobs-passed`", _ROLLUP),
    )
    red(
        "a rollup whose with block passes no needs is a finding",
        "          needs: ${{ toJSON(needs) }}\n          workflow:",
        "          other: ${{ toJSON(needs) }}\n          workflow:",
        "passes no `needs:`",
    )
    red(
        "a rollup whose with block passes no workflow is a finding: the shared wiring rule would not run",
        "          workflow: .github/workflows/checks.yml\n",
        "",
        ("`all-jobs-passed`", "workflow: .github/workflows/checks.yml"),
    )
    red(
        "a uses line inside a run body is not the rollup step (the body is blanked)",
        "      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n        with:\n          needs: ${{ toJSON(needs) }}",
        "      - run: |\n          uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n          needs: ${{ toJSON(needs) }}",
        "does not run `swlshiv/claude-settings/actions/all-jobs-passed`",
    )
    # THE REF IS EXACTLY `stable`. A rollup at a tag, at `main` or at a 40-hex sha is a finding that
    # names `stable`, and so is any other call at a ref that is not `stable`.
    for ref in ("v1", "main", OTHER):
        red(
            f"a rollup at `{ref}`, not `stable`, is a finding that names `stable`",
            "all-jobs-passed@@PIN@",
            f"all-jobs-passed@{ref}",
            "must be exactly `stable`",
        )
    red(
        "a call to another action at `main`, not `stable`, is a finding that names the action",
        "actions/code-check@@PIN@",
        "actions/code-check@main",
        "uses `code-check`",
    )
    red(
        "control: code-check at `main` beside code-check at `stable` in one job is a finding that names the action",
        "      - uses: swlshiv/claude-settings/actions/code-check@@PIN@",
        "      - uses: swlshiv/claude-settings/actions/code-check@@PIN@\n      - uses: swlshiv/claude-settings/actions/code-check@main",
        "uses `code-check`",
    )
    # THE SPELLINGS THE READER MISSES. A flow-style step, a job-level reusable call and a second rollup
    # step beside the stable one (the reader reads only the first rollup step) each reach the rollup
    # unflagged. Each finding names its file and says the ref must be exactly `stable`.
    def finding_on(label, files, path, *needles, applied=True):
        """`files` raises a finding on `path` whose message holds every needle. `applied` says the
        mutation reached the fixture, so a finding is never read off a fixture that did not change."""
        got = wiring_fn(files, GREEN_STAMP, WANTED) if wiring_fn else None
        ok(
            applied and got is not None and any(where == path and all(n in message for n in needles) for where, message in got),
            label,
            NOT_BUILT if got is None else f"mutation applied: {applied}; findings: {got}",
        )

    STABLE = "must be exactly `stable`"
    flow_step = FIXTURE.replace(
        fill("      - uses: swlshiv/claude-settings/actions/code-check@@PIN@"),
        fill("      - uses: swlshiv/claude-settings/actions/code-check@@PIN@\n"
             "      - { uses: swlshiv/claude-settings/actions/stamp@main }"),
        1,
    )
    finding_on(
        "a flow-style step that calls claude-settings at `main` is a finding on checks.yml that says `stable`",
        {CHECK_PATH: flow_step, DEMO: DEMO_TEXT}, CHECK_PATH, STABLE,
        applied=flow_step != FIXTURE,
    )
    REUSE = ".github/workflows/reuse.yml"
    reuse_call = (
        "name: reuse\n"
        "on:\n"
        "  workflow_dispatch:\n"
        "jobs:\n"
        "  call:\n"
        "    uses: swlshiv/claude-settings/.github/workflows/ci.yml@main\n"
    )
    finding_on(
        "a job-level reusable call to claude-settings at `main` is a finding on its own file that says `stable`",
        {CHECK_PATH: FIXTURE, DEMO: DEMO_TEXT, REUSE: reuse_call}, REUSE, STABLE,
    )
    extra_rollup = FIXTURE.replace(
        fill("      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n"
             "        with:\n          needs: ${{ toJSON(needs) }}"),
        fill("      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n"
             "        with:\n          needs: ${{ toJSON(needs) }}\n"
             "      - uses: swlshiv/claude-settings/actions/all-jobs-passed@main\n"
             "        with:\n          needs: ${{ toJSON(needs) }}"),
        1,
    )
    finding_on(
        "a second rollup step at `main`, beside the one at `stable`, is a finding that names the rollup and `main`",
        {CHECK_PATH: extra_rollup, DEMO: DEMO_TEXT}, CHECK_PATH, "`all-jobs-passed`", "`main`",
        applied=extra_rollup != FIXTURE,
    )
    red(
        "a needed job whose job-level if is a multi-line block is a finding",
        "  records:\n    needs: [scope]\n    if: @LINT@",
        "  records:\n    needs: [scope]\n    if: >-\n      @LINT@",
        "`records` has the job-level `if:",
    )
    # CONTINUE-ON-ERROR HIDES A FAILURE FROM THE ROLLUP. A failed step or job that cannot fail its
    # job reads green to the action, so it is a finding on a needed job, on one of its steps and on
    # the rollup itself. `continue-on-error: false` is the default and is not one.
    red(
        "continue-on-error on a needed job is a finding that names it",
        "  ci-static:\n    needs: [scope]\n    if: @LINT@",
        "  ci-static:\n    needs: [scope]\n    if: @LINT@\n    continue-on-error: true",
        "continue-on-error",
    )
    red(
        "continue-on-error on a step of a needed job is a finding that names it",
        "      - run: make design-check",
        "      - run: make design-check\n        continue-on-error: true",
        "continue-on-error",
    )
    red(
        "continue-on-error on the all-jobs-passed job is a finding that names it",
        "    if: @ROLLUP@\n    runs-on: ubuntu-latest\n    steps:",
        "    if: @ROLLUP@\n    runs-on: ubuntu-latest\n    continue-on-error: true\n    steps:",
        "continue-on-error",
    )
    red(
        "continue-on-error on the all-jobs-passed step is a finding that names it",
        "      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n        with:",
        "      - uses: swlshiv/claude-settings/actions/all-jobs-passed@@PIN@\n        continue-on-error: true\n        with:",
        "continue-on-error",
    )
    got = findings_for(FIXTURE.replace(
        fill("  ci-static:\n    needs: [scope]\n    if: @LINT@"),
        fill("  ci-static:\n    needs: [scope]\n    if: @LINT@\n    continue-on-error: false"),
        1,
    ))
    ok(
        got is not None and got == [],
        "continue-on-error: false on a needed job is not a finding",
        NOT_BUILT if got is None else str(got),
    )
    # THE SPELLINGS THE LINE READER DID NOT SEE. A flow-style step (`- { ... }`) puts its keys after
    # the `- {`, so a reader that matches only a line that starts with the key misses them. The
    # expression and quoted forms are plain values, and each must still be a finding.
    red(
        "continue-on-error: true inside a single-line flow step on a needed job is a finding",
        "      - run: make design-check",
        "      - { name: x, continue-on-error: true, run: make design-check }",
        "continue-on-error",
    )
    red(
        "continue-on-error first in a single-line flow step on a needed job is a finding",
        "      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4",
        "      - { continue-on-error: true, uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 }",
        "continue-on-error",
    )
    red(
        "continue-on-error as an expression on a needed job is a finding",
        "  ci-static:\n    needs: [scope]\n    if: @LINT@",
        "  ci-static:\n    needs: [scope]\n    if: @LINT@\n    continue-on-error: ${{ matrix.x }}",
        "continue-on-error",
    )
    red(
        "continue-on-error quoted as 'true' on a needed job is a finding",
        "  records:\n    needs: [scope]\n    if: @LINT@",
        "  records:\n    needs: [scope]\n    if: @LINT@\n    continue-on-error: 'true'",
        "continue-on-error",
    )
    got = findings_for(FIXTURE.replace(
        "      - run: make design-check",
        "      - { name: x, run: make design-check, continue-on-error: false }",
        1,
    ))
    ok(
        got is not None and got == [],
        "continue-on-error: false inside a flow step on a needed job is not a finding",
        NOT_BUILT if got is None else str(got),
    )
    # THE ONE ALLOWANCE. The two upload steps of `design-check` only keep measurements, so a failed
    # upload must not turn a green shard red. A step is allowed by what it is: in `design-check`, a
    # `uses:` of `actions/upload-artifact` at a full commit id, under one of the two exact names.
    UPLOAD = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9"
    TIMES, TRACES = "Keep the shard's timings", "Keep the failing cases' traces"
    RUN = "      - run: make design-check"

    def upload(name, uses=UPLOAD):
        return f"      - name: {name}\n        uses: {uses}\n        continue-on-error: true"

    kept = (f"{RUN}\n      - name: {TIMES}\n        continue-on-error: true\n        uses: {UPLOAD} # v7\n"
            f"        with:\n          path: t\n"
            f"      - name: {TRACES}\n        uses: {UPLOAD}\n        with:\n          path: r\n"
            f"        continue-on-error: true")
    mutated = FIXTURE.replace(RUN, kept, 1)
    got = findings_for(mutated)
    ok(
        mutated != FIXTURE and got is not None and got == [],
        "continue-on-error on the two named upload steps of design-check is not a finding",
        NOT_BUILT if got is None else f"mutation applied: {mutated != FIXTURE}; findings: {got}",
    )
    for label, step in (
        ("a `run:` step", f"      - name: {TIMES}\n        run: make timings\n        continue-on-error: true"),
        ("a third upload step", upload("Keep the screenshots")),
        ("an upload pinned to a tag", upload(TIMES, "actions/upload-artifact@v7")),
        ("another action", upload(TRACES, "actions/cache@cf430e030ddbb5b0abf93d22962f4752f3646cd9")),
    ):
        red(f"continue-on-error on {label} in design-check is a finding", RUN, f"{RUN}\n{step}", "continue-on-error")
    red(
        "a continue-on-error step after an allowed upload step in design-check is still a finding",
        RUN, f"{RUN}\n{upload(TIMES)}\n{upload('Keep the screenshots')}", "continue-on-error",
    )
    red(
        "continue-on-error on a named upload step outside design-check is a finding",
        "      - run: echo mutants", f"      - run: echo mutants\n{upload(TIMES)}", "`mutation-report`",
    )
    red(
        "continue-on-error on the design-check job is a finding",
        "  design-check:\n", "  design-check:\n    continue-on-error: true\n", "continue-on-error",
    )
    got = findings_for(FIXTURE, excluded={**WANTED, "ghost-job": "renamed away"})
    ok(
        got is not None and any("`ghost-job`" in m for _, m in got),
        "an EXCLUDED name that is not a job is a stale finding",
        NOT_BUILT if got is None else str(got),
    )
    got = findings_for(FIXTURE, stamp='{"merge": {"requiredChecks": ["ci-check"]}}')
    ok(
        got is not None and any("requiredChecks" in m for _, m in got),
        "a stamp that names some other required check is a finding",
        NOT_BUILT if got is None else str(got),
    )
    got = findings_for(FIXTURE, stamp='{"merge": {"requiredChecks": ["all-jobs-passed"]}}')
    ok(got is not None and got == [], "a stamp that names exactly all-jobs-passed reads clean", NOT_BUILT if got is None else str(got))
    got = findings_for(FIXTURE, stamp=None)
    ok(
        got is not None and any("required check is unknown" in m for _, m in got),
        "a missing stamp is a finding, never a pass",
        NOT_BUILT if got is None else str(got),
    )
    got = wiring_fn({DEMO: DEMO_TEXT}, GREEN_STAMP, WANTED) if wiring_fn else None
    ok(
        got is not None and any("does not exist or cannot be read" in m for _, m in got),
        "a missing checks.yml is a finding, never a pass",
        NOT_BUILT if got is None else str(got),
    )

    # The live row, read the way `make docs-audit` reads it. Its findings are NOT asserted: they
    # change as the builder lands the rollup. Only that it reads, and that a missing file is a finding.
    if check_fn is None:
        ok(False, "the row's check function exists in registry_scopes.py", NOT_BUILT)
    else:
        report = Report()
        check_fn(report)
        rows = [row for row in report.checks if row.check == "all jobs passed"]
        ok(
            len(rows) == 1 and rows[0].severity == MECHANICAL and bool(rows[0].summary),
            "the row is one mechanical row with a summary",
            str([row.check for row in report.checks]),
        )
        saved_check = registry_scopes.CHECK_WORKFLOW
        registry_scopes.CHECK_WORKFLOW = ROOT / ".github" / "workflows" / "no-such-check.yml"
        try:
            report = Report()
            check_fn(report)
            rows = [row for row in report.checks if row.check == "all jobs passed"]
            ok(
                len(rows) == 1 and any("does not exist or cannot be read" in f.message for f in rows[0].findings),
                "a missing checks.yml makes the live row red, never a crash or a pass",
                str([f.message for f in rows[0].findings]) if rows else "no row",
            )
        finally:
            registry_scopes.CHECK_WORKFLOW = saved_check

    # THE LIVE ROW READS EVERY WORKFLOW GITHUB RUNS, `.yaml` as well as `.yml`. The row globs `*.yml`
    # only, so a call in `x.yaml` is never read. The scope is asserted before the finding: the row must
    # scan both files of the fixture, then name `x.yaml` for calling claude-settings at `main`. The
    # control is the same file at `stable`, which must not be a finding. Each fixture is a tree in the
    # run folder, so the row reads it and nothing of the repo.
    if check_fn is not None:
        from .selftest_paths_commands_2 import _fixture_root, _run_folder, _swapped

        def live_row(run_dir, name, workflows):
            """The live row over one fixture tree: `workflows` maps a file name to its text."""
            with _fixture_root(run_dir / name) as root:
                wf = root / ".github" / "workflows"
                wf.mkdir(parents=True)
                for file_name, text in workflows.items():
                    (wf / file_name).write_text(text, encoding="utf-8")
                stamp = root / ".github" / "stamp.json"
                stamp.write_text(GREEN_STAMP, encoding="utf-8")
                report = Report()
                with _swapped(registry_scopes, CHECK_WORKFLOW=wf / "checks.yml", STAMP_FILE=stamp):
                    check_fn(report)
            rows = [row for row in report.checks if row.check == "all jobs passed"]
            return rows[0] if len(rows) == 1 else None

        def yaml_call(ref):
            return (
                "name: x\n"
                "on:\n"
                "  workflow_dispatch:\n"
                "jobs:\n"
                "  stamp:\n"
                "    runs-on: ubuntu-latest\n"
                "    steps:\n"
                f"      - uses: swlshiv/claude-settings/actions/stamp@{ref}\n"
            )

        X_YAML = ".github/workflows/x.yaml"
        with _run_folder() as run_dir:
            row = live_row(run_dir, "yaml-at-main", {"checks.yml": FIXTURE, "x.yaml": yaml_call("main")})
            ok(
                row is not None and row.scanned == 2,
                "the live row reads x.yaml beside checks.yml: both files of the fixture are in its scope",
                NOT_BUILT if row is None else f"scanned {row.scanned} of 2 workflow files",
            )
            ok(
                row is not None and any(f.where == X_YAML and STABLE in f.message for f in row.findings),
                "x.yaml calls claude-settings at `main`: a finding names the file and says `stable`",
                NOT_BUILT if row is None else f"findings: {[(f.where, f.message) for f in row.findings]}",
            )
            control = live_row(run_dir, "yaml-at-stable", {"checks.yml": FIXTURE, "x.yaml": yaml_call("stable")})
            ok(
                control is not None and not any(f.where == X_YAML for f in control.findings),
                "control: x.yaml calling claude-settings at `stable` is not a finding",
                NOT_BUILT if control is None else f"findings: {[(f.where, f.message) for f in control.findings]}",
            )

        # NO TIME CAP, AND THE HANG STOP ON EVERY RUN STEP. A cap stops a slow, healthy run, and a step
        # with no hang stop can hang for an hour. Each case is `x.yaml`, a file no list names, so the
        # row reads the folder. `HUNG` is a workflow that keeps both rules; each red is one mutation.
        hung = fill(
            "name: x\n"
            "on:\n"
            "  workflow_dispatch:\n"
            "defaults:\n"
            "  run:\n"
            "    shell: @HANG@\n"
            "jobs:\n"
            "  one:\n"
            "    runs-on: ubuntu-latest\n"
            "    steps:\n"
            "      - uses: swlshiv/claude-settings/actions/ci-alarm@stable\n"
            "        if: false\n"
            "      - run: echo one\n"
        )
        default = fill("defaults:\n  run:\n    shell: @HANG@\n")
        # A line that looks the file up under any ref, and one that names a ref no `uses:` line holds.
        searched = _HANG.replace("import os,", "import glob,os,").replace(
            "p=os.path.dirname(os.environ['RUNNER_WORKSPACE'])+'/_actions/swlshiv/claude-settings/stable/bin/hang-shell'; "
            "os.path.exists(p) and ",
            "p=(glob.glob(os.path.dirname(os.environ['RUNNER_WORKSPACE'])"
            "+'/_actions/swlshiv/claude-settings/*/bin/hang-shell') or [''])[0]; p and ")
        other_ref = _HANG.replace("/claude-settings/stable/", "/claude-settings/main/")

        def x_row(run_dir, name, text):
            """The findings the live row raises on `x.yaml` holding `text`."""
            row = live_row(run_dir, name, {"checks.yml": FIXTURE, "x.yaml": text})
            return None if row is None else [(f.where, f.message) for f in row.findings if f.where.startswith(X_YAML)]

        def mutate(old, new):
            changed = hung.replace(old, new, 1)
            assert changed != hung, f"the mutation did not apply: {old!r}"
            return changed

        with _run_folder() as run_dir:
            for name, label, text, needle in (
                ("cap-job", "a time cap on a job is a finding that names timeout-minutes",
                 mutate("    runs-on: ubuntu-latest\n", "    runs-on: ubuntu-latest\n    timeout-minutes: 20\n"),
                 "timeout-minutes"),
                ("cap-step", "a time cap on a step, after comment openers in a string and a lone quote, is a finding",
                 mutate("      - run: echo one\n",
                        "      # don't stop here\n"
                        "      - run: echo \"# /* //\"\n"
                        "        timeout-minutes: 3\n"),
                 "timeout-minutes"),
                ("cap-flow", "a time cap inside a one-line flow step is a finding",
                 mutate("      - run: echo one\n",
                        "      - { name: \"a # b\", run: echo one, timeout-minutes: 5 }\n"),
                 "timeout-minutes"),
                ("no-hang", "a run step with no hang shell is a finding, though a comment and the script name bin/hang-shell",
                 mutate(default, "# Each step goes through bin/hang-shell.\n").replace(
                     "      - run: echo one\n",
                     "      - name: a\n        run: |\n          echo bin/hang-shell\n"),
                 "hang-shell"),
                ("bash-default", "a default shell of plain bash is a finding that names bin/hang-shell",
                 mutate(default, "defaults:\n  run:\n    shell: bash # not bin/hang-shell\n"),
                 "hang-shell"),
                ("bash-step", "a step's own `shell: bash` drops the hang stop of the default, and is a finding",
                 mutate("      - run: echo one\n", "      - run: echo one\n        shell: bash\n"),
                 "hang-shell"),
                ("bash-job", "a job's own default shell of bash drops the hang stop, and is a finding",
                 mutate("    runs-on: ubuntu-latest\n",
                        "    runs-on: ubuntu-latest\n    defaults:\n      run:\n        shell: bash\n"),
                 "hang-shell"),
                ("search-line", "a default shell line that finds hang-shell with a search is a finding",
                 mutate(_HANG, searched), "at its fixed path"),
                ("other-ref", "a default shell line that names another ref in the path is a finding",
                 mutate(_HANG, other_ref), "at its fixed path"),
                ("one-char", "a default shell line one character off the one in checks.yml is a finding",
                 mutate("has no hang stop'", "has no hang stop.'"), "differs from the one in"),
            ):
                got = x_row(run_dir, name, text)
                ok(got is not None and any(needle in message for _, message in got), label, f"findings on x.yaml: {got}")

            own_bash = _HANG.replace("{0}", "bash {0}")

            # try.yml's line ends in `bash {0}`, which keeps `pipefail`, and is equal all the same.
            eight = {name: hung for name in ("cancel-on-close.yml", "demo.yml", "dropped-start-alarm.yml",
                                             "lane-touched-tests.yml", "mac.yml", "try-cleanup.yml")}
            eight.update({"checks.yml": FIXTURE, "try.yml": mutate(_HANG, own_bash)})
            row = live_row(run_dir, "eight-fixed", eight)
            ok(
                row is not None and row.scanned == 8 and not row.findings,
                "control: the fixed default line in all eight workflows, one ending in `bash {0}`, is no finding",
                NOT_BUILT if row is None else f"scanned {row.scanned}; findings: {[(f.where, f.message) for f in row.findings]}",
            )

            def one_finding(name, text, *needles):
                """Whether `x.yaml` holding `text` raises exactly one finding, with every needle."""
                got = x_row(run_dir, name, text)
                return got is not None and len(got) == 1 and all(n in got[0][1] for n in needles), f"findings on x.yaml: {got}"

            good, seen = one_finding(
                "no-download",
                mutate("      - run: echo one\n",
                       "      - run: echo one\n"
                       "  two:\n"
                       "    runs-on: ubuntu-latest\n"
                       "    steps:\n"
                       "      # - uses: swlshiv/claude-settings/actions/ci-alarm@stable\n"
                       "      - run: echo two\n"
                       "      - run: echo three\n"),
                "the job `two`", "no `uses: swlshiv/claude-settings")
            ok(good, "a job whose only claude-settings `uses:` is a comment is one finding by its name, "
                     "though another job downloads it", seen)

            # A quote inside a plain value opens no string: the step between the two keeps its `shell:`.
            good, seen = one_finding(
                "lone-quote",
                mutate("      - run: echo one\n",
                       "      - name: don't stop\n"
                       "        run: echo one\n"
                       "      - run: echo two\n"
                       "        shell: bash\n"
                       "      - name: won't stop\n"
                       "        run: echo three\n"),
                "does not go through `bin/hang-shell`")
            ok(good, "a lone quote in a value does not hide a later step's own shell", seen)

            blocks = [one_finding(
                f"block-shell-{at}",
                mutate("      - run: echo one\n",
                       f"      - run: echo one\n        shell: {header}\n          {own_bash}\n"),
                f"written as a `{header}` block", "on one line")
                for at, header in enumerate((">-", "|"))]
            ok(all(good for good, _ in blocks), "a `shell:` written as a block is a finding that asks for one line",
               str([seen for _, seen in blocks]))

            for name, label, text in (
                ("cap-words", "control: a cap named in comments, a script body and a quoted name is not a cap",
                 mutate("      - run: echo one\n",
                        "      # timeout-minutes: 5, we don't set one\n"
                        "      - name: \"# timeout-minutes: 5\"  # timeout-minutes: 5\n"
                        "        run: |\n"
                        "          timeout-minutes: 5\n")),
                ("step-hang", "control: a step's own shell that goes through bin/hang-shell is not a finding",
                 mutate("      - run: echo one\n", f"      - run: echo one\n        shell: {own_bash}\n")),
                ("no-run", "control: a workflow with no run step needs no hang shell",
                 mutate(default, "").replace("      - run: echo one\n", "      - uses: actions/checkout@v4\n")),
            ):
                got = x_row(run_dir, name, text)
                ok(got == [], label, f"findings on x.yaml: {got}")
