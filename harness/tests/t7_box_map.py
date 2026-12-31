"""T7's box map cases (D262, D264, D294): a section moves whole, and nothing it owns is lost.

Protects: Moving a section moves it whole and loses nothing it owns.
Governs: D145, D262, D264, D294

A SIBLING OF `t7_store_and_seams.py`, NOT A NEW HARNESS TEST. `t7_store_and_seams.run()` calls
every `check_*` here, so T7's verdict carries them and the harness still has ten tests. They
live in their own file because they share one fixture (a box of named sections). The other
groups live in `harness/tests/t7/`.

Every case below was observed FAILING before its fix was kept.
"""
from __future__ import annotations

import itertools
import json
import os
import random
import re
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from unittest import mock

from harness.tests.t7_store_and_seams import (
    Checks,
    QuietHandler,
    Store,
    capture_payload,
    capture_server,
    back_of,
    error_code,
    fake_cid,
    isolated_home,
    join,
    master,
    refusal,
    resolve,
    seam_run,
)
from harness.tests.t7.common import _as_http, answers, cid_at, command
from harness.tests.t7_store_and_seams import request as http_request


def check_box_map_safety(checks: Checks) -> None:
    """Slice 0 (D262, D264): a move keeps a paid answer and a price.

    1. A card with a live paid reading could move. The batch then writes onto the tombstone
       and the moved card stays unidentified, with the money spent.
    2. A moved card fell off its run. `realign` looked only in the run's own boxes, so the
       card read as `departed` and lost its row on Pricing (D145 measured 99 such cards).
    3. A card could move only once. The second tombstone took the first one's
       `moved:<name>`, and `cards_cid` is UNIQUE, so the commit failed.
    """
    checks.note("")
    checks.note("BOX MAP SLICE 0 — the move guard, the join follow, the second move (D262)")
    from store import submissions as claims

    cards = [
        (5, 1, "Dunsparce", "120/159", None),
        (5, 2, "Dunsparce", "120/159", "reverse_holo"),
        (5, 3, "Articuno", "161/159", "holo"),
    ]
    with isolated_home():
        run, _ = seam_run(checks, cards, join=False)
        with Store().write() as snapshot:
            for box, index, name, number, finish in cards:
                snapshot.inventory.record_identification(
                    master.position_key(box, index),
                    name=name, number=number, printed_total="159",
                    confidence="high", detected_finish=finish, run=run.name,
                )
            snapshot.submissions.entries["r-live"] = claims.Submission(
                receipt="r-live", pid=os.getpid(), started_at=master.now(),
                keys=["5/3"], state=claims.STATE_LIVE,
            )

        refusal(
            checks,
            lambda: capture_server.do_move_cards(5, {"cid": [cid_at(5, 3)], "to_box": 7, **back_of(7), "indices": [3]}),
            "card_being_read",
            "a card with a live paid reading does not move (D262, D174)",
        )
        checks.ok(
            Store().read().inventory.cards["5/3"].state != master.MOVED,
            "and nothing moved: the card is still where the paid answer will land",
        )

        capture_server.do_move_cards(5, {"cid": [cid_at(5, 2)], "to_box": 7, **back_of(7), "indices": [2]})
        loaded = resolve.load(run, {"pokemon": run.path("export.csv")})
        where = sorted(
            (p.box, p.index) for match in loaded.matches.values() for p in match.positions
        )
        checks.ok(
            (7, 1) in where and (5, 2) not in where,
            "the join follows the moved card to its new box, and it keeps its row (D262)",
            f"positions {where}",
        )

        # The second move of one card commits: its second tombstone has its own name.
        try:
            capture_server.do_move_cards(7, {"cid": [cid_at(7, 1)], "to_box": 8, **back_of(8), "indices": [1]})
            twice = True
        except Exception as caught:  # noqa: BLE001 — the failure is the assertion
            twice = f"{type(caught).__name__}: {caught}"
        checks.ok(twice is True, "a card that moved once can move again", str(twice))
        follow = getattr(resolve, "follow_moved", None)
        chain = follow(Store().read().inventory, "5/2")[0] if follow else None
        checks.equal(chain, "8/1", "and a link of two hops is followed to the card")

        # The follow is checked by NAME. A link whose card has another name is refused and
        # named, never joined.
        with Store().write() as snapshot:
            snapshot.inventory.cards["5/2"].cid = f"{master.MOVED_CID_PREFIX}{'0' * 64}"
        _, moved, departed, _ = resolve.realign(
            {"cards": {"5/2": {"box": 5, "index": 2}}}, Store().read().inventory
        )
        checks.ok(
            moved == {} and departed == ["5/2"],
            "a move link whose card has another name is refused and named, not followed",
            f"moved {moved}, departed {departed}",
        )


def check_run_follows_cards_out_of_deleted_box(checks: Checks) -> None:
    """A run follows its cards by name out of a box that was merged away, deleted and reused.

    The owner's case: box 5's cards moved to another box, box 5 was deleted, and its number
    went to a new drawer. The run still names box 5, and every join refused it, so the moved
    cards sat off the price list. A card deleted WITH the box is named, never dropped.
    """
    checks.note("")
    checks.note("A RUN FOLLOWS ITS CARDS OUT OF A DELETED, REUSED BOX (D262, amended)")
    cards = [
        (5, 1, "Dunsparce", "120/159", "holo"),
        (5, 2, "Dunsparce", "120/159", "reverse_holo"),
        (5, 3, "Articuno", "161/159", "holo"),
    ]
    from server import pipeline_routes

    with isolated_home():
        run, _ = seam_run(checks, cards, join=False)
        with Store().write() as snapshot:
            for box, index, name, number, finish in cards:
                snapshot.inventory.record_identification(
                    master.position_key(box, index),
                    name=name, number=number, printed_total="159",
                    confidence="high", detected_finish=finish, run=run.name,
                )
        # A real run carries each photograph's digest, which is what it is followed by.
        from store import photos

        inventory = Store().read().inventory
        written = run.read_identifications()
        for key, record in written["cards"].items():
            record["photo_sha256"] = photos.digest_of(inventory.cards[key].cid)
        run.write_identifications(written)
        # JOINED BEFORE ANYTHING MOVES, so `pricing.json` holds the old drawer's positions: the
        # stale table every later screen has to re-address.
        command(checks, "join", str(run.directory), "--export", str(run.path("export.csv")))
        # A run started since D145 records its drawer's true index; it names box 5, not box 7.
        from cli import runs as run_files

        run = run_files.open_run(run.directory)  # the join just wrote its manifest
        run.set(scope={"box": 5, "whole_box": False, "cards": 3, "bid": inventory.box(5).bid})
        capture_server.do_move_cards(5, {"cid": [cid_at(5, 1), cid_at(5, 2)], "to_box": 7, **back_of(7), "indices": [1, 2]})
        deleted = capture_server.do_delete_box(5)
        checks.equal(
            deleted["stranded_runs"], [],
            "the delete does not warn about a run that follows its cards, only about one that cannot",
        )
        capture_server.do_create_box({"box": 5, "name": "New five"})
        capture_server.do_capture(capture_payload(5))
        capture_server.do_capture(capture_payload(5))
        with Store().write() as snapshot:
            for index in (1, 2):
                snapshot.inventory.record_identification(
                    master.position_key(5, index), name="Foreign", number="1/1",
                    printed_total="1", confidence="high", detected_finish=None,
                    run="t7-other-run",
                )

        # The owner's case: a moved, unsold card whose photograph file is gone is still its
        # card, found by its frozen id and not by a file.
        gone = Store().read().inventory.cards["7/2"].cid
        existed = photos.find(gone, 7, 2)
        checks.ok(existed is not None, "the moved card's photograph file is on disk to begin with")
        for path in (photos.path(gone), photos.legacy_path(7, 2)):
            if path.is_file():
                path.unlink()
        checks.ok(photos.find(gone, 7, 2) is None, "and then it is deleted")
        loaded = resolve.load(run, {"pokemon": run.path("export.csv")})
        where = sorted(
            (p.box, p.index) for match in loaded.matches.values() for p in match.positions
        )
        checks.ok(
            (7, 2) in where and all(box == 7 for box, _ in where),
            "the moved cards keep their rows, at the box they are in now, though box 5's "
            "number belongs to a new drawer",
            f"positions {where}",
        )
        checks.ok(
            not any(box == 5 for box, _ in where),
            "and the new box 5's cards are adopted by nobody",
            f"positions {where}",
        )
        import csv

        # THE SCREENS FIRST, BEFORE THE SEND SPENDS THE COPIES.
        checks.ok(
            pipeline_routes._follows_its_cards(run.directory, Store().read()),
            "and the worklist keeps the run out of the unreachable list",
        )
        worklist = pipeline_routes.do_pipeline_worklist([run.name])
        said = next(row for row in worklist["roster"] if row["run"] == run.name)
        checks.equal(
            (said.get("box_former"), said.get("followed")), (True, True),
            "its worklist row says the box is gone and the run still follows its cards",
        )
        single = pipeline_routes.do_pipeline_run(run.name)
        checks.equal(
            (single.get("box_former"), single.get("followed")), (True, True), "and so does the run's own answer",
        )
        owed = sum(int(row.get("add_to_quantity") or 0) for row in worklist["skus"])
        checks.ok(
            owed >= 1
            and all(p["box"] == 7 for row in worklist["skus"] for p in row.get("positions") or []),
            "the worklist counts the moved copies at their new box, and none at the reused one",
            f"add_to_quantity {owed}",
        )
        said = command(checks, "emit", str(run.directory), "--export", str(run.path("export.csv")))
        sent = run.path("import.csv")
        rows = list(csv.DictReader(sent.open(encoding="utf-8"))) if sent.is_file() else []
        checks.ok(
            sum(int(row.get("Add to Quantity") or 0) for row in rows) == owed,
            "and the send writes exactly the copies the worklist counted",
            f"{len(rows)} row(s); {said[-200:]}",
        )
        checks.ok(
            "5/3" in loaded.departed,
            "the card deleted with the box is named as departed, not dropped silently",
            f"departed {loaded.departed}",
        )


def check_unfollowable_run_promises_nothing(checks: Checks) -> None:
    """A run that cannot follow its cards adds no copies to the worklist and is named instead.

    The records carry no photograph digest, so nothing ties them to the cards now in box 7.
    Pricing must not count those copies as ready while the send leaves them out: the run is
    skipped by name and listed under `unreachable.reallocated` with its card count.
    """
    checks.note("")
    checks.note("A RUN THAT CANNOT FOLLOW ITS CARDS PROMISES NO COPIES")
    from server import pipeline_routes

    cards = [(5, 1, "Dunsparce", "120/159", "holo"), (5, 2, "Dunsparce", "120/159", "reverse_holo")]
    with isolated_home():
        run, _ = seam_run(checks, cards, join=False)
        with Store().write() as snapshot:
            for box, index, name, number, finish in cards:
                snapshot.inventory.record_identification(
                    master.position_key(box, index),
                    name=name, number=number, printed_total="159",
                    confidence="high", detected_finish=finish, run=run.name,
                )
        command(checks, "join", str(run.directory), "--export", str(run.path("export.csv")))
        from cli import runs as run_files

        # An older run: it names its drawer by number only, with no true index recorded.
        run_files.open_run(run.directory).set(scope={"box": 5, "whole_box": False, "cards": 2})
        capture_server.do_move_cards(5, {"cid": [cid_at(5, 1), cid_at(5, 2)], "to_box": 7, **back_of(7), "indices": [1, 2]})
        capture_server.do_delete_box(5)
        capture_server.do_create_box({"box": 5, "name": "New five"})
        capture_server.do_capture(capture_payload(5))
        with Store().write() as snapshot:
            snapshot.inventory.record_identification(
                master.position_key(5, 1), name="Foreign", number="1/1", printed_total="1",
                confidence="high", detected_finish=None, run="t7-other-run",
            )
        worklist = pipeline_routes.do_pipeline_worklist([run.name])
        single = pipeline_routes.do_pipeline_run(run.name)
        checks.equal(
            (single.get("box_former"), single.get("followed") is True), (True, False),
            "a run that cannot follow its cards is not said to follow them",
        )
        checks.equal(
            [row for row in worklist["skus"] if row.get("add_to_quantity")], [],
            "no copy of the unfollowable run is counted as ready to send",
        )
        checks.equal(
            [skipped["code"] for skipped in worklist["skipped"]], ["box_reallocated"],
            "the run is skipped by name",
        )
        named = {row["run"]: row["cards"] for row in worklist["unreachable"]["reallocated"]}
        checks.ok(
            named.get(run.name, 0) >= 1,
            "and the screen's excluded line counts the cards it holds back",
            f"unreachable {worklist['unreachable']}",
        )


def _drawn(body: dict) -> dict:
    """A Map drop as the Map sends it: with the destination's `layout_token` as it stands now
    (`docs/specs/subbox-capture.md` 1.6). A body that names its own token keeps it."""
    to_box = body.get("to_box")
    if to_box is None or "layout_token" in body:
        return body
    return dict(body, layout_token=Store().read().inventory.layout_token(int(to_box)))


def _with_range_cids(box: int, body: dict) -> dict:
    """A Map range drag names the cid of each card it moves, in the order given, and its gap as
    `{index, cid}` in the destination box (`do_move_range`'s `cid` and `before_card`). A body that
    names its own cids keeps them; a bare gap index is read as the Map would send it."""
    out = dict(body)
    indices = body.get("indices")
    if isinstance(indices, list) and "cid" not in body:
        out["cid"] = [cid_at(box, int(at)) for at in indices]
    gap = body.get("before_card")
    if gap is not None and not isinstance(gap, dict):
        to_box = int(body.get("to_box", box))
        out["before_card"] = {"index": int(gap), "cid": cid_at(to_box, int(gap))}
    return out


def _drag_range(box: int, body: dict) -> dict:
    return capture_server.do_move_range(box, _with_range_cids(box, _drawn(body)))


def _with_section_cids(box: int, body: dict) -> dict:
    """A Map drag names the cid of every on-hand card in the sections it moves, in the order they
    stand (`do_move_sections`' `cid`). A body that names its own list keeps it, and a body with no
    `first` is left for the route to refuse."""
    if "cid" in body or body.get("first") is None:
        return body
    inventory = Store().read().inventory
    sections = inventory.layout_of(box)
    first = int(body["first"])
    last = int(body.get("last", first))
    slots = [at for j in range(first, last + 1) if 1 <= j <= len(sections) for at in sections[j - 1]["slots"]]
    return dict(body, cid=[cid_at(box, at) for at in slots if inventory._on_hand(box, at)])


def _drag_sections(box: int, body: dict) -> dict:
    return capture_server.do_move_sections(box, _with_section_cids(box, _drawn(body)))


def _digests(boxes: List[int]) -> dict:
    """The Confirm gate's own freshness snapshot: `_layout_digest`, ONLY LAYOUT (the owner's
    ruling, 2026-09-27), not `layout_token` alone (the strict review's first finding,
    2026-09-27 — a card arriving or leaving a section changes no divider, so a token-only
    check cannot see it) and not `_box_digest` either (the re-review's finding, 2026-09-28 —
    every field of every record is too much: a note or a photo edit changes nothing a layout
    move reads, and refusing the draft over it was the defect)."""
    inv = Store().read().inventory
    return {str(b): capture_server._layout_digest(inv, b) for b in boxes}


def _shelf() -> None:
    """Two boxes of named sections, in whatever isolated home is current.

    Origins: Commons (3 cards), Uncommons (4), Rares (2). Mixed: Singles (2), Promos (2).
    Every card is named `<box letter><n>` so a walk reads as a string.
    """
    capture_server.do_create_box({"box": 1, "name": "Origins"})
    capture_server.do_create_box({"box": 2, "name": "Mixed"})
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for box, letter, count in ((1, "o", 9), (2, "m", 4)):
            for index in range(1, count + 1):
                card = master.Card(box=box, index=index, cid=fake_cid(f"shelf-{box}-{index}"))
                inv.record_capture(card)
                inv.cards[master.position_key(box, index)].name = f"{letter}{index}"
        inv.set_sections(1, [1, 4, 8])
        inv.set_section_names(1, {1: "Commons", 2: "Uncommons", 3: "Rares"})
        inv.set_sections(2, [1, 3])
        inv.set_section_names(2, {1: "Singles", 2: "Promos"})


def _walk(box: int) -> List[str]:
    """The box's on-hand cards by name, in the order they stand."""
    inv = Store().read().inventory
    return [
        card.name for _, _, card in inv.records_in(box)
        if card.state not in master.TERMINAL_STATES
    ]


def _sections(box: int) -> List[Tuple[Optional[str], int]]:
    """`(name, count)` per section, as `GET /boxes` draws them."""
    row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == box)
    return [(d["name"], d["count"]) for d in row["sections_detail"]]


def _label(box: int, name: str) -> str:
    inv = Store().read().inventory
    for _, _key, card in inv.records_in(box):
        if card.name == name and card.state not in master.TERMINAL_STATES:
            return join.said_place(inv, card.box, card.index)
    return "missing"


def _one_line_per_box(checks: Checks, lines: List[str], numbers: dict) -> None:
    """The receipt says which section numbers changed on ONE line per box: the box's name, then
    the old and the new numbers. `numbers` maps each box that renumbered to those numbers."""
    said = {
        title: [set(re.findall(r"\d+", line)) for line in lines if title in line]
        for title in numbers
    }
    checks.ok(
        len(lines) == len(numbers)
        and all(said[title] == [wanted] for title, wanted in numbers.items())
        and not any("moves from Section" in line for line in lines),
        "one line per box says which section numbers changed, old to new",
        str(lines),
    )


