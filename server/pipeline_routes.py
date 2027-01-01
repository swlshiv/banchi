"""The pipeline seam — the four commands of batch script v2, reachable from a screen.

THIS IS THE FILE THAT BREAKS `capture_server.py`'s OLDEST PROMISE, and it does it on
purpose. That file's header said for months: *"no identification, no pricing, no UI. This
process never spends money: it holds no API key and makes no outbound call."* A route here
can CAUSE money to be spent, by starting a child that spends it — and the temptation, when
that landed, was to keep the promise alive by qualifying it to "no socket TO ANTHROPIC",
which is exactly the drift D16 exists to catch. It was rewritten instead.

BOTH HALVES ARE NOW FALSE OF THIS MODULE OUTRIGHT (D65). `POST /pipeline/runs/<name>/export`
reads the TCGplayer session cookie out of `.env` and fetches the operator's own Filtered
Export from `store.tcgplayer.com` — a secret, and a socket, in the file that used to be able
to say it had neither. What replaces THAT promise is stated where the call lives
(`server/tcg_export.py`) and is short: one host, three routes, all of them reads, and it
cannot cause a charge. This sentence said *one method, one route* until 2026-09-06, having
been copied from that file's own bullet on the day D65 made it false there; the count lives
in one place now and `make docs-audit`'s `transport promise` row is what keeps it there. The
route that can spend is still `POST /pipeline/identify` and is still named for it.

The owner asked for exactly this: *"how do i get api calls/pushing from our localhost
server so that i can actually push runs at box/section/whatever-level i want, get data
back, and manage CSVs?"* Until this file, the answer was that they could not — every run
this project has ever done was driven by an agent typing commands, which made the pipeline
the one capability in the product with no way in. `CLAUDE.md`'s route-is-not-a-feature rule
is about exactly that gap, pointed at the pipeline instead of at a server route.

WHAT REPLACES THE PROMISE, since a guarantee that is deleted and not replaced is a
regression:

  - **One route spends, and it is named for it.** `POST /pipeline/identify`. Everything
    else here is free and re-runnable, which is the property D1 gave the two-phase split
    and the reason `join`/`emit`/`reconcile` can run synchronously inside a request.
  - **It refuses without an explicit `confirm`.** Not a typed string — the owner ruled
    against typing on this control — but a field a stray request does not carry. Combined
    with `capture_server.SAFE_METHODS`' origin check, no other tab in the browser can
    reach it.
  - **It refuses to start a second run over a capture directory a run is already reading.**
    A double-click is the realistic accident here, not an attacker, and two live batches
    over one box is the shape that turns one into two invoices.
  - **The crop preview is free and shells out to nothing.** `POST /pipeline/crop-preview`
    answers what a reading does to the bytes — the cut, and the collector-number strip at
    the resolution it delivers — so the pair is legible before the estimate is asked for.
  - **The preflight is free, is a separate route, and is what the screen must show first.**
    `--dry-run` does everything except the API call: it counts the cards, prices the
    submission, and creates no run directory at all.
  - **The export fetch is free, and it is reported separately from the join.** It downloads,
    rules on the file with `cli/resolve.py:exports_for` before anything is joined, and
    deletes what it wrote on every refusal — so a fetch that failed and a join that failed
    are never one console the operator has to tell apart.

AND ONE ROUTE NOW OPENS A SOCKET OF ITS OWN, WHICH IS THE SECOND HALF OF THAT PROMISE
GOING AND HAS TO BE SAID AS PLAINLY AS THE FIRST. `GET /pipeline/runs/<name>/history`
fetches from `tcgcsv.com` and `infinite-api.tcgplayer.com`. The letter of the old sentence
survives — those are not Anthropic and no key is read — but the sentence meant *this process
talks to nobody*, and it no longer does. Leaning on the letter is the drift D16 exists to
catch, so:

  - **It spends nothing, and that is a property rather than a hope.** Both hosts are public:
    no key, no cookie, no session, no account. There is no way to run up a bill on either,
    which is what makes this a different kind of route from the one above rather than a
    second one of it.
  - **It reads and never writes, except its own derived cache.** No run directory is
    touched, no store lock is taken, and nothing about a card changes.
  - **It cannot fire on its own.** No screen polls it and no effect fires it on a walk; it
    answers one press about one SKU. That is the guard that keeps a courtesy delay honest
    against a free public mirror.
  - **A third party being down is a sentence, never a stack trace.** `Unreachable` and
    `NotResolvable` are named refusals with their own codes, so a mirror having a bad day
    costs the panel its reading and costs the screen nothing.

THE MONEY STEP IS SPAWNED AND NEVER AWAITED; EVERY OTHER STEP RUNS IN THE REQUEST. That
split is not a preference, it is the shape of the work. A Batch job takes minutes to hours
(`identify/batch.py` polls until the batch ends), and no HTTP request may be held open for
that. `join`, `emit` and `reconcile` are local arithmetic over a parsed CSV and finish in
seconds, so they answer in the response with their own stdout attached — which is also what
makes them honest: the operator reads the same text the command printed, not a summary of
it written here.

The child is detached (`start_new_session`) and its console goes to `console.log` inside the
run directory. Both facts matter for the same reason: **a run outlives this server.** The
Mac sleeps, `make server` gets restarted, a terminal closes — and the batch keeps running,
the log keeps filling, and `GET /pipeline/runs/<name>` reads the run directory rather than
any state held in this process. `cli/runs.py` already says a run is an immutable input
rather than state, and this file leans on that entirely.

WHAT IT DOES HOLD BETWEEN REQUESTS IS A HANDLE ON ITS OWN CHILDREN, AND NOTHING ELSE. That
sentence read "and holds nothing between requests" until 2026-09-11, and it was paid for: a
detached child is still a CHILD (`start_new_session` is `setsid`, a new session and not a new
parent), nothing here ever waited on one, and an unwaited child that exits is a ZOMBIE holding
its pid — which `os.kill(pid, 0)` accepts. A finished run therefore read `Running 8m` on
`#/runs` for as long as this server stayed up. `_CHILDREN` below is the fix, and it is
deliberately not an answer about a run: what a run has DONE is still read from its directory
every time, and an absent handle means *ask the files* rather than *not running*, so a
restarted server reads every run exactly as it did before. The promise above is intact — a run
still outlives this server — and it is rewritten rather than leaned on, which is what this
file already did to `capture_server.py`'s money promise one paragraph up.

STDLIB ONLY, like the rest of the server. `make server` runs `python3` and not the venv
(the Makefile says so and gives the reason), so this module may not import anything that
needs `make venv`. It shells out to `./banchi`, which picks the venv itself with the same
rule the Makefile uses — one rule about which Python runs, stated in places that agree.
`cli.runs` is imported for its names, and is stdlib-only itself.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
import contextvars
import threading
import time
from collections import Counter, OrderedDict
from dataclasses import dataclass, fields as dataclass_fields
from decimal import Decimal
from functools import partial
from http import HTTPStatus
from pathlib import Path
from datetime import date, datetime, timedelta, timezone
from typing import AbstractSet, Any, Callable, Dict, FrozenSet, Iterable, List, NamedTuple, Optional, Sequence, Set, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

# STDLIB-ONLY LIKE EVERY IMPORT HERE — `envfile.py` reaches only `os` and `pathlib`, the
# same clearance `tcg_export` already carries this module across. Read here rather than
# left to `pipeline/pricehistory.py`, which may not import it (see that module's own
# `AGENT_ENV`): the caller that knows about `.env` supplies the value, the way this file
# already supplies `Market` a cache directory it cannot discover for itself.
import envfile  # noqa: E402
from cli import cmd_join  # noqa: E402
from cli import cmd_prices  # noqa: E402
from cli import cmd_reprice  # noqa: E402
from cli import cmd_rescue  # noqa: E402
from cli import resolve as run_resolve  # noqa: E402
from cli import runs as run_files  # noqa: E402
from pipeline import corpus, decisions, games as game_registry, join, reprice, sendguard, setnames, tcgcsv  # noqa: E402
from pipeline import readings as readings_walk  # noqa: E402
from pipeline import selection as selection_mod  # noqa: E402
from pipeline import skus as sku_fill  # noqa: E402
from pipeline import net  # noqa: E402
from pipeline import worklist  # noqa: E402
from pipeline import routing  # noqa: E402
# ALIASED, BECAUSE `pricing` IS A LOCAL IN THIS MODULE. Two handlers bind the name to a
# run's parsed `pricing.json`; importing the module under it would make which one you
# got a matter of where in the function you were standing.
from pipeline import pricing as pricing_mod  # noqa: E402
from server import portal_http  # noqa: E402
from server import ports  # noqa: E402
from server import tcg_export  # noqa: E402
from server import tcg_import  # noqa: E402
from server import tcg_session  # noqa: E402
# STDLIB-ONLY AT MODULE SCOPE, LIKE EVERY OTHER IMPORT HERE. `pipeline/pricehistory.py`
# reaches `json`, `time`, `urllib`, `dataclasses`, `datetime`, `decimal` and `pathlib`
# and nothing else — verified under bare `/usr/bin/python3`, which is what the Makefile
# falls back to when there is no venv. It is a top-level import rather than one inside
# the handler for exactly that reason: D32 puts the imports inside `crop-preview`
# because Pillow may genuinely be absent, and there is no equivalent risk here.
from pipeline import pricehistory  # noqa: E402
from pipeline import productview  # noqa: E402
from pipeline import realized  # noqa: E402
from pipeline import holdings  # noqa: E402
from pipeline import movers as price_movers  # noqa: E402
from pipeline import pricerefresh  # noqa: E402
from pipeline import stockimages  # noqa: E402
from store.pricearchive import RANGE_WIDTH_DAYS, Bucket, newest_key  # noqa: E402
# THE SAME RULE, AND IT IS WHY THE RATES MOVED OUT OF `cli/cmd_identify.py`. `identify/cost.py`
# reaches `decimal` and nothing else, and `identify/__init__.py` is a docstring with no imports
# in it, so this costs one stdlib module. The command module could not be imported for them:
# it reaches geometry, PIL and sqlite.
from identify import cost  # noqa: E402
from identify import match as matcher  # noqa: E402
from identify import sidecar  # noqa: E402
from identify import sweep  # noqa: E402
from identify import matchconst  # noqa: E402
from store import Store, files, master, photos, queues, records  # noqa: E402
from store import cache as cache_mod  # noqa: E402
from store import clock  # noqa: E402
from store import db as store_db  # noqa: E402
from store import orders as order_store  # noqa: E402
from store.numbers import box_title  # noqa: E402
from store import readings as store_readings  # noqa: E402
from store.rows import Rows  # noqa: E402
from store import submissions as claims  # noqa: E402
from store.session import Snapshot  # noqa: E402

BANCHI = REPO_ROOT / "banchi"
CONSOLE = run_files.CONSOLE
PID_FILE = run_files.PID_FILE

# ONE RESOLVER, FOR THE PROCESS'S WHOLE LIFE (`D301`). `pipeline/stockimages.py`'s
# own header says why: its cache is only worth having if the same instance answers every
# request. `do_pipeline_sets`/`do_pipeline_worklist` take it as a parameter rather than
# reaching for this name directly, so a harness test calling either function bare gets no
# resolver and opens no socket — `server/capture_server.py`'s HTTP dispatch is the one
# caller that passes this.
# DISK-BACKED, ONCE THE MODULE FINISHES LOADING — see the assignment beside
# `market_cache_dir()`, below, which is what this needs and is defined after it.
STOCK_IMAGES: "stockimages.StockImages"


def stock_image_url(
    images: "Optional[stockimages.StockImages]", game, set_name, number, display_number=None, product_name=None
) -> Optional[str]:
    """The one per-row stock-image resolve (D301): `None` with no resolver, on a blank key,
    or on a miss. A number that two products share is a miss unless the caller holds the
    catalogue's own `product_name`, which then picks the printing. Cache-only for the tcgcsv games (`Never blocks a request`), so any route
    may call it per row. `/search` groups call it; the Orders walk payload should too."""
    number = number or display_number
    if images is None or not (game and set_name and number):
        return None
    url = images.url_for(str(game), str(set_name), str(number))
    # Pokemon numbers come from the vendored tree, one card to a number: a name adds nothing there.
    if url is None and product_name and str(game) != stockimages.POKEMON_KEY:
        url = images.url_for_card(str(game), str(set_name), str(number), str(product_name))
    return url


def sku_stock_photo(
    images: "stockimages.StockImages", sku_row, line_name: str, line_number: Optional[str], exact: bool
) -> Tuple[Optional[str], bool, Optional[str]]:
    """`(url, pending, set_name)` for one SKU with no card in hand: its `skus` row where the table
    holds one, else what an order line says of it. `pending` is true while the catalogue group has
    not answered, so a `None` url means "ask again".
    `set_name` is the set a title-only line matched in, else `None`.
    `/skus/photos` and `GET /orders` both use it. `exact` is for an order's missing cards: a
    single in the `skus` table needs its number AND its name. Every other caller takes the
    number, and the name only where two products share that number (`stock_image_url`)."""
    if sku_row is None:
        url, set_name = images.match_line_name(line_name, line_number)
        return url, url is None and images.line_name_pending(line_name, line_number), set_name
    game = game_registry.game_for_product_line(sku_row.product_line)
    if sku_row.number:
        if not game:
            url = None
        elif exact:
            url = images.url_for_card(game, sku_row.set_name, sku_row.number, sku_row.product_name)
        else:
            url = stock_image_url(images, game, sku_row.set_name, sku_row.number, product_name=sku_row.product_name)
    else:
        url = images.url_for_product(sku_row.product_line, sku_row.set_name, sku_row.product_name)
    pending = (
        url is None
        and game is not None
        and not (sku_row.number and game == stockimages.POKEMON_KEY)
        and images.group_pending(game, sku_row.set_name)
    )
    return url, pending, None


def warm_stock_images() -> None:
    """Prime `STOCK_IMAGES` with every `(game, set_name)` pair the store holds — the
    background-warm's other trigger, called once by `server/capture_server.py:serve` at
    process start (never at import: a harness test imports this module directly and must
    open no socket, `STOCK_IMAGES`'s own docstring).

    A STORE THAT CANNOT BE READ WARMS NOTHING, SILENTLY. This runs before the server has
    accepted a single request, so there is nobody to report a refusal to, and a store this
    checkout has never seeded (a fresh worktree, D43) is not a fault — `do_pipeline_sets`
    already answers an unreadable store as a `PipelineRefusal` on the real request path;
    this is a courtesy that widens the very first request's coverage and nothing depends on
    it having run.

    `BANCHI_STOCK_IMAGES_SYNC` JOINS THE THREADS THIS STARTS, BEFORE RETURNING —
    `scripts/demo-record.py` sets it (D301). Nowhere else does: a LIVE
    server must never make the first request after a restart wait on a disk read, however
    fast, which is the whole reason `warm()` is fire-and-forget. The demo recorder is a
    ONE-SHOT process that reads each route exactly once and never comes back — a cold
    `url_for()` there is not "slow", it is baked into the published bundle forever. Found
    from a real rebuild: `url_for` answering `None` on the very first read of
    `/pipeline/pricing` (the sweep's own early ordering) with no later read to self-heal.
    """
    try:
        inventory = Store().read().inventory
        pairs = {
            (str(game or ""), str(set_name or "").strip())
            for _key, (game, set_name) in inventory.cards.select(
                ("game", "set_name"), state=master.IDENTIFIED
            )
        }
    except (files.StoreError, OSError, ValueError, TypeError, sqlite3.Error):
        # A full disk or a damaged page: the server still has to start, to say so.
        return
    threads = STOCK_IMAGES.warm(pair for pair in pairs if pair[0] and pair[1])
    if os.environ.get("BANCHI_STOCK_IMAGES_SYNC", "").strip():
        for thread in threads:
            thread.join(timeout=60)


# The free commands, and the flags each will accept from a request. An allowlist rather than
# a passthrough: a request that could append arbitrary argv to `./banchi` would be a shell
# for anything on this machine that the origin check is not strong enough to guard.
FREE_STEPS = ("join", "emit", "reconcile")

# How long a free step may take before the request gives up. Generous, because a join over a
# 544-card run against a 30k-row export is seconds and a slow disk is not a failure — but
# bounded, because a request that never answers is worse than one that refuses.
STEP_TIMEOUT_S = 600

# The preflight decodes and (optionally) crops every photograph, which is the slowest free
# thing in this file: measured at roughly a minute for a 544-card box with `--crop`.
PREFLIGHT_TIMEOUT_S = 900

# HOW MUCH ARGV ONE MERGED EMIT MAY CARRY. Every run directory lands in one child's argv, so
# the bound is `ARG_MAX` (1 MiB on macOS, measured with `getconf ARG_MAX`), counted in bytes and
# not in runs: a run count says nothing about it. A quarter of it leaves the environment and
# the other flags their room. At about 120 bytes a run directory that is some 2,000 runs, far
# past the 23 the store held when a count of 16 refused a send that was well inside the limit
# (D156: the bound is against a request nobody meant).
MAX_MERGED_ARGV_BYTES = 256 * 1024


def refuse_oversize_runs(wanted: Sequence) -> None:
    """Refuse a send whose run directories would not fit one child's argv (`too_many_runs`)."""
    root = len(os.fsencode(str(files.runs_dir()))) + 2
    if sum(root + len(os.fsencode(str(name))) for name in wanted) > MAX_MERGED_ARGV_BYTES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "too_many_runs",
            "That many runs do not fit in one send. Pick fewer runs.",
        )

# How many of a claim's cards the wire carries. Enough to recognise which selection it is —
# two or three positions is what tells a double-click from a drawer you had forgotten — and
# bounded because a store-wide press claims hundreds and the screen draws a sentence.
CLAIM_KEYS_SHOWN = 8

# ------------------------------------------------------------ the children we started
#
# THE `Popen` OF EVERY CHILD THIS PROCESS STARTED, KEYED BY RUN DIRECTORY.
#
# WHY A HANDLE AND NOT A PID. `_spawn` used to drop its `Popen` on the floor: the object was a
# local, nothing ever called `.wait()` or `.poll()`, and this server installs no SIGCHLD
# handler. `start_new_session=True` is `setsid` — a new SESSION, not a new parent — so the
# child is STILL OUR CHILD, and a child nobody waits on becomes a ZOMBIE when it exits. A
# zombie holds its pid, and `os.kill(<zombie>, 0)` SUCCEEDS. `_live_pid` therefore went on
# reporting a finished run as live: `Running 8m` on `#/runs` with the batch collected, the
# console finished and the child long gone. Measured 2026-09-11 on a run that took 3m52s. It
# corrected itself only when something else in this process happened to construct a `Popen` —
# CPython calls `subprocess._cleanup()` in `Popen.__init__`, which reaps whatever `__del__`
# filed in `subprocess._active` — or when the server restarted. A run nobody else touched said
# Running indefinitely, and the box guard of the day refused that box for just as long.
#
# HOLDING THE HANDLE AND POLLING IT IS THE FIX, AND THE POLL IS THE REAP: `Popen.poll()` is
# `waitpid(pid, WNOHANG)`, so the zombie goes at the first read that looks at it.
#
# ONE LOCK, BECAUSE THIS SERVER IS THREADED. `CaptureServer.process_request` submits every
# request to a thread pool, so `GET /pipeline/runs` and
# `POST /pipeline/identify` can be inside this table at the same instant.
#
# AND IT IS NOT STATE ABOUT THE RUN, which is the promise this module's header makes. Nothing
# here is consulted to answer WHAT a run has done — the run directory is still the only source
# of that. What is held is a handle on a process of OURS: a fact about this process, not about
# the run. Its ABSENCE is defined to mean "ask the files", never "not running", so a restarted
# server holds no handles and reads every run exactly as it does today.
_CHILDREN: "OrderedDict[str, subprocess.Popen]" = OrderedDict()
_CHILDREN_LOCK = threading.Lock()

# How many handles to keep. A dead child's handle is a TOMBSTONE and is deliberately NOT
# dropped the moment it is found dead: pids are reused, and a table that forgot the pid it had
# just buried would fall through to the marker file — whose pid may now belong to something
# else entirely — and report Running again. Bounded anyway, because every table in this server
# is; and a RUNNING child is never evicted whatever the count, because evicting one is the bug
# this section exists to fix.
CHILD_MEMORY = 64


class _Child(NamedTuple):
    """What the table can say about a run: the pid we started, and whether it is still up."""

    pid: int
    running: bool


def _child_key(run_dir: Path) -> str:
    """THE RESOLVED PATH, NEVER THE RUN NAME.

    `store/files.py:home()` reads the environment on every call, so two stores can hold runs
    with the same `<date>-<slug>-<nn>` name — and T7 moves `BANCHI_HOME` between sections
    inside one process, which is exactly that case in the one place it would be found late.
    """
    try:
        return str(run_dir.resolve())
    except OSError:
        return str(run_dir)


def _remember_child(run_dir: Path, child: subprocess.Popen) -> None:
    """Hold the handle for a child this server just started."""
    with _CHILDREN_LOCK:
        _CHILDREN[_child_key(run_dir)] = child
        while len(_CHILDREN) > CHILD_MEMORY:
            for key, held in _CHILDREN.items():
                if held.returncode is not None:  # a tombstone, already reaped: droppable
                    del _CHILDREN[key]
                    break
            else:
                break  # every handle is a live child. Keep them all.


def _child_of(run_dir: Path) -> Optional[_Child]:
    """What this server knows about the child driving this run, or None if it started none.

    `poll()` IS CALLED UNDER OUR OWN LOCK, and both halves of that are deliberate.

    It is called because `poll()` is the reap — `waitpid(WNOHANG)` — so the zombie goes at the
    first read that looks, and the answer is a fact rather than a guess.

    It is serialised because CPython takes `Popen._waitpid_lock` NON-BLOCKING:
    `_internal_poll` returns None — documented in the stdlib as *"Something else is busy
    calling waitpid. Don't allow two at once. We know nothing yet"* — when another thread is
    already inside waitpid for this child. Two request threads polling one child at once could
    therefore answer STILL RUNNING about a child that had exited, which is the one direction
    that matters here. Holding this lock removes that answer and costs nothing: a WNOHANG
    waitpid does not block, and nothing else happens inside the lock. It is a leaf lock —
    nothing in here calls back into route code, reads a file, or takes the store lock.
    """
    with _CHILDREN_LOCK:
        child = _CHILDREN.get(_child_key(run_dir))
        if child is None:
            return None
        return _Child(child.pid, child.poll() is None)

# Downloadable run artefacts are matched by SHAPE, never by a name from the request. The
# request names a file, this decides whether that name is one this route is willing to
# serve, and nothing built from user input is ever joined onto a path.
_DOWNLOADABLE = re.compile(r"^[A-Za-z0-9._-]+\.(csv|txt|json|log)$")

# What a fetched export is called. It keeps the `export-` prefix every uploaded one has, so a
# run's artefact list reads the same either way, and adds a segment that says WHERE it came
# from — which is the one fact a file dropped into a run directory cannot otherwise carry.
FETCHED_PREFIX = "export-tcgplayer-"

# THE EXPORT IS A PROPERTY OF THE GAME, NOT THE DRAWER, AND THIS IS WHERE THAT IS SPELT.
# `inventory/.exports/<game>/`, store-wide, one copy of any given bytes — `LIVE_DIR`'s shape
# one directory over and for `LIVE_DIR`'s reason: the file is the evidence for the reading a
# run was joined against, so it is kept and never swept. The GAME is in the path because
# `cli/resolve.py:exports_for` maps game -> exactly one file and `Scope.category_id` is
# scalar; there is no third axis a directory could be cut on.
#
# WHAT IT REPLACES IS A PER-RUN COPY WHOSE DEDUPE COULD NOT SEE ITS SIBLINGS. The dedupe
# below globbed the run's OWN directory, so bytes already on disk one directory over were
# invisible to it. Measured on the owner's store 2026-09-12: 19 exports, 27.1 MB, 13
# distinct — 9.0 MB in 6 redundant copies, and 5 of those 6 are CROSS-RUN and therefore
# outside anything a per-run glob can reach. Five byte-identical 1,733,052 B copies landed
# in eighteen seconds (07:41:33 to 07:41:51) across five run directories.
EXPORTS_DIR = files.EXPORTS_DIRNAME

# WHEN A FETCHED EXPORT ANSWERS THE NEXT PRESS (D166), AND THIS IS THE HALF THAT SAVES THE
# REQUEST RATHER THAN THE DISK. An export is FRESH if it was downloaded on the same US Central
# calendar day (`_reusable`, `store/clock.before_today`): one rule for matching, the free
# reader, a send and `#/pricing`. A press whose game already holds a fresh export, at a scope
# that COVERS what this run needs, answers from that file and opens no socket. The daily job
# and the owner's "Refresh now" press (`refresh: true`) take a new reading; the receipt says
# `reused` with the file's age either way, so nothing here is silent.

#: How soon after a finished "Refresh now" a second press is refused (`refresh_too_soon`), where it did
#: not fail. A double-press guard, not a freshness test.
REFRESH_DEBOUNCE_S = 900

# WHEN A WIDENED FETCH IS REPORTED WITH BOTH FIGURES ON IT (D65/D76). `tcg_export.MAX_BYTES`
# refuses past its limit, and a scope that widens to the whole category is the widest there is.
# Measured (D166), the whole Pokemon category is 32,629,598 B over 222,849 rows, against
# 238,482 B for one set. A widening is 137x here, so it may not be silent.
EXPORT_NEAR_CAP = 0.80

# The two numbers a screen must show before it may ask to spend. Parsed out of the
# preflight's own stdout rather than recomputed here, so the figure on the screen and the
# figure in the log are the same string produced by the same code.
_TO_SEND = re.compile(r"^to send\s+(\d+)\s*$", re.M)
_ESTIMATE = re.compile(r"^estimated cost\s+\$([0-9.]+)\s*$", re.M)
# The most a press over a long selection can cost: every card a second look. Printed instead of a count.
_CEILING = re.compile(r"^at most\s+\$([0-9.]+)\b", re.M)
_CACHE_HITS = re.compile(r"^cache hits\s+(\d+)\s*$", re.M)
_PHOTOGRAPHS = re.compile(r"^photographs\s+(\d+)\s*$", re.M)
# The free reader's preflight lines, and the paid press's count of cards the free reader already
# answered (`cli/cmd_identify.py`). Lifted, never recomputed, like the figures above.
_MATCHER_READ = re.compile(r"^matcher-read\s+(\d+)\b", re.M)
_CAN_READ = re.compile(r"^can read\s+(\d+) of (\d+)\b", re.M)
_UNREAD_LINE = re.compile(r"^unread\s+(\d+) ([a-z_]+)\s*$", re.M)
# The matcher-first press's quote: how many cards the free reader takes and how many go to the
# paid second look. A quote over a long selection carries neither line, so both are None.
_FREE_READ = re.compile(r"^free read\s+(\d+) of (\d+) (measured|certain)\s*$", re.M)
_SECOND_LOOK = re.compile(r"^second look\s+(\d+) of (\d+) (measured|certain)\s*$", re.M)


class PipelineRefusal(Exception):
    """A refusal with its own code, converted to a `BadRequest` by the caller.

    A private exception rather than `capture_server.BadRequest` directly, because importing
    that would make this module depend on the file that dispatches to it — and this module
    is imported BY that file. The seam is one `except` clause at the dispatch site.
    """

    def __init__(self, status: HTTPStatus, code: str, message: str, data: Optional[dict] = None):
        super().__init__(message)
        self.status = status
        self.code = code
        #: WHAT A SCREEN CAN ACT ON, beside the sentence (round 7): the refused rows of a send,
        #: so it can offer to send again at the owner's price with the live price shown. Most
        #: refusals carry none.
        self.data = data


# ------------------------------------------------------------------------------- scoping


def box_capture_dir(box: int) -> Path:
    """The LEGACY capture directory for a box — where photographs were filed before D172.

    Kept because 4.45 GB moves once and resumably: while `meta.photos_relocated` is unset
    the photographs are still here, and `pipeline/selection.py:Selection.roots()` names this
    directory alongside the content-addressed store, so a half-moved store identifies exactly
    as it always did.
    """
    return files.home() / "captures" / "cards" / f"box{int(box)}"


def _run_box_id(manifest: dict) -> Optional[int]:
    """The TRUE INDEX this run recorded for its box, or None (D145).

    `_run_box`'s sibling, and deliberately WITHOUT its path fallback. A box number can be
    recovered from a capture directory's name because the directory is named after it; an id
    is written in one place and appears nowhere on disk, so there is nothing to fall back to
    and a run that did not record one simply did not. None is the honest answer, and
    `_run_drawer` has a rule for it.
    """
    scope = manifest.get("scope")
    if not isinstance(scope, dict):
        return None
    bid = scope.get("bid")
    if isinstance(bid, int) and not isinstance(bid, bool) and bid > 0:
        return bid
    return None


def _box_bid(box: int) -> Optional[int]:
    """The TRUE INDEX of the drawer this run is about to read (D145).

    THIS IS THE ONE THING A RUN DIRECTORY MAY RECORD ABOUT ITS BOX BESIDES THE NUMBER, and it
    does not contradict D56's rule that a name is never written into a manifest. The two are
    different kinds of fact: a name is a LABEL the owner edits, so a copy of it goes stale the
    first time they rename the drawer; an id is an IDENTITY that is fixed at the moment the
    drawer is created and can never be edited, so a copy of it is as true in a year as it is
    now. Recording the id is what LETS the name go on being joined at read time — against the
    right drawer.

    None RATHER THAN A REFUSAL when the registry cannot be read or the box has no entry. A run
    is about photographs on disk and `box_capture_dir` above has already confirmed those; a
    store that will not open must not stop a run from starting. A run with no id here is read
    exactly like every run written before this field existed, by the rule `_box_name_for`
    has kept since D56.
    """
    try:
        entry = Store().read().inventory.box(box)
    except Exception:  # noqa: BLE001 — an identity is never worth an unstarted run
        return None
    return None if entry is None else entry.bid


# The body keys the selection routes read beside the selection's own terms.
_ROUTE_KEYS = frozenset(
    {"confirm", "crop", "max_edge", "engine", "reread_matcher", "retry_budget", "label", "offset"}
)


def _resolve_selection(payload: dict) -> selection_mod.Selection:
    """The wire's selection, refused as a `PipelineRefusal` rather than a `SelectionError`.

    IT IS `_resolve_scope` RENAMED, AND THE NAME IS THE CHANGE. That function refused anything
    that did not name a positive integer `box` — *"A run is always scoped to one box"* — which
    is this entry's thesis stated as a 400.

    ONE SEAM, ONE TRANSLATION. `pipeline/selection.py` is the reader for both surfaces and
    raises its own exception so that it depends on neither the server nor argparse; this is the
    two-line adapter, and the `empty` flag is what picks the status — a term this cannot read is
    the request's fault (400) and a well-formed selection that matched nothing is a 404, which
    is exactly the split `box_required` and `box_has_no_captures` used to make.
    """
    # A KEY NO READER KNOWS IS NOT "NO TERMS": `{"boxes": [3]}` would otherwise price and run the
    # whole store. `indices` is left to `parse`, which refuses it by name.
    known = _ROUTE_KEYS | {f.name for f in dataclass_fields(selection_mod.Selection)}
    stray = sorted(str(k) for k in payload if k not in known and k not in ("indices", "scopes"))
    if stray:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "selection_invalid",
            "This request names something the selection does not know ("
            + ", ".join(stray)
            + "). Nothing was run.",
        )
    try:
        return selection_mod.parse(payload)
    except selection_mod.SelectionError as exc:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND if exc.empty else HTTPStatus.BAD_REQUEST,
            exc.code,
            str(exc),
        ) from None


def _selection_captures(selection: selection_mod.Selection, snapshot=None) -> List["sidecar.Capture"]:
    """The photographs this selection is over. Reads the disk, and the store only if asked to.

    THE ROUTE SCANS AND NO LONGER SYMLINKS, which is this entry's deletion in one line.
    `_scope_dir` existed because `identify` took a directory and a subset is not one, so a
    ticked selection was expressed by building `.scopes/box3-<n>-<stamp>` out of symlinks and
    pointing the command at it. The command takes the selection itself now, and the only thing
    this function is for is answering the questions the ROUTE has to answer before it spends:
    how many cards, whose claim they collide with, and which drawer the run will record.

    THE STORE CHOOSES WHICH PHOTOGRAPHS ARE READ, so `{box: 3}` reads one drawer's sidecars and
    not every sidecar under the roots (`Selection.answered_by_store`). It is a column read of the
    indexed `cards` rows (`pipeline/selection.py:_chosen`), never `Inventory.in_state`, which is
    a full-table pass of card objects (about a second on the operator's store).

    IT NEVER RAISES ON A MISSING CAPTURE ROOT AND ANSWERS EMPTY INSTEAD, because the one
    refusal a well-formed selection can earn belongs to the caller: the preflight wants to say
    "this names no photograph, out of N scanned" with the terms on it, and a `FileNotFoundError`
    from three frames down cannot.

    THE CONTENT-ADDRESSED STORE (D172) IS ONE OF `selection.roots()`'S OWN ROOTS NOW, not a
    second scan bolted on here — this function has exactly one caller that spends
    (`do_pipeline_identify`, through the child it spawns) and `cli/cmd_identify.py` walks the
    same roots for the same reason, so the fix belongs where both read it. See
    `Selection.roots()`.
    """
    captures, _ = _resolved(selection, snapshot)
    return captures


def _naming_inventory(selection: selection_mod.Selection) -> Optional[master.Inventory]:
    """The inventory an empty refusal reads: it names the drawers and says whether a `state` has any card.
    None where the selection names neither, or there is no store."""
    if not (selection.box or selection.state):
        return None
    return selection_mod.stored_inventory(lambda: Store().read().inventory)


def _resolved(selection: selection_mod.Selection, snapshot=None) -> Tuple[List["sidecar.Capture"], int]:
    """`(captures, scanned)` from `selection_mod.resolve`, the one resolver the CLI child uses.

    A press with no path reads only the chosen cards' sidecars (keys, a run's keys, or the cards
    its state, capture time, drawer or game choose); a press over paths reads every sidecar
    under them. `scanned` is the number of photographs read,
    for the empty refusal. A named root that is missing or unreadable refuses, naming it.
    `snapshot` is the request's own store read when it holds one, so the request opens the store once.
    """

    def read_inventory():
        try:
            return (Store().read() if snapshot is None else snapshot).inventory
        except Exception:  # noqa: BLE001 — a store that will not open is not an empty store
            raise PipelineRefusal(
                HTTPStatus.SERVICE_UNAVAILABLE,
                "store_unavailable",
                "This selection is answered by the store, which will not open right now.",
            ) from None

    try:
        return selection_mod.resolve(
            selection, files.home(), read_inventory=read_inventory, run_keys=_run_keys, run_photos=_run_photos,
        )
    except OSError as failure:
        folder = failure.filename
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "capture_root_missing",
            f"The capture folder {folder} cannot be read.",
        ) from None
    except selection_mod.SelectionError as exc:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND if exc.empty else HTTPStatus.BAD_REQUEST, exc.code, str(exc)
        ) from None


def _run_photos(name: str) -> Optional[set]:
    """The digests of the photographs of `--run <name>`, as `selection_mod.resolve` reads them."""
    return run_files.open_run(_open_run(name)).photograph_digests()


def _run_keys(name: str) -> List[str]:
    """`Run.answered_keys` for `--run <name>`, the list the command takes too.

    THROUGH `_open_run`, so the name is validated as a name and never joined onto a path blind
    — the same posture every other run route here takes. A run whose cards cannot be named refuses
    with the cause, never as an empty selection: one whose answers are not in may be billed, so its
    cards are not quoted again, and one that sent nothing and recorded no cards names none.
    """
    directory = _open_run(name)
    try:
        return run_files.open_run(directory).answered_keys()
    except run_files.AnswersNotIn:
        raise PipelineRefusal(HTTPStatus.CONFLICT, "run_answers_not_in", run_files.ANSWERS_NOT_IN) from None
    except run_files.NothingSent:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "run_nothing_sent",
            "Nothing was sent for this run, and it did not record which cards it was over. "
            "Press Cards, then choose Everything that needs it.",
        ) from None
    except run_files.RunError as caught:
        files.log_cause("run keys", caught)
        raise PipelineRefusal(HTTPStatus.CONFLICT, "run_unreadable", "That run's cards cannot be read.") from None


@dataclass(frozen=True)
class Send:
    """ONE PRESS: the cards it is over, how they are read, and what its run will be called.

    IT REPLACES `Leg`, AND THE DIFFERENCE IS THAT THERE IS EXACTLY ONE OF THEM. A `Leg` was an
    element of a list — `_resolve_legs` built one per box, `do_pipeline_identify` spawned a
    detached child per element, and every function between them took a `Sequence`. What that
    bought was the ability to give each drawer its own reading, which D180 called the deciding
    argument and which this entry measures as never used: 13 of 13 scope blocks on this store
    record `whole_box: True`, and 12 of 15 runs share one `max_edge`.

    THE READING IS STILL PER PRESS, which is the half of D180 that survives. One selection gets
    one crop and one max edge, and an operator who wants box 3 read at 1200 and box 5 at 900
    presses twice — two presses, two runs, two readings, and no list shape on the wire to carry
    a combination nobody has ever sent.
    """

    selection: selection_mod.Selection
    flags: List[str]
    label: str


def _resolve_send(payload: dict) -> Send:
    """`{state?, box?, bid?, section?, game?, since?, keys?, run?, paths?}` -> one press.

    THE `box_required` REFUSAL IS GONE, AND IT WAS THE THESIS STATED AS A 400. It read *"Send a
    positive integer `box`. A run is always scoped to one box"* — so "identify everything that
    still needs it" was not a sentence this route could be asked, and a pile spanning two
    drawers was two presses however few cards it held. Every request that used to satisfy it
    still does: `{box: 3}` is a selection naming one term.

    AN UNBOUNDED SELECTION IS ALLOWED HERE AND REFUSED IN A TERMINAL, and the asymmetry is
    argued in `Selection.named`. The screen has the free preflight and a confirm in front of
    it; a terminal has a newline.
    """
    selection = _resolve_selection(payload)
    label = payload.get("label")
    if not isinstance(label, str) or not label.strip():
        label = _default_label(selection)
    return Send(selection, _identify_flags(payload), label.strip())


def _default_label(selection: selection_mod.Selection) -> str:
    """What a run is CALLED when the press did not say.

    `runs.create` slugs this into `<date>-<slug>-<nn>`. A send by box, drawer, run, game or state is
    named for that term, and a send over everything is `store`. A send that names its cards, as a
    screen's Start does, is `cards<N>`. Nothing reads the name back (`_run_box` reads the manifest's
    scope block), so it is a label for a person and is allowed to be short.
    """
    if selection.box:
        return f"box{selection.box}"
    if selection.bid:
        return f"drawer{selection.bid}"
    if selection.run:
        return f"rerun-{selection.run}"
    if selection.game:
        return str(selection.game)
    if selection.state:
        return str(selection.state)
    if selection.keys:
        return f"cards{len(selection.keys)}"
    return "store"


# ------------------------------------------------------------------------- running things


def _env() -> dict:
    """The child's environment. `BANCHI_HOME` is inherited so a test server pointed at a
    temporary store cannot start a run against the real one."""
    child = dict(os.environ)
    child.setdefault("PYTHONUNBUFFERED", "1")
    return child


def _run_sync(argv: Sequence[str], timeout: int) -> Tuple[int, str]:
    """A free command, run to completion inside the request. stdout and stderr, interleaved.

    `check=False`: a non-zero exit is an ANSWER here, not an exception. `join` refusing a
    missing export and `emit` refusing an unanswered price are the two most useful things
    those commands do, and a 500 with a stack trace would throw away the message they wrote
    to say which it was.
    """
    try:
        finished = subprocess.run(
            list(argv),
            cwd=str(REPO_ROOT),
            env=_env(),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise PipelineRefusal(
            HTTPStatus.GATEWAY_TIMEOUT,
            "step_timed_out",
            "That step did not finish in time. Nothing is written half way, so run it again.",
        ) from None
    except FileNotFoundError:
        files.log_note(f"banchi_missing: {BANCHI} is not executable from {REPO_ROOT}")
        raise PipelineRefusal(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "banchi_missing",
            "Banchi's command tool could not be found on the Mac, so this step could not run. Set the app up again on the Mac.",
        ) from None
    return finished.returncode, finished.stdout.decode("utf-8", "replace")


def _record_written(run_dir: Path) -> bool:
    """Has this run written the record the NEXT step reads?

    `Run.write_identifications` goes through `store/files.py:write_atomic`, so this file is
    never observable half-written: it is absent, or it is whole. That is what makes it safe to
    hang a liveness answer on, and it is why this is one `stat` rather than a manifest parse.
    """
    return (run_dir / run_files.IDENTIFICATIONS).is_file()


def _live_pid(run_dir: Path) -> Optional[int]:
    """The pid of a child still driving this run, or None.

    THREE ANSWERS IN THIS ORDER, AND THE ORDER IS THE FIX.

      1. a child of OURS still running   -> its pid. Nothing overrules this.
      2. a child of ours that has EXITED -> None. Not the marker file, not signal 0.
      3. no child of ours                -> the marker file, and a floor.

    (2) IS WHY THIS FUNCTION CHANGED. `start_new_session` is a new SESSION, not a new parent:
    the child stays ours, nothing waited on it, and an unwaited child that exits is a ZOMBIE
    holding its pid. `os.kill(<zombie>, 0)` SUCCEEDS — measured — so signal 0 alone said
    `identifying` for as long as this server stayed up. See `_CHILDREN` for the whole account.

    (1) TAKES NO MANIFEST INTO ACCOUNT, AND THAT IS WHAT CLOSES THE RACE. `cli/cmd_identify.py`
    writes `collected=True` at line 794, `identifications.json` at 840, and then records every
    card into the store under the store lock — seconds, on a 544-card run, in which the
    manifest says collected and the run is still going. A rule letting the manifest demote a
    RUNNING child would put `Needs join` on the screen inside that window, and `join` pressed
    there reads a file that is not there yet.

    (3) IS THE ORPHAN, AND IT IS THE ONLY CASE THE FILES DECIDE. A run started before this
    server was last restarted was reparented to launchd, which reaps it, so signal 0 is honest
    there — right up until the pid is REUSED. The floor is the run's own record rather than
    `collected`, for (1)'s reason one register over: `collected` is a claim about money spent
    and stays true through the whole tail above, while `identifications.json` is what the next
    step READS, is written atomically, and cannot be seen before it is complete.

    A NON-POSITIVE PID IS NOT A PID. `os.kill(0, 0)` probes the CALLER'S OWN process group and
    always succeeds, so a marker holding `0` read as live forever.
    """
    child = _child_of(run_dir)
    if child is not None:
        # The handle, not the marker: `_spawn` registers before it writes the file, so a poll
        # landing between the two still reads a just-started run as live.
        return child.pid if child.running else None

    marker = run_dir / PID_FILE
    try:
        pid = int(marker.read_text().strip())
    except (OSError, ValueError):
        return None
    # A dead pid is read first: a finished run costs no `ps`.
    if pid <= 0 or not sweep.pid_alive(pid):
        return None
    # An open read saves part of its answers while it is still out, so only a run with no open read is
    # finished by its record.
    if _record_written(run_dir) and not _manifest(run_dir).get("read_open"):
        return None
    # A PID IS REUSED, so signal 0 alone takes another program for this run. A run's child names its own
    # directory on its command line (`--run-dir`). A `ps` that says nothing reads as this run's.
    command = files.command_line(pid)
    if command and not re.search(re.escape(str(run_dir)) + r"(?=\s|$)", command):
        return None
    return pid


def _run_box(manifest: dict) -> Optional[int]:
    """Which box a run is reading, from its own manifest's scope block. `None` where it says.

    THE PATH ARM IS GONE AND IT WAS CONFIDENTLY WRONG TWICE ON THIS STORE. It parsed
    `^box(\\d+)` off the capture directory's basename for a run whose manifest carried no
    scope — written for the run an agent starts in a terminal, which `_scope_for` has given a
    scope block of its own since D145. Measured on the operator's runs: `2026-09-02-box6-01`'s
    65 cards are all in box 3 today and `2026-08-29-box1-01`'s 99 are too, while the regex
    answers 6 and 1 without hesitating. A directory name is a CONVENTION — the card record is the
    claim, and the sidecar only where a photograph has no card — and `--box` is a filter over the
    drawer the card is in precisely because of those two runs.

    `None` IS THE HONEST ANSWER AND IS WHAT THE READERS WANTED ALL ALONG. `_summary` draws no
    drawer label for it (`runScope.ts:runPlace` returns null), `refuse_reallocated` has
    nothing to compare and reports the run unverified rather than passing it through, and
    `_run_drawer` has a rule for it. Every one of those is better than a number off a folder:
    a run filed under the wrong drawer is the one fault none of them can detect, because a
    wrong box number resolves.

    WHAT IT COSTS is the drawer label on runs written before D145 and never re-joined — two
    on this store, both of which it was answering WRONGLY. The two mis-filed runs above also
    carry a wrong `scope.box`, so this does not make them right; it stops a second voice
    agreeing with the first for a different bad reason.
    """
    scope = manifest.get("scope")
    if isinstance(scope, dict):
        box = scope.get("box")
        if isinstance(box, int) and not isinstance(box, bool):
            return box
    return None


@dataclass(frozen=True)
class BoxFacts:
    """What the registry knows about the drawer wearing one box number, right now.

    A NAMED TUPLE GREW A FOURTH MEMBER AND STOPPED BEING READABLE (D145). This was
    `(name, created_at, runs)` and every reader unpacked it positionally; `bid` made it four,
    and a fourth anonymous slot in a tuple that is built in one place and read in two is how
    `_box_name_for`'s two conditions get passed in the wrong order by somebody in a hurry.
    """

    name: Optional[str]
    bid: Optional[int]
    created_at: Optional[str]
    runs: FrozenSet[str]
    #: The cards standing in the box, by their own name. They place a run that names no scope box.
    cids: FrozenSet[str] = frozenset()
    #: Those of them that are retired now.
    retired: FrozenSet[str] = frozenset()
    #: `(card, place)` of those still photographed and not read, which a press can read.
    captured: FrozenSet[Tuple[str, str]] = frozenset()
    #: Those Review holds off a send now (`_review_holds`).
    held: FrozenSet[str] = frozenset()
    #: `(run, place)` of those a press of Join Again would take up (`join_again_waits`).
    unbound: FrozenSet[Tuple[str, str]] = frozenset()


@dataclass(frozen=True)
class RunDrawer:
    """Which drawer a run was over, and what to call it on a screen (D145).

    `former` IS THE FIELD THE OWNER ASKED FOR, and `name` changes meaning with it: for a
    current drawer the name is the registry's LIVE one, joined at read time exactly as D56
    requires; for a departed one it is the name frozen onto the `box_deleted` history line,
    because there is no registry entry left to join against.
    """

    name: Optional[str]
    former: bool


def _run_drawer(
    box: Optional[int],
    bid: Optional[int],
    run: str,
    ran_at: Optional[str],
    names: Dict[int, "BoxFacts"],
    deleted: Optional[Dict[int, str]] = None,
) -> RunDrawer:
    """Is the box wearing this number today the drawer this run was over, and what is it called?

    TWO WAYS TO ANSWER, AND THE FIRST ONE IS NOT A HEURISTIC (D145).

      THE ID, where the run recorded one. `bid` is fixed at the drawer's creation and can
      never be edited or reissued, so comparing it against the id the current box wears is a
      decision and not an inference: equal is the same drawer, different is not, and there is
      no third answer. Every run started after this landed takes this arm.

      THE SHAPE OF THE EVIDENCE, where it did not. `store/master.py:box_disowns_run` — the
      stamp and the card set, both required, argued at length there and in D36. Every run that
      predates this field takes this arm, which is EVERY RUN ON THE OWNER'S MACHINE INCLUDING
      THE ONE THAT PRODUCED THE COMPLAINT, so it is the arm that has to keep working rather
      than a compatibility shim to be deleted next quarter.

    THE ARMS ARE NOT COMBINED, AND THE ID WINS OUTRIGHT WHERE IT EXISTS. The older rule
    abstains towards the box being the run's own — it must, since it is reasoning from
    absence — and letting an abstention soften a fact would be a rule that gets LESS certain
    as it learns more. A run carrying an id that does not match is a departed drawer even
    though its cards are gone and its timestamps say nothing.

    A NUMBER WITH NO REGISTRY ENTRY is departed only where the history holds its deletion
    (`store/master.py` `drawer_deletion`), the rule `Inventory.box_disowns_run` refuses by. The
    drawer's name is read off that event only where the ids match. With no such event nothing here
    knows that it departed rather than that it was never registered.
    """
    if box is None:
        return RunDrawer(name=None, former=False)
    found = names.get(box)
    if found is None:
        try:
            events = Store().named_events(master.BOX_DELETED)
        except Exception:  # noqa: BLE001 — a name is never worth an unanswered poll
            return RunDrawer(name=None, former=False)
        gone = master.drawer_deletion(box, bid, ran_at, events)
        if gone is None:
            return RunDrawer(name=None, former=False)
        by_id = bid is not None and gone.get("bid") is not None
        name = str(gone.get("name") or "").strip() if by_id else ""
        return RunDrawer(name=name or None, former=True)

    if isinstance(bid, int) and not isinstance(bid, bool) and found.bid is not None:
        if int(bid) == int(found.bid):
            return RunDrawer(name=found.name, former=False)
        lookup = _deleted_box_names() if deleted is None else deleted
        return RunDrawer(name=lookup.get(int(bid)), former=True)

    if not master.box_disowns_run(found.created_at, found.runs, run, ran_at):
        return RunDrawer(name=found.name, former=False)
    # The older rule can say THAT the drawer departed and never WHICH it was, so there is no
    # id to look a name up by. `(deleted)` with no name is the honest rendering, and it is
    # already the whole of what the complaint asked for.
    return RunDrawer(name=None, former=True)


#: The indexed columns of a card that `cards_with_no_listing` judges, in the order each of its rows holds them.
JOIN_AGAIN_COLUMNS = ("run", "state", "sku", "identity_source", "game")

#: What a card with no listing waits for (`cards_with_no_listing`).
WAITS_FOR_JOIN = "join"
WAITS_FOR_ANSWER = "answer"
NO_CARD_LIST = "no_list"


def held_out_games() -> Set[str]:
    """The games a join holds out: those with no catalog, so no press gives their cards a product. A game string
    the registry does not know is not one of them: a join stops on it by name."""
    return {game for game in game_registry.keys() if not game_registry.is_catalogued(game)}  # noqa: SIM118 — a module


def cards_with_no_listing(snapshot, rows: Iterable[Tuple[str, tuple]]) -> Dict[str, Tuple[str, str]]:
    """`{position: (why, run)}` of the cards among `rows` that are on hand, read, and have no product:
    none stands under a listing, so no row counts it and no send carries it. `rows` are `(position,
    JOIN_AGAIN_COLUMNS)`, as a card select answers them: a caller that has read them pays no second
    read, and where none is such a card nothing more is read.

    `why` is what takes the card up. `NO_CARD_LIST`: its game has no catalog (`held_out_games`).
    `WAITS_FOR_ANSWER`: a question is open for it in Review or Parked, save `claim_changed` that no join has
    read yet (`store/queues.py` `QueueEntry`'s `claim_off`). A question that took that one's place and kept
    its mark waits for an answer too. `WAITS_FOR_JOIN`: the rest, whose run was matched once: before that,
    Join Again is not the run's next press. A stood-down card is left out: the join and the send skip it for
    that reason (D37)."""
    found = {
        place: (run, game)
        for place, (run, state, sku, source, game) in rows
        if run and not sku and source == master.IDENTITY_READ and state == master.IDENTIFIED
    }
    if not found:
        return {}
    asked: Set[str] = set()
    closed: Set[str] = set()
    for queue in (snapshot.review, snapshot.parked):
        held = queue.entries.select_in(("cleared_by_human", "reason"), "key", found)
        # The mark is no column, so these entries alone are loaded.
        claims_open = {place for place, (cleared, reason) in held if not cleared and reason == routing.CLAIM_CHANGED}
        queue.entries.load(claims_open)
        read = {place for place in claims_open if (queue.entries[place].claim_off or {}).get("joined")}
        asked.update(place for place, (cleared, _reason) in held if not cleared and place not in claims_open - read)
        closed.update(place for place, (cleared, _reason) in held if cleared)
    # A stood-down card holds a closed entry, so only those are asked about.
    closed -= asked
    down = snapshot.stood_down(closed) if closed else set()
    held_out = held_out_games()
    out: Dict[str, Tuple[str, str]] = {}
    matched: Dict[str, bool] = {}
    for place, (run, game) in found.items():
        if place in down:
            continue
        if game in held_out:
            out[place] = (NO_CARD_LIST, run)
        elif place in asked:
            out[place] = (WAITS_FOR_ANSWER, run)
        else:
            if run not in matched:
                matched[run] = bool(_manifest(files.runs_dir() / run).get("joined"))
            if matched[run]:
                out[place] = (WAITS_FOR_JOIN, run)
    return out


def join_again_waits(snapshot, rows: Iterable[Tuple[str, tuple]]) -> Dict[str, str]:
    """`{position: run}` of the cards among `rows` that a press of Join Again would take up
    (`cards_with_no_listing`). The rows of Runs and a claim correction's receipt both count these."""
    return {
        place: run for place, (why, run) in cards_with_no_listing(snapshot, rows).items() if why == WAITS_FOR_JOIN
    }


def _box_names() -> Dict[int, "BoxFacts"]:
    """`box -> what the registry knows about the drawer wearing that number right now`.

    THE SECOND AND THIRD ARE HERE BECAUSE A BOX NUMBER IS REUSED AND A NAME IS NOT TIED TO A
    RUN. `next_box_number` allocates the lowest FREE integer (D20), so a box that goes and
    another that arrives share a number — and this map, keyed by the number alone, then hands
    a run from before the change the name of the drawer that replaced it. Observed:
    `2026-08-22-box1-03` drew `UNL Rares`, a registry entry made seven days after that run
    and holding none of its 53 cards.

    THE RUN SET COSTS ONE PASS OVER THE CARDS THIS ALREADY PARSED. `Inventory.parse` is the
    expensive half and it was happening anyway; walking the parsed cards for `box` and `run`
    is arithmetic beside it, and it is done ONCE for a whole run list rather than per row.

    THE STORE IS THE SOURCE AND THE RUN IS NOT, WHICH IS THE WHOLE POINT OF READING IT HERE
    (D56). A run directory records the box NUMBER it was over — in its scope block, or in the
    capture directory its name is derived from — and it has never recorded a name, correctly:
    D20 makes a rename a live edit to the registry that relabels every card in the box on
    every screen that draws one, so a name copied into a manifest would be a second answer
    that goes stale the first time the owner renames the drawer. This reads the current one.

    NAMED BY THE REGISTRY OR NOT NAMED AT ALL. D20 makes a name unique and deliberately NOT
    required, so a box with none is the ordinary case rather than a fault, and it is simply
    absent from this map — the caller draws `box 3` and says nothing it cannot support. Same
    for a box that has since been deleted (D10 ruling 3): the run remembers a box the store
    no longer has, and a missing name is the honest rendering of that.

    IT READS THE CARDS, AND THE REVIEW QUESTION EACH HOLDS OPEN IN THE SAME STATEMENT.
    This used to parse `inventory.json` directly rather
    than take `Store().read()`, because that read also parsed the identification cache and
    both queue files — measured at 7.3ms against 4.5ms over a 268KB cache nothing here
    reads. Since D88 a snapshot loads only the tables a caller touches, so the ordinary read
    is the cheap one and the direct parse is gone with the file it parsed. `GET
    /pipeline/runs` is polled at 4s while a run is live; column-only queries answer it.

    IT NEVER RAISES, which is `do_status`'s rule applied to a decoration. A store this cannot
    read costs the run list its box names and must not cost it the run list — the phase, the
    elapsed time and the download links are what that poll is actually for.

    THE RUN SET IS NOW ONE INDEXED QUERY PER REGISTRY BOX, NEVER A FILTER-LESS PASS OVER
    `cards`. `inventory.boxes` is the registry — a handful of rows —
    and `store/db.py` `box_cards` reads one box by its index, the columns that Join Again asks about with
    it, so this walks `O(boxes) x O(cards per box)` rather than `O(all cards)`.
    """
    try:
        snapshot = Store().read()
        inventory = snapshot.inventory
        present: Dict[int, set] = {}
        cids: Dict[int, set] = {}
        retired: Dict[int, set] = {}
        captured: Dict[int, set] = {}
        held: Dict[int, set] = {}
        judged: Dict[int, list] = {}
        for key in inventory.boxes:
            try:
                box = int(key)
            except (TypeError, ValueError):
                continue
            # (place, run, cid, state, sku, open question, identity source, game)
            rows = snapshot.box_cards(box)
            runs_here = {run for _place, run, *_rest in rows if isinstance(run, str) and run.strip()}
            if runs_here:
                present[box] = runs_here
            cids[box] = {cid for _place, _run, cid, *_rest in rows if cid}
            retired[box] = {cid for _place, _run, cid, state, *_rest in rows if cid and state == master.RETIRED}
            captured[box] = {(cid, place) for place, _run, cid, state, *_rest in rows if cid and state == master.CAPTURED}
            held[box] = {
                cid for _place, _run, cid, state, sku, reason, *_rest in rows
                if cid and master.state_is_on_hand(state) and reason is not None and _review_holds(sku, reason)
            }
            judged[box] = [
                (place, (run, state, sku, source, game))  # `JOIN_AGAIN_COLUMNS`
                for place, run, _cid, state, sku, _reason, source, game in rows
            ]
        waits = join_again_waits(snapshot, [row for rows in judged.values() for row in rows])
    except Exception:  # noqa: BLE001 — a name is never worth an unanswered poll
        return {}
    names: Dict[int, BoxFacts] = {}
    for key, entry in inventory.boxes.items():
        name = entry.name
        if not isinstance(name, str) or not name.strip():
            name = None
        try:
            box = int(key)
        except (TypeError, ValueError):
            # A registry key that will not coerce names no box, exactly as `_box_row`'s walk
            # treats a card whose box will not: skipped, never fatal.
            continue
        # AN UNNAMED BOX IS IN THE MAP NOW, WITH `name=None` (D145). It was
        # skipped for as long as this answered one question, because a box with no name has
        # no name to hand back. It answers two questions now — what is this drawer called,
        # and IS IT THE RUN'S DRAWER — and the second one has a real answer for an unnamed
        # box: the owner's own case is a `Box 1` nobody ever named.
        names[box] = BoxFacts(
            name=name,
            bid=entry.bid,
            created_at=entry.created_at,
            runs=frozenset(present.get(box, ())),
            cids=frozenset(cids.get(box, ())),
            retired=frozenset(retired.get(box, ())),
            captured=frozenset(captured.get(box, ())),
            held=frozenset(held.get(box, ())),
            unbound=frozenset((waits[place], place) for place, _row in judged.get(box, ()) if place in waits),
        )
    return names


def _deleted_box_names() -> Dict[int, str]:
    """`bid -> the name that drawer had when it was deleted` (D145).

    THE HISTORY IS THE ONLY PLACE THIS CAN COME FROM, and that is the point rather than a
    limitation. D56 forbids writing a name into a run directory because a live name is
    editable; once the drawer is deleted the name stops being editable — there is nothing
    left to edit — so the last name it wore is a FACT, and `box_deleted` is where the store
    recorded it. Joining it back onto a run is D56's read-time join pointed at the one
    registry entry that no longer exists.

    FROZEN AT THE DELETION AND NEVER LATER. A name shown for a departed drawer cannot go
    stale in the way D56 guards against, because nothing can rename a box that is gone.

    LAZY AND CACHED FOR ONE RUN LIST. Only a run whose drawer has actually departed needs
    this, which on a healthy store is no run at all, so a whole poll usually pays nothing.

    IT NEVER RAISES, `_box_names`' rule: a history this cannot read costs a departed run its
    drawer's name, and it still gets `(deleted)` — which is the half that answers the
    complaint.
    """
    out: Dict[int, str] = {}
    try:
        events = Store().named_events(master.BOX_DELETED)
    except Exception:  # noqa: BLE001
        return out
    # Newest first, so an id that somehow appears twice keeps the name it was last deleted
    # under — and `setdefault` is what makes "first seen wins" mean that.
    for event in events:
        bid = event.get("bid")
        name = event.get("name")
        if not isinstance(bid, int) or isinstance(bid, bool):
            continue
        if isinstance(name, str) and name.strip():
            out.setdefault(bid, name.strip())
    return out


def _send_keys(captures: Sequence["sidecar.Capture"]) -> List[str]:
    """Every position key the photographs in this selection carry.

    THE SELECTION, NOT THE SEND LIST, and the difference is what makes this check cheap enough
    to run at a press. The send list needs a digest per photograph and a cache consult; the
    SELECTION needs only the sidecars, which is what `cli/cmd_identify.py` reads first anyway.
    A claim holds the other press's MISSES, so intersecting this against it is exact in the
    direction that matters — a press whose selection touches a claimed card is refused, and a
    press whose selection touches none of them is not.

    WHAT IT CAN OVER-REFUSE, named rather than hidden: a card of mine that is a cache HIT and
    somebody else's live miss. My press would pay nothing for it and is refused anyway, for as
    long as their claim stands. That is the correct trade at a money press, and their claim
    goes when their run finishes.

    THE SIDECARS AND NOT THE FILENAMES. `<index>.jpg` looks like it names the key and does not:
    `Capture.box` is what the capture RECORDED, and the two disagree the moment a directory is
    renamed or handed over as a pile — `cli/cmd_identify.py:_scope_for` carries the same note.
    Reading them is one small file per photograph and no decode: MEASURED at 35 ms over 678
    sidecars, which is the count box 4 really holds and the one the hash-first reorder was
    measured on. That is the whole reason this check can run at a press at all — the digests
    the real claim needs cost 0.687 ms EACH, and the crop-and-prepare pass 114.96 ms each.

    IT NEVER RAISES, AND IT NO LONGER SCANS. `_selection_captures` has already walked the
    disk for the preflight's own count, so this is a list comprehension over what is in hand —
    which is what lets the courtesy check cost nothing on top of the answer the screen was
    getting anyway. It used to re-scan the leg's directory per leg.
    """
    return [capture.key for capture in captures if capture.has_position]


UNREADABLE_CLAIM_SENTENCE = "Sending stopped because one saved record cannot be read. Nothing was sent."
# A count and a cost check were asked for, not a send, so each says what it could not do.
UNCOUNTED_CLAIM_SENTENCE = "The waiting cards were not counted because one saved record cannot be read."
UNCOSTED_CLAIM_SENTENCE = "The cost was not checked because one saved record cannot be read."


def _unreadable_claim_sentence(exc: Exception, sentence: str = UNREADABLE_CLAIM_SENTENCE) -> str:
    """The refusal for a live claim the store cannot read. The detail (the row keys) goes to stderr, not the screen."""
    print(f"unreadable claim: {exc}", file=sys.stderr)
    return sentence


def _claim_conflict(
    captures: Sequence["sidecar.Capture"], snapshot=None, starting=None, unreadable: str = UNREADABLE_CLAIM_SENTENCE
) -> Optional[dict]:
    """Which of these cards a live submission is already holding, or None. ONE press, ONE answer.

    THE COURTESY HALF OF THE GUARD (D174), AND IT IS NOT THE GUARD. The binding one is
    `store/submissions.py:claim_or_refuse`, called by the command inside the transaction it
    writes the claim in — that is the only place a refusal can be atomic with respect to another
    press. This runs before anything is spawned so that the ordinary double-click is answered AT
    THE PRESS, with a sentence, instead of by a child that starts, refuses and dies as a red row
    on the screen.

    BOTH EXIST BECAUSE THEY FAIL DIFFERENTLY. This one can be beaten by a press that lands
    between the read and the spawn; the command's cannot.

    IT IS THE WHOLE OF THE COURTESY NOW THAT `_busy_run` IS GONE, AND THAT IS A NARROWING WORTH
    STATING. `_busy_run` refused a second press over a DRAWER a live run was reading, whatever
    the cards; this refuses a second press over CARDS a live run is paying for. What stops
    being refused is a press whose overlap with a live run is entirely cache hits — and that
    press is spending nothing on those cards, which is D174's own rule for why an empty send
    list writes no row: *"It is spending nothing, so there is nothing to protect."* What starts
    being refused is everything `_busy_run` could not see: a live run over a pile spanning two
    drawers, which `_run_box` answers `None` for, and two disjoint selections in one drawer,
    which it refused for no reason.

    THE BOX IS OFF THE ROW AND THE CARDS ARE ON IT. `_claim_conflicts` returned one row per leg
    carrying `box`, because a cart's refusal had to say WHICH leg. There is one selection now,
    so the row says what it is about in the vocabulary the claim itself uses — the receipts, the
    runs, the card count and the server's own sentence.

    THE STARTING READS ARE LISTED BEFORE THE CLAIMS ARE READ. A read writes its claim before it
    writes `submitted`, so in that order it is seen in one list or the other. A caller that passes
    `snapshot` lists them (`_starting_reads`) before it takes the snapshot.
    """
    if starting is None:
        starting = _starting_reads()
    try:
        held = (Store().read() if snapshot is None else snapshot).submissions
        live = held.live()
    except files.UnreadableClaim as exc:
        # A live claim that will not parse is not "no conflict": the write's own check refuses,
        # and the press is told so now, in the same refusal shape a held card gets.
        raise PipelineRefusal(HTTPStatus.CONFLICT, "claim_unreadable", _unreadable_claim_sentence(exc, unreadable)) from None
    keys = _send_keys(captures)
    overlap = held.overlap(keys) if live else []
    if not overlap:
        return _starting_conflict(keys, starting)
    cards = sum(len(shared) for _, shared in overlap)
    stopped_cards = sum(len(shared) for sub, shared in overlap if not _claim_running(sub))
    return {
        "cards": cards,
        "receipts": [sub.receipt for sub, _ in overlap],
        "runs": [sub.run for sub, _ in overlap if sub.run],
        "sentence": claims.conflict_sentence(overlap, running=_claim_running),
        "boxes": _boxes_of(key for _, shared in overlap for key in shared),
        # Holders can differ: `stopped_cards` of the `cards` wait for an unlock, and the rest are being read.
        "stopped_cards": stopped_cards,
        "stopped": stopped_cards == cards,
        "started_at": min(sub.started_at for sub, _ in overlap),
    }


def _boxes_of(keys: Iterable[str]) -> List[int]:
    """The box numbers of these position keys, for the screen to name."""
    return sorted({int(key.split("/")[0]) for key in keys})


def _starting_reads() -> List[Tuple[str, List[str]]]:
    """`(run, places)` of each read that has started and has not yet written `submitted`: its child hashes
    and reads before it claims. The run's manifest holds what the press named until then."""
    root = files.runs_dir()
    if not root.is_dir():
        return []
    found: List[Tuple[str, List[str]]] = []
    for directory in root.iterdir():
        manifest = _manifest(directory)
        if "submitted" in manifest or not manifest.get("pressed"):
            continue
        if _live_pid(directory) is None:
            continue
        found.append((directory.name, list(manifest["pressed"])))
    return found


def _starting_conflict(keys: Sequence[str], starting: List[Tuple[str, List[str]]]) -> Optional[dict]:
    """`_claim_conflict`'s answer for a read that holds no claim yet (`_starting_reads`)."""
    wanted = set(keys)
    cards: Set[str] = set()
    runs_held: List[str] = []
    for name, pressed in starting:
        shared = wanted.intersection(pressed)
        if shared:
            cards |= shared
            runs_held.append(name)
    if not cards:
        return None
    return {
        "cards": len(cards),
        "receipts": [],
        "runs": runs_held,
        "sentence": f"{len(cards)} of these cards {'is' if len(cards) == 1 else 'are'} in a read that is starting",
        "boxes": _boxes_of(cards),
        "stopped_cards": 0,
        "stopped": False,
        "started_at": None,
    }


def _claim_collect(run: Optional[str]) -> dict:
    """Whether this claim's run offers a Collect now, and whether one is running."""
    directory = files.runs_dir() / run if run else None
    manifest = _manifest(directory) if directory is not None else {}
    if directory is None or not _collectable(manifest, directory.name):
        return {"collectable": False, "collecting": False}
    live = _live_pid(directory) is not None
    return {
        "collectable": not live and not run_files.answers_expired(manifest),
        "collecting": live and bool(manifest.get("collect_started")),
    }


def _claim_running(sub) -> bool:
    """The claim's holder still runs, or its run is being collected: a Collect starts its child before
    that child takes the claim over, so until then the claim names the holder that is gone."""
    return claims.holder_alive(sub) or _claim_collect(sub.run)["collecting"]


def _claim_rows(held=None) -> List[dict]:
    """Every live claim, as the screen draws it. FREE, reads the store and holds nothing.

    THE COUNT BEFORE THE CONTROL THAT FIRES, which is `GET /boxes/<box>/photos`' shape one
    feature over (D89): the release button is not drawn until this has answered, so the
    receipt, the run, the number of cards and whether the holder is still alive are all on
    screen before anything can be pressed.

    `holder_alive` IS THE FIELD THE SCREEN BRANCHES ON, and it is reported rather than acted
    on. A claim whose holder is gone still blocks — a run killed after it submitted has a
    batch in flight that nobody collected, and a guard that auto-healed that row would hand
    the operator a green button over an invoice already rung up. So the screen says WAIT for a
    live holder and OFFERS THE RELEASE for a dead one, and the choice stays the operator's.
    """
    held = Store().read().submissions if held is None else held
    rows = []
    # A row that will not parse is left out here and named by `unreadable_rows`, so the list still draws.
    for sub in held.live(strict=False):
        rows.append(
            {
                "receipt": sub.receipt,
                "run": sub.run,
                "pid": sub.pid,
                "started_at": sub.started_at,
                "cards": len(sub.keys),
                # Enough to recognise the selection, never the whole set: a store-wide press
                # claims hundreds and the screen draws a sentence, not a manifest. IN POSITION
                # ORDER AND NOT THE STORED ORDER — the row's `keys` is sorted as strings so the
                # payload is stable, which puts `3/10` before `3/2` and reads on screen like a
                # fault in the guard itself.
                "sample": sorted(sub.keys, key=claims.by_position)[:CLAIM_KEYS_SHOWN],
                "capture_dir": sub.capture_dir,
                "holder_alive": claims.holder_alive(sub),
                **_claim_collect(sub.run),
                "nothing_bought": _nothing_bought(sub),
            }
        )
    return rows


def _nothing_bought(sub) -> bool:
    """True only where the claim and its run's own record show that no send of these cards was taken,
    so a release buys nothing twice. A record that cannot be read answers False, and so does a card
    whose lost send is still on record as maybe billed."""
    if not sub.run:
        return True  # a press names its run on the claim before its first send
    manifest = _manifest(files.runs_dir() / sub.run)
    if not manifest:
        return False
    billed = set(manifest.get("may_be_billed") or [])
    # Asked before `not_sent`: a later send of the card can be refused after an earlier one was lost.
    if sub.key_set & billed:
        return False
    if sub.key_set <= set(manifest.get("not_sent") or []):
        return True
    taken = (manifest.get("batch_ids") or [])[int(manifest.get("batches_before") or 0):]
    # `sending` is true where the process stopped inside a create. A run with no `sending` cannot say.
    # A billed place that no key names may be a card that has moved since it was sent.
    return manifest.get("sending") is False and not (taken or manifest.get("unconfirmed") or billed)


# ------------------------------------------------------------------------ the free reader


def _prepare_pid() -> Optional[int]:
    """The pid of a running `match prepare`, or None (`identify/match.py:prepare_pid`)."""
    return matcher.prepare_pid()


def do_pipeline_match() -> dict:
    """`GET /pipeline/match` — is the free reader prepared, and is a Prepare running. FREE:
    it reads the model file's size and hash, the fingerprint index's counts and the progress
    file, and loads no model.

    The picker reads `ready` to decide whether the free pick can be pressed, and the Prepare
    card reads the rest. `model_url` is the release asset the press would download, named so
    the screen can say where the file comes from before anything is fetched."""
    state = matcher.status()
    progress = files.read_json(matcher.progress_path(), None)
    running = _prepare_pid() is not None
    if isinstance(progress, dict) and progress.get("state") == "running" and not running:
        # A child that died leaves its last write behind. Say so rather than draw a bar that
        # never moves.
        progress = {**progress, "state": "failed", "message": "Preparing stopped before it finished. Press Prepare to carry on."}
    return {
        **state,
        "running": running,
        "runtime_missing": not matchconst.runtime_importable(),
        "progress": progress if isinstance(progress, dict) else None,
        "model_url": matcher.MODEL_URL,
        "margin_min": matcher.MARGIN_MIN,
        "floor_min": matcher.FLOOR_MIN,
        # A SNAPSHOT, read when the sheet asks. The runs sheet draws it once and never ticks it.
        "matched": _swept_count(),
    }


def _swept_count() -> int:
    """How many cards the free reader has matched, in the store. One snapshot per call."""
    try:
        conn = store_db.open_read_only(store_db.path(files.inventory_dir()))
    except FileNotFoundError:
        return 0
    try:
        row = conn.execute(
            "select count(*) from identifications where json_extract(payload, '$.engine') = ? "
            "and not exists (select 1 from cards c where c.key = identifications.key and c.state = 'captured')",
            (cache_mod.ENGINE_MATCHER,),
        ).fetchone()
        return int(row[0]) if row else 0
    finally:
        conn.close()


def _sweep_state() -> dict:
    conn = store_db.connect(files.inventory_dir())
    try:
        on = store_db.match_sweep_on(conn)
    finally:
        conn.close()
    return {"on": on, "running": sweep.running(), "blocked": None if matchconst.runtime_importable() else "runtime_missing", "matched": _swept_count(), "aside": len(sweep.aside())}


_SHEETS = ("paid", "unread", "matched", "unhinted", "unadopted", "aside")


def _list_here(game: str) -> bool:
    """Today's whole price list of this game is on this Mac, so a press would open no socket."""
    category = (game_registry.get(game) or {}).get("tcgplayer_category_id")
    return category is not None and _reuse_note({"game": game, "category_id": category, "set_ids": []}) is not None


def _sweep_rows(conn, keys: list, detail: str, why: dict, games_of: dict) -> list:
    """The rows of ONE band count, for its sheet (`docs/specs/identify-engine-pick.md`, 10.2): one `cards` select per 500 keys,
    one `boxes` select, and for matched and unadopted one `identifications` select per 500. Position order (box, then slot). A row says its
    place as Inventory does, by box name, section and card number (`cli/resolve.py` `box_views`, over the boxes of these rows only);
    both numbers are None where none can be said. A paid card's code is its stored reason, `game_not_served` for a game the reader does not
    serve, and None for a mark made before reasons were kept. A set-aside card carries the cause kept
    for it ("" where none was), whether it has a product, and its name where it has one. A not-filed card names its game, and
    says whether today's list of that game is here."""
    found: dict = {}
    said: dict = {}
    for at in range(0, len(keys), 500):
        chunk = keys[at : at + 500]
        marks = ",".join("?" * len(chunk))
        for key, box, idx, cid, hint, claim, game in conn.execute(
            "select key, box, idx, cid, coalesce(set_hint, ''), json_extract(payload, '$.rarity_claim'), coalesce(game, '') "
            f"from cards where key in ({marks})", chunk
        ):
            found[str(key)] = (int(box), int(idx), str(cid or ""), str(hint), claim, str(game) or game_registry.DEFAULT_GAME)
        if detail in ("matched", "unadopted"):
            for key, name, number, set_, rule, set_name in conn.execute(
                "select i.key, json_extract(i.payload, '$.identification.name'), json_extract(i.payload, '$.identification.number'), "
                "json_extract(i.payload, '$.identification.set'), json_extract(i.payload, '$.identification.accept_rule'), c.set_name "
                f"from identifications i join cards c on c.key = i.key where i.key in ({marks})", chunk
            ):
                said[str(key)] = {"name": name or "", "set": set_name or set_ or "", "number": number or "", "accept": rule or "baseline"}
    causes: dict = {}
    if detail == "aside":
        causes = sweep.aside_causes()
        for at in range(0, len(keys), 500):
            chunk = keys[at : at + 500]
            for key, name, number, set_name, sku in conn.execute(
                "select key, coalesce(name, ''), coalesce(number_display, number, ''), coalesce(set_name, ''), "
                f"coalesce(sku, '') from cards where key in ({','.join('?' * len(chunk))})", chunk
            ):
                said[str(key)] = {"name": name, "set": set_name, "number": number, "has_product": bool(sku)}
    boxes = sorted({v[0] for v in found.values()})
    names = (
        {int(b): str(n or "") for b, n in conn.execute(f"select box, name from boxes where box in ({','.join('?' * len(boxes))})", boxes)}
        if boxes else {}
    )
    lists = {game: _list_here(game) for *_, game in found.values()} if detail == "unadopted" else {}
    # The box walk reads over the poll's own read-only connection, so the sheet's read opens no second store.
    shelf = master.Inventory(
        cards=Rows(master.Inventory.CARDS, source=store_db.source(conn, master.Inventory.CARDS.name), track=False),
        boxes=Rows(master.Inventory.BOXES, source=store_db.source(conn, master.Inventory.BOXES.name), track=False),
    )
    views = run_resolve.box_views(shelf, boxes=boxes)
    rows = []
    for key, (box, idx, cid, hint, claim, game) in sorted(found.items(), key=lambda kv: (kv[1][0], kv[1][1])):
        # A pooled card has no section or card number (D24). A card that has left keeps its section only.
        at = views[box].at(box, idx) if box in views and join.is_located(game) else None
        row = {"key": key, "box": box, "box_name": names.get(box) or f"Box {box}", "index": idx, "cid": cid, "set_hint": hint,
               "section": None if at is None else at.section, "card": None if at is None else at.card,
               "rarity_claim": json.loads(claim) if isinstance(claim, str) else None}
        if detail == "paid":
            if games_of.get(key) not in matchconst.SERVED_GAMES:
                row.update(code=matcher.UNREAD_GAME, candidates=[])
            else:
                reason = why.get(key) or {}
                row.update(code=reason.get("code"), candidates=list(reason.get("candidates") or []))
        elif detail in ("matched", "unadopted"):
            row.update(said.get(key, {"name": "", "set": "", "number": "", "accept": "baseline"}))
            if detail == "unadopted":
                row["game"] = str((game_registry.get(game) or {}).get("display") or game)
                row["game_id"] = game  # what the sheet's price list press names (`do_game_export`)
                row["list_here"] = lists[game]
        elif detail == "aside":
            row.update(said.get(key, {}), cause=causes.get(key, ""))
        rows.append(row)
    return rows


def _held_among(live: Sequence, keys: Sequence[str], starting: List[Tuple[str, List[str]]]) -> Tuple[List[str], List[str]]:
    """The `keys` a run holds, and of those the ones whose run has stopped: no run is reading them, and
    they wait for a release. A card is held by a claim of `live` (D174), or by a read that has not
    claimed yet (`starting`, from `_starting_reads`). The sweep poll and `/pipeline/waiting` both ask here.

    Whether a run still goes is asked only of a claim that holds one of `keys`, so a read with none asks nothing.
    """
    held: set = set()
    stuck: set = set()
    for claim in live:
        shared = claim.key_set.intersection(keys)
        if not shared:
            continue
        held |= shared
        if not _claim_running(claim):
            stuck |= shared
    for _, pressed in starting:
        held |= set(pressed).intersection(keys)
    return [key for key in keys if key in held], [key for key in keys if key in stuck]


def _claims_read_over(conn) -> List:
    """The live claims, read over the poll's own read-only connection. A claim that will not parse is passed
    over here and nowhere it matters: the press itself refuses over it, in its own sentence, and a polled
    count has no place to say one."""
    table = claims.Submissions.ENTRIES
    return claims.Submissions(entries=Rows(table, source=store_db.source(conn, table.name), track=False)).live(strict=False)


def _sweep_poll_state(keys: str, detail: Optional[str] = None) -> dict:
    """The Capture head's polled read: NO lock probe (`sweep.running` and `sweep.acquire_lock` would
    hold the flock a starting watcher needs), one read-only connection, no table-wide count (so no `matched`), `paid` and `unread` from the tried marks, the worker from the state file.
    `running` here is `worker`: the watcher's own file says a worker is reading right now."""
    named = [key for key in keys.split(",") if key]
    record = sweep._read_json(sweep.state_path())
    record = record if isinstance(record, dict) else {}
    # A watcher that died leaves its file behind, naming a worker that reads nothing.
    alive = isinstance(record.get("pid"), int) and sweep.pid_alive(record["pid"])
    worker = alive and bool(record.get("worker"))
    on, matched_keys, paid_keys, unread_keys, unhinted_keys, unadopted_keys = False, [], [], [], [], []
    aside: set = set()  # set aside with no product: in no other count
    set_aside: list = []  # every card set aside, one that keeps a product included
    held_keys: List[str] = []
    stuck_keys: List[str] = []
    games_of: dict = {}
    cards: Optional[list] = None
    try:
        conn = store_db.open_read_only(store_db.path(files.inventory_dir()))
    except FileNotFoundError:
        conn = None
    if conn is not None:
        try:
            on = store_db.match_sweep_on(conn)
            asides = sweep.aside()
            seen = sweep.tried()
            for at in range(0, len(named), 500):  # under SQLite's variable cap
                chunk = named[at : at + 500]
                marks = ",".join("?" * len(chunk))
                # SET ASIDE COMES FIRST: a card with no product whose mark still holds is in that count and in no
                # other, with or without a saved answer. One with a product is named there too, and stays matched.
                for key, capture_id, sku in conn.execute(
                    "select key, coalesce(capture_id, ''), coalesce(sku, '') from cards where state in ('captured', 'identified') "
                    f"and key in ({marks})", chunk
                ):
                    if asides.get(key) == capture_id:
                        set_aside.append(str(key))
                        if not sku:
                            aside.add(str(key))
                # MATCHED means on the card. A banked answer on a card still `captured` waits (`unadopted`).
                for key, state in conn.execute(
                    "select i.key, c.state from identifications i left join cards c on c.key = i.key "
                    f"where json_extract(i.payload, '$.engine') = ? and i.key in ({marks})",
                    (cache_mod.ENGINE_MATCHER, *chunk),
                ):
                    if key in aside:
                        continue
                    if state == "captured":
                        unadopted_keys.append(str(key))
                    else:
                        matched_keys.append(str(key))
            # Every other unidentified captured card lands in one place. Queued (the watcher's own filter): paid when
            # tried and not accepted, unread when not. A game the free reader does not serve: paid.
            # A Pokemon card with no set hint: `unhinted`.
            queued = sweep.queued_among(conn, named)
            for at in range(0, len(named), 500):
                chunk = named[at : at + 500]
                for key, capture_id, game in conn.execute(
                    "select c.key, coalesce(c.capture_id, ''), coalesce(c.game, 'pokemon') from cards c where c.state = 'captured' "
                    "and not exists (select 1 from identifications i where i.key = c.key) "
                    f"and c.key in ({','.join('?' * len(chunk))})", chunk
                ):
                    if key in aside:
                        continue
                    if key in queued:
                        if seen.get(key) == capture_id:
                            paid_keys.append(key)
                        else:
                            unread_keys.append(key)
                    elif game not in matchconst.SERVED_GAMES:
                        paid_keys.append(key)
                        games_of[key] = game
                    else:
                        unhinted_keys.append(key)
                    games_of.setdefault(key, game)
            if detail in _SHEETS:  # the sheet's one read, when it opens. The poll never sends `detail`.
                cards = _sweep_rows(
                    conn, {"paid": paid_keys, "unread": unread_keys, "matched": matched_keys, "unhinted": unhinted_keys,
                           "unadopted": unadopted_keys, "aside": set_aside}[detail],
                    detail, sweep.why() if detail == "paid" else {}, games_of,
                )
            elif paid_keys:  # the poll alone: the band's press leaves out the cards a run holds (D174)
                starting = _starting_reads()  # before the claims (`_claim_conflict` says why)
                held_keys, stuck_keys = _held_among(_claims_read_over(conn), paid_keys, starting)
        finally:
            conn.close()
    return {
        **({"cards": cards if cards is not None else []} if detail in _SHEETS else {}),
        "on": on,
        "running": worker,
        "worker": worker,
        "blocked": None if matchconst.runtime_importable() else "runtime_missing",
        # Switched on with no live watcher; and what stopped the last read, when it was not a photograph.
        "down": on and not alive,
        **({"fault": fault} if (fault := sweep.fault()) else {}),
        **({"fault_games": stopped} if (stopped := sweep.fault_games()) else {}),
        "unadopted": len(unadopted_keys),
        "aside": len(set_aside),
        "matched_here": len(matched_keys),
        "matched_keys": matched_keys,
        "paid": len(paid_keys),
        "paid_keys": paid_keys,
        "held_keys": held_keys,
        "stuck_keys": stuck_keys,
        "unread": len(unread_keys),
        "unhinted": len(unhinted_keys),
    }


def do_pipeline_match_sweep(keys: Optional[str] = None, detail: Optional[str] = None) -> dict:
    """`GET /pipeline/match/sweep` — is the background reader switched on, is its watcher alive,
    and how many cards has it matched. FREE: a meta row, a pid check and one count. With `keys`
    (the sitting's position keys, comma separated) it is the polled read: see `_sweep_poll_state`."""
    return _sweep_state() if keys is None else _sweep_poll_state(keys, detail)


def _spawn_sweep_watcher() -> Optional[int]:
    """Start a detached watcher unless one runs. It outlives this server, like a run does."""
    if sweep.running():
        return None
    try:
        child = subprocess.Popen(  # noqa: S603
            [str(BANCHI), "match", "--sweep"],
            cwd=str(REPO_ROOT),
            env=_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError as exc:
        files.log_cause("match sweep spawn", exc)
        raise PipelineRefusal(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "spawn_failed",
            f"Could not start the background reader because {files.plain_cause(exc)}. Try again, and if it repeats, restart the app on the Mac.",
        ) from None
    return child.pid


def do_pipeline_match_sweep_set(payload: dict) -> dict:
    """`PUT /pipeline/match/sweep` with `{"on": true|false}` — the Setup switch.

    It writes one `meta` row and starts the watcher when it is on. It NEVER downloads anything and
    never reads a card itself: with no model file or no index the switch reads as on and the
    watcher does nothing. Off stops the watcher at its next look, within a few seconds."""
    on = payload.get("on")
    if not isinstance(on, bool):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "on_required", "Say whether the background reader is on or off."
        )
    conn = store_db.connect(files.inventory_dir())
    try:
        store_db.set_match_sweep(conn, on)
    finally:
        conn.close()
    if on:
        _spawn_sweep_watcher()
    return _sweep_state()


def ensure_sweep() -> None:
    """Called by `server/capture_server.py:serve` and by every look of `stock_setup_loop`: a
    switched-on reader with no watcher starts again (a restart of the machine or the server, a kill, or
    `match audit` holding its lock). Silent on any failure: a reader that cannot start must never stop
    the capture server."""
    try:
        conn = store_db.open_read_only(store_db.path(files.inventory_dir()))
    except Exception:  # noqa: BLE001  a busy or damaged store must not end the setup loop, which calls this
        return
    try:
        on = store_db.match_sweep_on(conn)
    except Exception:  # noqa: BLE001
        on = False
    finally:
        conn.close()
    if on:
        try:
            _spawn_sweep_watcher()
        except Exception as exc:  # noqa: BLE001
            files.log_cause("match sweep ensure", exc)


_spawn_lock = threading.Lock()
_SETUP_BACKOFF = 1800.0  # a look that would start the same setup again waits this long


def _spawn_prepare():
    """The one door to a detached `banchi match prepare`: the press and the automatic setup both use it.
    One at a time: under a lock it writes a running record BEFORE the spawn, so a second caller in the
    window before the child's first write is refused."""
    argv = [str(BANCHI), "match", "prepare"]
    log_path = matcher.progress_path().with_name(records.MATCH_PREPARE_LOG)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with _spawn_lock:
        if _prepare_pid() is not None:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT, "prepare_already_running", "Preparing is already running. It will finish on its own."
            )
        record = {"state": "running", "phase": "model", "done": 0, "total": 0, "message": "Starting", "pid": os.getpid(), "at": time.time()}
        files.write_json(matcher.progress_path(), record)
        try:
            with records.open_append(log_path) as log:
                records.write_line(lambda line: log.write(line.encode("utf-8")), records.entry("$ " + " ".join(argv)))
                child = subprocess.Popen(  # noqa: S603
                    argv,
                    cwd=str(REPO_ROOT),
                    env=_env(),
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    start_new_session=True,  # detached: a prepare outlives this server, like a run
                )
        except OSError:
            files.write_json(matcher.progress_path(), {**record, "state": "failed", "message": "Preparing could not start."})
            raise
        # Name the child, unless it has already written its own record (done or failed included).
        if files.read_json(matcher.progress_path(), None) == record:
            files.write_json(matcher.progress_path(), {**record, "pid": child.pid})
        return child


def _auto_setup_allowed() -> bool:
    """`BANCHI_AUTO_SETUP=on` forces it. Unset, a CI or harness run never downloads, and
    only the primary checkout does, and only over its own store (a `BANCHI_HOME` elsewhere is a
    throwaway or a demo, never a place to download 372 MB into)."""
    switch = os.environ.get("BANCHI_AUTO_SETUP")
    if switch is not None:
        return switch == "on"
    return not (os.environ.get("CI") or os.environ.get("BANCHI_HARNESS")) and files.home() == ports.REPO_ROOT.resolve() and ports.is_primary_checkout(ports.REPO_ROOT)


def _ensure(stock, skip=None):
    """One look. Returns the signature of what it started setup for, or None when it started nothing.
    `skip` is a signature not to start again."""
    try:
        if not _auto_setup_allowed() or not matchconst.runtime_importable() or _prepare_pid() is not None:
            return None
        from cli import cmd_match

        stock = stock or STOCK_IMAGES
        model = matcher.model_ready()
        unread = matcher.unread_targets(stock, cmd_match._store_pairs())
        if model and not unread:
            return None
        signature = (model, tuple(unread))
        if signature == skip:
            return None
        _spawn_prepare()
        return signature
    except PipelineRefusal:
        return None
    except Exception as exc:  # noqa: BLE001
        files.log_cause("stock setup ensure", exc)
        return None


def ensure_stock_setup(*, stock=None) -> bool:
    """One look: start `match prepare` when the model file is missing or a target set is unread,
    and none runs. FREE. True when it started one. Silent on any failure."""
    return _ensure(stock) is not None


def recheck_stock_photos(*, stock=None, fetch=None, model=None) -> bool:
    """One weekly look, free: ask again the printings with no stock photo (`match.recheck_no_photo`).
    Under the same guards as `_ensure`, and never while a Prepare runs. True when it looked. Silent on failure.
    """
    # ponytail: `match.recheck_no_photo` writes the Prepare running record after its own check, with no lock;
    # a Prepare spawned in that gap is not stopped, and the cost is a repeat read.
    try:
        if not _auto_setup_allowed() or not matchconst.runtime_importable() or _prepare_pid() is not None or not matcher.model_ready():
            return False
        matcher.recheck_no_photo(stock or STOCK_IMAGES, fetch=fetch, model=model)
        return True
    except Exception as exc:  # noqa: BLE001
        files.log_cause("stock photo recheck", exc)
        return False


def stock_setup_loop(poll: float = 60.0, *, stock=None, sleep=time.sleep, max_looks: Optional[int] = None) -> None:
    """The background check `serve` runs on a daemon thread: a new set in the store gets read.
    A setup that left the same things missing (a set the catalogue cannot name, a failed
    download) is not started again for `_SETUP_BACKOFF` seconds. The partial model file is not
    resumed: `match prepare` clears it first (a bandaid; a resumable download is the cause)."""
    looks = 0
    last = None  # (signature, when)
    while max_looks is None or looks < max_looks:
        sleep(poll)
        now = time.monotonic()
        skip = last[0] if last and now - last[1] < _SETUP_BACKOFF else None
        signature = _ensure(stock, skip)
        if signature is not None:
            last = (signature, now)
        recheck_stock_photos(stock=stock)
        ensure_sweep()
        looks += 1


def do_pipeline_match_prepare(payload: dict) -> Tuple[HTTPStatus, dict]:
    """`POST /pipeline/match/prepare` — the manual Prepare refresh. It DOWNLOADS the model file
    (372 MB, once) and READS each stock photo once. It spends no money. The same work starts by
    itself (`ensure_stock_setup`); the press needs `confirm` because it can download.

    Spawns a detached `banchi match prepare` and answers at once. The screen polls
    `GET /pipeline/match`. A second press while one runs is refused, never doubled."""
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Preparing downloads a large file and reads stock photos, so it needs your confirmation.",
        )
    running = _prepare_pid()
    if running is not None:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "prepare_already_running",
            "Preparing is already running. It will finish on its own.",
        )
    if not matchconst.runtime_importable():
        files.log_cause("match prepare", ImportError("onnxruntime is not importable in this venv"))
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "runtime_missing",
            "The reader's setup on this Mac is out of date, so Prepare cannot run yet. Update the app's setup, then press Prepare again.",
        )
    try:
        child = _spawn_prepare()
    except OSError as exc:
        files.log_cause("match prepare spawn", exc)
        raise PipelineRefusal(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "spawn_failed",
            f"Could not start preparing because {files.plain_cause(exc)}. Try again, and if it repeats, restart the app on the Mac.",
        ) from None
    return HTTPStatus.ACCEPTED, {"started": True, "pid": child.pid}


def do_pipeline_submissions() -> dict:
    """`GET /pipeline/submissions` — what is claimed right now, and what it cost to know."""
    held = Store().read().submissions
    rows = _claim_rows(held)
    return {
        # One store read for both lists: `_claim_rows`' own read of the table names the rows that will not parse.
        "unreadable": held.unreadable_rows(),
        "claims": rows,
        # THE WORK, ON THE WIRE. Rows, cards locked, and how many are held by a process that
        # is gone — the three figures that say whether this guard is doing anything, published
        # rather than inferred from the fact that nothing went wrong.
        "counts": {
            "claims": len(rows),
            "keys": sum(row["cards"] for row in rows),
            "stale": len([row for row in rows if not row["holder_alive"]]),
        },
    }


def do_pipeline_submission_release(receipt: str, payload: dict) -> dict:
    """`POST /pipeline/submissions/<receipt>/release` — give up a claim, on the operator's word.

    THE NAMED WAY OUT, and the reason a row is allowed not to self-heal. `_busy_run` recovered
    from a wedge by itself because `_CHILDREN` empties on a restart; a row does not, and that
    is deliberate — see `store/submissions.py`. What replaces the automatic recovery is this:
    one press, with the receipt on it, after a free preview that says whether the holder is
    still there.

    IT SPENDS NOTHING AND IT CAN COST SOMETHING, which is why it takes a `confirm` exactly as
    the money route does. Releasing a claim whose holder is still submitting re-opens those
    cards to a second press, and that press would be the double invoice the claim existed to
    prevent. The refusal says so, and the preview says which case this is.

    A RECEIPT THAT IS NOT THERE IS A 404 AND ONE ALREADY RELEASED IS AN ORDINARY ANSWER. The
    distinction `do_review_answer`'s undo already draws: nothing there, versus already done —
    so a replayed request and a stale screen both land on the first press's answer.
    """
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Releasing a claim opens its cards to another run, and if the first is still going the cards "
            "could be bought twice. Confirm it, and check that the first run has stopped.",
        )
    if not isinstance(receipt, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", receipt or ""):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "receipt_invalid", f"{receipt!r} is not a receipt."
        )
    # Under the press lock, so a Collect cannot start between this check and the release.
    with _PRESS_LOCK, Store().write() as writable:
        claim = writable.submissions.get(receipt)
        if claim is None:
            raise PipelineRefusal(
                HTTPStatus.NOT_FOUND,
                "no_such_claim",
                f"There is no claim {receipt}. It may have been released already.",
            )
        was_live = claim.live
        cards = len(claim.keys)
        run = claim.run
        if was_live and _claim_collect(run)["collecting"]:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "claim_being_collected",
                "That send is being collected, so its cards were not unlocked. Nothing changed. Wait for collecting to end.",
            )
        writable.submissions.release(receipt, claims.BY_OPERATOR)
    return {
        "receipt": receipt,
        "run": run,
        # WHAT THE PRESS ACTUALLY DID, so the receipt on screen is a figure and not a word.
        "released": was_live,
        "cards": cards,
        "claims": _claim_rows(),
    }


def do_release_unreadable_submission(key: str, payload: dict) -> dict:
    """`POST /pipeline/submissions/unreadable/<key>/release` — free a live claim the store cannot read.

    Which cards it holds is unknown, so a release can buy a card twice and takes a `confirm`. A record whose
    process still runs is not released, as for any live holder. The row stays as a tombstone and
    `do_restore_unreadable_submission` puts it back.
    """
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Releasing this record lets the next send buy its cards again. Check that its send has stopped, "
            "then confirm it.",
        )
    with Store().write() as writable:
        writable.submissions.live(strict=False)
        row = next((r for r in writable.submissions.unreadable_rows() if r["key"] == key), None)
        if row is not None and row["holder_alive"]:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "claim_holder_alive",
                "That send is still running, so its record was not released. Nothing changed. Watch its run.",
            )
        if row is None or not writable.submissions.release_unreadable(key, claims.BY_OPERATOR):
            raise PipelineRefusal(
                HTTPStatus.NOT_FOUND,
                "no_such_unreadable_claim",
                "That record is not waiting any more. It may have been released already. Nothing changed.",
            )
    return do_pipeline_submissions()


def do_restore_unreadable_submission(key: str, payload: dict) -> dict:
    """`POST /pipeline/submissions/unreadable/<key>/restore` — the way back from the release above."""
    with Store().write() as writable:
        if not writable.submissions.restore_unreadable(key):
            raise PipelineRefusal(
                HTTPStatus.NOT_FOUND,
                "nothing_to_restore",
                "That record was not released from here, or is already back. Nothing changed.",
            )
    return do_pipeline_submissions()


# ------------------------------------------------------------------------- the preflight


def _max_edge(payload: dict) -> Optional[int]:
    """The request's `max_edge`, validated, or `None` where it names none.

    ONE VALIDATOR FOR TWO ROUTES. The preflight turns it into a flag and the crop preview
    uses the number itself, and a second range check written beside the second caller is a
    refusal that can disagree with the one the run will actually get — the preview would
    then draw a reading the identify route refuses.
    """
    max_edge = payload.get("max_edge")
    if max_edge is None:
        return None
    if not isinstance(max_edge, int) or isinstance(max_edge, bool) or not (
        256 <= max_edge <= 4096
    ):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "max_edge_invalid",
            # D32's measured frontier for this rig runs 900 to 1400.
            "Use a whole number from 256 to 4096 pixels for the longest side.",
        )
    return max_edge


def _identify_flags(payload: dict) -> List[str]:
    """The identify flags a request may set, allowlisted one at a time.

    `--force-resubmit` is deliberately NOT here. It is the one identify flag whose whole
    purpose is to pay again for an answer already bought, and D32's known cache gap means a
    re-crop cannot be distinguished from a re-run by the cache — so a screen offering it
    would be a screen offering to double an invoice for a reason the operator cannot see.
    It stays a terminal flag until the crop is part of the cache identity.
    """
    flags: List[str] = []
    if payload.get("crop"):
        flags.append("--crop")
    max_edge = _max_edge(payload)
    if max_edge is not None:
        flags += ["--max-edge", str(max_edge)]
    # EVERY PRESS READS FREE FIRST (`docs/specs/identify-engine-pick.md`, "The wire"): no engine is marqo-b.
    engine = payload.get("engine", "marqo-b")
    if engine is not None:
        if engine not in ("haiku", "marqo-b"):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "engine_invalid",
                "Pick the free read or the paid read.",
            )
        flags += ["--engine", engine]
    if payload.get("reread_matcher") is True:
        # THE PAID PRESS'S EXPLICIT CHOICE to buy again the cards the free reader answered.
        # Never sent with the free engine, where it means nothing.
        if engine == "marqo-b":
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "reread_needs_the_paid_read",
                "Reading matched cards again is a choice of the paid read, not of the free one.",
            )
        flags.append("--reread-matcher")
    retry = payload.get("retry_budget")
    if retry is not None:
        if not isinstance(retry, int) or isinstance(retry, bool) or not (0 <= retry <= 3):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "retry_budget_invalid",
                "`retry_budget` must be an integer between 0 and 3.",
            )
        flags += ["--retry-budget", str(retry)]
    return flags


def _parse_preflight(text: str) -> dict:
    """The two numbers the confirm step needs, lifted out of the preflight's own stdout.

    LIFTED RATHER THAN RECOMPUTED, which is the same rule `cmd_join`'s dry-run follows about
    reading its counts off `entries_for`. A second implementation of the cost model here
    would be a number that can disagree with the one in the log, and the operator would have
    no way to tell which had drifted. `None` where a line did not appear, so a changed
    preflight shows up as a missing figure on the screen rather than as a confident zero.
    """

    def _one(pattern, cast):
        found = pattern.search(text)
        return cast(found.group(1)) if found else None

    can_read = _CAN_READ.search(text)
    free_read = _FREE_READ.search(text)
    second_look = _SECOND_LOOK.search(text)
    return {
        "photographs": _one(_PHOTOGRAPHS, int),
        "cache_hits": _one(_CACHE_HITS, int),
        "to_send": _one(_TO_SEND, int),
        "estimate_usd": _one(_ESTIMATE, float),
        "ceiling_usd": _one(_CEILING, float),
        # The free reader's figures. `None` where the press was not the free reader's (or an
        # older preflight said nothing), so a changed preflight is a missing figure.
        "matcher_read": _one(_MATCHER_READ, int),
        "can_read": int(can_read.group(1)) if can_read else None,
        "free_read": int(free_read.group(1)) if free_read else None,
        "second_look": int(second_look.group(1)) if second_look else None,
        "second_look_measured": (second_look.group(3) == "measured") if second_look else None,
        "unread": {code: int(count) for count, code in _UNREAD_LINE.findall(text)},
    }


def _preflight(send: Send) -> dict:
    """The dry run. Free by construction — `--dry-run` returns before `runs.create`.

    ONE CHILD, AND IT USED TO BE ONE PER BOX ON A FOUR-WORKER POOL. `_preflight_leg` shelled
    `identify --dry-run` per leg, and `PREFLIGHT_WORKERS` existed because five drawers in
    series held the request open for five minutes with nothing on screen. A selection is one
    command however many drawers its cards are in, so the pool, the bound and the latency
    argument all go together — a press over the whole store is ONE `identify --dry-run` over
    2,535 photographs where a cart of five would have been five, each re-walking a drawer.

    THE CAPTURES ARE SCANNED HERE AND HANDED DOWN. The count, the claim check and the drawer
    the run would record all need the same list, and the child re-derives it for itself because
    it is a separate process — but nothing on THIS side walks the disk twice for one press.
    """
    argv = [str(BANCHI), "identify", *send.selection.flags(), "--dry-run"] + send.flags
    code, text = _run_sync(argv, PREFLIGHT_TIMEOUT_S)
    # WHAT IS HELD IS READ AFTER THE DRY RUN, which takes seconds: a read that started meanwhile must show.
    # The starting reads first, then the one store snapshot (`_claim_conflict` says why).
    starting = _starting_reads()
    snapshot = Store().read()  # the one store read of this request: the selection, the scope and the claims share it
    captures, scanned = _resolved(send.selection, snapshot)
    if not captures:
        try:
            selection_mod.refuse_empty(
                send.selection, scanned, files.home(), snapshot.inventory, run_keys=_run_keys, run_photos=_run_photos
            )
        except selection_mod.SelectionError as exc:
            raise PipelineRefusal(HTTPStatus.NOT_FOUND, exc.code, str(exc)) from None
    return {
        "ok": code == 0,
        "exit_code": code,
        "selection": send.selection.describe(),
        # THE CARDS THIS QUOTE IS FOR, BY NAME. The press sends this list as `keys`, so a card
        # photographed after the quote is not bought with no figure for it.
        "keys": list(dict.fromkeys(_send_keys(captures))),
        "sentence": send.selection.sentence(snapshot.inventory),
        "scope": _scope_for_send(captures, snapshot),
        "capture_dirs": [str(root) for root in send.selection.roots(files.home())],
        "console": text,
        # THE SAME COURTESY THE BOX CHECK USED TO BE, IN THE ONE VOCABULARY THAT HAS AN ANSWER
        # FOR EVERY PRESS (D174). Null where nothing is claimed, so a screen branching on it
        # reads exactly as it did when `busy_run` sat beside it.
        "claimed": _claim_conflict(captures, snapshot, starting, UNCOSTED_CLAIM_SENTENCE),
        "total": _total(text, captures),
    }


def _scope_for_send(captures: Sequence["sidecar.Capture"], snapshot=None) -> Optional[dict]:
    """Which drawer this press would record, by `pipeline/selection.py`'s one derivation.

    THROUGH THE SHARED FUNCTION AND NOT A COPY OF IT. This block is what `_run_box`,
    `_run_box_id`, `refuse_reallocated` (D36) and `_summary`'s drawer label (D56) all read, and
    it was derived twice — here and in `cli/cmd_identify.py:_scope_for` — with a comment in each
    pointing at the other. The preflight reports the id the run WOULD record for the same reason
    it always did: a preview that showed a different scope from the press would be a preview of
    a different run.
    """
    try:
        inventory = (Store().read() if snapshot is None else snapshot).inventory
    except Exception:  # noqa: BLE001 — an identity is never worth an unquoted press
        inventory = None
    return selection_mod.scope_block(captures, home=files.home(), inventory=inventory)


def _total(console: str, captures: Sequence["sidecar.Capture"]) -> dict:
    """What this press costs, and how many cards it is over. LIFTED HERE, NEVER ON THE SCREEN.

    THE NUMBER THE CONFIRM IS GATED ON IS THE SERVER'S. `app/src/server.ts` records that the
    app is forbidden from computing rules the pipeline owns, and this is the sharpest case of
    it: the total on screen is the total the operator is agreeing to spend, and arithmetic in
    TypeScript would be a second implementation of the cost model that can disagree with the
    console printed directly below it.

    A MISSING FIGURE ANSWERS `None` RATHER THAN ZERO, which is the half of this function that
    survived the cart intact. `_parse_preflight` answers `None` where a line did not appear,
    precisely so a changed preflight shows up as a missing figure rather than as a confident
    zero — and the screen draws a blank for it rather than `$0.00`.

    `cards` REPLACES `boxes`, AND THAT IS THE ONE NOUN D33 CHANGES. That entry's rule is that
    the total is *"the number the operator agrees to spend"*, and boxes are not what is being
    bought — a press over 2,535 cards in five drawers reported `5`, which is the least useful
    true number available about it. It is the count of the SELECTION and not of the send list:
    `to_send` beside it is what will be paid for, and the two differing is the cache doing its
    job. Measured on the operator's store 2026-09-12: a press over everything is 2,535 cards and
    0 to send, because all 2,535 are cache hits.
    """
    figures = _parse_preflight(console)
    return {
        **figures,
        # Rounded to cents where the console printed a figure at all, and left exactly as
        # printed otherwise.
        "estimate_usd": (
            None if figures["estimate_usd"] is None else round(figures["estimate_usd"], 2)
        ),
        "ceiling_usd": None if figures["ceiling_usd"] is None else round(figures["ceiling_usd"], 2),
        "cards": len(captures),
    }


def do_pipeline_preflight(payload: dict) -> dict:
    """`POST /pipeline/preflight` — what a send would cost. FREE, and creates no run.

    `identify --dry-run` returns before `runs.create`, so this leaves nothing on disk at all —
    and as of this entry that is true of the ROUTE as well as of the command. `_resolve_scope`
    built a directory of symlinks per ticked selection before the command was even started, so
    a preflight that spent nothing still wrote to disk and still needed sweeping: 264 such
    directories on the operator's checkout, every one named `-1-` because every one was the crop
    preview stepping a single card.

    THE ANSWER IS ONE QUOTE, WHERE IT USED TO BE A LIST OF ONE OR MORE. D180's rule was that the
    shape must not change with the request, and that is exactly why a cart's response was always
    a list; with one selection per press there is one thing being quoted, and a one-element list
    would be the cart's ghost. The raw stdout is returned beside the figures and the screen shows
    it verbatim: `docs/DESIGN.md`'s copy rule makes the owner's screens the place the pipeline's
    own words are shown rather than paraphrased, and the preflight is the densest thing it says.

    THERE IS NO SPEND CEILING HERE AND THERE IS NOT GOING TO BE ONE. The owner's ruling,
    2026-09-12: *"Give me settings if I can have them, but if I want to run everything, then I
    get to run everything."* So what this route owes the screen is the FIGURE and the COUNT,
    honestly, and the screen owes the operator a confirm that is loud in proportion — a refusal
    at some number would be this route deciding how much of their own store the operator may
    read.
    """
    return _preflight(_resolve_send(payload))


def do_pipeline_waiting(payload: dict) -> dict:
    """`POST /pipeline/waiting` — the cards a spend over this selection would buy. FREE.

    THE ANSWER REVIEW'S IDENTIFY STRIP COUNTS, PRICES AND SPENDS (D291). A card state is not
    what the spend counts: the spend counts PHOTOGRAPHS, and a card a live run has already
    claimed is refused at the press (D174). So this answers the one list both halves read —
    every photographed card the selection names, minus the ones a live claim holds — and the
    screen then sends exactly that list as a `keys` selection (D180). A capture in another tab
    after this answer cannot grow the spend, because the spend names its cards.

    `held`, there only when a claim or a starting read holds one of the selection's cards, names those
    cards. They are never in `keys`, since the spend route refuses them. The Review band asks about them
    too, so it can say that they wait.

    CHEAP ON PURPOSE, AND NOT THE PREFLIGHT. This is `_selection_captures` (the sidecars the
    selection needs, and the store where a term needs it) and `_send_keys`, the same two reads
    the spend route makes before it spawns. It decodes no photograph, spawns nothing and
    writes nothing.
    """
    send = _resolve_send(payload)
    starting = _starting_reads()  # before the store read (`_claim_conflict` says why)
    snapshot = Store().read()  # the one store read of this request: the selection and the claims share it
    try:
        keys = _send_keys(_selection_captures(send.selection, snapshot))
    except PipelineRefusal as exc:
        # A selection that names no photograph is an empty answer here, not a refusal: nothing
        # is waiting. Every other refusal (a malformed term, a store that will not open) stands.
        if exc.status != HTTPStatus.NOT_FOUND:
            raise
        keys = []
    try:
        live = snapshot.submissions.live()
    except files.UnreadableClaim as exc:  # an unreadable claim is not "no claims"
        sentence = _unreadable_claim_sentence(exc, UNCOUNTED_CLAIM_SENTENCE)
        raise PipelineRefusal(HTTPStatus.CONFLICT, "claim_unreadable", sentence) from None
    held = set(_held_among(live, keys, starting)[0])
    free = sorted(key for key in set(keys) if key not in held)
    return {"keys": free, "claimed": len(set(keys)) - len(free), **({"held": sorted(held)} if held else {})}


# ------------------------------------------------------------------- the crop preview

# The band is JPEG at this quality. High, because the whole point of the strip is whether
# the digits survive the reading — compression artefacts of our own invention would be a
# preview lying in the one direction that matters.
BAND_QUALITY = 92

# WHICH BAND THE PREVIEW DRAWS, when the card's game claims one. `geometry/crop.py` owns
# where a band IS and `pipeline/games.py` owns which bands a game CLAIMS; this names the one
# the preview is about, and asks the registry per card whether that card's game claims it.
PREVIEW_BAND = "number"


def _band_rect(sent_size, prepared, det, rect, band_fractions):
    """Where the collector number is IN THE BYTES THAT WILL BE SENT, as a rectangle.

    A rectangle rather than a cut-out image, because the screen already has those bytes: it
    draws the sent image in the frame and paints this region of the same file at 1:1
    underneath. One image over the wire, two views of it, and the second cannot drift from
    the first because there is no second file to drift.

    Located off `card_rect` — the corrected, UNPADDED card — because the band is a fraction
    of the cardboard, not of the cut. Measuring it off the padded rectangle would put the
    strip a few percent low on every card, which is exactly the error the pad correction
    exists to undo.
    """
    from identify import images as identify_images

    sent_w, sent_h = sent_size
    card = identify_images.card_rect(prepared.original_size, det)
    if rect is not None:
        origin_x, origin_y = float(rect[0]), float(rect[1])
        source_w, source_h = float(rect[2] - rect[0]), float(rect[3] - rect[1])
    else:
        origin_x = origin_y = 0.0
        source_w, source_h = (float(v) for v in prepared.original_size)
    if source_w <= 0 or source_h <= 0:
        return None

    scale_x, scale_y = sent_w / source_w, sent_h / source_h
    left = (card[0] - origin_x) * scale_x
    top = (card[1] - origin_y) * scale_y
    right = (card[2] - origin_x) * scale_x
    bottom = (card[3] - origin_y) * scale_y

    frac_l, frac_t, frac_r, frac_b = band_fractions
    width, height = right - left, bottom - top
    cut = (
        max(0, int(round(left + width * frac_l))),
        max(0, int(round(top + height * frac_t))),
        min(sent_w, int(round(left + width * frac_r))),
        min(sent_h, int(round(top + height * frac_b))),
    )
    if cut[2] - cut[0] < 2 or cut[3] - cut[1] < 2:
        # The card is off the edge of its own frame, which is a real thing a bad capture
        # does. No band rather than a sliver — a two-pixel strip drawn as evidence would
        # read as a detector fault when it is a photograph fault.
        return None
    return cut


def do_pipeline_crop_preview(payload: dict) -> dict:
    """`POST /pipeline/crop-preview` — what this reading sends, cropped by the preview's own finder. FREE, writes nothing.

    THE CUT IS A RUN'S: `identify.images.prepare_located` (D125).

    D32's amendment gave the crop three named pairs and a sentence each, because the owner
    could not tell from the controls what the crop did: *"walk me through how im supposed to
    understand crop with just this dialog box"*. The sentences are true and they are still
    prose about pixels. This is the same answer in the medium the decision is actually about.

    TWO ANSWERS, BECAUSE THE PAIR HAS TWO AXES AND ONE PICTURE CANNOT SHOW BOTH:

      - `rect` is where the crop cuts, in the ORIGINAL frame's pixels, so the screen can draw
        it over the photograph it already has. It answers *is the identifier inside the
        bytes* — box 2's failure, 38 numbers cut clean off — and a picture of the crop alone
        could never answer it, because what was cut is not in the crop.
      - `band` is the collector-number strip AS SENT, at the resolution this reading
        delivers. It answers *will the digits survive*, and it is the only half that moves
        when `max_edge` moves: the rectangle is identical at 1200 and at 900, so a preview
        that drew only the rectangle would leave two of the three readings looking the same.

    ONE CARD PER CALL, WALKED BY `offset` (the owner, 2026-08-29). It answered three evenly
    spaced cards for a few hours, on the argument that cards move on the tray so the front of
    a box does not stand for it — D32 measured card area at 39-81% across box 2. That
    argument is sound about SAMPLING and it lost to a plainer fact: three cards abreast in a
    panel are three small pictures, and the operator could not see the thing they were being
    shown. One card at the size of the column, and the spread is reached by walking rather
    than by being sampled for.

    THE BAND IS THE REGISTRY'S TO GRANT, PER CARD, AND THIS IS A DEFECT THIS ROUTE SHIPPED
    WITH. It cut `geometry/crop.py`'s number band over every game, and `pipeline/games.py`
    refuses that in writing for exactly this case: *"the bands are fractions measured on a
    Pokemon card. Nothing has measured where a Riftbound card puts its title or its number,
    and a band claimed without that measurement is cut over the wrong pixels."* Box 1 is
    Riftbound, and the strip drew its rules text as though it were a collector number. A game
    whose `crop_bands` does not claim the band gets NO band and a sentence saying why —
    the same refusal `crop_regions` makes, reached through the same registry field.

    IT CREATES NOTHING AND SPENDS NOTHING. No run directory, no store write, no model call. It
    is a read, and it sits in this module rather than beside `GET /photo` because everything it
    knows — the crop, the max edge, the selection — is this module's vocabulary.

    AND IT NO LONGER WRITES A SYMLINK DIRECTORY TO DO IT, which is where that sentence was
    quietly false. Every one of the 264 scope directories on the operator's checkout was built
    by THIS route: each is named `box<n>-1-<stamp>`, a selection of exactly one card, which is
    what stepping the preview does. A free read that had to write to disk and then be swept was
    the clearest sign the directory was standing in for a vocabulary that did not exist.
    """
    selection = _resolve_selection(payload)
    crop = bool(payload.get("crop"))
    offset = payload.get("offset", 0)
    if not isinstance(offset, int) or isinstance(offset, bool) or offset < 0:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "offset_invalid",
            "`offset` must be a non-negative integer — it walks the preview, nothing else.",
        )

    try:
        from geometry.crop import BAND_PROFILES
        from identify import images as identify_images
        from pipeline import games
        from PIL import Image  # noqa: F401 — probes Pillow's presence, same as the four imports above it
    except ImportError as exc:
        # NAMED RATHER THAN FATAL, and the import is in here rather than at module scope for
        # exactly this reason: `server/capture_server.py` has never needed Pillow, and a
        # top-level import would turn a missing dependency into a server that will not boot
        # over a preview nobody had asked for yet.
        files.log_cause('crop preview', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "imaging_unavailable",
            f"The crop preview needs the {getattr(exc, 'name', None) or 'image'} library, which is not installed for this copy of the app. Set the app up again on the Mac.",
        ) from exc

    captures = [c for c in _selection_captures(selection) if c.has_position]
    total = len(captures)
    if total == 0:
        inventory = _naming_inventory(selection)
        said = selection_mod.state_empty(selection, inventory, run_keys=_run_keys, run_photos=_run_photos) or (
            f"{selection.sentence(inventory)} names no photograph carrying a position"
        )
        raise PipelineRefusal(HTTPStatus.NOT_FOUND, "selection_is_empty", f"Nothing to preview: {said}.")

    # WRAPS RATHER THAN CLAMPS. The stepper is held down as often as it is tapped, and a
    # clamp at the end of a 543-card box leaves the operator pressing a key that does
    # nothing; wrapping means the walk always moves.
    at = offset % total
    capture = captures[at]

    max_edge = _max_edge(payload) or identify_images.MAX_EDGE
    try:
        # The cut a run makes: one shared home, `identify.images.prepare_located` (D125).
        detected, prepared = identify_images.prepare_located(
            capture.photo, max_edge=max_edge, crop=crop, find=True
        )
    except identify_images.ImageError as exc:
        return {
            "selection": selection.describe(),
            "capture_dirs": [str(root) for root in selection.roots(files.home())],
            "crop": crop,
            "max_edge": max_edge,
            "total": total,
            "offset": at,
            "sample": {"box": capture.box, "index": capture.index, "unreadable": str(exc)},
        }

    # THE CUT THIS PREVIEW MAKES, WHICH IS NOT ALWAYS THE ONE THE FINDER PROPOSED, and is the
    # cut a run makes (D125).
    # `prepare` applies `images.crop_refusal` and can decline a box that came back looking
    # fine: a rectangle inside the card, which sends the collector number outside the bytes.
    # Reading the refusal off `prepared` rather than re-running the guard is the same rule
    # `_parse_preflight` follows and the same one `crop_rect` exists for: the preview draws
    # what it made, never a second opinion about it.
    crop_refused = prepared.crop_refused
    rect = (
        identify_images.crop_rect(prepared.original_size, detected)
        if crop and detected is not None and crop_refused is None
        else None
    )

    # THE PICTURE IS THE PAYLOAD, NOT THE FILE ON DISK (the owner, 2026-08-29: *"the crop
    # preview should also show the depixelation reflected as you change the options"*). The
    # frame used to draw `GET /photo`, which is the same bytes at every reading — so the one
    # thing the operator was changing was the one thing the picture could not show. Sending
    # the prepared bytes costs 235-441KB on a localhost socket, debounced, for one card.
    sent_image = "data:image/jpeg;base64," + base64.b64encode(prepared.data).decode("ascii")

    # THE REGISTRY DECIDES WHETHER THERE IS A BAND AT ALL, per card, off the card's own game.
    # `game_or_default` rather than the raw claim: D21 puts the backfill at the read, and a
    # sidecar written before that field existed is a Pokemon card.
    game = capture.game_or_default
    try:
        claims = games.get(game)["crop_bands"]
    except Exception:
        # An unregistered game is refused by the run itself, by name. Here it simply means no
        # band — guessing one would be the defect this block exists to fix.
        claims = ()
    band_rect = band_absent = None
    if PREVIEW_BAND not in claims:
        band_absent = (
            f"`{game}` claims no {PREVIEW_BAND} band, so nothing points itself at the "
            f"identifier on this game's cards — `geometry/crop.py`'s bands are fractions "
            f"measured on a Pokemon card. Point at the card above to read any part of it."
        )
    elif detected is not None:
        band_rect = _band_rect(
            prepared.sent_size, prepared, detected, rect, BAND_PROFILES[PREVIEW_BAND]
        )

    return {
        "selection": selection.describe(),
        "capture_dirs": [str(root) for root in selection.roots(files.home())],
        "crop": crop,
        "max_edge": max_edge,
        "total": total,
        "offset": at,
        "sample": {
            "box": capture.box,
            "index": capture.index,
            "game": game,
            "frame": list(prepared.original_size),
            "sent": list(prepared.sent_size),
            "rect": list(rect) if rect is not None else None,
            # `rect: null` because the crop is OFF and `rect: null` because detection REFUSED
            # are opposite facts to an operator — one is the setting they chose, the other is
            # a card going at whole-frame cost when they asked for a crop. This is the only
            # field that tells them apart.
            "method": detected.method if detected is not None else None,
            # WHY THE CARD WAS FOUND AND STILL NOT CROPPED TO. A third fact, and it is not
            # either of the two above: `method` says a card was located, `rect: null` says
            # nothing was cut, and only this says the box was refused and what was wrong with
            # it. Without it the preview would draw a whole frame over a found card and give
            # the operator no way to tell that from the crop simply being switched off.
            "crop_refused": crop_refused,
            # THE SENT BYTES THEMSELVES. The frame draws these rather than the stored
            # photograph, so the picture changes when the reading does — and the 1:1 view
            # below is a region of this same file, which is why the two can never disagree.
            "sent_image": sent_image,
            # Where the collector number is INSIDE `sent_image`, for the default 1:1 aim.
            # Null where the registry claims no band; the pointer still reaches every pixel.
            "band_rect": list(band_rect) if band_rect is not None else None,
            "band_px": (
                [band_rect[2] - band_rect[0], band_rect[3] - band_rect[1]]
                if band_rect is not None
                else None
            ),
            "band_absent": band_absent,
        },
    }


# --------------------------------------------------------------------- the one that spends


def _spawn(send: Send, captures) -> dict:
    """Create the run directory and start the detached child. Costs money. ONE child.

    IT USED TO BE CALLED ONCE PER BOX IN A LOOP, and the loop is what `D180`'s cart was: one
    detached child per drawer, each its own run, each its own reading. What replaces it is one
    child over one selection — so a pile spanning three drawers is one run and one invoice
    instead of three presses, and a press over the store is one process instead of five.
    """
    run = run_files.create(send.label)
    roots = send.selection.roots(files.home())
    # Written HERE and not left to the child, because `_run_box` reads it: a run whose manifest
    # names no scope until the child's first flush is a run the claim panel and the drawer label
    # cannot see during exactly the window a double-click happens in. The child re-derives it
    # from what it actually read, through the same `selection.scope_block`, and overwrites this.
    run.set(
        # ONE ROOT OR NONE, NEVER A JOINED STRING. `Run.capture_dir` is typed `Optional[Path]`
        # and every reader of it treats absence as "this run does not say" — which is the honest
        # answer for a selection naming several roots, where the full list is in `selection`
        # below. It was the input to `_run_box`'s deleted path arm and has no Python reader now.
        capture_dir=str(roots[0]) if len(roots) == 1 else None,
        scope=_scope_for_send(captures),
        selection=send.selection.describe(),
        pressed=_send_keys(captures),
        flags_from_app=send.flags,
    )

    argv = (
        [str(BANCHI), "identify", *send.selection.flags(), "--run-dir", str(run.directory)]
        + send.flags
    )
    try:
        child = _start_child(run.directory, argv)
    except OSError as exc:
        files.log_cause('identify spawn', exc)
        why = f"The read could not be started because {files.plain_cause(exc)}."
        run.set(started_by="app", failed_reason=why, failed_sentence=f"{why} Press Identify Again.")
        raise PipelineRefusal(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "spawn_failed",
            f"Could not start the identify run for {send.selection.sentence(_naming_inventory(send.selection))} because {files.plain_cause(exc)}. Try again, and if it repeats, restart the app on the Mac.",
        ) from None
    # WRITTEN ONCE THE CHILD IS HELD: an app run with no child and no batch reads as failed.
    run.set(started_by="app")
    return {
        "run": run.directory.name,
        "path": str(run.directory),
        "pid": child.pid,
        "selection": send.selection.describe(),
        "scope": _scope_for_send(captures),
        "cards": len(captures),
        "argv": argv,
    }


def _start_child(run_dir: Path, argv: List[str]) -> subprocess.Popen:
    """Start one detached child of this run, and hold its handle and its marker. Raises `OSError`."""
    console = run_dir / CONSOLE
    with records.open_append(console) as log:
        log.write(f"$ {' '.join(argv)}\n".encode("utf-8"))
        child = subprocess.Popen(  # noqa: S603
            argv,
            cwd=str(REPO_ROOT),
            env=_env(),
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            # DETACHED, and this is the whole reason a run survives a restart of this
            # server: a child in the server's own process group dies with it, and a
            # Batch job killed halfway is paid for and not collected.
            start_new_session=True,
        )
    # THE HANDLE FIRST, THE MARKER SECOND. `_live_pid` reads the handle for a run this server
    # owns, so a poll landing between the two still reads the run as live; the reverse order
    # leaves a window in which the marker names a pid the table has never heard of and the run
    # reads as somebody else's orphan.
    #
    # THE MARKER IS WRITTEN HERE AND REMOVED BY THE CHILD WHEN IT ENDS (`cmd_identify.run`). It is
    # the only thing about this child that survives this process — a restart, a `make up`
    # reload, a crash — so a person reading a run directory and `_live_pid`'s orphan arm have
    # it to go on while the child lives. `_live_pid` still only ever READS it: it is the
    # 4s-polled path, and cases 1 and 2 never open it. A child that exits before this line
    # runs leaves a marker naming a dead pid, which `_live_pid`'s signal-0 probe reads honestly.
    _remember_child(run_dir, child)
    (run_dir / PID_FILE).write_text(f"{child.pid}\n")
    return child


# One press at a time between the check that no read holds these cards and the child that does.
_PRESS_LOCK = threading.Lock()


def do_run_collect(name: str, payload: dict) -> Tuple[HTTPStatus, dict]:
    """`POST /pipeline/runs/<name>/collect` — save the answers of a run whose batch was sent and never
    collected. One child, `identify --run-dir` with no cards: it sends nothing and spends nothing."""
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "confirm_required", "Collecting needs your confirmation. It sends nothing new."
        )
    directory = _open_run(name)
    with _PRESS_LOCK:
        manifest = _manifest(directory)
        if _live_pid(directory) is not None:
            raise PipelineRefusal(HTTPStatus.CONFLICT, "run_still_running", "This run is still going. Watch it here.")
        if _read_elsewhere(directory.name):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "run_still_running",
                "A read started on the Mac itself is still going on this run. Collect when it ends.",
            )
        # PAST THE KEEPING TIME WITH NO ANSWER SAVED, there is nothing to fetch and nothing to finish with.
        if (
            _cut_off(manifest) and run_files.names_cards(manifest) and run_files.answers_expired(manifest)
            and not manifest.get("written")
        ):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "answers_expired",
                f"These cards were sent more than {run_files.ANSWERS_KEPT_DAYS} days ago, and the answers are no longer kept.",
            )
        if not _collectable(manifest, directory.name):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "nothing_to_collect",
                "This run has no sent cards a collect can save now. Reload the page.",
            )
        argv = [str(BANCHI), "identify", "--run-dir", str(directory)]
        try:
            child = _start_child(directory, argv)
        except OSError as exc:
            files.log_cause('identify collect spawn', exc)
            raise PipelineRefusal(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "spawn_failed",
                f"Could not start collecting because {files.plain_cause(exc)}. Try again, and if it repeats, restart the app on the Mac.",
            ) from None
        run_files.open_run(directory).set(collect_started=clock.now_iso())
    started = {
        "run": directory.name,
        "path": str(directory),
        "pid": child.pid,
        "selection": manifest.get("selection"),
        "scope": manifest.get("scope"),
        "cards": len(manifest.get("submitted") or []),
        "argv": argv,
    }
    return HTTPStatus.ACCEPTED, {"started": [started], "failed": []}


def do_pipeline_identify(payload: dict) -> Tuple[HTTPStatus, dict]:
    """`POST /pipeline/identify` — THE ROUTE THAT SPENDS MONEY. Spawns, does not wait.

    Answers as soon as the child is running, with the run's name. Everything after that is READ
    FROM THE RUN DIRECTORY by `do_pipeline_run`, which is what lets a run outlive the server
    that started it: this process keeps no answer about a run.

    It does keep a HANDLE on the child it spawned (`_CHILDREN`), and that is not the same thing
    — it is a fact about this process, not about the run, and its absence means "ask the files"
    rather than "not running". Without one, nothing ever reaped a detached child and a finished
    run read as still identifying.

    IT IS STILL EXACTLY ONE ROUTE THAT SPENDS (D33), AND IT IS NOW ONE CHILD PER PRESS. The
    cart's argument for landing here rather than beside it still holds and is now easier to
    keep: this file's whole claim is that the money is behind one door with one `confirm` and
    one refusal path, and there is one selection, one total and one run behind that door.

    WHAT WENT WITH THE CART IS THE PARTIAL SEND. `_resolve_legs` validated every leg before any
    was acted on precisely because `Popen` could fail on the fourth after three had started —
    an invoice for three drawers reported as one failure — so the response carried `started` and
    `failed` side by side and the screen drew both. One child cannot half-start: it spawns or it
    refuses, and `failed` is `[]` on every success and unreachable on every refusal. Both keys
    stay on the wire because the screen's partial-send notice is one `length` check and a shape
    that changed under it would be a reader asking which response it got.

    THE BOX GUARD IS GONE AND THE CARD GUARD IS WHAT IS LEFT. `_busy_run` refused a second
    press over a drawer a live run was reading; it took a box number, and there is no longer a
    box number on this route to give it. Its replacement is D174's claim, which was built for
    exactly this and which that entry says must be exercised before the guard it replaces comes
    out — `_claim_conflict` here at the press, `claim_or_refuse` in the transaction that decides
    what is being bought.
    """
    if payload.get("confirm") is not True:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "This step spends money, so it needs your confirmation. Check the card count and estimate first.",
        )
    send = _resolve_send(payload)
    captures, scanned = _resolved(send.selection)
    if not captures:
        try:
            selection_mod.refuse_empty(
                send.selection, scanned, files.home(), _naming_inventory(send.selection),
                run_keys=_run_keys, run_photos=_run_photos,
            )
        except selection_mod.SelectionError as exc:
            raise PipelineRefusal(HTTPStatus.NOT_FOUND, exc.code, str(exc)) from None
    # THE CARD-LEVEL REFUSAL, BEFORE THE CHILD STARTS (D174). IT IS NOT THE BINDING GUARD AND
    # MUST NOT BE READ AS ONE. `store/submissions.py`'s claim, written by the command inside the
    # transaction that recomputes what is being bought, is the only refusal that is atomic
    # against another press; this one can be beaten by a press landing between the read and the
    # spawn, and its job is to answer the ordinary double-click AT THE PRESS with a sentence
    # instead of with a dead run on the screen.
    with _PRESS_LOCK:
        conflict = _claim_conflict(captures)
        if conflict is not None:
            # A claim names its unlock, on the condition that its holder is gone. A send being collected does not,
            # since its release is refused, and a starting read holds no claim to unlock.
            collected = [run for run in conflict["runs"] if _claim_collect(run)["collecting"]]
            way = ""
            if len(conflict["receipts"]) > len(collected):
                way = ", or unlock its cards on this screen if its holder is gone"
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "cards_already_claimed",
                conflict["sentence"]
                + ". Two live batches over one card is two invoices for one answer. Watch that "
                f"run{way}. Nothing in this send was started.",
            )
        return HTTPStatus.ACCEPTED, {"started": [_spawn(send, captures)], "failed": []}


# --------------------------------------------------------------------------- reading runs


def _open_run(name: str) -> Path:
    """A run directory by name. The name is validated as a NAME, never joined blind.

    `runs.create` builds `<date>-<slug>-<nn>` and nothing else ever should, so anything with
    a separator or a dot-dot in it is not a run name and is refused before it touches the
    filesystem — the same posture `_DOWNLOADABLE` takes for artefacts one level down.
    """
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name or ""):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "run_name_invalid", f"{name!r} is not a run name."
        )
    directory = files.runs_dir() / name
    if not directory.is_dir() or not (directory / run_files.MANIFEST).is_file():
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_run",
            f"There is no run called {name}. Pick one from the list of runs.",
        )
    return directory


# A RUN'S MANIFEST, PARSED ONCE PER VERSION OF THE FILE (`files.FileMemo`, ~9 KB a run). Every route that
# names a run reads it, and the worklist reads each joined run's twice over. THE DICT IS SHARED: a caller
# reads it and never writes into it.
_MANIFESTS = files.FileMemo()


def _manifest(directory: Path) -> dict:
    try:
        return _MANIFESTS.get(
            directory / run_files.MANIFEST, lambda path: run_files.without_source_sends(json.loads(path.read_text()))
        )
    except (OSError, ValueError):
        return {}


# A RUN'S `pricing.json`, PARSED ONCE PER VERSION OF THE FILE. The whole parsed table is held: ~10 MB for
# the 45 tables on the owner's machine, against ~13 ms of parsing a call. A route edits what it serves
# (labels, `snap_at`, re-addressed positions), so `_read_pricing` hands out a copy of the levels they edit
# and never the held document. `deepcopy` was measured at twice the parse; this copy at a twentieth.
_PRICING_TABLES = files.FileMemo()


def _read_pricing(table: Path) -> dict:
    """A run's `pricing.json` as a document its caller may edit. Raises what `json.loads` of the file
    raised before: `OSError` for a file that is not there, `ValueError` for one that will not parse.

    COPIED: the top dict, the `skus` list, each entry and each entry's `positions` list and position.
    NOT COPIED: everything deeper (`row`, `snap`, `presets` and the rest), which no route edits
    in place; `_floor_presets` gives an entry a new `presets`.
    `_follow_positions`, `_relabel_positions` and the loops that draw a table are the editors; a new
    one that edits deeper copies there first."""
    held = _PRICING_TABLES.get(table, lambda path: json.loads(path.read_text("utf-8")))
    if not isinstance(held, dict):
        return held
    out = dict(held)
    skus = held.get("skus")
    if isinstance(skus, list):
        out["skus"] = [_own_entry(entry) for entry in skus]
    return out


def _unanswered(cards: dict) -> FrozenSet[str]:
    """The places of a run's records that hold no answer."""
    return frozenset(key for key, record in cards.items() if not record.get("identification"))


# HOW MANY CARDS EACH RUN ANSWERED, AND WHICH OF THEM HOLD NO ANSWER, read once per version of its
# `identifications.json`: the file can be megabytes and the run list is polled.
_ANSWERED_COUNTS = files.FileMemo()


def _answered_count(directory: Path) -> Optional[Tuple[int, Tuple[str, ...]]]:
    """`(answered, unanswered)`: how many cards `--run <name>` selects from this run's own answers
    (`Run.answered_keys`), a card that failed before the join included, and the places of those saved with no
    answer. None where the run has no answers file it can read."""

    def read(path: Path) -> Tuple[int, Tuple[str, ...]]:
        cards = json.loads(path.read_text("utf-8")).get("cards") or {}
        return len(cards), tuple(sorted(_unanswered(cards), key=claims.by_position))

    try:
        return _ANSWERED_COUNTS.get(directory / run_files.IDENTIFICATIONS, read)
    except (OSError, ValueError, AttributeError, TypeError):
        return None


# WHICH OF A RUN'S CARDS TOOK A SAVED ANSWER, read once per version of its `identifications.json`.
_SAVED_KEYS = files.FileMemo()


def _saved_keys(directory: Path) -> Optional[FrozenSet[str]]:
    """The places of this run's records that took a saved answer. None where the run has no answers file it
    can read."""

    def read(path: Path) -> FrozenSet[str]:
        cards = json.loads(path.read_text("utf-8")).get("cards") or {}
        return frozenset(key for key, record in cards.items() if record.get("cached"))

    try:
        return _SAVED_KEYS.get(directory / run_files.IDENTIFICATIONS, read)
    except (OSError, ValueError, AttributeError, TypeError):
        return None


def _already_answered(directory: Path, manifest: dict) -> Optional[int]:
    """How many of this run's cards it did not send, because their answers were saved before it: by its
    answers file, else by what its send recorded, as a press writes that file only when it ends and a
    refused send writes none. None where the run has no record of what it sent, or neither of those.

    A resume takes its own cards' saved answers too, so a card the run sent is not counted."""
    sent = manifest.get("submitted")
    if not isinstance(sent, list):
        return None
    saved = _saved_keys(directory)
    if saved is None and isinstance(manifest.get("already_answered"), dict):
        saved = frozenset(manifest["already_answered"])
    return None if saved is None else len(saved.difference(sent))


def _own_entry(entry):
    if not isinstance(entry, dict):
        return entry
    mine = dict(entry)
    places = entry.get("positions")
    if isinstance(places, list):
        mine["positions"] = [dict(at) if isinstance(at, dict) else at for at in places]
    return mine


def _artifacts(directory: Path) -> List[dict]:
    """Every file in the run a screen may offer for download, newest-relevant first.

    Listed off the DIRECTORY rather than off a table of names this file knows, because
    `runs.import_listed_name` makes the import filenames per-game and a hard-coded list here
    would silently stop offering the file for every game added after it was written.
    """
    out: List[dict] = []
    for entry in sorted(directory.iterdir()):
        if not entry.is_file() or not _DOWNLOADABLE.match(entry.name):
            continue
        stat = entry.stat()
        out.append(
            {
                "name": entry.name,
                "bytes": stat.st_size,
                "modified": int(stat.st_mtime),
                # `import` AND NOT `import-`, WHICH WAS WRONG FROM THE DAY THE MERGED FILE
                # WAS ADDED. `cli/runs.py:IMPORT_MERGED` is `import.csv` with no hyphen, so
                # the one file `emit` now writes by default was listed as an ordinary
                # artefact and the run panel's import affordance never appeared over it.
                "is_import": entry.name.startswith("import") and entry.suffix == ".csv",
            }
        )
    return out


def _console_tail(directory: Path, limit: int = 20000) -> str:
    """The last of the child's console. Bounded, because a 544-card run writes a lot of it.

    Read from the end rather than the start: the interesting part of a long-running command
    is always what it said most recently, and a head-truncated log would show the preflight
    forever while the batch it describes finished.
    """
    path = directory / CONSOLE
    try:
        size = path.stat().st_size
        with open(path, "rb") as handle:
            if size > limit:
                handle.seek(size - limit)
            blob = handle.read()
    except OSError:
        return ""
    text = blob.decode("utf-8", "replace")
    return text.split("\n", 1)[-1] if size > limit and "\n" in text else text


def _phase(manifest: dict, live: bool) -> str:
    """Which of the four steps this run is waiting for. What the screen puts on the row.

    Derived from the run directory every time rather than stored, for `cli/runs.py`'s stated
    reason: a run is an immutable input and not state, so a phase held anywhere would be a
    second answer to a question the files already answer.
    """
    if live:
        return "identifying"
    # A RUN WITH NO CARD TO JOIN (`settle_nothing_to_join`) IS FINISHED: it has no join, emit or reconcile
    # to wait for. The marker is the one stored fact here, because the cards' retirement lives in the store.
    if manifest.get("nothing_to_join"):
        return "done"
    # AN OPEN READ STAYS THE RUN'S STEP, though what is saved of it is matched. `cli/cmd_identify` sets
    # `read_open` when it leaves a read open, and the join clears it once the read has ended: until
    # then a match made over part of the read is made again.
    if manifest.get("read_open"):
        if not manifest.get("collected"):
            return "identify" if run_files.out_ids(manifest.get("batch_ids") or [], manifest) else "ready"
        return "join"
    # `joined=True` IS STRICTLY STRONGER EVIDENCE THAT IDENTIFICATION HAPPENED THAN `collected`
    # WAS EVER MEANT TO GATE ON (D188). `collected` is written only by the ordinary
    # camera->batch->collect path (`cli/cmd_identify.py`); D188 gave `join` a second entry
    # point, `resolve.load_from_store`, that resolves cards straight off the live store with
    # no `identify` run and so never writes `collected` at all. A `Resolved` — by either
    # loader D188 names — cannot exist without identifications having happened, whether frozen
    # (`identifications.json`) or live (the store's own `Card` rows), so `joined` is checked
    # first: a run that reached `join` skipped `collected` legitimately and must not be read
    # as "not started".
    # A RESCUE RUN HOLDS ITS SOURCE'S ANSWERS AND NO ACTS OF ITS OWN: it is read, and waits for its match.
    if not (manifest.get("collected") or manifest.get("joined") or manifest.get(cmd_rescue.RESCUED_FROM)):
        if run_files.out_ids(manifest.get("batch_ids") or [], manifest):
            return "identify"
        return "failed" if run_files.died_unsent(manifest) else "ready"
    if not manifest.get("joined"):
        return "join"
    # A RECORD NAMING NOTHING IS NOT AN EMIT. Truthiness of the dict was the test, and
    # `{"listed": [], "sub_threshold": [], "pushed": 0}` is a truthy dict — so a run whose
    # record had been blanked read `reconcile` on the panel while `reconcile` itself refused
    # with "this run has emitted nothing". D54 stops that record ever being written, and this
    # is the belt to that braces: a hand-edited manifest, or one written by an older
    # checkout, must not send the operator to a step that will refuse them.
    emitted = manifest.get("emitted") or {}
    if not (list(emitted.get("listed") or []) + list(emitted.get("sub_threshold") or [])):
        return "emit"
    if not manifest.get("reconciled"):
        return "reconcile"
    return "done"


def _send_unsure(manifest: dict) -> bool:
    """For a run with no batch out and no child: a send began, and nothing recorded how it ended. Where the
    record says that no send is open and that no card it tried was sent, the send was refused."""
    refused = set(manifest.get("sent_games") or {}) <= set(manifest.get("not_sent") or [])
    if manifest.get("sending") is False and refused:
        return False
    return bool(
        manifest.get("sent_games") and not run_files.out_ids(manifest.get("batch_ids") or [], manifest)
        and not manifest.get("collected")
        and not manifest.get("joined") and not manifest.get("failed_reason")
        and not manifest.get(cmd_rescue.RESCUED_FROM)
    )


def _cut_off(manifest: dict) -> bool:
    """A run that sent a batch and was not finished. What is saved of an open read (`read_open`) is matched
    while the read is still out, so its `joined` does not finish it."""
    return bool(
        not manifest.get("collected") and (manifest.get("read_open") or not manifest.get("joined"))
        and run_files.out_ids(manifest.get("batch_ids") or [], manifest)
    )


def _unbanked(manifest: dict) -> bool:
    """Whether a batch of the latest send has answers no save has written."""
    return bool(set(run_files.out_ids(manifest.get("batch_ids") or [], manifest)) - set(manifest.get("banked") or []))


def _collectable(manifest: dict, name: str) -> bool:
    """A run a collect can move on. It recorded which cards it sent: without that a collect only refuses.
    And it has a batch whose answers are not saved, or its answers are saved and it can finish: no card with
    an unconfirmed send is still held by it. A collect of such a run while the claim stands would end as it
    began, so none is offered until the claim is released. Past the keeping time nothing can be fetched, so
    only the finish is left, and only where an answer is saved."""
    if not _cut_off(manifest) or not run_files.names_cards(manifest):
        return False
    expired = run_files.answers_expired(manifest)
    if _unbanked(manifest) and not expired:
        return True
    if expired and not manifest.get("written"):
        return False
    return not run_files.maybe_out(manifest) or not _holds_claim(name)


def _holds_claim(name: str) -> bool:
    """Whether a live claim names this run. A claim that will not read may still hold its cards."""
    try:
        return any(sub.run == name for sub in Store().read().submissions.live())
    except files.UnreadableClaim:
        return True


def _read_elsewhere(name: str) -> bool:
    """Whether a read this server did not start, such as one typed at a terminal, is still going on this
    run. Its claim is the one record of it, since it writes no pid into the run."""
    try:
        return bool(Store().read().submissions.held_by_another(name, os.getpid()))
    except files.UnreadableClaim:
        return False  # unknown: the child refuses a run it cannot claim


def _billed_places(manifest: dict) -> set:
    """The places that had a send with no reply, are no longer held for it, and are in no later batch."""
    released = set(manifest.get("may_be_billed") or []) & set(manifest.get("submitted") or [])
    return released - set(manifest.get("resent") or []) - run_files.maybe_out(manifest)


def _billed_waiting(manifest: dict) -> int:
    return len(_billed_places(manifest))


def _still_waiting(manifest: dict, places: set, names: Dict[int, "BoxFacts"]) -> set:
    """Of the run's `places`, those whose card is not known to wait no longer. A card that a later press
    read has left the captured state. A card the store cannot name is counted."""
    known = {cid for facts in names.values() for cid in facts.cids}
    captured = {cid for facts in names.values() for cid, _place in facts.captured}
    sent = manifest.get("sent_cards") or {}
    done = set()
    for place in places:
        record = sent.get(place) or {}
        cid = record.get("cid") or record.get("digest")
        if cid in known and cid not in captured:
            done.add(place)
    return places - done


def _read_since(manifest: dict, names: Dict[int, "BoxFacts"]) -> Tuple[int, int, int]:
    """Of the cards an unfinished run counts as never sent, and as out, how many wait no longer: a later
    press read them. The first figure is for `_unsent`, which takes in the cards a collect gave back. The
    other two are for the open counts, which hold none of those and no `uncounted` place. A card this run
    saved is in none of the three, and an unconfirmed or billed one is counted apart."""
    if not _cut_off(manifest):
        return 0, 0, 0
    sent = manifest.get("sent_cards") or {}
    written = manifest.get("written") or []
    billed = _billed_places(manifest)
    gone = set(sent) - _still_waiting(manifest, set(sent), names) - run_files.maybe_out(manifest) - billed
    gone = {place for place in gone if not run_files.written_before(written, sent[place])}
    given_back = set(manifest.get("left_waiting") or [])
    back = len(gone & given_back)
    gone -= given_back | set(manifest.get("uncounted") or [])
    never = set(manifest.get("not_sent") or [])
    # A killed send names no card as not sent, so the ones with no batch are taken first.
    unsent = (
        len(gone & never) if never
        else min(len(gone), max((_unsent(manifest) or 0) - len(given_back - billed), 0))
    )
    return unsent + back, unsent, len(gone) - unsent


def _open_counts(manifest: dict, unsent_read: int, out_read: int) -> dict:
    """The run's counts, less the cards read since (`_read_since`), and with a card that may be billed left
    out of the ones never sent. A send that is refused after one that got no reply records that card as not
    sent."""
    counts = dict(manifest.get("counts") or {})
    billed = set(manifest.get("may_be_billed") or []) & set(manifest.get("not_sent") or [])
    for name, gone in (("cards_unsent", len(billed) + unsent_read), ("cards_out", out_read)):
        held = counts.get(name)
        if not held:
            continue
        if held > gone:
            counts[name] = held - gone
        else:
            del counts[name]
    return counts


def _unsent(manifest: dict) -> Optional[int]:
    """How many of this run's cards were never sent: no batch holds them, no send of them lacks a reply, and
    the free reader did not answer them. None where the run did not record it."""
    if not isinstance(manifest.get("batched"), int):
        return None
    held = manifest["batched"] + len(run_files.maybe_out(manifest)) + int(manifest.get("matched") or 0)
    return max(len(manifest.get("submitted") or []) - held - _billed_waiting(manifest), 0)


def _unsure_sends(directory: Path, manifest: dict, live: bool) -> Tuple[set, set, set]:
    """The places of this run's sends that got no reply: the ones not confirmed, the ones that may be
    billed, and of those the ones the operator has released. A release settles a place before any
    resume writes it down, so it is read off the claims. A create whose process is gone counts too.
    A card whose answer is saved waits for no confirmation: its lost second read may only be billed."""
    unsure = set(manifest.get("unconfirmed") or [])
    billed = set(manifest.get("may_be_billed") or [])
    released: set = set()
    answered: set = set()
    flying = set(run_files.in_flight(manifest))
    if unsure or flying:
        try:
            held = Store().read().submissions
            # A run typed at a terminal writes no pid file, so its claim says whether it still runs.
            if flying and not live and not any(
                claims.holder_alive(sub) for sub in held.live() if sub.run == directory.name
            ):
                unsure |= flying
            sent = manifest.get("sent_cards") or {}
            written = manifest.get("written") or []
            answered = {key for key in unsure if run_files.written_before(written, sent.get(key))}
            unsure -= answered
            released = unsure & held.released_by_operator(directory.name)
        except files.UnreadableClaim as exc:
            print(f"unreadable claim: {exc}", file=sys.stderr)
    return unsure - released, billed | released | answered, released


#: Each run's card names, kept until its manifest or its answers change: the run list is polled.
_RUN_CARDS: Dict[str, Tuple[tuple, FrozenSet[str]]] = {}


def _run_card_ids(directory: Path, manifest: dict) -> FrozenSet[str]:
    """The names of the cards a run holds: what it sent or recorded, what it took from the store unsent, and
    the photographs its answers name (a card's name is its photograph's digest, D172). Empty where none can
    be read."""
    stamp = []
    for name in (run_files.MANIFEST, run_files.IDENTIFICATIONS):
        try:
            found = (directory / name).stat()
        except OSError:
            stamp.append(None)
        else:
            stamp.append((found.st_mtime_ns, found.st_size))
    kept = _RUN_CARDS.get(str(directory))
    if kept is not None and kept[0] == tuple(stamp):
        return kept[1]
    ids = {
        str(record["cid"])
        for field_name in ("sent_cards", "cards")
        for record in (manifest.get(field_name) or {}).values()
        if isinstance(record, dict) and record.get("cid")
    }
    # The answers file names these only once the press ends, and a refused send writes none.
    answered = manifest.get("already_answered")
    if isinstance(answered, dict):
        ids |= {str(cid) for cid in answered.values() if cid}
    try:
        ids |= run_files.open_run(directory).photograph_digests() or set()
    except Exception as exc:  # noqa: BLE001 — a box label is never worth an unanswered poll
        files.log_cause("run cards", exc)
    _RUN_CARDS[str(directory)] = (tuple(stamp), frozenset(ids))
    return frozenset(ids)


def _summary(directory: Path, names: Optional[Dict[int, str]] = None) -> dict:
    """One run, as every route that mentions one answers with it.

    `box` AND `box_name` ARE THE SERVER'S ANSWER TO WHICH DRAWER THIS WAS, AND THE CLIENT NO
    LONGER HAS TO DERIVE EITHER (D56). The box was always derivable from `scope` or from the
    capture directory, and `RunPanel.tsx:boxOf` derived it — a second implementation of
    `_run_box` in another language, with an unanchored regex where this one anchors on the
    basename. It agreed on every run on this machine and was one oddly-named parent directory
    from not agreeing. The name was derivable by nobody: it lives in the store, which no
    screen drawing a run list had read.

    `names` IS PASSED IN BY THE LIST AND READ HERE BY THE SINGLE-RUN ROUTES. The registry is
    one read whatever the answer, so a list of twenty runs must not take twenty of them; a
    route answering about one run has nothing to share it with and reads its own.
    """
    manifest = _manifest(directory)
    pid = _live_pid(directory)
    box = _run_box(manifest)
    bid = _run_box_id(manifest)
    if names is None:
        names = _box_names()
    drawer = _run_drawer(box, bid, directory.name, manifest.get("created_at"), names)
    # WHERE A RUN WITH NO SCOPE BOX STANDS NOW, off its own cards: one box names it, several are counted.
    box_name, standing = drawer.name, []
    if box is None:
        ids = _run_card_ids(directory, manifest)
        standing = sorted(number for number, facts in names.items() if facts.cids & ids)
        if len(standing) == 1:
            box, box_name = standing[0], names[standing[0]].name
    # ONLY THE CARDS STILL RETIRED: the manifest keeps what the read retired, and Put Back does not rewrite it.
    retired = {
        key: cid
        for key, cid in (manifest.get("retired_empty") or {}).items()
        if any(cid in facts.retired for facts in names.values())
    }
    phase = _phase(manifest, pid is not None)
    cut_off = pid is None and _cut_off(manifest)
    unsure, billed, released = _unsure_sends(directory, manifest, pid is not None)
    unconfirmed = len(unsure)
    # A record that names no send which may be out still may have sent (`_send_unsure`).
    if not (unconfirmed or billed or manifest.get("unconfirmed")) and phase == "ready" and _send_unsure(manifest):
        unconfirmed = len(manifest.get("submitted") or manifest["sent_games"])
    flying = set(run_files.in_flight(manifest))
    elsewhere = pid is None and bool(cut_off or unconfirmed or flying) and _read_elsewhere(directory.name)
    # A read typed at a terminal is inside its create: its cards are counted, and said to be read elsewhere.
    if elsewhere and flying:
        unconfirmed = len(unsure | flying)
    collectable = _collectable(manifest, directory.name) and not elsewhere
    expired = bool(cut_off and run_files.answers_expired(manifest))
    unlisted = bool(cut_off and not run_files.names_cards(manifest))
    # THE CARDS OF THIS RUN A PRESS CAN STILL READ, for a run that may ask for one: the places they stand at
    # now. Null where that is not known (no box read, or a run that names no card). Empty once a later read
    # took them all, so the screen stops asking.
    to_identify = None
    # A collect that saved no answer tells him to press Identify, so it too says whether a card still waits.
    saved_none = bool(manifest.get("collected")) and manifest.get("written") == []
    if pid is None and names and (saved_none or phase in ("failed", "ready", "identify")):
        ids = _run_card_ids(directory, manifest)
        if ids:
            to_identify = sorted(
                (place for facts in names.values() for cid, place in facts.captured if cid in ids),
                key=claims.by_position,
            )
    unsent = _unsent(manifest) if _cut_off(manifest) else None
    unsent_read, open_unsent_read, out_read = _read_since(manifest, names)
    unsent_press = run_files.unsent_press(directory, manifest)
    answers = _answered_count(directory)
    return {
        "run": directory.name,
        "path": str(directory),
        "created_at": manifest.get("created_at"),
        "updated_at": manifest.get("updated_at"),
        "capture_dir": manifest.get("capture_dir"),
        "scope": manifest.get("scope"),
        # DERIVED ON EVERY READ, NEVER STORED. `box` restates what the manifest already
        # holds; `box_name` is a join against the registry as it stands right now, so a
        # rename shows up on the next poll rather than on the next run.
        "box": box,
        "box_name": box_name,
        "boxes": len(standing) if len(standing) > 1 else None,
        "box_names": [box_title(names[n].name, n) for n in standing] if len(standing) > 1 else None,
        # THE TRUE INDEX OF THE DRAWER THIS RUN WAS OVER, and the only field here a run
        # directory stores for itself (D145). `null` for every run written
        # before the field existed, which `_run_drawer` reads as "decide by the older rule"
        # rather than as "no drawer".
        "box_bid": bid,
        # THE DRAWER THIS RUN WAS OVER IS NOT THE BOX WEARING ITS NUMBER TODAY. The whole of
        # the owner's complaint: *"i deleted an old box 1, started writing into a new box
        # (now new box 1) and ... it shows that i'd run a 'Box 1' run a long time ago etc.
        # it's confusing."* `runScope.ts:runPlace` draws `Box 1 (Deleted)`.
        "box_former": drawer.former,
        "started_by": manifest.get("started_by"),
        "live": pid is not None,
        "pid": pid,
        "phase": phase,
        # WHY A RUN THAT SENT NOTHING ENDED: the sentence the screen says, and the raw text behind it.
        # A killed process recorded neither.
        "failed_reason": str(manifest.get("failed_reason") or "") or None if phase == "failed" else None,
        "failed_sentence": manifest.get("failed_sentence") if phase == "failed" else None,
        # A COLLECT: whether one is offered now, when the running one was pressed, whether the last one
        # stopped, and whether the answers are past their keeping time.
        "collectable": collectable,
        "read_elsewhere": elsewhere,
        "collecting_since": manifest.get("collect_started") if pid is not None else None,
        "collect_stopped": bool(cut_off and manifest.get("collect_started") and _unbanked(manifest)),
        "answers_expired": expired,
        # A sent run that recorded no cards: nothing here can collect its answers.
        "no_card_list": unlisted,
        # WHETHER A SENT BATCH HAS ANSWERS NO SAVE HAS WRITTEN. False where only an unconfirmed send
        # keeps the run open.
        "answers_pending": _unbanked(manifest),
        # Of the run's cards: how many a batch holds, how many were never sent, how many may be billed and
        # are in no batch, how many a collect gave back with no answer, and how many a save of this run has
        # written an answer for. Null where the run did not record it.
        "batched": manifest.get("batched") if isinstance(manifest.get("batched"), int) else None,
        "unsent": None if unsent is None else max(unsent - unsent_read, 0),
        # A card released since and not yet taken up by a resume waits the same way.
        "billed_waiting": (
            len(_still_waiting(manifest, _billed_places(manifest) | released, names)) if _cut_off(manifest) else 0
        ),
        "left_waiting": len(manifest.get("left_waiting") or []),
        # Cards of this run that a press of Join Again would take up.
        "join_again": sum(run == directory.name for facts in names.values() for run, _place in facts.unbound),
        "saved_answers": len(manifest["written"]) if isinstance(manifest.get("written"), list) else None,
        # Whether a paid press now would read with the model that read this run.
        "current_model": cost.is_current(manifest.get("model")),
        "batch_ids": manifest.get("batch_ids") or [],
        "collected": bool(manifest.get("collected")),
        "joined": bool(manifest.get("joined")),
        # Cards with no answer whose send got no usable reply: the service may have taken them, so the screen says so.
        "unconfirmed": unconfirmed,
        # Whether a claim of this run still holds cards: the screen names a release only then, and says that
        # an unconfirmed card waits again only once none does. Read only for a run the screen says that of.
        "claim_held": bool((unconfirmed and not manifest.get("collected")) or expired or unlisted)
        and _holds_claim(directory.name),
        # Cards whose send got no reply and which are not held for it: the run may be billed for them.
        "may_be_billed": len(billed),
        # Of those, the ones with no answer saved that the operator has released and no resume has taken up.
        "released": len(released),
        # The run has no card to join, so the screen draws no join, file or compare for it. Every card was
        # retired as an empty slot, or, with `nothing_written`, no answer was written to a card. With
        # `nothing_answered` too, no answer came back to write.
        "nothing_to_join": bool(manifest.get("nothing_to_join")),
        "nothing_written": bool(manifest.get("nothing_written")),
        "nothing_answered": bool(manifest.get("nothing_answered")),
        # THE CARDS THIS RUN'S READ RETIRED AS EMPTY SLOTS (`identify` records them) AND STILL RETIRED, by place.
        "retired_empty": sorted(retired, key=claims.by_position),
        "retired_cids": retired,
        "to_identify": to_identify,
        "counts": _open_counts(manifest, open_unsent_read, out_read),
        # THE CARDS THIS RUN WAS SUBMITTED OVER, before any join gives `counts.cards_in`. None
        # on a run written before `identify` recorded `submitted`: unknown, never zero.
        "photographed": (
            len(manifest["submitted"]) if isinstance(manifest.get("submitted"), list) else None
        ),
        # The cards `photographed` leaves out because their answers were saved before the run: a run that is
        # not matched yet holds both.
        "already_answered": _already_answered(directory, manifest),
        # The cards a run's record names, for one that was never sent them: a free read not matched yet.
        "recorded_cards": len(manifest.get("cards") or {}) or None,
        # THE RUN PICKER'S COUNT: what picking this run selects. `counts.cards_in` leaves out a card that
        # failed before the join, and `photographed` a card answered from the store.
        "answered": None if answers is None else answers[0],
        # The places of those saved with no answer: a screen takes them off `answered` to say what was read.
        "no_answer": [] if answers is None else list(answers[1]),
        # A RUN WITH NO ANSWERS IS ONE OF TWO, and the picker says which: a run that sent nothing, whose
        # recorded cards are counted here and taken by picking it, or a read whose answers are not in,
        # which picking it refuses.
        "nothing_sent": None if unsent_press is None else len(unsent_press),
        "answers_not_in": (
            run_files.read_was_started(manifest)
            and not (directory / run_files.IDENTIFICATIONS).exists()
            and not run_files.ended_unsent(directory, manifest)
        ),
        "usage": _usage(manifest),
        # WHAT STOPPED THE AUTOMATIC MATCH, while the run still waits for one (Q4) or its read is still open
        # and what is saved of it could not be matched. Null when nothing did, and null once the run has
        # moved on: a problem is the run's next step only for as long as it is the thing in the way.
        "match_problem": (
            _match_problem(directory) if phase == "join" or (manifest.get("read_open") and pid is None) else None
        ),
    }


def _usage(manifest: dict) -> dict:
    """What this run spent, and what that cost.

    THE ARITHMETIC IS NOT REIMPLEMENTED HERE, which is the rule `_parse_preflight` keeps one
    register up. `identify/cost.py` is the only place in this repo that multiplies a token
    count by a rate; the run that records the figure and this read call the same function, so
    a filled-in figure is byte-identical to what that run would have written for itself.

    RECORDED BEATS COMPUTED, ALWAYS, AND THE ORDER OF THESE BRANCHES IS THAT RULE. A run is an
    immutable input (`cli/runs.py`) and `cost_usd` is the rate sheet as it stood on the day the
    money was spent. A read that recomputed it would restate history the first time a rate
    moves — and one already has: `PIXELS_PER_TOKEN` "read 500 and was wrong by about half".

    THE BACKFILL IS WHY THIS IS A FIX AND NOT A PROMISE. Every run on this machine predates the
    field, including the one this was reported against, and D21's `game` backfill is the same
    shape: fill at the READ for records written before the field existed. It SAYS SO — a screen
    that cannot tell a recorded figure from today's rates applied to an old run has no way to
    show the difference on the day the two stop agreeing.

    A MISSING TOKEN COUNT ANSWERS NOTHING RATHER THAN ZERO, for `_total`'s own reason: a
    confident $0.00 is worse than a blank, because a blank is visibly a blank. `bool` is
    excluded by name because `isinstance(True, int)` is True, and a hand-edited manifest is
    exactly what `_phase`'s own comment already braces against.
    """
    usage = dict(manifest.get("usage") or {})
    if usage.get("cost_usd") is not None:
        return usage
    tokens_in = usage.get("input_tokens")
    tokens_out = usage.get("output_tokens")
    if any(not isinstance(n, int) or isinstance(n, bool) for n in (tokens_in, tokens_out)):
        return usage
    figure = cost.recorded(tokens_in, tokens_out, manifest.get("model"))
    if figure is None:  # read by a model with no rate here: no figure, never today's rates over it
        return usage
    usage["cost_usd"] = figure
    usage["cost_backfilled"] = True
    return usage


def do_pipeline_runs() -> dict:
    """`GET /pipeline/runs` — every run, the one made last first. A read; costs nothing."""
    root = files.runs_dir()
    if not root.is_dir():
        return {"runs": []}
    # ONE REGISTRY READ FOR THE WHOLE LIST. This is the polled route — 4s while anything is
    # live — and the names are the same map for every row in it.
    names = _box_names()
    rows = [
        _summary(entry, names)
        for entry in root.iterdir()
        if entry.is_dir() and (entry / run_files.MANIFEST).is_file()
    ]
    rows.sort(key=lambda row: run_files.made_order(row["run"], row["created_at"]), reverse=True)
    return {"runs": rows}


def do_pipeline_run(name: str) -> dict:
    """`GET /pipeline/runs/<name>` — one run, with its console tail and its files.

    This is the poll. It reads the directory on every call and holds nothing, so a screen
    polling it sees a run started by a terminal exactly as it sees one started by itself.
    """
    directory = _open_run(name)
    # ONE STORE READ, for the run and for its Review count: this is the polled route.
    names = _box_names()
    body = _summary(directory, names)
    body["console"] = _console_tail(directory)
    body["files"] = _artifacts(directory)
    body["manifest"] = _manifest(directory)
    # A RUN THAT STILL FINDS ITS CARDS BY PHOTOGRAPH NEEDS NO REBIND, and a press there can write a second run.
    # Read only for a departed drawer, and here rather than in the list, which is polled on a read budget.
    if body["box_former"]:
        try:
            body["followed"] = _follows_its_cards(directory, Store().read())
        except Exception as exc:  # noqa: BLE001 - a store that will not read costs the flag, never the run
            files.log_cause("followed run", exc)
    # PRICING'S COUNT OF THIS RUN'S CARDS THAT REVIEW HOLDS NOW (`do_pipeline_worklist`), so the two screens say
    # one number. Absent where the store cannot be read: the page draws the last join's.
    if body["joined"] and names:
        waiting = frozenset().union(*(facts.held for facts in names.values()))
        body["in_review"] = len(waiting & _run_card_ids(directory, body["manifest"]))
    return body


def _position_label(
    views: Dict[int, join.BoxView],
    inventory: Optional[master.Inventory],
    box,
    index,
    games: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """Where the copy stored at `box/index` is RIGHT NOW, or None where that cannot be said.

    THE POOLED BRANCH COMES BEFORE THE VIEW LOOKUP, exactly as `capture_server._Places.of`
    orders it and for its reason: a pooled card borrows nothing from the box, and
    `cli/resolve.py:box_views` skips pooled records by ruling (D24) — so a box holding only
    code cards has no view at all, and asking for one first would answer null for a card
    whose place is perfectly well known to be no place.

    A BOX WITH NO VIEW ANSWERS None, NEVER AN INDEX-SPACE LABEL. `box_views` returns `{}`
    when a record's position will not coerce — its own store-wide degrade — and omits a box
    no located record names, which is a box deleted out from under this run. A bare
    `join.BoxView()` would render both of those as `Box N · Section N · Card M` in the
    numbering D58 replaced, silently, on a screen already drawing the other one. `_Places`
    calls that "no honest label" and answers null; this answers null with it.
    """
    if inventory is None:
        return None
    try:
        number, at = int(box), int(index)
    except (TypeError, ValueError):
        return None
    # `games` is `_games_in_boxes`'s one scoped read per box, handed down by a caller that
    # labels many positions (`_relabel_positions`) so each label is not its own `cards.get`.
    if games is None:
        card = inventory.cards.get(master.position_key(number, at))
        stored = getattr(card, "game", None)
    else:
        stored = games.get(master.position_key(number, at))
    game = str(stored or game_registry.DEFAULT_GAME)
    return join.position_label(game, views.get(number), number, at)


def _games_in_boxes(inventory: master.Inventory, boxes) -> Dict[str, Any]:
    """`{position key: game}` for the given boxes, one indexed `select` per box.

    Store-scaling item 4's shape (a column `select`, no per-key `Rows.get`), scoped by the
    `box` index like `records_in` so it is not an unscoped walk. `Rows.select` re-validates
    loaded rows against the live object, so it sees this session's own writes.
    """
    games: Dict[str, Any] = {}
    for box in boxes:
        try:
            number = int(box)
        except (TypeError, ValueError):
            continue
        for key, (game,) in inventory.cards.select(("game",), box=number):
            games[key] = game
    return games


def _position_name(inventory: Optional[master.Inventory], box, index) -> dict:
    """The card's own name and photograph version at `box/index` today (D172), so a screen
    can address the photograph by name and cache it. Nulls where the slot names no card."""
    card = None
    if inventory is not None:
        try:
            card = inventory.cards.get(master.position_key(int(box), int(index)))
        except (TypeError, ValueError):
            card = None
    return {
        "cid": getattr(card, "cid", None),
        "capture_id": getattr(card, "capture_id", None),
    }


class _PricingReads:
    """What one worklist request reads once and hands to every part of it: the snapshot, the corpus
    (only when it parsed: a failed read is retried per run, so its refusal path is unchanged), and the
    opened runs and the labels' box reads, built on first use."""

    def __init__(self, snapshot: Optional["Snapshot"], book: Optional["corpus.Corpus"]) -> None:
        self.snapshot = snapshot
        self.book = book
        # Runs over a disowned drawer that still find their cards: the only ones whose stored
        # positions need re-addressing, so a healthy run pays no extra read.
        self.followed: set = set()
        self._runs: Dict[str, "run_files.Run"] = {}
        self._walked: Set = set()
        self._views: Dict[int, join.BoxView] = {}
        self._games: Dict[str, Any] = {}

    def run(self, directory: Path) -> "run_files.Run":
        """The run in `directory`, opened once: opening copies the whole manifest. Nothing here writes it."""
        run = self._runs.get(directory.name)
        if run is None:
            run = self._runs[directory.name] = run_files.open_run(directory)
        return run

    def boxes(self, boxes) -> Tuple[Dict[int, join.BoxView], Dict[str, Any]]:
        """`box_views` and `_games_in_boxes` over at least `boxes`. Many runs hold one box, so only
        a box this request has not read yet is read."""
        assert self.snapshot is not None
        unread = set(boxes) - self._walked
        if unread:
            self._walked |= unread
            self._views.update(run_resolve.box_views(self.snapshot.inventory, boxes=unread))
            self._games.update(_games_in_boxes(self.snapshot.inventory, unread))
        return self._views, self._games


def _opened(directory: Path, reads: Optional[_PricingReads]) -> "run_files.Run":
    """The run in `directory`, the request's own copy where the caller shares its reads."""
    return run_files.open_run(directory) if reads is None else reads.run(directory)


def _relabel_positions(table, snapshot: Optional["Snapshot"] = None,
                       reads: Optional[_PricingReads] = None, follow: Optional[Path] = None) -> None:
    """Re-render every position label in a parsed `pricing.json`, in place. The file is not touched.

    With `follow`, the file the table was parsed from, each place first goes to the card the table was made
    from (`_follow_table_cards`), on the same store read, so the label and the photograph are that card's.

    THE STORED LABEL IS NEVER SERVED (D58, on D56's rule), and this is the third surface to
    say so. `cli/cmd_join.py:_pricing_table` writes `{"box", "index", "label"}` per matched
    SKU at join time and `cli/runs.py` makes a run an immutable input — so that label is a
    snapshot of a rendering, and every rule that moves a rendering leaves it behind. Two
    already have, and both were live here:

      a copy that sold or retired after the join went on drawing `Box N · Section N · Card M`
      at a slot whose occupant closed up behind it, which is the exact claim D58 refuses;

      a divider layout edited after the join left the label describing a sectioning that is
      no longer in the plastic, which is the failure D58 MEASURED at 15 of 92 entries on the
      review queue the day it landed.

    IT IS THE PHOTO CAPTION, WHICH IS WHY IT MATTERS MORE THAN ITS TYPOGRAPHY SUGGESTS.
    `app/src/Pricing.tsx` draws this string under the copy's photograph beside `2 of 3`, and
    `photoUrl` addresses that photograph BY SLOT — so the picture was always the current
    occupant of the index while the caption was the join's. Re-rendering here is what makes
    the caption describe the photograph above it rather than a different moment of it.

    NOTHING IS WRITTEN BACK — D58's own posture for the queue, for its reason: nothing already on
    disk moves, no re-join is needed, and every run already written is corrected the next time a
    screen opens it. `box` and `index` are the store key `photoUrl` is aimed by.

    `cli/resolve.py:box_views` RATHER THAN `capture_server._Places`, AND THE CHOICE IS
    FORCED: `capture_server` imports this module, so the reverse import is the cycle
    `PipelineRefusal` exists to avoid. It is not a second renderer — it is the OTHER
    implementation of D58's walk, the one every report in `cli/resolve.py` renders through,
    and T7 already asserts the two agree on a real card.

    `place_text` RATHER THAN `Position.label`, WHICH FIXES A POOLED BUG ON ITS WAY PAST.
    `pokemon_code` is `located: False` AND `catalogued: True` (D24), so its cards do reach a
    join and did land in this table wearing `Box N · Section N · Card M` — the one string the
    pooled ruling says may never be printed for them. `place_text` answers the pooled fact
    with the store key beside it, which is also what keeps two copies of one SKU from drawing
    the identical caption in a strip whose whole job is stepping between them (D68).
    """
    if not isinstance(table, dict):
        return
    try:
        snapshot = snapshot or Store().read()
        inventory = snapshot.inventory
    except (files.StoreError, OSError, ValueError, TypeError):
        # THE PRICING SCREEN DOES NOT GO DOWN WITH THE STORE, and that is a property this
        # route had for free until it started reading one. Its table comes off the run
        # directory; the store is consulted only to compose a caption. So an unreadable
        # inventory costs the captions and nothing else — the same call the handler below
        # makes for a malformed corpus, degrading the way `_Places` does: null,
        # never the stored string and never a guess.
        inventory = None
    if follow is not None and snapshot is not None and inventory is not None:
        _follow_table_cards(table, snapshot, follow)
    # Bounded to exactly the boxes THIS TABLE'S own positions name —
    # a `pricing.json` is always one run's SKUs, never the whole store, so walking every box
    # to relabel a handful of them is the exact defect item 7 exists to remove.
    boxes = {
        at.get("box")
        for entry in table.get("skus") or ()
        if isinstance(entry, dict)
        for at in entry.get("positions") or ()
        if isinstance(at, dict) and at.get("box") is not None
    }
    if inventory is None:
        views, games = {}, None
    elif reads is not None and reads.snapshot is not None:
        views, games = reads.boxes(boxes)
    else:
        views, games = run_resolve.box_views(inventory, boxes=boxes), _games_in_boxes(inventory, boxes)
    places = [
        at
        for entry in table.get("skus") or ()
        if isinstance(entry, dict)
        for at in entry.get("positions") or ()
        if isinstance(at, dict)
    ]
    if inventory is not None:
        # EVERY CARD THE CAPTIONS NAME, IN ONE QUERY (`_position_name` then reads each from the mapping).
        inventory.cards.load(
            master.position_key(at["box"], at["index"]) for at in places
            if isinstance(at.get("box"), int) and isinstance(at.get("index"), int)
        )
    for at in places:
        at["label"] = _position_label(views, inventory, at.get("box"), at.get("index"), games)
        at.update(_position_name(inventory, at.get("box"), at.get("index")))


def do_pipeline_pricing(name: str) -> dict:
    """`GET /pipeline/runs/<name>/pricing` — the per-SKU table and this run's answers.

    FREE, READ-ONLY, AND IT CREATES NOTHING. It opens files the run directory already holds.
    `cli/cmd_join.py` wrote the figures in `pricing.json` through `pipeline/pricing.py`, which
    is the only place in this repo allowed to compute one. This route is a reader, and
    `app/src/server.ts` already records that the app may not compute rules the pipeline owns —
    that rule reaches the server that feeds it.

    TWO FIGURES ARE PRICED AGAIN AS THEY ARE SERVED: the presets (`_floor_presets`), because the
    floor can change after the join (D9), and `rule_price` (`_rule_prices`), because the rule can.

    IT ALSO COMPOSES A LABEL. Every position label in the table is
    re-rendered against the live store before it goes out and the stored one is never served
    — D58 on D56's rule, the same treatment `capture_server._queue_row` gives the review
    queue, argued at `_relabel_positions`. So this handler now reads the store as well as the
    run directory, and it reads it LOCK-FREE like `do_queues`: a screen must not serialise
    behind a running `./banchi join`. A store it cannot read costs the captions and not the
    table.

    IT ALSO ANSWERS WHEN THE TABLE WAS WRITTEN, which is what lets a screen say how stale a
    market price is — see `written_at` below for why that is a file mtime and what it does not
    claim.

    THE TABLE AND THE ANSWERS IN ONE READ, WHICH IS THE WHOLE REASON IT IS A ROUTE RATHER
    THAN A DOWNLOAD BESIDE `GET /pricing`. `_DOWNLOADABLE` already matches `.json`, so a
    screen could fetch `pricing.json` through `GET .../file` and the corpus through its own
    route — but two fetches can straddle a re-join, and a table describing one join beside
    answers written against another is a screen quietly pricing the wrong set of cards.

    IT IMPORTS NOTHING NEW. `make server` runs bare `python3`, so this module is stdlib-only;
    this handler opens, parses and returns.
    """
    directory, table, pricing = _run_table(name)
    # THE ANSWERS COME FROM THE CORPUS, SCOPED TO THIS RUN'S OWN SKUS (D86, amended). They
    # used to be `runs/<n>/decisions.json`, which is why the same card carried one answer per
    # drawer it had been photographed in. Narrowed to this run's rows so a screen drawing one
    # run is not handed every answer the operator has ever given.
    #
    # AN UNREADABLE CORPUS IS NOT A REFUSAL HERE. `emit` and `join` both answer one with a
    # sentence naming what is wrong, and that is where an operator should read it; a screen
    # that would not draw AT ALL because its answers file is malformed is a screen that cannot
    # show you the file.
    book, floor = _run_book(directory.name)
    answers = None
    if book is not None:
        try:
            wanted = {str(row.get("sku")) for row in pricing.get("skus") or []}
            answers = book.scoped_to(wanted, run_name=directory.name).to_payload()
        except Exception:  # noqa: BLE001 - see above: a bad corpus must not blank the table
            answers = None
    _floor_presets(pricing.get("skus") or [], floor)
    _rule_prices(pricing.get("skus") or [], book, directory.name)
    held_cutoff, held_readings = _held_market(
        str(row.get("sku")) for row in pricing.get("skus") or [] if row.get("sku")
    )
    return {
        "run": directory.name,
        "pricing": pricing,
        "decisions": answers,
        # THE MARKET PRICE AT WHICH A HELD SKU IS IN THE TOP TENTH OF THE STORE, or null. The
        # neighbour mark's glint reads it beside the card's own Market figure, so the screen
        # never pulls every price to rank them (`pipeline/holdings.py:held_market_cutoff`).
        "held_market_cutoff": held_cutoff,
        "held_market_readings": held_readings,
        # WHEN THIS TABLE WAS WRITTEN, WHICH IS THE ONLY AGE THIS SERVER CAN HONESTLY GIVE A
        # PRICE. `cli/cmd_join.py` rewrites `pricing.json` on every join, so its mtime is the
        # moment a join last read an export — and every figure under `snap` came out of that
        # export. It is NOT when TCGplayer computed the price: the export is a file the operator
        # downloaded at some earlier moment this machine has no way to see, so a screen drawing
        # this must say "read" and never "as of".
        #
        # THE FILE'S OWN MTIME RATHER THAN A FIELD INSIDE IT. A `joined_at` written into the
        # table would be better data and would be absent from every run already on disk, which
        # is exactly the runs a screen is opened over. This needs no re-join and cannot drift
        # from the bytes it describes. What it does not survive is the run directory being
        # copied, which resets it; nothing in this repo copies one.
        "written_at": int(table.stat().st_mtime),
    }


def _run_table(name: str, reads: Optional[_PricingReads] = None) -> Tuple[Path, Path, dict]:
    """`(the run's directory, its table's path, the table as a read serves it)`: parsed, its places
    re-addressed and labelled off the live store, and each row dated. No row is priced yet."""
    directory = _open_run(name)
    table = directory / run_files.PRICING
    if not table.is_file():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_not_written",
            f"Run {name} has no prices file yet. Match the run again and it will appear.",
        )

    try:
        pricing = _read_pricing(table)
    except (OSError, ValueError) as exc:
        files.log_cause('prices file', exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_unreadable",
            f"The prices file for this run could not be read because {files.plain_cause(exc)}. Match the run again to rewrite it.",
        ) from None
    # THE LABELS, RE-RENDERED BEFORE ANYTHING LEAVES (D58). In place on this call's own copy of
    # the document (`_read_pricing`), which nothing else holds — the file on disk is untouched,
    # exactly as D58 left `QueueEntry.label`.
    # ONLY THE WORKLIST'S REQUEST KNOWS WHICH RUNS FOLLOW A DISOWNED DRAWER (`reads.followed`). Every other run's
    # places go to the cards its table was made from, on the labels' own store read.
    followed = reads is not None and name in reads.followed
    if followed:
        _follow_positions(directory, pricing, reads.snapshot, reads)
    _relabel_positions(pricing, None if reads is None else reads.snapshot, reads, None if followed else table)
    # WHEN EACH ROW'S FIGURES WERE READ: the fetch time of the export this run was last joined
    # against (its mtime, D104's own rule). Added to the answer and never written back.
    fetched_at = _export_seconds(directory, reads)
    for entry in pricing.get("skus") or []:
        if isinstance(entry, dict):
            entry["snap_at"] = _row_snap_at(fetched_at, entry)
    return directory, table, pricing


def _run_book(name: str, reads: Optional[_PricingReads] = None) -> Tuple[Optional["corpus.Corpus"], Optional[str]]:
    """`(the corpus, the floor for the run `name`)`, or None for each where the file cannot be read."""
    try:
        book = reads.book if reads is not None and reads.book is not None else corpus.Corpus.read()
        return book, _policy_threshold(book, name)
    except Exception:  # noqa: BLE001 - a bad corpus must not blank the table
        return None, None


def _export_seconds(directory: Path, reads: Optional[_PricingReads] = None) -> Dict[str, int]:
    """`{game: the second the export this run was last joined against was fetched}`. A file that
    is gone is left out: an unknown age is never drawn as a guess."""
    found: Dict[str, int] = {}
    try:
        run = _opened(directory, reads)
        held = run.export_files
    except (OSError, ValueError, run_files.RunError):
        return found
    for game, path in run.exports_by_game.items():
        try:
            if held[game].is_file():
                found[str(game)] = int(run_files.export_moment(run, game, path).timestamp())
        except OSError:
            continue
    return found


def _row_snap_at(fetched_at: Dict[str, int], row: dict) -> Optional[int]:
    """The export second for one row's game; a run with one export answers for every row."""
    game = str(row.get("game") or "")
    if game in fetched_at:
        return fetched_at[game]
    return next(iter(fetched_at.values())) if len(fetched_at) == 1 else None


def _held_market(skus: Iterable[str]) -> Tuple[Optional[str], Dict[str, str]]:
    """`(held_market_cutoff, held_market_readings)` from ONE lock-free read of the store.

    The cutoff is `holdings.held_market_cutoff` as a string, or None. The readings are
    `{sku: market}` for the SKUs asked about that the readings table holds a figure for, so the
    screen compares a card's price to the cutoff out of the SAME table that built it, never out
    of a run's snapshot. NEVER RAISES: a store that cannot be read costs the glint and not the
    table, the same posture as `_relabel_positions`. Figures are `str()` of what the table holds,
    exact like every price on this wire."""
    try:
        snapshot = Store().read()
        entries = dict(snapshot.readings.entries)
        raw = holdings.held_market_cutoff(snapshot.inventory, entries)
        cutoff = None if raw is None else str(raw)
    except (files.StoreError, OSError, ValueError, TypeError):
        return None, {}
    found = {
        str(sku): str(entries[str(sku)].market)
        for sku in skus
        if str(sku) in entries and entries[str(sku)].market not in (None, "")
    }
    return cutoff, found


# ----------------------------------------------------------- the cross-run worklist (D86)


def _run_is_open(manifest: dict, pricing: dict, answers: Optional[dict]) -> bool:
    """Whether this run still has pricing work in it — the default worklist's filter.

    TWO WAYS TO BE OPEN AND THE FIRST IS THE COMMON ONE. A joined run that has never emitted
    is work by definition: nothing has been shipped out of it. A run that HAS emitted is open
    only while `emit` would still refuse it, which is `Decisions.blocking` and nothing else —
    the same question `app/src/readiness.ts:owed` asks the other side of the wire, asked here
    against the Python that actually refuses rather than against a third implementation of it.

    A MALFORMED CORPUS READS AS OPEN. `do_pipeline_pricing` already rules that an
    unreadable `inventory/prices.json` must not stop a screen drawing — the operator has to
    be able to SEE the file that is wrong. The same argument decides this: a run whose answers
    cannot be parsed is exactly the run somebody needs to open.
    """
    return bool(_run_owes(manifest, pricing, answers))


#: THE MACHINE CODE FOR EACH `owes` REASON, SENT BESIDE THE SENTENCE AS `owed` (R4, the
#: coordinator's ruling). A screen reads the code and never the sentence, so the words may
#: change freely. `app/src/types.ts:OweCode` is the same list, and `make readiness-agreement`
#: reconciles the two both ways.
#:   sub_threshold_unset  the cut-off price is unset, and `emit` refuses the whole run
#:   needs_price          cards with no price (no market price, or none the rule can make) and no
#:                        answer, left out of a send
#:   never_emitted        the run has never written a file
#:   unreadable           the run's files or answers cannot be read
OWE_CODES = ("sub_threshold_unset", "needs_price", "never_emitted", "unreadable")


def _run_owes(manifest: dict, pricing: dict, answers: Optional[dict]) -> List[str]:
    """`_run_owed`'s sentences alone, for every caller that only asks whether a run owes."""
    return [reason["text"] for reason in _run_owed(manifest, pricing, answers)]


def _owe(code: str, text: str, count: Optional[int] = None) -> dict:
    """One `owes` reason: its code, its sentence, and the count the sentence carries."""
    assert code in OWE_CODES, code
    return {"code": code, "text": text, "count": count}


def _run_owed(
    manifest: dict, pricing: dict, answers: Optional[dict], ruleless: AbstractSet[str] = frozenset()
) -> List[dict]:  # noqa: D401
    """Why this run still has pricing work in it, in the words `emit` would refuse it with.

    THE PICKER DRAWS A REMAINDER RATHER THAN A TOTAL BECAUSE OF THIS FUNCTION. Every chip used
    to carry `counts.skus`, which is the SIZE of the job and never the job — box 2 at 109 SKUs
    is one `floor` press and box 3 at 199 is 117 real decisions. `counts.sub_threshold` and
    `counts.no_market_data` have ridden every poll since the manifest gained them and are read
    by nothing; they are the DENOMINATOR, and what a person wants is what is left.

    IT ASKS THE PYTHON THAT ACTUALLY REFUSES. `Decisions.blocking` is the one authority on
    what stops an `emit`, and a third implementation here to answer the same question would be
    exactly the drift this arrangement avoids. `app/src/readiness.ts` mirrors the same
    vocabulary for the open screen — BY HAND, and checked by nobody. This docstring said it was
    "audited against it" until 2026-09-05 and `scripts/docs-audit.py` has never read that file;
    the mirror is a convention two comments asserted and no row enforced.
    """
    if not manifest.get("joined"):
        return []
    try:
        answered = decisions.Decisions.parse(answers or {})
    except decisions.MalformedDecisions:
        return [_owe("unreadable", "answers file cannot be read")]
    below = [
        row.get("sku")
        for row in pricing.get("skus") or []
        if row.get("bucket") == "sub_threshold"
    ]
    # `blocking` HAS ONE REASON, the cut-off price unset. A second one fails
    # `make readiness-agreement`'s reason count, which is where its code gets added.
    owes = [_owe("sub_threshold_unset", reason, len(below)) for reason in answered.blocking(below)]
    # A PRICE OWED THAT NO LONGER BLOCKS THE SEND (D277 Q3, the delta review R3-2). A card with
    # no market price and no answer is left out of a send rather than refusing it, so
    # `blocking` no longer names it. The run still owes that price, and the screens must say
    # so, by its code, `needs_price`, which keeps it apart from a reason that stops the whole
    # run. Read off this run's own rows, because the corpus holds no entry for a card nobody
    # answered. `ruleless` is the SKUs the rule lists and cannot price (`_owe_ruleless`): left
    # out and owed the same way, unless a price or a hold is on the `price` channel.
    unpriced = (answers or {}).get("no_market_data") or {}
    held = (answers or {}).get("overrides") or {}
    unmarketed = {
        str(row.get("sku"))
        for row in pricing.get("skus") or []
        if row.get("bucket") == "no_market_data"
        and int(row.get("add_to_quantity") or 0) > 0
        and unpriced.get(str(row.get("sku"))) is None
        and str(row.get("sku")) not in held
    }
    by_rule = set(ruleless) - set(held) - unmarketed
    waiting = len(unmarketed) + len(by_rule)
    if waiting:
        lack = "" if by_rule else " with no market price"
        owes.append(
            _owe(
                "needs_price",
                f"{waiting} card{'' if waiting == 1 else 's'}{lack} "
                f"need{'s' if waiting == 1 else ''} a price",
                waiting,
            )
        )
    if not manifest.get("emitted"):
        # NEVER EMITTED IS WORK, AND IT IS THE COMMON CASE. Nothing has been shipped out of
        # this run, so it is open whatever its answers say — but it is listed AFTER the
        # blocking reasons, because a refusal names something to fix and this names something
        # to press.
        owes.append(_owe("never_emitted", "never emitted"))
    return owes


def _owed_wire(reasons: List[dict]) -> dict:
    """A roster row's `owes` sentences and `owed` codes, in one order."""
    return {
        "owes": [reason["text"] for reason in reasons],
        "owed": [{"code": reason["code"], "count": reason["count"]} for reason in reasons],
    }


def _owe_ruleless(
    roster: List[dict],
    read_by_run: Dict[str, Tuple[dict, dict, Optional[dict]]],
    ledger: "UnsentLedger",
    merged: Dict[str, dict],
    book: "corpus.Corpus",
    kept: Set[str],
) -> None:
    """Add to each run's `owed` the new copies its rule lists and cannot price: a market price and no `rule_price`
    (`app/src/standing.ts` `rowShare`), so Home's tile and the run chips name what Home's line names. Read off the
    row the screen draws where there is one, and counted only while a copy of the run's can still go. A kept tick
    (`kept`) prices its row."""
    for row in roster:
        run = row["run"]
        if run not in read_by_run:
            continue
        manifest, parsed, answers = read_by_run[run]
        table = {str(one.get("sku")): one for one in parsed.get("skus") or []}
        # Only a row the list does not draw is read off the table, so only it is priced here.
        _rule_prices([one for sku, one in table.items() if sku not in merged], book, run)
        ruleless = set()
        for sku in ledger.matched.get(run, {}):
            one = merged.get(sku) or table.get(sku) or {}
            cannot = one.get("bucket") == "listable" and one.get("rule_price") is None
            if cannot and sku not in kept and ledger.unsent(sku, [run]):
                ruleless.add(sku)
        if ruleless:
            row.update(_owed_wire(_run_owed(manifest, parsed, answers, ruleless)))


# THE CONFLICT HELPERS THAT STOOD HERE ARE DELETED, AND THE DELETION IS THE POINT (D86,
# amended). `_answer_for`, `_is_hold`, `_same_price` and `_conflict` detected one card answered
# two ways across runs — 8 SKUs on this machine, 3 of them a hold overridden by a later price.
# They were machinery for reconciling a duplication, and the duplication is gone: the answer
# lives once in `pipeline/corpus.py`, keyed by SKU, so a card cannot be answered two ways.
#
# Reporting a defect is worth less than making it unrepresentable, and the owner said so:
# *"why is it we've made a federalist state system when this is best done as a centralized
# system?"* What is kept below is `over_cap`, which is a different fact and still real — the
# CAP is spent per run against a global limit whatever the answers do.


def _floor_presets(rows: Iterable, floor: Optional[str]) -> None:
    """Give each row its presets again, priced from its stored export row at `floor` as it stands now (D9).

    A run's table and a survey hold the figures of the day they were written, and the floor moves.
    The files on disk are not rewritten. No readable floor, and no stored row, is no price:
    never a floor the owner did not set.
    """
    cut = None if floor is None else pricing_mod.check_threshold(floor)
    for entry in rows:
        if isinstance(entry, dict):
            cells = (entry.get("row") or {}) if cut is not None else {}
            entry["presets"] = pricing_mod.preset_prices(cells, cut)


def _rule_prices(rows: Iterable, book: Optional["corpus.Corpus"], run_name: Optional[str]) -> None:
    """Give each row its `rule_price` again: what a send writes for it under the rule, basis and floor in force
    for this run, priced from its stored export row. The screen draws it for a rule with no preset column, so
    the field, the count and the file carry one figure. No readable policy is no price."""
    try:
        policy = book.policy_for(run_name)
        rule = pricing_mod.Rule.parse(str(policy["rule"]))
        column = pricing_mod.BASIS_COLUMN[pricing_mod.check_basis(str(policy["basis"]))]
        floor = pricing_mod.check_threshold(policy["threshold"])
    except (ValueError, AttributeError, KeyError, TypeError):
        rule = column = floor = None
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        cells = entry.get("row") or {}
        price = (
            None
            if rule is None
            else pricing_mod.rule_price(
                tcgcsv.parse_price(cells.get(tcgcsv.MARKET_PRICE_COLUMN, "")),
                tcgcsv.parse_price(cells.get(column, "")),
                rule,
                floor,
            )
        )
        entry["rule_price"] = None if price is None else tcgcsv.format_price(price)


def _policy_threshold(book, run_name: Optional[str] = None) -> str:
    """The store's stored D9 cut-off, or one run's own, as a string, for a screen to draw and compare against.

    NEVER `None` AND NEVER A REFUSAL. The empty-store branch of `do_pipeline_worklist`
    answers `None` for both figures because there is nothing on screen to draw them over;
    here there is, and a threshold is a property of the STORE rather than of the runs in the
    worklist — so an unusable one falls back to the constant the partition would have used
    anyway rather than blanking a heading the rows are already sorted under.
    """
    try:
        return str(pricing_mod.check_threshold(book.policy_for(run_name)["threshold"]))
    except (ValueError, AttributeError, KeyError, TypeError):
        return str(pricing_mod.THRESHOLD)


class _ReadHold(NamedTuple):
    """What is said about a row's copies held for a disputed read, and what a send can still do for them."""

    heading: str  # the group of a row with nothing else to add: no count, so held rows share one heading
    line: str  # the row's own words, which count the held copies
    to_queue: bool  # a send still has one to put in Review
    waits: bool  # one waits on the person


def _no_listing_said(why: str, cards: int) -> Tuple[str, str]:
    """`(heading, line)` of a row for its copies with no listing for one reason (`cards_with_no_listing`).
    None of them is in the row's figures. The heading is for a row with nothing else to add."""
    one = cards == 1
    copies = "1 copy" if one else f"{cards} copies"
    waits = f"{copies} {'waits' if one else 'wait'}"
    if why == WAITS_FOR_JOIN:
        return (
            "Held back: waiting for Join Again",
            f"{waits} for Join Again and will not be sent until then. Open Past Runs on Review and press Join Again under Match.",
        )
    if why == WAITS_FOR_ANSWER:
        return (
            "Held back: waiting for an answer in Review",
            f"{waits} for an answer and will not be sent until then. Answer {'it' if one else 'them'} in Review.",
        )
    return (
        "Held back: changed to a game with no card list",
        f"{copies} {'was' if one else 'were'} changed to a game with no card list and will not be sent.",
    )


def _read_hold(keys: Set[str], snapshot: "Snapshot", covered: bool) -> _ReadHold:
    """A send writes the Review entry (`cli/cmd_emit.py` `_queue_withheld`), and never over a question a person
    closed. A row's own line counts the held copies: a listed row's price change still goes, so the line never
    reads as the whole row held. `covered` is a card whose every copy TCGplayer already holds: nothing is held
    back from it, so its line says only what to answer."""
    unqueued = waiting = False
    for key in keys:
        entries = [queue.entries.get(key) for queue in (snapshot.review, snapshot.parked)]
        if any(entry is not None and not entry.cleared_by_human for entry in entries):
            waiting = True
        elif entries[0] is None:
            unqueued = True

    def said(words: str, them: str) -> str:
        step = f" Press Send to put {them} in Review." if unqueued else f" Answer {them} in Review." if waiting else ""
        return f"{words}.{step}"

    several = len(keys) > 1
    photo = "their photos" if several else "the photo"
    why = f"the name read from {photo} does not match this card"
    counted = f"{len(keys)} {'copies' if several else 'copy'} held back"
    return _ReadHold(
        # ONE HEADING SITS OVER ANY NUMBER OF ROWS, so its words hold for one card and for many.
        heading=said("Held back: a name read from a photo does not match its card", "each held card"),
        line=said(why[0].upper() + why[1:] if covered else f"{counted}: {why}", "them" if several else "it"),
        to_queue=unqueued,
        waits=unqueued or waiting,
    )


# ----------------------------------------- every unsent copy in the store, counted live


class UnsentLedger(NamedTuple):
    """The copies in every joined run, counted as one pool per SKU against the store as it stands
    NOW rather than as each run's `pricing.json` recorded them (D147, D156).

    `matched` is run -> sku -> the keys of that run's own copies still on hand under that SKU,
    and `holders` is the same key sets looked up the other way, sku -> run -> keys, so a SKU's
    copies are read off its own runs and never searched for run by run;
    `stamped` is sku -> the keys of every on-hand card carrying it; `by_run` is run -> how many
    copies could go from that run; `held_out` and `live_out` are the per-SKU figures the merge
    would carry (`pipeline/merge.py:_merged_match`). No copy is picked as the sent one, so
    `by_run` figures over two runs of one SKU can overlap and are never summed.
    """

    stamped: Dict[str, Set[str]]
    matched: Dict[str, Dict[str, Set[str]]]
    holders: Dict[str, Dict[str, Set[str]]]
    by_run: Dict[str, int]
    held_out: Dict[str, int]
    live_out: Dict[str, int]
    # sku -> copies still in a box store-wide (`Inventory.copies_on_hand`'s test), on screen or not.
    on_hand: Dict[str, int]
    # sku -> what orders have bought of it (`cli/resolve.py:bought_copies`), as of `held_out`'s reading.
    bought: Dict[str, "order_store.Bought"]
    # sku -> the joined runs' own copies a send holds back because their read disputes the listing
    # (`join.read_holds_back`). Every held copy of the SKU is out of `matched` and `stamped`, so never counted as ready.
    disputed: Dict[str, Set[str]]
    # What a row's table places no longer say: sku -> the places that hold no copy of it (its card moved,
    # carries another SKU, or has none and is not the table's card), and sku -> {place: why} of the cards a send
    # leaves in Review (`cli/resolve.py` `send_leaves`). Neither is in the SKU's pool under that table place.
    left: Dict[str, Set[str]]
    no_listing: Dict[str, Dict[str, str]]

    def bought_count(self, sku: str) -> int:
        answer = self.bought.get(sku)
        return 0 if answer is None else answer.copies

    def own(self, sku: str, runs: Iterable[str]) -> List[str]:
        """These runs' own copies of one SKU that are still on hand, as keys in box order."""
        asked = runs if isinstance(runs, (set, frozenset)) else set(runs)
        keys: Set[str] = set()
        # THE SKU'S OWN RUNS, A SUBSET OF THEM ASKED: the cost follows the runs that hold it, not the runs asked.
        for name, held in self.holders.get(sku, {}).items():
            if name in asked:
                keys |= held
        return sorted(keys, key=lambda key: tuple(int(part) for part in key.split("/")))

    def unsent(self, sku: str, runs: Iterable[str]) -> int:
        """The copies a press over these runs would add: their own copies, never more than the
        copies on hand less `copies_out` and the copies orders have bought. The pool is the copies
        carrying the SKU plus these runs' own, which is what the press sees."""
        mine = set(self.own(sku, runs))
        if not mine:
            return 0
        pool = self.stamped.get(sku, set()) | mine
        return min(len(mine), sendguard.unsent(self.held_out.get(sku, 0), pool, self.bought_count(sku)))

    def held_for_orders(self, sku: str, runs: Iterable[str]) -> bool:
        """Whether orders are why these runs can send no copy. Orders bought every copy on hand, or
        every one that TCGplayer does not hold, in these runs or not; or these runs hold a copy that
        TCGplayer's figure alone would leave room for."""
        bought = self.bought_count(sku)
        if not bought or self.unsent(sku, runs):
            return False
        on_hand = self.on_hand.get(sku, 0)
        if 0 < on_hand <= bought or 0 < on_hand - self.held_out.get(sku, 0) <= bought:
            return True
        mine = set(self.own(sku, runs))
        return bool(mine) and sendguard.unsent(self.held_out.get(sku, 0), self.stamped.get(sku, set()) | mine) > 0


def _run_live_by_sku(
    runs: Sequence["run_files.Run"],
) -> List[Dict[str, "run_resolve.LiveReading"]]:
    """One reading map per run, in order: each SKU's `Total Quantity` off the exports this run recorded, dated the way
    `cli/resolve.py:load` dates them — so the figure this route draws is the figure `emit`
    computes for the same leg, and not a second reading of the same file.

    AN EXPORT THAT HAS MOVED COSTS THE RUN ITS READING AND NOTHING ELSE. `_copies_out`
    keeps the store's own figure for a SKU no file reports (D87), which is exactly the
    answer a run whose file is gone should get here: the send will refuse it by name
    (`exports_for`), and this route says what the store knows in the meantime.
    """
    # Each export is walked once per version of the file (`_EXPORT_LIVE`), not once per call.
    # A reading is one file AT ONE DATE: two runs whose moved files are one saved copy read it on their own days.
    live: Dict[Tuple[Path, str], Dict[str, "run_resolve.LiveReading"]] = {}
    held: List[List[Tuple[Path, str]]] = []
    for run in runs:
        files_of = run.export_files
        read: List[Tuple[Path, str]] = []
        for game, recorded in run.exports_by_game.items():
            path = files_of[game]
            try:
                # DATED BY WHEN THE RUN READ IT (`export_moment`): a file that stands in for a moved one keeps
                # that date, so an old reading is never read as newer than a sale.
                as_of = run_files.export_moment(run, game, recorded).isoformat(timespec="milliseconds")
                if (path, as_of) not in live:
                    readings = _EXPORT_LIVE.get(
                        path,
                        lambda p, run=run, game=game: run_resolve.live_of_export(
                            tcgcsv.read_export(p),
                            run_files.export_moment(run, game, p).isoformat(timespec="milliseconds"),
                        ),
                    )
                    # The held map carries the file's own date. A run that read it on another day dates a copy.
                    if next((reading.as_of for reading in readings.values()), as_of) != as_of:
                        readings = {sku: reading._replace(as_of=as_of) for sku, reading in readings.items()}
                    live[path, as_of] = readings
            except (OSError, ValueError, KeyError):
                continue
            read.append((path, as_of))
        held.append(read)
    # Runs over the same readings share one answer, so each distinct set is folded once.
    answers: Dict[frozenset, Dict[str, "run_resolve.LiveReading"]] = {}
    out: List[Dict[str, "run_resolve.LiveReading"]] = []
    for read in held:
        mine = frozenset(read)
        if mine not in answers:
            answers[mine] = run_resolve.newest_readings([live[p] for p in mine])
        out.append(answers[mine])
    return out


# EACH EXPORT'S `Total Quantity` PER SKU, WALKED ONCE PER VERSION OF THE FILE. The held map is a function of
# the file alone (its rows and its own time, `cli/runs.export_moment` of the file itself), so it holds no store,
# corpus or run state: a run's own date for a moved file goes onto a copy (`_run_live_by_sku`). About
# 12,000 `LiveReading`s an export, 5 MB over the owner's four exports. THE MAP IS SHARED and never edited.
_EXPORT_LIVE = files.FileMemo()


def _catalog_rows(
    tables: Sequence[Tuple["run_files.Run", dict]], wanted: set
) -> "Dict[str, Tuple[tcgcsv.Row, str]]":
    """The export row for each wanted SKU, with the game whose catalogue named it.

    FOR THE SKUS A REVIEW ANSWER STAMPED AND NO TABLE CARRIES, and for nothing else: the
    caller passes the handful the ledger found, so the early return costs a screen with no
    such answers exactly nothing. On a store that has some, this is one parse per export the
    chosen runs recorded — the same files `_run_live_by_sku` reads, and the same refusal
    posture, since a file that has moved simply does not answer for its SKUs.

    FIRST FILE WINS, WALKING THE RUNS IN THE ORDER THE CALLER CHOSE THEM — ascending name
    order, which is ascending date, so the OLDEST export that still carries the SKU answers.
    That is deliberate and it is the conservative direction: the row is only ever used to
    compose a row for a card whose copies are on the shelf, and the newest reading of its
    PRICE is not here to be had — a SKU no table names is one no recent join priced. The row
    carries its own `TCG Market Price` cell and `#/pricing` draws the age of the run beside
    it, which is the existing sentence for "this reading is as old as its run".

    A SKU NO EXPORT NAMES IS SIMPLY ABSENT from the result, and the caller then draws no row
    for it. That is not a silent drop: the copies stay counted in `unreachable` and in the
    run's own `unsent`, and the operator's door is `Join again` — which is the one case where
    a re-join really is the answer, because the catalogue on hand does not describe the card.
    """
    found: "Dict[str, Tuple[tcgcsv.Row, str]]" = {}
    if not wanted:
        return found
    read: set = set()  # a path two runs share answers once: first file wins, so a second read adds nothing
    for run, _table in tables:
        if len(found) == len(wanted):
            break
        for game, path in run.export_files.items():
            if path in read:
                continue
            read.add(path)
            try:
                export = tcgcsv.read_export(path)
            except (OSError, ValueError, KeyError):
                continue
            for row in export.rows:
                sku = str(row.get(tcgcsv.SKU_COLUMN) or "")
                if sku in wanted and sku not in found:
                    found[sku] = (row, game)
    return found


def _places_moved(inventory: master.Inventory, places: Iterable[str]) -> Dict[str, Optional[str]]:
    """Table place -> where its card stands now, or None where it stands nowhere, for the `places` that no
    longer hold their card. A move leaves a marker at the place it left, and the card is one copy. A delete of
    the moved card leaves a marker that names no place. A deleted box, and the slide after a removed card,
    leave a place with no record."""
    moved: Dict[str, Optional[str]] = {}
    for place in places:
        at, card, seen = place, inventory.cards.get(place), {place}
        while card is not None and card.state == master.MOVED and card.moved_to and str(card.moved_to) not in seen:
            at = str(card.moved_to)
            seen.add(at)
            card = inventory.cards.get(at)
        if card is None or card.state == master.MOVED:  # no card there, or the walk ended on a marker
            moved[place] = None
        elif at != place:
            moved[place] = at
    return moved


def _unsent_ledger(
    inventory: master.Inventory,
    tables: Sequence[Tuple["run_files.Run", dict]],
    order_ledger: "order_store.Ledger",
    down: Set[str],
    closed: Callable[[str], bool],
    leaves: Callable[[master.Card], Optional[str]],
) -> UnsentLedger:
    """THE ARITHMETIC `emit` DOES, DONE HERE SO THE SCREEN AGREES WITH THE PRESS
    (D156).

    `pricing.json` froze `add_to_quantity`, `committed` and `copies_out` at the moment of the
    JOIN, and every emit since has moved what they describe: a run emitted under the old
    standing cap of four wrote `add 4 · backstock 3` and closed, and the three copies it held
    back went on reading `4 of 7` on every later visit while `emit` — which re-derives the
    join against the live store — would have offered exactly those three. Measured on the
    owner's store on 2026-09-11: 387 copies across 138 SKUs sat in runs this screen no longer
    opened, and every one of them drew a figure the press disagreed with.

    IT IS `cli/resolve.py`'s OWN FUNCTIONS AND NOT A RESTATEMENT OF THEM. `_live_by_sku`
    reads each run's recorded export the way `load` reads it and keeps the NEWEST reading of
    a SKU across every file, which is D87's rule; `_copies_out` answers what TCGplayer holds
    per SKU off that reading and the store's own; `pipeline/sendguard.py:unsent` takes that off
    the copies `on_hand_keys` names, as `SkuMatch.unsent` does (D147). A copy in a
    TERMINAL state is off the pool by the same arm `load` uses for one. Nothing here is a third
    implementation of the claim, which is what would have let the two figures drift again.

    ONE READING PER SKU AND ONE `_copies_out`, WHERE THE SEND RESOLVES ONE PER LEG. That
    function walks every listing the store holds with two queries each — measured at 0.9s
    per call on the owner's 492 listings — and ten legs would put nine seconds in front of
    every reload. The newest reading is what `Listing.live_reading` would have picked inside
    each leg anyway; the one shape where the two answers differ is two legs of one SKU whose
    OLDER export read higher than the newer, where `pipeline/merge.py:_merged_match` keeps
    the larger and calls that a stand-in in its own words. On a store that reconciles, the
    store's reading is newer than both files and the case does not arise.

    A COPY STAMPED SINCE THE JOIN IS COUNTED, because the send counts it. A review answer
    writes `sku` onto a record after `pricing.json` was written, and `load` adopts that
    identity on the next resolve; so a SKU's positions here are the tables' union PLUS every
    copy on hand carrying the SKU whose `run` is one of these runs. Measured on the owner's
    store: 74 copies across the ten joinable runs were in no table and in the press.

    THE CALLER HAS PUT EACH TABLE PLACE WHERE ITS CARD STANDS NOW (`_follow_table_cards`), with no photograph
    hashed (D36). NO CAP IS SPENT HERE. This previews the worklist; `--cap` and a row's own quantity are asked for
    at the press and spent there (D7).

    A TABLE PLACE IS NOT ALWAYS A COPY OF ITS SKU. A card that carries another SKU counts under that one
    alone. A moved card is followed to where it stands, and a place with no record holds no copy
    (`_places_moved`). A card with no SKU counts only at a place that names it, or where the run that names its
    place read it. A card the send leaves in Review (`leaves`, `cli/resolve.py` `send_leaves`) is in no pool.

    ONE `_cards_by_sku` READ FOR THE WHOLE FUNCTION. Every per-SKU
    walk below — the orphan scan that used to be `distinct("sku")` plus a `copies_on_hand`
    loop, the on-screen fold-through's own `copies_on_hand` loop, and `_copies_out`'s
    own internal per-SKU reads — shares the SAME one-pass dict, built once
    here and handed down, rather than each re-walking `cards` on its own.
    """
    by_sku = run_resolve._cards_by_sku(inventory)
    positions: Dict[str, "OrderedDict[str, None]"] = OrderedDict()
    per_run: Dict[str, Dict[str, set]] = {}
    readings: Dict[str, "run_resolve.LiveReading"] = {}
    # sku -> the newest table's export row, which a copy's read is judged against.
    listed_as: Dict[str, dict] = {}
    # (run, sku, place) of every place a table names.
    named: List[Tuple[str, str, str]] = []
    # (place, cid) of every place that names the card its table was made from.
    made_from: Set[Tuple[str, str]] = set()
    for run, table in tables:
        per_run.setdefault(run.name, {})
        for row in table.get("skus") or []:
            if not isinstance(row, dict):
                continue
            sku = str(row.get("sku") or "")
            if not sku:
                continue
            if isinstance(row.get("row"), dict):
                listed_as[sku] = row["row"]
            for at in row.get("positions") or []:
                if not isinstance(at, dict) or at.get("box") is None or at.get("index") is None:
                    continue
                spot = master.position_key(int(at["box"]), int(at["index"]))
                named.append((run.name, sku, spot))
                if at.get("cid"):
                    made_from.add((spot, str(at["cid"])))
    # What the store says about each card that carries a SKU. A table place outside it holds a marker, a card
    # with no SKU, or no record.
    carried = {row.key: _Known(owner, row.state) for owner, rows in by_sku.items() for row in rows}
    moved = _places_moved(inventory, {key for _, _, key in named if key not in carried})
    left: Dict[str, Set[str]] = {}
    for name, sku, key in named:
        place = moved.get(key, key)
        other = place is not None and place in carried and carried[place].sku != sku
        if place != key or other:
            left.setdefault(sku, set()).add(key)
        if place is None or other or place in down:
            continue
        positions.setdefault(sku, OrderedDict())[place] = None
        per_run[name].setdefault(sku, set()).add(place)
    on_screen = set(per_run)

    # ------------------------------------------------------------------------------------
    # A SKU NO TABLE CARRIES IS STILL THIS STORE'S COPY (the review answer's fold-through).
    #
    # The union below used to iterate `positions` — the SKUs some run's `pricing.json`
    # already names — so a review answer only counted when a SIBLING copy of the same card
    # had resolved at join time. A card whose answer named a SKU no table carried had no row
    # to be counted onto, and so appeared on `#/pricing` nowhere at all: the operator
    # answered it by hand and the only way to make it reachable was to press Join again on
    # another screen, which is the chore the owner named — *"after finishing review queue
    # having to do 'join' again, is so fucking unintuitive."*
    #
    # Measured on the owner's store 2026-09-12: of 489 hand-answered copies still on hand,
    # 458 carried a SKU some table names and folded through already; **31 copies across 17
    # SKUs carried one no table names** and were invisible. Three runs held them —
    # `2026-08-29-box1-01` 18, `2026-09-01-box5-01` 9, `2026-09-11-box1-01` 4.
    #
    # `by_sku` IS ALREADY ONE FULL PASS OVER `cards`, so "every SKU
    # any card carries" is just its key set — no second `distinct("sku")` scan, and no
    # `copies_on_hand` call per orphan SKU either, since `by_sku` already carries every row
    # (state, box, index, run) that call would have re-read from the store. The orphan set
    # is tiny by construction — it is the answers a join has not seen yet.
    orphans: List[str] = sorted(sku for sku in by_sku if sku not in positions)
    for sku in orphans:
        for row in by_sku.get(sku, ()):
            if row.state in master.TERMINAL_STATES or row.run not in on_screen or row.key in down:
                continue
            positions.setdefault(sku, OrderedDict())[row.key] = None
            per_run[row.run].setdefault(sku, set()).add(row.key)
    # ------------------------------------------------------------------------------------

    # THIS LEG'S READING FOR THIS LEG'S OWN SKUS, AFTER THE ORPHANS ARE IN. Narrowed before
    # anything walks it — a Filtered Export names ~10,000 SKUs and a per-SKU answer does not
    # depend on the other 9,800 — and folded newest-wins per SKU across legs, which is
    # `_live_by_sku`'s own rule across the files of one run. It reads `per_run` rather than a
    # local because the orphan pass above may have added SKUs to this leg since the tables
    # were walked, and a reading this loop skipped would leave `_copies_out` answering off
    # the store alone for a SKU whose own export reports it.
    live_by_run = _run_live_by_sku([run for run, _table in tables])
    for (run, _table), live in zip(tables, live_by_run):
        for sku in per_run.get(run.name) or {}:
            reading = live.get(sku)
            if reading is None:
                continue
            held = readings.get(sku)
            if held is None or master.newer_stamp(reading.as_of, held.as_of):
                readings[sku] = reading

    for sku in list(positions):
        for row in by_sku.get(sku, ()):
            if row.state in master.TERMINAL_STATES:
                continue
            if row.run in on_screen and row.key not in positions[sku] and row.key not in down:
                positions[sku][row.key] = None
                per_run[row.run].setdefault(sku, set()).add(row.key)

    bought = run_resolve.bought_copies(
        inventory, order_ledger, run_resolve.read_times(inventory, readings), skus=positions, by_sku=by_sku
    )
    held_out, live_out = run_resolve._copies_out(inventory, readings, by_sku=by_sku, bought=bought)
    # What the store says about each table key: its card's SKU and state. `carried` already holds
    # every SKU-bearing card, so the per-key `cards.get` is kept only for one it cannot describe
    # (no SKU, or no such card). A key with no card is left out.
    known: Dict[str, object] = {}
    for keys in positions.values():
        for key in keys:
            card = carried.get(key) or inventory.cards.get(key)
            if card is not None:
                known[key] = card
    # A COPY THE SEND LEAVES IN REVIEW IS IN NO ROW AND NO COUNT (`cli/resolve.py` `send_leaves`). Nor is a card
    # with no SKU that is not the table's: a removed card slid it there, and the table named another card. The
    # table's own card whose read disputes the listing stays, so its row says why, below.
    stood_at = {now: at for at, now in moved.items() if now}
    no_listing: Dict[str, Dict[str, str]] = {}
    # sku -> the keys taken out here. They leave every run's own copies where `matched` is built below.
    taken: Dict[str, Set[str]] = {}
    for sku, keys in positions.items():
        for key in list(keys):
            card = known.get(key)
            if card is None or card.sku:
                continue
            why = leaves(card)
            # The card the place names, else (a place that names none) one that a table naming the place read.
            own_place = (key, card.cid) in made_from or key in per_run.get(card.run or "", {}).get(sku, ())
            if own_place and (
                why is None
                or (sku in listed_as and join.read_holds_back(card, False, partial(closed, key), listed_as[sku]))
            ):
                continue
            del keys[key]
            taken.setdefault(sku, set()).add(key)
            # BY THE PLACE THE TABLE NAMES, which is what a row draws: a moved card's table place is its old one.
            at = stood_at.get(key, key)
            if why is None:
                left.setdefault(sku, set()).add(at)
            else:
                no_listing.setdefault(sku, {})[at] = why
    stamped = {
        sku: {row.key for row in rows if master.is_on_hand(row)} for sku, rows in by_sku.items()
    }
    matched = {
        name: {
            sku: sendguard.on_hand_keys(
                (), known, [key for key in keys if key in known and key not in taken.get(sku, ())], sku
            )
            for sku, keys in mine.items()
        }
        for name, mine in per_run.items()
    }
    # THE SAME SETS BY SKU, BUILT ONCE: what one SKU's copies are read off, here and in `UnsentLedger.own`.
    holders: Dict[str, Dict[str, Set[str]]] = {}
    for name, mine in matched.items():
        for sku, keys in mine.items():
            holders.setdefault(sku, {})[name] = keys
    # THE STAMPED COPIES store-wide, PLUS every unstamped copy a table resolved to the SKU, under
    # the same resolution. A card is on hand under one SKU only: stamped, or unstamped and drawn.
    on_hand = {sku: len(keys) for sku, keys in stamped.items()}
    # A STOOD-DOWN COPY IS STILL ON THE SHELF, and is in no pool a press can send from (D37).
    stamped = {sku: keys - down for sku, keys in stamped.items()}
    for sku in positions:
        drawn = set().union(*holders.get(sku, {}).values())
        unstamped = drawn - stamped.get(sku, set())
        if unstamped:
            on_hand[sku] = on_hand.get(sku, 0) + len(unstamped)

    # A COPY THE SEND WILL HOLD BACK IS NOT READY (`cli/cmd_emit.py` `_withhold_disputed`), and leaves the pool as
    # it does there. A card with no SKU is not in `by_sku`; the walk over `known` above already read it.
    bound = {row.key: (owner, row) for owner, rows in by_sku.items() for row in rows}
    disputed: Dict[str, Set[str]] = {}
    for sku, cells in listed_as.items():
        drawn = set(positions.get(sku, ()))
        held: Set[str] = set()
        # THE POOL IS EVERY RUN'S (D147), so a copy that carries the SKU is judged wherever it stands, on a table or not.
        for key in stamped.get(sku, set()) | drawn:
            owner, card = bound.get(key) or (None, inventory.cards.get(key))
            # A CARD THAT CARRIES ANOTHER SKU IS NOT THIS ROW'S COPY (`sendguard.on_hand_keys`), so it holds nothing here.
            if card is None or not master.is_on_hand(card) or owner not in (None, sku):
                continue
            if join.read_holds_back(card, owner == sku, partial(closed, key), cells):
                held.add(key)
        if not held:
            continue
        stamped[sku] = stamped.get(sku, set()) - held
        runs_holding = holders.get(sku, {})
        for name in runs_holding:
            runs_holding[name] = matched[name][sku] = runs_holding[name] - held
        if held & drawn:
            disputed[sku] = held & drawn
    ledger = UnsentLedger(
        stamped=stamped, matched=matched, holders=holders, by_run={}, held_out=held_out, live_out=live_out,
        on_hand=on_hand, bought=bought, disputed=disputed, left=left, no_listing=no_listing,
    )
    for name, mine in matched.items():
        ledger.by_run[name] = sum(ledger.unsent(sku, [name]) for sku in mine)
    return ledger


def _bought_for_row(
    answer: Optional["order_store.Bought"], on_hand: int, name: Optional[str]
) -> Tuple[int, List[dict]]:
    """A worklist row's `bought` count and the orders that hold those copies, oldest first, never
    more than are on hand. The order rows are the send card's `sold_unpulled_orders` shape."""
    left = on_hand
    holders: List[dict] = []
    for order, copies in () if answer is None else answer.orders:
        take = min(copies, left)
        if take <= 0:
            break
        left -= take
        holders.append({"key": order.key, "buyer": order.buyer, "names": [name], "copies": take})
    return on_hand - left, holders


class _Known(NamedTuple):
    """A card's SKU and state, as far as `on_hand_keys` reads them."""

    sku: str
    state: str


def _on_hand_by_run(inventory: master.Inventory, runs: Iterable[str]) -> Dict[str, int]:
    """run name -> how many of its cards this store still HOLDS, for exactly the run names
    the caller passes.

    THE FIGURE A WARNING ABOUT A RUN HAS TO CARRY, and the reason it is counted off the
    CARDS rather than off the run directory: a run's `identifications.json` records what was
    read, and what a stranded run is withholding is what is still on a shelf — which is
    smaller every time one of its cards sells and is zero once its drawer is deleted.
    Measured on the owner's store: `2026-08-29-box1-01` read 133 cards and holds 99.

    SOLD AND RETIRED ARE NOT ON HAND and are not counted; a buried record is not in this
    table at all (D134).

    `runs` IS THE CALLER'S OWN LIST OF NAMES TO COUNT, not a set this
    function discovers by asking the whole `cards` table which runs exist — every caller
    already knows this list before calling (it is the joined-run directory listing
    `do_pipeline_worklist` builds anyway), so asking the whole `cards` table which runs
    exist and then counting each is strictly more work than counting the runs the caller
    was already going to look at. `cards.select(("state",), run=name)` reads one indexed
    column once per held state, and builds no card objects (D88). `cards.run` has no
    index, so one query per named run was one table scan per run.
    """
    named = set(runs)
    counts: Dict[str, int] = {}
    for state in master.STATES:  # two held states, two scoped reads, whatever the run count
        if state in master.TERMINAL_STATES:
            continue
        for _key, (run,) in inventory.cards.select(("run",), state=state):
            # A RUN HOLDING NOTHING IS ABSENT RATHER THAN ZERO: a caller drops a false alarm
            # without dropping a card, and `counts.get(name)` returning `None` is a different
            # signal than `0`.
            if run in named:
                counts[run] = counts.get(run, 0) + 1
    return counts


def _review_holds(sku: Optional[str], reason: str) -> bool:
    """Whether an open Review question holds its card off a send: the card has no listing, or a send withholds it
    by its name (a warning on a listed card does not stop its send)."""
    return not sku or reason == routing.NAME_DISPUTED


def _held_by_review(inventory: master.Inventory, owed: list) -> Set[str]:
    """The names of the cards among Review's `owed` entries that Review holds off a send (`_review_holds`).

    It takes the columns `_on_hand_by_run` took, so on the worklist it costs no read of its own."""
    asked = {str(entry.position): entry.reason for entry in owed}
    held: Set[str] = set()
    for state in master.STATES:
        if state in master.TERMINAL_STATES:
            continue
        for key, (sku, cid) in inventory.cards.select(("sku", "cid"), state=state):
            if key in asked and cid and _review_holds(sku, asked[key]):
                held.add(cid)
    return held


def _follows_its_cards(directory: Path, snapshot: Optional[Snapshot], reads: Optional[_PricingReads] = None) -> bool:
    """True when a run over a disowned drawer still finds its cards by photograph (D262).

    Such a run prices and sends like any other: `realign` re-binds it to wherever its cards
    stand now. A run that already has a joined rescue stays out (the caller checks), because
    the rescue run holds those same cards and counting both would send them twice (D86).
    """
    if snapshot is None:
        return False
    try:
        run = _opened(directory, reads)
        rebound, moved, _, _ = run_resolve.realign(
            run.read_identifications(), snapshot.inventory, run
        )
        # THE JOIN'S OWN VERDICT, so this screen and the send cannot disagree about one run.
        run_resolve.refuse_reallocated(rebound, snapshot.inventory, run)
    except (run_files.RunError, OSError, ValueError):
        return False
    return bool(moved)


def _follow_positions(
    directory: Path, pricing: dict, snapshot: Optional[Snapshot], reads: Optional[_PricingReads] = None
) -> None:
    """Re-address a table's stored positions for a run over a disowned drawer (D262).

    The table was written when its cards were in the old drawer, and a slot there is now a
    foreign card (or nothing). Each position moves to where its photograph is now, and a card
    that is on no shelf is dropped, so the copy count and the photos are the moved cards' own.
    A run whose drawer is its own is left exactly as stored.
    """
    try:
        if snapshot is None:
            snapshot = Store().read()
        run = _opened(directory, reads)
        payload = run.read_identifications()
        if not run_resolve.disowned_boxes(payload, snapshot.inventory, run):
            return
        _, moved, departed, _ = run_resolve.realign(payload, snapshot.inventory, run)
    except (run_files.RunError, files.StoreError, OSError, ValueError):
        return
    gone = set(departed)
    for entry in pricing.get("skus") or []:
        if not isinstance(entry, dict):
            continue
        kept = []
        for at in entry.get("positions") or []:
            key = f"{at.get('box')}/{at.get('index')}"
            if key in gone:
                continue
            if key in moved:
                box, _, index = moved[key].partition("/")
                at["box"], at["index"] = int(box), int(index)
            kept.append(at)
        entry["positions"] = kept
        if "copies" in entry:
            entry["copies"] = len(kept)


def _removals_since(removal_lines: Callable[[], List[dict]], written: float) -> List[dict]:
    """The `removed` and `renumbered` lines stamped after `written`, a file's time, oldest first."""
    return [
        line for line in removal_lines()
        if (stamp := clock.parse(line.get("at"))) is not None and stamp.timestamp() > written
    ]


def _row_card(inventory: master.Inventory, key: str, record: dict, since: List[dict]) -> Optional[master.Card]:
    """The card a run's row was read from, wherever it stands now, or None. A row that holds a `cid` names the
    card by it. A row with none is read where the removals in `since` put its place (`store/queues.py`
    `place_now`), or where that card moved to, and the card there must still hold the row's photograph. `since`
    is the removal lines written after the run's answers were saved."""
    if record.get("cid"):
        found = inventory.cards.where(cid=record["cid"])
        return found[0] if found else None
    digest = record.get("photo_sha256")
    if since and "/" in key:  # a row with no position is keyed by its file name
        key = queues.place_now(since, key)
        if key is None:
            return None
    moved_to, broken = run_resolve.follow_moved(inventory, key, digest)
    card = None if broken else inventory.cards.get(moved_to or key)
    if card is None:
        return None
    named = {digest, photos.digest_of(Path(str(record.get("photo") or "")).stem)} - {None}
    return card if card.photo == record.get("photo") or photos.digest_of(card.cid) in named else None


def _answered(record: dict) -> bool:
    """Whether a run's row holds an answer. An error row and an empty slot hold none. `no_reading` is a card that
    was identified and keeps no reading (`cli/resolve.py` `store_payload`)."""
    return bool(record.get("identification")) or record.get("status") == "no_reading"


def _read_card_ids(directory: Path, manifest: dict) -> Set[str]:
    """The names of the cards a joined run read: those of its answered rows. A card that it sent and holds no
    answer for is not one. A store-backed run has no answers file and read what its manifest records
    (`_run_card_ids`). Empty where the file cannot be read, so its cards stay counted."""
    answers = directory / run_files.IDENTIFICATIONS
    if not answers.is_file():
        return set(_run_card_ids(directory, manifest))
    ids: Set[str] = set()
    try:
        for record in (files.read_json(answers).get("cards") or {}).values():
            if not _answered(record):
                continue
            if record.get("cid"):
                ids.add(str(record["cid"]))
            else:
                photo = photos.digest_of(Path(str(record.get("photo") or "")).stem)
                ids |= {record.get("photo_sha256"), photo} - {None, ""}
    except Exception as exc:  # noqa: BLE001 — a damaged run file never stops the pricing screen
        files.log_cause("run cards", exc)
    return ids


def _follow_table_cards(pricing: dict, snapshot: Snapshot, table: Path) -> None:
    """A PLACE IN A TABLE COUNTS ONLY THE CARD THE TABLE WAS MADE FROM. A removed card slides another into a
    place, and a move can fill it. So each position of this caller's own copy of the table goes to where that
    card stands now, and a position whose card is gone is dropped.

    A position that names its card (`cid`, written by the join) is found by it. One that names none goes where
    the removals made since `table` was written took it (`store/queues.py` `place_now`). That time is the
    file's change time: the join dates the modification time to its export. A copy or a restore of the file
    moves the change time later, so a removal made before that is not followed.

    It reads the cards at the places at once, and asks by `cid` only for the places that hold another card. The
    removal lines are read only for a table with a position that names no card."""
    inventory = snapshot.inventory
    entries = [entry for entry in pricing.get("skus") or [] if isinstance(entry, dict)]
    aimed: List[Tuple[dict, str, str]] = []  # (position, place, cid)
    unnamed: List[Tuple[dict, str]] = []  # (position, place)
    for entry in entries:
        for at in entry.get("positions") or []:
            if not isinstance(at, dict) or at.get("box") is None or at.get("index") is None:
                continue
            place = master.position_key(int(at["box"]), int(at["index"]))
            if at.get("cid"):
                aimed.append((at, place, str(at["cid"])))
            else:
                unnamed.append((at, place))
    inventory.cards.load(place for _, place, _ in aimed)
    away: List[Tuple[dict, str]] = []
    for at, place, cid in aimed:
        card = inventory.cards.get(place)
        if card is None or card.cid != cid:
            away.append((at, cid))
    went: List[Tuple[dict, Optional[str]]] = []  # (position, where its card stands now)
    if away:
        stands = {
            cid: place for place, (cid,) in inventory.cards.select_in(("cid",), "cid", [cid for _, cid in away])
        }
        went = [(at, stands.get(cid)) for at, cid in away]
    if unnamed:
        since = _removals_since(snapshot.removal_lines, table.stat().st_ctime)
        went += [(at, now) for at, place in unnamed if (now := queues.place_now(since, place)) != place]
    if not went:
        return
    gone: Set[int] = set()
    for at, now in went:
        if now is None:
            gone.add(id(at))
        else:
            box, _, index = now.partition("/")
            at["box"], at["index"] = int(box), int(index)
    for entry in entries:
        if not entry.get("positions"):
            continue
        kept: Dict[tuple, dict] = {}
        for at in entry["positions"]:
            if id(at) not in gone:
                kept.setdefault((at.get("box") or 0, at.get("index") or 0), at)
        entry["positions"] = [kept[spot] for spot in sorted(kept)]
        if "copies" in entry:
            entry["copies"] = len(kept)


def _unreachable(
    inventory: master.Inventory, review_count: int, root: Path, manifests: Optional[Dict[Path, dict]] = None,
    removal_lines: Callable[[], List[dict]] = list,
) -> dict:
    """The copies NO worklist can offer, named rather than left out (`CLAUDE.md`: never
    silently drop a card). Each figure is a door to the screen that can move it.

    `captured` has never been identified — `#/runs` is the press. `in_review` is waiting on
    a person at `#/review`. `unjoined` is identified and never joined, run by run, and
    `reallocated` is a run over a drawer whose number was deleted and reused (D36), which
    no join can reach and which is left out of the union above for exactly that reason —
    counted here, it would offer the NEW drawer's cards under the OLD run's identities.

    A REALLOCATED RUN'S COUNT IS DISCHARGED BY ITS OWN RESCUE. `banchi rescue` (D36's own
    repair) re-addresses a stranded run's cards to a new, joinable run over the drawer they
    are actually in — the fix this row's tooltip sends the operator to — but it never edits
    the stranded run's manifest or the store's `cards.run` column, so a naive on-hand count
    would go on reporting the same cards forever. The caller subtracts every JOINED rescue's
    `rescued_cards` from the stranded run's on-hand figure (summed, because a run can be
    rescued more than once) and names the rescue(s) in `rescued_by`. An UNJOINED rescue does
    not subtract: its cards are not on any worklist yet, so the stranded count must not drop
    until the rescue itself has joined.

    EVERY ROW CARRIES A CARD COUNT, BECAUSE A RUN IS NOT A QUANTITY. Both lists were drawn
    as a number of RUNS, so `2 runs over a deleted box` read identically whether the store
    was withholding nothing or was withholding a hundred sellable cards — and on the
    owner's machine it was saying both at once: `2026-08-22-box1-03` has 0 cards left on
    hand and `2026-08-29-box1-01` has 99, all identified and all carrying a SKU. The
    operator could not tell the false alarm from the real stranded stock.

    AN UNJOINED RUN COUNTS A CARD ONLY WHEN IT IS MISSING: the run read it, it is on hand now and no
    joined run read it (`_read_card_ids`). A card that two unjoined runs hold counts once, in the first.
    A run with none is not listed, and a listed one carries `match_problem`, why its last match stopped.
    `manifests` is every run's manifest in name order, from a caller that has read them. `removal_lines` is
    the store's (`store/session.py` `Snapshot`), for a row that names no card (`_row_card`).
    Where a run's file cannot be read, the cause is logged and the cards the run is recorded to hold
    (`_run_card_ids`) are counted in place of its rows, so none of them leaves the line.
    """
    if manifests is None:
        manifests = {
            entry: _manifest(entry)
            for entry in sorted(root.iterdir())
            if entry.is_dir() and (entry / run_files.MANIFEST).is_file()
        }
    held: List[Tuple[Path, Set[str]]] = []  # each unjoined run, and the cards it read that are on hand
    for entry, manifest in manifests.items():
        if manifest.get("joined") or _live_pid(entry) is not None:
            continue
        cids: Set[str] = set()
        try:
            run = run_files.open_run(entry)
            rows = run.read_identifications().get("cards") or {}
            since: List[dict] = []
            # A store-backed run's rows are the store's cards where they stand now: no removal is left to follow.
            if not run.store_backed and any(_answered(r) and not r.get("cid") for r in rows.values()):
                since = _removals_since(removal_lines, run.path(run_files.IDENTIFICATIONS).stat().st_mtime)
            for key, record in rows.items():
                if not _answered(record):
                    continue
                card = _row_card(inventory, key, record, since)
                if card is not None and master.is_on_hand(card):
                    cids.add(card.cid or key)
        except run_files.RunError:
            pass  # never identified, or its answers are not in: there is no row to count
        except (OSError, ValueError, AttributeError) as exc:
            files.log_cause("run cards", exc)
            recorded = sorted(_run_card_ids(entry, manifest))
            for _key, (cid, state) in inventory.cards.select_in(("cid", "state"), "cid", recorded):
                # A card still `captured` is already said by that figure.
                if state != master.CAPTURED and master.state_is_on_hand(state):
                    cids.add(cid)
        held.append((entry, cids))
    missing: Set[str] = set().union(*(cids for _entry, cids in held))
    # Newest first, so the walk ends as soon as every card is found in a joined run.
    for entry, manifest in reversed(list(manifests.items())):
        if not missing:
            break
        # The names a run holds are cheap and kept, so its rows are read only where it holds a missing card.
        if manifest.get("joined") and missing & _run_card_ids(entry, manifest):
            missing -= _read_card_ids(entry, manifest)
    unjoined: List[dict] = []
    for entry, cids in held:
        here = cids & missing
        if not here:
            continue
        missing -= here
        problem = _match_problem(entry)
        unjoined.append({"run": entry.name, "cards": len(here), **({"match_problem": problem} if problem else {})})
    return {
        "captured": inventory.counts().get(master.CAPTURED, 0),
        "in_review": review_count,
        "unjoined": unjoined,
        # filled by the caller, which is the one that walked the joined runs
        "reallocated": [],
    }


def _day_of(stamp: Optional[str]) -> Optional[str]:
    """A store stamp as its US Central day (ISO), or None. `suggest` counts whole days."""
    day = clock.day_of(stamp)
    return None if day is None else day.isoformat()


_MARKET_RANGES = ("month", "quarter")


def _market_on(summaries: Sequence, sku: str, day: str) -> Optional[str]:
    """The archived market on `day` (ISO) for `sku`: the `month` bucket that holds it, else the
    `quarter` bucket, else None, off that SKU's summary rows (`PriceArchive.summaries`). The window
    rule is `realized.bucket_on`'s: this only lifts the summary's points into the buckets it takes."""
    held = [
        Bucket(sku, 0, row.range, width, start, market, 0, 0, None, None, 0)
        for row in summaries
        if row.range in _MARKET_RANGES
        for start, market, width in row.points
        if start <= day  # both ISO dates: a window that starts after `day` cannot hold it, so no bucket is built
    ]
    found = realized.bucket_on(day, held)
    return found.market if found else None


def _live_wire(
    snapshot: Optional[Snapshot], book: "corpus.Corpus", images: "Optional[stockimages.StockImages]" = None
) -> List[dict]:
    """The worklist's `live` rows: one per SKU the newest live export lists with copies, each
    with its asking price, its last sale and the suggestion `suggest.review` gives it.

    EVERYTHING IS READ OFF DISK AND THE STORE; NOTHING IS FETCHED. The asking price is the newest
    live export's (`_newest_live_listing`), the market and the lowest price with shipping are the
    `readings` table's, and the last sale is what `cmd_reprice.last_sales` reads: the sold cards, and
    the sales a box delete keeps. A store that would not open answers no rows.

    Each row also carries the card's `name`, `set_name`, `market` and `low`, off that same `readings`
    row, the export row's `number` and `condition`, and `image_url`: the resolver's answer for the reading's set and the export row's game and
    number (`None` with no `images`, as on the unsent rows).

    `market_listed`, the market on the day it went live, is the price archive's bucket that holds
    `first_seen_live` (`_market_on`). A SKU with no such bucket leaves the market-moved trigger off.
    `do_send` rebuilds every kept suggestion through this same function.

    A row gains `sent_price` where its saved price went to TCGplayer and that asking price does not show it yet, or
    `sent_read` where TCGplayer was read after that press's publish wait (`send_routes.sent_prices`).
    """
    if snapshot is None:
        try:
            snapshot = Store().read()
        except (files.StoreError, OSError, ValueError, TypeError):
            return []
    live_name, live_now = _newest_live_listing()
    cells = _NEWEST_LIVE.get("cells") or {}
    last_sold = cmd_reprice.last_sales(snapshot.inventory)
    today = clock.central_day(clock.now()).isoformat()
    readings = snapshot.readings.entries

    def money(text: Optional[str]) -> Optional[Decimal]:
        try:
            return tcgcsv.parse_price(text or "")
        except ArithmeticError:
            return None

    skus = [sku for sku, (_, copies) in sorted(live_now.items()) if copies]
    # THREE KEYED READS FOR EVERY LISTING, NEVER THREE PER LISTING (T7 read budget, rule 8).
    readings.load(skus)
    snapshot.inventory.listings.load(skus)
    went_live = {
        sku: _day_of(getattr(snapshot.inventory.listings.get(sku), "first_seen_live", None)) for sku in skus
    }
    # THE ARCHIVE IS ASKED ONLY WHERE A FIGURE CAN COME OF IT: a market-on-the-day needs the day and a reading.
    archived = snapshot.archive.summaries([sku for sku in skus if went_live[sku] and readings.get(sku)], _MARKET_RANGES)

    listings = []
    for sku in skus:
        asking, _ = live_now[sku]
        reading = readings.get(sku)
        sold = _day_of(last_sold.get(sku))
        first_seen = went_live[sku]
        line, number, condition = cells.get(sku, ("", "", ""))
        set_name = reading.set_name if reading else None
        listings.append(
            {
                "sku": sku,
                "name": reading.name if reading else None,
                "set_name": set_name,
                "number": number,
                "condition": condition,
                "image_url": stock_image_url(
                    images, game_registry.game_for_product_line(line), set_name, number,
                    product_name=reading.name if reading else None,
                ),
                "live": True,
                "copies": live_now[sku][1],
                "asking": money(asking),
                "market": money(reading.market) if reading else None,
                "low": money(reading.low) if reading else None,
                "low_with_shipping": money(reading.low_with_shipping) if reading else None,
                "first_seen_live": first_seen,
                "market_listed": money(_market_on(archived[sku], sku, first_seen)) if sku in archived else None,
                "last_sold_at": sold,
            }
        )
    rows = worklist.live_rows(listings, book.policy_for(), today)
    # ONLY A ROW WITH A SAVED PRICE THE EXPORT DOES NOT SHOW asks the receipts, so most reads open none.
    asked = {
        row["sku"]: row["asking"]
        for row in rows
        if (answer := book.answers.get(row["sku"])) is not None
        and isinstance(answer.value, str)
        and answer.value != row["asking"]
    }
    from server import send_routes

    read_at = None if live_name is None else readings_walk.live_export_at(live_name)
    sent, past = send_routes.sent_prices(asked, read_at)
    for row in rows:
        if row["sku"] in sent:
            row["sent_price"] = sent[row["sku"]]
        if row["sku"] in past:
            row["sent_read"] = past[row["sku"]]
    return rows


def do_pipeline_worklist(wanted: Sequence[str], images: Optional["stockimages.StockImages"] = None) -> dict:
    """`GET /pipeline/pricing` — one pricing worklist over several runs (D86), and since
    D156 the standing list of EVERY COPY THE STORE HOLDS THAT TCGPLAYER
    DOES NOT, across every joined run.

    `images`, WHEN GIVEN, ADDS ONE MORE FIELD TO EVERY MERGED ROW: `image_url`
    (`D301`). `None` — every direct call this module's own harness tests make —
    answers `image_url: null` on every row and opens no socket; `server/capture_server.py`'s
    HTTP dispatch passes `STOCK_IMAGES`, the one instance this process keeps, so its
    in-process cache is actually worth having. See that module's own header for the tcgcsv
    and vendored-Pokemon walk this resolves through, and D16 for why a route that can now
    reach `tcgcsv.com` says so here in as many words.

    THE WORKLIST SPANS RUNS, AND SO DOES THE ANSWER. D180's resolution — a send is a cart of
    boxes and a run is still one box, because a run carries a reading that is a property of
    what is in the drawer — stays true of the READING. What this route adds is a VIEW across
    runs; the answer is the corpus's (D86, amended), and there is one write, `PUT /pricing`,
    whatever is on screen.

    WHAT "OPEN" MEANS WIDENED, AND THAT IS THE WHOLE OF THE UNSENT WORKLIST. A run was open
    while `emit` would still refuse it or had never run; a run that had emitted and been
    answered closed, and every copy it had held back — under the old standing cap of four,
    or under a `--cap` or a per-card quantity since — closed with it. The operator's words:
    *"the only time it's intuitive to push supply is right when pricing a run, which
    shouldn't be the case."* A run is open now while it OWES something OR HOLDS AN UNSENT
    COPY, `roster[].unsent` says how many, and the default landing — no `?run=` — is
    therefore every copy anywhere in the store that can still go out, priced where prices
    are decided and sent by the press that already writes one file across runs
    (`POST /pipeline/emit`). `owes` itself is untouched: it is still emit's own refusal
    vocabulary plus "never emitted", which is what Home's "runs to price" counts.

    AND THE FIGURES ARE LIVE. Every merged row's `add_to_quantity`, `committed`, `copies_out`
    and `listing` are re-derived against the store as it stands by `_unsent_ledger`, which
    is `cli/resolve.py`'s own arithmetic and not a copy of it; the stored table's figures are
    the join's record and are not served. `claimed_add` keeps what the runs' tables SAY, so
    `over_cap` still names a table the press disagrees with.

    WHY A ROUTE RATHER THAN N FETCHES FROM THE CLIENT. Two reasons and the second is the one
    that matters. The default landing is every open run, which on this machine is eight tables
    totalling ~909KB — eight round trips before a screen draws. And two tables fetched either
    side of a `join` describe different worlds: `do_pipeline_pricing` already spends a
    paragraph on why its own two files are read together, and a client-side union would
    reintroduce exactly that straddle between runs instead of within one.

    `?run=` REPEATS RATHER THAN CARRYING A COMMA LIST — `/trends` and `/scope`'s rule, for
    their reason: a comma inside a value is indistinguishable from the separator. With none,
    the handler picks every OPEN run itself; see `_run_is_open`. An explicitly named run is
    taken whether or not it is open, because a screen asking for a specific run has already
    answered the question this filter exists to answer.

    IT IS A READ AND IT PRESSES NOTHING. No child, no socket, no write — the same posture as
    `do_pipeline_pricing`, whose per-run table (`_run_table`) and pricing this shares rather than
    re-implementing. It answers no run's `decisions` and no held-market figure, so it works out neither.
    A run that refuses (never joined, unreadable table) is REPORTED in
    `skipped` and does not take the others down with it: an operator whose eight-run worklist
    would not draw because one directory is half-written is worse off than one who is told
    which directory that is. A run over a REALLOCATED drawer (D36) is skipped the same way,
    under `box_reallocated`, whether or not it was asked for: the send refuses it outright,
    and its positions now belong to another drawer's cards.
    """
    root = files.runs_dir()
    if not root.is_dir():
        # A CORPUS THAT CANNOT BE READ IS SAID, NEVER REPLACED BY THE DEFAULT POLICY: the owner's
        # settings decide which listing is a suggestion, so defaults would draw a guess.
        # THE TICKS' DIGEST IS TAKEN BEFORE THEY ARE READ, so a write between the two reads is one the screen reads again.
        ticks_revision = corpus.ticks_revision()
        try:
            live, unreadable = worklist.with_ticks(_live_wire(None, corpus.Corpus.read(), images), corpus.read_ticks()), {}
        except (decisions.MalformedDecisions, ValueError):
            live, unreadable = [], {"error": "corpus_unreadable"}
        return {
            **unreadable,
            "runs": [],
            "skus": [],
            "roster": [],
            "skipped": [],
            "asked": list(wanted),
            "threshold": None,
            "floor": None,
            "unreachable": {"captured": 0, "in_review": 0, "unjoined": [], "reallocated": []},
            "live": live,
            "ticks_revision": ticks_revision,
            "unticked": _unticked(),
            "unticked_suggestions": _unticked(typed=False),
        }

    names = _box_names()
    asked = [str(name) for name in wanted if str(name).strip()]

    # EVERY JOINED RUN AND WHAT IT STILL OWES — the picker's own list, and deliberately not
    # the worklist's. The picker has to draw runs that are NOT loaded (that is what makes it a
    # picker), and it has to say which of them are worth loading. One pass, reusing the reads
    # the chooser below needs anyway.
    read_book: Optional["corpus.Corpus"] = None
    try:
        read_book = book = corpus.Corpus.read()
    except (decisions.MalformedDecisions, ValueError):
        # A CORPUS THAT CANNOT BE PARSED MUST NOT BLANK THE SCREEN — the operator has to be
        # able to SEE the file that is wrong. Every run then reads as owing an answer, which
        # is the honest reading of "nobody can tell what has been answered".
        book = corpus.Corpus()

    # THE STORE, ONCE, FOR EVERYTHING BELOW THAT COUNTS A COPY. Lock-free like every other
    # read on this route: a screen must not serialise behind a running `./banchi join`.
    try:
        snapshot: Optional[Snapshot] = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError):
        snapshot = None
    reads = _PricingReads(snapshot, read_book)

    # JOINED RUN NAMES, COLLECTED ONCE BEFORE THE MAIN LOOP. This is
    # the SAME `joined` filter the main loop below applies — reading each manifest once here
    # and caching it, so the loop reuses the parsed dict instead of re-reading the file a
    # second time per run. `_on_hand_by_run` then counts exactly these runs rather than
    # discovering every run that exists in the store through a filter-less scan.
    manifests_by_entry: Dict[Path, dict] = {}
    joined_names: List[str] = []
    # A STRANDED RUN'S CARDS, RE-ADDRESSED — keyed by the run `banchi rescue` was RUN
    # AGAINST, never by the rescue's own name. `rescue` never edits the stranded run's
    # manifest or the store's `cards.run` column (it derives a SECOND run, D36's own repair),
    # so nothing else here can see a rescue happened; this is the one place that collects it.
    # ONLY A JOINED RESCUE DISCHARGES THE COUNT: an unjoined rescue has not put its cards on
    # any worklist yet, so the stranded figure must not drop until it has.
    rescues_by_stranded: Dict[str, List[dict]] = {}
    for entry in sorted(root.iterdir()):
        if not entry.is_dir() or not (entry / run_files.MANIFEST).is_file():
            continue
        manifest = _manifest(entry)
        manifests_by_entry[entry] = manifest
        if manifest.get("joined"):
            joined_names.append(entry.name)
            stranded = manifest.get(cmd_rescue.RESCUED_FROM)
            if stranded:
                rescues_by_stranded.setdefault(str(stranded), []).append(
                    {"run": entry.name, "cards": int(manifest.get("rescued_cards") or 0)}
                )

    on_hand = (
        None if snapshot is None else _on_hand_by_run(snapshot.inventory, joined_names)
    )

    roster: List[dict] = []
    reallocated: List[dict] = []
    # THE TABLES THE LEDGER IS DERIVED OVER — every joined run whose drawer is still its own.
    tables: List[Tuple["run_files.Run", dict]] = []
    # Each run's manifest, table and answers, for the price its rule cannot make (`_owe_ruleless`).
    read_by_run: Dict[str, Tuple[dict, dict, Optional[dict]]] = {}
    for entry in sorted(root.iterdir()):
        if not entry.is_dir() or not (entry / run_files.MANIFEST).is_file():
            continue
        manifest = manifests_by_entry.get(entry)
        if manifest is None:
            manifest = _manifest(entry)
        if not manifest.get("joined"):
            continue
        table = entry / run_files.PRICING
        parsed: dict = {}
        answers: Optional[dict] = None
        summary = _summary(entry, names)
        try:
            if table.is_file():
                parsed = _read_pricing(table)
            # THE ANSWERS ARE THE CORPUS'S, SCOPED TO THIS RUN (D86, amended). One read for the
            # whole roster would be cheaper and would be wrong: `_run_owes` asks what `emit`
            # would refuse THIS run for, and that question is about this run's own rows.
            answers = (
                book.scoped_to(
                    {str(row.get("sku")) for row in parsed.get("skus") or []},
                    run_name=entry.name,
                ).to_payload()
                if parsed
                else None
            )
        except (OSError, ValueError, decisions.MalformedDecisions):
            # THROUGH `_owe`, like every other reason (R6-7), so its code is checked.
            unreadable = [_owe("unreadable", "run files cannot be read")]
            roster.append(
                {
                    **summary,
                    **_owed_wire(unreadable),
                    "open": True,
                    "unsent": 0,
                }
            )
            continue
        follows = bool(
            summary.get("box_former")
            and not rescues_by_stranded.get(entry.name)
            and _follows_its_cards(entry, snapshot, reads)
        )
        if follows:
            # Said on the row, so its chip does not read "Box deleted" for a run that still sends.
            summary["followed"] = True
            reads.followed.add(entry.name)
            # THE LEDGER BELOW COUNTS COPIES OFF THESE POSITIONS, so they are re-addressed here
            # and not only on the per-run route: the screen's count has to be the send's.
            _follow_positions(entry, parsed, snapshot, reads)
        if summary.get("box_former") and not follows:
            # A RUN OVER A DRAWER THAT NO LONGER EXISTS (D36). Never open, never in the
            # union: its positions are another drawer's cards now, and `emit` refuses it by
            # name. Drawn in the picker as `Box N (Deleted)` so the operator can see why.
            # THE COUNT IS WHAT MAKES THIS ROW READABLE (see `_unreachable`). None where
            # the store would not open — unknown is not zero, and a warning that silently
            # became "nothing to see" on an unreadable store would be the worst of the two.
            #
            # A RESCUE DISCHARGES THIS COUNT (`banchi rescue`, D36's own repair): it never
            # edits THIS run's manifest or the store's `cards.run` column, so `on_hand` still
            # counts every card this run ever named — the rescue's own JOINED run is where
            # they now count instead. Subtract what every joined rescue already carried away.
            rescues = rescues_by_stranded.get(entry.name, [])
            rescued_total = sum(rescue["cards"] for rescue in rescues)
            raw_cards = None if on_hand is None else on_hand.get(entry.name, 0)
            cards = raw_cards if raw_cards is None else max(0, raw_cards - rescued_total)
            reallocated.append(
                {
                    "run": entry.name,
                    "box": summary.get("box"),
                    "cards": cards,
                    "rescued": rescued_total,
                    "rescued_by": [rescue["run"] for rescue in rescues],
                }
            )
            roster.append({**summary, "owes": [], "owed": [], "open": False, "unsent": 0})
            continue
        owed = _run_owed(manifest, parsed, answers)
        read_by_run[entry.name] = (manifest, parsed, answers)
        if parsed:
            # THE SAME PLACES AS THE ROWS DRAW (`_run_table`), so the ledger counts what the screen shows.
            if snapshot is not None and not follows:
                _follow_table_cards(parsed, snapshot, table)
            tables.append((reads.run(entry), parsed))
        roster.append(
            {
                **summary,
                **_owed_wire(owed),
                "open": bool(owed),
                "unsent": 0,
            }
        )

    ledger: Optional[UnsentLedger] = None
    if snapshot is not None and tables:
        ledger = _unsent_ledger(
            snapshot.inventory, tables, snapshot.ledger, snapshot.stood_down(), snapshot.review.closed_reader(),
            run_resolve.send_leaves(snapshot),
        )
        for row in roster:
            held = ledger.by_run.get(row["run"], 0)
            row["unsent"] = held
            # OPEN WHILE IT HOLDS AN UNSENT COPY, whatever its answers say. `owes` is left
            # exactly as `_run_owes` wrote it — Home counts "runs to price" off it, and a
            # run that is priced and merely under-sent is not one of those.
            row["open"] = bool(row["open"] or held > 0)
        # OPEN WHILE ONE OF ITS SKUS HOLDS COPIES THE OWNER REMOVED BY HAND (D273, R-S4): the
        # row is the only place Unhold can be pressed, so a closed run must not take it away.
        listings = snapshot.inventory.listings
        # OPEN, TOO, WHILE A COPY HELD FOR A DISPUTED READ WAITS ON THE PERSON: a send puts it in Review, so
        # its run must stay on the list that sends. So must the run of a card that waits for Join Again or
        # for an answer, where the row says so. A game with no card list leaves nothing to wait for.
        held_for_read = {sku for sku, keys in ledger.disputed.items() if _read_hold(keys, snapshot, False).waits}
        waiting = {sku for sku, places in ledger.no_listing.items() if set(places.values()) - {NO_CARD_LIST}}
        for run, parsed in tables:
            if any(
                getattr(listings.get(str(one.get("sku"))), "held_copies", 0) > 0
                or str(one.get("sku")) in held_for_read
                or str(one.get("sku")) in waiting
                for one in parsed.get("skus") or []
            ):
                for row in roster:
                    if row["run"] == run.name:
                        row["open"] = True

    # AN EXPLICIT ASK WINS OVER THE FILTER, whether or not the run is open: naming a run has
    # already answered the question `open` exists to ask, and an answered run has to stay
    # openable — that is how a price gets looked at again.
    former = {row["run"] for row in reallocated}
    chosen = [name for name in (asked or [row["run"] for row in roster if row["open"]])]

    summaries: List[dict] = []
    written_at: Dict[str, int] = {}
    skipped: List[dict] = []
    # sku -> merged row. An `OrderedDict` because the ORDER IS THE HIERARCHY on this screen
    # (D277) and the first run to mention a SKU is what seeds its place; the sort that decides
    # the final order is the client's, over the same fields it already sorts one run by.
    merged: Dict[str, dict] = OrderedDict()

    drawn_runs: List[Tuple[str, Path, Path, List[dict]]] = []
    for name in chosen:
        if name in former:
            skipped.append(
                {
                    "run": name,
                    "code": "box_reallocated",
                    "message": (
                        f"Run {name} describes a drawer whose number was deleted and reused "
                        f"since (D36); its positions are another drawer's cards now and "
                        f"`emit` refuses it. Re-identify the box as it is today."
                    ),
                }
            )
            continue
        try:
            directory, table, pricing = _run_table(name, reads)
        except PipelineRefusal as exc:
            skipped.append({"run": name, "code": exc.code, "message": str(exc)})
            continue
        drawn_runs.append((name, directory, table, pricing.get("skus") or []))

    # A LATER RUN'S ROW REPLACES AN EARLIER ONE'S BELOW, so only the row the list draws is priced.
    newest = {str(row.get("sku") or ""): name for name, _directory, _table, rows in drawn_runs for row in rows}
    for name, directory, table, rows in drawn_runs:
        won = [row for row in rows if newest.get(str(row.get("sku") or "")) == name]
        run_book, floor = _run_book(name, reads)
        _floor_presets(won, floor)
        _rule_prices(won, run_book, name)
        summaries.append(_summary(directory, names))
        written_at[name] = int(table.stat().st_mtime)
        for row in rows:
            sku = str(row.get("sku") or "")
            if not sku:
                continue
            leg = dict(row)
            leg["run"] = name
            here = merged.get(sku)
            if here is None:
                # THE WHOLE ROW, NOT A CHOSEN SUBSET. A merged entry has to BE a `PricingSku`
                # — `app/src/Pricing.tsx` draws sixteen export cells, a snap table, a presets
                # map and a positions list off it, and a server that lifted "the fields the
                # screen needs today" would be choosing what matters from the wrong file, the
                # thing D86 wrote `row` verbatim to avoid. The aggregate fields below are the
                # only ones that differ from a single run's, and each says why.
                merged[sku] = dict(row)
                merged[sku]["in"] = [leg]
            else:
                # NEWEST RUN WINS EVERY CARD FACT. `chosen` walks the runs directory in
                # ascending name order and run names are date-prefixed, so the last leg
                # appended is the newest — it read the newest export, and the bucket is
                # decided by that export's Market cell alone (`pipeline/join.py:prices_for`).
                # Taking the row and the bucket together keeps them one reading rather than
                # two halves of different ones.
                legs = here["in"] + [leg]
                # POSITIONS CONCATENATE AND DEDUPE ON `(box, index)`, AND THE DEDUPE IS NOT
                # DEFENSIVE — IT IS THE COUNT. Box 3 has been joined three times on this
                # machine, so its cards appear in three runs; summing each run's `copies`
                # made Void Assault twelve copies of a card there are seven of. The physical
                # copies are the distinct positions and nothing else, which is also how
                # `pipeline/join.py:uncommitted_positions` counts them.
                seen = {(p.get("box"), p.get("index")) for p in here.get("positions") or []}
                positions = list(here.get("positions") or [])
                for place in row.get("positions") or []:
                    if (place.get("box"), place.get("index")) not in seen:
                        seen.add((place.get("box"), place.get("index")))
                        positions.append(place)
                merged[sku] = dict(row)
                here = merged[sku]
                here["in"] = legs
                here["positions"] = positions
                here["copies"] = len(positions)

    loaded_names = {row["run"] for row in summaries}
    # Bounded to exactly the boxes THIS WORKLIST'S merged positions name (a
    # cross-run worklist spans the joined runs above, never the whole store, so
    # walking every box to label a bounded set is the exact defect item 7 exists to remove.
    worklist_boxes = {
        p.get("box")
        for row in merged.values()
        for p in row.get("positions") or []
        if p.get("box") is not None
    }
    views = reads.boxes(worklist_boxes)[0] if snapshot is not None and ledger else {}
    if snapshot is not None and ledger:
        # A COPY NO TABLE DREW is read one by one below, so all of them are loaded here, in one query.
        snapshot.inventory.cards.load(
            key for name in loaded_names for keys in ledger.matched.get(name, {}).values() for key in keys
        )

    # ------------------------------------------------------------------------------------
    # THE ROW A REVIEW ANSWER EARNED, COMPOSED HERE BECAUSE NO TABLE CARRIES IT.
    #
    # `_unsent_ledger` now finds a SKU the store holds that no joined run's `pricing.json`
    # names — a card the operator identified by hand since the join. The loop below draws
    # every merged row's live figures, and it can only draw a row that EXISTS, so without
    # this the ledger would count those copies in `by_run` and the screen would show no row
    # to price them on: the run would read `3 unsent` and offer nothing.
    #
    # THE ROW IS THE JOIN'S OWN (`pipeline/worklist.py:sku_row`) AND NOT A SECOND
    # DESCRIPTION OF IT. Twenty fields with four arithmetic ones is not a shape to write
    # twice — `over_cap` and `claimed_add` a few lines down exist because two descriptions
    # of one send disagreed once already. The `SkuMatch` handed to it is composed from the
    # export row the card's own run recorded, the positions the ledger says may still go,
    # and the store's policy; every figure it computes is `pipeline/join.py`'s.
    #
    # `claimed_add` IS ZERO AND THAT IS THE HONEST ANSWER. That field is what the runs'
    # TABLES believe they may add, and no table believes anything about this SKU — so the
    # single leg carries `add_to_quantity: 0` and `over_cap` stays False. What CAN go is
    # `add_to_quantity`, written by the loop below off the live store like every other row.
    if ledger is not None and snapshot is not None:
        orphans = {
            sku
            for name in loaded_names
            for sku in ledger.matched.get(name, {})
            if sku not in merged
            and (ledger.unsent(sku, loaded_names) or ledger.held_for_orders(sku, loaded_names))
        }
        policy = book.policy_for()
        for sku, (export_row, game) in _catalog_rows(tables, orphans).items():
            places = []
            for key in ledger.own(sku, loaded_names):
                card = snapshot.inventory.cards.get(key)
                if card is None:
                    continue
                places.append(
                    views.get(int(card.box), join.BoxView()).at(card.box, card.index)
                )
            if not places:
                continue
            match = join.SkuMatch(
                sku=sku,
                row=export_row,
                positions=places,
                threshold=pricing_mod.check_threshold(policy.get("threshold")),
                rule=pricing_mod.Rule.parse(str(policy.get("rule", "match"))),
                basis=str(policy.get("basis", "market")),
                held_out=ledger.held_out.get(sku),
                live_out=ledger.live_out.get(sku),
            )
            record = snapshot.inventory.listings.get(sku)
            built = worklist.sku_row(
                match,
                game,
                worklist.bucket_for(
                    match,
                    below=match.has_market_data and not match.listable,
                    unpriced=not match.has_market_data,
                ),
                None
                if record is None
                else {
                    "pushed": int(record.pushed),
                    "staged": int(record.staged),
                    "live": int(record.live),
                    "sold_here": int(record.sold_here),
                },
            )
            # THE LEG NAMES THE RUN THE COPY BELONGS TO, so `app/src/pricingSource.ts` can
            # say where it came from rather than falling back to whichever run is in scope.
            owner = snapshot.inventory.cards.get(
                next(iter(ledger.own(sku, loaded_names)), "")
            )
            run_name = (owner.run if owner is not None else None) or next(
                iter(sorted(loaded_names)), ""
            )
            _floor_presets([built], _policy_threshold(book, run_name))
            _rule_prices([built], book, run_name)
            leg = dict(built)
            leg["run"] = run_name
            leg["add_to_quantity"] = 0
            built["in"] = [leg]
            merged[sku] = built
    # ------------------------------------------------------------------------------------

    emptied: List[str] = []  # the rows with no copy left and nothing to say
    for sku, row in merged.items():
        # A TABLE PLACE THAT HOLDS NO COPY OF THIS SKU IS NOT DRAWN: a moved card is added below where it
        # stands now, and a copy the send leaves in Review leaves the row, and the claim its table made with it.
        why_here: "Counter[str]" = Counter()
        if ledger is not None:
            unlisted, gone = ledger.no_listing.get(sku, {}), ledger.left.get(sku, set())
            kept = []
            for at in row.get("positions") or []:
                box, index = at.get("box"), at.get("index")
                key = None if box is None or index is None else master.position_key(int(box), int(index))
                if key in unlisted:
                    why_here[unlisted[key]] += 1
                elif key not in gone:
                    kept.append(at)
            row["positions"] = kept
        removed = sum(why_here.values())
        # THE CAP, COMPUTED ONCE ACROSS THE RUNS THIS SCREEN IS SHOWING.
        #
        # `pipeline/join.py:add_to_quantity` spends `live_cap - copies_out` per RUN against a
        # cap that is global, so two runs joined before either emitted each spend the same
        # room. Measured on 2026-09-01: a cart joined boxes 3, 4 and 5 in the same second, five
        # SKUs' per-run claims summed past four, and two of them went on to reach `pushed: 6`
        # in the store against a cap of 4. That is D59's defect one register up — it fixed
        # per-BOX capping inside one join, and this is per-RUN capping across joins that never
        # saw each other.
        #
        # `claimed_add` IS WHAT THE RUNS' TABLES SAY AND `add_to_quantity` IS WHAT CAN
        # ACTUALLY GO. Drawing the sum would put "7" in the Qty column of a card four of which
        # may be listed, which is the same false-sentence failure D59 named.
        claimed = max(0, sum(leg.get("add_to_quantity") or 0 for leg in row["in"]) - removed)
        held = len(row.get("positions") or [])
        row["claimed_add"] = claimed
        if ledger is None:
            # THE STORE COULD NOT BE READ. The tables' own figures are all there is, and the
            # merge over positions is still the deduped union (D7, amended 2026-09-08).
            row["add_to_quantity"] = min(claimed, held)
        else:
            # THE LIVE FIGURE (D156): how many of the runs on screen's copies could go now — the
            # SKU's copies on hand less what TCGplayer holds, never more than those copies
            # (D147). `copies` is the union; `committed` is the rest of them; `copies_out` and
            # `listing` are the store's own, so the row's sentences describe now and not the
            # join.
            drawn = {
                master.position_key(int(p["box"]), int(p["index"]))
                for p in row["positions"]
                if p.get("box") is not None and p.get("index") is not None
            }
            # A COPY THE SEND COUNTS THAT NO TABLE DREW — stamped by a review answer after
            # the join, or moved since it — joins the row's positions here, labelled off the live store like
            # every other, so the Qty cell's denominator is the copies the press will see.
            for key in ledger.own(sku, loaded_names):
                if key in drawn:
                    continue
                card = snapshot.inventory.cards.get(key) if snapshot is not None else None
                if card is None:
                    continue
                reads.boxes([int(card.box)])  # a moved card can stand in a box no table names
                row["positions"].append(
                    {
                        "box": card.box,
                        "index": card.index,
                        "label": _position_label(views, snapshot.inventory, card.box, card.index),
                        "cid": getattr(card, "cid", None),
                        "capture_id": getattr(card, "capture_id", None),
                    }
                )
                drawn.add(key)
            free = ledger.unsent(sku, loaded_names)
            held = len(row.get("positions") or [])
            row["add_to_quantity"] = free
            # COPIES STILL IN A BOX, STORE-WIDE (what `Inventory.copies_on_hand` counts): the
            # screen's first number. `add_to_quantity` is the second.
            row["on_hand"] = ledger.on_hand.get(sku, 0)
            row["copies"] = held
            row["committed"] = held - free
            row["backstock"] = 0
            row["copies_out"] = ledger.held_out.get(sku, row.get("copies_out") or 0)
            row["at_cap"] = free == 0
            disputed_keys = ledger.disputed.get(sku)
            covered = ledger.held_out.get(sku, 0) >= ledger.on_hand.get(sku, 0)
            hold = _read_hold(disputed_keys, snapshot, covered) if disputed_keys and snapshot is not None else None
            row["held_to_queue"] = hold is not None and hold.to_queue
            nothing: Optional[str] = (
                sendguard.ALL_BOUGHT if ledger.held_for_orders(sku, loaded_names)
                else "Every copy is already at TCGplayer or has left the box"
            )
            unlisted_said = [
                _no_listing_said(why, why_here[why])
                for why in (WAITS_FOR_JOIN, WAITS_FOR_ANSWER, NO_CARD_LIST)
                if why_here[why]
            ]
            if unlisted_said:
                nothing = unlisted_said[0][0]
            if hold is not None and not covered:
                # A HELD CARD THAT IS KEPT OFF IS FILED WITH WHAT IS KEPT OFF: no answer in Review sends it.
                answer = book.answers.get(sku)
                nothing = None if answer is not None and answer.is_hold else hold.heading
            row["nothing_to_add"] = None if free else nothing
            # THE ROW SAYS WHY ITS COPIES STAY BEHIND, whether or not it has others to send, or a listing of its own.
            said = [None if hold is None else hold.line, *(line for _heading, line in unlisted_said)]
            row["held_for_read"] = " ".join(line for line in said if line) or None
            # A row under a heading draws this count in place of its line, so where that line also says another
            # thing the count is 0. A row under no heading draws its whole line and keeps its count.
            more_than_heading = bool(unlisted_said) and row["nothing_to_add"] is not None
            row["held_for_read_copies"] = 0 if hold is None or covered or more_than_heading else len(disputed_keys)
            row["bought"], row["bought_orders"] = _bought_for_row(
                ledger.bought.get(sku), row["on_hand"], row.get("name")
            )
            entry = snapshot.inventory.listings.get(sku) if snapshot is not None else None
            if entry is not None:
                row["listing"] = {
                    "pushed": int(entry.pushed),
                    "staged": int(entry.staged),
                    "live": int(entry.live),
                    "sold_here": int(entry.sold_here),
                    "held_copies": int(entry.held_copies),
                }
        row["over_cap"] = claimed > row["add_to_quantity"]
        # EACH LEG GOES OUT AS ITS RUN'S NAME ALONE, which is all the screen and the preload read.
        # A leg is a whole copy of one run's row, so sending them was most of this answer. Cut
        # here, after the sum above that reads what each leg may add.
        row["in"] = [{"run": leg["run"]} for leg in row["in"]]
        # A MERGED ROW THAT CAN ADD MUST NOT CARRY ONE RUN'S REASON FOR ADDING NOTHING.
        # `nothing_to_add` reads "Every copy in this run is already listed or has left the
        # box." — true of that leg, false of the merge the moment another leg can add.
        if row["add_to_quantity"] > 0:
            row["nothing_to_add"] = None
            row["at_cap"] = False
        # A ROW WITH NO COPY LEFT IS NOT DRAWN, save one with copies held by hand (it is where Unhold is pressed)
        # and one whose card a join or an answer can still take up (it says which).
        if (
            removed and not why_here.keys() - {NO_CARD_LIST} and not row["positions"] and not row.get("on_hand")
            and not (row.get("listing") or {}).get("held_copies")
        ):
            emptied.append(sku)
    for sku in emptied:
        del merged[sku]

    owed = [] if snapshot is None else snapshot.review.owed_entries(snapshot.inventory.cards)
    unreachable = (
        _unreachable(snapshot.inventory, len(owed), root, manifests_by_entry, snapshot.removal_lines)
        if snapshot is not None
        else {"captured": 0, "in_review": 0, "unjoined": []}
    )
    unreachable["reallocated"] = reallocated

    # EACH LOADED BATCH SAYS HOW MANY OF ITS CARDS REVIEW HOLDS NOW. `counts.queued_main` is what its last
    # join queued, and a claim change or an answer since moves this and not that. Unknown with no store.
    # `in_review_loaded` counts each card once: batches share cards, so their figures do not add up.
    in_review_loaded: Optional[int] = None
    if snapshot is not None:
        waiting = _held_by_review(snapshot.inventory, owed)
        held_in_loaded: Set[str] = set()
        for row in summaries:
            directory = Path(row["path"])
            mine = waiting & _run_card_ids(directory, _manifest(directory)) if waiting else set()
            row["in_review"] = len(mine)
            held_in_loaded |= mine
        in_review_loaded = len(held_in_loaded)

    # EACH NEW COPY'S GROUP, THE ENGINE'S OWN: `suggest.review` for a listing that is not live.
    groups = worklist.new_copy_groups(
        list(merged.values()), book.policy_for(), clock.central_day(clock.now()).isoformat()
    )
    for sku, row in merged.items():
        row["group"] = groups[sku]

    # THE STOCK IMAGE, RESOLVED FRESH ON EVERY READ AND NEVER PERSISTED (`D301`).
    # `sku_row`/`_pricing_table` do not carry this field — adding it there would bake a
    # hotlinked CDN URL into `pricing.json`, a file this repo otherwise never rewrites, and
    # the whole point of a resolver with its own short TTL is that the answer can change
    # without a re-join. `row["row"]` is the export cell dict `sku_row` already put on the
    # wire verbatim (D86); its own `Number` cell is what a photo is keyed on, same as the
    # join.
    for row in merged.values():
        row["image_url"] = stock_image_url(
            images, row.get("game"), row.get("set_name"), (row.get("row") or {}).get(tcgcsv.NUMBER_COLUMN),
            product_name=(row.get("row") or {}).get(tcgcsv.NAME_COLUMN),
        )

    # WHAT TCGPLAYER HOLDS NOW, OFF THE NEWEST LIVE EXPORT ON DISK (round 7, R6-1). Every send
    # and every check writes one, so this is minutes old where the join's export can be days.
    # The screen names a price change and a move of live copies against it, and the send
    # refuses if TCGplayer moved again since.
    live_name, live_now = _newest_live_listing()
    for row in merged.values():
        row["live_now"] = _live_now(live_name, live_now, str(row.get("sku")))

    # EVERY LIVE LISTING, with its asking price, last sale and suggestion (`_live_wire`).
    ticks_revision = corpus.ticks_revision()
    live = worklist.with_ticks(_live_wire(snapshot, book, images), corpus.read_ticks())
    if ledger is not None:
        _owe_ruleless(roster, read_by_run, ledger, merged, book, {one["sku"] for one in live if one["ticked"] is True})

    return {
        "runs": summaries,
        **({} if in_review_loaded is None else {"in_review": in_review_loaded}),
        "skus": list(merged.values()),
        # NO PER-RUN `decisions` AND NO PER-RUN `defaults` (D86, amended 2026-09-02). Both
        # were served for a screen that seeded and wrote one document per run; the answer is
        # the corpus's, read once through `GET /pricing`, and a payload carrying eight copies
        # of it keyed by run was a shape nothing read for a day and a half.
        "written_at": written_at,
        "roster": roster,
        "skipped": skipped,
        "asked": asked,
        # THE TWO RUN-WIDE FIGURES A ROW IS DRAWN AGAINST, OFF THE NEWEST RUN DRAWN. The
        # screen prints "Below $X" over the sub-threshold section and "At the $Y floor" on a
        # button; both are `pipeline/pricing.py` constants that every run on this machine
        # agrees about, and taking them off the newest table rather than restating them here
        # keeps the one place they are decided the one place they are read.
        # BOTH ARE THE STORE'S STORED POLICY, AND THEY ARE ONE FIGURE (D9, amended
        # 2026-09-09). `policy.threshold` is the market price at or above which a card earns a
        # listing AND the cheapest price this store lists anything at, so `SkuMatch.list_price`
        # clamps at it and a markdown may not go below it. Two keys on the wire because the
        # screen draws them in two sentences, one source because a second one drifts.
        #
        # THE FLOOR CAME OFF THE NEWEST RUN'S `pricing.json` UNTIL THIS AMENDMENT, and while
        # that cell held `pipeline/pricing.py`'s constant it was the reason the screen said
        # "clamped at the $0.40 floor" to a store whose cut-off was $0.29. A run's table is a
        # RECORD of what one join partitioned by — right for a history, stale the hour after
        # the cut-off moves — which is the argument `threshold` already made on the line
        # above; the floor simply had not been given it.
        "threshold": _policy_threshold(book),
        "floor": _policy_threshold(book),
        # WHAT NO WORKLIST CAN OFFER, NAMED (D156). A copy never
        # identified, one waiting in review, one in a run nobody has joined, and one in a run
        # over a reallocated drawer are each a door to another screen rather than a row here.
        "unreachable": unreachable,
        "live": live,
        # The digest of the kept ticks `live` carries, which a tick press names as `seen` (`do_pricing_ticks`).
        "ticks_revision": ticks_revision,
        # His kept unticks, which a new copy with no live listing has no row in `live` to carry.
        "unticked": _unticked(),
        "unticked_suggestions": _unticked(typed=False),
        # `remembered_sub_threshold` IS GONE, HERE AND FROM THE PER-RUN ROUTE (D86, amended
        # 2026-09-02). It walked up to five sibling run directories for the newest answer to a
        # question each run had to be asked separately, and offered it as a LABEL because D9
        # forbade defaulting it. There is one answer now — the corpus's policy, with a default
        # (D9 amended) — so nothing has to be remembered and no screen offers anything.
    }


# ------------------------------------------------------- what every card on hand is worth


#: One SKU's most recently observed market price, and where it came from — now a row of the
#: `readings` table (`store/readings.py`) rather than a value this function computed. Aliased
#: under its old private name because every caller below still reads `reading.market`,
#: `.at`, `.source`, `.name`, `.set_name` and `.condition` exactly as it always did.
_Reading = store_readings.Reading


def _readings() -> Tuple[Dict[str, _Reading], List[dict]]:
    """`sku -> the NEWEST market price this machine has read for it`, and where each came from.

    A SELECT AGAINST `readings`, AND NOTHING ELSE (D189). This function used to
    walk every run's `pricing.json` and the newest live export on every call, comparing two
    sources on a clock and reporting which files answered — the two-source arbitration
    `pipeline/readings.py:collect` still does, word for word, but only when
    `banchi readings adopt --write` runs it. What lives here now is the read half of that
    split: `store.readings.Readings` is a snapshot field like every other table (D88), and
    this function's whole job is turning it back into the `(sku -> reading, sources)` shape
    every caller below already expects.

    THE OLD DOCSTRING'S MEASUREMENT STILL EXPLAINS WHY TWO SOURCES EXIST AND WHY NEITHER
    ALONE IS ENOUGH, and it now lives on `pipeline/readings.py:collect`, which is where the
    comparison actually happens. What changed is WHEN it happens: on every `GET
    /pipeline/value` before this, and only on an explicit `readings adopt` press now. A
    caller reading `_readings()` between two adopts sees the table as of the last one, not
    the filesystem as of this instant — the read-once/write-many trade this table exists to
    make, argued in D189.

    IT NEVER RAISES, exactly as before: an unreadable store answers with an empty reading
    rather than a 500, because `do_pipeline_value` already refuses loudly on the read one
    call above this one, and `#/pricing`'s value screen would rather draw with no prices than
    not draw at all.
    """
    try:
        snapshot = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError):
        return {}, []
    found: Dict[str, _Reading] = dict(snapshot.readings.entries)
    sources = snapshot.readings.sources_payload()
    return found, sources


def _bucket_at(start: str) -> int:
    """A `price_history` bucket's own `start` (an ISO date, "YYYY-MM-DD") as a Unix second at
    that day's UTC midnight — the same unit `readings.Reading.at` already uses, so a caller
    on the other side of `do_pipeline_price_now` reads one field regardless of which table
    answered. `0` for anything that will not parse, matching `store/readings.py:_parse_reading`'s
    own skip-rather-than-raise rule."""
    try:
        return int(datetime.strptime(start, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
    except ValueError:
        return 0


def _covered_at(start: int, width_days: int, reach: Optional[int] = None) -> int:
    """The last day a bucket that starts at `start` covers, as that day's UTC midnight: today at the latest
    (the US Central day, `store/clock`), `reach` where that is earlier, and `start` at the earliest. The day a
    bucket's figure is shown with."""
    last = _bucket_at(clock.central_day(clock.now()).isoformat())
    if reach is not None:
        last = min(last, reach)
    return max(start, min(start + (width_days - 1) * 86400, last))


def _market_now(reading: Optional[_Reading], buckets: Sequence) -> Optional[dict]:
    """THE NEWER OF THE READING AND THE ARCHIVE, `{market, at, source}`, or None where neither has a
    price. Both `do_pipeline_price_now` and `do_price_facts` answer with it, so no screen works it out.

    The archive's side is its newest priced bucket in ANY range (`store/pricearchive.py`
    `newest_key`): a SKU can be swept in a coarse range and not yet in the daily one. A bucket with no
    `market` is a day the source answered with nothing, and is skipped. The reading wins when it was
    taken on a later UTC day than that bucket's start. An archive answer's `at` is not that start but
    the last day the bucket covers (`_covered_at`), and no later than the newest day the history reaches:
    the last day of its newest bucket, with a price or with none. The chart over it ends there
    (`app/src/ProductHistory.tsx` `historyReach`)."""
    priced = [b for b in buckets if b.market]
    if priced:
        latest = max(priced, key=lambda b: newest_key(b.start, b.width_days))
        start = _bucket_at(latest.start)
        if reading is None or not reading.market or reading.at < start + 86400:
            newest = max(buckets, key=lambda b: newest_key(b.start, b.width_days))
            reach = _covered_at(_bucket_at(newest.start), newest.width_days)
            return {"market": latest.market, "at": _covered_at(start, latest.width_days, reach), "source": "archive"}
    if reading is None:
        return None
    return {"market": reading.market, "at": reading.at, "source": "live"}


def do_pipeline_price_now(skus: Sequence[str]) -> dict:
    """`GET /pipeline/price-now?sku=...` — for each named SKU, the closest thing this store
    has to "what the market says today": the newer of the price-history archive (D219) and the
    `readings` table's row (D189), as `_market_now` picks it.

    **THIS ROUTE REPLACES AN EARLIER, NARROWER ONE.** `#/revenue`'s first cut read `readings`
    alone. Measured against the owner's real store: 93 of 539 sold names had a `readings`
    entry, covering $606 of $66,335 gross (0.9%), and NONE of those 93 were sealed product —
    which is 93% of the owner's money. `readings` is a cache built for `#/pricing`'s own
    on-hand walk; a sold copy is routinely both gone from inventory AND never priced by that
    walk in the first place, so leaning on it here was answering for under one percent of
    what this feature was built to cover.

    ONE OF THE TWO ANSWERS, never merged into one average. `banchi archive sweep` (D219) walks every
    SKU this store has ever recorded, sold or held, across four ranges — sealed product
    included, because unlike `readings` it is not filtered through on-hand inventory or
    `#/pricing`'s own live-export walk.

    A SKU NEITHER SOURCE HAS EVER PRICED IS SIMPLY ABSENT FROM THE RESULT, never a null or a
    zero — D277's `no_reading` shape, which every reader of either table now inherits rather
    than each inventing its own. `source` says which table answered (`archive` or `live`) —
    carried through rather than discarded, because the two ages mean different things: an
    archived bucket's `at` is the last calendar day the bucket covers, and a `readings` row's `at`
    is the moment something last fetched or joined it. `reading` is the `readings` row's own
    figure wherever one is held, whichever table answered: the inventory band draws that one
    for a card with no run, as it does for a card with one.

    A STORE THAT CANNOT BE READ REFUSES THE REQUEST, NEVER ANSWERS NO PRICE: the store is read once
    and nothing here catches, so the server answers with the store's own refusal and the page keeps
    nothing for these SKUs.

    A PLAIN READ, LIKE ITS PREDECESSOR: no socket, no run, no on-hand inventory anywhere in
    the walk. Still gated behind a press and not a mount, for the reason `#/revenue`'s own
    ruling gave that route: both tables are caches, however cheap the read is, and a screen
    that fetched on every visit would draw a number that looks live and is not.
    """
    snapshot = Store().read()
    out: Dict[str, dict] = {}
    for sku in skus:
        sku = str(sku)
        held = snapshot.readings.entries.get(sku)
        said = _market_now(held, snapshot.archive.for_sku(sku))
        if said is not None:
            if held is not None and held.market:
                said["reading"] = held.market
            out[sku] = said
    return {"prices": out}


#: Why a card on hand carries no market price. Three causes, three remedies, and a screen
#: that collapsed them would be telling the operator to do one thing for three problems.
_NEVER_IDENTIFIED = "never_identified"
_READ_NOTHING = "read_nothing"
_NO_READING = "no_reading"


def _market_of(text) -> Optional[Decimal]:
    """A market cell as money, or `None` for anything that is not money. It never raises.

    `tcgcsv.parse_price` RAISES ON A CELL THAT IS NOT A NUMBER, and that is right where it is
    used — every other caller is reading a file the operator is about to upload, where a
    malformed price has to stop the write rather than be quietly dropped. Here the same cell
    is one row of two thousand on a screen, and the reading this route can honestly give is
    "no price", which `do_pipeline_value` then reports as `no_reading` with the rest.

    NEVER A ZERO, WHICH IS THE WHOLE REASON THIS IS A FUNCTION. Coercing an unreadable cell to
    `Decimal("0")` ranks the card at the very bottom of the cheap band and sweeps it into a
    bulk pull — a wrong answer wearing the shape of a confident one, which is the failure this
    repo refuses everywhere it prices.
    """
    try:
        return tcgcsv.parse_price(str(text or ""))
    except (ArithmeticError, ValueError, TypeError):
        return None


#: Matches `app/src/ValueBands.tsx`'s own `PAGE` constant — the number of rows a page fetch
#: returns when the caller does not ask for a specific `limit`.
_VALUE_PAGE_DEFAULT = 200


def _value_sort_key(row: dict) -> Tuple[bool, Decimal, int, int]:
    """The one order every band is a slice of — market DESCENDING, unpriced last, ties
    broken on `(box, index)` so a band's rows arrive in walk order within one price.

    Extracted so the full sort (`do_pipeline_value`) and the paginated cursor
    (`do_pipeline_value_page`) can never independently drift from each other — two sorts of
    one list is two places for a tie-break to differ.
    """
    return (
        row["market"] is None,
        -(_market_of(row["market"]) or Decimal("0")),
        row["box"],
        row["index"],
    )


def _value_sort_key_reversed(row: dict) -> Tuple[bool, Decimal, int, int]:
    """The `bottom` band's own ascending order — a REAL comparator, never a `list.reverse()`
    of the top-sorted array.

    A LITERAL REVERSE WOULD ALSO REVERSE THE TIE-BREAK, which is a genuine, deliberate
    behavior change from today's client-side `[...priced].reverse()`
    (`app/src/ValueBands.tsx`): two cards tied on market used to read in DESCENDING
    box/index order at the cheap end (an artifact of which end the client reversed from) and
    now read in ASCENDING box/index order — a real, independent ascending-by-cheapness walk,
    matching the address order every other band already uses. Unlikely to be user-visible
    (it only touches the order of an exact-price tie), but it is a real difference and is
    called out in the PR rather than discovered by a flaky row-order assertion.
    """
    return (
        row["market"] is not None,
        _market_of(row["market"]) or Decimal("0"),
        row["box"],
        row["index"],
    )


def _value_cursor_encode(row: Optional[dict]) -> Optional[str]:
    """An opaque token naming a row's position in the SAME sort order the band's own
    comparator produces — never a bare integer offset, because an offset desyncs the moment
    a sale or a new capture changes which row sits at that offset between two page fetches.

    Base64 of a small JSON object; the client never inspects it, only echoes it back as
    `after`.
    """
    if row is None:
        return None
    payload = {"market": row["market"], "box": row["box"], "index": row["index"]}
    return base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")


def _value_cursor_decode(token: Optional[str]) -> Optional[dict]:
    """The reverse of `_value_cursor_encode`. AN UNREADABLE CURSOR IS THE FIRST PAGE, NEVER A
    REFUSAL — a bookmarked or copy-pasted URL with a stale/mangled `after` should not 400; it
    should restart the band from the top, which is the harmless direction to fail toward.
    """
    if not token:
        return None
    try:
        return json.loads(base64.urlsafe_b64decode(token.encode("ascii")).decode("utf-8"))
    except (ValueError, TypeError):
        return None


def _value_rows(
    inventory: master.Inventory,
    found: Dict[str, _Reading],
    cut: Decimal,
    views: Dict[int, join.BoxView],
    answers: dict,
    listings,
) -> Tuple[List[dict], dict]:
    """One column-only pass over every on-hand card — the shared body of `do_pipeline_value`
    and `do_pipeline_value_page`, so the two routes can never disagree about a card's row or
    a drawer's tally.

    NO `Card` OBJECT IS EVER BUILT. `inventory.cards.values()` used to
    trigger `Rows._load_all()`, JSON-parsing and constructing a `Card` for every stored
    payload; every field this loop reads — `box`, `index`, `sku`, `state`, `name`,
    `set_hint`, `condition`, `game` — is an indexed column, so the whole loop runs over
    `inventory.cards.select(...)` instead. This is UNAVOIDABLY still O(cards) — an aggregate
    over the whole store has to touch the whole store, and D277's "nothing on hand is
    omitted" figures depend on that — what this removes is the per-row COST, not the pass.

    Returns `(copies, aggregates)`, UNSORTED — sorting is the caller's job, once, over
    whichever of the two callers needs it (a full sort here and a paginated sibling sort in
    `do_pipeline_value_page` would be two places for `_value_sort_key` to drift from itself).
    """
    copies: List[dict] = []
    tally: Dict[int, dict] = {}
    unrankable = {_NEVER_IDENTIFIED: 0, _READ_NOTHING: 0, _NO_READING: 0}
    by_box: Dict[str, int] = {}
    total = Decimal("0")
    valued = 0

    for _key, (box_raw, idx_raw, sku_raw, state, name, set_hint, condition, game) in (
        inventory.cards.select(
            ("box", "idx", "sku", "state", "name", "set_hint", "condition", "game")
        )
    ):
        if state in master.TERMINAL_STATES:
            continue
        try:
            box, index = int(box_raw), int(idx_raw)
        except (TypeError, ValueError):
            # A RECORD WHOSE POSITION WILL NOT COERCE IS SKIPPED, `do_inventory`'s rule: it
            # sits in no drawer a hand can be sent to and belongs to no box a total can be
            # counted against, so there is nothing this screen could truthfully say about it.
            # `do_status` is where a record like that is reported, and it reports it already.
            continue

        sku = str(sku_raw or "")
        reading = found.get(sku) if sku else None
        market: Optional[Decimal] = None
        if reading is not None:
            market = _market_of(reading.market)
            if market is None:
                # A CELL THAT WILL NOT PARSE IS UNPRICED AND NEVER A ZERO. Ranking a card at
                # $0.00 because its market cell was malformed drops it to the very bottom of
                # the cheap band and into a bulk pull — a wrong answer wearing the shape of a
                # confident one, which is what this repo refuses everywhere it prices.
                reading = None

        why: Optional[str] = None
        if market is None:
            if not sku:
                why = _NEVER_IDENTIFIED if state == master.CAPTURED else _READ_NOTHING
            else:
                why = _NO_READING
            unrankable[why] += 1
            by_box[str(box)] = by_box.get(str(box), 0) + 1

        seat = tally.setdefault(
            box,
            {
                "cards": 0,
                "valued": 0,
                "unpriced": 0,
                "under": 0,
                "over": 0,
                "total": Decimal("0"),
                "top": None,
            },
        )
        seat["cards"] += 1
        if market is None:
            seat["unpriced"] += 1
        else:
            valued += 1
            total += market
            seat["valued"] += 1
            seat["total"] += market
            if market < cut:
                seat["under"] += 1
            else:
                seat["over"] += 1
            if seat["top"] is None or market > seat["top"]:
                seat["top"] = market

        record = listings.get(sku) if sku else None
        answer = answers.get(sku) if sku else None
        decided = answer.get("value") if isinstance(answer, dict) else None
        copies.append(
            {
                "box": box,
                "index": index,
                "label": _position_label(views, inventory, box, index),
                "sku": sku or None,
                # THE READING'S OWN NAME FIRST AND THE CARD'S SECOND. The export row is what
                # TCGplayer calls the product; `card.name` is what the model read off the
                # photograph, and 172 of the owner's are the empty string. The one a person
                # recognizes standing at the drawer is the catalogue's.
                "name": (reading.name if reading else None) or name or None,
                "set_name": (reading.set_name if reading else None) or set_hint or None,
                "condition": (reading.condition if reading else None) or condition or None,
                "game": game or None,
                "state": state,
                "market": tcgcsv.format_price(market) if market is not None else None,
                # WHAT THE OPERATOR DECIDED TO ASK, WHICH IS NOT WHAT THE CARD IS WORTH (D86).
                # Round-tripped as the corpus holds it — a string, a number, or a
                # `WithheldRecord` — because flattening that last shape would turn a
                # deliberate hold (D86) into a missing price.
                "answer": decided,
                # HOW MANY COPIES OF THIS SKU TCGPLAYER HOLDS, NEVER WHETHER THIS COPY IS ONE.
                # `live` is per-SKU and the store does not record which physical copy a push
                # spent — D147 decides that ordering at the write and not here — so a row
                # claiming "this one is listed" would be inventing a fact. The operator ruled
                # these appear with no distinction, which matters because 70% of the copies
                # under their cut-off are live: this is context on the row, never a filter.
                "live": int(getattr(record, "live", 0) or 0) if record is not None else 0,
                "read_at": reading.at if reading is not None else None,
                "source": reading.source if reading is not None else None,
                "why": why,
            }
        )

    return copies, {
        "tally": tally,
        "unrankable": unrankable,
        "by_box": by_box,
        "total": total,
        "valued": valued,
    }


def _boxes_payload(tally: Dict[int, dict], names: Dict[int, "BoxFacts"]) -> List[dict]:
    """`tally` (built by `_value_rows`) rendered as `do_pipeline_value`'s `boxes` list.

    `boxes` IS NOT A ROLLUP OF `copies` AND MUST NOT BE COMPUTED FROM ONE. It counts every
    card in the drawer including the unpriced ones, because the operator's question at the
    drawer level is *is this whole box bulk* — and on the owner's store the answer is yes
    twice: box 2 is 540 of 542 cards under the cut-off and box 5 is 102 of 102, together 646
    cards worth $66.79. A rollup computed off priced rows alone would have said box 4 was 418
    cards when it holds 633, and called the 215 unpriced ones nothing.
    """
    return [
        {
            "box": box,
            "name": getattr(names.get(box), "name", None),
            "cards": seat["cards"],
            "valued": seat["valued"],
            "unpriced": seat["unpriced"],
            "under_cutoff": seat["under"],
            "at_or_over": seat["over"],
            "total": tcgcsv.format_price(seat["total"]),
            # THE MEAN IS OVER EVERY CARD IN THE DRAWER AND NOT OVER THE PRICED ONES. "What is
            # a card out of this box worth" is the question that decides whether the whole
            # drawer is bulk, and dividing by the priced subset would flatter box 4 — 633
            # cards, 215 of them unpriced — against box 2, where every card has a price.
            "per_card": tcgcsv.format_price(
                (seat["total"] / seat["cards"]) if seat["cards"] else Decimal("0")
            ),
            "top": tcgcsv.format_price(seat["top"]) if seat["top"] is not None else None,
        }
        for box, seat in sorted(tally.items())
    ]


#: `RANGE_WIDTH_DAYS`'s own keys, spelled out so a request naming anything else gets a
#: `range_unknown` refusal that names the choices, rather than a `KeyError` from
#: `pipeline/holdings.py:build_holdings_report`.
_HOLDINGS_RANGES = tuple(sorted(RANGE_WIDTH_DAYS))
_HOLDINGS_DEFAULT_RANGE = "month"


def _holdings_total_payload(total: "holdings.TotalPoint") -> dict:
    return {
        "start": total.start,
        "value": total.value,
        "priced_names": total.priced_names,
        "unpriced_names": total.unpriced_names,
        "gap_before": total.gap_before,
    }


def do_pipeline_holdings_value(range_: str) -> dict:
    """`GET /pipeline/holdings-value?range=<range>` — unsold stock, valued at market and
    drawn as a series over time (`docs/specs/sales-plan.md` section 1, second half; D225
    already built the sold-cards half above this one).

    REACHED BY `#/revenue`: `app/src/Revenue.tsx` calls it through `getHoldingsValue`.

    READS `price_history_summary`, NEVER THE BUCKET TABLE (D219, amended 2026-09-28):
    `PriceArchive.holding_of` is one indexed read per on-hand SKU.

    THE POSITION IS THE SKU (D212), READ FROM THE `cards` TABLE'S OWN STATE, NEVER THE
    MARKETPLACE'S MIRROR — `pipeline/holdings.py:on_hand_quantities`'s whole argument, this
    route's own copy of `do_pipeline_value`'s `Listing.live` warning.

    THE SERIES SOURCE IS THE ARCHIVE (D219), ONE RANGE AT A TIME, NEVER MERGED (D278). `range`
    defaults to `month`, the finest range the archive keeps and the closest thing to a daily
    mark; the other three ranges answer to the same route, one call each, never combined into
    one series here or anywhere downstream. `totals[]` is cut to the span the range's label
    names; `headline` is the whole held shelf at each SKU's newest price, the same for every range.
    The per-SKU series stays off the wire: no screen reads it.

    SEALED PRODUCT IS A NAMED, COUNTABLE EXCLUSION, STATED ON THIS PAYLOAD RATHER THAN A
    FOOTNOTE A SCREEN MIGHT DROP (the owner's ruling, 2026-09-20: *"still stands — singles,
    stated gap"*). `sealed_excluded` names the count and the reason together, so a caller
    cannot forward the number without the sentence that makes it honest.

    A PLAIN READ, LIKE `do_pipeline_price_now` AND `do_product_history` BEFORE IT: no socket,
    no run, no write to the archive or to the corpus. `at` carries this read's own moment —
    the SERIES' own dates are what age, one range at a time, never this route's clock.
    """
    if range_ not in _HOLDINGS_RANGES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "range_unknown",
            f"{range_!r} is not an archived range. Choose one of {', '.join(_HOLDINGS_RANGES)}.",
        )
    try:
        snapshot = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError) as exc:
        files.log_cause('store read', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unreadable",
            f"The store could not be read because {files.plain_cause(exc)}, so nothing can be valued. Try again, and if it repeats, restart the app on the Mac.",
        ) from None

    report = holdings.build_holdings_report(
        snapshot.inventory, snapshot.archive, snapshot.ledger, range_, master.now()
    )

    return {
        "range": report.range,
        "width_days": report.width_days,
        "history_begins": report.history_begins,
        "at": report.at,
        "on_hand_names": report.on_hand_count,
        "headline": {
            "value": report.headline.value,
            "priced_names": report.headline.priced_names,
            "oldest": report.headline.oldest,
        },
        "totals": [_holdings_total_payload(t) for t in report.totals],
        "unmarked": {
            "names": report.unmarked_count,
        },
        "sealed_excluded": {
            "names": report.sealed_excluded_count,
            "reason": (
                "Sealed product has no card record, so this store cannot count what is on "
                "the shelf. Only sales of sealed product are known; unsold sealed stock is "
                "not counted here."
            ),
        },
    }


def do_pipeline_movers() -> dict:
    """`GET /pipeline/movers` — live SKUs whose market moved more than 10% since they were first
    seen live, with direction and amount, and the last scheduled read's note (DEBT69).

    A PLAIN READ. No socket, no write, and nothing here changes a price: `#/pricing` draws it and
    the person decides. THEN is the archive bucket covering the SKU's `first_seen_live` day (not its listing day)
    (D219), NOW is the `readings` table (D189). A SKU with no THEN is counted in `unmeasured`, and one
    with a THEN and no NOW in `unpriced`: never dropped. `refresh` is `pipeline/pricerefresh.py`'s note,
    or null if no scheduled read has ever run. `live_unread` says that the export of live listings is
    there and cannot be read, so a `listed` of 0 then does not mean that nothing is listed.
    """
    try:
        snapshot = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError) as exc:
        files.log_cause('store read', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unreadable",
            f"The store could not be read because {files.plain_cause(exc)}, so no price moves can be shown. Try again, and if it repeats, restart the app on the Mac.",
        ) from None
    # THE SUBJECTS ARE EVERY SKU IN THE NEWEST LIVE EXPORT WITH A COPY LIVE, which the daily read
    # keeps current. Its date is `Listing.first_seen_live` where `reconcile --live` has written one:
    # the first export that held the SKU, NOT the day it was listed. A subject with no such date
    # is counted unchecked, never dropped. Nothing here writes a `Listing` (D87, D104).
    _, live_listing = _newest_live_listing()
    live_skus = [sku for sku, (_, held) in live_listing.items() if held and held > 0]
    listed = {}
    for sku in live_skus:
        entry = snapshot.inventory.listings.get(sku)
        day = clock.day_of(entry.first_seen_live) if entry is not None else None
        if day is not None:
            listed[sku] = day
    summary = snapshot.archive.summary
    now = {sku: r.market for sku, r in snapshot.readings.entries.items()}

    def points_of(sku: str) -> list:
        return [p for row in summary.where(sku=sku) for p in row.points]

    found, unmeasured = price_movers.movers(listed, now, points_of)
    unpriced = price_movers.unpriced(listed, now, points_of)
    rows = []
    for m in found:
        facts = snapshot.skus.entries.get(m.sku)
        rows.append({
            "sku": m.sku,
            # `skus` has no row for a SKU never read from an export; the reading names it then.
            "name": facts.product_name if facts else snapshot.readings.entries[m.sku].name,
            "set": facts.set_name if facts else None,
            "number": facts.number if facts else None,
            "condition": facts.condition if facts else None,
            "first_seen": listed[m.sku].isoformat(),
            "then": tcgcsv.format_price(m.then),
            "now": tcgcsv.format_price(m.now),
            "change": str(m.change.quantize(Decimal("0.001"))),
            "direction": m.direction,
        })
    return {
        "threshold": str(price_movers.THRESHOLD),
        "listed": len(live_skus),
        "live_unread": not live_skus and _live_unread(_live_rows_for_trends()),
        "unmeasured": unmeasured - unpriced + len(live_skus) - len(listed),
        "unpriced": unpriced,
        "movers": rows,
        "refresh": pricerefresh.read_status(),
    }


def do_pipeline_value() -> dict:
    """`GET /pipeline/value` — every card on hand, with what it is worth and where it sits.

    THE QUESTION IS PHYSICAL AND SO IS THE UNIT: one row per COPY, never per SKU. The owner
    asked to *"immediately see either the most valuable or least valuable cards so maybe i
    can easily start querying them for bulk collection and taking them out of boxes"*, and a
    hand goes to a slot rather than to a SKU. Measured on their store: the 122 cards at or
    above $5 are 38 SKUs — Rengar, Trophy Hunter at $40.73 sits in three slots of box 4 and
    Vilemaw in seven — so a per-SKU list would draw 38 rows for 122 physical cards and send
    the operator to a third of the drawer they actually have to open. `pipeline/join.py:
    uncommitted_positions` counts the same way for the same reason.

    IT IS A READ AND IT PRESSES NOTHING — `do_pipeline_worklist`'s posture, and the owner's
    ruling for this screen: *"read-only now, writes once you've used it"*. No child, no
    socket, no lock, no write. Taking a card out of a box is still `#/inventory`'s sale,
    retirement or move, which is where the store already learns a card has left.

    NOTHING ON HAND IS OMITTED, WHICH IS THE PART THAT COSTS FIELDS. 386 of the owner's 2,245
    cards on hand carry no market price at all, and a ranked view that quietly dropped 17% of
    the store would be the silent drop this repo forbids in as many words. So every on-hand
    card is a row, a row with no price carries `market: null` and a `why` naming which of the
    three causes it is, and `unrankable` counts them for the header:

      `never_identified`  captured and never put through a run — 214 of theirs. The remedy is
                          a run, and `#/runs` is where that is pressed.
      `read_nothing`      identified, and the model returned no name and no number — 172 of
                          theirs, every one with a photograph, none in the review or parked
                          queue. The remedy is a human looking at the photograph.
      `no_reading`        a SKU this machine has never seen a market price for — 4 of theirs.
                          The remedy is a join or a live fetch.

    THE BAND IS THE CLIENT'S AND THE FACTS ARE THIS ROUTE'S. Four ways of choosing a band
    were asked for — a typed price, the store's own cut-off, a top-N percentile, and the
    drawers ranked by value — and every one of them is a slice of the same ranked list.
    Computing them here would be four server-side answers that a screen has to keep in step
    with the sort it is already drawing, and a percentile in particular cannot be computed
    without the whole list anyway. The rows arrive sorted by market DESCENDING, unpriced
    last, so the head is the head and reversing it is the tail.

    `boxes` IS NOT A ROLLUP OF `copies` AND MUST NOT BE COMPUTED FROM ONE. It counts every
    card in the drawer including the unpriced ones, because the operator's question at the
    drawer level is *is this whole box bulk* — and on their store the answer is yes twice:
    box 2 is 540 of 542 cards under the cut-off and box 5 is 102 of 102, together 646 cards
    worth $66.79. A rollup computed off priced rows alone would have said box 4 was 418 cards
    when it holds 633, and called the 215 unpriced ones nothing.

    THE LABEL IS COMPOSED FRESH AND THE STORED ONE IS NEVER SERVED — `_relabel_positions`'
    rule (D58, on D56's), through the same `box_views` walk, so a copy that sold after a join
    and a divider moved since both read against the box as it is today. `box` and `index` are
    the store key beside it, exactly as `PricingSku.positions` splits them.
    """
    try:
        inventory = Store().read().inventory
    except (files.StoreError, OSError, ValueError, TypeError) as exc:
        files.log_cause('store read', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unreadable",
            f"The store could not be read because {files.plain_cause(exc)}, so nothing can be valued. Try again, and if it repeats, restart the app on the Mac.",
        ) from None

    found, sources = _readings()
    views = run_resolve.box_views(inventory)
    # THE CORPUS ANSWERS THE ASKING PRICE AND NEVER THE RANKING, and an unreadable one costs
    # only that column — `do_pipeline_pricing`'s call, for its reason: a screen that will not
    # draw because the answers file is malformed is a screen that cannot show you the file.
    try:
        book = corpus.Corpus.read()
    except (decisions.MalformedDecisions, ValueError, OSError):
        book = corpus.Corpus()
    answers = book.to_payload().get("skus") or {}
    threshold = _policy_threshold(book)
    # THE CUT-OFF IS THE STORE'S OWN FIGURE AND `FLOOR` IS ONLY THE FALLBACK (D9, amended
    # 2026-09-09). `policy.threshold` does all three jobs — the price at which a card earns a
    # listing, the price the cheap half goes out at, and the price nothing may go below — so
    # the drawer counts below partition on exactly the line `emit` partitions on.
    cut = _market_of(threshold) or pricing_mod.FLOOR
    listings = inventory.listings

    copies, agg = _value_rows(inventory, found, cut, views, answers, listings)

    # SORTED HERE RATHER THAN ON THE CLIENT, because the percentile band is a slice of this
    # exact order and two sorts of one list is two places for a tie-break to differ. Ties
    # break on `(box, index)`, so a band's rows arrive in walk order within each price — the
    # measurement that shaped this screen is about contiguity, and a stable address order is
    # what lets the cheap band read as 6.5 cards per reach rather than as 1,042 separate trips.
    copies.sort(key=_value_sort_key)

    names = _box_names()
    boxes = _boxes_payload(agg["tally"], names)

    return {
        "at": master.now(),
        "basis": "market",
        "threshold": threshold,
        "sources": sources,
        "copies": copies,
        "boxes": boxes,
        "unrankable": {
            "total": sum(agg["unrankable"].values()),
            **agg["unrankable"],
            "by_box": agg["by_box"],
        },
        "totals": {
            "cards": len(copies),
            "valued": agg["valued"],
            "value": tcgcsv.format_price(agg["total"]),
            # NEW, ADDITIVE FIELDS — the sum of every box's own
            # under_cutoff/at_or_over, so a store-wide chip count needs no row list either,
            # matching `do_pipeline_value_page`'s identical totals block.
            "under_cutoff": sum(seat["under"] for seat in agg["tally"].values()),
            "at_or_over": sum(seat["over"] for seat in agg["tally"].values()),
        },
    }


def do_pipeline_value_page(
    *, band: str, box: Optional[int], after: Optional[str], limit: int
) -> dict:
    """`GET /pipeline/value?band=top|bottom|gaps&box=&after=&limit=` — one page of the same
    ranked list `do_pipeline_value()` returns whole, plus the same aggregates.

    `band` PARTITIONS THE SORTED LIST AND NEVER RE-SORTS IT — `top` is the priced rows in
    `_value_sort_key` order, `bottom` is the SAME rows in the reverse of that order (a real
    ascending comparator, `_value_sort_key_reversed`, not `list.reverse()` on a pre-sorted
    Python list, so a tie group's internal order is deterministic in both directions rather
    than an artifact of which end the caller reversed from), and `gaps` is the unpriced rows
    in `(box, index)` order — natural store order, since there is no market to rank them by.
    `box` narrows every band to one drawer's rows without changing which band's rule chose
    them.

    THE AGGREGATES ARE COMPUTED OVER EVERY ON-HAND ROW REGARDLESS OF `band`/`box`/`after`/
    `limit` — D277's "nothing on hand is omitted" figures never shrink to "what this page
    could see", and the `boxes`/`unrankable`/`totals` blocks are identical across all three
    band requests against the same store state (asserted in T7's `check_value_page`).

    THE CURSOR NAMES A ROW BY ITS VALUE, NEVER BY A LIST INDEX. A card that leaves the store
    between two page fetches shifts every later index; comparing by `(market, box, index)`
    is what keeps the second page starting in the right place regardless — the single most
    important property of this design, and the one T7's stale-cursor case exists to prove.
    """
    if band not in ("top", "bottom", "gaps"):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "band_unknown", f"No such band: {band!r}"
        )
    try:
        inventory = Store().read().inventory
    except (files.StoreError, OSError, ValueError, TypeError) as exc:
        files.log_cause('store read', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unreadable",
            f"The store could not be read because {files.plain_cause(exc)}, so nothing can be valued. Try again, and if it repeats, restart the app on the Mac.",
        ) from None

    found, sources = _readings()
    views = run_resolve.box_views(inventory)  # store-wide caller — every box, by design
    try:
        book = corpus.Corpus.read()
    except (decisions.MalformedDecisions, ValueError, OSError):
        book = corpus.Corpus()
    answers = book.to_payload().get("skus") or {}
    threshold = _policy_threshold(book)
    cut = _market_of(threshold) or pricing_mod.FLOOR
    listings = inventory.listings

    copies, agg = _value_rows(inventory, found, cut, views, answers, listings)
    if box is not None:
        copies = [row for row in copies if row["box"] == box]

    if band == "gaps":
        scoped = sorted(
            (row for row in copies if row["market"] is None),
            key=lambda row: (row["box"], row["index"]),
        )
    else:
        priced = [row for row in copies if row["market"] is not None]
        # STACK FIELDS, COMPUTED OVER THIS BOX-SCOPED PRICED SET, NEVER STORE-WIDE UNSCOPED —
        # `app/src/ValueBands.tsx`'s old client-side `stacks()` grouped the same `pool` this
        # `priced` list is (the whole band, box-filtered, before any percentile/cut-off
        # slicing), and pagination means the client no longer holds that whole list, so
        # "copy N of M" has to travel with the row or the claim silently goes wrong beyond
        # whatever page happens to be loaded.
        sku_total: Dict[str, int] = {}
        for row in priced:
            if row["sku"] is not None:
                sku_total[row["sku"]] = sku_total.get(row["sku"], 0) + 1
        sku_seen: Dict[str, int] = {}
        for row in priced:
            if row["sku"] is None:
                row["stack_index"] = None
                row["stack_of"] = None
                continue
            sku_seen[row["sku"]] = sku_seen.get(row["sku"], 0) + 1
            row["stack_index"] = sku_seen[row["sku"]]
            row["stack_of"] = sku_total[row["sku"]]
        priced.sort(key=_value_sort_key)
        scoped = priced if band == "top" else sorted(priced, key=_value_sort_key_reversed)

    # THE CURSOR IS COMPARED BY THE BAND'S OWN SORT KEY, NEVER BY EXACT ROW IDENTITY. A naive
    # "find the row whose (market, box, index) equals the cursor, and start after it" breaks
    # on a TIE: `gaps` sorts by `(box, index)` with no ties possible, but `top`/`bottom` tie
    # on market whenever two or more copies of one SKU share a price (three RICH copies at
    # $47.57 on the fixture below) — if the EXACT row the cursor named has since left the
    # store (sold, retired, moved), a same-market row that sorted after it in the original
    # page would be silently skipped by an equality search that never finds a match and
    # falls back to "nothing after this remains". Comparing by the SAME KEY the list is
    # sorted by, and taking every row whose key sorts STRICTLY AFTER the cursor's, is correct
    # whether or not the exact row still exists — this is the actual mechanism `after_row`'s
    # comment above promises ("comparing by VALUE") and T7's stale-cursor case exercises it
    # against exactly this tie.
    if band == "gaps":
        def key_of(row):
            return (row["box"], row["index"])
    elif band == "top":
        key_of = _value_sort_key
    else:
        key_of = _value_sort_key_reversed

    after_row = _value_cursor_decode(after)
    start = 0
    if after_row is not None:
        marker_key = key_of(after_row)
        start = len(scoped)
        for i, row in enumerate(scoped):
            if key_of(row) > marker_key:
                start = i
                break
    page = scoped[start : start + limit]
    next_cursor = (
        _value_cursor_encode(page[-1]) if page and start + limit < len(scoped) else None
    )

    names = _box_names()
    boxes = _boxes_payload(agg["tally"], names)
    return {
        "at": master.now(),
        "basis": "market",
        "threshold": threshold,
        "sources": sources,
        "rows": page,
        "next": next_cursor,
        "total": len(scoped),
        "boxes": boxes,
        "unrankable": {
            "total": sum(agg["unrankable"].values()),
            **agg["unrankable"],
            "by_box": agg["by_box"],
        },
        "totals": {
            "cards": sum(seat["cards"] for seat in agg["tally"].values()),
            "valued": agg["valued"],
            "value": tcgcsv.format_price(agg["total"]),
            "under_cutoff": sum(seat["under"] for seat in agg["tally"].values()),
            "at_or_over": sum(seat["over"] for seat in agg["tally"].values()),
        },
    }


# A DIGIT RUN COMPARED AS AN INT, EVERYTHING ELSE AS A LOWERED STRING — a natural sort over
# the RAW `number` column, never a per-game rule. `pipeline/games.py` dispatches a join key
# by game (`number_and_printed_total` for Pokemon, `printed_code` for One Piece and
# Riftbound) because MATCHING one spelling against another needs to know which game it is;
# ORDERING them does not, and re-deriving that dispatch here for a job that only needs
# monotonic order would be the workaround this repo's "check the primitive first" rule
# warns against. `198` sorts after `99` because the digit run is read as one integer, not
# character by character (`"99" < "198"` as text, wrongly); `OP1-1` sorts before `OP1-10`
# for the same reason.
_NUMBER_RUN = re.compile(r"(\d+)")


def _natural_number_key(number: object) -> Tuple[object, ...]:
    text = str(number or "")
    return tuple(int(part) if part.isdigit() else part.lower() for part in _NUMBER_RUN.split(text))


def do_pipeline_sets(images: Optional["stockimages.StockImages"] = None) -> dict:
    """`GET /pipeline/sets` — every on-hand card grouped by game and set, in printed-number
    order, one row per distinct card with its quantity (the owner: *"do i have anyway of
    seeing my inventory by set order? basically a view where i just know what qty of each
    card and then can click in if interested and it pops me to inventory screen?"* — D293).

    `images`, WHEN GIVEN, ADDS `image_url` TO EVERY ROW (`D301`) — see
    `do_pipeline_worklist`'s own paragraph for what `None` answers and why, and
    `pipeline/stockimages.py` for the resolver itself. `printing` rides every row too,
    off the store's own `skus` table (identity-follows-sku.md §3.2) rather than off
    `images`: two SKUs sharing one stock image is exactly the case this field exists
    for, so a foil and a normal printing of one card still read apart.

    ON HAND MEANS STATE `identified`, NARROWER THAN `do_pipeline_value`'s "not a terminal
    state": a captured-and-not-yet-identified card carries no name, set or number to group
    by, so it is not a "card on hand" this view can show anything about.

    AGGREGATED HERE, NEVER SHIPPED PER COPY (the owner's own store: 2,455 on-hand cards
    behind 771 distinct rows across 6 sets). The grouping key is the SKU where the card has
    one; a `sku_unknown` card (D258) groups on its own name and displayed number instead, so
    two unidentified physical copies of the same card still count as one row with `qty: 2`
    rather than vanishing for having no SKU to key on.

    ORDER IS THE SET'S OWN PRINTED NUMBER, `_natural_number_key` OVER THE RAW `number`
    COLUMN. `number_display` (D67) is what ships for the eye — the same composed form every
    other screen already draws, off the same stored column `store/master.py:_card_columns`
    fills — the raw column is read only to sort by.

    A CARD WITH NO SET IS NOT DROPPED (the hard rule against a silent drop): `no_set` is one
    more list, on this same payload, named in a plain sentence by the client rather than by
    this route (D196 — no user-visible string is composed server-side).

    ONE REPRESENTATIVE COPY'S `box` AND `cid` IS ALL A TAP NEEDS. `#/inventory?box=<n>&
    card=<cid>` is `BoxBrowse.tsx`'s existing deep link (`wantedCard`, built for Review's
    place pill) — this route builds no new walk, and lands on a row whose `CopiesPanel`
    already shows every other on-hand copy of the same SKU.

    A PLAIN READ, `do_pipeline_value`'s posture: no socket, no write, no lock.
    """
    try:
        snapshot = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError) as exc:
        files.log_cause('store read', exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unreadable",
            f"The store could not be read because {files.plain_cause(exc)}, so nothing can be grouped. Try again, and if it repeats, restart the app on the Mac.",
        ) from None
    inventory = snapshot.inventory

    groups: Dict[Tuple[str, str], Dict[str, dict]] = {}
    no_set: Dict[str, dict] = {}

    # THE MASTER LIST (the master-set spec, section 3): a SKU is collected when any card of it is
    # `retired` with reason `master_set`, whatever set label that card carries. `retire_reason` is
    # no indexed column, so this reads the retired cards whole. A master-set copy with no SKU
    # cannot be on the list. `pulled` and the other reasons never count.
    master_cards = [
        (card.sku, card.name, card.set_name, card.number,
         master.display_number(card.number, card.printed_total) or "", card.game)
        for card in inventory.cards.where(state=master.RETIRED)
        if card.retire_reason == master.MASTER_SET and card.sku
    ]
    # A BOX'S DELETE BURIES ITS DEPARTED RECORDS (D134), so a master-set card whose box is gone
    # survives only as a `buried` line. That line carries no set name: the SKU table answers
    # for it, and a SKU it does not know lands in `no_set`.
    for event in snapshot.buried():
        if event.get("state") == master.RETIRED and event.get("retire_reason") == master.MASTER_SET and event.get("sku"):
            entry = snapshot.skus.entries.get(str(event["sku"]))
            number = event.get("number")
            master_cards.append((
                event["sku"], event.get("name"), entry.set_name if entry is not None else "",
                number, master.display_number(number, event.get("printed_total")) or "", event.get("game"),
            ))
    collected_skus = {str(card[0]) for card in master_cards}
    on_hand = inventory.cards.select(
        ("box", "idx", "sku", "name", "set_name", "number", "number_display", "game", "cid"),
        state=master.IDENTIFIED,
    )
    on_hand_skus = {str(values[2]) for _key, values in on_hand if values[2]}
    # ONE QTY-0 ROW PER SKU, AND ONLY WHEN NO ON-HAND ROW OF THAT SKU EXISTS IN ANY BUCKET.
    absent: Dict[str, tuple] = {}
    for sku_, name_, set_, number_, display_, game_ in master_cards:
        if str(sku_) not in on_hand_skus:
            absent.setdefault(str(sku_), (None, None, sku_, name_, set_, number_, display_, game_, None))

    for _key, (box_raw, _idx_raw, sku_raw, name, set_name, number, number_display, game, cid), is_on_hand in (
        [(key, values, True) for key, values in on_hand]
        + [(None, values, False) for values in absent.values()]
    ):
        sku = str(sku_raw) if sku_raw else None
        # THREE GROUPING RUNGS, NARROWEST WINS. A SKU is a confirmed identity, so every
        # copy of it is one row. Failing that, a name or a number is still SOMETHING to
        # group two physical copies on. Failing THAT — a card with no SKU, no name and no
        # number, `sku_unknown` at its bluntest — nothing here can tell it apart from
        # another blank card, so grouping on a shared blank key would silently MERGE two
        # distinct physical cards into one row a tap can reach only one of (caught against
        # the owner's own store: 4 such cards, one box, would have collapsed to a single
        # `qty: 4` row). `_key` (`box/idx`, always present) is the fallback that keeps
        # every blank card its own row.
        if sku:
            row_key = sku
        elif name or number_display:
            row_key = f"name:{name or ''}|number:{number_display or ''}"
        else:
            row_key = f"blank:{cid or _key}"
        set_label = str(set_name).strip() if set_name else ""
        bucket = no_set if set_label == "" else groups.setdefault((str(game or ""), set_label), {})
        row = bucket.get(row_key)
        if row is None:
            try:
                box = int(box_raw)
            except (TypeError, ValueError):
                box = None
            sku_entry = snapshot.skus.entries.get(sku) if sku else None
            row = {
                "sku": sku,
                "cid": cid or None,
                "box": box,
                "name": name or None,
                "number_display": number_display or None,
                "qty": 0,
                "collected": False,
                # NULL FOR A `sku_unknown` ROW, WHICH HAS NO SKU TO HOLD THE FACT — the
                # store's own table, never re-derived from a condition string here.
                "printing": sku_entry.printing if sku_entry is not None else None,
                "image_url": stock_image_url(
                    images, game, set_label, number,
                    product_name=sku_entry.product_name if sku_entry is not None else None,
                ),
                "_sort": _natural_number_key(number),
            }
            bucket[row_key] = row
        if is_on_hand:
            row["qty"] += 1

    for bucket in (*groups.values(), no_set):
        for row in bucket.values():
            row["collected"] = row["sku"] in collected_skus

    def _cards_of(bucket: Dict[str, dict]) -> List[dict]:
        rows = sorted(bucket.values(), key=lambda row: row["_sort"])
        for row in rows:
            row.pop("_sort", None)
        return rows

    def _display_set_name(game: str, set_name: str) -> str:
        # THE SAME RESOLUTION THE IMAGE JOIN ALREADY DOES, reused rather than a second
        # regex written client-side (the review round, 2026-09-27): a store's own
        # `set_name` sometimes carries a community code the vendored tree does not
        # ("ME01: Mega Evolution"), and a BLIND strip once broke a set genuinely named
        # with a colon of its own ("Celebrations: Classic Collection" -> "Classic
        # Collection", a real set on a real regression). `images.display_name` tries the
        # unstripped name FIRST, exactly as `_set_id_for` does for the photo, and only
        # answers the stripped form when the catalogue itself resolves it that way — so
        # a colon that is not a code prefix never gets touched. `None` on a join miss (no
        # resolver handed in, or the catalogue has never heard of this set either way)
        # keeps the store's own name, never a guess.
        if images is None:
            return set_name
        return images.display_name(game, set_name) or set_name

    payload_groups = [
        {"game": game or None, "set_name": _display_set_name(game, set_name), "cards": _cards_of(bucket)}
        for (game, set_name), bucket in sorted(groups.items(), key=lambda item: item[0])
    ]

    return {
        "at": master.now(),
        "groups": payload_groups,
        "no_set": _cards_of(no_set),
    }


# ---------------------------------------------------------------- the store-wide reconcile


def do_reconcile_live(payload: dict) -> dict:
    """`POST /pipeline/reconcile-live` — the whole store against one live export (D87).

    FREE, AND IT WRITES ONLY WITH `write`. The preview is the default for the same reason
    `banchi prices adopt` previews: it moves the quantities `pipeline/join.py`'s cap
    arithmetic reads, over every SKU at once, and a settlement nobody watched is how a wrong
    number becomes the new floor.

    NOT RUN-SCOPED, WHICH IS THE WHOLE POINT. `POST /pipeline/runs/<name>/reconcile` exists
    and stays — it answers one import against one Export From Staged. This answers the STORE
    against a full live export, which is the only document that can report the other direction:
    SKUs TCGplayer holds that this pipeline never sent.

    THE FILE IS UPLOADED RATHER THAN NAMED BY PATH, for `_store_upload`'s reason: a route that
    opened any absolute path a request named would be a file-read primitive behind an origin
    header. It lands under `inventory/.reconcile/`, beside the store it is about to settle.
    """
    # THE SAME DOCUMENT THE MARKDOWN READS, AND NOW THE SAME FILE. `fetched` names one this
    # server already holds, so an operator who marks down and then reconciles is acting on ONE
    # reading rather than two downloads taken minutes apart.
    path = _live_export_from(payload)
    argv = [str(BANCHI), "reconcile", "--live", str(path), "--json"]
    if payload.get("write"):
        argv.append("--write")
    code, console = _run_sync(argv, STEP_TIMEOUT_S)
    console, counts = _split_counts(console)
    return {
        "ok": code == 0,
        "exit_code": code,
        "wrote": bool(payload.get("write")) and code == 0,
        "console": console,
        "counts": counts,
        "live_read_at": _live_read_at(),
    }


def _split_counts(console: str) -> Tuple[str, Optional[dict]]:
    """A command's `--json` counts line, taken out of its stdout. None where it printed none."""
    lines = console.split("\n")
    for at in range(len(lines) - 1, -1, -1):
        if not lines[at].startswith('{"counts"'):
            continue
        try:
            counts = json.loads(lines[at])["counts"]
        except (ValueError, KeyError):
            break
        return "\n".join(lines[:at] + lines[at + 1:]), counts
    return console, None


def _live_read_at() -> Optional[str]:
    """When the last live check that wrote read what is live, or None where none is on record. No listing's own
    stamp stands in for it: a sale, a delete and a retirement move those, and no check ran."""
    conn = store_db.connect(files.inventory_dir())
    try:
        return store_db.live_checked_at(conn)
    finally:
        conn.close()


# --------------------------------------------------------- the standing queues, refreshed


def do_queue_refresh(payload: dict) -> dict:
    """`POST /queues/refresh` — re-resolve every OPEN queue entry, store-wide.

    FREE, RE-RUNNABLE, AND IT WRITES ONLY WITH `write` — `do_reconcile_live`'s shape, for
    `do_reconcile_live`'s reason: it rewrites every open entry at once, and a migration
    nobody watched is how a wrong number becomes the new floor. The preview is the default.

    NOT RUN-SCOPED, WHICH IS THE WHOLE POINT, and the same sentence D87 wrote one screen over.
    `store/queues.py:upsert` refreshes an entry and is reached only from `queues.apply_run`,
    which is reached only from a join; a join is scoped to a run and a run to a box, so an
    entry whose box holds no live run froze at the code that wrote it. Measured on the
    owner's store: 513 of 565 entries carried neither the `rarity` that landed on candidate
    rows on 2026-09-11 nor D137's Near Mint filter, and no re-join could reach them.

    NO FILE IS UPLOADED AND NO PATH IS NAMED ON THE WIRE, which is where this differs from
    `do_reconcile_live`. The exports are the ones the joined runs already recorded, chosen by
    the command itself — and that is not a shortcut: what the frozen entries need is the
    LADDER as it stands now, which repairs them against the very file they were joined
    against. A route that took a path would be `_store_upload`'s file-read primitive behind
    an origin header for no gain.

    STDOUT VERBATIM, like every other command on this server (D33). The command's own report
    names what it would change, what it refuses and why. The screen keeps it behind "What the
    server said" (D210), beside the command's own counts for the sentence above it.

    A WRITE ALSO ANSWERS `left`, how many cards left Review, and `runs`, the runs that hold them, each
    with its own `left`, so the screen can link each run to open. Read off the queues before and after:
    a released entry is gone, and an answered or moved one is not.

    WHAT THE PASS COULD NOT DO COMES AS FIGURES TOO, off the command's `--json` line, because the screen
    says it in its own words: `lost`, the cards a lost price file holds, and `no_export`, the cards with
    no export for their game, with the runs to fetch their lists from.
    """
    argv = [str(BANCHI), "queue", "refresh", "--json"]
    write = bool(payload.get("write"))
    before: set = set()
    if write:
        argv.append("--write")
        held = Store().read()
        before = {key for queue in (held.review, held.parked) for key, entry in queue.entries.items() if not entry.cleared_by_human}
    code, console = _run_sync(argv, STEP_TIMEOUT_S)
    console, counts = _split_counts(console)
    said = json_line(console, "queue_refresh") or {}
    console = "".join(line for line in console.splitlines(keepends=True) if not line.startswith('{"queue_refresh"'))
    answer = {
        "ok": code == 0,
        "exit_code": code,
        # A write with nothing to change wrote nothing: the command's own count says so.
        "wrote": write and code == 0 and bool((counts or {}).get("touched")),
        "console": console,
        "counts": counts,
    }
    if said.get("lost"):
        answer["lost"] = {"held": said["held"], "message": said["lost"]}
    no_export = said.get("no_export") or []
    if not (answer["wrote"] or no_export):
        return answer
    after = Store().read()
    cards = after.inventory.cards
    names = _box_names()

    def listed(run: str) -> bool:
        return (files.runs_dir() / run / run_files.MANIFEST).is_file()

    def holding(keys) -> List[dict]:
        counts = Counter(cards[key].run for key in keys if key in cards and cards[key].run)
        return [{**_summary(files.runs_dir() / run, names), "left": counts[run]} for run in sorted(counts) if listed(run)]

    def game_of(card) -> str:
        return str(game_registry.get(card.game or game_registry.DEFAULT_GAME)["display"])

    def runs_to_fetch(keys) -> dict:
        """`runs`, runs whose matches cover every waiting card's set (`_asks_for`): no linked run can be left
        out, and the next re-check reads all their lists (`cli/requeue.py` `catalogs_from`). A card that
        no run's match would ask for keeps its own run linked, where the refusal names what to set. `left` counts
        each card once, on its own run where that is linked and asks for its set. `again` says that a card is
        counted on another run than its own, so only that next re-check prices it. `games` names the games of
        every card, those in no run too."""
        waiting = {key: cards[key] for key in keys if key in cards and cards[key].run and listed(cards[key].run)}
        asks = {run: _asks_for(files.runs_dir() / run) for run in sorted({card.run for card in waiting.values()})}
        need_of: Dict[str, tuple] = {}
        asked_by: Dict[tuple, Set[str]] = {}
        for key, card in waiting.items():
            game = card.game or game_registry.DEFAULT_GAME
            line = game_registry.get(game).get("tcgplayer_category_id") or game
            hint = _set_key(game, card.set_hint)
            need = (line, hint)
            found = {
                run for run, lists in asks.items() if line in lists and (lists[line] is None or hint in lists[line])
            }
            if not found:
                # With no set named, only the card's own run can say which to add.
                need = need if hint else (line, hint, card.run)
                found = asked_by.get(need, set()) | {card.run}
            need_of[key] = need
            asked_by[need] = found
        chosen: List[str] = []
        unmet = Counter(need_of.values())
        while unmet:
            own = Counter(waiting[key].run for key, need in need_of.items() if need in unmet)
            best = max(asks, key=lambda run: (sum(n for need, n in unmet.items() if run in asked_by[need]), own[run], run))
            chosen.append(best)
            unmet = Counter({need: n for need, n in unmet.items() if best not in asked_by[need]})
        for run in list(reversed(chosen)):
            if all(found & (set(chosen) - {run}) for found in asked_by.values()):
                chosen.remove(run)
        held: Dict[str, Counter] = {}
        again = False
        for key, need in need_of.items():
            usable = [run for run in chosen if run in asked_by[need]]
            run = waiting[key].run if waiting[key].run in usable else usable[0]
            again = again or run != waiting[key].run
            held.setdefault(run, Counter())[game_of(waiting[key])] += 1
        return {
            "runs": [
                {**_summary(files.runs_dir() / run, names), "game_display": " and ".join(sorted(games)), "left": sum(games.values())}
                for run, games in sorted(held.items(), key=lambda row: (sorted(row[1]), row[0]))
            ],
            "again": again,
            "games": sorted({game_of(cards[key]) for key in keys if key in cards}),
        }

    if no_export:
        answer["no_export"] = {"total": len(no_export), **runs_to_fetch(no_export), "stopped": said["no_file"]}
    if answer["wrote"]:
        left = before - set(after.review.entries) - set(after.parked.entries)
        answer["left"] = len(left)
        answer["runs"] = holding(left)
    return answer


# ------------------------------------------------------------------------ the rescue, D145

def _extract_rescue_report(text: str) -> Optional[dict]:
    """`cmd_rescue.run --json`'s own report line, read out of its stdout.

    THIS USED TO BE A SUBSTRING PARSER OVER THE COMMAND'S ENGLISH PROSE, AND THE COORDINATOR
    NAMED WHY THAT WAS THE WRONG FIX: only one of its six reason branches (`not_stranded`) was
    ever exercised by a real run through the real command, so reword a sentence in
    `cli/cmd_rescue.py` and five reasons silently become the wrong code or none at all, with
    every check still green — a guard that cannot see its subject. The cause was that the
    command had no machine-readable output; the fix is that it does now.
    `cli/cmd_rescue.py --json` prints exactly one line of compact JSON (`_report_line`) on
    every path — every refusal, the already-rescued no-op, the preview, and the write — and
    this function is the whole of what reads it: scan lines from the end (the report line is
    always the last thing printed, ahead only of a raised `RunError`'s own prose reaching
    stdout through `cli/__main__.py`'s exception handler) and return the first one that parses
    as a JSON object. `None` means the command crashed before reaching any of `run`'s own
    return or raise statements — `_open_run` above already guards the one case that would
    (a missing run directory), so this is the honest "I don't know" rather than a guess.
    """
    for line in reversed(text.splitlines()):
        line = line.strip()
        if not line.startswith("{") or not line.endswith("}"):
            continue
        try:
            parsed = json.loads(line)
        except (json.JSONDecodeError, ValueError):
            continue
        if isinstance(parsed, dict) and "reason" in parsed and "counts" in parsed:
            return parsed
    return None


def do_run_rescue(name: str, payload: dict) -> dict:
    """`POST /pipeline/runs/<name>/rescue` — D145's repair, offered from the run it strands.

    FREE, PREVIEW BY DEFAULT, `write` GATED — `do_queue_refresh`'s shape, for the same reason:
    a rescue re-addresses every one of a stranded run's records at once, and a write nobody
    watched is how a wrong destination becomes the new positions. `cmd_rescue.run` itself
    refuses a run that is not stranded, so this route adds no policy of its own; it is the
    command, reached from a screen instead of a terminal (the standing rule that a route with
    no client half is not "done").

    NOT IN `FREE_STEPS`, deliberately: it is not one of `join`/`emit`/`reconcile` and needs its
    own dispatch, matched ahead of `_RUN_STEP_RE` in `capture_server.py` for the same reason
    `/export` is — `[a-z]+` would otherwise swallow `rescue` as a step that does not exist.

    THE RESPONSE IS STRUCTURED, NOT `console`, ON THE OWNER'S 2026-09-13 RULING that raw
    machine text is never visible on the front end, not even behind a disclosure. `--json`
    asks `cmd_rescue.run` for its own machine-readable line (`_extract_rescue_report`) instead
    of matching substrings out of its prose; the full stdout — prose AND that line — is written
    to `runs/<name>/logs/rescue-<stamp>.log` and never returned on the wire, for a person at
    the machine to read and for no screen ever to.
    """
    directory = _open_run(name)
    write = bool(payload.get("write"))
    argv = [str(BANCHI), "rescue", str(directory), "--json"]
    if write:
        argv.append("--write")
    code, console = _run_sync(argv, STEP_TIMEOUT_S)

    log_dir = directory / records.RESCUE_DIR
    log_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    log_path = log_dir / records.rescue_log(stamp)
    log_path.write_text(console, encoding="utf-8")

    parsed = _extract_rescue_report(console) or {
        "reason": None,
        "counts": {"records": None, "no_digest": 0, "rebound": 0, "not_on_shelf": 0, "ambiguous": 0},
        "destination": None,
        "already_rescued": None,
        "new_run": None,
    }
    ok = code == 0
    counts = parsed.get("counts") or {}
    return {
        "ok": ok,
        "exit_code": code,
        "wrote": write and ok and parsed.get("new_run") is not None,
        "run": directory.name,
        "reason": None if ok else parsed.get("reason"),
        "counts": {
            "records": counts.get("records"),
            "rebound": counts.get("rebound", 0),
            "not_on_shelf": counts.get("not_on_shelf", 0),
            "ambiguous": counts.get("ambiguous", 0),
        },
        "destination": parsed.get("destination"),
        "already_rescued": parsed.get("already_rescued"),
        "new_run": parsed.get("new_run"),
        "log": str(log_path.relative_to(files.runs_dir())),
    }


# ------------------------------------------------------------- the stale-listing markdown


MARKDOWNS = cmd_reprice.DIRNAME
_STAMP = re.compile(r"^[0-9]{8}-[0-9]{6}$")


def _markdowns_dir() -> Path:
    return files.inventory_dir() / MARKDOWNS


def _stamps() -> List[str]:
    root = _markdowns_dir()
    if not root.is_dir():
        return []
    return sorted(
        (entry.name for entry in root.iterdir()
         if entry.is_dir() and _STAMP.match(entry.name)),
        reverse=True,
    )


def _open_markdown(stamp: str) -> Path:
    """One markdown directory, by stamp. Matched by SHAPE and then by MEMBERSHIP.

    `do_pipeline_file`'s rule, one directory over: the pattern refuses a path segment, and
    the membership check refuses a well-shaped name that is not actually a markdown this
    store made. Nothing built out of a request is joined onto a path until both have passed.
    """
    if not _STAMP.match(stamp or ""):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "stamp_invalid",
            f"{stamp!r} is not a markdown stamp.",
        )
    if stamp not in _stamps():
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_markdown",
            f"There is no markdown called {stamp}. Start a new one from Pricing.",
        )
    return _markdowns_dir() / stamp


# THE FOUR FIELDS OF A MARKDOWN'S MANIFEST THE LIST DRAWS, kept per version of the file (`files.FileMemo`).
# The manifest is ~230 KB a markdown and holds a row per SKU; the list needs `at`, `asked`, `source` and
# how many SKUs, so the memo holds those and not the manifest.
_MARKDOWN_FACTS = files.FileMemo()


def _markdown_facts(manifest: Path) -> Tuple[Any, dict, Any, int]:
    """`(at, asked, source path, SKU count)` off one markdown manifest; `(None, {}, None, 0)` for a
    markdown whose manifest is not there. A manifest that will not parse raises `files.StoreError`, as
    before, and is not kept."""
    def facts(path: Path) -> Tuple[Any, dict, Any, int]:
        payload = files.read_json(path, {}) or {}
        return (
            payload.get("at"),
            payload.get("asked") or {},
            (payload.get("source") or {}).get("path"),
            len(payload.get("skus") or {}),
        )

    try:
        return _MARKDOWN_FACTS.get(manifest, facts)
    except (FileNotFoundError, NotADirectoryError):
        return None, {}, None, 0


def _markdown_summary(stamp: str) -> dict:
    """One markdown, as the screen needs it: what it asked, and which files exist.

    The manifest is read for `asked` and the SKU count and for nothing else. Whether the
    upload has been written is answered by the FILE being there rather than by a flag in the
    manifest, because the flag could be true of a file somebody deleted.
    """
    directory = _markdowns_dir() / stamp
    at, asked, source, skus = _markdown_facts(directory / cmd_reprice.MANIFEST)
    return {
        "stamp": stamp,
        "at": at,
        "asked": dict(asked),
        "source": source,
        "skus": skus,
        "files": [
            row["name"] for row in _artifacts(directory)
        ],
        # THE SEND'S RECEIPT (`push.json`): what TCGplayer took for this markdown, with
        # `published_at` once it is live. Read off disk on every list, never cached: a send and a
        # rollback both refuse over a published upload.
        "pushed": _read_push(directory),
    }


def do_markdowns() -> dict:
    """`GET /pipeline/markdowns` — every markdown this store has written. Free, reads only."""
    return {"markdowns": [_markdown_summary(stamp) for stamp in _stamps()]}


def do_markdown_list(payload: dict) -> dict:
    """`POST /pipeline/markdowns` — which live listings are stale, and what they would become.

    FREE, RE-RUNNABLE, AND IT WRITES ONLY WITH `write`, which is `do_reconcile_live`'s shape
    and for a related reason: the preview is the whole point of the press. What it reports is
    a proposal about money, over the whole store at once, and the operator has to be able to
    look at it before a file exists.

    IT SPENDS NOTHING AND DELETES NOTHING AT TCGPLAYER. The file `write` produces is a
    worklist — it is not uploaded anywhere by this process, and every row of it carries
    `Add to Quantity` 0, so it cannot change a quantity even if it were.

    THE STAMP IS DISCOVERED BY DIFFING THE DIRECTORY, not parsed out of the command's stdout.
    `reprice list` names the directory it made in a sentence meant for a person, and a route
    that scraped that sentence would break the moment the sentence was reworded.
    """
    path = _live_export_from(payload)
    # An unreadable file is a refusal with its own sentence: the command's output reaches no screen as words.
    try:
        tcgcsv.read_export(path)
    except tcgcsv.MalformedCsv as said:
        # THE READER'S OWN WORDS NAME COLUMNS AND BYTES, so they go behind "What the server said". Where they name
        # a line, the title names it too: that is the line to look at.
        line = str(said).partition(":")[0]
        what = f"{line} of this file" if line.startswith("Line ") else "This file"
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "export_unreadable",
            f"{what} is not as TCGplayer writes it. Nothing was read from it.",
            {"detail": f"{said}."},
        ) from None
    except tcgcsv.UNREADABLE:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "export_unreadable", "This is not a price export. Nothing was read from this price file."
        ) from None

    argv = [str(BANCHI), "reprice", "list", str(path), "--report"]
    argv += ["--read-at", _read_at(payload) or "none"]
    argv += _markdown_flags(payload)
    write = bool(payload.get("write"))
    if write:
        argv.append("--write")

    before = set(_stamps())
    code, console = _run_sync(argv, STEP_TIMEOUT_S)
    fresh = sorted(set(_stamps()) - before, reverse=True)
    report, console = _take_report(console, "reprice_list")
    return {
        "ok": code == 0,
        "exit_code": code,
        "wrote": write and code == 0,
        "console": console,
        "stamp": fresh[0] if fresh else None,
        # WHY IT FAILED, as a code the screen titles. None for a read that worked.
        "code": None if code == 0 else report.get("code") or "read_failed",
    }


#: The date and time TCGplayer, or this server's own fetch, puts in an export's file name.
_NAMED_AT = re.compile(r"(\d{8})[-_](\d{6})")


def _read_at(payload: dict) -> Optional[str]:
    """When the export this read is made from was taken, or None where its name cannot say.

    A READ IS AS OLD AS ITS FILE. This server's fetch names its file in UTC. TCGplayer's own
    download names it on the owner's clock (US Central). A time more than a day ahead dates nothing.
    """
    fetched = payload.get("fetched")
    name = str(fetched if fetched is not None else (payload.get("export") or {}).get("name") or "")
    found = _NAMED_AT.search(name)
    if found is None:
        return None
    try:
        moment = datetime.strptime("".join(found.groups()), "%Y%m%d%H%M%S")
    except ValueError:
        return None
    ours = fetched is not None or name.startswith(LIVE_PREFIX)
    moment = moment.replace(tzinfo=timezone.utc if ours else clock.CENTRAL).astimezone(timezone.utc)
    now = datetime.now(timezone.utc)
    if moment - now > timedelta(days=1):
        return None
    return min(moment, now).isoformat(timespec="milliseconds")


def json_line(console: str, key: str) -> Optional[dict]:
    """A command's one JSON line carrying `key`, read from the end. `_extract_rescue_report`'s
    rule: the command prints a machine-readable line, and this is the whole of what reads it."""
    for line in reversed(console.splitlines()):
        line = line.strip()
        if not (line.startswith("{") and line.endswith("}")):
            continue
        try:
            parsed = json.loads(line)
        except ValueError:
            continue
        if isinstance(parsed, dict) and isinstance(parsed.get(key), dict):
            return parsed[key]
    return None


def _take_report(console: str, key: str) -> Tuple[dict, str]:
    """The command's `--report` line, and the console without it: a person reads the console."""
    report = json_line(console, key) or {}
    start = '{"' + key + '"'
    kept = [line for line in console.splitlines() if not line.strip().startswith(start)]
    return report, "\n".join(kept)


def _markdown_flags(payload: dict) -> List[str]:
    """The allowlisted flags, one at a time, each validated here.

    AN ALLOWLIST AND NEVER A PASSTHROUGH, which is this module's standing rule: a request
    that could append arbitrary argv to `./banchi` would be a shell. Every value is either
    coerced to a number here or matched against a set the CLI also knows.
    """
    argv: List[str] = []
    days = payload.get("days")
    if days is not None:
        argv += ["--days", str(_positive(days, "days"))]
    rule = payload.get("rule")
    percent = payload.get("percent")
    if rule is not None:
        text = str(rule)
        if not re.match(r"^(match|undercut:[0-9]+(\.[0-9]+)?|markup:[0-9]+(\.[0-9]+)?)$", text):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "rule_invalid",
                f"{text!r} is not a pricing rule. match | undercut:PCT | markup:PCT.",
            )
        argv += ["--rule", text]
    elif percent is not None:
        argv += ["--percent", str(_number(percent, "percent"))]
    basis = payload.get("basis")
    if basis is not None:
        if basis not in reprice.BASES:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "basis_invalid",
                f"{basis!r} is not a basis. One of: {', '.join(reprice.BASES)}.",
            )
        argv += ["--basis", str(basis)]
    above = payload.get("above_market")
    if above is not None:
        argv += ["--above-market", str(_number(above, "above_market"))]
    limit = payload.get("limit")
    if limit is not None:
        argv += ["--limit", str(_positive(limit, "limit"))]
    cap = payload.get("cap")
    if cap is not None and str(cap).strip() != "":
        try:
            argv += ["--cap", str(reprice.check_cap(cap))]
        except reprice.InvalidCap as exc:
            raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "cap_invalid", str(exc)) from None
    if payload.get("again"):
        argv.append("--again")
    return argv


def _number(value, field: str) -> Decimal:
    try:
        parsed = tcgcsv.parse_price(str(value))
        if parsed is None:
            raise ValueError("blank")
        return parsed
    except (ArithmeticError, ValueError):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "number_invalid",
            f"`{field}` is {value!r}, which is not a number.",
        ) from None


def _positive(value, field: str) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = -1
    if number < 0:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "number_invalid",
            f"`{field}` is {value!r}, which is not a whole number of 0 or more.",
        )
    return number


#: Where a fetched live export is kept, and what it is named. MOVED TO `store/files.py`
#: (D189), because `pipeline/readings.py:collect` now reads this same directory
#: to arbitrate a market reading and `pipeline/` cannot import `server/` — the layering runs
#: the other way. Aliased here, under their original names, because this module still WRITES
#: into it (`do_live_export`) and `harness/tests/t7/pipeline_fetch.py` and `harness/tests/t7/value.py` still spell them
#: `pipeline_routes.LIVE_DIR` / `pipeline_routes.LIVE_PREFIX`.
LIVE_DIR = files.LIVE_DIRNAME
LIVE_PREFIX = files.LIVE_PREFIX


_NEWEST_LIVE: Dict[str, object] = {}


def _newest_live_listing() -> Tuple[Optional[str], Dict[str, Tuple[Optional[str], int]]]:
    """`(name, SKU -> (the asking price, live copies))` off the newest live export on disk, or
    `(None, {})` when none was ever fetched. Read once per file CONTENT: the key is the name with the
    file's size and modified time. The name alone is not enough, because a fetch names its file to the
    second (`do_live_export`) and a second fetch in the same second rewrites the same name."""
    newest = _newest_live_export()
    if newest is None:
        return None, {}
    try:
        stat = newest.stat()
    except OSError:
        return None, {}
    key = (str(newest), stat.st_size, stat.st_mtime_ns)
    if _NEWEST_LIVE.get("key") != key:
        try:
            export = tcgcsv.read_export(newest)
            rows = export.rows
        except (tcgcsv.MalformedCsv, OSError):
            return None, {}
        from pipeline import sendguard

        # PER SKU: `live_by_sku` refuses a bad or missing quantity, and the SKU it refused is
        # unknown (None), never 0. A bad row takes only its own SKU.
        try:
            header_ok = bool(sendguard.live_by_sku([], export.header) == {})
        except ValueError:
            header_ok = False
        listing: Dict[str, Tuple[Optional[str], Optional[int]]] = {}
        cells: Dict[str, Tuple[str, str, str]] = {}
        for row in rows:
            sku = tcgcsv.sku_cell(row)
            if not sku:
                continue
            cells.setdefault(
                sku,
                (row.get(tcgcsv.PRODUCT_LINE_COLUMN, ""), row.get(tcgcsv.NUMBER_COLUMN, ""), row.get(tcgcsv.CONDITION_COLUMN, "")),
            )
            try:
                price = tcgcsv.parse_price(str(row.get(tcgcsv.PRICE_COLUMN) or ""))
            except ArithmeticError:
                price = None
            before = listing.get(sku, (None, 0))
            try:
                if not header_ok:
                    raise ValueError("no live quantity column")
                got = sendguard.live_by_sku([row], export.header)[sku]
                copies = None if before[1] is None else before[1] + got
            except ValueError:
                copies = None
            listing[sku] = (
                tcgcsv.format_price(price) if price is not None else before[0],
                copies,
            )
        _NEWEST_LIVE.clear()
        _NEWEST_LIVE.update({"key": key, "listing": listing, "cells": cells})
    return newest.name, dict(_NEWEST_LIVE["listing"])  # type: ignore[arg-type]


def _live_now(
    live_name: Optional[str], listing: Dict[str, Tuple[Optional[str], int]], sku: str
) -> Optional[dict]:
    """What TCGplayer holds of one SKU, off `_newest_live_listing`'s answer. None where no live export was
    ever fetched, or where its count for this SKU is unknown, which is never 0."""
    held = listing.get(sku)
    if live_name is None or (held is not None and held[1] is None):
        return None
    return {"export": live_name, "copies": held[1] if held else 0, "price": held[0] if held else None}


def _live_price(sku: str, held: Optional[dict]) -> Optional[str]:
    """The SKU's price in the newest export of live listings that was fetched (`held`, `_live_now`'s), where
    that export lists it with copies and can show it (`_price_read_shows`)."""
    if held is None or not held["copies"] or held["price"] is None:
        return None
    read_at = _export_read_at(held)
    return None if read_at is None else _price_read_shows(sku, held["price"], read_at)


def _export_read_at(held: dict) -> Optional[float]:
    """When the live export behind `held` was read (UNIX seconds), or None where the file cannot be asked."""
    try:
        return (files.inventory_dir() / LIVE_DIR / held["export"]).stat().st_mtime
    except OSError as exc:
        files.log_cause("price facts", exc)
        return None


def _price_read_shows(sku: str, price: Optional[str], read_at: float) -> Optional[str]:
    """`price` off an export read at `read_at`, or None where that read was made before a publish could show in
    it (`cmd_reprice.published_recently`, D273), or where the receipts that say so cannot be read."""
    try:
        unshown = cmd_reprice.published_recently(datetime.fromtimestamp(read_at, timezone.utc))
    except (files.StoreError, OSError, ValueError, TypeError, AttributeError) as exc:
        files.log_cause("price facts", exc)
        return None
    return None if sku in unshown else price


def _listed_now(copies: int, entry: Optional[master.Listing], read_at: Optional[float]) -> int:
    """The copies for sale now, by the rules the store's own count follows: the newer of `copies`, read at
    `read_at`, and the store's reading (`master.Listing.live_reading`), less each copy sold here that the read
    does not hold (`sales_pending`). `read_at` None is a count with no date: it stands, and every counted sale
    comes off."""
    if entry is None:
        return copies
    as_of = None if read_at is None else clock.iso(datetime.fromtimestamp(read_at, timezone.utc))
    return max(0, entry.live_reading(copies, as_of) - entry.sales_pending(as_of))


def do_live_export() -> dict:
    """`POST /pipeline/live-export` — fetch the operator's own live listings from TCGplayer.

    FREE, AND IT IS NOT THE ROUTE THAT SPENDS — `do_pipeline_export`'s sentence, and for its
    reason: this is a download of the operator's own Pricing tab, nothing starts a child and
    nothing here can put a number on an invoice. What it does that almost nothing else does is
    read a secret and open a socket, which is why the call lives behind one function in
    `server/tcg_export.py`.

    THE SECOND DOCUMENT, NOT THE SECOND SCOPE. `POST /pipeline/runs/<name>/export` fetches the
    CATALOGUE — `MyInventory: False`, narrowed to a run's sets, whose whole job is listing cards
    that are NOT listed. This fetches the opposite: everything the operator has live, across
    every product line, which is what `reprice list` and `reconcile --live` both read. See
    `tcg_export.LIVE_QUERY` for the request, which was MEASURED off the portal's own
    `Export From Live` button rather than designed — a GET with two query parameters and no
    scope, because a live inventory has none.

    ONE FETCH FEEDS BOTH CONSUMERS. The file is kept and named, and `POST /pipeline/markdowns`
    and `POST /pipeline/reconcile-live` both accept `fetched: <name>` in place of an upload — so
    an operator who marks down and then reconciles is acting on ONE reading rather than two
    downloads taken minutes apart, which is the same argument `Markdown.tsx` makes for holding
    the uploaded bytes across its two presses.
    """
    directory = files.inventory_dir() / LIVE_DIR
    directory.mkdir(parents=True, exist_ok=True)
    try:
        body = tcg_export.fetch_live()
    except tcg_export.FetchRefusal as caught:
        # A BAD GATEWAY AND NOT A 500, `do_pipeline_export`'s rule: the failure is at TCGplayer
        # or in the credential this machine holds for it, and every one of these carries a
        # sentence saying which.
        raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, caught.code, str(caught)) from None

    name = f"{LIVE_PREFIX}{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}.csv"
    path = directory / name

    # COLUMNS AND CELLS ARE CHECKED BEFORE THE FILE IS KEPT OR ANY ROW IS WRITTEN. A kept file is
    # the newest reading every later read takes, and a missing column zeroed the stored counts.
    try:
        export = tcgcsv.parse(body, source=path)
    except (tcgcsv.MalformedCsv, UnicodeDecodeError) as exc:
        files.log_cause('export read', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "tcg_unexpected_response",
            "TCGplayer answered with something that is not an export. Nothing was kept. Try again.",
        ) from None
    try:
        sendguard.live_by_sku(export.rows, export.header)  # the send guard's own read
    except sendguard.BadLiveExport as said:
        files.log_cause('export read', said)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "tcg_unexpected_response",
            f"{said} Nothing was kept. Try again.",
        ) from None
    # WHOLE OR NOT AT ALL: the newest file here is what Pricing reads, so a full disk must not leave
    # a cut one.
    files.write_atomic(path, body)

    live_rows = 0
    live_copies = 0
    for row in export.rows:
        held = tcgcsv.parse_quantity(row.get(tcgcsv.LIVE_QUANTITY_COLUMN, ""))
        if held > 0:
            live_rows += 1
            live_copies += held

    # -------------------------------------------------------------- readings cache (D189)
    # THE `export` OBJECT ABOVE IS ALREADY PARSED — this reuses it rather than re-reading
    # `path` a second time, which is the whole cost `pipeline/readings.py:_newest_live_reading`
    # would otherwise pay again on every fetch. `at` comes off the file's own NAME through
    # `live_export_at`, never `master.now()` or the write's wall-clock moment: a full
    # `readings adopt --write` run later reads this same file and must compute the identical
    # `at`, and `pipeline/readings.py:live_export_at`'s docstring is explicit that the stamp
    # in the name is "the only honest clock here" — matching it is what keeps the incremental
    # path and the full recollect path from ever disagreeing about this file's age.
    #
    # SUPERSEDES EVERY EXISTING `live` SOURCE, NOT JUST THIS ONE'S OWN NAME. Unlike a run
    # table, `_newest_live_reading` only ever credits the SINGLE newest live file — the
    # instant this fetch lands, every SKU any OLDER live file was still carrying in `readings`
    # is no longer backed by anything `collect()` would read, whether or not this file
    # happens to reprice the same SKU. `Store().read()` here is a second, lock-free read; it
    # costs one connection and no full-table scan (`readings_sources` is small).
    at = readings_walk.live_export_at(name)
    if at is not None:
        live_found, live_source = readings_walk.reading_from_export(export, at=at, source=name)
        stale_live = [
            s.name for s in Store().read().readings.sources.values()
            if s.kind == store_readings.KIND_LIVE
        ]
        with Store().write() as writable:
            writable.readings.replace_source(
                store_readings.KIND_LIVE, name, live_found, live_source,
                supersede=stale_live or [name],
            )
            # identity-follows-sku.md §3.2, fill point 2: "A fetched live export (D104), in
            # server/pipeline_routes.do_live_export." Same transaction as the readings
            # replace above — one fetch, one write — and the same `at`/`source` pair
            # `reading_from_export` just used, so the two never disagree about this file's
            # age.
            sku_fill.apply_rows(
                export.rows, at=at, source=name, skus=writable.skus,
                events=writable.inventory.events,
            )

    return {
        "ok": True,
        "fetched": name,
        "at": master.now(),
        "rows": len(export.rows),
        "live_rows": live_rows,
        "live_copies": live_copies,
    }


def _open_live_export(name: str) -> Path:
    """One fetched live export, by name. Shape, then prefix, then membership.

    `_open_markdown`'s RULE, and it is what keeps a name from being a file-read primitive
    guarded only by an origin header.
    """
    if not _DOWNLOADABLE.match(name or "") or not str(name).startswith(LIVE_PREFIX):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "fetched_invalid",
            f"{name!r} is not the name of a fetched live export.",
        )
    path = files.inventory_dir() / LIVE_DIR / name
    if not path.is_file():
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_fetch",
            f"No fetched live export named {name}. Fetch one, or drop a download in.",
        )
    return path


def _live_export_from(payload: dict) -> Path:
    """The live export this request means — a fetched one it names, or bytes it uploaded.

    BOTH, AND NEITHER IS THE FALLBACK. A fetch is the ordinary path now; an upload is what an
    operator does with a download they already have, or when the cookie has expired. A request
    carrying both has not decided which file it means, and guessing would pick the other one.
    """
    fetched = payload.get("fetched")
    upload = payload.get("export")
    if fetched is not None and isinstance(upload, dict):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "fetched_and_export",
            "Send `fetched` (a live export this server holds) or `export` (bytes), never both.",
        )
    if fetched is not None:
        return _open_live_export(str(fetched))
    if not isinstance(upload, dict):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "export_required",
            "Send `export` as {name, content} — TCGplayer's My Pricing export, all printings — "
            "or `fetched` naming one this server already has.",
        )
    target = files.inventory_dir() / ".reprice"
    target.mkdir(parents=True, exist_ok=True)
    return _store_upload(target, upload, "live-")


def do_markdown_apply(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/markdowns/<stamp>/apply` — the edited worklist back, as an upload file.

    THE WORKLIST COMES BACK AS AN UPLOAD, because it left the machine. The operator downloads
    it, opens it in a spreadsheet, and hands back a file the server has never seen — so this
    writes those bytes into the markdown's own directory and runs `reprice apply` against
    them, with the manifest that is already there.

    SENDING NO WORKLIST MEANS "the one you wrote", which is the flow for an operator who did
    not want to edit anything: `reprice list` already put a proposed price on every row.

    OR AS `edits`, WHICH IS WHAT `#/pricing` SENDS (D103). The lens holds `{sku -> price}` and
    no CSV writer: `app/package.json` has exactly two runtime dependencies, and PapaParse — the
    library `CLAUDE.md` requires for this job — is not among them. So the pairs arrive as JSON
    and are materialised HERE with `tcgcsv.write_csv`, the repo's own writer, into the same
    directory and under the same name a hand-back would take.

    IT IS TWO COLUMNS AND THAT IS THE POINT. `reprice apply` reads exactly `TCGplayer Id` and
    `TCG Marketplace Price` out of whatever it is handed, and builds every other byte from the
    manifest. A file with only those two columns is the narrowest possible expression of
    D100's *"the operator's editor is not where the bytes come from"* — there is no column in
    it for a quantity to hide in. Downstream nothing knows the difference, so `read_back`,
    `import_rows`, `check_only_writable_changed`, `check_quantities_zero`, the duplicate sweep
    and the whole-file `raised` refusal all run exactly as they do for a spreadsheet.

    THE TWO ARE MUTUALLY EXCLUSIVE. A request carrying both is a caller that has not decided
    which file it means, and guessing would pick the one it did not.

    PREVIEWS BY DEFAULT, and the write half is the last press before bytes leave for a
    marketplace. What it writes is `import.csv`, whose every row carries `Add to Quantity` 0.
    """
    directory = _open_markdown(stamp)
    worklist = directory / cmd_reprice.WORKLIST
    upload = payload.get("worklist")
    edits = payload.get("edits")
    if isinstance(upload, dict) and edits is not None:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "worklist_and_edits",
            "Send `worklist` (a file the operator edited) or `edits` (the pairs a screen "
            "holds), never both — they are two spellings of the same instruction sheet.",
        )
    if isinstance(upload, dict):
        worklist = _store_upload(directory, upload, "edited-")
    elif edits is not None:
        _check_kind(directory, edits, payload.get("kind"))
        worklist = _write_edits(directory, edits)
    if not worklist.is_file():
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_worklist",
            f"Markdown {stamp} has no edited price sheet to apply. Edit the sheet first.",
        )
    argv = [str(BANCHI), "reprice", "apply", str(worklist)]
    # THE STALE-WRITE GUARD, TRAVELLING TO THE SUBPROCESS. Absent means "did not read one",
    # which the command allows for the terminal user; present-and-behind refuses the whole
    # file before a byte is built. See `cli/cmd_reprice.py:_apply`.
    revision = payload.get("revision")
    if isinstance(revision, str) and revision:
        argv += ["--corpus-revision", revision]
    # THE SKUS THE LIVE TAB SAW TYPED THIS VISIT (`app/src/Pricing.tsx`'s `typedHere`, D273).
    # `corpus.stamp_answers` keeps an answer's old `at` when its value is unchanged, so a
    # retyped-but-identical price cannot be told from an old one by its timestamp alone — the
    # screen is the one witness that saw the keystroke. See `cli/cmd_reprice.py:_apply`.
    typed = payload.get("typed")
    if isinstance(typed, list) and typed:
        skus = ",".join(str(sku).strip() for sku in typed if str(sku).strip())
        if skus:
            argv += ["--typed", skus]
    if payload.get("write"):
        argv.append("--write")
    argv.append("--report")
    code, console = _run_sync(argv, STEP_TIMEOUT_S)
    report, console = _take_report(console, "reprice_apply")
    # WHAT THIS RUN SAYS IT WROTE, never that a file is there: `_apply` exits 0 with nothing
    # written when every row was refused, and an earlier press's `import.csv` would answer.
    wrote = bool(payload.get("write")) and code == 0 and bool(report.get("wrote"))
    from server import send_routes

    unconfirmed = send_routes.markdown_unconfirmed(stamp)
    published_at = (_read_push(directory) or {}).get("published_at")
    return {
        "ok": code == 0,
        "exit_code": code,
        "wrote": wrote,
        # EACH REFUSED ROW AS DATA, and why nothing may be written over a closed read.
        "refused": report.get("refused") or [],
        "closed": report.get("closed"),
        "moved": bool(report.get("moved")),
        # WHAT THE FILE CARRIES, since a refused price is left out of it: the screen counts
        # these, never the prices it asked for.
        **({"skus": cmd_reprice._skus_in(directory / cmd_reprice.IMPORT)} if wrote else {}),
        # A PUBLISHED MARK-DOWN IS NEVER SENT AGAIN, so a screen whose send got no answer
        # knows nothing went.
        **({"published_at": published_at} if published_at else {}),
        # A SEND NOBODY CONFIRMED YET means the next send is refused, so a screen whose send got no
        # answer knows its own prices did not go.
        **({"unconfirmed": True} if unconfirmed else {}),
        "console": console,
        "stamp": stamp,
        # THE NEW DIGEST, SO THE SCREEN CAN ADOPT IT. `apply --write` moves the corpus behind
        # the screen's back — `emit` never did, it only reads — so without this the operator's
        # very next keystroke is refused `corpus_moved` for a write they just made themselves.
        "revision": corpus.revision(),
    }


#: The Live tab's Singles / Sealed filter (the owner's ruling, 2026-09-26), as the apply reads it.
KINDS = ("singles", "sealed")


def _check_kind(directory: Path, edits: object, kind: object) -> None:
    """Refuse the whole request when the screen was filtered to one kind and an edit is the other.

    THE FILTER IS THE SCREEN'S, AND THIS IS WHAT HOLDS IT TO ITS WORD. The Live tab sends the
    prices of the rows it shows, so a filter to Singles must never carry a sealed price. `kind`
    absent is "both", which is the unfiltered tab. The survey's own `sealed` flag decides, and
    a SKU the survey never saw is left to `read_back`'s `not_in_worklist`.
    """
    if kind is None:
        return
    if kind not in KINDS:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "kind_invalid", f"{kind!r} is not one of {', '.join(KINDS)}."
        )
    survey = _survey(directory)
    wrong = sorted(
        str(entry.get("sku"))
        for entry in (edits if isinstance(edits, list) else [])
        if isinstance(entry, dict)
        and str(entry.get("sku") or "") in survey
        and bool(survey[str(entry.get("sku"))].get("sealed")) != (kind == "sealed")
    )
    if wrong:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "kind_mismatch",
            f"The list shows {kind} only, and {len(wrong)} of these prices are for the other "
            f"kind ({', '.join(wrong[:5])}). Nothing was written.",
        )


def _write_edits(directory: Path, edits: object) -> Path:
    """`[{sku, price}]` as the two-column instruction sheet `reprice apply` reads.

    VALIDATED HERE AND SHAPED HERE, because everything past this point treats the file as the
    operator's word. A price is kept as the STRING it arrived as rather than parsed: `read_back`
    compares as `Decimal` and refuses an unreadable cell by name, and re-formatting a figure on
    the way in would be this route having an opinion about money.
    """
    if not isinstance(edits, list) or not edits:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "edits_invalid",
            "Send `edits` as a non-empty list of {sku, price}.",
        )
    rows = []
    for entry in edits:
        if not isinstance(entry, dict):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST, "edits_invalid", "Every edit must be {sku, price}."
            )
        sku = str(entry.get("sku") or "").strip()
        price = str(entry.get("price") or "").strip()
        if not sku or not price:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "edits_invalid",
                f"An edit is missing its sku or its price: {entry!r}",
            )
        rows.append({tcgcsv.SKU_COLUMN: sku, tcgcsv.PRICE_COLUMN: price})
    target = directory / "edited-screen.csv"
    tcgcsv.write_csv(target, (tcgcsv.SKU_COLUMN, tcgcsv.PRICE_COLUMN), rows)
    return target


def _survey(directory: Path) -> Dict[str, dict]:
    """`survey.json`'s rows keyed by SKU, or a refusal naming which half is missing.

    THE MARKDOWN'S ANSWER TO `_history_row`, AND ITS DOCSTRING'S ARGUMENT CARRIES OVER WORD
    FOR WORD: the document that priced this card is the document that says what it is. The
    survey keeps every live row's export bytes verbatim, which is the five identity cells the
    catalogue walk reads, so there is no second source to keep in step and no re-parse of an
    export.
    """
    path = directory / cmd_reprice.SURVEY
    if not path.is_file():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "survey_not_written",
            f"Markdown {directory.name} was made before this view existed. Start a new markdown from the same export.",
        )
    try:
        payload = json.loads(path.read_text("utf-8"))
        rows = payload["skus"]
    except (OSError, ValueError, KeyError) as exc:
        files.log_cause('price survey', exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "survey_unreadable",
            f"The price survey for markdown {directory.name} could not be read because {files.plain_cause(exc)}. Start a new markdown from the same export.",
        ) from None
    # PROJECTED SO BOTH DOCUMENTS ANSWER `_history_for_entry` IN ONE SHAPE. A run's
    # `pricing.json` entry nests the export's own figures under `snap`; a survey row carries
    # `market` at the top because that is `Candidate`'s word for it. The panel draws
    # `snap.market` — the export's price, BESIDE the reading and never mixed into it — so
    # without this a live listing's own asking market read as "the export carries no price for
    # this card", which is a false sentence over a row the export priced.
    return {
        str(row.get("sku") or ""): {**row, "snap": {"market": row.get("market")}}
        for row in rows
        if row.get("sku")
    }


def _survey_envelope(directory: Path) -> Optional[dict]:
    """`survey.json` whole, or None where it is absent or unreadable. The send reads its `at`."""
    try:
        return json.loads((directory / cmd_reprice.SURVEY).read_text("utf-8"))
    except (OSError, ValueError):
        return None


def _markdown_floor(book: "Optional[corpus.Corpus]" = None) -> str:
    """The store's cut-off, which is the floor a markdown may not price below.

    `_policy_threshold`'s body plus the read, and the read is what needs the guard: this is a
    FREE table route over a survey on disk, and an unreadable `prices.json` must not be able
    to stop a screen drawing 441 live listings. An unusable corpus falls back to the constant
    for that function's stated reason — `cli/cmd_reprice.py` is what actually refuses a price,
    it refuses rather than falls back, and a screen drawing a figure is not the enforcement.
    """
    try:
        return _policy_threshold(corpus.Corpus.read() if book is None else book)
    except (OSError, ValueError):
        return str(pricing_mod.THRESHOLD)


def _survey_row(directory: Path, sku: str) -> dict:
    entry = _survey(directory).get(sku)
    if entry is None:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "sku_not_in_markdown",
            f"Markdown {directory.name} surveyed no SKU {sku}. A history is read off the "
            f"export row this markdown stored, so a SKU it never saw has no row here to read.",
        )
    return entry


def do_markdown_table(stamp: str) -> dict:
    """`GET /pipeline/markdowns/<stamp>/table` — every live listing this survey saw (D103).

    THE LENS'S WHOLE INPUT, and free: it reads `survey.json` and holds nothing. What makes it
    a lens rather than a gate is that the refused rows are here too, each carrying the code
    that refused it, so `#/pricing` can draw the operator's entire live inventory and let
    staleness be a filter they loosen rather than a decision taken before the data arrived.

    THE ORDER IS THE FILE'S, WHICH IS THE REPORT'S. `Plan.surveyed` walks the offer by
    `at_risk`, then the deferred, then the refusals in `SKIP_ORDER`; a screen drawing this top
    to bottom draws what the terminal printed.
    """
    directory = _open_markdown(stamp)
    # THROUGH `_survey` FOR THE REFUSALS, then the file once more for the envelope around
    # them. `_survey` is what names a missing or unreadable survey with a code the screen can
    # act on, so it runs first and this read cannot be the one that fails.
    rows = list(_survey(directory).values())
    payload = json.loads((directory / cmd_reprice.SURVEY).read_text("utf-8"))
    # COPIES STILL IN A BOX, per row, from the store's one on-hand test (`master.is_on_hand`), so the
    # Live tab can sink a row whose copies have all left (spec 7b-29). A store that cannot be read
    # sends no figure rather than a zero, which would sink every row.
    try:
        snapshot: Optional[Snapshot] = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError):
        snapshot = None
    inventory = snapshot.inventory if snapshot is not None else None
    if inventory is not None:
        # ONE PASS over the cards, the ledger's own (`_unsent_ledger`'s `on_hand`), never a query per row.
        by_sku = run_resolve._cards_by_sku(inventory)
        rows = [
            {**row, "on_hand": sum(1 for card in by_sku.get(row["sku"], ()) if master.is_on_hand(card))}
            for row in rows
        ]
    # EACH ROW'S GROUP IS `_live_wire`'S, so one SKU has one group here and on `/pipeline/pricing`'s
    # live list. These rows are live listings; the new-copy rule (`worklist.new_copy_groups`) files a
    # listing with no trigger under Needs you. Called as that route calls it: the newest live export
    # and the store give the asking price, market, low, first-seen day and last sale, and nothing is
    # passed in from the survey. A SKU that wire does not carry (no live copies in the newest export)
    # has no `group`; neither has any row when the corpus cannot be read: the owner's settings decide,
    # and a default policy would guess.
    book: Optional[corpus.Corpus] = None
    try:
        book = corpus.Corpus.read()
        groups = {one["sku"]: one["group"] for one in _live_wire(snapshot, book)}
        rows = [{**row, "group": groups[row["sku"]]} if row["sku"] in groups else row for row in rows]
    except (OSError, ValueError):
        pass
    _floor_presets(rows, None if book is None else _policy_threshold(book))
    from server import send_routes

    sent = send_routes.markdown_sent(directory)
    stayed = send_routes.markdown_stayed(stamp)
    return {
        "stamp": stamp,
        # WHAT THIS READ SENT, once it is published: the screen never works it out from a field.
        **({"sent": sent} if sent else {}),
        # EVERY CARD A PRESS LEFT BEHIND, so a reload says it as the press did.
        **({"stayed": stayed} if stayed else {}),
        "asked": payload.get("asked") or {},
        "counts": payload.get("counts") or {},
        "source": payload.get("source") or {},
        "at": payload.get("at"),
        "skus": rows,
        # THE SENTENCES, SENT ONCE RATHER THAN PER ROW AND NEVER RE-WORDED ON THE CLIENT.
        # `pipeline/reprice.py:SKIP_SENTENCE` is the one table; a screen composing its own
        # phrasing for a refusal code is a second description of one fact, which is the drift
        # D16 exists to catch.
        "says": dict(reprice.SKIP_SENTENCE),
        # WHICH CODES MAY NEVER BE PUSHED, so the row can refuse the field rather than let the
        # operator type a price the apply will throw away. Server-side, because `read_back` is
        # what actually enforces it and two lists would drift.
        "unpriceable": list(reprice.UNPRICEABLE_CODES),
        # THE STORE'S OWN CUT-OFF, WHICH IS THE FLOOR (D9, amended 2026-09-09). Read now
        # rather than out of the survey, for `cli/cmd_reprice.py:_apply`'s reason: what a price
        # may not go below is the figure in force at the moment of the press, and the press is
        # what this screen is holding. The constant was here while the apply refused 293 rows
        # against $0.40 on a store set to $0.29, so the sheet drew the wrong figure and the
        # receipt named it.
        "floor": _markdown_floor(book),
        # HOW OLD THIS READ MAY BE AND STILL BE SENT FROM: it must be from today (US Central), so
        # this is the seconds since the day began. The screen offers "Read again" in place of Send
        # past it, and the apply and the send refuse past it. A screen left open over midnight
        # still offers Send once; the server's refusal is the one that counts.
        "stale_after_s": reprice.fresh_for_s(),
    }


def do_markdown_history(stamp: str, sku: str) -> dict:
    """`GET /pipeline/markdowns/<stamp>/history?sku=<sku>` — the reading for one live listing.

    `do_pipeline_history`'s body over the markdown's own document — see `_history_for_entry`
    for why that is one implementation and two addresses, and see that route's header for the
    third-party argument, which is unchanged: it spends nothing, both hosts are public, it
    writes only its own derived cache, and it cannot fire without a press.
    """
    directory = _open_markdown(stamp)
    wanted = _wanted_sku(sku)
    return _history_for_entry(
        _survey_row(directory, wanted), wanted, {"markdown": directory.name}
    )


def do_markdown_trends(stamp: str, skus: Sequence[str] = ()) -> dict:
    """`GET /pipeline/markdowns/<stamp>/trends?sku=…` — the strip, over named SKUs only.

    AN EXPLICIT LIST IS REQUIRED HERE AND OPTIONAL ON A RUN, and the difference is size rather
    than taste. The run route measured 46 SKUs at ~34s of courtesy delay; a survey of the
    owner's live inventory is 441 rows, which is about five and a half minutes at a free
    public mirror for readings nobody asked for. D278's rule is that this is a press, and a
    walk that big would make the press meaningless — so the client sends the rows the operator
    is actually looking at, filtered, in chunks.
    """
    directory = _open_markdown(stamp)
    wanted = [s for s in (str(x).strip() for x in skus) if s]
    if not wanted:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "skus_required",
            "Name the SKUs to read: a survey is the whole live inventory, and walking it "
            "unasked would be ~5.5 minutes at a public mirror. Pass ?sku= per row.",
        )
    return _trends_for_entries(
        _survey(directory),
        wanted,
        {"markdown": directory.name},
        missing=(
            f"Markdown {directory.name} surveyed no SKU {{sku}}. A history is read off the "
            f"export row this markdown stored."
        ),
        skip_at_cap=False,
    )


def do_markdown_file(stamp: str, filename: str) -> Tuple[bytes, str]:
    """`GET /pipeline/markdowns/<stamp>/file?name=<f>` — the worklist and the upload.

    `do_pipeline_file`'s two gates, unchanged: the shape pattern, then membership in what the
    directory actually holds. The import CSV is the file the operator uploads to TCGplayer,
    so it has to be reachable from the browser that asked for it.
    """
    directory = _open_markdown(stamp)
    if not _DOWNLOADABLE.match(filename or ""):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "file_name_invalid",
            f"{filename!r} is not a downloadable markdown artefact.",
        )
    if filename not in {row["name"] for row in _artifacts(directory)}:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_file",
            f"Markdown {stamp} does not have {filename} yet. Finish its price step first.",
        )
    target = directory / filename
    kind = "text/csv" if target.suffix == ".csv" else "text/plain; charset=utf-8"
    return target.read_bytes(), kind


# ------------------------------------------------------------- the staged upload at TCGplayer


def do_markdown_rollback(stamp: str, payload: dict) -> dict:
    """`POST /pipeline/markdowns/<stamp>/rollback` — discard a staged upload at TCGplayer.

    THE UNDO FOR A PUSH, AND ONLY BEFORE IT IS PUBLISHED. Once the rows are live there is
    nothing here to roll back: TCGplayer no longer holds them staged, and the way a live price
    goes back is another markdown (D100 — nothing is deleted to change a price).

    IT IS NARROWER THAN THE PORTAL'S OWN CONTROL, DELIBERATELY. `clearstagedinventory` is one
    call that empties the operator's WHOLE staged channel and takes no id;
    `rollbackexportcsv` takes the upload id and undoes exactly what this markdown sent. Only
    the second is reachable from here, for `move_to_live`'s reason — a scope that can widen
    is not something a button should be able to choose.
    """
    directory = _open_markdown(stamp)
    record = _read_push(directory)
    if record is None:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "nothing_staged",
            f"Markdown {stamp} has no upload waiting at TCGplayer, so there is nothing to discard. Nothing was sent.",
        )
    if record.get("published_at"):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "already_published",
            f"That upload went live at {record['published_at']}, so there is nothing left to roll back. "
            "A live price goes back the way it came down, with another markdown. Nothing was sent.",
        )
    if not bool(payload.get("confirm")):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "confirm_required",
            "Discarding an upload reaches TCGplayer, so it needs your confirmation. Nothing was sent.",
        )
    try:
        tcg_import.rollback(str(record["upload_id"]))
    except tcg_import.FetchRefusal as refusal:
        raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, refusal.code, refusal.message) from None
    # THE RECEIPT GOES WITH THE UPLOAD IT DESCRIBED. Leaving it would read as an upload still
    # waiting for rows TCGplayer has been told to forget.
    (directory / PUSH_RECORD).unlink(missing_ok=True)
    # AND THE ROLLBACK IS NAMED FOR WHAT IT IS (round 6, B3 and S4): not live, and not yet
    # proved gone from Staged. `send_routes.markdown_rolled_back_note` writes its receipt.
    from server import send_routes

    note = send_routes.markdown_rolled_back_note(
        directory, str(record.get("upload_id")), "rollback_pressed"
    )
    return {"rolled_back": record.get("upload_id"), "stamp": stamp, "check_staged": True, "note": note}


PUSH_RECORD = cmd_reprice.PUSH_RECORD


def _record_push(directory: Path, pushed: "tcg_import.StagedUpload") -> None:
    """The receipt for a push, beside the file that was pushed.

    IT LIVES IN THE MARKDOWN DIRECTORY because that is what the run directory already is: the
    immutable record of one operation. The upload id is what the move to live scopes to and what a
    rollback would need, so losing it would leave a staged upload nothing here can name.
    """
    record = pushed.as_dict()
    record["pushed_at"] = clock.now_iso()
    record["published_at"] = None
    _write_push(directory, record)


def _write_push(directory: Path, record: dict) -> None:
    (directory / PUSH_RECORD).write_text(
        json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def _read_push(directory: Path) -> Optional[dict]:
    target = directory / PUSH_RECORD
    if not target.exists():
        return None
    try:
        record = json.loads(target.read_text(encoding="utf-8"))
    except ValueError:
        return None
    # A RECEIPT WITH NO `staged` STILL HOLDS THE TWO FACTS IT COMES FROM, so no reader takes the gap for a no.
    unknown = record.get("unknown") if isinstance(record, dict) else None
    if isinstance(unknown, dict):
        unknown.setdefault("staged", upload_may_wait(unknown.get("upload_id"), unknown.get("rolled_back")))
    return record


def upload_may_wait(upload_id: object, rolled_back: object) -> bool:
    """A mark-down's upload may still wait in TCGplayer's Staged list: one was opened and no rollback answered."""
    return bool(upload_id) and not rolled_back


# ------------------------------------------------------------------ the pricing corpus


def do_pricing_corpus() -> dict:
    """`GET /pricing` — every listing answer this operator has given, and the policy (D86).

    ONE READ FOR THE WHOLE SCREEN, which is the shape the corpus makes possible. `#/pricing`
    used to fetch one `decisions.json` per run it was showing and reconcile them in the client;
    there is one document now, so there is one read and nothing to reconcile.

    IT IS SEPARATE FROM `GET /pipeline/pricing` ON PURPOSE. That route answers the WORKLIST —
    which cards are in front of the operator, out of which runs, with which export rows. This
    one answers what has been decided, and it is the same document whatever is on screen. Two
    facts, two routes, and the screen holds them apart the same way.
    """
    _refuse_lost_prices()
    book = _read_corpus()
    clears = _clears_block(book)
    return {
        "corpus": book.to_payload(),
        "path": str(files.prices_path()),
        "revision": _corpus_revision(),
        "clearable": _clearable_block(book),
        # THE NEWEST ALONE BESIDE THE WHOLE LIST (UN-11): the notice is one line on the screen.
        "last_clear": clears[0] if clears else None,
        "clears": clears,
    }


def _read_corpus() -> corpus.Corpus:
    """The corpus, or a refusal that says why: a file that cannot be read, or one setting in a sound
    file that cannot be used. Neither is a fault of the server's."""
    try:
        return corpus.Corpus.read()
    except ValueError as said:  # a `MalformedDecisions` is one
        if key := getattr(said, "setting", None):
            files.log_cause(f"price setting {key}", said)
            raise PipelineRefusal(
                HTTPStatus.CONFLICT, "setting_unusable",
                f'The price setting "{key}" cannot be used, so nothing was saved and nothing was priced or '
                "sent. Remove it from the price settings file to use the default, then try again.",
            ) from None
        if isinstance(said, decisions.MalformedDecisions):
            raise PipelineRefusal(HTTPStatus.CONFLICT, "corpus_unreadable", str(said)) from None
        raise PipelineRefusal(
            HTTPStatus.CONFLICT, "corpus_unreadable",
            f"The price settings file could not be read. {files.BACKUP_HOLDS_IT} {files.DEFAULT_SETTINGS_WAY_OUT}",
        ) from None


def _refuse_lost_prices() -> None:
    """The refusal `join` and `emit` give, at the pricing screen's read and its writers: an empty
    screen would show no card held, and a write would make a new file that ends the refusal."""
    if lost := cmd_prices.lost_prices():
        raise PipelineRefusal(HTTPStatus.CONFLICT, "prices_lost", lost)


def _kept_clears(book: Optional[corpus.Corpus] = None) -> List[dict]:
    """Every kept clear with something to put back, oldest first.

    ONE ROW STILL IN THE FILE AS KEPT MEANS THE CLEAR NEVER RAN: a kill landed between its two
    writes, and the removal is one write, all rows or none. One whose every SKU has an answer has
    nothing to put back, since a restore fills only a SKU with none."""
    clears = corpus.read_clears()
    if not clears:
        return clears
    if book is None:
        try:
            book = corpus.Corpus.read()
        except (decisions.MalformedDecisions, ValueError):
            return clears
    return [
        stored
        for stored in clears
        if not corpus.never_removed(stored["cleared"], corpus.kept_rows(book, stored["cleared"]))
        and not all(sku in book.answers for sku in stored["cleared"])
    ]


def _clears_block(book: corpus.Corpus) -> List[dict]:
    """EVERY kept clear a restore can still undo, newest first (the owner's standing undo
    ruling, "Anytime, from a history"). A kept clear with no control on the screen is not
    reachable, so the notice draws each one with its own Restore. A clear a send has built on
    is never offered: the fix after it is to type the prices again. The server decides this,
    never the screen."""
    return [
        {"count": len(stored["cleared"]), "at": stored["at"], "id": stored["id"]}
        for stored in _restorable_clears(book)
    ]


def _restorable_clears(book: Optional[corpus.Corpus] = None) -> List[dict]:
    """The kept clears no send has built on, newest first. Their cards' postings are read once, together."""
    kept = _kept_clears(book)
    posted = _last_postings(sku for stored in kept for sku in stored["cleared"])
    return [stored for stored in reversed(kept) if not _clear_built_on(stored, posted)]


def _newest_restorable(book: Optional[corpus.Corpus] = None) -> Optional[dict]:
    """The newest kept clear no send has built on, or None."""
    return next(iter(_restorable_clears(book)), None)


def _last_postings(skus: Iterable[str]) -> Dict[str, int]:
    """SKU -> when a send last posted it, for those of `skus` that one ever did, in one query."""
    wanted = set(skus)
    if not wanted:
        return {}
    conn = store_db.connect(files.inventory_dir())
    try:
        return store_db.last_posted(conn, wanted)
    finally:
        conn.close()


def _clear_built_on(stored: dict, posted: Optional[Dict[str, int]] = None) -> List[str]:
    """The cleared SKUs a send has posted since the clear. Empty means the undo still holds.

    `>=`, because a posting and a clear in the same second cannot be ordered, and a restore
    over a price that may already have gone out is the wrong way to be wrong. `posted` is
    `_last_postings` over at least this clear's cards, where the caller holds it already.
    """
    if posted is None:
        posted = _last_postings(stored["cleared"])
    return sorted(sku for sku in stored["cleared"] if sku in posted and posted[sku] >= stored["at"])


def _clearable_block(book: corpus.Corpus) -> dict:
    """Which answers a mass-clear MAY remove, and how old each one is — in the ENVELOPE.

    BESIDE `corpus` AND NEVER INSIDE IT, which is `revision`'s own rule and matters more here.
    `PUT /pricing` replaces the document wholesale and `Corpus.parse` round-trips every
    top-level key it does not recognise, so a derived block written into the document would be
    carried straight back into `inventory/prices.json` and then read by the next screen as
    though it were a fact somebody stored. It is a reading of the file, not part of it.

    THE CLIENT GETS THE LIST AND NOT THE RULE. `#/pricing` has to say "clear 269 typed prices"
    BEFORE the press, and per scope and per age window, which means counting. Shipping the
    per-SKU ages lets it count by intersecting this list with the rows it drew — set
    arithmetic — where re-deriving *which answers are clearable* in TypeScript would be a
    second implementation of `corpus.clearable`, on the one file in this product that holds
    money. That is the mistake D86 refused to make across two languages and D103 found
    `preset_prices` making across two Python modules.

    IT IS ADVISORY, AND THE PRESS RE-DERIVES. `do_pricing_clear` never trusts this list: it
    reads the file again and runs the same predicate, taking the client's SKUs as a SCOPE only.
    So an age here going stale between the read and the press costs an inaccurate label, never
    a wrong deletion.
    """
    now = master.now()
    plan = corpus.clearable(book, now=now)
    return {
        # sku -> whole days since this answer was written, or `null` for one carrying no
        # readable `at`. `null` is the honest answer and not a zero: 20 of the owner's 407
        # predate `stamp_answers` or were folded in by the migration, which D103 rules may
        # never be given an invented date.
        "days": {
            sku: corpus.age_in_days(book.answers[sku].at, now) for sku in plan.skus
        },
        "holds": len(plan.holds),
        "unknown": len(plan.unknown),
    }


def _corpus_revision() -> str:
    """A short digest of `inventory/prices.json` as it stands on disk, or `""` if absent.

    A DELEGATION, AND THE ONE LINE IS THE POINT. The body moved to `pipeline/corpus.py:revision`
    so that the CLI writers — `reprice apply`, which read-modify-writes this same file from a
    subprocess — can be guarded by the identical digest. `cli/` may not import `server/`, so a
    guard living here could only ever cover the route, and for as long as it did, `PUT /pricing`
    refused a stale write while a subprocess clobbered one silently.

    THE NAME STAYS BECAUSE THE CALL SITES DO. This is read three times in this module and the
    indirection costs nothing; what it buys is that there is exactly one reader of the file, a
    hazard `check_corpus_revision`'s own header names — a digest CACHE added here would leave a
    route-only test green while the real refusal stopped firing.
    """
    return corpus.revision()


def _refuse_unreadable_prices(previous: "corpus.Corpus", book: "corpus.Corpus") -> None:
    """Refuse an answer THIS write changes that `emit` could not read, naming the card.

    ONLY WHAT CHANGED. The save replaces the whole document, so judging every answer would let one
    stored bad value refuse every later save. `Decisions.parse` is the one parser for what an answer
    means, and it judges here exactly what it would judge later.
    """
    bad = next(
        (
            (sku, answer.value)
            for sku, answer in book.answers.items()
            if ((before := previous.answers.get(sku)) is None
                or (before.value, before.channel) != (answer.value, answer.channel))
            and not _answer_reads(sku, answer)
        ),
        None,
    )
    if bad is not None:
        raise _not_a_price(*bad)


def _answer_reads(sku: str, answer: "corpus.Answer") -> bool:
    """Whether `emit` could read this answer."""
    table = "overrides" if answer.channel == "price" else "no_market_data"
    try:
        decisions.Decisions.parse({table: {sku: answer.value}})
    except decisions.MalformedDecisions:
        return False
    return True


def _not_a_price(sku: str, value: object) -> PipelineRefusal:
    """The refusal that names the card."""
    held = Store().read().skus.entries.get(sku)
    name = getattr(held, "product_name", None) or f"card {sku}"
    return PipelineRefusal(
        HTTPStatus.BAD_REQUEST,
        "price_invalid",
        f"\u201c{value}\u201d is not a price for {name}. Nothing was saved.",
    )


def _refuse_bad_holds(previous: "corpus.Corpus", book: "corpus.Corpus") -> None:
    """Refuse a new or changed hold that `Decisions.parse` would refuse at the send, where it stops every send of the card.

    A hold already on disk as it stands passes: the screen sends the whole document back, so refusing it here would refuse
    every price save until the record was mended by hand.
    """
    for sku, answer in book.answers.items():
        before = previous.answers.get(sku)
        if not isinstance(answer.value, dict) or (before is not None and before.value == answer.value):
            continue
        try:
            decisions.Decisions.parse({"overrides": {sku: answer.value}})
        except decisions.MalformedDecisions as said:
            files.log_cause("a kept-off card's record", said)
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "corpus_invalid",
                "The alert price or note on a card kept off TCGplayer cannot be read, so nothing was saved. Type the "
                "alert price as a number, like 1.50, or leave it empty.",
            ) from None


#: Why a press offered against an older revision of the price file is refused: the save, the clear, the restore and the send say it.
_MOVED_SINCE_READ = (
    "The pricing file changed since this screen read it — another tab, an edit on disk, a price refresh, or an earlier "
    "save that got no answer."
)


def do_pricing_corpus_write(payload: dict) -> dict:
    """`PUT /pricing` — replace the corpus.

    WHOLESALE, EXACTLY AS `PUT .../decisions` WAS, AND FOR ITS REASON: the screen round-trips
    every key it does not understand, so a field a later version adds — or `_note`, which a
    person writes by hand — survives a client that has never heard of it.

    IT VALIDATES THE POLICY, AND EACH ANSWER THIS WRITE CHANGES (`_refuse_unreadable_prices`). `Corpus.parse`
    raises on a rule or basis outside the enum, and on a `threshold` that is not a positive
    price, because a screen could otherwise write a document that makes `emit` answer with a
    traceback an hour later. All three are `ValueError`s and the `except` below is what turns
    them into a 400 naming the value rather than a 500 naming a line number. A stored answer is left
    alone: `Decisions.parse` is the one parser for what an answer means and it runs at the
    moment one is used, where its refusal names the SKU. A new or changed hold is parsed first
    (`_refuse_bad_holds`), so a bad one is never written.
    """
    # THE STALE-WRITE REFUSAL. Absent means "did not read one", which is the terminal user
    # editing the file and PUTting it back, and it is allowed — the guard is for a client that
    # DID read a revision and is now behind, which is the only case that can silently destroy
    # somebody else's write. CHECKED AGAIN BELOW, INSIDE THE LOCK (pricing-corpus lock): a check made here,
    # before this call waits for another writer's lock, reads a revision that is about to go
    # stale the moment it waits — the check would pass, the wait would happen, and the write
    # would still land on top of whatever the lock-holder just wrote.
    offered = payload.get("revision")

    document = payload.get("corpus")
    if not isinstance(document, dict):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "corpus_invalid",
            "Send {\"corpus\": {...}} — the whole document, as `GET /pricing` answers it.",
        )
    try:
        book = corpus.Corpus.parse(document)
    except decisions.MalformedDecisions as said:
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "corpus_invalid", str(said)) from None
    except ValueError:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST, "corpus_invalid", "The price settings are not in a shape Banchi reads."
        ) from None

    # THE ANSWER IS DATED HERE, WHICH IS WHERE IT WAS NOT (D103). `Answer.at` was written in
    # exactly one place in this repo — `reprice apply` — and read in one, that command's
    # ratchet, so `priced_recently` meant "marked down recently" while D100 claimed it meant
    # *"a card the operator hand-priced on #/pricing yesterday is not stale"*. It did not; the
    # screen has never stamped anything, and hand-pricing fifty live listings left every one
    # of them reading as stale the next morning. Now that the markdown IS a lens on this
    # screen, that gap is the ordinary path rather than an edge.
    #
    # DIFF-BASED, AND `corpus.stamp_answers` IS WHERE THE THREE RULES LIVE. This route replaces
    # the document wholesale on every debounced save, so a blanket stamp would move every
    # answer's `at` to now on every keystroke and read the whole corpus as `priced_recently`
    # forever — the ratchet inverted into a permanent refusal.
    # A CORPUS ON DISK THIS PARSER CANNOT READ IS NOT A REASON TO REFUSE THE WRITE that
    # replaces it — the same posture `do_pipeline_worklist` takes. Every answer then reads as
    # new and is stamped, which is the honest answer when there is no `before` to compare
    # against.
    # THE STORE LOCK, THE ONE PRIMITIVE, AROUND THE WHOLE READ-MODIFY-WRITE (pricing-corpus lock). `book`
    # above is a document this call already parsed from whatever was on disk a moment ago; the
    # "before" read that decides what gets stamped, and the write that replaces the file, must
    # happen as one unit or a concurrent writer's edit — `POST /pricing/clear`, `POST
    # /pricing/restore`, or either CLI writer — can land in the gap and be silently discarded.
    _refuse_lost_prices()
    with files.exclusive(files.inventory_dir()):
        if isinstance(offered, str) and offered:
            current = _corpus_revision()
            if current and offered != current:
                raise PipelineRefusal(
                    HTTPStatus.CONFLICT,
                    "corpus_moved",
                    f"{_MOVED_SINCE_READ} Reload before saving, or this write would revert it.",
                )
        previous = corpus.Corpus()
        with contextlib.suppress(decisions.MalformedDecisions, ValueError):
            previous = corpus.Corpus.read()
        _refuse_bad_holds(previous, book)  # first: a bad hold is named as one, never as a bad price
        _refuse_unreadable_prices(previous, book)
        corpus.stamp_answers(previous, book, master.now())

        corpus.drop_unrun_clears(previous)  # while the file still shows which clears never ran
        written = book.write()
    return {
        "ok": True,
        "written": str(written),
        "answers": len(book.answers),
        "revision": _corpus_revision(),
    }


#: The most SKUs one press may name: a clear, a restore, a tick press, and a send's named prices
#: and moves. The screen draws every card it has and each of these is one press with one Undo, so
#: the cap stands far past any list it can draw. It only bounds a request that no screen sends.
MAX_CLEAR_SKUS = 100_000


def _clear_revision_guard(payload: dict) -> None:
    """Refuse a clear or a restore offered against a corpus that has since moved.

    THE SAME GUARD `PUT /pricing` TAKES, AND TAKING IT IS THE WHOLE REASON A SECOND WRITER IS
    ALLOWED HERE. D86's amendment of 2026-09-04 is blunt: *"ONE FILE MEANS TWO WRITERS, AND THE
    SECOND ONE WAS SILENTLY REVERTING THE FIRST"*, and D105 states the rule as *"one file may
    not have two unguarded writers"*. UNGUARDED is the operative word — `banchi reprice apply`
    is already a second writer and is admitted by carrying `--corpus-revision`. These two routes
    are the third and fourth and they carry the identical digest.

    ABSENT MEANS "DID NOT READ ONE" AND IS ALLOWED, verbatim as the PUT has it: that is the
    terminal user with `curl`. The guard exists for a client that DID read a revision and is now
    behind, which is the only case that can destroy a write nobody saw happen.
    """
    offered = payload.get("revision")
    if isinstance(offered, str) and offered:
        current = _corpus_revision()
        if current and offered != current:
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "corpus_moved",
                f"{_MOVED_SINCE_READ} Reload first, or this would act on answers you have not seen.",
            )


def _clear_scope(payload: dict) -> Optional[List[str]]:
    """The SKUs a clear is narrowed to, or `None` for the whole store.

    A SCOPE AND NEVER A PREDICATE, which `corpus.clearable` restates from the other side. What
    arrives here says *which answers to consider*; whether each of those may be removed is
    decided in Python against the file as it stands. A screen cannot name a hold into being
    clearable, and a screen working from a list that went stale between the read and the press
    removes fewer answers than it meant to rather than a different set.
    """
    raw = payload.get("skus")
    if raw is None:
        return None
    if not isinstance(raw, list):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "scope_invalid",
            "`skus` must be a list of SKU ids, or absent to mean the whole store.",
        )
    if len(raw) > MAX_CLEAR_SKUS:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "scope_invalid",
            f"{len(raw)} SKUs is more than one press can name ({MAX_CLEAR_SKUS}).",
        )
    return [str(sku) for sku in raw]


def _clear_window(payload: dict) -> Optional[int]:
    """`older_than_days`, or `None` for every age.

    THERE IS NO DEFAULT AND THERE MAY NOT BE ONE. The operator was offered an expiry rule — a
    typed price going stale by itself after N days — and refused it: *"Just give me a mass-clear
    button."* A default window here would be that rule wearing a different hat, chosen by this
    file rather than by them. Absent means every age, which is what the control says.
    """
    raw = payload.get("older_than_days")
    if raw is None:
        return None
    try:
        days = int(raw)
    except (TypeError, ValueError):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "window_invalid",
            "`older_than_days` must be a whole number of days, or absent for every age.",
        ) from None
    if days < 0:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "window_invalid",
            f"A window of {days} days is not a window. Leave it out to clear every age.",
        )
    return days


def do_pricing_clear(payload: dict) -> dict:
    """`POST /pricing/clear` — remove typed prices in bulk, and hand back what was removed.

    THE OPERATOR ASKED FOR EXACTLY THIS AND FOR NOTHING AROUND IT: *"I also need a clear claims
    on pricing (after several emits a lot of pricing is pre typed but stale and there's no way
    to mass clear)"*. Offered an expiry rule instead they said *"Just give me a mass-clear
    button."* So this is a press. Nothing here runs on a timer, no answer ages out on its own,
    and `older_than_days` is a filter the operator points at one press rather than a policy the
    store carries.

    WHAT IT MAY REMOVE IS `corpus.clearable`'s, RE-DERIVED HERE FROM THE FILE. Holds are left
    standing (D86 — a judgement with a reason, a watch and a note attached), `channel !=
    "price"` answers are left standing (the ABSENCE of an answer, which `decisions.blocking`
    reads to refuse an `emit`), and an undated answer is left standing by an age filter that
    cannot place it. The response names all three, so the screen states the blast radius rather
    than implying it.

    THE WAY BACK IS `cleared`, AND IT IS THE ANSWERS AND NOT THE SKUS. Each carries its `value`,
    its `at` and its `from_run` verbatim, which is what lets `do_pricing_restore` put a price
    back with the date it was actually typed on. Handing back a list of SKUs would make the undo
    a re-type: the values would be gone, and any restore built from the screen's own memory
    would re-date every answer to now and read as `priced_recently` on tomorrow's survey — D103's
    ratchet inverted by the undo of all things.

    IT IS ITS OWN ROUTE RATHER THAN A `PUT /pricing` OF NULLS. `Corpus.parse` does read `null`
    as "drop this answer" (D86's rule, kept), so a client could clear by nulling keys — and
    then the client would be deciding WHICH keys, which is `corpus.clearable` written a second
    time in TypeScript against money. The predicate stays in Python and the screen presses a
    button.
    """
    scope = _clear_scope(payload)
    window = _clear_window(payload)

    # THE STORE LOCK, AROUND THE WHOLE READ-MODIFY-WRITE (pricing-corpus lock): the corpus read that
    # decides what is clearable, the write that removes it, and the clears file that records
    # the undo, as one unit — the same primitive `PUT /pricing` and `POST /pricing/restore`
    # now take, never a second lock. `_clear_revision_guard` runs INSIDE it, checked against
    # the revision as of the moment this call actually gets to act, not the moment it started
    # waiting for another writer's lock — a check made before the wait reads a revision that
    # goes stale the instant it waits, and would pass right past the writer this is guarding
    # against.
    _refuse_lost_prices()
    with files.exclusive(files.inventory_dir()):
        _clear_revision_guard(payload)
        # A CORPUS THIS PARSER CANNOT READ IS A REFUSAL HERE, WHERE `PUT /pricing` LETS THE
        # WRITE THROUGH. That route REPLACES the document, so an unreadable one is what is
        # being fixed; this one reads the document to decide what to destroy inside it, and
        # deciding that against a file nothing could parse is the one thing it must not do.
        book = _read_corpus()

        plan = corpus.clearable(
            book, now=master.now(), skus=scope, older_than_days=window
        )
        cleared = corpus.kept_rows(book, plan.skus)

        if plan.skus:
            # WRITTEN ONLY WHEN SOMETHING GOES. A press that selects nothing must not move the
            # digest: the screen holds a revision, and re-writing a byte-identical document would
            # still change nothing while a write that DID change the file would leave every other
            # open tab stale for a press that did nothing.
            for sku in plan.skus:
                del book.answers[sku]
            # THE UNDO OUTLIVES THE TOAST (UN-11). The answers go to a side file, so a reload
            # can still restore them. A clear that removes nothing leaves the older one alone.
            # KEPT BEFORE ANYTHING IS REMOVED: a crash or a full disk between the two writes
            # loses no price. A removal that fails drops the record again, so no Undo is
            # offered for prices that were never cleared.
            clear_id = corpus.write_last_clear(cleared, int(time.time()))
            try:
                book.write()
            except Exception:
                try:
                    corpus.drop_clear(clear_id)
                except OSError as exc:  # the same full disk: the write's own failure is the answer
                    files.log_cause("a kept clear for a removal that failed could not be dropped", exc)
                raise

    return {
        "ok": True,
        "cleared": cleared,
        # WHICH KEPT CLEAR THIS IS, so its toast's Undo names it and no other.
        **({"clear_id": clear_id} if plan.skus else {}),
        "count": len(plan.skus),
        "holds": len(plan.holds),
        "unknown": len(plan.unknown),
        "undated": len(plan.undated),
        "answers": len(book.answers),
        "revision": _corpus_revision(),
    }


def do_pricing_restore(payload: dict) -> dict:
    """`POST /pricing/restore` — put back exactly what a clear removed. The way back.

    THE INVERSE OF THE ROUTE ABOVE AND NOTHING WIDER, which is what keeps it from being a
    second unguarded door onto `inventory/prices.json`. It writes an answer ONLY for a SKU the
    corpus does not currently hold, so it can never overwrite a price typed since the clear —
    the operator who cleared 269 answers, priced three cards, and then pressed Undo gets their
    266 back and keeps the three. Those three are named in `skipped` rather than silently
    dropped, because a way back that quietly does less than it says is worse than one that
    refuses. EACH ROW IN `skipped` CARRIES WHY: `{"sku", "reason"}`, `reason` one of
    `"answered_since"` (the operator typed it again) or `"newer_clear"` (a later kept clear
    holds this SKU's own, newer answer — see below). The screen's toast used to say every
    skip was an answer typed again, which was wrong for the second reason.

    IT WRITES `at` AND `from_run` VERBATIM AND DOES NOT STAMP. `corpus.stamp_answers` is for an
    answer somebody just gave; a restore is the assertion that an answer given five days ago
    was never withdrawn. Stamping here would make the undo of a clear read as a store-wide
    re-pricing on the next markdown survey, refusing every restored SKU `priced_recently` —
    D103's ratchet, inverted by the one press whose entire job is to change nothing.

    IT IS NOT A GENERAL WRITE PATH, AND THE STORED CLEAR IS WHAT MAKES THAT TRUE. Every row
    it is sent must be a row the server's own stored last clear holds, with the same value,
    date and run: the toast's map is only a copy of that file. Anything else (a SKU the clear
    did not take, a forged date, a hold, which a clear never takes) refuses the whole press
    with `restore_not_cleared` and writes nothing. A client could otherwise store any value
    and date here, a hold with a forged `before.at` among them. A SKU the corpus already
    answers is still refused per row. The general write is `PUT /pricing` and it is unchanged.
    """
    answers = payload.get("answers")
    stored = None
    # THE STORE LOCK, AROUND THE WHOLE READ-MODIFY-WRITE (pricing-corpus lock): resolving which clear is
    # meant, the corpus read, the per-SKU decision, the write, and the drop, as one unit — the
    # same primitive `PUT /pricing` and `POST /pricing/clear` now take, never a second lock.
    # `_clear_revision_guard` runs INSIDE it, for the same reason `do_pricing_clear` moved it
    # in: checked before the wait for another writer's lock, it reads a revision that is
    # stale by the time the wait ends, and passes right past the writer it exists to catch.
    _refuse_lost_prices()
    with files.exclusive(files.inventory_dir()):
        _clear_revision_guard(payload)
        if payload.get("last_clear") is True and answers is None:
            # THE NEWEST CLEAR NO SEND HAS BUILT ON, READ BACK OFF THE SERVER (UN-11), so a reload
            # or an expired toast does not lose the way back.
            kept = _kept_clears()
            if not kept:
                raise PipelineRefusal(
                    HTTPStatus.CONFLICT,
                    "no_clear_to_restore",
                    "There is no cleared price to put back.",
                )
            stored = _newest_restorable()
            if stored is None:
                _refuse_built_on(kept[-1])
            answers = stored["cleared"]
        elif answers is None and payload.get("clear") is not None:
            # ONE KEPT CLEAR, BY ITS ID, off the server's own copy: the notice's row for it.
            stored = next(
                (row for row in corpus.read_clears() if row["id"] == str(payload["clear"])), None
            )
            if stored is None:
                raise PipelineRefusal(
                    HTTPStatus.CONFLICT,
                    "no_clear_to_restore",
                    "That clear is not kept any more, so there is nothing to put back.",
                )
            if _clear_built_on(stored):
                _refuse_built_on(stored)
            answers = stored["cleared"]
        if not isinstance(answers, dict):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "restore_invalid",
                "Send {\"answers\": {\"<sku>\": {\"value\": …}}} — the `cleared` map a clear "
                "answered with.",
            )
        if len(answers) > MAX_CLEAR_SKUS:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "restore_invalid",
                f"{len(answers)} answers is more than one press can restore ({MAX_CLEAR_SKUS}).",
            )

        # ONLY WHAT A KEPT CLEAR TOOK COMES BACK, verbatim, before anything is read or written.
        # The request names its clear (`clear`, the id its clear answered with). With no name, the
        # newest kept clear that holds every row sent is the one meant.
        if stored is None:
            named = payload.get("clear")
            candidates = [
                row for row in corpus.read_clears() if named is None or row["id"] == str(named)
            ]
            stored = next(
                (row for row in reversed(candidates) if _clear_holds(row, answers)), None
            )
            if stored is None:
                raise PipelineRefusal(
                    HTTPStatus.CONFLICT,
                    "restore_not_cleared",
                    "These prices are not the ones a kept clear took, so nothing was put back.",
                )
            # UNTIL IT IS BUILT ON, the one test every undo here uses, for the toast's door too.
            if _clear_built_on(stored):
                _refuse_built_on(stored)

        book = _read_corpus()

        # A NEWER KEPT CLEAR THAT TOOK THE SAME SKU HOLDS THE LATER ANSWER ("until it's built
        # on"). Clear A took 5.00, the owner typed 6.00, clear B took 6.00: restoring A first must
        # not put 5.00 back, or B's restore then skips it and the 6.00 is lost. So A skips it, and
        # B keeps it.
        kept = corpus.read_clears()
        ids = [row["id"] for row in kept]
        if stored["id"] in ids:
            newer = {
                sku
                for row in kept[ids.index(stored["id"]) + 1:]
                for sku in row["cleared"]
            }
        else:
            # A CONCURRENT REQUEST DROPPED THIS CLEAR BETWEEN THE EARLIER READ THAT CHOSE `stored`
            # AND THIS ONE. `drop_clear` only runs once every SKU the clear held is already back
            # (see below), and `book`, read just above, already carries that request's write — so
            # there is nothing "newer" left to name here. The per-SKU loop finds each SKU already
            # in `book.answers` and skips it under that same name, never a crash over an id
            # `ids.index` can no longer find.
            newer = set()
        restored: List[str] = []
        skipped: List[dict] = []
        for sku, row in sorted(answers.items()):
            key = str(sku)
            if not isinstance(row, dict) or "value" not in row:
                raise PipelineRefusal(
                    HTTPStatus.BAD_REQUEST,
                    "restore_invalid",
                    f"{key}: each answer must be an object carrying a `value`.",
                )
            if key in newer:
                # A LATER CLEAR HOLDS THIS SKU'S OWN, NEWER ANSWER. That clear is its way back,
                # not this one.
                skipped.append({"sku": key, "reason": "newer_clear"})
                continue
            if key in book.answers:
                # THE OPERATOR TYPED THIS SKU AGAIN SINCE THE CLEAR (or, on the race above, a
                # concurrent restore already put it back). Either way the corpus already holds
                # the answer that counts.
                skipped.append({"sku": key, "reason": "answered_since"})
                continue
            book.answers[key] = corpus.Answer(
                value=row["value"],
                at=row.get("at"),
                from_run=row.get("from_run"),
            )
            restored.append(key)

        if restored:
            book.write()
        # THE STORED CLEAR GOES ONCE EVERY ANSWER IT HOLDS IS BACK, whichever door restored
        # them: the toast's own map, or the stored one. A price typed since counts as back, and
        # so does one a newer kept clear holds: that clear is its way back.
        if all(sku in book.answers or sku in newer for sku in stored["cleared"]):
            corpus.drop_clear(stored["id"])

    return {
        "ok": True,
        "restored": restored,
        "skipped": skipped,
        "answers": len(book.answers),
        "revision": _corpus_revision(),
    }


#: (ticks file, SKU) for each kept tick a press on a screen dropped, until a press keeps one again. Held in memory:
#: the file forgets a dropped tick, so after a restart a send says only that the store holds none.
_DROPPED_TICKS: Set[Tuple[str, str]] = set()


def tick_was_dropped(sku: str) -> bool:
    """Whether a press on a screen dropped this SKU's kept tick since the server started, and none was kept since."""
    return (str(corpus.ticks_path()), sku) in _DROPPED_TICKS


def _unticked(typed: Optional[bool] = None) -> List[str]:
    """Every SKU whose kept tick is an untick. `typed=False`: only those that took off no typed price."""
    return sorted(
        sku for sku, tick in corpus.read_ticks().items() if not tick["on"] and (typed is None or bool(tick.get("typed")) is typed)
    )


def do_pricing_ticks(payload: dict) -> dict:
    """`POST /pricing/ticks` — keep the ticks the owner pressed on suggestions, and forget some.

    `ticks` is `{sku: {price, on, group, asking}}`: `price` is the suggested price the press was made against,
    `on` is the press, so an untick is kept too, and `group` is the group the row sat in when it was
    pressed (`needs_you` or `suggested`): a tick holds only while the row is still in that group. `asking` is the price
    TCGplayer showed then: a tick kept without it holds nothing. `drop` is a list of SKUs whose kept tick goes (the
    price typed over a suggestion was cleared). Both are optional. The write is one step under the
    store lock, beside `prices.json` and apart from it (`corpus.TICKS_FILENAME` says why), so it moves
    no revision and the screen's autosave is never refused for a tick.

    WHETHER A KEPT TICK STILL HOLDS IS NOT DECIDED HERE: `GET /pipeline/pricing` answers it per row
    (`worklist.with_ticks`), so the browser holds no tolerance of its own.

    `ticked` IS THE TICK OF EACH CARD SENT, AS IT IS NOW KEPT: its press, or `None` for a dropped one. No other card is
    in it. The screen lays it on the rows it holds, so a press reads no worklist.

    UNLESS ANOTHER WRITER CHANGED THE KEPT TICKS. `seen` is the digest of the kept ticks the screen last laid, `revision`
    answers their digest after this write, and `moved` is true where they were not `seen` before it: another tab or device
    wrote one, so the screen reads the worklist, which says which ticks hold.
    """
    raw = payload.get("ticks")
    drop = payload.get("drop")
    if raw is None:
        raw = {}
    if drop is None:
        drop = []
    if not isinstance(raw, dict) or not isinstance(drop, list) or len(raw) + len(drop) > MAX_CLEAR_SKUS:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "ticks_invalid",
            f"Send {{\"ticks\": {{sku: {{price, on, group}}}}, \"drop\": [sku]}}, at most {MAX_CLEAR_SKUS} SKUs in all.",
        )
    keep: Dict[str, dict] = {}
    for sku, row in raw.items():
        try:
            price = tcgcsv.parse_price(str(row.get("price") or "")) if isinstance(row, dict) else None
            asked = row.get("asking") if isinstance(row, dict) else None
            asking = None if asked in (None, "") else tcgcsv.parse_price(str(asked))
        except (ArithmeticError, ValueError):
            price = None
        if (
            not str(sku).isdigit()
            or price is None
            or price <= 0
            or (asking is not None and asking <= 0)
            or not isinstance(row.get("on"), bool)
            or row.get("group") not in worklist.TICKABLE_GROUPS
        ):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "ticks_invalid",
                "Each tick needs a TCGplayer id, the suggested price above zero it was pressed against, true or false "
                "for on, and the group the row sat in when it was pressed.",
            )
        keep[str(sku)] = {"price": tcgcsv.format_price(price), "on": row["on"], "group": row["group"]}
        if row.get("typed") is True:
            keep[str(sku)]["typed"] = True
        if asking is not None:
            keep[str(sku)]["asking"] = tcgcsv.format_price(asking)
    if not all(isinstance(sku, str) and sku.isdigit() for sku in drop):
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "ticks_invalid", "The drop list holds TCGplayer ids.")
    with files.exclusive(files.inventory_dir()):
        held = corpus.read_ticks()
        before = corpus.ticks_revision()
        corpus.change_ticks(keep, drop)
        revision = corpus.ticks_revision()
        ticks_file = str(corpus.ticks_path())
        _DROPPED_TICKS.update((ticks_file, sku) for sku in drop if sku in held)
        _DROPPED_TICKS.difference_update((ticks_file, sku) for sku in keep)
    ticked = {**dict.fromkeys(drop), **{sku: row["on"] for sku, row in keep.items()}}
    moved = payload.get("seen") not in (None, before)
    return {"ok": True, "kept": len(keep), "dropped": len(drop), "ticked": ticked, "revision": revision, "moved": moved}


def _clear_holds(stored: dict, answers: dict) -> bool:
    """Whether a kept clear took every row sent, verbatim: value, date and run."""
    held = stored["cleared"]
    return all(
        isinstance(row, dict)
        and str(sku) in held
        and {k: row.get(k) for k in ("value", "at", "from_run")}
        == {k: held[str(sku)].get(k) for k in ("value", "at", "from_run")}
        for sku, row in answers.items()
    )


def _refuse_built_on(stored: dict) -> None:
    sent = _clear_built_on(stored)
    raise PipelineRefusal(
        HTTPStatus.CONFLICT,
        "clear_built_on",
        f"A send has gone out since the clear, carrying {len(sent)} of the cleared "
        f"cards, so the clear can no longer be undone. Type those prices again.",
    )


def _cap_flag(payload: dict) -> list:
    """`--cap N` for a send that asked for one, or nothing at all (D7, rewritten 2026-09-07).

    THERE IS NO STANDING CAP, so absent is the ordinary answer and means no bound: every copy
    the run holds that TCGplayer does not already have goes out. A number here is one press
    saying otherwise.

    BOUNDED AND INTEGER-CHECKED HERE RATHER THAN PASSED THROUGH, for `max_edge`'s reason a few
    routes over: this reaches a child process's argv, and a route that forwarded whatever
    arrived would be an argv a request controls.

    ONE PARSER FOR BOTH EMIT ROUTES. The per-run route's own comment already refuses the
    asymmetry — *"a screen that could ask for a split on a send of three and not on a send of
    one would be answering a question about how many runs are open"* — and a cap is that same
    kind of answer. Two copies of this arithmetic is how they would come to disagree.
    """
    cap = payload.get("cap")
    if cap is None:
        return []
    try:
        asked = int(cap)
    except (TypeError, ValueError):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "cap_invalid",
            "`cap` must be a whole number of copies, or absent for no cap.",
        ) from None
    if asked < 1:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "cap_invalid",
            f"A cap of {asked} would send nothing. Leave it out for no cap at all.",
        )
    return ["--cap", str(asked)]


#: The most SKUs one send may name a quantity for. The screen names a 0 for every row it holds out, one that waits
#: for a tick or a price, so one press can name the whole list and the cap stands past any list it draws. It is
#: under `MAX_CLEAR_SKUS` because every pair is two argv entries of the child, and the Mac's argument list holds
#: fewer than 30,000 pairs.
MAX_QUANTITIES = 20_000


def _quantity_flags(payload: dict) -> list:
    """`--quantity SKU=N` per card this send named a figure for, or nothing (D7, amended
    2026-09-11 on the operator's ruling).

    A SEND QUANTITY, NOT A CEILING. `{"quantities": {"8608859": 2}}` puts two copies of that
    card in the file whatever TCGplayer holds, bounded at emit time by the copies on hand that
    are not already listed. `0` sends none of that card this press. Absent or empty is the
    ordinary press: every copy that can go, goes.

    VALIDATED HERE FOR `_cap_flag`'s REASON: every pair reaches a child process's argv. The SKU
    must be a TCGplayer id — digits — and the figure a whole number in `decisions`' range,
    refused by name rather than forwarded. ONE PARSER FOR BOTH EMIT ROUTES, also for the
    reason that function gives.
    """
    asked = payload.get("quantities")
    if asked is None:
        return []
    if not isinstance(asked, dict):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "quantities_invalid",
            "`quantities` must be an object of TCGplayer id -> whole number of copies.",
        )
    if len(asked) > MAX_QUANTITIES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "quantities_invalid",
            f"At most {MAX_QUANTITIES} SKUs may carry a quantity in one send.",
        )
    flags = []
    for sku, count in asked.items():
        if not isinstance(sku, str) or not sku.isdigit():
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "quantities_invalid",
                f"`quantities` is keyed by TCGplayer id, got {sku!r}.",
            )
        if isinstance(count, bool) or not isinstance(count, int):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "quantities_invalid",
                f"`quantities[{sku}]` must be a whole number of copies, got {count!r}.",
            )
        if count < 0 or count > decisions.MAX_SEND_QUANTITY:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "quantities_invalid",
                f"`quantities[{sku}]` must be between 0 and {decisions.MAX_SEND_QUANTITY}, "
                f"got {count}.",
            )
        flags += ["--quantity", f"{sku}={count}"]
    return flags


def do_pipeline_merged_emit(payload: dict) -> dict:
    """`POST /pipeline/emit` — one import file over several runs (D86).

    FREE AND RE-RUNNABLE, WHICH IS WHY IT RUNS INSIDE THE REQUEST. `emit` spends nothing: it
    reads the runs, writes a CSV and raises `pushed`. The one route here that can cause money
    to be spent is still `POST /pipeline/identify` and is still named for it.

    IT IS NOT `POST /pipeline/runs/<name>/emit` WIDENED, and the difference is the point. That
    route is per run and stays; this one takes a LIST because the copies are deduped across
    it — a card in three runs is ONE row over the union of positions, keyed on `(box, index)`,
    which holds whether or not this send asked for a cap. When it does ask, the figure is also
    spent once across the send rather than once per leg: `pipeline/join.py` spends
    `live_cap - copies_out` per run, so N per-run presses at one cap are exactly the over-push
    a merged file prevents. Measured at the old standing cap of four: three separate emits over
    three real runs wrote two SKUs past it, and one merged emit wrote none.

    THE OUTPUT IS THE COMMAND'S OWN STDOUT, VERBATIM (D33). It names the file, the runs, and
    every SKU whose runs over-claimed; a screen summarising that would be deciding what
    mattered on the operator's behalf at the one moment a file is written.
    """
    wanted = payload.get("runs")
    if not isinstance(wanted, list) or not wanted:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "runs_required",
            "Send a non-empty `runs` list. A merged emit over no run is not a send.",
        )
    refuse_oversize_runs(wanted)
    # RESOLVED THROUGH `_open_run`, WHICH VALIDATES THE NAME AND NEVER JOINS A PATH BLIND —
    # the same guard every other run route uses, applied before anything is read.
    directories = [str(_open_run(str(name))) for name in wanted]
    newest = sorted(str(name) for name in wanted)[-1]
    argv = [str(BANCHI), "emit", *directories]
    if payload.get("listed_only"):
        argv.append("--listed-only")
    if payload.get("split_games"):
        argv.append("--split-games")
    if payload.get("split_threshold"):
        argv.append("--split-threshold")
    argv += _cap_flag(payload)
    argv += _quantity_flags(payload)
    code, console = _run_sync(argv, STEP_TIMEOUT_S)
    return {
        "ok": code == 0,
        "exit_code": code,
        "runs": [str(name) for name in wanted],
        "console": console,
        # THE FILE LANDS IN THE NEWEST RUN OF THE SEND, so that run's artefact list is where a
        # screen finds it — `GET /pipeline/runs/<name>/file` already serves it and needed no
        # widening. Answered here so the client does not have to re-derive which run that was.
        "run": newest,
        "files": _artifacts(_open_run(newest)),
        "summary": _summary(_open_run(newest)),
    }


# ------------------------------------------------------------------- the price history


def market_cache_dir() -> Path:
    """Where `pipeline/pricehistory.py`'s fetches are cached. Derived, deletable, per checkout.

    THIS IS THE DIRECTORY THAT MODULE'S HEADER WARNED THE FIRST CALLER ABOUT, and this is
    the caller. It says: *"the moment a command passes `files.home() / <something>` the
    derived cache lands in the checkout and needs a `.gitignore` line, with D47's rule
    attached: no trailing slash on a path a worktree can provision."* `/.cache` is that
    line, anchored to the repo root so it cannot silently swallow `harness/.cache`, and
    bare so it matches whatever kind of thing is at the name.

    UNDER `files.home()` AND THEREFORE PER CHECKOUT, which is D43 rather than a default. A
    worktree gets its own, usually empty, and warms it the first time somebody presses the
    key — the same posture its store, its runs and its captures already take. Sharing one
    across checkouts would save a handful of requests and put a branch's writes inside the
    main tree, which is the trade D43 spends a whole entry refusing.

    NOTHING PRUNES IT AND NOTHING NEEDS TO. Entries are small JSON, the TTLs inside the
    module decide what is stale, and a corrupt entry is read as a miss rather than as a
    refusal — so the worst this directory can do is take up a few megabytes, and `rm -rf`
    is a complete remedy at any moment.
    """
    return files.home() / ".cache" / "market"


# `STOCK_IMAGES` (declared near the top of this file, where every other route reads it)
# is built HERE, disk-backed by THIS SAME `market_cache_dir()` — the one directory every
# other `Market` in this file already caches through, three lines above and below. Before
# this, `StockImages()` defaulted to `Market(cache_dir=None)` (in-memory only), which is
# why a thumbnail warmed by yesterday's price-history read still cost a fresh tcgcsv
# request after every server restart, and why the offline demo recorder could never
# answer a Riftbound or One Piece image at all (the owner, 2026-09-27). `_fetch_tcgcsv`'s
# own slug is the same `"tcgcsv/<category>/<group>/products"` these other Markets already
# write, so a fetch any of them made answers all the others with no network call.
#
# `BANCHI_STOCK_IMAGES_SYNC` ALSO RAISES THE TTL TO `CATALOG_TTL_SECONDS`, a second
# finding this same decision entry records (D301). `StockImages`'s default
# `TCGCSV_TTL_SECONDS` is one hour — right for a live server, where a stale answer costs one
# more tcgcsv request. `_fetch_tcgcsv`'s
# own disk read TREATS AN HOUR-OLD ENTRY AS A MISS, exactly like a cold one, and schedules a
# real fetch. The demo recorder's archive-sweep cache is real, but it is not an hour old —
# a real rebuild measured it 187 hours old and still valid. Every "it works" seen while
# building this fix was a live machine falling through to a REAL network call once the TTL
# rejected the cache, which is invisible until the SAME code runs under `--offline` and that
# fallback is refused instead. `CATALOG_TTL_SECONDS` is the same "never expires" policy
# `pipeline/pricehistory.py:Market.products()` already gives this exact URL.
STOCK_IMAGES = stockimages.StockImages(
    market=pricehistory.Market(cache_dir=market_cache_dir()),
    ttl=(
        pricehistory.CATALOG_TTL_SECONDS
        if os.environ.get("BANCHI_STOCK_IMAGES_SYNC", "").strip()
        else stockimages.TCGCSV_TTL_SECONDS
    ),
)


# THE CATALOGUE LISTS AND PRODUCT INDEXES A HISTORY OR TRENDS READ NEEDS, kept between requests, one
# `MarketMemory` per cache directory (the harness gives each test its own home, so a directory is the
# key). Each request still builds its own `Market`, so its user agent (read live, D65), its request count
# and its attempt latches are its own; only what it read of the catalogue is shared.
_MARKET_MEMORIES: Dict[str, "pricehistory.MarketMemory"] = {}
_MARKET_MEMORIES_LOCK = threading.Lock()


def _history_market() -> "pricehistory.Market":
    """The `Market` one history or trends request walks with: disk-cached under `market_cache_dir()`,
    presenting `_history_user_agent()`, starting warm from the lists earlier requests read."""
    cache_dir = market_cache_dir()
    with _MARKET_MEMORIES_LOCK:
        memory = _MARKET_MEMORIES.setdefault(str(cache_dir), pricehistory.MarketMemory())
    return pricehistory.Market(cache_dir=cache_dir, user_agent=_history_user_agent(), memory=memory)


def _history_user_agent() -> str:
    """The User-Agent `pipeline/pricehistory.py` presents to tcgcsv and infinite-api.

    REUSES `server/tcg_export.py`'s OWN KEY (`AGENT_ENV`), NOT A SECOND ONE
    (D216). It already means "the User-Agent to present to
    TCGplayer", it is already documented in `.env.example`, and tcgcsv answers either value
    — measured 2026-09-19, the same day infinite-api stopped answering the honest default.
    One knob, because there is no argument for wanting two different browsers' worth of
    disguise out of one operator's own `.env`.

    `get_live`, NOT `get` — the same D65 judgement `portal_http.agent()` already made: this
    is exactly the kind of value an operator edits into a running process without a restart,
    and `get` cannot see the replacement once it has cached the name once.

    `pipeline/pricehistory.py` cannot make this call itself — it imports nothing outside
    itself and the stdlib — so this is the caller doing what `Market`'s own header already
    asks of a caller for `cache_dir`: resolve it and hand it in.
    """
    return (envfile.get_live(tcg_export.AGENT_ENV) or "").strip() or pricehistory.USER_AGENT


def _history_row(directory: Path, sku: str) -> dict:
    """This run's `pricing.json` entry for one SKU, or a refusal naming which half is missing.

    THE EXPORT ROW IS WHAT THE READER NEEDS, AND THIS RUN ALREADY HOLDS IT VERBATIM.
    `cli/cmd_join.py:_pricing_table` writes every matched SKU's row unmodified under `row`,
    for D86's reason — the screen shows what the CSV says — and that is exactly the five
    cells the catalog walk reads: `Product Line`, `Set Name`, `Number`, `Product Name` and
    `TCGplayer Id`. So there is no second source to keep in step and no re-parse of an
    export: the run that priced this card is the run that says what it is.
    """
    table = directory / run_files.PRICING
    if not table.is_file():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_not_written",
            f"Run {directory.name} has no prices file yet. Match the run again, then try again.",
        )
    try:
        payload = json.loads(table.read_text("utf-8"))
    except (OSError, ValueError) as exc:
        files.log_cause('prices file', exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_unreadable",
            f"The prices file for this run could not be read because {files.plain_cause(exc)}. Match the run again to rewrite it.",
        ) from None
    for entry in payload.get("skus") or ():
        if str(entry.get("sku") or "") == sku:
            return entry
    raise PipelineRefusal(
        HTTPStatus.NOT_FOUND,
        "sku_not_in_run",
        f"Run {directory.name} matched no SKU {sku}. A history is read off the export row "
        f"this run stored, so a SKU it never matched has no row here to read.",
    )


def _money(value) -> Optional[str]:
    """A `Decimal` as a string, or None. The wire carries money as text, never as a float.

    `cli/cmd_join.py` writes every figure in `pricing.json` this way and for the same
    reason: a price that goes through a JSON float comes back as binary floating point,
    and `pipeline/pricing.py` computes in `Decimal` precisely so that never happens.
    """
    return None if value is None else str(value)


def _history_series(series) -> dict:
    """One range of one SKU, as the screen reads it.

    THE VWAP IS THE ANCHOR AND THE BOUND IS A SANITY CHECK. Both are on the wire and they
    are NOT peers: `pipeline/pricehistory.py`'s header is explicit that a true VWAP is not
    computable from buckets and that rendering the two as a price and an error bar of
    comparable authority is that paragraph being ignored. The field names carry the
    distinction as far as a payload can — `vwap` is a figure, `bound` is an object with its
    own two widths — and `app/src/Pricing.tsx` is where the drawing honours it.

    `points` IS THE BUCKETS, ASCENDING, and it is here because a sparkline answers *is this
    rising* in one glance where four numbers do not. It is the parsed order and never the
    wire order — the endpoint sends newest-first, `Series.parse` sorts, and a payload that
    passed the raw list through would draw every rising card falling.
    """
    momentum = series.momentum()
    bound = series.bound
    starts = [b.start for b in series.buckets if b.start is not None]
    return {
        "range": series.range,
        "buckets": len(series.buckets),
        # The span the buckets actually cover, which is what lets the panel caption a range
        # without restating the width table in TypeScript. `annual` is the STALER of the two
        # — weekly buckets are stamped at the start of their week — so a screen drawing both
        # has to be able to say when each one ends.
        "from": starts[0].isoformat() if starts else None,
        "to": starts[-1].isoformat() if starts else None,
        "latest_market": _money(series.latest_market),
        "vwap": _money(series.vwap),
        "bound": (
            None
            if bound is None
            else {
                "low": _money(bound.low),
                "high": _money(bound.high),
                # BOTH DENOMINATORS, NAMED, which is `Bound`'s own rule: one card's interval
                # is honestly "48% wide" and "62% wide" and a bare percentage invites the two
                # to be read as a disagreement about the same card.
                "width_of_vwap": _money(bound.width_of_vwap),
                "width_of_low": _money(bound.width_of_low),
            }
        ),
        "momentum": {
            "early": _money(momentum.early),
            "late": _money(momentum.late),
            "change": _money(momentum.change),
            "fraction": _money(momentum.fraction),
            "window": momentum.window,
        },
        "liquidity": series.liquidity,
        "transactions": series.total_transaction_count,
        "units_per_transaction": _money(series.units_per_transaction),
        "dispersion": _money(series.dispersion),
        "points": [
            {
                "at": bucket.start.isoformat() if bucket.start else None,
                "market": _money(bucket.market),
                "quantity": bucket.quantity,
                "low": _money(bucket.low),
                "high": _money(bucket.high),
            }
            for bucket in series.buckets
        ],
    }


def do_pipeline_history(name: str, sku: str) -> dict:
    """`GET /pipeline/runs/<name>/history?sku=<sku>` — what this SKU has been selling for.

    THE ONE ROUTE IN THIS FILE THAT TALKS TO A THIRD PARTY. The header above carries the
    whole argument and the short form is: it spends nothing, both hosts are public, it
    writes only its own derived cache, and it cannot fire without a press.

    IT PRICES NOTHING AND D8 IS NOT REOPENED. `pipeline/pricehistory.py`'s own header is
    emphatic on this and the route is the place it could quietly stop being true: nothing
    here computes a listing price, writes `TCG Marketplace Price`, or reaches
    `inventory/prices.json`. It is a READING taken beside the export, on the screen where a hold is
    set — D86 records that the `bullish` withhold and its `watch_above` threshold have been
    set against the operator's memory of what a card used to cost, and this is the fact that
    was missing. The day a listing price is allowed to depend on a trend, that is a change
    to D8 argued on its own terms and not a widening of this handler.

    IT IS SYNCHRONOUS, AND THAT IS THE SHAPE OF THE WORK RATHER THAN A SHORTCUT. The
    header's rule is that the money step spawns because a Batch takes hours, and everything
    else answers in the request because it finishes in seconds. This is the second kind:
    five requests cold and two warm, each one a small JSON document off a mirror. The server
    is threaded, so a slow host costs this request and no other.

    A REFUSAL IS A SENTENCE WITH ITS OWN CODE, and there are five kinds. The run has no
    table, or no such SKU (`_history_row`). The card is not one a catalogue covers
    (`not_catalogued`). The walk found no single product (`history_unresolved`). A host did
    not answer (`history_unreachable`). A host answered and refused this client BY NAME
    (`history_blocked`, D216) — its own code and never
    folded into the one above, because "nothing is wrong with the run" is the wrong sentence
    for a 403 and its remedy is an environment variable rather than "try again". Each names
    what to do next, because a panel that said only "failed" would send the operator to the
    wrong file — a `misc` card with no product line and a mirror having a bad day are not the
    same problem, and neither is this client having been declined.
    """
    directory = _open_run(name)
    wanted = _wanted_sku(sku)
    return _history_for_entry(_history_row(directory, wanted), wanted, {"run": directory.name})


def do_product_history(sku: str) -> dict:
    """`GET /pipeline/products/<sku>/history` — one SKU's market history, addressed by the
    product rather than by a run (D227).

    ARCHIVE FIRST. `pipeline/productview.py:archive_payload` reads `store/pricearchive.py`
    for every range this store has ever swept for this SKU. When it has anything at all, that
    is the whole answer and NOTHING LEAVES THIS MACHINE — the archive never deletes a row
    (`store/pricearchive.py`'s own docstring), so a SKU already swept needs no live read to
    answer this route.

    LIVE, ONLY WHEN THE ARCHIVE HAS NEVER SEEN THIS SKU. Then this reaches
    `pipeline/pricehistory.py:Market` exactly the way `_history_for_entry` already does for
    `#/pricing`'s panel — same cache, same refusal vocabulary — and answers a `Series`-shaped
    payload with the vwap/bound/momentum that live reading actually carries. NEITHER PATH
    EVER WRITES: not to the archive, not to the corpus. `banchi archive sweep` is the one
    press that folds a live read back into the table (the daily price job runs it too).

    `not_catalogued` is refused before either path runs — the same D22 permanent state
    `_history_for_entry` already names for `misc`.
    """
    wanted = _wanted_sku(sku)
    snapshot = Store().read()
    try:
        row = productview.row_for_sku(snapshot, wanted)
    except productview.ProductNotFound:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "sku_unknown",
            f"No card in this store has ever carried SKU {wanted}.",
        ) from None

    if not pricehistory.catalogued_row(row):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "not_catalogued",
            f"{row.get(tcgcsv.NAME_COLUMN) or wanted} is not in a product line Banchi has a catalogue for, "
            "so there is no price history to look up.",
        )

    base = {
        "sku": wanted,
        "product_id": None,
        "name": row.get(tcgcsv.NAME_COLUMN),
        "set_name": row.get(tcgcsv.SET_COLUMN),
        "condition": row.get(tcgcsv.CONDITION_COLUMN),
    }

    base["asking_postings"] = _asking_postings(wanted)

    archived = productview.archive_payload(snapshot.archive, wanted)
    if archived is not None:
        return {
            **base,
            "source": "archive",
            "ranges": archived,
            "history_begins": productview.history_begins(archived),
            "never_sold": all(r["buckets"] == 0 for r in archived),
        }

    # THE ARCHIVE HAS NEVER SWEPT THIS SKU — the one case this route reaches out for itself.
    market = _history_market()
    try:
        reading = market.reading_for_row(row)
    except pricehistory.Blocked as exc:
        raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, "history_blocked", exc.shown) from None
    except pricehistory.Unreachable as exc:
        files.log_cause('price mirror', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "history_unreachable",
            "A public price mirror did not answer, so the reading is missing. Nothing is wrong with this card. Try again.",
        ) from None
    except pricehistory.NotResolvable as exc:
        # The reader's own words name its mirror and its files, so they go to the log, not the screen.
        files.log_cause("price mirror", exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "history_unresolved",
            "Banchi could not match this card to a price listing.",
        ) from None

    ranges = [
        _history_series(reading.series[r])
        for r in pricehistory.DEFAULT_RANGES
        if r in reading.series
    ]
    return {
        **base,
        "product_id": reading.product_id,
        "source": "live",
        "ranges": ranges,
        "history_begins": productview.history_begins(ranges),
        "never_sold": not reading.series,
    }


def _asking_postings(sku: str) -> List[dict]:
    """The prices of one SKU that stood at TCGplayer, oldest first: `{at, price, source, replaced}`.

    THE POSTINGS LEDGER, less each posting a send or a mark-down never took to TCGplayer
    (`send_routes.stood_postings`). `run` is left off: a screen names what was asked and why, and the
    run name is the store's own business.
    """
    try:
        conn = store_db.open_read_only(store_db.path(files.inventory_dir()))
    except FileNotFoundError:
        return []
    try:
        rows = store_db.postings_for_sku(conn, sku)
    finally:
        conn.close()
    from server import send_routes

    return [{key: row[key] for key in ("at", "price", "source", "replaced")} for row in send_routes.stood_postings(sku, rows)]


def do_product_realized(sku: str) -> dict:
    """`GET /pipeline/products/<sku>/realized` — what this seller got for this SKU's product,
    against the archived market on each sale date (DEBT70). READ-ONLY, no receipt.

    The sales export is read IN PLACE from `BANCHI_SALES_EXPORT`, a path the owner names.
    With none set the answer is `configured: false` and nothing is read. Rows are matched on
    the archive's own `product_id`; only dates and money leave this function, never a buyer
    (`pipeline/realized.py:read_sales` drops them while parsing).
    """
    wanted = _wanted_sku(sku)
    path = os.environ.get("BANCHI_SALES_EXPORT", "").strip()
    if not path:
        return {"sku": wanted, "configured": False}
    if not os.path.isfile(path):
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "sales_export_missing",
            "The sales export file chosen for this server is not there.",
        )
    try:
        sales, left_out = realized.read_sales(path)
    except (ValueError, OSError) as exc:
        files.log_cause("sales export", exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "sales_export_unreadable",
            "The sales export chosen for this server could not be read. Check that it is an OrderWand sales export.",
        ) from None
    snapshot = Store().read()
    buckets = snapshot.archive.for_sku(wanted)
    product_id = buckets[0].product_id if buckets else None
    mine = [s for s in sales if s.product_id == product_id] if product_id else []
    condition = None
    if mine:  # the card lookup is paid only when this product has a sale
        with contextlib.suppress(productview.ProductNotFound):
            condition = productview.row_for_sku(snapshot, wanted).get(tcgcsv.CONDITION_COLUMN)
    return {
        "sku": wanted,
        "configured": True,
        "file": os.path.basename(path),
        "product_id": product_id,
        # With no saved market no sale is matched, so the screen must not say the file holds none.
        "no_saved_market": not buckets,
        "left_out": left_out,
        **realized.compare(mine, buckets, condition),
    }


def _wanted_sku(sku: str) -> str:
    wanted = (sku or "").strip()
    if not wanted:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "sku_required",
            "A price history is per SKU. Pass ?sku=<TCGplayer Id>.",
        )
    return wanted


def _history_for_entry(entry: dict, wanted: str, source: dict) -> dict:
    """The reading for one row, whichever document that row came out of.

    THE SPLIT IS THE ADDRESS, NOT THE WORK. A run's `pricing.json` entry and a markdown's
    `survey.json` entry are two shapes over one fact — the verbatim export row — and the
    catalogue walk reads five cells out of it (`Product Line`, `Set Name`, `Number`,
    `Product Name`, `TCGplayer Id`), which a My Pricing export carries on every row. So the
    markdown routes are a second ADDRESS over this body and never a second implementation:
    `not_catalogued`, `history_unresolved`, `history_unreachable` and `history_blocked` are
    one vocabulary, and the cache below is keyed by product rather than by document, so a
    card already read on a run is warm here.

    `source` NAMES THE DOCUMENT and is spread into the answer — `{"run": …}` or
    `{"markdown": …}`. A markdown stamp sent back under a field called `run` would be a lie
    the client had to decode.
    """
    row = entry.get("row") or {}

    # NOT EVERY CARD HAS A CATALOGUE, AND THAT IS D22 RATHER THAN A GAP. `misc` carries
    # `product_line: None` by construction, so there is no cell to look a category up by and
    # no history to fetch — checked here, where the caller can act on it, rather than left to
    # refuse three hops down the walk with a message about a category name.
    if not pricehistory.catalogued_row(row):
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "not_catalogued",
            f"{entry.get('name') or wanted} is not in a product line Banchi has a catalogue for, "
            "so there is no price history to look up.",
        )

    market = _history_market()
    try:
        reading = market.reading_for_row(row)
    except pricehistory.Blocked as exc:
        # CAUGHT BEFORE `Unreachable`, NOT AFTER — the two are siblings (see `Blocked`'s own
        # docstring), so order is what keeps a 403 from falling into `history_unreachable`,
        # whose whole meaning is that nothing is wrong with the run. Something is: the client
        # this process presents. `AGENT_ENV`'s remedy is already in `exc`; it is never echoed
        # a second time here, and never with the value.
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "history_blocked",
            exc.shown,
        ) from None
    except pricehistory.Unreachable as exc:
        files.log_cause('price mirror', exc)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY,
            "history_unreachable",
            "A public price mirror did not answer, so the reading is missing. Nothing is wrong with this run. Try again.",
        ) from None
    except pricehistory.NotResolvable as exc:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "history_unresolved",
            str(exc),
        ) from None

    return {
        **source,
        "sku": reading.sku,
        "product_id": reading.product_id,
        # The card's own identity, off the run's table rather than re-derived, so the panel
        # can caption itself without the caller passing three strings it already holds.
        "name": entry.get("name"),
        "set_name": entry.get("set_name"),
        "condition": entry.get("condition"),
        # THE EXPORT'S OWN FIGURE, BESIDE THE READING AND NEVER MIXED INTO IT. This is what
        # the card is priced against today (D8), and the whole point of the panel is to put
        # it next to what the card has actually been selling for. They are two sources read
        # at two moments and nothing here averages them.
        "market": (entry.get("snap") or {}).get("market"),
        # ONE ENTRY PER RANGE, IN `DEFAULT_RANGES` ORDER — finest first. The ranges OVERLAP
        # and this list is two readings to present side by side, never two halves to add up:
        # `annual` is not the year before `month`, it is 357 days that INCLUDE the same
        # recent days at a coarser width. Nothing here merges them and nothing may start.
        "ranges": [
            _history_series(reading.series[r])
            for r in pricehistory.DEFAULT_RANGES
            if r in reading.series
        ],
        # A CARD THE ENDPOINT HAS NEVER SEEN SELL IS AN EMPTY LIST AND NOT AN ERROR. HTTP 200
        # with a null result is what it answers for a real, catalogued product that has
        # simply never traded — measured on two of them — so a screen that read an empty
        # `ranges` as a failure would report a join defect over a card that is merely
        # illiquid. This flag is what lets the panel say the honest thing instead.
        "never_sold": not reading.series,
    }


def _history_spark(series) -> dict:
    """One range of one SKU, as a ROW draws it. Deliberately not `_history_series`.

    THE LEAN SHAPE IS THE POINT, AND IT IS A DESIGN RULE RATHER THAN A SAVING. D278's panel
    is where a reading's numbers live — the vwap at display size, its bound muted beneath,
    liquidity, spread, the export's own figure beside them. A row has space for a shape and
    one number, so this carries a shape and one number, and a row that wanted more would be
    the panel drawn badly forty-six times.

    NO MONEY CROSSES THIS FUNCTION AND THAT IS THE SECOND REASON. The row already carries
    four dollar columns and the field a listing price is typed into; a fifth figure that is
    a READING rather than a price would sit inches from that field inviting the operator to
    copy it in, which is the D8 reopening D278 refused in as many words. `fraction` is
    dimensionless and `points` are drawn to a 44px box and never labelled.

    THE SIZE IS ALSO WHY. `_history_series` carries five fields per bucket; over 46 SKUs and
    two ranges that is ~19,000 numbers for a strip that draws one of the five.
    """
    starts = [b.start for b in series.buckets if b.start is not None]
    return {
        "range": series.range,
        # The span, because the two ranges END ON DIFFERENT DAYS — weekly buckets are stamped
        # at the start of their week, so `annual` is the STALER of the pair. The row has no
        # room to caption that and the section's caption states it once, off these.
        "from": starts[0].isoformat() if starts else None,
        "to": starts[-1].isoformat() if starts else None,
        # POSITIVE IS RISING, and the sign survives only because `Series.parse` sorted the
        # buckets ascending — the endpoint sends them newest-first.
        "fraction": _money(series.momentum().fraction),
        # THE SHAPE, AND NOTHING ELSE OFF THE BUCKET. A `null` is a bucket with no price at
        # all and the client BREAKS the line there rather than interpolating: measured on
        # Vilemaw's annual, whose oldest bucket predates the card's printing, and joining
        # through it would draw a year-long slope that never happened.
        "points": [_money(bucket.market) for bucket in series.buckets],
    }


def do_pipeline_trends(name: str, skus: Sequence[str] = ()) -> dict:
    """`GET /pipeline/runs/<name>/trends` — the shape of many SKUs at once, for the row strip.

    D278 NAMED THIS ROUTE AND THE CONDITION FOR BUILDING IT. Its closing paragraph: *"What
    would reopen this: the panel being opened on every card... the honest answer is a batched
    route — `readings_for_rows` already exists in the module and groups by productId — and a
    column on the row rather than a panel beside it. The measurement is whether the operator
    presses `T` more often than they press `H`."* The owner answered that measurement on
    2026-08-31 by asking for the graphs on every row. This is the route that entry specified,
    built to the shape it specified, and D277 records what the answer cost.

    A PRESS, AND AN OVERNIGHT READ BY THE OWNER'S WORD (D278). No render fires it: a screen that
    read it on mount would turn every visit to `#/pricing` into ~92 requests at a free public
    mirror for readings nobody asked for. The Trends press stays, to refresh. The daily job also
    walks it overnight (`do_price_trends_preload`) at this route's own pace and saves the result,
    which `#/pricing` then draws at first paint from a local file.

    IT SKIPS THE ROWS THIS RUN CAN ADD NOTHING FOR, on the owner's instruction of the same
    day: *"I don't need the prices for the rows that have none left."* `at_cap` is the field
    `cli/cmd_join.py` already writes and the same one the list groups those rows under, so
    the two agree by construction rather than by two definitions kept in step. Measured on
    `2026-08-31-box3-01`: 60 SKUs, 14 at the cap, so 46 asked and 28 requests not made.
    **They are not unreachable** — `T` still reads any one of them, which is the right shape
    for a row the operator has a reason to be curious about and no reason to be shown.

    AN EXPLICIT `?sku=` LIST OVERRIDES THAT FILTER, AND IT IS WHAT MAKES THE ROUTE
    PROGRESSIVE. 46 SKUs is ~34s of courtesy delay and the client walks them in chunks so the
    strip fills in waves rather than after a blank half-minute — see `app/src/Pricing.tsx`.
    A named SKU is fetched whatever its `at_cap`, because a caller naming a row has already
    decided; the filter is a default over the run, not a rule about SKUs.

    BOTH DIRECTIONS, WHICH IS `CLAUDE.md`'s HARD RULE. Every asked SKU comes back in exactly
    one of `skus` or `refused`, never dropped — `readings_for_rows` makes the same promise one
    layer down and this route keeps it across the two filters it applies on top: a SKU that is
    not in this run's table and one whose product line has no catalogue (D22) are named with
    the reason rather than silently absent.
    """
    directory = _open_run(name)
    table = directory / run_files.PRICING
    if not table.is_file():
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_not_written",
            f"Run {directory.name} has no prices file yet. Match the run again, then try again.",
        )
    try:
        payload = json.loads(table.read_text("utf-8"))
    except (OSError, ValueError) as exc:
        files.log_cause('prices file', exc)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "pricing_unreadable",
            f"The prices file for this run could not be read because {files.plain_cause(exc)}. Match the run again to rewrite it.",
        ) from None

    entries = {
        str(entry.get("sku") or ""): entry
        for entry in (payload.get("skus") or ())
        if str(entry.get("sku") or "")
    }
    return _trends_for_entries(
        entries,
        [s for s in (str(x).strip() for x in skus) if s],
        {"run": directory.name},
        missing=(
            f"Run {directory.name} matched no SKU {{sku}}. A history is read off the "
            f"export row this run stored."
        ),
        skip_at_cap=True,
    )


def _trends_for_entries(
    entries: Dict[str, dict],
    wanted: Sequence[str],
    source: dict,
    *,
    missing: str,
    skip_at_cap: bool,
    ends_on_long_wait: bool = False,
) -> dict:
    """The strip's readings over many rows, whichever document those rows came out of.

    ONE IMPLEMENTATION, TWO ADDRESSES — `_history_for_entry`'s argument, and the same cache.
    What differs between a run and a markdown is entirely in the caller: which file the
    entries came from, what to call a SKU it does not hold, and whether an unfiltered walk is
    allowed at all.

    `skip_at_cap` IS A RUN'S DEFAULT AND IS MEANINGLESS FOR A MARKDOWN. It skips the rows a
    run can add nothing for, on the owner's *"I don't need the prices for the rows that have
    none left"*; nothing on a live listing is at the cap, so the markdown route passes False
    and requires an explicit list instead — see `do_markdown_trends` for why the size makes
    that necessary rather than tidy.
    """
    refused: Dict[str, str] = {}
    skipped = 0
    rows: List[dict] = []
    for sku in wanted or list(entries):
        entry = entries.get(sku)
        if entry is None:
            # ONLY REACHABLE THROUGH AN EXPLICIT `?sku=`, since the unfiltered walk is over
            # this table's own keys. Named rather than dropped: a client asking about a SKU
            # this run never matched has a stale list, and silence would look like a mirror
            # that had nothing to say about a real card.
            refused[sku] = missing.format(sku=sku)
            continue
        if skip_at_cap and not wanted and entry.get("at_cap"):
            # THE DEFAULT SKIP, AND IT IS COUNTED RATHER THAN HIDDEN. A screen that showed 46
            # readings over a 60-row list with no number beside them would look like 14 rows
            # had failed. This is what lets it say they were never asked about.
            skipped += 1
            continue
        row = entry.get("row") or {}
        if not pricehistory.catalogued_row(row):
            # D22 MAKES THIS PERMANENT RATHER THAN A GAP. `misc` carries no product line, so
            # there is no category to look a history up by — a refusal with its own sentence,
            # not an empty reading.
            refused[sku] = (
                f"{entry.get('name') or sku} {pricerefresh.NO_PRODUCT_LINE}, so there "
                f"is no product to look a history up by (D22)."
            )
            continue
        rows.append(row)

    # THE ARCHIVE'S ALREADY-VERIFIED PRODUCT IDS, SKIPPING `product_id_for_row` FOR EVERY
    # SKU IT COVERS (D254) — the same lookup `do_pipeline_price_now` already makes, over the
    # same per-SKU index (`store/pricearchive.py:PriceArchive.for_sku`, one indexed
    # read). Measured without this: 400 SKUs with no known id cost ~63s of
    # courtesy delay ALONE (`pipeline/pricehistory.py:Market.get` never caches a FAILED
    # fetch, so `category_id()`/`group_id()` re-fetch and re-sleep on every row) — a real
    # demo-mirror recording timed out here at the client's 30s GET timeout
    # (`scripts/demo-record.py`), 2026-09-27. Most rows in a store that has ever run
    # `banchi archive sweep` (D219) already carry a verified id and need no network call
    # at all.
    product_ids: Dict[str, int] = {}
    try:
        snapshot = Store().read()
    except (files.StoreError, OSError, ValueError, TypeError):
        snapshot = None
    if snapshot is not None:
        for row in rows:
            sku = tcgcsv.sku_cell(row)
            if not sku or sku in product_ids:
                continue
            for bucket in snapshot.archive.for_sku(sku):
                if bucket.product_id:
                    product_ids[sku] = bucket.product_id
                    break

    market = _history_market()
    # THE WALK ITSELF NEVER RAISES PAST HERE. `readings_for_rows` catches every
    # `PriceHistoryError` per product and answers refusals alongside readings, which is the
    # right shape for a batch: one unresolvable card must not cost the other forty-five their
    # reading, and a mirror having a bad day is reported per SKU rather than as one 502 that
    # says nothing about which rows were affected.
    #
    # A HOST THAT ASKS FOR A LONG WAIT AND GAVE NOTHING is said to the overnight walk
    # (`do_price_trends_preload`), which then ends. A short burst of refusals carries no such
    # wait. With `ends_on_long_wait` (the walk's live rows) the rows are read in the preload's own
    # steps, so no call asks on past a long wait.
    readings: Dict[str, Any] = {}
    waits = False
    step = TREND_PRELOAD_CHUNK if ends_on_long_wait else max(1, len(rows))
    for at in range(0, len(rows), step):
        asked = rows[at:at + step]
        if waits:
            refused.update({tcgcsv.sku_cell(row): TREND_HOST_WAITS for row in asked})
            continue
        got, walked = market.readings_for_rows(asked, product_ids=product_ids)
        readings.update(got)
        refused.update(walked)
        waits = not got and net.retry_after(pricehistory.HISTORY_HOST) >= TREND_LONG_WAIT_SECONDS

    strips = {
        sku: [
            _history_spark(reading.series[r])
            for r in pricehistory.DEFAULT_RANGES
            if r in reading.series
        ]
        for sku, reading in readings.items()
    }
    # THE PRESS WRITES THROUGH THE SAME SAVE AS THE OVERNIGHT READ, so a reload keeps it. Only strips
    # that were READ are saved: a refused SKU never replaces a good saved strip.
    extras: Dict[str, dict] = {}
    for sku, reading in readings.items():
        # `entry_facts` reads 7- and 30-day windows, which only the daily `month` range holds
        # (annual is weekly buckets, so the same windows would answer weeks under a day label).
        # A SKU the month range does not list keeps its strip and carries no facts.
        daily = reading.series.get("month")
        if daily is None:
            continue
        try:
            extras[sku] = pricerefresh.entry_facts(daily)
        except Exception as exc:  # noqa: BLE001 - facts are extra: the strip is saved without them, never lost for them
            files.log_cause('trends facts', exc)
    try:
        pricerefresh.save_strips(strips, extras=extras)
    except OSError as exc:
        files.log_cause('trends save', exc)
    return {
        **source,
        **({"host_waits": True} if waits else {}),
        "asked": len(rows),
        "skipped": skipped,
        "skus": {
            sku: {
                "product_id": reading.product_id,
                # ONE ENTRY PER RANGE, IN `DEFAULT_RANGES` ORDER — finest first, the same
                # order the panel draws and the same list. The ranges OVERLAP and are never
                # two halves to add up.
                "ranges": strips[sku],
            }
            for sku, reading in readings.items()
        },
        "refused": refused,
    }


#: How many SKUs one preload request asks about: `app/src/Pricing.tsx`'s `TREND_CHUNK`, so the
#: overnight walk asks exactly what the Trends press would, in the same sized steps.
TREND_PRELOAD_CHUNK = 8

#: A host that says to wait this long has asked for 30 seconds or more, the most `net.retry_after`
#: answers: what is left of such a wait reads a little under 30 once it has started to count down.
TREND_LONG_WAIT_SECONDS = 25.0

#: Why a row the walk never asked about was not read.
TREND_HOST_WAITS = "The price host asked for a long wait, so this card's history was not read."

#: What the note says in place of all being well where the live export is there and cannot be read.
TREND_LIVE_UNREADABLE = (
    "Banchi could not read your saved live listings, so the sales history of some was not read. Press Refresh Now."
)


#: What `do_prices_refresh` narrows the overnight walk to, ambient so the walk keeps its one
#: signature (T7's `price_moves` plants a helper by that exact line). `only`: the SKUs to ask
#: about (`None` is every row); `progress`: told `(done, total)` before each chunk.
_PRELOAD_ONLY: "contextvars.ContextVar[Optional[Set[str]]]" = contextvars.ContextVar("preload_only", default=None)
_PRELOAD_PROGRESS: "contextvars.ContextVar[Optional[Callable[[int, int], None]]]" = contextvars.ContextVar(
    "preload_progress", default=None
)


def do_price_trends_preload() -> dict:
    """The daily job's overnight Trends read: the strip for every row `#/pricing`'s Trends press
    would read, through the SAME route that press calls (`do_pipeline_trends`), by the owner's word,
    and for every live listing no run read covers.

    ROWS AND DOORS ARE THE PRESS'S OWN. `_run_doors` names the worklist rows a run read covers; the
    live walk (`_preload_live`) reads every other SKU TCGplayer lists. The pace is
    `pricehistory.Market`'s own courtesy delay, inside `do_pipeline_trends`; this adds no faster
    loop and no second reader.

    FREE, READ-ONLY, AND NEVER ON A RENDER. It is reached only by `scripts/price-refresh-daily.py`
    (a visit to `#/pricing` still fires no request at the market host) and calls nothing that
    spends, sweeps or writes a price. The test for that reads this function's own calls.

    A failed step is named, never dropped: a refused run lands in `failed` and its rows in
    `refused`, and the caller's note says how many of how many were read. A live export that cannot be
    read is `live_unread`, which the screen says in words of its own.

    A HOST THAT ASKS FOR A LONG WAIT ENDS THE WALK once a step read nothing: asking every card
    would hold the refresh for hours. The rows left are counted as not read. So the walk asks the
    cards never read first (`_walk_order`).

    EACH STEP IS ONE CHUNK THROUGH ONE READER, told to `_PRELOAD_PROGRESS` before it and saved as
    it is read, so a walk that is cut keeps what it read.
    """
    only, progress = _PRELOAD_ONLY.get(), _PRELOAD_PROGRESS.get()
    work = do_pipeline_worklist([])
    listed, walk = _walk_order(_run_doors(work), only)
    read: Dict[str, list] = {}
    refused: Dict[str, str] = {}
    failed: List[str] = []
    total = sum(len(skus) for _door, skus in walk)
    waits = False
    for door, skus in walk:
        if progress is not None:
            progress(len(read) + len(refused), total)
        if waits:
            refused.update({sku: TREND_HOST_WAITS for sku in skus})
            continue
        try:
            answer = do_pipeline_trends(door, skus) if door is not None else _preload_live(listed or {}, skus)
        except Exception as caught:  # ANY failure costs this chunk only; strips already read stay
            failed.append(f"{door or 'live listings'}: {caught}")
            refused.update({sku: str(caught) for sku in skus})
            continue
        read.update({sku: found["ranges"] for sku, found in answer["skus"].items()})
        refused.update(answer["refused"])
        waits = bool(answer.get("host_waits"))
    # A LIVE EXPORT THAT IS THERE AND CANNOT BE READ leaves its cards in no step, so the read is not ok.
    # It is named LAST, so the note's one message is another step's where one failed too.
    live_unread = _live_unread(listed)
    if live_unread:
        failed.append(TREND_LIVE_UNREADABLE)
    current = [str(row["sku"]) for row in work["skus"]]
    return {
        "live_unread": live_unread,
        "asked": total,
        "skus": read,
        "refused": refused,
        "failed": failed,
        # WHAT THE SAVE MAY KEEP. `None` prunes nothing: a partial read (`only`), or a live export that is
        # missing or cannot be read, saw too little to say that a card is gone.
        "current": None if only is not None or listed is None else list(dict.fromkeys(current + list(listed))),
        "partial": only is not None,
    }


def _walk_order(
    doors: Dict[str, str], only: Optional[Set[str]]
) -> Tuple[Optional[Dict[str, dict]], List[Tuple[Optional[str], List[str]]]]:
    """The overnight walk's steps: `(listed, walk)`. Each step is `(run, skus)`, or `(None, skus)` for
    listed cards that no run reads (no run in `doors`): one reader, `TREND_PRELOAD_CHUNK` SKUs at most.

    THE CARDS NEVER READ GO FIRST, THEN THE OLDEST SAVED HISTORY (`_history_ages`), over both readers, so a
    price host that ends the walk early does not leave the same cards unread night after night.

    `listed` is `_live_rows_for_trends`."""
    listed = _live_rows_for_trends()
    readers: Dict[Optional[str], List[str]] = {}
    for sku, door in doors.items():
        readers.setdefault(door, []).append(sku)
    readers[None] = [sku for sku in listed or {} if sku not in doors]
    ages = _history_ages()
    walk: List[Tuple[Optional[str], List[str]]] = []
    for door, held in readers.items():
        skus = sorted((sku for sku in held if only is None or sku in only), key=lambda sku: ages.get(sku, ""))
        walk.extend((door, skus[at:at + TREND_PRELOAD_CHUNK]) for at in range(0, len(skus), TREND_PRELOAD_CHUNK))
    walk.sort(key=lambda step: ages.get(step[1][0], ""))
    return listed, walk


def _history_ages() -> Dict[str, str]:
    """SKU -> the day its saved history reaches, or the day it was read where it names none. A SKU never read
    has no entry."""
    return {
        sku: entry.get("through")
        or clock.central_day(datetime.fromtimestamp(entry.get("at") or 0, tz=timezone.utc)).isoformat()
        for sku, entry in pricerefresh.read_trends().items()
    }


def _run_doors(work: dict) -> Dict[str, str]:
    """SKU -> the run its history is read through: the last leg of each worklist row that can still
    add a copy, which is `loadTrends`' rule in `app/src/Pricing.tsx`. An `at_cap` row has no run
    read, so the live walk reads it while it is listed."""
    doors: Dict[str, str] = {}
    for row in work["skus"]:
        legs = row.get("in") or []
        door = legs[-1].get("run") if legs else None
        if door and not row.get("at_cap"):
            doors[str(row["sku"])] = str(door)
    return doors


# ------------------------------------------------------------------ the price refresh (spec 7b)

#: `GET /pipeline/prices/refresh`'s own state, one per process. A press starts one worker; a second
#: press while it runs starts nothing. `finished_at` holds the next press off for `REFRESH_DEBOUNCE_S`,
#: unless the last run failed.
_REFRESH_LOCK = threading.Lock()
_REFRESH: Dict[str, Any] = {"state": "idle", "step": None, "done": 0, "total": 0, "finished_at": None}


def _open_runs() -> Tuple[dict, List[str]]:
    """The worklist and the names of the runs it holds open: the roster `do_pipeline_worklist`
    answers, never a second definition of "open"."""
    work = do_pipeline_worklist([])
    return work, [str(row["run"]) for row in work["roster"] if row.get("open")]


def _waiting_runs() -> List[str]:
    """The runs that wait at phase join (`_phase`): named and collected, never priced. The roster
    holds joined runs only, so a run the free reader left unjoined is on no worklist until a join
    prices it."""
    root = files.runs_dir()
    if not root.is_dir():
        return []
    return [
        entry.name for entry in sorted(root.iterdir())
        if (entry / run_files.MANIFEST).is_file()
        and _phase(_manifest(entry), _live_pid(entry) is not None) == "join"
    ]


def _stale_history(work: dict) -> Set[str]:
    """The worklist SKUs whose saved history ends before the newest finished day (yesterday), or has
    none. Only a SKU that a reader reads counts: a run read (`_run_doors`) or the live walk. Any other
    row would stay stale for ever."""
    newest = (clock.central_day(clock.now()) - timedelta(days=1)).isoformat()
    saved = pricerefresh.read_trends()
    read = set(_run_doors(work)) | set(_live_rows_for_trends() or {})
    return {
        str(row["sku"]) for row in work["skus"]
        if str(row["sku"]) in read and (saved.get(str(row["sku"])) or {}).get("through", "") < newest
    }


def _run_games(name: str) -> Tuple[str, ...]:
    """The games a run holds a catalog to ask for (`_scope_counts`), or the default game for a run
    that will not open."""
    try:
        return tuple(sorted(_scope_counts(_open_run(name))[1])) or (game_registry.DEFAULT_GAME,)
    except Exception:  # noqa: BLE001 - a run that will not open costs itself only
        return (game_registry.DEFAULT_GAME,)


def _game_catalog(group: List[str], game: str) -> Tuple[Optional[str], str]:
    """ONE fresh catalog export for every open run of a game: `(file, "")`, or `(None, sentence)`.

    THE REQUEST COVERS THE UNION OF THE RUNS' OWN SCOPES, so no run is joined against a file that
    lacks its cards. Each run's scope is the one `_scope_for_run` already decides from its claims
    (D65, D76, D170): equal scopes ask as the first run would; a run that needs the whole category
    makes the request the category (a width its own claims already earned); otherwise the request
    names the union of the set ids. Nothing here widens past what a run's own scope asked for."""
    try:
        sets = {tuple(_scope_for_run(_open_run(name), {"game": game})[0].set_ids) for name in group}  # type: ignore[attr-defined]
        payload = _union_payload(sets)
        # `partial` ONLY FOR A RUN THAT HOLDS MORE THAN ONE GAME: a single-game run is checked in full.
        many = len(_run_games(group[0])) > 1
        return do_pipeline_export(group[0], {**payload, "game": game, "refresh": True, **({"partial": True} if many else {})})["file"], ""
    except PipelineRefusal as refusal:
        return None, str(refusal)
    except tcg_export.FetchRefusal as refusal:
        return None, str(refusal)


def do_prices_refresh(
    progress: Optional[Callable[[str, int, int], None]] = None,
    *,
    history: Optional[str] = "all",
    also: Sequence[str] = (),
) -> dict:
    """ONE REFRESH AT A TIME, ACROSS PROCESSES: the daily job and the server share a file lock. A
    caller that finds it held answers `running` and fetches nothing. `also` names runs to bring
    current beyond the open ones (a send's own runs). The work is `_prices_refresh_steps`."""
    with pricerefresh.refresh_lock() as held:
        if not held:
            return {"ok": False, "running": True, "steps": (pricerefresh.read_status() or {}).get("steps") or {}, "live": {}}
        try:
            return _prices_refresh_steps(progress, history, also)
        finally:
            pricerefresh.drop_skip()


def _prices_refresh_steps(
    progress: Optional[Callable[[str, int, int], None]], history: Optional[str], also: Sequence[str] = ()
) -> dict:
    """THE MORNING JOB AND THE "Refresh now" PRESS (`docs/specs/stale-listings.md`, 7b). It brings
    every waiting card's Market and Lowest current by refreshing the run tables, never by drawing
    a second figure over them: the unit is the pair `do_pipeline_export`, then the join, which is
    also what makes the bucket, the preset figures and the price `emit` writes agree with the
    screen.

    ORDER: 1 the live listings, 2 the catalog (one request per game, `_reusable` serves the later
    runs), 3 the join of every open run, of each run in `also`, and of each run waiting at phase
    join (`do_run_match`, which prices it), 4 the sales history (`history`: "all" asks for every
    row, "stale" only for rows whose history ends before yesterday, `None` skips it). Each step
    records itself in `inventory/price-refresh.json`. A failed step keeps the last good data and
    names itself; it never raises out of here, except the live listings when `live_refusal` (the
    Live tab's press shows that refusal as it always did).

    FREE, AND IT WRITES NOTHING AT TCGPLAYER: it reads the operator's listings and the catalog,
    writes run tables and local files, and a typed answer (`prices.json`) is never touched. It
    calls no paid read, no send and no sweep."""
    def tell(step: str, done: int = 0, total: int = 0) -> None:
        if progress is not None:
            progress(step, done, total)

    live_answer: Dict[str, Any] = {}

    def fetch_live() -> dict:
        live_answer.update(do_live_export())
        return live_answer

    tell("listings")
    note = pricerefresh.run(fetch_live)
    pricerefresh.note_step(
        "listings", note["ok"], at=note["at"],
        **(
            {"live_rows": note["live_rows"], "fetched": live_answer.get("fetched")}
            if note["ok"]
            else {"message": note["message"], "code": note["code"]}
        ),
    )

    # 2. catalog prices: the first run of each game forces one request; later runs reuse it.
    tell("catalog")
    unreadable = ""
    try:
        _work, runs = _open_runs()
    except Exception as exc:  # noqa: BLE001 - a worklist that will not read costs the later steps, and says so
        files.log_cause("prices refresh runs", exc)
        runs = []
        unreadable = f"The open runs could not be read because {files.plain_cause(exc)}."
    runs += [name for name in also if name not in runs]
    fetched: Dict[str, List[str]] = {}
    problems: List[str] = []
    by_game: Dict[str, List[str]] = {}
    wanted: Dict[str, int] = {}
    for name in runs:
        games_held = _run_games(name)
        wanted[name] = len(games_held)
        for game in games_held:
            by_game.setdefault(game, []).append(name)
    # ONE CATALOG REQUEST PER GAME, outside the per-run walk. A run holding several games
    # contributes its sets to each game's request, and every run is joined against the files of
    # all its games.
    for game, group in by_game.items():
        file, problem = _game_catalog(group, game)
        if file is None:
            problems.append(problem)
        else:
            for name in group:
                fetched.setdefault(name, []).append(file)
    fetched = {name: found for name, found in fetched.items() if len(found) == wanted[name]}
    pricerefresh.note_step(
        "catalog", not problems and not unreadable, runs=len(runs), fetched=len(fetched),
        message=unreadable or (problems[0] if problems else ""),
    )

    # 3. join every run whose catalog arrived. A re-join is free and re-runnable, and a typed
    # answer lives in `prices.json`, so it cannot lose one.
    tell("join")
    joined = 0
    trouble: List[str] = []
    for name, found in fetched.items():
        result = do_pipeline_step(name, "join", {"fetched": found})
        # A `sentence` beside `ok` is a join that recorded nothing, so it is not counted as joined.
        if result["ok"] and not result.get("sentence"):
            joined += 1
        else:
            trouble.append(result.get("sentence") or (result["console"].strip().splitlines() or [""])[-1])
    # RUNS WAITING AT PHASE JOIN are priced by the press that already joins them, which fetches or
    # reuses the game's export. A run whose last try left a problem is NOT tried again here (`do_run_match`
    # answers `problem_stands`, one fetch a day, D104): it stays waiting for its own "retry" press. That
    # is a wait, not a failure of this refresh, so the step stays ok and its note names the wait.
    waiting = _waiting_runs()
    held: List[str] = []
    for name in waiting:
        answer = do_run_match(name, {})
        if answer.get("ran") and answer.get("ok"):
            joined += 1
        elif answer.get("reason") == "cut_off":
            trouble.append("A match was stopped before it finished. Banchi tries it again.")
        elif answer.get("ran"):
            trouble.append(answer["problem"]["message"])
        elif answer.get("reason") == "running":
            trouble.append("Another match of the same cards is running.")
        elif answer.get("reason") == "problem_stands":
            said = ((_read_match(_open_run(name)) or {}).get("problem") or {}).get("message") or "its last match left a problem."
            held.append(f"A match waits on its own problem until it is retried: {said}")
    pricerefresh.note_step(
        "join", not trouble, runs=len(fetched) + len(waiting), joined=joined, message=(trouble + held)[0] if trouble or held else ""
    )

    # 4. the sales history, last, because it is the slow one.
    if history is not None:
        only = _stale_history(do_pipeline_worklist([])) if history == "stale" else None
        # A live export that cannot be read hides its stale cards from `only`, so the walk still runs and names it.
        if only is not None and not only and not _live_unread(_live_rows_for_trends()):
            pricerefresh.live_read_again()
            pricerefresh.note_step("history", True, read=0, asked=0, message="")
        else:
            tell("history")
            scope = _PRELOAD_ONLY.set(only), _PRELOAD_PROGRESS.set(lambda d, t: tell("history", d, t))
            try:
                done = pricerefresh.preload(do_price_trends_preload)
            finally:
                _PRELOAD_ONLY.reset(scope[0])
                _PRELOAD_PROGRESS.reset(scope[1])
            pricerefresh.note_step(
                "history", done["ok"], at=done["at"], read=done["read"], asked=done["asked"], message=done["message"],
            )
    steps = (pricerefresh.read_status() or {}).get("steps") or {}
    return {
        "ok": all((steps.get(name) or {}).get("ok") for name in ("listings", "catalog", "join")),
        "steps": steps,
        "live": dict(live_answer),
    }


def do_live_export_rejoined() -> Tuple[HTTPStatus, dict]:
    """`POST /pipeline/live-export` — the Live tab's "read again". It runs through the SAME
    background worker as Refresh now (listings, catalog, join; no history), so the row and the sheet
    never show two times for one card, and the POST holds no request slot. It answers at once; the
    screen reads `GET /pipeline/prices/refresh` and takes the listings' file name from
    `steps.listings.fetched`. The press is the person's own, so it presses past the double-press guard."""
    return do_prices_refresh_start({"force": True}, history=None)


#: What the status file says when another refresh holds the lock. The screen draws this sentence.
SKIPPED_SENTENCE = "Skipped: another refresh is running."


def _refresh_worker(history: Optional[str]) -> None:
    def progress(step: str, done: int, total: int) -> None:
        with _REFRESH_LOCK:
            _REFRESH.update(step=step, done=done, total=total)
        files.mark_activity()  # a running refresh is a change: the supervisor holds a restart over it

    state = "failed"
    skip: Optional[dict] = None
    try:
        answer = do_prices_refresh(progress, history=history)
        if answer.get("running"):
            skip = pricerefresh.note_skip(SKIPPED_SENTENCE, busy=True)
        state = "failed" if answer.get("running") or not answer["ok"] else "done"
    except Exception as caught:  # noqa: BLE001 - named in the note, never silent
        files.log_cause("prices refresh", caught)
        # A whole sentence, as every step's message is, since a screen draws it alone. It names the store
        # before `plain_cause` says "it".
        pricerefresh.note_step(
            "refresh", False,
            message=f"The store could not finish the refresh because {files.plain_cause(caught)}. "
            "Try again, and if it repeats, restart the app on the Mac.",
        )
    finally:
        with _REFRESH_LOCK:
            # ONLY A "Refresh now" THAT RAN ARMS THE DOUBLE-PRESS GUARD; the Live tab's press is its own, and a skip fetched nothing.
            _REFRESH.update(state=state, step=None, skip=skip, skip_read=False, **({"finished_at": time.time()} if history is not None and skip is None else {}))


def do_prices_refresh_start(payload: dict, history: Optional[str] = "stale") -> Tuple[HTTPStatus, dict]:
    """`POST /pipeline/prices/refresh` — "Refresh now". It starts the work in a worker thread and
    answers 202 at once; steps 2 and 3 can outlast a request slot (DEBT11). One run goes at a
    time: a press while one runs answers `running` and starts nothing. A press inside
    `REFRESH_DEBOUNCE_S` of a finished run that did not fail is refused unless the body says `force`, which the
    screen sends only from "Try Again", and from "Refresh Now" once a save has answered a stop at the sign-in.
    A saved Trends note that marks the live listings unread is not held off either: the screen then says
    "Press Refresh Now". FREE, and only a press calls it."""
    force = bool(payload.get("force"))
    with _REFRESH_LOCK:
        if _REFRESH["state"] == "running":
            return HTTPStatus.ACCEPTED, {"state": "running", "started": False}
        finished = _REFRESH["finished_at"]
        # A failed run refreshed nothing, so it holds nothing off and the refusal's sentence is never said of it.
        recent = finished is not None and _REFRESH["state"] != "failed" and time.time() - finished <= REFRESH_DEBOUNCE_S
        if not force and recent and not ((pricerefresh.read_status() or {}).get("trends") or {}).get("live_unread"):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "refresh_too_soon",
                "Prices were refreshed a moment ago. Wait a few minutes before pressing again.",
            )
        _REFRESH.update(state="running", step="listings", done=0, total=0, skip=None, skip_read=False)
    threading.Thread(target=_refresh_worker, args=(history,), name="prices-refresh", daemon=True).start()
    return HTTPStatus.ACCEPTED, {"state": "running", "started": True}


def do_prices_refresh_state() -> dict:
    """`GET /pipeline/prices/refresh` — `{state, step, done, total, note, skipped?}`. A local read.
    `skipped` is there where this server's last press was turned away. The note carries a skip too, but
    the lock holder drops that copy as its run ends, which may be before the press has read it. So the
    press's skip is answered once whatever the holder did, and after that only while a refresh still runs.
    A step that the sign-in stopped names a later save (`_later_save`)."""
    with _REFRESH_LOCK:
        if _REFRESH.get("skip") and _REFRESH.get("skip_read") and not pricerefresh.refresh_running():
            _REFRESH.update(state="idle", skip=None)
        state = {key: _REFRESH[key] for key in ("state", "step", "done", "total")}
        skip = _REFRESH.get("skip")
        _REFRESH["skip_read"] = bool(skip)
    note = pricerefresh.read_status()
    if note and note.get("steps"):
        note = {**note, "steps": {name: _later_save(step, step.get("at")) for name, step in note["steps"].items()}}
    return {**state, "note": note, **({"skipped": skip} if skip else {})}


def _export_words(moment) -> str:
    """The export, named by its day. `UNDATED` (an export of no recorded age) has none, and never prints as 1970."""
    if moment == run_files.UNDATED:
        return "an export from an unknown day"
    day = clock.central_day(moment)
    return f"an export of {day:%B} {day.day}"


def _day_iso(moment) -> Optional[str]:
    """The day as an ISO date, or `None` for `UNDATED`: the receipt and the screen say "unknown" for `None`."""
    return None if moment == run_files.UNDATED else clock.central_day(moment).isoformat()


def refresh_before_send(
    names: Sequence[str], overrides: Optional[Sequence[str]] = None, progress=None, now: Optional[datetime] = None
) -> dict:
    """THE ONE GATE BEFORE ANY SEND, by the owner's ruling: a send never prices from an export older than
    today (the US Central day). It does nothing when every named run's prices are from today. Otherwise
    it runs the refresh `#/pricing` runs (`do_prices_refresh`, with these runs added) and
    checks the outcome: every named run must now be from today, or `PipelineRefusal` says why in a
    sentence and nothing is sent. A refresh that fails for another run's sake does not stop a send
    whose own runs came out current. A run that holds a card whose claim took its listing off, and that no join
    has read since (`cli/resolve.py` `claim_waiting`), is refused as `join_first` before the refresh joins it.

    CALLERS: `do_send` (before its receipt exists, so a refusal leaves none) and `cli/cmd_emit.run`,
    which is the one door every other route's `emit` passes through (`do_pipeline_emit`,
    `do_pipeline_step`, the CLI). A named `overrides` file is the owner's choice of prices, so a stale
    one is refused without a refresh that could not change it. A mark-down send is out of scope: its
    prices come from a live read that `_markdown_fresh` holds to the same day.

    `now` is the press's own instant (`store/clock.judging_moment`), read once for the whole press. "Today" is
    its day, before the refresh and after it.

    IT ANSWERS WHAT IT DID, for the send's receipt: `{"ran": False, "export_day"}` when nothing was
    old, `{"ran": True, "ok": True, "was", "export_day"}` after a refresh (ISO days, US Central; `was` is None
    when the oldest export's day is unknown).
    """
    opened = [run_files.open_run(_open_run(str(name))) for name in names]
    moments = run_files.export_moments(opened, overrides)
    stale = run_files.stale_runs(opened, overrides, now)
    if not stale:
        return {"ran": False, "export_day": _day_iso(min(moments.values())) if moments else None}
    start = f"Nothing was sent. The prices come from {_export_words(min(stale.values()))}, and a send needs today's."
    if overrides:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT, "prices_stale",
            f"{start} Fetch a new export and name it, or leave the file off so the runs' own are refreshed.",
        )
    # THE REFRESH JOINS, and a join binds a card whose claim took its listing off, so such a card is named first.
    snapshot = Store().read()
    held = run_resolve.claim_waiting(snapshot)
    for run in opened if held else ():
        missing = sorted(held & run_resolve.positions_of(run, snapshot.inventory))
        if missing:
            from cli import cmd_emit  # lazy: cmd_emit imports this module

            sentence, owed = cmd_emit.unjoined_owed(run, missing, snapshot)
            raise PipelineRefusal(HTTPStatus.CONFLICT, "join_first", sentence, {"join": owed})
    answer = do_prices_refresh(progress, history=None, also=[str(name) for name in names])
    reopened = [run_files.open_run(_open_run(str(name))) for name in names]
    if not run_files.stale_runs(reopened, now=now):
        return {
            "ran": True, "ok": True, "was": _day_iso(min(stale.values())),
            "export_day": _day_iso(min(run_files.export_moments(reopened).values())),
        }
    signed_out = None
    if answer.get("running"):
        cause = "another refresh is running. Try again when it ends."
    else:
        steps = answer.get("steps") or {}
        failed = [steps[k] for k in ("listings", "catalog", "join") if k in steps and not steps[k].get("ok")]
        said = next((str(step["message"]) for step in failed if step.get("message")), "")
        cause = (said.rstrip(".") + ".") if said else "it brought in no new prices for these runs."
        signed_out = next((str(step["code"]) for step in failed if step.get("code") in tcg_session.SIGN_IN_CODES), None)
    sentence = f"{start} Refreshing them failed: {cause}"
    # A SIGN-IN THAT STOPPED THE REFRESH KEEPS ITS OWN CODE, so the screen draws the press that fixes it.
    if signed_out is not None:
        raise PipelineRefusal(HTTPStatus.CONFLICT, signed_out, sentence)
    raise PipelineRefusal(HTTPStatus.CONFLICT, "prices_stale", sentence)


def _newest_live_export() -> Optional[Path]:
    """The newest live export on disk, or None where none was ever fetched."""
    directory = files.inventory_dir() / LIVE_DIR
    fetched = sorted(directory.glob(f"{LIVE_PREFIX}*.csv")) if directory.is_dir() else []
    return fetched[-1] if fetched else None


def _live_unread(listed: Optional[Dict[str, dict]]) -> bool:
    """Whether `_live_rows_for_trends` answered None over an export that is there: it cannot be read."""
    return listed is None and _newest_live_export() is not None


def _live_rows_for_trends() -> Optional[Dict[str, dict]]:
    """`{sku: {"name", "row"}}` for the SKUs the newest live export lists with live copies, read off
    that file's own rows. `None` where there is no export or it cannot be read:
    that names no live card, which is not the same as nothing being listed."""
    newest = _newest_live_export()
    if newest is None:
        return None
    try:
        export = tcgcsv.read_export(newest)
        live = sendguard.live_by_sku(export.rows, export.header)
    except (tcgcsv.MalformedCsv, OSError, ValueError):
        return None
    return {
        sku: {"name": row.get(tcgcsv.NAME_COLUMN), "row": row}
        for row in export.rows
        for sku in [tcgcsv.sku_cell(row)]
        if live.get(sku, 0) > 0
    }


def _preload_live(listed: Dict[str, dict], skus: List[str]) -> dict:
    """One step of the overnight walk over listed cards that no run reads: the Trends read of `skus`, off the
    live export's own rows, saved as it is read."""
    return _trends_for_entries(
        listed, skus, {"live": True}, missing="{sku}", skip_at_cap=False, ends_on_long_wait=True
    )


def do_pipeline_saved_trends() -> dict:
    """`GET /pipeline/trends-saved` — the strips the daily job saved, and how that read ended.

    A PLAIN LOCAL READ: two small files, no socket, no market request. `#/pricing` draws it at
    first paint, so a visit fires no request at the market host (D278). `note` is the preload's
    own note, or null if no overnight read has ever run.
    """
    return {
        # `days` stay out of the first paint: `GET /pipeline/price-facts?sku=` serves them.
        "skus": {
            sku: {key: value for key, value in entry.items() if key != "days"}
            for sku, entry in pricerefresh.read_trends().items()
        },
        "note": (pricerefresh.read_status() or {}).get("trends"),
    }


def _archive_strip(archived: Sequence, sku: str) -> dict:
    """The strip `pricerefresh.entry_facts` saves, built off the archive's daily `month` buckets for
    a SKU no refresh asks about (sold out, sealed): the 30 days up to the newest archived one, so
    `through` says how old it is. Empty when the archive holds no daily bucket."""
    daily = [b for b in archived if b.range == "month"]
    if not daily:
        return {}
    newest = date.fromisoformat(daily[-1].start)
    buckets = tuple(
        pricehistory.Bucket(
            start=date.fromisoformat(b.start),
            market=_market_of(b.market),
            quantity=b.quantity,
            transactions=b.transactions,
            low=_market_of(b.low),
            high=_market_of(b.high),
        )
        for b in daily
        if (newest - date.fromisoformat(b.start)).days < 30
    )
    return pricerefresh.entry_facts(pricehistory.Series(
        sku=sku, product_id=daily[-1].product_id, range="month", variant="", condition="", language="",
        total_quantity_sold=sum(b.quantity for b in buckets),
        total_transaction_count=sum(b.transactions for b in buckets),
        buckets=buckets,
    ))


def do_price_facts(sku: str) -> dict:
    """`GET /pipeline/price-facts?sku=` — everything the product sheet says about one card's
    prices and sales. A LOCAL READ: the readings table, the saved history (else the price archive,
    `_archive_strip`) and the worklist. It opens no socket and asks no market host, so a press of T costs nothing.

    The prices are the SKU's one reading (D189), all four cells from one source and one second.
    `at` is the row's own read time (`snap_at`) when the reading came from a run table, so the
    row and the sheet never show two read times for one card.

    `market_now` is the Market the sheet and the history card draw: `_market_now`'s answer, the
    figure `do_pipeline_price_now` gives, or null where neither source has a price.
    `market_now_at` and `market_now_source` are that answer's own, so the sheet can date it.

    `live_price` is the price in the newest export of live listings that was fetched, or null where
    `_live_price` gives none.

    `shelf.listed_now` is `_listed_now`'s count off that export or the store's newer reading, else off the larger
    of the join's count and the store's. `shelf.asking` is `live_price`, else the join's price where no export can
    say."""
    sku = str(sku or "").strip()
    if not sku:
        raise PipelineRefusal(HTTPStatus.BAD_REQUEST, "sku_required", "Name a card to read its prices.")
    # ONLY THIS SKU'S OWN RUN LEGS: the runs holding a copy of it, and nothing of any other run, so the
    # cost does not grow with the store.
    # A STORE THAT CANNOT BE READ IS A REFUSAL, NEVER AN EMPTY ANSWER: empty values read on the screen
    # as "no price has been read" and "no sale is saved", and neither is known here.
    try:
        snapshot: Snapshot = Store().read()
        saved = pricerefresh.read_trends(strict=True).get(sku) or {}
    except (files.StoreError, OSError, ValueError, TypeError, AttributeError) as exc:
        files.log_cause("price facts", exc)
        raise PipelineRefusal(
            HTTPStatus.SERVICE_UNAVAILABLE,
            "store_unavailable",
            "The saved prices and sales could not be read.",
        ) from None
    reading = snapshot.readings.entries.get(sku)
    archived = snapshot.archive.for_sku(sku)
    strip = saved if saved.get("days") else _archive_strip(archived, sku) or saved
    row = None
    own_row = None  # the row of the run the reading came from
    ledger: Optional[UnsentLedger] = None
    legs = {str(card.run) for card in snapshot.inventory.copies_on_hand(sku) if card.run}
    # THE READING'S OWN RUN IS A LEG TOO: a copy no run has claimed yet still has a reading from
    # a run table, and its read time is that table's export second, the one the worklist row
    # carries, never the join's own moment (the table's mtime).
    if reading is not None and reading.kind == store_readings.KIND_RUN:
        legs.add(str(reading.source))
    tables: List[Tuple["run_files.Run", dict]] = []
    for leg in sorted(legs):
        try:
            directory = _open_run(leg)
            parsed = json.loads((directory / run_files.PRICING).read_text("utf-8"))
        # No such run, or a run with no prices file yet, holds nothing about the card.
        except (PipelineRefusal, FileNotFoundError):
            continue
        # A prices file that is there and cannot be read is a failure: skipped, the card would read as on no run.
        except (OSError, ValueError) as exc:
            files.log_cause("price facts", exc)
            raise PipelineRefusal(
                HTTPStatus.SERVICE_UNAVAILABLE,
                "pricing_unreadable",
                f"The prices file for run {leg} could not be read because {files.plain_cause(exc)}. "
                "Match the run again to rewrite it.",
            ) from None
        mine = [one for one in parsed.get("skus") or [] if str(one.get("sku")) == sku]
        if not mine:
            continue
        row = {**mine[0], "snap_at": _row_snap_at(_export_seconds(directory), mine[0])}
        if reading is not None and reading.kind == store_readings.KIND_RUN and leg == str(reading.source):
            own_row = row
        table = {**parsed, "skus": mine}
        _follow_table_cards(table, snapshot, directory / run_files.PRICING)
        tables.append((run_files.open_run(directory), table))
    if tables:
        ledger = _unsent_ledger(
            snapshot.inventory, tables, snapshot.ledger, snapshot.stood_down(), snapshot.review.closed_reader(),
            run_resolve.send_leaves(snapshot),
        )
    at = None if reading is None else int(reading.at)
    prices = None if reading is None else {
        "market": reading.market,
        "low": reading.low,
        "low_with_shipping": reading.low_with_shipping,
        "direct_low": reading.direct_low,
    }
    # A ROW'S READ WINS WHENEVER IT IS AS NEW AS THE TABLE'S: one source, one second, so the row and
    # the sheet's reading never show two times (or two figures) for one card, even on a tie with a live read.
    # A run reading's `at` is its table's join, later than the export it read, so that run's own row is
    # the same read and wins too, and so does a row off a later export than that one. A row off an
    # older export never replaces the reading.
    said = row
    if (
        said is not None
        and reading is not None
        and int(said.get("snap_at") or 0) < int(reading.at)
        and (own_row is None or int(said.get("snap_at") or 0) < int(own_row.get("snap_at") or 0))
    ):
        said = own_row
    if said is not None and said.get("snap_at"):
        at = int(said["snap_at"])
        snap = said.get("snap") or {}
        if snap.get("market"):
            prices = {
                "market": snap["market"], "low": snap.get("low"),
                "low_with_shipping": snap.get("low_with_shipping"), "direct_low": snap.get("direct_low"),
            }
    current = _market_now(reading, archived) or {}
    held = _live_now(*_newest_live_listing(), sku)
    live_price = _live_price(sku, held)
    # THE COUNT IS THE STORE'S ARBITRATION (`_listed_now`), so a reading newer than the export wins. THE PRICE is
    # the newest live export's, else the join's where no export can say (`app/src/Pricing.tsx` `liveOf`). A price a
    # publish has since replaced is never "Your Price".
    listed: Optional[str] = None
    asking: Optional[str] = None
    # Only a card on a run has a shelf. The ledger above loaded every listing for it, so this asks the store no more.
    if row is not None:
        entry = snapshot.inventory.listings.get(sku)
        if held is not None:
            listed, asking = str(_listed_now(held["copies"], entry, _export_read_at(held))), live_price
        else:
            read = max(int(row.get("live_before") or 0), 0 if entry is None else int(entry.live))
            listed = str(_listed_now(read, entry, None))
            asking = (row.get("snap") or {}).get("now")
            if row.get("snap_at"):
                asking = _price_read_shows(sku, asking, row["snap_at"])
    return {
        "sku": sku,
        "name": (reading.name if reading is not None else None) or (row or {}).get("name"),
        "at": at,
        "through": strip.get("through"),
        "prices": prices,
        "market_now": current.get("market"),
        "market_now_at": current.get("at"),
        "market_now_source": current.get("source"),
        "shelf": None if row is None else {
            "on_hand": None if ledger is None else ledger.on_hand.get(sku, 0),
            "can_be_sent": None if ledger is None else ledger.unsent(sku, [run.name for run, _ in tables]),
            "listed_now": listed,
            "asking": asking,
        },
        # Off the runs or not, a listed card has a live price.
        "live_price": live_price,
        "days": strip.get("days") or [],
        "facts": strip.get("facts") or {},
        # THE CARD'S SALES HISTORY WAS READ, so no sale in `days` means none sold.
        "sales_read": "facts" in strip,
    }


def do_pipeline_file(name: str, filename: str) -> Tuple[bytes, str]:
    """`GET /pipeline/runs/<name>/file?name=<f>` — one artefact's bytes, for download.

    The filename is matched against `_DOWNLOADABLE` and then checked to be a file THIS run
    directory actually lists, which is belt and braces on purpose: the pattern already
    excludes a separator, and the membership test means even a pattern loosened later cannot
    reach outside the run.
    """
    directory = _open_run(name)
    if not _DOWNLOADABLE.match(filename or ""):
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "file_name_invalid",
            f"{filename!r} is not a downloadable run artefact.",
        )
    if filename not in {row["name"] for row in _artifacts(directory)}:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_file",
            f"Run {name} does not have {filename} yet. Write the import file first.",
        )
    target = directory / filename
    kind = "text/csv" if target.suffix == ".csv" else "text/plain; charset=utf-8"
    return target.read_bytes(), kind


# --------------------------------------------------------------- the free steps of the run


def _store_upload(directory: Path, upload: dict, prefix: str) -> Path:
    """Write an uploaded CSV into the run directory and return its path.

    UPLOADED RATHER THAN NAMED BY PATH, and the reason is worth stating because a path would
    have been three lines. A screen cannot know what is on the server's disk, and a route
    that opened any absolute path a request named would be a file-read primitive guarded by
    an origin header. Uploading also leaves the run holding the exact bytes it was joined
    against, which `cli/runs.py`'s manifest can only describe by hash — a run whose export
    has since been deleted from Downloads can still be re-joined, re-emitted and explained.
    """
    content = upload.get("content")
    if not isinstance(content, str) or not content.strip():
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "export_empty",
            "An uploaded export carried no content.",
        )
    if "," not in content.splitlines()[0]:
        # The cheapest possible check that this is a CSV at all, and it earns its place: the
        # failure it prevents is `join` refusing an empty catalog several seconds later with
        # a message about product lines, for a file that was never a spreadsheet.
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "export_not_csv",
            "That file's first line has no comma in it, so it is not a TCGplayer export. "
            "Use the Pricing tab's Export Filtered CSV, All Printings.",
        )
    raw = str(upload.get("name") or "export.csv")
    stem = re.sub(r"[^A-Za-z0-9._-]", "-", Path(raw).name) or "export.csv"
    target = directory / f"{prefix}{stem}"
    target.write_text(content, encoding="utf-8")
    # THE STORED COPY WEARS THE FILE'S OWN TIME, because that mtime is when the export's
    # `Total Quantity` was read and the store arbitrates `live` by it (D87 amended,
    # `store/master.py:Listing.observe_live`). `modified` is the browser's `File.lastModified`
    # — MILLISECONDS since the epoch — and without it every upload was dated to the moment it
    # was copied in, so a week-old export outranked every reading the store had taken since.
    # Sanity-bounded rather than trusted: a stamp before 2000 or past tomorrow is nonsense,
    # and nonsense that reads as "newer than everything" would settle the whole store.
    modified = upload.get("modified")
    if isinstance(modified, (int, float)) and not isinstance(modified, bool):
        seconds = float(modified) / 1000.0
        if _UPLOAD_MTIME_FLOOR <= seconds <= time.time() + 86400:
            os.utime(target, (seconds, seconds))
    return target


# 2000-01-01T00:00:00Z. A `File.lastModified` below this is not a time anybody exported at.
_UPLOAD_MTIME_FLOOR = 946684800.0


def _find_fetched(directory: Path, wanted: str) -> Optional[Path]:
    """A fetched export by name: this run's own directory, then the game directories.

    SHAPE, THEN PREFIX, THEN MEMBERSHIP — `_open_live_export`'s rule, and the caller has
    already done the first two. What changed with the move is that membership is now of a SET
    of directories rather than of one, and it is still membership: the name is matched against
    files that exist, never joined onto a path and opened.

    THE RUN'S OWN DIRECTORY IS FIRST AND IT IS NOT A FALLBACK — it is the LEGACY location, and
    the owner's store holds 19 files there. Those runs go on joining against the file they were
    joined against, which is the rule a run directory being an immutable input already implies.
    """
    legacy = directory / wanted
    if legacy.is_file():
        return legacy
    root = files.inventory_dir() / EXPORTS_DIR
    for game in sorted(game_registry.keys()):  # noqa: SIM118 — pipeline.games MODULE
        candidate = root / game / wanted
        if candidate.is_file():
            return candidate
    return None


def _exports_for_join(directory: Path, payload: dict) -> List[str]:
    """`--export` arguments: what was fetched, what was uploaded, or what the manifest holds.

    Falling back to the manifest is what keeps `join` free and re-runnable from a screen —
    change the rule, clear a review, press it again, and the same files answer. `join`
    itself already reads `exports_by_game` when no `--export` is given, so this passes
    nothing rather than re-deriving the mapping and risking a different answer.

    THE THREE SOURCES COMPOSE, which is what a mixed-game run needs: one game's export can be
    fetched while another's is uploaded, and `cli/resolve.py:exports_for` is what rules on the
    result — one file per game, refusing two claimants, refusing a game the run holds and no
    file covers. This function chooses no game and reads no `Product Line` cell.
    """
    argv: List[str] = []

    # A FILE THIS RUN ALREADY HOLDS, NAMED RATHER THAN RE-SENT. `POST .../export` fetched it
    # and wrote it here; asking the client to read it back and upload it again would put a
    # megabyte through the browser twice to arrive at the bytes the server already has. The
    # name is validated the way `do_pipeline_file` validates a download — by SHAPE, then by
    # membership of this run's own directory — so nothing built from a request is joined onto
    # a path, and the prefix check means only a file THIS route wrote can be named.
    fetched = payload.get("fetched")
    if fetched is not None:
        if not isinstance(fetched, list) or not fetched:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "fetched_invalid",
                "`fetched` must be a non-empty array of file names this run holds, or be "
                "absent. POST /pipeline/runs/<name>/export is what puts one there.",
            )
        for wanted in fetched:
            if (
                not isinstance(wanted, str)
                or not _DOWNLOADABLE.match(wanted)
                or not wanted.startswith(FETCHED_PREFIX)
            ):
                raise PipelineRefusal(
                    HTTPStatus.BAD_REQUEST,
                    "fetched_invalid",
                    f"{wanted!r} is not the name of a fetched export.",
                )
            candidate = _find_fetched(directory, wanted)
            if candidate is None:
                raise PipelineRefusal(
                    HTTPStatus.NOT_FOUND,
                    "no_such_file",
                    f"There is no fetched export called {wanted} in this run or in the store. "
                    "A fetch that was refused keeps nothing, so this name is from a fetch that did not finish.",
                )
            argv += ["--export", str(candidate)]

    uploads = payload.get("exports")
    if uploads is None:
        return argv
    if not isinstance(uploads, list) or not uploads:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "exports_invalid",
            "`exports` must be a non-empty array of {name, content}, or absent to re-use "
            "the files this run was last joined against.",
        )
    for upload in uploads:
        if not isinstance(upload, dict):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST, "exports_invalid", "Each export must be an object."
            )
        argv += ["--export", str(_store_upload(directory, upload, "export-"))]
    return argv


def _pricing_flags(payload: dict) -> List[str]:
    flags: List[str] = []
    rule = payload.get("rule")
    if rule is not None:
        if not isinstance(rule, str) or not re.fullmatch(
            r"match|undercut:\d+(\.\d+)?|markup:\d+(\.\d+)?", rule
        ):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "rule_invalid",
                "`rule` is match, undercut:PCT or markup:PCT.",
            )
        flags += ["--rule", rule]
    basis = payload.get("basis")
    if basis is not None:
        if basis not in ("market", "low"):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST, "basis_invalid", "`basis` is market or low."
            )
        flags += ["--basis", basis]
    below = payload.get("review_below_confidence")
    if below is not None:
        if below not in ("none", "low", "medium"):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "review_below_invalid",
                "`review_below_confidence` is none, low or medium.",
            )
        flags += ["--review-below-confidence", below]
    return flags


# ------------------------------------------------------------ the export, fetched not typed
#
# THE LAST MANUAL STEP IN `runs -> join`, AND WHAT REMOVING IT COSTS (D65). `identify` spawns
# detached, `join`, `emit` and `reconcile` are free and re-runnable, and every artefact is
# downloadable — so the one thing an operator still had to do by hand between a finished
# batch and a joined run was open TCGplayer, press Export Filtered CSV, wait, and upload the
# file back. `server/tcg_export.py` fetches it instead, and this route is the only caller.
#
# IT IS REPORTED SEPARATELY FROM THE JOIN, deliberately: a fetch that fails and a join that
# fails are different faults with different remedies, and one console carrying both would
# leave "the session expired" and "no catalog row" reading as the same kind of bad day.


def _sku_set(export) -> set:
    """Every `TCGplayer Id` in an export. The unit the receipt counts SKUs in."""
    return {
        tcgcsv.sku_cell(row)
        for row in export.rows
        if tcgcsv.sku_cell(row)
    }


def _distinct(export, column: str) -> List[str]:
    """The distinct values of one column, in first-appearance order — for the report."""
    seen: List[str] = []
    for row in export.rows:
        value = str(row.get(column) or "").strip()
        if value and value not in seen:
            seen.append(value)
    return seen


def _export_report(path: Path, games: Sequence[str]) -> dict:
    """What arrived, in the terms the operator filters the portal in."""
    export = tcgcsv.read_export(path)
    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "games": list(games),
        "rows": len(export.rows),
        "skus": len(_sku_set(export)),
        "sets": _distinct(export, tcgcsv.SET_COLUMN),
        "conditions": _distinct(export, tcgcsv.CONDITION_COLUMN),
        "product_lines": list(tcgcsv.product_lines(export)),
    }


# The set vocabulary, cached for this process. TCGplayer's set list for a category changes
# when a set releases, which is monthly at most, and the capture screen asks for it every time
# the operator opens the hint field. Cached rather than re-fetched because the rig is the
# latency-sensitive surface in this product (D19's 623 ms cadence) and because a screen that
# fetched per keystroke would spend the owner's session on autocomplete.
_SETS_CACHE: Dict[int, list] = {}


def do_tcg_sets(game: str) -> dict:
    """`GET /tcg/sets?game=<game>` — the real set names for a game, for the capture screen.

    THE WHITELIST HALF OF D65. A hint typed free-hand has to be matched against TCGplayer's
    vocabulary later, and the two do not agree: `OGN` is the community code for the set
    TCGplayer calls `Origins`. Offering the real names at capture time makes the stored hint
    exact by construction, so the matching that follows is an equality test rather than three
    rules and an alias table.

    IT DEGRADES TO NOTHING AND MUST. The capture screen is the rig, and D19 measures its
    cadence in milliseconds; a set list that cannot be fetched — no cookie, no network, the
    portal down — has to leave the operator typing free text exactly as before rather than
    blocking a capture. So every failure here answers 200 with an empty list and a reason,
    and the screen renders a plain input when the list is empty.
    """
    try:
        entry = game_registry.get(game)
    except game_registry.UnknownGame:
        # `get` raises rather than defaults, and a blank or misspelled `?game=` is a screen
        # that has not chosen yet: the same "nothing to fetch" answer as a game with no category.
        entry = {}
    category = entry.get("tcgplayer_category_id")
    if not category:
        # NOT A TRANSPORT REFUSAL AND SO NOT A TRANSPORT SENTENCE. Nothing was fetched:
        # this game carries no `tcgplayer_category_id`, which is a fact about
        # `pipeline/games.py` rather than about the portal, and the screen says so in
        # its own words. The key is present and null for the one-shape rule above.
        return {"game": game, "sets": [], "reason": "no_category", "message": None}
    category = int(category)
    if category not in _SETS_CACHE:
        try:
            vocabulary = tcg_export.filters(category, timeout=tcg_export.LIST_TIMEOUT_S)
        except tcg_export.FetchRefusal as caught:
            # NOT AN ERROR TO THE SCREEN. The operator is mid-capture; a refusal here is a
            # missing convenience, not a failed capture, and the reason is carried so the
            # screen can say why the list is empty rather than pretending the game has no sets.
            #
            # AND THE SENTENCE TRAVELS WITH IT, WHICH IT DID NOT UNTIL 2026-09-06. This was
            # the one refusal path of four that kept the code and dropped `message` — the
            # other three (`do_pipeline_export`, `do_live_export`, `do_run_scope`) all carry
            # it — and it is the one whose consumer re-labels from a map. `hintReason` named
            # two of the NINE codes `tcg_export.filters` can raise, so seven fell to that
            # map's unknown-code tail.
            #
            # THE TAIL IS A DESIGN AND THE MAP IS THE FIX. `CaptureScreen.tsx` argues the
            # bare code deliberately — docs/DESIGN.md shows reason codes beside names, so
            # what the operator saw stays greppable — and that argument is older than this
            # comment. What was wrong was seven of nine landing on it. The map is wide now,
            # `make docs-audit`'s `hint reasons` row keeps it wide, and this key is the layer
            # between the two: words instead of a bare token for a code the map has not
            # caught up with. NOT what the operator normally reads, and the screen must not
            # let it become that — the sentences below name `.env`, and that screen does
            # not.
            return {"game": game, "sets": [], "reason": caught.code, "message": caught.message}
        _SETS_CACHE[category] = [
            {"name": str(row.get("Text") or ""), "id": str(row.get("Value") or "")}
            for row in (vocabulary.get("Sets") or [])
            if str(row.get("Value") or "") != "0"
        ]
    aliases = entry.get("set_aliases") or {}
    return {
        "game": game,
        "sets": _SETS_CACHE[category],
        # The codes the owner types, offered beside the names so the list is searchable by
        # either. A hint stored as an alias still resolves — `match_sets` folds it first.
        "aliases": {str(k): str(v) for k, v in aliases.items()},
        "reason": None,
        # ALWAYS PRESENT, NULL ON SUCCESS, so the client reads one shape rather than probing
        # for a key. `previous` in the export receipt is the same rule.
        "message": None,
    }


def _scope_counts(directory: Path) -> Tuple[Dict[str, dict], Dict[str, dict]]:
    """Per game in this run: how many cards, how many carry a set hint, and which hints.

    COUNTED, NOT COLLECTED, AND THAT IS THE WHOLE OF D76. The shape here used to be a set of
    hint strings, which cannot answer "did EVERY card carry one" — a set of hints has already
    forgotten how many cards there were. `cards` and `hinted` are the two numbers the
    unanimity rule turns on, so they are what this returns.

    ONE COUNTER FOR THE PREVIEW AND THE FETCH. `GET .../scope` draws what a press would ask
    for and `POST .../export` presses it; two implementations of "how many cards are hinted"
    would be a screen that can disagree with the request it launches, which is the same class
    of defect as the estimate `_parse_preflight` refuses to recompute.

    Returns `(every game the cards claim, the subset with a catalog to ask for)`.
    """
    # ONE READER: `Run.read_identifications` falls back to the store for a store-backed run.
    run = run_files.open_run(directory)
    try:
        cards = run.read_identifications().get("cards") or {}
    except run_files.RunError as caught:
        if not run.store_backed:
            cards = {}  # no answers on disk: the refusal below
        else:  # keys only, or every card gone: the run's own refusal sentence
            raise PipelineRefusal(HTTPStatus.CONFLICT, "export_refused", str(caught)) from caught
    if not cards:
        if run.read_was_started and run_files.ended_unsent(directory, run.manifest):
            raise PipelineRefusal(
                HTTPStatus.CONFLICT,
                "export_refused",
                "Nothing was sent for this run, so there is nothing to fetch. "
                "Open its Identify step and press Identify Again.",
            )
        # A STARTED READ IS NEVER ASKED FOR AGAIN: its batch may be out and billed.
        ask = (
            ", because its answers are not in. Open its Identify step to see how far the read got."
            if run.read_was_started
            else ". Identify it first."
        )
        raise PipelineRefusal(HTTPStatus.CONFLICT, "export_refused", f"Nothing has been identified for this run yet{ask}")

    # A card's game and set as it claims them now. A card whose game changed is not in the fetch,
    # unless no other card is left: then its new game's export lets the join file it in Review.
    snapshot = Store().read()
    now = run_resolve.current_claims({"cards": cards}, snapshot.inventory, by_key=False)
    if run.store_backed:  # its records name the card's game as it is now: the cache says what was read
        now = run_resolve.read_as_now(now, snapshot)
    cards = now["cards"]
    counted = {k: r for k, r in cards.items() if r.get("status") != routing.GAME_CHANGED} or cards

    by_game: Dict[str, dict] = {}
    for key, record in counted.items():
        game = record.get("game") or game_registry.DEFAULT_GAME
        hint = (record.get("set_hint") or "").strip()
        # A CARD THAT KEEPS ITS PRODUCT IS FETCHED FOR THAT PRODUCT'S GAME AND SET, whatever it claims now.
        card = snapshot.inventory.cards.get(key) if run.store_backed else None
        if kept := run_resolve.listing_game(card, snapshot):
            game, hint = kept, (snapshot.skus.entries[card.sku].set_name or "").strip()
        held = by_game.setdefault(game, {"cards": 0, "hinted": 0, "hints": set()})
        held["cards"] += 1
        if hint:
            held["hinted"] += 1
            held["hints"].add(hint)

    # A GAME STRING NOBODY REGISTERED IS DROPPED HERE RATHER THAN RAISED. `games.get` refuses
    # an unknown key by design and `identify/sidecar.py` deliberately carries one through
    # unchanged, so a single bad sidecar reaching this line used to be a 500 on a free route.
    # It has no category id, so it has nothing to ask for and belongs in neither branch.
    catalogued: Dict[str, dict] = {}
    for key, held in by_game.items():
        try:
            entry = game_registry.get(key)
        except game_registry.UnknownGame:
            continue
        if entry.get("catalogued", True) and entry.get("tcgplayer_category_id"):
            catalogued[key] = held
    return by_game, catalogued


def _set_key(game: str, hint: Optional[str]) -> str:
    """A set hint as `tcg_export.match_sets` compares it, read without the set list: the game's alias applied,
    then folded. '' for no hint."""
    table = {setnames.fold(k): v for k, v in (game_registry.get(game).get("set_aliases") or {}).items()}
    raw = setnames.fold(hint or "")
    return setnames.fold(table.get(raw, raw))


def _asks_for(directory: Path) -> Dict[int, Optional[Set[str]]]:
    """What a match of this run asks TCGplayer for: per product line, its set keys, or None for the whole
    category. `_scope_for_run`'s rule read off the claims alone, so nothing is requested. Empty where the match
    would ask for nothing: it cannot count the run's cards, or one of its games must name a set first."""
    try:
        catalogued = _scope_counts(directory)[1]
    except (PipelineRefusal, run_files.RunError):
        return {}
    asks: Dict[int, Optional[Set[str]]] = {}
    for game, held in catalogued.items():
        line = game_registry.get(game)["tcgplayer_category_id"]
        by_policy = game_registry.export_scope(game) == "category"
        if not by_policy and held["hints"] and held["hinted"] == held["cards"]:
            sets = {_set_key(game, hint) for hint in held["hints"]}
        elif not by_policy and game_registry.export_needs_hint(game):
            return {}  # one refusal stops the whole match (`_match_exports`)
        else:
            sets = None
        had = asks.get(line, set())
        asks[line] = None if sets is None or had is None else had | sets
    return asks


def nothing_to_join(directory: Path) -> bool:
    """True when every card this run holds was retired as an empty slot, or when it holds no card: only
    answers written to none (`no_card`, `cli/cmd_identify.py`), or a collected send that no answer came back
    for. The run then has no card to join and no game to ask TCGplayer for. Both ways into a join ask this
    first: the `identify` press that just ended (`cli/cmd_identify.py`), and `do_run_match`, which the screen
    calls for any run waiting at join. A run whose cards cannot be read, or that holds one card still on
    hand, is not empty: the join runs as before."""
    try:
        run = run_files.open_run(directory)
        saved = run.read_identifications()
    except run_files.RunError:
        return False
    cards = saved.get("cards") or {}
    if not cards:
        manifest = run.manifest
        # Cards held unread for Review are no `cards` rows either, and they were not sent.
        sent = manifest.get("collected") and manifest.get("batch_ids") and not manifest.get("held_for_review")
        return bool(saved.get("no_card") or sent)
    held = Store().read().inventory.cards
    return all(
        key in held and held[key].state == master.RETIRED and held[key].retire_reason == master.EMPTY_SLOT
        for key in cards
    )


def settle_nothing_to_join(directory: Path) -> bool:
    """`nothing_to_join`, and when it holds, mark the run finished (`_phase` reads the marker) so it is
    never listed as waiting at join and the screen draws no join for it. The callers are the `identify`
    press and `_match_locked`."""
    if not nothing_to_join(directory):
        return False
    run = run_files.open_run(directory)
    # NO CARD AT ALL is not an empty slot: every answer was for a card it could not be written to, or none
    # came back at all.
    saved = run.read_identifications()
    unwritten = not saved.get("cards")
    run.set(
        nothing_to_join=True,
        **({"nothing_written": True} if unwritten else {}),
        **({"nothing_answered": True} if unwritten and not saved.get("no_card") else {}),
    )
    return True


def _scope_for_run(
    directory: Path, payload: dict, counts=None, list_timeout: Optional[float] = None
) -> Tuple[object, dict]:
    """What to ask TCGplayer for: the run's own claims, the game's rule, and the operator.

    THE CLAIMS THE OPERATOR ALREADY MADE ARE THE DEFAULT SCOPE (D65). A card carries its game
    and, where the operator set one, a set hint — so a box captured as Riftbound/Unleashed
    already says which category and which set its export needs, and nothing new is asked.

    ONE CATEGORY PER FETCH, because `CategoryId` is scalar in the portal's own request. A
    mixed-game run therefore fetches once per game, which the join composes; the game is
    chosen by `game` in the request or is the run's only one.

    WIDENING IS ALWAYS SAFE AND NARROWING NEVER IS — AND THE FIRST BUILD COUNTED THE WRONG
    THING (D76). It collected the hints that EXISTED and never counted the cards carrying
    none, so a box sorted by rarity with one set hint on one card scoped the whole export to
    that one set. Measured on a synthetic 200-card Riftbound run: `SetNameIds` came back
    `["77"]`, 199 cards had no catalog row to match, and the positive check passed because
    the set that was asked for did arrive. A hint is now evidence about the card that carries
    it and about no other card, so a set filter needs the box to be UNANIMOUS.

    THREE THINGS DECIDE, IN THIS ORDER, and each is reported in `asked` so the screen can say
    which one spoke:

      the operator   explicit `set_ids` is a claim about this box that outranks every
                     inference, in both directions. `scope` alone picks the axis.
      the game       `games.export_scope` — `category` where the whole catalogue is measured
                     to come down in one file (riftbound), `sets` everywhere else.
      the cards      under `sets`: every card hinted and every hint resolved, or it widens.

    `list_timeout` is how long the set list is waited for: `tcg_export.LIST_TIMEOUT_S` from a read.
    A press that goes on to download passes none, and keeps the long limit.
    """
    payload_game = payload.get("game")
    by_game, catalogued = counts or _scope_counts(directory)
    if not catalogued:
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "export_no_category",
            f"No game in this run has a TCGplayer category id, so there is nothing to ask "
            f"for. Games held: {', '.join(sorted(by_game)) or 'none'}.",
        )
    if payload_game is not None:
        if payload_game not in catalogued:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "game_not_in_run",
                f"This run holds no {payload_game} card that needs a catalog. It holds: "
                f"{', '.join(sorted(catalogued))}.",
            )
        game = payload_game
    elif len(catalogued) == 1:
        game = next(iter(catalogued))
    else:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "game_required",
            "This run holds more than one game, and a fetch covers one game. "
            f"Pick one of: {', '.join(sorted(catalogued))}. Each is fetched separately.",
        )

    entry = game_registry.get(game)
    category = int(entry["tcgplayer_category_id"])
    held = catalogued[game]
    hints = sorted(held["hints"])
    total, hinted = int(held["cards"]), int(held["hinted"])
    unhinted = total - hinted

    policy = game_registry.export_scope(game)
    wanted = payload.get("scope")
    if wanted is not None and wanted not in game_registry.EXPORT_SCOPES:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "scope_invalid",
            f"`scope` is one of {', '.join(game_registry.EXPORT_SCOPES)}, or absent to use "
            f"this game's own rule ({policy}).",
        )
    chosen = payload.get("set_ids")

    set_ids: Tuple[int, ...] = ()
    unresolved: Tuple[str, ...] = ()
    names: List[str] = []
    vocabulary: Optional[dict] = None

    def _vocabulary() -> dict:
        """The portal's set list, fetched at most once and only where a name is needed.

        LAZY BECAUSE THE WHOLE-CATEGORY PATH DOES NOT NEED IT. `getjsonfilters` is a second
        network round trip against the same host, and a fetch that has already decided to
        take every set has nothing to resolve and no name to print.
        """
        nonlocal vocabulary
        if vocabulary is None:
            vocabulary = tcg_export.filters(category, timeout=list_timeout)
        return vocabulary

    def _names(ids) -> List[str]:
        wanted_ids = {str(i) for i in ids}
        return [
            str(e.get("Text"))
            for e in (_vocabulary().get("Sets") or [])
            if str(e.get("Value")) in wanted_ids
        ]

    if chosen is not None:
        # THE OPERATOR NAMING SETS OUTRANKS EVERYTHING, INCLUDING THE UNANIMITY RULE ABOVE.
        # The rule exists because a hint is evidence about one card; a person ticking sets on
        # `#/runs` is making a claim about the BOX, which is the thing the inference was
        # trying to guess. Validated against the portal's own vocabulary rather than passed
        # through, because an id the portal does not know comes back as `System Error` — a
        # 200 carrying an HTML page that reads exactly like a rejected cookie.
        if not isinstance(chosen, list) or not chosen:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "set_ids_invalid",
                "`set_ids` must be a non-empty array of TCGplayer set ids, or absent to let "
                "this run's own claims decide. An empty array is refused rather than read "
                "as every set.",
            )
        wanted_ids: List[int] = []
        for value in chosen:
            if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
                raise PipelineRefusal(
                    HTTPStatus.BAD_REQUEST,
                    "set_ids_invalid",
                    f"`set_ids` holds {value!r}, which is not a TCGplayer set id. `0` is the "
                    f"portal's all-sets row — send `scope` as `category` for that.",
                )
            wanted_ids.append(value)
        known = {str(e.get("Value")) for e in (_vocabulary().get("Sets") or [])}
        stray = [i for i in wanted_ids if str(i) not in known]
        if stray:
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "set_ids_unknown",
                f"TCGplayer's {game} category has no set with id "
                f"{', '.join(str(i) for i in stray)}. The portal answers a body it cannot "
                f"read with its System Error page, which reads like an expired session, so "
                f"this refuses here instead.",
            )
        set_ids = tuple(dict.fromkeys(wanted_ids))
        names = _names(set_ids)
        scope_used, chosen_by, reason = "sets", "operator", None
    elif (wanted or policy) == "category":
        scope_used = "category"
        chosen_by = "operator" if wanted is not None else "policy"
        reason = "operator_asked" if wanted is not None else "game_policy"
    elif not hints:
        scope_used, chosen_by, reason = "category", "cards", "no_hints"
    elif unhinted > 0:
        # THE DEFECT D76 IS NAMED FOR. Some cards carry a hint and some do not, so the hints
        # describe part of the box and the export would be cut to that part. Every unhinted
        # card outside those sets would queue `no_catalog_row` behind a fetch that reported
        # success — which is exactly what the owner hit on a Riftbound box sorted by rarity.
        scope_used, chosen_by, reason = "category", "cards", "partial_hints"
    else:
        set_ids, unresolved = tcg_export.match_sets(
            hints, _vocabulary().get("Sets") or [], entry.get("set_aliases")
        )
        if unresolved:
            scope_used, chosen_by, reason = "category", "cards", "unresolved_hints"
            set_ids = ()
        elif not set_ids:
            scope_used, chosen_by, reason = "category", "cards", "no_hints_resolved"
        else:
            names = _names(set_ids)
            scope_used, chosen_by, reason = "sets", "cards", None

    # THE CLIFF IS MADE UNREACHABLE HERE, AND ONLY FOR A WIDENING THE CARDS CAUSED.
    #
    # `games.export_needs_hint` marks a game whose whole category has been WEIGHED and found
    # too wide to widen into on a guess — Pokemon (D166, D170). D76 held that a widening is
    # always safe; for this category it is 137x the download, and one unhinted card reaches
    # it, because the unanimity rule widens the moment the box stops agreeing.
    #
    # `chosen_by == "cards"` IS THE WHOLE PREDICATE, and it is exactly right rather than
    # merely convenient. It is set by the four branches above that widen because the CARDS
    # under-specified the scope — `no_hints`, `partial_hints`, `unresolved_hints`,
    # `no_hints_resolved` — and by no other. So D76's other two voices survive untouched: an
    # operator naming `set_ids` or asking for `scope=category` is `operator` and passes
    # straight through, which is both the override and the reason nothing is ever stranded,
    # and a game whose own `export_scope` is `category` is `policy` and never reaches here.
    #
    # AND IT REFUSES IN ONE PLACE FOR TWO BEHAVIOURS. `do_pipeline_export` lets this out as a
    # 409 and spends nothing; `do_pipeline_scope` catches it and DRAWS it, because that route
    # already reads a `PipelineRefusal` as data. So the operator meets this on the
    # press-nothing preview, before the money gate, rather than on the press — which is the
    # posture D76 built that route for.
    if scope_used == "category" and chosen_by == "cards" and (
        game_registry.export_needs_hint(game)
    ):
        # THE DISPLAY NAME AND NOT THE KEY. `pokemon` is a registry key; `Pokémon` is what a
        # person calls the game, and CLAUDE.md's register rule is that an enum value is
        # labelled rather than printed raw. This sentence is rendered verbatim on screen, so
        # the raw key and a route would both show: the places are named in words.
        display = str(entry.get("display") or game)
        raise PipelineRefusal(
            HTTPStatus.CONFLICT,
            "export_needs_set_hint",
            f"Every {display} card in a run has to name its set, and "
            f"{_unhinted_said(total, hinted, unresolved, reason, display)}. "
            f"{_widening_said(game, display)} "
            f"Set the hint on the cards that lack one on Inventory — open the box, "
            f"press Manage, then Set Claims — or tick the sets in Past Runs on Review to ask for "
            f"them anyway.",
        )

    scope = tcg_export.Scope(category_id=category, set_ids=set_ids)
    asked = {
        "game": game,
        "category_id": category,
        "hints": list(hints),
        "set_ids": list(set_ids),
        "unresolved_hints": list(unresolved),
        "sets": names,
        # KEPT, AND IT IS THE SAME FACT `scope` CARRIES. Every client written against D65
        # reads this boolean; `scope`, `chosen_by` and `reason` are what D76 adds beside it,
        # because "the whole category" was never the interesting half — WHY it went wide is.
        "widened": scope_used == "category",
        "scope": scope_used,
        "policy": policy,
        "chosen_by": chosen_by,
        "reason": reason,
        "cards": total,
        "hinted": hinted,
        "unhinted": unhinted,
    }
    return scope, asked


def do_pipeline_scope(name: str, payload: dict) -> dict:
    """`GET /pipeline/runs/<name>/scope` — what a fetch would ask TCGplayer for, and why.

    FREE, AND IT PRESSES NOTHING. `POST .../export` is what fetches; this answers the
    question that press used to answer only in hindsight — the receipt named the scope AFTER
    the file was on disk, so the one moment an operator could have corrected a wrong scope
    was the one moment they could not see it. D76 makes it a lever, and a lever needs its
    current position drawn.

    IT REFUSES ALMOST NOTHING, WHICH IS THE OPPOSITE POSTURE FROM THE FETCH. A mixed-game run
    is a refusal at `POST` (`game_required`, one category per request) and is simply a LIST
    here, because a screen that must ask which game cannot draw the picker if the route that
    would tell it the games refuses to answer without one.

    AND IT DEGRADES THE WAY `GET /tcg/sets` DOES, for the same reason one step further along:
    resolving a hint to a set id needs the portal, and no cookie, no network or a portal
    outage must not blank a panel whose other half — the counts, the game's rule, the reason
    it would widen — is local and knowable. `asked` is null with `reason` naming the refusal
    code; every count above it still draws.
    """
    directory = _open_run(name)
    counts = _scope_counts(directory)
    catalogued = counts[1]

    games = [
        {
            "game": key,
            "display": str((game_registry.get(key) or {}).get("display") or key),
            "category_id": int(game_registry.get(key)["tcgplayer_category_id"]),
            "cards": int(held["cards"]),
            "hinted": int(held["hinted"]),
            "unhinted": int(held["cards"]) - int(held["hinted"]),
            "hints": sorted(held["hints"]),
            "policy": game_registry.export_scope(key),
        }
        for key, held in sorted(catalogued.items())
    ]

    asked: Optional[dict] = None
    reason: Optional[str] = None
    message: Optional[str] = None
    if games:
        try:
            _, asked = _scope_for_run(directory, payload, counts, list_timeout=tcg_export.LIST_TIMEOUT_S)
        except PipelineRefusal as caught:
            # THE REFUSAL IS DATA HERE, NOT A STATUS. `game_required` over a two-game run is
            # the screen's cue to draw a picker, and `set_ids_unknown` over a stale tick is
            # the cue to redraw the list — both are worth saying and neither is worth
            # withholding the counts for.
            reason, message = caught.code, str(caught)
        except tcg_export.FetchRefusal as caught:
            reason, message = caught.code, caught.message

    return {
        "run": directory.name,
        "games": games,
        "scopes": list(game_registry.EXPORT_SCOPES),
        "asked": asked,
        "reason": reason,
        "message": message,
        # WHAT THE PRESS WOULD WEIGH, DRAWN BEFORE IT (D65/D76). Null until this game has been
        # fetched at a covering scope once — an honest "not measured" rather than an estimate,
        # because the only thing that can size an export is an export.
        #
        # IT IS ANSWERABLE ONLY BECAUSE THE EXPORTS ARE PER-GAME NOW. Per-run copies gave every
        # drawer its own unrelated sample and no one of them was the game's, so this figure had
        # nowhere to be read from and the widening was priced at nothing.
        "width": _width_note(str(asked["game"]), asked) if asked else None,
        # AND THE FILE THAT WOULD ANSWER WITHOUT A REQUEST, if there is one. A preview that
        # showed the scope but not whether pressing would even open a socket leaves the
        # operator re-fetching bytes the machine holds, which is the measured defect.
        "reusable": _reuse_note(asked),
    }


def _exports_dir(game: str) -> Path:
    """`inventory/.exports/<game>/`, made on demand.

    THE GAME IS VALIDATED BY ITS REGISTRY MEMBERSHIP AND NEVER BY ITS SHAPE. Every caller
    reaches here through `_scope_for_run`, which answers a key out of `pipeline/games.py`,
    so the segment cannot be built from a request — the same rule `_open_run` follows one
    directory over, and the reason a name is never joined onto a path in this module.
    """
    if game not in set(game_registry.keys()):  # noqa: SIM118 — pipeline.games MODULE
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "unknown_game",
            f"{game!r} is not a registered game, so it has no export directory.",
        )
    return files.inventory_dir() / EXPORTS_DIR / game


def _note_path(export: Path) -> Path:
    """Where an export's own scope note lives: the file's name plus `.scope.json`.

    THE FILE CANNOT SAY WHAT IT WAS ASKED FOR, WHICH IS D65's WHOLE ARGUMENT. Completeness
    is not readable off an export — three filters narrow it and one leaves no trace — so a
    reuse that inferred the scope from the contents would be exactly the inference D65 exists
    to replace. The note records what was ASKED, beside the file that answered.
    """
    return export.with_name(export.name + ".scope.json")


def _read_note(export: Path) -> Optional[dict]:
    """One export's scope note, or None for a file that has none or whose note is unreadable.

    NONE IS "CANNOT BE REUSED", NEVER "REUSE IT ANYWAY". A file with no note is an export
    this build did not fetch — an operator's own drop, or one written before this landed —
    and the safe answer for an unknown scope is to fetch rather than to guess that it covers.
    """
    try:
        note = json.loads(_note_path(export).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return note if isinstance(note, dict) else None


def _write_note(export: Path, asked: dict, size: int) -> None:
    """Record what this file was asked for, beside it. Never fatal.

    A NOTE THAT FAILS TO WRITE COSTS A REUSE AND NOTHING ELSE, which is why it is not allowed
    to take a good fetch down with it: the export is on disk and joinable, and the next press
    simply opens a socket it could have skipped.
    """
    with contextlib.suppress(OSError):
        _note_path(export).write_text(
            json.dumps(
                {
                    "game": asked["game"],
                    "category_id": int(asked["category_id"]),
                    "set_ids": [int(i) for i in asked["set_ids"]],
                    "scope": asked["scope"],
                    "widened": bool(asked["widened"]),
                    "bytes": int(size),
                    "at": master.now(),
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )


def _covers(note: dict, scope: "tcg_export.Scope") -> bool:
    """Does the file this note describes answer for `scope`?

    ONE DIRECTION ONLY, AND THE ASYMMETRY IS THE POINT. A file fetched for the whole category
    covers every set in it; a file fetched for {A} does NOT cover {A, B}, and the missing set
    would queue as `no_catalog_row` for every card in it — the defect D76 is named for,
    arriving by a different door. So a wider file serves a narrower need and never the
    reverse, and `set_ids` empty means "all of them" exactly as `Scope` encodes it.
    """
    if int(note.get("category_id") or 0) != int(scope.category_id):
        return False
    held = {int(i) for i in (note.get("set_ids") or [])}
    if not held:
        return True
    return bool(scope.set_ids) and {int(i) for i in scope.set_ids} <= held


def _held_exports(game: str) -> List[Path]:
    """Every export this game holds, newest reading first.

    ORDERED BY MTIME BECAUSE THE MTIME IS THE READING'S OWN TIME (`cli/runs.py`
    `describe_source`), not by the stamp in the name: a dedupe hit touches the file, so the
    name says when the bytes were first seen and the mtime says when they were last observed,
    and the fresher OBSERVATION is the one a reuse is entitled to.
    """
    directory = _exports_dir(game)
    if not directory.is_dir():
        return []
    return sorted(
        (p for p in directory.glob(f"{FETCHED_PREFIX}*.csv") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )


def game_exports(game: str) -> List[Path]:
    """Every export on this Mac that carries this game's product line, newest reading first: the
    held ones and the ones a run recorded. The export belongs to the game, not to the run (D166),
    so a lookup reads these whichever run a card came from."""
    category = game_registry.get(game).get("tcgplayer_category_id")
    shared = [
        other for other in game_registry.keys()  # noqa: SIM118 — pipeline.games MODULE
        if category is not None and game_registry.get(other).get("tcgplayer_category_id") == category
    ] or [game]
    found = [path for other in shared for path in _held_exports(other)]
    for manifest in files.runs_dir().glob("*/manifest.json"):
        try:
            # THE FILE THAT HOLDS IT NOW: a recorded path goes stale when the store moves.
            recorded = run_files.open_run(manifest.parent).export_files.get(game)
        except (KeyError, TypeError, ValueError, OSError, run_files.RunError):
            continue
        if recorded and recorded.is_file():
            found.append(recorded)
    return sorted(dict.fromkeys(found), key=lambda p: p.stat().st_mtime, reverse=True)


def _reusable(game: str, scope: "tcg_export.Scope") -> Optional[Tuple[Path, float]]:
    """The export that answers this scope without a request, with its age in seconds: one
    downloaded on today's US Central day (D166, `store/clock.before_today`).

    THIS IS THE HALF THAT SAVES THE REQUEST, and it is the only part of this route whose
    saving an outcome assertion cannot see: a reuse and a fetch produce the same file, the
    same receipt figures and the same join. `harness/tests/t7/pipeline_fetch.py` counts the
    stub's requests for exactly that reason.
    """
    for path in _held_exports(game):
        note = _read_note(path)
        if note is None or not _covers(note, scope):
            continue
        try:
            taken = path.stat().st_mtime
        except OSError:
            continue
        if not clock.before_today(datetime.fromtimestamp(taken, timezone.utc)):
            return path, max(0.0, time.time() - taken)
    return None


def _keep_export(store_dir: Path, body: bytes) -> Tuple[Path, bool, float]:
    """Keep these bytes in the game's own directory, or answer with the copy already there.

    THE NAME CARRIES A DIGEST, AND A ONE-SECOND STAMP ALONE WAS A DATA-LOSS BUG. T7 found it:
    two fetches inside the same second composed the same filename, so the second one OVERWROTE
    the first — and the first is what a run was joined against. A file silently replaced by
    the very thing being checked against it passes every check by comparing itself to itself.
    T7's same-second case is the record of that.

    THE SEARCH IS THE GAME'S WHOLE DIRECTORY, WHICH IS THE CHANGE. It used to be the RUN's own
    directory, so bytes already on disk one directory over were invisible: measured on the
    owner's store 2026-09-12, 19 exports holding 13 distinct files, 9.0 MB in 6 redundant
    copies — and 5 of those 6 were CROSS-RUN and outside anything a per-run glob can reach.
    Five byte-identical 1,733,052 B copies landed in eighteen seconds across five run
    directories, each one a fetch that reported success and wrote a file that already existed.

    THE DIGEST IS COMPUTED FIRST AND THE BYTES ARE COMPARED IN FULL — 32 bits of digest is a
    name, not a proof. A hit IS the file: an identical re-fetch is a fresh observation of the
    same reading, so its mtime is touched, because the export's observation time is read off
    that mtime. A miss gets a stamped name of its own and can never clobber a predecessor.

    THE STAMP GOES ON THE MISS AND THE AGE COMES BACK ZERO EITHER WAY, because both arms here
    OBSERVED these bytes just now; `_reusable` is the arm that did not, and it reports a real
    age. Two presses racing one game outside a match (`_one_download`) can still each write a stamped
    name for the same digest — bounded and benign, since the byte compare means neither is wrong.
    """
    digest = hashlib.sha256(body).hexdigest()[:8]
    held = [
        path
        for path in sorted(store_dir.glob(f"{FETCHED_PREFIX}*-{digest}.csv"))
        if path.read_bytes() == body
    ]
    # WHETHER THIS REQUEST CREATED IT DECIDES WHETHER A REFUSAL MAY DELETE IT, AND THE STAKES
    # WENT UP WITH THE MOVE. "A refusal tears down what it built" is the rule, and the emphasis
    # is on BUILT: this file is now SHARED, so unlinking one another run's manifest names would
    # destroy a recorded export over a refusal that fired on something else. `fresh` is false
    # for every hit by construction — bytes nothing on disk carries cannot be in a manifest —
    # so the rule holds without the refusal having to know who else is reading.
    if held:
        target = held[0]
        os.utime(target, None)
        return target, False, 0.0
    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    target = store_dir / f"{FETCHED_PREFIX}{stamp}-{digest}.csv"
    target.write_bytes(body)
    return target, True, 0.0


def _width_note(game: str, asked: Optional[dict]) -> Optional[dict]:
    """What a fetch at this scope is known to weigh, against the cap — or None if unmeasured.

    PRESS-NOTHING, AND IT IS READ OFF FILES THIS CHECKOUT ALREADY HOLDS. The store-wide
    export directory is what makes this answerable at all: per-run copies gave every drawer
    its own unrelated sample, and no one of them was the game's.

    WHY IT EXISTS (D65/D76). The fetch refuses past `tcg_export.MAX_BYTES`, and a widening to
    the whole category is the widest scope there is: the whole Pokemon category measured
    32,629,598 B against 238,482 B for one set (D166). So the widening is not a detail of how
    the request is spelt: it is a 137x change in what comes back.
    `GET /pipeline/runs/<name>/scope` draws this BEFORE the press, which is the whole reason
    that route is a preview.
    """
    if not asked:
        return None
    try:
        held = _held_exports(game)
    except PipelineRefusal:
        return None
    scope = tcg_export.Scope(
        category_id=int(asked["category_id"]),
        set_ids=tuple(int(i) for i in asked["set_ids"]),
    )
    for path in held:
        note = _read_note(path)
        if note is None or not _covers(note, scope):
            continue
        size = int(note.get("bytes") or 0)
        if size <= 0:
            continue
        return {
            "bytes": size,
            "max_bytes": int(tcg_export.MAX_BYTES),
            "headroom": int(tcg_export.MAX_BYTES) - size,
            "of_max": round(size / float(tcg_export.MAX_BYTES), 4),
            "near_cap": size >= EXPORT_NEAR_CAP * tcg_export.MAX_BYTES,
            "measured": note.get("at"),
            "from": path.name,
            # WHETHER THIS FIGURE IS THE WIDE ONE. A narrow reading beside a `widened: true`
            # scope is a measurement of a DIFFERENT request, and saying so is the difference
            # between a preview and a reassurance.
            "widened": bool(note.get("widened")),
        }
    return None


def _reuse_note(asked: Optional[dict]) -> Optional[dict]:
    """The file a press would answer from without a request, or None. PRESSES NOTHING."""
    if not asked:
        return None
    scope = tcg_export.Scope(
        category_id=int(asked["category_id"]),
        set_ids=tuple(int(i) for i in asked["set_ids"]),
    )
    try:
        held = _reusable(str(asked["game"]), scope)
    except PipelineRefusal:
        return None
    if held is None:
        return None
    path, age = held
    return {"file": path.name, "age_s": int(age)}


def _unhinted_said(
    total: int,
    hinted: int,
    unresolved: Sequence[str],
    reason: Optional[str],
    display: str,
) -> str:
    """Which cards under-specified the scope, in the shape the refusal above needs.

    FOUR REASONS WIDEN AND THEY ARE NOT ONE SENTENCE. "No card carries a hint" and "3 of 200
    do not" are different instructions — the first says start hinting, the second says find
    the gap — and an unresolvable hint is a THIRD thing, where the operator did the work and
    the string missed. Saying "some cards carry no set hint" over a box whose every card is
    hinted and whose hint is a typo sends somebody to look for cards that are all there.
    """
    unhinted = total - hinted
    if reason == "unresolved_hints":
        named = ", ".join(f"`{h}`" for h in unresolved)
        return (
            f"{named} names no {display} set TCGplayer knows, so the {total} cards carrying "
            f"it cannot be narrowed to one"
        )
    if reason == "no_hints_resolved":
        return f"none of this run's hints resolved to a set, so all {total} cards widen it"
    if reason == "no_hints":
        return f"none of its {total} cards carries one"
    return f"{unhinted} of its {total} do not"


def _widening_said(game: str, display: str) -> str:
    """What the widening this refusal prevented would have weighed, or silence.

    THE FIGURE COMES OFF THE REGISTRY AND NOT OFF A HELD FILE, WHICH IS THE WHOLE REASON
    `export_category_bytes` IS A FIELD. `_width_note` can only answer from an export this
    checkout has already fetched at a covering scope — and this refusal exists to stop that
    fetch, so on any machine that has obeyed it there is no such file and the figure would be
    null exactly when it is needed. A refusal whose number is missing in the common case is a
    refusal nobody can weigh.

    AND IT SAYS NOTHING RATHER THAN GUESSING. A game marked `export_needs_hint` without a
    measurement cannot exist — the audit row refuses it — but this is the sentence that would
    have to be honest if it did.
    """
    measured = game_registry.export_category_bytes(game)
    if measured is None:
        return (
            f"Without one the export asks TCGplayer for the whole {display} category, which "
            f"this game is marked as unable to afford."
        )
    cap = int(tcg_export.MAX_BYTES)
    return (
        f"Without one the export asks for the whole {display} category — about "
        f"{measured / 1_000_000:.1f} MB, {measured / float(cap) * 100:.0f}% of the "
        f"{cap // (1024 * 1024)} MB this download is refused past."
    )


def _too_large_sentence(asked: Optional[dict]) -> str:
    """What to add to `tcg_export_too_large` when the scope is what made it large (D65/D76).

    THE TRANSPORT'S OWN SENTENCE HANDS THE OPERATOR NOTHING: it names a limit. The actionable
    half is never "the file was big": it is that the scope went wide, and why, and that hinting
    the cards or naming the sets is what narrows it.

    A game's own list (`do_game_export`) is whole on purpose and no narrower one serves it, so it
    gets no advice.
    """
    if not asked or not asked.get("widened") or asked.get("reason") == "whole_game":
        return ""
    unhinted = int(asked.get("unhinted") or 0)
    cards = int(asked.get("cards") or 0)
    why = {
        "no_hints": f"none of this run's {cards} {asked['game']} cards carries a set hint",
        "partial_hints": (
            f"{unhinted} of this run's {cards} {asked['game']} cards carry no set hint, so "
            f"the hints describe part of it and cutting the export to them would queue every "
            f"other card as no_catalog_row (D76)"
        ),
        "unresolved_hints": "this run's set hints match no set TCGplayer knows",
        "no_hints_resolved": "this run's set hints resolved to no set",
        "game_policy": f"{asked['game']}'s export_scope is `category` in pipeline/games.py",
        "operator_asked": "the scope was asked for as `category`",
    }.get(str(asked.get("reason") or ""), "the scope widened to the whole category")
    return (
        f" THE SCOPE IS WHY: this asked TCGplayer for the whole {asked['game']} category "
        f"because {why}. Hint the cards, or name the sets on #/runs — "
        f"GET /pipeline/runs/<name>/scope draws what would be asked for and presses nothing."
    )


def _covering_export(scope: "tcg_export.Scope", asked: dict, *, refresh: bool = False) -> Tuple[Path, float, bool, bool]:
    """The game's file that answers `scope`, as `(path, age in seconds, fresh, reused)`: today's
    covering one, or one fetched now and kept in the game's own directory. `fresh` says this press
    wrote the file, so a refusal may delete it."""
    game = str(asked["game"])
    store_dir = _exports_dir(game)
    store_dir.mkdir(parents=True, exist_ok=True)

    # ------------------------------------------------ THE REQUEST THAT IS NOT SENT
    #
    # A PRESS WHOSE GAME ALREADY HOLDS A COVERING, RECENT EXPORT OPENS NO SOCKET. This is the
    # saving, and it is the one thing here that no assertion over the OUTPUT can see: a reuse
    # and a fetch answer with the same file, the same figures and the same join.
    # The measurement it is built for is on the owner's store — seven presses over nine
    # minutes re-joining one store, five of them eighteen seconds apart, every one of them
    # asking TCGplayer for bytes the machine already had.
    #
    # `refresh: true` FORCES THE SOCKET OPEN, and the receipt says `reused` with the file's
    # age either way. An operator who means to take a new reading must be able to, and one
    # who did not mean to must be able to see that they did not.
    held = None if refresh else _reusable(game, scope)
    if held is not None:
        # THE MTIME IS NOT TOUCHED HERE, AND THAT IS THE DIFFERENCE BETWEEN THIS ARM AND THE
        # DEDUPE ARM OF `_keep_export`. `describe_source` reads an export's OBSERVATION TIME off
        # its mtime, and `Listing.live_reading` weighs that against the store's own stamps. A
        # re-fetch of identical bytes really is a fresh observation and is touched; a reuse
        # observed nothing, and touching it would date a reading that was never taken —
        # letting a stale export outrank a newer sale.
        return held[0], held[1], False, True
    try:
        body = tcg_export.fetch(scope)
    except tcg_export.FetchRefusal as caught:
        # A BAD GATEWAY AND NOT A 500. The failure is at TCGplayer or in the credential
        # this machine holds for it, and every one of these carries a sentence saying
        # which — plus, for the one refusal a SCOPE can cause, what made it wide.
        message = caught.message
        if caught.code == "tcg_export_too_large":
            message += _too_large_sentence(asked)
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY, caught.code, message
        ) from None
    target, fresh, age = _keep_export(store_dir, body)
    return target, age, fresh, False


#: The lock in a game's export directory that `_one_download` holds.
FETCH_LOCK = "fetch.lock"


@contextlib.contextmanager
def _one_download(game: Optional[str]):
    """ONE DOWNLOAD OF A GAME'S LIST AT A TIME, ACROSS PROCESSES. A match holds it around the reuse test, the
    fetch and the scope note (`do_pipeline_export`), so two runs matched at once ask TCGplayer once: the second
    waits and reuses the first file. A fetch that fails releases it, and the next asker downloads for itself. So
    does one whose wait outlasts any download, which costs a second download and refuses nothing. No game, no lock."""
    with contextlib.ExitStack() as held:
        if game is not None:
            with contextlib.suppress(files.LockTimeout):
                held.enter_context(files.exclusive(_exports_dir(game), timeout=2 * tcg_export.TIMEOUT_S, name=FETCH_LOCK))
        yield


def _export_refuser(target: Path, fresh: bool) -> Callable[..., PipelineRefusal]:
    """A refusal over a fetched file, which first deletes the file where this press wrote it."""

    def refuse(status, code, message):
        if fresh:
            target.unlink(missing_ok=True)
            _note_path(target).unlink(missing_ok=True)
        return PipelineRefusal(status, code, message)

    return refuse


def _not_csv(refuse, caught: Exception) -> PipelineRefusal:
    """The refusal for a fetched file that does not parse."""
    return refuse(
        HTTPStatus.BAD_GATEWAY,
        "tcg_not_csv",
        f"What TCGplayer sent does not parse as an export: {caught}. Nothing was kept.",
    )


def _keep_reading(target: Path, asked: dict, export: "tcgcsv.Export") -> None:
    """What a freshly fetched file owes once every refusal is past: its scope note and the SKU table.

    THE NOTE IS WRITTEN LAST, AFTER EVERY REFUSAL A ROUTE CAN RAISE. It is what makes the
    file reusable without a request, so writing it before the file has been ruled on would
    let the NEXT press answer out of an export this one was about to tear down."""
    _write_note(target, asked, target.stat().st_size)
    # identity-follows-sku.md §3.2, fill point 1: "A fetched Filtered Export (D65,
    # D166), in server/pipeline_routes._keep_export, in the same press that keeps the
    # file." A caller comes here only where `_keep_export` answered `fresh` — bytes nothing
    # on disk carried before this press — so a REUSE folds in nothing, on the spec's own
    # reasoning: "the file is already in", meaning its rows were folded the press that first
    # wrote it. `export` is already parsed by the caller, so this never re-reads the file.
    # `at` is the file's OWN stamp, off its name — never the moment of this press — matching
    # `pipeline/skus.py`'s own rule (D166: "a reuse never touches the reading's time") so a
    # later `skus adopt` walking this same file computes the identical `at`.
    stamp = sku_fill.stamp_of(target.name)
    if stamp is not None:
        with Store().write() as writable:
            sku_fill.apply_rows(
                export.rows, at=stamp, source=target.name,
                skus=writable.skus, events=writable.inventory.events,
            )


def do_game_export(game: str) -> dict:
    """`POST /pipeline/games/<game>/export` — fetch one game's whole price list, with no run.

    A CARD WITH A FREE ANSWER WAITS ON ITS GAME'S WHOLE LIST (`cli/cmd_match.py` `_export_for`),
    and `do_pipeline_export` needs a run. A game's first cards have none, and a run over them has
    nothing to send, so none can be started. The free reader files the waiting cards by itself
    once the file lands. FREE."""
    category = (
        game_registry.get(game).get("tcgplayer_category_id")
        if game in set(game_registry.keys())  # noqa: SIM118 — pipeline.games MODULE
        else None
    )
    if category is None:
        raise PipelineRefusal(
            HTTPStatus.BAD_REQUEST,
            "export_no_category",
            f"{game!r} has no TCGplayer category id, so there is nothing to ask for.",
        )
    scope = tcg_export.Scope(category_id=int(category))
    asked = {"game": game, "category_id": int(category), "set_ids": [], "scope": "category", "widened": True, "reason": "whole_game"}
    target, age, fresh, reused = _covering_export(scope, asked)
    refuse = _export_refuser(target, fresh)
    try:
        export = tcgcsv.read_export(target)
        claimed = run_resolve.games_claimed(export)
    except Exception as caught:  # noqa: BLE001 — a file we cannot parse is the refusal
        raise _not_csv(refuse, caught) from None
    if game not in claimed:
        lines = ", ".join(tcgcsv.product_lines(export)) or "no product line at all"
        raise refuse(
            HTTPStatus.CONFLICT,
            "export_wrong_game",
            f"Asked TCGplayer for category {category} ({game}) and the file that came back "
            f"carries {lines}. Nothing was kept.",
        )
    if fresh:
        _keep_reading(target, asked, export)
    return {"ok": True, "game": game, "file": target.name, "rows": len(export.rows), "reused": reused, "age_s": int(age)}


def do_pipeline_export(name: str, payload: dict) -> dict:
    """`POST /pipeline/runs/<name>/export` — fetch this run's export from TCGplayer.

    FREE, AND IT IS NOT THE ROUTE THAT SPENDS. The Filtered Export is a download of the
    operator's own Pricing tab; nothing here starts a child and nothing here can put a number
    on an invoice. What it DOES do that no other route in this server has ever done is read a
    secret and open a socket, which is why the call lives in `server/tcg_export.py` behind one
    function and why `capture_server.py`'s file-boundary sentence is rewritten rather than
    qualified.

    THE ORDER IS FETCH, THEN RULE, THEN KEEP. `cli/resolve.py:exports_for` is what decides
    whether a file may be joined — it is run here, over the fetched file plus whichever of the
    run's recorded exports it does not replace, BEFORE anything is joined, which is that
    function's own stated contract. So the check is the real rule rather than a second
    approximation of it, and a fetched file that would refuse at join time refuses here where
    the fault is attributable to the fetch. The receipt then reports the last export this run
    was joined against beside this one, per game, and refuses nothing on that comparison —
    D65 names the scope, so what the file is checked for is what was asked, and a run's first
    fetch has nothing earlier to be compared with by construction (D65).

    A REFUSAL TEARS DOWN WHAT IT BUILT. The bytes are written first because
    `exports_for` reads files rather than buffers, and every refusal path unlinks them again —
    the rule D180 states for a cart's scope directories, for the same reason: a run directory
    accumulating one dead export per mis-timed press is a run that stops explaining itself.
    """
    directory = _open_run(name)

    # THE SCOPE IS DECIDED IN ITS OWN TRY, AHEAD OF THE FETCH, so that a refusal raised by the
    # FETCH can be told apart from one raised while deciding what to ask for — and so
    # `_too_large_sentence` below has an `asked` to read. These two shared a `try` and a
    # handler, which left `asked` unbound on exactly the path that most needs it.
    try:
        scope, asked = _scope_for_run(directory, payload)
    except tcg_export.FetchRefusal as caught:
        raise PipelineRefusal(
            HTTPStatus.BAD_GATEWAY, caught.code, caught.message
        ) from None

    game = str(asked["game"])
    target, age, fresh, reused = _covering_export(scope, asked, refresh=bool(payload.get("refresh")))
    store_dir = target.parent
    refuse = _export_refuser(target, fresh)

    try:
        fetched_export = tcgcsv.read_export(target)
        claimed = run_resolve.games_claimed(fetched_export)
    except Exception as caught:  # noqa: BLE001 — a file we cannot parse is the refusal
        raise _not_csv(refuse, caught) from None

    # THE MANIFEST IS READ AFTER THE FETCH, NOT BEFORE IT. The download can take a minute, and
    # what it is about to be compared against is whatever this run was last joined with — so
    # reading the baseline first would compare against a manifest that a join finishing in
    # that window has already replaced. `cli/runs.py` makes a run an immutable input and its
    # MANIFEST is the one part that moves, which is exactly why it is read as late as it can
    # be used.
    run = run_files.open_run(directory)

    # The run's recorded exports for every OTHER game, so a mixed-game run can refresh one
    # game's file without being told it has lost the other. A baseline for a game this file
    # also claims is deliberately NOT passed on: `exports_for` refuses two files claiming one
    # game, and refusing the replacement of a file by its own successor would be that rule
    # firing on the one case it is not about.
    baselines = {
        game: path
        for game, path in run.export_files.items()
        if game not in claimed and Path(path).is_file()
    }
    plan = None
    try:
        plan = run_resolve.exports_for(run, [str(target)] + [str(p) for p in baselines.values()])
    except run_files.RunError as caught:
        # `partial` IS THE PRICE REFRESH FETCHING ONE GAME OF A RUN THAT HOLDS SEVERAL: the other game's
        # file is not here yet, so coverage cannot hold. The join that follows is given every file
        # and makes the same check, so nothing is joined against a short set.
        if payload.get("partial") is not True:
            raise refuse(
                HTTPStatus.CONFLICT,
                "export_refused",
                f"{caught}",
            ) from None

    # A PARTIAL FETCH STILL ANSWERS FOR THE ASKED GAME ONLY IF THE FILE'S OWN PRODUCT LINE SAYS IT IS THAT GAME.
    # A RUN WHOSE EVERY CARD GOES TO REVIEW FOR A CHANGED GAME NEEDS NO CATALOG, so the plan names none: the
    # file then answers for the game it was asked for.
    answers_for = (
        ([asked["game"]] if asked["game"] in claimed else [])
        if plan is None or not plan.by_game
        else [game for game in plan.by_game if plan.by_game[game] == target]
    )
    if not answers_for:
        # NOT THE PRICING TAB. Since D65 `_scope_for_run` names `CategoryId` from the run's
        # own game, so the portal's saved filter is not consulted and cannot be what is
        # wrong. What is left is a wrong `tcgplayer_category_id` in `pipeline/games.py`,
        # `BANCHI_TCG_EXPORT_URL` pointing at the old unscoped endpoint, or TCGplayer
        # renumbering a category — and the sentence names all three, with the product lines
        # the file actually carries, because `claimed` is empty whenever none is registered.
        lines = ", ".join(tcgcsv.product_lines(fetched_export)) or "no product line at all"
        raise refuse(
            HTTPStatus.CONFLICT,
            "export_wrong_game",
            f"Asked TCGplayer for category {asked['category_id']} ({asked['game']}) and the "
            f"file that came back carries {lines}; this run holds no card of a game that "
            f"claims it. The category is `tcgplayer_category_id` for {asked['game']} in "
            f"pipeline/games.py and the request went to {tcg_export.endpoint()} — one of "
            f"those is wrong, or TCGplayer renumbered. Nothing was kept.",
        )

    # ---------------------------------------------- THE POSITIVE CHECK (D65)
    #
    # ASKED-FOR RATHER THAN INFERRED, WHICH IS THE WHOLE POINT OF SCOPING THE REQUEST. The
    # scope was NAMED by this process — the category, the sets, all printings, every
    # condition — so the file can be checked for what was asked rather than read for what
    # somebody else's filter might have left out: the question is "did I get what I asked
    # for", which the file can answer.
    #
    # It refuses rather than warns because a set that was asked for and did not arrive means
    # the cards in it will queue as `no_catalog_row` — a whole box's worth, silently, from a
    # fetch that reported success.
    if asked["sets"]:
        arrived = {str(row.get(tcgcsv.SET_COLUMN) or "") for row in fetched_export.rows}
        absent = [name for name in asked["sets"] if name not in arrived]
        if absent:
            raise refuse(
                HTTPStatus.CONFLICT,
                "export_scope_incomplete",
                f"This export was asked for {', '.join(asked['sets'])} and came back without "
                f"{', '.join(absent)}. Every card of a missing set would queue as "
                f"no_catalog_row. Nothing was kept.",
            )

    # ------------------------------------ WHAT THE LAST JOIN USED, BESIDE WHAT ARRIVED
    #
    # INFORMATION, AND NEVER A REFUSAL. D65 names the scope, so the check above is the
    # whole guard, and a run's FIRST fetch has nothing to compare with by construction: a
    # narrower-file refusal would cost every run an acknowledgement. The figures stay on the
    # receipt so that a narrower file is visible to the operator who asked for it. Read off
    # `run.exports_by_game` directly: `baselines` above deliberately EXCLUDES the games this
    # file claims. A previous file that no longer parses is OMITTED rather than raised — a
    # 500 is the one answer this route may not give, and that file's state is not this
    # fetch's fault.
    previous: Dict[str, dict] = {}
    for game in answers_for:
        prev = run.export_files.get(game)
        if prev is None or not Path(prev).is_file():
            continue
        try:
            was = _export_report(Path(prev), [game])
        except Exception:  # noqa: BLE001 — omit the game rather than fail the fetch
            continue
        previous[game] = {"file": was["file"], "rows": was["rows"], "skus": was["skus"]}

    if fresh:
        _keep_reading(target, asked, fetched_export)

    report = _export_report(target, answers_for)
    report.update(
        {
            "ok": True,
            "run": directory.name,
            # ALWAYS PRESENT, POSSIBLY EMPTY: a run with no earlier export reports none,
            # which is a fact about the run and not a fault in the fetch.
            "previous": previous,
            "source": tcg_export.endpoint(),
            # WHAT WAS ASKED FOR, beside what arrived. A receipt that showed only the result
            # cannot be read for whether the scope was right — and the scope is the operator's
            # own capture claims, so it is the half they can correct.
            "asked": asked,
            # WHETHER A SOCKET WAS OPENED, AND THIS IS THE ONE FIGURE THE REST OF THE RECEIPT
            # CANNOT IMPLY. A reuse and a fetch produce the same file, the same rows, the same
            # SKUs and the same join; the only difference is the work done to get there, so it
            # is said rather than left to be inferred. `age_s` is how old the reading is —
            # zero for anything observed by this press.
            "reused": reused,
            "age_s": int(age),
            "kept": True,
            # WHERE THE FILE IS, WHICH IS NO LONGER INSIDE THE RUN (D166). A
            # client that built a download path out of the run's name would break silently;
            # this says the directory the game's exports live in.
            "store": str(store_dir),
            # WHAT THIS SCOPE WEIGHS AGAINST THE CAP (D65/D76). Measured, not estimated — it
            # is the file that just landed.
            "width": _width_note(game, asked),
        }
    )
    return report


MATCH_RECORD = "match.json"
MATCH_LOCK = "match.lock"


def _read_match(directory: Path) -> Optional[dict]:
    target = directory / MATCH_RECORD
    if not target.is_file():
        return None
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except ValueError:
        return None


def _later_save(problem: dict, stopped_at: Optional[float]) -> dict:
    """`problem`, with `signed_in_at` where it is a sign-in refusal and the sign-in was saved after `stopped_at`, so a
    screen knows of that save after a reload, on another device or where `./banchi session` made it. A save that a
    sign-in set outside the app shadows is not in use, so it is not named."""
    if problem.get("code") not in tcg_session.SIGN_IN_CODES or stopped_at is None:
        return problem
    saved_at = tcg_session.saved_at()
    if saved_at is None or saved_at <= stopped_at or envfile.is_shadowed(portal_http.COOKIE_ENV):
        return problem
    return {**problem, "signed_in_at": saved_at}


def _match_problem(directory: Path) -> Optional[dict]:
    """What stopped the run's last match, with a later save named (`_later_save`): a screen then asks the match again."""
    record = _read_match(directory) or {}
    problem = record.get("problem")
    if not problem:
        return problem
    stopped_at = clock.parse(record.get("at"))
    return _later_save(problem, None if stopped_at is None else stopped_at.timestamp())


def _write_match(directory: Path, record: dict) -> None:
    (directory / MATCH_RECORD).write_text(
        json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def _union_payload(scopes: Set[Tuple[int, ...]]) -> dict:
    """The one export request that covers each of these set scopes (`_scope_for_run`'s `set_ids`,
    empty for the whole category): equal scopes ask as their owner would, a whole category asks the
    category, and else the union of the set ids."""
    if len(scopes) == 1:
        return {}
    if () in scopes:
        return {"scope": "category"}
    return {"set_ids": sorted({i for ids in scopes for i in ids})}


def _match_exports(name: str, directory: Path) -> List[str]:
    """Fetch the files a match of this run joins against: one export per product line, each covering
    the sets of every game of that line. A download that fails raises with its own code, so nothing
    is joined against a part of the run."""
    counts = _scope_counts(directory)
    lines: Dict[int, List[str]] = {}
    for game in sorted(counts[1]):
        lines.setdefault(int(game_registry.get(game)["tcgplayer_category_id"]), []).append(game)
    if len(counts[1]) <= 1:  # one game, or none to ask for: the fetch decides, and refuses, itself
        with _one_download(next(iter(counts[1]), None)):
            return [do_pipeline_export(name, {})["file"]]
    found: List[str] = []
    for games in lines.values():
        try:
            scopes = {tuple(_scope_for_run(directory, {"game": game}, counts)[0].set_ids) for game in games}
        except tcg_export.FetchRefusal as caught:  # the set list did not come
            raise PipelineRefusal(HTTPStatus.BAD_GATEWAY, caught.code, caught.message) from None
        # `partial`: this file cannot cover the other product line's cards, and the join below is
        # given every file and checks the coverage itself.
        many = {"partial": True} if len(lines) > 1 else {}
        with _one_download(games[0]):
            found.append(do_pipeline_export(name, {**_union_payload(scopes), "game": games[0], **many})["file"])
    return found


def do_run_match(name: str, payload: dict, *, open_read: bool = False) -> dict:
    """`POST /pipeline/runs/<name>/match` — match a run to TCGplayer once its reading is done.

    THE OWNER'S RULING (flow interview, Q4): matching runs BY ITSELF when the reading finishes,
    and a problem becomes the run's next step. The screen calls this the moment a run it is
    showing reaches the match step — and, for a reading that finished while the app was
    closed, on the next visit — so no job here runs unattended, exactly as Q3 rules for the
    live check. It is the press `#/runs` already had, "fetch the export, then join against
    it", with the default scope and nobody pressing it. A run with two games fetches one export per
    product line and joins once.

    A PROBLEM IS RECORDED, NOT RETRIED. The fetch or the join refusing is written beside the
    run (`match.json`) and read back by `_summary` as `match_problem`, so the run's next step
    is the problem with its one door — add the sets, sign in again — and an automatic call
    never asks TCGplayer again over a problem that stands. `retry: true` is the door's own
    press.

    ONE MATCH PER RUN AT A TIME, ACROSS PROCESSES. Two tabs that both see the reading finish, or a
    tab and the `identify` child that is still joining its own run, would otherwise both fetch and
    both join. The run's `flock` is taken BEFORE the phase is read, so a caller that loses the race
    to a join that then finishes reads `not_waiting` and not a second join; the one that finds the
    lock held is answered `running` and does nothing. A process that dies releases it.

    `open_read` is `cli/cmd_identify` matching what it saved of a read that is not finished, which is
    not a run waiting at the match step. No route passes it: the door's own press (`retry`) on such a
    run matches what is saved, where no child of this server runs it.
    """
    directory = _open_run(name)
    if payload.get("retry") and _live_pid(directory) is None:
        manifest = _manifest(directory)
        open_read = open_read or bool(manifest.get("read_open") and not manifest.get("collected"))
    with contextlib.ExitStack() as held:
        try:
            held.enter_context(files.exclusive(directory, timeout=0, name=MATCH_LOCK))
        except files.LockTimeout:  # held by another join; any other failure to lock is not "running"
            return {"ran": False, "reason": "running", "summary": _summary(directory)}
        return _match_locked(name, directory, payload, open_read)


def _match_locked(name: str, directory: Path, payload: dict, open_read: bool) -> dict:
    manifest = _manifest(directory)
    if not open_read and _phase(manifest, _live_pid(directory) is not None) != "join":
        return {"ran": False, "reason": "not_waiting", "summary": _summary(directory)}
    # An open read is never settled as nothing to join: a card of it is still out.
    if not open_read and settle_nothing_to_join(directory):  # no export to fetch for a run of empty slots, and no problem to record
        return {"ran": False, "reason": "nothing_to_join", "summary": _summary(directory)}
    standing = _read_match(directory) or {}
    if standing.get("problem") and not bool(payload.get("retry")):
        return {"ran": False, "reason": "problem_stands", "summary": _summary(directory)}
    at = clock.now_iso()
    try:
        found = _match_exports(name, directory)
    except PipelineRefusal as refusal:
        problem = {"code": refusal.code, "message": str(refusal), "step": "fetch"}
        _write_match(directory, {"at": at, "problem": problem})
        return {"ran": True, "ok": False, "problem": problem, "summary": _summary(directory)}
    fetched = found[0] if len(found) == 1 else found  # one file's name, or each product line's
    result = do_pipeline_step(name, "join", {"fetched": found})
    if not result["ok"] and result.get("exit_code", 1) < 0:
        # A SIGNAL ENDED THE JOIN: a restart stops the server's whole process group. It refused
        # nothing, so no problem stands and the next automatic call joins again.
        _write_match(directory, {"at": at, "problem": None, "fetched": fetched})
        return {
            "ran": True,
            "ok": False,
            "reason": "cut_off",
            "console": result["console"],
            "summary": _summary(directory),
        }
    if not result["ok"]:
        last = (result["console"].strip().splitlines() or [""])[-1]
        problem = {"code": "match_refused", "message": last, "step": "join"}
        _write_match(directory, {"at": at, "problem": problem, "fetched": fetched})
        return {
            "ran": True,
            "ok": False,
            "problem": problem,
            "console": result["console"],
            "summary": _summary(directory),
        }
    if result.get("sentence"):
        # THE JOIN RECORDED NOTHING: cards were added to the run while it ran. It refused nothing, so the run's
        # match record stays as it was and a later call joins again. The answer still says why it did not match.
        return {
            "ran": True,
            "ok": False,
            "reason": "not_recorded",
            "problem": {"code": "match_not_recorded", "message": result["sentence"], "step": "join"},
            "console": result["console"],
            "summary": _summary(directory),
        }
    _write_match(directory, {"at": at, "problem": None, "fetched": fetched})
    return {"ran": True, "ok": True, "console": result["console"], "summary": _summary(directory)}


def do_pressed_step(name: str, step: str, payload: dict) -> dict:
    """`POST /pipeline/runs/<name>/<join|emit|reconcile>` — `do_pipeline_step`, as a screen's press asks it.
    A join may name cards, and the answer says what the next send does with each (`_next_send_of`)."""
    answer = do_pipeline_step(name, step, payload)
    asked = payload.get("cards")
    if step == "join" and answer["ok"] and not answer["dry_run"] and isinstance(asked, list):
        answer.update(_next_send_of(name, [key for key in asked if isinstance(key, str)]))
    return answer


def _next_send_word(row: dict, answer: Optional["corpus.Answer"], ticked: bool) -> str:
    """What a send does with one worklist row's new copies: `matched` (it takes them), `kept_off`, `unpriced`,
    `unticked`, or `listed` where it has none to add. The same rule as the screen's counts (`app/src/standing.ts`
    `corpusAnswer`, `rowShare` and `sendCounts`): an answer on the `unknown` channel counts only on a row with no
    market price, only a typed price is a price (a blank answer is none), a tick prices a row the rule cannot but
    never one with no market price, and a new copy under Needs You waits for a typed price or a tick
    (`unticked`, where it has a price already)."""
    if answer is not None and answer.channel == "unknown" and row.get("bucket") != "no_market_data":
        answer = None
    if answer is not None and answer.is_hold:
        return "kept_off"
    if not row.get("add_to_quantity"):
        return "listed"
    if answer is not None and isinstance(answer.value, str):
        return "matched"
    if row.get("bucket") == "no_market_data":
        return "unpriced"
    ruleless = row.get("bucket") == "listable" and row.get("rule_price") is None
    needs_you = (row.get("group") or "needs_you") == "needs_you"
    if ticked:
        return "matched"
    if ruleless:
        return "unpriced"
    return "unticked" if needs_you else "matched"


def _next_send_of(name: str, keys: List[str]) -> Dict[str, List[str]]:
    """Which of these cards, just joined in run `name`, the next send takes (`matched`), which have a product
    it leaves (`kept_off`, `unpriced`, `unticked`), which have one that nothing more is known of (`listed`), and which have
    one whose read does not match it (`held`): a send leaves that one out and only then asks about it in Review.
    A card in none of them waits in Review now. It reads the worklist the screen's counts are drawn from."""
    said: Dict[str, List[str]] = {"matched": [], "kept_off": [], "unpriced": [], "unticked": [], "listed": [], "held": []}
    snapshot = Store().read()
    rows: Dict[str, dict] = {}
    ticked: Set[str] = set()
    answers: Dict[str, "corpus.Answer"] = {}
    try:
        work = do_pipeline_worklist([name])
        answers = corpus.Corpus.read().answers
        rows = {str(row.get("sku")): row for row in work["skus"]}
        ticked = {one["sku"] for one in work["live"] if one.get("ticked") is True}
    except Exception as exc:  # noqa: BLE001 — the join is done; what cannot be known is not said
        files.log_cause("next send", exc)
    closed = snapshot.review.closed_reader()
    for key in keys:
        card = snapshot.inventory.cards.get(key)
        if card is None or not card.sku:
            continue
        row = rows.get(card.sku)
        if row is None:
            said["listed"].append(key)
        elif join.read_holds_back(card, True, partial(closed, key), row.get("row") or {}):
            said["held"].append(key)
        else:
            said[_next_send_word(row, answers.get(card.sku), card.sku in ticked)].append(key)
    return said


def do_pipeline_step(name: str, step: str, payload: dict) -> dict:
    """A free step (`join`, `emit` or `reconcile`), run in the request.

    Free and fast, so it answers with its own stdout rather than a summary of it. That is
    the same choice `docs/DESIGN.md`'s copy rule makes for owner screens — the pipeline's
    reason codes are shown verbatim because being able to grep what you saw is worth more
    than a consistent register — applied to a whole command's output.

    A NON-ZERO EXIT IS A 200 WITH `ok: false`. `emit` refusing while a price is unanswered
    is the most useful thing that command does, and turning it into an HTTP error would put
    a stack trace where the operator needs the sentence naming the SKU.
    """
    directory = _open_run(name)
    if step not in FREE_STEPS:
        raise PipelineRefusal(
            HTTPStatus.NOT_FOUND,
            "no_such_step",
            f"{step!r} is not a step that can run for free. Identify spends money, so it has its own button.",
        )

    argv = [str(BANCHI), step, str(directory)]
    if step == "join":
        argv += _exports_for_join(directory, payload)
        argv += _pricing_flags(payload)
        if payload.get("dry_run"):
            argv += ["--dry-run", "--json"]
    elif step == "emit":
        argv += _exports_for_join(directory, payload)
        argv += _pricing_flags(payload)
        # THE SAME THREE SHAPE FLAGS `POST /pipeline/emit` TAKES. One run and several are the
        # same command, and a screen that could ask for a split on a send of three and not on
        # a send of one would be answering a question about how many runs are open.
        if payload.get("listed_only"):
            argv.append("--listed-only")
        if payload.get("split_games"):
            argv.append("--split-games")
        if payload.get("split_threshold"):
            argv.append("--split-threshold")
        # AND THE CAP, FOR THE PARAGRAPH ABOVE'S OWN REASON (D7, rewritten). A cap offered on a
        # send of three and withheld from a send of one would be exactly the question that
        # comment refuses to answer.
        argv += _cap_flag(payload)
        # AND THE PER-CARD QUANTITIES, for the same reason (D7, amended 2026-09-11).
        argv += _quantity_flags(payload)
    else:  # reconcile
        staged = payload.get("staged_export")
        if not isinstance(staged, dict):
            raise PipelineRefusal(
                HTTPStatus.BAD_REQUEST,
                "staged_export_required",
                "Send `staged_export` as {name, content} — TCGplayer's Export From Staged "
                "download. Reconcile compares what it staged against what emit wrote.",
            )
        argv.append(str(_store_upload(directory, staged, "staged-")))

    code, text = _run_sync(argv, STEP_TIMEOUT_S)
    text, counts = _split_counts(text)
    # A join can exit 0 and record nothing (`cli/cmd_join.py` `record_join`).
    recorded = cmd_join.ADDED_MID_JOIN not in text
    # A JOIN THAT WORKED ENDS WHAT STOPPED THE AUTOMATIC MATCH, whoever pressed it. A run whose read is
    # still open stays on that step, so its record is all that says the cards were not matched.
    if step == "join" and code == 0 and recorded and not payload.get("dry_run") and (_read_match(directory) or {}).get("problem"):
        _write_match(directory, {"at": clock.now_iso(), "problem": None})
    # THE RUN PANEL CUTS A LONG LINE OFF, so a join the price file stopped says it short there.
    # The command keeps its whole message for a terminal. `sentence` is that line, which the panel draws in
    # plain view. A join that has no price list, or that recorded nothing, says so there too.
    sentence = None
    if step == "join" and code != 0:
        if (lost := cmd_prices.lost_prices()) and lost in text:
            text = sentence = cmd_prices.LOST_JOIN_LINE
        elif f"{corpus.FILENAME} is unusable: " in text:
            try:
                corpus.Corpus.read()
            except ValueError as said:
                setting = hasattr(said, "setting")
                text = sentence = cmd_prices.SETTING_JOIN_LINE if setting else cmd_prices.UNREADABLE_JOIN_LINE
        elif run_resolve.NO_EXPORT_RECORDED in text:
            sentence = run_resolve.NO_EXPORT_LINE
    elif step == "join" and not payload.get("dry_run") and not recorded:
        sentence = cmd_join.NOT_RECORDED_LINE
    return {
        "ok": code == 0,
        "exit_code": code,
        "step": step,
        "run": directory.name,
        "console": text,
        "sentence": sentence,
        # What a preview of the join would do, as figures. Null for every other press.
        "counts": counts,
        # A compare that ran and found mismatches exits non-zero too, and it did move what landed.
        "differences": step == "reconcile" and run_files.NOT_CLEAN in text,
        "dry_run": bool(payload.get("dry_run")) and step == "join",
        "files": _artifacts(directory),
        "summary": _summary(directory),
    }

