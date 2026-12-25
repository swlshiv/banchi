"""Self-test cases, env map rows. Called by `selftest.self_test`."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import List

from . import core
from .core import (
    ROOT,
    Report,
    SKIP_DIRS,
    _NUMBER_WORDS,
    _STAGED_PATHS,
    _walk,
    child_names,
    claude_and_rules,
    exists,
    glob_files,
    leave_staged_mode,
    module_globals,
    read,
    rel,
    rule_files,
)
from .env_map import _hook_triples, check_claude_hooks
from .registry_scopes import _spec_map_should_run
from .rules import (
    HARD_RULE_FLOOR,
    PROSE_ONLY_EXPECTED,
    check_identifier_spelling,
    check_rule_enforcement,
)
from .screens import _ROSTER_RE, _storage_sites, check_storage_keys
from .spelling import check_shell_substitution


def audit_runs_without_map_py(ok) -> None:
    """`make docs-audit` says nothing about the retired map module.

    THE FIXTURE is every tracked file in this repo except that module, copied outside any git
    repository, so the audit reads the worktree view, as `make docs-audit` does. The whole audit
    runs, so a row that still reads the file is caught whatever it is named. A crashed audit prints
    a traceback, and the first assert reads for one, so a crash cannot pass as silence. Costs one
    full audit (about 20 s) and a copy of the tracked tree (about 20 MB). On the commit before the
    retirement it was red: the hook roster row read the retired module with no existence check, and
    the audit crashed.
    """
    import os
    import shutil
    import subprocess
    import sys

    from .selftest_paths_commands_2 import _run_folder

    print("\ndocs-audit with the retired map module absent: the audit completes, and no finding names it")
    with _run_folder() as run_dir:
        tree = run_dir / "tree"
        listed = subprocess.run(
            ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout
        for rel in filter(None, listed.split("\0")):
            if rel == "docs/map.py":
                continue
            source = ROOT / rel
            if not os.path.lexists(source):
                continue
            target = tree / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            if source.is_symlink():
                os.symlink(os.readlink(source), target)
            else:
                shutil.copy2(source, target)
        audit = subprocess.run(
            [sys.executable, "scripts/docs-audit.py"], cwd=tree, capture_output=True,
            text=True, timeout=900,
        )
        out = audit.stdout + audit.stderr
        ok("BANCHI docs audit" in out and "Traceback" not in out,
           "the audit runs to its report with the retired map module absent, and prints no traceback", out[-400:])
        named = [line for line in out.splitlines() if "docs/map.py" in line]
        ok(not named, "no finding of the audit names docs/map.py", "\n".join(named[:8]))


def hook_roster_sees_a_deleted_map_line(ok) -> None:
    """The hook roster row turns red when a commit-path hook loses its map line.

    THE FIXTURE is the real hook directory and the real map pages, copied. The control is the copy as
    it stands, which must pass. The case deletes the one map line for a real hook, `pre-push`, from the
    copy and asserts the row names that hook. Each assert names one cause.
    """
    import shutil

    from . import env_map
    from .core import Report
    from .selftest_paths_commands_2 import _run_folder, _swapped

    print("\nthe hook roster row turns red when a commit-path hook loses its map line")
    with _run_folder() as run_dir:
        fx = run_dir / "hook-roster"
        shutil.copytree(ROOT / "scripts" / "githooks", fx / "scripts" / "githooks")
        shutil.copytree(ROOT / "docs" / "map", fx / "docs" / "map")

        def roster() -> list:
            report = Report()
            with _swapped(env_map, ROOT=fx):
                env_map.check_hook_roster(report)
            return report.checks[0].findings

        as_copied = roster()
        page = fx / "docs" / "map" / "scripts.md"
        lines = page.read_text(encoding="utf-8").splitlines(keepends=True)
        kept = [line for line in lines if not line.startswith("- `scripts/githooks/pre-push` — ")]
        ok(len(lines) - len(kept) == 1,
           "fixture: the copy holds exactly one map line for pre-push, which the case deletes",
           f"{len(lines) - len(kept)} lines matched")
        page.write_text("".join(kept), encoding="utf-8")
        without = roster()
    ok(not as_copied,
       "control: the copy as it stands has a map line for every hook",
       "\n".join(f"{f.where}: {f.message[:120]}" for f in as_copied[:4]))
    ok(any("scripts/githooks/pre-push" in f.where for f in without),
       "deleting the pre-push map line is a finding that names pre-push",
       "\n".join(f.where for f in without[:6]))


def build_order_mirror_sees_a_renumbered_step(ok) -> None:
    """The build order mirror turns red when a step file's number stops matching its manifest id.

    THE FIXTURE is the real gates corpus and the gates reader beside it, copied. The control is the
    copy as it stands, which must pass. The case renumbers step 24's file (its leading `24.` becomes
    `25.`) and asserts the row names step 24, which the manifest still lists. Each assert names one cause.
    """
    import shutil

    from . import core
    from .core import Report
    from .env_map import check_build_order_mirror
    from .selftest_paths_commands_2 import _run_folder, _swapped

    print("\nthe build order mirror turns red when a step file is renumbered")
    with _run_folder() as run_dir:
        fx = run_dir / "build-order"
        shutil.copytree(ROOT / "docs" / "gates", fx / "docs" / "gates")
        (fx / "scripts").mkdir()
        shutil.copy(ROOT / "scripts" / "gates_corpus.py", fx / "scripts" / "gates_corpus.py")

        def mirror() -> list:
            report = Report()
            with _swapped(core, ROOT=fx):
                check_build_order_mirror(report)
            return report.checks[0].findings

        as_copied = mirror()
        step = next((fx / "docs" / "gates" / "steps").glob("step024-*.md"))
        text = step.read_text(encoding="utf-8")
        renumbered = text.replace("24. ", "25. ", 1)
        ok(renumbered != text, "fixture: step 24's file opens with its number, which the case changes")
        step.write_text(renumbered, encoding="utf-8")
        after = mirror()
    ok(not as_copied,
       "control: the copy as it stands has the same step ids in the manifest and the corpus",
       "\n".join(f"{f.where}: {f.message[:120]}" for f in as_copied[:4]))
    ok(any("step 24" in f.message for f in after),
       "renumbering step 24's file is a finding that names step 24",
       "\n".join(f"{f.where}: {f.message[:120]}" for f in after[:6]))


def run(ok) -> None:
    report = Report()
    check_identifier_spelling(report)
    check_shell_substitution(report)
    check_rule_enforcement(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["identifier spelling"],
        "every identifier in code, and every British word in markdown prose, is spelled American",
        "\n".join(f.where for f in by_label["identifier spelling"][:12]),
    )

    # THE TWO PINS, PROVED BY A CLAUDE.md THAT BREAKS EACH. The real tree is above both, so the
    # row stays green with either check deleted; only a fixture on the wrong side of a pin shows
    # the check fires. The real tree must also agree with the pins, or the row is red today.
    print("\nrule enforcement: the floor and the prose pin each fire on a fixture")
    ok(not by_label["rule enforcement"],
       "the real CLAUDE.md agrees with both pins",
       "\n".join(f.message for f in by_label["rule enforcement"][:4]))
    argued = ("- **Rule {n}.** **NOT MECHANIZED:** a machine cannot see what a person would "
              "have to judge here at all.\n")
    mech = "- **Rule {n}.** Enforced by `make check`.\n"

    def rule_messages(n_argued: int, n_mech: int) -> List[str]:
        here = module_globals()
        saved_root, saved_index = here["ROOT"], here["_INDEX_PATHS"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            body = "".join(argued.format(n=i) for i in range(n_argued))
            body += "".join(mech.format(n=n_argued + i) for i in range(n_mech))
            (root / "CLAUDE.md").write_text("# T\n\n## Hard rules\n\n" + body, encoding="utf-8")
            (root / "Makefile").write_text("check:\n\ttrue\n", encoding="utf-8")
            here["ROOT"], here["_INDEX_PATHS"] = root, None
            try:
                fixture_report = Report()
                check_rule_enforcement(fixture_report)
            finally:
                here["ROOT"], here["_INDEX_PATHS"] = saved_root, saved_index
        return [f.message for f in fixture_report.checks[0].findings]

    pin, floor = PROSE_ONLY_EXPECTED, HARD_RULE_FLOOR
    found = rule_messages(pin, floor - pin)
    ok(not found, "control: exactly the pinned counts raise nothing", str(found))
    found = rule_messages(pin, floor - 1 - pin)
    ok(len(found) == 1 and f"read {floor - 1} hard rules where {floor} are pinned" in found[0],
       "one rule under the floor raises the floor finding and only that", str(found))
    found = rule_messages(pin + 1, floor - pin - 1)
    ok(len(found) == 1 and "argue their own unenforceability" in found[0],
       "one more admission than pinned raises the prose-debt finding", str(found))
    found = rule_messages(pin - 1, floor - pin + 1)
    ok(len(found) == 1 and "only" in found[0] and "argue their own unenforceability" in found[0],
       "one fewer admission than pinned raises it too: the pin reads both ways", str(found))

    print("\nspec map: path-gated in staged mode (test-audit plan S3)")
    here = module_globals()
    saved_index, saved_staged = here["_INDEX_PATHS"], set(_STAGED_PATHS)
    try:
        here["_INDEX_PATHS"] = {"docs/x.md"}
        _STAGED_PATHS.clear()
        _STAGED_PATHS.add("docs/x.md")
        ok(not _spec_map_should_run(),
           "a staged commit touching only docs/ does not run the row")
        _STAGED_PATHS.add("app/src/Orders.tsx")
        ok(_spec_map_should_run(),
           "a staged commit touching app/ runs the row")
        _STAGED_PATHS.discard("app/src/Orders.tsx")
        _STAGED_PATHS.add("scripts/browser-scope.py")
        ok(_spec_map_should_run(),
           "a staged commit touching scripts/browser-scope.py runs the row")
        _STAGED_PATHS.clear()
        ok(_spec_map_should_run(),
           "RED before the fix: an empty staged set fails open and runs the row")
        here["_INDEX_PATHS"] = None
        ok(_spec_map_should_run(), "a full run (no staged mode) always runs the row")
    finally:
        here["_INDEX_PATHS"] = saved_index
        _STAGED_PATHS.clear()
        _STAGED_PATHS.update(saved_staged)

    # ------------------------------------------------------------------ storage keys
    #
    # The reader binds a key to a store BY ITS FILE, which is sound only while no file in
    # `app/src` opens both. That is a property of the tree rather than of the code, so it is
    # asserted here: the day it stops holding, this case fails and the row starts reporting
    # the file instead of guessing at it.
    sites, site_findings = _storage_sites()
    ok(
        not site_findings,
        "no file in app/src touches both stores, so the file is a sound binding",
        str(site_findings),
    )
    # `banchi.session.box` STOOD HERE UNTIL 2026-09-11 and is gone (D141): six of D27's seven
    # session keys moved to the device, and `banchi.session.captureId` is the one left — which
    # is the same shape (declared as a const in `SESSION_KEYS` and read through `readSession`'s
    # parameter) and so still exercises both halves this case is named for. A live key has to
    # be named because the point is that the READER resolves it, not that a string appears.
    ok(
        "banchi.capture.deviceId" in sites["local"]
        and "banchi.session.captureId" in sites["session"],
        "keys resolve to the right store through a const and through a helper's parameter",
        str(sorted(sites["local"]) + sorted(sites["session"])),
    )
    ok(
        _NUMBER_WORDS.get((_ROSTER_RE.search(claude_and_rules()) or [None, "x"])[1].lower())
        == len(sites["local"]),
        "the device-key roster's count word parses and equals the number of device-local keys",
        str(sorted(sites["local"])),
    )
    # The shared reader holds every rule file whole, so a read re-pointed to it sees what the rule
    # files say. At least one rule file must exist, or the claim is vacuously true.
    rules = rule_files()
    ok(
        bool(rules) and all(read(path) in claude_and_rules() for path in rules),
        "the shared reader holds every rule file whole, and there is at least one to hold",
        str([rel(path) for path in rules]),
    )
    report = Report()
    check_storage_keys(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["storage keys"],
        "every storage key the app writes is published where the docs promise it is",
        str(by_label["storage keys"]),
    )

    # ------------------------------------------------------------------ claude hooks
    #
    # `_hook_triples` is the extractor, pure and file-free, so the row's logic can be driven on
    # synthetic dicts rather than on the real tree.
    print("\nclaude hooks reads (event, matcher, command) out of a settings-shaped dict")
    claude_shaped = {
        "hooks": {
            "PreToolUse": [
                {"matcher": "Write|Edit", "hooks": [{"type": "command", "command": "scripts/guard-opsec.sh"}]},
                {"matcher": "Bash", "hooks": [{"type": "command", "command": "scripts/guard-shell.py --hook"}]},
            ],
            "Stop": [{"hooks": [{"type": "command", "command": "scripts/typecheck-hook.py"}]}],
        }
    }
    triples = _hook_triples(claude_shaped)
    ok(
        ("PreToolUse", "Write|Edit", "scripts/guard-opsec.sh") in triples
        and ("PreToolUse", "Bash", "scripts/guard-shell.py --hook") in triples,
        "a matcher on the entry is carried into the triple",
        str(sorted(triples)),
    )
    ok(
        ("Stop", "", "scripts/typecheck-hook.py") in triples,
        "an event with no tool to match reads its matcher as the empty string, not skipped",
        str(sorted(triples)),
    )
    ok(not _hook_triples({"hooks": "not a dict"}) and not _hook_triples("not even a dict"),
       "a malformed hooks block reads as no hooks, not a crash")
    ok(not _hook_triples({"hooks": {"Stop": [{"hooks": [{"type": "prompt", "text": "x"}]}]}}),
       "a non-command hook (a prompt, say) contributes nothing to the roster")
    ok(
        ("PreToolUse", "Bash", "scripts/guard-shell.py --hook") in _hook_triples(claude_shaped)
        and ("PreToolUse", "Write|Edit", "scripts/decision-context.py")
        not in _hook_triples(claude_shaped),
        "the triple is exact — same event and matcher, a different command is not a match",
    )

    # And the real tree: the row must pass against its own repository, or it asserts a rule this
    # tree does not follow.
    report = Report()
    check_claude_hooks(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["claude hooks"],
        ".claude/settings.json keeps the silent-write prefix and names real files",
        str(by_label["claude hooks"]),
    )

    # Driven on a temp settings file through the row's own path global.
    print("\nclaude hooks: the silent-write prefix and a missing script are each reported")
    import json
    from . import env_map

    def hook(matcher: str, command: str) -> dict:
        return {"matcher": matcher, "hooks": [{"type": "command", "command": command}]}

    narrow = "BANCHI_SILENT_WRITE_ONLY=file,bash-c "
    run = '"${CLAUDE_PROJECT_DIR:-.}/scripts/run-hook.sh" '
    silent_c = hook("Bash", narrow + run + "silent-write-guard.py --hook")
    gs = run + "guard-shell.py --hook"
    c_bash, c_edit = hook("Bash", gs), hook("Write|Edit", gs)
    def claude_hooks_findings(entries: list) -> list:
        with tempfile.TemporaryDirectory() as tmp:
            c = Path(tmp) / "settings.json"
            c.write_text(json.dumps({"hooks": {"PreToolUse": entries}}), encoding="utf-8")
            saved = env_map.CLAUDE_SETTINGS
            env_map.CLAUDE_SETTINGS = c
            try:
                rep = Report()
                check_claude_hooks(rep)
            finally:
                env_map.CLAUDE_SETTINGS = saved
        return [f for row in rep.checks for f in row.findings]

    found = claude_hooks_findings([c_bash, c_edit, silent_c])
    ok(not found, "green: each guard-shell entry is bare and the silent-write prefix is present", str(found))
    for label, entry in (
        ("only `file`", hook("Bash", "BANCHI_SILENT_WRITE_ONLY=file " + run + "silent-write-guard.py --hook")),
        ("no prefix", hook("Bash", run + "silent-write-guard.py --hook")),
    ):
        found = claude_hooks_findings([c_bash, c_edit, entry])
        ok(any(f.where == ".claude/settings.json" for f in found),
           f"red: the silent-write entry has {label}", str(found))
    for label, command, said in (
        ("a hook names a script that is not in the tree", run + "no-such-hook.py --hook", "no such file"),
        ("a hook runs its script by a relative path", "scripts/guard-shell.py --hook", "relative path"),
    ):
        found = claude_hooks_findings([c_bash, c_edit, silent_c, hook("Bash", command)])
        ok(len(found) == 1 and said in str(found[0]), f"red: {label}", str(found))

    # The staged-mode primitives, which have no loud failure mode: every one of them
    # answers plausibly against the worktree while auditing a tree the commit will not
    # produce. Driven through the module globals because that is how audit() drives them.
    print("\nstaged mode answers about the index, not the worktree")
    # A WORKTREE IS ANOTHER BRANCH'S SOURCE INSIDE THIS TREE, and walking it checks one branch's
    # prose against another branch's code. Observed on 2026-08-29: a concurrent session's worktree
    # documented `make worktree-setup`, a target real on ITS branch, and the `make targets` check
    # failed a commit on THIS one. Two branches are allowed to disagree.
    #
    # THE STAGED PATH IS COVERED HERE AND THE ON-DISK PATH IS COVERED BY `nested_worktrees`, which
    # asks git rather than guessing a name. Only the first is reachable from a self-test: the
    # second needs a real repository with a real worktree in it, and was verified by hand — a
    # worktree named `zz-scratch-wt`, which no name rule could guess, walked zero files. That gap
    # is named rather than papered over.
    print("\na worktree inside the tree is another branch, and is not walked")
    core._INDEX_PATHS = {
        "docs/GATES.md",
        ".claude/worktrees/other-branch/CLAUDE.md",
        ".claude/worktrees/other-branch/docs/GATES.md",
    }
    walked = [rel(p) for p in _walk(ROOT, (".md",))]
    ok(
        walked == ["docs/GATES.md"],
        "a worktree's markdown is not discovered, however tracked-looking the path",
        str(walked),
    )
    ok("worktrees" in SKIP_DIRS, "the convention is pruned by name as well as by git")
    try:
        core._INDEX_PATHS = {"docs/GATES.md", "docs/specs/batch-script.md", "harness/run.py"}
        ok(exists(ROOT / "docs" / "GATES.md"), "a tracked file exists")
        ok(not exists(ROOT / "Makefile"), "an untracked file does not, however real on disk")
        ok(exists(ROOT / "docs"), "a directory exists through the files under it")
        ok(not exists(ROOT / "scripts"), "a directory with nothing tracked under it does not")
        ok(
            child_names(ROOT / "docs") == {"GATES.md", "specs"},
            "children come from the index, one level deep",
            str(child_names(ROOT / "docs")),
        )
        ok(
            [rel(p) for p in _walk(ROOT, (".md",))] == ["docs/GATES.md", "docs/specs/batch-script.md"],
            "discovery enumerates the index",
            str([rel(p) for p in _walk(ROOT, (".md",))]),
        )
        ok(
            [rel(p) for p in glob_files(ROOT / "docs", "*.md")] == ["docs/GATES.md"],
            "glob matches within one directory of the index",
            str([rel(p) for p in glob_files(ROOT / "docs", "*.md")]),
        )
    finally:
        leave_staged_mode()
    ok(core._INDEX_PATHS is None and exists(ROOT / "Makefile"), "and the worktree comes back")

    # THE ENV VOCABULARY ROW READS ONLY FILES GIT TRACKS. A gitignored `.claude/settings.local.json`
    # is copied into every worktree and names variables no markdown documents, so the row failed
    # locally and passed in CI. Arm 1 is the ignored file (red before the fix), arms 2 and 3 guard
    # against over-correcting: a tracked settings file and a tracked script still count.
    print("\nenv vocabulary: an ignored file names no variable, a tracked one still does")
    import subprocess
    from .env_map import check_env_vocabulary

    def vocab_findings(tracked: dict, ignored: dict) -> list:
        here = module_globals()
        saved_root, saved_index = here["ROOT"], here["_INDEX_PATHS"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".gitignore").write_text(".claude/settings.local.json\n", encoding="utf-8")
            for name, text in {**tracked, **ignored}.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text(text, encoding="utf-8")
            for cmd in (["init", "-q"], ["add", ".gitignore", *tracked]):
                subprocess.run(["git", *cmd], cwd=root, check=True, stdout=subprocess.DEVNULL)
            here["ROOT"], here["_INDEX_PATHS"] = root, None
            try:
                fixture_report = Report()
                check_env_vocabulary(fixture_report, [], {})
            finally:
                here["ROOT"], here["_INDEX_PATHS"] = saved_root, saved_index
        return [f.message for row in fixture_report.checks for f in row.findings]

    # Built at runtime: a literal here would be a variable this file names, and the row would flag it.
    undoc = "BANCHI_" + "FIXTURE_UNDOC"
    named = '{"env": {"%s": "1"}}\n' % undoc
    found = vocab_findings({}, {".claude/settings.local.json": named})
    ok(not any(undoc in m for m in found),
       "an ignored .claude/settings.local.json names no variable", str(found))
    found = vocab_findings({".claude/settings.json": named}, {})
    ok(any(undoc in m for m in found),
       "a tracked .claude/settings.json still names it", str(found))
    found = vocab_findings({"scripts/x.sh": "echo $%s\n" % undoc}, {})
    ok(any(undoc in m for m in found),
       "a tracked script still names it", str(found))

    # Argparse's own exit for a bad flag is 2 — this script's advisory code, which the
    # pre-commit hook prints and allows. A caller that grew a stale flag would switch the
    # gate off and look routine doing it.
    audit_runs_without_map_py(ok)
    hook_roster_sees_a_deleted_map_line(ok)
    build_order_mirror_sees_a_renumbered_step(ok)

    print("\ninvoking this script wrongly is not mistaken for an advisory")
