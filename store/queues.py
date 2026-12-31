"""`review.json` and `parked.json` — the standing queues.

STANDING, not per-run. A card that could not be resolved on Tuesday is still unresolved on
Friday, and a per-run queue would report it as new every time it was re-joined while losing
how long it had actually been waiting. So entries are keyed by position and carry
`first_seen`, which survives every re-run.

TWO QUEUES, and the separation is the point (v2 §5.4). The main queue is work: cards worth a
tap, worked expensive-first. Parked is the low-value queue: an unidentifiable 15-cent card
may never be worth a tap, and mixing it into the main queue is how the $12 cards get missed.
Parked cards are explicitly candidates for the D9 Bulk Lots exit.

Every run report LEADS with these totals and their age, and `emit` RESTATES them beside the
row count it wrote. You see the number when choosing what to work on, and again at the
moment you commit an import file — which is the moment it is easiest to forget that seven
cards are still sitting in a box unlisted.

NOTHING HERE CLEARS AN ENTRY, and that is still the arrangement now that something finally
does. TWO things set `cleared_by_human`, and they are categorically different:
`do_review_answer` writes an identification onto the card (D4), and `do_review_stand_down`
writes NOTHING to the card at all — it closes the QUESTION and leaves the card in its slot
(D37, whose reasons are `STAND_DOWN_REASONS` below). Until the owner brings it back, no join
binds it, no send carries it and it backs no listing. One flag, two meanings, and the log is what tells them apart: `_clearing_event` reads
back which event closed a question so the un-dismiss control cannot take back a real answer.
This module only honours the flag — `upsert` refuses to re-queue a cleared position, `release` refuses to drop
one, and `open_entries` hides it. That path stopped being untravelled on 2026-08-22: Gate B's
16 entries were all answered through it. Absent an answer the queues still only grow, and
that is the correct behaviour rather than a gap to be patched with a clearing command the
spec does not list — a card in a queue is at a known position in a box, and is not lost.

`ask_again` is for a person's own later act, such as a corrected claim that takes the card's listing
off: the card then has a new question, and it must stand on a list.

`reopen` IS THE ONE DOOR BACK TO THE OLD QUESTION, AND IT IS D28's UNDO WINDOW RATHER THAN A LOOSENING
OF ANY OF THAT. The paragraph above is written about a LATER RUN re-asking a question a human has
already settled, which is the thing that must never happen; the answer's own undo is the same
human reversing himself while the tap is still warm, which is a different caller entirely. The
two rules coexist because they are about different callers, and every refusal above is
unchanged: `upsert` still will not re-queue a cleared entry, and `release` still will not drop
one. See `Queue.reopen` for how narrow the door is, and D28 for why it exists at all.

`withdraw` DROPS A CLOSED QUESTION WHOSE SUBJECT HAS CHANGED. A claim correction takes the card's
product, so the answer was about the claim that he has just changed, and the next join must be
able to ask again. A join drops one too, where it has a question to raise about a card with no
product (`cli/cmd_join.py` `_ask_again`). A stand-down is not withdrawn (D37).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Callable, Dict, List, Optional, Tuple, Set

from store import clock
from store.master import departed_among
from store.rows import Rows, TableSpec, int_or_none

MAIN = "review"
PARKED = "parked"

FILENAMES = {MAIN: "review.json", PARKED: "parked.json"}


def today() -> str:
    """The US Central day a card is queued on."""
    return clock.central_day(clock.now()).isoformat()


def _age_days(stamp: Optional[str]) -> Optional[int]:
    if not stamp:
        return None
    try:
        seen = datetime.strptime(stamp, "%Y-%m-%d").date()
    except ValueError:
        return None
    # Calendar days. A stored stamp may name the next day (a UTC day cut in the evening): no wait, never less.
    return max(0, (clock.central_day(clock.now()) - seen).days)


# How long a card may wait before it outranks price. Thirty days rather than a tuned
# number: it is long enough that nothing in a normal week of working the queue is touched
# by it, and short enough that a starved card surfaces inside the month it was captured.
# It is a threshold and not a token — docs/DESIGN.md's scale is spacing.
STARVATION_DAYS = 30

# D37 — why a human waved a card off the queue without answering it.
#
# ITS OWN VOCABULARY RATHER THAN `master.RETIRE_REASONS`, and the difference is the whole
# point of the feature. D26's reasons — pulled, damaged, lost, given_away, master_set — all say the
# CARD left inventory. A stand-down says the QUESTION is closed while the card stays exactly
# where it is, in its slot, in its box, still findable, and it is not sent until the owner
# brings it back. Borrowing the retire words would have made "stop asking me" indexable
# as "this card is gone", which is the one thing it must not mean.
#
# THREE, AND HAND-AUTHORED IN D22'S SENSE. A later session could reasonably disagree with the
# cut, so it is argued rather than derived, and it renders verbatim on screen beneath its
# human label exactly as a routing reason does.
STAND_DOWN_REASONS = ("wasted_position", "cannot_settle", "not_listing")


# The history lines that open and close a card's question. `server/capture_server.py` writes them.
ANSWERED = "answered"
UNANSWERED = "unanswered"
STOOD_DOWN = "stood_down"
RENUMBERED = "renumbered"
REMOVED = "removed"
SKU_CORRECTED = "sku_corrected"
IDENTITY_CONFIRMED = "identity_confirmed"
# The newest of these lines says whether a card with no mark on its entry is still stood down. A
# person who says what the card is (an answer, a correction, a confirm) brings it back.
STAND_DOWN_LINES = (ANSWERED, UNANSWERED, STOOD_DOWN, SKU_CORRECTED, IDENTITY_CONFIRMED)


class UnknownStandDownReason(ValueError):
    """A stand-down reason outside `STAND_DOWN_REASONS`. Never coerced, never defaulted."""


def check_stand_down_reason(reason: str) -> str:
    if reason not in STAND_DOWN_REASONS:
        raise UnknownStandDownReason(f"{reason!r} not in {STAND_DOWN_REASONS}")
    return reason


@dataclass
class QueueEntry:
    """One card waiting for a human, with everything the review screen needs to show it."""

    position: str
    box: int
    index: int
    label: str
    photo: Optional[str] = None
    read: Dict[str, object] = field(default_factory=dict)
    confidence: Optional[str] = None
    reason: str = ""
    candidates: List[Dict[str, object]] = field(default_factory=list)
    first_seen: str = ""
    market: Optional[str] = None
    cleared_by_human: bool = False
    #: The stand-down reason while the card is stood down (D37). On the entry, so it moves with the
    #: card when a delete or a move re-keys the queue. None once the card is brought back or answered,
    #: and on a closed entry written without it. "" once the history of such an entry is read and says
    #: the card is not stood down (`keep_stand_down`), so no later read asks again.
    stood_down: Optional[str] = None
    #: Set where a corrected claim took the card's listing off: `{cid, fields, listing, joined}`. No join,
    #: send or refresh gives the card a listing the claims in `fields` disagree with (`cli/resolve.py`
    #: `claim_refusals`). On the entry, so it moves with the card and ends with the question.
    claim_off: Optional[Dict[str, object]] = None

    @property
    def age_days(self) -> Optional[int]:
        return _age_days(self.first_seen)

    @property
    def price(self) -> Optional[Decimal]:
        return None if self.market is None else Decimal(self.market)

    @property
    def sort_key(self) -> Tuple[int, int, Decimal, int, int]:
        """Starved first, then priced descending, then unpriced; ties by box-walk order.

        THE STARVATION TIER EXISTS BECAUSE PRICE ALONE NEVER RELEASES SOME CARDS. A card
        with no catalog row has no market price, `price` is None, and the tier below sorts
        it last — permanently. Box 2 left 47 residual entries in exactly that state, every
        one `no_catalog_row`, and no amount of working the queue from the top ever reaches
        them. At forty boxes that is several hundred entries that are queued, counted, and
        unreachable.

        This is not a new idea and it is not a guess: prioritised medical worklists hit the
        same wall, where a scored ordering pushed the worst-case wait to 1178 minutes
        against 890 under plain FIFO until a maximum-waiting-time escalation was added.
        The fix is the same shape here.

        ESCALATION IS A TIER, NOT A WEIGHT. A blended score — price plus some multiple of
        age — would be one number nobody could predict, and it would quietly re-order the
        expensive cards against each other as days passed. A tier leaves
        docs/DESIGN.md's "worked expensive-first" ordering byte-identical for everything
        inside the threshold, and only ever promotes a card that has genuinely been
        abandoned. Inside the tier the OLDEST goes first, which is the only ordering that
        makes the tier empty itself.

        An entry with no `first_seen` has no age, so it can never starve. That is the
        conservative reading: `_age_days` returns None for a missing or malformed stamp,
        and a card whose wait cannot be measured must not be promoted over one whose
        price is known.
        """
        age = self.age_days
        if age is not None and age >= STARVATION_DAYS:
            return (0, -age, Decimal("0"), self.box, self.index)
        if self.price is None:
            return (2, 0, Decimal("0"), self.box, self.index)
        return (1, 0, -self.price, self.box, self.index)

    @property
    def describe(self) -> str:
        money = "unpriced" if self.market is None else f"${self.market}"
        age = self.age_days
        waited = "" if age is None else f", {age}d"
        return f"{self.label}  {self.read.get('name') or '?'}  {self.reason}  {money}{waited}"


def _parse_entry(key: str, record: dict) -> Optional[QueueEntry]:
    """One queued card from its stored record, or None for a shape that will not construct.
    One rule for a JSON record and a database row (D88)."""
    if str(key).startswith("_"):
        return None
    known = {k: v for k, v in record.items() if k in QueueEntry.__annotations__}
    try:
        return QueueEntry(**known)
    except TypeError:
        return None


@dataclass
class Queue:
    """One standing queue. Was one file each; both are the `queues` table since D88,
    told apart by the `queue` column that `store/session.py` binds each mapping to."""

    name: str
    entries: "Rows" = field(default_factory=lambda: Rows(Queue.ENTRIES))
    #: The other queue of the same store (`pair`). A question closed in either is closed in both.
    peer: Optional["Queue"] = field(default=None, repr=False, compare=False)

    ENTRIES = TableSpec(
        "queues",
        parse=_parse_entry,
        dump=asdict,
        columns=lambda entry: {
            "box": int_or_none(entry.box),
            "idx": int_or_none(entry.index),
            "reason": entry.reason,
            "cleared_by_human": 1 if entry.cleared_by_human else 0,
            "first_seen": entry.first_seen,
        },
        column_names=("box", "idx", "reason", "cleared_by_human", "first_seen"),
    )

    def __post_init__(self) -> None:
        if not isinstance(self.entries, Rows):
            self.entries = Rows(Queue.ENTRIES, objects=dict(self.entries))

    @classmethod
    def parse(cls, name: str, payload: Optional[dict]) -> "Queue":
        entries = {}
        for key, record in (payload or {}).items():
            entry = _parse_entry(key, record)
            if entry is not None:
                entries[key] = entry
        return cls(name=name, entries=Rows(cls.ENTRIES, objects=entries))

    def to_payload(self) -> dict:
        return {key: asdict(entry) for key, entry in sorted(self.entries.items())}

    def __len__(self) -> int:
        return len(self.open_entries)

    @property
    def open_entries(self) -> List[QueueEntry]:
        """Everything still waiting, in the order it should be worked."""
        return sorted(
            self.entries.where(cleared_by_human=0),
            key=lambda e: e.sort_key,
        )

    def owed_entries(self, cards) -> List[QueueEntry]:
        """`open_entries` less every card that has left its box (UN-8).

        A sold, retired or moved card owes no answer. The entry is not dropped: it stays in
        the file, so the retire undo brings the card back into the queue with no second
        write. `cards` is `Inventory.cards`. A position with no card is kept, because this
        read says only what departed, and it never guesses about a card it cannot see.
        """
        entries = self.open_entries
        gone = departed_among(cards, [entry.position for entry in entries])
        return [entry for entry in entries if str(entry.position) not in gone]

    def oldest_days(self, cards) -> Optional[int]:
        """Age of the oldest owed entry. A departed card owes no answer, so it sets no age."""
        ages = [e.age_days for e in self.owed_entries(cards) if e.age_days is not None]
        return max(ages) if ages else None

    def closed(self, position: str) -> bool:
        """Whether a person closed this card's question, in this queue or in its peer."""
        for queue in (self, self.peer):
            held = None if queue is None else queue.entries.get(position)
            if held is not None and held.cleared_by_human:
                return True
        return False

    def closed_reader(self) -> Callable[[str], bool]:
        """`closed`, for a walk over many cards: both queues' closed positions are read once, at the first ask, so
        the walk makes a statement per queue and never one per card."""
        found: List[Set[str]] = []

        def closed(position: str) -> bool:
            if not found:
                queues = [queue for queue in (self, self.peer) if queue is not None]
                found.append({key for queue in queues for key, _ in queue.entries.select(("idx",), cleared_by_human=1)})
            return position in found[0]

        return closed

    def upsert(self, entry: QueueEntry, moves: bool = False) -> bool:
        """Add or refresh an entry. Returns True if this position is newly queued.

        `first_seen` is preserved, and a question closed in EITHER queue is left completely alone:
        asking again about a card a person answered or stood down would undo that, which is the
        one thing this module must never do.

        ONE CARD HAS ONE WAITING QUESTION. A write to Review about a card that waits in Parked refreshes the
        question where it stands and queues nothing. Such a writer found a doubt about which card it is, so its
        reason is the stronger one. `moves` is for a writer that routes the card itself (`apply_run`, a claim
        correction): it writes here, and takes the parked entry off in the same write.
        """
        if self.closed(entry.position):
            return False
        holder = self
        if (not moves and self.name == MAIN and self.peer is not None
                and entry.position not in self.entries and entry.position in self.peer.entries):
            holder = self.peer
        existing = holder.entries.get(entry.position)
        entry.first_seen = (
            existing.first_seen if existing and existing.first_seen else today()
        )
        # THE CLAIM MARK STAYS WITH THE QUESTION: another reason, or the other queue, keeps it.
        before = existing or (None if self.peer is None else self.peer.entries.get(entry.position))
        if before is not None and before.claim_off:
            entry.claim_off = {**before.claim_off, **(entry.claim_off or {})}
        if holder is not self and entry.market is None:
            entry.market = existing.market  # a writer with no price of its own keeps the one on the question
        holder.entries[entry.position] = entry
        return existing is None

    def ask_again(self, entry: QueueEntry) -> None:
        """Ask about a card whose question a person had closed. A later act of that person, such as a
        corrected claim, makes it a new question, and the closed entry of either queue goes."""
        for queue in (self, self.peer):
            if queue is not None:
                queue.entries.pop(entry.position, None)
        self.upsert(entry)

    def reopen(self, position: str) -> bool:
        """Put one answered entry back to waiting. False when there was nothing to reopen.

        D28's UNDO WINDOW, AND NOTHING WIDER. `upsert` above refuses to re-queue a position a
        human has cleared and `release` below refuses to drop one, so that an answer outlives
        the question that produced it. This is a hole punched through that on purpose rather
        than a softening of it, and what makes the two compatible is the CALLER. `upsert`'s
        refusal guards against a LATER RUN asking a question that has already been settled;
        this is the same person reversing his own answer inside a window measured in seconds.
        Neither is the other, and one file can honour both.

        WHAT IT WILL NOT DO IS AS NARROW AS WHAT IT DOES. It flips one flag on one entry that
        is already in this queue. It never creates an entry — a position whose row was dropped
        is a card whose question is gone, and inventing a fresh one here would put a queue
        entry on screen that no run produced. It does not touch `first_seen` either, which was
        never touched on the way in: the card has been waiting since it was first queued, and
        an answer that stood for twenty seconds does not reset how long that has been.

        NO CLOCK LIVES HERE, and that is D28's ruling rather than an omission. The window is
        the screen's — `app/src/ReviewQueue.tsx` decides how long the control stays up, exactly
        as `app/src/Fulfillment.tsx` does for mark-sold — because a deadline enforced down here
        would fail the reversal precisely when the store was slow to lock. A queue file has no
        way to know what time the tap was in any case.

        FALSE RATHER THAN A RAISE, AND THE CALLER IS EXPECTED TO CHECK IT. An entry that is
        absent and an entry that was never answered are both "nothing to reopen" from here, and
        they are two different refusals to the route above: `not_in_queue` sends the operator
        to another card, `not_answered` tells him the reversal already happened. That is a
        distinction this module has no vocabulary for and should not grow one for. A silent
        no-op reported as a success is v1 bug 5's shape, so `server/capture_server.py` checks
        this return the way it checks `Inventory.set_state`'s.

        `release` IS UNCHANGED. A reopened entry is an open entry, so a later run may release
        it exactly as it could before the answer — which is correct: once the answer has been
        withdrawn there is no answer left for anything to outlive.
        """
        entry = self.entries.get(position)
        if entry is None or not entry.cleared_by_human:
            return False
        entry.cleared_by_human = False
        entry.stood_down = None
        # Assigned back so `Rows` knows the row changed: `open_entries` asks the index for
        # `cleared_by_human=0`, which cannot see an in-place flip.
        self.entries[position] = entry
        return True

    def withdraw(self, position: str) -> bool:
        """Drop the closed question at this position, so a later join can ask again. False where
        none is closed. The caller says that the card is not stood down."""
        entry = self.entries.get(position)
        if entry is None or not entry.cleared_by_human:
            return False
        del self.entries[position]
        return True

    def release(self, positions) -> List[str]:
        """Drop entries that no longer belong here — a card that resolved on a later run.

        Cleared entries stay: they are the human's answer, and the answer outliving the
        question is the entire point of `cleared_by_human`.
        """
        keep = set(positions)
        gone = [
            key
            for key, entry in self.entries.items()
            if key not in keep and not entry.cleared_by_human
        ]
        for key in gone:
            del self.entries[key]
        return gone

    def close(self, position: str) -> bool:
        """Close the open question at this position. False when none was open."""
        entry = self.entries.get(position)
        if entry is None or entry.cleared_by_human:
            return False
        entry.cleared_by_human = True
        self.entries[position] = entry  # so `Rows` sees the change (`reopen` says why)
        return True

    def summary(self, cards) -> str:
        count = len(self.owed_entries(cards))
        if not count:
            return f"0 cards in {self.name}"
        age = self.oldest_days(cards)
        oldest = "" if age is None else f", oldest {age} days"
        return f"{count} cards in {self.name}{oldest}"


