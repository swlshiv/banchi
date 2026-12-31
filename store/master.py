"""The inventory — cards, positions, SKUs, listing states. The `cards`, `boxes` and
`listings` tables of `inventory/store.sqlite` since D88; `inventory.json` before it.

One record per PHYSICAL CARD, keyed by position, never per SKU. D7 collapses copies to one
import row but keeps every copy as its own position with its own photo, because that is what
makes an order pull addressable: the app maps SKU -> all positions holding it, and the pull
marks one of them sold. Aggregation is a property of the import file, not of the inventory.

TWO KINDS OF STATE, WITH TWO DIFFERENT SUBJECTS. This header used to describe one, and the
distinction D7's amendment drew is the whole of what changed.

A CARD'S STATE describes one piece of cardboard:

    captured    a photo and a position exist
    identified  the model answered for it
    sold        this specific copy left inventory through a sale
    retired     it left without one — pulled, damaged, lost or given away (D26)

A SKU'S LISTING holds quantities, on `Listing`, and names no position at all:

    pushed      `emit` wrote that many rows into an import file
    staged      an Export From Staged download confirmed TCGplayer has them
    live        a later Filtered Export shows that quantity against the SKU

`pushed`, `staged` and `live` were card states until 2026-08-23, and moving them was the
owner's ruling that copies are FUNGIBLE: "if i have 15 of one copy and mark 3 as live, it's
any 3 are live, not 3 specific locations are live". As card states they made listing
progress an ADDRESS — `cli/cmd_join.py` picked which four of seven identical copies were
sellable, for no physical reason. `check_state` now refuses all three, which is the guard
that stops a caller reaching for the old per-position flag and getting silence back.

Writing a CSV proves only that a CSV was written, so each stage past `pushed` is still
confirmed by something outside this pipeline, and the three stay separate for the reason
they always did: `Add to Quantity = min(cap - live, backstock)` reads the LIVE number, and
an import that was staged and never moved live has no live quantity at all — so collapsing
them would refill against inventory that is not for sale.

POSITIONS ARE ASSIGNED HERE, by `allocate_capture` and nowhere else. It takes a box and no
index, so there is no parameter through which a caller's stale read can enter a write.
`record_capture` still accepts an explicit position, because `identify` re-records
cards it did not allocate — that is a seam to watch rather than a guarantee, and the
safety is that the capture server never calls it.

Positions are never renumbered and sold cards leave permanent gaps IN THE INDEX (D10).
That is a rule about this module's allocator and not about what a screen draws: since D58 a
card's NUMBER counts the cards in the box, so a departure closes up behind it everywhere it
is rendered while every index here stays exactly where it was assigned. Nothing in this
module deletes a card record; `sold` is a state, not a removal.

T7 REACHES THIS FILE, as of 2026-08-13. `harness/tests/t7_store_and_seams.py` imports this
module and drives the allocator directly: sequential positions that never collide, the
newest-record deletion undo inherits (D10), a replayed `capture_id` that burns no second
index, the string-typed record that once slipped past the box filter and handed back a
colliding index, and `BadPosition`, `DuplicateCaptureId` and `UnknownState` each refusing in
their own code.

The paragraph here said the opposite, and it outlived the gap it described — true from step 5
on 2026-08-11 until T7 landed two days later, wrong for the nine days after that. Corrected in
place rather than swapped quietly, because nothing mechanical checks a claim of this kind: the
audit resolves paths and thresholds, and a docstring asserting its own coverage is exactly the
sentence it cannot read.

WHAT T7 STILL DOES NOT ASSERT is in `docs/debts/`, so a green harness is read for what it
is rather than as coverage of everything below.
"""

from __future__ import annotations

import bisect
import hashlib

from dataclasses import asdict, dataclass, field, replace
from datetime import datetime, timezone
from typing import (
    TYPE_CHECKING, Any, Callable, Dict, Iterable, Iterator, List, Mapping, Optional, Sequence, Set, Tuple, Union,
)

# `Skus` (`store/skus.py`) IS A TYPE-CHECKING-ONLY IMPORT, NEVER A RUNTIME ONE.
# `Inventory.bind_sku`/`unbind_sku` (docs/specs/identity-follows-sku.md §4.1) take the
# caller's own `snapshot.skus` and call nothing on it but `.entries.get(sku)` — the same
# duck-typed shape `Rows` already gives every caller — so a real import would buy this
# module a fourth dependency to type-check a parameter it only ever reads through. Guarded
# so `store/skus.py` (which imports `store/rows.py`, exactly as this module does) never
# becomes a second intra-package import at import time.
if TYPE_CHECKING:
    from store.skus import Skus

# THE ONE INTRA-PACKAGE IMPORT THIS MODULE MAKES, and it is a container rather than a disk.
# The comment beside `BadPosition` below explains why nothing here reaches `store/files.py`;
# `store/rows.py` imports nothing and touches nothing, and it is what lets `Inventory.cards`
# stay a dict to every caller while a session bound to the database loads one box at a time
# (D88). The table specs at the bottom of `Inventory` are the other half of that contract.
from store.rows import Rows, TableSpec, int_or_none

# `store/numbers.py`, NOT `pipeline/join.py` — CORRECTED: `store/` MAY NOT IMPORT
# `pipeline/` (D63: "store/ imports nothing from pipeline/, so there is no cycle"; the
# arrow runs the other way — `pipeline/orders.py`, `readings.py` and `selection.py` all
# import `store`). A module-level `from pipeline import join` here would be exactly the
# cycle that rule forbids. `store/numbers.py` is the leaf `join_key`/`display_number` moved
# to, with no imports beyond the stdlib, and `pipeline/join.py` imports them back and
# re-exports under the same names — so `_card_columns` reuses one fold (D55/D67) the same
# as every other reader, without `store/` crossing the one edge it may not cross.
from store.numbers import (
    box_title, catalog_number_fields, display_number, join_key, strip_name_suffix,
)

# `store/clock.py` imports only the stdlib.
from store import clock

VERSION = 2

CAPTURED = "captured"
IDENTIFIED = "identified"
SOLD = "sold"

# `sold`'s sibling (D26): this copy left inventory WITHOUT a sale — pulled out, damaged,
# lost, given away or pulled into the master set. Terminal like `sold`: the record stays, the position stays, and the
# gap it leaves is permanent (D10). Before it existed the only ways to record such a card
# were a sale record that lies or the mid-box delete D10 forbids.
#
# THE NAME IS `retired` AND DELIBERATELY NOT `removed`. `removed` was the drafted name and
# the owner renamed it on 2026-08-23, because it is already taken: the capture server
# appends a `removed` HISTORY EVENT when undo hard-deletes a record, T7 asserts that no
# event name is a member of this module's `STATES`, and `_state_before_sale` scans history
# filtering against this tuple — a state called `removed` would make months-old undo events
# parse as states, and a reversed sale restorable to one. The event keeps its on-disk name;
# the state gets its own word.
RETIRED = "retired"

# A card's third door out of a box (D83): it did not sell and it did not leave inventory —
# it is still on hand, just at a different address. `retired` was built for a departure and
# every reader of `TERMINAL_STATES` treats that tuple as "gone from this box, permanently, for
# a reason worth recording" — which is exactly what a move is, and exactly why it is not
# spelled as a fifth `RETIRE_REASONS` member. A reason there says the card left INVENTORY;
# `MOVED` says the opposite; overloading the vocabulary would make every `copies_on_hand`/
# `copies_not_sold` caller reason about a "retirement" that leaves the card fully sellable at
# a new key.
#
# Named `moved` and not `relocated` for the same reason `retired` is not `removed` (see the
# comment on that name above): T7 asserts no event name collides with a state name, and this
# module's own `_log` writes the state name as the event name at every other transition —
# reusing that convention here rather than minting a second word for one fact.
MOVED = "moved"
# The event a whole box leaving the store writes. One home: `server/capture_server.py`,
# `cli/resolve.py`, `cli/cmd_rescue.py` and `server/pipeline_routes.py` all read it.
BOX_DELETED = "box_deleted"
# The history line that keeps a departed card's record whole when its box is deleted (D134).
# `Inventory.buried_sales` counts the sales on these lines.
BURIED = "buried"

# THE HISTORY EVENT A RECLAIMED PHOTOGRAPH WRITES (D89). An event and not a state: the card
# stays `sold`, and what changed is that the bytes behind `photo` are gone. Not a member of
# `STATES` for D26's reason — `_state_before_sale` filters history against that tuple, and
# an event sharing a state's word would make a reversal restorable to it.
PHOTO_RECLAIMED = "photo_reclaimed"

# THE HISTORY EVENT A MOVE'S UNDO WRITES ON THE TRANSPLANT'S KEY (UN-14). An event and not a
# state, for `PHOTO_RECLAIMED`'s reason. The card's own key logs its restored state instead.
MOVE_UNDONE = "move_undone"

# A POSITION'S STATE DESCRIBES ONE PHYSICAL CARD AND NOTHING ELSE (D7, amended).
#
# `pushed`, `staged` and `live` used to live in this tuple, and a card wore one of them the
# way it wore `captured`. That made listing progress an address: `cli/cmd_join.py` picked
# WHICH positions became live, so four of seven copies were sellable and three were not, for
# no physical reason at all. The owner's ruling is that copies of one SKU are fungible — "if
# i have 15 of one copy and mark 3 as live, it's any 3 are live, not 3 specific locations are
# live". So the three moved off the card and onto the SKU, below, as counts.
STATES = (CAPTURED, IDENTIFIED, SOLD, RETIRED, MOVED)

# The three ways a POSITION becomes permanently vacant: a sale, D26's retirement, or D83's
# move to another box. All three keep the record and leave a permanent gap at this key;
# `copies_on_hand` filters on this tuple rather than on `SOLD` alone, which is what keeps a
# retired OR moved copy out of D7's refill arithmetic here — an emit that still counted a
# tombstone would double-list a card that is now sellable under a different key.
#
# `MOVED` belongs here even though the card itself has NOT left inventory, unlike its two
# siblings — this tuple is about the POSITION, not the card. D83's move primitive clears
# `sku`/`condition` off the tombstone specifically so `copies_not_sold`/`positions_for_sku`
# (which filter on `sku`, not on this tuple) never see the tombstone at all; membership here
# is what lets D58's occupancy rendering (`pipeline/join.py:Position`/`BoxView`) close the
# gap over a moved card for free, the same way it already closes over a sold or retired one.
TERMINAL_STATES = (SOLD, RETIRED, MOVED)


def state_is_on_hand(state) -> bool:
    """True when a record in this state is still physically here: it has left by no door."""
    return state not in TERMINAL_STATES


def is_on_hand(card) -> bool:
    """True when `card` is still physically here. The one home of the on-hand test. A missing
    card or a card with no state reads as on hand, as the open-queue walk always has."""
    return state_is_on_hand(getattr(card, "state", None))


def departed_among(cards, positions) -> set:
    """Which of `positions` hold a card that has left its box. `cards` is `Inventory.cards`.

    The set form of `is_on_hand`: it reads only the state of the named rows, in one indexed
    query, so a caller that owes an answer per queue entry pays for the queue and not the store.
    A position with no card is not departed."""
    return {
        key for key, state in cards.pluck("state", positions).items()
        if not state_is_on_hand(state)
    }

# Why a retired card left (D26). Required of every retirement and never inferred: it is the
# one fact about the departure the record cannot re-derive later, and the five are a closed
# vocabulary so the history stays greppable — free text would be a second `note`.
# `master_set` marks a card pulled into the owner's master set (the master-set spec, section 2).
MASTER_SET = "master_set"
RETIRE_REASONS = ("pulled", "damaged", "lost", "given_away", MASTER_SET)
# The reason of a retirement no person chose: `cli/cmd_identify.py` retires a captured card whose photograph
# shows an empty slot, through `Inventory.retire_empty_slot` alone. Not a `RETIRE_REASONS` member, because
# that tuple is what a person may pick, what the retire route accepts and what `Inventory.retire` takes.
EMPTY_SLOT = "empty_slot"
# The history line of a photograph replaced in place (`server/capture_server.py` `do_reshoot` writes it).
RESHOT = "reshot"

PUSHED = "pushed"
STAGED = "staged"
LIVE = "live"

# The three stages of one SKU's journey through TCGplayer, held as quantities on `Listing`.
# Deliberately NOT members of `STATES`: `check_state` refuses them, which is what stops a
# caller reaching for the old `set_state(key, LIVE)` and getting a silent per-position flag
# back. Same guard the server's SERVER_EVENTS rely on.
LISTING_STAGES = (PUSHED, STAGED, LIVE)

# What `Listing.observe_live` says it did with a reading of `live`. `UNCHANGED` is a reading
# equal to the stored one, whatever its age — nothing to arbitrate and nothing touched, which
# is what keeps `reconcile --live` idempotent. `KEPT` is a reading OLDER than the store's own
# observation, refused; `ADOPTED` is a newer one, written with the time it was taken.
ADOPTED = "adopted"
KEPT = "kept"
UNCHANGED = "unchanged"
# A READING THAT MOVED NO COPIES AND STILL WROTE (D115). The figure agreed, but the file was
# taken after sales this store had counted against the older reading — so the counter is
# emptied and `live_as_of` advances. DISTINCT FROM `ADOPTED` because three callers read these
# words and every one would say something false with it: `cli/cmd_reconcile.py` would report
# "settled N listing(s)" beside "0 copies corrected", `cli/cmd_join.py` would run a staged
# drawdown of `quantity - before == 0`, and `_settlement`'s preview has no word for a write it
# must promise.
CLEARED = "cleared"

# What a v1 file could carry on a card. Read by `Inventory.parse`'s migration and by nothing
# else — never widen `check_state` with these.
LEGACY_STATES = (PUSHED, STAGED, LIVE)

# Copies sitting staged this long and still not live are named in the run report — an import
# that was staged and then never moved live is invisible otherwise, and it is a whole box not
# earning. Now a property of a SKU's listing rather than of a position.
STAGED_STALE_DAYS = 14

# `Card.identity_source` (docs/specs/identity-follows-sku.md §3.1, lane 1). `sku`: the
# identity fields (`name`, `number`, `printed_total`, `rarity`, `set_name`, `condition`)
# equal the `skus` table's row for `Card.sku`, written by `Inventory.bind_sku`/`unbind_sku`
# and by NOTHING ELSE. `read`: no active binding — the card has never been bound, its SKU is
# absent from the table, or it is a held migration card (§7.3) — and the identity fields
# equal the evidence fields instead. THERE IS NO THIRD VALUE, and `None` (every card written
# before this column existed) reads as `read` at every point that matters, the same
# read-side default `pipeline/games.DEFAULT_GAME` sets for `Card.game`.
IDENTITY_SKU = "sku"
IDENTITY_READ = "read"

# `Card.bound_by` (§4.1): "the act", a closed vocabulary for the same reason
# `RETIRE_REASONS` is one — a typo here would silently misname who bound a card, and
# `check_bound_by` below refuses one the way `check_retire_reason` already refuses a bad
# `retire_reason`.
PRINT_BOUND = "print"
BOUND_BY_ACTS = ("join", PRINT_BOUND, "answer", "group_answer", "correction", "confirm", "migration")
# The acts of a join or a send, with no person. `print` is a join that the card's printed set and
# number decided, with a name that agrees (D2), so the paid read's name no longer disputes the row.
JOIN_BOUND_BY = ("join", PRINT_BOUND)
# The acts where a person chose the card's row.
PERSON_BOUND_BY = ("answer", "group_answer", "correction", "confirm")

# The history event of a corrected capture claim. The claim routes write it, and `cli/resolve.py`
# reads it to tell a claim a person emptied from one the card never held.
CORRECTED = "corrected"

# docs/specs/identity-follows-sku.md §4.3 (lane 7): THE ALLOW LIST `make docs-audit`'s
# `identity writers` row reads — a CONSTANT THIS MODULE EXPORTS, never a copy of it typed
# into the checker (CLAUDE.md, "a gate's allow list must point at the constant the code
# emits"). Every field an identification, a review answer, a correction, a confirm or the
# migration can put on a card: the binding group (`sku`, `bound_by`, `bound_at`,
# `identity_source`, `read_disputes`) plus the identity group (`name`, `number`,
# `printed_total`, `rarity`, `set_name`, `condition`) — `Inventory.IDENTITY_SNAPSHOT_FIELDS`'s
# own eleven, aliased here rather than restated so the two can never drift apart; the class
# attribute is defined below as `IDENTITY_FIELDS` itself, for the same reason.
IDENTITY_FIELDS = (
    "sku", "condition", "name", "number", "printed_total", "set_name", "rarity",
    "identity_source", "bound_by", "bound_at", "read_disputes",
)

# The methods `make docs-audit`'s `identity writers` row allows to assign `card.<field>` for
# a name in `IDENTITY_FIELDS` — the ONLY code paths CLAUDE.md's D173 recognises for doing so.
# Every other `card.<field> = ...` assignment anywhere under `server/`, `store/`, `pipeline/`,
# `cli/`, `codes/` or `scripts/` is the row's own defect to report.
#
# FOUR CHOOSE OR RESTORE AN IDENTITY, lane 7's own subject (identity-follows-sku.md §4.1,
# §4.3): `bind_sku`/`unbind_sku` choose one; `restore_identity` puts one back exactly (D28);
# `hold_sku` is this lane's own addition — the sanctioned "the SKU is known, the read
# disputes it" writer `scripts/demo-seed.py`'s fixture card and `cli/cmd_cards.py`'s
# migration HELD class both route through now, replacing the `card.sku = ...` /
# `card.identity_source = ...` lines each wrote directly before this lane.
#
# TWO MORE ARE PRE-EXISTING, ALREADY-ARGUED HOLDOVERS FROM EARLIER LANES, NOT THIS ONE'S
# OWN INVENTION — this row is the first thing to read them together, and each one's own
# docstring already carries the argument this comment only points at:
#   `record_identification`  writes the identity fields (never the binding ones) exactly
#                            while `identity_source != IDENTITY_SKU` — its own docstring:
#                            "not a second writer of the identity — it is the same writer
#                            bind_sku becomes the moment a binding exists, continuous rather
#                            than switched" (§4.2).
#   `move_card`              clears `sku`/`condition` on the tombstone it leaves behind
#                            (D83) — spec §4.2: "clears sku and condition on the tombstone;
#                            the transplant keeps both | unchanged".
#
# `set_state` WAS A THIRD HOLDOVER, THROUGH D258, AND IS NOT ANY MORE. Its own docstring
# once flagged "A DEVIATION FROM §11's OWN 'done when' LINE" — it took `sku`, `condition`,
# `set_name`, `rarity` and `name` as of lane 1, because `cli/cmd_emit.py` (lane 3b) still
# called it that way. `cli/cmd_emit.py` moved off before this entry landed (both of its own
# calls pass only `run=`); the five parameters and this row's own membership were removed
# together, D258.
IDENTITY_WRITERS = (
    "bind_sku", "unbind_sku", "restore_identity", "hold_sku",
    "record_identification", "move_card",
)


class UnknownState(ValueError):
    """A listing state outside the enum. Never coerced."""


# These subclass `ValueError` like `UnknownState` above, and NOT `store.files.StoreError`,
# which is the obvious-looking alternative. The reason is structural rather than stylistic:
# this module imports nothing from the rest of the package, and `StoreError` lives in
# `store/files.py`, so inheriting from it would give `master.py` its first intra-package
# import to buy nothing. Do not "fix" the inconsistency — it is the isolation.


class BadPosition(ValueError):
    """A stored box or index that will not parse as an integer. Never coerced past."""


class PositionOccupied(ValueError):
    """`allocate_capture` computed an index that already holds a card. Never upserted."""


class DuplicateCaptureId(ValueError):
    """Two cards carry one `capture_id`. The replay lookup refuses rather than guessing."""


class UnknownRetireReason(ValueError):
    """A retire reason outside `RETIRE_REASONS`. Never coerced, never defaulted."""


def parse_stamp(stamp) -> Optional[datetime]:
    """An ISO stamp as an aware datetime, or None. A stamp with no zone is read as UTC,
    which is what every writer in this store stamps, so a naive one never raises when it is
    compared with an aware one."""
    try:
        at = datetime.fromisoformat(str(stamp))
    except (TypeError, ValueError):
        return None
    return at if at.tzinfo is not None else at.replace(tzinfo=timezone.utc)


class CardNotFound(ValueError):
    """`move_card` was asked to move a position holding no record."""


class AimRefused(ValueError):
    """A write that names a card by its position did not name the card that is there.

    Carries the position, never words: the server's `_dispatch` says the place (D259).
    `Inventory.aimed_card` is the one check that raises these.
    """

    def __init__(self, box, index=None) -> None:
        super().__init__(f"the write did not name the card at {box}/{index}")
        self.box = box
        self.index = index


class CidRequired(AimRefused):
    """The write carried no `cid`."""


class NoCardThere(AimRefused, CardNotFound):
    """No card sits at the position the write names."""


class CardUnnamed(AimRefused):
    """The stored card holds no `cid`, so nothing can be matched against it (D172)."""


class CardChanged(AimRefused):
    """The position holds a different card from the one the write names."""


class CardNotSold(ValueError):
    """`record_photo_reclaimed` was asked about a card that has not sold (D89)."""


class CardDeparted(ValueError):
    """`move_card` was asked to move a card already sold, retired, or moved.

    A card that left through one door cannot leave again through another — the same
    argument `do_remove_card`'s target-state refusal already makes for delete, applied to
    the third door (D83). A card already `MOVED` names where it went, so this refusal is
    not a dead end: the operator moves the TRANSPLANT at that key instead.
    """


class UnknownBoundBy(ValueError):
    """`bind_sku`/`unbind_sku` was asked to record an act outside `BOUND_BY_ACTS`.

    `check_retire_reason`'s own shape, applied to the other closed vocabulary
    `docs/specs/identity-follows-sku.md` §4.1 names.
    """


class SkuUnknown(ValueError):
    """`bind_sku`/`unbind_sku` was asked for a SKU the `skus` table (§3.2) does not hold.

    Refuses and writes nothing (§3.2: "A SKU the table lacks... `bind_sku` refuses
    `sku_unknown` and changes nothing"). Every writer the spec's own table (§3.2, §4.2)
    names already upserts the row it is about to bind, in the same transaction, before
    calling — the confirm press binds a SKU the table already holds by construction — so
    this should fire only on the migration's own residue (§7.3) or a caller that skipped
    the upsert.
    """


class GameMismatch(ValueError):
    """`bind_sku`/`unbind_sku` was asked to bind a SKU whose `skus` row disagrees with the
    card's own game on `product_line` (§3.2: "the writer compares the card's game entry's
    product_line with the row's product_line. A difference is the refusal game_mismatch").

    `store/` CANNOT RESOLVE A GAME TO ITS `product_line` ITSELF — `pipeline/games.py` owns
    that registry, and `store/` imports nothing from `pipeline/` (D63), the exact reason
    `store/numbers.py` is a leaf module. So the CALLER resolves `games.get(card.game)
    ["product_line"]` and passes it as `expected_product_line`; a caller that passes a
    falsy value (`None`, the `misc` game's own `product_line` — §2: "There is no single
    cell... inventing a string would be exactly the guess D22 refuses") makes no claim,
    and this can never fire for it.
    """


def check_state(state: str) -> str:
    if state not in STATES:
        raise UnknownState(f"{state!r} not in {STATES}")
    return state


def check_retire_reason(reason: str) -> str:
    if reason not in RETIRE_REASONS:
        raise UnknownRetireReason(f"{reason!r} not in {RETIRE_REASONS}")
    return reason


def check_bound_by(act: str) -> str:
    if act not in BOUND_BY_ACTS:
        raise UnknownBoundBy(f"{act!r} not in {BOUND_BY_ACTS}")
    return act


def position_key(box: int, index: int) -> str:
    return f"{int(box)}/{int(index)}"


def _as_position_int(value, where: str) -> int:
    """Coerce a stored box or index, or refuse naming the record it came from.

    This helper exists instead of a bare comparison because of a combination that hides
    itself: `Inventory.parse` reconstructs cards straight from JSON and coerces nothing,
    while `position_key` coerces with `int()`. A record written with a string box therefore
    keeps a perfectly ordinary-looking key and a mistyped field, and the two ways of
    getting it wrong fail differently — `c.box == box` drops the record silently and hands
    out an index that collides later, while coercing only the box feeds a string into
    `max()` and raises inside the lock. Measured, both of them, before this was written.

    Reachable from the capture server, which takes `box` out of a JSON request body: a
    client sending a string writes a string, and `asdict` round-trips it to disk.
    """
    try:
        return int(value)
    except (TypeError, ValueError):
        raise BadPosition(f"{where} is {value!r}, which is not an integer") from None


def now() -> str:
    """UTC, to the MILLISECOND — and the third decimal place is the whole point.

    This was `timespec="seconds"` until 2026-08-22, when Gate B showed what that costs. The
    feeder delivers a card roughly every 660ms, so whole-second stamps are coarser than the
    thing they are timing: the run's 53 captures collapsed to a gap sequence of 0s and 1s
    with a median absolute deviation of exactly 0.0, which reads as a perfectly regular
    machine and is an artifact of the truncation. The real jitter — 34ms — was recoverable
    only because APFS happened to preserve `st_birthtime` on the photographs through an
    unrelated rewrite, and that is filesystem metadata: it does not survive a clone, a copy,
    or an iCloud eviction, which is what this repo was exposed to until it left iCloud
    Drive on 2026-08-29. A clone and a copy still lose it, so the reasoning is unchanged.

    Gate C tunes an auto-capture trigger against that cadence. It should not have to hope
    for a second accident, so the measurement is a property of the store now.

    `datetime.fromisoformat` parses both forms, so every stamp already on disk still reads.
    """
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _parse_stamp(stamp: Optional[str]) -> Optional[datetime]:
    """An ISO stamp as an aware datetime; naive is read as UTC. None on empty or garbage."""
    if not stamp:
        return None
    try:
        when = datetime.fromisoformat(stamp)
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return when


def _days_since(stamp: Optional[str]) -> Optional[int]:
    when = _parse_stamp(stamp)
    if when is None:
        return None
    return (datetime.now(timezone.utc) - when).days


def newer_stamp(a: Optional[str], b: Optional[str]) -> Optional[bool]:
    """True iff stamp `a` is strictly later than stamp `b`; None if either will not parse.

    PARSED, NOT COMPARED AS STRINGS. `now()` writes milliseconds and `cli/runs.py:
    describe_source` writes seconds, so `...:24+00:00` and `...:24.500+00:00` differ in a
    character class before the offset and string order is only accidentally time order —
    the caveat `server/pipeline_routes.py:_box_name_for` carries for the same comparison.
    Naive stamps are read as UTC, which is what every writer in this store means.

    Three answers rather than a bool, because "cannot tell" is a real outcome a caller has
    to decide on: `Listing.live_reading` treats it as the stampless case, where the export
    keeps the authority it has always had.
    """
    left, right = _parse_stamp(a), _parse_stamp(b)
    if left is None or right is None:
        return None
    return left > right


def reading_holds(as_of: Optional[str], sold_at: Optional[str]) -> bool:
    """Does a reading taken at `as_of` already hold the sale made at `sold_at`? Only one that
    can be shown to be later. A sale with a date and no time may have followed any reading of
    that day (`clock.latest_moment`), so only a later day's reading holds it."""
    read, sold = _parse_stamp(as_of), clock.latest_moment(sold_at)
    return read is not None and sold is not None and read > sold


