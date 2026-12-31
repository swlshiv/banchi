"""The one press that sends copies to TCGplayer and makes them live, and the checks around it.

THE OWNER'S RULINGS, 2026-09-23 AND 2026-09-24 (`D273`):

  - Banchi sends the listing file itself. "Download the file instead" stays as a second door.
  - ONE PRESS sends AND makes live. It amends D273 (the push and the publish are two presses).
  - Every send first reads what is live, by itself, and never doubles a quantity. When that
    read cannot run, the send REFUSES, says why, and the screen offers "Try again".
  - After the lag, the live check runs by itself: an open app when the wait ends, a closed app
    on its next visit to Pricing or Home. No server job runs unattended — this module has no
    timer, and `do_live_check` runs only when a request asks.
  - "Take them back" is offered ONLY AFTER a live check has run past the wait for that receipt
    (2026-09-24). Before that, the screen says when it will be safe. A DOWNLOADED file needs a
    SECOND check, one wait after the first (the orchestrator's call, round 3): its wait counts
    from when Banchi wrote the file, and the owner uploads it by hand at a time nobody knows.

WHAT ONE PRESS DOES, IN ORDER, AND WHERE EACH STEP STOPS (`do_send`):

  0. ONE PRESS AT A TIME in this server (`_press`): a second press while one runs is refused
     by name before it asks TCGplayer anything, so a dropped connection can never invite a
     second send while the first still runs.
  0b. PRICES FROM TODAY (`pipeline_routes.refresh_before_send`): when any run's export is from an
     earlier day (US Central), the same refresh `#/pricing` runs brings it current first. If it
     cannot, the press stops here with a sentence, before a receipt exists. The press reads the
     day once (`store/clock.judging_moment`) and this gate, the readings check and `emit` all
     judge by it.
  1. Fetch the live export (`pipeline_routes.do_live_export`). A refusal here is the send's
     refusal: nothing was written and nothing was sent.
  2. `reconcile --live --write` over that file, so the store's `live` figures are the ones
     TCGplayer just reported (D87). A non-zero exit refuses the send the same way.
  3. `emit --live-guard <that file> --send-dir <this press's own directory> --send-claim`:
     the listing file, trimmed so TCGplayer never holds more copies than are on hand
     (`pipeline/sendguard.py`), written where no other press can read it, and CLAIMED in the
     store write that counts the copies sent (`store/sendclaims.py`, D174's shape). A second
     press over the same copies is refused there, by name, whatever process it came from.
     With `--reprice-live` the same file carries a PRICE-ONLY row (Add to Quantity 0) for each
     card already live whose typed price moved (the owner's ruling, 2026-09-24: "Allow
     mixed"). Such a row claims no copy, and a press of price rows only is still a send.
  4. For a download, stop here: the file is the answer, and its receipt says "written, not
     confirmed at TCGplayer".
  5. Push the file to Staged (`tcg_import.push_to_staged(listing=True)`), then publish that
     upload (`move_to_live`, scoped to it by a constant).

THE COPIES GO BACK ON THE LIST ONLY WHEN NOTHING CAN BE WAITING AT TCGPLAYER — no upload was
opened, or the portal ANSWERED its rollback. Every other failure is UNKNOWN (`_unknown`): a
publish TCGplayer answered 500 to, a publish that never answered, a rollback it refused. An
unknown send keeps its claim, so every later send is refused over its cards, and it is
resolved only by the live check past the wait. The adversarial review of 2026-09-24 found the
round-1 build putting copies back after a publish the portal may have done, which is the
double send this module exists to prevent.

THE RECEIPT IS A FILE BESIDE A COPY OF WHAT WENT, under `inventory/sends/<stamp>/`, written
BEFORE the first byte reaches TCGplayer and advanced at each step (`phase`), so a server that
dies mid-press leaves a receipt that says how far it got. `cli/cmd_reprice.py:
published_recently` reads it, so the lag guard (D273's measurement) covers a listing publish.

EVERY FAILURE AFTER THE RECEIPT EXISTS ENDS KNOWN (`_settle`, round 3): a failed press whose
copies were counted is UNKNOWN, holds its cards and waits for the check, and one that counted
nothing leaves nothing behind. A receipt reads "sending" only while its press is running —
in this server, the one press `_press` holds; in another, a live process. The round-2 review
found a timed-out step leaving a receipt "sending" for as long as the server lived.

NOTHING HERE HAS EVER REACHED TCGPLAYER. Every path is proved against the loopback portal in
`harness/tests/t7_store_and_seams.py`. The first real send is the owner's to authorize.
"""

from __future__ import annotations

import contextlib
import functools
import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from http import HTTPStatus
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, NamedTuple, NoReturn, Optional, Sequence, Set, Tuple

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cli import cmd_emit, cmd_prices, cmd_reprice, resolve, runs  # noqa: E402
from identify import sweep  # noqa: E402
from pipeline import corpus, decisions, games, merge, reprice, sendguard, suggest, tcgcsv, worklist  # noqa: E402
from server import pipeline_routes  # noqa: E402
from server import tcg_session  # noqa: E402
from server import tcg_export  # noqa: E402
from server import tcg_import  # noqa: E402
from server.pipeline_routes import PipelineRefusal, json_line as _json_line  # noqa: E402
from store import Store, files, master, postings, sendclaims  # noqa: E402
from store import orders as order_store  # noqa: E402
from store import clock as store_clock  # noqa: E402
from store.submissions import proc_start  # noqa: E402

#: Where every send's receipt lives. Named once, in `cli/cmd_reprice.py`, because the lag guard
#: there reads it too and a second spelling would be a second directory.
SENDS = cmd_reprice.SENDS
RECEIPT = "send.json"
#: Why a kept suggestion is named under `left_out` though its price did not change: its tick was taken off, or the
#: store holds no tick for it at this price (`_why_no_tick`).
UNTICKED = "unticked"
NO_TICK = "no_tick"
#: Why a card left out for any cause is named this instead: its row has no box to tick, and the next send moves its
#: live copies to its saved price (`_saved_prices_with_no_box`).
SAVED_PRICE = "saved_price"
#: The screen's own list of price changes, beside the receipt: what `emit --reprice-live` reads.
NAMED_PRICES = "named-prices.json"
#: A mark-down's rollback receipt, beside its `push.json` (round 6, B3 and S4).
ROLLED_BACK_RECORD = cmd_reprice.ROLLBACK_RECORD
#: A press TCGplayer turned away, whose upload Banchi rolled back (round 6, S4). NOT a retry:
#: the rollback's answer is not proved to clear the upload, so the owner checks Staged first.
ROLLED_BACK = "send_rolled_back"
#: A send's stamp: UTC to the second, then six hex characters of its own. THE TAIL IS THE FIX
#: for two presses in one second sharing a directory (the 2026-09-24 review); a round-1 stamp
#: without it still reads. `STAMP_SHAPE` IS WHAT THE SERVER'S ROUTES MATCH TOO
#: (`server/capture_server.py`): the round-2 stamp outgrew a route pattern typed beside it, and
#: the screen's Take back and file download matched no new receipt (the round-3 review).
STAMP_SHAPE = r"[0-9]{8}-[0-9]{6}(?:-[0-9a-f]{6})?"
_STAMP = re.compile(rf"^{STAMP_SHAPE}$")
#: How many receipts `GET /pipeline/sends` returns. A screen shows the newest few; the rest
#: stay on disk as the record.
SENDS_SHOWN = 20

KIND_SEND = "send"
KIND_DOWNLOAD = "download"

#: How far PAST the lag the first automatic check is due. At the lag exactly, a check can read
#: an export the publish has not reached yet (the lag is a choice, not a reading — see
#: `cmd_reprice.PUBLISH_LAG_S`), and a copy that simply has not shown would be named missing.
CHECK_MARGIN_S = 2 * 60
#: How long a receipt's same bytes refuse a second push. Inside it the live read cannot see the
#: first push yet, so the digest is the only thing that can; past it, the live read and the
#: double-send guard can, and a legitimate later send of the same rows must not be refused
#: forever (the 2026-09-24 review, S3).
UPLOAD_WINDOW_S = cmd_reprice.PUBLISH_LAG_S + CHECK_MARGIN_S

#: The steps a press records as it goes. `done` is every receipt with an outcome.
PHASE_DECIDING = "deciding"
PHASE_SENDING = "sending"
PHASE_PUBLISHING = "publishing"
PHASE_DONE = "done"
IN_FLIGHT = (PHASE_DECIDING, PHASE_SENDING, PHASE_PUBLISHING)

#: THE MARK-DOWN'S CLAIM IS ITS OWN STAMP WITH THIS PREFIX, so a listing send and a price send
#: share one claims table without sharing a key.
MARKDOWN_CLAIM = sendclaims.MARKDOWN_CLAIM


# ------------------------------------------------------------------ one press at a time


_PRESS = threading.Lock()
_RUNNING: Dict[str, Optional[str]] = {}
#: How far this thread's press got: `upload` once TCGplayer is asked to take something, `answered` once it says
#: an upload is live, and `written` while a download's file may stand with its copies counted.
_ASKED = threading.local()


@contextlib.contextmanager
def _marks_not_sent() -> Iterator[None]:
    """A send or a price change that fails before TCGplayer is asked to take anything says so on its answer
    (`data.not_sent`), so no screen says the prices may have gone. A download never asks, and a screen reads
    the word as "nothing was written", so it is left off once a file may stand. Only a 5xx needs the word: a
    4xx is already a "no". An error that is no `PipelineRefusal` carries it as `not_sent`, which the
    server's handler puts on its answer."""
    _ASKED.upload = _ASKED.answered = _ASKED.written = False
    try:
        yield
    except Exception as caught:
        if not (_ASKED.upload or _ASKED.written):
            if not isinstance(caught, PipelineRefusal):
                caught.not_sent = True
            elif caught.status >= HTTPStatus.INTERNAL_SERVER_ERROR:
                caught.data = dict(caught.data or {}, not_sent=True)
        raise


def _said_time(stamp: Optional[str]) -> str:
    """A stored stamp as the time of day a sentence names, or "earlier" where it cannot be read."""
    moment = store_clock.parse(stamp)
    return clock(moment) if moment is not None else "earlier"


@contextlib.contextmanager
def _press(kind: str, press_id: Optional[str] = None) -> Iterator[None]:
    """Hold the server's one press, or refuse by name. Non-blocking: a second press is REFUSED.

    WHY A LOCK AS WELL AS THE STORE CLAIM. The claim is decided inside `emit`, after the live
    read — so without this, a second press would read TCGplayer and run a reconcile before being
    refused. With it, the second press is refused at once, and the refusal says what is running
    and since when. The claim is still the rule that holds across processes and restarts; this
    only stops the second press from getting that far.
    """
    if not _PRESS.acquire(blocking=False):
        since = _said_time(_RUNNING.get("at"))
        what = "a price change" if _RUNNING.get("kind") == "markdown" else "a send"
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_in_progress",
            f"Banchi is already sending {what} to TCGplayer (started {since}). Nothing was "
            f"sent again; its result shows here when TCGplayer answers.",
        )
    try:
        _RUNNING.clear()
        _RUNNING.update({"kind": kind, "at": store_clock.iso(store_clock.now()), "press_id": press_id})
        _ASKED.upload = _ASKED.answered = _ASKED.written = False
        yield
    finally:
        _RUNNING.clear()
        _PRESS.release()


_HOLDER: Dict[str, Optional[str]] = {}


def _holder() -> dict:
    """This server process, as a receipt records it: pid and `ps`'s start time for it."""
    pid = os.getpid()
    if _HOLDER.get("pid") != str(pid):
        _HOLDER["pid"] = str(pid)
        _HOLDER["start"] = proc_start(pid)
    return {"pid": pid, "proc_start": _HOLDER.get("start")}


def _claim_running(claim: "sendclaims.SendClaim") -> bool:
    """Is the press that holds this claim still running? In THIS server the answer is exact:
    `_press` names the one press it runs. In another process, `sendclaims.alive` reads it."""
    if claim.pid == os.getpid():
        return _RUNNING.get("stamp") == claim.stamp
    return sendclaims.alive(claim)


def _press_running(record: dict) -> bool:
    """Is the press that wrote this receipt still running? `_claim_running`'s rule, over the
    receipt's own `holder`. A press in this server that raised, or whose request thread died,
    is NOT running, whatever its receipt's phase says (the round-2 review, F1)."""
    holder = record.get("holder")
    if isinstance(holder, dict) and holder.get("pid") == os.getpid():
        recorded = holder.get("proc_start")
        if recorded and recorded != _holder().get("proc_start"):
            return False
        return _RUNNING.get("stamp") == record.get("stamp")
    return _holder_alive(holder)


def _holder_alive(holder: Optional[dict]) -> bool:
    """Is the process a receipt names still running? `store/submissions.py:holder_alive`'s rule,
    over a receipt's `holder` rather than a claim row. An unreadable answer reads LIVE."""
    if not isinstance(holder, dict):
        return False
    pid = holder.get("pid")
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return False
    if not sweep.pid_alive(pid):
        return False
    recorded = holder.get("proc_start")
    if not recorded:
        return True
    actual = proc_start(pid)
    return actual is None or actual == recorded


# ------------------------------------------------------------------------ the receipt


def sends_dir() -> Path:
    return files.inventory_dir() / SENDS


def _new_stamp() -> str:
    """A fresh send's stamp, AND ITS DIRECTORY, made in one step so no other press can take it.

    THE ROUND-1 SHAPE CHECKED THAT A NAME WAS FREE AND MADE THE DIRECTORY LATER, so two presses
    in one second both found the same name free (the 2026-09-24 review). Here the directory is
    created with `exist_ok=False`, which the filesystem answers atomically, and the random tail
    makes a clash a retry rather than a refusal.
    """
    sends_dir().mkdir(parents=True, exist_ok=True)
    base = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    for _ in range(16):
        stamp = f"{base}-{secrets.token_hex(3)}"
        try:
            (sends_dir() / stamp).mkdir(exist_ok=False)
        except FileExistsError:
            continue
        return stamp
    raise PipelineRefusal(
        HTTPStatus.CONFLICT, "send_busy", "Banchi could not name this send. Nothing was sent."
    )


def _open_send(stamp: str) -> Path:
    if not _STAMP.match(stamp or ""):
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "stamp_invalid", f"{stamp!r} is not a send.")
    directory = sends_dir() / stamp
    if not (directory / RECEIPT).is_file():
        raise PipelineRefusal(HTTPStatus.NOT_FOUND, "no_such_send", f"No send named {stamp}.")
    return directory


def _read(directory: Path) -> dict:
    return files.read_json(directory / RECEIPT, {}) or {}


def _write(directory: Path, record: dict) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / RECEIPT
    staged = directory / f".{RECEIPT}.{os.getpid()}"
    staged.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(staged, target)


def _lag() -> timedelta:
    return timedelta(seconds=cmd_reprice.PUBLISH_LAG_S + CHECK_MARGIN_S)


def _wait_until(record: dict) -> Optional[datetime]:
    """The moment a live check can say what happened to this receipt's copies.

    A RECEIPT THAT RECORDED ITS OWN WAIT is read as written. One whose server died mid-press
    recorded none, so the wait is computed from how far it got: a publish that started at T
    has happened by T plus the transport's own timeout if it happened at all, and the lag runs
    from there. A press that died before it published is given the same wait from its start.
    """
    written = store_clock.parse(record.get("check_after"))
    if written is not None:
        return written
    started = store_clock.parse(record.get("publish_started_at"))
    if started is not None:
        return started + timedelta(seconds=tcg_export.TIMEOUT_S) + _lag()
    at = store_clock.parse(record.get("at"))
    return at + _lag() if at is not None else None


def _checked_past_wait(record: dict) -> bool:
    """Has a live check run for this receipt AFTER its wait? The take-back ruling's test."""
    checked = store_clock.parse(record.get("checked_at"))
    wait = _wait_until(record)
    return checked is not None and record.get("check") is not None and (
        wait is None or checked >= wait
    )


def _uncertain(record: dict) -> bool:
    """A receipt whose outcome TCGplayer never confirmed, or whose press stopped mid-way."""
    return bool(record.get("unknown")) or (record.get("phase") or PHASE_DONE) in IN_FLIGHT


def _second_check(record: dict) -> bool:
    """Does this receipt need a SECOND check past its wait before its copies can come back?

    A DOWNLOADED FILE DOES (the orchestrator's call, round 3). Its wait counts from when Banchi
    wrote the file; the owner uploads it by hand, at a time nobody here knows, so one check
    past the wait can run before the upload has shown. A second check one wait after the first
    is what makes "not found" mean "not sent".
    """
    return record.get("kind") == KIND_DOWNLOAD and not _uncertain(record)


def _take_back_ready(record: dict) -> bool:
    """May "Take them back" be offered for this receipt now? The take-back ruling's test."""
    if not _checked_past_wait(record):
        return False
    if not _second_check(record):
        return True
    first = store_clock.parse(record.get("first_checked_at"))
    last = store_clock.parse(record.get("checked_at"))
    return first is not None and last is not None and last >= first + _lag()


def _take_back_after(record: dict) -> Optional[datetime]:
    """The moment "Take them back" can first be offered, for the screen's sentence."""
    wait = _wait_until(record)
    if not _second_check(record):
        return wait
    first = store_clock.parse(record.get("first_checked_at"))
    if first is not None:
        return first + _lag()
    return wait + _lag() if wait is not None else None


def _prices_live(record: dict) -> Optional[bool]:
    """Did the check find every price-only row's price live? None when the send carried none,
    or when no check has compared them yet."""
    if not record.get("prices"):
        return None
    compared = record.get("price_check")
    if not isinstance(compared, dict):
        return None
    settled = int(compared.get("matched", 0)) + len(compared.get("gone") or [])
    return settled >= int(compared.get("expected", 0))


def _found_all(record: dict) -> bool:
    """The check found every copy AND every price the send carried. A price the check found
    wrong makes a send `short`, as a missing copy does, but it offers nothing back: the way a
    live price changes again is another price change (the no-put-back ruling)."""
    check = record.get("check") or {}
    return int(check.get("found", 0)) >= int(check.get("expected", 0)) and _prices_live(record) is not False


#: How many re-reads of a short send may find nothing new before Banchi stops asking. Three waits
#: is about fifty minutes past the first check: a copy still missing then is not the export's
#: lag (D273 measured forty seconds), and each read is a fetch from TCGplayer for as long as the
#: app stays open. Past it, a manual "Check what is live" press settles the store but does not
#: re-record the send's check: the snapshot takes the store's own figure
#: (`_live_reading`), so copies that show late still read as found.
RECHECK_LIMIT = 3


def _polled(record: dict, now: Optional[datetime] = None) -> bool:
    """Does the live check still read this receipt again by itself, once per lag (`_next_check`)?
    A file not yet found, and a send that came up short, whose copies may simply show late, until
    `RECHECK_LIMIT` re-reads found no change."""
    state = state_of(record, now)
    return state == "written" or (state == "short" and int(record.get("rechecks") or 0) < RECHECK_LIMIT)


#: WHAT A SEND HOLDS, for its sentences (`_carries`). A send with no copy never speaks of copies.
CARRIES_COPIES = "copies"
CARRIES_PRICES = "prices"  # price changes alone: no copy, no take-off
CARRIES_TAKES = "takes"  # take-offs alone: no copy to send, no price
CARRIES_TAKES_PRICES = "takes_prices"  # both, and no copy to send
CARRIES_MASTER = "master"  # a master-set pull's take-off: the card is retired, never held
CARRIES_ROOM = "room"  # the take-off before a correction (D252): the card is on hand, never held


def _carries(record: dict) -> str:
    """One of the six words above, off the receipt. A receipt that names nothing reads as copies."""
    if record.get("take_off_for"):
        return CARRIES_ROOM if record["take_off_for"].get("leaving") else CARRIES_MASTER
    if record.get("copies"):
        return CARRIES_COPIES
    if record.get("taken_off"):
        return CARRIES_TAKES_PRICES if record.get("prices") else CARRIES_TAKES
    return CARRIES_PRICES if record.get("prices") else CARRIES_COPIES


def state_of(record: dict, now: Optional[datetime] = None) -> str:
    """One word for where a send stands. The screen draws one sentence per word.

    - `sending`     the press is still running (its server is alive and has no outcome yet).
    - `unknown`     TCGplayer did not say whether the copies went live, or the server died
                    mid-press. The copies are held until a live check past the wait.
    - `failed`      the press was refused and nothing can be waiting at TCGplayer; the copies
                    went back on the list.
    - `taken_back`  the owner took copies back after a check.
    - `written`     a file the owner downloaded, not yet found at TCGplayer.
    - `waiting`     live, and the check has not run: before the wait, or since.
    - `checked`     the check found every copy.
    - `short`       the check ran and some copies were not found.
    """
    if record.get("taken_back_at"):
        return "failed" if record.get("failure") else "taken_back"
    check = record.get("check") or {}
    phase = record.get("phase") or PHASE_DONE
    if phase in IN_FLIGHT and not record.get("checked_at") and _press_running(record):
        return "sending"
    uncertain = _uncertain(record)
    if record.get("kind") == KIND_DOWNLOAD and not uncertain:
        # A FILE OF TAKE-OFFS ALONE HOLDS NO COPY AND NO PRICE to find: the check past the wait
        # settles or lapses each one (`_settle_takes`), and that is its whole answer.
        if check and _carries(record) == CARRIES_TAKES and _checked_past_wait(record):
            return "short" if record.get("take_lapsed") else "checked"
        # A FILE OF PRICE CHANGES ONLY counts as found once its prices are live: it has no
        # copy for `expected` to count.
        carried = check.get("expected", 0) > 0 or _prices_live(record) is not None
        if check and carried and _found_all(record):
            return "checked"
        if check and _take_back_ready(record):
            return "short"
        return "written"
    if uncertain:
        if not _checked_past_wait(record):
            return "unknown"
        return "checked" if _found_all(record) else "short"
    if not record.get("published_at"):
        return "failed"
    if not record.get("checked_at"):
        return "waiting"
    return "checked" if _found_all(record) else "short"


def _next_check(record: dict, now: Optional[datetime] = None) -> Optional[datetime]:
    """When the live check should next read this receipt, or None for "whenever asked"."""
    if _polled(record, now):
        # A DOWNLOADED FILE IS READ AT MOST ONCE PER LAG. The owner may not have uploaded it
        # yet, and a check on every visit would open a socket to TCGplayer each time. The
        # second read, one wait after the first, is the one that can offer the copies back.
        # A SHORT SEND IS READ AGAIN ON THE SAME CLOCK (R-S3): TCGplayer may show the copy late.
        last = store_clock.parse(record.get("checked_at"))
        if last is not None:
            return last + _lag()
    return _wait_until(record)


def _due(record: dict, now: datetime) -> bool:
    """Is this receipt one the live check should read now?"""
    if not (state_of(record, now) in ("waiting", "unknown") or _polled(record, now)):
        return False
    moment = _next_check(record, now)
    return moment is None or moment <= now


class Snapshot(NamedTuple):
    """One SKU as the snapshot judges it (`_sku_snapshot`): `by_stamp` is stamp -> (copies found,
    copies to take back), and `removed` is the copies the owner took off TCGplayer by hand (R-S4).

    `awaiting_orders` is a shortfall that waits on an order sync (R-S2): the copies are counted,
    none is offered back, and `removed` is not written to the listing. `shipped` is stamp -> the
    (order, copies) sold and shipped with no pull here, on the one receipt that names them."""

    by_stamp: Dict[str, Tuple[int, int]]
    removed: int
    awaiting_orders: bool
    shipped: Dict[str, List[Tuple[Any, int]]]


class Reading:
    """One request's reading of the snapshot: the receipts (newest first), the store as read, and a
    cache of each SKU's figure, so a screen of twenty sends works each SKU out once. The figures
    every SKU takes from the orders are worked out once too, when a SKU first asks.

    THEY LIVE HERE AND NOT ON THE LEDGER, so a write never reads a figure from before it."""

    def __init__(self, receipts: Sequence[Tuple[str, dict]], store: Any) -> None:
        self.receipts = receipts
        self.store = store
        self.cache: Dict[str, Optional[Snapshot]] = {}

    @functools.cached_property
    def owed(self) -> Dict[str, int]:
        """SKU -> the copies owed by orders whose cards have not gone out (`Ledger.open_quantities`)."""
        return self.store.ledger.open_quantities()

    @functools.cached_property
    def synced(self) -> Optional[datetime]:
        """When the last complete order sync ended (`Ledger.last_sync`), or None."""
        return store_clock.parse(self.store.ledger.last_sync())

    @functools.cached_property
    def shipped_owing(self) -> Set[str]:
        """The SKUs a shipped order still owes copies of (`Ledger.shipped_owing_skus`)."""
        return self.store.ledger.shipped_owing_skus()

    @functools.cached_property
    def unread_skus(self) -> Set[str]:
        """The SKUs on the held orders the last sync could not read (`Ledger.unread_skus`)."""
        return self.store.ledger.unread_skus()

    @functools.cached_property
    def order_lines(self) -> Dict[str, Dict[str, int]]:
        """SKU -> the orders that carry it, with the quantity of each (`Ledger.lines_by_sku`)."""
        return self.store.ledger.lines_by_sku()

    @functools.cached_property
    def pulled(self) -> Set[str]:
        """The capture id of every copy an order line holds (`Ledger.pulled_copies`)."""
        return self.store.ledger.pulled_copies()

    def order_sales(self, sku: str, since: datetime) -> List[Any]:
        """`Ledger.order_sales` with the cards marked sold by hand."""
        lines = self.order_lines.get(sku)
        if not lines:
            return []
        return self.store.ledger.order_sales(
            sku,
            lines,
            since,
            lambda: self.pulled,
            functools.partial(_sold_cards, self.store.inventory, sku, since),
        )

    def shipped_held(self, sku: str) -> int:
        """The copies on the shelf that shipped orders with no pull hold as bought (`Ledger.bought`)."""
        if sku not in self.shipped_owing:
            return 0
        inventory = self.store.inventory
        bought = self.store.ledger.bought(
            sku,
            None,
            functools.partial(resolve._sold_marks, inventory, sku),
            self.order_lines[sku],
            lambda: self.pulled,
            functools.partial(resolve._captured, inventory, sku, None),
        )
        return max(0, bought.copies - self.owed.get(sku, 0))

    def shipped_unpulled(self, sku: str, since: datetime) -> List[Tuple[Any, int]]:
        """The shipped orders that nobody has answered for, with the copies of each, walked only for
        a SKU a shipped order owes."""
        if sku not in self.shipped_owing:
            return []
        return [(sale.order, sale.named) for sale in self.order_sales(sku, since) if sale.named]


def _reading(store=None, receipts: Optional[Sequence[Tuple[str, dict]]] = None) -> Reading:
    store = Store().read() if store is None else store
    return Reading(_receipts() if receipts is None else receipts, store)


def _live_reading(sku: str, listing, parts) -> Tuple[int, Optional[datetime]]:
    """(live figure, when it was read) for the snapshot: the store's figure now.

    THE STORE'S FIGURE STANDS WHETHER IT IS ABOVE OR BELOW THE CHECK'S (D273 R-S4). A figure above the
    check's, dated after it, is a newer reading. A figure below it is a real drop after the
    check, and `_sku_snapshot` tells a copy the owner removed (held) from a copy that never
    showed (missing) by the credit ledger, so a drop no longer reads as found. A figure the
    store holds that no export gave (a stored row that a release lowered, or an undo that puts a
    copy back) is taken as a reading too, at the date of the last reading: the missing count is
    capped by the copies never seen live, so such a figure can hold copies out and never offers
    one it saw.

    While the store has taken no reading since the newest check that recorded the SKU
    (`check.reading`), the figure is dated by that check (F2): an unchanged reading still counts as
    read after the wait. A SKU no check recorded keeps the store's own date.

    A CHECK DATES ITS READING AT THE END OF ITS FETCH (`check.read_at`), not at the press
    (`checked_at`): the export can hold an order placed while it was being fetched. A receipt with
    no `read_at` keeps `checked_at`.
    """
    mine = [
        (
            store_clock.parse(record["check"].get("read_at") or record.get("checked_at")),
            (record["check"].get("reading") or {}).get(sku),
        )
        for _, record in parts
    ]
    mine = [(at, seen) for at, seen in mine if at is not None and seen]
    live, read = int(listing.live), store_clock.parse(listing.live_as_of)
    if mine:
        at, seen = max(mine, key=lambda item: item[0])
        if listing.live_as_of == seen["as_of"] and live <= int(seen["live"]):
            return live, at
    return live, read


def _less_back(record: dict, sku: str, sent: int) -> int:
    """`sent` less the copies of `sku` a Take Back returned to the list (`taken_back`)."""
    return max(0, int(sent) - int((record.get("taken_back") or {}).get(sku, 0)))


def _kept(record: dict, sku: str) -> int:
    """The copies of `sku` this receipt still counts out: what it sent, less what Take Back
    returned. A receipt fully taken back keeps the copies a check saw live (R-S4, so Take Back
    never clears a hold). One with no check, or no record of what went back, keeps none."""
    if record.get("taken_back_at") and (record.get("check") is None or not isinstance(record.get("taken_back"), dict)):
        return 0
    return _less_back(record, sku, (record.get("copies") or {}).get(sku, 0))


