"""Shared helpers for the T7 group modules: one store, one server, one set of fixtures.

The group modules (`harness/tests/t7/*.py`) each export a `CHECKS` tuple; `t7_store_and_seams.py` is
still the one registered T7 and concatenates them in its `CHECK_ORDER`. A helper lives here when two
groups use it, or when `t7_box_map.py` imports it through `t7_store_and_seams`. A helper one group
uses lives in that group's module.

`_MINTED_PHOTOGRAPHS` is load-bearing (D172): a counter that must never repeat, so it has one home.
"""

from __future__ import annotations

import base64
import email.message
import io
import json
import hashlib
import itertools
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from contextlib import contextmanager, nullcontext, redirect_stderr, redirect_stdout
from datetime import date, timedelta
from pathlib import Path
from typing import Dict, Optional, Sequence, Tuple
from unittest import mock
from harness.tests import Checks
from harness.tests.home import isolated_home, no_env_file  # noqa: F401  (isolated_home re-exported)
from cli import runs
from identify import sidecar
from pipeline import join, tcgcsv
# `pipeline.skus`, aliased — this module's own `skus` name would collide with
# `store.skus`'s `Skus`/`SkuRow` classes imported right below, and both are used by
# `_seed_sku_table` (identity-follows-sku.md §4.2's review round: a review answer now
# refuses a SKU the `skus` table does not already hold, so fixtures that answer a
# hand-built candidate seed the table first, through the real fold).
from pipeline import skus as sku_pipeline
from store.skus import SkuRow
from server import capture_server, pipeline_routes, send_routes, session_routes, shipping_routes
from store import clock, db, files, master, photos, queues
from store.session import Store

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

# The repository root: three levels up from this file (t7/, tests/, harness/).
REPO_ROOT = Path(__file__).resolve().parents[3]
_SERVE_ROOT = REPO_ROOT


# Enough to satisfy the server's magic-number check. It verifies rather than decodes — see
# the JPEG_MAGIC comment there — so a real image would only make this test slower.
JPEG = b"\xff\xd8\xff" + b"\x00" * 64

# Two rows the pipeline would have offered for one collector number, built through
# `cli/resolve.py:_candidate_rows`'s six keys rather than by hand, so the shape 7b's routes
# read cannot drift from the shape `join` writes. The pair differs only by finish, which is
# the case D3 rung 4 sends to review and the case the review screen exists for.
#
# HAND-BUILT, AND THAT IS THE LIMIT OF WHAT THESE CASES PROVE. They assert the routes
# against `docs/DESIGN.md`, not against reality. Recorded here rather than only in the
# module docstring because this literal is where the assumption physically lives.
#
# Gate B produced the first real entries on 2026-08-22 — 16 of them — and the shape above
# survived contact: same keys, same candidate rows. What it did NOT do is widen the range.
# All 16 were `metadata_detection_disagreement`; the other eleven reason codes have still
# never been produced by a run, so this literal remains an assumption about them.
CANDIDATES = [
    {
        "sku": "8608859",
        "name": "Articuno",
        "set": "SV09",
        "number": "161/159",
        "condition": "Near Mint Holofoil",
        "market": "12.00",
    },
    {
        "sku": "8608860",
        "name": "Articuno",
        "set": "SV09",
        "number": "161/159",
        "condition": "Near Mint Reverse Holofoil",
        "market": "4.20",
    },
]

# identity-follows-sku.md §8, lane 3a review round: what `Inventory.identity_snapshot`
# reads off a card that was captured, identified and never bound — the full eleven-field
# shape every forward writer's HISTORY EVENT now carries in `restores_to` (D28: undo must
# be exact), replacing the four-field `{sku, condition, set_name, rarity}` literal this
# file used before that review round. The WIRE RESPONSE's own `restores_to` (what a screen
# reads to decide whether to draw an undo control) is UNCHANGED and stays the narrow
# four-field shape — only the history line widened.
NEVER_BOUND_IDENTITY_SNAPSHOT = {
    "sku": None,
    "condition": None,
    "name": None,
    "number": None,
    "printed_total": None,
    "set_name": None,
    "rarity": None,
    "identity_source": None,
    "bound_by": None,
    "bound_at": None,
    "read_disputes": False,
}


def reclaim_press(box: int, counted: Optional[dict] = None) -> dict:
    """What the app sends to the reclaim: the confirm, and the cards that the free count named (`counted`,
    or a count made now). A count that names no card sends the confirm alone."""
    counted = counted if counted is not None else capture_server.do_box_photos(box)
    cids = counted["reclaimable"].get("cids")
    return {"confirm": True} if cids is None else {"confirm": True, "cids": cids}


def stored_label(box: int, index: int) -> str:
    """`Position.label` for a card, against the box's STORED name (D259).

    A box created with no name carries its stored default (`Inventory.default_box_name`), so a
    bare `join.Position(box, index).label` (the `Box <number>` fallback for a caller with no
    registry) is not what a route answers. This is the one formula with the registry's name.
    """
    entry = Store().read().inventory.box(box)
    return join.Position(box, index, box_name=entry.name if entry else None).label


def entry(box: int, index: int, **extra) -> queues.QueueEntry:
    """A queue entry for a captured position, with the fields a review row is drawn from.

    `label` comes from `join.Position` and never from a literal, for the same reason
    `check_server_routes` asserts the server's labels that way: one renderer draws a
    position, and a literal here would go on passing while the app and the pipeline
    disagreed about where a card is.
    """
    fields = {
        "position": master.position_key(box, index),
        "box": box,
        "index": index,
        "label": join.Position(box, index).label,
        # `run_photo`'s string, not a composed one, for the reason it gives: this field is
        # carried onto the entry from the run's `identifications.json` verbatim
        # (`cli/resolve.py:queue_entry`), and the review screen renders exactly that file.
        #
        # SHORT-CIRCUITED WHEN THE CALLER NAMES ONE, because `run_photo` READS THE STORE and
        # one caller is seeding a legacy JSON store on disk — whose first read would migrate
        # it, out from under the case that exists to watch the migration happen.
        "photo": extra.get("photo") or run_photo(box, index),
        # RETIRED as a reason the pipeline emits (D3, amended 2026-09-02), and kept here on
        # purpose: the owner's store holds 16 history events carrying this string, the
        # routes validate only `STAND_DOWN_REASONS`, and a fixture wearing the code a real
        # queue once wore is a truer seed than one rewritten to a code that never fired.
        "reason": "metadata_detection_disagreement",
        "candidates": [dict(row) for row in CANDIDATES],
    }
    fields.update(extra)
    return queues.QueueEntry(**fields)


