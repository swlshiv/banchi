"""T7 group: `banchi match audit [--write]` re-runs the free reader over filed cards.

Part of `harness/tests/t7_store_and_seams.py`. Incident: a paid read misfiled a card and it sold.
Owner's ruling: a card still in stock whose confident free pick disagrees with its filed card goes
back to Review with its photo, reason `free_reader_disagrees`; a sold one is only listed; a card
the reader cannot accept is "not checked", never a disagreement. The audit never spends.

OUTPUT CONTRACT (what these checks read): one line per card with a photo and a SKU, holding the
position key and the filed SKU; a line for a disagreement also holds the word "disagree"; one
summary line holds "<n> not checked". The fake reader is the one the T7 sweep tests use.
"""

from __future__ import annotations

import hashlib
import re
from unittest import mock

from harness.tests import Checks
from harness.tests.t7 import engine_sweep
from harness.tests.t7 import free_adopt as fa
from harness.tests.t7.common import ARTICUNO_SKU, answers, cid_at, isolated_home, quiet
from identify import match, sweep
from store.queues import QueueEntry
from pipeline import tcgcsv
from store import files, master
from store.session import Store

REASON = "free_reader_disagrees"
DEATH = {"name": "Death from Below", "number": "186", "printed_total": "219", "finish": "unknown", "confidence": "high"}


def _audit(argv, pick, *, ready=True):
    """Run the verb under the fake reader. `pick` maps key -> payload; others are passed on.
    Returns (exit code or 'usage', output lines, paid-call count)."""
    from cli import __main__ as cli_entry
    from cli import cmd_identify, cmd_match

    lines, paid = [], []
    try:
        args = cli_entry.build_parser().parse_args(["match", "audit", *argv])
    except SystemExit:
        return "usage", lines, paid
    with fa._fake_matcher(pick if callable(pick) else fa._results(None, pick)), \
            mock.patch.object(match, "status", lambda *_a, **_k: {"ready": ready}), \
            mock.patch.object(cmd_identify.batch, "run_batch", lambda *a, **k: paid.append(1)), \
            quiet():
        code = cmd_match.run(args, lines.append)
    return code, lines, paid


def _rows():
    """Every row of every table, hashed, columns unnamed, so a write to any table moves it. Unlike
    the file bytes it ignores a WAL checkpoint a connection left open by an earlier check may run: a
    checkpoint moves bytes, not rows. A table that cannot be read raises, naming it.
    The one skip beyond `sqlite_*` is the FTS5 table `cards_fts`: it is external-content over
    `cards` and lists a column (`note`) that `cards` lacks, so `select *` on it always raises. Its
    shadow tables (`cards_fts_data`, `_idx`, `_docsize`, `_config`) are ordinary tables and are hashed."""
    import sqlite3

    conn = sqlite3.connect(f"file:{files.inventory_dir() / 'store.sqlite'}?mode=ro", uri=True)
    try:
        tables = [r[0] for r in conn.execute("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and sql not like 'CREATE VIRTUAL%' order by name")]
        dump = []
        for t in tables:
            try:
                dump.append(sorted(repr(r) for r in conn.execute(f'select * from "{t}"')))
            except sqlite3.OperationalError as exc:
                sql = [r[0] for r in conn.execute("select sql from sqlite_master where name = ? or tbl_name = ?", (t, t))]
                raise AssertionError(f"table {t!r} cannot be read: {exc}; schema {sql}") from exc
        return hashlib.sha256(repr((tables, dump)).encode()).hexdigest()
    finally:
        conn.close()


def _state():
    """What a no-write verb must leave alone: every row of every table, plus `user_version`. Not
    the file bytes: a WAL checkpoint, run when a connection closes, moves those without a row."""
    import sqlite3

    conn = sqlite3.connect(f"file:{files.inventory_dir() / 'store.sqlite'}?mode=ro", uri=True)
    try:
        return _rows(), conn.execute("pragma user_version").fetchone()[0]
    finally:
        conn.close()


def _cards(keys):
    return {k: repr(Store().read().inventory.cards[k]) for k in keys}


def _line(lines, key):
    return " ".join(line for line in lines if key in line)