def _sku_snapshot(sku: str, reading: Reading) -> Optional[Snapshot]:
    """THE SNAPSHOT SEND CHECK, one SKU (R-S1, R-S2, R-S4): `Snapshot.by_stamp` is stamp -> (copies
    found, copies to take back) for every receipt that sent it and has been checked past its wait,
    and `Snapshot.removed` is the copies held as the owner's hand removal. THE ONE HOME of the
    figure: `_judge` reads it for the screen, and for the Take Back press inside its store write;
    `_hold_removed` writes `removed` to the listing. None when it cannot judge, and the stored
    figures stand. The shipped copies are still named then (`_shipped_unjudged`).

    outstanding = min(sent and still on the shelf - open-order copies placed since the oldest
    press, shelf unsold - every open-order copy - every copy a shipped order placed before that
    press holds) - copies sold with no pull ("open order" here: its cards have not gone out), and
    gap = max(0, outstanding - live now), per SKU across every receipt that still counts copies out
    (`_kept`: a failed one counts none, and a taken-back one counts the copies it kept). An open
    order placed before that press never had its copy sent, so it takes from the shelf alone. AN
    ORDER PLACED SINCE THE OLDEST PRESS IS A SALE TOO (`Ledger.order_sales`), though no card was
    marked. A card marked sold by hand can be one of those copies, so one sale is taken off once.
    A retired card never is: nothing proves which card an order took, and a copy wrongly held is
    safer than a sold copy offered back. ONLY A SALE THAT CAN HAVE BEEN MADE BEFORE THE READING
    LOWERS THE GAP: the gap is judged with the later orders' cards back on the shelf, and is never
    more than the copies still there now. THE GAP SPLITS (R-S4): `missing = min(gap, never_seen)`,
    where never_seen is the copies no check credited (`_credited`), and the rest is `removed`:
    copies seen live that left with no sale and no order, the owner's hand removal. Only `missing`
    is offered back; `removed` counts as found and is held on the listing. A Take Back leaves the
    shelf as it is, so where the shelf is the bound a second press can bring back more.
    "Sent and still on the shelf" is what the receipts sent,
    plus the copies live when the oldest of them was pressed (`_baseline`: they are TCGplayer's
    too, and a send that did not land must not read as found because of them), less the copies
    sold since that oldest press (`_sold_since`: a copy sold before it is already out of the
    baseline), less the copies a take-off removed since that press, settled or still
    outstanding (a lapsed take-off never landed), less the copies the owner unheld since then.
    It is built from the receipts and never from
    the listing's `pushed`, which is not drawn down when a send lands and cannot see the
    baseline, so no card that was captured and never sent is counted: the shelf only caps it
    from above. The copies found fill the receipts in the ledger's own order (`_tier`, then
    press order), so the newest absorbs the shortfall. Only that receipt offers it, and no more
    than its own copies: two receipts offering the same missing copy would put it on the list
    twice.

    NOT JUDGED while the reading is no basis (`_live_reading`). It must be dated, and later than
    every receipt's wait. A SKU no check recorded and the store never dated has no reading.

    A GAP WAITS ON THE ORDERS (`Snapshot.awaiting_orders`) while the last complete order sync
    (`Ledger.last_sync`) is older than that reading, or there is none: TCGplayer may have sold the
    copy on an order not yet synced. A sync that brings nothing new counts. A narrowed one, a paste
    and one with an unread order the store does not hold do not. A held order the sync could not
    read holds the gap of the SKUs on it alone (`Ledger.unread_skus`).
    """
    receipts, store, cache = reading.receipts, reading.store, reading.cache
    if sku in cache:
        return cache[sku]
    cache[sku] = None
    carriers = [
        (stamp, record)
        for stamp, record in receipts
        if not record.get("failure") and _kept(record, sku) > 0
    ]
    parts = [
        (stamp, record)
        for stamp, record in carriers
        if record.get("check") is not None and _take_back_ready(record)
    ]
    listing = store.inventory.listings.get(sku)
    # A RECEIPT STILL INSIDE ITS WAIT HOLDS THE SKU: `reconcile --live` keeps the stored figure
    # of a SKU published in the last lag (D273), so the store's reading may be older than the
    # one the export gave.
    if not parts or len(parts) != len(carriers) or listing is None:
        return None
    waits = [wait for wait in (_wait_until(record) for _, record in parts) if wait is not None]
    live, read = _live_reading(sku, listing, parts)
    if read is None or (waits and read <= max(waits)):
        return None
    sent = {stamp: _kept(record, sku) for stamp, record in parts}
    inventory = store.inventory
    oldest_stamp, oldest = min(parts, key=lambda item: _press_order(*item))
    # SALES SINCE THE OLDEST COUNTED-OUT PRESS, not every sale ever: a copy sold before it is
    # already out of the baseline, and taking it off again would hide a send that did not land.
    sold = _sold_since(oldest, sku, store)
    # COPIES A TAKE-OFF REMOVED (settled, or still outstanding; a lapsed one never landed) are
    # off TCGplayer by the owner's hand, not missing.
    since = _press_order(oldest_stamp, oldest)
    taken = sum(
        int((other.get("taken_off") or {}).get(sku, 0))
        for name, other in receipts
        if not other.get("failure")
        and sku not in (other.get("take_lapsed") or [])
        and _press_order(name, other) >= since
    )
    # COPIES THE OWNER UNHELD are back on the list: no longer out there, so not removed again.
    unheld = sum(
        int((other.get("unheld") or {}).get(sku, 0))
        for name, other in receipts
        if not other.get("failure") and _press_order(name, other) >= since
    )
    carried = int(_baseline(oldest).get(sku, 0)) + sum(sent.values()) - taken - unheld
    on_hand = len(inventory.copies_on_hand(sku))
    owed = reading.owed.get(sku, 0)
    pressed = _pressed_at(oldest_stamp, oldest)
    sales = reading.order_sales(sku, pressed)
    # AN ORDER THAT CAN ONLY HAVE BEEN PLACED AFTER THE READING does not explain what it showed short.
    after = [(store_clock.earliest_moment(sale.order.placed_at) or read) > read for sale in sales]
    early = [sale for sale, is_later in zip(sales, after) if not is_later]
    later = [sale for sale, is_later in zip(sales, after) if is_later]
    later_pulled = {copy for sale in later for copy in sale.pulled}
    # A HAND MARK IS A LATER ORDER'S ONLY WHERE BOTH READINGS OF IT SAY SO: that order's card was on the
    # shelf at the reading, so a mark given to it lowers no gap.
    later_sold = min(sum(sale.marked for sale in later), sum(sale.in_turn for sale in later)) + sum(
        1 for capture_id, _ in _sold_cards(inventory, sku, pressed) if capture_id in later_pulled
    )

    def outstanding(counted, sold_of: int, here: int, open_of: int) -> int:
        # AN ORDER PLACED BEFORE THE PRESS LEFT ITS COPY OUT OF THE SEND, so only the orders counted
        # here, placed since it, can have bought a sent one. A COPY WITH NO PULL STILL READS AS ON THE
        # SHELF, so it comes off both figures.
        sent_left = max(0, carried - sold_of) - sum(sale.owed for sale in counted)
        return min(sent_left, here - open_of - earlier) - sum(sale.unpulled for sale in counted)

    # A SHIPPED ORDER PLACED BEFORE THE PRESS HOLDS ITS COPY ON THE SHELF TOO, as an open one does.
    # One can come to owe after the press: its stand-down undone, or a late sync.
    earlier = max(0, reading.shipped_held(sku) - sum(sale.named for sale in sales))

    then = outstanding(early, sold - later_sold, on_hand + later_sold, owed - sum(sale.owed for sale in later))
    # EVERY SUCH COPY, SHORT OR NOT: the card says how many were sold and shipped, and that count must
    # not turn on whether this card can be judged (`_shipped_unjudged`) or on what TCGplayer shows.
    shipped = [(sale.order, sale.named) for sale in sales if sale.named]
    gap = max(0, min(then - live, outstanding(sales, sold, on_hand, owed)))
    # THE LEDGER IS THE PROOF OF "SEEN LIVE" (D273 R-S4): a copy a check credited was live once. A gap
    # beyond the copies never credited is the owner's hand removal: held, never missing.
    never_seen = sum(max(0, sent[stamp] - _credited(record, sku, sent[stamp])) for stamp, record in parts)
    # NO MORE THAN THE SHELF AND THE RECORDED SALES LEAVE, which `gap` is. Where the shelf is the
    # bound, the rest of what was sent comes back with a second press.
    missing = min(gap, never_seen)
    removed = gap - missing
    # NO SYNC ON RECORD IS NO SYNC KNOWN: an order TCGplayer took may not have reached the ledger.
    awaiting = gap > 0 and (reading.synced is None or reading.synced < read or sku in reading.unread_skus)
    parts.sort(key=lambda item: (_tier(item[1]), _press_order(*item)))
    left = max(0, sum(sent.values()) - missing)
    out: Dict[str, Tuple[int, int]] = {}
    for stamp, _ in parts:
        out[stamp] = (min(sent[stamp], left), 0)
        left -= out[stamp][0]
    # ONLY A RECEIPT NOT TAKEN BACK OFFERS COPIES: a taken-back one counts what it kept, and no more.
    live_parts = [stamp for stamp, record in parts if not record.get("taken_back_at")]
    named: Dict[str, List[Tuple[Any, int]]] = {}
    if live_parts:
        newest = live_parts[-1]
        out[newest] = (out[newest][0], 0 if awaiting else min(sent[newest], missing))
    # A TAKE BACK MARKS NO ORDER, so the copies stay named: on a taken-back receipt where no other counts them.
    if shipped:
        named[(live_parts or [stamp for stamp, _ in parts])[-1]] = shipped
    cache[sku] = Snapshot(out, removed, awaiting, named)
    return cache[sku]


def _shipped_unjudged(stamp: str, sku: str, reading: Reading) -> List[Tuple[Any, int]]:
    """`Snapshot.shipped` for one receipt where there is no snapshot of this SKU: a newer send is
    still in its wait, no reading is a basis, or every sent copy was taken back. An order shipped
    with no pull is still unmarked, so one checked receipt names it, picked as `_sku_snapshot`
    picks, from the oldest press that counts, and every such order is named, as there. Empty for
    any other receipt, so the ledger is walked once for a SKU."""
    carriers = [
        (name, record)
        for name, record in reading.receipts
        if not record.get("failure") and int((record.get("copies") or {}).get(sku, 0)) > 0
    ]
    counting = [(name, record) for name, record in carriers if _kept(record, sku) > 0]
    checked = [(name, record) for name, record in carriers if record.get("check") is not None and _take_back_ready(record)]
    if not checked:
        return []
    still = [(name, record) for name, record in checked if _kept(record, sku) > 0]
    namers = [(name, record) for name, record in still if not record.get("taken_back_at")] or still or checked
    if max(namers, key=lambda item: (_tier(item[1]), _press_order(*item)))[0] != stamp:
        return []
    # A TAKE BACK MARKS NO ORDER: where no checked send still counts a copy, the ones taken back are counted from too.
    since = counting if still else counting + checked
    return reading.shipped_unpulled(sku, _pressed_at(*min(since, key=lambda item: _press_order(*item))))


def _shipped_rows(stamp: str, record: dict, reading: Reading) -> Tuple[dict, ...]:
    """The orders this receipt names for copies sold and shipped with no pull here, one row each.
    A card reads by the receipt's own name for it: an order line's name is the whole product title."""
    orders: Dict[str, dict] = {}
    for sku, count in sorted((record.get("copies") or {}).items()):
        if int(count) <= 0:
            continue
        snapshot = _sku_snapshot(sku, reading)
        named = _shipped_unjudged(stamp, sku, reading) if snapshot is None else snapshot.shipped.get(stamp, ())
        for order, copies in named:
            line = order.line_for(sku)
            row = orders.setdefault(order.key, {"key": order.key, "buyer": order.buyer, "names": [], "copies": 0})
            row["names"].append((record.get("names") or {}).get(sku) or (line.name if line else None) or sku)
            row["copies"] += copies
    return tuple(orders.values())


class Judged(NamedTuple):
    """One receipt as the store reads NOW (`_judge`). `record` carries the snapshot as its `check`,
    `offer` is SKU -> the copies "Take them back" would return, and `held` says a SKU counted
    missing cannot be offered yet. `awaiting_orders` says an order sync is what it waits on, and
    `shipped` is the orders, one row each, whose copies sold and shipped with no pull here."""

    record: dict
    offer: Dict[str, int]
    held: bool = False
    awaiting_orders: bool = False
    shipped: Tuple[dict, ...] = ()


def _judge(stamp: str, record: dict, reading: Reading) -> Judged:
    """This receipt as the store reads NOW (`Judged`). The stored `check` stays the double-send
    ledger (`_credits`) and answers for any SKU the snapshot cannot judge. The record is the
    stored one, with nothing offered, when no check has run past the wait, or the copies are
    taken back. A taken-back receipt still names its shipped orders. `held` is True when a SKU the
    stored check counts missing could not be judged, or waits on an order sync: that answer is held,
    not "nothing is missing"."""
    if record.get("check") is None or not _take_back_ready(record):
        return Judged(record, {})
    if record.get("taken_back_at"):
        return Judged(record, {}, shipped=_shipped_rows(stamp, record, reading))
    rows: List[dict] = []
    offer: Dict[str, int] = {}
    held = awaiting = False
    found_total = expected = 0
    for sku in sorted(record.get("copies") or {}):
        # THE COPIES STILL OUT: those a Take Back returned are judged no further.
        sent = _kept(record, sku)
        if sent <= 0:
            continue
        snapshot = _sku_snapshot(sku, reading)
        judged = None if snapshot is None else snapshot.by_stamp.get(stamp)
        found = min(sent, _credited(record, sku, sent)) if judged is None else judged[0]
        waits = snapshot is not None and snapshot.awaiting_orders and found < sent
        awaiting = awaiting or waits
        held = held or waits or (judged is None and found < sent)
        if judged is not None and judged[1]:
            offer[sku] = judged[1]
        found_total += found
        expected += sent
        if found < sent:
            row = {"sku": sku, "name": (record.get("names") or {}).get(sku, ""), "sent": sent, "found": found}
            # JUDGED, NOT WAITING, AND NOTHING OFFERED HERE: the snapshot gave the offer to another
            # receipt of the card, so no judgment is pending for this one.
            if judged is not None and not judged[1] and not waits:
                row["offered_elsewhere"] = True
            rows.append(row)
    check = dict(record["check"], found=found_total, expected=expected, missing=rows)
    return Judged(dict(record, check=check), offer, held, awaiting, _shipped_rows(stamp, record, reading))


def _maybe_staged(record: dict) -> bool:
    """May this receipt's upload still wait in TCGplayer's Staged list?

    Yes when the press said so (`unknown.staged`). ALSO YES WHEN THE PRESS DIED MID-PUSH OR
    MID-PUBLISH (round 6, S2): a server that stops hard never runs `_unknown`, so its receipt
    stays in phase sending or publishing with no `unknown`. Whatever it opened at TCGplayer is
    still there, and nothing here can see it.

    SO MAY ONE WHOSE COPIES TAKE BACK DREW OUT OF `staged` (`from_staged`): a reconcile saw them
    in that list, and nothing here has seen them leave it.
    """
    if record.get("from_staged") or (record.get("unknown") or {}).get("staged"):
        return True
    phase = record.get("phase") or PHASE_DONE
    return (
        not record.get("unknown")
        and phase in (PHASE_SENDING, PHASE_PUBLISHING)
        and not _press_running(record)
    )


def _warning(record: dict) -> Optional[str]:
    """The warning a TAKEN-BACK receipt keeps until the owner dismisses it, or None.

    - `staged`       a send whose upload may still wait in TCGplayer's Staged list
                     (`_maybe_staged`). Publishing it by hand now would list copies that are
                     back on the list.
    - `old_file`     a downloaded file. Uploading it now would do the same.
    - `rolled_back`  a press TCGplayer turned away, whose upload Banchi rolled back (round 6,
                     S4). TCGplayer's answer to a rollback is not proved to clear a finished
                     upload until the owner's own first test shows it, so the owner checks the
                     Staged list.

    A downloaded file whose copies Take Back drew from `staged` reads `staged`, and the card
    says both: do not upload the file, and do not publish it there.

    A press that failed before any upload was opened has none: nothing can wait at TCGplayer.
    A receipt with only some copies taken back (`taken_back`) warns as a whole one does: those
    copies are on the list again.
    """
    if not (record.get("taken_back_at") or record.get("taken_back")) or record.get("dismissed_at"):
        return None
    if record.get("failure"):
        return "rolled_back" if record.get("rolled_back") else None
    if record.get("kind") == KIND_DOWNLOAD and not record.get("from_staged"):
        return "old_file"
    if _maybe_staged(record):
        return "staged"
    return None


def _pushed_rows(record: dict) -> int:
    """The rows of the file that was pushed, or one per SKU of copies where no push said."""
    rows = (record.get("pushed") or {}).get("rows")
    return int((rows if rows is not None else len(record.get("copies") or {})) or 0)


def _turned_away(record: dict) -> int:
    """THE ROWS TCGPLAYER TURNED AWAY, from its own count. Never more went live than it
    accepted, and the screen reads this rather than `copies` for what it took."""
    accepted = (record.get("pushed") or {}).get("accepted")
    return max(0, _pushed_rows(record) - int(accepted)) if accepted is not None else 0


def _summary(
    stamp: str,
    record: dict,
    now: datetime,
    held: frozenset = frozenset(),
    reading: Optional[Reading] = None,
) -> dict:
    """One receipt as the screen reads it. A caller listing many passes one `reading`."""
    judged = _judge(stamp, record, _reading() if reading is None else reading)
    record, offer = judged.record, judged.offer
    state = state_of(record, now)
    rows = _pushed_rows(record)
    accepted = (record.get("pushed") or {}).get("accepted")
    wait = _wait_until(record)
    waiting_to_take = state in ("unknown", "written") and not _take_back_ready(record)
    take_after = _take_back_after(record)
    back = record.get("taken_back")
    return {
        "stamp": stamp,
        # WHICH PRESS WROTE THIS RECEIPT, and what its answer would have said of the kept suggestions: a screen whose
        # answer was lost settles from these.
        "press_id": record.get("press_id"),
        "kept_suggestions": _suggestion_notes(record),
        "kind": record.get("kind"),
        "state": state,
        "at": record.get("at"),
        "copies": int(record.get("copies_total") or 0),
        # THE PRICE-ONLY ROWS: how many, and what the check past the wait found of them.
        "prices": len(record.get("prices") or {}),
        "price_check": record.get("price_check"),
        "rows": rows,
        "published_at": record.get("published_at"),
        "check_after": store_clock.iso(wait) if wait is not None else None,
        "checked_at": record.get("checked_at"),
        "check": record.get("check"),
        "trimmed": (record.get("guard") or {}).get("trimmed") or [],
        "gone": record.get("gone") or [],
        "unjoined": record.get("unjoined") or [],
        "unjoined_batches": record.get("unjoined_batches") or [],
        "disputed": record.get("disputed") or [],
        "disputed_copies": int(record.get("disputed_copies") or 0),
        "trimmed_copies": int((record.get("guard") or {}).get("trimmed_copies") or 0),
        "accepted": accepted,
        "turned_away": _turned_away(record),
        "failure": record.get("failure"),
        "unknown": record.get("unknown"),
        # MAY THE UPLOAD STILL WAIT IN STAGED? The card's Staged warning reads this, never
        # `unknown` alone: a press that died mid-push has no `unknown` (round 6, S2).
        "staged": _maybe_staged(record),
        # THE PRICES THE SCREEN NAMED THAT THIS PRESS LEFT OUT, and why (round 6).
        "prices_left": record.get("prices_left") or [],
        "moves": record.get("moves") or [],
        "held": stamp in held,
        # THE COPIES THIS PRESS TOOK OFF TCGPLAYER for held cards (D100, the owner's ruling).
        "taken_off": sum((record.get("taken_off") or {}).values()),
        # OF THOSE, WHAT MAY STILL BE FOR SALE: a settled one is off, and a lapsed one is owed again.
        "taken_off_outstanding": sum(_open_takes(record).values()),
        "taken_off_names": [
            name for sku in (record.get("taken_off") or {}) if (name := (record.get("names") or {}).get(sku))
        ],
        # ONE CARD'S OWN TAKE-OFF (a master-set pull, or room for a correction): no sentence calls it held.
        "master_set_pull": bool(record.get("take_off_for")),
        # A TAKE-OFF A CHECK FOUND STILL LIVE: the card draws no "they are off" over it.
        "take_lapsed": bool(record.get("take_lapsed")),
        "takeable": sum(offer.values()),
        # THE CARDS THOSE COPIES ARE: a receipt may offer copies of a card it reads as all found.
        "offered": [
            {"sku": sku, "name": (record.get("names") or {}).get(sku, ""), "copies": copies}
            for sku, copies in sorted(offer.items())
        ],
        # THE COPIES SOLD AND SHIPPED WITH NO PULL HERE, counted as sold, and the orders they are on.
        "sold_unpulled": sum(row["copies"] for row in judged.shipped),
        "sold_unpulled_orders": list(judged.shipped),
        # A MISSING COPY WAITS ON AN ORDER SYNC, so none is offered back yet (R-S2).
        "awaiting_order_read": judged.awaiting_orders,
        # NO COPY, NO TIME TO TAKE ONE BACK.
        "take_back_after": store_clock.iso(take_after)
        if waiting_to_take and take_after is not None and int(record.get("copies_total") or 0) > 0
        else None,
        "files": record.get("files") or [],
        "taken_back_at": record.get("taken_back_at"),
        # THE COPIES TAKE BACK RETURNED, which can be fewer than the send carried. None where the receipt holds no
        # count per card.
        "taken_back_copies": sum(back.values()) if isinstance(back, dict) else None,
        "warning": _warning(record),
        "refresh": record.get("refresh"),
    }


def _receipts() -> List[Tuple[str, dict]]:
    """Every receipt, newest PRESS first (`_press_order`). A directory with no receipt yet is a
    press still deciding or one that was refused before it wrote one, and is skipped.

    NOT THE DIRECTORY NAME'S ORDER (the round-4 review). A stamp is the second, then a random
    tail, so two presses in one second sorted by the tail: the older could read as the newer.

    EACH RECORD IS A COPY OF THE TOP LEVEL of the one held for its file (`_read_kept`): a caller may
    set a key on it, as `_live_check` does, and must not edit a value inside it."""
    root = sends_dir()
    if not root.is_dir():
        return []
    out = [
        (entry.name, dict(_read_kept(entry)))
        for entry in root.iterdir()
        if _STAMP.match(entry.name) and (entry / RECEIPT).is_file()
    ]
    out.sort(key=lambda item: _press_order(*item), reverse=True)
    return out


# EACH RECEIPT, PARSED ONCE PER VERSION OF ITS FILE (`files.FileMemo`, ~0.8 MB across the owner's sends).
# THE RECORD IS SHARED: `_receipts` hands each caller a copy of the top level, which is the level
# `_live_check` edits, and nobody edits below it. A writer reads with `_read`, never this.
_RECEIPT_RECORDS = files.FileMemo()


def _read_kept(directory: Path) -> dict:
    try:
        return _RECEIPT_RECORDS.get(directory / RECEIPT, lambda path: files.read_json(path, {}) or {})
    except (FileNotFoundError, NotADirectoryError):
        return {}


def _held_stamps(store=None) -> frozenset:
    """The stamps whose claim is still live: a send in flight, or one whose outcome is unknown."""
    store = Store().read() if store is None else store
    return frozenset(claim.stamp for claim in store.send_claims.live(strict=False))


def _release(stamp: str, by: str) -> None:
    with Store().write() as writable:
        writable.send_claims.release(stamp, by)


# -------------------------------------------------------------------- the gate: live check


def _fetch_live(step: str) -> Tuple[str, Path]:
    """Fetch the live export, or refuse by name. `step` says which press is asking.

    EVERY FAILURE HERE CARRIES THE SENTENCE "Banchi could not read what is live", with
    TCGplayer's own reason beside it, and refuses as `live_check_failed`. A refusal that a fresh
    sign-in fixes (expired, none saved, or not a whole one) keeps its own code
    (`tcg_session.SIGN_IN_CODES`): each screen answers it with the Use Chrome's Sign-in press. A send
    never goes ahead blind (D273).
    """
    try:
        fetched = pipeline_routes.do_live_export()
    except PipelineRefusal as refusal:
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            refusal.code if refusal.code in tcg_session.SIGN_IN_CODES else "live_check_failed",
            f"Banchi could not read what is live at TCGplayer, so nothing was {step}. "
            f"{refusal}",
        ) from None
    name = str(fetched["fetched"])
    path = files.inventory_dir() / pipeline_routes.LIVE_DIR / name
    return name, path


def _reconcile(path: Path, step: str) -> str:
    """`reconcile --live --write`: the store's `live` becomes what TCGplayer just said (D87)."""
    code, console = pipeline_routes._run_sync(
        [str(pipeline_routes.BANCHI), "reconcile", "--live", str(path), "--write"],
        pipeline_routes.STEP_TIMEOUT_S,
    )
    if code != 0:
        last = (console.strip().splitlines() or [""])[-1]
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "live_check_failed",
            f"Banchi read what is live but could not settle it against the store, so nothing "
            f"was {step}. {last}",
        )
    return console


def _live_quantities(path: Path, step: str) -> Dict[str, int]:
    """SKU -> live copies, or the named refusal when the file is not a live export."""
    from pipeline import sendguard

    try:
        export = tcgcsv.read_export(path)
        return sendguard.live_by_sku(export.rows, export.header)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        files.log_cause('live check', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "live_check_failed",
            f"Banchi could not read the live export from TCGplayer because {files.plain_cause(exc)}, so nothing was {step}. Try again, or fetch the live export again.",
        ) from None


def _live_prices(path: Path) -> Dict[str, str]:
    """SKU -> the marketplace price a live export carries. Read for a mark-down's check."""
    return {
        tcgcsv.sku_cell(row): str(row.get(tcgcsv.PRICE_COLUMN) or "")
        for row in tcgcsv.read_export(path).rows
    }


# --------------------------------------------------------------------------- the write


def _guard_line(console: str) -> Optional[dict]:
    """`emit --live-guard`'s report."""
    return _json_line(console, "send_guard")


def _copies(path: Path) -> Dict[str, int]:
    """SKU -> Add to Quantity, off the file that was written. The file is the record."""
    out: Dict[str, int] = {}
    for row in tcgcsv.read_export(path).rows:
        sku = tcgcsv.sku_cell(row)
        if sku:
            out[sku] = out.get(sku, 0) + tcgcsv.parse_quantity(row.get(tcgcsv.QUANTITY_COLUMN, ""))
    return out


def _price_rows(path: Path) -> Dict[str, str]:
    """SKU -> price, for the file's PRICE-ONLY rows (Add to Quantity 0). The file is the record,
    so the receipt names the price changes the file carries, never what `emit` said about it."""
    return {
        tcgcsv.sku_cell(row): str(row.get(tcgcsv.PRICE_COLUMN) or "")
        for row in tcgcsv.read_export(path).rows
        if tcgcsv.parse_quantity(row.get(tcgcsv.QUANTITY_COLUMN, "")) == 0
    }


def _names(path: Path) -> Dict[str, str]:
    return {
        tcgcsv.sku_cell(row): str(row.get(tcgcsv.NAME_COLUMN) or "")
        for row in tcgcsv.read_export(path).rows
    }


def _takes_and_prices(path: Path) -> dict:
    """The take-offs and price-only rows of a send's one file, for a press that stopped before its
    receipt named them. Empty when the file cannot be read: the press must still be settled."""
    try:
        return {
            "taken_off": {sku: -n for sku, n in _copies(path).items() if n < 0},
            "prices": {sku: {"price": price, "was": None} for sku, price in _price_rows(path).items()},
            "names": _names(path),
        }
    except Exception as exc:  # noqa: BLE001 — a file that will not read must not stop the settle
        files.log_cause("reading a send's file", exc)
        return {}


def _take_back(copies: Dict[str, int], stamp: str, by: str) -> int:
    """Put these copies back on the list and release the send's claim. One store write."""
    with Store().write() as writable:
        moved = _bump_back(writable, copies, stamp)
        writable.send_claims.release(stamp, by)
    return moved


def _bump_back(writable, copies: Dict[str, int], send: str) -> int:
    """Lower `pushed` by these copies of one send, inside a store write the caller holds.

    `pushed` is a QUANTITY per SKU (D7 amended), and `emit` raised it by exactly the file's
    `Add to Quantity`. Lowering it by the same figure is the whole undo: `cli/resolve.py:
    _copies_out` reads it, so the next worklist offers these copies again. `unpush` floors at 0.
    `send` is the stamp of the send that is taken back.
    """
    moved = 0
    for sku, count in copies.items():
        listing = writable.inventory.listings.get(sku)
        if listing is None or count <= 0:
            continue
        before = listing.pushed
        listing.unpush(int(count), send)
        moved += before - listing.pushed
    return moved


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _already_pushed(digest: str, now: Optional[datetime] = None) -> Optional[str]:
    """A send that pushed these exact bytes INSIDE THE UPLOAD WINDOW, and was not undone — or None.

    D100 §2's doubling was one file uploaded twice. Inside the window the live export cannot
    show the first upload yet, so the digest is the only witness; past it the live read and the
    double-send guard can see it, and the same rows sent again a day later are a legitimate send
    (the round-1 rule refused them forever — the 2026-09-24 review, S3).
    """
    moment = now or store_clock.now()
    receipts = _receipts()
    for stamp, record in receipts:
        if record.get("digest") != digest or record.get("kind") != KIND_SEND:
            continue
        pushed = record.get("pushed")
        if not pushed or record.get("taken_back_at"):
            continue
        # A FILE OF PRICE CHANGES ALONE DOUBLES NOTHING: a price moved back and forth sends again.
        if record.get("prices") and not record.get("copies") and not record.get("taken_off"):
            continue
        # A SEND WHOSE COPIES A LATER SEND TOOK OFF IS NO PENDING DOUBLE: the owner held the
        # cards and let them go again, and the same rows are a legitimate send (D100).
        sent = record.get("copies") or {}
        if sent and any(
            later > stamp
            and later_record.get("pushed")
            and not later_record.get("taken_back_at")
            and all(
                int((later_record.get("taken_off") or {}).get(sku, 0)) >= int(n)
                for sku, n in sent.items()
            )
            for later, later_record in receipts
        ):
            continue
        when = store_clock.parse(pushed.get("pushed_at")) or store_clock.parse(record.get("at"))
        if when is None or (moment - when).total_seconds() <= UPLOAD_WINDOW_S:
            return stamp
    return None


def _claim_refusal(console: str, step: str) -> Optional[PipelineRefusal]:
    """`emit`'s claim refusal, turned into the route's, or None when emit refused for another
    reason. Named `send_held` when a conflicting claim belongs to a send whose outcome is
    unknown, `send_in_progress` otherwise."""
    said = _json_line(console, "send_claim")
    if said is None:
        return None
    conflicts = said.get("conflicts") or []
    held = []
    for conflict in conflicts:
        stamp = str(conflict.get("stamp") or "")
        if stamp.startswith(MARKDOWN_CLAIM):
            # A PRICE CHANGE HOLDS THESE CARDS (the round-2 review, F2): named by when it was
            # pressed, and by whether it is running now or waiting for the check.
            return _markdown_blocks(conflict, step)
        record = _read(sends_dir() / stamp) if _STAMP.match(stamp) else {}
        if record and state_of(record) == "unknown":
            held.append(conflict)
    if held:
        first = held[0]
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_held",
            f"{len(first.get('skus') or [])} of these cards are in a send whose result "
            f"TCGplayer has not confirmed (started {_said_time(first.get('started_at'))}). They stay out of "
            f"every send until Banchi checks what is live after the wait. Nothing was {step}.",
        )
    if conflicts:
        first = conflicts[0]
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_in_progress",
            f"Another send (started {_said_time(first.get('started_at'))}) is already sending "
            f"{len(first.get('skus') or [])} of these cards. Nothing was {step}.",
        )
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "send_in_progress",
        f"The listing counts of {len(said.get('stale') or [])} of these cards moved while this one "
        f"was deciding. Nothing was {step}; press again for what is left.",
    )


def _markdown_blocks(conflict: dict, step: str) -> PipelineRefusal:
    """A send's refusal when a mark-down's claim holds some of its cards."""
    stamp = str(conflict.get("stamp") or "")
    count = len(conflict.get("skus") or [])
    started = store_clock.parse(conflict.get("started_at"))
    pressed = clock(started) if started is not None else "earlier"
    claim = Store().read().send_claims.get(stamp)
    if claim is not None and claim.live and _claim_running(claim):
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_in_progress",
            f"The price change pressed at {pressed} is being sent to TCGplayer now, and it holds "
            f"{count} of these cards. Nothing was {step}.",
        )
    wait = _markdown_wait(claim, stamp[len(MARKDOWN_CLAIM):])
    after = f"after {clock(wait)}" if wait is not None else "after the wait"
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "price_change_held",
        f"{count} of these cards are in the price change pressed at {pressed}, and TCGplayer "
        f"has not confirmed it. They stay out of every send until Banchi checks what is live "
        f"{after}. Nothing was {step}.",
    )


def _named_cards(notes: Sequence[dict]) -> str:
    """The first five cards of `notes` by name, then how many more. Semicolons set the names apart, since a
    card's name may hold a comma."""
    names = [str(note.get("name") or note.get("sku")) for note in notes]
    return "; ".join(names[:5]) + (f"; and {len(names) - 5} more" if len(names) > 5 else "")


def _trimmed_words(trimmed: list) -> str:
    """The cards the live guard held back, by name, as one sentence (R4 F5)."""
    if not trimmed:
        return ""
    had = "TCGplayer already had them"
    if any(trim.get("bought") for trim in trimmed):
        had += " or an order has bought them"
    return f" {len(trimmed)} held back: {had} ({_named_cards(trimmed)})."


def _unfiled_notes(console: str) -> List[dict]:
    """The new prices `emit` left out because TCGplayer's row for the card has no file to ride in."""
    left = (_json_line(console, "send_prices") or {}).get("left") or []
    return [note for note in left if note.get("why") in (sendguard.LEFT_NO_FILE, sendguard.LEFT_NO_GAME)]


def _unfiled_words(console: str) -> str:
    """Those prices, counted and named by their cause, with the next step, as sentences."""
    notes = _unfiled_notes(console)
    said = ""
    for why, cause in (
        (sendguard.LEFT_NO_FILE, "TCGplayer's file for {} does not match the file Banchi writes"),
        (sendguard.LEFT_NO_GAME, "Banchi files no game for {}"),
    ):
        group = [note for note in notes if note.get("why") == why]
        if not group:
            continue
        one = len(group) == 1
        said += (
            f" {len(group)} new price{'' if one else 's'} cannot go, because "
            f"{cause.format('that card' if one else 'those cards')} ({_named_cards(group)}). "
            f"Change {'it' if one else 'them'} at TCGplayer."
        )
    return said


