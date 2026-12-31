#!/usr/bin/env python3
"""Has this work a green full run already? `checks.yml` asks before the heavy jobs of a run started by hand (D136).

It writes `skip=true` or `skip=false` to `$GITHUB_OUTPUT` and exits 0 in both. It answers `true` when a hand-started
run of `checks.yml` ran the whole suite green on:
- the files of this commit (the same commit, or another with the same tree); or
- the first parent of this commit, where the commit only joins that parent with main. The test: its tree is
  `git merge-tree --write-tree <parent> <M>` for a commit M of `origin/main`. M need not be main's tip.

Anything else answers `false`: another event, `AGAIN=true`, a commit that `origin/main` holds, no such run, or a
question that cannot be answered.

It reads `GITHUB_EVENT_NAME`, `GITHUB_REPOSITORY`, `GITHUB_SHA`, `GITHUB_RUN_ID` and `AGAIN`, the git checkout of its
working directory (full history and `refs/remotes/origin/main`), and GitHub through `gh api`. It writes nothing else.
Cost on a run by hand: one read of the runs, one read of the jobs for each run whose tree matches, and for a commit
with a proven first parent one `git merge-tree` for each main commit that the parent lacks.
"""
from __future__ import annotations

import json
import os
import subprocess
from typing import Any, Dict, List, Optional

# A run proves the work only when each of these ran in it and passed. A run that skipped them is green and proves nothing.
# A job renamed in `checks.yml` and not here is found in no run, so every run goes on in full.
HEAVY_JOBS = ("ci-check", "design-check", "mutation-report")
# The newest hand-started green runs that are read. An older proof is not seen, and the run goes on in full.
RUNS_READ = 100
# A read that does not end in this many seconds is a failed read.
READ_SECONDS = 60


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()


def ask(path: str) -> Any:
    done = subprocess.run(["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"], check=True,
                          capture_output=True, text=True, timeout=READ_SECONDS)
    return json.loads(done.stdout)


def ran_the_suite(run: int) -> bool:
    jobs = ask(f"actions/runs/{run}/jobs?per_page=100")["jobs"]
    for heavy in HEAVY_JOBS:
        # A matrix job is named `<job> (<shard>)`.
        results = [job["conclusion"] for job in jobs if job["name"] == heavy or job["name"].startswith(f"{heavy} (")]
        if not results or any(result != "success" for result in results):
            return False
    return True


def proof_of(tree: str, runs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The newest run of `runs` that ran the whole suite on `tree`."""
    for run in runs:
        if run["head_commit"]["tree_id"] == tree and ran_the_suite(run["id"]):
            return run
    return None


def on_main(commit: str) -> bool:
    """True when main already holds `commit`. Such a commit always runs in full. The merge of its parent with it is
    itself, so the test of a join would accept it, and a run on its parent never tested it."""
    held = subprocess.run(["git", "merge-base", "--is-ancestor", commit, "origin/main"], capture_output=True, text=True)
    if held.returncode not in (0, 1):
        raise RuntimeError(f"git merge-base failed: {held.stderr.strip()}")
    return held.returncode == 0


def only_joins_main(commit: str, parent: str) -> bool:
    """True when the tree of `commit` is the clean merge of `parent` with a commit of main, and so holds no change of
    its own. A merge with a conflict is never such a join: what settled it is a change."""
    tree = git("rev-parse", f"{commit}^{{tree}}")
    for main in git("rev-list", "--first-parent", "origin/main", f"^{parent}").split():
        merged = subprocess.run(["git", "merge-tree", "--write-tree", parent, main], capture_output=True, text=True)
        if merged.returncode not in (0, 1):
            raise RuntimeError(f"git merge-tree failed: {merged.stderr.strip()}")
        if merged.returncode == 0 and merged.stdout.split()[0] == tree:
            return True
    return False


def proven(commit: str) -> Optional[str]:
    """What proved the work of `commit`, as a sentence, or None."""
    found = ask(f"actions/workflows/checks.yml/runs?event=workflow_dispatch&status=success&per_page={RUNS_READ}")
    runs = [run for run in found["workflow_runs"] if str(run["id"]) != os.environ.get("GITHUB_RUN_ID")]
    run = proof_of(git("rev-parse", f"{commit}^{{tree}}"), runs)
    if run:
        return f"Run {run['id']} was green on the files of this commit: {run['html_url']}"
    parents = git("rev-list", "--parents", "-n", "1", commit).split()[1:]
    if not parents:
        return None
    run = proof_of(git("rev-parse", f"{parents[0]}^{{tree}}"), runs)
    if run and only_joins_main(commit, parents[0]):
        return (f"Run {run['id']} was green on {parents[0][:9]}, and this commit only joins that one with main: "
                f"{run['html_url']}")
    return None


def say(text: str) -> None:
    print(text, flush=True)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as page:
            page.write(text + "\n")


def main() -> int:
    skip = False
    if os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        say("This run was not started by hand. It runs as its event asks.")
    elif os.environ.get("AGAIN") == "true":
        say("This run asks for the whole suite again. It runs in full.")
    else:
        try:
            commit = os.environ["GITHUB_SHA"]
            held = on_main(commit)
            proof = None if held else proven(commit)
        # Any failure to answer is the same answer: run everything.
        except Exception as error:
            say(f"Whether this work has a green full run is not known, so the run goes on in full: {error}")
        else:
            if proof:
                skip = True
                say(f"{proof}\nThe heavy jobs do not start. The merge queue proves the join with main. "
                    "Start the run with `again: true` to run the whole suite anyway.")
            elif held:
                say("Main holds this commit. A run on main's own commit goes on in full.")
            else:
                say("No full run started by hand has proven this work. The run goes on in full.")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        out.write(f"skip={'true' if skip else 'false'}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
