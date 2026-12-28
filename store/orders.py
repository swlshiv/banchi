"""`inventory/orders.json` — the durable order ledger.

`pipeline/orders.py` RESOLVES and stores nothing; this is the half that persists. The
split is not tidiness: the resolver's answer is a set of positions true of one `Inventory`
snapshot and of no other (D36), so it must be recomputed on every read, while an order
itself is a fact about the outside world that outlives every snapshot. One record per
`{source}:{order_number}`, upserted, read and written through `store/session.py` in the
shape `store/queues.py` uses.

THE FILE HAS TWO TOP-LEVEL MAPS AND THE SEPARATION IS THE WHOLE DESIGN.

    orders      what the FEED said. Replaced wholesale on every sync.
    fulfilment  what WE did. `ingest` cannot name this map, let alone write it.

One record holding both would be the defect this module exists to prevent. Ingest replaces
by key, so a fulfilment count living inside the replaced record is destroyed on the next
sync — and the consequence is not a lost statistic, it is the picker being sent to a slot
whose card is already in the post, which is selling the same physical card twice. A
careful merge inside `ingest` would also work and would be one refactor away from not
working; two maps and a method that touches one of them is a property a reader can check
in five seconds. `first_seen` is the deliberate exception and is marked as one below,
because losing a date is cosmetic and losing a card is not.

INGEST WRITES NO CARD STATE AND NO LISTING COUNT. Not `set_state`, not `Listing.bump`, not
one byte of `inventory.json`. That is what makes pressing sync twice a no-op BY
CONSTRUCTION rather than by a guard somebody has to keep true — this module cannot reach a
card, because it holds no `Inventory` and imports nothing that does. A ledger that moved a
card to `sold` on ingest would re-sell every order in the file on every sync, and a guard
against that is one refactor from being wrong; not having the capability is not.

RE-INGESTING UNCHANGED ORDERS REWRITES NO BYTES. `changed_at` is stamped only where the
feed's content actually differs, so a sync that learns nothing leaves this file
byte-identical — T1's own rule for `harness/results/`, which does not restamp
`generated_at` on a cached re-scoring, for the same reason: a one-line diff on every run is
how a real change stops being visible. No order record holds when a sync ran: that is a
property of the sync, not of an order, so `Ledger.last_sync` is one `meta` row beside them.

FULFILMENT IS A COUNT, AND WHERE AN IDENTITY IS UNAVOIDABLE IT IS A `capture_id`.
`LineProgress.fulfilled` is a NUMBER. It is never a list of positions, because a position
is not durable: D10 ruling 1 lets a junk capture be deleted from the middle of a box, which
slides every higher index down one, so a position written down today names a different card
tomorrow — that is D36, and `cli/resolve.py:realign` exists because a run directory made
exactly this mistake. A count survives a renumber because it names no slot, and it still
tells a filled order from an unfillable one, which is the only thing anybody asks of it.

`LineProgress.copies` carries `capture_id`s, and that is the one identity this module will
hold. It is minted once per `POST /capture`, it is unique store-wide
(`master.Inventory.card_by_capture_id` refuses a duplicate rather than picking), and it
survives a renumber by construction: the shift rewrites `box` and `index` and the record
keeps its id. `server/capture_server.py:_drop_from_stores` exists precisely because the
queues and the answer cache ARE position-keyed and have to be remapped by hand at every
delete; a fourth store in that condition is a fourth thing to remember, and this one
declines to be it.

WHAT `capture_id` DOES NOT SURVIVE, named rather than left to be discovered: a re-shoot.
`do_reshoot` requires the NEW photograph's id and writes it onto the record (D26), so a
copy re-shot after being pulled reads as a copy this ledger has never seen. It is not
reachable through any sequence that makes sense — a pulled copy is in the post and is not
re-photographed — and it is the honest limit on the sentence above.

NOTHING HERE CLEARS AN ORDER, and that is `store/queues.py`'s arrangement for
`store/queues.py`'s reason: the queues only grow, because a card in a queue is at a known
position in a box and is not lost. An order that is cancelled does not leave this file
either; `status` carries the feed's own word for it, verbatim, and a cancellation is a
status rather than a deletion. So there is no `drop` and no `release`, and adding one is a
decision about what an order's absence would mean rather than a convenience.

IT LOGS NOTHING TO `history.jsonl`. Two reasons and both are load-bearing. A sync that
appended a line per order would not be the no-op the third paragraph promises. And this
module changes nothing about a card, so there is nothing for that log to describe — when
the pull route is built, IT touches a card and IT logs, through `Inventory._log`, in the
same locked session. No order state is added to `master.STATES` for the same reason at one
remove: `server/capture_server.py:_state_before_sale` and `_state_before_retirement` scan
that log for the last event whose name is in that tuple, so a new member makes both
reversals restore a card to something that is not a state. That is D26's `removed`/`retired`
collision exactly, and this module stays on the other side of it by holding no states at
all.

IT IMPORTS NOTHING FROM `pipeline/`, WHICH IS WHY `OrderLine` IS DECLARED TWICE. The edge
runs the other way — `pipeline/orders.py` imports `store`, and D63 records that
`store/` imports nothing from `pipeline/` so there is no cycle — so the resolver's frozen,
coercing `OrderLine` cannot be reused here and this file declares a stored one of its own.
They are not redundant: the same split `store/queues.py:QueueEntry` has against
`pipeline/join.py`'s carriers, for the same reasons. This one is a mutable dataclass that
`asdict` round-trips and `__annotations__` filters; that one is a frozen domain object
whose `__post_init__` coerces the SKU. Converting between them belongs to the caller that
already imports both, never here.

`kind` IS CARRIED VERBATIM AND VALIDATED NOWHERE IN THIS FILE. `pipeline/orders.py` owns
`LINE_KINDS` and refuses an unknown one with `UnknownLineKind`; a second copy of that
vocabulary here would be two lists nothing reconciles, which is the drift D16 exists to
catch. `None` means the feed declared nothing and reads as the resolver's own default —
D21's read-side backfill, applied at the read and never written.

TWO NAMES, AND NOTHING ELSE ABOUT A PERSON (D193). The ledger holds
what is needed to pick and pack — a SKU, a quantity, what the feed called the card — plus
two more fields: the buyer's DISPLAY NAME, because the owner walks drawers per *person* and
a number with no name on it cannot be walked that way, and the SHIP-TO NAME, because the
person who bought is not always the person the envelope names and a pack that reads the buyer
puts the wrong name on the parcel. The ship-to name is a first and last name as TCGplayer
gives it, and never the street, city or postcode beside it. Excluding names was a choice this
repo made on its own (D63/D69); D193 narrows rather than repeals it: address, email, payment and the transaction breakdown stay out, by the same
allowlist mechanism this file has always used — `server/order_transport.py:project_*`
projects `buyerName` and the recipient's name through and drops everything else exactly as before, and
`server/capture_server.py`'s three tuples still refuse `buyerName`'s siblings by name.
`inventory/` is gitignored whole, which is a reason to keep bearer instruments out of a
commit (`store/files.py`'s code ledger) and not a licence to accumulate somebody's postal
address on this disk — a display name is not a bearer instrument and an address is.

IT DOES NO I/O AND HOLDS NO LOCK. Like `queues.py` it is a data structure; `store/session.py`
reads it, hands it over, and writes it back inside the lock it already holds. `files.exclusive`
polls at 50ms and gives up at 30s while the feeder captures a card every 623ms, so a module
down here that fetched an order feed would stall real capture — the fetch belongs to the
caller, ABOVE the lock, and `ingest` takes records that are already in memory.

WHAT THIS COSTS, NAMED HERE BECAUSE NOTHING ELSE WOULD SAY IT: `Store.write()` replaces
four JSON files in sequence and the set is not atomic. Each is atomic alone —
`files.write_atomic` stages beside the target and `os.replace`s — and nothing makes the
four one transaction, so a kill between them leaves a torn store. This file is a FIFTH, and
it widens that window by a fifth. D138 records the same exposure from the other end and
prices it: it is why the supervisor drains in-flight requests before it restarts a child,
because the risk is already live at Ctrl-C frequency. The honest ordering does not close it
either — this file is written LAST, after the four, so a torn write loses the ledger rather
than the inventory, which is the cheaper half to lose because the feed can be re-ingested
and a photograph cannot.
"""

from __future__ import annotations

import secrets
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, ClassVar, Container, Dict, Iterable, List, Mapping, NamedTuple, Optional, Sequence, Set, Tuple

from store import clock
from store.rows import Rows, TableSpec

FILENAME = "orders.json"

VERSION = 1

# WHY A HAND-FILL MUST SAY WHICH KIND IT IS. `record_fill` closes a line with no physical
# card behind it, which is the one write in this module that cannot be checked against
# anything — there is no `capture_id` to collide, no photograph, no slot. The reason is
# therefore the whole audit trail, and a free-text box would make it prose nobody greps.
#
# TWO WORDS, AND THE THIRD ONE IS DELIBERATELY ABSENT. A refunded or cancelled line also
# stops owing copies, and closing it through here would spell "we shipped this" for a line
# nothing shipped — `fulfilled` is the count of copies that WENT, and overloading it is how
# a ledger stops being able to answer what left the building. That case wants its own state
# and it is named in D113 as a reopening rather than squeezed in here.
FILL_SEALED = "sealed"          # not a single: picked off a shelf and shipped by hand
FILL_OFF_SYSTEM = "off_system"  # a single this store never photographed
# THE COPY WAS HERE AND LEFT BY THE WRONG DOOR. Measured 2026-09-06: mark one copy sold on
# `#/inventory` while an order wants three, pull the other two through the walk, and the line
# ends at `fulfilled` 2, `outstanding` 1, `no_copies_on_hand` — open forever, with the third
# copy in the envelope. `#/inventory`'s sale does not touch the ledger (D63 keeps them apart,
# rightly: a sale is a fact about a card and a fulfilment is a fact about an order), so
# nothing counted it. NOT `off_system`, which means this store never photographed the card at
# all; this one it did, and the two want telling apart by whoever reads the row later.
FILL_SOLD_SEPARATELY = "sold_separately"
FILL_REASONS = (FILL_SEALED, FILL_OFF_SYSTEM, FILL_SOLD_SEPARATELY)

# WHY A LINE CAN STOP OWING WITHOUT ANYTHING BEING FILLED. A fill says copies WENT and adds
# to the count; a stand-down says this store is not going to account for them at all, and
# touches no count. The two are not interchangeable and the 2026-09-06 measurement is why:
# 69 of the owner's 83 open orders were ones TCGplayer had already shipped, and many shipped
# using copies that are STILL in the store as `identified` — hand-filling those would claim
# a copy went while leaving the card on the shelf to be offered to the next buyer. What they
# need is to stop being tracked, which is a different sentence.
#
# `not_shipping` IS THE CASE `record_fill` REFUSES TO SPELL. A refund or a cancellation
# stops a line owing without a copy going anywhere, and closing it through `fulfilled` would
# put a shipment on record for one that never happened. It belongs here, where nothing is
# counted, and D113 records that this is where it went.
CLOSE_SHIPPED_ELSEWHERE = "shipped_elsewhere"  # it went out; this store did not track it
CLOSE_NOT_SHIPPING = "not_shipping"            # refunded, cancelled — nothing will go
# THE WHOLE ORDER IS NOT GOING OUT, stood down in one press. A SEPARATE WORD from `not_shipping`,
# which closes one line's owed copies while the copies already pulled for it still ship. A line
# carrying this word holds back every copy recorded on the order, so the press writes it on every
# open line, fully pulled ones included.
CLOSE_ORDER_NOT_SHIPPING = "order_not_shipping"
CLOSE_REASONS = (CLOSE_SHIPPED_ELSEWHERE, CLOSE_NOT_SHIPPING, CLOSE_ORDER_NOT_SHIPPING)


def gives_back(closed_reason: Optional[str]) -> bool:
    """THE ONE RULE for the copies a stand-down leaves with no card recorded: only a canceled or refunded
    line leaves them in the box, so only its copies go back on offer. Any other stand-down says that they
    went out (D203), and no count offers them again."""
    return closed_reason in (CLOSE_NOT_SHIPPING, CLOSE_ORDER_NOT_SHIPPING)

# THE KINDS OF `LineProgress.spans`: a copy held by a pull, a copy held by a hand fill, and a
# stand-down.
SPAN_PULL, SPAN_FILL, SPAN_CLOSED = "pull", "fill", "closed"

