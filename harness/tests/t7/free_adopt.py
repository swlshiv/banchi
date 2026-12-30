"""T7 group: a free match makes the card identified, as a paid read does (owner's ruling).

Part of `harness/tests/t7_store_and_seams.py` (one verdict). The ruling: the background reader
(`cli/cmd_match.py:sweep_worker`) adopts every card it ACCEPTS through the press's own path
(`cli/cmd_identify.py:_adopt_cached` and `record_identification`, then the catalog join), so an
accepted card is `identified` with no press. An unaccepted card stays `captured` for a press's
paid second look. Nothing spends.

THE TWIN. The press path is the oracle: a second throwaway store, the same three cards, the
same fake matcher answers, read by `cmd_identify.run` (the press) and then `cmd_join.run`. What
the press leaves behind is what the sweep must leave behind. Nothing here loads the model or
touches the network: the matcher, the clock and the paid batch are fakes.

THE CARDS (fixtures/sv09_export_untouched.csv, SV09):
    A  Articuno 161/159, one stocked finish        the ladder settles it
    B  Dunsparce 120/159, normal and reverse       no claim, so `ambiguous_no_signal`
    C  Dunsparce 120/159, the matcher passes on it  stays `captured` for the paid second look
"""

from __future__ import annotations

import base64
import hashlib
import importlib
import importlib.util
import io
import json
import os
import re
import shutil
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from unittest import mock

from harness.tests import Checks
from harness.tests.t7 import engine_sweep
from harness.tests.t7.common import (
    ARTICUNO_SKU,
    identifications_for,
    FIXTURE_EXPORT,
    back_of,
    capture_payload,
    card_photo,
    cid_at,
    isolated_home,
    quiet,
)
from pipeline import routing, tcgcsv
from geometry import detect
from identify import batch, images, match, prompt, sweep
from server import capture_server
from store import cache as cache_mod
from store import clock, files, master
from store import session as store_session
from store.queues import QueueEntry
from store.session import Store

MATCHER, HAIKU = cache_mod.ENGINE_MATCHER, cache_mod.ENGINE_HAIKU
ARTICUNO = {"name": "Articuno", "number": "161", "printed_total": "159", "finish": "unknown", "confidence": "high"}
DUNSPARCE = {"name": "Dunsparce", "number": "120", "printed_total": "159", "finish": "unknown", "confidence": "high"}
AMBIGUOUS = "ambiguous_no_signal"
_N = iter(range(1, 10_000))


def _jpeg(**size) -> bytes:
    """A real, distinct JPEG: the press prepares a card it sends to the paid batch."""
    n = next(_N)
    out = io.BytesIO()
    card_photo((n * 7 % 256, n * 13 % 256, n * 29 % 256), **size).save(out, "JPEG")
    return out.getvalue()


def _shoot(said: dict, hint: str = "SV09", game: str = "pokemon", box: int = 3, size: tuple | None = None, **claims) -> str:
    """One captured Pokemon card hinted to `hint`, through the real route. Returns its key."""
    before = set(Store().read().inventory.cards)
    body = capture_payload(box, capture_id=f"adopt-{next(_N)}", game=game, set_hint=hint, **claims)
    body["image"] = base64.b64encode(_jpeg(**({"size": size} if size else {}))).decode("ascii")
    capture_server.do_capture(body)
    return next(iter(set(Store().read().inventory.cards) - before))


def _seed_export(*, blank_market: str = "", at: float | None = None, game: str = "pokemon", source=None, category: int = 3, set_ids=()) -> Path:
    """The fixture export where the reader looks for one: `inventory/.exports/<game>/`.

    A scope note sits beside it (the shape `pipeline_routes._write_note` writes: the whole
    Pokemon category, no set narrowing), so a reader that reuses only covered, fresh exports
    finds it too."""
    source = source or FIXTURE_EXPORT
    folder = files.inventory_dir() / files.EXPORTS_DIRNAME / game
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / "export-tcgplayer-adopt-fixture.csv"
    shutil.copyfile(source, target)
    if blank_market:  # a catalog row with no market price: an UNPRICED SKU
        table = tcgcsv.read_export(FIXTURE_EXPORT)
        rows = [dict(r, **{tcgcsv.MARKET_PRICE_COLUMN: ""}) if r["TCGplayer Id"] == blank_market else r for r in table.rows]
        tcgcsv.write_csv(target, table.header, rows)
    if at is not None:  # the day it was downloaded: `pipeline_routes._reusable` prices only from today (Central)
        os.utime(target, (at, at))
    Path(str(target) + ".scope.json").write_text(
        json.dumps({"game": game, "category_id": category, "set_ids": list(set_ids), "scope": "category" if not set_ids else "sets",
                    "widened": True, "bytes": target.stat().st_size, "at": master.now()}),
        "utf-8",
    )
    return target


def _central(*parts) -> datetime:
    return datetime(*parts, tzinfo=clock.CENTRAL)


@contextmanager
def _pinned_day(moment: datetime):
    """`clock.before_today` reads `clock._current` when it is given no `now`. Pinning it makes the
    US Central day of every export in the block a fact of the test, not of the hour it runs."""
    with mock.patch.object(clock, "_current", lambda: moment):
        yield


def _reused() -> bool:
    """Whether a press would reuse the Pokemon export for the whole category, at the pinned moment."""
    from server import pipeline_routes, tcg_export

    return pipeline_routes._reusable("pokemon", tcg_export.Scope(category_id=3, set_ids=())) is not None


def _results(keys, accepted: dict, picks: dict | None = None):
    """The fake matcher: `accepted` maps a key to its answer; every other key is passed on, with the
    top picks that `picks` names for it."""
    def read(requests, _index=None, *_a, **_k):
        return [
            match.Result(r.key, True, dict(accepted[r.key], engine=MATCHER), margin=0.2, floor=0.95)
            if r.key in accepted
            else match.Result(r.key, False, None, match.UNREAD_MARGIN, margin=0.03, floor=0.9,
                              candidates=(picks or {}).get(r.key, []))
            for r in requests
        ]
    return read


@contextmanager
def _fake_matcher(read):
    with mock.patch.object(match, "status", lambda *_a, **_k: {"ready": True}), \
            mock.patch.object(match, "Index", engine_sweep._FakeIndex), \
            mock.patch.object(match, "read", read), \
            mock.patch.object(os, "nice", lambda _n: 0), \
            mock.patch("signal.signal", lambda *_a: None):
        yield


def _sweep(read, expect_code: int = 0, lines: list | None = None) -> int:
    """Run the background worker over the store's queue, once, under the fake matcher.

    `lines`, when given, collects what the worker says (its `say` lines)."""
    from cli import cmd_match

    engine_sweep._switch(True)
    reads = []

    def counted(requests, index=None, *a, **k):
        reads.append([r.key for r in requests])
        if len(reads) > 5:  # a queue that never empties ends as a red case, not a hang
            engine_sweep._switch(False)
        return read(requests, index, *a, **k)

    say = lines.append if lines is not None else (lambda _line: None)
    with _fake_matcher(counted), quiet():
        code = cmd_match.sweep_worker(say)
    assert code == expect_code, f"the worker exited {code}, expected {expect_code}"
    return len(reads)


def _press(keys, accepted: dict, paid: dict, *, picks: dict | None = None, paid_by: dict | None = None):
    """The press: `identify --keys <keys> --engine marqo-b`, free first, a fake paid batch.

    `paid_by` gives a key its own paid answer in place of `paid`.

    Returns (keys sent to the paid batch, keys `record_identification` was called for,
    keys `_adopt_cached` was called for)."""
    from cli import __main__ as cli_entry
    from cli import cmd_identify

    sent, recorded, adopted = [], [], []
    real_record, real_adopt = master.Inventory.record_identification, cmd_identify._adopt_cached
    (Path(os.environ[files.HOME_ENV]) / "captures" / "cards").mkdir(parents=True, exist_ok=True)

    own = {cmd_identify._custom_id(k): said for k, said in (paid_by or {}).items()}

    def fake_batch(requests, log=None, on_submit=None):
        outcomes = {}
        for r in requests:
            sent.append(r.custom_id)
            said = prompt.parse(dict(own.get(r.custom_id, paid)), r.strategy)
            outcomes[r.custom_id] = batch.Outcome(r.custom_id, batch.SUCCEEDED, identification=said)
        return batch.BatchRun(outcomes=outcomes)

    def record(self, key, **kw):
        recorded.append(key)
        return real_record(self, key, **kw)

    def adopt(item, entry, fingerprints):
        adopted.append(item.key)
        return real_adopt(item, entry, fingerprints)

    argv = ["identify", "--keys", ",".join(keys), "--engine", "marqo-b"]
    preflight = lambda requests, *_a, **_k: {  # noqa: E731
        "cards": len(requests), "can_read": len(requests), "unread": {}, "state": {"ready": True},
    }
    with _fake_matcher(_results(keys, accepted, picks)), mock.patch.object(match, "preflight", preflight), \
            mock.patch.object(cmd_identify.batch, "run_batch", fake_batch), \
            mock.patch.object(master.Inventory, "record_identification", record), \
            mock.patch.object(cmd_identify, "_adopt_cached", adopt), quiet():
        code = cmd_identify.run(cli_entry.build_parser().parse_args(argv), lambda _l: None)
    assert code == 0, f"the press exited {code}"
    return sent, recorded, adopted


def _join(keys, export: Path) -> None:
    from cli import __main__ as cli_entry
    from cli import cmd_join

    argv = ["join", "--keys", ",".join(keys), "--export", str(export)]
    with quiet():
        code = cmd_join.run(cli_entry.build_parser().parse_args(argv), lambda _l: None)
    assert code == 0, f"the join exited {code}"


def _refresh(export: Path, *, write: bool = False, as_json: bool = False) -> list:
    """`queue refresh`, the verb a person runs: a preview, or with `write` the real pass. Returns what it said."""
    from cli import __main__ as cli_entry
    from cli import cmd_queue

    lines: list = []
    argv = ["queue", "refresh", "--export", str(export), *(["--write"] if write else []), *(["--json"] if as_json else [])]
    with quiet():
        code = cmd_queue.run(cli_entry.build_parser().parse_args(argv), lines.append)
    assert code == 0, f"the refresh exited {code}"
    return lines


def _counted_as(lines: list, label: str) -> int | None:
    """The number on the refresh's `<label> <n>` line, None when it has no such line."""
    return next((int(line[len(label):].split()[0]) for line in lines if line.startswith(label + " ")), None)


def _card(key: str) -> tuple:
    """What a reading leaves on a card. Not `run` (a press stamps its run; the reader has none)."""
    c = Store().read().inventory.cards[key]
    return (c.state, c.read_name, c.read_number, c.read_printed_total, c.confidence,
            c.detected_finish, c.name, c.number, c.printed_total)


def _review(keys) -> list:
    """The review queue's (position, reason) rows for these cards."""
    entries = Store().read().review.entries
    return sorted((k, entries[k].reason) for k in keys if k in entries)


def _skus() -> list:
    return sorted(str(s) for s in Store().read().skus.entries)


def _matches(keys, export: Path) -> dict:
    """`resolve.load_from_store`'s answer: SKU -> (positions, finish stage, market price)."""
    from cli import resolve, runs
    from pipeline import tcgcsv

    run = runs.Run(directory=files.runs_dir() / "adopt-probe", manifest={})
    resolved = resolve.load_from_store(run, list(keys), {"pokemon": export})
    return {
        sku: (sorted(f"{p.box}/{p.index}" for p in m.positions), list(m.stages), m.row[tcgcsv.MARKET_PRICE_COLUMN])
        for sku, m in sorted(resolved.matches.items())
    }


def _twin_home(accepted_for, paid):
    """The press path on a fresh store, run to the end (identify, then join). Returns what it left."""
    a, b, c = (_shoot(ARTICUNO), _shoot(DUNSPARCE), _shoot(DUNSPARCE))
    export = _seed_export()
    _press([a, b, c], {a: ARTICUNO, b: DUNSPARCE}, paid)
    _join([a, b, c], export)
    return {
        "cards": {k: _card(k) for k in (a, b)},
        "review": _review((a, b)),
        "skus": _skus(),
        "matches": _matches((a, b), export),
        "keys": (a, b, c),
    }


# ----------------------------------------------------------------------- 1, 2, 3, 4, 6 together


def check_free_match_identifies(checks: Checks) -> None:
    checks.note("")
    checks.note("FREE MATCH IS IDENTIFIED — the sweep adopts an accepted card as a press would")
    from cli import cmd_identify

    with isolated_home():
        twin = _twin_home(None, DUNSPARCE)
    a, b, c = twin["keys"]
    checks.equal(twin["cards"][a][0], master.IDENTIFIED, "(twin) the press identifies the settled card")
    checks.equal(twin["review"], [(b, AMBIGUOUS)], "(twin) the press sends only the unsettled card to review, as ambiguous_no_signal")
    checks.ok(a in {p for v in twin["matches"].values() for p in v[0]}, "(twin) the settled card is matched to a SKU")

    with isolated_home():
        a2, b2, c2 = (_shoot(ARTICUNO), _shoot(DUNSPARCE), _shoot(DUNSPARCE))
        checks.equal((a2, b2, c2), (a, b, c), "both stores hold the same three positions")
        export = _seed_export()
        c_before = repr(Store().read().inventory.cards[c])
        adopted = []
        real = cmd_identify._adopt_cached
        with mock.patch.object(cmd_identify, "_adopt_cached", lambda i, e, f: (adopted.append(i.key), real(i, e, f))[1]):
            _sweep(_results((a, b, c), {a: ARTICUNO, b: DUNSPARCE}))

        # 1. identified, with what a press gives
        checks.equal(_card(a)[0], master.IDENTIFIED, "1. a sweep-accepted card is `identified`, with no press")
        checks.equal(_card(a), twin["cards"][a], "1. and carries the reading a press records (name, number, finish, confidence)")
        checks.equal(_skus(), twin["skus"], "1. the SKU table holds what the press's join put there")
        checks.equal(_matches((a, b), export), twin["matches"], "1. SKU, finish rung and price match the press's, per SKU")
        checks.equal(sorted(adopted), sorted([a, b]), "1. the adoption ran through `cmd_identify._adopt_cached`, once per accepted card (one home)")

        # 2. the ladder cannot settle B: review, same reason, same state a press leaves
        checks.equal(_review((a, b)), twin["review"], "2. an accepted card the ladder cannot settle is in review with the press's reason")
        checks.equal(_card(b), twin["cards"][b], "2. and its card state is what a press leaves")

        # 3. an unaccepted card is untouched
        checks.equal(repr(Store().read().inventory.cards[c]), c_before, "3. an unaccepted card stays `captured`, byte for byte")
        checks.ok(_review((c,)) == [] and Store().read().cache.get(c) is None, "3. with no queue entry and no cache row")
        checks.ok(c in engine_sweep.sweep.tried(), "3. and is recorded as tried, for the press's paid second look")

        # 6. re-shoot of an adopted card
        a_before, b_before, review_before = _card(a), _card(b), _review((a, b))
        engine_sweep._reshoot(a)
        engine_sweep._reshoot(b)
        checks.equal((_card(a), _card(b)), (a_before, b_before), "6. a re-shot adopted card keeps its state and reading (`do_reshoot` leaves the record)")
        checks.equal(_review((a, b)), review_before, "6. and keeps its review entry")
        checks.ok(Store().read().cache.get(a) is None, "6. while its marqo-b row is dropped, as the re-shoot rule says")
        engine_sweep._switch(True)
        checks.ok(a not in engine_sweep._queue() and b not in engine_sweep._queue(), "6. an identified card is not queued for the reader again")


