"""Turning a run's identifications into a join. Shared by `join` and `emit`.

`emit` re-derives the join rather than reading a serialised one. Both commands are free and
deterministic given the same export and the same identifications, so re-deriving costs
nothing and buys the one guarantee that matters: `emit` cannot write a file that disagrees
with the report `join` printed. A serialised intermediate would be a third thing to keep
correct, and the first thing to go stale when someone edits a review.

CARDS THAT NEVER REACH THE LADDER. A card with no identification, or with no position at
all, has nothing for the catalog to match — but it is still a real card in a real box, so it
gets a queue entry of its own here rather than being quietly absent from the join. That is
the same rule as everywhere else in this pipeline: unlisted is fine, unrecorded is not.

AND CARDS THAT NEVER REACH THE CATALOG, WHICH ARE A DIFFERENT THING AND HAVE THEIR OWN TYPE.
A game whose registry entry says `catalogued: False` — `misc`, permanently — is identified
like any other card and then held out of the join, because there is no export for Magic or
Yu-Gi-Oh here to match a row against. `NotJoined` is that list and it is deliberately not
`failures`: one is a card working as designed, the other is a card that needs a human, and a
reader that prints them under one heading has lost the distinction the registry spends two
flags keeping.
"""

from __future__ import annotations

import contextlib
import functools
import hashlib
from collections import Counter, OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path, PurePosixPath
from typing import (
    Any, Callable, Dict, Iterable, List, Mapping, NamedTuple, Optional, Sequence, Set, Tuple, Union,
)

from cli import runs
from identify.matchconst import UNREAD_EMPTY_SLOT
from pipeline import games, join, orders, pricing, routing, sendguard, setnames, tcgcsv, variant
from pipeline import skus as skus_walk
from pipeline.identity_binding import claim_corrected, claims_disagree, set_hint_replaced
from store import clock, files, master, photos, queues
from store import orders as order_store
from store.cache import ENGINE_MATCHER
from store.session import Store


@dataclass(frozen=True)
class NotJoined:
    """A card that was identified and then correctly stopped before the catalog.

    NOT A FAILURE, AND THIS TYPE EXISTS SO IT CANNOT BE FILED AS ONE. `PreJoinFailure` below
    means something went wrong — no position, no identification — and every one of those goes
    to the main review queue for a human. This is the opposite: the game's registry entry
    says `catalogued: False`, permanently, so there is no export to match a row against and
    no price to read. `misc` is the only entry in that state and it is working exactly as
    designed. Putting these in the review queue would, in `app/src/types.ts`'s words, "put a
    red flag on 1% of the shelf forever" — and a real fault would then hide among them.

    RECORDED RATHER THAN DROPPED, because unlisted is fine and unrecorded is not. The card
    keeps its position, its photo, its identification and its operator note; the run's
    `identifications.json` holds the full model answer including the fields only the misc
    schema carries. What it never gets is a catalog row, an import line or a price.

    THE BUG THIS PREVENTS IS A CRASH, NOT A MISLISTING, AND IT WAS ALREADY LIVE.
    `join.lookup_for` calls `games.require`, which raises `NotCatalogued` for `misc` — so a
    single misc card in a run took the WHOLE join down with a traceback, after the export was
    read and before anything was written. `lookup_for`'s own docstring prescribes the remedy
    in as many words: "filter it out of the run before a catalog is built". This is that
    filter, and it is the caller's job because the caller is the only layer that knows which
    cards a run holds.
    """

    key: str
    game: str
    photo: Optional[str]
    box: int
    index: int
    read: Dict[str, object] = field(default_factory=dict)
    # D58's label coordinates for this card's box, or an empty view for a caller that has
    # no store to read — which renders in index space, exactly as this file did before.
    # Defaulted so a hand-built record (T7 builds several) reads as it always did.
    view: join.BoxView = field(default_factory=join.BoxView)

    @property
    def label(self) -> str:
        # `place_text`, not `Position.label`: a report line is one of the surfaces the
        # pooled ruling (`pipeline/games.py`'s `located` flag) forbids the label on.
        # `misc` — today's only occupant of this type — is located, so its lines are
        # byte-identical; the branch exists for the day a non-located game is also
        # uncatalogued.
        return join.place_text(self.game, self.view.at(self.box, self.index))

    @property
    def describe(self) -> str:
        name = str(self.read.get("name") or "").strip()
        return f"{self.label}  {self.game}{('  ' + name) if name else ''}"


@dataclass(frozen=True)
class PreJoinFailure:
    """A card the join never saw, and why. Always destined for the main queue."""

    key: str
    photo: Optional[str]
    reason: str
    box: Optional[int] = None
    index: Optional[int] = None
    read: Dict[str, object] = field(default_factory=dict)

    # Which game the record claims, resolved by `load` with the same three-source backfill
    # every other consumer applies. Carried so `label` below can honour the pooled ruling:
    # a failed pokemon_code card still fails, still queues, and still never renders a
    # position label. Defaulted so a hand-built failure — T7 builds them — reads as the
    # backfill would read it.
    game: str = games.DEFAULT_GAME
    # D58's label coordinates for this card's box, or an empty view for a caller that has
    # no store to read — which renders in index space, exactly as this file did before.
    # Defaulted so a hand-built record (T7 builds several) reads as it always did.
    view: join.BoxView = field(default_factory=join.BoxView)

    @property
    def label(self) -> str:
        if self.box is None or self.index is None:
            return f"{Path(self.photo).name if self.photo else self.key} (no position)"
        return join.place_text(self.game, self.view.at(self.box, self.index))

    @property
    def describe(self) -> str:
        return f"{self.label}  {self.reason}"


@dataclass(frozen=True)
class GameJoin:
    """One game's slice of a run: its export rows, its catalog, its join report.

    THE UNIT D25 CUTS A RUN INTO. Catalogs are built per game and never merged — a merged
    number index would report a cross-game collision through `colliding_keys` as though it
    were the cross-set collision that report is about — so everything downstream of the
    catalog is per-game too: the report, and the import files `emit` writes from it.
    `export` is the game's own filtered rows (what the catalog indexes); `source` describes
    the FILE those rows came from, which two games may share.
    """

    game: str
    export: tcgcsv.Export
    catalog: join.Catalog
    report: join.JoinReport
    source: Dict[str, object]


def claims_of(card: master.Card) -> tuple:
    """Which card this is, and the claims a join reads off it."""
    return card.cid, card.game, card.set_hint, card.metadata_finish, card.rarity_claim


class JoinRead(NamedTuple):
    """The card one join matched at one position: who it was, and the read it was matched on."""

    cid: Optional[str]
    name: str
    finish: Optional[str]  # as the ladder saw it (`_detected`)


@dataclass
class Resolved:
    """Everything `join` reports and `emit` writes from.

    Per-game since D25: `joins` holds one `GameJoin` per game the run's cards claim, in
    registry order. The single-game accessors (`report`, `catalog`, `export`, `source`)
    are how every caller written before the partition still reads a one-game run — and
    they REFUSE on a multi-game run rather than answering with one game's slice, because a
    caller that has not learned about `joins` yet would silently drop every other game.
    """

    run: runs.Run
    joins: "OrderedDict[str, GameJoin]"
    failures: List[PreJoinFailure]
    rule: pricing.Rule
    basis: str
    # The D9 cut-off this resolution was partitioned against (`pipeline/corpus.py`'s
    # `policy.threshold`). Carried beside `rule` and `basis` for their reason: `join` prints
    # what it ran with, and a figure a report cannot name is a figure nobody can check.
    threshold: Decimal = pricing.THRESHOLD
    # Cards held out of the join because their game has no catalog. See `NotJoined`: these
    # are correct outcomes, not failures, and they are a separate list from `failures` so
    # that no reader can print them under one heading.
    not_joined: List[NotJoined] = field(default_factory=list)
    # position key -> capture photo. Carried so `emit` can create an inventory record for a
    # position the store has never seen — a run joined from a hand-made or recovered
    # identifications file has no capture record behind it, and a state transition that
    # silently lands nowhere is exactly what this pipeline must not do.
    photos: Dict[str, Optional[str]] = field(default_factory=dict)
    # position key -> `JoinRead`. The store can change before the join writes, so the bind checks
    # each card against this (`cli/cmd_join.py` `_bind_matched`).
    join_reads: Dict[str, JoinRead] = field(default_factory=dict)
    # position key -> `claims_of` the card there as this join read it, for every card it read. A card
    # whose claims changed since is not answered by this join (`cli/cmd_join.py` `_answer_claims`).
    claims_read: Dict[str, tuple] = field(default_factory=dict)
    # D36 — positions this run's records were re-bound to, because the photograph they were
    # identified from has since moved slot. `old key -> new key`, empty on a healthy run.
    # Carried so the run report can SAY it happened: a silent correction to a position is
    # indistinguishable from no correction at all, and this pipeline may not move a card
    # between slots without printing that it did.
    realigned: Dict[str, str] = field(default_factory=dict)
    # D36 — records skipped because the photograph they were identified from is in this box
    # no longer: the card was deleted mid-box or retired after the run. Named in the report,
    # never dropped in silence.
    departed: List[str] = field(default_factory=list)
    # Store-backed run: last-known names of cards the run held that are no longer in the store.
    # Skipped, and named in the send's output and receipt, never dropped in silence.
    gone: List[Dict[str, str]] = field(default_factory=list)  # [{"cid", "name"}]
    # D37 — cards a person stood down and has not brought back: never matched, bound, sent or
    # asked about again. Named in the report.
    stood_down: List[str] = field(default_factory=list)
    # D36 — boxes whose photographs are not on disk, so their slots could not be checked at
    # all. Their records pass through as the run recorded them; the report says so rather
    # than letting an unchecked box read as a verified one.
    unverified_boxes: List[int] = field(default_factory=list)

    def _only(self) -> GameJoin:
        if len(self.joins) == 1:
            return next(iter(self.joins.values()))
        raise ValueError(
            f"this run joined {len(self.joins)} games ({', '.join(self.joins)}); "
            "read .joins per game — the single-game accessor would silently drop the rest"
        )

    @property
    def report(self) -> join.JoinReport:
        return self._only().report

    @property
    def catalog(self) -> join.Catalog:
        return self._only().catalog

    @property
    def export(self) -> tcgcsv.Export:
        return self._only().export

    @property
    def source(self) -> Dict[str, object]:
        return self._only().source

    @property
    def matches(self):
        """Every game's (sku -> SkuMatch), one mapping. SKUs are TCGplayer-global —
        one product line can never carry another's `TCGplayer Id` — so the union is
        collision-free by construction."""
        merged: "OrderedDict[str, join.SkuMatch]" = OrderedDict()
        for game_join in self.joins.values():
            merged.update(game_join.report.matches)
        return merged

    @property
    def name_corrections(self) -> Dict[str, str]:
        """Every game's `position key -> catalog product name`
        (`pipeline/join.py:JoinReport.name_corrections`, D253), merged
        and re-keyed the way `cli/cmd_emit.py` already keys a position
        (`master.position_key`), so it is a plain lookup at the one place a SKU commits."""
        merged: Dict[str, str] = {}
        for game_join in self.joins.values():
            for (box, index), name in game_join.report.name_corrections.items():
                merged[master.position_key(box, index)] = name
        return merged

    @property
    def queued_positions(self):
        """Positions this run put in a standing queue."""
        return {
            _key(q.card.position)
            for game_join in self.joins.values()
            for q in game_join.report.queued
        } | {f.key for f in self.failures}

    @property
    def matched_positions(self):
        """Positions this run resolved cleanly."""
        return {
            _key(position)
            for game_join in self.joins.values()
            for match in game_join.report.matches.values()
            for position in match.positions
        }

    @property
    def not_joined_positions(self):
        """Positions this run identified and deliberately kept out of the catalog."""
        return {n.key for n in self.not_joined}

    @property
    def processed_positions(self):
        """Every position this run had an opinion about.

        The set a queue release is allowed to act on. A run that looked at box 3 knows
        nothing about box 7, so it must not evict box 7's entries from a standing queue —
        the queues outlive runs, which is the whole reason they are standing.

        AN UNCATALOGUED CARD COUNTS AS PROCESSED, and that is the point of including it here
        rather than leaving it out as "not really joined". "This game has no catalog" is a
        settled opinion about that position, so a stale queue entry left there by an earlier
        run — one that queued it before its game was understood — is released rather than
        standing forever with nothing that will ever clear it. It is deliberately NOT in
        `queued_positions`, so it frees rather than re-parks.
        """
        return (
            self.matched_positions | self.queued_positions | self.not_joined_positions
            | set(self.stood_down)
        )

    @property
    def listed_skus(self):
        return {
            m.sku
            for game_join in self.joins.values()
            for m in game_join.report.matches.values()
            if m.listable
        }

    @property
    def sub_threshold_skus(self):
        return {
            sku
            for game_join in self.joins.values()
            for sku in game_join.report.below_threshold.skus
        }

    @property
    def no_market_data_skus(self):
        return {
            m.sku
            for game_join in self.joins.values()
            for m in game_join.report.no_market_data
        }


def _key(position: join.Position) -> str:
    return f"{position.box}/{position.index}"


def _detected(finish, game: str):
    """The model's `finish`, kept only if THIS GAME stocks it (D3 rung 3's whitelist).

    `variant.vocabulary` is the single home — see the call site for the bug that made this a
    function rather than a membership test written inline.

    AN UNREGISTERED GAME DROPS THE FINISH RATHER THAN RAISING, and that is deliberate: the
    caller carries an unknown game string through UNCHANGED so `join.lookup_for` can refuse
    it by name, and a crash here would pre-empt that named refusal with a stack trace. The
    card is refused either way; the difference is whether the operator is told which game
    nobody registered.
    """
    if not finish:
        return None
    try:
        stocked, _ = variant.vocabulary(game)
    except (games.UnknownGame, join.EmptyCatalog, KeyError, ValueError):
        return None
    return finish if finish in stocked else None


def _finish_claim(raw) -> Optional[Tuple[str, ...]]:
    """The run record's `metadata_finish`, shaped for `IdentifiedCard` — defensively.

    D3 rung 1's claim is a SET (amended 2026-08-23) and `IdentifiedCard` is frozen, so this
    is a tuple for the reason that dataclass's own comment gives. `_rarity_claim` below is
    the same function for the same reason and this is deliberately its twin, down to the
    order of its branches — the two claims are now one shape and reading alike is the point.

    A BARE STRING BECOMES ONE MEMBER RATHER THAN SIX LETTERS. That is D3's read-side backfill
    at the hop where it matters most: every run record written before the amendment carries a
    string, `identifications.json` files are kept and re-joined (`join` and `emit` are both
    free and re-runnable by design), and iterating one would hand the ladder a claim of
    `'n', 'o', 'r', 'm', 'a', 'l'` — six finishes of no game, which `variant._check_claim`
    would raise `UnknownFinish` on. The claim's own reader had the identical trap and
    `_check_rarity_claim` calls it "the classic bug this function exists to refuse".

    NO VOCABULARY CHECK, and no re-ordering either. Membership was `identify/sidecar.py`'s
    job at the read, which is also where the enum order was imposed; `variant._check_claim`
    normalises again anyway, and it is idempotent because both normalisers order by the same
    game's enum. What survives here is shape.
    """
    if raw is None:
        return None
    if isinstance(raw, str):
        values = [raw]
    elif isinstance(raw, (list, tuple)):
        values = [item for item in raw if isinstance(item, str)]
    else:
        return None
    cleaned = tuple(text.strip() for text in values if text and text.strip())
    return cleaned or None


def _rarity_claim(raw) -> Optional[Tuple[str, ...]]:
    """The run record's `rarity_claim`, shaped for `IdentifiedCard` — defensively.

    The normal writer is `cli/cmd_identify.py`, copying a claim `identify/sidecar.py`
    already validated, so the usual value here is a clean list or an absent key. But a run
    can be joined from a hand-made or recovered identifications file — the docstring on
    `Resolved.photos` names that case — so the same two shapes that reader defends against
    are defended here: a bare string becomes ONE rarity rather than being iterated into
    letters, and anything that is not a string or a list of strings becomes no claim at
    all. No vocabulary check: membership was `identify/sidecar.py`'s job at the read, and
    an unrecognised string surviving to the ladder costs a review tap, never a mislisting —
    `variant.resolve` filters, and a member matching no row reviews as
    `rarity_claim_mismatch`."""
    if raw is None:
        return None
    if isinstance(raw, str):
        values = [raw]
    elif isinstance(raw, (list, tuple)):
        values = [item for item in raw if isinstance(item, str)]
    else:
        return None
    cleaned = tuple(text.strip() for text in values if text and text.strip())
    return cleaned or None


# ------------------------------------------------------------ the shared evidence reader
# (identity-follows-sku.md §5.1, lane 4 — REVIEWED 2026-09-24, this section added on the
# review's own word)
#
# EVERY CARD IDENTIFIED BEFORE LANE 1 LANDED CARRIES `read_name IS None` FOREVER, UNTIL
# LANE 2'S MIGRATION BACKFILLS IT. A builder that always read `card.read_name` — this
# module's first draft of `store_payload`, and `cli/requeue.py`'s first draft of
# `identified` — went blind on deploy: on a copy of the owner's real store, EVERY card's
# `read_name` was `None`, so `store_payload` built `{"name": None, "number": None}` for a
# card that had plainly been identified, and `requeue.identified` returned `None` for
# every open entry, turning `queue refresh` into a silent, store-wide no-op with no reason
# printed anywhere. Both are the SAME bug: reading `read_*` unconditionally, with no
# account for a card `record_identification` (store/master.py) never touched since this
# field was added.
#
# THE RULE FOLLOWS FROM LANE 1'S OWN MODEL, not a new one invented here.
# `record_identification`'s docstring: "on a card with no SKU the identity follows the
# read" — so for a card `bind_sku` has never bound, `name`/`number`/`printed_total` ARE a
# reading, either the CURRENT one (an identification after lane 1 landed set both `read_*`
# and the identity fields to the same values in the same call) or an OLD one (a card
# identified before lane 1 existed, whose `read_*` triple is still the Python default
# `None` and whose identity fields carry the only reading this store has ever recorded for
# it). Once `bind_sku` DOES bind the card, `name`/`number`/`printed_total` stop being a
# reading at all — they become the SKU's own catalog row (§3.1) — so falling back to them
# on a bound card is exactly the "compare the SKU against itself" hole D253 exists to
# close, whether or not `read_name` happens to be set.
#
# `read_name is None`, NOT `not read_name`, IS THE SIGNAL A CARD HAS NEVER BEEN TOUCHED BY
# THE NEW WRITE PATH. `record_identification` writes `card.read_name = name`
# UNCONDITIONALLY on every call, even where the model read no name at all (`name == ""`),
# so `read_name` moves from `None` to *some* string — possibly empty — the first time that
# call ever runs for this card, or the first time lane 2's migration backfills it from the
# card's own `identifications` cache entry. A genuinely blank reading (`read_name == ""`,
# `read_number` carrying the card's only signal) is not this case, and falls through to
# the ordinary "nothing to resolve" outcome below, unchanged from before this lane.
READING_OK = "ok"
# NOTHING TO RESOLVE, on an unbound card or a bound card with a real (if blank) recorded
# reading — `cli/requeue.py`'s pre-lane-4 `NO_READING`, unrenamed: this is the same
# outcome it has always named.
READING_NONE = "none"
# A SKU-BOUND CARD WHOSE EVIDENCE WAS NEVER RECORDED (`read_name is None`) — bound by a
# migration, or bound before this call was ever wired to record `read_*`. THERE IS NO
# READING TO OFFER, and falling back to the identity fields would compare the SKU against
# itself. A caller MUST refuse this card loudly and name why, never file a blank or a
# catalog-echoing identification.
READING_UNAVAILABLE = "unavailable"


def one_signal(engine: Optional[str], card: Optional[master.Card]) -> bool:
    """A free read's name and number are copied from one catalog row, so they are one signal and
    release no claim. A card already bound to a product is not asked about again. The one home of
    that rule, for every builder of `join.IdentifiedCard` that routes."""
    return engine == ENGINE_MATCHER and not (card is not None and card.sku)


def box_lines(snapshot) -> Callable[[str], Sequence[dict]]:
    """`(position) -> the history lines of that position's box`, each box read once."""
    read = functools.cache(lambda box: snapshot.events_at(f"{box}/1"))
    return lambda place: read(str(place).split("/", 1)[0])


def accepted_set(
    saved, card: Optional[master.Card], number: Optional[str], lines_of: Optional[Callable[[str], Sequence[dict]]],
) -> Optional[str]:
    """The set of the free reader's ACCEPTED read, which breaks a set tie (D333), or None. `saved` is
    the cache's answer at the card's place, `number` the number being joined and `lines_of` the history
    (`box_lines`). A read the free reader did not accept is not one: its answer is the paid read's, or
    carries a `second_look`. None too where the answer is for another card, game or number, the card
    holds a product, its set hint was replaced, or no history is given to ask that. The one home of
    that rule, for every builder of `join.IdentifiedCard` that routes."""
    if saved is None or saved.engine != ENGINE_MATCHER or saved.second_look is not None:
        return None
    if card is None or card.sku or saved.cid not in (None, card.cid):
        return None
    game = card.game or games.DEFAULT_GAME
    if saved.game not in (None, game) or not games.get(game).get("accepted_read_breaks_set_tie"):
        return None
    said = saved.identification
    if join.number_index_key(said.get("number") or "") != join.number_index_key(number or ""):
        return None
    if lines_of is None or set_hint_replaced(lines_of(card.key), card.key, card.captured_at, events_at=lines_of):
        return None
    return said.get("set") or None