def check_section_moves(checks: Checks) -> None:
    """The box map's write (D264, D294): a section moves whole, before any section.

    Each case below was red before `do_move_sections` existed (the route answered nothing),
    and the placement cases were red again against a first draft that appended at the back.
    """
    checks.note("")
    checks.note("BOX MAP — section moves, placement, reorder, merge, split, undo (D264, D294)")

    with isolated_home():
        _shelf()
        before_digests = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        body = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2, "before": 2})
        checks.equal(
            _walk(2), ["m1", "m2", "o4", "o5", "o6", "o7", "m3", "m4"],
            "a section lands at the chosen gap, in order: between Singles and Promos",
        )
        checks.equal(
            _sections(2), [("Singles", 2), ("Uncommons", 4), ("Promos", 2)],
            "the destination gains the divider WITH its name, and Promos becomes Section 3",
        )
        checks.equal(
            _sections(1), [("Commons", 3), ("Rares", 2)],
            "the source loses the divider, and the other names stay",
        )
        checks.equal(
            (_label(2, "o4"), _label(2, "m3"), _label(1, "o8")),
            ("Mixed, Section 2, Card 1", "Mixed, Section 3, Card 1", "Origins, Section 2, Card 1"),
            "every label counts in the box's new order: the one label formula, fed orders",
        )
        receipt = body["receipt"]
        checks.ok(
            receipt["heading"] == "Move 4 cards from Origins to Mixed."
            and "find the divider Uncommons. Its first card is o4. Its last card is o7." in receipt["steps"][0]
            and "find the divider Promos. Put them just on the far side of it" in receipt["steps"][2],
            "the receipt is the physical instruction, landmarks by name, in the owner's orientation",
            str(receipt),
        )
        _one_line_per_box(checks, receipt["renumbered"], {"Origins": {"3", "2"}, "Mixed": {"2", "3"}})

        capture_server.do_undo_section_move({"move": body["move"]})
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before_digests,
            "undo restores both boxes EXACTLY: every card record and both box records",
        )
        again = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2, "before": 1})
        checks.equal(
            _walk(2)[:4], ["o4", "o5", "o6", "o7"],
            "the same section can move again after an undo, and in front of section 1",
        )
        capture_server.do_put_box(2, {"name": "Mixed Singles"})
        refusal(
            checks, lambda: capture_server.do_undo_section_move({"move": again["move"]}),
            "box_changed_since", "undo refuses once either box has changed since the move",
        )

    # A DRAFT'S RECEIPT IS NET: two moves out of Origins and into Mixed still give one line a box,
    # from the numbers before the Confirm to the numbers after it.
    with isolated_home():
        _shelf()
        saved = capture_server.do_move_sections_batch({
            "digests": _digests([1, 2]),
            "moves": [
                {"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 1},
                {"box": 1, "first": 1, "last": 1, "to_box": 2, "before": 1},
            ],
        })
        checks.equal(
            _sections(2), [("Commons", 3), ("Uncommons", 4), ("Singles", 2), ("Promos", 2)],
            "control: both moves landed in front of Mixed's own sections",
        )
        _one_line_per_box(
            checks, saved["receipt"]["renumbered"],
            {"Origins": {"3", "1"}, "Mixed": {"1", "2", "3", "4"}},
        )

    # A SAVED WRITE ANSWERS AS SAVED, whatever the read of the boxes after it does.
    with isolated_home():
        _shelf()
        no_read = mock.patch.object(capture_server, "_box_rows", side_effect=OSError("no read"))
        with no_read:
            saved = answers(
                checks,
                lambda: capture_server.do_move_sections_batch({
                    "digests": _digests([1, 2]),
                    "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
                }),
                "a Confirm whose read after the save fails still answers",
            )
        if saved is not None:
            checks.equal((saved["boxes"], _walk(2)[2]), ([], "o4"), "as saved, with no box rows")
            with mock.patch.object(capture_server, "_box_rows", side_effect=OSError("no read")):
                back = answers(
                    checks, lambda: capture_server.do_undo_section_move({"move": saved["move"]}),
                    "an Undo whose read after the save fails still answers",
                )
            checks.equal(
                back and (back["undone"], back["boxes"]), (True, []), "as undone, with no box rows"
            )

    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 3, "last": 3, "to_box": 1, "before": 1})
        checks.equal(
            _walk(1), ["o8", "o9", "o1", "o2", "o3", "o4", "o5", "o6", "o7"],
            "a reorder in one box moves the section to the front, and no card changes key",
        )
        checks.equal(
            _sections(1), [("Rares", 2), ("Commons", 3), ("Uncommons", 4)],
            "and every divider and name travels with its section",
        )
        inv = Store().read().inventory
        checks.equal(
            [card.index for _, _, card in inv.records_in(1)], [8, 9, 1, 2, 3, 4, 5, 6, 7],
            "the stored index never moves (D10, D58): only the order does (D294)",
        )
        status, row = capture_server.do_capture(capture_payload(1))
        checks.ok(
            _walk(1)[-1] is None and _sections(1)[-1] == ("Uncommons", 5),
            "the next capture still lands at the near end, in the last section",
            str(_sections(1)),
        )

    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 1, "last": 1, "to_box": 2})
        checks.equal(
            _sections(1), [("Uncommons", 4), ("Rares", 2)],
            "moving section 1 re-anchors the next divider at the front, name and all",
        )
        checks.equal(
            _sections(2), [("Singles", 2), ("Promos", 2), ("Commons", 3)],
            "and with no gap named, the section lands at the near end",
        )

    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 1, "last": 3, "to_box": 2})
        checks.equal(
            _sections(2),
            [("Singles", 2), ("Promos", 2), ("Commons", 3), ("Uncommons", 4), ("Rares", 2)],
            "a merge moves every section, in order, dividers and names carried",
        )
        checks.equal(_walk(1), [], "and the merged box is left empty")

    with isolated_home():
        _shelf()
        body = _drag_sections(1, {"first": 2, "last": 3, "new_box": True})
        checks.equal(
            (_sections(1), _sections(body["created"])),
            ([("Commons", 3)], [("Uncommons", 4), ("Rares", 2)]),
            "a split moves the sections from one to the last into a new box",
        )
        checks.equal(
            Store().read().inventory.box(body["created"]).name, "Box 3",
            "and a new box gets its stored default name",
        )
        capture_server.do_undo_section_move({"move": body["move"]})
        checks.ok(
            Store().read().inventory.box(body["created"]) is None,
            "undoing a split removes the box it made",
        )

    with isolated_home():
        _shelf()
        refusal(
            checks,
            lambda: _drag_sections(1, {"first": 2, "to_box": 3, "cid": []}),
            "section_changed", "a stale aim refuses, and nothing moves",
        )
        from store import submissions as claims

        with Store().write() as snapshot:
            snapshot.submissions.entries["r"] = claims.Submission(
                receipt="r", pid=os.getpid(), started_at=master.now(),
                keys=["1/6"], state=claims.STATE_LIVE,
            )
        capture_server.do_create_box({"box": 3, "name": "Spare"})
        refusal(
            checks, lambda: _drag_sections(1, {"first": 2, "to_box": 3}),
            "card_being_read", "a section holding a card with a live paid reading refuses",
        )
        checks.equal(
            _walk(1), [f"o{i}" for i in range(1, 10)],
            "and a refusal part way through writes nothing: the cards before it did not move",
        )

    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 3, "last": 3, "to_box": 1, "before": 1})
        capture_server.do_remove_card(1, 2, {"cid": cid_at(1, 2)})
        checks.equal(
            _walk(1), ["o8", "o9", "o1", "o3", "o4", "o5", "o6", "o7"],
            "a mid-box delete in a box with an order keeps every other card in its place",
        )



def _keys(box: int) -> dict:
    """`index -> order key` for every record in the box."""
    inv = Store().read().inventory
    return {card.index: card.order for _, _, card in inv.records_in(box)}


def _changed(before: dict, after: dict) -> List[int]:
    return sorted(i for i in after if i in before and before[i] != after[i])


def check_order_key_migration(checks: Checks) -> None:
    """Schema 13 (D294, "A key on each card"): every card gets the key its index already is.

    Red before `_add_card_order` existed: the column was missing and every payload had no key.
    """
    import sqlite3

    from store import db, files

    checks.note("")
    checks.note("BOX MAP — the order key migration, schema 12 to 13 (D294)")
    with isolated_home():
        _shelf()
        labels_before = [_label(1, f"o{i}") for i in range(1, 10)]
        directory = files.inventory_dir()
        conn = sqlite3.connect(str(db.path(directory)))
        conn.execute("ALTER TABLE cards DROP COLUMN ord")
        conn.execute("UPDATE cards SET payload = json_remove(payload, '$.order')")
        conn.execute("UPDATE meta SET value = '12' WHERE key = 'schema'")
        conn.commit()
        conn.close()

        inv = Store().read().inventory
        checks.equal(
            {card.index: card.order for _, _, card in inv.records_in(1)},
            {i: float(i) for i in range(1, 10)},
            "every card's key is its index after the upgrade: today's order, unchanged",
        )
        conn = sqlite3.connect(str(db.path(directory)))
        column = conn.execute("SELECT count(*) FROM cards WHERE ord = idx").fetchone()[0]
        stamp = conn.execute("SELECT value FROM meta WHERE key = 'schema'").fetchone()[0]
        conn.close()
        checks.equal((column, stamp), (13, str(db.SCHEMA_VERSION)), "the column is filled too, and the file is stamped current")
        checks.equal(
            [_label(1, f"o{i}") for i in range(1, 10)], labels_before,
            "no label moves: D58's counted numbers are exactly what they were",
        )

        # IDEMPOTENT: a key a card already has is kept when the step runs again.
        _drag_sections(1, {"first": 3, "to_box": 1, "before": 1})
        placed = _keys(1)
        conn = sqlite3.connect(str(db.path(directory)))
        conn.execute("UPDATE meta SET value = '12' WHERE key = 'schema'")
        conn.commit()
        conn.close()
        checks.equal(_keys(1), placed, "a second upgrade keeps every key a card already has")


def check_per_card_order(checks: Checks) -> None:
    """Each kind of move writes the key of each moved card, and no other card (D294)."""
    checks.note("")
    checks.note("BOX MAP — per-card order keys after each kind of move (D294)")

    with isolated_home():
        _shelf()
        src, dst = _keys(1), _keys(2)
        _drag_sections(1, {"first": 2, "to_box": 2, "before": 2})
        after_dst = _keys(2)
        checks.equal(_changed(dst, after_dst), [], "a section move into a box writes no card already there")
        checks.equal(_keys(1), src, "and no key in the box it left: the tombstones keep theirs")
        arrived = sorted(i for i in after_dst if i not in dst)
        keys = [after_dst[i] for i in arrived]
        checks.ok(
            len(arrived) == 4 and all(dst[2] < k < dst[3] for k in keys) and keys == sorted(keys),
            "the four cards that arrived take keys between Singles' last card and Promos' first, in order",
            str(after_dst),
        )

    with isolated_home():
        _shelf()
        before = _keys(1)
        _drag_sections(1, {"first": 3, "to_box": 1, "before": 2})
        checks.equal(
            _changed(before, _keys(1)), [8, 9],
            "a reorder writes the keys of the moved section's cards and of no other card",
        )
        checks.equal(
            _walk(1), ["o1", "o2", "o3", "o8", "o9", "o4", "o5", "o6", "o7"],
            "and the walk reads them where they were put",
        )

    with isolated_home():
        _shelf()
        dst = _keys(2)
        _drag_sections(1, {"first": 1, "last": 3, "to_box": 2})
        checks.equal(_changed(dst, _keys(2)), [], "a merge writes no card the destination already held")
        body = None

    with isolated_home():
        _shelf()
        body = _drag_sections(1, {"first": 2, "last": 3, "new_box": True})
        keys = _keys(body["created"])
        checks.equal(
            sorted(keys.values()), [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
            "a split into a new box gives its cards whole-number keys from 1",
        )


def check_card_moves(checks: Checks) -> None:
    """The next slice (owner, 2026-09-25): one card or a range, before any card or at any
    section's end, in the same one write, with the same receipt and the same undo.

    Red before `do_move_range` existed: the route answered nothing.
    """
    checks.note("")
    checks.note("BOX MAP — single cards and ranges (D264, the next slice)")

    with isolated_home():
        _shelf()
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        dst = _keys(2)
        body = _drag_range(
            1, {"indices": [5, 6], "to_box": 2, "before_card": 2}
        )
        checks.equal(
            _walk(2), ["m1", "o5", "o6", "m2", "m3", "m4"],
            "a range lands in front of the card named, in order",
        )
        checks.equal(_changed(dst, _keys(2)), [], "and no card already in that box is written")
        checks.equal(
            _sections(2), [("Singles", 4), ("Promos", 2)],
            "the range joins that card's section, and no divider moves",
        )
        checks.equal(_sections(1), [("Commons", 3), ("Uncommons", 2), ("Rares", 2)], "and the source keeps its dividers")
        checks.ok(
            body["receipt"]["heading"] == "Move 2 cards from Origins to Mixed."
            and "find m2. Put them just on the far side of it" in body["receipt"]["steps"][2],
            "the receipt is the physical instruction",
            str(body["receipt"]),
        )
        capture_server.do_undo_section_move({"move": body["move"]})
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}, before,
            "undo puts a card move back exactly",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [9], "to_box": 1, "before_card": 1})
        checks.equal(_walk(1)[0], "o9", "one card moves to the far back of its own box")
        checks.equal(
            _sections(1), [("Commons", 4), ("Uncommons", 4), ("Rares", 1)],
            "and it joins section 1: the front divider moves with it",
        )
        _drag_range(1, {"indices": [2], "to_box": 1, "before_card": 4})
        checks.equal(
            _walk(1), ["o9", "o1", "o3", "o2", "o4", "o5", "o6", "o7", "o8"],
            "in front of the first card of a section, the card joins THAT section",
        )
        checks.equal(
            [n for n, _ in _sections(1)], ["Commons", "Uncommons", "Rares"],
            "and every section keeps its name",
        )
        checks.equal(_sections(1)[1], ("Uncommons", 5), "the card counts in Uncommons now")

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [1, 2], "to_box": 2, "section_end": 1})
        checks.equal(
            _walk(2), ["m1", "m2", "o1", "o2", "m3", "m4"],
            "a range dropped at a section's end lands after its last card, before the next divider",
        )
        refusal(
            checks,
            lambda: _drag_range(
                1, {"indices": [3], "to_box": 1, "section_end": 3, "cid": ["stale-cid"]},
            ),
            "card_changed", "a stale aim refuses a card move",
        )

    with isolated_home():
        _shelf()
        # Each press halves the same gap, in front of card 2, until it is too narrow.
        for n in range(30):
            _drag_range(1, {"indices": [8 + n % 2], "to_box": 1, "before_card": 2})
        checks.equal(
            _walk(1), ["o1", "o8", "o9", "o2", "o3", "o4", "o5", "o6", "o7"],
            "one gap split thirty times still orders the box: a re-space keeps every card in place",
        )
        checks.ok(
            bool(Store().named_events("box_respaced")),
            "and the re-space is on the record, the one write that touches cards it did not move",
        )


def check_delete_after_placement(checks: Checks) -> None:
    """R3 review, item 1 and item 5: a mid-box delete writes no key, and keeps move links.

    Red before the fix: the delete slid a key that equalled its index and left a placed key
    alone, so the two groups crossed (repro A), or two cards took one key (repro B). And a
    tombstone's `moved_to` kept naming the old index after the destination slid (item 5).
    """
    checks.note("")
    checks.note("BOX MAP R3 — a mid-box delete after a placement (D294, D10 ruling 1)")

    def distinct(box: int) -> bool:
        keys = [k for k in _keys(box).values()]
        return len(keys) == len(set(keys))

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [2], "to_box": 2, "before_card": 3})
        checks.equal(_walk(2), ["m1", "m2", "o2", "m3", "m4"], "repro A: o2 stands in front of m3")
        capture_server.do_remove_card(2, 1, {"cid": cid_at(2, 1)})
        checks.equal(
            _walk(2), ["m2", "o2", "m3", "m4"],
            "repro A: after deleting m1, o2 still stands in front of m3",
        )
        checks.ok(distinct(2), "and no two cards share a key", str(_keys(2)))
        chain, why = resolve.follow_moved(Store().read().inventory, "1/2")
        checks.equal(
            (chain, why), ("2/4", None),
            "item 5: the move link follows the card after the destination slid (o2 is at 2/4 now)",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [5, 6], "to_box": 2, "section_end": 2})
        _drag_range(2, {"indices": [3], "to_box": 2, "before_card": 1})
        before = _walk(2)
        capture_server.do_remove_card(2, 2, {"cid": cid_at(2, 2)})
        checks.equal(
            _walk(2), [name for name in before if name != "m2"],
            "repro B: a delete after two placements keeps every other card in its place",
        )
        checks.ok(distinct(2), "repro B: and no two cards share a key", str(_keys(2)))
        labels = [_label(2, name) for name in _walk(2)]
        checks.ok(len(labels) == len(set(labels)), "and no two cards read one label", str(labels))


def check_undo_keeps_paid_answers(checks: Checks) -> None:
    """R3 review, item 2: undo is refused while a live paid reading holds a key it removes.

    Red before the fix: the undo checked only the two boxes' hashes, deleted the transplant
    the claim holds, and the paid answer would land on the tombstone's card.
    """
    from store import submissions as claims

    checks.note("")
    checks.note("BOX MAP R3 — undo and a live paid reading (D174, D262)")
    with isolated_home():
        _shelf()
        body = _drag_sections(1, {"first": 2, "to_box": 2})
        arrived = sorted(i for i in _keys(2) if i > 4)
        with Store().write() as snapshot:
            snapshot.submissions.entries["r-undo"] = claims.Submission(
                receipt="r-undo", pid=os.getpid(), started_at=master.now(),
                keys=[master.position_key(2, arrived[0])], state=claims.STATE_LIVE,
            )
        refusal(
            checks, lambda: capture_server.do_undo_section_move({"move": body["move"]}),
            "card_being_read",
            "undo refuses while a paid reading holds a card it would take away",
        )
        checks.equal(
            len([i for i in _keys(2) if i > 4]), 4,
            "and nothing was undone: the four cards are still there",
        )

    # ONE CARD'S MOVE UNDONE IS THE SAME ACT: it takes the card off its new key (D262).
    with isolated_home():
        _shelf()
        cid = cid_at(1, 2)
        capture_server.do_move_card(1, 2, {"cid": cid, "to_box": 2, **back_of(2)})
        moved = next(k for k, c in Store().read().inventory.cards.items() if c.cid == cid and c.state != master.MOVED)
        with Store().write() as snapshot:
            snapshot.submissions.entries["r-one"] = claims.Submission(
                receipt="r-one", pid=os.getpid(), started_at=master.now(),
                keys=[moved], state=claims.STATE_LIVE,
            )
        refusal(
            checks, lambda: capture_server.do_move_card(1, 2, {"undo": True, "cid": cid}),
            "card_being_read",
            "the undo of one card's move refuses while a paid reading holds that card",
        )
        checks.equal(
            getattr(Store().read().inventory.cards.get(moved), "cid", None), cid,
            "and the card stays where the paid answer will land",
        )


