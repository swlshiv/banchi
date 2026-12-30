"""`banchi match` — set up the free reader. `status` is free. `prepare` downloads and reads.

The reading itself is `banchi identify --engine marqo-b`. This command is only the one-time
preparation that reader needs, and it is the ONLY place a model file is downloaded or a stock
photograph is read (D301's one exception: each image is read once, in memory, and only its
fingerprint is kept). Nothing starts it on its own: the owner presses Prepare on the runs sheet,
which runs this as a detached child exactly as a paid press runs `identify`.

  match status      what is ready: the model file, the fingerprints, how many printings have no
                    stock photo. Free. No model is loaded.
  match prepare     1. download the pinned model file from its release asset, if it is absent;
                    2. read each stock image of every set the store holds cards for, plus every
                       Riftbound set, once, and keep the fingerprint.
                    Resumable: a stopped run carries on, a refresh reads only what is new, and a
                    printing that had no photo is asked about again (a set that has just released
                    gains its images). It never spends money and it never touches card state.

PROGRESS IS A FILE, `inventory/match-prepare.json`, so the screen polls the same way it polls a
run directory and the work outlives the server that started it.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import signal
import sqlite3
import time
from functools import partial
from typing import Callable, Dict, Optional, Sequence

from pathlib import Path

from identify import match, printread, sweep
from pipeline import join
from pipeline.games import DEFAULT_GAME
from store import db
from store import files as store_files
from store import master
from store import photos
from store.cache import ENGINE_MATCHER
from store.session import Store

# How many cards one transaction of the background reader covers. Small, so a capture that
# arrives is noticed within a second or two and the store lock is held for a moment.
SWEEP_CHUNK = 8


def _write_progress(
    state: str, phase: str, done: int, total: int, message: str = "", started: Optional[float] = None, unresolved: int = 0,
    absent: Sequence[str] = (),
) -> None:
    store_files.write_json(
        match.progress_path(),
        {
            "state": state,  # running | done | failed
            "phase": phase,  # model | fingerprints
            "done": done,
            "total": total,
            "message": message,
            **({"unresolved": unresolved} if unresolved else {}),  # sets whose card list could not be read
            **({"absent": list(absent)} if absent else {}),  # sets the card catalog does not have
            "pid": os.getpid(),
            "started": started,
            "at": time.time(),
        },
    )


def _status(args, say) -> int:
    state = match.status()
    say(f"model file      {'ready' if state['model_ok'] else ('present but not the pinned file' if state['model_present'] else 'not downloaded')} "
        f"({state['model_bytes'] / 1_000_000:.0f} MB, {match.MODEL_FILENAME})")
    say(f"fingerprints    {state.get('fingerprints', 0)} stock photos in {state.get('sets', 0)} set(s); "
        f"{state.get('no_image', 0)} printing(s) with no stock photo, {state.get('unreadable', 0)} not read yet")
    say(f"index           {'built by the pinned model file' if state['index_current'] else ('built by another model file' if state['index_present'] else 'not built')}")
    say(f"ready           {'yes' if state['ready'] else 'no'}")
    if getattr(args, "json", False):
        say(json.dumps(state, sort_keys=True))
    return 0


def _store_pairs():
    cards = Store().read().inventory.cards.values()
    return sorted({(str(c.game or "pokemon"), str(c.set_name)) for c in cards if getattr(c, "set_name", None)})


def prepare(
    say: Callable[[str], None],
    *,
    model_only: bool = False,
    fingerprints_only: bool = False,
) -> int:
    from pipeline import pricehistory
    from pipeline.stockimages import StockImages
    from cli.cmd_pricearchive import market_cache_dir

    started = time.time()
    try:
        if not fingerprints_only:
            # A HALF FILE FROM A DEAD DOWNLOAD IS NOT THE MODEL and is 372 MB at worst. Every
            # Prepare clears it first, whether or not the model itself is already here.
            match.model_path().with_name(match.MODEL_FILENAME + ".part").unlink(missing_ok=True)
        if not fingerprints_only and not match.model_ready():
            say(f"downloading the model file ({match.MODEL_BYTES / 1_000_000:.0f} MB) from {match.MODEL_URL}")
            last = [0.0]

            def tick(done: int, total: int) -> None:
                if time.time() - last[0] >= 1.0:
                    last[0] = time.time()
                    _write_progress("running", "model", done, total, "Downloading the model file", started)

            match.download_model(progress=tick)
            say("model file      downloaded and checked")
        elif not fingerprints_only:
            say("model file      already here and checked")
        if model_only:
            _write_progress("done", "model", 1, 1, "The model file is ready", started)
            return 0
        if not match.model_ready():
            raise match.ModelDownloadError("The model file is not here. Prepare it first.")

        stock = StockImages(market=pricehistory.Market(cache_dir=market_cache_dir()))
        targets = match.targets_for(stock, _store_pairs())
        say(f"fingerprints    {len(targets)} set(s) to read")
        _write_progress("running", "fingerprints", 0, len(targets), "Reading stock photos", started)
        with match.Index() as index:
            report = match.build_index(
                index, targets, stock, log=say,
                progress=lambda done, total, name: _write_progress("running", "fingerprints", done, total, name, started),
            )
        say(f"fingerprints    {report.embedded} read, {report.skipped} already held, "
            f"{report.no_image} with no stock photo, {report.unreadable} could not be read")
        for name in report.unresolved:
            say(f"                card list not read this time: {name}")
        for name in report.absent:
            say(f"                not found by name in the card catalog: {name}")
        _write_progress(
            "done", "fingerprints", 1, 1, "The free reader is ready", started,
            unresolved=len(report.unresolved), absent=report.absent,
        )
        return 0
    except (match.ModelDownloadError, match.IndexError_) as exc:
        say(str(exc))
        _write_progress("failed", "model" if isinstance(exc, match.ModelDownloadError) else "fingerprints", 0, 0, str(exc), started)
        return 1


class _PriceListFault(Exception):
    """One game's price list could not be read. It holds that game's cards and no other's."""


