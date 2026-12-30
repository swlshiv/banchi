"""T7 group: the take-off checks, proved against mutants of the code they guard.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import time
from harness import t7_run_support
from harness.tests import Checks
from server import capture_server, send_routes
from harness.tests.t7.common import hermetic
from harness.tests.t7.send_markdown import _mutant
from harness.tests.t7.take_off import check_master_owed, check_master_take_off


def check_master_take_off_mutants(checks: Checks) -> None:
    """Each mutant of the take-off's real code is caught by the case that names it.

    A mutant is ONE literal change to a real function's source (`_mutant`), run for one pass of its
    target check on a sub-`Checks`. The pass must print a FAIL line that carries the named case's
    label. Nothing is written to a file. The outer `min` in the size is NOT a mutant here: it never
    binds, because the copies on hand and the copies sold are never negative, so the size is the
    same without it.
    """
    checks.note("")
    checks.note("MASTER-SET TAKE-OFF MUTANTS — one change to the real code, and the named case goes red")
    mutants = (
        (
            "size: the sold term dropped", "size = min(held, held - on_hand - cmd_emit._sold_since(inventory, sku, as_of))",
            "size = min(held, held - on_hand)", check_master_take_off, "SOLD AFTER THE LIVE READ",
        ),
        (
            "size: the on-hand term dropped", "held - on_hand - cmd_emit._sold_since",
            "held - cmd_emit._sold_since", check_master_take_off, "THE PORTAL RECEIVED ONE ROW",
        ),
        (
            "size: the live read off by one", "min(held, held - on_hand",
            "min(held, held + 1 - on_hand", check_master_take_off, "THE PORTAL RECEIVED ONE ROW",
        ),
        (
            "guard: the one-outstanding check removed", "if sku in _outstanding_takes():", "if False:",
            check_master_take_off, "A SECOND PRESS WHILE ONE IS OUTSTANDING",
        ),
        (
            "guard: the one-outstanding check removed, two presses race", "if sku in _outstanding_takes():",
            "if False:", check_master_take_off, "TWO SINGLE PRESSES RACE ON ONE SKU",
        ),
        (
            "outstanding: an unknown push stops being outstanding", "if record.get(\"failure\") or record.get(\"taken_back_at\"):",
            "if record.get(\"failure\") or record.get(\"taken_back_at\") or record.get(\"unknown\"):",
            check_master_take_off, "THE TAKE-OFF STAYS OUTSTANDING",
        ),
        (
            "press failure: the retirement is cleared",
            "        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)\n",
            "        with Store().write() as snapshot:\n"
            "            snapshot.inventory.cards[master.position_key(box, index)].state = master.IDENTIFIED\n"
            "        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)\n",
            check_master_take_off, "UNTOUCHED",
        ),
        (
            "settle: the take-off is taken off pushed twice", "listing.bump(master.PUSHED, -n)",
            "listing.bump(master.PUSHED, -2 * n)", check_master_take_off,
            "the live check settles the take-off, undo or no undo",
        ),
        (
            "undo: the copy's pushed lowered at undo time", "            card.retire_reason = None\n        else:",
            "            card.retire_reason = None\n"
            "            listing = snapshot.inventory.listings.get(card.sku)\n"
            "            if listing is not None:\n"
            "                listing.bump(master.PUSHED, -1)\n"
            "        else:",
            check_master_take_off, "AN UNDO LOWERS NOTHING: THE COUNTS STAY (3, 3)",
        ),
        (
            "owed: the outstanding set read again for each card",
            "outstanding = _outstanding_takes(receipts) if outstanding is None else outstanding",
            "outstanding = _outstanding_takes(receipts)", check_master_owed,
            "THE OUTSTANDING SET IS READ ONCE PER LIST",
        ),
        (
            "posting: the take-off records no price", "            writable.postings.record(\n",
            "            (lambda **_: None)(\n", check_master_take_off, "THE TAKE-OFF IS A POSTING",
        ),
        (
            "posting: recorded after the push, not at the file",
            "        with Store().write() as writable:\n"
            "            # AIMED AGAIN: the live read takes long enough for the position to come to hold another card.\n"
            "            writable.inventory.aimed_card(box, index, card.cid)\n"
            "            writable.postings.record(\n"
            "                sku=sku, price=written_price, source=postings.TAKE_OFF, run=stamp, replaced=written_price\n"
            "            )\n"
            "            # A new store gets its file here. A lost one gets none, so it stays refused elsewhere.\n"
            "            cmd_prices.start_new_store_prices_file()\n"
            "    except Exception:\n"
            "        shutil.rmtree(directory, ignore_errors=True)\n"
            "        raise\n"
            "    try:\n"
            "        answer = _push_and_publish(directory, record, \"\")\n",
            "        with Store().write() as writable:\n"
            "            # AIMED AGAIN: the live read takes long enough for the position to come to hold another card.\n"
            "            writable.inventory.aimed_card(box, index, card.cid)\n"
            "            cmd_prices.start_new_store_prices_file()\n"
            "    except Exception:\n"
            "        shutil.rmtree(directory, ignore_errors=True)\n"
            "        raise\n"
            "    try:\n"
            "        answer = _push_and_publish(directory, record, \"\")\n"
            "        with Store().write() as writable:\n"
            "            writable.postings.record(\n"
            "                sku=sku, price=written_price, source=postings.TAKE_OFF, run=stamp, replaced=written_price\n"
            "            )\n",
            check_master_take_off, "A FAILED PUSH KEEPS ITS POSTING",
        ),
        (
            "already sent: the take-off says the copies are back on the list",
            "so nothing was sent; {_back(record)}.", "so nothing was sent; the copies are back on the list.",
            check_master_take_off, "THE ALREADY-SENT TAKE-OFF SAYS THE RETIREMENT STANDS",
        ),
    )
    for number, (name, anchor, replacement, target, label) in enumerate(mutants, start=1):
        began = time.perf_counter()
        sub = Checks()
        module, function = send_routes, "_master_take_off"
        if "record.get" in anchor:
            function = "_outstanding_takes"
        elif "listing.bump" in anchor:
            function = "_lower_takes"
        elif "card.retire_reason = None" in anchor:
            module, function = capture_server, "do_retire"
        elif "outstanding = _outstanding_takes(receipts)" in anchor:
            function = "_master_state"
        elif "so nothing was sent" in anchor:
            function = "_push_and_publish"
        with _mutant(module, function, anchor, replacement), hermetic():
            target(sub)
        fails = [line for line in sub.lines if line.startswith("  FAIL")]
        caught = any(label in line for line in fails)
        checks.ok(
            caught,
            f"MUTANT {name}: {target.__name__} goes red on {label!r}",
            "" if caught else "survived, or failed on something else: " + " | ".join(fails)[:900],
        )
        t7_run_support.progress(
            f"T7 mutant {number}/{len(mutants)} {time.perf_counter() - began:.2f}s {name}"
        )


CHECKS = (
    check_master_take_off_mutants,
)
