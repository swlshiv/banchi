"""T7 group: the copies Banchi holds after a hand removal from live, and the unhold.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import contextlib
from typing import List
from harness.tests import Checks
from server import capture_server, pipeline_routes, send_routes
from store import clock, master
from store import orders as order_store
from store.session import Store
from harness.tests.t7.common import (
    cid_at,
    ARTICUNO_SKU,
    DUNSPARCE_SKU,
    _live_export_bytes,
    attempt,
    isolated_home,
    seam_run,
)
from harness.tests.t7.send_markdown import (
    _articuno_cards,
    _banner_send,
    _case,
    _checked_twice,
    _complete_sync,
    _from_press,
    _held,
    _held_sku_fixture,
    _listing_counts,
    _newer_receipt,
    _open_order,
    _patched,
    _press_and_age,
    _publishing_receipt,
    _pushed,
    _store_commit_fails,
    _unheld_marks,
    send_portal,
    synced_home,
)


def check_send_auto_hold_removed_after_sales(checks: Checks) -> None:
    """(a) FIVE FOUND, FOUR SOLD, LIVE READS ZERO: five copies sent and found, four sold, then TCGplayer reads zero.

    The fifth copy left TCGplayer by the owner's hand. It is held: the card reads five of five
    found, nothing is offered back, and the listing holds one copy.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (a) — five found, four sold, live reads zero: one copy held")
    with _case(checks, "(a) auto-hold: five found, four sold, live reads zero"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["check"]["found"], 5, "PRECONDITION: all five copies found")
        for index in range(1, 5):
            capture_server.do_mark_sold(3, index, {"cid": cid_at(3, index)})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(_held(ARTICUNO_SKU), 1, "(a) THE LIVE CHECK HOLDS THE COPY THE OWNER REMOVED")
        checks.equal(summary["takeable"], 0, "(a) A HELD COPY IS NEVER OFFERED BACK")
        checks.equal(
            (summary["check"]["found"], summary["check"]["expected"]),
            (5, 5),
            "(a) THE CARD READS 5 OF 5 FOUND: the held copy counts as found",
        )


def check_send_auto_hold_partial(checks: Checks) -> None:
    """(b) Five sent, three found, none sold, then TCGplayer reads zero.

    Two copies were never seen live: they are missing, and Take Back offers them. The three seen
    live and then dropped are held, not missing.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (b) — five sent, three found, live reads zero: two offered, three held")
    with _case(checks, "(b) auto-hold: missing and held split"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["check"]["found"], 3, "PRECONDITION: three copies found")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(summary["takeable"], 2, "(b) THE TWO NEVER SEEN LIVE ARE OFFERED BACK")
        checks.equal(_held(ARTICUNO_SKU), 3, "(b) THE THREE SEEN LIVE AND THEN DROPPED ARE HELD")


def check_send_auto_hold_later_read(checks: Checks) -> None:
    """(c) A check reads five; a later live read shows three, and nothing is sold.

    Two copies left TCGplayer by the owner's hand, after the check that found them. The later
    reading is the store's; the older check's figure of five does not overrule it.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (c) — a check reads five, a later read shows three: two held")
    with _case(checks, "(c) auto-hold: a later reading below the check's"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["check"]["found"], 5, "PRECONDITION: all five copies found")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(_held(ARTICUNO_SKU), 2, "(c) THE LATER DROP IS HELD: two copies")
        checks.equal(
            (summary["takeable"], summary["check"]["found"]),
            (0, 5),
            "(c) NOT MISSING: nothing offered back, and the card still reads five of five",
        )


