"""One SKU as `#/pricing` draws it — the row `pricing.json` carries, built in ONE place.

WHY IT LEFT `cli/cmd_join.py`. That module's `_pricing_table` built this dict inline and was
its only writer, which was true and sufficient for as long as a join was the only thing that
could produce a priceable row. It stopped being: a review answer stamps a SKU onto a card
(`server/capture_server.py:do_review_answer`), and where no joined run's table already names
that SKU there is no row for `server/pipeline_routes.py:_unsent_ledger` to count the copy
onto — so the card the operator just identified by hand reached `#/pricing` nowhere at all
until somebody pressed Join again on another screen. Measured on the owner's store
2026-09-12: **31 copies across 17 SKUs**, against 458 that folded through because a sibling
copy had happened to resolve at join time.

The route needs the same row for a SKU it found itself. Writing a second copy of this dict
there is the one thing that must not happen — twenty fields, four of them arithmetic, drifting
silently the first time either side gained one. `over_cap` and `claimed_add` exist a few
functions away precisely because two descriptions of one send disagreed once already.

SO THE SHAPE IS DECLARED HERE AND NOTHING ELSE DECLARES IT. `_pricing_table` composes the
`SkuMatch`es a join produced and calls this per match; the route composes a `SkuMatch` for a
SKU the store carries and no table names, and calls this. **The key ORDER is load-bearing and
is asserted**: `pricing.json` is written with `json.dumps(..., indent=2)`, `make demo-seed` is
deterministic from one seeded RNG so that an unchanged tree rebuilds byte-identically, and a
reordered dict would churn the repo on every CI run without changing a value.

IT COMPUTES NO PRICE AND SPENDS NO CAP. Every figure here is read off the `SkuMatch` it is
handed or off the export row that match carries; `pipeline/pricing.py` owns the arithmetic and
`server/pipeline_routes.py` overwrites the four supply fields against the live store (D156).
This is a projection, not a decision.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Optional

from pipeline import pricing, sendguard, suggest, tcgcsv

# The three buckets a row can land in, and the names the screen switches on. Re-exported
# rather than restated by callers: `app/src/types.ts:PricingSku.bucket` is the same three.
LISTABLE = "listable"
SUB_THRESHOLD = "sub_threshold"
NO_MARKET_DATA = "no_market_data"

BUCKETS = (LISTABLE, SUB_THRESHOLD, NO_MARKET_DATA)


def cell(row, column):
    """One export cell as a rendered price, or `None` where it is blank.

    Rendered through `tcgcsv.format_price` rather than passed raw, because three of the four
    price columns are FOUR-decimal in every populated cell and two are two — so a screen
    drawing them side by side without this reads `$0.0100` beside `$0.07` and loses the
    decimal column. The raw string travels too (`row`), so nothing is lost.
    """
    value = tcgcsv.parse_price(row.get(column, ""))
    return None if value is None else tcgcsv.format_price(value)


def bucket_for(match, *, below: bool, unpriced: bool) -> str:
    """Which of the three sections this row sits under.

    ASKED OF THE REPORT RATHER THAN RE-DERIVED, where a report exists. A join has already
    partitioned its matches — `report.below_threshold.skus` and `report.no_market_data` — and
    reading those sets is what keeps this projection from being a second opinion about the
    cut-off. A caller with no report (the route, for one SKU it found itself) answers the two
    questions off the match, which is where the report got them.
    """
    if unpriced:
        return NO_MARKET_DATA
    return SUB_THRESHOLD if below else LISTABLE


def sku_row(match, game: str, bucket: str, listing: Optional[dict]) -> dict:
    """One SKU as the pricing table and the pricing worklist both carry it.

    `listing` is the store's own four counters or `None` where the SKU has no listing record.
    THE FOURTH KEY IS NOT OPTIONAL (D115): `live` is the export's READING and the screen draws
    the ESTIMATE, so a payload carrying the reading alone would over-report by exactly the
    copies sold since — on the screen where the operator decides money. A derived value never
    rides a payload; the two numbers travel and the reader subtracts.
    """
    return {
        "sku": match.sku,
        "game": game,
        # VERBATIM, every cell, unmodified. D86's whole premise is the owner's
        # "I want all the data from the CSV shown when I make the decision".
        "row": dict(match.row),
        "bucket": bucket,
        "copies": match.copies,
        "add_to_quantity": match.add_to_quantity,
        "backstock": match.backstock,
        "live_before": match.live_before,
        # THE LIVE FIGURE THE CAP WAS COMPUTED FROM: the newer of the store's
        # reading and this export's (D87, amended). `live_before` beside it is
        # the export's column alone, kept because it is what the CSV says.
        "live_now": match.live_now,
        # THE COPIES THIS ROW CANNOT ADD: gone from the box, or already covered by the SKU's
        # copies out (D147). Never a choice of which copy.
        "committed": match.copies - match.sendable,
        # WHAT TCGPLAYER ACTUALLY HOLDS, AND WHY `live_before` BESIDE IT IS NOT
        # THAT NUMBER. `live_before` is the export's live column alone, which
        # reads 0 for every copy sitting on an import nobody has reconciled —
        # measured at 167 pushed copies across 72 SKUs of the owner's store,
        # zero of them live, so a screen drawing it said TCGplayer holds
        # nothing about SKUs it holds several of. `copies_out` is live plus
        # pending, per SKU and across every box. All three ship: the screen
        # names the export's own figure where it means the export, `live_now`
        # where it means what was believed, and this one where it means the
        # shelf (D59).
        "copies_out": match.copies_out,
        "at_cap": match.add_to_quantity == 0,
        # The SENTENCE, composed where the numbers are, never re-derived from
        # the three fields above. `at_cap` says a row was not written and
        # cannot say why — at the cap, or held out by an unreconciled push, or
        # every copy in this run already gone. A screen reassembling that from
        # parts is a second copy of `SkuMatch.nothing_to_add`'s reasoning with
        # nothing auditing the two against each other.
        "nothing_to_add": match.nothing_to_add,
        "condition": match.condition,
        "set_name": match.set_name,
        "name": match.name,
        "snap": {
            "market": cell(match.row, tcgcsv.MARKET_PRICE_COLUMN),
            "direct_low": cell(match.row, tcgcsv.DIRECT_LOW_COLUMN),
            "low": cell(match.row, tcgcsv.LOW_PRICE_COLUMN),
            "low_with_shipping": cell(match.row, tcgcsv.LOW_WITH_SHIPPING_COLUMN),
            "now": cell(match.row, tcgcsv.PRICE_COLUMN),
        },
        "presets": pricing.preset_prices(match.row, match.threshold),
        "rule_price": None if match.list_price is None else str(match.list_price),
        # The first copy in box-walk order and how many there are — the
        # representative photograph, named rather than picked silently, and
        # steppable on the screen. `positions` is already sorted.
        "positions": [
            {"box": pos.box, "index": pos.index, "label": pos.label}
            for pos in match.positions
        ],
        "listing": None if listing is None else dict(listing),
    }


#: The groups of the one list, top to bottom (`docs/specs/pricing-suggest.md`, section 3).
LIVE_GROUPS = ("needs_you", "suggested", "at_rule")

#: The groups a tick can be pressed in: every group but `at_rule`, whose rows hold no suggestion.
TICKABLE_GROUPS = tuple(group for group in LIVE_GROUPS if group != "at_rule")


def live_rows(listings: list, policy: dict, today: str) -> list:
    """The `live` rows of the pricing worklist: every live listing with its suggestion.

    `suggest.review` decides the group, price, source and reason; this flattens its groups, top
    to bottom, into plain wire rows and puts the listing's last sale beside them (`review` does
    not carry it). Money leaves as the two-decimal strings the export uses, `None` where there
    is none. `listings` and `policy` are `suggest.review`'s own.
    """
    card = {one["sku"]: one for one in listings}
    sold = {sku: one.get("last_sold_at") for sku, one in card.items()}
    reviewed = suggest.review(listings, policy, today)
    return [
        {
            "sku": row["sku"],
            "copies": card[row["sku"]].get("copies"),
            "asking": _money(row["asking"]),
            "last_sold_at": sold[row["sku"]],
            "name": card[row["sku"]].get("name"),
            "set_name": card[row["sku"]].get("set_name"),
            "number": card[row["sku"]].get("number"),
            "condition": card[row["sku"]].get("condition"),
            "market": _money(card[row["sku"]].get("market")),
            "low": _money(card[row["sku"]].get("low")),
            "image_url": card[row["sku"]].get("image_url"),
            "group": group,
            "price": _money(row["price"]),
            "source": row["source"],
            "reason": row["reason"],
            "reason_room": row.get("reason_room", ""),
        }
        for group in LIVE_GROUPS
        for row in reviewed[group]
    ]


def _same_asking(kept: Optional[str], now: Optional[str]) -> bool:
    """Whether TCGplayer's price is still within the send's drift of the one a tick was pressed against."""
    return kept is not None and now is not None and sendguard.drift_allowed(Decimal(kept), Decimal(now))


def with_ticks(rows: list, ticks: dict) -> list:
    """`live_rows` with the owner's kept ticks laid on: each row gains `ticked`.

    `ticked` is `True` or `False` where a kept tick (`corpus.read_ticks`) still holds, and `None`
    where the screen falls back on the group's own start. A kept tick holds while the row is still in
    the group it was pressed in AND its suggested price is within `sendguard.drift_allowed` of the
    price the tick was pressed against. A row that moved group (Suggested to Needs you) is a different
    question for the owner, and past the drift the suggestion is a different one: both read as not yet
    ticked. A row with no suggested price (a Live or Rule row), or none at all, holds none.

    AN UNTICK NEVER LAPSES with a price or a group: it holds on every suggested row until he ticks or types a price.

    A TICK ALSO LAPSES WITH THE ASKING PRICE it was pressed against: a price he has since set by hand on
    TCGplayer is one he never ticked to overwrite. A tick kept with no asking price holds nothing.
    """
    out = []
    for row in rows:
        kept = ticks.get(row["sku"])
        ticked = None
        if (
            kept is not None
            and (not kept["on"] or kept.get("group") == row.get("group"))
            and row.get("source") == suggest.SOURCE
            and row.get("price") is not None
        ):
            try:
                if not kept["on"] or (
                    sendguard.drift_allowed(Decimal(kept["price"]), Decimal(row["price"]))
                    and _same_asking(kept.get("asking"), row.get("asking"))
                ):
                    ticked = kept["on"]
            except InvalidOperation:
                ticked = None
        out.append({**row, "ticked": ticked})
    return out


def new_copy_groups(rows: list, policy: dict, today: str) -> dict:
    """SKU -> `needs_you` or `at_rule` for each unsent `sku_row`, by `suggest.review`'s rule for a
    listing that is not live: no market price, or a rule price at or above `value_line`, needs you.

    Reads the export's own cells (`row["row"]`), the ones `SkuMatch.list_price` prices from, and
    not `snap`: `snap` is the two-decimal rendering, and a rule applied to it can land a cent
    away from the `rule_price` the screen shows. A row without the cells reads as no price.
    """
    def listing(row):
        cells = row.get("row") or {}
        return {
            "sku": row["sku"],
            "market": tcgcsv.parse_price(cells.get(tcgcsv.MARKET_PRICE_COLUMN, "")),
            "low": tcgcsv.parse_price(cells.get(tcgcsv.LOW_PRICE_COLUMN, "")),
        }

    reviewed = suggest.review([listing(row) for row in rows], policy, today)
    return {one["sku"]: group for group in ("needs_you", "at_rule") for one in reviewed[group]}


def _money(value) -> Optional[str]:
    return None if value is None else tcgcsv.format_price(value)
