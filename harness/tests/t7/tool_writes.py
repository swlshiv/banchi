"""T7 group: the small tools beside the app replace a file or a folder only with a whole new one.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.

Runs `scripts/demo-photos.py`, `scripts/demo-histories.py`, `scripts/catalog-refresh.py` and
`scripts/catalog-image-mirror.py` over throwaway folders only (D15, D295). Every network call is a
stand-in. A full disk is `harness/tests/home.py` `full_disk`.
`scripts/catalog-index-selftest.py` holds the index build.
"""

from __future__ import annotations

import contextlib
import errno
import hashlib
import http.client
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import types
from pathlib import Path
from unittest import mock

import envfile
from harness.tests import Checks
from harness.tests.home import full_disk, run_folder
from pipeline import pricehistory, tcgcsv
from store import photos
from store.session import Store

ROOT = Path(__file__).resolve().parents[3]


def _load(name: str):
    """One hyphenated script as a fresh module. Its paths are patched by each case."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_under_test", ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


def _ended(call):
    """`(exit code, exception)` of one run of a tool."""
    try:
        return call(), None
    except SystemExit as stop:
        return (stop.code if stop.code is not None else 0), None
    except Exception as caught:  # noqa: BLE001 a tool that raises is judged by the case
        return None, caught


def _tree(folder: Path) -> dict:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()}


# ---------------------------------------------------------------------------- demo photos


def _photo_store(source: Path, cards: int) -> list:
    """A store whose photographs are filed under each card's own name, with no `captures/` tree."""
    (source / "inventory").mkdir(parents=True)
    skus = [str(9000 + n) for n in range(cards)]
    with mock.patch.dict(os.environ, {"BANCHI_HOME": str(source)}):
        for n, sku in enumerate(skus):
            blob = b"\xff\xd8\xff" + hashlib.sha256(sku.encode()).digest()
            cid = hashlib.sha256(blob).hexdigest()
            photos.write(cid, blob, source)
            with Store().write() as snapshot:
                snapshot.inventory.allocate_capture(1, capture_id=f"c{n}", cid=cid, game="pokemon")
                card = snapshot.inventory.cards[f"1/{n + 1}"]
                card.name, card.sku = f"Card {n}", sku
    return skus


class _Picture:
    def save(self, path, *_args, **_kwargs):
        Path(path).write_bytes(b"new photograph")


def _run_demo_photos(work: Path, held: int, asked: int):
    """`(exit, error, old set, set after, store SKUs)` of one run over an old tracked set."""
    tool = _load("demo-photos")
    source, assets = work / "source", work / "demo-assets"
    skus = _photo_store(source, held)
    (assets / "photos").mkdir(parents=True)
    for n in range(3):
        (assets / "photos" / f"{n:04d}.jpg").write_bytes(b"old photograph %d" % n)
    (assets / "cards.json").write_text('[{"photo": "0000.jpg", "sku": "old"}]\n')
    before = _tree(assets)
    argv = ["demo-photos.py", "--source", str(source), "--count", str(asked)]
    with mock.patch.dict(os.environ), mock.patch.object(sys, "argv", argv), \
            mock.patch.multiple(tool, REPO_ROOT=work, ASSETS=assets, PHOTOS=assets / "photos",
                                MANIFEST=assets / "cards.json", fixture_rows=lambda: {},
                                carries_a_qr=lambda path: None, cropped=lambda path: _Picture()):
        code, error = _ended(tool.main)
    return code, error, before, _tree(assets), skus


def check_demo_photos_keeps_the_set(checks: Checks) -> None:
    checks.note("")
    checks.note("DEMO PHOTOS — reads the store's own photographs, and a short pick deletes nothing")
    with run_folder() as work:
        code, error, _before, after, skus = _run_demo_photos(work, held=3, asked=3)
        manifest = json.loads(after.get("cards.json", b"[]"))
        checks.equal(
            (error, code, sorted(e["sku"] for e in manifest), sorted(k for k in after if k.startswith("photos/"))),
            (None, 0, skus, [f"photos/{n:04d}.jpg" for n in range(3)]),
            "photographs filed under the card's name are found and written",
        )
    with run_folder() as work:
        code, error, before, after, _skus = _run_demo_photos(work, held=2, asked=5)
        checks.equal(sorted(after), sorted(before), "fewer photographs than asked: no tracked file is deleted or added")
        checks.ok(after == before, "fewer photographs than asked: the tracked set and its list are unchanged")
        checks.ok(code != 0 or error is not None, "fewer photographs than asked ends as a failure", f"exit {code!r}")


# ------------------------------------------------------------------------- demo histories


