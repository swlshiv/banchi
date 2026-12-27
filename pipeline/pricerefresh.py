"""The scheduled market read leaves notes a screen can show (DEBT69).

Two reads fire overnight, each through one server function handed in by the caller (this layer
never imports `server/`):

  `run`      the live listings, the one live fetch (`do_live_export`). Free: it downloads the
             operator's own Pricing tab and writes nothing at TCGplayer.
  `preload`  the Trends strip for every row still waiting (`do_price_trends_preload`), at the
             market reader's own courtesy pace. Free and read-only.

Each records how it ended in `inventory/price-refresh.json` (top-level keys for `run`, the
`trends` key for `preload`), so `#/pricing` can draw a failed or partial read and never a silent
stale state. The saved strips live in `inventory/price-trends.json`, one entry per SKU with the
second it was read. A failed read keeps the last good readings and strips untouched.
"""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import threading
import time
from datetime import datetime, timezone
from typing import Callable, Iterator, Optional

from pipeline import pricehistory
from store import clock, files

#: THE ONE SPELLING of "this row has no product to read a history for". `server/pipeline_routes.py`
#: builds the refusal sentence from it and `preload` below counts it: a refusal that is NOT this is
#: a read the mirror or the network failed, and the screen says so differently.
NO_PRODUCT_LINE = "is not in a catalogued product line"

STATUS_FILENAME = "price-refresh.json"
TRENDS_FILENAME = "price-trends.json"


def status_path():
    return files.inventory_dir() / STATUS_FILENAME


def trends_path():
    return files.inventory_dir() / TRENDS_FILENAME


def _read(path) -> Optional[dict]:
    try:
        parsed = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _write(path, document: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # ONE TEMP FILE PER WRITER: two writers sharing a name lost each other's bytes.
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(document))
    tmp.replace(path)


@contextlib.contextmanager
def _locked(path) -> Iterator[None]:
    """Hold a file's lock across a read-modify-write, in this process and across processes, so two
    writers of the notes (the job and the server) never lose one."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_name(path.name + ".lock"), "w") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


@contextlib.contextmanager
def refresh_lock() -> Iterator[bool]:
    """THE ONE REFRESH AT A TIME, ACROSS PROCESSES (the daily job and the server share it). Yields
    `True` when this caller holds it, `False` when another refresh is running: that caller makes no fetch."""
    status = status_path()
    status.parent.mkdir(parents=True, exist_ok=True)
    with open(status.with_name("price-refresh.running"), "w") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def refresh_running() -> bool:
    """Whether another holder has `refresh_lock` now. It takes the free lock for an instant to ask."""
    with refresh_lock() as held:
        return not held


def read_status() -> Optional[dict]:
    return _read(status_path())


# THE SAVED STRIPS, PARSED ONCE PER VERSION OF THE FILE (`files.FileMemo`, ~1.7 MB of text on the
# owner's machine). `_write` replaces the file, so a save, here or in the daily job, is a new version.
_TRENDS = files.FileMemo()


def _parse_trends(path) -> dict:
    # Not `_read`: that turns a failed read into "nothing saved", and a failure must not be kept.
    skus = json.loads(path.read_text()).get("skus")
    return skus if isinstance(skus, dict) else {}


def read_trends(strict: bool = False) -> dict:
    """`{sku: {"at": second, "ranges": [...]}}`, empty when nothing was ever saved. A file that is
    there and cannot be read is empty too, unless `strict`, which raises the failure: a caller that
    tells a person "nothing is saved" must know it from "could not be read".

    THE TOP DICT IS A COPY, THE ENTRIES ARE SHARED: `save_strips` sets and drops keys on it, and
    replaces an entry whole rather than editing one. A caller must not edit an entry."""
    try:
        return dict(_TRENDS.get(trends_path(), _parse_trends))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, AttributeError):
        if strict:
            raise
        return {}


def entry_facts(series: "pricehistory.Series") -> dict:
    """What a saved SKU carries beside its strip: `facts` (the row's and the sheet's figures, all
    from `Series.window`), `days` (the newest 30 buckets: date, units, sales, low, high, market)
    and `through` (the date of the newest bucket). Money is text, exact like every price here."""
    def money(value):
        return None if value is None else str(value)

    week, month = series.window(7), series.window(30)
    newest = series.buckets[-30:]
    best = max((b for b in newest if b.sold), key=lambda b: b.quantity, default=None)
    priced = [b.market for b in newest if b.market is not None]
    change = None
    if len(priced) > 1 and priced[0]:
        change = str(((priced[-1] - priced[0]) / priced[0]).quantize(pricehistory.RATIO))
    facts = {
        "sold_7d": week.units, "sales_7d": week.sales, "avg_7d": money(week.average),
        "low_7d": money(week.low), "high_7d": money(week.high),
        "sold_30d": month.units, "sales_30d": month.sales, "avg_30d": money(month.average),
        "low_30d": money(month.low), "high_30d": money(month.high),
        "best_day": None if best is None or best.start is None else [best.start.isoformat(), best.quantity],
        "change_30d": change,
    }
    days = [
        [b.start.isoformat() if b.start else None, b.quantity, b.transactions, money(b.low), money(b.high), money(b.market)]
        for b in newest
    ]
    dated = [b.start for b in series.buckets if b.start is not None]
    return {"facts": facts, "days": days, "through": dated[-1].isoformat() if dated else None}


def note_step(name: str, ok: bool, at: Optional[int] = None, **info) -> dict:
    """Record how one step of the refresh ended in `steps.<name>`: `at`, `ok` and its own counts or
    sentence. A failed step names itself here and never blanks a figure."""
    when = int(time.time()) if at is None else int(at)
    with _locked(status_path()):
        status = read_status() or {}
        # `last_ok_at` is what "Prices as of" keeps drawing while a later try fails.
        last_ok = when if ok else ((status.get("steps") or {}).get(name) or {}).get("last_ok_at")
        note = {"at": when, "ok": bool(ok), **({"last_ok_at": last_ok} if last_ok else {}), **info}
        _write(status_path(), {**status, "steps": {**(status.get("steps") or {}), name: note}})
    return note


def step_ok_today(name: str) -> bool:
    """Whether step `name` last ended ok on today's US Central day (`store/clock.before_today`)."""
    step = (read_status() or {}).get("steps", {}).get(name) or {}
    return bool(step.get("ok") and step.get("at")) and not clock.before_today(
        datetime.fromtimestamp(step["at"], timezone.utc))


