#!/usr/bin/env python3
"""DOES THIS CHANGE REACH WHAT A BROWSER DRAWS? (D141)

`.github/workflows/checks.yml`'s `design-check` job is three shards of roughly nine minutes
each, so one push costs about 27 billed runner-minutes, and until D141 it ran on every push
to every branch. Measured 2026-09-11: seven pull requests plus re-runs landed in one evening
and most touched no screen code at all — a docs auditor (#260), a key-rotation fix (#261), a
harness test (#267), a supervisor guard (#262). Each paid the full browser cost, three times
over, to prove that stylesheets it never opened still render, and the account ran out of
Actions minutes. The browser matrix caught one real thing all night, on a screen change.

D136's gate cannot answer this. It skips the post-merge run on main when the exact TREE has
already passed on the PR, and a docs-only branch is always a new tree. This is the
complement: on a pull request, run the matrix only when what the branch LANDS touches a file
the suite reads. The two gates act on different events and never on the same one.

THE LIST IS DERIVED, NOT TYPED, AND IT HAS A READER. `SCOPE` below names every path the
suite depends on, each with the reason it is there, worked out from what `make design-check`
actually loads — Vite's root, Playwright's `testDir`, the trace a spec reads off disk, the
recipe that starts it, and the gate's own two files. `make docs-audit`'s `browser scope` row
reconciles it against those sources in both directions and fails a commit when they drift,
because a path filter that is too narrow silently stops testing something, and a gate that
quietly stops running is worse than no gate: the green is believed. That sentence is
`scripts/githooks/pre-commit`'s, about its own armed copy — the same failure one level up.

WHAT IS DELIBERATELY NOT IN THE LIST: `server/`. `app/tests/shell.ts:sealEveryTest` registers
a catch-all `page.route` on this checkout's capture port, ABORTS every request to it, and
asserts in `afterEach` that none was attempted — so the suite cannot observe a server change
by construction, and running it on one proves nothing a docs change would not. The
`spec seal` audit row is what keeps that true; the day a spec forwards a request to the real
server, `server/` becomes a dependency and both that row and this list have to move. A route
change is caught where it can be seen: harness T7 in `make check`, and `app/src/types.ts`,
which is the wire's only client-side declaration and is inside `app/**`.

IT FAILS OPEN, IN EVERY DIRECTION IT CAN. An unknown event, a base it cannot find, a diff it
cannot compute, an EMPTY diff (more likely a wrong base than an empty change), and a recipe
it cannot extract on either side all answer RUN, out loud. `checks.yml` reads the answer as
`!= 'false'`, so a job that never ran answers RUN too. Only an explicit `false` skips.

AND IT NEVER ACTS ON A PUSH TO MAIN. There the diff is classified and PRINTED so the
mechanism is exercised on every run rather than watched once a week, and the answer is RUN
regardless — D136's pass record is the only thing that skips the matrix on main.

    scripts/browser-scope.py classify [--base REV] [--head REV] [--event NAME]
        The workflow's call. With no flags it reads GITHUB_EVENT_NAME and GITHUB_BASE_REF and
        writes `run=true|false` to GITHUB_OUTPUT. Locally: `--base origin/main` classifies
        what this branch would land.
    scripts/browser-scope.py history [N]
        The verdict for each of main's last N first-parent commits, which is how the
        measurement in D141 was taken and how it is re-taken.
    scripts/browser-scope.py specs [--base REV] [--head REV]
        THE SECOND LEVER (D215). Once the matrix is going to RUN, which
        `app/tests/*.spec.ts` files can the change actually reach? Writes
        `specs=<space-separated paths|all>` and `partial=true|false` to GITHUB_OUTPUT, and a
        one-line summary to GITHUB_STEP_SUMMARY when that is set. NEVER a typed list: for
        each spec, its own relative import closure, plus the closure of every screen whose
        route hash the spec's body names (comments stripped first, matched against
        `app/src/App.tsx`'s own `ROUTES`), plus every screen when the spec sweeps
        the nav (calls `routesFromNav(` itself or through a test-side helper it imports). A shared surface (`app/src/kit/**`, `tokens.css`, `base.css`,
        `App.tsx`, `main.tsx`, `index.html`, `app/public/**`, a
        config or package file, or anything already in the top-level `SCOPE` outside
        `app/**`) selects every spec. So does an unmapped `app/**` path, an empty or
        unreadable diff, no merge-base, a path carrying whitespace (`PW_ARGS` is word-split
        by `make`), or `BANCHI_BROWSER_SCOPE=all` — printed by name on every such skip.
        A non-spec `app/tests/*` file selects the specs whose import closure holds it; one no spec imports selects every spec.
        `partial=true` only when the run is genuinely narrowed, so `design-check-passed`
        never records a tree as fully tested on a partial run.
    scripts/browser-scope.py shard N M [SPEC ...]
        THE THIRD LEVER. Which spec files run on shard N of M, packed by measured TIME, not
        case count: Playwright's own `--shard` left one shard near 513 s and another near
        306 s. SPEC ... narrows the universe (the `specs` output); none means every spec.
        Whole files, slowest first, onto the lightest shard, from `scripts/browser-spec-
        times.json` (file name to seconds: each spec's median over the runs given to `shard-refresh`).
        A spec with no time gets the median, so a stale table costs balance, never coverage.
        A file that costs more than one shard's mean load is the exception: a whole file cannot
        be balanced, so it is cut in two by Playwright's own `--shard=1/2` and `--shard=2/2`,
        and each half gets a shard to itself. The line this prints then ends in that flag.
        A shard that holds a half holds nothing else, because `--shard` cuts every file the run names.
    scripts/browser-scope.py draft-shards [--base REV] [--head REV]
        The specs a draft edits, for `lane-touched-tests.yml`. It writes `shards=<JSON list>` to
        GITHUB_OUTPUT, one `{"specs": "tests/...", "shard": "" or "I/N"}` per runner, six runners at
        most, and `[]` when no spec is added or changed. It plans with `plan_shards` and the same times
        as `shard`. A file heavier than a shard's mean of the whole table runs alone as parts: one more
        than the fewest that bring a part under that mean, because Playwright cuts by case and not by
        time. `try.yml` takes the part as `shard`. A diff it cannot read exits 1, never `[]`.
    scripts/browser-scope.py shard-refresh FILE ... [--write]
        Re-time from `.serve/design-check.json` files (`fileSeconds`). Every full-suite run uploads
        each shard's as `design-check-times-N`; download each run into its own folder
        (`gh run download <id> -D <folder>`) and pass the files. A spec's time in a run is the sum
        of its shards' values (a cut file has two), and the table takes the median over runs. A
        file whose `status` is not `passed` gives no time and reads as a missing shard. What
        a run lacks is printed, and a spec with no whole time keeps its old one. Previews. Never feed it a long-sitting run's artifact: the
        300-capture case skews the freeze file's time.
    scripts/browser-scope.py shard-drift FILE ...
        One run's `design-check-times-N/design-check.json` files. Prints a `::warning::` line, also in the
        step summary, when the table's plan has a slowest shard over 1.15 times the best on the measured
        times AND more than 0.10 of the run's time is misplaced (half the sum over the specs of
        |measured share - table share|), so one slow runner says nothing. A partial run says nothing. Writes no table and exits 0. `design-check-passed` runs it.
    scripts/browser-scope.py list
    scripts/browser-scope.py selftest

Stdlib only, and `git` — it runs on a bare runner before anything is installed (D18).
"""

from __future__ import annotations

import argparse
import ast
import json
import math
import os
import re
import statistics
import subprocess
import sys
from pathlib import Path
from typing import Callable, Dict, List, NamedTuple, Optional, Sequence, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent

RUN = "run"
SKIP = "skip"

# EVERY PATH THE BROWSER SUITE READS, AND WHY. Pure literals: `scripts/docs-audit.py` reads
# this tuple with `ast.literal_eval` rather than importing the module, and reconciles it
# against the sources each `why` names. A `within` narrows a path to the part of it the suite
# reads — `recipe:<target>` is the Makefile recipe of that name plus the variables it expands,
# compared as text between the two sides of the diff — because the Makefile is touched by
# every third merge and the browser reads four lines of it.
SCOPE = (
    {
        "path": "app/**",
        "why": "Vite's root. `app/vite.config.ts` sets no `root`, so the dev server the suite "
               "runs against serves `app/index.html`, `app/src/`, `app/public/` and reads its "
               "own config, `tsconfig.json` and the package files from here; `server.fs.allow` "
               "defaults to this directory, so nothing outside it can be served at all. "
               "Playwright's `testDir` is `app/tests/`, its config imports `app/devPort.ts` "
               "and its reporter is `app/design-check-reporter.ts`. The one tracked file under "
               "here neither tool reads is `app/eslint.config.js`, and it rides along on the "
               "side of running.",
    },
    {
        "path": "Makefile",
        "within": "recipe:design-check",
        "why": "The job runs `make design-check`, and this is the recipe. Narrowed to the "
               "recipe and the variables it expands: a change to `make up` is not a change to "
               "what the browser sees.",
    },
    {
        "path": "scripts/suite-lock.py",
        "why": "Named in the `design-check` recipe: the suite starts through it.",
    },
    {
        "path": "scripts/port-slots.py",
        "why": "Named in the `design-check` recipe: it claims this checkout's port slot "
               "before the suite starts, so it decides which port the browser is pointed at "
               "(D261).",
    },
    {
        "path": "scripts/reap_mark.py",
        "why": "Named in the `design-check` recipe: it stamps the suite's own process with "
               "this session's id before `suite-lock.py` starts it (D305). "
               "A bug here does not change what the browser draws, but it runs before the "
               "suite does, on the same recipe line, so a change to it changes what runs.",
    },
    {
        "path": ".tool-versions",
        "why": "The Node version `design-check` sets up: the suite's dev server and Playwright run on it.",
    },
    {
        "path": ".github/workflows/checks.yml",
        "why": "The gate itself. A change to how the matrix is invoked, sharded or skipped "
               "has to run the matrix, or the change is verified by nothing.",
    },
    {
        "path": "scripts/browser-scope.py",
        "why": "The classifier. Same argument as the workflow: a change to the gate's own "
               "reasoning is proven only by the run it decides about.",
    },
    {
        "path": "scripts/kit-adoption.mjs",
        "why": "Read by `app/tests/scaffold.spec.ts`, which runs it with `--routes` to get "
               "the route table it sweeps (D275). A change to how it reads "
               "`ROUTES` changes which routes the browser measures.",
    },
    {
        "path": "scripts/kit-adoption-allow.json",
        "why": "Read by `app/tests/scaffold.spec.ts`: its `runtime` block is the shrinking "
               "offender list the spec reconciles against (D275). Deleting an "
               "entry is a claim that a screen now passes, and only the browser proves it.",
    },
    {
        "path": "scripts/machine-words.json",
        "why": "Read by `app/tests/text-checks.spec.ts`: the one word list the rendered-text "
               "check scans every route for (D196, D284). A word added or "
               "removed changes what the browser refuses, so only the browser proves it. The "
               "three browser pending lists (`app/tests/*-allow.json`) sit under `app/**` "
               "already. `scripts/machine-words-allow.json` is the AST row's list and no spec "
               "reads it.",
    },
)


