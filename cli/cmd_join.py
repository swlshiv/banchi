"""`banchi join <run-dir>` — resolve identifications against the export. Free.

Free and re-runnable, which is what makes the rest of the design affordable: clear a review,
refresh the export, change the rule, run it again. Nothing here spends money and nothing here
writes an import file.

WHAT IT PRODUCES. The report, in both directions and in full. The standing queues, updated
with every card that did not list. And the corpus, `inventory/prices.json`, seeded with every
SKU the catalog has no price for (D86) — `emit` refuses until each of those is answered.

REVIEWS DO NOT BLOCK. An unresolved card sits at a known position in a box: it is not lost
and it is not urgent, and holding 400 good cards hostage to 7 ambiguous ones is the wrong
trade (v2 §5.6). What the hard rule actually demands is that unmatched be reported in both
directions BEFORE any output exists, and that is exactly the order here — this command
reports and queues, and `emit` is a separate command that runs afterwards.

THE EXPORT'S AGE IS A WARNING, NEVER A REFUSAL. A stale export is a judgment call, and a
hard stop on a snapshot's age would block a legitimate run for a reason already on screen.
"""

from __future__ import annotations

import contextlib
import json
import os
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from cli import cmd_prices, resolve, runs
from pipeline import corpus, decisions, games, join, pricing, routing, tcgcsv, worklist
from pipeline import readings as readings_walk
from pipeline import selection as selection_mod
from pipeline import skus as skus_walk
from store import master, queues
from store import files
from store import readings as readings_store
from store.session import Store

STALE_EXPORT_DAYS = 7

#: The words of the line a join prints when it recorded nothing (`record_join`). It still exits 0, so
#: `POST .../join` knows it by these words and answers the screen's `NOT_RECORDED_LINE`.
ADDED_MID_JOIN = "card(s) were added to this run while it joined"
NOT_RECORDED_LINE = (
    "Cards were added to this run while it matched, so the match was not recorded. Press Join Again."
)


def _skus_stamp(source: dict) -> Tuple[int, str]:
    """`(at, source)` for `pipeline/skus.py:apply_rows` — see `cli/cmd_emit.py`'s own copy
    of this function for the full argument. Duplicated rather than imported: no file in this
    lane's fence is a shared home for it, and this repo's own idiom for a one-line stamp
    parse (`pipeline/corpus.py`, `cli/cmd_reprice.py`) is already to inline
    `datetime.fromisoformat` at each call site rather than share one helper."""
    name = Path(str(source["path"])).name
    at = skus_walk.stamp_of(name)
    if at is None:
        at = int(datetime.fromisoformat(str(source["mtime"])).timestamp())
    return at, name


def _keys_from(raw) -> Optional[Tuple[str, ...]]:
    """`--keys 3/1,3/2` and `--keys 3/1 --keys 3/2` are the same list — `identify`'s own
    comma-or-repeat rule (`cli/cmd_identify.py:_numbers`), reused here rather than restated.

    VALIDATED THROUGH `pipeline/selection.py:_keys_of`, the SAME reader `identify`'s `--keys`
    and the wire's `keys` term already go through: the `box/index` shape, the dedup, the
    `MAX_KEYS` bound and the sort order are one rule rather than a second copy of it.
    """
    if not raw:
        return None
    flat = [
        part.strip()
        for chunk in raw
        for part in str(chunk).split(",")
        if part.strip()
    ]
    return selection_mod._keys_of(flat) if flat else None


def _reason_counts(resolved: resolve.Resolved) -> Counter:
    """What this run would put in the standing queues, counted by reason code.

    Read off `entries_for` rather than off the reports directly, so the preview counts the
    entries that would actually be WRITTEN — pre-join failures included. A preview built
    from a different source than the write is a preview that can be wrong in the one way
    that matters.

    Raw reason strings, never a friendly gloss. `app/src/ReviewQueue.tsx` carries the only
    label table in the product and says in its own comment that nothing keeps it in step
    with the Python constants; a second table here would be a third vocabulary with even
    less holding it together, which is exactly the drift D16 exists to catch.
    """
    main, parked = resolve.entries_for(resolved)
    return Counter(entry.reason for entry in main + parked)


def _counts_block(say, counts: Counter, indent: str = "                   ") -> None:
    for reason, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        say(f"{indent}{reason:<34} {count}")


# MOVED TO `pipeline/pricing.py` ON 2026-09-07, and delegated rather than duplicated. A
# markdown's `survey.json` needs the identical figures — the lens shipped `presets: {}` until
# then, so every preset button there filled nothing while still writing the store's standing
# rule — and two copies of the arithmetic is two doors that drift. The names are re-exported
# because this module's callers already spell them here.
PRESETS = pricing.PRESETS


