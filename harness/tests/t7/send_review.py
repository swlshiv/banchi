"""T7 group: the send's review: hazards, moved live rows, and the live reads after a send.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from unittest import mock
from harness.tests import Checks
from cli import cmd_reprice
from pipeline import corpus, reprice, sendguard, tcgcsv
from server import capture_server, pipeline_routes, send_routes, tcg_export
from store import clock, files, master, sendclaims
from store.session import Store
from harness.tests.t7.common import (
    ARTICUNO_SKU,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    FIXTURE_EXPORT,
    QuietHandler,
    _live_export_bytes,
    _spawn_server,
    attempt,
    command,
    request,
    seam_run,
)
from harness.tests.t7.send_markdown import (
    _Died,
    _GatedStore,
    _MOVED_ONLY,
    _after_call,
    _age_checks,
    _age_receipt,
    _apply_outcome,
    _articuno_cards,
    _banner_send,
    _case,
    _checked_twice,
    _dead_pid,
    _held,
    _listed_prices,
    _live_export_priced,
    _live_export_with,
    _markdown_dir,
    _moved_answer,
    _newer_sends,
    _open_order,
    _patched,
    _portal_rows,
    _posts,
    _press_and_age,
    _press_thread,
    _readable_markdown,
    _refusal_text_route,
    _refused_rows,
    _route_refusal,
    _send_over_wire,
    _sends_read_cost,
    _short_timeout,
    _store_commit_fails,
    _two_live_articuno,
    _two_names_sent,
    _typed_answer,
    _writes_held,
    send_portal,
    synced_home,
)


def check_send_hazards(checks: Checks) -> None:
    """The adversarial review's failures, each against the stand-in portal's own mode.

    EVERY CASE HERE WENT RED ON THE BUILD BEFORE IT. Two presses at once, a publish TCGplayer
    answered 500 after doing it, a rollback it refused, a chunk that never answered, a partial
    accept, one live rise read as two confirmations, a same-bytes rule that never forgot, an
    export with no quantity column. What is asserted is what the portal RECEIVED and what the
    store and the receipt say afterwards — never a message's wording.
    """
    checks.note("")
    checks.note("SEND HAZARDS — two presses, unclear answers, slow answers, partial answers")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    empty = {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    def newest():
        return send_routes.do_sends()["sends"][0]

    # ------------------------------------------------ Take Back and Dismiss during a live check
    with _case(checks, "take back and dismiss during a check"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        stamp = send_routes.do_send({"runs": [run_dir.name], "download": True})["send"]["stamp"]
        _checked_twice(stamp)
        _age_checks(stamp)
        pressed: List[int] = []

        def press_both() -> None:
            pressed.append(send_routes.do_take_back(stamp, {"confirm": True})["moved"])
            send_routes.do_dismiss(stamp, {})

        with _after_call(send_routes, "_fetch_live", press_both):
            ran = send_routes.do_live_check({})
        checks.equal(
            (ran["ran"], pressed),
            (True, [4]),
            "PRECONDITION: the check ran, and Take Back and Dismiss landed while it was reading",
        )
        checks.ok(
            send_routes._read(send_routes.sends_dir() / stamp)["checked_at"] > "2001",
            "control: the check still records its own reading on that receipt",
        )
        row = _banner_send(stamp)
        checks.equal(
            (row["state"], row["takeable"]),
            ("taken_back", 0),
            "A TAKE BACK MADE DURING A CHECK STAYS: the send is not offered for Take Back again",
        )
        checks.equal(row["warning"], None, "A DISMISS MADE DURING A CHECK STAYS: the warning does not come back")
        checks.equal(
            _route_refusal(lambda: send_routes.do_take_back(stamp, {"confirm": True})),
            "already_taken_back",
            "and a second Take Back moves nothing",
        )

    # ---------------------------------------- a send that stopped before it counted a copy
    with _case(checks, "a send that stopped before it counted a copy"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        real_run = pipeline_routes._run_sync

        def dies_at_emit(argv, *args, **kwargs):
            if "emit" in argv:
                raise _Died()
            return real_run(argv, *args, **kwargs)

        try:
            with _patched(pipeline_routes, "_run_sync", dies_at_emit):
                send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        except _Died:
            pass
        stamp = send_routes._receipts()[0][0]
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["holder"] = {"pid": _dead_pid(), "proc_start": "gone"}
        send_routes._write(directory, record)
        checks.equal(
            (record.get("phase"), bool(record.get("copies")), Store().read().send_claims.entries.get(stamp), _posts(portal)),
            ("deciding", False, None, []),
            "PRECONDITION: the server stopped while deciding, with no copy counted and nothing sent",
        )
        _age_receipt(stamp)
        send_routes.do_live_check({})
        row = _banner_send(stamp)
        checks.equal(
            row["state"],
            "failed",
            "A SEND THAT STOPPED BEFORE IT COUNTED A COPY IS CLOSED AS FAILED, never read as live",
        )
        checks.equal((row["takeable"], row["warning"]), (0, None), "and it offers nothing back and warns of nothing")

    # A PRICE CHANGE IS CLAIMED AT 0 COPIES: a press that stops after `emit` holds a claim that counted nothing.
    for label, stop in (("the server dies", _Died()), ("the server survives", OSError("stopped after emit"))):
        with _case(checks, f"a price-only send stopped after emit, {label}"), send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes(empty)
            send_routes.do_send({"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True})
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
            _typed_answer(ARTICUNO_SKU, "30.00")
            before = {one for one, _ in send_routes._receipts()}
            portal["calls"].clear()
            real_run = pipeline_routes._run_sync
            claimed: List[dict] = []

            def stops_after_emit(argv, *args, stop=stop, real_run=real_run, claimed=claimed, before=before, **kwargs):
                answer = real_run(argv, *args, **kwargs)
                if "emit" in argv:
                    claimed.extend(
                        (stamp, dict(claim.skus))
                        for stamp, claim in (
                            (one, Store().read().send_claims.get(one))
                            for one, _ in send_routes._receipts()
                            if one not in before
                        )
                        if claim is not None
                    )
                    raise stop
                return answer

            try:
                with _patched(pipeline_routes, "_run_sync", stops_after_emit):
                    send_routes.do_send({
                        "runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0},
                        "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"}],
                    })
            except BaseException:  # noqa: BLE001 — what the press raises is the stop itself
                pass
            checks.equal(
                ([skus for _, skus in claimed], _posts(portal)),
                ([{ARTICUNO_SKU: 0}], []),
                f"PRECONDITION ({label}): `emit` claimed the price change at 0 copies, and nothing was posted",
            )
            stamp = claimed[0][0]
            if isinstance(stop, _Died):
                directory = send_routes.sends_dir() / stamp
                record = send_routes._read(directory)
                record["holder"] = {"pid": _dead_pid(), "proc_start": "gone"}
                send_routes._write(directory, record)
                _age_receipt(stamp)
                # The first check's commit fails. The next check must still be able to close it.
                with _store_commit_fails() as commits_failed, contextlib.suppress(BaseException):
                    send_routes.do_live_check({})
                checks.ok(bool(commits_failed), "PRECONDITION: the first check's store commit failed")
                # A check that stops after the claim is released and before the receipt says failed.
                real_write = send_routes._write

                def dies_at_the_receipt(directory, record, real_write=real_write):
                    if (record.get("failure") or {}).get("code") == "send_stopped":
                        raise _Died()
                    real_write(directory, record)

                with _patched(send_routes, "_write", dies_at_the_receipt), contextlib.suppress(_Died):
                    send_routes.do_live_check({})
                checks.equal(
                    (
                        getattr(Store().read().send_claims.get(stamp), "state", None),
                        send_routes._read(send_routes.sends_dir() / stamp).get("failure"),
                    ),
                    ("released", None),
                    "PRECONDITION: the check stopped with the claim released and the receipt still open",
                )
                send_routes.do_live_check({})
                checks.equal(
                    _banner_send(stamp)["state"],
                    "failed",
                    "A PRICE-ONLY SEND THAT DIED BEFORE IT WENT IS CLOSED AS FAILED, never read as live",
                )
            else:
                checks.equal(
                    {one for one, _ in send_routes._receipts()},
                    before,
                    "A PRICE-ONLY SEND THAT STOPPED BEFORE IT WENT LEAVES NO RECEIPT",
                )
            # A released claim stays in the store as a tombstone, so read its state.
            checks.equal(
                getattr(Store().read().send_claims.get(stamp), "state", None),
                "released",
                f"({label}) and its claim is released",
            )
            if isinstance(stop, _Died):
                checks.equal(
                    _route_refusal(lambda run_dir=run_dir: send_routes.do_send({
                        "runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0},
                        "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"}],
                    })),
                    None,
                    "and the next send of those cards is not refused",
                )

    # ------------------------------------------------------- S1-a: two presses at once
    with _case(checks, "S1-a: two presses at once"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["gate"] = threading.Barrier(2)
        answers: Dict[int, tuple] = {}
        threads = [
            _press_thread(
                lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}),
                answers,
                index,
            )
            for index in (0, 1)
        ]
        for thread in threads:
            thread.join(60)
        kinds = sorted(kind for kind, _ in answers.values())
        checks.equal(
            kinds,
            ["refused", "sent"],
            f"TWO PRESSES AT ONCE: one sends and the other is refused, never both: {answers}",
        )
        checks.equal(
            [code for kind, code in answers.values() if kind == "refused"],
            ["send_in_progress"],
            "and the refusal names the press that is already sending",
        )
        checks.equal(
            _posts(portal).count("initializeexportcsv"),
            1,
            "ONE upload reached TCGplayer, not two",
        )
        checks.equal(
            {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]},
            {ARTICUNO_SKU: "3", DUNSPARCE_SKU: "1"},
            "and it carried each copy once",
        )
        checks.equal(pushed(ARTICUNO_SKU), 3, "and the store counts three Articuno sent, not six")

    # --------------------------------- S1-a: the store claim holds across processes too
    with _case(checks, "S1-a: the store claim holds across processes too"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        with Store().write() as writable:
            writable.send_claims.claim(
                "20260924-120000-aaaaaa", "listing", {ARTICUNO_SKU: 3}, pid=os.getpid()
            )
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "send_in_progress",
            "A LIVE STORE CLAIM ON A CARD refuses a press over it, whoever wrote the claim",
        )
        checks.equal(
            [name for name in _posts(portal)],
            [],
            "and nothing reaches TCGplayer's write side",
        )
        checks.equal(pushed(ARTICUNO_SKU), 0, "and no copy is counted sent")

    # ------------------------------------ S1-a: a stamp is unique within one second
    with _case(checks, "S1-a: a stamp is unique within one second"), synced_home():
        first, second = send_routes._new_stamp(), send_routes._new_stamp()
        checks.ok(
            first != second
            and (send_routes.sends_dir() / first).is_dir()
            and (send_routes.sends_dir() / second).is_dir(),
            f"two presses in one second get two directories of their own: {first}, {second}",
        )

    # ---------------- S1-a: a dropped connection sees the press still running, not a retry
    with _case(checks, "S1-a: a dropped connection sees the press still running, not a retry"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        release = threading.Event()
        portal["hold"] = {"movetolive": release}
        answers = {}
        thread = _press_thread(
            lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}), answers, 0
        )
        deadline = time.monotonic() + 20
        while "movetolive" not in _posts(portal) and time.monotonic() < deadline:
            time.sleep(0.05)
        running = newest()
        checks.equal(
            running["state"],
            "sending",
            "WHILE A PRESS RUNS, its receipt says so: a screen whose request dropped reads this",
        )
        gets = len([call for call in portal["calls"] if call[0] == "GET"])
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "send_in_progress",
            "and a second press is refused while the first still runs",
        )
        checks.equal(
            len([call for call in portal["calls"] if call[0] == "GET"]),
            gets,
            "before it asks TCGplayer anything",
        )
        release.set()
        thread.join(30)
        checks.equal(answers.get(0, ("", {}))[0], "sent", "and the first press still lands")
        checks.equal(newest()["state"], "waiting", "and its receipt moves on to the wait")

    # --------------------------------------------- S1-a: a holder that died is unknown
    with _case(checks, "S1-a: a holder that died is unknown"), synced_home():
        gone = subprocess.Popen(["true"])
        gone.wait()
        stamp = "20260924-120000-bbbbbb"
        send_routes._write(
            send_routes.sends_dir() / stamp,
            {
                "stamp": stamp, "kind": "send", "at": "2026-09-24T12:00:00+00:00",
                "phase": "publishing", "holder": {"pid": gone.pid, "proc_start": "gone"},
                "copies": {ARTICUNO_SKU: 3}, "copies_total": 3,
                "pushed": {"upload_id": "u-9", "rows": 1, "accepted": 1},
                "publish_started_at": "2026-09-24T12:00:05+00:00",
            },
        )
        checks.equal(
            newest()["state"],
            "unknown",
            "A PRESS WHOSE SERVER DIED MID-PUBLISH is unknown, never failed and never live",
        )

    # --------------------- S1-b: TCGplayer published, then answered 500 (unclear publish)
    with _case(checks, "S1-b: TCGplayer published, then answered 500 (unclear publish)"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["published_then_5xx"] = True
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "send_unknown",
            "AN UNCLEAR PUBLISH is its own answer: TCGplayer did not say whether they went live",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
            (3, 1),
            "and THE COPIES ARE NOT TAKEN BACK: they may be live, and taking them back would "
            "send them twice",
        )
        receipt = newest()
        checks.ok(
            receipt["state"] == "unknown" and receipt["held"],
            f"the receipt says unknown and holds its cards: {receipt['state']}, {receipt['held']}",
        )
        checks.ok(
            bool(receipt["take_back_after"]),
            "and says when taking them back will be safe",
        )
        # A NEW COPY OF A HELD CARD IS NOT SENT WHILE THE OUTCOME IS UNKNOWN.
        second, _ = seam_run(checks, [(4, 1, "Articuno", "161", None)])
        portal["calls"].clear()
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [second.name], "confirm": True})),
            "send_held",
            "A HELD CARD STAYS OUT OF EVERY SEND until a check past the wait resolves it",
        )
        checks.equal(_posts(portal), [], "and nothing is written to TCGplayer")
        checks.equal(
            _route_refusal(lambda: send_routes.do_take_back(receipt["stamp"], {"confirm": True})),
            "take_back_not_yet",
            "TAKE THEM BACK IS REFUSED before a check has run past the wait",
        )
        # THE WAIT PASSES AND TCGPLAYER SHOWS THEM: the unknown send did go live.
        _age_receipt(receipt["stamp"])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1})
        send_routes.do_live_check({})
        resolved = [s for s in send_routes.do_sends()["sends"] if s["stamp"] == receipt["stamp"]][0]
        checks.ok(
            resolved["state"] == "checked" and not resolved["held"],
            f"a check past the wait resolves it: found live, the hold released: {resolved['state']}",
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1})
        portal["published_then_5xx"] = False
        send_routes.do_send({"runs": [second.name], "confirm": True})
        checks.equal(
            portal["rows"][-1]["AddToQuantity"] if portal["rows"] else None,
            "1",
            "and the held card's new copy goes on the next press",
        )

    # --------------- S1-b / S1-c: a clear publish refusal whose rollback is ALSO refused
    with _case(checks, "S1-b / S1-c: a clear publish refusal whose rollback is ALSO refused"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["refuse"] = {"movetolive"}
        portal["fail"] = {"rollbackexportcsv"}
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "send_unknown",
            "A REFUSED ROLLBACK leaves the upload waiting at TCGplayer: the answer is unknown",
        )
        checks.equal(pushed(ARTICUNO_SKU), 3, "and the copies are not taken back")
        receipt = newest()
        checks.equal(
            (receipt["unknown"] or {}).get("upload_id"),
            "u-1",
            "the receipt names the upload that waits at TCGplayer",
        )
        _age_receipt(receipt["stamp"])
        portal["live"] = _live_export_bytes(empty)
        send_routes.do_live_check({})
        after = [s for s in send_routes.do_sends()["sends"] if s["stamp"] == receipt["stamp"]][0]
        checks.ok(
            after["state"] == "short" and after["takeable"] == 4,
            f"PAST THE WAIT, a check that finds none of them offers all four back: {after}",
        )
        taken = send_routes.do_take_back(receipt["stamp"], {"confirm": True})
        checks.equal(taken["moved"], 4, "and Take them back returns them")
        checks.equal(pushed(ARTICUNO_SKU), 0, "so the next send offers them again")

    # ---------------------- a push chunk refused whose rollback is refused: unknown too
    with _case(checks, "a push chunk refused whose rollback is refused: unknown too"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["fail"] = {"uploadexportcsv", "rollbackexportcsv"}
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "send_unknown",
            "A FAILED CHUNK WHOSE ROLLBACK FAILED is unknown: rows may wait at TCGplayer",
        )
        checks.equal(pushed(ARTICUNO_SKU), 3, "and nothing is taken back on a guess")
        checks.equal(_posts(portal).count("movetolive"), 0, "and nothing is published")

    # ----------------------------------------------------------- S2: the slow modes
    with _case(checks, "S2: the slow modes"), \
            send_portal() as portal, synced_home(), _short_timeout(0.4):
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["slow"] = {"GET": 1.2}
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "live_check_failed",
            "A LIVE READ THAT NEVER ANSWERS is the named refusal, not a crash",
        )
        checks.equal(_posts(portal), [], "and nothing is written to TCGplayer")
        checks.equal(pushed(ARTICUNO_SKU), 0, "and nothing is counted sent")
        try:
            tcg_export._open(tcg_export.live_endpoint(), cookie="a=b")
            code = None
        except tcg_export.FetchRefusal as refusal:
            code = refusal.code
        except Exception as caught:  # noqa: BLE001
            code = type(caught).__name__
        checks.equal(code, "tcg_unreachable", "every timeout on the transport is `tcg_unreachable`")

        with send_portal() as portal, synced_home(), _short_timeout(0.4):
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes(empty)
            portal["slow"] = {"uploadexportcsv": 1.2}
            code = _route_refusal(
                lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            )
            receipt = newest() if send_routes.do_sends()["sends"] else {}
            checks.ok(
                code == "send_rolled_back" and receipt.get("state") == "failed",
                f"A SLOW CHUNK after the copies were counted leaves a receipt: {code}, "
                f"{receipt.get('state')}",
            )
            checks.equal(portal["rolled"], ["u-1"], "and the upload is rolled back")
            checks.equal(pushed(ARTICUNO_SKU), 0, "and, the rollback confirmed, the copies are back")

        with send_portal() as portal, synced_home(), _short_timeout(0.4):
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes(empty)
            portal["slow"] = {"movetolive": 1.2}
            checks.equal(
                _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
                "send_unknown",
                "A SLOW PUBLISH is unknown: TCGplayer may have done it",
            )
            checks.equal(pushed(ARTICUNO_SKU), 3, "and the copies are held, not taken back")

    # ------------------------------------------------------- S2: the partial accept
    with _case(checks, "S2: the partial accept"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        portal["turn_away"] = 1
        answer = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        checks.ok(
            answer["accepted"] == 1 and answer["rows"] == 2 and answer["turned_away"] == 1,
            f"TCGPLAYER TOOK 1 OF 2 ROWS, and the receipt says so: {answer['accepted']} of "
            f"{answer['rows']}, {answer['turned_away']} turned away",
        )
        _age_receipt(answer["stamp"])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0})
        send_routes.do_live_check({})
        after = newest()
        checks.equal(
            ([row["sku"] for row in (after["check"] or {}).get("missing", [])], after["takeable"]),
            ([DUNSPARCE_SKU], 1),
            "the check names the copy turned away and offers exactly it back",
        )
        send_routes.do_take_back(answer["stamp"], {"confirm": True})
        checks.equal(
            (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
            (3, 0),
            "and taking it back returns the turned-away copy and nothing that went live",
        )

    # ---------------------------------------------------- S3: the same bytes, windowed
    with _case(checks, "S3: the same bytes, windowed"), synced_home():
        now = clock.now()
        # ROUND-1 STAMPS, WITHOUT THE RANDOM TAIL: the old shape still reads, and it is the
        # shape the round-1 build could see, so this case goes red on that build for the
        # right reason (it refused the 20-minute-old bytes) rather than by not seeing them.
        for stamp, age in (("20260924-110000", 20 * 60), ("20260924-115900", 60)):
            send_routes._write(
                send_routes.sends_dir() / stamp,
                {
                    "kind": "send", "digest": f"d{age}", "taken_back_at": None,
                    "pushed": {"upload_id": "u", "pushed_at": clock.iso(now - timedelta(seconds=age))},
                },
            )
        checks.equal(
            send_routes._already_pushed(f"d{20 * 60}"),
            None,
            "THE SAME BYTES PAST THE UPLOAD WINDOW do not refuse: the live read sees them now",
        )
        checks.equal(
            send_routes._already_pushed("d60"),
            "20260924-115900",
            "and the same bytes inside the window still do",
        )

    # --------------------------------------- S3: an export with no quantity column refuses
    with _case(checks, "S3: an export with no quantity column refuses"):
        for missing in (tcgcsv.SKU_COLUMN, tcgcsv.LIVE_QUANTITY_COLUMN):
            present = {tcgcsv.SKU_COLUMN: ARTICUNO_SKU, tcgcsv.LIVE_QUANTITY_COLUMN: "2"}
            present.pop(missing)
            try:
                sendguard.live_by_sku([present])
                refused = False
            except ValueError:
                refused = True
            checks.ok(refused, f"AN EXPORT WITH NO `{missing}` COLUMN is refused, never read as zero")

    # ----------------------------------------- S3: the first check fires past the lag
    with _case(checks, "S3: the first check fires past the lag"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        gap = clock.parse(sent["check_after"]) - clock.parse(sent["published_at"])
        checks.ok(
            gap.total_seconds() > cmd_reprice.PUBLISH_LAG_S,
            f"THE FIRST CHECK IS DUE PAST THE LAG, not at it: {gap.total_seconds()}s after the publish",
        )

    # ------------------------------------------- the mark-down: two presses at once
    with _case(checks, "the mark-down: two presses at once"):
        def markdown(home):
            return _markdown_dir(home, "20260924-130000")

        with send_portal() as portal, synced_home() as home:
            directory = markdown(home)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal["gate"] = threading.Barrier(2)
            answers = {}
            threads = [
                _press_thread(
                    lambda: send_routes.do_markdown_send(directory.name, {"confirm": True}),
                    answers,
                    index,
                )
                for index in (0, 1)
            ]
            for thread in threads:
                thread.join(60)
            checks.equal(
                sorted(
                    kind if kind == "sent" else f"{kind} {answer}"
                    for kind, answer in answers.values()
                ),
                ["refused send_in_progress", "sent"],
                f"TWO MARK-DOWN PRESSES AT ONCE: one sends, the other is refused by name: {answers}",
            )
            checks.equal(
                (_posts(portal).count("initializeexportcsv"), _posts(portal).count("movetolive")),
                (1, 1),
                "and the price file is pushed and published once",
            )

        with send_portal() as portal, synced_home() as home:
            directory = markdown(home)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal["published_then_5xx"] = True
            checks.equal(
                _route_refusal(lambda: send_routes.do_markdown_send(directory.name, {"confirm": True})),
                "send_unknown",
                "A MARK-DOWN WHOSE PUBLISH IS UNCLEAR is unknown, not failed",
            )
            record = pipeline_routes._read_push(directory) or {}
            checks.ok(
                bool(record.get("unknown")) and not record.get("published_at"),
                f"and its receipt stays, saying so, rather than being removed: {sorted(record)}",
            )


def check_send_review_r4(checks: Checks) -> None:
    """The round-3 adversarial review's failures (H1-H4), each red first on the round-3 build.

    H1: the live check credited a SKU's rise to the OLDEST due receipt, whatever its kind and
    whatever earlier checks had already credited. A download nobody uploaded took the credit
    for a send that went live, so the live send was offered back (A), and two checks each
    credited the same single copy (B). H3: the price wait held copies out of a listing send for
    a reason that was never true, since a mark-down writes its price into the price file.
    H4: two Take back presses at once both took the copies back. And a route shape the round-2
    stamp outgrew: the screen's take-back and file routes matched no new receipt.
    """
    checks.note("")
    checks.note("SEND REVIEW, ROUND 4 — what the round-3 review found, each red first")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    empty = {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    def receipt(stamp):
        return [s for s in send_routes.do_sends()["sends"] if s["stamp"] == stamp][0]

    def found(stamp, sku):
        """Copies of `sku` the receipt's last check credited it with."""
        summary = receipt(stamp)
        sent = send_routes._read(send_routes.sends_dir() / stamp).get("copies", {}).get(sku, 0)
        for row in (summary["check"] or {}).get("missing") or []:
            if row["sku"] == sku:
                return int(row["found"])
        return int(sent) if summary["check"] else 0

    def one_articuno(run_dir, **extra):
        return dict(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}}, **extra
        )

    # ------------- H1-A: a download nobody uploaded never takes a live send's credit
    with _case(checks, "H1-A: a download and a send, one check"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        download = send_routes.do_send(one_articuno(run_dir, download=True))["send"]["stamp"]
        sent = send_routes.do_send(one_articuno(run_dir, confirm=True))["send"]["stamp"]
        checks.equal(
            [row["AddToQuantity"] for row in portal["rows"]],
            ["1"],
            "H1-A: one Articuno is written to a file and not uploaded, and one is sent",
        )
        # THE SEND WENT LIVE. The downloaded file never left the Mac.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0})
        _age_receipt(download)
        _age_receipt(sent)
        send_routes.do_live_check({})
        live_send, file = receipt(sent), receipt(download)
        checks.equal(
            (live_send["state"], live_send["takeable"], found(sent, ARTICUNO_SKU)),
            ("checked", 0, 1),
            "H1-A: THE RISE IS THE SEND'S. Banchi saw its upload succeed, and the time of a "
            "download's upload is not known, so the send is credited first and is never "
            "offered back",
        )
        checks.equal(
            (file["state"], found(download, ARTICUNO_SKU)),
            ("written", 0),
            "H1-A: and the download is found at none, and waits for its second check",
        )
        checks.equal(
            _route_refusal(lambda: send_routes.do_take_back(sent, {"confirm": True})),
            "not_takeable",
            "H1-A: TAKE BACK OF THE LIVE SEND IS REFUSED, so the next press cannot send its copy "
            "again",
        )
        directory = send_routes.sends_dir() / download
        record = send_routes._read(directory)
        record["checked_at"] = record["first_checked_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        send_routes.do_live_check({})
        checks.equal(
            (receipt(download)["state"], receipt(download)["takeable"], receipt(sent)["state"]),
            ("short", 1, "checked"),
            "H1-A: THE SECOND CHECK STILL CREDITS THE SEND, not the file: the file's one copy "
            "comes back, and the send stays found",
        )
        send_routes.do_take_back(download, {"confirm": True})
        checks.equal(
            pushed(ARTICUNO_SKU),
            1,
            "H1-A: and after the file's copy comes back the store counts one Articuno out, "
            "which is what TCGplayer holds",
        )

    # ------------- H1-B: two checks never credit one copy twice
    with _case(checks, "H1-B: two sends, two checks, one copy live"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        first = send_routes.do_send(one_articuno(run_dir, confirm=True))["send"]["stamp"]
        # THE EXPORT HAS NOT SHOWN THE FIRST SEND YET (D273's lag), so the second press reads
        # the same baseline of none.
        second = send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1},
             "confirm": True}
        )["send"]["stamp"]
        # ONE ARTICUNO WENT LIVE, NOT TWO. The Dunsparce went too.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1})
        _age_receipt(first)
        send_routes.do_live_check({})
        checks.equal(
            (receipt(first)["state"], found(first, ARTICUNO_SKU)),
            ("checked", 1),
            "H1-B: the first check credits the one live Articuno to the older send",
        )
        _age_receipt(second)
        send_routes.do_live_check({})
        checks.equal(
            found(first, ARTICUNO_SKU) + found(second, ARTICUNO_SKU),
            1,
            "H1-B: ONE CREDIT LEDGER PER SKU ACROSS CHECKS: the second check does not credit "
            "the same live Articuno again. TCGplayer holds one, and the two receipts together "
            "claim one",
        )
        checks.equal(
            (receipt(second)["state"], receipt(second)["takeable"], found(second, DUNSPARCE_SKU)),
            ("short", 1, 1),
            "H1-B: so the second send is short one Articuno, which can come back, and its "
            "Dunsparce is found",
        )

    # ------------- H3: a listing send carries the price a mark-down just set
    with _case(checks, "H3: a listing send after a mark-down"), send_portal() as portal, \
            synced_home() as home:
        run_dir, _ = seam_run(checks, cards)
        priced = home / "live-priced.csv"
        priced.write_bytes(_live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "25.00"}))
        command(checks, "reprice", "list", str(priced), "--days", "9999", "--write")
        stamp = sorted((files.inventory_dir() / cmd_reprice.DIRNAME).iterdir())[-1].name
        applied = pipeline_routes.do_markdown_apply(
            stamp, {"edits": [{"sku": ARTICUNO_SKU, "price": "20.00"}], "write": True}
        )
        checks.ok(applied["ok"] and applied["wrote"], f"H3: the mark-down to 20.00 is written: {applied.get('ok')}")
        portal["live"] = priced.read_bytes()
        send_routes.do_markdown_send(stamp, {"confirm": True})
        # THE MARK-DOWN WENT LIVE MOMENTS AGO. The listing send comes straight after it.
        # TCGPLAYER SHOWS THE MARKED-DOWN FIGURE NOW. The stand-in portal keeps its own live export
        # across a mark-down, so the export is set to what the mark-down put live, and the listing
        # move names that figure as the price the screen showed (`was`).
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "20.00"})
        portal["rows"].clear()
        send_routes.do_send({"runs": [run_dir.name], "confirm": True, "moves": [{"sku": ARTICUNO_SKU, "price": "20.00", "copies": 1, "was": "20.00"}]})
        rows = {row["ProductConditionId"]: row for row in portal["rows"]}
        checks.equal(
            (rows.get(ARTICUNO_SKU) or {}).get("MyPrice"),
            "20.00",
            "H3: A LISTING SEND RIGHT AFTER A MARK-DOWN CARRIES THE MARKED-DOWN PRICE. The "
            "mark-down wrote it into the price file, so no row can put the old price back, and "
            "no copy waits",
        )

    # ------------- H4: two Take back presses at once take the copies back once
    with _case(checks, "H4: two take-backs at once"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0})
        _age_receipt(stamp)
        send_routes.do_live_check({})
        checks.equal(receipt(stamp)["takeable"], 3, "H4: the check offers three copies back")
        _GatedStore.gate = threading.Barrier(2, timeout=5)
        _GatedStore.arrived = []
        answers: Dict[int, tuple] = {}
        try:
            with _patched(send_routes, "Store", _GatedStore):
                threads = [
                    _press_thread(
                        lambda: send_routes.do_take_back(stamp, {"confirm": True}), answers, index
                    )
                    for index in (0, 1)
                ]
                for thread in threads:
                    thread.join(30)
        finally:
            _GatedStore.gate = None
        checks.equal(
            sorted(kind if kind == "sent" else f"{kind} {answer}" for kind, answer in answers.values()),
            ["refused already_taken_back", "sent"],
            f"H4: TWO TAKE BACK PRESSES AT ONCE: one takes the copies back, the other is "
            f"refused: {answers}",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
            (1, 0),
            "H4: and the store still counts the one live Articuno out: the copies came back once",
        )

    # ------------- H2: a taken-back receipt keeps its warning until it is dismissed
    with _case(checks, "H2: the warning a take-back keeps"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        download = send_routes.do_send(one_articuno(run_dir, download=True))
        # THE REST GO IN A SEND WHOSE PUBLISH AND ROLLBACK ARE BOTH REFUSED: its upload may
        # still wait in Staged.
        portal["refuse"] = {"movetolive"}
        portal["fail"] = {"rollbackexportcsv"}
        _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        portal["refuse"], portal["fail"] = set(), set()
        staged = [stamp for stamp, record in send_routes._receipts() if record.get("kind") == "send"][0]
        checks.equal(
            _route_refusal(lambda: send_routes.do_dismiss(staged, {})),
            "nothing_to_dismiss",
            "H2: before Take back there is no taken-back warning to dismiss",
        )
        _age_receipt(staged)
        send_routes.do_live_check({})
        send_routes.do_take_back(staged, {"confirm": True})
        checks.equal(
            receipt(staged)["warning"],
            "staged",
            "H2: A SEND TAKEN BACK WHOSE UPLOAD MAY WAIT IN STAGED KEEPS SAYING SO: publishing "
            "it now would list the copies twice",
        )
        # TWENTY NEWER SENDS, stamped a day later so none can sort before it.
        _newer_sends(send_routes.SENDS_SHOWN)
        listed = [s["stamp"] for s in send_routes.do_sends()["sends"]]
        # THE UNCONFIRMED FILE STAYS LISTED TOO, so both older sends stand past the newest shown.
        older = {staged, download["send"]["stamp"]}
        checks.ok(
            older <= set(listed) and len(listed) == send_routes.SENDS_SHOWN + len(older),
            "H2: and it is listed while it warns, however many newer sends there are",
        )
        dismissed = send_routes.do_dismiss(staged, {})["send"]
        checks.equal(
            (dismissed["warning"], staged in [s["stamp"] for s in send_routes.do_sends()["sends"]]),
            (None, True),
            "H2: a dismissed receipt that still holds a card stays listed past the newest shown",
        )
        # THE DOWNLOAD'S WAIT PASSES, so the held card is judged: nothing of this send is held or offered.
        _checked_twice(download["send"]["stamp"])
        checks.equal(
            (dismissed["warning"], staged in [s["stamp"] for s in send_routes.do_sends()["sends"]]),
            (None, False),
            "H2: until the owner dismisses it: then it warns no more, and ages off the list",
        )
        checks.equal(
            download.get("send", {}).get("warning"),
            None,
            "H2: a written file carries no taken-back warning before it is taken back",
        )
        record = send_routes._read(send_routes.sends_dir() / download["send"]["stamp"])
        record["taken_back_at"] = "2026-09-24T12:30:00+00:00"
        checks.equal(
            send_routes._warning(record),
            "old_file",
            "H2: A DOWNLOADED FILE TAKEN BACK WARNS: uploading the old file now would list its "
            "copies twice",
        )

    # ------------- an old send that still offers copies never ages off the list
    for label, download in (("a short send", False), ("a written file", True)):
        with _case(checks, f"{label} behind newer sends"), send_portal() as portal, synced_home():
            if download:
                run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None)])
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
                stamp = send_routes.do_send({"runs": [run_dir.name], "download": True})["send"]["stamp"]
            else:
                stamp = _press_and_age(checks, portal, [(3, 1, "Articuno", "161", None)], {ARTICUNO_SKU: 0})
                send_routes.do_live_check({})
            wanted = ("written", 0) if download else ("short", 1)
            row = _banner_send(stamp)
            checks.equal((row["state"], row["takeable"]), wanted, f"PRECONDITION: {label} still offers its copy")
            _newer_sends(send_routes.SENDS_SHOWN)
            rows = {row["stamp"]: (row["state"], row["takeable"]) for row in send_routes.do_sends()["sends"]}
            checks.equal(
                rows.get(stamp),
                wanted,
                f"{label.upper()} STAYS ON THE LIST, however many newer sends there are",
            )

    # ------------- the screen's routes read the stamp a press now writes
    with _case(checks, "the take-back and file routes read a round-2 stamp"), synced_home():
        stamp = "20260924-120000-abcdef"
        directory = send_routes.sends_dir() / stamp
        send_routes._write(
            directory,
            {"stamp": stamp, "kind": "download", "at": "2026-09-24T12:00:00+00:00",
             "phase": "done", "files": ["import.csv"], "copies": {ARTICUNO_SKU: 1},
             "copies_total": 1, "check_after": "2999-01-01T00:00:00+00:00"},
        )
        (directory / "import.csv").write_text("x\n", encoding="utf-8")
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            file_status, _, _ = request(port, "GET", f"/pipeline/sends/{stamp}/file?name=import.csv")
            back_status, back_body, _ = request(
                port, "POST", f"/pipeline/sends/{stamp}/take-back", payload={"confirm": True}
            )
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        checks.equal(
            (file_status, back_status, (json.loads(back_body or b"{}").get("error") or {}).get("code")),
            (200, 409, "take_back_not_yet"),
            "THE SCREEN'S ROUTES MATCH THE STAMP A PRESS WRITES: the file is served, and Take "
            "back answers for the receipt rather than 404",
        )


