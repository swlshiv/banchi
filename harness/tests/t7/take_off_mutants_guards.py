"""T7 group: the take-off's guard, outstanding and undo checks, proved against mutants of the code they guard.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them. The take-off mutants are in three files of about equal run
time, so three draft runners share them. `run_mutants` in `take_off_mutants.py` runs each list.
"""

from __future__ import annotations

from harness.tests import Checks
from harness.tests.t7.take_off import check_master_take_off
from harness.tests.t7.take_off_mutants import run_mutants


def check_master_take_off_guard_mutants(checks: Checks) -> None:
    """The guard, outstanding and undo mutants of the take-off."""
    mutants = (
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
            "undo: the copy's pushed lowered at undo time", "            card.retire_reason = None\n        else:",
            "            card.retire_reason = None\n"
            "            listing = snapshot.inventory.listings.get(card.sku)\n"
            "            if listing is not None:\n"
            "                listing.bump(master.PUSHED, -1)\n"
            "        else:",
            check_master_take_off, "AN UNDO LOWERS NOTHING: THE COUNTS STAY (3, 3)",
        ),
    )
    run_mutants(checks, "GUARDS AND UNDO", mutants)


CHECKS = (
    check_master_take_off_guard_mutants,
)
