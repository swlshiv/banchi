"""The migration's own classifier (`docs/specs/identity-follows-sku.md` §7, lane 2): which
class a card lands in, whether that class derives or holds, and the audit checks §4.3
asks the merged report to run.

READ-ONLY AND STORE-AGNOSTIC ON PURPOSE. Every function here takes plain data — a
`store.master.Card`, a `store.skus.SkuRow`, a list of raw event dicts — and returns an
answer, never a write. `./banchi cards identity` (`cli/cmd_cards.py`) and
`scripts/identity-replay.py` are the two callers: one reads a live `Store().write()`
snapshot and then performs the binds this module recommends, the other reads a read-only
copy and asserts against what this module recommends without writing anything. Splitting the
classifier out is what lets the replay prove the press's OWN logic rather than a second copy
of it — the replay imports this module and calls the identical `classify_card`/`plan` the
press calls.

THE CLASSES, §7.2's OWN TABLE, TESTED IN THIS ORDER:

    game_mismatch  the card's game claims another product line than its SKU's row.
          `bind_sku` would refuse it, so it is named and left as it is.
    settled  bound by SKU, and `bound_by` says a person or an earlier press chose it
          (`APPROVED_BOUND_BY`). Stays. Never held, and never read from the history lines,
          which name a position that the card may have left.
    T3    a human act (an `answered` or `sku_corrected` event, after the card's own
          `captured_at`) chose the card's current SKU. Derives (owner's ruling 2, §12).
    T5    the read name disputes the SKU's row, or is blank, and no human act governs.
          Held.
    T4s   the read name agrees and the number does not, and the name names more than one
          product in the game's SKU table. Held.
    T4u   the same, but the name names exactly one product (D162). Derives (ruling 1).
    T1    the read name equals the row's after the fold, and the number agrees or is
          blank. Derives — spelling only.
    T2    the read name is a near miss, not disputed, and the number agrees or is blank.
          Derives — spelling only.
    T6    no SKU at all. Nothing to derive.

A CARD WHOSE SKU IS NOT IN THE TABLE (§3.2's escape hatch) is `SKU_UNKNOWN`, reported and
left exactly as it is — `bind_sku` would refuse it, so this module never proposes it.
`SKU_UNKNOWN` is tested before `game_mismatch`, because the mismatch test reads the row.

`derives(cls)` and `held(cls)` are the two predicates every caller needs; a class is never
both. `drifted(card, row)` is the third: a card bound by SKU whose identity no longer equals
its row is derived again and keeps who bound it. `left_while_held(card)` is the fourth: a
held card that has left is left as it is, even in a deriving class.
"""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Callable, Dict, Iterator, List, Mapping, Optional, Sequence, Set, Tuple

from pipeline import games as games_module
from pipeline import setnames, tcgcsv, variant
from pipeline.join import _name_compare_key, name_disputes, number_index_key
from store.master import CORRECTED, IDENTITY_READ, IDENTITY_SKU, MOVED, PERSON_BOUND_BY, Card, is_on_hand
from store.queues import slid_into

if TYPE_CHECKING:
    # `held_review_entry`'s own return type only — its BODY imports `QueueEntry` locally
    # (see that function's docstring for why), so this is the one place the name needs to
    # resolve for the type checker without pulling `store.queues` in at module scope.
    from store.queues import QueueEntry
from store.numbers import (
    NUMBER_AND_PRINTED_TOTAL,
    catalog_number_fields,
    join_key,
    strip_name_suffix,
    strip_set_code,
)
from store.skus import SkuRow, _parse_sku

# ------------------------------------------------------------------------------ the classes

SETTLED = "settled"
T3 = "T3"
T5 = "T5"
T4S = "T4s"
T4U = "T4u"
T1 = "T1"
T2 = "T2"
T6 = "T6"
SKU_UNKNOWN = "sku_unknown"
GAME_MISMATCH = "game_mismatch"

CLASSES = (SETTLED, T3, T5, T4S, T4U, T1, T2, T6, SKU_UNKNOWN, GAME_MISMATCH)
DERIVING_CLASSES = (T1, T2, T3, T4U)
HELD_CLASSES = (T4S, T5)

# The two events that count as a human choosing a SKU (§7.2's own words: "answer or
# correction"). `group_answer` shares the `answered` event name — `do_review_group_answer`
# writes one ordinary `answered` line per card (`server/capture_server.py`, its own
# docstring: "Each position gets its own `answered` history line ... exactly as a single
# answer writes it") — so there is no third event name to add.
HUMAN_ACT_EVENTS = ("answered", "sku_corrected")

#: Each act by which a person chose a card's SKU, and the line that takes that act back. A claim
#: correction reads these: the confirm press chose the SKU too, and an act taken back chose nothing.
CHOICES_AND_TAKE_BACKS = {
    "answered": "unanswered",
    "sku_corrected": "sku_correction_undone",
    "identity_confirmed": "identity_confirm_undone",
}


def derives(cls: str) -> bool:
    return cls in DERIVING_CLASSES


def held(cls: str) -> bool:
    return cls in HELD_CLASSES


def left_while_held(card: Card | CardPlan) -> bool:
    """A card held on its read that has left inventory. A departed card cannot be corrected,
    so no press binds it, whatever its class. `card` is a `Card` or a `CardPlan`."""
    return card.identity_source == IDENTITY_READ and not is_on_hand(card)


def game_mismatch(game: str, row: SkuRow) -> Optional[str]:
    """Why `bind_sku` would refuse a card of `game` on `row` for its product line, or `None`.
    A game with no product line makes no claim."""
    expected = games_module.get(game).get("product_line")
    if not expected or row.product_line == expected:
        return None
    return f"a {row.product_line!r} SKU, and this card's game claims {expected!r}"