def _unfiled_refusal(console: str, trimmed: list, step: str) -> Optional["PipelineRefusal"]:
    """A press that sent nothing and left a new price with no file, or None: the copies on the list
    being at TCGplayer already is not the answer for that price."""
    notes = _unfiled_notes(console)
    if not notes:
        return None
    refusal = PipelineRefusal(
        HTTPStatus.CONFLICT,
        "not_sendable",
        f"Nothing was {step}.{_trimmed_words(trimmed)}",
        {"detail": "; ".join(str(note.get("name") or note.get("sku")) for note in notes)},
    )
    #: A press that had nothing else to send: a held suggestion is named on it (`_send`).
    refusal.names_held = True
    return _with_beside(refusal, console)


def _beside_words(console: str, gone_too: bool = True) -> str:
    """The new prices with no file, the take-offs already outstanding, the cards the store no longer has (with
    `gone_too`) and the cards held for a disputed read, named beside whatever a press with nothing to send answers."""
    said = _unfiled_words(console)
    waiting = (_json_line(console, "send_outstanding") or {}).values()
    if waiting:
        said += f" {', '.join(sorted(map(str, waiting)))}: a take-off is already outstanding, so no second one was written."
    gone = _gone_names(console) if gone_too else []
    if gone:
        said += f" {resolve.gone_sentence(gone, apart=True)}"
    unjoined = _unjoined_places(console)
    if unjoined:
        said += f" Not sent, because a batch has to be joined again: {'; '.join(unjoined)}."
    disputed = _disputed_names(console)
    if disputed:
        # A CARD'S NAME MAY HOLD A COMMA, so the names are set apart by semicolons.
        said += f" Held back, because a name read from a photo does not match: {'; '.join(disputed)}."
    return said


def _unjoined_places(console: str) -> List[str]:
    """The cards a send of several batches left out until a join, off emit's `send_unjoined` line."""
    return list((_json_line(console, "send_unjoined") or {}).get("places") or [])


def _unjoined_batches(console: str) -> List[dict]:
    """The same cards by batch, each with what its Join Again press needs."""
    return list((_json_line(console, "send_unjoined") or {}).get("batches") or [])


def _with_beside(refusal: "PipelineRefusal", console: str) -> "PipelineRefusal":
    """`refusal` with `_beside_words` after its message. The Send card draws a `not_sendable` message in the open and
    its `detail` in the fold, so there the cards the store no longer has go on a line of the detail. Every other
    code's message is itself the fold's text. `data.no_file` carries the SKUs of the new prices that have no file, so
    the screen takes exactly those off its counts and never reads them out of the words. `data.no_game` carries the ones
    among them that Banchi files no game for, so each list that names a card says its own cause."""
    folded = refusal.code == "not_sendable"
    refusal.args = (f"{refusal.args[0]}{_beside_words(console, gone_too=not folded)}",)
    unfiled = _unfiled_notes(console)
    if unfiled:
        refusal.data = dict(refusal.data or {}, no_file=[str(note.get("sku")) for note in unfiled])
    gameless = [str(note.get("sku")) for note in unfiled if note.get("why") == sendguard.LEFT_NO_GAME]
    if gameless:
        refusal.data = dict(refusal.data or {}, no_game=gameless)
    gone = _gone_names(console) if folded else []
    if gone:
        lines = [(refusal.data or {}).get("detail"), resolve.gone_sentence(gone)]
        refusal.data = dict(refusal.data or {}, detail="\n".join(line for line in lines if line))
    return refusal


def _empty_reasons(empty: dict, trimmed: list, step: str) -> "PipelineRefusal":
    """An empty send's refusal, one sentence per reason it had (R6-9). The Send card draws this
    as its title, so every fact is in the title and none only behind the fold (R6-2)."""
    price = int(empty.get("needs_price") or 0)
    cut = int(empty.get("under_cut_off") or 0)
    live = int(empty.get("live") or 0)
    capped = int(empty.get("capped") or 0)
    bought = int(empty.get("bought") or 0)
    code = "needs_price" if price else "under_cut_off" if cut else "nothing_to_send"
    # THE NAMES ARE EMIT'S OWN, off its `send_empty` line (R7 F4), so the count and the names are
    # one list and a card is never both "needs a price" and "already live".
    gone = [str(name) for name in empty.get("live_names") or []]
    owed = [str(name) for name in empty.get("bought_names") or []]

    def shown(names: list) -> str:
        return f" ({_named_cards([{'name': name} for name in names])})" if names else ""

    # THE REASONS, FOR THE SEND CARD'S TITLE (R6-2). The server's sentence is the detail behind
    # "What the server said" (D269), so the title is worded on the screen from these figures.
    data = {
        "empty": {
            "needs_price": price, "under_cut_off": cut, "live": live, "live_names": gone,
            "capped": capped,
            **({"bought": bought, "bought_names": owed} if bought else {}),
        }
    }
    if price and not (cut or live or capped or bought):
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            code,
            f"Every card on this list needs a price first, so nothing was {step}. Type a price "
            f"on each, then send.",
            data,
        )
    if cut and not (price or live or capped or bought):
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            code,
            f"Every priced card on this list is under the cut-off, and this send lists only the "
            f"cards above it, so nothing was {step}.",
            data,
        )
    said = [f"Nothing was {step}."]
    if price:
        said.append(f"{price} card{'s' if price != 1 else ''} need{'' if price != 1 else 's'} a price first.")
    if cut:
        said.append(
            f"{cut} priced card{'s' if cut != 1 else ''} {'are' if cut != 1 else 'is'} under the "
            f"cut-off, and this send lists only the cards above it."
        )
    if live:
        said.append(f"TCGplayer already had every copy of {live} card{'s' if live != 1 else ''}{shown(gone)}.")
    if capped:
        # THE CAPPED-CARD CLAUSE (D7): a card `--cap` closed had no clause here at all, silently
        # dropped from a title that named every OTHER reason. Never folded into `live` above —
        # a capped card may be pending a reconcile rather than confirmed live.
        said.append(
            f"{capped} card{'s' if capped != 1 else ''} "
            f"{'are' if capped != 1 else 'is'} held at this send's cap."
        )
    if bought:
        said.append(
            f"Orders have bought the copies that could be sent of {bought} "
            f"card{'s' if bought != 1 else ''}{shown(owed)}."
        )
    return PipelineRefusal(HTTPStatus.CONFLICT, code, " ".join(said), data)


def _gone_names(console: str) -> List[str]:
    """Every run's `send_gone` names, in order. A card is its `cid`: one card in two runs counts
    once, two cards with one name count twice (`_json_line` reads only the last line)."""
    seen: set = set()
    names: List[str] = []
    for line in console.splitlines():
        line = line.strip()
        if '"send_gone"' not in line:
            continue
        try:
            said = json.loads(line).get("send_gone") or {}
        except (ValueError, AttributeError):
            continue
        said_names = said.get("names") or []
        cids = said.get("cids") or said_names  # a line with no cids: the name is all there is
        for key, name in zip(cids, said_names):
            if key not in seen:
                seen.add(key)
                names.append(name)
    return names


def _empty_send_refusal(console: str, trimmed: list, step: str, code: int = 1) -> "PipelineRefusal":
    """`_empty_refusal`, with the cards a store-backed run could not send named beside it."""
    return _with_beside(_empty_refusal(console, trimmed, step, code), console)


def _disputed_names(console: str) -> List[str]:
    """The cards `emit` held back for a disputed read, off its one `send_disputed` line."""
    return [str(name) for name in (_json_line(console, "send_disputed") or {}).get("names") or []]


def _disputed_copies(console: str) -> int:
    """How many copies those names stand for, off the same line."""
    return int((_json_line(console, "send_disputed") or {}).get("copies") or 0)


def _said_for(step: str, words: str) -> str:
    """A pricing step's sentence, in the word of what was pressed: a refused file write wrote nothing."""
    return words.replace("nothing was sent", f"nothing was {step}").replace("Nothing was sent", f"Nothing was {step}")


def _empty_refusal(console: str, trimmed: list, step: str, code: int = 1) -> "PipelineRefusal":
    """Why a press that counted nothing sent nothing, in the owner's words.

    Its own function so the harness can read the mapping without a press (the delta review,
    R3-3), which is the one case that needs it: every card left needs a price first.

    A card the live guard trimmed is named beside any reason (R4 F5), never hidden behind it.
    Where emit printed its `send_empty` line, the title is worded from those reasons (R6-9)."""
    held = _trimmed_words(trimmed)
    refused = _json_line(console, "send_refused") or {}
    said, detail = refused.get("sentence"), refused.get("detail")
    if said:
        said = _said_for(step, said)
        # A RUN THAT HAS TO BE JOINED AGAIN is named as data, so the screen offers that press.
        if join := refused.get("join"):
            return PipelineRefusal(HTTPStatus.CONFLICT, "join_first", said, {"join": join})
        return PipelineRefusal(HTTPStatus.CONFLICT, "not_sendable", said, {"detail": detail} if detail else None)
    empty = _json_line(console, "send_empty")
    if empty and any(int(empty.get(key) or 0) for key in ("needs_price", "under_cut_off", "bought")):
        return _empty_reasons(empty, trimmed, step)
    if merge.ONLY_UNDER_CUT in console:
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "under_cut_off",
            f"Every priced card on this list is under the cut-off, and this send lists only "
            f"the cards above it, so nothing was {step}.{held}",
        )
    if merge.ONLY_UNPRICED in console:
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "needs_price",
            f"Every card on this list needs a price first, so nothing was {step}. Type a "
            f"price on each, then send.{held}",
        )
    if code == 0 or trimmed or merge.NOTHING_NEW in console:
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "nothing_to_send",
            f"Every copy on this list is already at TCGplayer or held back, so nothing "
            f"was {step}.{held}",
        )
    last = (console.strip().splitlines() or [""])[-1]
    if "UnreadableClaim" in console:  # a claim that went unreadable after the pre-check
        print(f"unreadable claim: {last}", file=sys.stderr)
        return PipelineRefusal(
            HTTPStatus.CONFLICT, "claim_unreadable", pipeline_routes.UNREADABLE_CLAIM_SENTENCE
        )
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "write_refused",
        f"The file was not written, so nothing was {step}. {last}",
    )


#: The refusals of a press that had nothing to do. A held or left-out suggestion is named on each (`_name_held`).
EMPTY_SEND_CODES = ("nothing_to_send", "not_live", "copies_in_file", "nothing_to_take_off")


def _prices_left_refusal(console: str, prices: Sequence[dict], left: Sequence[dict], trimmed: list, step: str) -> Optional[PipelineRefusal]:
    """A press whose every named price was left out, and that held no copy to add, refused by why:
    a card that sold out is not live, and a price TCGplayer already shows needs no send. None when
    any named price has another answer, or the guard held copies back. `_beside_words` follow it."""
    named = {row["sku"] for row in prices}
    notes = [note for note in left if str(note.get("sku")) in named]
    gone = [note for note in notes if note.get("why") == sendguard.LEFT_NOT_LIVE]
    same = [note for note in notes if note.get("why") == sendguard.LEFT_ALREADY]
    if trimmed or not named or len(gone) + len(same) != len(named):
        return None
    said = []
    if gone:
        one = len(gone) == 1
        said.append(
            f"{_named_cards(gone)} {'is' if one else 'are'} not live at TCGplayer, "
            f"so {'its price' if one else 'their prices'} cannot change."
        )
    if same:
        said.append(f"TCGplayer already shows the price of {_named_cards(same)}.")
    message = f"Nothing was {step}. {' '.join(said)}{_beside_words(console)}"
    data = {"left": [dict(note) for note in gone or same]}
    if gone:
        return PipelineRefusal(HTTPStatus.CONFLICT, "not_live", message, data=data)
    return PipelineRefusal(HTTPStatus.CONFLICT, "nothing_to_send", message, data=data)


def _file_written(record: dict) -> str:
    """An earlier file, named by its day and time: it may be days old."""
    at = store_clock.parse(record.get("at"))
    if at is None:
        return "a file written earlier"
    day = store_clock.central_day(at)
    return f"the file written {day:%b} {day.day} at {clock(at)}"


def _held_skus() -> Optional[Set[str]]:
    """The SKUs the owner holds off TCGplayer (D100). None when the prices file cannot be read:
    the press then goes on to `emit`, which refuses it by name."""
    try:
        holds = corpus.Corpus.read().holds_for_run(None).withheld()
    except (OSError, ValueError):
        return None
    return {sku for sku, hold in holds.items() if hold.reason in decisions.WITHHOLD_REASONS}


def _waiting_take_refusal(receipts, beside: str, step: str) -> Optional[PipelineRefusal]:
    """A held card's take-off that already waits is why a press takes nothing off: named by where
    the newest one sits, a file or a send, never as nothing to take off. None when none waits.
    `data.take` tells the screen the refusal speaks of a take-off, not of copies to add."""
    held = _held_skus() or set()
    for stamp, record in receipts:
        if not held & _outstanding_takes([(stamp, record)]):
            continue
        state = state_of(record, store_clock.now())
        if record.get("kind") == KIND_DOWNLOAD and not _uncertain(record):
            return PipelineRefusal(
                HTTPStatus.CONFLICT,
                "copies_in_file",
                f"Nothing was {step}. The take-off is in {_file_written(record)}, and TCGplayer has not confirmed that file.{beside}",
                data={"take": True, "file_at": record.get("at")},
            )
        if state == "sending":
            return PipelineRefusal(
                HTTPStatus.CONFLICT,
                "send_in_progress",
                f"A send to TCGplayer is already running, so nothing was {step}.{beside}",
                data={"take": True},
            )
        if state == "waiting" and not _turned_away(record):
            return PipelineRefusal(
                HTTPStatus.CONFLICT,
                "already_sent",
                f"Nothing was {step}. The take-off was already sent, and Banchi has not checked TCGplayer since.{beside}",
                data={"take": True},
            )
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_held",
            f"Nothing was {step}. TCGplayer has not confirmed the take-off of an earlier send, and Banchi checks it after the wait.{beside}",
            data={"take": True},
        )
    return None


def _earlier_file_refusal(runs_named: Set[str], beside: str, step: str) -> Optional[PipelineRefusal]:
    """Copies this press would send sit in a file written earlier that TCGplayer has not
    confirmed: say so, never that TCGplayer has them. `beside` is what else the press left out
    (held back, a take-off outstanding), still said after it. None when no such file holds a run's copies."""
    now = store_clock.now()
    for _stamp, record in _receipts():
        if (
            record.get("kind") == KIND_DOWNLOAD
            and record.get("copies")
            and runs_named & set(record.get("runs") or [])
            and state_of(record, now) in ("written", "short")
        ):
            return PipelineRefusal(
                HTTPStatus.CONFLICT,
                "copies_in_file",
                f"Nothing was {step}. Copies on this list are in {_file_written(record)}, and TCGplayer has not confirmed that file.{beside}",
                data={"file_at": record.get("at")},
            )
    return None


def _nothing_held_refusal(console: str, payload: dict, offered: bool, trimmed: list, step: str) -> Optional[PipelineRefusal]:
    """A press of take-offs alone that found no held card for sale at its own live read, with a run
    loaded or not. `offered` says the screen had a take-off to press: a press with no run, or one
    whose held cards the store named before the read. A press that held a copy back, or named a
    price, held more than take-offs. A held card no send can file may still be for sale, so the
    sentence then speaks only of what Banchi can take off."""
    if not offered or trimmed or payload.get("prices") or _json_line(console, "send_outstanding"):
        return None
    unfiled = bool(_held_take_offs(Store().read(), _receipts())[1])
    said = (
        "TCGplayer shows no copy of a held card for sale that Banchi can take off."
        if unfiled
        else "TCGplayer shows no copy of a held card for sale, so there is nothing to take off."
    )
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "nothing_to_take_off",
        f"Nothing was {step}. {said}{_beside_words(console)}",
        data={"unfiled": unfiled},
    )


def _held_take_offs(snapshot, receipts) -> Tuple[List[dict], List[dict]]:
    """`(takes, unfiled)`, each `[{sku, name, copies, set, number, condition}]` (the last three where the store's SKU list
    holds the SKU): the held SKUs with copies live, by the
    store's reckoning (D100). `takes` are the ones the next press takes off, for the send card's
    count and for a press with no run. `unfiled` are of a Product Line Banchi files no list for,
    so no send takes them off (`cli/cmd_emit.py:_takeoffs`) and the card says so. A SKU the
    store's SKU list does not hold counts as a take: the press reads its line off the live export.

    THE STORE'S `live` IS A SCREEN'S COUNT AND NEVER THE ROW'S SIZE: it already moves on a sale,
    and the press sizes each take-off off its own fresh read (`cli/cmd_emit.py:_takeoffs`). A SKU
    with a take-off outstanding is owed no more. Nothing held costs no statement, and the cost
    past that is one read each of the listings, the cards and the SKU list.

    A prices file that cannot be read names no held card, so both lists are empty. A press
    still reaches `emit`, which refuses it by name.
    """
    held = sorted(_held_skus() or ())
    if not held:
        return [], []
    inventory = snapshot.inventory
    inventory.listings.load(held)
    outstanding = _outstanding_takes(receipts)
    live = {}
    for sku in held:
        listing = inventory.listings.get(sku)
        if listing is not None and int(listing.live) > 0 and sku not in outstanding:
            live[sku] = int(listing.live)
    names: Dict[str, str] = {}
    for _key, (sku, name) in inventory.cards.select_in(("sku", "name"), "sku", live):
        if name:
            names.setdefault(sku, name)
    snapshot.skus.entries.load(live)
    takes: List[dict] = []
    unfiled: List[dict] = []
    for sku, copies in live.items():
        listed = snapshot.skus.entries.get(sku)
        filed = listed is None or games.game_for_product_line(listed.product_line) is not None
        name = names.get(sku) or (listed.product_name if listed is not None else None) or sku
        # THE LINE THAT NAMES IT BEFORE THE PRESS tells two printings or conditions of one card apart.
        facts = {} if listed is None else {"set": listed.set_name, "number": listed.number, "condition": listed.condition}
        (takes if filed else unfiled).append({"sku": sku, "name": name, "copies": copies, **facts})
    return takes, unfiled


def do_send(payload: dict) -> dict:
    """`POST /pipeline/send` — read what is live, write the file, send it, make it live.

    `runs` names the runs whose copies go (the worklist's own list). `download: true` stops
    after the write and records a receipt the screen names as "written, not confirmed".
    `split_threshold` is honoured on a download only: a send is one file.

    `revision` is the digest of the typed prices the screen read. Prices saved since are prices that screen never showed,
    so the press refuses `corpus_moved`: at once, before anything is read or written, and again where `emit` reads the
    prices, before anything is sent. Absent means "did not read one", as `PUT /pricing` has it.

    `press_id` is the screen's own name for this press. The receipt gives it back, and `GET /pipeline/sends` names it
    while the press runs, so a screen whose answer was lost can find what became of it.
    """
    with _marks_not_sent():
        return _do_send(payload)


def _do_send(payload: dict) -> dict:
    wanted = payload.get("runs")
    if not isinstance(wanted, list):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "runs_required", "Send a non-empty `runs` list."
        )
    pipeline_routes.refuse_oversize_runs(wanted)
    download = bool(payload.get("download"))
    press_id = payload.get("press_id")
    # ONLY AN ID'S SHAPE IS STORED: it is written into the receipt and sent to every screen.
    press_id = press_id if isinstance(press_id, str) and 0 < len(press_id) <= 64 else None
    payload = dict(payload, prices=_named_prices(payload), moves=_named_moves(payload), press_id=press_id)
    # NO RUN IS ENOUGH FOR TWO THINGS ONLY: named prices, each a price-only row on a listing that
    # is already live (`_checked_prices` gates them), and a held card still for sale, whose take-off
    # needs no run (D100). Neither has a copy for a run to carry.
    if not wanted and not payload["prices"]:
        pipeline_routes._refuse_lost_prices()  # a lost file holds no card, which is not "nothing to take off"
        receipts = _receipts()
        # A FILE THAT CANNOT BE READ goes on to `emit`, which names it and says how to restore it.
        if _held_skus() is not None and not _held_take_offs(Store().read(), receipts)[0]:
            # A TAKE-OFF THAT ALREADY WAITS SAYS SO: another tab, or a second Download, pressed it first.
            raise _waiting_take_refusal(receipts, "", "written" if download else "sent") or PipelineRefusal(
                HTTPStatus.BAD_REQUEST, "runs_required", "Send a non-empty `runs` list."
            )
    if not download and not bool(payload.get("confirm")):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "A send reaches TCGplayer and makes copies live, so it needs your confirmation. Nothing was sent.",
        )
    directories = [pipeline_routes._open_run(str(name)) for name in wanted]
    with _press("listing", press_id):
        # BEFORE THE REFRESH, which can write the price file itself: its `revision` then moves under the screen's own send.
        shown = _shown_prices(payload, "written" if download else "sent")
        # ONE PRESS, ONE DAY. A child that read its own clock after midnight would refresh and send a price never shown.
        judged_at = store_clock.judging_moment()
        refreshed = pipeline_routes.refresh_before_send(
            [d.name for d in directories], progress=lambda *_: files.mark_activity(), now=judged_at
        )
        return _send(payload, directories, download, judged_at, refreshed, shown)


def _shown_prices(payload: dict, step: str) -> Optional[str]:
    """Refuse `corpus_moved` a press whose `revision` is not the price file's: the screen did not show what it would send.

    Returns what that screen showed (`corpus.typed_digest`), which `emit` holds its own later read to, or None where
    the press names no revision. One lock over both reads, so no save lands between them.
    """
    offered = payload.get("revision")
    if not isinstance(offered, str) or not offered:
        return None
    with files.exclusive(files.inventory_dir()):
        current = pipeline_routes._corpus_revision()
        if current and offered != current:
            raise _prices_moved(step)
        try:
            return corpus.typed_digest(corpus.Corpus.read())
        except (OSError, ValueError):
            return None  # `emit` refuses the press by name


def _prices_moved(step: str) -> PipelineRefusal:
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "corpus_moved",
        f"{pipeline_routes._MOVED_SINCE_READ} Nothing was {step}. Read the prices again, then press again.",
    )


def _named_prices(payload: dict) -> List[dict]:
    """The price changes the SCREEN named, validated: `[{sku, price, was}]` (round 6, B1 and B2),
    each with `"source": "suggested"` when it is a kept suggestion (and no source otherwise).

    THE ORCHESTRATOR'S RULING ON THE OWNER'S WORDS: only a SKU the owner typed a price for on
    the worklist rides a send as a price row, and the screen sends the ones its button counted.
    `was` is the live price the screen drew beside it. Refused by name when malformed, because
    each value reaches a child process's input.
    """
    named = payload.get("prices")
    if named is None:
        return []
    if not isinstance(named, list) or len(named) > pipeline_routes.MAX_QUANTITIES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "prices_invalid",
            f"`prices` must be a list of at most {pipeline_routes.MAX_QUANTITIES} "
            f"{{sku, price, was}} objects.",
        )
    out: List[dict] = []
    for row in named:
        sku = str((row or {}).get("sku") or "") if isinstance(row, dict) else ""
        try:
            price = tcgcsv.parse_price(str(row.get("price") or "")) if sku else None
            was_text = row.get("was") if sku else None
            was = None if was_text in (None, "") else tcgcsv.parse_price(str(was_text))
        except (ArithmeticError, ValueError):
            price = None
        if not sku.isdigit() or price is None or price <= 0:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "prices_invalid",
                "Each named price needs a TCGplayer id and a price above zero.",
            )
        # A SKU NAMED TWICE HAS NO ONE PRICE: a dict built from the list would keep the last row.
        if any(done["sku"] == sku for done in out):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "prices_invalid",
                f"{sku} is named twice in the named prices. Each card gets one price.",
            )
        source = row.get("source")
        if source not in (None, "", postings.SUGGESTED):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "prices_invalid",
                f"A named price's source is either left out or \"{postings.SUGGESTED}\".",
            )
        out.append(
            {
                "sku": sku,
                "price": tcgcsv.format_price(price),
                "was": None if was is None else tcgcsv.format_price(was),
                **({"source": postings.SUGGESTED} if source == postings.SUGGESTED else {}),
                # The tick on a past-cap suggestion: the boolean `true` only, never a truthy stand-in.
                **({"ticked": True} if row.get("ticked") is True else {}),
            }
        )
    return out


def _named_moves(payload: dict) -> List[dict]:
    """The live copies the BUTTON said a listing row moves, validated: `[{sku, price, copies, was}]`.

    THE OWNER'S RULING, 2026-09-24 (round 7, R6-3): a new copy of a card already live carries
    Banchi's stored price, and the button names every live copy that moves and its new price.
    The server refuses a press that would move live copies the button did not name. `was` is the
    live price the screen showed for the card, as a named price's is (`_named_prices`); `emit`
    leaves the card out when TCGplayer's price is no longer that one. Left out or blank, it
    names no price shown.
    """
    named = payload.get("moves")
    if named is None:
        return []
    if not isinstance(named, list) or len(named) > pipeline_routes.MAX_QUANTITIES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "moves_invalid",
            f"`moves` must be a list of at most {pipeline_routes.MAX_QUANTITIES} {{sku, price}} "
            f"objects.",
        )
    out: List[dict] = []
    for row in named:
        sku = str(row.get("sku") or "") if isinstance(row, dict) else ""
        try:
            price = tcgcsv.parse_price(str(row.get("price") or "")) if sku else None
            was_text = row.get("was") if sku else None
            was = None if was_text in (None, "") else tcgcsv.parse_price(str(was_text))
        except (ArithmeticError, ValueError):
            price = None
        copies = row.get("copies") if sku else None
        # THE COUNT OF LIVE COPIES THE BUTTON SAID MOVE (round 8, R7-3): `emit` refuses when
        # TCGplayer holds another count, so the button never names a count it did not draw.
        counted = isinstance(copies, int) and not isinstance(copies, bool) and copies > 0
        if not sku.isdigit() or price is None or price <= 0 or not counted:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "moves_invalid",
                "Each named move needs a TCGplayer id, a price above zero and a count of live "
                "copies.",
            )
        out.append(
            {
                "sku": sku,
                "price": tcgcsv.format_price(price),
                "copies": int(copies),
                "was": None if was is None else tcgcsv.format_price(was),
            }
        )
    return out


#: Each refused price, in the owner's words. `pipeline/sendguard.py` names the reasons.
_PRICE_REFUSALS = {
    "live_moved": "TCGplayer shows {live} now, not the {shown} this list showed",
    "not_saved": "the saved price is not the {price} the button named",
    "below_floor": "{price} is under the store's floor",
    "not_in_send": "this send does not price that card",
    "move_unnamed": "{copies} live cop{ies} at {live} would move to {price}, and the button did not say so",
    "move_count": "TCGplayer holds {copies} live cop{ies}, and the button counted another number",
}


def _price_refusal(console: str, step: str) -> Optional[PipelineRefusal]:
    """`emit`'s refusal of a named price, as the route's, or None. Names every card. `data.sentence` is the
    pricing step's own words, for a screen with no press that can send these again."""
    said = _json_line(console, "send_prices") or {}
    words = (_json_line(console, "send_refused") or {}).get("sentence")
    return _price_refused(said.get("refused") or [], step, _said_for(step, words) if words else None)


def _price_refused(refused: Sequence[dict], step: str, words: Optional[str] = None) -> Optional[PipelineRefusal]:
    """Refused price notes (`sendguard.PriceNote.as_dict`) as the route's refusal, or None."""
    if not refused:
        return None
    parts = []
    for note in refused:
        sentence = _PRICE_REFUSALS.get(str(note.get("why")), "it cannot be sent as it stands")
        if note.get("why") == "live_moved" and not note.get("shown"):
            sentence = "TCGplayer shows {live} now, and this list showed no live price"
        money = {
            key: (f"${note[key]}" if note.get(key) else "no price")
            for key in ("live", "shown", "price")
        }
        copies = int(note.get("copies") or 0)
        money.update(copies=copies, ies="y" if copies == 1 else "ies")
        parts.append(f"{note.get('name') or note.get('sku')}: {sentence.format(**money)}")
    # THE REFUSED ROWS TRAVEL AS DATA TOO (round 7, R6-1): `{sku, name, why, live, price,
    # copies}` each, so the screen can say "TCGplayer shows $22.03 now. Send $30.00?" and send
    # again with that live price named. The server still refuses if it moved again.
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "price_refused",
        f"{'; '.join(parts)}. Nothing was {step}.",
        data={"refused": [dict(note) for note in refused], **({"sentence": words} if words else {})},
    )


def _refuse_unreadable_claim() -> None:
    """A live claim the store cannot read blocks the press, by name and without the machine's words.

    Its SKUs are unknown, so it could conflict with anything. The keys go to stderr; the screen
    gets one sentence and the release control (`do_release_unreadable`).
    """
    store = Store()
    try:
        # Under the store's flock: a first open of the database sets WAL mode, which fails
        # "database is locked" against a writer, and two presses at once is that writer.
        with files.exclusive(store.directory):
            store.read().send_claims.live()
    except files.UnreadableClaim as exc:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT, "claim_unreadable", pipeline_routes._unreadable_claim_sentence(exc)
        ) from None


def _checked_prices(payload: dict) -> List[dict]:
    """The named prices the server checks against today's reading and the cap: every kept
    suggestion, and, in a press with no run, every typed price too (no new copy rides beside it)."""
    return [row for row in payload["prices"] if row.get("source") == postings.SUGGESTED or not payload["runs"]]


def _refuse_stale_readings(payload: dict, drawn: Any, step: str, judged_at: Optional[datetime] = None) -> None:
    """A press refuses `readings_stale` when a market reading behind a checked price (`_checked_prices`)
    was written on an earlier US Central day than `judged_at` (a send never prices from an export
    older than today). It holds with or without a run: `refresh_before_send` refreshes only where an
    export is old. A price with no reading at all is not this one's to refuse."""
    stale_rows = [
        row
        for row in _checked_prices(payload)
        if (reading := drawn.readings.entries.get(row["sku"])) is not None
        and store_clock.before_today(datetime.fromtimestamp(reading.at, tz=timezone.utc), judged_at)
    ]
    if stale_rows:
        stale = sorted(row["sku"] for row in stale_rows)
        names = [drawn.readings.entries[sku].name or sku for sku in stale]
        behind = names[0] if len(names) == 1 else f"{len(names)} cards ({resolve.a_few(names)})"
        # A CARD WITH NO NAME IS COUNTED, never said by its number, in the line drawn in the open.
        known = [name for sku, name in zip(stale, names) if name != sku]
        named = behind if len(known) == len(names) else f"{len(names)} card{'' if len(names) == 1 else 's'}"
        kept = any(row.get("source") == postings.SUGGESTED for row in stale_rows)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "readings_stale",
            f"The market prices behind {behind} are from an earlier day, and a send needs today's. "
            f"Nothing was {step}. Refresh the prices, then {'keep the suggestions again' if kept else 'press again'}.",
            data={"stale": stale, "sentence": f"{named} {'needs' if len(names) == 1 else 'need'} a price from today."},
        )


def _leave_out_held(payload: dict, directories: Sequence[Path], live_before: Dict[str, int]) -> Tuple[dict, List[str]]:
    """`(payload, held)`: the payload without the kept suggestions on a SKU that is live and held.

    A held SKU's live copies are taken off in a row of their own (`cmd_emit._takeoffs`), and a
    price-only row beside it is what TCGplayer's "Duplicate TCGplayer Id" gate refuses. So the
    suggestion stays out of the file, and the answer names the SKU. A typed price is the owner's
    own choice and is never dropped here. The held test is emit's: a withheld answer with one
    of `decisions.WITHHOLD_REASONS`."""
    kept = {row["sku"] for row in payload["prices"] if row.get("source") == postings.SUGGESTED}
    if not kept:
        return payload, []
    try:
        hold = corpus.Corpus.read().holds_for_run(directories[-1].name if directories else None).withheld()
    except (OSError, ValueError):
        return payload, []  # an unreadable corpus is `emit`'s to refuse by name, with the same answer
    held = sorted(
        sku for sku in kept
        if sku in hold and hold[sku].reason in decisions.WITHHOLD_REASONS and live_before.get(sku, 0) > 0
    )
    if not held:
        return payload, []
    return dict(payload, prices=[row for row in payload["prices"] if row["sku"] not in held]), held


