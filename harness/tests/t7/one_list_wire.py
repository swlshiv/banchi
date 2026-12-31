"""T7 group: the one list's wire — the worklist carries live listings with their suggestions, one
send takes kept suggestions as price-only rows, and the product history carries the asking-price
postings.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.

Protects: Every live listing reaches the pricing worklist with its asking price, its last sale
and its suggestion; the market on the day a listing went live comes from the price archive; a
kept suggestion rides a send as a price-only row, posted as "suggested", even with no run named or
in a game no run of the send files; the server rebuilds each kept suggestion, sends one that drifted
a little at its rebuilt price, leaves out one that moved further (a press left with nothing refuses
`suggestion_changed`), and refuses a past-cap one unless the send marks that row ticked; the product
history lists the SKU's asking-price postings, oldest first; a kept suggestion that
rides with new copies meets the same checks, and is saved as the price only once it is live; the newest live export is read again when a
fetch rewrites its file under the same name.
Governs: D100, D107 (reopened for suggestions), D227, D243, D273

THE WIRE THIS GROUP PINS (the one-list-wire lane's brief names the behaviour, not the names):
  - `do_pipeline_worklist(...)["live"]`: one row per SKU the newest live export lists with copies.
    Each row carries `sku`, `asking`, `last_sold_at` (the day of the newest SOLD CARD for the SKU,
    read off the card state, or None; never the sold-event log), `group`, `price`, `source` and
    `reason`.
  - Each live row also carries `name`, `set_name`, `market`, `low` and `image_url`, all read off the
    one `readings` row the engine used for the SKU (the thumbnail's game and number come off the
    export row, which the reading lacks). Each unsent row in `skus` carries `group`, the engine's
    own: `needs_you` at or above `value_line` or with no market price, else `at_rule`.
  - A listing's market on its listing day (`market_listed`) is the price archive's bucket that
    holds `first_seen_live`: the `month` bucket (one day) when there is one, else the `quarter`
    bucket (three days). No bucket holds that day, so the market-moved trigger does not fire.
  - A `prices` row of a send may carry `"source": "suggested"`. Such a row posts with source
    "suggested". A row without it posts as "emit-price", as before.
  - The server rebuilds every named suggestion with the worklist's own code. A rebuilt suggestion
    past the cap refuses `suggestion_past_cap`, unless the send marks that row `"ticked": true` (a boolean on the
    row; a bigger move shows apart and needs a tick). The cap is measured on the price the press sends,
    after a drift re-price. A named price the server rebuilds within
    `sendguard.drift_allowed` is sent at the rebuilt price and named under `moved`. One it does not
    rebuild that close, or that has no rebuilt suggestion, is left out and named under `left_out`;
    a press left with nothing else to send refuses `suggestion_changed`.
  - `do_product_history(sku)["asking_postings"]`: every posting for the SKU, oldest first.
  - A `prices` list names each SKU once. A repeated SKU refuses `prices_invalid` at the route
    (`send_routes._named_prices`) and raises `cmd_emit.PriceRefused` for the emit file, before
    anything is written.
  - A zero-run send of kept suggestions refuses `readings_stale` when a reading behind one was not
    written on today's US Central day (the D166 rule: the export belongs to its day).
  - A kept suggestion on a SKU that is live and held is left out of the send, and the answer names
    that SKU under its top-level `held` key. `send.held` stays the receipt's own boolean.
  - The worklist's no-runs branch, with a corpus that cannot be read, answers `error:
    "corpus_unreadable"` and draws no default-policy suggestion.
  - A live suggestion held back by the owner's limit has a reason saying "past your N% limit",
    N being the owner's `limit` as a percent. Its price is whole, so it never says "capped".
  - `do_markdown_table(stamp)["skus"]` rows carry `group` (the worklist's own rule, read off each
    survey row's `row` cells). A corpus that cannot be read leaves `group` absent on every row.
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Dict, Optional
from unittest import mock

from harness.tests import Checks
from harness.tests.home import isolated_home, run_folder
from harness.tests.t7.common import (
    ARTICUNO_SKU,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    FIXTURE_EXPORT,
    SEAM_SKUS,
    _live_export_bytes,
    append_history,
    capture_payload,
    central_days_ago as _day,
    cid_at,
    seam_run,
)
from harness.tests.t7.emit_pricing import _set_policy
from harness.tests.t7.price_history import _network_recorder
from harness.tests.t7.read_budget import TABLE_STAMP, _write_survey
from harness.tests.t7.send_markdown import (
    _age_receipt,
    _case,
    _live_export_priced,
    _markdown_dir,
    _seed_sync,
    send_portal,
)
from cli import cmd_emit, runs
from pipeline import corpus, pricing, readings, tcgcsv, worklist
from server import capture_server, pipeline_routes, send_routes
from store import clock, db, files, master, postings
from store.pricearchive import RANGE_WIDTH_DAYS, Bucket
from store.readings import KIND_LIVE, Reading
from store.session import Store

NAME = "T7 one-list wire"

# One Articuno card in box 3. Dunsparce and its reverse are live without a card here, which is the
# case the worklist must still carry. The send cases build on this list, so Dunsparce's sold copies
# (for the worklist's last-sale case) are added there alone, in `DUNSPARCE_SOLD`.
WORKLIST_CARDS = [(3, 1, "Articuno", "161", None)]
DUNSPARCE_SOLD = [(3, 2, "Dunsparce", "120", "normal"), (3, 3, "Dunsparce", "120", "normal")]


def _noon(day) -> str:
    """A store stamp at noon UTC on `day`: the same calendar day in every US zone."""
    return clock.iso(datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc))


def _write_live(stamp: str, body: bytes) -> None:
    folder = files.inventory_dir() / pipeline_routes.LIVE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{pipeline_routes.LIVE_PREFIX}{stamp}.csv").write_bytes(body)


def _live_read(read_at: int, price: str) -> None:
    """A live export read at `read_at` (epoch seconds) that asks `price` for one live Articuno."""
    name = datetime.fromtimestamp(read_at, timezone.utc).strftime("%Y%m%d-%H%M%S")
    _write_live(name, _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: price}))
    path = files.inventory_dir() / pipeline_routes.LIVE_DIR / f"{pipeline_routes.LIVE_PREFIX}{name}.csv"
    os.utime(path, (read_at, read_at))


def _set_listing(sku: str, **fields) -> None:
    with Store().write() as snapshot:
        entry = snapshot.inventory.listing(sku)
        for name, value in fields.items():
            setattr(entry, name, value)


def _seed_readings() -> None:
    """Markets for live SKUs with no run table, read the way `#/pricing` reads them."""
    with Store().write() as snapshot:
        snapshot.readings.replace(*readings.collect())


def _market_reading(sku: str, market: str, low_with_shipping: Optional[str] = None,
                    at: Optional[int] = None, name: Optional[str] = None) -> None:
    """One market reading for `sku`, written as a `readings` row. Overrides any collected one.
    `at` is its unix second; now when not given. `name` is the card's name, where a case reads it."""
    with Store().write() as snapshot:
        snapshot.readings.entries[sku] = Reading(
            market=market,
            at=int(time.time()) if at is None else at,
            source="t7-one-list-wire",
            kind="run",
            low_with_shipping=low_with_shipping,
            name=name,
        )


def _bucket(sku: str, range_: str, start: str, market: str) -> None:
    """One archived `price_history` bucket, written as the archive walk writes it."""
    with Store().write() as snapshot:
        snapshot.archive.upsert({
            f"{sku}:{range_}:{start}":
                Bucket(sku, 4242, range_, RANGE_WIDTH_DAYS[range_], start, market, 5, 2, None, None, 0)
        })


def _sell_card(box: int, index: int, sku: str, at: str) -> None:
    """Mark one card sold, bound to `sku` and stamped `at`. A direct write: `emit` binds a card's
    SKU only on a send, and the sold-event log stays untouched."""
    with Store().write() as snapshot:
        card = snapshot.inventory.cards.get(master.position_key(box, index))
        card.sku = sku
        card.state = master.SOLD
        card.state_at = at


def _seed_send_suggestions() -> None:
    """The market behind the two kept suggestions the send cases name, so the server's rebuild
    agrees with their prices. Dunsparce is 2.06 and unsold 60 days (down from its 2.50). Articuno's
    market rose 20% since it went live (up to 24.00, inside the cap)."""
    _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
    _market_reading(DUNSPARCE_SKU, "2.06", "2.40")
    _set_listing(ARTICUNO_SKU, first_seen_live=_noon(_day(5)))
    _bucket(ARTICUNO_SKU, "month", _day(5).isoformat(), "20.00")
    _market_reading(ARTICUNO_SKU, "24.00", "24.50")


def _live_row(payload: dict, sku: str) -> Optional[dict]:
    for row in payload.get("live") or []:
        if row.get("sku") == sku:
            return row
    return None


def _pinned(row: Optional[dict]) -> Optional[dict]:
    """The wire fields a case pins, or None when the row is missing (so the diff names it)."""
    if row is None:
        return None
    keys = ("asking", "last_sold_at", "group", "price", "source", "reason")
    return {key: row.get(key, "<absent>") for key in keys}


def _outcome(fn, *, any_error: bool = False):
    """`("answered", result)` or `("refused", code)`: a refusal names its code and never raises.
    `any_error` also names the refusal's text, and an error the route does not wrap by its class and
    text, so the case reads the refusal's cause and never a crash."""
    try:
        return "answered", fn()
    except pipeline_routes.PipelineRefusal as caught:
        return "refused", f"{caught.code}: {caught}" if any_error else caught.code
    except Exception as caught:
        if not any_error:
            raise
        return "refused", f"{type(caught).__name__}: {caught}"


def _rows(portal) -> dict:
    return {row["ProductConditionId"]: (row["AddToQuantity"], row["MyPrice"]) for row in portal["rows"]}


def _postings(sku: str) -> list:
    conn = db.connect(files.inventory_dir())
    try:
        return db.postings_for_sku(conn, sku)
    finally:
        conn.close()


def _pushed(sku: str) -> int:
    listing = Store().read().inventory.listings.get(sku)
    return 0 if listing is None else listing.pushed


def _typed(sku: str, value) -> None:
    """One corpus answer for `sku`: a typed price, or a dict such as `{"withheld": "keeping"}`."""
    book = corpus.Corpus.read()
    book.answers[sku] = corpus.Answer(value=value)
    book.write()


def _yesterday_at() -> int:
    """Unix seconds of noon UTC on the US Central day before today: that day, whatever the zone."""
    day = _day(1)
    return int(datetime(day.year, day.month, day.day, 18, tzinfo=timezone.utc).timestamp())


def _kept_on_receipt(answer: dict) -> dict:
    """What the status read says the press behind `answer` did to the kept suggestions."""
    stamp = answer["send"]["stamp"]
    receipt = next(send for send in send_routes.do_sends()["sends"] if send["stamp"] == stamp)
    return receipt.get("kept_suggestions") or {}


def check_worklist_carries_live_listings(checks: Checks) -> None:
    """`do_pipeline_worklist` answers `live`: every SKU the newest live export lists, each with its
    asking price, its newest SOLD CARD's day, and the suggestion the engine gives it.

    Three live SKUs, three shapes:
      Articuno   unsold 60 days and 13% over market, so a suggestion down to market. Its
                 `sold_here_at` is a decoy two days old with no sold card behind it: the sale
                 that counts is a sold CARD, so there is none and the suggestion stands.
      Dunsparce  two sold cards, 50 and 10 days ago. The NEWEST one counts: ten days unsold is
                 under the 30-day trigger, so the row stays at its asking price. A sold event two
                 days old is a decoy: the last sale is the card state, never the event log.
      Reverse    live without a card here, first seen 5 days ago, asking at market: at its price.
    """
    checks.note("")
    checks.note("WORKLIST — every live listing, with its asking price, last sale and suggestion")
    with run_folder() as run, isolated_home(run):
        _seed_sync()
        with _case(checks, "worklist: live listings"):
            seam_run(checks, WORKLIST_CARDS + DUNSPARCE_SOLD)
            _sell_card(3, 2, DUNSPARCE_SKU, _noon(_day(50)))
            _sell_card(3, 3, DUNSPARCE_SKU, _noon(_day(10)))
            append_history([{"at": _noon(_day(2)), "event": "sold", "sku": DUNSPARCE_SKU}])
            _write_live(
                "20260201-000000",
                _live_export_priced(
                    {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1},
                    {ARTICUNO_SKU: "25.00", DUNSPARCE_SKU: "2.50", DUNSPARCE_REVERSE_SKU: "2.60"},
                ),
            )
            _seed_readings()
            _set_listing(ARTICUNO_SKU, first_seen_live=_noon(_day(60)), sold_here=2, sold_here_at=_noon(_day(2)))
            _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
            _set_listing(DUNSPARCE_REVERSE_SKU, first_seen_live=_noon(_day(5)))

            sold_dunsparce = [c for c in Store().read().inventory.in_state(master.SOLD) if c.sku == DUNSPARCE_SKU]
            checks.equal(len(sold_dunsparce), 2, "precondition: two Dunsparce copies are sold in state")

            name, live_now = pipeline_routes._newest_live_listing()
            checks.ok(
                name is not None and all(live_now.get(s, (None, 0))[1] for s in (ARTICUNO_SKU, DUNSPARCE_SKU, DUNSPARCE_REVERSE_SKU)),
                "precondition: the newest live export lists all three SKUs live",
                repr(live_now),
            )
            with _network_recorder() as attempts:
                payload = pipeline_routes.do_pipeline_worklist([])
            checks.equal(attempts, [], "the worklist fetches nothing: every live price is read off disk")

            checks.equal(
                _pinned(_live_row(payload, ARTICUNO_SKU)),
                {
                    "asking": "25.00", "last_sold_at": None, "group": "suggested", "price": "22.03",
                    "source": "Suggested", "reason": "unsold 60 days, priced 13% over market",
                },
                "Articuno: the decoy `sold_here_at` is not a sale, so the unsold trigger fires and "
                "the suggestion is market, inside the cap",
            )
            checks.equal(
                _pinned(_live_row(payload, DUNSPARCE_SKU)),
                {
                    "asking": "2.50", "last_sold_at": _day(10).isoformat(), "group": "at_rule",
                    "price": "2.50", "source": "Live", "reason": "",
                },
                "Dunsparce: the NEWEST sold card names the last sale (ten days ago, not fifty, and "
                "not the two-day-old event), so under 30 days unsold it stays at its asking price",
            )
            checks.equal(
                _pinned(_live_row(payload, DUNSPARCE_REVERSE_SKU)),
                {
                    "asking": "2.60", "last_sold_at": None, "group": "at_rule", "price": "2.60",
                    "source": "Live", "reason": "",
                },
                "the live-only reverse is carried too, with no run row under it, at its asking price",
            )

            # A box delete removes a sold card's record and keeps its sale: it is still the last sale.
            capture_server.do_capture(capture_payload(4))
            _sell_card(4, 1, ARTICUNO_SKU, _noon(_day(3)))
            capture_server.do_delete_box(4)
            checks.equal(
                [c.box for c in Store().read().inventory.in_state(master.SOLD) if c.sku == ARTICUNO_SKU], [],
                "precondition: the sold Articuno card went with its box",
            )
            checks.equal(
                _pinned(_live_row(pipeline_routes.do_pipeline_worklist([]), ARTICUNO_SKU)),
                {
                    "asking": "25.00", "last_sold_at": _day(3).isoformat(), "group": "at_rule",
                    "price": "25.00", "source": "Live", "reason": "",
                },
                "a sale in a deleted box is the last sale: sold three days ago, so the card is not called "
                "unsold and no price is suggested on that age",
            )


def check_worklist_without_runs_reads_newest_export(checks: Checks) -> None:
    """With no run on disk the worklist still carries `live`, and the asking price is the NEWER export's.

    Two live exports sit in the folder; the older names 9.00 and the newer 2.50. The row must ask
    2.50, and the read must not reach the network. No reading exists for the SKU, so the row needs
    you, with no suggested price (spec "Needs you": a live listing with no market price).
    """
    checks.note("")
    checks.note("WORKLIST, NO RUNS — the newest live export is the price, read off disk")
    with run_folder() as run, isolated_home(run):
        _write_live("20260102-000000", _live_export_priced({DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: "9.00"}))
        _write_live("20260103-000000", _live_export_priced({DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: "2.50"}))
        with _case(checks, "worklist without runs: newest export"):
            with _network_recorder() as attempts:
                payload = pipeline_routes.do_pipeline_worklist([])
            checks.equal(attempts, [], "no run and no network: the live rows come off disk alone")
            checks.equal(
                _pinned(_live_row(payload, DUNSPARCE_SKU)),
                {
                    "asking": "2.50", "last_sold_at": None, "group": "needs_you", "price": None,
                    "source": "Live", "reason": "no market price",
                },
                "with no send and no market, the live row needs you with no price, and asks the NEWER export's price",
            )


