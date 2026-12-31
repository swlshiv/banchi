"""T7 group: taking sent copies off again: outstanding takes, what is owed, sales after a send.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import contextlib
import os
import re
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import partial
from http import HTTPStatus
from unittest import mock
from harness.tests import Checks
from cli import cmd_reprice
from pipeline import corpus
from server import capture_server, pipeline_routes, send_routes, tcg_import
from store import db as store_db, files, master
from store.session import Store
from harness.tests.t7.common import (
    cid_at,
    ARTICUNO_SKU,
    DUNSPARCE_SKU,
    _live_export_bytes,
    _refusal_data,
    _refusal_text,
    attempt,
    capture_payload,
    entry,
    isolated_home,
    seam_run,
)
from harness.tests.t7.send_markdown import (
    _after_call,
    _age_receipt,
    _articuno_cards,
    _banner_send,
    _case,
    _from_press,
    _listing_counts,
    _live_export_priced,
    _markdown_dir,
    _open_order,
    _patched,
    _portal_rows,
    _posts,
    _press_and_age,
    _press_thread,
    _pushed,
    _receipt_write_fails,
    _refusal_text_route,
    _route_refusal,
    _settle_commit_fails,
    _settle_stops_before_commit,
    _settled_live,
    _store_commit_fails,
    _take_off_postings,
    send_portal,
    synced_home,
)


def check_master_take_off(checks: Checks) -> None:
    """A master_set pull's live copy comes off TCGplayer on one press (D100's exception).

    `docs/specs/master-set.md` section 5. The press is `POST /inventory/<box>/<index>/take-off`
    (`send_routes.do_master_take_off`); its readable state is the GET on the same path
    (`send_routes.master_take_off_state`), and the retire answer carries that state too. Every
    case goes through the real route against the loopback portal, and no case opens a socket.
    """
    checks.note("")
    checks.note("MASTER-SET TAKE-OFF — a master_set pull's live copy comes off TCGplayer, on one press")

    def retire(index, reason="master_set"):
        return capture_server.do_retire(3, index, {"cid": cid_at(3, index), "reason": reason})

    def press(index, **extra):
        """The press's answer, or `{"refused": code}` on the refusal."""
        try:
            return send_routes.do_master_take_off(3, index, {"confirm": True, "cid": cid_at(3, index), **extra})
        except pipeline_routes.PipelineRefusal as caught:
            return {"refused": caught.code}

    def state(index):
        return send_routes.master_take_off_state(3, index)

    # ------------------------------------------------ offered, sent, outstanding, undone
    with _case(checks, "offered, sent, undone"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        start = _listing_counts()
        checks.equal(
            (retire(3).get("take_off") or {}).get("state"),
            "offered",
            "THE RETIRE ANSWER CARRIES THE STATE: a master_set pull of a live SKU is offered",
        )
        checks.equal(state(3).get("excess"), 1, "one copy is live beyond what is on hand")
        checks.equal(state(3).get("closed_on_hand"), 0, "and the answer counts no closed copy where none is stood down")
        portal["rows"].clear()
        answer = press(3)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-1"},
            f"THE PORTAL RECEIVED ONE ROW, live 3 less on hand 2. Press: {answer.get('refused', 'sent')}",
        )
        taken = answer.get("take_off") or {}
        checks.equal(
            (taken.get("state"), taken.get("taken_off")),
            ("on_its_way", 1),
            "and the press answers that the take-off is on its way, with its size",
        )
        checks.equal(_listing_counts(), start, "THE STORE CHANGED NOTHING AT WRITE TIME")
        sent_price = next((row.get("MyPrice") for row in portal["rows"]), None)
        checks.equal(
            [(entry["price"], entry["replaced"], entry["run"]) for entry in _take_off_postings()],
            [(sent_price, sent_price, taken.get("stamp"))],
            "THE TAKE-OFF IS A POSTING: one row, the live price its file kept, run named by its receipt (D243)",
        )
        portal["rows"].clear()
        again = press(3)
        checks.ok(
            again.get("refused") == "take_off_outstanding" and not portal["rows"],
            f"A SECOND PRESS WHILE ONE IS OUTSTANDING is refused, nothing sent. Got: {again}",
        )
        checks.equal(state(3).get("state"), "on_its_way", "and the card reads on its way")
        _age_receipt(taken.get("stamp"))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(_listing_counts(), (2, 2), "THE LIVE CHECK THAT FINDS IT GONE lowers `pushed` and `live`")
        checks.equal(state(3).get("state"), "sent", "and the card reads sent")

        portal["rows"].clear()
        calls = len(portal["calls"])
        capture_server.do_retire(3, 3, {"undo": True, "cid": cid_at(3, 3)})
        checks.ok(
            len(portal["calls"]) == calls and not portal["rows"],
            "UNDOING THE RETIREMENT REACHES TCGPLAYER NOT AT ALL: it does not re-list by itself",
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "1"},
            "THE NEXT ORDINARY SEND LISTS THE RESTORED COPY: one row, add one",
        )

    # ------------------------------------------------ a settle cut off between its receipt and the store
    # A send of two and one of three, one copy taken off (equal files would be refused as a double send).
    # The mended store reads as a settled one does: the copy leaves the newest send.
    lower_takes = send_routes._lower_takes

    def cut_off(*args, **kwargs):  # the settle's own commit fails, and no write before it
        with _store_commit_fails():
            return lower_takes(*args, **kwargs)

    for label, cut in (("control: the settle finishes", False), ("the server stops before the commit", True)):
        with _case(checks, f"a take-off from two sends, {label}"), send_portal() as portal, synced_home():
            first = _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
            send_routes.do_live_check({})
            second = [(4, index, "Articuno", "161", None) for index in (1, 2, 3)]
            stamp = _press_and_age(checks, portal, second, {ARTICUNO_SKU: 2})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
            send_routes.do_live_check({})
            retire(2)
            taken = press(2).get("take_off") or {}
            checks.equal(
                (first != stamp, taken.get("taken_off"), [row[1] for row in Store().read().inventory.listing(ARTICUNO_SKU).later_sends]),
                (True, 1, [3]),
                f"PRECONDITION: one copy is taken off, and the second send counts three ({label})",
            )
            _age_receipt(taken.get("stamp"))
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 4})
            if cut:  # a server that stops puts no receipt back
                stopped = _patched(send_routes, "_receipt_undone_on_failure", lambda _undo: contextlib.nullcontext())
                with stopped, _patched(send_routes, "_lower_takes", cut_off):
                    attempt(lambda: send_routes.do_live_check({}))
                receipt = send_routes._read(send_routes.sends_dir() / taken.get("stamp"))
                checks.equal(
                    (receipt.get("take_marked"), _listing_counts()[0]), ([ARTICUNO_SKU], 5),
                    "PRECONDITION: the receipt says the take-off settled and the store still counts five sent",
                )
            send_routes.do_live_check({})
            listing = Store().read().inventory.listing(ARTICUNO_SKU)
            checks.equal(
                (_listing_counts()[0], [row[1] for row in listing.later_sends]), (4, [2]),
                f"A TAKE-OFF LEAVES THE NEWEST SEND ({label}): copies sent, and what the second send counts",
            )

    # ------------------------------------------------ a stood-down copy is not on hand to back a listing (D37)
    with _case(checks, "stood-down copy"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        with Store().write() as snapshot:
            snapshot.parked.upsert(entry(3, 2, market="0.05"))
        capture_server.do_review_stand_down(3, 2, {"reason": "not_listing", "cid": cid_at(3, 2)})
        retire(3)
        checks.equal(
            state(3).get("excess"),
            2,
            "THE CARD'S STATE DOES NOT COUNT THE STOOD-DOWN COPY ON HAND: one sellable, three live",
        )
        checks.equal(state(3).get("closed_on_hand"), 1, "and it counts that copy as closed and still on hand")
        portal["rows"].clear()
        press(3)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-2"},
            "THE TAKE-OFF DOES NOT COUNT IT EITHER: live 3 less the one sellable copy",
        )
        capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})
        checks.equal(state(3).get("closed_on_hand"), 0, "a closed copy that has sold is no longer counted on hand")

    # ------------------------------------------------ live equal to on hand: nothing is sent
    with _case(checks, "already matches"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        portal["rows"].clear()
        posts = list(_posts(portal))
        receipts = len(send_routes._receipts())
        answer = press(3)
        checks.equal(
            (answer.get("take_off") or {}).get("state"),
            "matches",
            f"LIVE EQUAL TO ON HAND says the listing already matches. Got: {answer.get('refused', answer)}",
        )
        checks.ok(
            not portal["rows"] and _posts(portal) == posts and len(send_routes._receipts()) == receipts,
            "and nothing is pushed, published or recorded",
        )
        checks.equal(_take_off_postings(), [], "and no take-off posting: no file was written")

    # ------------------------------------------------ only a master_set pull has the press
    with _case(checks, "refusals"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(1, "pulled")
        portal["rows"].clear()
        posts = list(_posts(portal))
        refused = {"on hand": press(2).get("refused"), "pulled": press(1).get("refused")}
        checks.equal(
            refused,
            {"on hand": "not_master_set", "pulled": "not_master_set"},
            "ONLY A master_set RETIREMENT HAS THE PRESS: an on-hand card and a pulled one are refused",
        )
        retire(3)
        checks.equal(
            press(3, confirm=False).get("refused"),
            "confirm_required",
            "and the press needs the owner's yes",
        )
        checks.ok(
            not portal["rows"] and _posts(portal) == posts,
            "nothing reaches TCGplayer",
        )
        checks.equal(_take_off_postings(), [], "and a refused press posts nothing")

    # ------------------------------------------------ a failed push leaves the retirement standing
    with _case(checks, "failed push"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        start = _listing_counts()
        retire(3)
        portal["refuse"] = {"uploadexportcsv"}
        failed = press(3)
        checks.ok("refused" in failed, "TCGplayer turns the take-off away, and the press fails")
        checks.equal(
            len(_take_off_postings()), 1,
            "A FAILED PUSH KEEPS ITS POSTING: the file was written, so the gate is behind it (D243)",
        )
        card = Store().read().inventory.cards[master.position_key(3, 3)]
        checks.equal(
            (card.state, card.retire_reason, _listing_counts()),
            (master.RETIRED, master.MASTER_SET, start),
            "THE RETIREMENT STANDS and the store is as it was",
        )
        read = state(3)
        checks.ok(
            read.get("state") == "failed" and read.get("failure"),
            f"the card reads failed, with the reason: {read}",
        )
        portal["refuse"] = set()
        portal["rows"].clear()
        press(3)
        checks.equal(_portal_rows(portal), {ARTICUNO_SKU: "-1"}, "and the next press tries again")

    # ------------------------------------------------ no seller session: no press, no call
    with _case(checks, "no seller session"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        cookie = os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
        try:
            calls = len(portal["calls"])
            checks.equal(state(3).get("state"), "no_session", "WITH NO SELLER SESSION the card reads so")
            checks.equal(press(3).get("refused"), "take_off_no_session", "and the press is refused by name")
            checks.equal(len(portal["calls"]), calls, "without a call to TCGplayer")
            checks.equal(_take_off_postings(), [], "and without a posting")
        finally:
            if cookie is not None:
                os.environ["TCGPLAYER_STORE_COOKIE"] = cookie

    # ------------------------------------------------ a copy sold after the live read is not taken off again
    with _case(checks, "sold after the read"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        retire(3)
        portal["rows"].clear()
        # The sale lands between the live read and the size: on hand 2 falls to 1, and one is sold since the read.
        with _after_call(send_routes, "_fetch_live", lambda: capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})):
            press(3)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-1"},
            "A COPY SOLD AFTER THE LIVE READ IS NOT TAKEN OFF AGAIN: live 3, on hand 1, one sold since: one copy",
        )

    # ------------------------------------------------ a card replaced between the live read and the posting is refused
    with _case(checks, "card replaced after the read"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        portal["rows"].clear()
        aimed = cid_at(3, 3)

        def replace_card():
            # The position's card is swapped for another, as a move-in leaves it: the cid the press
            # aimed by no longer names the card that stands there. The same plant `undo_built_on`
            # makes on a moved card's cid (`snapshot.inventory.cards[...].cid = ...`).
            with Store().write() as snapshot:
                snapshot.inventory.cards[master.position_key(3, 3)].cid = "replaced-after-the-read"

        refused = None
        with _after_call(send_routes, "_fetch_live", replace_card):
            try:
                send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": aimed})
            except master.AimRefused as caught:
                refused = caught
        checks.equal(
            type(refused).__name__, "CardChanged",
            "THE TAKE-OFF AIMS AGAIN WHERE IT POSTS: a card replaced after the live read is refused",
        )
        checks.ok(not portal["rows"], "and nothing reaches TCGplayer")
        checks.equal(_take_off_postings(), [], "and no take-off posting is written")

    # ------------------------------------------------ a push that ends unknown leaves the card and the take-off standing
    with _case(checks, "send unknown"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        start = _listing_counts()
        portal["published_then_5xx"] = True
        code, said = _refusal_text_route(
            lambda: send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
        ) or (None, "")
        checks.equal(
            code,
            "send_unknown",
            "TCGPLAYER ANSWERED 500 AFTER IT PUBLISHED: the press ends unknown",
        )
        checks.ok(
            "the copy came off" in said and "held" not in said.lower(),
            f"A MASTER-SET TAKE-OFF SPEAKS OF ITS OWN COPY, never of a held card. Said: {said}",
        )
        checks.equal(
            [sent.get("master_set_pull") for sent in send_routes.do_sends()["sends"] if sent.get("taken_off")],
            [True],
            "and its receipt says it is a master-set pull's",
        )
        card = Store().read().inventory.cards[master.position_key(3, 3)]
        checks.equal(
            (card.state, card.retire_reason),
            (master.RETIRED, master.MASTER_SET),
            "THE CARD AND ITS RETIREMENT ARE UNTOUCHED by an unknown push",
        )
        checks.equal(_listing_counts(), start, "and the store's counts wait for the live check")
        checks.equal(state(3).get("state"), "on_its_way", "THE TAKE-OFF STAYS OUTSTANDING: the card reads on its way")
        portal["rows"].clear()
        again = press(3)
        checks.ok(
            again.get("refused") == "take_off_outstanding" and not portal["rows"],
            f"and a second press is refused while the unknown take-off is outstanding. Got: {again}",
        )

    # ------------------------------------------------ an undo while the take-off is outstanding
    with _case(checks, "undo while outstanding"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        retire(3)
        pressed = press(3)
        stamp = (pressed.get("take_off") or {}).get("stamp")
        capture_server.do_retire(3, 3, {"undo": True, "cid": cid_at(3, 3)})
        # A send between the undo and the live check adds nothing: the copy still counts as sent,
        # so the store's pushed 3 and on hand 3 leave nothing to add, and no row reaches TCGplayer.
        portal["rows"].clear()
        try:
            between = send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        except pipeline_routes.PipelineRefusal as caught:
            between = {"refused": caught.code}
        checks.ok(
            between.get("refused") == "nothing_to_send" and not portal["rows"],
            "A SEND BETWEEN THE UNDO AND THE LIVE CHECK ADDS NOTHING: refused as nothing to send, no row",
            f"Got: {between}, rows: {_portal_rows(portal)}",
        )
        checks.equal(
            _listing_counts(), (3, 3),
            "AN UNDO LOWERS NOTHING: THE COUNTS STAY (3, 3) UNTIL THE LIVE CHECK SETTLES",
        )
        _age_receipt(stamp)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(_listing_counts(), (2, 2), "the live check settles the take-off, undo or no undo")
        portal["rows"].clear()
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "1"},
            "NO OVER-LIST: after the settle the ordinary send adds the one copy the undo put back, not two",
        )

    with _case(checks, "undo, then a send past the wait"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        retire(3)
        stamp = (press(3).get("take_off") or {}).get("stamp")
        capture_server.do_retire(3, 3, {"undo": True, "cid": cid_at(3, 3)})
        _age_receipt(stamp)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        portal["rows"].clear()
        refused = _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        checks.equal(
            (refused, _portal_rows(portal)),
            (None, {ARTICUNO_SKU: "1"}),
            "A SEND PAST THE WAIT SETTLES THE TAKE-OFF BY ITS OWN READ, with no live check, and adds the one copy the undo put back",
        )

    # ------------------------------------------------ a re-press of rows already sent says the retirement stands
    with _case(checks, "already sent"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        first = press(3)
        # TCGplayer still shows the copies after the wait: the take-off lapses, so nothing is outstanding.
        _age_receipt((first.get("take_off") or {}).get("stamp"))
        send_routes.do_live_check({})
        portal["rows"].clear()
        try:
            send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
            again = ("no refusal", "")
        except pipeline_routes.PipelineRefusal as caught:
            again = (caught.code, str(caught))
        checks.equal(
            again[0], "already_sent",
            "A RE-PRESS OF ROWS ALREADY SENT is refused as already sent, and nothing new is sent",
        )
        checks.ok(
            "retirement stands" in again[1] and "back on the list" not in again[1] and not portal["rows"],
            "THE ALREADY-SENT TAKE-OFF SAYS THE RETIREMENT STANDS, never that the copies are back on the list",
            f"Got: {again[1]}",
        )

    # ------------------------------------------------ two single presses on one SKU: the second is refused
    with _case(checks, "TWO SINGLE PRESSES RACE ON ONE SKU"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        retire(2)  # two master_set pulls of one SKU, each with its own press
        portal["rows"].clear()
        release = threading.Event()
        portal["hold"]["GET"] = release  # the first press stops at its live read, holding the press
        before = len(portal["calls"])
        answers: dict = {}
        first = _press_thread(lambda: send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)}), answers, "first")
        deadline = time.monotonic() + 20
        while not any(kind == "GET" for kind, _ in portal["calls"][before:]) and time.monotonic() < deadline:
            time.sleep(0.01)
        during = _press_thread(lambda: send_routes.do_master_take_off(3, 2, {"confirm": True, "cid": cid_at(3, 2)}), answers, "during")
        during.join(20)
        checks.equal(
            answers.get("during"), ("refused", "send_in_progress"),
            "TWO SINGLE PRESSES RACE ON ONE SKU: a press that comes while one holds the press is refused by the lock",
        )
        release.set()
        first.join(20)
        checks.equal(answers.get("first", ("",))[0], "sent", "and the first press lands")
        after = press(2)
        checks.equal(
            after.get("refused"), "take_off_outstanding",
            "TWO SINGLE PRESSES RACE ON ONE SKU: the second press, once the first has landed, is refused by the one-outstanding check",
        )
        checks.equal(
            len(portal["rows"]), 1,
            "TWO SINGLE PRESSES RACE ON ONE SKU: only the first press's one row reached TCGplayer",
        )

    # ------------------------------------------------ the route
    with _case(checks, "route"):
        checks.ok(
            bool(capture_server._TAKE_OFF_RE.match("/inventory/3/3/take-off"))
            and not capture_server._TAKE_OFF_RE.match("/inventory/3/3/take-off/extra")
            and not capture_server._RETIRE_RE.match("/inventory/3/3/take-off"),
            "THE ROUTE is /inventory/<box>/<index>/take-off and nothing shorter or longer",
        )


def check_correction_take_off(checks: Checks) -> None:
    """The take-off a correction waits on (D252): `POST /inventory/<box>/<index>/take-off` with the
    `sku`, `leaving` and `copies` its button named. The card is on hand and stays on hand.
    """
    checks.note("")
    checks.note("CORRECTION TAKE-OFF — the press takes only what its button named, off the listing it named")

    def aim(**extra):
        body = {"confirm": True, "cid": cid_at(3, 1), "sku": ARTICUNO_SKU, "leaving": 1, "copies": 1, **extra}
        return send_routes.do_master_take_off(3, 1, body)

    def press(**extra):
        """The press's answer, or `{"refused": code}` on the refusal."""
        try:
            return aim(**extra)
        except pipeline_routes.PipelineRefusal as caught:
            return {"refused": caught.code}

    def correct():
        return capture_server.do_correct_answer(3, 1, {"sku": DUNSPARCE_SKU, "cid": cid_at(3, 1)})

    @contextmanager
    def listed(label: str, live: int = 3):
        """Three copies on hand, sent and found live, then the portal reading `live`."""
        with _case(checks, label), send_portal() as portal, synced_home():
            _settled_live(checks, portal)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            portal["rows"].clear()
            yield portal

    with listed("sized off what stays") as portal:
        before = _listing_counts()
        took = press().get("take_off") or {}
        checks.equal(
            (_portal_rows(portal), took.get("state"), took.get("taken_off")),
            ({ARTICUNO_SKU: "-1"}, "on_its_way", 1),
            "3 live, 3 on hand, 1 leaving: one copy comes off and is on its way",
        )
        card = Store().read().inventory.cards[master.position_key(3, 1)]
        checks.equal(
            (card.sku, master.is_on_hand(card), _listing_counts()),
            (ARTICUNO_SKU, True, before),
            "and the card and the store's counts stay until the live check",
        )

    with listed("open orders") as portal:
        _open_order(ARTICUNO_SKU, 1, "O-ROOM")
        press(copies=2)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-2"},
            "a copy an open order holds does not stay for the listing: 1 leaving and 1 owed take two off",
        )

    with listed("already few enough", live=2) as portal:
        answer = press()
        checks.equal(
            ((answer.get("take_off") or {}).get("state"), _portal_rows(portal)),
            ("matches", {}),
            "TCGplayer already lists few enough: the answer says so and nothing is sent",
        )

    # Open orders hold more copies than stay, so what stays is below zero while nothing is live.
    with listed("open orders hold more than stay, none live", live=0) as portal:
        _open_order(ARTICUNO_SKU, 3, "O-SHORT")
        answer = press()
        checks.equal(
            (answer.get("refused"), (answer.get("take_off") or {}).get("state"), _portal_rows(portal)),
            (None, "matches", {}),
            "0 live with more open orders than copies left: the listing matches and nothing is sent",
        )
        refused = _refusal_text(correct)
        checks.equal(
            (refused, Store().read().inventory.cards[master.position_key(3, 1)].sku),
            (None, DUNSPARCE_SKU),
            "and the correction then goes through",
        )

    # The store's `live` still asks for a take-off and the live read cannot count the listing:
    # `matches` here would send the person back to the same refusal and the same button.
    with listed("no row in the live read") as portal:
        portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 0})
        code, said = _refusal_text_route(aim) or ("", "")
        checks.equal(
            (code, _portal_rows(portal)),
            ("take_off_uncounted", {}),
            "a listing the live read has no row for is not said to list few enough, and nothing is sent",
        )
        checks.ok(
            "no current count for this listing" in said,
            "and the refusal says TCGplayer's live list cannot count it",
            f"said: {said!r}",
        )

    with listed("sent inside the publish lag", live=2) as portal:
        stamp, record = next((s, r) for s, r in send_routes._receipts() if r.get("published_at"))
        record["published_at"] = datetime.now(timezone.utc).isoformat()
        send_routes._write(send_routes.sends_dir() / stamp, record)
        code, said = _refusal_text_route(aim) or ("", "")
        checks.equal(
            (code, _portal_rows(portal)),
            ("take_off_uncounted", {}),
            "a listing sent from here inside the publish lag is not said to list few enough",
        )
        checks.ok(
            "last 15 minutes" in said and re.search(r"Try again after \d{1,2}:\d\d [AP]M", said) is not None,
            "and the refusal says when to try again",
            f"said: {said!r}",
        )

    with listed("a bad leaving or copies") as portal:
        bad = {
            "leaving 0": {"leaving": 0},
            "leaving as text": {"leaving": "1"},
            "leaving as true": {"leaving": True},
            "no copies": {"copies": None},
            "copies 0": {"copies": 0},
        }
        checks.equal(
            {name: press(**extra).get("refused") for name, extra in bad.items()},
            {name: "take_off_not_needed" for name in bad},
            "a press with no usable number of cards or copies is refused by name",
        )
        checks.equal(_portal_rows(portal), {}, "and nothing is sent")

    with listed("the card moved to another listing") as portal:
        checks.equal(
            (press(sku=DUNSPARCE_SKU).get("refused"), _portal_rows(portal)),
            ("take_off_changed", {}),
            "a button shown for another listing than the card holds takes nothing off",
        )

    with listed("more than the button named", live=5) as portal:
        checks.equal(
            (press().get("refused"), _portal_rows(portal)),
            ("take_off_changed", {}),
            "a fresh read that needs more copies than the button named sends nothing",
        )
        press(copies=3)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            "control: a button that names the new number sends it",
        )

    with listed("fewer than the button named") as portal:
        press(copies=2)
        checks.equal(
            _portal_rows(portal), {ARTICUNO_SKU: "-1"}, "a smaller size than the button named still sends"
        )

    with listed("a failed push") as portal:
        portal["refuse"] = {"uploadexportcsv"}
        _code, said = _refusal_text_route(aim) or ("", "")
        checks.ok(
            "listing is as it was" in said and "retirement" not in said,
            "a failed take-off before a correction says the listing is as it was",
            f"said: {said!r}",
        )

    with listed("an unknown push") as portal:
        portal["published_then_5xx"] = True
        code, said = _refusal_text_route(aim) or ("", "")
        checks.ok(
            code == "send_unknown" and "the copy came off" in said and "held" not in said.lower(),
            "an unknown take-off before a correction speaks of the copy, never of a held card",
            f"code: {code}, said: {said!r}",
        )

    with listed("a take-off already pressed"):
        offer = (_refusal_data(correct).get("take_offs") or [{}])[0]
        checks.equal(
            (offer.get("sku"), offer.get("leaving"), offer.get("copies"), offer.get("then")),
            (ARTICUNO_SKU, 1, 1, "correct again"),
            "scope: before any press the correction is refused with the offer",
        )
        press()
        code, said = _refusal_text(correct) or ("", "")
        checks.ok(
            code == "old_sku_still_live"
            and re.search(r"waiting for a TCGplayer check\. Open Pricing after \d{1,2}:\d\d [AP]M", said) is not None,
            "a correction held by that take-off names Pricing and the time of the check",
            f"code: {code}, said: {said!r}",
        )
        checks.ok("take_offs" not in _refusal_data(correct), "and it offers no second press")

        # The same receipt as a downloaded file: nothing says it reached TCGplayer.
        stamp, record = next((s, r) for s, r in send_routes._receipts() if r.get("taken_off"))
        directory = send_routes.sends_dir() / stamp
        record["kind"] = send_routes.KIND_DOWNLOAD
        send_routes._write(directory, record)
        _code, said = _refusal_text(correct) or ("", "")
        checks.ok(
            "file you downloaded" in said and "Upload the file" in said and "Open Pricing" in said,
            "a take-off in a downloaded file is not called on its way: it says to upload the file",
            f"said: {said!r}",
        )

    # A send raises `pushed` and never `live`, so until what is live is read past the send's wait,
    # each copy it carried counts as live (D252).
    @contextmanager
    def just_sent(label: str, download: bool = False):
        """Three copies on hand, sent while none was live, with no check run since."""
        with _case(checks, label), send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, _articuno_cards(range(1, 4)))
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            how = {"download": True} if download else {"confirm": True}
            yield portal, send_routes.do_send({"runs": [run_dir.name], **how})["send"]["stamp"]

    def sku_now():
        return Store().read().inventory.cards[master.position_key(3, 1)].sku

    def check_live(portal, live: int) -> None:
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
        send_routes.do_live_check({})

    with just_sent("a correction just after a send") as (portal, stamp):
        before = (sku_now(), _listing_counts())
        with mock.patch.object(send_routes, "_has_session", return_value=True):
            code, said = _refusal_text(correct) or ("", "")
            data = _refusal_data(correct)
        checks.equal(
            (code, (sku_now(), _listing_counts())),
            ("old_sku_still_live", before),
            "3 sent and not checked: the correction waits and writes nothing",
        )
        checks.ok(
            "has not been checked since" in said
            and re.search(r"Open Pricing after \d{1,2}:\d\d [AP]M and press Refresh", said) is not None
            and "correct again" in said,
            "the refusal says the send is not checked, and when to open Pricing and press Refresh",
            f"said: {said!r}",
        )
        checks.ok(
            said != "" and "take_offs" not in data and re.search(r"\bTake \d|\d (more )?cop(y|ies)\b", said) is None,
            "and it offers no take-off and names no number of copies",
            f"said: {said!r}, data: {data!r}",
        )
        with mock.patch.object(send_routes, "_has_session", return_value=False):
            _code, said = _refusal_text(correct) or ("", "")
        checks.ok(
            "on the Runs screen press Refresh" in said and "Match the store" in said and "Pricing" not in said,
            "with no sign-in the refusal gives the Runs screen steps",
            f"said: {said!r}",
        )
        _age_receipt(stamp)
        check_live(portal, 2)
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "once a check past the wait reads 2 live and 2 copies stay, the correction goes through",
        )

    with just_sent("a downloaded file", download=True) as (portal, stamp):
        _age_receipt(stamp)
        check_live(portal, 0)
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        checks.ok(bool(record.get("check")), "scope: one check has read the downloaded file")
        code, said = _refusal_text(correct) or ("", "")
        checks.equal(
            (code, sku_now()),
            ("old_sku_still_live", ARTICUNO_SKU),
            "one check that finds none does not free a downloaded file's copies",
        )
        checks.ok(
            "file you downloaded" in said and "Upload the file" in said and "Open Pricing after" in said,
            "and the refusal says to upload the file, then when to open Pricing",
            f"said: {said!r}",
        )
        record["first_checked_at"] = record["checked_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        check_live(portal, 0)
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "after the second check that finds none, the correction goes through",
        )

    with just_sent("copies a check already found", download=True) as (portal, stamp):
        # A fourth copy that was not in the file, so 3 stay once the wrong card leaves.
        seam_run(checks, _articuno_cards([4]))
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 4)].sku = ARTICUNO_SKU
        _age_receipt(stamp)
        check_live(portal, 3)
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "the 3 copies the first check found count once: 3 live and 3 stay, so it goes through",
        )

    # A check or a read that keeps the store's figure of a SKU (published or marked down in the last 15
    # minutes) has not counted its copies, so a copy it credited is still counted as live.
    def wait_passes(stamp: str) -> None:
        """The send's wait ends after every press made so far, and its publish leaves the 15 minute window."""
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        passed = datetime.fromtimestamp(int(time.time()) + 1, timezone.utc)
        while datetime.now(timezone.utc) <= passed:
            time.sleep(0.05)
        record["check_after"] = passed.isoformat()
        record["published_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)

    def send_more(portal, home, indexes) -> str:
        run_dir, _ = seam_run(checks, _articuno_cards(indexes))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        return send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]

    def kept_at_zero(stamp: str, found: int) -> None:
        check = send_routes._read(send_routes.sends_dir() / stamp).get("check") or {}
        checks.equal(
            (check.get("found"), ARTICUNO_SKU in (check.get("reading") or {}), _listing_counts()[1]),
            (found, False, 0),
            "scope: the check found the copies and kept the stored live figure",
        )

    def waits(label: str) -> None:
        before = (sku_now(), _listing_counts())
        code, said = _refusal_text(correct) or ("", "")
        checks.equal(
            (code, (sku_now(), _listing_counts())),
            ("old_sku_still_live", before),
            f"{label}: the copies may all be live, so the correction waits and writes nothing",
        )

    def fourth_copy() -> None:
        seam_run(checks, _articuno_cards([4]))
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 4)].sku = ARTICUNO_SKU

    def screen_read(quantities: dict) -> dict:
        """The Runs screen's live check over an uploaded export with a row for each SKU in `quantities`."""
        live = _live_export_bytes(quantities).decode("utf-8")
        return pipeline_routes.do_reconcile_live({"export": {"name": "live.csv", "content": live}, "write": True})

    def forget_read_times() -> None:
        conn = store_db.connect(files.inventory_dir())
        try:
            conn.execute("DELETE FROM meta WHERE key LIKE 'live_checked_at:%'")
            conn.commit()
        finally:
            conn.close()

    with _case(checks, "sent again within 15 minutes"), send_portal() as portal, synced_home() as home:
        first = send_more(portal, home, (1, 2))
        second = send_more(portal, home, (3,))
        checks.equal(_listing_counts()[0], 3, "scope: two sends carried three copies")
        wait_passes(first)
        check_live(portal, 2)
        kept_at_zero(first, 2)
        waits("2 found by a check that kept the figure, 1 more just sent")
        _age_receipt(second)
        check_live(portal, 3)
        waits("3 read live and 2 would stay")
        fourth_copy()
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "once a check reads the listing the copies count once: 3 live and 3 stay, so it goes through",
        )

    with _case(checks, "read from the Runs screen, sent again within 15 minutes"), send_portal() as portal, \
            synced_home() as home:
        first = send_more(portal, home, (1, 2))
        send_more(portal, home, (3,))
        wait_passes(first)
        answered = screen_read({ARTICUNO_SKU: 2})
        checks.equal(
            (answered.get("wrote"), _listing_counts()[1]),
            (True, 0),
            "scope: the read wrote, and kept the stored live figure of the listing just sent",
        )
        waits("a read that held this listing back counts none of its copies")

    with _case(checks, "a Runs screen read with no row for the listing"), send_portal() as portal, \
            synced_home() as home:
        wait_passes(send_more(portal, home, (1, 2, 3)))
        answered = screen_read({DUNSPARCE_SKU: 0})
        checks.equal(
            (answered.get("wrote"), _listing_counts()),
            (True, (3, 0)),
            "scope: the read wrote, and its export had no row for the sent listing",
        )
        waits("a read with no row for this listing counts none of its copies")
        screen_read({ARTICUNO_SKU: 0})
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "control: a read whose row shows none live frees the copies",
        )

    with _case(checks, "an older export read after a newer one"), synced_home():
        conn = store_db.connect(files.inventory_dir())
        try:
            for stamp in ("2030-01-01T00:00:00+00:00", "2020-01-01T00:00:00+00:00"):
                store_db.set_live_checked_at(conn, stamp, [ARTICUNO_SKU])
            checks.equal(
                store_db.live_checked_at(conn, ARTICUNO_SKU),
                "2030-01-01T00:00:00+00:00",
                "an older export read later does not move the listing's read time back",
            )
        finally:
            conn.close()

    # A listing never read: an order placed after its oldest unchecked send took a copy of that send.
    for placed, through, label in (
        ("2999-01-01T00:00:00+00:00", True, "an order after an unchecked send counts once: 2 may be live, 2 stay"),
        ("2000-01-01T00:00:00+00:00", False, "an order placed before the send took none of its copies"),
    ):
        with just_sent(label) as (portal, stamp):
            fourth_copy()
            # A SKU has no read time of its own until a live check after the upgrade writes one.
            forget_read_times()
            checks.equal(
                Store().read().inventory.listings[ARTICUNO_SKU].live_as_of,
                None,
                f"scope, {label}: no reading of this listing is on record",
            )
            _open_order(ARTICUNO_SKU, 1, "O-SENT", placed_at=placed)
            if through:
                checks.equal((_refusal_text(correct), sku_now()), (None, DUNSPARCE_SKU), label)
            else:
                waits(label)

    with _case(checks, "marked down within 15 minutes"), send_portal() as portal, synced_home() as home:
        first = send_more(portal, home, (1, 2, 3))
        markdown = _markdown_dir(home, "20260924-170000")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_markdown_send(markdown.name, {"confirm": True})
        wait_passes(first)
        check_live(portal, 3)
        kept_at_zero(first, 3)
        waits("3 found by a check that kept the figure of a marked down listing")
        record = files.read_json(markdown / cmd_reprice.PUSH_RECORD, {})
        checks.ok(bool(record.get("published_at")), "scope: the mark-down published")
        files.write_json(markdown / cmd_reprice.PUSH_RECORD, dict(record, published_at="2000-01-01T00:00:00+00:00"))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({"force": True})
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "a read past both windows that finds none live frees the copies, though it moved no figure",
        )

    with just_sent("the take-off over an unchecked file", download=True) as (portal, stamp):
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        portal["rows"].clear()
        answer = press()
        checks.equal(
            (answer.get("refused"), (answer.get("take_off") or {}).get("state"), _portal_rows(portal)),
            ("take_off_uncounted", None, {}),
            "1 live read and 3 unchecked copies: the take-off does not answer matches, and sends nothing",
        )

    # A shipped order with no card pulled holds one, so the take-off is sized one higher.
    with listed("a shipped order with no card pulled") as portal:
        fourth_copy()
        _open_order(ARTICUNO_SKU, 1, "O-GONE-OUT", status="Shipped - In Transit", placed_at="2019-01-01T00:00:00+00:00")
        took = press().get("take_off") or {}
        checks.equal(
            (_portal_rows(portal), took.get("state"), took.get("taken_off")),
            ({ARTICUNO_SKU: "-1"}, "on_its_way", 1),
            "4 on hand, 3 live, 1 leaving, 1 shipped and not pulled: one copy comes off",
        )

    # One check has read the downloaded file and no check can follow it: a later Runs screen read ends the wait.
    with just_sent("a downloaded file, then a Runs screen read", download=True) as (portal, stamp):
        _age_receipt(stamp)
        check_live(portal, 0)
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        long_ago = "2000-01-01T00:00:00+00:00"
        record["first_checked_at"] = record["checked_at"] = record["check"]["read_at"] = long_ago
        send_routes._write(directory, record)
        forget_read_times()
        with Store().write() as snapshot:
            snapshot.inventory.listings[ARTICUNO_SKU].live_as_of = long_ago
        waits("scope: one check inside the wait, and no read since")
        screen_read({ARTICUNO_SKU: 0})
        checks.equal(
            (_refusal_text(correct), sku_now()),
            (None, DUNSPARCE_SKU),
            "a Runs screen read past the wait counts the file's copies, so the correction goes through",
        )

    # THE TAKE-OFF ROW CARRIES THE EXPORT'S PRICE, and the export shows the old one just after a publish.
    with _case(checks, "a new price just published"), send_portal() as portal, synced_home() as home:
        _settled_live(checks, portal)
        markdown = _markdown_dir(home, "20260924-180000")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_markdown_send(markdown.name, {"confirm": True})
        portal["rows"].clear()
        code, said = _refusal_text_route(aim) or ("", "")
        checks.equal(
            (code, _portal_rows(portal)),
            ("take_off_price_not_current", {}),
            "inside the publish wait the take-off sends nothing",
        )
        checks.ok(
            "old price" in said and re.search(r"Try again after \d{1,2}:\d\d [AP]M", said) is not None,
            "and the refusal says why and when to try again",
            f"said: {said!r}",
        )
        record = files.read_json(markdown / cmd_reprice.PUSH_RECORD, {})
        files.write_json(markdown / cmd_reprice.PUSH_RECORD, dict(record, published_at="2000-01-01T00:00:00+00:00"))
        press()
        checks.equal(
            _portal_rows(portal), {ARTICUNO_SKU: "-1"}, "control: past the publish wait the same press sends"
        )