def claims_disagree(card: Card, row: SkuRow, changed, set_names: Sequence[str] = ()) -> bool:
    """Whether a claim named in `changed`, as `card` makes it now, disagrees with the SKU's own game,
    set, rarity or finish. An empty claim rules out no row, so a join can match the card anew. The
    correction that empties a claim still takes the card's listing off (`server/capture_server.py`
    `_unbind_join_match`), and a send takes no row for the card until that join (`cli/resolve.py`
    `claim_refusals`).

    A set hint passes where it names the SKU's set by the join's own rules (`pipeline/setnames.py`
    `candidates`), a prefix included, so a block's code stands for each set of the block. It does not
    pass where it is the whole name of another of `set_names`, the sets the store knows for the game."""
    game = card.game or games_module.DEFAULT_GAME
    entry = games_module.get(game)
    if "game" in changed:
        # Two games can share a product line. The one that lists only some rarities of it owns those.
        owner = next(
            (
                other["key"] for other in games_module.GAMES
                if other["product_line"] == row.product_line
                and row.rarity in (other.get("product_line_rarities") or ())
            ),
            games_module.game_for_product_line(row.product_line),
        )
        if game != owner:
            return True
    if "set_hint" in changed and card.set_hint:
        hint = setnames.fold(card.set_hint)
        other = hint != setnames.fold(row.set_name) and any(setnames.fold(name) == hint for name in set_names)
        if other or not setnames.candidates(card.set_hint, [row.set_name], entry.get("set_aliases")):
            return True
    if "rarity_claim" in changed and card.rarity_claim and not variant.rarity_filter(
        [{tcgcsv.RARITY_COLUMN: row.rarity}], card.rarity_claim
    ):
        return True
    if "metadata_finish" in changed and card.metadata_finish:
        claim = card.metadata_finish
        finishes = (claim,) if isinstance(claim, str) else claim
        conditions = entry.get("condition_by_finish") or {}
        # A condition no finish names, such as a sealed product's, says nothing about a finish.
        if row.condition in conditions.values() and row.condition not in {conditions.get(f) for f in finishes}:
            return True
    return False


def claim_corrected(
    events: Sequence[Mapping[str, object]],
    key: str,
    captured_at: Optional[str],
    events_at: Optional[Callable[[str], Sequence[Mapping[str, object]]]] = None,
) -> bool:
    """True when a claim on the card at `key` was corrected since its capture, whether or not a
    listing was taken off. A note is prose and no claim. The card is followed as `newest_human_sku`
    follows it."""
    for event in _card_lines(events, key, events_at):
        at = event.get("at")
        if captured_at and isinstance(at, str) and at < captured_at:
            continue
        changed = event.get("changed") if event.get("event") == CORRECTED else None
        if isinstance(changed, Mapping) and set(changed) - {"note"}:
            return True
    return False


# --------------------------------------------------------------------- number agreement (§6)


def number_agrees(strategy: str, read_number, read_printed_total, row_number: str) -> bool:
    """§6's own test, "equal or blank": a blank read is no evidence and never disputes: the
    same rule `pipeline/join.name_disputes` and `name_corroborates` already apply to a blank
    name, carried over to the number here. A present read must fold-equal the row's own
    cell.

    Pokemon (`store/numbers.NUMBER_AND_PRINTED_TOTAL`): `store/numbers.join_key` of the
    read pair, then `pipeline/join.number_index_key` on both sides — the SAME fold
    `Catalog.rows_for_key` already applies, so a card that would join to this exact row
    agrees here too. A read that carries its own "/total" ("84/198") stands alone and is judged
    on that total. A bare number with no total, or a one-sided slash ("84/", "/132"), cannot
    compose the key the row is indexed by (`pipeline/join.py:_key_number_and_printed_total`'s
    own rule), so it counts as blank rather than as a guessed disagreement.

    Every other strategy: `store/numbers.strip_set_code` of the read (D55/D67 — a model that
    glued a set code onto the front), then the same `number_index_key` fold.
    """
    key = _read_number_key(strategy, read_number, read_printed_total)
    return key is None or key == number_index_key(row_number)


def _read_number_key(strategy: str, read_number, read_printed_total) -> Optional[str]:
    """The read pair, folded to the same key `number_agrees` compares the row against, or
    `None` for "no evidence" (blank, or half a Pokemon pair) — the one place both
    `number_agrees` and the review-candidate builder derive it, so the two can never fold
    the read two different ways."""
    if strategy == NUMBER_AND_PRINTED_TOTAL:
        if not read_number:
            return None
        # A number that already carries its own "/total" is composed; gluing the total on again would never match a row.
        # It is judged on that total even when `read_printed_total` is None.
        stripped = strip_set_code(read_number)
        if "/" in stripped:
            left, _, right = stripped.partition("/")
            if not left.strip() or not right.strip():
                return None  # a one-sided slash is half a pair: no evidence
            composed = stripped
        elif not read_printed_total:
            return None
        else:
            composed = join_key(read_number, read_printed_total)
    else:
        if not read_number:
            return None
        composed = strip_set_code(read_number)
    return number_index_key(composed)


# ------------------------------------------------------------------------- name agreement


def _row_dict(row: SkuRow) -> tcgcsv.Row:
    """A `SkuRow` reshaped as the one-column dict `pipeline/join.name_disputes` reads —
    `Product Name` is the only cell that test consults."""
    return {tcgcsv.NAME_COLUMN: row.product_name}