def _seed_sku_table(snapshot, candidates, *, product_line: str = "Pokemon") -> None:
    """Fold candidate-shaped fixture rows into the store's `skus` table directly, through
    the real `pipeline/skus.py:apply_rows` fold — identity-follows-sku.md §4.2's review
    round, the fixture-setup half of "no partial upsert into skus": a review answer now
    REFUSES a SKU the table does not already hold (`sku_unknown`), so any section below
    that answers a hand-built candidate seeds it here first, exactly as a real fetch or
    `banchi skus adopt` would have — never a shortcut that skips the fold.

    `candidates` IS THE SAME NORMALIZED SHAPE `entry()`'s own `candidates` FIELD CARRIES
    (`sku`, `name`, `set`, `number`, `condition`, optional `rarity`) — the literal already
    used to build the queue entry, so a section's seed and its offer are the same data,
    never two hand-typed copies that can drift apart. `product_line` defaults to `"Pokemon"`
    because `CANDIDATES`/`STALE_CANDIDATE` (this file's own default candidates) carry
    Pokemon-shaped sets (`SV09`/`SV08`); a section using its own Riftbound-shaped literals
    passes its own.
    """
    rows = [
        {
            tcgcsv.SKU_COLUMN: str(c["sku"]),
            tcgcsv.PRODUCT_LINE_COLUMN: product_line,
            tcgcsv.SET_COLUMN: str(c.get("set") or ""),
            tcgcsv.NAME_COLUMN: str(c.get("name") or ""),
            tcgcsv.NUMBER_COLUMN: str(c.get("number") or ""),
            tcgcsv.RARITY_COLUMN: str(c.get("rarity") or ""),
            tcgcsv.CONDITION_COLUMN: str(c.get("condition") or ""),
        }
        for c in candidates
    ]
    sku_pipeline.apply_rows(
        rows, at=int(time.time()), source="t7-fixture", skus=snapshot.skus,
        events=snapshot.inventory.events,
    )


# SQLite's write-ahead log and its shared-memory index. A reader may touch either one, so
# neither is store content and `tree_digest` never reads them.
SQLITE_SIDECAR_SUFFIXES = ("-wal", "-shm")

SQLITE_SUFFIXES = (".sqlite", ".sqlite3", ".db")


def tree_digest(root) -> Dict[str, str]:
    """Fingerprint everything under `root`, to prove a press left it unchanged.

    Returns `{relative path: digest}`. Two trees compare equal exactly when they hold the same
    file names with the same contents, so compare two calls with `==` or diff the dicts.

    - A SQLite file is digested by its ROWS, not its bytes. Every table is read through a
      read-only `sqlite3` connection and each row's `repr` is hashed in sorted order, so a
      reader that rewrites pages or the WAL index changes nothing, while any row added,
      removed or changed does. The table names are hashed too.
    - Every other file is digested by its bytes.
    - `-wal` and `-shm` sidecars are skipped. They are runtime state, not content.

    `root` may be a `str` or a `Path`. The digest is stable across calls on an untouched tree.
    """
    import sqlite3

    digest: Dict[str, str] = {}
    for path in sorted(Path(root).rglob("*")):
        if not path.is_file() or path.name.endswith(SQLITE_SIDECAR_SUFFIXES):
            continue
        name = str(path.relative_to(root))
        if path.suffix in SQLITE_SUFFIXES:
            hasher = hashlib.sha256()
            connection = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
            try:
                # A virtual table (FTS) is a derived index over ordinary tables and cannot be
                # selected from on its own. Its rows are already covered by those tables.
                tables = [
                    row[0] for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table' "
                        "AND name NOT LIKE 'sqlite_%' "
                        "AND (sql IS NULL OR sql NOT LIKE 'CREATE VIRTUAL TABLE%') "
                        "ORDER BY name"
                    )
                ]
                for table in tables:
                    hasher.update(f"table {table}\n".encode())
                    rows = sorted(repr(row) for row in connection.execute(f'SELECT * FROM "{table}"'))
                    for row in rows:
                        hasher.update(row.encode() + b"\n")
            finally:
                connection.close()
            digest[name] = hasher.hexdigest()
        else:
            digest[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    return digest


def central_days_ago(days: int) -> date:
    """The US Central day `days` before today's. A UTC day is already tomorrow there in the evening."""
    return clock.central_day(clock.now()) - timedelta(days=days)


#: Run by a child's interpreter before its command (`site`). It pins the child's `clock._current`.
_HELD_CLOCK = """\
import os
import sys

held = os.environ.get("T7_HELD_INSTANT")
if held:
    from datetime import datetime

    sys.path.append({root!r})
    from store import clock

    moment = datetime.fromisoformat(held)
    clock._current = lambda: moment
"""


#: The product's own child environment, taken before any check holds a day.
_PRODUCT_ENV = pipeline_routes._env


@contextmanager
def children_on_the_real_clock():
    """Inside `hermetic`, a `banchi` child gets only what the product hands it: it is not told the
    parent's held instant, so a case can see the parent and the child judge two different days."""
    with mock.patch.object(pipeline_routes, "_env", _PRODUCT_ENV):
        yield


@contextmanager
def _children_read_the_held_day():
    """Every `banchi` child spawned inside reads the parent's `clock._current` as its own."""
    real = pipeline_routes._env
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "sitecustomize.py").write_text(_HELD_CLOCK.format(root=str(REPO_ROOT)))

        def held_env():
            child = real()
            child["T7_HELD_INSTANT"] = clock._current().isoformat()
            child["PYTHONPATH"] = os.pathsep.join(filter(None, (folder, child.get("PYTHONPATH"))))
            return child

        with mock.patch.object(pipeline_routes, "_env", held_env):
            yield


