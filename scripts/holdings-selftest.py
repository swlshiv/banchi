#!/usr/bin/env python3
"""`pipeline/holdings.py`, proved against fixtures built in this file
(`D236`).

Protects: The holdings reader answers correctly over in-memory inventory, archive and ledger fixtures.
Governs: D236, D247

NO NETWORK, and one case alone (the route's headline) writes a throwaway store. Every other fixture below is a plain `Inventory`, `PriceArchive` or
`Ledger` built in memory — the same dataclasses `store/session.py:Snapshot` carries, never a
throwaway sqlite file. `pipeline/holdings.py` takes exactly these three objects and nothing
else, so a test can build them directly.

TWO MUTATION ARMS ARE INCLUDED, ON `CLAUDE.md`'s OWN RULE: A GUARD IS TRUSTED ONLY ONCE IT
HAS BEEN SEEN TO FAIL ON THE DEFECT IT GUARDS. Both defeat the guard by monkeypatching the
one line that matters, run the same assertion, and require it to go red. If either one
passes instead, this script exits non-zero and says so.

PATH GATED, THE EIGHTEENTH (D247, owner's word 2026-09-23, on the same ground as
`pricearchive-selftest`'s sixteenth entry): `make holdings-selftest`, wired into `make check`
and `make ci-check` through `scripts/guard-scope.py`. This file is no longer the exception it
was when written — the sentence that used to sit here ("no caller reachable from a screen
yet") described a state D236 already ended: `GET /pipeline/holdings-value`
(`server/pipeline_routes.py:do_pipeline_holdings_value`) is called by `app/src/Revenue.tsx`'s
`getHoldingsValue`, wired to `#/revenue`'s "Value my stock" panel. Once it's done, it only
needs to be tested when touched.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import holdings  # noqa: E402
from store.master import CAPTURED, SOLD, Card, Inventory, position_key  # noqa: E402
from store.orders import Ledger, OrderLine, OrderRecord  # noqa: E402
from store.pricearchive import Bucket, PriceArchive  # noqa: E402

PASS = 0
FAIL = 0


def ok(condition: bool, label: str, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"  FAIL   {label}")
        if detail:
            print(f"         {detail}")


def _card(box: int, index: int, sku: str, name: str, state: str = CAPTURED) -> Card:
    return Card(box=box, index=index, sku=sku, name=name, state=state)


def _bucket(sku: str, range_: str, width: int, start: str, market) -> Bucket:
    return Bucket(
        sku=sku, product_id=1, range=range_, width_days=width, start=start,
        market=market, quantity=1, transactions=1, low=market, high=market, at=0,
    )


def base_fixture():
    """One on-hand SKU with a clean two-day `month` series, one on-hand SKU with no
    archived reading at all, and one sealed SKU (a ledger line naming a SKU the `cards`
    table never carries)."""
    inventory = Inventory()
    inventory.cards[position_key(1, 1)] = _card(1, 1, "PRICED1", "Vilemaw")
    inventory.cards[position_key(1, 2)] = _card(1, 2, "PRICED1", "Vilemaw")
    inventory.cards[position_key(1, 3)] = _card(1, 3, "UNPRICED1", "Moonfall")
    # A SOLD copy of a third SKU — proves TERMINAL_STATES is honored, never counted on hand.
    inventory.cards[position_key(1, 4)] = _card(1, 4, "SOLD1", "Gone", state=SOLD)

    archive = PriceArchive()
    archive.upsert({
        "PRICED1:month:2026-08-01": _bucket("PRICED1", "month", 1, "2026-08-01", "10.00"),
        "PRICED1:month:2026-08-02": _bucket("PRICED1", "month", 1, "2026-08-02", "12.00"),
    })

    ledger = Ledger()
    ledger.orders["order-1"] = OrderRecord(
        source="tcgplayer", number="1001", status="Shipped",
        lines=[OrderLine(sku="SEALED1", quantity=1, name="Booster Box")],
    )
    return inventory, archive, ledger


def test_quantity_and_state() -> None:
    inventory, _archive, _ledger = base_fixture()
    quantities = holdings.on_hand_quantities(inventory)
    ok(quantities.get("PRICED1") == 2, "two on-hand copies of PRICED1 counted",
       str(quantities))
    ok("SOLD1" not in quantities, "a SOLD copy is never counted on hand", str(quantities))


def test_name_with_reading() -> None:
    inventory, archive, ledger = base_fixture()
    report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
    series = {s.sku: s for s in report.series}
    ok("PRICED1" in series, "a name with a reading produces a series")
    points = series["PRICED1"].points
    ok(len(points) == 2, "both archived buckets became points", str(points))
    ok(points[0].value == "20.00", "day 1 value is market times quantity (10.00 * 2)",
       str(points[0]))
    ok(points[1].value == "24.00", "day 2 value is market times quantity (12.00 * 2)",
       str(points[1]))
    ok(points[0].gap_before is False, "the first point never carries a gap")
    ok(points[1].gap_before is False, "two adjacent days carry no gap")


def test_name_with_no_reading() -> None:
    inventory, archive, ledger = base_fixture()
    report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
    skus = {s.sku for s in report.series}
    ok("UNPRICED1" not in skus, "an unpriced name draws no series row")
    ok(report.unmarked_count == 1, "the unpriced name is counted, never a zero",
       str(report.unmarked_count))


def test_range_gap_breaks_the_line() -> None:
    inventory = Inventory()
    inventory.cards[position_key(1, 1)] = _card(1, 1, "GAP1", "Trophy Hunter")
    archive = PriceArchive()
    archive.upsert({
        "GAP1:month:2026-08-01": _bucket("GAP1", "month", 1, "2026-08-01", "5.00"),
        "GAP1:month:2026-08-02": _bucket("GAP1", "month", 1, "2026-08-02", "6.00"),
        # 2026-08-03 and 2026-08-04 were never swept — a genuine missing bucket, not a
        # priced-None row. The next point is 08-05.
        "GAP1:month:2026-08-05": _bucket("GAP1", "month", 1, "2026-08-05", "9.00"),
    })
    ledger = Ledger()
    report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
    points = report.series[0].points
    ok(len(points) == 3, "all three archived points are carried, never dropped",
       str(points))
    ok(points[0].gap_before is False, "the first point carries no gap")
    ok(points[1].gap_before is False, "08-01 -> 08-02 is adjacent, no gap")
    ok(points[2].gap_before is True, "08-02 -> 08-05 skips two days: the line must break",
       str(points[2]))
    # THE VALUE IS NOT SYNTHESIZED. No point stands in for 08-03 or 08-04, and the point
    # after the gap keeps its own, real value rather than one interpolated toward it.
    ok(points[2].value == "9.00", "the point after a gap keeps its own real value, not an "
       "interpolated one", str(points[2]))
    totals = report.totals
    ok(len(totals) == 3, "the aggregate total carries all three dates", str(totals))
    ok(totals[2].gap_before is True, "the aggregate total's own gap lines up with the "
       "series gap", str(totals[2]))


def _phase_report(range_: str, width: int, skus: dict, skip=()):
    """`skus` maps sku -> (first start, value). Five buckets each, `width` days apart;
    bucket indexes in `skip` are never swept for ANY sku (a true calendar gap)."""
    from datetime import date, timedelta
    inventory = Inventory()
    archive = PriceArchive()
    entries = {}
    for i, (sku, (first, value)) in enumerate(skus.items(), 1):
        inventory.cards[position_key(1, i)] = _card(1, i, sku, "Card " + sku)
        for k in range(5):
            if k in skip:
                continue
            start = (date.fromisoformat(first) + timedelta(days=width * k)).isoformat()
            entries[f"{sku}:{range_}:{start}"] = _bucket(sku, range_, width, start, value)
    archive.upsert(entries)
    return holdings.build_holdings_report(inventory, archive, Ledger(), range_,
                                          now="2026-01-01T00:00:00+00:00")


PHASED = {"PHA": ("2026-09-01", "10.00"), "PHB": ("2026-08-31", "20.00"),
          "PHC": ("2026-08-30", "40.00")}


def test_phased_buckets_form_one_line() -> None:
    """Three SKUs whose 3-day bucket starts sit on three phases (the owner's `quarter`
    store). Each total counts every SKU priced in that bucket window."""
    totals = _phase_report("quarter", 3, PHASED).totals
    ok(not any(t.gap_before for t in totals), "phased quarter: no false gap_before",
       str([(t.start, t.gap_before) for t in totals]))
    ok(bool(totals) and totals[-1].value == "70.00",
       "phased quarter: latest total sums all three SKUs", str(totals[-1:]))
    ok(bool(totals) and totals[-1].priced_names == 3,
       "phased quarter: latest total prices all three names", str(totals[-1:]))


def test_phased_buckets_real_gap_still_breaks() -> None:
    totals = _phase_report("quarter", 3, PHASED, skip=(2,)).totals
    ok(any(t.gap_before for t in totals), "phased quarter: a bucket no SKU swept still breaks the line",
       str([(t.start, t.gap_before) for t in totals]))
    ok(bool(totals) and totals[-1].value == "70.00",
       "phased quarter: latest total after a real gap still sums all three", str(totals[-1:]))


def test_aligned_weekly_totals_unchanged() -> None:
    aligned = {"WKA": ("2026-08-03", "10.00"), "WKB": ("2026-08-03", "5.50")}
    totals = _phase_report("semiannual", 7, aligned).totals
    ok([t.start for t in totals] == ["2026-08-03", "2026-08-10", "2026-08-17", "2026-08-24", "2026-08-31"],
       "aligned weekly: one total per shared start", str(totals))
    ok(all(t.value == "15.50" and t.priced_names == 2 and not t.gap_before for t in totals),
       "aligned weekly: each total is the plain sum, no gap", str(totals))


def test_priced_none_bucket_carries_no_value() -> None:
    """A bucket the source answered with NO price (D277's no-reading shape, stored as
    `market=None`) keeps its own row, at its own real calendar date, and carries no value —
    it never stands in for a zero and never gets skipped as though the archive had not
    reached that day at all. `gap_before` is a CALENDAR test, not a price test: a
    priced-None day that sits exactly one bucket-width from its neighbor is calendar-
    adjacent, so it carries no gap either side — the missing PRICE, not a missing DAY."""
    inventory = Inventory()
    inventory.cards[position_key(1, 1)] = _card(1, 1, "NONE1", "Illiquid Card")
    archive = PriceArchive()
    archive.upsert({
        "NONE1:month:2026-08-01": _bucket("NONE1", "month", 1, "2026-08-01", "5.00"),
        "NONE1:month:2026-08-02": _bucket("NONE1", "month", 1, "2026-08-02", None),
        "NONE1:month:2026-08-03": _bucket("NONE1", "month", 1, "2026-08-03", "7.00"),
    })
    ledger = Ledger()
    report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
    points = report.series[0].points
    ok(len(points) == 3, "the priced-None bucket still carries its own row", str(points))
    ok(points[1].value is None, "a priced-None bucket carries no value, never a zero")
    ok(points[1].gap_before is False, "08-01 -> 08-02 is calendar-adjacent even though "
       "08-02 has no price", str(points[1]))
    ok(points[2].gap_before is False, "08-02 -> 08-03 is calendar-adjacent too — the missing "
       "PRICE is not a missing DAY", str(points[2]))
    ok(points[2].value == "7.00", "the point after a priced-None bucket keeps its own real "
       "value", str(points[2]))


def test_sealed_excluded_counted() -> None:
    inventory, archive, ledger = base_fixture()
    count = holdings.sealed_excluded_count(inventory, ledger)
    ok(count == 1, "the sealed ledger SKU is counted", str(count))
    report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
    ok(report.sealed_excluded_count == 1, "the report carries the same sealed count",
       str(report.sealed_excluded_count))
    skus = {s.sku for s in report.series}
    ok("SEALED1" not in skus, "sealed product never draws a series row — no quantity exists"
       " to value it with")


def test_sealed_never_dropped_when_zero_ledger() -> None:
    """An empty ledger must answer zero honestly, never mask a real bug that always
    answers zero regardless of the ledger's contents (guarded properly by the mutation arm
    below, this test only proves the honest empty case is not itself a false positive)."""
    inventory, archive, _ledger = base_fixture()
    empty_ledger = Ledger()
    count = holdings.sealed_excluded_count(inventory, empty_ledger)
    ok(count == 0, "an empty ledger has no sealed exclusion to report", str(count))


# --------------------------------------------------------------------------- mutation arms

def mutation_gap_interpolates() -> None:
    """Force `_adjacent` to always answer `True` — the gap this feature exists to catch
    would then interpolate silently. The gap assertion above must go red."""
    original = holdings._adjacent
    holdings._adjacent = lambda prev, start, width: True
    try:
        inventory = Inventory()
        inventory.cards[position_key(1, 1)] = _card(1, 1, "GAP1", "Trophy Hunter")
        archive = PriceArchive()
        archive.upsert({
            "GAP1:month:2026-08-01": _bucket("GAP1", "month", 1, "2026-08-01", "5.00"),
            "GAP1:month:2026-08-05": _bucket("GAP1", "month", 1, "2026-08-05", "9.00"),
        })
        report = holdings.build_holdings_report(inventory, archive, Ledger(), "month", now="2026-01-01T00:00:00+00:00")
        defeated = report.series[0].points[1].gap_before is False
        ok(defeated, "MUTATION: forcing `_adjacent` to always answer True defeats the gap "
           "guard, as expected — the real guard above must never do this")
    finally:
        holdings._adjacent = original


def mutation_sealed_exclusion_dropped() -> None:
    """Force `sealed_excluded_count` to always answer `0` — the exclusion this feature
    exists to name would then silently vanish. The sealed assertion above must go red."""
    original = holdings.sealed_excluded_count
    holdings.sealed_excluded_count = lambda inventory, ledger: 0
    try:
        inventory, archive, ledger = base_fixture()
        report = holdings.build_holdings_report(inventory, archive, ledger, "month", now="2026-01-01T00:00:00+00:00")
        defeated = report.sealed_excluded_count == 0
        ok(defeated, "MUTATION: forcing the sealed count to always answer 0 defeats the "
           "exclusion guard, as expected — the real guard above must never do this")
    finally:
        holdings.sealed_excluded_count = original


def _held(prices: dict) -> tuple:
    """An inventory holding one copy of each SKU in `prices`, and readings carrying its price
    (`None` for a SKU with a copy and no reading)."""
    from types import SimpleNamespace

    inventory = Inventory()
    readings = {}
    for n, (sku, market) in enumerate(prices.items(), start=1):
        inventory.cards[position_key(1, n)] = _card(1, n, sku, sku)
        if market is not None:
            readings[sku] = SimpleNamespace(market=market)
    return inventory, readings


def test_cutoff_top_tenth() -> None:
    from decimal import Decimal

    inventory, readings = _held({f"S{n}": str(n) for n in range(1, 11)})
    ok(holdings.held_market_cutoff(inventory, readings) == Decimal("10"),
       "ten held SKUs: the cutoff is the top one's price")
    inventory, readings = _held({f"S{n}": str(n) for n in range(1, 12)})
    ok(holdings.held_market_cutoff(inventory, readings) == Decimal("10"),
       "eleven held SKUs: the top ceil(1.1) = 2 are in, the cutoff is the second")


def test_cutoff_ties_at_the_cutoff_are_in() -> None:
    from decimal import Decimal

    prices = {f"S{n}": "1" for n in range(1, 10)}
    prices["TOP"] = "5"
    prices["TIE"] = "5"
    inventory, readings = _held(prices)
    cutoff = holdings.held_market_cutoff(inventory, readings)
    ok(cutoff == Decimal("5"), "two SKUs tie at the top: the cutoff is their shared price",
       str(cutoff))
    ok(sum(1 for r in readings.values() if Decimal(r.market) >= cutoff) == 2,
       "both tied SKUs are at or above the cutoff, so both glint")


def test_cutoff_no_reading_is_left_out() -> None:
    from decimal import Decimal

    inventory, readings = _held({"A": "2", "B": None, "C": "not a price", "D": "0.00"})
    ok(holdings.held_market_cutoff(inventory, readings) == Decimal("2"),
       "a held SKU with no reading, a junk figure or a zero is not ranked and not given a price")


def test_cutoff_empty_store() -> None:
    ok(holdings.held_market_cutoff(Inventory(), {}) is None, "an empty store has no cutoff")
    inventory, readings = _held({"A": None})
    ok(holdings.held_market_cutoff(inventory, readings) is None,
       "held SKUs with no reading at all have no cutoff")


def test_cutoff_ignores_sold_skus() -> None:
    from decimal import Decimal

    inventory, readings = _held({"A": "2", "SOLD": "900"})
    inventory.cards[position_key(1, 2)] = _card(1, 2, "SOLD", "SOLD", state=SOLD)
    ok(holdings.held_market_cutoff(inventory, readings) == Decimal("2"),
       "a SKU with only sold copies is not held and never sets the cutoff")


def test_series_cut_to_label_span() -> None:
    """The series of each range holds nothing older than the span its label names. The offsets
    sit well inside and well outside each span, so the exact month length does not decide."""
    from datetime import date, timedelta

    now = date(2026, 12, 23)
    cases = {  # range -> (bucket width, days back that stay, days back that go)
        "month": (1, (2, 20), (45, 121)),
        "quarter": (3, (10, 80), (110, 170)),
        "semiannual": (7, (10, 170), (200, 300)),
        "annual": (14, (10, 350), (400, 450)),
    }
    for range_, (width, stay, go) in cases.items():
        inventory = Inventory()
        inventory.cards[position_key(1, 1)] = _card(1, 1, "SPAN1", "Vilemaw")
        archive = PriceArchive()
        entries = {}
        for back in stay + go:
            start = (now - timedelta(days=back)).isoformat()
            entries[f"SPAN1:{range_}:{start}"] = _bucket("SPAN1", range_, width, start, "5.00")
        archive.upsert(entries)
        report = holdings.build_holdings_report(inventory, archive, Ledger(), range_,
                                                now="2026-12-23T12:00:00+00:00")
        kept = sorted((now - timedelta(days=back)).isoformat() for back in stay)
        ok([t.start for t in report.totals] == kept,
           f"{range_}: the drawn line holds only the readings inside the span its label names",
           str([t.start for t in report.totals]))


def test_headline_is_the_whole_shelf_and_no_series_is_sent() -> None:
    """The route's headline is every held card at its newest price, whatever the range read
    today, and the reply leaves out the per-SKU series that no screen reads."""
    import os
    import shutil
    import tempfile

    tmp = Path(tempfile.mkdtemp(prefix="holdings-selftest-"))
    old_home = os.environ.get("BANCHI_HOME")
    os.environ["BANCHI_HOME"] = str(tmp)
    (tmp / "inventory").mkdir(parents=True, exist_ok=True)
    try:
        from server import pipeline_routes as routes
        from store.pricearchive import _key
        from store.session import Store

        with Store().write() as snapshot:
            for n, sku in enumerate(("A", "A", "B", "C", "D"), start=1):
                snapshot.inventory.cards[position_key(1, n)] = _card(1, n, sku, "Card " + sku)
            snapshot.archive.upsert({
                _key(sku, range_, start): _bucket(sku, range_, width, start, market)
                for sku, range_, width, start, market in (
                    ("A", "month", 1, "2026-12-13", "9.00"),
                    ("A", "month", 1, "2026-12-21", "10.00"),
                    ("B", "month", 1, "2026-06-01", "5.00"),   # no night has read it since
                    ("D", "annual", 14, "2026-09-14", "3.00"),  # never read in the month range
                )
            })
        real_now = routes.master.now
        routes.master.now = lambda: "2026-12-23T12:00:00+00:00"
        try:
            replies = {r: routes.do_pipeline_holdings_value(r) for r in ("month", "quarter", "annual")}
        finally:
            routes.master.now = real_now
    finally:
        if old_home is None:
            os.environ.pop("BANCHI_HOME", None)
        else:
            os.environ["BANCHI_HOME"] = old_home
        shutil.rmtree(tmp, ignore_errors=True)

    ok(replies["month"]["on_hand_names"] == 4, "four names are on the shelf",
       str(replies["month"]["on_hand_names"]))
    for range_, reply in replies.items():
        headline = reply.get("headline") or {}
        ok(headline.get("value") == "28.00",
           f"{range_}: the headline is each held card at its newest price (2x10 + 5 + 3)",
           str(headline))
        ok(headline.get("priced_names") == 3,
           f"{range_}: the headline counts the three names that have a price", str(headline))
        ok(str(headline.get("oldest", "")).startswith("2026-06-01"),
           f"{range_}: the headline says the date of the oldest price it used", str(headline))
        ok("series" not in reply, f"{range_}: the reply sends no per-SKU series",
           str(sorted(reply)))


def mutation_cutoff_counts_unheld() -> None:
    """The guard above goes red if the cutoff ranks every reading rather than the held ones."""
    from decimal import Decimal

    original = holdings.on_hand_quantities
    holdings.on_hand_quantities = lambda inventory: {sku: 1 for _, (sku, _s) in inventory.cards.select(("sku", "state"))}
    try:
        inventory, readings = _held({"A": "2", "SOLD": "900"})
        inventory.cards[position_key(1, 2)] = _card(1, 2, "SOLD", "SOLD", state=SOLD)
        cutoff = holdings.held_market_cutoff(inventory, readings)
        ok(cutoff != Decimal("2"), "mutation: ranking unheld SKUs moves the cutoff (guard catches it)")
    finally:
        holdings.on_hand_quantities = original


def main() -> int:
    print("pipeline/holdings.py:")
    test_quantity_and_state()
    test_name_with_reading()
    test_name_with_no_reading()
    test_range_gap_breaks_the_line()
    test_phased_buckets_form_one_line()
    test_phased_buckets_real_gap_still_breaks()
    test_aligned_weekly_totals_unchanged()
    test_priced_none_bucket_carries_no_value()
    test_sealed_excluded_counted()
    test_sealed_never_dropped_when_zero_ledger()
    test_cutoff_top_tenth()
    test_cutoff_ties_at_the_cutoff_are_in()
    test_cutoff_no_reading_is_left_out()
    test_cutoff_empty_store()
    test_cutoff_ignores_sold_skus()
    test_series_cut_to_label_span()
    test_headline_is_the_whole_shelf_and_no_series_is_sent()
    print("mutation arms (each proves the real guard above would have caught it):")
    mutation_gap_interpolates()
    mutation_sealed_exclusion_dropped()
    mutation_cutoff_counts_unheld()
    print(f"{PASS} passed, {FAIL} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