def check_worklist_market_on_listing_day(checks: Checks) -> None:
    """The market on a listing's listing day (`market_listed`) comes from the price archive: the
    `month` bucket that holds `first_seen_live`, else the `quarter` bucket that holds it.

    Three live SKUs, each asking 10.00 and at market 12.00 now (20% up), first seen 5 days ago:
      Articuno   a month bucket for that day at 10.00 AND a quarter bucket at 8.00. The month wins,
                 so the rise reads 20%: "market up 20% since listed", suggested at 12.00.
      Dunsparce  a quarter bucket only, holding that day at 10.00. The fallback reads the same 20%.
      Reverse    a month bucket for a DIFFERENT day (four days ago). No bucket holds the listing
                 day, so the market-moved trigger does not fire: at its asking price.
    """
    checks.note("")
    checks.note("WORKLIST, MARKET ON THE LISTING DAY — the archive's bucket for that day")
    with run_folder() as run, isolated_home(run), _case(checks, "worklist: market on the listing day"):
        day = _day(5)
        before_day = (day - timedelta(days=1)).isoformat()
        _write_live(
            "20260201-000000",
            _live_export_priced(
                {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1},
                {ARTICUNO_SKU: "10.00", DUNSPARCE_SKU: "10.00", DUNSPARCE_REVERSE_SKU: "10.00"},
            ),
        )
        for sku in SEAM_SKUS:
            _set_listing(sku, first_seen_live=_noon(day))
            _market_reading(sku, "12.00", "12.50")
        _bucket(ARTICUNO_SKU, "month", day.isoformat(), "10.00")
        _bucket(ARTICUNO_SKU, "quarter", before_day, "8.00")
        _bucket(DUNSPARCE_SKU, "quarter", before_day, "10.00")
        _bucket(DUNSPARCE_REVERSE_SKU, "month", _day(4).isoformat(), "10.00")
        archived = sorted(
            (b.sku, b.range, b.start, b.market) for sku in SEAM_SKUS for b in Store().read().archive.for_sku(sku)
        )
        checks.equal(archived, sorted([
            (ARTICUNO_SKU, "month", day.isoformat(), "10.00"),
            (ARTICUNO_SKU, "quarter", before_day, "8.00"),
            (DUNSPARCE_SKU, "quarter", before_day, "10.00"),
            (DUNSPARCE_REVERSE_SKU, "month", _day(4).isoformat(), "10.00"),
        ]), "precondition: the four archived buckets are in the store")

        with _network_recorder() as attempts:
            payload = pipeline_routes.do_pipeline_worklist([])
        checks.equal(attempts, [], "the listing-day market is read off the archive: no network")

        rose = {
            "asking": "10.00", "last_sold_at": None, "group": "suggested", "price": "12.00",
            "source": "Suggested", "reason": "market up 20% since listed",
        }
        checks.equal(
            _pinned(_live_row(payload, ARTICUNO_SKU)), rose,
            "Articuno: the month bucket holding the listing day names its 10.00, so the rise is "
            "20%, not the quarter's 50%",
        )
        checks.equal(
            _pinned(_live_row(payload, DUNSPARCE_SKU)), rose,
            "Dunsparce: with no month bucket, the quarter bucket that holds the listing day "
            "names its 10.00, so the rise is 20%",
        )
        checks.equal(
            _pinned(_live_row(payload, DUNSPARCE_REVERSE_SKU)),
            {
                "asking": "10.00", "last_sold_at": None, "group": "at_rule", "price": "10.00",
                "source": "Live", "reason": "",
            },
            "Reverse: a bucket for another day is not the listing day's market, so the "
            "market-moved trigger does not fire",
        )


def _one_copy_live(checks: Checks, portal, *, prices: Optional[Dict[str, str]] = None) -> object:
    """Articuno sent once, then live at 22.03 with Dunsparce live beside it. `prices` overrides a
    live price by SKU. Returns the run. The shared step for the send cases: each case then names
    its own prices."""
    run_dir, _ = seam_run(checks, WORKLIST_CARDS)
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
    send_routes.do_send({"runs": [run_dir.name], "confirm": True})
    named = {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.50", **(prices or {})}
    portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, named)
    portal["rows"].clear()
    return run_dir


def check_send_takes_suggestions_with_no_run(checks: Checks) -> None:
    """A send naming only prices, `runs: []`, takes two kept suggestions as price-only rows: one
    down (Dunsparce 2.50 to 2.06, 18%) and one up (Articuno 22.03 to 24.00, 9%). Both are inside
    the 25% cap, and both are what the server rebuilds from the market. Each row posts with source
    "suggested" and the price it replaced.
    """
    checks.note("")
    checks.note("SEND, PRICES ONLY — kept suggestions ride with no run named")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: suggestions with no runs"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            checks.equal(_pushed(ARTICUNO_SKU), 1, "precondition: Articuno's one copy is live (pushed 1)")
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [
                    {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
                    {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
                ],
            }))
            checks.equal(
                outcome[0] if outcome[0] == "refused" else "answered",
                "answered",
                f"a prices-only send is answered, not refused (got {outcome[1] if outcome[0] == 'refused' else ''})",
            )
            if outcome[0] == "answered":
                sent = outcome[1]["send"]
                checks.equal(
                    _rows(portal),
                    {DUNSPARCE_SKU: ("0", "2.06"), ARTICUNO_SKU: ("0", "24.00")},
                    "each suggestion goes to TCGplayer as a price-only row: Add to Quantity 0, at its price",
                )
                checks.equal(
                    [(p["price"], p["replaced"], p["source"]) for p in _postings(DUNSPARCE_SKU)],
                    [("2.06", "2.50", "suggested")],
                    "the Dunsparce posting is source \"suggested\" and names the 2.50 it replaced",
                )
                checks.equal(
                    [(p["price"], p["replaced"], p["source"]) for p in _postings(ARTICUNO_SKU)],
                    [("22.03", None, "emit"), ("24.00", "22.03", "suggested")],
                    "the Articuno postings are the setup send's 22.03, then a source \"suggested\" "
                    "posting that names the 22.03 it replaced",
                )
                checks.equal((_pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU)), (1, 0),
                             "a price-only row counts no copy")
                checks.equal((sent["copies"], sent["prices"]), (0, 2),
                             "the receipt names no copy and two price changes")


def check_send_suggestion_beside_typed_price(checks: Checks) -> None:
    """One press, one typed price and one suggestion, with a run named. The typed price keeps its
    own source ("emit-price"); the suggestion posts as "suggested". The source belongs to the row,
    so a build cannot rename every posting to one word.
    """
    checks.note("")
    checks.note("SEND, MIXED — a typed price and a suggestion in one press keep their own sources")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: typed beside suggested"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(ARTICUNO_SKU, "30.00")
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [run_dir.name],
                "confirm": True,
                "prices": [
                    {"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"},
                    {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
                ],
            }))
            checks.equal(
                outcome[0] if outcome[0] == "refused" else "answered",
                "answered",
                f"the mixed press is answered (got {outcome[1] if outcome[0] == 'refused' else ''})",
            )
            if outcome[0] == "answered":
                checks.equal(
                    _rows(portal),
                    {ARTICUNO_SKU: ("0", "30.00"), DUNSPARCE_SKU: ("0", "2.06")},
                    "both price-only rows go out in the one press",
                )
                checks.equal(
                    [(p["price"], p["replaced"], p["source"]) for p in _postings(ARTICUNO_SKU)],
                    [("22.03", None, "emit"), ("30.00", "22.03", "emit-price")],
                    "the typed price keeps source \"emit-price\", after the setup send's 22.03",
                )
                checks.equal(
                    [(p["price"], p["replaced"], p["source"]) for p in _postings(DUNSPARCE_SKU)],
                    [("2.06", "2.50", "suggested")],
                    "the suggestion posts as \"suggested\"",
                )

    # A SEND USES ONLY A PRICE THE SCREEN SHOWED. The screen read the prices, then another device saved one.
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: the prices moved since the screen read them"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            read = pipeline_routes._corpus_revision()
            _typed(ARTICUNO_SKU, "1.23")
            body = {"runs": [run_dir.name], "confirm": True, "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}]}
            before = _postings(ARTICUNO_SKU)
            with mock.patch.object(pipeline_routes, "refresh_before_send", wraps=pipeline_routes.refresh_before_send) as refresh:
                outcome = _outcome(lambda: send_routes.do_send({**body, "revision": read}))
                checks.equal(outcome, ("refused", "corpus_moved"), "a send on prices saved elsewhere since the read is refused corpus_moved")
                checks.equal(refresh.call_count, 0, "and it is refused before the prices are refreshed, which can write the file itself")
            checks.equal((_rows(portal), _postings(ARTICUNO_SKU)), ({}, before), "nothing goes to TCGplayer and nothing is recorded")
            outcome = _outcome(lambda: send_routes.do_send({**body, "revision": pipeline_routes._corpus_revision()}))
            checks.equal(outcome[0], "answered", "control: the same press on the revision the file has now is answered")

    # A SAVE THAT LANDS DURING THE PRESS: the revision holds when the press starts, and another device saves before
    # `emit` reads the prices. The control is a join's empty seed, which sets nothing.
    real_refresh = pipeline_routes.refresh_before_send

    def saving(sku: str, value, channel: str):
        def during(*args, **kwargs):
            answer = real_refresh(*args, **kwargs)
            book = corpus.Corpus.read()
            book.answers[sku] = corpus.Answer(value=value, channel=channel)
            book.write()
            return answer

        return during

    for label, runs_count in (("no run", 0), ("one run", 1), ("two runs", 2)):
        for saved, during, moved in (
            ("another price", saving(ARTICUNO_SKU, "1.23", "price"), True),
            ("an empty seed", saving("9999999", None, "unknown"), False),
        ):
            with run_folder() as run, isolated_home(run), send_portal() as portal:
                _seed_sync()
                with _case(checks, f"send: {saved} saved during the press, {label}"):
                    if runs_count:
                        body = _adding_send(_adding_world(checks, portal, runs_count=runs_count), "2.06")
                    else:
                        _one_copy_live(checks, portal)
                        body = {"runs": [], "confirm": True,
                                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}]}
                    _seed_send_suggestions()
                    body["revision"] = pipeline_routes._corpus_revision()
                    before = _postings(DUNSPARCE_SKU)
                    with mock.patch.object(pipeline_routes, "refresh_before_send", side_effect=during) as refresh:
                        outcome = _outcome(lambda body=body: send_routes.do_send(body), any_error=True)
                    checks.equal(refresh.call_count, 1, f"{label}, {saved}: precondition: the save landed after the first check")
                    if moved:
                        checks.ok(outcome[0] == "refused" and outcome[1].startswith("corpus_moved"),
                                  f"{label}: a price saved during the press is refused corpus_moved", f"got {outcome}")
                        checks.equal((_rows(portal), _postings(DUNSPARCE_SKU)), ({}, before),
                                     f"{label}: and nothing goes to TCGplayer or is recorded")
                    else:
                        checks.ok(outcome[0] == "answered", f"{label}: an empty seed is not a save, so the send goes",
                                  f"got {outcome}")


def _past_cap_world(checks: Checks, portal) -> None:
    """Dunsparce live at 3.00, unsold 60 days, with a market of 2.06. The engine's own suggestion is 2.06: 31% from the live
    price, past the 25% cap. The shared step for every past-the-cap case."""
    _one_copy_live(checks, portal, prices={DUNSPARCE_SKU: "3.00"})
    _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
    _market_reading(DUNSPARCE_SKU, "2.06", "2.40")


def _past_cap_row(**fields) -> dict:
    """The one kept past-cap suggestion `_past_cap_world` rebuilds. `fields` adds to the row, such as `ticked`."""
    return {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "3.00", "source": "suggested", **fields}


def check_send_refuses_suggestion_past_cap(checks: Checks) -> None:
    """The engine's own suggestion for Dunsparce is 2.06 (unsold 60 days), and TCGplayer now shows
    3.00. That is 31% from the live price, past the 25% cap. The client names the same 2.06, so the
    server's rebuild agrees with it and refuses by name. No row reaches TCGplayer and no posting is
    written.
    """
    checks.note("")
    checks.note("SEND, PAST THE CAP — the server's own suggestion beyond the cap is refused, and nothing is sent")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: suggestion past cap"):
            _past_cap_world(checks, portal)
            refused = {}

            def past_cap():
                try:
                    return send_routes.do_send({"runs": [], "confirm": True, "prices": [_past_cap_row()]})
                except pipeline_routes.PipelineRefusal as caught:
                    refused.update(caught.data or {})
                    raise

            outcome = _outcome(past_cap)
            checks.equal(outcome, ("refused", "suggestion_past_cap"),
                         "a suggestion past the cap is refused as suggestion_past_cap")
            open_words = str(refused.get("sentence") or "")
            checks.ok("Dunsparce" in open_words, "the line in the open names the card past the limit", open_words)
            checks.ok(re.search(r"(?i)\btick|read the prices|price it|type a", open_words) is not None,
                      "and it says what to do next", open_words)
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")

    # A TICK EXEMPTS ONLY A KEPT SUGGESTION, and a new read keeps a typed price: a typed one has to change.
    typed = {"sku": ARTICUNO_SKU, "price": "40.00", "was": "22.03", "ticked": True}
    for label, rows, step in (
        ("typed price", [typed], "Type a price within 25% of what TCGplayer shows, then press again."),
        ("a typed and a suggested price", [typed, _past_cap_row()],
         "Tick each suggested row to send its price, and type each other price within 25% of what TCGplayer shows."),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: past the cap, {label}"):
                _past_cap_world(checks, portal)
                _market_reading(ARTICUNO_SKU, "22.03", "22.98")
                _typed(ARTICUNO_SKU, "40.00")
                named = []
                try:
                    send_routes.do_send({"runs": [], "confirm": True, "prices": rows})
                    said = "<answered>"
                except pipeline_routes.PipelineRefusal as caught:
                    said = str((caught.data or {}).get("sentence") or caught)
                    named = [str(note.get("name")) for note in (caught.data or {}).get("refused") or []]
                checks.ok(said.endswith(step), f"{label}: the line in the open gives the step that works", said)
                if len(rows) == 2:
                    checks.ok(len(named) == 2 and said.startswith(f"{named[0]}; {named[1]} move "),
                              f"{label}: a semicolon sets the two card names apart", said)

    # SOME NAMES HOLD A COMMA, so a comma-joined list of them reads as more cards than it names.
    cards = ["Lecturing Yordle", "Malzahar, Fanatic", "Machine Evangel", "Yasuo, Unforgiven", "Risky Ruins",
             "Spinning Axe", "Neeko"]
    checks.equal(send_routes._named_cards([{"name": name} for name in cards]),
                 "Lecturing Yordle; Malzahar, Fanatic; Machine Evangel; Yasuo, Unforgiven; Risky Ruins; and 2 more",
                 "a name that holds a comma stays one card, and the count of the rest stands apart")


def check_send_past_cap_needs_a_tick(checks: Checks) -> None:
    """A bigger move shows apart and needs a tick (`docs/specs/pricing-suggest.md`, the cap row). The server accepts a
    past-cap suggestion only when the send marks THAT row `"ticked": true`; the field is a boolean on the row. Three presses,
    each its own case, on the world `check_send_refuses_suggestion_past_cap` builds:

      Ticked     `ticked: true`, with the owner's tick kept in Needs you at 2.06 (the server's kept tick is what exempts
                 the row; the flag alone is refused, see `pricing_ticks.check_send_ticked_flag_needs_a_kept_tick`).
                 The 2.06 goes to TCGplayer as a price-only row, posted "suggested", replacing 3.00.
      Not ticked `ticked: false`, or no `ticked` at all, or a truthy value that is not a boolean: refused
                 `suggestion_past_cap`. No row reaches TCGplayer and no posting is written.
      One tick   two past-cap rows, one ticked: the tick frees its own row alone. The refusal names the other row only.
    """
    checks.note("")
    checks.note("SEND, PAST THE CAP, TICKED — a past-cap suggestion rides only when its own row is ticked")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: ticked past-cap suggestion"):
            _past_cap_world(checks, portal)
            pipeline_routes.do_pricing_ticks({"ticks": {DUNSPARCE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": "needs_you"}}})
            outcome = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": [_past_cap_row(ticked=True)]}))
            checks.equal(
                outcome[0] if outcome[0] == "refused" else "answered",
                "answered",
                f"a ticked past-cap suggestion is answered, not refused (got {outcome[1] if outcome[0] == 'refused' else ''})",
            )
            if outcome[0] == "answered":
                checks.equal(_rows(portal), {DUNSPARCE_SKU: ("0", "2.06")},
                             "it goes to TCGplayer as a price-only row: Add to Quantity 0, at its price")
                checks.equal(
                    [(p["price"], p["replaced"], p["source"]) for p in _postings(DUNSPARCE_SKU)],
                    [("2.06", "3.00", "suggested")],
                    "and posts as \"suggested\", naming the 3.00 it replaced",
                )

    # `refusals` holds the codes a build may answer with. A tick that is not a boolean may be refused as a malformed price
    # (`prices_invalid`) rather than as past the cap; it may never send.
    for label, fields, refusals in (
        ("ticked false", {"ticked": False}, ("suggestion_past_cap",)),
        ("ticked absent", {}, ("suggestion_past_cap",)),
        ("ticked is the text \"true\"", {"ticked": "true"}, ("suggestion_past_cap", "prices_invalid")),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: past-cap suggestion, {label}"):
                _past_cap_world(checks, portal)
                outcome = _outcome(lambda fields=fields: send_routes.do_send({"runs": [], "confirm": True, "prices": [_past_cap_row(**fields)]}))
                checks.ok(
                    outcome[0] == "refused" and outcome[1] in refusals,
                    f"{label}: refused as {' or '.join(refusals)}",
                    f"answered: {outcome}",
                )
                checks.equal(_rows(portal), {}, f"{label}: TCGplayer receives no row")
                checks.equal(_postings(DUNSPARCE_SKU), [], f"{label}: no posting is written")

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: two past-cap suggestions, one ticked"):
            _past_cap_world(checks, portal)
            # The reverse holofoil is live at 4.00 beside it, unsold 60 days, market 2.60: a second suggestion 35% below its price.
            portal["live"] = _live_export_priced(
                {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1},
                {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "4.00"},
            )
            _set_listing(DUNSPARCE_REVERSE_SKU, first_seen_live=_noon(_day(60)))
            _market_reading(DUNSPARCE_REVERSE_SKU, "2.60", "2.90")
            pipeline_routes.do_pricing_ticks({"ticks": {DUNSPARCE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": "needs_you"}}})
            try:
                send_routes.do_send({
                    "runs": [],
                    "confirm": True,
                    "prices": [
                        _past_cap_row(ticked=True),
                        {"sku": DUNSPARCE_REVERSE_SKU, "price": "2.60", "was": "4.00", "source": "suggested"},
                    ],
                })
                refused = None
            except pipeline_routes.PipelineRefusal as caught:
                refused = (caught.code, [note["sku"] for note in (caught.data or {}).get("refused") or []])
            checks.equal(refused, ("suggestion_past_cap", [DUNSPARCE_REVERSE_SKU]),
                         "the unticked row is refused by name and the ticked row is not named")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row, ticked or not")
            checks.equal((_postings(DUNSPARCE_SKU), _postings(DUNSPARCE_REVERSE_SKU)), ([], []), "and no posting is written")


def check_send_suggestion_changed(checks: Checks) -> None:
    """The server never trusts the client's price. Two shapes, each its own press:

      Changed    the engine's own suggestion for Dunsparce is 2.06. The client names 2.20: inside the
                 cap, so the cap check alone would let it through, but not the price the server
                 rebuilds. Refused suggestion_changed.
      Gone       the engine has no market for Dunsparce, so it gives no suggestion. The client still
                 names 4.00. The server rebuilds nothing to confirm, so the named price is refused
                 suggestion_changed, not suggestion_past_cap.

    Each refusal reaches no row at TCGplayer and writes no posting. Both are presses left with nothing
    else to send; a drift inside `sendguard.drift_allowed` is sent, not refused (`check_send_suggestion_drift`).
    """
    checks.note("")
    checks.note("SEND, CHANGED — a named suggestion the server does not rebuild, with nothing else to send, is refused")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: named price differs from the server's suggestion"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.20", "was": "2.50", "source": "suggested"}],
            }))
            checks.equal(outcome, ("refused", "suggestion_changed"),
                         "a named price the server's rebuild does not give is refused suggestion_changed")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: no server suggestion to confirm"):
            _one_copy_live(checks, portal)
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "4.00", "was": "2.50", "source": "suggested"}],
            }))
            checks.equal(outcome, ("refused", "suggestion_changed"),
                         "with no suggestion for the SKU, a named 4.00 is refused suggestion_changed, "
                         "not suggestion_past_cap")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")


