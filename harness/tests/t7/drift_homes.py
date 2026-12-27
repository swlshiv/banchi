"""T7 group: one home per capability. Four drifts the sweep found between the match, store and pipeline layers.

Part of `harness/tests/t7_store_and_seams.py` (one verdict).

  1. name fold      `pipeline.join._name_compare_key` and `identify.prompt.normalize_name` fold curly
                    apostrophes and en/em dashes the same way, and `identity_binding.name_fold_matches`
                    accepts a card whose name differs only in that typography (RED today).
  2. terminal state `identify.match.held_promo_games` reads `store.master.TERMINAL_STATES` (RED today).
  3. EXIF           an orientation-6 JPEG: `geometry.card_box.model_card`, `identify.images.prepare` and
                    `identify.images._preview_compute` work in the upright pixel space `geometry.detect`
                    uses (RED today).
  4. set fold       `pipeline.setnames.fold` equals `pipeline.join.normalize_set` (passes; guards the dedupe).

And three guards that could say something false: a test mutation left behind in a tracked product file fails the
mutation anchors' check, a mutation run whose suite is red with no mutation counts no arm as killed, and a
job alarm writes its issue through the shared `issue.sh` and goes red when that write reads unknown.

No model, no network, no store: the finder session is a fake, the store is an in-memory table.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path
from unittest import mock

from harness.tests import Checks

APOSTROPHES = ("’", "‘", "ʼ", "´", "`")
DASHES = ("–", "—", "‐", "−")


def check_name_fold_one_home(checks: Checks) -> None:
    from identify import prompt
    from pipeline import identity_binding, join

    for odd in APOSTROPHES:
        plain, curly = "Sterak's Gage", f"Sterak{odd}s Gage"
        checks.equal(join._name_compare_key(curly), join._name_compare_key(plain), f"join folds apostrophe U+{ord(odd):04X}")
        checks.equal(prompt.normalize_name(curly), prompt.normalize_name(plain), f"prompt folds apostrophe U+{ord(odd):04X}")
        checks.ok(identity_binding.name_fold_matches(curly, plain), f"name_fold_matches accepts apostrophe U+{ord(odd):04X}")
    for odd in DASHES:
        plain, fancy = "Iron-Valiant Kai", f"Iron{odd}Valiant Kai"
        checks.equal(join._name_compare_key(fancy), join._name_compare_key(plain), f"join folds dash U+{ord(odd):04X}")
        checks.equal(prompt.normalize_name(fancy), prompt.normalize_name(plain), f"prompt folds dash U+{ord(odd):04X}")
        checks.ok(identity_binding.name_fold_matches(fancy, plain), f"name_fold_matches accepts dash U+{ord(odd):04X}")
    checks.ok(
        identity_binding.name_fold_matches("Sterak’s Gage", "Sterak's Gage - 101/250"),
        "name_fold_matches: curly read against a catalog name that embeds the number",
    )
    # The fold stays typography only: a different card is still a different card.
    checks.ok(not identity_binding.name_fold_matches("Iron Valiant", "Iron Valiant ex"), "fold does not merge ex with base")


def check_terminal_states_from_store(checks: Checks) -> None:
    from identify import match
    from store import db, master

    conn = sqlite3.connect(":memory:")
    conn.execute("create table cards (game text, set_name text, state text)")
    conn.executemany(
        "insert into cards values (?, ?, ?)",
        [("pokemon", "Black Star Promo", "vaulted"), ("riftbound", "Origins Promo", "held")],
    )
    with mock.patch.object(master, "TERMINAL_STATES", tuple(master.TERMINAL_STATES) + ("vaulted",)), \
            mock.patch.object(db, "open_read_only", lambda *_a, **_k: conn), \
            mock.patch.object(db, "path", lambda *_a, **_k: "x"), \
            mock.patch.object(match.store_files, "inventory_dir", lambda *_a, **_k: Path("x")):
        games = match.held_promo_games()
    checks.equal(games, {"riftbound"}, "a state added to TERMINAL_STATES leaves held_promo_games' query")


def _exif6_jpeg(directory: str):
    """`(path, upright_size)`: a 400x600 card scene stored as 600x400 with EXIF orientation 6.
    Red 40x40 patch at the UPRIGHT top-left, so a reader can tell which frame it was given."""
    from PIL import Image

    upright = Image.new("RGB", (400, 600), (20, 20, 20))
    upright.paste((255, 0, 0), (0, 0, 40, 40))
    raw = upright.rotate(90, expand=True)  # CCW; exif_transpose for 6 turns it back CW
    exif = Image.Exif()
    exif[274] = 6
    path = str(Path(directory) / "rot.jpg")
    raw.save(path, "JPEG", quality=95, exif=exif)
    return path, (400, 600)


def check_exif_one_pixel_space(checks: Checks) -> None:
    import numpy as np
    from geometry import card_box, detect
    from identify import images

    with tempfile.TemporaryDirectory() as tmp:
        path, upright = _exif6_jpeg(tmp)
        checks.equal(detect.open_image(path).size, upright, "fixture: geometry.detect reads it upright")

        # model_card: which frame does the finder see? Red must sit at the upright top-left.
        seen = {}

        class Session:
            def run(self, _out, inputs):
                seen["pixels"] = inputs["images"][0]
                size = card_box.SIZE
                return None, np.array([[[0.1, 0.1, 0.9, 0.9]]], np.float32) * size, np.array([[0.9]], np.float32)

        with mock.patch.object(card_box, "_load", lambda: Session()):
            card_box.model_card(path)
        pixels = seen.get("pixels")
        red_corner = pixels is not None and float(pixels[0, :20, :20].mean()) > 0.8 and float(pixels[1, :20, :20].mean()) < 0.2
        checks.ok(red_corner, "model_card feeds the finder the upright frame")

        # prepare: a box found in the upright frame cuts the upright frame.
        box = detect.CardBox(angle=0.0, left=0.1, top=0.1, right=0.9, bottom=0.9, fill=0.9, aspect=0.67)
        got = images.prepare(path, crop_box=box)
        checks.equal(got.original_size, upright, "prepare reports the upright frame size")
        checks.ok(got.sent_size[1] > got.sent_size[0], "prepare's crop of an upright box is portrait", f"sent_size {got.sent_size}")

        # _preview_compute: the same, for the crop preview.
        with mock.patch.object(images, "card_box_for", lambda *_a, **_k: box):
            rect, jpeg, _final = images._preview_compute(path)
        checks.ok(rect is not None and (rect[2] - rect[0]) < (rect[3] - rect[1]), "preview rect is portrait", f"rect {rect}")
        if jpeg:
            from PIL import Image

            w, h = Image.open(io.BytesIO(jpeg)).size
            checks.ok(h > w, "preview cut is portrait", f"{w}x{h}")
        else:
            checks.ok(False, "preview cut is portrait", "no jpeg")


def check_set_fold_one_spelling(checks: Checks) -> None:
    from pipeline import join, setnames

    battery = ("SV09: Journey Together", "sv9", "SV09", "Journey Together", "Scarlet & Violet - 151", "SWSH12.5",
               "  Crown   Zenith  ", "", "Sun & Moon: Team Up", "XY-P Promo", "SV010", "0", "007", "Pokémon GO", "Origins (OGN)")
    for name in battery:
        checks.equal(setnames.fold(name), join.normalize_set(name), f"set fold agrees on {name!r}")
    checks.equal(setnames.fold(None), join.normalize_set(None), "set fold agrees on None")


def check_exif_verbatim_bytes_upright(checks: Checks) -> None:
    """`prepare`'s verbatim branch (no crop box, under the cap) sends the file's own bytes. Those bytes must
    decode, EXIF ignored, to the size `sent_size` reports (the upright frame)."""
    from PIL import Image
    from identify import images

    with tempfile.TemporaryDirectory() as tmp:
        path, upright = _exif6_jpeg(tmp)
        got = images.prepare(path)
        checks.equal(got.sent_size, upright, "prepare reports the upright frame as sent")
        raw = Image.open(io.BytesIO(got.data))  # PIL's open honors no EXIF until exif_transpose
        checks.ok(raw.size == got.sent_size, "the bytes prepare sends are the size sent_size reports",
                  f"bytes decode to {raw.size}, sent_size {got.sent_size}, resized={got.resized}")


def check_exif_crop_refusal_path(checks: Checks) -> None:
    """`crop_refusal` given a path reads an EXIF-rotated file upright."""
    from PIL import Image
    from geometry import detect
    from identify import images

    with tempfile.TemporaryDirectory() as tmp:
        path, _upright = _exif6_jpeg(tmp)
        # A small box over the red patch (upright top-left). The upright frame keeps the patch's detail;
        # the raw sideways frame puts the same box on flat pixels and refuses. Only one frame refuses.
        box = detect.CardBox(angle=0.0, left=0.0, top=0.0, right=0.2, bottom=0.15, fill=0.9, aspect=0.67)
        sideways = Image.open(path).convert("RGB")  # no exif_transpose
        checks.ok(images.crop_refusal(sideways, box) is not None, "fixture: the raw sideways frame refuses this box")
        checks.equal(images.crop_refusal(path, box), None, "crop_refusal on a path judges the upright frame")


def check_no_leftover_mutation_mark(checks: Checks) -> None:
    """`scripts/mutate-guards.py --verify-anchors` fails when a tracked product file holds a leftover
    mutation mark. It runs on a copy of the tracked sources, in its own repository."""
    root = Path(__file__).resolve().parents[3]
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    mark = re.compile(r"[ \t]*# MUTATED\b.*")

    def run(cwd: Path, *argv: str) -> "subprocess.CompletedProcess[str]":
        return subprocess.run(list(argv), cwd=cwd, env=env, capture_output=True, text=True, timeout=120)

    with tempfile.TemporaryDirectory() as temp:
        copy = Path(temp)
        tracked = run(root, "git", "ls-files", "-z", "scripts", "pipeline", "store", "cli", "server", "identify", "codes")
        names = [name for name in tracked.stdout.split("\0") if name]
        checks.ok("pipeline/variant.py" in names, "(scope) the copy holds the tracked product sources", tracked.stderr)
        for name in names:
            source = root / name
            if not source.is_file():
                continue
            target = copy / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name.startswith(("scripts/", "harness/")) or not name.endswith(".py"):
                shutil.copy(source, target)
            else:  # any mark already there is taken out, so the control is a clean tree
                target.write_text(mark.sub("", source.read_text("utf-8")), "utf-8")
        run(copy, "git", "init", "-q")
        run(copy, "git", "add", "-A")
        verify = (sys.executable, "scripts/mutate-guards.py", "--verify-anchors")

        clean = run(copy, *verify)
        checks.equal(clean.returncode, 0, "(control) a tree with no mark passes the check")
        planted = copy / "pipeline" / "variant.py"
        planted.write_text(planted.read_text("utf-8") + "\nif True:  # MUTATED: reason-scope removed\n    pass\n", "utf-8")
        marked = run(copy, *verify)
        checks.ok(
            marked.returncode != 0 and "pipeline/variant.py" in marked.stdout + marked.stderr,
            "a tracked product file holding a leftover mutation mark fails the check, and the file is named",
            f"exit {marked.returncode}: {(marked.stdout + marked.stderr)[-300:]}",
        )


def check_mutation_run_needs_a_green_baseline(checks: Checks) -> None:
    """`scripts/mutate-guards.py` runs each guard's suite once with no mutation. A suite that is red then says nothing
    about an arm, so no arm counts as killed and the run fails."""
    root = Path(__file__).resolve().parents[3]
    spec = importlib.util.spec_from_file_location("mutate_guards_under_test", root / "scripts/mutate-guards.py")
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod  # NamedTuple reads the module's globals by name
    try:
        spec.loader.exec_module(mod)
        guard_path = root / "scripts/mutate-guards.py"  # names no docs path, so a docs-only change still skips the harness
        anchor = "def main("
        source = guard_path.read_text(encoding="utf-8")
        checks.equal(source.count(anchor), 1, "(scope) the fixture's anchor is in the guard once")
        arms = (mod.Mutation("the fixture arm", anchor, "def not_main("),)

        def run(suite) -> "tuple[int, str]":
            said = io.StringIO()
            with contextlib.redirect_stdout(said):
                code = mod.run_all([mod.GuardSpec("fixture", guard_path, arms, suite)])
            return code, said.getvalue()

        code, said = run(lambda work, text: mod.SuiteResult(1, "FileNotFoundError: a file the runner did not copy"))
        checks.ok(code != 0, "a suite that is red with no mutation fails the run", said)
        checks.ok("KILLED" not in said, "and no arm is reported killed", said)
        checks.ok("FileNotFoundError" in said, "and the suite's own last words are printed", said)
        code, said = run(lambda work, text: mod.SuiteResult(int(text != source), ""))
        checks.ok(code == 0 and "KILLED" in said, "(control) a suite green on the source and red on the arm kills it", said)
        code, said = run(lambda work, text: mod.SuiteResult(0, ""))
        checks.ok(code != 0 and "SURVIVED" in said, "(control) a suite green on both lets the arm survive", said)
    finally:
        sys.modules.pop(spec.name, None)


# The three job alarms: workflow, job, issue title, the jobs that ended, and the failed-job lines of the body.
_ALARMS = (
    ("checks.yml", "nightly-alarm", "Nightly check failing",
     {"a": "failure", "b": "cancelled", "c": "success", "d": "skipped"}, "- a (failure)\n- b (cancelled)"),
    ("mac.yml", "alarm", "Mac check failing",
     {"a": "failure", "b": "cancelled", "c": "success", "d": "skipped"}, "- a (failure)\n- b (cancelled)"),
    ("demo.yml", "alarm", "Demo publish failing",
     {"a": "failure", "b": "cancelled", "c": "success", "d": "failure"}, "- a\n- d"),
)


def _job(text: str, job: str) -> str:
    return re.split(r"(?m)^  [\w-]+:$", text.split(f"\n  {job}:\n", 1)[1])[0]


def _run_block(block: str) -> str:
    return textwrap.dedent(re.search(r"(?m)^ +run: \|\n((?:(?: {10}.*)?\n)+)", block + "\n").group(1))


def _step(root: Path, flow: str, job: str) -> str:
    return _run_block(_job((root / ".github/workflows" / flow).read_text(encoding="utf-8"), job))


def check_job_alarms_write_through_the_shared_issue_script(checks: Checks) -> None:
    """The step of each job alarm, run as written under `bash -e`, against a stand-in `issue.sh` in a throwaway `_actions`
    folder. The real one exits 0 and prints `unknown` when its write failed, so the step must turn that red. The
    dropped-start alarm's step runs a stand-in `dropped.sh` there, which says `unknown` for a failed read too."""
    if not (shutil.which("jq") and shutil.which("bash")):
        checks.skip("t7-job-alarms-no-jq", "no jq or no bash here, so the alarms' steps cannot run")
        return
    root = Path(__file__).resolve().parents[3]
    sha = "0123456789abcdef" * 2
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp) / "work"
        shared = work / "_actions/swlshiv/claude-settings/stable/actions/ci-alarm"
        tools, wrote, called = Path(temp) / "bin", Path(temp) / "wrote", Path(temp) / "gh-called"
        for folder in (shared, tools, work / "repo"):
            folder.mkdir(parents=True)
        (shared / "issue.sh").write_text(
            'printf "%s\\0" "$@" >> "$ALARM_WROTE"\n'
            'if [ -n "$ALARM_UNKNOWN" ]; then echo unknown; echo "::warning::issue: gh issue create failed"; fi\n', "utf-8")
        (tools / "gh").write_text('#!/bin/sh\necho "$@" >> "$ALARM_GH"\n', "utf-8")
        (tools / "gh").chmod(0o755)
        (shared / "dropped.sh").write_text(
            'echo reached >> "$ALARM_WROTE"\necho "$ALARM_SAID"\n'
            'if [ "$ALARM_SAID" = unknown ]; then echo "::warning::ci-alarm dropped-start: gh api pulls failed"; fi\n',
            "utf-8")

        for said, passes in (("green", True), ("red", True), ("unknown", False)):
            wrote.write_text("", encoding="utf-8")
            env = {**os.environ, "GH_TOKEN": "x", "GITHUB_REPOSITORY": "o/r", "RUNNER_WORKSPACE": str(work / "repo"),
                   "ALARM_WROTE": str(wrote), "ALARM_SAID": said}
            ran = subprocess.run(["bash", "-e", "-c", _step(root, "dropped-start-alarm.yml", "alarm")], cwd=work / "repo",
                                 env=env, capture_output=True, text=True, timeout=60)
            checks.equal(wrote.read_text("utf-8"), "reached\n",
                         f"dropped-start-alarm.yml: (control) the step reaches dropped.sh by its path when it says {said}")
            checks.ok((ran.returncode == 0) == passes,
                      f"dropped-start-alarm.yml: dropped.sh saying {said} {'passes' if passes else 'fails'} the step",
                      (ran.stdout + ran.stderr)[-300:])
        for flow, job, title, ended, failed in _ALARMS:
            script = _step(root, flow, job)
            url = "https://github.test/o/r/actions/runs/1"
            for unknown in ("", "1"):
                wrote.write_text("", encoding="utf-8")
                called.write_text("", encoding="utf-8")
                env = {**os.environ, "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}", "GH_TOKEN": "x",
                       "GITHUB_REPOSITORY": "o/r", "RUNNER_WORKSPACE": str(work / "repo"), "RUN_URL": url, "SHA": sha,
                       "NEEDS": json.dumps({name: {"result": result} for name, result in ended.items()}),
                       "ALARM_WROTE": str(wrote), "ALARM_GH": str(called), "ALARM_UNKNOWN": unknown}
                ran = subprocess.run(["bash", "-e", "-c", script], cwd=work / "repo", env=env,
                                     capture_output=True, text=True, timeout=60)
                if unknown:
                    checks.ok(ran.returncode != 0, f"{flow} {job}: an unknown from the write fails the step",
                              (ran.stdout + ran.stderr)[-300:])
                    continue
                checks.ok(ran.returncode == 0, f"{flow} {job}: (control) a write that worked passes the step", ran.stderr[-300:])
                body = f"Failed jobs at {sha[:12]}:\n\n{failed}\n\nRun: {url}"
                checks.equal(wrote.read_text("utf-8").split("\0")[:-1], [title, body],
                             f"{flow} {job}: issue.sh gets the title, then the body with the failed job names")
                checks.equal(called.read_text("utf-8"), "", f"{flow} {job}: the step makes no gh call of its own")


