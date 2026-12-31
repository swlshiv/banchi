"""Which queue a card lands in — batch script v2 §5.4.

The variant ladder (D3) decides *which row* a card is. This module decides *whether that
answer is trusted enough to list*, which is a different question and is answered after the
ladder has had its say.

Confidence is the only signal that a card was guessed at. Nothing downstream can catch a
misread collector number: `026/198` read as `025/198` is still a valid number that joins to
a real row, prices cleanly, and ships the wrong card to a buyer. So a low-confidence read
is not a resolution problem to be fixed later — it is the one moment the pipeline knows
something might be wrong, and it has to act on it there.

Four destinations, not two:

  LISTED           resolved, and trusted. Goes in the import file.
  MAIN             the standing review queue. A human looks at the photo.
  PARKED           the standing low-value queue. Not listed, not dropped, and deliberately
                   NOT in the main queue: an unidentifiable 15-cent card may never be worth
                   a tap, and mixing it in with the $12 ones is how the $12 ones get missed.
  NO_MARKET_DATA   matched, but the catalog row carries a blank or $0.00 market price.
                   Not a queue and not sub-threshold — it is a price to be entered by hand
                   on #/pricing (inventory/prices.json). D9: a missing price is an unknown
                   price.

The main/parked cut is made on PRICE, and on the cheapest candidate when nothing resolved —
cheapest, because that is the price the card is worth *at least*, and routing on the
optimistic end of a range would park cards that might be valuable.

An unpriced card sorts LAST in the main queue but is never parked. No price is not a low
price; a misread secret rare is exactly this case.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Optional, Sequence

from pipeline import pricing

# Destinations.
LISTED = "listed"
MAIN = "review"
PARKED = "parked"
NO_MARKET_DATA = "no_market_data"

# Routing reasons that are NOT ladder reasons (those come from `variant`, unchanged, so the
# queue can be triaged by the same strings D3 already defines).
LOW_CONFIDENCE = "low_confidence"
NO_POSITION = "no_position"
IDENTIFICATION_FAILED = "identification_failed"
SET_AMBIGUOUS = "set_ambiguous"
CARD_NOT_DETECTED = "card_not_detected"
# D35 — the collector number could not be read, and the card's row was found by its name
# inside the set the operator declared. Emitted by `join_batch`, the same way and for the
# same reason as `SET_AMBIGUOUS` directly above: both are facts about HOW the catalog row was
# reached, which is the catalog's question and not the finish ladder's.
#
# IT IS A REVIEW REASON ON A CARD THAT RESOLVED, and what is unique about it is that the JOIN
# writes it OVER a successful ladder resolution — `low_confidence` and `no_market_data` also sit
# on resolved cards, but they reach `routing.route` still resolved and are re-routed there,
# where this one arrives already un-resolved. That is the whole of D35. The ladder really did pick one row and the entry really does carry it —
# the card is queued anyway, because a row reached without its number is a row a human should
# see beside the photograph before it is listed. What that costs is one press, not one press
# per card: every such entry offers exactly one candidate under one shared reason, which is
# precisely D29's group-answer eligibility.
NUMBER_UNREAD_NAME_MATCHED = "number_unread_name_matched"
# THE CROSS-CHECK RUN THE OTHER WAY: the number found rows, and the NAME the model read off
# the same photograph matches none of them. Emitted by `join_batch` over a resolution the
# ladder completed, exactly as `NUMBER_UNREAD_NAME_MATCHED` directly above is, and for the
# same reason — it is a fact about how well the catalog row FITS the card, which is the
# catalog's question and not the finish ladder's.
#
# IT IS THE OTHER HALF OF THE RARITY RELEASE AND MUST NOT SHIP WITHOUT IT. The ladder now
# lets a contradicting rarity claim go when the name agrees; on its own that only makes the
# pipeline quieter, in both directions. The claim was never only refusing right cards — it
# was also WAVING WRONG ONES THROUGH whenever the wrong card's rows happened to satisfy it.
# Card `1/51` on the owner's store: read `Irelia, Blade Dancer`, number `190/221`, which in
# that export is `Forgefire Cape` — `Epic`, which is precisely what the operator claimed, so
# nothing was flagged and no queue entry was ever written. Nine box-1 cards are that shape.
#
# A number a confident model got wrong lands on a REAL row for another card, which is the
# failure no confidence threshold fires on and the one D23 was written for. The name is the
# only other thing read off that photograph, so it is the only thing that can contradict it.
NAME_DISPUTED = "name_disputed"

# `docs/specs/identity-follows-sku.md` §7.3, lane 2: the migration's own review reason, for
# a HELD card (`identity_source = read`, a SKU the read disputes on name or on number, §3.1)
# that is IDENTIFIED rather than sold. `./banchi cards identity --write` opens the entry
# directly, through `store/queues.py:Queue.upsert` — never through `route()` above, which is
# the join's own reasoning and has nothing to say about a card the migration is looking at
# long after the join ran. Label on screen, `app/src/ReviewQueue.tsx`'s own `QUESTIONS` map
# (§7.3's exact words): "Is the listing the right card?"
#
# IN `ROUTING_REASONS` BELOW, EVEN THOUGH `route()` NEVER EMITS IT. That tuple is read two
# ways by `make docs-audit` (`reason codes`, `reason emissions`) as "every reason routing
# can put on a card", not "every reason `route()` itself computes" — `NO_MARKET_DATA` right
# above already sits in the tuple as a destination rather than a `route()` output, and this
# is the same shape: a reason this MODULE owns, opened by a caller other than `route()`.
# Its producer, for `reason emissions`' own AST walk, is `pipeline/
# identity_binding.py:held_review_entry`, which loads this name to build the entry.
LISTING_DISPUTED = "listing_disputed"

# `./banchi match audit --write` opens it directly (`cli/cmd_match.py:audit`), never `route()`,
# for an in-stock card whose confident free pick disagrees with the card it is filed as. Same
# shape as `LISTING_DISPUTED`: in `ROUTING_REASONS` as a destination this module owns.
FREE_READER_DISAGREES = "free_reader_disagrees"

# A card the free reader refused (it still named a top pick) and the paid second look was held
# for review (`pipeline/join.py:default_router`, the engine-pick spec). Two reasons, never
# `LOW_CONFIDENCE` over a high read: the readers named different printings, or the paid read
# was below high.
READERS_DISAGREE = "readers_disagree"
SECOND_LOOK_UNSURE = "second_look_unsure"

# The set and number printed on the card, read on this Mac (`identify/printread.py`), name another
# card than the one about to be stored (`pipeline/join.py` `join_batch`). The printed card is offered
# first.
PRINT_DISAGREES = "print_disagrees"

# A card whose human-cleared cache answer the card's own parser cannot read. `./banchi identify`
# opens it directly (`cli/cmd_identify.py`), never `route()`: the card is not paid for and the
# cleared answer is not used, so a person looks at the photograph. Same shape as
# `FREE_READER_DISAGREES`: in `ROUTING_REASONS` as a destination this module owns.
CLEARED_ANSWER_UNREADABLE = "cleared_answer_unreadable"

# A claim or game correction that disagrees with the listing a join bound takes the listing off
# (`server/capture_server.py` `_unbind_join_match`), which opens this so the card stands on a list.
# A join or a send that finds a listing the new claim agrees with closes it, and so does a person's
# answer. A listing the claim disagrees with keeps the card here (`pipeline/join.py` `join_batch`).
CLAIM_CHANGED = "claim_changed"

# A card whose game was changed after it was read, so that answer is not used
# (`cli/resolve.py` `current_claims`). It is also the status of that record. Same shape as
# `FREE_READER_DISAGREES`: in `ROUTING_REASONS` as a destination this module owns.
GAME_CHANGED = "game_changed"

# ROUTING'S OWN REVIEW REASONS, PUBLISHED AS A SET. The ladder's six live in
# `pipeline/variant.py:LADDER_REASONS`; together the two tuples are the whole vocabulary, and
# the split is the same one docs/DESIGN.md credits each reason by.
#
# `NO_MARKET_DATA` is in here and is ALSO a destination, which is why no rule over this file's
# layout could have derived this list: it is declared under the `# Destinations.` heading at
# the top, four lines above constants that are destinations and nothing else. A reader keying
# off the comment blocks gets it wrong; so does one keying off the name, the case, or the
# value's shape. See `variant.LADDER_REASONS` for the argument in full.
ROUTING_REASONS = (
    LOW_CONFIDENCE,
    NO_POSITION,
    IDENTIFICATION_FAILED,
    SET_AMBIGUOUS,
    CARD_NOT_DETECTED,
    NUMBER_UNREAD_NAME_MATCHED,
    NAME_DISPUTED,
    NO_MARKET_DATA,
    LISTING_DISPUTED,
    FREE_READER_DISAGREES,
    READERS_DISAGREE,
    SECOND_LOOK_UNSURE,
    PRINT_DISAGREES,
    CLEARED_ANSWER_UNREADABLE,
    CLAIM_CHANGED,
    GAME_CHANGED,
)

# The reasons no join asks: a check of the listing against the photograph opens each, and only a person
# answers it. A claim correction keeps such a question and puts its mark on it (`store/queues.py` `claim_off`).
NO_JOIN_ASKS = (LISTING_DISPUTED, FREE_READER_DISAGREES)

# Hard failures: no usable answer at all, so no price can be reasoned about. Always main,
# always sorted last.
UNPRICEABLE_REASONS = (NO_POSITION, IDENTIFICATION_FAILED)

# The one runtime assertion worth writing here, and it is about the SUBSET rather than the
# roster: a tuple built from the constants beside it cannot disagree with them, but a later
# edit adding something to `UNPRICEABLE_REASONS` that is not a reason at all would be a real
# error and a silent one — `route()` tests membership of it per card.
assert set(UNPRICEABLE_REASONS) <= set(ROUTING_REASONS), (
    "UNPRICEABLE_REASONS must be a subset of ROUTING_REASONS"
)

# `--review-below-confidence`. `none` restores "confidence never routes on its own".
CONFIDENCE_NONE = "none"
CONFIDENCE_LOW = "low"
CONFIDENCE_MEDIUM = "medium"
CONFIDENCE_HIGH = "high"
REVIEW_BELOW_CHOICES = (CONFIDENCE_NONE, CONFIDENCE_LOW, CONFIDENCE_MEDIUM)

# Weakest first. A card routes when its confidence is at or below the configured level.
_CONFIDENCE_RANK = {"low": 0, "medium": 1, "high": 2}


class UnknownConfidenceGate(ValueError):
    """`--review-below-confidence` outside none | low | medium."""


def check_review_below(level: str) -> str:
    if level not in REVIEW_BELOW_CHOICES:
        raise UnknownConfidenceGate(
            "{0!r} not in {1}".format(level, REVIEW_BELOW_CHOICES)
        )
    return level


def confidence_routes(confidence: Optional[str], review_below: str = CONFIDENCE_LOW) -> bool:
    """Does this confidence level, on its own, send a resolved card to a queue?"""
    check_review_below(review_below)
    if review_below == CONFIDENCE_NONE or confidence is None:
        return False
    rank = _CONFIDENCE_RANK.get(confidence)
    if rank is None:
        return False
    return rank <= _CONFIDENCE_RANK[review_below]


@dataclass(frozen=True)
class Destination:
    """Where one card goes, and the price that decided it."""

    queue: str
    reason: str
    price: Optional[Decimal] = None

    @property
    def listed(self) -> bool:
        return self.queue == LISTED

    @property
    def unpriced(self) -> bool:
        return self.price is None

    @property
    def sort_key(self):
        """Main-queue order: priced first, descending by price; unpriced last.

        Tuple ordering does the work — `(0, -price)` sorts every priced card ahead of every
        `(1, 0)` unpriced one, and the negation puts the expensive end first. You work the
        known-valuable cards first, and nothing is hidden behind them.
        """
        if self.price is None:
            return (1, Decimal("0"))
        return (0, -self.price)

    @property
    def describe(self) -> str:
        money = "unpriced" if self.price is None else "${0}".format(self.price)
        return "{0} ({1}, {2})".format(self.queue, self.reason, money)


def cheapest(prices: Sequence[Optional[Decimal]]) -> Optional[Decimal]:
    """Lowest real market price among candidate rows, or None if none carries one."""
    real = [p for p in prices if pricing.has_market_data(p)]
    return min(real) if real else None


def _by_price(
    price: Optional[Decimal], reason: str, threshold: Decimal
) -> Destination:
    """The main/parked cut. No price means main, sorted last — never parked."""
    if price is None:
        return Destination(queue=MAIN, reason=reason, price=None)
    if price >= threshold:
        return Destination(queue=MAIN, reason=reason, price=price)
    return Destination(queue=PARKED, reason=reason, price=price)


def route(
    *,
    resolved: bool,
    reason: str,
    confidence: Optional[str] = None,
    price: Optional[Decimal] = None,
    candidate_prices: Sequence[Optional[Decimal]] = (),
    threshold: Decimal = pricing.THRESHOLD,
    review_below: str = CONFIDENCE_LOW,
) -> Destination:
    """Route one card.

    `price` is the resolved row's market price (None when nothing resolved, or when the
    cell is blank). `candidate_prices` are the market prices of the rows the card *could*
    have been, consulted only when nothing resolved.
    """
    check_review_below(review_below)

    # 1. No usable answer at all. There is nothing to price and nothing to compare.
    if reason in UNPRICEABLE_REASONS:
        return Destination(queue=MAIN, reason=reason, price=None)

    # 2. The ladder or the catalog sent it to review. Cut on the cheapest thing it could be.
    if not resolved:
        return _by_price(cheapest(candidate_prices), reason, threshold)

    # 3. Resolved, but the read itself is suspect. Checked BEFORE no-market-data: a
    #    low-confidence read of a row with no price is the misread-secret-rare case, and
    #    that belongs in front of a human, not in a file waiting for a hand-typed price.
    if confidence_routes(confidence, review_below):
        return _by_price(
            price if pricing.has_market_data(price) else None, LOW_CONFIDENCE, threshold
        )

    # 4. Resolved and trusted, but the catalog has no price for it.
    if not pricing.has_market_data(price):
        return Destination(queue=NO_MARKET_DATA, reason=NO_MARKET_DATA, price=None)

    # 5. Listed.
    return Destination(queue=LISTED, reason=LISTED, price=price)
