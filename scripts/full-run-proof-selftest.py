#!/usr/bin/env python3
"""`scripts/full-run-proof.py`: has this work a green full run already?

Protects: A full CI run started by hand is not paid twice for the same work, and nothing is skipped on a guess.
Governs: D136

THE INTERFACE, as `checks.yml` uses it:
- `python3 scripts/full-run-proof.py`, judging the git repository of its working directory, with full history and
  `refs/remotes/origin/main`.
- It reads `GITHUB_EVENT_NAME`, `GITHUB_REPOSITORY`, `GITHUB_SHA`, `GITHUB_RUN_ID` and `AGAIN` (the input, `true`
  or `false`).
- It writes `skip=true` or `skip=false` to `$GITHUB_OUTPUT`, and exits 0 in both. On a skip it says, in its output
  or the step summary, which run proved the work and that the merge queue proves the join with main.
- It asks GitHub through `gh api`. The stand-in here answers in the real shapes: the runs of `checks.yml` (or of the
  repository), one run's jobs, and one commit. Its filters are `event`, `status`, `head_sha`, `branch`, `per_page`
  and `page`.

A THROWAWAY JOIN, as `git commit-tree <tree> -p <head>` makes it, has one parent, the head. The test it meets: its
tree is `git merge-tree --write-tree <head> <M>` for a commit M of `origin/main`. M need not be main's tip, because
main can move after the join is made.

With no script, the answer here is `skip=false`: a workflow that does not ask starts every heavy job.

    python3 scripts/full-run-proof-selftest.py
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from harness.tests.home import run_folder  # noqa: E402

SCRIPT = ROOT / "scripts" / "full-run-proof.py"
WORKFLOW = ROOT / ".github" / "workflows" / "checks.yml"
HEAVY_JOBS = ("ci-check", "design-check", "mutation-report")
FAILURES: List[str] = []

FAKE_GH = r'''#!/usr/bin/env python3
import json, os, re, subprocess, sys
from urllib.parse import parse_qsl, urlsplit

state = json.load(open(os.environ["FAKE_GH_STATE"]))


def die(message):
    sys.stderr.write("gh: " + message + "\n")
    sys.exit(1)


args = sys.argv[1:]
if state.get("broken"):
    die("Server Error (HTTP 502)")
if not args or args[0] != "api":
    die("this stand-in answers `gh api` only: " + " ".join(args))
path, jq, fields, i = None, None, {}, 1
while i < len(args):
    arg = args[i]
    if arg in ("--jq", "-q"):
        jq, i = args[i + 1], i + 2
    elif arg in ("-f", "-F", "--field", "--raw-field"):
        key, _, value = args[i + 1].partition("=")
        fields[key], i = value, i + 2
    elif arg in ("-X", "--method", "-H", "--header"):
        i += 2
    elif arg.startswith("-"):
        i += 1
    else:
        path, i = arg, i + 1
url = urlsplit(path.lstrip("/"))
query = dict(parse_qsl(url.query), **fields)
route = re.sub(r"^repos/(\{owner\}/\{repo\}|[^/]+/[^/]+)/", "", url.path)
runs = state["runs"]


def page(rows):
    size, number = int(query.get("per_page", 30)), int(query.get("page", 1))
    return rows[size * (number - 1):size * number]


found = re.fullmatch(r"actions/(workflows/([^/]+)/)?runs", route)
jobs = re.fullmatch(r"actions/runs/(\d+)/jobs", route)
one_commit = re.fullmatch(r"(git/)?commits/([0-9a-f]{40})", route)
if found:
    rows = [r for r in runs if not found.group(2) or r["path"].endswith("/" + found.group(2))]
    for key in ("event", "head_sha"):
        if key in query:
            rows = [r for r in rows if r[key] == query[key]]
    if "branch" in query:
        rows = [r for r in rows if r["head_branch"] == query["branch"]]
    if "status" in query:
        rows = [r for r in rows if query["status"] in (r["status"], r["conclusion"])]
    reply = {"total_count": len(rows), "workflow_runs": page(rows)}
elif jobs:
    run = next((r for r in runs if str(r["id"]) == jobs.group(1)), None) or die("Not Found (HTTP 404)")
    names = ["ci-check (ci-check-product)", "design-check (1)", "mutation-report", "all-jobs-passed"]
    rows = []
    for name in names:
        heavy = name.split(" (")[0]
        skipped = heavy in run.get("skipped", [])
        # A matrix job that its job-level if skips is listed under its bare name.
        rows.append({"name": heavy if skipped else name, "status": run["status"],
                     "conclusion": "skipped" if skipped else run["conclusion"]})
    reply = {"total_count": len(rows), "jobs": rows}
elif one_commit:
    sha = one_commit.group(2)
    tree = state["trees"].get(sha) or die("Not Found (HTTP 404)")
    reply = {"sha": sha, "tree": {"sha": tree}} if one_commit.group(1) else {"sha": sha, "commit": {"tree": {"sha": tree}}}
else:
    die("Not Found (HTTP 404)")
text = json.dumps(reply)
if jq:
    sys.exit(subprocess.run(["jq", "-r", jq], input=text, text=True).returncode)
print(text)
'''


def ok(condition: bool, label: str, detail: str = "") -> None:
    print(f"{'  ok  ' if condition else 'FAIL  '} {label}")
    if not condition:
        FAILURES.append(label)
        for line in detail.strip().splitlines()[-6:]:
            print(f"       {line}")


class Repo:
    """A checkout with `origin/main`, the runs GitHub holds, and the stand-in `gh`."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.work = folder / "work"
        self.runs: List[dict] = []
        self.trees: Dict[str, str] = {}
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("GITHUB_", "GH_", "GIT_")) and k != "AGAIN"}
        self.env.update(GIT_AUTHOR_NAME="check", GIT_AUTHOR_EMAIL="check@example.com",
                        GIT_COMMITTER_NAME="check", GIT_COMMITTER_EMAIL="check@example.com",
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", HOME=str(folder))
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(folder / "origin.git")], check=True, env=self.env)
        subprocess.run(["git", "init", "-q", "-b", "main", str(self.work)], check=True, env=self.env)
        self.git("remote", "add", "origin", str(folder / "origin.git"))
        fake = folder / "bin" / "gh"
        fake.parent.mkdir()
        fake.write_text(FAKE_GH, encoding="utf-8")
        fake.chmod(0o755)
        self.base = self.commit({"app.txt": "one\n", "server.txt": "one\n"}, "base")
        self.land(self.base)

    def git(self, *args: str) -> str:
        return subprocess.run(["git", "-C", str(self.work), *args], check=True, capture_output=True, text=True,
                              env=self.env).stdout.strip()

    def commit(self, files: Dict[str, str], message: str, parent: Optional[str] = None) -> str:
        if parent:
            self.git("checkout", "-q", "--detach", parent)
        for name, text in files.items():
            (self.work / name).write_text(text, encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)
        return self.git("rev-parse", "HEAD")

    def tree(self, sha: str) -> str:
        return self.git("rev-parse", f"{sha}^{{tree}}")

    def commit_tree(self, tree: str, *parents: str, message: str = "Throwaway: one run on GitHub") -> str:
        args = [a for p in parents for a in ("-p", p)]
        return self.git("commit-tree", tree, *args, "-m", message)

    def land(self, sha: str) -> str:
        self.git("push", "-q", "origin", f"{sha}:refs/heads/main")
        self.git("fetch", "-q", "origin")
        return sha

    def move_main(self, name: str) -> str:
        return self.land(self.commit({name: "from main\n"}, f"main adds {name}", self.git("rev-parse", "origin/main")))

    def head(self, name: str = "lane.txt") -> str:
        """A lane's commit on the base."""
        return self.commit({name: "from the lane\n"}, f"lane adds {name}", self.base)

    def join(self, head: str, *, two_parents: bool = False, message: str = "Throwaway: one run on GitHub") -> str:
        """`head` joined with main's tip, by plumbing."""
        main = self.git("rev-parse", "origin/main")
        tree = self.git("merge-tree", "--write-tree", head, main).splitlines()[0]
        return self.commit_tree(tree, head, *([main] if two_parents else []), message=message)

    def run(self, sha: str, conclusion: Optional[str] = "success", *, event: str = "workflow_dispatch",
            workflow: str = "checks.yml", status: str = "completed", skipped: Tuple[str, ...] = ()) -> int:
        """A run GitHub holds, newest first, as its list route answers."""
        number = 7700001 + len(self.runs)
        tree = self.tree(sha)
        self.trees[sha] = tree
        self.runs.insert(0, {
            "id": number, "run_number": len(self.runs) + 1, "run_attempt": 1, "path": f".github/workflows/{workflow}",
            "name": workflow.split(".")[0], "event": event, "status": status, "conclusion": conclusion,
            "skipped": list(skipped), "head_sha": sha, "head_branch": f"tmp-run-{sha[:9]}", "head_commit": {"id": sha, "tree_id": tree},
            "created_at": "2001-01-01T00:00:00Z", "html_url": f"https://github.com/o/r/actions/runs/{number}"})
        return number

    def ask(self, sha: str, *, again: bool = False, event: str = "workflow_dispatch",
            broken: bool = False) -> Tuple[str, str]:
        """`(answer, what was said)` for a checkout of `sha`. The answer is `true`, `false` or why there is none."""
        if not SCRIPT.exists():
            return "false", "no scripts/full-run-proof.py: nothing asks, so every heavy job starts"
        self.git("checkout", "-q", "--detach", sha)
        self.trees[sha] = self.tree(sha)
        state, out, summary = (self.folder / n for n in ("state.json", "output.txt", "summary.md"))
        state.write_text(json.dumps({"runs": self.runs, "trees": self.trees, "broken": broken}), encoding="utf-8")
        out.write_text("", encoding="utf-8")
        summary.write_text("", encoding="utf-8")
        env = dict(self.env, PATH=f"{self.folder / 'bin'}{os.pathsep}{self.env['PATH']}", FAKE_GH_STATE=str(state),
                   GITHUB_EVENT_NAME=event, GITHUB_REPOSITORY="o/r", GITHUB_SHA=sha, GITHUB_RUN_ID="9900001",
                   GITHUB_OUTPUT=str(out), GITHUB_STEP_SUMMARY=str(summary), GITHUB_WORKSPACE=str(self.work),
                   AGAIN="true" if again else "false", GH_TOKEN="stand-in")
        done = subprocess.run([sys.executable, str(SCRIPT)], cwd=self.work, env=env, capture_output=True, text=True)
        said = done.stdout + done.stderr + summary.read_text(encoding="utf-8")
        answers = re.findall(r"^skip=(.*)$", out.read_text(encoding="utf-8"), re.MULTILINE)
        if done.returncode != 0:
            return f"exit {done.returncode}", said
        return (answers[-1] if answers else "no skip= line"), said