def _stop_cause(exc: BaseException) -> str:
    """Why the reader stopped, in words that read after "because" with nothing named before them:
    `plain_cause` calls the store "it"."""
    cause = store_files.plain_cause(exc)
    return f"the store could not be used, as {cause}" if re.search(r"\bits?\b", cause) else cause


def _game_of(card) -> str:
    return str(card.game or DEFAULT_GAME)


class _Session:
    """What one worker keeps between chunks for ONE GAME: the parsed export per path (so a lock held
    per chunk never pays a CSV parse), the set names each export holds, each file's (mtime, size) as
    parsed, and the run its adopted cards belong to. A run holds one game, because a price list and a
    press that fetches it cover one game."""

    # ponytail: a joined run closes at this many cards, so a chunk re-joins at most this many (one run
    # per worker session would re-join every card the session ever adopted, under the lock). A run
    # that waits to join is not closed: nothing re-joins it until an export is fresh and the typed prices can be read.
    RUN_CARDS = 64

    def __init__(self, game: str = DEFAULT_GAME) -> None:
        self.game = game
        self.parsed: dict = {}
        self.sets: dict = {}
        self.stamp: dict = {}
        self.run = None
        self.keys: list = []
        self.fresh = False  # the run was created by this worker and holds no joined card yet
        self.resumed = False
        self.recover = False  # the open run's last join did not finish: its cards join again
        self.waiting = 0  # cards named and left unjoined for want of a price (the worker says so)
        self.prices_lost = False  # `cmd_prices.lost_prices` answered: that is why they wait

    def resume(self, store) -> None:
        """Pick up this game's newest `match-sweep` run: one whose cards are all of this game. A run
        that waits to join is taken whatever it holds, a joined one while it holds fewer than
        `RUN_CARDS` cards (a worker lives for one queue, so a run per worker would be a run per
        chunk). A run whose manifest is not `joined` waits: it was named with no fresh export or with the
        typed prices lost, or cut short between the store write and its record. Its cards that are still identified join with
        this game's next chunk (`recover`). Never creates."""
        from cli import runs

        if self.resumed:
            return
        self.resumed = True
        cards = store.read().inventory.cards
        for run in runs.made_last_first(pattern="*-match-sweep-*"):
            keys = list((run.manifest.get("selection") or {}).get("keys") or [])
            held = [k for k in keys if k in cards and cards[k].state != "captured"]
            if {_game_of(cards[k]) for k in held} != {self.game}:
                continue  # another game's run, or one that holds two games: left as it stands
            waiting = not run.manifest.get("joined")
            if waiting or len(held) < self.RUN_CARDS:
                self.run, self.keys, self.recover = run, held, waiting
            return

    def open_run(self):
        """The run the next chunk's cards join into, created when none is open or a joined one is full."""
        from cli import runs

        if self.run is None or (len(self.keys) >= self.RUN_CARDS and not self.recover):
            self.run = runs.create("match-sweep")
            self.keys, self.fresh, self.recover = [], True, False
        return self.run

    def close(self) -> None:
        """Leave the open run as it stands: the next cards get a run of their own."""
        self.run, self.keys, self.fresh, self.recover = None, [], False, False

    def leave_joined(self) -> None:
        """A chunk that cannot price names its cards into an UNJOINED run: a joined run's priced
        cards would otherwise leave the worklist the moment an unjoined card joined them."""
        if self.run is not None:
            self.run.refresh()  # a press may have joined it since this worker last wrote it
        if self.run is not None and self.run.manifest.get("joined"):
            self.close()

    def drop_empty_run(self) -> None:
        """A run this worker created and never joined a card into (every prep aborted) is
        removed, so the runs sheet never lists an empty unjoined run."""
        if self.fresh and self.run is not None and not self.keys:
            shutil.rmtree(self.run.directory, ignore_errors=True)
            self.run = None
        self.fresh = False


def _export_for(game: str, *, fresh: bool = False):
    """The export this game holds whose scope note covers the whole category, or None.

    TWO ASKS, ONE RULE (D166, the export is a reading): NAMING AND PRICING DO NOT NEED THE SAME FILE.
    `fresh=False` is the newest covering export of ANY age. The reader uses it only to name and adopt
    cards (the set list a hint is checked against), so an old file does no harm. `fresh=True` is the
    export a press would reuse, one downloaded today (`pipeline_routes._reusable`, the press's own
    test, `store/clock.before_today`). EVERYTHING THAT PRICES uses this one: a SKU's market price, the threshold and
    sub-threshold routing, the price readings, and anything `emit` or `#/pricing` reads. With none,
    the reader names cards and leaves the pricing to a press's join, which fetches
    (`pipeline_routes.do_run_match`). It never fetches itself and never prices from an old file.
    `_held_exports` orders the files and `_covers` is the press's scope test. A narrower file is
    never used: it would queue a card of a set it lacks as `no_catalog_row`."""
    from server import pipeline_routes, tcg_export
    from pipeline import games

    category = games.get(game).get("tcgplayer_category_id")
    if category is None:
        return None
    scope = tcg_export.Scope(category_id=int(category))
    if fresh:
        held = pipeline_routes._reusable(game, scope)
        return held[0] if held else None
    for path in pipeline_routes._held_exports(game):
        note = pipeline_routes._read_note(path)
        if note is not None and pipeline_routes._covers(note, scope):
            return path
    return None