def check_send_auto_hold_newer_receipt_reading(checks: Checks) -> None:
    """(d) A NEWER RECEIPT RECORDS THE LOW READING.

    R0 sends five copies, all found at its check (reading five). R1 sends one more copy, found
    at its own check, which records a reading of three. Then the store reads three. Six copies
    are out and three are live, and no copy was never seen, so the gap of three is held. R1's
    copy is not offered back as missing.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (d) — a newer receipt records the low reading: held, not missing")
    with _case(checks, "(d) auto-hold: a newer receipt's low reading"), send_portal() as portal, synced_home():
        r0 = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        checks.equal(_banner_send(r0)["check"]["found"], 5, "PRECONDITION: R0's five copies found")
        # join=False: a join would read the export's Total Quantity (zero) as a live reading.
        seam_run(checks, _articuno_cards([6]), join=False)
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 6)].sku = ARTICUNO_SKU
        r1 = _newer_receipt(ARTICUNO_SKU, 1, found=1, reading=3)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 3, "(d) THE DROP IS HELD: three of six out are live, none never seen")
        # Summed over both sends: a build that reads the drop as missing may put it on either one.
        offered = _banner_send(r0)["takeable"] + _banner_send(r1)["takeable"]
        checks.equal(offered, 0, "(d) A HELD DROP IS NOT MISSING: nothing offered back on either send")


def check_send_auto_hold_order_sync_older(checks: Checks) -> None:
    """(e) THE ORDER SYNC IS OLDER THAN THE READING: no hold and no offer, until a newer sync.

    TCGplayer may have sold the copy on an order the ledger has not synced, so a drop cannot yet
    be told from a sale. Once a newer sync lands, the same drop is judged, and is held.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (e) — the order sync is older than the reading: no hold until it is newer")
    with _case(checks, "(e) auto-hold: an order sync older than the reading"), send_portal() as portal, isolated_home():
        with _patched(order_store, "now", lambda: "2000-01-01T00:00:00.000+00:00"):
            _open_order("9999999", 1, "O-AUTOHOLD-E-OLD")
            _complete_sync()
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(_held(ARTICUNO_SKU), 0, "(e) NO HOLD WHILE THE SYNC IS OLDER THAN THE READING")
        checks.equal(
            (summary["takeable"], summary["check"]["found"]),
            (0, 5),
            "(e) NO OFFER: the card still reads five of five",
        )
        with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
            _open_order("9999999", 1, "O-AUTOHOLD-E-NEW")
            _complete_sync()
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 5, "(e) ONCE A NEWER SYNC LANDS, THE SAME DROP IS HELD")


def check_send_auto_hold_open_order_covers(checks: Checks) -> None:
    """(f) AN OPEN ORDER COVERS THE DROP: nothing is held. Without that order, the drop is held.

    The paired half is the red proof: a case that only asserts "no hold" passes on a build that
    never holds at all.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (f) — an open order covers the drop: held zero; without it, one")
    for label, with_order in (("with an open order", True), ("without one", False)):
        with _case(checks, f"(f) auto-hold: the drop {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
            send_routes.do_live_check({})
            if with_order:
                _open_order(ARTICUNO_SKU, 1, "O-AUTOHOLD-F")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 4})
            send_routes.do_live_check({"force": True})
            summary = _banner_send(stamp)
            checks.equal(
                _held(ARTICUNO_SKU),
                0 if with_order else 1,
                f"(f) THE DROP {label.upper()} IS HELD: {'nothing' if with_order else 'one copy'}",
            )
            checks.equal(summary["takeable"], 0, f"(f) NOTHING OFFERED BACK {label.upper()}")

    # THE SAME DROP ON A SHIPPED ORDER WITH NO PULL: copies a check saw live, then sold and shipped.
    with _case(checks, "(f) auto-hold: a drop a shipped order covers"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        # PLACED AT THE PRESS: a later second can fall after the next export is written, and an order
        # placed after the reading does not lower the gap.
        _open_order(ARTICUNO_SKU, 3, "O-AUTOHOLD-F-SHIPPED", _from_press(stamp, 0), "Shipped - Delivered")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({"force": True})
        summary = _banner_send(stamp)
        checks.equal(_held(ARTICUNO_SKU), 0, "(f) SOLD AND SHIPPED IS NOT A HAND REMOVAL: nothing is held")
        checks.equal(
            (summary["takeable"], summary.get("sold_unpulled") or 0),
            (0, 3),
            "(f) nothing is offered back, and three are named as sold and not pulled",
        )


def check_send_auto_hold_unhold(checks: Checks) -> None:
    """(g) UNHOLD: the held copies go back on the list. The sent count falls by the held count and
    the held count clears. The next emit reads that lower count, so it offers those copies again.

    The sent copies stand in `pushed`, or in `staged` once a reconcile has compared the run with
    TCGplayer. Unhold draws from both, as Take Back does, and says the number that moved.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (g) — unhold clears the held count and lowers the sent count by it")

    def counted() -> tuple:
        listing = Store().read().inventory.listings[ARTICUNO_SKU]
        return int(listing.pushed), int(listing.staged)

    for label, left_pushed in (("all sent", None), ("one still sent, the rest staged", 1), ("all staged", 0)):
        with _case(checks, f"(g) auto-hold: unhold, {label}"), send_portal() as portal, synced_home():
            _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
            send_routes.do_live_check({})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
            send_routes.do_live_check({"force": True})
            checks.equal(_held(ARTICUNO_SKU), 2, "PRECONDITION: two copies are held")
            if left_pushed is not None:
                # WHAT THE RECONCILE STEP DOES to a sent count: `pushed` becomes `staged`.
                with Store().write() as snapshot:
                    listing = snapshot.inventory.listings[ARTICUNO_SKU]
                    drawn = int(listing.pushed) - left_pushed
                    listing.bump(master.STAGED, drawn)
                    listing.bump(master.PUSHED, -drawn)
            before = counted()
            checks.ok(sum(before) >= 2, f"PRECONDITION ({label}): the held copies are counted sent: {before}")
            answer = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
            checks.equal(_held(ARTICUNO_SKU), 0, f"(g) UNHOLD CLEARS THE HELD COUNT ({label})")
            checks.equal(
                sum(counted()),
                sum(before) - 2,
                f"(g) UNHOLD TAKES THE HELD COPIES OUT OF THE SENT COUNT ({label}), so they are offered again",
            )
            checks.equal(answer["moved"], 2, f"(g) AND IT SAYS THE NUMBER THAT MOVED ({label})")