def note_skip(message: str, busy: bool = False) -> dict:
    """Record that a refresh was skipped, and answer the note written. `busy` marks a skip because
    another holder has `refresh_lock`: that one is doing work, so `#/pricing` does not draw it at rest.
    A refresh that holds the lock drops the note when it ends (`drop_skip`). Another holder, such as
    the archive sweep, leaves it until the next refresh reads the listings (`run`)."""
    skipped = {"at": int(time.time()), "message": message, **({"busy": True} if busy else {})}
    with _locked(status_path()):
        _write(status_path(), {**(read_status() or {}), "skipped": skipped})
    return skipped


def drop_skip() -> None:
    """Forget the skip note. For the holder of `refresh_lock` as its run ends: a note left while it
    worked is about a caller that was turned away, not about this run, and must not be read as its end."""
    with _locked(status_path()):
        status = read_status() or {}
        if status.pop("skipped", None) is not None:
            _write(status_path(), status)


def run(fetch: Callable[[], dict], now: Optional[int] = None) -> dict:
    """Fetch once; write the note either way; return it. Never raises on a refused fetch."""
    at = int(time.time()) if now is None else int(now)
    try:
        answer = fetch()
        note = {"at": at, "ok": True, "live_rows": int(answer.get("live_rows", 0))}
    except Exception as caught:  # a refusal carries its own sentence; anything else is named
        note = {
            "at": at,
            "ok": False,
            "code": str(getattr(caught, "code", type(caught).__name__)),
            "message": str(caught),
        }
    with _locked(status_path()):
        status = read_status() or {}
        kept = {key: status[key] for key in ("trends", "steps") if status.get(key)}
        _write(status_path(), {**note, **kept})
    return note


