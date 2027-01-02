"""`banchi emit <run-dir>` — write the import CSV. Free, re-runnable.

ONE FILE, `import.csv`, AND THAT IS THE DEFAULT FOR EVERY SEND — one run or several. The
owner's instruction, verbatim: *"emit by default only should now emit only one spreadsheet by
default (with the ability to split if needed)"*. Two files per game per run was two uploads
for one errand, and a send of three runs over two games was twelve.

TWO FLAGS SPLIT IT, ON TWO DIFFERENT AXES, AND NEITHER IS THE DEFAULT ANY MORE:

    --split-threshold   the old pair back — `import-listed.csv` above the D9 cut-off,
                        `import-subthreshold.csv` below it, one pair per game
    --split-games       one file per game — `import-pokemon.csv`, `import-riftbound.csv`

`--listed-only` is a THIRD thing and is deliberately not a split: it drops the sub-threshold
rows rather than filing them elsewhere, so the valuable cards can be staged first and the
bulk can wait for a later press.

WHAT THE OLD SPLIT WAS FOR, BECAUSE IT WAS NOT COSMETIC AND `--split-threshold` IS WHY IT IS
KEPT. The valuable cards could be staged and moved live while the bulk file waited, and a
pricing mistake on the cheap file could not touch the valuable one. Both are still available
one flag away; what changed is which is the default, and the default is now the errand the
owner actually runs.

THE GAME SPLIT IS AN OPEN QUESTION AND NOT A PREFERENCE. Nobody has established that
TCGplayer's Import to Staged accepts a file spanning two `Product Line`s —
`fixtures/staged-import-accepted.csv` proves it for one line only. The owner asked for one
file and said they would test it; `--split-games` is the one-flag way back if the portal
refuses. A merged file whose games carry different export HEADERS is refused rather than
written, and the refusal names the flag.

EVERY FILE OBEYS THE NO-DUPLICATE-SKU RULE, and merging is where that could have been lost.
Two rows with one `TCGplayer Id` in one import file is undefined behaviour; the buckets are
disjoint SKU sets of one report and a SKU belongs to one `Product Line`, so a merged file
cannot contain one twice by construction — and `join.write_import` asserts it anyway,
because a property nothing checks is a comment.

THE LIVE CAP IS SPENT ONCE ACROSS EVERYTHING ONE PRESS WRITES. Inside a run that is
`SkuMatch.add_to_quantity`, which is per SKU and therefore already once whichever file the
row lands in. ACROSS runs it is `pipeline/merge.py`, which re-derives the figure over the
union of positions deduped on `(box, index)` — see `run_merged`, and D86 for the two SKUs
that reached `pushed: 6` against a cap of 4 before it existed. A merged file is never a
concatenation of the per-run CSVs.

IT REFUSES, LOUDLY, WRITING NOTHING, when:

  - the run-wide sub-threshold choice is unset while sub-threshold SKUs exist
  - a `no_market_data` SKU has no hand-entered price (D9: unknown is not cheap)
  - two rows in one file share a `TCGplayer Id`
  - any non-writable column differs from the catalog original
  - a card was queued but is not actually IN the standing queue — the "reported before any
    output is written" rule, checked against the file on disk rather than against the fact
    that `join` said it would

IT DOES NOT REFUSE for a non-empty review queue. It restates the totals beside the row
counts it wrote, so the number is in front of you at the moment you commit an import file.

Byte format is `pipeline.tcgcsv`, unchanged: unquoted header, fully quoted data fields, CRLF,
only `Add to Quantity` and `TCG Marketplace Price` ever written, `TCGplayer Id` never
modified, and `check_only_writable_changed` run per row against the catalog original.

On success every emitted SKU's `pushed` COUNT rises by the copies this run wrote into a file,
and each copy's identity write is appended to `history.jsonl`. `pushed` is a quantity of a
SKU and not a state a card wears (D7 amended) — which copies back it is deliberately
unrecorded, because every unsold copy is equally sellable and an address here would be a
fiction the pull then has to honour. `pushed` still means one thing only: a CSV was written.
Everything past it is confirmed by something outside this pipeline — see `banchi reconcile`.
"""

from __future__ import annotations

from collections import Counter, OrderedDict
from datetime import datetime
from functools import partial
from types import SimpleNamespace
from typing import Dict, List, Optional, Sequence, Set, Tuple

from cli import cmd_prices, cmd_session, resolve, runs
from pipeline import corpus, decisions, games, join, merge, pricing, routing, sendguard, tcgcsv
from pipeline import skus as skus_walk
from pathlib import Path

from store import clock, master, files, postings, queues
from store.session import Store


def _skus_stamp(source: dict) -> Tuple[int, str]:
    """`(at, source)` for `pipeline/skus.py:apply_rows`, out of `runs.describe_source`'s own
    dict (`GameJoin.source`, `cli/resolve.py`) — docs/specs/identity-follows-sku.md §3.2's
    "upsert every row into the SKU table" applied at the moment a SKU commits (§4.2's
    `cli/cmd_emit.py` row), never from an export file `bind_sku` itself would read (its own
    docstring: "READS THE SKU'S ROW FROM `skus`... NEVER FROM AN EXPORT FILE" — this is the
    upsert that puts it there first, in the same transaction, exactly as that docstring
    requires of every caller).

    Tries the file's own name first — `pipeline/skus.py:stamp_of`'s convention, the one a
    fetched or backfilled export already reduces to — so a run whose export happens to be a
    cached, already-stamped file (one pulled straight out of `inventory/.exports/`) folds at
    its real fetch time and agrees with whatever else in this repo folds that same file
    under that name. A name carrying no such stamp (an ordinary hand-downloaded export)
    falls back to the file's own mtime, already this module's own answer for "when this
    file's data was read" elsewhere in this file (`Listing.observe_live`'s `as_of`,
    `describe_source`'s own argument: "the time an export's Total Quantity was read")."""
    name = Path(str(source["path"])).name
    at = skus_walk.stamp_of(name)
    if at is None:
        at = int(datetime.fromisoformat(str(source["mtime"])).timestamp())
    return at, name


def _withhold_disputed(resolved, snapshot) -> List[dict]:
    """Pull every ON-HAND matched position whose LIVE card's read disputes its matched row out
    of `resolved` — BEFORE the CSV is priced or written, and before anything reaches the
    store — and return what was pulled, one dict per position, for the caller to report and
    queue. A card with no product that a join would not bind (`cli/resolve.py` `send_leaves`)
    is pulled too and is not in the answer: its question already stands in Review.

    REVIEW FINDING, HIGH, on commit 1b5c90e5. The first pass checked the dispute INSIDE the
    store-write loop, after `set_state`, the CSV row and `Listing.push` had already
    happened for that position — a real TCGplayer listing behind a card still wearing
    `sku=None`, invisible to search. `CLAUDE.md`'s rule ("never silently drop a card") and
    D86's withhold are both about deciding BEFORE a write, not undoing one after — so this
    function is now the FIRST thing that touches `resolved` after it is built, and nothing
    downstream (pricing, the CSV, the store loop) ever sees a disputing position at all.

    MUTATES `resolved` IN PLACE: `pipeline/join.py:SkuMatch` is a plain (non-frozen)
    dataclass, and `positions` is an ordinary list field every property this module reads —
    `uncommitted_positions`, `add_to_quantity`, `live_positions` — recomputes from, live, on
    every access. Removing a position from `match.positions` here removes it from all three
    at once, which is what makes it disappear from `pipeline/join.py:import_rows`'s D7
    aggregation (`Add to Quantity`) and from the store loop's `uncommitted_positions` walk in
    the SAME motion — one edit, not three coordinated ones. `pipeline/merge.py:plan` reads
    these same `report.matches` objects by reference too (`Leg(match=match)`), so a call made
    once per `_resolve_one()` in `run_merged`, before `merge.plan` runs, reaches the merged
    path the identical way.

    A PERSON'S ANSWER WINS OVER THE READER'S NAME. A card that holds this SKU because a person
    chose it (`master.PERSON_BOUND_BY`), or whose question a person closed, is never held back:
    nothing would ask about it again, so holding it would drop it from the send and from Review.
    Held back therefore means an entry really opens in Review.

    A DEPARTED POSITION IS NEVER TOUCHED, dispute or not — a sold or retired card is not this
    run's to withhold. A withheld copy leaves the SKU's pool too (D147), so it cannot back a
    row.

    THE REASON IS D253's `routing.NAME_DISPUTED`, THE EXISTING VOCABULARY, NAMED HERE RATHER
    THAN A NEW ONE INVENTED FOR IT: Lane 2 (parallel to this lane, not yet landed on this
    branch) may define its own reason for a card disputing an ALREADY-BOUND SKU; this lane
    has no such reason available to cite, so it reuses D253's "the name is the only other
    thing read off that photograph, so it is the only thing that can contradict it" —
    written for exactly this comparison, just run again here because a re-identification
    between `join` and `emit` can make a bind the join approved disagree with the store as
    it now stands.

    THE CLOSURE INVARIANT IS KEPT, NOT JUST THE COUNT. `pipeline/join.py:JoinReport.ok`
    (`harness/tests/t3_join_coverage.py`'s own "closure check... proves no card went in
    without coming out either matched or reported") compares `cards_in` — fixed at JOIN
    time — against `cards_out = sum(copies) + unmatched_cards + queued`. Simply shrinking
    `match.positions` lowers `copies` with nothing else moving, so a withheld card reads as
    SILENTLY DROPPED and `emit` refuses outright ("output suppressed") — measured on this
    lane's own case 5 the first time this function ran. So every withheld position is ALSO
    appended to `game_join.report.queued` as a `QueuedCard` under
    `routing.Destination(queue=routing.MAIN, reason=routing.NAME_DISPUTED)` — the same
    accounting `join_batch` itself uses for an ordinary queued card — which restores
    `cards_out` and keeps `report.ok` true. A MATCH LEFT WITH ZERO POSITIONS is deleted
    from `report.matches` entirely rather than kept empty: `JoinReport.unmatched_rows`
    reads `copies == 0` as "a matched SKU holding no card", a SEPARATE closure check this
    function must not trip either — a SKU whose only copy was withheld is not a matched row
    with nothing behind it, it is a row this run no longer has anything left to say about.
    """
    # NAMED `disputed_positions`, NOT `withheld` — `run()` already binds `withheld` to
    # D86's corpus-level SKU set (`set(choice.withheld())`) a little further down, and this
    # function's own return value must survive past that assignment. The two concepts share
    # a word in English ("held back") and nothing else: one is a whole SKU an operator
    # chose to hold, the other is one position this run's own evidence disagrees with — so
    # a caller keeps them in two differently-named variables rather than reusing one name
    # for both, `run_merged`'s `games`/`games_here` fix applied to this lane's own new code
    # before it could repeat the mistake.
    disputed_positions: List[dict] = []
    leaves = resolve.send_leaves(snapshot)
    for game, game_join in resolved.joins.items():
        for sku in list(game_join.report.matches):
            match = game_join.report.matches[sku]
            committed_keys = {
                master.position_key(p.box, p.index) for p in match.committed_positions
            }
            keep = []
            for position in match.positions:
                key = master.position_key(position.box, position.index)
                if key in committed_keys:
                    keep.append(position)
                    continue
                card = snapshot.inventory.cards.get(key)
                if card is not None and join.read_holds_back(
                    card, card.sku == sku, partial(snapshot.review.closed, key), match.row,
                    print_settled=key in match.print_keys,
                ):
                    disputed_positions.append(
                        {
                            "key": key,
                            "sku": sku,
                            "game": game,
                            "box": position.box,
                            "index": position.index,
                            "label": join.place_text(game, position),
                            "photo": card.photo,
                            "read_name": card.read_name,
                            "candidate": {
                                "sku": match.row.get(tcgcsv.SKU_COLUMN, sku),
                                "name": match.row.get(tcgcsv.NAME_COLUMN, ""),
                                "set": match.row.get(tcgcsv.SET_COLUMN, ""),
                                "number": match.row.get(tcgcsv.NUMBER_COLUMN, ""),
                                "condition": match.row.get(tcgcsv.CONDITION_COLUMN, ""),
                            },
                        }
                    )
                    # THE REPORT'S OWN CLOSURE, off the SAME `IdentifiedCard`/`QueuedCard`
                    # shape `join_batch` builds — `lookup`/`resolution_reason` are
                    # descriptive only (nothing here reads them back), never consulted by
                    # `cards_out`, which counts `len(report.queued)` alone.
                    game_join.report.queued.append(
                        join.QueuedCard(
                            card=join.IdentifiedCard(
                                position=position,
                                name=card.read_name or "",
                                photo=card.photo,
                                game=game,
                            ),
                            destination=routing.Destination(
                                queue=routing.MAIN, reason=routing.NAME_DISPUTED,
                            ),
                            lookup="dispute",
                            resolution_reason=routing.NAME_DISPUTED,
                        )
                    )
                    continue
                # A COPY A JOIN WOULD NOT BIND stays in Review, where its question already stands: queued, not written.
                if leaves(card):
                    entry = snapshot.review.entries.get(key)
                    reason = routing.CLAIM_CHANGED if entry is None else entry.reason
                    game_join.report.queued.append(
                        join.QueuedCard(
                            card=join.IdentifiedCard(
                                position=position, name=card.read_name or "", photo=card.photo, game=game,
                            ),
                            destination=routing.Destination(queue=routing.MAIN, reason=reason),
                            lookup="declined",
                            resolution_reason=reason,
                        )
                    )
                    continue
                keep.append(position)
            # THE POOL IS EVERY RUN'S (D147), so every copy in it is judged, not this run's positions alone. A copy
            # held in another run, or in a run this press leaves out, backs no new copy here, as the worklist counts it.
            if match.pool_keys is not None:
                match.pool_keys -= {
                    key
                    for key in match.pool_keys
                    if (card := snapshot.inventory.cards.get(key)) is not None
                    and (
                        leaves(card)
                        or join.read_holds_back(
                            card, card.sku == sku, partial(snapshot.review.closed, key), match.row,
                            print_settled=key in match.print_keys,
                        )
                    )
                }
            if keep:
                match.positions = keep
            else:
                del game_join.report.matches[sku]
    return disputed_positions


def _unheld_positions(resolved, snapshot) -> List[str]:
    """Every UNCOMMITTED position this run would stamp that the store holds no card at.

    THE 2026-09-27 PHANTOM-COPY INCIDENT (a run over a buried box). The stamp loops
    used to UPSERT a card for any position the store did not know, and a run over a buried box
    made 99 ghost cards and published about 96 copies TCGplayer never had. An emit may only
    ever ship a copy that a card in the store stands behind, so an absent card is reported
    here, BEFORE the CSV, and the caller refuses (T3: report unmatched before writing).
    """
    unheld = set()
    for game_join in resolved.joins.values():
        for match in game_join.report.matches.values():
            for position in match.uncommitted_positions:
                key = master.position_key(position.box, position.index)
                if snapshot.inventory.cards.get(key) is None:
                    unheld.add(key)
    return sorted(unheld)


def _refused(say, sentence: str, detail: str = "", **owed) -> None:
    """A refusal as the console and the Send screen both say it. `owed` is what the screen needs to offer the
    press that ends it."""
    say(f"REFUSING to write: {sentence} Nothing was written." + (f" ({detail})" if detail else ""))
    _screen_says(say, sentence, detail, **owed)


def _screen_says(say, sentence: str, detail: str = "", **owed) -> None:
    """The JSON line `server/send_routes._empty_send_refusal` reads, so the owner sees THIS sentence and
    not the console's last line. Every refusal by a pricing step prints one, beside its own console words, and
    the last one printed is the one read. `detail` is what the screen keeps behind "What the server said": an
    error's own words, or a folder name. `owed` is what the screen needs to offer the press that ends it."""
    import json

    said = {"sentence": sentence, **({"detail": detail} if detail else {}), **owed}
    say(json.dumps({"send_refused": said}))


#: A policy key, as the screen names that setting.
_SETTING_WORDS = {
    "rule": "price rule",
    "basis": "price for the rule to start from",
    "threshold": "floor",
    "sub_threshold": "price for cards under the floor",
}


def _listed(parts: Sequence[str]) -> str:
    """"a", "a and b", "a, b and c"."""
    return "".join(parts) if len(parts) < 2 else f"{', '.join(parts[:-1])} and {parts[-1]}"


def _box_names(resolved_list, inventory) -> List[str]:
    """The boxes these runs hold cards in, by name."""
    boxes = sorted(
        {p.box for one in resolved_list for match in one.matches.values() for p in match.positions}
    )
    return [join.said_place(inventory, box) for box in boxes]


def _places(resolved_list, inventory) -> str:
    """The boxes these runs hold cards in, by name, as one phrase."""
    return _listed(_box_names(resolved_list, inventory)) or "One batch"


def _made(run) -> str:
    """When a batch was made, as the screens write a date and a time. Empty where the manifest holds no time."""
    try:
        at = datetime.fromisoformat(run.created_at).astimezone()
    except (TypeError, ValueError):
        return ""
    return f" from {at:%b} {at.day}, {at.year} at {at.hour % 12 or 12}:{at:%M %p}"


def _batch_names(groups, resolved_by_run, inventory) -> Dict[str, str]:
    """A name of its own for each batch in a box that also holds a batch of another group: the box alone would
    name both. Batches made in the same minute are numbered."""
    held = {name: _box_names([one], inventory) for name, one in resolved_by_run.items()}
    shared = {
        box
        for boxes in held.values()
        for box in boxes
        if sum(any(box in held[name] for name in names) for names in groups) > 1
    }
    said = {
        name: f"the {_listed(boxes)} batch{_made(resolved_by_run[name].run)}"
        for name, boxes in held.items()
        if shared.intersection(boxes)
    }
    same, seen = Counter(said.values()), Counter()
    for name, phrase in said.items():
        if same[phrase] > 1:
            seen[phrase] += 1
            said[name] = f"{phrase} (number {seen[phrase]})"
    return said


def _disagreement_sentence(setting: str, book, resolved_by_run, inventory) -> str:
    """Why runs with different settings cannot go in one file: which setting, and whose.

    Runs are grouped by their value, as `pipeline/merge.py` `_agree_policy` compares them. Where one group
    differs from runs that all take the store's value, that group can go on its own. Otherwise no one group
    is the odd one, and every run is named."""
    groups: "OrderedDict[str, List[str]]" = OrderedDict()
    for name in resolved_by_run:
        groups.setdefault(merge._token(book.policy_for(name).get(setting)), []).append(name)
    usual = merge._token(book.policy_for().get(setting))
    word = _SETTING_WORDS.get(setting, "price setting")

    own_names = _batch_names(list(groups.values()), resolved_by_run, inventory)

    def where(names) -> str:
        boxed = [resolved_by_run[name] for name in names if name not in own_names]
        parts = [own_names[name] for name in names if name in own_names] + _box_names(boxed, inventory)
        return _listed(parts) or "One batch"

    def figure(name) -> str:
        return pricing.money(book.policy_for(name)[setting])

    end = f"One send takes one {word}, so nothing was sent."
    if len(groups) == 2 and usual in groups:
        (own,) = [names for value, names in groups.items() if value != usual]
        figures = f" ({figure(own[0])} against your {pricing.money(book.policy_for()[setting])})" if setting == "threshold" else ""
        return (
            f"The {word} for {where(own)} differs from the rest of this send{figures}. {end} "
            f"Make them match, or do {where(own)} on its own."
        )
    if setting == "threshold":
        each = _listed([f"{figure(names[0])} for {where(names)}" for names in groups.values()])
        said = f"The floors on this list differ: {each}."
    else:
        said = f"The {word} is not the same for {where(list(resolved_by_run))}."
    return f"{said} {end} Make them match, or do one batch at a time."


def _say_disputed(withheld: List[dict], book, say) -> None:
    """The JSON line the send's receipt reads: each held-back name once, with its count past one copy, and the
    copies in all. A card kept off TCGplayer is not named: an answer in Review does not send it."""
    kept_off = {sku for sku, answer in book.answers.items() if answer.is_hold}
    waiting = [item for item in withheld if item["sku"] not in kept_off]
    if not waiting:
        return
    import json

    copies = Counter(item["candidate"]["name"] for item in waiting)
    names = [name if held == 1 else f"{name} ({held} copies)" for name, held in copies.items()]
    say(json.dumps({"send_disputed": {"names": names, "copies": len(waiting)}}))