def name_fold_matches(read_name: Optional[str], row_product_name: str) -> bool:
    """T1's own test: the read name EQUALS the row's after the fold both
    `name_disputes`/`name_corroborates` already apply on the catalog side —
    `pipeline.join._name_compare_key`, reused rather than re-derived (the fence's own
    instruction: reuse `pipeline/join.name_disputes`, write no second rule — this is the
    exact fold that function already carries, imported rather than restated).
    """
    if not (read_name or "").strip():
        return False
    return _name_compare_key(read_name) == _name_compare_key(row_product_name, catalog_side=True)


# ------------------------------------------------------------- product ambiguity (D162, T4s/T4u)


def _product(row: SkuRow) -> Tuple[str, str, str]:
    """What makes two SKU rows one product inside a product line. The name is part of it: a
    set and number can carry two products, such as a store-exclusive twin."""
    return (row.set_name, row.product_name, row.number)


def distinct_products_by_line(skus: Mapping[str, SkuRow]) -> Dict[str, List[SkuRow]]:
    """One representative `SkuRow` per (set, name, number) — a "product" in §3.2's own
    words, the `sku_products` view's grouping — bucketed by `product_line`. Built once per
    plan rather than per card: `matching_products` below only ever reads this.
    """
    seen: Dict[str, Set[Tuple[str, str, str]]] = {}
    out: Dict[str, List[SkuRow]] = {}
    for row in skus.values():
        product = _product(row)
        line_seen = seen.setdefault(row.product_line, set())
        if product in line_seen:
            continue
        line_seen.add(product)
        out.setdefault(row.product_line, []).append(row)
    return out


def rows_by_product(skus: Mapping[str, SkuRow]) -> Dict[Tuple[str, str, str, str], List[SkuRow]]:
    """Every SKU row of each product, keyed (line, set, name, number) — what a review choice
    is picked from, and what the rarity audit compares. `distinct_products_by_line` stays one
    row per product, because `matching_products` counts its rows."""
    out: Dict[Tuple[str, str, str, str], List[SkuRow]] = {}
    for row in skus.values():
        out.setdefault((row.product_line, *_product(row)), []).append(row)
    return out


def matching_products(
    read_name: Optional[str], products: Sequence[SkuRow]
) -> List[Tuple[str, str]]:
    """The distinct `(set_name, number)` products, among `products`, this read NAMES —
    D162's own uniqueness question, "how many products does this name name", answered the
    same way `pipeline/join.py:Catalog.rows_for_name`/`_by_name` already answer it: an EXACT
    fold-bucket lookup (`_name_compare_key`, catalog side folded, read side not), never
    `name_disputes`'s lenient near-miss threshold. The two tests answer different questions
    — `name_disputes` asks "does this read disagree with ONE specific row" (T5's gate,
    deliberately lenient so a typo does not read as a different card); this asks "which
    products, exactly, does this spelling identify" (a lookup, and D162's own worked
    example — `Aspirant's Climb` — is an exact match on both sides). Reusing the lenient
    test here over-counted: measured on the owner's store, it moved 6 cards from T4u into
    T4s that the exact fold correctly keeps unique.
    """
    key = _name_compare_key(read_name)
    if not key:
        return []
    out: List[Tuple[str, str]] = []
    for row in products:
        if _name_compare_key(row.product_name, catalog_side=True) == key:
            out.append((row.set_name, row.number))
    return out


# ------------------------------------------------------------- the newest human act (§3.1, §7.4)


def _departure(lines: Sequence[Mapping[str, object]], before: int, old: str, new: Optional[str]) -> int:
    """The index in `lines`, under `before`, of the newest line by which a card left `old`, for `new`
    where one is given. -1 where none says so."""
    for at in range(before - 1, -1, -1):
        line = lines[at]
        moved_to = line.get("moved_to")
        if line.get("event") == MOVED and line.get("position") == old and moved_to and new in (None, moved_to):
            return at
    return -1


def _card_lines(
    events: Sequence[Mapping[str, object]],
    key: str,
    events_at: Optional[Callable[[str], Sequence[Mapping[str, object]]]],
) -> Iterator[Mapping[str, object]]:
    """The history lines of the card that stands at `key`, newest first, under each position it has
    held. A card that a mid-box delete slid has a line with `renumbered_from`, a moved one a line with
    `moved_from`, and one whose move was undone a line with `moved_back_from`. `events_at(position)`
    gives the lines of that position's box, for a card that came from another one."""
    lines = events
    at = len(lines) - 1
    slid = False  # the card's own slide was followed, so its `renumbered` marker is still to come
    while at >= 0:
        event = lines[at]
        at -= 1
        if slid_into(event, key):
            if not slid:
                return  # older lines here are about another card
            slid = False
            continue
        if event.get("position") != key:
            continue
        yield event
        if event.get("renumbered_from"):
            key, slid = str(event["renumbered_from"]), True
        elif event.get("moved_back_from"):
            # What happened between the move and its undo happened to the card elsewhere: nothing did,
            # or the undo was refused. Go on from where it left here.
            left = _departure(lines, at + 1, key, None)
            at = left if left >= 0 else at
        elif event.get("moved_from"):
            old = str(event["moved_from"])
            if old.split("/", 1)[0] != key.split("/", 1)[0]:
                lines = events_at(old) if events_at is not None else ()
                at = len(lines) - 1
            at = _departure(lines, at + 1, old, key)
            key = old