def check_send_take_back_commit_fails(checks: Checks) -> None:
    """A TAKE BACK WHOSE STORE COMMIT FAILS LEAVES THE RECEIPT AS IT WAS.

    A receipt that said "taken back" over copies the store still counts sent would tell the owner
    they are on the list when they are not, and no press would move them again. The second case is
    a download taken back in two presses with a Dismiss between them: the second press warns anew,
    and a failed one changes neither the first press's figure nor the dismissal.
    """
    checks.note("")
    checks.note("SEND TAKE BACK — a failed commit leaves the receipt and the store alone")

    def kept(stamp: str) -> dict:
        record = send_routes._read(send_routes.sends_dir() / stamp)
        return {
            "taken_back": record.get("taken_back") or {},
            "taken_back_at": record.get("taken_back_at"),
            "dismissed_at": record.get("dismissed_at"),
        }

    def failed_press(stamp: str) -> None:
        before = (kept(stamp), _listing_counts())
        with _store_commit_fails() as commits_failed:
            answer, caught = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.ok(bool(commits_failed), "PRECONDITION: the take back's store commit was really made to fail")
        checks.ok(caught is not None, "THE PRESS DOES NOT ANSWER SUCCESS over a commit that failed", repr(answer))
        checks.equal(
            (kept(stamp), _listing_counts()),
            before,
            "THE RECEIPT DOES NOT SAY TAKEN BACK over copies the store still counts sent",
        )

    with _case(checks, "a take back whose commit fails"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["takeable"], 3, "PRECONDITION: three copies are offered back")
        failed_press(stamp)
        answer, refused = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.equal(
            (getattr(refused, "code", None), (answer or {}).get("moved")),
            (None, 3),
            "AND THE NEXT PRESS TAKES THEM BACK",
        )

    with _case(checks, "a second take back after a dismiss"), send_portal() as portal, isolated_home():
        run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        stamp = send_routes.do_send({"runs": [run_dir.name], "download": True})["send"]["stamp"]
        with _patched(order_store, "now", lambda: "2098-01-01T00:00:00.000+00:00"):
            _complete_sync()
        _checked_twice(stamp)
        with Store().write() as snapshot:
            snapshot.inventory.listings[DUNSPARCE_SKU].live_as_of = "2099-01-01T00:00:00+00:00"
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary["awaiting_order_read"]),
            (1, True),
            "PRECONDITION: one card is offered back and the other waits on the orders",
        )
        checks.equal(send_routes.do_take_back(stamp, {"confirm": True})["moved"], 1, "PRECONDITION: the first press moves one")
        checks.equal(send_routes.do_dismiss(stamp, {})["send"]["warning"], None, "PRECONDITION: the warning is dismissed")
        with _patched(order_store, "now", lambda: "2099-06-01T00:00:00.000+00:00"):
            _complete_sync()
        checks.equal(_banner_send(stamp)["takeable"], 1, "PRECONDITION: the held copy can come back now")
        failed_press(stamp)
        answer, refused = attempt(lambda: send_routes.do_take_back(stamp, {"confirm": True}))
        checks.equal(
            (getattr(refused, "code", None), (answer or {}).get("moved")),
            (None, 1),
            "control: the press after the failure moves the held copy",
        )
        checks.equal(
            _banner_send(stamp)["warning"],
            "old_file",
            "THE COPIES TAKEN BACK AFTER A DISMISS WARN ANEW: the old file still holds them",
        )