def _keep_server_ticks(payload: dict, kept_ticks: Set[str]) -> dict:
    """ONLY THE SERVER'S KEPT TICK SURVIVES in the payload: a `ticked` flag with no kept tick behind it is dropped,
    so a left-out price is offered again with the tick the server holds and a forged flag reaches no note."""
    return dict(
        payload,
        prices=[
            row if row.get("ticked") is not True or row["sku"] in kept_ticks else {k: v for k, v in row.items() if k != "ticked"}
            for row in payload["prices"]
        ],
    )


def _held_ticks(drawn: Any) -> Set[str]:
    """The SKUs whose tick the server kept and still holds (`worklist.with_ticks`). Empty when the store cannot
    be read: no tick is then held, and the press goes on with none."""
    try:
        book = corpus.Corpus.read()
        wired = worklist.with_ticks(pipeline_routes._live_wire(drawn, book), corpus.read_ticks())
    except (OSError, ValueError) as exc:
        files.log_cause('suggestion ticks', exc)
        return set()
    return {row["sku"] for row in wired if row["source"] == suggest.SOURCE and row["ticked"] is True}


def _why_no_tick(sku: str, ticks: Dict[str, dict]) -> str:
    """Why a row with no tick to go on stays out. `unticked` only where the tick was taken off: the store holds an
    untick, or a press dropped the tick. Else `no_tick`, because nobody need have touched it: a tick the price or the
    asking price has moved away from, one kept with no asking price, a ticks file that will not parse, or none."""
    kept = ticks.get(sku)
    if kept is None:
        return UNTICKED if pipeline_routes.tick_was_dropped(sku) else NO_TICK
    return NO_TICK if kept["on"] else UNTICKED


def _saved_prices_with_no_box(
    payload: dict, skus: Sequence[str], book: Any, prices: Dict[str, Optional[str]], live: Dict[str, int]
) -> Dict[str, dict]:
    """SKU -> `{saved, live, adds}`, for each card of `skus` whose row has no box to tick: its run has copies to add,
    its saved price is not the `live` one TCGplayer shows now, and copies of it are live. `app/src/Pricing.tsx`
    `offerable` draws that box only while the two prices are equal, whatever quantity is typed. `adds` is False on a
    typed quantity of 0: a second press then adds no copy and moves no price. A card with no copy to add keeps its box
    and never sends a saved price, so it is not named. The rows are the worklist's own, which the screen draws."""
    saved: Dict[str, dict] = {}
    for sku in skus:
        answer = book.answers.get(sku)
        if answer is None or answer.is_hold or not prices.get(sku) or live.get(sku, 0) <= 0:
            continue
        try:
            price = tcgcsv.parse_price(str(answer.value))
        except (ArithmeticError, ValueError):
            continue
        shown = Decimal(prices[sku])
        if price is not None and price != shown:
            saved[sku] = {"saved": tcgcsv.format_price(price), "live": tcgcsv.format_price(shown)}
    if not saved or not payload["runs"]:
        return {}
    open_rows = {row["sku"] for row in pipeline_routes.do_pipeline_worklist(payload["runs"])["skus"] if not row.get("at_cap")}
    asked = payload.get("quantities")
    none_typed = {sku for sku, n in asked.items() if n == 0} if isinstance(asked, dict) else set()
    return {sku: dict(said, adds=sku not in none_typed) for sku, said in saved.items() if sku in open_rows}


def _left_row(sku: str, name: str, price: str, now: Optional[str], why: Optional[str], no_box: Dict[str, dict]) -> dict:
    """One `left_out` row, and why the card stayed out. A card with no box on its row is `saved_price` whatever else
    was so, because a tick or another press is no answer to it. No `why`: its suggestion changed or is gone."""
    row = {"sku": sku, "name": name, "price": price, "now": now}
    if sku in no_box:
        return dict(row, why=SAVED_PRICE, **no_box[sku])
    return row if why is None else dict(row, why=why)


def _saved_price_words(row: dict) -> str:
    said = f"{row['name']} was left out. TCGplayer shows ${row['live']} now."
    if not row["adds"]:
        return f"{said} Your saved price is ${row['saved']}, so its row has no tick box. To send a new price, type it."
    return (
        f"{said} Sending again adds its new copies and moves its live copies to your saved price, ${row['saved']}. "
        f"To keep ${row['live']}, type it first."
    )


def _no_tick_words(names: Sequence[str]) -> str:
    """The sentence for cards with no tick held, without its end. It holds for every cause `_why_no_tick` calls `NO_TICK`."""
    rows = "its row shows" if len(names) == 1 else "their rows show"
    return f"Banchi holds no tick for {', '.join(names)} at the prices {rows} now"


def _leave_out(payload: dict, skus: Set[str]) -> dict:
    """The press without the cards `skus`: no price row, no named move of live copies, and no new copy of a card the
    press named a move of. At any other price those copies would move the live ones to a price the button never
    named."""
    held_back = {row["sku"]: 0 for row in payload.get("moves") or [] if row["sku"] in skus}
    asked = payload.get("quantities")
    if held_back and (asked is None or isinstance(asked, dict)):  # any other shape is `_quantity_flags`'s to refuse
        payload = dict(payload, quantities={**(asked or {}), **held_back})
    return dict(
        payload,
        prices=[row for row in payload["prices"] if row["sku"] not in skus],
        moves=[row for row in payload.get("moves") or [] if row["sku"] not in skus],
    )


def _refuse_past_cap(payload: dict, live_path: Path, step: str, drawn: Any) -> Tuple[dict, List[dict], List[dict]]:
    """`(payload, moved, left_out)`: the press the server stands behind, or a refusal.

    THE SERVER NEVER TRUSTS THE CLIENT'S PRICE. Every kept suggestion is rebuilt by the worklist's
    own code (`pipeline_routes._live_wire`) off the store and the live export just fetched. Then,
    in this order, before a receipt exists:
      1. A rebuilt suggestion within `sendguard.drift_allowed` of the drawn price is sent at the REBUILT
         price and named under `moved`. One that moved further, or that has no rebuilt suggestion
         at all, stays out of the press and is named under `left_out`; the rest still go. A press
         left with nothing else to send refuses `suggestion_changed`, naming them.
      2. A named price (the rebuilt one for a kept suggestion) that moves the live price past the
         owner's `policy.limit` (the one `pipeline/suggest.py` sorts by) refuses `suggestion_past_cap`,
         naming each card. It is measured on the price in the FRESH live read, never on the `was` the
         screen drew. A row the send marks `ticked` AND whose tick the server kept and still holds
         (`worklist.with_ticks`: same group, within the drift) is not refused (spec: a bigger move needs a tick).
      3. A suggestion with no tick to go on stays out, named under `left_out`, because the screen that sent it may
         not have seen what became of the tick: a kept untick that still holds, or a Needs you row marked `ticked`
         with no kept tick that holds. `why` says whether the tick was taken off (`_why_no_tick`). A press left
         with nothing refuses `suggestion_unticked`, and names the rows with no tick held under `no_tick`.
         Such a row is not judged by 2: no tick can let its price go, so it stays out and the rest go.
    A card left out by 1 or 3 whose row has no box to tick is `saved_price` (`_saved_prices_with_no_box`).
    A card left out by 1 or 3 keeps its new copies back (`_leave_out`). A refusal made after a card was left out
    carries it under `left_out`.
    """
    checked = {row["sku"]: (row["price"], row["was"]) for row in _checked_prices(payload)}
    if not checked:
        # Nothing is checked, but a note built from a row still reads its `ticked`: only a server-held tick survives.
        held = _held_ticks(drawn) if any(r.get("ticked") is True for r in payload["prices"]) else set()
        return _keep_server_ticks(payload, held), [], []
    suggested = {r["sku"] for r in payload["prices"] if r.get("source") == postings.SUGGESTED}
    kept = {sku: named for sku, named in checked.items() if sku in suggested}
    try:
        book = corpus.Corpus.read()
    except (OSError, ValueError) as exc:
        # THE SAVED PRICES ARE NOT THE LIVE READ: the press says of them what `emit` says of the same file.
        said, detail = cmd_emit.prices_unreadable(exc)
        raise PipelineRefusal(HTTPStatus.CONFLICT, "not_sendable", said, {"detail": detail}) from None
    try:
        limit = suggest.check_setting(book.limit, suggest.DEFAULT_LIMIT, "limit")
        fresh = tcgcsv.read_export(live_path)
        prices = sendguard.live_prices(fresh.rows)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        files.log_cause('suggestion cap', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "live_check_failed",
            f"Banchi could not check these suggestions because {files.plain_cause(exc)}, so nothing was {step}. Try again.",
        ) from None
    # The rebuilt rows carry the kept ticks as the screen reads them (`worklist.with_ticks`): `ticked` is True
    # only where a tick the owner pressed still holds in this group and within the drift.
    ticks = corpus.read_ticks()
    wired = worklist.with_ticks(pipeline_routes._live_wire(drawn, book), ticks)
    rebuilt = {row["sku"]: row["price"] for row in wired if row["source"] == suggest.SOURCE}
    kept_ticks = {row["sku"] for row in wired if row["source"] == suggest.SOURCE and row["ticked"] is True}
    unticks = {row["sku"] for row in wired if row["source"] == suggest.SOURCE and row["ticked"] is False}
    # A Needs you row goes on a tick alone, so there a `ticked` flag with no kept tick behind it cannot send.
    needs_tick = {row["sku"] for row in wired if row["source"] == suggest.SOURCE and row.get("group") == "needs_you"}
    names = {tcgcsv.sku_cell(row): row.get(tcgcsv.NAME_COLUMN) for row in fresh.rows}
    no_box = _saved_prices_with_no_box(payload, sorted(kept), book, prices, sendguard.live_by_sku(fresh.rows, fresh.header))
    moved: List[dict] = []
    left_out: List[dict] = []
    sending: Dict[str, str] = {}
    for sku, (price, _) in sorted(kept.items()):
        named = tcgcsv.format_price(price)
        now = rebuilt.get(sku)
        if now is None or not sendguard.drift_allowed(Decimal(named), Decimal(tcgcsv.format_price(now))):
            left_out.append(_left_row(sku, names.get(sku) or sku, named, now, None, no_box))
        elif tcgcsv.format_price(now) != named:
            sending[sku] = tcgcsv.format_price(now)
            moved.append({"sku": sku, "name": names.get(sku) or sku, "was": named, "price": sending[sku]})
    out = {row["sku"] for row in left_out}
    if out:
        rest = _leave_out(payload, out)
        if not rest.get("runs") and not rest["prices"] and not rest["moves"]:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "suggestion_changed",
                f"Banchi's suggestion changed for {', '.join(row['name'] for row in left_out)} since you loaded this list. "
                f"Nothing was {step}. Read the prices again.",
                data={"changed": sorted(out)},
            )
        payload = rest
    if sending:
        # THE MOVE OF LIVE COPIES GOES AT THE FRESH PRICE TOO, or `emit` reads it as a move the button did not name.
        for key in ("prices", "moves"):
            payload = dict(
                payload,
                **{key: [dict(row, price=sending[row["sku"]]) if row["sku"] in sending else row for row in payload.get(key) or []]},
            )
    checked = {row["sku"]: (row["price"], row["was"]) for row in _checked_prices(payload)}
    # A past-cap suggestion goes on the owner's tick, and the tick is the SERVER'S: the client's `ticked` flag
    # only names the row, and a flag with no kept tick that still holds behind it exempts nothing.
    ticked = {row["sku"] for row in payload["prices"] if row.get("ticked") is True} & kept_ticks
    unticked = {
        row["sku"] for row in payload["prices"]
        if row.get("source") == postings.SUGGESTED
        and (row["sku"] in unticks or (row.get("ticked") is True and row["sku"] in needs_tick - kept_ticks))
    }
    payload = _keep_server_ticks(payload, kept_ticks)
    gone = [
        _left_row(row["sku"], names.get(row["sku"]) or row["sku"], row["price"], None, _why_no_tick(row["sku"], ticks), no_box)
        for row in payload["prices"] if row["sku"] in unticked
    ]
    over = sendguard.suggestions_past_cap(
        {s: v for s, v in checked.items() if s not in ticked and s not in unticked}, prices, limit, names
    )
    if over:
        far = f"more than {int(limit * 100)}% from"
        if len(over) <= 3:
            said = "; ".join(f"{note.name or note.sku}: ${note.price} is {far} the ${note.live} TCGplayer shows" for note in over)
        else:
            said = (
                f"{len(over)} prices are {far} what TCGplayer shows, among them "
                f"{resolve.a_few([note.name or note.sku for note in over])}"
            )
        left = left_out + gone
        refused = [note.as_dict() for note in over]
        one = len(over) == 1
        # A TICK EXEMPTS ONLY A KEPT SUGGESTION, and a new read keeps a typed price: a typed one has to change.
        within = f"within {int(limit * 100)}% of what TCGplayer shows"
        typed = sum(note.sku not in suggested for note in over)
        if not typed:
            next_step = f"Tick {'its row' if one else 'each row'} to send that price, or read the prices again."
        elif typed == len(over):
            next_step = f"Type {'a price' if one else 'each price'} {within}, then press again."
        else:
            next_step = f"Tick each suggested row to send its price, and type each other price {within}."
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "suggestion_past_cap",
            f"{said}. Nothing was {step}.",
            data={
                "refused": refused,
                "sentence": (
                    f"{_named_cards(refused)} {'moves' if one else 'move'} {far} the price TCGplayer shows. "
                    f"{next_step}"
                ),
                **({"left_out": left} if left else {}),
            },
        )
    if unticked:
        rest = _leave_out(payload, unticked)
        if not rest.get("runs") and not rest["prices"] and not rest["moves"]:
            taken = [row["name"] for row in gone if row["why"] == UNTICKED]
            none = [row for row in gone if row["why"] == NO_TICK]
            said = []
            if taken:
                ticks_were = "The tick on" if len(taken) == 1 else "The ticks on"
                said.append(f"{ticks_were} {', '.join(taken)} {'was' if len(taken) == 1 else 'were'} taken off since you loaded this list.")
            if none:
                said.append(f"{_no_tick_words([row['name'] for row in none])}.")
            again = f" and tick {'it' if len(gone) == 1 else 'them'}" if none else ""
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "suggestion_unticked",
                f"{' '.join(said)} Nothing was {step}. Read the prices again{again}.",
                data={
                    "changed": sorted(unticked),
                    "no_tick": sorted(row["sku"] for row in none),
                    **({"left_out": left_out} if left_out else {}),
                },
            )
        payload = rest
        moved = [row for row in moved if row["sku"] not in unticked]
        left_out += gone
    return payload, moved, left_out


def _send(
    payload: dict,
    directories: Sequence[Path],
    download: bool,
    judged_at: datetime,
    refreshed: Optional[dict] = None,
    shown: Optional[str] = None,
) -> dict:
    step = "written" if download else "sent"
    _refuse_unreadable_claim()

    # 1-2. THE GATE. Refuses before anything is written.
    # The suggestions rebuild from the store as the screen drew it: the fetch below rewrites the
    # live readings, and a suggestion must not be confirmed off the very export it is sent into.
    drawn = Store().read()
    _refuse_stale_readings(payload, drawn, step, judged_at)
    # WAS THERE A TAKE-OFF TO PRESS? Asked before the fetch settles the store to what TCGplayer shows.
    offered = not directories or bool(_held_take_offs(drawn, _receipts())[0])
    live_name, live_path = _fetch_live(step)
    _reconcile(live_path, step)
    live_before = _live_quantities(live_path, step)
    _settle_old_takes(live_before)
    payload, moved, left_out = _refuse_past_cap(payload, live_path, step, drawn)
    payload, held = _leave_out_held(payload, directories, live_before)
    # A HELD SKU'S SUGGESTION IS NOT IN THE FILE, so it is named under `held` alone (`left_out` rows
    # already left the payload before `_leave_out_held` read it).
    moved = [row for row in moved if row["sku"] not in held]
    # NO PRICE WAIT (removed in round 4). A mark-down's `reprice apply --write` writes its new
    # price into the price file, so a listing row carries the new price, never the old one.
    # WHAT THE PRESS MAY SAVE ONCE IT IS LIVE: each kept suggestion and typed price, and the answer it would replace.
    kept = {row["sku"]: row["price"] for row in payload["prices"] if row.get("source") == postings.SUGGESTED}
    typed = {row["sku"]: row["price"] for row in payload["prices"] if not row.get("source")}
    answers = _saved_answers({**typed, **kept})

    # 3. THE WRITE, INTO THIS PRESS'S OWN DIRECTORY, BEHIND THE GUARD AND THE CLAIM.
    stamp = _new_stamp()
    _RUNNING["stamp"] = stamp
    directory = sends_dir() / stamp
    record = {
        "stamp": stamp,
        "kind": KIND_DOWNLOAD if download else KIND_SEND,
        "at": store_clock.iso(store_clock.now()),
        # THE PRESS'S OWN MOMENT TO THE NANOSECOND, the tiebreak for two presses in one second
        # (`_press_order`). This server runs one press at a time (`_press`), so it only rises.
        "pressed_ns": time.time_ns(),
        # THE SCREEN'S NAME FOR THE PRESS, AND WHAT IT DID TO THE KEPT SUGGESTIONS, in the receipt's first write: the
        # answer that says both may never arrive, and the screen then reads them here.
        "press_id": payload.get("press_id"),
        "suggestions": {"held": held, "moved": moved, "left_out": left_out},
        "runs": [d.name for d in directories],
        # A SEND OF KEPT SUGGESTIONS ALONE NAMES NO RUN.
        "run": sorted(d.name for d in directories)[-1] if directories else None,
        "phase": PHASE_DECIDING,
        "holder": _holder(),
        # THE BASELINE, WRITTEN BEFORE ANY COPY IS COUNTED (the round-2 review, F4). Every SKU
        # TCGplayer held at the read, and how many; a SKU not named held none. A press that
        # dies after `emit` counts its copies still leaves the check the figure to measure
        # from, where the round-2 receipt left it nothing and the check read zero.
        "live_export": live_name,
        "live_seen": {sku: n for sku, n in sorted(live_before.items()) if n > 0},
        # WHETHER A PRICE REFRESH RAN BEFORE THIS PRESS, and the day its prices come from
        # (`pipeline_routes.refresh_before_send`). A refused refresh makes no receipt at all.
        "refresh": refreshed,
    }
    # WRITTEN BEFORE `emit` RUNS, so a server that dies after emit counted the copies leaves a
    # receipt naming them rather than a claim nobody can see.
    _write(directory, record)
    try:
        answer = _write_and_send(payload, directories, download, record, live_path, live_before, offered, judged_at, shown)
        notes = _suggestion_notes(record)
        if not download and record.get("phase") == PHASE_DONE:
            _keep_typed_prices(typed, answers, record)
            _forget_sent_ticks(record, _keep_suggested_prices(kept, answers, record))
        return dict(answer, **notes)
    except Exception as caught:  # noqa: BLE001 — every failure after the receipt ends known
        if isinstance(caught, PipelineRefusal):
            if (held or left_out) and caught.code in EMPTY_SEND_CODES:
                _name_held(caught, held, _names(live_path), left_out)
            else:
                if held and getattr(caught, "names_held", False):
                    _name_held(caught, held, _names(live_path))
                if left_out:
                    # ANY OTHER REFUSAL NAMES THEM TOO: the next read unticks their boxes, and nothing else would say so.
                    caught.data = dict(caught.data or {}, left_out=left_out)
        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)


def _suggestion_notes(record: dict) -> dict:
    """WHAT THE PRESS DID TO THE KEPT SUGGESTIONS, by key, each absent when none: `held` (left out, live and held),
    `moved` (sent at the fresh price) and `left_out` (changed past `sendguard.drift_allowed`, or gone). A SKU `emit`
    left out (its price already shown, no copy live, moved at TCGplayer) went at no fresh price."""
    said = record.get("suggestions") or {}
    unsent = {str(note.get("sku")) for note in record.get("prices_left") or []}
    moved = [row for row in said.get("moved") or [] if row["sku"] not in unsent]
    notes = (("held", said.get("held")), ("moved", moved), ("left_out", said.get("left_out")))
    return {key: value for key, value in notes if value}


def _saved_answers(skus) -> Optional[dict]:
    """SKU -> the store's saved answer for it now, or None where the price file cannot be read."""
    try:
        book = corpus.Corpus.read()
    except (OSError, ValueError):
        return None  # `emit` refuses the press by name
    return {sku: book.answers.get(sku) for sku in skus}


def _keep_suggested_prices(kept: Dict[str, str], before: Optional[dict], record: dict) -> List[str]:
    """A KEPT SUGGESTION THAT WENT LIVE IS ITS CARD'S PRICE (D273), so the next copy lists at it and no
    older price comes back. Returns the SKUs that went. Only a published send calls this, so a press
    that was refused or that failed saves nothing. A hold is never written over, nor an answer somebody
    saved while the press ran. A failure to save never fails a send that is already made.

    IT IS MARKED AS A SUGGESTION (`corpus.Answer.source`), never a price the owner typed. A price he typed at
    the same figure stays his."""
    went = _went(record) & set(kept)
    if went and before is not None:
        _save_sent({sku: kept[sku] for sku in went}, before, postings.SUGGESTED)
    return sorted(went)


def _keep_typed_prices(typed: Dict[str, str], before: Optional[dict], record: dict) -> None:
    """A TYPED PRICE THAT WENT LIVE IS SAVED, where a copy of the card is still in a box: a later send of its batch
    would else write the old saved price, or the rule's, over it. The screen saves a price only for a card of the
    batches it has loaded, so a price on any other card reaches the store here. A listing with no copy in a box saves
    nothing."""
    went = _went(record) & set(typed)
    if not went or before is None:
        return
    try:
        inventory = Store().read().inventory
        went = {sku for sku in went if inventory.copies_on_hand(sku)}
    except Exception as exc:  # noqa: BLE001 — the send is already made, so no failure here may fail it
        files.log_cause("saving the typed prices", exc)
        return
    if went:
        _save_sent({sku: typed[sku] for sku in went}, before, None)


def _went(record: dict) -> Set[str]:
    """The SKUs whose price a published send put at TCGplayer, or found there already."""
    already = {str(note.get("sku")) for note in record.get("prices_left") or [] if note.get("why") == sendguard.LEFT_ALREADY}
    return set(record.get("prices") or {}) | set(record.get("copies") or {}) | already


def _save_sent(prices: Dict[str, str], before: dict, source: Optional[str]) -> None:
    """Saves each sent price as its card's answer, marked with `source`. A hold is never written over, nor an answer
    somebody saved while the press ran, nor a price the owner typed at the same figure. A failure to save never fails
    a send that is already made."""
    try:
        with files.exclusive(files.inventory_dir()):
            previous, book = corpus.Corpus.read(), corpus.Corpus.read()
            for sku, price in sorted(prices.items()):
                held = book.answers.get(sku)
                his = held is not None and held.source is None and held.value == price
                if held == before.get(sku) and not his and not (held is not None and held.is_hold):
                    book.answers[sku] = corpus.Answer(value=price, source=source)
            corpus.stamp_answers(previous, book, master.now())
            book.write()
    except Exception as exc:  # noqa: BLE001 — the send is already made, so no failure here may fail it
        files.log_cause("saving the sent prices", exc)


def _forget_sent_ticks(record: dict, went: Sequence[str] = ()) -> None:
    """A SKU whose price went out, in a price row or with its new copies (`went`), is sent, and its kept
    tick (`corpus.read_ticks`) goes. So does a kept tick whose SKU has no suggestion now: it reads as no tick on the screen (`worklist.with_ticks`),
    and left on disk it would tick the suggestion that comes back. A tick left behind could only tick a
    later suggestion that happens to sit within the drift of this one. A failure to forget never fails a
    send that is already made (the tick is pressed again), and it is logged."""
    gone = [str(sku) for sku in (record.get("prices") or {})] + list(went)
    try:
        # An empty read (a store that would not open answers no rows) is no evidence that a suggestion vanished.
        live = pipeline_routes._live_wire(None, corpus.Corpus.read())
        if live:
            suggested = {row["sku"] for row in live if row["source"] == suggest.SOURCE}
            gone += [sku for sku in corpus.read_ticks() if sku not in suggested]
        if not gone:
            return
        with files.exclusive(files.inventory_dir()):
            corpus.change_ticks({}, gone)
    except Exception as exc:  # noqa: BLE001 — the send is already made, so no failure here may fail it
        files.log_cause("forgetting the sent ticks", exc)


def _name_held(refusal: PipelineRefusal, held: List[str], names: Dict[str, str], left_out: Sequence[dict] = ()) -> None:
    """A press left empty by held suggestions names the held cards, and carries them under the
    same top-level `held` key the answer of a press that sent carries. Suggestions left out for a
    change past `sendguard.drift_allowed` are named the same way, under `left_out`."""
    if held:
        one = len(held) == 1
        refusal.args = (
            f"{refusal.args[0]} {', '.join(names.get(sku) or sku for sku in held)} "
            f"{'is' if one else 'are'} held, so {'its suggested price' if one else 'their suggested prices'} stayed out of this send.",
        )
        refusal.data = dict(refusal.data or {}, held=held)
    if left_out:
        for why in (None, UNTICKED, NO_TICK):
            named = [row["name"] for row in left_out if row.get("why") == why]
            if not named:
                continue
            one = len(named) == 1
            if why == NO_TICK:
                words = _no_tick_words(named)
            elif why == UNTICKED:
                words = f"{', '.join(named)} {'had its tick' if one else 'had their ticks'} taken off"
            else:
                words = f"{', '.join(named)} changed since you loaded this list"
            stayed = "the suggested price" if one else "the suggested prices"
            refusal.args = (f"{refusal.args[0]} {words}, so {stayed} stayed out of this send.",)
        for row in left_out:
            if row.get("why") == SAVED_PRICE:
                refusal.args = (f"{refusal.args[0]} {_saved_price_words(row)}",)
        refusal.data = dict(refusal.data or {}, left_out=list(left_out))


def _write_and_send(
    payload: dict,
    directories: Sequence[Path],
    download: bool,
    record: dict,
    live_path: Path,
    live_before: Dict[str, int],
    offered: bool,
    judged_at: datetime,
    shown: Optional[str] = None,
) -> dict:
    """Steps 3 on, once the receipt exists. Any exception here reaches `_settle`."""
    step = "written" if download else "sent"
    stamp = record["stamp"]
    directory = sends_dir() / stamp
    argv = [str(pipeline_routes.BANCHI), "emit", *[str(d) for d in directories]]
    argv += ["--live-guard", str(live_path), "--send-dir", str(directory)]
    argv += ["--send-claim", stamp, "--claim-holder", str(os.getpid())]
    argv += ["--judged-at", store_clock.iso(judged_at)]
    # THE MIXED SEND (the owner's ruling, 2026-09-24: "Allow mixed"). ONLY A PRICE THE SCREEN
    # NAMED rides this press as a price-only row, Add to Quantity 0 (round 6, B1 and B2). A
    # press that names none passes no list, and no price row can be written.
    # EVERY PRESS PASSES THE LIST, EMPTY OR NOT (round 7): `emit` checks each listing row's
    # move of live copies against it, so a press that names nothing still cannot move a live
    # copy the button did not name.
    named = directory / NAMED_PRICES
    named.write_text(
        json.dumps({"prices": payload.get("prices") or [], "moves": payload.get("moves") or []},
                   sort_keys=True),
        encoding="utf-8",
    )
    argv += ["--reprice-live", str(named)]
    if shown:
        argv += ["--typed-prices", shown]
    # A TAKE-OFF STILL OUTSTANDING IS NOT SIZED AGAIN (D100): `emit` writes no second row for these.
    outstanding = _outstanding_takes()
    if outstanding:
        argv += ["--take-outstanding", ",".join(sorted(outstanding))]
    if download and payload.get("split_threshold"):
        argv.append("--split-threshold")
    argv += pipeline_routes._quantity_flags(payload)
    # FROM HERE A DOWNLOAD'S FILE MAY STAND, until the store says no copy was counted.
    _ASKED.written = download
    code, console = pipeline_routes._run_sync(argv, pipeline_routes.STEP_TIMEOUT_S)
    guard = _guard_line(console) or {}
    claim = Store().read().send_claims.get(stamp)
    written = sorted(directory.glob("import*.csv"))
    said_prices = _json_line(console, "send_prices") or {}
    # A LEFT-OUT PRICE THAT MOVED AT TCGPLAYER IS OFFERED AGAIN with the source `emit` named and the tick the server kept.
    ticks = {str(row["sku"]) for row in payload["prices"] if row.get("ticked") is True}
    said_prices["left"] = [
        dict(note, ticked=True) if note.get("why") == sendguard.LEFT_LIVE_MOVED and str(note.get("sku")) in ticks else note
        for note in said_prices.get("left") or []
    ]
    said_off = _json_line(console, "send_takeoff") or {}
    changes = list(said_prices.get("rows") or [])

    if claim is None:
        # NOTHING WAS COUNTED SENT: `emit` refused, or wrote nothing new. The claim and the
        # count are one store write, so no claim means no copy counted. The press's own
        # directory is its scratch and goes with it; no receipt is left for a press that sent
        # nothing.
        shutil.rmtree(directory, ignore_errors=True)
        _ASKED.written = False
        pipeline_routes._refuse_lost_prices()  # by its own name, never "the file was not written"
        if _json_line(console, "send_moved") is not None:
            raise _prices_moved(step)
        # A PRESS WHOSE ONLY PRICES MOVED AT TCGPLAYER COUNTED NOTHING: `emit` left those cards out
        # (`live_moved`), so the refusal names them and carries them as data for the resend offer.
        moved_live = [
            note for note in said_prices.get("left") or [] if note.get("why") == sendguard.LEFT_LIVE_MOVED
        ]
        refused = _claim_refusal(console, step) or _price_refusal(console, step) or _price_refused(moved_live, step)
        if refused is not None:
            raise refused
        trimmed = guard.get("trimmed") or []
        empty = _empty_send_refusal(console, trimmed, step, code)
        if empty.code == "nothing_to_send":
            # NOTHING TO SEND HAS ITS OWN REASONS, and "TCGplayer already has every copy" is false for them.
            empty = (
                _unfiled_refusal(console, trimmed, step)
                or _prices_left_refusal(console, payload["prices"], said_prices.get("left") or [], trimmed, step)
                or _nothing_held_refusal(console, payload, offered, trimmed, step)
                or _earlier_file_refusal({d.name for d in directories}, _trimmed_words(trimmed) + _beside_words(console), step)
                # NOTHING TO ADD, NO PRICE, AND `emit` NAMED A TAKE-OFF THAT WAITS: that is the answer.
                or (
                    _waiting_take_refusal(_receipts(), _beside_words(console), step)
                    if not trimmed and not payload["prices"] and _json_line(console, "send_outstanding")
                    else None
                )
                or empty
            )
        raise empty
    if not written:
        # COUNTED, WITH NO FILE. `emit` writes the file before the store write, so this is a
        # file that went missing after it; `_settle` makes the press unknown and holds it.
        raise RuntimeError("the copies were counted and no file was found")

    kept = [path.name for path in written]
    was = {str(row.get("sku")): row.get("was") for row in changes}
    copies: Dict[str, int] = {}
    taken_off: Dict[str, int] = {}
    names: Dict[str, str] = {}
    for path in written:
        for sku, count in _copies(path).items():
            # A PRICE-ONLY ROW IS NO COPY. It stays out of `copies`, so the credit ledger,
            # Take back and every count of what went live never see it.
            if count > 0:
                copies[sku] = copies.get(sku, 0) + count
            # A NEGATIVE ROW COUNTS ONLY AT THE SIZE `emit` SAID; any other negative stays out
            # and the push door refuses it. THE STORE IS NOT TOUCHED HERE: the live check
            # lowers `pushed` and `live` once the copies are gone (`_settle_takes`).
            elif count < 0 and said_off.get(sku) == -count:
                taken_off[sku] = -count
        names.update(_names(path))
    record.update(
        {
            "files": kept,
            "copies": copies,
            "copies_total": sum(copies.values()),
            "taken_off": taken_off,
            # THE PRICE-ONLY ROWS, SKU -> the price the file carries and the live price it
            # replaces. The check past the wait compares TCGplayer's price with `price`, the
            # mark-down's own test (`_resolve_markdown`), and never offers one back.
            "prices": {
                sku: {"price": price, "was": was.get(sku)}
                for path in written
                for sku, price in _price_rows(path).items()
            },
            "prices_left": list(said_prices.get("left") or []),
            # THE LIVE COPIES THIS PRESS'S LISTING ROWS MOVE, and to what price (round 7, R6-3).
            "moves": list(said_prices.get("moves") or []),
            "names": names,
            "live_before": {sku: live_before.get(sku, 0) for sku in copies},
            "guard": guard,
            # THE CARDS A STORE-BACKED RUN HELD THAT THE STORE NO LONGER HAS, by last-known
            # name: skipped, and named on the receipt.
            "gone": _gone_names(console),
            "unjoined": _unjoined_places(console),
            "unjoined_batches": _unjoined_batches(console),
            # THE CARDS LEFT OUT FOR A DISPUTED READ, by their listed name: not sent, and named on the receipt.
            "disputed": _disputed_names(console),
            "disputed_copies": _disputed_copies(console),
            "pushed": None,
            "published_at": None,
            "check_after": None,
            "checked_at": None,
            "check": None,
            "taken_back_at": None,
            "failure": None,
            "unknown": None,
        }
    )
    # A COPY THAT LEFT AFTER `emit` WROTE THE FILE IS A ROW THE STORE DID NOT SEND (D59, D26). Neither
    # door may push or offer that file. The receipt keeps only the copies `emit` stamped, so the
    # take-back lowers `pushed` by those and no more.
    ahead = (_json_line(console, "send_ahead") or {}).get("copies") or []
    if ahead:
        for item in ahead:
            sku = str(item).split()[-1]
            copies[sku] = copies.get(sku, 0) - 1
        record["copies"] = {sku: n for sku, n in copies.items() if n > 0}
        record["copies_total"] = sum(record["copies"].values())
        _fail(
            directory, record, "send_file_ahead",
            "A card in this send was sold or retired while the send was being made, so nothing was "
            "sent. The other copies are back on the list. Try again.",
            HTTPStatus.CONFLICT,
        )
    if download:
        # A DOWNLOAD HOLDS NOTHING IN FLIGHT: the file is the owner's to upload, and the live
        # check past the wait is what confirms it. The claim goes; `pushed` keeps the copies
        # off the next file until the check or a take-back says otherwise.
        record["phase"] = PHASE_DONE
        record["check_after"] = store_clock.iso(store_clock.now() + _lag())
        _write(directory, record)
        _release(stamp, "written")
        return {"send": _summary(stamp, record, store_clock.now()), "console": console}

    record["phase"] = PHASE_SENDING
    _write(directory, record)
    return _push_and_publish(directory, record, console)


