"""T7 group: price moves since listing, and the daily market read's note (DEBT69).

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import ast
import csv
import importlib.util
import io
import json
import os
import plistlib
import shlex
import subprocess
import sys
import types
from contextlib import contextmanager
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from unittest import mock

from cli import cmd_pricearchive
from harness.tests import Checks, price_refusals
from harness.tests.home import central_clock
from harness.tests.t7.common import FIXTURE_EXPORT, isolated_home
from pipeline import movers, pricearchive as archive_walk, pricehistory, pricerefresh, tcgcsv
from pipeline.pricehistory import Bucket as HistoryBucket, Reading as HistoryReading, Series
from scripts import primary_sync as scripts_sync, serve
from server import pipeline_routes
from store import clock, files
from store.master import Card
from store.pricearchive import Bucket
from store.readings import KIND_LIVE, KIND_RUN, Reading, Source
from store.session import Store

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "price-refresh-daily.py"


def _bucket(sku: str, start: str, market: str, width: int, range_: str = "month") -> Bucket:
    return Bucket(sku, 1, range_, width, start, market, 1, 1, market, market, 0)


def check_price_movers(checks: Checks) -> None:
    """A listed SKU is a mover only when its market moved MORE than ten percent, and one with no
    earlier price is counted, never dropped and never guessed.

    THE EDGES ARE THE CASES: exactly ten percent is not a mover, a week bucket that ends before
    the listing day is not a baseline, and the finest bucket covering the day wins over a wider
    one. The route half asserts the whole read changes nothing in the store.
    """
    checks.note("")
    checks.note("PRICE MOVERS — more than ten percent since listing, unmeasured counted")

    day = date(2026, 9, 10)
    points = {
        "UP": [("2026-09-10", "10.00", 1)],
        "EDGE": [("2026-09-10", "10.00", 1)],
        "DOWN": [("2026-09-10", "10.00", 1), ("2026-09-07", "99.00", 7)],
        "OLD": [("2026-08-01", "10.00", 7)],
        "NONE": [],
    }
    now = {"UP": "11.40", "EDGE": "11.00", "DOWN": "8.80", "OLD": "30.00"}
    listed = {sku: day for sku in points}
    found, unmeasured = movers.movers(listed, now, lambda sku: points[sku])
    checks.equal([m.sku for m in found], ["UP", "DOWN"], "only UP (+14%) and DOWN (-12%) moved, exactly +10% did not")
    checks.equal(
        [(m.direction, str(m.change)) for m in found],
        [("up", "0.14"), ("down", "-0.12")],
        "direction and the signed amount are the computed fraction",
    )
    checks.equal(unmeasured, 2, "OLD (bucket ended before listing) and NONE (no bucket) are counted unmeasured")
    checks.equal(
        movers.baseline_at(points["DOWN"], day), Decimal("10.00"),
        "the one-day bucket beats the week bucket that also covers the day",
    )

    with isolated_home():
        with Store().write() as writable:
            entry = writable.inventory.listing("501")
            entry.first_seen_live = "2026-09-10T08:00:00+00:00"
            # 504 was first seen at 19:30 Central on the 10th, which is the 11th in UTC.
            writable.inventory.listing("504").first_seen_live = "2026-09-11T00:30:00+00:00"
            writable.archive.upsert({
                "501:month:2026-09-10": _bucket("501", "2026-09-10", "10.00", 1),
                "502:month:2026-09-10": _bucket("502", "2026-09-10", "10.00", 1),
                "504:month:2026-09-10": _bucket("504", "2026-09-10", "10.00", 1),
                "504:month:2026-09-11": _bucket("504", "2026-09-11", "20.00", 1),
                "505:month:2026-09-10": _bucket("505", "2026-09-10", "10.00", 1),
            })
            writable.inventory.listing("505").first_seen_live = "2026-09-10T08:00:00+00:00"
            reading = lambda sku, price: Reading(price, 1, "live-x.csv", KIND_LIVE, "Card " + sku)  # noqa: E731
            writable.readings.replace_source(
                KIND_LIVE, "live-x.csv",
                {"501": reading("501", "12.00"), "502": reading("502", "20.00"), "504": reading("504", "12.00"),
                 "506": reading("506", "4.00")},
                Source(KIND_LIVE, "live-x.csv", 1, 2),
            )
        # 501 and 504 have a first-seen date; 503 is NEW in the export and has none (the daily read
        # writes no `Listing`); 502 has no copy live. So 501, 503 and 504 are subjects.
        real = pipeline_routes._newest_live_listing
        pipeline_routes._newest_live_listing = lambda: (
            "live-x.csv",
            {"501": ("12.00", 2), "502": ("20.00", 0), "503": ("5.00", 1), "504": ("12.00", 1)},
        )
        try:
            before = files.home() / "inventory" / "store.sqlite"
            stamp = before.stat().st_mtime_ns if before.exists() else None
            answer = pipeline_routes.do_pipeline_movers()
            # 505 has an earlier price and no price today. 503 has neither, and 506 has a price today
            # and no first-seen date: both have no earlier price.
            pipeline_routes._newest_live_listing = lambda: (
                "live-x.csv", {sku: ("1.00", 1) for sku in ("501", "503", "505", "506")},
            )
            apart = pipeline_routes.do_pipeline_movers()
        finally:
            pipeline_routes._newest_live_listing = real
        checks.equal(
            (apart["unmeasured"], apart.get("unpriced")), (2, 1),
            "listings with no earlier price and listings with no price today are two counts, each card in one",
        )
        moved = {r["sku"]: r for r in answer["movers"]}
        checks.equal(sorted(moved), ["501", "504"], "the route names the live SKUs with a baseline")
        said = {sku: (r["first_seen"], r["direction"], r["then"], r["now"]) for sku, r in moved.items()}
        checks.equal(
            said.get("501"), ("2026-09-10", "up", "10.00", "12.00"),
            "a card first seen by day is measured from that day, with direction, then and now",
        )
        checks.equal(
            said.get("504"), ("2026-09-10", "up", "10.00", "12.00"),
            "a card first seen at 19:30 Central is measured from that day, never the next day's price",
        )
        checks.equal(
            (answer["listed"], answer["unmeasured"]), (3, 1),
            "a newly live SKU with no first-seen date is counted unchecked, and one with no copy live is no subject",
        )
        checks.equal(answer["refresh"], None, "no scheduled read has run, so there is no note")
        checks.equal(
            before.stat().st_mtime_ns if before.exists() else None, stamp,
            "reading the movers wrote nothing to the store",
        )


def check_stale_history_counts_central_days(checks: Checks) -> None:
    """At 19:30 Central the newest finished day is still yesterday in Central, whatever zone this
    machine is set to. History saved through that day is current, and an older one is not.

    No row here has a run, so the live walk alone reads the listed cards. A row that no reader reads
    stays out, though it has no history."""
    saved = {"current": {"through": "2026-10-26"}, "old": {"through": "2026-10-25"}}
    work = {"skus": [{"sku": "current"}, {"sku": "old"}, {"sku": "none"}, {"sku": "nobody"}]}
    listed = {sku: {} for sku in ("current", "old", "none")}
    with mock.patch.object(pipeline_routes.pricerefresh, "read_trends", lambda: saved), \
            mock.patch.object(pipeline_routes, "_live_rows_for_trends", lambda: listed), \
            central_clock("2026-10-27T19:30", pipeline_routes, machine_zone="UTC"):
        stale = pipeline_routes._stale_history(work)
    checks.equal(stale, {"old", "none"}, "history saved through yesterday, Central, is not read again in the evening")


def check_price_refresh_note(checks: Checks) -> None:
    """The scheduled read writes a note either way, and a failed one is on screen's route.

    THE WRITE IS THE POINT: a run that fails and leaves nothing behind is the silent stale state
    this lane exists to end. The script's own imports are asserted too: it may reach the one live
    fetch, the note writer, the one archive sweep press (`cli.cmd_pricearchive`, scheduled by the
    owner's word, DEBT32) and the daily TCGCSV read (`pipeline.dailyprices`, free), and nothing that
    spends money.
    """
    checks.note("")
    checks.note("PRICE REFRESH NOTE — a failed run is visible, the job reaches nothing paid")

    saved = os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
    try:
        with isolated_home():
            checks.equal(pricerefresh.read_status(), None, "before any run there is no note")
            good = pricerefresh.run(lambda: {"live_rows": 7}, now=1000)
            checks.equal(
                (good["ok"], good["live_rows"], pricerefresh.read_status()["at"]), (True, 7, 1000),
                "a good run writes an ok note with its row count",
            )
            bad = pricerefresh.run(pipeline_routes.do_live_export, now=2000)
            noted = pricerefresh.read_status() or {}
            checks.ok(
                bad["ok"] is False and noted.get("ok") is False and noted.get("at") == 2000
                and noted.get("code") and noted.get("message"),
                "a refused fetch (no session on this machine) writes a failed note with its code and sentence",
                str(noted),
            )
            answer = pipeline_routes.do_pipeline_movers()
            checks.equal(
                (answer["refresh"] or {}).get("ok"), False,
                "the movers route hands the failed note to the screen",
            )
    finally:
        if saved is not None:
            os.environ["TCGPLAYER_STORE_COOKIE"] = saved

    # A STEP'S MESSAGE IS DRAWN ON `#/pricing`, so it never names a run by its folder. Three places write one: the
    # catalog fetch, the join of an open run, and the match of a waiting run.
    name = "2026-08-30-box3-01"
    said = "TCGplayer did not answer."
    for step, label, patched in (
        ("catalog", "a refused catalog fetch", {"_game_catalog": (None, said)}),
        ("join", "a join that failed", {"do_pipeline_step": {"ok": False, "console": said}}),
        ("join", "a waiting run's match that failed", {
            "_open_runs": ({}, []), "_waiting_runs": [name],
            "do_run_match": {"ran": True, "ok": False, "problem": {"message": said}},
        }),
    ):
        answers = {
            "do_live_export": {"live_rows": 0}, "_open_runs": ({}, [name]), "_run_games": ["pokemon"],
            "_game_catalog": ("export.csv", ""), "do_pipeline_step": {"ok": True, "console": ""},
            "_waiting_runs": [], **patched,
        }
        with isolated_home(), mock.patch.multiple(
            pipeline_routes, **{key: mock.MagicMock(return_value=value) for key, value in answers.items()}
        ):
            pipeline_routes.do_prices_refresh(history=None)
            noted = _step_note(step)
        checks.ok(
            noted.get("ok") is False and said in str(noted.get("message")),
            f"precondition: {label} marks the {step} step failed and keeps the reason", str(noted),
        )
        checks.ok(name not in str(noted.get("message")), f"{label} does not name the run's folder", str(noted))

    checks.equal(
        daily_path_reaches(SCRIPT.read_text()), (True, {"do_prices_refresh"}), FENCE_LABEL,
    )
    checks.equal(
        daily_path_reaches(SCRIPT.read_text().replace("pipeline_routes.do_prices_refresh", "pipeline_routes.do_pipeline_export"))[1],
        {"do_pipeline_export"},
        "the callee check reads the callee: a swapped-in paid export is seen",
    )
    # The scanner reads the syntax tree, so an import-looking line inside a string, a multi-line
    # string or a comment (with comment openers and a lone quote in it) is text, never an import.
    hidden = (
        "\nTEXT = 'from cli.cmd_identify import run'\n"
        'BLOCK = """\nfrom cli.cmd_identify import run  # /* // don\'t\n"""\n'
        "# don't: import cli.cmd_identify\n"
    )
    checks.equal(
        daily_path_reaches(SCRIPT.read_text() + hidden), daily_path_reaches(SCRIPT.read_text()),
        "an import inside a string, a multi-line string or a comment with a lone quote is not reached",
    )
    checks.equal(
        daily_path_reaches(SCRIPT.read_text() + "\nfrom cli.cmd_identify import run\n")[0], False,
        "a dotted `from cli.cmd_identify import run` is seen: the fence matches the package, not only the bare name",
    )
    checks.equal(
        preload_calls(), PRELOAD_ALLOWED,
        "the overnight preload calls the worklist and the Trends press's own route and nothing else",
    )
    checks.equal(
        preload_calls(planted_helper_source()), PRELOAD_ALLOWED | {"do_pipeline_identify"},
        "a paid read reached through a helper one level down is seen",
    )


