#!/usr/bin/env python3
"""The supervisor's build job, proved against a throwaway tree (D138).

Protects: The supervisor rebuilds a stale bundle, keeps the old one when a build fails, and keeps Python and screen edits on separate tracks.
Governs: D18, D138, D261

WHAT IS UNDER TEST IS THE SUPERVISOR, NOT VITE. The behaviours that matter here are all the
supervisor's own: when it decides the bundle is behind, what it does while a build is running,
what it leaves on disk when one fails, and whether a Python edit and a screen edit stay on
separate tracks. None of that is a fact about the TypeScript compiler, so the "build" in this
tree is a shell script that writes one file — which is also what keeps this ~10s and free of
node, and lets a FAILING build be produced on demand rather than by breaking a real screen.

THE TREE IS A COPY, NOT THIS ONE, and the reason is the same one `scripts/janitor-selftest.sh`
gives: this script starts and stops supervisors, writes pidfiles and swaps directories, and the
checkout it runs in may have the owner's live server in it. A copy has its own `.serve/`, its
own ports and nothing anybody is using.

THE PORT IS PINNED WITH `BANCHI_PORT`, TO A FREE SOCKET THE OS HANDS OUT. The first time this
script ran, the derivation asked whether the directory was a LINKED WORKTREE. A
`shutil.copytree` of this repo is not one, so the copy called itself the main checkout and
claimed :8000, the owner's live capture server over their real store. Measured: `up` in the copy
refused with ":8000 is already held". Since D261 (a copied tree never gets the
live port), only a `.git` DIRECTORY keeps :8000, so a copy with no `.git` takes a slot from its
path. The pin stays: a slot can collide with another worktree's, and a free socket cannot.

ONE ARM IS THE EXCEPTION, AND IT IS GATED. `check_real_build` runs the real `vite build`, through
the real `serve.py up`, in a copy that carries the real `app/` (one-process.md section 1.1). A stub
cannot show that the bundle `up` serves is the one Vite wrote, which is the product's claim. It
needs node and `app/node_modules`, so it runs only with `BANCHI_SERVE_REAL_BUILD=1`. Without the
flag it prints a `serve-real-build: SKIPPED` marker. The stub stays for every other arm.

IN `make check`, NEVER IN THE GIT HOOK. D18: it writes, and nothing that writes may gate a
commit. Same placement and same reason as `audit-self-test`, `githooks-selftest`,
`janitor-selftest` and `verdict-selftest`.
"""

import argparse
import contextlib
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace
from typing import Dict, Optional

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
# `port_split()` is a pure function over a real socket and `lsof` — tested directly, by
# import, rather than through a copied tree and a running supervisor like everything else in
# this file. It has no supervisor state to isolate. Aliased: this file already defines its
# own module-level `serve()` (the CLI-invoking helper below), which would shadow the import.
import serve as serve_module  # noqa: E402

# What a copy needs to run a supervisor and a capture server. `app/` is NOT copied — the tree
# gets a stub one, because a real `app/` means `node_modules` and a real `vite build`, which is
# the one thing this script is deliberately not testing.
CARRY = (
    "scripts/serve.py",
    # THE SUPERVISOR IS MADE OF THIS FILE TOO SINCE THE SELF-SYNC — it is in `SELF_FILES` and
    # imported at module scope, so a tree without it cannot start one at all.
    "scripts/primary_sync.py",
    # `do_up` IMPORTS THIS AT MODULE SCOPE SINCE 7e80e3df (lane R) — it marks the real
    # detached supervisor child directly rather than through the Makefile wrapper. A tree
    # without it fails every `serve.py` invocation at import time, before `.serve/` is ever
    # created, which is what turned into a FileNotFoundError on `supervisor.log` far downstream
    # rather than the ModuleNotFoundError this actually was.
    "scripts/reap_mark.py",
    # `reap_mark.py` itself imports `checkout_root` and `proc_start_epoch` from here.
    "scripts/reap.py",
    "envfile.py",
    "server",
    "store",
    "pipeline",
    "cli",
    "identify",
    "geometry",
    "codes",
    "fixtures",
)

# The stub build. Writes the four files a real build would, so `do_app_file` has something to
# serve and `app_built` is true — and reads `SELFTEST_BUILD` to decide whether to succeed, fail
# or take its time, which is what lets one script exercise all three.
BUILD_STUB = """#!/bin/sh
# A stand-in for `vite build`. Vite's own arguments arrive verbatim and `--outDir` IS HONOURED
# — which is not a detail. A stub that hardcoded its output directory would write to
# `dist.next` no matter what the supervisor asked for, so a supervisor mutated to build
# straight into `dist/` would still pass every arm of this script. Measured: it did.
out=dist.next
while [ $# -gt 0 ]; do
  [ "$1" = "--outDir" ] && { out="$2"; shift; }
  shift
done
mode="${SELFTEST_BUILD:-pass}"
sleep_for="${SELFTEST_BUILD_SLEEP:-0}"
[ "$sleep_for" = "0" ] || sleep "$sleep_for"
if [ "$mode" = "fail" ]; then
  echo "error TS1005: ';' expected."
  exit 2
fi
rm -rf "$out"
mkdir -p "$out/assets"
printf '<!doctype html><title>Banchi</title><!--%s-->' "$(cat generation 2>/dev/null || echo 0)" > "$out/index.html"
printf 'export const build = %s\\n' "$(cat generation 2>/dev/null || echo 0)" > "$out/assets/main-aaaa.js"
printf '{"id":"/"}' > "$out/manifest.webmanifest"
exit 0
"""

PASS = "\033[32mok\033[0m" if sys.stdout.isatty() else "ok"
FAIL = "\033[31mFAIL\033[0m" if sys.stdout.isatty() else "FAIL"

failures: list[str] = []

# Each throwaway tree's pinned capture port. Keyed by tree so `serve()` needs no extra
# argument at nineteen call sites.
PORTS: Dict[Path, int] = {}


def check(condition: bool, message: str) -> None:
    print(f"  {PASS if condition else FAIL}  {message}")
    if not condition:
        failures.append(message)


# What a real `app/` copy leaves out. `node_modules` is linked (see `real_app_into`); `dist*` is
# what the build writes, and a copy must never start with one; `tests/` is the Playwright suite,
# which no build reads.
REAL_APP_SKIP = {"node_modules", "dist", "dist.next", "dist.prev", "tests", "__pycache__"}


def real_app_into(tree: Path) -> None:
    """Copy the real `app/` into `tree`, with `node_modules` linked from the checkout's own.

    THE LINKS ARE PER PACKAGE, NEVER ONE LINK TO THE WHOLE DIRECTORY. `npm ci` deletes
    `node_modules` before it installs, and through a directory link it would delete the
    checkout's own. The supervisor's receipt and Vite's cache are written into `node_modules`,
    and they must land in this copy. Dot-entries are not linked, except `.bin`: they are caches,
    and a cache written through a link would land in the checkout.
    """
    source = ROOT / "app"
    target = tree / "app"
    target.mkdir(parents=True)
    for entry in source.iterdir():
        if entry.name in REAL_APP_SKIP or entry.name.startswith("."):
            continue
        if entry.is_dir():
            shutil.copytree(entry, target / entry.name,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        else:
            shutil.copy2(entry, target / entry.name)
    modules = target / "node_modules"
    modules.mkdir()
    for entry in (source / "node_modules").iterdir():
        if not entry.name.startswith(".") or entry.name == ".bin":
            os.symlink(entry, modules / entry.name)


def build_tree(where: Path, real_app: bool = False) -> Path:
    """A checkout that can run a supervisor. A stub `app/` unless `real_app` asks for the real one.

    `real_app` is the one option, and it is what `check_real_build` uses. The caller checks that
    `app/node_modules` exists first; this does not.
    """
    tree = where / "tree"
    tree.mkdir()
    for name in CARRY:
        source = ROOT / name
        if not source.exists():
            continue
        target = tree / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(
                source, target,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "node_modules"),
            )
        else:
            shutil.copy2(source, target)

    if real_app:
        # No stub `npx` and no stub `npm` on this tree's PATH: the real build runs, or it fails.
        real_app_into(tree)
        PORTS[tree] = free_port()
        return tree

    app = tree / "app"
    (app / "src").mkdir(parents=True)
    (app / "public").mkdir()
    # `node_modules` has to LOOK present or `build_app` refuses before it ever runs the stub —
    # which is correct behaviour and is asserted in its own arm below, not here.
    (app / "node_modules").mkdir()
    (app / "src" / "App.tsx").write_text("export default function App() {}\n", "utf-8")
    (app / "index.html").write_text("<!doctype html>\n", "utf-8")
    (app / "package.json").write_text('{"name": "stub"}\n', "utf-8")
    (app / "package-lock.json").write_text('{"lockfileVersion": 3}\n', "utf-8")
    (app / "generation").write_text("1\n", "utf-8")

    # `npx` is resolved off PATH by `build_app`, so the stub goes in a directory this script
    # puts FIRST on the child's PATH. That is the whole substitution: the supervisor runs
    # exactly the command it always runs.
    # Beside the tree, because `serve()` finds it at `tree.parent / "bin"` — so a second tree
    # in its own directory gets its own stub rather than reaching for the first one's.
    bin_dir = where / "bin"
    bin_dir.mkdir()
    stub = bin_dir / "npx"
    stub.write_text(BUILD_STUB, "utf-8")
    stub.chmod(0o755)
    (bin_dir / "npm").write_text("#!/bin/sh\nexit 0\n", "utf-8")
    (bin_dir / "npm").chmod(0o755)
    PORTS[tree] = free_port()
    return tree


def make_primary_checkout(tree: Path) -> None:
    """Turn the throwaway tree into a PRIMARY checkout with a real `main`.

    D158 is the entry.

    REPRODUCED RATHER THAN ASSERTED ABOUT. The situation this guard exists for is one
    directory — the one D138 serves the owner's real store out of — standing on a feature
    branch, and the only way to know the supervisor refuses it is to put a real supervisor in
    a real checkout in that real state. A mocked `off_main` would prove the arms call it.

    ONLY THREE FILES ARE TRACKED, and that is the whole trick: the switch has to CHANGE a
    watched file or no reload is scheduled and the guard is never reached.
    `server/capture_server.py` stands for the ordinary reload, `app/src/App.tsx` for the
    build, and `scripts/serve.py` for the re-exec, which is the arm that matters most.
    Tracking the rest would add `fixtures/` to a git index for nothing.

    `BANCHI_MAIN=off` throughout: this repo's own pre-commit and ref hooks may be armed
    through the ambient config, and the fixture's seed commits are not the thing under test.
    """
    env = dict(os.environ, BANCHI_MAIN="off")

    def run(*argv: str) -> None:
        subprocess.run(["git", *argv], cwd=str(tree), env=env,  # noqa: S603, S607
                       capture_output=True, text=True, check=False)

    run("init", "-q", "-b", "main")
    run("config", "user.email", "selftest@example.com")
    run("config", "user.name", "selftest")
    run("config", "commit.gpgsign", "false")
    run("add", "--", "scripts/serve.py", "server/capture_server.py", "app/src/App.tsx")
    run("commit", "-qm", "main")

    # A branch that moves an ordinary watched file: the child-restart path.
    run("switch", "-q", "-c", "feature")
    watched = tree / "server" / "capture_server.py"
    watched.write_text(watched.read_text("utf-8") + "\n# branch\n", "utf-8")
    run("commit", "-qam", "a watched file moves on a branch")

    # AND A BRANCH THAT DELETES THE GUARD FROM `scripts/serve.py` ITSELF. That file is in
    # SELF_FILES, so adopting it is a `_reexec` — the supervisor replacing its own image with
    # the code on disk. If the branch check ran after that, this branch's unguarded copy would
    # be the one answering it, which is no guard at all. This is the arm that pins the order.
    # A branch that moves ONLY `app/src`: the build path. The two watch sets are independent
    # by design (D138), so this branch reaches `_check_app` and never `_restart_for` — which
    # is why the app half needs a stand-down of its own and an arm of its own.
    run("switch", "-q", "-c", "app-only", "main")
    tsx = tree / "app" / "src" / "App.tsx"
    tsx.write_text(tsx.read_text("utf-8") + "\n// branch\n", "utf-8")
    run("commit", "-qam", "only the app moves on a branch")

    run("switch", "-q", "-c", "no-guard", "main")
    serve_py = tree / "scripts" / "serve.py"
    text = serve_py.read_text("utf-8")
    gutted = text.replace(
        'if os.environ.get(SERVE_MAIN_ENV) == "off":\n        return None',
        "return None  # guard deleted by this branch",
        1,
    )
    assert gutted != text, "the fixture could not find the guard to delete"
    serve_py.write_text(gutted, "utf-8")
    run("commit", "-qam", "a branch that predates the guard")
    run("switch", "-q", "main")