def check_front_of_box(checks: Checks) -> None:
    """R3 review, item 3: one rule for the front of a box, so a far-back placement reads.

    Red before the fix: `Position` took the front as 1 and `layout_of` as the lowest key, so
    `GET /boxes` raised IndexError (a 500) after a card was placed in front of card 1.
    """
    checks.note("")
    checks.note("BOX MAP R3 — the front of the box after a far-back placement (D294)")

    def reads() -> object:
        try:
            capture_server.do_boxes()
            return True
        except Exception as caught:  # noqa: BLE001 — the failure is the assertion
            return f"{type(caught).__name__}: {caught}"

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [9], "to_box": 1, "before_card": 1})
        _drag_sections(1, {"first": 2, "to_box": 2})
        checks.equal(reads(), True, "a sections move after a far-back placement still reads")
        checks.equal(
            _label(1, "o9"), "Origins, Section 1, Card 1",
            "and the card at the far back is card 1 of section 1",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [9], "to_box": 1, "before_card": 1})
        capture_server.do_put_box(1, {"sections": []})
        checks.equal(reads(), True, "clearing the dividers after a far-back placement still reads")
        checks.equal(
            (_label(1, "o9"), _label(1, "o1")),
            ("Origins, Section 1, Card 1", "Origins, Section 1, Card 2"),
            "and the box is one section, counted from the card at the far back",
        )


def check_card_move_refusals(checks: Checks) -> None:
    """R3 review, items 6 to 9: what a card move refuses, and the empty box it takes."""
    checks.note("")
    checks.note("BOX MAP R3 — card move refusals, and a move into an empty box")
    with isolated_home():
        _shelf()
        refusal(
            checks,
            lambda: _drag_range(1, {"indices": [2], "to_box": 1, "before_card": 3}),
            "before_invalid", "item 6: a card put back in front of its own next card is a no-op, refused",
        )
        refusal(
            checks,
            lambda: _drag_range(1, {"indices": [3], "to_box": 1, "section_end": 1}),
            "before_invalid", "item 6: the last card of a section put at that section's end is refused",
        )
        _drag_range(1, {"indices": [5], "to_box": 2, "section_end": 2})
        refusal(
            checks,
            lambda: _drag_range(1, {"indices": [6], "to_box": 1, "before_card": 5}),
            "before_invalid", "item 7: a tombstone is not a card to put anything in front of",
        )
        refusal(
            checks,
            lambda: _drag_range(1, {"indices": [2], "to_box": 9, "section_end": 1}),
            "box_not_found", "item 8: a box that does not exist is refused, never made",
        )
        refusal(
            checks,
            lambda: _drag_sections(1, {"first": 2, "to_box": 9}),
            "box_not_found", "item 8: and a section move to it is refused too",
        )
        checks.ok(Store().read().inventory.box(9) is None, "and no box 9 was made")
        capture_server.do_create_box({"box": 3, "name": "Empty"})
        _drag_range(1, {"indices": [2], "to_box": 3})
        checks.equal(_walk(3), ["o2"], "item 9: a card moves into an empty box")
        # NO AUTO DEFAULT (D300): a box that holds a card has more than
        # one place, so a drag that names no gap into it is refused and moves nothing.
        walks = (_walk(1), _walk(2))
        refusal(
            checks,
            lambda: _drag_range(1, {"indices": [3], "to_box": 2}),
            "section_required",
            "a drag that names no gap into a box that holds cards is refused",
        )
        checks.equal((_walk(1), _walk(2)), walks, "and no card moved")
        # A MOVE OF A SOLD CARD SAYS IT IS SOLD, whatever section it aims at. "That section is gone" reads on the
        # screen as a card that stays where it is, and the sold card is not there.
        stale = {"to_box": 2, **back_of(2), "layout_token": "an-old-token"}
        capture_server.do_mark_sold(1, 3, {"cid": cid_at(1, 3)})
        walks = (_walk(1), _walk(2))
        # The control: the same aim refuses a card on hand. The route turns `SectionGone` into 409 `section_gone`.
        try:
            capture_server.do_move_card(1, 4, {"cid": cid_at(1, 4), **stale})
            gone = False
        except master.SectionGone:
            gone = True
        checks.ok(gone, "a move of a card on hand into a section that is gone is refused for the section")
        refusal(
            checks,
            lambda: capture_server.do_move_card(1, 3, {"cid": cid_at(1, 3), **stale}),
            "card_sold",
            "a move of a sold card into a section that is gone is refused for the sale",
        )
        refusal(
            checks,
            lambda: capture_server.do_move_cards(1, {"indices": [3], "cid": [cid_at(1, 3)], **stale}),
            "card_sold",
            "and so is a ticked move of it",
        )
        checks.equal((_walk(1), _walk(2)), walks, "and no card moved")
        # THE REFUSAL NAMES THE CARD THAT LEFT, so the box sheet, which ticks many cards, can say which and lead to it.
        capture_server.do_retire(1, 4, {"cid": cid_at(1, 4), "reason": "lost"})
        for index, how in ((3, "sold"), (4, "retired")):
            cid = cid_at(1, index)
            named = Store().read().inventory.cards[f"1/{index}"].name
            left = {"how": how, "box": 1, "index": index, "cid": cid, "name": named}
            for door, press in (
                ("one-card", lambda i=index, c=cid: capture_server.do_move_card(1, i, {"cid": c, **stale})),
                ("ticked", lambda i=index, c=cid: capture_server.do_move_cards(1, {"indices": [i], "cid": [c], **stale})),
            ):
                try:
                    press()
                    said = None
                except capture_server.BadRequest as caught:
                    said = (caught.code, caught.data)
                checks.equal(said, (f"card_{how}", {"left": left}), f"a {door} move of a {how} card names the card in its refusal")

    def refused(press):
        try:
            _as_http(press)()
        except capture_server.BadRequest as caught:
            return caught
        return None

    def ticked_move_of_old_place(cid):
        return refused(lambda: capture_server.do_move_cards(1, {"indices": [3], "cid": [cid], "to_box": 2, **back_of(2)}))

    def capture_undo_of_old_place(cid):
        return refused(lambda: capture_server.do_delete_card(1, 3, cid))

    def moved_to_box_2():
        """Card o3 leaves 1/3. Answers its cid, as a screen ticked it, and its index in box 2."""
        cid = cid_at(1, 3)
        _drag_range(1, {"indices": [3], "to_box": 2, "section_end": 2})
        return cid, next(index for index, _, card in Store().read().inventory.records_in(2) if card.name == "o3")

    # A CARD THAT MOVED SINCE IT WAS TICKED is refused as moved, not as a different card, and the refusal names it
    # where it stands now, so the sheet can lead there.
    with isolated_home():
        _shelf()
        cid, at = moved_to_box_2()
        walks = (_walk(1), _walk(2))
        caught = ticked_move_of_old_place(cid)
        checks.equal(
            caught and (caught.code, caught.data),
            ("card_moved", {"left": {"how": "moved", "box": 2, "index": at, "cid": cid, "name": "o3"}}),
            "a ticked move of a card that already moved is refused as moved, and names its new place",
        )
        caught = ticked_move_of_old_place(fake_cid("another card"))
        checks.equal(caught and caught.code, "card_changed", "a ticked move aimed with another card's cid is refused")
        checks.equal((_walk(1), _walk(2)), walks, "and no card moved")
        capture_server.do_mark_sold(2, at, {"cid": cid})
        caught = ticked_move_of_old_place(cid)
        checks.equal(
            caught and caught.data,
            {"left": {"how": "sold", "box": 2, "index": at, "cid": cid, "name": "o3"}},
            "a card that moved and was then sold is named as sold at its new place",
        )

    # ONLY A CLEARED LINK SAYS THE CARD WAS DELETED. A link that is there and does not hold says nothing about the card.
    with isolated_home():
        _shelf()
        cid, at = moved_to_box_2()
        with Store().write() as snapshot:
            snapshot.inventory.cards["1/3"].moved_to = "2/99"
        caught = capture_undo_of_old_place(cid)
        checks.ok(
            caught is not None and "cannot follow" in str(caught) and "deleted" not in str(caught),
            "a move link that does not hold reads as one Banchi cannot follow",
            str(caught),
        )
        caught = ticked_move_of_old_place(cid)
        checks.equal(caught and (caught.code, caught.data), ("card_moved", None), "a ticked move of it names no place")
    with isolated_home():
        _shelf()
        cid, at = moved_to_box_2()
        capture_server.do_remove_card(2, at, {"cid": cid})
        caught = capture_undo_of_old_place(cid)
        checks.ok(
            caught is not None and "deleted afterwards" in str(caught),
            "a move link that a delete cleared says the card was deleted",
            str(caught),
        )


def check_divider_editor_keys(checks: Checks) -> None:
    """R4 review, item 1: the divider editor keeps a fractional key.

    Red before the fix: `join.divider_index` cut a key to an integer, so saving the editor's
    own unchanged starts after a section move moved every fractional divider, and m2 fell into
    the moved section.
    """
    checks.note("")
    checks.note("BOX MAP R4 — the divider editor after a placement (D294)")
    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 2, "to_box": 2, "before": 2})
        before = Store().read().inventory.sections_for(2)
        labels = [_label(2, name) for name in _walk(2)]
        row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == 2)
        capture_server.do_put_box(2, {"sections": [d["start"] for d in row["sections_detail"]]})
        checks.equal(
            Store().read().inventory.sections_for(2), before,
            "saving the editor's own starts unchanged keeps every divider key",
        )
        checks.equal(
            [_label(2, name) for name in _walk(2)], labels,
            "and moves no card into another section",
        )

    with isolated_home():
        _shelf()
        _drag_sections(1, {"first": 2, "to_box": 2})
        capture_server.do_put_box(2, {"sections": [1, 5]})
        checks.equal(
            (_label(2, "m4"), _label(2, "o4"), _label(2, "o5")),
            ("Mixed, Section 1, Card 4", "Mixed, Section 2, Card 1", "Mixed, Section 2, Card 2"),
            "a divider set at a placed card starts the section at that card",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [4], "to_box": 2, "before_card": 3})
        capture_server.do_put_box(2, {"sections": [1, 3]})
        checks.equal(
            (_label(2, "m2"), _label(2, "o4"), _label(2, "m3")),
            ("Mixed, Section 1, Card 2", "Mixed, Section 2, Card 1", "Mixed, Section 2, Card 2"),
            "a divider set at a card placed between two others starts the section at THAT card",
        )


def check_divider_keeps_departed_after_it(checks: Checks) -> None:
    """D58 (a card's number counts the cards): a divider save keeps departed records after it.

    THE RULE: an edited start maps to the key of the FIRST RECORD at that place, departed or
    not. "That place" is the gap between card `n-1` and card `n` on hand. A departed record
    in that gap sits in front of card `n`, so it belongs to the section that starts there. A
    departed record in front of card `n-1` stays in the section before.

    Red before the fix: `join.divider_index` answered the key of card `n` itself, so the
    departed records in the gap fell into the section before the divider.

    The box: records 1..8, with 2, 4 and 5 sold. On hand are 1, 3, 6, 7, 8. The gap in front
    of the third card on hand (index 6) holds departed 4 and 5, and departed 2 sits in
    front of the second card (index 3). A fix that returns the first departed record of the
    whole box (2) or the last of the gap (5) is wrong, so the exact key is asserted.
    """
    checks.note("")
    checks.note("D58 — a divider edit keeps the departed records in front of its card")
    occupied, departed = (1, 3, 6, 7), (2, 4, 5)
    checks.equal(
        join.divider_index(3, occupied, departed), 4,
        "the third card on hand sits at 6, and the divider goes in front of departed 4 and 5",
    )
    checks.equal(
        join.divider_index(2, occupied, departed), 2,
        "the second card on hand sits at 3, and the divider goes in front of departed 2",
    )
    checks.equal(
        join.divider_index(4, occupied, departed), 7,
        "no departed record stands in front of the fourth card, so it keeps its own key",
    )
    checks.equal(
        join.divider_index(5, occupied, (*departed, 8)), 8,
        "one past the last card on hand, the divider goes in front of departed 8 (D58)",
    )
    checks.equal(
        join.divider_index(5, occupied, departed), 8,
        "and with no departed record past the last card it is the slot after the last record",
    )

    with isolated_home():
        capture_server.do_create_box({"box": 1, "name": "Plain"})
        with Store().write() as snapshot:
            for index in range(1, 9):
                snapshot.inventory.record_capture(
                    master.Card(box=1, index=index, cid=fake_cid(f"gap-{index}"), name=f"c{index}")
                )
            # Stored at 7, which the screen shows as card 4. The edit to 3 below is a changed
            # start, so it goes through `divider_index` and not through the stored key.
            snapshot.inventory.set_sections(1, [1, 7])
        for index in (2, 4, 5):
            capture_server.do_mark_sold(1, index, {"cid": cid_at(1, index)})

        capture_server.do_put_box(1, {"sections": [1, 3]})

        inv = Store().read().inventory
        _, view = join.box_view(inv, 1)
        checks.equal(
            [view.at(1, index).section for index in (2, 4, 5)],
            [1, 2, 2],
            "departed 4 and 5 stand in the new section and departed 2 stays in the one before",
        )
        checks.equal(
            list(inv.sections_for(1)), [1, 4],
            "the divider is stored at the first record in front of the third card on hand",
        )
        checks.equal(
            (_label(1, "c3"), _label(1, "c6")),
            ("Plain, Section 1, Card 2", "Plain, Section 2, Card 1"),
            "and the cards on hand keep the labels the typed start gave them",
        )
        row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == 1)
        checks.equal(
            [d["start"] for d in row["sections_detail"]], [1, 3],
            "and the editor shows the start that was typed",
        )


def check_delete_keeps_dividers(checks: Checks) -> None:
    """R4 review, item 2: a delete in a box nothing was placed into keeps its sections, and
    undo refuses a claim on the old key alone. Item 3: a delete clears a dead move link, and
    the renumber refusal says a tombstone moved."""
    from store import submissions as claims

    checks.note("")
    checks.note("BOX MAP R4 — dividers across a delete, the old-key claim, dead move links")
    with isolated_home():
        capture_server.do_create_box({"box": 1, "name": "Plain"})
        with Store().write() as snapshot:
            for index in range(1, 9):
                snapshot.inventory.record_capture(
                    master.Card(box=1, index=index, cid=fake_cid(f"plain-{index}"), name=f"c{index}")
                )
            snapshot.inventory.set_sections(1, [1, 5])
        capture_server.do_remove_card(1, 3, {"cid": cid_at(1, 3)})
        checks.equal(
            (_label(1, "c5"), _label(1, "c4")),
            ("Plain, Section 2, Card 1", "Plain, Section 1, Card 3"),
            "c5 stays card 1 of section 2 after c3 is deleted: the divider stays with the card",
        )

    with isolated_home():
        _shelf()
        body = _drag_sections(1, {"first": 2, "to_box": 2})
        with Store().write() as snapshot:
            snapshot.submissions.entries["r-old"] = claims.Submission(
                receipt="r-old", pid=os.getpid(), started_at=master.now(),
                keys=["1/4"], state=claims.STATE_LIVE,
            )
        refusal(
            checks, lambda: capture_server.do_undo_section_move({"move": body["move"]}),
            "card_being_read", "undo refuses a live claim on the OLD key alone",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [2], "to_box": 2, "section_end": 2})
        capture_server.do_remove_card(2, 5, {"cid": cid_at(2, 5)})
        tomb = Store().read().inventory.cards["1/2"]
        checks.equal(
            tomb.moved_to, None,
            "item 3: deleting the card a tombstone points to clears the tombstone's link",
        )
        said = None
        try:
            capture_server.do_remove_card(1, 1, {"cid": cid_at(1, 1)})
        except capture_server.BadRequest as caught:
            said = str(caught)
        checks.ok(
            said is not None and " was moved" in said and " is moved" not in said and "is sold" not in said,
            "item 3: the renumber refusal says a tombstone moved, never that it sold",
            str(said),
        )


def check_merge_speed(checks: Checks) -> None:
    """R4 review, item 4: a 500-card merge into a 500-card box does linear work, not
    quadratic.

    CRIES WOLF ON WALL TIME ALONE, so wall time is no longer what this asserts (owner's
    ruling: "Trust a guard only once it goes red on the defect it guards. A guard that goes
    red when nothing is wrong is spent"; the ux-2026-09-23 review: "Timing
    guards must count work, not wall time alone"). The old `took < 1.0` failed three times
    in one day at 1.01-1.31 s under machine load 13-27, with `do_move_sections`/`_cross`/
    `_move_one` unchanged, and passed on every rerun — the machine's mood, not the merge.

    THE ASSERTION IS A ROW-READ COUNT, independent of load: `sqlite3.Connection.
    set_progress_handler` fires once per 100 SQLite VM instructions on the write's own
    connection, so counting the calls counts work SQLite actually did — proportional to
    rows scanned, not to how many statements were issued. A statement COUNT alone was
    tried and rejected here: `_positions_in`/`box_order` are one indexed `select()` call
    regardless of how many rows it returns, so a per-card destination scan that grows with
    the box shows up as almost the same statement count (+17%, measured) while it triples
    the wall time — the statement count cannot see the defect this guard exists for. The
    progress-handler tick count can: reverting `_cross`'s `slot=` reuse so `move_card`
    recomputes `next_index`/`next_key` per card (the pre-R3 defect) measured 77,355 ticks
    against a fixed 4,575 — 17x, and growing with the box, not the fixed rate below.

    Measured on the real (fixed) path, twice, to confirm linearity: 4,575 ticks for 500
    moved cards, 2,289 for 250 — ~9.15 per card either way, the R3 fix's own promise
    (`_cross`'s "next_index and next_key are read ONCE per press"). The ceiling is
    `30 * moved cards` (15,000 here): over 3x the measured linear rate, so load noise
    cannot trip it, and well under the mutation's 77,355, so a real regression does.

    Wall time stays as a LOOSE BACKSTOP ONLY, 10 s (ten times the retired 1 s bound), for a
    hang or a lock wait a tick count alone would not catch — never the assertion a reader
    should trust; the tick count is that.

    Red before R3's fix: 3.8 s, growing with the square of the box."""
    import time

    from store import db as db_module

    checks.note("")
    checks.note("BOX MAP R4 — merge speed")
    with isolated_home():
        capture_server.do_create_box({"box": 1, "name": "A"})
        capture_server.do_create_box({"box": 2, "name": "B"})
        with Store().write() as snapshot:
            for box in (1, 2):
                for i in range(1, 501):
                    snapshot.inventory.cards[master.position_key(box, i)] = master.Card(
                        box=box, index=i, cid=fake_cid(f"speed-{box}-{i}"), order=float(i),
                        state=master.CAPTURED,
                    )

        ticks = {"n": 0}
        real_connect = db_module.connect

        def counting_connect(*args, **kwargs):
            conn = real_connect(*args, **kwargs)

            def _tick():
                ticks["n"] += 1
                return 0  # 0: never abort the query, only count

            conn.set_progress_handler(_tick, 100)
            return conn

        db_module.connect = counting_connect
        try:
            start = time.perf_counter()
            body = _drag_sections(1, {"first": 1, "to_box": 2})
            took = time.perf_counter() - start
        finally:
            db_module.connect = real_connect

        moved = int(body["moved"])
        ceiling = 30 * moved
        checks.ok(
            ticks["n"] < ceiling,
            "a 500-into-500 merge does linear row-read work (VM-tick count), not quadratic",
            f"{ticks['n']} ticks for {moved} moved cards, ceiling {ceiling}",
        )
        checks.ok(
            took < 10.0,
            "loose wall-clock backstop only (not what this check trusts)",
            f"{took:.2f} s",
        )