def skips(repo: Repo, sha: str, proof: int, label: str) -> None:
    answer, said = repo.ask(sha)
    ok(answer == "true", f"{label}: the heavy jobs do not start", f"skip={answer}\n{said}")
    ok(str(proof) in said and "queue" in said.lower(),
       f"{label}: it names run {proof} and that the queue proves the join", said)


def runs_in_full(repo: Repo, sha: str, label: str, **how) -> None:
    answer, said = repo.ask(sha, **how)
    ok(answer == "false", f"{label}: the run goes on in full", f"skip={answer}\n{said}")


# THE WORK IS PROVEN

def same_commit_again(repo: Repo) -> None:
    head = repo.head()
    proof = repo.run(head)
    repo.run(head, None, status="in_progress")  # the run that is asking
    skips(repo, head, proof, "the same commit again")


def same_tree_other_commit(repo: Repo) -> None:
    head = repo.head()
    proof = repo.run(head)
    other = repo.commit_tree(repo.tree(head), repo.base, message="the same files, another commit")
    skips(repo, other, proof, "the same tree under another commit")


def throwaway_join_of_proven_head(repo: Repo) -> None:
    head = repo.head()
    proof = repo.run(head)
    repo.move_main("merged.txt")
    skips(repo, repo.join(head), proof, "a one-parent throwaway join of a proven head")