def _pricing_table(run_dir, resolved, choice, snapshot):
    """`pricing.json` — every SKU this run matched, with everything needed to price it.

    WRITTEN BY `join` AND BY NOTHING ELSE, from the values it has already computed. The
    alternative was a server route that re-ran `resolve.load` per request, which re-parses
    the export, re-reads the store and SHA-256s every photograph in the box (D36) — seconds
    per call, for a screen that polls nothing but is opened repeatedly.

    IT IS DATA BECAUSE A SCREEN READS IT. `report.txt` beside it is prose written for a
    person and cannot be parsed back without inventing a format nothing owns; this file
    carries each export row VERBATIM under `row`, so the screen shows what the CSV says
    rather than what an intermediate layer decided the CSV meant.
    """
    skus = []
    for game_join in resolved.joins.values():
        report = game_join.report
        below = set(report.below_threshold.skus)
        unpriced = {m.sku for m in report.no_market_data}
        listing_of = snapshot.inventory.listings
        for match in report.matches.values():
            record = listing_of.get(match.sku)
            # THE ROW IS COMPOSED IN ONE PLACE (`pipeline/worklist.py`), because a join is
            # no longer its only writer: `server/pipeline_routes.py` composes the same row
            # for a SKU a review answer stamped onto a card that no table names. Twenty
            # fields with four arithmetic ones among them is not a shape to describe twice.
            row = worklist.sku_row(
                match,
                game_join.game,
                worklist.bucket_for(
                    match,
                    below=match.sku in below,
                    unpriced=match.sku in unpriced,
                ),
                None
                if record is None
                else {
                    "pushed": record.pushed,
                    "staged": record.staged,
                    "live": record.live,
                    "sold_here": record.sold_here,
                },
            )
            # EACH PLACE NAMES THE CARD IT WAS MADE FROM. A later Remove Card or move puts another card at
            # that place, and the pricing screens follow this one (`server/pipeline_routes.py` `_follow_table_cards`).
            for at in row["positions"]:
                read = resolved.join_reads.get(master.position_key(at["box"], at["index"]))
                if read is not None and read.cid:
                    at["cid"] = read.cid
            skus.append(row)

    # Market descending, and `None` last. The sort is the hierarchy on the screen — there are
    # no price type-size bands, because `ReviewQueue.css`'s own comment calls its breakpoints
    # a guess and docs/DESIGN.md records them as drawing a sort that queue only partly has.
    skus.sort(
        key=lambda s: (
            s["snap"]["market"] is None,
            -float(s["snap"]["market"] or 0),
            s["sku"],
        )
    )

    bands = []
    for game_join in resolved.joins.values():
        for band in game_join.report.below_threshold.bands():
            bands.append(
                {
                    "game": game_join.game,
                    "label": f"${band.lower}-${band.upper}",
                    "skus": len(band.matches),
                    "copies": band.copies,
                }
            )

    return {
        "run": run_dir.name,
        # THE FIGURE THIS JOIN PARTITIONED BY, WHICH IS THE OPERATOR'S AND NOT THE MODULE'S.
        # `#/pricing` prints "Below $X" over the sub-threshold section off this cell, and a
        # constant here would have drawn a heading over rows it did not sort.
        "threshold": str(resolved.threshold),
        # THE SAME FIGURE, BECAUSE THEY ARE THE SAME FIGURE (D9, amended 2026-09-09). Two
        # cells rather than one because the screen draws them in two sentences — "Below $X"
        # over the sub-threshold section, "clamped at the $Y floor" beside the rule — and
        # `pipeline/join.py:SkuMatch.list_price` clamps at the cut-off, so writing
        # `pricing.FLOOR` here recorded a floor this join did not use.
        "floor": str(resolved.threshold),
        "rule": str(choice.rule),
        "basis": choice.basis,
        "presets": [name for name, _, _ in PRESETS],
        "games": [
            {
                "game": g.game,
                # THREE NAMES BECAUSE THERE ARE THREE SHAPES (D99), and the first is what
                # a press writes unless a flag says otherwise. The two beside it are what
                # `--split-threshold` writes and are kept rather than replaced: a screen
                # offering a download has to be able to name a file an earlier emit left.
                "import_merged": runs.import_merged_name(),
                "import_listed": runs.import_listed_name(g.game),
                "import_subthreshold": runs.import_subthreshold_name(g.game),
            }
            for g in resolved.joins.values()
        ],
        "skus": skus,
        "bands": bands,
    }


def _preview(args, run_dir, plan, resolved, snapshot, say, *, keys=None) -> int:
    """`--dry-run`: everything the join would compute, and nothing it would write.

    ONE walk of the ladder, counted by reason code off the same function the write reads.
    It walked twice until 2026-09-02 — once with the finish cross-check and once without,
    diffing the two queues so the operator could see what `--bypass` would buy — and the
    second walk went with the cross-check it was measuring (D3, amended). What is left is
    the preview: the queue this join would write, before it writes it.

    NO MANIFEST MEANS NO MANIFEST, STORE-BACKED OR NOT. `run()` never calls `runs.create` on
    this path — `run_dir` is built in memory only, so the sentence below stays true of a
    store-backed dry run exactly as it always was of a run directory's.
    """
    mine = _reason_counts(resolved)
    disputed = [queued for *_, queued in _bindable(snapshot, resolved) if queued is not None]
    mine.update(entry.reason for entry in disputed)
    say("")
    say(f"DRY RUN          nothing written — no queues, no {corpus.FILENAME} change, no "
        f"{runs.REPORT}, no manifest")
    say(f"would queue      {sum(mine.values())} card(s)")
    _counts_block(say, mine)
    say("")
    if keys is not None:
        say(f"next: banchi join --keys {','.join(keys)} --export <file>  (to write it)")
    else:
        say(f"next: banchi join {run_dir.directory} --export <file>  (to write it)")
    if getattr(args, "json", False):
        say(json.dumps({"counts": _join_counts(resolved, len(disputed))}, sort_keys=True))
    return 0


def _bindable(held, resolved):
    """Each matched card this join may give its SKU: `(key, card, game_join, match, queued)`. `queued` is
    the Review entry of a card whose newer read disagrees with the join (`cli/resolve.py`
    `newer_read_entry` holds the rule), else None. `held` is a store snapshot or the open writable session.

    The store can have changed since the join read it. A position that no longer holds the card the join
    read (`cid`) is left out, and so is a card that has a SKU, has left, or was stood down since."""
    down = held.stood_down()
    for game_join in resolved.joins.values():
        for match in game_join.report.matches.values():
            for position in match.uncommitted_positions:
                key = master.position_key(position.box, position.index)
                card = held.inventory.cards.get(key)
                if key in down or card is None or card.sku or card.state not in (master.CAPTURED, master.IDENTIFIED):
                    continue
                read = resolved.join_reads[key]
                if card.cid != read.cid:
                    continue
                yield key, card, game_join, match, resolve.newer_read_entry(card, read, position, game_join, match)


def _bind_matched(writable, resolved) -> list:
    """Bind each matched card that has no SKU yet (identity-follows-sku.md §4.2), so copies of one
    card group together before any listing file exists. Nothing is counted as sent here. A card that
    already has a SKU keeps it and its `bound_by`. A card that left is not identified, so it is skipped.
    A card whose newer read disagrees with the join is not bound; its Review entry is returned
    (`_bindable`)."""
    disputed: list = []
    for key, _card, game_join, match, queued in _bindable(writable, resolved):
        if queued is not None:
            disputed.append(queued)
            continue
        entry = games.get(game_join.game)
        writable.inventory.keep_identity_as_read(key)
        writable.inventory.bind_sku(
            key,
            match.sku,
            bound_by=match.bind_act(key),
            skus=writable.skus,
            number_strategy=entry["join_key"],
            expected_product_line=entry.get("product_line") or None,
        )
    return disputed


def standing_audit(held) -> frozenset:
    """The warnings no join and no queue refresh may release: only a person's answer does. A `match audit`
    warning also goes once the card is filed as the product the free reader picked (it was corrected
    another way), and a re-shoot drops it with its photograph (`do_reshoot`). A warning that a claim
    correction marked stays, also after a join gives the card a listing. `held` is a store snapshot or the
    open writable session."""
    from cli import cmd_match  # lazy: cmd_match imports this module

    cards, rows = held.inventory.cards, held.skus.entries

    def stands(key: str, entry) -> bool:
        card = cards[key]
        if entry.reason == routing.LISTING_DISPUTED:
            # With no listing, or only the one a join gave after the claim, no person has answered.
            return not card.sku or (bool(entry.claim_off) and card.bound_by in master.JOIN_BOUND_BY)
        return (bool(entry.claim_off) and not card.sku) or cmd_match._disagrees(card, entry.read, rows)

    return frozenset(
        key for queue in (held.review, held.parked) for key, entry in queue.entries.items()
        if entry.reason in routing.NO_JOIN_ASKS and key in cards and stands(key, entry)
    )