def _settle(directory: Path, caught: BaseException) -> None:
    """A press raised after its receipt existed: make the receipt say where it stands.

    THE ROUND-2 REVIEW'S F1. A failure after the receipt was written as "deciding" (a step
    that timed out, any exception before "sending") left it in flight, so it read "sending" for
    as long as the server lived, the claim stayed, and both buttons stayed off. Now:

      - the press already wrote its outcome (`_fail`, `_unknown`, a refusal that removed its
        directory): nothing to do, and the caller re-raises what was raised;
      - it counted no copy and takes none off (still deciding, with no claim, or a claim of price
        changes alone): the claim and the directory go, as a refusal's do, and the caller re-raises
        the original refusal — a step that timed out before the count is its own answer;
      - otherwise it is UNKNOWN (`_unknown`): the copies stay counted, the claim stays, and
        the check past the wait resolves it. Never "sending", and never a take-back on a guess.
    """
    if not (directory / RECEIPT).is_file():
        return
    on_disk = _read(directory)
    phase = on_disk.get("phase") or PHASE_DONE
    if phase not in IN_FLIGHT:
        return
    stamp = str(on_disk.get("stamp") or directory.name)
    try:
        claim = Store().read().send_claims.get(stamp)
        readable = True
    except Exception:  # noqa: BLE001 — a store that cannot be read is no proof of "nothing"
        claim, readable = None, False
    if readable and phase == PHASE_DECIDING and (claim is None or _prices_alone(claim, directory)):
        if claim is not None:
            _release(stamp, "stopped")
        shutil.rmtree(directory, ignore_errors=True)
        _ASKED.written = False
        return
    if claim is not None and not on_disk.get("copies"):
        on_disk["copies"] = {sku: int(n) for sku, n in claim.skus.items() if int(n) > 0}
        on_disk["copies_total"] = sum(on_disk["copies"].values())
    if not on_disk.get("files"):
        on_disk["files"] = [path.name for path in sorted(directory.glob("import*.csv"))]
    # A PRESS THAT STOPPED WHILE DECIDING HAS NAMED NO TAKE-OFF AND NO PRICE YET. Once the claim
    # says the store write landed, the written file is the record of both. A send is one file;
    # a split download's two are left unread.
    if claim is not None and phase == PHASE_DECIDING and len(on_disk["files"]) == 1:
        on_disk.update(_takes_and_prices(directory / on_disk["files"][0]))
    pushed = on_disk.get("pushed") or {}
    stage = {PHASE_DECIDING: "deciding", PHASE_SENDING: "push"}.get(phase, "publish")
    cause = caught.code if isinstance(caught, PipelineRefusal) else type(caught).__name__
    # A PUSH THAT STARTED MAY HAVE OPENED AN UPLOAD, whether or not its id came back.
    _unknown(
        directory,
        on_disk,
        stage,
        pushed.get("upload_id"),
        None,
        str(cause),
        staged=phase in (PHASE_SENDING, PHASE_PUBLISHING),
    )


def _reached_tcgplayer(directory: Path) -> bool:
    """May this receipt's press have made something live? A receipt that cannot be read is taken as yes."""
    if not (directory / RECEIPT).is_file():
        return False
    try:
        record = _read(directory)
    except (OSError, ValueError):
        return True
    return bool(record.get("published_at")) or record.get("phase") in (PHASE_SENDING, PHASE_PUBLISHING)


def _end_press(settle: Callable[[Exception], None], may_be_live: Callable[[], bool], caught: Exception) -> NoReturn:
    """A press raised: settle it, then raise what the screen is told. EVERY PRESS ENDS HERE.

    ONCE PRICES MAY BE LIVE THE ANSWER IS NEVER A PLAIN ERROR. A disk or a store that fails there
    (the claim's release, the receipt's write) answers `send_unknown`, and a claim still held is
    left for the live check to settle. A `PipelineRefusal` is the press's own typed answer and
    passes as it is.
    """
    try:
        settle(caught)
    except PipelineRefusal:
        raise
    except Exception as failed:  # noqa: BLE001 — a settle that fails too must not hide the hold
        if not may_be_live():
            raise
        files.log_cause("settling a send", failed)
    if isinstance(caught, PipelineRefusal) or not may_be_live():
        raise caught
    files.log_cause("a send that may be live", caught)
    raise PipelineRefusal(
        HTTPStatus.CONFLICT,
        "send_unknown",
        f"Banchi could not finish recording this send, so it may be live. Do not send it again: "
        f"Banchi checks what is live after {clock(store_clock.now() + _lag())} and says what happened.",
        data={"silent": "banchi"},
    ) from caught


#: What a refusal says where TCGplayer answered and did not do it, one wording for every press.
NONE_TAKEN = "TCGplayer took none of the rows in this send."
SAID_NO = "TCGplayer answered that it did not make the upload live."


def _took_rows(accepted: Any, refused: Callable[[str, str], NoReturn]) -> None:
    """TCGPLAYER TOOK NONE OF THE ROWS. There is nothing to publish; `refused` clears the upload."""
    if int(accepted or 0) <= 0:
        refused("tcg_nothing_accepted", NONE_TAKEN)


def _held_first(stage: str, went: str, counted: str) -> str:
    """The first sentence of a held press, by the stage it stopped at. A listing send and a price change say the same
    one. `went` is what TCGplayer did not answer for, and `counted` what Banchi had done; "" names nothing."""
    if stage in ("publish", "error"):
        return f"TCGplayer did not say whether {went or 'this send went through'}."
    if stage == "deciding":
        return "Banchi stopped partway through this send" + (f", after it {counted}." if counted else ".")
    return "TCGplayer did not finish this send."


def _publish(
    upload_id: str,
    refused: Callable[[str, str], NoReturn],
    unknown: Callable[[bool, str], NoReturn],
) -> Any:
    """Make one upload live, and read what TCGplayer answered: THE ONE READING for a listing send
    and a mark-down. `refused(code, message)` is a clear refusal. `unknown(rolled_back, cause)` is
    no clear answer."""
    _ASKED.upload = True
    try:
        answer = tcg_import.move_to_live(upload_id)
    except tcg_import.FetchRefusal as refusal:
        if not tcg_import.unclear(refusal):
            refused(refusal.code, refusal.message)
        # AN UNCLEAR PUBLISH: TCGplayer may have made these live. The rollback is still asked
        # for — if the upload was not published it stops it waiting in Staged — but its answer
        # cannot make the outcome known, so the copies stay held either way.
        unknown(_try_rollback(upload_id), refusal.message)
    if isinstance(answer, dict) and answer.get("Success") is False:
        refused("tcg_publish_refused", SAID_NO)
    _ASKED.answered = True
    return answer


def _push_and_publish(directory: Path, record: dict, console: str) -> dict:
    """Steps 5 and on: push, publish, and name what happened. Every exit writes the receipt."""
    stamp = record["stamp"]
    if len(record["files"]) != 1:
        _fail(directory, record, "write_split", "A send is one file, and this press wrote "
              f"{len(record['files'])}. Nothing was sent; {_back(record)}.",
              HTTPStatus.CONFLICT)
    pushed_file = directory / record["files"][0]
    record["digest"] = _digest(pushed_file)
    earlier = _already_pushed(record["digest"])
    if earlier is not None:
        _fail(
            directory,
            record,
            "already_sent",
            f"These exact rows went to TCGplayer in the send of {earlier}, and TCGplayer cannot "
            f"show them yet. Sending them again would "
            + (
                "take the copies off twice"
                if _carries(record) in (CARRIES_TAKES, CARRIES_TAKES_PRICES, CARRIES_MASTER, CARRIES_ROOM)
                else "double every copy"
            )
            + f", so nothing was sent; {_back(record)}.",
            HTTPStatus.CONFLICT,
        )
    rows = tcg_import.rows_from_csv(pushed_file.read_text(encoding="utf-8"))
    _ASKED.upload = True
    try:
        upload = tcg_import.push_to_staged(
            rows,
            filename=record["files"][0],
            listing=True,
            take_off=record.get("taken_off") or {},
        )
    except tcg_import.PushFailed as failed:
        if failed.upload_id is None:
            _fail(directory, record, failed.code,
                  f"{failed.message} {_nothing_left(record)}")
        if failed.rolled_back:
            _fail(directory, record, failed.code, failed.message, rolled=str(failed.upload_id))
        _unknown(directory, record, "push", failed.upload_id, False, failed.message)
    except tcg_import.FetchRefusal as refusal:
        # `_check`'s refusals: the file was turned away before a transaction existed.
        _fail(directory, record, refusal.code,
              f"{refusal.message} {_nothing_left(record)}")
    record["pushed"] = dict(upload.as_dict(), pushed_at=store_clock.iso(store_clock.now()))
    upload_id = str(upload.upload_id)

    def refused(code: str, message: str) -> NoReturn:
        _rollback_then(directory, record, upload_id, code, message)

    _took_rows(upload.accepted, refused)
    record["phase"] = PHASE_PUBLISHING
    record["publish_started_at"] = store_clock.iso(store_clock.now())
    _write(directory, record)
    answer = _publish(
        upload_id,
        refused,
        lambda rolled, cause: _unknown(directory, record, "publish", upload_id, rolled, cause),
    )
    published = store_clock.now()
    record["published_at"] = store_clock.iso(published)
    record["publish_result"] = answer
    record["check_after"] = store_clock.iso(published + _lag())
    record["phase"] = PHASE_DONE
    _write(directory, record)
    _release(stamp, "published")
    return {"send": _summary(stamp, record, store_clock.now()), "console": console}


def _old_price(record: dict) -> str:
    return "the old price" if len(record.get("prices") or {}) == 1 else "the old prices"


def _one_taken(record: dict) -> bool:
    """A take-off of one copy is "it" and "the held card"."""
    return sum((record.get("taken_off") or {}).values()) == 1


def _back(record: dict) -> str:
    """What a refusal that left nothing at TCGplayer says stands. Every failure message takes its
    wording from here. A master pull's retirement stands; a send with no copy puts none back, so
    it says what is still for sale or still shown."""
    still = "the held card is still for sale" if _one_taken(record) else "the held cards are still for sale"
    return {
        CARRIES_MASTER: "the retirement stands",
        CARRIES_ROOM: "the listing is as it was",
        CARRIES_PRICES: f"TCGplayer still shows {_old_price(record)}",
        CARRIES_TAKES: still,
        CARRIES_TAKES_PRICES: f"{still}, and TCGplayer still shows {_old_price(record)}",
        CARRIES_COPIES: "the copies are back on the list",
    }[_carries(record)]


def _nothing_left(record: dict) -> str:
    return {
        CARRIES_MASTER: f"Nothing came off TCGplayer; {_back(record)}.",
        CARRIES_ROOM: f"Nothing came off TCGplayer; {_back(record)}.",
        CARRIES_PRICES: f"No price changed; {_back(record)}.",
        CARRIES_TAKES: f"Nothing came off TCGplayer; {_back(record)}.",
        CARRIES_TAKES_PRICES: f"Nothing came off TCGplayer and no price changed; {_back(record)}.",
        CARRIES_COPIES: f"Nothing is live; {_back(record)}.",
    }[_carries(record)]


def _try_rollback(upload_id: str) -> bool:
    """Ask TCGplayer to roll one upload back. True only when it answered."""
    try:
        tcg_import.rollback(upload_id)
    except tcg_import.FetchRefusal:
        return False
    return True


def _rollback_then(
    directory: Path, record: dict, upload_id: str, code: str, message: str
) -> NoReturn:
    """A CLEAR refusal after an upload exists: roll it back, and only a confirmed rollback puts
    the copies back on the list. A refused rollback leaves the upload waiting in Staged."""
    if _try_rollback(upload_id):
        _fail(directory, record, code, message, rolled=upload_id)
    _unknown(directory, record, "rollback", upload_id, False, message)


def _fail(
    directory: Path,
    record: dict,
    code: str,
    message: str,
    status: HTTPStatus = HTTPStatus.BAD_GATEWAY,
    rolled: Optional[str] = None,
) -> NoReturn:
    """Record a refusal NOTHING AT TCGPLAYER CAN OUTLIVE, put the copies back, and raise it.

    ONLY TWO CALLERS' CASES REACH HERE: no upload was opened, or TCGplayer answered the
    rollback. Everything else is `_unknown`. The copies go back and the claim is released in
    one store write, before the receipt says so — a crash between the two leaves a receipt that
    still says "not taken back" over copies that are, the safe direction: the next send's
    guard reads TCGplayer, not this receipt.

    `rolled` IS THE UPLOAD A ROLLBACK ANSWERED FOR (round 6, S4). A 200 to `rollbackexportcsv`
    is not proof that a finished upload left Staged: that call has never run on the real
    account. So the receipt keeps the `rolled_back` warning until the owner dismisses it, and
    the refusal is `send_rolled_back`, which the card never offers to retry.
    """
    _take_back(record.get("copies") or {}, str(record.get("stamp")), "failed")
    if rolled is not None:
        record["rolled_back"] = {"upload_id": rolled, "at": store_clock.iso(store_clock.now()), "cause": code}
        code, status = ROLLED_BACK, HTTPStatus.CONFLICT
        message = (
            f"{message} Banchi asked TCGplayer to roll the upload back, and it said it did. "
            f"That is not proved yet: check TCGplayer's Staged list, and do not publish this "
            f"upload there. {_nothing_left(record)}"
        )
    record["failure"] = {"code": code, "message": message}
    record["taken_back_at"] = store_clock.iso(store_clock.now())
    record["phase"] = PHASE_DONE
    _write(directory, record)
    raise PipelineRefusal(status, code, message)


def _unknown(
    directory: Path,
    record: dict,
    stage: str,
    upload_id: Optional[str],
    rolled_back: Optional[bool],
    cause: str,
    staged: Optional[bool] = None,
) -> NoReturn:
    """Record that TCGplayer did not say what happened, HOLD the copies, and raise it.

    THE COPIES ARE NOT TAKEN BACK and the claim is NOT released: they may be live, or waiting
    in Staged where a person can publish them by hand. The wait runs from NOW, because whatever
    TCGplayer did, it did before now. The live check past the wait is what resolves it.
    """
    now = store_clock.now()
    # THE UPLOAD MAY STILL WAIT IN STAGED whenever one was opened and its rollback was not
    # answered — after an unclear publish too, if the publish did not in fact happen.
    waits = (bool(upload_id) and not rolled_back) if staged is None else bool(staged)
    # BANCHI IS THE SILENT ONE where TCGplayer was never asked, or had already said the upload is live. The receipt
    # keeps the word, so no later read of it blames TCGplayer.
    ours = stage == "deciding" or getattr(_ASKED, "answered", False)
    record["unknown"] = {
        "stage": stage,
        "upload_id": upload_id,
        "rolled_back": rolled_back,
        "staged": waits,
        "file": (record.get("files") or [None])[0],
        "cause": cause,
        "at": store_clock.iso(now),
        **({"silent": "banchi"} if ours else {}),
    }
    record["check_after"] = store_clock.iso(now + _lag())
    record["phase"] = PHASE_DONE
    _write(directory, record)
    wait = clock(now + _lag())
    staged = (
        f" The upload of {record['unknown']['file']} may still wait in TCGplayer's Staged "
        f"list: do not publish it there."
        if waits
        else ""
    )
    one = len(record.get("prices") or {}) == 1
    change = "the price change" if one else "the price changes"
    carries = _carries(record)
    one_taken = _one_taken(record)
    held_cards = "the held card" if one_taken else "the held cards"
    went, counted = {
        CARRIES_MASTER: (f"the {'copy' if one_taken else 'copies'} came off", "wrote the take-off"),
        CARRIES_ROOM: (f"the {'copy' if one_taken else 'copies'} came off", "wrote the take-off"),
        CARRIES_PRICES: (f"{change} went live", f"wrote {change}"),
        CARRIES_TAKES: (f"{held_cards} came off", "wrote the take-off"),
        CARRIES_TAKES_PRICES: (f"{change} went live or {held_cards} came off", "wrote the file"),
        CARRIES_COPIES: ("these copies went live", "counted the copies"),
    }[carries]
    # A PRESS WHOSE FILE COULD NOT BE READ NAMES NOTHING, so no sentence says what it held.
    named = any(record.get(key) for key in ("copies", "taken_off", "prices"))
    first = (
        "Banchi could not finish recording this send, so it may be live."
        if getattr(_ASKED, "answered", False)
        else _held_first(stage, went if named else "", counted if named else "")
    )
    single = not named or (one and carries == CARRIES_PRICES) or (
        one_taken and carries in (CARRIES_MASTER, CARRIES_ROOM, CARRIES_TAKES)
    )
    again = "it" if single else "them"
    message = (
        f"{first}{staged} Do not send {again} again: Banchi checks what is live after {wait} and "
        f"says what happened."
    )
    raise PipelineRefusal(HTTPStatus.CONFLICT, "send_unknown", message, {"silent": "banchi"} if ours else None)


def clock(moment: datetime) -> str:
    """The owner's local time of day (`store/clock.py` `CENTRAL`), to the minute, for a refusal's sentence."""
    local = moment.astimezone(store_clock.CENTRAL)
    return f"{local.hour % 12 or 12}:{local:%M %p}"


# ------------------------------------------------------------------ the status and the undo


def do_sends() -> dict:
    """`GET /pipeline/sends` — the newest receipts, what is unconfirmed, and when to check.

    `due` is the one bit the screen's timer and its visit check both read: true when a
    receipt is waiting and its wait has passed. `check_at` is the earliest moment one will be.
    `pressing` is the running press's `press_id`, or None: a press has no receipt until it has read TCGplayer.
    """
    now = store_clock.now()
    # READ BEFORE THE RECEIPTS. A press that ends between the two reads has written its receipt by then. Read after,
    # it could be in neither: no longer running, and its receipt written too late to be listed.
    pressing = _RUNNING.get("press_id")
    receipts = _receipts()
    store = Store().read()  # ONE READ per call: the held stamps and the snapshot both use it
    held = _held_stamps(store)
    reading = _reading(store, receipts)
    # A RECEIPT THAT STILL NEEDS THE OWNER IS LISTED WHATEVER ITS AGE: one carrying a warning, one
    # not confirmed, one that offers copies back or cannot be judged yet (`Judged.held`), and one
    # naming copies sold and shipped with no pull. Newer sends never push it off the list. Only a
    # receipt carrying a SKU that is owed by a shipped order, or short of a credit, is judged.
    # THE LEDGER IS WALKED ONLY WHERE SUCH A RECEIPT CAN EXIST: past the newest `SENDS_SHOWN`.
    older = receipts[SENDS_SHOWN:]
    judgeable = reading.shipped_owing | _short_skus(receipts) if older else set()

    def needed(stamp: str, record: dict) -> bool:
        if _warning(record) or state_of(record, now) in ("written", "unknown"):
            return True
        if not judgeable.intersection(record.get("copies") or {}):
            return False
        judged = _judge(stamp, record, reading)
        return bool(judged.offer or judged.shipped or judged.held)

    listed = receipts[:SENDS_SHOWN] + [(stamp, record) for stamp, record in older if needed(stamp, record)]
    shown = [_summary(stamp, record, now, held, reading) for stamp, record in listed]
    unconfirmed = [
        (stamp, record)
        for stamp, record in receipts
        if state_of(record, now) in ("written", "unknown")
    ]
    pending = [
        _next_check(record, now)
        for _, record in receipts
        if state_of(record, now) in ("waiting", "unknown") or _polled(record, now)
    ]
    # EACH MARK-DOWN'S OWN WORD: a mark-down writes no receipt, so without it a screen cannot tell
    # a press still running from none at all.
    markdowns: Dict[str, str] = {}
    pending += _markdown_waits(markdowns)
    unreadable = _unreadable_claims()
    check_at = min((moment for moment in pending if moment is not None and moment > now), default=None)
    return {
        "sends": shown,
        "pressing": pressing,
        "markdowns": markdowns,
        "markdown_outcomes": _markdown_outcomes(now),
        "unconfirmed": {
            "copies": sum(int(record.get("copies_total") or 0) for _, record in unconfirmed),
            "stamps": [stamp for stamp, _ in unconfirmed],
        },
        "due": any(_due(record, now) for _, record in receipts) or _markdown_due(now),
        "check_at": store_clock.iso(check_at) if check_at else None,
        "now": store_clock.iso(now),
        # A live claim that will not parse is skipped above and flagged here (DEBT59). The
        # count is what the screen says; the keys are for the log.
        "unreadable_claims": len(unreadable),
        "unreadable": unreadable,
    }


def _short_skus(receipts: Sequence[Tuple[str, dict]]) -> Set[str]:
    """The SKUs some checked receipt counts out with copies no check has credited. The snapshot can
    offer a copy of no other SKU back (`_sku_snapshot`'s `never_seen`)."""
    return {
        sku
        for _, record in receipts
        if not record.get("failure") and record.get("check") is not None
        for sku, sent in (record.get("copies") or {}).items()
        if _kept(record, sku) > _credited(record, sku, int(sent))
    }


def _unreadable_claims() -> List[dict]:
    """Key, kind and start of each live send claim that will not parse (DEBT59)."""
    claims = Store().read().send_claims
    claims.live(strict=False)
    bad = claims.unreadable_rows()
    if bad:
        print(f"unreadable send claim rows: {', '.join(row['key'] for row in bad)}", file=sys.stderr)
    return bad


UNREADABLE_KEY = re.compile(r"[A-Za-z0-9._-]+")


def do_release_unreadable(key: str, payload: dict) -> dict:
    """`POST /pipeline/sends/unreadable/<key>/release` — free a live claim the store cannot read.

    AN UNREADABLE CLAIM STILL BLOCKS every press until this runs, because its SKUs are unknown
    (`SendClaims.overlap` raises). Releasing it can cost a double listing if its press is still
    going or its upload waits in TCGplayer's Staged list, so it takes a `confirm`. The row stays
    as a tombstone and `do_restore_unreadable` puts it back, so the receipt has a way back.
    """
    if payload.get("confirm") is not True:
        # THE OWNER'S RULING, "allow, with a warning": a mark-down's claim protects cards whose
        # price change is not confirmed yet, and the confirm says so.
        said = (
            "These cards' price change is not confirmed yet, and a send could run over it once this "
            "record is released. Confirm it first."
            if str(key).startswith(MARKDOWN_CLAIM)
            else "Releasing this record lets the next send list its copies again. If its send is still "
            "going, or its file is waiting at TCGplayer, they could be listed twice. Confirm it first."
        )
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "confirm_required", said)
    if not UNREADABLE_KEY.fullmatch(str(key)):
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "claim_key_invalid", f"{key!r} is not a record key.")
    with Store().write() as writable:
        writable.send_claims.live(strict=False)
        row = next((r for r in writable.send_claims.unreadable_rows() if r["key"] == key), None)
        if row is None or not writable.send_claims.release_unreadable(key, "operator"):
            raise PipelineRefusal(
                HTTPStatus.NOT_FOUND,
                "no_such_unreadable_claim",
                "That record is not waiting any more. It may have been released already. Nothing changed.",
            )
    return {"released": row, "status": do_sends()}


def do_restore_unreadable(key: str, payload: dict) -> dict:
    """`POST /pipeline/sends/unreadable/<key>/restore` — the way back from the release above."""
    if not UNREADABLE_KEY.fullmatch(str(key)):
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "claim_key_invalid", f"{key!r} is not a record key.")
    with Store().write() as writable:
        if not writable.send_claims.restore_unreadable(key):
            raise PipelineRefusal(
                HTTPStatus.NOT_FOUND,
                "nothing_to_restore",
                "That record was not released from here, or is already back. Nothing changed.",
            )
    return {"restored": key, "status": do_sends()}


def do_send_file(stamp: str, name: str) -> bytes:
    """`GET /pipeline/sends/<stamp>/file?name=<f>` — one file a send wrote, and only those.

    SHAPE, THEN MEMBERSHIP (`do_markdown_file`'s rule): the name must be one the receipt lists,
    so a request can never name a path.
    """
    directory = _open_send(stamp)
    if name not in (_read(directory).get("files") or []):
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND, "no_such_file", f"Send {stamp} wrote no file called {name!r}."
        )
    return (directory / name).read_bytes()


