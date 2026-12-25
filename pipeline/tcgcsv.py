"""TCGplayer Filtered CSV — read, write, and byte-format inspection.

Byte format, confirmed against a real SV09 export and against the 2-row file TCGplayer's
Import to Staged accepted verbatim (`fixtures/staged-import-accepted.csv`):

  - header row: UNQUOTED
  - data fields: fully quoted, every field, including empties ("")
  - line endings: CRLF, including after the final record
  - no BOM

Exactly two columns are ever written: `Add to Quantity` and `TCG Marketplace Price`.
`TCGplayer Id` is the SKU the import matches on and is never modified. `set_writable` is
the only way to change a cell in this module, and it refuses every other column — a rule
enforced by a function cannot be forgotten by a caller.

Real CSV library only (v1 bug #2): product names carry commas, apostrophes and ampersands
("Billy & O'Nare"), so `split(",")` corrupts them silently.

`scan_records` deliberately re-implements field splitting rather than calling csv.reader.
It is the independent half of T2: if the writer and the format checker shared a parser, a
bug in that parser would pass the test twice.
"""

from __future__ import annotations

import codecs
import csv
import io
import threading
from collections import OrderedDict
from dataclasses import dataclass
import re
import sys
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path
from typing import Dict, Iterable, Iterator, List, Optional, Sequence, Tuple

CANONICAL_HEADER: Tuple[str, ...] = (
    "TCGplayer Id",
    "Product Line",
    "Set Name",
    "Product Name",
    "Title",
    "Number",
    "Rarity",
    "Condition",
    "TCG Market Price",
    "TCG Direct Low",
    "TCG Low Price With Shipping",
    "TCG Low Price",
    "Total Quantity",
    "Add to Quantity",
    "TCG Marketplace Price",
    "Photo URL",
)

SKU_COLUMN = "TCGplayer Id"


def sku_cell(row) -> str:
    """One row's SKU, stripped. The one home of the read: an absent or empty cell is ''."""
    return str(row.get(SKU_COLUMN) or "").strip()


QUANTITY_COLUMN = "Add to Quantity"
PRICE_COLUMN = "TCG Marketplace Price"
MARKET_PRICE_COLUMN = "TCG Market Price"
LOW_PRICE_COLUMN = "TCG Low Price"  # `--basis=low`; never the threshold, which reads Market
# The other two price columns. Declared in CANONICAL_HEADER since the header was written and
# read by nothing until D86 — the pricing screen shows all four side by side, because the
# owner hand-prices and asked for "all the data from the CSV" in front of them when they do.
# Neither is a basis: `pipeline/pricing.py` offers `market` and `low` and nothing else, and
# widening that is a change to D9 rather than a constant.
DIRECT_LOW_COLUMN = "TCG Direct Low"
LOW_WITH_SHIPPING_COLUMN = "TCG Low Price With Shipping"
LIVE_QUANTITY_COLUMN = "Total Quantity"
SET_COLUMN = "Set Name"
NUMBER_COLUMN = "Number"
NAME_COLUMN = "Product Name"
CONDITION_COLUMN = "Condition"

# The condition a TCGplayer export gives SEALED PRODUCT — booster displays, bundles, blisters,
# event kits. Named here because `pipeline/join.py:Catalog.from_export` keeps it through the
# Near Mint narrowing D137 added, and a bare `"Unopened"` literal in that predicate would read
# as one more grade rather than as the thing that is NOT a grade.
#
# A SEALED ROW IS NOT A GRADED ROW AND THAT IS WHY IT SURVIVES. Every play grade — Lightly
# Played through Damaged — is one reading of a card this product sells at Near Mint and nothing
# else (D12), so it is noise in the catalog. `Unopened` is the ONLY condition a sealed product
# is ever listed in: one row per product, never a sibling, carrying no `Number`, so it lives in
# `Catalog._blank_number_by_name` alone and cannot change what any numbered card resolves to.
# Measured across both wide fixtures: zero sealed `Product Name` cells collide with a single's,
# exact or folded, so keeping them cannot put a Booster Box on a card.
SEALED_CONDITION = "Unopened"