# The stand-in `gh` for try-cleanup.yml: `gh api` over the refs, commits and runs in one JSON file. It logs each call,
# filters with the real jq, and refuses any form or path it does not serve.
_STAND_IN_GH = '''
import json, os, re, subprocess, sys
from urllib.parse import parse_qsl, unquote

state_path = os.environ["STAND_IN"]
state = json.load(open(state_path))
refs, commits = state["refs"], state["commits"]


def log(**entry):
    state["calls"].append(entry)
    json.dump(state, open(state_path, "w"))


def unserved():
    log(unserved=sys.argv[1:])
    sys.exit("stand-in gh: not served: " + " ".join(sys.argv[1:]))


args, method, fields, jq, url = sys.argv[1:], None, {}, None, None
if args[:1] != ["api"]:
    unserved()
i = 1
while i < len(args):
    a = args[i]
    if a in ("-X", "--method"):
        method, i = args[i + 1].upper(), i + 2
    elif a in ("-f", "-F", "--field", "--raw-field"):
        key, value = args[i + 1].split("=", 1)
        fields[key], i = value, i + 2
    elif a in ("-q", "--jq"):
        jq, i = args[i + 1], i + 2
    elif a in ("-H", "--header"):
        i += 2
    elif a in ("--paginate", "--silent"):
        i += 1
    elif a.startswith("-") or url is not None:
        unserved()
    else:
        url, i = a, i + 1
method = method or ("POST" if fields else "GET")
repo = os.environ.get("GH_REPO") or os.environ["GITHUB_REPOSITORY"]
path, _, query = url.lstrip("/").replace("{owner}/{repo}", repo).partition("?")
query = dict(parse_qsl(query), **(fields if method == "GET" else {}))
if not path.startswith("repos/" + repo + "/"):
    unserved()
path = unquote(path[len("repos/" + repo + "/"):])


def end(status, body, message=""):
    moved = state["after_first_read"]
    if moved is not None and path == "git/matching-refs/heads/" + os.environ["HEAD_BRANCH"]:
        refs.pop(os.environ["HEAD_BRANCH"])
        if moved:
            refs[os.environ["HEAD_BRANCH"]] = moved
        state["after_first_read"] = None
    log(method=method, path=path, fields=fields, status=status)
    text = json.dumps(body) if body is not None else ""
    if status >= 300:
        print(text)
        sys.exit(f"gh: {message} (HTTP {status})")
    if jq:
        sys.exit(subprocess.run(["jq", "-r", jq], input=text, text=True).returncode)
    if "--silent" not in args:
        print(text)
    sys.exit(0)


def fail(status, message):
    end(status, {"message": message, "status": str(status)}, message)


def history(sha):
    seen, todo = set(), [sha]
    while todo:
        one = todo.pop()
        if one not in seen:
            seen.add(one)
            todo += commits[one]["parents"]
    return seen


def sha_of(name):
    name = name.removeprefix("refs/")
    name = name.removeprefix("heads/")
    sha = refs.get(name, name)
    if sha not in commits:
        fail(404, "Not Found")
    return sha


def ref(name):
    return {"ref": "refs/heads/" + name, "object": {"type": "commit", "sha": refs[name]}}


def branch(name):
    return {"name": name, "commit": {"sha": refs[name]}}


if method == "GET" and f"{method} {path}" in state["broken"]:
    fail(500, "Server Error")
if method == "GET":
    if m := re.fullmatch(r"git/ref/heads/(.+)", path):
        end(200, ref(m[1])) if m[1] in refs else fail(404, "Not Found")
    if m := re.fullmatch(r"git/(?:matching-)?refs/heads/?(.*)", path):
        end(200, [ref(n) for n in sorted(refs) if n.startswith(m[1])])
    if path == "branches":
        page, size = int(query.get("page", 1)), int(query.get("per_page", 30))
        names = sorted(refs) if "--paginate" in args else sorted(refs)[(page - 1) * size:page * size]
        end(200, [branch(n) for n in names])
    if m := re.fullmatch(r"branches/(.+)", path):
        end(200, branch(m[1])) if m[1] in refs else fail(404, "Branch not found")
    if m := re.fullmatch(r"commits/([0-9a-f]{40})/branches-where-head", path):
        end(200, [branch(n) for n in sorted(refs) if refs[n] == m[1]])
    if m := re.fullmatch(r"(git/)?commits/(.+)", path):
        sha = sha_of(m[2])
        tree, parents = {"sha": commits[sha]["tree"]}, [{"sha": p} for p in commits[sha]["parents"]]
        body = {"sha": sha, "parents": parents}
        body.update({"tree": tree} if m[1] else {"commit": {"tree": tree}})
        end(200, body)
    if m := re.fullmatch(r"compare/(.+?)\\.\\.\\.(.+)", path):
        base, head = sha_of(m[1]), sha_of(m[2])
        ours, theirs = history(head), history(base)
        ahead, behind = len(ours - theirs), len(theirs - ours)
        word = "diverged" if ahead and behind else "ahead" if ahead else "behind" if behind else "identical"
        shared = max(ours & theirs, key=lambda s: len(history(s)), default=None)
        end(200, {"status": word, "ahead_by": ahead, "behind_by": behind, "total_commits": ahead,
                  "merge_base_commit": {"sha": shared}})
    if re.fullmatch(r"actions/(workflows/try\\.yml/)?runs", path):
        runs = [r for r in state["runs"]
                if query.get("branch", r["head_branch"]) == r["head_branch"]
                and query.get("head_sha", r["head_sha"]) == r["head_sha"]
                and query.get("event", r["event"]) == r["event"]
                and query.get("status", r["status"]) in (r["status"], r["conclusion"])]
        end(200, {"total_count": len(runs), "workflow_runs": runs})
if method == "POST" and path == "git/refs":
    name, sha = fields.get("ref", "").removeprefix("refs/heads/"), fields.get("sha")
    if not fields.get("ref", "").startswith("refs/heads/") or sha not in commits:
        fail(422, "Validation Failed")
    if state["refuse_create"]:
        fail(403, "Resource not accessible by integration")
    if name in refs:
        fail(422, "Reference already exists")
    if not state["create_lost"]:
        refs[name] = sha
    end(201, {"ref": fields["ref"], "object": {"type": "commit", "sha": sha}})
if method == "DELETE" and (m := re.fullmatch(r"git/refs/heads/(.+)", path)):
    if state["refuse_delete"]:
        fail(403, "Resource not accessible by integration")
    if state["other_run_deletes_first"]:
        refs.pop(m[1], None)
    if m[1] not in refs:
        fail(422, "Reference does not exist")
    del refs[m[1]]
    end(204, None)
unserved()
'''

