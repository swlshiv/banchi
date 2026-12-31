"""T7 group: the take-off's failure, posting and owed-list checks, proved against mutants of the code they guard.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them. The take-off mutants are in three files of about equal run
time, so three draft runners share them. `run_mutants` in `take_off_mutants.py` runs each list.
"""

from __future__ import annotations

from harness.tests import Checks
from harness.tests.t7.take_off import check_master_owed, check_master_take_off
from harness.tests.t7.take_off_mutants import run_mutants


def check_master_take_off_posting_mutants(checks: Checks) -> None:
    """The press failure, owed list, posting and already-sent mutants of the take-off."""
    mutants = (
        (
            "press failure: the retirement is cleared",
            "        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)\n",
            "        with Store().write() as snapshot:\n"
            "            snapshot.inventory.cards[master.position_key(box, index)].state = master.IDENTIFIED\n"
            "        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)\n",
            check_master_take_off, "UNTOUCHED",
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
    run_mutants(checks, "POSTING AND FAILURE", mutants)


CHECKS = (
    check_master_take_off_posting_mutants,
)