def join_made_before_main_moved_again(repo: Repo) -> None:
    head = repo.head()
    proof = repo.run(head)
    repo.move_main("merged.txt")
    joined = repo.join(head)
    repo.move_main("merged-later.txt")
    skips(repo, joined, proof, "a join of a proven head with an older main")


def merge_commit_join(repo: Repo) -> None:
    head = repo.head()
    proof = repo.run(head)
    repo.move_main("merged.txt")
    skips(repo, repo.join(head, two_parents=True, message="Merge origin/main"), proof,
          "a merge commit that only brings main into a proven head")


# THE WORK IS NOT PROVEN, OR THE QUESTION HAS NO ANSWER

def join_of_red_head(repo: Repo) -> None:
    head = repo.head()
    repo.run(head, "failure")
    repo.move_main("merged.txt")
    runs_in_full(repo, repo.join(head), "a throwaway join of a head whose run was red")


def proven_run_canceled(repo: Repo) -> None:
    head = repo.head()
    repo.run(head, "cancelled")
    runs_in_full(repo, head, "a commit whose run was cancelled")


def green_run_that_skipped_a_heavy_job(repo: Repo) -> None:
    head = repo.head()
    for heavy in HEAVY_JOBS:
        repo.runs.clear()
        repo.run(head, skipped=(heavy,))
        runs_in_full(repo, head, f"a green run that skipped `{heavy}`")