def live_read_again() -> None:
    """The live listings read again, with nothing else to ask about: the saved Trends note stops saying that
    they could not be read, and counts that failed step no more. What it says of the rest stands."""
    with _locked(status_path()):
        status = read_status() or {}
        trends = status.get("trends") or {}
        if not trends.get("live_unread"):
            return
        failed = trends["failed"] - 1
        trends = {**trends, "live_unread": False, "failed": failed, "ok": not failed, "message": trends["message"] if failed else ""}
        _write(status_path(), {**status, "trends": trends})


def save_strips(strips: dict, at: Optional[int] = None, keep: Optional[set] = None, extras: Optional[dict] = None) -> None:
    """THE ONE SAVE for a strip, used by the overnight preload and by the Trends press alike.

    `strips` is `{sku: ranges}` for strips that were READ. A SKU not named keeps its saved entry
    and its old date, so a refused read never replaces a good strip. `keep`, when given, prunes
    every saved SKU not in it (the overnight job passes the current worklist). `extras` is
    `{sku: entry_facts(...)}`; a SKU saved again without it keeps the facts it had.
    """
    when = int(time.time()) if at is None else int(at)
    with _locked(trends_path()):
        saved = read_trends()
        for sku, ranges in strips.items():
            saved[sku] = {**saved.get(sku, {}), "at": when, "ranges": ranges, **((extras or {}).get(sku) or {})}
        if keep is not None:
            saved = {sku: entry for sku, entry in saved.items() if sku in keep}
        _write(trends_path(), {"skus": saved})


def preload(fetch: Callable[[], dict], now: Optional[int] = None) -> dict:
    """Read the waiting rows' strips once; save what came back; write the note either way.

    `fetch` answers `{"asked": n, "skus": {sku: ranges}, "refused": {sku: why}, "failed":
    [sentence], "current": [every SKU still listed or on the worklist], or None to prune nothing,
    "partial": True when only some SKUs were asked, "live_unread": True when the export of live
    listings cannot be read}`. The note keeps `live_unread`, and carries two times. `read_at` is this
    read's own, and the screen dates the note's words with it. `at` is what a strip's age is judged
    against, so a partial read, or a read that saved no strip, keeps the earlier `at`. A read that
    asked about nothing leaves the saved counts as they were: a partial one that ended ok changes
    nothing, and one with `live_unread` adds only that, as one more failed step. The note returned
    always carries this read's own `at`. The note splits the asked rows three
    ways that add up to `asked`: `read` (a strip with sales), `no_history` (read, but no sales, or
    no product line to look up) and `unreadable` (the mirror or the network refused). `failed`
    counts chunks that raised. Only `no_history` is "no history"; the rest is a read that failed.
    """
    at = int(time.time()) if now is None else int(now)
    partial = False
    strips: dict = {}
    try:
        answer = fetch()
        partial = bool(answer.get("partial"))
        strips = answer["skus"]
        refused = answer.get("refused") or {}
        failed = list(answer.get("failed") or [])
        keep = answer.get("current")
        save_strips(strips, at, None if keep is None else set(keep))
        no_product = sum(1 for why in refused.values() if NO_PRODUCT_LINE in why)
        empty = sum(1 for ranges in strips.values() if not ranges)
        note = {
            "at": at,
            "ok": not failed,
            "asked": int(answer["asked"]),
            "read": len(strips) - empty,
            "no_history": empty + no_product,
            "unreadable": len(refused) - no_product,
            "failed": len(failed),
            "message": failed[0] if failed else "",
            "live_unread": bool(answer.get("live_unread")),
        }
    except Exception as caught:
        note = {
            "at": at, "ok": False, "asked": 0, "read": 0, "no_history": 0, "unreadable": 0,
            "failed": 1, "message": str(caught) or type(caught).__name__,
        }
    with _locked(status_path()):
        status = read_status() or {}
        before = status.get("trends") or {}
        unread = note.get("live_unread", False)
        if before and not note["asked"] and (unread or (partial and note["ok"])):
            kept = before
            if unread and not before.get("live_unread"):
                failed = before.get("failed", 0)
                message = before["message"] if failed else note["message"]
                kept = {**before, "live_unread": True, "ok": False, "failed": failed + 1, "message": message}
        else:
            age = before["at"] if "at" in before and (partial or not strips) else at
            kept = {**note, "at": age, "read_at": at}
        _write(status_path(), {**status, "trends": kept})
    return note