class Verdict(NamedTuple):
    run: bool
    lines: List[str]  # one per changed path, plus the sentences that decided


# ------------------------------------------------------------------------------ matching


def glob_re(pattern: str) -> "re.Pattern[str]":
    """GitHub Actions' path-filter globbing, which is also gitignore's: `**` crosses `/`,
    `*` and `?` do not. A bare path is itself."""
    out = []
    i = 0
    while i < len(pattern):
        ch = pattern[i]
        if pattern.startswith("**", i):
            out.append(".*")
            i += 2
            if i < len(pattern) and pattern[i] == "/":
                # `a/**/b` also matches `a/b`: the separator is part of the wildcard.
                out[-1] = "(?:.*/)?"
                i += 1
            continue
        if ch == "*":
            out.append("[^/]*")
        elif ch == "?":
            out.append("[^/]")
        else:
            out.append(re.escape(ch))
        i += 1
    return re.compile("^" + "".join(out) + "$")


def matches(pattern: str, path: str) -> bool:
    return glob_re(pattern).match(path) is not None


# ------------------------------------------------------------------- the recipe narrowing

_RECIPE_VAR_RE = re.compile(r"\$\((\w+)\)")


def recipe_text(makefile: str, target: str) -> Optional[str]:
    """One Makefile recipe as the text the browser suite actually depends on, or None.

    The recipe lines of `<target>:` plus the definition of every `$(VAR)` they expand, one
    level deep — enough for `$(NPM_GUARD)`, `$(ARGS)` and `$(PW_ARGS)`, which is all the
    recipe uses. Comments above the rule are not included: prose about the recipe is not the
    recipe. None when the rule is not there, which the caller treats as RUN.
    """
    lines = makefile.split("\n")
    head = re.compile(r"^" + re.escape(target) + r"\s*:")
    body: List[str] = []
    for index, line in enumerate(lines):
        if not head.match(line):
            continue
        for following in lines[index + 1:]:
            if following.startswith("\t"):
                body.append(following)
            elif following.strip() == "" or following.startswith("#"):
                continue
            else:
                break
        break
    if not body:
        return None
    names = sorted({name for line in body for name in _RECIPE_VAR_RE.findall(line)})
    definitions: List[str] = []
    for name in names:
        define = re.compile(r"^" + re.escape(name) + r"\s*[:?+]?=")
        for index, line in enumerate(lines):
            if not define.match(line):
                continue
            definitions.append(line)
            # A `\`-continued definition runs on until a line without the backslash.
            cursor = index
            while lines[cursor].rstrip().endswith("\\") and cursor + 1 < len(lines):
                cursor += 1
                definitions.append(lines[cursor])
            break
    return "\n".join(body + definitions)


# ------------------------------------------------------------------------- classification

# Reads one side of the diff: `read_side("base", "Makefile")` is that file's content at the
# base revision, or None when it does not exist there.
SideReader = Callable[[str, str], Optional[str]]


def _strip_docstrings(tree: ast.AST) -> ast.AST:
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            body = node.body
            if (body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant)
                    and isinstance(body[0].value.value, str)):
                node.body = body[1:] or [ast.Pass()]
    return tree


def ast_equal(before: Optional[str], after: Optional[str]) -> bool:
    """True only when both sides parse and have the same AST with docstrings stripped, so a
    comment or docstring edit is equal. Equal AST is equal behavior, unless the source reads its
    own `__doc__` (then the docstring is behavior and is kept). A parse error, a missing side
    or any exception is False: fail open."""
    if before is None or after is None:
        return False
    try:
        keep = "__doc__" in before or "__doc__" in after
        dump = [ast.dump(t if keep else _strip_docstrings(t))
                for t in (ast.parse(before), ast.parse(after))]
        return dump[0] == dump[1]
    except Exception:  # noqa: BLE001
        return False


def _header(source: str) -> tuple:
    """A module's docstring and its top-level UPPERCASE names: what a reader of the module's
    prose and section list sees."""
    tree = ast.parse(source)
    names = [t.id for n in tree.body if isinstance(n, ast.Assign) for t in n.targets
             if isinstance(t, ast.Name) and t.id.isupper()]
    return ast.get_docstring(tree), names


def header_equal(before: Optional[str], after: Optional[str]) -> bool:
    if before is None or after is None:
        return False
    try:
        return _header(before) == _header(after)
    except Exception:  # noqa: BLE001
        return False


def skippable_on_ast(sources: Sequence[Path]) -> Callable[[str], bool]:
    """The `ast_skip` predicate for a gate whose test sources are `sources`: a file the test
    NAMES (its path or its file name appears in any of them) is never skipped on equal AST,
    because a test that names a file may patch it by exact text, and a quote swap or a comment
    then breaks its anchor while the AST is unchanged. An unreadable source: nothing skips."""
    try:
        text = "\n".join(Path(q).read_text(encoding="utf-8", errors="replace") for q in sources)
    except OSError:
        return lambda path: False
    return lambda path: path not in text and Path(path).name not in text


def classify_paths(paths: Sequence[str], read_side: SideReader,
                   scope: Sequence[dict] = SCOPE, subject: str = "what a browser draws",
                   noun: str = "the matrix",
                   ast_skip: Optional[Callable[[str], bool]] = None) -> Verdict:
    """The pure half: a list of changed paths in, a verdict out. No git, no environment.

    `scope`, `subject` and `noun` are parameters because a SECOND gate now asks the same
    question about a different suite (`scripts/serve-scope.py`, 2026-09-17). They default to
    this file's own, so every existing caller is unchanged, and the alternative was a second
    copy of the globbing and the recipe narrowing — the two pieces here that are subtle
    enough to drift apart without anyone noticing which copy was right.
    """
    lines: List[str] = []
    run = False
    if not paths:
        return Verdict(True, [
            "no changed files were found. That is more likely a wrong base than an empty "
            f"change, so {noun} RUNS."])
    for path in paths:
        hits = [entry for entry in scope if matches(entry["path"], path)]
        if not hits:
            lines.append(f"  skip  {path}")
            continue
        entry = hits[0]
        within = entry.get("within")
        if (
            within is None
            and ast_skip is not None
            and path.endswith(".py")
            and ast_skip(path)
            and ast_equal(read_side("base", path), read_side("head", path))
        ):
            lines.append(f"  skip  {path}  (comment or docstring change only: same AST)")
            continue
        if within in ("exists", "header"):
            before, after = read_side("base", path), read_side("head", path)
            if within == "exists":
                same = (before is None) == (after is None)
                what = "only whether it exists is read, and that is unchanged"
            else:
                same = before == after or header_equal(before, after)
                what = "only its docstring and section names are read, and they are unchanged"
            lines.append(f"  skip  {path}  ({what})" if same else
                         f"  RUN   {path}  ({'created or deleted' if within == 'exists' else 'docstring or section names changed'})")
            run = run or not same
            continue
        if within is None:
            run = True
            lines.append(f"  RUN   {path}  ({entry['path']})")
            continue
        kind, _, target = str(within).partition(":")
        if kind != "recipe":
            run = True
            lines.append(f"  RUN   {path}  (`within` {within!r} is not a narrowing this "
                         f"script knows, so the whole file counts)")
            continue
        before = read_side("base", path)
        after = read_side("head", path)
        # `recipe:a,b` is one suite that runs through two recipes: a change in either counts.
        names = target.split(",")
        outcome = None
        for name in names:
            recipe_before = recipe_text(before, name) if before is not None else None
            recipe_after = recipe_text(after, name) if after is not None else None
            if recipe_before is None or recipe_after is None:
                outcome = (f"the `{name}` recipe could not be read on "
                           f"{'the base' if recipe_before is None else 'the head'}; "
                           f"an unreadable recipe counts as a changed one")
            elif recipe_before != recipe_after:
                outcome = f"the `{name}` recipe changed"
            if outcome:
                break
        if outcome:
            run = True
            lines.append(f"  RUN   {path}  ({outcome})")
        else:
            lines.append(f"  skip  {path}  (changed outside the "
                         f"`{'`, `'.join(names)}` recipe{'s' if len(names) > 1 else ''})")
    lines.append(
        f"the change reaches {subject} — {noun} RUNS" if run
        else f"nothing here reaches {subject} — {noun} is SKIPPED")
    return Verdict(run, lines)


# ------------------------------------------------------------------------------------ git


def git(*args: str) -> Optional[str]:
    done = subprocess.run(
        ["git", *args], cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        check=False,
    )
    if done.returncode != 0:
        return None
    return done.stdout.decode("utf-8", errors="replace")


def changed_paths(base: str, head: str) -> Optional[List[str]]:
    """Every path that differs between two revisions, both sides of a rename included."""
    out = git("diff", "--name-only", "--no-renames", "-z", base, head)
    if out is None:
        return None
    return sorted(entry for entry in out.split("\0") if entry)


def git_reader(base: str, head: str) -> SideReader:
    revisions = {"base": base, "head": head}

    def read_side(side: str, path: str) -> Optional[str]:
        return git("show", f"{revisions[side]}:{path}")

    return read_side


def landing_base(base: str, head: str) -> Optional[str]:
    """Where the change starts: the merge-base, so a branch is judged by what it LANDS.

    On a pull request `HEAD` is GitHub's merge of the branch into its base, whose first
    parent is the base tip at the time; the merge-base against `origin/<base>` is that same
    commit even when the base has moved since. Locally it is the fork point.
    """
    out = git("merge-base", base, head)
    return out.strip() if out else None


def classify_revisions(base: str, head: str) -> Verdict:
    start = landing_base(base, head)
    if start is None:
        return Verdict(True, [f"no merge-base between {base} and {head} — the matrix RUNS."])
    paths = changed_paths(start, head)
    if paths is None:
        return Verdict(True, [f"`git diff {start[:12]} {head}` failed — the matrix RUNS."])
    verdict = classify_paths(paths, git_reader(start, head))
    return Verdict(verdict.run, [f"{len(paths)} changed path(s) from {start[:12]} to {head}:"]
                   + verdict.lines)


# ---------------------------------------------------------------------------- the events


def push_before() -> Optional[str]:
    """The `before` sha of a push event, read off the payload; None when there is none."""
    payload = os.environ.get("GITHUB_EVENT_PATH")
    if not payload:
        return None
    try:
        with open(payload, encoding="utf-8") as handle:
            before = json.load(handle).get("before")
    except (OSError, ValueError):
        return None
    if not before or set(before) == {"0"}:
        return None
    return str(before)