# THE TERMINAL-STATUS VOCABULARY, D63 amended 2026-09-13 on the owner's two rulings: a
# Canceled order is never open, and an order the feed reports Shipped or Delivered closes on
# that word. HAND-AUTHORED AND CLOSED, exactly like `FILL_REASONS` and `CLOSE_REASONS` above
# — see `scripts/docs-audit.py:check_terminal_statuses`, which pins this set against its own
# claim in `docs/decisions/D063-…md`, in both directions, because `make docs-audit` answers
# from the tree alone (`make lan-check`'s reasoning: no live store is ever read by it) and so
# cannot compare this against the DISTINCT strings a real feed has actually sent.
#
# CASEFOLDED AND STRIPPED TO COMPARE — `order_key`'s own rule, one register over, because
# `Canceled` and `canceled ` are one fact about an order to a person. This is NOT
# `order_transport.fetch_open_orders`' comparison, which is deliberately VERBATIM: that
# function filters on a string the OPERATOR ticked off a specific request's own summaries, so
# preserving it exactly is preserving their literal choice. This set is a vocabulary this
# codebase declares once or not at all, so tolerating a feed's harmless case or whitespace
# drift costs nothing, while a genuinely new word — "Cancelled" spelled the British way, or a
# status this pipeline has never seen — still falls through untouched.
TERMINAL_STATUSES = frozenset(
    {
        "canceled",
        "shipped - in transit",
        "shipped - delivered",
    }
)


def is_canceled_status(status: Optional[str]) -> bool:
    """Whether the feed's own word says this order was canceled: trimmed and case-folded, as
    `TERMINAL_STATUSES` is compared. `app/src/Revenue.tsx:isCanceled` is the same rule."""
    return str(status or "").strip().casefold() == "canceled"


# THE STATUSES THE FEED USES FOR AN ORDER THAT HAS NOT SHIPPED, HAND-AUTHORED AND CLOSED, compared
# casefolded and stripped like `TERMINAL_STATUSES`. Only `Ready to Ship`, which is live work.
# `Completed - Paid` is deliberately absent (D63 ruling 3): a payment that cleared says nothing about
# whether the card shipped. A word outside this set is UNKNOWN, and an unknown word counts as shipped
# (`is_shipped_status`), because "cannot tell" must not read as "nothing shipped".
PRE_SHIP_STATUSES = frozenset({"ready to ship"})


def is_pre_ship_status(status: Optional[str]) -> bool:
    """Whether the feed's own word is one this store knows means "not shipped yet"."""
    return str(status or "").strip().casefold() in PRE_SHIP_STATUSES


def is_shipped_status(status: Optional[str]) -> bool:
    """Whether the feed's word must be read as "this order shipped": any word that is neither a known
    pre-ship status nor a cancel. FAILS SAFE, so a status this store has never seen, and a missing
    one, count as shipped. A cancel is no shipment, and it is no proof of one either."""
    return not is_pre_ship_status(status) and not is_canceled_status(status)


def is_terminal_status(status: Optional[str]) -> bool:
    """Whether the feed's own word says this order is finished — a TERMINAL OVERRIDE.

    `Ledger.unfulfilled` REMAINS THE ANSWER to "does this order still owe copies", computed
    from this ledger's own two maps and never from `status` — that is D63's original ruling
    and it is unchanged. What this function adds sits ON TOP of it: a status this store
    RECOGNISES as terminal closes the order regardless of what `unfulfilled` would otherwise
    say, because a marketplace that reports a card shipped or an order cancelled has answered
    a question no pull record here can contradict.

    `None` AND ANY UNRECOGNISED STRING ANSWER `False`. This is the fail-safe the two rulings
    above would defeat if it read as a guess instead of a lookup: `store/orders.py`'s header
    already argues at length that a closed vocabulary compared against an open-ended feed
    string refuses a marketplace that learns a new word, and D113's own history is exactly
    that mistake made once — `BacklogPrompt` shipped as `status !== 'Ready to Ship'`, which
    would have swept a live order into a bulk close on sight of any string it had never seen.
    Recognising a SHORT, MEASURED set and falling through on everything else means an
    unrecognised status leaves the order OPEN — visible to a human, exactly where it already
    was — rather than silently vanishing from the screen the operator is reading.

    Ruling 3 — `Completed - Paid` — IS DELIBERATELY NOT IN THIS SET. That status is not
    terminal by this function's own reasoning: TCGplayer's payment having cleared says
    nothing about whether the card has shipped, so an order sitting at `Completed - Paid`
    stays open exactly as it did before this function existed. The owner's ruling that those
    513 orders are a one-time backlog is a RECONCILE, not a status this pipeline can read as
    closed on an ongoing basis, and that is separate work this function does not do.
    """
    return str(status or "").strip().casefold() in TERMINAL_STATUSES


# The separator between the feed and the order's own number. The KEY is
# `{source}:{order_number}`, split on the FIRST colon, which is why `source` may not
# contain one and `order_number` may: without that asymmetry a source `a:b` with order `c`
# and a source `a` with order `b:c` are one key, and two different orders share one record.
SEPARATOR = ":"


def now() -> str:
    """UTC to the millisecond — `store/master.py:now`'s format, deliberately.

    Not imported from there: this module holds no other dependency on `master` and one
    function's worth of duplication is cheaper than an import that invites a second. The
    FORMAT is what matters, because `pipeline/orders.py:order_sequence` compares
    `placed_at` as a string on the stated grounds that ISO-8601 UTC sorts lexically, and a
    stamp written here in another shape would break that silently.
    """
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def fold_number(number: Any) -> str:
    """An order number folded to compare, as `name_ship_tos_by_number` folds it."""
    return str(number or "").strip().casefold()


def today() -> str:
    """The US Central day: the day an order's row shows, and the day a cutoff is compared with."""
    return clock.central_day(clock.now()).isoformat()


class BadOrderKey(ValueError):
    """A source or order number that cannot make an unambiguous key."""


class UnknownOrder(KeyError):
    """A fulfilment recorded against an order this ledger has never ingested."""


class UnknownOrderLine(KeyError):
    """A fulfilment recorded against a SKU that is not a line on that order."""


class DuplicateOrderLine(ValueError):
    """One order carrying two lines with the same SKU.

    REFUSED RATHER THAN MERGED, and refused rather than allowed. Fulfilment is keyed by
    SKU because that is the only line identifier stable across two ingests — a line's
    POSITION in the list is whatever order the feed happened to serialise it in — so two
    lines sharing a SKU make "how many of this have we pulled" a question with two answers
    and no way to tell which one a count belongs to.

    Summing the quantities was the alternative and is worse: a merged line loses which of
    the two was filled, so a partially shipped order reads as one line half done rather
    than as one line done and one not started. A TCGplayer SKU encodes product, printing,
    condition and language, so one order carrying two of them is the feed telling us
    something, and swallowing it is how that stops being visible.
    """


class CopyAlreadyPulled(ValueError):
    """One physical copy recorded against two lines. The failure this module exists for."""


class CopyNotIdentifiable(ValueError):
    """A pull of a copy carrying no `capture_id`, so it cannot be made idempotent."""


class OverFulfilled(ValueError):
    """A pull that would record more copies against a line than the buyer ordered."""


class LineNotOwed(ValueError):
    """A write against a line this store owes nothing on: its order is canceled, or the line is
    stood down. `Ledger.writable_line` raises one of the two subclasses; a caller that maps
    refusals catches this base and reads the subclass for the reason."""


class OrderCanceled(LineNotOwed):
    """The feed says the order is canceled, so no buyer will receive a copy recorded against it."""


class LineStoodDown(LineNotOwed):
    """The operator stood this line down (D113): the store has stopped accounting for it."""


def order_key(source: str, number: str) -> str:
    """`{source}:{order_number}`, folded and stripped to compare, never to store.

    D20's rule for a box name, one register over and for the same reason: `TCGplayer` and
    `tcgplayer` are one marketplace to a person, so they must be one key, and what is
    written down is what the feed actually said. The record keeps `source` and `number`
    verbatim beside the key; only the key is normalised, and only for looking up.

    `source` MAY NOT CONTAIN THE SEPARATOR — see its comment. Both halves must be non-empty,
    because a key with an empty half collides with every other key with an empty half.
    """
    left = str(source).strip()
    right = str(number).strip()
    if not left or not right:
        raise BadOrderKey(f"Source {source!r} and number {number!r} must both be non-empty")
    if SEPARATOR in left:
        raise BadOrderKey(
            f"Source {left!r} contains {SEPARATOR!r}, which is the key separator — the key "
            f"is split on the FIRST one, so a source carrying it makes two different orders "
            f"share a record. An order NUMBER may contain it."
        )
    return f"{left.casefold()}{SEPARATOR}{right.casefold()}"


@dataclass
class OrderLine:
    """One line of one order, as the feed reported it. FEED-OWNED.

    Replaced wholesale by `ingest`, so nothing this module computes may be stored here.
    `sku` and `quantity` are what the pick turns on; the rest is the feed's own words, kept
    so a screen can show the buyer's description beside the position. None of it is a join
    key and none of it may become one — `CLAUDE.md` forbids joining on a product name
    because that column inconsistently embeds numbers, and the rule is not weaker for being
    one package down.
    """

    sku: str
    quantity: int = 1
    name: Optional[str] = None
    number: Optional[str] = None
    printing: Optional[str] = None
    condition: Optional[str] = None
    rarity: Optional[str] = None
    unit_price: Optional[str] = None
    # `pipeline/orders.py`'s `LINE_KINDS`, unvalidated here on purpose — see the header.
    # None is "the feed said nothing", which the resolver reads as its own default.
    kind: Optional[str] = None


@dataclass
class LineProgress:
    """What WE have recorded against one line. OURS — `ingest` cannot reach it.

    `fulfilled` is the authority and is a COUNT. `copies` is the capture ids of those of
    them we could identify, which is what makes a repeated pull a no-op; it is a SUBSET
    rather than a second spelling of the count, so `fulfilled` may legitimately exceed
    `len(copies)` if a copy is ever recorded without one.

    A COPY IS RECORDED WITHOUT ONE BY `record_fill`, AND `by_hand` IS HOW MANY. The sentence
    above anticipated this from the beginning and nothing wrote it until 2026-09-06, which
    left three real orders permanently open — a sealed Holiday Calendar, a sealed Double Pack
    Set and a $404 single this store never photographed. None of them can ever have a
    `capture_id`, so `record_pull` — which requires one, for reasons that are right — could
    never close them, and no other writer existed. See D113.

    THE INVARIANT IS `fulfilled == len(copies) + by_hand`, and FOUR methods maintain it:
    `record_pull` and `forget_pull` move `fulfilled` with `copies`, `record_fill` and
    `forget_fill` move it with `by_hand`. Nothing else in this module writes any of the
    three, so they can only come apart in those four places — the same property the two-map
    split gives the file as a whole, one register down. `Ledger.progress_drift` reports any
    row where it does not hold, and T7 asserts that report is empty.

    `reason` SAYS WHY A HAND-FILL WAS HONEST and is never inferred. `kind` is the operator's
    own classification of the line, and it lives HERE rather than on `OrderLine` for the
    reason this whole map exists: `ingest` replaces an order record wholesale, so a kind
    written onto the feed's copy is destroyed by the next sync that sees any change — which
    is the defect the header describes for a fulfilment count, in a second currency.
    """

    fulfilled: int = 0
    copies: List[str] = field(default_factory=list)
    at: Optional[str] = None
    # Left unvalidated here on purpose, exactly as `OrderLine.kind` is and for the header's
    # reason: this module is a document. The door validates — `server/capture_server.py`
    # refuses a reason outside `FILL_REASONS` and a kind outside `LINE_KINDS` before either
    # reaches a write.
    by_hand: int = 0
    reason: Optional[str] = None
    kind: Optional[str] = None
    # THE STAND-DOWN, AND IT IS NOT A COUNT. `closed_at` set means this line needs nothing
    # further from this store even though `outstanding` may still be positive — the copies
    # are not claimed to have gone, they are simply no longer this store's to account for.
    # Derived `closed` rather than a second boolean, so a flag and a stamp cannot disagree.
    closed_at: Optional[str] = None
    closed_reason: Optional[str] = None
    # "Shipped elsewhere" was pressed over this line when it owed nothing, so it was not stood
    # down. `Ledger.never_shipped` still reads the press, until the Undo of its stand-down (`reopen_line`).
    shipped_said: bool = False
    # WHEN EACH PULL AND EACH HAND FILL WAS RECORDED, where that was before `at` (`_move_at`): a copy
    # with no time of its own was recorded at `at`. `filled_at` is oldest first.
    pulled_at: Dict[str, str] = field(default_factory=dict)
    filled_at: List[str] = field(default_factory=list)
    # [FROM, TO, KIND, COPIES] FOR EACH TIME THE LINE OWED FEWER COPIES THAN IT DOES NOW, written by
    # the act that ended it: a pull or a hand fill undone, or a stand-down reopened (`stands_for`).
    idle: List[List[Any]] = field(default_factory=list)

    @property
    def spans(self) -> List[List[Any]]:
        """`idle`, and each pull the line still holds, from when it was made with no end."""
        held = [[self.pulled_at.get(copy) or self.at, None, SPAN_PULL, 1] for copy in self.copies]
        return [*self.idle, *held]

    @property
    def fill_times(self) -> List[Optional[str]]:
        """When each hand fill the line still holds was recorded, oldest first."""
        return [*self.filled_at, *[self.at] * max(0, int(self.by_hand) - len(self.filled_at))]

    @property
    def is_empty(self) -> bool:
        """Whether this row records nothing at all.

        A row in this state is indistinguishable from no row — `recorded` invents an empty
        one for a caller that asks about a line nobody has touched — so keeping it is pure
        cost, and `progress`'s own docstring calls it what it is: a row claiming a pull that
        never happened. The reversals below drop one rather than leave it.

        `at` IS NOT READ HERE, deliberately. It is the stamp of whatever last happened, and a
        row whose every fact has been reversed is empty however recently it was emptied.
        """
        return (
            int(self.fulfilled) == 0
            and int(self.by_hand) == 0
            and not self.copies
            and self.kind is None
            and self.closed_at is None
            and not self.idle
            and not self.shipped_said
        )

    @property
    def closed(self) -> bool:
        """Whether this line has been stood down. Derived, never stored.

        A stored boolean beside the stamp is two answers to one question, and the pair goes
        out of step the first time somebody clears one of them.
        """
        return self.closed_at is not None