def check_press_after_sweep(checks: Checks) -> None:
    checks.note("")
    checks.note("PRESS AFTER SWEEP — bills the unaccepted card only, adopts nothing twice")
    with isolated_home():
        a, b, c = (_shoot(ARTICUNO), _shoot(DUNSPARCE), _shoot(DUNSPARCE))
        _seed_export()
        _sweep(_results((a, b, c), {a: ARTICUNO, b: DUNSPARCE}))
        checks.equal(_card(a)[0], master.IDENTIFIED, "(precondition) the sweep identified the accepted card")
        before = {k: repr(Store().read().inventory.cards[k]) for k in (a, b)}
        review_before = Store().read().review.entries[b].first_seen if b in Store().read().review.entries else None
        sent, recorded, _adopted = _press([a, b, c], {a: ARTICUNO, b: DUNSPARCE}, DUNSPARCE)
        checks.equal(len(sent), 1, "4. the press bills exactly one card: the one the reader passed on")
        checks.equal(recorded, [c], "4. and records an identification for that card only: the accepted ones are not written again")
        checks.equal({k: repr(Store().read().inventory.cards[k]) for k in (a, b)}, before, "4. the accepted cards are unchanged by the press")
        entry = Store().read().review.entries.get(b)
        checks.ok(entry is not None and entry.first_seen == review_before, "4. and the review entry the reader made is the one still there")


# ------------------------------------------------------------------------------ 5. the lock


def check_sweep_one_lock_per_chunk(checks: Checks) -> None:
    """MEASURE: count entries into `Store.write` while `sweep_worker` runs, against the number of
    `match.read` calls (one per chunk of `SWEEP_CHUNK`). The server is threaded, so a lock per
    card would hold every capture request behind the reader. Ten accepted cards are two chunks
    (8 and 2): the count must be 2, and every card must be identified by it."""
    checks.note("")
    checks.note("LOCK COST — one `Store.write` per chunk, never per card")
    with isolated_home():
        keys = [_shoot(ARTICUNO) for _ in range(10)]
        _seed_export()
        writes = []
        real = store_session.Store.write

        def counted(self, *a, **k):
            writes.append(1)
            return real(self, *a, **k)

        with mock.patch.object(store_session.Store, "write", counted):
            chunks = _sweep(_results(keys, {k: ARTICUNO for k in keys}))
        states = {Store().read().inventory.cards[k].state for k in keys}
        checks.equal(states, {master.IDENTIFIED}, "all ten accepted cards are identified by the sweep")
        checks.equal(chunks, 2, "ten cards are read in two chunks")
        checks.equal(len(writes), chunks, "and the worker enters `Store.write` once per chunk, not per card")


def _worklist() -> list:
    """`do_pipeline_worklist`'s SKU rows, minus what a run name or a photo digest would vary."""
    from server import pipeline_routes

    rows = pipeline_routes.do_pipeline_worklist([])["skus"] or []
    keep = ("sku", "bucket", "copies", "add_to_quantity", "backstock", "live_before", "committed",
            "copies_out", "nothing_to_add", "condition", "snap", "presets", "rule_price")
    return sorted(
        ({k: r.get(k) for k in keep} | {"at": sorted((p["box"], p["index"]) for p in r["positions"])} for r in rows),
        key=lambda r: r["sku"],
    )


def _unsent() -> list:
    """The unsent ledger the worklist's roster carries: copies owed per run, run name dropped."""
    from server import pipeline_routes

    roster = pipeline_routes.do_pipeline_worklist([])["roster"] or []
    return sorted(r["unsent"] for r in roster if r.get("unsent"))


def _corpus() -> dict:
    from pipeline import corpus

    return {sku: (a.value, a.channel) for sku, a in sorted(corpus.Corpus.read().answers.items())}


def _twin_pricing(blank: str):
    """The press, then the join, on a fresh store: what the worklist, the ledger and the corpus say."""
    a, b, c = (_shoot(ARTICUNO), _shoot(DUNSPARCE), _shoot(DUNSPARCE))
    export = _seed_export(blank_market=blank)
    _press([a, b, c], {a: ARTICUNO, b: DUNSPARCE}, DUNSPARCE)
    _join([a, b, c], export)
    return _worklist(), _unsent(), _corpus()


def check_adopted_card_is_priced(checks: Checks) -> None:
    checks.note("")
    checks.note("PRICING — a reader-adopted card is on the worklist, in the ledger and in the corpus as a press leaves it")
    for blank, label in (("", "a priced SKU"), ("8608859", "an unpriced SKU")):
        with isolated_home():
            twin = _twin_pricing(blank)
        checks.ok(bool(twin[0]) and bool(twin[1]), f"(twin, {label}) the press leaves a SKU on the worklist and copies in the unsent ledger")
        with isolated_home():
            a, b, c = (_shoot(ARTICUNO), _shoot(DUNSPARCE), _shoot(DUNSPARCE))
            _seed_export(blank_market=blank)
            _sweep(_results((a, b, c), {a: ARTICUNO, b: DUNSPARCE}))
            checks.equal(_worklist(), twin[0], f"1. {label}: the adopted card is on the worklist with the press twin's SKU, bucket, price and presets")
            checks.equal(_unsent(), twin[1], f"1. {label}: and the unsent ledger owes the twin's copies")
            checks.equal(_corpus(), twin[2], f"2. {label}: and the corpus holds the twin's answers (an unpriced SKU is seeded, not left out)")


RIFTBOUND_EXPORT = FIXTURE_EXPORT.with_name("riftbound_export_untouched.csv")  # the largest in fixtures/ (1.7 MB)
ADAPTATRON = {"name": "Adaptatron", "number": "056", "printed_total": "298", "finish": "unknown", "confidence": "high"}


@contextmanager
def _after_prep(action, *, times: int):
    """Run `action()` after the prep's join reads, the first `times` calls: the window between
    the prep (a read snapshot, no lock) and the lock. Yields the list of prep calls."""
    from cli import resolve

    calls = []
    real = resolve.load_from_store

    def prep(*a, **k):
        out = real(*a, **k)
        calls.append(1)
        if len(calls) <= times:
            action()
        return out

    with mock.patch.object(resolve, "load_from_store", prep):
        yield calls


def _touch(path: Path, back: float) -> None:
    stamp = time.time() - back
    os.utime(path, (stamp, stamp))


def check_lock_hold_cold_session(checks: Checks) -> None:
    """BOUND: inside a sweep chunk's `Store.write`, ZERO export parses, catalog walks (`load_from_store`)
    and ladder walks. The server is threaded, so every capture request waits out the hold, and the
    hold may only write what the prep prepared. This is a count and not a stopwatch because a
    stopwatch is a cry-wolf guard: measured here, the hold was 23 ms with the reads outside it and
    59 ms with them inside (one parse of the export alone is 15 to 22 ms), a 2.5x gap that CI load
    swallows. The hold is still reported. The worker is cold (a new session, nothing parsed ahead)
    over `riftbound_export_untouched.csv`, 1.7 MB, the largest export in `fixtures/`."""
    from cli import resolve

    checks.note("")
    checks.note("LOCK HOLD — a cold session over the largest export reads nothing of the export under the lock")
    with isolated_home():
        keys = [_shoot(ADAPTATRON, hint="", game="riftbound") for _ in range(8)]
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        held, under, holds = [], [], []
        real_write, real_parse, real_load = store_session.Store.write, tcgcsv.read_export, resolve.load_from_store

        @contextmanager
        def timed(self, *a, **k):
            with real_write(self, *a, **k) as snap:
                held.append(1)
                start = time.perf_counter()
                try:
                    yield snap
                finally:
                    held.pop()
                    holds.append(time.perf_counter() - start)

        def watch(real, name):
            def wrapped(*a, **k):
                if held:
                    under.append(name)
                return real(*a, **k)
            return wrapped

        with mock.patch.object(store_session.Store, "write", timed), \
                mock.patch.object(tcgcsv, "read_export", watch(real_parse, "read_export")), \
                mock.patch.object(resolve, "load_from_store", watch(real_load, "load_from_store")), \
                _printed({}, held=held) as prints:
            _sweep(_results(keys, {k: ADAPTATRON for k in keys}))
        checks.equal({_card(k)[0] for k in keys}, {master.IDENTIFIED}, "the eight accepted Riftbound cards are identified")
        checks.equal(under, [], f"1. no export parse or catalog walk runs inside the lock (longest hold {max(holds) * 1000:.0f} ms)")
        checks.equal(sum(len(cids) for cids, _locked in prints), 8, "2. the print of each accepted card is read, once")
        checks.ok(0 < len(prints) < 8, "3. several photographs are read in one call, not one call for each card",
                  f"calls: {len(prints)}")
        checks.equal([locked for _cids, locked in prints if locked], [], "4. and no print is read inside the lock")


def _edited_mid_read(checks: Checks, label: str, claims: dict, *, accepted: bool) -> None:
    """A claims edit through the real route while the reader holds the card (inside `match.read`)."""
    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(ARTICUNO)
        _seed_export()
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)  # an edit of the game can be joined
        box, index = map(int, a.split("/"))
        asked = []  # what the reader was told of card `a`, one entry per read of it

        def read(requests, _index=None, *_a, **_k):
            mine = [r for r in requests if r.key == a]
            asked.extend((r.set_hint, r.rarity_claim, r.game) for r in mine)
            first = bool(mine) and len(asked) == 1
            if first:
                capture_server.do_put_card(box, index, dict(claims, cid=engine_sweep.cid_at(box, index)))
            taken = {b: ARTICUNO, **({a: ARTICUNO} if first and accepted else {})}
            return _results((a, b), taken)(requests)

        try:
            _sweep(read)
            stopped = None
        except AssertionError as exc:  # `_sweep` asserts the worker's exit code
            stopped = str(exc)
        checks.equal(stopped, None, f"{label}: the reader carries on after the edit")
        card = Store().read().inventory.cards[a]
        now = (card.set_hint, card.rarity_claim, card.game)
        checks.equal(card.state, master.CAPTURED, f"{label}: the answer read under the old claims is not put on the card")
        checks.ok(len(asked) > 1 and asked[-1] == now, f"{label}: the card is read again, under the claims as they now stand",
                  f"reads of the card: {asked!r}, its claims now: {now!r}")
        checks.equal(_card(b)[0], master.IDENTIFIED, f"{label}: the card nobody edited, read beside it, is identified")


def check_edited_during_read(checks: Checks) -> None:
    checks.note("")
    checks.note("EDITED MID-READ: an answer read under claims that changed since is thrown away, and the card read again")
    for label, claims in (
        ("set hint", {"set_hint": "SV10"}),
        ("rarity claim", {"rarity_claim": ["Common"]}),
        ("game", {"game": "riftbound"}),
    ):
        _edited_mid_read(checks, f"{label}, old answer accepted", claims, accepted=True)
    _edited_mid_read(checks, "set hint, old answer not accepted", {"set_hint": "SV10"}, accepted=False)


def check_free_match_against_claim_goes_to_review(checks: Checks) -> None:
    """A free match is one signal: its name and number are copied from one catalog row. The export's
    Articuno 161/159 is an Illustration Rare."""
    mismatch = "rarity_claim_mismatch"
    checks.note("")
    checks.note("FREE MATCH AGAINST THE CLAIM: a contradicting rarity claim sends the card to Review, not to a listing")

    def left(key: str) -> tuple:
        return Store().read().inventory.cards[key].sku, _review((key,))

    with isolated_home():
        wrong = _shoot(ARTICUNO, rarity_claim=["Common"])
        right = _shoot(ARTICUNO, rarity_claim=["Illustration Rare"])
        export = _seed_export()
        _sweep(_results((wrong, right), {wrong: ARTICUNO, right: ARTICUNO}))
        checks.equal(left(wrong), (None, [(wrong, mismatch)]), "1. the reader's match against a Common claim is queued for Review and bound to nothing")
        _join([wrong], export)
        checks.equal(left(wrong), (None, [(wrong, mismatch)]), "1. and a later join keeps it that way")

        def said_free(key: str):
            entry = Store().read().review.entries.get(key)
            return None if entry is None else entry.read.get("free_reader", False)

        checks.equal(said_free(wrong), True, "1. and the entry says the free reader named it")
        paid = _shoot(ARTICUNO, rarity_claim=["Common"])
        with Store().write() as snap:
            snap.cache.put(paid, dict(ARTICUNO, name="Zapdos"), "sha-paid", "fp", engine=HAIKU)
            snap.inventory.record_identification(paid, name="Zapdos", number="161", printed_total="159", confidence="high", run=None)
        _join([paid], export)
        checks.equal(said_free(paid), False, "control: a paid read's entry does not say the free reader named it")
        checks.ok(left(right)[0] is not None and left(right)[1] == [], "control: a claim that agrees lets the match bind with no question")

    with isolated_home():
        wrong = _shoot(ARTICUNO, rarity_claim=["Common"])
        export = _seed_export()
        _press([wrong], {wrong: ARTICUNO}, ARTICUNO)
        _join([wrong], export)
        checks.equal(left(wrong), (None, [(wrong, mismatch)]), "2. a free match made by a press is held for Review the same way")

    with isolated_home():
        paid = _shoot(ARTICUNO, rarity_claim=["Common"])
        export = _seed_export()
        with Store().write() as snap:
            snap.cache.put(paid, dict(ARTICUNO), "sha-paid", "fp", engine=HAIKU)
            snap.inventory.record_identification(paid, name="Articuno", number="161", printed_total="159", confidence="high", run=None)
        _join([paid], export)
        checks.ok(left(paid)[0] is not None and left(paid)[1] == [], "control: a paid read whose own name agrees still releases the claim")

    with isolated_home():
        bound = _shoot(ARTICUNO)
        export = _seed_export()
        _sweep(_results((bound,), {bound: ARTICUNO}))
        checks.equal(left(bound), (ARTICUNO_SKU, []), "(precondition) with no claim the free match binds the card")
        # As an older Banchi left it: the claim was corrected and the card kept its product.
        with Store().write() as snap:
            snap.inventory.cards[bound].rarity_claim = ["Common"]
        _join([bound], export)
        checks.equal(left(bound), (ARTICUNO_SKU, []),
                     "3. a card already bound under a contradicting claim keeps its product and is not asked about again")

    with isolated_home():
        matched = _shoot(ARTICUNO)
        export = _seed_export()
        _sweep(_results((matched,), {matched: ARTICUNO}))
        box, index = map(int, matched.split("/"))
        capture_server.do_put_card(box, index, {"rarity_claim": ["Common"], "cid": engine_sweep.cid_at(box, index)})
        _join([matched], export)
        checks.equal(left(matched), (None, [(matched, mismatch)]),
                     "4. a match that only a join gave is asked about once a claim is corrected against it")