@contextmanager
def hermetic():
    """One check's process-global state, put back on the way out, and the owner's `.env`
    kept out of it.

    Five things leak across checks or across midnight, and each is held or restored here:
    - `os.environ`. `check_history_route` ran a CLI `join`, which `envfile.load`ed the
      owner's `.env` (API keys, the store cookie) into the process for every later check.
    - `envfile`'s own state (`ENV_FILE`, `_loaded`, `_from_file`).
    - the server modules' caches (`_SETS_CACHE`, `_NEWEST_LIVE`, `_HOLDER`, `_BATCHES`,
      `_CHILDREN`, `_SEARCH_WORK_COUNTERS`), which a later check could read warm.
    - the US Central day, which `store/clock.before_today` reads through `clock._current`. It is
      pinned to the check's first instant, so an export the check writes before 00:00 is not stale
      to a press after it. A check that pins its own instant patches `_current` inside this and
      wins. A nested `hermetic` leaves an instant already held alone.
    - the same day in a `banchi` child (`pipeline_routes._env`). A child has its own `clock`, so
      `held_env` hands it the instant the parent reads at the spawn.

    `ENV_FILE` points at a file that does not exist for the check's whole run, so no check
    reads a real `.env` and a check needs no `.env` to pass, as on a fresh clone. A check
    that needs a settings file points `ENV_FILE` at its own and restores it, as before.
    `_MINTED_PHOTOGRAPHS` is left alone on purpose: it is a counter that must never repeat
    (D172).
    """
    caches = (
        pipeline_routes._SETS_CACHE, pipeline_routes._NEWEST_LIVE, pipeline_routes._CHILDREN,
        send_routes._HOLDER, shipping_routes._BATCHES, capture_server._SEARCH_WORK_COUNTERS,
    )
    saved = [dict(cache) for cache in caches]
    environ = dict(os.environ)
    moment = clock.now()
    day = nullcontext() if clock._current is not clock.now else mock.patch.object(clock, "_current", lambda: moment)
    try:
        with no_env_file(), day, _children_read_the_held_day():
            yield
    finally:
        os.environ.clear()
        os.environ.update(environ)
        for cache, before in zip(caches, saved):
            cache.clear()
            cache.update(before)


def store_tables() -> dict:
    """Every table of the isolated store, as ordered rows. What is compared where a case
    used to compare a file's bytes (D88): 'byte-identical' on a document becomes
    'row-identical' on a table, and the argument for it is unchanged."""
    conn = db.connect(files.inventory_dir())
    try:
        return db.dump_tables(conn)
    finally:
        conn.close()


def stored_payloads(table: str, fixed: Optional[dict] = None) -> dict:
    """key -> stored payload dict for one table, straight off the database rather than
    through a snapshot — the on-disk shape, which is what a wire-only decoration must
    never reach."""
    conn = db.connect(files.inventory_dir())
    try:
        src = db.source(conn, table, fixed)
        return {key: json.loads(text) for key, text in src.all()}
    finally:
        conn.close()


def append_history(events) -> None:
    """Hand-write history rows, bypassing every route — the seed for the cases that need a
    log no route can produce. `history.jsonl` used to be appended to directly here."""
    conn = db.connect(files.inventory_dir())
    try:
        conn.execute("BEGIN IMMEDIATE")
        db.append_events(conn, events)
        conn.execute("COMMIT")
    finally:
        conn.close()


def corrupt_history(position: Optional[str] = None) -> None:
    """One history row whose payload is not JSON — the hand-edit `_sale_origin` degrades
    on. It used to be a `{not json` line appended to `history.jsonl`.

    `position` defaults to `None` — a corrupt row this store cannot even say which box it
    was about, the worst case. Since `db.events_at` scopes by the `position` column (this
    item's own fix), a `None`-position row is invisible to a box-scoped read: `WHERE
    position GLOB '<box>/*'` cannot match a NULL. A caller proving that a box-scoped
    reversal still refuses on a corrupt log must corrupt a row THAT SAME BOX would see —
    pass this box's own key (or any string sharing its box prefix).
    """
    conn = db.connect(files.inventory_dir())
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            "INSERT INTO events (at, event, position, payload) VALUES (?, ?, ?, ?)",
            (master.now(), None, position, "{not json"),
        )
        conn.execute("COMMIT")
    finally:
        conn.close()


@contextmanager
def quiet():
    """Capture what the code under test prints, and yield the buffer.

    The commands print their refusals and argparse prints usage — both correct, and both
    noise in a suite that runs at the end of every turn. Captured rather than discarded,
    because a refusal that explains nothing is its own defect and is asserted below.
    """
    buffer = io.StringIO()
    with redirect_stdout(buffer), redirect_stderr(buffer):
        yield buffer


def sdk_http():
    """The HTTP library the installed `anthropic` SDK raises and sends with, or None. It has changed its
    import name before (`httpx`, now `httpx2`), so it is found by what it offers and not by name."""
    from anthropic import _base_client

    return next(
        (m for name, m in vars(_base_client).items() if name.startswith("httpx") and hasattr(m, "MockTransport")),
        None,
    )


def card_photo(color, size=(64, 89)):
    """A flat card-colored photograph with a bright band across its top.

    A flat dark frame is an empty slot: its 99th-percentile luminance sits under EMPTY_SLOT_P99,
    and `identify` never sends it. The band (6 rows, about 7% of the frame) clears the cut and
    leaves the color alone, so the color still names each card.
    """
    from PIL import Image

    photo = Image.new("RGB", size, color)
    photo.paste((235, 235, 235), (0, 0, size[0], 6))
    return photo


class QuietHandler(capture_server.CaptureHandler):
    """The real handler with its request log silenced.

    Overriding `log_message` rather than redirecting stdout: the server answers on its own
    threads, and swapping a process-global stream underneath them to hide a log line is a
    great deal of leverage for a cosmetic problem.
    """

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003 - BaseHTTPRequestHandler's name
        pass


