"""T7 group: reprice ONE listed card — the owner's yes on one exact card and price, its receipt, and its undo.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). The one-card press is `POST /pipeline/send` with
`card: true`, no run and exactly one typed price (`send_routes._refuse_bad_card_press`). What this group pins:

  - A one-card press is answered at any size of move: the owner saw the price on the button, so no cap judges
    it. It goes to TCGplayer as one price-only row and posts as "emit-price", naming the price it replaced.
  - Its receipt says it is a card press and carries each price row as sent, `price_rows`: `{sku: {price, was}}`.
  - The undo is a second one-card press at the receipt's `was`, with the price now live as its own `was`. If
    TCGplayer moved the price since, it refuses `live_moved` and nothing is sent.
  - A card press that names a run, two prices, a kept suggestion, a live-copy move or a non-boolean `card`
    refuses `card_invalid`; one with no `confirm` refuses `confirm_required`. Nothing reaches TCGplayer.
"""

from __future__ import annotations

from harness.tests import Checks
from harness.tests.home import isolated_home, run_folder
from harness.tests.t7.common import ARTICUNO_SKU, DUNSPARCE_SKU
from harness.tests.t7.one_list_wire import _one_copy_live, _outcome, _postings, _rows
from harness.tests.t7.send_markdown import _case, _live_export_priced, _seed_sync, send_portal
from server import send_routes

NAME = "T7 reprice one card"


def _press(price: str, was: str, **fields) -> dict:
    return {"runs": [], "confirm": True, "card": True, "prices": [{"sku": ARTICUNO_SKU, "price": price, "was": was}], **fields}


def _live_at(portal, price: str) -> None:
    """TCGplayer now shows Articuno at `price` (one copy) and Dunsparce at 2.50."""
    portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: price, DUNSPARCE_SKU: "2.50"})
    portal["rows"].clear()


def check_one_card_press_receipt_and_undo(checks: Checks) -> None:
    """Articuno is live at 22.03. A card press to 40.00 (82% up, past the 25% cap) is answered, goes out as one
    price-only row, and its receipt holds `{price: 40.00, was: 22.03}`. The undo, read off that receipt, sends
    22.03 with 40.00 as its `was`, and TCGplayer then holds the old price again."""
    checks.note("")
    checks.note("REPRICE ONE CARD — a press, its receipt, and the undo")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "reprice one: press and undo"):
            _one_copy_live(checks, portal)
            first = _outcome(lambda: send_routes.do_send(_press("40.00", "22.03")), any_error=True)
            checks.equal(first[0], "answered", f"a card press past the cap is answered (got {first[1] if first[0] == 'refused' else ''})")
            if first[0] != "answered":
                return
            receipt = first[1]["send"]
            checks.equal(_rows(portal), {ARTICUNO_SKU: ("0", "40.00")}, "it goes out as one price-only row at the named price")
            checks.equal([(p["price"], p["replaced"], p["source"]) for p in _postings(ARTICUNO_SKU)][-1], ("40.00", "22.03", "emit-price"),
                         "and posts as emit-price, naming the 22.03 it replaced")
            checks.equal((receipt["card"], receipt["copies"], receipt["prices"]), (True, 0, 1), "the receipt is a card press: no copy, one price")
            checks.equal(receipt["price_rows"], {ARTICUNO_SKU: {"price": "40.00", "was": "22.03"}},
                         "and holds the price sent and the price it replaced")
            # THE UNDO: read the old price off the receipt, send it with the now-live price as `was`.
            back = receipt["price_rows"][ARTICUNO_SKU]
            _live_at(portal, back["price"])
            undo = _outcome(lambda: send_routes.do_send(_press(back["was"], back["price"])), any_error=True)
            checks.equal(undo[0], "answered", f"the undo is answered (got {undo[1] if undo[0] == 'refused' else ''})")
            checks.equal(_rows(portal), {ARTICUNO_SKU: ("0", "22.03")}, "and sends the old price back to TCGplayer")
            checks.equal([(p["price"], p["replaced"]) for p in _postings(ARTICUNO_SKU)][-1], ("22.03", "40.00"),
                         "and posts 22.03, replacing the 40.00")


def check_one_card_undo_refused_when_price_moved(checks: Checks) -> None:
    """After the press TCGplayer moves Articuno to 41.00. The undo names 40.00 as the live price, so it
    refuses `live_moved` and sends nothing."""
    checks.note("")
    checks.note("REPRICE ONE CARD — an undo over a price that moved under it is refused")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "reprice one: undo after the price moved"):
            _one_copy_live(checks, portal)
            send_routes.do_send(_press("40.00", "22.03"))
            _live_at(portal, "41.00")
            posted = len(_postings(ARTICUNO_SKU))
            undo = _outcome(lambda: send_routes.do_send(_press("22.03", "40.00")))
            checks.equal(undo, ("refused", "price_refused"), "an undo against a moved price is refused")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")
            checks.equal(len(_postings(ARTICUNO_SKU)), posted, "and no posting is written")


def check_one_card_press_shape_refused(checks: Checks) -> None:
    """A card press names exactly one typed price. Each other shape refuses `card_invalid` before anything is sent,
    and a press with no `confirm` refuses `confirm_required`."""
    checks.note("")
    checks.note("REPRICE ONE CARD — only the one-card shape is a card press")
    with run_folder() as run, isolated_home(run), send_portal() as portal:
        _seed_sync()
        with _case(checks, "reprice one: wrong shapes"):
            run_dir = _one_copy_live(checks, portal)
            two = [{"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03"}, {"sku": DUNSPARCE_SKU, "price": "2.00", "was": "2.50"}]
            cases = (
                ("a run beside the price", _press("24.00", "22.03", runs=[run_dir.name]), "card_invalid"),
                ("two prices", _press("24.00", "22.03", prices=two), "card_invalid"),
                ("a kept suggestion", _press("24.00", "22.03", prices=[{**two[0], "source": "suggested"}]), "card_invalid"),
                ("a live-copy move", _press("24.00", "22.03", moves=[{"sku": ARTICUNO_SKU, "price": "24.00", "copies": 1, "was": "22.03"}]), "card_invalid"),
                ("a download", _press("24.00", "22.03", download=True), "card_invalid"),
                ("card as the text true", _press("24.00", "22.03", card="true"), "card_invalid"),
                ("no confirm", {k: v for k, v in _press("24.00", "22.03").items() if k != "confirm"}, "confirm_required"),
            )
            for label, payload, code in cases:
                checks.equal(_outcome(lambda payload=payload: send_routes.do_send(payload)), ("refused", code), f"{label} refuses {code}")
            checks.equal(_rows(portal), {}, "and TCGplayer receives no row")


CHECKS = (
    check_one_card_press_receipt_and_undo,
    check_one_card_undo_refused_when_price_moved,
    check_one_card_press_shape_refused,
)


if __name__ == "__main__":
    # Run this group alone, or only the named checks: the exit code is the verdict.
    import sys

    from harness.tests import t7_store_and_seams

    picked = set(sys.argv[1:])
    unknown = sorted(picked - {check.__name__ for check in CHECKS})
    if unknown:
        print(f"not a check in this group: {', '.join(unknown)}")
        sys.exit(2)
    result = t7_store_and_seams.run(order=lambda _: [c for c in CHECKS if not picked or c.__name__ in picked])
    print(result.detail)
    sys.exit(0 if result.passed else 1)