def box_disowns_run(
    created_at: Optional[str],
    runs_present: Iterable[str],
    run: str,
    ran_at: Optional[str],
) -> bool:
    """True iff the box under this number is a different drawer from the one `run` was over.

    THE RULE `server/pipeline_routes.py:_box_name_for` HAS HELD SINCE D56, LIFTED HERE BECAUSE
    A SECOND CALLER REFUSES ON IT. `next_box_number` allocates the lowest FREE integer (D20
    amended), so a box that is deleted and a box that arrives later share a number, and a run
    over the first keeps describing it: `2026-08-22-box1-03` is over 53 Pokemon cards that
    `do_delete_box` removed on 2026-08-25, and box 1 has held 133 Riftbound cards since
    2026-08-29. The route withholds the newcomer's name from that run; `cli/resolve.py:
    refuse_reallocated` refuses to join it at all (D36 amended). Both decide by this function,
    so the screen and the command cannot disagree about which drawer a run was over.

    TWO CONDITIONS, BOTH REQUIRED, AND EACH RULES OUT THE OTHER'S FALSE POSITIVE:

      the registry entry was made AFTER the run started
      and the box's cards DISOWN the run — it holds some, and none of them is this run's

    The stamp alone would refuse a box named after its run, which is ordinary. The card set
    alone would refuse a fresh run over a box already holding another run's cards, since
    `run` is written onto a card by `identify` and a live run owns none until then. An empty
    box disowns nobody. Either stamp absent or unparseable is "cannot tell", and this
    abstains towards the box being the run's own — the claim it can least afford to make
    about runs it knows nothing about.
    """
    present = set(runs_present)
    if not present or run in present:
        return False
    return newer_stamp(created_at, ran_at) is True


def drawer_deletion(box: int, bid: Optional[int], ran_at: Optional[str], deleted: Iterable[dict]) -> Optional[dict]:
    """The `box_deleted` event of the drawer a run over `box` was made on, or None. `deleted` is those
    events, newest first. Where the run and the event both hold the drawer's `bid`, the ids decide. Else it
    is the first deletion of that number after the run started."""
    for event in reversed(list(deleted)):
        if event.get("box") != box:
            continue
        if bid is not None and event.get("bid") is not None:
            if int(bid) == int(event["bid"]):
                return event
        elif newer_stamp(event.get("at"), ran_at) is True:
            return event
    return None


@dataclass
class Card:
    """One physical card at one position."""

    box: int
    index: int
    photo: Optional[str] = None
    set_hint: Optional[str] = None
    # D3 RUNG 1'S FINISH CLAIM, AND IT IS A SET (amended 2026-08-23). One member determines,
    # exactly as this rung always has; two or more FILTER the candidate rows and let rungs 2
    # and 3 choose within what survives; an empty set is no claim at all, identical to the
    # `None` this field has always allowed. `pipeline/variant.py:_check_claim` is where all
    # three of those are decided — nothing in this package reads this value.
    #
    # BOTH SHAPES ARE LEGAL HERE PERMANENTLY, WHICH IS WHY THE ANNOTATION IS A UNION rather
    # than a list that a migration would arrive at eventually. A bare string reads as a
    # ONE-MEMBER SET and nothing writes one any more — D21's read-side backfill, for D21's
    # reason: every record written before the amendment carries a string, and rewriting them
    # to say what every reader can work out for itself is a write across the whole store that
    # changes nothing. There is no migration and there is not going to be one, so this field
    # holds two shapes for as long as those records do.
    #
    # A LIST, NEVER A TUPLE, and that is the trap rather than an inconsistency with the two
    # frozen carriers downstream. `to_payload` calls `asdict`, which PRESERVES a tuple;
    # `json.dumps` writes it as an array and `json.loads` hands back a list — so a tuple
    # assigned here goes in as a tuple and comes out as a list, and `to_payload` and `parse`
    # stop being each other's inverse. `Card` is not frozen, so a list is safe here.
    # `identify/sidecar.py:Capture` and `pipeline/join.py:IdentifiedCard` want the opposite
    # for the opposite reason: both ARE frozen, and a frozen carrier of a mutable member is a
    # hashability bug waiting for its first `set()`. `rarity_claim` below splits exactly the
    # same way and says so.
    metadata_finish: Optional[Union[str, List[str]]] = None
    captured_at: Optional[str] = None
    # Idempotency key for one POST /capture. Optional because every record predating the
    # capture server has none, and `parse` filters on `Card.__annotations__`, so a field
    # that is not declared here is dropped on reload rather than kept — which is why the
    # retry guard could not live in the sidecar alone.
    capture_id: Optional[str] = None
    # WHICH GAME THE OPERATOR SAID THIS CARD IS (D21). Optional here and required on the
    # capture screen, and those two are not in conflict: the field is required of the CLAIM
    # — the picker always has an answer and always sends it — while `None` here means the
    # record predates the field, which is exactly the read-side backfill D21 sanctions.
    # `pipeline/games.DEFAULT_GAME` is applied where such a record is READ, never here,
    # because a write-side default would make "the operator said Pokemon" and "nobody was
    # asked" the same value on disk forever after.
    game: Optional[str] = None
    # D23's multi-select rarity claim: the exact `Rarity` cells the operator said this
    # card's stack holds, set per stack on the capture screen like `metadata_finish` and
    # resent with every capture. `None` is no claim and narrows nothing — the compatibility
    # default, and unlike `game` above there is no backfill to apply at the read, because
    # no claim is a complete answer. A LIST because `asdict` round-trips it to JSON as one;
    # order is the registry's stack order as the capture screen sends it, and nothing
    # downstream depends on it.
    rarity_claim: Optional[List[str]] = None
    # C10's product claim: WHICH SEALED PRODUCT this code card came out of — a key from
    # `codes/products.py`. Only `pokemon_code` uses it, and it is the field that retires
    # C2's OCR half: code cards arrive in sealed-product batches, so the operator declares
    # the product once per stack and the camera never has to read a SKU line. `None` is no
    # claim, exactly like `rarity_claim` and for the same reason — there is no ladder that
    # infers a product, so an absent one stays absent rather than defaulting to `booster`,
    # which would silently file a $1.39 Pokemon Center ETB code as a $0.03 booster.
    #
    # ON `Card` RATHER THAN ONLY IN THE LEDGER, because a claim is a property of the capture
    # and `codes/ledger.py` is written by a LATER step that may never run. A photographed
    # card whose scan has not happened yet still knows what it is.
    product: Optional[str] = None
    # Free text, and the only claim on this record a human writes in prose. It exists for
    # the ~1% of stock that is neither identified nor joined — the occasional Yu-Gi-Oh,
    # Weiss Schwarz, foreign-language or Magic card — where the operator says what it is so
    # that `do_search` can find it later. Never parsed, never matched against a catalog.
    note: Optional[str] = None
    name: Optional[str] = None
    number: Optional[str] = None
    printed_total: Optional[str] = None
    confidence: Optional[str] = None
    # THE MODEL'S DETECTED FINISH, THE READING'S MISSING FIFTH FIELD
    # (D167).
    # `record_identification` writes `name`, `number`, `printed_total`
    # and `confidence` — one identification, four fields — and the model answers a fifth,
    # `finish`, which went only into the run's `identifications.json`. That asymmetry has no
    # argument behind it and it cost one: a reader rebuilding a card's reading off the store
    # had to take this one field from somewhere else, and the only other place it is written
    # down is a queue entry, which may have been written by an OLDER identification of the
    # same photograph. Measured on the owner's store: six of box 4's cards read `finish:
    # null` on 2026-09-12 while their queue entries still said `foil` from 2026-09-11, and a
    # refresh mixing the two queued six cards a join listed.
    #
    # NOT A CAPTURE CLAIM, so deliberately absent from `CAPTURE_CLAIM_FIELDS`:
    # `metadata_finish` beside it is what the OPERATOR said about the stack and survives a
    # re-record; this is what the MODEL saw in one photograph and is replaced whole by the
    # next identification, exactly as `name` and `confidence` are. The two are told apart
    # everywhere else in this pipeline (`pipeline/variant.py` rung 3 cross-checks one against
    # the other) and telling them apart here is the same distinction.
    #
    # None ON EVERY CARD IDENTIFIED BEFORE THIS FIELD EXISTED, and that is the honest
    # reading rather than a gap to backfill: the store does not know, and a value copied
    # from a queue entry would be another reading's answer wearing this one's name.
    detected_finish: Optional[str] = None
    # THE EVIDENCE GROUP'S OWN COPY OF WHAT THE CAMERA READ (docs/specs/
    # identity-follows-sku.md §3.1, lane 1). `record_identification` writes these three —
    # never `name`/`number`/`printed_total` directly on a card `bind_sku` has bound — so a
    # reading and a catalogue-derived identity can coexist and disagree without either
    # overwriting the other. `read_number`/`read_printed_total` KEEP THE MODEL'S RAW SHAPE,
    # set code and all (§6: "`read_number` holds exactly what the model returned... D55 and
    # D67 keep repairing and stripping it where a read is drawn or joined") — this is a
    # fourth copy of the reading (§3.4), never a key, and D36's warning about a derived copy
    # going stale does not apply: `record_identification` writes it in the same call that
    # writes the reading it has always written, so the copy moves with its source.
    #
    # None ON EVERY CARD IDENTIFIED BEFORE THESE FIELDS EXISTED — `cards identity`'s
    # migration (lane 2, §7.3) backfills them from that card's own `identifications` cache
    # entry, keyed by `cid`, never guessed and never copied off `name`/`number` once those
    # can mean something a SKU chose instead of something a camera read.
    read_name: Optional[str] = None
    read_number: Optional[str] = None
    read_printed_total: Optional[str] = None
    # The set code printed on the card, as the paid read saw it (D333). Riftbound
    # only. Replaced whole by the next identification, as `detected_finish` is.
    read_set_code: Optional[str] = None
    # THE SET CODE AND NUMBER PRINTED ON THE CARD, as this Mac read them off the photograph (D2,
    # `identify/printread.py`): `{"code", "number", "names"}`. Its own field, never the set hint or
    # `read_set_code`. Replaced whole by the next identification, and dropped with its photograph.
    read_print: Optional[dict] = None
    sku: Optional[str] = None
    condition: Optional[str] = None
    # THE SET, AS THE CATALOGUE NAMES IT (D213).
    # `set_hint` above is the operator's own claim, typed at the shutter and evidence about
    # its own card; this is a fact about the PRODUCT, read off the export row `sku` resolved
    # to at the moment the SKU was committed. Two of five `Calm Rune` copies would tie on
    # every field this record carried before this one — name, number, `set_hint` (null on
    # all five) — and this is the one that tells them apart.
    #
    # NAMED `set_name`, NOT `set`. SQLite's `UPDATE ... SET` grammar cannot parse an unquoted
    # column literally spelled `set` — `sqlite3.OperationalError: near "set": syntax error`,
    # reproduced before this was written — so every DDL, DML and search statement that ever
    # touches it would need to carry a quoting exception this codebase draws nowhere else.
    # `set_name` is `pipeline/join.py:SkuMatch.set_name`'s own name for exactly this fact,
    # reused rather than invented.
    #
    # NULL ON EVERY CARD IDENTIFIED BEFORE THIS FIELD EXISTED, filled by `bind_sku` from the
    # `skus` table (`./banchi cards identity --write`, which retired `cards variants`) and
    # never guessed: a SKU the table does not hold keeps a null set rather than a fallback
    # value invented for the column.
    set_name: Optional[str] = None
    # THE CATALOGUE'S OWN RARITY, kept beside `rarity_claim` above and never merged into it.
    # `rarity_claim` is the operator's claim at the shutter (D23) and can disagree with
    # what TCGplayer calls the product — a disagreement is itself information and both are
    # kept on the record for that reason. Same source and same write moment as `set_name`.
    rarity: Optional[str] = None
    # THE BINDING GROUP (§3.1, lane 1): WHICH SKU THIS CARD IS, WHO CHOSE IT, AND WHEN —
    # written only by `Inventory.bind_sku`/`unbind_sku`, never by `set_state`. `bound_by` is
    # ONE OF `BOUND_BY_ACTS` and lives HERE, bound to the card's own `cid`, rather than only
    # in the position-keyed `events` table — §3.1's own measured reason: a human answered
    # `6/53` on 2026-09-02, that card then moved (D83), and the store captured a NEW card at
    # the same key on 2026-09-14, so a scan of `events` by position would credit the new
    # card with the old card's answer. `bound_at` is the moment of that act, restamped by
    # `unbind_sku` on a restore — an undo is itself an act, not a time machine.
    #
    # `bound_at` NEVER MEANS "CURRENTLY BOUND" (lane 7, identity-follows-sku.md,
    # "Identity follows the SKU"). It is a timestamp of the last write to this
    # field, nothing more — `identity_source` is the only field that says whether
    # the card is bound right now. `unbind_sku(sku=None)` and `hold_sku` both restamp
    # `bound_at` while leaving `identity_source = IDENTITY_READ`, the exact shape an
    # undo produces: the card is NOT bound, and `bound_at` still holds a fresh,
    # non-null time. Read `bound_at` only beside `identity_source`, never alone.
    bound_by: Optional[str] = None
    bound_at: Optional[str] = None
    # `IDENTITY_SKU` or `IDENTITY_READ` — see that pair's own comment above `BOUND_BY_ACTS`.
    identity_source: Optional[str] = None
    # `pipeline/join.name_disputes(read_name, [identity name])` (§3.1), computed by the
    # CALLER — `store/` cannot import `pipeline/join` any more than it can `pipeline/games`
    # (D63) — and handed to `bind_sku`/`unbind_sku`/`record_identification` as their answer,
    # `§4.1`'s own phrase: "the dispute test runs in the caller, and bind_sku takes its
    # answer". STORED rather than recomputed per request, because `#/inventory` is a polled
    # route (D213's first ground) — the same argument that put `set_name`/`rarity` on the
    # card instead of behind a live join.
    read_disputes: bool = False
    state: str = CAPTURED
    state_at: Optional[str] = None
    # The id of the press that sold the card, so a screen whose reply was lost knows its own sale. Set
    # by a sale that names one and cleared by its reversal. NOT a capture claim.
    press_id: Optional[str] = None
    # Why a retired card left — one of `RETIRE_REASONS` (or `EMPTY_SLOT`, set by `retire_empty_slot()`), set by `retire()` and cleared by
    # the route that reverses one; None on every card in any other state. NOT a capture
    # claim, and deliberately absent from `CAPTURE_CLAIM_FIELDS` below: a claim survives a
    # re-record and is settable at capture time, while this describes a departure — a
    # capture that could write it would retire a card by photographing it, and a re-record
    # by `identify` or `emit` must neither resurrect nor clear it (D26).
    retire_reason: Optional[str] = None
    # The key this card was transplanted TO, set only when `state == MOVED` — `retire_reason`'s
    # sibling for the third door (D83). Cleared only by `unmove_card`, the move's undo
    # (UN-14), which puts the card back on this key. NOT a capture claim, for the same
    # reason `retire_reason` is not: a re-record by `identify`/`emit` must neither invent this
    # nor clear it.
    moved_to: Optional[str] = None
    # THE KEY A TRANSPLANT CAME FROM (UN-14 review round), set by `move_card` on the card it
    # records in the new box. It is what tells a transplant from a capture: a move copies
    # `captured_at`, so without it a transplant reads as a capture of the open sitting, and
    # the capture undo would delete a moved card and its photograph. NOT a capture claim,
    # for `moved_to`'s reason. None on a card that was captured where it stands.
    moved_from: Optional[str] = None
    run: Optional[str] = None
    # THE PHOTOGRAPH'S DIGEST, KEPT AFTER THE PHOTOGRAPH IS GONE (D89). Set by
    # `record_photo_reclaimed` and by nothing else; None on every card whose photograph is
    # still on disk, because while the file exists the file is the fact and a copy of its
    # digest here would be a second thing to keep true through D26's re-shoot. Once the bytes
    # are reclaimed this is the only trace of what was photographed — it is what D36's
    # `photo_sha256` binding on a run record can still be compared against, and what a
    # dispute about which card sold can be answered with. NOT a capture claim, for
    # `retire_reason`'s reason: a re-record must neither invent it nor clear it.
    photo_sha256: Optional[str] = None
    # When the photograph was reclaimed, or None while it is on disk. The pair travels
    # together: `record_photo_reclaimed` sets both, and a screen that finds this set draws
    # "reclaimed" rather than "missing" — the two are different facts about the store.
    photo_reclaimed_at: Optional[str] = None
    # THE CARD'S NAME: the sha256 of the photograph the store held when the id was issued,
    # read off the disk, FROZEN from that moment and never recomputed (D172). It is a birth
    # certificate and not a live content address, which is the single word that makes it
    # survive a D26 re-shoot, a D89 reclaim, a D83 move, a mid-box renumber and a box
    # deletion. It arrives BESIDE `key` and replaces nothing: `position_key` stays, and
    # `Box 3 · Section 2 · Card 17` is an instruction to a hand at a drawer and never a cid.
    #
    # READ IT AS `bid` : box :: `cid` : card. IT IS NOT AN ABBREVIATION OF `capture_id`,
    # which sits a few fields up and is a PHOTOGRAPH's id — `do_reshoot` overwrites that one
    # and `move_card` clears it, which is exactly why it could not be the card's name.
    #
    # IT IS ALSO WHERE THE PHOTOGRAPH IS FILED (`store/photos.py`), and that is the half the
    # owner re-scoped D172 for: filing the bytes under `(box, index)` is what made a
    # renumber cost N−k renames, a move cost five hand-moved copies, and one
    # remove-then-capture able to overwrite a photograph that cannot be re-taken. The path
    # is a pure function of this field, and `cards_cid` holds it UNIQUE, so two cards cannot
    # compose one path — see `D183`.
    #
    # FOUR SHAPES, ALL NAMED, AND A NULL IS NEVER ONE OF THEM: `<64 hex>`, `<64 hex>-<n>`
    # for the nth card whose bytes match an earlier one's, `moved:<…>` on a D83 tombstone,
    # and `nophoto:<box>/<index>@<captured_at>` for a card with no photograph and no digest
    # anywhere. `photos.is_photo_cid` is the predicate that tells the first two from the
    # last two. A NULL cannot distinguish "no photograph was found" from "this migration did
    # not look", which is this repo's signature defect — so a NULL is a condition to be
    # HEALED and reported, and `store/db.py:_repair` is what heals it.
    #
    # NOT A CAPTURE CLAIM, and deliberately absent from `CAPTURE_CLAIM_FIELDS`: a claim
    # survives a re-record, and this must not be settable by one. It is issued once, at the
    # birth of the record, by `record_capture`.
    cid: Optional[str] = None
    # THE CARD'S ORDER KEY IN ITS BOX (D294, the owner's ruling "A key on each card"). Where
    # it stands, apart from `index`, which never moves. A number: a placement between two
    # cards takes one between their keys. None only on a record built outside the store
    # (a test, a v1 parse), which reads as its index (`order_key`).
    order: Optional[float] = None

    @property
    def key(self) -> str:
        return position_key(self.box, self.index)

    @property
    def order_key(self) -> float:
        return self.order if self.order is not None else self.index

    @property
    def days_in_state(self) -> Optional[int]:
        return _days_since(self.state_at)


class UnknownClaim(ValueError):
    """A capture tried to write a field that is not a capture claim."""


# D172's shape-3 marker: the tombstone a moved card leaves behind wears `moved:<name>` so
# one name is never on two rows. Spelled here rather than imported from `store.photos`
# because this module imports nothing from the rest of the package — see the note above
# `BadPosition` — and `photos.MOVED_PREFIX` is the same string, reconciled by a T7 arm.
MOVED_CID_PREFIX = "moved:"


class UnnamedCard(ValueError):
    """A new card row was minted with no `cid` (D172).

    A PROGRAMMING ERROR IN A CALLER AND NEVER A DATA CONDITION, which is why it is raised at
    the birth of a record and not at the flush: `_card_columns` is the single chokepoint
    every row passes through, and a refusal there would be a 500 on the shutter mid-feeder.
    See `record_capture`.
    """


# ---------------------------------------------------------------- the capture claims
#
# EVERY FIELD A CAPTURE WRITES, IN ONE PLACE, read by `allocate_capture`, `record_capture`
# and — through `server/capture_server.py:CLAIM_WIRE_NAMES` — by the sidecar writer and the
# correction route. `docs/debts/` recorded the absence of this tuple as the highest-value
# edit in the project, and the reason is the two silences it closes:
#
#   `Inventory.parse` FILTERS ON `Card.__annotations__`. A field the dataclass does not
#   declare is dropped on reload, not kept. The record is written, the response is correct,
#   the file on disk carries the value, and the next read hands back a card that never had
#   it. That filter is right — `Card.capture_id`'s own comment explains why the retry guard
#   could not live in the sidecar alone — and its SILENCE is the debt. The assertion below
#   turns it into a refusal at import.
#
#   `record_capture` USED TO UPSERT OVER A LITERAL TUPLE. A fourth claim added everywhere
#   else in the chain would survive its first capture and be discarded by every re-record —
#   which works until the operator corrects a card, and is the harder failure to see.
#
# WHAT THIS TUPLE CANNOT REACH, stated here so it is not read as more than it is: the three
# app-side hops. `app/src/CaptureScreen.tsx`, `app/src/types.ts` and `app/src/server.ts` stay
# hand-carried whatever this file does, because no Python constant reaches a `.tsx` and
# `make typecheck` sees a field ADDED to the wire types and never one omitted from them. The
# chain is narrowed, not closed.
#
# `photo` IS THE ONE MEMBER NO CLIENT EVER SENDS. It is derived — the path is not knowable
# until the index is allocated — but it is a claim in every other respect: it is set at
# capture, it must survive a re-record, and `identify` and `emit` both re-record it.
CAPTURE_CLAIM_FIELDS = (
    "photo", "set_hint", "metadata_finish", "game", "rarity_claim", "product", "note",
)

_undeclared = [name for name in CAPTURE_CLAIM_FIELDS if name not in Card.__annotations__]
if _undeclared:  # pragma: no cover - import-time contract, not a branch under test
    raise RuntimeError(
        "store/master.py:CAPTURE_CLAIM_FIELDS names "
        + ", ".join(repr(name) for name in _undeclared)
        + ", which `Card` does not declare. `Inventory.parse` filters on "
        "`Card.__annotations__`, so such a field would be written, answered, stored — and "
        "dropped on the next reload, silently. Declare it on `Card`."
    )


class BadSections(ValueError):
    """A divider layout that is not a sorted, unique run of indices starting at 1."""


class SectionEmpty(ValueError):
    """`open_section` was asked to start a section where one already starts.

    The capture screen's `S` puts a divider in front of the next card, so pressing it twice
    with no capture between would put two dividers in one slot — which `check_sections`
    already refuses, in a sentence about a hand-typed layout that names neither the box nor
    the double press. This is that refusal moved to where it can be explained: the section
    you just opened is still empty, so the divider you want is already there.

    An EMPTY BOX takes this too, and it is the same fact rather than a special case: card 1
    is where the first section starts, so a divider in front of it is the one the box
    already has.
    """


class SectionGone(ValueError):
    """A request named a section, by its divider key, that the box does not have now.

    The capture screen, S with `after` and a Move-to-box all aim at a
    section by its key (`docs/specs/subbox-capture.md` section 1). A key the box no longer
    has means another write changed the box after the screen read it. Filing the card
    anywhere else would be a silent misfile, so the request is refused and writes nothing.
    """


class DividerBuiltOn(ValueError):
    """`close_section` was asked to take out a divider that is no longer S's own to undo: it
    is not the box's last divider any more, or a card on hand stands behind it (UN-15)."""


class UnknownBox(ValueError):
    """A box number no registry entry covers."""


class BoxNameTaken(ValueError):
    """Two boxes cannot answer to one name once the name is how a box is addressed.

    D20 authored `name` as an optional label and nothing checked it, which was right while
    it was decoration: the number was the identifier and a duplicate name cost nothing but
    a confusing row on the Boxes screen. The capture screen now finds a box BY name, so a
    second "commons" is an ambiguous physical address — it moves the ambiguity off the key
    the operator stopped caring about and onto the label they navigate by, which is worse
    than where it started.

    FOLDED AND STRIPPED FOR COMPARISON, STORED VERBATIM. `Commons` and `commons ` are the
    same box to a person standing at a shelf, and a store that accepted both would be
    enforcing a rule nobody can see. What is written down is what was typed — the same
    split `pipeline/join.py:number_index_key` draws between a matching form and a stored
    one, for the same reason: a normalised value written back is a value the operator
    cannot correct.
    """


def check_sections(sections) -> Tuple[int, ...]:
    """Coerce and validate a divider layout, or refuse naming what is wrong with it.

    A layout is the indices each section STARTS at, so the first is always 1 — there is no
    card before the first divider. Sorted and unique, because two dividers at one index is a
    section holding no cards, and an unsorted list makes `Position.section` a scan whose
    answer depends on write order.

    Refuses rather than repairing. A layout is typed by a human on the Boxes screen and a
    silently sorted one would relabel a box without saying so, which is the exact failure
    D10's amended entry accepts the risk of and asks to be made visible.
    """
    try:
        out = tuple(as_order(v) for v in sections)
    except BadSections:
        raise BadSections(f"{sections!r} is not a list of numbers") from None
    if not out:
        # UNDECLARED, and legal. An empty layout is what every box migrated from v1 carries
        # and what a new box starts with, and `pipeline/join.py:Position` renders it as ONE
        # section starting at card 1 — the box itself. There is no default divider size any
        # more (D10, amended 2026-08-29): a box was being cut into sections of 25 that
        # nobody had put a divider into, and the label sent a hand to count for a boundary
        # the plastic does not have. Nothing here changed with it, which is the point — this
        # module never knew the size and still does not.
        return out
    # THE FIRST DIVIDER IS THE FRONT OF THE BOX. It is 1 on every box nothing was placed into
    # before its first card; a section placed in front of card 1 starts below 1 (D294).
    if not 0 < out[0] <= 1:
        raise BadSections(f"The first section starts at the front of the box, not {out[0]}")
    if list(out) != sorted(out):
        raise BadSections(f"{list(out)} is not sorted")
    if len(set(out)) != len(out):
        raise BadSections(f"{list(out)} repeats a starting card, so two dividers would share one spot")
    return out


def layout_before_s(made: Optional[dict], layout, div) -> Optional[List]:
    """The layout from before the S that added divider `div`, or None when `made` does not
    prove that S wrote `layout`. THE ONE READER OF A `resectioned` LINE for the capture
    screen's U (UN-15, and D300' I9).

    `made` is the box's newest `resectioned` event, or, for the leave drop, its newest event of
    any kind (only a `resectioned` carries `sections_to`). It proves S added `div` when its
    `sections_to` is `layout` and its `sections_from` is `layout` less `div`. S on an
    undeclared box writes `[1, at]` from `[]`, so `[]` also counts where `layout` less `div`
    is `[1]`, and the undo writes `[]` back. An event this cannot read proves nothing."""
    if not isinstance(made, dict):
        return None
    try:
        to = [float(v) for v in made.get("sections_to") or []]
        was = [float(v) for v in made.get("sections_from") or []]
    except (TypeError, ValueError):
        return None
    now = [float(v) for v in layout]
    less = list(now)
    if float(div) not in less or to != now:
        return None
    less.remove(float(div))
    if was == less or (not was and less == [1.0]):
        return [as_order(v) for v in was]
    return None