def newest_human_sku(
    events: Sequence[Mapping[str, object]],
    key: str,
    captured_at: Optional[str],
    take_backs: Optional[Mapping[str, str]] = None,
    events_at: Optional[Callable[[str], Sequence[Mapping[str, object]]]] = None,
) -> Optional[str]:
    """The SKU the newest `answered`/`sku_corrected` line of the card at `key` chose, scoped to
    AFTER the card's own `captured_at` (§3.1's "6/53" finding: a position reused by a later
    physical card must not be credited with the earlier card's answer; the replay's own
    newest-human-act check restates
    it as the replay's own bar). `events` must already be in ascending `id` order (oldest
    first — `store/db.py:events_at`'s own contract), so the last qualifying line IS the
    newest: no timestamp comparison needed, and none is attempted, because a stamp typed
    from a stalled clock (D81's own worry) would sort no worse than one typed correctly.

    THE CARD IS FOLLOWED, not the position (`_card_lines`): a move or a delete behind which it slid
    leaves the line that chose its SKU under an older position.

    None when nothing qualifies — no human ever answered this card, or the newest human line
    predates its own capture (the reused-position case) and so belongs to whatever card sat
    here before.

    `take_backs` (`CHOICES_AND_TAKE_BACKS`) names the acts to read in place of `HUMAN_ACT_EVENTS`
    and the line that takes each one back: an act taken back is skipped.
    """
    acts = HUMAN_ACT_EVENTS if take_backs is None else tuple(take_backs)
    undoes = {} if take_backs is None else {back: act for act, back in take_backs.items()}
    taken_back: Counter = Counter()  # read newest first, so each take-back comes before its act
    for event in _card_lines(events, key, events_at):
        at = event.get("at")
        if captured_at and isinstance(at, str) and at < captured_at:
            continue
        name = str(event.get("event"))
        if name in undoes:
            taken_back[undoes[name]] += 1
        elif name in acts:
            if taken_back[name]:
                taken_back[name] -= 1
                continue
            sku = event.get("sku")
            return str(sku) if sku else None
    return None


def set_hint_replaced(
    events: Sequence[Mapping[str, object]],
    key: str,
    captured_at: Optional[str],
    events_at: Optional[Callable[[str], Sequence[Mapping[str, object]]]] = None,
) -> bool:
    """True when a set hint on the card at `key` was emptied or changed since its capture (D333). The free
    reader reads a hinted card against that one set, so a read made under a hint that no longer stands
    only repeats it. A saved read does not say which hint it ran under, so the card's history does. The
    card is followed as `newest_human_sku` follows it."""
    for event in _card_lines(events, key, events_at):
        at = event.get("at")
        if captured_at and isinstance(at, str) and at < captured_at:
            continue
        changed = event.get("changed") if event.get("event") == CORRECTED else None
        if isinstance(changed, Mapping) and (changed.get("set_hint") or {}).get("from"):
            return True
    return False


# --------------------------------------------------------------- the read backfill (§3.4, §7.3.1)


def backfill_read(
    cid: Optional[str],
    identifications_by_digest: Mapping[str, Mapping[str, object]],
    fallback_name: Optional[str],
    fallback_number: Optional[str],
    fallback_printed_total: Optional[str],
) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    """`(read_name, read_number, read_printed_total)` for one card: the `identifications`
    entry whose `photo_sha256` equals this card's `cid` (§3.4: "the store's `identifications`
    table (keyed by photograph digest)" — the table is keyed by POSITION on disk, so the
    caller builds `identifications_by_digest` as the reverse index over every entry's own
    `photo_sha256`, which is what makes this robust to a reused position — §3.1's "6/53"
    case again). Falls back to the card's own CURRENT fields where no entry matches (§7.2:
    "0 cards today").
    """
    entry = identifications_by_digest.get(cid) if cid else None
    if entry is None:
        return fallback_name, fallback_number, fallback_printed_total
    identification = entry.get("identification")
    if not isinstance(identification, dict):
        return fallback_name, fallback_number, fallback_printed_total
    name = identification.get("name")
    number = identification.get("number")
    printed_total = identification.get("printed_total")
    if name is None and number is None and printed_total is None:
        return fallback_name, fallback_number, fallback_printed_total
    return name, number, printed_total


def stored_read(card: Card) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    return card.read_name, card.read_number, card.read_printed_total


def has_stored_read(card: Card) -> bool:
    """Whether the card carries any part of a reading. A blank name is a reading."""
    return any(value is not None for value in stored_read(card))


# ------------------------------------------------------------------------------ classification


@dataclass(frozen=True)
class Classification:
    """One card's class, and the identity it would carry after the migration.

    `new_name`/`new_number`/`new_printed_total` are set only when `derives(cls)` or
    `cls == SETTLED` — the
    composed identity `bind_sku` would write, computed the SAME way `bind_sku` composes it
    (`store/numbers.strip_name_suffix`, `store/numbers.catalog_number_fields`) so a preview
    can never predict something the press would not actually write.
    """

    cls: str
    row: Optional[SkuRow]
    new_name: Optional[str] = None
    new_number: Optional[str] = None
    new_printed_total: Optional[str] = None