RIFTBOUND_PRODUCT_LINE = "Riftbound League of Legends Trading Card Game"


def _live_product_line(run, portal, sku: str, product_line: str) -> None:
    """Rewrite one live row's `Product Line` cell in the export the portal serves, so that row is in a
    game no run of the send files. The real CSV reader and writer, in the case's own run folder."""
    path = run / "live.csv"
    path.write_bytes(portal["live"])
    source = tcgcsv.read_export(path)
    rows = [{**row, "Product Line": product_line} if tcgcsv.sku_cell(row) == sku else row for row in source.rows]
    tcgcsv.write_csv(path, source.header, rows)
    portal["live"] = path.read_bytes()


def check_send_suggestion_drift(checks: Checks) -> None:
    """A kept suggestion's price may drift between the draw and the press by the larger of 5% of the
    drawn price and 5 cents (`sendguard.drift_allowed`). Inside that, the press sends the FRESH price
    and names the row under `moved`. Past it, the row is left out and named under `left_out`, and the
    rest of the press still goes.
    """
    checks.note("")
    checks.note("SEND, DRIFT — cents of drift go at the fresh price; a bigger change leaves only that SKU out")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: Dunsparce drawn at 2.08, rebuilt 2.06"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.08", "was": "2.50", "source": "suggested"}],
            }))
            checks.ok(outcome[0] == "answered", "two cents of drift is answered", f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                checks.equal(_rows(portal), {DUNSPARCE_SKU: ("0", "2.06")}, "the row goes at the fresh 2.06")
                checks.equal([(m["sku"], m["was"], m["price"]) for m in outcome[1].get("moved") or []],
                             [(DUNSPARCE_SKU, "2.08", "2.06")], "named under `moved`")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: one suggestion changed past the drift, one holds"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [
                    {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
                    {"sku": ARTICUNO_SKU, "price": "26.00", "was": "22.03", "source": "suggested"},
                ],
            }))
            checks.ok(outcome[0] == "answered", "the press is answered, with Dunsparce still in it",
                      f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                checks.equal(_rows(portal), {DUNSPARCE_SKU: ("0", "2.06")}, "only Dunsparce goes")
                checks.equal([m["sku"] for m in outcome[1].get("left_out") or []], [ARTICUNO_SKU],
                             "Articuno is named under `left_out`")
                checks.equal([p["source"] for p in _postings(ARTICUNO_SKU)], ["emit"],
                             "no suggested posting for Articuno")
                checks.equal([m["sku"] for m in _kept_on_receipt(outcome[1]).get("left_out") or []], [ARTICUNO_SKU],
                             "the receipt names Articuno under `kept_suggestions.left_out`")


def check_send_suggestion_drift_live_moved(checks: Checks) -> None:
    """A kept suggestion that drifted inside `sendguard.drift_allowed`, and whose live TCGplayer price
    moved since the screen drew it (`live_moved`), is LEFT OUT and named under `prices_left`. It is not
    listed under `moved`: `moved` says the card went at a fresh price, and it did not. The rest of the
    press goes (D273).
    """
    checks.note("")
    checks.note("SEND, DRIFT AND LIVE MOVED — a drifted suggestion TCGplayer also moved is left out, not listed under moved")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: Dunsparce drifted and its live price moved; Articuno holds"):
            _one_copy_live(checks, portal, prices={DUNSPARCE_SKU: "2.30"})
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [
                    {"sku": DUNSPARCE_SKU, "price": "2.08", "was": "2.50", "source": "suggested"},
                    {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
                ],
            }))
            checks.ok(outcome[0] == "answered", "the press is answered, with Articuno still in it",
                      f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                checks.equal([m["sku"] for m in outcome[1].get("moved") or []], [],
                             "Dunsparce is not listed under `moved`")
                checks.equal(
                    [(n["sku"], n["why"], n["live"], n["shown"]) for n in (outcome[1].get("send") or {}).get("prices_left") or []],
                    [(DUNSPARCE_SKU, "live_moved", "2.30", "2.50")],
                    "and it is named under `prices_left`, with TCGplayer's figure and the one the screen drew",
                )
                checks.equal(_rows(portal), {ARTICUNO_SKU: ("0", "24.00")}, "only Articuno goes")
                checks.equal([m["sku"] for m in _kept_on_receipt(outcome[1]).get("moved") or []], [],
                             "the receipt does not list Dunsparce under `kept_suggestions.moved`")


def _held_tick(sku: str, price: str, asking: str) -> None:
    """The owner's kept tick on a suggestion `sku` at `price`, pressed in the Suggested group, the group a
    suggestion row sits in (`pipeline/worklist.py:with_ticks` holds a tick only in its own group), against `asking`,
    the price the screen showed."""
    with files.exclusive(files.inventory_dir()):
        corpus.change_ticks({sku: {"price": price, "asking": asking, "on": True, "group": "suggested"}})


def check_send_live_moved_note_source_and_tick(checks: Checks) -> None:
    """A kept suggestion that TCGplayer's live price moved is left out and named under `prices_left`
    with `source: suggested`, so its resend keeps the cap check. The note carries `ticked: True` only
    where the server holds the owner's tick (`send_routes._write_and_send`). A resend from that note,
    after TCGplayer moved again past the cap, is refused `suggestion_past_cap` when no tick holds.
    """
    checks.note("")
    checks.note("SEND, LIVE MOVED NOTE — a left-out suggestion names its source and the tick the server holds")
    for label, held in (("no tick held", False), ("tick held", True)):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: Dunsparce left out, {label}"):
                _one_copy_live(checks, portal, prices={DUNSPARCE_SKU: "2.40"})
                _seed_send_suggestions()
                if held:
                    _held_tick(DUNSPARCE_SKU, "2.06", "2.50")
                outcome = _outcome(lambda: send_routes.do_send({
                    "runs": [],
                    "confirm": True,
                    "prices": [
                        {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested", "ticked": True},
                        {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
                    ],
                }))
                checks.ok(outcome[0] == "answered", "the press is answered, with Articuno still in it",
                          f"refused: {outcome[1]}")
                if outcome[0] != "answered":
                    continue
                note = next(iter((outcome[1].get("send") or {}).get("prices_left") or []), {})
                checks.equal(
                    (note.get("sku"), note.get("why"), note.get("source"), note.get("ticked", "<absent>")),
                    (DUNSPARCE_SKU, "live_moved", "suggested", True if held else "<absent>"),
                    "the note names the card as live_moved, as a suggestion, and ticked only where the tick holds",
                )
                if held:
                    continue
                # TCGplayer moves again: the resend is the note's own price, against the newer live figure.
                portal["live"] = _live_export_priced(
                    {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.80"},
                )
                portal["rows"].clear()
                resend = {
                    "runs": [],
                    "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": note.get("live"), "source": "suggested"}],
                }
                resent = _outcome(lambda payload=resend: send_routes.do_send(payload))
                checks.equal(resent, ("refused", "suggestion_past_cap"),
                             "a resend past the cap, with no tick held, is refused by the server")
                checks.equal(_rows(portal), {}, "and TCGplayer receives no row")


def check_send_suggestion_other_game(checks: Checks) -> None:
    """A kept suggestion whose live row is in a game no run of the send files still rides the send as
    a price-only row, filed under its own game (`cmd_emit._suggested_rows`). The press is answered; it
    is not refused "not in a game this send files"."""
    checks.note("")
    checks.note("SEND, OTHER GAME — a kept suggestion in a game the run does not file still goes")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send with a run: the suggestion's live row is a Riftbound row"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, RIFTBOUND_PRODUCT_LINE)
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [run_dir.name],
                "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
            }), any_error=True)
            checks.ok(outcome[0] == "answered", "the send is answered, not refused", f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                checks.equal(_rows(portal).get(DUNSPARCE_SKU), ("0", "2.06"), "goes as a price-only row")


def check_download_split_other_game(checks: Checks) -> None:
    """A download with `split_threshold` files a kept suggestion in a game no run of the send files
    under that game's own listed file (`runs.import_listed_name`). Dunsparce is in it once, at Add to
    Quantity 0 and price 2.06."""
    checks.note("")
    checks.note("DOWNLOAD, SPLIT, OTHER GAME — a download files a kept suggestion in its own game's listed file")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "download --split-threshold: Riftbound suggestion"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, RIFTBOUND_PRODUCT_LINE)
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [run_dir.name],
                "download": True,
                "split_threshold": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
            }), any_error=True)
            checks.ok(outcome[0] == "answered", "the download is answered, not refused", f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                send = outcome[1]["send"]
                listed = runs.import_listed_name("riftbound")
                checks.ok(listed in send["files"], "the download writes the Riftbound listed file",
                          f"files written: {send['files']!r}")
                if listed in send["files"]:
                    body = send_routes.do_send_file(send["stamp"], listed).decode("utf-8")
                    held = [(row["Add to Quantity"], row["TCG Marketplace Price"])
                            for row in csv.DictReader(io.StringIO(body)) if tcgcsv.sku_cell(row) == DUNSPARCE_SKU]
                    checks.equal(held, [("0", "2.06")],
                                 "and that file holds Dunsparce once: Add to Quantity 0, at 2.06")


def check_send_past_cap_on_sent_price(checks: Checks) -> None:
    """The cap is measured on the price the press SENDS, after a drift re-price. Dunsparce is live at
    10.00 and drawn at 7.60; the server's fresh suggestion is 7.45. The drift (0.15) is inside
    `sendguard.drift_allowed`, so the press would send 7.45. The drawn 7.60 is 24% from 10.00, inside
    the 25% cap; the sent 7.45 is 25.5%, past it. The press is refused `suggestion_past_cap`, naming the
    7.45, and no row is written.
    """
    checks.note("")
    checks.note("SEND, PAST THE CAP AFTER DRIFT — the cap is measured on the price the press sends")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: drawn inside the cap, the sent price past it"):
            _one_copy_live(checks, portal, prices={DUNSPARCE_SKU: "10.00"})
            _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
            _market_reading(DUNSPARCE_SKU, "7.45", "7.90")
            try:
                send_routes.do_send({
                    "runs": [],
                    "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": "7.60", "was": "10.00", "source": "suggested"}],
                })
                outcome = ("answered", [])
            except pipeline_routes.PipelineRefusal as caught:
                outcome = (caught.code, [row["price"] for row in (caught.data or {}).get("refused") or []])
            checks.equal(outcome[0], "suggestion_past_cap", "the press is refused suggestion_past_cap")
            checks.equal(outcome[1], ["7.45"],
                         "and the refusal measures the 7.45 the press would send, not the drawn 7.60")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")


def _live_columns(run, portal, columns) -> None:
    """Rewrite the live export the portal serves with these columns: a column the file header lacks is
    dropped from each row, a column it does not have is added empty. The real CSV reader and writer, in
    the case's own run folder."""
    path = run / "live.csv"
    path.write_bytes(portal["live"])
    source = tcgcsv.read_export(path)
    rows = [{column: row.get(column, "") for column in columns} for row in source.rows]
    tcgcsv.write_csv(path, columns, rows)
    portal["live"] = path.read_bytes()