def made_before_deletes(events, div: float) -> Tuple[Optional[dict], float]:
    """The `resectioned` line that `layout_before_s` reads, out of one box's lines, newest first,
    and the key that the divider `div` has now.
    A delete of the box's newest card writes such a line too (`freed`, `Inventory.release_slot`).
    It is no press of `S` and no edit, so it is not the answer: its moves are made on the layouts
    of the line before it, which then names the dividers as they stand. A screen that did not see
    the delete still names the divider that line added by an old key, so `div` follows it too."""
    freed = []
    for event in events:
        if not event.get("freed"):
            was, now = event.get("sections_from") or [], event.get("sections_to") or []
            # Each divider the line added, under every key it has had since.
            trails = [[d] for d in now if d not in was]
            for delete in reversed(freed):
                start, end = delete.get("sections_from") or [], delete.get("sections_to") or []
                # A rewrite with no line of its own, such as a re-space, ends what an old key names.
                if start != now:
                    trails = []
                move, now = dict(zip(start, end)), end
                for side in ("sections_from", "sections_to"):
                    event = {**event, side: [move.get(d, d) for d in event.get(side) or []]}
                for trail in trails:
                    trail.append(move.get(trail[-1], trail[-1]))
            return event, next((trail[-1] for trail in trails if div in trail), div)
        freed.append(event)
    return None, div


def happened_in(event: dict, box: int) -> bool:
    """Whether a history event names box `box`: by its number, or by one of its positions."""
    if box in (event.get("box"), event.get("to_box"), *(event.get("touched") or ())):
        return True
    fields = (
        "position", "moved_to", "moved_from", "moved_back_to", "moved_back_from", "renumbered_from",
    )
    places = [event.get(name) for name in fields] + list(event.get("keys") or ())
    return any(str(place).startswith(f"{box}/") for place in places)


def divider_key(value) -> str:
    """The string a section name is keyed by: the divider's order key. An integer-valued key
    reads `31`, as every divider stored before the order key did, so no name is re-keyed."""
    value = float(value)
    return str(int(value)) if value.is_integer() else repr(value)


def as_order(value) -> float:
    """An order key or a divider, as the number it is. Refuses what is not a number."""
    try:
        out = float(value)
    except (TypeError, ValueError):
        raise BadSections(f"{value!r} is not a number") from None
    if out != out or out in (float("inf"), float("-inf")):
        raise BadSections(f"{value!r} is not a finite number")
    return int(out) if out.is_integer() else out


def front_of_box(dividers, lowest=None) -> Tuple:
    """THE ONE RULE FOR THE FRONT OF A BOX (D294, the R3 review). The first divider is the
    front: 1 for an undeclared box, and never above the lowest key in the box, because there is
    no card before the front. `pipeline/join.py:Position`, `Inventory.layout_of` and the
    divider editor all read the front through this, so they cannot disagree about it."""
    out = list(dividers) or [1]
    if lowest is not None and lowest < out[0]:
        out[0] = lowest
    return tuple(out)


# THE SMALLEST GAP A PLACEMENT MAY LEAVE BETWEEN TWO KEYS. Below it the box is re-spaced
# (`Inventory._respace`), which writes every card in it once. One gap between two whole-number
# keys halves 20 times before this (measured by the R3 review), so a re-space is rare, and it
# is named here rather than discovered as two cards that compare equal.
KEY_EPSILON = 1e-6


@dataclass(frozen=True)
class BoxOrder:
    """Where each card stands in its box: its ORDER KEY, read off the cards (D294).

    THE OWNER'S RULING, 2026-09-25, on the form: "A key on each card". So each card carries
    `Card.order`, a number apart from its stored index, and this is the box's cards' keys
    gathered for one read. `pairs` is `(index, key)` for every record in the box.

    A KEY IS A FRACTION, AND A NEW ONE IS ITS INDEX. Every card stored before the key has
    key == index (the schema 13 migration), and a capture into such a box takes its index
    again. So a box nothing was ever placed into is the identity, and every stored divider
    and every label reads as before. A placement takes numbers between two neighbours'
    keys and writes only the cards it moves.

    `identity` is the fast path: every reader skips the mapping for such a box.
    """

    pairs: Tuple[Tuple[int, float], ...] = ()

    def _map(self) -> Dict[int, float]:
        cached = self.__dict__.get("_by_index")
        if cached is None:
            cached = {int(i): k for i, k in self.pairs}
            object.__setattr__(self, "_by_index", cached)
        return cached

    @property
    def identity(self) -> bool:
        # Cached like `_map`: the instance is a frozen snapshot, so the answer cannot move.
        cached = self.__dict__.get("_identity")
        if cached is None:
            cached = all(float(k) == float(i) for i, k in self.pairs)
            object.__setattr__(self, "_identity", cached)
        return cached

    def of(self, index: int):
        """The order key of one stored index. An index with no record is its own number."""
        index = int(index)
        return self._map().get(index, index)

    @property
    def top(self) -> float:
        """The highest key in the box, or 0 for an empty one."""
        return max((float(k) for _, k in self.pairs), default=0.0)


@dataclass
class Box:
    """One physical box: what it is called and where its dividers sit.

    D20 — the first box entity in this repo. Before it, a box existed only because a card
    named one, so it could not be created empty, named, or found by any screen but Capture,
    and a mistyped number was caught only by the `new_box` flag AFTER a photo was written.

    NO LID AND NO CAPACITY (`D299`, 2026-09-25). D20 sealed a box to freeze
    its capacity, so a "#40 of 250" figure would stay true. D58 made every number count the
    cards on hand, so capacity divided nothing, and the owner removed the seal.
    """

    box: int
    # THE TRUE INDEX: an identity this box keeps for as long as the store remembers it, and
    # that no later box is ever given (D145). `box` above is a LABEL on a physical
    # drawer and `next_box_number` hands out the lowest free one on purpose (D20) — so the
    # moment a drawer is emptied and deleted, the next drawer is called `Box 1` too, and every
    # record that outlives a box loses the ability to say which of them it meant.
    #
    # THE OWNER'S REPORT, 2026-09-11: *"i deleted an old box 1, started writing into a new box
    # (now new box 1) and if i go on say my runs tab it shows that i'd run a 'Box 1' run a long
    # time ago"*. Their ruling in the same breath: *"box # and index # should not be the same
    # thing, a box needs an index # not visible anywhere in the app thats a true index rather
    # than cheaply using boxes as an index"*.
    #
    # THIS IS D58 ONE REGISTER UP, and the vocabulary is deliberately D58's: `Place.index` is
    # the stored key and `Place.slot` is the number a person counts to. Here `bid` is the key
    # and `box` is the number a person reads off the shelf. Both pairs exist because a label a
    # human maintains and a key a machine joins on are different jobs, and one value cannot do
    # both.
    #
    # NEVER REUSED, WHICH IS THE ONE PROPERTY IT HAS AND `box` DOES NOT. `Inventory.next_box_id`
    # allocates `max(issued, every live bid) + 1` against a high-water mark that is persisted
    # beside the tables and is NOT lowered by a deletion — D10's rule for the card index inside
    # a box, applied here for the first time. CLAUDE.md's sentence that `next_box_number` is
    # "deliberately NOT D10's high-water mark" is still exactly right about the NUMBER; this is
    # the field that is one.
    #
    # NEVER DRAWN. The owner said so twice, and nothing in `app/` renders it: it travels on the
    # wire so the server can tell two drawers apart, and every screen still says `Box 1`.
    #
    # OPTIONAL FOREVER, for `Card.rarity_claim`'s reason rather than for want of a migration.
    # The v2 migration fills every box in an existing store, but `Box(box=7)` is a shape a
    # dozen tests and `Inventory.parse`'s v1 backfill construct directly, and a required field
    # would make an id something every caller had to source. `ensure_box` is the one allocator.
    bid: Optional[int] = None
    name: Optional[str] = None
    sections: List[int] = field(default_factory=list)
    # A divider's optional label, keyed by the STRINGIFIED divider index it starts at — string
    # for the same JSON-round-trip reason `Inventory.cards`/`boxes` are string-keyed dicts
    # rather than int-keyed ones (D83). Pure decoration, unlike `name`: nothing addresses a
    # section BY this the way the capture screen addresses a box by `name` (D20 amended), so
    # it carries none of `BoxNameTaken`'s uniqueness machinery. A divider index absent here has
    # no name, same as a box absent from `Box.name` has none. A section move
    # (`Inventory.move_sections`, D264) carries a moved section's name to the divider it opens
    # at the destination. The plain card move (`move_cards`) carries no divider and no name.
    section_names: Dict[str, str] = field(default_factory=dict)
    # NO LID (`D299`, the owner's ruling of 2026-09-25: "what was the point of
    # sealed boxes? lets kill this"). A box had `state`, `capacity` and `closed_at` for D20's
    # seal, which froze capacity so a "#40 of 53" figure would not move. D58 took the
    # denominator off capacity, so the seal protected nothing. A stored record that still
    # carries the three keys reads as an ordinary box: `_known` drops them, and schema 13
    # strips them from every payload (`store/db.py:_open_every_box`).
    created_at: Optional[str] = None

    @property
    def key(self) -> str:
        return str(int(self.box))

    def layout(self) -> Tuple[int, ...]:
        """The divider indices, validated. What `pipeline/join.py:Position` renders from.

        Empty means undeclared, which `Position` renders as the single section every box
        has before anybody divides it. Dividers are put in one at a time from the capture
        screen (`open_section`) or typed as a whole layout in the dividers editor.
        """
        return check_sections(self.sections)


@dataclass
class Listing:
    """One SKU's progress through TCGplayer, as QUANTITIES rather than as addresses.

    D7 (amended). `pushed`, `staged` and `live` are counts of copies at each stage, and
    which physical copies they are is deliberately not recorded — every unsold copy of a SKU
    is equally sellable, so an address here would be a fiction the pull then has to honour.

    `live` IS THE STORE'S LAST OBSERVATION OF WHAT TCGPLAYER HOLDS, WITH THE TIME IT WAS
    TAKEN, and it was "an optimistic local estimate between runs" until 2026-09-02 (D59 and
    D87, amended). D8 and D11 put the authority in the TCGplayer export's `Total Quantity`,
    and an export still corrects this number — but only where the export was READ LATER
    than the store's own reading. Two readings of the same quantity taken at different
    moments are not a fact and an estimate; they are two observations, and the newer one
    wins. Measured on the owner's store: a run's recorded export, fetched fifteen minutes
    before that run was emitted, carried a blank `Total Quantity` for every SKU it had just
    listed, and a re-join with it — the ordinary "Join again" on `#/runs` — took the store
    from 1,072 live copies over 406 SKUs to 700 over 266, overwriting D87's settlement.
    `observe_live` is the one rule, and `live_observed_at` is what it arbitrates on.
    """

    sku: str
    condition: Optional[str] = None
    pushed: int = 0
    staged: int = 0
    live: int = 0
    at: Optional[str] = None
    staged_at: Optional[str] = None
    # WHEN THE OLDEST SEND STILL COUNTED IN THE CLAIM WENT OUT IN A FILE (`push`). None is a row
    # with no send stamped. `claim_since` is what reads it.
    pushed_at: Optional[str] = None
    # [WHEN, COPIES, SEND STAMP, LIVE, WHEN READ] FOR EACH LATER SEND ON THAT CLAIM (`push`). The
    # stamp is None for a file no send claimed. `cli/resolve.py` `_claim_out` and, for a claim with
    # no `first_reading`, `store/orders.py` `Bought.taken_from` read it.
    later_sends: List[List[Any]] = field(default_factory=list)
    # [LIVE, WHEN READ] FOR THE FIRST SEND OF THE CLAIM (`push`): the copies TCGplayer showed live
    # beside what that send added. WHEN READ is None for a reading the send itself took. None is a
    # claim that recorded no reading.
    first_reading: Optional[List[Any]] = None
    # WHEN THE `live` READING WAS TAKEN — not when this record was touched. The export
    # file's mtime for `join` and `reconcile --live` (a fetch's mtime is its fetch time, an
    # upload's is the file's own), and `now()` for a settled take-off, which this process read
    # itself. A sale and a D34 release read nothing, so neither moves it: `sale` asks whether
    # this reading holds it. `at` is stamped by every writer of every
    # field and reads as "last touched", which is why it is not overloaded to carry this:
    # a `set(STAGED, …)` would then forge a fresher live observation than anything made.
    # None means NO READING YET — a record `emit` created and nothing has read `live` for —
    # and the export then wins whatever its age, because a default is not an observation.
    # A stored record written before the field existed has no key at all, and `from_record`
    # reads its `at` as the observation time — which is what protects D87's settlement rows,
    # whose `at` IS the settlement time. The two are told apart at the parse and nowhere
    # else: absent is legacy, null is unread.
    live_as_of: Optional[str] = None
    # WHEN A NEWER READING LAST GAVE THE SAME FIGURE (`observe_live`). `live_as_of` stays the
    # time the figure was taken. An order placed by this time is inside the figure too.
    reread_at: Optional[str] = None
    # WHEN A RELEASE LAST LOWERED `live`, kept apart from the reading's time. No release lowers it
    # now (D34), and a stored row that one did lower keeps the stamp. An export older than it must
    # not put those copies back (`live_observed_at`), and it holds no sale, so `sale` never reads it.
    released_at: Optional[str] = None
    # COPIES SOLD HERE SINCE THAT READING — A DELTA THIS PROCESS MADE, NEVER A READING.
    # `live` above is what TCGplayer's export said and `live_as_of` is when it said it; this
    # is what has left the building since, and `live_estimate` is the two together.
    #
    # THEY WERE ONE NUMBER UNTIL D115, AND THAT IS THE WHOLE DEFECT. `observe_live` wrote a
    # reading, `bump(LIVE, -1)` wrote a delta, and nothing arbitrated them but a timestamp
    # race — so `reconcile --live` writing a figure that ALREADY reflected a sale, followed
    # by marking that card sold, subtracted the same copy twice. Measured on the owner's
    # store: a SKU at `pushed 4, live 1` read zero while TCGplayer held one, and understating
    # `live` tells the cap there is room that is not there. A reading and a delta are not the
    # same kind of fact and "newer wins" cannot arbitrate them; kept apart, ORDER STOPS
    # MATTERING — mark sold whenever, reconcile whenever.
    #
    # NOT A STAGE, and the distinction is load-bearing. `pushed`/`staged`/`live` are members
    # of `LISTING_STAGES`; this deliberately is not. `set`, `bump`,
    # `listing_counts` and `server/capture_server.py:_stages_held` all walk that tuple, so a
    # fourth member would be summed into the store's stage totals, hold a box against its delete,
    # and be drawn as a listing stage on three screens. It is a correction TO a stage.
    #
    # NEVER FLOORED ON THE WAY UP, which is what makes an undo exact. `bump` floored the
    # STORED figure, so a decrement lost to the floor was lost for good while a later undo
    # still added one back — an estimate drifted UP by one, the edge
    # `server/capture_server.py` accepted rather than paid for. The floor moved to
    # `live_estimate`, where it loses nothing.
    sold_here: int = 0
    # WHEN THE NEWEST COUNTED SALE HAPPENED, or None where nothing is pending. The time is the
    # sale's own (an order's `placed_at`), never the press that recorded it (`sale`).
    #
    # IT IS WHAT KEEPS AN OLDER FILE FROM CANCELLING A SALE: `cli/cmd_join.py` re-reads the run's
    # RECORDED export, whose mtime is its fetch time, so an export fetched BEFORE a sale and read
    # AFTER it is the ordinary "Join again" press.
    sold_here_at: Optional[str] = None
    # WHEN EACH COUNTED SALE HAPPENED, so a reading taken between two of them drops exactly the one
    # it holds. A row stored with fewer times than `sold_here` reads the rest as `sold_here_at`
    # (`_sale_times`). Replaced on a write, never edited in place: a detached copy shares it.
    sold_times: List[str] = field(default_factory=list)
    # THE FIRST MOMENT THIS SKU WAS SEEN LIVE AT TCGPLAYER, and the only field here that is
    # MONOTONE — earliest wins, and nothing overwrites it. It exists because D100's staleness
    # ranked on how long the CARD had been OWNED, `Listing` having no first-listed stamp, and
    # every report had to name the substitution in its own header. Measured on the owner's
    # store 2026-09-06: 184 of 387 live SKUs were refused `too_young` against an oldest
    # capture of 2026-08-23 — the window was measuring when this project got a camera.
    # Two dated readings are enough to give it a true value, for a SKU no card here carries
    # as much as for one photographed in a box, which is why it lives beside `live` rather
    # than on `Card`. None means never seen live, or seen only before this field existed.
    first_seen_live: Optional[str] = None
    # WHEN THIS STORE LAST SET A PRICE FOR THIS SKU — not what the price was. The figure
    # round-trips through TCGplayer's own export (`asking`), so storing it here would be a
    # second money truth that can disagree with the first; the stamp is the part the export
    # cannot tell us. It is what stops `reprice`'s rule compounding a markdown week over
    # week, and it is the non-held SKU's counterpart to `pipeline/corpus.py:stamp_answers`,
    # which dates an answer only for a card this store holds.
    priced_at: Optional[str] = None
    # COPIES THE OWNER REMOVED FROM TCGPLAYER BY HAND, per copy (D273, R-S4). A copy a send check
    # saw live that later dropped from live, with no sale and no open order, is held here: never
    # missing, never offered back, never re-sent until `server/send_routes.do_unhold` clears it.
    # NOT A STAGE (`LISTING_STAGES`): `pushed` stays high while copies are held, so the cap still
    # counts them as out. The live check (`server/send_routes._live_check`) writes it; the
    # absent key of a row written before this field reads as zero.
    held_copies: int = 0
    # WHEN THE FIRST OF THE HELD COPIES WAS HELD (`hold`). A send pressed after it recorded them as
    # live, and added none of them (`unhold`).
    held_since: Optional[str] = None

    @classmethod
    def from_record(cls, record: dict) -> "Listing":
        """A stored payload as a `Listing` — the ONE place a legacy row is read.

        A row written before `live_as_of` existed carries no such key, and its `at` is the
        last time anything wrote it — for D87's settlement rows the settlement itself, for
        the rows a join or a sale last touched that reading. Materialised here rather than
        computed in a property, because a property could not tell that row from a fresh one
        `Inventory.listing` made a moment ago with `at=now()` and no reading at all — and
        that one, given the same fallback, outranked every export older than its own
        creation, including the run's recorded export on the very path D87's amendment was
        built to close. A row that carries the key, null or not, is read as written.
        """
        known = _known(cls, record)
        if "live_as_of" not in record:
            known["live_as_of"] = record.get("at")
        return cls(**known)

    @property
    def held(self) -> int:
        """Copies TCGplayer is holding for this SKU that its live quantity does NOT report.

        `pushed + staged`, and **`live` is deliberately excluded.** The reason lives here
        rather than at the call site because getting it wrong is invisible:
        `pipeline/join.py:SkuMatch.add_to_quantity` already subtracts `live_before`, which
        it reads straight off the export's `Total Quantity`. Counting `live` again here
        subtracts the same copies twice — a SKU with 3 live, 6 copies on hand and a Total
        Quantity of 3 would compute room for 0 instead of 1, and would under-list by one
        copy forever after. Measured by the Phase 3 rewrite; do not "simplify" it to
        `pushed + staged + live`.

        AND THE SAME SENTENCE WAS FALSE ABOUT `pushed` FROM THE DAY IT WAS WRITTEN (D59).
        `pushed` means one thing: a CSV was written. The moment the operator imports it and
        moves the rows live, `Total Quantity` reports those copies — so `pushed` becomes the
        second subtraction this docstring spends its length forbidding, reached through the
        one stage nobody thought to check. Measured on the owner's own store: 167 copies
        across 72 SKUs at `pushed`, with `staged` and `live` both zero.

        THIS PROPERTY HAD NO CALLER AT ALL until `cli/resolve.py:_copies_out`, which is
        where the correction lives: the claim is bounded by `Inventory.copies_not_sold`
        rather than trusted. A rule with no caller cannot be kept honest by anything, and
        `server/capture_server.py:_stages_held` one process over already implements a
        DIFFERENT rule under a near-identical name.
        """
        return max(0, int(self.pushed)) + max(0, int(self.staged))

    @property
    def live_observed_at(self) -> Optional[str]:
        """When the stored `live` was last set: the reading, or a stored release stamp after it. It is
        what an export must be newer than. None is a record nothing has read `live` for and
        nothing has released — see the field, and `from_record` for why a legacy row's `at` is
        not read here."""
        if self.live_as_of is None or newer_stamp(self.released_at, self.live_as_of) is True:
            return self.released_at
        return self.live_as_of

    @property
    def last_read(self) -> Optional[str]:
        """When TCGplayer was last read to hold `live`: the reading, or a newer one that agreed."""
        if self.reread_at and (self.live_as_of is None or newer_stamp(self.reread_at, self.live_as_of) is True):
            return self.reread_at
        return self.live_as_of

    def live_reading(self, quantity: Optional[int], as_of: Optional[str]) -> int:
        """The `live` figure to believe, given an export's reading taken at `as_of`.

        THE ONE RULE, read by `cli/resolve.py:_copies_out` for the cap and by `observe_live`
        for the store, so the two cannot disagree. `quantity` None is a SKU the export has
        no row for: the store's reading stands, which is how D87's settlement reaches the
        cap for every SKU a run's own export does not cover. A row with a blank cell is a
        reading of ZERO at the file's time — the defect case — and loses to a newer one.

        Ties go to the store. Both stamps are to the millisecond (`describe_source` and
        `now()`), and an export whose mtime equals the store's stamp cannot be shown to be
        newer; a reading that cannot be shown newer is not adopted.
        No parseable stamp on either side — a hand-built fixture, a record nothing has
        read `live` for yet — is the stampless case, and there the export keeps the
        authority D8 and D11 gave it before this field existed.
        """
        if quantity is None:
            return max(0, int(self.live))
        quantity = max(0, int(quantity))
        verdict = newer_stamp(as_of, self.live_observed_at)
        if verdict is None or verdict:
            return quantity
        return max(0, int(self.live))

    def reading_taken_at(
        self, quantity: Optional[int], as_of: Optional[str]
    ) -> Optional[str]:
        """WHEN the reading `live_reading` would return was taken.

        `live_reading`'s third sibling, and it exists for the same reason the other two do:
        the rule is written ONCE so two callers cannot answer differently about one file. It
        answers the figure; `sales_pending` answers which counted sales survive it; this
        answers its DATE, which `cli/resolve.py:_copies_out` needs to ask whether a sale
        happened before or after the observation it is weighing the claim against.

        EVERY BRANCH MIRRORS `live_reading` EXACTLY, including the stampless one: where the
        export keeps the authority D8 and D11 gave it, the stamp returned is the export's,
        `None` and all — and a `None` stamp is one nothing can be shown to predate, which is
        the conservative end of every comparison that reads it.
        """
        if quantity is not None:
            verdict = newer_stamp(as_of, self.live_observed_at)
            if verdict is None or verdict:
                return as_of
        # A NEWER READING THAT AGREED dates the figure only while no claim stands. A claim counts its
        # own orders forward (`cli/resolve.py` `_claim_out`).
        observed, seen = self.live_observed_at, self.last_read
        if seen and (observed is None or newer_stamp(seen, observed) is True):
            return seen
        return observed

    def observe_live(self, quantity: int, as_of: Optional[str]) -> str:
        """Offer the store a reading of `live` taken at `as_of`. Returns what happened.

        FOUR VERDICTS SINCE D115, and the fourth is the reason this method was restructured
        rather than extended. `UNCHANGED`: the reading equals the stored figure and clears no
        counted sale — nothing to arbitrate, only `reread_at` moves for a newer file, and the
        second pass stays a no-op. `CLEARED`: the figure agreed but the file postdates sales
        counted against the older reading, so those leave the counter and `live_as_of`
        advances. `KEPT`: the file
        is older than the store's observation and is refused untouched, counter included.
        `ADOPTED`: `live` takes the reading, `live_as_of` takes THE FILE'S time, `at` takes
        now, and the counter keeps the sales the file does not hold.

        THE EARLY EQUALITY RETURN IS NARROWED, NOT MOVED, and that is the whole subtlety.
        "Equal figure, whatever the age" is what keeps a second `reconcile --live` over one
        file a no-op; moving it past arbitration would turn it into `KEPT`, because
        `newer_stamp` gives ties to the store — the same file read twice would report itself
        outranked. What it may no longer do is return before the COUNTER is arbitrated: an
        equal figure read after a sale is a real correction, and it is the one D115 exists to
        make. A second pass over one file writes nothing, so it computes from
        identical state and answers identically.

        ASSIGNED DIRECTLY RATHER THAN THROUGH `set`, which stamps `live_as_of` with `now()`
        — a forgery here, where it would date an export's reading to the moment it was copied
        in rather than the moment it was taken, and outrank a later settlement it should have
        lost to. (`set` was also right for a sale until D115; a sale no longer takes a
        reading at all — see `sale`.)
        """
        quantity = max(0, int(quantity))
        stored = max(0, int(self.live))
        survivors = self._sales_after(as_of)
        if quantity == stored:
            if len(survivors) == max(0, int(self.sold_here)):
                # A NEWER READING OF THE SAME FIGURE is still a later reading.
                if as_of and (self.last_read is None or newer_stamp(as_of, self.last_read) is True):
                    self.reread_at = as_of
                return UNCHANGED
            # THE FILE HOLDS SOME COUNTED SALE, so it is the newer reading of this figure.
            self._keep_sales(survivors)
            if newer_stamp(self.live_as_of, as_of) is not True:
                self.live_as_of = as_of
            self.at = now()
            return CLEARED
        if self.live_reading(quantity, as_of) == stored:
            return KEPT
        self.live = quantity
        self.live_as_of = as_of
        self.reread_at = None
        self.released_at = None
        self._keep_sales(survivors)
        self.at = now()
        return ADOPTED

    @property
    def live_estimate(self) -> int:
        """What this store believes TCGplayer is holding NOW: the reading, less what has sold
        here since it. D7's number, derived instead of stored.

        D7'S ORDERING IS HONOURED AND NOT REVERSED. Its defence — "holding the count back
        until a join makes the app disagree with the shelf the operator is standing in front
        of" — is a rule about WHEN the figure drops, not about which field it drops in. This
        drops the instant `sale` is called, on the same request, with no join in between. What
        it no longer does is corrupt the reading on the way past.

        FLOORED HERE AND NOWHERE ELSE, and moving the floor is the repair. `bump` floored the
        STORED figure, so a decrement lost to the floor was lost for good while a later undo
        still added one back. A floor on a DERIVED value loses nothing: `sold_here` keeps the
        full count underneath it, so sell/sell/undo/undo returns exactly where it started even
        where every intermediate estimate read zero.

        A counter ABOVE the reading is not an error. It is the ordinary state of a store whose
        reading predates its sales, and the honest answer there is "none is for sale", which
        is what zero says.
        """
        return max(0, max(0, int(self.live)) - max(0, int(self.sold_here)))

    def sales_pending(self, as_of: Optional[str]) -> int:
        """How many counted sales survive a reading taken at `as_of`.

        THE ONE RULE, read by `observe_live` for the store and by `cli/resolve.py:_copies_out`
        for the cap, so the two cannot disagree about one file — `live_reading`'s sibling, and
        it exists for `live_reading`'s reason. A file drops the sales it can be shown newer
        than, each by its own time, and keeps the rest.

        THE STAMPLESS CASE GOES THE OTHER WAY FROM `live_reading`, AND THE ASYMMETRY IS THE
        POINT. There, an undateable reading keeps the authority D8 and D11 gave the export
        before `live_as_of` existed. Here it keeps the counter: a reading that cannot be placed
        in time cannot be shown to postdate a sale, and cancelling a sale on a guess is the
        loss D7's immediacy exists to prevent. So an undateable file still wins the FIGURE and
        still cannot cancel a sale.
        """
        return len(self._sales_after(as_of))

    def _sale_times(self) -> List[Optional[str]]:
        """One time for each counted sale. A sale stored with no time of its own reads as `sold_here_at`."""
        count = max(0, int(self.sold_here))
        times: List[Optional[str]] = list(self.sold_times[-count:]) if count else []
        return [self.sold_here_at] * (count - len(times)) + times

    def _sales_after(self, as_of: Optional[str]) -> List[Optional[str]]:
        """The counted sales a reading taken at `as_of` does not hold."""
        return [at for at in self._sale_times() if not reading_holds(as_of, at)]

    def _keep_sales(self, times: Sequence[Optional[str]]) -> None:
        """Count these sales and no other: the counter, the times and the newest of them."""
        newest: Optional[str] = None
        for at in times:
            if newest is None or newer_stamp(at, newest) is True:
                newest = at
        self.sold_here = len(times)
        self.sold_times = [at for at in times if at is not None]
        self.sold_here_at = newest

    def sale(self, *, undone: bool = False, at: Optional[str] = None) -> int:
        """One copy of this SKU sold HERE, or that sale reversed. Returns the new counter.

        `at` IS WHEN IT SOLD: the order's `placed_at`, or the press for a hand mark, which is
        also what a sale with no time takes. A READING NEWER THAN THE SALE ALREADY HOLDS IT
        (`reading_holds`), so it is not counted, and reversing it gives nothing back. Counting
        it too would take one copy off twice.

        IT TOUCHES NEITHER `live` NOR `live_as_of`, AND THAT IS THE ENTRY (D115). `live` is the
        export's reading and this store did not read an export; dating a sale into `live_as_of`
        claimed an observation of TCGplayer that nobody made, and it is what let one copy be
        subtracted twice — once by the export that already knew, once by here.

        ONE KEYWORD AND NOT A SIGNED `by`. `bump(LIVE, 1 if undo else -1)` put a sign flip at
        the call site for a direction the caller already holds as a bool, and the sign is
        INVERTED relative to that expression — a `+1` that used to mean "undo" now means
        "sold". `sale(undone=undo)` against `_sell(..., undo)` is a check anyone can make;
        re-deriving a sign is not.
        """
        times = self._sale_times()
        if not undone:
            sold_at = at or now()
            if reading_holds(self.last_read, sold_at):
                return self.sold_here
            times.append(sold_at)
        elif at in times:
            times.remove(at)
        elif reading_holds(self.last_read, at):
            return self.sold_here
        elif times:
            # NO SALE OF THIS TIME IS ON RECORD (a row stored before the times were): the newest goes.
            newest = 0
            for index, stamp in enumerate(times):
                if newer_stamp(stamp, times[newest]) is True:
                    newest = index
            del times[newest]
        self._keep_sales(times)
        self.at = now()
        return self.sold_here

    def sight(self, as_of: Optional[str]) -> bool:
        """Record that this SKU was live at `as_of`. Monotone: the EARLIEST wins.

        SEPARATE FROM `observe_live` ON PURPOSE, and the separation is the whole design.
        `observe_live` arbitrates a QUANTITY — two readings of one number, newer wins — and
        returns `UNCHANGED` without touching anything when the figure has not moved, which
        is what keeps `reconcile --live`'s second pass a no-op. A first sighting is the
        opposite kind of fact: it is settled by the OLDEST reading, and it has to be
        recordable on exactly the pass where the quantity did not move, because a SKU that
        has sat at 4 copies since before this field existed is the one whose age nothing
        else can establish. Folding it into `observe_live` would have made it unreachable in
        that case or made `UNCHANGED` a lie in every other.

        Returns whether anything was written, so the caller can count and report. A reading
        with no parseable stamp writes nothing: `None` is not an early date, and a sighting
        that cannot be placed in time is not evidence about age.
        """
        if not as_of:
            return False
        if self.first_seen_live is not None and not newer_stamp(self.first_seen_live, as_of):
            return False
        self.first_seen_live = as_of
        self.at = now()
        return True

    def price_set(self, at: Optional[str] = None) -> None:
        """Record that this store set a price for this SKU. Stamp only — never the figure.

        THE FIGURE IS NOT STORED AND THAT IS THE POINT. Once a price is published it is live
        at TCGplayer, and the next export reads it straight back as `asking`; keeping a copy
        here would be a second money truth able to disagree with the export on the one field
        a buyer can see. What the export cannot report is whether THIS store made the change,
        which is what `reprice`'s ratchet needs so a rule cannot mark the same card down
        every time the screen is opened.
        """
        self.priced_at = at or now()
        self.at = now()

    def set(self, stage: str, value: int) -> int:
        """Set one stage absolutely, floored at zero. Returns the new value.

        Separate from `bump` so that a caller has to say which of the two it means, and so
        neither has to re-stamp `at` by hand. `join` and `reconcile --live` do NOT come
        through here for `live` any more: they hold a reading with its own time and go
        through `observe_live`. Setting `live` here states what this process just read (a settled
        take-off, a fixture), so it is dated now.
        """
        if stage not in LISTING_STAGES:
            raise UnknownState(f"{stage!r} not in {LISTING_STAGES}")
        value = max(0, int(value))
        setattr(self, stage, value)
        self.at = now()
        if stage == STAGED and value > 0:
            self.staged_at = self.staged_at or self.at
        if stage == LIVE:
            self.live_as_of = self.at
        return value

    def bump(self, stage: str, by: int = 1) -> int:
        """Move one stage's count by `by`, floored at zero. Returns the new value.

        IT REFUSES `live`, AND THAT REFUSAL IS THE POINT (D115). This used to carry a sale's
        ±1 — "an observation made now, so it is dated now" — and that sentence was the whole
        defect: a sale is a DELTA and dating it into `live_as_of` claimed a reading of
        TCGplayer nobody took, which let one copy be subtracted twice. `live` now has exactly
        one writer (`observe_live`, for a reading) and one counter beside it (`sale`, for a
        delta). Leaving this expression callable with a docstring explaining how to move
        `live` with it is how the next session puts the defect back, so it raises instead.

        `set(LIVE, …)` STAYS, and the asymmetry is deliberate: that one states a figure
        outright and is what a fixture and a settled take-off use, where "this process is
        asserting a quantity" is exactly what is meant.
        """
        if stage == LIVE:
            raise UnknownState(
                "A live reading cannot be changed by hand. Record a new reading or a sale instead."
            )
        if stage not in LISTING_STAGES:
            raise UnknownState(f"{stage!r} not in {LISTING_STAGES}")
        value = max(0, int(getattr(self, stage)) + int(by))
        setattr(self, stage, value)
        self.at = now()
        if stage == STAGED and by > 0:
            self.staged_at = self.at
        return value

    def push(self, copies: int, send: Optional[str] = None, live: Optional[int] = None) -> int:
        """`copies` more go out in a file for TCGplayer, under the send claim `send` where one holds
        them. `live` is the live figure the send was sized on, and None takes the stored reading. The
        one writer of `pushed_at`: an undo that puts a claim back uses `bump`, which leaves the
        stamps as they were.

        ONLY A SEND THAT STARTS A CLAIM STAMPS IT. An order placed between two sends can have
        bought a copy of the first, so a claim that already holds copies keeps its stamp, or its
        lack of one, and the send is added to `later_sends`. Its live figure takes the held copies with
        it: the claim still counts them, and an Unhold lowers the figure by them."""
        starts = self.held == 0
        value = self.bump(PUSHED, copies)
        reading: List[Any] = [self.live, self.live_observed_at] if live is None else [max(0, int(live)), None]
        if copies > 0 and starts:
            self.pushed_at, self.first_reading, self.later_sends = self.at, reading, []
        elif copies > 0:
            seen, read = reading
            self.later_sends = [*self.later_sends, [self.at, int(copies), send, seen + int(self.held_copies), read]]
        return value

    def land(self, copies: int) -> int:
        """`copies` staged ones now read as live. They leave the claim, and the first reading takes
        them, so what the claim and that reading hold together does not move."""
        before = int(self.staged)
        value = self.bump(STAGED, -copies)
        if self.first_reading is not None:
            self.first_reading = [self.first_reading[0] + before - value, self.first_reading[1]]
        return value

    def unpush(self, copies: int, send: Optional[str]) -> int:
        """`copies` come back off `pushed`. A later send that is taken back gives up its own copies in
        `later_sends`.

        With no send, the copies left TCGplayer by no sale (a take-off). They are copies it holds
        now, so they come off the newest sends (`_give_up_newest`): an older send's copy can have
        sold already, and taking these off it would free nothing. A later send whose own copies left
        that way, or by an Unhold, takes back the newest others instead."""
        before = int(self.pushed)
        value = self.bump(PUSHED, -copies)
        if not send:
            self._give_up_newest(before - value)
        else:
            left, kept, later = int(copies), [], False
            for at, added, sent, *reading in self.later_sends:
                gone = min(left, added) if sent == send else 0
                left -= gone
                later = later or sent == send
                if sent != send or added > gone:
                    kept.append([at, added - gone, sent, *reading])
            self.later_sends = kept
            if later:
                self._give_up_newest(left)
        return value

    def _give_up_newest(self, copies: int, before: Optional[str] = None) -> None:
        """Take `copies` off what the later sends added, newest first, and the rest off the first. A
        send pressed after the one that gives a copy up recorded it as live, so its figure falls too.
        With `before`, a send pressed after that time gives none up."""
        left, rows = int(copies), []  # `rows` is newest first
        for at, added, send, live, read in reversed(self.later_sends):
            gone = 0 if before and newer_stamp(at, before) is True else max(0, min(left, added))
            left -= gone
            for newer in rows:
                newer[3] -= gone
            rows.append([at, added - gone, send, live, read])
        self.later_sends = rows[::-1]
        self._move_live_seen(-left)

    def hold(self, copies: int) -> None:
        """`copies` of this card are held as removed by hand (R-S4). `pushed` counts a held copy, so
        a newly held one that only the first reading counted moves into `pushed`: a Take Back of the
        copies sent then leaves it counted. What the claim and that reading hold together does not
        move. With no claim left to hold them (a take-off emptied it), they start one beside what
        is live."""
        newly = max(0, int(copies) - int(self.held_copies))
        released = max(0, int(self.held_copies) - int(copies))
        if released:
            # A SEND PRESSED WHILE THEY WERE HELD COUNTED THEM IN ITS LIVE FIGURE (`push`). No
            # longer held, they leave that figure, so it does not put back a copy that left.
            self.later_sends = [
                [at, added, send, live - released if newer_stamp(at, self.held_since) is True else live, read]
                for at, added, send, live, read in self.later_sends
            ]
        if newly and not self.held_copies:
            self.held_since = now()
        if newly and self.held == 0:
            self.bump(PUSHED, newly)
            self.pushed_at, self.first_reading, self.later_sends = self.at, [self.live, self.live_observed_at], []
        elif newly and self.first_reading is not None:
            moved = max(0, min(newly, int(self.first_reading[0])))
            self.bump(PUSHED, moved)
            self.first_reading = [self.first_reading[0] - moved, self.first_reading[1]]
        self.held_copies = int(copies)

    def unhold(self) -> int:
        """The held copies leave the claim (R-S4). A send pressed while they were held added none of
        them, so they come off what the claim held before it. Returns how many left `pushed`."""
        before = int(self.pushed)
        value = self.bump(PUSHED, -int(self.held_copies))
        self._give_up_newest(before - value, self.held_since)
        self.held_copies = 0
        return before - value

    def rehold(self, copies: int) -> None:
        """The way back from an Unhold: `copies` return to `pushed`, on the newest send, and are held."""
        self.bump(PUSHED, copies)
        if self.later_sends:
            at, added, sent, *reading = self.later_sends[-1]
            self.later_sends = [*self.later_sends[:-1], [at, added + int(copies), sent, *reading]]
        self.held_copies = int(self.held_copies) + int(copies)

    def put_back(self, stage: str, copies: int) -> int:
        """`copies` return to the claim: a release undone."""
        value = self.bump(stage, copies)
        self._move_live_seen(copies)
        return value

    def _move_live_seen(self, copies: int) -> None:
        """Each live figure a later send recorded showed copies of the claim, so it moves with those
        that leave or return by no sale. Never clamped, so a put-back is exact: a figure under 0
        floors nothing."""
        self.later_sends = [
            [at, added, send, live + copies, read] for at, added, send, live, read in self.later_sends
        ]

    @property
    def claim_since(self) -> Optional[str]:
        """The earliest time an order can have bought a copy of the claim: `pushed_at`, or for a
        claim with no stamp the first time the SKU was seen live. None is no such time."""
        return self.pushed_at or self.first_seen_live

    def release(self, budget: int) -> Dict[str, int]:
        """Give up at most `budget` copies that are sent or staged. Returns what went.

        `staged` is drawn down only by a rise in live quantity (`cli/cmd_join.py`), so a staged
        row cleared by hand on TCGplayer would otherwise hold its box for ever (D34).

        NEVER `live`, WHATEVER THE BUDGET. It is the figure TCGplayer was read to show for sale,
        and a figure that is too low offers copies that are already listed. Only a sale, a
        take-off or a newer reading lowers it.

        LEAST-COMMITTED FIRST: `pushed`, then `staged`. The budget is a total across the two.
        Which stage a given copy backs is unrecorded (D7), so the order is a rule: `pushed` is a
        row written into a file that may never have been imported, `staged` is a row TCGplayer
        confirmed. How big the budget is, is the caller's to say
        (`server/capture_server.py` `_release_plan`).

        `staged_at` IS CLEARED ONLY WHEN `staged` REACHES ZERO. `Listing.set` stamps it as
        `staged_at or at`, so a record released to zero and later re-staged would otherwise
        carry the old date forward and read as stale on the day it was staged — a warning
        firing on success. A record with staged copies REMAINING keeps its stamp, because
        those copies really have been staged since that date and are exactly what the warning
        exists to find.

        The record is left in place rather than deleted, because `_listing_hold` already reads
        all-zeros as not held and says so in as many words: "zeros mean TCGplayer is not
        holding anything". Popping it would be a second way of expressing the same fact, and
        the surviving `condition` is worth keeping.
        """
        remaining = max(0, int(budget))
        gave: Dict[str, int] = {}
        for stage in (PUSHED, STAGED):
            if remaining <= 0:
                break
            try:
                count = max(0, int(getattr(self, stage)))
            except (TypeError, ValueError):
                # `_listing_hold`'s rule: a count that will not coerce is "something is
                # there". It cannot be budgeted against because it cannot be read, so it is
                # zeroed and costs nothing — the honest reading of an unreadable quantity, and
                # the same direction the guard path takes everywhere else.
                setattr(self, stage, 0)
                continue
            take = min(count, remaining)
            if not take:
                continue
            setattr(self, stage, count - take)
            gave[stage] = take
            remaining -= take
        self._move_live_seen(-(gave.get(PUSHED, 0) + gave.get(STAGED, 0)))
        if int(self.staged or 0) <= 0:
            self.staged_at = None
        if gave:
            self.at = now()
        return gave