def commit_that_main_holds(repo: Repo) -> None:
    repo.run(repo.base)
    tip = repo.move_main("merged.txt")
    runs_in_full(repo, tip, "main's own commit on a proven parent")
    repo.run(tip)
    runs_in_full(repo, tip, "main's own commit that a run has proven")
    repo.move_main("merged-later.txt")
    runs_in_full(repo, tip, "a commit of main behind its tip")


def change_of_its_own(repo: Repo) -> None:
    head = repo.head()
    repo.run(head)
    child = repo.commit({"app.txt": "two\n"}, "a repair", head)
    runs_in_full(repo, child, "a commit with a change of its own on a proven head")
    repo.move_main("merged.txt")
    repo.git("checkout", "-q", "--detach", repo.join(head))
    (repo.work / "server.txt").write_text("a mutant\n", encoding="utf-8")
    repo.git("add", "-A")
    mutant = repo.commit_tree(repo.git("write-tree"), head, message="Join origin/main, nothing else")
    repo.git("reset", "-q", "--hard")
    runs_in_full(repo, mutant, "a commit that says it is a join and also holds a change of its own")


def asked_again(repo: Repo) -> None:
    head = repo.head()
    repo.run(head)
    runs_in_full(repo, head, "`again: true` on a proven commit", again=True)


def failed_read(repo: Repo) -> None:
    head = repo.head()
    repo.run(head)
    runs_in_full(repo, head, "GitHub does not answer", broken=True)


def only_a_full_run_by_hand_proves(repo: Repo) -> None:
    head = repo.head()
    repo.run(head, event="pull_request")  # a draft run is green with the lint jobs alone
    runs_in_full(repo, head, "a green pull request run only")
    repo.run(head, workflow="try.yml")  # one suite
    runs_in_full(repo, head, "a green one-suite run only")


def other_events_stay(repo: Repo) -> None:
    head = repo.head()
    repo.run(head)
    for event in ("merge_group", "schedule", "push", "pull_request"):
        runs_in_full(repo, head, f"a {event} run on a proven commit", event=event)


# THE WORKFLOW