def _run_demo_histories(work: Path, fetch_json, market=None):
    """`(exit, error, output root, sku)` of one run dated after the one day already recorded."""
    tool = _load("demo-histories")
    sku = next(
        str(row[tcgcsv.SKU_COLUMN])
        for row in tcgcsv.read_export(ROOT / "fixtures" / "riftbound_export_untouched.csv").rows
        if row.get(tcgcsv.SKU_COLUMN)
    )
    manifest = work / "cards.json"
    manifest.write_text(json.dumps([{"sku": sku}]))
    out_root = work / "fixtures" / "demo-price-history"
    (out_root / "2098-01-01").mkdir(parents=True)
    with mock.patch.object(sys, "argv", ["demo-histories.py", "--date", "2099-01-01"]), \
            mock.patch.multiple(tool, REPO_ROOT=work, OUT_ROOT=out_root, MANIFEST=manifest), \
            mock.patch.object(envfile, "get_live", lambda name: "a-browser-agent"), \
            mock.patch.object(pricehistory, "fetch_json", fetch_json), \
            mock.patch.object(pricehistory, "Market", market or pricehistory.Market):
        code, error = _ended(tool.main)
    return code, error, out_root, sku


def check_demo_histories_with_nothing_read(checks: Checks) -> None:
    checks.note("")
    checks.note("DEMO HISTORIES — nothing read makes no dated folder; a read makes one")

    def refused(url, **_kwargs):
        raise pricehistory.Unreachable("no network")

    with run_folder() as work:
        code, error, out_root, _sku = _run_demo_histories(work, refused)
        checks.equal(
            sorted(p.name for p in out_root.iterdir()), ["2098-01-01"],
            "with nothing read no dated folder is made, so the last recording stays the newest",
        )
        checks.ok(code != 0 or error is not None, "with nothing read the run ends as a failure", f"exit {code!r}")

    held = {}

    class Answers:
        def __init__(self, fetcher=None, **_kwargs):
            self.fetcher = fetcher

        def readings_for_rows(self, rows, **_kwargs):
            held["sku"] = str(list(rows)[0][tcgcsv.SKU_COLUMN])
            self.fetcher("https://example.invalid/price/history/123/detailed?range=month")
            return {held["sku"]: types.SimpleNamespace(series=[1], product_id=123)}, {}

    def answer(url, **_kwargs):
        return {"count": 1, "result": [{"skuId": held["sku"], "buckets": []}]}

    with run_folder() as work:
        code, error, out_root, sku = _run_demo_histories(work, answer, Answers)
        index = out_root / "2099-01-01" / "index.json"
        checks.equal(
            (error, code, index.is_file() and sku in json.loads(index.read_text())["skus"]), (None, 0, True),
            "a run that read a history writes its dated folder",
        )


# ------------------------------------------------------------------------- catalog refresh


NEW_CATALOG = {"cards/en/new.json": b"[]", "sets/en.json": b"[2]", "UPSTREAM-README.md": b"new"}


@contextlib.contextmanager
def _refresh(work: Path):
    """The tool over a throwaway vendor folder, the upstream clone made on disk, and the system
    temporary folder a place of its own."""
    tool = _load("catalog-refresh")
    vendor = work / "vendor" / "pokemon-tcg-data"
    for rel, text in (("cards/en/old.json", "[]"), ("sets/en.json", "[1]"), ("UPSTREAM-README.md", "old"),
                      ("SNAPSHOT.json", "{}")):
        (vendor / rel).parent.mkdir(parents=True, exist_ok=True)
        (vendor / rel).write_text(text)

    # The upstream name is the tool's own: a root file named here as a string would make the harness
    # gate read this repo's copy of it (`scripts/guard-scope.py` `harness_subjects`).
    readme = next(src for src, dst in tool.COPY_ITEMS if dst == "UPSTREAM-README.md")

    def clone(dest: Path) -> str:
        for rel, text in (("cards/en/new.json", "[]"), ("sets/en.json", "[2]"), (readme, "new")):
            (dest / rel).parent.mkdir(parents=True, exist_ok=True)
            (dest / rel).write_text(text)
        return "f" * 40

    system_temp = work / "system-temp"
    system_temp.mkdir()
    with mock.patch.multiple(tool, VENDOR_DIR=vendor, SNAPSHOT_FILE=vendor / "SNAPSHOT.json", clone_upstream=clone), \
            mock.patch.object(tempfile, "tempdir", str(system_temp)):
        yield tool, vendor


def _without_snapshot(files_held: dict) -> dict:
    return {k: v for k, v in files_held.items() if k != "SNAPSHOT.json"}


def _killed_refresh(vendor: Path) -> Path:
    """One file of the working folder that a killed refresh leaves, holding the only old catalog."""
    left = vendor.parent / f".{vendor.name}-killed" / "old" / "sets" / "en.json"
    left.parent.mkdir(parents=True)
    left.write_text("[1]")
    return left