def check_game_price_list_with_no_run(checks: Checks) -> None:
    """A card with a free answer and no run waits on its game's whole price list, which one route fetches."""
    from server import pipeline_routes

    checks.note("")
    checks.note("PRICE LIST WITH NO RUN: the not-filed sheet's press fetches a game's list, and the reader files the cards")

    def press(port: int, game: str) -> tuple:
        status, body, _ = engine_sweep.request(port, "POST", f"/pipeline/games/{game}/export", payload={})
        try:
            said = json.loads(body)
        except ValueError:
            said = {}
        return status, said, (said.get("error") or {}).get("code")

    def kept(game: str) -> list:
        return sorted(p.name for p in (files.inventory_dir() / files.EXPORTS_DIRNAME / game).glob("*.csv"))

    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        answer = _results((a, b), {a: ARTICUNO, b: DUNSPARCE})
        _sweep(answer)
        checks.equal((_card(a)[0], _sweep_runs()), (master.CAPTURED, []), "(precondition) the card waits, and it is in no run")
        rows = pipeline_routes.do_pipeline_match_sweep(f"{a},{b}", "unadopted").get("cards") or []
        checks.equal({row.get("game_id") for row in rows}, {"pokemon"}, "1. the not-filed sheet's row names the game to press for")
        with _portal() as asked, engine_sweep._serving() as port:
            status, said, code = press(port, "pokemon")
            checks.equal((status, code, said.get("reused")), (200, None, False), "2. the press fetches the game's list with no run")
            checks.equal(asked, [(3, [])], "2. the whole category, narrowed to no set")
            after = pipeline_routes.do_pipeline_match_sweep(f"{a},{b}", "unadopted").get("cards") or []
            checks.equal([bool(row.get("list_here")) for row in rows], [False, False],
                         "2. (control) before the press, no row says its game's list is here")
            checks.equal([row.get("list_here") for row in after], [True, True],
                         "2. after it, the sheet's read says each game's list is here, so a reload does not offer the fetch again")
            checks.ok(bool(said.get("rows")), "2. and says how many rows it holds", repr(said))
            _sweep(answer)
            checks.equal((_card(a)[0], _card(b)[0]), (master.IDENTIFIED, master.IDENTIFIED), "3. the free reader then files the waiting cards")
            status, said, _code = press(port, "pokemon")
            checks.equal((status, said.get("reused"), len(asked)), (200, True, 1), "4. a second press the same day reuses the file and asks nothing")

    with isolated_home():
        with mock.patch.object(pipeline_routes.tcg_export, "fetch", lambda _scope: Path(FIXTURE_EXPORT).read_bytes()), \
                engine_sweep._serving() as port:
            status, _said, code = press(port, "riftbound")
            checks.equal((status, code), (409, "export_wrong_game"), "5. another game's file is refused")
            checks.equal(kept("riftbound"), [], "5. and is not kept")
            status, _said, code = press(port, "nosuchgame")
            checks.equal((status, code), (400, "export_no_category"), "6. a game with no category is refused")
        with _portal(refuse=(89,)), engine_sweep._serving() as port:
            status, _said, code = press(port, "riftbound")
            checks.equal((status, code), (502, "tcg_export_rejected"), "7. a refused download keeps its own code")

    with isolated_home():
        passed = "The download passed the limit and was abandoned."

        def too_large(_scope):
            raise pipeline_routes.tcg_export.FetchRefusal("tcg_export_too_large", passed)

        with mock.patch.object(pipeline_routes.tcg_export, "fetch", too_large), engine_sweep._serving() as port:
            status, said, code = press(port, "pokemon")
            checks.equal((status, code), (502, "tcg_export_too_large"), "8. a list over the download limit keeps its own code")
            checks.equal((said.get("error") or {}).get("message"), passed,
                         "8. and gets no advice about narrowing it: a game's own list is whole on purpose")

        def over_the_limit(_scope):  # the download's own refusal, in its own words
            with mock.patch.object(pipeline_routes.tcg_export, "MAX_BYTES", 10):
                return pipeline_routes.tcg_export._check_body(b"x" * 11, {})

        with mock.patch.object(pipeline_routes.tcg_export, "fetch", over_the_limit), engine_sweep._serving() as port:
            status, said, code = press(port, "pokemon")
            message = str((said.get("error") or {}).get("message") or "")
            checks.equal((status, code), (502, "tcg_export_too_large"), "9. (control) the download's own refusal reaches the sheet")
            checks.ok("under 2 MB" not in message and "is not one" not in message,
                      "9. it does not call a whole game's list too large to be a real list", message)

    with isolated_home():
        card = _shoot(ARTICUNO)
        _sweep(_results((card,), {card: ARTICUNO}))
        _seed_export(at=time.time() - 3 * 86400)
        rows = pipeline_routes.do_pipeline_match_sweep(card, "unadopted").get("cards") or []
        checks.equal([bool(row.get("list_here")) for row in rows], [False],
                     "10. (control) a list from an earlier day is not today's list")


def check_queue_refresh_keeps_free_hold(checks: Checks) -> None:
    """A queue refresh reads the ladder again over every open entry. A free match stays one signal there."""
    mismatch = "rarity_claim_mismatch"
    checks.note("")
    checks.note("QUEUE REFRESH AND THE FREE MATCH: a rarity claim still holds it, and the preview says so")
    with isolated_home():
        free = _shoot(ARTICUNO, rarity_claim=["Common"])
        export = _seed_export()
        _sweep(_results((free,), {free: ARTICUNO}))
        paid = _shoot(ARTICUNO, rarity_claim=["Common"])
        with Store().write() as snap:  # the control: the same claim, read by the paid reader
            snap.cache.put(paid, dict(ARTICUNO), "sha-paid", "fp", engine=HAIKU)
            snap.inventory.record_identification(paid, name="Articuno", number="161", printed_total="159", confidence="high", run=None)
            card = snap.inventory.cards[paid]
            snap.review.upsert(QueueEntry(
                position=paid, box=card.box, index=card.index, label="seeded", photo="p.jpg",
                read={"name": "Articuno", "number": "161"}, confidence="high", reason=mismatch, market=None, candidates=[],
            ))
        more = [_shoot(ARTICUNO, rarity_claim=["Common"]) for _ in range(2)]  # two more paid reads that leave
        with Store().write() as snap:
            for key in more:
                snap.cache.put(key, dict(ARTICUNO), f"sha-{key}", "fp", engine=HAIKU)
                snap.inventory.record_identification(key, name="Articuno", number="161", printed_total="159", confidence="high", run=None)
                card = snap.inventory.cards[key]
                snap.review.upsert(QueueEntry(
                    position=key, box=card.box, index=card.index, label="seeded", photo="p.jpg",
                    read={"name": "Articuno", "number": "161"}, confidence="high", reason=mismatch, market=None, candidates=[],
                ))
        cards = (free, paid, *more)
        held = sorted((key, mismatch) for key in cards)
        checks.equal(_review(cards), held, "(precondition) all four cards wait in Review")

        preview = _refresh(export)
        checks.equal(_counted_as(preview, "resolves now"), 3, "1. the preview counts three entries leaving: the paid reads, not the free match")
        checks.ok("open its run, open its Match step and press Fetch from TCGplayer." in " ".join(line.strip() for line in preview),
                  "1. and says which step of the run prices them", "\n".join(preview))
        checks.equal(_review(cards), held, "1. and writes nothing")

        from cli import runs
        from server import pipeline_routes

        run = Store().read().inventory.cards[free].run
        other = runs.create("t7-other-run")
        other.save("collected")
        with Store().write() as snap:  # the cards that leave are held by two runs the screen can link
            snap.inventory.cards[paid].run = run
            snap.inventory.cards[more[0]].run = run
            snap.inventory.cards[more[1]].run = other.directory.name
        checks.ok(bool(run) and run != other.directory.name, "(precondition) the cards that leave are in two runs")

        def in_process(argv, _timeout):
            lines = _refresh(export, write="--write" in argv, as_json="--json" in argv)
            return 0, "".join(f"{line}\n" for line in lines)

        with mock.patch.object(pipeline_routes, "_run_sync", in_process):
            answer = pipeline_routes.do_queue_refresh({"write": True})
            again = pipeline_routes.do_queue_refresh({"write": True})
        checks.equal((answer.get("left"), sorted((row["run"], row.get("left")) for row in answer.get("runs") or [])),
                     (3, sorted([(run, 2), (other.directory.name, 1)])),
                     "2. the write answers how many cards left Review, and each run that holds them with its own count")
        checks.equal((again.get("wrote"), again.get("left"), again.get("runs")), (False, None, None),
                     "2. a second write answers that it wrote nothing, so it names no card as left")
        checks.equal(_review((free,)), [(free, mismatch)], "2. after --write the free match is still held for Review")
        checks.equal(Store().read().inventory.cards[free].sku, None, "2. and bound to nothing")
        checks.equal(_review((paid,)), [], "control: a paid read whose own name agrees releases the claim on a refresh")


def check_moved_between_prep_and_lock(checks: Checks) -> None:
    checks.note("")
    checks.note("PREP TO LOCK — a card or an export that moved is not adopted on stale prep")
    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        _seed_export()
        first = _results((a, b), {a: ARTICUNO, b: DUNSPARCE})
        asked = []

        def once(requests, *rest, **kw):  # the re-shot photograph is NOT accepted when it is read again
            asked.append(1)
            return first(requests, *rest, **kw) if len(asked) == 1 else _results((a, b), {})(requests, *rest, **kw)

        with _after_prep(lambda: engine_sweep._reshoot(a), times=1):
            _sweep(once)
        checks.equal(_card(a)[0], master.CAPTURED, "2. a card re-shot between prep and lock is not adopted")
        checks.equal(_card(b)[0], master.IDENTIFIED, "2. and the card beside it is")
    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        export = _seed_export()
        _touch(export, 5)
        with _after_prep(lambda: _touch(export, 9), times=1) as calls:
            _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}))
        checks.equal(len(calls), 2, "3. an export changed between prep and lock sends the chunk back to prep")
        checks.equal({_card(k)[0] for k in (a, b)}, {master.IDENTIFIED}, "3. and the second prep adopts the cards on the file as it now stands")
    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        export = _seed_export()
        _touch(export, 5)
        flips = iter(range(100, 200))
        with _after_prep(lambda: _touch(export, next(flips)), times=9) as calls:
            _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}))
        checks.equal(len(calls), 2, "3. an export that keeps changing is prepared twice, never a third time")
        checks.equal({_card(k)[0] for k in (a, b)}, {master.CAPTURED}, "3. then the chunk only banks answers: the cards stay captured")
        cache = Store().read().cache
        checks.ok(all((cache.get(k) or mock.Mock(engine=None)).engine == MATCHER for k in (a, b)), "3. with each answer banked as a marqo-b row")
        checks.ok(_review((a, b)) == [] and _skus() == [], "3. and nothing queued or joined")
        checks.equal(list(files.runs_dir().glob("*match-sweep*")) if files.runs_dir().exists() else [], [], "4. two aborted preps leave no `match-sweep` run directory")


def check_one_run_across_restarts(checks: Checks) -> None:
    from cli import runs

    checks.note("")
    checks.note("RUN REUSE — chunks across worker restarts join into one `match-sweep` run until it holds 64 cards")

    def sweep_new(count: int) -> None:
        keys = [_shoot(ARTICUNO) for _ in range(count)]
        _sweep(_results(keys, {k: ARTICUNO for k in keys}))

    def sweep_runs() -> list:
        found = sorted(files.runs_dir().glob("*-match-sweep-*")) if files.runs_dir().exists() else []
        return [len((runs.open_run(d).manifest.get("selection") or {}).get("keys") or [])
                for d in found if (d / runs.MANIFEST).is_file()]

    with isolated_home():
        _seed_export()
        sweep_new(16)
        sweep_new(8)  # a second worker, a new session
        checks.equal(sweep_runs(), [24], "4. two workers, three chunks: one `match-sweep` run holding all 24 cards")
        sweep_new(40)
        checks.equal(sweep_runs(), [64], "4. a third worker fills the same run to 64 cards")
        sweep_new(2)
        checks.equal(sweep_runs(), [64, 2], "4. the next worker opens a new run: the full one is left alone")
        # A folder's name holds a day, not a moment: the full run, made first, is named for a later day.
        full = _sweep_runs()[0]
        full.rename(full.with_name("2099-01-01-match-sweep-01"))
        sweep_new(3)
        resumed = sweep_runs()
        checks.equal(resumed, [5, 64], "4. the next worker resumes the run made last, not the one named last")
        if resumed == [5, 64]:  # the step below counts from that run
            (files.runs_dir() / "2099-12-31-match-sweep-01").mkdir()
            sweep_new(1)
            checks.equal(sweep_runs(), [6, 64], "4. and passes over a folder that holds no manifest")

    _one_run_per_game(checks)
    _freed_places(checks)


def _freed_places(checks: Checks) -> None:
    """A card shot into a place that Undo or Remove freed is one of the run's cards: a send reads the
    run through `store_backed_payload`, which holds exactly the cards the run recorded by `cid`."""
    from cli import resolve, runs

    def shoot_and_sweep(count: int) -> list:
        keys = [_shoot(ARTICUNO) for _ in range(count)]
        _sweep(_results(keys, {k: ARTICUNO for k in keys}))
        return keys

    def cid_of(key: str) -> str:
        return cid_at(*(int(part) for part in key.split("/")))

    def sent() -> tuple:
        """(places a send of the run reads, cids it reports as gone)."""
        run = runs.open_run(_sweep_runs()[0])
        payload = resolve.store_backed_payload(run, Store().read().inventory)
        return sorted(payload["cards"]), sorted(g["cid"] for g in payload["gone"])

    def recorded() -> list:
        return sorted(e["cid"] for e in _manifest(_sweep_runs()[0])["cards"].values())

    with isolated_home():
        _seed_export()
        first, last = shoot_and_sweep(2)
        undone = cid_of(last)
        capture_server.do_delete_card(*(int(p) for p in last.split("/")), undone)
        (again,) = shoot_and_sweep(1)
        checks.equal((again, len(_sweep_runs()), _card(again)[0]), (last, 1, master.IDENTIFIED),
                     "(control) the new photograph takes the undone place and is identified into the same run")
        checks.equal(sent(), (sorted([first, last]), [undone]),
                     "Undo then a new photo: a send holds the new card, and names only the undone one as gone")

    with isolated_home():
        _seed_export()
        first, middle, last = shoot_and_sweep(3)
        removed, slid = cid_of(middle), [cid_of(first), cid_of(last)]
        capture_server.do_remove_card(*(int(p) for p in middle.split("/")), {"cid": removed})
        (again,) = shoot_and_sweep(1)
        checks.equal((again, len(_sweep_runs()), cid_of(middle)), (last, 1, slid[1]),
                     "(control) Remove slides the last card down and the new photograph takes its old place")
        checks.equal(sent(), (sorted([first, middle, last]), [removed]),
                     "Remove mid-box then a new photo: a send holds both older cards and the new one")
        checks.equal(recorded(), sorted([*slid, removed, cid_of(again)]),
                     "and the run records each card once, the slid card too")

        # A store that already holds a card left out of its run: the next chunk into that run takes it in.
        run = runs.open_run(_sweep_runs()[0])
        stranded = cid_of(again)
        run.set(cards={k: e for k, e in run.manifest["cards"].items() if e["cid"] != stranded})
        checks.ok(stranded not in recorded() and again in (run.manifest.get("selection") or {}).get("keys"),
                  "(scope) the run lists the card's place and does not record the card")
        (following,) = shoot_and_sweep(1)
        checks.equal(len(_sweep_runs()), 1, "(control) the next card joins the same run")
        checks.equal(sent()[0], sorted([first, middle, again, following]),
                     "and a send then holds the card that had been left out, with no command by hand")

    with isolated_home():
        _seed_export()
        first, second = shoot_and_sweep(2)
        moved, stayed = cid_of(first), cid_of(second)
        to = capture_server.do_move_card(
            *(int(p) for p in first.split("/")), {"cid": moved, "to_box": 9, **back_of(9)})["to"]
        (third,) = shoot_and_sweep(1)
        run = runs.open_run(_sweep_runs()[0])
        checks.ok(len(_sweep_runs()) == 1 and _card(first)[0] == master.MOVED
                  and first in (run.manifest.get("selection") or {}).get("keys"),
                  "(scope) the run still lists the place the card moved out of, and the next card joins it")
        checks.equal(recorded(), sorted([moved, stayed, cid_of(third)]),
                     "a moved card: the run records its three cards and not the place the card left")
        checks.equal(sent(), (sorted([to, second, third]), []),
                     "and a send reads the moved card once, at its new place")