def _still_here(inventory, card) -> bool:
    """THE CARD MAY HAVE CHANGED WHILE IT WAS READ: gone, no longer captured, re-shot (a new
    capture id) or renamed (a new cid). Then the answer is about bytes that no longer stand there.
    Or a claim it was read under changed (set hint, rarity, game): the answer is thrown away and
    the card stays queued. A card with no `cid` cannot be checked, so nothing is written on it
    (`Inventory.aimed_card`)."""
    try:
        now = inventory.aimed_card(card.box, card.index, card.cid)
    except master.AimRefused:
        return False
    return now.state == "captured" and all(
        getattr(now, field) == getattr(card, field) for field in ("capture_id", "set_hint", "rarity_claim", "game")
    )


def _adopt(target, accepted, meta, paths, session, prints, *, rehearsal=False):
    """THE ADOPTION, ONE FUNCTION FOR BOTH ITS CALLERS: the prep runs it on a read snapshot
    (nothing flushes it) and the lock runs it on the writable one. Bank each accepted answer, then
    take it onto the card as a press does (`cmd_identify._adopt_cached`, `record_adopted`).
    `prints` is `{key: print}`, read before the lock. Returns the keys adopted. A card is not adopted when no reusable export exists for its game,
    or its set hint names no set the export holds: a press names those, never a guess."""
    from cli import cmd_identify
    from identify import sidecar
    from pipeline import games, setnames

    adopted = []
    for result in accepted:
        card, _capture_id, digest, photo = meta[result.key]
        game = str(card.game or games.DEFAULT_GAME)
        _drop_banked(target, result.key)
        target.cache.put(
            result.key, result.payload, digest, match.MODEL_SHA256,
            engine=ENGINE_MATCHER, cid=card.cid, game=game,
        )
        if game not in paths:
            continue
        now = target.inventory.cards[result.key]
        if now.set_hint and setnames.resolve(now.set_hint, session.sets[paths[game]]) is None:
            continue
        item = cmd_identify.Item(
            capture=sidecar.Capture(
                photo=photo, box=now.box, index=now.index, set_hint=now.set_hint, game=now.game,
                metadata_finish=tuple(now.metadata_finish) if now.metadata_finish else None,
            ),
            photo_sha256=digest, game=game, strategy=str(games.get(game)["prompt"]),
            printed=prints.get(result.key), print_tried=True,
        )
        if rehearsal:
            item.identification = dict(result.payload)
        else:
            cmd_identify._adopt_cached(item, target.cache.get(result.key), {})
        if cmd_identify.record_adopted(target, item, session.open_run().name):
            adopted.append(result.key)
    return adopted


def _stamp(path):
    st = path.stat()
    return st.st_mtime_ns, st.st_size


def _drop_banked(writable, key: str) -> None:
    """Drop the free reader's own row from a card it is about to answer again: a matcher write never
    overwrites, so the old answer would be adopted in place of the new one."""
    row = writable.cache.entries.get(key)
    if row is not None and row.engine == ENGINE_MATCHER and not row.cleared_by_human:
        del writable.cache.entries[key]


def _cards_that_stop(join_over, run, keys) -> dict:
    """`{key: error}` of the run's cards whose own data stops a join, each joined alone. Any other
    error raises: it is nobody's card."""
    stops: dict = {}
    for key in keys:
        try:
            join_over(run, [key])
        except join.EmptyCatalog:
            raise
        except Exception as exc:
            if not _a_cards_own_data(exc):
                raise
            stops[key] = exc
    return stops


def _set_run_cards_aside(session: "_Session", stops: dict, inventory, say) -> None:
    """The cards that stop the open run's join leave it and the free reader's work: each is set aside
    with its cause (`sweep.set_aside`), named in one log line, and dropped from the run's record, so a
    press can join the rest."""
    from cli import resolve

    views = resolve.box_views(inventory, boxes={inventory.cards[k].box for k in stops})
    causes = {}
    for key, exc in stops.items():
        card = inventory.cards[key]
        cause = f"{type(exc).__name__}: {exc}"
        causes[key] = (str(card.capture_id or ""), cause)
        place = join.place_text(_game_of(card), views.get(card.box, join.BoxView()).at(card.box, card.index))
        say(f"sweep           set aside {place}: {cause}")
    sweep.set_aside(causes)
    session.keys = [k for k in session.keys if k not in stops]
    cards = session.run.manifest.get("cards") or {}
    session.run.set(selection={"keys": list(session.keys)}, cards={k: v for k, v in cards.items() if k not in stops})