def check_r5_links_and_empty_sections(checks: Checks) -> None:
    """R5 review. Item 1: a delete that removes a moved card clears the dead move link too,
    so the next capture at that index is never taken for the moved card. Item 2: an unchanged
    editor save keeps an empty section (the plastic is still in the box) instead of refusing
    a repeat. Both were red before the fix.

    ITEM 1 HAS TWO HALVES SINCE THE UNDO SESSION (`docs/specs/undo.md` 11.8). The capture
    undo (`do_delete_card`) now refuses a moved card with `capture_built_on`, so it can no
    longer leave a dead link. Manage box's remove (`do_remove_card`) still can remove a
    moved card, and it is the route the link clearing is proved through now."""
    checks.note("")
    checks.note("BOX MAP R5 — move links on a removed card, and a save over an empty section")
    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [2], "to_box": 2, "section_end": 2})
        moved = Store().read().inventory.cards.get("2/5")
        refusal(
            checks,
            lambda: capture_server.do_delete_card(2, 5, cid_at(2, 5)),
            "capture_built_on",
            "the capture undo refuses a moved card, so it cannot delete it",
        )
        kept = Store().read().inventory.cards.get("2/5")
        checks.ok(
            moved is not None and kept is not None and kept.cid == moved.cid
            and Store().read().inventory.cards["1/2"].moved_to == "2/5",
            "and the moved card, its name and the link to it all stay",
        )

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [2], "to_box": 2, "section_end": 2})
        try:
            capture_server.do_remove_card(2, 5, {"cid": cid_at(2, 5)})
        except capture_server.BadRequest as caught:
            checks.ok(False, "Manage box's remove takes out the moved card", str(caught))
        capture_server.do_capture(capture_payload(2))
        checks.equal(
            Store().read().inventory.cards["1/2"].moved_to, None,
            "Manage box's remove clears the link, so the tombstone does not point at 2/5, "
            "which holds a new card now",
        )
        chain, _ = resolve.follow_moved(Store().read().inventory, "1/2")
        checks.equal(chain, None, "and the join does not follow it onto that new card")

    with isolated_home():
        _shelf()
        _drag_range(1, {"indices": [4, 5, 6, 7], "to_box": 2, "section_end": 2})
        before = _sections(1)
        row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == 1)
        try:
            capture_server.do_put_box(1, {"sections": [d["start"] for d in row["sections_detail"]]})
            saved = True
        except Exception as caught:  # noqa: BLE001 — the refusal is the failure
            saved = f"{type(caught).__name__}: {caught}"
        checks.equal(saved, True, "an unchanged save over an empty section is taken")
        checks.equal(
            _sections(1), before,
            "and the empty section stays, name and all: its divider is still in the box",
        )


def _layout(inv, box):
    """The box as the store draws it: on-hand cids per section, in walk order."""
    secs = inv.layout_of(box) or [dict(slots=[])]
    return [
        [inv.cards[master.position_key(box, i)].cid for i in sec["slots"]
         if inv.cards[master.position_key(box, i)].state not in master.TERMINAL_STATES]
        for sec in secs
    ]


def _labels(inv, box):
    _, view = join.box_view(inv, box)
    out = dict()
    for idx, _key, card in inv.records_in(box):
        if card.state not in master.TERMINAL_STATES:
            place = view.at(int(box), int(idx))
            out[card.cid] = (place.section, place.card)
    return out


def _where(inv, cid):
    card = next(c for c in inv.cards.where(cid=cid) if c.state not in master.TERMINAL_STATES)
    return int(card.index)


def _force_respace(box: int) -> bool:
    """Re-space `box` now, as twenty Map drags into one gap would. True when that changed
    the box's layout token, so an aim read before it must be refused."""
    with Store().write() as snapshot:
        before = snapshot.inventory.layout_token(box)
        snapshot.inventory._respace(box)
        return snapshot.inventory.layout_token(box) != before


def _fuzz_dividers(seeds, rounds, sections=False):
    """The divider proof's fuzz. A PHYSICAL MODEL of each box (sections of card names) is
    kept beside the store, every operation goes through its route, and after each one the
    store's sections and every card's section and card number must equal the model. Returns
    `(operations, failures)`. Fixed seeds, so a failure replays exactly.

    `sections=True` is the sub-box fuzz (`docs/specs/subbox-capture.md`): a capture, an S, a
    U and a move-in each aim at a random section by its divider key, and a sale and a sale
    undone join the writes. A quarter of the captures, S presses and move-ins re-space the
    box between the aim and the write (the review's first finding): each must then refuse
    with `SectionGone` when the token moved, and write nothing."""
    bad = []
    ops = 0
    for seed in seeds:
        rng = random.Random(seed)
        with isolated_home():
            phys = dict()
            for b in (1, 2, 3):
                capture_server.do_create_box(dict(box=b, name="B" + str(b)))
                phys[b] = [[]]

            state = dict(stale=False, gone=False)

            def stale(box, state=state):
                """A re-space between the aim and the write, on a quarter of the aims."""
                if state["stale"]:
                    state["gone"] = _force_respace(box)

            def capture(b, j=None, phys=phys):
                extra = aim_at(b, _divs(b)[j - 1]) if j else dict()
                if j:
                    stale(b)
                _, row = capture_server.do_capture(capture_payload(b, **extra))
                inv = Store().read().inventory
                phys[b][j - 1 if j else -1].append(
                    inv.cards[master.position_key(b, row["index"])].cid
                )

            for b in (1, 2, 3):
                for _ in range(4):
                    capture(b)
                capture_server.do_open_section(b, dict())
                phys[b].append([])
                capture(b)

            def cards(b, phys=phys):
                return [c for sec in phys[b] for c in sec]

            def drop(b, cid, phys=phys):
                for sec in phys[b]:
                    if cid in sec:
                        sec.remove(cid)

            kinds = ("capture", "S", "undo_S", "move", "range", "sections", "remove",
                     "capture_undo")
            if sections:
                kinds += ("capture", "S", "move_into", "sell", "sell_undo")
            for _ in range(rounds):
                kind = rng.choice(kinds)
                b = rng.choice((1, 2, 3))
                dst = rng.choice((1, 2, 3))
                inv = Store().read().inventory
                saved = [[list(sec) for sec in phys[x]] for x in (1, 2, 3)]
                # DRAWN ONLY IN THE SUB-BOX FUZZ, so the divider proof's seeds replay as before.
                j = rng.randrange(len(phys[b])) + 1 if sections else None
                state["stale"] = sections and rng.random() < 0.25
                state["gone"] = False
                # FROM THE STORE, NOT THE MODEL: S refuses exactly when the section it follows
                # holds no card on hand (the owner's ruling), so a refusal is legal only then,
                # and an S that goes through over such a section is a failure too.
                empty_ok = not _layout(inv, b)[-1]
                try:
                    if kind == "capture" and sections:
                        capture(b, j)
                    elif kind == "capture":
                        capture(b)
                    elif kind == "S" and sections:
                        # S AFTER A PICKED SECTION: the new one goes right after it (Q1).
                        empty_ok = not _layout(inv, b)[j - 1]
                        aim = after_at(b, _divs(b)[j - 1])
                        stale(b)
                        capture_server.do_open_section(b, aim)
                        if empty_ok:
                            bad.append((seed, ops, "S went through over an empty section", b, j))
                        phys[b].insert(j, [])
                    elif kind == "undo_S" and sections:
                        if phys[b][j - 1] or j < 2:
                            continue
                        capture_server.do_close_section(b, _divs(b)[j - 1])
                        phys[b].pop(j - 1)
                    elif kind == "move_into" and b != dst and cards(b):
                        cid = rng.choice(cards(b))
                        k = rng.randrange(len(phys[dst])) + 1
                        aim = aim_at(dst, _divs(dst)[k - 1])
                        stale(dst)
                        at = _where(Store().read().inventory, cid)
                        capture_server.do_move_cards(b, dict(to_box=dst, indices=[at], cid=[cid_at(b, at)], **aim))
                        drop(b, cid)
                        phys[dst][k - 1].append(cid)
                    elif kind in ("sell", "sell_undo") and cards(b):
                        cid = rng.choice(cards(b))
                        at = _where(inv, cid)
                        capture_server.do_mark_sold(b, at, dict(dict(cid=cid_at(b, at)), cid=cid_at(b, at)))
                        if kind == "sell_undo":
                            capture_server.do_mark_sold(b, at, dict(dict(undo=True, cid=cid_at(b, at)), cid=cid_at(b, at)))
                        else:
                            drop(b, cid)
                    elif kind == "S":
                        capture_server.do_open_section(b, dict())
                        if empty_ok:
                            bad.append((seed, ops, "S went through over an empty section", b, -1))
                        phys[b].append([])
                    elif kind == "undo_S":
                        if phys[b][-1] or len(phys[b]) < 2:
                            continue
                        # THE CAPTURE SCREEN'S U AFTER S (UN-15), through the route it calls,
                        # aimed at the empty last divider by its key.
                        last = Store().read().inventory.box(b).sections[-1]
                        capture_server.do_close_section(b, str(last))
                        phys[b].pop()
                    elif kind == "move" and b != dst and cards(b):
                        cid = rng.choice(cards(b))
                        capture_server.do_move_cards(b, dict(to_box=dst, **back_of(dst), indices=[_where(inv, cid)], cid=[cid]))
                        drop(b, cid)
                        phys[dst][-1].append(cid)
                    elif kind == "range" and cards(b):
                        cid = rng.choice(cards(b))
                        rest = [c for c in cards(dst) if c != cid]
                        if rest:
                            target = rng.choice(rest)
                            _drag_range(b, dict(
                                indices=[_where(inv, cid)], to_box=dst,
                                before_card=_where(inv, target)))
                            drop(b, cid)
                            sec = next(x for x in phys[dst] if target in x)
                            sec.insert(sec.index(target), cid)
                        else:
                            j = rng.randrange(len(phys[dst])) + 1
                            _drag_range(b, dict(
                                indices=[_where(inv, cid)], to_box=dst, section_end=j))
                            drop(b, cid)
                            phys[dst][j - 1].append(cid)
                    elif kind == "sections" and cards(b) and b != dst:
                        first = rng.randrange(len(phys[b])) + 1
                        before = rng.randrange(len(phys[dst])) + 1
                        _drag_sections(b, dict(
                            first=first, last=first, to_box=dst, before=before))
                        moving = phys[b].pop(first - 1)
                        phys[b] = phys[b] or [[]]
                        phys[dst].insert(before - 1, moving)
                    elif kind == "remove" and cards(b):
                        cid = rng.choice(cards(b))
                        at = _where(inv, cid)
                        aim = inv.cards[master.position_key(b, at)].cid
                        capture_server.do_remove_card(b, at, dict(dict(cid=aim), cid=cid_at(b, at)))
                        drop(b, cid)
                    elif kind == "capture_undo":
                        newest = inv.next_index(b) - 1
                        card = inv.cards.get(master.position_key(b, newest))
                        if card is None or card.cid not in cards(b):
                            continue
                        capture_server.do_delete_card(b, newest, cid_at(b, newest))
                        drop(b, card.cid)
                    else:
                        continue
                except capture_server.BadRequest:
                    # A route's own refusal (a card already built on, a departed card in
                    # the way) is a legal answer. The model goes back to where it was.
                    for x, secs in zip((1, 2, 3), saved):
                        phys[x] = secs
                except Exception as caught:  # noqa: BLE001 — a raw store error is the failure
                    # A STORE ERROR ON A WELL-AIMED WRITE IS A FAILURE, and S over a
                    # section that holds a card is one too. A dropped front re-anchor
                    # shows only as a refused section move, so this is what sees it.
                    for x, secs in zip((1, 2, 3), saved):
                        phys[x] = secs
                    legal = (isinstance(caught, master.SectionEmpty) and empty_ok) or (
                        isinstance(caught, master.SectionGone) and state["gone"]
                    )
                    if not legal:
                        bad.append((seed, ops, kind + " raised " + type(caught).__name__,
                                    b, [len(sec) for sec in phys[b]], str(caught)[:60]))
                ops += 1
                after = Store().read().inventory
                for x in (1, 2, 3):
                    want = phys[x]
                    want_labels = dict(
                        (cid, (n_sec, n)) for n_sec, sec in enumerate(want, 1)
                        for n, cid in enumerate(sec, 1)
                    )
                    if _layout(after, x) != want or _labels(after, x) != want_labels:
                        bad.append((seed, ops, kind, x, [len(sec) for sec in want],
                                    [len(sec) for sec in _layout(after, x)]))
                        phys[x] = _layout(after, x)
    return ops, bad


def check_divider_anchor(checks: Checks) -> None:
    """The divider proof (D264, D294, D260, D58, D10): no write moves a divider off the cards
    it separates. Three named cases, one per defect the proof found, then the fuzz.

    F1: a divider left above the next card's key (`Inventory.next_key`) took the next
    capture or move-in into the section in front of it. The owner's ruling, 2026-09-25:
    "Into the empty section (Recommended)".
    F2: the capture screen's divider undo sent stored keys where `PUT /boxes/<box>` reads
    card counts, so other dividers moved. It calls `DELETE /boxes/<box>/sections` now.
    F3: the move undo's divider guard compared an order key with a stored index.
    Each case, and the fuzz, was red before the fix."""
    checks.note("")
    checks.note("BOX MAP — dividers stay with their cards (the divider proof)")

    def cap(box):
        capture_server.do_capture(capture_payload(box))

    for how in ("remove", "capture undo"):
        with isolated_home():
            capture_server.do_create_box(dict(box=1, name="A"))
            for _ in range(3):
                cap(1)
            capture_server.do_open_section(1, dict())
            if how == "remove":
                aim = Store().read().inventory.cards["1/3"].cid
                capture_server.do_remove_card(1, 3, dict(dict(cid=aim), cid=cid_at(1, 3)))
            else:
                capture_server.do_delete_card(1, 3, cid_at(1, 3))
            cap(1)
            checks.equal(
                [n for _, n in _sections(1)], [2, 1],
                f"F1: 3 captures, S, {how} of card 3, 1 capture: the new card goes INTO the "
                "empty section, behind its divider",
            )

    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        capture_server.do_open_section(1, dict())
        for _ in range(3):
            cap(1)
        capture_server.do_mark_sold(1, 1, dict(dict(cid=cid_at(1, 1)), cid=cid_at(1, 1)))
        stored = list(Store().read().inventory.box(1).sections)
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        capture_server.do_close_section(1, str(made))
        checks.equal(
            list(Store().read().inventory.box(1).sections), stored,
            "F2: 3 captures, S, 3 captures, sell card 1, S, U: the undo takes out only its "
            "own divider, and moves no other",
        )
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        cap(1)
        refusal(
            checks, lambda: capture_server.do_close_section(1, str(made)), "divider_built_on",
            "and once a card stands behind the divider S made, the undo refuses",
        )

    with isolated_home():
        # THE STALE U (the review's first finding): S, then a dividers-editor save that
        # adds a divider behind S's, then U. The undo names S's divider, which is no longer
        # the last one, so it refuses and the editor's divider stays.
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        capture_server.do_put_box(1, dict(sections=[1, 4, 9]))
        typed = list(Store().read().inventory.box(1).sections)
        refusal(
            checks, lambda: capture_server.do_close_section(1, str(made)), "divider_built_on",
            "a stale U after an editor save refuses: S's divider is no longer the last one",
        )
        checks.equal(
            list(Store().read().inventory.box(1).sections), typed,
            "and the editor's dividers all stay",
        )

    with isolated_home():
        # "PRESS S, THEN U. THE SECTIONS ARE AS BEFORE" (UN-15), both ways: an undeclared box
        # goes back to `[]`, and a box that stored `[1]` keeps `[1]`.
        capture_server.do_create_box(dict(box=2, name="B"))
        cap(2)
        made = capture_server.do_open_section(2, dict())["sections"][-1]
        capture_server.do_close_section(2, str(made))
        checks.equal(
            list(Store().read().inventory.box(2).sections), [],
            "U after S on an undeclared box leaves it undeclared, `[]`, as before",
        )
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(2):
            cap(1)
        capture_server.do_put_box(1, dict(sections=[1]))
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        capture_server.do_close_section(1, str(made))
        checks.equal(
            list(Store().read().inventory.box(1).sections), [1],
            "and U after S on a box that stored `[1]` keeps `[1]`",
        )
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            for path, want, label in (
                ("/boxes/1/sections", (400, "div_required"), "no `div` is a 400"),
                ("/boxes/1/sections?div=x", (400, "div_required"), "a word for `div` is a 400"),
                ("/boxes/9/sections?div=3", (404, "box_not_found"), "an unknown box is a 404"),
                ("/boxes/1/sections?div=1", (409, "divider_built_on"),
                 "a divider that is not the last one is a 409"),
            ):
                status, body, _ = http_request(port, "DELETE", path)
                checks.equal((status, error_code(body)), want, "DELETE " + label)
            status, body, _ = http_request(port, "DELETE", f"/boxes/1/sections?div={made}")
            checks.equal(
                (status, json.loads(body).get("sections")), (200, [1]),
                "and S's own divider comes out over the wire, with the box row as the answer",
            )
        finally:
            httpd.shutdown()
            thread.join(timeout=5)

    with isolated_home():
        for b in (1, 2):
            capture_server.do_create_box(dict(box=b, name="B" + str(b)))
        for _ in range(5):
            cap(1)
        cap(2)
        _drag_range(1, dict(indices=[5], to_box=1, before_card=1))
        capture_server.do_move_cards(2, dict(to_box=1, **back_of(1), indices=[1], cid=[cid_at(2, 1)]))
        capture_server.do_open_section(1, dict())

        def unmove():
            with Store().write() as snapshot:
                snapshot.inventory.unmove_card("2/1")

        # THE STORE'S OWN GUARD, called directly: the route reads history first and
        # refuses on its own, so only this call can see the store's comparison.
        checks.raises(
            master.CardDeparted, unmove,
            "F3: the store refuses a move undo after S, in a box whose keys are below their "
            "indices: the divider's key is compared with the card's key",
        )

    ops, bad = _fuzz_dividers(range(6), 150)
    checks.ok(
        not bad,
        "no write moves a divider off its cards, or relabels a card it did not move "
        "(" + str(ops) + " random operations over six seeds)",
        "; ".join("seed %d op %d %s box %d wanted %s got %s" % v for v in bad[:5]),
    )


