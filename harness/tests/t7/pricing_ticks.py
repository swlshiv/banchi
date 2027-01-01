"""T7 group: the owner's kept ticks on `#/pricing`, saved on the server by `POST /pricing/ticks`.

Protects: a tick pressed on a suggestion is kept beside the price file, so a reload reads it back;
an untick is kept too, so a reload does not re-tick it; a kept tick holds only while its suggestion
stays within the send's own drift (`sendguard.drift_allowed`), and a Live row holds none; a bad press
refuses by name and writes nothing; a send that goes out forgets the ticks of the SKUs it priced,
while a refused send and a download keep them.
Governs: D107 (a suggestion the owner ticks is sent on his word, reopened for suggestions),
D168 (a typed price clears by press, which a tick is not).

EVERY CASE GOES THROUGH THE REAL SURFACE. A press is a `POST /pricing/ticks` on a running capture
server, a read is a `GET /pipeline/pricing`, and a send is `send_routes.do_send`. None of the new
Python names is called here, so a checkout that lacks them fails on the wire's answer and never on a
missing name: on a checkout without the feature the press answers 404, and each case then names the
outcome it expected.

THE ON-DISK FILE is `inventory/pricing-ticks.json`, named here as the owner's store names it. A case
reads it only to say what a send or a drop left behind, never to build a state.
"""

from __future__ import annotations

import io
import json
import sys
from contextlib import contextmanager, redirect_stderr
from pathlib import Path
from unittest import mock

if __name__ == "__main__":
    # Run by path from a checkout: the repo root goes first, so `harness` and `server` import from it.
    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from harness.tests import Checks
from harness.tests.home import isolated_home, run_folder
from harness.tests.t7.common import (  # noqa: E402
    ARTICUNO_SKU,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    QuietHandler,
    _spawn_server,
    request,
    seam_run,
)
from harness.tests.t7.one_list_wire import (  # noqa: E402
    WORKLIST_CARDS,
    _day,
    _market_reading,
    _noon,
    _one_copy_live,
    _outcome,
    _past_cap_row,
    _postings,
    _past_cap_world,
    _rows,
    _seed_send_suggestions,
    _set_listing,
    _typed,
    _write_live,
)
from harness.tests.t7.send_markdown import _case, _live_export_priced, _seed_sync, send_portal  # noqa: E402
from pipeline import corpus  # noqa: E402
from server import capture_server, pipeline_routes, send_routes  # noqa: E402
from server.pipeline_routes import PipelineRefusal  # noqa: E402
from store import files  # noqa: E402

NAME = "T7 pricing ticks"

TICKS_FILE = "pricing-ticks.json"
PRICING_PATH = "/pipeline/pricing"
TICKS_PATH = "/pricing/ticks"

# The group a press names: the group the row sat in when it was pressed. A tick holds only in that group.
SUGGESTED = "suggested"
NEEDS_YOU = "needs_you"


@contextmanager
def _served():
    """The real capture server on a free port, for one check. A press goes through its POST dispatch."""
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    thread = _spawn_server(httpd)
    try:
        yield httpd.server_address[1]
    finally:
        httpd.shutdown()
        thread.join()


def _json(raw: bytes):
    try:
        return json.loads(raw)
    except ValueError:
        return {}


def _post(port, payload) -> tuple:
    """`POST /pricing/ticks` with `payload` as sent. Returns `(status, answer)`."""
    status, raw, _ = request(port, "POST", TICKS_PATH, payload=payload)
    return status, _json(raw)


def _press(port, ticks=None, drop=None) -> tuple:
    return _post(port, {"ticks": ticks or {}, "drop": drop or []})


def _refusal(answer) -> str:
    """The code a refusal names: the wire answers `{"error": {"code", "message"}}`."""
    if not isinstance(answer, dict):
        return "<no answer>"
    error = answer.get("error")
    if isinstance(error, dict):
        return str(error.get("code", "<no code>"))
    return "<no code>"


def _wire_rows(port) -> dict:
    """`GET /pipeline/pricing`'s live rows, keyed by SKU: the screen's own read, after a reload."""
    status, raw, _ = request(port, "GET", PRICING_PATH)
    if status != 200:
        return {"<status>": {"answered": status}}
    return {row["sku"]: row for row in _json(raw).get("live") or []}


def _wire_unticked(port):
    """`GET /pipeline/pricing`'s `unticked`: every SKU with a kept untick, one with no live row too."""
    status, raw, _ = request(port, "GET", PRICING_PATH)
    return _json(raw).get("unticked", "<absent>") if status == 200 else status


def _wire_row(port, sku) -> dict:
    return _wire_rows(port).get(sku) or {}


def _wire_price(port, sku):
    return _wire_row(port, sku).get("price", "<no price>")


def _ticked(port, sku):
    """The row's `ticked`: True or False where a kept tick holds, None where none does. Absent from the
    wire it reads `<absent>`, and a row that is not on the wire at all reads `<no row>`."""
    row = _wire_row(port, sku)
    if not row:
        return "<no row>"
    return row.get("ticked", "<absent>")


def _ticks_file() -> Path:
    return files.inventory_dir() / TICKS_FILE


def _kept_on_disk():
    """The SKU -> `{price, on}` the file holds, `{}` when there is no file, and None when it does not parse."""
    target = _ticks_file()
    if not target.is_file():
        return {}
    try:
        return json.loads(target.read_text("utf-8")).get("ticks", {})
    except (ValueError, AttributeError):
        return None


