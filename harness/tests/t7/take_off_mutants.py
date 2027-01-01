"""T7 group: the take-off's size and settle checks, proved against mutants of the code they guard.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them. The take-off mutants are in three files of about equal run
time, so three draft runners share them. `run_mutants` in `take_off_mutants.py` runs each list.
"""

from __future__ import annotations

import time
from harness import t7_run_support
from harness.tests import Checks
from server import capture_server, send_routes
from harness.tests.t7.common import hermetic
from harness.tests.t7.send_markdown import _mutant
from harness.tests.t7.take_off import check_master_take_off


def run_mutants(checks: Checks, title: str, mutants: tuple) -> None:
    """Each mutant of the take-off's real code is caught by the case that names it.

    A mutant is ONE literal change to a real function's source (`_mutant`), run for one pass of its
    target check on a sub-`Checks`. The pass must print a FAIL line that carries the named case's
    label. Nothing is written to a file. The outer `min` in the size is NOT a mutant here: it never
    binds, because the copies on hand and the copies sold are never negative, so the size is the
    same without it.
    """
    checks.note("")
    checks.note(f"MASTER-SET TAKE-OFF MUTANTS, {title} — one change to the real code, and the named case goes red")
    for number, (name, anchor, replacement, target, label) in enumerate(mutants, start=1):
        began = time.perf_counter()
        sub = Checks()
        module, function = send_routes, "_master_take_off"
        if "record.get" in anchor:
            function = "_outstanding_takes"
        elif "listing.unpush" in anchor:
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


def check_master_take_off_mutants(checks: Checks) -> None:
    """The size and settle mutants of the take-off."""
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
            "settle: the take-off is taken off pushed twice", "listing.unpush(n, None)",
            "listing.unpush(2 * n, None)", check_master_take_off,
            "the live check settles the take-off, undo or no undo",
        ),
    )
    run_mutants(checks, "SIZE AND SETTLE", mutants)


CHECKS = (
    check_master_take_off_mutants,
)