def check_master_owed(checks: Checks) -> None:
    """The owed list on the send card (`docs/specs/master-set.md` section 5).

    `GET /pipeline/sends/owed` is `send_routes.do_owed_take_offs`. Each entry is pressed on its own,
    through `send_routes.do_master_take_off`: there is no press for all. An entry is owed while its
    take-off is offered, failed or waiting on a sign-in. It leaves when the take-off is on its way
    or sent, the listing already matches, or the retirement is undone.
    """
    checks.note("")
    checks.note("MASTER-SET OWED LIST — the send card lists every owed take-off, each with its own press")

    def owed():
        return send_routes.do_owed_take_offs()["owed"]

    def press_entry():
        """The entry's own press, or `{"refused": code}` on the refusal."""
        try:
            return send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
        except pipeline_routes.PipelineRefusal as caught:
            return {"refused": caught.code}

    def retire(index, reason="master_set"):
        return capture_server.do_retire(3, index, {"cid": cid_at(3, index), "reason": reason})

    # ------------------------------------------------ listed, pressed, settled
    with _case(checks, "listed, pressed, settled"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        checks.equal(owed(), [], "NOTHING PULLED, NOTHING OWED")
        retire(1, "pulled")
        checks.equal(owed(), [], "A pulled RETIREMENT IS NOT A MASTER-SET PULL: nothing owed")
        capture_server.do_retire(3, 1, {"undo": True, "cid": cid_at(3, 1)})
        calls = len(portal["calls"])
        retire(3)
        listed = owed()
        checks.equal(
            [(e["sku"], e["box"], e["index"], e["state"], e["excess"], e["failure"]) for e in listed],
            [(ARTICUNO_SKU, 3, 3, "offered", 1, None)],
            "A master_set PULL IS OWED, A pulled ONE IS NOT: sku, place, state, excess and failure text",
        )
        checks.ok(bool(listed and listed[0]["name"]), "and the entry carries the card's name")
        checks.equal(len(portal["calls"]), calls, "THE READ OPENS NO SOCKET")
        portal["rows"].clear()
        answer = press_entry()
        checks.equal(
            (answer.get("take_off") or {}).get("state"), "on_its_way",
            f"THE PRESS TAKES THE ENTRY OFF, and answers on its way. Got: {answer}",
        )
        checks.equal(_portal_rows(portal), {ARTICUNO_SKU: "-1"}, "one row reached TCGplayer, sized by the press")
        checks.equal(owed(), [], "AN ENTRY ON ITS WAY IS NOT OWED")
        portal["rows"].clear()
        checks.equal(press_entry().get("refused"), "take_off_outstanding", "and a second press on its way is refused")
        checks.ok(not portal["rows"], "so nothing is sent twice")
        _age_receipt(answer["take_off"]["stamp"])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(owed(), [], "AN ENTRY SENT AND SETTLED STAYS OFF THE LIST")

    # ------------------------------------------------ undone, and a listing that already matches
    with _case(checks, "undone and matching"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        capture_server.do_retire(3, 3, {"undo": True, "cid": cid_at(3, 3)})
        checks.equal(owed(), [], "AN UNDONE RETIREMENT LEAVES THE LIST")
        retire(3)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        portal["rows"].clear()
        answer = press_entry()
        checks.equal(
            (answer.get("take_off") or {}).get("state"), "matches",
            "A LISTING THAT ALREADY MATCHES is answered so, and nothing is sent",
        )
        checks.ok(not portal["rows"], "no row reached TCGplayer")
        checks.equal(owed(), [], "and it leaves the list, because the read settled the store's figure")

    # ------------------------------------------------ a failed try stays owed
    with _case(checks, "failed try"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        portal["refuse"] = {"uploadexportcsv"}
        failed = press_entry()
        checks.ok(failed.get("refused"), f"TCGplayer turns the take-off away, and the press says so: {failed}")
        listed = owed()
        checks.ok(
            [e["state"] for e in listed] == ["failed"] and listed[0]["failure"],
            f"A FAILED TRY STAYS OWED, with its failure text: {listed}",
        )
        portal["refuse"] = set()
        portal["rows"].clear()
        press_entry()
        checks.equal(_portal_rows(portal), {ARTICUNO_SKU: "-1"}, "and the next press tries it again")
        checks.equal(owed(), [], "and then it is on its way")

    # ------------------------------------------------ no seller session: listed, not pressable
    with _case(checks, "no seller session"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        retire(3)
        cookie = os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
        try:
            calls = len(portal["calls"])
            listed = owed()
            checks.equal(
                [(e["state"], e["press"]) for e in listed],
                [("no_session", False)],
                "WITH NO SELLER SESSION the entry is listed with no press, so it shows once a sign-in exists",
            )
            checks.equal(press_entry().get("refused"), "take_off_no_session", "and the press refuses it by name")
            checks.equal(len(portal["calls"]), calls, "without a call to TCGplayer")
        finally:
            if cookie is not None:
                os.environ["TCGPLAYER_STORE_COOKIE"] = cookie

    # ------------------------------------------------ two master_set pulls, one read of the outstanding set
    with _case(checks, "outstanding read once"), send_portal() as portal, synced_home():
        # A card carries its SKU only once its run is sent, so both runs are sent and confirmed first.
        run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        _age_receipt(sent["stamp"])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1})
        send_routes.do_live_check({})
        retire(1)
        retire(2)
        with mock.patch.object(send_routes, "_outstanding_takes", wraps=send_routes._outstanding_takes) as counted:
            listed = owed()
        checks.equal(
            sorted(entry["sku"] for entry in listed), sorted([ARTICUNO_SKU, DUNSPARCE_SKU]),
            "two master_set pulls are two owed entries, so the count below reads a list of two",
        )
        checks.equal(
            counted.call_count, 1,
            "THE OUTSTANDING SET IS READ ONCE PER LIST: two master_set pulls, one read, not one per card",
        )


def check_take_off_failure_words(checks: Checks) -> None:
    """Every take-off failure says the retirement stands, never that copies are back on a list.

    Each way a press can end known and failed is one case. The message is read at its source,
    from `send_routes.do_master_take_off`'s refusal."""
    checks.note("")
    checks.note("MASTER-SET TAKE-OFF — a failed take-off's message says the retirement stands")

    def failure_message(portal, refuse=None, patch_check=False):
        capture_server.do_retire(3, 3, {"reason": "master_set", "cid": cid_at(3, 3)})
        if refuse:
            portal["refuse"] = set(refuse)
        try:
            if patch_check:
                # `tcg_import._check` turning the file away, before any transaction.
                turned_away = tcg_import.FetchRefusal(
                    "tcg_import_bad_price", "SKU 1 is priced at 0.0, outside the range. Nothing was sent."
                )
                with mock.patch.object(tcg_import, "push_to_staged", side_effect=turned_away):
                    send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
            else:
                send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
        except pipeline_routes.PipelineRefusal as caught:
            return str(caught)
        return "no refusal"

    cases = {
        "a check refusal": {"patch_check": True},
        "TCGplayer refusing to open the upload": {"refuse": {"initializeexportcsv"}},
        "TCGplayer refusing the rows, rolled back": {"refuse": {"uploadexportcsv"}},
    }
    for label, kwargs in cases.items():
        with _case(checks, label), send_portal() as portal, synced_home():
            _settled_live(checks, portal)
            message = failure_message(portal, **kwargs)
            checks.ok(
                "retirement stands" in message
                and "back on the list" not in message
                and "Nothing came off TCGplayer" in message,
                f"{label.upper()}: the message says nothing came off and the retirement stands. Got: {message}",
            )

    with _case(checks, "TCGplayer showing no price"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3}, {ARTICUNO_SKU: ""})
        capture_server.do_retire(3, 3, {"reason": "master_set", "cid": cid_at(3, 3)})
        got = None
        try:
            send_routes.do_master_take_off(3, 3, {"confirm": True, "cid": cid_at(3, 3)})
        except pipeline_routes.PipelineRefusal as caught:
            got = (caught.status, caught.code)
        checks.equal(
            got,
            (HTTPStatus.CONFLICT, "take_off_no_price"),
            "NO PRICE TO KEEP IS A REFUSAL, NEVER A 5xx: the screen reads a 5xx as maybe gone",
        )


def check_send_take_outstanding(checks: Checks) -> None:
    """At most ONE outstanding take-off per SKU (the re-review of PR #768).

    A take-off is outstanding from the moment its file is written (a press or a download) until
    a live read newer than it settles it: the copies are gone (settled once, from that take), or
    they are still live after the check window (never landed, and only then may a new take be
    sized). While one is outstanding a press writes no take-off row for that SKU and says so in
    a sentence that names the card and says "outstanding". The press also works on the
    store-wide worklist, so a held SKU in none of the selected runs is still taken off.
    """
    checks.note("")
    checks.note("SEND PRESS — one outstanding take-off per SKU")

    def hold(sku, reason="keeping"):
        book = corpus.Corpus.read()
        if reason is None:
            book.answers.pop(sku, None)
        else:
            book.answers[sku] = corpus.Answer(value={"withheld": reason})
        book.write()

    def press(runs_, **extra):
        """`(answer, text)`: the press's answer and every sentence it said, or its refusal."""
        names = [run.name for run in runs_]
        try:
            answer = send_routes.do_send({"runs": names, "confirm": True, **extra})
            return answer, str(answer.get("console") or "")
        except pipeline_routes.PipelineRefusal as caught:
            return {"refused": caught.code}, f"{caught.code} {caught}"

    def long_ago(stamp):
        """Age a receipt past the check wait AND the upload window, so the digest guard that
        stops the same bytes twice in a row is not what these cases measure."""
        if not stamp:
            return
        _age_receipt(stamp)
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        old = "2000-01-01T00:00:00+00:00"
        record["at"] = old
        if record.get("pushed"):
            record["pushed"]["pushed_at"] = old
        send_routes._write(directory, record)

    def stamp_of(answer):
        return (answer.get("send") or {}).get("stamp")

    def says_outstanding(text):
        return "outstanding" in text and "Articuno" in text

    # ------------------------------------------------ A: never landed, then landed: settle once
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal, count=5, live=3)
        start, _ = _listing_counts()
        hold(ARTICUNO_SKU)
        first, _ = press([run_dir])
        long_ago(stamp_of(first))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})  # still live past the window: it never landed
        portal["rows"].clear()
        second, _ = press([run_dir])
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            "A TAKE THAT NEVER LANDED (still live past the window) MAY BE SIZED AGAIN",
        )
        long_ago(stamp_of(second))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        send_routes.do_live_check({})
        checks.equal(
            _listing_counts()[0],
            start - 3,
            "THE COPIES THAT WENT ARE SETTLED EXACTLY ONCE: `pushed` falls by three, not six",
        )
        settled_by = [
            stamp
            for stamp, record in send_routes._receipts()
            if ARTICUNO_SKU in (record.get("take_settled") or [])
        ]
        checks.equal(len(settled_by), 1, "and exactly one receipt carries the settlement")

    # ------------------------------------------------ B: a download not uploaded blocks a second
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        hold(ARTICUNO_SKU)
        send_routes.do_send({"runs": [run_dir.name], "download": True})
        portal["rows"].clear()
        answer, text = press([run_dir])
        checks.ok(
            ARTICUNO_SKU not in _portal_rows(portal),
            "A DOWNLOADED TAKE-OFF IS OUTSTANDING until a newer read settles it: the next "
            "press writes no second take-off file for that SKU",
        )
        checks.ok(says_outstanding(text), f"and says so, naming the card. Got: {text[-300:]!r}")
        checks.equal(answer.get("refused"), "copies_in_file", "and the refusal is the take-off's own")

    # ------------------------------------------------ C: a sale between two presses
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        hold(ARTICUNO_SKU)
        press([run_dir])
        capture_server.do_mark_sold(3, 3, {"cid": cid_at(3, 3)})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        portal["rows"].clear()
        answer, text = press([run_dir])
        checks.ok(
            ARTICUNO_SKU not in _portal_rows(portal),
            "A COPY SOLD BETWEEN TWO PRESSES INSIDE THE WINDOW does not size a second take-off "
            "while the first is outstanding",
        )
        checks.ok(says_outstanding(text), f"and the press says why. Got: {text[-300:]!r}")
        checks.equal(answer.get("refused"), "already_sent", "and the refusal is the sent take-off's own")

    # ------------------------------------------------ a failed store write leaves the take outstanding
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal, count=5, live=3)
        start, _ = _listing_counts()
        hold(ARTICUNO_SKU)
        sent, _ = press([run_dir])
        long_ago(stamp_of(sent))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        real = send_routes._lower_takes

        def broken(*args, **kwargs):
            raise OSError("the store would not write")

        send_routes._lower_takes = broken
        try:
            send_routes.do_live_check({})
        except OSError:
            pass
        finally:
            send_routes._lower_takes = real
        checks.ok(
            not any(
                ARTICUNO_SKU in (record.get("take_settled") or [])
                for _, record in send_routes._receipts()
            ),
            "A STORE WRITE THAT FAILED LEAVES THE TAKE OUTSTANDING: no receipt says it settled, "
            "so the next check settles it",
        )
        send_routes.do_live_check({})
        checks.equal(
            _listing_counts()[0],
            start - 3,
            "and the next check lowers `pushed` once, by three",
        )

    # ------------------------------------------------ the receipt, or the commit, fails at the settle
    # A press settles an old take-off off its own live read, so both ways in must land store and receipt together.
    for label, failing, by_press in (
        ("the receipt cannot be written", _receipt_write_fails, False),
        ("the store's commit fails", _settle_commit_fails, False),
        ("the receipt cannot be written at a press", _receipt_write_fails, True),
        ("the store's commit fails at a press", _settle_commit_fails, True),
        ("the server stops before the store commits", _settle_stops_before_commit, False),
        ("the server stops before the store commits at a press", _settle_stops_before_commit, True),
    ):
        with _case(checks, f"a settled take, {label}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal, count=5, live=5)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
            hold(ARTICUNO_SKU)
            sent, _ = press([run_dir])
            long_ago(stamp_of(sent))
            before_settle, _ = _listing_counts()
            checks.ok(before_settle > 2, f"PRECONDITION ({label}): more copies are counted sent than were taken off: {before_settle}")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            with failing() as refused:
                settle = partial(press, [run_dir]) if by_press else partial(send_routes.do_live_check, {})
                attempt(settle)
            checks.ok(bool(refused), f"PRECONDITION ({label}): the write was really made to fail")
            send_routes.do_live_check({})
            send_routes.do_live_check({"force": True})
            checks.equal(
                _listing_counts()[0],
                before_settle - 2,
                f"WHEN {label.upper()}, THE TWO COPIES TAKEN OFF LEAVE THE SENT COUNT ONCE, never twice "
                "and never not at all",
            )

    # ------------------------------------------------ two take-offs settle in one check, the second receipt fails
    with _case(checks, "two settled takes, the second receipt cannot be written"), send_portal() as portal, synced_home():
        cards = [(3, i, "Articuno", "161", None) for i in range(1, 6)]
        cards += [(4, i, "Dunsparce", "120", "normal") for i in range(1, 6)]
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        first = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        _age_receipt(first["stamp"])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5, DUNSPARCE_SKU: 5})
        send_routes.do_live_check({})
        stamps = []
        for sku, live in (
            (ARTICUNO_SKU, {ARTICUNO_SKU: 2, DUNSPARCE_SKU: 5}),
            (DUNSPARCE_SKU, {ARTICUNO_SKU: 2, DUNSPARCE_SKU: 2}),
        ):
            hold(sku)
            portal["live"] = _live_export_bytes(live)
            sent, _ = press([run_dir])
            stamps.append(stamp_of(sent))
        checks.ok(all(stamps), f"PRECONDITION: two presses took copies off: {stamps}")
        for stamp in stamps:
            long_ago(stamp)
        before_settle = (_pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU))
        checks.ok(min(before_settle) > 2, f"PRECONDITION: more copies are counted sent than were taken off: {before_settle}")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        with _receipt_write_fails(nth=2) as refused:
            attempt(lambda: send_routes.do_live_check({}))
        checks.ok(bool(refused), "PRECONDITION: the second receipt's write was really made to fail")
        send_routes.do_live_check({})
        send_routes.do_live_check({"force": True})
        checks.equal(
            (_pushed(ARTICUNO_SKU), _pushed(DUNSPARCE_SKU)),
            (before_settle[0] - 2, before_settle[1] - 2),
            "WHEN THE SECOND OF TWO RECEIPTS CANNOT BE WRITTEN, EACH CARD'S SENT COUNT FALLS BY ITS TAKE ONCE",
        )

    # ------------------------------------------------ G: a held SKU in none of the selected runs
    with send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        other, _ = seam_run(checks, [(4, 1, "Dunsparce", "120", "normal")])
        hold(ARTICUNO_SKU)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0})
        portal["rows"].clear()
        press([other])
        checks.equal(
            _portal_rows(portal).get(ARTICUNO_SKU),
            "-3",
            "THE PRESS WORKS ON THE STORE-WIDE WORKLIST: a held SKU in none of the selected "
            "runs is still taken off",
        )