def _card_columns(card: "Card") -> Dict[str, object]:
    """The indexed columns beside a card's payload (D88). `box`/`idx` are NULL where the
    stored value will not coerce, which is how `next_index` finds such a record without a
    scan — see `int_or_none`."""
    return {
        "box": int_or_none(card.box),
        "idx": int_or_none(card.index),
        "state": card.state,
        "sku": card.sku,
        "condition": card.condition,
        "set_name": card.set_name,
        "rarity": card.rarity,
        "capture_id": card.capture_id,
        "name": card.name,
        "number": card.number,
        "game": card.game,
        "set_hint": card.set_hint,
        "run": card.run,
        "captured_at": card.captured_at,
        "state_at": card.state_at,
        # THE CARD'S NAME, INDEXED AND UNIQUE (D172). It is here so `cid -> (box, idx)` is
        # an index probe rather than a walk — measured at 4.0 us, `EXPLAIN` says
        # `SEARCH cards USING INDEX cards_cid (cid=?)` — and so a person can ask the
        # `sqlite3` CLI which slot a photograph is at.
        #
        # IT DOES NOT REFUSE A NULL, AND THAT IS A DELIBERATE DECISION AGAINST THE OBVIOUS
        # PLACE FOR ONE. This function is the single chokepoint every card row passes
        # through on its way to SQLite, which is exactly why a refusal here is wrong: it
        # would be a 500 on `POST /capture` in the middle of a feeder sitting, with the
        # physical card already in the drawer and no record of it — and a lost capture
        # renumbers every card behind it. `docs/specs/stable-card-id.md` §0.6 hazard 2 is
        # the argument, and it is the one `_ensure_schema`'s own docstring makes one layer
        # up. The refusal lives at the BIRTH of a record instead (`record_capture`), where a
        # missing name is a programming error in a caller rather than a data condition; a
        # NULL that reaches disk anyway is HEALED and reported by `store/db.py:_repair`.
        "cid": card.cid,
        # STORE-SCALING ITEM 8: the two forms `server/capture_server.py`'s `_card_number_key`
        # and `_number_display` compose, stored so the FTS5 search index (and any other
        # reader) can see them without re-running `store/numbers.py`'s rules a second time.
        # "" rather than NULL when there is no number, matching every other text column
        # here — FTS5's external-content triggers read these as ordinary column values, and
        # NULL/"" both index as nothing, but "" keeps `PRAGMA table_info` and a `sqlite3`
        # CLI session boring.
        "number_key": join_key(card.number, card.printed_total) if (
            card.number and card.printed_total
        ) else "",
        "number_display": display_number(card.number, card.printed_total) or "",
        # LANE 0's INERT COLUMN (docs/specs/identity-follows-sku.md §3.1), FILLED HERE —
        # `store/db.py:_add_skus` added `cards.identity_source` at schema 11 and
        # deliberately left it NULL, because filling it is `Inventory.bind_sku` (lane 1),
        # never a migration bound to `SCHEMA_VERSION`. This is that fill: the one line that
        # turns the column from inert to live, so the residue count (§4.3) is one indexed
        # probe rather than a walk the day a later lane reads it.
        "identity_source": card.identity_source,
        # THE ORDER KEY (D294), so a box's order is one indexed read. A record with none reads
        # as its index, which is the key the schema 13 migration gives every such card.
        "ord": float(card.order) if card.order is not None else (
            float(int_or_none(card.index)) if int_or_none(card.index) is not None else None
        ),
    }


def _known(cls, record: dict) -> dict:
    return {k: v for k, v in record.items() if k in cls.__annotations__}


def _sales_on(lines: Iterable[dict]) -> Dict[str, List[Tuple[Optional[str], Optional[str]]]]:
    """SKU -> (capture id, when) for each sold copy a `buried` line among `lines` keeps."""
    sales: Dict[str, List[Tuple[Optional[str], Optional[str]]]] = {}
    for line in lines:
        if line.get("event") == BURIED and line.get("state") == SOLD and line.get("sku"):
            sales.setdefault(line["sku"], []).append((line.get("capture_id"), line.get("state_at")))
    return sales


