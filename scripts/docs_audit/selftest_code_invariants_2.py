"""Self-test cases, code invariants rows, part 2. Called by `selftest.self_test`."""

from __future__ import annotations

import tempfile
from pathlib import Path

from .core import ADVISORY, MECHANICAL, Report, module_globals
from .code_invariants import _pipeline_imports, check_identity_writers, check_import_layering, check_loop_expensive, check_unscoped_walk, loop_expensive_sites
from .dispatch import check_dispatch
from .strings import (
    APP_TS_COMPILER,
    UNKNOWN_NO_TOOLCHAIN,
    _no_mechanism_findings,
    _run_user_strings,
    _user_strings_toolchain_missing,
    check_no_mechanism_on_screen,
    check_typed_interpunct,
)


def run(ok) -> None:
    print("\nunscoped walk: the row itself, against the two failure shapes item 1's spec names")

    # These three arms call `check_unscoped_walk(report)` ITSELF, with the module globals
    # it reads patched for the duration — the same save/patch/restore-in-`finally` shape.
    # Driving only `unscoped_walk_sites` (the pure matcher) and the
    # comparison arithmetic inline, as the first draft of this block did, proved nothing
    # about the ROW: `check_unscoped_walk` walks the REAL `_UNSCOPED_WALK_ROOTS` regardless
    # of what a fixture computes, so a mutation that broke the row's own comparison loops
    # (e.g. `for path, fname, shape in ():` in place of `sorted(allowed)`, or `if False:`
    # in place of the not-on-the-allowlist test) left every arm below green. Calling the
    # row function directly is what closes that gap.

    # Arm (d): a site not on the allowlist fails the ROW. `_UNSCOPED_WALK_SINGLE_FILES` is
    # patched to add one fixture file the real scan would not otherwise see.
    with tempfile.TemporaryDirectory() as tmp:
        fixture = Path(tmp) / "fixture_new_site.py"
        fixture.write_text(
            "def do_something_new():\n"
            "    for card in inventory.cards.values():\n"
            "        touch(card)\n",
            encoding="utf-8",
        )
        _saved_files = module_globals()["_UNSCOPED_WALK_SINGLE_FILES"]
        try:
            module_globals()["_UNSCOPED_WALK_SINGLE_FILES"] = _saved_files + (fixture,)
            report = Report()
            check_unscoped_walk(report)
        finally:
            module_globals()["_UNSCOPED_WALK_SINGLE_FILES"] = _saved_files
        by_label = {row.check: row.findings for row in report.checks}
        ok(
            any("do_something_new" in f.message for f in by_label["unscoped walk"]),
            "a site absent from UNSCOPED_WALK_ALLOWED fails the row, naming the function",
            str(by_label["unscoped walk"]),
        )

    # Arm (e): an allowlist entry naming a site the tree no longer has fails the ROW as
    # stale — the "removed site not removed from the list" failure item 1's spec text
    # calls out by name. `UNSCOPED_WALK_ALLOWED`/`UNSCOPED_WALK_EXPECTED` are patched
    # together (adding one entry the real tree does not have, and raising the pinned
    # count to match, so this arm isolates the stale-entry branch from the count-mismatch
    # branch below).
    _saved_allowed = module_globals()["UNSCOPED_WALK_ALLOWED"]
    _saved_expected = module_globals()["UNSCOPED_WALK_EXPECTED"]
    try:
        module_globals()["UNSCOPED_WALK_ALLOWED"] = _saved_allowed | {
            ("server/capture_server.py", "no_such_function", "values"),
        }
        module_globals()["UNSCOPED_WALK_EXPECTED"] = _saved_expected + 1
        report = Report()
        check_unscoped_walk(report)
    finally:
        module_globals()["UNSCOPED_WALK_ALLOWED"] = _saved_allowed
        module_globals()["UNSCOPED_WALK_EXPECTED"] = _saved_expected
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        any("no_such_function" in f.message for f in by_label["unscoped walk"]),
        "an allowlist entry the scan does not find fails the row, naming the function",
        str(by_label["unscoped walk"]),
    )

    # Arm (f'): the pinned-count mismatch fails the ROW on its own, with no other change —
    # `UNSCOPED_WALK_EXPECTED` alone disagreeing with `len(UNSCOPED_WALK_ALLOWED)`.
    _saved_expected = module_globals()["UNSCOPED_WALK_EXPECTED"]
    try:
        module_globals()["UNSCOPED_WALK_EXPECTED"] = _saved_expected + 1
        report = Report()
        check_unscoped_walk(report)
    finally:
        module_globals()["UNSCOPED_WALK_EXPECTED"] = _saved_expected
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        any("UNSCOPED_WALK_ALLOWED" in f.where and "pinned" in f.message
            for f in by_label["unscoped walk"]),
        "UNSCOPED_WALK_EXPECTED disagreeing with the allowlist's length fails the row",
        str(by_label["unscoped walk"]),
    )

    # Arm (f): end-to-end proof against the REAL tree, unpatched — the row itself, not
    # just the comparison logic, reports clean on a clean checkout. This is Step 5's
    # optional end-to-end check, folded in as its own arm rather than left as a manual
    # Measure step.
    report = Report()
    check_unscoped_walk(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["unscoped walk"],
        "the real tree, scanned end to end, has zero findings on this row",
        str(by_label["unscoped walk"]),
    )

    # `loop expensive`: the pre-#711 `_card_summary` shape must be flagged, the fixed shape
    # (the result built once and passed in) must not, and a stale entry fails the row.
    print("\nloop expensive: a helper that builds a whole-store `_Places` per loop item")
    with tempfile.TemporaryDirectory() as tmp:
        fixture = Path(tmp) / "fixture_sitting.py"
        fixture.write_text(
            "def _card_summary(inventory, card):\n"
            "    place = _Places(inventory).of(card.box, card.index)\n"
            "    return {'place': place}\n"
            "\n"
            "def _fixed_summary(inventory, card, places):\n"
            "    return {'place': places.of(card.box, card.index)}\n"
            "\n"
            "def do_capture_sitting():\n"
            "    inventory = Store().read().inventory\n"
            "    return [_card_summary(inventory, c) for c in inventory.cards.values()]\n"
            "\n"
            "def do_fixed_sitting():\n"
            "    inventory = Store().read().inventory\n"
            "    places = _Places(inventory)\n"
            "    return [_fixed_summary(inventory, c, places) for c in range(3)]\n",
            encoding="utf-8",
        )
        _g = module_globals()
        _saved = {k: _g[k] for k in ("_LOOP_ROOTS", "LOOP_EXPENSIVE_ALLOWED", "LOOP_EXPENSIVE_EXPECTED")}
        try:
            _g["_LOOP_ROOTS"] = (Path(tmp),)
            _g["LOOP_EXPENSIVE_ALLOWED"] = frozenset()
            _g["LOOP_EXPENSIVE_EXPECTED"] = 0
            report = Report()
            check_loop_expensive(report)
            fresh = [f.message for row in report.checks for f in row.findings]
            _g["LOOP_EXPENSIVE_ALLOWED"] = frozenset({("gone.py", "gone", "records_in")})
            _g["LOOP_EXPENSIVE_EXPECTED"] = 1
            report = Report()
            check_loop_expensive(report)
            stale = [f.message for row in report.checks for f in row.findings]
        finally:
            _g.update(_saved)
        ok(
            any("`do_capture_sitting` calls `_card_summary`" in m for m in fresh)
            and not any("do_fixed_sitting" in m for m in fresh),
            "the `_card_summary` shape is flagged by name, the fixed shape is not",
            str(fresh),
        )
        ok(
            any("`gone`" in m and "finds no such call" in m for m in stale),
            "an allowlist entry the scan does not find fails the row",
            str(stale),
        )

    # A parameter whose name merely CONTAINS a word of the callee does not exempt the helper.
    # Each helper below is called from a loop and must be flagged (reviewer round 1, item 1).
    print("\nloop expensive: only an exact result parameter exempts a helper")
    loose = {
        "in_state": "def h(inventory, c):\n    return inventory.in_state(c)\n",
        "Store.read": "def h(already, c):\n    return Store().read()\n",
        "cards.select": "def h(selection, c):\n    return inventory.cards.select()\n",
        "to_payload": "def h(store, c):\n    return inventory.to_payload()\n",
        "_Places": "def h(places_count, c):\n    return _Places(c)\n",
    }
    with tempfile.TemporaryDirectory() as tmp:
        for callee, helper in loose.items():
            fixture = Path(tmp) / "fixture_loose.py"
            fixture.write_text(helper + "\ndef run(rows):\n    return [h(1, c) for c in rows]\n", encoding="utf-8")
            ok(
                any(site[2:] == ("run", "h") for site in loop_expensive_sites([fixture])),
                f"a helper calling `{callee}` is flagged although a parameter name contains its word",
            )
        fixture = Path(tmp) / "fixture_exact.py"
        fixture.write_text(
            "def h(places, c):\n    return _Places(c)\n"
            "\ndef run(rows):\n    return [h(1, c) for c in rows]\n",
            encoding="utf-8",
        )
        ok(not loop_expensive_sites([fixture]), "a helper that takes `places` itself is not flagged")

        # Same method name in two classes: the cheap one must not hide the costly one, and a
        # subclass resolves `self.m` through its base (reviewer round 1, item 2).
        fixture = Path(tmp) / "fixture_classes.py"
        fixture.write_text(
            "class A:\n    def m(self):\n        return _Places(1)\n"
            "class B:\n    def m(self):\n        return 1\n"
            "class C(A):\n    def run(self, rows):\n        return [self.m() for _ in rows]\n"
            "class D(B):\n    def run(self, rows):\n        return [self.m() for _ in rows]\n",
            encoding="utf-8",
        )
        ok(
            [site[2:] for site in loop_expensive_sites([fixture])] == [("run", "m")]
            and [site[1] for site in loop_expensive_sites([fixture])] == [9],
            "A.m builds `_Places`, B.m is cheap: C(A).run is flagged and D(B).run is not",
            str(loop_expensive_sites([fixture])),
        )

    # The pin disagreeing with the list says which way to fix it (reviewer round 1, item 5).
    _g = module_globals()
    _saved_expected = _g["LOOP_EXPENSIVE_EXPECTED"]
    _count = len(_g["LOOP_EXPENSIVE_ALLOWED"])
    messages = {}
    try:
        for label, pin in (("under", _count + 1), ("over", _count - 1)):
            _g["LOOP_EXPENSIVE_EXPECTED"] = pin
            report = Report()
            check_loop_expensive(report)
            messages[label] = " ".join(f.message for row in report.checks for f in row.findings)
    finally:
        _g["LOOP_EXPENSIVE_EXPECTED"] = _saved_expected
    ok(f"Lower the pin to {_count}" in messages["under"], "a pin above the count says to lower the pin", messages["under"])
    ok("Remove the new entry or fix the loop" in messages["over"], "a pin below the count says to remove the entry or fix the loop", messages["over"])

    report = Report()
    check_loop_expensive(report)
    ok(
        not [f for row in report.checks for f in row.findings],
        "the real tree has zero findings on the loop expensive row",
    )

    # `import layering` (D63): a lazy `from pipeline import x` inside
    # a function body must be caught the same as a module-level one — that shape is exactly
    # how the real defect shipped (`store/db.py:_add_search_index`, several hundred lines
    # in, invisible to a top-of-file reader).
    print("\nimport layering: store/ importing pipeline/ is caught, module-level or lazy")
    with tempfile.TemporaryDirectory() as tmp:
        fixture = Path(tmp) / "fixture_lazy_import.py"
        fixture.write_text(
            "def _add_something(conn):\n"
            "    from pipeline import join as _join\n"
            "    return _join.join_key('1', '2')\n",
            encoding="utf-8",
        )
        findings = _pipeline_imports(fixture)
        ok(
            any("from pipeline import" in spelling for _, spelling in findings),
            "a lazy `from pipeline import x` inside a def is found by the scanner",
            str(findings),
        )

        clean = Path(tmp) / "fixture_no_pipeline.py"
        clean.write_text(
            "from store.numbers import join_key\n\n\ndef f():\n    return join_key('1', '2')\n",
            encoding="utf-8",
        )
        ok(
            not _pipeline_imports(clean),
            "a file that imports nothing from pipeline/ is not flagged",
            str(_pipeline_imports(clean)),
        )

        report = Report()
        _saved_walk = module_globals()["_walk"]
        try:
            module_globals()["_walk"] = lambda root, suffixes: [fixture]
            check_import_layering(report)
        finally:
            module_globals()["_walk"] = _saved_walk
        by_label = {row.check: row.findings for row in report.checks}
        ok(
            any("pipeline" in f.message and "D63" in f.message
                for f in by_label["import layering"]),
            "the row itself fails on a fixture tree, citing D63",
            str(by_label["import layering"]),
        )

    report = Report()
    check_import_layering(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["import layering"],
        "the real store/ tree, scanned end to end, imports nothing from pipeline/",
        str(by_label["import layering"]),
    )

    _unread_files(ok)
    _calendar_day(ok)
    _one_log_list(ok)

    report = Report()
    check_dispatch(report)
    by_label = {row.check: row.findings for row in report.checks}
    ok(
        not by_label["check dispatch"],
        "this file's own checks are every one of them called by audit()",
        str(by_label["check dispatch"]),
    )

    print("\nno mechanism on screen: the extractor and the word list, over throwaway fixtures")
    with tempfile.TemporaryDirectory() as tmp_name:
        fixture_dir = Path(tmp_name)

        def written(name: str, body: str) -> Path:
            path = fixture_dir / name
            path.write_text(body)
            return path

        written(
            "Positive.tsx",
            "export function Positive() {\n"
            "  return <p>Held back for a reason (D134).</p>\n"
            "}\n",
        )
        written(
            "Comment.tsx",
            "// This screen used to cite (D134) here; it does not any more.\n"
            "/* the same token, (D134), inside a block comment */\n"
            "export function Comment() {\n"
            "  return <p>Held back for a reason.</p>\n"
            "}\n",
        )
        written(
            "DataAttr.tsx",
            "export function DataAttr() {\n"
            '  return <div data-decision="D134">Held back for a reason.</div>\n'
            "}\n",
        )
        written(
            "Jargon.tsx",
            "export function Jargon() {\n"
            "  return <p>Waiting on the pipeline to answer.</p>\n"
            "}\n",
        )
        written(
            "Path.tsx",
            "export function PathHit() {\n"
            "  return <p>See inventory/prices.json for the answer.</p>\n"
            "}\n",
        )
        written(
            "CsvName.tsx",
            "export function CsvName() {\n"
            "  return <a download=\"import.csv\">import.csv</a>\n"
            "}\n",
        )
        written(
            "Toast.tsx",
            "import { toast } from './kit/toast'\n"
            "export function fireToast() {\n"
            "  toast({ kind: 'ok', title: 'Sent to the corpus' })\n"
            "}\n",
        )
        written(
            "NoticeCode.tsx",
            "export function NoticeCode() {\n"
            "  return <Notice code=\"the corpus refused it\">Held back.</Notice>\n"
            "}\n",
        )
        written(
            "OperatorWords.tsx",
            "export function OperatorWords() {\n"
            "  return <p>3 copies across 2 boxes, from this run's export, still listed.</p>\n"
            "}\n",
        )
        written(
            "Gallery.tsx",
            "export function Gallery() {\n"
            "  return <p>Generated by scripts/build-mark.mjs from docs/specs/logo.md — the "
            "pipeline never touches this file.</p>\n"
            "}\n",
        )
        written(
            "Fulfillment.tsx",
            "export function Fulfillment() {\n"
            "  return <p>Waiting on the pipeline to answer.</p>\n"
            "}\n",
        )
        written(
            "CliInvocation.tsx",
            "export function CliInvocation() {\n"
            "  return <span title=\"Run `banchi rescue` to rebind it.\">stranded</span>\n"
            "}\n",
        )
        written(
            "PullConfirm.tsx",
            "export function PullConfirm() {\n"
            "  return <p>Waiting on the pipeline to answer.</p>\n"
            "}\n",
        )

        # THE UNKNOWN PATH: absent toolchain is ADVISORY, a present-but-broken one stays MECHANICAL.
        _saved = (APP_TS_COMPILER, _run_user_strings, _user_strings_toolchain_missing)
        try:
            for _row_fn, _name in ((check_no_mechanism_on_screen, "no mechanism on screen"),
                                   (check_typed_interpunct, "typed interpunct")):
                module_globals()["APP_TS_COMPILER"] = fixture_dir / "absent" / "typescript.js"
                _r = Report()
                _row_fn(_r)
                _row = [c for c in _r.checks if c.check == _name][0]
                ok(_row.severity == ADVISORY and UNKNOWN_NO_TOOLCHAIN in _row.findings[0].message,
                   f"{_name}: an absent toolchain is ADVISORY unknown, never MECHANICAL")
                module_globals()["APP_TS_COMPILER"] = _saved[0]
                module_globals()["_run_user_strings"] = lambda _a: None
                module_globals()["_user_strings_toolchain_missing"] = lambda: False
                _r = Report()
                _row_fn(_r)
                _row = [c for c in _r.checks if c.check == _name][0]
                ok(_row.severity == MECHANICAL and UNKNOWN_NO_TOOLCHAIN not in _row.findings[0].message,
                   f"{_name}: a present toolchain that fails stays MECHANICAL")
                module_globals()["_run_user_strings"] = _saved[1]
                module_globals()["_user_strings_toolchain_missing"] = _saved[2]
        finally:
            (module_globals()["APP_TS_COMPILER"], module_globals()["_run_user_strings"],
             module_globals()["_user_strings_toolchain_missing"]) = _saved

        strings = _run_user_strings(["--dir", str(fixture_dir)])
        if strings is None and _user_strings_toolchain_missing():
            ok.unknown(f"the extractor fixture cases did not run: {UNKNOWN_NO_TOOLCHAIN}")
        else:
            ok(strings is not None, "the extractor runs over a throwaway fixture tree",
           "node or app/node_modules/typescript unavailable — install and re-run")
        if strings is not None:
            findings, _used = _no_mechanism_findings(strings)
            hit_files = {f.where.split(":")[0].split("/")[-1] for f in findings}
            ok("Positive.tsx" in hit_files,
               "a decision citation in JSX text is caught")
            ok("Comment.tsx" not in hit_files,
               "the same token inside a comment is not — a comment is trivia, never a JsxText node")
            ok("DataAttr.tsx" not in hit_files,
               "a decision cite in a `data-*` attribute is not — that attribute name is not tracked")
            ok("Jargon.tsx" in hit_files,
               "a forbidden pipeline-internal noun in JSX text is caught")
            ok("Path.tsx" in hit_files,
               "a repository path in JSX text is caught")
            ok("CsvName.tsx" not in hit_files,
               "a bare `.csv` filename with no directory — a download's own name — is exempt")
            ok("Toast.tsx" in hit_files,
               "`toast({ title: … })` carrying a forbidden noun is caught")
            ok("NoticeCode.tsx" not in hit_files,
               "`Notice`'s own `code` prop is the one exempted channel (CLAUDE.md's Register "
               "paragraph) and is never extracted")
            ok("OperatorWords.tsx" not in hit_files,
               "run/box/export/listing — the operator's own words — trip nothing")
            ok("Gallery.tsx" not in hit_files,
               "the kit sheet is exempt BY NAME — it documents the kit to a builder, not the "
               "product to an operator")
            ok("Fulfillment.tsx" in hit_files,
               "the Fulfiller's own screen is NOT exempt — a real person reads it while working")
            ok("PullConfirm.tsx" in hit_files,
               "the pull-confirm screen is NOT exempt, for the same reason")
            ok("CliInvocation.tsx" in hit_files,
               "a backticked `banchi …` invocation is caught — `Pricing.tsx:4468`'s own "
               "defect before D210, and the row had no key for it")