def check_send_held_drift_names_held(checks: Checks) -> None:
    """A kept suggestion that drifted within tolerance on a SKU that is live and held is named under
    `held`, never `moved`: its suggested price is not in the file. A second, non-held SKU drifted in the
    same press still goes at its fresh price and is named under `moved`.
    """
    checks.note("")
    checks.note("SEND, HELD AND DRIFTED — a held suggestion is named under `held`, not `moved`")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: a held drifted suggestion beside a drifted one"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(DUNSPARCE_SKU, {"withheld": "keeping"})
            try:
                outcome = ("answered", send_routes.do_send({
                    "runs": [run_dir.name],
                    "confirm": True,
                    "prices": [
                        {"sku": DUNSPARCE_SKU, "price": "2.08", "was": "2.50", "source": "suggested"},
                        {"sku": ARTICUNO_SKU, "price": "23.98", "was": "22.03", "source": "suggested"},
                    ],
                }))
            except pipeline_routes.PipelineRefusal as caught:
                outcome = ("refused", f"{caught.code}: {caught}")
            checks.ok(outcome[0] == "answered", "the press is answered, not refused", f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                answer = outcome[1]
                checks.ok(str(DUNSPARCE_SKU) in json.dumps(answer.get("held"), sort_keys=True),
                          "the answer names Dunsparce under its top-level `held` key", repr(answer.get("held")))
                checks.equal([m["sku"] for m in answer.get("moved") or []], [ARTICUNO_SKU],
                             "`moved` names only Articuno, the non-held drift")
                checks.equal(_rows(portal).get(ARTICUNO_SKU), ("0", "24.00"),
                             "and Articuno goes at its fresh 24.00")
                kept = _kept_on_receipt(answer)
                checks.ok(str(DUNSPARCE_SKU) in json.dumps(kept.get("held"), sort_keys=True),
                          "the receipt names Dunsparce under `kept_suggestions.held`", repr(kept))
                checks.equal([m["sku"] for m in kept.get("moved") or []], [ARTICUNO_SKU],
                             "the receipt's `kept_suggestions.moved` names only Articuno")


def check_emit_suggestion_columns_differ(checks: Checks) -> None:
    """A kept suggestion's live row must carry the columns of the file it is written with (`cmd_emit._odd_columns`). A live
    export with Photo URL dropped and Extra Note added leaves every such price out, named (`no_file`), and the rest goes.

      One     one run named and nothing else to send. The row is in Riftbound, a game no run of the send files, so it is
              written with the sent game's header. Refused `not_sendable`, naming the card and the next step.
      Several no run named, so the file takes the canonical header. Both prices are counted and named in the refusal.
      Both    one run named, Dunsparce's row in a Product Line Banchi files no game for and Articuno's row in the run's
              game. Each cause is said.

    Every refusal carries the SKUs with no file as data (`no_file`), which is all the screen takes off its counts, and
    in `no_game` the ones among them with no game, so each list that names a card says its own cause.
      Rest    a run with a new copy beside two kept suggestions. The copy goes, both prices are left out on the receipt.

    The same columns in another order files the row.
    """
    checks.note("")
    checks.note("EMIT, COLUMNS — a price with no file stays behind, named, and the rest goes")
    odd = [column for column in tcgcsv.CANONICAL_HEADER if column != "Photo URL"] + ["Extra Note"]
    dunsparce = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}
    articuno = {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"}
    for label, runs_named, prices, line, gameless, parts in (
        ("one price, one run", True, [dunsparce], RIFTBOUND_PRODUCT_LINE, [], ("1 new price cannot go", "Dunsparce")),
        ("several prices, no run", False, [dunsparce, articuno], None, [],
         ("2 new prices cannot go", "Dunsparce", "Articuno")),
        ("one price of each cause, one run", True, [dunsparce, articuno], "Magic", [DUNSPARCE_SKU],
         ("TCGplayer's file for that card does not match the file Banchi writes (Articuno",
          "Banchi files no game for that card (Dunsparce")),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"emit: live columns differ, {label}"):
                run_dir = _one_copy_live(checks, portal)
                _seed_send_suggestions()
                if line:
                    _live_product_line(run, portal, DUNSPARCE_SKU, line)
                _live_columns(run, portal, odd)
                before = (_postings(DUNSPARCE_SKU), _postings(ARTICUNO_SKU))
                try:
                    send_routes.do_send({"runs": [run_dir.name] if runs_named else [], "confirm": True, "prices": prices})
                    code, said, data = "answered", "", {}
                except pipeline_routes.PipelineRefusal as caught:
                    code, said, data = caught.code, str(caught), caught.data or {}
                checks.equal(code, "not_sendable", f"{label}: with nothing else to send, the press is refused. Said: {said}")
                checks.equal(sorted(data.get("no_file") or []), sorted(price["sku"] for price in prices),
                             f"{label}: and it names by SKU exactly the prices with no file")
                checks.equal(sorted(data.get("no_game") or []), gameless,
                             f"{label}: and by SKU exactly the ones with no game")
                checks.equal([part for part in (*parts, "at TCGplayer") if part not in said], [],
                             f"{label}: the count, each card, its cause and the next step are said. Said: {said}")
                checks.equal(_rows(portal), {}, f"{label}: TCGplayer receives no row")
                checks.equal((_postings(DUNSPARCE_SKU), _postings(ARTICUNO_SKU)), before,
                             f"{label}: and no posting is written")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "emit: live columns differ, the rest goes"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            second, _ = seam_run(checks, [(4, 1, "Dunsparce", "120", "reverse_holo")])
            portal["live"] = _live_export_priced(
                {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 0},
                {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.50"},
            )
            _live_columns(run, portal, odd)
            try:
                sent = send_routes.do_send({"runs": [second.directory.name], "confirm": True,
                                            "prices": [dunsparce, articuno]})["send"]
            except pipeline_routes.PipelineRefusal as caught:
                sent = {}
                checks.ok(False, "the press with a new copy is answered", f"refused: {caught.code}: {caught}")
            checks.equal(list(_rows(portal)), [DUNSPARCE_REVERSE_SKU], "the new copy alone goes to TCGplayer")
            checks.equal((sent.get("copies"), sent.get("prices")), (1, 0), "the receipt counts one copy and no price")
            checks.equal(
                sorted((note["sku"], note["why"]) for note in sent.get("prices_left") or []),
                sorted([(DUNSPARCE_SKU, "no_file"), (ARTICUNO_SKU, "no_file")]),
                "and it names both prices it left out, as having no file",
            )
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "emit: the same columns in another order files the row"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, RIFTBOUND_PRODUCT_LINE)
            _live_columns(run, portal, list(reversed(tcgcsv.CANONICAL_HEADER)))
            try:
                outcome = ("answered", send_routes.do_send({
                    "runs": [run_dir.name],
                    "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
                }))
            except pipeline_routes.PipelineRefusal as caught:
                outcome = ("refused", f"{caught.code}: {caught}")
            checks.ok(outcome[0] == "answered", "the reordered columns are answered, not refused",
                      f"refused: {outcome[1]}")
            if outcome[0] == "answered":
                checks.equal(_rows(portal).get(DUNSPARCE_SKU), ("0", "2.06"),
                             "and the row files at 2.06, Add to Quantity 0")


def check_send_refused_price_says_card_cause_and_step(checks: Checks) -> None:
    """Each kind of refused price answers with the card, the cause and the next step in the open (`data.sentence`, or
    the message of a `not_sendable`), and keeps reason codes and a SKU with no card name out of it."""
    checks.note("")
    checks.note("SEND, A REFUSED PRICE — the card, why, and what to do")
    articuno = f"Articuno - 161/159 ({ARTICUNO_SKU})"
    for label, runless, sku, price, was, floor, parts in (
        ("not saved", False, ARTICUNO_SKU, "23.00", "22.03", None,
         (articuno, "the price saved for it is not the $23.00 on this list", "Reload the list")),
        ("under the floor", False, ARTICUNO_SKU, "22.50", "22.03", "25.00",
         (articuno, "$22.50 is under your floor of $25.00", "Type a price of $25.00 or more")),
        ("under the floor, no run", True, ARTICUNO_SKU, "22.50", "22.03", "25.00",
         (articuno, "$22.50 is under your floor of $25.00", "Type a price of $25.00 or more")),
        # A SKU TCGplayer does not list: a live listing outside the open batch is priced by the send.
        ("not in this send", False, "999999999", "2.60", "2.50", None,
         ("One card on this list", "this send does not price that card", "Reload the list")),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send, refused price: {label}"):
                run_dir = _one_copy_live(checks, portal)
                if floor is not None:
                    _typed(sku, price)
                    _set_policy(threshold=floor)
                try:
                    send_routes.do_send({"runs": [] if runless else [run_dir.name], "confirm": True,
                                         "prices": [{"sku": sku, "price": price, "was": was}]})
                    code, said = "answered", ""
                except pipeline_routes.PipelineRefusal as caught:
                    code, said = caught.code, str((caught.data or {}).get("sentence"))
                checks.equal(code, "price_refused", f"{label}: refused as a price")
                checks.equal([part for part in (*parts, "Then try again.") if part not in said], [],
                             f"{label}: the card, cause and next step are in the open. Said: {said}")
                checks.equal([raw for raw in ("_", DUNSPARCE_SKU) if raw in said], [],
                             f"{label}: no reason code and no bare SKU in the open. Said: {said}")
                checks.equal(_rows(portal), {}, f"{label}: TCGplayer receives no row")

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send, refused price: a product line not filed"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, "Card Sleeves")
            sleeves = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}
            try:
                send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [sleeves]})
                code, said = "answered", ""
            except pipeline_routes.PipelineRefusal as caught:
                code, said = caught.code, str(caught)
            checks.equal(code, "not_sendable", "a product line not filed, with nothing else to send, is refused")
            checks.equal([part for part in (
                "1 new price cannot go", "Dunsparce", "Change it at TCGplayer.") if part not in said], [],
                         f"the card and the next step are in the open. Said: {said}")
            checks.ok("does not match" not in said,
                      "a game Banchi does not file is not worded as a file that does not match", said)
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send, refused price: a price with no file beside a held suggestion"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(ARTICUNO_SKU, {"withheld": "keeping"})
            held = {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"}
            written = _outcome(lambda: send_routes.do_send({"runs": [run_dir.name], "prices": [held], "download": True}), any_error=True)
            checks.equal(written[0], "answered", f"precondition: the take-off is written to a file (got {written[1]})")
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, "Card Sleeves")
            sleeves = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}
            try:
                send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [sleeves, held]})
                code, said, data = "answered", "", {}
            except pipeline_routes.PipelineRefusal as caught:
                code, said, data = caught.code, str(caught), caught.data or {}
            checks.equal(code, "not_sendable", f"control: the price with no file is the refusal. Said: {said}")
            checks.ok("Dunsparce" in said, "control: the price with no file is named", said)
            checks.equal(data.get("held"), [ARTICUNO_SKU], "the refusal carries the held card")
            checks.ok(re.search(r"Articuno[^.]*held", said) is not None, "and it names the held card as held in the open", said)

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send, refused price: a product line not filed, beside a price with a file"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _live_product_line(run, portal, DUNSPARCE_SKU, "Card Sleeves")
            sleeves = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}
            try:
                sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [
                    sleeves, {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"}]})["send"]
            except pipeline_routes.PipelineRefusal as caught:
                sent = {}
                checks.ok(False, "the press with a price that has a file is answered", f"refused: {caught.code}: {caught}")
            checks.equal(_rows(portal), {ARTICUNO_SKU: ("0", "24.00")}, "the price with a file goes alone")
            left = sent.get("prices_left") or []
            checks.equal([note["sku"] for note in left], [DUNSPARCE_SKU], "and the receipt names the other as left out")
            checks.ok(left and left[0]["why"] != "no_file",
                      "with a reason of its own, not the reason of a file that does not match", repr(left))


def check_send_empty_runs_without_prices_refused(checks: Checks) -> None:
    """Guard against an overbroad build: an empty `runs` with NO prices named is still refused
    `runs_required`. Only named prices may stand in for runs. Green today; it must stay green.
    """
    checks.note("")
    checks.note("SEND, NOTHING NAMED — an empty runs list with no prices is still refused")
    with run_folder() as run, isolated_home(run):
        _seed_sync()
        with _case(checks, "send: empty runs, no prices"):
            outcome = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True}))
            checks.equal(outcome, ("refused", "runs_required"),
                         "an empty runs list with no prices named is refused runs_required")