def _answer_claims(writable, resolved) -> None:
    """A join that has read a card has answered the claim that took its listing off, whatever it found:
    the card's open question says so (`joined` on its mark), so a send no longer waits for a join of it
    (`cli/cmd_emit.py` `_recorded`, `cli/resolve.py` `claim_waiting`). A card whose claims changed after
    this join read them still waits."""
    processed = resolved.processed_positions
    for queue in (writable.review, writable.parked):
        for entry in queue.entries.where(cleared_by_human=0):
            if not entry.claim_off or entry.claim_off.get("joined") or entry.position not in processed:
                continue
            card = writable.inventory.cards.get(entry.position)
            if card is None or resolve.claims_of(card) != resolved.claims_read.get(entry.position):
                continue
            entry.claim_off = {**entry.claim_off, "joined": True}
            queue.entries[entry.position] = entry


def _ask_again(writable, entries) -> None:
    """A closed question on a card that holds no product is answered about nothing, so it goes and this
    join can ask it: left closed, the card waits for Join Again and no join can raise it. A claim
    correction drops the question as it takes the product (`server/capture_server.py`
    `_unbind_join_match`); this is for a product that went with its question left closed. A stand-down
    stays (D37)."""
    down = writable.stood_down()
    for queued in entries:
        key = queued.position
        card = writable.inventory.cards.get(key)
        if card is None or card.sku or card.state != master.IDENTIFIED or key in down:
            continue
        gone = [queue.name for queue in (writable.review, writable.parked) if queue.withdraw(key)]
        if gone:
            # The answer is taken back: the reversal readers stop at this line.
            writable.inventory._log(queues.UNANSWERED, key, queues=", ".join(gone))


def apply_join(writable, resolved, fold_rows: Dict[Path, list], path_source: Dict[Path, dict]):
    """THE ONE HOME of what a join writes into the store: the SKU table fold, the queues, each
    matched card's SKU, and the live counters. `run` below and the background reader's adoption (`cli/cmd_match.py`) both call
    it, inside a `Store.write` they own. Returns `(added_main, added_parked, released, moved_live,
    kept_live, disputed)`, `disputed` the number of matched cards it sent to Review over a newer read,
    which `record_join` counts with the main queue.
    """
    main, parked = resolve.entries_for(resolved)
    freed = resolved.processed_positions - resolved.queued_positions
    for path, rows in fold_rows.items():
        at, source_name = _skus_stamp(path_source[path])
        skus_walk.apply_rows(
            rows, at=at, source=source_name,
            skus=writable.skus, events=writable.inventory.events,
        )
    # Upsert and release as one unit — `queues.apply_run` also releases the entry a
    # re-routed position leaves behind in the OTHER queue, which the two independent
    # release calls that used to sit here could not see. Found by a real run: 16
    # positions moved review -> parked and every stale review entry survived.
    disputed = _bind_matched(writable, resolved)  # needs the rows folded above
    _ask_again(writable, main + disputed + parked)
    added_main, added_parked, released = queues.apply_run(
        writable.review, writable.parked, main + disputed, parked,
        freed - {entry.position for entry in disputed},
        standing_audit(writable),
    )
    _answer_claims(writable, resolved)  # after the queues hold what this join asks

    # `live` is refreshed here and costs nothing new: the export's `Total Quantity` is
    # already read for D7's refill math (`SkuMatch.live_before`). A SKU that now shows
    # quantity against it on TCGplayer has been moved live by a human, and nothing else
    # in this pipeline would ever notice.
    #
    # IT IS SET, NOT INCREMENTED, AND IT IS SET FROM WHICHEVER READING IS NEWER (D87,
    # amended 2026-09-02). D8 and D11 put the authority in the export, and it keeps it
    # for the moment the file was read; the store's own `live` is a reading with its
    # own time (`Listing.live_as_of` — a sale, a D34 release, a `reconcile --live`), and
    # `Listing.observe_live` adopts the export's figure only where the file is newer.
    # An export the store has since overtaken is KEPT and the report says so, per
    # game, because "Join again" on `#/runs` reuses the run's recorded export — which
    # for run 2026-09-01-box3-01 was fetched fifteen minutes BEFORE the emit, read a
    # blank `Total Quantity` on every SKU it had just listed, and took the store from
    # 1,072 live copies to 700 on the ordinary path. A count that walked up on its own
    # would still be a second source of truth; a reading dated later than the file is
    # not a second source, it is the same fact observed later.
    #
    # PER GAME, because the time is the FILE's and two games may have been joined
    # against two files. `resolved.matches` is the union of these per-game maps, so
    # the SKUs visited are the same ones it would have visited.
    #
    # This block used to choose WHICH positions went live — the first `live_before`
    # copies in box-walk order took a `live` state and the rest stayed `staged`. That
    # made listing progress an address for no physical reason (the owner's ruling is
    # that copies of one SKU are fungible), and it could not represent the ordinary
    # case of a SKU showing more live quantity than this pipeline ever pushed.
    moved_live = []
    kept_live: dict = {}
    for game_join in resolved.joins.values():
        as_of = str(game_join.source["mtime"])
        for match in game_join.report.matches.values():
            quantity = max(0, int(match.live_before))
            # Peeked rather than got-or-created: `Inventory.listing` creates on read,
            # and calling it for every matched SKU would fill the file with empty
            # records whose only content is that the SKU exists — which the export
            # already says, better.
            if writable.inventory.listings.get(match.sku) is None and quantity == 0:
                continue
            listing = writable.inventory.listing(match.sku, condition=match.condition)
            before = listing.live
            verdict = listing.observe_live(quantity, as_of)
            # `CLEARED` MOVES NO COPIES AND IS NOT REPORTED HERE (D115). The figure agreed
            # and the file simply postdated sales this store had counted, so the counter
            # was emptied — nothing to draw down (`quantity - before` is 0), nothing kept,
            # and nothing corrected. Reporting it beside the moved readings would put a
            # zero on `moved_live` and a line under a heading about copies that moved.
            if verdict in (master.UNCHANGED, master.CLEARED):
                continue
            if verdict == master.KEPT:
                kept_live.setdefault(game_join.game, []).append(
                    (match.sku, before, listing.live_observed_at, quantity)
                )
                continue
            moved_live.append((match.sku, before, quantity))

            # Copies that just went live are no longer staged. `reconcile` is the only
            # thing that puts a copy in `staged` and nothing else would ever take it
            # out, so without this drawdown `staged_stale` names every SKU that has
            # ever staged, forever — a warning that fires on success is a warning
            # nobody reads.
            #
            # Drawn down by the RISE in live quantity, never by the absolute reading.
            # The absolute number would also erase copies staged since the last join,
            # which are exactly the copies the stale warning exists to find. Only on an
            # ADOPTED reading: a kept one moved nothing, so nothing went live.
            newly_live = quantity - before
            if newly_live > 0 and listing.staged > 0:
                listing.land(min(listing.staged, newly_live))
    return added_main, added_parked, released, moved_live, kept_live, len(disputed)