def pair(review: Queue, parked: Queue) -> None:
    """Make the two queues of one store see each other's closed questions."""
    review.peer, parked.peer = parked, review


def answered(review: Queue, parked: Queue, position: str) -> None:
    """A person answered this card: any stand-down on it is over, in both queues."""
    for queue in (review, parked):
        entry = queue.entries.get(position)
        if entry is not None and entry.stood_down:
            entry.stood_down = None
            queue.entries[position] = entry


def slid_into(event, key: str) -> bool:
    """Whether this line is a mid-box delete that slid another card into `key` (D10, ruling 1): an
    older line at `key` is about that slot's previous card."""
    if event.get("event") != RENUMBERED:
        return False
    try:
        box, index = (int(part) for part in str(key).split("/"))
    except (TypeError, ValueError):
        return False
    return event.get("box") == box and isinstance(event.get("from"), int) and index >= event["from"]


def removals_in_order(lines) -> List[dict]:
    """`removed` and `renumbered` lines, oldest first, as `place_now` takes them."""
    return sorted(lines, key=lambda line: (str(line.get("at") or ""), line.get("event") != REMOVED))


def place_now(lines, key: str) -> Optional[str]:
    """Where the card that stood at `key` before these lines stands after them, or None where one of them
    removed it. `lines` are `removed` and `renumbered` lines, oldest first. A moved card's marker is
    followed as a card is."""
    box, index = (int(part) for part in str(key).split("/"))
    for event in lines:
        if event.get("event") == REMOVED:
            if event.get("position") == f"{box}/{index}":
                return None
        elif slid_into(event, f"{box}/{index}"):
            if index == event["from"]:
                return None
            index -= 1
    return f"{box}/{index}"