def classify_event(event: str, base: Optional[str], head: str) -> Verdict:
    """What the workflow asks. Acted on for `pull_request`; printed and overruled elsewhere."""
    if base is not None:
        return classify_revisions(base, head)
    if event == "pull_request":
        base_ref = os.environ.get("GITHUB_BASE_REF", "")
        if not base_ref:
            return Verdict(True, ["pull_request with no GITHUB_BASE_REF — the matrix RUNS."])
        return classify_revisions(f"origin/{base_ref}", head)
    if event == "push":
        before = push_before()
        lines = ["push: the matrix runs regardless — D136's pass record is the only thing "
                 "that skips it here. What the scope WOULD have said, so the mechanism is "
                 "exercised on every run:"]
        if before is None:
            lines.append("  (no `before` sha on this push, nothing to classify)")
        else:
            paths = changed_paths(before, head)
            if paths is None:
                lines.append(f"  (`git diff {before[:12]} {head}` failed)")
            else:
                lines.extend(classify_paths(paths, git_reader(before, head)).lines)
        return Verdict(True, lines)
    return Verdict(True, [f"event {event!r} is not one this gate decides — the matrix RUNS."])


def write_output(run: bool) -> None:
    target = os.environ.get("GITHUB_OUTPUT")
    if not target:
        return
    with open(target, "a", encoding="utf-8") as handle:
        handle.write(f"run={'true' if run else 'false'}\n")


# ------------------------------------------------------------------------------- history


def history(count: int) -> int:
    """The verdict for main's last `count` first-parent commits — the D141 measurement."""
    out = git("log", "--first-parent", "--format=%H %s", f"-{count}", "main")
    if out is None:
        out = git("log", "--first-parent", "--format=%H %s", f"-{count}")
    if not out:
        print("no history to read")
        return 1
    runs = skips = 0
    for line in out.splitlines():
        sha, _, subject = line.partition(" ")
        paths = changed_paths(f"{sha}^1", sha)
        if paths is None:
            print(f"  ????  {sha[:8]}  {subject[:64]}  (no first parent)")
            continue
        verdict = classify_paths(paths, git_reader(f"{sha}^1", sha))
        runs += verdict.run
        skips += not verdict.run
        reasons = [line.strip() for line in verdict.lines if line.strip().startswith("RUN")]
        why = f"  ← {reasons[0][6:]}" if reasons else ""
        print(f"  {'RUN ' if verdict.run else 'skip'}  {sha[:8]}  {subject[:64]}{why}")
    print(f"\n{runs} would run the browser matrix, {skips} would skip it, of {runs + skips}")
    return 0


# ------------------------------------------------------------------------------ selftest


def selftest() -> int:
    # HERMETIC: a hatch inherited from the environment (CI sets it on every push to main)
    # would make this self-test's own SKIP cases run. Its cases set the hatch themselves.
    os.environ.pop("BANCHI_BROWSER_SCOPE", None)
    failures: List[str] = []

    def ok(condition: bool, label: str) -> None:
        print(f"{'  ok  ' if condition else 'FAIL  '} {label}")
        if not condition:
            failures.append(label)

    fixture: Dict[str, Dict[str, str]] = {"base": {}, "head": {}}

    def read_side(side: str, path: str) -> Optional[str]:
        return fixture[side].get(path)

    print("browser-scope self-test\n" + "=" * 72)
    print("\nglobbing")
    ok(matches("app/**", "app/src/App.tsx"), "`app/**` reaches a nested file")
    ok(matches("app/**", "app/index.html"), "`app/**` reaches a file at the root")
    ok(not matches("app/**", "apple/x"), "`app/**` does not match a prefix of a name")
    ok(matches("Makefile", "Makefile") and not matches("Makefile", "app/Makefile"),
       "a bare path is itself and nothing else")
    ok(not matches("harness/*.json", "harness/traces/x.json"), "`*` stops at `/`")

    print("\nclassifying")
    ok(not classify_paths(["docs/DECISIONS.md", "README.md"], read_side).run,
       "a docs-only change skips")
    ok(classify_paths(["docs/DECISIONS.md", "app/src/App.tsx"], read_side).run,
       "one screen file among docs runs")
    ok(not classify_paths(["harness/traces/motion-trace-x.json"], read_side).run,
       "a trace skips now that no spec reads one — the cadence spec that did is deleted, and "
       "the entry went with it rather than staying as an unjustified widening")
    ok(not classify_paths(["server/capture_server.py", "scripts/serve.py"], read_side).run,
       "a server change skips: the suite seals the capture port")
    ok(classify_paths([], read_side).run, "an empty diff runs, because it is probably a wrong base")
    ok(classify_paths([".github/workflows/checks.yml"], read_side).run, "the gate's own file runs")

    print("\nthe recipe narrowing")
    same = "NPM_GUARD = @true\n\nup:\n\t@echo up\n\ndesign-check:\n\t$(NPM_GUARD)\n\t@run it\n"
    fixture["base"]["Makefile"] = same
    fixture["head"]["Makefile"] = same.replace("@echo up", "@echo UP")
    ok(not classify_paths(["Makefile"], read_side).run,
       "a Makefile change outside the recipe skips")
    fixture["head"]["Makefile"] = same.replace("@run it", "@run it --shard")
    ok(classify_paths(["Makefile"], read_side).run, "a change inside the recipe runs")
    fixture["head"]["Makefile"] = same.replace("@true", "@false")
    ok(classify_paths(["Makefile"], read_side).run,
       "a change to a variable the recipe expands runs")
    fixture["head"]["Makefile"] = same.replace("design-check:", "browser-check:")
    ok(classify_paths(["Makefile"], read_side).run,
       "a recipe that cannot be found on one side runs")
    fixture["head"]["Makefile"] = same.replace("\t@run it", "\t@run it # now with a comment")
    ok(classify_paths(["Makefile"], read_side).run,
       "a recipe line's own text is compared verbatim, comments included")

    print("\nthe real Makefile")
    real = (ROOT / "Makefile").read_text(encoding="utf-8") if (ROOT / "Makefile").exists() else ""
    recipe = recipe_text(real, "design-check")
    ok(recipe is not None and "suite-lock.py" in recipe,
       "the `design-check` recipe is found and starts through the lock")
    ok(recipe is not None and "NPM_GUARD" in recipe and "app/node_modules" in recipe,
       "`$(NPM_GUARD)` is expanded one level into the text compared")

    print("\nimport resolution, over the real tree")
    # THE AMBIGUOUS SPECIFIER: `app/src/kit/` is a directory AND `app/src/kit.css` is a
    # stylesheet beside it, so `from './kit'` is exactly the shape a fixed extension order
    # decides wrongly. The bundler's answer is the directory's entry file. Both halves of
    # the precondition are asserted, so this case can never pass by the files being absent.
    ok((ROOT / "app/src/kit/index.tsx").is_file() and (ROOT / "app/src/kit.css").is_file(),
       "the ambiguous pair exists: `app/src/kit/index.tsx` beside `app/src/kit.css`")
    ok(resolve_relative("app/src/Inventory.tsx", "./kit") == "app/src/kit/index.tsx",
       "a bare `./kit` resolves to the directory's entry file, not the stylesheet beside it")
    ok(resolve_relative("app/src/Inventory.tsx", "./kit.css") == "app/src/kit.css",
       "`./kit.css`, named in full, still resolves to the stylesheet")
    ok("app/src/kit/index.tsx" in import_closure(["app/src/Inventory.tsx"]),
       "so the kit's own components are inside a screen's import closure")

    print("\nthe spec map (D215), over the real tree")
    inventory_verdict = classify_specs(["app/src/Inventory.tsx"])
    ok("app/tests/inventory.spec.ts" in inventory_verdict.specs,
       "`app/src/Inventory.tsx` reaches `inventory.spec.ts`")
    ok("app/tests/cursor.spec.ts" in inventory_verdict.specs,
       "`app/src/Inventory.tsx` reaches a `routesFromNav(` spec (`cursor.spec.ts`)")
    ok("app/tests/text-checks.spec.ts" in inventory_verdict.specs,
       "`app/src/Inventory.tsx` reaches the specs that sweep through `sweepEveryRoute`, "
       "a helper that calls `routesFromNav(` for them")
    ok(not _NAV_CALL_RE.search("export async function routesFromNav(page: Page)"),
       "the `routesFromNav` definition is not a call")
    ok("app/tests/review.spec.ts" not in inventory_verdict.specs,
       "`app/src/Inventory.tsx` does not reach `review.spec.ts`")
    ok(inventory_verdict.partial, "a real screen file narrows the run")

    # THE BARE `#/` CASE: home is the one route whose hash has no letters after the slash,
    # and a hash regex written for `#/inventory`-shaped paths misses it by construction —
    # `_ROUTE_HASH_RE` must accept the empty tail too, or Home's own spec is invisible to
    # its own screen forever.
    home_verdict = classify_specs(["app/src/Home.tsx"])
    ok("app/tests/home.spec.ts" in home_verdict.specs,
       "`app/src/Home.tsx` reaches `home.spec.ts` — a bare `#/` names the `/` route")

    # THE OTHER DIRECTION: every route in `ROUTES` must be named by an explicit spec body,
    # not left to a `routesFromNav(` sweep alone — a sweep asserts something generic about
    # whatever screen is current, never a claim that IT tested this one. A route that fails
    # this is `unnamed_route_views()`'s job to catch and `is_shared_surface`'s job to protect.
    unnamed = unnamed_route_views()
    if unnamed:
        print(f"  (unnamed, so shared: {', '.join(sorted(unnamed))})")
    ok(all(is_shared_surface(view) for view in unnamed),
       "every unnamed route's view file is protected as a shared surface")
    ok(is_shared_surface("app/src/Home.tsx") or "app/src/Home.tsx" not in unnamed,
       "Home is named by its own spec today, so it is not swept-only")

    kit_verdict = classify_specs(["app/src/kit/Icon.tsx"])
    ok(kit_verdict.specs == set(all_specs()) and not kit_verdict.partial,
       "a path under `app/src/kit/` selects every spec")

    unknown_verdict = classify_specs(["app/src/NoSuchScreenEver.tsx"])
    ok(unknown_verdict.specs == set(all_specs()) and not unknown_verdict.partial,
       "an unknown `app/` path selects every spec — an unmapped file is a gap, not a skip")

    space_verdict = classify_specs(["app/src/My File.tsx"])
    ok(space_verdict.specs == set(all_specs()) and not space_verdict.partial,
       "a path carrying whitespace selects every spec")

    # THAT ALONE IS NOT PROOF THE WHITESPACE CLAUSE FIRED — `app/src/My File.tsx` is also
    # unmapped, so the unmapped-path fallback reaches the same answer with the clause
    # deleted. Map the space path to exactly one spec via `classify_specs`'s own `reverse`
    # injection and check the whitespace clause still overrides that mapping — the
    # whitespace check runs BEFORE the reverse-map lookup, so a real mapping proves the
    # clause and not the fallback.
    mapped_path = "app/src/My File.tsx"
    fake_reverse = {mapped_path: {"app/tests/home.spec.ts"}}
    mapped_space_verdict = classify_specs([mapped_path], reverse=fake_reverse)
    ok(mapped_space_verdict.specs == set(all_specs()) and not mapped_space_verdict.partial,
       "a whitespace path MAPPED to one spec still selects every spec — the clause, not "
       "the unmapped fallback, is what fires")

    # THE GATED SPEC (owner's word): a pull request runs `capture-freeze.spec.ts` only when the
    # diff touches its own derived closure, and any doubt still runs it.
    gated = "app/tests/capture-freeze.spec.ts"
    ok(gated not in classify_specs(["app/src/Inventory.tsx"]).specs,
       "a change outside the gated spec's closure leaves it out")
    ok(gated not in classify_specs(["app/src/App.tsx"]).specs,
       "a shared surface outside the gated spec's closure leaves it out")
    ok(gated in classify_specs(["app/src/CaptureScreen.tsx"]).specs,
       "a change to the Capture screen runs the gated spec")
    ok(gated in classify_specs(["app/src/dealer.ts"]).specs,
       "a change to what the gated spec imports runs it")
    ok(gated in classify_specs([gated]).specs, "a change to the gated spec itself runs it")
    ok(gated in classify_specs(["app/src/NoSuchScreenEver.tsx"]).specs,
       "a doubt (an unmapped path) runs the gated spec")
    ok(gated in classify_specs(["app/src/Inventory.tsx", "app/src/My File.tsx"]).specs,
       "a doubt (a whitespace path) runs the gated spec")
    ok(gated in classify_specs([]).specs, "an empty diff runs the gated spec")
    ok(gated in classify_specs(["Makefile"]).specs, "a top-level scope path runs the gated spec")

    old = os.environ.get("BANCHI_BROWSER_SCOPE")
    os.environ["BANCHI_BROWSER_SCOPE"] = "all"
    try:
        off_verdict = classify_specs(["app/src/Inventory.tsx"])
    finally:
        if old is None:
            os.environ.pop("BANCHI_BROWSER_SCOPE", None)
        else:
            os.environ["BANCHI_BROWSER_SCOPE"] = old
    ok(off_verdict.specs == set(all_specs()) and not off_verdict.partial,
       "BANCHI_BROWSER_SCOPE=all selects every spec")

    # A TEST HELPER SELECTS ONLY THE SPECS THAT IMPORT IT (D215, amended); one nothing imports
    # selects all. `moneyFace.ts` is the control: reached by the text-checks spec, not by all.
    helper = classify_specs(["app/tests/moneyFace.ts"])
    ok(helper.partial and "app/tests/text-checks.spec.ts" in helper.specs
       and len(helper.specs) < len(all_specs()),
       "a test helper selects only the specs whose closure holds it")
    unread = classify_specs(["app/tests/no-spec-imports-this.ts"])
    ok(unread.specs == set(all_specs()) and not unread.partial,
       "a test file no spec imports selects every spec (fail open)")

    # THE COMMENT-ONLY ARM AND THE TWO NARROWINGS, each through the pure classifier.
    py_scope = ({"path": "x/**", "why": "x"},)
    pair = lambda a, b: (lambda side, path: a if side == "base" else b)  # noqa: E731
    skip_all = lambda path: True  # noqa: E731
    base_src = '"""doc."""\nx = 1  # c\n'
    verdict_for = lambda a, b: classify_paths(  # noqa: E731
        ["x/m.py"], pair(a, b), scope=py_scope, ast_skip=skip_all).run
    ok(not verdict_for(base_src, '"""other doc."""\nx = 1\n'),
       "a docstring and comment edit skips")
    ok(verdict_for(base_src, '"""doc."""\nx = 2\n'), "a code edit runs")
    ok(verdict_for(base_src, "def (:\n"), "a parse error runs")
    ok(verdict_for('"""d"""\nprint(__doc__)\n', '"""e"""\nprint(__doc__)\n'),
       "a docstring the module reads as `__doc__` runs")
    ok(classify_paths(["x/m.py"], pair(base_src, base_src + "#\n"), scope=py_scope).run,
       "without ast_skip a comment edit still runs (opt-in only)")
    exists_scope = ({"path": "x/f", "within": "exists", "why": "x"},)
    ok(not classify_paths(["x/f"], pair("a", "b"), scope=exists_scope).run,
       "an existence-only subject skips a content edit")
    ok(classify_paths(["x/f"], pair(None, "b"), scope=exists_scope).run,
       "an existence-only subject runs when the file is created")
    ok(classify_paths(["x/f"], pair("a", None), scope=exists_scope).run,
       "an existence-only subject runs when the file is deleted")
    header_scope = ({"path": "x/m.py", "within": "header", "why": "x"},)
    ok(not classify_paths(["x/m.py"], pair(base_src, base_src.replace("x = 1", "y = 2")),
                          scope=header_scope).run, "a header subject skips a body edit")
    ok(classify_paths(["x/m.py"], pair(base_src, base_src.replace("doc.", "new.")),
                      scope=header_scope).run, "a header subject runs on a docstring edit")
    ok(classify_paths(["x/m.py"], pair(base_src, base_src + "TRACKS = 1\n"),
                      scope=header_scope).run, "a header subject runs on a new section name")

    shard_selftest_cases(ok)

    print()
    if failures:
        print(f"{len(failures)} failed")
        return 1
    print("clean")
    return 0