def _write_chunk(
    store, results, meta, noted, *, adopt: bool, session: "_Session", banked: set, say, prints: dict
) -> int:
    """ONE `Store.write` for one chunk's cards of ONE GAME (`session.game`), holding the lock only for
    writes. Every card the reader ACCEPTS gets the press's own adoption (`_adopt`, against an export
    of any age) and then, only when the export is from today (`priced`), the join's own write
    (`cmd_join.apply_join`), so a free match is `identified` as a paid read is. With no fresh export
    the cards are named into an unjoined run that a press's join (`do_run_match`) prices. A card the ladder
    cannot settle lands in review as a press leaves it. An unaccepted card is only noted as tried.

    THE JOIN'S READS HAPPEN BEFORE THE LOCK OPENS: the export parse, the catalog and the ladder
    (`resolve.load_from_store` over a read snapshot with the adoption applied to it in memory), and
    which SKU rows the export would change. The lock replays the adoption, re-checks that every
    card is still `captured` under the same capture id and that the export is still the file the
    prep read, and applies the prepared join. A card or export that moved sends the chunk back to
    the prep, twice at most, then it only banks the answers. After the lock closes the run gets a
    press's join record (corpus seed, `pricing.json`, manifest). Returns how many were accepted."""
    from cli import cmd_join, cmd_prices, resolve, runs
    from pipeline import corpus, pricing, routing, skus as skus_walk, tcgcsv

    game = session.game
    paths: dict = {}
    stamps: dict = {}
    if adopt:
        session.resume(store)
        accepts = any(r.accepted for r in results)
        if session.keys and (accepts or session.recover):
            cards = store.read().inventory.cards
            # A card since deleted, sent back to be read or moved to another game is not this run's to join.
            session.keys = [k for k in session.keys
                            if k in cards and cards[k].state != "captured" and _game_of(cards[k]) == game]
        session.recover = session.recover and bool(session.keys)
        if (accepts or session.recover) and (path := _export_for(game)) is not None:
            paths[game] = path
    # PRICES NEED THE PRESS'S FRESH EXPORT (`_export_for`): the join below runs only when the game's
    # covering export is from today. Otherwise the chunk NAMES its cards and they wait at join.
    priced = bool(paths) and _export_for(game, fresh=True) == paths[game]
    # A LOST prices.json PRICES NOTHING, and is asked before this chunk's own store write makes
    # listings: the cards are named and wait at join, where the press says why.
    if priced and cmd_prices.lost_prices():
        priced, session.prices_lost = False, True
    if paths and not priced:
        session.leave_joined()
    threshold = pricing.check_threshold(corpus.Corpus.read().policy_for(None)["threshold"]) if priced else None
    named: list = []
    disputed = 0

    for attempt in range(3):
        live = [r for r in results if r.accepted and r.payload is not None]
        resolved, fold, run = None, {}, None
        if paths and (live or session.recover) and attempt < 2:
            for path in paths.values():  # EACH PREP READS THE FILE AS IT NOW STANDS, and the lock re-checks against that
                try:
                    stamps[path] = _stamp(path)
                    if session.stamp.get(path) != stamps[path]:
                        export = tcgcsv.read_export(path)
                        session.parsed[path] = (export, runs.describe_source(path))
                        session.sets[path] = sorted({str(r.get(tcgcsv.SET_COLUMN) or "") for r in export.rows} - {""})
                        session.stamp[path] = stamps[path]
                except (*tcgcsv.UNREADABLE, OSError) as exc:
                    from pipeline import games

                    raise _PriceListFault(f"the {games.get(game)['display']} price list on this Mac could not be read") from exc
            snap = store.read()
            ready = [r for r in live if _still_here(snap.inventory, meta[r.key][0])]
            adopted = _adopt(snap, ready, meta, paths, session, prints, rehearsal=True)
            if priced and (adopted or session.recover):
                run = session.open_run()
                join_over = partial(
                    resolve.load_from_store, exports=paths, threshold=threshold, rule=pricing.MATCH,
                    basis=pricing.BASIS_MARKET, review_below=routing.CONFIDENCE_LOW, snapshot=snap,
                    export_cache=session.parsed,
                )
                try:
                    resolved = join_over(run, session.keys + adopted)
                except join.EmptyCatalog:
                    raise
                except Exception as exc:
                    if not (session.keys and _a_cards_own_data(exc)):
                        raise  # the reader stops or halves the chunk, and the same run is tried again
                    # A CARD THE RUN ALREADY HOLDS CAN STOP THE JOIN, AND THAT IS NOT THE NEW CARDS'
                    # FAULT. It is set aside only once the rest join without it: a raise here is theirs.
                    stops = _cards_that_stop(join_over, run, session.keys)
                    if not stops:
                        raise
                    rest = [k for k in session.keys if k not in stops] + adopted
                    if rest:
                        resolved = join_over(run, rest)
                        _set_run_cards_aside(session, stops, snap.inventory, say)
                        session.recover = session.recover and bool(session.keys)
                    else:
                        # Nothing is left to join, so nothing shows the fault is the cards' own and not
                        # the export's. The run keeps them and waits for a card that can show it.
                        say(f"sweep           {len(stops)} card(s) wait to join: each stops the join alone, "
                            "and no other card shows whose fault it is")
            if resolved is not None:
                book, _added, _written, choice = cmd_join.seed_corpus(run, resolved, write=False)
                skus_snap = store.read().skus
                for game_join in resolved.joins.values():
                    path = Path(str(game_join.source["path"]))
                    at, name = cmd_join._skus_stamp(game_join.source)
                    fold[path] = skus_walk.changed_rows(session.parsed[path][0].rows, at=at, source=name, skus=skus_snap)
        accepted = 0
        if resolved is not None:
            # THE INTENT, BEFORE THE LOCK: these keys are the run's, and it is not joined until its
            # record is written. A kill after the store write leaves a run the next worker finishes.
            run.set(selection={"keys": session.keys + adopted}, joined=False)
            cmd_prices.start_prices_file()  # before the store write: see the helper
        with store.write() as writable:
            if resolved is not None and (
                any(_stamp(p) != stamps[p] for p in paths.values())
                or [r.key for r in ready if not _still_here(writable.inventory, meta[r.key][0])]
            ):
                continue  # something moved since the prep: nothing written, prepare again
            ok = [r for r in (ready if resolved is not None else live)
                  if _still_here(writable.inventory, meta[r.key][0])]
            for result in results:
                if not (result.accepted and result.payload is not None) and _still_here(
                    writable.inventory, meta[result.key][0]
                ):
                    noted[result.key] = meta[result.key][1]
                    _drop_banked(writable, result.key)
            accepted = len(ok)
            if resolved is not None:
                keys = _adopt(writable, ok, meta, paths, session, prints)
                source = {Path(str(g.source["path"])): g.source for g in resolved.joins.values()}
                *_, disputed = cmd_join.apply_join(writable, resolved, fold, source)
                # DATED TO THE EXPORT, NEVER TO NOW: the oldest file joined (from today, `priced`), so the pricing screens see its true age.
                # No join at all: every card of the chunk is stood down, so nothing is read.
                at = min((int(Path(str(g.source["path"])).stat().st_mtime) for g in resolved.joins.values()), default=int(time.time()))
                table = cmd_join._pricing_table(run, resolved, choice, writable)
                cmd_join.record_readings(writable, run, table, at)
                session.keys = session.keys + [k for k in keys if k not in session.keys]
            else:
                named = _adopt(writable, ok, meta, paths if paths and not priced else {}, session, prints)
                session.keys = session.keys + [k for k in named if k not in session.keys]
            banked.update(r.key for r in ok if writable.inventory.cards[r.key].state == master.CAPTURED)
        break
    if resolved is not None:
        # FILES, OUTSIDE ANY LOCK, each safe to write again: `resume` finishes a run whose record
        # is missing, and the join over the same keys writes the same files.
        cmd_join.seed_corpus(run, resolved, checked=True)
        cmd_join.write_pricing_table(run, table, at)
        resolve.record_cards(run, session.keys, store.read().inventory)
        run.set(selection={"keys": list(session.keys)}, cards=run.manifest["cards"])
        cmd_join.record_join(run, resolved, routing.CONFIDENCE_LOW, disputed=disputed)
        session.recover = False
    elif named:
        # NAMED, NOT PRICED: the run is `collected` and not `joined`, which is the state a screen names
        # "needs join" and `pipeline_routes.do_run_match` finishes (it fetches per the same-day rule). The
        # next chunk of this game with a fresh export joins these cards too (`recover`). Nothing here prices a card.
        # COMPARE-AND-SET under the manifest lock: a press may have joined the run since `leave_joined`
        # looked. Then the run is left joined, and the named cards are moved to a run of their own.
        resolve.record_cards(session.run, session.keys, store.read().inventory)
        if not session.run.set_unless_joined(
            selection={"keys": list(session.keys)}, cards=session.run.manifest["cards"], collected=True
        ):
            old, session.run = session.run, None
            moved = list(named)
            new = session.open_run()
            session.keys = moved
            with store.write() as writable:
                for key in moved:
                    if key in writable.inventory.cards and writable.inventory.cards[key].run == old.name:
                        writable.inventory.cards[key].run = new.name
            resolve.record_cards(new, moved, store.read().inventory)
            new.set(selection={"keys": moved}, cards=new.manifest["cards"], collected=True, joined=False)
        session.recover = True
        session.waiting += len(named)
    session.drop_empty_run()
    return accepted