def closing_event(events, key: str, names) -> Optional[dict]:
    """The newest history line at `key` whose event is one of `names`, or None. A line older than
    a mid-box delete that slid another card into `key` is not read (`slid_into`)."""
    for event in reversed(list(events)):
        if slid_into(event, key):
            return None
        if event.get("position") == key and event.get("event") in names:
            return event
    return None


def _line_on_record(events_at, key: str) -> Optional[dict]:
    """The history line that says this card is stood down, or None. For a stand-down written before
    the entry carried it."""
    line = closing_event(events_at(key), key, STAND_DOWN_LINES)
    if line is None or line.get("event") != STOOD_DOWN or line.get("undone"):
        return None
    return line


def keep_stand_down(review: Queue, parked: Queue, position: str, stand_down_lines, events_at) -> None:
    """Mark the entry of a card that only the history says is stood down. Run it before the card takes
    a new position: the history line stays at the old one. Where the history has a stand-down line and
    says the card is not stood down, the entry takes "", so the line is not read again."""
    closed = [
        (queue, entry)
        for queue in (review, parked)
        for entry in (queue.entries.get(position),)
        if entry is not None and entry.cleared_by_human
    ]
    if any(entry.stood_down for _, entry in closed) or all(entry.stood_down == "" for _, entry in closed):
        return
    # An answered card is closed and unmarked too, and `events_at` reads its whole box.
    if not any(str(line.get("position")) == position for line in stand_down_lines()):
        return
    line = _line_on_record(events_at, position)
    if line is None:
        for queue, entry in closed:
            entry.stood_down = ""
            queue.entries[position] = entry
        return
    # One entry carries the mark, the one whose queue the line names: the other may hold a question
    # that an earlier act closed.
    for queue, entry in [pair for pair in closed if pair[0].name == line.get("queue")] or closed:
        entry.stood_down = str(line.get("reason") or STOOD_DOWN)
        queue.entries[position] = entry