def _divs(box: int) -> List[str]:
    """Each section's divider key, as `GET /boxes` sends it (`sections_detail[].div`)."""
    row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == box)
    return [d["div"] for d in row["sections_detail"]]


def aim_at(box: int, div) -> dict:
    """A capture's or a move's aim at section `div` of `box`, with the box's token as it
    stands now (`docs/specs/subbox-capture.md` 1): what a screen that just read the box
    sends."""
    return {"section": div, "layout_token": Store().read().inventory.layout_token(box)}


def after_at(box: int, div) -> dict:
    """S's aim: right after section `div` of `box`, with the box's token as it stands now."""
    return {"after": div, "layout_token": Store().read().inventory.layout_token(box)}


def _attempt(fn):
    """`(answer, None)`, or `(None, the exception)`, so a broken store fails a named check
    and never ends T7 with a traceback."""
    try:
        return fn(), None
    except Exception as caught:  # noqa: BLE001 — the caller names what it wanted
        return None, caught


def _photos(home) -> int:
    return len(list(home.rglob("*.jpg")))


def _three_by_three() -> None:
    """Box 1, three sections of three cards, built at the rig: 3 captures, S, 3, S, 3."""
    capture_server.do_create_box(dict(box=1, name="A"))
    for n in range(3):
        for _ in range(3):
            capture_server.do_capture(capture_payload(1))
        if n < 2:
            capture_server.do_open_section(1, dict())


def check_capture_into_section(checks: Checks) -> None:
    """A picked section fills like a sub-box (`docs/specs/subbox-capture.md`, the owner's
    ruling of 2026-09-26). One named case per invariant I1-I15, then the fuzz.

    Each case was red against its mutation in the spec's section 4 before it was kept."""
    checks.note("")
    checks.note("SUB-BOX CAPTURE — a picked section fills in place")

    # I1: no section, and the last section, are today's capture exactly.
    homes = []
    for aim in ("none", "last"):
        with isolated_home():
            capture_server.do_create_box(dict(box=1, name="A"))
            for n in range(5):
                extra = aim_at(1, _divs(1)[-1]) if aim == "last" and n else dict()
                capture_server.do_capture(capture_payload(1, **extra))
                if n == 2:
                    capture_server.do_open_section(1, dict())
            inv = Store().read().inventory
            homes.append((_keys(1), list(inv.sections_for(1))))
    checks.equal(
        homes[1], homes[0],
        "I1: a capture into the last section writes the same keys and dividers as a capture "
        "that names no section",
    )
    checks.ok(
        all(float(k) == float(i) for i, k in homes[0][0].items()),
        "I1: and a box nothing was placed into stays the identity: every key is its index",
        repr(homes[0][0]),
    )

    # I2, I3: 3x3, capture into section 2.
    with isolated_home():
        _three_by_three()
        before_keys = _keys(1)
        before_divs = list(Store().read().inventory.sections_for(1))
        inv = Store().read().inventory
        before_labels = _labels(inv, 1)
        answer, caught = _attempt(
            lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, _divs(1)[1])))
        )
        checks.ok(caught is None, "I2: a capture into section 2 of 3 is taken", repr(caught))
        if caught is None:
            _, body = answer
            after = _keys(1)
            new = float(after[body["index"]])
            section_two = [float(before_keys[i]) for i in (4, 5, 6)]
            checks.ok(
                max(section_two) < new < float(before_divs[2]),
                "I2: its key is above every key in section 2 and below section 3's divider",
                f"key {new}, section 2 {section_two}, divider {before_divs[2]}",
            )
            checks.equal(
                (_changed(before_keys, after), list(Store().read().inventory.sections_for(1))),
                ([], before_divs),
                "I2: no other card's key, and no divider, is written",
            )
            checks.equal([n for _, n in _sections(1)], [3, 4, 3], "I3: the counts are [3, 4, 3]")
            after_labels = _labels(Store().read().inventory, 1)
            checks.equal(
                {cid: at for cid, at in after_labels.items() if cid in before_labels},
                before_labels,
                "I3: no card in sections 1 or 3, and no earlier card in section 2, changes "
                "its section or card number",
            )
            checks.equal(
                (body["section"], body["card"], body["section_div"]), (2, 4, _divs(1)[1]),
                "I3: the new card is section 2, card 4, and the answer names section 2's divider",
            )

    # I4 and I8 and I9: S after a middle section, capture into it, U.
    with isolated_home():
        _three_by_three()
        before_keys = _keys(1)
        before_divs = list(Store().read().inventory.sections_for(1))
        before_labels = _labels(Store().read().inventory, 1)
        _, caught = _attempt(lambda: capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[1]))))
        stored = list(Store().read().inventory.sections_for(1))
        added = [d for d in stored if d not in before_divs]
        checks.ok(
            caught is None and len(stored) == 4 and len(added) == 1
            and float(before_keys[6]) < float(added[0]) < float(before_divs[2]),
            "I8: S after section 2 puts exactly one divider between section 2's last card "
            "and section 3's divider",
            f"{caught!r} {before_divs} -> {stored}",
        )
        checks.equal(_changed(before_keys, _keys(1)), [], "I8: and no card key changes")
        moved_up = {
            cid: (sec + 1 if sec >= 3 else sec, n) for cid, (sec, n) in before_labels.items()
        }
        checks.equal(
            _labels(Store().read().inventory, 1), moved_up,
            "I8: the old section 3 is section 4 now, and every card number stays",
        )
        new_div = _divs(1)[2] if len(_divs(1)) == 4 else "none"
        answer, caught = _attempt(
            lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, new_div)))
        )
        if caught is None:
            _, body = answer
            checks.equal(
                (float(_keys(1)[body["index"]]), body["section"], body["card"]),
                (float(new_div), 3, 1),
                "I4: the first card into an empty middle section takes the divider's own key",
            )
            capture_server.do_delete_card(1, body["index"], cid_at(1, body["index"]))
        else:
            checks.ok(False, "I4: the first card into an empty middle section is taken", repr(caught))
        _, caught = _attempt(lambda: capture_server.do_close_section(1, new_div))
        checks.equal(
            (caught, list(Store().read().inventory.sections_for(1)), _keys(1)),
            (None, before_divs, before_keys),
            "I9: U with that divider's key takes out that divider only, and moves no other",
        )
        # THE REFUSAL SHAPE IS `ux/divider-fix`'s: 409 `divider_built_on` for each.
        refusal(
            checks, lambda: capture_server.do_close_section(1, _divs(1)[1]), "divider_built_on",
            "I9: U refuses a middle divider whose section holds a card",
        )
        refusal(
            checks, lambda: capture_server.do_close_section(1, _divs(1)[0]), "divider_built_on",
            "I9: U refuses the first divider",
        )
        refusal(
            checks, lambda: capture_server.do_close_section(1, "41"), "divider_built_on",
            "I9: U refuses a divider key the box does not have",
        )
        checks.equal(
            list(Store().read().inventory.sections_for(1)), before_divs,
            "I9: and none of the three refusals took a divider out",
        )
        # THE STALE U, mid-box: S after section 2, then an editor save, then U. The newest
        # layout change is the save, not the S, so the undo is not S's any more.
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[1])))
        stale = _divs(1)[2]
        row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == 1)
        capture_server.do_put_box(1, {"sections": [d["start"] for d in row["sections_detail"]]})
        saved = list(Store().read().inventory.sections_for(1))
        refusal(
            checks, lambda: capture_server.do_close_section(1, stale), "divider_built_on",
            "I9: U after a mid-box S and then an editor save refuses",
        )
        checks.equal(
            list(Store().read().inventory.sections_for(1)), saved,
            "I9: and the saved dividers all stay",
        )
        checks.raises(
            master.SectionGone, lambda: capture_server.do_open_section(1, dict(**after_at(1, "41"))),
            "I8: S refuses an `after` the box does not have",
        )

    # I5: a planned divider keeps its card number.
    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(5):
            capture_server.do_capture(capture_payload(1))
        with Store().write() as snapshot:
            snapshot.inventory.set_sections(1, [1, 51])
        start = lambda: next(  # noqa: E731
            b for b in capture_server.do_boxes()["boxes"] if b["box"] == 1
        )["sections_detail"][1]["start"]
        before = start()
        _attempt(lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, _divs(1)[0]))))
        checks.equal(
            (before, start(), _keys(1).get(6)), (51, 51, 6),
            "I5: with dividers [1, 51] on 5 cards, a capture into section 1 takes key 6, and "
            "section 2 still starts at card 51",
        )

    # I6: a stale aim writes nothing.
    with isolated_home() as home:
        _three_by_three()
        inv = Store().read().inventory
        before = (inv.next_index(1), _keys(1), list(inv.sections_for(1)), _photos(home))
        checks.raises(
            master.SectionGone,
            lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, "41"))),
            "I6: a capture aimed at a divider the box does not have is refused",
        )
        inv = Store().read().inventory
        checks.equal(
            (inv.next_index(1), _keys(1), list(inv.sections_for(1)), _photos(home)), before,
            "I6: and it uses no index, writes no key or divider, and stores no photograph",
        )
        checks.raises(
            master.SectionGone,
            lambda: capture_server.do_capture(capture_payload(7, **aim_at(7, "1.5"))),
            "I6: a capture into a box that does not exist, aimed at a section, is refused",
        )
        checks.equal(
            Store().read().inventory.box(7), None, "I6: and that box is not registered",
        )
        checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_capture(capture_payload(1, section=2)),
            "I6: a section that is not a string is refused before anything is read",
        )

    # I7: a forced narrow gap re-spaces once, and keeps order and membership.
    with isolated_home():
        _three_by_three()
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[0])))
        narrow = _divs(1)[1]
        _, body = capture_server.do_capture(capture_payload(1, **aim_at(1, narrow)))
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(1, body["index"])].order = 4 - 5e-4
        walk = _layout(Store().read().inventory, 1)
        answer, caught = _attempt(
            lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, narrow)))
        )
        if caught is None:
            _, body = answer
            inv = Store().read().inventory
            walk[1].append(inv.cards[master.position_key(1, body["index"])].cid)
            checks.equal(
                (_layout(inv, 1), body["section_div"], body["section_div"] != narrow),
                (walk, _divs(1)[1], True),
                "I7: a gap too narrow for the next key re-spaces the box once, every card keeps its "
                "place and section, and the answer names section 2's new divider key",
            )
        else:
            checks.ok(False, "I7: a capture into a too-narrow gap is taken", repr(caught))

    # I10: the capture undo of a mid-box card.
    with isolated_home():
        _three_by_three()
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[1])))
        empty = _divs(1)[2]
        _, body = capture_server.do_capture(capture_payload(1, **aim_at(1, empty)))
        keys = {i: k for i, k in _keys(1).items() if i != body["index"]}
        stored = list(Store().read().inventory.sections_for(1))
        _, caught = _attempt(lambda: capture_server.do_delete_card(1, body["index"], cid_at(1, body["index"])))
        checks.equal(
            (caught, _keys(1), list(Store().read().inventory.sections_for(1))),
            (None, keys, stored),
            "I10: the capture undo deletes the newest card although it is mid-box, and "
            "writes no key and no divider",
        )
        _, again = capture_server.do_capture(capture_payload(1, **aim_at(1, empty)))
        checks.equal(
            float(_keys(1)[again["index"]]), float(empty),
            "I10: the next capture into the emptied section takes the divider's key again",
        )

    # I12 (Lane C's half): a Move-to-box names its section.
    with isolated_home():
        _three_by_three()
        capture_server.do_create_box(dict(box=2, name="B"))
        for _ in range(3):
            capture_server.do_capture(capture_payload(2))
        inv = Store().read().inventory
        mover = inv.cards["2/1"]
        answer, caught = _attempt(lambda: capture_server.do_move_card(
            2, 1, dict(dict(cid=mover.cid, to_box=1, **aim_at(1, _divs(1)[1])), cid=cid_at(2, 1))))
        checks.equal(
            (caught, _labels(Store().read().inventory, 1).get(mover.cid)), (None, (2, 4)),
            "I12: a card moved into section 2 of 3 goes to the tail of section 2",
        )
        checks.equal([n for _, n in _sections(1)], [3, 4, 3], "I12: and sections 1 and 3 keep 3")
        # I13: the undo of a move into a middle section. The divider behind it was there.
        _, caught = _attempt(lambda: capture_server.do_move_card(2, 1, dict(dict(undo=True), cid=cid_at(2, 1))))
        checks.ok(
            caught is None and [n for _, n in _sections(1)] == [3, 3, 3],
            "I13: a move into section 2 of 3 can be undone: section 3's divider was already "
            "behind it",
            repr(caught),
        )
        cids = [Store().read().inventory.cards[f"2/{i}"].cid for i in (2, 3)]
        _, caught = _attempt(lambda: capture_server.do_move_cards(
            2, dict(to_box=1, indices=[2, 3], cid=cids, **aim_at(1, _divs(1)[0]))))
        labels = _labels(Store().read().inventory, 1)
        checks.equal(
            (caught, [labels.get(c) for c in cids]), (None, [(1, 4), (1, 5)]),
            "I12: ticked cards moved into section 1 go to its tail in the order sent",
        )
        checks.raises(
            master.SectionGone,
            lambda: capture_server.do_move_cards(1, dict(to_box=3, indices=[1], cid=[cid_at(1, 1)], **aim_at(3, "41"))),
            "I12: a move aimed at a section the box does not have is refused",
        )
        checks.equal(
            Store().read().inventory.cards["1/1"].state, master.CAPTURED,
            "I12: and the card did not move",
        )
        # THE OWNER'S RULING: "i need to specify where it goes there no auto default".
        aim = Store().read().inventory.cards["1/1"].cid
        refusal(
            checks,
            lambda: capture_server.do_move_card(1, 1, dict(dict(cid=aim, to_box=3), cid=cid_at(1, 1))),
            "section_required",
            "I12: a Move to box that names no section is refused: a move has no default place",
        )
        refusal(
            checks,
            lambda: capture_server.do_move_cards(1, dict(to_box=3, indices=[1], cid=[cid_at(1, 1)])),
            "section_required",
            "I12: and so is a move of ticked cards that names no section",
        )
        checks.equal(
            Store().read().inventory.cards["1/1"].state, master.CAPTURED,
            "I12: and neither refusal moved the card",
        )

    # I15: the divider editor after a mid-box S.
    with isolated_home():
        _three_by_three()
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[0])))
        before = list(Store().read().inventory.sections_for(1))
        row = next(b for b in capture_server.do_boxes()["boxes"] if b["box"] == 1)
        _, caught = _attempt(lambda: capture_server.do_put_box(
            1, {"sections": [d["start"] for d in row["sections_detail"]]}))
        checks.equal(
            (caught, list(Store().read().inventory.sections_for(1))), (None, before),
            "I15: after a mid-box S, saving the divider editor unchanged keeps every divider",
        )

    # Plan section 4: a SKU's copies are listed in box-walk order, by key.
    with isolated_home():
        _three_by_three()
        _, body = capture_server.do_capture(capture_payload(1, **aim_at(1, _divs(1)[0])))
        with Store().write() as snapshot:
            for key in ("1/8", master.position_key(1, body["index"])):
                snapshot.inventory.cards[key].sku = "900001"
        walk = [c.index for c in Store().read().inventory.positions_for_sku("900001")]
        checks.equal(
            walk, [body["index"], 8],
            "a SKU's copies are listed in the order they stand, so a card captured mid-box "
            "is not listed as if at the back",
        )

    # THE REVIEW'S FIRST FINDING: a re-space re-uses a divider key. Dividers [1, 7, 10] over
    # sections of three cards re-space to [1, 4, 7], so "7" names section 3 afterwards. An aim
    # read before the re-space carries the old token, and it is refused.
    with isolated_home() as home:
        capture_server.do_create_box(dict(box=1, name="A"))
        with Store().write() as snapshot:
            for index, key in enumerate((1, 2, 3, 7, 8, 9, 10, 11, 12), 1):
                snapshot.inventory.record_capture(master.Card(
                    box=1, index=index, cid=fake_cid(f"reuse-{index}"), order=float(key)))
            snapshot.inventory.set_sections(1, [1, 7, 10])
        stale_capture = aim_at(1, "7")
        stale_s = after_at(1, "7")
        stale_move = aim_at(1, "7")
        capture_server.do_create_box(dict(box=2, name="B"))
        capture_server.do_capture(capture_payload(2))
        _force_respace(1)
        checks.equal(_divs(1), ["1", "4", "7"], "the re-space re-uses key 7 for section 3")
        inv = Store().read().inventory
        before = (inv.next_index(1), _keys(1), list(inv.sections_for(1)), _photos(home))
        checks.raises(
            master.SectionGone,
            lambda: capture_server.do_capture(capture_payload(1, **stale_capture)),
            "a capture aimed at section 2 before the re-space is refused, not filed in section 3",
        )
        checks.raises(
            master.SectionGone, lambda: capture_server.do_open_section(1, stale_s),
            "and so is an S after section 2 aimed before the re-space",
        )
        aim2 = Store().read().inventory.cards["2/1"].cid
        checks.raises(
            master.SectionGone,
            lambda: capture_server.do_move_card(
                2, 1, dict(dict(cid=aim2, to_box=1, **stale_move), cid=cid_at(2, 1))),
            "and so is a Move to box aimed before the re-space",
        )
        inv = Store().read().inventory
        checks.equal(
            (inv.next_index(1), _keys(1), list(inv.sections_for(1)), _photos(home),
             inv.cards["2/1"].state),
            before + (master.CAPTURED,),
            "and none of the three wrote a key, a divider, a photograph or a move",
        )
        answer, caught = _attempt(
            lambda: capture_server.do_capture(capture_payload(1, **aim_at(1, _divs(1)[1])))
        )
        checks.ok(
            caught is None and answer[1]["section"] == 2 and answer[1]["section_div"] == "4"
            and answer[1]["layout_token"] == Store().read().inventory.layout_token(1),
            "an aim read after the re-space files the card in section 2, and the answer "
            "carries the box's token",
            repr(caught or answer[1].get("section")),
        )
        refusal(
            checks,
            lambda: capture_server.do_capture(capture_payload(1, section=_divs(1)[1])),
            "layout_token_required",
            "a section sent without a token is refused",
        )

    # THE RE-REVIEW'S FINDING, ROUND 2: the Map names its gap by a section NUMBER. The Map reads
    # box 1, then an S after section 2 on the rig renumbers the old section 3 to 4. A drag to
    # "the end of section 3" read before that S is refused, never dropped into the new section.
    with isolated_home():
        _three_by_three()
        capture_server.do_create_box(dict(box=2, name="B"))
        capture_server.do_capture(capture_payload(2))
        drawn = Store().read().inventory.layout_token(1)
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[1])))
        counts = [n for _, n in _sections(1)]
        refusal(
            checks,
            lambda: capture_server.do_move_range(
                2, _with_range_cids(2, {"indices": [1], "to_box": 1, "section_end": 3, "layout_token": drawn})),
            "section_gone",
            "a Map drag read before a mid-box S is refused, not dropped into the new section",
        )
        refusal(
            checks,
            lambda: capture_server.do_move_sections(
                2, _with_section_cids(2, {"first": 1, "to_box": 1, "before": 3, "layout_token": drawn})),
            "section_gone",
            "and so is a Map section move read before it",
        )
        refusal(
            checks,
            lambda: capture_server.do_move_range(
                2, _with_range_cids(2, {"indices": [1], "to_box": 1, "section_end": 3})),
            "layout_token_required",
            "a Map drag into a box with sections that sends no token is refused",
        )
        checks.equal(
            ([n for _, n in _sections(1)], Store().read().inventory.cards["2/1"].state),
            (counts, master.CAPTURED),
            "and none of the three moved a card",
        )

    # U AFTER A RE-SPACE: U's own proof is the resectioned line, and a re-space writes none.
    with isolated_home():
        _three_by_three()
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[0])))
        made = _divs(1)[1]
        changed = _force_respace(1)
        refusal(
            checks, lambda: capture_server.do_close_section(1, made), "divider_built_on",
            "U after S and then a re-space refuses: the layout is not the one S wrote",
        )
        checks.ok(changed, "and the re-space in that case did move the keys")

    # THE REVIEW'S FIFTH FINDING: an unreadable log is a named refusal, never a 500.
    with isolated_home():
        _three_by_three()
        s_row = capture_server.do_open_section(1, dict())
        broken = capture_server.Store.named_events

        def unreadable(self, event):
            raise sqlite3.DatabaseError("database disk image is malformed")

        capture_server.Store.named_events = unreadable
        try:
            refusal(
                checks, lambda: capture_server.do_close_section(1, str(s_row["sections"][-1])),
                "history_unreadable", "U whose log read fails is a named refusal",
            )
        finally:
            capture_server.Store.named_events = broken
        checks.equal(
            list(Store().read().inventory.sections_for(1)), list(s_row["sections"]),
            "and the divider stays",
        )

    # THE REVIEW'S THIRD FINDING: a box that ended with an empty section before the move.
    with isolated_home():
        for b in (1, 2):
            capture_server.do_create_box(dict(box=b, name="B" + str(b)))
        for _ in range(3):
            capture_server.do_capture(capture_payload(2))
        capture_server.do_open_section(2, dict())
        capture_server.do_capture(capture_payload(1))
        mover = Store().read().inventory.cards["1/1"]
        capture_server.do_move_card(
            1, 1, dict(dict(cid=mover.cid, to_box=2, **aim_at(2, _divs(2)[0])), cid=cid_at(1, 1)))
        _, caught = _attempt(lambda: capture_server.do_move_card(1, 1, dict(dict(undo=True), cid=cid_at(1, 1))))
        checks.ok(
            caught is None,
            "a move into the section before an empty last section can be undone: that "
            "divider was there before the move",
            repr(caught),
        )

    with isolated_home():
        _three_by_three()
        capture_server.do_create_box(dict(box=2, name="B"))
        capture_server.do_capture(capture_payload(2))
        mover = Store().read().inventory.cards["2/1"]
        capture_server.do_move_card(
            2, 1, dict(dict(cid=mover.cid, to_box=1, **aim_at(1, _divs(1)[1])), cid=cid_at(2, 1)))
        capture_server.do_open_section(1, dict(**after_at(1, _divs(1)[1])))
        refusal(
            checks, lambda: capture_server.do_move_card(2, 1, dict(dict(undo=True), cid=cid_at(2, 1))),
            "move_built_on",
            "a move whose card got a new divider behind it after the move cannot be undone",
        )

    ops, bad = _fuzz_dividers(range(6, 12), 150, sections=True)
    checks.ok(
        not bad,
        "I10-I14: captures and S into random sections, mixed with every other write, "
        "move no divider off its cards (" + str(ops) + " random operations over six seeds)",
        "; ".join("seed %d op %d %s box %d wanted %s got %s" % v for v in bad[:5]),
    )