ACCEPTABLE = {"name": "Acceptable Losses", "number": "179/298", "printed_total": None, "finish": "unknown", "confidence": "high"}


def _one_run_per_game(checks: Checks) -> None:
    """A second game never breaks the queue: each game has its own `match-sweep` run, no card is set
    aside, and the cards the two-game crash had set aside are read."""
    from identify import sweep

    def games_per_run() -> list:
        cards = Store().read().inventory.cards
        return sorted(
            sorted({cards[k].game or "pokemon" for k in (_manifest(run).get("selection") or {}).get("keys") or []})
            for run in _sweep_runs()
        )

    def swept(accepted: dict) -> str:
        try:
            _sweep(_results(accepted, accepted))
        except Exception as caught:  # noqa: BLE001 — a worker that stops is the failure under test
            return f"{type(caught).__name__}: {caught}"
        return ""

    with isolated_home():
        _seed_export()
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        first = [_shoot(ARTICUNO) for _ in range(3)]
        checks.equal(swept({k: ARTICUNO for k in first}), "", "(control) a first game is matched")
        second = [_shoot(ACCEPTABLE, hint="Origins", game="riftbound") for _ in range(3)]
        checks.equal(swept({k: ACCEPTABLE for k in second}), "", "a second game shot next is matched: the worker does not stop")
        cards = Store().read().inventory.cards
        checks.equal([cards[k].state for k in second], [master.IDENTIFIED] * 3, "and its three cards are identified")
        checks.equal(games_per_run(), [["pokemon"], ["riftbound"]], "and each game has its own match-sweep run")

    def run_keys() -> dict:
        return {run.name: sorted((_manifest(run).get("selection") or {}).get("keys") or []) for run in _sweep_runs()}

    # One game with two runs of one day, then another game's run. A folder's name holds no moment, so the full
    # run, made first, is named for a later day than the run made after it.
    with isolated_home():
        _seed_export()
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        for count in (32, 32, 1):
            swept({_shoot(ARTICUNO): ARTICUNO for _ in range(count)})
        other = _shoot(ACCEPTABLE, hint="Origins", game="riftbound")
        swept({other: ACCEPTABLE})
        made = run_keys()
        full = [name for name, keys in made.items() if len(keys) == 64]
        second = [name for name, keys in made.items() if len(keys) == 1 and other not in keys]
        checks.equal(
            (len(made), len(full), len(second)), (3, 1, 1),
            "(precondition) a full run, a second run of its game, and the other game's run",
        )
        if len(made) != 3 or len(full) != 1 or len(second) != 1:
            return
        later = "2099-01-01-match-sweep-01"
        (files.runs_dir() / full[0]).rename(files.runs_dir() / later)
        with Store().write() as snap:
            for key in made[full[0]]:
                snap.inventory.cards[key].run = later
        made[later] = made.pop(full[0])
        following = _shoot(ARTICUNO)
        checks.equal(swept({following: ARTICUNO}), "", "the next card of the first game is matched")
        made[second[0]] = sorted([*made[second[0]], following])
        checks.equal(
            run_keys(), made,
            "the next card joins the run of its game made last, not the one named last; no run is made",
        )

    # What the crash left behind, in a store of its own, before any worker of this code has run: a card of the
    # second game set aside, in the crash record's shape of that time.
    with isolated_home():
        _seed_export()
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        first = _shoot(ARTICUNO)
        late = _shoot(ACCEPTABLE, hint="Origins", game="riftbound")
        sweep._write_json(
            sweep.crash_path(),
            {"model": sweep.MODEL_SHA256, "aside": {late: Store().read().inventory.cards[late].capture_id or ""}},
        )
        checks.ok(late in sweep.aside(), "(scope) the card is set aside, as the crash left it")
        checks.equal(swept({first: ARTICUNO, late: ACCEPTABLE}), "", "the next worker runs")
        checks.equal(
            (Store().read().inventory.cards[late].state, late in sweep.aside()),
            (master.IDENTIFIED, False),
            "and a card the two-game crash set aside comes back and is identified",
        )
        # A card that crashes a worker from now on is still set aside, and stays so.
        bad = _shoot(ACCEPTABLE, hint="Origins", game="riftbound")
        sweep.mark_inflight({bad: Store().read().inventory.cards[bad].capture_id or ""})
        sweep.settle_inflight(crashed=True)
        checks.ok(bad in sweep.aside(), "(scope) a chunk of one that crashed is set aside by the sweep itself")
        checks.equal(swept({}), "", "a further worker runs")
        checks.ok(bad in sweep.aside(), "(control) and that card stays set aside")


def check_join_record_recovery(checks: Checks) -> None:
    from cli import resolve, runs

    checks.note("")
    checks.note("RECOVERY — a kill between the lock and the manifest write is finished by the next chunk")

    def the_run():
        return runs.open_run(sorted(files.runs_dir().glob("*-match-sweep-*"))[0])

    with isolated_home():
        _seed_export()
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        from cli import cmd_join

        with mock.patch.object(cmd_join, "record_join", mock.Mock(side_effect=RuntimeError("killed after the lock"))):
            _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}), expect_code=1)
        checks.equal({_card(k)[0] for k in (a, b)}, {master.IDENTIFIED}, "(precondition) the store write landed before the kill")
        checks.ok(not the_run().manifest.get("joined"), "(precondition) the run is not marked joined")
        c = _shoot(ARTICUNO)
        _sweep(_results((c,), {c: ARTICUNO}))
        run = the_run()
        checks.equal(run.manifest.get("joined"), True, "4. the next chunk re-joins the cut-short run and `joined` ends True")
        checks.equal(sorted((run.manifest.get("selection") or {}).get("keys") or []), sorted([a, b, c]), "4. with the earlier cards and the new one in it")
    with isolated_home():
        _seed_export()
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        from cli import cmd_join

        with mock.patch.object(cmd_join, "record_join", mock.Mock(side_effect=RuntimeError("killed after the lock"))):
            _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}), expect_code=1)
        with Store().write() as snap:  # the manifest names a card that is `captured` again
            snap.inventory.cards[a].state = master.CAPTURED
        c = _shoot(ARTICUNO)
        joined_keys = []
        real = resolve.load_from_store

        def spy(run, keys, *rest, **kw):
            joined_keys.append(list(keys))
            return real(run, keys, *rest, **kw)

        with mock.patch.object(resolve, "load_from_store", spy):
            _sweep(_results((c,), {c: ARTICUNO}))
        checks.ok(joined_keys and all(a not in keys for keys in joined_keys), "4. a manifest card that is `captured` again is not joined", f"joined {joined_keys}")
        checks.ok(any(b in keys for keys in joined_keys), "4. while the identified one still is")


def _sweep_runs() -> list:
    """The `match-sweep` runs the reader opened, oldest first."""
    return sorted(files.runs_dir().glob("*-match-sweep-*"))


def _manifest(run: Path) -> dict:
    from cli import runs

    return runs.open_run(run).manifest


def check_adoption_export_gate(checks: Checks) -> None:
    checks.note("")
    checks.note("EXPORT GATE — the reader names a card with any export, and prices only on one a press would reuse")
    days = 3 * 86400
    with isolated_home():
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        _seed_export(at=time.time() - days)  # owner's ruling: naming has NO age limit; pricing needs an export from today (Central)
        _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}))
        checks.equal(_card(a)[0], master.IDENTIFIED, "3. an export days old adopts: naming has no age limit")
        checks.ok(_review((b,)) == [] and _skus() == [], "3. and the join waits: no SKU row, no review row, for an export from an earlier day")
        runs = _sweep_runs()
        checks.equal(len(runs), 1, "2. one match-sweep run holds the named cards")
        checks.ok(not any((run / "pricing.json").exists() for run in runs), "2. and that run writes no pricing.json")
        reads = {r.at for r in Store().read().readings.entries.values()}
        checks.equal(reads, set(), "2. and the reader writes no market reading")
    with isolated_home():
        from server import pipeline_routes

        a = _shoot(ARTICUNO)
        answer = _results((a,), {a: ARTICUNO})
        chunks = _sweep(answer)  # no export covers the card: the answer is banked and the card stays captured
        counted = pipeline_routes.do_pipeline_match_sweep(a)
        checks.equal(_card(a)[0], master.CAPTURED, "5. (precondition) with no covering export the card stays captured")
        checks.equal((counted["matched_here"], counted["matched_keys"]), (0, []), "5. a card that is not identified is not counted as matched free")
        checks.ok(any(v for k, v in counted.items() if k not in ("on", "running", "worker", "blocked")),
                  "5. guard: the card is still counted somewhere, so it is not lost from the screen", repr(counted))
        checks.equal((chunks, _sweep(answer) <= 1), (1, True), "5. with still no export the worker ends: it does not take the card again and again")
        _seed_export()
        _sweep(answer)
        checks.equal(_card(a)[0], master.IDENTIFIED, "5. once an export covers it, the reader identifies the card with no press")
        checks.equal(pipeline_routes.do_pipeline_match_sweep(a)["matched_keys"], [a], "5. and then counts it as matched free")
    with isolated_home():
        a = _shoot(ARTICUNO)
        _seed_export(set_ids=(101,))  # a narrower scope than the whole category
        _sweep(_results((a,), {a: ARTICUNO}))
        checks.equal(_card(a)[0], master.CAPTURED, "3b. an export fetched for fewer sets than the whole category is still refused")
    with isolated_home():
        hinted, plain = _shoot(ARTICUNO, hint="SV10"), _shoot(ARTICUNO)
        _seed_export()  # holds SV09 only
        _sweep(_results((hinted, plain), {hinted: ARTICUNO, plain: ARTICUNO}))
        checks.equal(_card(hinted)[0], master.CAPTURED, "4. a card hinted into a set the export lacks (SV10) is not adopted")
        checks.equal(_card(plain)[0], master.IDENTIFIED, "4. while a card the export covers still is")


def check_export_from_earlier_day_names_only(checks: Checks) -> None:
    checks.note("")
    checks.note("NAMES ONLY FROM AN EARLIER DAY — the run waits at join, and a press's failed fetch keeps it waiting and says so")
    from http import HTTPStatus

    from server import pipeline_routes

    # Downloaded 23:59 yesterday, the clock at 00:05 today (Central): one minute either side of
    # midnight. A rolling 24 h window would reuse it; the day rule does not.
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 0, 5)):
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        _seed_export(at=_central(2026, 10, 21, 23, 59).timestamp())
        lines: list = []
        _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}), lines=lines)
        checks.equal(_card(a)[0], master.IDENTIFIED, "1. a card names from an export downloaded 23:59 yesterday")
        checks.equal(_card(b)[0], master.IDENTIFIED, "1. and so does the second")
        checks.equal(_skus(), [], "1. no SKU row: nothing is priced")
        checks.equal(_review((a, b)), [], "1. and the join does not run")
        checks.ok(not _reused(), "1. and no press reuses it: it is from an earlier Central day")
        checks.ok(any("named, not priced" in line for line in lines), "1. the worker says the cards wait at join", "\n".join(lines))
        runs = _sweep_runs()
        checks.equal(len(runs), 1, "1. one match-sweep run holds them")
        if len(runs) != 1:
            return
        run = runs[0]
        checks.equal(_manifest(run).get("joined"), False, "1. the run is not joined")
        checks.equal(pipeline_routes._summary(run)["phase"], "join", "1. and it waits at phase join")
        checks.ok(not (run / "pricing.json").exists(), "1. with no pricing.json")
        refused = pipeline_routes.PipelineRefusal(HTTPStatus.BAD_GATEWAY, "export_fetch_failed", "the export fetch failed")
        with mock.patch.object(pipeline_routes, "do_pipeline_export", side_effect=refused):
            answer = pipeline_routes.do_run_match(run.name, {})
        checks.ok(answer["ran"] and not answer["ok"], "2. a press's match runs its fetch, and the fetch fails", f"reason {answer.get('reason')}")
        checks.equal(answer["summary"]["phase"], "join", "2. a failed fetch keeps the run waiting at join")
        checks.equal((answer["summary"]["match_problem"] or {}).get("step"), "fetch", "2. and says so: the problem names the fetch step")
        checks.equal(_skus(), [], "2. and the cards stay unpriced")


def check_export_from_earlier_today_prices(checks: Checks) -> None:
    checks.note("")
    checks.note("PRICES FROM EARLIER TODAY — an export downloaded six hours ago, the same Central day, is reused and prices the card in the same chunk")
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        a, b = _shoot(ARTICUNO), _shoot(DUNSPARCE)
        export = _seed_export(at=_central(2026, 10, 22, 9, 0).timestamp())
        stamp = int(export.stat().st_mtime)
        checks.ok(_reused(), "1. a press reuses an export downloaded six hours ago, on the same Central day")
        _sweep(_results((a, b), {a: ARTICUNO, b: DUNSPARCE}))
        checks.equal(_card(a)[0], master.IDENTIFIED, "1. the card names")
        checks.equal(_review((b,)), [(b, AMBIGUOUS)], "1. the join queues the ambiguous card as it does for a fresh export")
        checks.ok(_skus() != [], "1. and the join fills the SKU table")
        runs = _sweep_runs()
        checks.equal(len(runs), 1, "1. one match-sweep run holds the cards")
        if len(runs) == 1:
            checks.equal(_manifest(runs[0]).get("joined"), True, "1. the run is joined")
            priced = runs[0] / "pricing.json"
            checks.ok(priced.exists(), "2. and writes a pricing.json")
            if priced.exists():
                checks.equal(int(priced.stat().st_mtime), stamp, "2. its pricing.json carries the export's mtime")
        reads = {r.at for r in Store().read().readings.entries.values()}
        checks.equal(reads, {stamp}, "2. and so does every market reading")

    _match_fetches_each_product_line(checks)