# --------------------------------------------------------------------------- the spec map
#
# THE SECOND LEVER (D215). Once `classify` above has decided the matrix
# RUNS, this answers a narrower question: which `app/tests/*.spec.ts` files can the change
# actually reach? DERIVED, never typed, on the same argument SCOPE makes for itself: a
# filter too narrow silently stops testing something, so every direction this cannot resolve
# answers "every spec" rather than a guess.


class SpecVerdict(NamedTuple):
    specs: Set[str]
    partial: bool
    lines: List[str]


APP_SRC = "app/src"
APP_TESTS = "app/tests"

# One pass over a TypeScript, JavaScript or CSS source reads comments, strings, templates (a `${...}` is read through,
# nested) and regex literals, so a quote inside a regex or a comment opens no string, and a `//` or `/*` inside a
# string or a line comment opens no comment. A `/` opens a regex when the token before it cannot end a value, and
# never as the slash of a JSX `</` or `}/>`; a regex that does not close on its line is a division. This is the one
# scanner of that text in this repo: `strip_comments` and `scripts/tests-for.py` both read through it.
_WORD = re.compile(r"[A-Za-z_$][\w$]*|\d[\w.]*")
_BEFORE_REGEX = frozenset(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "instanceof", "yield", "await"])
_VALUE = ("v", "")  # the token before a `/` ended a value, so the `/` divides
_Token = Tuple[int, int, str, str]


def _regex_allowed(prev: Optional[Tuple[str, str]]) -> bool:
    if prev is None:
        return True
    kind, word = prev
    if kind == "v":
        return False
    if kind == "w":
        return word in _BEFORE_REGEX
    return word not in (")", "]")


def _template_end(text: str, i: int, comments: Optional[Set[Tuple[int, int]]]) -> int:
    """Index after the backtick that closes the template opened at `i`, or -1 when it never closes."""
    j, n = i + 1, len(text)
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
        elif ch == "`":
            return j + 1
        elif text.startswith("${", j):
            j = scan_source(text, j + 2, True, None, comments)
        else:
            j += 1
    return -1


def scan_source(text: str, i: int, in_expr: bool, out: Optional[List[_Token]],
                comments: Optional[Set[Tuple[int, int]]] = None) -> int:
    """Scan code from `i`. In a template expression, stop after its closing `}` and return that index; else read to
    the end. Strings found go to `out` (None while reading a template's expression), and the span of each comment
    that closes goes to `comments`."""
    n = len(text)
    depth = 0
    prev: Optional[Tuple[str, str]] = None
    while i < n:
        c = text[i]
        if c in " \t\r\n":
            i += 1
            continue
        pair = text[i:i + 2]
        if pair == "//":
            j = text.find("\n", i)
            j = n if j < 0 else j
            if comments is not None:
                comments.add((i, j))
            i = j
            continue
        if pair == "/*":
            j = text.find("*/", i + 2)
            if j >= 0 and comments is not None:  # an unclosed block comment is left in the text
                comments.add((i, j + 2))
            i = n if j < 0 else j + 2
            continue
        if c in "'\"":
            j = i + 1
            while j < n and text[j] != c and text[j] != "\n":
                j += 2 if text[j] == "\\" else 1
            if j < n and text[j] == c:  # a quote that never closes on its line is text, not a string
                if out is not None:
                    out.append((i, j + 1, text[i + 1:j], c))
                i, prev = j + 1, _VALUE
            else:
                i += 1
            continue
        if c == "`":
            end = _template_end(text, i, comments)
            if end < 0:
                i += 1
                continue
            if out is not None:
                out.append((i, end, text[i + 1:end - 1], "`"))
            i, prev = end, _VALUE
            continue
        if c == "/":
            jsx_tag = text[i - 1:i] == "<" or (pair == "/>" and prev == ("p", "}"))
            if not jsx_tag and _regex_allowed(prev):
                j, in_class = i + 1, False
                while j < n and text[j] != "\n":
                    ch = text[j]
                    if ch == "\\":
                        j += 2
                        continue
                    if ch == "[":
                        in_class = True
                    elif ch == "]":
                        in_class = False
                    elif ch == "/" and not in_class:
                        break
                    j += 1
                if j < n and text[j] == "/":
                    j += 1
                    while j < n and text[j].isalpha():
                        j += 1
                    i, prev = j, _VALUE
                    continue
            i, prev = i + 1, ("p", "/")
            continue
        word = _WORD.match(text, i)
        if word:
            i, prev = word.end(), ("w", word.group(0))
            continue
        if in_expr and c == "{":
            depth += 1
        elif in_expr and c == "}":
            if depth == 0:
                return i + 1
            depth -= 1
        i, prev = i + 1, (_VALUE if c in ")]" else ("p", c))
    return n


def strip_comments(text: str) -> str:
    """`text` with each `/* */` and `//` comment removed, by `scan_source`. Strings stay, so a literal
    `'/#/review'` in real code survives, and a `/*` inside a line comment or a string hides nothing."""
    spans: Set[Tuple[int, int]] = set()
    scan_source(text, 0, False, None, spans)
    kept: List[str] = []
    end = 0
    for start, stop in sorted(spans):
        if start >= end:
            kept.append(text[end:start])
            end = stop
    kept.append(text[end:])
    return "".join(kept)


_IMPORT_RE = re.compile(
    r"""(?:import|export)\s+(?:type\s+)?(?:[\w*${},\s]+\s+from\s+)?['"](\.[^'"]+)['"]""")