def check_product_history_asking_postings(checks: Checks) -> None:
    """`do_product_history` answers the SKU's asking-price postings, oldest first, on the archive
    path (no network). Two postings: the first as recorded by an emit, the second a suggestion
    that replaced the first's price.
    """
    checks.note("")
    checks.note("PRODUCT HISTORY — the asking-price line's postings, oldest first")
    with run_folder() as run, isolated_home(run):
        _seed_sync()
        with _case(checks, "product history: asking postings"):
            seam_run(checks, [(3, 4, "Dunsparce", "120", "normal")])
            with Store().write() as snapshot:
                snapshot.archive.upsert({
                    f"{DUNSPARCE_SKU}:month:2026-09-10":
                        Bucket(DUNSPARCE_SKU, 4242, "month", 1, "2026-09-10", "0.50", 5, 2, None, None, 0)
                })
                snapshot.postings.record(sku=DUNSPARCE_SKU, price="2.50", source="emit-price", at=1790000000)
                snapshot.postings.record(
                    sku=DUNSPARCE_SKU, price="2.06", source="suggested", replaced="2.50", at=1790000600
                )
            payload = pipeline_routes.do_product_history(DUNSPARCE_SKU)
            checks.equal(payload.get("source"), "archive", "precondition: the archive answers, so no network")
            checks.equal(
                [(p.get("price"), p.get("source"), p.get("replaced")) for p in payload.get("asking_postings") or []],
                [("2.50", "emit-price", None), ("2.06", "suggested", "2.50")],
                "the product history carries the asking-price postings, oldest first, each with its "
                "price, source and the price it replaced",
            )
            checks.equal(
                all((p.get("at") is not None) for p in payload.get("asking_postings") or []),
                True,
                "and every posting carries when it was written",
            )

    with run_folder() as run, isolated_home(run):
        _seed_sync()
        with _case(checks, "product history: a downloaded mark-down"):
            seam_run(checks, WORKLIST_CARDS)
            _bucket(ARTICUNO_SKU, "month", "2026-09-10", "20.00")
            stamp, posted_at = "20260101-000000", 1_700_000_000
            _markdown_dir(files.inventory_dir().parent, stamp)  # `import.csv` at 19.99, and no publish receipt

            def post(price: str, source: str, after: int) -> None:
                with Store().write() as snapshot:
                    snapshot.postings.record(sku=ARTICUNO_SKU, price=price, source=source, at=posted_at + after,
                                             run=stamp if source == "reprice" else None)

            def export(after: int, price: str) -> None:
                _live_read(posted_at + after, price)

            def line() -> list:
                return [p["price"] for p in pipeline_routes.do_product_history(ARTICUNO_SKU)["asking_postings"]]

            post("19.99", "reprice", 0)
            checks.equal(line(), [], "a downloaded mark-down with no export read since is off the line")
            export(-60, "19.99")
            export(30, "25.00")
            checks.equal(line(), [], "nor do an export read before it, or a later one asking another price, draw it")
            post("19.99", "take-off", 50)
            export(60, "19.99")
            checks.equal(line(), ["19.99", "19.99"],
                         "a later export asking its price draws it, past a take-off, which ends no price")
            for path in (files.inventory_dir() / pipeline_routes.LIVE_DIR).glob("*.csv"):
                path.unlink()
            post("18.00", "emit-price", 100)
            export(200, "19.99")
            checks.equal(line(), ["19.99", "18.00"],
                         "an export read only after the next posted price does not draw the mark-down")

    # A SEND'S OWN RECEIPT. 19.99 goes out at second 0 and 18.00 is posted at second 100. Each shape says what the
    # first send's receipt holds (published, and when a check read TCGplayer and listed 19.99 as missing), when a
    # live export asked 19.99, and whether 18.00 ever stood. All times are seconds after the first posting.
    posted_at = 1_700_000_000

    def when(after: int) -> str:
        return datetime.fromtimestamp(posted_at + after, timezone.utc).isoformat()

    def send(stamp: str, after: int, price: str, *, published: bool = False, missing_read: Optional[int] = None) -> None:
        with Store().write() as snapshot:
            snapshot.postings.record(sku=ARTICUNO_SKU, price=price, source="emit-price", at=posted_at + after)
        record: dict = {"at": when(after), "files": ["import.csv"]}
        if published:
            record["published_at"] = when(after + 5)
        if missing_read is not None:
            record["check"] = {"read_at": when(missing_read)}
            record["price_check"] = {"missing": [{"sku": ARTICUNO_SKU}], "gone": []}
        directory = send_routes.sends_dir() / stamp
        send_routes._write(directory, record)
        (directory / "import.csv").write_bytes(_live_export_priced({ARTICUNO_SKU: 0}, {ARTICUNO_SKU: price}))

    for label, published, missing_read, export_at, later_stood, want in (
        ("missing on a read after the next price keeps a published price", True, 200, None, True, ["19.99", "18.00"]),
        ("missing on a read before the next price takes a published price off", True, 50, None, True, ["18.00"]),
        ("missing on a later read leaves an unpublished price off", False, 200, None, True, ["18.00"]),
        ("an export before the next price draws it over a missing", True, 50, 30, True, ["19.99", "18.00"]),
        ("an export only after the next price does not draw it", True, 50, 150, True, ["18.00"]),
        ("a price that never stood does not end the export's window", False, None, 150, False, ["19.99"]),
        ("a price that never stood does not replace a missing one", True, 200, None, False, []),
    ):
        with run_folder() as run, isolated_home(run), _case(checks, f"product history: {label}"):
            _seed_sync()
            seam_run(checks, WORKLIST_CARDS)
            _bucket(ARTICUNO_SKU, "month", "2026-09-10", "20.00")
            send("20231114-221320-aaaaaa", 0, "19.99", published=published, missing_read=missing_read)
            if later_stood:
                with Store().write() as snapshot:  # no receipt answers for it, so it stood
                    snapshot.postings.record(sku=ARTICUNO_SKU, price="18.00", source="emit-price", at=posted_at + 100)
            else:
                send("20231114-221500-bbbbbb", 100, "18.00")  # written to a file, never published
            if export_at is not None:
                _live_read(posted_at + export_at, "19.99")
            answered = pipeline_routes.do_product_history(ARTICUNO_SKU)["asking_postings"]
            checks.equal([p["price"] for p in answered], want, f"{label}: the asking line")

    # THE SAME THROUGH THE REAL CHECK, which reads a short send again by itself. One published price-only send
    # carries Articuno at 19.99 and Dunsparce at 2.40. TCGplayer keeps Dunsparce at 2.50, so every case is short
    # and read twice, and 18.00 is posted for Articuno between the two reads. The check's clock is synthetic.
    # Each fetched export is removed before the line is read, so the receipt alone answers.
    for label, first_read, second_read, old_receipt, want in (
        ("missed by the first check and by the one after the next price", "22.03", "18.00", False,
         ["22.03", "18.00"]),
        ("found by the first check and missed by a later one", "19.99", "18.00", False, ["22.03", "19.99", "18.00"]),
        ("missed by the first check and found by the second", "22.03", "19.99", False, ["22.03", "19.99", "18.00"]),
        ("a receipt written with no `since`, read again", "22.03", "18.00", True, ["22.03", "18.00"]),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal, _case(checks, f"live check: {label}"):
            _seed_sync()
            _one_copy_live(checks, portal)
            _bucket(ARTICUNO_SKU, "month", "2026-09-10", "20.00")
            prices = []
            for sku, price, was in ((ARTICUNO_SKU, "19.99", "22.03"), (DUNSPARCE_SKU, "2.40", "2.50")):
                _market_reading(sku, was)
                _typed(sku, price)
                prices.append({"sku": sku, "price": price, "was": was})
            stamp = send_routes.do_send({"runs": [], "confirm": True, "prices": prices})["send"]["stamp"]
            directory = send_routes.sends_dir() / stamp
            pressed = clock.now()

            def read(hours: int, asks: str, label=label, portal=portal, stamp=stamp, pressed=pressed) -> None:
                portal["live"] = _live_export_priced(
                    {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: asks, DUNSPARCE_SKU: "2.50"}
                )
                moment = pressed + timedelta(hours=hours)
                with mock.patch.object(clock, "now", lambda: moment):
                    done = send_routes.do_live_check({})
                checks.ok(stamp in [one["stamp"] for one in done.get("checked") or []],
                          f"{label}: precondition: the check {hours} h after the press reads this send")

            read(1, first_read)
            if old_receipt:
                record = send_routes._read(directory)
                for row in record["price_check"]["missing"]:
                    row.pop("since", None)
                send_routes._write(directory, record)
            with Store().write() as snapshot:  # no receipt answers for it, so it stood
                snapshot.postings.record(sku=ARTICUNO_SKU, price="18.00", source="emit-price",
                                         at=int((pressed + timedelta(minutes=90)).timestamp()))
            read(2, second_read)
            for path in (files.inventory_dir() / pipeline_routes.LIVE_DIR).glob("*.csv"):
                path.unlink()
            answered = pipeline_routes.do_product_history(ARTICUNO_SKU)["asking_postings"]
            checks.equal([p["price"] for p in answered], want, f"{label}: the asking line")


def _emit_outcome(path) -> str:
    """`"refused"` when emit's `--reprice-live` reader raises `PriceRefused`, else `"answered"`."""
    try:
        cmd_emit._named_prices(path)
    except cmd_emit.PriceRefused:
        return "refused"
    return "answered"


def check_send_refuses_repeated_sku_price(checks: Checks) -> None:
    """A SKU named twice in `prices` is refused `prices_invalid`, and nothing is sent.

    The probe: Dunsparce twice, a suggestion at 11.00 and a typed 19.99, against a live 10.00. A
    dict built from the list keeps the row that came last, so the duplicate must be refused before
    any row is built. The route's reader refuses the list on its own, and the press names a run so
    the refusal is the duplicate's and not `runs_required`.
    """
    checks.note("")
    checks.note("SEND, REPEATED SKU — one SKU named twice in `prices` is refused before anything is written")
    probe = [
        {"sku": DUNSPARCE_SKU, "price": "11.00", "was": "10.00", "source": "suggested"},
        {"sku": DUNSPARCE_SKU, "price": "19.99", "was": "10.00"},
    ]
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: repeated SKU in prices"):
            run_dir = _one_copy_live(checks, portal, prices={DUNSPARCE_SKU: "10.00"})
            outcome = _outcome(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": probe}))
            checks.equal(outcome, ("refused", "prices_invalid"),
                         "a SKU named twice in prices is refused prices_invalid")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")
            checks.equal(_outcome(lambda: send_routes._named_prices({"prices": probe})),
                         ("refused", "prices_invalid"),
                         "the route's own reader refuses the same list before any row is built")
        # A LIST OF 3,000 IS NOT TOO LONG TO SEND. One press carries every row the screen draws and no filter narrows
        # it, so a refusal for the count leaves no way on. Unconfirmed, the press stops at the confirmation, after the
        # named lists are read and before anything is written.
        many = [{"sku": str(700000 + number), "price": "11.00", "was": "10.00"} for number in range(3000)]
        for name, payload in (("price changes", {"prices": many}),
                              ("moved live copies", {"prices": many[:1], "moves": [{**row, "copies": 1} for row in many]})):
            with _case(checks, f"send: 3,000 {name}"):
                checks.equal(_outcome(lambda payload=payload: send_routes.do_send({"runs": [], **payload})), ("refused", "confirm_required"),
                             f"3,000 {name} are read whole: the press is asked only for its confirmation")


def check_emit_repeated_sku_price_file(checks: Checks) -> None:
    """`cmd_emit._named_prices` reads the `--reprice-live` file. A SKU named twice in it raises
    `PriceRefused` and never keeps the last row: the same probe the route refuses."""
    checks.note("")
    checks.note("EMIT, REPEATED SKU — the --reprice-live file names one SKU once")
    with run_folder() as run, isolated_home(run):
        path = run / "reprice-live.json"
        path.write_text(json.dumps({"prices": [
            {"sku": DUNSPARCE_SKU, "price": "11.00", "was": "10.00", "source": "suggested"},
            {"sku": DUNSPARCE_SKU, "price": "19.99", "was": "10.00"},
        ]}), encoding="utf-8")
        with _case(checks, "emit: repeated SKU in the named prices file"):
            checks.equal(_emit_outcome(path), "refused",
                         "emit refuses a SKU named twice in the file: PriceRefused, not the last row")


def check_send_refuses_stale_readings(checks: Checks) -> None:
    """A zero-run send of kept suggestions refuses `readings_stale` when a reading behind one was
    written on an earlier US Central day. The D166 rule: an old export is refreshed first or the
    send says why, and a suggestion is only as fresh as the reading it is drawn from.

    Dunsparce's reading is yesterday's, Articuno's is today's. One stale reading refuses the press.
    """
    checks.note("")
    checks.note("SEND, STALE READINGS — a suggestion drawn from an earlier day's reading is refused")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: suggestion from an earlier day's reading"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _market_reading(DUNSPARCE_SKU, "2.06", "2.40", at=_yesterday_at(), name="Dunsparce")
            stored = Store().read().readings.entries[DUNSPARCE_SKU].at
            checks.ok(
                clock.central_day(datetime.fromtimestamp(stored, tz=timezone.utc)) < clock.central_day(clock.now()),
                "precondition: Dunsparce's reading was written on an earlier Central day",
            )
            told = {}

            def press():
                try:
                    return send_routes.do_send({
                        "runs": [],
                        "confirm": True,
                        "prices": [
                            {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
                            {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
                        ],
                    })
                except pipeline_routes.PipelineRefusal as caught:
                    told.update(caught.data or {})
                    raise

            outcome = _outcome(press)
            checks.equal(outcome, ("refused", "readings_stale"),
                         "a zero-run send over a reading from an earlier day is refused readings_stale")
            checks.equal(told.get("sentence"), "Dunsparce needs a price from today.",
                         "the refusal carries a line for the screen that names the card with the old reading")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")

        with _case(checks, "send: a card with no name and an old reading"):
            drawn = SimpleNamespace(readings=SimpleNamespace(entries={
                DUNSPARCE_SKU: Reading("2.00", _yesterday_at(), "live-x.csv", KIND_LIVE, None)}))
            payload = {"runs": [], "prices": [{"sku": DUNSPARCE_SKU, "price": "2.00", "was": "2.00"}]}
            try:
                send_routes._refuse_stale_readings(payload, drawn, "sent")
                line = "not refused"
            except pipeline_routes.PipelineRefusal as caught:
                line = (caught.data or {}).get("sentence")
            checks.equal(line, "1 card needs a price from today.",
                         "a card with no name is counted in the open line, never said by its number")


def check_send_with_run_refuses_stale_readings(checks: Checks) -> None:
    """A send that NAMES A RUN refuses `readings_stale` too, the same as a zero-run send of the same row.

    `refresh_before_send` refreshes only the run's export, and that export is from today here, so it
    does nothing. It never touches the market reading behind a kept suggestion. Dunsparce's reading
    is yesterday's: the suggestion would go out at a price from an earlier day's market.
    """
    checks.note("")
    checks.note("SEND WITH A RUN, STALE READINGS — a suggestion from an earlier day's reading is refused")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send with a run: suggestion from an earlier day's reading"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _market_reading(DUNSPARCE_SKU, "2.06", "2.40", at=_yesterday_at())
            stored = Store().read().readings.entries[DUNSPARCE_SKU].at
            checks.ok(
                clock.central_day(datetime.fromtimestamp(stored, tz=timezone.utc)) < clock.central_day(clock.now()),
                "precondition: Dunsparce's reading was written on an earlier Central day",
            )
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [run_dir.name],
                "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
            }))
            checks.equal(outcome, ("refused", "readings_stale"),
                         "a send naming a run, over a reading from an earlier day, is refused readings_stale")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(_postings(DUNSPARCE_SKU), [], "and no posting is written")


def check_send_held_suggestion_left_out(checks: Checks) -> None:
    """A kept suggestion on a SKU that is live and held is left out of the send. Its held take-off
    is a row of its own (Add to Quantity below 0), and a price-only row beside it is what the
    "Duplicate TCGplayer Id" gate refuses. The answer names the SKU under its top-level `held` key.

    This press names a run; the case below names none.
    """
    checks.note("")
    checks.note("SEND, HELD — a kept suggestion on a held live SKU is left out and named under `held`")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: kept suggestion on a held live SKU"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(DUNSPARCE_SKU, {"withheld": "keeping"})
            try:
                outcome = ("answered", send_routes.do_send({
                    "runs": [run_dir.name],
                    "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
                }))
            except pipeline_routes.PipelineRefusal as caught:
                outcome = ("refused", f"{caught.code}: {caught}")
            checks.equal(outcome[0], "answered",
                         f"the press is answered, not refused (got {outcome[1] if outcome[0] == 'refused' else ''})")
            if outcome[0] == "answered":
                checks.ok(str(DUNSPARCE_SKU) in json.dumps(outcome[1].get("held"), sort_keys=True),
                          "the answer names Dunsparce under its top-level `held` key", repr(outcome[1].get("held")))
                checks.ok(_rows(portal).get(DUNSPARCE_SKU, ("", ""))[0] != "0",
                          "the suggestion's price-only row (Add to Quantity 0) is left out")
                checks.ok("suggested" not in [p["source"] for p in _postings(DUNSPARCE_SKU)],
                          "and no suggested posting is written")


def check_send_zero_run_held_suggestion_takes_the_copy_off(checks: Checks) -> None:
    """A zero-run send whose only named price is a kept suggestion on a held live SKU drops the
    suggestion and still takes the live copy off (D100). The answer names the SKU under its
    top-level `held` key, one row goes with Add to Quantity -1, and no suggested posting is
    written."""
    checks.note("")
    checks.note("SEND, ZERO RUNS, ONLY A HELD SUGGESTION — the suggestion is dropped and the held copy comes off")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send, no runs: the only kept suggestion is on a held live SKU"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(DUNSPARCE_SKU, {"withheld": "keeping"})
            try:
                outcome = ("answered", send_routes.do_send({
                    "runs": [],
                    "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}],
                }))
            except pipeline_routes.PipelineRefusal as caught:
                outcome = ("refused", f"{caught.code}: {caught}")
            checks.equal(outcome[0], "answered",
                         f"the press is answered, not refused (got {outcome[1] if outcome[0] == 'refused' else ''})")
            if outcome[0] == "answered":
                checks.ok(str(DUNSPARCE_SKU) in json.dumps(outcome[1].get("held"), sort_keys=True),
                          "the answer names Dunsparce under its top-level `held` key", repr(outcome[1].get("held")))
                checks.equal({sku: add for sku, (add, _price) in _rows(portal).items()}, {DUNSPARCE_SKU: "-1"},
                             "TCGplayer receives one row, the take-off of the held copy")
                checks.ok("suggested" not in [p["source"] for p in _postings(DUNSPARCE_SKU)],
                          "and no suggested posting is written")


def check_send_two_held_suggestions_read_as_two(checks: Checks) -> None:
    """Two kept suggestions on held live cards, on a press with nothing left to do (their take-offs are in an earlier
    file). The refusal names both, in the plural."""
    checks.note("")
    checks.note("SEND, TWO HELD SUGGESTIONS — the refusal of an empty press speaks of two cards")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: two held suggestions, nothing left"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            for sku in (DUNSPARCE_SKU, ARTICUNO_SKU):
                _typed(sku, {"withheld": "keeping"})
            body = {"runs": [], "prices": [
                {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
                {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
            ]}
            written = _outcome(lambda: send_routes.do_send({**body, "download": True}), any_error=True)
            checks.equal(written[0], "answered", f"precondition: the take-offs are written to a file (got {written[1]})")
            # The first press's fetch rewrote the readings from the export, so the market is seeded again.
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send({**body, "confirm": True}), any_error=True)
            checks.ok(outcome[0] == "refused" and"are held, so their suggested prices stayed out of this send." in str(outcome[1]),
                      "the refusal is worded for two held cards", repr(outcome))


def check_worklist_no_runs_corrupt_corpus(checks: Checks) -> None:
    """With no run on disk and a corpus that cannot be read, the worklist says so: it answers
    `error: "corpus_unreadable"`, and its live row draws no suggestion from the default policy.

    The control: with no corpus file the default policy draws Dunsparce as suggested (unsold 60
    days, market 2.06 under its 2.50 ask). With the file corrupt, that suggestion must not appear
    quietly.
    """
    checks.note("")
    checks.note("WORKLIST, NO RUNS, CORPUS UNREADABLE — the screen is told, and no default suggestion is drawn")
    with run_folder() as run, isolated_home(run):
        _write_live("20260201-000000", _live_export_priced({DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: "2.50"}))
        _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
        _market_reading(DUNSPARCE_SKU, "2.06", "2.40")
        with _case(checks, "worklist, no runs: corpus unreadable"):
            checks.ok(not files.runs_dir().is_dir(), "precondition: no run is on disk, so the no-runs branch answers")
            control = _live_row(pipeline_routes.do_pipeline_worklist([]), DUNSPARCE_SKU) or {}
            checks.equal(control.get("group"), "suggested",
                         "control: with no corpus file, the default policy draws Dunsparce as suggested")
            files.prices_path().parent.mkdir(parents=True, exist_ok=True)
            files.prices_path().write_text("{ not json", encoding="utf-8")
            payload = pipeline_routes.do_pipeline_worklist([])
            row = _live_row(payload, DUNSPARCE_SKU) or {}
            checks.equal(payload.get("error"), "corpus_unreadable",
                         "the worklist names the corpus that cannot be read, for the screen to show")
            checks.ok(row.get("group") != "suggested" and row.get("source") != "Suggested",
                      "and draws no default-policy suggestion for Dunsparce", repr(row))


class _SpyImages:
    """Stands in for `stockimages.StockImages`: records each ask and answers a url naming it."""

    def __init__(self) -> None:
        self.asked: list = []

    def url_for(self, game, set_name, number):
        self.asked.append((game, set_name, number))
        return f"https://img.test/{game}/{set_name}/{number}"


#: What the market reading says about Articuno here. Every one differs from the live export row
#: and the run's table, so a build that joins a second source shows a different value.
_READING_FACTS = {"name": "Reading Articuno", "set_name": "Reading Set", "market": "30.00", "low": "28.00"}


def _articuno_reading() -> None:
    with Store().write() as snapshot:
        snapshot.readings.entries[ARTICUNO_SKU] = Reading(
            market=_READING_FACTS["market"],
            at=int(time.time()),
            source="t7-one-list-wire",
            kind="run",
            name=_READING_FACTS["name"],
            set_name=_READING_FACTS["set_name"],
            low=_READING_FACTS["low"],
        )


def _card_facts(row: Optional[dict]) -> Optional[dict]:
    if row is None:
        return None
    return {key: row.get(key, "<absent>") for key in ("name", "set_name", "market", "low", "image_url")}


def check_worklist_live_listing_card_facts(checks: Checks) -> None:
    """Each live listing carries its card's `name`, `set_name`, `market`, `low` and `image_url`
    (the unsent rows' own names for the first, second and last), all from the one `readings` row
    the engine read for the SKU. The screen joins nothing else.

    The reading is a decoy: its name, set, market and lowest price differ from the live export
    row's and from the run's table. A build that reads any second source shows a different value.
    The thumbnail asks the resolver with the game and number off the export row (the reading holds
    neither) and the SET OF THE READING. Handed no resolver, `image_url` is present and `None`.
    Both branches of the route are pinned: with a run on disk, and with none.
    """
    checks.note("")
    checks.note("WORKLIST, CARD FACTS — a live listing's name, prices and thumbnail come from its one reading")
    expected = {
        "name": "Reading Articuno", "set_name": "Reading Set", "market": "30.00", "low": "28.00",
        "image_url": "https://img.test/pokemon/Reading Set/161/159",
    }
    live = _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: "25.00"})
    for label, with_run in (("with a run on disk", True), ("with no run on disk", False)):
        with run_folder() as run, isolated_home(run):
            _seed_sync()
            with _case(checks, f"worklist card facts, {label}"):
                if with_run:
                    seam_run(checks, WORKLIST_CARDS)
                _write_live("20260201-000000", live)
                _articuno_reading()
                _set_listing(ARTICUNO_SKU, first_seen_live=_noon(_day(60)))
                spy = _SpyImages()
                payload = pipeline_routes.do_pipeline_worklist([], images=spy)
                checks.equal(
                    _card_facts(_live_row(payload, ARTICUNO_SKU)),
                    expected,
                    f"{label}: the live row carries the reading's name, set, market and lowest "
                    "price, and the thumbnail the resolver gave for them",
                )
                checks.ok(
                    ("pokemon", "Reading Set", "161/159") in spy.asked,
                    f"{label}: the resolver is asked with the card's game and number and the reading's set",
                    repr(spy.asked),
                )
                bare = _live_row(pipeline_routes.do_pipeline_worklist([]), ARTICUNO_SKU) or {}
                checks.equal(
                    (bare.get("image_url", "<absent>"), bare.get("name", "<absent>")),
                    (None, "Reading Articuno"),
                    f"{label}: with no resolver the row still has `image_url`, as None, and the same name",
                )


def _group_of(payload: dict, sku: str) -> str:
    for row in payload.get("skus") or []:
        if row.get("sku") == sku:
            return row.get("group", "<absent>")
    return "<no row>"


def check_worklist_new_copy_group(checks: Checks) -> None:
    """Each new (unsent) copy on the worklist carries `group`: `needs_you` or `at_rule`.

    The server rule is the engine's own for a listing that is not live (`suggest.review`): no
    market price, or a rule price at or above `value_line`, is `needs_you`. Anything else is
    `at_rule`. Pinned on Articuno, whose rule price is its market, 22.03:
      value line 25 (the default)   at_rule, with Dunsparce (2.06) beside it
      value line 22.03              needs_you: AT the line counts
      value line 22.04              at_rule
    and on a card with no market price, which is `needs_you` whatever the line.

    DIFFERENCES FROM TODAY'S SCREEN RULE (`takeArrival` and `flagOf` in `app/src/Pricing.tsx`):
    the screen flags a market of $5 or more (`WORTH_A_LOOK`); the server's line is the owner's
    `value_line` on the RULE price (25 by default). The screen also flags a typed price 25% off
    market and skips held, locked and nothing-to-add rows; the server cannot see an unsaved typed
    price, so those stay the screen's.
    """
    checks.note("")
    checks.note("WORKLIST, NEW COPIES — each carries a server-computed group")
    cards = WORKLIST_CARDS + [(3, 2, "Dunsparce", "120", "normal")]

    def groups(line: Optional[str], *, market=None) -> dict:
        with run_folder() as run, isolated_home(run):
            _seed_sync()
            seam_run(checks, cards, market=market)
            if line is not None:
                book = corpus.Corpus.read()
                book.value_line = line
                book.write()
            payload = pipeline_routes.do_pipeline_worklist([])
            return {"articuno": _group_of(payload, ARTICUNO_SKU), "dunsparce": _group_of(payload, DUNSPARCE_SKU)}

    with _case(checks, "worklist group: default value line"):
        checks.equal(groups(None), {"articuno": "at_rule", "dunsparce": "at_rule"},
                     "default line 25: a 22.03 card and a 2.06 card are both going at the rule")
    with _case(checks, "worklist group: at the line"):
        checks.equal(groups("22.03"), {"articuno": "needs_you", "dunsparce": "at_rule"},
                     "a rule price AT the value line needs you; the cheaper card does not")
    with _case(checks, "worklist group: just under the line"):
        checks.equal(groups("22.04"), {"articuno": "at_rule", "dunsparce": "at_rule"},
                     "a cent under the line is going at the rule")
    with _case(checks, "worklist group: no market price"):
        checks.equal(groups(None, market={DUNSPARCE_SKU: ""}), {"articuno": "at_rule", "dunsparce": "needs_you"},
                     "a card with no market price needs you, whatever the line")


def check_worklist_group_follows_rule_price(checks: Checks) -> None:
    """A new copy's group is decided from the export's own cells, the ones `SkuMatch.list_price`
    reads, so the group and the `rule_price` the screen shows come from one figure.

    The `snap` cells are two-decimal renderings of cells that are four-decimal in the fixtures.
    Low 22.7240 on markup:10 prices at 25.00 (at the value line); the rendered 22.72 prices at
    24.99. Low 0.0040 prices at the floor, 0.49; the rendered 0.00 reads as no market price.
    A row with no `snap`, or a `snap` with no `low`, is read as blank and never raises.
    """
    checks.note("")
    checks.note("WORKLIST, NEW COPIES — the group follows the rule price")
    market, low = tcgcsv.MARKET_PRICE_COLUMN, tcgcsv.LOW_PRICE_COLUMN
    policy = {"basis": "low", "rule": "markup:10"}

    def group(cells: dict, snap=None, *, basis_policy=policy) -> str:
        row = {"sku": "S", "row": cells}
        if snap is not None:
            row["snap"] = snap
        return worklist.new_copy_groups([row], basis_policy, "2026-11-02")["S"]

    with _case(checks, "worklist group: rule price from the raw cell"):
        raw = tcgcsv.parse_price("22.7240")
        checks.equal(str(pricing.list_price(raw, "markup:10", pricing.FLOOR)), "25.00",
                     "the rule price the screen shows for low 22.7240 is 25.00")
        checks.equal(group({market: "30.0000", low: "22.7240"}, {"market": "30.00", "low": "22.72"}),
                     "needs_you", "25.00 is at the value line, so the group says needs_you")
    with _case(checks, "worklist group: a sub-cent low is still a price"):
        checks.equal(group({market: "1.0000", low: "0.0040"}, {"market": "1.00", "low": "0.00"}),
                     "at_rule", "low 0.0040 prices at the floor 0.49, so the group says at_rule")
    with _case(checks, "worklist group: row with no snap"):
        checks.equal(group({market: "5.0000"}, basis_policy={}), "at_rule",
                     "a row with cells and no snap is read from its cells")
        checks.equal(group({market: "5.0000"}, {"market": "5.00"}), "needs_you",
                     "a snap with no low, on the low basis, is no market price")
    with _case(checks, "worklist group: row with no cells"):
        checks.equal(worklist.new_copy_groups([{"sku": "S"}], {}, "2026-11-02"), {"S": "needs_you"},
                     "a row with neither cells nor snap is no market price")


