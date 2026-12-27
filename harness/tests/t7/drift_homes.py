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
mutation anchors' check, a mutation run whose suite is red with no mutation counts no arm as killed, and the
dropped-start alarm does not comment while a run is still going.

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


# `gh` for the alarm's step: it answers from the JSON file `$ALARM_STATE`, through the step's own `--jq` filter, and
# writes each posted comment to `$ALARM_POSTED`. `date` answers both forms the step uses, since BSD `date` has no `-d`.
_GH = """#!{python}
import json, os, subprocess, sys
args = sys.argv[2:]
url = [a for a in args if a.startswith("repos/")][0]
state = json.load(open(os.environ["ALARM_STATE"]))
if "POST" in args:
    print(url, file=open(os.environ["ALARM_POSTED"], "a"))
    sys.exit(0)
if "/pulls?" in url:
    answer = state["pulls"]
elif f"/commits/{{state['sha']}}/check-runs?check_name=all-jobs-passed" in url:
    answer = {{"check_runs": state["check_runs"]}}
elif f"/actions/workflows/checks.yml/runs?head_sha={{state['sha']}}" in url:
    answer = {{"workflow_runs": state["runs"]}}
elif "/comments" in url:
    answer = state["comments"]
else:
    sys.exit("the stand-in knows no " + url)
query = args[args.index("--jq") + 1]
sys.exit(subprocess.run(["jq", "-r", query], input=json.dumps(answer), text=True).returncode)
"""
_DATE = """#!{python}
import datetime, sys, time
at = sys.argv[sys.argv.index("-d") + 1] if "-d" in sys.argv else None
print(int(datetime.datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp() if at else time.time()))
"""


def check_dropped_start_alarm_waits_for_an_open_run(checks: Checks) -> None:
    """The step of `.github/workflows/dropped-start-alarm.yml`, run as written against a stand-in `gh`. The rollup's check
    run is made only when the jobs before it end, so a head whose run is still going has none and is no dropped start."""
    if not (shutil.which("jq") and shutil.which("bash")):
        checks.skip("t7-dropped-start-no-jq", "no jq or no bash here, so the alarm's step cannot run")
        return
    root = Path(__file__).resolve().parents[3]
    text = (root / ".github/workflows/dropped-start-alarm.yml").read_text(encoding="utf-8")
    step = text.split("- name: Flag pull requests whose head has no check run\n", 1)[1].split("run: |\n", 1)[1]
    script = textwrap.dedent(step)
    sha = "a" * 40
    pull = {"number": 7, "draft": False, "updated_at": "2026-01-01T00:00:00Z", "head": {"sha": sha, "ref": "lane/x"}}
    going, ended = {"status": "in_progress", "conclusion": None}, {"status": "completed", "conclusion": "success"}
    waiting = {"status": "queued", "conclusion": None}
    cases = (
        ("a head with no run at all is flagged", {}, 1),
        ("a head whose run is in progress, with no rollup check yet, is not flagged", {"runs": [going]}, 0),
        ("nor is one whose run is queued", {"runs": [waiting]}, 0),
        ("a head whose run ended with a rollup check is not flagged", {"runs": [ended], "check_runs": [ended]}, 0),
        ("a head whose run ended with the rollup skipped is flagged",
         {"runs": [ended], "check_runs": [{"status": "completed", "conclusion": "skipped"}]}, 1),
        ("a draft is not flagged", {"pulls": [{**pull, "draft": True}]}, 0),
        ("a head already flagged gets no second comment", {"comments": [{"body": f"<!-- dropped-start-alarm:{sha} -->"}]}, 0),
    )
    with tempfile.TemporaryDirectory() as temp:
        tools = Path(temp) / "bin"
        tools.mkdir()
        for name, body in (("gh", _GH), ("date", _DATE)):
            (tools / name).write_text(body.format(python=sys.executable), encoding="utf-8")
            (tools / name).chmod(0o755)
        for label, given, want in cases:
            state, posted = Path(temp) / "state.json", Path(temp) / "posted"
            state.write_text(json.dumps({"sha": sha, "pulls": [pull], "check_runs": [], "runs": [], "comments": [], **given}), "utf-8")
            posted.write_text("", encoding="utf-8")
            env = {**os.environ, "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}", "REPO": "o/r",
                   "ALARM_STATE": str(state), "ALARM_POSTED": str(posted)}
            ran = subprocess.run(["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], env=env,
                                 capture_output=True, text=True, timeout=60)
            checks.ok(ran.returncode == 0, f"(scope) the step ran: {label}", ran.stderr[-300:])
            checks.equal(len(posted.read_text("utf-8").splitlines()), want, label)


CHECKS = (check_name_fold_one_home, check_terminal_states_from_store, check_exif_one_pixel_space,
          check_exif_verbatim_bytes_upright, check_exif_crop_refusal_path, check_set_fold_one_spelling,
          check_no_leftover_mutation_mark, check_mutation_run_needs_a_green_baseline,
          check_dropped_start_alarm_waits_for_an_open_run)