def classify_card(
    *,
    sku: Optional[str],
    game: str,
    row: Optional[SkuRow],
    read_name: Optional[str],
    read_number: Optional[str],
    read_printed_total: Optional[str],
    human_sku: Optional[str],
    products_by_line: Mapping[str, Sequence[SkuRow]],
    identity_source: Optional[str] = None,
    bound_by: Optional[str] = None,
) -> Classification:
    """§7.2's ladder, tested in the table's own order."""
    if not sku:
        return Classification(cls=T6, row=None)
    if row is None:
        return Classification(cls=SKU_UNKNOWN, row=None)
    if game_mismatch(game, row):
        return Classification(cls=GAME_MISMATCH, row=row)

    strategy = games_module.get(game)["join_key"]

    def derived_identity() -> Tuple[str, Optional[str], Optional[str]]:
        number, printed_total = catalog_number_fields(strategy, row.number)
        return strip_name_suffix(row.product_name), number, printed_total

    if identity_source == IDENTITY_SKU and bound_by in APPROVED_BOUND_BY:
        name, number, printed_total = derived_identity()
        return Classification(cls=SETTLED, row=row, new_name=name, new_number=number,
                               new_printed_total=printed_total)

    if human_sku is not None and human_sku == sku:
        name, number, printed_total = derived_identity()
        return Classification(cls=T3, row=row, new_name=name, new_number=number,
                               new_printed_total=printed_total)

    disputed = name_disputes(read_name, [_row_dict(row)])
    blank_name = not (read_name or "").strip()
    if disputed or blank_name:
        return Classification(cls=T5, row=row)

    if not number_agrees(strategy, read_number, read_printed_total, row.number):
        products = matching_products(read_name, products_by_line.get(row.product_line, ()))
        if len(products) > 1:
            return Classification(cls=T4S, row=row)
        name, number, printed_total = derived_identity()
        return Classification(cls=T4U, row=row, new_name=name, new_number=number,
                               new_printed_total=printed_total)

    name, number, printed_total = derived_identity()
    cls = T1 if name_fold_matches(read_name, row.product_name) else T2
    return Classification(cls=cls, row=row, new_name=name, new_number=number,
                           new_printed_total=printed_total)


# ------------------------------------------------------------------------------- reading rows


def read_skus(conn: sqlite3.Connection) -> Dict[str, SkuRow]:
    """Every `skus` row, parsed through the table's own `_parse_sku` (reused, not
    re-derived) — the read-only door: a plain `SELECT`, never `db.connect`."""
    out: Dict[str, SkuRow] = {}
    for key, payload in conn.execute("SELECT key, payload FROM skus"):
        try:
            record = json.loads(payload)
        except (TypeError, ValueError):
            continue
        row = _parse_sku(str(key), record)
        if row is not None:
            out[str(key)] = row
    return out


def read_cards(conn: sqlite3.Connection) -> List[Card]:
    """Every card, as a plain `store.master.Card` — the same `Card(**known)` construction
    `store/master.py:Inventory.CARDS`'s own `parse` uses, reached here without
    `db.connect` (`payload` already carries the whole `asdict`, §-scoped read in `cli/
    cmd_cards.py`'s own `_cards` helper)."""
    known = set(Card.__annotations__)
    out: List[Card] = []
    for (payload,) in conn.execute("SELECT payload FROM cards"):
        try:
            record = json.loads(payload)
        except (TypeError, ValueError):
            continue
        out.append(Card(**{k: v for k, v in record.items() if k in known}))
    return out


def read_identifications_by_digest(conn: sqlite3.Connection) -> Dict[str, dict]:
    """The `identifications` table, re-keyed by `photo_sha256` rather than by position —
    `backfill_read`'s own index (§3.4). The LAST entry wins per digest, which is never
    observed to matter (0 collisions measured, §3.2's sibling measurement) and is the same
    "newest wins" default every other fold in this repo uses when it must pick one."""
    out: Dict[str, dict] = {}
    for (payload,) in conn.execute("SELECT payload FROM identifications"):
        try:
            record = json.loads(payload)
        except (TypeError, ValueError):
            continue
        digest = record.get("photo_sha256")
        if isinstance(digest, str) and digest:
            out[digest] = record
    return out


def read_human_events(conn: sqlite3.Connection) -> List[dict]:
    """Every `answered`/`sku_corrected` event, oldest first (`ORDER BY id`, `store/
    db.py:events_at`'s own ordering) — `newest_human_sku`'s whole input."""
    placeholders = ",".join("?" for _ in HUMAN_ACT_EVENTS)
    out: List[dict] = []
    for (payload,) in conn.execute(
        f"SELECT payload FROM events WHERE event IN ({placeholders}) ORDER BY id",
        HUMAN_ACT_EVENTS,
    ):
        try:
            record = json.loads(payload)
        except (TypeError, ValueError):
            continue
        out.append(record)
    return out


def listing_skus(conn: sqlite3.Connection) -> Set[str]:
    """Every SKU `listings` names — §4.3's second audit reads cards AND listings."""
    out: Set[str] = set()
    for (key,) in conn.execute("SELECT key FROM listings"):
        if key:
            out.add(str(key))
    return out


# ------------------------------------------------------------------------------------ the plan


@dataclass(frozen=True)
class CardPlan:
    key: str
    sku: Optional[str]
    game: str
    state: str
    cid: Optional[str]
    classification: Classification
    read_name: Optional[str]
    read_number: Optional[str]
    read_printed_total: Optional[str]
    old_name: Optional[str]
    old_number: Optional[str]
    old_printed_total: Optional[str]
    identity_source: Optional[str] = None
    bound_by: Optional[str] = None

    @property
    def cls(self) -> str:
        return self.classification.cls

    @property
    def identity_moves(self) -> bool:
        """Does the DRAWN identity move to a different card (§7.1) — "One case is the drawn
        name moving to a name the read disputes. The other is the drawn number moving to a
        number the read does not equal after the join's fold." Both halves reuse the exact
        tests the classifier itself ran (`name_disputes`, `number_agrees`), never a bare
        string or case comparison — a case, accent or qualifier difference (D23's own
        tolerance) is a spelling change, never a move, and only the real dispute/fold tests
        can tell the two apart. Reviewed and fixed 2026-09-24 (LOW): the prior `.upper()`
        name test and the unconditional `cls == T4U` number test undercounted T3's own
        number moves entirely — §7.2's own table says 177 of 612 T3 cards move (30 name, 139
        number, 8 both), which combined with T4u's 70 gives 247, not this property's old
        217.

        A card already bound moves only when the press changes what it draws: its row's facts
        changed since the bind. That holds in every class the press rewrites, `settled` too.
        """
        if not (derives(self.cls) or self.cls == SETTLED) or left_while_held(self):
            return False
        row = self.classification.row
        if row is None:
            return False
        name_moves = name_disputes(self.read_name, [_row_dict(row)])
        strategy = games_module.get(self.game)["join_key"]
        number_moves = not number_agrees(
            strategy, self.read_number, self.read_printed_total, row.number,
        )
        if self.identity_source == IDENTITY_SKU:
            new = self.classification
            name_moves = name_moves and self.old_name != new.new_name
            number_moves = number_moves and (self.old_number, self.old_printed_total) != (
                new.new_number, new.new_printed_total,
            )
        return name_moves or number_moves