def check_send_review_r7(checks: Checks) -> None:
    """Round 7: the review of round 6 (R6-1 to R6-4) and the owner's ruling on R6-3, each red
    first on the round-6 build (9ee9b6e3).

    THE OWNER'S RULING, 2026-09-24 (R6-3): a new copy of a card already live carries Banchi's
    stored price, and TCGplayer lists every copy of one SKU at one price, so the live copies
    move with it. The BUTTON names every live copy that moves and its new price, and the press
    refuses a move it did not name. R6-1 (the orchestrator's call): the worklist names prices
    against the newest live export on disk, and a refusal carries the live price as data, so
    the screen can send again at the owner's price with the live price named.
    """
    checks.note("")
    checks.note("SEND REVIEW, ROUND 7 — live copies that move are named; a refusal carries data")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    typed = _typed_answer
    portal_rows = _listed_prices

    def refusal_of(fn):
        try:
            fn()
        except pipeline_routes.PipelineRefusal as caught:
            return caught
        return None

    # ------------- P11 (R6-3): a listing row moves live copies; the button must name the move
    with _case(checks, "P11: live copies move"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        typed(ARTICUNO_SKU, "19.99")
        refused = refusal_of(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        ))
        notes = ((getattr(refused, "data", None) or {}).get("refused")) or []
        checks.equal(
            (getattr(refused, "code", None), [(n["sku"], n["why"], n["live"], n["price"], n["copies"]) for n in notes]),
            ("price_refused", [(ARTICUNO_SKU, "move_unnamed", "22.03", "19.99", 2)]),
            "P11: A NEW COPY THAT WOULD MOVE TWO LIVE COPIES TO A PRICE THE BUTTON DID NOT NAME "
            "IS REFUSED, and the refusal carries the live price and the new one as data",
        )
        checks.equal(portal["rows"], [], "P11: and TCGplayer receives no row")
        sent = send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "moves": [{"sku": ARTICUNO_SKU, "price": "19.99", "copies": 2, "was": "22.03"}]}
        )["send"]
        checks.equal(
            (portal_rows(portal).get(ARTICUNO_SKU), [(m["sku"], m["copies"], m["price"], m["was"]) for m in sent["moves"]]),
            (("1", "19.99"), [(ARTICUNO_SKU, 2, "19.99", "22.03")]),
            "P11: NAMED, THE NEW COPY CARRIES THE STORED PRICE, and the receipt records the two "
            "live copies it moves and from what",
        )

    # ------------- R6-1: a refused price carries the live price, and one press sends again
    with _case(checks, "R6-1: send again at the live price"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        typed(ARTICUNO_SKU, "30.00")
        named = {"sku": ARTICUNO_SKU, "price": "30.00", "was": "25.99"}
        status, body = _send_over_wire(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True, "prices": [named]}
        )
        error = body.get("error") or {}
        notes = (error.get("data") or {}).get("refused") or []
        checks.equal(
            (status, error.get("code"), [(n["sku"], n["why"], n["live"], n["price"]) for n in notes]),
            (409, "price_refused", [(ARTICUNO_SKU, "live_moved", "22.03", "30.00")]),
            "R6-1: THE REFUSAL CARRIES {sku, live, price} AS DATA on the wire, so the screen can "
            "say 'TCGplayer shows $22.03 now. Send $30.00?'",
        )
        sent = send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "prices": [dict(named, was="22.03")]}
        )["send"]
        checks.equal(
            (portal_rows(portal), sent["prices"]),
            ({ARTICUNO_SKU: ("0", "30.00")}, 1),
            "R6-1: AND ONE PRESS WITH THE LIVE PRICE NAMED SENDS THE OWNER'S PRICE",
        )

    # ------------- R6-1: the worklist names what TCGplayer holds now, off the newest live export
    with _case(checks, "R6-1: the worklist's live price"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        _age_receipt(send_routes._receipts()[0][0])
        send_routes.do_live_check({})
        work = pipeline_routes.do_pipeline_worklist([run_dir.name])
        rows = {row["sku"]: row for row in work["skus"]}
        live = rows.get(ARTICUNO_SKU, {}).get("live_now") or {}
        checks.equal(
            (live.get("price"), live.get("copies"), rows.get(ARTICUNO_SKU, {}).get("snap", {}).get("now")),
            ("22.03", 3, "25.99"),
            "R6-1: THE WORKLIST CARRIES TCGPLAYER'S PRICE FROM THE NEWEST LIVE EXPORT (22.03), not "
            "only the join's (25.99)",
        )


def check_send_live_moved_left_out(checks: Checks) -> None:
    """D273: a named price whose live TCGplayer price is no longer the
    `was` Banchi sent (`live_moved`) is LEFT OUT, the rest of the press goes, and the card is named
    under `prices_left` with its live and shown figures. The press is not refused for it. The
    mark-down door still refuses such a price (`check_live_markdown_guards`).

    A press whose ONLY named price moved answers `price_refused` naming the card on each emit path:
    no run, one run, and several runs (the merged path). Never a bare `nothing_to_send`.
    """
    checks.note("")
    checks.note("SEND, LIVE MOVED — a named price TCGplayer moved is left out and named; the rest goes")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    # ------------- two typed prices, one moved: the moved one is left out, the other goes
    with _case(checks, "left out: two prices, one moved"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1}, "confirm": True}
        )
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"}
        )
        portal["rows"].clear()
        _typed_answer(ARTICUNO_SKU, "30.00")
        _typed_answer(DUNSPARCE_SKU, "12.00")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}, "confirm": True,
            "prices": [
                {"sku": ARTICUNO_SKU, "price": "30.00", "was": "25.99"},
                {"sku": DUNSPARCE_SKU, "price": "12.00", "was": "9.99"},
            ],
        })
        send = body.get("send") or {}
        checks.equal(status, 200, "TWO PRICES, ONE MOVED: the press is answered, not refused")
        checks.equal(
            _listed_prices(portal), {DUNSPARCE_SKU: ("0", "12.00")},
            "and only the unmoved row reaches TCGplayer: the moved card's live price is untouched",
        )
        checks.equal(
            [(n.get("sku"), n.get("why"), n.get("live"), n.get("shown")) for n in send.get("prices_left") or []],
            [(ARTICUNO_SKU, "live_moved", "22.03", "25.99")],
            "prices_left names the moved card with TCGplayer's live figure and the figure the screen showed",
        )

    # ------------- a moved price beside a sent quantity: the moved one is left out, the quantity goes
    with _case(checks, "left out: a moved price beside a sent quantity"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True})
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        _typed_answer(ARTICUNO_SKU, "30.00")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 1}, "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "25.99"}],
        })
        send = body.get("send") or {}
        checks.equal(
            (status, [(n.get("sku"), n.get("why"), n.get("live"), n.get("price")) for n in send.get("prices_left") or []]),
            (200, [(ARTICUNO_SKU, "live_moved", "22.03", "30.00")]),
            "MIXED PRESS: THE MOVED PRICE IS LEFT OUT AND NAMED with {sku, live, price}, and the press "
            "is answered, not refused",
        )
        checks.equal(
            {sku: qty for sku, (qty, _) in _listed_prices(portal).items()},
            {DUNSPARCE_SKU: "1"},
            "and the sent quantity reaches TCGplayer: Dunsparce is listed, Articuno's price is not",
        )

    # ------------- a client's ticked on a typed price in a press with a run is not carried to its note
    with _case(checks, "left out: a forged tick on a typed price beside a sent quantity"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True})
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        _typed_answer(ARTICUNO_SKU, "30.00")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 1}, "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "25.99", "ticked": True}],
        })
        send = body.get("send") or {}
        note = next(iter(send.get("prices_left") or []), {})
        checks.equal(
            (status, note.get("sku"), note.get("why"), note.get("ticked", "<absent>")),
            (200, ARTICUNO_SKU, "live_moved", "<absent>"),
            "FORGED TICK: the press is answered, the moved typed price is named, and the note names no tick, "
            "since the server holds none for a typed price",
        )

    # ------------- only the named price moved, on the no-run path
    with _case(checks, "only price moved: no run"), send_portal() as portal, synced_home():
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        status, body = _send_over_wire({
            "runs": [], "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "22.50", "was": "21.00"}],
        })
        answer = _moved_answer(status, body, ARTICUNO_SKU)
        checks.equal(
            answer, _MOVED_ONLY,
            f"NO RUN, ONLY PRICE MOVED: the refusal names the card, not a bare nothing_to_send "
            f"(answered {answer})",
        )
        checks.equal(_listed_prices(portal), {}, "and no row reaches TCGplayer")

    # ------------- only the named price moved, on the one-run path
    with _case(checks, "only price moved: one run"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        _typed_answer(ARTICUNO_SKU, "22.50")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}, "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "22.50", "was": "21.00"}],
        })
        answer = _moved_answer(status, body, ARTICUNO_SKU)
        checks.equal(
            answer, _MOVED_ONLY,
            f"ONE RUN, ONLY PRICE MOVED: the refusal names the card, not a bare nothing_to_send "
            f"(answered {answer})",
        )
        checks.equal(_listed_prices(portal), {}, "and no row reaches TCGplayer")

    # ------------- only the named price moved, on the merged path: copies in two runs
    with _case(checks, "only price moved: several runs"), send_portal() as portal, synced_home():
        articuno_run, _ = seam_run(checks, [(3, i, "Articuno", "161", None) for i in (1, 2, 3)])
        dunsparce_run, _ = seam_run(checks, [(4, 1, "Dunsparce", "120", "normal")])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({
            "runs": [articuno_run.name, dunsparce_run.name],
            "quantities": {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, "confirm": True,
        })
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        portal["rows"].clear()
        _typed_answer(ARTICUNO_SKU, "22.50")
        status, body = _send_over_wire({
            "runs": [articuno_run.name, dunsparce_run.name],
            "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}, "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "22.50", "was": "21.00"}],
        })
        answer = _moved_answer(status, body, ARTICUNO_SKU)
        checks.equal(
            answer, _MOVED_ONLY,
            f"SEVERAL RUNS, ONLY PRICE MOVED: the refusal names the card, not a bare nothing_to_send "
            f"(answered {answer})",
        )
        checks.equal(_listed_prices(portal), {}, "and no row reaches TCGplayer")