PRELOAD_ALLOWED = {"do_pipeline_worklist", "do_pipeline_trends"}


def preload_calls(source: str = ""):
    """Every `do_*` function and `module.attr` that `do_price_trends_preload` reaches, ONE LEVEL
    DEEP: a helper it calls is opened and its calls count too, so a paid read hidden behind a
    helper is seen. The allowed callees are not opened (they are the press's own route)."""
    tree = ast.parse(source or Path(pipeline_routes.__file__).read_text())
    funcs = {n.name: n for n in tree.body if isinstance(n, ast.FunctionDef)}
    modules = {
        (alias.asname or alias.name).split(".")[0]
        for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom)) for alias in n.names
    }

    def callees(fn):
        found = set()
        for n in ast.walk(fn):
            if isinstance(n, ast.Call):
                f = n.func
                if isinstance(f, ast.Name):
                    found.add(f.id)
                elif isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in modules:
                    found.add(f.value.id + "." + f.attr)
        return found

    first = callees(funcs["do_price_trends_preload"])
    reached = set(first)
    for name in first:
        if name in funcs and name not in PRELOAD_ALLOWED:
            reached |= callees(funcs[name])
    return {n for n in reached if n.startswith("do_") or "." in n}


def planted_helper_source() -> str:
    """The route module with a helper added to the preload that reaches a paid read."""
    source = Path(pipeline_routes.__file__).read_text()
    source = source.replace(
        "def do_price_trends_preload() -> dict:",
        "def _planted():\n    return do_pipeline_identify({})\n\n\ndef do_price_trends_preload() -> dict:", 1,
    )
    return source.replace("    work = do_pipeline_worklist([])", "    _planted()\n    work = do_pipeline_worklist([])", 1)


# ------------------------------------------------------------------ the nightly archive sweep
#
# The owner's word is "Nightly, on the Mac" (DEBT32). The daily job runs `archive sweep --write`
# after its refresh, in the same process, at the pace D222 saved, and stops where D222 stops.
# THE SEAM IS `job.run()` PLUS TWO STUBS: `do_prices_refresh` (the refresh) and `pricehistory.Market`
# (the host). The job's `say` goes to its log. Every case reads the store, the log and what the
# stubbed host was asked, never the job's wording beyond the few words each case names.

SWEEP_SKUS = ["70%02d" % n for n in range(1, 9)]
REFRESH_OK = {"ok": True, "steps": {"history": {"ok": True}}}
REFRESH_FAILED = {"ok": False, "steps": {}}
REFRESH_HISTORY_FAILED = {"ok": True, "steps": {"history": {"ok": False}}}
#: What `pipeline.dailyprices.run_pass` answers when the source's update is already saved.
DAILY_PASS_SKIPPED = {"day": "2026-10-27", "updated": "2026-10-27T03:30:00+0000", "skipped": True, "rows": 0, "failed": {}}


@contextmanager
def _daily_prices_stand_in(read=None):
    """`pipeline.dailyprices.run_pass` replaced by `read` (a Mock a case counts) or, with none, by one that
    answers "this update is already saved". Yields the Mock.

    A STAND-IN MODULE, NEVER A PATCH ON THE REAL ONE: it holds whether or not `pipeline/dailyprices.py` exists,
    and it keeps the TCGCSV read out of every case that is about the refresh or the sweep (their stubbed `Market`
    has no `groups`, and they count the Markets built). So the job reaches the read only as
    `from pipeline import dailyprices` and `dailyprices.run_pass(...)`, looked up when it runs, and builds no
    `Market` for it in the script itself.
    """
    read = read if read is not None else mock.Mock(return_value=DAILY_PASS_SKIPPED)
    stand_in = types.SimpleNamespace(run_pass=read)
    import pipeline
    # ONE KEY IS PUT BACK, NEVER THE WHOLE `sys.modules`: `_run_main` execs the job script in here, and a module
    # first imported inside (`launchagent`, a lazy `server.tcg_export`) must stay, or a later import would make a
    # second copy that a patch on the first never reaches.
    key, absent = "pipeline.dailyprices", object()
    saved = sys.modules.get(key, absent)
    sys.modules[key] = stand_in
    try:
        with mock.patch.object(pipeline, "dailyprices", stand_in, create=True):
            yield read
    finally:
        if saved is absent:
            sys.modules.pop(key, None)
        else:
            sys.modules[key] = saved


class _Host:
    """What the stubbed host saw. `refuse_after` is how many SKUs it answers before it answers HTTP
    403 to every later one (None: never; 0: from the very first, with no earlier success). `empty`
    answers every SKU with a strip that holds no bucket. `during` is called each time the sweep asks
    the host, so a case can look at the world mid-sweep. The counters live here, not on a Market,
    because the backoff builds a second Market. `refusal` is the text the reader writes for an HTTP
    403, got from the reader's own raise path once, here, so the stub never types it."""

    def __init__(self, refuse_after=None, empty=False, during=None):
        self.refuse_after = refuse_after
        self.empty = empty
        self.during = during
        self.asked = []
        self.built = []
        self.refusal = price_refusals.folded_history_refusal(product_id=42)

    def market(self):
        host = self

        class StubMarket:
            def __init__(self, cache_dir=None, fetcher=None, courtesy_delay=0.0, now=None, user_agent=""):
                host.built.append(courtesy_delay)
                self.requests = 0

            def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
                if host.during:
                    host.during()
                readings, refusals = {}, {}
                for row in rows:
                    sku = row.get("TCGplayer Id", "")
                    host.asked.append(sku)
                    self.requests += len(ranges)
                    if host.refuse_after is not None and len(host.asked) > host.refuse_after:
                        refusals[sku] = host.refusal
                        continue
                    readings[sku] = HistoryReading(sku=sku, product_id=42, series={
                        r: Series(
                            sku=sku, product_id=42, range=r, variant="Normal", condition="Near Mint",
                            language="English", total_quantity_sold=1, total_transaction_count=1,
                            buckets=() if host.empty else (HistoryBucket(
                                start=date(2026, 9, 1), market=Decimal("1.00"), quantity=1, transactions=1,
                                low=Decimal("1.00"), high=Decimal("1.00"),
                            ),),
                        )
                        for r in ranges
                    })
                return readings, refusals

        return StubMarket


def _seed_sweep_store(skus) -> None:
    """The cards the sweep walks, and one bucket from an earlier pass for a SKU no card carries
    (D219: a pass never deletes a bucket it did not mention)."""
    with Store().write() as writable:
        for n, sku in enumerate(skus, start=1):
            writable.inventory.cards["1:%d" % n] = Card(
                box=1, index=n, sku=sku, name="Card " + sku, number="%03d" % n, printed_total="132",
                set_name="ME01: Mega Evolution", game="pokemon", condition="Near Mint",
            )
        writable.archive.upsert({"OLD1:month:2025-01-01": _bucket("OLD1", "2025-01-01", "3.00", 1)})


@contextmanager
def _daily_job(home: Path):
    """The job script, loaded with HOME in the throwaway home so its log (`~/.banchi`) is never the
    owner's. A log outside `home` is a failed case, not a write to the owner's file."""
    with mock.patch.dict(os.environ, {"HOME": str(home)}):
        sys.path.insert(0, str(SCRIPT.parent))
        try:
            spec = importlib.util.spec_from_file_location("price_refresh_daily_under_test", SCRIPT)
            job = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(job)
        finally:
            sys.path.remove(str(SCRIPT.parent))
        yield job


def _refresh_patch(refresh):
    """`do_prices_refresh` stubbed: a dict is its answer, a callable is its body. The patch counts the calls."""
    kind = {"side_effect": refresh} if callable(refresh) else {"return_value": refresh}
    return mock.patch.object(pipeline_routes, "do_prices_refresh", **kind)


def _refresh_stub(ok: bool = True):
    """A refresh that leaves the notes the real one leaves (`_prices_refresh_steps` writes the top-level
    note through `pricerefresh.run`, then one step note as each step ends). A once-per-day guard reads
    those notes, and a bare answer leaves none."""
    def fetch() -> dict:
        if not ok:
            raise RuntimeError("the refresh stub failed")
        return {"live_rows": 1}

    def refresh(*_args, **_kwargs):
        pricerefresh.run(fetch)
        for step in ("listings", "catalog", "join", "history"):
            pricerefresh.note_step(step, ok)
        return {"ok": ok, "steps": pricerefresh.read_status()["steps"], "live": {}}

    return refresh