def _unreadable_live(say) -> None:
    _screen_says(say, "Banchi could not read what is live at TCGplayer, so nothing was sent. Try again.")


def _price_unused(say, refusal) -> None:
    _screen_says(say, refusal.sentence, refusal.detail)


def prices_unreadable(exc) -> Tuple[str, str]:
    """`(sentence, detail)` for a saved price file no send can use: what the screen says, and the fault behind
    "What the server said"."""
    return (
        "Your saved prices cannot be read, so nothing was sent. Put a good copy of the price file back, then try "
        "again. What the server said names the fault.",
        f"{corpus.FILENAME} is unusable: {exc}",
    )


def _prices_unreadable(say, exc) -> None:
    """A saved price file no send can use, as the console and the screen both say it."""
    sentence, detail = prices_unreadable(exc)
    say(detail)
    _screen_says(say, sentence, detail=detail)


_UNMATCHED_SENTENCE = (
    "Some cards in {where} match nothing and are not in Review yet, so nothing was sent. Match that batch again."
)
_NO_CARD_LIST_SENTENCE = (
    "Banchi could not read the TCGplayer file behind a batch on this list, so nothing was sent. Match that batch again."
)
_ONE_HEADER_SENTENCE = (
    "The games on this list come in files with different columns, so they cannot go in one send. "
    "Nothing was sent. Pick the batches of one game, then try again."
)


def _refuse_unheld(run_name, unheld, inventory, say) -> None:
    # A card the store does not hold has no section or card number to say, so its box's name stands once.
    places = list(dict.fromkeys(join.said_place(inventory, *key.split("/")) for key in unheld))
    more = f" and {len(places) - 5} more" if len(places) > 5 else ""
    named = f"({'; '.join(places[:5])}{more})"
    say(f"REFUSING to write: Run {run_name} lists cards the store does not hold {named}, so nothing was sent. Nothing was written.")
    _screen_says(say, f"A batch on this list names cards the store does not hold {named}, so nothing was sent.", detail=f"Run {run_name}")


def _recorded(snapshot, position: str) -> bool:
    """Whether a join has put this card's question on a queue. The note that a claim took its listing
    off is not the join's answer (`joined` on its mark says one is), so such a card waits for a join."""
    entry = snapshot.review.entries.get(position) or snapshot.parked.entries.get(position)
    return entry is not None and (
        entry.cleared_by_human
        or entry.reason != routing.CLAIM_CHANGED
        or bool((entry.claim_off or {}).get("joined"))
    )


def _join_press(run_dir, missing, snapshot) -> dict:
    """What a screen needs to offer Join Again on one run for the cards `missing`."""
    named = [join.said_place(snapshot.inventory, *key.split("/")) for key in missing[:5]]
    return {
        "run": run_dir.name,
        "places": named,
        # Every card's key, in the order of `places`: the join press asks what the next send does with each.
        "keys": list(missing),
        "more": len(missing) - len(named),
        "created_at": run_dir.manifest.get("created_at"),
    }


def unjoined_owed(run_dir, missing, snapshot) -> Tuple[str, dict]:
    """`(sentence, join)` for a send that a run's join is owed first: a game or a claim changed since the
    last one. It names each card, the run and the press."""
    press = _join_press(run_dir, missing, snapshot)
    named = press["places"]
    places = "; ".join(named)
    more = f"; and {len(missing) - 5} more" if len(missing) > 5 else ""
    # An entry on a card that `_recorded` turns down is a claim's own question: it waits in Review already.
    waiting = all(key in snapshot.review.entries or key in snapshot.parked.entries for key in missing)
    # A card that lost its listing to a claim is matched by the join, not left in Review.
    rematch = bool(resolve.claim_waiting(snapshot) & set(missing))
    if rematch and waiting:
        then = (
            "Each card named here waits in Review. Answer it there, or press Join Again on that run. "
            "That matches it by its claims as they are now, or leaves it in Review."
        )
    elif rematch:
        then = "Press Join Again on that run. That matches each card named here again, or puts it in Review."
    elif waiting:
        then = "Each card named here waits in Review. Answer it there, or press Join Again on that run so a send leaves it out."
    else:
        then = "Press Join Again on that run. That puts each card named here in Review, and a send leaves it out."
    return (
        f"Run {run_dir.name} has to be joined again for {places}{more}, so nothing was sent. {then}",
        {**press, "waiting": waiting, "rematch": rematch},
    )


def _refuse_unjoined(run_dir, missing, snapshot, say) -> None:
    sentence, owed = unjoined_owed(run_dir, missing, snapshot)
    _refused(say, sentence, join=owed)


def _close_claim_note(writable, key: str) -> None:
    """The card has a listing again, so Review no longer asks which one it is."""
    entry = writable.review.entries.get(key)
    if entry is not None and not entry.cleared_by_human and entry.reason == routing.CLAIM_CHANGED:
        del writable.review.entries[key]


def _report_withheld(withheld: List[dict], say) -> None:
    """The heading the review asked for: named by position, the way a D86 hold is, rather
    than folded into the ordinary "no room" count — this is not a room problem, it is a
    card this SKU's own evidence disagrees with."""
    if not withheld:
        return
    say("")
    say(f"disputed         {len(withheld)} card(s) withheld: the read disputes the matched "
        f"row (docs/specs/identity-follows-sku.md §4.1) — routed to review, nothing was "
        f"written for them")
    for item in withheld[:8]:
        say(f"                   {item['label']}  read {item['read_name']!r} vs "
            f"{item['sku']} {item['candidate']['name']!r}")
    if len(withheld) > 8:
        say(f"                   ... and {len(withheld) - 8} more")


def _state(inventory, key: str):
    """The card's state, or None when there is no record."""
    card = inventory.cards.get(key)
    return None if card is None else card.state


def _left(inventory, key: str) -> bool:
    """Whether the copy at `key` has sold or been retired (D26). No record is not left.

    A MOVED tombstone is not: its card still exists as the transplant, so it still counts once
    (the owner's ruling). `_stamp_*` leave its state alone instead."""
    return _state(inventory, key) in (master.SOLD, master.RETIRED)


def _tombstone(inventory, key: str) -> bool:
    return _state(inventory, key) == master.MOVED


def _pool_rooms(snapshot, matches_by_sku) -> Dict[str, int]:
    """SKU -> the copies this press may count as sent, on the store as it stands under the write
    lock (D147): the copies on hand less `copies_out` and the copies orders have bought. A copy
    that sold, was retired or moved between the plan and the write is off the pool here.

    `matches_by_sku` is SKU -> the match that sends it. A moved card is counted at its new
    position, where its record now is."""
    inventory = snapshot.inventory
    by_sku = resolve._cards_by_sku(inventory)
    down = snapshot.stood_down()
    # A BOUGHT COPY PULLED SINCE THE PLAN IS OFF THE POOL ALREADY, so the plan's count of bought
    # copies is never more than what orders still owe now.
    owed_now = resolve.bought_copies(
        inventory, snapshot.ledger, lambda _sku: None, skus=matches_by_sku, by_sku=by_sku
    )
    rooms = {}
    for sku, match in matches_by_sku.items():
        keys = []
        for position in match.uncommitted_positions:
            key = master.position_key(position.box, position.index)
            if _tombstone(inventory, key):
                key = inventory.cards.get(key).moved_to or key
            keys.append(key)
        here = sendguard.on_hand_keys(by_sku.get(sku, ()), inventory.cards, keys, sku) - down
        bought = min(match.bought, owed_now[sku].copies if sku in owed_now else 0)
        rooms[sku] = sendguard.unsent(match.copies_out, here, bought)
    return rooms


def _drop_departed(matches, inventory) -> List[str]:
    """Move every planned copy that has since left the shelf (sold or retired) out of the
    send, so `add_to_quantity` and the import file both lose it (D59, D26). Returns their keys.

    The plan is decided outside the store lock; a sale in the gap is invisible to it. A departed
    copy is filed as committed, the same set `resolve` puts a copy in that has left, so the
    rows, the count and the stamp loop all read the one answer."""
    gone: List[str] = []
    for match in matches:
        for position in list(match.uncommitted_positions):
            key = master.position_key(position.box, position.index)
            if _left(inventory, key):
                match.committed_positions.append(position)
                gone.append(key)
    return gone


def _report_file_ahead(ahead: Sequence[str], where, say) -> None:
    """A copy that left after the import file was written is still a row in it. A send never counts a copy it did not send (D26 (retired is a terminal card state), D59 (live count is per SKU)).

    The file is written before the store lock, so nothing un-writes the row. The store did not
    send the copy, so the file holds more than `pushed`: say so, loud, with the copies.
    `where` is the folder the file was written to. The JSON line is what the screen send reads
    (`server/send_routes.py:_write_and_send`), which refuses the press on it."""
    if not ahead:
        return
    import json

    say("")
    say(f"WARNING          the import file in {where} lists {len(ahead)} copy(ies) the store did not send "
        f"({', '.join(ahead[:8])}{f' ... and {len(ahead) - 8} more' if len(ahead) > 8 else ''}): "
        f"do not upload that file as is")
    say(json.dumps({"send_ahead": {"copies": list(ahead)}}))


def _report_unstamped(missed: List[str], say, skipped: Sequence[str] = (), moved: Sequence[str] = ()) -> None:
    """A copy `set_state` could not stamp (no record at its position) is named, never silent.
    So is a copy that left the shelf between the plan and the write: skipped, not sent."""
    def keys(names):
        return f"{', '.join(names[:8])}{f' ... and {len(names) - 8} more' if len(names) > 8 else ''}"

    if skipped:
        say("")
        say(f"skipped          {len(skipped)} copy(ies) left the box after the send was planned "
            f"and were not sent: {keys(list(skipped))}")
    if moved:
        say("")
        say(f"moved            {len(moved)} copy(ies) moved to another box after the send was planned; "
            f"each still counts once and its old place stays moved: {keys(list(moved))}")
    if not missed:
        return
    say("")
    say(f"unstamped        {len(missed)} copy(ies) could not be marked as sent: {keys(missed)}")


def _queue_withheld(writable, withheld: List[dict]) -> None:
    """Upsert one review entry per withheld position (§4.1's own routing), reusing
    `store/queues.py:Queue.upsert` exactly as `cli/cmd_join.py` does — the same primitive,
    called from a second place rather than copied. `cleared_by_human` positions are left
    alone by `upsert` itself, so a card a human already answered is never re-queued here
    either. A card whose question waits in Parked keeps it there, with this reason."""
    for item in withheld:
        writable.review.upsert(
            queues.QueueEntry(
                position=item["key"],
                box=item["box"],
                index=item["index"],
                label=item["label"],
                photo=item["photo"],
                read={"name": item["read_name"]},
                reason=routing.NAME_DISPUTED,
                candidates=[item["candidate"]],
            )
        )


def _cap_for(args):
    """The ceiling this send asked for, or `None` for no cap.

    ONE VOICE, AND IT IS THE FLAG (D7, amended 2026-09-08). There were three — `--cap`, then
    `policy.live_cap`, then none — and the middle one was a standing bound the operator had
    already retired, answering four on any store whose corpus had ever been saved. The policy
    key is deleted; `pipeline/corpus.py:parse` refuses a store that still holds one rather
    than ignoring it.

    THE FIGURE IS A CEILING ON COPIES LIVE, not a send quantity, and every leg of a merged
    send is bound by the same one — `pipeline/merge.py:_merged_cap` takes the tightest any
    leg names, which under one flag is that flag.
    """
    return decisions.parse_live_cap(getattr(args, "cap", None))


def _quantities_for(args) -> dict:
    """SKU -> the copies THIS SEND asked to list, from `--quantity SKU=N` (D7, amended
    2026-09-11 on the operator's ruling). Empty is the ordinary answer: every copy that can
    go, goes. A send quantity and not a ceiling — `_cap_for` is the ceiling — and it reaches
    every leg of a merged send through this one function for `_cap_for`'s reason."""
    return decisions.parse_send_quantities(getattr(args, "quantity", None))


def _say_quantities(quantities, matches, say) -> None:
    """Name what the send's own quantities did, per card, and what they could not.

    NAMED AND NOT COUNTED (D59's rule, applied to the operator's own figures): a card asked at
    5 that goes at 3 is the one line the operator is waiting for, and a SKU named that no run
    in the send holds is a typo that would otherwise vanish — the flag would be accepted, the
    file written, and nothing anywhere would say the figure reached no card.
    """
    if not quantities:
        return
    named = [m for sku, m in matches.items() if sku in quantities]
    say("")
    say(f"{'quantities':<16} {len(named)} SKU(s) at the figure this send asked for")
    for match in named:
        asked = quantities[match.sku]
        if match.asked_short:
            say(f"{'':<16} {match.sku} {match.name} — asked {asked}, only "
                f"{match.add_to_quantity} can go")
        elif asked == 0:
            say(f"{'':<16} {match.sku} {match.name} — asked 0, none sent")
        else:
            say(f"{'':<16} {match.sku} {match.name} — {match.add_to_quantity} of "
                f"{match.copies} on hand")
    missing = sorted(sku for sku in quantities if sku not in matches)
    if missing:
        say(f"{'':<16} {len(missing)} SKU(s) named that this send does not hold: "
            f"{', '.join(missing[:8])}{' ...' if len(missing) > 8 else ''}")


class GuardRefused(Exception):
    """The live export named for the double-send guard could not be read. Nothing is written."""


class SendClaimRefused(Exception):
    """Another press holds these SKUs, or moved them while this one was deciding.

    RAISED INSIDE THE STORE WRITE, so the transaction that would have counted the copies sent
    rolls back whole (D88) and nothing this press decided is recorded. D174's rule for a
    purchase, applied to a send: the check and the claim are one transaction.
    """

    def __init__(self, conflicts, stale):
        super().__init__("send claim refused")
        self.conflicts = conflicts
        self.stale = stale


def _listing_basis() -> dict:
    """SKU -> (pushed, staged, live) as this press's plan will read them. Taken BEFORE the resolve.

    THE PLAN IS DECIDED OUTSIDE THE STORE LOCK and written inside it, so a second press can
    finish deciding before the first has written. `cli/resolve.py:_copies_out` reads these
    three counts to decide what is out; if one moved between this read and the write, the plan is
    over copies another writer has already counted, and the write refuses rather than count them
    twice. This is D174's "recompute inside the transaction", reduced to the three figures the
    recompute would read.
    """
    listings = Store().read().inventory.listings
    return {sku: (int(e.pushed), int(e.staged), int(e.live)) for sku, e in listings.items()}


def _out(run_dir, name, args):
    """Where one import file goes: the press's own directory when it has one, else the run's."""
    own = getattr(args, "send_dir", None)
    return Path(own) / name if own else run_dir.path(name)


def _claim_or_refuse(writable, going, basis, args, priced=(), takes=()) -> None:
    """Check every live send claim and the plan's basis, then claim. One transaction.

    `going` is SKU -> the copies this press's file adds. Called at the top of the store write
    that counts them sent; raises `SendClaimRefused` to roll that write back.

    `priced` is the SKUs of this press's PRICE-ONLY rows. They are CHECKED against every live
    claim, so a price change never races a mark-down or a send still in flight over the same
    card, and CLAIMED AT 0 COPIES, so a mark-down never races them either (round 6, S3).
    """
    from store import sendclaims

    own = getattr(args, "send_claim", None)
    # A TAKE-OFF IS CLAIMED AT 0 COPIES, as a price-only row is, and its SKU's counts are
    # checked for a move since the plan was read.
    priced = list(priced) + list(takes)
    conflicts = writable.send_claims.overlap(set(going) | set(priced), excluding=own)
    stale = []
    for sku in sorted(set(going) | set(takes)):
        entry = writable.inventory.listings.get(sku)
        now = (int(entry.pushed), int(entry.staged), int(entry.live)) if entry is not None else (0, 0, 0)
        if now != basis.get(sku, (0, 0, 0)):
            stale.append(sku)
    if conflicts or stale:
        raise SendClaimRefused(conflicts, stale)
    # A PRESS THAT WRITES NO ROW CLAIMS NOTHING (the round-2 review, F5). An empty claim holds
    # no card, and nothing would ever release it: the press that wrote it has no file to send.
    # A PRICE-ONLY ROW IS CLAIMED AT 0 COPIES (round 6, S3): an unconfirmed price change holds
    # its card out of a mark-down, as a mark-down's claim holds it out of a send.
    held = dict(going)
    for sku in priced:
        held.setdefault(sku, 0)
    if own and held:
        writable.send_claims.claim(
            own,
            sendclaims.KIND_LISTING,
            held,
            pid=getattr(args, "claim_holder", None),
        )


def _say_claim_refusal(refusal, args, say) -> None:
    """Name the refusal, then print its one JSON line for `server/send_routes.py` to read."""
    import json

    say("")
    for claim, shared in refusal.conflicts:
        say(
            f"REFUSING: the send {claim.stamp} (started {claim.started_at}) is already sending "
            f"{len(shared)} of these card(s): {', '.join(shared[:6])}"
        )
    if refusal.stale:
        say(
            f"REFUSING: the listing counts of {len(refusal.stale)} of these card(s) moved while this "
            f"one was deciding: {', '.join(refusal.stale[:6])}. Press again to send what is left."
        )
    if not getattr(args, "send_dir", None):
        say("The file written above was NOT counted as sent. Do not upload it.")
    say("Nothing was counted as sent.")
    say(
        json.dumps(
            {
                "send_claim": {
                    "conflicts": [
                        {"stamp": claim.stamp, "started_at": claim.started_at, "skus": shared}
                        for claim, shared in refusal.conflicts
                    ],
                    "stale": list(refusal.stale),
                }
            },
            sort_keys=True,
        )
    )


def _live_guard(args):
    """The live export this send was guarded by, read once: `(name, SKU -> live copies, when it
    was read)`, or None when the press named no guard (`--live-guard`).

    A FILE THAT CANNOT BE READ IS A REFUSAL, NEVER NO GUARD. A guard that failed open on a bad
    file is the dry-run block-list this repo has already paid for once.
    """
    path = getattr(args, "live_guard", None)
    if not path:
        return None
    target = Path(path)
    try:
        export = tcgcsv.read_export(target)
        live = sendguard.live_by_sku(export.rows, export.header)
        as_of = str(runs.describe_source(target)["mtime"])
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        raise GuardRefused(f"the live export {target.name} could not be read: {exc}") from None
    return target.name, live, as_of


def _apply_guard(guard, matches_by_sku, inventory, ledger, down):
    """Bound every matched SKU by the guard's room. Returns what `_say_guard` reads, or None.

    `down` is the stood-down cards (D37): no send carries one, so none is a copy this ceiling counts.
    `matches_by_sku` is SKU -> every match that sends it (one on the single-run path, one per
    leg on the merged path). The room is computed ONCE over the union of their positions, and
    every leg is bounded by it, so the merged plan's `min` over legs is the union's room and
    never one leg's share of it.

    IT WRITES `asked`, THE SEND QUANTITY `--quantity` ALREADY SETS, AND ONLY EVER LOWERS IT.
    That is the existing primitive for "fewer copies of this card this press"
    (`pipeline/join.py:SkuMatch.add_to_quantity`), so the file and `pushed` below read the
    trimmed figure with no second code path.
    """
    if guard is None:
        return None
    name, live, as_of = guard
    # AS OF THE EXPORT'S OWN TIME: it is the reading this room is measured against.
    owed = resolve.bought_copies(inventory, ledger, lambda _sku: as_of, skus=matches_by_sku) if matches_by_sku else {}
    rooms = {}
    held = {}
    bought = {}
    for sku, matches in matches_by_sku.items():
        keys = sorted(
            {
                master.position_key(position.box, position.index)
                for match in matches
                for position in match.positions
            }
        )
        held[sku] = len(sendguard.on_hand_keys(inventory.copies_on_hand(sku), inventory.cards, keys, sku) - down)
        bought[sku] = owed[sku].copies if sku in owed else 0
        rooms[sku] = sendguard.room(live.get(sku, 0), held[sku], bought[sku])
        for match in matches:
            # THE GUARD'S READING NO LONGER FEEDS THE CAP (D7, the owner's ruling of
            # 2026-09-27). It used to raise `SkuMatch.guard_live`, so `--cap` counted it as a
            # floor on `copies_out` — a second reading the cap could be spent against, and
            # the overshoot is what that cost: a copy the store's own reading and the guard's both
            # counted was maxed rather than summed, so it could overshoot the cap by the
            # pending count. `--cap` now refuses a pending card outright
            # (`SkuMatch._cap_pending`) instead. THIS TRIM IS THE ONE JOB THE GUARD KEEPS: an
            # on-hand ceiling, `sendguard.room`, applied to `asked` exactly as before.
            if match.asked is None or match.asked > rooms[sku]:
                match.asked = rooms[sku]
                # GUARD-ZERO WORDING (D7): a zero the GUARD wrote is not a zero the operator
                # typed, and `nothing_to_add` needs to tell them apart rather than reading
                # every zero as "this send asked for none of this card".
                if rooms[sku] == 0:
                    match.guard_trimmed = True
                    match.guard_bought = bool(bought[sku] and sendguard.room(live.get(sku, 0), held[sku]))
    return {"name": name, "live": live, "held": held, "rooms": rooms, "bought": bought}