def check_send_live_moved_listing_left_out(checks: Checks) -> None:
    """D273, FOR LISTING ROWS: a new copy of a card already live writes
    Banchi's price over the one TCGplayer shows. When that live price is no longer the `was` the
    button named (`live_moved`), the card's LISTING ROW is left out with its copies, the rest of the
    press goes, and the card is named under `prices_left` with its live copies. A press whose only
    listing row moved answers `price_refused` carrying those copies. A move with no `was` on a live
    card is left out too (fail-safe). A card with no live copy has no price to overwrite and goes.
    """
    checks.note("")
    checks.note("SEND, LIVE MOVED, LISTING ROWS — a new copy whose live price moved is left out with its copies")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    # ------------- a moved listing row is left out with its copies; a new card's row beside it goes
    with _case(checks, "listing left out: beside a new card"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        _two_live_articuno(portal, [run_dir.name])
        _typed_answer(DUNSPARCE_SKU, "12.00")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "confirm": True,
            "moves": [{"sku": ARTICUNO_SKU, "price": "30.00", "copies": 2, "was": "25.99"}],
        })
        send = body.get("send") or {}
        checks.equal(status, 200, "LISTING, BESIDE A NEW CARD: the press is answered, not refused")
        checks.equal(
            _listed_prices(portal), {DUNSPARCE_SKU: ("1", "12.00")},
            "and TCGplayer gets no row for Articuno: neither its new copy nor its two live copies "
            "move, and the new card's row goes",
        )
        checks.equal(
            [(n.get("sku"), n.get("why"), n.get("copies"), n.get("live"), n.get("shown")) for n in send.get("prices_left") or []],
            [(ARTICUNO_SKU, "live_moved", 2, "22.03", "25.99")],
            "prices_left names the listing card with its two live copies, TCGplayer's live figure and "
            "the figure the screen showed",
        )

    # ------------- the only listing row moved: the press answers price_refused, carrying its copies
    with _case(checks, "listing left out: the only row"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        _two_live_articuno(portal, [run_dir.name])
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
            "moves": [{"sku": ARTICUNO_SKU, "price": "30.00", "copies": 2, "was": "25.99"}],
        })
        refused = ((body.get("error") or {}).get("data") or {}).get("refused") or []
        checks.equal(
            (status, _moved_answer(status, body, ARTICUNO_SKU), [(n.get("sku"), n.get("why"), n.get("copies")) for n in refused]),
            (409, _MOVED_ONLY, [(ARTICUNO_SKU, "live_moved", 2)]),
            "ALL LISTING ROWS LEFT OUT: the refusal names the card as live_moved and carries its two live "
            "copies, not a bare nothing_to_send",
        )
        checks.equal(_listed_prices(portal), {}, "and no row reaches TCGplayer")

    # ------------- a move that names no price the screen showed is left out, fail-safe
    with _case(checks, "listing left out: no was"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        _two_live_articuno(portal, [run_dir.name])
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
            "moves": [{"sku": ARTICUNO_SKU, "price": "30.00", "copies": 2}],
        })
        refused = ((body.get("error") or {}).get("data") or {}).get("refused") or []
        checks.equal(
            (status, _moved_answer(status, body, ARTICUNO_SKU), [(n.get("sku"), n.get("why"), n.get("copies")) for n in refused]),
            (409, _MOVED_ONLY, [(ARTICUNO_SKU, "live_moved", 2)]),
            "A MOVE WITH NO `was` ON A LIVE CARD IS LEFT OUT: the button named no price the screen showed, "
            "so TCGplayer's live price is not taken as the one it showed",
        )
        checks.equal(_listed_prices(portal), {}, "and no row reaches TCGplayer")

    # ------------- control: a card with no live copy has no price to overwrite, and its row goes
    with _case(checks, "listing: a new card goes alone"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        _two_live_articuno(portal, [run_dir.name])
        _typed_answer(DUNSPARCE_SKU, "12.00")
        status, body = _send_over_wire({
            "runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0}, "confirm": True,
        })
        checks.equal(
            (status, _listed_prices(portal)),
            (200, {DUNSPARCE_SKU: ("1", "12.00")}),
            "CONTROL, A NEW CARD WITH NO LIVE COPY: its listing row goes at its typed price",
        )


def check_send_live_moved_listing_merged_runs(checks: Checks) -> None:
    """A MOVED LISTING ROW IS LEFT OUT ON THE MERGED PATH TOO. The screen sends every run in one press,
    so `_run_merged` must leave the moved copies out of its merged plan, not only a single run's. Two
    runs: Articuno's live price moved after the screen drew it, so its copies stay out, its `pushed`
    holds, and the receipt counts only what went; the other run's row goes. Control: the same two runs
    with a `was` that matches, and both rows go.
    """
    checks.note("")
    checks.note("SEND, LIVE MOVED, LISTING ROW, SEVERAL RUNS — the merged press leaves the moved copies out")

    articuno = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    dunsparce = [(4, 1, "Dunsparce", "120", "normal")]

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    # ------------- a moved listing row across two runs: its copies stay out, the other run's row goes
    with _case(checks, "merged listing left out: the other run's row goes"), send_portal() as portal, synced_home():
        articuno_run, _ = seam_run(checks, articuno)
        dunsparce_run, _ = seam_run(checks, dunsparce)
        _two_live_articuno(portal, [articuno_run.name, dunsparce_run.name])
        _typed_answer(DUNSPARCE_SKU, "12.00")
        before = pushed(ARTICUNO_SKU)
        checks.equal(before, 2, "fixture: the setup press pushed Articuno's two live copies")
        status, body = _send_over_wire({
            "runs": [articuno_run.name, dunsparce_run.name], "confirm": True,
            "moves": [{"sku": ARTICUNO_SKU, "price": "30.00", "copies": 2, "was": "25.99"}],
        })
        send = body.get("send") or {}
        checks.equal(status, 200, "MERGED, LISTING ROW MOVED: the press is answered, not refused")
        checks.equal(
            ARTICUNO_SKU in _listed_prices(portal), False,
            "and no row for Articuno reaches TCGplayer: its new copy and its two live copies stay out",
        )
        checks.equal(
            _listed_prices(portal).get(DUNSPARCE_SKU), ("1", "12.00"),
            "and the other run's row goes at its typed price",
        )
        checks.equal(pushed(ARTICUNO_SKU), before, "and the moved card's pushed count is unchanged: no copy was marked sent")
        checks.equal(send.get("copies"), 1, "THE RECEIPT COUNTS ONLY WHAT WENT: the other run's one copy")
        checks.equal(
            [(n.get("sku"), n.get("why"), n.get("copies")) for n in send.get("prices_left") or []],
            [(ARTICUNO_SKU, "live_moved", 2)],
            "prices_left names the moved card with its two live copies",
        )

    # ------------- control: the same two runs, and a `was` that matches the live price: both rows go
    with _case(checks, "merged listing, control: a matching was sends both runs' rows"), send_portal() as portal, synced_home():
        articuno_run, _ = seam_run(checks, articuno)
        dunsparce_run, _ = seam_run(checks, dunsparce)
        _two_live_articuno(portal, [articuno_run.name, dunsparce_run.name])
        _typed_answer(DUNSPARCE_SKU, "12.00")
        status, body = _send_over_wire({
            "runs": [articuno_run.name, dunsparce_run.name], "confirm": True,
            "moves": [{"sku": ARTICUNO_SKU, "price": "30.00", "copies": 2, "was": "22.03"}],
        })
        listed = _listed_prices(portal)
        checks.equal(status, 200, "CONTROL, MERGED, A MATCHING WAS: the press is answered")
        checks.equal(sorted(listed), sorted([ARTICUNO_SKU, DUNSPARCE_SKU]), "CONTROL: both runs' rows reach TCGplayer")
        checks.equal(listed.get(ARTICUNO_SKU, (None, None))[1], "30.00", "and Articuno's row moves to its typed price")
        checks.equal(listed.get(DUNSPARCE_SKU), ("1", "12.00"), "and the other run's row goes at its typed price")


def check_send_review_r8(checks: Checks) -> None:
    """Round 8: the review of round 7 (R7-1, R7-3, R7-4), each red first on the round-7 build
    (19c3bc3e). A move of live copies under the floor is refused and never offered back; a move
    carries its count and the count must match; a live row with copies and no price moves."""
    checks.note("")
    checks.note("SEND REVIEW, ROUND 8 — a move's floor, its count, and a live row with no price")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    def typed(sku, price):
        book = corpus.Corpus.read()
        book.answers[sku] = corpus.Answer(value=price)
        book.write()

    def refusal_of(fn):
        try:
            fn()
        except pipeline_routes.PipelineRefusal as caught:
            return caught
        return None

    def notes(refused):
        return [
            (n["sku"], n["why"], n["live"], n["price"], n["copies"])
            for n in ((getattr(refused, "data", None) or {}).get("refused") or [])
        ]

    def opened(refused):
        return str((getattr(refused, "data", None) or {}).get("sentence"))

    def two_live(portal, run_dir, price):
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: price})
        portal["rows"].clear()

    # ------------- R7-1: a move of live copies under the floor is refused, and is data
    with _case(checks, "R7-1: a move under the floor"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        two_live(portal, run_dir, "22.03")
        typed(ARTICUNO_SKU, "0.05")
        refused = refusal_of(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "moves": [{"sku": ARTICUNO_SKU, "price": "0.05", "copies": 2}]}
        ))
        checks.equal(
            (getattr(refused, "code", None), notes(refused)),
            ("price_refused", [(ARTICUNO_SKU, "below_floor", "22.03", "0.05", 2)]),
            "R7-1: A NAMED MOVE THAT WOULD TAKE TWO LIVE COPIES UNDER THE FLOOR IS REFUSED "
            "`below_floor`, as data",
        )
        checks.equal(
            [part in opened(refused) for part in ("Articuno", "is under your floor of", "Then try again.")],
            [True, True, True],
            f"R7-1: the card, the cause and the next step are in the open. Said: {opened(refused)}",
        )
        checks.equal(portal["rows"], [], "R7-1: and TCGplayer receives no row")

    # ------------- R7-3: the button's count of live copies must be TCGplayer's
    with _case(checks, "R7-3: a move's count"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        two_live(portal, run_dir, "22.03")
        typed(ARTICUNO_SKU, "19.99")
        refused = refusal_of(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "moves": [{"sku": ARTICUNO_SKU, "price": "19.99", "copies": 1}]}
        ))
        checks.equal(
            (getattr(refused, "code", None), notes(refused)),
            ("price_refused", [(ARTICUNO_SKU, "move_count", "22.03", "19.99", 2)]),
            "R7-3: A MOVE NAMED AT ONE LIVE COPY WHERE TCGPLAYER HOLDS TWO IS REFUSED, with "
            "TCGplayer's count as data",
        )
        checks.equal(
            [part in opened(refused) for part in ("Articuno", "another number of live copies", "Then try again.")],
            [True, True, True],
            f"R7-3: the card, the cause and the next step are in the open. Said: {opened(refused)}",
        )
        sent = send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "moves": [{"sku": ARTICUNO_SKU, "price": "19.99", "copies": 2, "was": "22.03"}]}
        )["send"]
        checks.equal(
            [(m["sku"], m["copies"]) for m in sent["moves"]],
            [(ARTICUNO_SKU, 2)],
            "R7-3: and named at TCGplayer's count, it sends",
        )

    # ------------- R7-4: a live row with copies and no price moves, and must be named
    with _case(checks, "R7-4: a live row with no price"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        two_live(portal, run_dir, "")
        typed(ARTICUNO_SKU, "19.99")
        refused = refusal_of(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        ))
        checks.equal(
            (getattr(refused, "code", None), notes(refused)),
            ("price_refused", [(ARTICUNO_SKU, "move_unnamed", None, "19.99", 2)]),
            "R7-4: TWO LIVE COPIES WITH NO PRICE ARE A MOVE THE BUTTON MUST NAME, the safe side",
        )
        checks.equal(
            [part in opened(refused) for part in ("Articuno", "live copies would move to $19.99", "Then try again.")],
            [True, True, True],
            f"R7-4: the card, the cause and the next step are in the open. Said: {opened(refused)}",
        )
        checks.equal(portal["rows"], [], "R7-4: and TCGplayer receives no row")