_TRY = "tmp-run-abc1234-99"
# The made-up history: A is below main's head B. F heads a feature branch and stands on no other.
_A, _B, _F, _HEAD, _LOOSE, _OTHER = (digit * 40 for digit in "abf123")


def _cleanup_cases(checks: Checks, script: str, temp: Path) -> None:
    """Every case of the step, each on a fresh stand-in repository."""
    tools = temp / "bin"
    tools.mkdir()
    (tools / "gh").write_text(f"#!{sys.executable}\n{_STAND_IN_GH}", "utf-8")
    (tools / "gh").chmod(0o755)
    state_path, summary = temp / "state.json", temp / "summary"

    def run(head=(("t-work",), (_B,)), *, branch=_TRY, at=_HEAD, extra=None, runs=(), under=False, **flags):
        (tree,), parents = head
        commits = {_A: {"tree": "t-a", "parents": []}, _B: {"tree": "t-b", "parents": [_A]},
                   _F: {"tree": "t-f", "parents": [_A]}, _LOOSE: {"tree": "t-loose", "parents": [_A]},
                   _OTHER: {"tree": "t-other", "parents": [_A]}, _HEAD: {"tree": tree, "parents": list(parents)}}
        if under:  # the commit at main's head is a child of the try's head
            commits[_LOOSE] = {"tree": "t-child", "parents": [_HEAD]}
        sibling = _TRY + "-2"
        refs = {"main": _B, "feature": _F, sibling: _OTHER, **({branch: at} if at else {}), **(extra or {})}
        done = {"id": 1, "status": "completed", "conclusion": "failure", "head_branch": branch, "head_sha": _HEAD,
                "event": "workflow_dispatch", "name": "try", "path": ".github/workflows/try.yml"}
        others = [{**done, "id": 3, "status": "in_progress", "conclusion": None, "head_branch": sibling}]
        others += [{**done, "id": 4 + n, "status": status, "conclusion": None} for n, status in enumerate(runs)]
        state = {"refs": refs, "commits": commits, "runs": [done, *others], "calls": [], "broken": [],
                 "refuse_create": False, "create_lost": False, "refuse_delete": False,
                 "other_run_deletes_first": False, "after_first_read": None, **flags}
        state_path.write_text(json.dumps(state), "utf-8")
        summary.write_text("", "utf-8")
        env = {**os.environ, "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}", "GH_TOKEN": "x", "GH_REPO": "o/r",
               "GITHUB_REPOSITORY": "o/r", "GITHUB_STEP_SUMMARY": str(summary), "STAND_IN": str(state_path),
               "HEAD_BRANCH": branch, "HEAD_SHA": _HEAD, "RUN_ID": "1"}
        ran = subprocess.run(["bash", "-e", "-c", script], cwd=temp, env=env, capture_output=True, text=True, timeout=60)
        return ran, json.loads(state_path.read_text("utf-8")), refs

    def writes(state):
        return [c for c in state["calls"] if c.get("method") not in (None, "GET")]

    def common(name, ran, state, branch=_TRY):
        said = (ran.stdout + ran.stderr)[-400:]
        checks.equal(ran.returncode, 0, f"try-cleanup, {name}: the step ends green [{said}]")
        checks.equal([c["unserved"] for c in state["calls"] if "unserved" in c], [],
                     f"try-cleanup, {name}: every gh call is one the stand-in serves")
        own = re.compile(rf"refs/heads/(archive/)?{re.escape(branch)}|refs/heads/archive/{re.escape(branch)}[^/]+")
        named = [c["fields"].get("ref", "") if c["method"] == "POST" else "refs/heads/" + c["path"].split("/heads/")[-1]
                 for c in writes(state)]
        checks.equal([ref for ref in named if not own.fullmatch(ref)], [],
                     f"try-cleanup, {name}: it writes to no branch but its own and the archive copy")
        checks.equal([c for c in writes(state) if c["method"] == "DELETE" and c["path"] != f"git/refs/heads/{branch}"], [],
                     f"try-cleanup, {name}: it deletes nothing but the try's own branch")

    def left(name, ran, state, before):
        common(name, ran, state)
        checks.equal(state["refs"].get(_TRY), before[_TRY], f"try-cleanup, {name}: the branch stays")
        checks.ok(any(line.startswith("::warning") and _TRY in line for line in ran.stdout.splitlines()),
                  f"try-cleanup, {name}: a warning names the branch left behind", ran.stdout[-300:])
        checks.ok(_TRY in summary.read_text("utf-8"), f"try-cleanup, {name}: the step summary names the branch left behind")

    def gone(name, ran, state):
        common(name, ran, state)
        checks.ok(_TRY not in state["refs"], f"try-cleanup, {name}: the branch is deleted", (ran.stdout + ran.stderr)[-300:])
        checks.ok("::warning" not in ran.stdout, f"try-cleanup, {name}: no warning for a branch it removed", ran.stdout[-300:])

    def no_copy(name, ran, state, before):
        gone(name, ran, state)
        checks.equal(state["refs"], {k: v for k, v in before.items() if k != _TRY},
                     f"try-cleanup, {name}: no archive copy is made")

    def archived(name, ran, state, copy=None):
        gone(name, ran, state)
        copies = [n for n, sha in state["refs"].items() if n.startswith("archive/" + _TRY) and sha == _HEAD]
        checks.ok(len(copies) == 1 and (copy is None or copies == [copy]),
                  f"try-cleanup, {name}: one archive copy holds the head", str(state["refs"]))
        if len(copies) != 1:
            return
        calls = [c for c in state["calls"] if "method" in c]
        cut = next((n for n, c in enumerate(calls) if c["method"] == "DELETE"), 0)
        made = next((n for n, c in enumerate(calls)
                     if c["method"] == "POST" and c["fields"].get("ref") == "refs/heads/" + copies[0]
                     and c["status"] == 201), -1)
        read = [n for n, c in enumerate(calls) if c["method"] == "GET" and c["status"] == 200 and n > made
                and c["path"].endswith(("heads/" + copies[0], "branches/" + copies[0]))]
        checks.ok(bool(read) and read[0] < cut, f"try-cleanup, {name}: the archive copy is read back, then the delete",
                  str([f"{c['method']} {c['path']}" for c in calls]))

    ran, state, before = run(at=None)
    common("the branch is gone already", ran, state)
    checks.equal(writes(state), [], "try-cleanup, the branch is gone already: nothing is written")

    for status in ("queued", "in_progress"):
        ran, state, before = run(runs=(status,))
        left(f"another try run is {status}", ran, state, before)

    ran, state, before = run(at=_LOOSE)
    left("someone pushed again", ran, state, before)

    ran, state, before = run(after_first_read=_LOOSE)
    left("the branch moves after the first read of it", ran, state, {**before, _TRY: _LOOSE})
    checks.equal([c for c in writes(state) if c["method"] == "DELETE"], [],
                 "try-cleanup, the branch moves after the first read of it: no delete is tried")

    ran, state, before = run(after_first_read="")
    common("the branch vanishes after the first read of it", ran, state)
    checks.ok("::warning" not in ran.stdout and _TRY not in state["refs"],
              "try-cleanup, the branch vanishes after the first read of it: the step ends quietly", ran.stdout[-300:])
    checks.equal([c for c in writes(state) if c["method"] == "DELETE"], [],
                 "try-cleanup, the branch vanishes after the first read of it: no delete is tried")

    empty_on_main, empty_on_feature = (("t-b",), (_B,)), (("t-f",), (_F,))
    for name, kwargs in (
        ("the head is main's head", {"extra": {"main": _HEAD}}),
        ("the head is under main's head", {"extra": {"main": _LOOSE}, "under": True}),
        ("the head is a feature branch's head", {"extra": {"feature": _HEAD}}),
        ("an empty throwaway commit on main", {"head": empty_on_main}),
        ("an empty throwaway commit on a feature branch's head", {"head": empty_on_feature}),
    ):
        ran, state, before = run(**kwargs)
        no_copy(name, ran, state, before)

    for name, kwargs in (
        ("a commit with work", {}),
        ("a commit held only by another tmp-run branch", {"extra": {_TRY + "-2": _HEAD}}),
        ("an empty commit on a parent that stands nowhere", {"head": (("t-loose",), (_LOOSE,)),
                                                            "extra": {_TRY + "-2": _OTHER}}),
        ("a one-parent commit that changes the tree", {"head": (("t-new",), (_B,))}),
        ("a merge commit with its first parent's tree", {"head": (("t-b",), (_B, _LOOSE))}),
    ):
        ran, state, _ = run(**kwargs)
        archived(name, ran, state, "archive/" + _TRY)

    taken = "archive/" + _TRY
    ran, state, _ = run(extra={taken: _HEAD})
    gone("the archive name is taken at the same commit", ran, state)
    checks.equal((state["refs"].get(taken), [n for n in state["refs"] if n.startswith(taken)]), (_HEAD, [taken]),
                 "try-cleanup, the archive name is taken at the same commit: the copy is used as it is")

    ran, state, _ = run(extra={taken: _OTHER})
    archived("the archive name is taken at another commit", ran, state)
    checks.equal(state["refs"].get(taken), _OTHER,
                 "try-cleanup, the archive name is taken at another commit: the older copy is untouched")

    for name, flag in (("GitHub refuses the archive ref", "refuse_create"),
                       ("the archive ref reads back absent", "create_lost"),
                       ("GitHub refuses the delete", "refuse_delete")):
        ran, state, before = run(**{flag: True})
        left(name, ran, state, before)
        if flag != "refuse_delete":
            checks.equal([c for c in writes(state) if c["method"] == "DELETE"], [],
                         f"try-cleanup, {name}: no delete is tried")

    ran, state, _ = run(other_run_deletes_first=True)
    common("the other run deletes first", ran, state)

    # Each read of a passing run, failed in turn.
    for kind, kwargs in (("work", {}), ("empty", {"head": empty_on_main})):
        _, state, _ = run(**kwargs)
        reads = sorted({f"GET {c['path']}" for c in state["calls"] if c.get("method") == "GET"})
        checks.ok(bool(reads), f"try-cleanup, {kind} commit: (control) the step reads GitHub")
        for read in reads:
            ran, state, before = run(broken=[read], **kwargs)
            left(f"{kind} commit, `{read}` fails", ran, state, before)

    for bad in ("main", "feature", "archive/" + _TRY, "tmp-run-", "tmp-run-a/b", "tmp-run-a b",
                "tmp-run-$(touch pwned)", "tmp-run-a;id", "tmp-run-a\nmain"):
        ran, state, _ = run(branch=bad)
        common(f"the name {bad!r}", ran, state, bad)
        checks.equal(writes(state), [], f"try-cleanup, the name {bad!r}: nothing is written")
    checks.ok(not (temp / "pwned").exists(), "try-cleanup: a branch name is never run as code")


