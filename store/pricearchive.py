"""`price_history` and `price_history_sources` — the market-history buckets this machine has
read, kept past the source's own 357-day ceiling (D219).

WHY THIS TABLE EXISTS AT ALL. `pipeline/pricehistory.py` reads `infinite-api.tcgplayer.com`'s
history endpoint, and that endpoint's own `annual` range is 357 days wide and SLIDES: a
bucket that fell out of the window yesterday cannot be asked for again at any price, from any
range, ever. Nothing in this repo captured a bucket before it aged out until this table did.
`pipeline/pricearchive.py` is the walk that reads the live endpoint and offers this module
what it found; `cli/cmd_pricearchive.py` is the press that runs the walk and writes here.

THE KEY CARRIES THE RANGE, NOT THE WIDTH, AND THAT IS THE ONE ARGUMENT THIS MODULE HAS TO
MAKE (D278). Buckets from different ranges overlap on the calendar: one calendar day is a
one-day bucket in `month` and the same day sits inside a seven-day bucket in `annual`. Those
are two different facts about that day and D278 forbids merging them. A key built from
`(sku, width_days, start)` looks like it would tell them apart, until you notice
`semiannual` and `annual` are BOTH SEVEN-DAY BUCKETS (`pipeline/pricehistory.py`) — a
width-keyed table would silently fold a semiannual bucket and an annual bucket that happen to
start on the same date into one row, exactly the D278 collision this table exists to prevent,
and it would do it precisely on the boundary where the two ranges' coverage overlaps most.
`range` is the one field the endpoint itself uses to keep these two apart, so this table keys
on it directly: `(sku, range, start)`. `product_id` and `width_days` are stored as columns
for a reader to join or sort on, never as part of the key — a SKU never belongs to two
products, so `sku` alone already carries everything `product_id` would add to the key, and
`width_days` is a fact ABOUT the row (`RANGE_WIDTH_DAYS[range]`) rather than a second axis of
identity.

THIS TABLE NEVER DELETES A ROW, AND THAT IS THE WHOLE POINT OF THE FEATURE — the one place
this module differs from `store/readings.py`'s `Readings.replace()`, which is a full
clear-then-reinsert on every `readings adopt --write` because that table is a CACHE of files
still on disk. A price-history bucket has no such second copy: once the source's 357-day
window slides past it, THE BYTES ARE GONE EVERYWHERE ELSE. So `PriceHistory.upsert()` only
ever adds a key it has not seen or overwrites a key it has with a fresher reading of the SAME
bucket (a re-read of a still-in-window bucket with updated totals, or the finest range — the
endpoint has been observed correcting a week's own numbers after it closes). It never clears
what a sweep does not mention, and a sweep that skips a SKU entirely — a card sold, a set
hint changed, an operator's own query narrower than last time — leaves every bucket that
sweep did not visit exactly as it was.

A THIRD TABLE, `price_history_summary`, IS DERIVED FROM THE FIRST (D219, amended 2026-09-28):
one row per `(sku, range)`, merged by `upsert` in the same transaction, and what Holdings reads
so it never loads every bucket.

BOTH ARE ORDINARY D88 TABLES: bound into `Snapshot` like `readings`, flushed inside the same
`Store.write()` transaction, read lock-free through `Store.read()`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, NamedTuple, Optional, Sequence, Tuple

from store.rows import Rows, TableSpec

#: The four ranges `pipeline/pricehistory.py:RANGES` names, and how many days wide one of
#: their buckets is. Spelled here rather than imported, because `pipeline/pricehistory.py`'s
#: own header states the widths in prose (line 41) and never as a mapping any module can
#: read — this is that mapping, and it is the fact this module's whole docstring argument
#: turns on: `semiannual` and `annual` share a width, so width alone cannot be the key.
RANGE_WIDTH_DAYS: Dict[str, int] = {
    "month": 1,
    "quarter": 3,
    "semiannual": 7,
    "annual": 7,
}


def newest_key(start: str, width_days: int) -> Tuple[str, int]:
    """The order "the newest archived price" is picked in, across ranges: the later start, and on one
    date the finer bucket."""
    return start, -width_days


class Bucket(NamedTuple):
    """One SKU's one bucket, from one range, as archived. See the module docstring for why
    `range` (not `width_days`) is the discriminator this is keyed on."""

    sku: str
    product_id: int
    range: str
    width_days: int
    start: str  # ISO date, "YYYY-MM-DD" — the bucket's own start, never re-derived
    market: Optional[str]
    quantity: int
    transactions: int
    low: Optional[str]
    high: Optional[str]
    at: int  # UNIX second this bucket was last read and written here


def _key(sku: str, range_: str, start: str) -> str:
    return f"{sku}:{range_}:{start}"


def _parse_bucket(key: str, record: dict) -> Optional[Bucket]:
    """One `price_history` row, or `None` for a shape that will not construct.

    SKIPPED RATHER THAN RAISED ON, `store/readings.py:_parse_reading`'s rule and for the same
    reason: an unreadable bucket costs one observation, not a claim protecting money already
    spent, so the rest of the archive stays legible.
    """
    sku = str(record.get("sku") or "")
    range_ = str(record.get("range") or "")
    start = str(record.get("start") or "")
    if not sku or range_ not in RANGE_WIDTH_DAYS or not start:
        return None
    try:
        product_id = int(record.get("product_id") or 0)
        width_days = int(record.get("width_days") or RANGE_WIDTH_DAYS[range_])
        quantity = int(record.get("quantity") or 0)
        transactions = int(record.get("transactions") or 0)
        at = int(record.get("at") or 0)
    except (TypeError, ValueError):
        return None
    return Bucket(
        sku=sku,
        product_id=product_id,
        range=range_,
        width_days=width_days,
        start=start,
        market=record.get("market"),
        quantity=quantity,
        transactions=transactions,
        low=record.get("low"),
        high=record.get("high"),
        at=at,
    )


class Source(NamedTuple):
    """The accounting beside `price_history`: one row per RANGE this pass swept, carrying how
    many SKUs it was asked about, how many actually answered, and how many refused — the
    number `pipeline/pricearchive.py:sweep`'s bucket count alone cannot answer, exactly the
    reason `store/readings.py:Source` exists beside `readings` (D189). Keyed by `range`
    alone: one sweep asks about every subject SKU once per range, so there is exactly one
    accounting row per range per press, and the newer press's row for that range replaces the
    older one — see `PriceArchive.record_pass`.
    """

    range: str
    at: int
    requested: int
    answered: int
    refused: int


def _parse_source(key: str, record: dict) -> Optional[Source]:
    range_ = str(record.get("range") or "")
    if range_ not in RANGE_WIDTH_DAYS:
        return None
    try:
        at = int(record.get("at") or 0)
        requested = int(record.get("requested") or 0)
        answered = int(record.get("answered") or 0)
        refused = int(record.get("refused") or 0)
    except (TypeError, ValueError):
        return None
    return Source(range=range_, at=at, requested=requested, answered=answered, refused=refused)


class Point(NamedTuple):
    """One bucket's three facts Holdings reads: `Bucket.start`, `.market`, `.width_days`."""

    start: str
    market: Optional[str]
    width_days: int