def seed_corpus(run_dir, resolved, *, write: bool = True, checked: bool = False):
    """THE ONE HOME of the pricing corpus's join-time seed, and the choice scoped to this run.
    Seeded, never pruned. Raises what `corpus.Corpus.read` raises on an unusable file; the
    caller says so. Returns `(book, added, written, choice)`. Opens the corpus's own file lock,
    so it must run OUTSIDE any `Store.write` (the two locks never nest). `write=False` seeds
    in memory only and takes no lock: the background reader scopes its pricing table off that
    before its store write opens, and writes the file after.

    A write raises `cmd_prices.PricesLost` over a store that has priced before and has no file.
    `checked` says the caller asked `cmd_prices.lost_prices` before its own store write.
    """
    if write and not checked and (lost := cmd_prices.lost_prices()):
        raise cmd_prices.PricesLost(lost)
    with (files.exclusive(files.inventory_dir()) if write else contextlib.nullcontext()):
        book = corpus.Corpus.read()
        added = []
        for sku in sorted(resolved.no_market_data_skus):
            if sku not in book.answers:
                book.answers[sku] = corpus.Answer(value=None, channel="unknown", from_run=run_dir.name)
                added.append(sku)

        # `rule` AND `basis` ARE THE CORPUS'S AND ARE NOT REASSIGNED FROM THE RUN. D86 Part One,
        # unchanged and pointed one level up: the manifest records what THIS join ran with and
        # `report.txt` prints it, and a record of what happened is not the answer to what should
        # happen. `--rule` seeds an EMPTY corpus and nothing else, because a document that cannot
        # answer its own question is not a document.
        reseeded = bool(added)
        if not book.answers and book.rule == "match" and book.basis == "market":
            book.rule, book.basis = str(resolved.rule), resolved.basis
            reseeded = True
        # WRITTEN ONLY WHEN THIS JOIN CHANGED SOMETHING, or when there is no file yet. A re-join
        # (the morning refresh joins every open run) must leave a typed answer's file as it is: a
        # rewrite changes no answer and still races a `PUT /pricing` for nothing.
        target = files.prices_path()
        written = (book.write() if reseeded or not target.exists() else target) if write else None
    choice = book.scoped_to(
        set(resolved.matches),
        run_name=run_dir.name,
        unpriced=resolved.no_market_data_skus,
    )

    return book, added, written, choice


def write_pricing_table(run_dir, table, at=None):
    """Write `pricing.json` for this join, and return its path. `at` stamps the file's mtime:
    a reading is dated by that mtime (`record_readings`), so a caller that dated the reading
    before the file existed passes the same second here. The table is replaced whole, so a full
    disk leaves the last one."""
    pricing_path = run_dir.path(runs.PRICING)
    files.write_atomic(pricing_path, (json.dumps(table, indent=2) + "\n").encode("utf-8"))
    if at is not None:
        os.utime(pricing_path, (at, at))
    return pricing_path


def record_readings(writable, run_dir, table, at) -> None:
    """THE ONE HOME of the run's market reading: `pricing.json`'s table folded into the store's
    readings, inside a `Store.write` the caller owns. `at` is the pricing file's mtime, so
    `readings adopt --write` recomputes the same second."""
    found, source = readings_walk.reading_from_table(table, at=at, source=run_dir.name)
    writable.readings.replace_source(readings_store.KIND_RUN, run_dir.name, found, source)


def _second_look_where(run_dir, resolved) -> Optional[dict]:
    """Where this run's own second-look cards went at this join: held for review (`routing.READERS_DISAGREE`
    or `routing.SECOND_LOOK_UNSURE`), in the main queue for any other reason, or parked. A card in none
    of them is settled. None when the run had no second look. Read by the run panel's receipt, so the
    panel and the counts beside it have one source. A queued card is matched by the second look it
    carries, not by its slot, so a card `resolve.realign` moved is still counted where it went. A
    pre-join failure carries no card, so it is matched by its record key, which realign does not move."""
    keys = {str(row.get("key")) for row in run_dir.manifest.get("second_look") or [] if isinstance(row, dict)}
    if not keys:
        return None
    held = main = parked = 0
    for g in resolved.joins.values():
        for q in g.report.queued:
            if q.card.second_look is None:
                continue
            if q.queue == routing.PARKED:
                parked += 1
            elif q.destination.reason in (routing.READERS_DISAGREE, routing.SECOND_LOOK_UNSURE):
                held += 1
            elif q.queue == routing.MAIN:
                main += 1
    main += sum(1 for f in resolved.failures if f.key in keys)
    return {"held": held, "main": main, "parked": parked}


def read_cids(manifest) -> Optional[frozenset]:
    """The card identities a join reads off a run (`resolve.store_backed_payload` follows them),
    taken before the join reads its cards. None for a run that records none."""
    if "cards" not in manifest:
        return None
    return frozenset(e.get("cid") for e in (manifest.get("cards") or {}).values())


def _join_counts(resolved, disputed: int) -> Dict[str, int]:
    """What a join did, or with `--dry-run` would do, as the figures a screen draws. `disputed` is the
    matched cards whose newer read disagrees: they go to the main queue (`_bindable`)."""
    return {
        "cards_in": sum(g.report.cards_in for g in resolved.joins.values()),
        "skus": len(resolved.matches),
        "queued_main": sum(len(g.report.queue(routing.MAIN)) for g in resolved.joins.values())
        + len(resolved.failures)
        + disputed,
        "queued_parked": sum(len(g.report.queue(routing.PARKED)) for g in resolved.joins.values()),
    }