def give_origin(tree: Path) -> None:
    """Give the fixture a real `origin` whose `main` is one commit AHEAD of the tree's.

    THE EXISTING ARMS DELIBERATELY HAVE NO ORIGIN, and that is what keeps them meaning what
    they meant. `scripts/primary_sync.py` answers `not-subject` for a clone with no
    `refs/remotes/origin/main` — there is no authority to sync to — so every refusal arm above
    still exercises the refusal rather than the sync that now precedes it. This one builds the
    other half: a tree that CAN be synced, so the supervisor's new behaviour is visible.

    The extra commit lands on `app/src/App.tsx`, which is tracked in this fixture, so the
    fast-forward actually changes a watched file. A sync that moved only untracked history
    would prove the ref moved and nothing about the tree the rig serves.
    """
    env = dict(os.environ, BANCHI_MAIN="off")

    def run(where: Path, *argv: str) -> subprocess.CompletedProcess:
        return subprocess.run(["git", *argv], cwd=str(where), env=env,  # noqa: S603, S607
                              capture_output=True, text=True, check=False)

    origin = tree.parent / "origin.git"
    run(tree.parent, "clone", "-q", "--bare", str(tree), str(origin))
    run(tree, "remote", "add", "origin", str(origin))

    # The commit that puts origin ahead, authored in a scratch clone so the fixture tree itself
    # is never moved by the setup.
    scratch = tree.parent / "scratch"
    run(tree.parent, "clone", "-q", str(origin), str(scratch))
    for argv in (("config", "user.email", "selftest@example.com"),
                 ("config", "user.name", "selftest"),
                 ("config", "commit.gpgsign", "false")):
        run(scratch, *argv)
    tsx = scratch / "app" / "src" / "App.tsx"
    tsx.write_text(tsx.read_text("utf-8") + "\n// landed on origin/main\n", "utf-8")
    run(scratch, "commit", "-qam", "a commit only origin has")
    pushed = run(scratch, "push", "-q", "origin", "main")
    assert pushed.returncode == 0, f"the fixture could not push to its own origin: {pushed.stderr}"
    run(tree, "fetch", "-q", "origin")

    gap = run(tree, "rev-list", "--count",
              "refs/heads/main..refs/remotes/origin/main").stdout.strip()
    assert gap == "1", f"the fixture did not put origin ahead: {gap!r}"


def git_switch(tree: Path, branch: str) -> None:
    subprocess.run(["git", "switch", "-q", branch], cwd=str(tree),  # noqa: S603, S607
                   env=dict(os.environ, BANCHI_MAIN="off"),
                   capture_output=True, text=True, check=False)


def free_port() -> int:
    """A port the OS says is free right now. Bound, read, released — the standard idiom, and
    the small race it carries is the right trade against a hard-coded number that would make
    two runs of this script collide."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def serve_env(tree: Path, env: Optional[dict] = None) -> dict:
    child_env = dict(os.environ)
    child_env["BANCHI_HOME"] = str(tree / "home")
    child_env["BANCHI_PORT"] = str(PORTS[tree])
    # A throwaway tree has no `.venv`, so `serve.python_executable` falls back to a bare
    # "python3" resolved off this PATH. A PATH whose first python3 has no Pillow then kills
    # the capture server on start. This test runs under the venv that has the packages, so
    # that venv's directory goes ahead of whatever the caller's PATH holds.
    child_env["PATH"] = os.pathsep.join(
        [str(tree.parent / "bin"), str(Path(sys.executable).parent), child_env.get("PATH", "")]
    )
    child_env.update(env or {})
    return child_env


def serve(tree: Path, *args: str, env: Optional[dict] = None, timeout: int = 120):
    child_env = serve_env(tree, env)
    return subprocess.run(  # noqa: S603
        [sys.executable, str(tree / "scripts" / "serve.py"), *args],
        cwd=str(tree), env=child_env, capture_output=True, text=True, timeout=timeout,
    )


def report(tree: Path) -> dict:
    done = serve(tree, "report", "--json")
    try:
        return json.loads(done.stdout)
    except json.JSONDecodeError:
        return {}


def fetch(port: int, path: str, timeout: float = 5.0):
    """One GET: (status, Content-Type, body). A refusal is an answer, so its body is read too."""
    try:
        with urllib.request.urlopen(
            urllib.request.Request(
                f"http://127.0.0.1:{port}{path}", headers={"Connection": "close"}
            ),
            timeout=timeout,
        ) as response:
            return int(response.status), response.headers.get("Content-Type", ""), response.read()
    except urllib.error.HTTPError as refused:
        return int(refused.code), refused.headers.get("Content-Type", ""), refused.read()
    except OSError as exc:
        # No answer at all: the type's place says whether it was a timeout.
        reason = getattr(exc, "reason", exc)
        return 0, "timed out" if isinstance(reason, TimeoutError) else f"no connection: {reason}", b""


def said(code: int, why: str) -> str:
    """One answer that was not 200, in words: the code, or why there was none."""
    return f"answered {code}" if code else why


def get(port: int, path: str, timeout: float = 5.0):
    status, _, body = fetch(port, path, timeout)
    return status, body


def build_name(port: int) -> Optional[str]:
    """The name the server gives the build it serves, as its `/status` answer's header."""
    try:
        with urllib.request.urlopen(
            urllib.request.Request(
                f"http://127.0.0.1:{port}/status", headers={"Connection": "close"}
            ),
            timeout=5.0,
        ) as response:
            return response.headers.get("X-Banchi-Build")
    except OSError:
        return None


def wait_until(predicate, seconds: float = 30.0, step: float = 0.25) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(step)
    return False


def build_logged(tree: Path) -> bool:
    """Has the last build the supervisor started logged its finish?"""
    text = supervisor_log(tree)
    return text.rfind("app built in") > text.rfind("rebuilding")


def supervisor_log(tree: Path) -> str:
    try:
        return (tree / ".serve" / "supervisor.log").read_text("utf-8")
    except OSError:
        return ""


def check_port_split() -> None:
    """`serve.port_split()` — the 2026-09-23 incident (D43), read-only, D127.

    TWO DISTINCT PROCESSES ON ONE PORT, ONE PER FAMILY, is what the incident measured: an
    IPv4 `0.0.0.0` listener and a LATER IPv6 `::` listener (`IPV6_V6ONLY=1`, so it takes only
    the IPv6 half rather than Task 1's own dual-stack fix) both bind successfully. This test
    reproduces exactly that — a socket bound in this process, and a second bound by a child
    process this test spawns and tears down — and asserts `port_split` calls it `"split"` and
    names both pids. A single listener, bound the same way, must report `"ok"` with nothing
    to print: the everyday case is not a warning.
    """
    print("\n  port_split — the 2026-09-23 incident: `localhost` may reach the wrong process")
    v4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    v4.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    v4.bind(("0.0.0.0", 0))
    v4.listen(1)
    port = v4.getsockname()[1]
    v6 = subprocess.Popen([  # noqa: S603
        sys.executable, "-c",
        "import socket, time\n"
        "s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)\n"
        "s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)\n"
        f"s.bind(('::', {port}))\n"
        "s.listen(1)\n"
        "time.sleep(30)\n",
    ])
    try:
        status, lines = "unknown", []
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            status, lines = serve_module.port_split(port)
            if status == "split":
                break
            time.sleep(0.1)
        check(status == "split", "two distinct processes on one port are reported SPLIT")
        text = "\n".join(lines)
        check(str(os.getpid()) in text, "naming this process's own pid (the IPv4 half)")
        check(str(v6.pid) in text, "and the spawned process's pid (the IPv6 half)")
        check("IPv4" in text and "IPv6" in text, "and which family each one holds")
    finally:
        v6.terminate()
        with contextlib.suppress(subprocess.TimeoutExpired):
            v6.wait(timeout=5)
        v4.close()

    lone = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    lone.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    lone.bind(("127.0.0.1", 0))
    lone.listen(1)
    try:
        status, lines = serve_module.port_split(lone.getsockname()[1])
        check(status == "ok" and not lines, "one listener alone is `ok` — nothing to warn about")
    finally:
        lone.close()


# ---------------------------------------------------------------- idle restart (D176)
# The auto-restart and the app build wait until the owner has been idle for five minutes. A held
# restart fires at two hours, or at once when the skip file exists. The restart cases run in
# process against a clock the test owns, so no case waits for a window.
#
# THE CONTRACT THE BUILD KEEPS: `serve.IDLE_SECONDS` (300) and `serve.HOLD_CAP_SECONDS` (7200);
# the activity file `.serve/activity`, whose mtime is the last change; the skip file
# `.serve/restart-now`; and the Supervisor's own `pending`, `quiet_since`, `app_pending`,
# `app_quiet_since`, `_check_files`, `_check_app`, `_restart_for` and `_reap`. The predicate must
# read the clock through serve.py's module-level `time` name, which the cases replace.
# A linked worktree is told apart by `ports.is_linked_worktree(root)`, and the restart lever asks
# `supervisor_pid(root)` before it arms anything.

NOW = 1_800_000_000.0  # a fixed epoch: no case reads the wall clock


class FakeClock:
    """Stands in for the `time` name serve.py reads. Time moves only when a case moves it."""

    def __init__(self, start: float) -> None:
        self.now = start

    def time(self) -> float:
        return self.now

    def monotonic(self) -> float:
        return self.now

    def sleep(self, _seconds: float) -> None:
        return None

    def __getattr__(self, name: str):
        return getattr(time, name)


@contextlib.contextmanager
def swapped(owner, **names):
    """Replace names on a module or an object for one block, then put them back."""
    saved = {name: getattr(owner, name) for name in names}
    for name, value in names.items():
        setattr(owner, name, value)
    try:
        yield
    finally:
        for name, value in saved.items():
            setattr(owner, name, value)


_ABSENT = object()


@contextlib.contextmanager
def swapped_or_absent(owner, **names):
    """As `swapped`, for a name that may not exist yet: it is removed again on the way out."""
    saved = {name: getattr(owner, name, _ABSENT) for name in names}
    for name, value in names.items():
        setattr(owner, name, value)
    try:
        yield
    finally:
        for name, value in saved.items():
            if value is _ABSENT:
                delattr(owner, name)
            else:
                setattr(owner, name, value)


def run(step) -> str:
    """Run one step of a case. A raise is a failed case, not a dead script."""
    try:
        step()
        return ""
    except Exception as err:  # noqa: BLE001 — the case reports what raised
        return f" (raised {type(err).__name__}: {err})"


def idle_supervisor(base: Path, clock: FakeClock):
    """A Supervisor over a throwaway root whose restart is a recorder, not a spawn."""
    root = base / "root"
    (root / ".serve").mkdir(parents=True)
    sup = serve_module.Supervisor(root=root, watch=False)
    sup.fingerprint = serve_module.fingerprint(root)
    sup.app_fingerprint = serve_module.app_fingerprint(root)
    sup.quiet_since = clock.now - 10
    restarts: list = []
    sup._restart_for = lambda changed: restarts.append(list(changed))
    return sup, restarts


def touch_activity(root: Path, at: float) -> None:
    path = root / ".serve" / "activity"
    path.write_text("", "utf-8")
    os.utime(path, (at, at))


def activity_mtime(tree: Path) -> Optional[int]:
    try:
        return (tree / ".serve" / "activity").stat().st_mtime_ns
    except OSError:
        return None


def post(port: int, path: str, body: dict, timeout: float = 5.0) -> int:
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}", data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Connection": "close"}, method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return int(response.status)
    except urllib.error.HTTPError as refused:
        return int(refused.code)
    except OSError:
        return 0