def _a_cards_own_data(exc: BaseException) -> bool:
    """True when a failure met while a chunk's answers are put on its cards belongs to one card's data
    (a claim its game does not have, a record that will not join). A failure of the store, the disk or
    a file every card shares is nobody's card."""
    from cli import runs
    from pipeline import corpus, decisions, tcgcsv

    if isinstance(exc, (sqlite3.Error, OSError, store_files.StoreError, runs.RunError, decisions.MalformedDecisions,
                        tcgcsv.MalformedCsv, UnicodeError, json.JSONDecodeError, MemoryError)):
        return False
    try:
        corpus.Corpus.read()  # a price file with a bad value raises as bad card data does
    except Exception:  # noqa: BLE001
        return False
    return True


def sweep_worker(say) -> int:
    """The background reader's worker (`identify/sweep.py` starts it): read the queue, then exit.

    It loads the model once and reads the waiting cards a few at a time until the queue is empty,
    the switch is off or it is sent SIGTERM. For each card it ACCEPTS it writes an `identifications`
    row with engine `marqo-b` (`Cache.put`, which never overwrites a Haiku or a cleared row) and
    then adopts it as a press does: the card is `identified`, joined against the game's export and
    routed (`_write_chunk`). It never spends. A card it cannot accept is remembered as tried
    against this photograph and waits for a press. One it accepts but cannot put on the card is held
    until the game's export folder changes (`sweep.hold`).

    A GAME WHOSE PRICE LIST CANNOT BE READ keeps its cards in the queue, and the other games' are read.

    EXIT CODES the watcher reads: 0 done, 3 "not ready" (no model file or index, or a runtime that
    cannot load: numpy or onnxruntime missing), 4 one game's price list could not be read, 1 a crash.
    Before each chunk it records the cards in `match-sweep-inflight.json`, so a crash that leaves no Python exception behind (an
    out-of-memory kill) still halves the next chunk and, alone, sets the card aside: it cannot loop."""
    from pipeline import games

    sweep.settle_inflight()
    sweep.release_old_marks()
    if not match.status()["ready"]:
        say("sweep           the model file or the fingerprints are not ready; nothing read")
        return sweep.EXIT_NOT_READY
    sweep.clear_unexplained()  # once, free: a mark with no reason is read again
    os.nice(10)  # the capture server and the feeder come first
    stop = []
    signal.signal(signal.SIGTERM, lambda _signum, _frame: stop.append(True))
    store = Store()
    accepted = tried = 0
    sessions: Dict[str, _Session] = {}  # one per game: a run, and its join, hold one game
    left_here: set = set()  # `(key, capture id)` banked or passed over by this worker: not read twice by it
    broken: Dict[str, str] = {}  # game -> why its price list stops it
    reading = False  # True only while the photographs are read: a failure then is a card's own
    chunk: dict = {}  # the chunk in hand, until it is done: the only cards a failure can be pinned on
    try:
        with match.Index() as index:
            sweep.set_blocked(None)
            while not stop:
                conn = db.open_read_only(db.path(store_files.inventory_dir()))
                try:
                    if not db.match_sweep_on(conn):
                        break
                    waiting = sweep.queue(conn, limit=sweep.chunk_limit(SWEEP_CHUNK), skip=left_here)
                finally:
                    conn.close()
                if not waiting:
                    break
                inventory = store.read().inventory
                passed = {(k, c) for k, c in waiting if k in inventory.cards and _game_of(inventory.cards[k]) in broken}
                if passed:
                    left_here.update(passed)
                    waiting = [w for w in waiting if w not in passed]
                    if not waiting:
                        continue
                chunk = dict(waiting)
                sweep.mark_inflight(chunk)
                reading = True
                requests, meta = [], {}
                noted: Dict[str, str] = {}
                for key, capture_id in waiting:
                    card = inventory.cards.get(key)
                    path = photos.find(card.cid) if card is not None else None
                    if card is None or path is None:
                        noted[key] = capture_id  # nothing to read now; a re-shoot changes the id
                        continue
                    game = str(card.game or games.DEFAULT_GAME)
                    requests.append(match.Request(
                        key=key, photo=path, game=game,
                        strategy=str(games.get(game)["prompt"]), set_hint=card.set_hint,
                        rarity_claim=card.rarity_claim,
                    ))
                    meta[key] = (card, capture_id, photos.sha256_of(path), path)
                results = match.read(requests, index) if requests else []
                # The photographs are read: a kill from here on blames nobody.
                reading = False
                sweep.clear_inflight()
                # THE PRINT OF EACH ACCEPTED CARD, IN ONE CALL, before any store lock (D2).
                accepts = [r for r in results if r.accepted]
                prints = {
                    r.key: said for r, said in zip(accepts, printread.read(
                        [(meta[r.key][3], _game_of(meta[r.key][0])) for r in accepts]
                    ))
                }
                # Each export folder as it stood BEFORE the export is looked for: one that lands mid-chunk is seen.
                exports = {
                    r.key: str(store_files.inventory_dir() / store_files.EXPORTS_DIRNAME / str(meta[r.key][0].game or games.DEFAULT_GAME))
                    for r in results if r.accepted
                }
                signatures = {folder: sweep.folder_signature(folder) for folder in set(exports.values())}
                banked: set = set()
                by_game: Dict[str, list] = {}
                for result in results:
                    by_game.setdefault(_game_of(meta[result.key][0]), []).append(result)
                for game, group in by_game.items():
                    chunk = {r.key: meta[r.key][1] for r in group}  # a fault from here is pinned on this game's cards
                    session = sessions.setdefault(game, _Session(game))
                    before = dict(noted)
                    try:
                        accepted += _write_chunk(store, group, meta, noted, adopt=True, session=session, banked=banked, say=say, prints=prints)
                    except join.EmptyCatalog:
                        # THE EXPORT CANNOT ANSWER THESE CARDS: nothing was written (the write rolled
                        # back). Bank the answers only; a press adopts them.
                        noted.clear()
                        noted.update(before)
                        accepted += _write_chunk(store, group, meta, noted, adopt=False, session=session, banked=banked, say=say, prints=prints)
                    except _PriceListFault as exc:
                        say(f"sweep           {exc}: {exc.__cause__}")
                        broken[game] = str(exc)
                        left_here.update((r.key, meta[r.key][1]) for r in group)
                    finally:
                        session.drop_empty_run()  # a failed join leaves no run with no card behind
                sweep.remember_tried(noted, [r for r in results if not r.accepted])
                sweep.hold({k: (meta[k][1], exports[k], signatures[exports[k]]) for k in banked})
                left_here.update((k, meta[k][1]) for k in banked)
                sweep.reset_chunk()
                sweep.set_fault(
                    " and ".join(broken.values()) or None,
                    " and ".join(games.get(g)["display"] for g in broken) or None,
                )
                chunk = {}
                tried += len(noted)
    except ImportError as exc:
        # A MISSING RUNTIME is "not ready", not a crash: the watcher waits 300 s and says why.
        say(f"sweep           the reader's runtime is not installed ({exc.name or exc}); nothing read")
        sweep.clear_inflight()
        sweep.set_blocked("runtime_missing")
        return sweep.EXIT_NOT_READY
    except Exception as exc:  # noqa: BLE001
        say(f"sweep           stopped by {type(exc).__name__}: {exc}")
        if reading:
            a_card = not isinstance(exc, sqlite3.Error)  # a locked or damaged index is not a card's fault
        else:
            a_card = bool(chunk) and _a_cards_own_data(exc)
        if a_card:
            # THE CHUNK HALVES (a lone card is set aside), so one bad card cannot hold the queue behind it.
            sweep.mark_inflight(chunk)  # cleared once the photographs were read
            # The cause is shown on screen, and an OSError's own words name a path, so it is put plainly.
            said = store_files.plain_cause(exc) if isinstance(exc, OSError) else exc
            sweep.settle_inflight(crashed=True, cause=f"{type(exc).__name__}: {said}")
        else:
            sweep.clear_inflight()  # nobody's card: the cards stay queued, and the screen names the fault
            sweep.set_fault(_stop_cause(exc))
        return 1
    say(f"sweep           {accepted} matched, {tried} left for a press")
    for lost, why in ((False, "no export from today"), (True, "prices.json is missing")):
        waiting_at_join = sum(session.waiting for session in sessions.values() if session.prices_lost == lost)
        if waiting_at_join:
            say(f"sweep           {waiting_at_join} named, not priced: {why}, so they wait at join")
    return sweep.EXIT_PRICE_LIST if broken else 0