def print_evidence(saved, card: Optional[master.Card]) -> Dict[str, object]:
    """The `printed`, `accepted_name` and `held_look` of a `join.IdentifiedCard` (D2): the print the
    card's record keeps, and the free reader's names that may agree with it. `saved` is the cache's
    answer at the card's place, taken only where it is this card's and this reading's. Empty where no
    print was read, or the card holds a product. The one home, for every builder that routes."""
    said = None if card is None or card.sku else card.read_print
    if not said or not said.get("code") or not said.get("number"):
        return {}
    printed = join.PrintRead(str(said["code"]), str(said["number"]), tuple(said.get("names") or ()))
    out: Dict[str, object] = {"printed": printed}

    def head(number) -> str:
        return join.number_index_key(str(number or "").partition("/")[0])

    if (saved is None or saved.cid not in (None, card.cid)
            or saved.game not in (None, card.game or games.DEFAULT_GAME)
            or head(saved.identification.get("number")) != head(card_reading(card).number)):
        return out
    out["held_look"] = _second_look(saved.second_look)
    if saved.engine == ENGINE_MATCHER and saved.second_look is None:
        out["accepted_name"] = saved.identification.get("name")
    return out


class CardReading(NamedTuple):
    """`card_reading`'s own answer — never constructed by a caller."""

    outcome: str
    name: str = ""
    number: Optional[str] = None
    printed_total: Optional[str] = None


def card_reading(card: master.Card) -> CardReading:
    """The MODEL's reading for `card` — never a bound SKU's own catalog identity. See the
    section comment above for the rule and why it exists; every evidence reader in this
    lane (`cli/requeue.py:identified`, `cli/resolve.py:store_payload`) calls this rather
    than reading `card.read_name`/`card.name` itself, so the rule lives in one place.
    """
    bound = card.identity_source == master.IDENTITY_SKU
    touched = card.read_name is not None
    if bound and not touched:
        return CardReading(READING_UNAVAILABLE)
    if touched:
        name = card.read_name or ""
        number = (card.read_number or "").strip() or None
        total = (card.read_printed_total or "").strip() or None
    else:
        # UNBOUND, NEVER TOUCHED BY THE NEW WRITE PATH — a card identified before lane 1
        # existed. Its identity fields are the only reading this store has ever recorded
        # for it (`record_identification`'s own "identity follows the read" rule, run
        # every time under the OLD code this card was last identified under).
        name = card.name or ""
        number = (card.number or "").strip() or None
        total = (card.printed_total or "").strip() or None
    if not name and not number:
        return CardReading(READING_NONE)
    return CardReading(READING_OK, name, number, total if number else None)


def newer_read_entry(
    card: master.Card, read: JoinRead, position: join.Position, game_join: GameJoin,
    match: join.SkuMatch,
) -> Optional[queues.QueueEntry]:
    """The Review entry for a card whose read now disagrees, on name or finish, with what the join
    matched. None when they agree. A newer name agrees when, folded, it is the run's read name or the
    matched row's name. A blank current name, or a finish missing on one side, disagrees with nothing."""
    reading = card_reading(card)
    name = reading.name if reading.outcome == READING_OK else ""
    finish = _detected(card.detected_finish, game_join.game)
    # Stricter than `emit`'s `join.name_disputes`, which lets a near name (`Dunsparce ex`) through.
    # The same slip read twice binds, and so does a re-read that corrects it to the row's name.
    folded = join._name_compare_key(name)
    renamed = folded and folded != join._name_compare_key(read.name)
    if renamed and not join.name_reads_exactly(name, match.row):
        reason, rows = routing.NAME_DISPUTED, [match.row]
    elif finish and read.finish and finish != read.finish:
        printing = (tcgcsv.SET_COLUMN, tcgcsv.NUMBER_COLUMN, tcgcsv.NAME_COLUMN)
        reason = variant.AMBIGUOUS_NO_SIGNAL
        rows = [
            row for row in game_join.export.rows
            if all(row.get(column) == match.row.get(column) for column in printing)
        ]
    else:
        return None
    return queues.QueueEntry(
        position=_key(position),
        box=position.box,
        index=position.index,
        label=join.place_text(game_join.game, position),
        photo=card.photo,
        read={
            "name": name,
            "number": reading.number,
            "printed_total": reading.printed_total,
            "detected_finish": finish,
            DECLINED: True,
        },
        confidence=card.confidence,
        reason=reason,
        candidates=_candidate_rows(rows, game=game_join.game),
        market=None,
    )


def box_views(
    inventory: master.Inventory, boxes: Optional[Iterable[int]] = None
) -> Dict[int, join.BoxView]:
    """Every box's D58 label coordinates, read off the live store in one pass.

    THE REPORT AND THE SCREEN HAVE TO SPELL ONE ADDRESS. A card's number counts the cards on
    hand in its box, so a reporter that renders without this answers in the numbering system
    D58 replaced — and prints it beside a screen that does not, with nothing saying which is
    which. `server/capture_server.py:_Places._walk` is the other implementation of this walk
    and the two are asserted equal on a real card in T7, which is the same shape
    `make port-agreement` uses for the other pair of languages that must agree.

    THIS FIXES A DEFECT OLDER THAN D58 ON ITS WAY PAST. Every `Position` built in this file
    used to pass NO layout at all, so a box-2 queue entry was written as `Section 1 · Card
    300` where the app rendered `Section 4 · Card 48`. Two renderers, two answers, and
    nothing had ever compared them.

    A POOLED CARD IS SKIPPED BY RULING (D24) and a TERMINAL one by state (D26/D10) — the
    same two exclusions `_walk` makes, for the same two reasons: one never had a slot and
    the other has left it. A record that will not coerce degrades its whole box to index
    space rather than being skipped past, because a card nobody can place might be one of
    the cards being counted.

    `boxes=None` (the default, and every existing caller's behavior before the paginated value page) WALKS EVERY CARD IN THE STORE, exactly as before — needed by `do_pipeline_value`
    and `do_pipeline_value_page`, which rank across every box there is. `boxes={...}` BOUNDS
    THE WALK to exactly those box numbers, through the SAME indexed `select(box=n)` the
    unbounded branch already uses — needed by a caller whose positions already name a
    bounded set of boxes (a run's own `pricing.json` positions, a cross-run worklist's
    merged positions), where walking the whole store to answer a question about five boxes
    is the exact defect item 7 exists to remove.

    THIS DELIBERATELY DOES NOT CALL `Inventory.records_in`, WHICH AN EARLIER DRAFT OF THIS
    FUNCTION DID. `records_in` opens with `self._positions_in(box)` — "the refusal, before
    anything is built" — and `_positions_in` runs a STORE-WIDE orphan scan (every record
    whose `box` or `idx` column reads NULL, `store/master.py:_positions_in`, unconditionally,
    regardless of which box was asked about) before it ever looks at the requested box. That
    scan is `next_index`'s own invariant and is right where `next_index` uses it — an index
    must never collide with a record anywhere the allocator cannot see — but it makes
    `records_in` itself O(store) on every call, which would have made the "bounded" branch
    here pay a full-store cost per box, silently defeating item 7's own point. Measured while
    writing this: a single corrupt record in box 3 made `records_in(1)` ALSO raise
    `BadPosition`, because the orphan scan it runs first is not scoped to box 1 at all — the
    exact cross-box coupling the docstring below promises never happens.

    THE TWO BRANCHES DEGRADE DIFFERENTLY, AND BOTH ARE DELIBERATE. The unbounded branch
    degrades the WHOLE result to `{}` the instant any record's position will not coerce —
    unchanged from today, because a caller asking about the whole store has no way to know
    in advance which boxes are "the good ones", so a partial answer would be indistinguishable
    from a complete one that happened to have fewer boxes. The bounded branch degrades ONE
    box at a time for a record already correctly bucketed under it — a `boxes={3, 7, 12}`
    caller whose box 7 holds a record with an unreadable INDEX still gets correct views for
    3 and 12, because the caller already knows exactly which boxes it is asking about and a
    corrupt index in box 7 does not render its knowledge of box 3 any less true. A box
    `boxes` names that holds no on-hand card at all (never created, or every card departed or
    pooled) is simply absent from the result — the same rule the unbounded branch already
    follows for a box no located record names.

    A NAMED, NARROW GAP: a record whose own `box` COLUMN is itself unreadable is invisible to
    every `select(box=n)` query, bounded or not, because that is what "unreadable" means for
    an indexed column — there is no number to compare it against. The unbounded branch still
    catches this (its single unfiltered pass sees the record's raw value directly and
    degrades everything, which is safe precisely because it is drastic), but the bounded
    branch cannot attribute such a record to any one of the boxes it was asked about without
    re-introducing the store-wide scan this item removes. This is narrower than it sounds:
    every write path this repo exercises allocates `box` through `next_index`/`allocate_
    capture`, so a `box` column that will not coerce back to an int can only arise from a
    record hand-edited outside those paths — the store-wide degrade above stays the backstop
    for that case wherever a caller has no bound to offer.
    """
    if boxes is not None:
        grouped: Dict[int, List[Tuple[int, bool]]] = {}
        for number in boxes:
            try:
                n = int(number)
            except (TypeError, ValueError):
                continue
            found_any = False
            broken = False
            rows: List[Tuple[int, bool]] = []
            for _key, (idx_raw, game_raw, state) in inventory.cards.select(
                ("idx", "game", "state"), box=n
            ):
                found_any = True
                try:
                    index = int(idx_raw)
                except (TypeError, ValueError):
                    broken = True
                    break  # this one box degrades; the others in `boxes` do not
                game = str(game_raw or games.DEFAULT_GAME)
                try:
                    if not games.get(game)["located"]:
                        continue
                except games.UnknownGame:
                    pass
                rows.append((index, master.state_is_on_hand(state)))
            if broken or not found_any:
                continue
            grouped[n] = rows
    else:
        grouped = {}
        for _key, (box_raw, idx_raw, game_raw, state) in inventory.cards.select(
            ("box", "idx", "game", "state")
        ):
            try:
                at = (int(box_raw), int(idx_raw))
            except (TypeError, ValueError):
                # Which box it belonged to is exactly what could not be read, so every box
                # loses its count — `_walk`'s own store-wide degrade, for its reason.
                return {}
            game = str(game_raw or games.DEFAULT_GAME)
            try:
                if not games.get(game)["located"]:
                    continue
            except games.UnknownGame:
                pass  # unregistered reads as located, exactly as `join.is_located` answers
            grouped.setdefault(at[0], []).append(
                (at[1], master.state_is_on_hand(state))
            )

    views: Dict[int, join.BoxView] = {}
    for number, rows in grouped.items():
        try:
            sections = inventory.sections_for(number)
        except master.BadSections:
            # A layout that will not validate means the section and card numbers are
            # unknown, which is `_Places.view`'s call and not a new one.
            sections = ()
        entry = inventory.box(number)
        views[number] = join.BoxView(
            sections=sections,
            occupied=tuple(i for i, on_hand in sorted(rows) if on_hand),
            departed=tuple(i for i, on_hand in sorted(rows) if not on_hand),
            # The label says the box's name (D259), read at the same
            # moment as the layout, so the report and the screen spell one address.
            name=entry.name if entry is not None else None,
            order=inventory.box_order(number),
        )
    return views


class LiveReading(NamedTuple):
    """One export's `Total Quantity` for a SKU, and WHEN that file was read (D87, amended).

    The time is the file's mtime — `cli/runs.py:describe_source` — which is the fetch time
    for a fetched export and the file's own for an upload. It is what `Listing.live_reading`
    weighs the store's own `live_as_of` against, so a reading is never carried without it.
    """

    quantity: int
    as_of: str


def _live_by_sku(
    exports: Mapping[Path, tcgcsv.Export], as_of: Mapping[Path, str]
) -> Dict[str, LiveReading]:
    """`Total Quantity` per SKU, with its time, across every export this run was handed (D59).

    Unioned across files without a per-game partition, which is safe for exactly one
    reason: a `TCGplayer Id` is unique across the marketplace, so two games' exports cannot
    collide on one. D25's partition is about which CATALOG a card is joined against, and
    nothing here joins anything. A SKU present in two files takes the NEWER file's reading,
    by `master.newer_stamp` — the same arbitration `_copies_out` then applies against the
    store, one register down.
    """
    return newest_readings([live_of_export(export, as_of[path]) for path, export in exports.items()])


def live_of_export(export: tcgcsv.Export, stamp: str) -> Dict[str, LiveReading]:
    """`Total Quantity` per SKU off ONE export, each dated `stamp`. A function of the file alone,
    so the server holds it per file (`server/pipeline_routes.py`'s `_EXPORT_LIVE`)."""
    out: Dict[str, LiveReading] = {}
    for row in export.rows:
        sku = row.get(tcgcsv.SKU_COLUMN)
        if not sku:
            continue
        try:
            reading = LiveReading(
                tcgcsv.parse_quantity(row[tcgcsv.LIVE_QUANTITY_COLUMN]), stamp
            )
        except (ValueError, TypeError, KeyError):
            # AN UNREADABLE CELL ON A ROW THIS RUN NEVER TOUCHES MAY NOT TAKE THE JOIN
            # DOWN. `live_before` used to read this column lazily, for matched SKUs
            # only; walking every row of a 10,000-row export widens what one bad cell
            # can reach, so the widening is paid for here rather than by the operator.
            # SKIPPING IS NOT DEFAULTING TO ZERO ANY MORE, and an earlier version of
            # this comment said the two were the same: `_copies_out` used to read this
            # map with `.get(sku, 0)`. An absent SKU now keeps the STORE's reading
            # (`Listing.live_reading` with no quantity), and a zero is a reading of
            # zero at the file's time, so a row nobody could read is left out rather
            # than read as "nothing live". What is bought is the same as before and
            # worth stating plainly — an unreadable cell on a row this run never matches
            # decides nothing, where it once took the whole join down. A cell on a row
            # the run DOES match still raises, from `SkuMatch.live_before`, and that is
            # right: the cap for a SKU being joined may not be computed from a number
            # nobody could read.
            continue
        # THE FIRST ROW OF A SKU WINS: every row of one file carries the same stamp, and an
        # equal stamp is not newer (`master.newer_stamp`).
        out.setdefault(sku, reading)
    return out


def newest_readings(per_export: Sequence[Mapping[str, LiveReading]]) -> Dict[str, LiveReading]:
    """One map from several exports' maps, in order: a SKU in two takes the NEWER reading, and the
    earlier one on a tie (`master.newer_stamp`)."""
    out: Dict[str, LiveReading] = {}
    for readings in per_export:
        for sku, reading in readings.items():
            held = out.get(sku)
            if held is None or master.newer_stamp(reading.as_of, held.as_of):
                out[sku] = reading
    return out


class _SkuCardRow(NamedTuple):
    """The handful of a card's indexed columns `_copies_out` and `unsent_counts` need,
    read without building a `Card` object at all (`Rows.select`).

    `run` is carried even though neither reads it, because `server/pipeline_routes.py:_unsent_ledger`
    shares this same dict and needs `run` to decide which run a copy belongs to. Carrying one extra
    column costs nothing extra: `select()` reads it off the same row in the same query.
    """

    key: str
    state: str
    box: object
    index: object
    captured_at: Optional[str]
    state_at: Optional[str]
    run: Optional[str]
    capture_id: Optional[str] = None  # what a pull records, for `_claim_out`
    # The card's read and the act that bound its SKU, for the disputed-read hold on the worklist.
    # None from `_rows_for`, whose callers count copies only.
    read_name: Optional[str] = None
    bound_by: Optional[str] = None


def _cards_by_sku(inventory: master.Inventory) -> Dict[str, List[_SkuCardRow]]:
    """Every card's SKU, state and position, in ONE pass, grouped by SKU.

    THIS REPLACES O(listings) REPEATED `Inventory.positions_for_sku` CALLS WITH ONE
    `Rows.select()`. `_copies_out` used to call `positions_for_sku`/`copies_not_sold`/
    `sales_before` — each a `Rows.where(sku=sku)` — 2 to 3 times per listing; measured at
    0.9s over 492 listings (D156). The SQL half of each call was already an indexed lookup
    (`cards_sku`, in `store/db.py`) and always has been — the cost is `Rows.where`'s own
    closing filter (`store/rows.Rows`'s `where`), which re-scans the ENTIRE `_loaded` cache on
    every call regardless of whether the SQL half found the row via the index, and `_loaded`
    grows with every SKU this loop has already visited. One `select()` with no filter
    touches the underlying table exactly once and — unlike `where()` — never writes into
    `_loaded` at all (`Rows.select` builds no `Card` objects), so its own cost is
    a single SQL scan plus one Python pass over the result, O(cards), done once rather than
    once per listing.

    A CARD WITH NO SKU IS EXCLUDED, matching every caller this replaces: `positions_for_sku`
    filters on `sku=sku` and a query for `sku=None` (never issued by any caller here, which
    only ever asks about real SKUs) would not reach these rows anyway; the check here keeps
    the returned dict's keys exactly the set of real, non-empty SKUs the store holds.
    """
    grouped: Dict[str, List[_SkuCardRow]] = {}
    for key, (sku, state, box, index, captured_at, state_at, run, capture_id, read_name, bound_by) in inventory.cards.select(
        ("sku", "state", "box", "idx", "captured_at", "state_at", "run", "capture_id", "read_name", "bound_by")
    ):
        if not sku:
            continue
        grouped.setdefault(str(sku), []).append(
            _SkuCardRow(key, state, box, index, captured_at, state_at, run, capture_id, read_name, bound_by)
        )
    return grouped


def _rows_for(inventory: master.Inventory, skus: Iterable[str]) -> Dict[str, List[_SkuCardRow]]:
    """`_cards_by_sku` for the named SKUs only: one indexed read per SKU, never a walk."""
    columns = ("state", "box", "idx", "captured_at", "state_at", "run", "capture_id")
    return {
        sku: [_SkuCardRow(key, *values) for key, values in inventory.cards.select(columns, sku=sku)]
        for sku in skus
    }


def _copies_out(
    inventory: master.Inventory,
    live_by_sku: Mapping[str, LiveReading],
    *,
    by_sku: Optional[Mapping[str, Sequence[_SkuCardRow]]] = None,
    skus: Optional[Iterable[str]] = None,
    bought: Optional[Mapping[str, order_store.Bought]] = None,
) -> Tuple[Dict[str, int], Dict[str, int]]:
    """Per SKU: how many copies TCGplayer is holding right now, live AND pending (D59) —
    and, beside it, the `live` figure that answer was computed from.

    ONE NUMBER, AND THAT IS THE WHOLE OF D59. It is per SKU and global: the unsent count
    (`pipeline/sendguard.py:unsent`, D147) is the copies on hand less this figure, and
    `pipeline/join.py:SkuMatch.add_to_quantity` spends the cap against it. A figure taken off one
    box's positions would enforce the cap once per box.

        min(live + pushed + staged, max(live, copies not sold))

    THE FLOOR IS THE NEWEST READING OF `live`, AND IT CANNOT BE ARGUED BELOW. D8 and D11
    put the authority in `Total Quantity`, and it keeps it — for the moment the file was
    read. Where the store has set `live` LATER (a D34 release, a `reconcile
    --live` against a fresher export), the store's figure is the floor instead, and the
    older file cannot re-open the cap OR close it. `Listing.live_reading` is the one rule,
    the store's `live_observed_at` is what it reads, and `live_now` carries the figure it chose
    to `SkuMatch.live_out` so no sentence downstream is printed off the reading it lost.

    Returns `(copies_out, live_now)`: the first is what the cap subtracts, the second the
    live figure it was built on, per SKU.

    `bought` IS `bought_copies`' ANSWER. A caller that will offer copies for sale passes it, so a
    copy bought out of the claim does not stand in the claim as well as in `bought`.

    A claim that recorded its first reading is not aged by this formula: `_claim_out` counts it
    forward from that reading (D147). The rest of this docstring is about a claim that recorded none.

    THE CEILING IS PHYSICAL, AND IT IS WHAT CORRECTS A STUCK `pushed`. `Listing.held` is a
    claim this Mac made when it wrote a CSV; `cli/cmd_reconcile.py` is the only thing that
    clears it, and an operator who never exports from Staged never does. Once the import
    LANDS, the export reports those copies live and the claim double-counts them. It cannot
    be true that TCGplayer holds more copies than we sent and have not sold, so
    `copies_not_sold` is what says so — no write, no inference about what landed, and no
    second CSV. A RETIRED copy still counts as sent: see that method for why.

    `Listing.held` rather than `pushed + staged` spelled out again. That property is the
    closest thing this pipeline has to a spec for this arithmetic and it had no caller.
    """
    if by_sku is None:
        by_sku = _cards_by_sku(inventory) if skus is None else _rows_for(inventory, skus)
    out: Dict[str, int] = {}
    live_now: Dict[str, int] = {}
    for sku in set(live_by_sku) | set(inventory.listings) if skus is None else skus:
        entry = inventory.listings.get(sku)
        reading = live_by_sku.get(sku)
        # A sale ages a claim, and a counted sale can be a pull the reading already holds
        # (`_pulls_the_reading_holds`). A SKU with neither reads no history.
        needs = entry is not None and (entry.held or (entry.sold_here and sku in (bought or {})))
        buried = inventory.buried_sales().get(sku, ()) if needs else ()
        figure, live = _out_for(entry, reading, by_sku.get(sku, ()), buried, (bought or {}).get(sku))
        if reading is not None or entry is not None:
            live_now[sku] = live
        if figure is not None:
            out[sku] = figure
    return out, live_now