# The partition pair (D25), and a third axis beside it (D137). Both sat in CANONICAL_HEADER
# unread until 2026-08-23; they are read now — `product_lines` below is the reader, and
# `pipeline/join.py:Catalog.from_export` filters on the pair — but the reason they are named as
# constants is unchanged and worth keeping.
#
# THE PAIR IS NO LONGER THE WHOLE OF WHAT `from_export` CUTS ON, and this sentence said it was
# until 2026-09-11. `Condition` is the third axis: the pair says WHICH GAME'S rows these are,
# and the condition narrowing says WHICH READING OF A CARD this product sells. They are not the
# same kind of fact, which is why the pair keeps its name and the third one is not folded into
# it — a game is a partition and a grade is a scope.
#
# `Product Line` is the one that matters, and D25 is exact about why. The Deferred entry in
# docs/decisions/ used to call the catalog join "product-line-agnostic". Measured, it was
# product-line BLIND — and blind is not agnostic. Agnostic means the join reads the column
# and does not care what it says; blind means it cannot see the column at all, so two
# exports concatenated into one file would CROSS-JOIN IN SILENCE, a Riftbound number
# matching a Pokemon row with nothing anywhere in a position to notice.
#
# `Rarity` is the other half of the partition key, and the pair is what a registry needs.
# `Product Line` alone cannot do it: `Code Card` is a Pokemon *Rarity*, not a separate
# product line — all eight rows in fixtures/sv09_export_untouched.csv sit inside the
# Pokemon export, and they are the only blank-`Number` rows in it — so the two games that
# share the `Pokemon` line are told apart by rarity and by nothing else. See
# `pipeline/games.py`, which authors the pair per game (D22).
PRODUCT_LINE_COLUMN = "Product Line"
RARITY_COLUMN = "Rarity"

WRITABLE_COLUMNS: Tuple[str, ...] = (QUANTITY_COLUMN, PRICE_COLUMN)

LINE_TERMINATOR = "\r\n"
LINE_TERMINATOR_BYTES = b"\r\n"
ENCODING = "utf-8"

Row = Dict[str, str]


class MalformedCsv(Exception):
    """The bytes are not the format this module contracts to read or write."""


# What `parse` raises for bytes it cannot read: not this format, not UTF-8, or a line the CSV reader
# itself refuses. A caller that skips an unreadable file, or says it is one, catches all three.
UNREADABLE = (MalformedCsv, csv.Error, UnicodeError)


class ReadOnlyColumn(Exception):
    """An attempt to write a column that is not one of WRITABLE_COLUMNS."""


# --------------------------------------------------------------------------- reading


@dataclass(frozen=True)
class Export:
    """A parsed export. `rows` are plain str->str; nothing is coerced on read."""

    header: Tuple[str, ...]
    rows: Tuple[Row, ...]
    source: Optional[Path] = None

    def by_sku(self) -> Dict[str, Row]:
        index: Dict[str, Row] = {}
        for row in self.rows:
            sku = row[SKU_COLUMN]
            if sku in index:
                raise MalformedCsv(f"Duplicate {SKU_COLUMN} in source: {sku}")
            index[sku] = row
        return index


def parse(data: bytes, source: Optional[Path] = None) -> Export:
    if data.startswith(codecs.BOM_UTF8):
        raise MalformedCsv("Unexpected UTF-8 BOM; the real export has none")

    data.decode(ENCODING)  # a file that is not UTF-8 is refused before any line of it is read
    # The reader takes its lines from the bytes, which costs less CPU than a `StringIO` of the text.
    reader = csv.reader(io.TextIOWrapper(io.BytesIO(data), encoding=ENCODING, newline=""))
    first = next(reader, None)
    if first is None:
        raise MalformedCsv("Empty file")

    # A price file is one version of a catalogue, so most of its cells are in other files too.
    # `sys.intern` keeps one object for equal strings, over all files, and frees it when nothing
    # holds it. Each row is built as its line is read: a list of every line, held until the end,
    # costs CPU of its own, because the garbage collector walks it again and again.
    header = tuple(map(sys.intern, first))
    width = len(header)
    rows: List[Row] = []
    for lineno, record in enumerate(reader, start=2):
        if len(record) != width:
            list(reader)  # a line the CSV reader itself refuses, further down, is what gets reported
            raise MalformedCsv(f"Line {lineno}: {len(record)} fields, header has {width}")
        rows.append(dict(zip(header, map(sys.intern, record))))

    return Export(header=header, rows=tuple(rows), source=source)


# ponytail: 32 parsed exports, about 3x their files' size in memory (on a copy of the store,
# the 32 largest price files are 67 MB on disk and 187 MB parsed; one of 2 MB alone is 7 MB).
# One entry per distinct path, so a store with more than 32 exports re-parses the oldest on a
# scan; raise the bound or cache by bytes then.
_CACHE_MAX = 32
_cache: "OrderedDict[tuple, Export]" = OrderedDict()
_cache_lock = threading.Lock()