def check_live_capped_reason_names_the_cap(checks: Checks) -> None:
    """A live listing whose suggested move passes the owner's limit lands in `needs_you`, and its
    reason says it is past that limit: "past your 25% limit". The price stays whole, so the reason
    never says "capped".

    Dunsparce asks 3.00 at market 2.06, unsold 60 days, so the engine's price is 2.06: a 31% drop,
    over the default 25% limit and far under the 25-dollar value line, so only the limit holds it back.
    Only the limit's words are pinned, not the sentence before them. A second case sets the owner's
    limit to 0.20: the words then name 20%, so the figure is the owner's setting and not a constant.
    """
    checks.note("")
    checks.note("WORKLIST, LIVE SUGGESTION PAST THE LIMIT — the reason names the owner's limit and claims no cap")
    for label, limit, words in (
        ("default limit", None, "past your 25% limit"),
        ("limit 0.20", "0.20", "past your 20% limit"),
    ):
        with run_folder() as run, isolated_home(run), _case(checks, f"worklist capped reason: {label}"):
            _write_live("20260201-000000", _live_export_priced({DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: "3.00"}))
            _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
            _market_reading(DUNSPARCE_SKU, "2.06", "2.40")
            if limit is not None:
                book = corpus.Corpus.read()
                book.limit = limit
                book.write()
            row = _live_row(pipeline_routes.do_pipeline_worklist([]), DUNSPARCE_SKU) or {}
            checks.equal(row.get("group"), "needs_you",
                         f"{label}: a suggested move past the limit is held for the owner")
            checks.equal(row.get("price"), "2.06", f"{label}: the suggested price is whole, nothing cut it to the limit")
            checks.ok(words in str(row.get("reason")),
                      f"{label}: the reason says {words!r}", repr(row.get("reason")))
            checks.ok("capped" not in str(row.get("reason")).lower(),
                      f"{label}: the reason never says a price was capped", repr(row.get("reason")))


def check_disputed_card_is_not_offered_and_is_named(checks: Checks) -> None:
    """A card whose newer read disputes its matched row is left out of a send. So the worklist
    offers none of its copies as ready, and the send's own answer names it (its console aside).
    The undisputed card beside it goes: the control.

    The row also says the next step, and its run stays listed while the card waits: before a send
    the step is Send, which writes the Review entry, and after it the step is Review. A question a
    person closed asks for nothing more. A card moved to another listing is no longer the old row's
    copy: that row says nothing about its read, leaves a send nothing to put in Review, and holds no
    run on the list once the card has gone.

    Every copy in the pool is judged (D147): a held copy in a run the press leaves out backs no new
    copy, on the list or in the file, and a copy a person bound there still counts. The row with other
    copies to send says how many are held. The answer and the refusal name each held card once, with
    its count, though it stands in several runs, set apart by semicolons, since a name may hold a comma.
    """
    checks.note("")
    checks.note("SEND, A DISPUTED CARD — out of the ready count, and named on the receipt")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: a disputed card"):
            run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")])
            with Store().write() as writable:
                writable.inventory.record_identification(
                    master.position_key(3, 2), name="Charizard", number="4", printed_total="102", confidence="high",
                )
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            held = "Held back: a name read from a photo does not match its card."

            def waiting() -> tuple:
                work = pipeline_routes.do_pipeline_worklist([])
                row = next((one for one in work["skus"] if one["sku"] == DUNSPARCE_SKU), {})
                listed = [one["open"] for one in work["roster"] if one["run"] == run_dir.name]
                return row.get("nothing_to_add"), row.get("held_to_queue"), listed

            checks.equal(waiting()[:2], (f"{held} Press Send to put each held card in Review.", True),
                         "before a send, the row says Send puts the card in Review, and Send has it to queue")
            answer = send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            checks.equal((_pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU)), (1, 0),
                         "precondition: the undisputed card went and the disputed one did not")
            receipt = json.dumps({key: value for key, value in answer.items() if key != "console"})
            checks.ok("Dunsparce" in receipt, "the send's answer names the card it held back", receipt[:600])
            ready = sum(row["add_to_quantity"] for row in pipeline_routes.do_pipeline_worklist([])["skus"]
                        if row["sku"] == DUNSPARCE_SKU)
            checks.equal(ready, 0, "the held-back card's copy is not offered as ready")
            checks.equal(waiting(), (f"{held} Answer each held card in Review.", False, [True]),
                         "after the send, the row says to answer it in Review, and its run stays listed")

            with Store().write() as writable:
                writable.review.entries[master.position_key(3, 2)].cleared_by_human = True
            checks.equal([one["open"] for one in pipeline_routes.do_pipeline_worklist([])["roster"]
                          if one["run"] == run_dir.name], [True],
                         "a closed question's copy waits for a send, so its run stays listed")
            named = pipeline_routes.do_pipeline_worklist([run_dir.name])["skus"]
            row = next((one for one in named if one["sku"] == DUNSPARCE_SKU), {})
            checks.equal((row.get("add_to_quantity"), row.get("nothing_to_add"), row.get("held_for_read"),
                          bool(row.get("held_to_queue"))), (1, None, None, False),
                         "a closed question's copy is offered and its row says nothing is held")

            with Store().write() as writable:
                writable.review.entries[master.position_key(3, 2)].cleared_by_human = False
                writable.inventory.set_state(master.position_key(3, 2), master.SOLD)
            checks.equal([one["open"] for one in pipeline_routes.do_pipeline_worklist([])["roster"]
                          if one["run"] == run_dir.name], [False],
                         "a sold card with its question still open holds no run on the list")

    with run_folder() as run, isolated_home(run), send_portal() as portal, _case(
        checks, "send: a disputed card moved to another listing"
    ):
        _seed_sync()
        portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0})
        run_dir, _ = seam_run(checks, [(3, 1, "Dunsparce", "120", "normal")])
        with Store().write() as writable:
            writable.inventory.record_identification(
                master.position_key(3, 1), name="Charizard", number="4", printed_total="102", confidence="high",
            )
            writable.inventory.cards[master.position_key(3, 1)].run = run_dir.name  # the correction reads its export

        def old_row() -> tuple:
            work = pipeline_routes.do_pipeline_worklist([run_dir.name])
            row = next((one for one in work["skus"] if one["sku"] == DUNSPARCE_SKU), {})
            return str(row.get("nothing_to_add")).startswith("Held back"), row.get("held_to_queue")

        checks.equal(old_row(), (True, True), "precondition: the disputed card holds its row, with Send to queue it")
        capture_server.do_correct_answer(3, 1, {"sku": DUNSPARCE_REVERSE_SKU, "cid": cid_at(3, 1)})
        held_line, to_queue = old_row()
        checks.ok(not held_line, "a moved card: the old row no longer says it is held back")
        checks.equal(to_queue, False, "a moved card: the old row has nothing for a send to put in Review")
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        checks.equal(_pushed(DUNSPARCE_REVERSE_SKU), 1, "precondition: the moved card went under its new listing")
        checks.equal([one["open"] for one in pipeline_routes.do_pipeline_worklist([])["roster"]
                      if one["run"] == run_dir.name], [False],
                     "a moved card that has gone: the old row holds no run on the list")

    with run_folder() as run, isolated_home(run), send_portal() as portal, _case(
        checks, "send: a disputed copy in another run"
    ):
        _seed_sync()
        portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 2})  # two copies are already at TCGplayer
        first, _ = seam_run(checks, [(3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal")],
                            live={DUNSPARCE_SKU: 2})
        seam_run(checks, [(4, 1, "Dunsparce", "120", "normal"), (4, 2, "Dunsparce", "120", "normal")],
                 live={DUNSPARCE_SKU: 2})  # the newest join's reading is the one the list counts from
        capture_server.do_capture(capture_payload(5))  # a copy on no run's table
        with Store().write() as writable:
            for key in (master.position_key(4, 1), master.position_key(4, 2), master.position_key(5, 1)):
                writable.inventory.record_identification(
                    key, name="Charizard", number="4", printed_total="102", confidence="high",
                )
                writable.inventory.cards[key].sku = DUNSPARCE_SKU
            writable.inventory.cards[master.position_key(4, 2)].bound_by = "confirm"

        def offered(runs_named: list) -> dict:
            work = pipeline_routes.do_pipeline_worklist(runs_named)
            return next((one for one in work["skus"] if one["sku"] == DUNSPARCE_SKU), {})

        # On hand and unheld: this run's two copies and the person's choice. Two are live, so one is left to add.
        checks.equal(offered([first.directory.name]).get("add_to_quantity"), 1,
                     "a held copy, on another run's table or on none, backs no new copy, and the person's choice does")
        checks.equal(offered([]).get("held_for_read"),
                     "1 copy held back: the name read from the photo does not match this card. "
                     "Press Send to put it in Review.",
                     "a row with other copies to send says how many are held")
        send_routes.do_send({"runs": [first.directory.name], "confirm": True})
        checks.equal(_pushed(DUNSPARCE_SKU), 1, "the file adds what the list offered")

    with run_folder() as run, isolated_home(run), send_portal() as portal, _case(
        checks, "send: held cards named once"
    ):
        _seed_sync()
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0})
        cards = [
            (3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal"),
            (3, 3, "Articuno", "161", None), (3, 4, "Dunsparce", "120", "reverse_holo"),
        ]
        named = [seam_run(checks, cards)[0].directory.name for _ in range(3)]  # each card stands in three runs
        with Store().write() as writable:
            for index in (1, 2, 3):
                writable.inventory.record_identification(
                    master.position_key(3, index), name="Charizard", number="4", printed_total="102",
                    confidence="high",
                )
        # Two held rows with nothing else to add: one heading for both, and each row's own line counts its copies.
        rows = {one["sku"]: one for one in pipeline_routes.do_pipeline_worklist([])["skus"]}
        heading = "Held back: a name read from a photo does not match its card. Press Send to put each held card in Review."
        checks.equal([rows.get(sku, {}).get("nothing_to_add") for sku in (DUNSPARCE_SKU, ARTICUNO_SKU)],
                     [heading, heading], "held rows share one heading, whatever their counts")
        checks.equal([rows.get(sku, {}).get("held_for_read") for sku in (DUNSPARCE_SKU, ARTICUNO_SKU)],
                     ["2 copies held back: the name read from their photos does not match this card. "
                      "Press Send to put them in Review.",
                      "1 copy held back: the name read from the photo does not match this card. "
                      "Press Send to put it in Review."],
                     "each held row's line counts its copies")
        checks.equal([rows.get(sku, {}).get("held_for_read_copies") for sku in (DUNSPARCE_SKU, ARTICUNO_SKU)], [2, 1],
                     "each held row carries its count of held copies")
        answer = send_routes.do_send({"runs": named, "confirm": True})
        checks.equal(_pushed(DUNSPARCE_REVERSE_SKU), 1, "precondition: the undisputed card went")
        checks.equal(sorted(answer["send"]["disputed"]), ["Articuno - 161/159", "Dunsparce (2 copies)"],
                     "the answer names each held card once, with its count")
        checks.equal(answer["send"].get("disputed_copies"), 3, "the answer counts the held copies behind the two names")
        try:
            send_routes.do_send({"runs": named, "confirm": True})
            said = "nothing was refused"
        except Exception as caught:  # noqa: BLE001 - the refusal's own words are the subject
            said = str(caught)
        checks.ok(any(f"does not match: {names}." in said for names in
                      ("Dunsparce (2 copies); Articuno - 161/159", "Articuno - 161/159; Dunsparce (2 copies)")),
                  "the refusal names them once each, set apart by semicolons", said)

        # One question closed and two open: the closed card goes, and only the open ones are held and asked about.
        with Store().write() as writable:
            writable.review.entries[master.position_key(3, 3)].cleared_by_human = True
        try:
            answer = send_routes.do_send({"runs": named, "confirm": True})["send"]
        except Exception as caught:  # noqa: BLE001 - a refused send fails the asserts below, in their own words
            answer = {"refused": str(caught)}
        checks.equal(_pushed(ARTICUNO_SKU), 1, "the card whose question a person closed goes")
        checks.equal(answer.get("disputed"), ["Dunsparce (2 copies)"],
                     "the answer holds apart the cards that still have a question")
        checks.equal(sorted(key for key, entry in Store().read().review.entries.items() if not entry.cleared_by_human),
                     [master.position_key(3, 1), master.position_key(3, 2)],
                     "only the cards with an open question are in Review")

    with run_folder() as run, isolated_home(run), send_portal() as portal, _case(
        checks, "send: a held card that is kept off"
    ):
        _seed_sync()
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0})
        run_dir, _ = seam_run(checks, [
            (3, 1, "Dunsparce", "120", "normal"), (3, 3, "Articuno", "161", None),
            (3, 4, "Dunsparce", "120", "reverse_holo"),
        ])
        with Store().write() as writable:
            for index in (1, 3):
                writable.inventory.record_identification(
                    master.position_key(3, index), name="Charizard", number="4", printed_total="102",
                    confidence="high",
                )
        _typed(DUNSPARCE_SKU, {"withheld": "keeping"})
        rows = {one["sku"]: one for one in pipeline_routes.do_pipeline_worklist([])["skus"]}
        under = {sku: str(rows.get(sku, {}).get("nothing_to_add") or "") for sku in (DUNSPARCE_SKU, ARTICUNO_SKU)}
        checks.ok(under[ARTICUNO_SKU].startswith("Held back"), "control: a held card not kept off is under the held heading",
                  under[ARTICUNO_SKU])
        checks.ok(not any(words in under[DUNSPARCE_SKU] for words in ("Held back", "Review", "already at TCGplayer")),
                  "a held card that is kept off is filed with what he keeps off, never under a heading that asks for "
                  "Review or calls it listed", under[DUNSPARCE_SKU])
        answer = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        checks.equal(_pushed(DUNSPARCE_REVERSE_SKU), 1, "precondition: the undisputed card went")
        checks.equal((answer.get("disputed"), answer.get("disputed_copies")), (["Articuno - 161/159"], 1),
                     "a kept-off card is in no name and no count that asks for an answer in Review")

    # TCGPLAYER ALREADY HOLDS EVERY COPY ON HAND, so nothing is held back from it: the row only asks for the answer in Review.
    with run_folder() as run, isolated_home(run), send_portal() as portal, _case(
        checks, "send: a disputed card whose copies are all listed"
    ):
        _seed_sync()
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")])
        with Store().write() as writable:
            writable.inventory.record_identification(
                master.position_key(3, 2), name="Charizard", number="4", printed_total="102", confidence="high",
            )

        def said() -> str:
            work = pipeline_routes.do_pipeline_worklist([])
            row = next((one for one in work["skus"] if one["sku"] == DUNSPARCE_SKU), {})
            return " | ".join(str(row.get(key) or "") for key in ("held_for_read", "nothing_to_add"))

        checks.ok("held back" in said().lower(), "control: with no copy listed, the row says it is held back", said())
        _set_listing(DUNSPARCE_SKU, pushed=1)
        line = said()
        checks.ok("held back" not in line.lower(), "every copy is already listed, so no line says a copy is held back", line)
        checks.ok("Review" in line, "and the row still asks for the card's answer in Review", line)


def check_markdown_table_carries_group(checks: Checks) -> None:
    """`do_markdown_table` rows carry the SAME `group` `/pipeline/pricing`'s `live` row gives the
    same SKU, so one listing has one group on both screens (`_live_wire` is the one source).

    Three live SKUs, one shape each, and a fourth the survey saw but the newest live export lacks:
      Articuno   unsold 60 days, 13% over market: a trigger fires, `suggested`.
      Dunsparce  asks 3.00 at market 2.06: the move passes the owner's limit, `needs_you`.
      Reverse    5 days live, asking at market: nothing fires, `at_rule`.
      Gone       in the survey, not in the live export: no `group`.
    The survey's own export cells are set so the old rule (a new copy's group, off those cells) reads
    `at_rule` for Articuno and Dunsparce, which the wire does not. A `prices.json` that cannot be
    read leaves `group` absent on every row, and the table still answers: the owner's settings decide
    the group, and a default policy would guess.
    """
    checks.note("")
    checks.note("MARKDOWN TABLE — each row carries the live wire's group")
    live = {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.06", DUNSPARCE_REVERSE_SKU: "2.60"}
    asking = {ARTICUNO_SKU: "25.00", DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "2.60"}
    cells = {sku: {tcgcsv.MARKET_PRICE_COLUMN: market + "00"} for sku, market in live.items()}

    def seed() -> None:
        _write_live("20260201-000000", _live_export_priced({sku: 1 for sku in live}, asking))
        for sku, market in live.items():
            _market_reading(sku, market, "2.40" if sku == DUNSPARCE_SKU else None)
        _set_listing(ARTICUNO_SKU, first_seen_live=_noon(_day(60)))
        _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
        _set_listing(DUNSPARCE_REVERSE_SKU, first_seen_live=_noon(_day(5)))

    def table_groups() -> dict:
        _write_survey(0, (*live, "GONE"), cells)
        table = pipeline_routes.do_markdown_table(TABLE_STAMP)
        return {row["sku"]: row.get("group", "<absent>") for row in table["skus"]}

    with run_folder() as run, isolated_home(run), _case(checks, "markdown table group: readable corpus"):
        seed()
        wire = {sku: (_live_row(pipeline_routes.do_pipeline_worklist([]), sku) or {}).get("group", "<no row>")
                for sku in live}
        checks.equal(wire, {ARTICUNO_SKU: "suggested", DUNSPARCE_SKU: "needs_you", DUNSPARCE_REVERSE_SKU: "at_rule"},
                     "precondition: the live wire fires a trigger on two SKUs and leaves the third at the rule")
        checks.equal(table_groups(), {**wire, "GONE": "<absent>"},
                     "each markdown row's group is the live wire's for that SKU; a SKU the live export lacks has none")
    with run_folder() as run, isolated_home(run), _case(checks, "markdown table group: corpus unreadable"):
        seed()
        files.prices_path().parent.mkdir(parents=True, exist_ok=True)
        files.prices_path().write_text("{ not json", encoding="utf-8")
        checks.equal(table_groups(), {**dict.fromkeys(live, "<absent>"), "GONE": "<absent>"},
                     "an unreadable corpus leaves `group` absent on every row, and the rows still come")


def check_live_no_market_needs_you(checks: Checks) -> None:
    """A live listing with copies and no market price is `needs_you` on `/pipeline/pricing`'s `live`
    wire: the spec's first group is "No market price, a move past the cap, or a card at or above the
    value line", and it holds for a listing that is live as much as for a new copy.

    One Dunsparce listing, first seen 5 days ago so no trigger fires, asking 2.60, in four shapes:
    a blank market, a zero market, no reading row at all (each `needs_you`), and a market of 2.60,
    which stays `at_rule` and keeps the rule honest about the other direction.
    """
    checks.note("")
    checks.note("WORKLIST, LIVE LISTING WITH NO MARKET PRICE — needs you")
    for label, market, expected in (
        ("blank market", "", "needs_you"),
        ("zero market", "0.00", "needs_you"),
        ("no reading", None, "needs_you"),
        ("market present", "2.60", "at_rule"),
    ):
        with run_folder() as run, isolated_home(run), _case(checks, f"worklist no market: {label}"):
            _write_live("20260201-000000", _live_export_priced({DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: "2.60"}))
            _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(5)))
            if market is not None:
                _market_reading(DUNSPARCE_SKU, market)
            row = _live_row(pipeline_routes.do_pipeline_worklist([]), DUNSPARCE_SKU) or {}
            checks.equal(row.get("group", "<no row>"), expected,
                         f"{label}: a live listing with copies is filed under {expected}")