def check_layout_batch(checks: Checks) -> None:
    """The Map's Confirm (D264, the owner's edit-mode ruling, 2026-09-26): a draft of many
    section moves applies as ONE store transaction, or none of it does (D88).

    Red before `do_move_sections_batch` existed: the route answered nothing. Proved red
    again on a `.bak` mutation of the route (see `docs/debts/` or the lane's own report):
    with the second move's failure moved to AFTER a commit-per-move loop instead of one
    transaction, this case's "nothing moved" assertion fails, because the first move lands
    on disk before the second one is even tried.
    """
    checks.note("")
    checks.note("BOX MAP — the Confirm batch, all-or-nothing, one undo (D264)")

    with isolated_home():
        _shelf()
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        digests = _digests([1, 2])
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [
                    {"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2},
                    {"box": 1, "first": 1, "last": 1, "to_box": 9999},
                ],
            }),
            "box_not_found",
            "a batch whose second move names a box that does not exist refuses",
        )
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "ALL OR NOTHING: the first move's own effect did not survive the second one's failure",
        )

        body = capture_server.do_move_sections_batch({
            "digests": digests,
            "moves": [
                {"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2},
                {"box": 1, "first": 1, "last": 1, "to_box": 1},
            ],
        })
        checks.equal(
            _sections(2), [("Singles", 2), ("Uncommons", 4), ("Promos", 2)],
            "the first queued move landed",
        )
        checks.equal(
            _sections(1), [("Rares", 2), ("Commons", 3)],
            "and the second, reordering what the first left behind, landed too",
        )
        checks.equal(
            len(Store().named_events("sections_moved")), 1,
            "two section moves queued in the draft, and ONE event for the whole batch, never one per move",
        )

        capture_server.do_undo_section_move({"move": body["move"]})
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "ONE UNDO PUTS BACK THE WHOLE LAYOUT: both boxes, exactly as the draft found them",
        )

    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        _drag_sections(1, {"first": 1, "last": 1, "to_box": 2})
        walk_before = (_walk(1), _walk(2))
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 1, "before": 1}],
            }),
            "draft_stale",
            "a draft opened before a box changed is refused whole, never applied on stale ground",
        )
        checks.equal(
            (_walk(1), _walk(2)), walk_before,
            "and nothing from the stale draft moved",
        )

    with isolated_home():
        _shelf()
        body = capture_server.do_move_sections_batch({
            "digests": _digests([1, 2]),
            "moves": [{"box": 1, "first": 2, "last": 3, "new_box": True}],
        })
        created = body["created"]
        checks.equal(
            _sections(created), [("Uncommons", 4), ("Rares", 2)],
            "a split reached through the batch route lands exactly as the single-move route's does",
        )
        capture_server.do_undo_section_move({"move": body["move"]})
        checks.ok(
            Store().read().inventory.box(created) is None,
            "and undoing a batch that split a box removes the box it made",
        )

    # THE STRICT REVIEW'S FAILURE (2026-09-27): `layout_token` hashes the dividers alone, so
    # a card arriving in — or leaving — a section changes no token, and the Confirm gate read
    # only tokens. The fix is `_layout_digest`, over the box's cards too (identity, order,
    # section, whether on hand), sent as `digests`.
    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        # A card captured into the very section a queued move targets, after the draft was
        # read: the layout_token of box 1 is UNCHANGED (a capture adds no divider), but the
        # box's cards did change, and the digest must see it.
        before_token = Store().read().inventory.layout_token(1)
        capture_server.do_capture(capture_payload(1, **aim_at(1, _divs(1)[1])))
        checks.equal(
            Store().read().inventory.layout_token(1), before_token,
            "setup check: a capture into an existing section leaves the layout_token alone",
        )
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
            }),
            "draft_stale",
            "a card CAPTURED into a section the draft targets, after the draft was opened, "
            "refuses the whole batch — the token alone would have missed it",
        )
        checks.equal(
            _walk(1), [f"o{i}" for i in range(1, 8)] + [None, "o8", "o9"],
            "and nothing moved",
        )

    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        # A card sold out of the section a queued move targets, after the draft was read: the
        # layout_token of box 1 is again unchanged, and the digest must still catch it.
        capture_server.do_mark_sold(1, 4, {"cid": cid_at(1, 4)})
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
            }),
            "draft_stale",
            "a card SOLD out of a section the draft targets, after the draft was opened, "
            "refuses the whole batch the same way",
        )
        checks.ok(
            Store().read().inventory.cards["1/4"].state == master.SOLD,
            "and the sale itself was not touched by the refused batch",
        )

    # THE RE-REVIEW'S FINDING (2026-09-28), the owner's ruling of the same day: "Only layout
    # changes". `_box_digest` hashed every field, so a note or a photo edit refused a draft
    # over a fact no layout move reads. `_layout_digest` must NOT catch either.
    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        with Store().write() as snapshot:
            snapshot.inventory.cards["1/4"].note = "Corner ding, still gradeable"
        body = capture_server.do_move_sections_batch({
            "digests": digests,
            "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
        })
        checks.ok(
            body["move"] is not None,
            "a NOTE edit between the draft and Confirm does not refuse: it is not a layout fact",
        )

    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        with Store().write() as snapshot:
            snapshot.inventory.cards["1/4"].photo = "a-different-photo.jpg"
        body = capture_server.do_move_sections_batch({
            "digests": digests,
            "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
        })
        checks.ok(
            body["move"] is not None,
            "a PHOTO field edit between the draft and Confirm does not refuse either",
        )

    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        capture_server.do_remove_card(1, 4, {"cid": cid_at(1, 4)})
        error = None
        try:
            capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
            })
        except capture_server.BadRequest as caught:
            error = caught
        checks.ok(
            error is not None and error.code == "draft_stale" and "cards changed" in str(error),
            "a card REMOVED between the draft and Confirm still refuses, and the message "
            "names the cards, never a layout change that did not happen",
            str(error),
        )

    with isolated_home():
        _shelf()
        digests = _digests([1, 2])
        capture_server.do_remove_card(2, 1, {"cid": cid_at(2, 1)})
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}],
            }),
            "draft_stale",
            "a card removed from the box the move goes to still refuses the whole batch",
        )

    # THE OWNER'S RULING (2026-09-27): card ranges rejoin edit mode, drafted and confirmed
    # the same way sections are — a mixed batch, all or nothing, one undo.
    with isolated_home():
        _shelf()
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        digests = _digests([1, 2])
        body = capture_server.do_move_sections_batch({
            "digests": digests,
            "moves": [
                {
                    "kind": "range", "box": 1, "indices": [5, 6],
                    "cid": [cid_at(1, 5), cid_at(1, 6)],
                    "to_box": 2, "before_card": {"index": 2, "cid": cid_at(2, 2)},
                },
                {"kind": "section", "box": 1, "first": 3, "last": 3, "to_box": 1, "before": 1},
            ],
        })
        checks.equal(
            _walk(2), ["m1", "o5", "o6", "m2", "m3", "m4"],
            "the queued range landed, in front of the card named",
        )
        checks.equal(
            _walk(1), ["o8", "o9", "o1", "o2", "o3", "o4", "o7"],
            "and the queued section reorder, over what the range left behind, landed too",
        )
        checks.equal(
            len(Store().named_events("sections_moved")), 1,
            "a mixed range-and-section draft is still ONE event for the whole batch",
        )
        capture_server.do_undo_section_move({"move": body["move"]})
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "one undo reverses a mixed batch exactly, range and section together",
        )

    with isolated_home():
        _shelf()
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        digests = _digests([1, 2])
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [
                    {
                        "kind": "range", "box": 1, "indices": [5, 6],
                        "cid": [cid_at(1, 5), cid_at(1, 6)],
                        "to_box": 2, "before_card": {"index": 2, "cid": cid_at(2, 2)},
                    },
                    {
                        "kind": "range", "box": 1, "indices": [99],
                        "cid": [cid_at(1, 99)],
                        "to_box": 2, "before_card": {"index": 1, "cid": cid_at(2, 1)},
                    },
                ],
            }),
            "card_not_found",
            "a mixed draft whose second range names an empty place refuses whole, the aim answering first",
        )
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "ALL OR NOTHING over a range too: the first queued range's own effect did not survive",
        )

    with isolated_home():
        _shelf()
        # A card no longer on hand keeps its cid, so the aim answers it as the card it is, and
        # the range then refuses it as not on hand (range_invalid). Retired before the snapshot,
        # so the refusal is the only thing that moved.
        with Store().write() as snapshot:
            snapshot.inventory.retire("1/7", "damaged")
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        digests = _digests([1, 2])
        refusal(
            checks,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [
                    {
                        "kind": "range", "box": 1, "indices": [5, 6],
                        "cid": [cid_at(1, 5), cid_at(1, 6)],
                        "to_box": 2, "before_card": {"index": 2, "cid": cid_at(2, 2)},
                    },
                    {
                        "kind": "range", "box": 1, "indices": [7],
                        "cid": [cid_at(1, 7)],
                        "to_box": 2, "before_card": {"index": 1, "cid": cid_at(2, 1)},
                    },
                ],
            }),
            "range_invalid",
            "a mixed draft whose second range names a card that is not on hand refuses whole",
        )
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "ALL OR NOTHING when the refused card is sold or retired: the first range did not survive",
        )

    with isolated_home():
        _shelf()
        before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
        # The draft drew box 1 only. A section step in box 2 has no digest to check against, so the
        # draft refuses whole, naming the box as one the map never drew (not a cards-changed refusal).
        digests = _digests([1])
        caught = checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_move_sections_batch({
                "digests": digests,
                "moves": [{"kind": "section", "box": 2, "first": 1, "last": 1, "to_box": 2, "before": 2}],
            }),
            "a section step from a box the draft never drew refuses the whole draft",
        )
        checks.ok(
            caught is not None
            and getattr(caught, "code", None) == "draft_stale"
            and "was not on the map as drawn" in str(caught),
            "as `draft_stale`, and the sentence says the box was not on the map as drawn",
            f"got {caught!r}",
        )
        checks.equal(
            {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
            before,
            "and nothing was moved: the step in the box the map never drew did not run",
        )

    # A CARD THAT CROSSES BOXES TWICE in one draft goes home on one Undo.
    for label, second in (
        ("there and back", {"box": 2, "first": 3, "last": 3, "to_box": 1}),
        ("on into a new box", {"box": 2, "first": 3, "last": 3, "new_box": True}),
    ):
        with isolated_home():
            _shelf()
            before = {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)}
            body = answers(
                checks,
                lambda second=second: capture_server.do_move_sections_batch({
                    "digests": _digests([1, 2]),
                    "moves": [{"box": 1, "first": 1, "last": 1, "to_box": 2}, second],
                }),
                f"a draft that takes a section {label} confirms",
            )
            if body is None:
                continue
            if answers(
                checks,
                lambda body=body: capture_server.do_undo_section_move({"move": body["move"]}),
                f"Undo of a section taken {label} answers",
            ) is None:
                continue
            checks.equal(
                {b: capture_server._box_digest(Store().read().inventory, b) for b in (1, 2)},
                before,
                f"and Undo of a section taken {label} puts both boxes back exactly",
            )
            if body["created"] is not None:
                checks.ok(
                    Store().read().inventory.box(body["created"]) is None,
                    "and the box the draft made is gone",
                )
            capture_server.do_mark_sold(1, 1, {"cid": cid_at(1, 1)})
            answers(
                checks,
                lambda: capture_server.do_mark_sold(1, 1, {"cid": cid_at(1, 1), "undo": True}),
                f"and a sale of a card taken {label} can still be undone",
            )

    # AFTER A MOVE AND ITS UNDO, a sale or a retirement of those cards can still be undone.
    with isolated_home():
        _shelf()
        body = capture_server.do_move_sections_batch({
            "digests": _digests([1, 2]),
            "moves": [{"box": 1, "first": 1, "last": 1, "to_box": 2}],
        })
        capture_server.do_undo_section_move({"move": body["move"]})
        for index, what, leave, back in (
            (4, "a sale of a card that never moved", capture_server.do_mark_sold, {}),
            (1, "a sale of a card a Map move and Undo touched", capture_server.do_mark_sold, {}),
            (2, "a retirement of a card a Map move and Undo touched", capture_server.do_retire, {"reason": "damaged"}),
        ):
            was = Store().read().inventory.cards[f"1/{index}"].state
            leave(1, index, {"cid": cid_at(1, index), **back})
            if answers(
                checks,
                lambda leave=leave, index=index: leave(1, index, {"cid": cid_at(1, index), "undo": True}),
                f"{what} can be undone",
            ) is not None:
                checks.equal(
                    Store().read().inventory.cards[f"1/{index}"].state, was,
                    f"and undoing {what} puts the card back as it was",
                )

    # A CONFIRM AND ITS UNDO LOOK ONLY AT THE BOXES THE MOVE TOUCHED (D264). The map sends a
    # digest for every box it drew, so a third box is in every draft below.
    move_one = [{"box": 1, "first": 2, "last": 2, "to_box": 2, "before": 2}]

    def _third() -> None:
        _shelf()
        capture_server.do_create_box({"box": 3, "name": "Elsewhere"})
        with Store().write() as snapshot:
            card = master.Card(box=3, index=1, cid=fake_cid("shelf-3-1"))
            snapshot.inventory.record_capture(card)

    with isolated_home():
        _third()
        digests = _digests([1, 2, 3])
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        answers(
            checks,
            lambda: capture_server.do_move_sections_batch({"digests": digests, "moves": move_one}),
            "a sale in a box the draft moves nothing in does not block Confirm",
        )

    with isolated_home():
        _third()
        body = capture_server.do_move_sections_batch({"digests": _digests([1, 2, 3]), "moves": move_one})
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        answers(
            checks,
            lambda: capture_server.do_undo_section_move({"move": body["move"]}),
            "a sale in a box the move never touched does not block Undo",
        )

    with isolated_home():
        _third()
        body = capture_server.do_move_sections_batch({"digests": _digests([1, 2, 3]), "moves": move_one})
        capture_server.do_mark_sold(2, 1, {"cid": cid_at(2, 1)})
        refusal(
            checks,
            lambda: capture_server.do_undo_section_move({"move": body["move"]}),
            "box_changed_since",
            "a sale in a box the move did touch still blocks Undo",
        )

    from store import rows

    # THE REPLY DOES NOT SCAN THE STORE ONCE PER HELD SKU. Same cards and same moves, with one
    # listed SKU against ten: the count of card scans is the same, for Confirm and for Undo.
    scans = {}
    for held in (1, 10):
        with isolated_home():
            _shelf()
            listed = [(1, i) for i in range(4, 10)] + [(2, i) for i in range(1, 5)]
            with Store().write() as snapshot:
                for at, (box, index) in enumerate(listed[:held]):
                    sku = f"77000{at:02d}"
                    snapshot.inventory.cards[f"{box}/{index}"].sku = sku
                    snapshot.inventory.listing(sku, condition="Near Mint").set(master.PUSHED, 1)
            digests = _digests([1, 2])
            asked: List[int] = []
            real = rows.Rows.select

            def counting(self, *args, _asked=asked, _real=real, **kwargs):
                _asked.append(1)
                return _real(self, *args, **kwargs)

            with mock.patch.object(rows.Rows, "select", counting):
                body = capture_server.do_move_sections_batch(
                    {"digests": digests, "moves": [{"box": 1, "first": 1, "last": 1, "to_box": 2}]}
                )
                confirmed = len(asked)
                capture_server.do_undo_section_move({"move": body["move"]})
            scans[held] = (confirmed, len(asked) - confirmed)
    checks.equal(scans[10][0], scans[1][0], "Confirm scans the cards no more often with ten held SKUs than with one")
    checks.equal(scans[10][1], scans[1][1], "Undo scans the cards no more often with ten held SKUs than with one")