def check_send_auto_hold_take_back_keeps_count(checks: Checks) -> None:
    """(h) TAKE BACK ON THE RECEIPT KEEPS THE LISTING'S HELD COUNT.

    The two copies never seen go back. The three held stay held: the count is the listing's, and
    a take back on the receipt does not clear it.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (h) — take back on the receipt keeps the held count")
    with _case(checks, "(h) auto-hold: take back keeps the count"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 3, "PRECONDITION: three copies are held")
        moved = send_routes.do_take_back(stamp, {"confirm": True})["moved"]
        checks.equal(moved, 2, "PRECONDITION: the two never-seen copies go back")
        checks.equal(_held(ARTICUNO_SKU), 3, "(h) TAKE BACK LEAVES THE HELD COUNT STANDING")


def check_send_auto_hold_never_resent(checks: Checks) -> None:
    """(i) A HELD COPY NEVER GOES OUT IN A SEND UNTIL IT IS UNHELD.

    The shelf holds six copies of the SKU and no others: five pushed in R0, and card 6, whose
    copy the newer receipt counts as pushed. Three of the six are live and three are held, so the
    held copies are the only copies on the shelf that are not live, and no card is free. A send
    of card 6 must send nothing, because the held copies still count as out. Take Back on either
    send must refuse (nothing is missing).

    The control then adds card 7, the one never-listed copy that is free, and its send must send
    one. Without it, a send that refuses for some other reason would read as the zero above.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (i) — a held copy never goes out in a send until unheld")
    with _case(checks, "(i) auto-hold: a held copy is not re-sent"), send_portal() as portal, synced_home():
        r0 = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({})
        checks.equal(_banner_send(r0)["check"]["found"], 5, "PRECONDITION: R0's five copies found")
        # join=False: a join would read the export's Total Quantity (zero) as a live reading.
        seam_run(checks, _articuno_cards([6]), join=False)
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 6)].sku = ARTICUNO_SKU
        r1 = _newer_receipt(ARTICUNO_SKU, 1, found=1, reading=3)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 3, "PRECONDITION: three copies are held")
        checks.equal(
            len(Store().read().inventory.copies_on_hand(ARTICUNO_SKU)),
            6,
            "PRECONDITION: six copies on the shelf, all of them counted out, none free",
        )
        for stamp in (r0, r1):
            # the held drop is not missing, so a press on either send has nothing to take back
            with contextlib.suppress(pipeline_routes.PipelineRefusal):
                send_routes.do_take_back(stamp, {"confirm": True})
        run_dir, _ = seam_run(checks, _articuno_cards([6]), live={ARTICUNO_SKU: 3})
        try:
            sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
            copies = int(sent.get("copies") or 0)  # the summary's own count of what this send carries
        except pipeline_routes.PipelineRefusal:
            copies = 0  # the room is taken: the send refuses, which is the point
        checks.equal(
            copies,
            0,
            "(i) NO HELD COPY GOES OUT: a send of card 6 sends nothing while the held copies count as out",
        )
        # CONTROL: one never-listed copy is free, so its send goes out. A refusal here fails the case.
        run_dir, _ = seam_run(checks, _articuno_cards([7]), live={ARTICUNO_SKU: 3})
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        checks.equal(
            int(sent.get("copies") or 0),
            1,
            "(i) CONTROL: a never-listed card of the same SKU still goes out",
        )