# --------------------------------------------------------------- the held review entry (§7.3)


def already_cleared(
    review_entries: Mapping[str, object], parked_entries: Mapping[str, object], key: str,
) -> Optional[Tuple[str, str]]:
    """`("review", reason)` or `("parked", reason)` if a human has already cleared THIS
    position under a different question, or `None` if neither queue has.

    BOTH QUEUES, NEVER ONE. §7.3's own premise — "a held card has no answered entry...
    every held card is in the no-human class" — is FALSE for a card a human cleared under
    an EARLIER question before this migration ever ran: `no_catalog_row` in the review
    queue (the join once found no candidate at all), or a D37 stand-down like
    `set_ambiguous` in the PARKED queue. `server/capture_server.py:_drop_from_stores`'s own
    comment is the precedent for checking both: "a position can hold an entry in each
    file... nothing in store/queues.py prevents it." A card cleared in EITHER one has
    already had ITS question answered, and `store/queues.py:Queue.upsert`'s own refusal
    (D167/D4: never re-queue a position a human already answered) is this module's reason
    to check before calling it, not after — the caller reports the block by name instead of
    silently opening nothing.

    Takes plain mappings of duck-typed entries (`.cleared_by_human`, `.reason`) rather than
    `store.queues.QueueEntry` by name, so this stays importable without `store.queues` at
    module scope (see `held_review_entry`'s own docstring for why that import stays local).
    """
    review = review_entries.get(key)
    if review is not None and getattr(review, "cleared_by_human", False):
        return "review", getattr(review, "reason", "")
    parked = parked_entries.get(key)
    if parked is not None and getattr(parked, "cleared_by_human", False):
        return "parked", getattr(parked, "reason", "")
    return None


def _candidate_dict(row: SkuRow, found_by: Optional[str]) -> Dict[str, object]:
    """One SKU row shaped as the wire dict `#/review` already draws — `cli/
    resolve.py:_candidate_rows`' own fields, built off `row.raw` rather than a re-fetched
    export row, because the SKU table's `raw` already carries the whole CSV row verbatim
    (§3.2's own words: "payload... for any column not promoted")."""
    entry: Dict[str, object] = {
        "sku": row.raw.get(tcgcsv.SKU_COLUMN, ""),
        "name": row.product_name,
        "set": row.set_name,
        "number": row.number,
        "condition": row.condition,
        "market": row.raw.get(tcgcsv.MARKET_PRICE_COLUMN, ""),
    }
    if row.rarity:
        entry["rarity"] = row.rarity
    if found_by:
        entry["found_by"] = found_by
    return entry


def _listable_rows(rows: Sequence[SkuRow], game: str, claimed, detected) -> List[SkuRow]:
    """The rows of one product that an answer can take: the game's Near Mint finishes, or
    `Unopened`. The claimed or camera-read finish narrows them, by `pipeline/variant.resolve`'s
    own precedence. A product not stocked in that finish keeps every listable row. The card's
    own `condition` is not read: on a held card it came from the disputed listing."""
    by_finish = games_module.get(game)["condition_by_finish"]
    listable = set(by_finish.values()) | {tcgcsv.SEALED_CONDITION}
    open_rows = [r for r in rows if r.condition in listable]
    claim = (claimed,) if isinstance(claimed, str) else tuple(claimed or ())
    claim = tuple(f for f in claim if f in by_finish)
    read_stands = detected in by_finish and (not claim or detected in claim)
    finishes = (detected,) if read_stands else claim
    wanted = {by_finish[f] for f in finishes}
    return [r for r in open_rows if r.condition in wanted] or open_rows


def held_review_candidates(
    row: SkuRow,
    game: str,
    read_name: Optional[str],
    read_number: Optional[str],
    read_printed_total: Optional[str],
    products_by_line: Mapping[str, Sequence[SkuRow]],
    product_rows: Optional[Mapping[Tuple[str, str, str, str], Sequence[SkuRow]]] = None,
    *,
    claimed=None,
    detected: Optional[str] = None,
) -> List[Dict[str, object]]:
    """§7.3's third thing a held-and-identified card's review entry carries: "the SKU's own
    row, and D253's two candidate sets — the rows the read name finds and the rows the read
    number finds". One list, `found_by` tagging which test found each product first —
    `listing` for the card's own product (ahead of the other two, so it is never shown
    twice under a different tag), `name`, then `number`. A product already tagged keeps its
    first tag, `cli/resolve.py:_candidate_rows`'s own "found_by... only where that question
    has two answers" restated over three rather than two. Each product is offered as its
    listable rows (`_listable_rows`), one per finish where the finish is unknown. The bound
    row is always a choice when it is listable, whatever the finish, because choosing it says
    the listing is right.
    """
    line = row.product_line

    def choices(product_row: SkuRow) -> List[SkuRow]:
        rows = (product_rows or {}).get((line, *_product(product_row)), [product_row])
        return _listable_rows(rows, game, claimed, detected)

    tagged: Dict[Tuple[str, str, str], str] = {_product(row): "listing"}
    ordered: List[SkuRow] = [row] if _listable_rows([row], game, None, None) else []
    ordered += [r for r in choices(row) if r not in ordered]
    for candidate in products_by_line.get(line, ()):
        product = _product(candidate)
        if product in tagged:
            continue
        if not name_disputes(read_name, [_row_dict(candidate)]):
            tagged[product] = "name"
            ordered.extend(choices(candidate))
    strategy = games_module.get(game)["join_key"]
    read_key = _read_number_key(strategy, read_number, read_printed_total)
    if read_key is not None:
        for candidate in products_by_line.get(line, ()):
            product = _product(candidate)
            if product in tagged:
                continue
            if number_index_key(candidate.number) == read_key:
                tagged[product] = "number"
                ordered.extend(choices(candidate))
    return [_candidate_dict(r, tagged[_product(r)]) for r in ordered]