def _read_at(entry: Optional[master.Listing], reading: Optional[LiveReading]) -> Optional[str]:
    """When the live figure `_out_for` counts for one SKU was read."""
    offered, as_of = (reading.quantity, reading.as_of) if reading else (None, None)
    return entry.reading_taken_at(offered, as_of) if entry is not None else as_of


def read_times(
    inventory: master.Inventory, live_by_sku: Mapping[str, LiveReading]
) -> Callable[[str], Optional[str]]:
    """SKU -> when the live figure `_copies_out` counts for it was read, for `bought_copies`.

    A claim's first send read TCGplayer itself, and the store may hold no reading that new. An order
    placed before that send is inside what it read, so the later of the two times is the answer."""

    def when(sku: str) -> Optional[str]:
        entry = inventory.listings.get(sku)
        read_at = _read_at(entry, live_by_sku.get(sku))
        if entry is None or entry.first_reading is None or entry.held <= 0:
            return read_at
        first = entry.first_reading[1] or entry.pushed_at
        return first if read_at is not None and master.newer_stamp(first, read_at) is True else read_at

    return when


def bought_copies(
    inventory: master.Inventory,
    ledger: order_store.Ledger,
    read_at: Callable[[str], Optional[str]],
    skus: Optional[Iterable[str]] = None,
    by_sku: Optional[Mapping[str, Sequence[_SkuCardRow]]] = None,
) -> Dict[str, order_store.Bought]:
    """SKU -> what orders have bought of it as of `read_at(sku)` (`Ledger.bought`), for each SKU an
    order names. `skus` scopes the answer, and `by_sku` is the card rows a caller already read.
    Every reader of the unsent count takes this beside `_copies_out` (D147, D273)."""
    index = ledger.lines_by_sku()
    pulled = functools.lru_cache(maxsize=None)(ledger.pulled_copies)  # one walk, however many SKUs ask
    out: Dict[str, order_store.Bought] = {}
    for sku in index if skus is None else {str(sku) for sku in skus} & set(index):
        answer = ledger.bought(
            sku,
            read_at(sku),
            functools.partial(_sold_marks, inventory, sku),
            index[sku],
            pulled,
            functools.partial(_captured, inventory, sku, by_sku),
        )
        if answer.orders or answer.marks or answer.lines:
            out[sku] = answer
    return out


def _captured(
    inventory: master.Inventory, sku: str, by_sku: Optional[Mapping[str, Sequence[_SkuCardRow]]]
) -> List[Optional[str]]:
    """When each copy of `sku` that is on hand was captured."""
    rows = _rows_for(inventory, [sku])[sku] if by_sku is None else by_sku.get(sku, ())
    return [row.captured_at for row in rows if master.is_on_hand(row)]


def _sold_marks(inventory: master.Inventory, sku: str) -> List[Tuple[Optional[str], datetime]]:
    """(capture id, when) for each copy of `sku` marked sold, pulled or by hand, a deleted box's
    too (`Inventory.buried_sales`). The sold cards are read as columns, never loaded."""
    sales = [
        (capture_id, state_at)
        for _key, (state, capture_id, state_at) in inventory.cards.select(
            ("state", "capture_id", "state_at"), sku=sku
        )
        if state == master.SOLD
    ]
    sales += inventory.buried_sales().get(sku, ())
    return [(capture_id, at) for capture_id, at in ((c, clock.parse(a)) for c, a in sales) if at is not None]


#: The order in which `_claim_out` takes events of one moment. An order placed at a send's own
#: moment buys from what that send added, and one placed at a reading's moment is inside it.
_SENT, _ORDERED, _SOLD, _READ = range(4)


def _claim_out(
    entry: master.Listing,
    rows: Sequence[_SkuCardRow],
    buried: Sequence[Tuple[Optional[str], Optional[str]]],
    bought: order_store.Bought,
    read_at: Optional[str],
    newest: int,
) -> Optional[int]:
    """What TCGplayer holds of a claim that recorded its first reading (D147), before the newest
    reading's floor. None where that claim has no readable time.

    It starts at the copies live at the first reading, adds each send, takes off each order placed
    since and each card sold that no order stands for, and is never under 0 at any step. So a sale
    of a copy that was never listed takes nothing from a later send. An order takes off only the
    copies that something else accounts for (`OrderedLine.leaves`): a copy that went out with no
    card recorded stays in the claim.

    A CARD SOLD BY HAND BESIDE AN ORDER THAT HAS NO CARD YET IS THAT ORDER'S CARD where
    `store/orders.py` `stands_for` allows. An order placed before the first reading is inside it, so its
    card takes nothing off, also a card marked before that reading, which is spent on it. An order with
    no readable time takes nothing off, a pull of its card included.

    A card sold by hand is not a copy that a later order still owes (`Bought.unseen`), and it can be
    the card of an order with no readable time that was filled by hand (`Bought.undated_fills`).

    `newest` is the newest reading's figure and `read_at` when it was taken. WITH NOTHING LIVE, a
    sale counts only if it came before that reading (D150): a later one cannot have been a listed
    copy. It can still be the card of an order's line, which then takes that copy off."""
    nothing_live = newest <= 0
    if entry.first_reading is None:
        return None
    live_then, read_then = entry.first_reading
    sent = clock.parse(entry.pushed_at)
    start = clock.parse(read_then) or sent
    if sent is None or start is None:
        return None
    first = entry.held - sum(added for _at, added, *_rest in entry.later_sends)
    # COPIES THAT LEFT THE CLAIM PAST WHAT THE FIRST SEND AND ITS READING HOLD come off the later
    # sends, oldest first.
    short = max(0, -(max(0, int(live_then)) + first))
    # (WHEN, RANK, FIGURES)
    events: List[Tuple[datetime, int, Tuple[Any, ...]]] = [(sent, _SENT, (0, first))]
    for at, added, _send, floor, floor_read in entry.later_sends:
        gone = min(short, added)
        short, added = short - gone, added - gone
        moment = clock.parse(at) or sent
        if floor_read is None:
            events.append((moment, _SENT, (floor, added)))
        else:
            taken = clock.parse(floor_read) or moment
            if taken > start:  # an older reading is superseded by the first one
                events.append((taken, _READ, (floor,)))
            events.append((moment, _SENT, (0, added)))

    # CARD BY CARD, WHICH ORDER HOLDS EACH PULLED ONE: one before the first reading (`before`), one
    # whose sale takes nothing more off (`since`), or one with no order event (`apart`).
    before: Set[str] = set()
    since: Set[str] = set()
    apart: Set[str] = set()
    # THE ORDERED COPIES WITH NO CARD RECORDED, each as (its line, the close that bounds its mark,
    # when each card its line takes was marked).
    waiting: List[Tuple[order_store.OrderedLine, Optional[str], List[datetime]]] = []
    for line in bought.lines:
        placed = clock.earliest_moment(line.placed_at)
        took: List[datetime] = []
        cardless = [(line, closed, took) for closed in line.cardless]
        if placed is None:
            # AN ORDER WITH NO READABLE TIME HOLDS WHAT IT ASKS FOR AND NEVER LOWERS THE CLAIM: nothing
            # shows that it bought from it, so a pull of its card takes nothing off. The offer may be
            # one copy too low for such an order, never one too high.
            since.update(line.pulled)
        elif placed < start:
            before.update(line.pulled)
            waiting += cardless
        elif line.read or line.closed_at:
            # A closed line holds nothing as bought, so what it takes comes off here, whenever it was read.
            since.update(line.pulled)
            events.append((placed, _ORDERED, (line, took, cardless)))
        else:
            apart.update(line.pulled)

    # A DELETED BOX'S SALE KEEPS ITS CAPTURE ID (`Inventory.buried_sales`), so a pulled card is known
    # by its id whether or not its record stands.
    sold = [(row.capture_id, row.state_at) for row in rows if row.state == master.SOLD]
    for capture_id, at in sold + list(buried):
        when = clock.parse(at)
        card = str(capture_id) if capture_id else None
        if when is None or card in before or card in since:
            continue
        read_since = master.newer_stamp(read_at, at) is True
        # A SALE THAT ONLY SPENDS A LINE'S COPY: the first reading already shows it, or it came after a
        # reading of nothing. It takes nothing off, but a hand mark can still be an order's card.
        spends = when <= start or (nothing_live and not read_since)
        if spends and when > start and card in apart:
            continue
        events.append((when, _SOLD, (card not in apart, read_since, spends)))
    seen = clock.parse(read_at)
    if seen is not None and seen > start and not nothing_live:
        events.append((seen, _READ, (newest,)))

    turns = sorted(events, key=lambda event: (event[0], event[1]))
    # WHICH LINE TAKES EACH HAND MARK. A mark that a line takes is its card and takes nothing off.
    cards: Set[int] = set()
    loose: List[int] = []  # the hand marks since the first reading that no line takes
    for n, (moment, rank, figures) in enumerate(turns):
        if rank == _ORDERED:
            waiting += figures[2]
        elif rank == _SOLD and figures[0]:
            fits = [
                each
                for each, (line, closed, took) in enumerate(waiting)
                if order_store.stands_for(moment, line.placed_at, closed, line.idle, line.quantity, took)
            ]
            # THE LINE THAT CLOSES FIRST TAKES IT, so a later mark still finds a line that can.
            holder = min(fits, key=lambda each: (waiting[each][1] is None, waiting[each][1] or ""), default=None)
            if holder is not None:
                waiting.pop(holder)[2].append(moment)
                cards.add(n)
            elif not figures[2]:
                loose.append(n)

    def counted(cards: Set[int]) -> int:
        """The claim after every event, where the sales `cards` take nothing off."""
        # A PULL FOR AN ORDER THE READING CANNOT SHOW STILL HOLDS ITS LISTED COPY until its own sale.
        unseen = bought.unseen + sum(1 for _at, rank, figures in turns if rank == _SOLD and not figures[0])
        out = max(0, int(live_then))
        shown = out  # the copies the latest reading showed live that no sale has taken since
        for n, (_moment, rank, figures) in enumerate(turns):
            if rank == _SENT:
                floor, added = figures
                out = max(0, max(out, floor) + added)
                shown = max(shown, floor)
            elif rank == _READ:
                out, shown = max(out, figures[0]), figures[0]
            elif rank == _ORDERED:
                # THE READING LOST EVERY COPY THE ORDER BOUGHT, AND THE CLAIM ONLY THOSE ACCOUNTED FOR.
                line, took, _cardless = figures
                out, shown = max(0, out - line.leaves(len(took))), shown - line.quantity
            else:
                by_hand, read_since, spends = figures
                unseen -= 0 if by_hand else 1
                if n not in cards and not spends and (not by_hand or read_since or shown > unseen):
                    # A HAND SALE TAKES A COPY OFF ONLY WHERE ONE CAN HAVE BEEN LIVE (D59, D150): the
                    # latest reading left one that no order it cannot show holds, or a reading since
                    # holds the sale.
                    out, shown = max(0, out - 1), shown - 1
        return out

    # AN ORDER WITH NO READABLE TIME THAT WAS FILLED BY HAND HAS ITS CARD AMONG THE MARKS NO LINE TAKES.
    # Nothing says which, so each such copy is given the mark that leaves the most out.
    for _ in range(min(bought.undated_fills, len(loose))):
        cards.add(max((n for n in loose if n not in cards), key=lambda n: counted(cards | {n})))
    return counted(cards)


def _pulls_the_reading_holds(
    bought: order_store.Bought,
    rows: Sequence[_SkuCardRow],
    buried: Sequence[Tuple[Optional[str], Optional[str]]],
    read_at: Optional[str],
) -> int:
    """The counted sales that are cards pulled for an order the reading can show (`OrderedLine.read`)
    and that the reading is not shown to hold: an order with no readable time, whose sale takes the
    press's time, and an order with a date alone on the reading's day. The reading may already show
    that sale, so it is not taken off again. A copy wrongly held is safer than one sold twice.

    A sale's time is the order's, else the card's (`_order_sold_at`, `Listing.sale`)."""
    placed = {card: line.placed_at for line in bought.lines if line.read for card in line.pulled}
    sales = [(row.capture_id, row.state_at) for row in rows if row.state == master.SOLD] + list(buried)
    return sum(1 for card, at in sales if card in placed and not master.reading_holds(read_at, placed[card] or at))


def _claim_left(entry: master.Listing, claim: int, sold: Sequence[Optional[str]]) -> Tuple[int, List[Optional[str]]]:
    """What is left of a claim that recorded no first reading after the sales `sold`, and the sales
    that took a copy off it.

    A SALE TAKES FROM WHAT HAD BEEN SENT BY THEN, never under 0, so an old sale takes nothing from
    a later send. Each later send stands on the live figure it was sized on (`Listing.push`). A sale
    with no readable time takes only from the copies no later send added."""
    later = entry.later_sends
    first = claim - sum(added for _at, added, *_rest in later)
    # COPIES THAT LEFT THE CLAIM PAST WHAT NO LATER SEND ADDED come off the later sends, oldest first.
    short = max(0, -first)
    never = datetime.max.replace(tzinfo=timezone.utc)
    events: List[Tuple[datetime, int, Any]] = []
    for at, added, _send, floor, _floor_read in later:
        gone = min(short, added)
        short -= gone
        events.append((clock.parse(at) or never, _SENT, (floor, added - gone)))
    events += [(clock.parse(at) or datetime.min.replace(tzinfo=timezone.utc), _SOLD, at) for at in sold]
    out = max(0, first)
    used: List[Optional[str]] = []
    for _moment, rank, figure in sorted(events, key=lambda event: (event[0], event[1])):
        if rank == _SENT:
            out = max(out, figure[0]) + figure[1]
        elif out > 0:
            out -= 1
            used.append(figure)
    return out, used


def _out_for(
    entry: Optional[master.Listing],
    reading: Optional[LiveReading],
    rows: Sequence[_SkuCardRow],
    buried: Sequence[Tuple[Optional[str], Optional[str]]],
    bought: Optional[order_store.Bought] = None,
) -> Tuple[Optional[int], int]:
    """`_copies_out` for one SKU: `(copies out, live)`. The first is None where nothing was read
    and nothing was claimed. `buried` is the SKU's `Inventory.buried_sales`. `entry` may be a
    detached copy, which is how a release preview asks what the figure would be."""
    # THE STORE'S OWN `live` IS A SECOND READING, NOT A SECOND FLOOR, AND THE TWO ARE
    # TOLD APART BY TIME. `max(export, entry.live)` was tried and reverted: it closed
    # the post-reconcile hazard (pushed and staged both zero, a later under-reporting
    # export re-opening the cap) and opened its mirror, where a stale-HIGH stored value
    # outranked a fresh-LOW export and the SKU never refilled after a sale — T7's own
    # stale-export case went red. Both directions were a `max` over two readings nobody
    # had dated. `Listing.live_observed_at` dates the store's, the file's mtime dates the
    # export's, and `Listing.live_reading` picks the newer: the D59 hazard ("after a
    # reconcile nothing is standing") is closed by time rather than by trusting either
    # side, and the mirror cannot come back because an older store reading loses.
    #
    # A SKU absent from every export keeps the store's figure — D87's settlement finally
    # reaches the cap for the SKUs a run's own export does not cover. A row present with
    # a BLANK cell is a reading of zero at the file's time, which is the measured defect
    # (a recorded export fetched fifteen minutes before its emit), and it now loses to
    # the newer settlement instead of overwriting it.
    offered = reading.quantity if reading else None
    as_of = reading.as_of if reading else None
    read = (
        entry.live_reading(offered, as_of)
        if entry is not None
        else (reading.quantity if reading else 0)
    )
    read = max(0, int(read))
    # A HAND MARK THAT STANDS FOR A COPY AN ORDER HAD BOUGHT BY THE READING IS THAT SALE, which
    # the reading already shows. It is marked after the reading, so it is counted as pending,
    # and it is not taken off again.
    read_at = _read_at(entry, reading)
    seen = clock.parse(read_at)
    pending = entry.sales_pending(as_of) if entry is not None else 0
    if bought:
        held = bought.marked_after(seen) + bought.undated_fills + _pulls_the_reading_holds(bought, rows, buried, read_at)
        pending = max(0, pending - held)
    # THE ESTIMATE, ARBITRATED BY THE SAME TWO RULES THE STORE WRITES BY (D115).
    # `live_reading` picks which READING to believe and `sales_pending` picks which SALES
    # survive it, so this line and `Listing.observe_live` cannot answer differently about
    # one file — the property `_copies_out` has shared with the store since D87's
    # amendment, extended to the second fact rather than abandoned for it.
    #
    # THE CAP READS THE ESTIMATE AND NOT THE READING, and `check_listing_commands` pins
    # why: once an import has landed and `join` has drawn `staged` to zero, `claim` is 0
    # and the estimate is the ONLY arm of the `max` below that can refill a SKU after a
    # sale. On the reading alone, four live and two sold gives `max(4, -2) = 4`, no room,
    # and D7's refill is silently retired.
    # AN ORDER THE READING CANNOT SHOW TAKES ONE OF THE COPIES IT COUNTS, so a hand sale cannot
    # take that copy too.
    live = max(min(read, bought.unseen if bought else 0), read - pending)
    claim = entry.held if entry is not None else 0
    # THE SKIP READS THE READING, SO THIS MAP'S KEY SET DOES NOT MOVE. A SKU whose reading
    # is 1 and whose estimate is 0 must be RECORDED as zero rather than dropped: absent
    # from this map, `SkuMatch.held_out` and `live_out` are None and `copies_out`/
    # `live_now` fall back to the export row's own column — the pre-D87 answer, restored
    # silently, on exactly the rows a sale just touched.
    if read <= 0 and claim <= 0:
        return None, live
    # A CLAIM THAT RECORDED ITS FIRST READING IS COUNTED FORWARD FROM IT (D147). Everything below
    # is for a claim that recorded none, which can only be aged by the sales, each against what had
    # been sent by its time (`_claim_left`).
    if entry is not None and entry.first_reading is not None and claim > 0:
        counted = _claim_out(entry, rows, buried, bought or order_store.Bought(), read_at, read)
        if counted is not None:
            return max(live, counted), live
    # THE CEILING IS THE SALES, NOT THE STAMPED COPIES, AND THAT CHANGED UNDER THIS
    # BRANCH. It was `max(live, len(copies_not_sold(sku)))`, on the premise that we
    # cannot have SENT more copies than we own and have not sold — which held only while
    # `cli/cmd_emit.py` stamped a SKU onto exactly the copies it wrote into a file. D7's
    # amendment moved that stamp to `uncommitted_positions`, correctly: the cap
    # bounds the LISTING, not the IDENTITY, and copies past the fourth were invisible to
    # every SKU-keyed surface. A stamp now means MATCHED, so counting stamped copies
    # counts backstock that was never in any import file, the ceiling stops binding, and
    # the stuck-`pushed` correction this entry exists for quietly disappears.
    #
    # What survives the change is the arithmetic that never needed a stamp. `pushed` is
    # a count of copies SENT and it has no drawdown; a SALE is the one event that proves
    # a sent copy has left TCGplayer, because a copy cannot sell without having been
    # listed. So the claim is aged by the sales rather than bounded by the shelf, and
    # `live` remains the floor D8 and D11 make it.
    # AND IT ONLY AGES A CLAIM THE EXPORT CORROBORATES. A sale reduces what TCGplayer
    # holds only if the copy was THERE, and the export's reading is the only witness this
    # Mac has to that. What CHANGED is that the reading was being asked one question when
    # it can answer two (D150):
    #
    #   - A reading that reports copies LIVE vouches for every sale of the SKU. Our copies
    #     reach that shelf, so a copy that sold sold from it, whenever it sold. `sold` is
    #     every sale ever, which is the arm that has always been here.
    #   - A reading of NOTHING vouches for exactly the sales it was taken AFTER. A zero
    #     read on 09-11 against a copy that sold on 09-07 is that sale's own result; it is
    #     the reading the sale PRODUCED, not evidence the copy was never listed. This is
    #     D115's rule pointed the other way — that entry clears the store's own counter
    #     where it adopts a reading taken after the sales — and it is `sales_before`.
    #
    # A SALE AFTER A ZERO READING IS STILL NOT AGED, and that is not caution, it is the
    # arithmetic: the reading said nothing of ours was live at its own time, so a copy
    # that sold later cannot be shown to have been one of the copies this claim counts.
    #
    # NEITHER ARM DOUBLE-COUNTS, AND THE COMMENT THIS REPLACED SAID IT DID. `claim` is
    # `pushed + staged`, and NOTHING anywhere decrements it on a sale — `cmd_reconcile`
    # moves copies between its two halves and `cmd_join` draws `staged` down by the RISE
    # in live quantity, both of which leave a sale untouched. So a sale the reading has
    # already absorbed is one the claim has NOT, which is exactly why it has to be
    # subtracted here. The two arms are a `max` over two independent estimates and never a
    # sum, so a sale reaching both cannot be spent twice: four pushed and live-read four,
    # two sold, gives `max(4 - 2, 4 - 2)` and not two.
    #
    # AND THE CASE THE OLD GATE WAS ACTUALLY PROTECTING KEEPS ITS ANSWER, which is the
    # reason the fix is a second arm rather than the deletion of the first.
    # `check_listing_commands`' re-emit idempotence case — four pushed, one sold, export
    # SILENT — has no reading at all: `live_as_of` is null because an emit takes no
    # reading (that case asserts it by name), so `read_at` is None, `sales_before` counts
    # nothing, the claim stands at four and no fifth row is offered. The copies are
    # sitting in Staged and a card marked sold against that state did not leave
    # TCGplayer's hands, exactly as before.
    #
    # WHAT IS LEFT UNDER IT IS ONE AMBIGUITY AND IT IS NAMED RATHER THAN PAPERED OVER: a
    # SKU whose import landed in Staged and never went live reads zero too, so a copy sold
    # by hand against THAT state ages a claim it should not. Telling it from a sold-out
    # listing needs D59's own reopener — a marker that a copy actually reached an import
    # file — and a Staged-only listing is out of scope by the owner's choice (D150).
    #
    # AND SO DOES THE CORROBORATION GATE. "What did the export report" is a fact about the
    # FILE, and an estimate is not a file. Driven by the estimate the live arm would switch
    # off the moment the counted sales met the reading, taking the case above with it.
    #
    # `read_at` IS THE STAMP OF THE READING THAT WON, not the file's. `live_reading` may
    # have refused this export in favour of a newer settlement the store holds, and asking
    # "was this sale before the reading" of a reading that was not used is how the two
    # halves of one arbitration come apart. `Listing.reading_taken_at` is the same three
    # branches, so they cannot.
    # THE SAME TWO ARMS `positions_for_sku`/`copies_not_sold`/`sales_before` COMPUTED,
    # over the rows the caller read once, instead of three separate per-SKU
    # store reads each time the SKU is visited.
    # `Inventory.sales` over the rows already read: the sold rows, and `buried`.
    stamps = [row.state_at for row in rows if row.state == master.SOLD]
    stamps += [at for _capture_id, at in buried]
    if read <= 0:
        # `sales_before(sku, read_at)` exactly: strictly before the reading. A hand mark made after
        # it counts too where it is the sale of an order placed since the claim.
        stamps = [at for at in stamps if master.newer_stamp(read_at, at) is True]
        if bought and entry is not None and entry.claim_since is not None:
            stamps += [clock.iso(at) for at in bought.marks_after(seen, entry.claim_since)]
    if entry is None:
        return max(live, claim - len(stamps)), live
    left, used = _claim_left(entry, claim, stamps)
    # A COPY BOUGHT AND NOT YET PULLED HAS LEFT THE CLAIM AS A SOLD ONE HAS: it is counted off
    # beside this figure (`sendguard.unsent`), so it may not stand in the claim too. ONLY WHERE the
    # reading shows copies live: an order cannot have bought a copy TCGplayer was not showing. And
    # only as far as `Bought.taken_from` allows.
    if bought and read > 0:
        pulled = {card for line in bought.lines for card in line.pulled}
        marks = [row.state_at for row in rows if row.state == master.SOLD and str(row.capture_id) not in pulled]
        marks += [at for capture_id, at in buried if str(capture_id) not in pulled]
        left -= bought.taken_from(claim, used, entry.claim_since, entry.later_sends, marks)
    return max(live, left), live