def check_match_audit(checks: Checks) -> None:
    checks.note("")
    checks.note("MATCH AUDIT: free reader over filed cards; in stock goes to Review, sold is listed")
    from server import capture_server

    with isolated_home():
        keys = [fa._shoot(fa.ARTICUNO) for _ in range(6)]
        stock, sold, agree, unread, agree2, nosku = keys
        # An export from the day before the sweep's clock: the reader names every card, and none is
        # priced, so the join binds no SKU (`cli/cmd_match.py` `_write_chunk` joins only with a fresh export).
        # `nosku` stays identified with no SKU, the state the audit must still list.
        with fa._pinned_day(fa._central(2026, 10, 22, 0, 5)):
            fa._seed_export(at=fa._central(2026, 10, 21, 23, 59).timestamp())
            fa._sweep(fa._results(keys, {k: fa.ARTICUNO for k in keys}))
        sku = ARTICUNO_SKU  # `emit` stamps `card.sku`; the audit reads the filed SKU from the card
        with Store().write() as snap:
            for k in keys[:5]:  # `nosku` is identified but never emitted
                snap.inventory.cards[k].sku = sku
        sold_box, sold_index = map(int, sold.split("/"))
        capture_server.do_mark_sold(sold_box, sold_index, {"cid": cid_at(sold_box, sold_index)})
        states = {Store().read().inventory.cards[k].state for k in keys}
        checks.ok(bool(sku) and states == {master.IDENTIFIED, master.SOLD} and Store().read().inventory.cards[nosku].sku is None, "(precondition) five cards are filed with a SKU (one sold), one has none")
        pick = {stock: DEATH, nosku: DEATH, sold: DEATH, agree: fa.ARTICUNO, agree2: fa.ARTICUNO}  # `unread` is passed on
        review0 = fa._review(keys)

        # 1. preview: nothing changes, and it says what it found
        before_state, before_cards = _state(), _cards(keys)
        code, lines, paid = _audit([], pick)
        checks.equal(code, 0, "1. `match audit` runs and exits 0")
        checks.equal((_state(), _cards(keys)), (before_state, before_cards), "1. without --write every row of every table, `user_version` and every card row are unchanged")
        checks.ok(sku in _line(lines, stock) and "disagree" in _line(lines, stock), "1. an in-stock disagreement is listed with its filed SKU and the word disagree")
        checks.ok("disagree" in _line(lines, nosku), "1. an identified card with no SKU is listed, and disagrees")
        checks.ok("disagree" in _line(lines, sold), "1. a sold disagreement is listed too")
        checks.ok(sku in _line(lines, agree) and "disagree" not in _line(lines, agree), "1. a card that agrees is listed as agreeing")
        checks.ok("1 not checked" in " ".join(lines) and "disagree" not in _line(lines, unread), "1. the card the reader cannot accept is counted not checked, never a disagreement")
        checks.equal(fa._review(keys), review0, "1. and the review queue is unchanged")

        # 2. --write
        code, lines, paid = _audit(["--write"], pick)
        entries = Store().read().review.entries
        checks.equal(code, 0, "2. `match audit --write` exits 0")
        checks.equal(sorted(k for k in keys if k in entries), sorted([stock, nosku]), "2. only the in-stock disagreements are queued, with or without a SKU")
        checks.equal(entries[stock].reason if stock in entries else None, REASON, f"2. with the reason `{REASON}`")
        checks.ok(all(k in entries and entries[k].reason == REASON and bool(entries[k].photo) for k in (stock, nosku)), "2. each with the reason and its photo")
        checks.ok(Store().read().inventory.cards[sold].state == master.SOLD and sold not in entries, "2. a sold card is only listed, never queued or changed")
        rest = (sold, agree, unread, agree2)
        checks.equal({k: v for k, v in _cards(keys).items() if k in rest}, {k: v for k, v in before_cards.items() if k in rest},
                     "2. cards that agree, were not checked or sold are untouched")
        after = repr(entries[stock]) if stock in entries else ""

        def shown() -> dict:  # the audit row of `stock`, as `GET /queues` serves it
            box, index = map(int, stock.split("/"))
            return next((r for r in capture_server.do_queues()["review"] if (r["box"], r["index"]) == (box, index)), {})

        checks.equal(shown().get("filed"), {"name": "Articuno", "number": "161", "printed_total": "159"},
                     "2. the queue serves the audit row with the card it is filed as")
        with Store().write() as snap:
            snap.inventory.cards[stock].name = "Zapdos"
        checks.equal((shown().get("filed") or {}).get("name"), "Zapdos", "2. read when the queue is read, so a corrected filing shows")
        _audit(["--write"], pick)
        entries = Store().read().review.entries
        checks.ok(sorted(k for k in keys if k in entries) == sorted([stock, nosku]) and repr(entries[stock]) == after, "2. a second --write queues nothing new")

        # 3. never spends, refuses when not ready
        checks.equal(paid, [], "3. no paid call is made")
        snap = _state()
        code, lines, paid = _audit(["--write"], pick, ready=False)
        checks.ok(code not in (0, "usage") and "not ready" in " ".join(lines).lower(), "3. with no ready model or index it refuses and says not ready")
        checks.equal(_state(), snap, "3. and changes nothing")


