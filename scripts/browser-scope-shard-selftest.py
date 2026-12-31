#!/usr/bin/env python3
"""`scripts/browser-scope.py`'s shard plan, on a narrowed run, on the CLI line and on the refreshed table.

Protects: A narrowed browser run is never slower or wider than whole-file packing, a spec that runs no test is never scheduled, and a comment opener never hides an import.
Governs: D136

WHAT THIS PROVES, on the plan the browser matrix reads (`plan_shards`, `shard`, `shard-refresh`):
- A narrowed run costs no more than `pack_shards` costs, in the slowest shard and in runners started.
  `plan_shards` takes its cut threshold from the mean of the specs it is handed, so a short list makes every
  file "heavy". Each case here narrows the real spec table and compares the plan with whole-file packing.
- A spec that declares one test is never cut: `--shard=2/2` of one test runs nothing.
- The CLI line ends in `--shard=I/N` for a half and only for a half. Playwright cuts every file a run names,
  so a flag on a whole-file leg, or a missing flag on a half, changes what runs.
- `shard-refresh` gives a file that appears once whole and once as halves its whole-file time.
- `shard-refresh` over a run with a shard's file absent names what is missing, keeps the old time of a spec
  it has no whole measurement for, and never takes one half as a whole file's time.
- `shard-refresh` takes no time from a file whose `status` is not `passed`, and names it as missing.
- `draft_shards` gives one `{"specs": "tests/... tests/...", "shard": ""}` per runner, six at most. A spec heavier
  than a shard's mean of the whole table runs alone, as parts `1/N` to `N/N`, and never more parts than the tests it
  declares. Every other spec runs once, whole. With no `checks.yml` there is no shard count, so nothing is cut.
- `draft-shards` picks the specs a diff adds or changes, writes them to GITHUB_OUTPUT, and exits 1 with no
  `shards=` line when git cannot make the diff.
- `file_imports` reads an import that follows a `/*` held by a `//` comment, a string or a template literal.

WHY THIS IS A FILE OF ITS OWN. The in-file `selftest` of `browser-scope.py` (a 70 s run) holds the older plan
cases, and a test-author cannot edit that product file. This file loads the script beside it, so a checkout
tests its own copy. It has no caller in `make` yet: wiring it is a builder's step (Makefile target, `scripts/checks.py` row,
`docs/map/scripts.md` line, `docs/TESTS.md` via `make tests-page ARGS=--write`).

    python3 scripts/browser-scope-shard-selftest.py
"""
from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import List, Tuple

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from harness.tests.home import run_folder  # noqa: E402

_SPEC = importlib.util.spec_from_file_location(
    "browser_scope_under_test", Path(__file__).resolve().parent / "browser-scope.py")
bs = importlib.util.module_from_spec(_SPEC)
sys.modules[_SPEC.name] = bs
_SPEC.loader.exec_module(bs)

SHARDS = 12  # the browser matrix `checks.yml` starts
FAILURES: List[str] = []

#: `test(`, `test.skip(` and `test.describe(` at the start of a line. Counting a describe too only
#: makes a file look larger, which keeps a one-test candidate honest.
_DECLARES = re.compile(r"^\s*test(?:\.\w+)*\(", re.MULTILINE)
#: A loop or a `.map(` may declare tests in a body that the line count cannot see.
_LOOPS = re.compile(r"\bfor\s*\(|\.forEach\(|\.map\(")


def ok(condition: bool, label: str) -> None:
    print(f"{'  ok  ' if condition else 'FAIL  '} {label}")
    if not condition:
        FAILURES.append(label)


def declared(spec: str) -> Tuple[int, bool]:
    """`(test declarations, has a loop)` read from the spec's own text."""
    text = (bs.ROOT / spec).read_text(encoding="utf-8")
    return len(_DECLARES.findall(text)), bool(_LOOPS.search(text))


def runners(plan) -> int:
    return sum(1 for p in plan if p.specs)


def pack_runners(bins) -> int:
    return sum(1 for b in bins if b[1])


def slowest_pack(specs, times) -> float:
    return max(b[0] for b in bs.pack_shards(specs, SHARDS, times))


def named(specs, *names):
    return [s for s in specs if Path(s).name in names]