def read_export(path) -> Export:
    """Parse the export at `path`, once per (path, inode, mtime_ns, size).

    A file that changed has a new key, so the cache never serves stale bytes. The rows are
    shared between callers: treat them as read-only.
    """
    from store import files

    path = Path(path)
    key = files.file_version(path)
    with _cache_lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return hit
    export = parse(path.read_bytes(), source=path)
    with _cache_lock:
        for old in [k for k in _cache if k[0] == key[0]]:
            del _cache[old]
        _cache[key] = export
        while len(_cache) > _CACHE_MAX:
            _cache.popitem(last=False)
    return export


def product_lines(export: Export) -> Tuple[str, ...]:
    """The distinct `Product Line` cells in this export, in first-appearance order.

    THE READER D25 ASKED FOR, and the whole of what it says about a file: which product
    lines its rows carry, verbatim, off the cells themselves. Which GAMES those lines map
    to is the registry's question, answered where the registry is consulted
    (`cli/resolve.py:exports_for`) — this module knows the format, not the games. Never
    infer a game from a filename; this function is what a caller reads instead.

    First-appearance order rather than sorted, so a report about the file lists the lines
    the way the file does. A file with no rows answers with an empty tuple, which every
    caller must treat as "this file claims nothing" rather than as license to guess.
    """
    seen: List[str] = []
    for row in export.rows:
        line = row.get(PRODUCT_LINE_COLUMN, "")
        if line not in seen:
            seen.append(line)
    return tuple(seen)


# --------------------------------------------------------------------------- writing


def _check_header(header: Sequence[str]) -> None:
    # The header is written unquoted, so a comma or quote in a name would corrupt the
    # file rather than being escaped. Fail loudly instead.
    for name in header:
        if any(ch in name for ch in ',"\r\n'):
            raise MalformedCsv(f"Header field needs quoting, cannot be written raw: {name!r}")


def render(header: Sequence[str], rows: Iterable[Row]) -> bytes:
    """Serialize to the exact byte format TCGplayer accepted."""
    _check_header(header)
    columns = list(header)

    buf = io.StringIO(newline="")
    buf.write(",".join(columns))
    buf.write(LINE_TERMINATOR)

    writer = csv.writer(
        buf,
        quoting=csv.QUOTE_ALL,
        quotechar='"',
        doublequote=True,
        lineterminator=LINE_TERMINATOR,
    )
    for index, row in enumerate(rows):
        extra = set(row) - set(columns)
        if extra:
            raise MalformedCsv(f"Row {index}: columns not in header: {sorted(extra)}")
        missing = [c for c in columns if c not in row]
        if missing:
            raise MalformedCsv(f"Row {index}: missing columns: {missing}")
        writer.writerow([row[c] for c in columns])

    return buf.getvalue().encode(ENCODING)


def write_csv(path, header: Sequence[str], rows: Iterable[Row]) -> bytes:
    data = render(header, rows)
    Path(path).write_bytes(data)
    return data


def check_only_writable_changed(before: Row, after: Row) -> None:
    """Raise unless `after` differs from `before` only in WRITABLE_COLUMNS.

    The rule as a function rather than as a comment. `set_writable` runs it on the way
    out, and the emitter runs it again on every row it is about to write, against that
    row's catalog original — so a row that reached the file by some other path still has
    to satisfy it. `TCGplayer Id` is what the import matches on; a modified SKU does not
    fail, it lists the wrong card.
    """
    illegal = sorted(
        column
        for column in set(before) | set(after)
        if column not in WRITABLE_COLUMNS and before.get(column) != after.get(column)
    )
    if illegal:
        raise ReadOnlyColumn(
            "Not writable: "
            + ", ".join(
                f"{c} {before.get(c)!r} -> {after.get(c)!r}" for c in illegal
            )
        )


def set_writable(
    row: Row,
    add_to_quantity: Optional[object] = None,
    marketplace_price: Optional[object] = None,
) -> Row:
    """Return a copy of `row` with only the two writable columns changed.

    The only supported way to modify a cell. Everything else round-trips byte-identical,
    `TCGplayer Id` above all.
    """
    updated = dict(row)
    if add_to_quantity is not None:
        updated[QUANTITY_COLUMN] = str(add_to_quantity)
    if marketplace_price is not None:
        updated[PRICE_COLUMN] = (
            marketplace_price
            if isinstance(marketplace_price, str)
            else format_price(marketplace_price)
        )
    check_only_writable_changed(row, updated)
    return updated


def format_price(value) -> str:
    """Two decimals, half-up. TCGplayer accepted "9.99"; money is never a float."""
    if not isinstance(value, Decimal):
        value = Decimal(str(value))
    return str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