def check_send_auto_hold_worklist_row(checks: Checks) -> None:
    """(j) A SKU WITH HELD COPIES KEEPS ITS WORKLIST ROW AFTER ITS RUN CLOSES.

    The held copy is on the shelf and only Unhold can put it back. So while the SKU's held count is
    above zero, the worklist carries its row, with that count, and the owner reaches Unhold there.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (j) — the worklist carries a held SKU whose run is closed")
    with _case(checks, "(j) auto-hold: a held SKU has a worklist row"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        checks.equal(_held(ARTICUNO_SKU), 1, "PRECONDITION: one copy is held")
        row = next(
            (r for r in pipeline_routes.do_pipeline_worklist([])["skus"] if r["sku"] == ARTICUNO_SKU),
            None,
        )
        checks.ok(row is not None, "(j) THE WORKLIST CARRIES THE HELD SKU'S ROW, though its run is closed")
        listing = (row or {}).get("listing") or {}
        held = (row or {}).get("held_copies", listing.get("held_copies"))
        checks.equal(held, 1, "(j) THE ROW CARRIES held_copies 1, so the owner can unhold it")


def check_send_auto_hold_two_receipts_take_back(checks: Checks) -> None:
    """(k) TAKE BACK ON THE LATER RECEIPT KEEPS THE HELD COUNT, WITH TWO RECEIPTS OUT.

    R0 sends two and finds two. R1 sends five and finds three. Live then drops to two, so three
    copies that TCGplayer showed are gone by the owner's hand: three are held. Take Back on R1
    moves its two missing copies back, and the next check still reads three held (R-S4: Take Back
    keeps the held count). R0's copies are not touched.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (k) — two receipts, take back on the later one keeps the held count")
    with _case(checks, "(k) auto-hold: two receipts, take back keeps the count"), send_portal() as portal, synced_home():
        r0 = _press_and_age(checks, portal, _articuno_cards([1, 2]), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(_banner_send(r0)["check"]["found"], 2, "PRECONDITION: R0's two copies found")
        # A DIFFERENT BOX FOR THE SECOND RUN, as in the shared-SKU case: box 3 holds R0's cards and
        # its registry entry is stamped in the second R1 starts, so `box_disowns_run` refuses R1.
        r1 = _press_and_age(
            checks,
            portal,
            [(4, index, "Articuno", "161", None) for index in range(1, 6)],
            {ARTICUNO_SKU: 2},
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
        send_routes.do_live_check({"force": True})
        checks.equal(_banner_send(r1)["check"]["found"], 3, "PRECONDITION: R1's five copies, three found")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 3, "PRECONDITION: three copies are held")
        moved = send_routes.do_take_back(r1, {"confirm": True})["moved"]
        checks.equal(moved, 2, "PRECONDITION: R1's two missing copies go back, and no more")
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 3, "(k) TAKE BACK LEAVES THE HELD COUNT AT THREE")