def _only_live_export(quantities: dict, prices: dict) -> None:
    """Replaces every fetched live export with one priced export. The worklist reads the newest file by
    name, and a send's own fetch of the portal's live list is newer than any stamp a case would pick."""
    folder = files.inventory_dir() / pipeline_routes.LIVE_DIR
    for old in folder.glob(f"{pipeline_routes.LIVE_PREFIX}*.csv"):
        old.unlink()
    _write_live("20260201-000000", _live_export_priced(quantities, prices))


def _world(checks: Checks, *, with_run: bool) -> None:
    """The live listings the tick cases read.

    Dunsparce suggests 2.20: unsold 60 days, asking 2.50, a market of 2.20, so the suggestion is inside
    the cap and reads group `suggested`. Dunsparce's reverse is asking 3.00 against a market of 2.06, a
    move past the cap, so its suggestion reads group `needs_you`. Articuno is live at market, so its row
    is a Live row, and a Live row holds no tick. `with_run` also writes a run on disk, which moves the
    worklist onto its other branch.
    """
    if with_run:
        _seed_sync()
        seam_run(checks, WORKLIST_CARDS)
    _write_live(
        "20260201-000000",
        _live_export_priced(
            {DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            {DUNSPARCE_SKU: "2.50", DUNSPARCE_REVERSE_SKU: "3.00", ARTICUNO_SKU: "25.00"},
        ),
    )
    _set_listing(DUNSPARCE_SKU, first_seen_live=_noon(_day(60)))
    _market_reading(DUNSPARCE_SKU, "2.20", "2.40")
    _set_listing(DUNSPARCE_REVERSE_SKU, first_seen_live=_noon(_day(60)))
    _market_reading(DUNSPARCE_REVERSE_SKU, "2.06", "2.40")
    _set_listing(ARTICUNO_SKU, first_seen_live=_noon(_day(5)))
    _market_reading(ARTICUNO_SKU, "25.00", "25.50")


def check_ticks_are_kept_and_read_back(checks: Checks) -> None:
    """A press is kept beside the price file and read back on a reload. A tick is `on` true, an untick is
    `on` false, and the untick is kept too, so a reload does not re-tick the row."""
    checks.note("")
    checks.note("TICKS, KEPT — a press is written beside the price file, and a reload reads it back")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "ticks: round trip"):
            checks.equal(_wire_price(port, DUNSPARCE_SKU), "2.20",
                         "control: the suggestion the press is made against is 2.20")
            status, answer = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": True, "group": SUGGESTED}})
            checks.equal(status, 200, "POST /pricing/ticks keeps a tick: it answers 200")
            checks.equal(answer.get("ticked"), {DUNSPARCE_SKU: True},
                         "the answer holds the tick of the card sent, and of no other, so no worklist read is owed")
            checks.equal(_kept_on_disk(), {DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": True, "group": SUGGESTED}},
                         "the kept tick is written to inventory/pricing-ticks.json as its price, asking price and on")
            checks.equal(_ticked(port, DUNSPARCE_SKU), True,
                         "a reload reads the kept tick back: the Suggested row is ticked")
        with _case(checks, "ticks: untick kept"):
            status, answer = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "on": False, "group": SUGGESTED}})
            checks.equal(status, 200, "POST /pricing/ticks keeps an untick: it answers 200")
            checks.equal(answer.get("ticked"), {DUNSPARCE_SKU: False}, "the answer holds the untick")
            checks.equal(_kept_on_disk(), {DUNSPARCE_SKU: {"price": "2.20", "on": False, "group": SUGGESTED}},
                         "the untick is kept as on false, not dropped as no tick")
            checks.equal(_ticked(port, DUNSPARCE_SKU), False,
                         "a reload reads the untick back: the row reads unticked, and it holds")
            checks.equal(_wire_unticked(port), [DUNSPARCE_SKU],
                         "the worklist serves the untick in `unticked`, which a new copy with no live row needs")
            _press(port, drop=[DUNSPARCE_SKU])
            checks.equal(_wire_unticked(port), [], "a dropped untick leaves `unticked` empty")


def check_ticks_drop_removes_and_empty_file_goes(checks: Checks) -> None:
    """A drop forgets the SKU's kept tick and leaves the others, and the file goes once no tick is left."""
    checks.note("")
    checks.note("TICKS, DROPPED — a drop forgets one SKU, and the file goes when none is left")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "ticks: drop"):
            status, _ = _press(port, {
                DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": True, "group": SUGGESTED},
                DUNSPARCE_REVERSE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": NEEDS_YOU},
            })
            checks.equal(status, 200, "precondition: two ticks are kept, so the press answers 200")
            checks.ok(_ticks_file().is_file(), "precondition: the kept ticks are a file on disk before any drop")
            status, answer = _press(port, drop=[DUNSPARCE_REVERSE_SKU])
            checks.equal(status, 200, "a drop answers 200")
            checks.equal(answer.get("ticked"), {DUNSPARCE_REVERSE_SKU: None},
                         "the answer says the dropped card holds no tick, and says nothing of the card not sent")
            checks.equal(_kept_on_disk(), {DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": True, "group": SUGGESTED}},
                         "the drop forgets its SKU and keeps the other tick on disk")
            checks.equal(_ticked(port, DUNSPARCE_REVERSE_SKU), None,
                         "the dropped SKU reads None on a reload: no kept tick holds")
        with _case(checks, "ticks: file goes when empty"):
            status, _ = _press(port, drop=[DUNSPARCE_SKU])
            checks.equal(status, 200, "a drop of the last tick answers 200")
            checks.ok(not _ticks_file().exists(),
                      "the tick file is deleted once no tick is left, rather than kept as an empty file")


def check_ticks_corrupt_file_reads_as_none(checks: Checks) -> None:
    """A tick file that does not parse reads as no ticks, and a press over it is kept and read back."""
    checks.note("")
    checks.note("TICKS, CORRUPT FILE — a file that will not parse is no ticks, and the next press is kept")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "ticks: corrupt file"):
            _ticks_file().parent.mkdir(parents=True, exist_ok=True)
            _ticks_file().write_text("{not json", "utf-8")
            checks.equal(_ticked(port, DUNSPARCE_SKU), None,
                         "a tick file that will not parse reads as no ticks: the Suggested row reads None")
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": True, "group": SUGGESTED}})
            checks.equal(status, 200, "a press over a corrupt file is kept: it answers 200")
            checks.equal(_ticked(port, DUNSPARCE_SKU), True,
                         "and the press reads back ticked, the corrupt file replaced by a good one")