def check_catalog_refresh_replaces_the_folder_whole(checks: Checks) -> None:
    checks.note("")
    checks.note("CATALOG REFRESH — a failed write leaves a whole catalog, and the swap is a rename from beside")
    with run_folder() as work, _refresh(work) as (tool, vendor):
        before = _tree(vendor)

        def refusing(real, full=vendor):
            def copy(src, dst, *args, **kwargs):
                if full == Path(dst) or full in Path(dst).parents:
                    raise OSError(errno.ENOSPC, "No space left on device")
                return real(src, dst, *args, **kwargs)

            return copy

        with mock.patch.object(shutil, "copy2", refusing(shutil.copy2)), \
                mock.patch.object(shutil, "copytree", refusing(shutil.copytree)):
            _ended(lambda: tool.main([]))
        after = _tree(vendor) if vendor.is_dir() else {}
        checks.ok(
            after == before or (_without_snapshot(after) == NEW_CATALOG and "SNAPSHOT.json" in after),
            "a disk that fills while the catalog folder is written leaves a whole catalog, the old or the new",
            f"the folder holds {sorted(after)}",
        )

    with run_folder() as work, _refresh(work) as (tool, vendor):
        left = _killed_refresh(vendor)
        # The disk is full beside the catalog too, where the new folder is written, so the run fails.
        with mock.patch.object(shutil, "copy2", refusing(shutil.copy2, vendor.parent)), \
                mock.patch.object(shutil, "copytree", refusing(shutil.copytree, vendor.parent)):
            code, error = _ended(lambda: tool.main([]))
        checks.equal(
            (code != 0 or error is not None, left.is_file()), (True, True),
            "a failed refresh keeps the folder that a killed one left",
        )

    with run_folder() as work, _refresh(work) as (tool, vendor):
        left = _killed_refresh(vendor)
        code, error = _ended(lambda: tool.main(["--dry-run"]))
        checks.equal((error, code, left.is_file()), (None, 0, True), "a dry run keeps the folder that a killed one left")

    with run_folder() as work, _refresh(work) as (tool, vendor):
        _killed_refresh(vendor)
        moved_in = []

        def recording(real):
            def move(src, dst, *args, **kwargs):
                if Path(dst) == vendor:
                    moved_in.append(Path(src))
                return real(src, dst, *args, **kwargs)

            return move

        with mock.patch.object(os, "rename", recording(os.rename)), \
                mock.patch.object(os, "replace", recording(os.replace)):
            code, error = _ended(lambda: tool.main([]))
        checks.equal(
            (error, code, _without_snapshot(_tree(vendor)), sorted(p.name for p in vendor.parent.iterdir())),
            (None, 0, NEW_CATALOG, [vendor.name]),
            "a good run leaves the new catalog and nothing beside it, a killed run's folder included",
        )
        checks.ok(
            bool(moved_in) and all(vendor.parent in src.parents for src in moved_in),
            "the new folder is renamed into place from beside it, never from the system temporary folder",
            f"renamed onto the catalog folder from {[str(s) for s in moved_in]}",
        )


def check_git_ignores_what_a_stopped_catalog_run_leaves(checks: Checks) -> None:
    """The names are the ones the two tools use, and the patterns are this checkout's `.gitignore`,
    asked in a repository of its own."""
    checks.note("")
    checks.note("STOPPED CATALOG RUNS — git cannot add what a killed refresh or index build leaves")
    with run_folder() as work:
        working = []
        with _refresh(work) as (tool, vendor):
            clone = tool.clone_upstream

            def recording_clone(dest: Path) -> str:
                working.append(dest.parent)
                return clone(dest)

            with mock.patch.object(tool, "clone_upstream", recording_clone):
                _ended(lambda: tool.main([]))
        checks.equal([p.parent for p in working], [vendor.parent], "the refresh works in one folder beside the catalog")

        index = _load("catalog-index")
        built = work / "index-vendor"
        (built / "cards" / "en").mkdir(parents=True)
        (built / "sets").mkdir()
        (built / "sets" / "en.json").write_text('[{"id": "fx", "name": "Fx"}]')
        (built / "cards" / "en" / "fx.json").write_text("[]")
        moved, replace = [], os.replace

        def recording_replace(src, dst, *args, **kwargs):
            moved.append(Path(src))
            return replace(src, dst, *args, **kwargs)

        with mock.patch.object(os, "replace", recording_replace):
            index.build(built, built / index.DEFAULT_OUT.name)
        checks.equal(len(moved), 1, "the index build moves one new file into place")

        repo = work / "repo"
        repo.mkdir()
        shutil.copyfile(ROOT / ".gitignore", repo / ".gitignore")
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        subprocess.run(["git", "init", "--quiet", str(repo)], env=env, check=True)

        def ignored(path: Path) -> bool:
            asked = subprocess.run(
                ["git", "-C", str(repo), "-c", f"core.excludesFile={os.devnull}", "check-ignore", "-q",
                 path.as_posix()],
                env=env,
            )
            if asked.returncode not in (0, 1):
                raise RuntimeError(f"git check-ignore exited {asked.returncode}")
            return asked.returncode == 0

        catalog = index.DEFAULT_OUT.parent.relative_to(ROOT)
        checks.ok(
            bool(working) and ignored(catalog.parent / working[0].name / "old" / "sets" / "en.json"),
            "git ignores the working folder of a killed refresh",
        )
        for name in [f"{p.name}{tail}" for p in moved for tail in ("", "-journal")]:
            checks.ok(ignored(catalog / name), f"git ignores {name} from a killed index build")
        checks.ok(not ignored(catalog / "sets" / "en.json"), "git still takes the catalog's own files")