def _run_daily(home: Path, refresh: dict, host: _Host, chunk: int = 2, daily=None):
    """One run of the job: `(exit code, log lines, error)`. Chunks of `chunk` SKUs so a few SKUs
    make several commits (D224). `fetch_json` raises: a path past the stubbed market fails loudly. `daily` is the
    Mock standing in for the daily TCGCSV read (`_daily_prices_stand_in`); none means one that says its update is already saved."""
    with _daily_job(home) as job:
        log = Path(job.LOG)
        if home.resolve() not in log.resolve().parents:
            return None, [], "the job's log is outside the throwaway home: " + str(log)
        code = error = None
        with _refresh_patch(refresh), _daily_prices_stand_in(daily), \
                mock.patch.object(pricehistory, "Market", host.market()), \
                mock.patch.object(pricehistory, "fetch_json", side_effect=AssertionError("network past the stub")), \
                mock.patch.object(archive_walk, "CHUNK_SKUS", chunk):
            try:
                code = job.run()
            except Exception as exc:  # noqa: BLE001 a crash is a failed case with its own sentence
                error = "%s: %s" % (type(exc).__name__, exc)
        return code, (log.read_text().splitlines() if log.exists() else []), error


def _said(lines, *words) -> bool:
    return any(all(w in line.lower() for w in words) for line in lines)


def _archived_skus() -> list:
    return sorted({b.sku for b in Store().read().archive.entries.values()})


def _step_note(name: str) -> dict:
    """One step of the `#/pricing` note the job left, `{}` when it left none."""
    return ((pricerefresh.read_status() or {}).get("steps") or {}).get(name) or {}


def _archive_note() -> dict:
    """The `archive` step of the `#/pricing` note the job left, `{}` when it left none."""
    return _step_note("archive")