def check_send_typed_price_with_no_new_copy(checks: Checks) -> None:
    """A typed price on a live listing, sent with no new copy, is answered and goes out under the
    checks a kept suggestion meets (queue item 112: a typed live price with no new copy sends as a
    price-only row): a reading from today
    (`readings_stale`) and a price within the cap of the live price (`suggestion_past_cap`, the
    one cap check).

    Articuno is live at 22.03. Three presses, each its own home:
      24.00, reading from today    answered: a price-only row, posted "emit-price", replacing 22.03
      24.00, reading from yesterday  refused readings_stale; no row, no posting
      40.00, reading from today    refused suggestion_past_cap (82% from 22.03); no row, no posting

    A fourth press names a batch that does not hold Articuno, as the screen narrowed to one batch does: the typed price
    goes beside that batch's new copy, as it does with no batch narrowed. The screen saves no price for a card outside its
    batches, so the published send saves it, where a copy of the card is still in a box.
    """
    checks.note("")
    checks.note("SEND, TYPED PRICE ONLY — a live listing's typed price needs no new copy, and meets the same checks")

    def press(price: str, *, reading_at: Optional[int], told: bool = False):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            _one_copy_live(checks, portal)
            _market_reading(ARTICUNO_SKU, "22.03", "22.98", at=reading_at)
            _typed(ARTICUNO_SKU, price)
            outcome = _outcome(lambda: send_routes.do_send({
                "runs": [],
                "confirm": True,
                "prices": [{"sku": ARTICUNO_SKU, "price": price, "was": "22.03"}],
            }), any_error=told)
            return outcome, _rows(portal), [(p["price"], p["replaced"], p["source"]) for p in _postings(ARTICUNO_SKU)]

    with _case(checks, "send: typed price, no new copy, fresh reading"):
        outcome, rows, postings = press("24.00", reading_at=None)
        checks.equal(outcome[0] if outcome[0] == "refused" else "answered", "answered",
                     f"a typed price alone is answered, not refused (got {outcome[1] if outcome[0] == 'refused' else ''})")
        checks.equal(rows, {ARTICUNO_SKU: ("0", "24.00")}, "it goes out as a price-only row at the typed price")
        checks.equal(postings, [("22.03", None, "emit"), ("24.00", "22.03", "emit-price")],
                     "and posts as \"emit-price\", naming the 22.03 it replaced")
    with _case(checks, "send: typed price, no new copy, reading from yesterday"):
        outcome, rows, postings = press("24.00", reading_at=_yesterday_at(), told=True)
        code, _, said = str(outcome[1]).partition(": ")
        checks.equal((outcome[0], code), ("refused", "readings_stale"),
                     "a typed price over a reading from an earlier day is refused readings_stale")
        checks.ok("suggest" not in said.lower(), "the refusal of a typed price never speaks of a suggestion", said)
        checks.equal((rows, postings), ({}, [("22.03", None, "emit")]), "and nothing reaches TCGplayer or the postings")
    with _case(checks, "send: typed price, no new copy, past the cap"):
        outcome, rows, postings = press("40.00", reading_at=None)
        checks.equal(outcome, ("refused", "suggestion_past_cap"),
                     "a typed price more than the cap from the live price is refused suggestion_past_cap")
        checks.equal((rows, postings), ({}, [("22.03", None, "emit")]), "and nothing reaches TCGplayer or the postings")
    with _case(checks, "send: typed price on a card outside the open batch"), run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        _one_copy_live(checks, portal)
        other, _ = seam_run(checks, [(4, 1, "Dunsparce", "120", "reverse_holo")])
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 0},
            {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.50"},
        )
        checks.equal(_answer_for(ARTICUNO_SKU), None, "precondition: the screen saved no price for this card")
        outcome = _outcome(lambda: send_routes.do_send({
            "runs": [other.directory.name],
            "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03"}],
        }), any_error=True)
        checks.ok(outcome[0] == "answered", "the press the screen counted is answered, not refused",
                  f"refused: {outcome[1]}")
        if outcome[0] == "answered":
            checks.equal(_rows(portal).get(ARTICUNO_SKU), ("0", "24.00"),
                         "the typed price goes as a price-only row")
            checks.ok(DUNSPARCE_REVERSE_SKU in _rows(portal), "and the open batch's new copy goes with it",
                      f"rows sent: {_rows(portal)!r}")
        held = corpus.Corpus.read().answers.get(ARTICUNO_SKU)
        checks.equal(None if held is None else (held.value, held.source), ("24.00", None),
                     "the sent typed price is saved as the card's price, as one he typed")
    with _case(checks, "send: typed price on a card with no copy in a box"), run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        _one_copy_live(checks, portal)
        with Store().write() as writable:
            for card in writable.inventory.copies_on_hand(ARTICUNO_SKU):
                writable.inventory.set_state(master.position_key(card.box, card.index), master.SOLD)
        checks.equal(Store().read().inventory.copies_on_hand(ARTICUNO_SKU), [], "precondition: no copy is in a box")
        _market_reading(ARTICUNO_SKU, "22.03", "22.98")
        send_routes.do_send({"runs": [], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03"}]})
        checks.equal(_rows(portal).get(ARTICUNO_SKU), ("0", "24.00"), "precondition: the typed price went")
        checks.equal(_answer_for(ARTICUNO_SKU), None, "a listing with no copy in a box saves nothing")


def check_live_listing_rewritten_under_one_name(checks: Checks) -> None:
    """`_newest_live_listing` reads the newest live export again when a fetch rewrites its file under the same name.

    `do_live_export` names its file to the second, so a second fetch in the same second rewrites a name the
    read already holds. The read keys its cache on the file's content, so the read after the rewrite lists the
    rewritten rows. A file removed between reads reads as no listing.
    """
    checks.note("")
    checks.note("LIVE LISTING, REWRITTEN UNDER ITS NAME — the read follows the file's content, not its name")
    stamp = "20260301-000000"
    with run_folder() as run, isolated_home(run):
        folder = files.inventory_dir() / pipeline_routes.LIVE_DIR
        glob = f"{pipeline_routes.LIVE_PREFIX}*.csv"
        path = folder / f"{pipeline_routes.LIVE_PREFIX}{stamp}.csv"
        first_body = _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: "2.50"})
        _write_live(stamp, first_body)
        _, first = pipeline_routes._newest_live_listing()
        checks.equal(first.get(ARTICUNO_SKU), ("2.50", 1), "precondition: the first read lists Articuno at 2.50 with one copy")

        rewritten_body = _live_export_priced({ARTICUNO_SKU: 4}, {ARTICUNO_SKU: "12.75"})
        checks.ok(len(rewritten_body) != len(first_body), "precondition: the rewrite is a different size on disk")
        _write_live(stamp, rewritten_body)
        checks.equal(sorted(folder.glob(glob)), [path], "scope: the folder holds one export, under the same name")
        checks.equal(path.read_bytes(), rewritten_body, "scope: that export holds the rewritten bytes")
        _, second = pipeline_routes._newest_live_listing()
        checks.equal(
            second.get(ARTICUNO_SKU), ("12.75", 4),
            "a rewrite under the same name is read again: Articuno at 12.75 with four copies, not the first read's rows",
        )

        for old in folder.glob(glob):
            old.unlink()
        checks.equal(sorted(folder.glob(glob)), [], "scope: no export is on disk once the file is removed")
        checks.equal(
            pipeline_routes._newest_live_listing(), (None, {}),
            "an export removed between reads reads as no listing",
        )