@dataclass
class OrderRecord:
    """One order: what the feed said about it. Its fulfilment lives in the other map."""

    source: str
    number: str
    placed_at: Optional[str] = None
    # THE FEED'S OWN WORD, VERBATIM AND UNVALIDATED. A closed vocabulary here would refuse
    # a marketplace that learned a new status, and deciding what "open" means from a
    # marketplace's status string is the guessing `CLAUDE.md` forbids. `Ledger.unfulfilled`
    # answers the question this ledger actually owns — which orders still owe copies —
    # out of its own two halves rather than out of somebody else's noun.
    status: Optional[str] = None
    # THE BUYER'S NAME, ONE OF THE TWO FACTS ABOUT A PERSON THIS LEDGER HOLDS (D193). A
    # display name, feed-owned exactly like `status` — it lives in `_content`, a change
    # stamps `changed_at`, and `ingest` replaces it wholesale on every sync. `None` means
    # the feed said nothing THIS TIME, which a paste routinely does; `Ledger.ingest` carries
    # the incumbent's name across in that case rather than erasing one the fetch wrote — see
    # its own docstring for why that carry-over is not the same rule as `first_seen`'s.
    buyer: Optional[str] = None
    lines: List[OrderLine] = field(default_factory=list)
    # THE ONE FIELD `ingest` PRESERVES rather than replaces, and the header says why it is
    # allowed to be an exception: losing a date is cosmetic. `Queue.upsert` preserves
    # `first_seen` for the same reason and by the same mechanism.
    first_seen: str = ""
    # Stamped only where an ingest found the feed's content DIFFERENT — never on a sync
    # that learned nothing, which is what keeps an unchanged re-ingest byte-identical.
    changed_at: Optional[str] = None
    # THE NAME THE PARCEL GOES TO (D193), which is not always the buyer's: a gift or a
    # forwarded order has two people. Feed-owned content exactly like `buyer` — in `_content`,
    # a change stamps `changed_at`, and `ingest` carries the incumbent's across when the
    # incoming record says `None`. Last in the class so no caller that builds a record by
    # position is shifted. It lives in the stored payload and in no column, so an older row
    # reads back as `None` with no migration (`_parse_order` filters by `__annotations__`).
    ship_to: Optional[str] = None
    # WHETHER THE FEED EVER SAID THIS ORDER SHIPPED, STICKY. `ingest` overwrites `status`, so a
    # shipped order that is later canceled would otherwise read as one that never shipped. Not
    # `_content` (it is derived from the feed's words, never fed), and set only by `ingest`:
    # True once any ingest read a status as shipped (`is_shipped_status`) and never cleared after;
    # False once an ingest saw a known pre-ship status and none since read as shipped; None for an
    # order held before this field existed, or first seen at a cancel, whose history is unknown and
    # must read as shipped (`Ledger.never_shipped`). It lives in the
    # stored payload and in no column, so an older row reads back as `None` with no migration
    # (`_parse_order` filters by `__annotations__`), as `ship_to` does.
    seen_shipped: Optional[bool] = None

    @property
    def key(self) -> str:
        return order_key(self.source, self.number)

    @property
    def wanted(self) -> int:
        return sum(max(0, int(line.quantity)) for line in self.lines)

    def line_for(self, sku: Any) -> Optional[OrderLine]:
        wanted = str(sku).strip()
        for line in self.lines:
            if str(line.sku).strip() == wanted:
                return line
        return None

    @property
    def _content(self) -> Tuple[Any, ...]:
        """What `ingest` compares to decide whether the feed said anything new.

        Every feed-owned field and nothing else. `first_seen` and `changed_at` are excluded
        because they are answers to this comparison — including them would make every
        record differ from itself and restamp the file on every sync, which is the failure
        this comparison exists to prevent.
        """
        return (
            self.source,
            self.number,
            self.placed_at,
            self.status,
            self.buyer,
            self.ship_to,
            tuple(
                (
                    line.sku,
                    line.quantity,
                    line.name,
                    line.number,
                    line.printing,
                    line.condition,
                    line.rarity,
                    line.unit_price,
                    line.kind,
                )
                for line in self.lines
            ),
        )


def _seen_shipped(existing: Optional["OrderRecord"], incoming: "OrderRecord") -> Optional[bool]:
    """`OrderRecord.seen_shipped` after this ingest. A status read as shipped sets it for good, and
    so does a stored status that reads as shipped under an unknown (None) flag: the order was held at
    that word before the field existed. A known pre-ship status settles any other unknown flag to
    False: the feed was read after the field existed and had not shipped the order. Any other word, a
    cancel included, leaves the flag as it was, so a cancel read first, or after an order held before
    the field existed, stays unknown."""
    if is_shipped_status(incoming.status):
        return True
    if existing is None:
        return False if is_pre_ship_status(incoming.status) else None
    if existing.seen_shipped is None:
        if is_shipped_status(existing.status):
            return True
        if is_pre_ship_status(incoming.status):
            return False
    return existing.seen_shipped


def _parse_order(key: Any, record: Any) -> Optional[OrderRecord]:
    """One order from its stored record, or None for one that will not construct.
    `__annotations__` filtering at both levels — see `Ledger.parse`."""
    if str(key).startswith("_") or not isinstance(record, dict):
        return None
    known = {k: v for k, v in record.items() if k in OrderRecord.__annotations__}
    lines = []
    for raw in known.get("lines") or []:
        fields = {k: v for k, v in raw.items() if k in OrderLine.__annotations__}
        try:
            lines.append(OrderLine(**fields))
        except TypeError:
            continue
    known["lines"] = lines
    try:
        return OrderRecord(**known)
    except TypeError:
        return None


def _dump_line(row: LineProgress) -> Dict[str, Any]:
    """One line's stored row. `idle` and the two records of times are stored only where they hold
    something."""
    sparse = ("idle", "pulled_at", "filled_at")
    return {name: value for name, value in asdict(row).items() if name not in sparse or value}


def _move_at(row: LineProgress) -> str:
    """THE ONE MOVE OF `LineProgress.at`. Each pull and hand fill recorded at the old `at` is given
    that time as its own first, so a later write never moves it. Returns the new time."""
    if row.at:
        for copy in row.copies:
            row.pulled_at.setdefault(copy, row.at)
        row.filled_at += [row.at] * max(0, int(row.by_hand) - len(row.filled_at))
    row.at = now()
    return row.at


def _parse_fulfilment(key: Any, per_sku: Any) -> Optional[Dict[str, LineProgress]]:
    """One order's per-SKU progress map, or None where nothing constructs."""
    if str(key).startswith("_") or not isinstance(per_sku, dict):
        return None
    rows: Dict[str, LineProgress] = {}
    for sku, raw in per_sku.items():
        fields = {k: v for k, v in raw.items() if k in LineProgress.__annotations__}
        try:
            rows[str(sku)] = LineProgress(**fields)
        except TypeError:
            continue
    return rows or None


@dataclass
class LabelRow:
    """One TCGTracking label, keyed by the TCGplayer order number alone (D326).

    The Export Shipping file that feeds a label names no marketplace, so this key is not a
    `Ledger.orders` key. A row is first a CLAIM (`claim` set, `answer` None): written in its own
    `Store.write` before the create, so a double press or a reload meets it and buys nothing. The
    answer then replaces it in a second write. `claim` is the marker of the server process that
    holds it. A claim left by an earlier process is retried, because TCGTracking answers a repeat
    `source_order_id` with the label it already made.

    `answer` is TCGTracking's whole create answer minus `pdf_base64`, which is `pdf` (base64) so
    it is not stored twice. A row with `answer` and no `pdf` is a bought label whose PDF fetch failed;
    the PDF is fetched again by the answer's `order_id`, and the label is never bought twice. `scan` is the last scan lookup: `{"at": ..., "answer": {...}}`, or
    `{"at": ..., "status": "tracking_not_found"}` for a lookup that found nothing.

    `pdf_token` is 128 random bits, drawn when the row is claimed and kept through the answer. The
    label PDF is fetched by it and never by order number: a GET is outside the origin gate and the
    label holds an address, so the name must not be guessable. It is an indexed column.
    """

    order: str
    pdf_token: Optional[str] = None
    claim: Optional[str] = None
    answer: Optional[Dict[str, Any]] = None
    pdf: Optional[str] = None
    insured: bool = False
    scan: Optional[Dict[str, Any]] = None
    made_at: Optional[str] = None

    @property
    def made(self) -> bool:
        return self.answer is not None


def _parse_label(key: Any, record: Any) -> Optional[LabelRow]:
    """One label row from its stored record, or None for one that will not construct."""
    if str(key).startswith("_") or not isinstance(record, dict):
        return None
    known = {k: v for k, v in record.items() if k in LabelRow.__annotations__}
    known["order"] = str(key)
    for name in ("answer", "scan"):
        if not isinstance(known.get(name), dict):
            known[name] = None
    known["insured"] = bool(known.get("insured"))
    try:
        return LabelRow(**known)
    except TypeError:
        return None


def _placed_since(placed_at: Optional[str], moment: Optional[str]) -> bool:
    """Whether an order was surely placed at or after `moment`. An order or a moment with no
    readable time is not."""
    first, since = clock.earliest_moment(placed_at), clock.parse(moment)
    return first is not None and since is not None and first >= since


def _shipped_by(record: OrderRecord) -> Optional[datetime]:
    """The latest moment a shipped order's package can have left: when the store last saw the order
    change (`changed_at`), which is no earlier than its placing. None where either time cannot be
    read. NOT THE PLACING: a card captured after an order was placed can still be in its package."""
    placed, seen = clock.latest_moment(record.placed_at), clock.parse(record.changed_at)
    return None if placed is None or seen is None else max(placed, seen)


def _held_by_capture(
    owing: Sequence[Tuple[OrderRecord, int]], captured: Sequence[Optional[str]]
) -> List[Tuple[OrderRecord, int]]:
    """What each order holds. An open order holds all it still owes. A shipped one holds no more
    copies than were captured by the time it can have shipped (`_shipped_by`) and that a shipped
    order before it does not hold: a card captured later cannot have left in that package. What open
    orders hold takes nothing from that bound, since a later copy can still fill an open order.
    `captured` is when each copy on hand was captured. A copy with no capture time counts as captured
    before, and an order with no such time can hold any copy."""
    taken = [clock.parse(stamp) for stamp in captured]
    placed = [(_shipped_by(record), record, owed) for record, owed in owing]
    out: List[Tuple[OrderRecord, int]] = []
    shipped_held = 0
    # THE ORDER WITH THE FEWEST COPIES TO HOLD GOES FIRST, and one with no time can hold any.
    for moment, record, owed in sorted(placed, key=lambda item: (item[0] is None, item[0] or datetime.max)):
        take = owed
        if is_terminal_status(record.status):
            there = sum(1 for at in taken if at is None or moment is None or at <= moment)
            take = min(owed, there - shipped_held)
            shipped_held += max(0, take)
        if take > 0:
            out.append((record, take))
    return out