def check_markdown_says_what_it_sent(checks: Checks) -> None:
    """A price change on live listings sends the prices on screen, says which went live, and says what happened to the rest."""
    checks.note("")
    checks.note("MARK-DOWN SAYS WHAT IT SENT — refusals, a closed read, holds, an undated upload, a failed read")
    edit = [{"sku": ARTICUNO_SKU, "price": "18.50"}]

    # ------------------------------------------------- TCGplayer refuses, or takes fewer rows
    for label, mode, value in (
        ("movetolive answers Success false", "publish_says_no", True),
        ("the upload takes no row", "turn_away", 1),
    ):
        with _case(checks, f"a mark-down where {label}"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-140000")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal[mode] = value
            checks.equal(
                _route_refusal(
                    lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})
                ),
                "send_rolled_back",
                f"A MARK-DOWN WHERE {label.upper()} is refused as the listing send refuses it",
            )
            checks.equal(portal["rolled"], ["u-1"], f"{label}: the upload is rolled back")
            checks.ok(
                not (pipeline_routes._read_push(directory) or {}).get("published_at"),
                f"{label}: and no receipt says the prices went live",
            )
            checks.equal(
                [claim.stamp for claim in Store().read().send_claims.live()],
                [],
                f"{label}: and the cards are not held",
            )

    # -------------------------------------------- a read whose prices are live or held is closed
    now_at = master.now()
    for label, receipt, claimed in (
        ("its prices are live", {"upload_id": "u-1", "rows": 1, "accepted": 1, "published_at": now_at}, False),
        ("its last send has no answer", {"upload_id": "u-1", "published_at": None, "unknown": {"stage": "publish", "at": now_at}}, False),
        ("a press that died still holds it", None, True),
    ):
        with _case(checks, f"a closed read: {label}"), synced_home() as home:
            stamp = "20260924-150000"
            directory = _readable_markdown(home, stamp)
            sent_file = b"TCGplayer Id,TCG Marketplace Price\n" + ARTICUNO_SKU.encode() + b",19.99\n"
            (directory / cmd_reprice.IMPORT).write_bytes(sent_file)
            if receipt is not None:
                pipeline_routes._write_push(directory, receipt)
            if claimed:
                with Store().write() as writable:
                    writable.send_claims.claim(
                        f"{send_routes.MARKDOWN_CLAIM}{stamp}", sendclaims.KIND_MARKDOWN, {ARTICUNO_SKU: 0}, pid=_dead_pid()
                    )
            before = corpus.revision()
            answer = _apply_outcome(directory, edit)
            checks.equal(answer.get("wrote"), False, f"A CLOSED READ WRITES NOTHING ({label}): `wrote` is false")
            checks.equal(
                (directory / cmd_reprice.IMPORT).read_bytes(),
                sent_file,
                f"{label}: the file that went to TCGplayer is not written over",
            )
            checks.equal(corpus.revision(), before, f"{label}: and the saved prices are not moved")

    with _case(checks, "a read whose send did not go live stays open"), synced_home() as home:
        directory = _readable_markdown(home, "20260924-151000")
        pipeline_routes._write_push(
            directory,
            {"upload_id": "u-1", "published_at": None, "unknown": {"stage": "publish", "at": now_at, "resolved": "not_live"}},
        )
        checks.equal(
            _apply_outcome(directory, edit).get("wrote"),
            True,
            "a send the check found NOT LIVE closes nothing: the next price is written",
        )

    # ----------------------------------------------------------------- a refused row is named
    with _case(checks, "a refused price is named"), synced_home() as home:
        directory = _readable_markdown(home, "20260924-152000")
        answer = _apply_outcome(directory, [{"sku": ARTICUNO_SKU, "price": "0.01"}])
        checks.equal(
            _refused_rows(answer),
            [(ARTICUNO_SKU, reprice.BELOW_FLOOR)],
            "THE ANSWER NAMES EACH REFUSED PRICE AND WHY, as data: `refused` holds `{sku, name, why}`",
        )
        checks.ok(
            bool((answer.get("refused") or [{}])[0].get("name")),
            "and the refused row carries the card's name",
        )

    # --------------------------------------------- a card held or priced after the read
    for label, stored in (("kept off after the read", "unlisted"), ("priced after the read", "25.00")):
        with _case(checks, f"a card {label}"), synced_home() as home:
            read_at = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
            directory = _readable_markdown(home, "20260924-153000", at=read_at)
            book = corpus.Corpus.read()
            book.answers[ARTICUNO_SKU] = corpus.Answer(value=stored, at=master.now())
            book.write()
            answer = _apply_outcome(directory, edit)
            checks.equal(
                corpus.Corpus.read().answers[ARTICUNO_SKU].value,
                stored,
                f"A CARD {label.upper()} KEEPS THAT ANSWER",
            )
            checks.ok(
                not (directory / cmd_reprice.IMPORT).exists(),
                f"{label}: and no file carries another price for it",
            )
            checks.equal(
                [sku for sku, _ in _refused_rows(answer)], [ARTICUNO_SKU], f"{label}: and the answer names the card"
            )

    # --------------------------------------------------- an upload nothing can date
    content = _live_export_bytes({ARTICUNO_SKU: 1}).decode("utf-8-sig")
    for label, dated in (("an uploaded file nothing can date", False), ("a fetched read", True)):
        with _case(checks, label), synced_home() as home:
            if dated:
                name = f"{pipeline_routes.LIVE_PREFIX}{datetime.now(timezone.utc):%Y%m%d-%H%M%S}.csv"
                target = files.inventory_dir() / pipeline_routes.LIVE_DIR
                target.mkdir(parents=True, exist_ok=True)
                (target / name).write_text(content, encoding="utf-8")
                payload = {"fetched": name, "write": True}
            else:
                payload = {"export": {"name": "export.csv", "content": content}, "write": True}
            stamp = pipeline_routes.do_markdown_list(payload)["stamp"]
            directory = pipeline_routes._markdowns_dir() / str(stamp)
            checks.ok(
                ARTICUNO_SKU in [row["sku"] for row in pipeline_routes.do_markdown_table(stamp)["skus"]],
                f"{label}: the read can be looked at",
            )
            answer = _apply_outcome(directory, [{"sku": ARTICUNO_SKU, "price": "999.00"}])
            checks.equal(
                (answer.get("wrote"), (directory / cmd_reprice.IMPORT).exists()),
                (dated, dated),
                f"{label}: a file is written only from a read that has a date",
            )

    # ------------------------------------------------- a file that is no live export
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    bare = Path(tempfile.mkdtemp()) / "bare.csv"
    header = [column for column in source.header if column != tcgcsv.LIVE_QUANTITY_COLUMN]
    tcgcsv.write_csv(bare, header, [{key: row[key] for key in header} for row in source.rows])
    for label, text in (
        ("another spreadsheet", "a,b\n1,2\n"),
        ("an export with no live quantity column", bare.read_text("utf-8-sig")),
    ):
        with _case(checks, label), synced_home():
            answer = pipeline_routes.do_markdown_list({"export": {"name": "x.csv", "content": text}, "write": True})
            checks.equal(
                (answer["ok"], answer["stamp"]),
                (False, None),
                f"A READ OF {label.upper()} FAILS, and writes no empty read over the last one",
            )

    # ------------------------------------------------------- text that is not a price
    with _case(checks, "text that is not a price is refused at the save"), synced_home():
        document = dict(pipeline_routes.do_pricing_corpus()["corpus"], skus={ARTICUNO_SKU: {"value": "1,50"}})
        checks.ok(
            _route_refusal(lambda: pipeline_routes.do_pricing_corpus_write({"corpus": document})) is not None,
            "TEXT THAT IS NOT A PRICE IS REFUSED AT THE SAVE",
        )
        answer = corpus.Corpus.read().answers.get(ARTICUNO_SKU)
        checks.ok(answer is None, "and it is not stored")

    with _case(checks, "a stored bad answer does not stop another save"), synced_home():
        book = corpus.Corpus.read()
        book.answers["999999"] = corpus.Answer(value="1,50", at=master.now())
        book.write()
        document = pipeline_routes.do_pricing_corpus()["corpus"]
        document = dict(document, skus=dict(document["skus"], **{ARTICUNO_SKU: {"value": "2.00"}}))
        checks.equal(
            _route_refusal(lambda: pipeline_routes.do_pricing_corpus_write({"corpus": document})),
            None,
            "a bad answer already stored does not refuse a save that changes another card",
        )

    with _case(checks, "a stored bad answer does not stop another run"), synced_home():
        run_dir, _ = seam_run(checks, [(3, 1, "Dunsparce", "120", "normal")])
        book = corpus.Corpus.read()
        book.sub_threshold = "floor"
        book.answers["999999"] = corpus.Answer(value="1,50", at=master.now())
        book.write()
        _, caught = attempt(lambda run_dir=run_dir: command(checks, "emit", str(run_dir.directory)))
        checks.equal(
            None if caught is None else f"{type(caught).__name__}: {caught}",
            None,
            "a bad answer on a card outside the run does not stop the run",
        )

    # --------------------------------------------- the outcome of a send with no answer
    for label, failing, staged in (
        ("its rollback answered", {"movetolive"}, False),
        ("its rollback failed too", {"movetolive", "rollbackexportcsv"}, True),
    ):
        with _case(checks, f"a send with no answer: {label}"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-160000")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal["fail"] = failing
            refused = _refusal_text_route(
                lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})
            )
            code, text = refused or ("answered", "")
            checks.equal(code, "send_unknown", f"{label}: the outcome is unknown")
            checks.equal(
                "Staged" in text,
                staged,
                f"THE STAGED WARNING is said when the upload may still wait there, and only then ({label}): {text}",
            )
            record = pipeline_routes._read_push(directory) or {}
            record["check_after"] = "2000-01-01T00:00:00+00:00"
            record.get("unknown", {}).pop("staged", None)  # a receipt that holds the two facts and no flag
            pipeline_routes._write_push(directory, record)
            listed_read = (pipeline_routes._markdown_summary(directory.name).get("pushed") or {}).get("unknown") or {}
            checks.equal(
                listed_read.get("staged"),
                staged,
                f"THE LIST OF READS SAYS WHETHER THE UPLOAD MAY WAIT, for a receipt with no flag ({label})",
            )
            send_routes.do_live_check({})
            outcomes = send_routes.do_sends().get("markdown_outcomes") or []
            checks.equal(
                [
                    (row.get("stamp"), row.get("state"), [card.get("sku") for card in row.get("unchanged") or []], row.get("staged"))
                    for row in outcomes
                ],
                [(directory.name, "not_live", [ARTICUNO_SKU], staged)],
                f"THE LATER CHECK'S RESULT IS LISTED with the cards whose price did not change ({label})",
            )


    # ------------------------------------------- the rows left out travel with a refusal
    for label, failing, prices, code in (
        ("no answer from TCGplayer", {"movetolive"}, {}, "send_unknown"),
        ("a price TCGplayer moved", set(), {ARTICUNO_SKU: "30.00"}, "price_refused"),
    ):
        with _case(checks, f"a left-out card beside {label}"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-161000", extra={DUNSPARCE_SKU: "3.00"})
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03", **prices})
            portal["fail"] = failing
            refused: Tuple[str, List[str]] = ("answered", [])
            try:
                send_routes.do_markdown_send(directory.name, {"confirm": True})
            except pipeline_routes.PipelineRefusal as refusal:
                refused = (refusal.code, [row["sku"] for row in (refusal.data or {}).get("left") or []])
            checks.equal(
                refused,
                (code, [DUNSPARCE_SKU]),
                f"THE REFUSAL FOR {label.upper()} NAMES THE CARD IT LEFT OUT, in `data.left`",
            )

    # -------------------------------------------- the check after a publish, and its result
    def listed() -> list:
        return [
            (row["stamp"], row["state"], [card["sku"] for card in row["unchanged"]])
            for row in send_routes.do_sends().get("markdown_outcomes") or []
        ]

    def publish_and_check(directory: Path, portal: Optional[dict] = None, then: Optional[bytes] = None) -> None:
        """Send, move both clocks past the wait and run the check, with TCGplayer still at the old price, or showing
        `then` through `portal` once the send has landed."""
        send_routes.do_markdown_send(directory.name, {"confirm": True})
        if portal is not None:
            portal["live"] = then
        record = pipeline_routes._read_push(directory) or {}
        record["published_at"] = "2000-01-01T00:00:00+00:00"
        record["check_after"] = "2000-01-01T00:00:00+00:00"
        pipeline_routes._write_push(directory, record)
        send_routes.do_live_check({})

    with _case(checks, "a published price change is checked, and dismissed"), send_portal() as portal, synced_home() as home:
        directory = _markdown_dir(home, "20260924-162000")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        publish_and_check(directory)
        checks.equal(
            listed(),
            [(directory.name, "live", [ARTICUNO_SKU])],
            "A PUBLISHED MARK-DOWN IS CHECKED AFTER THE WAIT, and names the card whose price did not change",
        )
        status, _ = _send_over_wire({}, f"/pipeline/markdowns/{directory.name}/dismiss")
        checks.equal((status, listed()), (200, []), "A DISMISSED RESULT IS NOT LISTED AGAIN")
        checks.equal(
            _route_refusal(lambda directory=directory: send_routes.do_markdown_dismiss(directory.name, {})),
            "nothing_to_dismiss",
            "and a second dismiss says there is nothing to dismiss",
        )

    for label, resolved in (("read by the check", "live"), ("not read yet", None)):
        with _case(checks, f"a published receipt with no outcome, {label}"), synced_home() as home:
            directory = _markdown_dir(home, "20260924-162500")
            receipt = {"upload_id": "u-1", "published_at": "2000-01-01T00:00:00+00:00", "check_after": "2000-01-01T00:00:00+00:00"}
            if resolved:
                receipt["unknown"] = {"resolved": resolved}
            pipeline_routes._write_push(directory, receipt)
            checks.equal(
                send_routes.do_sends()["due"],
                resolved is None,
                f"A MARK-DOWN THE CHECK ALREADY RESOLVED IS NOT READ A SECOND TIME, and one it has not is due ({label})",
            )

    for label, failing, state in (("published", set(), "live"), ("held", {"movetolive"}, "not_live")):
        with _case(checks, f"a sent file that cannot be read, {label}"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-162700")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal["fail"] = failing
            _refusal_text_route(lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True}))
            record = pipeline_routes._read_push(directory) or {}
            record["check_after"] = "2000-01-01T00:00:00+00:00"
            if record.get("published_at"):
                record["published_at"] = "2000-01-01T00:00:00+00:00"
            sent_at = "1999-12-31T23:00:00+00:00"  # earlier than the publish and the check
            if state == "live":
                record["pushed_at"] = sent_at
            else:
                record.pop("pushed_at", None)
                record["unknown"]["at"] = sent_at
            pipeline_routes._write_push(directory, record)
            # BOTH FILES: with the kept copy gone alone, the check reads the import file in its place.
            for name in (cmd_reprice.SENT, cmd_reprice.IMPORT):
                (directory / name).unlink(missing_ok=True)
            send_routes.do_live_check({})
            checks.equal(
                [(row["state"], row["unchanged"], row.get("unread")) for row in send_routes.do_sends().get("markdown_outcomes") or []],
                [(state, [], True)],
                f"A CHECK THAT COULD NOT READ WHAT WAS SENT SAYS SO, and names no card ({label})",
            )
            checks.equal(
                [row.get("sent_at") for row in send_routes.do_sends().get("markdown_outcomes") or []],
                [sent_at],
                f"AND IT CARRIES WHEN THE PRICES WERE SENT, not when they were checked ({label})",
            )
            record = pipeline_routes._read_push(directory) or {}
            record.setdefault("outcome", {})["at"] = "2000-01-01T00:00:00+00:00"
            pipeline_routes._write_push(directory, record)
            checks.equal(
                len(send_routes.do_sends().get("markdown_outcomes") or []),
                1,
                f"AND IT IS NOT DROPPED WITH AGE as an all-live result is ({label})",
            )

    for label, extra, kept in (("no card left out", None, 0), ("a card left out", {DUNSPARCE_SKU: "3.00"}, 1)):
        with _case(checks, f"an all-live result a day old, {label}"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-162800", extra=extra)
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
            send_routes.do_markdown_send(directory.name, {"confirm": True})
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "19.99"})
            record = pipeline_routes._read_push(directory) or {}
            record["published_at"] = record["check_after"] = "2000-01-01T00:00:00+00:00"
            pipeline_routes._write_push(directory, record)
            send_routes.do_live_check({})
            checks.equal(
                [(row["state"], row["unchanged"], row["left"]) for row in send_routes.do_sends().get("markdown_outcomes") or []],
                [("live", [], kept)],
                f"the check finds every price sent live, {label}",
            )
            record = pipeline_routes._read_push(directory) or {}
            record.setdefault("outcome", {})["at"] = "2000-01-01T00:00:00+00:00"
            pipeline_routes._write_push(directory, record)
            checks.equal(
                len(send_routes.do_sends().get("markdown_outcomes") or []),
                kept,
                f"A DAY LATER AN ALL-LIVE RESULT IS LISTED ONLY WHERE A CARD WAS LEFT OUT ({label})",
            )

    with _case(checks, "a card priced again since is not named"), send_portal() as portal, synced_home() as home:
        first = _markdown_dir(home, "20260924-163000")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        publish_and_check(first)
        checks.equal(listed(), [(first.name, "live", [ARTICUNO_SKU])], "the first result names the card")
        later = _markdown_dir(home, "20260924-164000", "18.00")
        send_routes.do_markdown_send(later.name, {"confirm": True})
        checks.equal(listed(), [], "A CARD SENT AGAIN SINCE IS DROPPED from the older result")

    def named() -> list:
        return [
            (row["stamp"], [card["sku"] for card in row["unchanged"]], [card["sku"] for card in row.get("left_rows") or []])
            for row in send_routes.do_sends().get("markdown_outcomes") or []
        ]

    with _case(checks, "a card left out and sent by a later press is not named"), send_portal() as portal, synced_home() as home:
        first = _markdown_dir(home, "20260924-163100", extra={DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "3.00"})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0})
        took = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0}, {ARTICUNO_SKU: "19.99"})
        publish_and_check(first, portal, took)
        checks.equal(
            named(), [(first.name, [], [DUNSPARCE_SKU, DUNSPARCE_REVERSE_SKU])], "the first result names both left-out cards"
        )
        for stamp, sku, kept, says in (
            (
                "20260924-163200",
                DUNSPARCE_SKU,
                [(first.name, [], [DUNSPARCE_REVERSE_SKU])],
                "A CARD NO LATER PRESS SENT STAYS NAMED, and the one sent is not",
            ),
            ("20260924-163300", DUNSPARCE_REVERSE_SKU, [], "A RESULT WITH NOTHING LEFT TO NAME IS NOT LISTED"),
        ):
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, sku: 1})
            later = _markdown_dir(home, stamp, extra={sku: "3.00"})
            send_routes.do_markdown_send(later.name, {"confirm": True})
            checks.equal(named(), kept, says)

    with _case(checks, "an unchanged price sent again leaves the left-out card"), send_portal() as portal, synced_home() as home:
        first = _markdown_dir(home, "20260924-163400", extra={DUNSPARCE_SKU: "3.00"})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0})
        publish_and_check(first)
        checks.equal(named(), [(first.name, [ARTICUNO_SKU], [DUNSPARCE_SKU])], "the result names both cards")
        later = _markdown_dir(home, "20260924-163500", "18.00")
        send_routes.do_markdown_send(later.name, {"confirm": True})
        checks.equal(named(), [(first.name, [], [DUNSPARCE_SKU])], "THE LEFT-OUT CARD IS STILL NAMED once the unchanged price is priced again")

    # ------------------------------------- a refused price change whose rollback fails too
    with _case(checks, "a refused price change whose rollback fails"), send_portal() as portal, synced_home() as home:
        directory = _markdown_dir(home, "20260924-164500")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        portal["publish_says_no"] = True
        portal["fail"] = {"rollbackexportcsv"}
        code, text = _refusal_text_route(
            lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})
        ) or ("answered", "")
        checks.equal(
            (code, text.startswith("TCGplayer did not finish this send.")),
            ("send_unknown", True),
            f"A REFUSAL THE ROLLBACK COULD NOT UNDO SAYS THE SEND DID NOT FINISH. Got: {text}",
        )

    # ---------------------------------- the result names every card that never went, and its price
    with _case(checks, "the result names the refused card and the left-out card"), send_portal() as portal, synced_home() as home:
        read_at = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
        directory = _readable_markdown(
            home, "20260924-166000", at=read_at, extra={DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "3.00"}
        )
        book = corpus.Corpus.read()
        book.answers[DUNSPARCE_SKU] = corpus.Answer(value="3.25", at=master.now())
        book.write()
        _apply_outcome(
            directory,
            [*edit, {"sku": DUNSPARCE_SKU, "price": "2.50"}, {"sku": DUNSPARCE_REVERSE_SKU, "price": "2.75"}],
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 0})
        publish_and_check(directory)
        outcome = (send_routes.do_sends().get("markdown_outcomes") or [{}])[0]
        checks.equal(
            (outcome.get("left"), [(row["sku"], row["why"], row.get("kept")) for row in outcome.get("left_rows") or []]),
            (2, [(DUNSPARCE_SKU, reprice.PRICED_AFTER, "3.25"), (DUNSPARCE_REVERSE_SKU, "not_live", None)]),
            "THE RESULT NAMES THE CARD THE FILE REFUSED, with the price it keeps, and then the card the send left out",
        )

    # ------------------------------------- the read's table says what its send left behind
    with _case(checks, "the table of a read says what its send left behind"), send_portal() as portal, synced_home() as home:
        directory = _readable_markdown(
            home, "20260924-167000", extra={DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "3.00"}
        )
        _apply_outcome(
            directory,
            [*edit, {"sku": DUNSPARCE_SKU, "price": "0.01"}, {"sku": DUNSPARCE_REVERSE_SKU, "price": "2.75"}],
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 0})
        send_routes.do_markdown_send(directory.name, {"confirm": True})
        # DATED BEFORE THE SEND THAT TAKES THE CARD: a later send ends a row only when its stamp is strictly later.
        record = pipeline_routes._read_push(directory) or {}
        record["published_at"] = "2000-01-01T00:00:00+00:00"
        pipeline_routes._write_push(directory, record)

        def stayed_on(stamp: str) -> list:
            table = pipeline_routes.do_markdown_table(stamp)
            return sorted((row["sku"], row["why"], row["here"], row.get("price")) for row in table.get("stayed") or [])

        checks.equal(
            stayed_on(directory.name),
            sorted([(DUNSPARCE_SKU, reprice.BELOW_FLOOR, True, "0.01"), (DUNSPARCE_REVERSE_SKU, "not_live", True, "2.75")]),
            "THE TABLE OF A SENT READ NAMES EACH CARD THAT NEVER WENT, each with the price that did not go",
        )
        later = _readable_markdown(home, "20260924-167100", extra={DUNSPARCE_SKU: "3.00"})
        checks.equal(
            stayed_on(later.name),
            [(DUNSPARCE_SKU, reprice.BELOW_FLOOR, False, "0.01")],
            "A LATER READ CARRIES ONLY THE PRICE UNDER THE FLOOR",
        )
        portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 1})
        took = _markdown_dir(home, "20260924-167200", extra={DUNSPARCE_SKU: "3.00"})
        send_routes.do_markdown_send(took.name, {"confirm": True})
        checks.equal(stayed_on(later.name), [], "and a later send that takes the card ends it")

    # ------------------------------------------------------- the file moved under the press
    with _case(checks, "the price file moved under the press"), synced_home() as home:
        directory = _readable_markdown(home, "20260924-165000")
        corpus.Corpus.read().write()  # a price file must be on disk for a digest to differ from it
        answer = pipeline_routes.do_markdown_apply(
            directory.name, {"edits": edit, "write": True, "revision": "a-digest-nobody-holds"}
        )
        checks.equal(
            (answer.get("moved"), answer.get("wrote")),
            (True, False),
            "A PRICE FILE THAT MOVED IS SAID AS DATA: `moved`, and nothing written",
        )


