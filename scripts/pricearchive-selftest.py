#!/usr/bin/env python3
"""`store/pricearchive.py` and `pipeline/pricearchive.py`, proved against a throwaway store
(D219).

Protects: The price-history archive sweeps, stores and reads back correctly with a fake market and no network call.
Governs: D278, D219, D231, D247

NO NETWORK CALL. `FakeMarket` below is a stand-in for `pipeline/pricehistory.py:Market`,
duck-typed to the one method `pipeline/pricearchive.py:sweep` calls
(`readings_for_rows(rows, ranges=...)`), and it answers out of canned
`pipeline/pricehistory.py:Bucket`/`Series`/`Reading` objects built in this file — the same
dataclasses the real `Market` returns, never a second, drifting shape.

THE ARM THIS FILE EXISTS FOR proves the D278 argument this branch's own decision entry makes
(D219): archiving the SAME calendar day out of `semiannual` and
`annual` — both seven-day-wide ranges — must leave TWO rows, because the two are independent
observations
even when their bucket happens to start on the same date. A second arm builds the archive's
own key with `width_days` in place of `range` and shows THAT key collapses the two into one
row — the guard is trusted only once it has been seen to fail on the defect it guards
(`CLAUDE.md`'s own rule).

PATH GATED, THE SIXTEENTH (D247, owner's word 2026-09-23): `make pricearchive-selftest`,
wired into `make check` and `make ci-check` through `scripts/guard-scope.py`, exactly like
`cid-selftest` right beside it in both recipes. This file is no longer the exception it was
when written — `banchi archive sweep --write` runs `pipeline/pricearchive.py` against the
owner's real store, D231, and the sentence that used to sit here ("no caller yet reachable
from a screen") had gone stale under it. The owner's own words for the fix: "once it's
done, it only needs to be tested when touched" — never on every commit, only when this
file's own derived subjects change (`scripts/guard-scope.py:derive_subjects`, read from this
file's own imports, never hand-typed beside it).
"""

from __future__ import annotations

import functools
import importlib.util
import io
import json
import sqlite3
import sys
import time
from contextlib import contextmanager, nullcontext, redirect_stderr
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Dict, List
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cli import cmd_pricearchive  # noqa: E402
from harness.tests import price_refusals  # noqa: E402
from harness.tests.home import isolated_home  # noqa: E402
from pipeline import games as games_module  # noqa: E402
from pipeline import join as join_module  # noqa: E402
from pipeline import net  # noqa: E402
from pipeline import pricearchive as archive_walk  # noqa: E402
from pipeline import pricehistory  # noqa: E402
from pipeline import pricerefresh  # noqa: E402
from pipeline import productview  # noqa: E402
from pipeline import tcgcsv as tcgcsv_module  # noqa: E402
from pipeline.pricehistory import Bucket as HistoryBucket  # noqa: E402
from pipeline.pricehistory import Reading as HistoryReading  # noqa: E402
from pipeline.pricehistory import Series  # noqa: E402
from store import files  # noqa: E402
from store.master import Card  # noqa: E402
from store.orders import OrderLine, OrderRecord  # noqa: E402
from store import clock  # noqa: E402
from store.pricearchive import RANGE_WIDTH_DAYS, Bucket, PriceArchive, Source, _key, newest_key  # noqa: E402
from store.session import Store  # noqa: E402
from store.skus import SkuRow, split_condition  # noqa: E402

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
            for line in str(detail).splitlines()[:8]:
                print(f"         {line}")


class _FakeArchiveForSku:
    """A `store/pricearchive.py:PriceArchive`-shaped stand-in over a plain
    `sku -> productId` dict, for `resolve_by_sku`'s own tier (a) — the one method it calls,
    `for_sku`, answering a single synthetic `Bucket` with everything else zeroed, since
    `resolve_by_sku` reads only `.product_id` off whatever `for_sku` returns."""

    def __init__(self, verified: Dict[str, int]):
        self._verified = verified

    def for_sku(self, sku: str):
        product_id = self._verified.get(sku)
        if not product_id:
            return []
        return [
            Bucket(
                sku=sku, product_id=int(product_id), range="month", width_days=1,
                start="2026-01-01", market=None, quantity=0, transactions=0,
                low=None, high=None, at=0,
            )
        ]


class FakeMarket:
    """Answers `readings_for_rows` out of a fixed script, no network, no `Market` at all.

    `script` maps sku -> {range: Series}. A sku with no entry is a REFUSAL, exactly like the
    real `Market.readings_for_rows` reporting a sku it could not resolve — both directions
    (found and refused) are exercised by every test below that touches this class.
    """

    def __init__(self, script: Dict[str, Dict[str, Series]], refuse: Dict[str, str] = None):
        self.script = script
        self.refuse = refuse or {}

    def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
        readings = {}
        refusals = dict(self.refuse)
        for row in rows:
            sku = row.get("TCGplayer Id", "")
            series_by_range = self.script.get(sku)
            if series_by_range is None:
                refusals.setdefault(sku, "not in the script")
                continue
            wanted = {r: s for r, s in series_by_range.items() if r in ranges}
            readings[sku] = HistoryReading(sku=sku, product_id=42, series=wanted)
        return readings, refusals


class RecordingMarket:
    """Answers every SKU it is asked about out of `script`, and REMEMBERS every SKU it was
    ever asked about — the proof surface for "a resumed sweep must not re-fetch what it
    already holds from this same pass" (D224). A test hands this the
    SKUs a chunk is supposed to skip and asserts they never appear in `.asked`.

    ONE CALL RAISES ON PURPOSE, IF `raise_on` NAMES A SKU. This is the stand-in for a
    dropped connection or a Ctrl-C mid-chunk (D224's other half): the
    exception is a plain `RuntimeError`, never a `pipeline.pricehistory.PriceHistoryError`,
    so it propagates PAST `readings_for_rows`'s own per-product `except` the same way a
    `KeyboardInterrupt` would — this class is not exercising that internal catch, it is
    exercising what happens to a CALLER who chunks the walk instead of a caller who does not.
    """

    def __init__(self, script, raise_on=None):
        self.script = script
        self.raise_on = raise_on or set()
        self.asked = set()
        self.requests = 0

    def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
        readings = {}
        refusals = {}
        for row in rows:
            sku = row.get("TCGplayer Id", "")
            self.asked.add(sku)
            self.requests += len(ranges)
            if sku in self.raise_on:
                raise RuntimeError(f"connection dropped reading {sku}")
            series_by_range = self.script.get(sku)
            if series_by_range is None:
                refusals.setdefault(sku, "not in the script")
                continue
            wanted = {r: s for r, s in series_by_range.items() if r in ranges}
            readings[sku] = HistoryReading(sku=sku, product_id=42, series=wanted)
        return readings, refusals


def _series(sku: str, range_: str, start: date, market: str, quantity: int = 1) -> Series:
    bucket = HistoryBucket(
        start=start,
        market=Decimal(market),
        quantity=quantity,
        transactions=quantity,
        low=Decimal(market),
        high=Decimal(market),
    )
    return Series(
        sku=sku, product_id=42, range=range_, variant="Normal", condition="Near Mint",
        language="English", total_quantity_sold=quantity, total_transaction_count=quantity,
        buckets=(bucket,),
    )


# ------------------------------------------- the nightly pass, `_sweep --write`, driven whole

OLD_READ = 1_000  # an `at` far outside the resume window, so the SKU is read again


def _sweep_write():
    """`archive sweep --write` over the current store: `(exit code, every line it said)`."""
    lines: List[str] = []
    code = cmd_pricearchive._sweep(SimpleNamespace(write=True), lines.append)
    return code, "\n".join(lines)


def _old_bucket(sku: str, product_id: int, at: int = OLD_READ) -> Dict[str, Bucket]:
    return {_key(sku, "month", "2025-01-01"): Bucket(
        sku=sku, product_id=product_id, range="month", width_days=RANGE_WIDTH_DAYS["month"],
        start="2025-01-01", market="1.00", quantity=1, transactions=1,
        low="1.00", high="1.00", at=at,
    )}


def _sold_and_identified_arm() -> None:
    """A sold SKU whose order line name does not parse, but which the store already identifies,
    is read by the sweep: One Piece names leave the set code out of the group name."""
    print("\n-- cli/cmd_pricearchive.py: a sold SKU the store already identifies is read --")
    line = "One Piece Card Game"
    groups = {join_module.normalize_set("OP13: Carrying On His Will"):
              {"name": "OP13: Carrying On His Will", "groupId": 1}}

    class SoldMarket(RecordingMarket):
        def __init__(self):
            super().__init__({sku: {"month": _series(sku, "month", date(2026, 1, 1), "9.00")}
                              for sku in ("OPSKUS", "OPARCH", "PKWORN", "NOBODY", "CARD1")})
            self.product_ids = {}

        def category_id(self, product_line):
            return 68

        def groups(self, category_id):
            return groups

        def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
            self.product_ids.update(product_ids or {})
            return super().readings_for_rows(rows, ranges, product_ids=product_ids)

    def _skus_row(sku, product_line, condition):
        raw = {
            tcgcsv_module.SKU_COLUMN: sku,
            tcgcsv_module.PRODUCT_LINE_COLUMN: product_line,
            tcgcsv_module.SET_COLUMN: "Some Set",
            tcgcsv_module.NAME_COLUMN: f"Name {sku}",
            tcgcsv_module.NUMBER_COLUMN: "1/100",
            tcgcsv_module.CONDITION_COLUMN: condition,
        }
        grade, printing = split_condition(condition)
        return SkuRow(
            product_line=product_line, set_name="Some Set", product_name=f"Name {sku}",
            number="1/100", rarity="", condition=condition, grade=grade, printing=printing,
            first_seen=1, last_seen=1,
            source="export-tcgplayer-20260101-000000-cccccccc.csv", raw=raw,
        )

    with isolated_home():
        with Store().write() as snapshot:
            snapshot.ledger.orders["tcg:sold"] = OrderRecord(
                source="tcgplayer", number="sold", status="Open",
                lines=[
                    OrderLine(sku=sku, quantity=1, unit_price="20.00",
                              name=f"{line} - Carrying On His Will: {sku} - #OP13-001 - Near Mint")
                    for sku in ("OPSKUS", "OPARCH", "NOBODY")
                ] + [OrderLine(sku="PKWORN", quantity=1, unit_price="8.00", name="junk")],
            )
            # One ordinary card, so the pass has a subject whatever it does with the four above.
            snapshot.inventory.cards["1:1"] = Card(
                box=1, index=1, sku="CARD1", name="Card Own Name", number="1/100",
                set_name="Origins", game="riftbound", condition="Near Mint",
            )
            snapshot.skus.entries["OPSKUS"] = _skus_row("OPSKUS", line, "Near Mint Foil")
            snapshot.skus.entries["PKWORN"] = _skus_row("PKWORN", "Pokemon", "Moderately Played")
            snapshot.archive.upsert(_old_bucket("OPARCH", 777))

        refused: Dict[str, str] = {}
        archive_walk.rows_from_store(Store().read(), market=SoldMarket(), refusals=refused)
        ok("Carrying On His Will" in refused.get("NOBODY", ""),
           "SETUP: the One Piece order name really does not parse against the group "
           "'OP13: Carrying On His Will'", refused)

        market = SoldMarket()
        with mock.patch.object(pricehistory, "Market", lambda **_kwargs: market):
            code, said = _sweep_write()
        read = {b.sku for b in Store().read().archive.entries.values() if b.at > OLD_READ}
        ok("OPSKUS" in market.asked and "OPSKUS" in read,
           "a sold One Piece SKU the skus table holds is asked for and its sales are saved",
           (market.asked, read, said))
        ok("OPARCH" in market.asked and market.product_ids.get("OPARCH") == 777 and "OPARCH" in read,
           "a sold SKU only the archive's productId identifies is asked for by that id",
           (market.asked, market.product_ids, said))
        ok("PKWORN" in market.asked and "PKWORN" in read,
           "any game and any condition: a sold, played Pokemon SKU the skus table holds is read",
           (market.asked, said))
        named = {text.strip() for text in said.splitlines()}
        ok(not {"OPSKUS", "OPARCH", "PKWORN"} & named,
           "no identified SKU is listed as skipped or unanswered", said)
        ok("NOBODY" not in market.asked and "NOBODY" in named and code == 0,
           "a sold SKU nothing identifies is still named as skipped, and does not fail the pass",
           (code, market.asked, said))


RIFTBOUND_LINE = "Riftbound League of Legends Trading Card Game"


def _catalog_sku(sku: str, product_line: str, name: str, condition: str) -> SkuRow:
    raw = {
        tcgcsv_module.SKU_COLUMN: sku,
        tcgcsv_module.PRODUCT_LINE_COLUMN: product_line,
        tcgcsv_module.SET_COLUMN: "Origins",
        tcgcsv_module.NAME_COLUMN: name,
        tcgcsv_module.NUMBER_COLUMN: f"{sku}/298",
        tcgcsv_module.RARITY_COLUMN: "Rare",
        tcgcsv_module.CONDITION_COLUMN: condition,
    }
    grade, printing = split_condition(condition)
    return SkuRow(
        product_line=product_line, set_name="Origins", product_name=name,
        number=raw[tcgcsv_module.NUMBER_COLUMN], rarity="Rare", condition=condition,
        grade=grade, printing=printing, first_seen=1, last_seen=1,
        source="export-tcgplayer-20260101-000000-cccccccc.csv", raw=raw,
    )


class _HistoryHost:
    """The history host, under the REAL `pricehistory.Market`: only `net.request` is stubbed, so
    the request count, the refusal texts and the retry rules are the reader's own. Product ids
    name the SKUs (`pid_of`). `offline` answers no connection for those SKUs, `broken` answers
    500 for them, `blocked` is the request numbers answered 403, `drop` is `(sku, range, error)`
    triples, each raised for the first request of that one range only. `lookup` answers the
    catalog's own requests, an error to raise or a body to return, in place of the one group held
    in memory. Every request advances the synthetic clock by `latency`; `Market`'s own courtesy
    waits advance it too. `lookup` may also be a function of the URL."""

    def __init__(self, skus, *, offline=(), broken=(), sales=(), blocked=range(0), latency=0.1, drop=(),
                 lookup=None):
        self.pid_of = {sku: 1000 + n for n, sku in enumerate(skus)}
        self.offline = {self.pid_of[s] for s in offline}
        self.broken = {self.pid_of[s] for s in broken}
        self.sales = {self.pid_of[s]: s for s in sales}
        self.blocked = blocked
        self.latency = latency
        self.clock = 50_000.0
        self.count = 0
        self.asked = set()
        self.order = []  # the SKUs, in the order first asked
        self.drop = {(self.pid_of[sku], range_): error for sku, range_, error in drop}
        self.lookup = lookup

    def request(self, url, **_kwargs):
        if self.lookup is not None and "/price/history/" not in url:
            if callable(self.lookup):
                return self.lookup(url)
            if isinstance(self.lookup, BaseException):
                raise self.lookup
            return self.lookup
        product = int(url.split("/price/history/")[1].split("/")[0])
        self.count += 1
        self.clock += self.latency
        if product not in self.asked:
            self.order += [sku for sku, pid in self.pid_of.items() if pid == product]
        self.asked.add(product)
        error = self.drop.pop((product, url.split("range=")[1]), None)
        if error is not None:
            raise error
        if product in self.offline:
            raise net.Offline("no connection")
        if product in self.broken:
            raise price_refusals.net_error(500)
        if self.count in self.blocked:
            raise price_refusals.net_error(403)
        if product not in self.sales:
            return b'{"count": 0, "result": null}'
        return json.dumps({"count": 1, "result": [{
            "skuId": self.sales[product], "variant": "Normal", "language": "English",
            "condition": "Near Mint",
            "buckets": [{"bucketStartDate": "2026-01-01", "marketPrice": "5.00",
                         "quantitySold": "1", "transactionCount": "1",
                         "lowSalePrice": "5.00", "highSalePrice": "5.00"}],
        }]}).encode("utf-8")

    def _sleep(self, seconds):
        self.clock += seconds

    @contextmanager
    def live(self):
        # The catalog walk an order line's name needs: one Riftbound group, held in memory.
        groups = {join_module.normalize_set("Origins"): {"name": "Origins", "groupId": 1}}
        held = {} if self.lookup is not None else {
            "category_id": lambda _self, _line: 89, "groups": lambda _self, _id: groups,
        }
        catalog = mock.patch.multiple(pricehistory.Market, **held) if held else nullcontext()
        with mock.patch.object(net, "request", self.request), catalog, \
                mock.patch.object(time, "sleep", self._sleep), \
                mock.patch.object(time, "monotonic", lambda: self.clock), \
                redirect_stderr(io.StringIO()):
            yield self

    def seed(self, at: int = OLD_READ, *, catalog=False, sold=(), unheld=(), skip=()) -> None:
        """One card per SKU, its productId already archived, read at `at` in every range.
        `catalog` seeds a `skus` row in place of the card, so the SKU is in the catalog tail.
        `sold` also gives those SKUs an order line, so each has a ledger row to retry with.
        `unheld` SKUs get the order line alone, so only the catalog lookup can name them.
        `skip` SKUs get nothing: the caller seeds them."""
        with Store().write() as snapshot:
            for n, (sku, product) in enumerate(self.pid_of.items()):
                if sku in skip:
                    continue
                if sku in sold or sku in unheld:
                    snapshot.ledger.orders[f"tcg:{sku}"] = OrderRecord(
                        source="tcgplayer", number=sku, status="Open",
                        lines=[OrderLine(
                            sku=sku, quantity=1, unit_price="5.00",
                            name=f"{RIFTBOUND_LINE} - Origins: Card {sku} - #1/100 - Near Mint",
                        )],
                    )
                if sku in unheld:
                    continue
                if catalog:
                    snapshot.skus.entries[sku] = _catalog_sku(
                        sku, RIFTBOUND_LINE, f"Card {sku}", "Near Mint",
                    )
                else:
                    snapshot.inventory.cards[f"1:{n + 1}"] = Card(
                        box=1, index=n + 1, sku=sku, name=f"Card {sku}", number="1/100",
                        set_name="Origins", game="riftbound", condition="Near Mint",
                    )
                for range_ in pricehistory.RANGES:
                    snapshot.archive.upsert({_key(sku, range_, "2025-01-01"): Bucket(
                        sku=sku, product_id=product, range=range_,
                        width_days=RANGE_WIDTH_DAYS[range_], start="2025-01-01",
                        market="1.00", quantity=1, transactions=1,
                        low="1.00", high="1.00", at=at,
                    )})