class Summary(NamedTuple):
    """One SKU's one range, every bucket ascending by `start`, as Holdings reads it (D219,
    amended 2026-09-28). A derived table, `price_history_summary`, one row per `(sku, range)`,
    written by `PriceArchive.upsert` in the SAME transaction as the buckets it summarises, so
    `pipeline/holdings.py` reads a few indexed rows instead of loading every bucket (D189's
    argument: a table, not a live recompute, and no RAM held while idle)."""

    sku: str
    range: str
    points: Tuple[Point, ...]


def _summary_key(sku: str, range_: str) -> str:
    return f"{sku}:{range_}"


def _parse_summary(key: str, record: dict) -> Optional[Summary]:
    try:
        return Summary(
            sku=str(record["sku"]),
            range=str(record["range"]),
            # Plain tuples, not `Point`s: Holdings needs one range of four, so `Point` is
            # built only for that range in `summary_for_sku` (measured: 55k `Point`
            # constructions were a fifth of the read).
            points=tuple(map(tuple, record["points"])),
        )
    except (KeyError, TypeError, ValueError):
        return None


def summaries_of(buckets) -> Dict[str, Summary]:
    """The summary rows for an iterable of `Bucket`s: the ONE derivation, called by
    `PriceArchive.__post_init__` and by `store/db.py:_add_price_history_summary`, so the
    backfill and the writer cannot disagree. Later duplicates of one `(sku, range, start)` win,
    like `_index`."""
    grouped: Dict[Tuple[str, str], Dict[str, Point]] = {}
    for raw in buckets:
        # THE RELOAD'S OWN FUNCTION, NOT A COPY: a bucket `_parse_bucket` drops (or
        # normalises) when `entries` reloads is dropped (or normalised) here too.
        b = _parse_bucket("", raw._asdict())
        if b is None:
            continue
        grouped.setdefault((b.sku, b.range), {})[b.start] = Point(b.start, b.market, b.width_days)
    return {
        _summary_key(sku, rng): Summary(sku, rng, tuple(pts[s] for s in sorted(pts)))
        for (sku, rng), pts in grouped.items()
    }