def check_send_live_check_judges_outside_the_write(checks: Checks) -> None:
    """A LIVE CHECK HOLDS THE STORE'S WRITE ONLY FOR THE ROWS IT CHANGES.

    Judging a card name reads its shelf. Done for every name ever sent inside one store write, a
    capture or a sale waits behind it and is refused. Articuno's held count changes here and
    Dunsparce's does not, so Dunsparce's shelf is never read while a write is held.
    """
    checks.note("")
    checks.note("LIVE CHECK — the store's write is held only for the rows that change")
    with _case(checks, "live check: judging outside the write"), send_portal() as portal, synced_home():
        _two_names_sent(checks, portal)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 2})
        send_routes.do_live_check({})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 2})
        reads: list = []
        with _writes_held() as held:

            def watched(name):
                real = getattr(master.Inventory, name)

                def read(self, sku):
                    reads.append((str(sku), bool(held)))
                    return real(self, sku)

                return mock.patch.object(master.Inventory, name, read)

            with watched("positions_for_sku"), watched("copies_on_hand"), watched("copies_not_sold"):
                send_routes.do_live_check({"force": True})
        checks.ok(
            any(sku == DUNSPARCE_SKU for sku, _ in reads),
            "PRECONDITION: the check read the unchanged card's shelf, so the watch is on the judging",
        )
        checks.equal(
            sum(1 for sku, locked in reads if locked and sku == DUNSPARCE_SKU),
            0,
            "A CARD WHOSE COUNT DOES NOT CHANGE IS NOT JUDGED WHILE THE STORE'S WRITE IS HELD",
        )
        checks.equal(
            (_held(ARTICUNO_SKU), _held(DUNSPARCE_SKU)),
            (2, 0),
            "and the counts still land: the two copies the owner removed are held",
        )