def _row_is_read(card, payload, row) -> bool:
    """This SKU row is the card `payload` names: its number, and a name the row stands for."""
    from pipeline import games, identity_binding, tcgcsv

    strategy = games.get(str(card.game or games.DEFAULT_GAME))["join_key"]
    return (identity_binding.number_agrees(strategy, payload.get("number"), payload.get("printed_total"), row.number)
            and not join.name_disputes(payload.get("name"), [{tcgcsv.NAME_COLUMN: row.product_name}]))


def _disagrees(card, payload, skus=None) -> bool:
    """The free pick names another card than the filed one: a different number, or a name that
    matches nothing the filed name stands for (`join.name_disputes`, the join's own test).
    The filed card is the SKU's catalog row when `skus` has one, else the paid reader's words."""
    from pipeline import tcgcsv

    row = (skus or {}).get(card.sku) if card.sku else None
    if row:  # the filed card is the SKU's row
        return not _row_is_read(card, payload, row)
    if join.number_index_key(payload.get("number")) != join.number_index_key(card.read_number):
        return True
    return join.name_disputes(payload.get("name"), [{tcgcsv.NAME_COLUMN: card.read_name}])


def _audit_candidates(card, payload, skus) -> list:
    """What a person can choose for an audit warning: the listings of the free pick, then the filed
    listing. They come off the `skus` table, the only table an answer binds from. Where the table
    holds no listing of the pick, its bare name and number stand in its place: evidence, not a choice."""
    from cli import resolve
    from pipeline import games, setnames

    game = str(card.game or games.DEFAULT_GAME)
    line = games.get(game).get("product_line")
    picked = [row for row in skus.values() if row.raw and row.product_line == line and _row_is_read(card, payload, row)]
    named = setnames.resolve(str(payload.get("set") or ""), sorted({row.set_name for row in picked}))
    if named:
        picked = [row for row in picked if row.set_name == named]
    bare = [] if picked else [{"name": payload.get("name"), "number": payload.get("number"),
                               "printed_total": payload.get("printed_total"), "found_by": "free_reader"}]
    filed = skus.get(card.sku) if card.sku else None
    rows = [row.raw for row in picked] + ([filed.raw] if filed is not None and filed.raw else [])
    return bare + resolve._candidate_rows(rows, game=game)