_THOUSANDS = re.compile(r"^-?\d{1,3}(,\d{3})+(\.\d+)?$")


def parse_price(value: str) -> Optional[Decimal]:
    """THE money rule: one leading "$" is read, a comma only as a thousands separator, a blank
    is `None`, anything else that is not a number raises `decimal.InvalidOperation`."""
    value = (value or "").strip()
    if not value:
        return None
    if value.startswith("$"):
        value = value[1:]
    if "," in value:
        if not _THOUSANDS.match(value):
            raise InvalidOperation(value)
        value = value.replace(",", "")
    return Decimal(value)


def parse_quantity(value: str) -> int:
    value = (value or "").strip()
    return int(value) if value else 0


# ------------------------------------------------------------------ format inspection


@dataclass(frozen=True)
class FormatProfile:
    has_bom: bool
    line_terminator: str  # "CRLF" | "LF" | "CR" | "mixed" | "none"
    ends_with_terminator: bool
    header_quoted: bool
    unquoted_data_fields: int
    record_count: int
    field_count: int

    @property
    def signature(self) -> Dict[str, object]:
        """The format-only attributes. Row and field counts differ between two valid
        files, so they are reported but never compared."""
        return {
            "has_bom": self.has_bom,
            "line_terminator": self.line_terminator,
            "ends_with_terminator": self.ends_with_terminator,
            "header_quoted": self.header_quoted,
            "all_data_fields_quoted": self.unquoted_data_fields == 0,
        }

    def diff(self, other: "FormatProfile") -> List[str]:
        mine, theirs = self.signature, other.signature
        return [
            f"{key}: {mine[key]!r} != {theirs[key]!r}"
            for key in mine
            if mine[key] != theirs[key]
        ]


def scan_records(data: bytes) -> Iterator[List[Tuple[bytes, bool]]]:
    """Split CSV bytes into records of (raw value, was_quoted).

    Hand-rolled on purpose — see the module docstring. Strict about separators: a bare LF
    or CR between records raises rather than being tolerated, because tolerating it is how
    a file stops being CRLF without anyone noticing.
    """
    i, n = 0, len(data)
    record: List[Tuple[bytes, bool]] = []

    while i < n:
        quoted = data[i : i + 1] == b'"'
        if quoted:
            i += 1
            chunks: List[bytes] = []
            while True:
                j = data.find(b'"', i)
                if j == -1:
                    raise MalformedCsv("Unterminated quoted field")
                if data[j + 1 : j + 2] == b'"':  # escaped quote
                    chunks.append(data[i : j + 1])
                    i = j + 2
                    continue
                chunks.append(data[i:j])
                i = j + 1
                break
            value = b"".join(chunks)
        else:
            j = i
            while j < n and data[j : j + 1] not in (b",", b"\r", b"\n"):
                j += 1
            value = data[i:j]
            i = j

        record.append((value, quoted))

        if data[i : i + 1] == b",":
            i += 1
            continue
        if data[i : i + 2] == LINE_TERMINATOR_BYTES:
            i += 2
            yield record
            record = []
            continue
        if i >= n:
            break
        raise MalformedCsv(
            f"Byte {i}: expected ',' or CRLF, found {data[i : i + 1]!r}"
        )

    if record:
        yield record


def inspect(data: bytes) -> FormatProfile:
    """Structural profile of a CSV payload, derived without the writer's help."""
    has_bom = data.startswith(codecs.BOM_UTF8)
    body = data[len(codecs.BOM_UTF8) :] if has_bom else data

    crlf = body.count(LINE_TERMINATOR_BYTES)
    lf = body.count(b"\n")
    cr = body.count(b"\r")
    if crlf and lf == crlf and cr == crlf:
        terminator = "CRLF"
    elif not crlf and lf:
        terminator = "LF"
    elif not crlf and cr:
        terminator = "CR"
    elif not (crlf or lf or cr):
        terminator = "none"
    else:
        terminator = "mixed"

    split = body.find(LINE_TERMINATOR_BYTES)
    if split == -1:
        raise MalformedCsv("No CRLF-terminated header row")
    header_line = body[:split]
    data_section = body[split + 2 :]

    records = list(scan_records(data_section))
    fields = [field for record in records for field in record]

    return FormatProfile(
        has_bom=has_bom,
        line_terminator=terminator,
        ends_with_terminator=body.endswith(LINE_TERMINATOR_BYTES),
        header_quoted=b'"' in header_line,
        unquoted_data_fields=sum(1 for _, was_quoted in fields if not was_quoted),
        record_count=len(records),
        field_count=len(fields),
    )