def record_join(run_dir, resolved, review_below, read: Optional[frozenset] = None, disputed: int = 0) -> List[str]:
    """The manifest a join leaves: what it verified. `joined=True` is what the worklist and the
    unsent ledger read a run by. Returns the cards it was NOT written over (empty: joined).

    A RUN IS JOINED ONLY OVER THE CARDS THIS JOIN READ. `read` is `read_cids` from before the join
    read its cards. The background reader may name a card into this run while the join runs
    (`cli/cmd_match._write_chunk`), so the check is a compare-and-set under the manifest lock
    (`runs.Run.set_if`): with a card on disk this join never read, nothing is written, the run stays
    at join, and the next join prices every card. Compared by cid, so a card that slid still counts
    as read. `read=None` checks nothing (a run that records no cards, or the reader's own join)."""
    def unread(disk) -> List[str]:
        if read is None:
            return []
        return [str(e.get("name") or e.get("cid")) for e in (disk.get("cards") or {}).values()
                if e.get("cid") not in read]

    where = _second_look_where(run_dir, resolved)
    # A RUN JOINED WHILE ITS READ IS OPEN keeps what the screen says of the read. One whose read has
    # ended since its last join is now joined over all of it (`pipeline_routes._phase`).
    ended = bool(run_dir.manifest.get("collected"))
    still = {} if ended else {
        k: v for k, v in (run_dir.manifest.get("counts") or {}).items() if k in (*runs.OPEN_COUNTS, runs.FAILED_COUNT)
    }
    # A second-look card with no answer is in no queue, so the receipt needs it named to not call it settled.
    out = 0 if ended else int(run_dir.manifest.get("paid_read_out") or 0)
    if out:
        still["paid_read_out"] = out
    return run_dir.set_if(
        unread,
        **({"read_open": False} if ended and run_dir.manifest.get("read_open") else {}),
        exports={g.game: g.source for g in resolved.joins.values()},
        rule=str(resolved.rule),
        basis=resolved.basis,
        review_below_confidence=review_below,
        joined=True,
        counts={
            **still,
            **_join_counts(resolved, disputed),
            "no_market_data": len(resolved.no_market_data_skus),
            "sub_threshold": len(resolved.sub_threshold_skus),
            **({} if where is None else {f"second_look_{name}": n for name, n in where.items()}),
        },
    ) or []


def _say_unusable(exc: Exception, say) -> None:
    """A price settings file this join cannot use, and the way out where its own words name none."""
    say(f"{corpus.FILENAME} is unusable: {exc}")
    if files.ACCEPT_DEFAULTS not in str(exc):
        say(f"Fix it, or move it aside and accept the default price settings with {files.ACCEPT_DEFAULTS}. "
            f"{files.DEFAULTS_DROP}")