def _say_guard(applied, would_by_sku, names, say) -> set:
    """Name what the guard trimmed, then print its one JSON line for the route to read.

    `would_by_sku` is what each SKU would have added WITHOUT the guard: the send's own room,
    bounded by any quantity the operator typed. NAMED PER SKU (D59): a trimmed copy is the one
    line the operator is waiting for, and a trim nobody named is a silent drop.
    """
    if applied is None:
        return set()
    import json

    trimmed = sendguard.trims(
        applied["live"], would_by_sku, applied["rooms"], applied["held"], names, applied["bought"]
    )
    say("")
    say(f"{'live guard':<16} {len(would_by_sku)} SKU(s) checked against {applied['name']}")
    for trim in trimmed[:8]:
        say(
            f"{'':<16} {trim.sku} {trim.name} — TCGplayer holds {trim.live} of "
            f"{trim.on_hand} on hand{f', orders have bought {trim.bought}' if trim.bought else ''}; "
            f"{trim.would} would have gone, {trim.goes} goes"
        )
    if len(trimmed) > 8:
        say(f"{'':<16} ...and {len(trimmed) - 8} more")
    if not trimmed:
        say(f"{'':<16} nothing trimmed")
    say(json.dumps(sendguard.report(applied["name"], len(would_by_sku), trimmed), sort_keys=True))
    # THE CARDS THE GUARD TRIMMED TO NOTHING, so an empty send names them as trims (R6-3).
    return {trim.sku for trim in trimmed if trim.goes == 0}


class PriceRefused(Exception):
    """A named price or a take-off this press cannot honour.

    `str` is the console's words. `sentence` is what the screen says in the open: which card, why, and what
    to do next. `detail` is what it keeps behind "What the server said": an error's own words, or a SKU
    with no card name."""

    def __init__(self, console: str, sentence: str, detail: str = ""):
        super().__init__(console)
        self.sentence = sentence
        self.detail = detail


def _card_said(name, sku) -> Tuple[str, str]:
    """`(who, detail)`: a card by its name and SKU, or "One card" with the SKU kept for the fold."""
    if name and name != sku:
        return f"{name} ({sku})", ""
    return "One card on this list", f"SKU {sku}"


def _unread_live_prices(exc) -> PriceRefused:
    return PriceRefused(
        f"the live export's prices could not be read: {exc}",
        "Banchi could not read the prices TCGplayer shows now, so nothing was sent. Try again.",
        str(exc),
    )


#: Each refused price (`sendguard.PriceNote.why`), as the screen says it after the card's name, with its next step.
_UNSENDABLE = {
    sendguard.REFUSED_NOT_SAVED: "the price saved for it is not the {price} on this list. Reload the list and check its price.",
    sendguard.REFUSED_BELOW_FLOOR: "{price} is under your floor of {floor}. Type a price of {floor} or more.",
    sendguard.REFUSED_NOT_IN_SEND: "this send does not price that card. Reload the list.",
    sendguard.REFUSED_LIVE_MOVED: "TCGplayer shows another price now. Reload the list.",
    sendguard.REFUSED_MOVE_UNNAMED: "its live copies would move to {price}, and this list did not show that. Reload the list.",
    sendguard.REFUSED_MOVE_COUNT: "TCGplayer holds another number of live copies than this list counted. Reload the list.",
}


def _unsendable(refused, floor) -> PriceRefused:
    """The named prices `sendguard` refused: the first three cards, each with its reason and next step."""
    said, unnamed = [], []
    for note in refused[:3]:
        who, sku = _card_said(note.name, note.sku)
        if sku:
            unnamed.append(sku)
        price = pricing.money(note.price) if note.price else "its price"
        said.append(f"{who}: {_UNSENDABLE[note.why].format(price=price, floor=pricing.money(floor))}")
    more = len(refused) - 3
    if more > 0:
        said.append(f"{more} more {'card cannot' if more == 1 else 'cards cannot'} go as listed either.")
    return PriceRefused(
        "a price the button named cannot be sent as it stands: "
        + ", ".join(f"{note.sku} ({note.why})" for note in refused),
        f"{' '.join(said)} Then try again.",
        ", ".join(unnamed),
    )


def _named_prices(path) -> tuple:
    """`(prices, moves, suggested)` off the `--reprice-live` file. `prices` is SKU -> (price, the
    live price the screen showed); `moves` is SKU -> (the price the button said live copies move
    to, their count, the live price the screen showed); `suggested` is the set of SKUs whose
    price is a kept suggestion (`"source": "suggested"`).

    THE SCREEN'S OWN LIST (round 6, B1 and B2): the SKUs the owner typed a price for on the
    worklist, the price the button counted, and the live price the screen drew beside it. Since
    round 7 it also names every live copy a listing row moves (the owner's ruling, R6-3). A
    plain list is the round-6 shape: prices, and no move named. A file that is not that shape
    is a refusal, never an empty list.
    """
    import json

    try:
        said = json.loads(Path(path).read_text(encoding="utf-8"))
        if isinstance(said, list):
            said = {"prices": said, "moves": []}
        skus = [str(row["sku"]) for row in said.get("prices") or []]
        if len(set(skus)) != len(skus):
            raise PriceRefused(
                "the named prices name a card twice; each card gets one price",
                "This list names one card's price twice, so nothing was sent. Reload the list, then try again.",
                ", ".join(f"SKU {sku}" for sku, times in Counter(skus).items() if times > 1),
            )
        prices = {
            str(row["sku"]): (str(row["price"]), None if row.get("was") in (None, "") else str(row["was"]))
            for row in said.get("prices") or []
        }
        moves = {
            str(row["sku"]): (
                str(row["price"]),
                None if row.get("copies") in (None, "") else int(row["copies"]),
                None if row.get("was") in (None, "") else str(row["was"]),
            )
            for row in said.get("moves") or []
        }
        suggested = {
            str(row["sku"]) for row in said.get("prices") or [] if row.get("source") == postings.SUGGESTED
        }
        return prices, moves, suggested
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise PriceRefused(
            f"the named prices could not be read: {exc}",
            "Banchi could not read the prices on this list, so nothing was sent. Reload the list, then try again.",
            str(exc),
        ) from None


def _screen_prices(args, say) -> "corpus.Corpus":
    """The price file this press prices from. `--typed-prices` is the digest of what the screen showed
    (`corpus.typed_digest`): a price or a setting saved since is one it never showed, so this very read refuses."""
    book = corpus.Corpus.read()
    shown = getattr(args, "typed_prices", None)
    if shown and corpus.typed_digest(book) != shown:
        import json

        say(json.dumps({"send_moved": {}}))
        raise PriceRefused(
            "the prices were saved after the screen read them",
            "Your saved prices changed after this list was read, so nothing was sent. Reload the list, then try again.",
        )
    return book


def _priced_corpus(args, say) -> "corpus.Corpus":
    """The corpus this press prices its runs from. Each kept suggestion the press names is its card's
    price (D273), in memory only: nothing here writes it, and the send saves it once it is live. A held
    card keeps its hold."""
    book = _screen_prices(args, say)
    if getattr(args, "reprice_live", None):
        named, _told, kept = _named_prices(args.reprice_live)
        for sku in kept:
            if not (sku in book.answers and book.answers[sku].is_hold):
                book.answers[sku] = corpus.Answer(value=named[sku][0])
    return book


def _price_changes(args, guarded, candidates, going, floor, say, no_run=False, left_out=None, headers=None):
    """`(changes, left, moves)`: the price-only rows this press writes, the named prices it
    leaves out, and the live copies its listing rows move, or empties when it asked for none
    (`--reprice-live`).

    `candidates` is SKU -> (name, the plan's price) for every SKU this press prices and adds
    NO copy of, and `going` the same for every SKU it adds a copy of. A listing row that would
    move live copies the button did not name refuses the press (`sendguard.live_moves`, the
    owner's ruling of round 7). ONLY A SKU THE SCREEN NAMED CAN BECOME
    A ROW (`pipeline/sendguard.py:price_changes`). The live figures come off the same export
    the double-send guard read, so the two halves of one press never disagree about what
    TCGplayer holds. A refusal prints its JSON line first, so the route can name each card. A
    card whose live price is no longer the one the screen showed is not a refusal: it is LEFT OUT
    (`live_moved`), the rest goes, and every empty exit names it (`_say_prices`).

    `left_out` is SKU -> the note for each LISTING row `_leave_out_moved` already took out of the
    press (`going` no longer holds it). It is named with the rest, and a price the button named
    for it is still left as `adds_copies`, as it was when the row went.

    `headers` is game -> the columns of each file the send's runs write. A price filed from the
    live export's own row that has no file to ride in is LEFT OUT and the rest goes: `no_file` where its
    columns differ (one header serves every such card, so a column change at TCGplayer reaches all of
    them at once), `no_game` where Banchi files no game for its Product Line.
    """
    if not getattr(args, "reprice_live", None):
        return [], [], []
    if guarded is None:
        raise PriceRefused(
            "--reprice-live needs --live-guard: a price change is only ever measured against "
            "what TCGplayer holds right now",
            "Banchi did not read what is live at TCGplayer, so no price could be checked and nothing was sent. "
            "Try again.",
        )
    named, told, kept = _named_prices(args.reprice_live)
    try:
        export = tcgcsv.read_export(Path(args.live_guard))
        prices = sendguard.live_prices(export.rows)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        raise _unread_live_prices(exc) from None
    # A KEPT SUGGESTION IS A PRICE FOR A LISTING THIS PRESS MAY HOLD NO RUN ROW FOR, so it is
    # judged and filed on TCGplayer's own row, never on a plan row. The store holds its price only
    # once it is live, so the candidate price is the named one. A SKU TCGplayer does not list stays out of
    # `candidates` and is refused `not_in_send`.
    live_rows = {tcgcsv.sku_cell(row): row for row in export.rows}
    # SO IS A TYPED PRICE ON A LISTING THIS PRESS HAS NO PLAN ROW FOR (no run, or a card outside the runs named): it is
    # judged on the live row, and still posts as a typed price.
    suggested = {
        sku: live_rows[sku]
        for sku in named
        if sku in live_rows and sku not in going and (no_run or sku in kept or sku not in candidates)
    }
    candidates = dict(candidates)
    for sku, row in suggested.items():
        candidates[sku] = (row.get(tcgcsv.NAME_COLUMN), named[sku][0])
    changes, left, refused = sendguard.price_changes(
        named, candidates, guarded["live"], prices, floor, set(going) | set(left_out or ()), suggested, kept,
        leave_live_moved=True,
    )
    moves, moved_listing, unnamed = sendguard.live_moves(
        going, told, guarded["live"], prices, floor, leave_live_moved=True
    )
    unfiled = {
        change.sku: why
        for change in changes
        if change.row is not None and (why := _no_file(change.row, headers or {}, no_run))
    }
    left = list(left) + [
        sendguard.PriceNote(change.sku, change.name, unfiled[change.sku], price=change.price, live=change.was)
        for change in changes
        if change.sku in unfiled
    ]
    changes = [change for change in changes if change.sku not in unfiled]
    left = list(left) + list(moved_listing) + list((left_out or {}).values())
    refused = list(refused) + list(unnamed)
    if refused:
        import json

        say(json.dumps(sendguard.price_report([], left, refused), sort_keys=True))
        raise _unsendable(refused, floor)
    return changes, left, moves


def _leave_out_moved(args, guarded, going, floor, matches_by_sku) -> dict:
    """SKU -> the `live_moved` note for each LISTING row left out of this press, or `{}`.

    A listing row writes Banchi's price over the one TCGplayer shows, so a card whose live price
    is no longer the one the screen showed (a hand edit at TCGplayer) is left out and named, and
    the rest goes. The rule is `sendguard.live_moves`; this only reads the press's inputs and
    takes the card's copies out of the press the way the double-send guard does: `asked` goes
    to 0 on every match that sends the SKU (`matches_by_sku`: SKU -> its matches), before any
    row, claim or count reads it. Callers run it after the guard and before the guard is said.
    """
    if not getattr(args, "reprice_live", None) or guarded is None:
        return {}
    _named, told, _kept = _named_prices(args.reprice_live)
    try:
        prices = sendguard.live_prices(tcgcsv.read_export(Path(args.live_guard)).rows)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        raise _unread_live_prices(exc) from None
    _moves, left, _refused = sendguard.live_moves(
        going, told, guarded["live"], prices, floor, leave_live_moved=True
    )
    for note in left:
        for match in matches_by_sku.get(note.sku, ()):
            match.asked = 0
            match.live_moved = True
    return {note.sku: note for note in left}


def _say_prices(changes, left, moves, args, say) -> None:
    """Name every price-only row, every named price left out and every live copy a listing row
    moves, then print the one JSON line the route reads."""
    if not getattr(args, "reprice_live", None):
        return
    import json

    say("")
    say(f"{'price changes':<16} {len(changes)} card(s) already live, Add to Quantity 0")
    for change in changes[:8]:
        was = pricing.money(change.was) if change.was is not None else "no price"
        say(f"{'':<16} {change.sku} {change.name} — {was} to {pricing.money(change.price)}")
    if len(changes) > 8:
        say(f"{'':<16} ...and {len(changes) - 8} more")
    for note in left[:8]:
        say(f"{'':<16} left out: {note.sku} {note.name} — {note.why}")
    for move in moves[:8]:
        was = pricing.money(move.was) if move.was is not None else "no price"
        say(f"{'':<16} moves: {move.copies} live {move.sku} {move.name} — {was} to {pricing.money(move.price)}")
    say(json.dumps(sendguard.price_report(changes, left, (), moves), sort_keys=True))


def _record_prices(writable, changes, run) -> None:
    """D243: a price that reached a file is a posting, and `replaced` is the live price it
    moves. Inside the store write that commits the press, so a refused press posts nothing."""
    for change in changes:
        writable.postings.record(
            sku=change.sku, price=change.price, source=change.source, run=run, replaced=change.was
        )


def _price_row(match, price):
    """One price-only row: the catalogue's own row, Add to Quantity 0, the plan's price."""
    return tcgcsv.set_writable(match.row, add_to_quantity=0, marketplace_price=price)


class _Take:
    """One held SKU's take-off row: shaped like `merge.MergedSku`, so `merge.import_rows` and the
    merged path's file split carry it with no second writer. `match` is itself, a bare row and a
    negative `add_to_quantity` (D100, the owner's ruling: a hold takes live copies off)."""

    sub_threshold = False

    def __init__(self, sku, name, game, price, count, row):
        self.sku, self.name, self.game, self.price = sku, name, game, price
        self.count, self.row, self.add_to_quantity = count, row, -count

    @property
    def match(self):
        return self


def _sold_since(inventory, sku, as_of) -> int:
    """Copies of `sku` marked sold after `as_of`: the read still shows them live."""
    return sum(1 for at in inventory.sale_stamps(sku) if master.newer_stamp(at, as_of) is True)


#: HOW OLD A LIVE READ MAY BE AND STILL SIZE A TAKE-OFF. A size is a count of copies live right
#: now, so the read is seconds-to-minutes old, never the day a mark-down's prices may rest on.
TAKE_READ_FRESH_S = 60 * 60


def _read_is_fresh(path) -> bool:
    import time

    try:
        return time.time() - Path(path).stat().st_mtime <= TAKE_READ_FRESH_S
    except OSError:
        return False


def _takeoffs(resolved_list, withheld, inventory, args):
    """`(takes, blocked, notes)`: the SKUs whose live copies this press takes off TCGplayer.

    WITH `--take-down`, a SKU not held with more than `--cap` N copies live also gets a row, down to N,
    never further. It needs the fresh read. A SKU whose price or live copies the press names
    (`--reprice-live`) is left for a later press: one row per SKU.

    THE OWNER'S RULING (D100's open question), AS REVIEWED: a SKU the owner holds (`bullish`,
    `keeping`, `next_batch`) gets ONE row, `Add to Quantity` minus the live quantity a FRESH
    live read (`--live-guard`, at most `TAKE_READ_FRESH_S` old) shows for it, less the copies
    sold since that read. The store's `pushed` and `live` never size it, and nothing in the
    store moves at write time. A held SKU the read does not name takes off 0. EVERY HELD SKU
    IN THE STORE comes off, whatever this press sends: one in none of its runs, of another
    game, or in a press with no run at all is taken off on the live read's own row, filed under
    that row's own game. A live row the file cannot carry, or one with no price to write, refuses the
    press, naming every such card.

    AT MOST ONE TAKE-OFF IS OUTSTANDING PER SKU (`--take-outstanding`, the press's list): such a
    SKU gets no row and `notes` names it. `blocked` names a held SKU Banchi sent copies of when
    there is no fresh read: refused, nothing written. `notes` also names a held SKU in this
    send with no fresh read and nothing sent, so it is never skipped in silence.
    """
    guard = _live_guard(args)
    read = guard[1] if guard else {}
    as_of = None
    fresh = False
    rows_by_sku = {}
    live_price = {}
    if guard:
        as_of = str(runs.describe_source(Path(args.live_guard))["mtime"])
        fresh = _read_is_fresh(args.live_guard)
    if fresh:
        export = tcgcsv.read_export(Path(args.live_guard))
        rows_by_sku = {tcgcsv.sku_cell(row): row for row in export.rows}
        live_price = sendguard.live_prices(export.rows)
    outstanding = {sku for sku in (getattr(args, "take_outstanding", None) or "").split(",") if sku}
    trim = _take_down_to(args)
    if trim is not None and not fresh:
        raise PriceRefused(
            "--take-down needs a --live-guard read made in the last hour",
            "Banchi has no fresh read of what is live at TCGplayer, so nothing was sent. Try again.",
        )
    named = set()
    if trim is not None and getattr(args, "reprice_live", None):
        prices, moves, _suggested = _named_prices(args.reprice_live)
        named = set(prices) | set(moves)
    held = {sku for sku, hold in withheld.items() if hold.reason in decisions.WITHHOLD_REASONS}
    over = set()
    if trim is not None:
        over = {sku for sku, n in read.items() if int(n) > trim} - held - named
    found = {}
    headers = {}
    for resolved in resolved_list:
        for game_join in resolved.joins.values():
            headers[game_join.game] = game_join.catalog.header
            for sku, match in game_join.report.matches.items():
                found.setdefault(sku, (game_join.game, match))
    takes: Dict[str, _Take] = {}
    unfiled: List[Tuple[str, str, str, List[str]]] = []
    unpriced: List[Tuple[str, str]] = []
    blocked: List[Tuple[str, str]] = []
    notes: List[Tuple[str, str, str]] = []
    for sku in sorted(held | over):
        keep = 0 if sku in held else trim
        game, match = found.get(sku, (None, None))
        name = match.name if match is not None else (rows_by_sku.get(sku) or {}).get(tcgcsv.NAME_COLUMN) or sku
        if sku in outstanding:
            notes.append(("outstanding", sku, name))
            continue
        if not fresh:
            listing = inventory.listings.get(sku)
            if listing is not None and int(listing.pushed) > 0:
                blocked.append((sku, name))
            else:
                notes.append(("unread", sku, name))
            continue
        count = max(0, int(read.get(sku, 0))) - _sold_since(inventory, sku, as_of) - keep
        if count <= 0:
            continue
        row = match.row if match is not None else rows_by_sku.get(sku)
        if row is None:
            continue
        if game is None:
            # A SKU IN NO SELECTED RUN FILES UNDER ITS OWN GAME, read off its row's Product Line.
            game = games.game_for_product_line(row.get("Product Line"))
            if game is None:
                notes.append(("ungamed_over" if keep else "ungamed", sku, name))
                continue
        odd = _odd_columns(row, game, headers) if match is None else None
        price_shown = live_price.get(sku) or row.get(tcgcsv.PRICE_COLUMN)
        if keep and (odd or not price_shown):
            # NEVER A GUESSED PRICE OR FILE: the press is refused, since the screen counted this card.
            raise PriceRefused(
                f"{name} ({sku}) has more than {keep} live and its take-off row cannot be written",
                f"{name} cannot be taken down to {keep}, so nothing was sent. Untick Also take listed copies down, "
                "then take its copies off at TCGplayer.",
            )
        if odd:
            unfiled.append((sku, name, game, odd))
            continue
        # THE PRICE IS THE ONE TCGPLAYER ALREADY SHOWS, so the row moves nothing but the
        # quantity: the live export's, else the catalogue row's own, else the join's.
        price = live_price.get(sku) or row.get(tcgcsv.PRICE_COLUMN) or (match.list_price if match else None)
        if not price:
            unpriced.append((sku, name))
            continue
        takes[sku] = _Take(sku, name, game, price, count, row)
        takes[sku].trimmed = bool(keep)
    if unfiled:
        raise _take_off_unfiled(unfiled)
    if unpriced:
        raise _take_off_unpriced(unpriced)
    return takes, blocked, notes


