"""T7 group: the send press: store-backed runs, skipped cards, a file ahead and a refusal.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import json
import os
import shutil
import re
import tempfile
import threading
import time
from http import HTTPStatus
from pathlib import Path
from typing import Dict, List
from harness.tests import Checks
from cli import cmd_reprice, resolve, runs
from pipeline import tcgcsv
from server import capture_server, pipeline_routes, send_routes, tcg_import
from store import files, master
from store.session import Store
from harness.tests.t7.common import (
    cid_at,
    ARTICUNO_SKU,
    DUNSPARCE_SKU,
    QuietHandler,
    REPO_ROOT,
    _live_export_bytes,
    _spawn_server,
    attempt,
    command,
    quiet,
    request,
    seam_run,
    write_export,
)
from harness.tests.t7.send_markdown import (
    _age_receipt,
    _articuno_cards,
    _banner_send,
    _case,
    _checked_twice,
    _csv_quantity,
    _import_quantity,
    _markdown_dir,
    _patched,
    _posts,
    _press_and_age,
    _press_thread,
    _pushed_count,
    _refusal_code_transport,
    _route_refusal,
    _sale_after_write,
    _screen_not_sent,
    _send_over_wire,
    _store_backed_run,
    _typed_answer,
    send_portal,
    synced_home,
)


def check_send_press(checks: Checks) -> None:
    """The one press, every path, against the loopback portal (`send_portal`).

    NOTHING HERE REACHES TCGPLAYER. What is asserted is what the portal RECEIVED and what the
    store and the receipt say afterwards: the live read first, a refusal that sends nothing,
    the double-send trim end to end, a failed push and a failed publish that both put the
    copies back, the download door, take-back, the live check after the lag, and the
    mark-down's one press.
    """
    checks.note("")
    checks.note("SEND PRESS — read what is live, send, make live, check")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    # ------------------------------------------------ the happy path, and the check after it
    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})

        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name]})),
            "confirm_required",
            "an unconfirmed send refuses",
        )
        checks.equal(portal["calls"], [], "and it refuses before TCGplayer is asked anything")

        answer = send_routes.do_send({"runs": [run_dir.name], "confirm": True, "press_id": "press-finished"})
        sent = answer["send"]
        checks.equal(
            (sent.get("press_id"), send_routes.do_sends()["sends"][0].get("press_id")),
            ("press-finished", "press-finished"),
            "THE RECEIPT OF A FINISHED SEND GIVES ITS PRESS'S ID BACK, in the answer and in the status read",
        )
        names = [call for call in portal["calls"]]
        checks.equal(
            names[0],
            ("GET", "/admin/pricing/DownloadMyExportCSV"),
            "THE LIVE READ COMES FIRST, before any write reaches TCGplayer",
        )
        checks.equal(
            [name for kind, name in names if kind == "POST"],
            ["initializeexportcsv", "uploadexportcsv", "finalizeexportcsv", "movetolive"],
            "ONE PRESS pushes and publishes: the four calls, in order, and no rollback",
        )
        checks.equal(
            {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]},
            {ARTICUNO_SKU: "3", DUNSPARCE_SKU: "1"},
            "the portal received every unsent copy, as the listing file's own quantities",
        )
        checks.equal(portal["moved"], ["u-1"], "and the publish named the upload it pushed")
        checks.equal(sent["state"], "waiting", "the receipt waits for the check after the lag")
        checks.ok(bool(sent["check_after"]), "and says when that check is due")
        checks.ok(
            ARTICUNO_SKU in cmd_reprice.published_recently(),
            "THE LAG GUARD SEES A LISTING PUBLISH, not only a mark-down's",
        )

        # NOT DUE YET: the check runs only when a receipt's lag has passed.
        early = send_routes.do_live_check({})
        checks.equal(early["ran"], False, "a check inside the lag does not run")

        # THE LAG PASSES (the receipt's clock moved back), and TCGplayer shows one short.
        _age_receipt(sent["stamp"])
        checks.ok(send_routes.do_sends()["due"], "once the lag has passed, the check is due")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0})
        checked = send_routes.do_live_check({})
        summary = checked["checked"][0]
        checks.equal(
            (summary["state"], summary["check"]["found"], summary["check"]["expected"]),
            ("short", 3, 4),
            "the check finds three of four live and names the short one",
        )
        checks.equal(
            [row["sku"] for row in summary["check"]["missing"]],
            [DUNSPARCE_SKU],
            "by SKU, so the screen can name the card",
        )
        checks.equal(
            send_routes.do_live_check({})["ran"], False, "and a checked send is not checked again"
        )

        # A SECOND SEND OF THE SAME COPIES ADDS NOTHING: they are pushed, and TCGplayer holds
        # three. The send refuses rather than uploading an empty file.
        portal["calls"].clear()
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "nothing_to_send",
            "a second press over copies already sent refuses and sends nothing",
        )
        checks.equal(
            [name for kind, name in portal["calls"] if kind == "POST"],
            [],
            "and TCGplayer receives no write",
        )

    # ------------------------------------- one press at any run count (23 runs once refused at 16)
    with send_portal() as portal, synced_home():
        names = [seam_run(checks, cards)[0].name for _ in range(23)]
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": names, "confirm": True})
        checks.equal(
            {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]},
            {ARTICUNO_SKU: "3", DUNSPARCE_SKU: "1"},
            "ONE PRESS OVER 23 RUNS sends every copy once, one file, as it does over one run",
        )
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": ["x" * 300] * 1000, "confirm": True})),
            "too_many_runs",
            "and a request too long for one child's argv still refuses by name",
        )

    # ----------------------------------------- the double-send trim, end to end through the press
    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        # TCGplayer holds two Articuno the store never recorded (a hand upload).
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        checks.equal(
            {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]},
            {ARTICUNO_SKU: "1", DUNSPARCE_SKU: "1"},
            "THE PRESS NEVER DOUBLES: two live of three on hand sends one Articuno, not three",
        )

    # --------------------------------------------------------- the live read cannot run
    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["signed_out"] = True
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "tcg_session_expired",
            "SIGNED OUT, THE SEND REFUSES as `tcg_session_expired`, so the card offers Use Chrome's Sign-in",
        )
        checks.equal(
            [name for kind, name in portal["calls"] if kind == "POST"],
            [],
            "and nothing was pushed or published",
        )
        checks.equal(pushed(ARTICUNO_SKU), 0, "and no copy was marked sent")
        checks.ok(
            not send_routes.sends_dir().exists() or not any(send_routes.sends_dir().iterdir()),
            "and no receipt was written",
        )

    # ------------------------------------------------ a failed push, then a failed publish
    # A 500 ON THE OPENING CALL (nothing staged: no upload id, no row), then a CLEAR 400 on
    # the publish, which is rolled back. An UNCLEAR publish is `check_send_hazards`' case: its
    # copies are held, never put back (the 2026-09-24 review, S1-b).
    for failing, rolled in (("initializeexportcsv", []), ("movetolive", ["u-1"])):
        with send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            portal["fail" if failing == "initializeexportcsv" else "refuse"] = {failing}
            code = _route_refusal(
                lambda run_dir=run_dir: send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            )
            checks.equal(code, "send_rolled_back" if rolled else "tcg_write_refused", f"a failing {failing} refuses the press; after a rollback it is `send_rolled_back`, never a retry (round 6, S4)")
            checks.equal(
                (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
                (0, 0),
                f"and after a failing {failing} THE COPIES ARE BACK ON THE LIST: a copy is "
                f"never marked sent when it was not",
            )
            checks.equal(portal["rolled"], rolled, f"and the upload is rolled back ({failing})")
            receipt = send_routes.do_sends()["sends"][0]
            checks.equal(receipt["state"], "failed", "and the receipt says the press failed")

    # --------------------------------------------------- a press that has no receipt yet
    with _case(checks, "a press still reading TCGplayer"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        release = threading.Event()
        portal["hold"]["GET"] = release
        answers: dict = {}
        press = _press_thread(
            lambda run_dir=run_dir: send_routes.do_send(
                {"runs": [run_dir.name], "confirm": True, "press_id": "press-running"}
            ),
            answers, "press",
        )
        deadline = time.monotonic() + 20
        while not any(kind == "GET" for kind, _ in portal["calls"]) and time.monotonic() < deadline:
            time.sleep(0.01)
        during = send_routes.do_sends()
        release.set()
        press.join(20)
        checks.equal(answers.get("press", ("",))[0], "sent", "PRECONDITION: the held press then lands")
        checks.equal(
            during.get("pressing"),
            "press-running",
            "A PRESS THAT HAS NO RECEIPT YET IS NAMED UNDER `pressing`, the field the screen reads",
        )
        checks.equal(send_routes.do_sends().get("pressing"), None, "and once it has ended no press is named there")

    # --------------------------------------------------- the download door, and take-back
    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        answer = send_routes.do_send({"runs": [run_dir.name], "download": True})
        checks.equal(
            [name for kind, name in portal["calls"] if kind == "POST"],
            [],
            "THE DOWNLOAD DOOR sends nothing to TCGplayer — but it still read what is live",
        )
        checks.equal(answer["send"]["state"], "written", "its copies are written, not confirmed")
        status = send_routes.do_sends()
        checks.equal(status["unconfirmed"]["copies"], 4, "and Pricing can name all four copies")
        checks.equal(pushed(ARTICUNO_SKU), 3, "the file's copies are held out of the next file")
        stamp = answer["send"]["stamp"]
        checks.ok(
            ARTICUNO_SKU.encode() in send_routes.do_send_file(stamp, answer["send"]["files"][0]),
            "the file the download door wrote is served by name",
        )
        checks.equal(
            _route_refusal(lambda: send_routes.do_send_file(stamp, "../send.json")),
            "no_such_file",
            "and a name the receipt does not list is refused, never joined onto a path",
        )
        # THE OWNER'S RULING, 2026-09-24: Take them back only after a check past the wait.
        checks.equal(
            _route_refusal(
                lambda: send_routes.do_take_back(answer["send"]["stamp"], {"confirm": True})
            ),
            "take_back_not_yet",
            "TAKE THEM BACK WAITS for a live check past the wait: the file may be uploading now",
        )
        checks.ok(
            bool(send_routes.do_sends()["sends"][0]["take_back_after"]),
            "and the receipt says when it will be safe",
        )
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["check_after"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        send_routes.do_live_check({})
        checks.equal(
            send_routes.do_sends()["sends"][0]["takeable"],
            0,
            "past the wait, ONE check that finds none of the file's copies offers none back: the "
            "owner uploads a download by hand, at a time Banchi does not know",
        )
        # THE SECOND CHECK, ONE WAIT AFTER THE FIRST (the orchestrator's call, round 3).
        record = send_routes._read(directory)
        record["checked_at"] = record["first_checked_at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        send_routes.do_live_check({})
        checks.equal(
            send_routes.do_sends()["sends"][0]["takeable"],
            4,
            "and a second check one wait later that still finds none offers all four back",
        )
        taken = send_routes.do_take_back(answer["send"]["stamp"], {"confirm": True})
        checks.equal(taken["send"]["state"], "taken_back", "Take them back puts them back")
        checks.equal(pushed(ARTICUNO_SKU), 0, "and the next send offers them again")
        checks.equal(
            _route_refusal(
                lambda: send_routes.do_take_back(answer["send"]["stamp"], {"confirm": True})
            ),
            "already_taken_back",
            "and a second take-back refuses: the copies are already back",
        )

    # --------------------------------------------- take-back after the Runs reconcile step
    with _case(checks, "take back after the reconcile step"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        written = send_routes.do_send({"runs": [run_dir.name], "download": True})["send"]
        uploaded = Path(tempfile.mkdtemp()) / "staged.csv"
        uploaded.write_bytes(send_routes.do_send_file(written["stamp"], written["files"][0]))
        command(checks, "reconcile", str(run_dir.directory), str(uploaded))

        def counted(sku):
            listing = Store().read().inventory.listings[sku]
            return (listing.pushed, listing.staged)

        checks.equal(
            (counted(ARTICUNO_SKU), counted(DUNSPARCE_SKU)),
            ((0, 3), (0, 1)),
            "PRECONDITION: the reconcile step counts the file's copies as staged, not as sent",
        )
        _checked_twice(written["stamp"])
        checks.equal(_banner_send(written["stamp"])["takeable"], 4, "PRECONDITION: all four are offered back")
        taken = send_routes.do_take_back(written["stamp"], {"confirm": True})
        checks.equal(taken["moved"], 4, "TAKE BACK SAYS IT MOVED THE FOUR COPIES, never none")
        checks.equal(
            (counted(ARTICUNO_SKU), counted(DUNSPARCE_SKU)),
            ((0, 0), (0, 0)),
            "AND THE COPIES LEAVE THE COUNT THEY ARE IN, so the next file can offer them",
        )
        checks.equal(
            taken["send"]["warning"],
            "staged",
            "AND THE CARD WARNS THAT THE UPLOAD MAY WAIT IN STAGED: publishing it would list the copies twice",
        )
        answer, refused = attempt(lambda: send_routes.do_send({"runs": [run_dir.name], "download": True}))
        checks.equal(
            (getattr(refused, "code", None), ((answer or {}).get("send") or {}).get("copies")),
            (None, 4),
            "and the next file carries all four again",
        )

    # ------------------------------------------------ the same bytes are never pushed twice
    with synced_home():
        directory = send_routes.sends_dir() / "20260923-120000"
        send_routes._write(
            directory,
            {"kind": "send", "digest": "abc", "pushed": {"upload_id": "u"}, "taken_back_at": None},
        )
        checks.equal(
            send_routes._already_pushed("abc"),
            "20260923-120000",
            "a file whose bytes already went to TCGplayer is found by its digest",
        )

    # ------------------------------------------------------------ the mark-down's one press
    for failing in (None, "movetolive"):
        with send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260923-130000")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            if failing:
                # A CLEAR REFUSAL (400): rolled back, nothing left. The unclear 500 is
                # `check_send_hazards`' case, where the receipt stays and the SKUs are held.
                portal["refuse"] = {failing}
                checks.equal(
                    _route_refusal(
                        lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})
                    ),
                    "send_rolled_back",
                    "a mark-down whose publish fails refuses, and after its rollback it says so (round 6, S4)",
                )
                checks.equal(portal["rolled"], ["u-1"], "and its upload is rolled back")
                checks.ok(
                    pipeline_routes._read_push(directory) is None,
                    "and no receipt is left offering to publish rows TCGplayer was told to forget",
                )
                continue
            send_routes.do_markdown_send(directory.name, {"confirm": True})
            checks.equal(
                [call for call in portal["calls"]][0][0],
                "GET",
                "THE MARK-DOWN'S PRESS READS WHAT IS LIVE FIRST, like the listing send",
            )
            checks.equal(
                [name for kind, name in portal["calls"] if kind == "POST"],
                ["initializeexportcsv", "uploadexportcsv", "finalizeexportcsv", "movetolive"],
                "ONE PRESS pushes and publishes a mark-down",
            )
            checks.equal(
                [row["AddToQuantity"] for row in portal["rows"]],
                ["0"],
                "and the price file still moves no copy (D100's rule, untouched)",
            )
            checks.ok(
                bool((pipeline_routes._read_push(directory) or {}).get("published_at")),
                "and its receipt says it went live",
            )
            _typed_answer(ARTICUNO_SKU, "19.99")
            rows = pipeline_routes.do_pipeline_worklist([])["live"]
            row = next((one for one in rows if one["sku"] == ARTICUNO_SKU), {})
            checks.equal(
                row.get("sent_price"), "19.99",
                "a saved price that a mark-down sent is said to have gone, while the export still asks the old one",
            )

    # ------------------------------------------------ the transport's listing door
    good = {
        "Id": 0, "ProductConditionId": "123", "CategoryName": "Pokemon", "SetName": "S",
        "ProductName": "P", "ConditionName": "Near Mint", "AddToQuantity": "3",
        "MyPrice": "1.00", "ProOnlineStoreReserveQuantity": "", "ProOnlineStorePrice": "",
        "Number": "1/1",
    }
    tcg_import._check([good], listing=True)
    checks.ok(True, "a listing row may add copies")
    checks.equal(
        _refusal_code_transport([dict(good, AddToQuantity="-1")], listing=True),
        "tcg_import_moves_quantity",
        "but never a negative quantity",
    )
    checks.equal(
        _refusal_code_transport([good], listing=False),
        "tcg_import_moves_quantity",
        "and a price file still refuses any quantity at all (D100)",
    )


def check_refused_send_says_the_next_step(checks: Checks) -> None:
    """What a refusal of a send or a price file says of its cause: the box by its name, no parser words
    in the title, no control the screen does not have, and a mark where nothing was asked of TCGplayer."""
    checks.note("")
    checks.note("REFUSED SEND WORDS: box name, price file, one header, and a press that failed before TCGplayer")
    cards = [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")]
    empty = {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}

    def refused_by(call):
        try:
            call()
        except pipeline_routes.PipelineRefusal as caught:
            return caught.code, str(caught), caught.data or {}
        return "answered", "", {}

    with _case(checks, "a run that lists a card the store does not hold"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        capture_server.do_put_box(3, {"name": "Riftbound epics"})
        with Store().write() as writable:
            del writable.inventory.cards[master.position_key(3, 2)]
        portal["live"] = _live_export_bytes(empty)
        _code, said, _data = refused_by(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        checks.ok("does not hold" in said, "control: the refusal is for the card the store does not hold", said)
        checks.ok("Riftbound epics" in said, "it says where by the box's name", said)
        checks.ok(re.search(r"Box 3, card \d", said) is None, "and never by the box number and store index", said)

    with _case(checks, "games whose files carry different columns"), send_portal() as portal, synced_home():
        from cli import cmd_emit

        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)

        def split(*_args, **_kwargs):
            raise cmd_emit.SplitRefused("these games' exports carry different columns")

        real_run_sync = pipeline_routes._run_sync

        def in_process(argv, timeout):
            if "emit" not in argv:
                return real_run_sync(argv, timeout)
            from cli import __main__ as entry

            with quiet() as out:
                exit_code = entry.main(list(argv[argv.index("emit"):]))
            return exit_code, out.getvalue()

        with _patched(cmd_emit, "_merged_targets", split), _patched(pipeline_routes, "_run_sync", in_process):
            _code, said, _data = refused_by(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        checks.ok("different columns" in said, "control: the refusal is for the two headers", said)
        checks.ok("one game at a time" not in said, "no control for a game is named, because the screen has none", said)
        checks.ok("batch" in said, "it says to pick batches", said)

    with _case(checks, "a price file saved again from a spreadsheet"), synced_home():
        text = "\ufeff" + _live_export_bytes(empty).decode("utf-8-sig")
        code, said, data = refused_by(
            lambda: pipeline_routes.do_markdown_list({"export": {"name": "live.csv", "content": text}}))
        checks.equal(code, "export_unreadable", f"control: the file is refused. Said: {said}")
        checks.ok("BOM" not in said, "the title is not the parser's words", said)
        checks.ok("Nothing was read" in said, "and it says nothing was read", said)
        checks.ok("BOM" in json.dumps(data), "the parser's words are kept for behind the fold", repr(data))

    for label, failure, status in (
        ("a step that ran out of time", lambda: pipeline_routes.PipelineRefusal(
            HTTPStatus.GATEWAY_TIMEOUT, "step_timed_out", "That step did not finish in time."), 504),
        ("a busy store", lambda: files.LockTimeout("the store is locked"), 503),
    ):
        # `at` names the step that fails: None is the first one, "emit" the step that writes the file.
        for press, how, at in (("a send", {"confirm": True}, None), ("a file write", {"download": True}, None),
                               ("a file write at the step that writes the file", {"download": True}, "emit")):
            named = f"{label}, {press}"
            with _case(checks, f"{named}, before TCGplayer is asked to take anything"), send_portal() as portal, synced_home():
                run_dir, _ = seam_run(checks, cards)
                portal["live"] = _live_export_bytes(empty)

                reached: list = []

                def fails(argv, timeout, failure=failure, at=at, real=pipeline_routes._run_sync, reached=reached):
                    if at is None or at in argv:
                        reached.append(argv)
                        raise failure()
                    return real(argv, timeout)

                with _patched(pipeline_routes, "_run_sync", fails):
                    got, body = _send_over_wire({"runs": [run_dir.name], **how})
                checks.equal(len(reached), 1, f"{named}: control, the failing step is reached")
                error = body.get("error") or {}
                checks.equal(got, status, f"{named}: control, the press fails: {error}")
                checks.equal([name for kind, name in portal["calls"] if kind == "POST"], [],
                             f"{named}: control, nothing was asked of TCGplayer")
                checks.equal((error.get("data") or {}).get("not_sent"), True,
                             f"{named}: the answer says nothing was sent")

        # A price change has its own route and its own wrapper; its first step that can fail is the live read.
        named = f"{label}, a price change"
        with _case(checks, f"{named}, before TCGplayer is asked to take anything"), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260901-000000")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})

            reached = []

            def read_fails(step, failure=failure, reached=reached):
                reached.append(step)
                raise failure()

            with _patched(send_routes, "_fetch_live", read_fails):
                got, body = _send_over_wire({"confirm": True}, f"/pipeline/markdowns/{directory.name}/send")
            checks.equal(len(reached), 1, f"{named}: control, the failing step is reached")
            error = body.get("error") or {}
            checks.equal(got, status, f"{named}: control, the press fails: {error}")
            checks.equal([name for kind, name in portal["calls"] if kind == "POST"], [],
                         f"{named}: control, nothing was asked of TCGplayer")
            checks.equal((error.get("data") or {}).get("not_sent"), True,
                         f"{named}: the answer says nothing was sent")

    # A SCREEN READS `not_sent` ON A FILE WRITE AS "nothing was written", so it is off once the file stands.
    def cannot_release(stamp, by):
        raise files.LockTimeout("the store is locked")

    with _case(checks, "a file write that fails after the copies are counted"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        with _patched(send_routes, "_release", cannot_release):
            got, body = _send_over_wire({"runs": [run_dir.name], "download": True})
        error = body.get("error") or {}
        checks.equal((got, error.get("code")), (503, "store_busy"), f"control, the press fails: {error}")
        written = [path.name for path in send_routes.sends_dir().glob("*/import*.csv")]
        checks.equal(written, ["import.csv"], "control: the file was written")
        checks.equal((error.get("data") or {}).get("not_sent"), None,
                     "the answer does not say that nothing was written")


def check_send_store_backed_runs(checks: Checks) -> None:
    """A run with no `identifications.json` reads the store's CURRENT cards for its
    `selection.keys`, never a frozen copy (owner's ruling; D65). Each case red on main with
    `RunError: ... does not exist — run banchi identify first`."""
    from cli import __main__ as entry
    from cli import cmd_identify

    checks.note("")
    checks.note("STORE-BACKED RUNS — emit, send and the run readers over a sweep-shaped run")
    one = [(3, 1, "Articuno", "161", None), (3, 2, "Dunsparce", "120", "normal")]

    def written(run_dir):
        rows = tcgcsv.read_export(run_dir.path(runs.IMPORT_MERGED)).rows
        return {r[tcgcsv.SKU_COLUMN]: r[tcgcsv.QUANTITY_COLUMN] for r in rows}

    # 1. EMIT
    with synced_home() as home:
        run = _store_backed_run(checks, home, one)
        raised = ""
        with quiet() as said:
            try:
                code = entry.main(["emit", str(run.directory)])
            except runs.RunError as caught:
                code, raised = None, str(caught)
        checks.equal(code, 0, "EMIT: `emit` over a sweep run exits 0, no RunError: " + (raised or said.getvalue()[-300:]))
        got = written(run) if run.path(runs.IMPORT_MERGED).exists() else {}
        checks.equal(got, {ARTICUNO_SKU: "1", DUNSPARCE_SKU: "1"}, "EMIT: import.csv holds both cards' SKUs")

        # 4. THE OTHER READERS, on the same run
        def reads(fn):
            try:
                return fn()
            except Exception as caught:  # noqa: BLE001
                return f"raised {type(caught).__name__}: {caught}"

        keys = run.manifest["selection"]["keys"]
        checks.equal(
            reads(lambda: pipeline_routes._run_keys(run.name)), keys,
            "READERS: the route's `_run_keys` names the sweep run's selection keys, never []",
        )
        checks.equal(
            reads(lambda: cmd_identify._run_keys_of(run.name, lambda _line: None)), sorted(keys),
            "READERS: `identify --run <sweep run>` selects the run's selection keys, never []",
        )
        run.set(joined=False)
        counts = reads(lambda: {
            row["run"]: row["cards"]
            for row in pipeline_routes._unreachable(Store().read().inventory, 0, files.runs_dir())["unjoined"]
        })
        checks.equal(
            counts.get(run.name) if isinstance(counts, dict) else counts, 2,
            "READERS: the unjoined count over a sweep run is the store's 2, not 0",
        )

    # 4b. READERS over a run whose `submitted` is empty or a part of what it answered: the route that counts
    # and the command that takes read one list. `submitted` is what was sent, a cost record only.
    with synced_home():
        run, _ = seam_run(checks, one, join=False)
        answered = ["3/1", "3/2"]
        for label, sent in (("nothing was sent", []), ("part was sent", ["3/2"]), ("control: all was sent", answered)):
            run.set(submitted=sent)
            checks.equal(
                pipeline_routes._run_keys(run.name), answered,
                f"READERS, {label}: the route's `_run_keys` names every card the run answered",
            )
            checks.equal(
                cmd_identify._run_keys_of(run.name, lambda _line: None), answered,
                f"READERS, {label}: `identify --run` takes every card the run answered",
            )
            checks.equal(
                pipeline_routes._summary(run.directory).get("answered"), 2,
                f"READERS, {label}: the run list's `answered` counts every card the run answered",
            )
        # A card that failed before the join is selected too, and the rewritten file is counted again.
        payload = run.read_identifications()
        payload["cards"]["3/9"] = {**payload["cards"]["3/1"], "index": 9, "status": "failed", "identification": None}
        run.write_identifications(payload)
        checks.equal(
            (pipeline_routes._summary(run.directory).get("answered"), len(pipeline_routes._run_keys(run.name))),
            (3, 3),
            "READERS: `answered` counts a card that failed before the join, as the selection does",
        )
        unread = runs.create("t7-no-answers")
        checks.equal(
            pipeline_routes._summary(unread.directory).get("answered", "absent"), None,
            "READERS: a run with no answers file states no `answered` count",
        )

    def route_keys(name):
        try:
            return pipeline_routes._run_keys(name)
        except pipeline_routes.PipelineRefusal as refused:
            return (refused.code, str(refused))

    # 4c. A STARTED RUN WITH NO ANSWERS YET records `selection.keys` too, and its paid batch may be out and
    # billed. It is not store-backed: Fetch says nothing is identified yet, and Preview claims nothing about
    # what was sent. `started_by` marks a composer Start, `submitted` a command-line run.
    not_yet = "Nothing has been identified for this run yet"
    no_identities = "records no card identities"
    for label, marker, started, live in (
        ("a composer Start whose child is running", {"started_by": "app"}, True, True),
        ("a command-line identify", {"submitted": ["3/1"]}, True, False),
        ("control: keys alone", {}, False, False),
    ):
        with synced_home() as home:
            run = runs.create("t7-unanswered")
            run.set(selection={"keys": ["3/1"]}, **marker)
            if live:
                run.path(runs.PID_FILE).write_text(str(os.getpid()))
            try:
                pipeline_routes.do_pipeline_export(run.name, {"scope": "category"})
                fetch = "not refused"
            except pipeline_routes.PipelineRefusal as refused:
                fetch = str(refused)
            export = write_export(home / "unanswered-export.csv")
            with quiet() as said:
                try:
                    code = entry.main(["join", str(run.directory), "--dry-run", "--export", str(export)])
                    preview = said.getvalue()
                except runs.RunError as caught:
                    code, preview = None, said.getvalue() + str(caught)
            checks.equal(
                (not_yet in fetch, no_identities in fetch),
                (started, not started),
                f"NO ANSWERS, {label}: Fetch from TCGplayer gives the refusal that is true of this run: {fetch!r}",
            )
            # A STARTED READ IS NEVER ASKED FOR AGAIN: its batch may be out and billed.
            checks.equal(
                ("Identify it first" in fetch, "its Identify step" in fetch),
                (False, started),
                f"NO ANSWERS, {label}: Fetch asks for no second identify, and names where to look: {fetch!r}",
            )
            checks.equal(
                ("identify` first" in preview, "its answers are not in" in preview),
                (False, started),
                f"NO ANSWERS, {label}: Preview asks for no second identify, and says the answers are not in: {preview[-300:]!r}",
            )
            checks.equal(
                (code == 0, no_identities in preview, "Nothing was sent" in preview),
                (False, not started, not started),
                f"NO ANSWERS, {label}: Preview refuses, and says nothing was sent only of a run with no send "
                f"mark: {preview[-300:]!r}",
            )

    # The same Start with no child left is over and sent nothing: no answers will come.
    with synced_home() as home:
        run = runs.create("t7-died-unsent")
        run.set(selection={"keys": ["3/1"]}, started_by="app")
        try:
            pipeline_routes.do_pipeline_export(run.name, {"scope": "category"})
            fetch = "not refused"
        except pipeline_routes.PipelineRefusal as refused:
            fetch = str(refused)
        checks.equal(
            fetch,
            "Nothing was sent for this run, so there is nothing to fetch. Open its Identify step and press Identify Again.",
            "NOTHING SENT, a dead composer Start: Fetch says nothing was sent, and what to press",
        )
        export = write_export(home / "unsent-export.csv")
        with quiet() as said:
            try:
                code = entry.main(["join", str(run.directory), "--dry-run", "--export", str(export)])
                preview = said.getvalue()
            except runs.RunError as caught:
                code, preview = None, said.getvalue() + str(caught)
        checks.equal(
            (code == 0, "nothing was sent for this run" in preview, "answers are not in" in preview),
            (False, True, False),
            f"NOTHING SENT, a dead composer Start: `join` refuses and says nothing was sent: {preview[-300:]!r}",
        )

    with synced_home():
        run = runs.create("t7-never-read")
        try:
            pipeline_routes.do_pipeline_export(run.name, {"scope": "category"})
            fetch = "not refused"
        except pipeline_routes.PipelineRefusal as refused:
            fetch = str(refused)
        checks.ok(
            "Identify it first" in fetch,
            f"NO ANSWERS, control: a run that no read started is still asked to be identified: {fetch!r}",
        )
        checks.equal(
            route_keys(run.name), ("run_unreadable", "That run's cards cannot be read."),
            "NO ANSWERS, a run that no read started: the route refuses it, never as an empty selection",
        )

    # 4d. A RUN WITH NO ANSWERS IS ONE OF TWO. A press that sent nothing names its cards, which may be quoted again.
    # A read that may be billed is refused with the run's own words, and no card is named.
    def said_of(directory):
        row = pipeline_routes._summary(directory)
        return (row.get("nothing_sent", "absent"), row.get("answers_not_in", "absent"))

    both = ["3/1", "3/2"]
    died = {"started_by": "app", "failed_reason": "The send was refused."}
    for label, manifest in (
        ("refused after the command recorded its send", {**died, "submitted": both, "pressed": ["3/9"]}),
        ("died before the command recorded its send", {"started_by": "app", "pressed": ["3/2", "3/1"]}),
    ):
        with synced_home():
            run = runs.create("t7-nothing-sent")
            run.set(**manifest)
            checks.equal(route_keys(run.name), both, f"NOTHING SENT, {label}: the route names the press's cards")
            checks.equal(
                cmd_identify._run_keys_of(run.name, lambda _line: None), both,
                f"NOTHING SENT, {label}: `identify --run` takes the press's cards",
            )
            checks.equal(said_of(run.directory), (2, False), f"NOTHING SENT, {label}: the run list counts the press's cards")

    not_in = ("run_answers_not_in", "Its answers are not in. Its Identify step shows how far the read got.")
    for label, extra, live in (
        ("a batch is out", {"batch_ids": ["batch-1"]}, False),
        ("a send was not confirmed", {"unconfirmed": ["3/1"]}, False),
        ("a send may be billed", {"may_be_billed": ["3/1"]}, False),
        ("its child is still running", {}, True),
    ):
        with synced_home():
            run = runs.create("t7-may-be-billed")
            run.set(**died, submitted=both, **extra)
            if live:
                run.path(runs.PID_FILE).write_text(str(os.getpid()))
            checks.equal(route_keys(run.name), not_in, f"ANSWERS NOT IN, {label}: the route refuses in the run's own words")
            checks.equal(said_of(run.directory), (None, True), f"ANSWERS NOT IN, {label}: the run list says so")

    # A run that sent nothing and recorded no cards names none: the route, the run list and the command say so.
    with synced_home():
        run = runs.create("t7-nothing-recorded")
        run.set(**died)
        checks.equal(
            route_keys(run.name),
            (
                "run_nothing_sent",
                "Nothing was sent for this run, and it did not record which cards it was over. "
                "Press Cards, then choose Everything that needs it.",
            ),
            "NOTHING SENT, no cards recorded: the route refuses with what happened and what to press",
        )
        checks.equal(said_of(run.directory), (None, False), "NOTHING SENT, no cards recorded: the run list waits for no answers")
        with quiet() as said:
            code = entry.main(["identify", "--run", run.name, "--dry-run", "--engine", "haiku"])
        out = said.getvalue()
        checks.equal(
            (code, "did not record which cards" in out, "cards cannot be named" in out, "names no photograph" in out),
            (1, True, True, False),
            f"NOTHING SENT, no cards recorded: `identify --run` refuses with that cause: {out[-300:]!r}",
        )

    # 2. SEND over the wire, 3. MIXED SEND with a classic run
    for mixed in (False, True):
        label = "MIXED SEND" if mixed else "SEND"
        with send_portal() as portal, synced_home() as home:
            names = []
            if mixed:
                classic, _ = seam_run(checks, one)
                names.append(classic.name)
            run = _store_backed_run(
                checks, home,
                [(4, 1, "Articuno", "161", None), (4, 2, "Dunsparce", "120", "normal")] if mixed else one,
            )
            names.append(run.name)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            port = httpd.server_address[1]
            thread = _spawn_server(httpd)
            try:
                status, body, _ = request(
                    port, "POST", "/pipeline/send", payload={"runs": names, "confirm": True}
                )
            finally:
                httpd.shutdown()
                thread.join(timeout=5)
            error = (json.loads(body or b"{}").get("error") or {}).get("code")
            checks.equal((status, error), (200, None), f"{label}: POST /pipeline/send answers 200, not 409 write_refused")
            want = "2" if mixed else "1"
            checks.equal(
                {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]},
                {ARTICUNO_SKU: want, DUNSPARCE_SKU: want},
                f"{label}: TCGplayer receives both SKUs, one row each, aggregated by SKU",
            )


def check_send_store_backed_follows_cards(checks: Checks) -> None:
    """A store-backed run follows each CARD, not its slot (owner's ruling on PR #751).
    `do_remove_card` slides higher cards down one index, so a stored position can come to name
    a card the run never held. A moved card is found where it is now; a gone card is refused
    by name; a card the run never held is never sent."""
    from cli import __main__ as entry

    checks.note("")
    checks.note("STORE-BACKED RUNS FOLLOW CARDS — a removal below the run slides its slots")
    art, dun, rev = (5, 0, "Articuno", "161", None), (5, 0, "Dunsparce", "120", "normal"), (
        5, 0, "Dunsparce", "120", "reverse_holo")

    def cards_at(*specs):
        return [(5, i + 1, *spec[2:]) for i, spec in enumerate(specs)]

    def remove(index):
        card = Store().read().inventory.cards[master.position_key(5, index)]
        capture_server.do_remove_card(5, index, {"cid": card.cid})

    def emitted(run):
        raised = ""
        with quiet() as said:
            try:
                code = entry.main(["emit", str(run.directory)])
            except Exception as caught:  # noqa: BLE001
                code, raised = None, str(caught)
        rows = {}
        if run.path(runs.IMPORT_MERGED).exists():
            rows = {
                r[tcgcsv.SKU_COLUMN]: r[tcgcsv.QUANTITY_COLUMN]
                for r in tcgcsv.read_export(run.path(runs.IMPORT_MERGED)).rows
            }
        return code, rows, said.getvalue() + raised

    def old_manifest(run):  # what the owner's runs hold: positions only, no per-card identity
        keep = ("basis", "counts", "created_at", "exports", "joined", "review_below_confidence",
                "rule", "selection", "updated_at")
        run.manifest = {k: v for k, v in run.manifest.items() if k in keep}
        run.manifest["selection"] = {"keys": list(run.manifest["selection"]["keys"])}
        run.save()

    wanted = {ARTICUNO_SKU: "1", DUNSPARCE_SKU: "1"}
    # (a) a junk card at 5/1 is removed; the run holds 5/2 and 5/3; a never-held reverse is at 5/4
    for label in ("(a)",):
        with synced_home() as home:
            run = _store_backed_run(
                checks, home, cards_at(dun, art, dun, rev),
                only=[master.position_key(5, 2), master.position_key(5, 3)],
            )
            remove(1)
            code, rows, text = emitted(run)
            checks.equal(
                (code, rows), (0, wanted),
                f"{label}: after a removal below it the run sends exactly its own two cards, "
                f"found at their new keys; the never-held reverse card is not sent. {text[-200:]}",
            )

    # (b) SEND THE REST (owner's ruling on #751): a card the run held is removed; the other
    # card still goes, and the output names the gone card by its last-known name.
    with synced_home() as home:
        run = _store_backed_run(
            checks, home, cards_at(art, dun, rev),
            only=[master.position_key(5, 1), master.position_key(5, 2)],
        )
        remove(1)
        code, rows, text = emitted(run)
        checks.equal((code, rows), (0, {DUNSPARCE_SKU: "1"}), f"(b) a run card since removed does not refuse: the rest goes, the gone card's SKU does not: {text[-300:]!r}")
        checks.ok("Articuno" in text, f"(b) and the CLI output names the gone card: {text[-300:]!r}")
    with synced_home() as home:  # every card gone: nothing to send, so it still refuses
        run = _store_backed_run(
            checks, home, cards_at(art, dun, rev),
            only=[master.position_key(5, 1), master.position_key(5, 2)],
        )
        remove(2)
        remove(1)
        code, rows, text = emitted(run)
        checks.ok(code not in (0, None) and not rows, f"(b) a run whose every card is gone refuses and sends nothing: exit {code}, rows {rows}")

    # (f) a gone card, every held card already sent: "nothing to send" still names the gone card
    with synced_home() as home:
        run = _store_backed_run(
            checks, home, cards_at(art, dun, rev),
            only=[master.position_key(5, 1), master.position_key(5, 2)],
        )
        remove(1)
        code, rows, _ = emitted(run)
        checks.equal((code, rows), (0, {DUNSPARCE_SKU: "1"}), "(f) fixture: the card still held goes out once")
        sent_file = run.path(runs.IMPORT_MERGED).read_bytes()
        code, rows, text = emitted(run)
        checks.ok(code != 0 and run.path(runs.IMPORT_MERGED).read_bytes() == sent_file, f"(f) the second emit sends nothing new: exit {code}, import.csv unchanged")
        checks.ok("Articuno" in text, f"(f) and its refusal names the gone card too: {text[-300:]!r}")

    # (g) `join` over a store-backed run names the gone card in its output (the screen's join
    # route answers with this same console)
    with synced_home() as home:
        run = _store_backed_run(
            checks, home, cards_at(art, dun, rev),
            only=[master.position_key(5, 1), master.position_key(5, 2)],
        )
        remove(1)
        with quiet() as said:
            code = entry.main(["join", str(run.directory), "--export", str(home / "sweep-export.csv")])
        checks.ok("Articuno" in said.getvalue(), f"(g) `join <store-backed run>` names the gone card: exit {code}, {said.getvalue()[-300:]!r}")

    # (a) a later sweep re-reads and re-stamps one card of sweep-01: both runs still follow cards
    with synced_home() as home:
        spec = cards_at(art, dun)
        first = _store_backed_run(checks, home, spec)
        _store_backed_run(checks, home, spec, only=[master.position_key(5, 2)])  # re-stamps 5/2
        code, rows, text = emitted(first)
        checks.equal((code, rows), (0, wanted), "(a) sweep-01 still sends its cards after a later sweep re-stamped one: " + text[-200:])
        second = runs.open_run(sorted(d for d in files.runs_dir().iterdir())[-1])
        code, rows, text = emitted(second)
        checks.ok(DUNSPARCE_SKU not in rows, f"(a) and the re-read card goes out once across both runs: {rows}")

    # (b) a `join --keys` run stamps no card, and sends its cards
    with synced_home() as home:
        run = _store_backed_run(checks, home, cards_at(art, dun), stamp=False)
        code, rows, text = emitted(run)
        checks.equal((code, rows), (0, wanted), "(b) a join --keys run, stamped on no card, sends its cards: " + text[-200:])

    # (e) the keys-only backfill is deleted (owner's ruling on #751): a manifest with
    # selection.keys and no `cards` map refuses in a plain sentence that names the run and
    # says it cannot tell which cards it held, even when every card is stamped with the run.
    with synced_home() as home:
        run = _store_backed_run(checks, home, cards_at(art, dun))
        old_manifest(run)
        code, rows, text = emitted(runs.open_run(run.directory))
        checks.ok(code not in (0, None) and not rows, f"(e) a keys-only manifest refuses and sends nothing: exit {code}, rows {rows}")
        checks.ok(run.name in text and "cannot tell which cards it held" in text, f"(e) and names the run and says it cannot tell which cards it held: {text[-300:]!r}")
        checks.ok("cards" not in runs.open_run(run.directory).manifest, "(e) and writes no `cards` map back into the manifest")


def check_send_skips_gone_card(checks: Checks) -> None:
    """SEND THE REST over the wire (owner's ruling on #751). A sweep run holds a card since
    removed: POST /pipeline/send answers 200, TCGplayer receives the card still in the store,
    and the send's own summary (what the screen draws as the receipt, never the raw `console`)
    names the gone card by its last-known name. A run whose every card is gone refuses."""
    checks.note("")
    checks.note("STORE-BACKED SEND SKIPS A GONE CARD — the receipt names it")
    for every in (False, True):
        label = "SEND, every card gone" if every else "SEND, one card gone"
        with send_portal() as portal, synced_home() as home:
            run = _store_backed_run(checks, home, [(6, 1, "Articuno", "161", None), (6, 2, "Dunsparce", "120", "normal")])
            for index in ((2, 1) if every else (1,)):
                card = Store().read().inventory.cards[master.position_key(6, index)]
                capture_server.do_remove_card(6, index, {"cid": card.cid})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            port = httpd.server_address[1]
            thread = _spawn_server(httpd)
            try:
                status, body, _ = request(port, "POST", "/pipeline/send", payload={"runs": [run.name], "confirm": True})
            finally:
                httpd.shutdown()
                thread.join(timeout=5)
            answer = json.loads(body or b"{}")
            if every:
                checks.ok(status != 200 and not portal.get("rows"), f"{label}: refuses and sends nothing: {status}")
                continue
            checks.equal(status, 200, f"{label}: POST /pipeline/send answers 200: {body[-300:]!r}")
            checks.equal(
                {row["ProductConditionId"]: row["AddToQuantity"] for row in portal.get("rows") or []},
                {DUNSPARCE_SKU: "1"},
                f"{label}: TCGplayer receives only the card still in the store",
            )
            checks.equal((answer.get("send") or {}).get("gone"), ["Articuno"], f"{label}: the send summary's `gone` names the gone card by its last-known name")

    # A MERGED SEND over two store-backed runs, a different gone card in each: both are named.
    with send_portal() as portal, synced_home() as home:
        first = _store_backed_run(checks, home, [(6, 1, "Articuno", "161", None), (6, 2, "Dunsparce", "120", "normal")])
        second = _store_backed_run(checks, home, [(7, 1, "Articuno", "161", None), (7, 2, "Dunsparce", "120", "normal")])
        for box, index in ((6, 1), (7, 2)):
            card = Store().read().inventory.cards[master.position_key(box, index)]
            capture_server.do_remove_card(box, index, {"cid": card.cid})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            status, body, _ = request(port, "POST", "/pipeline/send", payload={"runs": [first.name, second.name], "confirm": True})
        finally:
            httpd.shutdown()
            thread.join(timeout=5)
        answer = json.loads(body or b"{}")
        checks.equal(status, 200, f"MERGED SEND, a gone card in each run: answers 200: {body[-300:]!r}")
        checks.equal(
            sorted((answer.get("send") or {}).get("gone") or []), ["Articuno", "Dunsparce"],
            "MERGED SEND, a gone card in each run: the summary's `gone` names both, not only the last run's",
        )

    # THE SCREEN'S "nothing to send" ANSWER names the gone card, read from the console's own
    # `send_gone` line (the CLI console always prints its sentence, so only this reads the route).
    from pipeline import merge

    answer = send_routes._empty_send_refusal(
        f'...\n{merge.ONLY_UNPRICED}\n{json.dumps({"send_gone": {"names": ["Articuno"]}})}\n', [], "sent"
    )
    checks.ok("Articuno" in str(answer), f"the route's nothing-to-send refusal names the gone card: {str(answer)!r}")
    answer = send_routes._empty_send_refusal(
        f'...\n{merge.ONLY_UNPRICED}\n{json.dumps({"send_unjoined": {"places": ["Box 7, card 2"]}})}\n', [], "sent"
    )
    checks.ok("Box 7, card 2" in str(answer), f"and the card that waits for a join: {str(answer)!r}")

    # EACH NAME ONCE, with its copies past one, set apart by semicolons: a name may hold a comma.
    names = ["Neeko, Bleeding In", "Spinning Axe", "Spinning Axe"]
    several = "Not sent: Neeko, Bleeding In; Spinning Axe, 2 copies. They are no longer in the store."
    alone = "Not sent: Neeko, Bleeding In. It is no longer in the store."
    checks.equal(resolve.gone_sentence(names), several, "gone cards: each name once, a repeated name with its copies")
    checks.equal(resolve.gone_sentence(names[:1]), alone, "one gone card alone: 'It is'")
    # THE RECEIPT SAYS THE SAME SENTENCE, which the screen words by itself.
    lists = [names, names[:1]]
    esbuild = REPO_ROOT / "app" / "node_modules" / ".bin" / "esbuild"
    if not esbuild.exists() or shutil.which("node") is None:
        checks.skip("t7-gone-sentence-no-node-modules", "app/node_modules missing, run make worktree-setup")
    else:
        checks.equal(
            _screen_not_sent(esbuild, lists), [resolve.gone_sentence(said) for said in lists],
            "the receipt's sentence for gone cards is the one the pipeline says",
        )
    gone_line = json.dumps({"send_gone": {"names": names, "cids": ["a", "b", "c"]}})
    # A REFUSAL THAT STANDS IN THE OPEN says its own cause and step; the gone cards go behind the fold, on their own line.
    for label, detail, folded in (
        ("with its own detail", "Run 2026-09-01-box3", f"Run 2026-09-01-box3\n{several}"),
        ("with no detail of its own", None, several),
    ):
        said = {"sentence": "One send takes one floor, so nothing was sent.", **({"detail": detail} if detail else {})}
        answer = send_routes._empty_send_refusal(f'{json.dumps({"send_refused": said})}\n{gone_line}\n', [], "sent")
        checks.equal(
            (answer.code, str(answer), (answer.data or {}).get("detail")),
            ("not_sendable", said["sentence"], folded),
            f"a refusal beside gone cards, {label}: the open words are its own, the gone cards are in the fold",
        )

    # A RUN WHOSE EVERY CARD IS GONE, two of them with one name.
    with send_portal(), synced_home() as home:
        run = _store_backed_run(checks, home, [(6, 1, "Articuno", "161", None), (6, 2, "Articuno", "161", None)])
        for index in (2, 1):
            card = Store().read().inventory.cards[master.position_key(6, index)]
            capture_server.do_remove_card(6, index, {"cid": card.cid})
        try:
            resolve.store_backed_payload(run, Store().read().inventory)
            refusal = ""
        except runs.RunError as caught:
            refusal = str(caught)
        checks.ok("in the store: Articuno, 2 copies. Nothing was sent." in refusal,
                  f"a run whose every card is gone names a repeated card once, with its copies: {refusal!r}")

    def gone_of(specs_per_run, removals):
        """POST one merged send over `runs_over` runs; return the summary's `gone`."""
        with send_portal() as portal, synced_home() as home:
            made = [_store_backed_run(checks, home, specs) for specs in specs_per_run]
            for box, index in removals:
                card = Store().read().inventory.cards[master.position_key(box, index)]
                capture_server.do_remove_card(box, index, {"cid": card.cid})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            port = httpd.server_address[1]
            thread = _spawn_server(httpd)
            try:
                status, body, _ = request(port, "POST", "/pipeline/send", payload={"runs": [r.name for r in made], "confirm": True})
            finally:
                httpd.shutdown()
                thread.join(timeout=5)
            return status, (json.loads(body or b"{}").get("send") or {}).get("gone")

    # TWO DIFFERENT CARDS that share a last-known name, one in each run, both count (identity is the cid).
    status, gone = gone_of(
        [[(6, 1, "Articuno", "161", None), (6, 2, "Dunsparce", "120", "normal")],
         [(7, 1, "Articuno", "161", None), (7, 2, "Dunsparce", "120", "normal")]],
        [(6, 1), (7, 1)],
    )
    checks.equal((status, gone), (200, ["Articuno", "Articuno"]), "two gone cards with one name: `gone` holds the name twice, not once")
    # ONE CARD recorded by two runs counts once.
    spec = [(6, 1, "Articuno", "161", None), (6, 2, "Dunsparce", "120", "normal")]
    status, gone = gone_of([spec, spec], [(6, 1)])
    checks.equal((status, gone), (200, ["Articuno"]), "one gone card held by two runs of one send: `gone` names it once")


def check_send_skips_departed_copy(checks: Checks) -> None:
    """A copy that sold, was retired or moved AFTER a send planned it is skipped and named (D59, D26).

    The plan is decided outside the store lock and written inside it. `_claim_or_refuse` re-reads
    `pushed`, `staged` and `live`, and a sale moves none of the three (`Listing.sale` touches
    `sold_here` only, D115), so a sale in that gap passes it, and `set_state(IDENTIFIED)` has no
    terminal guard: the copy flipped back to `identified` and counted toward `pushed`. Each case
    injects the departure through `_apply_guard`, which runs after the plan and before the write
    (as F6 does), over the single-run and the merged write, and asserts the copy keeps its
    terminal state, and that `pushed` equals the import file's `Add to Quantity` (a count is a
    commitment that a row was written), so a skip that left the file at 3 would stay red.
    A sold or retired copy has left the shelf, so it is also pinned at 2, and named as skipped.
    A MOVED tombstone has a live transplant in the other box, so whether it counts is not pinned:
    only that the tombstone stays moved and the file and the count agree.
    """
    checks.note("")
    checks.note("SEND SKIPS A COPY THAT LEFT BETWEEN THE PLAN AND THE WRITE — the receipt names it")
    from cli import __main__ as entry
    from cli import cmd_emit

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    key = master.position_key(3, 2)
    leaves = {
        "sold": (master.SOLD, lambda inv: capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})),
        "retired": (master.RETIRED, lambda inv: inv.retire(key, "pulled")),
        "moved": (master.MOVED, lambda inv: inv.move_card(key, 5)),
    }

    for path in ("single", "merged"):
        for how, (terminal, leave) in leaves.items():
            label = f"{path} send, copy {how} before the write"
            with _case(checks, label), synced_home():
                first, _ = seam_run(checks, cards)
                runs_sent = [first] if path == "single" else [first, seam_run(checks, cards)[0]]
                real_guard = cmd_emit._apply_guard
                seen: List[str] = []

                def plan_then_leave(*args, how=how, leave=leave, seen=seen, real_guard=real_guard, **kwargs):
                    if not seen:
                        # The gap the stale check covers: the plan is decided, the write has not begun.
                        if how == "sold":
                            leave(None)
                        else:
                            with Store().write() as writable:
                                leave(writable.inventory)
                        seen.append(Store().read().inventory.cards[key].state)
                    return real_guard(*args, **kwargs)

                with _patched(cmd_emit, "_apply_guard", plan_then_leave), quiet() as said:
                    code = entry.main(["emit", *[str(r.directory) for r in runs_sent]])
                text = said.getvalue()
                inventory = Store().read().inventory
                checks.equal(seen, [terminal], f"{label}: fixture, the copy had left before the write began")
                checks.ok(code == 0, f"{label}: the rest of the send goes ahead", f"exit {code}\n{text}")
                checks.equal(
                    inventory.cards[key].state,
                    terminal,
                    f"{label}: THE COPY STAYS {terminal.upper()}, never flipped back to identified",
                )
                checks.equal(
                    _pushed_count(ARTICUNO_SKU),
                    _import_quantity(text, ARTICUNO_SKU),
                    f"{label}: and `pushed` equals the file's Add to Quantity, so the file sends no copy the store did not count",
                )
                if how == "moved":
                    continue
                checks.equal(
                    (_pushed_count(ARTICUNO_SKU), _pushed_count(DUNSPARCE_SKU), _import_quantity(text, DUNSPARCE_SKU)),
                    (2, 1, 1),
                    f"{label}: and it is not counted, while the other copies still are",
                )
                named = [
                    line for line in text.splitlines()
                    if re.search(rf"(?<![\d/]){re.escape(key)}(?![\d/])", line) and "skipped" in line.lower()
                ]
                checks.ok(bool(named), f"{label}: and the send names {key} as skipped", text)


def check_send_skips_copy_departed_after_file(checks: Checks) -> None:
    """A copy that sold or was retired AFTER the import file was written and BEFORE the store lock is
    skipped, named, and the send says its file is ahead of the store (D59, D26).

    THE ROW IS ALREADY IN THE FILE: nothing un-writes it. So the store keeps the copy's terminal state
    (never flipped back to identified), does not count it in `pushed`, names it as skipped, and
    prints a loud line that the file holds a copy the store did not send, so the person drops that
    row before the upload. Either the file and the count agree, or that line is there.
    The seam is the return of `join.write_import`, for the single and the merged send: the file is on
    disk and the lock is not taken. `cmd_emit._say_takeoffs` is no seam for both: the merged send
    says its takeoffs BEFORE it writes, so a departure there would still precede the file. The older
    case injects through `_apply_guard`, before the write.
    THE LINE IS READ BY WHAT IT MUST CARRY, NOT ITS WORDING: not the line that carries `->` (the file
    was written), the word `file` or an `import*.csv` name, and the copy's position, its SKU or its name.
    """
    checks.note("")
    checks.note("SEND SKIPS A COPY THAT LEFT AFTER THE FILE WAS WRITTEN — the run says the file is ahead")
    from cli import __main__ as entry
    from pipeline import join as pipeline_join

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    key = master.position_key(3, 2)
    leaves = {
        "sold": (master.SOLD, lambda inv: capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})),
        "retired": (master.RETIRED, lambda inv: inv.retire(key, "pulled")),
    }

    for path in ("single", "merged"):
        for how, (terminal, leave) in leaves.items():
            label = f"{path} send, copy {how} after the file"
            with _case(checks, label), synced_home():
                first, _ = seam_run(checks, cards)
                runs_sent = [first] if path == "single" else [first, seam_run(checks, cards)[0]]
                real_write = pipeline_join.write_import
                seen: List[object] = []

                def write_then_leave(*args, how=how, leave=leave, seen=seen, real_write=real_write, runs_sent=runs_sent, **kwargs):
                    out = real_write(*args, **kwargs)
                    if not seen:
                        # The file is on disk: read what it holds off the run folder, then the copy leaves.
                        seen.append(sum(_csv_quantity(f, ARTICUNO_SKU) for f in runs_sent[-1].directory.glob("import*.csv")))
                        if how == "sold":
                            leave(None)
                        else:
                            with Store().write() as writable:
                                leave(writable.inventory)
                        seen.append(Store().read().inventory.cards[key].state)
                    return out

                with _patched(pipeline_join, "write_import", write_then_leave), quiet() as said:
                    code = entry.main(["emit", *[str(r.directory) for r in runs_sent]])
                text = said.getvalue()
                inventory = Store().read().inventory
                checks.equal(seen, [3, terminal], f"{label}: fixture, the file held all three copies when this one left")
                checks.ok(code == 0, f"{label}: the rest of the send goes ahead", f"exit {code}\n{text}")
                checks.equal(inventory.cards[key].state, terminal, f"{label}: THE COPY STAYS {terminal.upper()}")
                checks.equal(
                    (_pushed_count(ARTICUNO_SKU), _pushed_count(DUNSPARCE_SKU)),
                    (2, 1),
                    f"{label}: it is not counted in pushed, while the other copies still are",
                )
                named = [
                    line for line in text.splitlines()
                    if re.search(rf"(?<![\d/]){re.escape(key)}(?![\d/])", line) and "skipped" in line.lower()
                ]
                checks.ok(bool(named), f"{label}: and the send names {key} as skipped", text)
                in_file, counted = _import_quantity(text, ARTICUNO_SKU), _pushed_count(ARTICUNO_SKU)
                loud = [
                    line for line in text.splitlines()
                    if "->" not in line and re.search(r"\bfile\b|import[\w-]*\.csv", line, re.IGNORECASE)
                    and any(token in line for token in (key, ARTICUNO_SKU, "Articuno"))
                ]
                checks.ok(
                    in_file == counted or bool(loud),
                    f"{label}: and the file ({in_file}) is ahead of pushed ({counted}) only with a loud line saying it",
                    text,
                )