def mark_old_stand_downs(review: Queue, parked: Queue, stand_down_lines, events_at) -> None:
    """`keep_stand_down` for each closed entry that a stand-down line names, so no later read of a box
    asks the history about it (D37). Run it in a write whose history and positions agree."""
    closed = {
        key for queue in (review, parked) for key, _ in queue.entries.select(("idx",), cleared_by_human=1)
    }
    if not closed:
        return
    lines = stand_down_lines()
    named = closed & {str(line.get("position")) for line in lines}
    for queue in (review, parked):
        queue.entries.load(named)
    for position in sorted(named):
        keep_stand_down(review, parked, position, lambda: lines, events_at)


def lift_stand_down(
    review: Queue, parked: Queue, position: str, stand_down_lines, events_at
) -> Tuple[Optional[str], List[str]]:
    """A person has said what this card is, so it is stood down no longer. The reason it was stood
    down for and the queues whose entry carried the mark, both for the history line its undo reads;
    `(None, [])` where it was not."""
    keep_stand_down(review, parked, position, stand_down_lines, events_at)
    marked = [
        (queue.name, entry.stood_down)
        for queue in (review, parked)
        for entry in (queue.entries.get(position),)
        if entry is not None and entry.cleared_by_human and entry.stood_down
    ]
    if not marked:
        return None, []
    answered(review, parked, position)
    return marked[0][1], [name for name, _ in marked]