def _take_down_to(args) -> Optional[int]:
    """The live count `--take-down` takes listed copies down to (`--cap` N), or None where not asked."""
    if not getattr(args, "take_down", False):
        return None
    cap = _cap_for(args)
    if cap is None:
        raise PriceRefused(
            "--take-down needs --cap N",
            "Taking listed copies down needs a number to stop at, so nothing was sent. Type one, then try again.",
        )
    return cap


def _take_off_unpriced(cards) -> PriceRefused:
    """Every held card that is live with no price to write its row with, as `(sku, name)`, in one
    refusal. It refuses the press: a held card left behind would stay for sale."""
    console = "; ".join(
        f"{name} ({sku}) is on TCGplayer with no price, so its take-off has no price to be written with"
        for sku, name in cards
    )
    if len(cards) == 1:
        sku, name = cards[0]
        who, detail = _card_said(name, sku)
        return PriceRefused(
            console,
            f"{who} is on TCGplayer with no price, so its copies cannot be taken off and nothing was sent. "
            "Take its copies off at TCGplayer, then try again.",
            detail,
        )
    return PriceRefused(
        console,
        f"{len(cards)} cards you keep off TCGplayer are still for sale there with no price, so their copies cannot "
        "be taken off and nothing was sent. Take their copies off at TCGplayer, then try again.",
        "; ".join(name for _sku, name in cards),
    )


def _take_off_unfiled(cards) -> PriceRefused:
    """Every held card whose live row has no file to ride in, as `(sku, name, game, columns)`, in one
    refusal. It refuses the press: a held card left behind would stay for sale."""
    columns = ", ".join(sorted({column for *_, odd in cards for column in odd}))
    console = "; ".join(
        f"{name} ({sku}) is on TCGplayer with different columns than the export its {game} file is written with "
        f"({', '.join(odd)}), so its take-off has no file to ride in"
        for sku, name, game, odd in cards
    )
    if len(cards) == 1:
        sku, name, game, _odd = cards[0]
        who, detail = _card_said(name, sku)
        return PriceRefused(
            console,
            f"{who}, which you keep off TCGplayer, is still for sale there with different columns ({columns}) from "
            f"the file Banchi writes {games.get(game)['display']} cards with, so its copies cannot be taken off and "
            "nothing was sent. "
            "Take its copies off at TCGplayer, then try again.",
            detail,
        )
    names = [name for _sku, name, _game, _odd in cards]
    shown = "; ".join(names[:5]) + (f" and {len(names) - 5} more" if len(names) > 5 else "")
    return PriceRefused(
        console,
        f"{len(cards)} cards you keep off TCGplayer are still for sale there, with different columns ({columns}) "
        f"from the file Banchi writes, so their copies cannot be taken off and nothing was sent ({shown}). "
        "Take their copies off at TCGplayer, then try again.",
        "; ".join(names),
    )


def _say_take_notes(notes, say) -> None:
    """Name every held SKU left without a take-off row, and print the JSON line the route reads."""
    if not notes:
        return
    import json

    if len(notes) > 8:
        say(f"...and {len(notes) - 8} more held cards with no take-off")
    for kind, sku, name in notes[:8]:
        if kind == "outstanding":
            say(f"{name} ({sku}) already has a take-off outstanding, so no second one is written.")
        elif kind == "ungamed_over":
            say(f"{name} ({sku}) has more live than asked, and its Product Line is no game Banchi files, so nothing is taken off it.")
        elif kind == "ungamed":
            say(f"{name} ({sku}) is held and live, and its Product Line is no game Banchi files, so nothing is taken off it.")
        else:
            say(f"{name} ({sku}) is held and there is no fresh live read, so nothing is taken off it.")
    say(json.dumps({"send_outstanding": {s: n for k, s, n in notes if k == "outstanding"}}, sort_keys=True))


def _refuse_no_read(blocked, say) -> int:
    for sku, name in blocked[:8]:
        say(f"{name} ({sku}) has copies sent and is held, and there is no fresh live read "
            "to say how many are live. Read live first.")
    say("REFUSING to write. Nothing was written.")
    if len(blocked) == 1:
        sku, name = blocked[0]
        who, detail = _card_said(name, sku)
        held = f"{who} is kept off TCGplayer and has copies sent"
    else:
        held = f"{len(blocked)} cards you keep off TCGplayer have copies sent"
        detail = "; ".join(name for _sku, name in blocked)
    _screen_says(
        say,
        f"{held}, and there is no fresh read of what is live at TCGplayer, so nothing was sent. Try again.",
        detail,
    )
    return 1


def _say_takeoffs(takes, say) -> None:
    """Name the copies coming off, then print the one JSON line the route reads."""
    if not takes:
        return
    import json

    total = sum(t.count for t in takes.values())
    say("")
    say(f"{'take off':<16} the file takes {total} {'copy' if total == 1 else 'copies'} off TCGplayer "
        "(Add to Quantity below 0)")
    for take in list(takes.values())[:8]:
        say(f"{'':<16} {take.sku} {take.name} — minus {take.count}")
    say(json.dumps({"send_takeoff": {t.sku: t.count for t in takes.values()}}, sort_keys=True))
    if down := {t.sku: t.count for t in takes.values() if t.trimmed}:
        say(json.dumps({"send_takedown": down}, sort_keys=True))


def _keep_listed(changes, sub_skus, args, say):
    """`--listed-only` drops the sub-threshold rows, price-only rows too, and names them."""
    if not args.listed_only:
        return list(changes)
    left = [change for change in changes if change.sku in sub_skus]
    if left:
        say(f"{'price changes':<16} {len(left)} under the cut-off left for a later emit "
            "— --listed-only")
    return [change for change in changes if change.sku not in sub_skus]


def _zero_rows_single(resolved, priced, changes, args, say):
    """The single-run path's price-only rows, per game and bucket: `(by_game, kept changes)`.

    `by_game` is game -> {"listed": rows, "sub": rows}. The bucket is the SKU's own, read off the
    same report the listing rows are partitioned by, so `--split-threshold` files a price-only
    row beside the listing rows of its own bucket.
    """
    below = {
        sku for game_join in resolved.joins.values() for sku in game_join.report.below_threshold.skus
    }
    changes = _keep_listed(changes, below, args, say)
    # A KEPT SUGGESTION IS FILED FROM THE LIVE ROW (`_suggested_rows`), never from the run's.
    wanted = {change.sku for change in changes if change.row is None}
    by_game = {}
    for game_join in resolved.joins.values():
        game = game_join.game
        rows = {"listed": [], "sub": []}
        for sku, match in game_join.report.matches.items():
            if sku in wanted and sku in priced[game]:
                rows["sub" if sku in below else "listed"].append(_price_row(match, priced[game][sku]))
        by_game[game] = rows
    for row in _suggested_rows(changes):
        # A GAME NO RUN OF THIS SEND FILES gets a bucket of its own, written with `_orphan_join`'s header.
        by_game.setdefault(row.game, {"listed": [], "sub": []})["listed"] += merge.import_rows([row])
    return by_game, changes


#: What writes a row in a send with no join at all, which a run has when every card of it is closed on
#: Review or gone. Only the header is read, and it is the one a send of no run writes.
_NO_JOIN = SimpleNamespace(catalog=SimpleNamespace(header=tcgcsv.CANONICAL_HEADER))


def _orphan_join(resolved):
    """The join whose header and catalog write a price-only or take-off row for a game no run of the send
    holds. TCGplayer's import header is one for every game (`tcgcsv.CANONICAL_HEADER`), and
    `_merged_targets` still compares headers, so any sent game's join will do, and `_NO_JOIN` with none."""
    return next(iter(resolved.joins.values()), _NO_JOIN)


def _suggested_rows(changes) -> list:
    """The kept suggestions' price-only rows, shaped as `_Take` is, filed under the game of the
    live row's Product Line. `_price_changes` has already left out a row with no file (`_no_file`).

    A GAME NO RUN OF THIS SEND FILES STILL GETS ITS ROWS: the row is the live export's own and
    the import header is shared, so the callers file it under its own game (`_orphan_join`).
    """
    return [
        _Take(change.sku, change.name, games.game_for_product_line(change.row.get("Product Line")),
              change.price, 0, change.row)
        for change in changes
        if change.row is not None
    ]


def _odd_columns(row, game, headers) -> List[str]:
    """The columns a live export's own row and the file it would ride in do not share, or none.

    TCGplayer's columns are one for every game, and a game no run of the send holds is written
    with a sent game's header (`_orphan_join`). With no run the file takes the canonical header.
    """
    target = headers.get(game) or next(iter(headers.values()), tcgcsv.CANONICAL_HEADER)
    return sorted(set(row) ^ set(target))


def _no_file(row, headers, no_run) -> Optional[str]:
    """Why a price filed from the live export's own row has no file to ride in, as its `sendguard` reason, or
    None where it has one. A send of runs files each row under its game, so a Product Line Banchi does not
    file has none."""
    game = games.game_for_product_line(row.get("Product Line"))
    if game is None and not no_run:
        return sendguard.LEFT_NO_GAME
    return sendguard.LEFT_NO_FILE if _odd_columns(row, game, headers) else None


def _would(match, typed) -> int:
    """What one match adds with the operator's own figure applied and no guard.

    `match.room` NO LONGER READS THE GUARD AT ALL (D7, the owner's ruling of 2026-09-27), so
    it already is the room without the guard's reading — there is no second, guarded room to
    tell it apart from any more. `typed` and not `match.asked` because `_apply_guard` has
    already trimmed `asked` by the time this runs, and re-reading it here would measure the
    guard's own trim against itself, the defect this function exists to avoid (the lane-end
    review of send-fixes)."""
    room = match.room
    asked = typed.get(match.sku)
    return room if asked is None else max(0, min(asked, room))


def _warn_stale(run_dir, say) -> None:
    """Name any import file left by an EARLIER emit, at the moment this one refuses.

    Refusing writes nothing, which correctly leaves a previously-valid file alone — but a
    refusal message sitting next to an `import-listed.csv` from an hour ago is exactly how
    a stale file gets imported. Deleting it would be worse: that file may be the one already
    staged. So it is named, not removed. Globbed rather than listed, because the import
    files are per-game now and a stale one is stale whichever game wrote it.
    """
    # ONE GLOB OVER EVERY SHAPE THIS COMMAND CAN WRITE. It listed the two per-game bucket
    # names and would have said nothing about `import.csv`, which is the file the default
    # press now leaves behind — the exact stale file this function exists to name.
    stale = sorted(run_dir.directory.glob("import*.csv"))
    if not stale:
        return
    say("")
    say("NOTE: this run directory still holds import files from an EARLIER emit.")
    say("They are unchanged and may be out of date. Do not import them as this run's output:")
    for path in stale:
        say(f"    {path}")


def _scoped(dispositions, report):
    """The per-SKU dispositions that belong to this game's report.

    The answers are scoped to the run and SKUs are TCGplayer-global, so with one report per
    game a disposition for a pokemon SKU must not reach the riftbound pricing pass —
    `prices_for` would refuse it as naming a SKU "not in this batch", which is true of the
    slice and false of the run. The run-level version of that refusal still stands: `run`
    below checks every disposition names SOME game's match before any file is written.
    """
    return {sku: d for sku, d in dispositions.items() if sku in report.matches}


def _game_only(report, priced):
    """(listed, sub_threshold) SKU sets for one game's report — emit's two files.

    INTERSECTED WITH WHAT WILL ACTUALLY BE WRITTEN, RATHER THAN GUESSED AT BY SUBTRACTING
    THE EXCLUSIONS WE HAPPENED TO THINK OF. `_write` decides whether to open a file at all
    from whether `only` is empty, and `tcgcsv.render` emits the header before it iterates
    rows — so any SKU that survives here and is then dropped by `import_rows` is a
    header-only file on disk, reported as `0 row(s)`.

    THREE THINGS DROP A SKU AFTER THIS POINT AND THIS FUNCTION USED TO KNOW ABOUT ONE:

      - it is WITHHELD (D86) — `prices_for` leaves it out of the price mapping. Subtracted
        here since 2026-08-29, which is the version of this docstring D54 replaces.
      - it is `no_market_data` ANSWERED `"unlisted"` — `prices_for` drops it too, and
        nothing subtracted it. LIVE ON A FIRST EMIT for a game whose only above-threshold
        entries are unpriced-and-unlisted.
      - its `add_to_quantity` is 0, every copy already committed — which is every SKU on a
        re-emit, and is the one that destroyed the file.

    `priced` is `prices_for`'s output, which is exactly the set `import_rows` prices, so
    intersecting with it closes the first two by construction rather than by enumeration.
    The `add_to_quantity` filter closes the third. What is left cannot be dropped downstream,
    which is what makes `only` a promise rather than an estimate.
    """
    writable = {
        sku for sku in priced if report.matches[sku].add_to_quantity > 0
    }
    listed = {m.sku for m in report.matches.values() if m.listable} | {
        m.sku for m in report.no_market_data
    }
    return listed & writable, set(report.below_threshold.skus) & writable


def _write(game_join, path, only, choice, say, label, extra=()):
    """Write one import file, or leave it alone. Returns the SKUs that reached it.

    ROWS ARE COMPUTED, THEN LOOKED AT, THEN WRITTEN — never computed inside the writer. D54:
    `emit` never opens an import file until it has at least one row for it, because
    `tcgcsv.render` emits the header before it iterates and an empty write therefore replaces
    a good file with a valid CSV of nothing.

    THE EMPTY GUARD STAYS EVEN THOUGH `only` IS NOW EXACT. `_game_only` intersects with what
    `import_rows` will price, so the two should never disagree — and this line is what proves
    it rather than assumes it. It is one branch against a file the operator has already been
    told to import.
    """
    if not only and not extra:
        say(f"{label:<16} nothing to write")
        return []
    rows = join.import_rows(
        game_join.report,
        sub_threshold=choice.sub_threshold,
        sku_dispositions=_scoped(choice.dispositions(), game_join.report),
        no_market_data=choice.no_market_data,
        # UNSCOPED, deliberately, where `sku_dispositions` beside it is scoped: `prices_for`
        # refuses a disposition naming a SKU this game's report does not hold, and has no such
        # check on this set — see the comment at the skip. So a run-wide set is harmless here
        # and scoping it would be machinery guarding nothing.
        withheld=set(choice.withheld()),
        only=only,
        # D277 Q3: an unanswered no-price card is left out here too, never refused over.
        leave_unanswered=True,
    ) if only else []
    # THE PRICE-ONLY ROWS OF THIS BUCKET, after the listing rows. Their SKUs are disjoint from
    # `only` (a SKU in `only` adds a copy), so the file still holds one row per SKU.
    rows = list(rows) + list(extra)
    if not rows:
        say(f"{label:<16} nothing new to write — {path.name} left as it is")
        return []
    data = join.write_import(game_join.catalog, path, rows)
    written = tcgcsv.parse(data)
    quantity = sum(int(row[tcgcsv.QUANTITY_COLUMN] or 0) for row in written.rows)
    say(f"{label:<16} {len(written.rows)} row(s), {quantity} card(s) -> {path}")
    # THE SKUS THAT ADD A COPY, and only those: `emitted` raises `pushed` off this list, and a
    # price-only row adds nothing to raise it by.
    return [
        row[tcgcsv.SKU_COLUMN]
        for row in written.rows
        if tcgcsv.parse_quantity(row[tcgcsv.QUANTITY_COLUMN]) > 0
    ]


class SplitRefused(Exception):
    """One file was asked for over games whose exports carry different columns.

    ITS OWN CLASS SO THE CALLER'S EXISTING REFUSAL BLOCK CATCHES IT. `run` already turns
    `OutputSuppressed`, `Undecided` and `ReadOnlyColumn` into "REFUSING to write. Nothing was
    written." with the stale-file warning under it, and this is the same kind of event: a
    whole-send refusal raised before a single byte is written.
    """


def _say_no_price(left, say, why: str = "no market price") -> None:
    """Name every card a send left out for having no price to make one from and no answer (D277 Q3). `why`
    heads the list: what the card lacks.

    NAMED, NEVER DROPPED SILENTLY (CLAUDE.md). They stay on the worklist, owed, until a price
    is typed for them; nothing is written for them and nothing counts them as sent."""
    if not left:
        return
    say(f"{why:<16} {len(left)} SKU(s) left out until a price is typed")
    for sku, name in left[:8]:
        say(f"  {sku} {name}")
    if len(left) > 8:
        say(f"  and {len(left) - 8} more")


def _adds_nothing(sku, match, trimmed_out) -> str:
    """Why a matched card adds no copy, in one place for every site that names it (R7 F5). A
    card the live guard trimmed to nothing is named as that, never as "asked for none": the
    guard lowers the asked figure, and the owner asked for nothing of the kind."""
    if sku in trimmed_out and not match.guard_bought:
        return merge.LIVE_ALREADY
    return match.nothing_to_add or "nothing to add"


def _say_empty(left_out, cut_back, needs_price, live_names, capped, bought_names, say) -> int:
    """AN EMPTY SEND, SAID THE SAME WAY ON BOTH PATHS (R6-5, R6-9). Every card it left out is
    named with its own reason, then one JSON line the send route reads, then one headline
    worded from the reasons the send actually had. A card with no price was named above.

    EACH CARD HAS EXACTLY ONE REASON (R7 F4). A card with no price that TCGplayer also holds
    counts as needing a price and is not in `live_names`, which is this line's own list: the
    route reads the names from here, never from the guard's trims.

    `capped` IS A COUNT, NOT A NAME LIST (D7's capped-card clause). Unlike a guard trim, a
    capped card's own line already carries every figure a name would add nothing to — "3
    copies sent since the live reading" or "4 live, at the cap of 4" — so the headline only
    needs how many, the way `needs_price` and `under_cut_off` are counts too.

    `bought_names` are the cards orders are the reason for, apart from `live_names`: TCGplayer
    does not hold those copies."""
    import json

    for sku, why in left_out:
        say(f"  {sku} — {why}")
    _say_under_cut(cut_back, say)
    empty = {
        "needs_price": needs_price,
        "under_cut_off": len(cut_back),
        "live": len(live_names),
        "live_names": list(live_names),
        "capped": capped,
    }
    if bought_names:
        empty.update(bought=len(bought_names), bought_names=list(bought_names))
    say(json.dumps({"send_empty": empty}, sort_keys=True))
    say(merge.empty_send_sentence(
        needs_price, len(cut_back), len(live_names), capped, len(bought_names)
    ))
    return 1


def _say_under_cut(held, say) -> None:
    """Priced cards `--listed-only` held back, each named apart from an unpriced card (R4 F4)."""
    if not held:
        return
    say(f"{'--listed-only':<16} {len(held)} priced card(s) under the cut-off held back")
    for sku, name in held:
        say(f"{'':<16} {sku} — under the cut-off ({name})")


def resolved_matches_named(resolved_by_run, sku):
    """The card names every leg of a merged send knows `sku` by, newest leg last."""
    return [
        resolved.matches[sku].name
        for resolved in resolved_by_run.values()
        if sku in resolved.matches
    ]