def do_take_back(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/sends/<stamp>/take-back` — the copies a check did not find, back on the list.

    Offered ONLY AFTER a live check has run past the wait for this receipt. What goes back is the
    snapshot's figure (`_sku_snapshot`), read again inside the store write, so a reading that
    landed since the screen's moves only what is missing now. Only the receipt that absorbs the
    shortfall offers it, and a SKU the snapshot cannot judge (an old reading or order sync, or a
    held order the sync could not read) is held: the press says so and moves nothing.
    """
    directory = _open_send(stamp)
    record = _read(directory)
    judged = _judge(stamp, record, _reading())
    offer = judged.offer
    if not offer:
        raise _nothing_to_take(record, judged.held)
    if not bool(payload.get("confirm")):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Taking copies back changes what the next send offers. Confirm it first.",
        )
    # COMPARE AND SET, INSIDE THE STORE'S OWN WRITE (the round-3 review, H4). Two presses at once
    # both read "not taken back" above; the store write lets one in at a time, whatever process
    # it came from, and the receipt is read again inside it. The second press finds it taken.
    undo: list = []
    with _receipt_undone_on_failure(undo), Store().write() as writable:
        record = _read(directory)
        # THE FIGURE IS READ AGAIN INSIDE THE WRITE: a reading that landed since the screen's
        # own moves only what is missing now, never the copies the screen showed.
        judged = _judge(stamp, record, _reading(writable))
        offer = judged.offer
        if offer:
            undo.append((directory, dict(record), ("taken_back", "taken_back_at", "dismissed_at", "from_staged")))
            moved = _take_out(writable, offer, record, stamp)
            writable.send_claims.release(stamp, "taken_back")
            back = dict(record.get("taken_back") or {})
            for sku, count in offer.items():
                back[sku] = int(back.get(sku, 0)) + count
            record["taken_back"] = back
            # THESE COPIES WARN ANEW: a Dismiss answered only for those taken back before them.
            record.pop("dismissed_at", None)
            # THE RECEIPT IS CLOSED ONLY WHEN NOTHING IS LEFT ON IT. A copy held (not judged yet),
            # or missing and not offered to this receipt yet, keeps it open for a later press.
            receipts = [(name, record if name == stamp else other) for name, other in _receipts()]
            left = _judge(stamp, record, _reading(writable, receipts))
            if not (left.offer or left.held or left.record["check"]["missing"]):
                record["taken_back_at"] = store_clock.iso(store_clock.now())
            # WRITTEN BEFORE THE STORE COMMITS, and put back if the commit fails
            # (`_receipt_undone_on_failure`). A death between the two leaves a receipt that says
            # "taken back" over copies still counted out: the safe side, nothing is sent twice (DEBT104).
            _write(directory, record)
    if not offer:
        raise _nothing_to_take(record, judged.held)
    return {"send": _summary(stamp, record, store_clock.now(), _held_stamps()), "moved": moved}


def _nothing_to_take(record: dict, held: bool) -> PipelineRefusal:
    """Why Take Back moves nothing on this receipt. COPIES ALREADY BACK ARE SAID FIRST, with their
    own code: a card still showing an older count may press for them again."""
    if record.get("taken_back_at"):
        return PipelineRefusal(
            HTTPStatus.CONFLICT, "already_taken_back", "These copies were already taken back. Nothing changed."
        )
    back = sum((record.get("taken_back") or {}).values())
    if back:
        rest = (
            "Banchi cannot tell yet about the others. Check what is live, or sync orders."
            if held
            else "No other copy of this send is known to be missing."
        )
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "partly_taken_back",
            f"{back} {'copy of this send was' if back == 1 else 'copies of this send were'} "
            f"already taken back. {rest} Nothing changed.",
        )
    if held:
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_back_held",
            "Banchi cannot tell yet whether these copies reached TCGplayer: an order could not "
            "be read, or the last order fetch or live reading is too old to judge on. Check what "
            "is live, or fetch orders, and try again. Nothing changed.",
        )
    if not _take_back_ready(record):
        wait = _take_back_after(record)
        return PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_back_not_yet",
            f"These copies can be taken back once Banchi has checked what is live after "
            f"{clock(wait) if wait else 'the wait'}. Nothing changed.",
        )
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "not_takeable",
        "No copy of this send is known to be missing. Nothing changed.",
    )


def _take_out(writable, offer: Dict[str, int], record: dict, stamp: str) -> int:
    """Take these copies out of wherever the store counts them, and say how many moved. `pushed`
    first; what it no longer holds comes out of `staged`, where a reconcile moved it. Copies drawn
    from `staged` mark the receipt (`from_staged`): that upload may still wait at TCGplayer. `stamp`
    is the send taken back, so its own later-send copies are the ones that leave the claim."""
    moved = 0
    for sku, count in offer.items():
        out = _bump_back(writable, {sku: count}, stamp)
        moved += out
        listing = writable.inventory.listings.get(sku)
        if listing is None or out >= count:
            continue
        before = listing.staged
        listing.bump(master.STAGED, -(count - out))
        if listing.staged < before:
            record["from_staged"] = True
            moved += before - listing.staged
    return moved


@contextlib.contextmanager
def _receipt_undone_on_failure(undo: list):
    """A failure of the wrapped store write (the commit included) puts back each receipt that
    `undo` collected, as (directory, the receipt as it was, the keys the write set), so a receipt
    never keeps a mark the store did not take. The put-back takes the store's lock (not a store
    write: that commit may be what failed), re-reads the receipt and resets those keys alone, so a
    Take Back or Dismiss that landed since is not erased. If the put-back fails too, the mark stays
    (DEBT104)."""
    try:
        yield
    except BaseException:
        for directory, was, keys in undo:
            try:
                with files.exclusive(Store().directory):
                    record = _read(directory)
                    for key in keys:
                        if key in was:
                            record[key] = was[key]
                        else:
                            record.pop(key, None)
                    _write(directory, record)
            except Exception as exc:  # the original failure is the one raised; this one is logged so a stuck mark can be found
                files.log_note(f"receipt put-back failed for {directory.name}: {type(exc).__name__}: {exc}")
        raise


def do_unhold(sku: str, payload: dict) -> dict:
    """`POST /pipeline/held/<sku>/unhold` — the copies the owner removed by hand go back on the list.

    A copy a send check saw live that later left TCGplayer with no sale and no open order is
    held (R-S4). This press is the way back: it takes the held copies out of the sent count, off
    `pushed` (`store/master.py` `Listing`'s `unhold`) and then off `staged`, where a reconcile moved
    them, so the next worklist offers them, and clears the listing's held count. It also writes the
    copies on the newest receipt that still counts the SKU out and whose press is not running
    (`unheld`), so the next live check does not hold them again. Where every send of the SKU was
    taken back, the newest one that carried it takes the mark. With only a running press to write
    on, it refuses and changes nothing. It takes nothing off TCGplayer.
    """
    # THE LIVE CHECK'S OWN LOCK (`_CHECK`): the check writes the held count, and an Unhold racing it
    # must neither read a count the check is about to move nor lower `pushed` twice.
    with _CHECK:
        return _unhold(sku, payload)


def _unhold(sku: str, payload: dict) -> dict:
    listing = Store().read().inventory.listings.get(sku)
    if listing is None or int(listing.held_copies) <= 0:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "nothing_held",
            "No copy of this card is held. Nothing changed.",
        )
    if not bool(payload.get("confirm")):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Unholding puts the copies back on the list, so the next send offers them. Confirm it first.",
        )
    undo: list = []
    with _receipt_undone_on_failure(undo), Store().write() as writable:
        entry = writable.inventory.listings.get(sku)
        count = 0 if entry is None else int(entry.held_copies)
        if count <= 0:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT, "nothing_held", "These copies were already unheld. Nothing changed."
            )
        # THE RECEIPT IS WRITTEN UNDER THE STORE'S LOCK and put back if the commit fails
        # (`_receipt_undone_on_failure`). Only a death between the two, or a failed put-back, leaves
        # `unheld` over copies still counted out: the safe side, nothing is sent twice (DEBT104).
        # NEVER A RECEIPT WHOSE PRESS IS STILL RUNNING (`_press_running`): that press writes its
        # whole record back from memory, which would erase `unheld` and hold the copies again
        # (review F1). Every other writer of a receipt re-reads it under this lock or the store's.
        # EVERY COPY OF EVERY SEND CAN HAVE BEEN TAKEN BACK. No check judges the card then, and the
        # newest send that carried it keeps the mark, so Rehold still finds it.
        sent = [
            (stamp, record)
            for stamp, record in _receipts()
            if not record.get("failure") and int((record.get("copies") or {}).get(sku, 0)) > 0
        ]
        counting = [(stamp, record) for stamp, record in sent if _kept(record, sku) > 0]
        ready = [(stamp, record) for stamp, record in counting or sent if not _press_running(record)]
        if not ready:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "send_in_progress",
                "A send of this card is still going out. Unhold it once that send is done. Nothing changed.",
            )
        stamp, record = ready[0]
        unheld = dict(record.get("unheld") or {})
        unheld[sku] = int(unheld.get(sku, 0)) + count
        undo.append((sends_dir() / stamp, record, ("unheld",)))
        _write(sends_dir() / stamp, dict(record, unheld=unheld))
        moved = entry.unhold()
        if moved < count:
            # NO RECEIPT IS MARKED `from_staged`: a check saw these copies live, so no upload of them waits.
            before = int(entry.staged)
            entry.bump(master.STAGED, -(count - moved))
            moved += before - int(entry.staged)
    return {"sku": sku, "moved": moved, "unheld": count, "pushed": int(entry.pushed)}


def do_rehold(sku: str, payload: dict) -> dict:
    """`POST /pipeline/held/<sku>/hold` — the way back from Unhold: the copies it put on the list
    are held again.

    It is offered with the figure `do_unhold` answered (`copies`, and `pushed` after the unhold).
    A send since then raised `pushed`: those copies may have gone, so the press refuses and
    changes nothing. Otherwise it raises `pushed` by the copies, sets the held count and takes
    them off the receipt's `unheld`, so the next live check judges them held as before.
    """
    with _CHECK:  # the live check's own lock, as `do_unhold`
        return _rehold(sku, payload)


def _rehold(sku: str, payload: dict) -> dict:
    copies = int(payload.get("copies") or 0)
    if not bool(payload.get("confirm")) or copies <= 0:
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "confirm_required", "Name the copies and confirm to hold them again.")
    undo: list = []
    with _receipt_undone_on_failure(undo), Store().write() as writable:
        entry = writable.inventory.listings.get(sku)
        if entry is None or int(entry.pushed) != int(payload.get("pushed", -1)):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "send_since",
                "A send went out since, so these copies may have gone. Nothing changed.",
            )
        for stamp, record in _receipts():
            if int((record.get("unheld") or {}).get(sku, 0)) >= copies:
                unheld = dict(record["unheld"], **{sku: int(record["unheld"][sku]) - copies})
                undo.append((sends_dir() / stamp, record, ("unheld",)))
                _write(sends_dir() / stamp, dict(record, unheld=unheld))
                break
        else:
            raise PipelineRefusal(HTTPStatus.CONFLICT, "not_unheld", "No unhold of these copies is on record. Nothing changed.")
        entry.rehold(copies)
    return {"sku": sku, "held": copies}


def do_dismiss(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/sends/<stamp>/dismiss` — the owner has read a taken-back receipt's warning.

    THE ROUND-3 REVIEW'S H2. A taken-back send whose upload may still wait in TCGplayer's
    Staged list, and a taken-back download whose file is still on the Mac, each carry a warning
    that matters most right after Take back: publishing that upload, or uploading that file,
    would list the copies twice now that they are back on the list. The card draws it until the
    owner dismisses it. This changes nothing but the receipt's own `dismissed_at`.
    """
    directory = _open_send(stamp)
    # READ AGAIN INSIDE THE STORE'S WRITE, as Take Back and Unhold write it: a stale record
    # written back would erase their `taken_back` or `unheld`.
    with Store().write():
        record = _read(directory)
        if _warning(record) is None:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "nothing_to_dismiss",
                "This send carries no warning to dismiss. Nothing changed.",
            )
        record["dismissed_at"] = store_clock.iso(store_clock.now())
        _write(directory, record)
    return {"send": _summary(stamp, record, store_clock.now(), _held_stamps())}


# ----------------------------------------------------------------------- the live check


def _copies_of(stamp: str, record: dict, claims) -> Dict[str, int]:
    """The copies a receipt sent: its own record, or — for a press that died after `emit`
    counted them and before the receipt named them — the claim `emit` wrote."""
    copies = record.get("copies")
    if copies:
        return {sku: int(n) for sku, n in copies.items() if int(n) > 0}
    claim = claims.get(stamp)
    # A PRICE-ONLY ROW IS CLAIMED AT 0 COPIES (round 6, S3), and a 0 is no copy to credit.
    return {sku: int(n) for sku, n in claim.skus.items() if int(n) > 0} if claim is not None else {}


def _baseline(record: dict) -> Dict[str, int]:
    """SKU -> what TCGplayer held before this send, as the check measures the rise from.

    `live_before` names the copies the file sent. A press that died before writing it still
    wrote `live_seen` (every SKU live at the read) before any copy was counted, so the check
    never reads a missing baseline as zero where a real one exists (the round-2 review, F4).
    A receipt with neither predates both, and reads zero as the round-2 check did.
    """
    before = record.get("live_before")
    if before is None:
        before = record.get("live_seen")
    return {str(sku): int(n) for sku, n in (before or {}).items()}


def _sales(inventory, sku: str) -> List[Tuple[Optional[str], Optional[datetime]]]:
    """(capture id, when) for each copy of `sku` marked sold (`Inventory.sales`), a deleted box's too."""
    return [(capture_id, store_clock.parse(at)) for capture_id, at in inventory.sales(sku)]


def _sent_moment(record: dict) -> Optional[datetime]:
    """When the send was pressed, to the millisecond a sale is dated in. `at` is to the second, and
    `pressed_ns` says where in that second the press came."""
    at = store_clock.parse(record.get("at"))
    pressed_ns = int(record.get("pressed_ns") or 0)
    if at is None or not pressed_ns:
        return at
    exact = datetime.fromtimestamp(pressed_ns // 1_000_000 / 1000, timezone.utc)
    return exact if exact.replace(microsecond=0) == at.replace(microsecond=0) else at


def _sold_since(record: dict, sku: str, store) -> int:
    """Copies of `sku` sold since this send, which the live figure no longer shows.

    EACH SALE IS COUNTED BY ITS OWN TIME (`_sales`), never as a difference of two totals: an
    earlier sale undone, or a box of sold cards deleted, would cancel a later real sale. A sale
    with no readable time counts. A card pulled for an order placed before the send does not: the
    live figure had already dropped for it when the send was pressed (`Ledger.pulled_before`).
    """
    started = _sent_moment(record)
    if started is None:
        return 0
    sold = [capture_id for capture_id, at in _sales(store.inventory, sku) if (at or started) >= started]
    left_out = store.ledger.pulled_before(sku, started) if any(sold) else set()
    return sum(1 for capture_id in sold if str(capture_id) not in left_out)


def _sold_cards(inventory, sku: str, since: datetime) -> List[Tuple[Optional[str], datetime]]:
    """(capture id, when) for each copy of `sku` marked sold since `since`, pulled or by hand."""
    return [(capture_id, at) for capture_id, at in _sales(inventory, sku) if at is not None and at >= since]


def do_live_check(payload: dict) -> dict:
    """`POST /pipeline/live-check` — read what is live, settle the store, confirm the sends.

    IT RUNS ONLY WHEN ASKED. The screen asks when a receipt is due: its timer when the wait
    ends while the app is open, or its first visit to Pricing or Home after that. `force: true`
    is the manual "Check what is live" press, which runs even with nothing due.

    A SEND STILL INSIDE ITS WAIT IS NOT JUDGED BY A FORCED CHECK. Export From Live serves old
    figures for a while after a publish (D273, measured), so reading it early would call a copy
    missing that simply has not shown yet. `reconcile --live` holds those SKUs back itself.

    ONE RISE IS CREDITED ONCE, ACROSS RECEIPTS AND ACROSS CHECKS (`_credits`, the round-3
    review, H1). The rise per SKU is measured from one baseline, and every copy an earlier check
    already credited out of it is taken off first. What is left goes to the receipts that could
    have caused it: a send whose upload Banchi saw succeed before a send it did not, and both
    before a downloaded file, whose upload time nobody knows.
    """
    # ONE CHECK AT A TIME IN THIS SERVER: two at once would each credit the same rise, since
    # neither has written its credit when the other reads the ledger.
    with _CHECK:
        return _live_check(bool(payload.get("force")))


_CHECK = threading.Lock()

#: The order a rise is credited in (`_credits`). A SEND BANCHI SAW MADE LIVE is the likeliest
#: cause of a rise, an UNCONFIRMED send the next, and a DOWNLOADED FILE the last: the owner
#: uploads it by hand at a time nobody here knows, or never.
TIER_PUBLISHED, TIER_UNCONFIRMED, TIER_DOWNLOAD = 0, 1, 2


def _tier(record: dict) -> int:
    if record.get("kind") == KIND_DOWNLOAD:
        return TIER_DOWNLOAD
    return TIER_PUBLISHED if record.get("published_at") and not _uncertain(record) else TIER_UNCONFIRMED


def _press_order(stamp: str, record: dict) -> Tuple[datetime, int, str]:
    """The order presses happened in: the second the press read its baseline, then the moment
    it took its stamp to the nanosecond (`pressed_ns`), then the stamp for a receipt older than
    that field. One key for the receipt list and the credit ledger, so both agree which of two
    presses in one second came first."""
    return (_pressed_at(stamp, record), int(record.get("pressed_ns") or 0), stamp)


def _pressed_at(stamp: str, record: dict) -> datetime:
    """When the press read its baseline: the receipt's `at`, or the time its stamp names."""
    at = store_clock.parse(record.get("at"))
    if at is not None:
        return at
    try:
        return datetime.strptime(stamp[:15], "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.min.replace(tzinfo=timezone.utc)


def _settled(record: dict, now: datetime) -> bool:
    """Is this receipt's result final? A final result is a credit other checks take off the
    rise; a pending one is judged again when it is due."""
    return bool(record.get("check")) and state_of(record, now) in ("checked", "short", "taken_back")


def _credited(record: dict, sku: str, sent: int) -> int:
    """Copies of `sku` this receipt's last check credited it with: the ledger's entry."""
    check = record.get("check") or {}
    by_sku = check.get("found_by_sku")
    if isinstance(by_sku, dict) and sku in by_sku:
        return int(by_sku[sku])
    for row in check.get("missing") or []:
        if str(row.get("sku")) == sku:
            return int(row.get("found", 0))
    return int(sent)


def _credits(
    receipts: Sequence[Tuple[str, dict]],
    due: frozenset,
    sent_by: Dict[str, Dict[str, int]],
    live_now: Dict[str, int],
    now: datetime,
) -> Dict[str, Dict[str, int]]:
    """Stamp -> SKU -> copies found, for every due receipt. THE ONE CREDIT LEDGER PER SKU.

    THE ROUND-3 REVIEW'S H1. The round-3 check measured each SKU's rise from the oldest due
    receipt and handed it out oldest first, whatever the receipt's kind and whatever an earlier
    check had credited. So (A) a downloaded file nobody uploaded took the credit for a send that
    went live, and that live send was offered back; and (B) two checks, each from its own stale
    baseline, both credited the one copy TCGplayer held.

    THE GROUP. Per SKU, the due receipts, and every other receipt whose copies could lie inside
    the rise measured from the group's oldest baseline: one pressed at or after that baseline
    was read, and one whose result was not yet final when it was read. The group grows until no
    receipt joins; the rise is measured once, from its oldest member's baseline, plus the copies
    sold since.

    THE LEDGER. A member with a final result keeps it: what an earlier check credited it is
    taken off the rise first, so no copy is credited twice across checks. The rest is handed to
    the due members by tier (`_tier`), oldest first within a tier. A pending send that is not
    due yet is served before any due download, so a file's credit is never a send's copy; it is
    NOT served before a due send, whose copies may simply be the ones that showed first.

    MEASURING FROM AN OLDER BASELINE IS NEVER WRONG, ONLY WIDER: every receipt pressed since it
    is in the group, with its credit taken off. What the ledger cannot see is a copy that went
    live with no receipt at all (a hand upload); that over-credits, which holds copies out of
    the next send rather than sending them twice.
    """
    out: Dict[str, Dict[str, int]] = {stamp: {} for stamp in due}
    by_stamp = dict(receipts)
    pressed = {stamp: _pressed_at(stamp, record) for stamp, record in receipts}
    ranks = {stamp: _press_order(stamp, record) for stamp, record in receipts}
    final = {stamp: _settled(record, now) for stamp, record in receipts}
    checked_at = {stamp: store_clock.parse(record.get("checked_at")) for stamp, record in receipts}
    skus = sorted({sku for stamp in due for sku in sent_by.get(stamp, {})})
    read_store = functools.cache(lambda: Store().read())
    for sku in skus:
        members = [stamp for stamp in sent_by if sku in sent_by[stamp]]
        group = {stamp for stamp in members if stamp in due}
        while True:
            since = min(pressed[stamp] for stamp in group)
            joined = {
                stamp
                for stamp in members
                if stamp not in group
                and (
                    pressed[stamp] >= since
                    or not final[stamp]
                    or checked_at[stamp] is None
                    or checked_at[stamp] >= since
                )
            }
            if not joined:
                break
            group |= joined
        anchor = min(group, key=lambda stamp: ranks[stamp])
        record = by_stamp[anchor]
        before = int(_baseline(record).get(sku, 0))
        rise = live_now.get(sku, 0) - before + _sold_since(record, sku, read_store())
        left = rise - sum(
            _credited(by_stamp[stamp], sku, sent_by[stamp][sku])
            for stamp in group
            if stamp not in due and final[stamp]
        )
        left = max(0, left)

        def order(stamp: str) -> Tuple[datetime, int, str]:
            return ranks[stamp]

        judged = sorted((stamp for stamp in group if stamp in due), key=lambda st: (_tier(by_stamp[st]), order(st)))
        pending_sends = [
            stamp
            for stamp in group
            if stamp not in due and not final[stamp] and _tier(by_stamp[stamp]) != TIER_DOWNLOAD
        ]
        reserved = False
        for stamp in judged:
            if not reserved and _tier(by_stamp[stamp]) == TIER_DOWNLOAD:
                # THE SENDS STILL INSIDE THEIR WAIT ARE SERVED BEFORE ANY FILE.
                left = max(0, left - sum(int(sent_by[st][sku]) for st in pending_sends))
                reserved = True
            given = max(0, min(int(sent_by[stamp][sku]), left))
            out[stamp][sku] = given
            left -= given
    return out


def _price_check(
    record: dict, live_prices: Dict[str, str], live_now: Dict[str, int], read_at: str, before: Optional[str]
) -> dict:
    """Did TCGplayer's price become the file's, for every price-only row? The mark-down's own
    test (`_resolve_markdown`), per row. A row whose price differs is named, and nothing is
    offered back for it: another price change is the way a live price moves again.

    A CARD WITH NO COPY LIVE AT THE CHECK IS `gone`, never missing (round 6, N2): it sold out,
    so there is no price left to show, and the receipt settles rather than reading short for
    ever. It is named.

    A PRICE NOT FOUND KEEPS THE FIRST READ THAT DID NOT FIND IT (`since`): a short send is read again
    by itself, and by then the next price may stand in its place, which says nothing of this one
    (`_price_stood`). `read_at` is this read. `before` is the read of the check in `record`, for a
    row written with no `since`."""
    first = {
        str(row.get("sku")): row.get("since") or before
        for row in (record.get("price_check") or {}).get("missing") or []
    }
    missing = []
    gone = []
    prices = record.get("prices") or {}
    for sku, entry in sorted(prices.items()):
        if int(live_now.get(sku, 0)) <= 0:
            gone.append({"sku": sku, "name": (record.get("names") or {}).get(sku, "")})
            continue
        wanted = _price(str((entry or {}).get("price") or ""))
        live = live_prices.get(sku, "")
        if wanted is None or _price(live) != wanted:
            missing.append(
                {
                    "sku": sku,
                    "name": (record.get("names") or {}).get(sku, ""),
                    "price": (entry or {}).get("price"),
                    "live": live or None,
                    "since": first.get(sku) or read_at,
                }
            )
    return {
        "expected": len(prices),
        "matched": len(prices) - len(missing) - len(gone),
        "missing": missing,
        "gone": gone,
    }


def _open_takes(record: dict) -> Dict[str, int]:
    """SKU -> copies of each take-off on this receipt that no live read has settled or lapsed."""
    closed = set(record.get("take_settled") or []) | set(record.get("take_lapsed") or [])
    return {sku: int(n) for sku, n in (record.get("taken_off") or {}).items() if sku not in closed}


def _outstanding_takes(receipts: Optional[Sequence[Tuple[str, dict]]] = None) -> set:
    """The SKUs with a take-off outstanding: written (a press or a download) and neither settled
    by a live read nor lapsed as never landed. A failed press wrote nothing that can land.
    A caller listing many cards passes the `receipts` it already read."""
    out: set = set()
    for _stamp, record in _receipts() if receipts is None else receipts:
        if record.get("failure") or record.get("taken_back_at"):
            continue
        out.update(_open_takes(record))
    return out


def waiting_take_off_says(skus: Sequence[str], then: str) -> Optional[str]:
    """What a correction held by outstanding take-offs says: where each take-off is, and when and
    where Banchi checks it. Several listings are said once. None where none is outstanding. No server
    job checks by itself (`app/src/liveCheck.ts`), so the sentence names the visit that does."""
    wanted = set(map(str, skus))
    waiting = [record for stamp, record in _receipts() if wanted & set(_outstanding_takes([(stamp, record)]))]
    if not waiting:
        return None
    until = max(filter(None, map(_wait_until, waiting)), default=None)
    after = f" after {clock(until)}" if until is not None and until > store_clock.now() else ""
    downloaded = any(record.get("kind") == KIND_DOWNLOAD for record in waiting)
    if len(wanted) > 1:
        where = (
            "Take-offs of those listings are already waiting. Upload each file you downloaded on "
            "TCGplayer if you have not."
            if downloaded
            else "Take-offs of those listings are already waiting for a TCGplayer check."
        )
    else:
        where = (
            "A take-off of that listing is in a file you downloaded, and TCGplayer has not shown it yet. "
            "Upload the file on TCGplayer if you have not."
            if downloaded
            else "A take-off of that listing is already waiting for a TCGplayer check."
        )
    return f"{where} Open Pricing{after}, so Banchi can check TCGplayer. Once it has, {then}."


class Room(NamedTuple):
    """What a correction weighs for one SKU (`correction_room`)."""

    may_be_live: int  # copies that may be live now, which the cards that stay must cover
    held: int  # copies on hand that orders hold, so none of them stays
    unpulled: int  # of `held`, copies of shipped orders with no card pulled
    unchecked: List[dict]  # the receipts of the sends not read since


def correction_room(sku: str, listing, store) -> Room:
    """What a correction of one card of `sku` must leave cards for (D252).

    WHAT MAY BE LIVE is the last reading's `live` and `unchecked_sent`, less what orders placed
    after the latest reading took, floored at 0 after the sum. WHAT ORDERS HOLD is the send's own
    count of bought copies (`Ledger.bought`): each copy an open order owes, and each copy of a
    shipped order whose card is neither pulled nor marked sold.

    AN ORDER AFTER THE READING takes each card pulled for it, each copy it owes, open or shipped,
    and each card marked sold that stands for one of its copies. A copy it takes with no card off
    the shelf is held too, so it counts once. A copy filled by hand or stood down with no card takes
    nothing off, since its card still reads as on the shelf. A MARK GOES TO AN ORDER THE READING
    HOLDS FIRST: nothing records whose card a mark was, and that order's card has left already. A
    mark that no order takes lowers nothing: the mark does not lower TCGplayer's quantity (D100),
    and a sale made there shows at the next reading."""
    unchecked, records = (0, []) if listing is None else unchecked_sent(sku, listing, store.send_claims)
    live = 0 if listing is None else int(listing.live)
    read_at = None if listing is None else listing.live_as_of
    # A READING THAT LEAVES THE FIGURE AS IT WAS moves no `live_as_of`, so the later time counts.
    since = max(filter(None, map(store_clock.parse, (read_at, pipeline_routes._live_read_at(sku)))), default=None)
    if since is None:
        # NEVER READ: only an order placed after the oldest of those sends can have bought a copy of one.
        since = min(filter(None, (store_clock.parse(record.get("at")) for record in records)), default=None)
    reading = Reading([], store)
    lines = reading.order_lines.get(sku, {})
    ledger, inventory = store.ledger, store.inventory
    # ONLY AN ORDER SURELY PLACED AFTER THE READING is not in its figure already.
    after: Set[str] = set() if since is None else {
        key for key in lines if (store_clock.earliest_moment(ledger.orders[key].placed_at) or since) > since
    }
    sold = functools.partial(resolve._sold_marks, inventory, sku)
    before = ledger.bought(
        sku,
        None,
        sold,
        {key: quantity for key, quantity in lines.items() if key not in after},
        lambda: reading.pulled,
        functools.partial(resolve._captured, inventory, sku, None),
    )
    sales = ledger.order_sales(sku, lines, None, lambda: reading.pulled, sold) if lines else []
    later = [sale for sale in sales if sale.order.key in after]
    # THE MARKS NO ORDER BEFORE THE READING TAKES are the later orders'.
    spare = max(0, sum(sale.marked for sale in sales) - len(before.marks))
    held_later = sum(sale.owed + sale.named for sale in later)
    taken = sum(len(sale.pulled) for sale in later) + held_later + spare
    unpulled = sum(sale.named for sale in later) + sum(
        count for order, count in before.orders if order_store.has_gone_out(order.status)
    )
    return Room(max(0, live + unchecked - taken), before.copies + held_later, unpulled, records)


def unchecked_sent(sku: str, listing, claims) -> Tuple[int, List[dict]]:
    """The copies of `sku` sent from here that `listing.live` may not count yet, and their receipts.

    A send raises `pushed` and never `live`. So every copy it carried may be live until this SKU has
    been read past the send's wait (`_take_back_after`: a downloaded file waits twice). A check that
    held the SKU back kept the stored figure and names no reading of it, so the copies it credited
    still count. The next store-wide read that reads the SKU counts them. A store-wide read reads
    only the SKUs its export has a row for. Such a read counts for a downloaded file that one check
    has read too, so with no sign-in a later read on the Runs screen ends the wait.
    """
    copies = 0
    records: List[dict] = []
    store_read = pipeline_routes._live_read_at(sku)
    for stamp, record in _receipts():
        if record.get("failure") or record.get("taken_back_at"):
            continue
        check, sent = record.get("check"), _copies_of(stamp, record, claims).get(sku, 0)
        checked = check is not None and sku in check.get("reading", (sku,))
        # THE COPIES THE CHECK FOUND are in `live` only where that check read this SKU.
        unfound = sent - (_credited(record, sku, sent) if checked else 0)
        if unfound <= 0:
            continue
        counted = (check.get("read_at") or record.get("checked_at")) if checked else None
        read = max(filter(None, map(store_clock.parse, (listing.live_as_of, store_read, counted))), default=None)
        due = _take_back_after(record)
        if read is None or (due is not None and read < due):
            copies += unfound
            records.append(record)
    return copies, records


def unchecked_send_says(sku: str, records: Sequence[dict], then: str) -> str:
    """What a correction held by `unchecked_sent` says: the read that counts the copies, and when."""
    session = _has_session()
    moments = [_next_check(record) if session else _take_back_after(record) for record in records]
    # A READ INSIDE THE SKU'S PUBLISH WAIT HOLDS IT BACK, so the read that counts comes after it.
    published = store_clock.parse(cmd_reprice.published_recently().get(sku))
    if published is not None:
        moments.append(published + _lag())
    until = max(filter(None, moments), default=None)
    later = until is not None and until > store_clock.now()
    said = (
        "Some of them are in a file you downloaded. Upload the file on TCGplayer if you have not. "
        if any(record.get("kind") == KIND_DOWNLOAD for record in records)
        else ""
    )
    if session:
        after = f" after {clock(until)}" if later else ""
        return f"{said}Open Pricing{after} and press Refresh, so Banchi can check TCGplayer. Once it has, {then}."
    after = f"After {clock(until)}, on" if later else "On"
    return (
        f"{said}{after} the Runs screen press Refresh, and in the sheet that opens press Fetch your live "
        f"listings, then Match the store. Then {then}."
    )


def _settle_takes(record: dict, live_now: Dict[str, int]) -> Dict[str, int]:
    """A check past the wait that finds a take-off's copies gone lowers `pushed` and sets `live`.

    GONE MEANS TCGPLAYER NOW SHOWS NO MORE THAN IT SHOWED AT THE PRESS LESS THE TAKE (`live_seen`
    is the press's own baseline). Each SKU settles once (`take_settled`); a take that never
    landed stays unsettled and the next send re-reads live and takes it again, so the same
    copies are never counted off twice."""
    done = list(record.get("take_settled") or [])
    lapsed = list(record.get("take_lapsed") or [])
    gone = {}
    # A SEND THAT STOPPED WHILE DECIDING WAS NEVER PUSHED, so no fall in the live count is its doing.
    unpushed = record.get("kind") == KIND_SEND and (record.get("unknown") or {}).get("stage") == "deciding"
    for sku, n in (record.get("taken_off") or {}).items():
        if sku in done or sku in lapsed:
            continue
        if not unpushed and live_now.get(sku, 0) <= max(0, int((record.get("live_seen") or {}).get(sku, 0)) - int(n)):
            gone[sku] = int(n)
        else:
            # STILL LIVE PAST THE WINDOW: it never landed, and only now may a new one be sized.
            lapsed.append(sku)
    record["take_settled"] = sorted(done + list(gone))
    record["take_lapsed"] = sorted(lapsed)
    return gone


#: The keys of a receipt a live check writes. Every other key belongs to another writer.
_CHECK_KEYS = (
    "check",
    "rechecks",
    "price_check",
    "copies",
    "copies_total",
    "checked_at",
    "first_checked_at",
    "take_settled",
    "take_lapsed",
    "take_marked",
)


def _write_check(directory: Path, record: dict) -> dict:
    """Write what a live check found onto the receipt as it reads NOW, and answer that. The check
    read its copy before the TCGplayer fetch, so a Take Back or a Dismiss may have landed since:
    only the check's own keys are set. The caller holds the store's lock."""
    fresh = _read(directory)
    fresh.update({key: record[key] for key in _CHECK_KEYS if key in record})
    _write(directory, fresh)
    return fresh


def _lower_takes(
    gone: Dict[str, int], live_now: Dict[str, int], settling: Sequence[Tuple[str, dict]] = ()
) -> Dict[str, dict]:
    """One store write for every take-off a check settled: `pushed` falls, `live` is the read, and
    each receipt that settled one (`settling`) is written inside it. Answers those receipts by
    stamp, as written.

    THEY LAND TOGETHER. A receipt write or a commit that fails rolls the store back and puts back
    every receipt written, so the next check settles the take again, and once. A server that stops
    before the commit puts nothing back, so each claim is marked in that same commit, and
    `_mend_takes` lowers what a receipt names (`take_marked`) and no claim holds."""
    written: Dict[str, dict] = {}
    if not gone:
        return written
    undo: list = []
    with _receipt_undone_on_failure(undo), Store().write() as writable:
        for sku, n in gone.items():
            listing = writable.inventory.listings.get(sku)
            if listing is None:
                continue
            listing.unpush(n, None)
            listing.set(master.LIVE, live_now.get(sku, 0))
        for stamp, record in settling:
            directory = sends_dir() / stamp
            was = _read(directory)
            settled = set(record.get("take_settled") or []) - set(was.get("take_settled") or [])
            record["take_marked"] = sorted(set(was.get("take_marked") or []) | settled)
            writable.send_claims.mark_taken_off(stamp, settled)
            undo.append((directory, was, _CHECK_KEYS))
            written[stamp] = _write_check(directory, record)
    return written


def _unlowered_takes(receipts: Sequence[Tuple[str, dict]], claims) -> Dict[str, Dict[str, int]]:
    """Stamp -> SKU -> copies, for each take-off a receipt says settled that the store never lowered."""
    out: Dict[str, Dict[str, int]] = {}
    for stamp, record in receipts:
        takes = record.get("taken_off") or {}
        marked = [sku for sku in record.get("take_marked") or [] if sku in takes]
        left = claims.not_taken_off(stamp, marked) if marked else []
        if left:
            out[stamp] = {sku: int(takes[sku]) for sku in left}
    return out


def _mend_takes() -> None:
    """Lower the sent count for each take-off whose settle stopped between its receipt and the
    store's commit (`_lower_takes`). No check reads such a receipt again, so its copies would stay
    counted out for ever. One count per SKU, as the settle counted it. The caller holds `_CHECK`."""
    receipts = [(stamp, record) for stamp, record in _receipts() if record.get("take_marked")]
    if not receipts or not _unlowered_takes(receipts, Store().read().send_claims):
        return
    with Store().write() as writable:
        gone: Dict[str, int] = {}
        for stamp, takes in _unlowered_takes(receipts, writable.send_claims).items():
            for sku, n in takes.items():
                gone.setdefault(sku, n)
            writable.send_claims.mark_taken_off(stamp, takes)
        for sku, n in gone.items():
            listing = writable.inventory.listings.get(sku)
            if listing is not None:
                listing.unpush(n, None)


def _stopped_uncounted(record: dict, now: datetime) -> bool:
    """Did this press stop while deciding, with no copy counted, and is its wait past?"""
    wait = _wait_until(record)
    return (
        record.get("phase") == PHASE_DECIDING
        and not record.get("copies")
        and not record.get("failure")
        and (wait is None or wait <= now)
        and not _press_running(record)
    )


def _counted_a_copy(claim) -> bool:
    """Did `emit` count a copy under this claim? A price change and a take-off are claimed at 0."""
    return any(int(n) > 0 for n in claim.skus.values())


def _prices_alone(claim, directory: Path) -> bool:
    """Does this claim hold price changes and nothing else? The written file tells them from a
    take-off. A file that cannot be read may hold one."""
    written = sorted(directory.glob("import*.csv"))
    if _counted_a_copy(claim) or len(written) != 1:
        return False
    return _takes_and_prices(written[0]).get("taken_off") == {}


def _close_uncounted(now: datetime) -> None:
    """A press that stopped while deciding, with no copy counted, sent nothing: close it as failed
    and release its claim, so no check reads its 0 of 0 copies as live. The claim is read under the
    store's lock, where `emit` writes it with the count. A claim row nobody can read is kept.

    THE RELEASE IS COMMITTED BEFORE THE RECEIPT SAYS FAILED. No check reads a failed receipt again,
    so one written over a failed commit would keep its claim live, and every later send of those
    cards would be refused. A failure between the two leaves the receipt open for the next check."""
    stopped = [stamp for stamp, record in _receipts() if _stopped_uncounted(record, now)]
    if not stopped:
        return
    released: List[str] = []
    with Store().write() as writable:
        for stamp in stopped:
            if not _stopped_uncounted(_read(sends_dir() / stamp), now):
                continue
            claim = writable.send_claims.get(stamp)
            if stamp in writable.send_claims.entries and (claim is None or _counted_a_copy(claim)):
                continue
            writable.send_claims.release(stamp, "stopped")
            released.append(stamp)
    for stamp in released:
        directory = sends_dir() / stamp
        with files.exclusive(Store().directory):
            record = _read(directory)
            record["phase"] = PHASE_DONE
            record["failure"] = {
                "code": "send_stopped",
                "message": "Banchi stopped before this send counted a copy, so nothing was sent.",
            }
            record["taken_back_at"] = store_clock.iso(now)
            _write(directory, record)


def _settle_old_takes(live_now: Dict[str, int]) -> None:
    """Settle or lapse, off a press's own live read, each take-off whose wait is over, before the
    press sizes any. A tab read before an old take-off file runs no live check, so that row would
    still read as outstanding and the press would take nothing off.

    AN UNCERTAIN SEND IS LEFT TO THE LIVE CHECK: it still holds its claim, which only that check
    releases, so a new take-off of its card would refuse the whole press."""
    now = store_clock.now()
    with _CHECK:  # the live check's own lock: both rewrite whole receipts
        _mend_takes()
        lowered: Dict[str, int] = {}
        settling: List[Tuple[str, dict]] = []
        lapsed: List[Tuple[str, dict]] = []
        for stamp, record in _receipts():
            wait = _wait_until(record)
            if _uncertain(record) or (wait is not None and now < wait) or not _outstanding_takes([(stamp, record)]):
                continue
            gone = _settle_takes(record, live_now)
            for sku, n in gone.items():
                lowered.setdefault(sku, n)
            (settling if gone else lapsed).append((stamp, record))
        # A RECEIPT THAT SETTLED A TAKE IS WRITTEN WITH THE STORE, as in `_live_check`.
        _lower_takes(lowered, live_now, settling)
        for stamp, record in lapsed:
            with files.exclusive(Store().directory):
                _write_check(sends_dir() / stamp, record)


def _changed_holds(skus, reading: Reading) -> Dict[str, int]:
    """SKU -> the held count `reading` judges, for each SKU whose listing holds another figure."""
    changed: Dict[str, int] = {}
    for sku in sorted(skus):
        judged = _sku_snapshot(sku, reading)
        listing = reading.store.inventory.listings.get(sku)
        if judged is None or judged.awaiting_orders or listing is None:
            continue
        if int(listing.held_copies) != judged.removed:
            changed[sku] = judged.removed
    return changed


def _hold_removed(skus) -> None:
    """Write each SKU's hand-removed copies to its listing (D273 R-S4).

    The count is what `_sku_snapshot` judges `removed` NOW, read after this check's receipts are
    written, so a drop since the last check is held and a copy that came back is released. A SKU
    the snapshot cannot judge, or one that waits on an order sync, keeps the count it has. A
    taken-back receipt still counts the copies it kept (`_kept`), so Take Back never clears a hold.
    Only `do_unhold` clears it, and a check lowers it to the figure it judges.

    A SKU IS JUDGED ON A READ SNAPSHOT FIRST, which holds no writer up: judging every name ever
    sent inside the write refused captures and sales. Only a SKU whose count would change is
    judged again inside the store write, and that second figure is the one written, so a sale
    that landed between the two is counted. Unhold cannot land there (`_CHECK`).
    """
    changed = _changed_holds(skus, _reading())
    if not changed:
        return
    with Store().write() as writable:
        for sku, removed in _changed_holds(changed, _reading(writable)).items():
            writable.inventory.listings[sku].hold(removed)


def _live_check(force: bool) -> dict:
    now = store_clock.now()
    _close_uncounted(now)
    _mend_takes()
    receipts = _receipts()
    due = [(stamp, record) for stamp, record in receipts if _due(record, now)]
    due.reverse()  # OLDEST FIRST — `_receipts` is newest first.
    markdowns = _markdown_due_list(now)
    if not due and not markdowns and not force:
        status = do_sends()
        return {"ran": False, "check_at": status["check_at"], "checked": []}

    name, path = _fetch_live("checked")
    # NOTHING PLACED AFTER THIS IS IN THE EXPORT. The next whole second, because `now` drops the
    # fraction and an order placed inside it must not read as placed after the reading.
    read_at = store_clock.now() + timedelta(seconds=1)
    # THE SKUS `reconcile --live` KEEPS ITS STORED FIGURE FOR (inside the publish window), read
    # on its own clock before and after it runs, so a SKU that crossed the window's edge mid-run
    # counts as kept. A kept figure is no reading, and `check.reading` leaves it out.
    kept = set(cmd_reprice.published_recently())
    console = _reconcile(path, "checked")
    kept |= set(cmd_reprice.published_recently())
    live_now = _live_quantities(path, "checked")
    claims = Store().read().send_claims
    listings = Store().read().inventory.listings
    # EVERY RECEIPT THAT MAY STILL HOLD COPIES AT TCGPLAYER is in the ledger, with the copies a
    # Take Back returned left out. A failed press put its copies back with nothing left there, so
    # it holds none.
    sent_by = {
        stamp: {sku: _less_back(record, sku, n) for sku, n in _copies_of(stamp, record, claims).items()}
        for stamp, record in receipts
        if not record.get("failure")
    }
    # THE PRICES A SEND CHANGED ARE READ OFF THE SAME EXPORT, once, only when one carried any.
    live_prices = _live_prices(path) if any(record.get("prices") for _, record in due) else {}
    due_stamps = frozenset(stamp for stamp, _ in due)
    credits = _credits(receipts, due_stamps, sent_by, live_now, now)

    lowered: Dict[str, int] = {}
    settling: List[Tuple[str, dict]] = []
    finish: List[Tuple[str, dict]] = []
    for stamp, record in due:
        copies = sent_by.get(stamp, {})
        missing = []
        found_total = 0
        found_of: Dict[str, int] = {}
        was_short = state_of(record, now) == "short"
        found_before = int((record.get("check") or {}).get("found", 0))
        prior = (record.get("check") or {}).get("found_by_sku")
        before = (record.get("check") or {}).get("read_at") or record.get("checked_at")
        for sku, sent in copies.items():
            # A CREDIT NEVER FALLS (D273 R-S4): a copy a check saw live was live once, and a read after
            # the owner took it down must not turn it into a copy that never showed.
            found = max(credits[stamp].get(sku, 0), min(int(sent), int((prior or {}).get(sku, 0))))
            found_total += found
            found_of[sku] = found
            if found < sent:
                missing.append(
                    {
                        "sku": sku,
                        "name": (record.get("names") or {}).get(sku, ""),
                        "sent": int(sent),
                        "found": found,
                    }
                )
        record["check"] = {
            "export": name,
            "read_at": store_clock.iso(read_at),
            "found": found_total,
            "expected": sum(int(n) for n in copies.values()),
            "missing": missing,
            # THE LEDGER'S ENTRY FOR THIS RECEIPT: what a later check takes off the rise.
            "found_by_sku": {sku: int(found_of[sku]) for sku in sorted(copies)},
            # THE STORE'S FIGURE AS THE RECONCILE LEFT IT, per SKU: the snapshot
            # (`_live_reading`) dates it by this check. A SKU the reconcile kept is not here.
            "reading": {
                sku: {"live": int(listings[sku].live), "as_of": listings[sku].live_as_of}
                for sku in sorted(copies)
                if sku in listings and sku not in kept
            },
        }
        # A SHORT SEND READ AGAIN THAT FOUND NOTHING NEW counts toward `RECHECK_LIMIT`.
        record["rechecks"] = (
            int(record.get("rechecks") or 0) + 1 if was_short and found_total == found_before else 0
        )
        if record.get("prices"):
            record["price_check"] = _price_check(record, live_prices, live_now, store_clock.iso(read_at), before)
        record.setdefault("copies", copies)
        record["copies_total"] = record.get("copies_total") or sum(copies.values())
        record["checked_at"] = store_clock.iso(now)
        if _checked_past_wait(record) and not record.get("first_checked_at"):
            # THE FIRST CHECK PAST THE WAIT, KEPT: a downloaded file's copies come back only
            # after a second one, one wait later (`_second_check`).
            record["first_checked_at"] = store_clock.iso(now)
        if _checked_past_wait(record):
            gone = _settle_takes(record, live_now)
            for sku, n in gone.items():
                lowered.setdefault(sku, n)
            if gone:
                settling.append((stamp, record))
        finish.append((stamp, record))

    # A CHECK PAST THE WAIT RESOLVES A HOLD: what is live is now known, and what is not can be taken
    # back. The claim goes whether the copies were found or not. THE RELEASE IS COMMITTED BEFORE THE
    # RECEIPT SAYS CHECKED: no later check reads a checked receipt, so one written over a failed
    # release would keep its claim live. A failure between the two leaves the receipt due.
    for stamp, record in finish:
        if _checked_past_wait(record):
            _release(stamp, "checked")
    # A RECEIPT THAT SETTLED A TAKE IS WRITTEN WITH THE STORE (`_lower_takes`), and the rest after
    # it: a settle kept on a receipt over a failed store write would never be retried.
    written = _lower_takes(lowered, live_now, settling)
    as_written: List[Tuple[str, dict]] = []
    for stamp, record in finish:
        if stamp in written:
            record = written[stamp]
        else:
            with files.exclusive(Store().directory):
                record = _write_check(sends_dir() / stamp, record)
        as_written.append((stamp, record))
    for stamp in markdowns:
        _resolve_markdown(stamp, path, now)
    _hold_removed({sku for copies in sent_by.values() for sku in copies})

    # ONE READING FOR THE WHOLE ANSWER, taken once every receipt is written.
    reading, held = _reading(), _held_stamps()
    checked = [_summary(stamp, record, now, held, reading) for stamp, record in as_written]
    return {"ran": True, "export": name, "checked": checked, "console": console}


# ------------------------------------------------------------------ the mark-down, one press


def _markdown_skus(directory: Path) -> List[str]:
    return sorted(
        {
            tcgcsv.sku_cell(row)
            for row in tcgcsv.read_export(directory / cmd_reprice.SENT).rows
        }
        - {""}
    )


def _markdown_unknown(record: Optional[dict]) -> bool:
    return bool(record and record.get("unknown") and not record.get("published_at")
                and not (record.get("unknown") or {}).get("resolved"))


def markdown_unconfirmed(stamp: str) -> bool:
    """Has this mark-down a send that nobody confirmed yet: an unknown outcome, or a claim still held.
    A send is refused `send_held` while it has one. The claim is read first (`_markdown_records`)."""
    claim = Store().read().send_claims.get(f"{MARKDOWN_CLAIM}{stamp}")
    record = pipeline_routes._read_push(pipeline_routes._markdowns_dir() / stamp)
    return _markdown_unknown(record) or (claim is not None and claim.live)


def markdown_sent(directory: Path) -> List[str]:
    """The SKUs a published mark-down sent (`sent.csv`), or none where it is not published or keeps no copy."""
    record = pipeline_routes._read_push(directory) or {}
    if not record.get("published_at") or not (directory / cmd_reprice.SENT).is_file():
        return []
    return _markdown_skus(directory)


# EACH MARK-DOWN'S SENT PRICES, PARSED ONCE PER VERSION OF ITS `sent.csv`.
_MARKDOWN_PRICES = files.FileMemo()


def _parse_markdown_prices(sent: Path) -> Dict[str, tuple]:
    """SKU -> (the price the mark-down sent, the price its read saw asked), off `sent.csv` and the survey beside it."""
    survey = json.loads(sent.with_name(cmd_reprice.SURVEY).read_text("utf-8"))
    was = {str(row.get("sku")): row.get("asking") for row in survey.get("skus") or []}
    return {sku: (price, was.get(sku)) for sku, price in _price_rows(sent).items()}


def sent_prices(asked: Dict[str, Optional[str]], read_at: Optional[int]) -> Tuple[Dict[str, str], Dict[str, str]]:
    """What the newest published send or mark-down of each card says about a saved price the export does not ask.

    `asked` is SKU -> the price the export asks, and `read_at` is when that export was read (UNIX seconds, None where
    unknown). The first answer is SKU -> the price the press took to TCGplayer, for a card whose export still asks what
    the press replaced. A SKU the press's check did not find at its new price is left out of it. The second is SKU ->
    the press's stamp, where the export was read after TCGplayer's publish wait (`_lag`): that read answers for the
    card, so the press no longer does. A read inside the wait may still ask the old price."""
    sent: Dict[str, str] = {}
    past: Dict[str, str] = {}
    if not asked:
        return sent, past
    # Each published press: when, its stamp, SKU -> (the price sent, the price it replaced), and the SKUs its check did not find.
    presses: List[Tuple[str, str, Dict[str, tuple], set]] = []
    for stamp, record in _receipts():
        if not record.get("published_at"):
            continue
        went = {sku: (row.get("price"), row.get("was")) for sku, row in (record.get("prices") or {}).items()}
        went.update({str(row.get("sku")): (row.get("price"), row.get("was")) for row in record.get("moves") or []})
        missing = {str(row.get("sku")) for row in (record.get("price_check") or {}).get("missing") or []}
        presses.append((str(record["published_at"]), stamp, went, missing))
    for stamp in pipeline_routes._stamps():
        directory = pipeline_routes._markdowns_dir() / stamp
        record = pipeline_routes._read_push(directory) or {}
        if not record.get("published_at") or not (directory / cmd_reprice.SENT).is_file():
            continue
        try:
            went = _MARKDOWN_PRICES.get(directory / cmd_reprice.SENT, _parse_markdown_prices)
        except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
            files.log_cause("reading a mark-down's sent prices", exc)
            continue
        presses.append((str(record["published_at"]), stamp, went, set()))

    settled: set = set()
    for at, stamp, went, missing in sorted(presses, key=lambda press: press[0], reverse=True):
        published = store_clock.parse(at)
        read_since = read_at is not None and published is not None and read_at >= (published + _lag()).timestamp()
        # THE NEWEST PRESS THAT NAMED A CARD ANSWERS FOR IT.
        for sku in (went.keys() & asked.keys()) - settled:
            settled.add(sku)
            price, was_price = went[sku]
            if read_since:
                past[sku] = stamp
            elif sku not in missing and _price(str(was_price or "")) == _price(str(asked[sku] or "")):
                sent[sku] = str(price)
    return sent, past


_FILE_PRICES = files.FileMemo()


def _file_prices(path: Path) -> Dict[str, str]:
    """SKU -> price, for every row of a sent file or a live export."""
    return {tcgcsv.sku_cell(row): str(row.get(tcgcsv.PRICE_COLUMN) or "") for row in tcgcsv.read_export(path).rows}


def _file_carries(path: Path, sku: str, price: str) -> bool:
    try:
        carried = _FILE_PRICES.get(path, _file_prices).get(sku)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        files.log_cause("reading a file's prices", exc)
        return False
    return carried is not None and _price(carried) == _price(price)


def _live_asked(sku: str, price: str, after: int, until: Optional[int]) -> bool:
    """Did a live export read after `after`, and by `until` where that is given, ask `price` for `sku`?"""
    for path in (files.inventory_dir() / pipeline_routes.LIVE_DIR).glob(f"{pipeline_routes.LIVE_PREFIX}*.csv"):
        try:
            read_at = int(path.stat().st_mtime)
        except OSError:
            continue
        if after < read_at and (until is None or read_at <= until) and _file_carries(path, sku, price):
            return True
    return False


def _price_stood(record: dict, sku: str, replaced_at: Optional[int]) -> bool:
    """Does this send's receipt say its price for `sku` stood at TCGplayer? The press published it, or a live check
    found it: a downloaded file, and a press TCGplayer did not answer, say nothing until one does. A check that did
    not find the new price says it did not stand, over the publish too. It says nothing about a published price
    where the first read that did not find it (`since`) came after `replaced_at`, when the next price that stood
    was posted."""
    priced = record.get("price_check")
    checked = priced if isinstance(priced, dict) else {}
    missed = next((row for row in checked.get("missing") or [] if str(row.get("sku")) == sku), None)
    if missed is not None:
        checked_read = (record.get("check") or {}).get("read_at") or record.get("checked_at")
        read = store_clock.parse(missed.get("since") or checked_read)
        replaced = replaced_at is not None and read is not None and read.timestamp() > replaced_at
        return replaced and bool(record.get("published_at"))
    if record.get("published_at"):
        return True
    if sku in (record.get("prices") or {}) and isinstance(priced, dict):
        return sku not in {str(row.get("sku")) for row in priced.get("gone") or []}
    sent = int((record.get("copies") or {}).get(sku, 0))
    return bool(record.get("check")) and sent > 0 and _credited(record, sku, sent) > 0


def stood_postings(sku: str, rows: Sequence[dict]) -> List[dict]:
    """`rows`, the postings of one SKU, less each that a send or a mark-down wrote and never took to TCGplayer.

    A MARK-DOWN'S stands where its sent file carries that price and it was published, or a live export read
    before the next price that stood was posted asks it: a downloaded file is uploaded by hand, with no receipt. A
    SEND'S is the newest press before it, inside the time `emit` may run, whose file carries that price, and stands
    as `_price_stood` says, or where such an export asks it, whatever a later check says. A posting that no receipt
    answers for stays (`emit` by hand), and so does a take-off's, which keeps the live price."""
    if not rows:
        return []
    receipts = _receipts()

    def stood(row: dict, until: Optional[int]) -> bool:
        if row["source"] == postings.TAKE_OFF:
            return True
        price, at = str(row["price"]), int(row["at"])
        markdown = pipeline_routes._markdowns_dir() / str(row.get("run") or "")
        if row["source"] == "reprice" and row.get("run") and markdown.is_dir():
            record = pipeline_routes._read_push(markdown) or {}
            if not _file_carries(cmd_reprice.sent_rows(markdown), sku, price):
                return False
            return bool(record.get("published_at")) or _live_asked(sku, price, at, until)
        for stamp, record in receipts:
            pressed = _pressed_at(stamp, record).timestamp()
            if not int(pressed) <= at <= pressed + pipeline_routes.STEP_TIMEOUT_S:
                continue
            directory = sends_dir() / stamp
            names = record.get("files") or [path.name for path in directory.glob("import*.csv")]
            if any(_file_carries(directory / name, sku, price) for name in names):
                return _price_stood(record, sku, until) or _live_asked(sku, price, at, until)
        return True

    kept: List[dict] = []
    until: Optional[int] = None  # when the next price that stood was posted
    for row in reversed(rows):
        if stood(row, until):
            kept.append(row)
            if row["source"] != postings.TAKE_OFF:
                until = int(row["at"])
    return kept[::-1]


def do_markdown_send(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/markdowns/<stamp>/send` — read what is live, push, publish. One press.

    THE SAME RULINGS AS `do_send`, OVER A FILE THAT ONLY CHANGES PRICES. D100's zero rule on
    the transport is untouched (`tcg_import._check` with `listing=False`), so this file still
    cannot move a copy. What this press adds is the live read in front of it, the publish
    behind it, and — since the 2026-09-24 review — the same one-press lock and the same store
    claim a listing send takes, so two presses over one mark-down push it once.

    A CLEARLY REFUSED PUBLISH ROLLS THE UPLOAD BACK. An UNCLEAR one (500, no answer) keeps the
    receipt with its upload id and holds the SKUs until the live check past the wait compares
    TCGplayer's prices with the file's. There is no "Put the old prices back" (the owner's
    ruling): the way a live price changes again is another mark-down.

    A PRESS THAT STOPS PARTWAY IS NEVER A CLAIM NOTHING RELEASES (the round-2 review, F2). An
    error after the push began is held as unknown (`_markdown_settle`); one before it releases
    the claim, since nothing can be waiting at TCGplayer. A press whose SERVER DIED leaves a
    claim no running press holds, and `_markdown_records` reads that claim as an unknown
    mark-down, so the check past the wait resolves it by comparing prices. The owner never
    has to send a price again to free the cards.
    """
    with _marks_not_sent():
        return _do_markdown_send(stamp, payload)


def _do_markdown_send(stamp: str, payload: dict) -> dict:
    directory = pipeline_routes._open_markdown(stamp)
    _refuse_unreadable_claim()
    if not (directory / cmd_reprice.IMPORT).is_file():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "no_import_file",
            "This mark-down has no file to send yet. Check the prices first; nothing was sent.",
        )
    if not bool(payload.get("confirm")):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "A send changes what buyers pay, so it needs your confirmation. Nothing was sent.",
        )
    with _press("markdown"):
        progress: Dict[str, bool] = {}
        try:
            return _markdown_send(stamp, directory, progress)
        except Exception as caught:  # noqa: BLE001 — every failure after the claim ends known
            _end_press(
                lambda failed: _markdown_settle(stamp, directory, progress, failed),
                lambda: bool(progress.get("pushing")),
                caught,
            )


def _markdown_send(stamp: str, directory: Path, progress: Dict[str, bool]) -> dict:
    record = pipeline_routes._read_push(directory)
    if record is not None and record.get("published_at"):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "already_published",
            f"These prices went live at {_said_time(record['published_at'])}. Nothing was sent.",
        )
    claim = f"{MARKDOWN_CLAIM}{stamp}"
    if markdown_unconfirmed(stamp):
        # A LIVE CLAIM OF ITS OWN, WITH NO PRESS RUNNING, is a press that died: its outcome is
        # the check's to say, exactly as an unclear publish's is.
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_held",
            "TCGplayer has not confirmed this mark-down's last send. Banchi checks what is live "
            "after the wait and says what happened; nothing was sent again.",
        )
    if record is not None and (record.get("unknown") or {}).get("resolved"):
        record = None  # A RESOLVED, NOT-LIVE UPLOAD: this press starts a fresh one.
    if record is None:
        _markdown_fresh(directory)
    # THE ROWS THIS PRESS SENDS ARE TAKEN ASIDE BEFORE ANYTHING READS THEM. An apply may rewrite
    # `import.csv` while the press runs or while its send is held: the claim, the checks, the push
    # and the check past the wait all read this copy.
    sent = directory / cmd_reprice.SENT
    shutil.copyfile(directory / cmd_reprice.IMPORT, sent)
    skus = _markdown_skus(directory)
    with Store().write() as writable:
        conflicts = writable.send_claims.overlap(skus, excluding=claim)
        if not conflicts:
            writable.send_claims.claim(
                claim, sendclaims.KIND_MARKDOWN, {sku: 0 for sku in skus}, pid=os.getpid()
            )
    if conflicts:
        other, shared = conflicts[0]
        # ANOTHER PRICE CHANGE HOLDS THESE CARDS: running or waiting on the check, in the listing send's own words.
        if other.stamp.startswith(MARKDOWN_CLAIM):
            raise _markdown_blocks(
                {"stamp": other.stamp, "skus": shared, "started_at": other.started_at}, "sent"
            )
        # A SEND THAT IS NOT RUNNING, WAITING ON THE CHECK, IS `send_held` (round 7, R6-4): the
        # card read "already running" over a send that had stopped and only waits to be read.
        waiting = _STAMP.match(other.stamp) and state_of(_read(sends_dir() / other.stamp)) == "unknown"
        if waiting:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "send_held",
                f"{len(shared)} of these cards are in a send whose result TCGplayer has not "
                f"confirmed (started {_said_time(other.started_at)}). They stay out of every price change "
                f"until Banchi checks what is live after the wait. Nothing was sent.",
            )
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "send_in_progress",
            f"Another send (started {_said_time(other.started_at)}) holds {len(shared)} of these cards. "
            f"Nothing was sent.",
        )
    _RUNNING["stamp"] = claim
    progress["claimed"] = True
    try:
        _, live_path = _fetch_live("sent")
        _reconcile(live_path, "sent")
    except PipelineRefusal:
        _release(claim, "failed")
        raise
    left: List[dict] = []
    if record is None:
        try:
            keep, left = _markdown_judge(directory, live_path)
        except PipelineRefusal:
            _release(claim, "failed")
            raise
        if left:
            # THE FILE IS WHAT IS PUSHED (`tcg_import.rows_from_csv`), so a row left out leaves
            # the file too. The check past the wait then compares only what went.
            current = tcgcsv.read_export(sent)
            tcgcsv.write_csv(
                sent,
                current.header,
                [row for row in current.rows if tcgcsv.sku_cell(row) in keep],
            )
        rows = tcg_import.rows_from_csv(sent.read_text(encoding="utf-8"))
        # FROM HERE AN UPLOAD MAY EXIST AT TCGPLAYER, whether or not its id comes back.
        progress["pushing"] = True
        _ASKED.upload = True
        try:
            upload = tcg_import.push_to_staged(rows, filename=cmd_reprice.IMPORT)
        except tcg_import.PushFailed as failed:
            if failed.upload_id is None:
                _release(claim, "failed")
                raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, failed.code, failed.message) from None
            if failed.rolled_back:
                _release(claim, "failed")
                _markdown_rolled_back(directory, str(failed.upload_id), failed.code, failed.message)
            _markdown_hold(directory, {"upload_id": failed.upload_id, "left": left}, "push", False, failed.message)
        except tcg_import.FetchRefusal as refusal:
            _release(claim, "failed")
            raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, refusal.code, refusal.message) from None
        pipeline_routes._record_push(directory, upload)
        # THE ROWS LEFT OUT STAY WITH THE RECEIPT, so a later answer never counts them as sent.
        record = dict(pipeline_routes._read_push(directory) or {}, left=left)
        pipeline_routes._write_push(directory, record)
    progress["pushing"] = True
    upload_id = str(record["upload_id"])

    def refused(code: str, message: str) -> NoReturn:
        # ROLLED BACK, AND ONLY THEN FREE: the next press starts a fresh upload.
        if _try_rollback(upload_id):
            (directory / pipeline_routes.PUSH_RECORD).unlink(missing_ok=True)
            _release(claim, "failed")
            _markdown_rolled_back(directory, upload_id, code, message)
        _markdown_hold(directory, record, "rollback", False, message)

    if "accepted" in record:
        _took_rows(record["accepted"], refused)
    answer = _publish(
        upload_id,
        refused,
        lambda rolled, cause: _markdown_hold(directory, record, "publish", rolled, cause),
    )
    published = store_clock.now()
    record["published_at"] = store_clock.iso(published)
    record["result"] = answer
    # WHICH CARDS THIS MADE LIVE, so a later look at an older price change reads them off the receipt.
    record["skus"] = _markdown_skus(directory)
    # THE CHECK AFTER THE WAIT READS A PUBLISHED MARK-DOWN TOO, as it reads a listing send: a row
    # TCGplayer did not take shows only there.
    record["check_after"] = store_clock.iso(published + _lag())
    pipeline_routes._write_push(directory, record)
    _release(claim, "published")
    return {"published": record, "stamp": stamp, "left": left}


def _markdown_fresh(directory: Path) -> None:
    """Refuse a mark-down whose read is from an earlier US Central day (the owner's ruling: a send
    never prices from an older day, `store/clock.before_today`). Its prices were worked out from
    what TCGplayer held then, so the screen reads again and the owner prices from that read."""
    at = (pipeline_routes._survey_envelope(directory) or {}).get("at")
    if not reprice.read_is_fresh(at):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "read_stale",
            "These prices come from a read of an earlier day. Read what is live again, then "
            "send from that read. Nothing was sent.",
        )


def _markdown_judge(directory: Path, live_path: Path) -> Tuple[set, List[dict]]:
    """`(the SKUs that go, the notes of the rows left out)`, each price checked against the
    fresh read (D273, "Each named price, checked against the fresh read").

    `pipeline/sendguard.py:price_changes`, the listing send's own rule, over the mark-down's
    file. The price the screen drew is the read's asking price (`survey.json`). TCGplayer's
    price is not that one: the press refuses and names it. Under the store's floor: refused.
    TCGplayer holds no copy, or already shows the new price: the row is left out and named,
    and the press goes on. A file with nothing left to send refuses: there is nothing to push.
    """
    survey = pipeline_routes._survey(directory)
    try:
        fresh = tcgcsv.read_export(live_path)
        live = sendguard.live_by_sku(fresh.rows, fresh.header)
        prices = sendguard.live_prices(fresh.rows)
    except (OSError, ValueError, tcgcsv.MalformedCsv) as exc:
        files.log_cause('live check', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "live_check_failed",
            f"Banchi could not read the live export from TCGplayer because {files.plain_cause(exc)}, so nothing was sent. Try again, or fetch the live export again.",
        ) from None
    named: Dict[str, tuple] = {}
    candidates: Dict[str, tuple] = {}
    for row in tcgcsv.read_export(directory / cmd_reprice.SENT).rows:
        sku = tcgcsv.sku_cell(row)
        if not sku:
            continue
        price = str(row.get(tcgcsv.PRICE_COLUMN) or "")
        entry = survey.get(sku) or {}
        named[sku] = (price, entry.get("asking"))
        candidates[sku] = (entry.get("name") or row.get(tcgcsv.NAME_COLUMN) or "", price)
    changes, left, refused = sendguard.price_changes(
        named, candidates, live, prices, pipeline_routes._markdown_floor()
    )
    refusal = _price_refused([note.as_dict() for note in refused], "sent")
    if refusal is not None:
        # ONE PRESS NAMES EVERY CARD THAT DID NOT GO, the ones it would have left out too.
        refusal.data = dict(refusal.data or {}, left=[note.as_dict() for note in left])
        raise refusal
    if not changes:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "nothing_to_send",
            "TCGplayer already shows every one of these prices, or holds no copy of the card. "
            "Nothing was sent.",
            data={"left": [note.as_dict() for note in left]},
        )
    return {change.sku for change in changes}, [note.as_dict() for note in left]


def markdown_rolled_back_note(directory: Path, upload_id: str, cause: str) -> str:
    """Record that a mark-down's upload was rolled back and never went live, and say so.

    ROUND 6, S4 AND B3. A 200 to `rollbackexportcsv` is not proof that a finished upload left
    Staged until the owner's own first test shows it, so the record says "check the Staged
    list" rather than claiming the upload is gone. The mark-down's answers stay in the price
    file as the owner's own record, and they cannot ride a listing send: only a price the
    screen named does (round 6, B1). `ROLLED_BACK_RECORD` is the receipt of the rollback."""
    files.write_json(
        directory / ROLLED_BACK_RECORD,
        {"upload_id": upload_id, "at": store_clock.iso(store_clock.now()), "cause": cause, "live": False,
         "check_staged": True},
    )
    return (
        "Banchi asked TCGplayer to roll the upload back, and it said it did. That is not proved "
        "yet: check TCGplayer's Staged list, and do not publish this upload there. No price went "
        "live."
    )


def _markdown_rolled_back(directory: Path, upload_id: str, code: str, message: str) -> NoReturn:
    """A mark-down press that TCGplayer turned away and Banchi rolled back: record it, and refuse
    with `send_rolled_back`, never a retry (round 6, S4)."""
    note = markdown_rolled_back_note(directory, upload_id, code)
    raise PipelineRefusal(HTTPStatus.CONFLICT, ROLLED_BACK, f"{message} {note}")


def _markdown_settle(
    stamp: str, directory: Path, progress: Dict[str, bool], caught: BaseException
) -> None:
    """A mark-down press raised after it claimed: release it or hold it, never neither.

    The press's own exits (a clean refusal released, a hold written) are left alone, and so is a
    publish recorded: a claim still held after one is the live check's to release. Anything else:
    before the push began, nothing can be waiting at TCGplayer, so the claim is released; after,
    the outcome is unknown and held.
    """
    if not progress.get("claimed"):
        return
    record = pipeline_routes._read_push(directory) or {}
    if record.get("published_at"):
        return
    claim = f"{MARKDOWN_CLAIM}{stamp}"
    held = Store().read().send_claims.get(claim)
    if held is None or not held.live:
        return
    if _markdown_unknown(record):
        return
    if not progress.get("pushing"):
        _release(claim, "failed")
        return
    cause = caught.code if isinstance(caught, PipelineRefusal) else type(caught).__name__
    fresh = {k: v for k, v in record.items() if k != "unknown"}
    _markdown_hold(directory, fresh, "error", None, str(cause))


def _markdown_hold(
    directory: Path, record: dict, stage: str, rolled_back: Optional[bool], cause: str
) -> NoReturn:
    """A mark-down whose outcome is unknown: keep its receipt, hold its SKUs, and raise."""
    now = store_clock.now()
    record = dict(record)
    record.setdefault("published_at", None)
    staged = pipeline_routes.upload_may_wait(record.get("upload_id"), rolled_back)
    # TCGPLAYER HAD SAID THE UPLOAD IS LIVE: Banchi's own record is what failed, and the receipt keeps that word.
    ours = getattr(_ASKED, "answered", False)
    silent = {"silent": "banchi"} if ours else {}
    record["unknown"] = {
        "stage": stage,
        "upload_id": record.get("upload_id"),
        "rolled_back": rolled_back,
        "staged": staged,
        "cause": cause,
        "at": store_clock.iso(now),
        **silent,
    }
    record.pop("outcome", None)
    record["check_after"] = store_clock.iso(now + _lag())
    pipeline_routes._write_push(directory, record)
    warning = (
        " The upload may still wait in TCGplayer's Staged list: do not publish it there."
        if staged
        else ""
    )
    first = (
        "Banchi could not finish recording this send, so it may be live."
        if ours
        else _held_first(stage, "these prices went live", "")
    )
    raise PipelineRefusal(
        HTTPStatus.CONFLICT,
        "send_unknown",
        f"{first}{warning} Do not send them again: "
        f"Banchi checks what is live after {clock(now + _lag())} and says what happened.",
        data={"left": list(record.get("left") or []), **silent},
    )


def _markdown_wait(claim: Optional["sendclaims.SendClaim"], stamp: str) -> Optional[datetime]:
    """When the check can say what happened to a held mark-down: its receipt's own wait, or —
    for a press that died with no receipt saying so — its claim's start, plus the transport's
    timeout, plus the lag (`_wait_until`'s rule for a listing press that died)."""
    record = pipeline_routes._read_push(pipeline_routes._markdowns_dir() / stamp) or {}
    written = store_clock.parse(record.get("check_after")) if _markdown_unknown(record) else None
    if written is not None:
        return written
    started = store_clock.parse(claim.started_at) if claim is not None else None
    if started is None:
        return None
    return started + timedelta(seconds=tcg_export.TIMEOUT_S) + _lag()


def _markdown_unchecked(record: Optional[dict]) -> bool:
    """A published mark-down the check past its wait has not read yet. A receipt that says `resolved`
    was read by the check, with or without an `outcome` to show for it."""
    return bool(
        record and record.get("published_at") and record.get("check_after") and not record.get("outcome")
        and not (record.get("unknown") or {}).get("resolved")
    )


#: How long a result that found every price live, with no card left out, stays listed, as a checked send does.
ALL_LIVE_SHOWN = timedelta(hours=24)


def _priced_since(stamp: str, since: Any) -> set:
    """The SKUs a later mark-down or listing send made live after `since`, this mark-down's publish (or its
    check, where it never published). What it sent for them is no longer the price to hold TCGplayer to."""
    start = store_clock.parse(since)
    if start is None:
        return set()

    def later(record: dict) -> bool:
        at = store_clock.parse(record.get("published_at"))
        return at is not None and at > start

    out: set = set()
    for other in pipeline_routes._stamps():
        record = pipeline_routes._read_push(pipeline_routes._markdowns_dir() / other) or {}
        if other != stamp and later(record):
            out.update(record.get("skus") or [])
    for _, record in _receipts():
        if later(record):
            out.update(record.get("prices") or {})
            out.update(record.get("copies") or {})
    return out


def _stayed_rows(directory: Path, record: dict) -> List[dict]:
    """Every card of one press that never went: the rows the file refused, then the rows the send left out."""
    try:
        refused = list(files.read_json(directory / cmd_reprice.REFUSED, []) or [])
    except files.StoreError:
        # A DAMAGED LIST NAMES NOTHING, and never takes the read with it.
        refused = []
    return refused + list(record.get("left") or [])


def markdown_stayed(stamp: str) -> List[dict]:
    """The cards a sent or held press left behind, less each one a later send made live. This read's own come with
    `here`. An earlier read's comes only for a price under the floor: that is true of the price on any read, and
    every other reason is about its own read. Each row carries the price that did not go, so the screen says it
    only while that price stands."""
    sent = []
    for other in pipeline_routes._stamps():
        directory = pipeline_routes._markdowns_dir() / other
        record = pipeline_routes._read_push(directory) or {}
        since = record.get("published_at") or (record.get("unknown") or {}).get("at")
        at = store_clock.parse(since)
        if at is not None:
            sent.append((at, other, since, directory, record))
    out: Dict[str, dict] = {}
    for _, other, since, directory, record in sorted(sent, key=lambda one: (one[1] == stamp, one[0]), reverse=True):
        stayed = [
            row for row in _stayed_rows(directory, record)
            if other == stamp or row.get("why") == reprice.BELOW_FLOOR
        ]
        if not stayed:
            continue
        repriced = _priced_since(other, since)
        for row in stayed:
            sku = row.get("sku")
            if sku in repriced or sku in out:
                continue
            out[sku] = {
                "sku": sku, "name": row.get("name") or sku, "here": other == stamp,
                **{key: row.get(key) for key in ("why", "kept", "price", "live", "shown")},
            }
    return list(out.values())


def _markdown_outcomes(now: datetime) -> List[dict]:
    """What the check past the wait found of each mark-down, newest first, until it is dismissed. A card priced
    again since is not named: a result left with no card, no Staged upload and nothing unread is not listed."""
    out = []
    for stamp in pipeline_routes._stamps():
        directory = pipeline_routes._markdowns_dir() / stamp
        record = pipeline_routes._read_push(directory) or {}
        outcome = record.get("outcome")
        if not outcome or outcome.get("dismissed_at"):
            continue
        unchanged = list(outcome.get("unchanged") or [])
        stayed = _stayed_rows(directory, record)
        if unchanged or stayed:
            repriced = _priced_since(stamp, record.get("published_at") or outcome.get("at"))
            unchanged = [row for row in unchanged if row.get("sku") not in repriced]
            stayed = [row for row in stayed if row.get("sku") not in repriced]
            if not (unchanged or stayed or outcome.get("staged") or outcome.get("unread")):
                continue
        # A CARD THAT NEVER WENT IS A WARNING, so its result is not all live and stays until that card is priced
        # again or the result is dismissed.
        at = store_clock.parse(outcome.get("at"))
        all_live = outcome.get("state") == "live" and not outcome.get("unchanged") and not outcome.get("unread") and not stayed
        if all_live and at is not None and now - at > ALL_LIVE_SHOWN:
            continue
        # `kept` is the later price a `priced_after` row keeps: the screen names it.
        named = [
            {"sku": row.get("sku"), "name": row.get("name") or row.get("sku"), "why": row.get("why"), "kept": row.get("kept")}
            for row in stayed
        ]
        # WHEN IT WAS SENT, not when it was checked: the upload, else the hold, else the publish.
        sent_at = record.get("pushed_at") or (record.get("unknown") or {}).get("at") or record.get("published_at")
        out.append(dict(outcome, stamp=stamp, unchanged=unchanged, left=len(stayed), left_rows=named, sent_at=sent_at))
    return sorted(out, key=lambda row: str(row.get("at")), reverse=True)


def do_markdown_dismiss(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/markdowns/<stamp>/dismiss` — the owner has read what the check found. It
    changes nothing but the result's own `dismissed_at`."""
    directory = pipeline_routes._open_markdown(stamp)
    with Store().write():
        record = pipeline_routes._read_push(directory) or {}
        outcome = record.get("outcome")
        if not outcome or outcome.get("dismissed_at"):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "nothing_to_dismiss",
                "This price change carries no result to dismiss. Nothing changed.",
            )
        outcome["dismissed_at"] = store_clock.iso(store_clock.now())
        pipeline_routes._write_push(directory, record)
    return {"stamp": stamp}


def _markdown_word(record: dict) -> Optional[str]:
    """What a mark-down's own record says of its press, or None where nothing says either way."""
    if _markdown_unknown(record):
        return "unknown"
    if record.get("published_at"):
        return "live"
    return "not_live" if (record.get("unknown") or {}).get("resolved") == "not_live" else None


def _markdown_records(words: Optional[Dict[str, str]] = None) -> List[Tuple[str, Optional[datetime]]]:
    """Every mark-down whose outcome the check must resolve, with the moment it can.

    TWO KINDS. A receipt that says unknown (an unclear publish, a held error), and a LIVE CLAIM
    NO RUNNING PRESS HOLDS: a press whose server died at the live read, the push or the
    publish, which wrote no receipt saying so (the round-2 review, F2).

    `words`, when passed, is filled for the screen: `sending`, `unknown`, `live` or `not_live` by
    stamp. A stamp absent from it has no answer, and the screen keeps a held send held.

    THE CLAIMS ARE READ BEFORE THE RECORDS. A press writes its record and then releases its
    claim, so a claim already gone means the record read after it says what happened. In the
    other order, a press that finished between the two reads would show neither.
    """
    out: List[Tuple[str, Optional[datetime]]] = []
    seen = set()
    claims = Store().read().send_claims
    held = claims.live(strict=False)
    unreadable = set(claims.unreadable())
    for stamp in pipeline_routes._stamps():
        directory = pipeline_routes._markdowns_dir() / stamp
        record = pipeline_routes._read_push(directory)
        garbled = record is None and (directory / pipeline_routes.PUSH_RECORD).exists()
        if _markdown_unknown(record) or _markdown_unchecked(record):
            out.append((stamp, store_clock.parse((record or {}).get("check_after"))))
            seen.add(stamp)
        word = _markdown_word(record or {})
        # NO CLAIM AND NOTHING PUBLISHED is a mark-down that did not go live. A claim or a receipt
        # that will not parse could say otherwise, so the stamp gets no word.
        if words is not None and not garbled and f"{MARKDOWN_CLAIM}{stamp}" not in unreadable:
            words[stamp] = word or "not_live"
    for claim in held:
        if claim.kind != sendclaims.KIND_MARKDOWN or not claim.stamp.startswith(MARKDOWN_CLAIM):
            continue
        stamp = claim.stamp[len(MARKDOWN_CLAIM):]
        running = _claim_running(claim)
        if words is not None:
            # A CLAIM STILL HELD IS NOT SETTLED, whatever its record says.
            words[stamp] = "sending" if running else "unknown"
        if stamp in seen or running:
            continue
        out.append((stamp, _markdown_wait(claim, stamp)))
    return out


def _markdown_waits(words: Optional[Dict[str, str]] = None) -> List[Optional[datetime]]:
    return [wait for _, wait in _markdown_records(words)]


def _markdown_due_list(now: datetime) -> List[str]:
    return [stamp for stamp, wait in _markdown_records() if (wait or now) <= now]


def _markdown_due(now: datetime) -> bool:
    return bool(_markdown_due_list(now))


def _price(text: str) -> Optional[Decimal]:
    try:
        return tcgcsv.parse_price(str(text))
    except (InvalidOperation, ValueError):
        return None


def _resolve_markdown(stamp: str, live_path: Path, now: datetime) -> None:
    """A mark-down past its wait: did TCGplayer's prices become the sent rows'?

    A HELD ONE: ALL MATCH means it went live, and the receipt says so. ANY DIFFERS means it did
    not, and the receipt is marked resolved so the next press starts a fresh upload. A PUBLISHED
    one stays published. Either way the hold goes, and `outcome` names each card whose price did
    not change. A press that died before it pushed has no receipt, and gets one only if its prices
    went live. Where the sent rows cannot be read, `outcome` says `unread` and names no card.
    """
    claim = f"{MARKDOWN_CLAIM}{stamp}"
    directory = pipeline_routes._markdowns_dir() / stamp
    record = pipeline_routes._read_push(directory) or {}
    published = bool(record.get("published_at"))
    if published and not _markdown_unchecked(record):
        # IT WENT LIVE AND SAID SO; only the release was lost.
        _release(claim, "checked")
        return
    try:
        wanted = {
            tcgcsv.sku_cell(row): (
                _price(row.get(tcgcsv.PRICE_COLUMN) or ""),
                str(row.get(tcgcsv.NAME_COLUMN) or ""),
            )
            for row in tcgcsv.read_export(cmd_reprice.sent_rows(directory)).rows
            if tcgcsv.sku_cell(row)
        }
    except (OSError, ValueError, tcgcsv.MalformedCsv):
        wanted = {}
    try:
        survey = pipeline_routes._survey(directory)
    except PipelineRefusal:
        survey = {}
    live = _live_prices(live_path)
    unchanged = [
        {
            "sku": sku,
            "name": name or sku,
            "live": live.get(sku) or None,
            # THE PRICE BEFORE THE SEND AND THE PRICE SENT: a live price that is neither was set by something else.
            "was": (survey.get(sku) or {}).get("asking"),
            "sent": None if price is None else str(price),
        }
        for sku, (price, name) in sorted(wanted.items())
        if _price(live.get(sku, "")) != price
    ]
    matched = bool(wanted) and not unchanged
    if matched and not published:
        record["published_at"] = store_clock.iso(now)
        record["skus"] = sorted(wanted)
    if record or matched:
        unknown = dict(record.get("unknown") or {})
        if not published:
            unknown["resolved"] = "live" if matched else "not_live"
            unknown["checked_at"] = store_clock.iso(now)
            record["unknown"] = unknown
        record["outcome"] = {
            "state": "live" if published or matched else "not_live",
            "at": store_clock.iso(now),
            "unchanged": unchanged,
            "staged": bool(unknown.get("staged")) and not matched,
            # NO SENT ROW READ: an empty `unchanged` is not "every price is live".
            "unread": not wanted,
        }
        pipeline_routes._write_push(directory, record)
    _release(claim, "checked")


# ------------------------------------------------------- the master-set take-off, one press
#
# D100's EXCEPTION, ON THE OWNER'S WORD (`docs/specs/master-set.md` section 5): a card retired with
# reason `master_set` that leaves its SKU live above what is on hand offers one press that sends
# D100's phantom take-off for that SKU. The receipt is an ordinary send's (`KIND_SEND`, `copies`
# empty, `taken_off` the size), so the digest guard, the one outstanding take-off per SKU and the
# live check that settles it (`_settle_takes`) are the hold take-off's own. `take_off_for` marks it.
#
# THE SAME PRESS MAKES ROOM FOR A CORRECTION (D252): an on-hand card whose SKU would keep fewer
# copies than are live once it is corrected away. Its `take_off_for` carries `leaving`.

TAKE_OFF_FILE = cmd_reprice.IMPORT

#: What `master_take_off_state` answers, one word per sentence the screen draws.
TAKE_OFFERED = "offered"        # live is above on hand by the store's reckoning: the press is there
TAKE_ON_ITS_WAY = "on_its_way"  # a take-off is written and no live check has settled it
TAKE_SENT = "sent"              # a live check found the copy gone
TAKE_FAILED = "failed"          # the last press failed or never landed; the press is there again
TAKE_MATCHES = "matches"        # nothing is live above on hand
TAKE_NO_SESSION = "no_session"  # no seller session on this Mac, so there is no press


def _master_card(box: int, index: int):
    """The store's read and the card at this place, which must be retired with reason `master_set`."""
    snapshot = Store().read()
    card = snapshot.inventory.cards.get(master.position_key(box, index))
    if card is None:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND, "card_not_found", "No card at that place. A take-off is pressed on a card that exists."
        )
    _require_master_set(card)
    return snapshot, card


def _require_master_set(card) -> None:
    if card.state != master.RETIRED or card.retire_reason != master.MASTER_SET:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "not_master_set",
            "Only a card retired for the master set can be taken off TCGplayer from here. Nothing was sent.",
        )


def _has_session() -> bool:
    """Is a seller session saved on this Mac? Opens no socket (`tcg_export._session` reads the settings)."""
    try:
        tcg_export._session()
    except tcg_export.FetchRefusal:
        return False
    return True


def _master_state(
    snapshot,
    card,
    receipts=None,
    session: Optional[bool] = None,
    outstanding: Optional[set] = None,
    down: Optional[set] = None,
) -> dict:
    """One master_set card's take-off, from the store and the receipts. No socket, no write.
    The owed list passes the `receipts`, the `outstanding` set, the `session` answer and the
    stood-down positions it read once for every card."""
    receipts = _receipts() if receipts is None else receipts
    outstanding = _outstanding_takes(receipts) if outstanding is None else outstanding
    inventory = snapshot.inventory
    sku = card.sku or ""
    listing = inventory.listings.get(sku) if sku else None
    down = snapshot.stood_down() if down is None else down
    on_hand = len(inventory.copies_backing(sku, down)) if sku else 0
    closed = len(inventory.copies_on_hand(sku)) - on_hand if sku else 0
    excess = max(0, int(getattr(listing, "live", 0) or 0) - on_hand) if listing is not None else 0
    # THE NEWEST RECEIPT OF THIS RETIREMENT'S TAKE-OFF, matched on the moment it was recorded
    # (`retired_at`), so a receipt from an earlier pull of the same SKU is not this card's: a later
    # pull is a new offer.
    mine = next(
        (
            (stamp, record)
            for stamp, record in receipts
            if sku
            and (record.get("take_off_for") or {}).get("sku") == sku
            and (record.get("take_off_for") or {}).get("retired_at") == card.state_at
        ),
        None,
    )
    record = mine[1] if mine else {}
    failure = (record.get("failure") or {}).get("message")
    lapsed = sku in (record.get("take_lapsed") or [])
    if sku and sku in outstanding:
        state = TAKE_ON_ITS_WAY
    elif sku in (record.get("take_settled") or []):
        state = TAKE_SENT
    elif excess <= 0:
        # A FAILED TRY THE LISTING SINCE CAUGHT UP WITH IS NOT OWED.
        state = TAKE_MATCHES
    elif failure or lapsed:
        state = TAKE_FAILED
        failure = failure or "TCGplayer still showed the copy after the wait, so the take-off did not land."
    else:
        state = TAKE_OFFERED
    if state in (TAKE_OFFERED, TAKE_FAILED) and not (_has_session() if session is None else session):
        state = TAKE_NO_SESSION
    return {
        "state": state,
        "sku": sku or None,
        "excess": excess,
        # Copies still on the shelf that back no listing (D37), so the screen does not call them gone.
        "closed_on_hand": closed,
        "taken_off": int((record.get("taken_off") or {}).get(sku, 0)) if sku else 0,
        "stamp": mine[0] if mine else None,
        "failure": failure,
        "press": state in (TAKE_OFFERED, TAKE_FAILED),
    }


def master_take_off_state(box: int, index: int) -> dict:
    """`GET /inventory/<box>/<index>/take-off` — whether the take-off is offered, on its way, sent,
    failed, already matching or impossible for want of a seller session."""
    snapshot, card = _master_card(box, index)
    return _master_state(snapshot, card)


def do_master_take_off(box: int, index: int, payload: dict) -> dict:
    """`POST /inventory/<box>/<index>/take-off` — take the excess live copies of a master_set card's
    SKU off TCGplayer, on the owner's yes (`confirm`).

    `cid` aims the press at the card the screen showed.

    D100's phantom take-off, exactly: a fresh live read; the size is live minus on hand, less the
    copies sold since that read, never above live; at 0 or below nothing is sent and the answer is
    `matches`. Else ONE row, `Add to Quantity` minus the size, price unchanged, pushed with
    `take_off={sku: size}` (`tcg_import._check` passes a negative only at exactly that size) and
    made live. The store waits for the live check, as the hold take-off's does. A failed push leaves
    the retirement standing, and the card is never touched.

    `leaving` is the other press (D252): the card is on hand, and `leaving` cards of its SKU are to
    be corrected away. The size is then live less what stays: the copies on hand, less `leaving`,
    less those orders hold (`correction_room`). The button that pressed it named a listing (`sku`) and
    a number (`copies`): the press takes nothing off another listing, and never more copies than
    named. At 0 or below it answers `matches` only where what may be live now lets the correction
    through, and refuses `take_off_uncounted` where it does not. Inside the publish wait of the SKU it
    sends nothing (`take_off_price_not_current`): the row would carry the old price back.
    """
    card = Store().read().inventory.aimed_card(box, index, payload.get("cid"))
    leaving, copies = payload.get("leaving"), payload.get("copies")
    if leaving is None:
        _require_master_set(card)
    elif type(leaving) is not int or leaving < 1 or type(copies) is not int or copies < 1 or not master.is_on_hand(card):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_off_not_needed",
            "This card is not waiting on a take-off before a correction. Reload the page. Nothing was sent.",
        )
    elif card.sku != payload.get("sku"):
        raise _offer_changed()
    if not card.sku:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT, "sku_unknown",
            "This card has no TCGplayer listing to take off. Nothing was sent.",
        )
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "A take-off reaches TCGplayer and lowers a live listing, so it needs your confirmation. Nothing was sent.",
        )
    if not _has_session():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_off_no_session",
            "TCGplayer is not signed in on this Mac, so the copy cannot be taken off from here. Nothing was sent.",
        )
    with _press("listing"):
        return _master_take_off(box, index, card, leaving, copies)