@contextmanager
def _portal(refuse: tuple = ()):
    """TCGplayer stood in for at `server/tcg_export.py`: the set list, and each category's export.
    `refuse` names categories whose download fails. Yields the scopes asked for, in order."""
    from server import pipeline_routes, tcg_export

    asked: list = []
    files_by_category = {3: FIXTURE_EXPORT, 89: RIFTBOUND_EXPORT}
    sets = [{"Text": "SV09: Journey Together", "Value": "4242"}, {"Text": "SV08: Surging Sparks", "Value": "4141"}]

    def fetch(scope):
        asked.append((int(scope.category_id), sorted(int(i) for i in scope.set_ids)))
        if int(scope.category_id) in refuse:
            raise tcg_export.FetchRefusal("tcg_export_rejected", "TCGplayer refused that download.")
        return Path(files_by_category[int(scope.category_id)]).read_bytes()

    with mock.patch.object(pipeline_routes.tcg_export, "fetch", fetch), \
            mock.patch.object(pipeline_routes.tcg_export, "filters", lambda _category, **_limit: {"Sets": sets}):
        yield asked


def _two_game_run(second_game: str) -> tuple:
    """A run waiting to be matched: one Pokemon card and one card of `second_game`."""
    from cli import runs

    other = {
        "riftbound": ("Origins", "Acceptable Losses", "179/298", None),
        "pokemon_code": ("SV08", "Code Card", None, None),
    }[second_game]
    hint, name, number, total = other
    a = _shoot(ARTICUNO)
    b = _shoot(DUNSPARCE, hint=hint, game=second_game)
    payload = identifications_for([(int(k.split("/")[0]), int(k.split("/")[1]), "Articuno", "161", None) for k in (a, b)])
    payload["cards"][a].update(game="pokemon", set_hint="SV09")
    payload["cards"][b].update(game=second_game, set_hint=hint)
    payload["cards"][b]["identification"].update(name=name, number=number, printed_total=total)
    run = runs.create("t7-two-games")
    run.write_identifications(payload)
    run.manifest["collected"] = True
    run.save("collected")
    return run, a, b


def _match_fetches_each_product_line(checks: Checks) -> None:
    """A run holding two games fetches one export per product line and matches once."""
    from server import pipeline_routes

    def pressed(run, what: str) -> dict:
        try:
            return pipeline_routes.do_run_match(run.name, {})
        except Exception as caught:  # noqa: BLE001 — a raise is the failure under test
            checks.ok(False, what, f"raised {type(caught).__name__}: {caught}")
            return {}

    with isolated_home():
        from cli import runs

        only = _shoot(ARTICUNO)
        run = runs.create("t7-one-game")
        payload = identifications_for([(*(int(n) for n in only.split("/")), "Articuno", "161", None)])
        payload["cards"][only]["set_hint"] = "SV09"
        run.write_identifications(payload)
        run.manifest["collected"] = True
        run.save("collected")
        with _portal() as asked:
            answer = pressed(run, "(control) a one-game run: the match runs")
        checks.equal(
            (answer.get("ok"), [category for category, _sets in asked]),
            (True, [3]),
            "(control) a one-game run fetches its export and matches, against the same stand-in",
        )

    with isolated_home():
        run, a, b = _two_game_run("riftbound")
        with _portal() as asked:
            answer = pressed(run, "two product lines: the match runs")
        checks.equal(
            (answer.get("ok"), sorted(category for category, _sets in asked)),
            (True, [3, 89]),
            "two product lines: one export each is fetched and the match succeeds",
        )
        checks.equal(_manifest(run.directory).get("joined"), True, "two product lines: the run is joined")
        checks.equal(Store().read().inventory.cards[a].sku, ARTICUNO_SKU, "two product lines: the Pokemon card has its product")

    with isolated_home():
        run, a, b = _two_game_run("riftbound")
        with _portal(refuse=(89,)):
            answer = pressed(run, "one failed download: the match answers")
        problem = (answer.get("problem") or {})
        checks.equal(
            (answer.get("ok"), problem.get("code"), problem.get("step")),
            (False, "tcg_export_rejected", "fetch"),
            "one failed download: the run waits and the problem keeps the download's own code",
        )
        checks.equal(_manifest(run.directory).get("joined") in (None, False), True, "one failed download: nothing is joined")
        checks.equal(Store().read().inventory.cards[a].sku, None, "one failed download: and no card is given a product")

    with isolated_home():
        run, a, b = _two_game_run("pokemon_code")
        with _portal() as asked:
            pressed(run, "two games of one product line: the match runs")
        checks.equal(
            asked,
            [(3, [4141, 4242])],
            "two games of one product line: one download, which covers the sets of both",
        )


def check_stale_chunk_opens_own_run(checks: Checks) -> None:
    checks.note("")
    checks.note("STALE CHUNK AFTER A PRICED ONE — the export moves to an earlier day between chunks, and the stale chunk opens its own run")
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        cards = [_shoot(ARTICUNO) for _ in range(9)]  # the worker reads eight at a time: two chunks
        export = _seed_export(at=_central(2026, 10, 22, 9, 0).timestamp())
        chunks: list = []

        def age_export_after_first_chunk(read):
            def wrapped(requests, index=None, *a, **k):
                chunks.append(len(requests))
                if len(chunks) == 2:  # the second chunk meets an export from yesterday (Central)
                    stamp = _central(2026, 10, 21, 23, 59).timestamp()
                    os.utime(export, (stamp, stamp))
                return read(requests, index, *a, **k)
            return wrapped

        _sweep(age_export_after_first_chunk(_results(cards, {k: ARTICUNO for k in cards})))
        checks.equal(len(chunks), 2, "1. the worker read two chunks")
        runs = _sweep_runs()
        checks.equal(len(runs), 2, "1. the stale chunk opens its own run")
        if len(runs) != 2:
            return
        priced, stale = runs
        held = [set((_manifest(run).get("selection") or {}).get("keys") or []) for run in runs]
        checks.equal(_manifest(priced).get("joined"), True, "1. the run of the first chunk, priced, stays joined")
        checks.equal(len(held[0]), 8, "1. and holds that chunk's eight cards")
        checks.equal(_manifest(stale).get("joined"), False, "2. the stale chunk's run is not joined")
        checks.equal(held[1], set(cards) - held[0], "2. and holds the ninth card alone")
        checks.ok(not (stale / "pricing.json").exists(), "2. with no pricing.json")


def check_joined_run_after_the_look(checks: Checks) -> None:
    """A press joins the worker's run after `leave_joined` has looked. The look is disabled here, so
    the stale chunk meets a joined run: its compare-and-set refuses it, the run keeps only its own
    keys and stays joined, and the named card lands in a run of its own."""
    from cli import cmd_match

    checks.note("")
    checks.note("JOINED AFTER THE LOOK — a stale chunk never joins a run a press joined, even when the look missed it")
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)), \
            mock.patch.object(cmd_match._Session, "leave_joined", lambda _self: None):
        cards = [_shoot(ARTICUNO) for _ in range(9)]
        export = _seed_export(at=_central(2026, 10, 22, 9, 0).timestamp())
        reads: list = []

        def age_export_after_first_chunk(read):
            def wrapped(requests, index=None, *a, **k):
                reads.append([r.key for r in requests])
                if len(reads) == 2:  # the second chunk meets an export from yesterday (Central)
                    stamp = _central(2026, 10, 21, 23, 59).timestamp()
                    os.utime(export, (stamp, stamp))
                return read(requests, index, *a, **k)
            return wrapped

        _sweep(age_export_after_first_chunk(_results(cards, {k: ARTICUNO for k in cards})))
        checks.equal(len(reads), 2, "1. the worker read two chunks")
        first, second = set(reads[0]) if reads else set(), set(reads[1]) if len(reads) > 1 else set()
        runs = _sweep_runs()
        checks.ok(len(runs) == 2, "1. the named card opens a run of its own", f"match-sweep runs: {len(runs)}")
        if not runs:
            return
        priced = runs[0]
        named = runs[1] if len(runs) > 1 else None
        checks.equal(_manifest(priced).get("joined"), True, "1. the press's joined run stays joined")
        checks.equal(set((_manifest(priced).get("selection") or {}).get("keys") or []), first,
                     "2. and holds only its own cards, not the stale chunk's")
        if named is not None:
            checks.ok(_manifest(named).get("collected") is True and _manifest(named).get("joined") is False,
                      "2. the new run is collected and not joined", f"manifest: {_manifest(named)!r:.200}")
            checks.equal(set((_manifest(named).get("selection") or {}).get("keys") or []), second,
                         "2. and holds the named card alone")
        cards_on_disk = Store().read().inventory.cards
        for key in sorted(second):
            checks.equal(cards_on_disk[key].run, named.name if named else None,
                         "3. the named card's run points at the new run")


def _run_keys(run: Path) -> set:
    return set((_manifest(run).get("selection") or {}).get("keys") or [])


def check_waiting_run_is_never_left_behind(checks: Checks) -> None:
    """A run that waits to join is joined together with the new cards. One card's own bad data takes that
    card out alone, and a passing error sets nothing aside and leaves the same run for the next pass."""
    from cli import resolve

    checks.note("")
    checks.note("WAITING RUN — one bad card is set aside and the rest are priced; a passing error keeps the run")
    stale = _central(2026, 10, 21, 23, 59).timestamp()
    fresh = _central(2026, 10, 22, 9, 0).timestamp()

    def waiting_run():
        export = _seed_export(at=stale)
        held = [_shoot(ARTICUNO) for _ in range(3)]
        _sweep(_results(held, {k: ARTICUNO for k in held}))
        os.utime(export, (fresh, fresh))
        return held, _shoot(ARTICUNO)

    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        (first, bad, third), new = waiting_run()
        runs_before = _sweep_runs()
        checks.equal(len(runs_before), 1, "(precondition) one run waits to join")
        engine_sweep._bad_claim(bad)
        lines: list = []
        _sweep(_results((new,), {new: ARTICUNO}), lines=lines)
        cards = Store().read().inventory.cards
        checks.equal([cards[k].sku for k in (first, third, new)], [ARTICUNO_SKU] * 3,
                     "1. the run's other cards and the new one get their product")
        checks.equal(sorted(sweep.aside()), [bad], "1. the bad card is set aside, and it alone")
        cause = (sweep._crash_record().get("causes") or {}).get(bad) or ""
        said = [line for line in lines if "set aside" in line]
        checks.ok(bool(cause), "1. with its cause in the reader's record")
        checks.ok(len(said) == 1 and bool(cause) and cause in said[0] and f"Card {bad.split('/')[1]}" in said[0],
                  "1. and one log line names its place and the cause", f"said: {said!r}")
        checks.equal(_sweep_runs(), runs_before, "1. no second run is opened")

        from server import pipeline_routes

        def counts_holding(key: str) -> int:
            answer = pipeline_routes.do_pipeline_match_sweep(key)
            return sum(answer.get(n) or 0 for n in ("matched_here", "paid", "unread", "unhinted", "unadopted", "aside"))

        checks.equal(counts_holding(bad), 1, "5. (control) the set-aside card is in one count of the band")
        engine_sweep._reshoot(bad)
        checks.ok(counts_holding(bad) >= 1,
                  "5. shot again as the sheet says, the card is read again or stays in a count: it does not leave them all",
                  f"card: {cards[bad].state}, sku {cards[bad].sku!r}; queued: {bad in engine_sweep._queue()}")

    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        held, new = waiting_run()
        runs_before = _sweep_runs()
        real, failed = resolve.load_from_store, []

        def once(*a, **k):
            if not failed:
                failed.append(1)
                raise OSError("the disk was busy")
            return real(*a, **k)

        read = _results((new,), {new: ARTICUNO})
        with mock.patch.object(resolve, "load_from_store", once):
            try:
                _sweep(read, expect_code=1)
                carried_on = None
            except AssertionError as exc:  # `_sweep` asserts the worker's exit code
                carried_on = str(exc)
            checks.equal(carried_on, None, "2. a passing error stops the pass")
            checks.equal(sweep.aside(), {}, "2. a passing error sets nothing aside")
            checks.equal(sweep.fault(), files.plain_cause(OSError("the disk was busy")), "2. the reader pauses with the cause")
            checks.equal(_sweep_runs(), runs_before, "2. and opens no second run")
            _sweep(read)
        cards = Store().read().inventory.cards
        checks.equal([cards[k].sku for k in (*held, new)], [ARTICUNO_SKU] * 4, "2. the next pass prices every card")
        checks.equal(_sweep_runs(), runs_before, "2. into the same run")

    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        held, new = waiting_run()
        runs_before = _sweep_runs()
        for key in held:
            engine_sweep._bad_claim(key)
        lines = []
        _sweep(_results((), {}), lines=lines)  # the new card is not accepted, so no other card can join
        checks.equal(sweep.aside(), {}, "4. when every card of the run stops the join alone, none is set aside")
        checks.equal([_run_keys(run) for run in _sweep_runs()], [set(held)], "4. the run keeps them all")
        said = [line for line in lines if "wait to join" in line]
        checks.ok(len(said) == 1 and f"{len(held)} card(s)" in said[0], "4. and one log line says they wait", f"said: {lines!r}")

    with isolated_home():
        card = _shoot(ARTICUNO)
        _seed_export()

        def broken(*_a, **_k):
            raise OSError("the disk was busy")

        with mock.patch.object(resolve, "load_from_store", broken):
            _sweep(_results((card,), {card: ARTICUNO}), expect_code=1)
        checks.equal(_sweep_runs(), [], "3. a first join that fails leaves no run with no card behind")