def tracked_copy(root: Path, copy: Path, specs: Sequence[str], write=None) -> list:
    """The files git tracks under `specs`, copied from `root` into `copy` as they stand in the worktree.
    `write(source, target, name)` replaces the plain copy. Returns the names."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    listed = subprocess.run(["git", "ls-files", "-z", *specs], cwd=root, env=env, capture_output=True,
                            text=True, check=True, timeout=120)
    names = [name for name in listed.stdout.split("\0") if name]
    for name in names:
        source, target = root / name, copy / name
        if not source.is_file():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        if write is None:
            shutil.copy(source, target)
        else:
            write(source, target, name)
    return names


def _spawn_server(httpd) -> threading.Thread:
    """Start `httpd.serve_forever` on a daemon thread with a short poll, and return it.

    Every throwaway server in this file used the 0.5s default `poll_interval`. `shutdown()`
    only sets a flag — the `serve_forever` loop notices it on its NEXT poll tick, so each of
    the two dozen servers here idled up to half a second on teardown for zero coverage. That
    idle time was 30s of T7's own 99.9s wall clock, measured before this helper existed
    (S1 of the test-audit plan). One helper, one short poll, so a
    `shutdown()` call anywhere in this file is answered almost at once.
    """
    thread = threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
    thread.start()
    return thread

# EVERY CAPTURE THIS FILE MAKES CARRIES BYTES OF ITS OWN, AND SINCE D172 THAT IS THE STORE'S
# REQUIREMENT RATHER THAN A CASE'S PREFERENCE. A card is NAMED by the sha256 of its photograph
# and `cards_cid` holds that name UNIQUE, so two captures of one blob are two rows carrying one
# name and the second one raises. `check_remove_and_box_delete` and `check_photo_cache` already
# minted a byte per card for their own reason — "a photograph attributed to the wrong record is
# the failure a position label may never cause" — and the store has now made that rule the
# whole file's.
_MINTED_PHOTOGRAPHS = itertools.count(1)


def photograph() -> bytes:
    """JPEG-shaped bytes nothing else in this run will produce. One per capture.

    A COUNTER RATHER THAN A FUNCTION OF THE POSITION, because the caller does not know which
    index it is about to be handed — the allocator decides that inside the store lock, which
    is the whole subject of `check_allocator`. A case that needs to compare what came back out
    of the store keeps the payload it sent and decodes its `image` field; nothing here can
    recover a blob from a position, and that is correct rather than awkward.

    67 bytes, like the `JPEG` constant it replaces at the shutter: enough for the magic-number
    check, and small enough that a few hundred captures cost nothing.
    """
    seed = f"t7-photograph-{next(_MINTED_PHOTOGRAPHS)}".encode()
    return b"\xff\xd8\xff" + hashlib.sha256(seed).digest() * 2


def capture_payload(box: int, **extra) -> dict:
    payload = {"box": box, "image": base64.b64encode(photograph()).decode("ascii")}
    payload.update(extra)
    return payload


def sent_image(payload: dict) -> bytes:
    """The photograph a capture body carries, decoded — what the store should hold afterwards.

    The cases that compare stored bytes against sent bytes used to name the `JPEG` constant on
    both sides, which stopped being possible when every capture began carrying its own.
    """
    return base64.b64decode(payload["image"])


def back_of(box: int) -> dict:
    """The aim at `box`'s last section, key and token: where a Move to box went before it
    had to name a section (`docs/specs/subbox-capture.md` 1.5). A test that meant "the back
    of the box" says so with this. Splat it into a body: `{"to_box": 7, **back_of(7)}`."""
    inventory = Store().read().inventory
    return {
        "section": master.divider_key(inventory.dividers_of(box)[-1]),
        "layout_token": inventory.layout_token(box),
    }


def fake_cid(seed) -> str:
    """A distinct, deterministic 64-hex name for a card a test invents (D172).

    A TEST'S CARD HAS NO PHOTOGRAPH, so it has no digest to be named by — and
    `record_capture` refuses a nameless row, because the one caller that cannot supply a
    name is a caller that forgot. This is the fixture's way of saying "this card exists and
    is distinct", and it is a real sha256 of the seed rather than a padded constant so that
    `cards_cid`'s UNIQUE index is actually exercised: N cards built from N seeds collide
    under a constant and do not collide here.

    THE SEED HAS TO BE DISTINCT WITHIN ONE STORE AND NOWHERE WIDER. Every case below builds
    its own `Inventory` or its own `isolated_home`, so two functions reusing the seed `1`
    are two stores each holding one card; two cards in ONE store sharing a seed would hit
    `cards_cid` — which is a real refusal from the database rather than a fixture accident,
    and is exactly the property this helper exists to leave intact. Where a case creates
    cards in a loop the seed carries the loop variable, and where it creates them across
    boxes it carries the box too, for that reason.

    IT IS NOT WHAT THE SHUTTER DOES, AND MUST NOT BE MISTAKEN FOR IT.
    `capture_server.do_capture` names a card by hashing the photograph itself
    (`photos.sha256_of_bytes`), which is the only naming this product ships; the cases that
    go through the route get their names that way and never through here. This is for the
    cases that reach `allocate_capture` and `record_capture` directly, which is where a
    store's bookkeeping is checked without a camera in the way.
    """
    return hashlib.sha256(str(seed).encode()).hexdigest()


# What `cid_at` answers for an empty slot. No card carries it (a cid is a sha256 hex digest),
# so the aim answers `card_not_found` — what a write to an empty position always answered.
NO_CARD_CID = "no-card-here"


def cid_at(box: int, index: int) -> str:
    """The `cid` of the card the store holds at `box`/`index` right now, or `NO_CARD_CID`.

    THE ONE READ OF A SLOT'S NAME. A write that names a card by its position carries this cid
    (`master.Inventory.aimed_card`). A case that is not testing the aim reads it just before its
    write; a case that IS testing the aim reads it at the point the screen would have read it,
    before whatever step moves the card, and aims the later write with that value.
    """
    card = Store().read().inventory.cards.get(master.position_key(box, index))
    return NO_CARD_CID if card is None else card.cid


def photo_of(box: int, index: int) -> Path:
    """Where the card at this position files its photograph, on disk or not (D172).

    THE FIRST OF THE THREE QUESTIONS `capture_server.photo_path` USED TO ANSWER AT ONCE, and
    the one nearly every case here is asking: *where is THIS CARD's photograph*. The
    photograph is filed under the card's own name, so answering it means reading the store —
    a position is a lookup in FRONT of the path now, and never the path itself.

    DERIVED (`photo_target`) RATHER THAN FOUND (`photo_at`), which is the choice worth
    stating. A great many assertions below are that a photograph is NOT on disk, and
    `photo_at` answers None for "no file" and "no card" alike, collapsing two failures this
    file exists to tell apart. D89's reclaim needs the derivation for a second reason: it
    deletes the photograph and KEEPS the claims file beside it, so there is a sidecar at a
    path no `find` will ever return.

    The other two questions have their own spellings and a case may not borrow this one for
    them: `photo_named_by` is *where WOULD this capture land*, for a case with no record to
    look up, and `capture_server.legacy_photo_path` is the address the store is moving away
    from, for the cases that are about the move itself.
    """
    key = master.position_key(box, index)
    card = Store().read().inventory.get(key)
    if card is None:
        # Loud, because the alternative is a path composed out of nothing that then fails an
        # `is_file()` for a reason that reads exactly like the behaviour under test.
        raise AssertionError(
            f"`photo_of` was asked about {key}, which holds no record. It answers for a card "
            f"that exists; a case with no record wants `photo_named_by` or "
            f"`capture_server.legacy_photo_path`."
        )
    return capture_server.photo_target(card)