def check_send_auto_hold_rehold_restores(checks: Checks) -> None:
    """(l) REHOLD AFTER UNHOLD PUTS THE HELD COUNT AND `pushed` BACK AS THEY WERE.

    Unhold lowers `pushed` by the held copy and clears the count. Rehold, with the figure Unhold
    answered, raises `pushed` by the same copies and sets the count again.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (l) — rehold after unhold restores the held count and pushed")
    with _case(checks, "(l) auto-hold: rehold after unhold"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        checks.equal(_held(ARTICUNO_SKU), 1, "PRECONDITION: one copy is held")
        pushed_held = _pushed(ARTICUNO_SKU)
        unhold = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        checks.equal(_held(ARTICUNO_SKU), 0, "PRECONDITION: unhold clears the held count")
        checks.equal(_pushed(ARTICUNO_SKU), pushed_held - 1, "PRECONDITION: unhold lowers pushed by one")
        send_routes.do_rehold(
            ARTICUNO_SKU,
            {"confirm": True, "copies": unhold["unheld"], "pushed": unhold["pushed"]},
        )
        checks.equal(_held(ARTICUNO_SKU), 1, "(l) REHOLD RESTORES THE HELD COUNT")
        checks.equal(_pushed(ARTICUNO_SKU), pushed_held, "(l) REHOLD RESTORES pushed")


def check_send_auto_hold_unhold_not_held_again(checks: Checks) -> None:
    """(m) AFTER UNHOLD, THE NEXT LIVE CHECK DOES NOT HOLD THOSE COPIES AGAIN.

    The copy is back on the list, and TCGplayer still reads zero. A check that reads the same
    zero must not count the unheld copy as removed a second time (R-S4: the unheld copies are
    not judged removed).
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (m) — after unhold, the next check does not hold the copy again")
    with _case(checks, "(m) auto-hold: the next check after unhold"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 0, "(m) THE NEXT CHECK DOES NOT HOLD THE UNHELD COPY AGAIN")
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 0, "(m) A SECOND CHECK STILL HOLDS NOTHING")


def check_send_auto_hold_unhold_sends_once(checks: Checks) -> None:
    """(n) AFTER UNHOLD, THE UNHELD COPY GOES OUT ONCE, AND NEVER TWICE.

    The first send that carries the card sends one copy and lifts `pushed` back by one. A second
    send of the same card, with TCGplayer still at zero, sends nothing.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (n) — the unheld copy goes out once, never twice")
    with _case(checks, "(n) auto-hold: unheld copy sends once"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        run_dir, _ = seam_run(checks, _articuno_cards([5]), live={ARTICUNO_SKU: 0})
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        checks.equal(int(sent.get("copies") or 0), 1, "(n) THE UNHELD COPY GOES OUT ONCE")
        checks.equal(_pushed(ARTICUNO_SKU), 5, "(n) THE SEND RAISES pushed BACK TO FIVE")
        run_dir, _ = seam_run(checks, _articuno_cards([5]), live={ARTICUNO_SKU: 0})
        try:
            again = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
            copies = int(again.get("copies") or 0)
        except pipeline_routes.PipelineRefusal:
            copies = 0  # the room is taken: the send refuses, which is the point
        checks.equal(copies, 0, "(n) NEVER TWICE: a second send of that card sends nothing")


def check_send_auto_hold_unhold_survives_press_rewrite(checks: Checks) -> None:
    """(o) AN UNHOLD THAT A RUNNING PRESS WOULD OVERWRITE DOES NOT HOLD THE COPY AGAIN (review F1).

    The shelf holds a sixth captured copy, so the newest receipt's copy is a real card. That
    receipt, B, belongs to a press still running: it writes its whole record back from memory.
    The press reads its record before the unhold, the unhold lands on the next receipt that counts
    the SKU out, and then the press writes its record back. Live then reads one, and the forced
    check must not hold the copy again: `held_copies` is still zero, and `pushed` is not lowered
    a second time.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (o) — an unhold a running press would overwrite holds nothing (F1)")
    with _case(checks, "(o) auto-hold: a running press's rewrite keeps the unhold"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        checks.equal(_held(ARTICUNO_SKU), 1, "PRECONDITION: one copy is held")
        seam_run(checks, [(4, 1, "Articuno", "161", None)], join=False)
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(4, 1)].sku = ARTICUNO_SKU
        stamp = _publishing_receipt(ARTICUNO_SKU)
        directory = send_routes.sends_dir() / stamp
        press_record = send_routes._read(directory)  # the press's in-memory record, read before the unhold
        unhold = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        checks.equal(unhold["unheld"], 1, "PRECONDITION: unhold puts the one copy back on the list")
        send_routes._write(directory, press_record)  # the running press writes its own record back
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_live_check({"force": True})
        checks.equal(_held(ARTICUNO_SKU), 0, "(o) THE PRESS'S REWRITE DOES NOT HOLD THE UNHELD COPY AGAIN")
        checks.equal(
            _pushed(ARTICUNO_SKU),
            int(unhold["pushed"]),
            "(o) pushed is not lowered a second time after the rewrite",
        )