def check_try_cleanup_removes_only_its_own_branch(checks: Checks) -> None:
    """The step of `try-cleanup.yml`, run as written under `bash -e`, against a stand-in `gh` that holds a few refs,
    commits and runs. It reads the finished run as `HEAD_BRANCH`, `HEAD_SHA` and `RUN_ID`, and the repository as
    `GH_REPO` or `GITHUB_REPOSITORY`."""
    if not (shutil.which("jq") and shutil.which("bash")):
        checks.skip("t7-try-cleanup-no-jq", "no jq or no bash here, so the clean-up step cannot run")
        return
    flow = Path(__file__).resolve().parents[3] / ".github/workflows/try-cleanup.yml"
    checks.ok(flow.is_file(), "try-cleanup: .github/workflows/try-cleanup.yml exists")
    if not flow.is_file():
        return
    text = "\n".join(line for line in flow.read_text("utf-8").splitlines() if not line.lstrip().startswith("#"))
    checks.ok(bool(re.search(r"workflow_run:\s+workflows: (\[\s*'?\"?try'?\"?\s*\]|\n\s+- '?try'?)", text))
              and bool(re.search(r"types: (\[\s*completed\s*\]|\n\s+- completed)", text)),
              "try-cleanup: it starts when a run of `try` completes")
    checks.ok("\npermissions: {}\n" in text, "try-cleanup: the top level holds no permission")
    job = _job(text, "cleanup")
    granted = re.search(r"(?m)^    permissions:\n((?:      .*\n)+)", job + "\n")
    checks.equal(sorted(line.split("#")[0].strip() for line in granted.group(1).splitlines()) if granted else [],
                 ["actions: read", "contents: write"], "try-cleanup: the job's permissions")
    condition = job.split("\n    steps:")[0]
    for part in (r"workflow_run\.event == 'workflow_dispatch'",
                 r"workflow_run\.head_repository\.full_name == github\.repository",
                 r"startsWith\(github\.event\.workflow_run\.head_branch, 'tmp-run-'\)"):
        checks.ok(bool(re.search(part, condition)) and "||" not in condition, f"try-cleanup: the job's `if` holds {part}")
    for name, value in (("HEAD_BRANCH", "head_branch"), ("HEAD_SHA", "head_sha")):
        checks.ok(f"{name}: ${{{{ github.event.workflow_run.{value} }}}}" in job,
                  f"try-cleanup: {name} reaches the step through env")
    checks.ok("actions/checkout" not in text and "timeout-minutes" not in text,
              "try-cleanup: it checks out nothing and sets no time cap")
    script = _run_block(job)
    checks.ok("${{" not in script, "try-cleanup: no expression is pasted into the script")
    checks.ok("^tmp-run-[A-Za-z0-9._-]+$" in script, "try-cleanup: the script matches the name pattern itself")
    with tempfile.TemporaryDirectory() as temp:
        _cleanup_cases(checks, script, Path(temp))


CHECKS = (check_name_fold_one_home, check_terminal_states_from_store, check_exif_one_pixel_space,
          check_exif_verbatim_bytes_upright, check_exif_crop_refusal_path, check_set_fold_one_spelling,
          check_no_leftover_mutation_mark, check_mutation_run_needs_a_green_baseline,
          check_job_alarms_write_through_the_shared_issue_script, check_try_cleanup_removes_only_its_own_branch)