def check_idle_restart() -> None:
    print("\n  the restart and the app build wait for an idle owner (D176)")
    check(
        getattr(serve_module, "IDLE_SECONDS", None) == 300,
        "serve.IDLE_SECONDS is 300: a change holds the restart for five idle minutes (R-I1)",
    )
    check(
        getattr(serve_module, "HOLD_CAP_SECONDS", None) == 7200,
        "serve.HOLD_CAP_SECONDS is 7200: a held restart goes ahead after two hours (R-I2)",
    )
    clock = FakeClock(NOW)
    with tempfile.TemporaryDirectory() as tmp, swapped(serve_module, time=clock):
        where = Path(tmp)

        sup, restarts = idle_supervisor(where / "recent", clock)
        touch_activity(sup.root, clock.now - 10)
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [] and "scripts/serve.py" in sup.pending,
            "a change 10 s old holds the restart, and the change stays pending" + error,
        )

        sup, restarts = idle_supervisor(where / "old", clock)
        touch_activity(sup.root, clock.now - 301)
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [["scripts/serve.py"]],
            "a change 301 s old, past the five-minute window, restarts" + error,
        )

        sup, restarts = idle_supervisor(where / "cap", clock)
        sup.pending = {"scripts/serve.py"}
        fired_at = None
        error = ""
        for held in range(0, 7261, 60):
            clock.now = NOW + held
            touch_activity(sup.root, clock.now)  # the owner stays active the whole time
            error = run(sup._check_files)
            if restarts or error:
                fired_at = held
                break
        check(
            fired_at is not None and 7080 < fired_at <= 7260,
            "a restart held by activity every minute fires at the two-hour cap, "
            f"not before (fired at {fired_at} s)" + error,
        )

        sup, restarts = idle_supervisor(where / "missing", clock)
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [["scripts/serve.py"]],
            "no activity file at all: the restart goes ahead, so a first boot is never held"
            + error,
        )

        sup, restarts = idle_supervisor(where / "unreadable", clock)
        touch_activity(sup.root, clock.now - 10)
        sup.pending = {"scripts/serve.py"}
        state = sup.root / ".serve"
        state.chmod(0o000)  # the file is there, and its mtime cannot be read
        try:
            error = run(sup._check_files)
        finally:
            state.chmod(0o755)
        check(
            restarts == [["scripts/serve.py"]],
            "an activity file that cannot be read counts as idle, so the restart goes ahead"
            + error,
        )

        sup, restarts = idle_supervisor(where / "skip", clock)
        touch_activity(sup.root, clock.now - 10)
        skip = sup.root / ".serve" / "restart-now"
        skip.write_text("", "utf-8")
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [["scripts/serve.py"]],
            "the skip file fires a restart that a change 10 s old holds" + error,
        )
        check(not skip.exists(), "and the skip file is removed once it has fired")

        cases = (("held", 10, False), ("idle", 301, False), ("skip", 10, True))
        for label, age, skip_file in cases:
            sup = serve_module.Supervisor(root=where / f"app-{label}" / "root", watch=False)
            (sup.root / ".serve").mkdir(parents=True)
            sup.app_fingerprint = serve_module.app_fingerprint(sup.root)
            touch_activity(sup.root, clock.now - age)
            if skip_file:
                (sup.root / ".serve" / "restart-now").write_text("", "utf-8")
            sup.app_pending = True
            sup.app_quiet_since = clock.now - 10
            builds: list = []
            with swapped(
                serve_module,
                off_main=lambda root: None,
                app_stale=lambda root: True,
                build_app=lambda root, builds=builds: builds.append(str(root)) or True,
            ):
                error = run(sup._check_app)
            if label == "held":
                check(
                    builds == [] and sup.app_pending,
                    "a recent change holds the app build with the restart, and stays pending"
                    + error,
                )
            elif label == "idle":
                check(builds != [], "an app change 301 s old, past the window, builds" + error)
            else:
                check(
                    builds != [],
                    "the skip file fires a held app build as well as the restart (R-I4)" + error,
                )

        sup, restarts = idle_supervisor(where / "offmain", clock)
        del sup._restart_for  # the real method: this case is about what it does
        touch_activity(sup.root, clock.now - 301)
        sup.pending = {"scripts/serve.py"}
        spawned: list = []
        stood_down: list = []
        sup._sync_attempt = lambda branch: branch
        sup._stand_down = lambda branch: stood_down.append(branch)
        with swapped(
            serve_module,
            off_main=lambda root: "feature/x",
            spawn_capture=lambda root: spawned.append(str(root)) or None,
        ):
            error = run(sup._check_files)
        check(
            stood_down == ["feature/x"] and spawned == [],
            "an idle restart on a branch stands down before it spawns: the off-main guard "
            "still runs first" + error,
        )

        sup, restarts = idle_supervisor(where / "crash", clock)

        class Exited:
            pid = 4242
            returncode = 1

            def poll(self):
                return 1

        touch_activity(sup.root, clock.now - 10)  # a recent change, which must not hold a crash
        sup.capture = Exited()
        respawned: list = []
        sup._await_capture = lambda: None
        with swapped(serve_module, spawn_capture=lambda root: respawned.append(str(root)) or None):
            error = run(sup._reap)
        check(
            len(respawned) == 1,
            "a crashed capture server is respawned at once, whatever the activity file says"
            + error,
        )


def check_child_marks_activity() -> None:
    """The capture child writes `.serve/activity` when a request changes state (D176).

    An open tab polls reads all day. If a read marked activity, the restart would wait the full
    two hours every time, so the reads are asserted NOT to mark it.
    """
    print("\n  the capture child marks activity on a state change, and not on a read (D176)")
    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        port = PORTS[tree]
        serve(tree, "up")
        try:
            up = wait_until(lambda: get(port, "/status")[0] == 200)
            check(up, "the capture server comes up")
            before = activity_mtime(tree)
            get(port, "/status")
            post(port, "/pipeline/waiting", {})
            check(
                activity_mtime(tree) == before,
                "GET /status and POST /pipeline/waiting, the tab's polls, leave the activity "
                "file alone",
            )
            written = post(port, "/boxes", {"name": "Idle probe"})
            check(
                200 <= written < 300,
                f"POST /boxes, a state change, is accepted (answered {written})",
            )
            check(
                activity_mtime(tree) not in (None, before),
                "and that POST marks activity, so the supervisor holds the next restart",
            )
        finally:
            serve(tree, "down", "--confirm")


def check_cap_releases_build() -> None:
    print("\n  the two-hour cap fires the restart and the app build on one release (D176)")
    clock = FakeClock(NOW)
    builds: list = []
    with tempfile.TemporaryDirectory() as tmp, swapped(
        serve_module,
        time=clock,
        off_main=lambda root: None,
        app_stale=lambda root: True,
        build_app=lambda root: builds.append(str(root)) or True,
    ):
        sup, restarts = idle_supervisor(Path(tmp) / "cap-release", clock)
        sup.pending = {"scripts/serve.py"}
        sup.app_pending = True
        sup.app_quiet_since = clock.now - 10
        touch_activity(sup.root, clock.now)
        error = run(sup._check_files) + run(sup._check_app)
        check(
            restarts == [] and builds == [] and sup.app_pending,
            "a change holds the restart and the app build together at the start" + error,
        )

        clock.now = NOW + serve_module.HOLD_CAP_SECONDS
        touch_activity(sup.root, clock.now)  # still changing: only the cap can release it
        error = run(sup._check_files)
        check(restarts == [["scripts/serve.py"]], "the cap fires the restart" + error)
        error = run(sup._check_app)
        check(
            builds != [] and not sup.app_pending,
            "the app build goes on that same release, not a second two-hour hold" + error,
        )


def check_dispatch_marks_before_handler() -> None:
    """A state change marks activity before its handler runs, not only after it returns (D176).

    The body is withheld until the mark has landed. A mark that waits for the handler to finish
    cannot land in that window, because the handler is still reading the body.
    """
    print("\n  a state change marks activity before its handler runs, as well as after (D176)")
    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        port = PORTS[tree]
        serve(tree, "up")
        try:
            up = wait_until(lambda: get(port, "/status")[0] == 200)
            check(up, "the capture server comes up")
            if not up:
                # The probe needs a live server to write to. A dead one has failed the check
                # above, and an uncaught refusal here would end the run before its summary.
                return
            body = json.dumps({"name": "Mid-write probe"}).encode("utf-8")
            before = activity_mtime(tree)
            with socket.create_connection(("127.0.0.1", port), timeout=10) as wire:
                wire.sendall(
                    (f"POST /boxes HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                     "Content-Type: application/json\r\n"
                     f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode("ascii")
                )
                marked = wait_until(
                    lambda: activity_mtime(tree) not in (None, before), seconds=5,
                )
                check(
                    marked,
                    "a POST whose body has not arrived has already marked activity",
                )
                wire.sendall(body)
                reply = b""
                with contextlib.suppress(OSError):
                    for chunk in iter(lambda: wire.recv(4096), b""):
                        reply += chunk
            status = reply.split(b" ", 2)
            check(
                len(status) > 1 and status[1].startswith(b"2"),
                "and the POST completes once its body arrives",
            )
        finally:
            serve(tree, "down", "--confirm")


def check_stale_skip_file() -> None:
    print("\n  a skip file armed before this hold began does not release it (D176)")
    clock = FakeClock(NOW)
    with tempfile.TemporaryDirectory() as tmp, swapped(serve_module, time=clock):
        sup, restarts = idle_supervisor(Path(tmp) / "stale-skip", clock)
        skip = sup.root / ".serve" / "restart-now"
        skip.write_text("", "utf-8")
        os.utime(skip, (NOW - 200, NOW - 200))  # armed before the hold below began
        sup.held_since = NOW - 100
        touch_activity(sup.root, clock.now - 10)  # a change 10 s old: the hold must stand
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [] and "scripts/serve.py" in sup.pending,
            "a skip file older than the hold does not fire it, and the change stays pending"
            + error,
        )

        skip.write_text("", "utf-8")  # armed again, inside the hold: this one counts
        os.utime(skip, (NOW - 5, NOW - 5))
        error = run(sup._check_files)
        check(
            restarts == [["scripts/serve.py"]] and not skip.exists(),
            "a skip file armed during the hold fires it, and is removed once it has" + error,
        )


def check_restart_now_lever() -> None:
    """The lever the owner runs. Its target and its state folder are swapped for a sandbox, so
    the case cannot reach the owner's primary checkout whatever this file does."""
    print("\n  the restart-now lever writes its skip file only while a restart waits (D176)")
    with tempfile.TemporaryDirectory() as tmp:
        primary = Path(tmp) / "primary"
        state = primary / ".serve"
        skip = state / serve_module.SKIP_FILE

        def lever() -> None:
            # A restart waits only under a live supervisor (D176), so this case runs under one.
            with swapped_or_absent(
                serve_module,
                restart_target=lambda root=None: primary,
                state_dir=lambda root=None: state,
                supervisor_pid=lambda root=None: 4242,
            ), contextlib.redirect_stdout(io.StringIO()):
                serve_module.do_restart_now(argparse.Namespace())

        error = run(lever)
        check(
            not skip.exists(),
            "nothing waits: the lever writes no skip file, so no later hold is released by it"
            + error,
        )

        state.mkdir(parents=True, exist_ok=True)
        (state / serve_module.WAITING_FILE).write_text(f"{NOW}\n", "utf-8")
        skip.unlink(missing_ok=True)
        error = run(lever)
        check(skip.exists(), "a restart waits: the lever writes the skip file" + error)


def linked_supervisor(base: Path, clock: FakeClock):
    """As `idle_supervisor`, in a linked worktree: its `.git` is a file, as `git worktree add` writes it."""
    sup, restarts = idle_supervisor(base, clock)
    (sup.root / ".git").write_text(f"gitdir: {base / 'gitdir'}\n", "utf-8")
    return sup, restarts


def check_linked_worktree_never_holds() -> None:
    print("\n  a linked worktree never holds: its own activity does not hold its restart (D176)")
    clock = FakeClock(NOW)
    builds: list = []
    with tempfile.TemporaryDirectory() as tmp, swapped(
        serve_module,
        time=clock,
        off_main=lambda root: None,
        app_stale=lambda root: True,
        build_app=lambda root: builds.append(str(root)) or True,
    ):
        where = Path(tmp)
        held: list = []

        sup, _ = linked_supervisor(where / "held", clock)
        check(
            serve_module.ports.is_linked_worktree(sup.root),
            "the fixture is a linked worktree by `ports.is_linked_worktree`",
        )
        touch_activity(sup.root, clock.now - 10)
        error = run(lambda: held.append(sup._held()))
        check(
            held == [False],
            "a change 10 s old does not hold a linked worktree's restart" + error,
        )

        sup, restarts = linked_supervisor(where / "restart", clock)
        touch_activity(sup.root, clock.now - 10)
        sup.pending = {"scripts/serve.py"}
        error = run(sup._check_files)
        check(
            restarts == [["scripts/serve.py"]],
            "a linked worktree's change 10 s old restarts at once, not after the idle window"
            + error,
        )

        sup, _ = linked_supervisor(where / "build", clock)
        touch_activity(sup.root, clock.now - 10)
        sup.app_pending = True
        sup.app_quiet_since = clock.now - 10
        error = run(sup._check_app)
        check(
            builds != [] and not sup.app_pending,
            "a linked worktree's app change 10 s old builds at once, not after the idle window"
            + error,
        )

        sup, _ = idle_supervisor(where / "primary", clock)
        touch_activity(sup.root, clock.now - 10)
        held.clear()
        error = run(lambda: held.append(sup._held()))
        check(
            held == [True],
            "control: the same 10 s change in a tree with no `.git` file still holds" + error,
        )


