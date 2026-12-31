"""T7 group: the reading a send rests on: what live held, and what sold or rose since.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

from datetime import timedelta
from harness.tests import Checks
from server import capture_server, send_routes
from store import clock, files, master
from store import orders as order_store
from store.session import Store
from harness.tests.t7.orders import order_portal, portal_window
from harness.tests.t7.common import (
    cid_at,
    ARTICUNO_SKU,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    _live_export_bytes,
    attempt,
    isolated_home,
    seam_run,
)
from harness.tests.t7.send_markdown import (
    _ORDERED_BEFORE,
    _after_call,
    _age_checks,
    _age_receipt,
    _articuno_cards,
    _banner_send,
    _case,
    _check_checked_release_fails,
    _check_snapshot_shipped_order,
    _check_unreadable_held_order,
    _complete_sync,
    _from_press,
    _markdown_dir,
    _open_order,
    _patched,
    _press_and_age,
    _pushed,
    _pushed_at,
    send_portal,
    synced_home,
)


def check_send_snapshot_lagging_then_newer(checks: Checks) -> None:
    """Snapshot case 1: a lagging reading, then a newer one that shows the copies.

    The first check past the wait reads TCGplayer's old figure and judges both copies missing.
    A newer reading, dated after the wait, shows both live. The send is then `checked`, nothing
    is offered back, and no claim holds the next send.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 1 — a lagging reading, then a newer one that shows the copies")
    cards = [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)]
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        lagging = _banner_send(stamp)
        checks.equal(
            (lagging["state"], lagging["takeable"]),
            ("short", 2),
            "PRECONDITION: the lagging reading judges both copies missing",
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({"force": True})
        newer = _banner_send(stamp)
        checks.equal(
            (newer["state"], newer["takeable"]),
            ("checked", 0),
            "A NEWER READING THAT SHOWS THE COPIES settles the send: checked, nothing to take back",
        )
        checks.ok(not newer["held"], "SEND UNLOCKS: no claim holds the send after the newer reading")


def check_send_snapshot_open_order(checks: Checks) -> None:
    """Snapshot case 2: an open order takes the copy, though the card is not yet marked sold.

    TCGplayer has sold the copy and an open order names it. The shelf still counts the card as
    unsold, but the order has taken it: shelf unsold (1) minus open-order copies (1) leaves
    nothing missing. Take Back must not offer it.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 2 — an open order on a checked send, the card not yet marked sold")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        _open_order(ARTICUNO_SKU, 1, "O-SNAPSHOT-2")
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("checked", 0),
            "AN OPEN ORDER HAS TAKEN THE COPY: it is sold, so nothing is missing and nothing "
            "goes back",
        )
    with _case(checks, "open order before the send, its card pulled after it"), send_portal() as portal, synced_home():
        _open_order(ARTICUNO_SKU, 1, "O-BEFORE-SEND", _ORDERED_BEFORE)
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 5)), {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        checks.equal(
            (_banner_send(stamp)["copies"], _banner_send(stamp)["takeable"]),
            (3, 3),
            "THE ORDER'S COPY WAS LEFT OUT OF THE SEND: all three sent copies can be taken back",
        )
        with Store().write() as snapshot:  # a pull is recorded against the card's capture id
            snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-1"
        capture_server.do_order_pull(
            {
                "source": "TCGplayer", "number": "O-BEFORE-SEND", "sku": ARTICUNO_SKU,
                "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
            }
        )
        checks.equal(
            _banner_send(stamp)["takeable"], 3,
            "A PULL FOR AN ORDER PLACED BEFORE THE SEND is no sale since it: the figure stands",
        )
    # TWO OF FIVE ARE ON AN OPEN ORDER, so Take Back returns fewer copies than the send carried.
    with _case(checks, "a partly returned send says how many came back"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        _open_order(ARTICUNO_SKU, 2, "O-SNAPSHOT-2-PART")
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary.get("taken_back_copies")),
            (3, None),
            "control: before Take Back no copy has come back, so the send counts none",
        )
        send_routes.do_take_back(stamp, {"confirm": True})
        summary = _banner_send(stamp)
        checks.equal(
            (summary.get("taken_back_copies"), summary["copies"]),
            (3, 5),
            "THE SEND SAYS HOW MANY COPIES TAKE BACK RETURNED, fewer than it carried",
        )
    _check_snapshot_shipped_order(checks)


def check_send_snapshot_reading_before_wait(checks: Checks) -> None:
    """Snapshot case 3: the store's reading of the SKU is dated before the send's wait.

    The check judged both copies missing past the wait. The reading the snapshot reads is the
    store's own (`live_as_of`), and here it is dated before that wait, so it cannot show what
    the copies look like after it. Take Back must hold.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 3 — the store's reading is dated before the wait")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        send_routes.do_live_check({})
        checks.equal(
            _banner_send(stamp)["takeable"],
            2,
            "PRECONDITION: the check past the wait offers both copies back",
        )
        with Store().write() as snapshot:
            snapshot.inventory.listings[ARTICUNO_SKU].live_as_of = "2000-01-01T00:00:00+00:00"
        checks.equal(
            _banner_send(stamp)["takeable"],
            0,
            "A READING DATED BEFORE THE WAIT IS NO BASIS: nothing is offered back on it",
        )


def check_send_snapshot_rise_before_press(checks: Checks) -> None:
    """Snapshot case 4: the live count rises between the screen's read and the Take Back press.

    The screen read two copies to take back. Before the press, TCGplayer shows one of them
    live, and the store takes that reading as `reconcile --live` does. The press must move only
    the fresh figure: one copy, not the two the screen showed.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 4 — the live count rises between the read and the press")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["takeable"], 2, "PRECONDITION: the screen reads two to take back")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        _name, path = send_routes._fetch_live("moved")
        send_routes._reconcile(path, "moved")
        moved = send_routes.do_take_back(stamp, {"confirm": True})["moved"]
        checks.equal(
            moved,
            1,
            "ONLY THE FRESH FIGURE MOVES: one copy is live now, so one goes back, not the two "
            "the screen showed",
        )


def check_send_snapshot_shared_sku(checks: Checks) -> None:
    """Snapshot case 5: one SKU in two sends. Take Back is offered on the newest receipt only.

    The first send (one copy) is checked past its wait and judged missing. The second send (two
    copies, a different row, since an identical row is refused as a double send) is then
    checked. The offer must sit on the newest receipt that carries the SKU, and the copies moved
    must not exceed the snapshot: three copies sent, none live, so three missing.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 5 — one SKU in two sends, offered on the newest only")
    with send_portal() as portal, synced_home():
        first = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        # A DIFFERENT BOX FOR THE SECOND RUN. Box 3 already holds the first run's cards, and its
        # registry entry is stamped in the second the second run starts; `box_disowns_run` then
        # refuses the run by the wall clock. Box 4 holds only this run's cards, so it cannot.
        second = _press_and_age(
            checks,
            portal,
            [(4, 1, "Articuno", "161", None), (4, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )

        def elsewhere(row: dict) -> list:
            return [one.get("offered_elsewhere", False) for one in row["check"]["missing"]]

        checks.equal(
            elsewhere(_banner_send(first)),
            [False],
            "control: while the card waits on the newer send, its row is not judged and says no such thing",
        )
        send_routes.do_live_check({})
        older, newer = _banner_send(first), _banner_send(second)
        checks.equal(
            older["takeable"],
            0,
            "NEWEST RECEIPT ONLY: the older send that carries the SKU offers nothing",
        )
        checks.equal(
            (elsewhere(older), elsewhere(newer)),
            ([True], [False]),
            "THE OLDER SEND'S MISSING ROW SAYS ANOTHER SEND OFFERS IT, and the row that is offered does not",
        )
        checks.equal(
            (older.get("offered"), newer.get("offered")),
            ([], [{"sku": ARTICUNO_SKU, "name": "Articuno - 161/159", "copies": newer["takeable"]}]),
            "THE SUMMARY NAMES THE CARDS A PRESS WOULD MOVE, on the receipt that offers them",
        )
        checks.ok(
            1 <= newer["takeable"] <= 3 and older["takeable"] + newer["takeable"] <= 3,
            f"THE COPIES MOVED ARE AT MOST THE SNAPSHOT (3 missing): newest offers "
            f"{newer['takeable']}, older {older['takeable']}",
        )

    # A SHIPPED ORDER PLACED BETWEEN THE TWO PRESSES. It sold after the oldest press, so it counts,
    # once, though the newest receipt was pressed after it.
    with send_portal() as portal, synced_home():
        first = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        second = _press_and_age(
            checks,
            portal,
            [(4, 1, "Articuno", "161", None), (4, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        directory = send_routes.sends_dir() / first
        record = send_routes._read(directory)
        record["at"] = _from_press(second, -2 * 86400)
        send_routes._write(directory, record)
        _open_order(ARTICUNO_SKU, 2, "O-BETWEEN", _from_press(second, -86400), "Shipped - In Transit")
        send_routes.do_live_check({})
        send_routes.do_live_check({"force": True})
        older, newer = _banner_send(first), _banner_send(second)
        checks.equal(
            older["takeable"] + newer["takeable"],
            1,
            "SOLD SINCE THE OLDEST PRESS: of three sent, two sold and shipped, so one can come back",
        )
        checks.equal(
            (older.get("sold_unpulled") or 0) + (newer.get("sold_unpulled") or 0),
            2,
            "and the two sold copies are named once across the two sends",
        )

    # A SHIPPED ORDER WITH NO PULL STAYS NAMED WHILE A NEWER SEND OF THE CARD IS IN ITS WAIT, when the
    # card cannot be judged, and after that send's check.
    with _case(checks, "shipped orders: a newer send in its wait"), send_portal() as portal, synced_home():
        first = _press_and_age(
            checks, portal, [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)], {ARTICUNO_SKU: 0}
        )
        send_routes.do_live_check({})
        _open_order(ARTICUNO_SKU, 1, "O-WAITING", _pushed_at(), "Shipped - In Transit")

        def named() -> tuple:
            sends = send_routes.do_sends()["sends"]
            return (
                sum(row.get("sold_unpulled") or 0 for row in sends),
                [order["key"] for row in sends for order in row.get("sold_unpulled_orders") or ()],
            )

        wanted = (1, [order_store.order_key("TCGplayer", "O-WAITING")])
        checks.equal(named(), wanted, "PRECONDITION: the checked send names the shipped copy")
        run_dir, _ = seam_run(checks, [(4, 1, "Articuno", "161", None)])
        second = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
        checks.equal(
            (_banner_send(second)["state"], _banner_send(second)["copies"]),
            ("waiting", 1),
            "PRECONDITION: the second send of the card is in its wait",
        )
        checks.equal(named(), wanted, "INSIDE THE WAIT of a newer send the shipped copy and its order stay named, once")
        _age_receipt(second)
        send_routes.do_live_check({})
        checks.equal(named(), wanted, "AFTER ITS CHECK the shipped copy and its order are named, once")


def check_send_snapshot_order_sync_older(checks: Checks) -> None:
    """Snapshot case 6: the order sync is older than the live reading, so the check holds.

    The last order sync ran before the reading. TCGplayer may have sold the copy on an order
    the store has not yet synced, so the copy is not offered back until a sync is newer than
    the reading, and the send says that orders must be read. A sync that brings nothing new is
    such a sync.

    The hold stands too while an order could not be read: the good orders are stored, so the
    newest order is newer than the reading, and the sale may be on the one that is missing.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 6 — the order sync is older than the live reading")
    with send_portal() as portal, isolated_home():
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        with _patched(order_store, "now", lambda: "2000-01-01T00:00:00.000+00:00"):
            _open_order("9999999", 1, "O-SNAPSHOT-6-OTHER")
            _complete_sync()
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            summary["takeable"],
            0,
            "ORDER SYNC OLDER THAN THE READING: the check holds, and no Take Back is offered",
        )
        checks.equal(
            [row.get("offered_elsewhere", False) for row in summary["check"]["missing"]],
            [False],
            "control: a row that waits on the order sync is not said to be offered by another send",
        )
        checks.ok(
            summary.get("awaiting_order_read") is True,
            "A HELD SHORTFALL SAYS WHY: the send tells the screen that orders must be read",
        )
        _, refused = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.equal(getattr(refused, "code", None), "take_back_held", "control: the press says held and moves nothing")
        with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
            _complete_sync()
        summary = _banner_send(stamp)
        checks.equal(summary["takeable"], 1, "A SYNC THAT BROUGHT NOTHING NEW RELEASES THE HOLD")
        checks.ok(not summary.get("awaiting_order_read"), "and the send no longer asks for an order read")

    checks.note("SEND SNAPSHOT 6 — one order unread, the good ones stored after the reading")
    pending = {"source": "TCGplayer", "status": "Ready to Ship", "placed_at": "2026-10-06T23:00:00.000+00:00"}
    good = dict(pending, number="O-GOOD", lines=[{"sku": DUNSPARCE_SKU, "quantity": 1}])
    twice = {"sku": DUNSPARCE_REVERSE_SKU, "quantity": 1}
    bad = dict(pending, number="O-BAD", lines=[twice, dict(twice)])
    with send_portal() as portal, isolated_home():
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        with _patched(order_store, "now", lambda: "2000-01-01T00:00:00.000+00:00"):
            _complete_sync()
        send_routes.do_live_check({})
        with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
            answer = capture_server.do_order_ingest({"orders": [good, bad]})
        checks.equal(
            ([row["number"] for row in answer["unread"]], len(answer["keys"])),
            (["O-BAD"], 1),
            "PRECONDITION: the good order is stored and the other is unread",
        )
        summary = _banner_send(stamp)
        checks.equal(summary["takeable"], 0, "AN UNREAD ORDER HOLDS THE COPY: its sale may be the missing one")
        checks.ok(
            summary.get("awaiting_order_read") is True,
            "and the send says that orders must be read, so the hold is never silent",
        )
        with _patched(order_store, "now", lambda: "2099-01-02T00:00:00.000+00:00"):
            capture_server.do_order_ingest({"orders": [dict(bad, lines=[dict(twice, quantity=2)])]})
            with order_portal(portal_window(["Ready to Ship"])):
                found = capture_server.do_order_fetch({"all_statuses": True, "skip_known": True})
                capture_server.do_order_ingest({"orders": found["orders"]})
        checks.equal(_banner_send(stamp)["takeable"], 1, "control: once every order is read, the copy is offered back")

    _check_unreadable_held_order(checks)

    checks.note("SEND SNAPSHOT 6 — an order sync that ends while the export is fetched")
    with _case(checks, "a sync that ends during the fetch"), send_portal() as portal, isolated_home():
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        moment = [clock.now()]

        # THE SYNC ENDS AFTER THE PRESS AND 30 s BEFORE THE FETCH DOES, on the case's own clock.
        def sync_then_end() -> None:
            moment[0] += timedelta(seconds=60)
            with _patched(order_store, "now", lambda: clock.iso(moment[0] - timedelta(seconds=30))):
                _complete_sync()

        with _patched(clock, "now", lambda: moment[0]), _after_call(send_routes, "_fetch_live", sync_then_end):
            send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary.get("awaiting_order_read")),
            (0, True),
            "A SYNC THAT ENDED DURING THE FETCH IS OLDER THAN THE READING: takeable, and waits on orders",
        )
        with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
            _complete_sync()
        checks.equal(_banner_send(stamp)["takeable"], 1, "control: a sync after the fetch releases the hold")

    checks.note("SEND SNAPSHOT 6 — Take Back while one card of the send still waits on the orders")
    with _case(checks, "take back with one card held"), send_portal() as portal, isolated_home():
        cards = [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")]
        stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        with _patched(order_store, "now", lambda: "2098-01-01T00:00:00.000+00:00"):
            _complete_sync()
        send_routes.do_live_check({})
        with Store().write() as snapshot:
            snapshot.inventory.listings[DUNSPARCE_SKU].live_as_of = "2099-01-01T00:00:00+00:00"
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary["awaiting_order_read"]),
            (1, True),
            "PRECONDITION: one card is offered back and the other waits on the orders",
        )
        checks.equal(send_routes.do_take_back(stamp, {"confirm": True})["moved"], 1, "control: the first press moves one")

        # A SECOND WINDOW STILL SHOWING THE FIRST COUNT PRESSES AGAIN.
        def written() -> tuple:
            receipt = send_routes._read(send_routes.sends_dir() / stamp)
            return receipt, _pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU)

        before = written()
        _, again = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.equal(
            getattr(again, "code", None), "partly_taken_back",
            "A PRESS FOR COPIES ALREADY BACK IS NOT ANSWERED AS A HOLD",
        )
        checks.ok(
            "1 copy of this send was already taken back." in str(again),
            f"and it says how many copies are already back: {again}",
        )
        checks.ok(str(again).endswith("Nothing changed."), f"and that nothing changed: {again}")
        checks.equal(written(), before, "and nothing is written")
        summary = _banner_send(stamp)
        checks.ok(
            summary["state"] != "taken_back" and summary["taken_back_at"] is None,
            "A SEND WITH A CARD STILL HELD IS NOT MARKED TAKEN BACK: "
            f"{summary['state']}, {summary['taken_back_at']}",
        )
        checks.equal(
            (summary["awaiting_order_read"], DUNSPARCE_SKU in [row["sku"] for row in summary["check"]["missing"]]),
            (True, True),
            "AND THE CARD STILL NAMES THE HELD COPY",
        )
        with _patched(order_store, "now", lambda: "2099-06-01T00:00:00.000+00:00"):
            _complete_sync()
        checks.equal(
            _banner_send(stamp)["takeable"], 1,
            "ONCE IT CAN BE JUDGED, THE HELD COPY IS TAKEABLE, and the one already moved is not offered twice",
        )
        answer, refused = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.equal(
            (getattr(refused, "code", None), (answer or {}).get("moved")),
            (None, 1),
            "and Take Back moves it",
        )
        checks.equal(
            (_pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU)),
            (0, 0),
            "so the next send offers both cards",
        )
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("taken_back", 0),
            "control: with nothing held or unoffered, the send is taken back",
        )

    # A SEND PARTLY TAKEN BACK IS STILL READ BY THE CHECK. The copy it returned and a new send
    # carries again is the new send's copy, so the next rise is credited there.
    with _case(checks, "a taken-back copy and a later rise"), send_portal() as portal, isolated_home():
        cards = [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")]
        first = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        with _patched(order_store, "now", lambda: "2098-01-01T00:00:00.000+00:00"):
            _complete_sync()
        send_routes.do_live_check({})
        with Store().write() as snapshot:
            snapshot.inventory.listings[DUNSPARCE_SKU].live_as_of = "2099-01-01T00:00:00+00:00"
        checks.equal(
            send_routes.do_take_back(first, {"confirm": True})["moved"], 1,
            "PRECONDITION: the first send gives one card back and keeps the other",
        )
        again = _press_and_age(
            checks, portal, [(4, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}
        )
        _age_checks(first)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0})
        send_routes.do_live_check({})

        def credited(stamp: str) -> int:
            record = send_routes._read(send_routes.sends_dir() / stamp)
            return record["check"]["found_by_sku"][ARTICUNO_SKU]

        checks.equal(
            (credited(again), credited(first)),
            (1, 0),
            "A TAKEN-BACK COPY DOES NOT CLAIM A LATER RISE: the one now live is the new send's",
        )
        # The owner takes that live copy down by hand. It was seen live, so it is never offered back.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_live_check({"force": True})
        checks.equal(
            _banner_send(again)["takeable"], 0,
            "and once it leaves the list, the new send does not offer it back as never arrived",
        )


def check_send_snapshot_short_rechecked(checks: Checks) -> None:
    """Snapshot case 7 (R-S3): a short send is re-checked after the next wait, with no press.

    The first check judges the copy missing. The copy lands late. After the next wait the
    screen's timer finds a check due, and the check runs with no press from the owner. It finds
    the copy, and the send is `checked`.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 7 — a short send is re-checked after the next wait, no press")
    real_now = clock.now
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["state"], "short", "PRECONDITION: the first check judges it short")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        with _patched(clock, "now", lambda: real_now() + timedelta(days=1)):
            checks.ok(send_routes.do_sends()["due"], "THE TIMER FINDS A CHECK DUE after the next wait")
            ran = send_routes.do_live_check({})
            checks.ok(ran["ran"], "THE CHECK RUNS with no press from the owner")
            checks.equal(
                _banner_send(stamp)["state"],
                "checked",
                "A SHORT SEND IS RE-CHECKED: the copy that landed late is found",
            )
    _check_checked_release_fails(checks)


def check_send_one_rise(checks: Checks) -> None:
    """One live rise confirms one receipt only, never both sends that carry the same copies.

    Its own check. It used to sit inside check_send_hazards, which is where the reader would not
    look for a rise. A seam run's join does not set a SKU on its captured cards, so the shelf's
    SKUs are written through the store, as the box map case writes them.
    """
    checks.note("")
    checks.note("SEND CHECK — one live rise confirms one receipt only")
    with _case(checks, "S3: one live rise confirms one receipt only"), \
            send_portal() as portal, synced_home():
        # THE SHELF MATCHES THE COPIES THE TWO RECEIPTS SENT: 3 + 3 unsold Articuno on the shelf.
        # The snapshot reads the shelf, so an empty one would say nothing is missing at all.
        seam_run(checks, [(4, index, "Articuno", "161", None) for index in range(1, 7)])
        with Store().write() as snapshot:
            for index in range(1, 7):
                snapshot.inventory.cards[master.position_key(4, index)].sku = ARTICUNO_SKU
        base = {
            "kind": "send", "copies": {ARTICUNO_SKU: 3}, "copies_total": 3,
            "names": {ARTICUNO_SKU: "Articuno"}, "live_before": {ARTICUNO_SKU: 0},
            "sold_before": {ARTICUNO_SKU: 0}, "pushed": {"upload_id": "u", "rows": 1, "accepted": 1},
            "published_at": "2026-09-24T10:00:00+00:00", "check_after": "2000-01-01T00:00:00+00:00",
            "phase": "done",
        }
        for stamp in ("20260924-100000-eeeeee", "20260924-100500-ffffff"):
            send_routes._write(send_routes.sends_dir() / stamp, dict(base, stamp=stamp))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        states = {s["stamp"]: (s["state"], (s["check"] or {}).get("found")) for s in send_routes.do_sends()["sends"]}
        checks.equal(
            states,
            {"20260924-100000-eeeeee": ("checked", 3), "20260924-100500-ffffff": ("short", 0)},
            "ONE RISE OF THREE confirms the older send's three, and never both sends",
        )


def check_send_snapshot_sold_before_send(checks: Checks) -> None:
    """F1: copies of a SKU sold before a send do not hide that send's copies.

    Two copies were sold earlier, and no receipt carries them (they were sold outside a send).
    A send of two more lands nothing. The all-time sold count (two) must not be taken off this
    send's copies: the two it sent read as missing, and a short send offers them back.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F1 — copies sold before a send do not hide the send's copies")
    with send_portal() as portal, synced_home():
        seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)])
        with Store().write() as snapshot:
            for index in (1, 2):
                snapshot.inventory.cards[master.position_key(3, index)].sku = ARTICUNO_SKU
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})
        stamp = _press_and_age(
            checks,
            portal,
            [(4, 1, "Articuno", "161", None), (4, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("short", 2),
            "F1: two copies sold before the send are not taken off its count, so the two it "
            "sent that did not land read short with two to take back",
        )


def check_send_snapshot_unchanged_reading(checks: Checks) -> None:
    """F2: an unchanged reading still counts as read after the wait.

    The listing was read at zero, and dated then (before the send). Two copies are sent and
    nothing lands. The check after the wait reads zero again: the stored figure does not change,
    so its date stays before the wait. The check has read the SKU, and the snapshot must date
    that read by `checked_at`, so the two copies read as missing and both come back.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F2 — an unchanged reading counts as read after the wait")
    real_now = clock.now
    with send_portal() as portal, synced_home():
        # Two readings before the send: 1 (dated), then 0 (adopted, so the figure is dated).
        for live in ({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: 0}):
            portal["live"] = _live_export_bytes(live)
            _name, path = send_routes._fetch_live("read")
            send_routes._reconcile(path, "read")
        run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
        # The publish guard only: the wait stays real, twenty minutes ahead of the send's clock.
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["published_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        with _patched(clock, "now", lambda: real_now() + timedelta(minutes=20)):
            send_routes.do_live_check({})
            summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("short", 2),
            "F2: the check read zero, unchanged, after the wait, so the two copies that did "
            "not land are offered back",
        )


def check_send_snapshot_take_off(checks: Checks) -> None:
    """F3-i: taken-off copies are not missing.

    A three-copy send was found (live 3, checked). A held-SKU take-off of those three then
    settles: TCGplayer shows zero, as the take-off meant. The old send must stay checked with
    nothing to take back, because the copies went off by a take-off, not by a miss.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F3-i — taken-off copies are not missing")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None), (3, 3, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["state"], "checked", "PRECONDITION: the three copies were found")
        # The take-off: a later receipt that took three of the SKU off TCGplayer (`taken_off`).
        take_stamp = send_routes._new_stamp()
        send_routes._write(
            send_routes.sends_dir() / take_stamp,
            {
                "kind": "send", "stamp": take_stamp, "at": clock.iso(clock.now()),
                "copies": {}, "copies_total": 0, "taken_off": {ARTICUNO_SKU: 3},
                "live_seen": {ARTICUNO_SKU: 3}, "names": {ARTICUNO_SKU: "Articuno"},
                "pushed": {"upload_id": "u", "rows": 1, "accepted": 1},
                "published_at": "2000-01-01T00:00:00+00:00",
                "check_after": "2000-01-01T00:00:00+00:00", "phase": "done",
            },
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("checked", 0),
            "F3-i: the take-off settled to zero, and the three copies it took off are not "
            "missing, so nothing goes back",
        )


def check_send_snapshot_empty_ledger(checks: Checks) -> None:
    """F3-ii: with no order sync on record, a shortfall holds.

    The send was checked with both copies live. Then one copy goes (live 2 to 1) on a checked
    send. The order ledger is empty, so the sync time is unknown and TCGplayer may have sold the
    copy on an order Banchi has not synced. Take Back must not be offered.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F3-ii — an empty order ledger holds a shortfall")
    with send_portal() as portal, isolated_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["state"], "checked", "PRECONDITION: both copies found")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(
            summary["takeable"],
            0,
            "F3-ii: the live figure fell to one on a checked send, with no order sync known, so "
            "the shortfall holds and no Take Back is offered",
        )


def check_send_snapshot_release_not_reading(checks: Checks) -> None:
    """F3-iii: `Listing.release` (a D34 correction) is not a reading, and it dates the figure's age.

    The check read one of two copies live, so one is missing and offered back. A D34 release
    then gives up a live copy and stamps `released_at`, with no reading behind it. The gate
    must not take the release as a read: the offer stays what the check read.

    Then the stored export is older than the send's wait: one copy was live at a reading before
    the send, and the check reads it unchanged. The check still dates that figure after a release
    lowers it, so the copy is still offered. The age the screens draw beside the figure is the
    release's.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F3-iii — a D34 release is not a reading")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_live_check({})
        checks.equal(
            _banner_send(stamp)["takeable"],
            1,
            "PRECONDITION: the check read one live, so one is offered back",
        )
        with Store().write() as snapshot:
            listing = snapshot.inventory.listings[ARTICUNO_SKU]
            listing.pushed = 0
            listing.staged = 0
            # A stored row that an earlier release lowered: no release lowers `live` now.
            listing.live, listing.released_at = 0, master.now()
        summary = _banner_send(stamp)
        checks.equal(
            summary["takeable"],
            1,
            "F3-iii: the release is not a reading, so the offer stays the one the check read",
        )

    real_now = clock.now
    with send_portal() as portal, synced_home():
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        _name, path = send_routes._fetch_live("read")
        send_routes._reconcile(path, "read")
        run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)])
        stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
        # The publish guard only: the wait stays real, twenty minutes ahead of the send's clock.
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["published_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        with _patched(clock, "now", lambda: real_now() + timedelta(minutes=20)):
            send_routes.do_live_check({})
            checks.equal(
                _banner_send(stamp)["takeable"],
                1,
                "PRECONDITION: one was live before the send and still reads one, so one is offered back",
            )
            read_at = Store().read().inventory.listings[ARTICUNO_SKU].live_as_of
            checks.ok(
                clock.parse(read_at) < clock.parse(send_routes._read(directory)["check_after"]),
                "PRECONDITION: the stored export is older than the send's wait",
            )
            with Store().write() as snapshot:
                listing = snapshot.inventory.listings[ARTICUNO_SKU]
                listing.pushed = 0
                listing.staged = 0
                # A stored row that an earlier release lowered: no release lowers `live` now.
                listing.live, listing.released_at = 0, master.now()
            summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("short", 1),
            "F1: the check dates the figure after the release, so the shortfall is still judged "
            "and the copy is still offered",
        )
        listing = Store().read().inventory.listings[ARTICUNO_SKU]
        checks.equal(
            capture_server._listing_reading(listing)["live_as_of"],
            listing.released_at,
            "H3: the age beside the live figure is the release's",
        )


def check_send_snapshot_adopted_reading(checks: Checks) -> None:
    """F-A: a newer reading the store adopts from outside `.live/` is the reading.

    The check read one of two copies live, so one is offered back. Later `reconcile --live` runs
    on an export file kept elsewhere, which reads both copies live. `observe_live` adopts it: the
    store holds a newer reading than the check's. The send must read checked, with nothing to
    take back. The snapshot takes only a figure from a file in `.live/` as a reading, so it still
    reads the check's one, and offers one back.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F-A — a newer adopted reading from outside .live/ is the reading")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_live_check({})
        checks.equal(
            _banner_send(stamp)["takeable"],
            1,
            "PRECONDITION: the check read one of two live, so one is offered back",
        )
        manual = files.home() / "manual-export.csv"
        manual.write_bytes(_live_export_bytes({ARTICUNO_SKU: 2}))
        send_routes._reconcile(manual, "reconciled")
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("checked", 0),
            "F-A: the store adopted a newer reading of two live, so both copies landed and "
            "nothing is offered back",
        )


def check_send_snapshot_window_reading(checks: Checks) -> None:
    """F-B: a SKU in the publish window keeps its stored figure, and that figure is no reading.

    A markdown published this SKU minutes ago (its `push.json` is in the window). The send's
    two copies landed: TCGplayer shows two live. `reconcile --live` keeps the SKU's stored
    figure, because the export is not read-your-writes after a publish, so the store still reads
    zero. The check must not date that stored figure as a fresh reading. The send must not offer
    its copies back on the stale zero.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT F-B — a SKU in the publish window: its stored figure is no reading")
    with send_portal() as portal, synced_home():
        stamp = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        # A markdown for this SKU published now: its push.json is what the publish window reads.
        markdown = _markdown_dir(files.home(), "20261014-235900")
        files.write_json(markdown / "push.json", {"published_at": clock.iso(clock.now())})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        listing_live = Store().read().inventory.listings[ARTICUNO_SKU].live
        checks.equal(
            int(listing_live),
            0,
            "PRECONDITION: the reconcile kept the stored figure of the SKU in the window",
        )
        summary = _banner_send(stamp)
        checks.equal(
            summary["takeable"],
            0,
            "F-B: the window kept the stored zero, which is no reading, so the send's copies "
            "are not offered back on it",
        )


def check_send_snapshot_take_back_take_off(checks: Checks) -> None:
    """A take-off on a receipt the owner took back still removed its copies from TCGplayer.

    SKU X has five unsold copies on the shelf. R0 sends three; the check finds all three. R1 is
    a mixed send: one Y, and a take-off of the three X. Its check finds Y missing, the owner takes
    R1 back for Y, and the X take-off stands: TCGplayer no longer holds those three. R2 sends two
    more X. Live is two. The three taken off are not out there, so R2 reads checked with nothing to
    take back. A take-back of R1 for Y does not undo R1's take-off of X.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT — a take-off stands on a receipt the owner took back")
    with send_portal() as portal, synced_home():
        # R0: three X sent and found.
        r0 = _press_and_age(
            checks,
            portal,
            [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None), (3, 3, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        checks.equal(_banner_send(r0)["state"], "checked", "PRECONDITION: R0's three copies were found")
        # R1: a mixed send, one Y and a take-off of the three X. The press is real; the take-off
        # is what its emit would have written as a negative X row (`taken_off`), recorded here.
        r1 = _press_and_age(checks, portal, [(5, 1, "Dunsparce", "120", "normal")], {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0})
        directory = send_routes.sends_dir() / r1
        record = send_routes._read(directory)
        record["taken_off"] = {ARTICUNO_SKU: 3}
        send_routes._write(directory, record)
        # TCGplayer shows the Y not live, and the three X gone: the take-off settles, and R1 is
        # checked short of its Y.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_live_check({})
        checks.equal(
            _banner_send(r1)["takeable"],
            1,
            "PRECONDITION: R1's Y is missing, so one Y is offered back",
        )
        checks.equal(
            send_routes.do_take_back(r1, {"confirm": True})["moved"],
            1,
            "PRECONDITION: the owner takes R1 back for its Y",
        )
        # R2: two more X, sent after the take-off settled. Live is two at its check.
        r2 = _press_and_age(
            checks,
            portal,
            [(4, 1, "Articuno", "161", None), (4, 2, "Articuno", "161", None)],
            {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0})
        send_routes.do_live_check({})
        summary = _banner_send(r2)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("checked", 0),
            "R2 READS CHECKED WITH NOTHING TO TAKE BACK: R1's take-off of three X stands after "
            "R1 was taken back, so only R2's two are out there, and live shows two",
        )


CHECKS = (
    check_send_snapshot_lagging_then_newer,
    check_send_snapshot_open_order,
    check_send_snapshot_reading_before_wait,
    check_send_snapshot_rise_before_press,
    check_send_snapshot_shared_sku,
    check_send_snapshot_order_sync_older,
    check_send_snapshot_short_rechecked,
    check_send_one_rise,
    check_send_snapshot_sold_before_send,
    check_send_snapshot_unchanged_reading,
    check_send_snapshot_take_off,
    check_send_snapshot_empty_ledger,
    check_send_snapshot_release_not_reading,
    check_send_snapshot_adopted_reading,
    check_send_snapshot_window_reading,
    check_send_snapshot_take_back_take_off,
)