def stored_captures():
    """Every capture `identify` would read out of this store, in the order `scan` returns.

    THE ROOT MOVED AND THE ORDER STOPPED MEANING ANYTHING (D172). These cases all scanned
    `capture_server.captures_root()`, where a photograph's filename WAS its index — so
    filename order was position order and `[0]` was box 3's first card. Photographs are filed
    under their cards' names now, and the same sort is DIGEST order: `[0]` is whichever card
    happened to hash low. Reach one by position with `capture_named` and keep this for
    COUNTING, which is what the money rule needs — every photograph `scan` finds is a paid
    Batch request, and the count is the whole assertion.

    `store/photos.py` explains why the root it scans is a sibling of `captures/` rather than
    a directory inside it: a content store under `captures/cards/` would be swept by any run
    pointed at the directory above it, and every card in it billed twice.
    """
    return sidecar.scan(photos.root())


def capture_named(key: str):
    """The stored capture whose sidecar claims this position — `stored_captures`' index.

    By the position the sidecar claims rather than by the filename, because the filename is a
    digest now and says nothing about where the card is.
    """
    found = [capture for capture in stored_captures() if capture.key == key]
    if len(found) != 1:
        raise AssertionError(
            f"{len(found)} stored captures claim {key!r}; `capture_named` answers for one. "
            f"Keys on disk: {sorted(capture.key for capture in stored_captures())}"
        )
    return found[0]


def run_photo(box: int, index: int) -> str:
    """The `photo` an `identifications.json` records for this position (D172).

    IT COMES OUT OF THE STORE, because that is where the name is. `identify` reads a capture
    directory and writes down the file it actually read; under this layout that file is the
    card's own name, so a payload composing `captures/cards/box3/0017.jpg` from a position
    would be a fixture asserting against a layout the product no longer has — and
    `cli/resolve.py:realign` now watches for exactly that string, refusing to rewrite a
    cid-named path into a slot-named one.

    A CARD WITH NO NAME TO FILE A PHOTOGRAPH UNDER FALLS BACK TO THE LEGACY ADDRESS, and that
    is the third question rather than a default. Two shapes reach it: a position the store has
    never seen — `check_listing_commands` joins a run over one, a recovered or hand-made file,
    which `cli/resolve.py` names as a supported case — and a record whose `cid` names no
    photograph at all, a `moved:` tombstone or a `nophoto:` card out of a migrated store. The
    only address either can honestly carry is the one that predates the naming.
    """
    card = Store().read().inventory.get(master.position_key(box, index))
    if card is None or not photos.is_photo_cid(card.cid):
        return str(capture_server.legacy_photo_path(box, index))
    return str(capture_server.photo_target(card))

# --------------------------------------------------------------- the command-seam fixture
#
# REAL ROWS FROM THE COMMITTED EXPORT, cut down to three. The join matches on `TCGplayer Id`
# and the routing turns on the prices, so an invented row would be testing the fixture. Three
# because that is the smallest set that carries both shapes the ladder needs: a number with
# two condition rows, which the capture toggle decides (D3 rung 1), and a holofoil-only
# number, which the catalog decides on its own (rung 2).
FIXTURE_EXPORT = REPO_ROOT / "fixtures" / "sv09_export_untouched.csv"

DUNSPARCE_SKU = "8608459"  # 120/159 Near Mint, market 2.06

DUNSPARCE_REVERSE_SKU = "8608464"  # 120/159 Near Mint Reverse Holofoil, market 2.60

ARTICUNO_SKU = "8608859"  # 161/159 Near Mint Holofoil, market 22.03 — one row, no toggle

SEAM_SKUS = (DUNSPARCE_SKU, DUNSPARCE_REVERSE_SKU, ARTICUNO_SKU)


def write_export(path, *, live=None, market=None, low=None, only=SEAM_SKUS):
    """A Filtered Export holding the three seam rows. `live` overrides `Total Quantity`.

    That column is the one D8 and D11 make authoritative and the one `./banchi join` reads
    a SKU's `live` count from, so every case below that moves `live` moves it by rewriting
    this file rather than by writing the number it expects to read back.

    `only` cuts the file to some of the three rows, as a file fetched for some of a game's sets is cut.

    `market` overrides `TCG Market Price` the same way, because all three seam rows sit above
    the $0.40 threshold in the fixture and a case about the sub-threshold disposition needs one
    that does not — moved by rewriting the export, which is where `prices_for` reads it from.
    """
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    by_sku = source.by_sku()
    rows = []
    for sku in only:
        row = dict(by_sku[sku])
        if live is not None and sku in live:
            row[tcgcsv.LIVE_QUANTITY_COLUMN] = str(live[sku])
        if market is not None and sku in market:
            row[tcgcsv.MARKET_PRICE_COLUMN] = str(market[sku])
        if low is not None and sku in low:
            row[tcgcsv.LOW_PRICE_COLUMN] = str(low[sku])
        rows.append(row)
    tcgcsv.write_csv(path, source.header, rows)
    return Path(path)


def identifications_for(cards) -> dict:
    """An `identifications.json` payload, shaped as `cli/cmd_identify.py` writes it.

    Field for field, because `cli/resolve.py` reads it back key by key: a hand-made payload
    that drifted from that shape would test the fixture instead of the seam. Each entry is
    `(box, index, name, number, finish)`; a null finish is a card with no capture toggle,
    which is what sends the ladder to rung 2.
    """
    return {
        "prompt_fingerprint": "t7-seam",
        "cards": {
            master.position_key(box, index): {
                "photo": run_photo(box, index),
                "box": box,
                "index": index,
                "set_hint": None,
                "metadata_finish": finish,
                "status": "ok",
                "error": None,
                "identification": {
                    "name": name,
                    "number": number,
                    "printed_total": "159",
                    "confidence": "high",
                    "finish": finish,
                },
            }
            for box, index, name, number, finish in cards
        },
    }