# BUILDER CONTRACT of the `calendar day` cases: a row of that name in `rows.ROWS`, MECHANICAL, whose
# check takes the report alone and reads store/, server/, pipeline/, identify/, cli/, harness/ and
# scripts/ under ROOT. A finding's `where` starts with the file's path and a colon.
_DAY_HEAD = (
    "import datetime as dt\nimport time\nfrom datetime import date, datetime, timezone\nfrom store import clock\n\n\n"
)

_DAY_MADE_WRONG = {
    "store/a.py": ("date.today()", "def f():\n    return date.today().isoformat()\n"),
    "server/a.py": (".date() on a UTC clock", "def f():\n    return datetime.now(timezone.utc).date().isoformat()\n"),
    "pipeline/a.py": ("strftime of a day on a zone-less clock", "def f():\n    return datetime.now().strftime('%Y-%m-%d')\n"),
    "identify/a.py": ("datetime.date.today()", "def f():\n    return dt.date.today()\n"),
    "cli/a.py": ("strftime of a day on a UTC clock",
                 "def f():\n    return datetime.now(timezone.utc).strftime('%Y-%m-%d')\n"),
    "harness/a.py": ("time.strftime of a day", "def f():\n    return time.strftime('%Y-%m-%d')\n"),
    "scripts/a.py": ("a [:10] cut of a stamp", "def f(record):\n    return (record.placed_at or '')[:10]\n"),
    "pipeline/b.py": ("a [:10] cut of a stamp held in a name", "def f(stamp):\n    return stamp[:10]\n"),
    "server/b.py": (".date() on a parsed stamp", "def f(stamp):\n    return clock.parse(stamp).date()\n"),
    "store/c.py": ("a [:10] cut of a key that says a time", "def f(row):\n    return row['created_at'][:10]\n"),
    "store/d.py": ("a [:10] cut of a key that says a day", "def f(record):\n    return record['date'][:10]\n"),
    "store/e.py": ("a [:10] cut of a .get of a time", "def f(record):\n    return record.get('sold_at')[:10]\n"),
    "store/f.py": ("a [:10] cut of isoformat()", "def f(moment):\n    return moment.isoformat()[:10]\n"),
    "store/g.py": ("a [:10] cut of now(), a stamp string", "def f(master):\n    return master.now()[:10]\n"),
    "pipeline/c.py": ("a [:10] cut of when a listing was first seen",
                      "def f(entry):\n    return entry.first_seen_live[:10]\n"),
    "store/h.py": ("a [:10] cut of when a listing was first seen, with no live",
                   "def f(row):\n    return row.first_seen[:10]\n"),
    "store/i.py": ("a [:10] cut of a key for when it was last seen", "def f(row):\n    return row['last_seen'][:10]\n"),
    "store/j.py": ("a [:10] cut of the moment a price is as of", "def f(listing):\n    return listing.live_as_of[:10]\n"),
}