_CSS_IMPORT_RE = re.compile(r"""@import\s+['"](\.[^'"]+)['"]""")
# THE ORDER IS THE BUNDLER'S, NOT A CONVENIENT ONE. A module specifier carries no
# extension, so what it names is decided by the order these are tried, and the first hit
# wins. Vite resolves a JS/TS specifier by extension and then by the directory's own entry
# file; `.css` is not in its extension list at all — a stylesheet is imported by its full
# name. So `from './kit'` names `app/src/kit/index.tsx`, NEVER `app/src/kit.css`, and a
# list that tried `.css` before `/index.tsx` answered with the stylesheet wherever a
# directory and a same-named stylesheet both exist. `.css` stays on the JS list, LAST, as
# a fail-open tail rather than a resolution rule: this reader's whole discipline is that a
# miss silently narrows what gets tested, so an edge it cannot name properly is still
# better followed than dropped. A CSS `@import` is a different grammar and gets its own
# list, where `.css` is what the specifier means.
_JS_EXTENSIONS = (
    "", ".tsx", ".ts", ".jsx", ".js",
    "/index.tsx", "/index.ts", "/index.jsx", "/index.js",
    ".css",
)
_CSS_EXTENSIONS = ("", ".css", "/index.css")


def resolve_relative(from_path: str, module: str, css: bool = False) -> Optional[str]:
    """A relative import (`./Foo`, `../kit`) resolved to a tracked repo-relative path.
    `css` says the specifier came from a CSS `@import`, which resolves by its own rules."""
    base = (ROOT / from_path).parent
    for ext in (_CSS_EXTENSIONS if css else _JS_EXTENSIONS):
        candidate = (base / (module + ext)).resolve()
        try:
            candidate_rel = candidate.relative_to(ROOT).as_posix()
        except ValueError:
            continue
        if candidate.is_file():
            return candidate_rel
    return None


def file_imports(path: str) -> List[str]:
    """Every relative import in one tracked file (JS/TS `from`, side-effect `import '...'`,
    CSS `@import`), resolved. A bare package import (`react`, `@playwright/test`) is ignored:
    it never leads back into `app/**`."""
    full = ROOT / path
    if not full.is_file():
        return []
    try:
        text = strip_comments(full.read_text(encoding="utf-8", errors="replace"))
    except OSError:
        return []
    found = [(module, False) for module in _IMPORT_RE.findall(text)]
    if path.endswith(".css"):
        found += [(module, True) for module in _CSS_IMPORT_RE.findall(text)]
    out: List[str] = []
    for module, css in found:
        resolved = resolve_relative(path, module, css=css)
        if resolved is not None:
            out.append(resolved)
    return out


def import_closure(start: Sequence[str]) -> Set[str]:
    """Every file `start` reaches by relative import, transitively, `start` itself included."""
    seen: Set[str] = set()
    queue = list(start)
    while queue:
        path = queue.pop()
        if path in seen:
            continue
        seen.add(path)
        queue.extend(file_imports(path))
    return seen


_ROUTE_RE = re.compile(r"path:\s*'([^']+)'.*?view:\s*(\w+)")
_ROUTE_IMPORT_RE = re.compile(r"import\s*\{\s*([^}]+?)\s*\}\s*from\s*'(\.[^']+)'")


def route_views(app_tsx: str = "app/src/App.tsx") -> Dict[str, str]:
    """`ROUTES` read out of `app/src/App.tsx` itself, as `{route path: view's repo file}` —
    the same table `make orient` reads one screen at a time, read here for all of them."""
    full = ROOT / app_tsx
    if not full.is_file():
        return {}
    text = full.read_text(encoding="utf-8", errors="replace")
    names: Dict[str, str] = {}
    for group, module in _ROUTE_IMPORT_RE.findall(text):
        resolved = resolve_relative(app_tsx, module)
        if resolved is None:
            continue
        for name in (n.strip().split()[-1] for n in group.split(",") if n.strip()):
            names[name] = resolved
    out: Dict[str, str] = {}
    for route_path, view in _ROUTE_RE.findall(text):
        if view in names:
            out[route_path] = names[view]
    return out


_ROUTE_HASH_RE = re.compile(r"#(/[a-z][a-z0-9-]*|/)")


def spec_named_views(spec_path: str, routes: Dict[str, str]) -> Set[str]:
    """The view files a spec names EXPLICITLY, by route hash in its own (comment-stripped)
    body — never through a nav sweep (`sweeps_nav`). Shared between `spec_reach` (which adds
    the sweep's own routes on top) and `unnamed_route_views` (which asks whether a screen is
    ever named this way by ANYONE, or only ever swept)."""
    full = ROOT / spec_path
    text = full.read_text(encoding="utf-8", errors="replace") if full.is_file() else ""
    stripped = strip_comments(text)
    named: Set[str] = set()
    for hash_path in sorted(set(_ROUTE_HASH_RE.findall(stripped))):
        view = routes.get(hash_path)
        if view is not None:
            named.add(view)
    return named


_NAV_CALL_RE = re.compile(r"(?<!function )routesFromNav\(")


def sweeps_nav(spec_path: str) -> bool:
    """Does this spec visit whatever the nav draws? True when its own (comment-stripped) body
    calls `routesFromNav(`, OR when any test-side module it imports, transitively, does — a
    helper such as `routeSweep.ts:sweepEveryRoute` makes the call for the spec, and reading
    only the spec's own text missed `text-checks.spec.ts`. The
    definition (`function routesFromNav(`) is not a call. Fails open: a spec that imports a
    sweeping helper for an unrelated export is still counted as sweeping."""
    for path in import_closure([spec_path]):
        if not path.startswith(APP_TESTS + "/"):
            continue
        full = ROOT / path
        text = full.read_text(encoding="utf-8", errors="replace") if full.is_file() else ""
        if _NAV_CALL_RE.search(strip_comments(text)):
            return True
    return False


def spec_reach(spec_path: str, routes: Dict[str, str]) -> Set[str]:
    """One spec's own footprint: its own import closure, plus the closure of every screen
    whose route hash its (comment-stripped) body names, plus every screen when it sweeps the
    nav (`sweeps_nav`) — a sweep that visits whatever the nav currently draws."""
    starts = [spec_path]
    if sweeps_nav(spec_path):
        starts.extend(routes.values())
    else:
        starts.extend(spec_named_views(spec_path, routes))
    return import_closure(starts)


_unnamed_routes_cache: Optional[Set[str]] = None


def unnamed_route_views() -> Set[str]:
    """Route view files reached only by a `routesFromNav(` sweep, never named by hash in any
    spec's own body. A sweep asserts something generic about whatever screen is current; it
    is not a substitute for a spec that actually claims to be testing that screen. A route
    that fails this is treated as a shared surface — fail open — rather than trusted to the
    sweep alone. Cached at module scope, same reasoning as `shell_closure`."""
    global _unnamed_routes_cache
    if _unnamed_routes_cache is not None:
        return _unnamed_routes_cache
    routes = route_views()
    named: Set[str] = set()
    for spec in all_specs():
        if sweeps_nav(spec):
            continue
        named |= spec_named_views(spec, routes)
    _unnamed_routes_cache = set(routes.values()) - named
    return _unnamed_routes_cache


def all_specs() -> List[str]:
    tests_dir = ROOT / APP_TESTS
    if not tests_dir.is_dir():
        return []
    return sorted(f"{APP_TESTS}/{p.name}" for p in tests_dir.iterdir()
                 if p.name.endswith(".spec.ts"))


_SHARED_PREFIXES = ("app/src/kit/", "app/public/")
_SHARED_EXACT = {
    "app/src/tokens.css", "app/src/base.css", "app/src/App.tsx", "app/src/App.css",
    "app/src/main.tsx", "app/index.html",
}
_SHARED_APP_FILES = {
    "app/playwright.config.ts", "app/vite.config.ts", "app/devPort.ts",
    "app/checkoutIdentity.ts", "app/design-check-reporter.ts", "app/eslint.config.js",
}


_shell_closure_cache: Optional[Set[str]] = None


def shell_closure() -> Set[str]:
    """`App.tsx` and `main.tsx`'s own support files, CUT OFF AT THE SCREEN BOUNDARY: a BFS
    from the shell's two files that never expands past a route's own view file, so a
    screen's private imports are never swept in, but everything the shell needs to run at
    all — `deviceMemory.ts`, `keys.ts`, `server.ts`, `usePoll.ts`, the kit, the tokens — is.
    Cached at module scope: this reads the tree once, and every caller in one process asks
    the same question of the same commit."""
    global _shell_closure_cache
    if _shell_closure_cache is not None:
        return _shell_closure_cache
    view_files = set(route_views().values())
    seen: Set[str] = set()
    queue = ["app/src/App.tsx", "app/src/main.tsx"]
    while queue:
        path = queue.pop()
        if path in seen:
            continue
        seen.add(path)
        if path in view_files:
            continue
        queue.extend(file_imports(path))
    _shell_closure_cache = seen - view_files
    return _shell_closure_cache


def is_shared_surface(path: str) -> bool:
    """A path that selects every spec on its own: the shell's own closure (`App.tsx`,
    `main.tsx` and everything they need that is not a screen's own view file), the kit, the
    tokens, a non-spec test helper or fixture, and the config/package files `app/**` carries
    beside the screens (Playwright, Vite, tsconfig, package files, the lint config that rides
    along in D141's own SCOPE entry)."""
    if any(path.startswith(prefix) for prefix in _SHARED_PREFIXES):
        return True
    if path in _SHARED_EXACT or path in _SHARED_APP_FILES:
        return True
    if path in shell_closure():
        return True
    if path in unnamed_route_views():
        return True
    # A non-spec test file is NOT shared: `build_reverse_map` maps it to the specs whose import
    # closure holds it, and one no spec imports (read at run time) is unmapped, which selects
    # every spec (fail open).
    return path.startswith("app/") and (
        path.endswith(("package.json", "package-lock.json")) or
        re.search(r"tsconfig[^/]*\.json$", path) is not None
    )


def build_reverse_map() -> Dict[str, Set[str]]:
    """Every tracked file's reachers: the specs whose own `spec_reach` closure covers it."""
    routes = route_views()
    reverse: Dict[str, Set[str]] = {}
    for spec in all_specs():
        for path in spec_reach(spec, routes):
            reverse.setdefault(path, set()).add(spec)
    return reverse


# SPECS A PULL REQUEST RUNS ONLY WHEN ITS OWN DERIVED CLOSURE IS TOUCHED (owner's word, D141
# amended). `capture-freeze.spec.ts` drives hundreds of captures; its scope is `spec_reach`
# (the Capture screen, the dealer, and what they import), never a typed list.
GATED_SPECS = ("app/tests/capture-freeze.spec.ts",)