def check_send_sold_since(checks: Checks) -> None:
    """A copy marked sold after a send still counts toward confirming it.

    A MUTATION-TESTED GUARD. Make `send_routes._sold_since` return 0 and the sold copy reads
    as missing: the send is judged `short`, though TCGplayer sold the copy it was shown.
    Each sale is counted by its own time, so the receipt carries no count of the sales before it.
    """
    checks.note("")
    checks.note("SEND CHECK — a copy sold since the send still confirms it")

    cards = [(3, 1, "Articuno", "161", None)]
    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        directory = send_routes.sends_dir() / sent["stamp"]
        record = send_routes._read(directory)
        checks.ok("sold_before" not in record, "THE RECEIPT CARRIES NO `sold_before`: no check reads it")
        record["check_after"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        # The one copy sold here, so TCGplayer no longer shows it live.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        summary = send_routes.do_live_check({})["checked"][0]
        checks.equal(
            (summary["state"], summary["check"]["found"], summary["check"]["expected"]),
            ("checked", 1, 1),
            "A COPY SOLD AFTER THE SEND CONFIRMS IT: the sale is the reason it is not live, and "
            "counting it as missing would hold a good send for a re-send",
        )

    def judged(label: str, stamp: str, copies: int) -> None:
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["check"]["found"], summary["check"]["expected"], summary["takeable"]),
            ("checked", copies, copies, 0),
            f"{label}: every copy sent sold, so none reads as never arrived and none is offered back",
        )

    with _case(checks, "an earlier wrong sale is undone after the send"), send_portal() as portal, synced_home():
        seam_run(checks, [(3, 2, "Articuno", "161", None)])
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 2)].sku = ARTICUNO_SKU
        capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})
        stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
        capture_server.do_mark_sold(3, 2, {"undo": True, "cid": cid_at(3, 2)})
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        judged("A SALE AFTER THE SEND COUNTS, WHATEVER EARLIER SALE WAS UNDONE", stamp, 1)

    with _case(checks, "a box of sold cards is deleted before the check"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
        for index in (1, 2):
            capture_server.do_mark_sold(3, index, {"cid": cid_at(3, index)})
        seam_run(checks, [(4, 1, "Articuno", "161", None), (4, 2, "Articuno", "161", None)])
        with Store().write() as snapshot:
            for index in (1, 2):
                snapshot.inventory.cards[master.position_key(4, index)].sku = ARTICUNO_SKU
        capture_server.do_delete_box(3)
        checks.equal(
            len(Store().read().inventory.positions_for_sku(ARTICUNO_SKU)), 2,
            "PRECONDITION: the sold cards went with their box, and two other copies are on hand",
        )
        judged("A SALE COUNTS AFTER ITS BOX IS DELETED", stamp, 2)

    with _case(checks, "a sold card with no listing, then its box deleted"), isolated_home():
        capture_server.do_capture(capture_payload(3))
        with Store().write() as snapshot:
            snapshot.inventory.cards[master.position_key(3, 1)].sku = ARTICUNO_SKU
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        checks.ok(ARTICUNO_SKU not in Store().read().inventory.listings, "PRECONDITION: the product has no listing")
        capture_server.do_delete_box(3)
        inventory = Store().read().inventory
        checks.equal(inventory.positions_for_sku(ARTICUNO_SKU), [], "PRECONDITION: the sold card went with its box")
        checks.equal(
            len(inventory.sales(ARTICUNO_SKU)), 1,
            "A SALE WITH NO LISTING STILL COUNTS AFTER ITS BOX IS DELETED",
        )

    # A SHIPPED ORDER'S COPY MARKED SOLD BY HAND, THEN ITS BOX DELETED: one sale, taken off once. Two
    # copies sent, one sold this way, and the other never landed.
    with _case(checks, "a hand-marked shipped copy, then its box deleted"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
        # Placed at the press second itself: the hand sale below can fall inside that second, and a sale
        # dated before its order does not stand for it.
        _open_order(ARTICUNO_SKU, 1, "O-BY-HAND", _from_press(stamp, 0), "Shipped - In Transit")
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        seam_run(checks, [(4, index, "Articuno", "161", None) for index in range(1, 6)])
        with Store().write() as snapshot:
            for index in range(1, 6):
                snapshot.inventory.cards[master.position_key(4, index)].sku = ARTICUNO_SKU
        capture_server.do_delete_box(3)
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["check"]["found"], summary["check"]["expected"], summary["takeable"], summary.get("sold_unpulled", 0)),
            (1, 2, 1, 0),
            "THE DELETED SALE IS TAKEN OFF ONCE: the copy that never landed is still missing and offered again",
        )


