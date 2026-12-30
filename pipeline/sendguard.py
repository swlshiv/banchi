"""The double-send guard: a send never leaves TCGplayer holding more copies than the shelf.

THE OWNER'S RULING, 2026-09-23 (`D273`), in their words: "maybe
before submitting prices there's a mandatory reconciliation that auto runs seeing my sales and
live inventory". So every send first reads a FRESH live export, and this module is the
arithmetic it is read for:

    after the send, live at TCGplayer + Add to Quantity  <=  copies on hand

per SKU. A row that would break it is TRIMMED to the room that is left, and the trim is named.
A send whose every row trims to nothing is refused by the caller.

WHY A SECOND RULE WHEN `cli/resolve.py:_copies_out` ALREADY COUNTS WHAT IS OUT. That figure is
built from the store's own bookkeeping — `pushed`, `staged`, a dated `live` — and the doubling
D100 §2 measured (nine SKUs at `2 x pushed - sold`) happened on exactly the path that
bookkeeping cannot see: a file uploaded by hand, twice. This rule reads NOTHING the store
wrote about listings. It reads the export (what TCGplayer holds) and the shelf (what is
physically here), so a wrong `pushed` or a stale `live` cannot open it. It only ever takes
copies OUT of a file; it never puts one in. The price-only rows at the foot (`price_changes`)
put no copy in either: each carries Add to Quantity 0.

"ON HAND" IS THE UNION OF TWO SETS OF POSITIONS, AND BOTH HALVES ARE NEEDED. The store's cards
that already carry the SKU, and the positions this send's own join matched to it that carry no
SKU yet. Either half alone under-counts: the store alone trims a new box's first copy of a card
already live, and the join alone forgets the copies in boxes this send does not cover. A card
that has left — sold, retired, moved — is not on hand, whichever half named it.

PURE. No file is read and nothing is written here. `cli/cmd_emit.py` supplies the export rows,
the store's cards and the matches, and prints what this returns.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Collection, Dict, Iterable, List, Mapping, Optional, Sequence

from pipeline import tcgcsv
from store import master, postings


@dataclass(frozen=True)
class Trim:
    """One SKU the guard held back, and every figure the sentence about it needs."""

    sku: str
    name: str
    live: int
    on_hand: int
    would: int
    goes: int
    #: Copies on hand that orders have bought (`room`).
    bought: int = 0

    def as_dict(self) -> dict:
        return {
            "sku": self.sku,
            "name": self.name,
            "live": self.live,
            "on_hand": self.on_hand,
            "would": self.would,
            "goes": self.goes,
            **({"bought": self.bought} if self.bought else {}),
        }


REQUIRED_COLUMNS = (tcgcsv.SKU_COLUMN, tcgcsv.LIVE_QUANTITY_COLUMN)


class BadLiveExport(ValueError):
    """A live export that cannot be read whole. Its words are the sentence a person reads."""


def live_by_sku(
    rows: Iterable[Mapping[str, str]], header: Optional[Sequence[str]] = None
) -> Dict[str, int]:
    """SKU -> the copies TCGplayer holds live, off a live export's `Total Quantity`.

    A CELL THAT IS NOT A WHOLE NUMBER IS A REFUSAL, NOT A ZERO. A zero here opens room, and
    room is the one thing this guard may never invent. `BadLiveExport` reaches the caller, which
    refuses by name. A blank cell reads as zero.

    A MISSING COLUMN IS THE SAME REFUSAL, AND IT WAS A SILENT ZERO UNTIL THE 2026-09-24 REVIEW.
    `row.get(...) or ""` read an export with no `Total Quantity` column as every SKU at zero —
    the guard's room wide open — and one with no `TCGplayer Id` as nothing live at all. So the
    header is checked when the caller has it, and every row is checked either way: a row
    without the key is a file that is not a live export.
    """
    if header is not None:
        absent = [column for column in REQUIRED_COLUMNS if column not in header]
        if absent:
            raise BadLiveExport(f"The live export has no {', '.join(absent)} column.")
    live: Dict[str, int] = {}
    for row in rows:
        absent = [column for column in REQUIRED_COLUMNS if column not in row]
        if absent:
            raise BadLiveExport(f"A row of the live export has no {', '.join(absent)} column.")
        sku = tcgcsv.sku_cell(row)
        try:
            held = tcgcsv.parse_quantity(str(row.get(tcgcsv.LIVE_QUANTITY_COLUMN) or ""))
        except ValueError:
            raise BadLiveExport(
                f"A {tcgcsv.LIVE_QUANTITY_COLUMN} cell in the live export is not a whole number "
                f"({tcgcsv.SKU_COLUMN} {sku or 'blank'})."
            ) from None
        if not sku:
            continue
        # TWO ROWS FOR ONE SKU ARE ADDED, never the larger kept: an export row is one
        # listing, and two listings of one SKU are two sets of copies a buyer can buy.
        live[sku] = live.get(sku, 0) + max(0, held)
    return live


def on_hand_keys(
    carrying: Iterable["master.Card"],
    cards: Mapping[str, "master.Card"],
    matched: Iterable[str] = (),
    sku: Optional[str] = None,
) -> set:
    """The position keys of one SKU's copies that are physically here: the store's unsold cards
    carrying it, union the positions an act matched to it, less every copy that has left (D147).

    `carrying` is that SKU's cards (`Inventory.copies_on_hand(sku)`, or the same rows from a
    columns read), so this never walks the whole store. `matched` is position keys
    (`store/master.py:position_key`), looked up one by one in `cards`. A matched key whose card
    has LEFT is not counted. A matched key whose card carries ANOTHER SKU is not counted either,
    where `sku` is named: a copy counts under the SKU its store card carries. A matched key the
    store has never seen is counted, because the join saw a photograph of it.
    """
    keys = {card.key for card in carrying if master.is_on_hand(card)}
    for key in matched:
        if key in keys:
            continue
        card = cards.get(key)
        if card is not None:
            if getattr(card, "state", None) in master.TERMINAL_STATES:
                continue
            other = getattr(card, "sku", None)
            if sku is not None and other and str(other) != str(sku):
                continue
        keys.add(key)
    return keys


def on_hand(
    carrying: Iterable["master.Card"],
    cards: Mapping[str, "master.Card"],
    matched: Iterable[str] = (),
    sku: Optional[str] = None,
) -> int:
    """How many copies of one SKU are physically here (`on_hand_keys`)."""
    return len(on_hand_keys(carrying, cards, matched, sku))


def room(live: int, held: int, bought: int = 0) -> int:
    """The copies a send may still add: what is on hand, less what TCGplayer already holds, less
    what orders have bought (`store/orders.py` `Ledger`'s `bought`). Never under 0."""
    return max(0, int(held) - max(0, int(live)) - max(0, int(bought)))


def unsent(copies_out: int, keys: Collection[str], bought: int = 0) -> int:
    """THE ONE HOME OF THE UNSENT COUNT (D147): one SKU's copies on hand less `copies_out`, less
    the copies orders have bought (D273: an open order counts as sold).
    `keys` are those copies' position keys, as the caller gathered them (`on_hand_keys`)."""
    return room(copies_out, len(keys), bought)


#: Why a card adds no copy when orders are the reason: TCGplayer's figure alone would leave one.
ALL_BOUGHT = "Every copy that could be sent is bought by an order"


def trims(
    live: Mapping[str, int],
    would: Mapping[str, int],
    rooms: Mapping[str, int],
    held: Mapping[str, int],
    names: Optional[Mapping[str, str]] = None,
    bought: Optional[Mapping[str, int]] = None,
) -> List[Trim]:
    """Every SKU where the guard's room is less than what the send would otherwise have added.

    `would` is the figure BEFORE the guard (the send's own room, bounded by any quantity the
    operator typed). A SKU the send adds nothing to is never a trim, whatever TCGplayer holds.
    """
    names = names or {}
    bought = bought or {}
    out: List[Trim] = []
    for sku in sorted(would):
        before = max(0, int(would[sku]))
        if before == 0:
            continue
        allowed = rooms.get(sku)
        if allowed is None or allowed >= before:
            continue
        out.append(
            Trim(
                sku=sku,
                name=str(names.get(sku) or ""),
                live=int(live.get(sku, 0)),
                on_hand=int(held.get(sku, 0)),
                would=before,
                goes=max(0, int(allowed)),
                bought=min(int(bought.get(sku, 0)), int(held.get(sku, 0))),
            )
        )
    return out


def report(export: str, checked: int, trimmed: Sequence[Trim]) -> dict:
    """The one JSON object `cli/cmd_emit.py` prints and `server/send_routes.py` reads."""
    return {
        "send_guard": {
            "export": export,
            "checked": int(checked),
            "trimmed": [trim.as_dict() for trim in trimmed],
            "trimmed_copies": sum(trim.would - trim.goes for trim in trimmed),
        }
    }


# ------------------------------------------------------------------- the price-only rows


#: The posting source of a typed price on a live card (`store/postings.py`).
SOURCE_PRICE = "emit-price"


@dataclass(frozen=True)
class PriceChange:
    """One card already live at TCGplayer whose typed price this send changes, adding no copy.

    THE OWNER'S RULING, 2026-09-24 ("Allow mixed", `D273`): one
    press lists new copies AND reprices live ones. A price change is a row with Add to
    Quantity 0, so it moves no copy, claims its card at 0 copies (round 6, S3), and a second upload of it changes nothing
    (D100's own reason for its zero rule). `was` is TCGplayer's live price at the read, or
    None where the export carried none.
    """

    sku: str
    name: str
    price: str
    was: Optional[str]
    #: The posting's source (`store/postings.py`): `SOURCE_PRICE` for a typed price,
    #: `postings.SUGGESTED` for a kept suggestion. Not on the wire (`as_dict`).
    source: str = SOURCE_PRICE
    #: A kept suggestion has no run row, so it carries the live export's own row for the file.
    row: Optional[Mapping[str, str]] = field(default=None, compare=False, repr=False)

    def as_dict(self) -> dict:
        return {"sku": self.sku, "name": self.name, "price": self.price, "was": self.was}


def live_prices(rows: Iterable[Mapping[str, str]]) -> Dict[str, Optional[str]]:
    """SKU -> TCGplayer's live marketplace price, two decimals, or None where the cell is blank.

    A CELL THAT IS NOT MONEY IS A REFUSAL (`ValueError`), NEVER A BLANK. A blank reads as "no
    price live", and this module would then propose a price change over it.
    """
    out: Dict[str, Optional[str]] = {}
    for row in rows:
        sku = tcgcsv.sku_cell(row)
        if not sku:
            continue
        text = str(row.get(tcgcsv.PRICE_COLUMN) or "").strip()
        try:
            value = tcgcsv.parse_price(text)
        except ArithmeticError:
            raise ValueError(f"the live export prices {sku} at {text!r}, which is not money") from None
        out[sku] = None if value is None else tcgcsv.format_price(value)
    return out


#: Why a price the screen named is LEFT OUT of the file, and the press still goes.
LEFT_ALREADY = "already"        # TCGplayer already shows this price
LEFT_NOT_LIVE = "not_live"      # TCGplayer holds no copy now, so there is no price to change
LEFT_ADDS_COPIES = "adds_copies"  # this press adds a copy, and that row carries the price
LEFT_HELD = "held"              # the card is held and comes off in this file, so it takes no price row
LEFT_NO_FILE = "no_file"        # TCGplayer's row for the card does not fit the file Banchi writes
LEFT_NO_GAME = "no_game"        # Banchi files no game for the Product Line of TCGplayer's row
#: `emit` leaves a moved live price out (the same word the mark-down door refuses with).
LEFT_LIVE_MOVED = "live_moved"    # TCGplayer's price is not the one the screen showed
#: Why a price the screen named REFUSES the whole press.
REFUSED_LIVE_MOVED = LEFT_LIVE_MOVED   # TCGplayer's price is not the one the screen showed
REFUSED_NOT_SAVED = "not_saved"        # the saved price is not the one the button named
REFUSED_BELOW_FLOOR = "below_floor"    # under the store's floor, the mark-down door's rule
REFUSED_NOT_IN_SEND = "not_in_send"    # the button named a card this press does not price
REFUSED_MOVE_UNNAMED = "move_unnamed"  # a listing row would move live copies the button did not name
REFUSED_MOVE_COUNT = "move_count"      # the button named another count of live copies than TCGplayer holds
REFUSED_PAST_CAP = "past_cap"          # a kept suggestion moves the live price past the owner's limit


@dataclass(frozen=True)
class PriceNote:
    """One price the screen named that did not become a row, and why (a `LEFT_*` or `REFUSED_*`)."""

    sku: str
    name: str
    why: str
    price: Optional[str] = None
    live: Optional[str] = None
    shown: Optional[str] = None
    copies: int = 0
    #: `postings.SUGGESTED` on a left-out kept suggestion, so a resend keeps its cap check.
    source: Optional[str] = None

    def as_dict(self) -> dict:
        return {
            "sku": self.sku, "name": self.name, "why": self.why,
            "price": self.price, "live": self.live, "shown": self.shown, "copies": self.copies,
            **({"source": self.source} if self.source else {}),
        }


def price_changes(
    named: Mapping[str, tuple],
    candidates: Mapping[str, tuple],
    live: Mapping[str, int],
    prices: Mapping[str, Optional[str]],
    floor,
    adding: Iterable[str] = (),
    suggested: Optional[Mapping[str, Mapping[str, str]]] = None,
    kept: Optional[Iterable[str]] = None,
    leave_live_moved: bool = False,
) -> tuple:
    """The price-only rows one send carries: `(changes, left, refused)`.

    THE ORCHESTRATOR'S RULING ON THE OWNER'S WORDS (round 6): ONLY A PRICE THE SCREEN NAMED
    RIDES. `named` is SKU -> (the price the button counted, the live price the screen showed)
    — the SKUs the owner typed a price for on the worklist this visit. A corpus answer the
    owner did not type there (a Live tab preset, `reprice apply --write`) is not in `named`,
    so it never becomes a row. `candidates` is SKU -> (name, the plan's price) for every SKU
    this press prices and adds NO copy of.

    Per named SKU:

      - this press adds a copy of it (`adding`): LEFT (`adds_copies`). Its listing row
        already carries the price. A kept suggestion there is not named: it went;
      - this press does not price it at all: REFUSED (`not_in_send`);
      - the saved price is not the button's: REFUSED (`not_saved`);
      - under the store's floor (`policy.threshold`): REFUSED (`below_floor`), the mark-down
        door's own `BELOW_FLOOR` rule;
      - TCGplayer holds no copy now: LEFT (`not_live`);
      - TCGplayer already shows that price: LEFT (`already`);
      - TCGplayer's price is not the one the screen showed: REFUSED (`live_moved`), or LEFT
        (`live_moved`, with `live` and `shown`) when `leave_live_moved` is set, the send's own
        door. A price the button did not name is never sent;
      - otherwise, a row.

    A REFUSAL STOPS THE WHOLE PRESS, by name, before a file exists. A LEFT row is named and
    the press goes on. The mark-down door (`server/send_routes._markdown_judge`) keeps the
    default and refuses a moved live price; `banchi emit` leaves that card out and sends the rest.

    `suggested` is SKU -> the live export's row, for the named prices that have no plan row (a
    kept suggestion, or a typed price sent with no run). Such a row is judged as a typed one is
    (its `candidates` entry is its own price, since the store does not hold it) and its change carries
    that row. Its change is also `postings.SUGGESTED` when the SKU is in `kept` (all of
    `suggested` when `kept` is not given).
    """
    suggested = suggested or {}
    kept_skus = set(suggested) if kept is None else set(kept)
    changes: List[PriceChange] = []
    left: List[PriceNote] = []
    refused: List[PriceNote] = []
    adding = {str(sku) for sku in adding}
    for sku in sorted(named):
        typed, shown = named[sku]
        typed = tcgcsv.format_price(typed)
        shown = None if shown in (None, "") else tcgcsv.format_price(shown)
        if sku in adding:
            if sku not in kept_skus:
                left.append(PriceNote(sku, "", LEFT_ADDS_COPIES, price=typed))
            continue
        if sku not in candidates:
            refused.append(PriceNote(sku, "", REFUSED_NOT_IN_SEND, price=typed))
            continue
        name, plan = candidates[sku]
        plan = tcgcsv.format_price(plan)
        now = prices.get(sku)
        note = dict(sku=sku, name=str(name or ""), price=plan, live=now, shown=shown)
        if plan != typed:
            refused.append(PriceNote(why=REFUSED_NOT_SAVED, **dict(note, price=typed)))
        elif Decimal(plan) < Decimal(str(floor)):
            refused.append(PriceNote(why=REFUSED_BELOW_FLOOR, **note))
        elif int(live.get(sku, 0)) <= 0:
            left.append(PriceNote(why=LEFT_NOT_LIVE, **note))
        elif now == plan:
            left.append(PriceNote(why=LEFT_ALREADY, **note))
        elif now != shown:
            if leave_live_moved:
                left.append(PriceNote(
                    why=LEFT_LIVE_MOVED, source=postings.SUGGESTED if sku in kept_skus else None, **note
                ))
            else:
                refused.append(PriceNote(why=REFUSED_LIVE_MOVED, **note))
        else:
            extra = {"row": suggested[sku]} if sku in suggested else {}
            if sku in kept_skus:
                extra["source"] = postings.SUGGESTED
            changes.append(PriceChange(sku=sku, name=str(name or ""), price=plan, was=now, **extra))
    return changes, left, refused


#: How far a kept suggestion's price may drift between the screen's draw and the press before the
#: press leaves it out: the larger of this fraction of the drawn price and this many dollars. TCGplayer's
#: market moves cents every few minutes (measured: 45 of 1409 rows in 16 minutes), so an exact match
#: refused every large send. A suggestion inside it is sent at the FRESH price and named under `moved`.
SUGGESTION_DRIFT_FRACTION = Decimal("0.05")
SUGGESTION_DRIFT_DOLLARS = Decimal("0.05")


def drift_allowed(named: Decimal, fresh: Decimal) -> bool:
    """Whether a rebuilt price is close enough to the drawn one to be sent in its place."""
    return abs(fresh - named) <= max(SUGGESTION_DRIFT_DOLLARS, abs(named) * SUGGESTION_DRIFT_FRACTION)


def suggestions_past_cap(
    named: Mapping[str, tuple],
    prices: Mapping[str, Optional[str]],
    limit: Decimal,
    names: Mapping[str, str],
) -> List[PriceNote]:
    """The kept suggestions that move TCGplayer's price by more than `limit` (a fraction).

    THE CAP `pipeline/suggest.py:review` SORTS BY, MEASURED ON THE PRICE TCGPLAYER SHOWS NOW AND
    NEVER ON THE `was` THE SCREEN DREW. `review` needs a market to price from and a send has none,
    so its cap is the part that can be re-checked. `named` is SKU -> (price, was). A SKU TCGplayer
    shows no price for is not judged here; `price_changes` leaves or refuses it.
    """
    out: List[PriceNote] = []
    for sku in sorted(named):
        now = prices.get(sku)
        if not now or Decimal(now) <= 0:
            continue
        price = tcgcsv.format_price(named[sku][0])
        if abs(Decimal(price) - Decimal(now)) / Decimal(now) > limit:
            out.append(PriceNote(sku, str(names.get(sku) or ""), REFUSED_PAST_CAP, price=price, live=now))
    return out


@dataclass(frozen=True)
class LiveMove:
    """Live copies of a card that a LISTING row moves to its price (the owner's ruling,
    2026-09-24, round 7): a new copy of a card already live carries Banchi's stored price, and
    TCGplayer lists every copy of one SKU at one price, so the live copies move with it."""

    sku: str
    name: str
    copies: int
    price: str
    was: Optional[str]

    def as_dict(self) -> dict:
        return {"sku": self.sku, "name": self.name, "copies": self.copies, "price": self.price, "was": self.was}


def live_moves(
    going: Mapping[str, tuple],
    named: Mapping[str, tuple],
    live: Mapping[str, int],
    prices: Mapping[str, Optional[str]],
    floor=None,
    leave_live_moved: bool = False,
) -> tuple:
    """`(moves, left, refused)`: the live copies this press's LISTING rows move, any listing
    row LEFT OUT because TCGplayer's price moved, and any move the button did not name.

    `going` is SKU -> (name, the row's price) for every row that adds a copy. A row moves live
    copies when TCGplayer holds some and shows another price. The button names each move it
    drew with its price, its count and the live price it showed (`named`, SKU -> (price, copies,
    was), off the same newest live export the worklist carries). A move the button did not name,
    or named at another price, REFUSES the press with the live figure as data, so the screen can
    say "TCGplayer shows $X now" and send again. So does a move named at another count of live
    copies.

    A LISTING ROW OVERWRITES THE PRICE TCGPLAYER SHOWS, so it is judged as a price-only row is
    (`price_changes`, D273): when TCGplayer's price is not the `was` the
    screen showed, a hand edit would be lost. That card is LEFT OUT (`live_moved`, with `live`,
    `shown` and the live `copies`) when `leave_live_moved` is set, the send's own door, and the
    rest goes; otherwise REFUSED. A 2-tuple names no `was`, which reads as no price shown. A card
    with no live copy has no price to overwrite and is not judged here.

    A MOVE UNDER THE STORE'S FLOOR (`floor`, `policy.threshold`) IS REFUSED `below_floor`, as
    data, and never offered back (round 8, R7-1): the rule S1 gave a price-only row.

    A LIVE ROW WITH COPIES AND NO PRICE IS A MOVE, from no price to the row's (round 8, R7-4).
    Whether TCGplayer's real export can hold one is not known, and naming it is the safe side.
    """
    moves: List[LiveMove] = []
    left: List[PriceNote] = []
    refused: List[PriceNote] = []
    for sku in sorted(going):
        name, price = going[sku]
        price = tcgcsv.format_price(price)
        held = int(live.get(sku, 0))
        now = prices.get(sku)
        if held <= 0 or now == price:
            continue
        if floor is not None and Decimal(price) < Decimal(str(floor)):
            refused.append(
                PriceNote(sku, str(name or ""), REFUSED_BELOW_FLOOR, price=price, live=now, copies=held)
            )
            continue
        told_price, told_copies, *told_was = named.get(sku, (None, None))
        if told_price is None or tcgcsv.format_price(told_price) != price:
            refused.append(
                PriceNote(sku, str(name or ""), REFUSED_MOVE_UNNAMED, price=price, live=now,
                          shown=None if told_price is None else tcgcsv.format_price(told_price),
                          copies=held)
            )
            continue
        if told_copies is None or int(told_copies) != held:
            refused.append(
                PriceNote(sku, str(name or ""), REFUSED_MOVE_COUNT, price=price, live=now,
                          shown=None if told_copies is None else str(int(told_copies)), copies=held)
            )
            continue
        shown = told_was[0] if told_was else None
        shown = None if shown in (None, "") else tcgcsv.format_price(shown)
        if now != shown:
            note = PriceNote(sku, str(name or ""), LEFT_LIVE_MOVED, price=price, live=now, shown=shown, copies=held)
            if leave_live_moved:
                left.append(note)
            else:
                refused.append(replace(note, why=REFUSED_LIVE_MOVED))
            continue
        moves.append(LiveMove(sku=sku, name=str(name or ""), copies=held, price=price, was=now))
    return moves, left, refused


def price_report(changes: Sequence[PriceChange], left=(), refused=(), moves=()) -> dict:
    """The JSON object `cli/cmd_emit.py` prints for the price-only rows, the ones it did not
    write, and the live copies its listing rows move. `server/send_routes.py` reads it."""
    return {
        "send_prices": {
            "rows": [change.as_dict() for change in changes],
            "left": [note.as_dict() for note in left],
            "refused": [note.as_dict() for note in refused],
            "moves": [move.as_dict() for move in moves],
        }
    }