_DAY_MADE_RIGHT = {
    "server/ok_central.py": ("a day through central_day",
                             "def f(moment):\n    return clock.central_day(moment).isoformat()\n"),
    "server/ok_format.py": ("strftime of a central_day",
                            "def f(moment):\n    return clock.central_day(moment).strftime('%Y-%m-%d')\n"),
    "server/ok_read.py": ("a day string read back", "def f(day):\n    return datetime.strptime(day, '%Y-%m-%d').date()\n"),
    "server/ok_stamp.py": ("full stamps, not days",
                           "def f():\n    time.strftime('%Y%m%d-%H%M%S', time.gmtime())\n"
                           "    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')\n"),
    "server/ok_list.py": ("the first ten of a list or of a hash",
                          "def f(missing, rows, sha):\n"
                          "    head = rows[:10]\n"
                          "    for at, row in enumerate(rows[:10]):\n"
                          "        print(at, row, map(str, rows[:10]))\n"
                          "    return head, sorted(rows)[:10], sha[:10], ', '.join(missing[:10])\n"),
    "server/ok_words.py": ("the first ten of a name whose last letters only spell date",
                           "def f(candidate, update, validate):\n"
                           "    return candidate[:10], update[:10], validate[:10]\n"),
    "server/ok_text.py": ("the forms inside a string, a multi-line string and a comment with a lone quote",
                          'TEXT = "date.today() /* // #"\n'
                          'BLOCK = """\nstamp[:10]  # datetime.now().date() /*\n"""\n'
                          "# don't: date.today()\n"),
}