class Pool(NamedTuple):
    """One SKU's copies as one pool (D147, D212): the keys on hand, how many TCGplayer holds, and
    how many of the copies on hand are unsent. No copy is named as sent."""

    keys: frozenset
    out: int
    unsent: int


def unsent_counts(
    inventory: master.Inventory,
    live_by_sku: Mapping[str, LiveReading],
    *,
    matched: Optional[Mapping[str, Iterable[str]]] = None,
    by_sku: Optional[Mapping[str, Sequence[_SkuCardRow]]] = None,
    skus: Optional[Iterable[str]] = None,
    down: Set[str] = frozenset(),
) -> Dict[str, Pool]:
    """Per SKU, off the store: the copies on hand, `copies_out`, and `sendguard.unsent` of the two.

    `down` names the stood-down cards (D37). A caller that asks which copies can BACK a listing or
    be sent passes `Snapshot.stood_down()`, as `_fill_pools` does. Without it the count is the shelf's.

    `matched` is SKU -> the positions an act matched to it that the store may not have stamped
    (`pipeline/sendguard.py:on_hand_keys`). `skus` scopes the answer to those SKUs with indexed
    reads, for a guard. A whole-store caller passes `_cards_by_sku`'s dict as `by_sku`. A count
    that will not read raises, and the caller refuses.
    """
    matched = matched or {}
    wanted = None if skus is None else list(skus)
    if by_sku is None:
        by_sku = _cards_by_sku(inventory) if wanted is None else _rows_for(inventory, wanted)
    out, _ = _copies_out(inventory, live_by_sku, by_sku=by_sku, skus=wanted)
    pools: Dict[str, Pool] = {}
    for sku in set(by_sku) | set(matched) if wanted is None else wanted:
        keys = sendguard.on_hand_keys(
            by_sku.get(sku, ()), inventory.cards, matched.get(sku, ()), sku
        ) - down
        held = out.get(sku, 0)
        pools[sku] = Pool(frozenset(keys), held, sendguard.unsent(held, keys))
    return pools


#: The refusal of a run that records no export. `POST .../join` knows it by these words, and answers the screen's
#: `NO_EXPORT_LINE` beside the command's own, which names a flag.
NO_EXPORT_RECORDED = "this run has no export recorded"
NO_EXPORT_LINE = "No price list is saved for this run. Press Fetch from TCGplayer."
_NO_EXPORT_MESSAGE = (
    f"{NO_EXPORT_RECORDED} — pass --export <filtered-export.csv> "
    "(join records it in the manifest, so later commands do not need it again)"
)


def export_for(run: runs.Run, override: Optional[str]) -> Path:
    """The export this run joins against. `--export` sets it; the manifest remembers it."""
    if override:
        return Path(override)
    recorded = run.export_path
    if recorded is None:
        raise runs.RunError(_NO_EXPORT_MESSAGE)
    return recorded


@dataclass(frozen=True)
class ExportPlan:
    """Which file answers for which game, decided by the files' own `Product Line` cells.

    `by_game` maps every game this run's cards claim to exactly one export file, in
    registry order. `notes` is anything worth saying that is not worth stopping for — a
    passed file that no card in the run needs is named there, because a file accepted and
    then ignored in silence is the same shape as a card silently dropped.
    """

    by_game: "OrderedDict[str, Path]"
    notes: Tuple[str, ...] = ()


def listing_game(card: Optional[master.Card], snapshot) -> Optional[str]:
    """The game of the product `card` holds, where the card now claims another game; else None. A card that
    holds a product is not matched again (`read_as_now`'s test), so it joins under that product's game, and
    the game it claims now asks for no price list."""
    if card is None or not card.sku or not card.game:
        return None
    entry = snapshot.skus.entries.get(card.sku)
    held = None if entry is None else games.game_for_product_line(entry.product_line)
    if held is None or games.get(held)["product_line"] == games.get(card.game)["product_line"]:
        return None
    return held


def _needed_games(cards: Mapping[str, dict], snapshot) -> "OrderedDict[str, List[str]]":
    """game -> position labels, for every card in `cards` that will reach a catalog.

    THE HALF OF `_games_needed` THAT DOES NOT NEED A RUN, split out for `exports_for_store`
    (D188): a store-backed join has no `identifications.json` to read and no
    reallocation to check — its `cards` mapping is `store_payload`'s own output, built from
    the CURRENT store, so a foreign box's cards can never be in it by construction. `_games_needed`
    below is now the thin wrapper that reads a run's file and clears D36's reallocation
    check before calling this.

    THE SAME RESOLUTION `load` APPLIES, source for source — the record's own claim, then the
    live inventory record, then the default-game backfill — so that the pre-flight check and
    the join can never disagree about which games a run holds. Cards that never reach a
    catalog claim no export: a card with no position or no identification is a pre-join
    failure, and a game with `catalogued: False` is held out by design. An UNREGISTERED game
    string raises here exactly as it would in `load` — a typo'd game is a loud stop, never a
    quiet bucket.
    """
    inventory = snapshot.inventory
    held_cards = inventory.cards
    # The same coordinates `load` renders in, off the same store, so a refusal names cards
    # by the numbers the operator will see on the screen they go looking on (D58). Bounded
    # to exactly the boxes THIS caller's own `cards` names — a run's
    # positions in the common case, or every box the store holds when `cards` is a
    # store-backed join's full `store_payload` (D188), where the bound simply names every
    # box that exists and costs nothing extra.
    boxes_needed = {
        record.get("box")
        for record in cards.values()
        if record.get("box") is not None
    }
    views = box_views(inventory, boxes=boxes_needed)
    needed: "OrderedDict[str, List[str]]" = OrderedDict()
    for key, record in sorted(cards.items()):
        box, index = record.get("box"), record.get("index")
        if box is None or index is None or not record.get("identification"):
            continue
        held = held_cards.get(key)
        # The store rung reads a live record at this run's RAW key, and it is safe against
        # a reused box number only because `refuse_reallocated` fired above (the file path)
        # or because `cards` was built from the live store to begin with (the store path).
        # Residual, and pre-existing: a pre-D21 record with no `game` in a box that had a
        # mid-box delete reads its NEIGHBOUR's game here, since this pass deliberately skips
        # `realign`.
        game = (
            listing_game(held, snapshot)
            or record.get("game")
            or (held.game if held is not None else None)
            or games.DEFAULT_GAME
        )
        if not games.is_catalogued(game):
            continue
        # `place_text`, not the bare label: a refusal names cards so the operator can find
        # them, and a pooled game's cards are named by the pooled fact and their key — the
        # label is the one string the pooled ruling says may never be printed for them.
        needed.setdefault(str(game), []).append(
            join.place_text(
                str(game), views.get(int(box), join.BoxView()).at(box, index)
            )
        )
    # Registry order, so refusals and reports list games the way every picker does.
    return OrderedDict(
        (game, needed[game]) for game in games.keys() if game in needed  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
    )


# The claims a join takes from the card as it stands.
_JOIN_CLAIMS = ("metadata_finish", "set_hint", "rarity_claim")


def _corrected_claims() -> set:
    """`(position, claim)` for every claim a person corrected, off the log. It tells a claim they emptied
    from one the card never held: both read as no claim."""
    return {
        (line.get("position"), name)
        for line in Store().named_events(master.CORRECTED)
        for name in line.get("changed") or {}
    }


def current_claims(payload: Dict[str, Any], inventory: master.Inventory, *, by_key: bool = True) -> Dict[str, Any]:
    """The run's payload with each card's claims as the card makes them NOW: finish, set hint and rarity.

    A card is followed by the `cid` its record holds, or read at the record's key where it holds none.
    `by_key=False` reads no key, for a caller that did not realign the payload first. A card the store
    no longer has keeps the record. So does a claim the card never held (a `--variant` fill, or a card
    first made by an earlier read), while a claim a person emptied is emptied here too. A card whose GAME
    was changed to another one after it was read loses its answer, so it goes to Review and is never
    joined as the old game. A card that claims no game has not changed it.
    """
    followed = []  # (key, record, the card it is for, or None)
    for key, record in (payload.get("cards") or {}).items():
        if record.get("cid"):
            found = inventory.cards.where(cid=record["cid"])
            held = found[0] if found else None
        else:
            held = inventory.cards.get(key) if by_key else None
        followed.append((key, record, held))
    # The log is read only where some record has a claim its card does not.
    lacking = any(
        held is not None and record.get(name) and not getattr(held, name)
        for _, record, held in followed for name in _JOIN_CLAIMS
    )
    corrected = _corrected_claims() if lacking else set()
    cards: Dict[str, Any] = {}
    for key, record, held in followed:
        if held is None:
            cards[key] = record
            continue
        places = (key, master.position_key(held.box, held.index))
        claims = {}
        for name in _JOIN_CLAIMS:
            value = getattr(held, name)
            emptied = any((place, name) in corrected for place in places)
            claims[name] = value if value or emptied or not record.get(name) else record[name]
        now = {**record, **claims}
        changed = bool(held.game) and "game" in record and (record["game"] or games.DEFAULT_GAME) != held.game
        if changed and record.get("identification"):
            now = _without_answer(now, held.game)
        cards[key] = now
    return {**payload, "cards": cards}


def _without_answer(record: Mapping[str, Any], game: str) -> Dict[str, Any]:
    """`record` for a card whose answer was read under another game than `game`, which the card claims
    now: the answer is not used, so the card goes to Review."""
    return {
        **record,
        "game": game,
        "identification": None,
        "status": routing.GAME_CHANGED,
        "error": "the game on this card was changed after it was read, so that answer is not used",
    }


def _read_for_another_game(card: Optional[master.Card], saved) -> bool:
    """Whether `saved`, the cache's answer at the card's place, was read under another game than the card
    claims now, so it is not used. A card that holds a product keeps it."""
    return (
        card is not None and bool(card.game) and not card.sku
        and saved is not None and saved.game not in (None, card.game) and saved.cid in (None, card.cid)
    )


def read_as_now(payload: Dict[str, Any], snapshot) -> Dict[str, Any]:
    """`current_claims`' game rule for a run read from the store, whose records name the card's game as it
    is now. The cache says which game the answer was read under (`_read_for_another_game`)."""
    cards: Dict[str, Any] = {}
    for key, record in (payload.get("cards") or {}).items():
        card = snapshot.inventory.cards.get(key)
        saved = snapshot.cache.get(key)
        if record.get("identification") and _read_for_another_game(card, saved):
            record = _without_answer(record, card.game)
        cards[key] = record
    return {**payload, "cards": cards}


def _games_needed(run: runs.Run) -> "OrderedDict[str, List[str]]":
    """game -> position labels, for every card this run will hand to a catalog.

    THE FILE PATH'S OWN TWIN OF `_needed_games`: read the run's frozen payload, clear D36's
    reallocation check against it, then hand the same per-record resolution the store path
    uses.
    """
    # Positions are not read here beyond the box number, and `load` realigns them a moment
    # later — so this reads the payload raw rather than paying for the photo digests twice.
    payload = run.read_identifications()
    snapshot = Store().read()
    inventory = snapshot.inventory
    # D36 (amended) — BEFORE the loop reads a record out of the store at this run's keys. A
    # box whose number was deleted and reused since this run is somebody else's drawer, and
    # the `held.game` fallback below would read a foreign card's game as this card's — which
    # is how the first refusal to fire named 53 riftbound cards in a Pokemon run.
    if not run.store_backed:
        payload = realign(payload, inventory, run)[0]
        refuse_reallocated(payload, inventory, run)
        payload = current_claims(payload, inventory)
    else:  # a store-read payload is at today's slots by construction
        payload = read_as_now(payload, snapshot)
    return _needed_games(payload.get("cards") or {}, snapshot)


def _refuse_uncovered(
    needed: "OrderedDict[str, List[str]]", covered: Sequence[str]
) -> None:
    """The game-with-no-export refusal (D25): exit 1, write nothing, name the cards."""
    missing = [game for game in needed if game not in covered]
    if not missing:
        return
    lines: List[str] = []
    for game in missing:
        positions = needed[game]
        lines.append(
            f"REFUSING: this run holds {len(positions)} {game} card(s) and no export "
            f"covers that game."
        )
        lines += [f"    {label}" for label in positions[:8]]
        if len(positions) > 8:
            lines.append(f"    ... and {len(positions) - 8} more")
    lines.append(
        "Every game in a run joins against its own Filtered CSV export — pass one "
        "--export per game; each file says which game it prices through its own "
        "Product Line column."
    )
    # The controls named are `app/src/BoxBrowse.tsx`'s `Correct claims` on a card and
    # `app/src/BoxOps.tsx`'s `Set claims` on the box operations panel; both open
    # `ClaimEditor`, whose `Game` picker is the D21 claim. The route they post to is not the
    # remedy — this used to send the operator to `PUT /inventory/<box>/<index>` by hand.
    lines.append(
        "If a card's game claim is wrong, correct it on #/inventory: open the card and "
        "press Correct claims, then pick the Game, or Set claims on the box operations "
        "panel for many cards at once. Then join again: a card whose game changed goes to Review."
    )
    lines.append("Nothing was joined, nothing was written, and no queue was touched.")
    raise runs.RunError("\n".join(lines))


def games_claimed(export: tcgcsv.Export) -> Tuple[str, ...]:
    """Which registered games this file's `Product Line` cells claim, in registry order.

    THE MAPPING `exports_for` DECIDES ON, EXTRACTED SO IT HAS ONE OWNER. D25's rule is that a
    file answers for its games off its own cells and never off its filename, and this is that
    rule as four lines. It is public because a second caller arrived: `server/pipeline_routes.py`
    has to know which games a freshly fetched export answers for BEFORE it can compose the
    list `exports_for` then rules on — which of the run's previously recorded exports are
    still needed, and which this file replaces. A private copy there would be two answers to
    "which game is this file", disagreeing at exactly the moment a run joined the wrong
    catalog.

    A game whose registry entry carries `product_line: None` (D22's `misc`) can never match,
    because `None` is not a `str` — which is the whole reason that field is None rather than
    the empty string a row could actually carry.
    """
    lines = tcgcsv.product_lines(export)
    return tuple(
        game
        for game in games.keys()  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
        if isinstance(games.get(game)["product_line"], str)
        and games.get(game)["product_line"] in lines
    )


def exports_for(
    run: runs.Run, overrides: Optional[Sequence[str]]
) -> ExportPlan:
    """Map export files to games off their `Product Line` cells, or refuse — before any
    catalog is built.

    NEVER FROM A FILENAME (D25). Each file is read and answers for the games whose
    `product_line` its rows carry; the mapping is then inverted to game -> file, which
    must be exactly one. Three refusals, all `RunError`, all before anything is joined,
    written, or queued, and none of them a prompt:

      - a file whose `Product Line` cells match no registered game — the wrong file, and
        silently ignoring it would be a dropped input;
      - two files claiming one game — there is no rule that could pick between them that
        is not a guess;
      - a game present in the run with no export — named card by card, with the
        correction route for a mis-claimed game.

    With no `--export` at all, the manifest's recorded mapping seeds the file list (the
    scalar-era manifest reads as the default game's file), and the files are re-read
    rather than trusted: the mapping is re-derived from what the files say TODAY, which is
    the property that makes a swapped-out file fail loudly instead of joining quietly.
    """
    if overrides:
        paths = [Path(p) for p in overrides]
    else:
        recorded = run.exports_by_game
        if not recorded:
            raise runs.RunError(_NO_EXPORT_MESSAGE)
        paths = list(recorded.values())
    # One reading per distinct file: two games may share one file, and the same path
    # passed twice is one file, not two claimants.
    distinct: List[Path] = []
    for path in paths:
        if path not in distinct:
            distinct.append(path)

    # THE RUN IS JUDGED BEFORE ITS FILES. `_games_needed` opens the store and refuses a run
    # over a box whose number was deleted and reused (D36 amended), and it does so here,
    # ahead of the file loop, on purpose: measured on `2026-08-22-box1-03`, whose recorded
    # export is gone from `~/Downloads`, `export not found` fired first and sent the
    # operator to fetch a fresh export for a drawer that no longer exists. A refusal about
    # the run itself is terminal; a refusal about its inputs asks for work, and that work is
    # wasted on a dead run. `read_identifications` refuses a run never identified the same
    # way, and that too is the run's own fault before any file's.
    needed = _games_needed(run)
    # RECOVERY IS THE RUN PATH'S OWN (D166): only a manifest-recorded path — never an explicit
    # `--export` — has a digest on file to recover a moved file by. `exports_for_store` has no
    # manifest at all, so it calls `_claim_files` with no recovery and a missing file there is
    # refused outright.
    recover = None if overrides else (lambda missing: runs.recorded_digest_file(run, missing))
    for index, path in enumerate(distinct):
        if not path.is_file():
            found = recover(path) if recover is not None else None
            if found is not None:
                distinct[index] = found
            else:
                recorded = (
                    ""
                    if overrides
                    else " — this run's manifest recorded it there and it has since moved or "
                    "been deleted, and no file carrying its recorded digest is under "
                    "inventory/.exports/"
                )
                raise runs.RunError(
                    f"export not found: {path}{recorded}. Pass --export "
                    f"<filtered-export.csv> to name another file, or fetch a fresh one on "
                    f"#/runs (Fetch from TCGplayer), which writes it into "
                    f"inventory/.exports/<game>/ — kept, never swept, and shared by every "
                    f"run that joins against it.\n"
                    f"Nothing was joined, nothing was written, and no queue was touched."
                )

    by_game, notes = _claim_files(distinct, needed)
    return ExportPlan(by_game=by_game, notes=notes)