@dataclass
class PriceArchive:
    entries: "Rows" = field(default_factory=lambda: Rows(PriceArchive.ENTRIES))
    sources: "Rows" = field(default_factory=lambda: Rows(PriceArchive.SOURCES))
    summary: "Rows" = field(default_factory=lambda: Rows(PriceArchive.SUMMARY))

    ENTRIES = TableSpec(
        "price_history",
        parse=_parse_bucket,
        dump=lambda b: b._asdict(),
        columns=lambda b: {
            "sku": b.sku,
            "product_id": b.product_id,
            "range": b.range,
            "width_days": b.width_days,
            "start": b.start,
            "market": b.market,
            "quantity": b.quantity,
            "transactions": b.transactions,
            "low": b.low,
            "high": b.high,
            "at": b.at,
        },
        column_names=(
            "sku", "product_id", "range", "width_days", "start", "market",
            "quantity", "transactions", "low", "high", "at",
        ),
    )
    SOURCES = TableSpec(
        "price_history_sources",
        parse=_parse_source,
        dump=lambda s: s._asdict(),
        columns=lambda s: {
            "range": s.range,
            "at": s.at,
            "requested": s.requested,
            "answered": s.answered,
            "refused": s.refused,
        },
        column_names=("range", "at", "requested", "answered", "refused"),
    )

    SUMMARY = TableSpec(
        "price_history_summary",
        parse=_parse_summary,
        dump=lambda s: {"sku": s.sku, "range": s.range, "points": [list(p) for p in s.points]},
        columns=lambda s: {"sku": s.sku, "range": s.range},
        column_names=("sku", "range"),
    )

    def __post_init__(self) -> None:
        if not isinstance(self.entries, Rows):
            self.entries = Rows(PriceArchive.ENTRIES, objects=dict(self.entries))
            # A memory-built archive handed its buckets whole has no writer to have summarised
            # them, so summarise here, through the same derivation the migration uses.
            for key, row in summaries_of(self.entries.values()).items():
                self.summary[key] = row
        if not isinstance(self.sources, Rows):
            self.sources = Rows(PriceArchive.SOURCES, objects=dict(self.sources))

    # -------------------------------------------------------------------------- reading

    def sources_payload(self) -> List[dict]:
        """One row per range last swept, newest first."""
        rows = [source._asdict() for source in self.sources.values()]
        rows.sort(key=lambda row: row["at"], reverse=True)
        return rows

    def for_sku(self, sku: str) -> List[Bucket]:
        """Every bucket this archive holds for one SKU, across every range — ASCENDING by
        `(range, start)` so a caller can print or chart one range's own run of buckets by
        slicing on `range` without a second sort.

        ONE INDEXED READ OF `price_history` (`store/db.py`'s `price_history.sku` index) THROUGH
        `Rows.where`, NEVER A WALK OF `entries`. The per-instance dict this replaced was built
        by a full walk on its first call, and every request opens a fresh snapshot, so
        `do_pipeline_price_now` and `do_product_history` each paid that whole walk (measured
        ~530ms over 150k rows) for one SKU's few hundred rows. `Rows.where` also sees a bucket
        `upsert` just wrote to this instance, so no second structure has to be kept in step."""
        found = self.entries.where(sku=str(sku))
        found.sort(key=lambda b: (b.range, b.start))
        return found

    def summary_for_sku(self, sku: str, range_: str) -> Tuple[bool, List[Point]]:
        """`holding_of` without the newest price."""
        return self.holding_of(sku, range_)[:2]

    def holding_of(self, sku: str, range_: str) -> Tuple[bool, List[Point], Optional[Point]]:
        """`(priced in any range, points of `range_` ascending by start, the newest point with a
        market in ANY range)` for one SKU: ONE indexed read of `price_history_summary` and never a
        walk of `entries`. What `pipeline/holdings.py` reads instead of `for_sku`. Two points on one
        date answer with the finer bucket."""
        rows = self.summary.where(sku=str(sku))
        points = [Point(*p) for row in rows if row.range == range_ for p in row.points]
        newest = max(
            (p for row in rows for p in row.points if p[1] is not None),
            key=lambda p: newest_key(p[0], p[2]),
            default=None,
        )
        return bool(rows), points, None if newest is None else Point(*newest)

    def summaries(self, skus: Sequence[str], ranges: Sequence[str]) -> Dict[str, List[Summary]]:
        """SKU -> its summary rows of `ranges`, for many SKUs in one keyed read (`Rows.load`)
        rather than one `where` per SKU. A SKU with none maps to an empty list."""
        keys = {sku: [_summary_key(str(sku), r) for r in ranges] for sku in skus}
        self.summary.load(key for wanted in keys.values() for key in wanted)
        return {sku: [row for row in map(self.summary.get, wanted) if row is not None] for sku, wanted in keys.items()}

    # -------------------------------------------------------------------------- writing

    def upsert(self, buckets: Dict[str, Bucket]) -> None:
        """Fold freshly read buckets in. NEVER A CLEAR — see the module docstring for why a
        bucket this pass did not mention must survive untouched: it may be the only copy of
        an observation the source itself can no longer produce.

        `buckets` is keyed by `_key(sku, range, start)`; the caller
        (`pipeline/pricearchive.py:sweep`) builds that key so this method stays a pure
        write, with no argument-order convention of its own to get wrong.

        EVERY BUCKET GIVEN IS WRITTEN. A key never loaded has no baseline, and a bucket
        read again carries a new `at`, which `pipeline/pricearchive.py:freshness_index`
        reads to decide what the next resume skips. So a reading unchanged in price is
        still a changed row, and loading existing rows first would save nothing. The
        caller bounds the cost: one chunk of SKUs per `Store.write()`.
        """
        for key, bucket in buckets.items():
            self.entries[key] = bucket
        # THE SUMMARY IS MERGED IN THE SAME CALL, SO IT FLUSHES IN THE SAME `Store.write()`
        # TRANSACTION AS THE BUCKETS (`Snapshot.tables` lists both). Never a clear, like the
        # buckets: a start this call does not mention stays in its row.
        for key, fresh in summaries_of(buckets.values()).items():
            old = self.summary.get(key)
            if old is not None:
                merged = {p[0]: p for p in old.points}
                merged.update({p[0]: p for p in fresh.points})
                fresh = Summary(fresh.sku, fresh.range, tuple(merged[s] for s in sorted(merged)))
            self.summary[key] = fresh

    def record_pass(self, sources: List[Source]) -> None:
        """One row per range this pass swept, replacing that range's own prior accounting
        row — never the whole table, and never another range's row. A press that only
        touched `annual` this time must not erase what the last `month` sweep reported."""
        for source in sources:
            self.sources[source.range] = source