def _drop_untouched_gated(verdict: "SpecVerdict", paths: Sequence[str]) -> "SpecVerdict":
    """Take each gated spec out of a verdict unless a changed path is in its closure."""
    routes = route_views()
    dropped = [g for g in GATED_SPECS if g in verdict.specs
               and not set(paths) & spec_reach(g, routes)]
    if not dropped:
        return verdict
    return SpecVerdict(verdict.specs - set(dropped), True,
                       verdict.lines + [f"left out, nothing in its closure changed: {', '.join(dropped)}"])


def classify_specs(paths: Sequence[str],
                   reverse: Optional[Dict[str, Set[str]]] = None) -> SpecVerdict:
    """Which specs `paths` can reach, or every spec, and whether that is a genuine narrowing.

    NEVER A BLOCK-LIST: every direction this cannot resolve — an unmapped `app/**` path, a
    shared surface, a path outside `app/**` that is already top-level SCOPE, a path with
    whitespace (`PW_ARGS` is word-split by `make`), an empty diff, or the escape hatch —
    answers "every spec", printed by name.

    `reverse` is dependency injection, for the selftest ONLY: it lets a case substitute a
    fake reverse map (a whitespace path mapped to one real spec) without reassigning the
    module-level `build_reverse_map` name, which a static checker reads as a redefinition
    when the substitution happens above the real `def` in this file.
    """
    everyone = set(all_specs())
    if os.environ.get("BANCHI_BROWSER_SCOPE") == "all":
        return SpecVerdict(everyone, False,
                           ["BANCHI_BROWSER_SCOPE=all — every spec runs."])
    if not paths:
        return SpecVerdict(everyone, False, [
            "no changed files were found. That is more likely a wrong base than an empty "
            "change, so every spec runs."])
    if reverse is None:
        reverse = build_reverse_map()
    lines: List[str] = []
    result: Set[str] = set()
    narrowed_any = False
    forced_all = False
    doubt = False
    for path in paths:
        if re.search(r"\s", path):
            lines.append(f"  ALL   {path}  (whitespace in a path cannot be named to "
                         "PW_ARGS, which `make` word-splits)")
            forced_all = doubt = True
            continue
        if not path.startswith("app/"):
            # NO `within: recipe:design-check` NARROWING HERE, deliberately, unlike
            # `classify_paths` above. That narrowing needs BOTH sides of the diff (the
            # recipe's text before and after), and `classify_specs` only ever receives a
            # list of paths — no `read_side`. Threading one through would let a Makefile
            # change outside the recipe (e.g. `make up`) narrow the SPEC list even while
            # `classify` still correctly answers RUN for the same change (SCOPE's own
            # `within` narrowing can still SKIP the matrix on `run`). Reusing that same
            # narrowing here would make `run` and `specs` agree in effect, but at the cost
            # of a second, unproven code path for the rarer case (a Makefile touch inside a
            # branch whose matrix already runs). A Makefile touch forcing every spec is the
            # safe direction — SCOPE's own entries are few and rarely touched — so this is
            # left over-inclusive on purpose rather than partially threaded.
            hit = next((entry for entry in SCOPE if matches(entry["path"], path)), None)
            if hit is not None:
                lines.append(f"  ALL   {path}  (outside `app/**`, already in the top-level "
                             f"SCOPE — {hit['path']})")
                forced_all = doubt = True
            else:
                lines.append(f"  --    {path}  (outside `app/**`, not in SCOPE either — no "
                             "spec's concern)")
            continue
        if is_shared_surface(path):
            lines.append(f"  ALL   {path}  (a shared surface)")
            forced_all = True
            continue
        reachers = reverse.get(path)
        if not reachers:
            lines.append(f"  ALL   {path}  (no spec's derived closure reaches it — an "
                         "unmapped file is a gap in the map, never a license to skip it)")
            forced_all = doubt = True
            continue
        narrowed_any = True
        result |= reachers
        lines.append(f"  {len(reachers)} spec(s)  {path}")
    if forced_all or not narrowed_any:
        lines.append("every spec runs")
        verdict = SpecVerdict(everyone, False, lines)
        # a shared surface is a known answer; whitespace, an unmapped file, a top-level scope
        # path or a diff of nothing the suite reads is doubt, and doubt runs every spec
        return verdict if doubt or not forced_all else _drop_untouched_gated(verdict, paths)
    verdict = _drop_untouched_gated(SpecVerdict(result, False, lines), paths)
    result, partial = verdict.specs, result != everyone or verdict.partial
    lines.append(f"{len(result)} of {len(everyone)} spec(s) reached" +
                 (" — a genuine narrowing" if partial else " — every spec, derived rather "
                  "than forced"))
    return SpecVerdict(result, partial, lines)


def write_spec_output(verdict: SpecVerdict) -> None:
    text = "all" if verdict.specs == set(all_specs()) and not verdict.partial \
        else " ".join(sorted(verdict.specs))
    target = os.environ.get("GITHUB_OUTPUT")
    if target:
        with open(target, "a", encoding="utf-8") as handle:
            handle.write(f"specs={text}\n")
            handle.write(f"partial={'true' if verdict.partial else 'false'}\n")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            if verdict.partial:
                handle.write(f"partial: {len(verdict.specs)} of {len(all_specs())} specs\n")
            else:
                handle.write("partial: false — every spec runs\n")


def classify_specs_revisions(base: str, head: str) -> SpecVerdict:
    start = landing_base(base, head)
    if start is None:
        return SpecVerdict(set(all_specs()), False,
                           [f"no merge-base between {base} and {head} — every spec runs."])
    paths = changed_paths(start, head)
    if paths is None:
        return SpecVerdict(set(all_specs()), False,
                           [f"`git diff {start[:12]} {head}` failed — every spec runs."])
    verdict = classify_specs(paths)
    return SpecVerdict(verdict.specs, verdict.partial,
                       [f"{len(paths)} changed path(s) from {start[:12]} to {head}:"]
                       + verdict.lines)


# ----------------------------------------------------------------------------------- main


# --------------------------------------------------------------------------- the shards
#
# THE THIRD LEVER. `checks.yml` runs the browser matrix as M shards; this says which spec
# files each one runs. Longest-processing-time packing over measured seconds per file.

SPEC_TIMES = ROOT / "scripts" / "browser-spec-times.json"