def held_review_entry(card: Card, row: SkuRow, plan: "MigrationPlan") -> "QueueEntry":
    """The review entry §7.3 opens for a held, IDENTIFIED card — `+listing_disputed`
    (`pipeline/routing.py`), "Is the listing the right card?" (`app/src/ReviewQueue.tsx`).

    `Queue.upsert` (`store/queues.py`) accepts it: a held card has no answered entry, so the
    refusal that protects an already-cleared position never fires. Local imports — `store.
    queues`/`pipeline.join` both sit ABOVE this module in a caller's own import, and pulling
    them in at module scope here would risk the cycle `store/`'s D63 rule exists to name;
    neither module imports this one, so the risk is theoretical, but the cost of a local
    import is one line and the cost of getting that judgement call wrong is a broken
    `./banchi cards identity --write`.
    """
    from pipeline.join import Position, place_text
    from pipeline.routing import LISTING_DISPUTED
    from store.queues import QueueEntry

    position = Position(box=card.box, index=card.index)
    candidates = held_review_candidates(
        row, card.game or games_module.DEFAULT_GAME, card.read_name, card.read_number,
        card.read_printed_total, plan.products_by_line, plan.rows_by_product,
        claimed=card.metadata_finish, detected=card.detected_finish,
    )
    return QueueEntry(
        position=card.key,
        box=card.box,
        index=card.index,
        label=place_text(card.game or games_module.DEFAULT_GAME, position),
        photo=card.photo,
        read={
            "name": card.read_name,
            "number": card.read_number,
            "printed_total": card.read_printed_total,
            "set_hint": card.set_hint,
        },
        confidence=card.confidence,
        reason=LISTING_DISPUTED,
        candidates=candidates,
        market=None,
    )


# §5.5: D242 (`cards contradictions`, `cards sku-names`) retires into this report's
# name half and number half. Both exclude a card a human has already answered — "a human who
# chose that SKU off the photograph has already answered the report's question", and a guard
# that goes red on an answered question is spent (§5.5's own words). `migration` belongs
# beside the four human acts, EVEN THOUGH NO HUMAN CHOSE IT: the owner approved every T3
# and T4u case at migration time — ruling 1 for T4u's 70, ruling 2 for T3's 38 disputed
# names, "listed once" in the preview and never again. Without this a migration-bound card
# reports the identical dispute on EVERY future run forever, which is the exact cry-wolf
# failure §5.5 exists to prevent — reviewed and found HIGH, 2026-09-24: every re-run after
# `--write` reported all 38 T3 names and 217 numbers, unbounded. `identity_drift` above is
# NOT gated on this tuple — a migration-bound card whose SKU facts later change (a real
# TCGplayer rename) must still be caught, and it is, because that check runs before this
# one. Named `APPROVED_BOUND_BY` rather than `PERSON_BOUND_BY`, because "the owner approved
# this identity" is what every member now has in common, not "a human clicked it".
APPROVED_BOUND_BY = PERSON_BOUND_BY + ("migration",)


@dataclass(frozen=True)
class AuditFindings:
    """§4.3 point 2 and §5.5, the merged report's own two halves.

    `identity_drift`/`sku_not_in_table`/`rarity_disagreement`/`game_mismatches` are §4.3's
    audit failures. `departed_mismatches` are game mismatches on cards that have left: named,
    never a failure. `name_half`/`number_half` are D242's replacement (§5.5): every
    SKU-bound card, `bound_by` not in `APPROVED_BOUND_BY`, whose READ still disputes the row it is bound to — a
    property that can change after the bind, when a newer export changes the row's own
    facts (§3.2's `sku_facts_changed`)."""

    identity_drift: List[Tuple[str, str]] = field(default_factory=list)
    sku_not_in_table: List[Tuple[str, str]] = field(default_factory=list)
    rarity_disagreement: List[Tuple[Tuple[str, str, str, str], List[str]]] = field(
        default_factory=list
    )
    game_mismatches: List[Tuple[str, str]] = field(default_factory=list)  # (key, why)
    departed_mismatches: List[Tuple[str, str]] = field(default_factory=list)  # (key, why)
    compared: int = 0  # cards whose identity was checked against their SKU row
    name_half: List[str] = field(default_factory=list)
    number_half: List[str] = field(default_factory=list)
    held_on_read: List[Tuple[str, str]] = field(default_factory=list)