def _reader(accepted, unread):
    """The fake reader: `accepted` key -> payload; `unread` key -> the code it was passed on with."""
    def read(requests, _index=None, *_a, **_k):
        return [
            match.Result(r.key, True, dict(accepted[r.key], engine=fa.MATCHER), margin=0.2, floor=0.95)
            if r.key in accepted
            else match.Result(r.key, False, None, unread[r.key], margin=0.03, floor=0.9)
            for r in requests
        ]
    return read


def _counted(lines, code, n):
    return bool(re.search(rf"{code}\D{{0,6}}{n}\b|\b{n}\D{{0,6}}{code}", " ".join(lines)))


def check_match_audit_edges(checks: Checks) -> None:
    checks.note("")
    checks.note("MATCH AUDIT EDGES: already in review, candidate, lock, reasons, retired and moved")
    with isolated_home():
        keys = [fa._shoot(fa.ARTICUNO) for _ in range(12)]
        inrev, fresh, retired, moved, nohint, weak, shut_parked, shut_review, shut_agrees, answered, open_review, open_parked = keys
        fa._seed_export()
        fa._sweep(fa._results(keys, {k: fa.ARTICUNO for k in keys}))
        with Store().write() as snap:
            card = snap.inventory.cards[inrev]
            snap.review.upsert(QueueEntry(
                position=inrev, box=card.box, index=card.index, label="seeded", photo=str(card.photo or "p.jpg"),
                read={"name": "Seeded", "number": "1"}, confidence="low", reason="name_disputed", market="12.34",
                candidates=[{"name": "Seeded candidate", "number": "7"}],
            ))
            snap.inventory.retire(retired, "lost")
            snap.inventory.cards[moved].state = master.MOVED
            for key, queue in ((shut_parked, snap.parked), (shut_review, snap.review), (shut_agrees, snap.parked)):
                closed = snap.inventory.cards[key]
                queue.upsert(QueueEntry(
                    position=key, box=closed.box, index=closed.index, label="seeded", photo="p.jpg",
                    read={"name": "Seeded", "number": "1"}, confidence="low", reason="name_disputed", market=None,
                    candidates=[], cleared_by_human=True, stood_down="not_listing",
                ))
            done = snap.inventory.cards[answered]  # closed as an answer closes it: no stand-down mark
            snap.review.upsert(QueueEntry(
                position=answered, box=done.box, index=done.index, label="seeded", photo="p.jpg",
                read={"name": "Seeded", "number": "1"}, confidence="low", reason="name_disputed", market=None,
                candidates=[], cleared_by_human=True,
            ))
            # Open in one list, with a closed and unmarked entry for the same card in the other.
            for key, live, old in ((open_review, snap.review, snap.parked), (open_parked, snap.parked, snap.review)):
                both = snap.inventory.cards[key]
                for queue, closed_entry in ((live, False), (old, True)):
                    # Written directly: no writer asks a second question in the other queue.
                    queue.entries[key] = QueueEntry(
                        position=key, box=both.box, index=both.index, label="seeded", photo="p.jpg",
                        read={"name": "Seeded", "number": "1"}, confidence="low", reason="name_disputed", market=None,
                        candidates=[], cleared_by_human=closed_entry,
                    )
        seeded_read = Store().read()
        shapes = [(k in seeded_read.review.entries and seeded_read.review.entries[k].cleared_by_human,
                   k in seeded_read.parked.entries and seeded_read.parked.entries[k].cleared_by_human)
                  for k in (open_review, open_parked)]
        checks.equal(shapes, [(False, True), (True, False)], "(precondition) each of two cards is open in one list and closed in the other")
        pick = _reader({inrev: DEATH, fresh: DEATH, retired: DEATH, moved: DEATH, shut_parked: DEATH,
                        shut_review: DEATH, shut_agrees: fa.ARTICUNO,
                        answered: DEATH, open_review: DEATH, open_parked: DEATH},
                       {nohint: match.UNREAD_NO_HINT, weak: match.UNREAD_MARGIN})
        seeded = repr(Store().read().review.entries[inrev])

        # 3. the background reader holds its lock: refuse, plainly, write nothing
        held, snap_rows = sweep.acquire_lock(), _rows()
        try:
            code, lines, _paid = _audit(["--write"], pick)
        finally:
            held.close()
        checks.ok(code not in (0, "usage") and "background reader" in " ".join(lines).lower(), "3. with the background reader running the audit refuses, naming it, and exits non-zero")
        checks.equal(_rows(), snap_rows, "3. and writes nothing (every row of every table unchanged)")

        # 0. the preview: the disagree count holds every card in stock, and the ending counts what --write would queue
        _code, preview, _paid = _audit([], pick)
        said = preview[-1] if preview else ""
        checks.ok(", 7 in stock disagree," in said,
                  "0. the preview counts all seven disagreeing cards in stock: in review, closed, answered and new", said)
        checks.ok(said.endswith("; nothing written, add --write to queue 1 of them"),
                  "0. and it ends with the one card that --write would queue", said)

        code, lines, _paid = _audit(["--write"], pick)
        entries = Store().read().review.entries
        text = " ".join(lines)
        # 1. already in review
        checks.equal(repr(entries.get(inrev)), seeded, "1. a card already in review for another reason is left exactly as it was (reason, market, candidates)")
        checks.ok(re.search(r"\b3 already in review", text) is not None,
                  "1. and the summary counts the three cards with an open question as already in review: a closed card is not in Review", lines[-1])
        # 1b. closed in either list: not queued, and the last line says how many disagree and are closed
        last = lines[-1] if lines else ""
        checks.ok(re.search(r"\b2\b[^,;()\d]{0,30}(closed|stood down)|(closed|stood down)[^,;()\d]{0,30}\b2\b", last) is not None,
                  "1b. the last line counts the two disagreeing cards closed in the parked and the review list", last)
        checks.ok(shut_parked not in entries and Store().read().parked.entries[shut_parked].cleared_by_human,
                  "1b. and a card closed in the parked list is not queued again")
        # 1c. an answered card is closed too, and it is not "closed on Review": no one stood it down
        said = _line(lines, answered)
        checks.ok(said.endswith("; already answered"), "1c. an answered card's line says it was already answered", said)
        checks.ok("1 already answered" in last and "2 closed on Review" in last,
                  "1c. the last line counts the answered card apart from the two closed on Review", last)
        checks.ok(", 7 in stock disagree," in last, "1b. the last line's disagree count keeps the closed and answered cards", last)
        # 1d. a question still open in one list outranks a closed entry in the other: nobody answered it
        for key, where in ((open_review, "Review"), (open_parked, "the parked list")):
            said = _line(lines, key)
            checks.ok(said.endswith("; already in review"), f"1d. a card open in {where} and closed in the other list is already in review", said)
        # 2. candidate
        got = str(entries[fresh].candidates) if fresh in entries else ""
        checks.ok("Death from Below" in got and "186" in got, "2. a newly queued disagreement carries the free reader's pick as a candidate")
        # 4. reasons
        checks.ok(_counted(lines, match.UNREAD_NO_HINT, 1) and _counted(lines, match.UNREAD_MARGIN, 1),
                  f"4. not checked is broken down by reason with counts ({match.UNREAD_NO_HINT}, {match.UNREAD_MARGIN})")
        # 5. retired and moved
        checks.ok("retired" in _line(lines, retired) and "moved" in _line(lines, moved), "5. retired and moved cards are tagged in the listing")
        checks.ok(retired not in entries and moved not in entries, "5. and never queued")

    with isolated_home():
        again, kept = fa._shoot(fa.ARTICUNO), fa._shoot(fa.ARTICUNO)
        fa._seed_export()
        fa._sweep(fa._results((again, kept), {again: fa.ARTICUNO, kept: fa.ARTICUNO}))
        disagree = fa._results(None, {again: DEATH, kept: DEATH})

        def reshot_mid_read(requests, *a, **k):
            engine_sweep._reshoot(again)
            return disagree(requests, *a, **k)

        _audit(["--write"], reshot_mid_read)
        checks.equal(fa._review((again, kept)), [(kept, REASON)],
                     "6. a card photographed again since the read is not queued, and its neighbor is")