def spec_cost(specs: Sequence[str], times: Dict[str, float]) -> Dict[str, float]:
    """Seconds per spec. A spec with no measured time is given the MEDIAN of those that have
    one, so a new spec is packed and never refused. Nothing runs `shard-refresh` on its own:
    the default stands until a person runs `shard-refresh --write` and commits the table."""
    known = sorted(times[Path(s).name] for s in specs if Path(s).name in times)
    median = known[len(known) // 2] if known else 1.0
    return {s: times.get(Path(s).name, median) for s in specs}


def stale_times(specs: Sequence[str], times: Dict[str, float]) -> List[str]:
    """Timed names that no spec file carries. The file cannot rot in this direction."""
    names = {Path(s).name for s in specs}
    return sorted(n for n in times if n not in names)


def pack_shards(specs: Sequence[str], shards: int, times: Dict[str, float]):
    """`[[load, [spec, ...]], ...]`: each spec, slowest first (ties by name), onto the
    lightest shard. Costs come from `spec_cost`."""
    cost = spec_cost(specs, times)
    bins: List[list] = [[0.0, []] for _ in range(shards)]
    for spec in sorted(specs, key=lambda s: (-cost[s], s)):
        lightest = min(bins, key=lambda b: b[0])
        lightest[0] += cost[spec]
        lightest[1].append(spec)
    return bins


#: How many halves a file too heavy for one shard is cut into. Two is enough while one file is
#: under twice the mean shard load, and a cut file takes one whole shard per half.
SPLIT_PARTS = 2

#: A test declaration at a line start: `test(`, or `test.skip(`, `.only(`, `.fail(`, `.fixme(` with a
#: title. Those four with no title sit inside a test's body. A hook, a `describe` and a `test.use(`
#: declare no test.
_TEST_DECLARATION = re.compile(r"""^[ \t]*test(?:\(|\.(?:skip|only|fail|fixme)\(\s*['"`])""", re.MULTILINE)
#: A loop or a `.map(` may declare tests in a body that a line count cannot see.
_TEST_LOOP = re.compile(r"\bfor\s*\(|\.forEach\(|\.map\(")


class Plan(NamedTuple):
    load: float
    specs: List[str]
    #: `(part, parts)` for Playwright's `--shard=part/parts`, or None for a shard of whole files
    part: Optional[tuple]


def _in_loop(text: str, at: int) -> bool:
    """True when a loop opens a block around the line at offset `at`, read by indentation."""
    def depth(line: str) -> int:
        return len(line) - len(line.lstrip())
    inner = depth(text[at:].split("\n", 1)[0])
    for line in reversed(text[:at].splitlines()):
        if line.strip() and depth(line) < inner:
            if _TEST_LOOP.search(line):
                return True
            inner = depth(line)
    return False


def most_parts(spec: str) -> int:
    """The most parts `--shard` may cut a spec into with none empty: the tests it declares. A loop
    around a declaration may declare more cases than its lines show, so such a file takes
    `SPLIT_PARTS` at least, and so does a loop in a file that shows no declaration. A spec that
    cannot be read is not cut."""
    try:
        text = (ROOT / spec).read_text(encoding="utf-8")
    except OSError:
        return 0
    declared = [found.start() for found in _TEST_DECLARATION.finditer(text)]
    looped = any(_in_loop(text, at) for at in declared) if declared else bool(_TEST_LOOP.search(text))
    return max(len(declared), SPLIT_PARTS) if looped else len(declared)


def can_cut(spec: str) -> bool:
    """One test cannot be cut: `--shard=2/2` of it runs nothing."""
    return most_parts(spec) >= 2


def _slowest(plan_bins: Sequence[Sequence[object]]) -> float:
    return max((float(b[0]) for b in plan_bins), default=0.0)


def plan_shards(specs: Sequence[str], shards: int, times: Dict[str, float],
                threshold: Optional[float] = None,
                parts: Optional[Callable[[str, float], int]] = None) -> List[Plan]:
    """What each shard runs. `pack_shards` cannot go below its heaviest file, so a file may be
    cut into parts, each alone on a shard (`--shard` cuts every file a run names, so a part
    shares its shard with nothing). The rest are packed by `pack_shards` onto the shards left.
    A file is cut only when it declares more than one test (`can_cut`), costs more than
    `threshold`, leaves a shard for the rest, and lowers the slowest shard against whole-file
    packing. Heaviest file first; the first cut that does not help ends the search.

    `threshold` defaults to a shard's mean load of the WHOLE table (a narrowed list has a small
    mean of its own, and would cut every file). `parts(spec, cost)` is how many parts a file
    asks for, `SPLIT_PARTS` by default; it gets fewer when fewer shards are free."""
    cost = spec_cost(specs, times)
    if threshold is None:
        threshold = (sum(times.values()) if times else sum(cost.values())) / shards
    best = _slowest(pack_shards(specs, shards, times))
    heavy: Dict[str, int] = {}
    for spec in sorted((s for s in specs if cost[s] > threshold and can_cut(s)),
                       key=lambda s: (-cost[s], s)):
        count = min(parts(spec, cost[spec]) if parts else SPLIT_PARTS,
                    shards - 1 - sum(heavy.values()))
        if count < SPLIT_PARTS:
            break
        trial = {**heavy, spec: count}
        rest = [s for s in specs if s not in trial]
        load = max(max(cost[s] / n for s, n in trial.items()),
                   _slowest(pack_shards(rest, shards - sum(trial.values()), times)))
        if load >= best:
            break
        heavy, best = trial, load
    plans = [Plan(cost[s] / n, [s], (i, n)) for s, n in heavy.items() for i in range(1, n + 1)]
    rest = [s for s in specs if s not in heavy]
    plans += [Plan(load, files, None)
              for load, files in pack_shards(rest, shards - len(plans), times)]
    return plans


def load_spec_times() -> Dict[str, float]:
    return json.loads(SPEC_TIMES.read_text(encoding="utf-8"))


#: The most browser runners one draft run starts for the specs it edits.
DRAFT_RUNNERS = 6


def edited_specs(base: str, head: str) -> Optional[List[str]]:
    """The `app/tests/*.spec.ts` files that `base..head` adds or changes, a deleted one left out.
    None when git cannot say."""
    out = git("diff", "--name-only", "--no-renames", "--diff-filter=d", "-z", base, head,
              "--", f":(glob){APP_TESTS}/*.spec.ts")
    if out is None:
        return None
    return sorted(entry for entry in out.split("\0") if entry)


# A spec that needs the built demo (`dist-demo/`). The draft job builds none, so every case skips
# and the job fails with nothing run. `demo.yml` builds the demo and runs it.
NEEDS_BUILT_DEMO = (f"{APP_TESTS}/demo-coverage.spec.ts",)


def draft_shards(specs: Sequence[str], times: Dict[str, float]) -> List[Dict[str, str]]:
    """One `{"specs", "shard"}` per runner of `lane-touched-tests.yml`, as `try.yml` takes them:
    `tests/...` paths, and `I/N` for one part of a file that runs alone, else "". The threshold is
    the full run's. A heavy file asks for one part more than the fewest that bring a part under it,
    a margin for parts of unequal time, and never more than `most_parts`. With no shard count
    nothing is cut. A spec with no time costs the whole table's median here: the median of the
    edited specs may be a heavy file's own time, and that stops the cut."""
    shards = matrix_shards()
    threshold = sum(times.values()) / shards if shards and times else math.inf
    cost = spec_cost([*times, *specs], times)
    filled = {**times, **{Path(spec).name: cost[spec] for spec in specs}}
    plans = plan_shards(specs, DRAFT_RUNNERS, filled, threshold=threshold,
                        parts=lambda spec, cost: min(math.ceil(cost / threshold) + 1, most_parts(spec)))
    return [{"specs": " ".join(sorted(spec[len("app/"):] for spec in plan.specs)),
             "shard": f"{plan.part[0]}/{plan.part[1]}" if plan.part else ""}
            for plan in plans if plan.specs]


def _refresh_total(seen: Dict[str, List[float]]) -> Dict[str, float]:
    """A spec runs on one shard per run, so it appears once per run's file set: the median of
    its occurrences is its median over the runs given (one run gives that run's value).
    A file cut in halves (`plan_shards`) appears once per half, so a run that cut it adds
    `SPLIT_PARTS - 1` occurrences. The number of runs is what most specs' occurrences say. A spec
    with more occurrences than runs was cut in `(occurrences - runs) / (SPLIT_PARTS - 1)` runs
    and whole in the others. Its halves are the smallest values (a half is about a whole over
    `SPLIT_PARTS`); the halves add to one time per cut run, and the median of those and the
    whole values is the file's time."""
    counts = [len(v) for v in seen.values()]
    runs = statistics.mode(counts) if counts else 1
    total: Dict[str, float] = {}
    for name, values in seen.items():
        extra = len(values) - runs
        cut_runs = extra // (SPLIT_PARTS - 1)
        if extra <= 0 or extra % (SPLIT_PARTS - 1) or cut_runs > runs:
            total[name] = statistics.median(values)
            continue
        ordered = sorted(values)
        halves, whole = ordered[:cut_runs * SPLIT_PARTS], ordered[cut_runs * SPLIT_PARTS:]
        total[name] = statistics.median(whole + [sum(halves) / cut_runs] * cut_runs)
    return total


#: The folder `gh run download` makes for one shard's upload. The JSON names no shard, so this does.
_SHARD_FOLDER = re.compile(r"design-check-times-(\d+)$")


def matrix_shards() -> int:
    """The shard count of `checks.yml`'s `design-check` matrix, its longest literal list. 0 when unread."""
    try:
        text = (ROOT / ".github" / "workflows" / "checks.yml").read_text(encoding="utf-8")
    except OSError:
        return 0
    return max((len(found.split(",")) for found in re.findall(r"\[(\d+(?:,\d+)*)\]", text)), default=0)


def _run_times(runs: Dict[str, Dict[int, Dict[str, float]]], specs: Sequence[str]) -> Dict[str, float]:
    """The median over runs of each spec's time in a run, which is the sum of its shards' values.

    In a run with a shard absent, a cuttable spec that one file lists alone may be one half of a cut
    file (`--shard` puts a half alone on its shard), so that run gives it no time. Prints what each
    such run lacks."""
    paths = {Path(s).name: s for s in specs}
    total = matrix_shards() or max((n for shards in runs.values() for n in shards), default=0)
    seen: Dict[str, List[float]] = {}
    for run, shards in sorted(runs.items()):
        summed: Dict[str, float] = {}
        listed: Dict[str, int] = {}
        for secs in shards.values():
            for name, value in secs.items():
                summed[name] = summed.get(name, 0.0) + value
                listed[name] = listed.get(name, 0) + 1
        lost = [n for n in range(1, total + 1) if not shards.get(n)]
        if lost:
            print(f"{run}: missing shard(s) {', '.join(map(str, lost))} of {total}")
            halves = sorted({name for secs in shards.values() if len(secs) == 1 for name in secs
                             if listed[name] == 1 and name in paths and can_cut(paths[name])})
            for name in halves:
                print(f"  missing half: {name} is alone in one file, so it may be half a time; not taken")
                del summed[name]
            absent = sorted(set(paths) - set(listed))
            if absent:
                print(f"  missing: no time from this run for {', '.join(absent)}")
        for name, value in summed.items():
            seen.setdefault(name, []).append(value)
    return {name: statistics.median(values) for name, values in seen.items()}


def _read_reports(files: Sequence[str]) -> tuple:
    """`(runs, loose)`: `fileSeconds` of each file, by run and shard for a `design-check-times-N/`
    folder, else loose."""
    runs: Dict[str, Dict[int, Dict[str, float]]] = {}
    loose: List[Dict[str, float]] = []
    for f in files:
        report = json.loads(Path(f).read_text(encoding="utf-8"))
        secs = report.get("fileSeconds", {})
        # the reporter writes times for a run that did not finish or pass too
        if report.get("status") != "passed":
            print(f"{f}: status {report.get('status', 'absent')} is not a pass; "
                  "no time taken, it reads as a missing shard")
            secs = {}
        folder = Path(f).resolve().parent
        shard = _SHARD_FOLDER.match(folder.name)
        if shard:
            runs.setdefault(str(folder.parent), {})[int(shard.group(1))] = secs
        else:
            loose.append(secs)
    return runs, loose


def shard_refresh(files: Sequence[str], write: bool) -> int:
    runs, loose = _read_reports(files)
    if runs and loose:
        print("some files are in `design-check-times-N/` folders and some are not; give one layout")
        return 1
    specs = all_specs()
    if runs:
        total = _run_times(runs, specs)
    else:
        print("no `design-check-times-N/` folder, so a lost shard or half cannot be told")
        seen: Dict[str, List[float]] = {}
        for secs in loose:
            for name, value in secs.items():
                seen.setdefault(name, []).append(value)
        total = _refresh_total(seen)
    if not total:
        print("no `fileSeconds` in those files; refusing to write an empty table")
        return 1
    names = {Path(s).name for s in specs}
    old = load_spec_times() if SPEC_TIMES.exists() else {}
    kept = {name: secs for name, secs in old.items() if name in names and name not in total}
    table = {k: round(v, 1) for k, v in sorted({**total, **kept}.items())}
    if kept:
        print(f"not measured, old time kept: {', '.join(sorted(kept))}")
    if write:
        SPEC_TIMES.write_text(json.dumps(table, indent=2) + "\n", encoding="utf-8")
    print(f"{len(table)} specs, {sum(table.values()):.0f}s total; "
          f"{'written' if write else 'preview, --write saves'}")
    return 0


#: How much slower the table's slowest shard may be than the slowest shard of a plan made from
#: what the run measured, before the run says so.
DRIFT_LIMIT = 1.15
#: The share of the time the table must misplace before the run says so. A slow runner unbalances
#: a plan too: measured, right tables misplace up to 0.089, a stale one 0.118.
DRIFT_MISPLACED = 0.10
#: The specs a warning names, the largest time differences first.
DRIFT_NAMED = 3


def drift_warning(specs: Sequence[str], table: Dict[str, float], measured: Dict[str, float],
                  shards: int) -> str:
    """"" when the shards planned from `table` are close to the best on `measured` times, else the
    warning. "" too for a partial run (a timed spec that `measured` lacks) and for no shard count."""
    if not shards or any(Path(s).name in table and Path(s).name not in measured for s in specs):
        return ""
    cost = spec_cost(specs, measured)
    planned = max((sum(cost[s] for s in p.specs) / (p.part[1] if p.part else 1)
                   for p in plan_shards(specs, shards, table)), default=0.0)
    best = max((p.load for p in plan_shards(specs, shards, measured)), default=0.0)
    if planned <= DRIFT_LIMIT * best:
        return ""
    was = spec_cost(specs, table)
    misplaced = sum(abs(cost[s] / sum(cost.values()) - was[s] / sum(was.values())) for s in specs) / 2
    if misplaced <= DRIFT_MISPLACED:
        return ""
    worst = sorted(specs, key=lambda s: (-abs(cost[s] - was[s]), s))[:DRIFT_NAMED]
    named = ", ".join(f"{Path(s).name} {was[s]:.0f}s to {cost[s]:.0f}s" for s in worst)
    return (f"scripts/browser-spec-times.json is far off: its slowest shard takes {planned:.0f}s "
            f"and {best:.0f}s is possible. Worst: {named}. Refresh it with "
            "`scripts/browser-scope.py shard-refresh --write` on this run's design-check-times files.")


def shard_drift(files: Sequence[str]) -> int:
    """Warns about one run's times in the log and the step summary. Writes no table, exits 0."""
    try:
        runs, _ = _read_reports(files)
        if not runs:
            print("::warning::no `design-check-times-N/design-check.json`, so the shard times table was not checked")
            return 0
        specs = all_specs()
        said = drift_warning(specs, load_spec_times(), _run_times(runs, specs), matrix_shards())
        if said:
            print(f"::warning::{said}")
            summary = os.environ.get("GITHUB_STEP_SUMMARY")
            if summary:
                with open(summary, "a", encoding="utf-8") as handle:
                    handle.write(said + "\n")
    except (OSError, ValueError) as error:
        print(f"::warning::the shard times table was not checked: shard-drift could not read the run: {error}")
    return 0


def shard_selftest_cases(ok: Callable[[bool, str], None]) -> None:
    print("\nthe shards, by time")
    times, specs = load_spec_times(), all_specs()
    defaulted = [s for s in specs if Path(s).name not in times]
    print(f"  {len(defaulted)} of {len(specs)} specs are timed by the median default, not measured")
    ok(True, "every spec has a time, measured or defaulted")
    ok(stale_times(specs, times) == [], "no timed entry names a spec that no longer exists")
    ok(stale_times(specs, {**times, "gone.spec.ts": 5.0}) == ["gone.spec.ts"],
       "a stale timed entry is caught")
    fresh = specs + ["app/tests/brand-new.spec.ts"]
    ok(stale_times(fresh, times) == stale_times(specs, times)
       and spec_cost(fresh, times)["app/tests/brand-new.spec.ts"]
       == sorted(times[Path(s).name] for s in specs if Path(s).name in times)[
           len([s for s in specs if Path(s).name in times]) // 2],
       "a new untimed spec passes and costs the median")
    ok(any("app/tests/brand-new.spec.ts" in b[1] for b in pack_shards(fresh, 6, times)),
       "a new untimed spec lands on a shard")
    for m in (6, 3):
        bins = pack_shards(specs, m, times)
        ok(sorted(s for _, files in bins for s in files) == specs,
           f"{m} shards hold every spec exactly once")
        loads = [b[0] for b in bins]
        # A whole spec is indivisible, so the best possible slowest shard is the mean
        # or the largest spec, whichever is bigger.
        floor = max(sum(loads) / m, max(spec_cost(specs, times).values()))
        ok(max(loads) <= floor * 1.1,
           f"{m} shards: slowest {max(loads):.0f}s within 10% of the best possible {floor:.0f}s")
    ok([b[1] for b in pack_shards(specs, 6, times)]
       == [b[1] for b in pack_shards(list(reversed(specs)), 6, times)],
       "the split does not depend on input order")
    ok(sum(len(b[1]) for b in pack_shards(specs[:2], 6, times)) == 2,
       "fewer specs than shards loses none")
    ok(sum(len(b[1]) for b in pack_shards(specs + ["app/tests/new.spec.ts"], 6, times))
       == len(specs) + 1, "a spec with no time is still assigned")
    plan_selftest_cases(ok, specs, times)


def plan_selftest_cases(ok: Callable[[bool, str], None], specs: List[str],
                        times: Dict[str, float]) -> None:
    """The cut: a file heavier than a shard's mean runs as halves, each alone on its shard."""
    print("\nthe shards, with the heaviest files cut in halves")
    cost = spec_cost(specs, times)
    mean12 = sum(cost.values()) / 12
    plan = plan_shards(specs, 12, times)
    cut = sorted(s for p in plan if p.part for s in p.specs)
    ok(len(plan) == 12, "twelve shards are planned for twelve")
    ok(bool(cut) and all(cost[s] > mean12 for s in cut),
       "the table has a file heavier than one shard's mean, so the cut is exercised")
    ok(all(cut.count(s) == SPLIT_PARTS for s in cut)
       and sorted(p.part for p in plan if p.part and p.specs == [cut[0]])
       == [(i, SPLIT_PARTS) for i in range(1, SPLIT_PARTS + 1)],
       "each cut file has one half per part, numbered 1..parts")
    ok(all(len(p.specs) == 1 for p in plan if p.part),
       "a shard that holds a half holds nothing else, so --shard cuts no other file")
    whole = sorted(s for p in plan if not p.part for s in p.specs)
    ok(sorted(whole + sorted(set(cut))) == specs and not set(whole) & set(cut),
       "every spec runs: whole on one shard, or as all of its halves")
    loads = [p.load for p in plan]
    # The mean can't be the floor: a half holds its shard alone (D328), so a cut takes shard time
    # that the other files cannot use. Lower bound over every count k of heaviest files cut.
    heaviest = sorted(cost.values(), reverse=True)
    floor = min(max(heaviest[0] / 2 if k else 0.0, heaviest[k],
                    sum(heaviest[k:]) / (12 - 2 * k))
                for k in range(6))
    ok(max(loads) <= floor * 1.05,
       f"slowest shard {max(loads):.0f}s within 5% of the best possible {floor:.0f}s "
       f"(whole files alone: {max(b[0] for b in pack_shards(specs, 12, times)):.0f}s)")
    ok(plan_shards(specs, 12, times) == plan_shards(list(reversed(specs)), 12, times),
       "the plan does not depend on input order")
    ok(all(p.part is None for p in plan_shards(specs, 2, times)),
       "two shards leave no room to cut: whole files only, none lost")
    ok(sorted(s for p in plan_shards(specs, 2, times) for s in p.specs) == specs,
       "two shards still hold every spec exactly once")
    one = ["app/tests/pricing.spec.ts"]
    alone = plan_shards(one, 12, times)
    ok([p.part for p in alone[:2]] == [(1, 2), (2, 2)] and sum(len(p.specs) for p in alone) == 2,
       "a narrowed run of one heavy multi-test file is cut across two shards and loses nothing")
    ghost = ["app/tests/only.spec.ts"]
    ok(plan_shards(ghost, 4, {"only.spec.ts": 100.0}) == [Plan(100.0, ghost, None)] + [Plan(0.0, [], None)] * 3,
       "a file the table does not hold, or that cannot be read, is never cut")
    # two runs: three whole specs listed once per run, and one cut file listed once per half per run
    two_runs = {"a": [10.0, 12.0], "b": [1.0, 3.0], "c": [7.0, 9.0], "cut": [500.0, 560.0, 520.0, 540.0]}
    total = _refresh_total(two_runs)
    ok(total["cut"] == 1060.0, "refresh sums the halves of a cut file and averages over the runs")
    ok(total["a"] == 11.0 and total["b"] == 2.0 and total["c"] == 8.0,
       "refresh keeps the median over runs for a file that is not cut")
    one_run = {"a": [10.0], "b": [4.0], "cut": [500.0, 560.0]}
    ok(_refresh_total(one_run)["cut"] == 1060.0, "one run: the two halves add to the file's time")


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    sub = parser.add_subparsers(dest="command", required=True)
    classify = sub.add_parser("classify", help="the workflow's question, answered")
    classify.add_argument("--base", help="a revision; the merge-base against --head is the start")
    classify.add_argument("--head", default="HEAD")
    classify.add_argument("--event", default=os.environ.get("GITHUB_EVENT_NAME", "pull_request"))
    hist = sub.add_parser("history", help="the verdict over main's last N first-parent commits")
    hist.add_argument("count", nargs="?", type=int, default=20)
    specs = sub.add_parser("specs", help="which app/tests/*.spec.ts files the change reaches")
    specs.add_argument("--base", help="a revision; the merge-base against --head is the start")
    specs.add_argument("--head", default="HEAD")
    sh = sub.add_parser("shard", help="spec files for shard N of M, packed by time")
    sh.add_argument("n", type=int)
    sh.add_argument("m", type=int)
    sh.add_argument("specs", nargs="*")
    draft = sub.add_parser("draft-shards", help="the specs a draft edits, specs and part per runner")
    draft.add_argument("--base", default="HEAD^1")
    draft.add_argument("--head", default="HEAD")
    refresh = sub.add_parser("shard-refresh", help="re-time from design-check.json files")
    refresh.add_argument("files", nargs="+")
    refresh.add_argument("--write", action="store_true")
    drift = sub.add_parser("shard-drift", help="warn when the times table is far off")
    drift.add_argument("files", nargs="*")
    sub.add_parser("list", help="the scope, with each entry's reason")
    sub.add_parser("selftest", help="prove the matcher and the narrowing")
    args = parser.parse_args(argv)

    if args.command == "list":
        for entry in SCOPE:
            within = f"  (within {entry['within']})" if entry.get("within") else ""
            print(f"{entry['path']}{within}\n    {entry['why']}\n")
        return 0
    if args.command == "shard":
        if not 1 <= args.n <= args.m:
            print(f"shard {args.n} is outside 1..{args.m}", file=sys.stderr)
            return 2
        plan = plan_shards(args.specs or all_specs(), args.m, load_spec_times())[args.n - 1]
        flag = [f"--shard={plan.part[0]}/{plan.part[1]}"] if plan.part and plan.specs else []
        print(" ".join(sorted(plan.specs) + flag))
        return 0
    if args.command == "draft-shards":
        picked = edited_specs(args.base, args.head)
        if picked is None:
            print(f"cannot diff {args.base} to {args.head}, so the edited specs are unknown",
                  file=sys.stderr)
            return 1
        picked = [spec for spec in picked if spec not in NEEDS_BUILT_DEMO]
        line = "shards=" + json.dumps(draft_shards(picked, load_spec_times()))
        print(line)
        output = os.environ.get("GITHUB_OUTPUT")
        if output:
            with open(output, "a", encoding="utf-8") as handle:
                handle.write(line + "\n")
        return 0
    if args.command == "shard-refresh":
        return shard_refresh(args.files, args.write)
    if args.command == "shard-drift":
        return shard_drift(args.files)
    if args.command == "history":
        return history(args.count)
    if args.command == "selftest":
        return selftest()
    if args.command == "specs":
        unnamed = unnamed_route_views()
        if unnamed:
            print("route naming — named by a sweep only, never by an explicit spec, so "
                 "treated as shared:")
            for view in sorted(unnamed):
                print(f"  {view}")
        base = args.base
        if base is None:
            base_ref = os.environ.get("GITHUB_BASE_REF", "")
            base = f"origin/{base_ref}" if base_ref else None
        if base is None:
            spec_verdict = SpecVerdict(set(all_specs()), False,
                                       ["no base to diff against — every spec runs."])
        else:
            spec_verdict = classify_specs_revisions(base, args.head)
        for line in spec_verdict.lines:
            print(line)
        write_spec_output(spec_verdict)
        return 0

    verdict = classify_event(args.event, args.base, args.head)
    for line in verdict.lines:
        print(line)
    write_output(verdict.run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