def _offer_changed() -> PipelineRefusal:
    """A correction's take-off button that no longer matches what it was shown for."""
    return PipelineRefusal(
        HTTPStatus.CONFLICT,
        "take_off_changed",
        "This listing has changed since the button was shown, so nothing was sent. Make the change again "
        "to see what it needs now.",
    )


def _uncounted(sku: str) -> PipelineRefusal:
    """The correction judges by what may be live (`correction_room`), and the live read left that above
    what stays: the listing was sent from here too recently for the read to count, or the read has
    no count for it. Answering `matches` would send the person back to the same refusal and the same button."""
    sent = store_clock.parse(cmd_reprice.published_recently().get(sku))
    if sent is not None:
        said = (
            f"Banchi sent this listing to TCGplayer in the last {cmd_reprice.PUBLISH_LAG_S // 60} minutes, so "
            f"TCGplayer's count is not current yet. Nothing was sent. Try again after {clock(sent + _lag())}."
        )
    else:
        said = (
            "TCGplayer's live list has no current count for this listing, so Banchi cannot tell how many copies "
            "are live. Nothing was sent. If TCGplayer no longer has the listing, Banchi cannot make this change yet."
        )
    return PipelineRefusal(HTTPStatus.CONFLICT, "take_off_uncounted", said)