def seam_run(checks: Checks, cards, *, live=None, market=None, low=None, join=True, sections=None, named=False):
    """A joined run over `cards`, in whatever isolated home is current. Returns the run.

    Captures a photo per card through the real route first, so the store holds the same
    positions the identifications name — the ordinary case. The one case that deliberately
    skips this is the position `emit` has never seen, which builds its payload by hand.

    `join=False` stops before the join and returns the run with an empty report, for the
    cases that need to put something in the run directory FIRST and watch the join refuse.

    `sections` maps a box to its dividers, declared after the captures and before the join:
    a divider typed ahead of the fill would take the captures (D10).

    `named` writes each photograph's name into its record, as a read does: the run then knows which
    card it read at each place, after another card has slid or moved into it.
    """
    for box, index, *_ in cards:
        while Store().read().inventory.next_index(box) <= index:
            capture_server.do_capture(capture_payload(box))
    for box, layout in (sections or {}).items():
        capture_server.do_put_box(box, {"sections": layout})
    run_dir = runs.create("t7-seam")
    payload = identifications_for(cards)
    if named:
        for record in payload["cards"].values():
            record["photo_sha256"] = cid_at(record["box"], record["index"])
    run_dir.write_identifications(payload)
    export = write_export(run_dir.path("export.csv"), live=live, market=market, low=low)
    if not join:
        return runs.open_run(run_dir.directory), ""
    said = command(checks, "join", str(run_dir.directory), "--export", str(export))
    return runs.open_run(run_dir.directory), said


def command(checks: Checks, *argv, exits: int = 0):
    """Run one `./banchi` subcommand and return what it printed. Exit 0 or a failure.

    Through `cli/__main__.py:main` rather than by importing the command module, because the
    dispatch and the argument defaults are part of the seam: a flag whose default moved would
    otherwise be invisible here. `exits=1` is for an emit that adds nothing, which is
    refused on both paths.
    """
    from cli import __main__ as entry

    with quiet() as said:
        code = entry.main(list(argv))
    text = said.getvalue()
    checks.ok(code == exits, f"`banchi {argv[0]}` exits {exits}", f"exit {code}\n{text}")
    return text


def _as_http(fn):
    """`fn`, with the store's aim refusal turned into the `BadRequest` `_dispatch` would send.

    A write that names a card by position raises `master.AimRefused` inside the store, and
    `_dispatch` maps it once, through `capture_server._aim_refusal`. A helper that calls a
    handler directly skips `_dispatch`, so it maps the same way here. The `BadRequest` clause
    comes first, and `AimRefused` is looked up only for any other exception: on a tree that
    predates the aim, `master` has no such name and the helper must still run.
    """

    def run():
        try:
            return fn()
        except capture_server.BadRequest:
            raise
        except Exception as caught:  # noqa: BLE001 — re-raised unless it is an aim refusal
            aim = getattr(master, "AimRefused", None)
            if aim is not None and isinstance(caught, aim):
                raise capture_server.BadRequest(*capture_server._aim_refusal(caught)) from None
            raise

    return run


def refusal(checks: Checks, fn, code: str, label: str) -> None:
    """Assert a route refuses with one specific code.

    The code and not just the status: `docs/specs/capture-server.md` requires every
    anticipated condition to carry its own, because step 7 surfaces these strings to a
    human and `docs/DESIGN.md`'s copy rule reaches them. Two conditions collapsing onto
    one code is a message that cannot say what to do next.
    """
    try:
        _as_http(fn)()
    except capture_server.BadRequest as caught:
        checks.equal(caught.code, code, label)
    except Exception as caught:  # noqa: BLE001 — any other exception is the failure
        checks.ok(False, label, f"raised {type(caught).__name__}: {caught}")
    else:
        checks.ok(False, label, "did not refuse")

_STRATEGY_BY_GAME = {"pokemon": "number_and_printed_total", "riftbound": "printed_code"}

_PRODUCT_LINE_BY_GAME = {
    "pokemon": "Pokemon",
    "riftbound": "Riftbound League of Legends Trading Card Game",
}


def _bind(
    snapshot,
    key: str,
    sku: str,
    *,
    condition: str = "Near Mint",
    game: str = "pokemon",
    set_name: str = "T7 Fixture Set",
    product_name: str = "T7 Fixture Card",
    number: str = "001/999",
    rarity: str = "Common",
    bound_by: str = "answer",
):
    """The sanctioned writer, in place of `set_state`'s retired `sku=`/`condition=`
    shortcut — D258's "six writers are sanctioned" as of `66442b32`, which closed the
    entry's own former "`set_state` is a flagged, temporary deviation" line. Builds a
    one-row `Skus` table naming `sku` and binds through it — `scripts/
    identity-store-selftest.py`'s own recipe, narrowed to what a fixture that only needs
    `card.sku`/`card.condition` set needs. Call `inventory.set_state(key, state)` first for
    the state transition; this never touches `state`, exactly as `bind_sku` itself does not.
    """
    snapshot.skus.entries[sku] = SkuRow(
        product_line=_PRODUCT_LINE_BY_GAME[game],
        set_name=set_name,
        product_name=product_name,
        number=number,
        rarity=rarity,
        condition=condition,
        grade=condition,
        printing=None,
        first_seen=1_700_000_000,
        last_seen=1_700_000_000,
        source="t7-fixture",
        raw={},
    )
    return snapshot.inventory.bind_sku(
        key, sku, bound_by=bound_by, skus=snapshot.skus,
        number_strategy=_STRATEGY_BY_GAME[game],
    )


def _refusal_text(fn) -> Optional[Tuple[str, str]]:
    """`(code, message)` off the refusal `fn` raised, or None if it did not refuse.

    `refusal` asserts the CODE and is the right helper almost everywhere. This one exists for
    the handful of cases where the message itself is the contract — the ingest refusal that
    must NAME the field it would not store, and the pull refusals that must name the holding
    order and each refused position with its own code. A refusal that will not say what to do
    next costs a round trip, which is why `docs/DESIGN.md`'s copy rule reaches these strings.
    """
    try:
        _as_http(fn)()
    except capture_server.BadRequest as caught:
        return (caught.code, str(caught))
    except Exception:  # noqa: BLE001 — the caller asserts on None and reports it
        return None
    return None


def _refusal_data(fn) -> dict:
    """The `data` of the refusal `fn` raised, or `{}` where it did not refuse or carried none."""
    try:
        _as_http(fn)()
    except capture_server.BadRequest as caught:
        return getattr(caught, "data", None) or {}
    except Exception:  # noqa: BLE001 — the caller asserts on the empty answer and reports it
        return {}
    return {}