def check_restart_now_needs_live_supervisor() -> None:
    print("\n  restart-now arms nothing with no live supervisor, stale waiting file or not (D176)")
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp) / "tree"
        state = tree / ".serve"
        state.mkdir(parents=True)
        (state / serve_module.WAITING_FILE).write_text(f"{NOW - 3600}\n", "utf-8")
        skip = state / serve_module.SKIP_FILE

        answer: list = []
        error = run(lambda: answer.append(serve_module.restart_now(tree)))
        check(
            answer == [False] and not skip.exists(),
            "no supervisor is alive: restart_now answers False and writes no skip file" + error,
        )

        out = io.StringIO()

        def lever() -> None:
            with swapped(serve_module, restart_target=lambda root=None: tree), \
                    contextlib.redirect_stdout(out):
                serve_module.do_restart_now(argparse.Namespace())

        error = run(lever)
        check(
            "nothing is waiting" in out.getvalue() and not skip.exists(),
            "the lever reports nothing waiting, and writes no skip file" + error,
        )


def check_restart_target_from_linked_worktree() -> None:
    print("\n  restart_target from a linked worktree names the primary checkout (D176)")
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env["BANCHI_MAIN"] = "off"

    def git(where: Path, *argv: str) -> None:
        subprocess.run(  # noqa: S603
            ["git", "-c", "user.email=selftest@example.com", "-c", "user.name=selftest",
             "-c", "commit.gpgsign=false", *argv],
            cwd=str(where), env=env, capture_output=True, text=True, check=False,
        )

    with tempfile.TemporaryDirectory() as tmp:
        primary = Path(tmp) / "primary"
        linked = Path(tmp) / "linked"
        primary.mkdir()
        git(primary, "init", "-q", "-b", "main")
        git(primary, "commit", "-q", "--no-verify", "--allow-empty", "-m", "main")
        git(primary, "worktree", "add", "-q", "-b", "linked-branch", str(linked))

        answer: list = []
        error = run(lambda: answer.append(serve_module.restart_target(linked)))
        check(
            bool(answer) and Path(answer[0]).resolve() == primary.resolve(),
            "from a linked worktree the target is the primary checkout, whose supervisor "
            "serves :8000, not the linked tree's own `.serve/`" + error,
        )


# The types a browser takes for each file the built page names, by extension. A module script
# served with the wrong type is refused, so the type is part of what this arm claims, not only
# the bytes. The fonts are named by the page as preloads, and `font/woff2` is their type.
BROWSER_TYPES = {
    ".js": ("text/javascript", "application/javascript"),
    ".css": ("text/css",),
    ".woff2": ("font/woff2",),
}

# The dev page's entry. `app/index.html` names it; the built page must not.
DEV_ENTRY = b'src="/src/'

REAL_BUILD_ENV = "BANCHI_SERVE_REAL_BUILD"


class _AssetNames(HTMLParser):
    """The `/assets/` files a page names in a script `src` or a link `href`, in order, once each."""

    def __init__(self) -> None:
        super().__init__()
        self.names: list = []

    def handle_starttag(self, tag, attrs) -> None:
        if tag not in ("script", "link"):
            return
        named = dict(attrs).get("src" if tag == "script" else "href") or ""
        if named.startswith("/assets/") and named not in self.names:
            self.names.append(named)


def asset_urls(page: bytes) -> list:
    parser = _AssetNames()
    parser.feed(page.decode("utf-8", "replace"))
    return parser.names


def product_pids(tree: Path) -> list:
    """The `ps` line of every process whose command names this tree. `ps -axo` reads on Linux and macOS."""
    listing = subprocess.run(  # noqa: S603, S607
        ["ps", "-axo", "pid=,command="], capture_output=True, text=True, check=False,
    ).stdout
    names = {str(tree), str(tree.resolve())}
    return [line for line in listing.splitlines() if any(name in line for name in names)]


def run_folder_home():
    """The run-folder standard's one home, `harness/tests/home.py`.

    Imported on first use, because that import loads the store, and a run that never reaches
    this arm has no need of it.
    """
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from harness.tests.home import run_folder
    return run_folder


# ------------------------------------------------- the server keeps itself up
# Restarts, crashes, a branch switch and an install, each against the person's need: the app is up
# on main's code, or the log says why not. The supervisor cases run in process over fakes: no
# server is spawned, and the clock is the test's own.


class TickingClock(FakeClock):
    """A `FakeClock` whose `sleep` moves time, so a wait loop with a deadline ends."""

    def sleep(self, seconds: float) -> None:
        self.now += max(seconds, 0.01)


class FakeChild:
    def __init__(self, pid: int) -> None:
        self.pid = pid
        self.returncode: Optional[int] = None

    def poll(self):
        return self.returncode


class Rig:
    """What the supervisor's surroundings answer, and what it asked of them."""

    def __init__(self) -> None:
        self.spawned: list = []
        self.built: list = []
        self.synced: list = []
        self.events: list = []
        self.branch: Optional[str] = None  # what `off_main` answers
        self.sync_moves = False  # a sync that succeeds puts the tree on main
        self.ready = True  # whether a live child's port answers in time
        self.die_at_once = False
        self.holder = None  # the `port_holder` answer
        self.out = io.StringIO()

    def spawn(self, _root=None):
        child = FakeChild(40000 + len(self.spawned))
        if self.die_at_once:
            child.returncode = 1
        self.spawned.append(child)
        self.events.append("spawn")
        return child

    def wait(self, _port, _timeout, child=None):
        if child is not None and child.poll() is not None:
            return -1.0
        return 1.0 if self.ready else -1.0

    def sync(self, *_args, **_kwargs):
        self.synced.append(self.branch)
        self.events.append("sync")
        if self.sync_moves:
            self.branch = None
        return SimpleNamespace(
            moved=self.sync_moves, lines=[],
            action="synced" if self.sync_moves else "refused",
            reason="synced" if self.sync_moves else "dirty",
        )

    def build(self, *_args):
        self.built.append(1)
        self.events.append("build")
        return True


def fake_sync(sync) -> SimpleNamespace:
    """A stand-in for the `primary_sync` module serve.py reads: the sync, and the hatch's name
    that a stand-down prints."""
    return SimpleNamespace(sync=sync, SYNC_ENV="BANCHI_SYNC")


@contextlib.contextmanager
def rigged(clock, *, real_wait: bool = False):
    rig = Rig()
    swaps = dict(
        time=clock,
        spawn_capture=rig.spawn,
        off_main=lambda *_a: rig.branch,
        primary_sync=fake_sync(rig.sync),
        port_holder=lambda _port: rig.holder,
        port_listeners=lambda _port: (
            None if rig.holder is None else [(rig.holder[0], "IPv4", "Python")]),
        stop_child=lambda *_a: True,
        app_built=lambda *_a: True,
        app_stale=lambda *_a: True,
        build_app=rig.build,
    )
    if real_wait:
        swaps["port_answering"] = lambda *_a, **_k: True
    else:
        swaps["wait_for_port"] = rig.wait
    with swapped(serve_module, **swaps), swapped(
        serve_module.ports, capture_port=lambda *_a: 8999
    ), contextlib.redirect_stdout(rig.out):
        yield rig


def rig_root(base: Path) -> Path:
    root = base / "root"
    for name, text in (("server/x.py", "A = 1\n"), ("app/src/App.tsx", "export {}\n")):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text, "utf-8")
    (root / ".serve").mkdir()
    return root


def die_and_reap(sup, clock) -> None:
    if sup.capture is not None:
        sup.capture.returncode = 1
    clock.now += 0.5
    sup._reap()


def check_slow_start_is_still_watched() -> None:
    print("\n  one slow start does not end the watch")
    with tempfile.TemporaryDirectory() as tmp:
        clock = TickingClock(NOW)
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "slow"), watch=False)
            rig.ready = False  # past READY_SECONDS, and nothing else holds the port
            sup.start()
            rig.ready = True
            clock.now += 600
            die_and_reap(sup, clock)
            slow = len(rig.spawned)
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "held"), watch=False)
            rig.ready = False
            rig.holder = (999, "python server/capture_server.py")
            sup.start()
            before = len(rig.spawned)
            die_and_reap(sup, clock)
            held = len(rig.spawned) - before
    check(slow == 2, "a server that was slow to start, and crashed later, is started again "
          f"(starts: {slow})")
    check(held == 0, "control: a port another process holds is not retried")


def check_five_failed_starts_end_the_retries() -> None:
    print("\n  five failed starts in a row end the retries and say so")
    with tempfile.TemporaryDirectory() as tmp:
        clock = TickingClock(NOW)
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "loop"), watch=False)
            sup.start()
            clock.now += 600  # one good, long run
            rig.die_at_once = True
            for _ in range(20):
                die_and_reap(sup, clock)
            again = len(rig.spawned) - 1
            said = rig.out.getvalue()
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "once"), watch=False)
            sup.start()
            clock.now += 600
            die_and_reap(sup, clock)
            once, once_said = len(rig.spawned), rig.out.getvalue()
    check(again <= 5, "a server that dies on every start after one good run is not restarted "
          f"for ever (restarts: {again} of 20 deaths)")
    check("not retrying" in said, "and the log says that the retries have stopped")
    check(once == 2 and "not retrying" not in once_said,
          "control: one crash after a long run is restarted, with no give-up line")


def check_ready_means_our_own_child() -> None:
    print("\n  ready means that the new server's own process holds the port")
    said = {}
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("foreign", "own", "unknown"):
            clock = TickingClock(NOW)
            with rigged(clock, real_wait=True) as rig:
                sup = serve_module.Supervisor(root=rig_root(Path(tmp) / name), watch=False)
                if name == "foreign":
                    rig.holder = (999, "python server/capture_server.py")
                elif name == "own":
                    # Nothing holds the port until the child is spawned.
                    def spawn(root=None, rig=rig):
                        child = rig.spawn(root)
                        rig.holder = (child.pid, "python server/capture_server.py")
                        return child

                    serve_module.spawn_capture = spawn
                sup.start()
                said[name] = rig.out.getvalue()
    check("capture server ready" not in said["foreign"],
          "another process on the port is never reported as this server being ready")
    check("capture server ready" in said["own"], "control: its own child on the port is ready")
    check("capture server ready" in said["unknown"],
          "control: with no way to read the holder, an answering port still counts")


def check_crash_off_main_is_an_adoption() -> None:
    print("\n  a crash while the checkout is off main does not start branch code")
    with tempfile.TemporaryDirectory() as tmp:
        clock = TickingClock(NOW)
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "refused"), watch=False)
            sup.start()
            # The tree moved and was refused before the crash.
            rig.branch = "claude/wip"
            sup.stood_down = sup.sync_tried = "claude/wip"
            clock.now += 600
            mark = len(rig.out.getvalue())
            die_and_reap(sup, clock)
            refused_starts = len(rig.spawned) - 1
            refused_said = rig.out.getvalue()[mark:]
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "syncs"), watch=False)
            sup.start()
            rig.branch = "claude/clean"
            rig.sync_moves = True
            clock.now += 600
            rig.events.clear()
            die_and_reap(sup, clock)
            order = [e for e in rig.events if e != "build"]
    check(refused_starts == 0, "no server is started on the branch's code")
    check("claude/wip" in refused_said,
          "and the log says, at the crash, which branch is why nothing was started")
    check(order[:2] == ["sync", "spawn"],
          f"a tree that can be synced is synced first and then started (saw {order})")


def loop_tick(sup, clock, seconds: float) -> None:
    """One pass of `Supervisor.run`'s loop, `seconds` later."""
    clock.now += seconds
    sup._reap()
    if sup.stood_down is not None:
        sup._recover()
    sup._check_files()
    sup._check_app()
    if not (sup.pending or sup.app_pending):
        sup._end_hold()


def check_return_to_main_adopts_what_was_owed() -> None:
    print("\n  back on main after a stand-down, the owed restart and build happen")
    seen = {}
    with tempfile.TemporaryDirectory() as tmp:
        for name, busy in (("idle", False), ("busy", True)):
            clock = TickingClock(NOW)
            with rigged(clock) as rig:
                root = rig_root(Path(tmp) / name)
                sup = serve_module.Supervisor(root=root, watch=True)
                sup.start()
                rig.branch = "claude/fix"
                (root / "server" / "x.py").write_text("A = 22\n", "utf-8")
                (root / "app" / "src" / "App.tsx").write_text("export {} // 22\n", "utf-8")
                for _ in range(4):
                    loop_tick(sup, clock, 5)
                starts, builds = len(rig.spawned), len(rig.built)
                rig.branch = None  # main, with files identical to the branch
                if busy:
                    touch_activity(root, clock.now + 15)
                for _ in range(3):
                    loop_tick(sup, clock, 5)
                after = (len(rig.spawned) - starts, len(rig.built) - builds)
                clock.now += 400
                for _ in range(3):
                    loop_tick(sup, clock, 5)
                seen[name] = (after, (len(rig.spawned) - starts, len(rig.built) - builds))
    check(seen["idle"][1][0] == 1,
          f"the server is restarted onto main's code, with no file change ({seen['idle'][1]})")
    check(seen["idle"][1][1] >= 1, "and the screens are built again")
    check(seen["busy"][0] == (0, 0),
          "control: while the owner is working, the restart and the build still wait")
    check(seen["busy"][1][0] == 1 and seen["busy"][1][1] >= 1,
          "and both happen once the owner is idle")