def cli_legs(*spec_args: str) -> List[Tuple[int, str]]:
    """Each leg's exit code and printed line, from `browser-scope.py shard I N`, in leg order."""
    legs = []
    for n in range(1, SHARDS + 1):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = bs.main(["shard", str(n), str(SHARDS), *spec_args])
        legs.append((rc, out.getvalue().strip()))
    return legs


def narrowed_slowest_and_runners(times, specs) -> None:
    print("\na narrowed run costs no more than whole-file packing")
    full = bs.plan_shards(specs, SHARDS, times)
    ok(max(p.load for p in full) <= slowest_pack(specs, times),
       "control: on the full suite the plan's slowest shard is no slower than whole-file packing")
    ok(runners(full) <= pack_runners(bs.pack_shards(specs, SHARDS, times)),
       "control: on the full suite the plan starts no more runners than whole-file packing")
    ok(not any(p.specs for p in bs.plan_shards([], SHARDS, times)),
       "control: an empty list plans no spec")

    narrow = [s for s in specs if Path(s).name not in ("pricing.spec.ts", "inventory.spec.ts")]
    ok(len(specs) - len(narrow) == 2,
       f"scope: the narrowed list is the table less pricing and inventory ({len(narrow)} of {len(specs)} specs)")
    plan_slowest = max(p.load for p in bs.plan_shards(narrow, SHARDS, times))
    ok(plan_slowest <= slowest_pack(narrow, times),
       f"{len(narrow)} specs: the plan's slowest shard {plan_slowest:.0f}s is no slower than "
       f"whole-file packing's {slowest_pack(narrow, times):.0f}s")

    few = named(specs, "brand.spec.ts", "cursor.spec.ts", "scaffold.spec.ts")
    ok(len(few) == 3, "scope: brand, cursor and scaffold are three specs of the table")
    started = runners(bs.plan_shards(few, SHARDS, times))
    whole = pack_runners(bs.pack_shards(few, SHARDS, times))
    ok(started <= whole,
       f"a narrowed run of {len(few)} files starts {started} runners; whole-file packing starts {whole}")


def one_test_specs(times, specs) -> None:
    print("\na spec that declares one test is never cut")
    solo = [s for s in specs if declared(s) == (1, False)]
    ok(bool(solo), "scope: the table holds a spec that declares one test and no loop")
    tests_in = {s: declared(s)[0] for s in specs}
    many = max((s for s in specs if s not in solo), key=lambda s: (tests_in[s], s))
    ok(tests_in[many] >= 2, f"scope: {Path(many).name} declares {tests_in[many]} tests, so a half of it has tests to run")

    boosted = {**times, Path(many).name: 3000.0}
    plan = bs.plan_shards(specs, SHARDS, boosted)
    ok(bs.spec_cost(specs, boosted)[many] > sum(bs.spec_cost(specs, boosted).values()) / SHARDS,
       "scope: the boosted multi-test spec costs more than a shard's mean, so the cut condition is met")
    ok(sorted(p.part for p in plan if many in p.specs) == [(1, 2), (2, 2)],
       "control: a heavy spec that declares several tests is still cut into halves 1/2 and 2/2")

    # a one-test spec made heavier than the mean: it cannot be split, and its second half runs 0 tests
    twice = []
    for spec in solo:
        heavy = {**times, Path(spec).name: 3000.0}
        ok(bs.spec_cost(specs, heavy)[spec] > sum(bs.spec_cost(specs, heavy).values()) / SHARDS,
           f"scope: {Path(spec).name} is timed above a shard's mean, so the cut condition is met")
        if sum(1 for p in bs.plan_shards(specs, SHARDS, heavy) if spec in p.specs) != 1:
            twice.append(Path(spec).name)
    ok(bool(solo) and not twice, f"a heavy one-test spec is scheduled once, not as a second half that runs no test: {twice or 'none'}")

    alone = [Path(s).name for s in solo if sum(1 for p in bs.plan_shards([s], SHARDS, times) if s in p.specs) != 1]
    ok(bool(solo) and not alone, f"a narrowed run of one one-test spec schedules it once: {alone or 'none'}")