def _adding_world(checks: Checks, portal, *, live_price: str = "2.50", runs_count: int = 1) -> list:
    """Dunsparce has two cards and one copy already live at `live_price`, so a send ADDS a copy and MOVES a
    live one. `runs_count=2` puts an Articuno card in a second run. Returns the run names. The shared step for a kept
    suggestion that rides with new copies."""
    names = [seam_run(checks, [(3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal")])[0].name]
    if runs_count == 2:
        names.append(seam_run(checks, [(4, 1, "Articuno", "161", None)])[0].name)
    portal["live"] = _live_export_priced({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 1}, {DUNSPARCE_SKU: live_price})
    portal["rows"].clear()
    return names


def _adding_send(names: list, price: str, *, was: str = "2.50", **fields) -> dict:
    """The body the screen posts for a kept suggestion on a row that adds a copy: the price, named as a suggestion, and
    the live copy it moves."""
    return {
        "runs": names,
        "confirm": True,
        "prices": [{"sku": DUNSPARCE_SKU, "price": price, "was": was, "source": "suggested", **fields}],
        "moves": [{"sku": DUNSPARCE_SKU, "price": price, "copies": 1, "was": was}],
    }


def _answer_for(sku: str):
    """The store's saved answer for `sku`, or None."""
    held = corpus.Corpus.read().answers.get(sku)
    return None if held is None else held.value


def check_send_suggestion_with_new_copies(checks: Checks) -> None:
    """A kept suggestion on a card with a copy to add meets every check a suggestion meets, and its new copy and its
    live copy go at one price (`docs/specs/pricing-suggest.md`). Each press is its own case:

      in the limit   both go at 2.06, and the store holds 2.06 once it is live (one run, then two)
      drifted        drawn at 2.08, rebuilt 2.06: both go at 2.06, named under `moved`
      changed, gone  drawn at 2.40, or no market at all: the card is left out, its new copy waits, the rest goes
      past the cap   refused with no kept tick; sent with one, and the tick is then forgotten
    """
    checks.note("")
    checks.note("SEND, A SUGGESTION WITH NEW COPIES — one price for the new copy and the live one, under every check")
    for label, runs_count in (("one run", 1), ("two runs", 2)):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: suggestion with new copies, in the limit, {label}"):
                names = _adding_world(checks, portal, runs_count=runs_count)
                _seed_send_suggestions()
                # The saved price is the live one, so the new copy goes at 2.06 only if the press prices it at the suggestion.
                _typed(DUNSPARCE_SKU, "2.50")
                outcome = _outcome(lambda names=names: send_routes.do_send(_adding_send(names, "2.06")), any_error=True)
                checks.ok(outcome[0] == "answered", f"{label}: an in-limit suggestion with a new copy is answered",
                          f"refused: {outcome[1]}")
                checks.equal(_rows(portal).get(DUNSPARCE_SKU), ("1", "2.06"), f"{label}: the new copy goes at the suggestion")
                checks.equal(_answer_for(DUNSPARCE_SKU), "2.06", f"{label}: and the store holds that price once it is live")

    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: suggestion with new copies, drifted"):
            names = _adding_world(checks, portal)
            _seed_send_suggestions()
            outcome = _outcome(lambda: send_routes.do_send(_adding_send(names, "2.08")), any_error=True)
            checks.ok(outcome[0] == "answered", "two cents of drift is answered, the move too", f"refused: {outcome[1]}")
            checks.equal(_rows(portal).get(DUNSPARCE_SKU), ("1", "2.06"), "the new copy and the live one go at the fresh 2.06")
            if outcome[0] == "answered":
                checks.equal([(m["sku"], m["was"], m["price"]) for m in outcome[1].get("moved") or []],
                             [(DUNSPARCE_SKU, "2.08", "2.06")], "named under `moved`")

    for label, gone in (("changed past the drift", False), ("gone", True)):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: suggestion with new copies, {label}"):
                names = _adding_world(checks, portal, runs_count=2)
                if not gone:
                    _seed_send_suggestions()
                outcome = _outcome(lambda names=names: send_routes.do_send(_adding_send(names, "2.40")), any_error=True)
                checks.ok(outcome[0] == "answered", f"{label}: the rest of the press still goes", f"refused: {outcome[1]}")
                if outcome[0] == "answered":
                    checks.equal([m["sku"] for m in outcome[1].get("left_out") or []], [DUNSPARCE_SKU],
                                 f"{label}: Dunsparce is named under `left_out`")
                checks.equal(DUNSPARCE_SKU in _rows(portal), False, f"{label}: no Dunsparce row, so its new copy waits")
                checks.equal(_rows(portal).get(ARTICUNO_SKU, ("", ""))[0], "1", f"{label}: Articuno's new copy goes")
                checks.equal(_answer_for(DUNSPARCE_SKU), None, f"{label}: and no price is saved for Dunsparce")

    # A CARD LEFT OUT FOR ITS TICK WAITS THE SAME WAY: its new copy and the move of its live one.
    for label, market, value_line in (
        ("a tick taken off, 2.06", "2.06", None),
        ("a tick taken off, 2.20", "2.20", None),
        ("a tick dropped in Needs you, 2.06", "2.06", "2.00"),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: suggestion with new copies, {label}"):
                names = _adding_world(checks, portal, runs_count=2)
                _seed_send_suggestions()
                _market_reading(DUNSPARCE_SKU, market, "2.40")
                dropped = value_line is not None
                if dropped:
                    book = corpus.Corpus.read()
                    book.value_line = value_line
                    book.write()
                tick = {"price": market, "asking": "2.50", "on": dropped, "group": "needs_you" if dropped else "suggested"}
                pipeline_routes.do_pricing_ticks({"ticks": {DUNSPARCE_SKU: tick}})
                checks.ok(DUNSPARCE_SKU in corpus.read_ticks(), f"precondition ({label}): the press on the tick is kept")
                if dropped:
                    pipeline_routes.do_pricing_ticks({"ticks": {}, "drop": [DUNSPARCE_SKU]})
                body = _adding_send(names, market, **({"ticked": True} if dropped else {}))
                outcome = _outcome(lambda body=body: send_routes.do_send(body), any_error=True)
                checks.ok(outcome[0] == "answered", f"{label}: the rest of the press still goes", f"refused: {outcome[1]}")
                if outcome[0] == "answered":
                    checks.equal([(m["sku"], m.get("why")) for m in outcome[1].get("left_out") or []],
                                 [(DUNSPARCE_SKU, "unticked")], f"{label}: Dunsparce is named under `left_out`")
                checks.equal(_rows(portal).get(DUNSPARCE_SKU), None, f"{label}: no new copy is added and no live copy moves")
                checks.equal(_rows(portal).get(ARTICUNO_SKU, ("", ""))[0], "1", f"{label}: Articuno's new copy goes")

    # NO BOX ON THE ROW: copies to add, and the price he saved (2.50) is not the 2.65 TCGplayer shows now. No tick or
    # second press answers that, and a second press moves the live copy to the saved price, so the words say so. The
    # control saved 2.65, so its row has a box and it is named for what happened to it.
    for label, saved, untick, price, typed in (
        ("its tick taken off", "2.50", True, "2.06", {}),
        ("its suggestion changed", "2.50", False, "2.40", {}),
        ("its tick taken off, saved at TCGplayer's price", "2.65", True, "2.06", {}),
        ("its tick taken off, a typed quantity of 0", "2.50", True, "2.06", {"quantities": {DUNSPARCE_SKU: 0}}),
    ):
        for runs_count in (1, 2):
            with run_folder() as run, isolated_home(run), send_portal() as portal:
                _seed_sync()
                with _case(checks, f"send: saved price, {label}, {runs_count} run"):
                    names = _adding_world(checks, portal, live_price="2.65", runs_count=runs_count)
                    _seed_send_suggestions()
                    _typed(DUNSPARCE_SKU, saved)
                    if untick:
                        pipeline_routes.do_pricing_ticks(
                            {"ticks": {DUNSPARCE_SKU: {"price": "2.06", "asking": "2.65", "on": False, "group": "suggested"}}})
                    try:
                        answer = send_routes.do_send(dict(_adding_send(names, price), **typed))
                        said, left = "", answer.get("left_out") or []
                    except pipeline_routes.PipelineRefusal as caught:
                        said, left = str(caught), (caught.data or {}).get("left_out") or []
                    boxless = saved == "2.50"
                    why = "saved_price" if boxless else "unticked"
                    # `adds` false: a second press adds no copy and moves no price, so no sentence offers one.
                    named = (saved, "2.65", not typed) if boxless else (None, None, None)
                    checks.equal([(m["sku"], m.get("why"), m.get("saved"), m.get("live"), m.get("adds")) for m in left],
                                 [(DUNSPARCE_SKU, why, *named)], f"{label}: why the card stayed out")
                    checks.equal(_rows(portal).get(DUNSPARCE_SKU), None, f"{label}: no new copy is added and no live copy moves")
                    if runs_count == 2:
                        checks.equal((said, _rows(portal).get(ARTICUNO_SKU, ("", ""))[0]), ("", "1"), f"{label}: the other card goes")
                        continue
                    words = ("TCGplayer shows $2.65 now. Your saved price is $2.50, so its row has no tick box. To send a new price, type it."
                             if typed else
                             "TCGplayer shows $2.65 now. Sending again adds its new copies and moves its live copies to your saved price, $2.50. "
                             "To keep $2.65, type it first.")
                    checks.equal((words in said, "saved price" in said), (boxless, boxless),
                                 f"{label}: the refusal names the saved price only for a row with no box")
                    checks.ok("Tick it" not in said and "send again" not in said, f"{label}: it asks for no tick and no resend", said)

    for label, ticked in (("no kept tick", False), ("a kept tick", True)):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: suggestion with new copies, past the cap, {label}"):
                names = _adding_world(checks, portal, live_price="3.00")
                _seed_send_suggestions()
                if ticked:
                    pipeline_routes.do_pricing_ticks({"ticks": {DUNSPARCE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": "needs_you"}}})
                    checks.ok(DUNSPARCE_SKU in corpus.read_ticks(), "precondition: the tick is kept before the press")
                body = _adding_send(names, "2.06", was="3.00", **({"ticked": True} if ticked else {}))
                outcome = _outcome(lambda body=body: send_routes.do_send(body))
                if not ticked:
                    checks.equal(outcome, ("refused", "suggestion_past_cap"), "past the cap with no tick is refused")
                    checks.equal(_rows(portal), {}, "and no row, new copy or move, reaches TCGplayer")
                    continue
                checks.equal(outcome[0] if outcome[0] == "refused" else "answered", "answered",
                             f"the ticked move is answered (got {outcome[1] if outcome[0] == 'refused' else ''})")
                checks.equal(_rows(portal).get(DUNSPARCE_SKU), ("1", "2.06"), "the new copy and the live one go at 2.06")
                checks.equal(DUNSPARCE_SKU in corpus.read_ticks(), False, "and the tick of a sent card is forgotten")


def check_send_saves_the_suggestion_only_once_live(checks: Checks) -> None:
    """A kept suggestion is saved as the card's price by a published send, over an older price too, and by nothing else:
    not a refused press, not a press TCGplayer turns away, not a download. An answer saved while the press ran stays.
    Where nothing went, or the answers from before the press could not be read, the price file is not written."""
    checks.note("")
    checks.note("SEND, THE SAVED PRICE — a kept suggestion is the card's price once it is live, and never before")

    posted: list = []  # each press's Dunsparce postings, before the line leaves any out

    def press(*, mode: str = "", price: str = "2.06", check_finds: Optional[int] = None, typed: bool = False) -> tuple:
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(DUNSPARCE_SKU, "2.75")
            if mode == "failed":
                portal["refuse"].add("movetolive")
            body = {"runs": [], "confirm": True,
                    "prices": [{"sku": DUNSPARCE_SKU, "price": price, "was": "2.50",
                                **({} if typed else {"source": "suggested"})}]}
            if mode == "download":
                body = {"runs": [], "download": True, "prices": body["prices"]}
            outcome = _outcome(lambda: send_routes.do_send(body), any_error=True)
            if check_finds is not None:
                # The live check past the wait: TCGplayer still asks 2.50, over `check_finds` live copies.
                _age_receipt(outcome[1]["send"]["stamp"])
                portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: check_finds},
                                                     {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "2.50"})
                send_routes.do_live_check({})
                priced = send_routes._receipts()[0][1].get("price_check") or {}
                found = [name for name in ("missing", "gone")
                         if DUNSPARCE_SKU in {str(row.get("sku")) for row in priced.get(name) or []}]
                checks.equal(found, ["missing" if check_finds else "gone"], "precondition: what the live check says")
            posted.append([p["price"] for p in _postings(DUNSPARCE_SKU)])
            _bucket(DUNSPARCE_SKU, "month", _day(1).isoformat(), "2.06")
            line = [p["price"] for p in pipeline_routes.do_product_history(DUNSPARCE_SKU)["asking_postings"]]
            return outcome, _answer_for(DUNSPARCE_SKU), line

    with _case(checks, "send: a published suggestion replaces an older price"):
        outcome, saved, line = press()
        checks.ok(outcome[0] == "answered", "the press is answered", f"refused: {outcome[1]}")
        checks.equal(saved, "2.06", "a published suggestion on a card with nothing to add replaces the old 2.75")
        checks.equal(line[-1:], ["2.06"], "and the card's asking line ends on the published price")
    with _case(checks, "send: a refused press saves nothing"):
        outcome, saved, line = press(price="2.20")
        checks.ok(outcome[0] == "refused" and outcome[1].startswith("suggestion_changed"), "precondition: refused",
                  f"got: {outcome}")
        checks.equal(saved, "2.75", "a refused press leaves the older price")
    with _case(checks, "send: a press TCGplayer turns away saves nothing"):
        outcome, saved, line = press(mode="failed")
        checks.equal(saved, "2.75", "a press that did not publish leaves the older price")
        checks.ok("2.06" in posted[-1], "precondition: the press wrote its posting", f"{posted[-1]!r}")
        checks.ok("2.06" not in line, "a price TCGplayer turned away is not on the card's asking line", f"{line!r}")
    with _case(checks, "send: a download saves nothing"):
        outcome, saved, line = press(mode="download")
        checks.ok(outcome[0] == "answered", "precondition: the download is written", f"refused: {outcome[1]}")
        checks.equal(saved, "2.75", "a download leaves the older price")
    for label, mode in (("turned away", "failed"), ("a download", "download")):
        with _case(checks, f"send: a typed price, {label}, saves nothing"):
            outcome, saved, line = press(mode=mode, typed=True)
            checks.equal(saved, "2.75", f"a typed price that did not publish ({label}) leaves the older price")
    with _case(checks, "send: a published price the live check does not find leaves the asking line"):
        outcome, saved, line = press(check_finds=1)
        checks.ok("2.06" in posted[-1], "precondition: the press wrote its posting", f"{posted[-1]!r}")
        checks.ok("2.06" not in line, "a published price the live check lists as missing is not on the line", f"{line!r}")
    with _case(checks, "send: a published price on a card that sold out stays on the asking line"):
        outcome, saved, line = press(check_finds=0)
        checks.equal(line[-1:], ["2.06"], "a published price the live check lists as gone stays on the line")

    for what, source, meanwhile in (
        ("an answer saved while the press ran is not written over", {"source": "suggested"}, "9.99"),
        ("a price saved while a typed price was sent is not written over", {}, "9.99"),
        ("a hold saved while a typed price was sent is not written over", {}, {"withheld": "keeping"}),
    ):
        with run_folder() as run, isolated_home(run), send_portal() as portal:
            _seed_sync()
            with _case(checks, f"send: {what}"):
                _one_copy_live(checks, portal)
                _seed_send_suggestions()
                _typed(DUNSPARCE_SKU, "2.75")
                real = send_routes._write_and_send

                def saved_meanwhile(*args, real=real, meanwhile=meanwhile, **kwargs):
                    answer = real(*args, **kwargs)
                    _typed(DUNSPARCE_SKU, meanwhile)
                    return answer

                send_routes._write_and_send = saved_meanwhile
                try:
                    send_routes.do_send({"runs": [], "confirm": True, "prices": [
                        {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", **source}]})
                finally:
                    send_routes._write_and_send = real
                checks.equal(_rows(portal), {DUNSPARCE_SKU: ("0", "2.06")}, "precondition: the price went")
                checks.equal(_answer_for(DUNSPARCE_SKU), meanwhile, "what was saved during the press stands")

    kept = {DUNSPARCE_SKU: "2.06", ARTICUNO_SKU: "19.99"}
    both = {"prices": {DUNSPARCE_SKU: "2.06"}, "copies": {ARTICUNO_SKU: 1}}
    for label, before, record, went in (
        ("nothing went", dict.fromkeys(kept), {}, []),
        ("the answers from before the press are not known", None, both, sorted(kept)),
    ):
        with run_folder() as run, isolated_home(run), _case(checks, f"send: {label}"):
            with mock.patch.object(corpus.Corpus, "write", autospec=True) as write:
                answered = send_routes._keep_suggested_prices(kept, before, record)
            checks.equal(answered, went, f"{label}: the answer is the SKUs that went, sorted")
            checks.equal(write.call_count, 0, f"{label}: and the price file is not written")


def check_send_keeps_a_sent_suggestion_apart_from_a_typed_price(checks: Checks) -> None:
    """A sent suggestion is its card's price (D273), and it is still not a price the owner typed. `GET /pricing` says so
    with `source: "suggested"`, the word a named price carries, and Clear Typed Prices neither counts nor removes it. A
    price he types over it is his own."""
    checks.note("")
    checks.note("SEND, WHOSE PRICE IT IS — a sent suggestion is not counted as typed")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "send: a sent suggestion is not a typed price"):
            _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _typed(ARTICUNO_SKU, "23.00")
            send_routes.do_send({"runs": [], "confirm": True, "prices": [
                {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}]})

            def read():
                seen = pipeline_routes.do_pricing_corpus()
                return seen, seen["corpus"]["skus"].get(DUNSPARCE_SKU) or {}, seen["clearable"]["days"]

            seen, answer, clearable = read()
            checks.equal(answer.get("value"), "2.06", "control: the sent suggestion is still the card's price")
            checks.ok(ARTICUNO_SKU in clearable, "control: a typed price is counted as typed")
            checks.equal(answer.get("source"), postings.SUGGESTED, "the price read says it is a suggestion, not typed")
            checks.ok(DUNSPARCE_SKU not in clearable, "Clear Typed Prices does not count it")
            pipeline_routes.do_pricing_corpus_write({"corpus": seen["corpus"], "revision": seen["revision"]})
            seen, answer, clearable = read()
            checks.ok(DUNSPARCE_SKU not in clearable, "nor after the screen saves the whole document back")
            pipeline_routes.do_pricing_clear({})
            seen, answer, clearable = read()
            checks.ok(ARTICUNO_SKU not in seen["corpus"]["skus"], "control: the clear removes the typed price")
            checks.equal(answer.get("value"), "2.06", "and the clear leaves the sent suggestion")
            document = seen["corpus"]
            document["skus"][DUNSPARCE_SKU] = {"value": "2.40"}
            pipeline_routes.do_pricing_corpus_write({"corpus": document, "revision": seen["revision"]})
            seen, answer, clearable = read()
            checks.ok(DUNSPARCE_SKU in clearable and answer.get("source") is None,
                      "a price he types over it is counted as typed", str(answer))


def check_send_long_refusals_give_a_count(checks: Checks) -> None:
    """A refusal that names hundreds of cards is a wall he cannot read. It gives the count and names a few."""
    checks.note("")
    checks.note("SEND, HUNDREDS REFUSED — the count and a few names, never every card")
    skus = [str(9100000 + i) for i in range(200)]
    names = {sku: f"Card{i:03d}" for i, sku in enumerate(skus)}

    def judge(label, call, want):
        try:
            call()
            code, said = "answered", ""
        except pipeline_routes.PipelineRefusal as caught:
            code, said = caught.code, str(caught)
        named = set(re.findall(r"Card\d{3}|91\d{5}", said))
        checks.equal(code, want, f"control, {label}: refused for this reason")
        checks.ok(re.search(r"\b200\b", said) is not None, f"{label}: the refusal gives the count", said[:200])
        checks.ok(1 <= len(named) <= 10, f"{label}: it names a few cards, not every one", f"{len(named)} named")
        checks.ok("suggested" not in said, f"{label}: a price he typed is not called suggested", said[:200])

    with _case(checks, "send: 200 stale readings"):
        drawn = SimpleNamespace(readings=SimpleNamespace(entries={
            sku: Reading("2.00", _yesterday_at(), "live-x.csv", KIND_LIVE, names[sku]) for sku in skus}))
        # Typed rows: a press with no run checks them too.
        payload = {"runs": [], "prices": [{"sku": sku, "price": "2.00", "was": "2.00"} for sku in skus]}
        judge("stale readings", lambda: send_routes._refuse_stale_readings(payload, drawn, "sent"), "readings_stale")
    with run_folder() as run, isolated_home(run), _case(checks, "send: 200 prices past the limit"):
        source = tcgcsv.read_export(FIXTURE_EXPORT)
        template = source.by_sku()[DUNSPARCE_SKU]
        rows = [{**template, tcgcsv.SKU_COLUMN: sku, tcgcsv.NAME_COLUMN: names[sku],
                 tcgcsv.LIVE_QUANTITY_COLUMN: "1", tcgcsv.PRICE_COLUMN: "1.00"} for sku in skus]
        path = files.inventory_dir() / "past-cap.csv"
        path.parent.mkdir(parents=True, exist_ok=True)
        tcgcsv.write_csv(path, source.header, rows)
        # One kept suggestion that no rebuild has, so the refusal also has a card left out to carry.
        dropped = {"sku": ARTICUNO_SKU, "price": "9.00", "was": "1.00", "source": "suggested"}
        over = {"runs": [], "prices": [{"sku": sku, "price": "9.00", "was": "1.00"} for sku in skus] + [dropped]}
        stored = Store().read()
        refused = {}

        def past_limit():
            try:
                send_routes._refuse_past_cap(over, path, "sent", stored)
            except pipeline_routes.PipelineRefusal as caught:
                refused.update(said=str(caught), data=caught.data or {})
                raise

        judge("past the limit", past_limit, "suggestion_past_cap")
        said = refused.get("said", "")
        checks.ok(len(re.findall(r"Card\d{3}", said)) == 3 and "and 197 more" in said,
                  "past the limit: it names three cards and counts the rest", said[:300])
        checks.equal([row["sku"] for row in refused.get("data", {}).get("left_out") or []], [ARTICUNO_SKU],
                     "past the limit: the refusal carries the card left out")


def check_send_gone_cards_are_counted(checks: Checks) -> None:
    """The cards a send skips because the store no longer has them, beside a refusal: set apart from its cause, each
    name once with its copies, never one comma list, and past three names a count and three of them."""
    checks.note("")
    checks.note("SEND, CARDS NO LONGER IN THE STORE — set apart from the cause, and counted past three names")

    def said(names):
        return send_routes._beside_words(json.dumps({"send_gone": {"names": names, "cids": list(range(len(names)))}}))

    with _case(checks, "send: three gone cards, two of one name"):
        checks.equal(said(["Spinning Axe", "Spinning Axe", "Neeko, Bleeding In"]),
                     " Separately, Spinning Axe, 2 copies; Neeko, Bleeding In are no longer in the store.",
                     "up to three names: each once with its copies, apart from the cause")
    with _case(checks, "send: six gone cards under four names"):
        checks.equal(said(["Neeko, Bleeding In", "Neeko, Bleeding In", "Spinning Axe", "Articuno", "Dunsparce", "Dunsparce"]),
                     " Separately, 6 copies (Neeko, Bleeding In, 2 copies; Spinning Axe; Articuno; and 2 more)"
                     " are no longer in the store.",
                     "past three names: the count of copies, three names with their copies, and the copies left over")
    with _case(checks, "send: 57 gone copies under five names"):
        checks.equal(said(["Neeko, Bleeding In"] * 50 + ["Spinning Axe"] * 3 + ["Articuno"] * 2 + ["Dunsparce", "Kled"]),
                     " Separately, 57 copies (Neeko, Bleeding In, 50 copies; Spinning Axe, 3 copies; Articuno, 2 copies;"
                     " and 2 more) are no longer in the store.",
                     "57 copies are called copies, never cards")


CHECKS = (
    check_send_keeps_a_sent_suggestion_apart_from_a_typed_price,
    check_send_long_refusals_give_a_count,
    check_send_gone_cards_are_counted,
    check_worklist_carries_live_listings,
    check_worklist_without_runs_reads_newest_export,
    check_worklist_market_on_listing_day,
    check_send_takes_suggestions_with_no_run,
    check_send_suggestion_beside_typed_price,
    check_send_refuses_suggestion_past_cap,
    check_send_past_cap_needs_a_tick,
    check_send_suggestion_changed,
    check_send_suggestion_drift,
    check_send_suggestion_drift_live_moved,
    check_send_live_moved_note_source_and_tick,
    check_send_suggestion_other_game,
    check_download_split_other_game,
    check_send_past_cap_on_sent_price,
    check_send_held_drift_names_held,
    check_emit_suggestion_columns_differ,
    check_send_refused_price_says_card_cause_and_step,
    check_send_empty_runs_without_prices_refused,
    check_product_history_asking_postings,
    check_send_refuses_repeated_sku_price,
    check_emit_repeated_sku_price_file,
    check_send_refuses_stale_readings,
    check_send_with_run_refuses_stale_readings,
    check_send_held_suggestion_left_out,
    check_send_zero_run_held_suggestion_takes_the_copy_off,
    check_send_two_held_suggestions_read_as_two,
    check_worklist_no_runs_corrupt_corpus,
    check_worklist_live_listing_card_facts,
    check_worklist_new_copy_group,
    check_worklist_group_follows_rule_price,
    check_live_capped_reason_names_the_cap,
    check_disputed_card_is_not_offered_and_is_named,
    check_markdown_table_carries_group,
    check_live_no_market_needs_you,
    check_send_typed_price_with_no_new_copy,
    check_live_listing_rewritten_under_one_name,
    check_send_suggestion_with_new_copies,
    check_send_saves_the_suggestion_only_once_live,
)


if __name__ == "__main__":
    # `PYTHONPATH=<repo root> python3 harness/tests/t7/one_list_wire.py [check ...]`: this group's checks, or
    # only the named ones, under the one runner's rules (`hermetic`, refused network). The exit code is the
    # verdict. A name this group does not hold is refused, never silently skipped.
    import sys

    from harness.tests import t7_store_and_seams

    picked = set(sys.argv[1:])
    unknown = sorted(picked - {check.__name__ for check in CHECKS})
    if unknown:
        print(f"not a check in this group: {', '.join(unknown)}")
        sys.exit(2)
    result = t7_store_and_seams.run(order=lambda _: [c for c in CHECKS if not picked or c.__name__ in picked])
    print(result.detail)
    sys.exit(0 if result.passed else 1)