def stands_for(
    sold_at: datetime,
    placed_at: Optional[str],
    closed_at: Optional[str] = None,
    idle: Sequence[Sequence[Any]] = (),
    quantity: int = 0,
    taken: Sequence[datetime] = (),
) -> bool:
    """THE ONE RULE for whether a card marked sold by hand at `sold_at` can be the card of an order's
    line: the order was placed by then, and a line that was stood down was not closed yet. An order
    with no readable time has no such card, because nothing shows that the mark came after it. A card
    a line holds was pulled (`LineProgress.copies`), so it is that line's and never another's.

    `closed_at` is passed only for the copies the stand-down closed. A copy filled by hand left
    before the close, and its card can be marked at any later time.

    `idle` is `LineProgress.spans`, each [FROM, TO, KIND, COPIES], with no TO while it lasts. A pull
    or fill span is a copy the line held then, by a pull it still holds or by a record since undone,
    so a mark then finds one place fewer. A fill that stands takes no place: its card is a mark. A
    closed span is a stand-down since reopened, when only the COPIES filled by hand could still be
    marked. `taken` is when each card the line already takes was marked. So a card marked while the
    line wanted none is not its card, also once the line wants one again."""
    placed, closed = clock.earliest_moment(placed_at), clock.parse(closed_at)
    if placed is None or sold_at < placed or (closed is not None and sold_at >= closed):
        return False
    spans = [(clock.parse(first), clock.parse(last), kind, int(copies)) for first, last, kind, copies in idle]
    covering = [
        (first, last, kind, copies)
        for first, last, kind, copies in spans
        if first is not None and first <= sold_at and (last is None or sold_at < last)
    ]
    if not covering:
        return True
    room = quantity - sum(copies for _first, _last, kind, copies in covering if kind != SPAN_CLOSED)
    for _first, reopened, kind, filled in covering:
        if kind == SPAN_CLOSED:
            # A FILL UNDONE SINCE THE REOPEN WAS IN THAT COUNT AND WAS NEVER A SALE.
            undone = sum(
                copies
                for _from, until, held, copies in covering
                if held == SPAN_FILL and until is not None and reopened is not None and until >= reopened
            )
            room = min(room, filled - undone)
    # The end of the stretch of time that holds the mark.
    edges = (edge for first, last, _kind, _copies in spans for edge in (first, last))
    end = min((edge for edge in edges if edge is not None and edge > sold_at), default=None)
    return sum(1 for at in taken if end is None or at < end) < room


def _take_marks(
    marks: List[datetime],
    wanted: int,
    placed_at: Optional[str],
    closed_at: Optional[str],
    idle: Sequence[Sequence[Any]],
    quantity: int,
    taken: List[datetime],
) -> int:
    """Move from `marks` to `taken`, this line's cards, oldest first, up to `wanted` that `stands_for`
    the line, and return how many."""
    moved = 0
    for at in list(marks):
        if moved < wanted and stands_for(at, placed_at, closed_at, idle, quantity, taken):
            marks.remove(at)
            taken.append(at)
            moved += 1
    return moved


#: The copies of one line that left with no card pulled (`Ledger.order_sales`): filled by hand, stood
#: down as not shipping, stood down as shipped elsewhere, and on a shipped order nobody answered.
_CARDLESS = ("hand", "dropped", "away", "named")


def _other_readings(
    rows: Sequence[Mapping[str, Any]], marks: Sequence[datetime]
) -> Tuple[List[List[Dict[str, int]]], List[int]]:
    """TWO MORE WAYS TO READ THE SAME MARKS (`Ledger.order_sales`). Each mark, oldest first, goes to one
    copy that `stands_for` can give it. In the first reading that is a copy of the oldest order, and of
    its copies the one that left first. In the second it is a copy that stays on the shelf (stood down
    as not shipping), else one of a shipped order that nobody answered, which can take a mark of any
    later time, else the one that left first. In both, a hand fill takes only a mark made before the fill was recorded,
    because nothing shows that a later mark is its card. Returns each reading as, for each row, how many
    copies of each part are left with no mark, and how many marks the first one gives each row."""
    copies: List[Tuple[int, str, Optional[str]]] = []  # (row, part, when it left, or None)
    for n, item in enumerate(rows):
        copies += [(n, "hand", made) for made in item["fills"][len(item["fills"]) - item["hand"] :]]
        copies += [(n, part, item["closed_at"]) for part in ("dropped", "away") for _ in range(item[part])]
        copies += [(n, "named", None)] * item["named"]

    by_order = sorted(copies, key=lambda copy: (copy[0], copy[2] is None, copy[2] or ""))
    by_part = sorted(copies, key=lambda copy: (copy[1] != "dropped", copy[1] != "named", copy[2] or ""))
    readings, counts = [], []
    for left in (by_order, by_part):
        taken: List[List[datetime]] = [[] for _ in rows]
        counts.append(taken)
        for at in marks:
            for place, (n, _part, closed) in enumerate(left):
                item = rows[n]
                if stands_for(at, item["record"].placed_at, closed, item["idle"], item["quantity"], taken[n]):
                    del left[place]
                    taken[n].append(at)
                    break
        readings.append(
            [{part: sum(1 for n, of, _ in left if (n, of) == (row, part)) for part in _CARDLESS} for row in range(len(rows))]
        )
    return readings, [len(mine) for mine in counts[0]]


class OrderedLine(NamedTuple):
    """One order's line of one SKU, not canceled: how many copies it bought, the capture ids of the
    cards pulled for it, how many were filled by hand, and how many `Ledger.bought` holds for it."""

    placed_at: Optional[str]
    quantity: int
    pulled: Tuple[str, ...]
    by_hand: int
    closed_at: Optional[str]
    closed_reason: Optional[str]
    read: bool  # the live reading in use is new enough to show this order
    idle: Sequence[Sequence[Any]]  # `LineProgress.spans`
    held: int

    @property
    def cardless(self) -> List[Optional[str]]:
        """The copies with no card pulled here, each as the close that bounds a hand mark for it
        (`stands_for`): those the stand-down closed, then those filled by hand, with none."""
        missing = max(0, self.quantity - len(self.pulled))
        filled = min(missing, self.by_hand)
        return [self.closed_at] * (missing - filled) + [None] * filled

    @property
    def given_back(self) -> int:
        """The copies a canceled or refunded stand-down leaves in the box (`gives_back`)."""
        return sum(1 for closed in self.cardless if closed is not None) if gives_back(self.closed_reason) else 0

    def leaves(self, marked: int) -> int:
        """The copies of this line that leave a send claim, where `marked` of them have a card marked
        sold by hand. A copy leaves only where something else accounts for it: a card pulled or marked
        sold, a copy `Ledger.bought` holds, or one given back. Any other copy went out with no card
        recorded, so the claim keeps it and no count offers it."""
        return min(self.quantity, len(self.pulled) + self.held + max(marked, self.given_back) + self.by_hand)


class Bought(NamedTuple):
    """`Ledger.bought`'s answer for one SKU: the orders that still owe copies, oldest first with how
    many each, each hand mark that stands for one of an order's copies, as (when the mark was
    made, when that order was placed), and every order line of the SKU."""

    orders: Tuple[Tuple[OrderRecord, int], ...] = ()
    marks: Tuple[Tuple[datetime, Optional[str]], ...] = ()
    lines: Tuple[OrderedLine, ...] = ()

    @property
    def copies(self) -> int:
        return sum(count for _, count in self.orders)

    @property
    def unseen(self) -> int:
        """The copies still owed by open lines that the reading cannot show. The reading counts each
        of them live, so a card sold by hand is not one of them."""
        return sum(
            max(0, line.quantity - len(line.pulled) - line.by_hand)
            for line in self.lines
            if not line.read and line.closed_at is None
        )

    @property
    def undated_fills(self) -> int:
        """The copies filled by hand on orders with no readable time. `stands_for` gives such an
        order no card, but a card marked sold can be one of these, so it lowers no count."""
        return sum(
            min(line.by_hand, max(0, line.quantity - len(line.pulled)))
            for line in self.lines
            if clock.earliest_moment(line.placed_at) is None
        )

    def marks_after(self, read: Optional[datetime], since: Optional[str] = None) -> List[datetime]:
        """When each hand mark after `read` was made. With `since`, only those that stand for an order
        placed since it."""
        if read is None:
            return []
        return [at for at, placed in self.marks if at > read and (since is None or _placed_since(placed, since))]

    def marked_after(self, read: Optional[datetime]) -> int:
        """How many hand marks were made after `read`."""
        return len(self.marks_after(read))

    def taken_from(
        self,
        claim: int,
        sold: Sequence[Optional[str]],
        since: Optional[str],
        later: Sequence[Sequence[Any]],
        by_hand: Sequence[Optional[str]],
    ) -> int:
        """The copies of a claim of `claim` that these orders have bought, for a claim whose first
        send recorded no reading (a claim that did is counted by `cli/resolve.py` `_claim_out`).
        `sold` is when each sold copy sold, `since` is `Listing.claim_since`, `later` is
        `Listing.later_sends` and `by_hand` is when each copy that no line pulled sold.

        A CANCELED OR REFUNDED LINE'S STOOD-DOWN COPIES STAY OFF THE CLAIM, so they are free again. A line
        stood down for any other reason takes none, because its copies went out (`gives_back`). A card
        sold by hand that `stands_for` the line is that line's card, and `sold` already counts it.

        An order takes only where it is surely placed at or after `since`, and takes none of the
        copies that a send made after it was placed added. It takes from the copies live first: at
        the first such send, only what the claim held past the live figure can be left to it."""
        sends = [(clock.parse(at), added, live) for at, added, _send, live, _read in later]
        start = clock.parse(since)
        bought = [(order.placed_at, count) for order, count in self.orders]
        loose = sorted(at for at in (clock.parse(stamp) for stamp in by_hand) if at is not None)
        for line in self.lines:
            if not line.read or not gives_back(line.closed_reason):
                continue
            took: List[datetime] = []
            left = sum(
                1
                for closed in line.cardless
                if not _take_marks(loose, 1, line.placed_at, closed, line.idle, line.quantity, took)
                and closed is not None  # a copy filled by hand went out
            )
            bought.append((line.placed_at, left))
        mine: List[Tuple[datetime, int]] = []
        for placed_at, count in bought:
            placed = clock.earliest_moment(placed_at)
            if placed is not None and start is not None and placed >= start:
                mine.append((placed, count))
        taken = 0
        # OLDEST FIRST: the order with the fewest copies to take from takes first.
        for first, count in sorted(mine):
            after = [send for send in sends if send[0] is None or first < send[0]]
            if after:
                sent_at, _, live = after[0]
                before = [at for at in sold if sent_at is None or (clock.parse(at) or sent_at) <= sent_at]
                room = claim - sum(added for _, added, _ in after) - len(before) - live
            else:
                room = claim - len(sold)
            taken += max(0, min(count, room - taken))
        return taken


@dataclass
class IngestReport:
    """What one sync did. Counts, so a caller can say it out loud without re-deriving it."""

    added: int = 0
    changed: int = 0
    unchanged: int = 0

    @property
    def total(self) -> int:
        return self.added + self.changed + self.unchanged

    @property
    def wrote_nothing(self) -> bool:
        """True when this sync learned nothing — the second press of the button."""
        return self.added == 0 and self.changed == 0

    @property
    def summary(self) -> str:
        return (
            f"{self.total} order(s): {self.added} new, {self.changed} changed, "
            f"{self.unchanged} unchanged"
        )


@dataclass
class NameReport:
    """What one names-only backfill did. `IngestReport`'s shape, one register narrower.

    `named` and `unchanged` between them account for every order this ledger already holds;
    `unknown` is an order the caller named that this ledger has never ingested — counted
    rather than silently dropped, and NEVER created (`name_buyer` refuses to). A backfill
    that raced ahead of an ingest, or a stray number in a hand-typed list, both land here
    rather than minting a placeholder order with a name and no lines.
    """

    named: int = 0
    unchanged: int = 0
    unknown: int = 0

    @property
    def total(self) -> int:
        return self.named + self.unchanged + self.unknown

    @property
    def summary(self) -> str:
        return (
            f"{self.total} name(s): {self.named} named, {self.unchanged} unchanged, "
            f"{self.unknown} unknown"
        )


class OrderSale(NamedTuple):
    """One order's share of the copies of one SKU that sold (`Ledger.order_sales`)."""

    order: OrderRecord
    owed: int  # copies an open order still owes, whose cards are on the shelf
    unpulled: int  # copies that sold with no card pulled or marked sold
    named: int  # of `unpulled`, those of a shipped order that nobody has answered
    marks: Tuple[datetime, ...]  # when each card marked sold by hand that this order accounts for was marked
    pulled: Tuple[str, ...]  # the capture ids pulled for its line
    in_turn: int  # the marks this order takes when each goes to the oldest order that can take it

    @property
    def marked(self) -> int:
        return len(self.marks)