def _claim_files(
    distinct: Sequence[Path], needed: "OrderedDict[str, List[str]]"
) -> Tuple["OrderedDict[str, Path]", Tuple[str, ...]]:
    """Match export files to games by their own `Product Line` cells, and check coverage.

    THE HALF OF `exports_for` THAT NEVER READ A RUN, split out so `exports_for_store` (a
    store-backed join, which has no manifest and therefore no recorded-digest recovery for a
    missing file — see `exports_for`'s own recovery step, run BEFORE this) can share it rather
    than carry a second copy of three refusals to keep in step: a file whose `Product Line`
    cells match no registered game, two files claiming one game, and a game the selection needs
    with no file to cover it (`_refuse_uncovered`). Every path here is assumed to already exist —
    the caller resolves (or refuses on) a missing file before calling this.
    """
    claimed_by: Dict[str, List[Path]] = {}
    lines_of: Dict[Path, Tuple[str, ...]] = {}
    for path in distinct:
        export = tcgcsv.read_export(path)
        lines = tcgcsv.product_lines(export)
        lines_of[path] = lines
        matched = list(games_claimed(export))
        if not matched:
            known = sorted(
                {
                    str(games.get(game)["product_line"])
                    for game in games.keys()  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
                    if isinstance(games.get(game)["product_line"], str)
                }
            )
            raise runs.RunError(
                f"REFUSING: {path} matches no registered game. Its Product Line "
                f"cells are: {', '.join(repr(v) for v in lines) or 'none'}; the "
                f"registered product lines are: {', '.join(repr(v) for v in known)}. "
                "This is the wrong file — nothing was joined, nothing was written, and "
                "no queue was touched."
            )
        for game in matched:
            claimed_by.setdefault(game, []).append(path)

    doubled = {
        game: paths for game, paths in claimed_by.items() if len(paths) > 1
    }
    if doubled:
        lines = ["REFUSING: more than one export claims the same game."]
        for game in (g for g in games.keys() if g in doubled):  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
            line = games.get(game)["product_line"]
            lines.append(f"  {game} (Product Line {line!r}):")
            lines += [f"    {path}" for path in doubled[game]]
        lines.append(
            "One file per game: there is no rule that could choose between two "
            "catalogs for one card that is not a guess. Drop one file, or export a "
            "single file that covers the game."
        )
        lines.append("Nothing was joined, nothing was written, and no queue was touched.")
        raise runs.RunError("\n".join(lines))

    _refuse_uncovered(needed, list(claimed_by))

    by_game: "OrderedDict[str, Path]" = OrderedDict(
        (game, claimed_by[game][0]) for game in games.keys() if game in needed  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
    )
    notes = tuple(
        f"note: {path} carries only {', '.join(repr(v) for v in lines_of[path])} and "
        f"this run holds no card of a game that claims it — the file is unused"
        for path in distinct
        if path not in set(by_game.values())
    )
    return by_game, notes


def exports_for_store(
    keys: Sequence[str], overrides: Optional[Sequence[str]]
) -> ExportPlan:
    """`exports_for`'s run-less twin: which files answer which game, for a selection of keys
    rather than a run directory.

    ALWAYS EXPLICIT, NEVER RECALLED. A run's manifest remembers its export so a later `join`
    need not repeat `--export` (`exports_for`'s whole "with no `--export` at all" paragraph);
    a store-backed join has no manifest to have recorded one in, because there was no earlier
    join over exactly this selection to have recorded it. So this refuses outright with no
    `--export` at all, rather than silently reading nothing.

    NO DIGEST RECOVERY, for the same reason: recovery (D166) resolves a manifest-recorded path
    that has since moved, and there is no recorded path here to have moved.

    READS ITS OWN SNAPSHOT, LIKE `_games_needed` DOES FOR THE RUN PATH. `load_from_store`
    takes its own snapshot again a moment later to build the actual join — the same two-read
    shape `exports_for`/`load` already have for a run directory, not a new one this
    introduces. Between the two, the answer can only ever have moved forward.
    """
    if not overrides:
        raise runs.RunError(
            "pass --export <filtered-export.csv> — a store-backed join has no run manifest "
            "to recall an export from. Repeat --export per game if this selection holds more "
            "than one."
        )
    distinct: List[Path] = []
    for path in (Path(p) for p in overrides):
        if path not in distinct:
            distinct.append(path)
    for path in distinct:
        if not path.is_file():
            raise runs.RunError(
                f"export not found: {path}. Pass --export <filtered-export.csv> to name "
                f"another file, or fetch a fresh one on #/runs (Fetch from TCGplayer).\n"
                f"Nothing was joined, nothing was written, and no queue was touched."
            )
    snapshot = Store().read()
    payload = store_payload(keys, snapshot.inventory)
    needed = _needed_games(payload.get("cards") or {}, snapshot)
    by_game, notes = _claim_files(distinct, needed)
    return ExportPlan(by_game=by_game, notes=notes)


# --------------------------------------------------------------- D36: the slot may have moved
#
# A RUN DIRECTORY IS IMMUTABLE AND THE STORE IS NOT, AND THAT IS THE WHOLE DEFECT.
# `cli/runs.py` makes a run an immutable input on purpose — it is what lets a batch outlive
# the server that started it (D33) and what makes a run an auditable record of what was
# submitted and billed. Nothing about that is wrong. What was wrong is that the run's POSITIONS
# were then trusted as truth.
#
# D10's ruling 1 lets a junk capture be deleted from the middle of a box, sliding every higher
# card down one slot. The store does that correctly and completely: records, photographs,
# sidecars and both queue files are all remapped, and a `renumbered` history event maps every
# old index to its new one. The run directory is not remapped, because it cannot be — it is a
# record of a past event.
#
# So re-joining a box that has been edited since it was identified paired every card with its
# NEIGHBOUR's slot, photograph and label. Found 2026-08-24 on box 2: card `2/7` had been
# deleted, 537 cards shifted, and a re-join wrote all 47 queue entries one position off — a
# review screen showing one card's name over another card's photograph. The owner's reading is
# the one this fix is built to:
#
#     "It should've gone away and autocorrected all the others too... I don't see how these
#      could've been disconnected."
#
# THE FIX IS THAT THE RUN NO LONGER OWNS THE SLOT NUMBER. It owns what the model said about a
# PHOTOGRAPH; the store owns which slot that photograph is in. `photo_sha256` is the join
# between them, it is on every run record whose photograph could be read — `cmd_identify` writes
# `None` where the image raised, which is the `blind` branch below — and it is the only binding
# that survives a
# renumber — a slot number is exactly what moved.
#
# MEASURED BEFORE IT WAS CHOSEN: box 2's 543 photographs are 997 MB and hash in 0.56s, to 543
# distinct digests with no collisions. Reading the photographs is affordable per join, and it
# is strictly better than trusting the store's identification cache, which is another derived
# copy that a future defect could leave stale in the same way.
#
# AND THE READ IS GONE, BECAUSE THE STORE STOPPED HOLDING A DERIVED COPY AND STARTED HOLDING
# THE NAME ITSELF (`D183`). `cards.cid` is the sha256 of
# the photograph, indexed and UNIQUE, and `store/photos.py` makes the path a pure function of
# it — so the map this section is built on is one indexed query per box instead of 997 MB of
# reads. The paragraph above is still the argument for reading the PHOTOGRAPHS rather than the
# identification cache, and it is not retired by this: what replaced the hashing is not
# another derived copy of a position, it is the card's own name, and the photograph is still
# what decides — every row is put to `photos.find`, so a card whose photograph is not on disk
# is absent from the map exactly as it was when the map was a directory listing. That is what
# keeps a D89 reclaim reading as `departed` and a box whose files have been deleted reading as
# `unverified`.
#
# IT CORRECTS SILENTLY ONLY WHEN IT IS CERTAIN, AND REFUSES OTHERWISE. A digest that matches no
# photograph on disk, or more than one, is not a slot that moved — it is a question, and
# `CLAUDE.md` forbids guessing an identity. A run whose every record already sits at its own
# photograph returns untouched, so a healthy run joins byte-for-byte as it always did.


# Which mechanism answered for a box, reported rather than picked silently — see
# `PhotoIndex.source`. Two sources for one question is the shape that goes wrong quietly, so
# the answer says which one it came from and a caller with a `say` prints it.
DIGESTS_FROM_STORE = "store"
DIGESTS_FROM_PHOTOGRAPHS = "photographs"
DIGESTS_FROM_NOTHING = "nothing"


class PhotoIndex(NamedTuple):
    """Where each of this run's photographs is, and which mechanism said so.

    `source` is `store`, `photographs`, `nothing`, or several of those joined with `+` when
    the boxes disagreed. IT IS A FIELD RATHER THAN A LOG LINE because nothing in `realign`'s
    call path has a `say` — the join's reporter is `cli/cmd_join.py`, three returns up — and a
    function that silently chooses between two sources of truth is exactly the thing this
    repo keeps paying for. A caller that CAN speak prints it (`cli/cmd_rescue.py`), and
    `realign` puts it in every refusal it raises, which is the only sentence it gets to write.
    """

    at: Dict[str, str]
    twice: set
    source: str


def _photo_digests(
    boxes, inventory: Optional[master.Inventory] = None
) -> PhotoIndex:
    """(sha256 -> position key, digests seen more than once, which source answered).

    THE MAP IS A COLUMN NOW, NOT 997 MB OF READS. `cards.cid` IS the photograph's digest —
    frozen at the birth of the record, indexed and UNIQUE
    (`D183`) — so the question this function asks is one
    indexed query per box. It used to glob `captures/cards/box<N>/*.jpg`, `int()` each stem
    and hash every file: box 2's 543 photographs at 997 MB and 0.56 s, per box, per join. Two
    separate things retire that: after the relocation the legacy directory is EMPTY, and
    `int(photo.stem)` raises on every name in the store that replaced it.

    IT IS KEYED ON `digest_of(cid)` AND NOT ON THE CID, AND THE DIFFERENCE IS A REFUSAL. A run
    record's `photo_sha256` is the sha256 of the bytes; a card whose photograph is
    byte-identical to an earlier card's is named `<digest>-2`, so both project to one digest
    and BOTH have to be reported — which is the same `twice` refusal two photographs carrying
    one digest always produced, arriving through the name instead of through the disk. That
    population is 0 today (2,535 distinct digests, 0 duplicate groups), which is exactly why
    it has to be written down rather than discovered. A `moved:` tombstone and a `nophoto:`
    name project to None and are skipped: neither names a photograph, and a tombstone's digest
    is already on the live row the card moved to.

    EVERY ROW IS STILL PUT TO THE PHOTOGRAPH, WHICH IS WHAT KEEPS D36's VERDICTS THE ONES IT
    MEASURED. `photos.find` is one or two `stat`s — the card's name, then the legacy address
    while `photos_relocated` is unset — and a row whose file is at neither is left OUT of the
    map, exactly as a directory listing left it out. That is not tidiness: it is what makes a
    D89 reclaim read as `departed` (sold, photograph deliberately deleted, record and digest
    kept) and a box whose files have gone read as `unverified` rather than as 53 departed
    cards. Answering from the rows alone would invert both.

    THE PHOTOGRAPHS ARE THE FALLBACK, PER BOX, AND ONLY WHILE THEY CAN BE. A box the store
    names nothing for is read the old way — that is a memory-backed inventory, a home holding
    photographs and no store, and T7's own fixtures, all of which are real callers — unless
    `photos_relocated` says the legacy address is retired, in which case there is nothing
    there to read and the answer is `nothing` rather than a silent empty.

    WHAT THE STORE CANNOT SEE IS AN ORPHAN PHOTOGRAPH: a file at a slot no record claims. The
    listing found it and a column cannot. It is a defect state rather than a normal one, and
    the honest outcome changes from `moved` onto a slot holding no card to `departed`, which
    is the better of the two answers — but it is a change, and it is written here rather than
    discovered.
    """
    inventory = _digest_inventory() if inventory is None else inventory
    relocated = bool(inventory is not None and inventory.photos_relocated)
    home = files.home()

    found: Dict[str, str] = {}
    twice: set = set()

    def remember(digest: str, key: str) -> None:
        # THE FIRST SIGHTING STAYS IN `found` AND THE DIGEST GOES IN `twice`, which is the
        # glob's own behaviour kept verbatim: `realign` checks `twice` before it checks
        # `at`, so a contested digest refuses the run rather than resolving to whichever
        # row was walked first.
        if digest in found:
            twice.add(digest)
            return
        found[digest] = key

    sources: List[str] = []
    for box in sorted(boxes):
        named = _named_cards_in(inventory, box)
        if named:
            sources.append(DIGESTS_FROM_STORE)
            for key, cid, index in named:
                if photos.find(cid, box, index, relocated=relocated, home=home) is None:
                    continue
                remember(photos.digest_of(cid), key)
            continue
        if relocated:
            sources.append(DIGESTS_FROM_NOTHING)
            continue
        sources.append(DIGESTS_FROM_PHOTOGRAPHS)
        directory = photos.legacy_box_dir(box, home)
        if not directory.is_dir():
            continue
        for photo in sorted(directory.glob("*.jpg")):
            try:
                index = int(photo.stem)
            except ValueError:
                # Not a slot filename. A cid-named file is the reason this branch is now
                # load-bearing rather than defensive, and `identify/sidecar.py`'s guard is
                # the same refusal one layer out: a digest is full of digits, so anything
                # that recovers a position from one of these names invents a plausible
                # wrong answer.
                continue
            digest = hashlib.sha256(photo.read_bytes()).hexdigest()
            remember(digest, master.position_key(int(box), index))

    return PhotoIndex(found, twice, "+".join(sorted(set(sources))) or DIGESTS_FROM_NOTHING)


def _digest_inventory() -> Optional[master.Inventory]:
    """The store's own records, or None where there is no store to read.

    NONE IS A REAL ANSWER AND NOT AN ERROR TO SWALLOW: `realign` runs against a home that is
    a directory of photographs in T7's fixtures and in a hand-built payload, and it ran
    against one long before the store had a `cid` column at all. So a store that will not
    open leaves this function's caller on the photographs, which is the behaviour it had
    before the column existed — the safe direction, because the alternative is a join that
    refuses over a store the join itself never needed.
    """
    try:
        return Store().read().inventory
    except Exception:  # noqa: BLE001 — any unreadable store means "read the photographs"
        return None


def _named_cards_in(
    inventory: Optional[master.Inventory], box
) -> List[Tuple[str, str, Optional[int]]]:
    """`(position key, cid, index)` for every card in one box whose cid names a photograph.

    `select` rather than `where`: this wants two columns off each row in one box and builds no
    `Card` for any of them, which is the cost `store/rows.py` says an indexed query should be.
    The KEY is the store's own row key, so it is already the `box/index` string this map's
    consumers compare against `held_cards`.
    """
    if inventory is None:
        return []
    out: List[Tuple[str, str, Optional[int]]] = []
    for key, (cid, index) in inventory.cards.select(("cid", "idx"), box=int(box)):
        if photos.digest_of(cid) is None:
            continue
        out.append((str(key), str(cid), index))
    return out


def realign(
    payload: dict,
    inventory: Optional[master.Inventory] = None,
    run: Optional[runs.Run] = None,
) -> Tuple[dict, Dict[str, str], List[str], List[int]]:
    """Re-bind a run's records to the slots their photographs occupy now (D36).

    Returns `(payload, moved, departed, unverified_boxes)`. The first three are empty and the
    payload is the identical object when nothing has shifted, which is what keeps a healthy
    run's join byte-for-byte unchanged.

    IT IS LOAD-BEARING FOR EVERY RUN WRITTEN BEFORE THE PHOTOGRAPH MOVED OUT OF THE ADDRESS,
    AND DEAD FOR EVERY RUN WRITTEN AFTER (`D183` §0.7).
    Its whole job is re-binding a remembered `(box, index)` to the slot that record's
    `photo_sha256` sits at now; under the layout that names a photograph by the card, a run
    record's digest IS the photograph's filename and there is no binding to repair, because
    nothing bound the bytes to a position in the first place. What keeps it here is measured
    rather than assumed: **13 run directories, 3,728 records, 701 of them binding by digest to
    a different position key than the one they name**, plus 88 whose photograph is gone.
    `#/pricing?run=<n>` and "Join again" both re-read one of those old receipts against
    today's store, and a cid cannot reach backwards into an immutable file written before it
    existed — so for those 3,728 records this repair layer is the only thing that makes the
    answer right. THE CONDITION UNDER WHICH IT CAN GO is that no run directory predating the
    change is still readable. **That is not a date anybody can name, so it is not scheduled**,
    and nothing here is deprecated on a guess.

    REASONED PER BOX, BECAUSE ABSENCE OF PHOTOGRAPHS IS NOT EVIDENCE OF ABSENT CARDS. The
    first draft of this reasoned over the whole run and declared all 53 of box 1's cards
    departed — because box 1's photographs have been deleted from disk while its records live
    on. That inverts the meaning of the check: a missing photograph tells you the PHOTOGRAPH
    is missing, and only a box whose other photographs are present can tell you that one
    particular card has left it.

    So a box whose photographs are entirely absent is `unverified`: its records pass through
    untouched, exactly as before this function existed, and the report says the slots were not
    checked. A box whose photographs ARE present is checked, and there the three outcomes are
    real and distinct:

      moved      the digest is on disk at a different slot. Re-bound, and reported.
      departed   the digest is on no photograph in a box whose other photographs are there.
                 The card has left — deleted mid-box (D10 ruling 1) or retired. Skipped
                 rather than joined, because there is nothing to join it to, and NAMED in the
                 report: `CLAUDE.md` forbids dropping a card silently, not dropping one.
      ambiguous  the digest is on two photographs. That is a question, not a slot, and
                 `CLAUDE.md` forbids guessing an identity. Refuses the whole run.

    A record with no digest cannot be checked. Harmless while nothing in its box has moved,
    unresolvable once something has, so it refuses only in the second case.

    `inventory` IS AN OPTIONAL SNAPSHOT AND NOT A NEW DEPENDENCY. Since the photographs are
    named by their cards this function's map comes off `cards.cid`, which means one store READ
    where there used to be none — so a caller already holding a snapshot hands it in and pays
    for one. `load` deliberately does not: it takes its snapshot AFTER the exports are read,
    and moving that read earlier to save a connection would change the moment every figure in
    the join is measured at. A snapshot read takes no lock (WAL), so the second one is a
    connection rather than a wait.
    """
    cards = payload.get("cards") or {}
    by_box: Dict[int, Dict[str, dict]] = {}
    for key, record in cards.items():
        if isinstance(record, dict) and record.get("box") is not None:
            by_box.setdefault(int(record["box"]), {})[key] = record

    moved: Dict[str, str] = {}
    departed: List[str] = []
    ambiguous: List[str] = []
    blind: List[str] = []
    unverified: List[int] = []
    # ONE STORE READ FOR THE WHOLE RUN, not one per box. `_photo_digests` opens its own when
    # it is handed nothing, and this loop calls it once per box — which is how a 13-box run
    # would have opened thirteen connections to answer one question.
    if inventory is None and by_box:
        inventory = _digest_inventory()
    sources: List[str] = []

    # A MOVED CARD IS FOLLOWED BY ITS OWN LINK, CHECKED BY ITS NAME (D262). A record whose key
    # is now a `moved` tombstone is not searched for: the tombstone says where the card went.
    # Followed first, and taken out of the per-box check below, because a whole box merged
    # away would otherwise read as `unverified` and pass its tombstone keys through.
    followed: Dict[str, str] = {}
    for records in by_box.values():
        for key in sorted(records):
            dest, gone_reason = follow_moved(inventory, key, records[key].get("photo_sha256"))
            if dest is not None:
                followed[key] = dest
            elif gone_reason:
                departed.append(key)
            else:
                continue
            del records[key]

    # A DRAWER THE STORE DISOWNS FOR THIS RUN IS NEVER READ BY SLOT (D262, amended). Its
    # number belongs to another drawer now, so a slot there is a foreign card. The run's
    # records are looked up by photograph in every live drawer instead, which is where a
    # merge sent them: found once is a certain link, found twice is a question, found nowhere
    # is a departure. If none can be found, the records are left for `refuse_reallocated`.
    disowned = (
        [] if run is None or inventory is None
        else [box for box, _ in disowned_boxes(payload, inventory, run)]
    )
    if disowned:
        everywhere, everywhere_twice = _id_digests(
            inventory,
            (rec.get("photo_sha256") for box in disowned for rec in (by_box.get(box) or {}).values()
             if rec.get("photo_sha256")),
        )
        source = "card ids"
        for box in disowned:
            records = by_box.get(box) or {}
            found = {
                key: everywhere[rec["photo_sha256"]]
                for key, rec in records.items()
                if rec.get("photo_sha256") in everywhere
                and rec["photo_sha256"] not in everywhere_twice
            }
            if not found:
                by_box.pop(box, None)
                continue
            sources.append(source)
            for key, rec in sorted(records.items()):
                if key in found:
                    moved[key] = found[key]
                elif rec.get("photo_sha256") in everywhere_twice:
                    ambiguous.append(key)
                else:
                    departed.append(key)
            by_box.pop(box)

    for box, records in sorted(by_box.items()):
        if not records:
            continue
        at, twice, source = _photo_digests([box], inventory)
        sources.append(source)
        verifiable = {
            key: rec["photo_sha256"] for key, rec in records.items() if rec.get("photo_sha256")
        }
        # Nothing to compare against, or nothing that matches: the photographs are gone, not
        # the cards. Leave this box exactly as the run recorded it.
        if not at or not verifiable or not any(d in at for d in verifiable.values()):
            unverified.append(box)
            continue
        blind += sorted(set(records) - set(verifiable))
        for key, digest in sorted(verifiable.items()):
            if digest in twice:
                ambiguous.append(key)
            elif digest not in at:
                departed.append(key)
            elif at[digest] != key:
                moved[key] = at[digest]

    # A followed card is a certain link, never a slot that slid, so it does not trip the
    # `blind and moved` refusal below: that refusal is about D10's mid-box slide.
    slid = dict(moved)
    moved.update(followed)
    if not moved and not departed and not ambiguous:
        return payload, {}, [], unverified

    # TWO RECORDS THAT LAND ON ONE SLOT ARE A QUESTION, NOT A SLOT — the same rule the
    # `twice` check above applies to the DISK, applied to the PAYLOAD, and it was missing.
    # `twice` catches two photographs carrying one digest; nothing caught two RECORDS
    # carrying one digest, which resolve to the same position through `at` and then collide
    # in `rebuilt` — where the second write wins and the first card leaves the run with no
    # entry anywhere and nothing printed. Measured on a two-card payload: two cards in, one
    # card out, `departed` empty. That is a silent drop inside the function written to stop
    # one, and `CLAUDE.md` forbids it in as many words.
    gone = set(departed)
    landing: Dict[str, List[str]] = {}
    for key in cards:
        if key in gone:
            continue
        landing.setdefault(moved.get(key, key), []).append(key)
    collided = sorted(slot for slot, keys in landing.items() if len(keys) > 1)

    if ambiguous or collided or (blind and slid):
        lines = ["this run cannot be placed against the box as it stands now. Nothing was joined.", ""]
        if collided:
            lines += [
                "These slots are claimed by more than one record, so which card is at each "
                "is a question rather than a fact: " + ", ".join(collided[:8])
                + (" ..." if len(collided) > 8 else ""),
                "",
            ]
        if ambiguous:
            lines += [
                "These records' photographs appear at more than one slot, so which card they "
                "are is a question rather than a fact: " + ", ".join(ambiguous[:8])
                + (" ..." if len(ambiguous) > 8 else ""),
                "",
            ]
        if blind and slid:
            lines += [
                f"{len(slid)} card(s) have moved slot since they were identified, and these "
                "records predate the photo digest, so they cannot be checked at all: "
                + ", ".join(blind[:8]) + (" ..." if len(blind) > 8 else ""),
                "",
            ]
        lines.append("Re-identify this box and join again.")
        # WHICH SOURCE ANSWERED, ON THE ONE SENTENCE THIS FUNCTION GETS TO WRITE. A refusal
        # that does not say where its evidence came from sends the operator to re-identify a
        # box when the real answer might be that the store named nothing and the photographs
        # were read instead — two different problems with one message.
        lines.append(
            f"(slots read from: {'+'.join(sorted(set(sources))) or DIGESTS_FROM_NOTHING})"
        )
        raise runs.RunError("\n".join(lines))

    # Rebuilt rather than mutated: `read_identifications` hands back the run's own parsed
    # payload, and a caller that reads it again must not find it silently rewritten. The run
    # directory on disk is never touched — its record of what was submitted stays true.
    rebound = dict(payload)
    rebuilt = {}
    for key, record in cards.items():
        if key in gone:
            continue
        now = moved.get(key, key)
        slot = now.split("/")
        # A KEY THAT IS NOT A POSITION PASSES THROUGH UNTOUCHED, and it is not hypothetical:
        # `identify/sidecar.py` keys a capture with no position as `file:<name>`, which is
        # the documented shape for a directory of photographs with no sidecars. Such a record
        # is never in `by_box`, so it can never be in `moved` — but this loop walks EVERY
        # card, so one stray positionless key used to take the whole run down with an
        # unhandled `ValueError` the moment anything else in its box had shifted, and take
        # `join` and `emit` down with it permanently. There is nothing to re-bind here (no
        # slot moved, because it never had one), so the honest action is to leave it exactly
        # as the run recorded it.
        if len(slot) != 2 or not (slot[0].isdigit() and slot[1].isdigit()):
            rebuilt[now] = record
            continue
        box, index = slot
        moved_record = {**record, "box": int(box), "index": int(index)}
        # AND THE PHOTO PATH, WHICH IS THE FIELD THIS FIX FIRST FORGOT. `box` and `index`
        # decide the position LABEL, but `cli/resolve.py:queue_entry` carries `record["photo"]`
        # onto the queue entry verbatim and the review screen renders exactly that file. A
        # rebound record keeping its old path points at the slot's PREVIOUS occupant — so the
        # screen drew one card's name over another card's photograph, which is the identical
        # defect this whole function exists to prevent, surviving one field deeper.
        #
        # Found by looking at the screen: the entry read `Mewtwo ex` and rendered `0096.jpg`,
        # a photograph of something else. Renaming only the FILENAME, so a mirror or an
        # overridden captures root moves with it and nothing here has to know where photos live.
        #
        # AND IT RENAMES A SLOT FILENAME ONLY, WHICH IS THE OTHER HALF OF THE SAME RULE.
        # A photograph stored under the CARD's name has nothing to do with the slot: the path
        # is a pure function of `cid` (`store/photos.py`), so rewriting `6b1cf2fd….jpg` to
        # `0002.jpg` would replace a path that is correct with one that names no file at all —
        # the same defect as the one above, arriving from the other direction. The guard is
        # inert for every run this function is load-bearing for: all 3,728 records written
        # before the layout moved carry a `NNNN.jpg` name, and `identify/sidecar.py`'s
        # `_CID_STEM_RE` is the same shape refusing the same thing one layer out.
        photo = record.get("photo")
        if isinstance(photo, str) and photo:
            source = PurePosixPath(photo)
            if not photos.is_photo_cid(source.stem):
                moved_record["photo"] = str(
                    source.with_name(f"{int(index):04d}{source.suffix}")
                )
        rebuilt[now] = moved_record
    rebound["cards"] = rebuilt
    return rebound, moved, departed, unverified