def check_daily_job_sweeps_after_refresh(checks: Checks) -> None:
    """After a good refresh the job runs `archive sweep --write`, starting at the pace D222 saved.

    WRITE ON IS READ OFF THE STORE: a preview makes no request and writes nothing (D224), so
    buckets in the archive for every subject mean the walk ran and committed.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a good refresh is followed by `archive sweep --write` at the saved pace")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        archive_walk.save_pace(
            cmd_pricearchive.market_cache_dir() / "throttle-pace.json", 0.37,
            requests_made=800, elapsed_seconds=80, at=1,
        )
        host = _Host()
        code, lines, error = _run_daily(home, REFRESH_OK, host)
        checks.equal(error, None, "the job ran to its end")
        checks.equal(code, 0, "a good refresh and a whole sweep end the job with exit 0")
        checks.equal(sorted(host.asked), SWEEP_SKUS[:3], "the host was asked once for every card's SKU")
        checks.equal(host.built, [0.37], "the one Market was built at the pace the last throttle saved (D222)")
        checks.equal(
            _archived_skus(), sorted(["OLD1"] + SWEEP_SKUS[:3]),
            "write is on: every subject's buckets are committed, and the earlier bucket stays (D219)",
        )
        checks.equal(
            len(Store().read().archive.entries), 1 + 3 * len(pricehistory.RANGES),
            "one bucket per subject per range",
        )
        checks.ok(_said(lines, "archive sweep"), "the log has an `archive sweep` line", "\n".join(lines)[-400:])


def check_daily_job_failed_refresh_skips_sweep(checks: Checks) -> None:
    """A refresh that failed skips the sweep, asks the host nothing, and the log says why.

    THE FAILED REFRESH'S OWN VERDICT STANDS: the job still ends with exit 1, so the sweep's
    absence is not a quiet success. Two failures: the refresh itself, and its sales-history step
    (the job's existing definition of a good run).
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a failed refresh skips the sweep, and the log says so")
    for label, refresh in (("refresh failed", REFRESH_FAILED), ("sales-history step failed", REFRESH_HISTORY_FAILED)):
        with isolated_home() as home:
            _seed_sweep_store(SWEEP_SKUS[:3])
            host = _Host()
            code, lines, error = _run_daily(home, refresh, host)
            checks.equal(error, None, "%s: the job ran to its end" % label)
            checks.equal(code, 1, "%s: the job still ends with exit 1" % label)
            checks.equal((host.built, host.asked), ([], []), "%s: no Market is built and the host is asked nothing" % label)
            checks.equal(_archived_skus(), ["OLD1"], "%s: nothing new is archived" % label)
            checks.ok(
                _said(lines, "archive sweep", "skipped", "refresh"),
                "%s: the log says the archive sweep was skipped because of the refresh" % label,
                "\n".join(lines)[-400:],
            )


def check_daily_job_sweep_stops_on_second_throttle(checks: Checks) -> None:
    """Two throttle answers in a row stop the sweep. What it already committed stays (D222, D224).

    EIGHT SKUS IN CHUNKS OF TWO: chunk 1 is answered, chunk 2 is refused (the one backoff), chunk 3
    is refused again (the stop). Chunk 4 is never asked for, and the job does not re-run the sweep
    to try again. The second pace is not asserted: with no time passing it is the floor.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a second throttle stops it, committed buckets stay")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS)
        host = _Host(refuse_after=2)
        code, lines, error = _run_daily(home, REFRESH_OK, host)
        checks.equal(error, None, "the job ran to its end")
        checks.equal(len(host.asked), 6, "the host was asked for chunks 1 to 3 and never for chunk 4")
        checks.equal(len(set(host.asked)), 6, "no SKU was asked twice: the job does not retry a stopped sweep")
        checks.equal(len(host.built), 2, "one Market at the start and one after the single backoff")
        archived = _archived_skus()
        checks.equal(len(archived), 3, "the archive holds chunk 1's two SKUs and the earlier bucket's SKU, nothing else")
        checks.equal(
            archived, sorted(["OLD1"] + host.asked[:2]),
            "chunk 1's buckets stay in the archive, nothing from the refused chunks, and the earlier bucket stays",
        )
        saved = {}
        pace_file = cmd_pricearchive.market_cache_dir() / "throttle-pace.json"
        if pace_file.exists():
            saved = json.loads(pace_file.read_text("utf-8"))
        checks.ok(
            saved.get("measured_from_requests", 0) > 0,
            "the throttle's measured pace is saved for the next night (D222)", str(saved),
        )
        checks.ok(
            _said(lines, "archive sweep", "throttl"),
            "the log says the archive sweep met a throttle and stopped", "\n".join(lines)[-400:],
        )
        checks.equal(_archive_note().get("ok"), False, "a sweep that stopped is not ok in the `archive` step of the note")


def check_daily_job_sweep_stops_on_first_refusal(checks: Checks) -> None:
    """A host that answers HTTP 403 from the very first SKU, with no earlier success, stops the
    sweep, and the job records `archive` as not ok (D222, D224).

    NO EARLIER SUCCESS IS THE CASE `classify_refusals` leaves as an authorization guess, so the
    sweep's throttle test (which needs a prior answer) never fires on it: every chunk is asked
    for, 0 buckets are written, and the note used to say "Price archive swept.". EIGHT SKUS IN
    CHUNKS OF TWO, so a sweep that never stops asks for all eight.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a 403 from the first SKU stops it, and the note says it failed")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS)
        host = _Host(refuse_after=0)
        code, lines, error = _run_daily(home, REFRESH_OK, host)
        note = _archive_note()
        checks.equal(error, None, "the job ran to its end")
        checks.ok(
            0 < len(host.asked) < len(SWEEP_SKUS),
            "the sweep stops: the host is asked, and never for every chunk",
            "asked %d of %d: %s" % (len(host.asked), len(SWEEP_SKUS), host.asked),
        )
        checks.equal(_archived_skus(), ["OLD1"], "nothing new is archived, and the earlier bucket stays (D219)")
        checks.equal(note.get("ok"), False, "the `archive` step of the note is not ok")
        checks.ok(
            "price archive swept" not in str(note.get("message")).lower(),
            "the note does not say the price archive was swept", str(note),
        )


def check_daily_job_empty_sweep_is_ok(checks: Checks) -> None:
    """A sweep whose every SKU answered with no sale is ok, and is not asked again that day.

    THE HOST ANSWERS EVERY SKU WITH AN EMPTY STRIP: no refusal, no throttle, nothing to write. A card
    that never sold has no bucket, so it never looks fresh (freshness is read off buckets) and every
    sweep asks for it again. A rule that called this a failure made the note red every night and sent
    the next run back to the host. NOT OK IS A PASS THAT STOPPED: a refusal or a throttle that ended
    it (the two cases below this one) or an unreadable store. THE STORE'S OWN PASS RECORD PROVES THE
    FIXTURE: every card requested, none refused. An empty strip is not counted as answered there.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — every SKU answered, no sales: ok, and not asked twice in a day")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        host = _Host(empty=True)
        code, lines, error = _run_daily(home, REFRESH_OK, host)
        note = _archive_note()
        checks.equal(error, None, "the job ran to its end")
        checks.equal(sorted(host.asked), SWEEP_SKUS[:3], "the host was asked for every card")
        checks.equal(
            {(row["requested"], row["refused"]) for row in Store().read().archive.sources_payload()}, {(3, 0)},
            "the store's pass record: 3 cards requested and none refused, so this is no refusal's case",
        )
        checks.equal(_archived_skus(), ["OLD1"], "0 buckets are written, and the earlier bucket stays (D219)")
        checks.equal(note.get("ok"), True, "the `archive` step of the note is ok")
        again = _Host()
        _run_daily(home, REFRESH_OK, again)
        checks.equal(
            (again.built, again.asked), ([], []),
            "the next run that day builds no Market and asks the host nothing: ok is what ends the day's sweep",
        )


def check_daily_job_reads_daily_prices_whatever_the_refresh_did(checks: Checks) -> None:
    """The daily TCGCSV read (`pipeline.dailyprices.run_pass`) runs on every start of the job: after a good
    refresh, after a failed one, after one whose sales-history step failed, over a sweep that stops early, and
    under `--no-sweep`. The refresh does not feed it (D325), so a refresh's verdict is not its.

    THE READ IS A STAND-IN HERE (`_daily_prices_stand_in`): its own cases, the source-update guard included,
    are `harness/tests/t7/daily_prices.py`. What is proved is THAT the job calls it, with the User-Agent knob's
    value (`pricehistory.AGENT_ENV`, the one knob, never a second), and that the job's own verdict is not the
    read's: a failed refresh still ends exit 1 and still skips the sweep, a good one ends 0. The job does not
    guard the update itself: the read does, so every start calls it. Two failed refreshes (the refresh itself,
    and its sales-history step) are the job's own definition of a failed run. THE STOPPED SWEEP IS A REAL ONE:
    eight SKUs and a host that refuses from the first, as `check_daily_job_sweep_stops_on_first_refusal` builds
    it. THE MANUAL PRESS IS READ OFF `make -n` (`_make_price_refresh_argv`): `make price-refresh` passes `--now
    --no-sweep`, and the read still follows its good refresh, with no sweep started.
    """
    checks.note("")
    checks.note("DAILY JOB DAILY PRICES — on every start: after a good or a failed refresh, over a stopped sweep, under `--no-sweep`")
    arms = (
        ("good refresh", REFRESH_OK, _Host(), 0),
        ("good refresh, the sweep stopped early", REFRESH_OK, _Host(refuse_after=0), 0),
        ("refresh failed", REFRESH_FAILED, _Host(), 1),
        ("sales-history step failed", REFRESH_HISTORY_FAILED, _Host(), 1),
    )
    for label, refresh, host, exit_code in arms:
        with isolated_home() as home, mock.patch.dict(os.environ, {pricehistory.AGENT_ENV: "job-agent/1.0"}):
            _seed_sweep_store(SWEEP_SKUS)
            read = mock.Mock(return_value=DAILY_PASS_SKIPPED)
            code, lines, error = _run_daily(home, refresh, host, daily=read)
            checks.equal(error, None, "%s: the job ran to its end" % label)
            checks.equal(read.call_count, 1, "%s: the daily read is called once" % label)
            checks.equal(
                (read.call_args.kwargs if read.call_args else {}).get("user_agent"), "job-agent/1.0",
                "%s: the read is handed the User-Agent knob's value" % label,
            )
            checks.equal(code, exit_code, "%s: the job's own verdict is unchanged, exit %d" % (label, exit_code))
            if label.endswith("stopped early"):
                checks.ok(
                    _said(lines, "archive sweep", "stopped early"),
                    "%s: the sweep did stop, so this arm is the independence case" % label, "\n".join(lines)[-400:],
                )
            if exit_code:
                checks.equal(
                    (host.built, host.asked), ([], []),
                    "%s: the sweep is still skipped: no Market is built and the host is asked nothing" % label,
                )
    manual = _make_price_refresh_argv()
    checks.ok(manual is not None, "`make price-refresh` runs the daily job script, the argv this check reads", str(manual))
    if manual is None:
        return
    with isolated_home() as home, mock.patch.dict(os.environ, {pricehistory.AGENT_ENV: "job-agent/1.0"}):
        _seed_sweep_store(SWEEP_SKUS[:3])
        host, read = _Host(), mock.Mock(return_value=DAILY_PASS_SKIPPED)
        code, error, refreshed = _run_main(home, manual[0], host, manual[1], daily=read)
        checks.equal((error, code, refreshed), (None, 0, 1), "`make price-refresh`: a good refresh, exit 0")
        checks.equal(read.call_count, 1, "`make price-refresh` (no sweep): the daily read is called once")
        checks.equal(
            (read.call_args.kwargs if read.call_args else {}).get("user_agent"), "job-agent/1.0",
            "`make price-refresh`: the read is handed the User-Agent knob's value",
        )
        checks.equal((host.built, host.asked), ([], []), "`make price-refresh` still starts no sweep: no Market is built, the host is asked nothing")


def check_daily_job_notes_each_daily_read(checks: Checks) -> None:
    """Each pass of the daily TCGCSV read is one step on the `#/pricing` note, `daily_prices`: not ok with a
    sentence when a group failed or the pass raised, ok when it was clean or skipped.

    THE READ IS A STAND-IN (`_daily_prices_stand_in`), answering what a real pass answers (the shape is
    `pipeline/dailyprices.py:run_pass`'s). The note is read back through `pricerefresh.read_status`, the
    way the screen reads it. A PASS THAT RAISED (an unreadable stamp, a host that is down) is a failed pass,
    and the job still ends exit 0: the read never fails the job.
    """
    checks.note("")
    checks.note("DAILY JOB DAILY PRICES NOTE — a pass with a failed group or an error is a not-ok step with a sentence; a clean or skipped one is ok")
    clean = {"day": "2026-10-27", "updated": "2026-10-27T03:30:00+0000", "skipped": False, "rows": 4, "failed": {}}
    group_failed = {**clean, "rows": 3, "failed": {102: "The price service answered 'internal server error'. Try again in a moment."}}
    arms = (
        ("a clean pass", mock.Mock(return_value=clean), True),
        ("a skipped pass", mock.Mock(return_value=DAILY_PASS_SKIPPED), True),
        ("a pass with a failed group", mock.Mock(return_value=group_failed), False),
        ("a pass that raised", mock.Mock(side_effect=pricehistory.Unreachable("The price service sent a last-updated time that could not be read.")), False),
    )
    for label, read, ok in arms:
        with isolated_home() as home:
            code, _lines, error = _run_daily(home, REFRESH_OK, _Host(), daily=read)
            note = _step_note("daily_prices")
            checks.equal((error, code, read.call_count), (None, 0, 1), "%s: the job ran to its end, exit 0, and called the read once" % label)
            checks.equal(note.get("ok"), ok, "%s: the `daily_prices` step is %s" % (label, "ok" if ok else "not ok"))
            if not ok:
                checks.ok(bool(str(note.get("message") or "").strip()), "%s: the step carries a sentence" % label, str(note))


def check_daily_job_second_run_same_day_skips_sweep(checks: Checks) -> None:
    """Once today's sweep finished, a second job run on the same US Central day sweeps nothing.

    `hermetic` pins the Central day for the whole check, so both runs are on one day however long
    they take. The refresh here is a bare stub that leaves no step notes, so only the sweep's own
    guard is under test; the refresh's guard is `check_daily_job_login_run_does_the_day_once`. A
    sweep that STOPPED is not finished: the next run that day resumes it, so "skip" is not "skip
    after any earlier try".
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a finished sweep is not run twice in one US Central day")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        first, second = _Host(), _Host()
        code1, _, error1 = _run_daily(home, REFRESH_OK, first)
        code2, lines2, error2 = _run_daily(home, REFRESH_OK, second)
        checks.equal((error1, code1, sorted(first.asked)), (None, 0, SWEEP_SKUS[:3]), "the first run sweeps every card")
        checks.equal((error2, code2), (None, 0), "the second run ends with exit 0")
        checks.equal((second.built, second.asked), ([], []), "the second run builds no Market and asks the host nothing")
        checks.ok(
            _said(lines2, "archive sweep", "skipped", "today"),
            "the second run's log says the sweep was skipped because today's finished", "\n".join(lines2)[-400:],
        )
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS)
        stopped, resumed = _Host(refuse_after=2), _Host()
        _run_daily(home, REFRESH_OK, stopped)
        _, lines, error = _run_daily(home, REFRESH_OK, resumed)
        checks.equal(error, None, "the run after a stopped sweep ran to its end")
        checks.ok(bool(resumed.asked), "a stopped sweep is not finished: the next run that day asks the host again", "\n".join(lines)[-400:])
        checks.equal(
            _archived_skus(), sorted(["OLD1"] + SWEEP_SKUS),
            "the resumed run completes the archive for every card, and the earlier bucket stays (D219)",
        )


# What `launchagent.agent` on main puts in the installed job's argv after the script: nothing. An
# owner's plist that is already loaded runs `price-refresh-daily.py` with no flag, and "nightly, on
# the Mac" must not need a reinstall to start working.
INSTALLED_JOB_ARGV: list = []


def _make_price_refresh_argv():
    """`(script arguments, environment words before the interpreter)` as `make price-refresh` runs
    the script, read off `make -n` so a Makefile edit is seen. `None` when the recipe does not run
    the daily script at all."""
    shown = subprocess.run(
        ["make", "-n", "-C", str(SCRIPT.parent.parent), "price-refresh", "ARGS="],
        capture_output=True, text=True, check=False,
    ).stdout
    for line in shown.splitlines():
        try:
            words = shlex.split(line)
        except ValueError:
            continue
        for at, word in enumerate(words):
            if word.endswith(SCRIPT.name):
                env = dict(w.split("=", 1) for w in words[:at] if "=" in w and w.split("=", 1)[0].isidentifier())
                return words[at + 1:], env
    return None


def _run_main(home: Path, argv: list, host: _Host, env: dict = None, chunk: int = 2, refresh=REFRESH_OK, daily=None, root: Path = None):
    """The job script run as `python scripts/price-refresh-daily.py <argv>`, its `__main__` block
    (argument parser and run lock) included: `(exit code, error, refresh calls)`. The log and the
    lock handle are checked to be in the throwaway home. `--agent` would install a launchd job, so
    it is refused here before anything runs. `refresh` is `_refresh_patch`'s. `daily` is `_run_daily`'s.
    `root`, when given, is the checkout the script takes itself to stand in."""
    assert "--agent" not in argv, "a check never installs the owner's launchd job"
    namespace = {"__name__": "__main__", "__file__": str(root / "scripts" / SCRIPT.name if root else SCRIPT)}
    code = error = None
    with mock.patch.dict(os.environ, {"HOME": str(home), **(env or {})}), mock.patch.object(sys, "argv", [str(SCRIPT), *argv]), \
            _refresh_patch(refresh) as called, _daily_prices_stand_in(daily), \
            mock.patch.object(pricehistory, "Market", host.market()), \
            mock.patch.object(pricehistory, "fetch_json", side_effect=AssertionError("network past the stub")), \
            mock.patch.object(archive_walk, "CHUNK_SKUS", chunk):
        sys.path.insert(0, str(SCRIPT.parent))
        try:
            exec(compile(SCRIPT.read_text(), str(SCRIPT), "exec"), namespace)  # noqa: S102 the repo's own script
        except SystemExit as stop:
            code = stop.code or 0
        except Exception as exc:  # noqa: BLE001 a crash is a failed case with its own sentence
            error = "%s: %s" % (type(exc).__name__, exc)
        finally:
            sys.path.remove(str(SCRIPT.parent))
            if namespace.get("lock"):
                namespace["lock"].close()
        log = Path(namespace["LOG"]) if "LOG" in namespace else None
        if log is not None and home.resolve() not in log.resolve().parents:
            error = "the job's log is outside the throwaway home: " + str(log)
    return code, error, called.call_count


def check_installed_job_sweeps_without_reinstall(checks: Checks) -> None:
    """The job already loaded in launchd (no flag after the script) sweeps; `make price-refresh` does not.

    THE INSTALLED PLIST CANNOT BE CHANGED FROM HERE: an owner who does not reinstall keeps the argv
    `launchagent.agent` wrote before (`INSTALLED_JOB_ARGV`). So the script's default run is the
    nightly run. The manual press is the other way round: a read now, over this store, that starts
    no sweep unless asked. Both go through the script's `__main__`, the way each real caller does.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — the installed job sweeps with no reinstall, the manual press does not")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        host = _Host()
        code, error, refreshed = _run_main(home, INSTALLED_JOB_ARGV, host)
        checks.equal((error, code, refreshed), (None, 0, 1), "an installed job (no flag) refreshes once and ends with exit 0")
        checks.equal(sorted(host.asked), SWEEP_SKUS[:3], "an installed job (no flag) sweeps: the host is asked for every card")
        checks.equal(
            _archived_skus(), sorted(["OLD1"] + SWEEP_SKUS[:3]),
            "an installed job (no flag) commits the buckets, and the earlier bucket stays (D219)",
        )
    manual = _make_price_refresh_argv()
    checks.ok(manual is not None, "`make price-refresh` runs the daily job script, the argv this check reads", str(manual))
    if manual is None:
        return
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        host = _Host()
        code, error, refreshed = _run_main(home, manual[0], host, manual[1])
        checks.equal((error, code, refreshed), (None, 0, 1), "`make price-refresh` refreshes once and ends with exit 0")
        checks.equal((host.built, host.asked), ([], []), "`make price-refresh` starts no sweep: no Market is built, the host is asked nothing")
        checks.equal(_archived_skus(), ["OLD1"], "`make price-refresh` archives nothing new")


def check_daily_job_sweep_holds_the_refresh_lock(checks: Checks) -> None:
    """While the sweep reads from the host, a refresh that starts is turned away: the sweep holds `refresh_lock`.

    The "Refresh now" press on `#/pricing` shares that lock with the job. A refresh mid-sweep would be
    a second caller on the host the sweep paces itself against. THE PROBE IS THE LOCK'S OWN
    NON-BLOCKING TRY, made each time the host is asked: `False` is what a refresh that waits and a
    refresh that is refused both get. `do_prices_refresh` itself is not called here: with the lock
    free it would fetch. The job runs through its `__main__`, the way launchd runs it.
    """
    checks.note("")
    checks.note("DAILY JOB SWEEP — a refresh that starts mid-sweep gets no lock, and the lock is free after")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        probes = []

        def probe() -> None:
            with pricerefresh.refresh_lock() as held:
                probes.append(held)

        host = _Host(during=probe)
        code, error, _ = _run_main(home, INSTALLED_JOB_ARGV, host)
        checks.equal((error, code), (None, 0), "the job ran to its end with exit 0")
        checks.equal(sorted(host.asked), SWEEP_SKUS[:3], "the host was asked for every card")
        checks.ok(
            bool(probes) and not any(probes),
            "every refresh that tried to start while the sweep read got no lock", "tries, lock got: %s" % probes,
        )
        with pricerefresh.refresh_lock() as held:
            checks.ok(held, "the lock is free again once the job has ended")


def check_installed_job_runs_at_login(checks: Checks) -> None:
    """The installed launchd job carries `RunAtLoad`, so a Mac that was off at 05:15 runs it at login.

    THE OWNER'S WORD: "if the day is a new day when my mac is on, just get it done then". The plist
    is what the job's own `agent(False)` writes, into the throwaway home, with `launchctl` a
    recorder: the owner's loaded job is never touched. The case stops before installing if the
    home is not the throwaway one. A linked worktree's `.git` is a file and makes the installer
    refuse, so the root is a folder in the throwaway home.
    """
    checks.note("")
    checks.note("DAILY JOB — the installed plist runs the job at login as well as at 05:15")
    with isolated_home() as home, _daily_job(home) as job:
        if not checks.equal(Path.home().resolve(), home.resolve(), "the plist goes to the throwaway home, never the owner's LaunchAgents"):
            return
        root = home / "main-checkout"
        root.mkdir()
        launchctl = mock.Mock(return_value=mock.Mock(returncode=0, stderr=""))
        with mock.patch.object(job, "ROOT", root), mock.patch.object(job.launchagent.subprocess, "run", launchctl):
            code = job.agent(False)
        path = home / "Library" / "LaunchAgents" / (job.LABEL + ".plist")
        plist = plistlib.loads(path.read_bytes()) if path.exists() else {}
        checks.equal(code, 0, "the install ends with exit 0")
        checks.ok(bool(plist), "the plist was written into the throwaway home", str(path))
        checks.equal(plist.get("RunAtLoad"), True, "the plist runs the job at login (RunAtLoad)")
        checks.ok("StartCalendarInterval" in plist, "the plist keeps its daily time")
        checks.equal(plist.get("ProgramArguments", [])[2:], INSTALLED_JOB_ARGV, "the plist passes the flags the sweeping job is read with")
        checks.ok(
            bool(launchctl.call_args_list) and all(call.args[0][0] == "launchctl" for call in launchctl.call_args_list),
            "the only commands the install ran were launchctl, and the recorder took them",
        )


def check_daily_job_login_run_does_the_day_once(checks: Checks) -> None:
    """A run at login on a day whose refresh and sweep finished does nothing; a new day does both again.

    THE OWNER'S WORD: "if the day is a new day when my mac is on, just get it done then". With
    `RunAtLoad` the job can start many times a day, and each start that reached the host would be
    a second live fetch from the seller portal and a second sweep. THE GUARD IS "FINISHED TODAY",
    never "tried today": a failed refresh and a stopped sweep are run again by the next start.
    The refresh and the sweep are two guards: a finished refresh is not repeated when only the sweep
    is left, and a refresh skipped as done must not skip the sweep. The stub refresh leaves the
    step notes the real one leaves. The day is `store/clock`'s (US Central), moved two days on for
    the new day, so a 25-hour day or a run across midnight cannot make it flaky. Every start is
    the installed job's own argv through the script's `__main__`.
    """
    checks.note("")
    checks.note("DAILY JOB — a login run does the day's refresh and sweep once, and a new day again")
    argv = INSTALLED_JOB_ARGV
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        first, login = _Host(), _Host()
        c1, e1, r1 = _run_main(home, argv, first, refresh=_refresh_stub())
        c2, e2, r2 = _run_main(home, argv, login, refresh=_refresh_stub())
        checks.equal((e1, c1, r1, sorted(first.asked)), (None, 0, 1, SWEEP_SKUS[:3]), "the first run of the day refreshes once and sweeps every card")
        checks.equal((e2, c2, r2), (None, 0, 0), "a run at login on that day ends with exit 0 and asks for no refresh")
        checks.equal((login.built, login.asked), ([], []), "it builds no Market and asks the host nothing for the sweep")
        _seed_sweep_store(SWEEP_SKUS[:4])  # one card arrived since; the other three are still fresh
        tomorrow = clock._current() + timedelta(days=2)
        later = _Host()
        with mock.patch.object(clock, "_current", lambda: tomorrow):
            c3, e3, r3 = _run_main(home, argv, later, refresh=_refresh_stub())
        checks.equal(
            (e3, c3, r3, later.asked), (None, 0, 1, [SWEEP_SKUS[3]]),
            "on the next US Central day the job refreshes again and sweeps the card it has not read",
        )
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS)
        stopped, login = _Host(refuse_after=2), _Host()
        _run_main(home, argv, stopped, refresh=_refresh_stub())
        c2, e2, r2 = _run_main(home, argv, login, refresh=_refresh_stub())
        checks.equal((e2, c2, r2), (None, 0, 0), "refresh finished and sweep stopped: the login run asks for no new refresh")
        checks.ok(bool(login.asked), "it still resumes the sweep that stopped: the host is asked again")
        checks.equal(_archived_skus(), sorted(["OLD1"] + SWEEP_SKUS), "and the resumed sweep completes the archive")
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        c1, e1, r1 = _run_main(home, argv, _Host(), refresh=_refresh_stub(ok=False))
        c2, e2, r2 = _run_main(home, argv, _Host(), refresh=_refresh_stub())
        checks.equal((e1, c1, r1), (None, 1, 1), "a refresh that failed ends its run with exit 1")
        checks.equal((e2, c2, r2), (None, 0, 1), "the next run that day refreshes again: a failed refresh is not a finished one")


def _primary_checkout(home: Path, head: str) -> Path:
    """A primary checkout (`.git` is a folder) with a local `main`, its HEAD on the branch `head`."""
    root = home / "main-checkout"
    (root / ".git" / "refs" / "heads").mkdir(parents=True)
    (root / ".git" / "refs" / "heads" / "main").write_text("0" * 40 + "\n")
    (root / ".git" / "HEAD").write_text("ref: refs/heads/%s\n" % head)
    return root


def check_daily_job_off_main_writes_nothing(checks: Checks) -> None:
    """A primary checkout that is off main: the job tries one sync, then reads and writes nothing but
    a note Pricing shows (D158, D176). On main, and with `BANCHI_SERVE_MAIN=off`, it runs. The note
    is left only when a refresh was due: after today's finished one, no price read is skipped.

    THE CHECKOUT IS A THROWAWAY FOLDER and `primary_sync.sync` is a recorder, so no git command moves
    anything. `serve.off_main` itself is the real one, reading that folder.
    """
    checks.note("")
    checks.note("DAILY JOB — off main it tries one sync, then skips with a note; on main it runs")
    synced = mock.Mock(return_value=serve.primary_sync._quiet("off"))
    for label, head, env, runs_it in (
        ("off main", "claude/unfinished", {}, False),
        ("on main", "main", {}, True),
        ("off main with BANCHI_SERVE_MAIN=off", "claude/unfinished", {serve.SERVE_MAIN_ENV: "off"}, True),
    ):
        synced.reset_mock()
        with isolated_home() as home, mock.patch.dict(os.environ), \
                mock.patch.object(serve.primary_sync, "sync", synced), mock.patch.object(scripts_sync, "sync", synced):
            os.environ.pop(serve.SERVE_MAIN_ENV, None)
            os.environ.pop(serve.primary_sync.SYNC_ENV, None)
            _seed_sweep_store(SWEEP_SKUS[:3])
            root = _primary_checkout(home, head)
            host, daily = _Host(), mock.Mock(return_value=DAILY_PASS_SKIPPED)
            _, error, refreshed = _run_main(home, INSTALLED_JOB_ARGV, host, env, daily=daily, root=root)
            checks.equal(error, None, "%s: the job ran to its end" % label)
            did = (refreshed, daily.call_count, bool(host.asked))
            if runs_it:
                checks.equal(did, (1, 1, True), "%s: the job refreshes, reads the daily prices and sweeps" % label)
                continue
            checks.equal(did, (0, 0, False), "%s: no refresh, no daily price read and no sweep" % label)
            checks.equal(_archived_skus(), ["OLD1"], "%s: nothing new is in the archive" % label)
            checks.equal(synced.call_count, 1, "%s: one sync is tried" % label)
            checks.ok(
                bool(synced.call_args) and (synced.call_args.kwargs.get("confirm") or synced.call_args.args[1:2] == (True,)),
                "%s: the sync is one that may move the checkout, not a preview" % label, str(synced.call_args),
            )
            note = pipeline_routes.do_prices_refresh_state().get("note") or {}
            said = str((note.get("skipped") or {}).get("message") or "")
            checks.ok(
                "main" in said.lower(),
                "%s: the note Pricing reads says the job was skipped, and names main" % label, "note: %s" % note,
            )
    _off_main_after_the_day_finished(checks, synced)


def _off_main_after_the_day_finished(checks: Checks, synced: mock.Mock) -> None:
    """Today's refresh finishes on main, then the checkout leaves main: a login start, then a press."""
    manual = _make_price_refresh_argv()
    checks.ok(manual is not None, "`make price-refresh` runs the daily job script, the argv this check reads", str(manual))
    if manual is None:
        return
    with isolated_home() as home, mock.patch.dict(os.environ), \
            mock.patch.object(serve.primary_sync, "sync", synced), mock.patch.object(scripts_sync, "sync", synced):
        os.environ.pop(serve.SERVE_MAIN_ENV, None)
        os.environ.pop(serve.primary_sync.SYNC_ENV, None)
        _seed_sweep_store(SWEEP_SKUS[:3])
        root = _primary_checkout(home, "main")
        _, error, refreshed = _run_main(home, INSTALLED_JOB_ARGV, _Host(), refresh=_refresh_stub(), root=root)
        checks.equal((error, refreshed), (None, 1), "the day's refresh finishes on main")
        (root / ".git" / "HEAD").write_text("ref: refs/heads/claude/unfinished\n")

        synced.reset_mock()
        host = _Host()
        _, error, refreshed = _run_main(home, INSTALLED_JOB_ARGV, host, refresh=_refresh_stub(), root=root)
        checks.equal(
            (error, refreshed, bool(host.asked), synced.call_count), (None, 0, False, 1),
            "off main after the day finished: one sync is tried, and no refresh or sweep runs",
        )
        note = pipeline_routes.do_prices_refresh_state().get("note") or {}
        checks.equal(
            note.get("skipped"), None,
            "off main after the day finished: Pricing is not told a price read was skipped",
        )

        _, error, refreshed = _run_main(home, manual[0], _Host(), manual[1], refresh=_refresh_stub(), root=root)
        checks.equal((error, refreshed), (None, 0), "`make price-refresh` off main refreshes nothing")
        note = pipeline_routes.do_prices_refresh_state().get("note") or {}
        checks.equal(
            (note.get("skipped") or {}).get("message"),
            "The price read was skipped because this Mac was not on main.",
            "`make price-refresh` off main leaves a note, and it does not call the press nightly",
        )


def check_manual_price_refresh_still_refreshes_after_the_day_finished(checks: Checks) -> None:
    """`make price-refresh` downloads now, even on a day the installed job finished.

    BEYOND THE OWNER'S LOGIN RULING, FROM THE COMMAND'S OWN DEFINITION: `CLAUDE.md`'s Commands block
    says it is "ONE free download of the live listings now". The once-per-day guard is for the
    unattended start. A guard in front of the manual press would make it log "skipped" and download
    nothing. The argv is read off `make -n`, as `check_installed_job_sweeps_without_reinstall` reads it.
    """
    checks.note("")
    checks.note("DAILY JOB — the manual press refreshes now, whatever the installed job did today")
    manual = _make_price_refresh_argv()
    checks.ok(manual is not None, "`make price-refresh` runs the daily job script, the argv this check reads", str(manual))
    if manual is None:
        return
    with isolated_home() as home:
        _seed_sweep_store(SWEEP_SKUS[:3])
        c1, e1, r1 = _run_main(home, INSTALLED_JOB_ARGV, _Host(), refresh=_refresh_stub())
        checks.equal((e1, c1, r1), (None, 0, 1), "the installed job finishes the day's refresh and sweep")
        c2, e2, r2 = _run_main(home, manual[0], _Host(), manual[1], refresh=_refresh_stub())
        checks.equal((e2, c2, r2), (None, 0, 1), "`make price-refresh` after that refreshes once more")


FENCE_LABEL = (
    "the daily job calls `do_prices_refresh` (the live listings, the catalog, the join, the sales history), "
    "the one archive sweep press (`cli.cmd_pricearchive`, D224 and DEBT32) and the daily TCGCSV read "
    "(`pipeline.dailyprices`, a free public mirror), writes its log through `store.records`, and reaches nothing else of `server/`, `cli/` or `identify/`: no paid read"
)

_PACKAGES = ("cli", "identify", "pipeline", "server", "store")


def daily_path_reaches(source: str):
    """`(imports are exactly the note writer, the server module, the archive sweep press, the daily
    TCGCSV read and the log writer, the `pipeline_routes` attributes the script touches)`. A callee other than `do_prices_refresh`
    changes the second. A dotted `from cli.x import y` counts as `cli.x`, as `from cli import x` does."""
    tree = ast.parse(source)
    reached = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module in _PACKAGES:
            reached.update("%s.%s" % (node.module, alias.name) for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and node.module.split(".")[0] in _PACKAGES:
            reached.add(node.module)
        elif isinstance(node, ast.Import):
            reached.update(a.name for a in node.names if a.name.split(".")[0] in _PACKAGES)
    touched = {
        n.attr for n in ast.walk(tree)
        if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "pipeline_routes"
    }
    return reached == {
        "pipeline.pricerefresh", "server.pipeline_routes", "cli.cmd_pricearchive", "pipeline.dailyprices",
        "store.records",
    }, touched


def check_price_trends_preload(checks: Checks) -> None:
    """The overnight Trends read asks what the press asks, saves each strip with its date, prunes
    what left the worklist, survives a chunk that raises anything, and counts causes honestly.

    ONLY THE WORKLIST AND THE TWO READERS ARE STUBBED (the run door and the live walk's market
    reader): the preload's own row choice (not `at_cap`), door choice (the last run holding the
    row), the live walk off a real export file on disk, chunking, pruning and note are the code
    under test, so each of those is a red case below.

    A SAVED STRIP IS PRUNED ONLY BY A READ THAT SAW EVERYTHING. A Refresh Now asks about a part
    (`_PRELOAD_ONLY`), and a missing or unreadable live export names no live card, so neither may
    drop a strip.
    """
    checks.note("")
    checks.note("TRENDS PRELOAD — the press's rows, door and pace; saved with a date; causes counted")

    rows = [{"sku": "S%02d" % i, "at_cap": False, "in": [{"run": "old"}, {"run": "new"}]} for i in range(10)]
    # Both have nothing left to add. CAPPED is still listed, so the live walk reads it; CAPDEAD is not, so no reader does.
    rows.append({"sku": "CAPPED", "at_cap": True, "in": [{"run": "new"}]})
    rows.append({"sku": "CAPDEAD", "at_cap": True, "in": [{"run": "new"}]})
    listed = ("CAPPED", "LIVEONLY")
    asked = []
    live_asked = []
    live_ends = []
    mode = {"raise_on": None, "worklist_fails": False, "refuse_all": False}
    sales = [{"range": "month", "points": ["1"]}]

    def worklist(_wanted):
        if mode["worklist_fails"]:
            raise RuntimeError("worklist unreadable")
        return {"skus": rows, "live": [{"sku": one} for one in listed]}

    def live_walk(entries, wanted, _source, *, missing, skip_at_cap, ends_on_long_wait):
        live_asked.extend(wanted)
        live_ends.append(ends_on_long_wait)
        if mode["refuse_all"]:
            return {"skus": {}, "refused": {one: "the mirror refused the request" for one in wanted}}
        return {"skus": {one: {"ranges": sales} for one in wanted}, "refused": {}}

    def export_path():
        return files.inventory_dir() / pipeline_routes.LIVE_DIR / f"{pipeline_routes.LIVE_PREFIX}20260101-000000.csv"

    def write_export(body=None):
        path = export_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        if body is None:
            with FIXTURE_EXPORT.open(newline="", encoding="utf-8-sig") as handle:
                source = csv.DictReader(handle)
                header, template = source.fieldnames, next(source)
            with path.open("w", newline="", encoding="utf-8") as handle:
                writer = csv.DictWriter(handle, fieldnames=header)
                writer.writeheader()
                for one in listed:
                    writer.writerow({**template, tcgcsv.SKU_COLUMN: one, tcgcsv.LIVE_QUANTITY_COLUMN: "1"})
        else:
            path.write_bytes(body)

    def refresh_now(only, now):
        """One partial read, as `_prices_refresh_steps` runs it for a Refresh Now."""
        token = pipeline_routes._PRELOAD_ONLY.set(set(only))
        try:
            pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=now)
        finally:
            pipeline_routes._PRELOAD_ONLY.reset(token)
        return pipeline_routes.do_pipeline_saved_trends()

    def trends(door, skus):
        asked.append((door, list(skus)))
        if mode["raise_on"] == len(asked):
            raise RuntimeError("connection reset")
        if mode["refuse_all"]:
            return {"skus": {}, "refused": {one: "the mirror refused the request" for one in skus}}
        out, refused = {}, {}
        for s_ in skus:
            if s_ == "S03":
                refused[s_] = "the mirror refused the request"
            elif s_ == "S04":
                refused[s_] = "S04 " + pricerefresh.NO_PRODUCT_LINE + ", so there is no product"
            else:
                out[s_] = {"ranges": [] if s_ == "S05" else sales}
        return {"skus": out, "refused": refused}

    real = pipeline_routes.do_pipeline_worklist, pipeline_routes.do_pipeline_trends, pipeline_routes._trends_for_entries
    pipeline_routes.do_pipeline_worklist, pipeline_routes.do_pipeline_trends = worklist, trends
    pipeline_routes._trends_for_entries = live_walk
    try:
        with isolated_home():
            write_export()
            pricerefresh.save_strips({"GONE": sales}, at=5)
            note = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=1000)
            checks.equal(
                [(d, len(c)) for d, c in asked], [("new", 8), ("new", 2)],
                "rows are read through the last run that holds them, 8 at a time, and the at-cap row is never asked",
            )
            checks.ok("CAPPED" not in sum((c for _, c in asked), []), "the at-cap row is not read through a run")
            checks.equal(
                sorted(live_asked), ["CAPPED", "LIVEONLY"],
                "the live walk reads every listed card no run reads, the at-cap one too, and no unlisted card",
            )
            checks.equal(live_ends, [True], "and it is one walk, which ends when the price host asks for a long wait")
            checks.equal(
                (note["ok"], note["asked"], note["read"], note["no_history"], note["unreadable"]),
                (True, 12, 9, 2, 1),
                "the note splits asked into read, no history and unreadable, and they add up",
            )
            saved = pipeline_routes.do_pipeline_saved_trends()
            checks.equal(
                ("GONE" in saved["skus"], saved["skus"]["S00"]["at"], "S03" in saved["skus"], len(saved["skus"])),
                (False, 1000, False, 10),
                "a full read prunes a SKU off the worklist and off TCGplayer, strips carry their read second, a refused SKU is not saved",
            )

            asked.clear()
            mode["raise_on"] = 2
            failed = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=2000)
            after = pipeline_routes.do_pipeline_saved_trends()
            checks.ok(
                failed["ok"] is False and failed["failed"] == 1 and "connection reset" in failed["message"]
                and failed["unreadable"] >= 2,
                "a chunk that raises ANY error is counted failed, its rows unreadable, and the walk goes on", str(failed),
            )
            checks.equal(
                (after["skus"]["S00"]["at"], after["skus"]["S09"]["at"]), (2000, 1000),
                "strips read before the failed chunk are saved, and the failed chunk's keep their old date",
            )

            mode["worklist_fails"] = True
            hard = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=3000)
            checks.ok(
                hard["ok"] is False and "worklist unreadable" in hard["message"]
                and len(pipeline_routes.do_pipeline_saved_trends()["skus"]) == len(after["skus"]),
                "a worklist that cannot be read fails the note and prunes nothing", str(hard),
            )
            told = pipeline_routes.do_pipeline_saved_trends()["note"]
            checks.equal(
                (told.get("read_at"), told["at"]), (3000, 2000),
                "a read that raises is dated with its own time, and strip age stays at the last read that saved one",
            )
            pricerefresh.run(lambda: {"live_rows": 1}, now=4000)
            checks.equal(
                (pricerefresh.read_status() or {}).get("trends", {}).get("ok"), False,
                "the live read's note keeps the trends note beside it",
            )

            mode["worklist_fails"], mode["raise_on"] = False, None
            stale = pipeline_routes._stale_history(worklist([]))
            checks.ok("CAPDEAD" not in stale, "a card that no reader reads is never counted as stale history", str(sorted(stale)))
            pricerefresh.save_strips({}, keep=set())
            stale = pipeline_routes._stale_history(worklist([]))
            checks.ok(
                {"S00", "CAPPED"} <= stale,
                "a card a run reads, and an at-cap card that is still listed, count as stale when they have no history",
                str(sorted(stale)),
            )

            pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=4000)
            part = refresh_now(["S00"], now=5000)
            checks.ok("LIVEONLY" in part["skus"], "a partial read keeps the strip of a listed card it did not ask about", str(sorted(part["skus"])))
            checks.equal(part["note"]["at"], 4000, "a partial read does not move the time a strip's age is judged by")
            pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=4000)
            none = refresh_now(["NOBODY"], now=6000)
            checks.ok("LIVEONLY" in none["skus"], "a read that asks about nothing keeps a listed card's strip", str(sorted(none["skus"])))
            checks.equal(none["note"]["at"], 4000, "a read that asks about nothing does not move the time a strip's age is judged by")

            write_export()
            pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=10_000)
            mode["refuse_all"] = True
            pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=260_000)
            told = pipeline_routes.do_pipeline_saved_trends()["note"]
            checks.equal(
                (told.get("read_at"), told["at"], told["read"], told["unreadable"] == told["asked"]),
                (260_000, 10_000, 0, True),
                "a full read that saves nothing is dated with its own time, and keeps the strip age",
            )
            mode["refuse_all"] = False
            told = refresh_now(["S00"], now=270_000)["note"]
            checks.equal(
                (told.get("read_at"), told["at"], told["asked"], told["read"], told["unreadable"]),
                (270_000, 10_000, 1, 1, 0),
                "a good partial read replaces the failed read's words under its own time",
            )
            told = refresh_now(["NOBODY"], now=280_000)["note"]
            checks.equal(
                (told.get("read_at"), told["asked"]), (270_000, 1),
                "a partial read that asked about nothing leaves the saved note as it was",
            )

            for label, body in (("a missing", None), ("an unreadable", b"not,an,export\r\n1,2,3\r\n")):
                write_export()
                pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=7000)
                good = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=7500)
                checks.ok(good["ok"] and not good.get("live_unread") and "live" not in good["message"].lower(),
                          f"control: with a good live export the note says nothing of the live listings ({label} run)", str(good))
                if body is None:
                    export_path().unlink()
                else:
                    write_export(body)
                said = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=8000)
                if body is not None:
                    # The screen draws a note's message only for a read that is not ok and counts a failed step.
                    checks.ok(
                        said["ok"] is False and said["failed"] > 0 and said["message"]
                        == "Banchi could not read your saved live listings, so the sales history of some was not read. Press Refresh Now.",
                        "a live export that cannot be read is named in a note that does not say all is well", str(said),
                    )
                    checks.equal(said.get("live_unread"), True, "and the note marks the live listings unread for the screen")
                checks.equal(
                    bool(pipeline_routes.do_pipeline_movers().get("live_unread")), body is not None,
                    f"the price moves read says the live listings could not be read only for an export that is there ({label} run)",
                )
                if body is not None:
                    mode["raise_on"] = len(asked) + 1
                    both = pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=8100)
                    mode["raise_on"] = None
                    checks.ok(
                        both["failed"] == 2 and "connection reset" in both["message"],
                        "beside another failed step the note's one message is that step's", str(both),
                    )
                    # A Refresh Now with nothing stale runs no walk, and the live listings have now read again.
                    for others, want in ((0, (False, True, 0, "")), (1, (False, False, 1, "new: connection reset"))):
                        export_path().write_bytes(body)
                        mode["raise_on"] = len(asked) + 1 if others else None
                        pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=8200)
                        mode["raise_on"] = None
                        write_export()
                        with mock.patch.object(pipeline_routes, "do_live_export", return_value={"live_rows": 2}), \
                                mock.patch.object(pipeline_routes, "_open_runs", return_value=({}, [])), \
                                mock.patch.object(pipeline_routes, "_waiting_runs", return_value=[]), \
                                mock.patch.object(pipeline_routes, "_stale_history", return_value=set()):
                            pipeline_routes._prices_refresh_steps(None, "stale")
                        now_note = pipeline_routes.do_pipeline_saved_trends()["note"]
                        checks.equal(
                            (bool(now_note.get("live_unread")), now_note["ok"], now_note["failed"], now_note["message"]), want,
                            f"a refresh with nothing stale stops saying the live listings are unread, and keeps {others} other failed step(s)",
                        )
                if body is not None:
                    write_export()
                    pricerefresh.preload(pipeline_routes.do_price_trends_preload, now=9000)
                    earlier = pipeline_routes.do_pipeline_saved_trends()["note"]
                    export_path().write_bytes(body)
                    none = refresh_now(["NOBODY"], now=9100)["note"]
                    checks.equal(
                        (earlier["asked"] > 0, none["asked"], none["read"], none.get("read_at"), none.get("live_unread"), none["ok"], none["failed"]),
                        (True, earlier["asked"], earlier["read"], 9000, True, False, 1),
                        "an unread read that walked no card keeps the earlier counts and marks the listings unread",
                    )
                    again = refresh_now(["NOBODY"], now=9200)["note"]
                    checks.equal(again["failed"], 1, "and a second one does not count the unread listings twice")
                kept = pipeline_routes.do_pipeline_saved_trends()["skus"]
                checks.ok("LIVEONLY" in kept, f"a full read with {label} live export prunes no listed card's strip", str(sorted(kept)))
    finally:
        pipeline_routes.do_pipeline_worklist, pipeline_routes.do_pipeline_trends, pipeline_routes._trends_for_entries = real



