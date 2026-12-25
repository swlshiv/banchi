"""T7 group: the card aim. Every write that names a card by its position names its `cid` too.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in the
order `CHECK_ORDER` runs them.

The server refuses a card write whose `cid` is missing (`cid_required`), names no card
(`card_not_found`), reaches a card with no `cid` on file (`card_unnamed`) or reaches a different card
(`card_changed`). A refusal writes nothing. The aim answers before the state refusals, so a stale aim
on a sold card says `card_changed`, not `already_sold`.

Run checks by name: `python3 -m harness.tests.t7_store_and_seams check_aim_sold`. Each name picks the
checks whose function name holds it. A failing check prints a line that starts `FAIL` at the margin,
which is the line `bin/red-run` counts as an assert.
"""

from __future__ import annotations

import ast
import base64
import json

from contextlib import contextmanager
from pathlib import Path

from harness.tests import Checks
from harness.tests.t7.common import (
    CANDIDATES,
    QuietHandler,
    _spawn_server,
    answers,
    back_of,
    capture_payload,
    _seed_sku_table,
    entry,
    refusal,
    NO_CARD_CID,
    cid_at,
    error_code,
    fake_cid,
    isolated_home,
    request,
    tree_digest,
)
from server import capture_server
from store import master, queues
from store.session import Store

# ---------------------------------------------------------------- the table

# Every handler that writes to a card by its position, as (verb, the module-level regex that routes
# it). A row of this table is the check that aims that route. The membership check reads the handler
# source with `ast`, so a route added without a row fails, and a row whose route is gone fails.
POSITION_WRITE_ROUTES = {
    ("POST", "_SOLD_RE"): "sold",
    ("POST", "_RETIRE_RE"): "retire",
    ("POST", "_REMOVE_RE"): "remove",
    ("POST", "_MOVE_RE"): "move",
    ("POST", "_RESHOOT_RE"): "reshoot",
    ("POST", "_REVIEW_ANSWER_RE"): "answer",
    ("POST", "_REVIEW_STAND_DOWN_RE"): "stand-down",
    ("POST", "_CORRECT_RE"): "correct",
    ("POST", "_CONFIRM_RE"): "confirm",
    ("POST", "_TAKE_OFF_RE"): "take-off",
    ("PUT", "_INVENTORY_ITEM_RE"): "claims",
    ("DELETE", "_INVENTORY_ITEM_RE"): "undo",
}

# The field constants that name a position's index (or a list of them) must name `cid` too, or be
# listed here with the reason they write nothing. The list only shrinks.
FIELD_EXEMPT = {
    "ORDER_PULL_REFRESH_FIELDS": "a re-read of a pull's targets: it writes nothing",
    "ORDER_PULL_FIELDS": "the position rides inside each entry of `targets` (ORDER_PULL_TARGET_FIELDS "
                         "holds cid), and check_aim_pull refuses a stale entry",
    "ORDER_PULL_UNDO_FIELDS": "an undo names its targets, and each entry carries its cid "
                              "(ORDER_PULL_TARGET_FIELDS); t7/orders.py aims them",
}

# Rows the slice has not written yet. Each is a visible skip, never a silent drop.
UNBUILT_ROWS = {
    "card-aim-null-cid": "a stored NULL cid is repaired on open from the photograph (store/db.py), so a "
                         "card_unnamed refusal is not reachable through the store: a cleared cid "
                         "comes back the same on the next open, and a sale aimed at it answers 200",
}


# ---------------------------------------------------------------- helpers


def _stale() -> str:
    """A cid no card in these fixtures holds."""
    return fake_cid("card-aim-stale")


def _state_at(box: int, index: int):
    card = Store().read().inventory.cards.get(master.position_key(box, index))
    return None if card is None else card.state


def _jpeg_b64(seed: int) -> str:
    """A JPEG-shaped blob, distinct per seed. The server checks the magic bytes and does not decode."""
    return base64.b64encode(b"\xff\xd8\xff" + bytes([seed]) * 64).decode("ascii")


def _capture(checks: Checks, box: int, count: int) -> None:
    for _ in range(count):
        capture_server.do_capture(capture_payload(box))
    checks.ok(
        all(cid_at(box, index) != NO_CARD_CID for index in range(1, count + 1)),
        f"the fixture captures {count} card(s) into box {box}, each holding a cid",
    )