def cli_line(times, specs) -> None:
    print("\nthe shard line carries `--shard=I/N` for a half, and for a half only")
    legs = cli_legs()
    ok(len(legs) == SHARDS and all(rc == 0 for rc, _ in legs), f"scope: the CLI answers {SHARDS} legs, each with exit 0")
    ok({tok for _, line in legs for tok in line.split() if not tok.startswith("--")} == set(specs),
       "scope: the legs between them name every spec")
    pricing = sorted(line for _, line in legs if "app/tests/pricing.spec.ts" in line.split())
    ok(len(pricing) == 2, f"scope: pricing is cut across two legs ({len(pricing)} name it)")
    ok(pricing == ["app/tests/pricing.spec.ts --shard=1/2", "app/tests/pricing.spec.ts --shard=2/2"],
       f"the two pricing legs end in --shard=1/2 and --shard=2/2, and name nothing else: {pricing}")
    halves = sum(1 for p in bs.plan_shards(specs, SHARDS, times) if p.part)
    flagged = sum(1 for _, line in legs if "--shard" in line)
    ok(flagged == halves, f"{flagged} legs carry --shard; the plan has {halves} halves, and a whole-file leg has no flag")


def refresh_table() -> None:
    print("\nshard-refresh keeps a whole file's time when a run listed it whole and another listed halves")
    # two runs: every other spec is listed twice, and pricing once whole (before the cut) and as two halves (after)
    for label, seen in (("whole first", [1100.0, 560.0, 540.0]), ("halves first", [560.0, 540.0, 1100.0])):
        total = bs._refresh_total({"a": [10.0, 12.0], "b": [1.0, 3.0], "c": [7.0, 9.0], "pricing": seen})
        ok(total["a"] == 11.0 and total["b"] == 2.0 and total["c"] == 8.0,
           f"scope ({label}): two runs, and a file listed twice keeps its median")
        ok(abs(total["pricing"] - 1100.0) <= 55.0,
           f"({label}) occurrences {seen} give the whole-file time near 1100, got {total['pricing']:.0f}")
    both_cut = bs._refresh_total({"a": [10.0, 12.0], "pricing": [500.0, 560.0, 520.0, 540.0]})
    ok(both_cut["pricing"] == 1060.0, "control: a file cut in both runs sums its halves and averages the runs")