def check_match_audit_entry_outlives_join(checks: Checks) -> None:
    checks.note("")
    checks.note("MATCH AUDIT AND THE JOIN: the warning stays in Review until a person answers it")
    with isolated_home():
        warned, stale = fa._shoot(fa.ARTICUNO), fa._shoot(fa.ARTICUNO)
        export = fa._seed_export()
        fa._sweep(fa._results((warned, stale), {warned: fa.ARTICUNO, stale: fa.ARTICUNO}))
        checks.ok(all(Store().read().inventory.cards[k].sku for k in (warned, stale)), "(precondition) both cards are filed with a SKU")
        _audit(["--write"], {warned: DEATH, stale: fa.ARTICUNO})
        with Store().write() as snap:  # a question the join itself asks, which this join no longer has
            card = snap.inventory.cards[stale]
            snap.review.upsert(QueueEntry(
                position=stale, box=card.box, index=card.index, label="seeded", photo="p.jpg",
                read={"name": "Articuno", "number": "161"}, confidence="low", reason="name_disputed", market=None, candidates=[],
            ))
        checks.equal(fa._review((warned, stale)), sorted([(warned, REASON), (stale, "name_disputed")]), "(precondition) both are in Review")
        fa._join([warned, stale], export)
        fa._join([warned, stale], export)
        checks.equal(fa._review((warned,)), [(warned, REASON)], "the audit's warning is still in Review after the run is joined again")
        checks.equal(fa._review((stale,)), [], "control: a join question the join no longer asks is released")

        with Store().write() as snap:  # the same question again, for the refresh to release
            card = snap.inventory.cards[stale]
            snap.review.upsert(QueueEntry(
                position=stale, box=card.box, index=card.index, label="seeded", photo="p.jpg",
                read={"name": "Articuno", "number": "161"}, confidence="low", reason="name_disputed", market=None, candidates=[],
            ))
        preview = fa._refresh(export)
        checks.equal((fa._counted_as(preview, "unchanged"), fa._counted_as(preview, "resolves now")), (1, 1),
                     "a refresh preview counts the warning as unchanged and only the join's question as leaving")
        fa._refresh(export, write=True)
        checks.equal(fa._review((warned,)), [(warned, REASON)], "the audit's warning is still in Review after a queue refresh")
        checks.equal(fa._review((stale,)), [], "control: a refresh releases a question the ladder no longer asks")
        engine_sweep._reshoot(warned)
        checks.equal(fa._review((warned,)), [], "a re-shoot drops the audit's warning: it was about the old photograph")

    with isolated_home():
        warned = fa._shoot(fa.ARTICUNO)
        export = fa._seed_export()
        fa._sweep(fa._results((warned,), {warned: fa.ARTICUNO}))
        _audit(["--write"], {warned: DEATH})
        _park(warned)

        def parked() -> tuple:
            store = Store().read()
            held = store.parked.entries.get(warned)
            return (None if held is None else held.reason, warned in store.review.entries)

        checks.equal(parked(), (REASON, False), "(precondition) the audit's warning waits in Parked alone")
        fa._join([warned], export)
        checks.equal(parked(), (REASON, False), "a join that resolves the card leaves the audit's warning in Parked")
        fa._refresh(export, write=True)
        checks.equal(parked(), (REASON, False), "and so does a queue refresh")