def answers(checks: Checks, fn, label: str):
    """Assert a route ANSWERS at all, and hand back what it said. `refusal`'s mirror.

    For the routes whose contract is that they survive data they cannot make sense of —
    `/status` on a corrupt store, a sale against an unreadable history. Written as a helper
    for the same reason `Checks` collects failures rather than stopping at the first: an
    exception escaping one of those is the regression itself, and letting it propagate turns
    a red line into a crash that hides every check behind it. Returns None on a raise, so the
    caller guards the assertions that read the answer.
    """
    try:
        answer = fn()
    except Exception as caught:  # noqa: BLE001 — raising IS the failure under test
        checks.ok(False, label, f"raised {type(caught).__name__}: {caught}")
        return None
    checks.ok(True, label)
    return answer

# ---------------------------------------------------------------------------------- history


def events_for(key: str) -> list:
    """Every `history.jsonl` line for one position, in the order they were appended."""
    return [event for event in Store().history() if event.get("position") == key]


def last_event(key: str) -> dict:
    """The newest line for one position, or an empty dict when there is none.

    NEVER INDEXES OFF THE END AND NEVER SUBSCRIPTS A KEY, and the reason is `answers`' reason
    one section up: a missing event IS the failure under test here, so a bare `[-1]` or
    `event["changed"]` turns one red line into a traceback that hides every check behind it.
    Measured — the first draft of this section did exactly that under four of the ten
    mutations it was checked against, reporting a KeyError instead of the assertion that was
    supposed to catch them.
    """
    events = events_for(key)
    return events[-1] if events else {}


def request(port, method, path, *, origin=None, payload=None, extra_headers=None):
    """One request against the running server. Returns `(status, body, headers)`.

    Both outcomes are collapsed here rather than one of them raising: an origin refusal is a
    403 carrying a code and a message this test asserts on, which is a result and not an
    accident. `Connection: close` because a refusal is answered BEFORE the body is read —
    the point of putting the gate there — so the bytes this client already sent are still in
    the socket, and reusing that connection would parse them as the next request line.
    """
    headers = {"Content-Type": "application/json", "Connection": "close"}
    if origin is not None:
        headers["Origin"] = origin
    # `extra_headers` exists for the conditional GET on /photo, which is the one route in
    # this server whose answer depends on a request header other than Origin.
    headers.update(extra_headers or {})
    outgoing = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=None if payload is None else json.dumps(payload).encode("utf-8"),
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(outgoing, timeout=30) as response:
            return int(response.status), response.read(), dict(response.headers)
    except urllib.error.HTTPError as refused:
        return int(refused.code), refused.read(), dict(refused.headers)


# Documentation addresses: this Mac on the home network, and another device on it.
MAC_ADDRESSES = ("192.0.2.10", "2001:db8::10")
OTHER_DEVICE = "192.0.2.50"


@contextmanager
def from_device(address):
    """Every request handled inside reads as sent from `address`, on a Mac that holds `MAC_ADDRESSES`.
    The test sockets are loopback, so a device on the network has to be faked."""
    real = capture_server.CaptureHandler.setup

    def setup(handler):
        real(handler)
        handler.client_address = (address, *handler.client_address[1:])

    with mock.patch.object(capture_server.CaptureHandler, "setup", setup), \
            mock.patch.object(session_routes, "own_addresses", lambda: MAC_ADDRESSES):
        yield


def error_code(body):
    try:
        return (json.loads(body or b"{}").get("error") or {}).get("code")
    except (json.JSONDecodeError, UnicodeDecodeError, AttributeError):
        return None


def error_message(body) -> str:
    """`error_code`'s other half — the sentence a person reads, for the cases that assert on it."""
    try:
        return str((json.loads(body or b"{}").get("error") or {}).get("message") or "")
    except (json.JSONDecodeError, UnicodeDecodeError, AttributeError):
        return ""

# -------------------------------------------------- the printed-code profiles (D21, D25)


RIFTBOUND_EXPORT = (
    REPO_ROOT / "fixtures" / "riftbound_export_untouched.csv"
)


def _live_export_bytes(quantities: Dict[str, int], unpriced: Sequence[str] = ()) -> bytes:
    """A live export (My Pricing shape) holding the seam rows at these `Total Quantity`s.

    EACH ROW ASKS ITS OWN MARKET PRICE (round 8). The fixture's catalogue row carries
    Articuno at 25.9900, the join's own figure, and a live row at a price the plan does not list
    at is a move of live copies the button must name (`pipeline/sendguard.py:live_moves`). A
    blank price is a move too (R7-4). The seam run lists at market, so a case about quantities
    moves nothing; a case about prices uses `_live_export_priced`. A SKU in `unpriced` asks no price."""
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    by_sku = source.by_sku()
    if any(sku not in by_sku for sku in quantities):
        # A SKU of another game rides the same export: TCGplayer's header is one for every game.
        by_sku = {**tcgcsv.read_export(RIFTBOUND_EXPORT).by_sku(), **by_sku}
    rows = [
        dict(
            by_sku[sku],
            **{
                tcgcsv.LIVE_QUANTITY_COLUMN: str(quantity),
                tcgcsv.PRICE_COLUMN: "" if sku in unpriced else str(by_sku[sku].get(tcgcsv.MARKET_PRICE_COLUMN) or ""),
            },
        )
        for sku, quantity in quantities.items()
    ]
    path = Path(tempfile.mkdtemp()) / "live.csv"
    tcgcsv.write_csv(path, source.header, rows)
    return path.read_bytes()

_M_PRICE_LIVE1 = "nothing to send: 1 card needs a price first, and TCGplayer already holds every copy of 1 card"


# ------------------------------------------------------------------------------- the wire
#
# D319 (one retry home): every network call retries through `pipeline/net.py`. The cases that
# prove it script the network BELOW every way this repo opens a connection.
#
# THE STUB SITS ON `urllib.request.OpenerDirector.open`, THE CLASS METHOD, AND NOT ON THE MODULE'S
# `urlopen`. `match.fetch_bytes` and `match.download_model` bind `urlopen` as a default argument
# when they are defined, so a module-level patch never reaches them. `portal_http.send` builds its
# own `build_opener(NoRedirect)`. All three paths end at this one method. A case never passes
# `opener=` or `attempts=` to a caller, so it survives the builder dropping either.
#
# A SOCKET OR A NAME LOOKUP IS REFUSED FOR THE LENGTH OF EACH CASE. A path that bypassed the stub
# would reach a real host, so it raises instead and is counted in `Wire.leaks`. `time.sleep` is
# replaced by a recorder, so a retry pause is read from `Wire.pauses` and never spent.