# The two days that are not Central on purpose, each a named function on the allow list.
_DAY_ALLOWED = {
    "pipeline/dailyprices.py": ("_day_of", "def _day_of(stamp):\n"
                                "    return clock.parse(stamp).astimezone(timezone.utc).date().isoformat()\n"),
    "scripts/backup-daily.py": ("snapshot", "def snapshot():\n    return time.strftime('%Y-%m-%d')\n"),
}


def _calendar_day(ok) -> None:
    from .rows import ROWS

    print("\ncalendar day: a Python file makes a day from the US Central clock, or is named with a reason")
    row = next((each for each in ROWS if each.name == "calendar day"), None)
    if row is None:
        ok(False, "rows.ROWS holds a `calendar day` row: no check stops a day made from a UTC or zone-less clock")
        return

    def judged(files):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            for name, body in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text(_DAY_HEAD + body, encoding="utf-8")
            saved = module_globals()["ROOT"]
            try:
                module_globals()["ROOT"] = root
                report = Report()
                row.check(report)
            finally:
                module_globals()["ROOT"] = saved
        return [(each.severity, finding) for each in report.checks for finding in each.findings]

    allowed = {name: body for name, (_func, body) in _DAY_ALLOWED.items()}
    found = judged({**{name: body for name, (_what, body) in {**_DAY_MADE_WRONG, **_DAY_MADE_RIGHT}.items()},
                    **allowed})
    for name, (what, _body) in _DAY_MADE_WRONG.items():
        ok(any(severity == MECHANICAL and finding.where.startswith(name + ":") for severity, finding in found),
           f"calendar day: {what} fails in {name}", str(found))
    for name, (what, _body) in _DAY_MADE_RIGHT.items():
        ok(not any(finding.where.startswith(name + ":") for _s, finding in found),
           f"calendar day: {what} passes", str(found))
    for name, (func, _body) in _DAY_ALLOWED.items():
        ok(not any(finding.where.startswith(name + ":") for _s, finding in found),
           f"calendar day: {func} in {name} is allowed", str(found))

    second = judged({"pipeline/dailyprices.py": allowed["pipeline/dailyprices.py"]
                     + "\n\ndef other():\n    return date.today()\n"})
    ok(any(finding.where.startswith("pipeline/dailyprices.py:") for _s, finding in second),
       "calendar day: the allow list names one function, so another in the same file still fails", str(second))

    bare = judged({"store/a.py": "X = 1\n"})
    for name, (func, _body) in _DAY_ALLOWED.items():
        ok(any(func in finding.message + finding.where and name in finding.message + finding.where
               for _s, finding in bare),
           f"calendar day: an allow-list entry for {func} in {name} that matches nothing fails", str(bare))

    report = Report()
    row.check(report)
    real = [finding for each in report.checks for finding in each.findings]
    ok(not real, "calendar day: the real tree makes no day from a UTC or zone-less clock", str(real))