def _park(key):
    """Move a card's open question from Review to Parked."""
    with Store().write() as snap:
        snap.parked.entries[key] = snap.review.entries.pop(key)


def _pick(name, number, total="219"):
    return {"name": name, "number": number, "printed_total": total, "finish": "unknown", "confidence": "high"}


def check_match_audit_sku(checks: Checks) -> None:
    """Incident: 416 false alarms. `_disagrees` compared the pick with the paid reader's raw words
    (`read_name`, `read_number`), not with the filed SKU's catalog row. With a SKU row known the row
    is the filed card: a pick that names it agrees, a pick that names another card disagrees."""
    from store.skus import SkuRow

    checks.note("")
    checks.note("MATCH AUDIT SKU: a filed SKU's catalog row, not the raw read, is the card the pick must name")
    # name -> (paid read name, paid read number, SKU row (name, number) or None, free pick, disagrees)
    cases = {
        "lunari": ("Diana, Mount Targon", "079/219", ("Diana, Lunari", "079/219"), _pick("Diana, Lunari", "079/219"), False),
        "teemo": ("Teemo, Scout", "OGN • 197/298", ("Teemo, Scout", "197/298"), _pick("Teemo, Scout", "197/298", "298"), False),
        "pokemon": ("Garganacl ex", "99", ("Garganacl - 084/132", "084/132"), _pick("Garganacl", "84", "132"), False),
        "total_differs": ("Pikachu", "84", ("Pikachu", "084/132"), _pick("Pikachu", "84", "198"), True),
        "total_agrees": ("Pikachu", "84", ("Pikachu", "084/132"), _pick("Pikachu", "84", "132"), False),
        "vex_other": ("Death from Below", "186/219", ("Vex, Apathetic", "150/219"), _pick("Death from Below", "186/219"), True),
        "vex_alt": ("Vex, Mocking (Alternate Art)", "055a/219", ("Vex, Mocking", "055/219"), _pick("Vex, Mocking (Alternate Art)", "055a/219"), True),
        "norow_agree": ("Diana, Lunari", "079/219", None, _pick("Diana, Lunari", "079/219"), False),
        "norow_differ": ("Diana, Mount Targon", "079/219", None, _pick("Diana, Lunari", "079/219"), True),
    }
    with isolated_home():
        keys = {name: fa._shoot(fa.ARTICUNO) for name in cases}
        fa._seed_export()
        fa._sweep(fa._results(list(keys.values()), {k: fa.ARTICUNO for k in keys.values()}))
        with Store().write() as snap:
            for name, (read_name, read_number, row, _p, _b) in cases.items():
                card = snap.inventory.cards[keys[name]]
                card.read_name, card.read_number, card.sku = read_name, read_number, f"sku-{name}"
                if row:
                    snap.skus.entries[f"sku-{name}"] = SkuRow(
                        product_line="x", set_name="x", product_name=row[0], number=row[1], rarity="x", condition="Near Mint",
                        grade=None, printing=None, first_seen=1, last_seen=1, source="harness", raw={})
        code, lines, _paid = _audit([], {keys[n]: c[3] for n, c in cases.items()})
        checks.equal(code, 0, "SKU. `match audit` runs and exits 0")
        for name, case in cases.items():
            checks.equal("disagree" in _line(lines, keys[name]), case[4], f"SKU. {name}: {'disagrees' if case[4] else 'agrees'}")