def drifted(card: Card, row: SkuRow) -> bool:
    """§4.3's first failure: the identity fields of a card bound to `row` do not equal it."""
    strategy = games_module.get(card.game or games_module.DEFAULT_GAME)["join_key"]
    number, printed_total = catalog_number_fields(strategy, row.number)
    expected = (
        strip_name_suffix(row.product_name), number, printed_total, row.rarity,
        row.set_name, row.condition,
    )
    actual = (
        card.name, card.number, card.printed_total, card.rarity, card.set_name,
        card.condition,
    )
    return expected != actual


def audit(cards: Sequence[Card], skus: Mapping[str, SkuRow], listings: Set[str]) -> AuditFindings:
    """§4.3's checks, over the CURRENT store (whatever bindings already exist —
    zero, on a store lane 2 has not yet written to)."""
    identity_drift: List[Tuple[str, str]] = []
    sku_not_in_table: List[Tuple[str, str]] = []
    name_half: List[str] = []
    number_half: List[str] = []
    held_on_read: List[Tuple[str, str]] = []
    mismatched: List[Tuple[str, str]] = []
    departed_mismatched: List[Tuple[str, str]] = []
    compared = 0
    for card in cards:
        if not card.sku:
            continue
        # §4.3 point 3, the residue: a card with a SKU that draws its read.
        if card.identity_source == IDENTITY_READ:
            held_on_read.append((card.key, str(card.sku)))
        row = skus.get(str(card.sku))
        if row is None:
            sku_not_in_table.append((card.key, str(card.sku)))
            continue
        why = game_mismatch(card.game or games_module.DEFAULT_GAME, row)
        if why:
            found = mismatched if is_on_hand(card) else departed_mismatched
            found.append((card.key, f"SKU {card.sku} is {why}"))
            # The checks below read the row through the card's game, so a wrong game
            # would report a second fault that nothing can clear.
            continue
        if getattr(card, "identity_source", None) != IDENTITY_SKU:
            continue
        strategy = games_module.get(card.game or games_module.DEFAULT_GAME)["join_key"]
        compared += 1
        if drifted(card, row):
            identity_drift.append((card.key, str(card.sku)))
        if card.bound_by in APPROVED_BOUND_BY:
            continue
        if name_disputes(card.read_name, [_row_dict(row)]):
            name_half.append(card.key)
        if not number_agrees(strategy, card.read_number, card.read_printed_total, row.number):
            number_half.append(card.key)
    for sku in listings:
        if sku not in skus:
            sku_not_in_table.append(("listings", sku))

    rarity_disagreement = []
    for product, rows in rows_by_product(skus).items():
        rarities = sorted({row.rarity for row in rows})
        if len(rarities) > 1:
            rarity_disagreement.append((product, rarities))
    return AuditFindings(
        identity_drift=identity_drift,
        sku_not_in_table=sku_not_in_table,
        rarity_disagreement=rarity_disagreement,
        name_half=name_half,
        number_half=number_half,
        held_on_read=held_on_read,
        game_mismatches=mismatched,
        departed_mismatches=departed_mismatched,
        compared=compared,
    )


def class_counts(plans: Sequence[CardPlan]) -> Dict[str, int]:
    counts = {cls: 0 for cls in CLASSES}
    for plan in plans:
        counts[plan.cls] += 1
    return counts


@dataclass(frozen=True)
class MigrationPlan:
    """§7.3's whole pass, bundled: every card's classification, and the per-product-line
    map the classifier built to answer D162's uniqueness question — handed back so a caller
    building held-review entries (`held_review_candidates`) never rebuilds it."""

    plans: List[CardPlan]
    products_by_line: Dict[str, List[SkuRow]]
    rows_by_product: Dict[Tuple[str, str, str, str], List[SkuRow]]

    @property
    def counts(self) -> Dict[str, int]:
        return class_counts(self.plans)


def plan_migration(
    cards: Sequence[Card],
    skus: Mapping[str, SkuRow],
    events: Sequence[dict],
    identifications_by_digest: Mapping[str, dict],
) -> MigrationPlan:
    """One `CardPlan` per card — §7.3's whole classification pass, over data the caller has
    already read (a read-only connection, or a live snapshot's tables)."""
    products_by_line = distinct_products_by_line(skus)
    events_by_key: Dict[str, List[dict]] = {}
    for event in events:
        events_by_key.setdefault(str(event.get("position")), []).append(event)

    plans: List[CardPlan] = []
    for card in cards:
        key = card.key
        game = card.game or games_module.DEFAULT_GAME
        row = skus.get(str(card.sku)) if card.sku else None
        # A STORED READING STAYS. The identification under the `cid` can be the first
        # photograph's, and the identity fields of a bound card are the listing's.
        if has_stored_read(card):
            read_name, read_number, read_printed_total = stored_read(card)
        else:
            read_name, read_number, read_printed_total = backfill_read(
                card.cid, identifications_by_digest, card.name, card.number,
                card.printed_total,
            )
        human_sku = newest_human_sku(events_by_key.get(key, ()), key, card.captured_at)
        classification = classify_card(
            sku=card.sku, game=game, row=row, read_name=read_name, read_number=read_number,
            read_printed_total=read_printed_total, human_sku=human_sku,
            products_by_line=products_by_line, identity_source=card.identity_source,
            bound_by=card.bound_by,
        )
        plans.append(CardPlan(
            key=key, sku=card.sku, game=game, state=card.state, cid=card.cid,
            classification=classification, read_name=read_name, read_number=read_number,
            read_printed_total=read_printed_total, old_name=card.name, old_number=card.number,
            old_printed_total=card.printed_total, identity_source=card.identity_source,
            bound_by=card.bound_by,
        ))
    return MigrationPlan(
        plans=plans, products_by_line=products_by_line, rows_by_product=rows_by_product(skus),
    )