def _walk_against_a_busy_host(run_rows: int, live_rows: int, wait, some_read: bool = False, through=None, watch=None):
    """The preload over `run_rows` worklist rows and `live_rows` live ones, with the history host answering 429 with
    `Retry-After: wait`. The waits go into `pipeline.net` the way a real answer puts them there. `wait=None` reads
    every row. `through` is SKU -> the last day of the history already saved for it. `watch` is called with the SKUs
    of each market call before it answers. Returns `(SKUs asked of the market, the preload's answer)`."""
    import urllib.error
    from email.message import Message
    from types import SimpleNamespace

    from pipeline import net, pricehistory, tcgcsv

    asked: list = []

    def refuse(request, timeout):
        headers = Message()
        headers["Retry-After"] = wait
        raise urllib.error.HTTPError(request.full_url, 429, "Too Many Requests", headers, io.BytesIO(b""))

    class Market:
        def readings_for_rows(self, rows, product_ids=None):
            out, refused = {}, {}
            if watch is not None:
                watch([row[tcgcsv.SKU_COLUMN] for row in rows])
            for index, row in enumerate(rows):
                sku = row[tcgcsv.SKU_COLUMN]
                asked.append(sku)
                if wait is None or (some_read and index == 0):
                    out[sku] = SimpleNamespace(product_id=1, series={})
                    continue
                net.open(f"{pricehistory.HISTORY_HOST}/price/history/{sku}", opener=refuse,
                         sleep=lambda _seconds: None)
                refused[sku] = "The price host asked to slow down."
            return out, refused

    def entry(sku):
        return {"sku": sku, "name": sku, "row": {tcgcsv.SKU_COLUMN: sku}}

    rows = [{"sku": "R%02d" % i, "at_cap": False, "in": [{"run": "new"}]} for i in range(run_rows)]
    live = {"L%02d" % i: entry("L%02d" % i) for i in range(live_rows)}

    def trends(door, skus):
        return pipeline_routes._trends_for_entries(
            {sku: entry(sku) for sku in skus}, list(skus), {"run": door}, missing="{sku}", skip_at_cap=True)

    net._clear_hosts()
    try:
        with isolated_home(), \
                mock.patch.object(pipeline_routes, "do_pipeline_worklist", lambda _wanted: {"skus": rows}), \
                mock.patch.object(pipeline_routes, "do_pipeline_trends", trends), \
                mock.patch.object(pipeline_routes, "_live_rows_for_trends", lambda: live), \
                mock.patch.object(pipeline_routes, "_history_market", Market), \
                mock.patch.object(pricehistory, "catalogued_row", lambda _row: True):
            for sku, day in (through or {}).items():
                pricerefresh.save_strips({sku: [{"range": "month", "points": ["1"]}]}, at=5, extras={sku: {"through": day}})
            answer = pipeline_routes.do_price_trends_preload()
    finally:
        net._clear_hosts()
    return asked, answer