def _id_digests(
    inventory: master.Inventory, digests: Iterable[str]
) -> Tuple[Dict[str, str], set]:
    """(digest -> position key, digests carried by more than one card), for these digests.

    KEYED ON THE CARD'S FROZEN ID ALONE (D183). `cards.cid` is the sha256 of the card's first
    photograph, issued once, indexed and unique, so each digest is one indexed lookup of the
    name (and of its `<digest>-2` twin) and never a file read. A card whose photograph was
    deleted or replaced by a stock image is still found, and a sold or retired card is a
    record that stays where it is. A `moved:` tombstone has another name and is never hit.
    Two cards that project to one digest are a question, reported as `twice`.
    """
    found: Dict[str, str] = {}
    twice: set = set()
    for digest in sorted(set(digests)):
        hits = [
            card for name in (digest, f"{digest}-2")
            for card in inventory.cards.where(cid=name)
        ]
        if len(hits) > 1:
            twice.add(digest)
        if hits:
            found[digest] = master.position_key(hits[0].box, hits[0].index)
    return found, twice


def follow_moved(
    inventory: Optional[master.Inventory], key: str, digest: Optional[str] = None
) -> Tuple[Optional[str], Optional[str]]:
    """Where a moved card stands now: `(key, None)`, or `(None, why)` when the link does not
    hold, or `(None, None)` when `key` is not a moved tombstone at all. D262.

    ONE HOP AT A TIME, along each tombstone's own `moved_to`. NO OTHER SEARCH RUNS: the join
    never looks in a box for any other reason (D145's protected outcome). At the end, the
    card's name must be the name the first tombstone carries under its `moved:` prefix, and
    where the run recorded the photograph's digest, the digest must agree too. Either
    mismatch is a card the join refuses and names (`departed`), never a guess.
    """
    if inventory is None:
        return None, None
    card = inventory.cards.get(key)
    if card is None or card.state != master.MOVED or not card.moved_to:
        return None, None
    tomb = card.cid or ""
    name = tomb[len(master.MOVED_CID_PREFIX):] if tomb.startswith(master.MOVED_CID_PREFIX) else ""
    name = name.split("@", 1)[0]
    at = key
    seen = {at}
    while card is not None and card.state == master.MOVED and card.moved_to:
        at = card.moved_to
        if at in seen:
            return None, "its move links form a loop"
        seen.add(at)
        card = inventory.cards.get(at)
    if card is None:
        return None, "its move link points at no card"
    try:
        inventory.aimed_card(card.box, card.index, name)
    except master.AimRefused:
        return None, "the card at the end of its move link has another name"
    if digest and photos.digest_of(card.cid) not in (None, digest):
        return None, "the card at the end of its move link has another photograph"
    return at, None


_DELETED_ONCE: Optional[dict] = None


def deleted_events():
    """The store's `box_deleted` events. Inside `deleted_read_once` the scan happens once."""
    if _DELETED_ONCE is None:
        return Store().named_events(master.BOX_DELETED)
    if "events" not in _DELETED_ONCE:
        _DELETED_ONCE["events"] = Store().named_events(master.BOX_DELETED)
    return _DELETED_ONCE["events"]


@contextlib.contextmanager
def deleted_read_once():
    """One emit reads the events table at most once, however many runs it handles."""
    global _DELETED_ONCE
    _DELETED_ONCE = {}
    try:
        yield
    finally:
        _DELETED_ONCE = None


class DisownedRun(runs.RunError):
    """A run over a box that was deleted or replaced. `sentence` is the owner's one line
    (plain words, no mechanism), which `cli/cmd_emit.py` hands the Send screen."""

    def __init__(self, message: str, sentence: str) -> None:
        super().__init__(message)
        self.sentence = sentence


def disowned_boxes(
    payload: dict, inventory: master.Inventory, run: runs.Run
) -> List[Tuple[int, str]]:
    """`(box, sentence)` for every drawer this run names that the store disowns for it.

    The one place the rule is read for a payload: `refuse_reallocated` and `realign` both ask
    here, so they cannot decide one run two ways.
    """
    boxes = sorted(
        {
            int(record["box"])
            for record in (payload.get("cards") or {}).values()
            if isinstance(record, dict) and record.get("box") is not None
        }
    )
    # THE RUN'S OWN RECORD OF WHICH DRAWER IT WAS OVER, WHERE IT HAS ONE (D145).
    # A run started after that landed carries its box's true index in its scope block, which
    # settles this case rather than inferring it. Every run on the owner's machine predates
    # the field and takes the rule below unchanged — so this narrows nothing and can only
    # turn an abstention into a refusal.
    scope = run.manifest.get("scope")
    scope_bid = scope.get("bid") if isinstance(scope, dict) else None
    if not isinstance(scope_bid, int) or isinstance(scope_bid, bool):
        scope_bid = None
    # THE DELETION RECORD IS READ ONLY WHEN A BOX HAS NO REGISTRY ROW, and once X.
    # THE RUN'S `bid` NAMES THE DRAWER IT WAS OVER (`scope.box`) AND NO OTHER. A record that
    # was followed into another drawer is not that drawer's to disown by the old bid.
    scope_box = scope.get("box") if isinstance(scope, dict) else None
    out: List[Tuple[int, str]] = []
    deleted = None
    for box in boxes:
        if deleted is None and inventory.box(box) is None:
            deleted = deleted_events()
        sentence = inventory.box_disowns_run(
            box,
            run.name,
            run.created_at,
            bid=scope_bid if scope_box is None or int(scope_box) == box else None,
            deleted=deleted or (),
        )
        if sentence is not None:
            out.append((box, sentence))
    return out


def refuse_reallocated(payload: dict, inventory: master.Inventory, run: runs.Run) -> None:
    """Refuse a run over a box whose number was deleted and reused since (D36, amended).

    THE CASE `realign` CANNOT SEE, BECAUSE IT ASKS ONLY WHICH SLOT A PHOTOGRAPH IS AT AND
    NEVER WHOSE DRAWER IT IS. Box 1 was deleted on
    2026-08-25 with 53 Pokemon cards and its number was reused on 2026-08-29 for 133
    Riftbound cards — `next_box_number` allocates the lowest free integer (D20 amended) —
    and `2026-08-22-box1-03` still describes the old drawer. `realign` compares the run's
    digests against the photographs the box holds now — read off `cards.cid` and put to
    `photos.find`, since the photograph moved under the card's own name, and by hashing the
    files themselves before that: none of the run's digests are among the new box's
    photographs, so it answers `unverified` and passes the run's keys through, and
    everything after it then reads the CURRENT box's records at those keys — `held.game`
    stands in for a record with no game, `answered` adopts a foreign card's SKU and
    condition, `committed` adopts a foreign card's sold state, and `box_views` draws labels
    from the wrong box. The refusal that fired first said *"this run holds 53 riftbound
    card(s) and no export covers that game"* and sent the operator to change the game on
    live records that were never this run's.

    THE RULE IS THE STORE'S OWN RECORD, `Inventory.box_disowns_run`: the registry entry was
    made AFTER the run started AND the box's cards came from somewhere else. It is the rule
    `server/pipeline_routes.py:_box_name_for` has withheld the box's NAME on since D56,
    shared from `store/master.py:box_disowns_run` rather than copied, so the screen and the
    command decide one case one way.

    `unverified` IS DELIBERATELY NOT AN INPUT. The store's record decides this case whatever
    the photographs say: `do_delete_box` deletes a box's cards with its registry entry, so a
    box `realign` CAN verify — one holding this run's photographs — cannot satisfy the rule,
    and the honest `unverified` case (photographs missing, box unchanged) fails the time
    test or the membership test and passes through exactly as before. Coupling the two would
    make a refusal depend on which photographs happen to be on disk.

    CALLED TWICE ON ONE STORE READ EACH, AND WHICHEVER RUNS FIRST RAISES: `_games_needed`
    on the `exports_for` path, before its own store rung, and `load` right after its
    snapshot, for a caller handing a mapping straight in. One refusal, not three. Raises
    `RunError` before anything is joined, written or queued; returns None otherwise.
    """
    disowned = disowned_boxes(payload, inventory, run)
    if not disowned:
        return
    box, sentence = disowned[0]
    raise DisownedRun(
        f"REFUSING: {sentence}. This run describes a drawer that no longer exists and "
        f"cannot be joined.\n"
        f"Re-identify the box as it is now (`banchi identify`, or Identify on #/runs) "
        f"if that is what you want joined; this run's directory is a record of the old "
        f"drawer and is left as it is.\n"
        f"Nothing was joined, nothing was written, and no queue was touched.",
        f"A batch on this list was over box {box}, which has been deleted or replaced since, "
        f"so nothing was sent. Rebind it on Runs, or send without it.",
    )


def paperwork_for(run: runs.Run) -> List[orders.PaperworkEntry]:
    """A run's `pricing.json`, read back as SKU -> the positions those copies are at NOW.

    THE BACKUP SOURCE FOR `pipeline/orders.py`, and it lives here rather than there because
    it does the one thing a pure resolver may not: it reads a run directory off disk and it
    hashes photographs. The resolver takes the ANSWER and never the lookup.

    WHY IT GOES THROUGH `realign` AND NOT STRAIGHT AT THE FILE. `pricing.json` stores
    position keys — `cli/cmd_join.py:_pricing_table` writes `{"box": .., "index": ..}` per
    matched SKU — and positions MOVE. A mid-box delete (D10 ruling 1) slides every higher
    index in the box down one, and the run directory is immutable by design, so its own
    slot numbers are exactly the thing that goes stale. That is D36 in full, and it is not
    hypothetical: a re-join of box 2 wrote all 47 queue entries one position off, every one
    carrying the right read with its neighbour's photograph, because a run's positions were
    read as truth. Reading this file without realigning it would resurrect that defect on
    the one screen whose whole job is sending a person to a physical slot.

    So the run's own identifications are realigned first — that is what knows each record's
    `photo_sha256` and can therefore say where that photograph is today — and the mapping
    it produces is applied to the pricing table's keys. A position the realignment reports
    DEPARTED is dropped: there is no card there to walk to, and naming it would send
    somebody to the slot its successor now occupies.

    IT RAISES WHAT `realign` RAISES. An ambiguous digest or two records landing on one slot
    refuses the whole run rather than answering for part of it, which is that function's own
    contract and the right one here: paperwork nobody can place is not a weaker answer, it
    is a question.

    A RUN WITH NO PRICING TABLE ANSWERS NOTHING, WITHOUT COMPLAINT. `pricing.json` is
    written by `join` and by nothing else (D86), so a run that was identified and never
    joined legitimately has none — and the resolver's card-first pass does not need it.
    """
    table = files.read_json(run.path(runs.PRICING))
    if not isinstance(table, dict):
        return []

    # Realign the run's OWN records, then reuse the mapping. `moved` is old key -> new key
    # and `departed` names the records whose photograph is on no slot in a box whose other
    # photographs are present. A box realign could not check at all is `unverified`: its
    # records pass through as the run recorded them, which is the same answer this file
    # gave before realignment existed, and the honest one — a missing photograph tells you
    # the photograph is missing.
    try:
        payload = run.read_identifications()
    except runs.RunError:
        # No identifications to check the table against. The positions are then unverified
        # in exactly realign's sense, so they are passed through rather than discarded:
        # every consumer re-checks the card it lands on anyway.
        moved, gone = {}, set()
    else:
        _, moved, departed, _ = realign(payload, run=run) if not run.store_backed else (0, {}, [], 0)
        gone = set(departed)

    found: List[orders.PaperworkEntry] = []
    for row in table.get("skus") or []:
        if not isinstance(row, dict) or not row.get("sku"):
            continue
        places = []
        for position in row.get("positions") or []:
            if not isinstance(position, dict):
                continue
            box, index = position.get("box"), position.get("index")
            if box is None or index is None:
                continue
            key = master.position_key(int(box), int(index))
            if key in gone:
                continue
            places.append(moved.get(key, key))
        if places:
            found.append(
                orders.PaperworkEntry(
                    sku=str(row["sku"]), run=run.name, positions=tuple(places)
                )
            )
    return found


def load(
    run: runs.Run,
    exports: Union[str, Path, Mapping[str, Path]],
    *,
    rule: pricing.Rule = pricing.MATCH,
    basis: str = pricing.BASIS_MARKET,
    review_below: str = routing.CONFIDENCE_LOW,
    live_cap: Optional[int] = None,
    threshold: Decimal = pricing.THRESHOLD,
    quantities: Optional[Mapping[str, int]] = None,
    for_send: bool = False,
) -> Resolved:
    """Read the run, build one catalog per game, walk the ladder, route every card.

    `for_send` is a send's read: a card with no product whose claim was emptied is queued, not matched.

    `exports` is game -> file (an `ExportPlan.by_game`), or a single path — the shape
    every caller passed before D25, resolved through `exports_for` so the file answers for
    the games its own `Product Line` cells claim. Either way the coverage check runs
    BEFORE any catalog is built: a run that will refuse costs nothing and touches nothing.

    THIS IS THE REPLAY PATH — see `load_from_store` for the store-backed twin. A run
    directory is a frozen file, so it is REPLAYED here: `realign` and `refuse_reallocated`
    (D36) reconcile that frozen snapshot's positions against the store as it stands NOW,
    because a card may have moved slot or a box may have been deleted and reused since the
    run was identified. `load_from_store` reads the store directly, at the instant it is
    called — there is no snapshot to reconcile, so neither check runs there. `_resolve` is
    the shared tail both loaders hand off to once they have a `payload` in the one shape
    both understand.
    """
    if isinstance(exports, (str, Path)):
        mapping = exports_for(run, [str(exports)]).by_game
    else:
        mapping = OrderedDict(
            (game, Path(path)) for game, path in exports.items()
        )
    payload = run.read_identifications()
    # D36 — BEFORE anything reads a position out of this payload. A run directory is immutable
    # and the store is not, so the slot a card was identified at may not be the slot it is in
    # now. Matched by photograph, refused when uncertain, untouched when nothing has moved.
    if run.store_backed:  # read from the store just now: nothing frozen to realign or disown
        realigned, departed, unverified = {}, [], []
    else:
        payload, realigned, departed, unverified = realign(payload, run=run)

    snapshot = Store().read()
    # D36 (amended) — the same refusal `_games_needed` raises on the `exports_for` path, as
    # the backstop for a caller handing a mapping straight in. Before `held_cards` is read:
    # every read below at this run's keys assumes the box is this run's drawer.
    if not run.store_backed:
        refuse_reallocated(payload, snapshot.inventory, run)
        payload = current_claims(payload, snapshot.inventory)
    else:
        payload = read_as_now(payload, snapshot)
    return _resolve(
        run,
        payload,
        mapping,
        snapshot,
        rule=rule,
        basis=basis,
        review_below=review_below,
        live_cap=live_cap,
        threshold=threshold,
        quantities=quantities,
        realigned=realigned,
        departed=departed,
        unverified=unverified,
        for_send=for_send,
    )