# Source that writes a log of its own, one shape a file, and what its file does.
_LOG_OPENED_WRONG = {
    "server/append.py": ("an append-mode open", 'def f(d):\n    return open(d / "new.log", "a")\n'),
    "store/printed.py": ("a print into a `.out` file", 'def f(x):\n    print(x, file=open("y.out", "w"))\n'),
    "pipeline/tail.py": ("an f-string that ends `.log`", 'def f(d, stamp):\n    return d / f"rescue-{stamp}.log"\n'),
    "cli/method.py": ("a path's append-mode open", 'def f(path):\n    return path.open("a", encoding="utf-8")\n'),
    "identify/keyword.py": ("an append mode by name", 'def f(path):\n    return open(path, mode="ab", buffering=0)\n'),
    "scripts/serve.py": (
        "an append after a lone quote and comment openers inside a string",
        '# don\'t\ndef f(path):\n    note = "# not a comment /* //"; return note, open(path, "a")\n'),
    "scripts/price-refresh-daily.py": ("a job's own `.log` name", 'def f(d):\n    return d / "price.log"\n'),
    "scripts/new-job.py": ("an append-mode open in a script nothing names", 'def f(path):\n    return open(path, "a")\n'),
    "codes/tally.py": ("an append-mode open beside the product's folders", 'def f(path):\n    return open(path, "a")\n'),
}
_LOG_OPENED_RIGHT = {
    "server/comment.py": (
        "a log named in a comment", '# don\'t: open(d / "new.log", "a") and y.out\nX = 1  # capture.log\n'),
    "store/block.py": (
        "a log named inside a multi-line string", 'NOTE = """\nopen(d / "new.log", "a")\n/* # //\n"""\n'),
    "pipeline/other.py": (
        "an open that does not append",
        'def f(p, d):\n    open(p, "w")\n    open(p, "rb")\n    return open(p), d / "a.json", d / "a.logs"\n'),
    "harness/own.py": ("a test's own log under `harness/`", 'def f(d):\n    return open(d / "t.log", "a")\n'),
    "scripts/own-selftest.py": ("a selftest's own log", 'def f(d):\n    return open(d / "t.log", "a")\n'),
}