def check_trends_walk_gives_up_on_a_long_wait(checks: Checks) -> None:
    checks.note("")
    checks.note("TRENDS WALK — a host that asks for a long wait ends the walk; the rest is counted as not read")
    asked, answer = _walk_against_a_busy_host(24, 24, "60")
    checks.ok(len(asked) <= 16, "with a long wait and nothing read, the walk stops early", f"{len(asked)} of 48 asked")
    checks.equal((answer["asked"], len(answer["refused"])), (48, 48), "and every row left is counted as not read")
    asked, answer = _walk_against_a_busy_host(0, 24, "60")
    checks.ok(len(asked) <= 8, "the live rows stop the same way", f"{len(asked)} of 24 asked")
    checks.equal((answer["asked"], len(answer["refused"])), (24, 24), "with every live row left counted as not read")
    asked, _answer = _walk_against_a_busy_host(24, 24, "1")
    checks.equal(len(asked), 48, "control: a short wait does not end the walk")
    asked, _answer = _walk_against_a_busy_host(24, 24, "60", some_read=True)
    checks.equal(len(asked), 48, "control: while readings still come back, the walk goes on")


def check_trends_walk_reports_and_saves_by_the_chunk(checks: Checks) -> None:
    """A walk that reports nothing and saves only at its end leaves the Refresh Now bar still, lets a waiting restart
    cut it as idle, and loses every strip it read."""
    checks.note("")
    checks.note("TRENDS WALK — the live walk reports its progress and saves what it read, chunk by chunk")
    told: list = []
    calls: list = []

    def watch(skus):
        calls.append((list(skus), list(told), set(pricerefresh.read_trends())))

    token = pipeline_routes._PRELOAD_PROGRESS.set(lambda done, total: told.append((done, total)))
    try:
        _walk_against_a_busy_host(8, 24, None, watch=watch)
    finally:
        pipeline_routes._PRELOAD_PROGRESS.reset(token)
    live = [call for call in calls if call[0][0].startswith("L")]
    checks.ok(len(calls) == 4 and len(live) == 3, "precondition: one run chunk, then three live chunks", str([c[0][:1] for c in calls]))
    checks.ok(bool(calls) and bool(calls[0][1]), "control: progress is told before the run rows are read")
    done = [before[-1][0] if before else -1 for _skus, before, _saved in live]
    checks.ok(
        len(done) == 3 and done[0] < done[1] < done[2],
        "the bar moves between the live chunks", f"done as each live chunk was asked: {done}",
    )
    checks.equal(sorted({total for _done, total in told}), [32], "and its total counts every card the walk asks, live ones too")
    steps = [step for step, _total in told]
    checks.equal(steps, sorted(steps), "and it never goes back")
    for at in range(1, len(live)):
        unsaved = sorted(set(live[at - 1][0]) - live[at][2])
        checks.equal(unsaved, [], f"the live chunk before chunk {at + 1} is saved before chunk {at + 1} is asked")