def check_ticks_refuse_a_bad_press(checks: Checks) -> None:
    """A press with a SKU that is not numeric, a price of zero or junk, an `on` that is not a boolean, or a
    drop list that is not SKUs refuses `ticks_invalid`, and writes no tick file."""
    checks.note("")
    checks.note("TICKS, REFUSED — a bad press is refused by name, and nothing is written")
    bad = (
        ("a SKU that is not numeric", {"ticks": {"ABC": {"price": "2.20", "on": True, "group": SUGGESTED}}, "drop": []}),
        ("a price of zero", {"ticks": {DUNSPARCE_SKU: {"price": "0", "on": True, "group": SUGGESTED}}, "drop": []}),
        ("a price that is junk", {"ticks": {DUNSPARCE_SKU: {"price": "junk", "on": True, "group": SUGGESTED}}, "drop": []}),
        ("an empty price", {"ticks": {DUNSPARCE_SKU: {"price": "", "on": True, "group": SUGGESTED}}, "drop": []}),
        ("an on that is a word", {"ticks": {DUNSPARCE_SKU: {"price": "2.20", "on": "yes", "group": SUGGESTED}}, "drop": []}),
        ("an on that is a number", {"ticks": {DUNSPARCE_SKU: {"price": "2.20", "on": 1, "group": SUGGESTED}}, "drop": []}),
        ("no group", {"ticks": {DUNSPARCE_SKU: {"price": "2.20", "on": True}}, "drop": []}),
        ("a group that is at_rule, which holds no suggestion", {"ticks": {DUNSPARCE_SKU: {"price": "2.20", "on": True, "group": "at_rule"}}, "drop": []}),
        ("a drop that names a SKU that is not numeric", {"ticks": {}, "drop": ["ABC"]}),
        ("ticks that are a list, not a map", {"ticks": [], "drop": []}),
    )
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "ticks: refusals"):
            checks.equal(_wire_price(port, DUNSPARCE_SKU), "2.20",
                         "control: the suggestion the press names is 2.20")
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "on": True, "group": SUGGESTED}})
            checks.equal(status, 200, "precondition: a good tick is kept first, so there is a kept tick to protect")
            for label, payload in bad:
                status, answer = _post(port, payload)
                checks.equal((status, _refusal(answer)), (400, "ticks_invalid"),
                             f"a press with {label} is refused 400 ticks_invalid")
            checks.equal(_kept_on_disk(), {DUNSPARCE_SKU: {"price": "2.20", "on": True, "group": SUGGESTED}},
                         "and a refused press leaves the kept tick on disk exactly as it was")


def check_ticks_empty_press_and_drop_cap(checks: Checks) -> None:
    """The empty press is answered 200 and keeps nothing. A drop of exactly the cap is answered 200, and one
    SKU past the cap is refused `ticks_invalid`."""
    checks.note("")
    checks.note("TICKS, EMPTY AND FULL — the empty press keeps nothing, and the drop cap is exact")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "ticks: empty press"):
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "on": True, "group": SUGGESTED}})
            checks.equal(status, 200, "precondition: a tick is kept first, so there is one to leave alone")
            status, _ = _post(port, {})
            checks.equal(status, 200, "an empty press, with no ticks and no drop, answers 200")
            checks.equal(_kept_on_disk(), {DUNSPARCE_SKU: {"price": "2.20", "on": True, "group": SUGGESTED}},
                         "and leaves the kept tick on disk as it was")
        with _case(checks, "ticks: drop cap"):
            at_cap = [str(number) for number in range(1, pipeline_routes.MAX_CLEAR_SKUS + 1)]
            status, _ = _post(port, {"ticks": {}, "drop": at_cap})
            checks.equal(status, 200, f"a drop of exactly {pipeline_routes.MAX_CLEAR_SKUS} SKUs answers 200")
            status, answer = _post(port, {"ticks": {}, "drop": at_cap + [str(pipeline_routes.MAX_CLEAR_SKUS + 1)]})
            checks.equal((status, _refusal(answer)), (400, "ticks_invalid"),
                         f"one SKU past the cap of {pipeline_routes.MAX_CLEAR_SKUS} is refused 400 ticks_invalid")