def _daily_job():
    """`scripts/price-refresh-daily.py` as a module, its log held in a list."""
    path = ROOT / "scripts" / "price-refresh-daily.py"
    spec = importlib.util.spec_from_file_location("price_refresh_daily_under_test", path)
    job = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(path.parent))
    try:
        spec.loader.exec_module(job)
    finally:
        sys.path.remove(str(path.parent))
    lines: List[str] = []
    job.log = lines.append
    return job, lines


def _outage_arm() -> None:
    """"Answered with no sale" is said only when every request was answered, an outage fails the
    pass, and one product that keeps answering 500 does not."""
    print("\n-- cli/cmd_pricearchive.py: an outage is not a night with no sale --")
    skus = [f"P{n}" for n in range(1, 7)]

    def _night(seeded, **faults):
        with isolated_home():
            host = _HistoryHost(seeded, **faults)
            host.seed()
            with host.live():
                code, said = _sweep_write()
            read = {b.sku for b in Store().read().archive.entries.values()
                    if b.start == "2026-01-01"}
        return code, said, read, host

    with mock.patch.object(archive_walk, "CHUNK_SKUS", 2):
        code, said, _read, host = _night(skus)
        ok(code == 0 and host.asked == set(host.pid_of.values()) and "no sale" in said,
           "when every request was answered and nothing sold, the pass says no sale and ends ok",
           (code, said))

        code, said, _read, _host = _night(skus, offline=skus)
        ok("no sale" not in said,
           "a pass where nothing was answered never says the SKUs had no sale", said)
        ok(code != 0, "a pass where the host was never reached ends as failed", (code, said))

        code, said, read, _host = _night(skus, sales=skus[:2], offline=skus[2:])
        ok(code != 0, "a pass whose outage starts partway ends as failed", (code, said))
        ok(read == {"P1", "P2"}, "what was read before the outage stays saved", read)

        code, said, _read, _host = _night(skus, broken=["P3"])
        ok("no sale" not in said,
           "with one product answering 500 and no sales elsewhere, 'no sale' is not said", said)
        ok(code == 0, "one product that keeps answering 500 does not fail the pass", (code, said))

        code, said, read, _host = _night(skus, broken=["P3"], sales=[s for s in skus if s != "P3"])
        ok(code == 0 and read == set(skus) - {"P3"},
           "one broken product among sold ones: the pass ends ok and the others are saved",
           (code, read, said))

        code, said, _read, _host = _night(skus[:5], broken=["P5"], sales=skus[:4])
        ok(code == 0,
           "a broken product ALONE in the last, short batch does not fail the pass either",
           (code, said))

        # Every SKU of the first batch is read in one range and refused in the rest, so the pass
        # holds buckets and no SKU read whole. Then the whole second batch is answered 403.
        ranges = pricehistory.RANGES
        code, said, read, host = _night(skus, sales=skus, drop=[
            (sku, range_, price_refusals.net_error(500))
            for sku in skus[:2] for range_ in ranges[1:]
        ] + [
            (sku, range_, price_refusals.net_error(403)) for sku in skus[2:4] for range_ in ranges
        ])
        ok({"P1", "P2"} <= read and "4 sku(s) asked for and never answered" in said,
           "SETUP: the first batch is read in part and the second is refused", (read, said))
        ok("refused from the first sku" not in said and "No bucket was written" not in said,
           "a 403 after batches read only in part is not a refusal from the first SKU", said)
        ok(said.count("the host throttled this session") == 1 and "and continuing" in said,
           "that 403 is a throttle: the pass backs off once and goes on", said)
        ok(code == 0 and {"P5", "P6"} <= read,
           "the third batch answers, and that pass ends ok", (code, read, said))

        # The job itself: the next start of the same day tries again.
        with isolated_home():
            job, lines = _daily_job()
            down = _HistoryHost(skus, sales=skus, offline=skus[2:])
            down.seed()
            with down.live():
                job.sweep_archive(pricerefresh)
            up = _HistoryHost(skus, sales=skus)
            with up.live():
                job.sweep_archive(pricerefresh)
        ok({up.pid_of[s] for s in skus[2:]} <= up.asked,
           "after a night cut by an outage, the next start asks for what was missed",
           (up.asked, lines[-8:]))

    # The catalog tail, capped: a product whose answer is owed is asked before those behind it.
    def _next_start(count, *, chunk, cap, **faults):
        """Two starts over `count` catalog-only SKUs, `cap` of them per pass: the SKUs the
        second one asked for, then the first one's `(code, said)`."""
        tail = [f"K{n}" for n in range(1, count + 1)]
        capped = functools.partial(archive_walk.rows_from_store, catalog_limit=cap)
        with isolated_home(), mock.patch.object(archive_walk, "CHUNK_SKUS", chunk), \
                mock.patch.object(archive_walk, "rows_from_store", capped):
            first = _HistoryHost(tail, **faults)
            first.seed(catalog=True)
            with first.live():
                told = _sweep_write()
            second = _HistoryHost(tail, sales=faults.get("sales", ()))
            with second.live():
                _sweep_write()
        return second.order, told

    asked, told = _next_start(4, chunk=2, cap=2)
    ok(asked == ["K3", "K4"],
       "CONTROL: a catalog product answered with no sale goes behind the ones not yet asked",
       (asked, told))
    asked, told = _next_start(4, chunk=2, cap=2, offline=["K1", "K2"])
    ok(asked == ["K1", "K2"],
       "a catalog product whose call was lost is asked again at the next start, before the "
       "products behind it", (asked, told))
    asked, told = _next_start(
        2, chunk=2, cap=1, sales=["K1"], drop=[("K1", "quarter", net.Offline("no connection"))],
    )
    ok(asked == ["K1"],
       "a lost call is still owed when a range read before it left a new bucket", (asked, told))
    for label, error in (("no connection", net.Offline("no connection")),
                         ("HTTP 503", price_refusals.net_error(503))):
        asked, told = _next_start(2, chunk=2, cap=1, drop=[
            ("K1", "month", price_refusals.net_error(500)), ("K1", "quarter", error),
        ])
        ok(told[0] == 1,
           f"a plain 500 on an earlier range does not hide a later lost call ({label}): the "
           "pass ends as failed", told)
        ok(asked == ["K1"],
           f"and that product ({label} after a 500) is asked again first", (asked, told))
    asked, told = _next_start(6, chunk=3, cap=3, broken=["K1", "K2", "K3"])
    ok(asked == ["K1", "K2", "K3"],
       "a whole batch answered 500 is owed too: the next start asks it again first",
       (asked, told))

    # A sold SKU a card also covers has a ledger row to retry with. A lost range is not the
    # row's fault, so no retry may clear the refusal.
    def _ranges_lost(*faults, skus=("P1",)):
        """One pass in which P1's ranges fail as `faults` say, in range order: `(exit code, said,
        the delay saved for the next start)`."""
        with isolated_home():
            host = _HistoryHost(skus, sales=skus, drop=[
                ("P1", range_, error) for range_, error in zip(pricehistory.RANGES, faults) if error
            ])
            host.seed(sold=skus)
            with host.live():
                code, said = _sweep_write()
            delay = archive_walk.load_pace(cmd_pricearchive._pace_file())
        return code, said, delay

    for label, error in (("no connection", net.Offline("no connection")),
                         ("HTTP 503", price_refusals.net_error(503))):
        code, said, _delay = _ranges_lost(None, error)
        ok("1 sku(s) asked for and never answered" in said,
           f"a sold, card-covered SKU that lost one range ({label}) stays refused", said)
        ok(code == 1, f"and that pass ({label}) ends as failed", (code, said))
    throttle = "the host throttled this session: 1 sku(s)"
    code, said, _delay = _ranges_lost(None, price_refusals.net_error(403))
    ok("1 sku(s) asked for and never answered" in said,
       "a sold, card-covered SKU that lost one range (HTTP 403) stays refused", said)
    ok(throttle in said, "a 403 after ranges that were read counts as a throttle", (code, said))

    plain = pricehistory.status_message("Internal Server Error")
    code, said, delay = _ranges_lost(price_refusals.net_error(500), price_refusals.net_error(403))
    ok(throttle in said, "a plain 500 on an earlier range does not hide a later 403", (code, said))
    ok(delay > archive_walk.DEFAULT_COURTESY_DELAY_SECONDS,
       "and that 403 saves a slower delay for the next start", (delay, said))
    ok(plain in said, "and the throttle's words replace the 403's alone, not the 500's", said)

    code, said, _delay = _ranges_lost(
        price_refusals.net_error(403), net.Offline("no connection"), skus=("P1", "P2"),
    )
    ok(throttle in said and code == 1,
       "a throttle's words leave a lost call read after the 403: the pass ends as failed",
       (code, said))

    # A sold SKU known only from an order line needs the catalog to be named. A lookup that got no
    # answer is an outage; a product line the catalog does not list is not.
    def _lookup(lookup, *, held=(), at=OLD_READ):
        with isolated_home():
            host = _HistoryHost([*held, "S1"], lookup=lookup)
            host.seed(at, unheld=["S1"])
            with host.live():
                return _sweep_write()

    unresolved = "could not be resolved against the tcgcsv category list"
    for label, error in (("no connection", net.Offline("no connection")),
                         ("HTTP 503", price_refusals.net_error(503))):
        for night, seeded in (("no SKU to sweep", {}),
                              ("nothing left to read", {"held": ["P1"], "at": int(time.time())}),
                              ("cards to read", {"held": ["P1"]})):
            code, said = _lookup(error, **seeded)
            where = f"({label}, {night})"
            ok(code == 1, f"a catalog lookup that got no answer fails the pass {where}",
               (code, said))
            ok("was not looked up" in said and unresolved not in said,
               f"and the line says the lookup got no answer {where}", said)
            ok("every sku asked for came back" not in said and "no sale" not in said,
               f"and the pass claims no full answer and no night with no sale {where}", said)
    code, said = _lookup(b'{"results": []}', held=["P1"])
    ok(code == 0 and unresolved in said,
       "CONTROL: a product line the catalog does not list does not fail the pass", (code, said))

    # A batch refused whole with no call lost may be products that fail every night, with others
    # behind them that answer. Batches of three, so one is as many products as a degraded host.
    tail = [f"B{n:02d}" for n in range(1, 19)]

    def _batches(*refused, **faults):
        """One pass in which the batches numbered `refused` answer 500: `(the batches asked, exit
        code, said)`."""
        broken = [sku for n in refused for sku in tail[3 * n - 3:3 * n]]
        with isolated_home(), mock.patch.object(archive_walk, "CHUNK_SKUS", 3):
            host = _HistoryHost(tail, **{"broken": broken, **faults})
            host.seed()
            with host.live():
                code, said = _sweep_write()
        return sorted({tail.index(sku) // 3 + 1 for sku in host.order}), code, said

    every = [1, 2, 3, 4, 5, 6]
    asked, code, said = _batches(1)
    ok(asked == every, "one batch refused whole does not hide the batches behind it",
       (asked, said))
    asked, code, said = _batches(1, 2, 4, 5)
    ok(asked == every, "an answered batch starts the count of refused batches again",
       (asked, said))
    asked, code, said = _batches(1, 2, 3)
    ok(asked == [1, 2, 3] and code == 1,
       "the third batch refused whole in a row stops the pass, and it ends as failed",
       (asked, code, said))
    asked, code, said = _batches(offline=tail[:3])
    ok(asked == [1], "a batch refused whole with a lost call stops the pass at once",
       (asked, said))


def _press(**args):
    """One `archive` press over the current store: `(exit code, every line it said)`. A press
    that raises answers no code and the exception as its one line, so the case fails on its
    assert."""
    lines: List[str] = []
    try:
        code = cmd_pricearchive.run(SimpleNamespace(sku=None, **args), lines.append)
    except Exception as exc:  # noqa: BLE001 - returned, so the caller asserts on it
        return None, f"raised {type(exc).__name__}: {exc}"
    return code, "\n".join(lines)


def _not_a_database() -> None:
    """The store file is replaced by bytes that are no database: the open itself refuses."""
    folder = files.inventory_dir()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "store.sqlite").write_bytes(b"this file is no database. " * 400)


def _damaged_page() -> None:
    """A store that opens, with the first page of its price history overwritten: only a later
    read meets the damage."""
    _HistoryHost(["P1"]).seed()
    target = files.inventory_dir() / "store.sqlite"
    conn = sqlite3.connect(str(target))
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    size = conn.execute("PRAGMA page_size").fetchone()[0]
    page = conn.execute(
        "SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'price_history'"
    ).fetchone()[0]
    conn.close()
    with open(target, "r+b") as handle:
        handle.seek((page - 1) * size)
        handle.write(b"\xa5" * size)


def _store_fault_arm() -> None:
    """A store that cannot be read is said in one line by every press, and fails the daily job's
    step without failing the job."""
    print("\n-- cli/cmd_pricearchive.py: a store that cannot be read is said, not raised --")
    fault = "the store could not be read or written"
    presses = (
        ("sweep --write", {"archive_command": "sweep", "write": True}),
        ("the sweep preview", {"archive_command": "sweep", "write": False}),
        ("show", {"archive_command": "show"}),
    )
    for label, damage in (("no database", _not_a_database), ("a damaged page", _damaged_page)):
        for name, args in presses:
            with isolated_home():
                damage()
                with _HistoryHost(["P1"]).live():
                    code, said = _press(**args)
            ok(code == 1 and sum(fault in line for line in said.splitlines()) == 1,
               f"{name} over a store with {label} says so in one line and ends 1", (code, said))

    with isolated_home():
        _damaged_page()
        later = None
        snapshot = Store().read()
        try:
            list(snapshot.archive.entries)
        except sqlite3.DatabaseError as exc:
            later = exc
    ok(later is not None,
       "SETUP: the damaged store opens, and the price history read after it refuses", later)

    with isolated_home():
        _not_a_database()
        job, lines = _daily_job()
        code, raised = None, ""
        with mock.patch.object(job, "refresh", lambda *_args: None), \
                mock.patch.object(job, "read_daily_prices", lambda *_args: None):
            try:
                code = job.run()
            except Exception as exc:  # noqa: BLE001 - asserted on below
                raised = f"{type(exc).__name__}: {exc}"
        step = ((pricerefresh.read_status() or {}).get("steps") or {}).get("archive") or {}
    ok(step.get("ok") is False,
       "the daily job notes a failed `archive` step over a store it cannot read",
       (step, raised, lines))
    ok(code == 0, "and the daily job still ends 0", (code, raised, lines))


def _stale_list_arm() -> None:
    """A saved set list that lacks a sold SKU's set, served because the refresh failed, is said to
    be that, and fails the pass only when the refresh was a lost call."""
    print("\n-- pipeline/pricearchive.py: a saved set list that stands in for a new one --")
    silent = "the catalog did not answer with a new set list"
    unlisted = "No group tcgcsv lists for"

    def _night(lookup, saved_set="Proving Grounds"):
        """One pass over a held card and the sold S1, whose set is `Origins`, with a saved set
        list holding `saved_set` and older than its life: `(exit code, said, SKUs read)`."""
        with isolated_home():
            host = _HistoryHost(["P1", "S1"], sales=["P1", "S1"], lookup=lookup)
            host.seed(unheld=["S1"])
            cache = cmd_pricearchive.market_cache_dir() / "tcgcsv"
            (cache / "89" / "1").mkdir(parents=True, exist_ok=True)
            for path, results in (
                (cache / "categories.json", [{"name": RIFTBOUND_LINE, "categoryId": 89}]),
                (cache / "89" / "groups.json", [{"name": saved_set, "groupId": 1}]),
                (cache / "89" / "1" / "products.json", [{
                    "productId": host.pid_of["S1"], "name": "Card S1",
                    "extendedData": [{"name": "Number", "value": "1/100"}],
                }]),
            ):
                path.write_text(json.dumps({"fetched_at": 0, "payload": {"results": results}}))
            with host.live():
                code, said = _sweep_write()
            read = {b.sku for b in Store().read().archive.entries.values()
                    if b.start == "2026-01-01"}
        return code, said, read

    for label, error, ends in (
        ("no connection", net.Offline("no connection"), 1),
        ("HTTP 503", price_refusals.net_error(503), 1),
        ("HTTP 403", price_refusals.net_error(403), 0),
        ("HTTP 500", price_refusals.net_error(500), 0),
    ):
        code, said, _read = _night(error)
        ok(silent in said and unlisted not in said,
           f"a saved list that lacks the set says the catalog did not answer ({label})", said)
        ok(code == ends, f"and that pass ({label}) ends {ends}", (code, said))

    code, said, _read = _night(b'{"results": [{"name": "Proving Grounds", "groupId": 1}]}')
    ok(unlisted in said and silent not in said and code == 0,
       "CONTROL: a new list that lacks the set keeps its refusal, and the pass ends ok",
       (code, said))
    code, said, read = _night(net.Offline("no connection"), saved_set="Origins")
    ok("S1" in read and code == 0,
       "CONTROL: a name the saved list resolves is read, and the pass ends ok",
       (code, read, said))


def _newer_set_arm() -> None:
    """A sold card a card record covers, met by a lost set-list lookup, is not a card the catalog
    lacks: the pass says the lookup got no answer, ends failed and sends nothing to Review."""
    print("\n-- pipeline/pricearchive.py: a lost lookup for a sold card a record covers --")

    def _listing(results):
        return json.dumps({"results": results}).encode("utf-8")

    def _night(*, card_set, card_name, ledger_name, groups, number="1/100", products=None,
               held=(), more=()):
        """`held` adds cards with an archived productId that sell, and `more` cards like C1.
        One pass over the sold card C1, with no archived productId, and a saved set list
        holding `Origins` and older than its life. `groups` answers the refresh of that list, or
        is raised by it. The saved product list of `Origins` holds C1's product, and `products`,
        when given, is raised by its refresh. Every other set's product list is empty:
        `(exit code, said, SKUs read, cards waiting in Review)`."""
        with isolated_home():
            host = _HistoryHost(["C1", *held, *more], sales=["C1", *held])
            host.seed(skip=["C1", *more])
            product = {"productId": host.pid_of["C1"], "name": "Card C1",
                       "extendedData": [{"name": "Number", "value": "1/100"}]}

            def lookup(url):
                if url.endswith("/products"):
                    if not url.endswith("/89/1/products"):
                        return _listing([])
                    if products is not None:
                        raise products
                    return _listing([product])
                if isinstance(groups, BaseException):
                    raise groups
                return _listing([{"name": name, "groupId": i} for i, name in enumerate(groups, 1)])

            host.lookup = lookup
            with Store().write() as snapshot:
                snapshot.inventory.cards["1/1"] = Card(
                    box=1, index=1, sku="C1", name=card_name, number=number, set_name=card_set,
                    game="riftbound", condition="Near Mint", state="identified",
                    photo="/photos/c1.jpg",
                )
                for n, sku in enumerate(more, 1):
                    snapshot.inventory.cards[f"2/{n}"] = Card(
                        box=2, index=n, sku=sku, name=card_name, number=number, set_name=card_set,
                        game="riftbound", condition="Near Mint", state="identified",
                        photo=f"/photos/{sku}.jpg",
                    )
                snapshot.ledger.orders["tcg:C1"] = OrderRecord(
                    source="tcgplayer", number="C1", status="Open",
                    lines=[OrderLine(sku="C1", quantity=1, unit_price="5.00", name=ledger_name)],
                )
            cache = cmd_pricearchive.market_cache_dir() / "tcgcsv"
            (cache / "89" / "1").mkdir(parents=True, exist_ok=True)
            for path, results in (
                (cache / "categories.json", [{"name": RIFTBOUND_LINE, "categoryId": 89}]),
                (cache / "89" / "groups.json", [{"name": "Origins", "groupId": 1}]),
                (cache / "89" / "1" / "products.json", [product]),
            ):
                path.write_text(json.dumps({"fetched_at": 0, "payload": {"results": results}}))
            with host.live():
                code, said = _sweep_write()
            after = Store().read()
            read = {b.sku for b in after.archive.entries.values() if b.start == "2026-01-01"}
            waiting = len(after.review.entries)
        return code, said, read, waiting

    def _sold(set_name, name, number="1/100"):
        return f"{RIFTBOUND_LINE} - {set_name}: {name} - #{number} - Near Mint"

    newer = {"card_set": "Newer Set", "card_name": "Card C1", "ledger_name": "junk"}
    # The card's own set is in the saved list and no product is this card, so only the ledger
    # row's set, the newer one, is behind the lost lookup.
    fallback = {"card_set": "Origins", "card_name": "Misread", "number": "9/100",
                "ledger_name": _sold("Newer Set", "Misread", "9/100")}
    for what, card in (("its own set is newer than the saved list", newer),
                       ("its ledger row's lookup is lost", fallback)):
        for label, error in (("no connection", net.Offline("no connection")),
                             ("HTTP 503", price_refusals.net_error(503))):
            code, said, _read, waiting = _night(groups=error, **card)
            why = f"a sold card, {what} ({label})"
            ok(pricehistory.lost_call(said),
               f"{why}: the report says the lookup got no answer", said)
            ok("has not published" not in said,
               f"{why}: the report does not call it a set the mirror lacks", said)
            ok(waiting == 0, f"{why}: it is not sent to Review", (waiting, said))
            ok(code == 1, f"{why}: the pass ends as failed", (code, said))
        code, said, _read, waiting = _night(groups=["Origins"], **card)
        ok((code, waiting) == (0, 1) and not pricehistory.lost_call(said),
           f"CONTROL: a sold card, {what}, and a new list that lacks the set: it goes to "
           "Review and the pass ends ok", (code, waiting, said))

    code, said, read, waiting = _night(
        groups=net.Offline("no connection"), card_set="Origins", card_name="Card C1",
        ledger_name=_sold("Newer Set", "Card C1"),
    )
    ok("C1" in read and (code, waiting) == (0, 0),
       "CONTROL: a card record that reads by itself is read, and its ledger row's lost lookup "
       "does not fail the pass", (code, waiting, read, said))

    # The card's set resolves and no product in its saved list is this card, so the refresh of
    # that product list is the lost lookup.
    unlisted = {"card_set": "Origins", "card_name": "New Card", "number": "99/100",
                "ledger_name": "junk", "groups": ["Origins"]}
    for label, error, ends in (
        ("no connection", net.Offline("no connection"), 1),
        ("HTTP 503", price_refusals.net_error(503), 1),
        # One card and a 403: the host refused everything, so the pass's end is another rule's.
        ("HTTP 403", price_refusals.net_error(403), None),
    ):
        code, said, _read, waiting = _night(products=error, **unlisted)
        why = f"a sold card its saved product list lacks ({label})"
        ok("did not answer with a new product list" in said,
           f"{why}: the report says the catalog did not answer with a new list", said)
        ok("Either the mirror does not carry it" not in said,
           f"{why}: the report does not call it a card the mirror lacks", said)
        ok(waiting == 0, f"{why}: it is not sent to Review", (waiting, said))
        if ends is not None:
            ok(code == ends, f"{why}: the pass ends {ends}", (code, said))
    code, said, _read, waiting = _night(**unlisted)
    ok((code, waiting) == (0, 1) and not pricehistory.lost_call(said),
       "CONTROL: an answered product list that lacks the sold card: it goes to Review and the "
       "pass ends ok", (code, waiting, said))

    code, said, read, waiting = _night(
        groups=["Origins"], products=net.Offline("no connection"), card_set="Origins",
        card_name="Misread", number="9/100", ledger_name=_sold("Origins", "Card C1"),
    )
    ok("C1" in read and (code, waiting) == (0, 0),
       "a card row the stale product list lacks still has its ledger row read from that list",
       (code, waiting, read, said))

    code, said, _read, waiting = _night(
        groups=["Origins", "Elsewhere"], products=net.Offline("no connection"),
        card_set="Origins", card_name="Misread", number="9/100",
        ledger_name=_sold("Elsewhere", "Misread", "9/100"),
    )
    ok(pricehistory.lost_call(said) and (code, waiting) == (1, 0),
       "a card row's lost lookup stays when its ledger row gets an answered miss: nothing goes "
       "to Review and the pass ends as failed", (code, waiting, said))

    # A newer-set card in each of the first two batches, a 403 on the set list: the price reads
    # all answer, so the catalog's refusal is no throttle. Rows run C1 (sold), then by SKU.
    with mock.patch.object(archive_walk, "CHUNK_SKUS", 2):
        code, said, read, waiting = _night(
            groups=price_refusals.net_error(403), held=("A1", "A3", "A4", "A5"), more=("A2",),
            **newer,
        )
    why = "a 403 set-list refresh with newer-set cards in two batches"
    ok(read == {"A1", "A3", "A4", "A5"}, f"{why}: every SKU the price host answers is read",
       (read, said))
    ok("throttled" not in said, f"{why}: no throttle is said", said)
    ok((code, waiting) == (0, 0), f"{why}: the pass ends ok and nothing goes to Review",
       (code, waiting, said))

    # The first batch holds nothing but such misses, so it asked the price host nothing.
    for label, error, ends in (
        ("no connection", net.Offline("no connection"), 1),
        ("HTTP 403", price_refusals.net_error(403), 0),
    ):
        with mock.patch.object(archive_walk, "CHUNK_SKUS", 3):
            code, said, read, waiting = _night(
                groups=error, held=("B1", "B2", "B3"), more=("A1", "A2"), **newer,
            )
        why = f"a first batch of saved-list misses only ({label})"
        ok(read == {"B1", "B2", "B3"}, f"{why}: the pass goes on to the next batch", (read, said))
        ok("answered nothing in this batch" not in said,
           f"{why}: the report does not say the price host answered nothing", said)
        ok((code, waiting) == (ends, 0), f"{why}: the pass ends {ends}", (code, waiting, said))


def _pace_arm() -> None:
    """The saved delay has a ceiling, and comes down gently after a clean pass that sent a few
    hundred requests."""
    print("\n-- cli/cmd_pricearchive.py: the saved delay has a ceiling and comes down --")
    saved = 0.82          # the delay the owner's store holds (D222, run 2)
    day_long = 10.97      # the delay that made one sweep run for 24 hours
    default = archive_walk.DEFAULT_COURTESY_DELAY_SECONDS

    def _pass(skus, *, start=saved, at=OLD_READ, **faults):
        """One pass from a saved delay: `(delay saved for the next start, delay saved at the
        first throttle or None, host, exit code, said)`."""
        first: List[float] = []
        real_save = archive_walk.save_pace

        def _save(path, *args, **kwargs):
            real_save(path, *args, **kwargs)
            if not first:
                first.append(archive_walk.load_pace(path))

        with isolated_home():
            host = _HistoryHost(skus, **faults)
            host.seed(at)
            path = cmd_pricearchive._pace_file()
            if start is not None:
                real_save(path, start, requests_made=1, elapsed_seconds=1.0, at=1)
            with mock.patch.object(archive_walk, "save_pace", _save), host.live():
                code, said = _sweep_write()
            after = archive_walk.load_pace(path)
        return after, (first[0] if first else None), host, code, said

    few = [f"F{n:03d}" for n in range(6)]
    with mock.patch.object(archive_walk, "CHUNK_SKUS", 2):
        slow = _pass(few, blocked=range(9, 10_000), latency=10.0)
        slower = _pass(few, blocked=range(9, 10_000), latency=100.0)
    ok(slow[1] is not None and slower[1] is not None,
       "SETUP: both nights were throttled and saved a delay", (slow[4], slower[4]))
    ok(slow[0] == slower[0],
       "the saved delay has a ceiling: a night ten times slower saves no longer a delay",
       (slow[0], slower[0]))
    ok(saved <= slower[0] < day_long,
       "the ceiling is at or above the delay that works, and below the day-long one",
       slower[0])

    many = [f"M{n:03d}" for n in range(250)]  # 1000 requests, past any "few hundred"
    after, _first, host, code, said = _pass(many)
    ok(code == 0 and host.count == 4 * len(many), "SETUP: a clean pass of 1000 requests",
       (code, host.count))
    ok(after < saved, "after a clean pass of a few hundred requests the saved delay comes down",
       after)
    ok(after >= saved / 2, "it comes down gently, never by more than half in one pass", after)

    after = _pass(many, start=None)[0]
    ok(after >= default, "it never comes down below the default delay", after)

    after, _first, host, _code, said = _pass(many[:5])
    ok(host.count == 20 and after == saved,
       "a clean pass of a few requests leaves the saved delay alone", (host.count, after))

    after, _first, host, _code, said = _pass(many, at=int(time.time()))
    ok(host.count == 0 and after == saved,
       "a night with nothing left to read leaves the saved delay alone", (host.count, after, said))

    after = _pass(many, offline=many[200:])[0]
    ok(after >= saved, "a pass cut by an outage does not bring the delay down", after)

    after, at_throttle, _host, code, said = _pass(many, blocked=range(801, 881))
    ok(at_throttle is not None and code == 0,
       "SETUP: one throttle after 800 requests, then the pass finished", (at_throttle, code, said))
    ok(after == at_throttle,
       "a pass that was throttled does not bring its own new delay down", (at_throttle, after))


def main() -> int:
    print("price-history archive self-test\n")

    # ---------------------------------------------------------------- store-level: the key
    print("-- store/pricearchive.py: the key argument (D278) --")
    archive = PriceArchive()
    same_day = date(2026, 1, 1)
    semiannual = Bucket(
        sku="111", product_id=42, range="semiannual", width_days=7,
        start=same_day.isoformat(), market="5.00", quantity=2, transactions=2,
        low="4.50", high="5.50", at=100,
    )
    annual = Bucket(
        sku="111", product_id=42, range="annual", width_days=7,
        start=same_day.isoformat(), market="6.00", quantity=3, transactions=3,
        low="5.50", high="6.50", at=100,
    )
    archive.upsert({
        _key("111", "semiannual", same_day.isoformat()): semiannual,
        _key("111", "annual", same_day.isoformat()): annual,
    })
    ok(len(archive.entries) == 2,
       "same sku, same start date, different ranges -> two rows, not one",
       dict(archive.entries))
    ranges_seen = {b.range for b in archive.entries.values()}
    ok(ranges_seen == {"semiannual", "annual"},
       "both ranges survive, each carrying its own market figure", ranges_seen)

    # The defect this guards against, PROVEN to fail on it: a WIDTH-only key merges them.
    width_only: Dict[str, Bucket] = {}
    for bucket in (semiannual, annual):
        collision_key = f"{bucket.sku}:{bucket.width_days}:{bucket.start}"
        width_only[collision_key] = bucket
    ok(len(width_only) == 1,
       "a key built from (sku, width_days, start) instead DOES collapse the two ranges into "
       "one row — this is the bug D219's key design avoids",
       width_only)

    # ---------------------------------------------------------------- never-delete
    print("\n-- store/pricearchive.py: a bucket a later pass does not mention survives --")
    archive2 = PriceArchive()
    archive2.upsert({
        _key("222", "month", "2026-01-01"): Bucket(
            sku="222", product_id=1, range="month", width_days=1, start="2026-01-01",
            market="1.00", quantity=1, transactions=1, low="1.00", high="1.00", at=100,
        ),
    })
    # A later pass over a DIFFERENT sku entirely — "222" is not mentioned at all.
    archive2.upsert({
        _key("333", "month", "2026-01-01"): Bucket(
            sku="333", product_id=2, range="month", width_days=1, start="2026-01-01",
            market="2.00", quantity=1, transactions=1, low="2.00", high="2.00", at=200,
        ),
    })
    ok("222:month:2026-01-01" in archive2.entries,
       "a sku no later sweep mentions is never deleted", dict(archive2.entries))
    ok(len(archive2.entries) == 2, "the new sku is ADDED beside it, not instead of it")

    # A later pass over the SAME key, with a corrected reading, replaces just that row.
    archive2.upsert({
        _key("222", "month", "2026-01-01"): Bucket(
            sku="222", product_id=1, range="month", width_days=1, start="2026-01-01",
            market="1.50", quantity=2, transactions=2, low="1.00", high="2.00", at=300,
        ),
    })
    corrected = archive2.entries["222:month:2026-01-01"]
    ok(corrected.market == "1.50" and corrected.at == 300,
       "a re-read of the SAME key with newer data replaces that row", corrected)

    # `record_pass` replaces only the range it names, not the whole sources table.
    archive2.record_pass([Source(range="month", at=100, requested=1, answered=1, refused=0)])
    archive2.record_pass([Source(range="annual", at=200, requested=1, answered=1, refused=0)])
    payload = {s["range"]: s for s in archive2.sources_payload()}
    ok(set(payload) == {"month", "annual"},
       "a pass over one range never erases another range's own accounting row", payload)

    # ------------------------------------------------- for_sku: an index, not a full scan
    print("\n-- store/pricearchive.py: for_sku answers what the scan did (in memory) --")

    def _old_for_sku(archive: PriceArchive, sku: str) -> List[Bucket]:
        """THE SCAN THIS FIX REPLACES — kept here ONLY as this test's own reference, never
        called by anything else. Byte-for-byte the old method body: filter every row this
        archive holds by `.sku`, then sort by `(range, start)`."""
        found = [b for b in archive.entries.values() if b.sku == str(sku)]
        found.sort(key=lambda b: (b.range, b.start))
        return found

    # A SYNTHETIC ARCHIVE, ~150K ROWS, NEVER THE OWNER'S OWN STORE — `PriceArchive()` with
    # no `source` is fully in-memory (`store/rows.py:Rows`, `source=None`), so this touches
    # no file anywhere. 500 SKUs x 300 rows each is the review's own measured scale (300
    # SKUs, ~159k rows on the real store).
    SKU_COUNT = 500
    ROWS_PER_SKU = 300
    ranges = ("month", "quarter", "semiannual", "annual")
    synthetic_skus = [f"synthetic-{i}" for i in range(SKU_COUNT)]
    synthetic_payload: Dict[str, Bucket] = {}
    for sku in synthetic_skus:
        for j in range(ROWS_PER_SKU):
            range_ = ranges[j % len(ranges)]
            start = date.fromordinal(date(2020, 1, 1).toordinal() + j).isoformat()
            market = f"{(j % 500) / 10 + 0.1:.2f}"
            synthetic_payload[_key(sku, range_, start)] = Bucket(
                sku=sku, product_id=1, range=range_, width_days=RANGE_WIDTH_DAYS[range_],
                start=start, market=market, quantity=1, transactions=1,
                low=market, high=market, at=1,
            )
    row_total = SKU_COUNT * ROWS_PER_SKU
    ok(len(synthetic_payload) == row_total,
       f"the synthetic fixture is {row_total} distinct (sku, range, start) keys, "
       f"{SKU_COUNT} skus x {ROWS_PER_SKU} rows each")

    # 31 skus: every 17th plus the last (synthetic-499). Each arm is a full in-memory scan, so 300 cost ~35s.
    sample = synthetic_skus[::17] + synthetic_skus[-1:]

    # THE OLD SCAN, timed on its own instance so building the new index never gets counted
    # against it.
    old_archive = PriceArchive()
    old_archive.upsert(synthetic_payload)
    old_started = time.time()
    old_answers = {sku: _old_for_sku(old_archive, sku) for sku in sample}
    old_elapsed = time.time() - old_started

    new_archive = PriceArchive()
    new_archive.upsert(synthetic_payload)
    new_answers = {sku: new_archive.for_sku(sku) for sku in sample}
    print(
        f"    for_sku over {len(sample)} skus, {len(synthetic_payload)} in-memory rows: "
        f"the old scan took {old_elapsed*1000:.0f}ms (the speed claim is the store-backed arm below)"
    )
    ok(old_answers == new_answers,
       "IDENTICAL OUTPUT: for_sku answers exactly what the full-table scan it replaces did, "
       "same buckets, same order, for every sampled sku")

    # upsert stays visible to for_sku — a re-read of an existing key
    # replaces that bucket in the index too, not only in `entries`, and a brand-new key for a
    # sku the index has never seen is found on the very next `for_sku`, no rebuild needed.
    live_key = _key(sample[0], "month", date(2020, 1, 1).isoformat())
    refreshed = new_archive.entries[live_key]._replace(market="999.99", at=2)
    new_archive.upsert({live_key: refreshed})
    after_refresh = [b for b in new_archive.for_sku(sample[0]) if b.range == "month" and b.start == date(2020, 1, 1).isoformat()]
    ok(len(after_refresh) == 1 and after_refresh[0].market == "999.99",
       "a re-read of an already-indexed key is visible on the very next for_sku, with no "
       "duplicate row and no rebuild", after_refresh)

    brand_new_sku = "synthetic-brand-new"
    ok(new_archive.for_sku(brand_new_sku) == [],
       "a sku the index has never seen answers empty, never a KeyError")
    new_archive.upsert({
        _key(brand_new_sku, "month", "2020-01-01"): Bucket(
            sku=brand_new_sku, product_id=1, range="month", width_days=1, start="2020-01-01",
            market="3.00", quantity=1, transactions=1, low="3.00", high="3.00", at=1,
        ),
    })
    ok(len(new_archive.for_sku(brand_new_sku)) == 1,
       "and a sku ADDED after the index was built is found on the next for_sku, without a "
       "full rescan")

    # ------------------------------ for_sku on a STORE-BACKED archive: one SKU's rows, no more
    print("\n-- store/pricearchive.py: for_sku on a store reads only that SKU's rows --")
    from server import pipeline_routes  # noqa: E402  (lazy: only this arm needs the routes)

    with isolated_home():
        seeded = {k: v for k, v in synthetic_payload.items()
                  if v.sku in set(synthetic_skus[:40])}
        with Store().write() as snapshot:
            snapshot.archive.upsert(seeded)
        wanted = synthetic_skus[7]
        wanted_rows = [b for b in seeded.values() if b.sku == wanted]
        reference = sorted(wanted_rows, key=lambda b: (b.range, b.start))

        fresh = Store().read().archive
        got = fresh.for_sku(wanted)
        ok(got == reference, "for_sku on a store-backed archive answers the scan's own list")
        ok(fresh.entries.loaded_count == len(wanted_rows),
           f"and loads only that SKU's {len(wanted_rows)} rows, none of the other "
           f"{len(seeded) - len(wanted_rows)}", fresh.entries.loaded_count)
        ok(fresh.for_sku("no-such-sku") == [], "a SKU the store never saw answers empty")

        # do_product_history's read: productview.archive_payload, against a payload built from
        # the scan by hand.
        by_range: Dict[str, List[Bucket]] = {}
        for b in reference:
            by_range.setdefault(b.range, []).append(b)
        expected_ranges = [
            productview._archive_range_series(r, by_range[r][0].width_days, by_range[r])
            for r in sorted(by_range)
        ]
        cold = Store().read().archive
        ok(productview.archive_payload(cold, wanted) == expected_ranges,
           "productview.archive_payload is unchanged over the store")
        ok(cold.entries.loaded_count == len(wanted_rows),
           "and reads only that SKU's rows", cold.entries.loaded_count)
        ok(productview.archive_payload(Store().read().archive, "no-such-sku") is None,
           "an unseen SKU still answers None, the live-read signal")

        # do_pipeline_price_now's read: newest priced bucket per SKU, in any range.
        priced = pipeline_routes.do_pipeline_price_now([wanted, "no-such-sku"])["prices"]
        newest = max((b for b in wanted_rows if b.market), key=lambda b: newest_key(b.start, b.width_days))
        ok(priced == {wanted: {"market": newest.market,
                               "at": pipeline_routes._bucket_at(newest.start) + (newest.width_days - 1) * 86400,
                               "source": "archive"}},
           "do_pipeline_price_now answers the newest priced bucket of any range, and omits an unseen SKU",
           priced)

    print("\n-- price-now answers the newer of the reading and the archive --")
    with isolated_home():
        from store.readings import Reading

        day = "2026-12-18"  # the archive's bucket
        with Store().write() as snapshot:
            snapshot.archive.upsert({
                _key(sku, "month", day): Bucket(
                    sku=sku, product_id=1, range="month", width_days=1, start=day,
                    market="129.63", quantity=1, transactions=1, low="129.63", high="129.63", at=1,
                )
                for sku in ("later-reading", "older-reading", "same-day-reading")
            })
            snapshot.archive.upsert({
                _key("quarter-only", "quarter", day): Bucket(
                    sku="quarter-only", product_id=1, range="quarter", width_days=3, start=day,
                    market="129.63", quantity=1, transactions=1, low="129.63", high="129.63", at=1,
                )
            })
            for sku, when in (
                ("later-reading", "2026-12-22"), ("older-reading", "2026-12-01"), ("quarter-only", "2026-12-01"),
                ("same-day-reading", day),  # an hour after the bucket's midnight stamp
            ):
                snapshot.readings.entries[sku] = Reading(
                    market="149.71", at=pipeline_routes._bucket_at(when) + 3600, source="t", kind="run",
                )
        skus = ["later-reading", "older-reading", "quarter-only"]
        priced = pipeline_routes.do_pipeline_price_now(skus)["prices"]
        later = priced.get("later-reading") or {}
        ok(later.get("market") == "149.71"
           and later.get("at") == pipeline_routes._bucket_at("2026-12-22") + 3600,
           "a reading taken after the archive's newest day is the answer, with its own time", later)
        older = priced.get("older-reading") or {}
        ok(older.get("market") == "129.63" and older.get("at") == pipeline_routes._bucket_at(day),
           "an archive day newer than the reading stays the answer", older)
        ok(older.get("source") == "archive" and older.get("reading") == "149.71",
           "an archive answer still carries the saved reading's own figure", older)
        quarter = priced.get("quarter-only") or {}
        covered = pipeline_routes._bucket_at("2026-12-20")  # the last day of the 3-day bucket that starts on `day`
        ok(quarter.get("market") == "129.63" and quarter.get("at") == covered,
           "a SKU with only a quarter bucket answers the archive, dated the last day the bucket covers", quarter)
        same = pipeline_routes.do_pipeline_price_now(["same-day-reading"])["prices"].get("same-day-reading") or {}
        ok(same.get("market") == "129.63" and same.get("source") == "archive",
           "on the archive's own UTC day, a reading does not replace the archive's figure", same)
        said = {sku: pipeline_routes.do_price_facts(sku).get("market_now") for sku in skus}
        ok(said == {"later-reading": "149.71", "older-reading": "129.63", "quarter-only": "129.63"},
           "price-facts market_now is the figure price-now answers", said)
        # The sheet dates its Market from these two, for a card with a saved reading and for one with
        # none ("archive-only").
        with Store().write() as snapshot:
            snapshot.archive.upsert({
                _key("archive-only", "month", day): Bucket(
                    sku="archive-only", product_id=1, range="month", width_days=1, start=day,
                    market="129.63", quantity=1, transactions=1, low="129.63", high="129.63", at=1,
                )
            })
        dated = {}
        for sku in ("later-reading", "quarter-only", "archive-only"):
            facts = pipeline_routes.do_price_facts(sku)
            dated[sku] = (facts.get("market_now"), facts.get("market_now_at"), facts.get("market_now_source"))
        archived = ("129.63", pipeline_routes._bucket_at(day), "archive")
        ok(dated == {
               "later-reading": ("149.71", pipeline_routes._bucket_at("2026-12-22") + 3600, "live"),
               "quarter-only": ("129.63", covered, "archive"),
               "archive-only": archived,
           },
           "price-facts dates its market_now, with a reading and with none", dated)

    print("\n-- price-now dates a wide bucket by the days it covers --")
    with isolated_home():
        from store.readings import Reading

        with Store().write() as snapshot:
            for sku, width, start in (("inside-quarter", 3, "2026-12-18"), ("running-week", 7, "2026-12-21")):
                snapshot.archive.upsert({_key(sku, "quarter", start): Bucket(
                    sku=sku, product_id=1, range="quarter", width_days=width, start=start,
                    market="129.63", quantity=1, transactions=1, low="129.63", high="129.63", at=1,
                )})
            snapshot.readings.entries["inside-quarter"] = Reading(
                market="149.71", at=pipeline_routes._bucket_at("2026-12-19") + 3600, source="t", kind="run",
            )
        with mock.patch.object(clock, "now", return_value=datetime(2026, 12, 22, 18, tzinfo=timezone.utc)):
            priced = pipeline_routes.do_pipeline_price_now(["inside-quarter", "running-week"])["prices"]
        inside = priced.get("inside-quarter") or {}
        ok(inside.get("market") == "149.71" and inside.get("source") == "live",
           "a reading taken after the bucket's first day, inside the bucket, still wins", inside)
        running = priced.get("running-week") or {}
        ok(running.get("at") == pipeline_routes._bucket_at("2026-12-22"),
           "a bucket that is still running is dated today, never a day to come", running)

    print("\n-- price-now over a store that cannot be read refuses, never answers no price --")
    with isolated_home(), mock.patch.object(Store, "read", side_effect=files.StoreError("the store could not be read")):
        # Any raise refuses the request: the server answers it with an error, and the page keeps nothing.
        answer, refused = None, False
        try:
            answer = pipeline_routes.do_pipeline_price_now(["any-sku"])
        except (files.StoreError, pipeline_routes.PipelineRefusal):
            refused = True
        ok(refused, "a store that cannot be read refuses the request", f"answered {answer!r}")

    # ---------------------------------------------- pipeline: parse_ledger_name (sealed subjects)
    print("\n-- pipeline/pricearchive.py: parse_ledger_name, pure, no store, no network --")

    def _groups(*names: str) -> Dict[str, dict]:
        return {
            join_module.normalize_set(n): {"name": n, "groupId": i}
            for i, n in enumerate(names)
        }

    POKEMON_GROUPS = _groups("SV09: Journey Together", "SV08: Surging Sparks", "Celebrations")
    ONE_PIECE_GROUPS = _groups("The Azure Sea's Seven")
    RIFTBOUND_GROUPS = _groups("Origins")

    fixture_table = [
        # (label, name, groups, expected (line, set, product_name, number, condition) or None)
        (
            "Pokemon single",
            "Pokemon - SV09: Journey Together: Wailord - 162/159 - #162/159 - "
            "Near Mint Holofoil",
            POKEMON_GROUPS,
            ("Pokemon", "SV09: Journey Together", "Wailord - 162/159", "162/159",
             "Near Mint Holofoil"),
        ),
        (
            "Pokemon sealed (no number)",
            "Pokemon - SV08: Surging Sparks: Surging Sparks Booster Box - Unopened",
            POKEMON_GROUPS,
            ("Pokemon", "SV08: Surging Sparks", "Surging Sparks Booster Box", "", "Unopened"),
        ),
        (
            "One Piece single",
            "One Piece Card Game - The Azure Sea's Seven: Gecko Moria - OP14-104 - "
            "#OP14-104 - Near Mint Foil",
            ONE_PIECE_GROUPS,
            ("One Piece Card Game", "The Azure Sea's Seven", "Gecko Moria - OP14-104",
             "OP14-104", "Near Mint Foil"),
        ),
        (
            "Riftbound single",
            "Riftbound League of Legends Trading Card Game - Origins: Nocturne, "
            "Horrifying - #194/298 - Near Mint Foil",
            RIFTBOUND_GROUPS,
            ("Riftbound League of Legends Trading Card Game", "Origins",
             "Nocturne, Horrifying", "194/298", "Near Mint Foil"),
        ),
        (
            "sealed name with a bracket",
            "Pokemon - Celebrations: Celebrations Mini Tin [Hoenn] - Unopened",
            POKEMON_GROUPS,
            ("Pokemon", "Celebrations", "Celebrations Mini Tin [Hoenn]", "", "Unopened"),
        ),
        (
            "REFUSED: unknown, uncatalogued product line",
            "Magic: The Gathering - Foundations: Some Card - Near Mint",
            POKEMON_GROUPS,
            None,
        ),
        (
            "REFUSED: product line known, group not in the mirror's list",
            "Pokemon - NotARealSet: Some Card - Near Mint",
            POKEMON_GROUPS,
            None,
        ),
        (
            "REFUSED: no ' - ' separator at all",
            "Pokemon SV09 Wailord Near Mint",
            POKEMON_GROUPS,
            None,
        ),
    ]

    for label, name, groups, expected in fixture_table:
        try:
            row = archive_walk.parse_ledger_name(name, groups)
        except archive_walk.UnresolvedLedgerName as exc:
            ok(expected is None, f"{label}: refused ({exc})", (name, exc))
            continue
        ok(expected is not None, f"{label}: resolved when it should have been refused", row)
        if expected is not None:
            line, set_name, product_name, number, condition = expected
            got = (
                row[tcgcsv_module.PRODUCT_LINE_COLUMN], row[tcgcsv_module.SET_COLUMN],
                row[tcgcsv_module.NAME_COLUMN], row[tcgcsv_module.NUMBER_COLUMN],
                row[tcgcsv_module.CONDITION_COLUMN],
            )
            ok(got == expected, f"{label}: parses to the right five cells", (got, expected))

    # THE GUARD, PROVEN TO FAIL ON THE DEFECT IT GUARDS. A naive first-`": "`-split reads
    # "SV09" alone for the group name, which is not in the mirror's own group list — the
    # longest-prefix match is what makes the colon-bearing group name resolve at all.
    naive_candidate = "SV09"
    naive_key = join_module.normalize_set(naive_candidate)
    ok(naive_key not in POKEMON_GROUPS,
       "mutation check: the naive first-colon split's candidate is NOT a real group — "
       "confirms the longest-prefix match, not the naive split, is what resolves "
       "'SV09: Journey Together'", naive_key)
    correct = archive_walk._longest_group_prefix(
        "SV09: Journey Together: Wailord - 162/159 - #162/159 - Near Mint Holofoil",
        POKEMON_GROUPS,
    )
    ok(correct is not None and correct[0] == "SV09: Journey Together",
       "the real (longest-prefix) match resolves the colon-bearing group name", correct)

    # ---------------------------------------------------------------- pipeline: rows_from_store
    print("\n-- pipeline/pricearchive.py: rows_from_store reads only the store --")
    with isolated_home() as home:
        with Store().write() as snapshot:
            snapshot.inventory.cards["1:1"] = Card(
                box=1, index=1, sku="444", name="Pikachu", number="25/102",
                set_name="Base Set", game="pokemon", condition="Near Mint",
            )
            snapshot.inventory.cards["1:2"] = Card(
                box=1, index=2, sku="555", name="Bulbasaur", number="44/102",
                set_name="Base Set", game="pokemon", condition="Near Mint", state="sold",
            )
            snapshot.inventory.cards["1:3"] = Card(box=1, index=3, sku=None)

        rows = archive_walk.rows_from_store(Store().read())
        ok(set(rows) == {"444", "555"},
           "every distinct, non-empty sku is a subject — sold or on hand alike", rows)
        ok(rows["444"]["Product Line"] == "Pokemon" and rows["444"]["Product Name"] == "Pikachu",
           "the export-shaped row carries the card's own name and resolved product line",
           rows["444"])

        # ------------------- rows_from_store composes the number, D234
        #
        # THE REAL SHAPE (`Bulbasaur` `001` in `ME01: Mega Evolution`, measured 2026-09-20):
        # `cards.number` is stored bare (542 of 542 Pokemon cards with a SKU carry no `/`),
        # and `store/master.py`'s own write path already composes and stores `number_key`
        # (`join_key(number, printed_total)`) for the search index — this asserts
        # `rows_from_store` actually READS that column rather than leaving `Number` bare.
        with Store().write() as snapshot:
            snapshot.inventory.cards["1:4"] = Card(
                box=1, index=4, sku="9001", name="Bulbasaur", number="001",
                printed_total="132", set_name="ME01: Mega Evolution", game="pokemon",
                condition="Near Mint",
            )
            # A Riftbound card: `printed_total` is never set for this game (no denominator
            # to compose), so `number_key` is empty and the bare, already-verbatim `number`
            # must pass through UNCHANGED.
            snapshot.inventory.cards["1:5"] = Card(
                box=1, index=5, sku="9002", name="Vilemaw", number="060/219",
                set_name="Unleashed", game="riftbound", condition="Near Mint",
            )
        composed_rows = archive_walk.rows_from_store(Store().read())
        ok(composed_rows["9001"][tcgcsv_module.NUMBER_COLUMN] == "001/132",
           "a bare Pokemon number is composed with its own stored `printed_total` before "
           "it ever reaches the mirror's number index — `001` alone can never match a "
           "mirror keyed on `001/132`, by arithmetic (number_index_key strips padding, "
           "it does not invent a denominator)",
           composed_rows["9001"])
        ok(composed_rows["9002"][tcgcsv_module.NUMBER_COLUMN] == "060/219",
           "a Riftbound card (no printed_total, no denominator to compose) passes through "
           "with its stored number unchanged",
           composed_rows["9002"])

        # MUTATION GUARD: select only the OLD column set, dropping `number_key`, and confirm
        # the composed row goes back to bare — proves the fix above, not the fixture, is
        # what composes it.
        old_columns = ("sku", "name", "number", "set_name", "condition", "game")
        mutated_row = None
        for _, values in Store().read().inventory.cards.select(old_columns, sku="9001"):
            name, number, set_name, condition, game = values[1:]
            mutated_row = archive_walk._export_row("9001", name, number, set_name, condition, game)
        ok(mutated_row is not None and mutated_row[tcgcsv_module.NUMBER_COLUMN] == "001",
           "MUTATION: with no number_key handed in, the row goes back to the bare number — "
           "the composition lives in the column read, not in `_export_row`'s own defaults",
           mutated_row)

        # ------------------------------------------ ledger widening: sealed subjects
        print("\n-- pipeline/pricearchive.py: rows_from_store widened to the order ledger "
              "(sealed product) --")

        class GroupMarket:
            """A `_MarketLike` stand-in for `category_id`/`groups` alone — the two hops
            `ledger_subject_rows` calls, no network, no `readings_for_rows`."""

            def __init__(self, category_id: int, groups: Dict[str, dict]):
                self._category_id = category_id
                self._groups = groups
                self.category_id_calls = 0

            def category_id(self, product_line: str) -> int:
                self.category_id_calls += 1
                if product_line != "Pokemon":
                    raise ValueError(f"no category for {product_line!r}")
                return self._category_id

            def groups(self, category_id: int) -> Dict[str, dict]:
                return self._groups

            def readings_for_rows(self, rows, ranges=(), *, product_ids=None):  # unused by this arm
                return {}, {}

        with Store().write() as snapshot:
            # "777" is sealed: no `cards` row, only an order line. "444" is asked for by
            # BOTH a card and an order line with a DIFFERENT name — cards must win.
            snapshot.ledger.orders["ebay:sealed"] = OrderRecord(
                source="ebay", number="sealed", status="Open",
                lines=[
                    OrderLine(
                        sku="777", quantity=1, unit_price="40.00",
                        name="Pokemon - SV08: Surging Sparks: Surging Sparks Booster Box - "
                             "Unopened",
                    ),
                    OrderLine(
                        sku="444", quantity=1, unit_price="9.99",
                        name="Pokemon - SV08: Surging Sparks: A Ledger Name Cards Overrules "
                             "- Near Mint",
                    ),
                    # a sku the grammar cannot parse — reported, never dropped.
                    OrderLine(sku="888", quantity=1, unit_price="5.00", name="junk"),
                ],
            )
        group_market = GroupMarket(3, POKEMON_GROUPS)
        widened_refusals: Dict[str, str] = {}
        widened = archive_walk.rows_from_store(
            Store().read(), market=group_market, refusals=widened_refusals
        )
        ok("777" in widened and widened["777"][tcgcsv_module.NAME_COLUMN] ==
           "Surging Sparks Booster Box",
           "a sealed sku with no `cards` row is resolved from the ledger's own name",
           widened.get("777"))
        ok(widened["444"][tcgcsv_module.NAME_COLUMN] == "Pikachu",
           "a sku `cards` already answers for keeps the CARDS row, even though the ledger "
           "named it too, under a different name", widened["444"])
        ok("888" in widened_refusals,
           "a ledger sku the grammar cannot parse is reported by sku, never silently "
           "dropped", widened_refusals)
        ok(group_market.category_id_calls == 1,
           "Market.category_id/.groups is called once per distinct PRODUCT LINE seen, "
           "never once per sku", group_market.category_id_calls)
        no_market_rows = archive_walk.rows_from_store(Store().read())
        ok("777" not in no_market_rows,
           "with no market given, the subject set is exactly D219's original — cards only",
           no_market_rows)
        # This arm's own order is removed again — later sections in this same run (the
        # revenue/ranking arm below) share this one throwaway store and assert exact
        # totals for "444" that this order would otherwise silently change.
        with Store().write() as snapshot:
            del snapshot.ledger.orders["ebay:sealed"]

        # ---------------- ledger resolution gates on the MIRROR, never on games.py (D231)
        print("\n-- pipeline/pricearchive.py: the ledger parse gates on the MIRROR's own "
              "category list, never pipeline/games.py (D231 amended) --")

        class MirrorOnlyMarket:
            """`category_id`/`groups` answer for whatever THE MIRROR carries, with no
            regard for `pipeline/games.py`'s own registry — `YuGiOh` is real here and
            genuinely absent from `games.py`, checked below rather than assumed."""

            def __init__(self, categories, groups_by_category):
                self._categories = categories
                self._groups = groups_by_category

            def category_id(self, product_line: str) -> int:
                if product_line not in self._categories:
                    raise ValueError(f"no tcgcsv category named {product_line!r}")
                return self._categories[product_line]

            def groups(self, category_id: int) -> Dict[str, dict]:
                return self._groups.get(category_id, {})

            def readings_for_rows(self, rows, ranges=(), *, product_ids=None):  # unused by this arm
                return {}, {}

        class _FakeLedger:
            def __init__(self, orders):
                self.orders = orders

        ok(not any(
            entry.get("product_line") == "YuGiOh" for entry in games_module.GAMES
        ), "sanity: YuGiOh is genuinely absent from pipeline/games.py's own registry — "
           "this arm proves nothing if it is not", games_module.GAMES)

        yugioh_groups = _groups("Legend of Blue Eyes White Dragon")
        mirror_market = MirrorOnlyMarket(
            categories={"YuGiOh": 2}, groups_by_category={2: yugioh_groups},
        )
        gate_ledger = _FakeLedger({
            "ebay:gate": OrderRecord(
                source="ebay", number="gate", status="Open",
                lines=[
                    # A real tcgcsv category `games.py` does not track at all.
                    OrderLine(
                        sku="YU1", quantity=1, unit_price="10.00",
                        name="YuGiOh - Legend of Blue Eyes White Dragon: Blue-Eyes White "
                             "Dragon - Near Mint",
                    ),
                    # A product line the MIRROR itself has no category for either.
                    OrderLine(
                        sku="NO1", quantity=1, unit_price="5.00",
                        name="Digimon - Some Set: Some Card - Near Mint",
                    ),
                ],
            ),
        })
        gate_rows, gate_refusals = archive_walk._ledger_export_rows(
            gate_ledger, ["YU1", "NO1"], mirror_market
        )
        ok("YU1" in gate_rows,
           "a product line absent from games.py but present in the mirror RESOLVES — "
           "this is the D231 amendment: the mirror is the authority, not games.py",
           gate_rows)
        ok("NO1" in gate_refusals and "tcgcsv category list" in gate_refusals["NO1"],
           "a product line the mirror itself does not carry still refuses, with the "
           "mirror's own reason", gate_refusals)

        # MUTATION CHECK: put the old games.py gate back inline and confirm the YuGiOh
        # arm goes red — proves the fix, not the fixture, is what resolves it.
        def _old_gated_parse(name, groups):
            line = name.split(" - ", 1)[0].strip()
            catalogued_lines = frozenset(
                str(entry["product_line"]) for entry in games_module.GAMES
                if entry.get("product_line")
                and games_module.is_catalogued(str(entry["key"]))
            )
            if line not in catalogued_lines:
                raise archive_walk.UnresolvedLedgerName(
                    f"{line!r} is not a known, catalogued product line"
                )
            return archive_walk.parse_ledger_name(name, groups)

        try:
            _old_gated_parse(
                "YuGiOh - Legend of Blue Eyes White Dragon: Blue-Eyes White Dragon - "
                "Near Mint",
                yugioh_groups,
            )
            mutation_raised = False
        except archive_walk.UnresolvedLedgerName:
            mutation_raised = True
        ok(mutation_raised,
           "MUTATION: reinstating the old games.py gate makes the same YuGiOh line "
           "refuse again — confirms the fix above, and not the fixture, is what "
           "resolves it")

        # -------------------------------------------------------- pipeline: sweep (no network)
        print("\n-- pipeline/pricearchive.py: sweep, against a FakeMarket, both directions --")
        script = {
            "444": {
                "semiannual": _series("444", "semiannual", same_day, "3.00"),
                "annual": _series("444", "annual", same_day, "3.20"),
            },
        }
        market = FakeMarket(script)
        buckets, sources, refusals, _resolved = archive_walk.sweep(
            rows, market, ranges=("semiannual", "annual"), now=1_000,
        )
        ok(len(buckets) == 2,
           "one sku swept over two overlapping ranges -> two archived buckets", buckets)
        ok("555" in refusals,
           "a sku the market could not answer for is reported as a refusal, never dropped",
           refusals)
        ok(all(b.at == 1_000 for b in buckets.values()),
           "every bucket this pass wrote carries this pass's own clock")
        answered = {s.range: s.answered for s in sources}
        ok(answered.get("semiannual") == 1 and answered.get("annual") == 1,
           "the accounting counts one answered sku per range", answered)
        refused_count = {s.refused for s in sources}
        ok(refused_count == {1},
           "the accounting's refused count matches the refusal this pass actually saw",
           sources)

        # -------------------------------------------------------- end to end through Store
        print("\n-- end to end: sweep, then Store().write(), then a second sweep --")
        with Store().write() as snapshot:
            snapshot.archive.upsert(buckets)
            snapshot.archive.record_pass(sources)
        stored = dict(Store().read().archive.entries)
        ok(len(stored) == 2, "both buckets landed in the store, keyed by (sku, range, start)")

        # A second sweep over a store where "555" no longer resolves (its only source vanished
        # from the script) must not touch "444"'s already-archived buckets.
        market_narrower = FakeMarket({})
        buckets2, sources2, refusals2, _resolved2 = archive_walk.sweep(
            {"555": rows["555"]}, market_narrower, ranges=("month",), now=2_000,
        )
        ok(not buckets2, "a pass that resolves nothing writes nothing")
        with Store().write() as snapshot:
            snapshot.archive.upsert(buckets2)
            snapshot.archive.record_pass(sources2)
        after = dict(Store().read().archive.entries)
        ok(after == stored,
           "a later pass over a different, narrower selection never deletes what an earlier "
           "pass archived", after)

        # ---------------------------------- card row refuses -> retry the ledger's own row
        print("\n-- pipeline/pricearchive.py: sweep() retries the ledger row when the card "
              "row refuses (D231) --")

        class ResolvingMarket:
            """Resolves EXACTLY the way `pipeline/pricehistory.py:Market.readings_for_rows`
            does — real `ProductIndex.find` over real `join.number_index_key`/
            `name_index_key` — so a bare-number miss and a name-only ambiguity behave
            exactly as the real Market's would, no network, no `category_id`/`groups`
            (this arm feeds `Set Name` straight to the index, sidestepping that hop, which
            `ledger_subject_rows`'s own tests already cover)."""

            def __init__(self, products_by_set: Dict[str, list], lost=()):
                self._lost = set(lost)  # SKUs that resolve, and lose one range
                self._index_by_set = {
                    set_name: pricehistory.ProductIndex.build(products)
                    for set_name, products in products_by_set.items()
                }

            def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
                readings = {}
                refusals = {}
                known = product_ids or {}
                for row in rows:
                    sku = row.get(tcgcsv_module.SKU_COLUMN, "")
                    verified = known.get(sku)
                    if verified:
                        readings[sku] = HistoryReading(
                            sku=sku, product_id=int(verified), series={}
                        )
                        continue
                    set_name = row.get(tcgcsv_module.SET_COLUMN, "")
                    index = self._index_by_set.get(set_name)
                    if index is None:
                        refusals[sku] = f"no tcgcsv group named {set_name!r}"
                        continue
                    product_id = index.find(
                        row.get(tcgcsv_module.NUMBER_COLUMN, ""),
                        row.get(tcgcsv_module.NAME_COLUMN, ""),
                    )
                    if product_id is None:
                        refusals[sku] = (
                            f"no single tcgcsv product matches "
                            f"{row.get(tcgcsv_module.NAME_COLUMN, '')!r} "
                            f"{row.get(tcgcsv_module.NUMBER_COLUMN, '')!r} in {set_name!r}"
                        )
                        continue
                    readings[sku] = HistoryReading(sku=sku, product_id=product_id, series={})
                    if sku in self._lost:
                        refusals[sku] = pricehistory.UNREACHABLE_MESSAGE
                return readings, refusals

        def _row(sku, name, number, set_name):
            return {
                tcgcsv_module.PRODUCT_LINE_COLUMN: "Pokemon",
                tcgcsv_module.SET_COLUMN: set_name,
                tcgcsv_module.NUMBER_COLUMN: number,
                tcgcsv_module.NAME_COLUMN: name,
                tcgcsv_module.SKU_COLUMN: sku,
                tcgcsv_module.CONDITION_COLUMN: "Near Mint",
            }

        # Real shape 1: a stored number with no denominator (`Bulbasaur` `001` in `ME01:
        # Mega Evolution`). The mirror carries `001/132` AND a `133/132` secret rare whose
        # NAME also folds to `BULBASAUR` (the number is embedded in the product's own
        # name, D35's `name_index_key`) — the bare `001` misses the number index outright
        # (`number_index_key("001")` is `"1"`, never `"1/132"`) and the name rung then
        # finds two, so the card row genuinely refuses on ambiguity. The mirror also
        # carries the SKU's own order line with the clean number, which resolves alone.
        me01_products = [
            {"productId": 501, "name": "Bulbasaur - 001/132",
             "extendedData": [{"name": "Number", "value": "001/132"}]},
            {"productId": 502, "name": "Bulbasaur - 133/132",
             "extendedData": [{"name": "Number", "value": "133/132"}]},
        ]
        # Real shape 2: a BLANK stored number whose name does not fold to the mirror's own
        # name (`Twisted Fate` in `Origins`, stored with no number at all — an identification
        # that read the name but missed the number). The mirror's own product name carries the
        # printing (`Twisted Fate, Gambler`), which `join.name_index_key` does not fold to
        # `TWISTED FATE` (that fold only strips a trailing `- <number>/<total>`, never a
        # comma-joined suffix), so neither the number rung (nothing to key on) nor the name
        # rung matches the card row's own cells — a genuinely unrepairable-by-shape miss,
        # unlike a glued set code, which `ProductIndex.find`'s own repair step now resolves
        # without any fallback at all (see the direct-resolution arm below).
        origins_products = [
            {"productId": 601, "name": "Twisted Fate, Gambler",
             "extendedData": [{"name": "Number", "value": "200/298"}]},
        ]
        resolving_market = ResolvingMarket({
            "ME01: Mega Evolution": me01_products,
            "Origins": origins_products,
        })

        card_rows = {
            "SKU-A": _row("SKU-A", "Bulbasaur", "001", "ME01: Mega Evolution"),
            "SKU-B": _row(
                "SKU-B", "Twisted Fate", "", "Origins",
            ),
        }
        fallback_rows_fixture = {
            "SKU-A": _row("SKU-A", "Bulbasaur", "001/132", "ME01: Mega Evolution"),
            "SKU-B": _row(
                "SKU-B", "Twisted Fate, Gambler", "200/298", "Origins",
            ),
        }

        # Baseline: with NO fallback offered, both real shapes refuse — proves the fixture
        # itself reproduces the two measured refusals before any fallback logic runs.
        _b, _s, no_fallback_refusals, no_fallback_resolved = archive_walk.sweep(
            card_rows, resolving_market, ranges=("month",), now=1,
        )
        ok(set(no_fallback_refusals) == {"SKU-A", "SKU-B"},
           "with no fallback row offered, the bare-number and the blank-number/name-mismatch "
           "card rows both refuse, exactly as measured on the real store",
           no_fallback_refusals)
        ok(not no_fallback_resolved, "and nothing is reported as fallback-resolved")

        # A DIRECT-RESOLUTION ARM, NOT A FALLBACK ONE (D234): a
        # glued-on set code (`OGN • 200/298`) is repaired by `ProductIndex.find` itself,
        # from the card row alone, with no ledger fallback offered at all — the mechanism
        # this task adds, proven distinct from D231's own fallback.
        glued_row = {
            "SKU-B": _row("SKU-B", "Twisted Fate", "OGN • 200/298", "Origins"),
        }
        _bg, _sg, glued_refusals, _glued_resolved = archive_walk.sweep(
            glued_row, resolving_market, ranges=("month",), now=1,
        )
        ok(not glued_refusals,
           "a glued-on set code resolves straight off the card row, no fallback needed — "
           "`strip_set_code` is reached on a number-index miss before the name rung",
           glued_refusals)

        # The fallback fires: both retry rows are the mirror's own clean cells.
        _b2, _s2, with_fallback_refusals, with_fallback_resolved = archive_walk.sweep(
            card_rows, resolving_market, ranges=("month",), now=1,
            fallback_rows=fallback_rows_fixture,
        )
        ok(not with_fallback_refusals,
           "with the ledger's own row offered as a fallback, both real shapes resolve — "
           "the bare `001` against a mirror holding `001/132`/`133/132`, and the "
           "blank-number/name-mismatch row", with_fallback_refusals)
        ok(set(with_fallback_resolved) == {"SKU-A", "SKU-B"},
           "sweep() reports which SKUs answered via the fallback, so a reader can see "
           "when it fired", with_fallback_resolved)

        # A retry that reads in part keeps its own refusal beside the reading.
        part_market = ResolvingMarket({"ME01: Mega Evolution": me01_products}, lost=["SKU-A"])
        _bp, _sp, part_refused, part_resolved = archive_walk.sweep(
            {"SKU-A": card_rows["SKU-A"]}, part_market, ranges=("month",), now=1,
            fallback_rows=fallback_rows_fixture,
        )
        ok(part_refused.get("SKU-A") == pricehistory.UNREACHABLE_MESSAGE
           and part_resolved == ["SKU-A"],
           "a fallback retry that loses a range is read AND still refused, for the lost call",
           (part_refused, part_resolved))

        # A SKU with a fallback row that ALSO cannot resolve is still a refusal.
        unresolvable_fallback = {
            "SKU-A": _row("SKU-A", "Nobody Here", "999/999", "ME01: Mega Evolution"),
        }
        _b3, _s3, still_refused, still_resolved = archive_walk.sweep(
            {"SKU-A": card_rows["SKU-A"]}, resolving_market, ranges=("month",), now=1,
            fallback_rows=unresolvable_fallback,
        )
        ok("SKU-A" in still_refused and "SKU-A" not in still_resolved,
           "a SKU whose fallback row ALSO fails to resolve is still named as a refusal, "
           "never silently dropped", still_refused)

        # MUTATION CHECK: remove the fallback (call `sweep()` with none) and confirm the
        # two arms this fallback exists for go back to refusing — the guard is trusted
        # only once it is seen to fail on the defect it guards.
        _b4, _s4, mutated_refusals, mutated_resolved = archive_walk.sweep(
            card_rows, resolving_market, ranges=("month",), now=1, fallback_rows=None,
        )
        ok(set(mutated_refusals) == {"SKU-A", "SKU-B"} and not mutated_resolved,
           "MUTATION: with the fallback removed, both real shapes go back to refusing — "
           "proves the fix above, rather than the fixture, is what resolves them",
           mutated_refusals)

        # ---------------------- resolve by the SKU, never by the card's own read fields
        # (D254, owner's ruling 2026-09-23, replacing a session's
        # earlier attempt to weigh a card's read name against the number it found). The
        # reviewer's re-measurement found 15 of 20 new refusals from that attempt had a
        # CORRECT old answer, and 1 of 29 flips was WRONG — a Riftbound "Champion, Title"
        # card's READ name is the unreliable field, so the fix is to never ask the card at
        # all: resolve by the SKU, either the archive's own already-verified productId or
        # the SKU's own row in the store's cached Filtered Export.
        print("\n-- pipeline/pricearchive.py: resolve_by_sku (D254) --")

        card_row_misread = _row("SKU-M", "Totally Wrong Name", "misread-number", "Origins")
        export_row_correct = _row("SKU-M", "Twisted Fate, Gambler", "200/298", "Origins")

        # (a) an archive-verified productId wins outright — the row is never even looked at.
        resolved_rows_a, verified_a, tiers_a = archive_walk.resolve_by_sku(
            {"SKU-M": card_row_misread},
            archive=_FakeArchiveForSku({"SKU-M": 601}),
        )
        ok(verified_a.get("SKU-M") == 601 and tiers_a["SKU-M"] == archive_walk.TIER_ARCHIVE,
           "tier (a): an archive-verified productId answers before anything else is asked",
           (resolved_rows_a, verified_a, tiers_a))

        # (b) no archive answer, but the SKU has its own row in the cached export — THAT
        # row is what gets resolved with, never the card's misread one.
        resolved_rows_b, verified_b, tiers_b = archive_walk.resolve_by_sku(
            {"SKU-M": card_row_misread},
            archive=_FakeArchiveForSku({}),
            export_rows={"SKU-M": export_row_correct},
        )
        ok(not verified_b and tiers_b["SKU-M"] == archive_walk.TIER_EXPORT
           and resolved_rows_b["SKU-M"] is export_row_correct,
           "tier (b): the SKU's own export row is substituted for the card's misread one",
           (resolved_rows_b, tiers_b))

        # (c) neither answers — today's behaviour, the card's own row, unchanged.
        resolved_rows_c, verified_c, tiers_c = archive_walk.resolve_by_sku(
            {"SKU-M": card_row_misread}, archive=_FakeArchiveForSku({}), export_rows={},
        )
        ok(not verified_c and tiers_c["SKU-M"] == archive_walk.TIER_CARD
           and resolved_rows_c["SKU-M"] is card_row_misread,
           "tier (c): neither the archive nor the export answers — falls back to the "
           "card's own row exactly as sweep() always resolved it",
           (resolved_rows_c, tiers_c))

        # MUTATION GUARD: with NO archive and NO export_rows at all (the function's two
        # defaults), every SKU is tier (c) and the row handed back IS the input row,
        # object-identical — `resolve_by_sku`'s own claim to be `sweep`'s unchanged
        # pre-2026-09-23 shape when given nothing new to work with.
        default_rows, default_verified, default_tiers = archive_walk.resolve_by_sku(
            {"SKU-M": card_row_misread},
        )
        ok(not default_verified and default_tiers["SKU-M"] == archive_walk.TIER_CARD
           and default_rows["SKU-M"] is card_row_misread,
           "MUTATION GUARD: no archive, no export_rows — every SKU still falls to tier (c)",
           default_tiers)

        # ---- end to end through sweep(): the misread card row would resolve WRONG on its
        # own (ResolvingMarket's real ProductIndex.find, fed the misread name/number), but
        # an export row for the same SKU resolves it CORRECTLY once sweep() prefers it.
        origins_products_for_sku_test = {"Origins": origins_products}
        sku_test_market = ResolvingMarket(origins_products_for_sku_test)
        _b5, _s5, refusals5, _resolved5 = archive_walk.sweep(
            {"SKU-M": card_row_misread}, sku_test_market, ranges=("month",), now=1,
        )
        ok("SKU-M" in refusals5,
           "BASELINE: the misread card row alone cannot resolve — proves the fixture is a "
           "genuine misread and not a shape ProductIndex.find would have fixed anyway",
           refusals5)
        _b6, _s6, refusals6, _resolved6 = archive_walk.sweep(
            {"SKU-M": card_row_misread}, sku_test_market, ranges=("month",), now=1,
            export_rows={"SKU-M": export_row_correct},
        )
        ok(not refusals6,
           "a SKU with a misread stored name still resolves to its own product once "
           "sweep() is given the store's cached export — tier (b), through the real "
           "ProductIndex.find over the export's own trustworthy row",
           refusals6)

        # ---- end to end through sweep(): an archive-verified productId wins outright, even
        # over a market that would REFUSE the row it is never asked to resolve.
        class _RefusingMarket:
            """`readings_for_rows` refuses every row it is asked to resolve directly, and
            answers a `product_ids`-verified SKU without looking at its row at all — proof
            that tier (a) is reached without `product_id_for_row`-shaped resolution ever
            running, not merely proof it happens to answer the same id."""

            def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
                known = product_ids or {}
                readings, refusals = {}, {}
                for row in rows:
                    sku = row.get(tcgcsv_module.SKU_COLUMN, "")
                    verified = known.get(sku)
                    if verified:
                        readings[sku] = HistoryReading(
                            sku=sku, product_id=int(verified), series={}
                        )
                    else:
                        refusals[sku] = "MUTATION TRAP: resolved a row tier (a) should skip"
                return readings, refusals

        _b7, _s7, refusals7, _resolved7 = archive_walk.sweep(
            {"SKU-M": card_row_misread}, _RefusingMarket(), ranges=("month",), now=1,
            archive=_FakeArchiveForSku({"SKU-M": 601}),
        )
        ok(not refusals7,
           "an archive-verified productId (tier (a)) resolves through sweep() even against "
           "a market that refuses every row it is actually asked to resolve",
           refusals7)

        # MUTATION GUARD: the SAME market, the SAME SKU, with NO archive offered — the trap
        # fires, proving the guard above is real and not a market that always answers.
        _b8, _s8, refusals8, _resolved8 = archive_walk.sweep(
            {"SKU-M": card_row_misread}, _RefusingMarket(), ranges=("month",), now=1,
        )
        ok("SKU-M" in refusals8 and "MUTATION TRAP" in refusals8["SKU-M"],
           "MUTATION GUARD: with no archive at all, the same market refuses the same "
           "SKU — proves tier (a)'s skip is conditional on a real verified id, not a "
           "market that always answers",
           refusals8)

        # ---------------------------------------- merged_export_rows_by_sku, off the store's
        # own `skus` table (identity-follows-sku.md §3.2/§5.3, lane 4 — this reader moved off
        # a disk walk and onto the table lane 0 built)
        print("\n-- pipeline/pricearchive.py: merged_export_rows_by_sku, off the skus table --")
        with isolated_home():
            csv_row: Dict[str, str] = {
                tcgcsv_module.SKU_COLUMN: "7654321",
                tcgcsv_module.PRODUCT_LINE_COLUMN: "Riftbound League of Legends Trading Card Game",
                tcgcsv_module.SET_COLUMN: "Origins",
                tcgcsv_module.NAME_COLUMN: "Twisted Fate, Gambler",
                tcgcsv_module.NUMBER_COLUMN: "200/298",
                tcgcsv_module.RARITY_COLUMN: "Rare",
                tcgcsv_module.CONDITION_COLUMN: "Near Mint",
            }
            with Store().write() as snapshot:
                snapshot.skus.entries["7654321"] = SkuRow(
                    product_line=csv_row[tcgcsv_module.PRODUCT_LINE_COLUMN],
                    set_name=csv_row[tcgcsv_module.SET_COLUMN],
                    product_name=csv_row[tcgcsv_module.NAME_COLUMN],
                    number=csv_row[tcgcsv_module.NUMBER_COLUMN],
                    rarity=csv_row[tcgcsv_module.RARITY_COLUMN],
                    condition=csv_row[tcgcsv_module.CONDITION_COLUMN],
                    grade="Near Mint", printing=None,
                    first_seen=1, last_seen=1,
                    source="export-tcgplayer-20260101-000000-aaaaaaaa.csv",
                    raw=dict(csv_row),
                )
            merged = archive_walk.merged_export_rows_by_sku()
            ok(
                merged.get("7654321", {}).get(tcgcsv_module.NAME_COLUMN)
                == "Twisted Fate, Gambler",
                "a SKU the `skus` table holds, merged by SKU, answers the SKU's own "
                "Product Name — off the store, no disk walk and no network",
                merged.get("7654321"),
            )
            ok(
                "0000000" not in merged,
                "a SKU the `skus` table has never seen is simply absent, never "
                "guessed at",
            )
            # MUTATION GUARD: the answer is the TABLE's row, never a re-derivation from a
            # `Card`'s own stored fields — proven by a card on this same SKU carrying a
            # DIFFERENT name than the table's row, and the table's name winning anyway.
            with Store().write() as snapshot:
                snapshot.inventory.cards["1:1"] = Card(
                    box=1, index=1, sku="7654321", name="A Card's Own Different Name",
                    number="000/000", set_name="Origins", game="riftbound",
                    condition="Near Mint",
                )
            merged_again = archive_walk.merged_export_rows_by_sku()
            ok(
                merged_again.get("7654321", {}).get(tcgcsv_module.NAME_COLUMN)
                == "Twisted Fate, Gambler",
                "MUTATION GUARD: a card bound to this SKU carries a different name, and "
                "merged_export_rows_by_sku still answers the skus TABLE's name — proves "
                "this reader never falls through to a card's own fields",
                merged_again.get("7654321"),
            )

        # MUTATION GUARD: an empty `skus` table (a fresh store, nothing ever adopted or
        # fetched) answers an empty map, never an exception — the function's own stated
        # fail-open shape, unchanged by the move off disk.
        with isolated_home():
            ok(archive_walk.merged_export_rows_by_sku() == {},
               "MUTATION GUARD: a store whose `skus` table is empty answers an empty "
               "map rather than raising")

        # ------- rows_from_store(include_catalog=True): the whole Riftbound catalog as subjects
        #
        # THE SEAM THIS ARM ASSUMES (the builder may rename it, then re-point this arm): a
        # keyword `include_catalog: bool = False` on `rows_from_store`. Default OFF, so
        # `productview.row_for_sku`'s bare call and the "no market -> cards only" arm above
        # keep their answers. It is independent of `market`: a `skus` row is already
        # export-shaped (`merged_export_rows_by_sku`), so it needs no mirror read.
        # A second keyword `catalog_limit: int` caps the catalog-only tail, stalest first,
        # defaulting to the module constant `CATALOG_SKUS_PER_PASS` (600); the cap never
        # touches the revenue-ranked head. A SKU's staleness is its NEWEST read across its
        # ranges, and a SKU a pass asked about counts as read at that pass even when it
        # answered no bucket. `_sweep` is driven below with a patched `Market`, no network:
        # in its preview mode to see its call reach the default cap, and with `--write` to see
        # a pass leave the record that ordering reads.
        print("\n-- pipeline/pricearchive.py: rows_from_store(include_catalog=True) adds every "
              "Riftbound Near Mint SKU the skus table holds --")
        def _archive_at(snapshot, sku: str, at: int, range_: str = "month") -> None:
            # One bucket, read at `at`, in one range; a SKU read in two ranges takes two calls.
            snapshot.archive.upsert({
                _key(sku, range_, "2026-01-01"): Bucket(
                    sku=sku, product_id=42, range=range_, width_days=RANGE_WIDTH_DAYS[range_],
                    start="2026-01-01", market="5.00", quantity=1, transactions=1,
                    low="5.00", high="5.00", at=at,
                ),
            })

        with isolated_home():
            catalog_market = MirrorOnlyMarket(
                categories={RIFTBOUND_LINE: 1}, groups_by_category={1: RIFTBOUND_GROUPS},
            )
            with Store().write() as snapshot:
                # "A1" earns, "L1" earns but has only an order line, "999" is a card that
                # earned nothing. "999" sorts AFTER the catalog-only SKUs "100" and "101" as
                # a string, so a builder who merges catalog rows in BEFORE `rank_by_revenue`
                # interleaves them with it — this fixture is what catches that.
                snapshot.inventory.cards["1:1"] = Card(
                    box=1, index=1, sku="A1", name="Card A Own Name", number="010/298",
                    set_name="Origins", game="riftbound", condition="Near Mint",
                )
                snapshot.inventory.cards["1:2"] = Card(
                    box=1, index=2, sku="999", name="Card Z Own Name", number="011/298",
                    set_name="Origins", game="riftbound", condition="Near Mint",
                )
                snapshot.ledger.orders["ebay:catalog"] = OrderRecord(
                    source="ebay", number="catalog", status="Open",
                    lines=[
                        OrderLine(sku="A1", quantity=2, unit_price="5.00"),
                        OrderLine(
                            sku="L1", quantity=1, unit_price="3.00",
                            name=f"{RIFTBOUND_LINE} - Origins: Ledger Own Name - "
                                 "#020/298 - Near Mint",
                        ),
                        # Order lines whose name does not parse: "U1" has an included
                        # catalog row, "U2" has none, "U3" only a worn one. A skus row
                        # identifies a sold SKU, so "U1" and "U3" are read and "U2" is not.
                        # "U1" earns the most, so a builder who ranks it into the head
                        # by revenue puts it ahead of the old subjects.
                        OrderLine(sku="U1", quantity=1, unit_price="50.00", name="junk"),
                        OrderLine(sku="U2", quantity=1, unit_price="4.00", name="also junk"),
                        OrderLine(sku="U3", quantity=1, unit_price="4.00", name="junk too"),
                    ],
                )
                for sku, product_line, name, condition in (
                    # catalog-only, and wanted
                    ("100", RIFTBOUND_LINE, "Catalog Near Mint", "Near Mint"),
                    ("101", RIFTBOUND_LINE, "Catalog Near Mint Foil", "Near Mint Foil"),
                    # catalog-only, sealed: Unopened is an included condition (the
                    # orchestrator's reversible pick), beside Near Mint and Near Mint Foil
                    ("104", RIFTBOUND_LINE, "Catalog Booster Display", "Unopened"),
                    # catalog-only, and worn
                    ("102", RIFTBOUND_LINE, "Catalog Lightly Played", "Lightly Played"),
                    ("103", RIFTBOUND_LINE, "Catalog Lightly Played Foil",
                     "Lightly Played Foil"),
                    ("105", RIFTBOUND_LINE, "Catalog Damaged", "Damaged"),
                    # catalog-only, and not Riftbound (sealed too, so Unopened is no loophole)
                    ("200", "Pokemon", "Catalog Pokemon", "Near Mint"),
                    ("300", "One Piece Card Game", "Catalog One Piece", "Near Mint"),
                    ("106", "Pokemon", "Catalog Pokemon Box", "Unopened"),
                    # an order line that does not parse, with a catalog row to rescue it
                    ("U1", RIFTBOUND_LINE, "Catalog Name For U1", "Near Mint"),
                    # an order line that does not parse, with only a worn catalog row
                    ("U3", RIFTBOUND_LINE, "Catalog Worn Name For U3", "Lightly Played"),
                    # already covered by a card or a ledger line, under a DIFFERENT name
                    ("A1", RIFTBOUND_LINE, "Catalog Name For A1", "Near Mint"),
                    ("L1", RIFTBOUND_LINE, "Catalog Name For L1", "Near Mint"),
                    ("999", RIFTBOUND_LINE, "Catalog Name For 999", "Near Mint"),
                ):
                    snapshot.skus.entries[sku] = _catalog_sku(sku, product_line, name, condition)
                # Staleness of the three catalog-only SKUs: "104" never read, "101" read long
                # ago, "100" read recently. Stalest first is the REVERSE of SKU order.
                _archive_at(snapshot, "101", 1_000)
                _archive_at(snapshot, "100", 2_000_000)
            catalog_snapshot = Store().read()

            # BASELINE, true today and after: what the old code produces, and where.
            narrow_refusals: Dict[str, str] = {}
            narrow = archive_walk.rows_from_store(
                catalog_snapshot, market=catalog_market, refusals=narrow_refusals,
            )
            ok([sku for sku in narrow if sku in ("A1", "L1", "999")] == ["A1", "L1", "999"]
               and not {"100", "101", "104"} & set(narrow),
               "BASELINE: without the keyword the card, the ledger-only SKU and the "
               "zero-revenue card are subjects, sold value first, and no catalog-only SKU is",
               list(narrow))
            ok("U2" in narrow_refusals,
               "BASELINE: without the keyword an order line nothing identifies is a refusal",
               narrow_refusals)

            wide_refusals: Dict[str, str] = {}
            try:
                wide = archive_walk.rows_from_store(
                    catalog_snapshot, market=catalog_market, refusals=wide_refusals,
                    include_catalog=True,
                )
                seam_error = ""
            except TypeError as exc:
                wide, seam_error = {}, str(exc)
            ok(not seam_error,
               "rows_from_store accepts include_catalog — the seam the builder exposes",
               seam_error)

            # 1. a catalog-only Riftbound SKU is a subject, with an export-shaped row
            raw_100 = catalog_snapshot.skus.entries["100"].raw
            row_100 = wide.get("100", {})
            ok("100" in wide and all(
                row_100.get(column) == raw_100[column] for column in (
                    tcgcsv_module.SKU_COLUMN, tcgcsv_module.PRODUCT_LINE_COLUMN,
                    tcgcsv_module.SET_COLUMN, tcgcsv_module.NAME_COLUMN,
                    tcgcsv_module.NUMBER_COLUMN, tcgcsv_module.CONDITION_COLUMN,
                )
            ),
               "a Riftbound SKU only the skus table holds is a subject, its row built from "
               "that SKU's own raw row (TCGplayer Id included: readings key on it)",
               wide.get("100"))

            # 2. order: the revenue-ranked head, then the catalog-only tail stalest first
            ok(list(wide)[:5] == ["U1", "A1", "U3", "L1", "999"],
               "the head is every old subject plus the sold SKUs the skus table identifies, "
               "revenue-ranked: U1 is a sold SKU (50.00) so it leads, and a catalog row never outranks a "
               "card, even a zero-revenue one whose SKU sorts later",
               list(wide))
            ok([sku for sku in wide if sku in narrow] == list(narrow),
               "every subject the old code produced keeps its relative order",
               list(wide))
            ok(list(wide)[5:] == ["104", "101", "100"],
               "after the head come exactly the included catalog-only SKUs, stalest first: "
               "never read, then read long ago, then read recently — the reverse of SKU order",
               list(wide))

            # 2b. the cap: at most `catalog_limit` catalog-only SKUs, the stalest kept
            try:
                capped = archive_walk.rows_from_store(
                    catalog_snapshot, market=catalog_market, include_catalog=True,
                    catalog_limit=2,
                )
                cap_error = ""
            except TypeError as exc:
                capped, cap_error = {}, str(exc)
            ok(not cap_error,
               "rows_from_store accepts catalog_limit — the cap seam the builder exposes",
               cap_error)
            ok(list(capped) == ["U1", "A1", "U3", "L1", "999", "104", "101"],
               "catalog_limit=2 keeps the never-read and the long-ago catalog SKUs and drops "
               "the recently read one, and the sold head, rescued SKU included, is not capped",
               list(capped))

            # 3. Near Mint, foil included, and sealed; worn grades stay out
            ok("101" in wide,
               "a Near Mint Foil catalog-only SKU is added — foil counts as Near Mint")
            ok("104" in wide and wide["104"].get(tcgcsv_module.CONDITION_COLUMN) == "Unopened",
               "a Riftbound sealed (Unopened) catalog-only SKU is added, row carried as is",
               wide.get("104"))
            ok("100" in wide and not {"102", "103", "105"} & set(wide),
               "a Lightly Played or Damaged catalog-only SKU is not added, foil or not",
               list(wide))

            # 4. only Riftbound
            ok("100" in wide and not {"200", "300", "106"} & set(wide),
               "a Pokemon or One Piece catalog-only SKU is not added, sealed or not",
               list(wide))

            # 6. an order line that does not parse is rescued by an included catalog row
            ok(wide.get("U1", {}).get(tcgcsv_module.NAME_COLUMN) == "Catalog Name For U1"
               and "U1" not in wide_refusals,
               "an unparseable order line whose SKU has a catalog row becomes a "
               "sold subject built from that row and is no longer a refusal",
               (wide.get("U1"), wide_refusals))
            ok(wide.get("U3", {}).get(tcgcsv_module.NAME_COLUMN) == "Catalog Worn Name For U3"
               and "U3" not in wide_refusals,
               "a SOLD card in a worn condition is read from its own skus row: only the "
               "unsold catalog tail leaves worn grades out",
               (wide.get("U3"), wide_refusals))
            ok("U1" in wide and "U2" in wide_refusals and "U2" not in wide,
               "an unparseable order line that no skus row and no archived productId "
               "identifies stays a named refusal and is not a subject",
               (list(wide), wide_refusals))

            # 5. the catalog never overrides a SKU cards or the ledger already answers
            ok(wide.get("A1", {}).get(tcgcsv_module.NAME_COLUMN) == "Card A Own Name"
               and wide.get("L1", {}).get(tcgcsv_module.NAME_COLUMN) == "Ledger Own Name"
               and wide.get("999", {}).get(tcgcsv_module.NAME_COLUMN) == "Card Z Own Name",
               "a SKU a card or an order line already answers keeps that row, not the "
               "catalog's differently named one",
               {sku: wide.get(sku, {}).get(tcgcsv_module.NAME_COLUMN)
                for sku in ("A1", "L1", "999")})
            ok(bool(wide) and all(wide.get(sku) == row for sku, row in narrow.items()),
               "every old subject's row is identical to the one the old code built",
               {sku: wide.get(sku) for sku in narrow})

            # The widening needs no market: the skus row is already export-shaped.
            no_market_wide = archive_walk.rows_from_store(
                catalog_snapshot, include_catalog=True,
            )
            ok({"100", "101"} <= set(no_market_wide),
               "include_catalog needs no market: catalog-only SKUs arrive with none given",
               list(no_market_wide))

            # GUARD, true today and after: the default is unchanged.
            ok("100" not in archive_walk.rows_from_store(catalog_snapshot)
               and "101" not in archive_walk.rows_from_store(catalog_snapshot),
               "without the keyword a catalog-only SKU is never a subject — the default "
               "stays D219's cards-and-ledger set")

        # The tail's tiebreaks, on a store of catalog SKUs alone. SKU order would put "T0"
        # first; stalest-first puts the two never-read SKUs first (by SKU), then the two
        # read at the same moment (by SKU), then "T0", read last.
        with isolated_home():
            with Store().write() as snapshot:
                for sku in ("T0", "T1", "T2", "T3", "T4"):
                    snapshot.skus.entries[sku] = _catalog_sku(
                        sku, RIFTBOUND_LINE, f"Tie {sku}", "Near Mint",
                    )
                _archive_at(snapshot, "T3", 5_000)
                _archive_at(snapshot, "T4", 5_000)
                _archive_at(snapshot, "T0", 9_000)
            tie_rows = archive_walk.rows_from_store(Store().read(), include_catalog=True)
            ok(list(tie_rows) == ["T1", "T2", "T3", "T4", "T0"],
               "the catalog tail breaks ties by SKU, never-read SKUs come before every read "
               "one, and a later read sorts after an earlier one",
               list(tie_rows))

        # A SKU read in two ranges is as stale as its NEWEST read, not its oldest: the archive
        # never deletes, so a range that stopped answering keeps its old `at` for good and
        # would pin the SKU to the front every night. "F1" read old in `month` and new in
        # `annual` is fresher than "O1" read once in between; "N1" was never read. By the
        # oldest read the order would be N1, F1, O1; by SKU, F1, N1, O1.
        with isolated_home():
            with Store().write() as snapshot:
                for sku in ("F1", "N1", "O1"):
                    snapshot.skus.entries[sku] = _catalog_sku(
                        sku, RIFTBOUND_LINE, f"Ranges {sku}", "Near Mint",
                    )
                _archive_at(snapshot, "F1", 100, "month")
                _archive_at(snapshot, "F1", 9_000, "annual")
                _archive_at(snapshot, "O1", 5_000, "month")
            range_rows = archive_walk.rows_from_store(Store().read(), include_catalog=True)
            ok(list(range_rows) == ["N1", "O1", "F1"],
               "a SKU's staleness is its newest read across its ranges: never read, then the "
               "single read at 5000, then the SKU last read at 9000 whatever its older range says",
               list(range_rows))

        # ROTATION. A SKU a pass asked about that answered no bucket (no sale in any range) or
        # was refused leaves no bucket, so no `at`, and by buckets alone looks never-read every
        # night; with 600 or more such SKUs the cap would re-ask the same silent ones forever.
        # No existing state records "asked at T" per SKU: a bucket carries `at` only when the
        # SKU answers, `Source` is one row per range per pass, and the pace file holds only the
        # throttle. So this arm names no storage: it runs a real pass, `_sweep --write` over a
        # patched `Market`, and reads the next ordering. "E1" answers empty, "B1" is refused,
        # "O1" answers with a bucket; "N1" joins the catalog only after the pass. By SKU, "B1"
        # and "E1" both sort before "N1", so a pass that forgets either one is caught.
        with isolated_home():
            with Store().write() as snapshot:
                for sku in ("B1", "E1", "O1"):
                    snapshot.skus.entries[sku] = _catalog_sku(
                        sku, RIFTBOUND_LINE, f"Asked {sku}", "Near Mint",
                    )
            asked_market = RecordingMarket({
                "O1": {"month": _series("O1", "month", date(2026, 1, 1), "5.00")},
                "E1": {},
            })
            pass_lines: List[str] = []
            with mock.patch.object(pricehistory, "Market", lambda **_kwargs: asked_market):
                pass_status = cmd_pricearchive._sweep(
                    SimpleNamespace(write=True), pass_lines.append,
                )
            ok(pass_status == 0 and asked_market.asked == {"B1", "E1", "O1"}
               and {b.sku for b in Store().read().archive.entries.values()} == {"O1"},
               "SETUP: the pass asked all three SKUs, and only O1 left a bucket",
               (pass_status, asked_market.asked, pass_lines[-6:]))
            with Store().write() as snapshot:
                snapshot.skus.entries["N1"] = _catalog_sku(
                    "N1", RIFTBOUND_LINE, "Never Asked N1", "Near Mint",
                )
            after_pass = archive_walk.rows_from_store(Store().read(), include_catalog=True)
            ok(list(after_pass)[:1] == ["N1"] and set(after_pass) == {"B1", "E1", "N1", "O1"},
               "after a pass, a SKU never asked about comes before one that was asked and "
               "answered no bucket or was refused — the pass is what ordering reads",
               list(after_pass))
            capped_after_pass = archive_walk.rows_from_store(
                Store().read(), include_catalog=True, catalog_limit=1,
            )
            ok(list(capped_after_pass) == ["N1"],
               "with a cap of 1 the never-asked SKU is the one kept, so the cap moves on "
               "instead of re-asking the same silent SKUs",
               list(capped_after_pass))

        # The default cap, and that `_sweep`'s own call reaches it. 650 catalog SKUs, none
        # ever read, so the 600 that survive are the first 600 by SKU. `_sweep` without
        # `--write` is its preview: no network call, the same subject line a person reads.
        per_pass = 600
        ok(getattr(archive_walk, "CATALOG_SKUS_PER_PASS", None) == per_pass,
           "the default cap is the named constant CATALOG_SKUS_PER_PASS, 600",
           getattr(archive_walk, "CATALOG_SKUS_PER_PASS", None))
        with isolated_home():
            with Store().write() as snapshot:
                for number in range(650):
                    sku = f"{number:04d}"
                    snapshot.skus.entries[sku] = _catalog_sku(
                        sku, RIFTBOUND_LINE, f"Whole Set {sku}", "Near Mint",
                    )
            default_rows = archive_walk.rows_from_store(Store().read(), include_catalog=True)
            ok(set(default_rows) == {f"{number:04d}" for number in range(per_pass)},
               "with no catalog_limit given, 600 catalog-only SKUs come back, never-read ones "
               "in SKU order",
               len(default_rows))
            say_lines: List[str] = []
            sweep_status = cmd_pricearchive._sweep(SimpleNamespace(write=False), say_lines.append)
            subject_line = next((line for line in say_lines if "subject to this pass" in line), "")
            ok(sweep_status == 0 and subject_line.startswith(f"{per_pass} sku(s) subject"),
               "`archive sweep` reaches the cap: of 650 catalog SKUs it names 600 as subjects",
               subject_line or say_lines)

        # --------- pipeline/productview.py: row_for_sku prefers the SKU's own skus-table row
        # (D254, identity-follows-sku.md §3.2/§5.3 lane 4) — the live-fallback path's own
        # tier (b), a real store and a real `skus` row together, the same shape `GET
        # /pipeline/products/<sku>/history` reaches when the archive has never swept a SKU.
        print("\n-- pipeline/productview.py: row_for_sku prefers the skus-table row --")
        with isolated_home():
            with Store().write() as snapshot:
                snapshot.inventory.cards["1:1"] = Card(
                    box=1, index=1, sku="7654321", name="Totally Wrong Stored Name",
                    number="misread", set_name="Origins", game="riftbound",
                    condition="Near Mint",
                )
            ok(
                productview.row_for_sku(Store().read(), "7654321").get(
                    tcgcsv_module.NAME_COLUMN
                ) == "Totally Wrong Stored Name",
                "BASELINE: with the skus table empty, row_for_sku falls back to the "
                "card's own stored name — tier (c), proving the fixture's name really is "
                "what tier (b) below has to override",
            )
            with Store().write() as snapshot:
                snapshot.skus.entries["7654321"] = SkuRow(
                    product_line="Riftbound League of Legends Trading Card Game",
                    set_name="Origins", product_name="Twisted Fate, Gambler",
                    number="200/298", rarity="Rare", condition="Near Mint",
                    grade="Near Mint", printing=None, first_seen=1, last_seen=1,
                    source="export-tcgplayer-20260101-000000-bbbbbbbb.csv",
                    raw={
                        tcgcsv_module.SKU_COLUMN: "7654321",
                        tcgcsv_module.PRODUCT_LINE_COLUMN:
                            "Riftbound League of Legends Trading Card Game",
                        tcgcsv_module.SET_COLUMN: "Origins",
                        tcgcsv_module.NAME_COLUMN: "Twisted Fate, Gambler",
                        tcgcsv_module.NUMBER_COLUMN: "200/298",
                        tcgcsv_module.RARITY_COLUMN: "Rare",
                        tcgcsv_module.CONDITION_COLUMN: "Near Mint",
                    },
                )
            resolved = productview.row_for_sku(Store().read(), "7654321")
            ok(
                resolved.get(tcgcsv_module.NAME_COLUMN) == "Twisted Fate, Gambler",
                "with a `skus` row now present, row_for_sku prefers ITS name over the "
                "card's own misread one — tier (b), the live-fallback path's own reach",
                resolved,
            )
            raised = None
            try:
                productview.row_for_sku(Store().read(), "0000000")
            except productview.ProductNotFound as exc:
                raised = exc
            ok(
                raised is not None,
                "MUTATION GUARD: a SKU no card has ever carried still raises "
                "ProductNotFound, even with a `skus` table row present for a different "
                "SKU — the table preference never manufactures a subject "
                "`rows_from_store` never named",
            )

        # ------------------------------------------ every refusal reaches the output
        print("\n-- pipeline/pricearchive.py: format_refusals never truncates --")
        many_refusals = {f"SKU{i:03d}": "a manufactured refusal reason" for i in range(37)}
        formatted = archive_walk.format_refusals(many_refusals)
        joined_lines = "\n".join(formatted)
        ok(all(sku in joined_lines for sku in many_refusals),
           "every one of 37 refused skus appears in the formatted output — none truncated "
           "and no '... and N more' tail", formatted[:3])
        ok(not any("more" in line and "..." in line for line in formatted),
           "no truncating tail line is ever produced")
        two_reasons = dict(many_refusals)
        two_reasons["SKU999"] = "a different, rarer reason"
        formatted_grouped = archive_walk.format_refusals(two_reasons)
        ok(formatted_grouped[0].startswith("37 sku(s):"),
           "grouped output leads with the LARGEST reason group first", formatted_grouped[0])
        ok(any(line.startswith("1 sku(s): a different") for line in formatted_grouped),
           "a lone, different reason still gets its own named group, never folded into "
           "the majority's", formatted_grouped)

        # ---------------------------------------------------- ranking: sold value first
        print("\n-- pipeline/pricearchive.py: revenue_by_sku and rank_by_revenue "
              "(D231) --")
        with Store().write() as snapshot:
            # "444" sells for $10.00 once (a real reading). "555" never sells (already
            # sold=state above, but no ORDER line — on-hand-or-sold is not the same fact as
            # earned revenue). "666" has a CANCELED order and must count as zero.
            snapshot.ledger.orders["ebay:1"] = OrderRecord(
                source="ebay", number="1", status="Open",
                lines=[OrderLine(sku="444", quantity=2, unit_price="5.00")],
            )
            snapshot.ledger.orders["ebay:2"] = OrderRecord(
                source="ebay", number="2", status="Canceled",
                lines=[OrderLine(sku="666", quantity=9, unit_price="99.00")],
            )
        revenue = archive_walk.revenue_by_sku(Store().read().ledger)
        ok(revenue.get("444") == Decimal("10.00"),
           "gross is unit_price * quantity, summed across lines", revenue)
        ok("666" not in revenue,
           "a CANCELED order contributes nothing — app/src/Revenue.tsx's own rule", revenue)
        ok("555" not in revenue,
           "a sku nobody has ever ordered earns nothing, whether or not it is on hand",
           revenue)

        ranked = archive_walk.rank_by_revenue(["555", "444", "999"], revenue)
        ok(ranked == ["444", "555", "999"],
           "sold value first; ties (both zero) break on the sku string", ranked)

        ranked_rows = archive_walk.rows_from_store(Store().read())
        ok(list(ranked_rows)[0] == "444",
           "rows_from_store itself walks sold-value-first, with no second sort needed by "
           "its caller", list(ranked_rows))

        # -------------------------------------- resuming: freshness (D224)
        print("\n-- pipeline/pricearchive.py: freshness_index and split_by_freshness --")
        existing = [
            Bucket(sku="AAA", product_id=1, range="month", width_days=1, start="2026-01-01",
                   market="1.00", quantity=1, transactions=1, low="1.00", high="1.00", at=990),
            Bucket(sku="AAA", product_id=1, range="annual", width_days=7, start="2026-01-01",
                   market="1.00", quantity=1, transactions=1, low="1.00", high="1.00", at=990),
            # "BBB" was read for month only — annual is MISSING, so BBB is not fresh.
            Bucket(sku="BBB", product_id=2, range="month", width_days=1, start="2026-01-01",
                   market="2.00", quantity=1, transactions=1, low="2.00", high="2.00", at=990),
            # "CCC" was read for both, but long enough ago to have aged out of the TTL.
            Bucket(sku="CCC", product_id=3, range="month", width_days=1, start="2026-01-01",
                   market="3.00", quantity=1, transactions=1, low="3.00", high="3.00", at=100),
            Bucket(sku="CCC", product_id=3, range="annual", width_days=7, start="2026-01-01",
                   market="3.00", quantity=1, transactions=1, low="3.00", high="3.00", at=100),
        ]
        index = archive_walk.freshness_index(existing)
        rows_for_resume = {sku: {} for sku in ("AAA", "BBB", "CCC", "DDD")}
        needs, fresh = archive_walk.split_by_freshness(
            rows_for_resume, index, ranges=("month", "annual"), now=1_000, ttl_seconds=100,
        )
        ok(fresh == ["AAA"],
           "only the sku fresh in EVERY requested range is skipped", fresh)
        ok(set(needs) == {"BBB", "CCC", "DDD"},
           "one stale or missing range sends the whole sku back — BBB (missing annual), "
           "CCC (aged past the ttl) and DDD (never read) all need a fetch", needs)
        ok(list(needs) == ["BBB", "CCC", "DDD"],
           "order is preserved from the caller's own ranking, not re-sorted here", needs)

        # -------------------------------------------------------------- chunk_rows
        # ------------------------------------------- resume window (D224)
        print("\n-- pipeline/pricearchive.py: RESUME_TTL_SECONDS, mutation-tested --")
        five_hours_ago = 100_000 - 5 * 3600
        resume_window_existing = [
            Bucket(sku="RRR", product_id=9, range="month", width_days=1,
                   start="2026-01-01", market="1.00", quantity=1, transactions=1,
                   low="1.00", high="1.00", at=five_hours_ago),
        ]
        resume_window_index = archive_walk.freshness_index(resume_window_existing)
        resume_window_rows = {"RRR": {}}

        # THE MUTATION: at the OLD window (`pipeline/pricehistory.py:HISTORY_TTL_SECONDS`,
        # one hour), a SKU read 5 hours ago is stale and goes back to be re-read — this IS
        # the defect this constant fixes, proven to fail before the fix is proven to work.
        needs_old, fresh_old = archive_walk.split_by_freshness(
            resume_window_rows, resume_window_index, ranges=("month",), now=100_000,
            ttl_seconds=pricehistory.HISTORY_TTL_SECONDS,
        )
        ok(fresh_old == [] and list(needs_old) == ["RRR"],
           "mutation check: at the OLD one-hour window, a sku read 5 hours ago is stale "
           "and is sent back to be re-read", (needs_old, fresh_old))

        needs_new, fresh_new = archive_walk.split_by_freshness(
            resume_window_rows, resume_window_index, ranges=("month",), now=100_000,
            ttl_seconds=archive_walk.RESUME_TTL_SECONDS,
        )
        ok(fresh_new == ["RRR"] and not needs_new,
           "at the NEW six-day window, the same sku read 5 hours ago is fresh and is "
           "skipped — a weekly press advances instead of restarting from the top",
           (needs_new, fresh_new))

        # A sku read outside even the new, wider window still needs a fresh read.
        seven_days_ago = 100_000 - 7 * 24 * 3600
        stale_beyond_new_window = archive_walk.freshness_index([
            Bucket(sku="SSS", product_id=9, range="month", width_days=1,
                   start="2026-01-01", market="1.00", quantity=1, transactions=1,
                   low="1.00", high="1.00", at=seven_days_ago),
        ])
        needs_stale, fresh_stale = archive_walk.split_by_freshness(
            {"SSS": {}}, stale_beyond_new_window, ranges=("month",), now=100_000,
            ttl_seconds=archive_walk.RESUME_TTL_SECONDS,
        )
        ok(fresh_stale == [] and list(needs_stale) == ["SSS"],
           "a sku read 7 days ago is stale even under the new, wider window", needs_stale)

        # The printed window string, at the actual multi-day value this constant holds —
        # `cli/cmd_pricearchive.py:_format_window` must never print "8640 minute(s)".
        from cli import cmd_pricearchive as cmd_module  # noqa: E402
        ok(cmd_module._format_window(archive_walk.RESUME_TTL_SECONDS) == "6 day(s)",
           "the resume window prints as days, never a four-figure minute count",
           cmd_module._format_window(archive_walk.RESUME_TTL_SECONDS))
        ok(cmd_module._format_window(pricehistory.HISTORY_TTL_SECONDS) == "1 hour(s)",
           "the live-screen ttl still prints in its own honest unit",
           cmd_module._format_window(pricehistory.HISTORY_TTL_SECONDS))

        print("\n-- pipeline/pricearchive.py: chunk_rows preserves order --")
        five = {str(i): {} for i in range(5)}
        chunks = archive_walk.chunk_rows(five, 2)
        ok([list(c) for c in chunks] == [["0", "1"], ["2", "3"], ["4"]],
           "chunks are ordered pieces, never re-sorted", chunks)

        # ------------------------------------------------- pacing (D222)
        print("\n-- pipeline/pricearchive.py: classify_refusals and measured_pace --")
        # The texts the reader really writes, from its own raise path (`harness/tests/price_refusals.py`).
        # Scope before subject: the 403 must raise `Blocked`, or the cases below prove nothing about it.
        blocked_error = price_refusals.fetch_refusal(price_refusals.net_error(403))
        ok(isinstance(blocked_error, pricehistory.Blocked),
           "the real raise path for an HTTP 403 is Blocked (scope before subject)", repr(blocked_error))
        blocked_message = str(blocked_error)
        refusals_in = {"652771": blocked_message, "other": "not in the script"}

        # THE GUARD, PROVEN TO FAIL WITHOUT THE FIX FIRST: with no evidence of an earlier
        # success, the message is left exactly as `Blocked` phrased it — still pointing at
        # the User-Agent, which is the WRONG remedy once a run has actually throttled.
        unchanged, blocked_count = archive_walk.classify_refusals(
            refusals_in, had_earlier_success=False
        )
        ok(unchanged["652771"] == blocked_message,
           "with no earlier success this pass, a 403 is left exactly as Blocked phrased it "
           "— this function has no evidence yet to call it a throttle", unchanged)
        ok(blocked_count == 1, "the real 403 text is counted as blocked (no earlier success)",
           blocked_count)

        # NOW THE FIX: after this pass has already read something successfully, the SAME
        # message is rewritten, and it never repeats the disproved remedy.
        rewritten, blocked_count2 = archive_walk.classify_refusals(
            refusals_in, had_earlier_success=True
        )
        ok("browser signature" not in rewritten["652771"],
           "after an earlier success this pass, the rewritten message never repeats the "
           "remedy this pass has already disproved (the real text's own browser-signature "
           "remedy)", rewritten)
        ok("throttle" in rewritten["652771"].lower(),
           "the rewritten message names what it actually is", rewritten)
        ok(rewritten["other"] == "not in the script",
           "a refusal that never carried the 403 signature is left untouched", rewritten)
        ok(blocked_count2 == 1, "the blocked count is unchanged by the rewrite", blocked_count2)

        # Every other real network text is NOT a 403, even after an earlier success. The 500
        # shares the 403's opening words ("The price service answered '..."), so a signature
        # that matches only that opening would count it too.
        print("-- classify_refusals: the real non-403 texts are never a block --")
        for name, caught in price_refusals.network_refusals().items():
            if name == "403":
                continue
            ok(caught is not None, f"the real raise path for {name} raised (scope before subject)",
               repr(caught))
            _, count = archive_walk.classify_refusals({name: str(caught)}, had_earlier_success=True)
            ok(count == 0, f"a real {name} refusal is not counted as blocked, even after an "
               "earlier success", str(caught))
        empty_out, empty_count = archive_walk.classify_refusals({}, had_earlier_success=True)
        ok(empty_out == {} and empty_count == 0,
           "no refusals in, nothing rewritten and nothing counted", (empty_out, empty_count))
        every_real = {f"network {name}": str(caught)
                      for name, caught in price_refusals.network_refusals().items()}
        every_real.update({f"not resolvable ({stage})": str(text)
                           for stage, text in price_refusals.not_resolvable_refusals().items()})
        _, full_count = archive_walk.classify_refusals(every_real, had_earlier_success=True)
        ok(full_count == 1,
           "across every real refusal text the reader writes, exactly one (the 403) is counted "
           "as blocked", full_count)

        ok(archive_walk.measured_pace(0, 0) == archive_walk.DEFAULT_COURTESY_DELAY_SECONDS,
           "no requests measured yet -> the naive default, never a divide-by-zero")
        paced = archive_walk.measured_pace(requests_made=800, elapsed_seconds=80)
        ok(paced == 0.2,
           "800 requests survived over 80s -> 0.1s/request observed, doubled by the "
           "backoff factor -> 0.2s", paced)
        floor_paced = archive_walk.measured_pace(requests_made=1000, elapsed_seconds=1)
        ok(floor_paced == archive_walk.DEFAULT_COURTESY_DELAY_SECONDS,
           "a rate faster than the naive default never paces BELOW it", floor_paced)

        pace_path = home / "throttle-pace.json"
        ok(archive_walk.load_pace(pace_path) == archive_walk.DEFAULT_COURTESY_DELAY_SECONDS,
           "no measurement on disk yet -> the naive default")
        archive_walk.save_pace(
            pace_path, 0.42, requests_made=800, elapsed_seconds=80, at=1_000,
        )
        ok(archive_walk.load_pace(pace_path) == 0.42,
           "a saved measurement is what the next press starts from")
        pace_path.write_text("not json", "utf-8")
        ok(archive_walk.load_pace(pace_path) == archive_walk.DEFAULT_COURTESY_DELAY_SECONDS,
           "a corrupt measurement file is a cache miss, never a refusal — `Market._cached`'s "
           "own rule, applied here")

        # ---------------------------------------- end to end: an interrupted sweep, resumed
        print("\n-- end to end: an interrupted sweep commits what it already read, and a "
              "resumed sweep does not re-fetch it --")
        interrupt_rows = {sku: {"TCGplayer Id": sku} for sku in ("R1", "R2", "R3")}
        script = {
            sku: {"month": _series(sku, "month", same_day, "1.00")}
            for sku in interrupt_rows
        }

        # THE GUARD, PROVEN TO FAIL FIRST: the OLD shape (one `sweep()` call over every row,
        # written once at the end) loses EVERYTHING when the connection drops partway —
        # nothing is committed because nothing was ever written before the raise.
        with isolated_home():
            with Store().write() as snapshot:
                pass  # establish an empty store to read back against
            one_shot_market = RecordingMarket(script, raise_on={"R2"})
            raised = False
            try:
                archive_walk.sweep(interrupt_rows, one_shot_market, ranges=("month",))
            except RuntimeError:
                raised = True
            ok(raised, "the one-shot call really does raise on the dropped sku")
            after_old = dict(Store().read().archive.entries)
            ok(after_old == {},
               "the OLD one-transaction-at-the-end shape has nothing to commit when the "
               "call that would have produced it never returned — this is the bug "
               "D224's chunking fixes", after_old)

        # THE FIX: chunked, one commit per chunk. R1 lands before R2's chunk raises; R3 is
        # never even reached this pass.
        chunked_market = RecordingMarket(script, raise_on={"R2"})
        chunks_of_one = archive_walk.chunk_rows(interrupt_rows, 1)
        interrupted_at = None
        for idx, chunk in enumerate(chunks_of_one):
            try:
                b, s, r, _r_ = archive_walk.sweep(chunk, chunked_market, ranges=("month",))
            except RuntimeError:
                interrupted_at = idx
                break
            with Store().write() as snapshot:
                snapshot.archive.upsert(b)
        ok(interrupted_at == 1, "the second chunk (R2) is where the drop happens", interrupted_at)
        survived = dict(Store().read().archive.entries)
        ok(any(b.sku == "R1" for b in survived.values()) and
           not any(b.sku in ("R2", "R3") for b in survived.values()),
           "R1's chunk committed before the drop; R2 and R3 never landed", survived)
        ok("R3" not in chunked_market.asked,
           "the pass stopped at the drop rather than pressing on past it", chunked_market.asked)

        # THE RESUME: a fresh pass re-reads the store, sees R1 already fresh, and never asks
        # the market about it again — only R2 and R3 are sent.
        resume_index = archive_walk.freshness_index(
            Store().read().archive.entries.values()
        )
        resume_needs, resume_fresh = archive_walk.split_by_freshness(
            interrupt_rows, resume_index, ranges=("month",), now=100_000, ttl_seconds=3_600,
        )
        ok(resume_fresh == ["R1"], "R1 is skipped on resume — it is already archived", resume_fresh)
        ok(set(resume_needs) == {"R2", "R3"},
           "R2 and R3 still need a read", resume_needs)

        resume_market = RecordingMarket(script)
        for chunk in archive_walk.chunk_rows(resume_needs, 1):
            b, s, r, _r_ = archive_walk.sweep(chunk, resume_market, ranges=("month",))
            with Store().write() as snapshot:
                snapshot.archive.upsert(b)
        ok("R1" not in resume_market.asked,
           "the resumed pass never asks the market about a sku the archive already holds "
           "fresh from this same pass", resume_market.asked)
        ok({"R2", "R3"} <= resume_market.asked,
           "the resumed pass does read what it still owes", resume_market.asked)
        final_skus = {b.sku for b in Store().read().archive.entries.values()}
        ok({"R1", "R2", "R3"} <= final_skus,
           "after the resume, every subject from this pass is archived exactly once",
           final_skus)

        _sold_and_identified_arm()
        _outage_arm()
        _store_fault_arm()
        _stale_list_arm()
        _newer_set_arm()
        _pace_arm()

        # ------------------- price_history_summary: Holdings' stored read (D219, amended)
        print("\n-- the per-SKU summary follows the buckets, in the same transaction --")

        def _bucket(sku, start, market):
            return Bucket(sku, 1, "month", 1, start, market, 1, 1, market, market, 5)

        def _summary(sku):
            return [tuple(p) for p in Store().read().archive.holding_of(sku, "month")[1]]

        with Store().write() as snapshot:
            snapshot.archive.upsert({_key("F1", "month", "2026-01-01"):
                                     _bucket("F1", "2026-01-01", "1.00")})
        ok(_summary("F1") == [("2026-01-01", "1.00", 1)],
           "a swept bucket is in the summary on the very next read", _summary("F1"))
        with Store().write() as snapshot:
            snapshot.archive.upsert({
                _key("F1", "month", "2026-01-01"): _bucket("F1", "2026-01-01", "2.00"),
                _key("F1", "month", "2025-12-31"): _bucket("F1", "2025-12-31", "0.50"),
            })
        ok(_summary("F1") == [("2025-12-31", "0.50", 1), ("2026-01-01", "2.00", 1)],
           "a changed price replaces its point, a new start merges in, ascending", _summary("F1"))
        ok(Store().read().archive.holding_of("F1", "annual")[:2] == (True, []),
           "another range of a priced sku is empty but the sku still reads as priced")
        ok(Store().read().archive.holding_of("NOPE", "month")[:2] == (False, []),
           "a sku the archive never priced reads as not priced")
        read_back = Store().read().archive
        derived = {}
        for b in read_back.entries.values():
            derived.setdefault((b.sku, b.range), {})[b.start] = (b.start, b.market, b.width_days)
        held = {(r.sku, r.range): {p[0]: tuple(p) for p in r.points}
                for r in read_back.summary.values()}
        ok(derived == held,
           "every (sku, range) summary equals what the buckets themselves say, both ways")

        with Store().write() as snapshot:
            snapshot.archive.upsert({
                _key("F2", "month", "2026-01-01"): _bucket("F2", "2026-01-01", "1.00"),
                _key("F2", "bogus", "2026-01-02"):
                    _bucket("F2", "2026-01-02", "1.00")._replace(range="bogus"),
                _key("F2", "month", ""): _bucket("F2", "", "1.00"),
            })
        reloaded = sorted(b.start for b in Store().read().archive.for_sku("F2"))
        ok(_summary("F2") == [("2026-01-01", "1.00", 1)] and reloaded == ["2026-01-01"],
           "the summary skips exactly the buckets a reload drops (same _parse_bucket)",
           (_summary("F2"), reloaded))

        # The one-time build: an archive with no summary (a schema-13 store) is summarised on
        # first open, under the lock, and matches the writer's own rows.
        from store import db
        conn = sqlite3.connect(str(db.path(files.inventory_dir())))
        good = conn.execute(
            "SELECT key, payload FROM price_history_summary ORDER BY key").fetchall()
        conn.execute("DROP TABLE price_history_summary")
        conn.execute("UPDATE meta SET value = '13' WHERE key = 'schema'")
        conn.commit()
        conn.close()
        Store().read()
        conn = sqlite3.connect(str(db.path(files.inventory_dir())))
        rebuilt = conn.execute(
            "SELECT key, payload FROM price_history_summary ORDER BY key").fetchall()
        conn.close()
        ok(rebuilt == good and len(good) >= 1,
           "first open of a store with an archive and no summary builds it, identical to the "
           "writer's own rows", (len(good), len(rebuilt)))

        # Every writer goes through `upsert`: nothing may write the bucket table any other
        # way, or its summary would fall behind with no transaction to blame. Repo-wide.
        import re
        writes = re.compile(
            r"archive\.entries\[[^\]]*\]\s*=[^=]"
            r"|archive\.entries\.(update|pop|popitem|setdefault|clear)\("
            r"|\bdel\s+[\w.]*archive\.entries\["
            r"|\b(INSERT|UPDATE|DELETE|REPLACE)\b[^;\n]*\bprice_history\b",
            re.I,
        )
        skip = {"node_modules", ".venv", "venv", "vendor"}
        offenders = [
            str(f.relative_to(ROOT))
            for f in sorted(ROOT.rglob("*.py"))
            if f.name != "pricearchive-selftest.py"
            and not skip & set(f.relative_to(ROOT).parts)
            and writes.search(f.read_text(errors="ignore"))
        ]
        ok(not offenders, "nothing writes price_history or archive.entries except upsert",
           offenders)

    print("\nprice-history archive self-test: {0} passed{1}".format(
        PASS, ", {0} FAILED".format(FAIL) if FAIL else ""))
    # Column 0 on purpose: `.github/known-defects.json` counts a kill only on a column-0 FAIL line.
    if FAIL:
        print(f"FAIL: {FAIL} of {PASS + FAIL} cases failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