def check_trends_walk_asks_the_unread_first(checks: Checks) -> None:
    """A host that asks for a long wait ends the walk after what it has asked. The cards with no saved history, else the
    oldest, are asked first, or the same cards are never read night after night."""
    checks.note("")
    checks.note("TRENDS WALK, A LONG WAIT — the cards never read, then the oldest history, are asked first")
    fresh, old = "2026-12-20", "2026-10-01"
    first = ["L%02d" % i for i in range(16)]
    last = ["L%02d" % i for i in range(16, 24)]
    for label, through in (
        ("never read", {sku: fresh for sku in first}),
        ("the oldest history", {**{sku: fresh for sku in first}, **{sku: old for sku in last}}),
    ):
        asked, _answer = _walk_against_a_busy_host(0, 24, "60", through=through)
        checks.equal(sorted(set(last) - set(asked)), [], f"{label}: those cards are asked before the walk ends")
        checks.ok(len(asked) <= 8, f"control, {label}: the walk still stops early", f"{len(asked)} of 24 asked")
    asked, _answer = _walk_against_a_busy_host(8, 8, "60", through={"R%02d" % i: fresh for i in range(8)})
    checks.equal(sorted({"L%02d" % i for i in range(8)} - set(asked)), [],
                 "a listed card never read goes before run rows whose history is fresh")