def _one_log_list(ok) -> None:
    """A log is named in `store/records.py` or nowhere. The row is found by what it says, not by its name."""
    from . import code_invariants
    from .rows import ROWS

    print("\none log list: a Python file that writes a log of its own fails, and names store/records.py")
    rows = [each for each in ROWS if each.check.__module__.endswith("code_invariants")]

    def judged(files: dict) -> list:
        """`(row, finding)` over a throwaway tree of `files` and the real list of records."""
        found = []
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            for name, body in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text(body, encoding="utf-8")
            saved = module_globals()["ROOT"]
            records = saved / "store" / "records.py"
            if records.is_file():
                (root / "store").mkdir(exist_ok=True)
                (root / "store" / "records.py").write_text(records.read_text("utf-8"), encoding="utf-8")
            try:
                module_globals()["ROOT"] = root
                for row in rows:
                    report = Report()
                    try:
                        row.check(report)
                    except Exception:  # noqa: BLE001, S112 -- another row, reading files this tree does not hold
                        continue
                    found += [(row, finding) for each in report.checks for finding in each.findings
                              if "records" in finding.message]
            finally:
                module_globals()["ROOT"] = saved
        return found

    found = judged({name: body for name, (_what, body) in {**_LOG_OPENED_WRONG, **_LOG_OPENED_RIGHT}.items()})
    for name, (what, _body) in _LOG_OPENED_WRONG.items():
        ok(any(finding.where.startswith(name + ":") for _row, finding in found),
           f"one log list: {what} fails in {name}, and the finding names records")
    for name, (what, _body) in _LOG_OPENED_RIGHT.items():
        ok(not any(finding.where.startswith(name + ":") for _row, finding in found),
           f"one log list: {what} passes", str([finding for _row, finding in found]))

    listed = judged({"scripts/demo-hold.py": 'def main(p):\n    return open(p, "a")\n\n\ndef other(p):\n    return open(p, "a")\n'})
    lines = sorted(finding.where for _row, finding in listed if finding.where.startswith("scripts/demo-hold.py:"))
    ok(lines == ["scripts/demo-hold.py:6"],
       "one log list: a write the list names passes, and another function of the same file fails", str(lines))

    allowed = getattr(code_invariants, "LOG_WRITES_ALLOWED", {})
    bare = judged({name: "X = 1\n" for name, _func in allowed})
    kept = [(name, func) for name, func in allowed
            if not any(finding.where == name and f"`{func}`" in finding.message for _row, finding in bare)]
    ok(bool(allowed) and not kept, "one log list: an entry of the write list that matches nothing fails", str(kept))

    flagged = {row for row, finding in found if finding.where.split(":")[0] in _LOG_OPENED_WRONG}
    ok(bool(flagged) and all(row.tier == 1 for row in flagged),
       "one log list: the row is one the commit hook runs (tier 1)", str([(row.name, row.tier) for row in flagged]))
    real = []
    for row in flagged:
        report = Report()
        row.check(report)
        real += [finding for each in report.checks for finding in each.findings]
    ok(bool(flagged) and not real, "one log list: the real tree writes no log outside the list", str(real))