# ---------------------------------------------------------------------------- image mirror


class _Answer:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def read(self):
        if isinstance(self.body, BaseException):
            raise self.body
        return self.body


PICTURE = b"p" * 500


@contextlib.contextmanager
def _mirror(answers: dict):
    """The tool with each URL answering from `answers`: bytes, a raise on read, or `("open", raise)`."""
    tool = _load("catalog-image-mirror")
    asked = []

    def urlopen(request, **_kwargs):
        asked.append(request.full_url)
        answer = answers[request.full_url]
        if isinstance(answer, tuple):
            raise answer[1]
        return _Answer(answer)

    with mock.patch.object(tool.urllib.request, "urlopen", urlopen), \
            mock.patch.object(tool, "time", types.SimpleNamespace(sleep=lambda _s: None)):
        yield tool, asked


def _rows(*names):
    return [{"id": n, "url": f"https://example.invalid/{n}.png", "dest": f"{n}.png"} for n in names]


def check_image_mirror_writes_whole_files(checks: Checks) -> None:
    checks.note("")
    checks.note("IMAGE MIRROR — a full disk stops the run and leaves no cut picture and no cut state file")
    two = _rows("a", "b")
    with run_folder() as work, _mirror({row["url"]: PICTURE for row in two}) as (tool, asked):
        with full_disk(100):
            _stats, error = _ended(lambda: tool.fill(two, work))
        left = (work / "a.png").stat().st_size if (work / "a.png").exists() else None
        checks.equal((isinstance(error, OSError), len(asked)), (True, 1), "a full disk stops the run at the first picture")
        checks.equal(left, None, "a picture the disk cut short is not left under its own name, where a later run skips it")
        _ended(lambda: tool.fill(two, work))
        checks.equal(
            {p.name: len(p.read_bytes()) for p in work.glob("*.png")}, {"a.png": 500, "b.png": 500},
            "the next run holds each picture whole",
        )
    one = _rows("a")
    with run_folder() as work, _mirror({one[0]["url"]: PICTURE}) as (tool, _asked):
        state = work / ".mirror-state.json"
        state.write_text(json.dumps({f"held-{n}": {"status": 200, "bytes": 1} for n in range(80)}))
        with full_disk(1000):
            _ended(lambda: tool.fill(one, work))
        try:
            held = json.loads(state.read_text())
        except ValueError:
            held = None
        checks.ok(
            held is not None and "held-79" in held, "a full disk leaves the state file whole",
            f"the state file holds {state.stat().st_size} bytes",
        )
        _stats, error = _ended(lambda: tool.fill(one, work))
        checks.equal(error, None, "the next run reads the state file and ends")


def check_image_mirror_goes_on_past_a_slow_answer(checks: Checks) -> None:
    checks.note("")
    checks.note("IMAGE MIRROR — a slow or cut answer is counted and the rest is downloaded")
    four = _rows("silent", "slow", "cut", "good")
    answers = {
        four[0]["url"]: ("open", TimeoutError("timed out")),
        four[1]["url"]: TimeoutError("The read operation timed out"),
        four[2]["url"]: http.client.IncompleteRead(b"p" * 10, 490),
        four[3]["url"]: PICTURE,
    }
    with run_folder() as work, _mirror(answers) as (tool, _asked):
        stats, error = _ended(lambda: tool.fill(four, work))
        checks.equal(error, None, "one slow or cut answer does not end the run")
        checks.equal(
            (stats, sorted(p.name for p in work.glob("*.png"))),
            ({"skipped": 0, "downloaded": 1, "failed": 3}, ["good.png"]),
            "each slow or cut answer is counted as failed, and the rest is downloaded",
        )


CHECKS = (
    check_demo_photos_keeps_the_set,
    check_demo_histories_with_nothing_read,
    check_catalog_refresh_replaces_the_folder_whole,
    check_git_ignores_what_a_stopped_catalog_run_leaves,
    check_image_mirror_writes_whole_files,
    check_image_mirror_goes_on_past_a_slow_answer,
)