def put_stand_down(review: Queue, parked: Queue, position: str, reason: str, names) -> None:
    """Stand a closed card down again, on the entries in the queues `names`: the undo of the act that
    brought it back."""
    for queue in (review, parked):
        entry = queue.entries.get(position)
        if queue.name in names and entry is not None and entry.cleared_by_human:
            entry.stood_down = reason
            queue.entries[position] = entry


def stood_down(
    review: Queue, parked: Queue, stand_down_lines, events_at, among: Optional[Set[str]] = None
) -> Set[str]:
    """The positions of the cards a person stood down and has not brought back (D37). No join
    binds one and no send carries one.

    `stand_down_lines()` is every `stood_down` history line and `events_at(key)` one position's
    lines. Both are read only for a closed entry whose mark is None: a stand-down written before the
    entry held it, until a write marks it (`mark_old_stand_downs`). This writes nothing.

    `among` asks about those positions alone, and reads their entries and no other: a polled list
    must not load every closed entry."""
    down: Set[str] = set()
    unmarked: Set[str] = set()
    for queue in (review, parked):
        if among is None:
            entries = queue.entries.where(cleared_by_human=1)
        else:
            queue.entries.load(among)
            entries = [queue.entries.get(position) for position in among]
        for entry in entries:
            if entry is None or not entry.cleared_by_human:
                continue
            if entry.stood_down:
                down.add(entry.position)
            elif entry.stood_down is None:
                unmarked.add(entry.position)
    unmarked -= down
    if unmarked:
        unmarked &= {str(line.get("position")) for line in stand_down_lines()}
    down.update(key for key in unmarked if _line_on_record(events_at, key) is not None)
    return down