def _merged_targets(rows_by_game, run_dir, split_games, out=None):
    """(path, catalog, rows) for each file one press should write, refusing an impossible one.

    `rows_by_game` is game -> the rows that game contributed, already priced and already
    filtered. With `--split-games` each game gets its own file and no header question arises.
    Without it there is ONE file, and a file whose rows came from two different export headers
    is malformed in a way no reader here would notice — so the headers are compared rather
    than assumed, and the refusal names the flag that fixes it.
    """
    place = out or (lambda name: run_dir.path(name))
    if split_games:
        return [
            (
                place(runs.import_merged_name(game)),
                game_join.catalog,
                rows,
            )
            for game, (game_join, rows) in rows_by_game.items()
            if rows
        ]
    carrying = [
        (game, game_join, rows) for game, (game_join, rows) in rows_by_game.items() if rows
    ]
    if not carrying:
        return []
    headers = {tuple(game_join.catalog.header) for _, game_join, _ in carrying}
    if len(headers) > 1:
        raise SplitRefused(
            "these games' exports carry different columns, and one file needs one header. "
            "Re-run with --split-games. (" + ", ".join(g for g, _, _ in carrying) + ")"
        )
    merged = [row for _, _, rows in carrying for row in rows]
    return [(place(runs.import_merged_name()), carrying[0][1].catalog, merged)]


def _write_merged(resolved, priced, choice, run_dir, args, say, zero=None):
    """The default: one import file, both buckets in it. Returns (listed SKUs, sub SKUs).

    THE TWO BUCKETS ARE ONE `import_rows` CALL PER GAME, NOT TWO CONCATENATED. `only` is the
    union of the two SKU sets, so each SKU is priced once and written once — which is what
    makes the no-duplicate-SKU rule a property here rather than a thing to check. The buckets
    are disjoint by construction (`_game_only` partitions one report on `listable`), so the
    union cannot hold a SKU twice, and the cap is `SkuMatch.add_to_quantity` — per SKU, and
    therefore spent once whichever file the row lands in.

    THE SPLIT IS STILL COMPUTED, because the manifest keeps it. D54 makes `emitted` a union
    that `reconcile` reads in both directions, and its `listed`/`sub_threshold` lists are what
    a screen tells the two apart by. One file on disk does not mean one bucket in the record.

    D54's EMPTY GUARD IS PER FILE AND IS NOT OPTIONAL. `tcgcsv.write_csv` emits the header
    before it iterates rows, so a write with no rows replaces a good file with a valid CSV of
    nothing — the exact destruction D54 was written about, and merging gives it one more way
    to happen, because a file can now be empty for every game at once.
    """
    rows_by_game = OrderedDict()
    listed_skus = []
    sub_skus = []
    for game_join in resolved.joins.values():
        game = game_join.game
        listed, sub = _game_only(game_join.report, priced[game])
        only = listed if args.listed_only else (listed | sub)
        rows = (
            join.import_rows(
                game_join.report,
                sub_threshold=choice.sub_threshold,
                sku_dispositions=_scoped(choice.dispositions(), game_join.report),
                no_market_data=choice.no_market_data,
                withheld=set(choice.withheld()),
                only=only,
                leave_unanswered=True,
            )
            if only
            else []
        )
        # THE PRICE-ONLY ROWS, after the listing rows (`_zero_rows_single`). `--listed-only`
        # already left the sub-threshold ones out and named them.
        extra = (zero or {}).get(game) or {}
        rows = list(rows) + list(extra.get("listed") or []) + list(extra.get("sub") or [])
        rows_by_game[game] = (game_join, rows)
        if args.listed_only and sub:
            say(f"{'sub-threshold':<16} {len(sub)} SKU(s) left for a later emit "
                "— --listed-only")
    # A GAME NO RUN HOLDS: kept suggestions' price-only rows (`_suggested_rows`) and take-offs.
    for game, extra in (zero or {}).items():
        if game not in rows_by_game:
            rows_by_game[game] = (_orphan_join(resolved), list(extra["listed"]) + list(extra["sub"]))

    targets = _merged_targets(
        rows_by_game, run_dir, args.split_games, out=lambda name: _out(run_dir, name, args)
    )
    if not targets:
        # THE SENTENCE `_write` GIVES, KEPT WORD FOR WORD. An operator pressing emit a second
        # time reads the same thing whichever shape they asked for, and the caller's D54
        # branch below turns it into the "nothing new to send" report.
        say(f"{'import':<16} nothing new to write — every row is already sent")
        return [], []

    for path, catalog, rows in targets:
        data = join.write_import(catalog, path, rows)
        written = tcgcsv.parse(data)
        quantity = sum(int(row[tcgcsv.QUANTITY_COLUMN] or 0) for row in written.rows)
        say(f"{'import':<16} {len(written.rows)} row(s), {quantity} card(s) -> {path}")

    # THE BUCKETS ARE READ BACK OFF WHAT REACHED A FILE, never off what was offered to one.
    # `import_rows` drops a zero-quantity row after `_game_only` has already counted its SKU,
    # and D54's whole finding is that the record must describe the FILE.
    shipped = {row[tcgcsv.SKU_COLUMN] for _, _, rows in targets for row in rows}
    for game_join in resolved.joins.values():
        listed, sub = _game_only(game_join.report, priced[game_join.game])
        listed_skus += sorted(listed & shipped)
        sub_skus += sorted(sub & shipped)
    return listed_skus, sub_skus



def _prices_from_today(named, overrides, say, now=None) -> bool:
    """False, with its sentence said, when the send's prices are older than today and could not be
    refreshed. THE ONE DOOR EVERY SEND PASSES THROUGH (the CLI, the runs sheet, `#/pricing`): the
    refresh itself is `pipeline_routes.refresh_before_send`, imported only when a run is stale.
    `now` is the instant a send press judges by (`--judged-at`); without one, today is this command's own."""
    if not runs.stale_runs([runs.open_run(path) for path in named], overrides, now):
        return True
    from server import pipeline_routes

    try:
        done = pipeline_routes.refresh_before_send(
            [runs.open_run(path).name for path in named], overrides, lambda step, *_: say(f"refresh          {step}"), now
        )
    except pipeline_routes.PipelineRefusal as refusal:
        say(cmd_session.with_session_hint(str(refusal), refusal.code))
        return False
    if done.get("ran"):
        say(f"prices           refreshed before this send: export of {done.get('was') or 'an unknown day'}, now {done.get('export_day')}")
    else:
        # STALE AT THE FIRST LOOK, CURRENT AT THE GATE'S OWN: another process refreshed in between.
        say(f"prices           already from today: another refresh brought them current, export of {done.get('export_day')}")
    return True


def run_prices_only(args, say) -> int:
    """`banchi emit` naming no run: the named prices in `--reprice-live` as price-only rows, and
    every held card's take-off (`_takeoffs`, D100). Either one is enough to write the file.

    NO RUN MEANS NO PLAN, so every row is TCGplayer's own live row and the only judges are
    `_price_changes` and `_takeoffs`. It needs `--live-guard` (the read each price and take-off
    is measured against), `--reprice-live` and `--send-dir` (there is no run directory to write
    into). It claims the SKUs at 0 copies and posts each price in one store write, as the run
    paths do.
    """
    if not (args.reprice_live and args.live_guard and getattr(args, "send_dir", None)):
        say("emit with no run sends only named prices and take-offs: it needs --live-guard, --reprice-live and --send-dir.")
        return 1
    # BEFORE THE READS BELOW, which is what makes it the take-offs' basis (`_listing_basis`).
    basis = _listing_basis()
    try:
        book = _screen_prices(args, say)
        floor = pricing.check_threshold(book.policy_for()["threshold"])
        changes, left, moves = _price_changes(args, _apply_guard(_live_guard(args), {}, None, None, set()), {}, {}, floor, say, no_run=True)
        takes, blocked, notes = _takeoffs([], book.holds_for_run(None).withheld(), Store().read().inventory, args)
    except (decisions.MalformedDecisions, pricing.InvalidThreshold, GuardRefused, PriceRefused) as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        if isinstance(refusal, PriceRefused):
            _price_unused(say, refusal)
        elif isinstance(refusal, GuardRefused):
            _unreadable_live(say)
        else:
            _prices_unreadable(say, refusal)
        return 1
    if blocked:
        return _refuse_no_read(blocked, say)
    _say_take_notes(notes, say)
    # ONE ROW PER SKU: a card coming off takes no price row beside its take-off, and is named.
    left = list(left) + [
        sendguard.PriceNote(change.sku, change.name, sendguard.LEFT_HELD, price=change.price)
        for change in changes
        if change.sku in takes
    ]
    changes = [change for change in changes if change.sku not in takes]
    _say_prices(changes, left, moves, args, say)
    if not changes and not takes:
        say(merge.NOTHING_NEW)
        return 1
    _say_takeoffs(takes, say)
    rows = [
        tcgcsv.set_writable(change.row, add_to_quantity=0, marketplace_price=change.price)
        for change in changes
    ] + merge.import_rows(list(takes.values()))
    target = _out(None, runs.import_merged_name(None), args)
    tcgcsv.write_csv(target, tcgcsv.CANONICAL_HEADER, rows)
    say(f"import           {len(rows)} row(s), 0 card(s) -> {target}")
    cmd_prices.start_prices_file()  # before the store write: see the helper
    try:
        with Store().write() as writable:
            _claim_or_refuse(writable, {}, basis, args, sorted(change.sku for change in changes), list(takes))
            _record_prices(writable, changes, None)
    except SendClaimRefused as refusal:
        _say_claim_refusal(refusal, args, say)
        return 1
    return 0