def _room_take(state: str, sku: str, taken: int = 0) -> dict:
    """A `leaving` press's answer, in the shape `_master_state` gives a master-set one."""
    return {
        "state": state, "sku": sku, "excess": taken, "closed_on_hand": 0, "taken_off": taken,
        "stamp": None, "failure": None, "press": False,
    }


def _master_take_off(
    box: int, index: int, card, leaving: Optional[int] = None, copies: Optional[int] = None
) -> dict:
    """The press, once it holds the server's one press."""
    sku, card_name, retired_at = card.sku, card.name or "", card.state_at
    # ONE OUTSTANDING PER SKU, whichever press wrote it (a hold's or another master pull's).
    if sku in _outstanding_takes():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_off_outstanding",
            "A take-off of this card is already on its way to TCGplayer. Nothing was sent again; "
            "the live check says when it landed.",
        )
    # A LOST prices.json DOES NOT STOP A TAKE-OFF: its price is the live export's and it releases no
    # hold, while a refusal would leave the card just retired on sale.
    name, path = _fetch_live("taken off")
    _reconcile(path, "taken off")
    held = _live_quantities(path, "taken off").get(sku, 0)
    snapshot = Store().read()
    inventory = snapshot.inventory
    as_of = str(runs.describe_source(path)["mtime"])
    down = snapshot.stood_down()
    on_hand = len(inventory.copies_backing(sku, down))
    if leaving is not None:
        # What stays for sale once the cards have left, less what orders hold.
        room = correction_room(sku, inventory.listings.get(sku), snapshot)
        on_hand -= leaving - (card.key in down) + room.held
    size = min(held, held - on_hand - cmd_emit._sold_since(inventory, sku, as_of))
    if size <= 0:
        if leaving is not None:
            # The correction's own test: a stay below zero asks no more of what may be live than zero does.
            if room.may_be_live > max(on_hand, 0):
                raise _uncounted(sku)
            return {"take_off": _room_take(TAKE_MATCHES, sku)}
        _, card = _master_card(box, index)
        return {"take_off": dict(_master_state(snapshot, card), state=TAKE_MATCHES, press=False, excess=0)}
    # THE ROW CARRIES THE EXPORT'S PRICE, and the export can show the old one for a while after a
    # publish (D273). A press before a correction can wait, so it writes no old price back.
    published = None if leaving is None else store_clock.parse(cmd_reprice.published_recently().get(sku))
    if published is not None:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "take_off_price_not_current",
            f"Banchi sent this listing to TCGplayer in the last {cmd_reprice.PUBLISH_LAG_S // 60} minutes, so "
            f"TCGplayer may still show its old price, and a take-off would put that price back. Nothing was "
            f"sent. Try again after {clock(published + _lag())}.",
        )
    # THE YES WAS FOR THE NUMBER ON THE BUTTON. The fresh read above is now the store's, so the
    # next refusal of the change offers the new number.
    if copies is not None and size > copies:
        raise _offer_changed()

    export = tcgcsv.read_export(path)
    row = next((r for r in export.rows if tcgcsv.sku_cell(r) == sku), None)
    try:
        price = sendguard.live_prices(export.rows).get(sku) or (row or {}).get(tcgcsv.PRICE_COLUMN)
    except ValueError:
        price = None
    if row is None or not price:
        raise PipelineRefusal(
            # A REFUSAL, NEVER A 5xx: nothing was sent, and the screen reads a 5xx as maybe gone.
            HTTPStatus.CONFLICT,
            "take_off_no_price",
            "TCGplayer shows no price for this card, so a take-off row cannot keep it. Nothing was sent.",
        )

    stamp = _new_stamp()
    _RUNNING["stamp"] = stamp
    directory = sends_dir() / stamp
    try:
        written = tcgcsv.set_writable(row, add_to_quantity=-size, marketplace_price=price)
        written_price = written[tcgcsv.PRICE_COLUMN]
        tcgcsv.write_csv(directory / TAKE_OFF_FILE, export.header, [written])
        record = {
            "stamp": stamp,
            "kind": KIND_SEND,
            "at": store_clock.iso(store_clock.now()),
            "pressed_ns": time.time_ns(),
            "phase": PHASE_SENDING,
            "holder": _holder(),
            "live_export": name,
            "live_seen": {sku: held},
            "take_off_for": (
                {"box": int(box), "index": int(index), "sku": sku, "retired_at": retired_at}
                if leaving is None
                else {"box": int(box), "index": int(index), "sku": sku, "leaving": leaving}
            ),
            "files": [TAKE_OFF_FILE],
            "copies": {},
            "copies_total": 0,
            "taken_off": {sku: size},
            "prices": {},
            "moves": [],
            "names": {sku: card_name},
            "live_before": {},
            "guard": {},
            "gone": [],
            "pushed": None,
            "published_at": None,
            "check_after": None,
            "checked_at": None,
            "check": None,
            "taken_back_at": None,
            "failure": None,
            "unknown": None,
        }
        _write(directory, record)
        # THE PRICE THIS FILE CARRIES IS A POSTING (D243), recorded once the file and receipt are
        # on disk and before the push, the gate `emit` keeps for a send. A failed store write
        # removes the file, so no file goes out without its posting.
        with Store().write() as writable:
            # AIMED AGAIN: the live read takes long enough for the position to come to hold another card.
            writable.inventory.aimed_card(box, index, card.cid)
            writable.postings.record(
                sku=sku, price=written_price, source=postings.TAKE_OFF, run=stamp, replaced=written_price
            )
            # A new store gets its file here. A lost one gets none, so it stays refused elsewhere.
            cmd_prices.start_new_store_prices_file()
    except Exception:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    try:
        answer = _push_and_publish(directory, record, "")
    except Exception as caught:  # noqa: BLE001 — every failure after the receipt ends known
        _end_press(lambda failed: _settle(directory, failed), lambda: _reached_tcgplayer(directory), caught)
    took = master_take_off_state(box, index) if leaving is None else _room_take(TAKE_ON_ITS_WAY, sku, size)
    return {"take_off": took, "send": answer["send"]}


# ------------------------------------------------------- the owed list, on the Pricing send card
#
# A take-off not pressed, or one that failed, is OWED until it is sent and settled, the listing
# matches, or the retirement is undone (`docs/specs/master-set.md` section 5). Its own read beside
# `GET /pipeline/sends`, not a field on it: the owed list reads every retired card (`retire_reason`
# is no indexed column), and that send read is budgeted at a constant cost per call.

OWED_STATES = (TAKE_OFFERED, TAKE_FAILED, TAKE_NO_SESSION)


def _owed_entries(snapshot, receipts) -> List[dict]:
    """One entry per SKU with a take-off owed, newest pull first. Two pulls of one SKU are one
    entry: the take-off is sized per SKU."""
    inventory = snapshot.inventory
    outstanding = _outstanding_takes(receipts)
    session = _has_session()
    pulled = sorted(
        (
            card
            for card in inventory.cards.where(state=master.RETIRED)
            if card.retire_reason == master.MASTER_SET and card.sku
        ),
        key=lambda card: card.state_at or "",
        reverse=True,
    )
    down = snapshot.stood_down() if pulled else set()
    seen: set = set()
    owed: List[dict] = []
    for card in pulled:
        if card.sku in seen:
            continue
        seen.add(card.sku)
        state = _master_state(snapshot, card, receipts, session, outstanding, down)
        if state["state"] in OWED_STATES:
            owed.append(
                dict(state, name=card.name or "", set_name=card.set_name or "", box=int(card.box), index=int(card.index), cid=card.cid)
            )
    return owed


def do_owed_take_offs() -> dict:
    """`GET /pipeline/sends/owed` — every take-off still owed, for the send card: each master_set
    pull (`owed`, its own press) and each held card still for sale (`held_take_offs`, made by the
    next send; `held_unfiled`, which no send can take off; `_held_take_offs`). One read of the store
    and of the receipts; opens no socket.
    `no_session` entries are listed (with no press) so they show once a sign-in exists."""
    snapshot = Store().read()
    receipts = _receipts()
    takes, unfiled = _held_take_offs(snapshot, receipts)
    return {"owed": _owed_entries(snapshot, receipts), "held_take_offs": takes, "held_unfiled": unfiled}