def check_move_receipt_lines(checks: Checks) -> None:
    """a section move's receipt says what the move owes (5.4).

    `receipt.owed` names how many moved cards open orders want. `receipt.next_capture` names
    the section the next capture joins, when the moved section was its box's last. Each is
    absent (None, empty) at zero. Both routes carry them: single move and Confirm batch.
    """
    from store import orders as order_store

    checks.note("")
    checks.note("BOX MAP — the receipt's owed and next-capture lines")

    def owe(sku: str, quantity: int, status: str = "Pending") -> None:
        with Store().write() as snapshot:
            snapshot.ledger.ingest([order_store.OrderRecord(
                source="TCGplayer", number=f"O-{sku}", status=status,
                placed_at="2026-08-28T10:00:00+00:00",
                lines=[order_store.OrderLine(sku=sku, quantity=quantity)],
            )])

    def sku_cards(box: int, indices: List[int], sku: str) -> None:
        with Store().write() as snapshot:
            for index in indices:
                snapshot.inventory.cards[master.position_key(box, index)].sku = sku

    with isolated_home():
        _shelf()
        # Origins' Uncommons are cards 4-7. Three carry SKU 111, and an order owes two.
        sku_cards(1, [4, 5, 6], "111")
        owe("111", 2)
        body = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2})
        checks.equal(
            body["receipt"]["owed"],
            "2 of these cards are owed to open orders. The orders stay as they are.",
            "OWED: three copies moved, two owed, so the receipt says two",
        )
        checks.equal(body["receipt"]["next_capture"], [], "a middle section moved: no next-capture line")

    with isolated_home():
        _shelf()
        sku_cards(1, [4], "111")
        owe("111", 1, status="Canceled")
        body = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2})
        checks.equal(body["receipt"]["owed"], None, "OWED ABSENT: a canceled order is not open, so no line")

    with isolated_home():
        _shelf()
        sku_cards(1, [8], "111")
        owe("111", 3)
        body = _drag_sections(1, {"first": 3, "last": 3, "to_box": 2})
        checks.equal(
            body["receipt"]["owed"],
            "1 of these cards is owed to an open order. The orders stay as they are.",
            "OWED: one copy moved, said in the singular",
        )
        checks.equal(
            body["receipt"]["next_capture"],
            ["The next card you capture in Origins joins Uncommons, Section 2. "
             "Press S first to start a new section."],
            "NEXT CAPTURE: Rares was Origins' last section, so the next capture joins Uncommons",
        )

    with isolated_home():
        _shelf()
        sku_cards(1, [1], "222")
        owe("222", 1)
        body = capture_server.do_move_sections_batch({
            "digests": _digests([1, 2]),
            "moves": [
                {"box": 1, "first": 3, "last": 3, "to_box": 2},
                {"box": 1, "first": 1, "last": 1, "to_box": 2},
            ],
        })
        checks.equal(
            body["receipt"]["owed"],
            "1 of these cards is owed to an open order. The orders stay as they are.",
            "BATCH OWED: the Confirm route carries the line too",
        )
        checks.equal(
            body["receipt"]["next_capture"],
            ["The next card you capture in Origins joins Uncommons, Section 1. "
             "Press S first to start a new section."],
            "BATCH NEXT CAPTURE: read off the box as the draft left it",
        )

    with isolated_home():
        _shelf()
        # A line stood down owes nothing, so its cards are not counted (`walkplan.demand`).
        # A second open line keeps the order itself open, so only the line's own `closed` can say no.
        sku_cards(1, [4, 5], "333")
        with Store().write() as snapshot:
            snapshot.ledger.ingest([order_store.OrderRecord(
                source="TCGplayer", number="O-333", status="Pending",
                placed_at="2026-08-28T10:00:00+00:00",
                lines=[order_store.OrderLine(sku="333", quantity=2),
                       order_store.OrderLine(sku="999", quantity=1)],
            )])
            snapshot.ledger.close_line(
                order_store.order_key("TCGplayer", "O-333"), "333", order_store.CLOSE_NOT_SHIPPING
            )
        body = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2})
        checks.equal(body["receipt"]["owed"], None, "STOOD DOWN: a closed line is not counted")

    with isolated_home():
        _shelf()
        # Three copies are owed and one is already pulled, so two are outstanding.
        sku_cards(1, [4, 5, 6], "444")
        owe("444", 3)
        with Store().write() as snapshot:
            snapshot.ledger.record_pull(order_store.order_key("TCGplayer", "O-444"), "444", ["PULLED-1"])
        body = _drag_sections(1, {"first": 2, "last": 2, "to_box": 2})
        checks.equal(
            body["receipt"]["owed"],
            "2 of these cards are owed to open orders. The orders stay as they are.",
            "PARTLY PICKED: only the outstanding copies count",
        )

    with isolated_home():
        _shelf()
        sku_cards(1, [4], "555")
        owe("555", 5)
        body = capture_server.do_move_sections_batch({
            "digests": _digests([1, 2]),
            "moves": [
                {"box": 1, "first": 2, "last": 2, "to_box": 2},
                {"box": 2, "first": 3, "last": 3, "to_box": 1},
            ],
        })
        checks.equal(
            body["receipt"]["owed"],
            "1 of these cards is owed to an open order. The orders stay as they are.",
            "ONE CARD MOVED TWICE IN A DRAFT counts once, never twice",
        )

    with isolated_home():
        _shelf()
        body = _drag_sections(1, {"first": 1, "last": 1, "to_box": 1})
        checks.equal(
            body["receipt"]["next_capture"],
            ["The next card you capture in Origins joins Commons, Section 3. "
             "Press S first to start a new section."],
            "SAME-BOX MOVE TO THE END: the moved section is now last, so the next capture joins it",
        )


def check_empty_section_starts(checks: Checks) -> None:
    """An empty section starts at the cards before it plus one (D58), so the capture screen's
    "next card" for it is that start plus zero. The defect: a departed record (sold or retired)
    right before a trailing divider counted as a card, so the empty section started one too
    high (card 498 where the next capture is card 497). Unused keys past the last record are
    planned room (I5), so a divider past another empty section keeps its planned number."""
    checks.note("")
    checks.note("EMPTY SECTION STARTS - an empty section starts after the last card on hand")
    sparse = (1, 2, 3, 4, 10, 11, 12, 20)  # 8 cards on hand, gaps in the index

    def spans(layout, occupied):
        return [
            (s["section"], s["start"], s["count"])
            for s in capture_server._section_spans(1, layout, len(occupied), occupied)
        ]

    checks.equal(
        spans((1, 5, 21, 30), sparse), [(1, 1, 4), (2, 5, 4), (3, 9, 0), (4, 18, 0)],
        "(a) two trailing empty sections: the first starts after the cards on hand, the "
        "second keeps its planned number (section 3 plans 9 cards, so 18)",
    )
    checks.equal(
        spans((1, 5, 21), sparse), [(1, 1, 4), (2, 5, 4), (3, 9, 0)],
        "(b) one trailing empty section starts at the card count plus one",
    )
    checks.equal(
        spans((1, 5, 13, 21), sparse), [(1, 1, 4), (2, 5, 3), (3, 8, 1), (4, 9, 0)],
        "(c) a middle empty section starts at the cards before it plus one",
    )
    checks.equal(
        spans((1, 5, 13, 15, 21), sparse),
        [(1, 1, 4), (2, 5, 3), (3, 8, 0), (4, 8, 1), (5, 9, 0)],
        "(c) an empty section between two filled ones starts at the cards before it plus one",
    )
    checks.equal(
        spans((1, 5, 13), sparse), [(1, 1, 4), (2, 5, 3), (3, 8, 1)],
        "(d) control: no empty section, nothing changes",
    )
    # THE RULE BOTH WAYS. Key 21 is a record in the box (an order covering every record,
    # on-hand keys plus 21) and the divider is at 22. A departed record is not a card
    # (D58), so it adds nothing and the empty section starts at 9. The same layout with no
    # record at 21 has an unused key there, which is planned room (I5, a planned divider
    # keeps its card number), so it starts at 10.
    def spans_in(layout, keys):
        order = master.BoxOrder(tuple((k, float(k)) for k in sorted(keys)))
        return [
            (s["section"], s["start"], s["count"])
            for s in capture_server._section_spans(1, layout, len(sparse), sparse, order=order)
        ]

    checks.equal(
        spans_in((1, 5, 22), sparse + (21,)), [(1, 1, 4), (2, 5, 4), (3, 9, 0)],
        "(e) a trailing empty section after a departed record starts at the cards on hand "
        "plus one, not one past it",
    )
    checks.equal(
        spans_in((1, 5, 22), sparse), [(1, 1, 4), (2, 5, 4), (3, 10, 0)],
        "(e) control: with no record at key 21 it is planned room and the number is kept",
    )

    # A REMOVE DELETES THE RECORD (D10), so no departed record stands for its place. After a middle card is
    # removed, the divider that S put in sends the start that the next card takes: the cards on hand plus one.
    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            capture_server.do_capture(capture_payload(1))
        capture_server.do_open_section(1, dict())
        capture_server.do_remove_card(1, 2, {"cid": cid_at(1, 2)})

        def last(row):
            span = row["sections_detail"][-1]
            return (row["on_hand"], span["section"], span["start"], span["count"])

        checks.equal(
            last(capture_server.do_boxes()["boxes"][0]), (2, 2, 3, 0),
            "(f) a middle card removed after S: the empty last section starts at the next card, 3",
        )
        capture_server.do_capture(capture_payload(1))
        checks.equal(
            last(capture_server.do_boxes()["boxes"][0]), (3, 2, 3, 1),
            "(f) control, a middle card: the next capture goes behind the divider, as card 3",
        )

    # The same for the NEWEST card: its removal releases the number, so the divider must not count its place.
    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            capture_server.do_capture(capture_payload(1))
        capture_server.do_open_section(1, dict())
        capture_server.do_remove_card(1, 3, {"cid": cid_at(1, 3)})
        checks.equal(
            last(capture_server.do_boxes()["boxes"][0]), (2, 2, 3, 0),
            "(f) the newest card removed after S: the empty last section starts at the next card, 3",
        )
        capture_server.do_capture(capture_payload(1))
        checks.equal(
            last(capture_server.do_boxes()["boxes"][0]), (3, 2, 3, 1),
            "(f) control, the newest card: the next capture goes behind the divider, as card 3",
        )

    # What a delete of the newest card does to the dividers, and to the U that follows an S.
    def shelf(cards):
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(cards):
            capture_server.do_capture(capture_payload(1))

    def layout():
        return list(Store().read().inventory.box(1).sections)

    def answered(call):
        """What the call answers, or the name of its refusal, so a refusal fails the check and does not end it."""
        try:
            return call()
        except Exception as err:  # noqa: BLE001
            return type(err).__name__

    def s_after_first():
        token = Store().read().inventory.layout_token(1)
        capture_server.do_open_section(1, {"after": "1", "layout_token": token})

    def remove(index):
        return answered(lambda: capture_server.do_remove_card(1, index, {"cid": cid_at(1, index)}))

    def undo_capture(index):
        return capture_server.do_delete_card(1, index, cid_at(1, index))

    # The capture undo, with no dividers editor between: it moves the divider and says so.
    with isolated_home():
        shelf(3)
        capture_server.do_open_section(1, dict())
        said = undo_capture(3)
        checks.equal(
            (layout(), said.get("dividers_moved")), ([1, 3], [{"from": "4", "to": "3"}]),
            "(g) the capture of the newest card undone after S: the divider comes down and the answer names the move",
        )

    # A PLANNED DIVIDER is a typed one. The next card goes in behind it, and the delete of that card keeps the plan.
    for cards, planned, delete in ((5, 51, undo_capture), (3, 5, remove)):
        with isolated_home():
            shelf(cards)
            with Store().write() as snapshot:
                snapshot.inventory.set_sections(1, [1, planned])
            capture_server.do_capture(capture_payload(1))
            scope = last(capture_server.do_boxes()["boxes"][0])
            delete(cards + 1)
            checks.equal(
                (scope[3], layout()), (1, [1, planned]),
                f"(h) a card captured behind the planned divider {planned} and deleted: the divider stays",
            )

    # S behind that card too: the delete moves neither divider, so the typed one is not halved and U keeps it.
    for delete in (undo_capture, remove):
        with isolated_home():
            shelf(5)
            with Store().write() as snapshot:
                snapshot.inventory.set_sections(1, [1, 51])
            capture_server.do_capture(capture_payload(1))
            capture_server.do_open_section(1, dict())
            said = delete(6)
            kept = (layout(), said.get("dividers_moved"))
            undone = answered(lambda: capture_server.do_close_section(1, "52") and layout())
            checks.equal(
                (kept, undone), (([1, 51, 52], None), [1, 51]),
                f"(h) {delete.__name__} of the card behind a planned divider with S behind it: "
                "no divider moves, and U keeps the planned one",
            )

    # Only the card that went in behind the plan holds still: a later card's delete brings the S divider down.
    with isolated_home():
        shelf(5)
        with Store().write() as snapshot:
            snapshot.inventory.set_sections(1, [1, 51])
        capture_server.do_capture(capture_payload(1))
        capture_server.do_capture(capture_payload(1))
        capture_server.do_open_section(1, dict())
        remove(7)
        checks.equal(
            layout(), [1, 51, 52],
            "(h) control, a second card behind the planned divider removed: the S divider comes down",
        )

    # TWO EMPTY SECTIONS behind the newest card: they cannot share a key, so the front one goes halfway down.
    with isolated_home():
        shelf(3)
        capture_server.do_open_section(1, dict())
        s_after_first()
        remove(3)
        checks.equal(
            layout(), [1, 2.5, 3],
            "(i) the newest card removed behind two empty sections: the front divider goes halfway down",
        )

    # U AFTER S reads past the move that the delete made.
    with isolated_home():
        shelf(3)
        capture_server.do_open_section(1, dict())
        remove(3)
        undone = answered(lambda: capture_server.do_close_section(1, "3") and layout())
        checks.equal(
            undone, [],
            "(j) S on an undeclared box, the newest card removed, then U: the box holds no declared section again",
        )

    with isolated_home():
        shelf(3)
        capture_server.do_open_section(1, dict())
        s_after_first()
        remove(3)
        middle = master.divider_key(layout()[1])
        undone = answered(lambda: capture_server.do_close_section(1, middle) and layout())
        checks.equal(
            undone, [1, 3],
            "(j) S behind a pick, the newest card removed, then U: the divider of that S still goes",
        )

    # A screen that did not see the delete names the divider by the key that S answered with.
    for deletes in ((3,), (3, 2)):
        with isolated_home():
            shelf(3)
            capture_server.do_open_section(1, dict())
            made = master.divider_key(layout()[-1])
            for index in deletes:
                remove(index)
            scope = master.divider_key(layout()[-1])
            undone = answered(lambda made=made: capture_server.do_close_section(1, made) and layout())
            checks.equal(
                (scope != made, undone), (True, []),
                f"(j) S, then the newest card removed {len(deletes)} time(s) elsewhere, then U by the old key",
            )

    with isolated_home():
        shelf(3)
        capture_server.do_open_section(1, dict())
        s_after_first()
        made = master.divider_key(layout()[1])
        remove(3)
        scope = master.divider_key(layout()[1])
        undone = answered(lambda: capture_server.do_close_section(1, made) and layout())
        checks.equal(
            (scope != made, undone), (True, [1, 3]),
            "(j) S behind a pick, the newest card removed elsewhere, then U by the old key",
        )

    # A rewrite with no line of its own between S and the delete: an old key names no divider any more.
    lines = [
        {"freed": True, "sections_from": [1.0, 2.0, 4.0], "sections_to": [1.0, 2.0, 3.0]},
        {"sections_from": [1.0], "sections_to": [1.0, 4.0]},
    ]
    checks.equal(
        answered(lambda: master.made_before_deletes(lines, 4.0)[1]), 4.0,
        "(j) control: after a rewrite with no line, the asked key is not mapped onto another divider",
    )


def check_s_refuses_empty_last_section(checks: Checks) -> None:
    """S refuses while the last section holds no card ON HAND, so two empty sections in a row
    cannot exist (the owner's ruling). A departed record (sold, retired) is not in the box
    (D58, and `close_section`'s own rule), so it does not make the section non-empty. The
    store's `open_section` once counted any record's key, and a sold card behind the last
    divider let S write a second empty divider."""
    checks.note("")
    checks.note("S ON AN EMPTY LAST SECTION - refused unless a card on hand is behind the divider")

    def cap(box):
        capture_server.do_capture(capture_payload(box))

    def sections():
        return list(Store().read().inventory.box(1).sections)

    def press_s():
        try:
            capture_server.do_open_section(1, dict())
            return "opened"
        except master.SectionEmpty:
            return "SectionEmpty"

    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        checks.equal(press_s(), "opened", "control: the last section holds a card, S opens one")
        checks.equal(press_s(), "SectionEmpty", "a divider after the last card: S refuses")
        checks.equal(sections(), [1, 4], "and writes no second divider")

    for how in ("sold", "retired"):
        with isolated_home():
            capture_server.do_create_box(dict(box=1, name="A"))
            for _ in range(3):
                cap(1)
            capture_server.do_open_section(1, dict())
            cap(1)
            if how == "sold":
                capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid_at(1, 4)))
            else:
                capture_server.do_retire(1, 4, dict(dict(reason="lost"), cid=cid_at(1, 4)))
            before = sections()
            checks.equal(
                press_s(), "SectionEmpty",
                f"the only card behind the last divider is {how}: S refuses, the section is empty",
            )
            checks.equal(sections(), before, "and writes no second divider")