def check_send_live_check_keeps_a_sale_made_meanwhile(checks: Checks) -> None:
    """A SALE THAT LANDS BETWEEN THE JUDGEMENT AND THE WRITE IS COUNTED, never overwritten."""
    checks.note("")
    checks.note("LIVE CHECK — a sale made while the check judged is not overwritten")
    with _case(checks, "live check: a sale meanwhile"), send_portal() as portal, synced_home():
        _two_names_sent(checks, portal)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 2})
        send_routes.do_live_check({})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 2})
        real_hold = send_routes._hold_removed
        sold: list = []

        def hold_after_a_sale(skus):
            real_write = Store.write

            def write(self, *args, **kwargs):
                # The order lands just before the check's own write opens.
                if not sold:
                    sold.append(1)
                    _open_order(ARTICUNO_SKU, 1, "O-MEANWHILE")
                return real_write(self, *args, **kwargs)

            with mock.patch.object(Store, "write", write):
                real_hold(skus)

        with mock.patch.object(send_routes, "_hold_removed", hold_after_a_sale):
            send_routes.do_live_check({"force": True})
        checks.equal(len(sold), 1, "PRECONDITION: the order landed before the check wrote")
        checks.equal(
            _held(ARTICUNO_SKU),
            1,
            "THE SALE IS COUNTED: one of the two missing copies is the order's, one is held",
        )