def run(args, say) -> int:
    # THE CAP IS PARSED FIRST, SO AN UNUSABLE ONE IS A SENTENCE (D7, amended 2026-09-08).
    # `_cap_for` raises `MalformedDecisions`, and the only `except` that names it wraps
    # `Corpus.read()` — the call itself sits inside a `try` catching `join.EmptyCatalog`
    # alone, so `--cap 0` came back as a traceback. Tolerable while `policy.live_cap` was the
    # ordinary door and this flag was the exception; not on the ONLY door. Parsed here rather
    # than defended at the call site because both paths need it and neither should do work
    # first: a refusal after the store has been read is a refusal that already cost something.
    try:
        _cap_for(args)
        # AND THE QUANTITIES, for the same reason and at the same moment: a malformed pair is
        # a sentence before the store is read, not a traceback after it.
        _quantities_for(args)
    except decisions.MalformedDecisions as refusal:
        say(str(refusal))
        return 1
    # BEFORE THE FRESHNESS GATE, which fetches and joins: every send path stops here.
    if lost := cmd_prices.lost_prices():
        say(lost)
        return 1

    # ONE RUN OR SEVERAL, AND THE SINGLE-RUN PATH IS UNTOUCHED. A send of one still writes the
    # two per-game files it always did, so every run already on disk, every harness case and
    # every reconcile written before D86 behaves identically. `run_merged` is reached only by
    # naming more than one run, which is a thing nobody could do until now.
    named = args.run_dir if isinstance(args.run_dir, list) else [args.run_dir]
    if not named:
        return run_prices_only(args, say)
    judged_at = clock.parse(getattr(args, "judged_at", None))
    if not _prices_from_today(named, args.export if len(named) == 1 else None, say, judged_at):
        return 1
    if len(named) > 1:
        return run_merged(args, say)
    # BEFORE THE RESOLVE, which is what makes it the plan's basis (`_listing_basis`).
    basis = _listing_basis()
    run_dir = runs.open_run(named[0])
    if _legacy_refusal(run_dir, say):
        say("Nothing was written.")
        return 1
    try:
        plan = resolve.exports_for(run_dir, args.export)
    except join.EmptyCatalog as refusal:
        say(str(refusal))
        _screen_says(say, _NO_CARD_LIST_SENTENCE)
        return 1
    except resolve.DisownedRun as refusal:
        _refused(say, refusal.sentence, f"Run {run_dir.name}")
        return 1

    # ------------------------------------------------------- READ BEFORE RESOLVING, AND WHY
    #
    # THE PRICING ANSWER IS ONE FILE, AND THIS BLOCK USED TO SIT BELOW `resolve.load`. That
    # ordering is what made the answer file's `rule` and `basis` INERT: the resolve above read
    # them from the run MANIFEST, `prices_for` prices from `SkuMatch.rule` which the resolve
    # sets, and this file's `rule` reached exactly one consumer — the `pricing` line printed a
    # few lines down. So an operator editing `"rule": "undercut:5"` here got a run that PRINTED
    # `rule=undercut:5` and priced every row at market, with nothing anywhere saying they
    # disagreed.
    #
    # The owner's instruction, on being shown it: "I don't understand this it seems like some
    # stuff is in conflict and it shouldn't be, resolve this." One source of truth, and it is
    # this file — which is what `pipeline/decisions.py`'s own docstring has claimed since it was
    # written: *"the pricing decision, as a file rather than as a flag"*. The manifest keeps
    # `rule`/`basis` as the RECORD of what the join was run with (`report.txt` prints them), and
    # a record is not an authority.
    #
    # `UnknownRule` and `UnknownBasis` are caught here as well as `MalformedDecisions`, and that
    # is not tidiness: they are `ValueError`s and NOT `MalformedDecisions` (pipeline/pricing.py),
    # nothing above `cli/__main__.py` caught them, and the policy is typed by hand into
    # `inventory/prices.json` as often as it is pressed on `#/pricing` — so a document can
    # reach every one of these states, and each has to be a sentence rather than a traceback.
    # THE CORPUS IS THE ANSWER AND THE RUN DIRECTORY IS NOT (D86). See `cli/cmd_join.py` at the
    # same seam and `pipeline/corpus.py`'s header for why the per-SKU half of the old run file
    # left the run: a price is a fact about a SKU, and one stored per drawer was one answer per
    # drawer. A legacy run file is not read as a fallback — `_legacy_refusal` refused on it
    # above, before anything was read — it is folded in once by `banchi prices adopt`.
    try:
        book = _priced_corpus(args, say)
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    except (
        decisions.MalformedDecisions,
        pricing.UnknownRule,
        pricing.UnknownBasis,
        pricing.InvalidThreshold,
    ) as exc:
        _prices_unreadable(say, exc)
        return 1
    # THE POLICY BEFORE THE RESOLVE, THE ANSWERS AFTER IT. `resolve.load` needs the rule and
    # the basis to price a match at all; the per-SKU narrowing below needs the match list,
    # which does not exist until it has run. Two reads of one document rather than a document
    # read twice.
    policy = book.policy_for(run_dir.name)

    try:
        resolved = resolve.load(
            run_dir,
            plan.by_game,
            rule=pricing.Rule.parse(policy["rule"]),
            basis=pricing.check_basis(policy["basis"]),
            # THE STORED CUT-OFF, WHICH IS WHAT DECIDES WHICH ROWS ARE SUB-THRESHOLD AND SO
            # WHICH FILE THEY LAND IN UNDER `--split-threshold`. Same source as `rule` and
            # `basis` one line up and for the identical reason: `emit` re-derives the join,
            # and a derivation that read the module constant while the operator had set
            # something else would partition this run differently from the `join` that
            # produced the report they are looking at.
            threshold=pricing.check_threshold(policy["threshold"]),
            # THE SEND'S OWN CAP, AND THE ONLY PLACE ONE IS NAMED (D7, amended 2026-09-08).
            # `--cap N` or nothing; the standing policy key that used to sit between them is
            # deleted, and a store still holding one is refused when the corpus is opened.
            live_cap=_cap_for(args),
            # AND THE PER-CARD QUANTITIES THIS SEND ASKED FOR (D7, amended 2026-09-11).
            quantities=_quantities_for(args),
            review_below=run_dir.manifest.get(
                "review_below_confidence", args.review_below_confidence
            ),
            for_send=True,
        )
    except join.EmptyCatalog as refusal:
        say(str(refusal))
        _screen_says(say, _NO_CARD_LIST_SENTENCE)
        return 1

    _say_gone(resolved, say)
    store = Store()
    snapshot = store.read()
    _say_left(resolved.claims_read, snapshot, say)

    # THE WITHHOLD, BEFORE `choice` IS SCOPED, BEFORE PRICING, BEFORE THE CSV, BEFORE THE
    # STORE LOOP BELOW (review finding, HIGH, on 1b5c90e5: see `_withhold_disputed`'s own
    # docstring for why the order is load-bearing, and for why it also has to run before
    # `choice` below rather than after it — a SKU it fully removes from `resolved.matches`
    # must never reach `book.scoped_to`, or a corpus disposition already on file for that
    # SKU reads as "sku_dispositions names SKUs not in this batch" over a SKU this batch
    # no longer holds at all). NAMED `disputed_positions`, NOT `withheld` — `book.withheld()`
    # a few lines down is D86's corpus-level SKU set, and reusing the name would silently
    # shadow this one (`_withhold_disputed`'s own docstring explains the naming).
    disputed_positions = _withhold_disputed(resolved, snapshot)
    _say_disputed(disputed_positions, book, say)
    unheld = _unheld_positions(resolved, snapshot)
    if unheld:
        _refuse_unheld(run_dir.name, unheld, snapshot.inventory, say)
        return 1

    # THE WITHHELD POSITIONS' QUEUE ENTRY IS WRITTEN HERE, IN ITS OWN TRANSACTION, BEFORE
    # THE "missing" CHECK BELOW CAN EVER SEE THEM. `resolved.queued_positions`
    # (`cli/resolve.py`) now includes them — `_withhold_disputed` appended a `QueuedCard`
    # for each, to keep `JoinReport.ok` — and that check refuses unless every queued
    # position is ALREADY on disk, which is exactly right for an ordinary `join`-then-`emit`
    # and equally right here: this press is the first moment they are queued at all, so
    # they are written immediately rather than deferred to the transaction below that
    # handles everything else. `cli/cmd_join.py`'s own `run()` is the precedent for more
    # than one `store.write()` in one command.
    if disputed_positions:
        with store.write() as writable:
            _queue_withheld(writable, disputed_positions)
        snapshot = store.read()

    # SCOPED TO THIS RUN'S OWN MATCHES, WHICH IS NOT OPTIONAL. The refusal below —
    # `sku_dispositions names SKUs not in this batch` — is right for a run file, where a name
    # matching nothing is a typo, and wrong for a corpus that holds every card this operator
    # has ever priced and is expected to name thousands this run does not. Narrowed here
    # rather than by weakening the check, which is what catches a real typo. READS
    # `resolved.matches` AFTER THE WITHHOLD, on purpose — see the comment above.
    choice = book.scoped_to(
        set(resolved.matches),
        run_name=run_dir.name,
        unpriced=resolved.no_market_data_skus,
    )

    # THE DOUBLE-SEND GUARD, BEFORE ANY GATE BELOW AND BEFORE ANY FILE. It lowers `asked` on
    # the matches the file is built from, so every write below reads the trimmed figure.
    try:
        guarded = _apply_guard(
            _live_guard(args),
            {sku: [match] for sku, match in resolved.matches.items()},
            snapshot.inventory,
            snapshot.ledger,
            snapshot.stood_down(),
        )
    except GuardRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _unreadable_live(say)
        return 1
    typed = _quantities_for(args)
    # A COPY THAT SOLD AFTER THE PLAN WAS READ NEVER REACHES THE FILE (D59). Read again here, after
    # the plan and before any row exists, so the file and the count agree.
    snapshot = store.read()
    planned_out = _drop_departed(resolved.matches.values(), snapshot.inventory)
    _report_unstamped([], say, planned_out)

    # --------------------------------------------------- reported before any output exists
    missing = sorted(
        position
        for position in resolved.queued_positions
        if not _recorded(snapshot, position)
    )
    if missing:
        _refuse_unjoined(run_dir, missing, snapshot, say)
        _warn_stale(run_dir, say)
        return 1

    # ------------------------------------------------------------------ decisions gate
    blocking = choice.blocking(resolved.sub_threshold_skus)
    if blocking:
        say(f"REFUSING to write. Nothing was written. Answer it on #/pricing, or edit\n{files.prices_path()}:")
        for reason in blocking:
            say(f"    - {reason}")
        _warn_stale(run_dir, say)
        _screen_says(say, "The price for cards under the floor is not set, so nothing was sent. Set it on Pricing.")
        return 1

    say("")
    say(f"pricing          {choice.describe}")
    for warning in choice.warnings:
        say(f"                 note: {warning}")

    # --------------------------------------------------------------------- write the files
    # One import file per game, and a WHOLE-RUN validation pass before the first byte is
    # written. With a single file, "REFUSING to write. Nothing was written." was a
    # property of `emit_import` raising before its write; with one file per game a
    # refusal on the second game would otherwise leave the first game's file behind —
    # a partial emit that looks complete. So every game is priced and gated first, and
    # only a run that will fully succeed writes anything.
    multi = len(resolved.joins) > 1
    # BOUND ONCE FOR THE WHOLE RUN. Held SKUs are store-wide — a hold is one corpus row and a
    # SKU is TCGplayer-global — and unlike `dispositions` they are never scoped
    # per game, because nothing refuses on an unknown one.
    withheld = set(choice.withheld())
    # A HOLD TAKES ITS LIVE COPIES OFF (D100, the owner's ruling). Refused before any file when
    # a held card has sent copies and no live read.
    try:
        takes, blocked, notes = _takeoffs(
            [resolved], book.holds_for_run(run_dir.name).withheld(), snapshot.inventory, args
        )
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    if blocked:
        return _refuse_no_read(blocked, say)
    _say_take_notes(notes, say)
    say("")
    try:
        unknown = set(choice.dispositions()) - set(resolved.matches)
        if unknown:
            raise join.Undecided(
                f"sku_dispositions names SKUs not in this batch: {sorted(unknown)}"
            )
        # KEPT, WHERE THIS PASS USED TO THROW IT AWAY. `prices_for`'s output IS the set
        # `import_rows` will price, so `_game_only` intersects with it rather than guessing
        # which exclusions to subtract — see its docstring for the three that drop a SKU and
        # the two that were not being subtracted.
        priced = {}
        for game_join in resolved.joins.values():
            report = game_join.report
            if not report.ok:
                raise join.OutputSuppressed(
                    "output suppressed; unmatched must be reported first:\n"
                    + "\n".join(f"  - {r}" for r in report.blocking_reasons)
                    + "\n"
                    + report.report()
                )
            priced[game_join.game] = join.prices_for(
                report,
                sub_threshold=choice.sub_threshold,
                sku_dispositions=_scoped(choice.dispositions(), report),
                no_market_data=choice.no_market_data,
                withheld=withheld,
                # A SEND LEAVES AN UNANSWERED NO-PRICE CARD OUT (D277 Q3, the owner: "send every
                # ready copy; unpriced rows stay on the list"). It is named just below.
                leave_unanswered=True,
            )
        no_price = [
            (sku, resolved.matches[sku].name)
            for sku in choice.unanswered
            if sku in resolved.matches and not resolved.matches[sku].has_market_data
        ]
        _say_no_price(no_price, say)
        # A CARD WITH A MARKET PRICE AND NOTHING FOR THE RULE TO START FROM stays behind and is named too.
        unstartable = [
            (sku, match.name)
            for sku, match in resolved.matches.items()
            if match.has_market_data
            and match.needs_price
            and sku not in withheld
            and not any(sku in by_game for by_game in priced.values())
        ]
        _say_no_price(unstartable, say, "no price to use")
        no_price += unstartable

        # A LISTING ROW WRITES OVER THE PRICE TCGPLAYER SHOWS: a card whose live price moved since the
        # screen showed it is taken out of the press here, named, and the rest goes (`_leave_out_moved`).
        moved_listing = _leave_out_moved(
            args,
            guarded,
            {
                sku: (resolved.matches[sku].name, price)
                for by_game in priced.values()
                for sku, price in by_game.items()
                if resolved.matches[sku].add_to_quantity > 0
            },
            pricing.check_threshold(policy["threshold"]),
            {sku: [match] for sku, match in resolved.matches.items()},
        )

        # THE GUARD'S TRIMS ARE NAMED HERE, OVER THE PRICED CARDS ONLY (R8-2), as the merged
        # path names them over its plan. A card with no price or a withheld card has its own
        # reason: never "TCGplayer already holds every copy", and never in the trimmed list the
        # Send card draws. The guard itself ran above, before any file.
        priced_skus = {sku for by_game in priced.values() for sku in by_game}
        trimmed_out = _say_guard(
            guarded,
            {sku: _would(match, typed) for sku, match in resolved.matches.items() if sku in priced_skus},
            {sku: match.name for sku, match in resolved.matches.items() if sku in priced_skus},
            say,
        )

        # THE PRICE-ONLY ROWS (the owner's ruling, 2026-09-24: "Allow mixed"). A SKU this run
        # prices and adds no copy of, already live, whose typed price differs from the live one.
        # Built here, off the same `priced` mapping the listing rows use, so a price-only row
        # and a listing row can never carry two prices for one card.
        changes, left, moves = _price_changes(
            args,
            guarded,
            {
                sku: (resolved.matches[sku].name, price)
                for by_game in priced.values()
                for sku, price in by_game.items()
                if resolved.matches[sku].add_to_quantity == 0
            },
            {
                sku: (resolved.matches[sku].name, price)
                for by_game in priced.values()
                for sku, price in by_game.items()
                if resolved.matches[sku].add_to_quantity > 0
            },
            pricing.check_threshold(policy["threshold"]),
            say,
            left_out=moved_listing,
            headers={game_join.game: game_join.catalog.header for game_join in resolved.joins.values()},
        )
        zero, changes = _zero_rows_single(resolved, priced, changes, args, say)
        for take in takes.values():
            # A GAME NO RUN HOLDS gets a bucket of its own, as a kept suggestion's does.
            zero.setdefault(take.game, {"listed": [], "sub": []})["listed"] += merge.import_rows([take])
        # NOTHING LEFT TO SEND, SAID TRULY AND AS THE MERGED PATH SAYS IT (R3-3, R4 F4). A card
        # with no price stays back, and so does a priced card under the cut-off when
        # `--listed-only` is set. The flag is obeyed here as the merged plan obeys it.
        below = {
            sku
            for game_join in resolved.joins.values()
            for sku in game_join.report.below_threshold.skus
        }
        adding = [
            sku
            for by_game in priced.values()
            for sku in by_game
            if resolved.matches[sku].add_to_quantity > 0
        ]
        cut_back = [
            (sku, resolved.matches[sku].name)
            for sku in adding
            if args.listed_only and sku in below
        ]
        sendable = len(adding) > len(cut_back)
        # A CARD ORDERS HAVE BOUGHT OUT IS A REASON OF ITS OWN FOR AN EMPTY SEND.
        bought_out = any(
            resolved.matches[sku].add_to_quantity == 0
            and _adds_nothing(sku, resolved.matches[sku], trimmed_out) == sendguard.ALL_BOUGHT
            for sku in priced_skus
        )
        if (no_price or cut_back or bought_out) and not sendable and not changes and not takes:
            # EVERY LEFT-OUT CARD IS NAMED, as the merged path names it (R6-5).
            unpriced = {sku for sku, _ in no_price}
            under = {sku for sku, _ in cut_back}
            left_out = []
            for sku, match in resolved.matches.items():
                if sku in unpriced or sku in under:
                    continue
                if sku not in priced_skus:
                    left_out.append((sku, merge.HELD_BACK))
                elif match.add_to_quantity == 0:
                    left_out.append((sku, _adds_nothing(sku, match, trimmed_out)))
            live_names = [
                resolved.matches[sku].name for sku, why in left_out if why == merge.LIVE_ALREADY
            ]
            capped = sum(1 for sku, _why in left_out if resolved.matches[sku].capped)
            bought_names = [
                resolved.matches[sku].name for sku, why in left_out if why == sendguard.ALL_BOUGHT
            ]
            # A PRICE LEFT OUT BECAUSE TCGPLAYER MOVED IT IS NAMED EVEN WHEN NOTHING ELSE GOES.
            _say_prices(changes, left, moves, args, say)
            return _say_empty(left_out, cut_back, len(no_price), live_names, capped, bought_names, say)
        # A PRICED CARD `--listed-only` LEAVES UNDER THE CUT-OFF IS NAMED (R6-6).
        _say_under_cut(cut_back, say)

        # TWO SHAPES, ONE SET OF ROWS. Whichever branch runs, the rows come out of the same
        # `priced` mapping and the same `_game_only` partition, so the flag decides how many
        # files the rows are spread over and never which rows exist. That is what keeps
        # `--split-threshold` from being a second emitter that can drift from this one.
        listed_skus = []
        sub_skus = []
        if args.split_threshold:
            for game_join in resolved.joins.values():
                game = game_join.game
                if multi:
                    say(f"[{game}]")
                listed, sub = _game_only(game_join.report, priced[game])
                listed_skus += _write(
                    game_join,
                    _out(run_dir, runs.import_listed_name(game), args),
                    listed,
                    choice,
                    say,
                    "listed",
                    extra=zero[game]["listed"],
                )
                if args.listed_only:
                    # NAMED, NOT SILENTLY SKIPPED. `--listed-only` with `--split-threshold`
                    # is a legitimate pair — file the valuable cards now, leave the bulk for
                    # a later press — and a sub-threshold file that simply did not appear
                    # would read as "there were none".
                    if sub:
                        say(f"{'sub-threshold':<16} {len(sub)} SKU(s) left for a later "
                            "emit — --listed-only")
                    continue
                sub_skus += _write(
                    game_join,
                    _out(run_dir, runs.import_subthreshold_name(game), args),
                    sub,
                    choice,
                    say,
                    "sub-threshold",
                    extra=zero[game]["sub"],
                )
            # A GAME NO RUN HOLDS: its price-only and take-off rows get a listed file of their own.
            for game in [g for g in zero if g not in {j.game for j in resolved.joins.values()}]:
                if multi:
                    say(f"[{game}]")
                listed_skus += _write(
                    _orphan_join(resolved),
                    _out(run_dir, runs.import_listed_name(game), args),
                    set(),
                    choice,
                    say,
                    "listed",
                    extra=zero[game]["listed"],
                )
        else:
            listed_skus, sub_skus = _write_merged(
                resolved, priced, choice, run_dir, args, say, zero
            )
    except (
        join.OutputSuppressed,
        join.Undecided,
        tcgcsv.ReadOnlyColumn,
        SplitRefused,
        PriceRefused,
    ) as exc:
        say("REFUSING to write. Nothing was written.")
        for line in str(exc).splitlines():
            say(f"    {line}")
        _warn_stale(run_dir, say)
        if isinstance(exc, PriceRefused):
            _price_unused(say, exc)
        elif isinstance(exc, SplitRefused):
            _screen_says(say, _ONE_HEADER_SENTENCE)
        elif isinstance(exc, join.Undecided):
            _screen_says(say, "A card on this list still needs a price decision, so nothing was sent. Set it on Pricing.")
        elif not all(game_join.report.ok for game_join in resolved.joins.values()):
            _screen_says(say, _UNMATCHED_SENTENCE.format(where=_places([resolved], snapshot.inventory)))
        else:
            _screen_says(say, "Banchi could not build the file for TCGplayer, so nothing was sent.", detail=str(exc))
        return 1

    emitted = set(listed_skus) | set(sub_skus)
    # THE SAME MAPPING `import_rows` PRICED FROM, FLATTENED ACROSS GAMES — never a second
    # computation of a price, only a lookup of the one `priced[game]` already decided
    # (D243). A SKU belongs to exactly one game, so this cannot collide.
    priced_flat = {sku: price for by_game in priced.values() for sku, price in by_game.items()}
    # PRICED CARDS ONLY (R8-2): a card with no price or a withheld card is named for that.
    at_cap = [m for g in resolved.joins.values() for m in g.report.at_cap if m.sku in priced_flat]
    if at_cap:
        # NAMED PER SKU, because "already at the live cap" is almost never the reason
        # (D59): `live_before` reads 0 on every copy of an import this pipeline has not
        # seen land, so the old line told the operator TCGplayer already holds nothing.
        say(f"{'no room':<16} {len(at_cap)} SKU(s) matched and added nothing")
        for match in at_cap[:8]:
            say(f"{'':<16} {match.sku} — {_adds_nothing(match.sku, match, trimmed_out)}")
    _say_quantities(_quantities_for(args), resolved.matches, say)
    _say_prices(changes, left, moves, args, say)
    _say_takeoffs(takes, say)

    # ---------------------------------------------------------- pushed, and the audit trail
    #
    # TWO WRITES PER SKU, AND THEY ARE ABOUT DIFFERENT THINGS. The card gets its identity —
    # `sku`, `condition`, the run that decided them — because that is a fact about the
    # physical object at that position. The SKU's `Listing` gets the count, because how many
    # copies are pushed is a fact about the listing and deliberately not about any copy: the
    # owner's ruling is that copies are fungible, so an address here would be a fiction the
    # pull would then have to honour.
    #
    # PER-SKU GAME AND SOURCE, off `resolved.joins` rather than the flat `resolved.matches`.
    # `GameJoin.matches` (`cli/resolve.py`) merges every game's own `sku -> SkuMatch` into
    # one map — "SKUs are TCGplayer-global... the union is collision-free" — which is exactly
    # right for iterating matches and exactly wrong for `bind_sku`, which needs the game's
    # OWN `number_strategy` (`games.get(game)["join_key"]`) and `product_line`
    # (identity-follows-sku.md §4.1). Built once, off the per-game slice that still carries
    # them, before the union erases which game each SKU came from.
    sku_game: Dict[str, str] = {}
    sku_source: Dict[str, dict] = {}
    for game_name, game_join in resolved.joins.items():
        for sku in game_join.report.matches:
            sku_game[sku] = game_name
            sku_source[sku] = game_join.source

    pushed = 0
    pushed_skus = 0
    going = {
        sku: int(resolved.matches[sku].add_to_quantity)
        for sku in (set(listed_skus) | set(sub_skus))
        if sku in resolved.matches and resolved.matches[sku].add_to_quantity > 0
    }
    skipped: List[str] = []
    moved: List[str] = []
    ahead: List[str] = []
    cmd_prices.start_prices_file()  # before the store write: see the helper
    try:
        with store.write() as writable:
            _claim_or_refuse(writable, going, basis, args, [c.sku for c in changes], list(takes))
            pushed, pushed_skus, unstamped = _stamp_single(
                writable, resolved, emitted, priced_flat, run_dir, sku_game, sku_source,
                skipped, moved, ahead,
                _pool_rooms(writable, {sku: resolved.matches[sku] for sku in going}),
                getattr(args, "send_claim", None),
            )
            _record_prices(writable, changes, run_dir.name)
            queue_line = writable.queue_summary
            stages = writable.inventory.listing_counts()
    except SendClaimRefused as refusal:
        _say_claim_refusal(refusal, args, say)
        return 1
    return _after_single(
        args, say, resolved, run_dir, listed_skus, sub_skus, pushed, pushed_skus,
        queue_line, stages, len(changes), disputed_positions, unstamped, bool(takes), skipped, moved, ahead,
    )


def _settled(inventory, key: str, sku: str) -> bool:
    """Whether the card at `key` already carries this SKU. A send never rebinds it: who bound it
    (a review answer, a correction, a confirm) stays on the record."""
    card = inventory.cards.get(key)
    return card is not None and card.sku == sku and bool(card.condition)


def _left_alone(inventory, key: str, sku: str) -> bool:
    """Whether a send writes nothing on this card: it already carries the SKU and a run. A copy
    sent before is one of these, and no record says which, so none of them is stamped again."""
    card = inventory.cards.get(key)
    return _settled(inventory, key, sku) and card.state == master.IDENTIFIED and bool(card.run)


def _count_sent(match, rooms, present, gone, stamped: int, ahead: List[str]) -> int:
    """The copies of one SKU this press counts as sent: the file's quantity, never more than the
    copies stamped or the pool's `rooms` (`_pool_rooms`). Where a copy left the shelf or the pool
    shrank since the file was written, the shortfall is named in `ahead`, one item per copy."""
    listed = len(match.live_positions)
    room = listed if rooms is None else rooms.get(match.sku, listed)
    short = listed - min(listed, len(present), room)
    ahead.extend(f"{key} {match.sku}" for key in (gone + present)[:short])
    return min(listed, stamped, room)