def check_send_auto_hold_unhold_commit_fails(checks: Checks) -> None:
    """(p) AN UNHOLD WHOSE STORE COMMIT FAILS CHANGES NOTHING: THE RECEIPT AND THE STORE LAND TOGETHER OR NOT AT ALL.

    The commit of the unhold's own store write is made to fail (a disk error at COMMIT, after
    every row was flushed). A receipt that kept `unheld` while the listing kept `held_copies`
    would lower the next live check's judged figure, clear the count and leave the Pricing row no
    Unhold control for copies that are still off the list. So after the failed press: no receipt
    counts the copy `unheld`, the held count and `pushed` stand, and a forced live check still
    holds the copy. The injection is armed for the press alone and lifted before anything is read.
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (p) — an unhold whose store commit fails leaves the receipt and the store alone")
    with _case(checks, "(p) auto-hold: unhold whose commit fails"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        checks.equal(_held(ARTICUNO_SKU), 1, "PRECONDITION: one copy is held")
        pushed_held = _pushed(ARTICUNO_SKU)
        with _store_commit_fails() as commits_failed:
            answer, caught = attempt(lambda: send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True}))
        checks.ok(bool(commits_failed), "PRECONDITION: the unhold's store commit was really made to fail")
        checks.ok(caught is not None, "(p) THE PRESS DOES NOT ANSWER SUCCESS over a commit that failed", repr(answer))
        unheld = sum(int((record.get("unheld") or {}).get(ARTICUNO_SKU, 0)) for _, record in send_routes._receipts())
        checks.equal(unheld, 0, "(p) NO RECEIPT COUNTS THE COPY UNHELD when the store never took the unhold")
        checks.equal(_held(ARTICUNO_SKU), 1, "(p) THE HELD COUNT SURVIVES the failed unhold")
        checks.equal(_pushed(ARTICUNO_SKU), pushed_held, "(p) pushed is not lowered by the failed unhold")
        send_routes.do_live_check({"force": True})
        checks.equal(
            _held(ARTICUNO_SKU),
            1,
            "(p) THE NEXT CHECK STILL HOLDS THE COPY, so the Unhold control does not disappear",
        )


def check_send_auto_hold_rehold_commit_fails(checks: Checks) -> None:
    """(q) A RE-HOLD WHOSE STORE COMMIT FAILS LEAVES THE RECEIPT'S `unheld` AS THE UNHOLD LEFT IT.

    (p) reaches the put-back only where the receipt had no `unheld` before the press. Here the
    receipt already counts the copy unheld, because the owner pressed Unhold first. The Re-hold
    takes the copy off that count inside its store write, and then its commit fails. The put-back
    must set the old count back, not drop the key: a receipt that lost the mark while the store
    kept the copy on the list would let the next check judge the copy removed a second time, hold
    it, and lower `pushed` again (D273, R-S4).
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (q) — a re-hold whose store commit fails leaves the receipt's unheld count alone")
    with _case(checks, "(q) auto-hold: re-hold whose commit fails"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        unhold = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        pushed_unheld = _pushed(ARTICUNO_SKU)
        before = _unheld_marks()
        checks.equal(
            sum(int((mark or {}).get(ARTICUNO_SKU, 0)) for mark in before.values()),
            1,
            "PRECONDITION: the unhold left one copy counted unheld on a receipt",
        )
        checks.equal(_held(ARTICUNO_SKU), 0, "PRECONDITION: the unhold cleared the held count")
        payload = {"confirm": True, "copies": unhold["unheld"], "pushed": unhold["pushed"]}
        with _store_commit_fails() as commits_failed:
            answer, caught = attempt(lambda: send_routes.do_rehold(ARTICUNO_SKU, payload))
        checks.ok(bool(commits_failed), "PRECONDITION: the re-hold's store commit was really made to fail")
        checks.ok(caught is not None, "(q) THE PRESS DOES NOT ANSWER SUCCESS over a commit that failed", repr(answer))
        checks.equal(_unheld_marks(), before, "(q) EVERY RECEIPT'S unheld IS WHAT IT WAS BEFORE THE PRESS")
        checks.equal(_held(ARTICUNO_SKU), 0, "(q) THE HELD COUNT STANDS: the re-hold never landed")
        checks.equal(_pushed(ARTICUNO_SKU), pushed_unheld, "(q) pushed is not raised by the failed re-hold")
        send_routes.do_live_check({"force": True})
        checks.equal(
            _held(ARTICUNO_SKU),
            0,
            "(q) THE NEXT CHECK DOES NOT HOLD THE UNHELD COPY, because its unheld count stands",
        )


def check_send_auto_hold_put_back_keeps_dismissal(checks: Checks) -> None:
    """(r) THE PUT-BACK AFTER A FAILED COMMIT RESETS `unheld` AND NOTHING ELSE ON THE RECEIPT.

    The store's lock is free between the failed write and the put-back, so a Dismiss can land
    there and write `dismissed_at`. A put-back that wrote the receipt back whole, as the press read
    it, would erase that dismissal and show the owner a warning they had already read. The
    dismissal is injected at that moment, through `_store_commit_fails`' `after_lock`
    (D273, R-S4: a writer of a receipt re-reads it under the lock and changes its own field only).
    """
    checks.note("")
    checks.note("SEND AUTO-HOLD (r) — a dismissal that lands before the put-back survives it")
    with _case(checks, "(r) auto-hold: a dismissal between the failed commit and the put-back"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        dismissed_at = clock.now_iso()
        landed: List[str] = []

        def dismiss_lands() -> None:
            for stamp, record in send_routes._receipts():
                send_routes._write(send_routes.sends_dir() / stamp, dict(record, dismissed_at=dismissed_at))
                landed.append(stamp)

        with _store_commit_fails(after_lock=dismiss_lands) as commits_failed:
            answer, caught = attempt(lambda: send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True}))
        checks.ok(bool(commits_failed), "PRECONDITION: the unhold's store commit was really made to fail")
        checks.ok(bool(landed), "PRECONDITION: a dismissal landed after the lock was released")
        checks.ok(caught is not None, "(r) THE PRESS DOES NOT ANSWER SUCCESS over a commit that failed", repr(answer))
        receipts = send_routes._receipts()
        checks.equal(
            sum(int((record.get("unheld") or {}).get(ARTICUNO_SKU, 0)) for _, record in receipts),
            0,
            "(r) THE PUT-BACK STILL REMOVES THE UNHOLD'S MARK",
        )
        checks.equal(
            sorted(stamp for stamp, record in receipts if record.get("dismissed_at") == dismissed_at),
            sorted(stamp for stamp, _ in receipts),
            "(r) THE DISMISSAL SURVIVES THE PUT-BACK on every receipt it was written to",
        )


CHECKS = (
    check_send_auto_hold_removed_after_sales,
    check_send_take_back_commit_fails,
    check_send_auto_hold_partial,
    check_send_auto_hold_later_read,
    check_send_auto_hold_newer_receipt_reading,
    check_send_auto_hold_order_sync_older,
    check_send_auto_hold_open_order_covers,
    check_send_auto_hold_unhold,
    check_send_auto_hold_take_back_keeps_count,
    check_send_auto_hold_never_resent,
    check_send_auto_hold_worklist_row,
    check_send_auto_hold_two_receipts_take_back,
    check_send_auto_hold_rehold_restores,
    check_send_auto_hold_unhold_not_held_again,
    check_send_auto_hold_unhold_sends_once,
    check_send_auto_hold_unhold_survives_press_rewrite,
    check_send_auto_hold_unhold_commit_fails,
    check_send_auto_hold_rehold_commit_fails,
    check_send_auto_hold_put_back_keeps_dismissal,
)