def store_payload(keys: Sequence[str], inventory: master.Inventory) -> Dict[str, Any]:
    """The store-backed twin of `Run.read_identifications()` — the SAME `{"cards": {...}}`
    shape, built fresh from the store's CURRENT records instead of a run directory's frozen
    file.

    EVERY FIELD `_resolve`'S LOOP READS OFF A RECORD, AND NOTHING ELSE — checked against
    `cli/cmd_identify.py:run`'s own payload write field by field, which is the diff PR G's
    plan named as the place this is most likely wrong. `photo`, `box`, `index`, `set_hint`,
    `metadata_finish`, `rarity_claim`, `game`, `identification` (`name`, `number`,
    `printed_total`, `confidence`, `finish`, `set_code`), `status` and `error` are every key `_resolve`
    ever calls `record.get` for. What the FILE carries and this does not — `strategy`,
    `note`, `variant_from_flag`, `position_source`, `sidecar_problem`, `cached`,
    `stale_prompt`, `detection`, `retries`, `retry_reasons`, `photo_sha256` — is a run's own
    audit trail of ONE submission attempt, which `_resolve` never reads; the store instead
    answers with whichever attempt is CURRENT. `photo_sha256` is the one field this costs on
    purpose: it exists for `realign` to re-bind a FROZEN payload to today's slots, and a
    store-backed payload is already at today's slots by construction (see `load_from_store`).

    A CARD ALREADY IDENTIFIED, EVER, IS NOT RE-DETECTED BY STATE ALONE. `record_identification`
    writes `confidence` UNCONDITIONALLY together with `read_name`/`read_number`/
    `read_printed_total` and never with the Python `None` a field predating identification
    carries — `routing.py`'s `CONFIDENCE_NONE` is the STRING `"none"` the model answers with,
    never a null — so `card.confidence is not None` is the same fact `record_identification`
    last wrote and survives a card that skipped straight from `captured` to `retired` (a card
    can be marked `pulled`/`damaged`/`lost`/`given_away` before it is ever identified), which
    `state != captured` alone would have misread as identified.

    THE `identification` DICT BELOW READS `card_reading(card)`, NEVER `card.read_name`/
    `card.read_number`/`card.read_printed_total` DIRECTLY AND NEVER `card.name`/
    `card.number`/`card.printed_total` DIRECTLY (identity-follows-sku.md §5.1, lane 4 —
    REVIEWED 2026-09-24). Once `Inventory.bind_sku` has run, `name`/`number`/
    `printed_total` equal the bound SKU's own row — the catalog's own answer, not the
    model's reading — but a card the OLD code identified, before `read_name` existed, has
    `read_name is None` forever until a migration backfills it, and reading `read_*`
    unconditionally answered `{"name": None, "number": None}` for a plainly-identified
    card, MEASURED on a copy of the owner's real store: every one of its cards. `_resolve`'s
    loop below compares this dict's `name`/`number` against the catalog to find a dispute
    (`join.name_disputes`, D253); handing it the catalog's own values on a bound card would
    make that comparison agree with itself and never fire again, which is why `card_reading`
    never falls back to the identity fields once a card is bound — see its own docstring.
    The dict's OWN keys stay `name`/`number`/`printed_total` — that is `_resolve`'s
    established wire shape, unchanged since `Run.read_identifications()` — only the VALUES
    that fill them move.

    A BOUND CARD WITH NO RECORDED EVIDENCE (`card_reading` answers `READING_UNAVAILABLE`)
    IS REFUSED THE SAME WAY AN UNIDENTIFIED CARD IS — `identification: None`, a `status`
    naming the refusal rather than pretending success — which `_resolve`'s existing `if not
    identification` branch already routes to a `PreJoinFailure` with an explicit reason,
    never a blank or catalog-echoing identification.

    A KEY WITH NO CARD IS REFUSED, NEVER SILENTLY DROPPED — `CLAUDE.md`'s standing rule. A
    typo'd key names no card, and a card this store has never captured is not this pipeline's
    to guess at. A key whose card exists but has never been identified is NOT refused: it is
    a real, positioned card waiting on this pipeline, so it gets a record with
    `identification: None`, which `_resolve`'s existing `if not identification` branch
    already routes to the main queue exactly as an `identify` failure would.
    """
    cards: Dict[str, Any] = {}
    missing: List[str] = []
    for key in keys:
        card = inventory.cards.get(key)
        if card is None:
            missing.append(key)
            continue
        identified = card.confidence is not None
        reading = card_reading(card) if identified else None
        unavailable = identified and reading.outcome == READING_UNAVAILABLE
        # The store keeps no `second_look`, so an unidentified card's photograph is read for an empty
        # slot here, through the one home, and `_resolve` reads the same `second_look` block it reads
        # off a run record. Lazy import: the matcher stays out of this module's load.
        empty = False
        if not identified and card.photo:
            from identify import match

            empty = match.empty_slot(Path(card.photo))
        cards[key] = {
            "second_look": {"code": UNREAD_EMPTY_SLOT} if empty else None,
            "photo": card.photo,
            "box": card.box,
            "index": card.index,
            "set_hint": card.set_hint,
            "metadata_finish": card.metadata_finish,
            "rarity_claim": card.rarity_claim,
            "game": card.game,
            "status": (
                "not_identified" if not identified
                else "no_reading" if unavailable
                else "succeeded"
            ),
            "error": (
                "this card has not been identified yet — run `banchi identify` first"
                if not identified
                else "this card is bound to a SKU but carries no recorded reading to "
                     "compare it against — re-identify it to refresh the evidence"
                if unavailable
                else None
            ),
            "identification": (
                {
                    "name": reading.name,
                    "number": reading.number,
                    "printed_total": reading.printed_total,
                    "confidence": card.confidence,
                    "finish": card.detected_finish,
                    "set_code": card.read_set_code,
                }
                if identified and not unavailable
                else None
            ),
        }
    if missing:
        raise runs.RunError(
            "no card is recorded at "
            + ", ".join(missing[:8])
            + (f" and {len(missing) - 8} more" if len(missing) > 8 else "")
            + ". A store-backed join reads position keys the store already has a card at; "
            "a typo, or a card this store has never captured, has none."
        )
    return {"cards": cards}


def record_cards(run: runs.Run, keys: Sequence[str], inventory: master.Inventory) -> None:
    """Record in the manifest's `cards`, `{id: {"cid", "name"}}`, the card now at each of `keys`
    whose `cid` no entry holds yet.

    The card's `cid` is its identity wherever it later slides to; `name` is its last-known name,
    which a refusal prints if the card is gone. Asked by `cid` and never by place: Undo and Remove
    free a place, and the next card there is another card. An entry's own dict key is never read
    (some manifests hold the place there). A moved card's tombstone is not a card. Writes into the
    manifest in memory only: the caller's next `run.set` / `save` flushes it.
    """
    cards = dict(run.manifest.get("cards") or {})
    recorded = {entry["cid"] for entry in cards.values()}
    for key in keys:
        card = inventory.cards.get(key)
        if card is None or card.state == master.MOVED or not card.cid or card.cid in recorded:
            continue
        cards[card.cid] = {"cid": card.cid, "name": card_reading(card).name or card.name or key}
    run.manifest["cards"] = cards


def a_few(names: Sequence[str]) -> str:
    """The first three of `names`, then how many more, for a sentence that gives the count. Semicolons set them
    apart, since a card's name may hold a comma."""
    return "; ".join(names[:3]) + (f"; and {len(names) - 3} more" if len(names) > 3 else "")


def card_names_said(names: Sequence[str]) -> str:
    """One name per card in, each name out once, with its number of copies past one. Semicolons set the names apart,
    since a card's name may hold a comma."""
    return "; ".join(name if copies == 1 else f"{name}, {copies} copies" for name, copies in Counter(names).items())


def gone_sentence(names: Sequence[str], apart: bool = False) -> str:
    """The one sentence for cards a store-backed run held that the store no longer has. Past three names it gives
    the count of copies, names three and says how many more. `apart` is for a refusal, where the line follows a
    cause that these cards are no part of."""
    one = len(names) == 1
    who = card_names_said(names)
    distinct = list(dict.fromkeys(names))
    if len(distinct) > 3:
        named = [name for name in names if name in distinct[:3]]
        who = f"{len(names)} copies ({card_names_said(named)}; and {len(names) - len(named)} more)"
    if apart:
        return f"Separately, {who} {'is' if one else 'are'} no longer in the store."
    return f"Not sent: {who}. {'It is' if one else 'They are'} no longer in the store."


def store_backed_payload(run: runs.Run, inventory: master.Inventory) -> Dict[str, Any]:
    """A store-backed run's cards, read FROM THE STORE and FOLLOWING EACH CARD by its `cid`.

    The manifest's `cards` records `{cid, name}` per card (`record_cards`).
    Each cid is followed to where its card is NOW; the `run` stamp is never read once the map
    exists, because a later sweep re-stamps a card. SEND THE REST: a recorded cid that is gone
    is skipped, and its `{cid, name}` (last-known name) rides out in the payload's `gone`. A run whose every
    card is gone refuses. A card not recorded is never sent. A manifest with no `cards` map
    (keys only, no identities) refuses: it cannot tell which cards it held.
    """
    if "cards" not in run.manifest:
        raise runs.RunError(
            f"Run {run.name} records no card identities, so it cannot tell which cards it "
            "held. Nothing was sent."
        )
    held, gone = [], []
    for entry in run.manifest["cards"].values():
        found = inventory.cards.where(cid=entry["cid"])
        if found:
            held.append(found[0])
        else:
            gone.append({"cid": entry["cid"], "name": str(entry.get("name") or entry["cid"])})
    if gone and not held:
        raise runs.RunError(
            f"Run {run.name} held no card that is still in the store: "
            f"{card_names_said([g['name'] for g in gone])}. "
            "Nothing was sent."
        )
    held.sort(key=lambda c: (c.box, c.index))
    payload = store_payload([master.position_key(c.box, c.index) for c in held], inventory)
    payload["gone"] = gone
    return payload


def load_from_store(
    run: runs.Run,
    keys: Sequence[str],
    exports: Mapping[str, Path],
    *,
    rule: pricing.Rule = pricing.MATCH,
    basis: str = pricing.BASIS_MARKET,
    review_below: str = routing.CONFIDENCE_LOW,
    live_cap: Optional[int] = None,
    threshold: Decimal = pricing.THRESHOLD,
    quantities: Optional[Mapping[str, int]] = None,
    snapshot=None,
    export_cache: Optional[Dict[Path, Tuple[tcgcsv.Export, Dict[str, object]]]] = None,
) -> Resolved:
    """`load`'s store-backed twin: no run directory to read, no frozen snapshot to reconcile.

    `run` IS WHERE THIS JOIN'S OWN OUTPUTS LAND, NOT WHERE ITS IDENTIFICATIONS CAME FROM.
    `cli/cmd_join.py` creates it fresh (`runs.create`) exactly as `identify` creates one for a
    selection with no single capture directory (D180) — a place for `report.txt`,
    `pricing.json` and the manifest this join writes — and `Resolved.run` carries it through
    for the same reason `load`'s does. `exports` is always a resolved mapping here, never a
    bare path: there is no manifest to recall one from (see `exports_for_store`), so the
    caller has already turned `--export` into `game -> Path` before this is called.

    NO `realign`, NO `refuse_reallocated`. Both exist to reconcile a FROZEN snapshot against
    the store as it now stands (D36) — `store_payload` reads the store at the instant this is
    called, so there is no snapshot to reconcile and no reallocated box to be fooled by: a
    key's CURRENT occupant is read directly, which is correct by construction rather than by
    a check. That is `load`'s docstring's "replay path" distinction, the other way round.

    `snapshot` IS FOR A CALLER INSIDE ITS OWN `Store.write` (the background reader's adoption):
    it must see the cards it has just identified, which a fresh read cannot. `export_cache`
    keeps each parsed export for the caller's lifetime, so a lock held per chunk does not pay
    a CSV parse per chunk.
    """
    mapping = OrderedDict((game, Path(path)) for game, path in exports.items())
    snapshot = snapshot if snapshot is not None else Store().read()
    payload = store_payload(keys, snapshot.inventory)
    return _resolve(
        run,
        payload,
        mapping,
        snapshot,
        rule=rule,
        basis=basis,
        review_below=review_below,
        live_cap=live_cap,
        threshold=threshold,
        quantities=quantities,
        realigned={},
        departed=[],
        unverified=[],
        export_cache=export_cache,
    )


def _resolve(
    run: runs.Run,
    payload: Dict[str, Any],
    mapping: "OrderedDict[str, Path]",
    snapshot,
    *,
    rule: pricing.Rule,
    basis: str,
    review_below: str,
    live_cap: Optional[int],
    threshold: Decimal,
    quantities: Optional[Mapping[str, int]],
    realigned: Dict[str, str],
    departed: List[str],
    unverified: List[int],
    export_cache: Optional[Dict[Path, Tuple[tcgcsv.Export, Dict[str, object]]]] = None,
    for_send: bool = False,
) -> Resolved:
    """The shared tail of `load` and `load_from_store`: build one catalog per game, walk the
    ladder, route every card.

    Both callers have already produced a `payload` in the one shape this reads — a run
    replayed and reconciled against the store (D36), or a fresh read straight off it — and a
    `snapshot` taken at the moment those identifications were decided. Nothing below this
    line can tell which loader built either one, which is the property that makes the two
    loaders interchangeable rather than two joins that happen to agree.
    """
    # The store's settled identities, read off the live inventory. A record carries
    # `sku` + `condition` from exactly two writers — `do_review_answer` (a human chose the
    # row) and `cmd_emit`'s push (the pipeline chose it and wrote it into a file) — and in
    # both cases the identity is settled: re-walking the ladder against it can only re-raise
    # a question that already has an answer, which is how the first real run's sixteen
    # answered cards re-parked on every join. Both writers leave the card in `identified`;
    # the listing progress lives on the SKU now, which is what `_copies_out` reads.
    # Read here rather than in the loop so the store is opened once.
    # THE EXPORTS, READ ONCE AND UP FRONT (D59). `parsed` used to fill lazily inside the join
    # loop, and `_copies_out` below needs every file's `Total Quantity` before the first card
    # is built. It costs nothing new: `exports_for`/`exports_for_store` have already read each
    # of these files to map its `Product Line` cells, and `_refuse_uncovered` still runs
    # before a single catalog is cut, still touches nothing, and still refuses on the same
    # grounds.
    parsed: Dict[Path, tcgcsv.Export] = {}
    # ONE `describe_source` PER DISTINCT FILE. It hashes the file, and it used to run once
    # per GAME, so two games sharing one export paid for it twice. Its `mtime` is the time
    # each reading of `Total Quantity` below was taken — re-read off the file here, exactly
    # as the seven-day warning reads it, rather than off the manifest's stored copy, which
    # would make a re-fetched file read as older than it is.
    sources: Dict[Path, Dict[str, object]] = {}
    for _path in mapping.values():
        if _path not in parsed:
            if export_cache is not None and _path in export_cache:
                parsed[_path], sources[_path] = export_cache[_path]
                continue
            parsed[_path] = tcgcsv.read_export(_path)
            sources[_path] = runs.describe_source(_path)
            if export_cache is not None:
                export_cache[_path] = (parsed[_path], sources[_path])

    held_cards = snapshot.inventory.cards
    by_sku = _cards_by_sku(snapshot.inventory)
    down = snapshot.stood_down()
    stood_down: List[str] = []
    readings = _live_by_sku(parsed, {p: str(src["mtime"]) for p, src in sources.items()})
    bought = bought_copies(
        snapshot.inventory, snapshot.ledger, read_times(snapshot.inventory, readings), by_sku=by_sku
    )
    copies_out, live_now = _copies_out(snapshot.inventory, readings, by_sku=by_sku, bought=bought)
    # D58's label coordinates, off the same snapshot for the same reason — one read, and
    # every position this run renders counted against the box as it stands right now.
    # Bounded to exactly the boxes THIS RUN'S OWN positions name —
    # a join is always over one run's payload, never the whole store, so walking every box
    # to label a handful of them is the exact defect item 7 exists to remove.
    run_boxes = {
        record.get("box")
        for record in (payload.get("cards") or {}).values()
        if record.get("box") is not None
    }
    views = box_views(snapshot.inventory, boxes=run_boxes)

    refusals = claim_refusals(snapshot, for_send=for_send)
    lines_of = box_lines(snapshot)

    # Grouped by game as they are built: each game's cards walk their own catalog and
    # nobody else's, which is the partition D25 asks for. Within a game the payload's
    # sorted order is preserved, so a one-game run joins the identical card sequence it
    # always did.
    grouped: Dict[str, List[join.IdentifiedCard]] = {}
    failures: List[PreJoinFailure] = []
    not_joined: List[NotJoined] = []
    photos: Dict[str, Optional[str]] = {}
    join_reads: Dict[str, JoinRead] = {}
    claims_read: Dict[str, tuple] = {}

    for key, record in sorted((payload.get("cards") or {}).items()):
        identification = record.get("identification")
        box, index = record.get("box"), record.get("index")
        if box is not None and index is not None:
            photos[f"{int(box)}/{int(index)}"] = record.get("photo")

        held = held_cards.get(key)
        if held is not None and box is not None and index is not None:
            claims_read[f"{int(box)}/{int(index)}"] = claims_of(held)

        # D37: A STOOD-DOWN CARD IS OUT UNTIL THE OWNER BRINGS IT BACK, here in the one home
        # that join, emit, the free reader's adoption and the pricing table all read. A card
        # that has left takes the ordinary path.
        if key in down and not (held is not None and held.state in master.TERMINAL_STATES):
            stood_down.append(key)
            continue

        # D21's READ-SIDE BACKFILL, lifted out of the `IdentifiedCard` call below because
        # something has to branch on it before the card is built. Three sources in order:
        # what the run recorded, then the live record, then Pokemon.
        #
        # THE STORE IS THE SECOND SOURCE HERE because `current_claims` already compared the two: a
        # record that reaches this line with an answer names the game the card was read as and still is.
        # The card covers a payload that predates this field.
        #
        # RESOLVED ABOVE THE FAILURE BRANCHES, not merely above the card build, since the
        # pooled ruling reached the reports: a pre-join failure's line needs the game to
        # know whether a position label may be printed for it, and a pooled card that
        # failed identification is still a pooled card.
        #
        # The store rung is safe against a reused box number only because
        # `refuse_reallocated` fired above (D36 amended); `realign` cannot see that case.
        game = (
            listing_game(held, snapshot)
            or record.get("game")
            or (held.game if held is not None else None)
            or games.DEFAULT_GAME
        )

        if box is None or index is None:
            failures.append(
                PreJoinFailure(
                    key=key,
                    photo=record.get("photo"),
                    reason=routing.NO_POSITION,
                    read=identification or {},
                    game=str(game),
                )
            )
            continue

        if not identification:
            # A CARD THAT WAS READ AS ANOTHER GAME is not a failed read, and says so.
            if record.get("status") == routing.GAME_CHANGED:
                reason = routing.GAME_CHANGED
            # THE FREE READER SAW AN EMPTY SLOT and the paid read was never asked: a named
            # "no card" entry for the owner to look at, never retired and never identified.
            elif (record.get("second_look") or {}).get("code") == UNREAD_EMPTY_SLOT:
                reason = routing.CARD_NOT_DETECTED
            else:
                reason = routing.IDENTIFICATION_FAILED
            failures.append(
                PreJoinFailure(
                    key=key,
                    photo=record.get("photo"),
                    reason=reason,
                    box=box,
                    index=index,
                    read={"status": record.get("status"), "error": record.get("error")},
                    game=str(game),
                    view=views.get(int(box), join.BoxView()),
                )
            )
            continue

        # THE PARTITION D25 ASKS FOR, AND THE ONE `join.lookup_for` REFUSES WITHOUT. A game
        # with `catalogued: False` has no export to match against, so it is held out here —
        # identified, positioned, recorded, and never handed to a catalog. Without this a
        # single misc card raises `NotCatalogued` from inside `join_batch` and takes the whole
        # run's join down after the export has been read. See `NotJoined` for why these are
        # not filed as failures.
        #
        # AN UNREGISTERED GAME STRING IS NOT DIVERTED HERE, and that is not an oversight.
        # `games.is_catalogued` raises `UnknownGame` for it and `join.lookup_for` raises the
        # same thing by name a moment later — a loud stop on a typo'd or future game, which is
        # what `identify/sidecar.py` preserves the raw string FOR. Quietly routing it into
        # this bucket would make an unregistered game look like a settled one, which is the
        # exact collapse `pipeline/games.py` keeps `EmptyVocabulary` and `NotCatalogued` apart
        # to prevent.
        if not games.is_catalogued(game):
            not_joined.append(
                NotJoined(
                    key=key,
                    game=str(game),
                    photo=record.get("photo"),
                    box=int(box),
                    index=int(index),
                    read=dict(identification),
                )
            )
            continue

        number = (identification.get("number") or "").strip() or None
        total = (identification.get("printed_total") or "").strip() or None
        finish = identification.get("finish")
        # D3 RUNG 0 — a human's answer, and it is unchanged by any of the above. `answered`
        # reads the identity off the record and nothing else; it does not consult a state,
        # a count, or a stage, so nothing in the listing model can make an answer fall
        # through. That mattered enough to be worth restating: an answer that does not
        # outlive its question is not an answer, which is what sixteen re-parked cards cost.
        answered = held is not None and bool(held.sku) and bool(held.condition)
        # A COPY THAT HAS LEFT, AND NOTHING ELSE. Sold is per-copy and stays per-copy — a sold
        # card is gone, whatever any count says — and since D26 so is retired. What TCGplayer
        # already holds is never pinned to a copy: it is a count per SKU, spent off
        # `SkuMatch.unsent` (D147).
        committed = held is not None and held.state in master.TERMINAL_STATES
        # WHO READ IT: a run's own record carries the engine; a store-backed payload does not, so the
        # saved answer says.
        saved = snapshot.cache.get(key)
        engine = identification.get("engine")
        if engine is None:
            engine = saved.engine if saved is not None else None
        join_reads[f"{int(box)}/{int(index)}"] = JoinRead(
            cid=held.cid if held is not None else None,
            name=identification.get("name") or "",
            finish=_detected(finish, game),
        )
        grouped.setdefault(str(game), []).append(
            join.IdentifiedCard(
                position=views.get(int(box), join.BoxView()).at(box, index),
                name=identification.get("name") or "",
                number=number,
                printed_total=total if number else None,
                # THROUGH A NORMALISER RATHER THAN RAW, since D3's amendment made this a
                # set: a run record carries a JSON array now and a bare string before that,
                # and `IdentifiedCard` is frozen. `_finish_claim` is `_rarity_claim`'s twin
                # a few arguments down and carries the argument for the string case.
                metadata_finish=_finish_claim(record.get("metadata_finish")),
                # Tested against THIS GAME's finishes, never against a literal tuple. The
                # enum has one home and a copy of it here cannot be kept in step with it:
                # a finish added there would fall out of a literal written here, land as
                # `None`, and route the card to review with nothing on screen saying why —
                # a silent drop, which is the one thing this pipeline may never do. The
                # test is still needed: an unknown string from the model is not a finish,
                # and `variant` raises `UnknownFinish` rather than guessing at one.
                #
                # THE HOME MOVED ON 2026-08-23 AND THIS LINE READ THE WRONG ONE. It tested
                # `variant.FINISHES`, which is Pokemon's three — so the model's `foil` on a
                # Riftbound card fell out of a whitelist that had nothing to do with that
                # game and landed as `None`, losing rung 3's cross-check for every card of
                # every non-Pokemon game. Exactly the silent drop the paragraph above
                # forbids, committed by the line the paragraph is attached to.
                detected_finish=_detected(finish, game),
                photo=record.get("photo"),
                set_hint=record.get("set_hint"),
                set_code=identification.get("set_code"),
                accepted_set=accepted_set(saved, held, number, lines_of),
                **print_evidence(saved, held),
                # Backfilled above, where the catalog partition needed it first. A GAME
                # STRING NOBODY REGISTERED IS CARRIED THROUGH UNCHANGED, not coerced:
                # `join.lookup_for` refuses it by name.
                game=game,
                # D23's stack claim, off the payload, which `current_claims` filled from the card.
                rarity_claim=_rarity_claim(record.get("rarity_claim")),
                confidence=identification.get("confidence"),
                second_look=_second_look(record.get("second_look")),
                answered_sku=held.sku if answered else None,
                answered_condition=held.condition if answered else None,
                committed=committed,
                one_signal=one_signal(engine, held),
                refuses=refusals(held),
            )
        )

    # Registry order, the order every picker renders. The coverage backstop runs before
    # the first catalog is built — for a caller that came through `exports_for` it can
    # never fire, and for one that handed a mapping straight in it is the same refusal in
    # the same place.
    needed = OrderedDict(
        (game, grouped[game]) for game in games.keys() if game in grouped  # noqa: SIM118 — `games` is the pipeline.games MODULE; `.keys()` is a real function, not dict.keys()
    )
    _refuse_uncovered(
        OrderedDict(
            # `place_text` for the same reason `_games_needed` uses it: the refusal names
            # cards, and a pooled card is named by its pooled fact, never by a label.
            (game, [join.place_text(card.game, card.position) for card in game_cards])
            for game, game_cards in needed.items()
        ),
        list(mapping),
    )

    joins_out: "OrderedDict[str, GameJoin]" = OrderedDict()
    for game, game_cards in needed.items():
        path = mapping[game]
        file_export = parsed.get(path)
        if file_export is None:
            file_export = parsed[path] = tcgcsv.read_export(path)
            sources[path] = runs.describe_source(path)
        # Per game, never merged — see `GameJoin`. Two games sharing one file (pokemon
        # and pokemon_code) each cut their own catalog from the one reading.
        catalog = join.Catalog.from_export(file_export, game)
        report = join.join_batch(
            game_cards,
            catalog,
            live_cap=live_cap,
            # Per-SKU send quantities, keyed by SKU across every game (D7, amended 2026-09-11).
            quantities=quantities,
            # BOTH HALVES OF THE THRESHOLD, AND THEY ARE NOT THE SAME DECISION. The router
            # reads it to decide whether a low-confidence card is worth a human's attention
            # (D9 through `pipeline/routing.py`); the batch reads it to partition the matches
            # it keeps. One figure, two consumers, and a run priced against a threshold the
            # router did not see would queue by one cut-off and list by another.
            router=join.default_router(
                threshold=threshold, review_below=review_below
            ),
            rule=rule,
            basis=basis,
            copies_out=copies_out,
            threshold=threshold,
            live_now=live_now,
        )
        _fill_pools(report, snapshot.inventory, by_sku, readings, bought, down)
        joins_out[game] = GameJoin(
            game=game,
            export=catalog.export,
            catalog=catalog,
            report=report,
            source=sources[path],
        )

    return Resolved(
        run=run,
        joins=joins_out,
        failures=failures,
        rule=pricing.Rule.parse(rule),
        basis=basis,
        threshold=pricing.check_threshold(threshold),
        not_joined=not_joined,
        photos=photos,
        join_reads=join_reads,
        claims_read=claims_read,
        realigned=realigned,
        departed=departed,
        gone=list(payload.get("gone") or []),
        stood_down=stood_down,
        unverified_boxes=unverified,
    )