def check_send_sends_read_reads_orders_once(checks: Checks) -> None:
    """THE SEND STATUS READ WORKS OUT THE ORDER FIGURES ONCE, not once for every card name."""
    checks.note("")
    checks.note("SENDS READ — the order figures are worked out once per request")
    with _case(checks, "sends read: order figures once"):
        one_lines, _, one_offered = _sends_read_cost(checks, 1)
        two_lines, two_syncs, two_offered = _sends_read_cost(checks, 2)
        checks.equal(
            two_lines,
            one_lines,
            "A SECOND CARD NAME WALKS NO ORDER AGAIN: the order lines looked up do not grow with the names sent",
        )
        checks.equal(two_syncs, 1, "THE LAST SYNC IS READ ONCE per request")
        checks.equal(
            (one_offered, two_offered),
            (2, 4),
            "and the answer is unchanged: the open order's Articuno is not offered back",
        )


def check_send_cut_live_export_is_a_failed_download(checks: Checks) -> None:
    """A LIVE EXPORT CUT SHORT IS A FAILED DOWNLOAD, never a store with fewer copies live.

    TCGplayer holds two Articuno the store does not know it listed. The answer declares its whole
    length and stops after the Dunsparce row, so the two live copies are missing from the file.
    Read as whole, the send adds three on top of them with three on hand.
    """
    checks.note("")
    checks.note("LIVE EXPORT — a download cut short sends nothing and keeps nothing")
    for cut in (True, False):
        with _case(checks, f"cut live export: cut={cut}"), send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, _articuno_cards(range(1, 4)))
            portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 0, ARTICUNO_SKU: 2})
            if cut:
                portal["cut"] = len(b"".join(portal["live"].splitlines(True)[:2]))
            payload = {"runs": [run_dir.name], "confirm": True}
            _, caught = attempt(lambda payload=payload: send_routes.do_send(payload))
            if not cut:
                checks.equal(
                    (caught, list(_portal_rows(portal).values())),
                    (None, ["1"]),
                    "CONTROL: the whole file adds the one copy that is not already live",
                )
                continue
            checks.equal(
                getattr(caught, "code", None),
                "live_check_failed",
                "THE SEND IS REFUSED: a download shorter than declared could not be read",
            )
            checks.equal(
                [name for name in _posts(portal) if name == "uploadexportcsv"],
                [],
                "and NOTHING is added at TCGplayer",
            )
            kept = (files.inventory_dir() / pipeline_routes.LIVE_DIR).glob("*.csv")
            checks.equal(sorted(path.name for path in kept), [], "and the cut file is not kept")