def apply_run(
    review: Queue,
    parked: Queue,
    main_entries: List[QueueEntry],
    parked_entries: List[QueueEntry],
    freed: set,
    standing: frozenset = frozenset(),
) -> Tuple[int, int, List[str]]:
    """One run's verdict on the standing queues, applied as a unit.

    Upserts the run's entries, then releases everything the run superseded: positions that
    resolved outright (`freed`), and — the case a real run caught on 2026-08-22 — the entry
    a re-routed position leaves behind in the queue it moved OUT of. The garbage run put 45
    misidentified cards in review; the corrected run re-identified the same positions and
    parked 16 of them, and every one kept its stale review entry beside the live parked one,
    because each queue's release was computed from that queue's own entries alone. The
    review screen would have shown the same physical card twice, one of them describing an
    identification that no longer existed. This function exists so the two queues are never
    released in ignorance of each other again — and it lives here rather than in
    `cli/cmd_join.py` so the seam T7 tests is the seam the command runs.

    `Queue.release` still protects entries a human cleared: an answer outlives the
    question, including across a re-route. A position closed in either queue is not asked again
    in the other, and an open entry it already had there is released. `standing` names
    entries of either queue that the join did not raise and so cannot answer; one stays unless this
    join queues its position itself.

    Returns (added_main, added_parked, released_positions).
    """
    # A STANDING QUESTION THAT A CLAIM MARKED IS NOT REPLACED by the join's own: the person settles it.
    marked = {
        key for key in standing
        if (held := review.entries.get(key) or parked.entries.get(key)) is not None
        and held.claim_off and not held.cleared_by_human
    }
    main_entries = [queued for queued in main_entries if queued.position not in marked]
    parked_entries = [queued for queued in parked_entries if queued.position not in marked]
    added_main = sum(1 for queued in main_entries if review.upsert(queued, moves=True))
    added_parked = sum(1 for queued in parked_entries if parked.upsert(queued))
    closed = {e.position for e in (*main_entries, *parked_entries) if review.closed(e.position) or parked.closed(e.position)}
    freed = set(freed) | closed
    main_now = {queued.position for queued in main_entries} - closed
    parked_now = {queued.position for queued in parked_entries} - closed
    standing_parked = {key for key in standing if key not in review.entries}
    released = review.release(
        (set(review.entries) - freed - parked_now) | (set(standing) - parked_now - closed)
    )
    released += parked.release((set(parked.entries) - freed - main_now) | (standing_parked - main_now - closed))
    return added_main, added_parked, released