def _fill_pools(
    report: join.JoinReport,
    inventory: master.Inventory,
    by_sku: Mapping[str, Sequence[_SkuCardRow]],
    readings: Mapping[str, LiveReading],
    bought: Mapping[str, order_store.Bought],
    down: Set[str],
) -> None:
    """Give every match the pool it shares with every other run and box of its SKU (D147):
    the copies on hand, as keys, so a merged send can union them, and the copies of it that
    orders have bought. A stood-down copy (`down`) is in no pool, so no send counts it as one
    that can go."""
    for sku, match in report.matches.items():
        matched = [_key(position) for position in match.uncommitted_positions]
        match.pool_keys = sendguard.on_hand_keys(by_sku.get(sku, ()), inventory.cards, matched, sku) - down
        match.bought = bought[sku].copies if sku in bought else 0
        # A READABLE READING WITH NOTHING OUT IS ZERO OUT, not an unanswered figure: without
        # this the row's own column would answer (`SkuMatch.copies_out`). A cell nobody could
        # read stays unanswered, and `live_before` refuses it.
        if match.held_out is None and sku in readings:
            match.held_out = 0


# ------------------------------------------------------------------------ queue entries


def _near_mint_candidates(rows, game: str) -> Sequence[dict]:
    """`rows` narrowed to the game's own Near Mint strings (D12, D137), for the review
    screen's own candidate list — docs/specs/card-printings.md section 3b.

    THE CATALOGUE LOOKUP ALREADY FILTERS (`pipeline/join.py:Catalog.from_export`), AND THE
    QUEUE'S OWN CANDIDATES DID NOT. `Catalog.from_export` narrows what a FRESH join builds a
    card's candidates FROM; an entry queued before that filter existed, or by any future path
    that hands this function a wider row set, still carries every play grade until this runs.
    So this filters again, at the one place every one of those candidate lists passes through
    on its way to a screen — `games.near_mint_conditions` is the same registry read
    `Catalog.from_export` and `server/capture_server.py:_near_mint_conditions` both already
    make, called here rather than restated a third time.

    A FILTER THAT WOULD EMPTY THE LIST MUST NOT (owner's rule). If every one of a card's
    candidates is off-grade, filtering would leave the operator with NOTHING to answer over a
    photograph they are looking at — worse than a wide list, because a wide list is at least
    answerable. So an all-off-grade card keeps every row it had.

    MEASURED UNREACHABLE ON THE OWNER'S STORE, AND STILL HAS TO BE CORRECT. Re-measured
    read-only against the real store: 124 review/parked entries first seen in 2026-09 carry
    at least one off-grade candidate — `set_ambiguous` 61, `detected_finish_not_stocked` 33,
    `ambiguous_no_signal` 20, `rarity_claim_mismatch` 10 — and NONE of the 124 would be
    emptied by this filter; every one keeps at least one Near Mint row
    (`detected_finish_not_stocked`'s own case: its ladder reads a `normal` finish and offers
    five rows of one finish each, one of which is `Near Mint Foil`). The widest,
    `set_ambiguous` review entry `4/102`, carries 15 rows across two `Set Name` strings and
    narrows to exactly 3. This is a fact about the export's own data on this store, not a
    guarantee this function makes — re-measure before trusting it on a different one.

    DROPS CONDITIONS, NEVER SETS. Filtering removes rows by `Condition` alone, and D137's own
    measurement is why a whole SET is never emptied by it in practice: every finish keeps its
    own Near Mint row, so a printing (a distinct `Set Name`) that had a row before this runs
    still has one after — the three-sets-survive assertion in the harness is what checks that
    this holds for the real 15-row shape rather than assuming it.
    """
    conditions = games.near_mint_conditions(game)
    narrowed = [row for row in rows if row.get(tcgcsv.CONDITION_COLUMN) in conditions]
    return narrowed if narrowed else rows


def _candidate_rows(
    rows, name_matched: Sequence[str] = (), game: Optional[str] = None
) -> List[Dict[str, object]]:
    """What the review screen shows beside the photo (D4): the rows this could be.

    `found_by` SAYS WHICH READING FOUND THE ROW, and only where that question has two
    answers. A `name_disputed` card's list holds both readings of one photograph — the rows
    the NAME found and the row the NUMBER found (`pipeline/join.py:name_alternatives`) — and
    a list of four rows with no provenance on them is a worse question than the one it
    replaced: the operator can see two cards but not which signal argued for which.

    ABSENT ON EVERY OTHER ENTRY, because a list with one provenance does not need it stated
    and stamping `number` on all of them would invite a screen to draw a badge on every row
    in the queue. `name_matched` is empty for every reason code but this one, and the key is
    omitted entirely when it is — the same rule `rarity` above follows for a blank cell.

    `rarity` is HALF OF A CONTRADICTION AND WAS NOT ON THE WIRE UNTIL 2026-09-11. The one
    reason in the whole vocabulary whose meaning is *"A contradicts B"* —
    `rarity_claim_mismatch` — could name neither A nor B, so a screen drawing 141 of them
    said the claim matched no row and left the operator to guess which word disagreed with
    which. Both halves travel now; the card's own claim is on `read` below.

    An ABSENT cell stays absent rather than becoming `""`: a row that carries no rarity is
    evidence of nothing, which is exactly how D23's filter reads it, and a screen that drew
    an empty string there would be asserting the row is unrated.

    `game`, NARROWED TO NEAR MINT FIRST WHEN GIVEN (D137, docs/specs/card-printings.md section
    3b) — see `_near_mint_candidates`. Optional and defaulting to no filter rather than
    required, so the harness's own direct calls over a fixture built with no game in mind are
    unchanged; `queue_entry` below always has one and always passes it."""
    if game is not None:
        rows = _near_mint_candidates(rows, game)
    matched = {str(sku) for sku in name_matched}
    out: List[Dict[str, object]] = []
    for row in rows:
        entry: Dict[str, object] = {
            "sku": row[tcgcsv.SKU_COLUMN],
            "name": row[tcgcsv.NAME_COLUMN],
            "set": row.get(tcgcsv.SET_COLUMN, ""),
            "number": row[tcgcsv.NUMBER_COLUMN],
            "condition": row[tcgcsv.CONDITION_COLUMN],
            "market": row[tcgcsv.MARKET_PRICE_COLUMN],
        }
        rarity = (row.get(tcgcsv.RARITY_COLUMN) or "").strip()
        if rarity:
            entry["rarity"] = rarity
        if matched:
            entry["found_by"] = (
                "name" if str(row[tcgcsv.SKU_COLUMN]) in matched else "number"
            )
        out.append(entry)
    return out


def _second_look(raw) -> Optional[join.MatcherPick]:
    """The run record's `second_look` block as the carrier's field. Absent or malformed is None:
    a record from before the flow existed has none, and nothing here guesses one."""
    if not isinstance(raw, dict) or not raw.get("code"):
        return None
    # `picks` is the top three, the first repeating the flat fields. An old block has none.
    picks = [p for p in raw.get("picks") or () if isinstance(p, dict)] if isinstance(raw.get("picks"), list) else []
    return join.MatcherPick(
        code=str(raw["code"]),
        name=raw.get("name"),
        number=raw.get("number"),
        set=raw.get("set"),
        floor=raw.get("floor"),
        margin=raw.get("margin"),
        others=tuple(
            join.MatcherPick(code=str(raw["code"]), name=p.get("name"), number=p.get("number"), set=p.get("set"), score=p.get("score"))
            for p in picks[1:]
        ),
        score=picks[0].get("score") if picks else None,
    )


def _pick_dict(pick: join.MatcherPick) -> dict:
    return {"name": pick.name, "number": pick.number, "set": pick.set, "score": pick.score}


def queue_entry(queued: join.QueuedCard) -> queues.QueueEntry:
    card = queued.card
    price = queued.destination.price
    # `place_text`, not `Position.label`: the review queue is the first surface the pooled
    # ruling names, so a pooled card's entry carries the pooled fact and its key. The
    # review screen renders whatever string arrives here, so it needs no branch of its
    # own — which is the point of composing it in one place (`pipeline/join.py`).
    return queues.QueueEntry(
        position=_key(card.position),
        box=card.position.box,
        index=card.position.index,
        label=join.place_text(card.game, card.position),
        photo=card.photo,
        read={
            "name": card.name,
            "number": card.number,
            "printed_total": card.printed_total,
            "set_hint": card.set_hint,
            # A LIST ON THE WIRE, not the tuple the frozen carrier holds. This dict is
            # written to `review.json` and read by `app/src/ReviewQueue.tsx`, so the shape
            # that matters is the JSON one — `json` would render a tuple as an array either
            # way, and spelling it out here is what keeps the entry equal to itself after a
            # round trip through the file. None stays None: no claim, and the screen says so.
            "metadata_finish": (
                None if card.metadata_finish is None else list(card.metadata_finish)
            ),
            "detected_finish": card.detected_finish,
            # THE OTHER HALF OF THE CONTRADICTION (D23 job (a)). A LIST on the wire for
            # `metadata_finish`'s reason two keys up — the frozen carrier holds a tuple and
            # this dict is written to `review.json` — and None when nobody claimed anything,
            # which the screen says in those words rather than drawing an empty chip.
            #
            # `docs/decisions/` recorded naming these as needing a schema change, on the
            # ground that `QueueEntry` carries the read and the candidates and not the
            # claim. It is a schema change: this key, and `rarity` on each candidate row.
            # Both are additive and neither moves a byte of what was already there.
            "rarity_claim": (
                None if card.rarity_claim is None else list(card.rarity_claim)
            ),
            # The free reader matched a picture and read no number, so the screen says that and not
            # "misread". Absent for every other card.
            **({"free_reader": True} if card.one_signal else {}),
            # THE FREE READER'S TOP PICK, on a card whose paid answer is held for review. Absent
            # for every other card, so no entry written before the flow existed changes.
            **(
                {}
                if card.second_look is None
                else {
                    "matcher_pick": {
                        "name": card.second_look.name,
                        "number": card.second_look.number,
                        "set": card.second_look.set,
                        "reason": card.second_look.code,
                        **(
                            {"picks": [_pick_dict(p) for p in (card.second_look, *card.second_look.others)]}
                            if card.second_look.others
                            else {}
                        ),
                    }
                }
            ),
        },
        confidence=card.confidence,
        reason=queued.destination.reason,
        # A card whose listing a claim took off is offered no row: the search names one.
        candidates=[] if queued.destination.reason == routing.CLAIM_CHANGED
        else _candidate_rows(queued.candidates, queued.name_matched_skus, card.game),
        market=None if price is None else str(price),
    )


def failure_entry(failure: PreJoinFailure) -> queues.QueueEntry:
    """A pre-join failure as a queue entry. Box 0 means "no position" — D10 starts at 1."""
    return queues.QueueEntry(
        position=failure.key,
        box=failure.box or 0,
        index=failure.index or 0,
        label=failure.label,
        photo=failure.photo,
        read=dict(failure.read),
        confidence=None,
        reason=failure.reason,
        candidates=[],
        market=None,  # unpriced sorts last in the main queue, never parked
    )


def join_set_names(snapshot) -> Callable[[str, str], Tuple[str, ...]]:
    """`(game, product line)` -> the sets a corrected set hint is read against: those the SKU table has
    read for the line, and those the game's saved exports name. Make one for each write: it reads each
    pair once, because both reads are whole and a write holds the store's lock."""

    @functools.lru_cache(maxsize=None)
    def names(game: str, product_line: str) -> Tuple[str, ...]:
        table = snapshot.skus.entries.select(("set_name",), product_line=product_line)
        return tuple(sorted({name for _sku, (name,) in table} | set(setnames.known_sets(game))))

    return names


def _claim_marks(snapshot) -> Dict[str, Dict[str, object]]:
    """Position -> the claim's mark on the open question of the card there."""
    return {
        entry.position: entry.claim_off
        for queue in (snapshot.parked, snapshot.review)
        for entry in queue.entries.where(cleared_by_human=0)
        if entry.claim_off
    }


def _claim_emptied(card: master.Card, mark: Mapping[str, object]) -> bool:
    """Whether a claim that took this card's listing off is empty now. An empty claim rules out no row, so
    any read of the card matches it again."""
    return any(not getattr(card, name) for name in mark.get("fields") or () if name != "game")


def claim_waiting(snapshot) -> Set[str]:
    """The positions of the cards that lost their listing to a claim and wait for a join that can give them one:
    a send must not join one by itself, since the owner has not seen what it would be listed as. A card whose
    saved read is for another game is not one: a join puts it in Review."""
    held = set()
    for position, mark in _claim_marks(snapshot).items():
        card = snapshot.inventory.cards.get(position)
        if card is None or card.sku or card.state in master.TERMINAL_STATES or mark.get("cid") != card.cid:
            continue
        if not mark.get("joined") and not _read_for_another_game(card, snapshot.cache.get(position)):
            held.add(position)
    return held


def positions_of(run: runs.Run, inventory: master.Inventory) -> Set[str]:
    """Where the cards of a run stand now, as `load` places them."""
    payload = run.read_identifications()
    if not run.store_backed:
        payload = realign(payload, inventory, run=run)[0]
    return set(payload.get("cards") or {})


def claim_refusals(
    snapshot, *, for_send: bool = False
) -> Callable[[Optional[master.Card]], Optional[Callable[[tcgcsv.Row], bool]]]:
    """`card` -> the test a join puts on a row, for a card with no product whose claim was corrected: True
    where those claims disagree with the row (`pipeline/identity_binding.py` `claims_disagree`). None for
    every other card. A join, a send and a queue refresh all ask it, so none gives a listing back that a
    correction took off. A correction that took none off refuses no row; its test stands all the same,
    because the print never decides such a card (`pipeline/join.py` `Catalog.print_settles`, D2).
    A send (`for_send`) takes no row at all for a card whose claim was emptied, also after a join read it:
    the card has no product while its question is open, so no join and no person has named one."""
    marks = _claim_marks(snapshot)
    set_names = join_set_names(snapshot)
    lines_of = box_lines(snapshot)

    def of(card):
        if card is None or card.sku:
            return None
        mark = marks.get(card.key)
        if mark is None or mark.get("cid") != card.cid:
            # The history is read only for a card with a print, the one thing this changes.
            if card.read_print and claim_corrected(lines_of(card.key), card.key, card.captured_at, events_at=lines_of):
                return lambda _row: False
            return None
        if for_send and _claim_emptied(card, mark):
            return lambda _row: True

        def refuses(row: tcgcsv.Row) -> bool:
            built = skus_walk.row_from_csv(row, at=0, source="")
            if built is None:
                return False
            facts = built[1]
            game = card.game or games.DEFAULT_GAME
            return claims_disagree(card, facts, mark.get("fields") or (), set_names(game, facts.product_line))

        return refuses

    return of


#: The mark on the question a join raised over a read newer than the one it matched (`newer_read_entry`).
DECLINED = "declined"


def send_leaves(snapshot) -> Callable[[Optional[master.Card]], Optional[str]]:
    """`card` -> why a send takes no copy of it, or None where the send judges it by its match. Only a card with
    no product is left this way: no screen has shown what it would be listed as, and a card the match would give
    another listing waits too. The answer says what takes it up, as `pipeline_routes.cards_with_no_listing` has
    it: Join Again, an answer in Review, or nothing for a game with no card list. A claim's open question, a saved
    read for another game and a declined newer read leave a card that records no read of its own. The send and the
    worklist's rows and counts ask it. A product kept off or with no price is a fact of the product, not of the
    card, and is judged where it is priced."""
    marks = functools.cache(lambda: _claim_marks(snapshot))

    def of(card) -> Optional[str]:
        if card is None or card.sku or not master.is_on_hand(card):
            return None  # a card that has left its box is in no pool, and waits for nothing
        from server import pipeline_routes  # that module imports this one

        values = tuple(getattr(card, column) for column in pipeline_routes.JOIN_AGAIN_COLUMNS)
        found = pipeline_routes.cards_with_no_listing(snapshot, [(card.key, values)])
        if card.key in found:
            return found[card.key][0]
        mark = marks().get(card.key)
        entry = snapshot.review.entries.get(card.key)
        if (
            (mark is not None and mark.get("cid") == card.cid)
            or _read_for_another_game(card, snapshot.cache.get(card.key))
            or (entry is not None and not entry.cleared_by_human and bool(entry.read.get(DECLINED)))
        ):
            return pipeline_routes.WAITS_FOR_ANSWER
        return None

    return of


def claim_changed_entry(card: master.Card) -> queues.QueueEntry:
    """A card whose listing a corrected claim took off, as a queue entry. It offers no row: the one it
    had disagrees with the claim, so the next join or a search names the new one."""
    reading = card_reading(card)
    return queues.QueueEntry(
        position=card.key,
        box=card.box,
        index=card.index,
        label=join.place_text(card.game or games.DEFAULT_GAME, join.Position(box=card.box, index=card.index)),
        photo=card.photo,
        read={
            "name": reading.name,
            "number": reading.number,
            "printed_total": reading.printed_total,
            "set_hint": card.set_hint,
            "metadata_finish": card.metadata_finish,
            "rarity_claim": card.rarity_claim,
        },
        confidence=card.confidence,
        reason=routing.CLAIM_CHANGED,
        candidates=[],
        market=None,
    )


def entries_for(resolved: Resolved):
    """(main, parked) queue entries for one run — every game's, plus the pre-join
    failures. The queues are per-position and game-agnostic; only the catalogs are
    partitioned."""
    main: List[queues.QueueEntry] = []
    parked: List[queues.QueueEntry] = []
    for game_join in resolved.joins.values():
        main += [queue_entry(q) for q in game_join.report.queue(routing.MAIN)]
        parked += [queue_entry(q) for q in game_join.report.queue(routing.PARKED)]
    main += [failure_entry(f) for f in resolved.failures]
    return main, parked


def cheapest_of(rows) -> Optional[Decimal]:
    return routing.cheapest(
        [tcgcsv.parse_price(r[tcgcsv.MARKET_PRICE_COLUMN]) for r in rows]
    )