#: A file Python cannot parse, one per cause: bad grammar, and bytes that are no UTF-8.
_UNREAD = {
    "a syntax error": ("syntax.py", b"def f(:\n"),
    "bytes that are not UTF-8": ("bytes.py", b"\xff\xfe x = 1\n"),
}


def _unread_files(ok) -> None:
    """A row that reads Python by its syntax tree names a file it cannot parse, never skips it."""
    print("\nunread files: a file that does not parse is a finding, on each row that reads a tree")
    master = (b'IDENTITY_FIELDS = ("sku",)\nIDENTITY_WRITERS = ("bind_sku",)\n\n\n'
              b"class Inventory:\n    def bind_sku(self, card):\n        card.sku = 1\n")
    # (row, its check, the folder it reads, the other files its tree needs)
    rows = (
        ("import layering", check_import_layering, "store", {}),
        ("identity writers", check_identity_writers, "server", {"store/master.py": master}),
    )

    def judged(label, check, files):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            for name, body in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(body)
            saved = module_globals()["ROOT"]
            try:
                module_globals()["ROOT"] = root
                report = Report()
                check(report)
            finally:
                module_globals()["ROOT"] = saved
        return {row.check: row.findings for row in report.checks}[label]

    for label, check, folder, others in rows:
        clean = {**others, f"{folder}/clean.py": b"X = 1\n"}
        found = judged(label, check, clean)
        ok(not found, f"{label}: a tree where every file parses has no finding", str(found))
        for cause, (name, body) in _UNREAD.items():
            where = f"{folder}/{name}"
            found = judged(label, check, {**clean, where: body})
            ok(any(finding.where.split(":")[0] == where and "parse" in finding.message for finding in found),
               f"{label}: a file with {cause} is a finding that names it and says it does not parse",
               str(found))
            ok(all(finding.where.split(":")[0] == where for finding in found),
               f"{label}: beside a file with {cause}, the files that parse get no finding", str(found))