def check_send_sold_after_check(checks: Checks) -> None:
    """A copy sold after a check that missed it still confirms the send, never offered back.

    THE FROZEN RESULT. The first check past the wait can run while TCGplayer still shows the
    pre-send figure, and then it judges the send `short`. `send_routes._due` admits only
    waiting, unknown and written receipts, so a `short` one is never checked again. A sale
    that follows is never credited (`_sold_since` runs only inside `_credits`, for due
    receipts), and the banner and "Take them back" keep the stored figure.

    A SALE PROVES A COPY LANDED. The live figure is not the only witness. `live_before` is set
    one above every later live read, as it is for a SKU that already had a copy listed. The
    rise measured from the live figure alone comes to one less than the sale, so a fix that
    only re-checks `short` receipts and trusts that rise fails here. The copy that did not
    sell stays offered back, as it is today.

    Both orders are driven the way the screen drives them: the first check past the wait,
    then the owner's manual "Check what is live" (`force`) after a sale.
    """
    checks.note("")
    checks.note("SEND CHECK — a copy sold after a check that missed it still confirms the send")

    cards = [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)]
    for label, sold_first in (("sold after the check", False), ("sold before the check", True)):
        with send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
            directory = send_routes.sends_dir() / stamp
            record = send_routes._read(directory)
            record["live_before"] = {ARTICUNO_SKU: 1}
            send_routes._write(directory, record)
            _age_receipt(stamp)
            if sold_first:
                capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
            send_routes.do_live_check({})
            if not sold_first:
                before_sale = _banner_send(stamp)
                checks.equal(
                    (before_sale["check"]["found"], before_sale["takeable"]),
                    (0, 2),
                    f"PRECONDITION ({label}): the first check misses both copies, so both "
                    "are offered back",
                )
                capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
                send_routes.do_live_check({"force": True})
            summary = _banner_send(stamp)
            checks.equal(
                (summary["check"]["found"], summary["check"]["expected"], summary["takeable"]),
                (1, 2, 1),
                f"A SALE PROVES A COPY LANDED ({label}): the copy sold is found although the "
                "live figure still shows it gone, and only the copy that did not sell is "
                "offered back, so a good copy is never sent twice",
            )


CHECKS = (
    check_send_take_outstanding,
    check_master_take_off,
    check_correction_take_off,
    check_master_owed,
    check_take_off_failure_words,
    check_send_sold_since,
    check_send_sold_after_check,
)