@dataclass
class Inventory:
    """The master record. Written through `store.session`, one transaction per session.

    `cards`, `boxes` and `listings` are `Rows` (D88): a dict to every caller, and to a
    session bound to the database a set of queries that load only the rows a method names.
    The methods below that used to walk every card — the high-water scan, the capture-id
    replay, the SKU walk, the box-number allocator — ask the mapping for the rows they want
    instead, and the memory-backed mapping answers the same questions over its dict, so T7
    drives both backings through one code path.
    """

    cards: "Rows" = field(default_factory=lambda: Rows(Inventory.CARDS))
    boxes: "Rows" = field(default_factory=lambda: Rows(Inventory.BOXES))
    listings: "Rows" = field(default_factory=lambda: Rows(Inventory.LISTINGS))
    events: List[dict] = field(default_factory=list)
    # THE HIGH-WATER MARK FOR `Box.bid`, AND THE ONLY PART OF IT A DELETION MUST NOT LOWER
    # (D145). It is a scalar rather than a row because it is a fact about the
    # STORE and not about any box: the boxes table cannot hold it, since the whole point is
    # that the row whose id it remembers has been deleted.
    #
    # `store/db.py` keeps it in the `meta` table that has existed since D88 and
    # `store/session.py` reads it into the snapshot and writes it back inside the same
    # transaction as every table — so a crash cannot commit a box holding an id the counter
    # has forgotten, which is the one ordering that could hand the id out twice.
    #
    # ZERO IS "NOTHING ISSUED YET" and is the honest default for a memory-backed inventory
    # with no database under it. `next_box_id` never trusts it alone for that reason.
    box_ids_issued: int = 0
    # WHETHER EVERY PHOTOGRAPH IS AT THE CARD'S OWN NAME YET, as an ISO stamp or None
    # (`D183`). It is the gate on reading the legacy
    # `(box, index)` photograph address: while it is None `store/photos.find` still looks
    # there, so a resumable move of 4.45 GB can be interrupted without any screen going
    # dark, and once it is set the old address is NEVER consulted again — which is what
    # stops a migration-window fallback becoming a permanent second lookup.
    #
    # A STAMP RATHER THAN A BOOLEAN, because "when" is the question a person asks about a
    # move, and because `banchi cards photos` is the only writer: no session sets this,
    # so unlike `box_ids_issued` it travels one way only and `store/session.py` does not
    # write it back.
    photos_relocated: Optional[str] = None
    # READS THE COMMITTED `buried` HISTORY LINES. `store/session.py` binds it to the database. A
    # memory-backed inventory has none but the ones in its own `events`.
    read_buried: Callable[[], Sequence[dict]] = field(default=tuple, repr=False, compare=False)
    _committed_sales: Optional[Dict[str, List[Tuple[Optional[str], Optional[str]]]]] = field(
        default=None, init=False, repr=False, compare=False
    )

    def __post_init__(self) -> None:
        # A caller handing in a plain dict gets the same mapping the default gives.
        if not isinstance(self.cards, Rows):
            self.cards = Rows(Inventory.CARDS, objects=dict(self.cards))
        if not isinstance(self.boxes, Rows):
            self.boxes = Rows(Inventory.BOXES, objects=dict(self.boxes))
        if not isinstance(self.listings, Rows):
            self.listings = Rows(Inventory.LISTINGS, objects=dict(self.listings))

    # ------------------------------------------------------------------ (de)serialising

    @classmethod
    def parse(cls, payload: Optional[dict]) -> "Inventory":
        payload = payload or {}
        try:
            version = int(payload.get("version") or 1)
        except (TypeError, ValueError):
            version = 1

        cards: Dict[str, Card] = {}
        boxes: Dict[str, Box] = {}
        listings: Dict[str, Listing] = {}

        for key, record in (payload.get("boxes") or {}).items():
            known = {k: v for k, v in record.items() if k in Box.__annotations__}
            boxes[str(key)] = Box(**known)
        for key, record in (payload.get("listings") or {}).items():
            listings[str(key)] = Listing.from_record(record)

        for key, record in (payload.get("cards") or {}).items():
            known = {k: v for k, v in record.items() if k in Card.__annotations__}
            card = Card(**known)

            # MIGRATION v1 -> v2. A card wearing a listing stage becomes `identified` and
            # hands that stage to its SKU as a count. Runs only against a v1 payload, so a
            # v2 file carrying a stage on a card is left alone to fail `check_state` loudly
            # rather than being quietly repaired on every read.
            if version < VERSION and card.state in LEGACY_STATES:
                stage = card.state
                card.state = IDENTIFIED
                if card.sku:
                    entry = listings.get(card.sku)
                    if entry is None:
                        entry = Listing(sku=card.sku, condition=card.condition)
                        listings[card.sku] = entry
                    setattr(entry, stage, int(getattr(entry, stage)) + 1)
                    entry.at = entry.at or card.state_at
                    if stage == STAGED:
                        entry.staged_at = entry.staged_at or card.state_at
                    if stage == LIVE:
                        # A v1 `live` state was a reading taken when the card wore it.
                        entry.live_as_of = entry.live_as_of or card.state_at
            cards[key] = card

        # Every box a card names gets a registry entry, with NO declared layout — which is
        # what makes the migration label-preserving. `Position` renders an empty layout with
        # the default divider size, so a card that read `Box 1 · Section 3 · Card 3` before
        # this change reads exactly that after it.
        if version < VERSION:
            for card in cards.values():
                try:
                    number = _as_position_int(card.box, "box")
                except BadPosition:
                    continue
                boxes.setdefault(str(number), Box(box=number))

        try:
            issued = int(payload.get("box_ids_issued") or 0)
        except (TypeError, ValueError):
            issued = 0
        relocated = payload.get("photos_relocated")
        return cls(
            cards=Rows(cls.CARDS, objects=cards),
            boxes=Rows(cls.BOXES, objects=boxes),
            listings=Rows(cls.LISTINGS, objects=listings),
            box_ids_issued=max(0, issued),
            photos_relocated=str(relocated) if relocated else None,
        )

    def to_payload(self) -> dict:
        """The whole inventory as one JSON document — the legacy file's shape, kept as the
        wire shape of `GET /inventory` and as what a migration test compares. Loads every
        row, which is what a whole-store read costs."""
        return {
            "version": VERSION,
            # The counter travels with the document, so the legacy JSON shape — which is also
            # `GET /inventory`'s wire shape — round-trips a store without losing its place in
            # the id sequence. A payload written before the field reads 0, and `next_box_id`
            # recovers from that by taking the live maximum into account.
            "box_ids_issued": int(self.box_ids_issued or 0),
            "photos_relocated": self.photos_relocated,
            "cards": {key: asdict(card) for key, card in sorted(self.cards.items())},
            "boxes": {key: asdict(box) for key, box in sorted(self.boxes.items())},
            "listings": {
                key: asdict(entry) for key, entry in sorted(self.listings.items())
            },
        }

    # ------------------------------------------------------------------------- writing

    def next_index(self, box) -> int:
        """The index `allocate_capture` would assign next in `box`. DISPLAY ONLY.

        High-water mark: `1 + max(index in this box)`, counting every state. Not count+1,
        which agrees only while the set is dense and disagrees the moment a record is
        removed; not first-free, which contradicts D10 — sold cards leave permanent gaps,
        and the next captured card goes on the end of the stack because that is where the
        operator's hand puts it.

        An unparsable box or index stops the scan rather than being skipped. Skipping one
        would hide exactly the collision it is about to cause, since the record still owns
        its key.

        Never pass this value into a write. Reading it and then recording is two lock
        acquisitions with a network round trip between them, which is the lost update
        `store/__init__.py` spends a paragraph on; `allocate_capture` takes no index so
        that there is no parameter to pass it through.
        """
        box = _as_position_int(box, "box")
        fast = self.cards.high_water("idx", ("box", "idx"), box=box)
        if fast is not None:
            return fast + 1
        return self._next_index_walk(box)

    def _next_index_walk(self, box: int) -> int:
        """`next_index` by the walk: the answer for a write session that has loaded a card, and the refusal for a
        record that will not coerce. The indexed read above must equal this in every case."""
        highest = 0
        for _key, at in self._positions_in(box):
            highest = max(highest, at)
        return highest + 1

    def _positions_in(self, box: int) -> List[Tuple[str, int]]:
        """`(key, index)` of every record in `box`, refusing on any record that will not
        coerce — ANYWHERE in the store, which is the rule `next_index` has always had.

        Asked of the mapping as three indexed queries rather than a walk (D88): the rows
        whose `box` column is this box, plus the rows whose `box` or `idx` column is NULL —
        which is exactly the set of records `int()` refuses, since the columns are derived
        by the same coercion. A record that will not coerce is then LOADED so the refusal
        can name it with its raw value, as it always did; there are none in a healthy store,
        so the load is free. Nothing else in the box is built as an object.
        """
        out: List[Tuple[str, int]] = []
        seen = set()
        for key, (raw_box, raw_index) in self.cards.select(("box", "idx"), box=box):
            seen.add(key)
            if raw_box is None or raw_index is None:
                card = self.cards[key]
                _as_position_int(card.box, f"box of card {key}")
                _as_position_int(card.index, f"index of card {key}")
            out.append((key, int(raw_index)))
        for equals in ({"box": None}, {"idx": None}):
            for key, _ in self.cards.select(("box", "idx"), **equals):
                if key in seen:
                    continue
                seen.add(key)
                card = self.cards[key]
                _as_position_int(card.box, f"box of card {key}")
                _as_position_int(card.index, f"index of card {key}")
        return out

    def occupied_indices(self, box: int) -> Tuple[Tuple[int, Optional[str]], ...]:
        """`(index, game claim)` for every ON-HAND (non-terminal) record in `box`, ascending
        by index — D58's `occupied` input for a caller that needs `Position.slot`/`label`/
        `section`/`card`/`fraction` and NOTHING ELSE: no name, no photo path, no D58 neighbor
        walk. `_positions_in`'s own docstring is the precedent: two indexed columns read as
        three `select` queries, never a walk that hydrates a `Card` per row.

        `_Places.for_keys` (`server/capture_server.py`) is the one caller. An order's picks
        can span most of the store's boxes, and hydrating a full `Card` — JSON payload, name,
        photo fields — per row, for every record in every touched box, to answer a question
        that only needs an index and a state, is exactly the O(cards) cost D88 already fixed
        once for the capture allocator's high-water scan.

        THE GAME CLAIM TRAVELS RAW, UNINTERPRETED. Whether a record counts toward D58's
        occupied space at all depends on D24 too — a pooled (code-card) record has no slot
        and must not consume one in this count, exactly as `_Places._walk` already excludes
        it from `occupants` — but `store/` imports nothing from `pipeline/` (D63), so the
        registry's `located` flag cannot be resolved here. The caller, which already imports
        `pipeline.games`, applies that filter to the claim this method hands back verbatim.

        Refuses on the same records `_positions_in` refuses on — a box/idx column that will
        not coerce, anywhere in the store — for the same reason: `next_index`'s rule that an
        unparsable record stops the read rather than being silently skipped past.
        """
        box = _as_position_int(box, "box")
        live: List[Tuple[int, Optional[str]]] = []
        seen = set()
        for key, (raw_index, state, game) in self.cards.select(
            ("idx", "state", "game"), box=box
        ):
            seen.add(key)
            if raw_index is None:
                card = self.cards[key]
                _as_position_int(card.box, f"box of card {key}")
                _as_position_int(card.index, f"index of card {key}")
                raw_index = card.index
                state = card.state
                game = card.game
            if state not in TERMINAL_STATES:
                live.append((int(raw_index), game))
        for equals in ({"box": None}, {"idx": None}):
            for key, _ in self.cards.select(("box", "idx"), **equals):
                if key in seen:
                    continue
                seen.add(key)
                card = self.cards[key]
                _as_position_int(card.box, f"box of card {key}")
                _as_position_int(card.index, f"index of card {key}")
        live.sort(key=lambda row: row[0])
        return tuple(live)

    def departed_indices(self, box: int) -> Tuple[int, ...]:
        """The indices of `box`'s records that have left (`TERMINAL_STATES`), ascending, read
        off two indexed columns like `occupied_indices`. The one rule for "departed"."""
        box = _as_position_int(box, "box")
        gone: List[int] = []
        for key, (raw_index, state) in self.cards.select(("idx", "state"), box=box):
            if raw_index is None:
                card = self.cards[key]
                raw_index, state = card.index, card.state
            if state in TERMINAL_STATES:
                try:
                    gone.append(int(raw_index))
                except (TypeError, ValueError):
                    continue  # an unreadable index names no slot; `_walk` degrades the same way
        return tuple(sorted(gone))

    def walk_rows_in(self, box) -> List[Tuple[int, Optional[str], Optional[str], Optional[str]]]:
        """`(index, name, state, game claim)` for every record in `box`, ascending by index,
        refusing on the same records `records_in` refuses on.

        The neighbour walk (`_Places._walk`) reads these four and nothing else, and all four
        are indexed columns, so this is one column read where `records_in` builds a `Card`
        (a JSON parse) per row. The order is index order and not the box's order (D294): the
        caller sorts by `box_order`, which it already holds.
        """
        box = _as_position_int(box, "box")
        self._positions_in(box)  # the refusal, before anything is built
        out = [
            (int(raw_index), name, state, game)
            for _key, (raw_index, name, state, game) in self.cards.select(
                ("idx", "name", "state", "game"), box=box
            )
        ]
        out.sort(key=lambda row: row[0])
        return out

    def records_in(self, box) -> List[Tuple[int, str, Card]]:
        """`(index, key, card)` for every record in `box`, ascending, coerced the way
        `next_index` coerces and refusing the same way. What the box-scoped routes walk
        instead of the whole store (D88)."""
        box = _as_position_int(box, "box")
        self._positions_in(box)  # the refusal, before anything is built
        out = [
            (_as_position_int(card.index, f"index of card {card.key}"), card.key, card)
            for card in self.cards.where(box=box)
        ]
        # IN THE BOX'S ORDER (D294): by each card's own order key.
        out.sort(key=lambda row: (row[2].order_key, row[0]))
        return out

    def aimed_card(self, box, index, cid, *, or_left: bool = False) -> Card:
        """The card at `box`/`index`, only if it is the card `cid` names.

        THE ONE AIM CHECK for every write that names a card by its position: a position can
        come to hold another card (a mid-box delete, an undo then a capture, a reused box
        number), and `cid` is the one id that follows the card (D172). Call it inside the
        write's own lock, before the state refusals, so a stale screen is told the card
        changed. `or_left` is for the two undos, the move's and the capture's, and for the two
        moves, one card's and the ticked cards': there a move's tombstone (`moved:<cid>`) also
        names the card that left it, and all but the move's undo refuse it as moved. Every other
        write wants the `cid` on record, so a screen that drew the card before it moved is told
        the card changed.

        Raises `CidRequired`, `NoCardThere`, `CardUnnamed` or `CardChanged`.
        """
        if not isinstance(cid, str) or not cid:
            raise CidRequired(box, index)
        card = self.cards.get(position_key(box, index))
        if card is None:
            raise NoCardThere(box, index)
        if not card.cid:
            raise CardUnnamed(box, index)
        if card.cid != cid and not (
            or_left
            and card.cid.startswith(MOVED_CID_PREFIX)
            and card.cid[len(MOVED_CID_PREFIX):].split("@", 1)[0] == cid
        ):
            raise CardChanged(box, index)
        return card

    def aimed_cards(self, box, indices: Sequence[int], cids, *, or_left: bool = False) -> List[Card]:
        """`aimed_card` for a list of positions: `cids` holds one `cid` per index, in the
        same order. Every one must hold, so a refusal writes nothing."""
        if not isinstance(cids, list) or len(cids) != len(indices):
            raise CidRequired(box)
        return [self.aimed_card(box, index, cid, or_left=or_left) for index, cid in zip(indices, cids)]

    # ------------------------------------------------------------ the order key (D294)

    def box_order(self, box) -> BoxOrder:
        """Every record's order key in `box`, read off two indexed columns."""
        box = _as_position_int(box, "box")
        pairs = []
        for _key, (raw_index, raw_ord) in self.cards.select(("idx", "ord"), box=box):
            if raw_index is None:
                continue
            index = int(raw_index)
            pairs.append((index, as_order(raw_ord) if raw_ord is not None else index))
        return BoxOrder(tuple(sorted(pairs)))

    def next_key(self, box) -> float:
        """The key the next card captured into `box` takes: one past the highest, the back."""
        top = self.box_order(box).top
        return self._behind_empty_section(box, top, float(int(top) + 1))

    def _birth_key(self, box, index: int) -> float:
        """A new record's key: its own index in a box nothing was placed into, so such a box
        stays the identity; otherwise the back of the box."""
        order = self.box_order(box)
        if order.identity and all(int(i) < int(index) for i, _ in order.pairs):
            return self._behind_empty_section(box, order.top, float(index))
        return self._behind_empty_section(box, order.top, float(int(order.top) + 1))

    def _behind_empty_section(self, box, top: float, key: float) -> float:
        """`key`, or the last divider's key when that divider stands above every card
        (above `top`, the box's highest key).

        THE OWNER'S RULING, 2026-09-25: "Into the empty section (Recommended)". A box that
        ends with an empty section (S was pressed, and no card is behind it yet) takes its
        next captured or moved-in card INTO that section, behind the divider. Every capture
        and every move-in reads its key here, so one rule covers them all. Before this, a
        write that lowered the box's top key (a capture undo, a remove, a move of the last
        card forward) left the divider above the next card's key, and that card went into the
        section in front of it (the divider proof's F1).

        A HAND-TYPED DIVIDER PAST THE LAST CARD (`[1, 51]` on a five-card box) is the same
        layout, so the next capture goes into section 2 too, and S then refuses with
        `SectionEmpty`. So `open_section` can no longer meet a divider past the next card,
        and its `SectionAhead` refusal is deleted. D10 records it."""
        layout = self.sections_for(box)
        if layout and float(layout[-1]) > float(top):
            return float(layout[-1])
        return key

    def release_slot(self, box, key: float) -> List[Dict[str, str]]:
        """A delete took the record at order key `key`. Where that was the box's highest key, a
        divider right behind it now counts the freed place as one still to fill, so an empty last
        section would start one number past the next card. Each such divider comes down behind the
        new highest key.

        A divider farther out keeps its number. A planned divider stands past the next card. A
        card that went in behind one (`_behind_empty_section`) and is deleted gives the plan
        back as it was: no divider moves, one that `S` put behind that card too.

        Two dividers never share a key. Where two come to the next card, the one in front goes
        halfway down, and its section still starts at that card.

        Answers the dividers that moved, as `{"from": key, "to": key}`."""
        top = self.box_order(box).top
        if float(key) <= top:
            return []
        try:
            stored = [float(d) for d in self.sections_for(box)]
        except BadSections:
            return []  # a layout that will not read moves nothing
        back = float(int(top) + 1)
        # The card went in behind a planned divider, so nothing comes down onto or past the plan.
        if any(back < d <= float(key) for d in stored):
            return []
        out = [back if max(top + 1, float(key)) < d <= float(key) + 1 else d for d in stored]
        for at in range(len(out) - 2, -1, -1):
            if out[at] >= out[at + 1]:
                out[at] = (top + out[at + 1]) / 2
        moved = [
            {"from": divider_key(was), "to": divider_key(to)}
            for was, to in zip(stored, out)
            if was != to
        ]
        if moved:
            self.set_sections(box, out, freed=True)
        return moved

    # ---------------------------------------------- a section as a sub-box (subbox-capture)

    def dividers_of(self, box) -> List[float]:
        """The box's dividers as `layout_of` draws them, read off two indexed columns only.

        The front is `front_of_box`'s: the stored first divider, lowered to the lowest card
        key. A box with no declared dividers is one section, at 1 or at that lowest key.
        No `Card` is built, because a capture calls this inside the store lock."""
        lowest = min((float(k) for _, k in self.box_order(box).pairs), default=None)
        return [float(d) for d in front_of_box(self.sections_for(box), lowest)]

    def layout_token(self, box) -> str:
        """A short hash of the box's divider keys, in order (`docs/specs/subbox-capture.md` 1).

        THE OPUS REVIEW'S FIRST FINDING, 2026-09-26: a re-space gives every divider a new
        key, and an old key can then equal another section's new key. So a key alone can
        name the wrong section with no error. Every aim sends this token beside its key, and
        `section_ordinal` refuses a token that is not the box's now. Two equal tokens mean two
        equal divider lists, so a key names the same interval, and a re-space keeps each card
        in its section."""
        text = ",".join(divider_key(d) for d in self.dividers_of(box))
        return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]

    def section_ordinal(self, box, div, token) -> int:
        """The 1-based section whose divider key is `div`, or `SectionGone`.

        `token` is the `layout_token` the screen read beside `div`. A different token, or no
        token, is `SectionGone` before the key is read: the box changed after the screen
        read it, and the key may now name another section.

        `div` is the string `divider_key` writes, which `GET /boxes` sends as
        `sections_detail[].div`. The stored first divider also names section 1, because
        the front may be drawn lower than it is stored (`front_of_box`)."""
        if token != self.layout_token(box):
            raise SectionGone(
                f"The sections of {self.box_title(box)} changed after the screen read them. "
                f"Read the box again and choose a section."
            )
        try:
            want = divider_key(div)
        except (TypeError, ValueError):
            raise SectionGone(f"{div!r} is not a divider key") from None
        for n, d in enumerate(self.dividers_of(box), 1):
            if divider_key(d) == want:
                return n
        stored = self.sections_for(box)
        if stored and divider_key(stored[0]) == want:
            return 1
        raise SectionGone(
            f"{self.box_title(box)} has no section at divider {want} now. Read the box again "
            f"and choose a section."
        )

    def section_tail_key(self, box, div, token, count: int = 1) -> Tuple[List[float], int, bool]:
        """The keys `count` cards filed at the tail of section `div` take, in order:
        `(keys, ordinal, last)`. One read of the box for the whole batch (the review's fourth
        finding): a whole-box move reads the tail once and steps each next key from the last.

        THE OWNER'S RULING, 2026-09-26: a picked section fills "kinda like a subbox". The
        card goes to the near end of its section, directly behind the next divider, and no
        other card or divider is written.

        - The last section: `next_key`, today's rule, F1's empty-section rule included.
        - An empty section: the divider's own key, as F1 gives the last section.
        - Otherwise `int(lo) + 1` while that is below the next divider. WHOLE NUMBERS FIRST,
          because `pipeline/join.py:Position` counts the unfilled slots before a planned
          divider as whole numbers: `[1, 51]` on 5 cards keeps section 2 at card 51 only if
          a capture into section 1 takes 6, not 5.0009765625.
        - Otherwise `lo + (hi - lo) / 1024`. A halving step, which `place` uses, reaches
          `KEY_EPSILON` after about 20 captures. This step gives about 7,000 at a gap of 1.
          Below `KEY_EPSILON` the box is re-spaced once, and the key is read again.

        `lo` is the highest key of any record in the section, a departed one too, so no two
        records share a key. Each next key is the same rule over the key before it. Raises
        `SectionGone` for a token or a key that is not the box's now."""
        box = _as_position_int(box, "box")
        ordinal = self.section_ordinal(box, div, token)
        for _ in range(2):
            divs = self.dividers_of(box)
            last = ordinal >= len(divs)
            hi = float("inf") if last else divs[ordinal]
            if last:
                out = [self.next_key(box)]
            else:
                floor = divs[ordinal - 1]
                keys = [float(k) for _, k in self.box_order(box).pairs if floor <= float(k) < hi]
                out = [] if keys else [floor]
            lo = out[-1] if out else max(keys)
            while len(out) < count:
                if int(lo) + 1 < hi:
                    lo = float(int(lo) + 1)
                elif (hi - lo) / 1024 >= KEY_EPSILON:
                    lo = lo + (hi - lo) / 1024
                else:
                    break
                out.append(lo)
            if len(out) >= count:
                return out[:count], ordinal, last
            self._respace(box)
        raise BadSections("The gap stayed too narrow after the box was re-spaced")

    def section_div_of(self, box, key) -> str:
        """The divider key of the section a card with order key `key` stands in."""
        divs = self.dividers_of(box)
        return divider_key(divs[max(0, bisect.bisect_right(divs, float(key)) - 1)])

    def _on_hand(self, box, index) -> bool:
        card = self.cards.get(position_key(box, index))
        return card is not None and is_on_hand(card)

    def layout_of(self, box, exclude: Sequence[int] = ()) -> List[Dict[str, object]]:
        """The box as sections: `{"div": key, "name": str|None, "slots": [index...]}`, in
        order. A slot is every record, departed ones too. `exclude` leaves those records out
        (the cards a placement is moving). An undeclared box holding cards is one section."""
        entry = self.box(box)
        names = dict(entry.section_names) if entry is not None else {}
        skip = {int(i) for i in exclude}
        # Off the two indexed columns `box_order` reads; no `Card` is built.
        records = sorted(
            (float(key), index)
            for index, key in self.box_order(box).pairs
            if index not in skip
        )
        dividers = [float(d) for d in (entry.layout() if entry is not None else ())]
        if dividers or records:
            dividers = [float(d) for d in front_of_box(dividers, records[0][0] if records else None)]
        sections = [{"div": d, "name": names.get(divider_key(d)), "slots": []} for d in dividers]
        for key, index in records:
            at = max(0, bisect.bisect_right(dividers, key) - 1)
            sections[at]["slots"].append(index)
        return sections

    def _key_of(self, box, index) -> float:
        return float(self.cards[position_key(box, index)].order_key)

    def _write_layout(self, box, sections: Sequence[Dict[str, object]]) -> None:
        entry = self.ensure_box(box)
        layout = [as_order(sec["div"]) for sec in sections]
        check_sections(layout)
        entry.sections = layout
        entry.section_names = {
            divider_key(sec["div"]): str(sec["name"]) for sec in sections if sec.get("name")
        }

    def _respace(self, box) -> None:
        """Give every card in `box` a whole-number key again, in the order it stands, and
        every divider the key of its first card. The one write that touches cards a
        placement did not move, and only when a gap has been split too fine (`KEY_EPSILON`)."""
        sections = self.layout_of(box)
        at = 0
        for sec in sections:
            at += 1
            sec["div"] = at
            for n, index in enumerate(sec["slots"]):
                if n:
                    at += 1
                self.cards[position_key(box, index)].order = float(at)
        if sections:
            sections[0]["div"] = min(1, sections[0]["div"])
        self._write_layout(box, sections)
        self._log("box_respaced", None, box=int(box))

    def place(
        self,
        box,
        items: Sequence[Tuple[str, object]],
        target: Tuple[str, Optional[int]],
    ) -> List[int]:
        """Place arriving cards, and the dividers that travel with them, into `box` (D264).

        `items` is what arrives, in order: `("div", name)` for a section's divider and
        `("card", index)` for a record ALREADY IN `box` (a card moved in, or one moving
        within the box). `target` is the gap:

          ("before", j)       in front of section j's divider, so between two sections
          ("end", None)       after the last card in the box, before any empty section after it
          ("card", index)     in front of that card, inside its section
          ("section_end", j)  after the last card of section j, inside it

        ONLY THE ARRIVING CARDS TAKE NEW KEYS, each one between its new neighbours' keys, so
        no other card in the box is written. The dividers are rewritten on the box record.
        Returns the ordinals the arriving dividers now have. Raises `BadSections` for a gap
        the box does not have.
        """
        for _ in range(2):
            placed = self._try_place(box, items, target)
            if placed is not None:
                return placed
            self._respace(box)
        raise BadSections("The gap stayed too narrow after the box was re-spaced")

    def _try_place(self, box, items, target) -> Optional[List[int]]:
        arriving = [int(v) for kind, v in items if kind == "card"]
        sections = self.layout_of(box, exclude=arriving)
        kind, at = target
        key = lambda i: self._key_of(box, i)  # noqa: E731
        slots_below = lambda v: [key(i) for sec in sections for i in sec["slots"] if key(i) < v]  # noqa: E731
        divs_below = lambda v: [float(sec["div"]) for sec in sections if float(sec["div"]) < v]  # noqa: E731
        insert_at = len(sections)
        take_div: Optional[int] = None
        if kind == "before" and not any(what == "div" for what, _ in items):
            raise BadSections("Cards without a divider go in front of a card or at a section's end")
        if kind == "end":
            last = max((n for n, sec in enumerate(sections) if sec["slots"]), default=-1)
            if last + 1 < len(sections):
                kind, at = "before", last + 2
            else:
                lo = max([key(i) for sec in sections for i in sec["slots"]] + [0.0])
                if sections:
                    lo = max(lo, float(sections[-1]["div"]))
                hi = None
        if kind == "before":
            if not (at is not None and 1 <= at <= len(sections)):
                raise BadSections(f"There is no section {at} to put them in front of")
            div = float(sections[at - 1]["div"])
            lo = max(slots_below(div) + divs_below(div) + [0.0])
            hi = div
            insert_at = at - 1
        elif kind == "section_end":
            if not (at is not None and 1 <= at <= len(sections)):
                raise BadSections(f"There is no section {at}")
            sec = sections[at - 1]
            lo = max([key(i) for i in sec["slots"]] + [float(sec["div"])])
            hi = float(sections[at]["div"]) if at < len(sections) else None
            insert_at = at
        elif kind == "card":
            owner = next((n for n, sec in enumerate(sections) if int(at) in sec["slots"]), None)
            if owner is None:
                raise BadSections("That card is not in this box, or it is moving")
            mine = key(int(at))
            hi = mine
            div = float(sections[owner]["div"])
            if div >= mine:
                lo = max(slots_below(div) + divs_below(div) + [0.0])
                take_div = owner
            else:
                lo = max([key(i) for i in sections[owner]["slots"] if key(i) < mine] + [div])
            insert_at = owner + 1
        elif kind != "end":
            raise BadSections(f"{kind!r} is not a gap")

        # One position per card, and one per divider that no card stands behind.
        positions: List[Tuple[str, object]] = []
        for n, (what, value) in enumerate(items):
            if what == "card":
                positions.append(("card", value))
            elif n + 1 >= len(items) or items[n + 1][0] == "div":
                positions.append(("empty", value))
        count = len(positions)
        if hi is None:
            base = float(int(lo) + 1)
            keys = [base + n for n in range(count)]
        else:
            step = (hi - lo) / (count + 1)
            if step < KEY_EPSILON:
                return None
            keys = [lo + step * (n + 1) for n in range(count)]

        new_sections: List[Dict[str, object]] = []
        at_pos = 0
        current: Optional[Dict[str, object]] = None
        for n, (what, value) in enumerate(items):
            if what == "div":
                current = {"div": None, "name": value, "slots": []}
                new_sections.append(current)
                if n + 1 >= len(items) or items[n + 1][0] == "div":
                    current["div"] = keys[at_pos]
                    at_pos += 1
                continue
            index = int(value)
            self.cards[position_key(box, index)].order = keys[at_pos]
            if current is not None and current["div"] is None:
                current["div"] = keys[at_pos]
            if current is not None:
                current["slots"].append(index)
            at_pos += 1
        if take_div is not None:
            sections[take_div]["div"] = keys[0]
        merged = sections[:insert_at] + new_sections + sections[insert_at:]
        self._write_layout(box, merged)
        return [merged.index(sec) + 1 for sec in new_sections]

    def drop_sections(self, box, ordinals: Sequence[int]) -> None:
        """Take sections' dividers and names out of `box` (their cards have left or are
        about to be placed). If the first section goes, the next divider moves to the front."""
        sections = self.layout_of(box)
        gone = {int(j) - 1 for j in ordinals}
        front = sections[0]["div"] if sections else 1
        kept = [sec for n, sec in enumerate(sections) if n not in gone]
        if kept and 0 in gone:
            kept[0]["div"] = front
        entry = self.ensure_box(box)
        if len(kept) <= 1 and not (kept and kept[0].get("name")):
            entry.sections = []
            entry.section_names = {}
            return
        self._write_layout(box, kept)

    def newest_captured(self) -> Iterator[Tuple[str, str, Optional[str]]]:
        """`(key, state, name)` of every captured card, newest first and one at a time, for
        Home's hero deck (D192/item 2). Column values only, no `Card` built, so the deck
        passes over unread and departed cards without loading them and stops when it has
        enough."""
        for key, (state, name) in self.cards.descending("captured_at", ("state", "name")):
            yield key, state, name

    def capture_history(self) -> List[Tuple[str, str, int, str]]:
        """`(key, captured_at, box, state)` of every captured card, newest first. Column
        values only, off the `captured_at` index, no `Card` built, for Home's history
        ribbon, which clusters sittings from the timestamps alone."""
        rows = self.cards.top("captured_at", len(self.cards), ("captured_at", "box", "state"))
        return [(key, stamp, int(box), state) for key, (stamp, box, state) in rows]

    def newest_sitting(self, gap_seconds: float) -> List[str]:
        """The keys of the newest sitting, oldest first (UN-2, D164).

        A sitting is the run of captures with no gap longer than `gap_seconds` between two
        of them, which is `app/src/storeHistory.ts:sittings`' rule. Read newest first off
        the `captured_at` index, in pages, so a 555-card sitting costs one or two indexed
        reads and never a walk of the store. A card with no `captured_at` has no place in
        time, so it is never in a sitting.
        """
        page = 256
        while True:
            rows = self.cards.top("captured_at", page, ("captured_at",))
            keys: List[str] = []
            previous: Optional[datetime] = None
            for key, (stamp,) in rows:
                at = parse_stamp(stamp)
                if at is None:
                    continue
                if previous is not None and (previous - at).total_seconds() > gap_seconds:
                    return list(reversed(keys))
                keys.append(key)
                previous = at
            if len(rows) < page:
                return list(reversed(keys))
            page *= 2

    def allocate_capture(
        self,
        box,
        *,
        capture_id: Optional[str] = None,
        cid: Optional[str] = None,
        section=None,
        layout_token: Optional[str] = None,
        **claims,
    ) -> Tuple[Card, bool]:
        """Assign the next index in `box` and record the card. Returns `(card, created)`.

        `**claims` IS THE PASS-THROUGH, BOUND TO `CAPTURE_CLAIM_FIELDS` RATHER THAN RESTATED.
        It used to be four named keyword arguments, which made this the second of the three
        places that wrote the same list out by hand — and the one where adding a claim looked
        most obviously complete while `record_capture` below quietly kept discarding it. The
        cost of `**` is that a caller loses the signature as documentation; the tuple and its
        import-time assertion are what pay for that, and a misspelled keyword refuses by name
        here instead of raising `TypeError` from a `Card` constructor two frames down.

        The one sanctioned way to create a capture. Call it inside
        `store.session.Store.write()` — the lock plus the re-read inside it are what make
        the high-water read and the record a single step.

        `created` is False only when `capture_id` replays a capture already recorded. That
        is the retry guard: a response lost between commit and client makes the app repost,
        and without it the retry burns a second index and leaves two records for one
        physical card. The lookup is a linear scan, which is correct at a few thousand
        cards and not worth an index; two cards sharing one id is a refusal rather than a
        guess at which was meant.

        On collision it raises instead of upserting. `record_capture` would take its
        existing-record branch and copy photo, set hint and recorded variant over the
        incumbent, returning it with no log and nothing reported — a physical card gone
        from inventory. That branch is right for a re-record and wrong for an allocation,
        so this path refuses to reach it.

        `section` IS A DIVIDER KEY (`docs/specs/subbox-capture.md`). The card is filed at the
        tail of that section (`section_tail_key`). It is resolved BEFORE the index is
        allocated and before the box is registered, so a key the box does not have
        (`SectionGone`) writes nothing. The last section, or no section, is today's capture
        exactly: `record_capture` gives the key, so a box nothing was placed into stays the
        identity.
        """
        box = _as_position_int(box, "box")

        # Before anything is allocated, so a misspelled claim burns no index — the same
        # ordering the sealed-box check below argues for.
        unknown = sorted(set(claims) - set(CAPTURE_CLAIM_FIELDS))
        if unknown:
            raise UnknownClaim(
                f"{', '.join(unknown)} is not something a capture can record. A capture records: {', '.join(CAPTURE_CLAIM_FIELDS)}."
            )

        if capture_id is not None:
            replay = self.card_by_capture_id(capture_id)
            if replay is not None:
                return replay, False

        order = None
        if section is not None:
            keys, _ordinal, last = self.section_tail_key(box, section, layout_token)
            order = None if last else keys[0]

        self.ensure_box(box)

        index = self.next_index(box)
        key = position_key(box, index)
        if key in self.cards:
            raise PositionOccupied(
                "That position already holds a card. Reload the box and try again."
            )

        # `cid` IS A KEYWORD BESIDE `capture_id` AND DELIBERATELY NOT A MEMBER OF
        # `CAPTURE_CLAIM_FIELDS` (D172). A claim survives a re-record and is settable by the
        # operator; the card's NAME is issued once, at the birth of the record, and a
        # re-record must neither invent it nor replace it. Passing it through the claims
        # would make it correctable from the capture screen, which is the one thing it must
        # never be.
        card = Card(box=box, index=index, capture_id=capture_id, cid=cid, order=order, **claims)
        return self.record_capture(card), True

    def card_by_capture_id(self, capture_id: str) -> Optional[Card]:
        """The card recorded under `capture_id`, or None. Refuses on a duplicate."""
        matches = self.cards.where(capture_id=capture_id)
        if len(matches) > 1:
            raise DuplicateCaptureId(
                f"{capture_id!r} is on {len(matches)} cards: "
                f"{', '.join(sorted(c.key for c in matches))}"
            )
        return matches[0] if matches else None

    def record_capture(self, card: Card) -> Card:
        """Upsert a captured card. An existing record keeps its state and its history."""
        existing = self.cards.get(card.key)
        if existing is None:
            # THE REFUSAL FOR A NAMELESS CARD LIVES HERE AND NOWHERE ELSE (D172, amended by
            # `docs/specs/stable-card-id.md` §0.6 hazard 2).
            #
            # THIS IS WHERE A CARD IS BORN, and it is the birth site every writer reaches —
            # `allocate_capture` above, and the one that does not go through it:
            # `cli/cmd_identify.py`, which is the seam this
            # class's own header calls "a seam to watch rather than a guarantee". A record
            # minted without a name would be a card the photograph store cannot address.
            #
            # AND IT IS DELIBERATELY NOT IN `_card_columns`, WHICH IS THE OBVIOUS PLACE.
            # That function is the single chokepoint every card row passes on its way to
            # SQLite, so a refusal there would cover every writer including ones nobody has
            # enumerated — and would be a 500 on `POST /capture` in the middle of a feeder
            # sitting, with the physical card already in the drawer and no record of it,
            # which renumbers every card behind it. `_ensure_schema`'s own docstring rejects
            # exactly that shape one layer up. A missing name HERE is a programming error in
            # a caller; a NULL that reaches disk anyway is healed by `store/db.py:_repair`.
            #
            # THE SHUTTER CANNOT REACH IT: `do_capture` hashes a blob already in RAM, so a
            # capture arrives named at zero extra I/O.
            if not card.cid:
                raise UnnamedCard(
                    f"{card.key} would be a new card with no photograph name. Save the photograph first, then record the card."
                )
            card.captured_at = card.captured_at or now()
            card.state = card.state or CAPTURED
            card.state_at = card.state_at or card.captured_at
            if card.order is None:
                card.order = self._birth_key(card.box, card.index)
            self.cards[card.key] = card
            self._log(CAPTURED, card.key, photo=card.photo, cid=card.cid)
            return card

        # THE TUPLE, NOT A LITERAL LIST OF THREE NAMES. This loop is where a claim added
        # everywhere else in the chain used to be discarded — on a re-record only, so it
        # worked until the operator corrected a card. `docs/debts/` named it.
        # AN EMPTY CLAIM CARRIES NO FURTHER THAN A MISSING ONE, and this line read
        # `if value is not None` until D3's amendment of 2026-08-23 made that unsafe.
        #
        # `None` has always meant "this record makes no such claim, leave the incumbent
        # alone". A SET-VALUED claim has a second spelling of the same thing — D3: "an empty
        # set is no claim at all, identical to the null this field has always allowed" — and
        # `[]` is not `None`, so under the old test an incoming empty claim would OVERWRITE a
        # real one. Unrecoverably: a later re-record carrying `None` does not carry, so
        # nothing puts the claim back. It could not happen while the finish was a string,
        # because `capture_server._variant_shape` mapped `""` to `None` before the store ever
        # saw it; it can happen now, and `rarity_claim` has carried the identical hole since
        # the day it shipped — saved only by the server normalising `cleaned or None` on the
        # way in, which is the store depending on a normalisation it does not enforce itself.
        #
        # Truthiness rather than a per-shape test, and it is exact rather than loose here:
        # every member of `CAPTURE_CLAIM_FIELDS` is a string, a list of strings, or None, so
        # there is no falsy value among them that is a claim. It is also the same rule
        # `server/capture_server.py:sidecar_payload` already applies on the way to the file
        # ("a hint or a toggle the operator did not set is omitted rather than written
        # null"), so the record and the sidecar now agree about what an empty claim means.
        for attribute in CAPTURE_CLAIM_FIELDS:
            value = getattr(card, attribute)
            if value:
                setattr(existing, attribute, value)
        return existing

    def record_identification(
        self,
        key: str,
        *,
        name: Optional[str],
        number: Optional[str],
        printed_total: Optional[str],
        confidence: Optional[str],
        run: Optional[str] = None,
        detected_finish: Optional[str] = None,
        read_disputes: Optional[bool] = None,
        set_code: Optional[str] = None,
        printed: Optional[dict] = None,
    ) -> None:
        """One identification. Writes the EVIDENCE (`read_name`, `read_number`,
        `read_printed_total`, `confidence`, `detected_finish`, `read_set_code`, `read_print`) unconditionally — an
        identification REPLACES the reading, it does not merge into it — and writes the
        IDENTITY (`name`, `number`, `printed_total`) only where nothing else is answering
        for it (docs/specs/identity-follows-sku.md §4.2: "On a card with no SKU the
        identity follows the read. On a SKU-bound card the identity stays, and the caller
        recomputes read_disputes").

        `card.identity_source != IDENTITY_SKU` COVERS EVERY CASE THAT KEEPS THE OLD
        BEHAVIOUR: a card that has never been bound (`None`, every card identified before
        lane 1), a held migration card (`IDENTITY_READ`, §7.3), and a card whose SKU fell
        out of the table (§3.2). In every one of those the identity fields ARE the read, so
        writing them here is not a second writer of the identity — it is the same writer
        `bind_sku` becomes the moment a binding exists, continuous rather than switched.

        `read_disputes` IS THE CALLER'S ANSWER, `bind_sku`'s own reason (§4.1):
        `pipeline/join.name_disputes` needs `pipeline/games`, and `store/` imports neither
        (D63). `None` (the default) leaves the stored flag exactly as it was — a caller
        that has not computed a fresh answer must not overwrite a real one with a stale
        `False`.
        """
        card = self.cards.get(key)
        if card is None:
            return
        card.read_name = name
        card.read_number = number
        card.read_printed_total = printed_total
        card.confidence = confidence
        # WRITTEN UNCONDITIONALLY, LIKE THE THREE ABOVE. An identification REPLACES the
        # reading; it does not merge into it. A caller that read no finish (a code card,
        # whose profile is not asked for one) means "this reading detected none", and
        # keeping the previous reading's answer here would be the stale-across-readings
        # defect this field was added to remove. Defaulted so `codes/scan.py` says that by
        # saying nothing.
        card.detected_finish = detected_finish
        card.read_set_code = set_code
        card.read_print = printed
        if card.identity_source != IDENTITY_SKU:
            card.name = name
            card.number = number
            card.printed_total = printed_total
        if read_disputes is not None:
            card.read_disputes = bool(read_disputes)
        card.run = run or card.run
        if card.state == CAPTURED:
            self.set_state(key, IDENTIFIED, run=run)

    def set_state(
        self,
        key: str,
        state: str,
        *,
        run: Optional[str] = None,
    ) -> bool:
        """Move one card to a new state. Returns False if this position has no record.

        The return value is not decoration. A silent no-op on an unknown position is v1
        bug #5's exact shape — a transition that appears to happen, is reported as having
        happened, and did not — so callers check it and report the gap rather than
        assuming the write landed.

        TAKES NO IDENTITY FIELD (`docs/specs/identity-follows-sku.md` §11's Lane 1 "done
        when" line, now true). Until this commit it also took `sku`, `condition`,
        `set_name`, `rarity` and `name`, flagged as a deviation because two callers still
        used them: `cli/cmd_emit.py` had already moved off before this commit (both of its
        own `set_state` calls pass only `run=`), and the remaining callers were 24 test
        fixtures under `harness/tests/`, none of them product code. Every one now calls
        `bind_sku` or `hold_sku` instead, or writes the field directly on the `Card` where
        neither can build the exact state a fixture needed (`harness/` sits outside the
        `identity writers` row's own scope, so a direct write there is not the back door
        this rule forbids under `server/`, `store/`, `pipeline/`, `cli/`, `codes/` or
        `scripts/`). `set_state` is no longer in `IDENTITY_WRITERS`.
        """
        check_state(state)
        card = self.cards.get(key)
        if card is None:
            return False
        card.state = state
        card.state_at = now()
        if run is not None:
            card.run = run
        self._log(state, key, sku=card.sku, run=card.run)
        return True

    def bind_sku(
        self,
        key: str,
        sku: str,
        *,
        bound_by: str,
        skus: "Skus",
        number_strategy: str,
        expected_product_line: Optional[str] = None,
        read_disputes: bool = False,
        event: str = "sku_bound",
        at: Optional[str] = None,
    ) -> Optional[Card]:
        """THE ONE WRITER (docs/specs/identity-follows-sku.md §4.1): the only code that
        sets `sku` together with the identity fields (`name`, `number`, `printed_total`,
        `rarity`, `set_name`, `condition`) and the binding bookkeeping (`bound_by`,
        `bound_at`, `identity_source`). Returns the updated card, or `None` if `key` names
        no record — `record_identification`'s own silent no-op, since every real caller in
        §4.2's table already holds a card it captured or is reviewing.

        REFUSES `SkuUnknown`/`GameMismatch` AND WRITES NOTHING ON EITHER (§3.2, §3.3) — the
        card, the history and `skus` are all untouched, checked before any assignment below.

        READS THE SKU'S ROW FROM `skus` (§3.2), NEVER FROM AN EXPORT FILE. `skus` is the
        caller's own `Snapshot.skus` (`store/skus.py`) — a parameter, not something this
        class holds, because `Inventory` and `Skus` are SIBLINGS on `Snapshot`
        (`store/session.py`), not parent and child.

        `number`/`printed_total` ARE DERIVED HERE, OFF `row.number` ALONE, THROUGH
        `store/numbers.catalog_number_fields(number_strategy, row.number)` — NEVER FROM A
        CALLER-SUPPLIED PAIR (review finding, identity-follows-sku.md lane 1, 2026-09-24: a
        first pass took `number`/`printed_total` as parameters, and a caller could then
        hand this method any pair at all, including one the SKU row itself disagreed with
        — `bind_sku(..., number="999", printed_total="999")` on a row whose `Number` cell
        is `024/132`, accepted, the one field "the SKU owns identity" most needed to
        protect). `number_strategy` is the caller's answer instead — `games.get(game)
        ["join_key"]`, resolved by `pipeline/games.py`, which `store/` may not import
        (D63) — and this method is what turns THAT plus the row's own cell into the pair a
        card stores; a caller can no longer make it write a number the row does not own,
        because there is no longer a parameter through which to hand one in.
        `read_disputes` stays a caller-supplied answer, for the same reason it always was
        (§4.1: "the dispute test runs in the caller, and bind_sku takes its answer") —
        `pipeline/join.name_disputes` needs `pipeline/games` too, and unlike the number it
        has no row of its own to be derived FROM.

        `expected_product_line` IS THE CALLER'S RESOLUTION OF `games.get(card.game)
        ["product_line"]` (see `GameMismatch`'s own docstring for why `store/` cannot
        resolve it itself). A falsy value makes no claim and this can never refuse on it.

        THE NAME IS COMPOSED HERE, because dropping a catalog row's trailing collector
        number (`Stufful - 111/132` -> `Stufful`, §3.3) needs nothing `pipeline/` owns —
        `store/numbers.strip_name_suffix` is the leaf that does it.

        `condition` MOVES GROUPS BUT STAYS ONE FIELD (§3.1): `card.condition`, written here
        instead of through `set_state`'s `condition=` parameter, exactly as `name`/`number`/
        `printed_total`/`rarity`/`set_name` do.

        THE HISTORY EVENT NAMES THE PREVIOUS BINDING (§8.3: "a line records the previous
        binding (sku, bound_by)") IN `restores_to`, so `unbind_sku` below has something to
        read back — `{"sku": None, "bound_by": None}` on a card's first ever binding, which
        is itself the answer "there was no previous binding" rather than a missing key.
        `event` lets a caller name a more specific line where the spec does (§8.1's own
        `identity_confirmed` for the confirm press); every other caller leaves it as
        `sku_bound`.

        `at` OVERRIDES `now()` FOR `bound_at` ALONE — every other write in this class still
        stamps the moment it runs (`state_at`, `bound_at`'s own default). The one caller that
        needs this is `scripts/demo-seed.py`: `bind_sku` is called ~90 times per `make demo`
        run and a real `now()` there would put a different `bound_at` in every rebuild,
        against this repo's own rule that an unchanged tree rebuilds byte-identically
        (`SEED`/`NOW` in that file). `None` (the default, every other caller) keeps `now()`.
        """
        check_bound_by(bound_by)
        card = self.cards.get(key)
        if card is None:
            return None
        row = skus.entries.get(str(sku))
        if row is None:
            raise SkuUnknown(
                f"{sku!r} is not in the SKU list yet. Fetch this game's export or the live export, then try again."
            )
        if expected_product_line and row.product_line != expected_product_line:
            raise GameMismatch(
                f"{sku!r} is a {row.product_line!r} SKU, and this card's game claims "
                f"{expected_product_line!r}"
            )
        number, printed_total = catalog_number_fields(number_strategy, row.number)
        restores_to = {"sku": card.sku, "bound_by": card.bound_by}
        card.sku = str(sku)
        card.name = strip_name_suffix(row.product_name)
        card.number = number
        card.printed_total = printed_total
        card.rarity = row.rarity
        card.set_name = row.set_name
        card.condition = row.condition
        card.bound_by = bound_by
        card.bound_at = now() if at is None else at
        card.identity_source = IDENTITY_SKU
        card.read_disputes = bool(read_disputes)
        self._log(
            event, key, sku=card.sku, bound_by=bound_by, run=card.run,
            restores_to=restores_to,
        )
        return card

    def keep_identity_as_read(self, key: str) -> None:
        """A card with no stored read reads as its identity, which a bind or an unbind replaces. Keep it
        as the read, or the next join finds no reading (`cli/resolve.py` `card_reading`)."""
        card = self.cards.get(key)
        if card is None or card.read_name is not None or not (card.name or card.number):
            return
        self.record_identification(
            key,
            name=card.name or "",
            number=card.number,
            printed_total=card.printed_total,
            confidence=card.confidence,
            detected_finish=card.detected_finish,
            set_code=card.read_set_code,
            printed=card.read_print,
        )

    def unbind_sku(
        self,
        key: str,
        *,
        skus: "Skus",
        sku: Optional[str],
        bound_by: Optional[str],
        number_strategy: Optional[str] = None,
        expected_product_line: Optional[str] = None,
        read_disputes: bool = False,
        event: str = "sku_unbound",
        at: Optional[str] = None,
    ) -> Optional[Card]:
        """`bind_sku`'s companion, for an undo (§4.1). Takes the `(sku, bound_by)` pair a
        `bind_sku` history line's own `restores_to` recorded and restores THAT binding —
        or, when `sku` is falsy, restores "no binding at all", the state before any
        `bind_sku` ever ran.

        `at` IS `bind_sku`'s OWN ESCAPE HATCH, CARRIED HERE FOR THE SAME REASON: `None` (the
        default) stamps `now()`; a caller that needs a reproducible `bound_at` — none does
        today, `scripts/demo-seed.py` never calls this — passes one.

        DERIVES THE IDENTITY AGAIN FROM `skus` RATHER THAN TRUSTING STORED FIELDS A LINE
        MAY CARRY (§8.3: "A line written before the change still carries name, number,
        rarity and set_name... unbind_sku ignores them and derives the identity again from
        the SKU table"). When `sku` is given this is genuinely a second `bind_sku`-shaped
        write — same refusals, same lookup, same composer — because the table never
        deletes a row (§3.2) but a card's OWN game claim could still disagree with it, and
        an undo is not exempt from the check that protects every other bind.

        `sku` FALSY: the card had no binding before (its first ever `bind_sku`, or a card
        that was never bound at all). This clears back to `identity_source = IDENTITY_READ`
        and the identity fields become whatever `read_*` already holds (§3.1: "read: ...
        the identity fields equal the evidence fields") — never a fabricated identity, and
        never a refusal, because there is no SKU to look up.

        `bound_at` IS RESTAMPED `now()` ON EITHER BRANCH, NEVER RESTORED VERBATIM: a
        restore is itself an act happening now, not a trip back to the moment the original
        bind wrote — `retire`/`set_state`/every other writer in this class stamps `now()`
        on write for the same reason. A caller proving an exact round trip therefore
        compares every OTHER field; `bound_at` is expected to differ, and later.
        """
        card = self.cards.get(key)
        if card is None:
            return None
        if sku:
            if number_strategy is None:
                raise ValueError(
                    "unbind_sku(sku=...) needs number_strategy to re-derive the number "
                    "off the row's own cell — the same requirement bind_sku makes"
                )
            check_bound_by(bound_by)
            row = skus.entries.get(str(sku))
            if row is None:
                raise SkuUnknown(
                    f"{sku!r} is not in the SKU list yet. Fetch this game's export or the live export, then try again."
                )
            if expected_product_line and row.product_line != expected_product_line:
                raise GameMismatch(
                    f"{sku!r} is a {row.product_line!r} SKU, and this card's game claims "
                    f"{expected_product_line!r}"
                )
            number, printed_total = catalog_number_fields(number_strategy, row.number)
            card.sku = str(sku)
            card.name = strip_name_suffix(row.product_name)
            card.number = number
            card.printed_total = printed_total
            card.rarity = row.rarity
            card.set_name = row.set_name
            card.condition = row.condition
            card.bound_by = bound_by
            card.identity_source = IDENTITY_SKU
            card.read_disputes = bool(read_disputes)
        else:
            card.sku = None
            card.condition = None
            card.set_name = None
            card.rarity = None
            card.name = card.read_name
            card.number = card.read_number
            card.printed_total = card.read_printed_total
            card.bound_by = None
            card.identity_source = IDENTITY_READ
            card.read_disputes = False
        card.bound_at = now() if at is None else at
        self._log(event, key, sku=card.sku, bound_by=card.bound_by, run=card.run)
        return card

    # identity-follows-sku.md §8, lane 3a review round: UNDO MUST BE EXACT (D28,
    # docs/specs/undo.md). `bind_sku`/`unbind_sku` above are two of the writers that CHOOSE an
    # identity (`hold_sku` below is the third); this is what a reversal restores one back TO,
    # and it is the fourth and last writer of these eleven fields — every server-side
    # reversal of a `bind_sku` write (`_reverse_answer`, `_reverse_correction`,
    # `_reverse_confirm`) calls `restore_identity` and sets none of them itself.
    #
    # ALIASED TO THE MODULE-LEVEL `IDENTITY_FIELDS` rather than a second literal tuple —
    # `make docs-audit`'s `identity writers` row reads that constant, never a copy of it, and
    # a class attribute a caller writes as `Inventory.IDENTITY_SNAPSHOT_FIELDS` still resolves
    # to the exact same tuple object.
    IDENTITY_SNAPSHOT_FIELDS = IDENTITY_FIELDS

    def identity_snapshot(self, key: str) -> Optional[Dict[str, object]]:
        """Every field `restore_identity` below can put back, read off `key`'s card RIGHT
        NOW — the pair with that method, and the one a caller takes BEFORE a forward write
        overwrites the card, so `restores_to` on the write's own history line is a full,
        exact "how to undo this" rather than the four or seven fields the pre-lane-3a-review
        routes used to remember by hand. `None` for a position with no card, `bind_sku`'s
        own convention.
        """
        card = self.cards.get(key)
        if card is None:
            return None
        return {field: getattr(card, field) for field in self.IDENTITY_SNAPSHOT_FIELDS}

    def restore_identity(
        self, key: str, snapshot: Mapping[str, object], *, event: str, **extra
    ) -> Optional[Card]:
        """Put a card's identity AND its binding bookkeeping back exactly as one earlier
        `identity_snapshot()` recorded it — D28's standing rule, "undo must be exact",
        applied to every field `bind_sku`/`unbind_sku` can touch: `sku`, `condition`,
        `name`, `number`, `printed_total`, `set_name`, `rarity`, and now `identity_source`,
        `bound_by`, `bound_at`, `read_disputes` too, none of which any reversal restored
        before this review round — an undo that put the right SKU back while leaving
        `bound_by` naming the write it had just undone was not exact, it only looked it.

        A KEY ABSENT FROM `snapshot` MEANS "LEAVE THAT FIELD AS IT IS", NEVER A NULL CLAIM —
        `do_correct_answer`'s own precedent (§4.2's amendment on review, "a missing key is
        not a null claim"), generalised from `number`/`printed_total` alone to all eleven
        fields: an event line written by a server that predates this method (the three real
        `sku_corrected` lines on the owner's store, and every fixture built to look like
        one) carries only the handful of fields ITS OWN route touched, and restoring the
        rest to `None` would erase values that write was never responsible for losing. A
        caller that means to CLEAR a field puts an explicit `None` in `snapshot` for it,
        which this reads exactly like any other present value.

        NO SKU LOOKUP AND NO REFUSAL, unlike `bind_sku` — the value going back onto the
        card is a fact this card held a moment ago, not a fresh choice being validated
        against `skus`. `event`/`**extra` are the SAME shape `Inventory._log` has always
        taken, so the one route-specific history line each reversal needs (`unanswered`,
        `sku_correction_undone`, `identity_confirm_undone`, carrying whatever extra fields
        that reversal's own contract promises — `withdrew`, `restored`, `reclaimed`,
        `queues`) is written HERE, in the one place all three fields it undoes are also
        written, rather than the route logging a second time.

        `bound_at` IS THE ONE FIELD NEVER RESTORED VERBATIM, whatever `snapshot` says —
        `unbind_sku`'s own established rule, restated rather than a second one invented:
        "a restore is itself an act happening now, not a trip back to the moment the
        original bind wrote." It is always re-stamped `now()`. A caller proving an exact
        round trip therefore compares every OTHER field; `bound_at` is expected to differ,
        and later.
        """
        card = self.cards.get(key)
        if card is None:
            return None
        for attr in self.IDENTITY_SNAPSHOT_FIELDS:
            if attr == "bound_at":
                # `bound_at` IS THE ONE EXCEPTION, and it is `unbind_sku`'s own precedent
                # (that method's docstring, verbatim): "a restore is itself an act
                # happening now, not a trip back to the moment the original bind wrote".
                # Skipped in the verbatim-copy loop and re-stamped unconditionally below,
                # whether or not `snapshot` even carries the key.
                continue
            if attr in snapshot:
                setattr(card, attr, snapshot[attr])
        card.bound_at = now()
        self._log(event, key, sku=card.sku, bound_by=card.bound_by, run=card.run, **extra)
        return card

    def hold_sku(
        self,
        key: str,
        sku: Optional[str] = None,
        *,
        skus: Optional["Skus"] = None,
        expected_product_line: Optional[str] = None,
        read_disputes: Optional[bool] = None,
        event: str = "sku_held",
        at: Optional[str] = None,
    ) -> Optional[Card]:
        """THE FOURTH WRITER (docs/specs/identity-follows-sku.md §4.1, §4.3, lane 7): "the
        SKU is known, the card's own read disputes it" — `bind_sku`'s SIBLING for the one
        case that method refuses rather than binds (§4.1: "a join caller refuses to bind a
        card whose read disputes the row"). Two callers route through this now instead of
        writing `card.sku`/`card.identity_source` directly: `scripts/demo-seed.py`'s
        disputed fixture card, and `cli/cmd_cards.py`'s migration HELD class (§7.3).

        NEVER DERIVES THE IDENTITY FROM `skus`, UNLIKE `bind_sku` — holding means the row is
        NOT trusted yet, so `name`/`number`/`printed_total`/`rarity`/`set_name`/`condition`
        are left exactly as they are (§3.1's `read` branch: they already equal the evidence
        fields, because nothing but `record_identification` has ever written them for a card
        that reaches here). Only `sku` (when given), `identity_source`, `read_disputes`
        (when given) and `bound_at` move.

        `sku=None` COVERS TWO DIFFERENT CASES, BOTH "SKIP THE LOOKUP, LEAVE `card.sku`
        EXACTLY AS IT IS" — the field is never cleared, whatever it already holds. ONE: THE
        SKU IS NOT KNOWN AT ALL — `scripts/demo-seed.py`'s own call, for its fixture's
        `other` pool, a card whose read never resolved to any row in `skus`. `card.sku` is
        `None` going in and stays `None` coming out; there was never anything to hold. TWO:
        THE SKU IS KNOWN, JUST NOT OFFERED HERE — `cli/cmd_cards.py`'s migration HELD class
        (§7.3): the card already carries the SKU it is disputing, bound by an earlier writer
        or by a pre-lane-7 direct assignment, and this call's job is only to correct
        `identity_source`, not to re-decide the SKU. `sku` GIVEN (demo-seed's OTHER call,
        for its `priceable` pool's disputed rows) IS CHECKED AGAINST `skus` — the same
        `SkuUnknown`/`GameMismatch` refusals `bind_sku` makes, because a hold is still a
        claim about a real listing, and `skus` is then required.

        `read_disputes=None` (the migration's own call) LEAVES THE FIELD EXACTLY AS IT IS —
        this writer's one departure from `bind_sku`'s always-set convention.
        `record_identification` already set it once for demo-seed's caller (the evidence
        write that ran before this one), and the migration has no fresh dispute test of its
        own to run here; the plan it is executing already classified the card. An explicit
        `True`/`False` sets it.

        `bound_by` IS NEVER TOUCHED — a hold is not a bind, and neither caller above has ever
        bound this card, so there is nothing to clear.

        `bound_at` IS RESTAMPED `now()` (or `at`, `bind_sku`'s own escape hatch, carried here
        so a caller with a fixed clock — `scripts/demo-seed.py`'s `SEED`/`NOW` — can keep one
        deterministic stamp across every writer it calls) — a hold is itself an act
        happening now, `unbind_sku`'s own established rule, restated rather than a second one
        invented.
        """
        card = self.cards.get(key)
        if card is None:
            return None
        if sku:
            if skus is None:
                raise ValueError(
                    "hold_sku(sku=...) needs skus (store/skus.py's Skus) to check the row "
                    "exists — the same requirement bind_sku makes"
                )
            row = skus.entries.get(str(sku))
            if row is None:
                raise SkuUnknown(
                    f"{sku!r} is not in the SKU list yet. Fetch this game's export or the live export, then try again."
                )
            if expected_product_line and row.product_line != expected_product_line:
                raise GameMismatch(
                    f"{sku!r} is a {row.product_line!r} SKU, and this card's game claims "
                    f"{expected_product_line!r}"
                )
            card.sku = str(sku)
        card.identity_source = IDENTITY_READ
        if read_disputes is not None:
            card.read_disputes = bool(read_disputes)
        card.bound_at = now() if at is None else at
        self._log(event, key, sku=card.sku, bound_by=card.bound_by, run=card.run)
        return card

    def retire(self, key: str, reason: str) -> bool:
        """Move one card to `retired`, carrying why it left. False if the position is empty.

        `set_state` with the reason attached, and ONE method rather than a `set_state` call
        plus a field assignment at every call site, because the two must not come apart: a
        `retired` state with no reason answers none of the questions the state exists for,
        and a reason on a card in any other state reads as a fifth state nothing defines.
        The history line carries the reason for the same one-or-neither argument — it is the
        only record of WHY once the retirement is later reversed and the field cleared (D26).

        The reason is validated here as well as at the route, because this module is the
        store's own boundary: a caller that bypassed the server must still be unable to
        write a reason outside the vocabulary.
        """
        check_retire_reason(reason)
        return self._retire(key, reason)

    def can_retire_empty_slot(self, key: str) -> bool:
        """True for a card whose photograph may be retired as an empty slot: `captured`, or `identified`
        with no name at all (an earlier paid run filed an empty slot that way, before the dark check
        existed) and no SKU. A card with a name, a SKU or any other state never is. Whether a PERSON
        answered the card lives in the review queue and the answer cache, which this store does not
        hold, so the caller (`cli/cmd_identify.py`'s `retires_as_empty_slot`) tests that."""
        card = self.cards.get(key)
        if card is None:
            return False
        if card.state == CAPTURED:
            return True
        named = card.name or card.number or card.read_name or card.read_number
        return card.state == IDENTIFIED and not named and card.sku is None

    def retire_empty_slot(self, key: str, *, p99: float, best_match: float, identify_run: str) -> bool:
        """Retire a card whose photograph shows an empty slot (see `can_retire_empty_slot`). False, and
        nothing written, for any card it refuses. The one caller is `cli/cmd_identify.py`, and `retire`
        refuses this reason, so no route or other caller can pass it. The history line carries what was
        measured, so a wrong retirement is found from the store record alone."""
        if not self.can_retire_empty_slot(key):
            return False
        card = self.cards[key]  # `cid` on the line: a position is reused, and a retirement taken back follows the card
        return self._retire(key, EMPTY_SLOT, p99=p99, best_match=best_match, identify_run=identify_run, cid=card.cid)

    def _retire(self, key: str, reason: str, **evidence) -> bool:
        card = self.cards.get(key)
        if card is None:
            return False
        card.retire_reason = reason
        card.state = RETIRED
        card.state_at = now()
        self._log(RETIRED, key, sku=card.sku, run=card.run, reason=reason, **evidence)
        return True

    def record_photo_reclaimed(self, key: str, *, sha256: str, size: int) -> bool:
        """Record that this card's photograph has been deleted on purpose (D89).

        The FILE is the route's to remove, inside the same lock; this writes the two facts
        the record keeps once it is gone — the digest of what was there and when it went —
        and the history line carrying both plus the bytes freed. One method rather than two
        assignments, for `retire`'s reason: a digest without a stamp, or a stamp without a
        digest, is a record nobody can read. False if the position holds no record.

        SOLD ONLY, and the store refuses the rest rather than leaving it to the route: a
        retired card's photograph is what lets the retirement be questioned (D26), a moved
        tombstone has none, and a card still on hand is a card whose photograph the pull
        preview shows. The route says the same in its own code first.
        """
        card = self.cards.get(key)
        if card is None:
            return False
        if card.state != SOLD:
            raise CardNotSold(f"{key} is {card.state}, and only a sold card's photograph is reclaimed")
        card.photo_sha256 = sha256
        card.photo_reclaimed_at = now()
        self._log(PHOTO_RECLAIMED, key, sku=card.sku, sha256=sha256, bytes=int(size))
        return True

    def move_card(
        self, key: str, to_box, *, slot: Optional[Tuple[int, float]] = None, one_card: bool = False
    ) -> Tuple[Card, Card]:
        """Move one card to a fresh index in another box. Returns `(tombstone, transplant)`.

        D83. A card leaving box A for box B is the same KIND of event as a sale or a
        retirement — the position at `key` becomes permanently vacant — and not the same
        kind of event as `do_remove_card`'s mid-box delete, which cascades every higher
        card down one slot. D58 already re-argued and rejected moving the stored index for
        exactly this class of change, building an entire rendering layer so stored indices
        can stay put forever while displayed ranks close up over gaps; this reuses that
        wall's third door rather than reopening it. Concretely: nothing here shifts a single
        OTHER card. `key` becomes a tombstone in place, and a full transplant is recorded at
        a freshly allocated index in `to_box` — the ordinary `next_index` mechanism, not a
        slide.

        A NAIVE IN-PLACE REKEY WOULD BE WRONG, and this is why the shape below is a copy
        rather than a mutation-and-reinsert. `next_index` is a raw high-water scan over
        EVERY card in a box regardless of state — that is exactly how D10/D26 guarantee an
        index is never reissued. Deleting `key` outright (rather than tombstoning it) would
        let a future `next_index(box A)` recompute downward if this card held the box's
        current high mark, and the next capture into A would silently reuse an index that
        used to belong to a different physical card — worse than the one case D10 already
        restricts index reuse to (an undo of the newest record, `captured` or `identified`).

        THE TOMBSTONE CLEARS `sku`, `condition`, `capture_id` AND `photo` — the sharpest
        correctness requirement here, not decoration. `copies_not_sold` (D59's per-SKU shelf
        cap) and `positions_for_sku` both filter on `sku` alone, with no state exclusion; a
        tombstone that kept its SKU would be counted alongside its own transplant forever,
        double-billing every cap and every copies-of-this-SKU list. `capture_id` is cleared
        for the same reason `card_by_capture_id` exists: two cards sharing one id raises
        `DuplicateCaptureId`, so the id lives on the transplant — the photograph, not the
        vacated slot, is what the id anchors. Descriptive fields (name, number, game,
        confidence, etc.) are LEFT on the tombstone, exactly as `retire()` leaves them, so a
        person looking at the old slot's history still sees what card used to be there.

        `photo` ON THE TRANSPLANT IS `None`, deliberately not carried over. The path is not
        knowable until the destination index is allocated — same reason `allocate_capture`
        never receives `photo` as a claim — so the caller (the one place that also moves the
        file on disk) sets it after this returns, inside the same write lock.

        THE UNDO IS `unmove_card` (UN-14), until either box changes. After that, the fix is
        an ordinary move back: this method again, in the other direction. That lands at a
        NEW index in the original box, and the tombstoned key is never reclaimed.

        `one_card` says the press moved this card and no other, so undoing this card undoes the
        whole press. The arrival line records it, and a press that moved more leaves it unset.

        Refuses `CardNotFound` if `key` holds no record, `CardDeparted` if it is already
        sold, retired, or moved (a card that left through one door cannot leave again
        through another — move the transplant instead).
        """
        to_box = _as_position_int(to_box, "to_box")
        card = self.cards.get(key)
        if card is None:
            raise CardNotFound(f"No card at {key!r}")
        if card.state in TERMINAL_STATES:
            where = f" to {card.moved_to}" if card.state == MOVED and card.moved_to else ""
            raise CardDeparted(f"{key} is already {card.state}{where}")

        self.ensure_box(to_box)

        # `slot` IS `(index, key)` ALLOCATED ONCE PER PRESS by a caller moving many cards
        # (`server/capture_server.py:_cross`, the R3 review): a scan of the destination per
        # card made a 500-card merge quadratic, about 3.8 s under the store lock.
        new_index, new_order = slot if slot is not None else (
            self.next_index(to_box), self.next_key(to_box)
        )
        new_key = position_key(to_box, new_index)
        if new_key in self.cards:
            raise PositionOccupied(
                "That position already holds a card. Reload the box and try again."
            )

        # AT THE BACK OF THE DESTINATION (D294): a later `place` gives it its real key.
        # `moved_from` tells a transplant from a capture (UN-14 review round).
        transplant = replace(
            card, box=to_box, index=new_index, photo=None, order=new_order, moved_from=key
        )
        self.cards[new_key] = transplant

        card.state = MOVED
        card.state_at = now()
        card.moved_to = new_key
        card.sku = None
        card.condition = None
        card.capture_id = None
        card.photo = None
        # A FIFTH THING THE TOMBSTONE GIVES UP, AND IT IS A PREFIX RATHER THAN A CLEAR
        # (D172). `replace(card, ...)` above already handed the transplant this card's name
        # — the name is the CARD's and the card is what moved — so leaving it on the
        # tombstone as well would put one value on two rows and fire `cards_cid`, which is
        # UNIQUE. It is NOT cleared to NULL, because a NULL cannot distinguish "no
        # photograph was found" from "this migration did not look" and because `_repair`
        # would then re-issue a name for a vacated slot. `moved:<name>` is shape 3: it says
        # whose slot this was and where the bytes went, and `photos.is_photo_cid` answers
        # False for it so nothing composes a path from it.
        #
        # AND NO FILE MOVES ANY MORE. Under the old layout the caller renamed the photograph
        # into the destination box's directory, because the filename WAS the address; the
        # photograph is filed under the card's name now, so a move is this field update and
        # nothing else.
        #
        # A CARD MOVED A SECOND TIME NEEDS A SECOND TOMBSTONE NAME (the box map, D264). The
        # first move left `moved:<name>` on its old slot. A second `moved:<name>` would fire
        # `cards_cid`'s UNIQUE index at the commit, so a card could move only once in its
        # life. So every tombstone written from now on is `moved:<name>@<its own key>`, which no
        # other row can hold. A tombstone already on disk keeps its plain form and reads as
        # before. NO QUERY DECIDES THE FORM: a lookup per card re-checked every row the
        # session had touched, which made a 500-card merge quadratic (the R3 review).
        # The move's undo (UN-14) reads both forms, so a card moved before this can
        # still be put back.
        card.cid = f"{MOVED_CID_PREFIX}{card.cid}@{key}" if card.cid else None

        self._log(MOVED, key, moved_to=new_key, run=card.run, cid=transplant.cid)
        # THE LAYOUT THE CARD ARRIVED IN, so its undo can ask whether a divider went in behind
        # it after the move (the review's third finding), not only whether one stands there.
        self._log(
            str(transplant.state), new_key, moved_from=key, run=transplant.run,
            sections=[as_order(v) for v in self.sections_for(to_box)],
            one_card=one_card or None,
        )
        return card, transplant

    def divider_put_behind(self, transplant: Card, sections_at_move) -> bool:
        """Was a divider put in behind a moved card after it arrived?

        Deleting the transplant would then leave a section that starts past the box's next
        index, so the next capture would land in the wrong section. KEYS AGAINST KEYS (D294):
        a divider is an order key, so it is compared with the transplant's order key, never its
        stored index. `sections_at_move`, the layout the move's own arrival line recorded, says
        which dividers were already there (the next section's, or an empty last section's).
        None has no answer, so any divider behind the card counts: the undo is lost, never
        guessed.
        """
        registered = self.boxes.get(str(transplant.box))
        behind = [
            float(start) for start in (registered.sections if registered is not None else [])
            if float(start) > float(transplant.order_key)
        ]
        if sections_at_move is not None:
            had = {float(v) for v in sections_at_move}
            behind = [start for start in behind if start not in had]
        return bool(behind)

    def unmove_card(self, key: str, sections_at_move=None) -> Tuple[Card, str]:
        """Undo `move_card`: the card goes back to `key`, and the transplant is deleted.

        UN-14 (`docs/specs/undo.md` section 11.3). Returns `(card, transplant key)`. The
        card at `key` becomes the transplant's record again, at its own index, so nothing
        else in either box moves (D58, D313). What changed on the transplant since the move
        comes back with it.

        THE TRANSPLANT MUST STILL BE THE NEWEST CARD IN ITS BOX. Deleting it then releases
        its index exactly as D10's undo releases the newest capture. The index belonged to
        this same card, so no other card's number is ever reused. Whether either box was
        built on since is the caller's question: it reads history, and this does not.

        Refuses `CardNotFound` if `key` holds no record or its transplant is gone, and
        `CardDeparted` if `key` is not a moved tombstone or the transplant is not the newest.
        """
        card = self.cards.get(key)
        if card is None:
            raise CardNotFound(f"No card at {key!r}")
        if card.state != MOVED or not card.moved_to:
            raise CardDeparted(f"{key} is {card.state}, not moved")
        new_key = str(card.moved_to)
        transplant = self.cards.get(new_key)
        if transplant is None:
            raise CardNotFound(f"The card moved from {key} is no longer at {new_key}")
        # THE SAME CARD, BY ITS NAME (D172), before anything is deleted. `moved_to` is a
        # key, and a key can hold another card: the demo seed's tombstone names a slot
        # another card holds. `move_card` put `moved:<name>` on the tombstone, so the two
        # names must agree, or this would delete a card that never moved.
        names = {f"{MOVED_CID_PREFIX}{transplant.cid}@{key}", f"{MOVED_CID_PREFIX}{transplant.cid}"}
        if not transplant.cid or card.cid not in names:
            raise CardNotFound(f"The card at {new_key} is not the one moved from {key}")
        if int(transplant.index) != self.next_index(transplant.box) - 1:
            raise CardDeparted(f"{new_key} is no longer the newest card in its box")
        if self.divider_put_behind(transplant, sections_at_move):
            raise CardDeparted(f"A divider was put in after {new_key}")

        # THE ORDER KEY COMES BACK FROM THE TOMBSTONE TOO (D294). The transplant holds the
        # new box's back position, and the old box sorts by `order`, so without this the card
        # would come home at its own index but stand at the wrong place in the walk.
        restored = replace(
            transplant, box=card.box, index=card.index, moved_to=None,
            moved_from=card.moved_from, order=card.order,
        )
        del self.cards[new_key]
        self.cards[key] = restored
        self._log(MOVE_UNDONE, new_key, moved_back_to=key, run=restored.run)
        self._log(str(restored.state), key, moved_back_from=new_key, run=restored.run)
        return restored, new_key

    def move_cards(self, keys: Sequence[str], to_box) -> List[Tuple[Card, Card]]:
        """Move several cards to fresh, contiguous indices in `to_box`, in the given order.

        D83. A thin loop over `move_card`, called inside one `store.session.Store.write()`
        by convention (not enforced here — this class has no lock of its own) so a whole
        section, split, or merge lands atomically rather than half-migrated on a crash.
        Order-preserving placement at the destination is not separate bookkeeping: each
        call consumes the next `next_index(to_box)` in turn, so cards handed in ascending
        source-index order land contiguously in that same order. Callers select `keys`
        from the box's live, on-hand rendering (D58) and skip anything already departed —
        there is nothing to move for a card that is already a permanent gap.
        """
        return [self.move_card(key, to_box) for key in keys]

    def _log(self, event: str, key: Optional[str], **extra) -> None:
        # `position` is dropped rather than written null for a box-level event: a box is not
        # at a position, and a null one would read as a card whose position went missing.
        record = {"at": now(), "event": event}
        if key is not None:
            record["position"] = key
        record.update({k: v for k, v in extra.items() if v is not None})
        self.events.append(record)

    # -------------------------------------------------------------- boxes and listings

    def box_title(self, number) -> str:
        """What a refusal calls this box: its stored name, or `Box <number>` without one.

        The box number stays inside the store (D259), and a refusal
        reaches a screen as a toast, so every message here names the box this way.
        `store/numbers.py:box_title` is the one fallback, shared with the place labels in
        `pipeline/join.py`. A card's whole place is `pipeline/join.py:said_place`, which the
        server's refusals use and which the store cannot import (D63).
        """
        try:
            entry = self.box(number)
        except (TypeError, ValueError, BadPosition):
            entry = None
        return box_title(entry.name if entry is not None else None, number)

    def box(self, number) -> Optional[Box]:
        """The registry entry for this box, or None. Never invents one."""
        return self.boxes.get(str(_as_position_int(number, "box")))

    def box_disowns_run(
        self,
        box,
        run: str,
        ran_at: Optional[str],
        bid: Optional[int] = None,
        deleted: Iterable[dict] = (),
    ) -> Optional[str]:
        """The sentence refusing `run` over `box`, or None when the box is the run's own.

        `bid` IS THE RUN'S OWN RECORD OF WHICH DRAWER IT WAS OVER, and where it is present and
        the box has one too, it is the whole answer — the module-level rule is not consulted
        at all. Absent (every run written before D145, and every caller that has
        not learned to pass one) this behaves exactly as it always did.

        `box_disowns_run` (module-level) is the rule; this reads its inputs off the store —
        the registry entry's `created_at` and the `run` column of every card in the box, one
        column read and no card objects (D88). The sentence names what the rule saw, because
        the operator has to be able to check it against the `sqlite3` CLI: the entry's stamp,
        the count, and the runs whose cards are there now. A box the registry has never seen
        is nobody's to disown.
        """
        entry = self.box(box)
        if entry is None:
            # NO REGISTRY ROW IS NOT "NOBODY'S TO DISOWN" (2026-09-27 incident,
            # D36, D145). A box that was buried has no row, and the store's
            # `box_deleted` events are the only record of it: they carry the drawer's `bid`
            # (D145, newer ones) and the time. `deleted` is those events, read by the caller.
            # A run started before the deletion, or over that exact drawer, is refused.
            number = _as_position_int(box, "box")
            event = drawer_deletion(number, bid, ran_at, deleted)
            if event is None:
                return None
            return (
                f"run {run} was over box {number}, which was deleted at "
                f"{event.get('at')} and holds no registry entry now"
            )
        number = int(entry.box)
        # THE TRUE INDEX DECIDES OUTRIGHT WHERE THE CALLER HAS ONE (D145). The
        # rule below reasons from the shape of the evidence and has to abstain when it cannot
        # tell; an id is a fact about which drawer this is, so there is nothing to weigh. The
        # sentence names both drawers, because the operator has to be able to check it — and
        # `Box 1` on its own is exactly the string that stopped being able to tell them apart.
        if bid is not None and entry.bid is not None and int(bid) != int(entry.bid):
            return (
                f"box {number} was deleted and its number reused after this run (the run was "
                f"over the drawer with index {int(bid)}; box {number} is now the drawer with "
                f"index {int(entry.bid)})"
            )
        if bid is not None and entry.bid is not None:
            return None
        present = [
            value
            for _, (value,) in self.cards.select(("run",), box=number)
            if isinstance(value, str) and value.strip()
        ]
        if not box_disowns_run(entry.created_at, present, run, ran_at):
            return None
        others = ", ".join(sorted(set(present)))
        return (
            f"box {number} was deleted and its number reused after this run (registry "
            f"entry created {entry.created_at}, holding {len(present)} card(s) from run "
            f"{others})"
        )

    def box_by_id(self, bid) -> Optional[Box]:
        """The drawer wearing this true index, or None because it has been deleted.

        None IS AN ANSWER HERE AND NOT AN ABSENCE, which is the whole difference between this
        and `box(number)`. A number always resolves to whatever drawer wears it today; an id
        resolves to the drawer that was given it and to nothing else ever again, so None means
        "that drawer is gone" rather than "look again under another key".
        """
        try:
            wanted = int(bid)
        except (TypeError, ValueError):
            return None
        for key, (_,) in self.boxes.select(("bid",), bid=wanted):
            return self.boxes[key]
        return None

    def next_box_id(self) -> int:
        """The next true index. A HIGH-WATER MARK, WHICH `next_box_number` DELIBERATELY IS NOT.

        `max(issued, every live bid) + 1`. The two terms answer different failures and neither
        is redundant:

          `issued`        survives a deletion, which is the property the whole field exists
                          for. A box deleted today must not hand its id to a box created
                          tomorrow, and the live rows can no longer say it was ever taken.
          the live max    survives a counter that has fallen behind — a store migrated by an
                          older build, a payload parsed from a JSON document with no counter
                          in it, a hand-edited `meta` row. Without it a stale counter would
                          issue an id a live box is already wearing, which is the one outcome
                          worse than a gap.

        GAPS ARE CORRECT AND ARE NEVER CLOSED. D10 argues the same thing about the card index
        and the culled step 12 of the build order is the same rule about a build-order id: a reused
        identifier resurrects every reference to the thing that used to wear it, and nothing
        can detect that, because a stale id still resolves.
        """
        highest = max(0, int(self.box_ids_issued or 0))
        for _key, (value,) in self.boxes.select(("bid",)):
            if value is not None:
                try:
                    highest = max(highest, int(value))
                except (TypeError, ValueError):
                    continue
        return highest + 1

    def _issue_box_id(self) -> int:
        """Take the next id and move the mark past it, in one step so no caller can do one
        without the other."""
        issued = self.next_box_id()
        self.box_ids_issued = issued
        return issued

    def ensure_box(self, number, *, name: Optional[str] = None) -> Box:
        """The box, creating an undeclared one if the registry has never seen it.

        Capture reaches this: `allocate_capture` puts a card in a box the owner may never
        have registered, and refusing there would make the registry a second thing to keep
        in step with the cards. A box created this way is open, unnamed and undeclared —
        exactly the shape the v1 migration produces, so the two paths cannot diverge.
        """
        number = _as_position_int(number, "box")
        entry = self.boxes.get(str(number))
        if entry is None:
            if name is None:
                # A BOX WITH NO NAME GETS A STORED ONE (D259). The
                # owner's ruling, 2026-09-23: "If I choose to not name a box, it can default
                # to count+1 Box as a default name". Stored at creation, not drawn at render,
                # so it is a name like any other: it never renumbers when a box is deleted.
                name = self.default_box_name()
            # THE DEFAULT TAKES THE SAME CHECK A TYPED NAME TAKES. `default_box_name` picks a
            # free name, and this is what proves it did: a default that clashes is refused
            # here, never stored beside the box that already answers to it (D20).
            self._check_name_free(name, number)
            entry = Box(box=number, bid=self._issue_box_id(), name=name, created_at=now())
            self.boxes[str(number)] = entry
            # `bid` ON THE EVENT, NOT ONLY ON THE ROW. The row is deleted when the drawer is;
            # the history is the only place that can still say which drawer `Box 1` meant on a
            # given day, and `server/pipeline_routes.py` reads exactly this to recover a
            # departed drawer's name for a run that outlived it.
            self._log("box_created", None, box=number, bid=entry.bid, name=name)
        elif name is not None and entry.name != name:
            # Through `set_name` rather than by assignment, so a rename reached this way
            # gets the same uniqueness check and the same `box_renamed` line as one reached
            # through the route. Assignment here is what made the name a field two callers
            # could set by different rules.
            self.set_name(number, name)
        return entry

    def _name_taken(self, name: str, number: Optional[int] = None) -> bool:
        """Whether another box already answers to `name`, folded and stripped as
        `_check_name_free` compares. `number` is the box being written, which is skipped."""
        wanted = name.strip().casefold()
        return any(
            entry.name is not None
            and entry.box != number
            and entry.name.strip().casefold() == wanted
            for entry in self.boxes.values()
        )

    def default_box_name(self, count: Optional[int] = None, number: Optional[int] = None) -> str:
        """`Box <count+1>`, or the next free `Box <n>` above it (D259).

        `count` defaults to how many OTHER boxes the registry holds now. At creation `number`
        is None and the new box is not in the registry yet, so `count` is every box that
        exists and the first box is `Box 1`. At a clear, `number` is the box being cleared,
        which the route ALREADY WROTE INTO THE REGISTRY before this runs (`ensure_box`) — so
        without excluding it here, its own row inflated `count` by one and pushed the default
        past its own number (a lone box cleared read `Box 2`, never back to `Box 1`).
        ORCHESTRATOR CALL, 2026-09-24, on the locating review: `number`'s row does not count
        as taken anywhere in this computation, not only in the collision loop below — so a
        lone box stays `Box 1`, and a box that already carries its own default keeps it.
        Names are unique (D20, `_check_name_free`), so when `Box <count+1>` is taken (a box
        was deleted, or the owner named one that way) the next free number is used.
        """
        if count is None:
            count = len(self.boxes)
            if number is not None and str(number) in self.boxes:
                count -= 1
        n = int(count) + 1
        while self._name_taken(f"Box {n}", number):
            n += 1
        return f"Box {n}"

    def box_name_plan(self) -> List[Tuple[int, str]]:
        """What `backfill_box_names` would write, as `(number, name)` pairs. Writes nothing.

        THE BACKFILL OF THE OWNER'S RULING, 2026-09-23 (D259): every box
        with no name gets the stored name `Box <number>`, today's number, so nothing visible
        changes and the physical labels on the drawers still match. A box that has a name is
        left alone, which is what makes the backfill idempotent: a second pass plans nothing.

        THE REGISTRY ONLY, NEVER A WALK OF THE CARDS. Every path that puts a card in a box
        registers the box first (`ensure_box`, and the v1 parse), so a box only cards name is
        a legacy shape. Its cards still read `Box <number>` through `join.box_title`'s
        fallback, which is the same string this plan would store for it.

        TWO PASSES, SO A CLASH MOVES ONLY THE BOX THAT CLASHES. The first pass gives every
        unnamed box its own `Box <number>` wherever that name is free. The second pass takes
        the boxes left over, the ones whose `Box <number>` is already another box's name, and
        gives each the next free `Box <n>` above its number (D20, names are unique). One pass
        in number order was wrong: box 1 named `Box 4` by hand pushed box 4 to `Box 5`, and
        that pushed box 5 to `Box 6`, although `Box 5` was free for box 5.
        """
        numbers: Set[int] = set()
        for key in self.boxes:
            try:
                numbers.add(int(key))
            except (TypeError, ValueError):
                continue
        taken = {
            entry.name.strip().casefold()
            for entry in self.boxes.values()
            if entry.name is not None and entry.name.strip() != ""
        }
        unnamed: List[int] = []
        for number in sorted(numbers):
            entry = self.boxes.get(str(number))
            if entry is not None and entry.name is not None and entry.name.strip() != "":
                continue
            unnamed.append(number)
        planned: Dict[int, str] = {}
        # Pass 1: each unnamed box's own `Box <number>`, where no box has it.
        for number in unnamed:
            own = f"Box {number}"
            if own.casefold() not in taken:
                taken.add(own.casefold())
                planned[number] = own
        # Pass 2: only the clashes, each to the next free name above its number.
        for number in unnamed:
            if number in planned:
                continue
            n = number
            while f"Box {n}".casefold() in taken:
                n += 1
            wanted = f"Box {n}"
            taken.add(wanted.casefold())
            planned[number] = wanted
        return [(number, planned[number]) for number in unnamed]

    def backfill_box_names(self) -> List[Tuple[int, str]]:
        """Apply `box_name_plan` to this inventory, and return the plan it applied.

        Each name goes through `set_name`, so the uniqueness check and the `box_renamed` event
        are the ones every other naming path takes. This changes the in-memory inventory only. The
        caller commits it in one `Store().write()` transaction.
        """
        plan = self.box_name_plan()
        for number, wanted in plan:
            self.set_name(number, wanted)
        return plan

    def _check_name_free(self, name: str, number: int) -> None:
        """Refuse a name another box already answers to. Folded and stripped to compare.

        Skips the box being written, so re-sending a box its own name is a no-op rather
        than a conflict with itself — which is the shape a screen that PUTs its whole form
        back produces, and refusing it would make an unrelated edit fail.
        """
        wanted = name.strip().casefold()
        if wanted == "":
            return
        for entry in self.boxes.values():
            if entry.box == number or entry.name is None:
                continue
            if entry.name.strip().casefold() == wanted:
                raise BoxNameTaken(f"Another box is already called {entry.name!r}")

    def set_name(self, number, name: Optional[str]) -> Box:
        """Name a box, rename it, or clear the name. Logs both names; refuses a duplicate.

        THE EVENT IS WHY THIS IS A METHOD AND NOT AN ASSIGNMENT. `server/capture_server.py`
        recorded the absence as a known gap and gave the right reason for leaving it: "a
        name is a label, not a claim the pipeline spends money against". That sentence was
        true while the number was the only address. It is not true now — the capture screen
        finds a box by name, so a rename relabels every card in it, and an unlogged rename
        leaves no record of what the box used to be called.

        THIS IS D10's DIVIDER ARGUMENT AT BOX SCALE, and it resolves the same way. Moving a
        divider relabels every card behind it, and D10 chose a `resectioned` event carrying
        both layouts over restricting the operation. `box_renamed` carries both names for
        exactly that reason: the trail is the safety, not a confirmation dialog
        `docs/DESIGN.md` would ban anyway.
        """
        entry = self.ensure_box(number)
        # A CLEARED NAME IS THE DEFAULT NAME, NEVER NONE (the orchestrator's call on the
        # locating review, 2026-09-24, under D259). A box is shown by
        # its name only, so a box with no name would have nothing to be shown by. Clearing
        # stores `Box <count+1>`, the next free one, the name a box made with no name gets.
        # The box's own name does not count as taken, so a box that already carries that
        # default keeps it and nothing is logged.
        if name is None or name.strip() == "":
            wanted = self.default_box_name(number=entry.box)
        else:
            wanted = name
        self._check_name_free(wanted, entry.box)
        before = entry.name
        if before == wanted:
            # A no-op writes no event, `do_put_card`'s rule: a log line for a request that
            # changed nothing is a rename that never happened, and the history is read as
            # the record of what did.
            return entry
        entry.name = wanted
        # `bid` travels on this line for `box_created`'s reason: once the drawer is deleted the
        # history is the only record of what it was called, and a rename is where a name most
        # often comes from.
        self._log(
            "box_renamed", None, box=entry.box, bid=entry.bid,
            name_from=before, name_to=wanted,
        )
        return entry

    def next_box_number(self) -> int:
        """The lowest positive integer no box and no card claims. A HIGH-WATER MARK IT IS NOT.

        D10's allocator inside a box hands an index straight back when the newest record is
        deleted, deliberately: the position was assigned to a photograph that no longer
        exists and burning it would put a permanent hole in a box over a mis-tapped button.
        A box number is the other case. It names a physical object on a shelf, the operator
        no longer types it (the name is the address), and the only thing that reads it is
        the store, the disk and the wire — so the lowest free number is the honest answer
        and there is no gap for it to close wrongly.

        Cards are consulted as well as the registry, because a box that holds cards and has
        no registry entry is a real box — `_box_row` renders exactly that case, and handing
        its number out again would put two boxes' photographs in one directory.
        """
        taken = set()
        for key in self.boxes:
            try:
                taken.add(int(key))
            except (TypeError, ValueError):
                continue
        for value in self.cards.distinct("box"):
            if value is not None:
                taken.add(int(value))
        number = 1
        while number in taken:
            number += 1
        return number

    def set_sections(self, number, sections, freed: bool = False) -> Tuple[int, ...]:
        """Declare a box's divider layout. Refuses a bad one; never repairs it.

        D10 (amended): the INDEX never moves, and this does not touch one. What moves is the
        LABEL — every card behind an edited divider renders in a different section from now
        on. That is correct when the layout was wrong and silent when the edit was, which is
        why the caller logs `resectioned` with both layouts rather than this refusing the
        operation.
        """
        entry = self.ensure_box(number)
        before = list(entry.sections)
        layout = check_sections(sections)
        # THE NAMES RIDE THE DIVIDERS (D132). `section_names` is keyed by the index a divider
        # sits at. With the SAME NUMBER of dividers the layout is read as the same dividers
        # moved, and each keeps its name in order, also where one lands on another's old start.
        # Where removing and adding dividers explains the change with fewer edits than moving
        # them, a divider that stayed keeps its name, and one gone and one new between the same
        # two that stayed are one divider nudged. With another number, only a divider that stayed
        # keeps its name: guessing would put a name on the wrong plastic. A dropped name is on
        # the record, because the `resectioned` line below carries both layouts.
        old_keys = [divider_key(at) for at in (check_sections(before) if before else [1])]
        new_keys = [divider_key(at) for at in (layout or [1])]
        stayed = set(old_keys) & set(new_keys)
        held = dict(entry.section_names)
        names = {key: held[key] for key in new_keys if held.get(key)}

        def between(keys: List[str]) -> Dict[int, List[str]]:
            gaps: Dict[int, List[str]] = {}
            passed = 0
            for key in keys:
                if key in stayed:
                    passed += 1
                else:
                    gaps.setdefault(passed, []).append(key)
            return gaps

        if len(old_keys) == len(new_keys):
            moved = sum(was != now_at for was, now_at in zip(old_keys, new_keys))
            # A removed divider and the one added for it are two edits.
            if moved <= 2 * len(set(old_keys) - stayed):
                names = {now_at: held[was] for was, now_at in zip(old_keys, new_keys) if held.get(was)}
            else:
                nudged = between(new_keys)
                for gap, gone in between(old_keys).items():
                    for was, now_at in zip(gone, nudged.get(gap, [])):
                        if held.get(was):
                            names[now_at] = held[was]
        entry.section_names = names
        entry.sections = list(layout)
        # `freed` marks the move a delete makes (`release_slot`), which `made_before_deletes` reads past.
        self._log(
            "resectioned", None, box=entry.box, sections_from=before, sections_to=list(layout),
            freed=True if freed else None,
        )
        return layout

    def section_names_for(self, number) -> Dict[int, str]:
        """A box's section names by ORDINAL — `Position.section`'s space, 1-based.

        `Box.section_names` is keyed by the divider INDEX the section starts at, so a moved
        divider carries its name with it; every screen speaks in ordinals, so this is the
        one place the two are joined. An undeclared box has one section starting at index 1,
        which is the key `open_section` materialises its first divider under — so a name
        given to "section 1" of an undivided box survives the first divider going in.
        """
        entry = self.box(number)
        if entry is None or not entry.section_names:
            return {}
        try:
            layout = entry.layout() or (1,)
        except BadSections:
            return {}
        out: Dict[int, str] = {}
        for ordinal, start in enumerate(layout, start=1):
            name = entry.section_names.get(divider_key(start))
            if isinstance(name, str) and name.strip():
                out[ordinal] = name
        return out

    def set_section_names(self, number, names: Dict[int, Optional[str]]) -> Dict[int, str]:
        """Name sections by ordinal, or clear names with None/blank. Logs both maps.

        THE SAME ARGUMENT AS `set_name` AND `set_sections`: a name is a label the operator
        reads a box by, and a relabel with no record of what it used to say is a rename that
        never happened. `section_named` carries the whole before/after, keyed by ordinal as
        the operator sees it. A no-op writes no event.

        REFUSES AN ORDINAL THE LAYOUT DOES NOT HAVE, as `BadSections` — naming section 4 of
        a three-section box is a typo, not a declaration, and quietly storing it under a
        divider that does not exist would surface the day a divider lands there.
        """
        entry = self.ensure_box(number)
        layout = entry.layout() or (1,)
        before = self.section_names_for(number)
        held = dict(entry.section_names)
        for ordinal, name in names.items():
            try:
                at = int(ordinal)
            except (TypeError, ValueError):
                raise BadSections(f"Section {ordinal!r} is not a number") from None
            if at < 1 or at > len(layout):
                raise BadSections(
                    f"Section {at} does not exist: {self.box_title(entry.box)} has "
                    f"{len(layout)} section{'s' if len(layout) != 1 else ''}"
                )
            key = divider_key(layout[at - 1])
            wanted = None if name is None or not str(name).strip() else str(name).strip()
            if wanted is None:
                held.pop(key, None)
            else:
                held[key] = wanted
        entry.section_names = held
        after = self.section_names_for(number)
        if after != before:
            self._log(
                "section_named", None, box=entry.box, names_from=before, names_to=after
            )
        return after

    def _cards_between(self, box, floor, hi) -> bool:
        """Is a card ON HAND (not departed, D58) keyed in [floor, hi)? One test for both
        branches of `open_section`."""
        return any(
            floor <= float(k) < hi for i, k in self.box_order(box).pairs if self._on_hand(box, i)
        )

    def open_section(self, number, after=None, layout_token=None) -> Tuple[int, ...]:
        """Put a divider in front of the next card. The capture screen's `S`.

        THE ACT AND THE RECORD ARE THE SAME GESTURE, which is the whole of D10's amendment
        of 2026-08-29. A layout was a list of indices typed into a field on another screen,
        after the fact, from memory — so the operator had to remember which card they were
        on when the divider went in, and the honest answer was usually "about eighty". This
        is pressed at the moment the plastic divider goes into the box, and the index it
        records is the one the next card will take.

        THE INDEX IS `next_index`, NOT A COUNT, and that is D10's high-water mark doing the
        same job it does for a capture: the next card lands on the end of the stack, so the
        divider in front of it belongs at the same number. A section opened over a box with
        gaps in it therefore starts where the hand will actually put the next card.

        AN UNDECLARED BOX MATERIALISES ITS FIRST DIVIDER HERE. `[]` becomes `[1, at]` rather
        than `[at]`, because `check_sections` requires the first section to start at index 1
        and it is right to: there is no card before the front of the box. Nothing is
        invented by that — section 1 already started at card 1, and this is the first time
        anything needed to write it down.

        LOGS `resectioned` THROUGH `set_sections`, deliberately reusing that event rather
        than minting `section_opened`. Both facts a reader wants — the layout before and the
        layout after — are already on it, and a new event name is a real cost in this store:
        `_state_before_sale` scans history filtering against `STATES`, and D26 records the
        day a state and an event sharing a word made months-old undo lines parse as states.

        Refuses on a section that is still empty (`SectionEmpty`). A divider past the next
        card is no longer a refusal: the next card goes behind it (`_behind_empty_section`),
        so that section is empty too. A box has no lid any more
        (`D299`), so nothing refuses a section for a seal.
        """
        entry = self.ensure_box(number)
        if after is not None:
            # S AFTER A PICKED SECTION (the owner's Q1 ruling, 2026-09-26: "Right after section
            # 2"). The divider goes at that section's tail key, between its last record and
            # the next divider, so no card key changes and the later sections move up one.
            ordinal = self.section_ordinal(entry.box, after, layout_token)
            divs = self.dividers_of(entry.box)
            if ordinal < len(divs):
                floor, hi = divs[ordinal - 1], divs[ordinal]
                if not self._cards_between(entry.box, floor, hi):
                    raise SectionEmpty(
                        f"Section {ordinal} of {self.box_title(entry.box)} holds nothing yet. "
                        f"Capture a card into it before starting another after it."
                    )
                keys, _, _ = self.section_tail_key(entry.box, after, layout_token)
                return self.set_sections(entry.box, sorted(list(entry.layout()) + keys))
        # IN KEY SPACE (D294): the divider goes where the next card's KEY is, the back.
        at = self.next_key(entry.box)
        layout = list(entry.layout()) or [1]
        # The last section is empty when no card key lies at or after its divider (the same
        # test as the `after` branch). `next_key` lands past an empty divider, so comparing
        # the divider to it let S write a second empty section.
        # The floor is the last divider as `dividers_of` draws it, so a card moved in front of a
        # one-section box (its key below the stored front) still counts.
        if not self._cards_between(entry.box, self.dividers_of(entry.box)[-1], float("inf")):
            raise SectionEmpty(
                f"Section {len(layout)} of {self.box_title(entry.box)} holds nothing yet. "
                f"Capture a card into it before starting another."
            )
        return self.set_sections(entry.box, layout + [at])

    def close_section(
        self, number, div, made: Optional[dict] = None, leaving: bool = False
    ) -> Tuple[int, ...]:
        """Take out the divider `div` (its order key) while it is the box's last divider and
        no card stands behind it. The capture screen's `U` after `S` (UN-15).

        IT REMOVES THAT ONE DIVIDER BY ITS KEY AND WRITES NOTHING ELSE. The screen used to
        send the layout back through `set_sections`, but it sent stored order keys where
        `PUT /boxes/<box>` reads card counts, so every divider whose key differs from its
        count moved (the divider proof's F2). Here the store drops that one key off its own
        list, so no other divider can move.

        THE CALLER NAMES THE DIVIDER S MADE. Without it, a stale `U` after a dividers-editor
        save took out the EDITOR's last divider (the review's first finding). Refuses
        `DividerBuiltOn` when `div` is not the last divider, or when a card on hand stands
        behind it. A departed record there (moved out, sold or retired) is not in the box, so
        it does not hold the divider in.

        THE LAYOUT GOES BACK TO WHAT IT WAS BEFORE S. `made` is the `resectioned` event that
        wrote the current layout, when the caller has it. S on an undeclared box writes
        `[1, at]` from `[]`, so without it U would leave `[1]`, and Manage box would read
        "1 section" where it read "not declared". The event is used only when its
        `sections_to` is the current layout and its `sections_from` is that layout less
        `div`, or `[]` where that is `[1]`. Otherwise the layout less `div` is written.

        LEAVING THE BOX (D10, "Leaving a box drops an empty last section no card was ever in")
        needs proof, and without it the section stays. `made` is then the box's newest event of
        ANY kind, so the proof is that nothing else happened in the box since `div` was added.
        The divider must also be the last one and unnamed, with no record behind it, departed
        ones included.
        """
        entry = self.ensure_box(number)
        layout = list(entry.layout())
        title = self.box_title(entry.box)
        # WHAT S WROTE, if `made` proves S added `div` (`layout_before_s`, the one reader of
        # the `resectioned` line). None when it does not.
        want = as_order(div)
        before = layout_before_s(made, layout, want)
        if leaving and (
            before is None
            or float(layout[-1]) != float(want)
            or entry.section_names.get(divider_key(want))
            or self.layout_of(entry.box)[-1]["slots"]
        ):
            raise DividerBuiltOn(f"The divider stays in {title}.")
        # U AFTER A MID-BOX S (D300, I9): S with `after` puts its divider
        # in front of a later one, so S's own divider may not be the last. It goes when
        # `made` proves that S added it, it is a stored divider past the first, and no card
        # on hand stands in its section. A divider that an editor save put a later one
        # behind is not S's to undo, so it keeps `DividerBuiltOn`, below (the stale U).
        middle = [n for n, d in enumerate(layout[1:-1], 1) if float(d) == float(want)]
        if middle and before is not None:
            n = middle[0]
            sections = self.layout_of(entry.box)
            held = len(sections) != len(layout) or any(
                self._on_hand(entry.box, i) for i in sections[n]["slots"]
            )
            if held:
                raise DividerBuiltOn(
                    f"A card is already behind the divider you added in {title}, so it stays. "
                    f"Edit the dividers instead."
                )
            return self.set_sections(entry.box, before)
        if len(layout) < 2 or float(layout[-1]) != float(want):
            raise DividerBuiltOn(
                f"The divider you added is no longer the last one in {title}, so it stays. "
                f"Edit the dividers instead."
            )
        last = self.layout_of(entry.box)[-1:]
        if any(self._on_hand(entry.box, i) for sec in last for i in sec["slots"]):
            raise DividerBuiltOn(
                f"A card is already behind the divider you added in {title}, so it stays. "
                f"Edit the dividers instead."
            )
        return self.set_sections(entry.box, before if before is not None else layout[:-1])

    def box_fill(self, number) -> int:
        """The highest index this box holds. `next_index` minus one, and DISPLAY ONLY."""
        return max(0, self.next_index(number) - 1)

    def sections_for(self, number) -> Tuple[int, ...]:
        """A box's declared layout, or an empty tuple meaning it has declared none."""
        entry = self.box(number)
        return entry.layout() if entry is not None else ()

    def listing_for(self, sku: str) -> Optional[Listing]:
        """This SKU's listing record, or None. Creates nothing.

        `listing()` below is get-or-create, which is right for a writer and wrong for a
        reader: a run that merely *matched* a thousand SKUs would otherwise leave a
        thousand empty records behind, and `staged_stale` and `listing_counts` would then
        walk them on every call. Readers use this one.
        """
        return self.listings.get(sku)

    def listing(self, sku: str, *, condition: Optional[str] = None) -> Listing:
        """This SKU's listing record, created empty if it has none."""
        entry = self.listings.get(sku)
        if entry is None:
            entry = Listing(sku=sku, condition=condition, at=now())
            self.listings[sku] = entry
        elif condition is not None and entry.condition is None:
            entry.condition = condition
        return entry

    # ------------------------------------------------------------------------- reading

    def get(self, key: str) -> Optional[Card]:
        return self.cards.get(key)

    def positions_for_sku(self, sku: str) -> List[Card]:
        """Every copy holding this SKU, in box-walk order (D7's SKU -> positions map)."""
        # BY THE ORDER KEY (D294): a card placed or captured mid-box has a high index and a
        # middle key, so the index is not the walk.
        return sorted(self.cards.where(sku=sku), key=lambda c: (c.box, c.order_key, c.index))

    def in_state(self, state: str) -> List[Card]:
        check_state(state)
        return sorted(self.cards.where(state=state), key=lambda c: (c.box, c.order_key, c.index))

    def counts(self) -> Dict[str, int]:
        counts = {state: 0 for state in STATES}
        for state, n in self.cards.count_by("state").items():
            counts[state] = counts.get(state, 0) + n
        return counts

    def copies_on_hand(self, sku: str) -> List[Card]:
        """Every copy of this SKU still physically here, in box-walk order.

        The sellable set (D7 amended). Not filtered by listing stage — a copy is sellable
        because it exists, and which copies back the `live` count is deliberately unrecorded.

        `TERMINAL_STATES` rather than `SOLD` alone since D26: a retired copy has left
        inventory exactly as a sold one has, just by the other door, and counting it here
        would put a card that is no longer in the box back into D7's refill arithmetic.
        """
        return [c for c in self.positions_for_sku(sku) if is_on_hand(c)]

    def copies_backing(self, sku: str, down: Set[str]) -> List[Card]:
        """The copies of this SKU that can back a listing: on hand, and not closed on Review (D37).
        `down` is `store/session.py` `Snapshot`'s `stood_down`. A count for a listing asks this."""
        return [c for c in self.copies_on_hand(sku) if c.key not in down]

    def copies_not_sold(self, sku: str) -> List[Card]:
        """Every copy carrying this SKU that has not SOLD — the sent-copy bound (D59).

        `SOLD` alone, and NOT `TERMINAL_STATES`, which is the opposite of the choice
        `copies_on_hand` above makes and is right for the opposite reason. A sale is proof
        a copy reached TCGplayer and left it. A RETIREMENT (D26) is the other door: the
        card left THIS box and TCGplayer was never told, so its row is still out there and
        counting it as gone would free a slot under the cap that is not free.

        What it bounds is `cli/resolve.py:_copies_out`. `pushed` has no drawdown — it is
        written by `cli/cmd_emit.py` and cleared only by `cli/cmd_reconcile.py`, which an
        operator is not obliged to run — so once an import LANDS the count claims copies the
        export is already reporting live. This is the physical fact that corrects it: we
        cannot have sent more copies than we own and have not sold.

        WHAT IT IS FOR CHANGED UNDER THIS BRANCH, AND THE PREMISE THAT MOVED IS WORTH
        KEEPING. It was the SHELF BOUND — "we cannot have SENT more copies than we own and
        have not sold" — which held only while `cli/cmd_emit.py` stamped a SKU onto exactly
        the copies it wrote into a file. D7's 2026-08-30 amendment moved that stamp to `uncommitted_positions`,
        correctly: the cap bounds the LISTING, not the IDENTITY, and copies past the fourth
        were invisible to every SKU-keyed surface. **A stamp now means MATCHED, not SENT**,
        so a count of stamped copies includes backstock that reached no import file.

        SO `cli/resolve.py:_copies_out` READS IT AS THE OTHER HALF OF A SUBTRACTION —
        `positions_for_sku` minus this is the number of copies of the SKU that have SOLD,
        and a sale is the one event that proves a sent copy has left TCGplayer, because a
        copy cannot sell without having been listed. That reading survives the stamp move:
        an unsent backstock copy is in both counts and cancels out.
        """
        return [c for c in self.positions_for_sku(sku) if c.state != SOLD]

    def sales_before(self, sku: str, as_of: Optional[str]) -> int:
        """Copies of this SKU marked SOLD before a reading taken at `as_of`.

        THE SECOND WAY AN EXPORT CORROBORATES A SALE, and the reason it is a count rather
        than a flag is `cli/resolve.py:_copies_out`, its one caller. That expression ages a
        `pushed` claim by the SKU's sales only where the export vouches for the copies having
        been AT TCGplayer; a reading that reports copies live now vouches for all of them,
        and a reading of nothing vouches for exactly the sales it was taken AFTER — a zero
        read four days after a copy sold is that sale's own result, not evidence the copy was
        never listed.

        STRICTLY BEFORE, AND AN UNDATEABLE STAMP ON EITHER SIDE COUNTS NOTHING. `newer_stamp`
        gives ties and unparseable pairs to the store, and both land here as "cannot be shown
        to predate the reading" — which leaves the claim standing, the direction that strands
        a copy rather than double-listing one. A record with no reading at all (`as_of` None)
        counts nothing for the same reason, and that is the case that keeps D59's negative
        case green: four pushed, one sold, no export ever read, and nothing here ages it.
        """
        if not as_of:
            return 0
        return sum(1 for at in self.sale_stamps(sku) if newer_stamp(as_of, at) is True)

    def buried_sales(self) -> Mapping[str, Sequence[Tuple[Optional[str], Optional[str]]]]:
        """SKU -> (capture id, when) for each sold copy whose card record a box delete removed.

        THE ONE HOME of those sales is the `buried` history line (D134). Every box delete writes
        one for each sold card, so a sale counts whenever its box was deleted, and whether or not
        its SKU had a listing then. The capture id keeps an order's pull and its sale one copy."""
        if self._committed_sales is None:
            self._committed_sales = _sales_on(self.read_buried())
        # `events` holds what this session has buried and not yet committed.
        pending = _sales_on(self.events)
        if not pending:
            return self._committed_sales
        skus = {*self._committed_sales, *pending}
        return {sku: self._committed_sales.get(sku, []) + pending.get(sku, []) for sku in skus}

    def sales(self, sku: str) -> List[Tuple[Optional[str], Optional[str]]]:
        """(capture id, when) for each sold copy of this SKU: the sold cards, and `buried_sales`.
        THE ONE COUNT of what has sold, so a delete cannot change a figure built on it."""
        return [
            (c.capture_id, c.state_at) for c in self.positions_for_sku(sku) if c.state == SOLD
        ] + list(self.buried_sales().get(sku, ()))

    def sale_stamps(self, sku: str) -> List[Optional[str]]:
        """When each sold copy of this SKU sold (`sales`)."""
        return [at for _capture_id, at in self.sales(sku)]

    def listing_counts(self) -> Dict[str, int]:
        """Copies at each TCGplayer stage, summed across every SKU."""
        totals = {stage: 0 for stage in LISTING_STAGES}
        for entry in self.listings.values():
            for stage in LISTING_STAGES:
                totals[stage] += max(0, int(getattr(entry, stage)))
        return totals

    def staged_stale(self, days: int = STAGED_STALE_DAYS) -> List[Listing]:
        """Staged this long ago and still not live — the import nobody finished.

        Reads listings rather than positions since D7's amendment: staged is a quantity of a
        SKU, so the thing that has gone stale is the SKU's import, not any one card.
        """
        out = []
        for entry in sorted(self.listings.values(), key=lambda e: e.sku):
            if entry.staged <= 0 or not entry.staged_at:
                continue
            age = _days_since(entry.staged_at)
            if age is not None and age >= days:
                out.append(entry)
        return out

    # ------------------------------------------------------------------- the tables

    # HOW EACH MAPPING BECOMES ROWS (D88). `parse` is the same annotation-filtered
    # construction `Inventory.parse` has always done per record, so a row and a JSON record
    # are read by one rule; `dump` is `asdict`, the same as `to_payload`; `columns` is the
    # handful of indexed fields `store/db.py` declares beside the payload. Declared here and
    # not in `store/db.py` because the dataclass is the authority on its own fields, and the
    # database module must not have to learn a field's name to store it.
    CARDS = TableSpec(
        "cards",
        parse=lambda key, record: Card(**_known(Card, record)),
        dump=asdict,
        columns=_card_columns,
        column_names=(
            "box", "idx", "state", "sku", "condition", "capture_id", "name", "number",
            "game", "set_hint", "run", "captured_at", "state_at", "cid",
            "number_key", "number_display",
            # D213, matching
            # `store/db.py:TABLES["cards"]` and `_card_columns` above.
            "set_name", "rarity",
            # LANE 0's inert column (identity-follows-sku.md §3.1), filled by `_card_columns`
            # above as of lane 1 — matching `store/db.py:TABLES["cards"]`.
            "identity_source",
            # D294: the order key, REAL in `store/db.py`.
            "ord",
        ),
    )
    BOXES = TableSpec(
        "boxes",
        parse=lambda key, record: Box(**_known(Box, record)),
        dump=asdict,
        columns=lambda box: {
            "box": int_or_none(box.box),
            # INDEXED, so `box_by_id` is a query and not a walk over every drawer — and so a
            # person can ask the `sqlite3` CLI which drawer a run meant.
            "bid": int_or_none(box.bid),
            "name": box.name,
        },
        column_names=("box", "bid", "name"),
    )
    LISTINGS = TableSpec(
        "listings",
        parse=lambda key, record: Listing.from_record(record),
        dump=asdict,
        columns=lambda entry: {
            "condition": entry.condition,
            "pushed": int_or_none(entry.pushed),
            "staged": int_or_none(entry.staged),
            "live": int_or_none(entry.live),
        },
        column_names=("condition", "pushed", "staged", "live"),
    )