def _serve_divider_routes():
    """A `CaptureServer` on a thread, for the divider DELETE over the wire: `(httpd, thread, port)`."""
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, thread, httpd.server_address[1]


def _delete_divider(port, box: int, div, marker: bool = True):
    """`DELETE /boxes/<box>/sections?div=<div>`, with `&leaving=1` when `marker` is set: the
    query the Capture screen sends when it leaves a box (D010, "Leaving a box drops an empty
    last section no card was ever in"). `(status, body, headers)`."""
    query = f"div={div}" + ("&leaving=1" if marker else "")
    return http_request(port, "DELETE", f"/boxes/{box}/sections?{query}")


def _move_before_the_close(how: str, cid: str):
    """The change a race row makes just before `do_close_section` takes its write lock."""
    def move():
        if how == "moved within the box before the close":
            capture_server.do_move_range(1, _with_range_cids(1, dict(
                indices=[4], to_box=1, section_end=1,
                layout_token=Store().read().inventory.layout_token(1))))
        elif how == "moved out before the close":
            capture_server.do_move_cards(
                1, dict(to_box=2, **back_of(2), indices=[4], cid=[cid]))
    return move


def _delete_divider_after_change(box: int, made, gap):
    """DELETE the divider with `gap` run once, on entry to the first write lock the close takes.
    The history read happens under that lock, after `gap` has run, so the read sees `gap`'s write."""
    store_cls = type(Store())
    real_write = store_cls.write
    pending = [gap]

    def write_after_the_gap(self, *args, **kwargs):
        if pending:
            pending.pop()()
        return real_write(self, *args, **kwargs)

    store_cls.write = write_after_the_gap
    httpd, thread, port = _serve_divider_routes()
    try:
        return _delete_divider(port, box, made)
    finally:
        store_cls.write = real_write
        httpd.shutdown()
        thread.join(timeout=5)


def check_leaving_box_keeps_a_card_behind(checks: Checks) -> None:
    """D010: leaving a box drops its empty last section only on proof that nothing was written to
    the box after S added the divider. A departed record still holds its slot, so a sale, a move
    out, or a move within the box keeps the section. A later history line of the box keeps it too,
    even when no card is left behind the divider: a capture undone, a removal, or a move or a
    section move and its undo. The screen asks with `leaving=1`, and the store refuses 409
    `divider_built_on`. Without the marker the route keeps U's own rule, so U still removes a
    divider a sale emptied."""
    checks.note("")
    checks.note("LEAVING A BOX - a divider with a record ever behind it stays")

    def cap(box):
        capture_server.do_capture(capture_payload(box))

    # The rows in `empty_last` press S with no card behind the divider, so the section is empty when
    # the leave is sent. Their history line after S is what keeps it: a move in and its undo, or a
    # section move and its undo. Two of them bring a card in from box 2 by a move, and the third
    # moves box 1's own card 3 into the empty section.
    from_box_two = ("moved in, then moved back", "section moved in, then moved back")
    empty_last = from_box_two + ("section moved within the box into the empty last section, then moved back",)
    for how in (
        "sold", "moved out", "moved within the box", "captured, then undone",
        "moved out and back, then sold", "moved within the box and back, then sold",
        "removed in Manage box", *empty_last,
    ):
        with isolated_home():
            capture_server.do_create_box(dict(box=1, name="A"))
            capture_server.do_create_box(dict(box=2, name="B"))
            for _ in range(3):
                cap(1)
            made = capture_server.do_open_section(1, dict())["sections"][-1]
            cid = None
            if how not in empty_last:
                cap(1)  # the card that stands behind the divider
                cid = cid_at(1, 4)
            elif how in from_box_two:
                cap(2)  # the card that moves in
            if how == "sold":
                capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid))
            elif how == "moved out":
                capture_server.do_move_cards(1, dict(to_box=2, **back_of(2), indices=[4], cid=[cid]))
            elif how == "moved within the box":
                # Card 4 moves within box 1, to just after card 3: it stands in front of the divider now,
                # and the move's own history line, written after S, is what keeps the divider.
                capture_server.do_move_range(1, _with_range_cids(1, dict(
                    indices=[4], to_box=1, section_end=1,
                    layout_token=Store().read().inventory.layout_token(1))))
            elif how == "captured, then undone":
                # U on the newest capture deletes its record, and no move names the card.
                capture_server.do_delete_card(1, 4, cid)
            elif how == "moved out and back, then sold":
                # The move's own undo puts the card back, and the sale takes it off the shelf.
                capture_server.do_move_cards(1, dict(to_box=2, **back_of(2), indices=[4], cid=[cid]))
                capture_server.do_move_card(1, 4, dict(dict(undo=True), cid=cid))
                capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid))
            elif how == "moved within the box and back, then sold":
                # The within-box move undone with its own record, then the sale.
                moved = capture_server.do_move_range(1, _with_range_cids(1, dict(
                    indices=[4], to_box=1, section_end=1,
                    layout_token=Store().read().inventory.layout_token(1))))
                capture_server.do_undo_section_move({"move": moved["move"]})
                capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid))
            elif how == "removed in Manage box":
                # Manage box removes the one card behind the divider. Nothing undoes it.
                capture_server.do_remove_card(1, 4, {"cid": cid})
            elif how == "moved in, then moved back":
                # Box 2's card lands behind box 1's divider, and the move's undo takes it out again.
                arrived = cid_at(2, 1)
                capture_server.do_move_cards(2, dict(to_box=1, **back_of(1), indices=[1], cid=[arrived]))
                capture_server.do_move_card(2, 1, dict(dict(undo=True), cid=arrived))
            elif how == "section moved in, then moved back":
                # The same card, brought in by a section move, and the section move's undo takes it out.
                moved = capture_server.do_move_range(2, _with_range_cids(2, dict(
                    indices=[1], to_box=1, section_end=2,
                    layout_token=Store().read().inventory.layout_token(1))))
                capture_server.do_undo_section_move({"move": moved["move"]})
            elif how == "section moved within the box into the empty last section, then moved back":
                # Card 3 moves from section 1 into the empty last section, and the undo takes it back.
                moved = capture_server.do_move_range(1, _with_range_cids(1, dict(
                    indices=[3], to_box=1, section_end=2,
                    layout_token=Store().read().inventory.layout_token(1))))
                capture_server.do_undo_section_move({"move": moved["move"]})
            # THE SCOPE, BEFORE THE ANSWER (P7): the divider this leave sends is still the box's
            # last one, and a row that needs an empty section says so.
            checks.equal(
                float(Store().read().inventory.dividers_of(1)[-1]), float(made),
                f"scope, with its one card {how}: the divider the leave sends is still the box's last one",
            )
            if how in empty_last:
                checks.equal(
                    Store().read().inventory.layout_of(1)[-1]["slots"], [],
                    f"scope, with its one card {how}: the last section holds no card when the leave is sent",
                )
            stored = list(Store().read().inventory.box(1).sections)
            httpd, thread, port = _serve_divider_routes()
            try:
                status, body, _ = _delete_divider(port, 1, made)
            finally:
                httpd.shutdown()
                thread.join(timeout=5)
            checks.equal(
                (status, error_code(body)), (409, "divider_built_on"),
                f"leaving a box after S, with its one card {how}: the drop is refused, so the section stays",
            )
            checks.equal(
                list(Store().read().inventory.box(1).sections), stored,
                f"and the divider stays, the card {how}",
            )

    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        made = capture_server.do_open_section(1, dict())["sections"][-1]
        cap(1)
        capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid_at(1, 4)))
        httpd, thread, port = _serve_divider_routes()
        try:
            status, _, _ = _delete_divider(port, 1, made, marker=False)
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        checks.equal(
            status, 200,
            "control: U without the leaving marker keeps its own rule, so a sale behind S's divider does not stop it",
        )

    with isolated_home():
        # The pin of U's undeclared case through the leaving route: S on an undeclared box, then
        # leaving it, returns the box to `[]`, not to the `[1]` a bare S layout would leave.
        capture_server.do_create_box(dict(box=2, name="B"))
        cap(2)
        made = capture_server.do_open_section(2, dict())["sections"][-1]
        httpd, thread, port = _serve_divider_routes()
        try:
            status, body, _ = _delete_divider(port, 2, made)
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        checks.equal(
            (status, json.loads(body).get("sections")), (200, []),
            "S on an undeclared box, then leaving it: the drop returns the box to no declared sections, `[]`",
        )

    # A CHANGE JUST BEFORE THE CLOSE. A card that stood behind the divider and is moved within the
    # box, or out of it, just before the close takes its write lock must still refuse the drop as
    # its place stands after that move. The controls leave the card where the write itself sees
    # it: moved out, where its tombstone is the slot the write reads, or left alone. These rows do
    # not show that the history read sits under the write lock: a read taken before the lock gives
    # the same verdict on them.
    for how in ("moved within the box before the close", "moved out before the close", "nothing moves before the close"):
        with isolated_home():
            capture_server.do_create_box(dict(box=1, name="A"))
            capture_server.do_create_box(dict(box=2, name="B"))
            for _ in range(3):
                cap(1)
            made = capture_server.do_open_section(1, dict())["sections"][-1]
            cap(1)
            status, body, _ = _delete_divider_after_change(
                1, made, _move_before_the_close(how, cid_at(1, 4)))
            checks.equal(
                (status, error_code(body)), (409, "divider_built_on"),
                f"a card behind the divider, {how}: the drop refuses, as a read after the move sees the card's place",
            )

    # A DIVIDER KEY REUSED. The first S makes a divider at card 4, and a capture lands behind it.
    # Manage box removes that card, and U takes the divider out. A second S makes a divider with
    # the same key. Nothing in the box was written after that second S, so leaving the box drops
    # the new empty section. The clock is synthetic, so each write's stamp is fixed. The proof
    # reads the order the writes ran in, not the stamps. (A capture undo is not used here: it
    # answers only inside the open sitting, which reads the real clock.)
    ticks = itertools.count()
    start = datetime(2026, 12, 20, 3, 0, 0, tzinfo=timezone.utc)

    def stamp() -> str:
        return (start + timedelta(seconds=next(ticks))).isoformat(timespec="milliseconds")

    def last_section_on_hand(box: int) -> list:
        """The cards on hand in the box's last section. A departed record still holds its slot."""
        inventory = Store().read().inventory
        return [at for at in inventory.layout_of(box)[-1]["slots"] if inventory._on_hand(box, at)]

    def leave_last(box: int) -> Tuple[int, str]:
        """The Capture screen leaving `box`: DELETE its last divider with `leaving=1`. `(status, body)`."""
        div = master.divider_key(Store().read().inventory.dividers_of(box)[-1])
        httpd, thread, port = _serve_divider_routes()
        try:
            status, body, _ = _delete_divider(port, box, div)
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        return status, body

    def reused_divider_key(then_insert: bool) -> None:
        """The first S makes a divider at card 4, and a capture lands behind it. Manage box removes
        that card, and U takes the divider out. A second S makes a divider with the same key.
        `then_insert` also moves box 2's card into box 1's first section, a write made to the box
        after the second S. Runs under the caller's home and clock."""
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        first = capture_server.do_open_section(1, dict())["sections"][-1]
        cap(1)
        capture_server.do_remove_card(1, 4, {"cid": cid_at(1, 4)})
        httpd, thread, port = _serve_divider_routes()
        try:
            status, _, _ = _delete_divider(port, 1, first, marker=False)
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        checks.equal(status, 200, "setup: U takes the first divider out once its card is gone")
        second = capture_server.do_open_section(1, dict())["sections"][-1]
        checks.equal(float(second), float(first), "scope: the second S makes the same divider key the first one had")
        if then_insert:
            capture_server.do_create_box(dict(box=2, name="B"))
            cap(2)
            capture_server.do_move_range(2, _with_range_cids(2, dict(
                indices=[1], to_box=1, before_card=1,
                layout_token=Store().read().inventory.layout_token(1),
            )))
        checks.equal(last_section_on_hand(1), [], "scope: the new last section holds no card when the leave is sent")

    with isolated_home(), mock.patch.object(master, "now", stamp):
        reused_divider_key(then_insert=False)
        status, body = leave_last(1)
        checks.equal(
            (status, json.loads(body).get("sections")), (200, []),
            "a divider key reused after U then S: the new empty section goes, as nothing in the box was written after this S",
        )

    # KEEP ROWS. Each leave below follows a change to the box after its card left. The drop
    # needs the box to hold nothing since the divider was made, so each of these keeps the section.
    with isolated_home():
        # Reorder: the card behind the middle divider is removed, leaving that section empty, and the
        # last section moves in front of it, so the emptied section is last again. (A move to the
        # near end drops an emptied last section, so the emptied one must not move.)
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        capture_server.do_open_section(1, dict())
        cap(1)
        capture_server.do_open_section(1, dict())
        cap(1)
        capture_server.do_remove_card(1, 4, {"cid": cid_at(1, 4)})
        _drag_sections(1, {"first": 3, "last": 3, "to_box": 1, "before": 2})
        checks.equal(len(Store().read().inventory.layout_of(1)), 3, "scope: three sections after the reorder")
        checks.equal(last_section_on_hand(1), [], "scope: the reordered last section holds no card")
        status, body = leave_last(1)
        checks.equal(
            (status, error_code(body)), (409, "divider_built_on"),
            "sections reordered in one box after the only card left: the drop is refused, so the section stays",
        )

    for how in ("sold", "captured, then undone"):
        with isolated_home():
            # The merge carries the emptied last section into box 2, and the leave is box 2's.
            capture_server.do_create_box(dict(box=1, name="A"))
            capture_server.do_create_box(dict(box=2, name="B"))
            for _ in range(3):
                cap(1)
            capture_server.do_open_section(1, dict())
            cap(1)
            if how == "sold":
                capture_server.do_mark_sold(1, 4, dict(dict(), cid=cid_at(1, 4)))
            else:
                capture_server.do_delete_card(1, 4, cid_at(1, 4))
            _drag_sections(1, {"first": 1, "last": 2, "to_box": 2})
            checks.equal(len(Store().read().inventory.dividers_of(2)), 2, f"scope, after {how}: the merge carries both dividers")
            checks.equal(last_section_on_hand(2), [], f"scope, after {how}: the merged last section holds no card")
            status, body = leave_last(2)
            checks.equal(
                (status, error_code(body)), (409, "divider_built_on"),
                f"a box merged into another after a card {how}: the drop is refused, so the section stays",
            )

    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            cap(1)
        # A fraction under card 3's key makes the next divider a fraction too, so the re-space
        # has a key to renumber. Without it every key is already whole, and nothing moves.
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(1, 3)].order = 3 - 5e-4
        capture_server.do_open_section(1, dict())
        cap(1)
        capture_server.do_delete_card(1, 4, cid_at(1, 4))
        checks.ok(_force_respace(1), "scope: the re-space moves the box's divider keys")
        checks.equal(last_section_on_hand(1), [], "scope: the re-spaced last section holds no card")
        status, body = leave_last(1)
        checks.equal(
            (status, error_code(body)), (409, "divider_built_on"),
            "a capture undone, then a re-space: the drop is refused, so the section stays",
        )

    with isolated_home(), mock.patch.object(master, "now", stamp):
        reused_divider_key(then_insert=True)
        status, body = leave_last(1)
        checks.equal(
            (status, error_code(body)), (409, "divider_built_on"),
            "a Manage box card insert elsewhere after a new divider on an old key: the drop is refused, so the section stays",
        )


def check_leaving_box_drops_typed_ahead(checks: Checks) -> None:
    """D010: "A divider typed ahead in Manage box also goes." A divider past the card count,
    with no card ever behind it, is an empty last section that S never made. Leaving the box
    takes it out, as the S-made one goes."""
    checks.note("")
    checks.note("LEAVING A BOX - a divider typed ahead in Manage box, with no card behind it, goes")
    with isolated_home():
        capture_server.do_create_box(dict(box=1, name="A"))
        for _ in range(3):
            capture_server.do_capture(capture_payload(1))
        capture_server.do_put_box(1, dict(sections=[1, 6]))
        httpd, thread, port = _serve_divider_routes()
        try:
            status, body, _ = _delete_divider(port, 1, 6)
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        # `[]` and `[1]` are both one section (D010: the front divider is every box's own), and
        # the store writes `[]`. The typed divider at 6 is what the drop must take out.
        checks.equal(
            (status, json.loads(body).get("sections")), (200, []),
            "a divider at card 6 on a three-card box, no card behind it: leaving the box takes it out",
        )


CHECKS = (
    check_box_map_safety, check_run_follows_cards_out_of_deleted_box, check_unfollowable_run_promises_nothing, check_section_moves, check_order_key_migration,
    check_per_card_order, check_card_moves, check_delete_after_placement,
    check_undo_keeps_paid_answers, check_front_of_box, check_card_move_refusals,
    check_divider_editor_keys, check_divider_keeps_departed_after_it,
    check_delete_keeps_dividers, check_merge_speed,
    check_r5_links_and_empty_sections, check_divider_anchor, check_capture_into_section,
    check_layout_batch, check_move_receipt_lines, check_empty_section_starts,
    check_s_refuses_empty_last_section, check_leaving_box_keeps_a_card_behind,
    check_leaving_box_drops_typed_ahead,
)


if __name__ == "__main__":
    # One check by name, for a red run: `python3 -m harness.tests.t7_box_map <check_name>`.
    # The harness runs every check in CHECKS; this runs the named one under a throwaway home,
    # and exits 1 when one of its assertions fails.
    import sys

    _checks = Checks()
    with isolated_home():
        globals()[sys.argv[1]](_checks)
    for line in _checks.lines:
        # A FAIL line starts at column 0, where a red run's classifier reads it as an assertion.
        print(line.lstrip() if line.lstrip().startswith("FAIL") else line)
    print(f"{_checks.failures} failed")
    sys.exit(1 if _checks.failures else 0)