def audit(say, *, write: bool = False) -> int:
    """`match audit [--write]`: the free reader over every card with a photo and an identity,
    with or without a SKU. Never spends. READS FIRST, NO LOCK (D88); the lock is taken once, for
    the write only, and re-checks each card is still the one that was read. A card the reader
    cannot accept is counted "not checked", never a disagreement. In stock goes to Review as
    `free_reader_disagrees` with its photo; sold is only listed."""

    if not match.status()["ready"]:
        say("match audit    not ready: the model file or the fingerprints are missing. Run `match prepare`.")
        return sweep.EXIT_NOT_READY
    lock = sweep.acquire_lock()  # the sweep's own lock: the two never load the model together
    if lock is None:
        say("match audit    the background reader is running and holds the model. Turn the Rig switch off, or wait, then run it again.")
        return 1
    try:
        return _audit_locked(say, write)
    finally:
        lock.close()


def _audit_locked(say, write: bool) -> int:
    from pipeline import games
    from pipeline.routing import FREE_READER_DISAGREES
    from store.queues import QueueEntry

    os.nice(10)  # the sweep's own level: the capture server and the feeder come first
    snapshot = Store().read()
    inventory, in_review = snapshot.inventory, set(snapshot.review.entries)
    waiting = {entry.position for queue in (snapshot.review, snapshot.parked) for entry in queue.open_entries}
    resolved = snapshot.review.closed_reader()  # answered or closed, in either list: queues nothing
    down = snapshot.stood_down()  # of those, closed on Review without an answer (D37)
    requests, meta = [], {}
    for key, card in sorted(inventory.cards.items()):
        path = photos.find(card.cid) if card.cid else None
        if path is None or not card.read_name or not card.read_number:
            continue
        game = str(card.game or games.DEFAULT_GAME)
        requests.append(match.Request(key=key, photo=path, game=game, strategy=str(games.get(game)["prompt"]), set_hint=card.set_hint, rarity_claim=card.rarity_claim))
        meta[key] = (card, path)
    started = time.time()
    try:
        with match.Index() as index:
            results = match.read(requests, index) if requests else []
    except ImportError as exc:
        say(f"match audit    not ready: the reader's runtime is not installed ({exc.name or exc})")
        return sweep.EXIT_NOT_READY
    per_card = (time.time() - started) / len(requests) if requests else 0.0
    unchecked, found, skipped, shut, answers = {}, [], 0, 0, 0
    for result in results:
        card, path = meta[result.key]
        if not (result.accepted and result.payload is not None):
            code = str(result.code or "unread")
            unchecked[code] = unchecked.get(code, 0) + 1
            continue
        bad = _disagrees(card, result.payload, snapshot.skus.entries)
        gone = card.state in master.TERMINAL_STATES
        closed = result.key in down
        # A question still open in one list outranks a closed entry in the other: nobody answered it.
        answered = not closed and result.key not in waiting and resolved(result.key)
        held = not closed and not answered and result.key in in_review
        say(f"{result.key:<8} {'disagree' if bad else 'agree':<9} filed {card.sku or 'no SKU'} as {card.read_name} {card.read_number}"
            + (f"; free read {result.payload.get('name')} {result.payload.get('number')}" if bad else "")
            + (f"; {card.state}" if gone else "") + ("; already in review" if bad and not gone and held else "")
            + ("; closed on Review" if bad and not gone and closed else "")
            + ("; already answered" if bad and not gone and answered else ""))
        if bad and not gone:
            if closed:
                shut += 1  # not queued: a closed question is not asked again (D37)
            elif answered:
                answers += 1  # not queued: a person's answer outlives the question
            elif held:
                skipped += 1  # a card already in review keeps its entry, whatever the reason
            else:
                found.append((result, card, path))
    queued = 0
    if write and found:
        offered = {result.key: _audit_candidates(card, result.payload, snapshot.skus.entries) for result, card, _ in found}
        with Store().write() as writable:  # the only lock, held for the write alone
            for result, card, path in found:
                try:
                    now = writable.inventory.aimed_card(card.box, card.index, card.cid)
                except master.AimRefused:
                    continue
                if (now.state in master.TERMINAL_STATES or now.capture_id != card.capture_id
                        or (now.read_name, now.read_number) != (card.read_name, card.read_number)
                        or result.key in writable.review.entries):
                    continue  # changed since the read: the answer is about another card or photograph
                payload = result.payload
                queued += writable.review.upsert(QueueEntry(
                    position=result.key, box=now.box, index=now.index,
                    label=join.place_text(now.game or games.DEFAULT_GAME, join.Position(box=now.box, index=now.index)),
                    photo=now.photo or str(path),
                    read={"name": payload.get("name"), "number": payload.get("number"),
                          "printed_total": payload.get("printed_total"), "set_hint": now.set_hint},
                    confidence=now.confidence, reason=FREE_READER_DISAGREES, market=None,
                    candidates=offered[result.key],
                ))
    why = ", ".join(f"{code} {n}" for code, n in sorted(unchecked.items()))
    disagree = len(found) + skipped + shut + answers  # every card in stock that disagrees, queued or not
    say(f"match audit    {len(requests)} read, {sum(unchecked.values())} not checked" + (f" ({why})" if why else "")
        + f", {disagree} in stock disagree, {skipped} already in review, {shut} closed on Review, "
        f"{answers} already answered, {queued} queued for Review ({per_card:.2f} s per card)"
        + ("" if write else f"; nothing written, add --write to queue {len(found)} of them"))
    return 0


def run(args, say) -> int:
    if getattr(args, "sweep_worker", False):
        return sweep_worker(say)
    if getattr(args, "sweep", False):
        return sweep.watch_main([])
    action = getattr(args, "match_action", None)
    if action == "status":
        return _status(args, say)
    if action == "prepare":
        return prepare(
            say,
            model_only=bool(getattr(args, "model_only", False)),
            fingerprints_only=bool(getattr(args, "fingerprints_only", False)),
        )
    if action == "audit":
        return audit(say, write=bool(getattr(args, "write", False)))
    say("usage: banchi match status | prepare [--model-only | --fingerprints-only] | audit [--write] | --sweep")
    return 64