@contextmanager
def _home_and_server():
    """One store and one live handler on a loopback port, for one check. Both go on the way out."""
    with isolated_home() as home:
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        _spawn_server(httpd)
        try:
            yield home, httpd.server_address[1]
        finally:
            httpd.shutdown()
            httpd.server_close()


def _refused(checks: Checks, home: Path, port: int, verb: str, path: str, payload, expect, label: str) -> None:
    """One refused write: the status and the code, and not one byte of the store moved."""
    before = tree_digest(home)
    status, body, _ = request(port, verb, path, payload=payload)
    checks.equal((status, error_code(body)), expect, f"{label} answers {expect[0]} {expect[1]}")
    checks.ok(tree_digest(home) == before, f"{label} writes nothing")


def _digest(box: int):
    """The box's `content_digest`, as a screen reads it with `GET /boxes?with_digest=1`."""
    rows = capture_server.do_boxes(with_digest=True)["boxes"]
    return next((row["content_digest"] for row in rows if row["box"] == box), None)


def _unnamed(checks: Checks, home: Path, port: int, verb: str, path: str, payload, label: str) -> None:
    """A write that does not say what the screen read: refused, under any code, and nothing moved."""
    before = tree_digest(home)
    status, _, _ = request(port, verb, path, payload=payload)
    checks.ok(400 <= status < 500, f"{label} is refused", f"it answered {status}")
    checks.ok(tree_digest(home) == before, f"{label} writes nothing")


def _accepted(checks: Checks, port: int, verb: str, path: str, payload, label: str):
    """One write the aim lets through. Returns the parsed answer, or None when it was not 200."""
    status, body, _ = request(port, verb, path, payload=payload)
    checks.equal(status, 200, f"{label} answers 200")
    return None if status != 200 else json.loads(body or b"{}")


# ---------------------------------------------------------------- the table, read from the source


def _position_writes() -> set:
    """(verb, regex name) for every two-number position regex a write handler routes to.

    Read from `server/capture_server.py` with `ast`, so a route the table does not name is found
    without anyone listing it here first.
    """
    tree = ast.parse(Path(capture_server.__file__).read_text(encoding="utf-8"))
    patterns = {}
    for node in tree.body:
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Call)
            and getattr(node.value.func, "attr", "") == "compile"
            and node.value.args
            and isinstance(node.value.args[0], ast.Constant)
            and isinstance(node.value.args[0].value, str)
        ):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id.endswith("_RE"):
                    patterns[target.id] = node.value.args[0].value
    handler = next(
        node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "CaptureHandler"
    )
    writes = set()
    for method in handler.body:
        if isinstance(method, ast.FunctionDef) and method.name in ("do_POST", "do_PUT", "do_DELETE"):
            for node in ast.walk(method):
                if isinstance(node, ast.Name) and node.id in patterns and patterns[node.id].count(r"(\d+)") == 2:
                    writes.add((method.name[len("do_"):], node.id))
    return writes


def check_aim_table_lists_every_write(checks: Checks) -> None:
    """Every write handler on a card's position has a row in POSITION_WRITE_ROUTES, and every row is a handler.

    On the code as it stands, the table names every route, so this passes. It is the pin the mutant
    run goes red on: a route added with no row, or a row left behind after its route moved. Each row
    with no check of its own is a visible skip, and needs its reason in UNBUILT_ROWS.
    """
    checks.note("")
    checks.note("THE TABLE — every write that names a card by its position has a row")
    written = _position_writes()
    missing = sorted(written - set(POSITION_WRITE_ROUTES))
    gone = sorted(set(POSITION_WRITE_ROUTES) - written)
    checks.ok(not missing, "every write on a card's position is in the stale-aim table", f"no row for: {missing!r}")
    checks.ok(not gone, "every row of the stale-aim table is a write handler that still exists", f"no handler for: {gone!r}")
    for row in sorted(set(POSITION_WRITE_ROUTES.values())):
        built = f"check_aim_{row.replace('-', '_')}" in globals()
        checks.ok(
            built or f"card-aim-{row}" in UNBUILT_ROWS,
            f"the {row} row has its own check, or a named skip",
        )
    for name, reason in sorted(UNBUILT_ROWS.items()):
        checks.skip(name, reason)