def check_worklist_holds_a_tick_by_drift_and_kind(checks: Checks) -> None:
    """On a reload, a tick 4c off the suggestion holds, a tick 20c off does not, an untick holds, and a Live
    row holds no tick. A tick also lapses when the asking price it was pressed against has moved past the drift,
    and an untick still holds there. This runs on both branches of the worklist: with no run on disk, and with one."""
    for with_run in (False, True):
        where = "with a run on disk" if with_run else "with no run on disk"
        checks.note("")
        checks.note(f"WORKLIST, TICKS HELD — the tick holds within the send's drift, {where}")
        with run_folder() as run, isolated_home(run), _served() as port:
            _world(checks, with_run=with_run)
            with _case(checks, f"worklist holds: {where}"):
                checks.equal(_wire_row(port, DUNSPARCE_SKU).get("source"), "Suggested",
                             f"control ({where}): Dunsparce's row is a Suggested row")
                _press(port, {DUNSPARCE_SKU: {"price": "2.16", "asking": "2.50", "on": True, "group": SUGGESTED}})
                checks.equal(_ticked(port, DUNSPARCE_SKU), True,
                             f"a tick 4c off the 2.20 suggestion holds ({where})")
                _press(port, {DUNSPARCE_SKU: {"price": "2.00", "asking": "2.50", "on": True, "group": SUGGESTED}})
                checks.equal(_ticked(port, DUNSPARCE_SKU), None,
                             f"a tick 20c off the 2.20 suggestion does not hold, and reads None ({where})")
                _press(port, {DUNSPARCE_SKU: {"price": "2.20", "asking": "2.50", "on": False, "group": SUGGESTED}})
                checks.equal(_ticked(port, DUNSPARCE_SKU), False,
                             f"an untick at the 2.20 suggestion holds, and reads False ({where})")
                # A Live row is at_rule, which the route refuses as a group. The press names the group it would
                # hold in, so the store keeps a tick the reader must still refuse to show on a Live row.
                _press(port, {ARTICUNO_SKU: {"price": "25.00", "asking": "25.00", "on": True, "group": SUGGESTED}})
                checks.equal(_wire_row(port, ARTICUNO_SKU).get("source"), "Live",
                             f"control ({where}): Articuno's row is a Live row")
                checks.equal(_ticked(port, ARTICUNO_SKU), None,
                             f"a Live row holds no tick, even on the price the press named ({where})")

                # THE ASKING PRICE HE TICKED AGAINST. The reverse's suggestion stays 2.06 in Needs you while he raises
                # its price by hand on TCGplayer, so the tick would now cut a price he has never seen it against.
                press = {"price": "2.06", "asking": "3.00", "group": NEEDS_YOU}
                _press(port, {DUNSPARCE_REVERSE_SKU: {**press, "on": True}})
                _reverse_asks("20260202-000000", "3.02")
                checks.equal(_ticked(port, DUNSPARCE_REVERSE_SKU), True,
                             f"a tick holds while the asking price has moved 2c ({where})")
                _reverse_asks("20260203-000000", "6.00")
                checks.equal((_wire_row(port, DUNSPARCE_REVERSE_SKU).get("group"), _wire_price(port, DUNSPARCE_REVERSE_SKU)),
                             (NEEDS_YOU, "2.06"), f"control ({where}): the group and the suggestion are as they were")
                checks.equal(_ticked(port, DUNSPARCE_REVERSE_SKU), None,
                             f"a tick pressed against 3.00 does not hold over an asking price of 6.00 ({where})")
                _reverse_asks("20260204-000000", "3.00")
                _press(port, {DUNSPARCE_REVERSE_SKU: {**press, "on": False}})
                _reverse_asks("20260205-000000", "6.00")
                checks.equal(_ticked(port, DUNSPARCE_REVERSE_SKU), False,
                             f"an untick keeps holding when the asking price moves ({where})")