def check_each_game_has_its_own_run(checks: Checks) -> None:
    checks.note("")
    checks.note("ONE GAME A RUN — another game's old price list holds no card back")
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89,
                     at=_central(2026, 10, 21, 23, 59).timestamp())
        _seed_export(at=_central(2026, 10, 22, 9, 0).timestamp())
        rift = [_shoot(ADAPTATRON, hint="", game="riftbound") for _ in range(2)]
        _sweep(_results(rift, {k: ADAPTATRON for k in rift}))
        waiting = _sweep_runs()
        checks.equal([_manifest(r).get("joined") for r in waiting], [False], "(precondition) the Riftbound cards wait to join")
        poke = [_shoot(ARTICUNO) for _ in range(2)]
        _sweep(_results(poke, {k: ARTICUNO for k in poke}))
        cards = Store().read().inventory.cards
        checks.equal([cards[k].sku for k in poke], [ARTICUNO_SKU] * 2, "1. the Pokemon cards are joined and priced")
        own = [r for r in _sweep_runs() if r not in waiting]
        checks.equal([(_run_keys(r), _manifest(r).get("joined")) for r in own], [(set(poke), True)],
                     "1. in a joined run of their own")
        checks.equal([(_run_keys(r), _manifest(r).get("joined")) for r in waiting], [(set(rift), False)],
                     "1. and the Riftbound run still waits, with its own cards only")

    with isolated_home():
        _seed_export()
        _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        poke = _shoot(ARTICUNO)
        rift = _shoot(ADAPTATRON, hint="", game="riftbound")
        reads = _sweep(_results((poke, rift), {poke: ARTICUNO, rift: ADAPTATRON}))
        checks.equal(reads, 1, "(precondition) the two games are read in one chunk")
        got = sorted((sorted(_run_keys(r)), _manifest(r).get("joined")) for r in _sweep_runs())
        checks.equal(got, sorted([([poke], True), ([rift], True)]), "2. two games in one chunk give two joined runs")

    class PoolNames:  # an index that spells no set as the card's hint does, so the reader asks the price lists
        def set_names(self, _game):
            return ("Journey Together",)

    # A torn file parses on no pass. A file that is not UTF-8 does not even decode.
    for kind, damaged in (("torn", b"one,two,three\ncut short,\n"), ("not UTF-8", b"\xff\xfeone,two,three\n")):
        with isolated_home():
            poke = _shoot(ARTICUNO)  # the oldest card: its game's file is the damaged one
            rift = _shoot(ADAPTATRON, hint="", game="riftbound")
            _seed_export().write_bytes(damaged)
            _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
            answers = _results(None, {poke: ARTICUNO, rift: ADAPTATRON})

            def read(requests, *_a, answers=answers, **_k):
                for r in requests:  # the set-hint lookup of `match.read`, which reads the lists' set names
                    if r.game == "pokemon":
                        match._resolve_pool(PoolNames(), r.game, r.set_hint)
                return answers(requests)

            engine_sweep._worker_until_done({}, runs=3, read=read)
            cards = Store().read().inventory.cards
            checks.equal((cards[poke].state, poke in sweep.aside(), poke in sweep.tried()), (master.CAPTURED, False, False),
                         f"3. (control, {kind}) the card behind the damaged file still waits for the free reader, not set aside")
            checks.equal(cards[rift].state, master.IDENTIFIED,
                         f"3. ({kind}) one game's damaged price list does not hold the other game's card")
            checks.ok(re.search(r"price list|export", sweep.fault() or "", re.I) is not None,
                      f"4. ({kind}) and the fault names the price list as its cause", f"the cause shown: {sweep.fault()!r}")
            from server import pipeline_routes

            said = pipeline_routes.do_pipeline_match_sweep(f"{poke},{rift}")
            checks.equal((sweep.fault_games(), said.get("fault_games")), ("Pokémon", "Pokémon"),
                         f"4. ({kind}) and it names the game whose cards alone it stops, on the record and on the screen's read")
            try:
                _shoot(ARTICUNO)
                refused = ""
            except Exception as exc:  # the claim is that nothing is raised
                refused = f"{type(exc).__name__}: {exc}"
            checks.equal(refused, "", f"5. ({kind}) a card with a set hint is still captured beside that file")


def _join_run(run_dir: Path, export: Path) -> tuple:
    """`join <run-dir>`, the press `do_run_match` runs over a run the reader named into. Returns (exit code, say lines)."""
    from cli import __main__ as cli_entry
    from cli import cmd_join

    lines: list = []
    argv = ["join", str(run_dir), "--export", str(export)]
    with quiet():
        code = cmd_join.run(cli_entry.build_parser().parse_args(argv), lines.append)
    return code, lines


def check_card_named_mid_join(checks: Checks) -> None:
    """A press joins a run the reader named cards into. The reader names a second card into that run
    after the join has read the run's cards and before it records the join. The join must not mark
    the run joined over a card it never read: the run stays unjoined, the join result names the card,
    and the next join of that run prices it. The reader's write is the real worker (`sweep`), so
    the card lands the way a reader's chunk lands it."""
    from cli import resolve, runs

    checks.note("")
    checks.note("NAMED MID-JOIN — a card the reader names while a press joins is never joined unread")
    stale = _central(2026, 10, 21, 23, 59).timestamp()  # yesterday: the reader names its cards and prices none
    fresh = _central(2026, 10, 22, 9, 0).timestamp()  # earlier today: a press reuses it and prices
    with isolated_home(), _pinned_day(_central(2026, 10, 22, 15, 0)):
        export = _seed_export(at=stale)
        k1 = _shoot(ARTICUNO)
        _sweep(_results((k1,), {k1: ARTICUNO}))
        runs_found = _sweep_runs()
        checks.equal(len(runs_found), 1, "(precondition) the reader opened one match-sweep run")
        if len(runs_found) != 1:
            return
        run_dir = runs_found[0]
        k2 = _shoot(ARTICUNO)  # captured: the reader names it while the press runs
        checks.ok("cards" in runs.open_run(run_dir).manifest, "(precondition) the run records its cards")
        checks.equal(Store().read().inventory.cards[k1].state, master.IDENTIFIED, "(precondition) k1 is identified")
        os.utime(export, (fresh, fresh))  # a fresh export: the press prices

        seen: list = []
        mid = {"pending": True}
        real_load = resolve.load

        def named_mid_join(*a, **k):
            resolved = real_load(*a, **k)
            seen.append(resolved)
            if mid["pending"]:
                mid["pending"] = False
                os.utime(export, (stale, stale))  # the reader's view: stale, so it names and prices nothing
                _sweep(_results((k2,), {k2: ARTICUNO}))
                os.utime(export, (fresh, fresh))
            return resolved

        from server import pipeline_routes

        ran: dict = {}

        def in_process(_argv, _timeout):
            ran["join"] = _join_run(run_dir, export)
            code, lines = ran["join"]
            return code, "\n".join(map(str, lines))

        standing = {"code": "match_refused", "message": "an earlier match stopped here", "step": "join"}
        pipeline_routes._write_match(run_dir, {"at": "2026-10-22T14:00:00-05:00", "problem": standing})
        with mock.patch.object(resolve, "load", named_mid_join):
            with mock.patch.object(pipeline_routes, "_run_sync", in_process):
                answer = pipeline_routes.do_pipeline_step(runs.open_run(run_dir).directory.name, "join", {})
            code1, say1 = ran["join"]
            checks.ok(
                bool(answer.get("sentence")),
                "0. a join that was not recorded answers its own sentence for the screen",
                repr((answer.get("ok"), answer.get("sentence"))),
            )
            checks.equal((pipeline_routes._read_match(run_dir) or {}).get("problem"), standing,
                         "0. and leaves the problem that stood on the run")
            disk = runs.open_run(run_dir).manifest
            named = {e["cid"] for e in (disk.get("cards") or {}).values()}
            checks.ok(cid_at(*(int(n) for n in k2.split("/"))) in named, "(precondition) the reader named k2 into the run mid-join",
                      f"cards on disk: {sorted((disk.get('cards') or {}))}")
            checks.equal(code1, 0, "1. the press exits 0")
            checks.ok(disk.get("joined") is not True, "1. the run stays unjoined",
                      f"joined on disk: {disk.get('joined')!r}")
            held = [line for line in say1 if "were added to this run while it joined" in line]
            checks.equal(len(held), 1, "2. the join result says cards were added mid-join")
            checks.ok(bool(held) and "1 card(s)" in held[0] and "Articuno" in held[0],
                      "2. and names the one card, k2", f"join said: {held!r}")

            code2, say2 = _join_run(run_dir, export)
            checks.equal(code2, 0, "3. the next press exits 0")
            checks.ok(not any("were added to this run" in line for line in say2), "3. and joins the run whole")
            checks.ok(runs.open_run(run_dir).manifest.get("joined") is True, "3. the run is joined")
            priced = {f"{p.box}/{p.index}" for m in seen[-1].matches.values() for p in m.positions}
            checks.ok(k2 in priced, "3. the next press prices k2", f"priced positions: {sorted(priced)}")


def check_removed_run_stays_gone(checks: Checks) -> None:
    """A write to a run directory that is gone is refused and leaves nothing behind. The manifest
    lock used to recreate the directory and write a partial manifest into it."""
    from cli import runs

    checks.note("")
    checks.note("REMOVED RUN — a later write to a run directory that is gone is refused, never recreated")
    with isolated_home():
        for label, write in (
            ("set", lambda run: run.set(joined=True)),
            ("set_unless_joined", lambda run: run.set_unless_joined(selection={"keys": []})),
        ):
            run = runs.create(f"removed-{label.replace('_', '-')}")
            run.set(selection={"keys": []})
            shutil.rmtree(run.directory)
            refused = None
            try:
                write(run)
            except Exception as error:  # the refusal's type is not asserted; the absence below is
                refused = error
            checks.ok(refused is not None, f"1. {label} on a removed run is refused", f"raised: {refused!r}")
            checks.ok(not run.directory.exists(), f"1. {label} does not recreate the run directory")


# ---------------------------------------------------------- the accepted free pick and a set tie
#
# Calm Rune (R02a) prints in Spiritforged, Unleashed and Vendetta, and R02b in Spiritforged,
# Unleashed and the Organized Play promos. The reader's pick carries its set, so an ACCEPTED pick
# breaks such a tie, under the printed set code's limits (D333).

RUNE_SKUS = {"Spiritforged": "9139842", "Unleashed": "9277737", "Vendetta": "9436656"}  # Near Mint Foil
RUNE_SETS = sorted(RUNE_SKUS)
PROMO_SET = "Riftbound Organized Play Promotional Cards"
SET_AMBIGUOUS = "set_ambiguous"


def _rune(pick_set: str, number: str = "R02a") -> dict:
    """The answer the free reader accepts a rune with, built by the reader's own payload builder."""
    extra = {"engine": match.ENGINE, "set": pick_set, "product_id": "1"}
    return match._payload("riftbound_card_v1", ("riftbound", pick_set, "1", number), "Calm Rune", "", extra)


def _stored(answer: dict, *, engine: str = MATCHER, hint: str = "", game: str = "riftbound", second_look: dict | None = None) -> str:
    """A card whose answer is already in the store, written with no field that names the pick's set."""
    key = _shoot(answer, hint=hint, game=game)
    with Store().write() as snap:
        card = snap.inventory.cards[key]
        snap.cache.put(key, dict(answer), card.cid, match.MODEL_SHA256, engine=engine, cid=card.cid, game=game,
                       second_look=second_look)
        snap.inventory.record_identification(
            key, name=answer["name"], number=answer["number"], printed_total=answer.get("printed_total"),
            confidence="high", run=None, detected_finish=answer.get("finish"),
        )
    return key


def _listed(keys, export: Path, game: str = "riftbound") -> dict:
    """The set each card lists in, off a store-backed join. A card that waits in a queue is not here."""
    from cli import resolve, runs

    run = runs.Run(directory=files.runs_dir() / "pick-probe", manifest={})
    resolved = resolve.load_from_store(run, list(keys), {game: export})
    return {f"{p.box}/{p.index}": m.row[tcgcsv.SET_COLUMN] for m in resolved.matches.values() for p in m.positions}


def _asked(key: str):
    """What Review asks of the card: the reason and the sets on offer. None when it asks nothing."""
    entry = Store().read().review.entries.get(key)
    if entry is None or entry.cleared_by_human:
        return None
    return entry.reason, sorted({c["set"] for c in entry.candidates})


def _not_printed(checks: Checks, key: str, label: str) -> None:
    """The pick's set is neither what the card prints nor the set the person named."""
    card = Store().read().inventory.cards[key]
    checks.equal((card.read_set_code or None, card.set_hint or None), (None, None),
                 f"{label}: the pick's set is not stored as a printed set code or as a set hint")
    entry = Store().read().review.entries.get(key)
    if entry is not None:
        checks.ok(not entry.read.get("set_code") and not entry.read.get("set_hint"),
                  f"{label}: and Review shows no printed code and no set hint for it", repr(entry.read))


def check_accepted_pick_settles_a_set_tie(checks: Checks) -> None:
    """The background reader, a press's own join and a send's read give one answer."""
    from cli import __main__ as cli_entry
    from cli import cmd_join, resolve, runs

    checks.note("")
    checks.note("AN ACCEPTED FREE PICK BREAKS A SET TIE with its own set, in every join")
    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        a, b = (_shoot(_rune("Vendetta"), hint="", game="riftbound") for _ in range(2))
        _sweep(_results((a, b), {a: _rune("Vendetta"), b: _rune("Unleashed")}))
        checks.equal({_card(k)[0] for k in (a, b)}, {master.IDENTIFIED}, "(precondition) the reader accepted both runes")
        checks.equal((_asked(a), _asked(b)), (None, None), "the background reader asks no set question for either card")
        checks.equal(_listed((a, b), export), {a: "Vendetta", b: "Unleashed"}, "each card lists in its own pick's set")
        _not_printed(checks, a, "after the background reader")

    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        key = _shoot(_rune("Vendetta"), hint="", game="riftbound")
        _press([key], {key: _rune("Vendetta")}, DUNSPARCE)
        run_dir = runs.latest().directory
        with quiet():
            code = cmd_join.run(cli_entry.build_parser().parse_args(["join", str(run_dir), "--export", str(export)]),
                                lambda _l: None)
        checks.equal(code, 0, "(precondition) the run's own join ran")
        checks.equal(_asked(key), None, "the run's own join asks no set question")
        sent = resolve.load(runs.open_run(run_dir), {"riftbound": export}, for_send=True)
        checks.equal(sorted(sent.matches), [RUNE_SKUS["Vendetta"]], "a send's read of the run lists it in the pick's set")
        _not_printed(checks, key, "after the run's join")


def check_stored_pick_leaves_review_by_a_refresh(checks: Checks) -> None:
    """A card stored before the pick's set reached the join, and already waiting in Review."""
    checks.note("")
    checks.note("A STORED ACCEPTED PICK: the queue's own refresh takes the set question out of Review")
    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        key = _shoot(_rune("Vendetta"), hint="", game="riftbound")
        with Store().write() as snap:  # the reading alone, so the join files the question itself
            snap.inventory.record_identification(key, name="Calm Rune", number="R02a", printed_total=None,
                                                 confidence="high", run=None, detected_finish="unknown")
        _join([key], export)
        checks.equal(_asked(key), (SET_AMBIGUOUS, RUNE_SETS), "(precondition) the card waits on its set")
        with Store().write() as snap:
            card = snap.inventory.cards[key]
            snap.cache.put(key, _rune("Vendetta"), card.cid, match.MODEL_SHA256, engine=MATCHER, cid=card.cid,
                           game="riftbound")
        priced = _corpus()

        preview = _refresh(export)
        checks.equal(_counted_as(preview, "resolves now"), 1, "the preview counts the card as leaving Review")
        checks.equal(_asked(key), (SET_AMBIGUOUS, RUNE_SETS), "and the preview writes nothing")
        _refresh(export, write=True)
        checks.equal(_asked(key), None, "the refresh with --write takes the question out of Review")
        card = Store().read().inventory.cards[key]
        checks.equal((card.state, _corpus()), (master.IDENTIFIED, priced), "and it lists and prices nothing by itself")
        checks.equal(_listed((key,), export), {key: "Vendetta"}, "a send's join then lists it in the pick's set")
        _not_printed(checks, key, "after the refresh")