def refresh_missing(specs) -> None:
    """`shard-refresh --write` over the files of a run, laid out as `gh run download` leaves them
    (`<run>/design-check-times-N/design-check.json`), with one shard's file absent."""
    print("\nshard-refresh says what a run did not deliver, and takes no wrong time from the rest")
    pricing, new = "app/tests/pricing.spec.ts", "app/tests/brand.spec.ts"
    old = {Path(s).name: 10.0 for s in specs if s != new}
    old[Path(pricing).name] = 1000.0
    plan = bs.plan_shards(specs, SHARDS, old)
    halves = [n for n, p in enumerate(plan, 1) if p.part]
    ok(len(halves) == 2 and [plan[n - 1].specs for n in halves] == [[pricing]] * 2 and new in specs,
       "scope: the plan cuts pricing alone into two halves, and one spec has no old time")
    lost = next(n for n, p in enumerate(plan, 1) if new in p.specs)
    lost_names = sorted(Path(s).name for s in plan[lost - 1].specs)
    ok(len(lost_names) > 1 and lost not in halves, "scope: the lost whole-file shard also holds timed specs")

    def run_files(folder: Path, without: int = 0, unpassed: int = 0, status: str = "") -> List[str]:
        """One run's files. Shard `unpassed` holds inflated times under `status`; "" omits the field."""
        files = []
        for n, leg in enumerate(plan, 1):
            if n == without:
                continue
            secs = {Path(s).name: 20.0 for s in leg.specs}
            if leg.part:
                secs = {Path(pricing).name: 560.0 if leg.part[0] == 1 else 540.0}
            body = {"status": "passed", "fileSeconds": secs}
            if n == unpassed:
                body = {"status": status, "fileSeconds": {name: 999.0 for name in secs}}
                if not status:
                    del body["status"]
            path = folder / f"design-check-times-{n}" / "design-check.json"
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps(body), encoding="utf-8")
            files.append(str(path))
        return files

    saved = bs.SPEC_TIMES
    with run_folder() as folder:
        def refresh(files: List[str]) -> Tuple[dict, str]:
            bs.SPEC_TIMES = folder / "times.json"
            bs.SPEC_TIMES.write_text(json.dumps(old), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                bs.main(["shard-refresh", *files, "--write"])
            return json.loads(bs.SPEC_TIMES.read_text(encoding="utf-8")), out.getvalue()

        try:
            every = {Path(s).name: 20.0 for s in specs}
            every[Path(pricing).name] = 1100.0
            table, out = refresh(run_files(folder / "all"))
            ok(table == every and "missing" not in out.lower(),
               f"control: with every shard the table is the measured one and nothing is missing: {out!r}")

            table, out = refresh(run_files(folder / "no-shard", without=lost))
            kept = {name: old.get(name) for name in lost_names}
            ok({name: table.get(name) for name in lost_names} == kept,
               f"missing shard: its specs keep the old time, and the untimed one stays absent: "
               f"{ {name: table.get(name) for name in lost_names} } != {kept}")
            ok("missing" in out.lower() and all(name in out for name in lost_names),
               f"missing shard: the output says `missing` and names each spec with no time: {out!r}")

            # the reporter writes `fileSeconds` whatever its `status`, and every file that holds
            # `fileSeconds` holds a `status` too, so a file without one is not a finished run
            for status in ("failed", "timedout", "interrupted", ""):
                label = status or "no status"
                table, out = refresh(run_files(folder / f"bad-{label}", unpassed=lost, status=status))
                got = {name: table.get(name) for name in lost_names}
                ok(got == kept, f"{label} shard: no time is taken from it: {got} != {kept}")
                ok("missing" in out.lower() and all(name in out for name in lost_names)
                   and (f"shard(s) {lost} " in out or f"design-check-times-{lost}" in out),
                   f"{label} shard: the output names it as missing, with its specs: {out!r}")

            loose = []
            for stem, status, name, secs in (("good", "passed", pricing, 1100.0), ("bad", "failed", new, 999.0)):
                path = folder / "loose" / stem / "design-check.json"
                path.parent.mkdir(parents=True)
                path.write_text(json.dumps({"status": status, "fileSeconds": {Path(name).name: secs}}),
                                encoding="utf-8")
                loose.append(str(path))
            table, out = refresh(loose)
            ok(table.get(Path(pricing).name) == 1100.0 and Path(new).name not in table,
               f"loose files: the passed one is timed and the failed one is not: "
               f"{table.get(Path(pricing).name)}, {table.get(Path(new).name)}")

            table, out = refresh(run_files(folder / "no-half", without=halves[1]))
            ok(table.get(Path(pricing).name) == 1000.0,
               f"missing half: one half is not the file's time, the old 1000 stays: {table.get(Path(pricing).name)}")
            ok("missing" in out.lower() and "half" in out.lower() and Path(pricing).name in out,
               f"missing half: the output names the file whose half is missing: {out!r}")

            table, out = refresh(run_files(folder / "whole-run") + run_files(folder / "half-run", without=halves[0]))
            ok(table.get(Path(pricing).name) == 1100.0,
               f"two runs, one with a lost half: the time comes from the whole run, 1100: {table.get(Path(pricing).name)}")
            ok("missing" in out.lower() and Path(pricing).name in out,
               f"two runs, one with a lost half: the output still says what is missing: {out!r}")
        finally:
            bs.SPEC_TIMES = saved


def entries(groups) -> List[Tuple[List[str], str]]:
    """`(spec paths, shard)` of each runner of a draft. A bare string is a runner of whole files."""
    return [((g if isinstance(g, str) else g["specs"]).split(), "" if isinstance(g, str) else g["shard"])
            for g in groups]


def parts_of(plan: List[Tuple[List[str], str]], spec: str) -> Tuple[int, bool]:
    """`(N, clean)` for one spec of a draft's plan: the runners that name it, and whether each holds it
    alone and they carry `1/N` to `N/N` once each (one runner carries no shard)."""
    mine = [(files, shard) for files, shard in plan if spec[len("app/"):] in files]
    n = len(mine)
    if n == 1:
        return n, mine[0][1] == ""
    return n, (all(files == [spec[len("app/"):]] for files, _ in mine)
               and sorted(shard for _, shard in mine) == sorted(f"{i}/{n}" for i in range(1, n + 1)))


def draft_parts(table, specs) -> None:
    print("\na draft runs a heavy spec in parts, each part alone on a runner")
    mean = sum(table.values()) / SHARDS
    pricing, inventory = "app/tests/pricing.spec.ts", "app/tests/inventory.spec.ts"
    ok(all(table[Path(s).name] > mean and declared(s)[0] > 6 for s in (pricing, inventory)),
       f"scope: pricing and inventory each cost more than a shard's mean ({mean:.0f}s) and declare many tests")
    small = [s for s in specs if table.get(Path(s).name, mean) < 100 and declared(s)[0] >= 2][:4]
    ok(len(small) == 4, f"scope: four small specs of the table: {small}")

    groups = bs.draft_shards([pricing], table)
    n, clean = parts_of(entries(groups), pricing)
    ok(3 <= n <= 6 and len(groups) == n and clean,
       f"a draft that edits pricing alone runs it in three or more parts, 1/N to N/N, alone: {groups}")

    groups = bs.draft_shards([pricing, *small], table)
    plan = entries(groups)
    n, clean = parts_of(plan, pricing)
    ok(n >= 3 and clean and len(plan) <= 6 and all(parts_of(plan, s) == (1, True) for s in small),
       f"pricing beside four small specs: it runs in parts, each other spec once and whole, six runners at most: {groups}")

    groups = bs.draft_shards([pricing, inventory, *small[:2]], table)
    plan = entries(groups)
    cut = [parts_of(plan, s) for s in (pricing, inventory)]
    ok(len(plan) <= 6 and all(n >= 2 and clean for n, clean in cut)
       and all(parts_of(plan, s) == (1, True) for s in small[:2]),
       f"two heavy specs are both cut and stay within six runners: {groups}")

    # a new spec is a spec file with no row yet: a small spec of the table with its row taken out
    fresh = [s for s in specs if table.get(Path(s).name, mean) < 100 and declared(s)[0] >= 2]
    first, last = min(fresh), max(fresh)
    ok(first < inventory < pricing < last and all(Path(s).name in table for s in (first, last)),
       f"scope: one small spec sorts before the heavy files and one after: {first}, {last}")
    for heavies, new, where in (([pricing], first, "sorts before it"), ([pricing], last, "sorts after it"),
                                ([pricing, inventory], first, "sorts before them"),
                                ([pricing, inventory], last, "sorts after them")):
        untimed = {name: secs for name, secs in table.items() if name != Path(new).name}
        groups = bs.draft_shards([*heavies, new], untimed)
        plan = entries(groups)
        cut = [parts_of(plan, s) for s in heavies]
        label = " and ".join(Path(s).name for s in heavies)
        ok(len(plan) <= 6 and all(n >= 2 and clean for n, clean in cut) and parts_of(plan, new) == (1, True),
           f"beside a new untimed spec that {where}, {label}: still cut, the new spec once and whole, "
           f"six runners at most: {groups}")

    two = next((s for s in specs if declared(s) == (2, False)), "")
    ok(bool(two), "scope: the table holds a spec that declares two tests and no loop")
    groups = bs.draft_shards([two], {**table, Path(two).name: 100000.0})
    ok(parts_of(entries(groups), two) == (2, True) and len(groups) == 2,
       f"a spec of two tests is cut into two parts at most, so no part is empty: {groups}")

    solo = next((s for s in specs if declared(s) == (1, False)), "")
    ok(bool(solo), "scope: the table holds a spec that declares one test and no loop")
    groups = bs.draft_shards([solo], {**table, Path(solo).name: 3000.0})
    ok(entries(groups) == [([solo[len("app/"):]], "")], f"control: a heavy spec of one test is never cut: {groups}")

    light = [s for s in specs if table.get(Path(s).name, mean) <= mean][:9]
    ok(len(light) == 9, "scope: nine specs that cost less than a shard's mean")
    groups = bs.draft_shards(light, table)
    packed = [(sorted(s[len("app/"):] for s in files), "") for _, files in bs.pack_shards(light, 6, table) if files]
    ok(entries(groups) == packed, f"control: a draft with no heavy spec plans as whole-file packing: {groups}")
    ok(bool(groups) and all(isinstance(g, dict) and sorted(g) == ["shard", "specs"] for g in groups),
       f"each runner of a draft is its `specs` and its `shard`: {groups}")


def draft_shard_count() -> None:
    print("\nthe threshold comes from the shard count of `checks.yml`, and with none nothing is cut")
    saved = bs.ROOT
    heavy, times = "app/tests/a.spec.ts", {"a.spec.ts": 3000.0, "b.spec.ts": 1.0}
    with run_folder() as folder:
        try:
            bs.ROOT = folder
            (folder / "app" / "tests").mkdir(parents=True)
            (folder / heavy).write_text("test('one', f)\ntest('two', f)\n", encoding="utf-8")
            groups = bs.draft_shards([heavy], times)
            ok(entries(groups) == [(["tests/a.spec.ts"], "")],
               f"control: with no checks.yml a heavy spec runs whole and nothing crashes: {groups}")
            (folder / ".github" / "workflows").mkdir(parents=True)
            (folder / ".github" / "workflows" / "checks.yml").write_text(
                "        shard: [1,2,3,4,5,6,7,8,9,10,11,12]\n", encoding="utf-8")
            groups = bs.draft_shards([heavy], times)
            ok(parts_of(entries(groups), heavy) == (2, True),
               f"with a checks.yml of twelve shards the same spec runs in two parts: {groups}")

            whole = [(["tests/a.spec.ts"], "")]
            for what, body in (("a loop", "  for (const w of WIDTHS) {\n    await f(w)\n  }\n"),
                               ("a `test.skip(` line with no title", "  test.skip(!wide, 'narrow')\n")):
                (folder / heavy).write_text("test('one', async () => {\n" + body + "})\n", encoding="utf-8")
                groups = bs.draft_shards([heavy], times)
                ok(entries(groups) == whole,
                   f"a heavy spec of one test with {what} inside its body is one part, never cut: {groups}")
            (folder / heavy).write_text("for (const w of WIDTHS) {\n  test(`at ${w}`, f)\n}\n", encoding="utf-8")
            groups = bs.draft_shards([heavy], times)
            ok(parts_of(entries(groups), heavy) == (2, True),
               f"control: a loop that surrounds the one declaration still allows a cut: {groups}")
        finally:
            bs.ROOT = saved


def draft_split(specs) -> None:
    print("\na draft's edited specs go to six runners at most")
    tests_in = {s: declared(s)[0] for s in specs}
    heavy = max(specs, key=lambda s: (tests_in[s], s))
    edited = [heavy] + [s for s in specs if s != heavy][:8]
    ok(len(edited) == 9 and tests_in[heavy] >= 2,
       f"scope: nine edited specs, and {Path(heavy).name} declares {tests_in[heavy]} tests, so it could be cut")
    times = {Path(s).name: 10.0 for s in edited}
    times[Path(heavy).name] = 3000.0
    ok(any(p.part for p in bs.plan_shards(edited, 6, times)),
       "scope: with these times the full run's planner would cut a file in halves")

    groups = bs.draft_shards(edited, times)
    plan = entries(groups)
    named_specs = sorted({word for files, _ in plan for word in files})
    ok(named_specs == sorted(s[len("app/"):] for s in edited) and all(parts_of(plan, s)[1] for s in edited),
       f"draft: each edited spec runs once, as a tests/... path: whole, or as every part of one cut: {groups}")
    ok(1 < len(groups) <= 6, f"draft: nine specs are split over at most six runners, got {len(groups)}")
    two = bs.draft_shards(edited[1:3], times)
    ok(len(two) == 2 and all(files for files, _ in entries(two)),
       f"draft: two light specs start two runners and no empty one: {two}")
    ok(bs.draft_shards([], times) == [], "draft: no edited spec starts no runner")


def draft_command() -> None:
    print("\ndraft-shards picks the specs a diff adds or changes, and fails on a diff it cannot read")
    saved_root, saved_env = bs.ROOT, dict(os.environ)
    with run_folder() as folder:
        repo, output = folder / "repo", folder / "github-output"
        for name in [n for n in os.environ if n.startswith("GIT_")]:
            del os.environ[name]
        os.environ["GITHUB_OUTPUT"] = str(output)

        def git(*args: str) -> None:
            subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false",
                            "-c", "core.hooksPath=/dev/null", *args], cwd=repo, check=True, capture_output=True)

        def write(path: str, text: str) -> None:
            (repo / path).parent.mkdir(parents=True, exist_ok=True)
            (repo / path).write_text(text, encoding="utf-8")

        def draft(*args: str) -> Tuple[int, str]:
            output.write_text("", encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                rc = bs.main(["draft-shards", *args])
            return rc, output.read_text(encoding="utf-8")

        try:
            repo.mkdir()
            git("init", "-q")
            for name in ("changed", "deleted", "untouched"):
                write(f"app/tests/{name}.spec.ts", f"// {name}\n")
            git("add", "-A")
            git("commit", "-q", "-m", "base")
            write("app/tests/changed.spec.ts", "// changed again\n")
            write("app/tests/added.spec.ts", "// added\n")
            write("app/tests/helper.ts", "// not a spec\n")
            write("app/src/added.ts", "// not a test\n")
            (repo / "app/tests/deleted.spec.ts").unlink()
            git("add", "-A")
            git("commit", "-q", "-m", "head")
            bs.ROOT = repo

            rc, written = draft()
            shards = json.loads(written[len("shards="):]) if written.startswith("shards=") else None
            picked = None if shards is None else sorted(word for files, _ in entries(shards) for word in files)
            ok(rc == 0 and picked == ["tests/added.spec.ts", "tests/changed.spec.ts"],
               f"draft: GITHUB_OUTPUT names the added and the changed spec only: exit {rc}, {written!r}")
            rc, written = draft("--base", "HEAD", "--head", "HEAD")
            ok(rc == 0 and written == "shards=[]\n", f"control: a diff with no spec writes shards=[]: {written!r}")
            rc, written = draft("--base", "no-such-rev")
            ok(rc == 1, f"draft: a diff that git cannot read exits 1, got {rc}")
            ok("shards=" not in written, f"draft: a diff that git cannot read writes no shards= line: {written!r}")
        finally:
            bs.ROOT = saved_root
            os.environ.clear()
            os.environ.update(saved_env)


#: `(what holds the opener, file name, source)`. Every source imports `./kept` and ends in a `*/` that
#: a wrongly opened block would run to.
_OPENERS = (
    ("a `//` comment holding `/*`", "line.ts",
     "// covers scripts/*.mjs\nimport './kept'\n/* end */\n"),
    ("a string holding `/*`", "string.ts",
     "const glob = 'app/*'\nimport './kept'\n/* end */\n"),
    ("a multi-line template literal holding `/*`", "template.ts",
     "const help = `\n  // run scripts/*\n`\nimport './kept'\n/* end */\n"),
    ("a `//` comment holding `/*` after a lone quote in JSX text", "quote.tsx",
     "export const A = () => <p>Don't</p>\n// covers scripts/*.mjs\nimport './kept'\n/* end */\n"),
)


def import_scan() -> None:
    print("\nan import is read past a comment opener, and never out of a comment")
    with run_folder() as folder:
        root = Path(folder).resolve()
        for name in ("kept.ts", "dead.ts"):
            (root / name).write_text("", encoding="utf-8")
        real_root, bs.ROOT = bs.ROOT, root
        try:
            for what, name, source in _OPENERS:
                (root / name).write_text(source, encoding="utf-8")
                got = bs.file_imports(name)
                ok(got == ["kept.ts"], f"{what}: the import after it is read (got {got})")
            (root / "commented.ts").write_text(
                "// import './dead'\n/*\nimport './dead'\n*/\nimport './kept'\n", encoding="utf-8")
            got = bs.file_imports("commented.ts")
            ok(got == ["kept.ts"], f"control: an import inside either comment kind is not read (got {got})")
        finally:
            bs.ROOT = real_root


def main() -> int:
    times, specs = bs.load_spec_times(), bs.all_specs()
    print("browser-scope shard plan self-test\n" + "=" * 72)
    narrowed_slowest_and_runners(times, specs)
    one_test_specs(times, specs)
    cli_line(times, specs)
    refresh_table()
    refresh_missing(specs)
    draft_split(specs)
    draft_parts(times, specs)
    draft_shard_count()
    draft_command()
    import_scan()
    print()
    if FAILURES:
        print(f"{len(FAILURES)} failed")
        return 1
    print("clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