def check_refused_sync_is_tried_again() -> None:
    print("\n  a refused sync is tried again on a timer, only while no server runs")
    with tempfile.TemporaryDirectory() as tmp:
        clock = TickingClock(NOW)
        with rigged(clock) as rig:
            rig.branch = "claude/wip"
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "down"), watch=True)
            sup.start()
            for _ in range(5):
                loop_tick(sup, clock, 1)
            soon = len(rig.synced)
            rig.sync_moves = True  # the edit is committed: the next sync works
            for _ in range(6):
                loop_tick(sup, clock, 3600)
            later, started = len(rig.synced), len(rig.spawned)
        with rigged(clock) as rig:
            sup = serve_module.Supervisor(root=rig_root(Path(tmp) / "up"), watch=True)
            sup.start()
            rig.branch = "claude/wip"
            (sup.root / "server" / "x.py").write_text("A = 22\n", "utf-8")
            for _ in range(3):
                loop_tick(sup, clock, 5)
            first = len(rig.synced)
            for _ in range(6):
                loop_tick(sup, clock, 3600)
            with_server = len(rig.synced) - first
    check(soon == 1, f"a sync is not retried every second (attempts in 5 s: {soon})")
    check(later >= 2 and started == 1,
          "with no server running it is tried again, and the app comes up "
          f"(attempts: {later}, starts: {started})")
    check(with_server == 0, "control: with a server running, the tree is never switched on a timer")


def check_failed_fast_forward_names_the_real_branch() -> None:
    print("\n  a sync that switched and then failed is read from the tree, not from its verdict")
    clock = TickingClock(NOW)
    with tempfile.TemporaryDirectory() as tmp, rigged(clock) as rig:
        def switch_then_fail(*_a, **_k):
            rig.branch = None
            return SimpleNamespace(moved=False, lines=[], action="refused", reason="ff-failed")

        serve_module.primary_sync = fake_sync(switch_then_fail)
        rig.branch = "claude/park"
        root = rig_root(Path(tmp))
        sup = serve_module.Supervisor(root=root, watch=False)
        still = sup._sync_attempt("claude/park")
        rig.branch = "claude/park"
        rig.holder = (999, "python server/capture_server.py")
        mark = len(rig.out.getvalue())
        # `do_up` clears an orphan of `REPO_ROOT`: on the real checkout that is the live server.
        with swapped(serve_module, supervisor_pid=lambda *_a: None,
                     _sweep_orphans=lambda *_a: None, REPO_ROOT=root):
            serve_module.do_up(argparse.Namespace(restart=False, no_watch=True))
        up_said = rig.out.getvalue()[mark:]
    check(still is None, f"the supervisor reads that the tree is on main (answered {still!r})")
    check("NOT SERVING" not in up_said and "claude/park" not in up_said,
          "and `make up` does not say that the tree is still on the branch it left")


def check_status_never_says_rebuilding_off_main() -> None:
    print("\n  `make status` off main does not say that the app is rebuilding")
    import status as status_module

    data = {"app_built": True, "app_stale": True, "supervisor": 4242, "app_build_at": NOW,
            "app_build_verdict": "pass", "off_main": "claude/fix"}
    off = " ".join(status_module.app_build_lines(data))
    on = " ".join(status_module.app_build_lines(dict(data, off_main=None)))
    check("rebuilding" not in off, f"off main nothing rebuilds, and it is not claimed ({off!r})")
    check("rebuilding" in on, "control: on main, a stale bundle with a supervisor is rebuilding")


def check_failed_npm_install_stays_owed() -> None:
    print("\n  a failed or cut-off npm ci is run again until it succeeds")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "root"
        modules = root / "app" / "node_modules"
        modules.mkdir(parents=True)
        (root / ".serve").mkdir()
        (root / "app" / "src").mkdir()
        (root / "app" / "package-lock.json").write_text('{"lockfileVersion": 3}\n', "utf-8")
        (modules / ".banchi-lock").write_text("the digest of an older lockfile\n", "utf-8")
        installs: list = []
        codes = [1, 124, 0]

        def step(argv, _root, _label):
            if argv[0] == "npm":
                installs.append(1)
                shutil.rmtree(modules)  # `npm ci` removes it first
                modules.mkdir()
                return (codes.pop(0) if codes else 0, "network unreachable")
            nxt = root / "app" / "dist.next"
            nxt.mkdir(parents=True, exist_ok=True)
            (nxt / "index.html").write_text("<!doctype html>\n", "utf-8")
            return (0, "")

        counts = []
        with swapped(serve_module, _run_build_step=step), contextlib.redirect_stdout(
            io.StringIO()
        ):
            for _ in range(4):
                serve_module.build_app(root)
                counts.append(len(installs))
    check(counts[:2] == [1, 2], f"a failed install is run again on the next build ({counts})")
    check(counts[2] == 3, f"and so is one that was cut off ({counts})")
    check(counts[3] == counts[2], f"control: after a success it is not run again ({counts})")


VENV_PYTHON_STUB = """#!/bin/sh
# The tree's own interpreter: it records each call, and never runs a real install.
echo "python $*" >> "{log}"
if [ "$1" = "-m" ] && [ "$2" = "pip" ]; then
  exit "$(cat "{fail}" 2>/dev/null || echo 0)"
fi
exec "{python}" "$@"
"""


def venv_tree(where: Path, *, stale: bool):
    """A `build_tree` with its own `.venv`, a requirements file and the install stamp."""
    tree = build_tree(where)
    log, fail = where / "calls.log", where / "pip-exit"
    bin_dir = tree / ".venv" / "bin"
    bin_dir.mkdir(parents=True)
    (bin_dir / "python").write_text(
        VENV_PYTHON_STUB.format(log=log, fail=fail, python=sys.executable), "utf-8")
    (bin_dir / "pip").write_text(
        f'#!/bin/sh\necho "pip $*" >> "{log}"\nexit "$(cat "{fail}" 2>/dev/null || echo 0)"\n',
        "utf-8")
    for name in ("python", "pip"):
        (bin_dir / name).chmod(0o755)
    requirements = tree / "requirements.txt"
    requirements.write_text("pypdf==7.2.0\n", "utf-8")
    stamp = tree / ".venv" / ".deps-stamp"
    stamp.write_text("", "utf-8")
    now = time.time()
    os.utime(requirements, (now - 100, now - 100))
    os.utime(stamp, (now - 200,) * 2 if stale else (now - 50,) * 2)
    log.write_text("", "utf-8")
    return tree, log, fail


def installs_in(lines: list) -> list:
    return [i for i, line in enumerate(lines)
            if "requirements.txt" in line and ("pip " in line or line.startswith("pip"))]


def starts_in(lines: list) -> list:
    return [i for i, line in enumerate(lines) if "capture_server.py" in line]


def check_python_packages_are_installed_before_a_start() -> None:
    print("\n  a moved requirements.txt is installed before the server starts")
    for name, stale, exit_code in (("stale", True, 0), ("fresh", False, 0), ("fails", True, 1)):
        with tempfile.TemporaryDirectory() as tmp:
            tree, log, fail = venv_tree(Path(tmp), stale=stale)
            fail.write_text(str(exit_code), "utf-8")
            port = PORTS[tree]
            serve(tree, "up")
            try:
                up = wait_until(lambda p=port: get(p, "/status")[0] == 200, seconds=60)
                lines = log.read_text("utf-8").splitlines()
            finally:
                serve(tree, "down", "--confirm")
                wait_until(lambda p=port: get(p, "/status")[0] == 0, seconds=60)
            done, starts = installs_in(lines), starts_in(lines)
            current = ((tree / ".venv" / ".deps-stamp").stat().st_mtime
                       >= (tree / "requirements.txt").stat().st_mtime)
            if name == "stale":
                check(bool(done) and bool(starts) and done[0] < starts[0],
                      "a stale install stamp: the packages are installed, then the server starts")
                check(current, "and the stamp then says the packages are current")
            elif name == "fresh":
                check(up and not done, "control: a current stamp installs nothing")
            else:
                check(bool(done), "a failing install is tried")
                check(up, "and the server still comes up")
                check(not current, "with the install still owed, not marked done")

    print("\n  and a live server installs a moved requirements.txt before it restarts")
    with tempfile.TemporaryDirectory() as tmp:
        tree, log, _fail = venv_tree(Path(tmp), stale=False)
        port = PORTS[tree]
        serve(tree, "up")
        try:
            wait_until(lambda: get(port, "/status")[0] == 200, seconds=60)
            mark = len(log.read_text("utf-8").splitlines())
            (tree / "requirements.txt").write_text("pypdf==7.3.0\n", "utf-8")

            def restarted_after_install():
                later = log.read_text("utf-8").splitlines()[mark:]
                done, starts = installs_in(later), starts_in(later)
                return bool(done) and any(s > done[0] for s in starts)

            check(wait_until(restarted_after_install, seconds=30),
                  "the new packages are installed and the server is started again after")
        finally:
            serve(tree, "down", "--confirm")
            wait_until(lambda: get(port, "/status")[0] == 0, seconds=60)


def start_orphan(tree: Path) -> subprocess.Popen:
    """A capture server with no supervisor, recorded in the tree's own `.serve/`."""
    argv = [sys.executable, str(tree / "server" / "capture_server.py")]
    (tree / ".serve").mkdir(exist_ok=True)
    orphan = subprocess.Popen(  # noqa: S603
        argv, cwd=str(tree), env=serve_env(tree), stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    threading.Thread(target=orphan.wait, daemon=True).start()  # reap it as soon as it exits
    serve_module.write_pidfile(serve_module.CAPTURE, orphan.pid, argv, tree)
    return orphan


def check_own_orphan_is_cleared() -> None:
    print("\n  an orphaned server of this tree is cleared before the port is judged")
    for verb in ("up", "run"):
        with tempfile.TemporaryDirectory() as tmp:
            tree = build_tree(Path(tmp).resolve())
            port = PORTS[tree]
            orphan = start_orphan(tree)
            supervisor = None
            try:
                wait_until(lambda p=port: get(p, "/status")[0] == 200, seconds=60)
                if verb == "up":
                    done = serve(tree, "up")
                    check(done.returncode == 0,
                          "`make up` starts, and does not refuse its own orphan "
                          f"(exit {done.returncode})")
                else:
                    with open(tree / ".serve" / "supervisor.log", "a", buffering=1,
                              encoding="utf-8") as handle:
                        supervisor = subprocess.Popen(  # noqa: S603
                            [sys.executable, str(tree / "scripts" / "serve.py"), "run"],
                            cwd=str(tree), env=serve_env(tree), stdin=subprocess.DEVNULL,
                            stdout=handle, stderr=subprocess.STDOUT, start_new_session=True)
                gone = wait_until(lambda o=orphan: o.poll() is not None, seconds=60)
                check(gone, f"`{verb}`: the orphan is stopped")
                check(wait_until(lambda p=port: get(p, "/status")[0] == 200, seconds=60),
                      f"`{verb}`: and a server answers on the port")
            finally:
                serve(tree, "down", "--confirm")
                if supervisor is not None and supervisor.poll() is None:
                    supervisor.kill()
                if orphan.poll() is None:
                    orphan.kill()

    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp).resolve())
        with socket.socket() as stranger:
            stranger.bind(("127.0.0.1", PORTS[tree]))
            stranger.listen(8)
            done = serve(tree, "up")
            check(done.returncode == 1,
                  "control: a port held by a process that is not this tree's is still refused")


def check_keeps_itself_up() -> None:
    for case in (
        check_slow_start_is_still_watched,
        check_five_failed_starts_end_the_retries,
        check_ready_means_our_own_child,
        check_crash_off_main_is_an_adoption,
        check_return_to_main_adopts_what_was_owed,
        check_refused_sync_is_tried_again,
        check_failed_fast_forward_names_the_real_branch,
        check_status_never_says_rebuilding_off_main,
        check_failed_npm_install_stays_owed,
        check_python_packages_are_installed_before_a_start,
        check_own_orphan_is_cleared,
    ):
        error = run(case)
        if error:
            check(False, f"{case.__name__} did not finish{error}")