# ---------------------------------------------------------------- one row per route


def check_aim_sold(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/sold, aimed by the card's cid (D10's sale)."""
    checks.note("")
    checks.note("SOLD — POST /inventory/<box>/<index>/sold, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 3)
        checks.ok(_state_at(3, 1) is not None, "the fixture holds a card at 3/1 before the sale")
        _refused(
            checks, home, port, "POST", "/inventory/3/1/sold", {"cid": _stale()},
            (409, "card_changed"), "a sale of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/sold", {},
            (400, "cid_required"), "a sale of 3/1 with no cid",
        )


def check_aim_retire(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/retire, aimed by the card's cid (D26's departure without a sale)."""
    checks.note("")
    checks.note("RETIRE — POST /inventory/<box>/<index>/retire, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 3)
        checks.ok(_state_at(3, 1) is not None, "the fixture holds a card at 3/1 before the retirement")
        _refused(
            checks, home, port, "POST", "/inventory/3/1/retire", {"reason": "damaged", "cid": _stale()},
            (409, "card_changed"), "a retirement of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/retire", {"reason": "damaged"},
            (400, "cid_required"), "a retirement of 3/1 with no cid",
        )


def check_aim_remove(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/remove, the mid-box delete, aimed by the card's cid (D10, ruling 1)."""
    checks.note("")
    checks.note("REMOVE — POST /inventory/<box>/<index>/remove, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 3)
        checks.ok(_state_at(3, 2) is not None, "the fixture holds a card at 3/2 before the remove")
        _refused(
            checks, home, port, "POST", "/inventory/3/2/remove", {"cid": _stale()},
            (409, "card_changed"), "a remove of 3/2 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/2/remove", {},
            (400, "cid_required"), "a remove of 3/2 with no cid",
        )


def check_aim_reshoot(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/photo, the re-shoot, aimed by the card's cid.

    The re-shoot's own `capture_id` names the new photograph, so it cannot be the aim.
    """
    checks.note("")
    checks.note("RE-SHOOT — POST /inventory/<box>/<index>/photo, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        checks.ok(_state_at(3, 1) is not None, "the fixture holds a card at 3/1 before the re-shoot")
        _refused(
            checks, home, port, "POST", "/inventory/3/1/photo",
            {"image": _jpeg_b64(7), "capture_id": "re-stale", "cid": _stale()},
            (409, "card_changed"), "a re-shoot of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/photo",
            {"image": _jpeg_b64(7), "capture_id": "re-no-aim"},
            (400, "cid_required"), "a re-shoot of 3/1 with no cid",
        )


def _recaptured(checks: Checks, port: int):
    """Box 3 holds card A at 3/2, which is undone, then card B recaptured into 3/2. Returns (A, B)."""
    _capture(checks, 3, 2)
    old_cid = cid_at(3, 2)
    _accepted(checks, port, "DELETE", f"/inventory/3/2?cid={old_cid}", None, "the undo of 3/2, aimed by its own cid,")
    capture_server.do_capture(capture_payload(3))
    new_cid = cid_at(3, 2)
    checks.ok(
        new_cid is not None and new_cid != old_cid,
        "the recapture takes index 2 with a different card, so the old cid names another card",
    )
    return old_cid, new_cid


def check_aim_undo(checks: Checks) -> None:
    """DELETE /inventory/<box>/<index>, the capture undo, after the position was recaptured.

    The old commit's undo names the position and nothing else, so a stale undo deletes the card that
    now sits there. Each refusal gets its own recapture, so one defect cannot mask the other.
    """
    checks.note("")
    checks.note("CAPTURE UNDO AFTER A RECAPTURE — DELETE /inventory/<box>/<index>?cid=")
    with _home_and_server() as (home, port):
        old_cid, new_cid = _recaptured(checks, port)
        _refused(
            checks, home, port, "DELETE", f"/inventory/3/2?cid={old_cid}", None,
            (409, "card_changed"), "an undo of 3/2 aimed at the card the undo removed",
        )
        checks.equal(cid_at(3, 2), new_cid, "and the recaptured card still sits at 3/2")
    with _home_and_server() as (home, port):
        _recaptured(checks, port)
        _refused(
            checks, home, port, "DELETE", "/inventory/3/2", None,
            (400, "cid_required"), "an undo of 3/2 with no cid",
        )


def check_aim_move(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/move, one card's move to another box, aimed by the card's cid."""
    checks.note("")
    checks.note("MOVE — POST /inventory/<box>/<index>/move, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 3)
        capture_server.do_create_box({"box": 9})
        _refused(
            checks, home, port, "POST", "/inventory/3/1/move",
            {"cid": _stale(), "to_box": 9, **back_of(9)},
            (409, "card_changed"), "a move of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/move",
            {"to_box": 9, **back_of(9)},
            (400, "cid_required"), "a move of 3/1 with no cid",
        )


def check_aim_box_number_reuse(checks: Checks) -> None:
    """A box number reused after its box was deleted does not take an old cid.

    Box 7 is emptied, deleted, created again and captured into. An undo or sale aimed with the first
    card's cid at 7/1 names a card that is gone, so it refuses, and the new card stays.
    """
    checks.note("")
    checks.note("BOX NUMBER REUSE — an old cid at a reused box number")
    with _home_and_server() as (home, port):
        capture_server.do_create_box({"box": 7})
        _capture(checks, 7, 1)
        old_cid = cid_at(7, 1)
        _accepted(checks, port, "DELETE", f"/inventory/7/1?cid={old_cid}", None, "the undo of 7/1, aimed by its cid,")
        _accepted(checks, port, "DELETE", f"/boxes/7?content_digest={_digest(7)}", None, "the delete of the empty box 7,")
        capture_server.do_create_box({"box": 7})
        _capture(checks, 7, 1)
        new_cid = cid_at(7, 1)
        checks.ok(
            new_cid is not None and new_cid != old_cid,
            "box 7 is captured again, and its first card is a different card",
        )
        _refused(
            checks, home, port, "POST", "/inventory/7/1/sold", {"cid": old_cid},
            (409, "card_changed"), "a sale of 7/1 with the first card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/7/1/sold", {},
            (400, "cid_required"), "a sale of 7/1 with no cid",
        )
        checks.equal(cid_at(7, 1), new_cid, "and the card captured into the reused box is still there")


def check_aim_answers_before_state(checks: Checks) -> None:
    """A stale aim on a sold card answers `card_changed`, not the state refusal `already_sold`."""
    checks.note("")
    checks.note("THE AIM ANSWERS FIRST — a stale cid on a sold card")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        right = cid_at(3, 1)
        _accepted(checks, port, "POST", "/inventory/3/1/sold", {"cid": right}, "the sale of 3/1 aimed by its own cid")
        checks.equal(_state_at(3, 1), master.SOLD, "and 3/1 is now sold")
        _refused(
            checks, home, port, "POST", "/inventory/3/1/sold", {"cid": _stale()},
            (409, "card_changed"), "a second sale of 3/1 with another card's cid",
        )


def check_aim_reshoot_keeps_cid(checks: Checks) -> None:
    """A re-shoot keeps the card's cid, so a later write aimed with that cid still lands."""
    checks.note("")
    checks.note("RE-SHOOT KEEPS THE AIM — a re-shot card answers to its cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        cid = cid_at(3, 1)
        _accepted(
            checks, port, "POST", "/inventory/3/1/photo",
            {"image": _jpeg_b64(9), "capture_id": "re-right", "cid": cid},
            "the re-shoot of 3/1 aimed by its own cid",
        )
        checks.equal(cid_at(3, 1), cid, "and the re-shot card keeps its cid")
        _accepted(checks, port, "POST", "/inventory/3/1/sold", {"cid": cid}, "the sale of the re-shot 3/1 aimed by the same cid")


def check_aim_move_undo(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/move with `undo`, aimed by the moved card's cid.

    The tombstone left at 3/2 names the card that moved, so the undo's aim is that card's cid.
    """
    checks.note("")
    checks.note("MOVE UNDO — the tombstone counts as its card")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 2)
        capture_server.do_create_box({"box": 9})
        moved = cid_at(3, 2)
        answer = _accepted(
            checks, port, "POST", "/inventory/3/2/move", {"cid": moved, "to_box": 9, **back_of(9)},
            "the move of 3/2 aimed by its own cid",
        )
        if answer is None:
            return
        _refused(
            checks, home, port, "POST", "/inventory/3/2/move", {"undo": True, "cid": _stale()},
            (409, "card_changed"), "the undo of that move with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/2/move", {"undo": True},
            (400, "cid_required"), "the undo of that move with no cid",
        )
        _accepted(checks, port, "POST", "/inventory/3/2/move", {"undo": True, "cid": moved}, "the undo of that move aimed by its cid,")
        checks.equal(cid_at(3, 2), moved, "and the moved card is back at 3/2")


def check_aim_map_move(checks: Checks) -> None:
    """POST /boxes/<box>/cards/move, the Map's card move, names every card it moves.

    The Map's move carried an optional aim for the first and last card, so a move with none moved
    every card in the range. Now each card is named, and a move with no names refuses.
    """
    checks.note("")
    checks.note("MAP CARD MOVE — POST /boxes/<box>/cards/move, every card named")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 3)
        capture_server.do_create_box({"box": 4})
        _refused(
            checks, home, port, "POST", "/boxes/3/cards/move",
            {"indices": [1, 2], "to_box": 4},
            (400, "cid_required"), "a Map move of 3/1 and 3/2 that names neither card",
        )


# ---------------------------------------------------------------- the field constants


def check_aim_field_constants(checks: Checks) -> None:
    """A `*_FIELDS` constant that names an index, a list of indices or targets names `cid` too.

    The body of each such route carries the card's position, so the same body carries the card's cid.
    A constant that names none of the three is outside this check. FIELD_EXEMPT lists the rest, with
    the reason each one writes nothing.
    """
    checks.note("")
    checks.note("FIELD CONSTANTS — a body that names a position names the card's cid too")
    positional = {"index", "indices", "targets"}
    for name in sorted(vars(capture_server)):
        value = getattr(capture_server, name)
        if not (name.endswith("_FIELDS") and isinstance(value, tuple)):
            continue
        if not positional & set(value) or name in FIELD_EXEMPT:
            continue
        checks.ok(
            "cid" in value,
            f"{name} names a position and names `cid` too",
            f"{name} = {value!r}",
        )


def check_aim_fixture_control(checks: Checks) -> None:
    """A green control: the captures plant two cards with two cids, and no stale aim names either.

    This passes on the old commit too. The red checks above can only be red for the aim, not for a
    fixture that planted the wrong card.
    """
    checks.note("")
    checks.note("CONTROL — the fixture plants distinct cids, and the stale aim names neither")
    with isolated_home():
        _capture(checks, 3, 2)
        first, second = cid_at(3, 1), cid_at(3, 2)
        checks.ok(first != second, "two captures take two cids, so an aim can tell them apart")
        checks.ok(_stale() not in (first, second), "the stale aim is a cid no card holds")


def _identified(checks: Checks, box: int, count: int, sku: str) -> None:
    """`count` captured, identified copies of `sku` in `box`, each with its own photograph and capture id.

    A pull refuses a copy with no capture id (`copy_not_identifiable`), so each one carries its own.
    """
    for index in range(1, count + 1):
        capture_server.do_capture(capture_payload(box, capture_id=f"aim-{box}-{index}"))
    with Store().write() as snapshot:
        for index in range(1, count + 1):
            snapshot.inventory.record_identification(
                f"{box}/{index}", name="Moonfall", number="198/219",
                printed_total="219", confidence="high",
            )
            snapshot.inventory.cards[f"{box}/{index}"].sku = sku


def check_aim_pull(checks: Checks) -> None:
    """A pull aims each target at its card by cid. One stale target refuses the whole press, and writes nothing."""
    checks.note("")
    checks.note("THE PULL — every target names its card by cid, and one stale target refuses the press")
    with isolated_home():
        _identified(checks, 3, 2, "9191486")
        capture_server.do_order_ingest({"orders": [{
            "source": "TCGplayer", "number": "A-1", "placed_at": "2026-08-27T10:00:00.000+00:00",
            "lines": [{"sku": "9191486", "quantity": 2}],
        }]})
        right = [cid_at(3, 1), cid_at(3, 2)]
        refusal(
            checks,
            lambda: capture_server.do_order_pull({
                "source": "TCGplayer", "number": "A-1", "sku": "9191486",
                "targets": [{"box": 3, "index": 1, "cid": right[0]},
                            {"box": 3, "index": 2, "cid": _stale()}],
            }),
            "card_changed",
            "a pull with one stale target refuses the whole press, not just that copy",
        )
        checks.equal(
            [_state_at(3, 1), _state_at(3, 2)], [master.IDENTIFIED, master.IDENTIFIED],
            "and it wrote nothing: both cards are still identified",
        )
        answers(
            checks,
            lambda: capture_server.do_order_pull({
                "source": "TCGplayer", "number": "A-1", "sku": "9191486",
                "targets": [{"box": 3, "index": 1, "cid": right[0]},
                            {"box": 3, "index": 2, "cid": right[1]}],
            }),
            "the pull aimed by the cids the screen read is taken",
        )
        checks.equal(
            Store().read().ledger.recorded("tcgplayer:a-1", "9191486").fulfilled, 2,
            "and both copies are recorded against the line",
        )


def check_aim_group_answer(checks: Checks) -> None:
    """A group answer aims each element at its card by cid. One stale element refuses the group, and writes nothing."""
    checks.note("")
    checks.note("THE GROUP ANSWER — every element names its card by cid, and one stale element refuses the group")
    condition = CANDIDATES[0]["condition"]

    def element(index: int, sku: str) -> dict:
        return {"box": 4, "index": index, "sku": sku, "condition": condition, "cid": cid_at(4, index)}

    with isolated_home():
        _capture(checks, 4, 2)
        with Store().write() as snapshot:
            _seed_sku_table(snapshot, [dict(CANDIDATES[0], sku=sku) for sku in ("9101", "9102")])
            for index, sku in ((1, "9101"), (2, "9102")):
                snapshot.inventory.set_state(f"4/{index}", master.IDENTIFIED)
                snapshot.review.upsert(entry(4, index, candidates=[dict(CANDIDATES[0], sku=sku)]))
        refusal(
            checks,
            lambda: capture_server.do_review_group_answer({
                "answers": [element(1, "9101"), dict(element(2, "9102"), cid=_stale())],
            }),
            "card_changed",
            "a group whose second element names another card refuses the whole group",
        )
        checks.equal(
            [_state_at(4, 1), _state_at(4, 2)], [master.IDENTIFIED, master.IDENTIFIED],
            "and it wrote nothing: both cards are still identified",
        )
        answers(
            checks,
            lambda: capture_server.do_review_group_answer({
                "answers": [element(1, "9101"), element(2, "9102")],
            }),
            "the group aimed by the cids the screen read is taken",
        )


# ---------------------------------------------------------------- the rows that had no case


def check_aim_answer(checks: Checks) -> None:
    """POST /review/<box>/<index>/answer, aimed by the card's cid (D4's one-tap answer)."""
    checks.note("")
    checks.note("ANSWER — POST /review/<box>/<index>/answer, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "POST", "/review/3/1/answer",
            {"sku": "1", "condition": "Near Mint", "cid": _stale()},
            (409, "card_changed"), "an answer to 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/review/3/1/answer",
            {"sku": "1", "condition": "Near Mint"},
            (400, "cid_required"), "an answer to 3/1 with no cid",
        )
        # A screen with its own reload control finds these words in the sentence, so the reply names them as it ends.
        _, body, _ = request(
            port, "POST", "/review/3/1/answer",
            payload={"sku": "1", "condition": "Near Mint", "cid": _stale()},
        )
        error = json.loads(body or b"{}").get("error", {})
        remedy = (error.get("data") or {}).get("remedy")
        checks.ok(
            bool(remedy) and str(error.get("message", "")).endswith(f" {remedy}"),
            "an aim refusal names its closing words in `data.remedy`, as its sentence ends",
            repr(error),
        )
        # A screen that shows none of the refused cards swaps these words, so they are words of the sentence.
        on_screen = (error.get("data") or {}).get("on_screen")
        checks.ok(
            bool(on_screen) and on_screen in str(error.get("message", "")),
            "an aim refusal names its words about the screen in `data.on_screen`, as its sentence says them",
            repr(error),
        )


def check_aim_stand_down(checks: Checks) -> None:
    """POST /review/<box>/<index>/stand-down, aimed by the card's cid (D37's defer)."""
    checks.note("")
    checks.note("STAND-DOWN — POST /review/<box>/<index>/stand-down, aimed by cid")
    reason = queues.STAND_DOWN_REASONS[0]
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "POST", "/review/3/1/stand-down",
            {"reason": reason, "cid": _stale()},
            (409, "card_changed"), "a stand-down of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/review/3/1/stand-down",
            {"reason": reason},
            (400, "cid_required"), "a stand-down of 3/1 with no cid",
        )


def check_aim_correct(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/correct, aimed by the card's cid (D252's correction)."""
    checks.note("")
    checks.note("CORRECT — POST /inventory/<box>/<index>/correct, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "POST", "/inventory/3/1/correct",
            {"sku": "1", "cid": _stale()},
            (409, "card_changed"), "a correction of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/correct",
            {"sku": "1"},
            (400, "cid_required"), "a correction of 3/1 with no cid",
        )


def check_aim_confirm(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/confirm, aimed by the card's cid (identity-follows-sku §8.1)."""
    checks.note("")
    checks.note("CONFIRM — POST /inventory/<box>/<index>/confirm, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "POST", "/inventory/3/1/confirm",
            {"cid": _stale()},
            (409, "card_changed"), "a confirm of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/confirm",
            {},
            (400, "cid_required"), "a confirm of 3/1 with no cid",
        )


def check_aim_take_off(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/take-off, aimed by the card's cid before any live read or push."""
    checks.note("")
    checks.note("TAKE-OFF — POST /inventory/<box>/<index>/take-off, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "POST", "/inventory/3/1/take-off",
            {"confirm": True, "cid": _stale()},
            (409, "card_changed"), "a take-off of 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "POST", "/inventory/3/1/take-off",
            {"confirm": True},
            (400, "cid_required"), "a take-off of 3/1 with no cid",
        )


def check_aim_claims(checks: Checks) -> None:
    """PUT /inventory/<box>/<index>, the card's claim fields, aimed by the card's cid."""
    checks.note("")
    checks.note("CLAIMS — PUT /inventory/<box>/<index>, aimed by cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _refused(
            checks, home, port, "PUT", "/inventory/3/1",
            {"set_hint": "a claim", "cid": _stale()},
            (409, "card_changed"), "a claim on 3/1 with another card's cid",
        )
        _refused(
            checks, home, port, "PUT", "/inventory/3/1",
            {"set_hint": "a claim"},
            (400, "cid_required"), "a claim on 3/1 with no cid",
        )


def check_aim_map_before_card(checks: Checks) -> None:
    """POST /boxes/<box>/cards/move, with the gap's card named by `{index, cid}`.

    The card that moves is aimed first. The gap card is aimed second, once the move has passed its
    own range checks, so a stale gap cid refuses the whole move and writes nothing.
    """
    checks.note("")
    checks.note("MAP BEFORE-CARD — POST /boxes/<box>/cards/move, the gap card aimed by its cid")
    with _home_and_server() as (home, port):
        _capture(checks, 3, 1)
        _capture(checks, 4, 1)
        moved = cid_at(3, 1)
        _refused(
            checks, home, port, "POST", "/boxes/3/cards/move",
            {"indices": [1], "to_box": 4, "cid": [moved], "before_card": {"index": 1, "cid": _stale()}},
            (409, "card_changed"), "a Map move of 3/1 in front of 4/1 with another card's cid for the gap",
        )
        _refused(
            checks, home, port, "POST", "/boxes/3/cards/move",
            {"indices": [1], "to_box": 4, "cid": [moved], "before_card": {"index": 1}},
            (400, "cid_required"), "a Map move of 3/1 in front of 4/1 with no cid for the gap",
        )


CHECKS = (
    check_aim_table_lists_every_write,
    check_aim_sold,
    check_aim_retire,
    check_aim_remove,
    check_aim_reshoot,
    check_aim_undo,
    check_aim_move,
    check_aim_box_number_reuse,
    check_aim_answers_before_state,
    check_aim_reshoot_keeps_cid,
    check_aim_move_undo,
    check_aim_map_move,
    check_aim_pull,
    check_aim_group_answer,
    check_aim_answer,
    check_aim_stand_down,
    check_aim_correct,
    check_aim_confirm,
    check_aim_take_off,
    check_aim_claims,
    check_aim_map_before_card,
    check_aim_field_constants,
    check_aim_fixture_control,
)