def _correct(key: str, **claims) -> None:
    """The card route's own correction of one card's claims."""
    box, index = map(int, key.split("/"))
    capture_server.do_put_card(box, index, {**claims, "cid": engine_sweep.cid_at(box, index)})


def _replaced_hint_takes_the_pick_away(checks: Checks) -> None:
    """A read made under a set hint only repeats it, so a hint that was emptied or changed takes it away."""
    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        removed, early, changed, bulk, moved = (
            _stored(_rune("Spiritforged"), hint="Spiritforged") for _ in range(5)
        )
        noted = _stored(_rune("Spiritforged"))
        _shoot(_rune("Spiritforged"), hint="", game="riftbound", box=4)  # the box the moved card goes to
        _join([removed], export)
        checks.equal(Store().read().inventory.cards[removed].sku, RUNE_SKUS["Spiritforged"],
                     "(precondition) the hinted card is listed in its hint's set before the hint goes")

        _correct(removed, set_hint="")
        _refresh(export, write=True)
        checks.equal((Store().read().inventory.cards[removed].sku, _asked(removed) is not None), (None, True),
                     "a hint removed after the join: the queue refresh keeps the card's question and binds nothing")
        _correct(early, set_hint="")
        _correct(changed, set_hint="Unleashed")
        box, index = map(int, bulk.split("/"))
        capture_server.do_put_box_claims(box, {"indices": [index], "set_hint": "", "cid": [engine_sweep.cid_at(box, index)]})
        box, index = map(int, moved.split("/"))
        capture_server.do_put_card(box, index, {"set_hint": "", "cid": engine_sweep.cid_at(box, index)})
        moved = capture_server.do_move_card(
            box, index, {"cid": engine_sweep.cid_at(box, index), "to_box": 4, **back_of(4)})["to"]
        _correct(noted, note="bent corner")

        keys = (removed, early, changed, bulk, moved, noted)
        _join(keys, export)
        listed = _listed(keys, export)
        waits = ((SET_AMBIGUOUS, RUNE_SETS), None)
        checks.equal((_asked(removed), listed.get(removed)), waits,
                     "a hint removed after the join: the next join asks across every set")
        checks.equal((_asked(early), listed.get(early)), waits, "a hint removed before any join asks")
        checks.equal((_asked(changed), listed.get(changed)), (None, "Unleashed"),
                     "a wrong hint changed to the right set lists there, with no question")
        checks.equal((_asked(bulk), listed.get(bulk)), waits, "a hint removed by the box route asks")
        checks.equal((_asked(moved), listed.get(moved)), waits,
                     "a hint removed before a move to another box still asks there")
        checks.equal((_asked(noted), listed.get(noted)), (None, "Spiritforged"),
                     "control: another claim's correction on an unhinted card keeps its pick")


def check_accepted_pick_keeps_the_limits(checks: Checks) -> None:
    """D333's limits hold for the pick: the person's hint, a promo twin, a refused pick, an answer."""
    from cli import __main__ as cli_entry
    from cli import cmd_join, runs

    checks.note("")
    checks.note("THE PICK'S LIMITS: hint, promo twin, refused pick, a newer paid read, an answer, Pokemon")
    _replaced_hint_takes_the_pick_away(checks)
    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        against = _stored(_rune("Vendetta"), hint="Unleashed")
        agrees = _stored(_rune("Unleashed"), hint="Unleashed")
        twin = _stored(_rune("Unleashed", "R02b"))
        promo = _stored(_rune(PROMO_SET, "R02b"))
        paid = _stored(_rune("Vendetta"))
        with Store().write() as snap:  # accepted once, then read again by the paid reader
            card = snap.inventory.cards[paid]
            said = {"name": "Calm Rune", "number": "R02a", "finish": "unknown", "confidence": "high"}
            snap.cache.put(paid, said, card.cid, "fp", engine=HAIKU, cid=card.cid, game="riftbound")
        # the person answered the set question himself, with another set than the pick's
        answered = _shoot(_rune("Vendetta"), hint="", game="riftbound")
        with Store().write() as snap:
            snap.inventory.record_identification(answered, name="Calm Rune", number="R02a", printed_total=None,
                                                 confidence="high", run=None, detected_finish="unknown")
        _join([answered], export)
        box, index = map(int, answered.split("/"))
        capture_server.do_review_answer(box, index, {"sku": RUNE_SKUS["Spiritforged"], "condition": "Near Mint Foil",
                                                     "cid": engine_sweep.cid_at(box, index)})
        with Store().write() as snap:
            card = snap.inventory.cards[answered]
            snap.cache.put(answered, _rune("Vendetta"), card.cid, match.MODEL_SHA256, engine=MATCHER, cid=card.cid,
                           game="riftbound")
        keys = (against, agrees, twin, promo, paid, answered)
        _join(keys, export)
        listed = _listed(keys, export)

        checks.equal((_asked(against), listed.get(against)), ((SET_AMBIGUOUS, RUNE_SETS), None),
                     "a set hint and a pick that name different sets ask the person, across every set")
        checks.equal(listed.get(agrees), "Unleashed", "control: a hint that names the pick's own set lists there")
        checks.equal((_asked(twin), listed.get(twin)), ((SET_AMBIGUOUS, sorted(["Unleashed", PROMO_SET])), None),
                     "beside a promo twin the pick settles nothing, and only narrows the offer")
        asked = _asked(promo)
        checks.ok(listed.get(promo) is None and asked is not None and PROMO_SET in asked[1],
                  "a pick that names the promo set itself settles nothing", repr((asked, listed.get(promo))))
        checks.equal((_asked(paid), listed.get(paid)), ((SET_AMBIGUOUS, RUNE_SETS), None),
                     "control: a paid read that replaced the accepted answer is still asked")
        checks.equal(listed.get(answered), "Spiritforged", "control: a card the person answered keeps his answer")

    with isolated_home():
        export = _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)
        said = {"name": "Calm Rune", "number": "R02a", "finish": "unknown", "confidence": "high"}
        refused = _stored(said, engine=HAIKU, second_look={
            "code": match.UNREAD_MARGIN, "name": "Calm Rune", "number": "R02a", "set": "Vendetta",
            "floor": 0.9, "margin": 0.01,
            "picks": [{"name": "Calm Rune", "number": "R02a", "set": "Vendetta", "score": 0.9}],
        })
        _press([refused], {}, said)  # adopts the saved second look into a run, as a press does
        with quiet():
            cmd_join.run(cli_entry.build_parser().parse_args(
                ["join", str(runs.latest().directory), "--export", str(export)]), lambda _l: None)
        asked = _asked(refused)
        checks.ok(asked is not None and asked[1] == RUNE_SETS,
                  "control: a pick the reader refused says nothing about the set", repr(asked))

    with isolated_home():
        table = tcgcsv.read_export(FIXTURE_EXPORT)
        other = [dict(r, **{tcgcsv.SET_COLUMN: "SV05: Temporal Forces", tcgcsv.SKU_COLUMN: "1" + r[tcgcsv.SKU_COLUMN]})
                 for r in table.rows if r[tcgcsv.NUMBER_COLUMN] == "161/159"]
        twin_sets = Path(os.environ[files.HOME_ENV]) / "two-sets.csv"
        tcgcsv.write_csv(twin_sets, table.header, [*table.rows, *other])
        said = dict(ARTICUNO, engine=MATCHER, set="SV09: Journey Together")
        pokemon = _stored(said, game="pokemon")
        _join([pokemon], twin_sets)
        checks.equal((_asked(pokemon), _listed((pokemon,), twin_sets, "pokemon").get(pokemon)),
                     ((SET_AMBIGUOUS, ["SV05: Temporal Forces", "SV09: Journey Together"]), None),
                     "control: a Pokemon set tie is asked as before")


# ------------------------------------------------------------------------- the printed set and number
#
# The reader's one seam is `identify/printread.py` `recognize(photos)`: one answer per photograph, in
# order, each the Swift helper's own row (`{"failed", "roi", "texts": [{"t", "x", "y", "w", "h"}]}`,
# `y` from the bottom of the lower `roi` of the frame). The macOS gate lives inside it, so these cases
# run on any system. The top card's outline is `identify/images.py` `card_box_for`. Both are faked
# here; the parser, the join and the queue are real. The names are the fixture's, not a real photo's.

PRINT_SIZE = (216, 384)  # the rig's 2160 x 3840 frame, so a line and a box mean what they mean there
BOX = (0.0556, 0.265, 0.885, 0.9763)  # the box found on one photo where the card underneath shows
BOX_B = (0.0451, 0.2746, 0.8406, 0.9719)  # and on the other
SIDEWAYS = (0.07, 0.35, 0.93, 0.65)  # wider than tall in the photograph's own pixels
ON_CARD = 0.206  # the bottom line of the top card
UNDER_A, UNDER_B = 0.073, 0.077  # a line of the card underneath: inside the box, below the top card's own shape

# Unleashed cards with one stocked finish, no promo twin and a price that asks in Review: (name, number, SKU).
STRIKE = ("Alpha Strike", "192/219", "9191265")
MIRROR = ("Mirror Image", "200/219", "9189757")
MOONFALL = ("Moonfall", "198/219", "9191486")
SACRIFICE = ("Sacrifice", "173/219", "9191225")
HORROR = ("Arachnoid Horror", "117/219", "9201549")
NASHOR = ("Baron Nashor", "147/219", "9187594")
RUINATION = ("The Ruination", "180/219", "9197079")
RUNE = ("Calm Rune", "R02a", RUNE_SKUS["Unleashed"])


def _line(text: str, y: float = ON_CARD) -> dict:
    return {"t": text, "x": 0.163, "y": y, "w": 0.3, "h": 0.02}


def _code_line(card: tuple, code: str = "UNL", y: float = ON_CARD) -> dict:
    return _line(f"{code} • {card[1]} • EN", y)


def _paid(card: tuple, confidence: str = "high") -> dict:
    return {"name": card[0], "number": card[1], "finish": "unknown", "confidence": confidence}


def _picks(*cards: tuple, of: str = "Unleashed") -> list:
    return [{"name": c[0], "number": c[1], "set": of, "cosine": 0.9 - i / 100} for i, c in enumerate(cards)]


def _accepted(card: tuple, of: str = "Unleashed") -> dict:
    extra = {"engine": match.ENGINE, "set": of, "product_id": "1"}
    return match._payload("riftbound_card_v1", ("riftbound", of, "1", card[1]), card[0], "", extra)


@contextmanager
def _printed(reads: dict, *, held: list | None = None):
    """The fake print reader and card finder. `reads` maps a key to `(texts, box)`, or to None for a
    photograph the helper could not read; a key it does not name has no text. Yields one
    `(photo digests, inside the lock)` pair per call. Code with no print reader reads nothing."""
    cards = Store().read().inventory.cards
    by_cid = {cards[key].cid: read for key, read in reads.items()}
    calls: list = []

    def digest(path) -> str:
        return hashlib.sha256(Path(path).read_bytes()).hexdigest()

    def answer(path) -> dict:
        read = by_cid.get(digest(path), ([], BOX))
        texts = [] if read is None else list(read[0])
        return {"path": str(path), "failed": read is None, "roi": 0.55, "texts": texts}

    def recognize(photos, *_a, **_k):
        calls.append(([digest(p) for p in photos], bool(held)))
        return [answer(p) for p in photos]

    real_box = images.card_box_for

    def card_box(path, *a, **k):
        read = by_cid.get(digest(path))
        if read is None:
            return real_box(path, *a, **k)
        left, top, right, bottom = read[1]
        return detect.CardBox(angle=0.0, left=left, top=top, right=right, bottom=bottom, fill=0.9, aspect=0.716)

    with mock.patch.object(images, "card_box_for", card_box):
        if importlib.util.find_spec("identify.printread") is None:
            yield calls
        else:
            with mock.patch.object(importlib.import_module("identify.printread"), "recognize", recognize):
                yield calls


def _printable() -> str:
    return _shoot({}, hint="", game="riftbound", size=PRINT_SIZE)


def _riftbound_export() -> Path:
    return _seed_export(game="riftbound", source=RIFTBOUND_EXPORT, category=89)


def _join_latest_run(export: Path) -> Path:
    """The newest run's own join. Returns the run's directory."""
    from cli import __main__ as cli_entry
    from cli import cmd_join, runs

    directory = runs.latest().directory
    with quiet():
        code = cmd_join.run(cli_entry.build_parser().parse_args(["join", str(directory), "--export", str(export)]),
                            lambda _l: None)
    assert code == 0, f"the run's join exited {code}"
    return directory


def _would_send(directory: Path, export: Path) -> dict:
    """Position to SKU, as a send of the run reads it. A card that waits in a queue is not here."""
    from cli import resolve, runs

    resolved = resolve.load(runs.open_run(directory), {"riftbound": export}, for_send=True)
    return {f"{p.box}/{p.index}": sku for sku, m in resolved.matches.items() for p in m.positions}


def _send(directory: Path, *argv: str) -> dict:
    """A real send of the run, `emit`: SKU -> `Add to Quantity` off the import file it wrote, empty where
    it wrote none. A run no join has read names its export in `argv`."""
    from cli import __main__ as cli_entry
    from cli import runs

    with quiet():
        cli_entry.main(["emit", str(directory), *argv])
    written = runs.open_run(directory).path(runs.IMPORT_MERGED)
    if not written.is_file():
        return {}
    return {r[tcgcsv.SKU_COLUMN]: int(r[tcgcsv.QUANTITY_COLUMN]) for r in tcgcsv.read_export(written).rows}


def _bound(keys) -> list:
    """The act that bound each card."""
    cards = Store().read().inventory.cards
    return [cards[k].bound_by for k in keys]


def _open(key: str):
    """The card's unanswered question, in Review or parked. A cheap card's question is parked."""
    snap = Store().read()
    entry = snap.review.entries.get(key) or snap.parked.entries.get(key)
    return None if entry is None or entry.cleared_by_human else entry


def _reason(key: str):
    entry = _open(key)
    return None if entry is None else entry.reason


def _offered(key: str) -> list:
    entry = _open(key)
    return [] if entry is None else [str(c.get("sku")) for c in entry.candidates]