class WireResponse:
    """A 2xx answer, as `OpenerDirector.open` hands one back."""

    def __init__(self, url: str, status: int, body: bytes, headers) -> None:
        self.url, self.status, self.code, self.reason, self.msg = url, status, status, "OK", "OK"
        self.headers = wire_headers(headers)
        self._body = io.BytesIO(body)

    def read(self, amt=None) -> bytes:
        return self._body.read() if amt is None else self._body.read(amt)

    def getcode(self) -> int:
        return self.status

    def geturl(self) -> str:
        return self.url

    def info(self):
        return self.headers

    def close(self) -> None:
        return None

    def __enter__(self) -> "WireResponse":
        return self

    def __exit__(self, *exc_info) -> None:
        return None


def wire_headers(headers) -> email.message.Message:
    """Case-insensitive headers, which is what a real response carries."""
    message = email.message.Message()
    for name, value in dict(headers or {}).items():
        message[name] = value
    return message


class Wire:
    """The scripted network. `steps` answer the requests in order, and the last one repeats.

    A step is an exception instance (raised), an `int` (an HTTP error, no body), `bytes` (a 200
    with that body), `(status, body)`, `(status, body, headers)`, or a function of the URL that
    returns any of those. `requests` holds one dict per request that reached the stub: `method`,
    `url`, `data`, `timeout` and `headers`. `pauses` holds each `time.sleep` asked for."""

    RUNAWAY = 40

    def __init__(self, steps) -> None:
        self.steps = list(steps) or [b""]
        self.requests: list = []
        self.pauses: list = []
        self.leaks: list = []

    def answer(self, fullurl, data, timeout):
        if isinstance(fullurl, str):
            url, method, body, headers = fullurl, "POST" if data is not None else "GET", data, {}
        else:
            url, method = fullurl.full_url, fullurl.get_method()
            body = data if data is not None else fullurl.data
            headers = {name.lower(): value for name, value in fullurl.header_items()}
        self.requests.append({"url": url, "method": method, "data": body, "timeout": timeout, "headers": headers})
        if len(self.requests) > self.RUNAWAY:
            raise AssertionError(f"runaway: more than {self.RUNAWAY} requests, so something retries without a limit")
        step = self.steps.pop(0) if len(self.steps) > 1 else self.steps[0]
        if callable(step):
            step = step(url)
        if isinstance(step, BaseException):
            raise step
        if isinstance(step, int):
            step = (step, b"")
        elif isinstance(step, bytes):
            step = (200, step)
        status, payload, *rest = step
        headers_out = rest[0] if rest else None
        if status < 300:
            return WireResponse(url, status, payload, headers_out)
        raise urllib.error.HTTPError(url, status, "simulated", wire_headers(headers_out), io.BytesIO(payload))


def fresh_hosts() -> None:
    """Forgets every host's failure count and pause: the retry home's one state."""
    from pipeline import pricehistory

    try:
        from pipeline import net
    except ImportError:
        net = None
    hosts = getattr(net, "_HOSTS", None)
    if hosts is not None:
        hosts.clear()
    clear = getattr(pricehistory, "_clear_host_pauses", None)
    if clear is not None:
        clear()


@contextmanager
def scripted_wire(*steps):
    """A `Wire` for the length of the block. Every host starts, and ends, with no failures.

    ONLY THE CALLING THREAD IS SCRIPTED. T7 runs in one process, and a server thread an earlier check
    left running must neither be refused a socket nor have its sleeps counted as a retry pause."""
    wire = Wire(steps)
    owner = threading.get_ident()
    real_open, real_sleep = urllib.request.OpenerDirector.open, time.sleep

    def fake_open(opener, fullurl, data=None, timeout=socket._GLOBAL_DEFAULT_TIMEOUT):
        if threading.get_ident() != owner:
            return real_open(opener, fullurl, data, timeout)
        return wire.answer(fullurl, data, timeout)

    def pause(seconds):
        if threading.get_ident() != owner:
            return real_sleep(seconds)
        wire.pauses.append(seconds)

    def refusing(original):
        def guard(*args, **kwargs):
            if threading.get_ident() != owner:
                return original(*args, **kwargs)
            wire.leaks.append(1)
            raise AssertionError("a wire case reached a real socket or a name lookup")
        return guard

    fresh_hosts()
    try:
        # stderr is silenced because the retry home prints one line per lost call and per pause.
        with redirect_stderr(io.StringIO()), \
                mock.patch.object(urllib.request.OpenerDirector, "open", fake_open), \
                mock.patch.object(time, "sleep", pause), \
                mock.patch.object(socket, "getaddrinfo", refusing(socket.getaddrinfo)), \
                mock.patch.object(socket, "create_connection", refusing(socket.create_connection)), \
                mock.patch.object(socket.socket, "connect", refusing(socket.socket.connect)):
            yield wire
    finally:
        fresh_hosts()


def attempt(fn):
    """`(answer, None)`, or `(None, the exception it raised)`. The exception IS what a case reads."""
    try:
        return fn(), None
    except Exception as caught:  # noqa: BLE001
        return None, caught


def net_cases(checks: Checks, cases) -> None:
    """Runs `(label, body)` cases against `pipeline.net`. `body(net)` returns `(passed, detail)`.

    IMPORTED HERE, NEVER AT THE TOP OF A T7 MODULE: on a tree with no `pipeline/net.py` a top-level
    import would take the whole of T7 down, and every check in it would be red for the wrong reason.
    Instead each case is one FAIL line that says what is missing, so the red record names every case."""
    try:
        from pipeline import net
    except ImportError:
        net = None
    for label, body in cases:
        if net is None:
            checks.ok(False, label, "pipeline/net.py does not exist yet")
            continue
        passed, detail = attempt_case(body, net)
        checks.ok(passed, label, detail)


def attempt_case(body, net) -> Tuple[bool, str]:
    try:
        return body(net)
    except Exception as caught:  # noqa: BLE001
        return False, f"raised {type(caught).__name__}: {caught}"