@dataclass
class Ledger:
    """Two maps, and the split between them is the guard — see the header. `orders.json`
    until D88; the `orders` and `fulfilment` tables of `store.sqlite` since."""

    orders: "Rows" = field(default_factory=lambda: Rows(Ledger.ORDERS))
    fulfilment: "Rows" = field(default_factory=lambda: Rows(Ledger.FULFILMENT))
    labels: "Rows" = field(default_factory=lambda: Rows(Ledger.LABELS))
    # WHEN THE LAST COMPLETE ORDER SYNC ENDED (`last_sync`), a `meta` row (`store/db.py`) and never
    # a field of an order. `synced_at` is set only by `record_sync`, and `Store.write` stores it.
    # `read_synced_at` reads the stored one when asked, so a snapshot costs no statement for it.
    synced_at: Optional[str] = None
    read_synced_at: Callable[[], Optional[str]] = field(default=lambda: None)
    # THE HELD ORDERS THAT SYNC COULD NOT READ, by key, a second `meta` row. Set and read as
    # `synced_at` is.
    sync_unread: Optional[List[str]] = None
    read_sync_unread: Callable[[], List[str]] = field(default=lambda: [])

    # THE TWO TABLES (D88), and the split the header argues survives the move exactly:
    # `ingest` still cannot name `fulfilment`, because it is a different mapping bound to
    # a different table. A fulfilment row is one order's whole per-SKU map, which is the
    # unit `record_pull` reads and writes.
    ORDERS: ClassVar[TableSpec] = TableSpec(
        "orders",
        parse=lambda key, record: _parse_order(key, record),
        dump=asdict,
        columns=lambda record: {
            "source": record.source,
            "number": record.number,
            "status": record.status,
        },
        column_names=("source", "number", "status"),
    )
    FULFILMENT: ClassVar[TableSpec] = TableSpec(
        "fulfilment",
        parse=lambda key, record: _parse_fulfilment(key, record),
        dump=lambda rows: {sku: _dump_line(row) for sku, row in sorted(rows.items())},
        columns=lambda rows: {},
        column_names=(),
    )
    # THE TCGTracking LABELS (D326), one row per TCGplayer order number. Another mapping bound to
    # another table, so `ingest` still cannot name it.
    LABELS: ClassVar[TableSpec] = TableSpec(
        "labels",
        parse=lambda key, record: _parse_label(key, record),
        dump=asdict,
        columns=lambda record: {"pdf_token": record.pdf_token},
        column_names=("pdf_token",),
    )

    def __post_init__(self) -> None:
        if not isinstance(self.orders, Rows):
            self.orders = Rows(Ledger.ORDERS, objects=dict(self.orders))
        if not isinstance(self.fulfilment, Rows):
            self.fulfilment = Rows(Ledger.FULFILMENT, objects=dict(self.fulfilment))
        if not isinstance(self.labels, Rows):
            self.labels = Rows(Ledger.LABELS, objects=dict(self.labels))

    # ------------------------------------------------------------------ (de)serialising

    @classmethod
    def parse(cls, payload: Optional[Dict[str, Any]]) -> "Ledger":
        """Rebuild from JSON, dropping every field the dataclasses do not declare.

        `__annotations__` FILTERING AT ALL THREE LEVELS, and the reason is the one
        `store/master.py:parse` records: a field written but not declared is served,
        persisted, and SILENTLY DROPPED on the next reload, so the value looks live right
        up until the process restarts. `OrderLine` and `LineProgress` are nested, so
        filtering only the record would let exactly that through one level down.

        A record that cannot be constructed is SKIPPED rather than raising, which is
        `Queue.parse`'s rule: one malformed order must not take the whole ledger — and with
        it every other order's fulfilment count — off the screen.
        """
        payload = payload or {}
        orders: Dict[str, OrderRecord] = {}
        fulfilment: Dict[str, Dict[str, LineProgress]] = {}
        labels: Dict[str, LabelRow] = {}

        for key, record in (payload.get("labels") or {}).items():
            label = _parse_label(key, record)
            if label is not None:
                labels[str(key)] = label

        for key, record in (payload.get("orders") or {}).items():
            parsed = _parse_order(key, record)
            if parsed is not None:
                orders[str(key)] = parsed

        for key, per_sku in (payload.get("fulfilment") or {}).items():
            rows = _parse_fulfilment(key, per_sku)
            if rows:
                fulfilment[str(key)] = rows

        return cls(
            orders=Rows(cls.ORDERS, objects=orders),
            fulfilment=Rows(cls.FULFILMENT, objects=fulfilment),
            labels=Rows(cls.LABELS, objects=labels),
        )

    def to_payload(self) -> Dict[str, Any]:
        return {
            "version": VERSION,
            "orders": {key: asdict(record) for key, record in sorted(self.orders.items())},
            "fulfilment": {
                key: {sku: _dump_line(row) for sku, row in sorted(rows.items())}
                for key, rows in sorted(self.fulfilment.items())
            },
            "labels": {key: asdict(row) for key, row in sorted(self.labels.items())},
        }

    def __len__(self) -> int:
        return len(self.orders)

    # ------------------------------------------------------------------------- the labels

    def claim_label(self, order: str, marker: str, in_flight: Container[str]) -> bool:
        """Take `order` for a create, or say it is not ours to take (D326).

        False when a label is already made, or when a press in THIS process is still making it or
        holds its unwritten answer (`in_flight` names those orders). Any other claim is replaced: a claim from another process
        belongs to a press that died, and so does one of this process's whose release write
        failed. A retried create is safe because TCGTracking dedups on `source_order_id`.
        """
        row = self.labels.get(order)
        if row is not None and (row.made or (row.claim == marker and order in in_flight)):
            return False
        self.labels[order] = LabelRow(order=order, pdf_token=secrets.token_hex(16), claim=marker)
        return True

    def release_label(self, order: str, marker: str) -> None:
        """Drop `marker`'s claim on `order` if it still holds it, so a refused press blocks nothing."""
        row = self.labels.get(order)
        if row is not None and not row.made and row.claim == marker:
            del self.labels[order]

    def record_label(self, order: str, answer: Dict[str, Any], pdf: Optional[str], insured: bool) -> LabelRow:
        """Replace the claim with the made label, keeping the claim's `pdf_token`. `pdf` is None when
        the create answered with no PDF yet: the label is bought, `record_label_pdf` adds the bytes."""
        held = self.labels.get(order)
        token = (held.pdf_token if held is not None else None) or secrets.token_hex(16)
        row = LabelRow(order=order, pdf_token=token, answer=answer, pdf=pdf, insured=insured, made_at=now())
        self.labels[order] = row
        return row

    def record_label_pdf(self, order: str, pdf: str) -> None:
        """Add the PDF (base64) to a made label that has none."""
        row = self.labels.get(order)
        if row is not None and row.made and not row.pdf:
            row.pdf = pdf

    def record_scan(self, order: str, scan: Dict[str, Any]) -> None:
        row = self.labels.get(order)
        if row is not None and row.made:
            row.scan = scan

    def made_labels(self) -> List[LabelRow]:
        """Every made label, by order number. A claim is not one."""
        return sorted((row for row in self.labels.values() if row.made), key=lambda row: row.order)

    # ------------------------------------------------------------------------- the feed

    def ingest(self, records: Iterable[OrderRecord]) -> IngestReport:
        """Upsert what the feed said. Writes NOTHING else — see the header's second rule.

        It touches `self.orders` and nothing further: not a card, not a listing count, not
        `self.fulfilment`. Re-ingesting an unchanged order is therefore a no-op down to the
        byte, which is what makes pressing sync twice safe by construction rather than by a
        guard.

        FIVE FIELDS ARE CARRIED ACROSS FROM THE INCUMBENT. `first_seen` is carried because
        losing a date is cosmetic; `status`, `placed_at`, `buyer` and `ship_to` are carried
        under one narrower condition — only when the INCOMING record says nothing at all (the
        field is `None`) — because a hand-typed paste routinely omits what the fetch already
        wrote, and a paste that erased it would reopen a canceled order. A fetch that DOES
        carry one still overwrites: the feed is the authority whenever it speaks.

        `seen_shipped` is the one other carried field: set here from each status the feed
        sends, never from the record a caller built, and never cleared (`_seen_shipped`).

        `changed_at` is stamped only where the content actually moved.
        """
        report = IngestReport()
        for record in records:
            key = record.key
            existing = self.orders.get(key)
            self._check_lines_unique(record)

            # READ BEFORE THE CARRY, so a held status carried across is not read as the feed's.
            record.seen_shipped = _seen_shipped(existing, record)

            if existing is not None:
                for name in ("status", "placed_at", "buyer", "ship_to"):
                    if getattr(record, name) is None:
                        setattr(record, name, getattr(existing, name))

            if existing is None:
                record.first_seen = record.first_seen or today()
                record.changed_at = record.changed_at or now()
                self.orders[key] = record
                report.added += 1
                continue

            if record._content == existing._content:
                # Nothing new. The incumbent is left exactly as it is — not re-assigned,
                # not re-stamped — so this file's bytes do not move. The one exception is an
                # unknown `seen_shipped` settling to False on a pre-ship read.
                if existing.seen_shipped is None and record.seen_shipped is False:
                    existing.seen_shipped = False
                report.unchanged += 1
                continue

            record.first_seen = existing.first_seen or record.first_seen or today()
            record.changed_at = now()
            self.orders[key] = record
            report.changed += 1
        return report

    def name_buyer(self, source: str, number: str, buyer: str) -> str:
        """Attach a buyer's display name to an order this ledger already holds.

        RETURNS ONE OF THREE WORDS RATHER THAN RAISING, because a caller of this method is
        almost always working a LIST — `POST /orders/names` sends up to
        `ORDER_NAMES_LIMIT` at once — and a name against an order that shipped last month or
        was never fetched here is not a defect in the request, it is an ordinary fact about
        a backfill running against a moving ledger. `"unknown"` says so rather than raising
        and abandoning the rest of the batch.

        REFUSES TO CREATE AN ORDER, on the same ground `record_pull` and `record_fill`
        refuse to: an order minted from a name-and-number pair with no lines behind it is a
        purchase nobody can pick, and it would sit in `self.orders` forever answering
        `wanted == 0` to every reader that assumes an order has at least one line.

        `"unchanged"` when the stored name already equals what was sent, stripped — the same
        byte-identical-on-a-repeat promise `ingest` makes, because the steady-state press
        (D193's `POST /orders/fetch` `names` list) is built to send
        exactly the orders that would NOT be unchanged, but a hand-built list or a race with
        a concurrent fetch can still repeat one, and a repeat must cost nothing.

        A NAME WRITE DOES NOT STAMP `changed_at`: that is when an order was read, and a name is
        not an order read.
        """
        return self._name_field(source, number, "buyer", buyer)

    def name_ship_to(self, source: str, number: str, ship_to: str) -> str:
        """Attach the ship-to name to an order this ledger already holds. `name_buyer`'s twin.

        Same three answers, same refusal to create an order, and like it no `changed_at`
        stamp, for the same reasons. The name is first and last as the feed gave it,
        stripped and otherwise untouched: no recasing, because a recased name is a different
        string from the one on the buyer's order, and nothing here may say which one is right.
        """
        return self._name_field(source, number, "ship_to", ship_to)

    def _name_field(self, source: str, number: str, attribute: str, value: str) -> str:
        """The one body behind `name_buyer` and `name_ship_to`: a person-name field on a held order."""
        try:
            key = order_key(source, number)
        except BadOrderKey:
            return "unknown"
        record = self.orders.get(key)
        if record is None:
            return "unknown"
        said = str(value).strip() or None
        if getattr(record, attribute) == said:
            return "unchanged"
        setattr(record, attribute, said)
        return "named"

    def name_ship_tos_by_number(self, names: Sequence[Tuple[str, str]]) -> NameReport:
        """The ship-to name for orders an Export Shipping file names, which carries a number alone.

        The export names no marketplace, so an order is matched by its number folded the way
        `order_key` folds it, across every source. A number two records spell is NOT matched
        and is counted `unknown`, because there is no way to tell which sale the row is and a
        guess would put one person's name on another's order (`_order_stamps` makes the same
        refusal for the same reason). An order the ledger does not hold is `unknown` too and
        is never created.
        """
        by_number: Dict[str, Optional[OrderRecord]] = {}
        for record in self.orders.values():
            folded = fold_number(record.number)
            by_number[folded] = None if folded in by_number else record
        report = NameReport()
        for number, ship_to in names:
            record = by_number.get(fold_number(number))
            if record is None:
                report.unknown += 1
                continue
            outcome = self.name_ship_to(record.source, record.number, ship_to)
            if outcome == "named":
                report.named += 1
            elif outcome == "unchanged":
                report.unchanged += 1
            else:
                report.unknown += 1
        return report

    def name_buyers(self, names: Sequence[Tuple[str, str, str]]) -> NameReport:
        """`name_buyer` over a list, mirroring `ingest`'s one-report-for-the-batch shape."""
        report = NameReport()
        for source, number, buyer in names:
            outcome = self.name_buyer(source, number, buyer)
            if outcome == "named":
                report.named += 1
            elif outcome == "unchanged":
                report.unchanged += 1
            else:
                report.unknown += 1
        return report

    @staticmethod
    def _check_lines_unique(record: OrderRecord) -> None:
        seen = set()
        for line in record.lines:
            sku = str(line.sku).strip()
            if sku in seen:
                raise DuplicateOrderLine(
                    f"Order {record.key} carries two lines for SKU {sku!r}; fulfilment is "
                    f"keyed by SKU, so a count against it would have two owners"
                )
            seen.add(sku)

    # -------------------------------------------------------------------- the fulfilment

    def progress(self, key: str, sku: Any) -> LineProgress:
        """This line's progress, creating an empty one only when asked to WRITE.

        Read-only callers want `recorded` below, which invents nothing. This one is the
        writer's accessor and is why `to_payload` prunes: a `fulfilment` entry that exists
        because somebody looked at it is a row claiming a pull that never happened.
        """
        line: LineProgress = self.fulfilment.setdefault(str(key), {}).setdefault(str(sku).strip(), LineProgress())
        return line

    def recorded(self, key: str, sku: Any) -> LineProgress:
        """This line's progress, or an empty one that is NOT stored. Never writes."""
        line: LineProgress = self.fulfilment.get(str(key), {}).get(str(sku).strip(), LineProgress())
        return line

    def fulfilled(self, key: str, sku: Any) -> int:
        return int(self.recorded(key, sku).fulfilled)

    def outstanding(self, key: str, sku: Any) -> int:
        """How many copies this line still owes. Floors at zero — see `over` below."""
        record = self.orders.get(str(key))
        line = record.line_for(sku) if record else None
        if line is None:
            return 0
        return max(0, int(line.quantity) - self.fulfilled(key, sku))

    def over(self, key: str, sku: Any) -> int:
        """How many copies beyond the order this line has recorded. Normally zero.

        `record_pull` REFUSES TO CREATE THIS and this property still exists, because the
        two are different questions. A pull cannot over-fill a line — `OverFulfilled` —
        but a later ingest can REDUCE the quantity underneath a pull that was legitimate
        when it was made, and that state has to be readable rather than a crash. Refuse to
        create it, tolerate and report it where it arises.
        """
        record = self.orders.get(str(key))
        line = record.line_for(sku) if record else None
        if line is None:
            return 0
        return max(0, self.fulfilled(key, sku) - int(line.quantity))

    def never_shipped(self, key: str) -> bool:
        """Whether this order is KNOWN never to have shipped: `seen_shipped` is False, no line was filled
        by hand, closed as shipped elsewhere or pressed as shipped elsewhere once filled, and no label row exists for it. A label is keyed by the
        bare order number (`LabelRow`, D326) as the shipping file spells it, so both sides are folded
        (`fold_number`), and a claim with no answer counts as one, since the create may have gone out.
        False for an unknown order, for one held before `seen_shipped` existed, and for a missing one,
        because "cannot tell" must read as shipped."""
        record = self.orders.get(str(key))
        if record is None or record.seen_shipped is not False:
            return False
        number = fold_number(record.number)
        if any(fold_number(order) == number for order in self.labels):
            return False
        for line in self.fulfilment.get(str(key), {}).values():
            if int(line.by_hand) > 0 or line.closed_reason == CLOSE_SHIPPED_ELSEWHERE or line.shipped_said:
                return False
        return True

    def holder_of(self, capture_id: str) -> Optional[Tuple[str, str]]:
        """`(order key, sku)` this copy is already recorded against, or None.

        The index behind `CopyAlreadyPulled`. Walked rather than cached: this ledger holds
        one record per order rather than per card, and a cached reverse index is a second
        thing to keep true through every write. The walk covers every fulfilment row ever
        written, closed orders included, since rows are never deleted. The first call loads
        them all; later calls in one session walk memory.
        """
        wanted = str(capture_id).strip()
        for key, rows in self.fulfilment.items():
            for sku, row in rows.items():
                if wanted in row.copies:
                    return (key, sku)
        return None

    def record_pull(self, key: str, sku: Any, capture_ids: Sequence[str]) -> int:
        """Record physical copies against one line. Returns how many were NEWLY recorded.

        IDEMPOTENT BY CONSTRUCTION rather than by a caller checking first: a capture id
        already on this line is skipped, so recording the same pull twice records nothing
        and returns 0. That is the same promise `ingest` makes one map over, and it is made
        the same way — by the operation being unable to do the wrong thing rather than by a
        flag saying it must not.

        FIVE REFUSALS, EACH OF WHICH IS A DIFFERENT WAY TO SHIP THE WRONG CARD:

          `OrderCanceled`,      the order is canceled or the line is stood down, so a copy
          `LineStoodDown`       recorded against it would go to a buyer who will never
                                receive it. See `writable_line`; `forget_pull` reads neither.

          `UnknownOrder`        nothing to fulfil. A pull against an order the ledger has
                                never ingested is a screen and a store that disagree, and
                                inventing the order here would put a shipment on record for
                                a purchase nobody can produce.
          `UnknownOrderLine`    the buyer did not order this SKU. Keyed by SKU because that
                                is the only line identity stable across two ingests — see
                                `DuplicateOrderLine`.
          `CopyNotIdentifiable` a copy with no `capture_id`. Refused rather than counted
                                blind: without an identity the pull cannot be made
                                idempotent, and a silent double-pull is the worst outcome
                                this whole feature has. Every record on the owner's store
                                carries one, so this is a guard against a legacy card
                                rather than a common path.
          `CopyAlreadyPulled`   this exact physical card is already recorded against
                                another line. The thing the module exists to prevent, said
                                out loud rather than counted twice.

        `OverFulfilled` is the fifth and is about the LINE rather than about a copy:
        recording four copies against an order for three is a mistake, and there is nothing
        to be gained by clamping it silently — you cannot ship the fourth.

        VALIDATE EVERYTHING, THEN WRITE EVERYTHING, which is D29's rule for the group
        answer and is the reason the loops below are separate. A refusal partway through
        would leave some copies recorded against a pull the operator was told had failed,
        and the ledger would then be the only record that they had gone.
        """
        key = str(key)
        line = self.writable_line(key, sku)

        row = self.recorded(key, sku)
        fresh: List[str] = []
        for raw in capture_ids:
            copy = str(raw).strip() if raw is not None else ""
            if not copy:
                raise CopyNotIdentifiable(
                    f"A copy pulled for order {key} SKU {line.sku} has no stored identity, so the pull was refused "
                    "rather than risk counting it twice."
                )
            if copy in row.copies or copy in fresh:
                # Already recorded against THIS line. The repeated press: skipped, not
                # refused, because the operator's intent has already been honoured.
                continue
            held = self.holder_of(copy)
            if held is not None:
                raise CopyAlreadyPulled(
                    f"That copy is already recorded against order {held[0]} SKU {held[1]}. "
                    f"Recording it again for {key} would send the same card to two buyers."
                )
            fresh.append(copy)

        if not fresh:
            return 0

        if int(row.fulfilled) + len(fresh) > int(line.quantity):
            raise OverFulfilled(
                f"Order {key} ordered {line.quantity} of SKU {line.sku} and has "
                f"{row.fulfilled} recorded; {len(fresh)} more would be "
                f"{int(row.fulfilled) + len(fresh)}"
            )

        stored = self.progress(key, sku)
        _move_at(stored)
        stored.copies.extend(fresh)
        stored.fulfilled = int(stored.fulfilled) + len(fresh)
        return len(fresh)

    def forget_pull(self, key: str, sku: Any, capture_ids: Sequence[str]) -> int:
        """Take copies back off a line. Returns how many were actually removed.

        `record_pull`'s reversal and nothing wider. It removes only ids that are recorded
        against THIS line — an id that is not there is skipped rather than refused, which is
        the same asymmetry `record_pull` applies to a repeated press, and for the same
        reason: a reversal of something that already is not there has nothing left to do.

        IT MOVES `fulfilled` AND `copies` TOGETHER, floored at zero. Nothing else in this
        module may write either, so those two numbers cannot come apart anywhere but here.

        NO WINDOW AND NO CLOCK, which is `Queue.reopen`'s ruling: how long an undo stays
        offered is the screen's business — `app/src/Fulfillment.tsx` decides it for
        mark-sold — because a deadline enforced down here fails the reversal precisely when
        the store is slow to lock, and a ledger file has no way to know what time the tap
        was in any case.
        """
        key = str(key)
        row = self.fulfilment.get(key, {}).get(str(sku).strip())
        if row is None:
            return 0
        wanted = {str(c).strip() for c in capture_ids if c is not None and str(c).strip()}
        going = [copy for copy in row.copies if copy in wanted]
        if not going:
            return 0
        undone = _move_at(row)
        row.idle = [*row.idle, *([row.pulled_at.pop(c), undone, SPAN_PULL, 1] for c in going if c in row.pulled_at)]
        row.copies = [copy for copy in row.copies if copy not in wanted]
        row.fulfilled = max(0, int(row.fulfilled) - len(going))
        return len(going)

    # ------------------------------------------------------------------- the hand-fill

    def _line_or_raise(self, key: str, sku: Any) -> OrderLine:
        """The line `key`/`sku` names, or the refusal saying which half was wrong.

        Lifted out of `record_pull` rather than copied into the three writers below: the two
        refusals are the same two, and a second spelling of `UnknownOrderLine`'s message is
        a second thing to keep true.
        """
        record: Optional[OrderRecord] = self.orders.get(str(key))
        if record is None:
            raise UnknownOrder(f"{str(key)!r} is not in this ledger")
        line = record.line_for(sku)
        if line is None:
            raise UnknownOrderLine(
                f"Order {key} has no line for SKU {str(sku).strip()!r}; it ordered "
                f"{', '.join(str(each.sku) for each in record.lines) or 'nothing'}"
            )
        return line

    def writable_line(self, key: str, sku: Any) -> OrderLine:
        """The line a write that RECORDS something may touch, or the refusal saying why not.

        THE ONE HOME OF "THIS STORE OWES NOTHING ON IT". `record_pull` and `record_fill` call it,
        and so does the line-kind route (`do_order_line_kind`); the label route asks
        `canceled_numbers` for the order half.
        It is `_line_or_raise`'s two refusals, then `OrderCanceled` (the feed's own word, by
        `is_canceled_status`), then `LineStoodDown` (`closed`, the stamp D113 sets).

        THE REVERSALS DO NOT CALL IT. `forget_pull`, `forget_fill` and `reopen_line` read no
        status, so the way back never depends on the state it recovers. `close_line` does not
        either: standing a canceled order's lines down is how it stops being owed.
        """
        line = self._line_or_raise(key, sku)
        record = self.orders[str(key)]
        if is_canceled_status(record.status):
            raise OrderCanceled(
                f"Order {key} is canceled, so nothing more is recorded against it. A copy "
                f"recorded now would be counted as going to a buyer who will never receive it."
            )
        if self.recorded(key, sku).closed:
            raise LineStoodDown(
                f"SKU {line.sku} on order {key} is stood down, so this store has stopped "
                f"accounting for it. Reopen the line first if it should take a copy again."
            )
        return line

    def canceled_numbers(self) -> Set[str]:
        """The folded numbers (`fold_number`) of orders the feed says are canceled, for a caller
        holding a number alone (a shipping export names no marketplace).

        THE SAME MATCH AS `name_ship_tos_by_number`: a number is matched only when exactly one
        record spells it. Two records that spell it are not matched, because the row cannot be
        told to a sale, so the number is left out and no label is refused on a guess.
        """
        spelled: Dict[str, List[OrderRecord]] = {}
        for record in self.orders.values():
            spelled.setdefault(fold_number(record.number), []).append(record)
        return {
            number for number, records in spelled.items()
            if len(records) == 1 and is_canceled_status(records[0].status)
        }

    def record_fill(self, key: str, sku: Any, count: int, reason: str, recovering: bool = False) -> int:
        """Close `count` copies of a line with NO physical card behind them. Returns `count`.

        THE WRITE `record_pull` CANNOT MAKE, AND THE ONE THREE REAL ORDERS NEEDED. That
        method requires a `capture_id` per copy and is right to: a pull moves a card this
        store holds, and an unidentifiable one is a double-shipment waiting to happen. But a
        sealed Holiday Calendar has no card record and never will, and neither has a single
        that shipped from a pile this rig never photographed — so the line could not be
        closed at all, and the order stayed open forever with nothing on any screen able to
        move it. See D113.

        NOT IDEMPOTENT, AND THAT IS THE HONEST SHAPE. `record_pull` is idempotent because a
        `capture_id` is an identity — pressing twice names the same physical card, so the
        second press is nothing. A hand-fill has no identity to compare: two presses are two
        claims about two copies, and there is no fact in the store that can tell a repeat
        from a genuine second copy. So it ADDS, `OverFulfilled` is the ceiling that stops it
        running away, and the reversal below is what a mis-press is undone with. A screen
        that wants press-once semantics gets them by showing what is already recorded, which
        `_order_progress` already ships.

        FIVE REFUSALS, the last two being `writable_line`'s `OrderCanceled` and `LineStoodDown`:

          `UnknownOrder`      nothing to fill. Inventing the order here would put a shipment
                              on record for a purchase nobody can produce — `record_pull`'s
                              own words, and the same hazard.
          `UnknownOrderLine`  the buyer did not order this SKU.
          `OverFulfilled`     recording more than the line ordered. NOT CLAMPED, for
                              `record_pull`'s reason: you cannot ship the fourth.

        `recovering` IS FOR THE STILL-HERE RECOVERY ONLY (`do_mark_sold`). It records that a copy
        which already left for a buyer is no longer a pulled card, so it reads no cancellation
        and no stand-down: a recovery must not depend on the state it recovers. Every new
        write leaves it False.

        A count of zero or less is refused too, and as a `ValueError` rather than a silent
        no-op: nothing on a screen should ever ask for it, so one arriving is a caller bug
        and swallowing it would hide the bug rather than the press.
        """
        count = int(count)
        if count <= 0:
            raise ValueError(f"a hand-fill records at least one copy; got {count}")
        line = self._line_or_raise(key, sku) if recovering else self.writable_line(key, sku)

        row = self.recorded(key, sku)
        if int(row.fulfilled) + count > int(line.quantity):
            raise OverFulfilled(
                f"Order {key} ordered {line.quantity} of SKU {line.sku} and has "
                f"{row.fulfilled} recorded; {count} more would be "
                f"{int(row.fulfilled) + count}"
            )

        stored = self.progress(key, sku)
        _move_at(stored)
        if not recovering:
            # A FILL RECORDED AGAIN AFTER ITS UNDO TAKES THE UNDO BACK: it is the copy of before, with
            # its own time. A span left in place would count that copy a second time, beside the card
            # marked sold that the fill recorded, and turn the line's next card away for good.
            redone = [n for n, span in enumerate(stored.idle) if span[2] == SPAN_FILL][-count:]
            stored.filled_at = sorted(stored.filled_at + [stored.idle[n][0] for n in redone])
            stored.idle = [span for n, span in enumerate(stored.idle) if n not in redone]
        stored.fulfilled = int(stored.fulfilled) + count
        stored.by_hand = int(stored.by_hand) + count
        stored.reason = str(reason).strip() or None
        return count

    def forget_fill(self, key: str, sku: Any, count: int) -> int:
        """Take `count` hand-filled copies back off a line. Returns how many were removed.

        `record_fill`'s reversal, and it can only reach `by_hand`. A line carrying two pulled
        copies and one hand-filled one reverses to two pulled copies — never to one pulled
        and one hand-filled — because the two counts name different acts and this method
        knows only its own. Reversing a PULL is `forget_pull`, which needs the capture ids.

        CLAMPED RATHER THAN REFUSED, which is `forget_pull`'s asymmetry: asking to reverse
        more than is there reverses what is there. A reversal of something that already is
        not there has nothing left to do.

        `reason` IS CLEARED ONLY WHEN THE LAST ONE GOES. It describes the hand-fills on this
        line, so it outlives a partial reversal and dies with the last copy it explained.
        """
        count = int(count)
        row = self.fulfilment.get(str(key), {}).get(str(sku).strip())
        if row is None or count <= 0:
            return 0
        going = min(count, int(row.by_hand))
        if going <= 0:
            return 0
        undone = _move_at(row)
        # THE NEWEST FILLS GO. A sealed product has no card record, so no mark asks about its fill.
        kept = max(0, len(row.filled_at) - going)
        if row.reason != FILL_SEALED:
            row.idle = [*row.idle, *([made, undone, SPAN_FILL, 1] for made in row.filled_at[kept:])]
        del row.filled_at[kept:]
        row.by_hand = int(row.by_hand) - going
        row.fulfilled = max(0, int(row.fulfilled) - going)
        if row.by_hand == 0:
            row.reason = None
        self._drop_if_empty(key, sku)
        return going

    # ------------------------------------------------------------- the operator's claim

    def declare_kind(self, key: str, sku: Any, kind: Optional[str]) -> None:
        """Record what the OPERATOR says this line is. `None` withdraws the claim.

        IT LIVES IN THIS MAP AND NOT ON `OrderLine`, and that is the header's own argument
        rather than a preference. `ingest` replaces an order record wholesale on any content
        change, so a kind written onto the feed's copy survives exactly until the marketplace
        moves the status string — at which point a sealed product silently becomes a single
        again and starts sending the picker to look for it in the boxes. The feed's `kind`
        stays where it is and stays the feed's; this is ours, and `ingest` cannot reach it
        for the same structural reason it cannot reach a count.

        UNVALIDATED HERE, VALIDATED AT THE DOOR — `OrderLine.kind`'s rule exactly, and the
        same one: a closed vocabulary in a document refuses a feed that learned a new product
        category, while an unknown kind stored through the server raises at RESOLVE time and
        takes the whole order screen down for one bad write.

        THIS METHOD REFUSES NEITHER A CANCELED ORDER NOR A STOOD-DOWN LINE, and `writable_line`
        is where those are. The route asks it before a claim (`do_order_line_kind`); a store-level
        caller that declares a kind on a stood-down line is a test's own setup (T7 `check_order_ledger`,
        block 11b), so the refusal is not made here.

        A ROW THAT EXISTS ONLY FOR THIS CLAIMS NO PULL. `progress`'s docstring warns that a
        row created by somebody looking at it is a row claiming a pull that never happened —
        this one carries `fulfilled` 0 and `by_hand` 0 and claims a classification, which is
        a thing the operator did say.
        """
        claimed = str(kind).strip() if kind is not None else ""
        self._line_or_raise(key, sku)
        if not claimed:
            row = self.fulfilment.get(str(key), {}).get(str(sku).strip())
            if row is not None:
                row.kind = None
                self._drop_if_empty(key, sku)
            return
        self.progress(key, sku).kind = claimed

    def declared_kind(self, key: str, sku: Any) -> Optional[str]:
        """The operator's claim about this line, or None. Never the feed's."""
        return self.recorded(key, sku).kind

    def _drop_if_empty(self, key: str, sku: Any) -> None:
        """Delete a row that has come to record nothing, and the order's map with it.

        CALLED BY EVERY REVERSAL, and it is not tidiness: `_parse_fulfilment` faithfully reloads
        every row on the next open, and `recorded` already answers for a line with no row, so an
        all-default one carries no information and costs a store lock's worth of writing on every
        save. A row with an `idle` span is not all-default, so an undone stand-down or hand fill keeps
        its row.
        """
        key = str(key)
        rows = self.fulfilment.get(key)
        if rows is None:
            return
        sku = str(sku).strip()
        row = rows.get(sku)
        if row is None or not row.is_empty:
            return
        del rows[sku]
        if not rows:
            del self.fulfilment[key]

    def close_line(self, key: str, sku: Any, reason: str) -> bool:
        """Stand one line down: it needs nothing further from this store. Returns whether
        anything moved.

        NOT A FILL, AND THE DISTINCTION IS THE ENTRY. `record_fill` adds to `fulfilled` and
        says copies WENT; this touches no count and says only that this store is no longer
        accounting for them. Measured 2026-09-06 on the owner's store: 69 of 83 open orders
        were already shipped by TCGplayer, and many of them shipped using copies still
        sitting in the boxes as `identified`. Hand-filling those would have claimed a copy
        went while leaving the card on the shelf for the next buyer — the count would read
        right and the store would be wrong.

        IT IS PER LINE BECAUSE THE RESOLVER IS. An order-level flag would be a second place
        that decides whether a line is live, and `Ledger.unfulfilled` already walks lines;
        a caller standing a whole order down calls this once per line, which is what
        `server/capture_server.py:do_order_close` does inside one write.

        A LINE CLOSED ALREADY KEEPS ITS FIRST REASON. Closing it again, for that reason or
        another, changes nothing and returns False: the second press may come from a screen
        that has not seen the first. A reason is changed by `reopen_line` and then this.

        The two refusals are `record_fill`'s and for the same reasons.
        """
        line = self._line_or_raise(key, sku)
        said = str(reason).strip()
        row = self.recorded(key, sku)
        if row.closed:
            return False
        stored = self.progress(key, sku)
        stored.closed_at = now()
        stored.closed_reason = said or None
        # `line` is read for the refusals above and deliberately not used to change a count.
        del line
        return True

    def say_shipped(self, key: str, sku: Any) -> bool:
        """Keep that "Shipped elsewhere" was pressed over a line that is not stood down (`never_shipped`).

        Returns whether this press is the one that marked it, so its Undo takes back no earlier press's mark."""
        self._line_or_raise(key, sku)
        row = self.progress(key, sku)
        if row.shipped_said:
            return False
        row.shipped_said = True
        return True

    def reopen_line(self, key: str, sku: Any) -> bool:
        """Undo a stand-down. Returns whether a stand-down was reversed. A line that is not stood down
        loses only its `say_shipped` mark, which is the Undo of a press that closed nothing on it.

        `close_line`'s reversal and nothing wider — it cannot touch a count, so reopening a
        line that was also hand-filled leaves the fill exactly where it was. Reversing THAT
        is `forget_fill`.

        NO WINDOW AND NO CLOCK, which is `forget_pull`'s ruling: how long an undo stays
        offered is the screen's business.
        """
        row = self.fulfilment.get(str(key), {}).get(str(sku).strip())
        if row is None:
            return False
        if not row.closed:
            if row.shipped_said:
                row.shipped_said = False
                self._drop_if_empty(key, sku)
            return False
        if row.closed_reason == CLOSE_SHIPPED_ELSEWHERE:
            # The press that stood this line down also marked the order's pulled lines (`say_shipped`),
            # and its Undo names only the lines it closed. So the mark goes from the whole order.
            for other, held in list(self.fulfilment[str(key)].items()):
                if held.shipped_said:
                    held.shipped_said = False
                    self._drop_if_empty(key, other)
        row.idle = [*row.idle, [str(row.closed_at), now(), SPAN_CLOSED, int(row.by_hand)]]
        row.closed_at = None
        row.closed_reason = None
        self._drop_if_empty(key, sku)
        return True

    def closed_lines(self, key: str) -> int:
        """How many of one order's lines are stood down. For a screen's own sentence."""
        record = self.orders.get(str(key))
        if record is None:
            return 0
        return sum(1 for line in record.lines if self.recorded(key, line.sku).closed)

    def progress_drift(self) -> List[str]:
        """Every row where `fulfilled != len(copies) + by_hand`, said in words.

        THE INVARIANT'S READER. Four methods maintain it and a fifth would break it silently,
        because nothing downstream divides the count back into its two halves — a screen
        drawing "2 of 3 recorded" reads `fulfilled` alone and would be just as confident
        about a number that had come apart. Empty on a healthy ledger; T7 asserts it.

        A LIST RATHER THAN AN ASSERT. This is read from a running server over the owner's own
        store, and a raise here would take the order screen down over an arithmetic slip that
        loses nobody a card.
        """
        out: List[str] = []
        for key, rows in sorted(self.fulfilment.items()):
            for sku, row in sorted(rows.items()):
                parts = len(row.copies) + int(row.by_hand)
                if int(row.fulfilled) != parts:
                    out.append(
                        f"{key} SKU {sku}: fulfilled {row.fulfilled} but "
                        f"{len(row.copies)} copies + {row.by_hand} by hand = {parts}"
                    )
        return out

    # -------------------------------------------------------------------------- reading

    def get(self, key: str) -> Optional[OrderRecord]:
        return self.orders.get(str(key))

    def find(self, source: str, number: str) -> Optional[OrderRecord]:
        try:
            return self.orders.get(order_key(source, number))
        except BadOrderKey:
            return None

    def unfulfilled(self) -> List[OrderRecord]:
        """Every order still owing at least one copy, oldest first.

        THE LEDGER'S OWN QUESTION, computed from its own two halves rather than read off
        the feed's `status` string. Ordered the way `pipeline/orders.py:order_sequence`
        serves them — oldest `placed_at` first, then the key, with a missing stamp sorting
        LAST rather than first, because claiming an undated order is the oldest would hand
        it stock ahead of one we know is older. The two orderings agree on purpose: a
        screen listing what is outstanding and a resolver deciding who gets the last copy
        must not disagree about which order comes first.

        A STOOD-DOWN LINE OWES NOTHING HERE EVEN WHERE `outstanding` IS POSITIVE. That is
        the whole point of `close_line` — see `CLOSE_REASONS` — and it is read here rather
        than subtracted from `outstanding`, because `outstanding` answers "how many copies
        does this line still owe", which is a fact about the ORDER and does not change
        because this store stopped tracking it. Two different questions, two readers.
        """
        out = [
            record
            for key, record in self.orders.items()
            if any(
                self.outstanding(key, line.sku) > 0
                and not self.recorded(key, line.sku).closed
                for line in record.lines
            )
        ]
        return sorted(
            out, key=lambda r: (r.placed_at is None, r.placed_at or "", r.key)
        )

    def open_quantity(self, sku: Any) -> int:
        """One SKU's figure from `open_quantities`."""
        return self.open_quantities().get(str(sku).strip(), 0)

    def open_quantities(self) -> Dict[str, int]:
        """SKU -> the copies open orders still owe: the sales TCGplayer has made that a card in a
        box does not yet show (`server/send_routes._sku_snapshot` subtracts them from the shelf).
        A terminal status owes nothing here (`order_sales` reads the shipped ones), a
        stood-down line owes nothing, and a pulled copy is already sold (`outstanding` counts it
        off), so no copy is counted twice.

        ONE PASS OVER THE ORDERS FOR EVERY SKU: a caller that judges many SKUs asks once."""
        # THE PULLS ARE READ WHOLE, ONCE: asked order by order, each open order costs a statement.
        list(self.fulfilment)
        owed: Dict[str, int] = {}
        for key, record in self.orders.items():
            if is_terminal_status(record.status):
                continue
            for sku in {str(line.sku).strip() for line in record.lines}:
                if not self.recorded(key, sku).closed:
                    owed[sku] = owed.get(sku, 0) + self.outstanding(key, sku)
        return owed

    def pulled_before(self, sku: Any, since: datetime) -> Set[str]:
        """The capture id of each card of `sku` pulled for an order, not canceled, surely placed
        before `since`. TCGplayer's figure had already dropped for such a sale by `since`."""
        wanted = str(sku).strip()
        list(self.fulfilment)
        out: Set[str] = set()
        for key, record in self.orders.items():
            copies = self.recorded(key, wanted).copies
            if not copies or is_canceled_status(record.status):
                continue
            latest = clock.latest_moment(record.placed_at)
            if latest is not None and latest < since:
                out.update(str(copy) for copy in copies)
        return out

    def lines_by_sku(self) -> Dict[str, Dict[str, int]]:
        """SKU -> {key: the quantity ordered} for the orders that carry it and are not canceled, with
        their pulls read. ONE PASS OVER THE ORDERS FOR EVERY SKU, as `open_quantities`."""
        out: Dict[str, Dict[str, int]] = {}
        for key, record in self.orders.items():
            if is_canceled_status(record.status):
                continue
            for line in record.lines:
                out.setdefault(str(line.sku).strip(), {}).setdefault(key, int(line.quantity))
        self.fulfilment.load(self.orders)
        return out

    def pulled_copies(self) -> Set[str]:
        """The capture id of every copy an order's line holds: the copies a pull recorded."""
        # THE PULLS ARE READ BY KEY, ONCE: asked order by order each costs a statement, and a read
        # with no key scans the table.
        self.fulfilment.load(self.orders)
        return {copy for key in self.orders for row in self.fulfilment.get(key, {}).values() for copy in row.copies}

    def order_sales(
        self,
        sku: Any,
        lines: Mapping[str, int],
        since: Optional[datetime],
        held: Callable[[], Set[str]],
        sold: Callable[[], Sequence[Tuple[Optional[str], datetime]]],
    ) -> List[OrderSale]:
        """WHAT ORDERS TOOK OF ONE SKU, the one reading every count asks: each order placed at or
        after `since` that carries it (`lines`, off `lines_by_sku`), oldest first. None for `since` is
        every order. An order that cannot be shown to be older than `since` counts: one whose
        `placed_at` cannot be read, and one with a date and no time on the day of `since`
        (`clock.latest_moment`).

        A COPY SOLD WITH NO CARD PULLED (`unpulled`) is one a shipped order still owes, one filled by
        hand and not as sealed product, or one of a line stood down and not given back (`gives_back`).
        Each left with no card recorded, so the card may still read as on the shelf. Only the first is `named`:
        a hand fill and a stand-down have been answered. A copy wrongly held is safer than a sold copy
        offered back.

        `sold` IS (CAPTURE ID, WHEN) FOR EACH CARD OF THIS SKU MARKED SOLD, and `held` is
        `pulled_copies`. A card a line holds was pulled, so its line owes it no longer. A card no line
        holds was marked by hand, and it stands for one order's copy where `stands_for` allows, so that
        copy is not `unpulled`. A line filled by hand takes a mark first, then a line stood down, whose
        mark must also come before its close, and last a shipped one. Of the stood-down lines, one that
        is not shipping goes first: the mark may be its card, so no other line is given it. An order
        with no readable time that was filled by hand takes the newest mark it can, for the same
        reason. An open line takes none: nothing says the mark is its card. All are read only where a
        mark can stand for a copy.

        NOTHING RECORDS WHOSE CARD A MARK WAS, so the marks are read two more ways (`_other_readings`).
        `named` is what the reading that leaves the most `named` copies says, and `unpulled` what the
        reading that leaves the most copies with no card says: a copy that any reading leaves short
        is held. `marks` are those of the reading above.

        A RETIRED CARD STANDS FOR NO ORDER'S COPY: nothing here tells the card an order took from one
        that was damaged, lost or given away, so the order's copy stays `unpulled`."""
        wanted = str(sku).strip()
        # THE PULLS ARE READ BY KEY, ONCE: asked order by order, each order costs a statement.
        self.fulfilment.load(lines)
        rows: List[Dict[str, Any]] = []
        for key, quantity in lines.items():
            record = self.orders[key]
            latest = clock.latest_moment(record.placed_at)
            if since is not None and latest is not None and latest < since:
                continue
            row = self.recorded(key, wanted)
            live = not is_terminal_status(record.status)
            outstanding = max(0, quantity - int(row.fulfilled))
            elsewhere = row.closed and not gives_back(row.closed_reason)
            rows.append(
                {
                    "record": record,
                    "owed": outstanding if live and not row.closed else 0,
                    "named": outstanding if not live and not row.closed else 0,
                    "hand": 0 if row.reason == FILL_SEALED else int(row.by_hand),
                    "away": outstanding if elsewhere else 0,
                    "dropped": outstanding if row.closed and not elsewhere else 0,
                    "closed_at": row.closed_at,
                    "marks": [],
                    "quantity": quantity,
                    "idle": row.spans,
                    "fills": row.fill_times,
                    "pulled": tuple(row.copies),
                }
            )
        rows.sort(key=lambda item: (item["record"].placed_at or "", item["record"].key))

        others: List[List[Dict[str, int]]] = []
        in_turn = [0] * len(rows)
        if any(item[part] for item in rows for part in _CARDLESS):
            pulled = held()
            marks = sorted(at for capture_id, at in sold() if not capture_id or str(capture_id) not in pulled)
            undated = sum(item["hand"] for item in rows if clock.earliest_moment(item["record"].placed_at) is None)
            others, in_turn = _other_readings(rows, marks[: max(0, len(marks) - undated)])
            for part in _CARDLESS:
                for item in rows:
                    closed = item["closed_at"] if part in ("dropped", "away") else None
                    item[part] -= _take_marks(
                        marks, item[part], item["record"].placed_at, closed, item["idle"], item["quantity"],
                        item["marks"],
                    )
                if part == "hand":
                    del marks[max(0, len(marks) - undated) :]

        readings = [[{part: item[part] for part in _CARDLESS} for item in rows], *others]
        named = max(readings, key=lambda reading: sum(left["named"] for left in reading))
        short = max(readings, key=lambda reading: sum(left["named"] + left["away"] + left["hand"] for left in reading))
        return [
            OrderSale(
                order=item["record"],
                owed=item["owed"],
                unpulled=max(held_back["named"], left["named"] + left["away"] + left["hand"]),
                named=held_back["named"],
                marks=tuple(item["marks"]),
                pulled=item["pulled"],
                in_turn=turn,
            )
            for item, held_back, left, turn in zip(rows, named, short, in_turn)
        ]

    def bought(
        self,
        sku: str,
        read_at: Optional[str],
        sold: Callable[[], Sequence[Tuple[Optional[str], datetime]]],
        lines: Mapping[str, int],
        pulled: Callable[[], Set[str]],
        captured: Callable[[], Sequence[Optional[str]]],
    ) -> Bought:
        """WHAT ORDERS HAVE BOUGHT OF ONE SKU AND THIS STORE STILL COUNTS ON HAND, as of a live
        reading taken at `read_at` (D273: an open order counts as sold). Each copy an open order
        still owes (`open_quantity`'s rule) and each copy on a shipped order with no card recorded,
        both as `order_sales` reads them. `lines` is this SKU's entry of `lines_by_sku`, `sold` and
        `pulled` are `order_sales`' own, and `captured` is when each copy on hand was captured. A
        shipped order holds no copy captured after it can have shipped (`_held_by_capture`).

        ONLY AN ORDER THE READING CAN SHOW. One placed after `read_at` is still inside
        TCGplayer's figure, so counting it too would take one sale off twice. An order whose time
        cannot be read counts, and so does every order where no reading is dated: a copy wrongly
        held is safer than one sold twice. No copy is named (D212)."""
        read = clock.parse(read_at)
        counted: Dict[str, int] = {}
        for key, quantity in lines.items():
            first = clock.earliest_moment(self.orders[key].placed_at)
            if read is None or first is None or first <= read:
                counted[key] = quantity
        sales = self.order_sales(sku, counted, None, pulled, sold)
        owing = [(sale.order, sale.owed + sale.named) for sale in sales if sale.owed + sale.named > 0]
        if owing:
            owing = _held_by_capture(owing, captured())
        orders = sorted(owing, key=lambda item: (item[0].placed_at or "", item[0].key))
        holds = {record.key: count for record, count in owing}
        marks = [(at, sale.order.placed_at) for sale in sales for at in sale.marks]
        ordered: List[OrderedLine] = []
        for key, quantity in lines.items():
            row = self.recorded(key, sku)
            ordered.append(
                OrderedLine(
                    self.orders[key].placed_at,
                    int(quantity),
                    tuple(row.copies),
                    0 if row.reason == FILL_SEALED else int(row.by_hand),
                    row.closed_at,
                    row.closed_reason,
                    key in counted,
                    row.spans,
                    holds.get(key, 0),
                )
            )
        return Bought(tuple(orders), tuple(marks), tuple(ordered))

    def shipped_owing_skus(self) -> Set[str]:
        """Every SKU a shipped order still owes copies of: the only SKUs on which `order_sales` can
        give a `named` copy.

        SHIPPED IS A TERMINAL STATUS THAT IS NOT A CANCEL, the part `open_quantities` leaves out, so
        no order is in both."""
        # THE PULLS ARE READ WHOLE, ONCE: asked order by order, each shipped order costs a statement.
        list(self.fulfilment)
        return {
            str(line.sku).strip()
            for key, record in self.orders.items()
            if is_terminal_status(record.status) and not is_canceled_status(record.status)
            for line in record.lines
            if self.outstanding(key, line.sku) > 0 and not self.recorded(key, line.sku).closed
        }

    def last_sync(self) -> Optional[str]:
        """When the last complete order sync ended, one that brought nothing new included, or
        None where none has. Complete is the server's to judge (`server/capture_server.py`
        `do_order_fetch`)."""
        return self.synced_at or self.read_synced_at()

    def record_sync(self, unread: Iterable[str] = ()) -> None:
        """Record a complete sync. `unread` is the keys of the held orders it could not read."""
        self.synced_at = now()
        self.sync_unread = sorted(unread)

    def unread_skus(self) -> Set[str]:
        """The SKUs on the held orders the last complete sync could not read: it says nothing of
        their sales."""
        keys = self.read_sync_unread() if self.sync_unread is None else self.sync_unread
        records = [self.orders.get(key) for key in keys]
        return {str(line.sku).strip() for record in records if record is not None for line in record.lines}

    @property
    def summary(self) -> str:
        owing = len(self.unfulfilled())
        if not self.orders:
            return "0 orders"
        return f"{len(self.orders)} orders, {owing} still owing copies"