def jobs_of(text: str) -> Dict[str, str]:
    """Each job's lines, comment lines left out. A job key stands at two spaces under `jobs:`."""
    body = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    body = body.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([\w-]+):[ \t]*$", body, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2]))


def reads_the_answer(job: str, jobs: Dict[str, str], asking: str, step: str) -> bool:
    """The job-level `if:` of `job` reads an output that the asking step feeds."""
    condition = re.search(r"^    if:(.*)$", jobs[job], re.MULTILINE)
    for owner, output in re.findall(r"needs\.([\w-]+)\.outputs\.([\w-]+)", condition.group(1) if condition else ""):
        value = re.search(rf"^      {re.escape(output)}:(.*)$", jobs.get(owner, ""), re.MULTILINE)
        if owner == asking and value and f"steps.{step}.outputs." in value.group(1):
            return True
    return False


def workflow_asks_before_the_heavy_jobs() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")
    dispatch = re.search(r"^  workflow_dispatch:\n((?:    .*\n|\s*\n)+)", text, re.MULTILINE)
    again = re.search(r"^      again:\n((?:        .*\n)+)", dispatch.group(1) if dispatch else "", re.MULTILINE)
    block = again.group(1) if again else ""
    ok("type: boolean" in block and "default: false" in block and "description:" in block,
       "a run by hand has a boolean input `again`, off by default, with a description", block or "no input `again`")

    jobs = jobs_of(text)
    asking, step_text = "", ""
    for name, body in jobs.items():
        for step in re.split(r"^      - ", body, flags=re.MULTILINE)[1:]:
            if "scripts/full-run-proof.py" in step:
                asking, step_text = name, step
    ok(bool(asking), "a step of checks.yml runs scripts/full-run-proof.py", "no step names it")
    step_id = re.search(r"^(?:        )?id:[ \t]*([\w-]+)", step_text, re.MULTILINE)
    ok(bool(step_id) and "inputs.again" in step_text and "GH_TOKEN" in step_text,
       "that step has an id, and gets the input `again` and a token", step_text or "no such step")
    body = jobs.get(asking, "")
    ok("actions: read" in body and "fetch-depth: 0" in body,
       "its job may read runs and checks out the full history, or the answer is always to run in full",
       f"job `{asking}`" if asking else "no asking job")
    # The whole value: another operator or word turns an unasked or unproven run into a skip of the heavy jobs.
    value = re.search(r"^      pr_full:[ \t]*(.*)$", body, re.MULTILINE)
    wanted = (f"${{{{ steps.{step_id.group(1) if step_id else '?'}.outputs.skip == 'true' && 'false' "
              "|| steps.stage.outputs.pr_full }}")
    ok(bool(value) and value.group(1).strip() == wanted,
       "scope's `pr_full` is false only when the answer is `skip=true`, and the stage's own answer otherwise",
       value.group(1) if value else "no `pr_full` output")
    for heavy in HEAVY_JOBS:
        ok(bool(step_id) and reads_the_answer(heavy, jobs, asking, step_id.group(1)),
           f"the job `{heavy}` does not start on a proven tree: its job-level if reads the answer",
           re.search(r"^    if:.*$", jobs[heavy], re.MULTILINE).group(0))


def newer_red_run(repo: Repo) -> None:
    head = repo.head()
    repo.run(head)
    repo.run(head, "failure")
    runs_in_full(repo, head, "a newer red run on the same files")


CASES = (newer_red_run, same_commit_again,same_tree_other_commit, throwaway_join_of_proven_head, join_made_before_main_moved_again,
         merge_commit_join, join_of_red_head, proven_run_canceled, change_of_its_own, asked_again, failed_read,
         only_a_full_run_by_hand_proves, other_events_stay, green_run_that_skipped_a_heavy_job,
         commit_that_main_holds)


def main() -> int:
    with run_folder() as folder:
        for case in CASES:
            home = Path(folder) / case.__name__
            home.mkdir()
            case(Repo(home))
    workflow_asks_before_the_heavy_jobs()
    print(f"full-run-proof-selftest: {len(FAILURES)} failed")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