def check_match_audit_answers(checks: Checks) -> None:
    """An audit row is a question a person can answer: with the free reader's pick or with the filed
    listing. A candidate with no SKU is evidence, and the queue read does not offer it."""
    checks.note("")
    checks.note("MATCH AUDIT ANSWERS: the row takes the pick's listing or the filed one, and serves no choice without a SKU")
    from server import capture_server

    with isolated_home():
        takes, keeps, unlisted, corrects = keys = [fa._shoot(fa.ARTICUNO) for _ in range(4)]
        export = fa._seed_export()  # holds listings for Dunsparce 120, none for Death from Below
        fa._sweep(fa._results(keys, {k: fa.ARTICUNO for k in keys}))
        checks.equal({Store().read().inventory.cards[k].sku for k in keys}, {ARTICUNO_SKU}, "(precondition) all four are filed as the one Articuno listing")
        _audit(["--write"], {takes: fa.DUNSPARCE, keeps: fa.DUNSPARCE, unlisted: DEATH, corrects: fa.DUNSPARCE})

        rows = {f"{row['box']}/{row['index']}": row for row in capture_server.do_queues()["review"]}
        checks.equal(sorted(rows), sorted(keys), "(precondition) the queue read serves all four rows")
        served = {k: rows[k]["candidates"] if k in rows else [] for k in keys}
        checks.ok(all(c.get("sku") for offered in served.values() for c in offered),
                  "1. the queue read serves no candidate without a SKU", repr(served[unlisted]))
        checks.equal([c.get("sku") for c in served[unlisted]], [ARTICUNO_SKU],
                     "2. a pick with no listing offers the filed listing alone")
        stored = Store().read().review.entries.get(unlisted)
        checks.ok(stored is not None and any(c.get("name") == DEATH["name"] and not c.get("sku") for c in stored.candidates),
                  "3. while the stored row keeps the pick's name as evidence")

        def answer(key: str, *, filed: bool):
            row = next((c for c in served[key] if c.get("sku") and (c["sku"] == ARTICUNO_SKU) is filed), None)
            checks.ok(row is not None, f"4. the row offers the {'filed listing' if filed else 'free pick'}", repr(served[key]))
            if row is None:
                return
            box, index = map(int, key.split("/"))
            body = {"sku": row["sku"], "condition": row["condition"], "cid": cid_at(box, index)}
            answers(checks, lambda: capture_server.do_review_answer(box, index, body), "4. and the answer route takes it")
            entry = Store().read().review.entries.get(key)
            checks.equal((Store().read().inventory.cards[key].sku, bool(entry and entry.cleared_by_human)),
                         (row["sku"], True), "4. the card carries the chosen listing and its question is answered")

        answer(takes, filed=False)
        answer(keeps, filed=True)

        # THE SAME ANSWER GIVEN ON INVENTORY, as a correction rather than on the row.
        pick_sku = next((c["sku"] for c in served[corrects] if c.get("sku") != ARTICUNO_SKU), None)
        other_sku = next((r["TCGplayer Id"] for r in tcgcsv.read_export(export).rows
                          if r[tcgcsv.NAME_COLUMN].startswith("Articuno") and r["TCGplayer Id"] != ARTICUNO_SKU), None)
        checks.ok(bool(pick_sku and other_sku), "(precondition) the export holds the pick's listing and a third one, another Articuno")
        box, index = map(int, corrects.split("/"))

        def closed() -> bool:
            entry = Store().read().review.entries.get(corrects)
            return bool(entry and entry.cleared_by_human)

        def correct(body: dict, label: str) -> None:
            answers(checks, lambda: capture_server.do_correct_answer(box, index, {**body, "cid": cid_at(box, index)}), label)

        correct({"sku": other_sku}, "5. the card takes a correction that is not the pick")
        checks.equal(closed(), False, "5. a correction to a listing that is not the pick's leaves the row open")
        sweep.set_aside({corrects: ("shot", "an earlier cause")})
        correct({"sku": pick_sku}, "6. the card takes a correction to the pick")
        checks.equal(closed(), True, "6. filing the card as the free reader's pick closes the audit row")
        checks.ok(corrects not in sweep.aside() and corrects not in sweep.aside_causes(), "6. and drops the card's set-aside mark")
        correct({"undo": True}, "7. the correction is taken back")
        checks.equal(closed(), False, "7. and the audit row is open again")

        def parked_closed():
            entry = Store().read().parked.entries.get(corrects)
            return None if entry is None else entry.cleared_by_human

        _park(corrects)
        correct({"sku": ARTICUNO_SKU}, "8. a parked audit row's card takes a correction that is not the pick")
        checks.equal(parked_closed(), False, "8. and the row stays open in Parked")
        correct({"sku": pick_sku}, "9. the card then takes a correction to the pick")
        checks.equal(parked_closed(), True, "9. which closes the parked row")


CHECKS = (check_match_audit, check_match_audit_edges, check_match_audit_sku, check_match_audit_entry_outlives_join,
          check_match_audit_answers)