def check_a_failed_page_name_leaves_the_page_whole() -> None:
    """`name_page` rewrites the built page that the next request is served. A write that fails part way, as on a full
    disk, must not leave half of it: the old name stays."""
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "index.html"
        built = b"<!doctype html><html><head></head><body>" + b"<p>Banchi</p>" * 200 + b"</body></html>"
        page.write_bytes(built)
        serve_module.name_page(page, 7)
        check(b'content="7"' in page.read_bytes(), "a write that succeeds names the build in the page")

        page.write_bytes(built)
        real_write = Path.write_bytes

        def cut(path: Path, data: bytes) -> None:
            real_write(path, data[: len(data) // 2])
            raise OSError(28, "No space left on device")

        with swapped(Path, write_bytes=cut), contextlib.suppress(OSError):
            serve_module.name_page(page, 8)
        left = page.read_bytes()
        check(
            left == built,
            f"a write of the build's name that fails part way leaves the built page whole: "
            f"{len(left)} of {len(built)} bytes are left",
        )


def unanswered(port: int, when: str) -> list:
    """Ask for the page and its script, as a tab does. A line for each that did not get the app."""
    lines = []
    for path in ("/", "/assets/main-aaaa.js"):
        code, why, _ = fetch(port, path)
        if code != 200:
            lines.append(f"{when}: GET {path} {said(code, why)}")
    return lines


def write_bundle(folder: Path, generation: str) -> None:
    """The files of one build, marked with its generation."""
    (folder / "assets").mkdir(parents=True, exist_ok=True)
    (folder / "index.html").write_text(
        f"<!doctype html><title>Banchi</title><!--{generation}-->", "utf-8"
    )
    (folder / "assets" / "main-aaaa.js").write_text(f"export const build = {generation}\n", "utf-8")


def asset(folder: Path) -> str:
    """The script of the build in `folder`, or nothing where there is none."""
    try:
        return (folder / "assets" / "main-aaaa.js").read_text("utf-8")
    except OSError:
        return ""


def build_here(tree: Path, generation: str, *, fails: bool = False, meanwhile=None) -> None:
    """Run `build_app` on `tree` in this process, so a case can reach into its swap.

    Each build step is a stand-in that writes to the `--outDir` it is given. `fails` makes every
    step fail, `npm ci` too. `meanwhile` runs while the step runs.
    """

    def step(argv, root, _label, cwd=None):
        if meanwhile:
            meanwhile()
        if fails:
            return (1, "error TS1005: ';' expected.")
        write_bundle(root / "app" / argv[argv.index("--outDir") + 1], generation)
        return (0, "")

    with swapped(serve_module, _run_build_step=step), contextlib.redirect_stdout(io.StringIO()):
        serve_module.build_app(tree)


def check_a_swap_leaves_no_moment_without_the_app() -> None:
    """The requests are made after each call that moves or removes a folder of `app/`, not raced for."""
    print("\n  a request made while a new build is swapped in is answered with the app")
    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        port, app = PORTS[tree], tree / "app"
        build_here(tree, "1")
        serve(tree, "up", "--no-watch")
        try:
            check(wait_until(lambda: get(port, "/status")[0] == 200),
                  "the capture server comes up on the first build")
            during_build: list = []
            during_swap: list = []

            def watching(real):
                def call(*args, **kwargs):
                    result = real(*args, **kwargs)
                    paths = [Path(a) for a in args[:2] if isinstance(a, (str, os.PathLike))]
                    if any(path.parent == app for path in paths):
                        step = f"after {real.__name__} of {' -> '.join(p.name for p in paths)}"
                        during_swap.extend(unanswered(port, step))
                    return result

                return call

            with swapped(os, replace=watching(os.replace), rename=watching(os.rename)), swapped(
                shutil, rmtree=watching(shutil.rmtree)
            ):
                build_here(
                    tree, "2",
                    meanwhile=lambda: during_build.append(unanswered(port, "during the build")),
                )
            check(during_build == [[]],
                  f"control: a request made while the build runs gets the app ({during_build})")
            check(not during_swap,
                  f"a request made in the middle of the swap gets the app ({during_swap})")
            check(b"build = 2" in get(port, "/assets/main-aaaa.js")[1],
                  "control: the new build is what is served after it")
        finally:
            serve(tree, "down", "--confirm")


def check_a_failed_swap_keeps_the_last_bundle() -> None:
    print("\n  a swap that fails leaves the last bundle served")
    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        port, app = PORTS[tree], tree / "app"
        build_here(tree, "1")
        serve(tree, "up", "--no-watch")
        try:
            check(wait_until(lambda: get(port, "/status")[0] == 200),
                  "the capture server comes up on the first build")
            refused: list = []

            def refusing(real, when):
                def call(src, dst, *args, **kwargs):
                    if when(Path(src), Path(dst)):
                        refused.append(Path(dst).name)
                        raise OSError(5, "Input/output error")
                    return real(src, dst, *args, **kwargs)

                return call

            def refused_when(when):
                return swapped(os, replace=refusing(os.replace, when), rename=refusing(os.rename, when))

            with refused_when(lambda src, _dst: src == app / "dist.next"):
                build_here(tree, "2")
            gone = unanswered(port, "after the failed swap")
            check(not gone, f"the app is still served after the swap failed ({gone})")
            # A swap that never renames `dist.next` cannot be refused here, and then it lands.
            want = "build = 1" if refused else "build = 2"
            served = get(port, "/assets/main-aaaa.js")[1].decode("utf-8", "replace")
            check(want in served, f"and it serves the bundle that worked, `{want}` ({served!r})")

            # Nothing can be moved to `app/dist` at all, so the last bundle cannot be put back now.
            build_here(tree, "1")
            refused.clear()
            with refused_when(lambda _src, dst: dst == app / "dist"):
                build_here(tree, "3")
            # A swap that moves nothing onto `app/dist` lands here too, and may drop the old one.
            want = "build = 1" if refused else "build = 3"
            kept = [found for found in app.glob("**/assets/main-aaaa.js")
                    if want in found.read_text("utf-8")]
            check(bool(kept),
                  "when nothing can be moved to app/dist, the last bundle is not removed: "
                  f"`{want}` is still under app/")
        finally:
            serve(tree, "down", "--confirm")


def check_only_the_previous_bundle_is_left() -> None:
    """A supervisor killed in the middle of a swap leaves `app/dist.prev` and no `app/dist`."""
    print("\n  a tree left with only app/dist.prev serves it again")
    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        port = PORTS[tree]
        write_bundle(tree / "app" / "dist.prev", "1")
        serve(tree, "up", env={"SELFTEST_BUILD": "fail"})
        try:
            check(wait_until(lambda: get(port, "/status")[0] == 200), "the capture server comes up")
            check(wait_until(lambda: report(tree).get("app_build_verdict") == "fail"),
                  "and the build at that start failed")
            gone = unanswered(port, "after a start whose build failed")
            check(not gone, f"the bundle that was left is served ({gone})")
            served = get(port, "/assets/main-aaaa.js")[1].decode("utf-8", "replace")
            check("build = 1" in served, f"and it is that bundle ({served!r})")
        finally:
            serve(tree, "down", "--confirm")

    with tempfile.TemporaryDirectory() as tmp:
        tree = build_tree(Path(tmp))
        app = tree / "app"
        write_bundle(app / "dist.prev", "1")
        (app / "node_modules").rmdir()
        build_here(tree, "2", fails=True)
        check("build = 1" in asset(app / "dist"),
              "it is back as app/dist when `npm ci` fails too, and no build is even tried")


def check_real_build() -> None:
    """The real `vite build`, served by the real `serve.py up` (one-process.md section 1.1). Gated.

    A COLD TREE WITH THE REAL APP AND NO STUB ON ITS PATH. The claims are the product's: the port
    opens only after the build has landed; `/` is the built `index.html`, not the dev page; every
    `/assets/` file the page names answers 200 with a type a browser runs; a path that is no route
    is refused rather than answered with the app (D138, `capture_server.app_claims`); and `down`
    leaves no process that names the tree.

    THE FLAG IS NOT A SKIP ON A FAILURE. With it set, a missing node or a missing
    `app/node_modules` is a failed check, because the flag is the request for the real build.
    """
    if os.environ.get(REAL_BUILD_ENV) != "1":
        print(f"serve-real-build: SKIPPED set {REAL_BUILD_ENV}=1 to build the app for real "
              "(needs node and app/node_modules)")
        return
    print("\n  the real vite build, served by the real `serve.py up`")
    node_found = shutil.which("node") is not None
    check(node_found, "node is on PATH, which the real build needs")
    modules_found = (ROOT / "app" / "node_modules").is_dir()
    check(modules_found,
          "app/node_modules is installed, which the real build needs (make worktree-setup)")
    if not (node_found and modules_found):
        return

    run_folder = run_folder_home()
    with run_folder() as run:
        tree = build_tree(run, real_app=True)
        port = PORTS[tree]
        built = tree / "app" / "dist" / "index.html"
        try:
            check(not (tree / "app" / "dist").exists(),
                  "the tree starts with no app/dist, so nothing from before this run can answer")
            up_run = serve(tree, "up", timeout=300)
            check(up_run.returncode == 0, "`serve.py up` exits 0")

            built_at_first_answer: list = []

            def first_answer() -> bool:
                if get(port, "/status")[0] != 200:
                    return False
                built_at_first_answer.append(built.is_file())
                return True

            check(wait_until(first_answer, seconds=180), "`GET /status` answers 200")
            check(built_at_first_answer == [True],
                  "and the build had landed when it first answered, because the port opens "
                  "only after the build")

            page = built.read_bytes() if built.is_file() else b""
            check(DEV_ENTRY in (ROOT / "app" / "index.html").read_bytes(),
                  "app/index.html names the dev entry, so the dev-page check below can find it")
            code, body = get(port, "/")
            check(code == 200, f"`GET /` answers 200 (it answered {code})")
            check(body == page, "`GET /` returns app/dist/index.html byte for byte")
            check(DEV_ENTRY not in body, "and it is not the dev page: it names no `src=\"/src/` entry")
            served = build_name(port)
            check(bool(served) and f'<meta name="banchi-build" content="{served}"'.encode() in page,
                  "the built page carries the name the server serves it under, so a tab on it "
                  f"can tell a later build from its own (the server said {served!r})")

            assets = asset_urls(page)
            check(any(url.endswith(".js") for url in assets)
                  and any(url.endswith(".css") for url in assets),
                  f"the built page names a JS and a CSS file under /assets/ ({len(assets)} named)")
            check(all(url.endswith(tuple(BROWSER_TYPES)) for url in assets),
                  "and every /assets/ file it names is a type this arm knows")
            for url in assets:
                ext = "." + url.rsplit(".", 1)[-1]
                code, ctype, _ = fetch(port, url)
                check(code == 200, f"`GET {url}` answers 200 (it answered {code})")
                check(ctype.startswith(BROWSER_TYPES.get(ext, ())),
                      f"`GET {url}` is served as the type a browser takes for it (it sent {ctype!r})")

            code, body = get(port, "/no-such-screen")
            check(code == 404 and b"no_such_route" in body,
                  f"a path that is no route is refused as 404 `no_such_route`, not answered "
                  f"with the app (it answered {code})")

            running = product_pids(tree)
            check(len(running) >= 2,
                  f"before `down`, the supervisor and its capture child both run ({len(running)} "
                  "name the tree), so the check after it means something")
            down_run = serve(tree, "down", "--confirm")
            check(down_run.returncode == 0, "`serve.py down --confirm` exits 0")
            check(wait_until(lambda: get(port, "/status")[0] == 0, seconds=60),
                  "after `down`, nothing answers on the port")
            check(wait_until(lambda: not product_pids(tree), seconds=60),
                  "and no process still names the throwaway tree")
        finally:
            serve(tree, "down", "--confirm")


def main() -> int:
    # These arms are the owner's Mac. `primary_sync` leaves a cloud session's clone alone.
    os.environ.pop("CLAUDE_CODE_REMOTE", None)
    # macOS keeps `lsof` in /usr/sbin, and `port_split` asks for it by name. A PATH without
    # that directory reads every port as "unknown", so the system sbin dirs go on the end of
    # this run's PATH, and each server it starts inherits them.
    path_dirs = os.environ.get("PATH", "").split(os.pathsep)
    os.environ["PATH"] = os.pathsep.join(
        path_dirs + [d for d in ("/usr/sbin", "/sbin") if d not in path_dirs]
    )
    print("supervisor self-test — the build job, against a throwaway tree (D138)")
    check_port_split()
    check_idle_restart()
    check_child_marks_activity()
    check_cap_releases_build()
    check_dispatch_marks_before_handler()
    check_stale_skip_file()
    check_restart_now_lever()
    check_linked_worktree_never_holds()
    check_restart_now_needs_live_supervisor()
    check_restart_target_from_linked_worktree()
    check_keeps_itself_up()
    with tempfile.TemporaryDirectory() as tmp:
        where = Path(tmp)
        tree = build_tree(where)
        port = PORTS[tree]

        # ------------------------------------------------------ a cold start builds first
        print("\n  a cold tree builds before the port opens")
        started = serve(tree, "up")
        try:
            up = wait_until(lambda: get(port, "/status")[0] == 200)
            check(up, "the capture server comes up")
            status, body = get(port, "/")
            check(
                status == 200 and b"Banchi" in body,
                "and `GET /` ALREADY answers with a build — nothing was served before it "
                "existed, which is what makes the cold case block rather than show a page",
            )
            check(
                "building the app before opening the port" in supervisor_log(tree),
                "the log says why it waited",
            )
            check(
                "banchi    http://" in started.stdout,
                "`make up` prints ONE link and it is the capture port",
            )
            check(
                ":5173" not in started.stdout and "app       http" not in started.stdout,
                "and no second link — there is no second server to name",
            )
            state = report(tree)
            check(
                state.get("app_built") is True and state.get("app_stale") is False,
                "`make status` reads a current build",
            )
            check(
                state.get("app_build_verdict") == "pass",
                "and the verdict file says pass",
            )

            first_name = build_name(port)
            check(bool(first_name), "the server names the build it serves, on its answers")

            # ------------------------------------------------------- an edit rebuilds once
            print("\n  a screen edit rebuilds, and restarts nothing")
            capture_pid = state.get("capture_pid")
            (tree / "app" / "generation").write_text("2\n", "utf-8")
            (tree / "app" / "src" / "App.tsx").write_text(
                "export default function App() { return null }\n", "utf-8"
            )
            rebuilt = wait_until(lambda: b"2" in get(port, "/assets/main-aaaa.js")[1])
            check(rebuilt, "the new bundle is being served")
            check(
                wait_until(lambda: build_name(port) not in (None, first_name), seconds=30),
                "and the same server process now gives it a new name, so an open tab can tell",
            )
            second_name = build_name(port)
            after = report(tree)
            check(
                after.get("capture_pid") == capture_pid,
                "AND THE CAPTURE CHILD DID NOT RESTART — the two watch sets are separate on "
                "purpose, so a `.tsx` save never bounces the server a rig is capturing with",
            )
            check(
                after.get("app_stale") is False,
                "the stamp advanced, so the build does not fire again",
            )
            quiet = supervisor_log(tree).count("app source changed")
            time.sleep(2.5)
            check(
                supervisor_log(tree).count("app source changed") == quiet,
                "and it stays quiet: a build that scheduled itself would loop forever",
            )

            # --------------------------------------------------- a failed build changes nothing
            print("\n  a failed build leaves the last bundle exactly where it was")
            before = get(port, "/assets/main-aaaa.js")[1]
            serve(tree, "down", "--confirm")
            wait_until(lambda: get(port, "/status")[0] == 0, seconds=60)
            (tree / "app" / "generation").write_text("3\n", "utf-8")
            (tree / "app" / "src" / "App.tsx").write_text("// broken\n", "utf-8")
            serve(tree, "up", env={"SELFTEST_BUILD": "fail"})
            wait_until(lambda: get(port, "/status")[0] == 200)
            wait_until(lambda: report(tree).get("app_build_verdict") == "fail", seconds=60)
            state = report(tree)
            check(state.get("app_build_verdict") == "fail", "the verdict says fail")
            check(
                (state.get("app_build_detail") or "").startswith("error TS1005"),
                "carrying the first line of what went wrong, which is what `make status` "
                "shows instead of sending the operator to a log",
            )
            check(
                get(port, "/assets/main-aaaa.js")[1] == before,
                "AND THE PREVIOUS BUNDLE IS BYTE-IDENTICAL — a build is never made in place, "
                "so a compile error can never take the app off the air",
            )
            check(
                bool(second_name) and build_name(port) == second_name,
                "and it keeps its name, so a tab on it is offered nothing",
            )
            check(
                get(port, "/status")[0] == 200,
                "and the API is up regardless: a TypeScript error may not stop this server "
                "handing out cards",
            )
            check(
                not (tree / "app" / "dist.next").exists(),
                "the half-built directory is removed, so the next build is not refused by it",
            )

            # ------------------------------------- the old bundle serves DURING a slow build
            print("\n  a build in flight serves the old bundle throughout")
            serve(tree, "down", "--confirm")
            wait_until(lambda: get(port, "/status")[0] == 0, seconds=60)
            (tree / "app" / "generation").write_text("4\n", "utf-8")
            serve(tree, "up", env={"SELFTEST_BUILD_SLEEP": "3"})
            wait_until(lambda: get(port, "/status")[0] == 200, seconds=60)
            (tree / "app" / "generation").write_text("5\n", "utf-8")
            (tree / "app" / "src" / "App.tsx").write_text("// five\n", "utf-8")
            seen = set()
            refused: list = []
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline:
                code, why, body = fetch(port, "/assets/main-aaaa.js")
                seen.add((code, b"5" in body))
                if code != 200:
                    refused.append(said(code, why))
                if (200, True) in seen:
                    break
                time.sleep(0.2)
            check(
                not refused,
                f"every request during the build answered 200 (not 200: {refused})",
            )
            check((200, True) in seen, "and the new bundle lands when the build finishes")
            # THE LOOP ABOVE CAN EXIT ON THE STARTUP BUILD, not the edit's. That build reads
            # `generation` when it ends, so it can serve "5" while the `.tsx` edit is still owed
            # its own build; and a bundle serves BEFORE its build logs "app built in". Count
            # builds from there and the owed build lands inside the next step's window, and is
            # read as a server edit rebuilding. So wait for the bundle to be current AND for the
            # last build the log started to have logged its finish.
            check(
                wait_until(
                    lambda: report(tree).get("app_stale") is False and build_logged(tree),
                    seconds=60,
                ),
                "and every build owed to that edit has finished and said so, so the next step "
                "starts from a settled baseline",
            )

            # ------------------------------------------------- a python edit is the other track
            print("\n  a Python edit restarts the server and does not build")
            builds = supervisor_log(tree).count("app built in")
            edit_mark = len(supervisor_log(tree))
            pid_before = report(tree).get("capture_pid")
            marker = tree / "server" / "ports.py"
            marker.write_text(marker.read_text("utf-8") + "\n# selftest\n", "utf-8")
            changed = wait_until(
                lambda: report(tree).get("capture_pid") not in (None, pid_before), seconds=60
            )
            check(changed, "the capture child restarts for a Python change")
            # A REBUILD AFTER A RESTART IS LOGGED JUST AFTER "capture server ready", and a pid
            # change alone is read before either. So a server edit that DID rebuild passed this
            # check. Wait for the restarted child to be ready, and for any build that then
            # started (its "rebuilding" line) to have logged its finish.
            def restart_settled() -> bool:
                since = supervisor_log(tree)[edit_mark:]
                return "capture server ready" in since and since.rfind("app built in") >= since.rfind(
                    "rebuilding"
                )

            check(
                wait_until(restart_settled, seconds=60),
                "and the restart has run to the end, so the count below cannot read too early",
            )
            check(
                supervisor_log(tree).count("app built in") == builds,
                "AND NOTHING WAS REBUILT — the reverse of the arm above, and the pair is what "
                "keeps a screen edit and a server edit from ever triggering each other",
            )
        finally:
            serve(tree, "down", "--confirm")
            wait_until(lambda: get(port, "/status")[0] == 0, seconds=60)

        # --------------------------------------------------- no node at all on PATH
        # THE FAILURE D138's PLIST SECTION ALREADY NAMES, and the one that separates the two
        # halves of this process: launchd hands an agent a minimal PATH, `npx` is routinely
        # not on it, and the app half then cannot build while the API half is perfectly fine.
        # A missing `node_modules` is deliberately NOT the case tested here — with a lockfile
        # present the supervisor runs `npm ci` and fixes it, which is the owner's own ruling.
        print("\n  the app half can fail while the API half does not")
        second = where / "second"
        second.mkdir()
        tree2 = build_tree(second)
        (second / "bin" / "npx").unlink()
        (second / "bin" / "npm").unlink()
        port2 = PORTS[tree2]
        # A PATH WITH PYTHON ON IT AND NO NODE, BUILT RATHER THAN TYPED. The first version of
        # this was `/usr/bin:/bin`, which is where macOS keeps python3 and is NOT where the
        # Ubuntu CI runner keeps it — the throwaway tree has no `.venv`, so
        # `serve.python_executable` returns a bare "python3" resolved off PATH, and with that
        # PATH the CAPTURE SERVER could not start either. Two arms failed on CI and passed
        # here, which is the "a green check proves its own platform" trap exactly.
        minimal = os.pathsep.join(
            [str(second / "bin"), str(Path(sys.executable).parent), "/usr/bin", "/bin"]
        )
        # AND THE TEST CHECKS ITS OWN PREMISE, because a PATH that accidentally still had node
        # on it would make every assertion below pass while proving nothing. If a platform ever
        # ships node beside python, this says so instead of going quietly green.
        check(
            shutil.which("npx", path=minimal) is None,
            "the minimal PATH genuinely has no node on it",
        )
        check(
            shutil.which("python3", path=minimal) is not None
            or Path(sys.executable).name.startswith("python"),
            "and still has python, which the supervisor needs to spawn the capture server",
        )
        serve(tree2, "up", env={"PATH": minimal})
        try:
            wait_until(lambda: get(port2, "/status")[0] == 200, seconds=60)
            check(get(port2, "/status")[0] == 200, "with no node on PATH the API still comes up")
            status, _ = get(port2, "/")
            check(
                status == 503,
                "and `GET /` is 503 — the app is not missing, it is not ready, and the "
                "operator is told which",
            )
            state = report(tree2)
            check(
                state.get("app_build_verdict") in ("fail", "install-failed"),
                "the verdict records a failure rather than a silent absence",
            )
            check(
                "not found" in (state.get("app_build_detail") or ""),
                "naming the missing program, not a compile error it never got to",
            )
            check(
                "launch-agent" in supervisor_log(tree2),
                "and the log points at the one thing that fixes it — a launchd PATH with no "
                "node on it is the documented cause and the operator should not have to guess",
            )
        finally:
            serve(tree2, "down", "--confirm", env={"PATH": minimal})
            wait_until(lambda: get(port2, "/status")[0] == 0, seconds=60)

    # ---------------------------------------------------------------------------------
    # THE PRIMARY CHECKOUT SERVES MAIN (D158). Its own tree, its own port, its own git.
    with tempfile.TemporaryDirectory() as tmp3:
        where3 = Path(tmp3)
        tree3 = build_tree(where3)
        port3 = PORTS[tree3]
        make_primary_checkout(tree3)
        print()
        print("  -- D158: the rig refuses to serve a primary checkout that is off main --")

        serve(tree3, "up")
        try:
            up = wait_until(lambda: get(port3, "/status")[0] == 200, seconds=60)
            check(up, "on main, a primary checkout serves exactly as it always did")

            # THE OBSERVED INCIDENT, REPRODUCED. Both times this happened the supervisor was
            # already alive and the tree moved under it.
            git_switch(tree3, "feature")
            stood = wait_until(
                lambda: "NOT SERVING" in supervisor_log(tree3), seconds=30)
            check(stood, "a branch switch under a live supervisor is REFUSED, not adopted")
            check(
                "feature" in supervisor_log(tree3),
                "and the refusal names the branch, which is the fact nothing printed twice",
            )
            check(
                get(port3, "/status")[0] == 200,
                "the server that was already running is STILL ANSWERING — the guard refuses "
                "an adoption and never stops a capture in flight",
            )

            # AND IT COMES BACK WITH NOTHING TYPED, which is what keeps this from being the
            # guard somebody switches off.
            before = supervisor_log(tree3)
            git_switch(tree3, "main")
            check(
                wait_until(lambda: "back on main" in supervisor_log(tree3)[len(before):],
                           seconds=30),
                "switching back to main resumes serving by itself",
            )

            # THE RE-EXEC ARM. This branch's own scripts/serve.py has the guard deleted, so a
            # supervisor that checked the branch AFTER exec'ing into it would sail through.
            mark = len(supervisor_log(tree3))
            git_switch(tree3, "no-guard")
            check(
                wait_until(lambda: "NOT SERVING" in supervisor_log(tree3)[mark:], seconds=30),
                "a branch whose own serve.py deletes the guard is refused BEFORE the re-exec "
                "— the running image decides, so a branch cannot ship the code that lets it in",
            )
            check(
                "restarting MYSELF" not in supervisor_log(tree3)[mark:],
                "and the supervisor did not re-exec at all",
            )
            git_switch(tree3, "main")
            wait_until(lambda: get(port3, "/status")[0] == 200, seconds=60)

            # THE APP HALF, WHICH IS A SECOND PATH AND NOT A SECOND SPELLING OF THE FIRST.
            # This branch moves nothing the capture server imports, so `_restart_for` is never
            # called at all — and since D138 the bundle is what a person actually looks at.
            mark = len(supervisor_log(tree3))
            git_switch(tree3, "app-only")
            check(
                wait_until(lambda: "NOT SERVING" in supervisor_log(tree3)[mark:], seconds=30),
                "a branch that moves ONLY app/src is refused too — the bundle is code as much "
                "as the server is",
            )
            check(
                "rebuilding" not in supervisor_log(tree3)[mark:],
                "and no build was run, so the bundle being served is still main's",
            )
            git_switch(tree3, "main")
        finally:
            serve(tree3, "down", "--confirm")
            wait_until(lambda: get(port3, "/status")[0] == 0, seconds=60)

        # A COLD START IS THE OTHER HALF, and it is the shape the second incident was in: the
        # tree was left on a merged branch and a login would have served it.
        git_switch(tree3, "feature")
        done = serve(tree3, "up")
        check(done.returncode == 1, "`make up` on a branch REFUSES, and says so in its status")
        check("NOT SERVING" in done.stdout, "naming itself rather than failing on a timeout")
        check(
            get(port3, "/status")[0] == 0,
            "and nothing is listening — a cold start on a branch serves nothing at all",
        )
        check(
            "BANCHI_SERVE_MAIN=off" in done.stdout,
            "the refusal prints its escape hatch, as every refusal in this repo does",
        )

        # AND THE LOGIN PATH, WHICH IS NOT `make up`. `make launch-agent` writes a plist whose
        # ProgramArguments are `[python, serve.py, run]` — it never goes through `do_up`, so
        # `do_up`'s preflight above is not the arm that covers a Mac booting with this tree
        # parked on a branch. That is `Supervisor.start()`, and this is its arm.
        log_before = len(supervisor_log(tree3))
        # STDOUT GOES TO THE LOG FILE, because that is what launchd does and because `log()` is
        # a `print`. Written with DEVNULL first, this arm went red for the one reason a reader
        # would never guess: the supervisor refused exactly as it should and every word of the
        # refusal went to /dev/null. The plist's `StandardOutPath` is this line.
        handle = open(  # noqa: SIM115 — the child's stdout, closed in the finally below
            tree3 / ".serve" / "supervisor.log", "a", buffering=1, encoding="utf-8")
        child = subprocess.Popen(  # noqa: S603
            [sys.executable, str(tree3 / "scripts" / "serve.py"), "run"],
            cwd=str(tree3), env=serve_env(tree3),
            stdin=subprocess.DEVNULL, stdout=handle,
            stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            check(
                wait_until(lambda: "NOT SERVING" in supervisor_log(tree3)[log_before:],
                           seconds=30),
                "a supervisor started the way launchd starts it REFUSES a tree parked on a "
                "branch — the second incident's shape, where the tree was left on a merged one",
            )
            check(
                get(port3, "/status")[0] == 0,
                "and no port was ever opened, so nothing can answer for the real store",
            )
            check(
                child.poll() is None,
                "the supervisor STAYS ALIVE rather than exiting — launchd's KeepAlive restarts "
                "an unsuccessful exit, so exiting would be this refusal on a ten-second loop",
            )
            git_switch(tree3, "main")
            check(
                wait_until(lambda: get(port3, "/status")[0] == 200, seconds=60),
                "and `git switch main` brings the rig up with nothing else typed",
            )
        finally:
            serve(tree3, "down", "--confirm")
            wait_until(lambda: get(port3, "/status")[0] == 0, seconds=60)
            if child.poll() is None:
                child.terminate()
            handle.close()
        git_switch(tree3, "feature")

        # THE HATCH IS REAL, and it has to be: serving a branch against the real camera and the
        # real store is a thing the owner may legitimately want, and no other command does it.
        serve(tree3, "up", env={"BANCHI_SERVE_MAIN": "off"})
        try:
            check(
                wait_until(lambda: get(port3, "/status")[0] == 200, seconds=60),
                "BANCHI_SERVE_MAIN=off serves the branch anyway",
            )
        finally:
            serve(tree3, "down", "--confirm", env={"BANCHI_SERVE_MAIN": "off"})
            wait_until(lambda: get(port3, "/status")[0] == 0, seconds=60)

    # ------------------------------------- AND THE REFUSAL IS THE FALLBACK, NOT THE ANSWER
    #
    # D176. Every arm above proves the supervisor REFUSES a tree
    # it must not serve, and all of them are still right — because their fixture has no origin
    # to sync to. This one gives it one, parks the tree on a branch, and starts a supervisor the
    # way launchd does: the rig must come UP, on main, at origin/main, with nothing typed.
    #
    # IT IS THE END-TO-END SHAPE AND NOT A SECOND UNIT TEST. `scripts/sync-selftest.py` owns the
    # states and the refusals; what only this fixture can show is that a real supervisor, in a
    # real checkout, reaches the sync at an adoption moment and then goes on to serve.
    print("\n  a parked tree with an origin SYNCS ITSELF and then serves")
    with tempfile.TemporaryDirectory() as tmp5:
        where5 = Path(tmp5)
        tree5 = build_tree(where5)
        port5 = PORTS[tree5]
        make_primary_checkout(tree5)
        give_origin(tree5)
        git_switch(tree5, "feature")
        behind = subprocess.run(  # noqa: S603, S607
            ["git", "rev-parse", "refs/remotes/origin/main"], cwd=str(tree5),
            capture_output=True, text=True, check=False).stdout.strip()

        started5 = serve(tree5, "up")
        try:
            check(
                wait_until(lambda: get(port5, "/status")[0] == 200, seconds=60),
                "the rig COMES UP from a tree parked on a branch — the refusal was the "
                "fallback, and the sync is the answer",
            )
            on = subprocess.run(  # noqa: S603, S607
                ["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=str(tree5),
                capture_output=True, text=True, check=False).stdout.strip()
            check(on == "main", "PART 1: the tree it is serving is on main")
            now = subprocess.run(  # noqa: S603, S607
                ["git", "rev-parse", "refs/heads/main"], cwd=str(tree5),
                capture_output=True, text=True, check=False).stdout.strip()
            check(
                now == behind and now != "",
                "PART 2: and main is at origin/main, so the code being served is current",
            )
            # NOT SILENT, ASSERTED AGAINST THE STREAM THE READER IS ACTUALLY ON. `do_up` runs
            # the sync in the foreground and PRINTS — a person typed `make up` and is watching
            # that terminal — so this is `up`'s own stdout and not the supervisor log. The
            # first draft of this arm ended in `or True`, which is the vacuous green
            # docs/debts/ opens by warning about: it would have passed against a sync that
            # said nothing at all.
            check(
                "primary-sync:" in started5.stdout and "-> main" in started5.stdout,
                "and it SAYS what it did, on the stream the person who typed `make up` is "
                "reading, naming both parts",
            )
            check(
                started5.returncode == 0,
                "with a zero status, because the rig came up — the refusal's 1 is gone",
            )
            report5 = report(tree5)
            check(
                report5.get("off_main") is None,
                "`make status` reports no stand-down, because there is nothing to stand down "
                "from any more",
            )
        finally:
            serve(tree5, "down", "--confirm")
            wait_until(lambda: get(port5, "/status")[0] == 0, seconds=60)

        # AND THE DIRTY CASE END TO END: a tracked edit in the parked tree must leave the rig
        # refusing rather than syncing, which is the one refusal the ruling names by hand.
        git_switch(tree5, "feature")
        watched = tree5 / "server" / "capture_server.py"
        watched.write_text(watched.read_text("utf-8") + "\n# uncommitted\n", "utf-8")
        refused5 = serve(tree5, "up")
        check(
            refused5.returncode == 1 and "NOT SERVING" in refused5.stdout,
            "a parked tree with UNCOMMITTED TRACKED WORK is still refused — the sync declines "
            "and the stand-down stands",
        )
        check(
            "capture_server.py" in refused5.stdout,
            "and the file holding it back is NAMED, which is the whole use of the refusal",
        )
        check(
            get(port5, "/status")[0] == 0,
            "nothing was served, and nothing was switched out from under the edit",
        )

    # A LINKED WORKTREE IS NOT THE SUBJECT AND MUST NOT BE CAUGHT (D43). Its `.git` is a FILE,
    # which is the one fact the whole test turns on and the one most likely to be written
    # backwards — `main` is a real branch in the parent, so silence here can only come from the
    # primary/linked test rather than from the gate beside it.
    with tempfile.TemporaryDirectory() as tmp4:
        where4 = Path(tmp4)
        tree4 = build_tree(where4)
        make_primary_checkout(tree4)
        linked = where4 / "linked"
        subprocess.run(  # noqa: S603, S607
            ["git", "worktree", "add", "-q", "-b", "wt", str(linked), "feature"],
            cwd=str(tree4), env=dict(os.environ, BANCHI_MAIN="off"),
            capture_output=True, text=True, check=False,
        )
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "_serve_under_test", tree4 / "scripts" / "serve.py")
        under_test = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(under_test)
        check(
            under_test.off_main(linked) is None,
            "a LINKED worktree standing on a branch is not the subject and is silent",
        )
        check(
            under_test.off_main(tree4) is None,
            "and the primary checkout beside it, on main, is silent too",
        )

        # THREE ANSWERS NO SERVER-LEVEL ARM CAN REACH, and every one of them survived the
        # mutation sweep until it was written. They are asked of the function directly because
        # each needs a repository in a state the end-to-end fixture cannot also be in.
        git_switch(tree4, "feature")
        check(
            under_test.off_main(tree4) == "feature",
            "the primary checkout on a branch names the branch",
        )
        subprocess.run(["git", "pack-refs", "--all"], cwd=str(tree4),  # noqa: S603, S607
                       env=dict(os.environ, BANCHI_MAIN="off"),
                       capture_output=True, check=False)
        check(
            not (tree4 / ".git" / "refs" / "heads" / "main").exists(),
            "`git pack-refs` really did move main out of refs/heads — the setup for the next "
            "one, asserted because a case that silently failed to pack would prove nothing",
        )
        check(
            under_test.off_main(tree4) == "feature",
            "and main is still FOUND once git has packed it away — a loose-refs-only reader "
            "would go quiet the first time `git gc` ran on the rig",
        )
        subprocess.run(["git", "switch", "-q", "--detach", "main"],  # noqa: S603, S607
                       cwd=str(tree4), env=dict(os.environ, BANCHI_MAIN="off"),
                       capture_output=True, check=False)
        detached = under_test.off_main(tree4)
        check(
            detached is not None and "detached HEAD" in detached,
            "a detached HEAD is off main as surely as a branch is, and is NAMED as one rather "
            "than reported as a branch called HEAD",
        )

        # AND A REPOSITORY THAT DOES NOT CALL ITS TRUNK `main` IS NOT IN VIOLATION. The fixture
        # above cannot make this case — `main` exists there by construction — which is exactly
        # why the gate went unnoticed by every other arm.
        foreign = where4 / "foreign"
        foreign.mkdir()
        fenv = dict(os.environ, BANCHI_MAIN="off")
        for argv in (["init", "-q", "-b", "master"],
                     ["config", "user.email", "selftest@example.com"],
                     ["config", "user.name", "selftest"],
                     ["config", "commit.gpgsign", "false"]):
            subprocess.run(["git", *argv], cwd=str(foreign), env=fenv,  # noqa: S603, S607
                           capture_output=True, check=False)
        (foreign / "f.txt").write_text("one", "utf-8")
        for argv in (["add", "-A"], ["commit", "-qm", "seed"], ["switch", "-q", "-c", "topic"]):
            subprocess.run(["git", *argv], cwd=str(foreign), env=fenv,  # noqa: S603, S607
                           capture_output=True, check=False)
        check(
            under_test.off_main(foreign) is None,
            "a checkout whose trunk is called something else is not in violation for it",
        )

    check_a_failed_page_name_leaves_the_page_whole()
    for case in (
        check_a_swap_leaves_no_moment_without_the_app,
        check_a_failed_swap_keeps_the_last_bundle,
        check_only_the_previous_bundle_is_left,
    ):
        error = run(case)
        if error:
            check(False, f"{case.__name__} did not finish{error}")
    check_real_build()
    print()
    if failures:
        print(f"{FAIL}  {len(failures)} of the supervisor's build behaviours are wrong")
        for line in failures:
            print(f"       {line}")
        return 1
    print(f"{PASS}  the supervisor builds, swaps and refuses as D138 says it does")
    return 0


if __name__ == "__main__":
    sys.exit(main())