def check_send_refuses_file_ahead(checks: Checks) -> None:
    """The SCREEN send refuses a file that is ahead of the store, and takes back only what it stamped (D273, D59, D26).

    A copy sells after `emit` wrote the import file and before it took the store lock. The store skips
    the copy (D26), so the file holds one more than `pushed`. The screen never shows `emit`'s console, so
    a WARNING there warns nobody, and the old build pushed that file to TCGplayer with no owner step.
    The press must instead refuse with `send_file_ahead` (409) and a plain sentence on the card (D196,
    no path, file name or decision id in it): nothing is pushed, nothing is offered as a download, and
    the press's claim is released.
    `pushed` is a quantity (D7 amended) and a take-back lowers it by the receipt's copies. The receipt
    must hold what `emit` STAMPED, not what the file lists, or the take-back also lowers the copies an
    earlier send put out, and the next worklist offers them again (D59). An earlier send leaves one
    Articuno copy out first, so a take-back by the file's count is not hidden by `bump` flooring at 0.
    `emit` runs here in this process (`_run_sync` is swapped) because a patch on `write_import` cannot
    reach the child process the route starts. Both doors, over one run and over two merged runs.
    """
    checks.note("")
    checks.note("SCREEN SEND, A COPY SOLD AFTER THE FILE WAS WRITTEN — refused, nothing pushed, only the stamped copies taken back")
    from cli import __main__ as entry

    earlier = _articuno_cards([1])
    # A BOX OF ITS OWN: `emit` stamps its run onto the cards it sends, and a run made in the same second
    # over a box holding another run's card reads as a reused box (`box_disowns_run`).
    later = [(4, i, "Articuno", "161", None) for i in (1, 2, 3)] + [(4, 4, "Dunsparce", "120", "normal")]
    sold_key = master.position_key(4, 3)
    skus = (ARTICUNO_SKU, DUNSPARCE_SKU)
    real_run_sync = pipeline_routes._run_sync
    write_calls = ("initializeexportcsv", "uploadexportcsv", "movetolive")

    for download in (False, True):
        for path in ("single", "merged"):
            door = "download" if download else "send"
            label = f"{door} door, {path} run, a copy sold after the file"
            with _case(checks, label), send_portal() as portal, synced_home():
                first = _press_and_age(checks, portal, earlier, {ARTICUNO_SKU: 0})
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
                send_routes.do_live_check({})
                made = [seam_run(checks, later, live={ARTICUNO_SKU: 1})[0] for _ in range(1 if path == "single" else 2)]
                before = {sku: _pushed_count(sku) for sku in skus}
                checks.equal(before, {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, f"{label}: fixture, an earlier send left one Articuno copy out")
                for name in ("calls", "rows", "moved"):
                    portal[name].clear()
                file_at: List[Path] = []
                stamped: Dict[str, int] = {}

                def emit_here(argv, timeout, file_at=file_at, stamped=stamped):
                    if not (len(argv) > 1 and argv[1] == "emit"):
                        return real_run_sync(argv, timeout)
                    start = {sku: _pushed_count(sku) for sku in skus}
                    with _sale_after_write(file_at, lambda: capture_server.do_mark_sold(4, 3, {"cid": cid_at(4, 3)})), quiet() as said:
                        code = entry.main(list(argv[1:]))
                    stamped.update({sku: _pushed_count(sku) - start[sku] for sku in skus})
                    return code, said.getvalue()

                caught = None
                with _patched(pipeline_routes, "_run_sync", emit_here):
                    try:
                        send_routes.do_send({"runs": [r.name for r in made], "confirm": True, "download": download})
                    except pipeline_routes.PipelineRefusal as refusal:
                        caught = refusal
                in_file = _csv_quantity(file_at[0], ARTICUNO_SKU) if file_at else None
                checks.equal(
                    (in_file, stamped.get(ARTICUNO_SKU, 0) < (in_file or 0), Store().read().inventory.cards[sold_key].state),
                    (3, True, master.SOLD),
                    f"{label}: fixture, the file holds three Articuno copies, the store stamped fewer, and the sold copy stays sold",
                )
                checks.equal(
                    (getattr(caught, "status", None), getattr(caught, "code", None)),
                    (HTTPStatus.CONFLICT, "send_file_ahead"),
                    f"{label}: THE PRESS REFUSES with 409 send_file_ahead, never sends or offers a file the store did not count",
                )
                message = str(caught or "")
                checks.ok(
                    message.rstrip().endswith(".") and len(message.split()) >= 5
                    and not re.search(r"[A-Za-z]/|/[A-Za-z]|\.csv|\bD\d+\b|->|\s--", message),
                    f"{label}: and the card gets a plain sentence, no path, file name or decision id: {message!r}",
                )
                checks.equal(
                    ([name for name in _posts(portal) if name in write_calls], portal["rows"], portal["moved"]),
                    ([], [], []),
                    f"{label}: and nothing reached TCGplayer's write side",
                )
                receipts = [record for stamp, record in send_routes._receipts() if stamp != first]
                checks.equal(
                    [dict(r.get("copies") or {}) for r in receipts],
                    [{sku: n for sku, n in stamped.items() if n}],
                    f"{label}: and the receipt holds the copies the store stamped, not the file's count",
                )
                checks.equal(
                    {sku: _pushed_count(sku) for sku in skus},
                    before,
                    f"{label}: and `pushed` is back to what it was, so the earlier send's copy is not offered again",
                )
                checks.equal(Store().read().send_claims.live(), [], f"{label}: and the refused press holds no claim")


def check_file_ahead_names_send_dir(checks: Checks) -> None:
    """The file-ahead warning names the folder the file was WRITTEN to (D59, D26).

    With `--send-dir` (the screen's press) the import file is written to that folder, and the run's
    folder holds none. The old warning named the run's folder, so its "do not upload that file" pointed
    at a folder with no file in it. Read by what the line carries, as the case above it: a line that is
    not the `->` line, says `file` or an `import*.csv` name, and names the copy. Single and merged.
    """
    checks.note("")
    checks.note("FILE-AHEAD WARNING NAMES THE FOLDER THE FILE WAS WRITTEN TO — with --send-dir")
    from cli import __main__ as entry

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    key = master.position_key(3, 2)

    for path in ("single", "merged"):
        label = f"{path} send with --send-dir, copy sold after the file"
        with _case(checks, label), synced_home() as home:
            runs_sent = [seam_run(checks, cards)[0] for _ in range(1 if path == "single" else 2)]
            send_dir = home / "own-send-dir"
            send_dir.mkdir()
            file_at: List[Path] = []
            with _sale_after_write(file_at, lambda: capture_server.do_mark_sold(3, 2, {"cid": cid_at(3, 2)})), quiet() as said:
                code = entry.main(["emit", *[str(r.directory) for r in runs_sent], "--send-dir", str(send_dir)])
            text = said.getvalue()
            checks.ok(code == 0, f"{label}: the rest of the send goes ahead", f"exit {code}\n{text}")
            checks.equal(
                (bool(list(send_dir.glob("import*.csv"))), [list(r.directory.glob("import*.csv")) for r in runs_sent]),
                (True, [[]] * len(runs_sent)),
                f"{label}: fixture, the file is in the send folder and the run folders hold none",
            )
            loud = [
                line for line in text.splitlines()
                if "->" not in line and re.search(r"\bfile\b|import[\w-]*\.csv", line, re.IGNORECASE)
                and any(token in line for token in (key, ARTICUNO_SKU, "Articuno"))
            ]
            folders = (str(send_dir), str(send_dir.resolve()))
            checks.ok(
                bool(loud) and all(any(f in line for f in folders) for line in loud),
                f"{label}: THE WARNING NAMES THE FOLDER THE FILE IS IN",
                text,
            )
            checks.ok(
                not any(str(r.directory) in line for r in runs_sent for line in loud),
                f"{label}: and not a run folder that holds no file",
                text,
            )


CHECKS = (
    check_send_store_backed_runs,
    check_send_store_backed_follows_cards,
    check_send_skips_gone_card,
    check_send_skips_departed_copy,
    check_send_skips_copy_departed_after_file,
    check_send_refuses_file_ahead,
    check_file_ahead_names_send_dir,
    check_send_press,
    check_refused_send_says_the_next_step,
)