def _stamp_single(
    writable, resolved, emitted, priced_flat, run_dir, sku_game, sku_source, skipped=None, moved=None, ahead=None,
    rooms=None, send=None,
):
    """The single-run write: stamp every matched copy, count the sent ones. `(pushed, skus, unstamped)`.
    `skipped` and `moved` are lists the caller passes to hear which copies left (see `_left`).
    `rooms` is `_pool_rooms`, the most each SKU may count; `None` for a SKU is no bound. `send` is the
    press's send claim, which `Listing.push` records.

    THE COUNT IS A COUNT (D147). Which copy went is not chosen: every on-hand matched copy is
    stamped, and `pushed` rises by the file's quantity, less what the pool no longer holds.

    `sku_game` and `sku_source` are `run`'s per-SKU game and export source, which `bind_sku`
    needs (identity-follows-sku.md §4.1)."""
    skipped = [] if skipped is None else skipped
    moved = [] if moved is None else moved
    ahead = [] if ahead is None else ahead
    pushed = 0
    pushed_skus = 0
    unstamped: List[str] = []
    for match in resolved.matches.values():
        # IDENTITY IS WRITTEN FOR EVERY MATCHED SKU; ONLY THE COUNT WAITS FOR A FILE.
        #
        # This was one `continue` doing two jobs, and it was right for exactly as long as
        # "reached an import file" and "we know what this card is" meant the same thing.
        # A withhold (D86) splits them for the first time: the join resolved the card to a
        # catalog row, so the identity is known — and nothing was pushed, so the count must
        # not move. Skipping both left a held card wearing `state: captured` with no `sku`,
        # invisible to `GET /search` and every SKU-keyed surface until the hold was lifted
        # and the run re-emitted. The owner's question, on being shown that: "Wait i want to
        # be able to find it, why can't it be emitted?" It can.
        #
        # IT ALSO FIXES AN OLDER INSTANCE OF THE SAME BUG. A `no_market_data` SKU answered
        # `"unlisted"` has never been stamped either, for this identical reason, since D9
        # gave that field its `unlisted` answer. Fixing only the withhold would have left
        # the same defect one door down.
        #
        # WHAT MUST NOT MOVE, and why this loop is worth reading twice: `pushed` is a
        # commitment that a CSV was written, `docs/GATES.md` records a real post-import
        # re-emit that double-counted staged copies, and `pipeline/sendguard.py:unsent`
        # takes `pushed + staged` off the copies on hand — which is where this command's
        # idempotence actually lives. The bump below is gated on `emitted` and the stamp
        # above it is not.
        #
        # THE CAP BOUNDS THE LISTING, NOT THE IDENTITY, AND THIS LOOP READ IT AS BOTH.
        #
        # It iterated `live_positions` — `uncommitted_positions[:add_to_quantity]`, so
        # bounded by D7's THEN-STANDING `live_cap` of 4 — and did the identity write
        # inside it. That bound is retired (no standing cap since 2026-09-08) but the
        # defect it caused is the record here, so the figure stays named as it was at
        # the time. D7 caps
        # how many copies a SKU may have LIVE, on the envelope-buster and stale-price
        # arguments it gives; it says nothing about how many copies we know the name of.
        # Every copy past the fourth was left wearing `sku: null`, which is not backstock
        # in D7's sense (`backstock_positions` is a real answer this command already has)
        # but a copy that no SKU-keyed surface can see at all: `GET /search` misses it,
        # `copies_on_hand` misses it, and `positions_for_sku` cannot map it back.
        #
        # Measured on the owner's store: Rengar, Trophy Hunter (9189797, $30.81) holds
        # SEVEN copies at 3/1, 3/2, 3/4, 3/17, 3/20, 3/30 and 3/36. The first four carry
        # the SKU and the last three carry null, so a card the owner has seven of reported
        # four on hand — and the three invisible ones are the most valuable cards in the
        # box. It is the same split the paragraph above already drew for a withhold, at a
        # different seam: identity is known, and only the COUNT waits on a file.
        #
        # UNCOMMITTED AND NOT `positions`, WHICH IS THE ONE PLACE THIS COULD DESTROY DATA.
        # `match.positions` includes the departed copies in `committed_positions`, and
        # `set_state` has no terminal guard: it would move a sold card to `identified`, wiping
        # D10's permanent gap and D26's terminal state. Measured on the owner's box-3 run,
        # EIGHT of its 33 matched positions were sold, so a re-emit would have resurrected all
        # eight. `uncommitted_positions` cannot contain a departed card by construction.
        # THE SKU TABLE FILL, ONCE PER MATCH (identity-follows-sku.md §4.2's own row:
        # "upsert the matched rows, then bind_sku(bound_by=join)"). `match.row` is the
        # export row this SKU resolved to — the row `bind_sku` below is about to read
        # back out of `writable.skus`, so it is put there first, in the same
        # transaction, exactly as `bind_sku`'s own docstring requires of every caller.
        # Once per SKU rather than once per position: every position under one match
        # shares the identical row.
        game_name = sku_game.get(match.sku)
        entry = games.get(game_name) if game_name else None
        if entry is not None:
            at, source_name = _skus_stamp(sku_source[match.sku])
            skus_walk.apply_rows(
                [match.row], at=at, source=source_name,
                skus=writable.skus, events=writable.inventory.events,
            )

        stamped_count = 0
        present: List[str] = []
        gone: List[str] = []
        for position in match.uncommitted_positions:
            key = master.position_key(position.box, position.index)
            # A COPY THAT LEFT BETWEEN THE LAST READ AND THIS LOCK IS NOT RELABELLED, and not
            # counted: `set_state` has no terminal guard and would flip it back to identified.
            if _left(writable.inventory, key):
                skipped.append(key)
                gone.append(key)
                continue
            present.append(key)
            if _left_alone(writable.inventory, key, match.sku):
                stamped_count += 1
                continue
            # `set_state(key, IDENTIFIED)` rather than assigning `sku` and `condition`
            # straight onto the record, and the choice is not style. It is the only
            # writer that returns False for a position with no record, which is what
            # keeps v1 bug #5 — a transition reported as having happened that did not —
            # out of this loop; and it is the only one that appends to `history.jsonl`,
            # so the moment this pipeline committed to a SKU for this copy survives in
            # the audit trail. `identified` is where the card already is and where it
            # stays: `pushed` is not a state a card can wear any more, and passing it
            # here now raises `UnknownState` rather than silently flagging a position.
            #
            # THE FIVE IDENTITY KWARGS ARE GONE (identity-follows-sku.md §4.1, §4.2):
            # `sku`, `condition`, `set_name`, `rarity` and `name` are now `bind_sku`'s
            # own write, below, never `set_state`'s — this call moves STATE alone.
            # D253's `name=resolved.name_corrections.get(key)` retires with it: the
            # identity name is the row's by construction (`bind_sku` composes it
            # through `store/numbers.strip_name_suffix`), so there is nothing left for
            # a near-miss correction to do.
            #
            # THE STAMP RUNS OVER A WIDER SET THAN THE COUNT, so the two do not share one
            # increment: `pushed` is a commitment that a CSV row was written, and a copy past
            # the file's quantity has no row. Bumping it here would double-stage on the next
            # import, the failure `docs/GATES.md` records from the first post-import re-emit.
            if _tombstone(writable.inventory, key):
                moved.append(key)
                stamped = True
            else:
                stamped = writable.inventory.set_state(
                    key,
                    master.IDENTIFIED,
                    run=run_dir.name,
                )
            # THE ONE WRITER (§4.1). `bind_sku` reads `match.row` back out of
            # `writable.skus`, which the upsert above just put there, and refuses
            # `sku_unknown`/`game_mismatch` rather than writing a guess. A DISPUTING
            # POSITION NEVER REACHES THIS LOOP AT ALL — `_withhold_disputed` (review
            # finding, HIGH, on 1b5c90e5) already pulled it out of `match.positions`
            # before the CSV was even written, so every position seen here is one this
            # SKU's own evidence already agrees with.
            if entry is not None and not _settled(writable.inventory, key, match.sku):
                writable.inventory.bind_sku(
                    key,
                    match.sku,
                    bound_by=match.bind_act(key),
                    skus=writable.skus,
                    number_strategy=entry["join_key"],
                    expected_product_line=entry.get("product_line") or None,
                )
                _close_claim_note(writable, key)
            if not stamped:
                unstamped.append(key)
            else:
                stamped_count += 1
        copies = _count_sent(
            match, rooms, present, gone, stamped_count, ahead if match.sku in emitted else []
        )
        if copies and match.sku in emitted:
            # Incremented, not set: two runs can push copies of one SKU, and the second
            # must not erase the first. Re-emitting the SAME run adds nothing because
            # `pipeline/sendguard.py:unsent` takes these counts off the copies on hand,
            # so those copies are no longer `sendable` at all — the idempotence lives there
            # rather than in a special case here, and it is untouched by the stamp above:
            # that count reads the `Listing`, never which card was sent.
            writable.inventory.listing(match.sku, condition=match.condition).push(copies, send, match.live_out)
            pushed += copies
            pushed_skus += 1
            # THE PRICE THIS PRESS JUST PUT IN A FILE, RECORDED THE MOMENT THE PUSH IS
            # COUNTED — never a proposal, because this gate is the one that already
            # decides a row genuinely reached the file (D243). `emit`
            # tracks no prior asking price, so `replaced` is left unset rather than
            # guessed at.
            writable.postings.record(
                sku=match.sku,
                price=tcgcsv.format_price(priced_flat[match.sku]),
                source="emit",
                run=run_dir.name,
            )
    return pushed, pushed_skus, unstamped


def _after_single(
    args, say, resolved, run_dir, listed_skus, sub_skus, pushed, pushed_skus, queue_line, stages,
    repriced=0, disputed_positions=(), unstamped=(), took=False, skipped=(), moved=(), ahead=(),
) -> int:
    """What the single-run path says once its write has committed."""
    # ONLY WHEN SOMETHING REACHED A FILE. D54: the record is created by the first emit that
    # writes a row and is afterwards only ever added to. Writing it unconditionally is what
    # blanked it on every second press — and `reconcile` reads it, so a blank record made a
    # run that had emitted perfectly an hour ago refuse with "this run has emitted nothing".
    wrote_any = bool(listed_skus or sub_skus)
    if wrote_any:
        run_dir.record_emit(
            listed=listed_skus, sub_threshold=sub_skus, pushed=pushed
        )

    say("")
    say(f"pushed           {pushed} copy(ies) across {pushed_skus} SKU(s) -> "
        f"{master.PUSHED}")
    _report_withheld(disputed_positions, say)
    _report_unstamped(list(unstamped), say, skipped, moved)
    _report_file_ahead(ahead, getattr(args, "send_dir", None) or run_dir.directory, say)
    listings = ", ".join(f"{k} {v}" for k, v in stages.items() if v)
    if listings:
        say(f"listings         {listings}")
    # Restated here on purpose: this is the moment it is easiest to forget that cards are
    # still sitting in a box unlisted.
    say(f"standing queues  {queue_line}")
    say("")
    # NAMED OFF THE SHAPE THAT WAS ASKED FOR, because this line is an instruction. It told
    # the operator to import `import-listed.csv` whatever had been written, which is now
    # usually a file that does not exist.
    if args.split_threshold:
        listed_names = ", ".join(
            runs.import_listed_name(game) for game in resolved.joins
        ) or runs.IMPORT_LISTED
    elif args.split_games:
        listed_names = ", ".join(
            runs.import_merged_name(game) for game in resolved.joins
        ) or runs.IMPORT_MERGED
    else:
        listed_names = runs.IMPORT_MERGED
    if not wrote_any and repriced:
        # A FILE OF PRICE CHANGES ONLY: every row carries Add to Quantity 0, so no copy was
        # counted, and the file above is the one to send.
        say(f"price changes only — {repriced} card(s) already live, no copy added.")
        return 0
    if not wrote_any and took:
        say("copies taken off only — the file above is the one to send.")
        return 0
    if not wrote_any:
        # NOTHING NEW WENT ANYWHERE, AND SAYING SO IS THE POINT OF THIS BRANCH. Every copy
        # this run holds is already at `pushed`, so there is no row left to send and the
        # files on disk are the ones the first emit wrote. An operator who has just changed
        # `sub_threshold` or a price and pressed again is owed that sentence: the change
        # cannot reach TCGplayer through this run, because these copies have already been
        # sent under the old answer.
        #
        # EXIT 1, AS THE MERGED PATH DOES, WITH ITS SENTENCE. This branch exited 0 and
        # said "nothing new to send" while the merged path exited 1 and said "nothing to write",
        # so a shell caller got two answers to one question. The `no room` list above names
        # each card's own reason, as the merged path's list does.
        sent = runs.open_run(run_dir.directory).emitted
        say(merge.NOTHING_NEW)
        if sent:
            say(f"      {listed_names} is unchanged, from the emit at {sent.get('at', 'an earlier run')}.")
            say("      A price changed after an emit cannot travel this road; the copies "
                "are already sent.")
            say(f"next: banchi reconcile {run_dir.directory} <staged-export.csv>")
        return 1
    say(f"next: import {listed_names} to Staged in TCGplayer, "
        f"then Export From Staged and run")
    say(f"      banchi reconcile {run_dir.directory} <staged-export.csv>")
    return 0


# ------------------------------------------------------------------- one file, several runs


def _legacy_refusal(run_dir, say) -> bool:
    """Refuse a run still carrying `decisions.json`, by name, before anything is read (D86).

    UNCONDITIONAL, AND THE SAME SENTENCE ON BOTH PATHS. The single-run guard used to fire only
    while the corpus was EMPTY, and the merged path had no guard at all — so on a store with
    answers in it, a legacy file was silently ignored by one and never seen by the other.
    """
    legacy = run_dir.path(runs.DECISIONS)
    if not legacy.is_file():
        return False
    say(f"{legacy} is a legacy pricing file; run `banchi prices adopt --write` to fold "
        f"and retire it.")
    return True


def _resolve_one(run_dir, book, say, args):
    """One run resolved the way `run` resolves it, for the merged path. Returns None on refusal.

    `args` CARRIES THE SEND'S CAP AND NOTHING ELSE (D7, rewritten). A merged emit is ONE send,
    so the `--cap` on it applies to every leg — the alternative is legs capped differently
    inside one file, which is exactly the per-run-against-a-global-cap defect D86 measured.

    NO DEFAULT, DELIBERATELY. It was `args=None`, which read as "no cap" — so a caller that
    forgot the argument made one leg of a capped send uncapped, silently, with nothing raised
    and the file written. Harmless while `policy.live_cap` sat behind it and answered anyway;
    a hole once the flag became the only door. Required now, so the mistake is a TypeError at
    the call rather than a quantity in a spreadsheet.
    """
    if _legacy_refusal(run_dir, say):
        return None
    try:
        plan = resolve.exports_for(run_dir, None)
    except join.EmptyCatalog as refusal:
        say(f"{run_dir.name}: {refusal}")
        _screen_says(say, _NO_CARD_LIST_SENTENCE)
        return None
    except resolve.DisownedRun as refusal:
        _refused(say, refusal.sentence, f"Run {run_dir.name}")
        return None
    policy = book.policy_for(run_dir.name)
    try:
        return resolve.load(
            run_dir,
            plan.by_game,
            rule=pricing.Rule.parse(policy["rule"]),
            basis=pricing.check_basis(policy["basis"]),
            threshold=pricing.check_threshold(policy["threshold"]),
            # THE SEND'S OWN CAP, AND THE ONLY PLACE ONE IS NAMED (D7, amended 2026-09-08).
            # `--cap N` or nothing; the standing policy key that used to sit between them is
            # deleted, and a store still holding one is refused when the corpus is opened.
            live_cap=_cap_for(args),
            quantities=_quantities_for(args),
            review_below=run_dir.manifest.get("review_below_confidence", routing.CONFIDENCE_LOW),
            for_send=True,
        )
    except join.EmptyCatalog as refusal:
        say(f"{run_dir.name}: {refusal}")
        _screen_says(say, _NO_CARD_LIST_SENTENCE)
        return None
    except resolve.DisownedRun as refusal:
        _refused(say, refusal.sentence, f"Run {run_dir.name}")
        return None


def _say_left(places, snapshot, say) -> None:
    """Count the cards among `places` that the send leaves in Review, by what takes each up
    (`cli/resolve.py` `send_leaves`)."""
    from server import pipeline_routes

    leaves = resolve.send_leaves(snapshot)
    why = Counter(leaves(snapshot.inventory.cards.get(place)) for place in places)
    for reason, words in (
        (pipeline_routes.WAITS_FOR_JOIN, "waits for Join Again: {} card(s) not sent until it is pressed"),
        (pipeline_routes.WAITS_FOR_ANSWER, "waits for an answer: {} card(s) not sent until answered on Review"),
        (pipeline_routes.NO_CARD_LIST, "no card list: {} card(s) not sent"),
    ):
        if why[reason]:
            say(words.format(why[reason]))


def _say_unjoined(run_dirs, resolved_by_run, snapshot, say) -> None:
    """A send of several batches goes on without a card whose batch has to be joined again, where a send
    of one batch refuses (`unjoined_owed`). Each such card is named. The JSON line is what the send's
    receipt reads (`server/send_routes.py` `_unjoined_places`): the places, and each batch with what its
    Join Again press needs. A card in several batches is asked of the newest."""
    import json

    batch_of = {
        position: run_dir
        for run_dir in run_dirs
        for position in resolved_by_run[run_dir.name].queued_positions
        if not _recorded(snapshot, position)
    }
    if not batch_of:
        return
    waiting = sorted(batch_of)
    places = [join.said_place(snapshot.inventory, *key.split("/")) for key in waiting]
    say(f"not sent         {len(places)} card(s) whose batch has to be joined again: {'; '.join(places)}")
    batches = [
        _join_press(run_dir, mine, snapshot)
        for run_dir in run_dirs
        if (mine := [key for key in waiting if batch_of[key] is run_dir])
    ]
    say(json.dumps({"send_unjoined": {"places": places, "batches": batches}}))


def _say_gone(resolved, say) -> None:
    """SEND THE REST: name each card the run held that the store no longer has, by its
    last-known name. The sentence is for the person; the JSON line is what the send's receipt
    reads (`server/send_routes.py:_summary`'s `gone`)."""
    import json

    if resolved.stood_down:  # D37: named, never dropped in silence
        say(f"closed on Review: {len(resolved.stood_down)} card(s) not sent until brought back")
    gone = list(resolved.gone)
    if not gone:
        return
    names = [g["name"] for g in gone]
    say(resolve.gone_sentence(names))
    say(json.dumps({"send_gone": {"names": names, "cids": [g["cid"] for g in gone]}}))


def _bucket_files(game, group, split_threshold):
    """[(filename, rows)] for one game's slice of a merged plan.

    ONE FILE UNLESS `--split-threshold` IS ASKED FOR, which is the default this command
    exists to have. The pair it splits into is the pair the single-run path writes under the
    same flag, so an operator who wants the old shape gets the old NAMES too — a file called
    something else would not be the thing they asked for.

    `game` IS `None` WHEN THE GAMES ARE NOT BEING KEPT APART. The per-game name helpers take
    a game and answer the un-suffixed name for the default one, which is the right answer
    here as well: a file spanning every game in the send is the one `import-listed.csv`.
    """
    if not split_threshold:
        return [(runs.import_merged_name(game), group)]
    return [
        (
            runs.IMPORT_LISTED if game is None else runs.import_listed_name(game),
            [row for row in group if not row.sub_threshold],
        ),
        (
            runs.IMPORT_SUBTHRESHOLD
            if game is None
            else runs.import_subthreshold_name(game),
            [row for row in group if row.sub_threshold],
        ),
    ]


def run_merged(args, say) -> int:
    """`emit` over several runs. The deleted-box events are read once for the whole send."""
    with resolve.deleted_read_once():
        return _run_merged(args, say)