def _reverse_asks(stamp: str, asking: str) -> None:
    """A newer live export in which only the reverse's asking price differs from `_world`'s. The stamp is new, since
    the worklist caches its read by file name."""
    _write_live(
        stamp,
        _live_export_priced(
            {DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            {DUNSPARCE_SKU: "2.50", DUNSPARCE_REVERSE_SKU: asking, ARTICUNO_SKU: "25.00"},
        ),
    )


def check_reload_reads_each_group_its_tick(checks: Checks) -> None:
    """A reload reads a tick on a Needs you suggestion as True, and an untick on a Suggested row as False.
    The group each row sits in is read first, so a row in the wrong group cannot pass."""
    checks.note("")
    checks.note("WORKLIST, RELOAD — a tick on a Needs you suggestion reads True; an untick on Suggested reads False")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        with _case(checks, "reload: needs you and suggested"):
            checks.equal(_wire_row(port, DUNSPARCE_REVERSE_SKU).get("group"), "needs_you",
                         "control: the reverse, past the cap, is in Needs you")
            checks.equal(_wire_row(port, DUNSPARCE_SKU).get("group"), "suggested",
                         "control: Dunsparce's suggestion is in Suggested")
            status, _ = _press(port, {DUNSPARCE_REVERSE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": NEEDS_YOU}})
            checks.equal(status, 200, "a tick on the Needs you suggestion is kept: 200")
            checks.equal(_ticked(port, DUNSPARCE_REVERSE_SKU), True,
                         "a reload reads the Needs you tick as True, and the row stays in Needs you")
            checks.equal(_wire_row(port, DUNSPARCE_REVERSE_SKU).get("group"), "needs_you",
                         "and a ticked row is still in Needs you, not moved to Suggested")
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.20", "on": False, "group": SUGGESTED}})
            checks.equal(status, 200, "an untick on the Suggested row is kept: 200")
            checks.equal(_ticked(port, DUNSPARCE_SKU), False,
                         "a reload reads the Suggested untick as False, and it stays unticked")


SENT_PRICES = [
    {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"},
    {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"},
]
BOTH_TICKS = {
    DUNSPARCE_SKU: {"price": "2.06", "asking": "2.50", "on": True, "group": SUGGESTED},
    ARTICUNO_SKU: {"price": "24.00", "asking": "22.03", "on": True, "group": SUGGESTED},
}


def _send_world(checks: Checks, portal, port) -> Path:
    """Articuno is sent once and live at 22.03, Dunsparce is live at 2.50, and both carry a suggestion
    (`_seed_send_suggestions`: Dunsparce 2.06, Articuno 24.00). Both suggestions are ticked on the server. Returns
    the run."""
    run_dir = _one_copy_live(checks, portal)
    _seed_send_suggestions()
    _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "2.50", ARTICUNO_SKU: "22.03"})
    status, _ = _press(port, BOTH_TICKS)
    checks.equal(status, 200, "precondition: both suggestions are ticked, so the press answers 200")
    checks.equal((_ticked(port, DUNSPARCE_SKU), _ticked(port, ARTICUNO_SKU)), (True, True),
                 "precondition: both ticks read back ticked before any send")
    return run_dir


def check_send_keeps_ticks_when_refused_or_downloaded(checks: Checks) -> None:
    """A send TCGplayer never takes, and a download, keep the kept ticks of the SKUs they name."""
    checks.note("")
    checks.note("SEND, TICKS KEPT — a refused send and a download keep their SKUs' ticks")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: refused and download keep ticks"):
            _send_world(checks, portal, port)
            refused = _outcome(lambda: send_routes.do_send({
                "runs": [], "confirm": True,
                "prices": [{"sku": DUNSPARCE_SKU, "price": "1.50", "was": "2.50", "source": "suggested"}],
            }))
            checks.equal(refused, ("refused", "suggestion_changed"),
                         "a send that names a price the server does not rebuild is refused suggestion_changed")
            checks.equal(_kept_on_disk(), BOTH_TICKS, "a refused send keeps both ticks on disk")

            downloaded = _outcome(lambda: send_routes.do_send({
                "runs": [], "download": True, "prices": SENT_PRICES,
            }))
            checks.equal(downloaded[0], "answered", "a download of the same prices is answered")
            checks.equal(_kept_on_disk(), BOTH_TICKS, "a download keeps both ticks on disk")


def check_send_forgets_what_it_priced(checks: Checks) -> None:
    """A send that goes out forgets the kept ticks of the SKUs it priced, and leaves none behind."""
    checks.note("")
    checks.note("SEND, TICKS FORGOTTEN — a send that goes out forgets the ticks of the SKUs it priced")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: forgets ticks"):
            _send_world(checks, portal, port)
            sent = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": SENT_PRICES}))
            checks.equal(sent[0], "answered", "the send that goes out is answered")
            checks.equal(_kept_on_disk(), {},
                         "a send that goes out forgets the ticks of the SKUs it priced, and no tick is left")


def check_send_answers_when_forgetting_a_tick_raises(checks: Checks) -> None:
    """A send that goes out is answered even when forgetting its ticks raises an error the forget does not
    name (a RuntimeError, not a file or lock error). The error is logged by name, and no send fails for it."""
    checks.note("")
    checks.note("SEND, FORGET RAISES — an unexpected error in forgetting a tick never fails a send that went out")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: forgetting the ticks raises"):
            _send_world(checks, portal, port)
            log = io.StringIO()
            with mock.patch.object(send_routes.corpus, "change_ticks", side_effect=RuntimeError("the tick store broke")), redirect_stderr(log):
                sent = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": SENT_PRICES}), any_error=True)
            checks.equal(sent[0], "answered",
                         "a send that goes out is answered, though forgetting its ticks raised RuntimeError")
            checks.ok("forgetting the sent ticks: RuntimeError: the tick store broke" in log.getvalue(),
                      "the forget's failure is logged to the server log, named by its exception")


def _flip_dunsparce_to_needs_you() -> None:
    """Dunsparce's live price moves from 3.00 to 3.14, inside the drift a tick allows: the 2.30 suggestion is then 27%
    from the live price, past the 25% cap, so the row sits in Needs you. The export takes a newer stamp, since the worklist
    caches its read by file name."""
    _write_live(
        "20260202-000000",
        _live_export_priced(
            {DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            {DUNSPARCE_SKU: "3.14", DUNSPARCE_REVERSE_SKU: "3.00", ARTICUNO_SKU: "25.00"},
        ),
    )


def check_group_flip_does_not_carry_a_tick(checks: Checks) -> None:
    """A tick pressed on a Suggested row is kept for that group. When the row moves into Needs you at a price
    with its suggestion unchanged and its asking price within the drift of the press, the tick does not carry: it
    reads None, not True."""
    checks.note("")
    checks.note("WORKLIST, GROUP FLIP — a tick pressed in Suggested does not carry into Needs you")
    with run_folder() as run, isolated_home(run), _served() as port:
        _world(checks, with_run=False)
        # Asking 3.00 puts the 2.30 suggestion inside the cap and past the unsold premium (asking above market by 10%),
        # so the row is Suggested. The export is rewritten before any read, so the worklist sees this price.
        _write_live(
            "20260201-000000",
            _live_export_priced(
                {DUNSPARCE_SKU: 1, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
                {DUNSPARCE_SKU: "3.00", DUNSPARCE_REVERSE_SKU: "3.00", ARTICUNO_SKU: "25.00"},
            ),
        )
        _market_reading(DUNSPARCE_SKU, "2.30", "2.40")
        with _case(checks, "worklist: group flip"):
            checks.equal((_wire_row(port, DUNSPARCE_SKU).get("group"), _wire_price(port, DUNSPARCE_SKU)),
                         (SUGGESTED, "2.30"),
                         "control: Dunsparce's suggestion is 2.30 in Suggested before the press")
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.30", "asking": "3.00", "on": True, "group": SUGGESTED}})
            checks.equal(status, 200, "precondition: the tick on the 2.30 suggestion is kept in Suggested: 200")
            checks.equal(_ticked(port, DUNSPARCE_SKU), True,
                         "precondition: the tick reads ticked while the row is still in Suggested")
            _flip_dunsparce_to_needs_you()
            checks.equal((_wire_row(port, DUNSPARCE_SKU).get("group"), _wire_price(port, DUNSPARCE_SKU)),
                         (NEEDS_YOU, "2.30"),
                         "control: after the flip the row is in Needs you at 2.30")
            checks.equal(_ticked(port, DUNSPARCE_SKU), None,
                         "a tick pressed in Suggested reads None in Needs you, not True, though 3.00 and 3.14 are within the drift")


def check_send_ticked_flag_needs_a_kept_tick(checks: Checks) -> None:
    """A send's `ticked: true` on a Needs you past-cap row exempts it only where the server keeps a tick for
    that row. The client's flag alone is refused `suggestion_past_cap`; with the owner's tick kept in Needs you
    at the drawn figure, the same send goes."""
    checks.note("")
    checks.note("SEND, PAST THE CAP — a client's ticked:true goes only with the tick the server keeps")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: ticked true with no kept tick"):
            _past_cap_world(checks, portal)
            _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "3.00", ARTICUNO_SKU: "22.03"})
            checks.equal(_wire_row(port, DUNSPARCE_SKU).get("group"), NEEDS_YOU,
                         "control: Dunsparce, past the cap at 3.00, is in Needs you")
            outcome = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": [_past_cap_row(ticked=True)]}))
            checks.equal(outcome, ("refused", "suggestion_unticked"),
                         "a ticked:true past-cap row with no kept tick is refused for its tick")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: ticked true with the kept tick in Needs you"):
            _past_cap_world(checks, portal)
            _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "3.00", ARTICUNO_SKU: "22.03"})
            checks.equal(_wire_row(port, DUNSPARCE_SKU).get("group"), NEEDS_YOU,
                         "control: Dunsparce, past the cap at 3.00, is in Needs you")
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": NEEDS_YOU}})
            checks.equal(status, 200, "precondition: the tick is pressed in Needs you at the drawn 2.06: 200")
            checks.equal(_ticked(port, DUNSPARCE_SKU), True,
                         "precondition: the kept tick reads ticked in Needs you")
            outcome = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": [_past_cap_row(ticked=True)]}))
            checks.equal(outcome[0], "answered",
                         "with the server's tick kept, the ticked past-cap row is answered, not refused")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: ticked true, the asking price raised since the tick"):
            _past_cap_world(checks, portal)
            _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "3.00", ARTICUNO_SKU: "22.03"})
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.06", "asking": "3.00", "on": True, "group": NEEDS_YOU}})
            checks.equal(status, 200, "precondition: the tick is pressed against an asking price of 3.00: 200")
            # He raises the price by hand on TCGplayer, and the screen reads it, so the press names 6.00 as `was`.
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "6.00"})
            outcome = _outcome(lambda: send_routes.do_send(
                {"runs": [], "confirm": True, "prices": [_past_cap_row(was="6.00", ticked=True)]}))
            checks.equal(outcome, ("refused", "suggestion_unticked"),
                         "a tick pressed against 3.00 does not send 2.06 over a price he raised to 6.00")
            checks.equal(portal["rows"], [], "and no price goes to TCGplayer")

    # A ROW THE FIRST TAB STILL SHOWS TICKED, WITH NO TICK TO GO ON. Inside the cap the row sits in Needs you by the
    # value line, or in Suggested. A past-cap row (live at 3.00) is left out for its tick, never for the limit. `why` is what the refusal and the left-out row say:
    # the tick was taken off (`unticked`), or none is held at this price (`no_tick`). None is a row that goes.
    ticked = {"ticked": True}
    for label, value_line, group, then, flag, why in (
        ("a Needs you row unticked in a second tab", "2.00", NEEDS_YOU, "untick", ticked, "unticked"),
        ("a Needs you row whose tick the store dropped", "2.00", NEEDS_YOU, "drop", ticked, "unticked"),
        ("a Suggested row unticked in a second tab", None, SUGGESTED, "untick", {}, "unticked"),
        ("a Needs you row whose asking price moved since the tick", "2.00", NEEDS_YOU, "asking moved", ticked, "no_tick"),
        ("a Needs you row whose tick has no asking price", "2.00", NEEDS_YOU, "no asking", ticked, "no_tick"),
        ("a Needs you row over a ticks file that will not parse", "2.00", NEEDS_YOU, "unreadable", ticked, "no_tick"),
        ("a Needs you row that was never ticked", "2.00", NEEDS_YOU, "never", ticked, "no_tick"),
        ("control: a Needs you row whose tick the store keeps", "2.00", NEEDS_YOU, "keep", ticked, None),
        ("a past-cap row unticked in a second tab", None, NEEDS_YOU, "untick", ticked, "unticked"),
        ("control: a past-cap row whose tick the store keeps", None, NEEDS_YOU, "keep", ticked, None),
    ):
        asked = "3.00" if "past-cap" in label else "2.50"
        with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
            _seed_sync()
            with _case(checks, f"send: {label}"):
                run_dir = _one_copy_live(checks, portal)
                _seed_send_suggestions()
                _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: asked, ARTICUNO_SKU: "22.03"})
                portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: asked})
                if value_line is not None:
                    book = corpus.Corpus.read()
                    book.value_line = value_line
                    book.write()
                checks.equal(_wire_row(port, DUNSPARCE_SKU).get("group"), group,
                             f"control ({label}): the row is in {group}")
                kept = {"price": "2.06", "asking": asked, "on": True, "group": group}
                if then == "no asking":
                    del kept["asking"]
                if then != "never":
                    status, _ = _press(port, {DUNSPARCE_SKU: kept})
                    checks.equal(status, 200, f"precondition ({label}): the tick is pressed: 200")
                    checks.equal(_ticked(port, DUNSPARCE_SKU), None if then == "no asking" else True,
                                 f"precondition ({label}): the tick reads as held only with its asking price")
                was = asked
                if then == "drop":
                    _press(port, drop=[DUNSPARCE_SKU])
                elif then == "untick":
                    _press(port, {DUNSPARCE_SKU: {**kept, "on": False}})
                elif then == "unreadable":
                    _ticks_file().write_text("{not json", "utf-8")
                elif then == "asking moved":
                    # He raises the price by hand on TCGplayer, past the drift and inside the cap.
                    was = "2.65"
                    portal["live"] = _live_export_priced(
                        {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: was})
                row = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": was, "source": "suggested", **flag}
                code, refusal = _sent_or_refused([row])
                checks.equal(DUNSPARCE_SKU in _rows(portal), why is None,
                             f"{label}: its price {'reaches' if why is None else 'does not reach'} TCGplayer")
                if why is None:
                    continue
                said = (why == "unticked", why == "no_tick")
                checks.equal(code, "suggestion_unticked", f"{label}: a press left with nothing is refused")
                checks.equal(("was taken off" in str(refusal), "holds no tick" in str(refusal)), said,
                             f"{label}: the refusal says (taken off, no tick held)")
                checks.equal((getattr(refusal, "data", None) or {}).get("no_tick"), [DUNSPARCE_SKU] if said[1] else [],
                             f"{label}: the refusal names under no_tick the rows with no tick held")
                checks.equal((portal["rows"], _postings(DUNSPARCE_SKU), corpus.Corpus.read().answers.get(DUNSPARCE_SKU)),
                             ([], [], None), f"{label}: nothing is written and no price moves")

                # BESIDE A RUN WITH NOTHING LEFT TO SEND, so the press is left empty at the write and names the row.
                code, refusal = _sent_or_refused([row], runs=[run_dir.name])
                checks.equal((code != "answered", "had its tick taken off" in str(refusal), "holds no tick" in str(refusal)),
                             (True, *said), f"{label}: the refusal of an empty run press says (refused, taken off, no tick held)")
                checks.ok("the suggested price stayed out" in str(refusal), f"{label}: one card reads as one price", str(refusal))

                # AND BESIDE A CARD THAT GOES: the answer says why this one stayed out.
                code, answer = _sent_or_refused([row, {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03"}])
                left = answer.get("left_out") or [] if code == "answered" else []
                checks.equal((code, [(one["sku"], one.get("why")) for one in left]), ("answered", [(DUNSPARCE_SKU, why)]),
                             f"{label}: the send that goes names the row left out, and why")
                checks.equal((DUNSPARCE_SKU in _rows(portal), ARTICUNO_SKU in _rows(portal)), (False, True),
                             f"{label}: the other card goes and this one does not")


def check_send_refusal_after_a_lapsed_tick_names_the_card(checks: Checks) -> None:
    """A press that left a card out for its tick, and was then refused for another card, names the one left out under
    `left_out`. The next read unticks its box, and nothing else would say so."""
    checks.note("")
    checks.note("SEND, REFUSED AFTER A LAPSED TICK — the refusal of another card still names the one left out")
    dunsparce = {"sku": DUNSPARCE_SKU, "price": "2.06", "was": "2.50", "source": "suggested"}
    articuno = {"sku": ARTICUNO_SKU, "price": "24.00", "was": "22.03", "source": "suggested"}
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: past the cap beside a lapsed tick"):
            _past_cap_world(checks, portal)
            _seed_send_suggestions()
            _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "3.00", ARTICUNO_SKU: "22.03"})
            status, _ = _press(port, {ARTICUNO_SKU: {"price": "24.00", "asking": "22.03", "on": False, "group": SUGGESTED}})
            checks.equal(status, 200, "precondition: Articuno's untick is kept")
            code, refusal = _sent_or_refused([_past_cap_row(), articuno])
            checks.equal(code, "suggestion_past_cap", "control: Dunsparce, past the cap, refuses the press")
            left = (getattr(refusal, "data", None) or {}).get("left_out") or []
            checks.equal([(one["sku"], one.get("why")) for one in left], [(ARTICUNO_SKU, "unticked")],
                         "the cap's refusal names Articuno under left_out")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: a moved price beside a lapsed tick"):
            run_dir = _one_copy_live(checks, portal)
            _seed_send_suggestions()
            _only_live_export({DUNSPARCE_SKU: 1, ARTICUNO_SKU: 1}, {DUNSPARCE_SKU: "2.50", ARTICUNO_SKU: "22.03"})
            status, _ = _press(port, {DUNSPARCE_SKU: {"price": "2.06", "asking": "2.50", "on": False, "group": SUGGESTED}})
            checks.equal(status, 200, "precondition: Dunsparce's untick is kept")
            _typed(ARTICUNO_SKU, "30.00")
            moved = {"sku": ARTICUNO_SKU, "price": "30.00", "was": "25.99"}
            code, refusal = _sent_or_refused([moved, dunsparce], runs=[run_dir.name])
            checks.equal(code, "price_refused", "control: Articuno's price, moved at TCGplayer, refuses the press")
            left = (getattr(refusal, "data", None) or {}).get("left_out") or []
            checks.equal([(one["sku"], one.get("why")) for one in left], [(DUNSPARCE_SKU, "unticked")],
                         "the price refusal names Dunsparce under left_out")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: two lapsed ticks"):
            run_dir = _send_world(checks, portal, port)
            status, _ = _press(port, {sku: {**tick, "on": False} for sku, tick in BOTH_TICKS.items()})
            checks.equal(status, 200, "precondition: both unticks are kept")
            code, refusal = _sent_or_refused([dunsparce, articuno])
            said = str(refusal)
            checks.equal((code, "The ticks on " in said, " were taken off since you loaded this list." in said),
                         ("suggestion_unticked", True, True), "two cards: the refusal is worded for two ticks")
            # The first press's fetch rewrote the readings from the export, so the market is seeded again.
            _seed_send_suggestions()
            code, refusal = _sent_or_refused([dunsparce, articuno], runs=[run_dir.name])
            said = str(refusal)
            checks.ok(code != "answered" and "had their ticks taken off, so the suggested prices stayed out" in said,
                      "two cards: the refusal of an empty run press is worded for two", said)


def _sent_or_refused(prices: list, runs: tuple = ()) -> tuple:
    """`("answered", answer)`, or the refusal's code with the refusal itself, so a case reads its words and its data."""
    try:
        return "answered", send_routes.do_send({"runs": list(runs), "confirm": True, "prices": prices})
    except PipelineRefusal as caught:
        return caught.code, caught


def check_send_drops_a_tick_whose_suggestion_is_gone(checks: Checks) -> None:
    """A kept tick whose SKU has no suggestion reads None, and the send that goes out drops it with the rest.
    Articuno keeps a tick at 24.00, then its market falls to its asking price (22.03), so its row is Live and
    holds no suggestion. Dunsparce alone is sent."""
    checks.note("")
    checks.note("SEND, VANISHED SUGGESTION — a tick whose SKU lost its suggestion reads None, and the send drops it")
    with run_folder() as run, isolated_home(run), send_portal() as portal, _served() as port:
        _seed_sync()
        with _case(checks, "send: tick whose suggestion is gone"):
            _send_world(checks, portal, port)
            _market_reading(ARTICUNO_SKU, "22.03", "22.50")
            checks.equal(_wire_row(port, ARTICUNO_SKU).get("source"), "Live",
                         "control: Articuno's row is Live once its market is its asking price")
            checks.equal(_ticked(port, ARTICUNO_SKU), None,
                         "a kept tick whose SKU has no suggestion reads None")
            sent = _outcome(lambda: send_routes.do_send({"runs": [], "confirm": True, "prices": [SENT_PRICES[0]]}))
            checks.equal(sent[0], "answered", "control: the send of Dunsparce's suggestion alone is answered")
            checks.equal(_kept_on_disk(), {},
                         "the send drops Articuno's tick, whose suggestion is gone, and no tick is left on disk")


def check_ticks_say_when_another_writer_moved_them(checks: Checks) -> None:
    """A press that names the digest of the kept ticks its screen last read answers `moved` false, and true once
    another tab or device has written one since. This runs on both branches of the worklist, which carries the digest."""
    tick = {"price": "2.20", "asking": "2.50", "group": SUGGESTED}
    other = {"price": "2.06", "asking": "3.00", "group": NEEDS_YOU, "on": True}
    for with_run in (False, True):
        where = "with a run on disk" if with_run else "with no run on disk"
        checks.note("")
        checks.note(f"TICKS, MOVED — a press says when another writer changed the kept ticks, {where}")
        with run_folder() as run, isolated_home(run), _served() as port:
            _world(checks, with_run=with_run)
            with _case(checks, f"ticks moved: {where}"):
                def digest():
                    return _json(request(port, "GET", PRICING_PATH)[1]).get("ticks_revision")

                def press(seen, sku, row):
                    return _post(port, {"ticks": {sku: row}, "drop": [], "seen": seen})[1]

                loaded = digest()
                checks.ok(bool(loaded), f"the worklist answers ticks_revision ({where})", str(loaded))
                first = press(loaded, DUNSPARCE_SKU, {**tick, "on": True})
                checks.equal(first.get("moved"), False,
                             f"a press that names the worklist's digest, with no other writer, answers moved false ({where})")
                checks.equal(first.get("revision"), digest(),
                             f"and answers the digest the next worklist read carries ({where})")
                checks.equal(press(None, DUNSPARCE_REVERSE_SKU, other).get("moved"), False,
                             f"a press that names no digest answers moved false ({where})")
                stale = press(first.get("revision"), DUNSPARCE_SKU, {**tick, "on": False})
                checks.equal(stale.get("moved"), True,
                             f"after another writer's press, the screen's old digest answers moved true ({where})")
                checks.equal(press(stale.get("revision"), DUNSPARCE_SKU, {**tick, "on": True}).get("moved"), False,
                             f"and the digest that press answered is current again ({where})")


CHECKS = (
    check_ticks_say_when_another_writer_moved_them,
    check_group_flip_does_not_carry_a_tick,
    check_send_ticked_flag_needs_a_kept_tick,
    check_send_drops_a_tick_whose_suggestion_is_gone,
    check_send_refusal_after_a_lapsed_tick_names_the_card,
    check_ticks_are_kept_and_read_back,
    check_ticks_drop_removes_and_empty_file_goes,
    check_ticks_corrupt_file_reads_as_none,
    check_ticks_refuse_a_bad_press,
    check_ticks_empty_press_and_drop_cap,
    check_worklist_holds_a_tick_by_drift_and_kind,
    check_reload_reads_each_group_its_tick,
    check_send_keeps_ticks_when_refused_or_downloaded,
    check_send_forgets_what_it_priced,
    check_send_answers_when_forgetting_a_tick_raises,
)


def main() -> int:
    """Runs this group's checks alone, as the T7 runner runs them: each under `hermetic()`, with the network
    refused, and every temp path taken from one run folder."""
    from harness import t7_run_support
    from harness.tests.t7.common import hermetic

    checks = Checks()
    with run_folder() as run, isolated_home(run), t7_run_support.refused_network():
        for check in CHECKS:
            with hermetic():
                check(checks)
    result = checks.result("T7 pricing ticks: the owner's kept ticks on #/pricing")
    print(result.detail)
    return 0 if result.passed else 1


if __name__ == "__main__":
    sys.exit(main())
