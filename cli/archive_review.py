"""Route a price-history archive refusal to the standing review queue.

WHY THIS EXISTS. `banchi archive sweep` (`cli/cmd_pricearchive.py`, `pipeline/pricearchive.py`)
reads every SKU this store has sold or holds against a live catalogue mirror. A SKU it
cannot resolve is an unfixed identification sitting in the `cards` table — `CLAUDE.md`'s
hard rule already names the remedy: "Never guess an identification, a variant, or a price.
Ambiguity goes to the review queue with its photo." This module is the one new hop between
a sweep's own refusal and that queue.

THE PRIMITIVE ALREADY EXISTS AND IS REUSED, NOT REBUILT (D167). `store/queues.py:Queue.upsert`
is the one function that may add a review entry: it preserves `first_seen`, and it refuses to
re-queue a position a human has already cleared. `cli/cmd_join.py` and `cli/requeue.py` are its
two existing callers; this is a third, over a different source of ambiguity. Nothing here
writes a second copy of that logic.

WHY THE MATCH IS THE CARD'S OWN FIELDS, NEVER THE SKU ALONE. A SKU can cover several physical
copies that carry different stored numbers — measured on the owner's real store, 2026-09-20:
`Exeggutor`, SKU 8936550, in `ME01: Mega Evolution`, covers 7 cards, 6 of them stored `005`
and one stored blank. `pipeline/pricearchive.py:rows_from_store` picks ONE row per SKU (the
last one `cards.select` happens to return) to test against the mirror, so only ONE of those
seven copies was ever actually asked about — the blank one, in this case. Queuing every card
that shares the SKU would put six correctly-numbered copies in front of a human for an
identification question that was never raised. So `cards_for_refusal` matches on the CARD's
own `(name, number, set_name)` against the refused row's shape, never on `sku` alone.

WHY A CARD WITH NO PHOTOGRAPH IS NEVER QUEUED. "A card reaching the queue carries its
photograph. That is what makes the queue answerable" (this task's own wording, echoing
`store/master.py`'s guard elsewhere). A sold card's photograph is reclaimed on purpose (D89),
so a terminal-state card is excluded before the photo check ever has to fire — but the photo
check stays regardless, because a terminal-state filter is a proxy for "has a photo", not a
promise of it.

WHY THE REASON IS `pipeline/variant.py:NO_CATALOG_ROW`, NOT A NEW STRING. It is the vocabulary
the real join ladder already uses for exactly this shape of failure — zero candidate rows
found in the catalogue — and `docs/decisions/`'s own rule (`building-check-primitive-first`)
is to reuse the constant the code already emits rather than mint a second word for one fact.

WHAT THIS DOES NOT DO. It does not call the network, does not read or write
`pipeline/pricearchive.py`, `pipeline/pricehistory.py` or `store/numbers.py`, and it does not
repair a single stored field. It only decides which refusals are safe to route to a human at
all (`is_identification_refusal`, below), and builds the entries `Queue.upsert` already knows
how to hold.

A CARD THIS MODULE CANNOT QUEUE IS NAMED, NEVER SILENTLY ABSENT (`queue_entries`'s own
`QueueBuild.unavailable`, review round, HIGH finding, 2026-09-24) — `CLAUDE.md`'s hard rule,
"never drop a card without saying so", applied to the one shape this module can itself
produce: a SKU-bound card whose evidence (`read_name`/`read_number`/`read_printed_total`)
was never recorded matches its own refusal exactly and still carries no reading to show a
human beside its photograph. `cli/cmd_pricearchive.py:_sweep` prints every one of these BY
POSITION, beside its `review queue` count line, so a reader of the sweep's own output never
has to notice a card is missing to go and ask why.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Iterable, List, Mapping, Optional

from cli import resolve as run_resolve
from pipeline import games, join, pricearchive, pricehistory, tcgcsv, variant
from store import master, queues

# The reason every entry this module writes carries — `pipeline/variant.py`'s own name for
# "the catalogue held zero rows matching this identification", which is exactly what a
# `NotResolvable` refusal off `pipeline/pricehistory.py:ProductIndex.find` means.
ARCHIVE_UNRESOLVED = variant.NO_CATALOG_ROW

# Substrings that mark a refusal as ABOUT THE NETWORK OR THE HOST, never about the card's own
# identification: `pipeline/pricehistory.py:NETWORK_SIGNATURES`, the texts `fetch_json` raises
# (`Blocked`, `Unreachable`, `Offline`), plus `pipeline/pricearchive.py:THROTTLE_REWRITE`, the text
# `cmd_pricearchive` feeds this module in place of a 403 that followed a success. BY THE TIME A
# REFUSAL REACHES THIS MODULE IT IS ALREADY A PLAIN STRING: `Market.readings_for_rows` folds every
# `PriceHistoryError` into `str(exc)` (D231's own note). Both sources are the constants the code
# emits, so a sentence the reader changes moves here with it. No `NotResolvable` text contains one.
_NETWORK_SIGNATURES = (*pricehistory.NETWORK_SIGNATURES, pricearchive.THROTTLE_REWRITE)


def is_identification_refusal(message: str) -> bool:
    """True for a refusal that is a fact about the CARD, never about the network right now.

    A `NotResolvable` message (`pipeline/pricehistory.py:ProductIndex.find`,
    `Market.product_id_for_row`, `Market.category_id`/`group_id`) never contains any of
    `_NETWORK_SIGNATURES` — it names the card's own name, number and set, or the category or
    group tcgcsv does not carry, and nothing about a socket or an HTTP status. A transient
    failure is excluded here rather than queued, because a card that could not be reached
    today is not a card whose STORED IDENTIFICATION is in question — re-running the sweep
    later is its own remedy, and queuing it would send a human to look at a photo for no
    reason connected to what actually failed.
    """
    text = str(message or "")
    return not any(signature in text for signature in _NETWORK_SIGNATURES)


@dataclass(frozen=True)
class _Match:
    card: master.Card
    sku: str
    reason: str


@dataclass(frozen=True)
class SkippedCard:
    """One position `queue_entries` could not queue, and why — plain words, never a code
    a caller has to translate. `position` is `"box/index"`, the same shape every other
    reader of this module's entries already keys on.
    """

    position: str
    reason: str


@dataclass(frozen=True)
class QueueBuild:
    """`queue_entries`'s own answer: the entries ready for `Queue.upsert`, and every
    position it could not build one for — CLAUDE.md's own hard rule, "never drop a card
    without saying so" (review round, HIGH finding, 2026-09-24). A card with no photograph
    was already silently skipped before this fix; a bound card with no recorded reading
    joined it the day `card_reading` landed, and this is what stopped both being silent —
    a caller reports `unavailable` BY NAME, never folds it into a bare count.
    """

    entries: List["queues.QueueEntry"]
    unavailable: List[SkippedCard]


def cards_for_refusals(
    inventory: "master.Inventory",
    rows: Mapping[str, dict],
    refusals: Mapping[str, str],
) -> List[_Match]:
    """Every ON-HAND physical card whose own stored identification is EXACTLY the shape a
    refused SKU's export-shaped row named — see the module docstring for why the match is
    per-card and not per-SKU.

    `rows` is `pipeline/pricearchive.py:rows_from_store`'s own return value (or the same
    shape built by a test): `sku -> {Product Line, Set Name, Number, Product Name,
    TCGplayer Id, Condition}`, keyed by `pipeline/tcgcsv.py`'s column names. A refused SKU
    with no row in `rows` names nothing to match against and is skipped — that shape should
    not occur (every refused SKU was resolved against ITS OWN row a moment earlier), and
    skipping rather than raising keeps this function total over whatever a caller hands it.

    A TRANSIENT (NETWORK) REFUSAL NEVER REACHES THE QUEUE, per `is_identification_refusal`.

    A CARD IN A TERMINAL STATE (D26's `sold`, `retired`, `moved`) IS EXCLUDED — its
    photograph may already be reclaimed (D89), and a departed card is not a question about
    where a human should look next.
    """
    matches: List[_Match] = []
    for sku, message in refusals.items():
        if not is_identification_refusal(message):
            continue
        row = rows.get(sku)
        if row is None:
            continue
        name = str(row.get(tcgcsv.NAME_COLUMN, "") or "")
        number = str(row.get(tcgcsv.NUMBER_COLUMN, "") or "")
        set_name = str(row.get(tcgcsv.SET_COLUMN, "") or "")
        for _, values in inventory.cards.select(
            ("box", "idx", "state", "name", "number", "number_key", "set_name", "game"),
            sku=sku,
        ):
            box, idx, state, card_name, card_number, number_key, card_set, game = values
            if state in master.TERMINAL_STATES:
                continue
            if str(card_name or "") != name or str(card_set or "") != set_name:
                continue
            # The row's own Number cell prefers `number_key` over the bare `number`
            # (D234's own composition, read here rather than reimplemented) — a card
            # matches if EITHER its bare number or its composed key is the one the refused
            # row carried, since `_export_row` may have used either one.
            if number and str(card_number or "") != number and str(number_key or "") != number:
                continue
            if not number and (card_number or "") not in ("", None):
                # The refused row carried no number at all; a card that HAS one stored is a
                # different shape and was not the row this SKU's refusal was ever about.
                continue
            card = inventory.cards.get(f"{box}/{idx}")
            if card is None:
                continue
            matches.append(_Match(card=card, sku=sku, reason=ARCHIVE_UNRESOLVED))
    return matches


def queue_entries(
    matches: Iterable[_Match],
    box_views: Mapping[int, "join.BoxView"],
) -> QueueBuild:
    """`cards_for_refusals`'s matches, each carrying its photograph, ready for
    `store/queues.py:Queue.upsert` — never written here, so a caller stays free to preview.

    Takes the MATCHES rather than re-deriving them, so a caller that already computed them
    (to know which boxes to build `box_views` for) never pays the walk twice.

    `box_views` is `cli/resolve.py:box_views(inventory, boxes=...)`'s own return shape — this
    module does not build one itself, so it never has to open `store/master.py`'s box
    registry a second, competing way. A box missing from it (should not happen; a caller
    builds it from every box a match names) falls back to `join.BoxView()`'s bare index
    space, D58's own precedent for "no layout to consult" rather than a raised exception.

    RETURNS `QueueBuild`, NOT A BARE LIST, since the review round (HIGH finding,
    2026-09-24): a card this function cannot build an entry for must be named, never
    dropped where nothing reads it. Two things stop a match becoming an entry, and BOTH
    are reported here (identity-follows-sku.md lane 7 review: a card with no photograph
    was still being dropped silently after the round above named the OTHER gap and left
    this one — CLAUDE.md's own hard rule is "never drop a card without saying so", not
    "never drop a card without saying so, once"):

      no photograph        collected into `unavailable`, same as the case below. "A card
                           reaching the queue carries its photograph" (this task's own
                           rule) is still true — this function still refuses to build an
                           entry with none — but a card missing one is a card a human
                           still needs told about, the same as one missing a reading:
                           nothing about an ARCHIVE refusal caused the photo to be gone,
                           and nothing about that changes the sweep's own duty to say so.
      no recorded reading  collected into `unavailable`, one `SkippedCard` per position.
                           `card_reading` answering `READING_UNAVAILABLE` (a SKU-bound card
                           whose `read_*` was never recorded) is a direct CONSEQUENCE of
                           routing this refusal here at all — the card matched, a human
                           needs to look at it, and this function is the one place that
                           knows both facts. Silently excluding it would make the sweep's
                           own report say fewer cards needed a look than actually did.
    """
    entries: List["queues.QueueEntry"] = []
    unavailable: List[SkippedCard] = []
    seen: set = set()
    for match in sorted(matches, key=lambda m: (m.card.box, m.card.index)):
        card = match.card
        key = (card.box, card.index)
        if key in seen:
            continue
        if not card.photo:
            seen.add(key)
            unavailable.append(
                SkippedCard(
                    position=f"{card.box}/{card.index}",
                    reason=(
                        f"bound to SKU {card.sku} with no photograph on record — cannot "
                        f"be queued without one to show beside its reading"
                    ),
                )
            )
            continue
        # THE MODEL'S OWN READING, NEVER THE CATALOG IDENTITY — `cli/resolve.py:
        # card_reading` (identity-follows-sku.md §5.1, lane 4), the one place both rules
        # live: an unbound card's `read_*`, or its identity fields where `read_*` was
        # never written (an old reading, not a catalog echo); on a BOUND card, `read_*`
        # only. Once a card is SKU-bound, `card.name`/`card.number` are the bound SKU's
        # own catalog row (§3.1) — building this block from them unconditionally would
        # show the operator the listing's own name back as though it were evidence.
        reading = run_resolve.card_reading(card)
        if reading.outcome == run_resolve.READING_UNAVAILABLE:
            seen.add(key)
            unavailable.append(
                SkippedCard(
                    position=f"{card.box}/{card.index}",
                    reason=(
                        f"bound to SKU {card.sku} with no recorded reading — cannot be "
                        f"queued without one to show beside its photograph"
                    ),
                )
            )
            continue
        seen.add(key)
        game = card.game or games.DEFAULT_GAME
        position = box_views.get(int(card.box), join.BoxView()).at(card.box, card.index)
        entries.append(
            queues.QueueEntry(
                position=f"{card.box}/{card.index}",
                box=card.box,
                index=card.index,
                label=join.place_text(game, position),
                photo=card.photo,
                read={
                    "name": reading.name,
                    "number": reading.number,
                    "set_hint": card.set_hint,
                },
                reason=match.reason,
                candidates=[],
            )
        )
    return QueueBuild(entries=entries, unavailable=unavailable)


def apply(
    review: "queues.Queue",
    entries: Iterable["queues.QueueEntry"],
    parked: Optional["queues.Queue"] = None,
    tally: Optional[Counter] = None,
) -> int:
    """Upsert the entries a sweep may write. Returns how many were NEWLY queued.

    A CARD THAT ALREADY WAITS STAYS AS IT IS. An open entry for another reason keeps its reason
    and its choices, which an upsert would replace whole, and a card in `parked` is not put in
    Review too. The skip is here and not in `Queue.upsert`, whose refresh in place `join` and
    `requeue` rely on. An answered card is never re-asked, and `first_seen` is preserved.

    `tally`, when given, counts each entry once: `new`, `refreshed`, `other_reason`, `parked`
    or `answered`.
    """
    new = 0
    for entry in entries:
        waiting = review.entries.get(entry.position)
        held = parked.entries.get(entry.position) if parked is not None else None
        if any(found is not None and found.cleared_by_human for found in (waiting, held)):
            outcome = "answered"
        elif held is not None:
            outcome = "parked"
        elif waiting is not None and waiting.reason != entry.reason:
            outcome = "other_reason"
        else:
            outcome = "new" if review.upsert(entry) else "refreshed"
        new += outcome == "new"
        if tally is not None:
            tally[outcome] += 1
    return new
