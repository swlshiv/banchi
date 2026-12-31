#!/usr/bin/env python3
"""Proves `scripts/tests-for.py <path> [--root DIR]`, the selector that names the suites which reach one product file.

Protects: The suite selector names exactly the suites that reach a product file, and `--root` wins over the cwd it runs in.

Consumer: claude-settings `hooks/mutate_shared.py` `_select_suites`, profile key `select`. It runs the selector
from a checkout root with bare `python3`, and keeps only the changed suites the selector prints.

THE CONTRACT THIS PROVES
- Prints one repo-relative suite per line, exact strings: `harness/tests/tN_*.py` (a module that defines a
  top-level `run`), `harness/tests/t7/<group>.py` (a group that defines a top-level `CHECKS`),
  `app/tests/unit/*.unit.ts`, the browser specs `app/tests/*.spec.ts` and the script self-tests
  (`scripts/*-selftest.py`, `scripts/*-selftest.sh`, `scripts/*-selftest.mjs`, `scripts/docs_audit/selftest_*.py`).
  No `./`, no absolute path, no duplicate.
- A file no suite reaches: exit 0, empty output. Nonzero exit only on a bad argument.
- Stdlib only. A missing `vendor/`, `demo-assets/` or `node_modules/` is no error.
- Reuses `scripts/guard-scope.py` and `scripts/browser-scope.py`; a copy of either is a defect.

THE REACH RULES DECIDED HERE (the builder implements them; each rule has a case below)
- A file is reached when a suite loads it through an import, a literal path, a literal `importlib` name, a
  literal subprocess argument (`./banchi`, `sys.executable` + script path, `python3 -c "from pkg import m"`), or a
  text read of a file (`readFileSync`, a `src('X.tsx')` helper, `new URL('../src/X', import.meta.url)`, a
  `readdirSync` of a source folder). A text read is a leaf: it reads the file, not what that file imports.
- Every python suite inherits the import-time closure of `harness/tests/home.py`. The runner imports it for every
  suite, and importing `store.files` runs `store/__init__.py` first.
- Every T7 group inherits the import-time closure of `harness/tests/t7/common.py` (the hermetic setup, which
  every group's checks run inside) and of `harness/tests/t7_store_and_seams.py` (the module every group run
  loads). A group that does not import `common` still inherits it.
- The aggregator's imports of the groups are not inherited. A group module, `t7_box_map.py`, and a file that only
  one group loads are reached by the aggregator, that group, and a suite that names the group (`from` import,
  `import`, or `t7_store_and_seams.<group>`).
- A browser spec reaches what the spec map gives it, what it reads as text, and itself. A shared surface reaches
  every spec. A `SCOPE` path outside `app/` reaches the specs that read it, or every spec when none does. An
  `app/` file the spec map does not hold reaches every spec, as `classify_specs` answers for it.
- A script self-test reaches what it imports, runs or names by a literal, and itself.
- A file a group reaches only inside a check body selects that group alone, plus `t7_store_and_seams.py`.
- A `tN_*.py` module with no top-level `run` is not a suite. `t7_box_map.py` is one: its checks run inside
  `t7_store_and_seams.py`, so a file it reaches prints `t7_store_and_seams.py`.
- When every group the aggregator runs is printed, `t7_box_map.py` takes the aggregator's line: the consumer runs it as
  a group, so each check runs once and none is lost. The aggregator stays when one group is missing, when the changed
  file is the aggregator, and when it runs a check that no printed file holds.
- A unit test's dynamic `import('../../src/x.ts')` loads that module, so the module's unit test is selected.
- A suite that runs `./banchi` reaches the `cli/` package the shim execs (`python3 -m cli`), and a suite that runs
  `sys.executable -m cli` reaches it too.
- A suite that does not parse is still printed for a file it names: the selector cannot read its imports, so it
  selects more, never nothing.
- A reached module that is not UTF-8 (a PEP 263 latin-1 cookie) is read as data: no traceback, exit 0.
- A selector run writes no bytecode beside the scope scripts it loads.

HOW IT IS RUN
    python3 scripts/tests-for-selftest.py
The real-tree cases read the checkout this file lives in, and they read only. The planted-break cases copy real
files into a run folder, and run the suites there. Each run folder is `harness/tests/home.py`'s `run_folder()`,
the one home for run folders; its sweep is proven in `harness/tests/t7/t1_results.py`. A subprocess has a timeout,
and no case sleeps or reads a clock.

COST: one selector run per selector case (about 45 runs), plus four Playwright unit runs of two files (clean, then
planted) and four short Python suite runs for the planted break. The unit legs need `app/node_modules`
(`npm ci --prefix app`), and without it that case fails and names the fix.
"""

from __future__ import annotations

import ast
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from harness.tests.home import run_folder  # noqa: E402  the one home of a run folder (test-temp-standard)

SELECTOR = ROOT / "scripts" / "tests-for.py"
_AGG = "harness/tests/t7_store_and_seams.py"
_BOX = "harness/tests/t7_box_map.py"
TIMEOUT = 120
UNIT_TIMEOUT = 300
# The kinds the real-tree cases compare exactly, then the browser specs and script self-tests.
_OLD_KINDS = r"harness/tests/t\d+_\w+\.py|harness/tests/t7/\w+\.py|app/tests/unit/[\w-]+\.unit\.ts"
_NEW_KINDS = (r"app/tests/[\w-]+\.spec\.ts|scripts/[\w-]+-selftest\.(?:py|sh|mjs)|"
              r"scripts/docs_audit/selftest_\w+\.py")
SUITE_FORMAT = re.compile(rf"^({_OLD_KINDS}|{_NEW_KINDS})$")
NEW_KIND = re.compile(rf"^({_NEW_KINDS})$")

FAILED: List[Tuple[str, str]] = []  # (case, one cause)
CASES: List[Tuple[str, object]] = []
CURRENT = ["(none)"]


def case(fn):
    CASES.append((fn.__name__, fn))
    return fn


def expect(ok: bool, cause: str) -> bool:
    if not ok:
        FAILED.append((CURRENT[0], cause))
    return bool(ok)


# --------------------------------------------------------------------------------- oracles, read from the repo
# These read repo files directly, never the selector, so a wrong selector cannot pass by agreeing with itself.


def module_level_imports(path: Path) -> set:
    """`pkg.name` for every import at module level (not inside a def), e.g. `pipeline.walkplan`."""
    out = set()
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.ImportFrom) and node.module and not node.level:
            out.update(f"{node.module}.{alias.name}" for alias in node.names)
        elif isinstance(node, ast.Import):
            out.update(alias.name for alias in node.names)
    return out


def all_imports(path: Path) -> set:
    """Every module an import names, at any depth."""
    out = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.ImportFrom) and node.module:
            out.update(f"{node.module}.{alias.name}" for alias in node.names)
        elif isinstance(node, ast.Import):
            out.update(alias.name for alias in node.names)
    return out


def defines_top_level(path: Path, name: str) -> bool:
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name == name:
            return True
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return True
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == name:
            return True
    return False


def real_groups() -> List[str]:
    """Every T7 group that defines a top-level CHECKS."""
    return [f"harness/tests/t7/{p.name}" for p in sorted((ROOT / "harness/tests/t7").glob("*.py"))
            if p.name != "__init__.py" and defines_top_level(p, "CHECKS")]


def registered_tests() -> List[str]:
    """The modules `harness/run.py` names in its TESTS list, as repo paths."""
    for node in ast.parse((ROOT / "harness/run.py").read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "TESTS" for t in node.targets):
            return [f"harness/tests/{el.id}.py" for el in node.value.elts if isinstance(el, ast.Name)]
    return []


def real_unit_suites() -> List[str]:
    return [f"app/tests/unit/{p.name}" for p in sorted((ROOT / "app/tests/unit").glob("*.unit.ts"))]


def real_python_suites() -> List[str]:
    return sorted(set(registered_tests()) | set(real_groups()))


# --------------------------------------------------------------------------------- the selector, run as the consumer runs it


def require_selector() -> bool:
    return expect(SELECTOR.is_file(),
                  "scripts/tests-for.py is not in the tree, so there is no selector to run (the builder writes it)")


def run_selector(args: List[str], cwd: Path, script: Path = SELECTOR) -> Tuple[Optional[int], List[str], str]:
    # The consumer runs bare python3, which writes bytecode. A run with PYTHONDONTWRITEBYTECODE set would hide that.
    env = {k: v for k, v in os.environ.items() if k != "PYTHONDONTWRITEBYTECODE"}
    env["HOME"] = str(_current_run() / "home")  # the selector keeps its reads under HOME; no case touches the real one
    try:
        done = subprocess.run(["python3", str(script), *args], cwd=str(cwd), capture_output=True,
                              text=True, timeout=TIMEOUT, env=env)
    except subprocess.TimeoutExpired:
        return None, [], "timed out after %d seconds" % TIMEOUT
    return done.returncode, done.stdout.splitlines(), done.stderr


def expect_suites(label: str, lines: List[str], want: List[str]) -> None:
    got = sorted(lines)
    expect(len(got) == len(set(got)), f"{label}: a suite is printed twice")
    missing = sorted(set(want) - set(got))
    extra = sorted(set(got) - set(want))
    expect(not missing, f"{label}: a reaching suite is not printed: {missing}")
    expect(not extra, f"{label}: a suite is printed that does not reach the file: {extra}")


def harness_and_unit(label: str, lines: List[str]) -> List[str]:
    """Every line is a suite string, printed once. Returns the lines that are no browser spec and no self-test."""
    bad = [line for line in lines if not SUITE_FORMAT.match(line)]
    expect(not bad, f"{label}: a line is not a suite string: {bad[:3]}")
    expect(len(lines) == len(set(lines)), f"{label}: a suite is printed twice")
    return [line for line in lines if not NEW_KIND.match(line)]


def select_expect(label: str, args: List[str], cwd: Path, want: List[str], old_kinds: bool = False) -> None:
    """`old_kinds` compares the harness suites and unit tests alone, exactly; a spec or self-test line may sit beside
    them."""
    code, lines, err = run_selector(args, cwd)
    if code is None:
        expect(False, f"{label}: the selector {err}")
        return
    last = err.strip().splitlines()[-1:] or [""]
    expect(code == 0, f"{label}: the selector exited {code}, expected 0 ({last[0][-200:]})")
    expect("Traceback" not in err, f"{label}: the selector raised on a module it read, so it printed a traceback")
    expect_suites(label, harness_and_unit(label, lines) if old_kinds else lines, want)


# --------------------------------------------------------------------------------- fixture trees


def write_tree(base: Path, files: Dict[str, str]) -> Path:
    for rel, text in files.items():
        target = base / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    return base


def ts_tree(run: Path, name: str, test_body: str) -> Path:
    """One unit-test fixture: a product module `app/src/x.ts` and one unit test, `t.unit.ts`, whose body is `test_body`.
    Every TypeScript case builds its tree here, so the fixture has one home."""
    return write_tree(run / name, {
        "app/src/x.ts": "export const x = 1\n",
        "app/tests/unit/unit.ts": "export const test = (n: string, f: () => unknown) => f\nexport const expect = (v: unknown) => v\n",
        "app/tests/unit/t.unit.ts": test_body,
    })


def is_not_utf8(data: bytes) -> bool:
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return True
    return False


def does_not_parse(text: str) -> bool:
    try:
        ast.parse(text)
    except SyntaxError:
        return True
    return False