def run(args, say) -> int:
    # ------------------------------------------------------------ store-backed, or a run dir
    #
    # THE ARGUMENT IS OPTIONAL, AS OF PR G. `identify` stopped requiring one path per press
    # under D180 — a selection names the cards and a run is created to hold the answers.
    # `join` gets the same shape for the cards it reads: a run directory (the FILE path,
    # replayed and reconciled against the store, D36) or `--keys` (the STORE path, read fresh
    # at press time, no run directory required to have produced them). Exactly one of the two
    # names the cards; naming both, or neither, is refused rather than guessed at.
    try:
        keys = _keys_from(getattr(args, "keys", None))
    except selection_mod.SelectionError as exc:
        say(f"refused: {exc}")
        return 1
    if args.run_dir and keys:
        say("refused: a run directory and --keys both name the cards to join. Pass one.")
        return 1
    if not args.run_dir and not keys:
        say("refused: name a run directory from `identify`, or the position keys to join "
            "straight from the store with --keys.")
        return 1

    run_dir = runs.open_run(args.run_dir) if args.run_dir else None

    # A LEGACY ANSWER FILE REFUSES HERE, BEFORE ANYTHING IS READ OR WRITTEN (D86, amended
    # 2026-09-02). `runs/<n>/decisions.json` is never read as a fallback — that would put the
    # per-run duplication back on the first re-join of an old run — and the refusal used to
    # sit AFTER the store write, gated on the corpus being EMPTY, so on the owner's store eight
    # such files were silently ignored while the docs described a refusal. Unconditional now,
    # and before the export plan, so "Nothing was joined" is true where it is printed.
    # A STORE-BACKED JOIN HAS NO RUN YET TO CARRY ONE — it is created a few lines down, only
    # once the selection and its export are both known good, so there is nothing to check here.
    if run_dir is not None:
        legacy = run_dir.path(runs.DECISIONS)
        if legacy.is_file():
            say(f"{legacy} is a legacy pricing file; run `banchi prices adopt --write` to "
                f"fold and retire it. Nothing was joined.")
            return 1
    # A LOST ANSWER FILE REFUSES HERE TOO, before a run is made or a queue is written. This
    # join's own store write makes listings, so the question is asked before it.
    if lost := cmd_prices.lost_prices():
        say(lost)
        return 1
    # The file->game mapping, read off each file's own Product Line cells, and every
    # refusal it can raise — two files claiming one game, a game in the run with no
    # export, a file naming no registered game — fires HERE, before the store is opened,
    # before any catalog is built, before anything is written or queued.
    try:
        plan = (
            resolve.exports_for(run_dir, args.export)
            if run_dir is not None
            else resolve.exports_for_store(keys, args.export)
        )
    except join.EmptyCatalog as refusal:
        say(str(refusal))
        return 1

    if run_dir is None:
        # THE RUN IS CREATED ONLY NOW, exactly as `identify` waits until its own selection and
        # claim are settled before `runs.create` (D180): a request that will refuse over its
        # export or its keys has not yet left a directory in `runs/` to clean up. This run
        # holds THIS join's own outputs — `report.txt`, `pricing.json`, the manifest below —
        # never a frozen `identifications.json`, because a store-backed join reads the store
        # directly and has no snapshot to freeze (see `cli/resolve.py:load_from_store`).
        #
        # A DRY RUN WRITES NEITHER, INCLUDING NO DIRECTORY. `_preview` prints "no manifest",
        # and `runs.create` would `mkdir` one and write a manifest into it before that line is
        # even said — the same reason a run directory's OWN dry run never becomes a second
        # `runs.create`. `resolve.load_from_store` still needs a `Run` to carry the label, so
        # one is built in memory and never saved.
        run_dir = (
            runs.Run(directory=files.runs_dir() / (args.label or "store"), manifest={})
            if args.dry_run
            else runs.create(args.label or "store")
        )
        run_dir.manifest["selection"] = {"keys": list(keys)}
        resolve.record_cards(run_dir, keys, Store().read().inventory)
        if not args.dry_run:
            run_dir.set(selection=run_dir.manifest["selection"], cards=run_dir.manifest["cards"])

    # ------------------------------------------------- the corpus, BEFORE the ladder walks
    #
    # READ HERE AND NOT AT THE TAIL, BECAUSE THE THRESHOLD DECIDES A PARTITION AND NOT A
    # PRINT. `policy.threshold` is what `SkuMatch.listable` compares Market against, so it
    # has to be in hand before `resolve.load` builds a single match — the same ordering
    # `cli/cmd_emit.py` already gives its own read, and for the same reason it gives: a value
    # read after the thing it governs is a value that governs nothing.
    #
    # ONE READ FOR THE WHOLE COMMAND. The seeding block at the tail uses this same `book`,
    # so a join still writes exactly one document; nothing between here and there touches it.
    #
    # `rule` AND `basis` ARE DELIBERATELY NOT TAKEN FROM IT HERE. They are `--rule`/`--basis`
    # at join time and the corpus's at emit time, which is the seam D86 Part One draws — the
    # manifest RECORDS what a join ran with — and moving them is a separate argument nobody
    # has made. The threshold is not a seed: there is no `--threshold`, and the stored figure
    # is the only one there is.
    try:
        book = corpus.Corpus.read()
    except ValueError as exc:  # every refusal of the read is one
        _say_unusable(exc, say)
        return 1
    try:
        threshold = pricing.check_threshold(book.policy_for(run_dir.name)["threshold"])
    except pricing.InvalidThreshold as exc:
        say(f"{corpus.FILENAME} is unusable: {exc}")
        return 1

    store = Store()
    snapshot = store.read()

    # The queue totals LEAD the report — you see them while choosing what to work on.
    say("")
    say(f"standing queues  {snapshot.queue_summary}")

    # `staged_stale` reads LISTINGS now, not positions (D7 amended): staged is a quantity of
    # a SKU rather than a state a card wears, so what has gone stale is the SKU's import and
    # not any one copy. The line names the SKU and how many copies of it are sitting there,
    # because that is what you would go and finish in TCGplayer — a position label would send
    # you to a box, which is the one place the problem is not.
    stale = snapshot.inventory.staged_stale()
    if stale:
        say(
            f"staged >{master.STAGED_STALE_DAYS} days  {len(stale)} SKU(s) staged and never "
            f"moved live: " + ", ".join(f"{e.sku} x{e.staged}" for e in stale[:8])
        )

    # THE TWO LOADERS AGREE ON EVERY ARGUMENT EXCEPT WHERE THE CARDS COME FROM. `load` replays
    # a run directory's frozen `identifications.json` and reconciles it against the store
    # (D36's `realign`); `load_from_store` reads the store directly, at this instant, for the
    # keys named — no frozen snapshot, so nothing to reconcile. Everything below this line
    # reads `resolved`, never which loader built it.
    read = read_cids(run_dir.manifest)  # the cards this join reads, before it reads them (`record_join`)
    try:
        resolved = (
            resolve.load(
                run_dir,
                plan.by_game,
                rule=args.rule,
                basis=args.basis,
                review_below=args.review_below_confidence,
                threshold=threshold,
                # NO CAP AT JOIN TIME, BECAUSE THERE IS NO STANDING ONE TO READ (D7, amended
                # 2026-09-08). `join` reports what the shelf holds; a cap is named at
                # `emit --cap` and belongs to that press. This used to read `policy.live_cap`
                # so the two agreed — with the key deleted there is nothing to agree with, and
                # `resolve.load`/`resolve.load_from_store` default to no cap. It also deletes a
                # second `Corpus.read()`: the command reads `book` once already, which is what
                # its own header claims.
            )
            if keys is None
            else resolve.load_from_store(
                run_dir,
                keys,
                plan.by_game,
                rule=args.rule,
                basis=args.basis,
                review_below=args.review_below_confidence,
                threshold=threshold,
            )
        )
    except join.EmptyCatalog as refusal:
        say(str(refusal))
        return 1
    if resolved.gone:  # a store-backed run's card the store no longer has: named, never dropped
        say(resolve.gone_sentence([g["name"] for g in resolved.gone]))

    # One export/catalog block per game. A one-game run prints exactly the block it
    # always did; a multi-game run names the game on each line, because two files with
    # two ages and two collision counts under one unlabelled heading is a report that
    # cannot be read back.
    multi = len(resolved.joins) > 1
    say("")
    for game_join in resolved.joins.values():
        source = game_join.source
        prefix = f"{game_join.game}: " if multi else ""
        say(f"export           {prefix}{source['path']}")
        say(f"                 {source['mtime']} ({source['age_days']} days old), "
            f"sha256 {source['sha256'][:12]}")
        if source["age_days"] >= STALE_EXPORT_DAYS:
            say(f"                 WARNING: {source['age_days']} days old. Prices and "
                f"quantities move. Warning only — this run is not blocked.")
        catalog = game_join.catalog
        # TWO DROPS, NAMED SEPARATELY, BECAUSE ONE SENTENCE COVERING BOTH WOULD BE FALSE
        # (D137). Other product lines is D25's count and reads as a combined file working as
        # intended. Play grades is this game's OWN rows in a condition the product does not
        # list, and on the owner's fetched Riftbound export that is 8,077 of 10,191 — a figure
        # large enough that anyone reading it as "other product lines" would go looking for a
        # bug in the partition.
        drops = []
        if catalog.dropped_rows:
            drops.append(f"{catalog.dropped_rows} row(s) of other product lines")
        if catalog.dropped_off_condition:
            drops.append(
                f"{catalog.dropped_off_condition} play-grade row(s) "
                f"(D12 — this lists Near Mint)"
            )
        dropped = f", {' and '.join(drops)} dropped" if drops else ""
        say(f"catalog          {prefix}{len(game_join.export.rows)} rows, "
            f"{len(catalog.set_names)} set(s), "
            f"{len(catalog.colliding_keys)} colliding key(s){dropped}")
        if catalog.colliding_keys:
            for key in catalog.colliding_keys[:8]:
                say(f"                   {key} -> {', '.join(catalog.sets_for_key(key))}")
    for note in plan.notes:
        say(f"                 {note}")
    say(f"pricing          rule={resolved.rule} basis={resolved.basis} "
        f"review-below-confidence={args.review_below_confidence}")
    say("")

    # ------------------------------------------------- the report itself, game by game
    sections = []
    for game_join in resolved.joins.values():
        text = game_join.report.report()
        sections.append(f"[{game_join.game}]\n{text}" if multi else text)
    report_text = "\n\n".join(sections)
    for line in report_text.splitlines():
        say(line)

    # D36 — said before the report rather than after it, because it changes what every
    # position in that report MEANS. A correction the operator learns about afterwards is one
    # they have already read a run report without.
    if resolved.realigned:
        say("")
        say(
            f"slots realigned: {len(resolved.realigned)} card(s) matched to the slot their "
            f"photograph is in NOW, not the slot they were identified at."
        )
        say(
            "    A card was deleted from the middle of this box since it was identified, so "
            "everything after it slid down one (D10). Matched by photograph, never guessed."
        )
        for old_key, new_key in sorted(
            resolved.realigned.items(), key=lambda kv: int(kv[0].split("/")[1])
        )[:5]:
            say(f"    {old_key} -> {new_key}")
        if len(resolved.realigned) > 5:
            say(f"    ... and {len(resolved.realigned) - 5} more")
        say("")

    # Named rather than dropped in silence — `CLAUDE.md`'s rule is that a card may leave the
    # pipeline unlisted, never unrecorded, and a card that has left the BOX is the one case
    # where there is no queue to record it into.
    if resolved.stood_down:
        say(f"closed on Review: {len(resolved.stood_down)} card(s) left out until brought back")
    if resolved.departed:
        say(
            f"skipped: {len(resolved.departed)} card(s) in this run are no longer in the box "
            f"— deleted mid-box or retired since it was identified."
        )
        for key in resolved.departed[:5]:
            say(f"    {key} (identified here, photograph is gone)")
        if len(resolved.departed) > 5:
            say(f"    ... and {len(resolved.departed) - 5} more")
        say("")

    # An unchecked box must not read as a verified one.
    if resolved.unverified_boxes:
        boxes = ", ".join(str(b) for b in resolved.unverified_boxes)
        say(
            f"slots NOT verified for box {boxes}: nothing on disk to check them against — "
            f"no photographs, no record carrying a digest, or none of this run's digests "
            f"among the photographs there (a re-shoot replaces the bytes). This run's slot "
            f"numbers were taken as recorded. If a card was deleted mid-box since it was "
            f"identified, they are wrong and nothing here can tell. A box whose number was "
            f"deleted and reused after this run is refused before this point rather than "
            f"reported here (D36, amended)."
        )
        say("")

    if resolved.failures:
        say(f"pre-join failures (-> main queue): {len(resolved.failures)}")
        for failure in resolved.failures:
            say(f"    {failure.describe}")

    # ------------------------------------------------------------------------ dry run
    # BEFORE the first write and after the whole report, which is the only ordering that
    # makes this useful: a preview that skipped the report would preview nothing, and one
    # that ran after the queues were written would not be a preview.
    if args.dry_run:
        return _preview(args, run_dir, plan, resolved, snapshot, say, keys=keys)

    # --------------------------------------------------------------- write the queues
    # THE SKU TABLE FILL (docs/specs/identity-follows-sku.md §3.2, item 3: "An export a
    # person hands the CLI ... cli/cmd_join.py's --export"). EVERY ROW, not
    # `game_join.export`'s D137 narrowing (Near Mint and Sealed, this game's own Product
    # Line alone) — this table is a registry of every SKU this repo has ever read, in
    # whatever condition and whatever `Product Line` it carried, the same completeness
    # `pipeline/skus.py:fill` reads off a raw file on disk. Read once per DISTINCT file
    # (two games can share one export — `pokemon` and `pokemon_code`) and BEFORE the write
    # lock opens, so the fold under it costs only the fold.
    full_exports: Dict[Path, tcgcsv.Export] = {}
    path_source: Dict[Path, dict] = {}
    for game_join in resolved.joins.values():
        path = Path(str(game_join.source["path"]))
        if path not in full_exports:
            full_exports[path] = tcgcsv.read_export(path)
            path_source[path] = game_join.source

    cmd_prices.start_prices_file()  # before the store write: see the helper
    with store.write() as writable:
        added_main, added_parked, released, moved_live, kept_live, disputed = apply_join(
            writable, resolved, {p: e.rows for p, e in full_exports.items()}, path_source
        )
        queue_line = writable.queue_summary
        counts = writable.inventory.counts()
        stages = writable.inventory.listing_counts()

    say("")
    say(f"queued           +{added_main} main, +{added_parked} parked, "
        f"-{len(released)} resolved and released")
    say(f"standing queues  {queue_line}")
    if moved_live:
        rose = sum(after - before for _, before, after in moved_live if after > before)
        fell = sum(before - after for _, before, after in moved_live if after < before)
        say(f"live             {len(moved_live)} SKU(s) moved, +{rose}/-{fell} cop(ies), "
            f"read from the export")
        for sku, before, after in moved_live[:8]:
            say(f"                   {sku}  {before} -> {after}")
    for game, kept in kept_live.items():
        # NAMED, NOT COUNTED (D59's rule): which SKUs the store outranked this file on, and
        # by what reading — a kept figure with no line is a settlement nobody can check.
        mtime = resolved.joins[game].source["mtime"]
        say(f"live             {len(kept)} SKU(s) kept: store newer than this export "
            f"(fetched {mtime})")
        for sku, before, stamp, offered in kept[:8]:
            say(f"                   {sku}  store {before} (as of {stamp}) vs export {offered}")
    held = ", ".join(f"{k} {v}" for k, v in counts.items() if v)
    if held:
        say(f"inventory        {held}")
    # The three TCGplayer stages used to appear on the line above, because a card wore one
    # of them as its state. They are quantities of a SKU now, so they are counted separately
    # — reporting only `counts()` would have quietly deleted them from every run report.
    listed = ", ".join(f"{k} {v}" for k, v in stages.items() if v)
    if listed:
        say(f"listings         {listed}")

    # ----------------------------------------------------------- the pricing corpus (D86)
    #
    # THE ANSWER LIVES IN ONE FILE FOR THE WHOLE STORE, AND THIS COMMAND NO LONGER WRITES A
    # PER-RUN ONE. `runs/<n>/decisions.json` held two different kinds of fact — a lot's policy
    # and a CARD's answer — and only the first is a property of the drawer. The second is a
    # property of the SKU, which is why the same card carried one answer per box it had ever
    # been photographed in: 66 SKUs, 8 of them answered twice, 3 of those a hold overridden by
    # a later price. See `pipeline/corpus.py` and D86.
    #
    # A RUN FILE THAT STILL EXISTS IS LEGACY AND IS NOT READ — this command refused on one at
    # its top, before the store was opened. `banchi prices adopt --write` folds it in, once,
    # with a report of every answer it had to choose between, and retires it.
    #
    # `book` WAS ALSO READ AT THE TOP OF THIS COMMAND, because the threshold it carries had to
    # be in hand before the ladder walked. That copy is read-only from here on and is never
    # the one written: RE-READ, FRESH, INSIDE THE STORE LOCK (pricing-corpus lock), below. The old design
    # wrote the top-of-command copy straight back, which meant the corpus was read here at
    # whatever moment `join` happened to reach it — after matching thousands of rows against
    # the export, with no lock held — and a `PUT /pricing` or a clear landing in that gap was
    # silently overwritten by a `book.write()` that had never seen it. This is sequential with
    # the `store.write()` block above, which has already closed by the time this one opens, so
    # the two locks never nest.

    # SEEDED, NEVER PRUNED, AND THE ASYMMETRY IS THE WHOLE POINT OF CENTRALISING. `prune` used
    # to drop unanswered entries this run no longer matched, which is right for a file scoped
    # to one run and catastrophic for one that is not: pruning against box 3's matches would
    # delete box 7's answers. Nothing here can see the other boxes, so nothing here may remove.
    try:
        book, added, written, choice = seed_corpus(run_dir, resolved, checked=True)
    except (
        decisions.MalformedDecisions,
        pricing.UnknownRule,
        pricing.UnknownBasis,
        pricing.InvalidThreshold,
    ) as exc:
        _say_unusable(exc, say)
        return 1

    say(f"prices           {written}")
    say(f"                 {choice.describe}")
    # THE STANDING DISPOSITION, NAMED ON EVERY JOIN. It is the store's policy and not this
    # run's, it has a default (`pipeline/corpus.py:DEFAULT_SUB_THRESHOLD`, D9 amended), and
    # the press that changes it is on `#/pricing` — so the line says all three rather than
    # leaving an operator to wonder why the report stopped asking for an answer.
    sub = choice.sub_threshold
    say(f"sub-threshold    {'UNSET' if sub is None else sub.describe} — the store's standing "
        f"policy ({corpus.FILENAME}); change it on #/pricing")
    say(f"                 {len(book.answers)} answer(s) in the corpus, {len(resolved.matches)} matched here")
    if added:
        say(f"                 +{len(added)} unpriced SKU(s) need a hand-entered answer")
    for warning in choice.warnings:
        say(f"                 note: {warning}")

    # THE WATCH, AND THIS IS THE ONLY COMMAND THAT CAN FIRE IT (D86). A withhold can name a
    # market price the operator wants to be told about; `join` is free, re-runnable and
    # pointed at a REFRESHED export, so it is the only moment a price has moved and therefore
    # the only moment a watch has anything to say.
    for crossed in choice.watches(resolved.matches):
        say(f"                 WATCH: {crossed}")

    for reason in choice.blocking(resolved.sub_threshold_skus):
        say(f"                 EMIT WILL REFUSE: {reason}")

    # ---------------------------------------------------------------- pricing.json (D86)
    # WRITTEN AFTER THE CORPUS, so the rule it records is the one this join resolved
    # with and the one the screen will draw as the source of every suggestion. Written on
    # every join for the same reason the report is: it describes THIS join, and a stale copy
    # beside a fresh report would be the two-files-from-two-moments problem the pricing route
    # exists to avoid.
    table = _pricing_table(run_dir, resolved, choice, store.read())
    # DATED TO THE EXPORT, NEVER TO NOW: the oldest file joined, so a reading never looks newer than its prices.
    at = min((int(Path(str(g.source["path"])).stat().st_mtime) for g in resolved.joins.values()), default=None)
    pricing_path = write_pricing_table(run_dir, table, at)
    say(f"pricing table    {len(resolved.matches)} SKU(s) -> {pricing_path}")

    # -------------------------------------------------------------- readings cache (D189)
    # COLLECTED OUTSIDE THE LOCK, REPLACED INSIDE ONE (D88's ordering: everything not in the
    # transaction is a file, and the file — `pricing_path` — was just written above, outside
    # any lock, exactly like every other write this command already makes to it). `at` is the
    # file's own mtime, taken AFTER the write, so a `readings adopt --write` run any time
    # after this join computes the identical `at` this line just did — the incremental path
    # and the full-recollect path can never disagree about which second this run's reading
    # was taken.
    #
    # ONE SMALL FILE, NEVER THE WHOLE `runs/` DIRECTORY AND NEVER THE LIVE EXPORT. This run's
    # `pricing.json` is already fully built in `table` — no second parse — and nothing here
    # touches any OTHER run's file or the newest live export, which is what keeps a join's
    # own cost from growing with the store: `pipeline/readings.py:collect()`'s expensive half
    # is the live CSV (up to the scale D170 measured for a comparable per-store export at
    # 50,000 cards), and a join never reads that file at all.
    with store.write() as writable:
        record_readings(writable, run_dir, table, int(pricing_path.stat().st_mtime))

    # ------------------------------------------------------------------------ persist
    # `exports` is the recorded shape: {game: source}, the mapping VERIFIED off the
    # files' own Product Line cells above. An old run's scalar `export` key is read-side
    # backfilled by `runs.Run.exports_by_game` and never rewritten here — this writes
    # what THIS join verified, nothing else.
    unread = record_join(run_dir, resolved, args.review_below_confidence, read, disputed)
    held = (
        [f"not joined: {len(unread)} {ADDED_MID_JOIN}: "
         f"{', '.join(unread[:8])}{' and more' if len(unread) > 8 else ''}. "
         "Nothing was lost: match this run again and it prices every card."]
        if unread else []
    )

    full_report = "\n".join(
        [f"run: {run_dir.name}"]
        + [
            f"export: {(g.game + ': ') if multi else ''}{g.source['path']} "
            f"({g.source['age_days']}d, {g.source['sha256'][:12]})"
            for g in resolved.joins.values()
        ]
        + [
            f"rule={resolved.rule} basis={resolved.basis}",
        ]
        + [
            "",
            report_text,
            "",
            "pre-join failures:",
        ]
        + [f"    {f.describe}" for f in resolved.failures]
        + ["", f"standing queues: {queue_line}"]
        + held
    )
    path = run_dir.write_text(runs.REPORT, full_report + "\n")
    say("")
    say(f"report           {path}")
    if held:
        say(held[0])
        return 0
    say(f"next: price on #/pricing (or edit {files.prices_path()}), then banchi emit "
        f"{run_dir.directory}")
    return 0