def check_trends_press_saves(checks: Checks) -> None:
    """The Trends press writes its strips through the same save, and a refused press read never
    replaces a good saved strip."""
    from types import SimpleNamespace

    from pipeline import pricehistory, tcgcsv

    checks.note("")
    checks.note("TRENDS PRESS SAVE — the press saves what it read; a refusal keeps the good strip")

    first_range = pricehistory.DEFAULT_RANGES[0]

    class Market:
        def __init__(self, **_kw):
            pass

        def readings_for_rows(self, rows, product_ids=None):
            out, refused = {}, {}
            for row in rows:
                sku = row[tcgcsv.SKU_COLUMN]
                if sku == "A":
                    out[sku] = SimpleNamespace(product_id=1, series={first_range: 1})
                else:
                    refused[sku] = "the mirror refused the request"
            return out, refused

    real = pricehistory.Market, pricehistory.catalogued_row, pipeline_routes._history_spark
    pricehistory.Market, pricehistory.catalogued_row = Market, lambda row: True
    pipeline_routes._history_spark = lambda series: {"range": first_range, "points": ["fresh"]}
    entries = {sku: {"name": sku, "row": {tcgcsv.SKU_COLUMN: sku}} for sku in ("A", "B")}
    try:
        with isolated_home():
            pricerefresh.save_strips({"B": [{"range": first_range, "points": ["good"]}]}, at=5)
            answer = pipeline_routes._trends_for_entries(entries, ["A", "B"], {"run": "x"}, missing="{sku}", skip_at_cap=True)
            saved = pricerefresh.read_trends()
            checks.equal(sorted(answer["refused"]), ["B"], "the press answers B refused")
            checks.equal(
                (saved["A"]["ranges"][0]["points"], saved["B"]["at"], saved["B"]["ranges"][0]["points"]),
                (["fresh"], 5, ["good"]),
                "the press saved what it read, and the refused SKU kept its good strip and its old date",
            )
    finally:
        pricehistory.Market, pricehistory.catalogued_row, pipeline_routes._history_spark = real


def check_older_rejoin_keeps_newer_rows(checks: Checks) -> None:
    """A re-join against an OLDER export of a run writes the SKUs only that export has, keeps the row a
    newer reading already holds on a shared SKU, and leaves the run's source row at the newer time.

    Before the fix the whole re-join was dropped, so a SKU only the older export carried never
    reached the table. The reads are fresh `Store().read()` calls, not the writer's own view.
    """
    checks.note("")
    checks.note("OLDER RE-JOIN — adds what only the older export has, keeps the newer rows")
    with isolated_home():
        with Store().write() as writable:
            writable.readings.replace_source(
                KIND_RUN, "run-x", {"501": Reading("12.00", 2000, "run-x", KIND_RUN)},
                Source(KIND_RUN, "run-x", 2000, 1),
            )
        with Store().write() as writable:
            writable.readings.replace_source(
                KIND_RUN, "run-x",
                {"501": Reading("9.00", 1000, "run-x", KIND_RUN), "502": Reading("5.00", 1000, "run-x", KIND_RUN)},
                Source(KIND_RUN, "run-x", 1000, 2),
            )
        readings = Store().read().readings
        shared, only_older = readings.entries.get("501"), readings.entries.get("502")
        checks.equal(
            (getattr(shared, "market", None), getattr(shared, "at", None)),
            ("12.00", 2000),
            "a SKU both exports carry keeps the newer row, its price and its time",
        )
        checks.equal(
            getattr(only_older, "market", None), "5.00",
            "a SKU only the older export carries is written",
        )
        checks.equal(
            [source["at"] for source in readings.sources_payload() if source["name"] == "run-x"], [2000],
            "the run's source row keeps the newer export's time",
        )


CHECKS = (
    check_price_movers,
    check_stale_history_counts_central_days,
    check_price_refresh_note,
    check_daily_job_sweeps_after_refresh,
    check_daily_job_failed_refresh_skips_sweep,
    check_daily_job_sweep_stops_on_second_throttle,
    check_daily_job_sweep_stops_on_first_refusal,
    check_daily_job_empty_sweep_is_ok,
    check_daily_job_reads_daily_prices_whatever_the_refresh_did,
    check_daily_job_notes_each_daily_read,
    check_daily_job_second_run_same_day_skips_sweep,
    check_installed_job_sweeps_without_reinstall,
    check_daily_job_sweep_holds_the_refresh_lock,
    check_installed_job_runs_at_login,
    check_daily_job_login_run_does_the_day_once,
    check_manual_price_refresh_still_refreshes_after_the_day_finished,
    check_daily_job_off_main_writes_nothing,
    check_price_trends_preload,
    check_trends_press_saves,
    check_trends_walk_gives_up_on_a_long_wait,
    check_trends_walk_reports_and_saves_by_the_chunk,
    check_trends_walk_asks_the_unread_first,
    check_older_rejoin_keeps_newer_rows,
)