def load_scope_script(filename: str):
    """One of the two scope scripts, loaded to read what it holds. No bytecode is written beside it."""
    alias = "_" + filename[:-3].replace("-", "_") + "_for_selftest"
    spec = importlib.util.spec_from_file_location(alias, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[alias] = module
    was = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = was
    return module


# One synthetic tree for the rules that need no real repo. Every case below queries it; no case adds files to it.
BASE_TREE = {
    "harness/__init__.py": "",
    "harness/tests/__init__.py": "",
    # class 1: a direct import, and a far suite that must stay out. t1 also reads a path under vendor/, which is
    # absent: the selector must not fail on a path a sparse checkout does not have.
    "harness/tests/t1_direct.py": (
        "from pathlib import Path\n"
        "from pipeline import direct_leaf\n\n"
        "ROOT = Path(__file__).resolve().parents[2]\n"
        "DATA = ROOT / \"vendor\" / \"catalog.json\"\n"
        "PHOTOS = ROOT / \"demo-assets\" / \"cards.json\"\n\n\n"
        "def run():\n    return direct_leaf.VALUE\n"),
    "harness/tests/t2_far.py": "from pipeline import far_leaf\n\n\ndef run():\n    return far_leaf.VALUE\n",
    "pipeline/__init__.py": "",
    "pipeline/direct_leaf.py": "VALUE = 1\n",
    "pipeline/far_leaf.py": "VALUE = 2\n",
    # class 2: store/rows.py reached through a package import (store.db, absolute) and a relative one (store.relay).
    "store/__init__.py": "",
    "store/db.py": "from store import rows\n\n\ndef open_db():\n    return rows.ROWS\n",
    "store/rows.py": "ROWS = 3\n",
    "store/relay.py": "from .rows import ROWS\n",
    "harness/tests/t3_package.py": "import store.db\n\n\ndef run():\n    return store.db.open_db()\n",
    "harness/tests/t4_relative.py": "from store import relay\n\n\ndef run():\n    return relay.ROWS\n",
    # class 3: a subprocess run of a script by literal path, a `./banchi` run, and importlib by literal name.
    "harness/tests/t5_proc.py": (
        "import subprocess\nimport sys\n\n\ndef run():\n"
        "    subprocess.run([sys.executable, 'scripts/tool_proc.py'], check=True)\n"),
    "scripts/tool_proc.py": "from pipeline import proc_leaf\n\nprint(proc_leaf.VALUE)\n",
    "pipeline/proc_leaf.py": "VALUE = 4\n",
    "harness/tests/t6_cli.py": (
        "import subprocess\n\n\ndef run():\n    subprocess.run(['./banchi', 'identify'], check=True)\n"),
    "banchi": "#!/usr/bin/env python3\nfrom cli import cli_leaf\n\nprint(cli_leaf.VALUE)\n",
    "cli/__init__.py": "",
    "cli/cli_leaf.py": "VALUE = 5\n",
    "harness/tests/t8_dyn.py": (
        "import importlib\n\n\ndef run():\n    return importlib.import_module('pipeline.dyn_leaf').VALUE\n"),
    "pipeline/dyn_leaf.py": "VALUE = 6\n",
    # class 3, the product side: a product module that loads a leaf by literal importlib name at import time.
    "harness/tests/t9_host.py": "from pipeline import lazy_host\n\n\ndef run():\n    return lazy_host.LAZY.VALUE\n",
    "pipeline/lazy_host.py": "import importlib\n\nLAZY = importlib.import_module('pipeline.lazy_leaf')\n",
    "pipeline/lazy_leaf.py": "VALUE = 7\n",
    # class 6: a file no suite reaches.
    "scripts/unreached.py": "VALUE = 8\n",
}

# The T7 granularity tree: one aggregator, a group that loads a helper at import time, a group that does not import
# the hermetic setup, a non-suite module, and a helper with no CHECKS.
GROUP_TREE = {
    "harness/__init__.py": "",
    "harness/tests/__init__.py": "",
    "harness/tests/t7_store_and_seams.py": (
        "from harness.tests.t7 import g_a, g_b\n"
        "from harness.tests.t7.common import helper_hermetic\n"
        "from cli import resolve_like\n\n\n"
        "def run(order=None):\n"
        "    from harness.tests import t7_box_map\n"
        "    return t7_box_map.check_box, g_a, g_b, helper_hermetic, resolve_like\n"),
    "harness/tests/t7/__init__.py": "",
    "harness/tests/t7/common.py": (
        "from store import shared\n\n\n"
        "def helper_hermetic():\n    return shared.X\n"),
    "harness/tests/t7/g_a.py": (
        "from harness.tests.t7 import helper\n"
        "from harness.tests.t7.common import helper_hermetic\n\n"
        "CHECKS = (check_a,)\n\n\n"
        "def check_a(checks):\n"
        "    from pipeline import only_a\n"
        "    return only_a.X, helper.HELPER_VALUE, helper_hermetic()\n"),
    "harness/tests/t7/g_b.py": "CHECKS = (check_b,)\n\n\ndef check_b(checks):\n    return None\n",
    # no CHECKS: a helper, never a suite of its own
    "harness/tests/t7/helper.py": "from pipeline import helper_leaf\n\nHELPER_VALUE = helper_leaf.X\n",
    # a non-suite T-module: CHECKS but no top-level run; the aggregator imports it inside run()
    "harness/tests/t7_box_map.py": (
        "from pipeline import boxmap_leaf\n\n\n"
        "def check_box(checks):\n    return boxmap_leaf.X\n\n\n"
        "CHECKS = (check_box,)\n"),
    "pipeline/only_a.py": "X = 1\n",
    "pipeline/helper_leaf.py": "X = 2\n",
    "pipeline/boxmap_leaf.py": "X = 3\n",
    "cli/__init__.py": "",
    "cli/resolve_like.py": "X = 4\n",
    "store/__init__.py": "",
    "store/shared.py": "X = 5\n",
}

PLANT_TREE_TESTS = {
    "harness/__init__.py": "",
    "harness/tests/__init__.py": "",
    "pipeline/__init__.py": "",
    "harness/tests/t9_fast.py": (
        "from collections import namedtuple\n"
        "from pipeline import namefold\n\n"
        "Result = namedtuple('Result', 'passed detail')\n\n\n"
        "def run():\n"
        "    got = namefold.fold_name_typography('a\\u2019b')\n"
        "    return Result(got == \"a'b\", 'folded to %r' % got)\n"),
    "harness/tests/t2_other.py": (
        "from collections import namedtuple\n\n"
        "Result = namedtuple('Result', 'passed detail')\n\n\n"
        "def run():\n    return Result(True, 'unrelated')\n"),
}

RUNNER = (
    "import sys, importlib\n"
    "sys.path.insert(0, sys.argv[1])\n"
    "result = importlib.import_module(sys.argv[2]).run()\n"
    "sys.exit(0 if result.passed else 1)\n")


def suite_green(tree: Path, module: str) -> Tuple[Optional[int], str]:
    """Run one python suite the way the consumer's runner does, in a tree. Returns (exit code, tail of output)."""
    try:
        done = subprocess.run(["python3", "-c", RUNNER, str(tree), module], cwd=str(tree), capture_output=True,
                              text=True, timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, "timed out"
    return done.returncode, (done.stdout + done.stderr).strip()[-300:]


# --------------------------------------------------------------------------------- real repo: python


@case
def real_walkplan_reaches_t11_and_every_group() -> None:
    """Class 1 (direct) and class 4 (hermetic inheritance) on a real file: pipeline/walkplan.py."""
    t11 = ROOT / "harness/tests/t11_walk_plan.py"
    capture = ROOT / "server/capture_server.py"
    common = ROOT / "harness/tests/t7/common.py"
    CURRENT[0] = "real_walkplan_reaches_t11_and_every_group"
    scope = [
        expect("pipeline.walkplan" in module_level_imports(t11), "scope: t11_walk_plan.py no longer imports walkplan at module level"),
        expect("pipeline.walkplan" in module_level_imports(capture), "scope: capture_server.py no longer imports walkplan at module level"),
        expect("server.capture_server" in module_level_imports(common), "scope: the hermetic setup no longer imports capture_server at module level"),
    ]
    if not all(scope) or not require_selector():
        return
    want = ["harness/tests/t11_walk_plan.py", _BOX] + real_groups()
    select_expect("pipeline/walkplan.py", ["pipeline/walkplan.py"], ROOT, want, old_kinds=True)
    code, lines, _ = run_selector(["pipeline/walkplan.py"], ROOT)
    if code == 0:
        expect(len(harness_and_unit("format", lines)) < len(real_python_suites()) + len(real_unit_suites()),
               "typical file: it selects every suite, not fewer")


@case
def real_rows_reaches_every_python_suite_through_the_package_init() -> None:
    """Class 2 on a real file: store/rows.py, reached through `store/__init__.py` -> `store.cache` -> `store.rows`,
    which the harness loads for every suite through `harness/tests/home.py`."""
    CURRENT[0] = "real_rows_reaches_every_python_suite_through_the_package_init"
    scope = [
        expect("store.files" in module_level_imports(ROOT / "harness/tests/home.py"),
               "scope: home.py no longer imports store.files at module level"),
        expect("store.cache.Cache" in module_level_imports(ROOT / "store/__init__.py"),
               "scope: store/__init__.py no longer imports store.cache at module level"),
        expect("store.rows.Rows" in module_level_imports(ROOT / "store/cache.py"),
               "scope: store/cache.py no longer imports store.rows at module level"),
        expect("harness.tests.home.isolated_home" in module_level_imports(ROOT / "harness/run.py"),
               "scope: harness/run.py no longer imports home.py at module level"),
    ]
    if not all(scope) or not require_selector():
        return
    # Two unit suites reach it through a python subprocess: slab-graders.unit.ts runs `from store import slabs`, and
    # store/slabs.py imports store.rows; pricing-send-refusals.unit.ts runs `from server import tcg_session`, whose
    # functions import store.files.
    reaching_units = {"app/tests/unit/slab-graders.unit.ts", "app/tests/unit/pricing-send-refusals.unit.ts"}
    want = sorted((set(registered_tests()) - {_AGG}) | set(real_groups()) | {_BOX} | reaching_units)
    select_expect("store/rows.py", ["store/rows.py"], ROOT, want, old_kinds=True)


@case
def real_pipeline_routes_reaches_groups_that_never_import_the_hermetic_setup() -> None:
    """Class 4, inheritance on a real file: server/pipeline_routes.py. Five groups never import `common`; the
    hermetic setup imports pipeline_routes, and every group's checks run inside it."""
    CURRENT[0] = "real_pipeline_routes_reaches_groups_that_never_import_the_hermetic_setup"
    non_importers = ["drift_homes_batch2", "daily_prices", "second_look_counts", "match_claim", "t1_results"]
    scope = [
        expect("server.pipeline_routes" in module_level_imports(ROOT / "harness/tests/t7/common.py"),
               "scope: the hermetic setup no longer imports pipeline_routes at module level"),
    ]
    for name in non_importers:
        path = ROOT / f"harness/tests/t7/{name}.py"
        scope.append(expect(not any("common" in imp.split(".") for imp in all_imports(path)),
                            f"scope: {name}.py now imports the hermetic setup, so it no longer tests inheritance"))
    if not all(scope) or not require_selector():
        return
    want = real_groups() + [_BOX]
    code, lines, err = run_selector(["server/pipeline_routes.py"], ROOT)
    if code is None or code != 0:
        expect(False, f"server/pipeline_routes.py: the selector exited {code}, expected 0 ({err.strip()[-200:]})")
        return
    # Inclusion, not equality: t3, t6 and t11 also reach it through real imports, so only the far files below are refused.
    missing = sorted(set(want) - set(lines))
    expect(not missing, f"server/pipeline_routes.py: a suite that reaches it is not printed: {missing}")
    for group in real_groups():
        if group.split("/")[-1][:-3] in non_importers:
            expect(group in lines, f"inheritance: {group} never imports the hermetic setup but is not printed")
    expect(_AGG not in lines, "server/pipeline_routes.py: whole T7 is printed beside each of its groups, so each check runs twice")
    for far in ["harness/tests/t2_round_trip.py", "harness/tests/t8_codes.py", "harness/tests/t9_traces.py"]:
        expect(far not in lines, f"server/pipeline_routes.py: {far} is printed, though no import or read reaches it")


@case
def real_unreached_file_prints_nothing_and_exits_zero() -> None:
    """Class 6, empty state, on a real file: the janitor script. No harness suite and no unit test reaches it; its
    self-tests may print. The control is the case above, which is not empty.

    Its name is built from parts. A suite reaches this file through `make status`, so a path written here
    whole would be a path that the selector follows, and the file would not be unreached."""
    CURRENT[0] = "real_unreached_file_prints_nothing_and_exits_zero"
    name = "".join(("jani", "tor.py"))
    target = f"scripts/{name}"
    mentions = []
    for base in (ROOT / "harness", ROOT / "app/tests/unit"):
        for path in base.rglob("*"):
            if path.is_file() and path.suffix in {".py", ".ts"} and name in path.read_text(encoding="utf-8", errors="replace"):
                mentions.append(str(path.relative_to(ROOT)))
    if not expect(not mentions, f"scope: a suite names {name}: {mentions[:3]}") or not require_selector():
        return
    code, lines, err = run_selector([target], ROOT)
    if code is None:
        expect(False, f"{target}: the selector {err}")
        return
    expect(code == 0, f"{target}: the selector exited {code}, expected 0")
    old = harness_and_unit(target, lines)
    expect(old == [], f"{target}: the selector printed {old[:3]}, expected no harness suite and no unit test")


@case
def real_registry_is_the_full_python_set() -> None:
    """Class 6's other end, full-size on a real file: harness/tests/__init__.py. Every registered module and every
    group reaches it, and t7_box_map.py stands in for whole T7."""
    CURRENT[0] = "real_registry_is_the_full_python_set"
    scope = [expect(len(registered_tests()) > 0, "scope: harness/run.py names no TESTS modules")]
    if not all(scope) or not require_selector():
        return
    want = sorted(set(real_python_suites()) - {_AGG} | {_BOX})
    expect(_BOX not in real_python_suites(), "scope: t7_box_map.py is listed as a suite")
    select_expect("harness/tests/__init__.py", ["harness/tests/__init__.py"], ROOT, want, old_kinds=True)


# --------------------------------------------------------------------------------- real repo: unit tests (TypeScript)


@case
def real_tabtitle_reaches_its_one_unit_test() -> None:
    """Class 5, import: app/src/tabTitle.ts is imported by tab-title.unit.ts and by no other unit test."""
    CURRENT[0] = "real_tabtitle_reaches_its_one_unit_test"
    if not expect("../../src/tabTitle" in (ROOT / "app/tests/unit/tab-title.unit.ts").read_text(encoding="utf-8"),
                  "scope: tab-title.unit.ts no longer imports tabTitle") or not require_selector():
        return
    code, lines, err = run_selector(["app/src/tabTitle.ts"], ROOT)
    if code is None:
        expect(False, f"app/src/tabTitle.ts: the selector {err}")
        return
    expect(code == 0, f"app/src/tabTitle.ts: the selector exited {code}, expected 0")
    expect("app/tests/unit/tab-title.unit.ts" in lines, "app/src/tabTitle.ts: tab-title.unit.ts is not printed")
    expect("app/tests/unit/dispenser.unit.ts" not in lines, "app/src/tabTitle.ts: dispenser.unit.ts is printed, though it never reaches tabTitle")


@case
def real_datarules_reaches_a_unit_test_through_dealer() -> None:
    """Class 5, transitive: app/src/kit/dataRules.ts reaches dispenser.unit.ts only through dealer.ts (which
    imports it), and formatter-homes.unit.ts directly."""
    CURRENT[0] = "real_datarules_reaches_a_unit_test_through_dealer"
    scope = [
        expect("from './kit/dataRules'" in (ROOT / "app/src/dealer.ts").read_text(encoding="utf-8"),
               "scope: dealer.ts no longer imports kit/dataRules"),
        expect("../../src/dealer'" in (ROOT / "app/tests/unit/dispenser.unit.ts").read_text(encoding="utf-8"),
               "scope: dispenser.unit.ts no longer imports dealer"),
    ]
    if not all(scope) or not require_selector():
        return
    code, lines, _ = run_selector(["app/src/kit/dataRules.ts"], ROOT)
    if code == 0:
        expect("app/tests/unit/dispenser.unit.ts" in lines, "app/src/kit/dataRules.ts: dispenser.unit.ts is not printed (transitive through dealer.ts)")
        expect("app/tests/unit/formatter-homes.unit.ts" in lines, "app/src/kit/dataRules.ts: formatter-homes.unit.ts is not printed (direct import)")
        # A text read is a leaf: copy-rules reads .tsx text, and a .ts module cannot change that text. The same holds
        # for pricing-send-refusals, which reads SendCard.tsx. Neither imports anything that reaches dataRules.
        expect("app/tests/unit/copy-rules.unit.ts" not in lines, "app/src/kit/dataRules.ts: copy-rules.unit.ts is printed, though its .tsx text reads cannot change with a .ts module")
        expect("app/tests/unit/pricing-send-refusals.unit.ts" not in lines, "app/src/kit/dataRules.ts: pricing-send-refusals.unit.ts is printed, though its one text read cannot change with a .ts module")


@case
def real_orders_helper_read_reaches_formatter_homes() -> None:
    """Class 5, text read through a helper: formatter-homes.unit.ts reads app/src/Orders.tsx as text by
    `src('Orders.tsx')`, and imports nothing that reaches it."""
    CURRENT[0] = "real_orders_helper_read_reaches_formatter_homes"
    if not expect("src('Orders.tsx')" in (ROOT / "app/tests/unit/formatter-homes.unit.ts").read_text(encoding="utf-8"),
                  "scope: formatter-homes.unit.ts no longer reads Orders.tsx by its src() helper") or not require_selector():
        return
    code, lines, _ = run_selector(["app/src/Orders.tsx"], ROOT)
    if code is None:
        expect(False, "app/src/Orders.tsx: the selector did not finish")
        return
    expect(code == 0, f"app/src/Orders.tsx: the selector exited {code}, expected 0")
    expect("app/tests/unit/formatter-homes.unit.ts" in lines, "app/src/Orders.tsx: formatter-homes.unit.ts is not printed (text read by src())")
    expect("app/tests/unit/dispenser.unit.ts" not in lines, "app/src/Orders.tsx: dispenser.unit.ts is printed, though it never reads Orders.tsx")


@case
def real_sendcard_read_by_new_url_reaches_pricing_refusals() -> None:
    """Class 5, text read through `new URL('../../src/SendCard.tsx', import.meta.url)`, which no import rule sees."""
    CURRENT[0] = "real_sendcard_read_by_new_url_reaches_pricing_refusals"
    if not expect("new URL('../../src/SendCard.tsx'" in (ROOT / "app/tests/unit/pricing-send-refusals.unit.ts").read_text(encoding="utf-8"),
                  "scope: pricing-send-refusals.unit.ts no longer reads SendCard.tsx by new URL") or not require_selector():
        return
    code, lines, _ = run_selector(["app/src/SendCard.tsx"], ROOT)
    if code is None:
        expect(False, "app/src/SendCard.tsx: the selector did not finish")
        return
    expect(code == 0, f"app/src/SendCard.tsx: the selector exited {code}, expected 0")
    expect("app/tests/unit/pricing-send-refusals.unit.ts" in lines, "app/src/SendCard.tsx: pricing-send-refusals.unit.ts is not printed (new URL read)")


@case
def real_kit_file_reaches_copy_rules_by_directory_read() -> None:
    """Class 5, directory read: copy-rules.unit.ts reads every .tsx under app/src and app/src/kit by readdirSync."""
    CURRENT[0] = "real_kit_file_reaches_copy_rules_by_directory_read"
    if not expect("readdirSync(resolve(src, 'kit'))" in (ROOT / "app/tests/unit/copy-rules.unit.ts").read_text(encoding="utf-8"),
                  "scope: copy-rules.unit.ts no longer reads the kit folder by readdirSync") or not require_selector():
        return
    code, lines, _ = run_selector(["app/src/kit/index.tsx"], ROOT)
    if code is None:
        expect(False, "app/src/kit/index.tsx: the selector did not finish")
        return
    expect(code == 0, f"app/src/kit/index.tsx: the selector exited {code}, expected 0")
    expect("app/tests/unit/copy-rules.unit.ts" in lines, "app/src/kit/index.tsx: copy-rules.unit.ts is not printed (directory read)")


@case
def real_mjs_script_run_by_subprocess_reaches_tab_title() -> None:
    """Class 3 in TypeScript: tab-title.unit.ts imports routeTable.ts, which runs scripts/kit-adoption.mjs by a literal
    path in argv."""
    CURRENT[0] = "real_mjs_script_run_by_subprocess_reaches_tab_title"
    if not all([
        expect("from '../routeTable'" in (ROOT / "app/tests/unit/tab-title.unit.ts").read_text(encoding="utf-8"),
               "scope: tab-title.unit.ts no longer imports routeTable"),
        expect("'scripts/kit-adoption.mjs'" in (ROOT / "app/tests/routeTable.ts").read_text(encoding="utf-8"),
               "scope: routeTable.ts no longer runs scripts/kit-adoption.mjs"),
    ]) or not require_selector():
        return
    code, lines, _ = run_selector(["scripts/kit-adoption.mjs"], ROOT)
    if code is None:
        expect(False, "scripts/kit-adoption.mjs: the selector did not finish")
        return
    expect(code == 0, f"scripts/kit-adoption.mjs: the selector exited {code}, expected 0")
    expect("app/tests/unit/tab-title.unit.ts" in lines, "scripts/kit-adoption.mjs: tab-title.unit.ts is not printed (subprocess argv)")
    expect("app/tests/unit/dispenser.unit.ts" not in lines, "scripts/kit-adoption.mjs: dispenser.unit.ts is printed, though it never runs the script")


@case
def real_python_run_by_unit_test_reaches_slab_graders() -> None:
    """Class 3 across languages: slab-graders.unit.ts runs `python3 -c "from store import slabs"` as a subprocess."""
    CURRENT[0] = "real_python_run_by_unit_test_reaches_slab_graders"
    if not expect("from store import slabs" in (ROOT / "app/tests/unit/slab-graders.unit.ts").read_text(encoding="utf-8"),
                  "scope: slab-graders.unit.ts no longer runs store.slabs by a python -c string") or not require_selector():
        return
    code, lines, _ = run_selector(["store/slabs.py"], ROOT)
    if code is None:
        expect(False, "store/slabs.py: the selector did not finish")
        return
    expect(code == 0, f"store/slabs.py: the selector exited {code}, expected 0")
    expect("app/tests/unit/slab-graders.unit.ts" in lines, "store/slabs.py: slab-graders.unit.ts is not printed (python -c subprocess)")


@case
def real_deleted_boxes_reaches_formatter_homes_past_a_regex_quote() -> None:
    """Text read past a regex literal: formatter-homes.unit.ts lists DeletedBoxes.tsx in a plain array, after a regex
    literal whose backtick the scanner must not read as a template opener. The array is read as text, so the file is
    selected."""
    CURRENT[0] = "real_deleted_boxes_reaches_formatter_homes_past_a_regex_quote"
    text = (ROOT / "app/tests/unit/formatter-homes.unit.ts").read_text(encoding="utf-8")
    if not all([
        expect("'DeletedBoxes.tsx'" in text, "scope: formatter-homes.unit.ts no longer lists DeletedBoxes.tsx"),
        expect("(['\"`])(\\w*)\\1" in text, "scope: formatter-homes.unit.ts no longer holds the regex literal with a backtick"),
        expect((ROOT / "app/src/DeletedBoxes.tsx").is_file(), "scope: app/src/DeletedBoxes.tsx is missing"),
    ]) or not require_selector():
        return
    code, lines, err = run_selector(["app/src/DeletedBoxes.tsx"], ROOT)
    if code is None:
        expect(False, f"app/src/DeletedBoxes.tsx: the selector {err}")
        return
    expect(code == 0, f"app/src/DeletedBoxes.tsx: the selector exited {code}, expected 0 ({err.strip()[-200:]})")
    expect("app/tests/unit/formatter-homes.unit.ts" in lines,
           "app/src/DeletedBoxes.tsx: formatter-homes.unit.ts is not printed (a backtick in a regex literal hides its files list)")


# --------------------------------------------------------------------------------- synthetic trees


_BASE: Dict[str, Path] = {}
_GROUPS: Dict[str, Path] = {}


def base_tree(run: Path) -> Path:
    if "root" not in _BASE:
        _BASE["root"] = write_tree(run / "base", BASE_TREE)
    return _BASE["root"]


def group_tree(run: Path) -> Path:
    if "root" not in _GROUPS:
        _GROUPS["root"] = write_tree(run / "groups", GROUP_TREE)
    return _GROUPS["root"]


@case
def synthetic_direct_import_selects_only_its_module() -> None:
    """Class 1: pipeline/direct_leaf.py is imported by t1 alone; t2 is the far module that must not print. Sparse:
    t1 reads vendor/ and demo-assets/, and the tree has neither."""
    CURRENT[0] = "synthetic_direct_import_selects_only_its_module"
    run = _current_run()
    tree = base_tree(run)
    scope = [expect("pipeline.direct_leaf" in module_level_imports(tree / "harness/tests/t1_direct.py"),
                    "scope: the fixture's t1 lost its direct import")]
    scope.append(expect(not (tree / "vendor").exists() and not (tree / "demo-assets").exists(),
                        "scope: the fixture has a vendor/ or demo-assets/ folder"))
    if not all(scope) or not require_selector():
        return
    select_expect("pipeline/direct_leaf.py", ["pipeline/direct_leaf.py"], tree, ["harness/tests/t1_direct.py"])
    select_expect("pipeline/far_leaf.py", ["pipeline/far_leaf.py"], tree, ["harness/tests/t2_far.py"])


@case
def synthetic_package_import_reaches_through_store_db_and_a_relative_import() -> None:
    """Class 2: store/rows.py is reached by t3 through `store.db` (absolute) and by t4 through `store.relay`
    (relative). t3 never names rows itself."""
    CURRENT[0] = "synthetic_package_import_reaches_through_store_db_and_a_relative_import"
    run = _current_run()
    tree = base_tree(run)
    if not all([
        expect("store.db" in module_level_imports(tree / "harness/tests/t3_package.py"), "scope: t3 no longer imports store.db"),
        expect("store.rows" not in all_imports(tree / "harness/tests/t3_package.py"), "scope: t3 imports store.rows itself, so it does not test the transitive path"),
    ]) or not require_selector():
        return
    select_expect("store/rows.py", ["store/rows.py"], tree,
                  ["harness/tests/t3_package.py", "harness/tests/t4_relative.py"])


@case
def synthetic_subprocess_script_by_literal_path_reaches_its_imports() -> None:
    """Class 3: t5 runs scripts/tool_proc.py through sys.executable and a literal path, and that script imports
    pipeline/proc_leaf.py. The import is reached only through the subprocess."""
    CURRENT[0] = "synthetic_subprocess_script_by_literal_path_reaches_its_imports"
    run = _current_run()
    tree = base_tree(run)
    if not all([expect("'scripts/tool_proc.py'" in (tree / "harness/tests/t5_proc.py").read_text(encoding="utf-8"),
                       "scope: t5 no longer runs scripts/tool_proc.py by literal path")]) or not require_selector():
        return
    select_expect("pipeline/proc_leaf.py", ["pipeline/proc_leaf.py"], tree, ["harness/tests/t5_proc.py"])


@case
def synthetic_banchi_run_reaches_the_cli_it_imports() -> None:
    """Class 3: t6 runs `./banchi`, the extensionless launcher, which imports cli/cli_leaf.py."""
    CURRENT[0] = "synthetic_banchi_run_reaches_the_cli_it_imports"
    run = _current_run()
    tree = base_tree(run)
    if not all([expect("'./banchi'" in (tree / "harness/tests/t6_cli.py").read_text(encoding="utf-8"),
                       "scope: t6 no longer runs ./banchi")]) or not require_selector():
        return
    select_expect("cli/cli_leaf.py", ["cli/cli_leaf.py"], tree, ["harness/tests/t6_cli.py"])


@case
def synthetic_importlib_name_in_a_suite_reaches_the_module_it_names() -> None:
    """Class 3: t8 loads pipeline/dyn_leaf.py with importlib.import_module('...') inside its run()."""
    CURRENT[0] = "synthetic_importlib_name_in_a_suite_reaches_the_module_it_names"
    run = _current_run()
    tree = base_tree(run)
    if not require_selector():
        return
    select_expect("pipeline/dyn_leaf.py", ["pipeline/dyn_leaf.py"], tree, ["harness/tests/t8_dyn.py"])


@case
def synthetic_importlib_name_in_a_product_module_reaches_its_suite() -> None:
    """Class 3, product side: pipeline/lazy_host.py loads pipeline/lazy_leaf.py by importlib at import time, and t9
    imports lazy_host. The name sits in product code, not in the suite."""
    CURRENT[0] = "synthetic_importlib_name_in_a_product_module_reaches_its_suite"
    run = _current_run()
    tree = base_tree(run)
    if not all([expect("import_module('pipeline.lazy_leaf')" in (tree / "pipeline/lazy_host.py").read_text(encoding="utf-8"),
                       "scope: lazy_host.py no longer names lazy_leaf by importlib")]) or not require_selector():
        return
    select_expect("pipeline/lazy_leaf.py", ["pipeline/lazy_leaf.py"], tree, ["harness/tests/t9_host.py"])


@case
def synthetic_unreached_file_is_empty_with_exit_zero() -> None:
    """Class 6: scripts/unreached.py is named by no suite. Its red partner is the full-set case above."""
    CURRENT[0] = "synthetic_unreached_file_is_empty_with_exit_zero"
    run = _current_run()
    tree = base_tree(run)
    if not require_selector():
        return
    code, lines, err = run_selector(["scripts/unreached.py"], tree)
    if code is None:
        expect(False, f"scripts/unreached.py: the selector {err}")
        return
    expect(code == 0, f"scripts/unreached.py: the selector exited {code}, expected 0")
    expect(lines == [], f"scripts/unreached.py: the selector printed {lines[:3]}, expected nothing")


@case
def argument_errors_exit_nonzero() -> None:
    """Only a bad argument exits nonzero: no path, a --root with no value, an unknown flag."""
    CURRENT[0] = "argument_errors_exit_nonzero"
    run = _current_run()
    tree = base_tree(run)
    if not require_selector():
        return
    for label, args in (("no path", []),
                        ("--root with no value", ["pipeline/direct_leaf.py", "--root"]),
                        ("an unknown flag", ["pipeline/direct_leaf.py", "--bogus"])):
        code, _lines, _err = run_selector(args, tree)
        if code is None:
            expect(False, f"{label}: the selector did not finish")
            continue
        expect(code != 0, f"{label}: the selector exited 0, expected nonzero")


@case
def selector_reuses_the_scope_scripts_and_imports_only_the_standard_library() -> None:
    """The contract's reuse rule, read from the selector's source: it loads guard-scope.py and browser-scope.py, it
    defines none of the functions those two already hold, and its imports are standard library plus the two loads."""
    CURRENT[0] = "selector_reuses_the_scope_scripts_and_imports_only_the_standard_library"
    if not require_selector():
        return
    text = SELECTOR.read_text(encoding="utf-8")
    tree = ast.parse(text)
    expect("guard-scope.py" in text, "reuse: the selector does not load scripts/guard-scope.py")
    expect("browser-scope.py" in text, "reuse: the selector does not load scripts/browser-scope.py")
    for copied in ("class _PathCollector", "def derive_subjects", "def _follow_package_imports",
                   "def import_closure", "def file_imports", "def resolve_relative"):
        expect(copied not in text, f"reuse: the selector copies `{copied}` instead of importing it")
    stdlib = set(sys.stdlib_module_names)
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and not node.level:
            names = [node.module or ""]
        for name in names:
            top = name.split(".")[0]
            expect(top in stdlib, f"stdlib only: the selector imports `{name}`, which is not standard library")


# --------------------------------------------------------------------------------- T7 granularity (the group tree)


@case
def group_common_import_reaches_every_group_including_ones_that_never_import_it() -> None:
    """Class 4, decided: the hermetic setup's import closure is inherited by every group, so store/shared.py selects
    g_a, g_b and the aggregator. g_b never imports common."""
    CURRENT[0] = "group_common_import_reaches_every_group_including_ones_that_never_import_it"
    run = _current_run()
    tree = group_tree(run)
    if not all([
        expect("harness.tests.t7.common" not in all_imports(tree / "harness/tests/t7/g_b.py"),
               "scope: g_b now imports the hermetic setup, so it no longer tests inheritance"),
        expect("store.shared" in module_level_imports(tree / "harness/tests/t7/common.py"),
               "scope: common.py no longer imports store.shared at module level"),
    ]) or not require_selector():
        return
    select_expect("store/shared.py", ["store/shared.py"], tree,
                  ["harness/tests/t7/g_a.py", "harness/tests/t7/g_b.py", "harness/tests/t7_store_and_seams.py"])


@case
def group_helper_loaded_by_one_group_reaches_that_group_and_is_no_suite() -> None:
    """Class 4: helper.py has no CHECKS, so it is never a suite. Only g_a loads it, so pipeline/helper_leaf.py
    reaches g_a and the aggregator, not g_b."""
    CURRENT[0] = "group_helper_loaded_by_one_group_reaches_that_group_and_is_no_suite"
    run = _current_run()
    tree = group_tree(run)
    if not all([expect("CHECKS" not in (tree / "harness/tests/t7/helper.py").read_text(encoding="utf-8"),
                       "scope: helper.py now defines CHECKS")]) or not require_selector():
        return
    select_expect("pipeline/helper_leaf.py", ["pipeline/helper_leaf.py"], tree,
                  ["harness/tests/t7/g_a.py", "harness/tests/t7_store_and_seams.py"])


@case
def group_check_body_import_reaches_only_its_group() -> None:
    """Class 4, decided: g_a loads pipeline/only_a.py inside check_a. Only g_a, and the aggregator that runs it."""
    CURRENT[0] = "group_check_body_import_reaches_only_its_group"
    run = _current_run()
    tree = group_tree(run)
    if not all([expect("from pipeline import only_a" in (tree / "harness/tests/t7/g_a.py").read_text(encoding="utf-8"),
                       "scope: g_a no longer loads only_a inside a check")]) or not require_selector():
        return
    select_expect("pipeline/only_a.py", ["pipeline/only_a.py"], tree,
                  ["harness/tests/t7/g_a.py", "harness/tests/t7_store_and_seams.py"])


@case
def group_non_suite_module_reaches_the_aggregator_not_itself() -> None:
    """Class 4, decided: t7_box_map.py has CHECKS but no run, so it is no suite. The aggregator imports it inside
    run(), so pipeline/boxmap_leaf.py prints the aggregator alone."""
    CURRENT[0] = "group_non_suite_module_reaches_the_aggregator_not_itself"
    run = _current_run()
    tree = group_tree(run)
    if not all([expect(not defines_top_level(tree / "harness/tests/t7_box_map.py", "run"),
                       "scope: t7_box_map.py now defines run, so it is a suite")]) or not require_selector():
        return
    select_expect("pipeline/boxmap_leaf.py", ["pipeline/boxmap_leaf.py"], tree, ["harness/tests/t7_store_and_seams.py"])


@case
def group_aggregator_module_import_is_inherited_by_every_group() -> None:
    """Class 4, decided: the aggregator loads cli/resolve_like.py at import time, and every group run loads the
    aggregator first, so every group reaches it."""
    CURRENT[0] = "group_aggregator_module_import_is_inherited_by_every_group"
    run = _current_run()
    tree = group_tree(run)
    if not require_selector():
        return
    select_expect("cli/resolve_like.py", ["cli/resolve_like.py"], tree,
                  ["harness/tests/t7/g_a.py", "harness/tests/t7/g_b.py", "harness/tests/t7_store_and_seams.py"])


# --------------------------------------------------------------------------------- whole T7, or its parts

_ORDER_HEAD = "from harness.tests.t7 import g_a, g_b\nfrom harness.tests.t7.common import helper_hermetic\n\n\n"
_ORDER_RUN = (
    "\n\ndef run(order=None):\n"
    "    from harness.tests import t7_box_map\n"
    "    return list(CHECK_ORDER) + list(t7_box_map.CHECKS), helper_hermetic\n")


def order_tree(run: Path, name: str, order: str, tail: str = _ORDER_RUN) -> Path:
    """The group tree with an aggregator that holds a `CHECK_ORDER`, as the real one does."""
    return write_tree(run / name, {**GROUP_TREE, _AGG: f"{_ORDER_HEAD}CHECK_ORDER = {order}\n{tail}"})


@case
def whole_t7_gives_way_to_the_box_map_when_every_group_is_printed() -> None:
    """common.py's import reaches both groups, so the box map stands in for the aggregator. A file that misses a group,
    the box map's own file and the aggregator itself keep the aggregator."""
    CURRENT[0] = "whole_t7_gives_way_to_the_box_map_when_every_group_is_printed"
    if not require_selector():
        return
    tree = order_tree(_current_run(), "order", "(\n    *g_a.CHECKS,\n    *g_b.CHECKS,\n)")
    groups = ["harness/tests/t7/g_a.py", "harness/tests/t7/g_b.py"]
    for rel, want in {"store/shared.py": groups + [_BOX],
                      "pipeline/only_a.py": [groups[0], _AGG],
                      "pipeline/boxmap_leaf.py": [_AGG],
                      _BOX: [_AGG],
                      _AGG: groups + [_AGG]}.items():
        select_expect(rel, [rel], tree, want)


@case
def whole_t7_stays_when_it_runs_a_check_no_printed_file_holds() -> None:
    """A lone check in CHECK_ORDER, a group whose file is gone, a second module beside the box map, a CHECK_ORDER
    that is no plain tuple of groups, and none at all: the parts are not known to cover it, so it stays."""
    CURRENT[0] = "whole_t7_stays_when_it_runs_a_check_no_printed_file_holds"
    if not require_selector():
        return
    run = _current_run()
    both = "*g_a.CHECKS, *g_b.CHECKS"
    more = _ORDER_RUN.replace("import t7_box_map", "import t7_box_map, t7_more").replace(
        "list(t7_box_map.CHECKS)", "list(t7_box_map.CHECKS) + list(t7_more.CHECKS)")
    trees = {
        "lone": order_tree(run, "order-lone", f"({both}, helper_hermetic)"),
        "gone": order_tree(run, "order-gone", f"({both}, *g_gone.CHECKS)"),
        "more": order_tree(run, "order-more", f"({both})", more),
        "sum": order_tree(run, "order-sum", "g_a.CHECKS + g_b.CHECKS"),
        "none": group_tree(run),
    }
    write_tree(trees["more"], {"harness/tests/t7_more.py": "CHECKS = ()\n"})
    for name, tree in trees.items():
        code, lines, err = run_selector(["store/shared.py"], tree)
        expect(code == 0 and _AGG in lines, f"{name}: the aggregator is not printed (exit {code}): {lines} {err.strip()[-200:]}")


COVER = """
import importlib, json, os, sys
sys.path.insert(0, os.getcwd())
from harness.tests.home import isolated_home
with isolated_home():
    t7 = importlib.import_module("harness.tests.t7_store_and_seams")
    whole = []
    t7.run(order=lambda todo: whole.extend(todo) or [])
    parts = [check for rel in sys.argv[1:] for check in importlib.import_module(rel[:-3].replace("/", ".")).CHECKS]
print(json.dumps([sorted({c.__name__ for c in set(whole) ^ set(parts)}), len(whole), len(parts)]))
"""


@case
def real_printed_groups_hold_every_check_whole_t7_runs() -> None:
    """The real aggregator lists what it would run, and the files printed in its place hold those checks, each once."""
    CURRENT[0] = "real_printed_groups_hold_every_check_whole_t7_runs"
    if not require_selector():
        return
    code, lines, err = run_selector(["store/rows.py"], ROOT)
    parts = [line for line in lines if line.startswith("harness/tests/t7/") or line == _BOX]
    if not expect(code == 0 and _AGG not in lines and _BOX in lines,
                  f"store/rows.py: whole T7 is not replaced by the box map (exit {code}): {err.strip()[-200:]}"):
        return
    done = subprocess.run([sys.executable, "-c", COVER, *parts], cwd=str(ROOT), capture_output=True, text=True, timeout=TIMEOUT)
    if not expect(done.returncode == 0, f"the harness did not load: {done.stderr.strip()[-300:]}"):
        return
    differ, whole, held = json.loads(done.stdout.splitlines()[-1])
    expect(not differ, f"a check is in whole T7 or in the printed files, not in both: {differ[:5]}")
    expect(whole > 0 and whole == held, f"whole T7 runs {whole} checks and the printed files hold {held}")


# --------------------------------------------------------------------------------- T7: a group is reached by its name

# The aggregator imports every group at module level, as the real one does. g_a is named by four other groups, each
# in one import form, and by one plain suite. g_e and g_f share a product module. g_r imports the aggregator and
# names no group.
_NAMED_GROUPS = ("a", "b", "c", "d", "e", "f", "h", "r")
_NAMES_G_A = ["harness/tests/t7/g_a.py", "harness/tests/t7/g_b.py", "harness/tests/t7/g_c.py",
              "harness/tests/t7/g_d.py", "harness/tests/t7/g_h.py", "harness/tests/t3_named.py", _AGG]
_CHECK = "CHECKS = (check,)\n\n\ndef check(checks):\n    return None\n"
NAMED_TREE = {
    "harness/__init__.py": "",
    "harness/tests/__init__.py": "",
    _AGG: (
        "from harness.tests.t7 import g_a, g_b, g_c, g_d, g_e, g_f, g_h, g_r\n"
        "from harness.tests.t7.common import helper_hermetic\n\n\n"
        "def run():\n"
        "    from harness.tests import t7_box_map\n"
        "    return t7_box_map.check_box, g_a, g_b, g_c, g_d, g_e, g_f, g_h, g_r, helper_hermetic\n"),
    "harness/tests/t7/__init__.py": "",
    "harness/tests/t7/common.py": "def helper_hermetic():\n    return 1\n",
    "harness/tests/t7/g_a.py": "from pipeline import only_a\n\nX = only_a.X\n" + _CHECK,
    "harness/tests/t7/g_b.py": "from harness.tests.t7.g_a import X\n\n" + _CHECK,
    "harness/tests/t7/g_c.py": "from harness.tests.t7 import g_a\n\n" + _CHECK,
    "harness/tests/t7/g_h.py": "import harness.tests.t7.g_a\n\n" + _CHECK,
    "harness/tests/t7/g_d.py": (
        "CHECKS = (check,)\n\n\n"
        "def check(checks):\n"
        "    from harness.tests import t7_store_and_seams\n"
        "    return t7_store_and_seams.g_a.X\n"),
    "harness/tests/t7/g_e.py": "from pipeline import both\n\n" + _CHECK,
    "harness/tests/t7/g_f.py": "from pipeline import both\n\n" + _CHECK,
    "harness/tests/t7/g_r.py": (
        "from harness.tests import t7_store_and_seams\n\n"
        "CHECKS = (check,)\n\n\n"
        "def check(checks):\n    return t7_store_and_seams.run\n"),
    "harness/tests/t3_named.py": "from harness.tests.t7 import g_a\n\n\ndef run():\n    return g_a.X\n",
    "harness/tests/t7_box_map.py": (
        "from pipeline import boxmap_leaf\n\n\ndef check_box(checks):\n    return boxmap_leaf.X\n"),
    "pipeline/__init__.py": "",
    "pipeline/only_a.py": "X = 1\n",
    "pipeline/both.py": "X = 2\n",
    "pipeline/boxmap_leaf.py": "X = 3\n",
}

_NAMED: Dict[str, Path] = {}


def named_tree(run: Path) -> Path:
    if "root" not in _NAMED:
        _NAMED["root"] = write_tree(run / "named-groups", NAMED_TREE)
    return _NAMED["root"]


@case
def group_module_is_reached_only_by_itself_the_aggregator_and_the_suites_that_name_it() -> None:
    """g_a.py is named by g_b (`from ...g_a import`), g_c (`from ...t7 import g_a`), g_h (`import ...g_a`), g_d
    (`t7_store_and_seams.g_a`) and t3. g_e, g_f and g_r name it nowhere, though the aggregator imports it."""
    CURRENT[0] = "group_module_is_reached_only_by_itself_the_aggregator_and_the_suites_that_name_it"
    tree = named_tree(_current_run())
    if not require_selector():
        return
    select_expect("harness/tests/t7/g_a.py", ["harness/tests/t7/g_a.py"], tree, _NAMES_G_A)


@case
def product_module_of_one_group_is_reached_only_where_that_group_is() -> None:
    """Only g_a imports pipeline/only_a.py, at module level, so it reaches what g_a.py reaches."""
    CURRENT[0] = "product_module_of_one_group_is_reached_only_where_that_group_is"
    tree = named_tree(_current_run())
    if not require_selector():
        return
    select_expect("pipeline/only_a.py", ["pipeline/only_a.py"], tree, _NAMES_G_A)


@case
def box_map_is_reached_only_by_the_aggregator() -> None:
    """g_r imports the aggregator, which imports t7_box_map inside run(). g_r names no box map, so neither the box
    map nor its product module reaches g_r."""
    CURRENT[0] = "box_map_is_reached_only_by_the_aggregator"
    tree = named_tree(_current_run())
    if not require_selector():
        return
    for rel in ("harness/tests/t7_box_map.py", "pipeline/boxmap_leaf.py"):
        select_expect(rel, [rel], tree, [_AGG])


@case
def shared_t7_files_still_reach_their_groups_and_the_aggregator() -> None:
    """Control for the narrowing: a product module two groups import names both, common.py names every group, and
    the aggregator is in every group file's answer."""
    CURRENT[0] = "shared_t7_files_still_reach_their_groups_and_the_aggregator"
    tree = named_tree(_current_run())
    if not require_selector():
        return
    groups = [f"harness/tests/t7/g_{n}.py" for n in _NAMED_GROUPS]
    wanted = {"pipeline/both.py": ["harness/tests/t7/g_e.py", "harness/tests/t7/g_f.py", _AGG],
              "harness/tests/t7/common.py": groups + [_AGG]}
    wanted.update({group: [group, _AGG] for group in groups})
    for rel, want in wanted.items():
        code, lines, err = run_selector([rel], tree)
        if code != 0:
            expect(False, f"{rel}: the selector exited {code}, expected 0 ({err.strip()[-200:]})")
            continue
        missing = sorted(set(want) - set(lines))
        expect(not missing, f"{rel}: a reaching suite is not printed: {missing}")


# --------------------------------------------------------------------------------- browser specs (a synthetic app)

_ORDERS_SPEC = "app/tests/orders.spec.ts"
_HOME_SPEC = "app/tests/home.spec.ts"
BROWSER_TREE = {
    "app/src/main.tsx": "import './App'\n",
    "app/src/App.tsx": (
        "import { Orders } from './Orders'\n"
        "import { Home } from './Home'\n"
        "import './deviceMemory'\n"
        "export const ROUTES = [\n"
        "  { path: '/orders', view: Orders },\n"
        "  { path: '/home', view: Home },\n"
        "]\n"),
    "app/src/Orders.tsx": "import './Orders.css'\nexport const Orders = 1\n",
    "app/src/Orders.css": ".orders { color: inherit }\n",
    "app/src/Home.tsx": "export const Home = 1\n",
    "app/src/deviceMemory.ts": "export const theme = 1\n",
    "app/src/kit/index.tsx": "export const Button = 1\n",
    "app/src/stray.ts": "export const stray = 1\n",
    _ORDERS_SPEC: (
        "const url = '#/orders'\n"
        "const words = readFileSync(new URL('../../docs/words.json', import.meta.url), 'utf8')\n"
        "const script = readFileSync(new URL('../../scripts/kit-adoption.mjs', import.meta.url), 'utf8')\n"),
    _HOME_SPEC: "const url = '#/home'\n",
    "docs/words.json": "{}\n",
    "docs/later.txt": "later\n",
    "scripts/kit-adoption.mjs": "export const x = 1\n",
    "scripts/machine-words.json": "{}\n",
}

_BROWSER: Dict[str, Path] = {}


def browser_tree(run: Path) -> Path:
    if "root" not in _BROWSER:
        _BROWSER["root"] = write_tree(run / "browser", BROWSER_TREE)
    return _BROWSER["root"]


@case
def screen_file_and_its_css_reach_the_spec_that_names_its_route() -> None:
    """A screen and its stylesheet reach the spec that names the route alone. app/src/stray.ts, which no screen
    imports, is unmapped, so it reaches every spec. docs/later.txt, outside app/ and read by nothing, reaches none."""
    CURRENT[0] = "screen_file_and_its_css_reach_the_spec_that_names_its_route"
    tree = browser_tree(_current_run())
    if not require_selector():
        return
    for rel, want in (("app/src/Orders.tsx", [_ORDERS_SPEC]), ("app/src/Orders.css", [_ORDERS_SPEC]),
                      ("app/src/Home.tsx", [_HOME_SPEC]),
                      ("app/src/stray.ts", [_HOME_SPEC, _ORDERS_SPEC]), ("docs/later.txt", [])):
        select_expect(rel, [rel], tree, want)


@case
def shared_surface_reaches_every_spec() -> None:
    """The kit and a support file of the shell reach both specs."""
    CURRENT[0] = "shared_surface_reaches_every_spec"
    tree = browser_tree(_current_run())
    if not require_selector():
        return
    for rel in ("app/src/kit/index.tsx", "app/src/deviceMemory.ts"):
        select_expect(rel, [rel], tree, [_HOME_SPEC, _ORDERS_SPEC])


@case
def browser_spec_prints_itself() -> None:
    CURRENT[0] = "browser_spec_prints_itself"
    tree = browser_tree(_current_run())
    if not require_selector():
        return
    select_expect(_HOME_SPEC, [_HOME_SPEC], tree, [_HOME_SPEC])


@case
def file_a_spec_reads_and_a_scope_path_reach_specs() -> None:
    """A file one spec reads reaches that spec. A `SCOPE` path outside app/ reaches the spec that reads it, and every
    spec when none does."""
    CURRENT[0] = "file_a_spec_reads_and_a_scope_path_reach_specs"
    tree = browser_tree(_current_run())
    if not require_selector():
        return
    for rel, want in (("docs/words.json", [_ORDERS_SPEC]), ("scripts/kit-adoption.mjs", [_ORDERS_SPEC]),
                      ("scripts/machine-words.json", [_HOME_SPEC, _ORDERS_SPEC])):
        select_expect(rel, [rel], tree, want)


@case
def real_unmapped_app_file_reaches_every_spec() -> None:
    """Three real `app/` files a spec loads and the spec map does not hold: the filters harness page, a worker and a
    stylesheet. Each prints every spec. A gated spec is left out of the demand: it needs its own closure."""
    CURRENT[0] = "real_unmapped_app_file_reaches_every_spec"
    bs = load_scope_script("browser-scope.py")
    every = set(bs.all_specs()) - set(bs.GATED_SPECS)
    unmapped = ("app/tests/filters/harness.tsx", "app/src/encode-worker.ts", "app/src/fonts.css")
    mapped = bs.build_reverse_map()
    scope = [
        expect("app/tests/filters.spec.ts" in every, "scope: app/tests/filters.spec.ts is not an ungated spec"),
        expect(all((ROOT / rel).is_file() for rel in unmapped), "scope: an unmapped file of this case left the tree"),
        expect(not [rel for rel in unmapped if rel in mapped or bs.is_shared_surface(rel)],
               "scope: the spec map now holds a file of this case, so it proves nothing"),
    ]
    if not all(scope) or not require_selector():
        return
    for rel in unmapped:
        code, lines, err = run_selector([rel], ROOT)
        if not expect(code == 0, f"{rel}: the selector exited {code}, expected 0 ({err.strip()[-200:]})"):
            continue
        missing = sorted(every - set(lines))
        expect(not missing, f"{rel}: {len(missing)} of {len(every)} specs are not printed, such as {missing[:2]}")


# --------------------------------------------------------------------------------- script self-tests

_PY_TEST = "scripts/alpha-selftest.py"
_SH_TEST = "scripts/beta-selftest.sh"
_AUDIT_TEST = "scripts/docs_audit/selftest_gamma.py"
_NODE_TEST = "scripts/delta-selftest.mjs"
SELFTEST_TREE = {
    _PY_TEST: (
        "import subprocess\nimport sys\nfrom pathlib import Path\n\n"
        "from pipeline import imported_leaf\n\n"
        "ROOT = Path(__file__).resolve().parent.parent\n"
        "NAMED = 'docs/alpha.txt'\n"
        "subprocess.run([sys.executable, str(ROOT / 'scripts' / 'alpha_tool.py')])\n"),
    _SH_TEST: (
        "#!/usr/bin/env bash\n"
        "HERE=\"$(dirname \"$0\")\"\n"
        "python3 scripts/beta_tool.py\n"
        "SIB=\"$HERE/beta_sib.py\"\n"
        "cat app/beta.ts\n"),
    _AUDIT_TEST: (
        "from pathlib import Path\n\n"
        "from pipeline import audit_leaf\n\n"
        "ROOT = Path(__file__).resolve().parents[2]\n"
        "TOOL = ROOT / 'scripts' / 'gamma_tool.py'\n"
        "NAMED = 'docs/gamma.md'\n"),
    _NODE_TEST: "import { tool } from './delta_tool.mjs'\n\ntool()\n",
    "scripts/delta_tool.mjs": "import { leaf } from './delta_leaf.mjs'\n\nexport const tool = () => leaf\n",
    "scripts/delta_leaf.mjs": "export const leaf = 1\n",
    "scripts/delta_far.mjs": "export const far = 1\n",
    "scripts/alpha_tool.py": "from pipeline import run_leaf\n",
    "scripts/beta_tool.py": "from pipeline import shell_leaf\n",
    "scripts/beta_sib.py": "X = 1\n",
    "scripts/gamma_tool.py": "X = 1\n",
    "app/beta.ts": "export const x = 1\n",
    "docs/alpha.txt": "alpha\n",
    "docs/gamma.md": "gamma\n",
    "pipeline/__init__.py": "",
    "pipeline/imported_leaf.py": "from pipeline import deep_leaf\n",
    "pipeline/deep_leaf.py": "X = 1\n",
    "pipeline/run_leaf.py": "X = 1\n",
    "pipeline/shell_leaf.py": "X = 1\n",
    "pipeline/audit_leaf.py": "X = 1\n",
    "pipeline/far_leaf.py": "X = 1\n",
}

_SELFTEST: Dict[str, Path] = {}


def selftest_tree(run: Path) -> Path:
    if "root" not in _SELFTEST:
        _SELFTEST["root"] = write_tree(run / "selftests", SELFTEST_TREE)
    return _SELFTEST["root"]


def expect_selftest(tree: Path, test: str, reached: Tuple[str, ...]) -> None:
    """`test` is printed, alone, for itself and for each file of `reached`; a file no self-test reaches prints
    nothing."""
    for rel in (test, *reached):
        select_expect(rel, [rel], tree, [test])
    select_expect("pipeline/far_leaf.py", ["pipeline/far_leaf.py"], tree, [])


@case
def python_selftest_reaches_what_it_imports_runs_or_names() -> None:
    CURRENT[0] = "python_selftest_reaches_what_it_imports_runs_or_names"
    tree = selftest_tree(_current_run())
    if not require_selector():
        return
    expect_selftest(tree, _PY_TEST, ("pipeline/imported_leaf.py", "pipeline/deep_leaf.py", "scripts/alpha_tool.py",
                                     "pipeline/run_leaf.py", "docs/alpha.txt"))


@case
def shell_selftest_reaches_what_it_runs_or_names() -> None:
    CURRENT[0] = "shell_selftest_reaches_what_it_runs_or_names"
    tree = selftest_tree(_current_run())
    if not require_selector():
        return
    expect_selftest(tree, _SH_TEST, ("scripts/beta_tool.py", "pipeline/shell_leaf.py", "scripts/beta_sib.py",
                                     "app/beta.ts"))


@case
def docs_audit_selftest_reaches_what_it_imports_runs_or_names() -> None:
    CURRENT[0] = "docs_audit_selftest_reaches_what_it_imports_runs_or_names"
    tree = selftest_tree(_current_run())
    if not require_selector():
        return
    expect_selftest(tree, _AUDIT_TEST, ("pipeline/audit_leaf.py", "scripts/gamma_tool.py", "docs/gamma.md"))


@case
def node_selftest_reaches_itself_and_what_it_imports() -> None:
    CURRENT[0] = "node_selftest_reaches_itself_and_what_it_imports"
    tree = selftest_tree(_current_run())
    if not require_selector():
        return
    expect_selftest(tree, _NODE_TEST, ("scripts/delta_tool.mjs", "scripts/delta_leaf.mjs"))
    select_expect("scripts/delta_far.mjs", ["scripts/delta_far.mjs"], tree, [])


@case
def real_kit_adoption_selftest_is_picked() -> None:
    """The node self-tests are found by glob: a path written here would make the selector print this file for it."""
    CURRENT[0] = "real_kit_adoption_selftest_is_picked"
    tool = "scripts/kit-adoption.mjs"
    tests = [f"scripts/{p.name}" for p in sorted((ROOT / "scripts").glob("*-selftest.mjs"))]
    scope = [expect((ROOT / tool).is_file(), f"scope: {tool} left the tree"),
             expect(bool(tests), "scope: the tree has no node self-test")]
    if not all(scope) or not require_selector():
        return
    for test in tests:
        select_expect(test, [test], ROOT, [test])
    code, lines, err = run_selector([tool], ROOT)
    if expect(code == 0, f"{tool}: the selector exited {code}, expected 0 ({err.strip()[-200:]})"):
        expect(any(test in lines for test in tests), f"{tool}: no node self-test is printed")


@case
def real_eslint_config_reaches_the_selftest_that_runs_it() -> None:
    """scripts/hand-search-selftest.py shells out to eslint and names app/eslint.config.js as its real subject."""
    CURRENT[0] = "real_eslint_config_reaches_the_selftest_that_runs_it"
    test, rel = "scripts/hand-search-selftest.py", "app/eslint.config.js"
    scope = [expect((ROOT / rel).is_file(), f"scope: {rel} left the tree"),
             expect((ROOT / test).is_file() and rel in (ROOT / test).read_text(encoding="utf-8"),
                    f"scope: {test} no longer names {rel}")]
    if not all(scope) or not require_selector():
        return
    code, lines, err = run_selector([rel], ROOT)
    if expect(code == 0, f"{rel}: the selector exited {code}, expected 0 ({err.strip()[-200:]})"):
        expect(test in lines, f"{rel}: {test} is not printed")


@case
def edit_to_a_spec_or_a_selftest_changes_the_next_cached_answer() -> None:
    """docs/later.txt is read by nothing at first. An edit to a spec, then to a self-test, each shows in the next
    answer from the same cache folder."""
    CURRENT[0] = "edit_to_a_spec_or_a_selftest_changes_the_next_cached_answer"
    run = _current_run()
    tree = write_tree(run / "cached-kinds", {**BROWSER_TREE, _PY_TEST: "X = 1\n"})
    args = ["docs/later.txt", "--root", str(tree), "--cache-dir", str(run / "kinds-cache")]
    if not require_selector():
        return
    select_expect("before any edit", args, run, [])
    write_tree(tree, {_HOME_SPEC: BROWSER_TREE[_HOME_SPEC]
                      + "const t = readFileSync(new URL('../../docs/later.txt', import.meta.url), 'utf8')\n"})
    select_expect("after an edit to a spec", args, run, [_HOME_SPEC])
    write_tree(tree, {_PY_TEST: "NAMED = 'docs/later.txt'\n"})
    select_expect("after an edit to a self-test", args, run, [_HOME_SPEC, _PY_TEST])


# --------------------------------------------------------------------------------- --root reads the tree it is pointed at


@case
def root_reads_the_tree_it_is_pointed_at() -> None:
    """Class 8: --root wins over the cwd. With --root naming the fixture, a file the fixture holds and the checkout
    does not selects from the fixture, from an unrelated cwd. With --root naming a tree without the file's importer,
    the same file selects nothing, even from a cwd that is the fixture."""
    CURRENT[0] = "root_reads_the_tree_it_is_pointed_at"
    run = _current_run()
    tree = base_tree(run)
    if not all([
        expect((tree / "pipeline/direct_leaf.py").is_file(), "scope: the fixture lost pipeline/direct_leaf.py"),
        expect(not (ROOT / "pipeline/direct_leaf.py").exists(), "scope: the checkout holds pipeline/direct_leaf.py, so the case proves nothing"),
        expect((ROOT / "pipeline/walkplan.py").is_file() and not (tree / "pipeline/walkplan.py").exists(),
               "scope: the checkout and the fixture do not differ on pipeline/walkplan.py"),
    ]) or not require_selector():
        return
    # --root from a folder that is neither the checkout nor the fixture: the answer comes from --root alone.
    select_expect("--root names the fixture", ["pipeline/direct_leaf.py", "--root", str(tree)], run,
                  ["harness/tests/t1_direct.py"])
    code, lines, err = run_selector(["pipeline/walkplan.py", "--root", str(tree)], run)
    if code is None:
        expect(False, f"--root names the fixture, walkplan.py: the selector {err}")
    else:
        expect(lines == [], f"--root names the fixture: pipeline/walkplan.py is printed from the checkout, not the fixture: {lines[:3]}")
    # --root beats the cwd: run inside the fixture, but name a tree that holds the file and not its importer.
    bare = write_tree(run / "no-importer", {"pipeline/direct_leaf.py": "VALUE = 1\n"})
    code, lines, err = run_selector(["pipeline/direct_leaf.py", "--root", str(bare)], tree)
    if code is None:
        expect(False, f"--root beats the cwd: the selector {err}")
    else:
        expect(code == 0, f"--root beats the cwd: the selector exited {code}, expected 0 ({err.strip()[-200:]})")
        expect(lines == [], f"--root beats the cwd: the selector read the cwd, not --root, and printed {lines[:3]}")


# --------------------------------------------------------------------------------- scanner edges (TypeScript strings, dynamic imports)


@case
def ts_regex_quote_on_the_line_before_a_read_still_selects() -> None:
    """Control, green on the current scanner. A regex literal's quote ends at its own line, so the read on the next
    line is still a read."""
    CURRENT[0] = "ts_regex_quote_on_the_line_before_a_read_still_selects"
    run = _current_run()
    tree = ts_tree(run, "a2a-line-before",
                   "const apostrophe = /'/\n"
                   "const text = readFileSync(new URL('../../src/x.ts', import.meta.url), 'utf8')\n")
    if not require_selector():
        return
    select_expect("app/src/x.ts, a regex quote on the line before the read", ["app/src/x.ts"], tree,
                  ["app/tests/unit/t.unit.ts"])


@case
def ts_regex_quote_on_the_read_line_does_not_hide_the_read() -> None:
    """The scanner takes a regex literal's quote for a string opener. On the read's own line the string runs past the
    read's opening quote, so the read is lost."""
    CURRENT[0] = "ts_regex_quote_on_the_read_line_does_not_hide_the_read"
    run = _current_run()
    tree = ts_tree(run, "a2b-same-line",
                   "const ok = /'/.test(s); const text = readFileSync(new URL('../../src/x.ts', import.meta.url), 'utf8')\n")
    if not require_selector():
        return
    select_expect("app/src/x.ts, a regex quote on the read's own line", ["app/src/x.ts"], tree,
                  ["app/tests/unit/t.unit.ts"])


@case
def ts_multi_line_template_with_comment_openers_does_not_hide_a_read() -> None:
    """Control, green on the current scanner. `//` and `/*` inside a multi-line template literal are text, so the read
    after the template is still a read."""
    CURRENT[0] = "ts_multi_line_template_with_comment_openers_does_not_hide_a_read"
    run = _current_run()
    tree = ts_tree(run, "a3-template",
                   "const doc = `\n  // a line comment in a template\n  /* a block opener in a template\n`\n"
                   "const text = readFileSync(new URL('../../src/x.ts', import.meta.url), 'utf8')\n")
    if not require_selector():
        return
    select_expect("app/src/x.ts, after a multi-line template with // and /*", ["app/src/x.ts"], tree,
                  ["app/tests/unit/t.unit.ts"])


@case
def ts_lone_quote_in_a_string_or_comment_does_not_hide_a_read() -> None:
    """Control, green on the current scanner. A lone quote inside a double-quoted string or a line comment opens no
    string, so the read after it is still a read."""
    CURRENT[0] = "ts_lone_quote_in_a_string_or_comment_does_not_hide_a_read"
    run = _current_run()
    tree = ts_tree(run, "a4-lone-quote",
                   "const msg = \"Don't\"\n"
                   "// it's\n"
                   "const text = readFileSync(new URL('../../src/x.ts', import.meta.url), 'utf8')\n")
    if not require_selector():
        return
    select_expect("app/src/x.ts, after a lone quote in a string and a comment", ["app/src/x.ts"], tree,
                  ["app/tests/unit/t.unit.ts"])


@case
def ts_dynamic_import_in_a_unit_test_selects_the_module_it_loads() -> None:
    """A unit test that loads a module by `await import('../../src/x.ts')` runs that module, so the module's unit test
    is selected. The scanner leaves an import specifier out of the text reads, so a dynamic import has to be read as
    a load of its own."""
    CURRENT[0] = "ts_dynamic_import_in_a_unit_test_selects_the_module_it_loads"
    run = _current_run()
    tree = ts_tree(run, "g-dynamic-import",
                   "import { test, expect } from './unit'\n\n"
                   "test('dyn', async () => {\n"
                   "  const m = await import('../../src/x.ts')\n"
                   "  expect(m.x)\n"
                   "})\n")
    if not require_selector():
        return
    select_expect("app/src/x.ts, loaded by await import() in a unit test", ["app/src/x.ts"], tree,
                  ["app/tests/unit/t.unit.ts"])


# --------------------------------------------------------------------------------- subprocess shims and the cli package


@case
def bash_shim_running_python_m_cli_reaches_the_cli_package() -> None:
    """A suite runs `./banchi`, a bash shim whose one line is `exec python3 -m cli`. The shim execs the package, so the
    `cli/` package reaches the suite."""
    CURRENT[0] = "bash_shim_running_python_m_cli_reaches_the_cli_package"
    run = _current_run()
    tree = write_tree(run / "f1-shim", {
        "harness/__init__.py": "",
        "harness/tests/__init__.py": "",
        "harness/tests/t6_shim.py": "import subprocess\n\n\ndef run():\n    subprocess.run(['./banchi', 'identify'], check=True)\n",
        "banchi": "#!/usr/bin/env bash\nexec python3 -m cli \"$@\"\n",
        "cli/__init__.py": "",
        "cli/__main__.py": "from cli import cli_leaf\n\n\nprint(cli_leaf.VALUE)\n",
        "cli/cli_leaf.py": "VALUE = 5\n",
    })
    if not require_selector():
        return
    select_expect("cli/cli_leaf.py, reached through ./banchi, a bash shim", ["cli/cli_leaf.py"], tree,
                  ["harness/tests/t6_shim.py"])


@case
def suite_running_sys_executable_m_cli_reaches_the_cli_package() -> None:
    """A suite runs `[sys.executable, '-m', 'cli']`. The module name is a literal argument, so the `cli/` package it
    runs reaches the suite."""
    CURRENT[0] = "suite_running_sys_executable_m_cli_reaches_the_cli_package"
    run = _current_run()
    tree = write_tree(run / "f2-module", {
        "harness/__init__.py": "",
        "harness/tests/__init__.py": "",
        "harness/tests/t6_module.py": ("import subprocess\nimport sys\n\n\ndef run():\n"
                                       "    subprocess.run([sys.executable, '-m', 'cli'], check=True)\n"),
        "cli/__init__.py": "",
        "cli/__main__.py": "from cli import cli_leaf\n\n\nprint(cli_leaf.VALUE)\n",
        "cli/cli_leaf.py": "VALUE = 5\n",
    })
    if not require_selector():
        return
    select_expect("cli/cli_leaf.py, reached through sys.executable -m cli", ["cli/cli_leaf.py"], tree,
                  ["harness/tests/t6_module.py"])


# --------------------------------------------------------------------------------- inputs the selector must survive


@case
def suite_that_does_not_parse_is_still_printed() -> None:
    """A suite that does not parse is still a suite. The selector cannot read its imports, so it selects more, never
    prints nothing."""
    CURRENT[0] = "suite_that_does_not_parse_is_still_printed"
    run = _current_run()
    tree = write_tree(run / "c-syntax", {
        "harness/__init__.py": "",
        "harness/tests/__init__.py": "",
        "pipeline/__init__.py": "",
        "harness/tests/t1_broken.py": "from pipeline import broken_leaf\n\n\ndef run(:\n    return broken_leaf.X\n",
        "pipeline/broken_leaf.py": "X = 1\n",
    })
    if not all([expect(does_not_parse((tree / "harness/tests/t1_broken.py").read_text(encoding="utf-8")),
                       "scope: t1_broken.py parses, so the case does not test a syntax error")]) or not require_selector():
        return
    select_expect("pipeline/broken_leaf.py, imported by a suite that does not parse", ["pipeline/broken_leaf.py"], tree,
                  ["harness/tests/t1_broken.py"])


@case
def reached_latin1_module_exits_zero_and_its_suite_prints() -> None:
    """A module a suite imports carries a PEP 263 latin-1 cookie and a byte that is not UTF-8. The selector reads it as
    data: exit 0, the suite printed, no traceback."""
    CURRENT[0] = "reached_latin1_module_exits_zero_and_its_suite_prints"
    run = _current_run()
    tree = write_tree(run / "d1-latin", {
        "harness/__init__.py": "",
        "harness/tests/__init__.py": "",
        "pipeline/__init__.py": "",
        "harness/tests/t1_latin.py": "from pipeline import latin_leaf, direct_leaf\n\n\ndef run():\n    return latin_leaf.X\n",
        "pipeline/direct_leaf.py": "VALUE = 1\n",
    })
    latin = b"# -*- coding: latin-1 -*-\nX = 'caf\xe9'\n"
    (tree / "pipeline/latin_leaf.py").write_bytes(latin)
    if not all([expect(is_not_utf8(latin), "scope: the latin-1 fixture decodes as UTF-8, so it has no non-UTF-8 byte")]) \
            or not require_selector():
        return
    select_expect("pipeline/direct_leaf.py, with a latin-1 module reached through t1_latin", ["pipeline/direct_leaf.py"],
                  tree, ["harness/tests/t1_latin.py"])


@case
def script_run_by_a_suite_that_is_latin1_exits_zero_and_its_suite_prints() -> None:
    """A suite runs a script by its literal path, and the script carries a latin-1 cookie and a byte that is not UTF-8.
    The selector reads the script as data: exit 0, the suite printed, no traceback."""
    CURRENT[0] = "script_run_by_a_suite_that_is_latin1_exits_zero_and_its_suite_prints"
    run = _current_run()
    tree = write_tree(run / "d2-script", {
        "harness/__init__.py": "",
        "harness/tests/__init__.py": "",
        "harness/tests/t1_runs.py": ("import subprocess\nimport sys\n\n\ndef run():\n"
                                     "    subprocess.run([sys.executable, 'scripts/latin_tool.py'], check=True)\n"),
    })
    latin = b"# -*- coding: latin-1 -*-\nprint('caf\xe9')\n"
    (tree / "scripts").mkdir(parents=True, exist_ok=True)
    (tree / "scripts/latin_tool.py").write_bytes(latin)
    if not all([expect(is_not_utf8(latin), "scope: the latin-1 script decodes as UTF-8, so it has no non-UTF-8 byte")]) \
            or not require_selector():
        return
    select_expect("scripts/latin_tool.py, a latin-1 script a suite runs", ["scripts/latin_tool.py"], tree,
                  ["harness/tests/t1_runs.py"])


@case
def selector_run_writes_no_bytecode_beside_the_scope_scripts() -> None:
    """The selector loads guard-scope.py and browser-scope.py. A run leaves no __pycache__ beside them, so the copy's
    scripts folder holds no bytecode after the run, and the bare python3 the consumer runs is the one that is checked."""
    CURRENT[0] = "selector_run_writes_no_bytecode_beside_the_scope_scripts"
    run = _current_run()
    tree = base_tree(run)
    copy = run / "bytecode-copy"
    (copy / "scripts").mkdir(parents=True, exist_ok=True)
    for name in ("tests-for.py", "guard-scope.py", "browser-scope.py"):
        shutil.copyfile(ROOT / "scripts" / name, copy / "scripts" / name)
    if not require_selector():
        return
    code, lines, err = run_selector(["pipeline/direct_leaf.py", "--root", str(tree)], run,
                                    script=copy / "scripts" / "tests-for.py")
    if code is None:
        expect(False, f"pipeline/direct_leaf.py: the copied selector {err}")
        return
    expect(code == 0, f"pipeline/direct_leaf.py: the copied selector exited {code}, expected 0 ({err.strip()[-200:]})")
    expect_suites("pipeline/direct_leaf.py, from a copy of the selector", lines, ["harness/tests/t1_direct.py"])
    made = sorted(str(p.relative_to(copy)) for p in copy.rglob("__pycache__"))
    expect(not made, f"the selector wrote bytecode beside the scope scripts: {made}")


@case
def kept_reads_are_reused_and_dropped_when_the_tree_changes() -> None:
    """The selector keeps each suite's reach for one state of the tree. A second ask reads the kept copy, which the
    case proves by editing that copy. A new file in the tree drops it."""
    CURRENT[0] = "kept_reads_are_reused_and_dropped_when_the_tree_changes"
    run = _current_run()
    tree = base_tree(run)
    cache = run / "reach-cache"
    args = ["pipeline/direct_leaf.py", "--root", str(tree), "--cache-dir", str(cache)]
    if not require_selector():
        return
    select_expect("the first ask", args, run, ["harness/tests/t1_direct.py"])
    kept = sorted(cache.glob("*.json")) if cache.is_dir() else []
    if not expect(len(kept) == 1, f"the first ask kept {len(kept)} files, expected 1"):
        return
    kept[0].write_text(kept[0].read_text(encoding="utf-8").replace("t1_direct", "t1_kept"), encoding="utf-8")
    select_expect("the second ask reads the kept copy", args, run, ["harness/tests/t1_kept.py"])
    write_tree(tree, {"harness/tests/t9_late.py": "def run():\n    pass\n"})
    select_expect("a new suite drops the kept copy", args, run, ["harness/tests/t1_direct.py"])
    write_tree(tree, {"harness/tests/t9_late.py": "from pipeline import direct_leaf\n\n\ndef run():\n    pass\n"})
    select_expect("an edit to a file drops the kept copy", args, run,
                  ["harness/tests/t1_direct.py", "harness/tests/t9_late.py"])


# --------------------------------------------------------------------------------- guard-scope's derived subjects


@case
def derived_subjects_keep_the_subscript_widening() -> None:
    """guard-scope's `derive_subjects` reads a path chain that starts at a subscript, such as
    `Path(__file__).resolve().parents[3] / "scripts" / "x.py"`. Three suites' subjects come from that shape, and the
    widening is pinned so a change that drops it is seen."""
    CURRENT[0] = "derived_subjects_keep_the_subscript_widening"
    want = {
        "harness/tests/t6_geometry.py": ["demo-assets/extra/photos/0000.jpg"],
        "harness/tests/t7/price_fresh.py": ["fixtures/riftbound_export_untouched.csv", "scripts/price-refresh-daily.py",
                                            "scripts/launchagent.py"],
        "harness/tests/t7/price_moves.py": ["scripts/price-refresh-daily.py", "scripts/launchagent.py"],
    }
    shape = {
        "harness/tests/t6_geometry.py": ['"demo-assets" / "extra" / "photos" / "0000.jpg"'],
        "harness/tests/t7/price_fresh.py": ['parents[1] / "fixtures" / "riftbound_export_untouched.csv"',
                                            'parents[3] / "scripts" / "price-refresh-daily.py"'],
        "harness/tests/t7/price_moves.py": ['parents[3] / "scripts" / "price-refresh-daily.py"'],
    }
    scope = []
    for rel, needles in shape.items():
        text = (ROOT / rel).read_text(encoding="utf-8")
        for needle in needles:
            scope.append(expect(needle in text, f"scope: {rel} no longer holds the path chain {needle}"))
    scope.append(expect("import launchagent" in (ROOT / "scripts/price-refresh-daily.py").read_text(encoding="utf-8"),
                        "scope: price-refresh-daily.py no longer imports launchagent, so launchagent.py is not a subject"))
    if not all(scope):
        return
    gs = load_scope_script("guard-scope.py")
    for rel, subjects in want.items():
        got = set(gs.derive_subjects(ROOT / rel))
        missing = sorted(set(subjects) - got)
        expect(not missing, f"{rel}: derive_subjects does not name {missing}, so the subscript widening is gone")


# --------------------------------------------------------------------------------- planted breaks (bounded)


@case
def planted_break_python_selected_red_unselected_green_clean_green() -> None:
    """Class 7, Python leg. A real product file, pipeline/namefold.py, copied verbatim into a run folder with one fast
    suite that loads it (t9_fast) and one unrelated (t2_other). The selector names t9_fast; a raise in namefold turns
    t9_fast red and leaves t2_other green; the clean tree is green. Bounded: two small modules, no store, no server."""
    CURRENT[0] = "planted_break_python_selected_red_unselected_green_clean_green"
    run = _current_run()
    tree = write_tree(run / "plant-py", PLANT_TREE_TESTS)
    real = ROOT / "pipeline/namefold.py"
    clean_text = real.read_text(encoding="utf-8")
    shutil.copyfile(real, tree / "pipeline/namefold.py")
    if not all([expect("def fold_name_typography(text) -> str:" in clean_text,
                       "scope: pipeline/namefold.py no longer defines fold_name_typography")]) or not require_selector():
        return
    code, lines, err = run_selector(["pipeline/namefold.py", "--root", str(tree)], run)
    if code is None or code != 0:
        expect(False, f"planted break: the selector exited {code}, expected 0 ({err.strip()[-160:]})")
        return
    expect(sorted(lines) == ["harness/tests/t9_fast.py"],
           f"planted break: the selector printed {lines[:3]}, expected only harness/tests/t9_fast.py")
    code, out = suite_green(tree, "harness.tests.t9_fast")
    expect(code == 0, f"planted break, clean tree: the selected suite is not green (exit {code}): {out[-160:]}")
    code, out = suite_green(tree, "harness.tests.t2_other")
    expect(code == 0, f"planted break, clean tree: the unselected suite is not green (exit {code}): {out[-160:]}")
    planted = clean_text.replace("def fold_name_typography(text) -> str:",
                                 "def fold_name_typography(text) -> str:\n    raise RuntimeError('planted: pipeline/namefold.py')", 1)
    (tree / "pipeline/namefold.py").write_text(planted, encoding="utf-8")
    code, out = suite_green(tree, "harness.tests.t9_fast")
    expect(code != 0, "planted break: the selected suite t9_fast stayed green with a raise in its module")
    code, out = suite_green(tree, "harness.tests.t2_other")
    expect(code == 0, f"planted break: the unselected suite t2_other went red (exit {code}): {out[-160:]}")


@case
def planted_break_typescript_selected_red_unselected_green_clean_green() -> None:
    """Class 7, TypeScript leg. A copy of app/ (node_modules linked from the checkout), scripts/kit-adoption.mjs,
    which tab-title.unit.ts runs, and the scripts/css-declarations.mjs it imports. The selector names tab-title for app/src/tabTitle.ts; a throw at the end of
    tabTitle.ts turns tab-title red and leaves dispenser green. Needs `npm ci --prefix app`."""
    CURRENT[0] = "planted_break_typescript_selected_red_unselected_green_clean_green"
    run = _current_run()
    node_modules = ROOT / "app/node_modules"
    if not all([expect(node_modules.is_dir(), "app/node_modules is missing: run `npm ci --prefix app` first")]):
        return
    if not require_selector():
        return
    code, lines, err = run_selector(["app/src/tabTitle.ts"], ROOT)
    if code != 0:
        expect(False, f"planted break (TypeScript): the selector exited {code}, expected 0 ({err.strip()[-160:]})")
        return
    selected = [line for line in lines if line.endswith(".unit.ts")]
    if not expect("app/tests/unit/tab-title.unit.ts" in selected, "planted break (TypeScript): the selector did not name tab-title.unit.ts"):
        return
    unselected = ["app/tests/unit/dispenser.unit.ts"]
    copy = run / "plant-ts"
    shutil.copytree(ROOT / "app", copy / "app",
                    ignore=shutil.ignore_patterns("node_modules", "public", "dist", "test-results", "playwright-report"))
    os.symlink(node_modules, copy / "app" / "node_modules", target_is_directory=True)
    (copy / "scripts").mkdir(parents=True, exist_ok=True)
    for script in ("kit-adoption.mjs", "css-declarations.mjs"):
        shutil.copyfile(ROOT / "scripts" / script, copy / "scripts" / script)
    for suite in selected + unselected:
        code, out = unit_run(copy, suite)
        expect(code == 0, f"planted break (TypeScript), clean tree: {suite} is not green (exit {code}): {out[-160:]}")
    tab = copy / "app/src/tabTitle.ts"
    tab.write_text(tab.read_text(encoding="utf-8") + "\nthrow new Error('planted: app/src/tabTitle.ts')\n", encoding="utf-8")
    code, out = unit_run(copy, "app/tests/unit/tab-title.unit.ts")
    expect(code != 0, "planted break (TypeScript): the selected suite tab-title.unit.ts stayed green with a throw in tabTitle.ts")
    code, out = unit_run(copy, "app/tests/unit/dispenser.unit.ts")
    expect(code == 0, f"planted break (TypeScript): the unselected suite dispenser.unit.ts went red (exit {code}): {out[-160:]}")


def unit_run(copy: Path, suite: str) -> Tuple[Optional[int], str]:
    """One unit file, run the way the consumer runs it: the Playwright unit config, from the app folder."""
    rel = os.path.relpath(copy / suite, copy / "app")
    try:
        done = subprocess.run(["node", "node_modules/@playwright/test/cli.js", "test", "-c", "playwright.unit.config.ts", rel],
                              cwd=str(copy / "app"), capture_output=True, text=True, timeout=UNIT_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, "timed out"
    return done.returncode, (done.stdout + done.stderr).strip()


# --------------------------------------------------------------------------------- runner


_RUN: List[Path] = []


def _current_run() -> Path:
    return _RUN[0]


def main() -> int:
    with run_folder() as run:
        _RUN.append(run)
        for name, fn in CASES:
            before = len(FAILED)
            CURRENT[0] = name
            try:
                fn()
            except Exception as exc:  # a bug in this file is a failure of its case, never a pass
                expect(False, f"test error: {exc!r}")
            mine = [cause for case_name, cause in FAILED[before:]]
            print(("FAIL  " if mine else "ok    ") + name)
            for cause in mine:
                print("      " + cause)
    print("%d of %d cases failed" % (len({c for c, _ in FAILED}), len(CASES)) if FAILED else "all %d cases passed" % len(CASES))
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