def check_send_bad_live_export_keeps_nothing(checks: Checks) -> None:
    """A LIVE EXPORT WITH NO QUANTITY COLUMN, OR A CELL THAT IS NOT A WHOLE NUMBER, CHANGES NOTHING.

    It is checked before it is kept or written: the stored live count stays, the file is not left
    behind as the newest reading, and the refusal is a named one. A blank cell still reads as zero.
    """
    checks.note("")
    checks.note("LIVE EXPORT — a bad column or cell is refused before anything is kept")

    def stored_live() -> int:
        return Store().read().inventory.listings[ARTICUNO_SKU].live

    for label, cell in (("no quantity column", None), ("a quantity of 3.0", "3.0"), ("a blank cell", "")):
        with _case(checks, f"bad live export: {label}"), send_portal() as portal, synced_home():
            _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
            send_routes.do_live_check({})
            checks.equal(stored_live(), 3, f"PRECONDITION ({label}): three are live in the store")
            portal["live"] = _live_export_with(cell)
            _, caught = attempt(lambda: send_routes.do_live_check({"force": True}))
            if cell == "":
                checks.equal(
                    (caught, stored_live()), (None, 0), "CONTROL: a blank cell is accepted and reads as zero"
                )
                continue
            checks.equal(
                getattr(caught, "code", None),
                "live_check_failed",
                f"A NAMED REFUSAL ({label}), never a raw error",
            )
            said = str(caught)
            checks.equal(
                [word for word in ("Traceback", "ValueError", "invalid literal") if word in said],
                [],
                f"and the words on the screen carry no program error ({label})",
            )
            checks.equal(stored_live(), 3, f"THE STORED LIVE COUNT STAYS ({label})")
            kept = (files.inventory_dir() / pipeline_routes.LIVE_DIR).glob("*.csv")
            checks.equal(
                [path.name for path in kept if path.read_bytes() == portal["live"]],
                [],
                f"and the bad file is not kept ({label})",
            )


CHECKS = (
    check_send_live_check_judges_outside_the_write,
    check_send_live_check_keeps_a_sale_made_meanwhile,
    check_send_sends_read_reads_orders_once,
    check_send_cut_live_export_is_a_failed_download,
    check_send_bad_live_export_keeps_nothing,
    check_send_hazards,
    check_send_review_r4,
    check_send_review_r7,
    check_send_live_moved_left_out,
    check_send_live_moved_listing_left_out,
    check_send_live_moved_listing_merged_runs,
    check_send_review_r8,
    check_markdown_says_what_it_sent,
)