def check_print_settles_an_asked_card(checks: Checks) -> None:
    """The print and a name settle a card the paid read would leave in Review, and it stays settled."""
    checks.note("")
    checks.note("THE PRINT SETTLES: the printed set and number with a name that agrees, after the paid read")
    with isolated_home():
        export = _riftbound_export()
        tie, free, named, unsure, alone = (_printable() for _ in range(5))
        keys = [tie, free, named, unsure, alone]
        reads = {
            tie: ([_code_line(RUNE)], BOX),
            free: ([_code_line(MIRROR)], BOX),
            named: ([_code_line(MOONFALL), _line(MOONFALL[0], 0.5)], BOX),
            unsure: ([_code_line(HORROR)], BOX),
            alone: ([_code_line(NASHOR)], BOX),
        }
        press = {
            "picks": {tie: _picks(RUNE, of="Vendetta"), free: _picks(SACRIFICE, RUINATION, MIRROR), named: _picks(SACRIFICE),
                      unsure: _picks(HORROR), alone: _picks(RUINATION)},
            "paid_by": {free: _paid(STRIKE), named: _paid(MOONFALL), unsure: _paid(HORROR, "medium"), alone: _paid(NASHOR)},
        }
        with _printed(reads):
            sent, _recorded, _adopted = _press(keys, {}, _paid(RUNE), **press)
            directory = _join_latest_run(export)

        checks.equal(len(sent), 5, "(control) the paid read is still bought for every card the free reader refused")
        checks.equal(_reason(tie), None, "a set tie: the print names the set and a pick names the card, so nobody is asked")
        checks.equal(_reason(free), None, "two readers disagree and the print is the free reader's third pick: nobody is asked")
        checks.equal(_reason(named), None, "two readers disagree and the card prints the paid read's name: nobody is asked")
        checks.equal(_reason(unsure), None, "a paid read that is not sure: the print and the free pick settle it")
        checks.equal(_reason(alone), routing.READERS_DISAGREE,
                     "control: only the paid read names the printed card, and that name never agrees: still asked")
        want = {tie: RUNE[2], free: MIRROR[2], named: MOONFALL[2], unsure: HORROR[2]}
        checks.equal(_would_send(directory, export), want, "a send lists each settled card as the printed card")
        for key in keys:
            card = Store().read().inventory.cards[key]
            checks.equal((card.set_hint or None, card.read_set_code or None), (None, None),
                         f"{key}: the print is not stored as a set hint or as the paid read's set code")

        with _printed({}):  # the reader now reads nothing: only what the store kept can answer
            settled = [tie, free, named, unsure]
            _join(settled, export)
            _refresh(export, write=True)
            checks.equal([_reason(k) for k in settled], [None] * 4,
                         "a later join and a queue refresh ask nothing about a settled card")
            later = _would_send(directory, export)
            checks.equal({k: later.get(k) for k in settled}, want, "and a later send still lists the printed cards")

            checks.equal(_bound(settled), ["print"] * 4, "each settled card is bound as `print`")
            ready = {r["sku"]: r["add_to_quantity"] for r in _worklist()}
            checks.equal({sku: ready.get(sku) for sku in want.values()}, dict.fromkeys(want.values(), 1),
                         "the worklist counts each settled card as ready")
            filed = _send(directory)
            checks.equal({sku: filed.get(sku) for sku in want.values()}, dict.fromkeys(want.values(), 1),
                         "the send's file holds each settled card, the one the paid read named otherwise too")
            checks.equal([_reason(k) for k in settled], [None] * 4, "and the send asks no disputed-name question")

    with isolated_home():  # a run that no join has read: the send's own resolve settles it
        free = _printable()
        with _printed({free: ([_code_line(MIRROR)], BOX)}):
            _press([free], {}, _paid(STRIKE), picks={free: _picks(MIRROR)})
            export = _riftbound_export()  # after the press, so no join has bound the card
            from cli import runs

            directory = runs.latest().directory
            checks.equal(Store().read().inventory.cards[free].sku, None, "(precondition) the card is not bound before the send")
            filed = _send(directory, "--export", str(export))
        checks.equal((filed.get(MIRROR[2]), _reason(free)), (1, None),
                     "a send of a run never joined lists the printed card and asks nothing")
        checks.equal(_bound([free]), ["print"], "and binds it as `print`")


def check_print_never_settles_past_its_limits(checks: Checks) -> None:
    """Every card is a rune that waits on its set; only the control's print may settle it."""
    checks.note("")
    checks.note("THE PRINT'S LIMITS: not read, no name, a promo twin, a corrected claim")
    with isolated_home():
        export = _riftbound_export()
        control, code, number, two_codes, two_numbers, sideways, blur, nameless, twin = (_printable() for _ in range(9))
        # Hinted to another set than it prints, so it still waits, with no listing, when he clears the hint.
        unhinted = _shoot({}, hint="Vendetta", game="riftbound", size=PRINT_SIZE)
        under_name = _printable()
        keys = [control, code, number, two_codes, two_numbers, sideways, blur, nameless, twin, under_name, unhinted]
        good = _code_line(RUNE)
        promo = ("Calm Rune", "R02b")  # also sold as a promo, under the same number
        reads = {
            control: ([good], BOX),
            code: ([_code_line(RUNE, "UNI")], BOX),
            number: ([_line("UNL \u2022 R09a \u2022 EN")], BOX),
            two_codes: ([good, _code_line(RUNE, "VEN", 0.25)], BOX),
            two_numbers: ([good, _line("UNL \u2022 R03a \u2022 EN", 0.25)], BOX),
            sideways: ([good], SIDEWAYS),
            blur: None,
            nameless: ([good], BOX),
            twin: ([_code_line(promo)], BOX),
            # The one name that agrees stands below the number, where the card underneath lies.
            under_name: ([good, _line(RUNE[0], 0.15)], BOX),
            unhinted: ([good], BOX),
        }
        picks = {k: _picks(RUNE, of="Vendetta") for k in keys}
        picks[nameless] = picks[under_name] = _picks(STRIKE)
        picks[twin] = _picks(promo)
        with _printed(reads):
            _press(keys, {}, _paid(RUNE), picks=picks, paid_by={twin: _paid(promo)})
            _join_latest_run(export)  # asks him about the hinted card
            waiting = (_reason(unhinted), Store().read().inventory.cards[unhinted].sku)
            _correct(unhinted, set_hint="")  # corrected on the screen, after the print was read
            _join_latest_run(export)
            _refresh(export, write=True)

        checks.equal(waiting, (routing.PRINT_DISAGREES, None),
                     "(precondition) the hinted card waits with no listing when the hint is cleared")
        checks.equal(Store().read().inventory.cards[unhinted].set_hint or None, None, "(precondition) the set hint was cleared")
        checks.equal(_reason(unhinted), SET_AMBIGUOUS, "a card whose set hint he cleared is still asked")
        checks.equal(_reason(control), None, "(control) the same card with a clear print is settled")
        for key, label in (
            (code, "a code that is no set's"),
            (number, "a number that is in no set of that code"),
            (two_codes, "two lines that name different sets"),
            (two_numbers, "two lines that name different numbers"),
            (sideways, "a sideways card"),
            (blur, "a photograph the reader could not read"),
            (nameless, "a print that no name agrees with"),
            (twin, "a number that is also sold as a promo"),
            (under_name, "a name line below the number"),
        ):
            checks.equal(_reason(key), SET_AMBIGUOUS, f"{label}: still asked, as today")

        checks.ok(bool(Store().read().inventory.cards[twin].read_print), "(precondition) the card keeps its print")
        box, index = map(int, twin.split("/"))
        capture_server.do_reshoot(box, index, {"image": base64.b64encode(_jpeg(size=PRINT_SIZE)).decode("ascii"),
                                              "capture_id": f"adopt-{next(_N)}", "cid": cid_at(box, index)})
        checks.equal(Store().read().inventory.cards[twin].read_print, None,
                     "a reshoot drops the old photograph's print")

    with isolated_home():  # corrected before any join: there is no listing to take off, only the history
        reclaimed, noted = _printable(), _printable()
        corrections = {reclaimed: {"rarity_claim": ["Epic"]}, noted: {"note": "a bent corner"}}
        with _printed({k: ([good], BOX) for k in corrections}):
            _press(list(corrections), {}, _paid(RUNE), picks={k: _picks(RUNE, of="Vendetta") for k in corrections})
            export = _riftbound_export()  # the export arrives after the press
            unbound = [Store().read().inventory.cards[k].sku for k in corrections]
            for key, claim in corrections.items():
                _correct(key, **claim)
            _join_latest_run(export)
            _refresh(export, write=True)

        checks.equal(unbound, [None, None], "(precondition) neither card has a listing when he corrects it")
        checks.equal(_reason(reclaimed), SET_AMBIGUOUS, "a card whose rarity claim he corrected is still asked")
        checks.equal(_reason(noted), None, "(control) a note is no claim: the print still settles the card")


def check_print_outside_the_top_card_is_not_read(checks: Checks) -> None:
    """The line of the card underneath, on the two box and line shapes measured on the rig, with a free
    pick that names that card. Read, it would settle or flag the top card as the other one."""
    checks.note("")
    checks.note("THE TOP CARD'S OUTLINE: a line below the card's own shape is the card underneath")
    with isolated_home():
        export = _riftbound_export()
        inside, under_a, under_b, accepted = (_printable() for _ in range(4))
        keys = [inside, under_a, under_b, accepted]
        reads = {
            inside: ([_code_line(MIRROR)], BOX),
            under_a: ([_code_line(MIRROR, y=UNDER_A)], BOX),
            under_b: ([_code_line(MIRROR, y=UNDER_B)], BOX_B),
            accepted: ([_code_line(MIRROR, y=UNDER_A)], BOX),
        }
        with _printed(reads):
            _press(keys, {accepted: _accepted(MOONFALL)}, _paid(STRIKE), picks={k: _picks(MIRROR) for k in keys})
            directory = _join_latest_run(export)

        listed = _would_send(directory, export)
        checks.equal((_reason(inside), listed.get(inside)), (None, MIRROR[2]),
                     "(control) the same line on the top card settles it")
        for key, shape in ((under_a, "the first"), (under_b, "the second")):
            checks.equal((_reason(key), listed.get(key)), (routing.READERS_DISAGREE, None),
                         f"{shape} shape: a line outside the top card settles nothing")
        checks.equal((_reason(accepted), listed.get(accepted)), (None, MOONFALL[2]),
                     "and it raises no question on an accepted card")


def check_print_disagreement_goes_to_review(checks: Checks) -> None:
    """An accepted free read is checked against the print before it is stored."""
    checks.note("")
    checks.note("THE PRINT DISAGREES: an accepted card that prints another card goes to Review")
    with isolated_home():
        export = _riftbound_export()
        other, rune, agrees, unread = (_printable() for _ in range(4))
        _seed_export()
        pokemon = _shoot(ARTICUNO, size=PRINT_SIZE)
        misread, upright = (_printable() for _ in range(2))
        answers = {other: _accepted(MIRROR), rune: _accepted(RUNE, of="Vendetta"), agrees: _accepted(STRIKE),
                   unread: _accepted(HORROR), pokemon: ARTICUNO,
                   **{k: _accepted(STRIKE) for k in (misread, upright)}}
        reads = {
            misread: ([_code_line(MOONFALL), _line(STRIKE[0], 0.5)], BOX),  # the stored card's own name is printed
            upright: ([dict(_code_line(MOONFALL), w=0.02, h=0.3)], BOX),  # a code line that runs up the frame
            other: ([_code_line(MOONFALL)], BOX),
            rune: ([_code_line(RUNE)], BOX),
            agrees: ([_code_line(STRIKE)], BOX),
            unread: ([_code_line(MOONFALL, "UNI")], BOX),
            pokemon: ([_code_line(MOONFALL)], BOX),
        }
        keys = list(answers)
        with _printed(reads) as calls:
            _sweep(_results(keys, answers))

        def stored(key: str):
            return Store().read().inventory.cards[key].sku

        older = (routing.SET_AMBIGUOUS, routing.READERS_DISAGREE, routing.SECOND_LOOK_UNSURE, routing.LOW_CONFIDENCE,
                 routing.NAME_DISPUTED, routing.LISTING_DISPUTED, routing.FREE_READER_DISAGREES)
        said = _reason(other)
        checks.ok(said in routing.ROUTING_REASONS and said not in older,
                  "another card is printed: it waits in Review, with a reason of its own", repr(said))
        checks.equal(_offered(other)[:1], [MOONFALL[2]], "the printed card is offered first")
        checks.ok(MIRROR[2] in _offered(other), "and the card the free reader named is offered too", repr(_offered(other)))
        checks.equal(stored(other), None, "and it is not stored as either")
        checks.equal((_reason(rune), _offered(rune)[:1], stored(rune)), (said, [RUNE[2]], None),
                     "another set is printed on an accepted rune: the same question, the printed set first")
        checks.ok(RUNE_SKUS["Vendetta"] in _offered(rune), "with the free reader's set offered too", repr(_offered(rune)))
        checks.equal((_reason(agrees), stored(agrees)), (None, STRIKE[2]), "(control) a print that agrees asks nothing")
        checks.equal((_reason(unread), stored(unread)), (None, HORROR[2]), "control: a print not read asks nothing")
        checks.equal((_reason(misread), stored(misread)), (None, STRIKE[2]),
                     "a printed name that fits the stored card and not the number's card is a misread number")
        checks.equal((_reason(upright), stored(upright)), (None, STRIKE[2]), "a code line that runs up the frame is not read")
        checks.equal(_reason(pokemon), None, "control: a Pokemon card asks nothing of the print")
        pokemon_cid = Store().read().inventory.cards[pokemon].cid
        checks.ok(not any(pokemon_cid in cids for cids, _locked in calls), "control: and its photograph is not read")

        with _printed({}):  # the reader now reads nothing: only what the store kept can answer
            _join(keys[:4], export)
            _refresh(export, write=True)
        checks.equal((_reason(other), _offered(other)[:1], stored(other)), (said, [MOONFALL[2]], None),
                     "a later join and a queue refresh keep the question, printed card first")

        if said is not None:  # there is a question to answer
            box, index = map(int, other.split("/"))
            capture_server.do_review_answer(box, index, {"sku": MIRROR[2], "condition": "Near Mint Foil",
                                                         "cid": engine_sweep.cid_at(box, index)})
        with _printed(reads):
            _join(keys[:4], export)
            _refresh(export, write=True)
        checks.equal((_reason(other), stored(other)), (None, MIRROR[2]),
                     "his answer stands: the same print does not ask him again or change the card")


CHECKS = (
    check_game_price_list_with_no_run,
    check_free_match_identifies,
    check_press_after_sweep,
    check_sweep_one_lock_per_chunk,
    check_adopted_card_is_priced,
    check_adoption_export_gate,
    check_export_from_earlier_day_names_only,
    check_export_from_earlier_today_prices,
    check_stale_chunk_opens_own_run,
    check_waiting_run_is_never_left_behind,
    check_each_game_has_its_own_run,
    check_joined_run_after_the_look,
    check_card_named_mid_join,
    check_removed_run_stays_gone,
    check_lock_hold_cold_session,
    check_moved_between_prep_and_lock,
    check_edited_during_read,
    check_free_match_against_claim_goes_to_review,
    check_queue_refresh_keeps_free_hold,
    check_one_run_across_restarts,
    check_join_record_recovery,
    check_accepted_pick_settles_a_set_tie,
    check_stored_pick_leaves_review_by_a_refresh,
    check_accepted_pick_keeps_the_limits,
    check_print_settles_an_asked_card,
    check_print_never_settles_past_its_limits,
    check_print_outside_the_top_card_is_not_read,
    check_print_disagreement_goes_to_review,
)