def _run_merged(args, say) -> int:
    """`banchi emit <run> <run> ...` — one import file over several runs (D86).

    THE DEDUPE IS WHY THIS IS NOT A CONCATENATION OF THE FILES `emit` ALREADY WROTE, and the
    cap was the other half until the standing one went (D7, amended 2026-09-08). A card in
    three boxes is ONE row because the union of positions is deduped on `(box, index)`,
    which holds whether or not this send asked for a cap. When it does ask, the figure is
    still spent once across the send rather than once per leg — which is D86's measurement
    and the reason `--cap` reaches every leg through one `_cap_for`.
    `pipeline/join.py:SkuMatch.add_to_quantity` spends `live_cap - copies_out` per RUN against a
    cap that is global, so runs joined before either emitted each believe the whole cap is
    theirs. Measured on this store: five SKUs' per-run claims summed past four, and two reached
    `pushed: 6` against a cap of 4. `pipeline/merge.py` re-derives the figure over the union;
    this command writes the file and the store.

    IT REFUSES EXACTLY WHAT THE SINGLE-RUN PATH REFUSES, per run, before anything is written —
    an unresolved queue, an unanswered no-market-data card, a sub-threshold bucket with no
    disposition. What it adds is one refusal of its own: two runs carrying different per-run
    policy overrides, which one file cannot honour.
    """
    # BEFORE ANY RUN IS RESOLVED, which is what makes it the plan's basis (`_listing_basis`).
    basis = _listing_basis()
    try:
        book = _priced_corpus(args, say)
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    except (
        decisions.MalformedDecisions,
        pricing.UnknownRule,
        pricing.UnknownBasis,
        pricing.InvalidThreshold,
    ) as exc:
        _prices_unreadable(say, exc)
        return 1
    # OLDEST FIRST, WHICH DECIDES WHICH COPIES GO. Run names are date-prefixed, so this is
    # chronological; `merge.plan` slices the cap off the front of the union, so the copies that
    # reach the file are the ones that have been waiting longest.
    dirs = [runs.open_run(path) for path in args.run_dir]
    dirs.sort(key=lambda d: d.name)
    if len({d.name for d in dirs}) != len(dirs):
        say("the same run was named twice")
        return 1

    store = Store()
    snapshot = store.read()

    resolved_by_run: "OrderedDict[str, object]" = OrderedDict()
    policies = {}
    matched = set()
    # ACROSS EVERY LEG, BEFORE THE MERGE. Each run's own matches are withheld against the
    # LIVE store the moment they are resolved — `_withhold_disputed`'s docstring covers why
    # this has to happen before `merge.plan` ever reads `report.matches` (review finding,
    # HIGH, on 1b5c90e5). NAMED `disputed_positions`, never `withheld` — `run`'s own
    # docstring above says why the word is reserved for D86's corpus-level SKU set.
    disputed_positions: List[dict] = []
    read_places: Set[str] = set()  # each card once, however many runs hold it
    for run_dir in dirs:
        resolved = _resolve_one(run_dir, book, say, args)
        if resolved is None:
            say("REFUSING to write. Nothing was written.")
            return 1
        _say_gone(resolved, say)
        disputed_positions.extend(_withhold_disputed(resolved, snapshot))
        unheld = _unheld_positions(resolved, snapshot)
        if unheld:
            _refuse_unheld(run_dir.name, unheld, snapshot.inventory, say)
            return 1
        read_places.update(resolved.claims_read)
        resolved_by_run[run_dir.name] = resolved
        policies[run_dir.name] = book.policy_for(run_dir.name)
        matched |= set(resolved.matches)
        for game_join in resolved.joins.values():
            if not game_join.report.ok:
                say(f"{run_dir.name}: output suppressed; unmatched must be reported first")
                for reason in game_join.report.blocking_reasons:
                    say(f"  - {reason}")
                say("REFUSING to write. Nothing was written.")
                _screen_says(say, _UNMATCHED_SENTENCE.format(where=_places([resolved], snapshot.inventory)))
                return 1

    # ONE ENTRY PER CARD: each run whose table holds a card withholds it again, and the receipt, the log
    # and the queue write each count cards.
    disputed_positions = list({item["key"]: item for item in disputed_positions}.values())
    _say_disputed(disputed_positions, book, say)
    # THE WITHHELD POSITIONS' QUEUE ENTRY, WRITTEN NOW, IN ITS OWN TRANSACTION — `run`'s
    # own comment above says why: whatever else reads a queued position back off disk
    # (nothing does inside `run_merged` today, but `run`'s "missing" check is the proof
    # this ordering matters the moment something does) must never run before it lands.
    if disputed_positions:
        with store.write() as writable:
            _queue_withheld(writable, disputed_positions)
    _say_left(read_places, snapshot, say)
    _say_unjoined(dirs, resolved_by_run, store.read(), say)
    # THE DOUBLE-SEND GUARD, OVER THE UNION OF EVERY LEG (`_apply_guard` says why the union).
    # Applied to the legs BEFORE `merge.plan`, which takes the tightest `asked` any leg names.
    legs_by_sku: "OrderedDict[str, list]" = OrderedDict()
    for resolved in resolved_by_run.values():
        for sku, match in resolved.matches.items():
            legs_by_sku.setdefault(sku, []).append(match)
    now = Store().read()
    try:
        guarded = _apply_guard(
            _live_guard(args), legs_by_sku, now.inventory, now.ledger, now.stood_down()
        )
    except GuardRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _unreadable_live(say)
        return 1
    # A COPY THAT SOLD AFTER THE PLAN WAS READ LEAVES EVERY LEG BEFORE `merge.plan` (D59).
    snapshot = store.read()
    planned_out = _drop_departed(
        [match for legs in legs_by_sku.values() for match in legs], snapshot.inventory
    )
    _report_unstamped([], say, planned_out)

    choice = book.scoped_to(matched)
    say(f"send             {len(dirs)} run(s): {', '.join(d.name for d in dirs)}")
    say(f"prices           {files.prices_path()}")
    say(f"                 {choice.describe}")

    try:
        merged_plan = merge.plan(resolved_by_run, choice, policies)
    except (merge.Disagreement, join.Undecided, join.OutputSuppressed) as refusal:
        say(str(refusal))
        say("REFUSING to write. Nothing was written.")
        _screen_says(
            say,
            _disagreement_sentence(refusal.setting, book, resolved_by_run, snapshot.inventory)
            if isinstance(refusal, merge.Disagreement)
            else "A card on this list still needs a price decision, so nothing was sent. Set it on Pricing.",
        )
        return 1

    # A LISTING ROW WRITES OVER THE PRICE TCGPLAYER SHOWS: a card whose live price moved since the screen
    # showed it leaves the press here, and the plan is made again so its rows, claims and counts agree.
    try:
        moved_listing = _leave_out_moved(
            args,
            guarded,
            {row.sku: (row.match.name, row.price) for row in merged_plan.skus if row.match.add_to_quantity > 0},
            pricing.check_threshold(book.policy_for()["threshold"]),
            legs_by_sku,
        )
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    if moved_listing:
        merged_plan = merge.plan(resolved_by_run, choice, policies)

    # NAMED BEFORE THE EMPTY CHECK BELOW, so a send the guard trimmed to nothing still says
    # which cards TCGplayer already holds. `room` ignores `asked`, so this is the unguarded
    # figure over the merged union.
    typed = _quantities_for(args)
    trimmed_out = _say_guard(
        guarded,
        {row.sku: _would(row.match, typed) for row in merged_plan.skus},
        {row.sku: row.match.name for row in merged_plan.skus},
        say,
    )

    rows = merged_plan.rows(listed_only=args.listed_only)
    for heading, has_market in (("no market price", False), ("no price to use", True)):
        _say_no_price(
            [
                (row_sku, next(iter(resolved_matches_named(resolved_by_run, row_sku)), row_sku))
                for row_sku, why in merged_plan.dropped.items()
                if why == merge.NO_PRICE_YET and merged_plan.matches[row_sku].has_market_data is has_market
            ],
            say,
            heading,
        )
    # THE PRICE-ONLY ROWS OVER THE MERGED PLAN (the owner's ruling, 2026-09-24). Each is the
    # plan's own row with `add_to_quantity` 0, so `merge.import_rows` writes it as Add to
    # Quantity 0 at the plan's price, with no second code path.
    try:
        changes, left, moves = _price_changes(
            args,
            guarded,
            {
                row.sku: (row.match.name, row.price)
                for row in merged_plan.skus
                if row.match.add_to_quantity == 0
            },
            {
                row.sku: (row.match.name, row.price)
                for row in merged_plan.skus
                if row.match.add_to_quantity > 0
            },
            pricing.check_threshold(book.policy_for()["threshold"]),
            say,
            left_out=moved_listing,
            headers={
                game: game_join.catalog.header
                for one in resolved_by_run.values()
                for game, game_join in one.joins.items()
            },
        )
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    changes = _keep_listed(
        changes, {row.sku for row in merged_plan.skus if row.sub_threshold}, args, say
    )
    changed = {change.sku for change in changes}
    suggested_rows = _suggested_rows(changes)
    # A KEPT SUGGESTION IS FILED FROM THE LIVE ROW, so the plan's own row for that SKU stays out.
    kept = {row.sku for row in suggested_rows}
    rows = rows + [row for row in merged_plan.skus if row.sku in changed and row.sku not in kept]
    rows = rows + suggested_rows
    # A HOLD TAKES ITS LIVE COPIES OFF (D100, the owner's ruling), one row per held SKU, filed
    # with the plan's rows by `_Take`'s own shape.
    try:
        takes, blocked, notes = _takeoffs(
            list(resolved_by_run.values()), book.holds_for_run(dirs[-1].name).withheld(), snapshot.inventory, args
        )
    except PriceRefused as refusal:
        say(f"REFUSING to write: {refusal}. Nothing was written.")
        _price_unused(say, refusal)
        return 1
    if blocked:
        return _refuse_no_read(blocked, say)
    _say_take_notes(notes, say)
    rows = rows + list(takes.values())
    cut_back = (
        [(row.sku, row.match.name) for row in merged_plan.rows() if row.sub_threshold]
        if args.listed_only
        else []
    )
    if not rows:
        # A PRICE LEFT OUT BECAUSE TCGPLAYER MOVED IT IS NAMED EVEN WHEN NOTHING ELSE GOES.
        _say_prices(changes, left, moves, args, say)
        # EVERY LEFT-OUT CARD IS NAMED BEFORE THE REFUSAL (R4 F3), a trim as a trim (R6-3), and
        # the refusal is worded as one run words it (R6-5, R6-9). A card with no price was
        # named above, so it is not named twice.
        needs_price = sum(1 for why in merged_plan.dropped.values() if why == merge.NO_PRICE_YET)
        left_out = [
            (sku, merge.LIVE_ALREADY if sku in trimmed_out and why != sendguard.ALL_BOUGHT else why)
            for sku, why in merged_plan.dropped.items()
            if why != merge.NO_PRICE_YET
        ]
        bought_names = [
            next(iter(resolved_matches_named(resolved_by_run, sku)), sku)
            for sku, why in left_out
            if why == sendguard.ALL_BOUGHT
        ]
        if cut_back or needs_price or bought_names:
            live_names = [
                next(iter(resolved_matches_named(resolved_by_run, sku)), sku)
                for sku, why in left_out
                if why == merge.LIVE_ALREADY
            ]
            capped = sum(
                1 for sku, _why in left_out
                if merged_plan.matches.get(sku) is not None and merged_plan.matches[sku].capped
            )
            return _say_empty(left_out, cut_back, needs_price, live_names, capped, bought_names, say)
        say(merge.NOTHING_NEW)
        for sku, why in left_out:
            say(f"  {sku} — {why}")
        return 1
    # A PRICED CARD `--listed-only` LEAVES UNDER THE CUT-OFF IS NAMED (R6-6), as one run names it.
    _say_under_cut(cut_back, say)

    # A SKU THAT ADDS NOTHING IS NAMED WHETHER OR NOT ANYTHING ELSE WRITES, which the branch
    # above did only in the total case. `MergedSku.rows()` filters `add_to_quantity == 0` out
    # of the file, so before this a PARTIAL send — ten SKUs going, forty adding nothing —
    # wrote the file, reported `import  10 row(s)` and named the forty NOWHERE. That is the
    # silent drop `CLAUDE.md` forbids by name, reached by the ordinary press.
    #
    # THE SINGLE-RUN PATH ALREADY DID THIS and the two had simply diverged: `no room` above
    # walks `report.at_cap` and prints `match.nothing_to_add` per SKU. This is that block over
    # the merged plan, reading the same property off the merged match so the two answers
    # cannot differ.
    silent = [row for row in merged_plan.skus if row.match.add_to_quantity == 0]
    if silent:
        say("")
        say(f"{'no room':<16} {len(silent)} SKU(s) matched and added nothing")
        for row in silent[:8]:
            say(f"{'':<16} {row.sku} — {_adds_nothing(row.sku, row.match, trimmed_out)}")
        if len(silent) > 8:
            say(f"{'':<16} ...and {len(silent) - 8} more")

    corrected = [row for row in merged_plan.skus if row.over_cap]
    if corrected:
        # NAMED AND NOT COUNTED (D59). A row whose per-run claims summed past the cap is a row
        # a concatenation would have over-listed, and the operator is entitled to know which.
        say("")
        say(f"cap              {len(corrected)} SKU(s) the runs separately over-claimed:")
        for row in corrected[:8]:
            say(f"  {row.sku} {row.match.name} — runs claim {row.claimed}, "
                f"{row.match.add_to_quantity} can go")
    # THE SEND'S OWN QUANTITIES, READ OFF THE MERGED MATCH so the figure named is the one
    # spent across the union and not any one leg's (D7, amended 2026-09-11).
    _say_quantities(
        _quantities_for(args), {row.sku: row.match for row in merged_plan.skus}, say
    )
    _say_prices(changes, left, moves, args, say)
    _say_takeoffs(takes, say)

    by_game = {None: rows}
    if args.split_games:
        by_game = OrderedDict(
            (game, [row for row in rows if row.game == game])
            for game in merge.games_in(rows)
        )

    # THE HEADER IS THE CATALOG'S, AND A MERGED FILE NEEDS ONE. Every game's export is read
    # into a catalog carrying its own column list; TCGplayer's format is fixed in practice, so
    # they agree — but a file whose rows came from two different headers is malformed in a way
    # no reader here would notice, so it is checked rather than assumed. The newest run that
    # holds a game is where that game's header comes from, for `_merged_match`'s reason.
    catalogs = {}
    for name in resolved_by_run:
        for game, game_join in resolved_by_run[name].joins.items():
            catalogs[game] = game_join.catalog
    # A GAME NO RUN HOLDS (a kept suggestion's or a take-off's) is written with a sent game's header.
    for game in merge.games_in(rows):
        catalogs.setdefault(game, next(iter(catalogs.values()), _NO_JOIN.catalog))

    say("")
    written = []
    for game, group in by_game.items():
        if not group:
            continue
        # RENAMED FROM `games` (it shadowed the `pipeline.games` module import for the
        # REST OF THIS FUNCTION — Python scopes a name assigned anywhere in a function to
        # the whole function body, so the later `games.get(row.game)` calls below picked up
        # whatever list this loop last bound rather than the module, and raised
        # `AttributeError: 'list' object has no attribute 'get'` the moment a real send hit
        # them — caught by `make harness`'s T7, not by this lane's own self-test, which
        # never sent a merged file spanning more than one game).
        games_here = merge.games_in(group)
        headers = {tuple(catalogs[one].header) for one in games_here if one in catalogs}
        if len(headers) > 1:
            say("REFUSING: these games' exports carry different columns, and one file needs")
            say(f"one header. Re-run with --split-games. ({', '.join(games_here)})")
            _screen_says(say, _ONE_HEADER_SENTENCE)
            return 1
        catalog = catalogs[games_here[0]]
        # THE SPLIT IS OVER THE ONE PLAN AND NEVER A SECOND ONE. `merged_plan` spent the cap
        # over the union of positions once; filing the rows into two files after the fact
        # cannot change a quantity, which is exactly why the split is applied HERE and not by
        # planning the two buckets separately.
        for name, bucket in _bucket_files(game, group, args.split_threshold):
            if not bucket:
                # D54's EMPTY GUARD, WHICH THE MERGED PATH NEEDS THE MOMENT IT CAN SPLIT. A
                # send whose every row is above the threshold would otherwise write a
                # header-only `import-subthreshold.csv` over an earlier good one.
                continue
            target = _out(dirs[-1], name, args)
            csv_rows = merge.import_rows(bucket)
            try:
                # `write_import` OWNS THE DUPLICATE-SKU GATE, and it is reused rather than
                # restated. `merge.plan` is keyed by SKU so two rows with one `TCGplayer Id`
                # cannot be built here — and a property nothing checks is a comment, which is
                # exactly what that function exists to stop this file from writing.
                join.write_import(catalog, target, csv_rows)
            except join.OutputSuppressed as refusal:
                say(f"REFUSING: {refusal}. Nothing more was written.")
                _screen_says(say, "Two rows for one card would have gone in the file, so nothing was sent.")
                return 1
            copies = sum(max(0, row.match.add_to_quantity) for row in bucket)
            say(f"import           {len(csv_rows)} row(s), {copies} card(s) -> {target}")
            written.append((target, bucket))

    # --------------------------------------------------------------------- the store
    #
    # ONE PASS OVER THE MERGED PLAN, AND THE COPY BELONGS TO THE RUN THAT HOLDS IT. Every
    # position is in exactly one run, so `set_state` still stamps the run it came from — the
    # audit trail is unchanged. What is merged is the COUNT that reaches the file, spent once
    # over the union, so two runs cannot both count the same room toward `pushed`.
    pushed = 0
    pushed_skus = 0
    # A PRICE-ONLY ROW IS NOT SHIPPED: it adds no copy, so it stamps no copy and raises no
    # count. Its posting is `_record_prices`, below.
    shipped = {row.sku for _, group in written for row in group} - changed
    going = {
        row.sku: int(row.match.add_to_quantity)
        for row in merged_plan.skus
        if row.sku in shipped and row.match.add_to_quantity > 0
    }
    skipped: List[str] = []
    moved: List[str] = []
    ahead: List[str] = []
    cmd_prices.start_prices_file()  # before the store write: see the helper
    try:
        with store.write() as writable:
            _claim_or_refuse(writable, going, basis, args, sorted(changed), list(takes))
            pushed, pushed_skus, unstamped = _stamp_merged(
                writable, merged_plan, shipped, resolved_by_run, skipped, moved, ahead,
                _pool_rooms(
                    writable,
                    {row.sku: row.match for row in merged_plan.skus if row.sku in going},
                ),
                getattr(args, "send_claim", None),
            )
            _record_prices(writable, changes, ",".join(d.name for d in dirs))
            queue_line = writable.queue_summary
            stages = writable.inventory.listing_counts()
    except SendClaimRefused as refusal:
        _say_claim_refusal(refusal, args, say)
        return 1
    # THE RUN'S EMIT RECORD NAMES THE SKUS THAT ADDED A COPY (D54), never a price-only row.
    copied = [(target, [row for row in group if row.sku not in changed and row.sku not in takes]) for target, group in written]
    return _after_merged(
        dirs, copied, pushed, pushed_skus, queue_line, stages, say, disputed_positions, unstamped, skipped, moved, ahead,
        getattr(args, "send_dir", None) or dirs[-1].path(""),
    )


def _stamp_merged(
    writable, merged_plan, shipped, resolved_by_run, skipped=None, moved=None, ahead=None, rooms=None, send=None
):
    """The merged write: stamp every copy once, count the sent ones. `(pushed, skus, unstamped)`;
    `skipped`, `moved`, `ahead`, `rooms` and `send` as in `_stamp_single`."""
    skipped = [] if skipped is None else skipped
    moved = [] if moved is None else moved
    ahead = [] if ahead is None else ahead
    pushed = 0
    pushed_skus = 0
    unstamped: List[str] = []
    for row in merged_plan.skus:
        if row.sku not in shipped:
            continue
        stamped_count = 0
        present: List[str] = []
        gone: List[str] = []

        # THE SKU TABLE FILL, ONCE PER SKU (identity-follows-sku.md §4.2's own row for
        # this command). `row.match.row` is the NEWEST leg's export row
        # (`pipeline/merge.py:_merged_match`, "THE ROW IS THE NEWEST LEG'S") — the same
        # row `bind_sku` reads back below, put into `writable.skus` first, in the same
        # transaction, as its own docstring requires of every caller. `row.game` is
        # `MergedSku`'s own field (`pipeline/merge.py`), never re-derived.
        entry = games.get(row.game) if row.game else None
        if entry is not None:
            newest_run = row.legs[-1].run
            source = resolved_by_run[newest_run].joins[row.game].source
            at, source_name = _skus_stamp(source)
            skus_walk.apply_rows(
                [row.match.row], at=at, source=source_name,
                skus=writable.skus, events=writable.inventory.events,
            )

        # ONE PASS PER POSITION, NOT PER LEG, AND THE DEDUPE IS THE COUNT. Box 3 has been
        # joined three times on this machine, so its cards are in three of this send's
        # runs and every one of them carries the same `(box, index)`. Walking the legs
        # naively stamped each copy once per leg and counted it toward `pushed` each time
        # — measured against a cleared ledger, that pushed 11 SKUs past the cap of 4 where
        # three separate emits pushed 2. The merged path was WORSE than the thing it
        # exists to fix, which is what a head-to-head against the old path is for.
        #
        # THE FIRST LEG HOLDING A COPY OWNS IT, and legs are in run order, so the stamp
        # names the oldest run that could have listed it — the same first-come rule
        # `merge.plan` spends the cap by.
        owner = {}
        for leg in row.legs:
            for position in leg.match.uncommitted_positions:
                key = master.position_key(position.box, position.index)
                owner.setdefault(key, (leg.run, position))
        for key, (run_name, _position) in owner.items():
            # THE FIVE IDENTITY KWARGS ARE GONE, exactly as in `_stamp_single` above —
            # `bind_sku` below is the one writer now, and D253's `name_corrections` read
            # retires with it.
            if _left(writable.inventory, key):
                skipped.append(key)
                gone.append(key)
                continue
            present.append(key)
            if _left_alone(writable.inventory, key, row.sku):
                stamped_count += 1
                continue
            if _tombstone(writable.inventory, key):
                moved.append(key)
                stamped = True
            else:
                stamped = writable.inventory.set_state(
                    key,
                    master.IDENTIFIED,
                    run=run_name,
                )
            # A DISPUTING POSITION NEVER REACHES THIS LOOP EITHER — `_withhold_disputed`
            # already pulled it out of `leg.match.positions` for every leg, before
            # `merge.plan` ever built `row` (review finding, HIGH, on 1b5c90e5).
            if entry is not None and not _settled(writable.inventory, key, row.sku):
                writable.inventory.bind_sku(
                    key,
                    row.sku,
                    bound_by=row.match.bind_act(key),
                    skus=writable.skus,
                    number_strategy=entry["join_key"],
                    expected_product_line=entry.get("product_line") or None,
                )
                _close_claim_note(writable, key)
            if not stamped:
                unstamped.append(key)
            else:
                stamped_count += 1
        # THE MERGED MATCH'S QUANTITY IS THE FILE'S, spent once over every leg (`merge.plan`).
        copies = _count_sent(row.match, rooms, present, gone, stamped_count, ahead)
        if copies:
            writable.inventory.listing(row.sku, condition=row.match.condition).push(copies, send, row.match.live_out)
            pushed += copies
            pushed_skus += 1
            # THE MERGED PLAN'S OWN PRICE, THE SAME `row.price` `merge.import_rows` WROTE
            # INTO THE CSV CELL — never recomputed (D243). `run` names
            # every run that contributed a leg to this SKU, since a merged send has no
            # single run of its own.
            writable.postings.record(
                sku=row.sku,
                price=tcgcsv.format_price(row.price),
                source="emit-merged",
                run=",".join(sorted({leg.run for leg in row.legs})),
            )
    return pushed, pushed_skus, unstamped


def _after_merged(
    dirs, written, pushed, pushed_skus, queue_line, stages, say, disputed_positions=(), unstamped=(), skipped=(), moved=(), ahead=(), where=None
) -> int:
    """What the merged path says once its write has committed."""
    # THE RECEIPT IS PER RUN AND ADDS, NEVER SUBTRACTS (D54). Each run in the send records the
    # SKUs it contributed, so `reconcile` on any of them still knows what it sent.
    for run_dir in dirs:
        own = sorted(
            row.sku
            for _, group in written
            for row in group
            if any(leg.run == run_dir.name for leg in row.legs)
        )
        if own:
            run_dir.record_emit(listed=own, sub_threshold=[], pushed=pushed)

    say("")
    say(f"pushed           {pushed} copy(ies) across {pushed_skus} SKU(s) -> {master.PUSHED}")
    _report_withheld(disputed_positions, say)
    _report_unstamped(list(unstamped), say, skipped, moved)
    _report_file_ahead(ahead, where or dirs[-1].path(""), say)
    listings = ", ".join(f"{k} {v}" for k, v in stages.items() if v)
    if listings:
        say(f"listings         {listings}")
    say(f"standing queues  {queue_line}")
    say("")
    say("next: import the file above to Staged in TCGplayer, then Export From Staged and run")
    say(f"      banchi reconcile {dirs[-1].path('')} <staged-export.csv>")
    return 0
