"""The store of record is one SQLite file, and a session is one transaction (D88).

    inventory/
      store.sqlite          MASTER. Every table below, in one file, written in one
                            transaction per `Store.write()`.
      store.sqlite-wal      SQLite's write-ahead log, beside it. Never touch either by hand
      store.sqlite-shm      while a server is up; both are the database.
      legacy-json/          the five JSON files and history.jsonl this store was migrated
                            FROM, moved here whole on the first open and never read again.
                            They are the reversible export D10's v1->v2 treatment asks for.

WHY A DATABASE, WHEN THE FILES WERE ATOMIC. Each JSON file was replaced atomically on its
own and the SET of five was not one transaction — `store/session.py` said so in its header
for a week and called closing it "a decision nobody has argued". A kill between two
`write_json` calls left the inventory saying one thing and a queue that was meant to move
with it saying another, and the exposure was Ctrl-C frequency rather than theoretical.
`BEGIN IMMEDIATE ... COMMIT` over every table is what closes it, and nothing narrower
does. The write cost D88 measured — every capture re-serialising and fsyncing the whole
store, crossing the feeder's cadence at ~48,000 cards — is the second argument, and it is
second on purpose: write-behind would have fixed that alone, at the cost of durability on
data that names photographs nothing can regenerate.

ONE PAYLOAD COLUMN PER ROW, WITH A FEW INDEXED COLUMNS BESIDE IT. Every record is stored
whole as JSON text in `payload`, exactly the dict `asdict` produces, so the dataclasses
under `store/` gain and lose fields the way they always have — `Inventory.parse` filters
on `__annotations__` and this file never has to learn a field's name. The indexed columns
(`box`, `idx`, `sku`, `capture_id`, `state`...) are DERIVED from the object at write time
by each `TableSpec.columns`, so they cannot disagree with the payload, and they are what
`Rows.where`/`select` filter on and what a person queries with the `sqlite3` CLI:

    sqlite3 inventory/store.sqlite "select key, name, state from cards where box = 3"
    sqlite3 inventory/store.sqlite "select payload from events where position = '3/17'"

THE FLOCK STAYS, AND THE TRANSACTION IS INSIDE IT. `files.exclusive` guards more than these
tables: callers unlink photographs, rename sidecars and upsert `codes.jsonl` inside
`Store.write()` on the strength of that lock, and none of that is in a table. So the lock
is still the store-wide writer's lock, and the transaction is what makes the tables' part
of a session all-or-nothing. `busy_timeout` mirrors `LOCK_TIMEOUT_SECONDS` for the one
contention the flock cannot see, a checkpoint.

WAL, `synchronous=FULL`. Readers never block the writer and the writer never blocks a
reader, which is what lets `Store.read()` stay lock-free; FULL keeps the durability the
per-file fsync had — every commit reaches the disk before the request answers — measured
rather than assumed, and the number is in D88.

THE LEGACY IMPORT RUNS ONCE, ON THE FIRST OPEN, UNDER THE LOCK, AND MOVES THE FILES ASIDE.
It is lossless — `Inventory.parse` (which still carries the v1->v2 card-state migration)
reads the file exactly as `Store.read()` used to, and every record lands as a row — and it
is REVERSIBLE: delete `store.sqlite*` and move `legacy-json/*` back up one level, and the
store is byte-for-byte what it was. A legacy file beside a live database is NEVER read as
a fallback (D86's rule): `make status` reports one, this module ignores it.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import shutil
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, Iterator, List, Optional, Sequence, Tuple

from store import files
from store.rows import Rows, payload_text

DB_NAME = "store.sqlite"
LEGACY_DIRNAME = "legacy-json"
RECEIPT_NAME = "MIGRATED.json"
MIGRATIONS_DIRNAME = "migrations"
BOX_ID_RECEIPT = "box-ids.json"
CARD_ID_RECEIPT = "card-ids.json"
# The `meta` key holding `Inventory.box_ids_issued` (D145).
BOX_IDS_ISSUED = "box_ids_issued"
# D172's three `meta` keys. `CARD_IDS_SEEDED` is how a reader tells "this store has been
# through the naming" from "this store has no names yet", which is the distinction a bare
# count of NULLs cannot make. `CARD_ID_SOURCES` is the census — which rung of the ladder
# named how many cards — and it is the field that keeps `disk: 0` from ever reading as "no
# photograph needed hashing". `PHOTOS_RELOCATED` is the gate on the legacy photograph
# address: while it is unset `store/photos.find` still looks there, and once it is set the
# old address is never consulted again.
CARD_IDS_SEEDED = "card_ids_seeded"
CARD_ID_SOURCES = "card_id_sources"
PHOTOS_RELOCATED = "photos_relocated"
# The background reader's switch (`identify/sweep.py`): "on" or absent. A store row, not a device
# key, because it is a fact about this store and not about the browser that flipped it.
MATCH_SWEEP = "match_sweep"
# The `meta` key holding `Ledger.synced_at`, when the last complete order sync ended.
ORDERS_SYNCED_AT = "orders_synced_at"
# The `meta` key holding `Ledger.sync_unread`, the held orders that sync could not read.
ORDERS_SYNC_UNREAD = "orders_sync_unread"
# The `meta` key holding when the live export of the last `reconcile --live --write` was taken. A check that
# changes no figure moves no listing's `live_as_of`, so the listings alone cannot date it.
# `live_checked_at:<sku>` holds the same for each SKU that export had a row for.
LIVE_CHECKED_AT = "live_checked_at"
# FIVE, FOR THE SAME REASON FOUR WAS. `docs/specs/stable-card-id.md` §5's warning about a
# concurrent step landing under one number applies to every schema bump since, not only the
# one it was written about — so this one is claimed the same way: added as its own step,
# never folded into an `if` another branch is also writing. D189's `readings` and
# `readings_sources` tables are the purest additive step there is (`_add_readings`'s own
# docstring), exactly `_add_submissions`'s case one version up.
#
# SIX, FOR D192. AN INDEX ALONE IS
# NOT A FREE ADDITION ON AN EXISTING STORE: adding a tuple to `_INDEXES` only reaches
# `_ensure_schema`'s NEW-STORE branch — a store already stamped at `SCHEMA_VERSION` takes the
# `_repair` branch and returns before that loop ever runs, so the index would silently never
# exist on any store that predates this change, including the owner's real one. Measured:
# `EXPLAIN QUERY PLAN` on `Rows.top`'s query, before this step, against a store re-opened at
# the CURRENT schema version, reads `SCAN cards` / `USE TEMP B-TREE FOR ORDER BY` — the exact
# O(table) sort that `Rows.top` and `Rows.descending` exist to avoid.
#
# SEVEN, FOR THE SEARCH INDEX. The per-box index reached 6 first (see the paragraph above
# and D192), so this step renumbers its own — the D140 rule for decision ids, applied to schema versions, and the
# same shape `store/db.py`'s own 3->4 comment already names as precedent. `_add_search_index`
# builds the FTS5 index that replaces `do_search`'s O(cards) walk.
#
# EIGHT, FOR D213. `_add_set_columns` adds
# `set_name` and `rarity` to `cards` and sweeps the 99 `UNL` rows from 2026-08-29 to
# `Unleashed` — the DDL and the sweep, which cost nothing to run on every open. Filling the
# two new columns for cards the store already holds is a SEPARATE, re-runnable step
# (`./banchi cards identity --write` since identity-follows-sku.md, which retired
# `cards variants`), never bound to a schema version: its answer depends on what the `skus`
# table holds, which grows from one run to the next, and a migration that ran once at open
# time could never re-answer a card whose export arrived later.
#
# NINE, FOR D219 (`docs/specs/sales-plan.md` §4). `_add_price_history`
# adds `price_history` and `price_history_sources` — the same purely-additive shape
# `_add_readings` used at 5, two tables nothing older has. `banchi archive sweep --write`
# is the only writer, and an upgraded store's archive is correctly empty until the first
# press: the source's own 357-day window means there was nothing this build could have
# captured before this table existed either.
#
# TEN, FOR D243. `_add_price_postings` adds `price_postings` — one row per
# SKU per press that actually wrote a `TCG Marketplace Price` into a file, never cleared and
# never updated (see `store/postings.py`'s module docstring for why this one can never be an
# upsert the way `price_history` and `readings` correctly are). Built like `events` rather
# than through `TABLES`/`TableSpec`: an autoincrement id and a raw `INSERT`, because the
# `Rows` framework's flush is delete-then-upsert BY KEY, which is exactly the operation this
# table must never perform. An upgraded store's ledger is correctly empty until the first
# `emit` or `reprice apply --write` after the upgrade — nothing before this table existed is
# recoverable, which is the argument for landing it now rather than later.
#
# ELEVEN, FOR LANE 0 OF `docs/specs/identity-follows-sku.md` (owner's ruling, 2026-09-24:
# "yes I'd been saying we build this"). `_add_skus` adds two things at once, deliberately one
# step: `skus` — one row per TCGplayer Id this repo has ever read out of a cached export, the
# six fact cells verbatim plus the split `Condition` cell, never cleared and never fully
# replaced (`store/skus.py`'s own argument, `price_history`'s shape and not `readings`'s) —
# and `cards.identity_source`, an inert `TEXT` column `_add_set_columns`'s own precedent: it
# defaults to NULL and this step does not fill it, because filling it is `Inventory.bind_sku`
# (a later lane), never a migration bound to `SCHEMA_VERSION`. An upgraded store's `skus`
# table is correctly empty until the first `banchi skus adopt --write`, which — unlike
# `price_history` — can answer for every export this machine has ever cached, because none of
# them ages out the way the live price-history endpoint's own window does.
# TWELVE, FOR `D273` (round 2). It was ELEVEN on its own branch,
# and main's identity lane took ELEVEN first, so it moved up one. `_add_send_claims` adds
# `send_claims` — D174's claim shape over a send to TCGplayer instead of a read at Anthropic
# (`store/sendclaims.py`). Purely additive, `_add_submissions`'s case exactly: a table nothing
# older has, so there is nothing to backfill, and an empty claim table is the correct state
# for an upgraded store because a claim protects a press that is happening NOW.
#
# THIRTEEN, FOR THE ORDER KEY (D294, the owner's ruling "A key on each card"). `_add_card_order`
# adds `cards.ord`, a REAL, and gives every card the key its index already is, in the column
# and in the payload. So every box reads in today's order, and every stored divider (an index)
# is already a key. Idempotent: a card that has a key keeps it.
#
# FOURTEEN, FOR D219 (amended 2026-09-28). `_add_price_history_summary` adds
# `price_history_summary` and BUILDS it once from `price_history`, under the lock, inside the
# upgrade transaction. It is a derived table, so unlike the additive steps above it has rows
# to backfill: an archive with no summary would read as empty to Holdings.
#
# FIFTEEN, FOR D320 (My Slabs, `docs/specs/my-slabs.md` section 6). `_add_slabs` adds `slabs`,
# `slab_snapshots`, `slab_sales` and `slab_sale_links` (`store/slabs.py`). Purely additive, `_add_readings`'s case
# exactly: four tables nothing older has, so there is nothing to backfill, and an empty set
# is the correct state for an upgraded store because no slab was ever read before.
# SIXTEEN, FOR THE DAILY TCGCSV READ (`store/dailyprices.py`). `_add_daily_prices` adds `daily_prices` and
# `daily_price_updates`: `_add_slabs`'s case, tables nothing older has. An upgraded store's history starts empty
# because the source's past days are withdrawn and no build could have read them.
# NO VERSION FOR `cards_run` AND `events_event`. `_add_run_event_indexes` creates them
# (`cards.select(run=...)`, `events_named`) in `_upgrade` on every upgrade and in
# `_ensure_run_event_indexes` on every open at the current version, so a store stamped 14
# gains them without a bump, which `harness/tests/t7/send_markdown.py` pins at 15.
SCHEMA_VERSION = 16

# The six files a legacy store is made of, and the one that is a log rather than a document.
LEGACY_INVENTORY = "inventory.json"
LEGACY_CACHE = "identifications.json"
LEGACY_REVIEW = "review.json"
LEGACY_PARKED = "parked.json"
LEGACY_ORDERS = "orders.json"
LEGACY_HISTORY = "history.jsonl"
LEGACY_FILES = (
    LEGACY_INVENTORY,
    LEGACY_CACHE,
    LEGACY_REVIEW,
    LEGACY_PARKED,
    LEGACY_ORDERS,
    LEGACY_HISTORY,
)

# Table -> fields a `select` also reads out of `payload`, in the same statement, so a caller that
# needs them for every row builds no object. They are not columns: none can filter a query.
PAYLOAD_FIELDS: Dict[str, Tuple[str, ...]] = {"cards": ("read_name", "bound_by")}

# Table -> indexed columns. The `payload` column and the key are implied. Column VALUES come
# from each dataclass module's `TableSpec.columns`; this is only the DDL's word for them.
TABLES: Dict[str, Tuple[str, ...]] = {
    "cards": (
        "box", "idx", "state", "sku", "condition", "capture_id", "name", "number", "game",
        "set_hint", "run", "captured_at", "state_at", "cid",
        # D213: the catalogue's own answer,
        # written at the moment a SKU is committed and never a live join. `set_name` and not
        # `set` — SQLite's own `UPDATE ... SET` grammar cannot take an unquoted column
        # literally spelled `set` (see `store/master.py:Card.set_name`).
        "set_name", "rarity",
        # STORE-SCALING ITEM 8: the composition and screen forms of the card's number,
        # reused rather than re-derived so the FTS5 index (and any other reader) sees
        # exactly what `pipeline/join.py:join_key`/`display_number` compose — see
        # `store/master.py:_card_columns`.
        "number_key", "number_display",
        # LANE 0 OF `docs/specs/identity-follows-sku.md`: `sku` (`identity`) vs `read`
        # (`evidence`) — inert until a later lane's `Inventory.bind_sku` writes it. See
        # `_add_skus`'s comment above `SCHEMA_VERSION`.
        "identity_source",
        # D294: the card's order key in its box. REAL, see `_REAL`.
        "ord",
    ),
    # No `state` since `D299`. A store made before keeps the column,
    # unread and unwritten; `_open_every_box` empties it.
    "boxes": ("box", "bid", "name"),
    "listings": ("condition", "pushed", "staged", "live"),
    "identifications": ("photo_sha256", "cleared_by_human", "at"),
    "queues": ("box", "idx", "reason", "cleared_by_human", "first_seen"),
    "orders": ("source", "number", "status"),
    "fulfilment": (),
    # D326: the TCGTracking labels, one row per TCGplayer order number. Added WITHOUT a version bump:
    # see `_add_labels`.
    "labels": ("pdf_token",),
    # D174: the cards a live run has claimed and is about to pay to read.
    # `keys` is the claim itself and is NOT a column — it is a set, and a column holds one
    # value; the intersection is computed in Python over the handful of live rows, which is
    # what `Submissions.live` keeps small by filtering on the `state` column first.
    "submissions": ("pid", "state", "started_at", "run"),
    # `D273`: the SKUs a press to TCGplayer is sending, held until
    # its outcome is known (`store/sendclaims.py`). `skus` is the claim itself and, like
    # `submissions.keys`, is not a column.
    "send_claims": ("pid", "state", "started_at", "kind"),
    # D189: the market reading `banchi readings adopt --write` last read for
    # each SKU, one row per SKU. `store/readings.py` is the module; `pipeline/readings.py`
    # is the two-source walk that fills it.
    "readings": ("market", "at", "source", "kind"),
    # The accounting beside it: one row per file that walk read, keyed `kind:name` — see
    # `store/readings.py:_source_key` for why `kind` is part of the key.
    "readings_sources": ("kind", "name", "at", "skus"),
    # D219: one row per (sku, range, start), NEVER cleared — see
    # `store/pricearchive.py`'s module docstring for why the key carries `range` and not
    # `width_days`, and why this table is never a full replace.
    "price_history": (
        "sku", "product_id", "range", "width_days", "start", "market", "quantity",
        "transactions", "low", "high", "at",
    ),
    # D219 (amended 2026-09-28): one row per (sku, range) holding that range's buckets as
    # Holdings reads them. Derived from `price_history` by `PriceArchive.upsert`, in the same
    # transaction — see `store/pricearchive.py:Summary`.
    "price_history_summary": ("sku", "range"),
    # One row per range last swept — see `store/pricearchive.py:Source`.
    "price_history_sources": ("range", "at", "requested", "answered", "refused"),
    # LANE 0 OF `docs/specs/identity-follows-sku.md` §3.2: one row per TCGplayer Id this
    # repo has ever read out of a cached export, NEVER CLEARED and never fully replaced —
    # see `store/skus.py`'s module docstring.
    "skus": (
        "product_line", "set_name", "product_name", "number", "rarity", "condition",
        "grade", "printing", "first_seen", "last_seen", "source",
    ),
    # D320: the My Slabs tables, see `store/slabs.py`. `slab_sales` is never cleared.
    "slabs": ("cert", "grader", "profile_id", "added"),
    "slab_snapshots": (
        "cert", "grader", "day", "cl_value", "cl_confidence", "estimated_value",
        "estimated_confidence", "last_sale_price",
    ),
    "slab_sales": ("date",),
    "slab_sale_links": ("slab",),
    # `store/dailyprices.py`: TCGCSV's current prices, one row per (product, printing, source day), never
    # cleared, and the accounting of which source updates were read whole.
    "daily_prices": ("product_id", "sub_type", "day", "group_id", "updated"),
    "daily_price_updates": ("updated", "day", "finished", "at"),
}

# Columns stored as REAL. `ord`, the order key (D294), is a fraction, and TEXT affinity would
# store it as a string and sort `10.0` before `9.0`.
_REAL = {"ord"}

_INTEGER = {
    "box", "bid", "idx", "pushed", "staged", "live", "cleared_by_human", "pid", "at", "skus",
    "product_id", "width_days", "quantity", "transactions", "requested", "answered", "refused",
    "first_seen", "last_seen", "cl_confidence", "estimated_confidence", "group_id", "finished",
}

_INDEXES = (
    ("cards", "box"), ("cards", "sku"), ("cards", "capture_id"), ("cards", "state"),
    ("cards", "idx"),
    # D192: the newest-first reads, `ORDER BY captured_at DESC` (`SqliteSource.top`, and
    # `SqliteSource.descending` for Home's hero deck), are an index scan rather than a
    # sort-the-whole-table, or each would be exactly the O(store) cost the item exists to
    # remove. `_ensure_schema` creates it with `CREATE INDEX IF NOT EXISTS` at connect, so an
    # existing store gets it with no migration and no schema version bump.
    ("cards", "captured_at"),
    # D213: "it becomes a facet later" —
    # a filter over `set_name` is the next thing this column exists for, and an index scan
    # over it rather than a table scan is the same argument `captured_at`'s own entry makes.
    ("cards", "set_name"),
    ("queues", "box"),
    ("events", "position"),
    # `events_named`'s `WHERE event IN (...)` and `_on_hand_by_run`'s `cards.select(run=...)`:
    # created at connect with `IF NOT EXISTS`, so an existing store gets them with no migration.
    ("events", "event"),
    ("cards", "run"),
    ("boxes", "bid"),
    ("submissions", "state"),
    ("send_claims", "state"),
    # D219: `PriceArchive.for_sku` filters on `sku`, and a table this
    # never deletes from grows without bound, so a scan-per-lookup would only get worse.
    ("price_history", "sku"),
    # `PriceArchive.holding_of`'s lookup (Holdings): one indexed read per on-hand SKU.
    ("price_history_summary", "sku"),
    # D320: `Slabs.snapshots_for` filters on the slab's cert.
    ("slab_snapshots", "cert"),
    # D320: `Slabs.sales_for` reads one slab's links by key, never a scan of `slab_sales`.
    ("slab_sale_links", "slab"),
    # D326: `GET /shipping/labels/<pdf_token>/pdf` reads one label row by its token, never a scan of `labels`.
    ("labels", "pdf_token"),
)

# D172'S TWO INDEXES, DELIBERATELY NOT IN `_INDEXES` BECAUSE NEITHER IS A PLAIN ONE.
#
# `cards_cid` is UNIQUE, and that uniqueness is what makes the photograph's path safe: the
# path is a pure function of the name (`store/photos.py`), so two cards being unable to hold
# one name is two cards being unable to compose one filename. It is also what makes a
# `cid -> (box, idx)` lookup an index probe — measured at 4.0 us, `EXPLAIN` reporting
# `SEARCH cards USING INDEX cards_cid (cid=?)`.
#
# `cards_cid_missing` is PARTIAL, and the `WHERE` clause is the whole point: it indexes only
# the rows that have lost their name, so it holds NOTHING on a healthy store and "is anything
# unnamed?" costs one empty probe rather than a scan of every card. That is what lets
# `_repair` run on every open without the cost `_ensure_schema`'s docstring warns about.
_CID_INDEXES = (
    "CREATE UNIQUE INDEX IF NOT EXISTS cards_cid ON cards(cid)",
    "CREATE INDEX IF NOT EXISTS cards_cid_missing ON cards(key) WHERE cid IS NULL",
)

# D243. Shaped like `events`'s own DDL and not like `TABLES`'s —
# autoincrement id, one raw `INSERT`, never an `UPDATE` or a `DELETE` anywhere in this
# module — because `store/postings.py`'s whole argument is that this table must never be
# reachable through `Rows`'s delete-then-upsert-by-key flush. See that module's docstring.
_PRICE_POSTINGS_DDL = (
    "CREATE TABLE IF NOT EXISTS price_postings (id INTEGER PRIMARY KEY AUTOINCREMENT, "
    "at INTEGER NOT NULL, sku TEXT NOT NULL, price TEXT NOT NULL, source TEXT NOT NULL, "
    "run TEXT, replaced TEXT)"
)


def path(directory: Path) -> Path:
    return Path(directory) / DB_NAME


def legacy_dir(directory: Path) -> Path:
    return Path(directory) / LEGACY_DIRNAME


def legacy_present(directory: Path) -> List[str]:
    """The legacy JSON files sitting in `directory` itself — not in `legacy-json/`."""
    return [name for name in LEGACY_FILES if (Path(directory) / name).is_file()]


# --------------------------------------------------------------------------- schema


def _ddl(table: str, columns: Sequence[str]) -> str:
    typed = ", ".join(
        f"{name} {'INTEGER' if name in _INTEGER else 'REAL' if name in _REAL else 'TEXT'}"
        for name in columns
    )
    if table == "queues":
        return (
            f"CREATE TABLE IF NOT EXISTS {table} (queue TEXT NOT NULL, key TEXT NOT NULL, "
            f"{typed}, payload TEXT NOT NULL, PRIMARY KEY (queue, key))"
        )
    body = f"key TEXT PRIMARY KEY, {typed}, " if columns else "key TEXT PRIMARY KEY, "
    return f"CREATE TABLE IF NOT EXISTS {table} ({body}payload TEXT NOT NULL)"


def _stored_version(conn: sqlite3.Connection, seen: Optional[set] = None) -> Optional[int]:
    """The schema version this file was last stamped with, or None for an empty file.

    None and 0 are different answers: None is "no tables here yet, create them", and any
    integer is "these tables exist and may need an upgrade". An unreadable stamp reads as
    version 0, which routes it through every upgrade step — the safe direction, since each
    step below is written to be a no-op against a file that already has its column.

    `seen`, when given, is filled with which of `meta`, `cards_run`, `events_event` and `labels`
    exist: the one catalogue read answers all four, so the open pays no extra statement for them.
    """
    names = {
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE name IN ('meta', 'cards_run', 'events_event', 'labels')"
        )
    }
    if seen is not None:
        seen |= names
    if "meta" not in names:
        return None
    stored = conn.execute("SELECT value FROM meta WHERE key = 'schema'").fetchone()
    if stored is None:
        return 0
    try:
        return int(stored[0])
    except (TypeError, ValueError):
        return 0


def _ensure_schema(
    conn: sqlite3.Connection,
    *,
    directory: Optional[Path] = None,
    locked: bool = False,
) -> None:
    """Create the tables once, and upgrade them when this build's schema has moved on.

    A READ-ONLY CHECK ON EVERY LATER OPEN, and that matters: `Store(snapshot.directory)
    .history()` opens a second connection inside a write session, and a DDL or an
    `INSERT OR IGNORE` here would be a second writer waiting on the first until
    `busy_timeout` — measured as a 30-second stall on the first sale T7 recorded after D88.
    So the version check comes first and every other statement is behind it.

    AN UPGRADE TAKES THE STORE LOCK, exactly as `_import_legacy` does and for the same
    reason: it is a write, it can be reached from `Store.read()` — the first read after a
    `git pull` is the ordinary case — and two processes discovering the same pending upgrade
    at once must not both run it. `locked=True` says the caller already holds it.
    """
    seen: set = set()
    stored = _stored_version(conn, seen)
    if stored is not None and stored > SCHEMA_VERSION:
        # A NEWER BUILD WROTE THIS FILE, AND WITHOUT THIS THE OLDER BUILD WINS SILENTLY.
        # Measured on a copy stamped 3 and opened with a build that knew 2: the read
        # SUCCEEDED — 2,535 cards — and the stamp was rewritten DOWN to 2 on the way
        # through, by the two statements below (`stored != SCHEMA_VERSION` reaches
        # `_upgrade`, whose every `if stored < n` is false, and whose last statement is an
        # unconditional `INSERT OR REPLACE` of the stamp). From that moment the file is a
        # schema-2 store carrying schema-3 columns, and every ordinary write STRIPS the
        # fields this build does not declare — one row at a time, with no error, because
        # `Inventory.parse` filters on `__annotations__` and `upsert` names only this
        # build's `column_names`. Measured: 2535 → 2534 cards carrying a `cid` after one
        # `set_state`, and a UNIQUE index does not object because SQLite NULLs are never
        # duplicates.
        #
        # THE REFUSAL IS AT THE OPEN AND NOT AT THE WRITE, which is a deliberate choice and
        # `docs/specs/stable-card-id.md` §0.6 hazard 2 is the argument: once per process,
        # loud, before any card exists — rather than once per capture, where a refusal is a
        # 500 on `POST /capture` with the physical card already in the drawer.
        raise files.StoreError(
            (
            f"The store was written by a newer version of Banchi (data version {stored}) than this one (data version {SCHEMA_VERSION}), so it was not opened. "
            "This older version strips every field it does not know, one card at a time, so opening it anyway would damage the cards. "
            "Update this copy of Banchi on the Mac to the latest version, then try again."
        )
        )
    if stored == SCHEMA_VERSION:
        _ensure_run_event_indexes(conn, seen, directory=directory, locked=locked)
        _ensure_labels(conn, seen, directory=directory, locked=locked)
        _repair(conn, directory=directory, locked=locked)
        return
    if stored is not None:
        _upgrade(conn, stored, directory=directory, locked=locked)
        return
    for table, columns in TABLES.items():
        conn.execute(_ddl(table, columns))
    conn.execute(
        "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, "
        "at TEXT, event TEXT, position TEXT, payload TEXT NOT NULL)"
    )
    conn.execute(_PRICE_POSTINGS_DDL)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS price_postings_sku ON price_postings(sku)"
    )
    conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    for table, column in _INDEXES:
        conn.execute(f"CREATE INDEX IF NOT EXISTS {table}_{column} ON {table}({column})")
    # THE FRESH PATH CREATES D172'S INDEXES TOO, AND MISSING THIS WOULD HAVE BEEN SILENT.
    # `_upgrade`'s `ALTER` never runs here — this branch stamps `SCHEMA_VERSION` directly —
    # so without these two statements every worktree, the demo seed and all nine harness
    # tests would exercise a schema the owner's store does not have: no UNIQUE on the name,
    # and no partial index for `_repair` to probe.
    for statement in _CID_INDEXES:
        conn.execute(statement)
    # THE FRESH PATH BUILDS THE SEARCH INDEX TOO, FOR THE SAME REASON THE TWO STATEMENTS
    # ABOVE DO. `_upgrade`'s `ALTER`/`CREATE VIRTUAL TABLE` steps never
    # run here — this branch stamps `SCHEMA_VERSION` directly — so without this call
    # `cards_fts` would not exist on any newly created store: every worktree, the demo seed,
    # and every harness test that starts from an empty store, and `do_search` would raise
    # `no such table: cards_fts` on its first query. Cheap here: the table has no rows yet,
    # so `_add_search_index`'s backfill loop and its `rebuild` are both no-ops — only the DDL
    # (the table and its three triggers) actually does anything.
    _add_search_index(conn)
    # THE FRESH PATH BUILDS THE SKU TABLE'S INDEX AND VIEWS TOO, FOR THE SAME REASON THE TWO
    # STEPS ABOVE DO (lane 0, identity-follows-sku.md §3.2). `_upgrade`'s `if stored < 11`
    # never runs here — this branch stamps `SCHEMA_VERSION` directly, and the `skus` table
    # itself already came out of the `TABLES` loop above — so without this call the composite
    # index and the two product-layer views would not exist on any newly created store.
    # Cheap: the table has no rows yet.
    for statement in _SKU_INDEXES:
        conn.execute(statement)
    for statement in _SKU_VIEWS:
        conn.execute(statement)
    conn.execute(
        "INSERT OR IGNORE INTO meta (key, value) VALUES ('schema', ?)", (str(SCHEMA_VERSION),)
    )


def _upgrade(
    conn: sqlite3.Connection,
    stored: int,
    *,
    directory: Optional[Path] = None,
    locked: bool = False,
) -> None:
    """Bring a store built by an older build up to `SCHEMA_VERSION`, under the store lock.

    ONE STEP PER VERSION, IN ORDER, AND EVERY STEP IS ADDITIVE. Nothing here drops a column,
    rewrites a payload's existing key or removes a row, so an upgrade cannot lose data and a
    half-applied one is repaired by running it again — which is what a crash between the step
    and the stamp leaves behind, and why each step is written to be a no-op on a file that
    already has its column.

    THE STAMP IS THE LAST STATEMENT IN THE TRANSACTION, never a separate commit. A file
    stamped 2 whose boxes have no ids would be a store this function would then refuse to
    look at again.
    """
    directory = Path(directory) if directory is not None else None
    # THE CORPUS IS HASHED BEFORE THE LOCK IS TAKEN, AND THAT IS THE DESIGN RATHER THAN AN
    # OPTIMISATION. `docs/specs/stable-card-id.md` §0.6 hazard 1: this step runs on the first
    # `Store.read()` after a `git pull`, `make launch-agent` keeps the capture server alive at
    # login over the owner's real store, and 2.68-3.00 s of hashing 4.45 GB with the flock
    # held is ~5 captures arriving against `WRITE_SLOTS = 4` at the feeder's measured
    # 623 ms cadence. A capture lost mid-feeder leaves a physical card in the drawer with no
    # record, which renumbers every card behind it — silent, and physical. So the reading is
    # taken out here, where it blocks nobody, and re-checked inside the lock.
    prehashed = (
        _prehash_photographs(conn, directory) if (stored or 0) < 4 else {}
    )
    guard = (
        _already_locked()
        if (locked or directory is None)
        else files.exclusive(directory)
    )
    with guard:
        # Re-read inside the lock: another process may have done the whole thing while this
        # one waited for it, which is the ordinary shape when a server and a CLI start together.
        stored = _stored_version(conn) or 0
        if stored == SCHEMA_VERSION:
            return
        conn.execute("BEGIN IMMEDIATE")
        try:
            receipt: Optional[dict] = None
            card_receipt: Optional[dict] = None
            if stored < 2:
                receipt = _add_box_ids(conn)
            if stored < 3:
                _add_submissions(conn)
            if stored < 4:
                card_receipt = _add_card_ids(conn, prehashed, directory)
            if stored < 5:
                _add_readings(conn)
            if stored < 6:
                _add_captured_at_index(conn)
            if stored < 7:
                _add_search_index(conn)      # STORE-SCALING ITEM 8
            if stored < 8:
                _add_set_columns(conn)       # D213
            if stored < 9:
                _add_price_history(conn)     # D219
            if stored < 10:
                _add_price_postings(conn)    # D243
            if stored < 11:
                _add_skus(conn)              # LANE 0, identity-follows-sku.md
            if stored < 12:
                # A store stamped 11 by the UX branch has `send_claims` and no `skus`. Its
                # stamp reads as main's 11, so `_add_skus` runs here again. It is idempotent,
                # so main's 11 loses nothing.
                _add_skus(conn)
                _add_send_claims(conn)       # D273
            if stored < 13:
                _add_card_order(conn)        # D294, the order key
                _open_every_box(conn)        # D299
            if stored < 14:
                _add_price_history_summary(conn)  # D219, amended 2026-09-28
            if stored < 15:
                _add_slabs(conn)             # D320
            if stored < 16:
                _add_daily_prices(conn)      # the daily TCGCSV read
            _add_run_event_indexes(conn)
            _add_labels(conn)                # D326, no version
            conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)",
                (str(SCHEMA_VERSION),),
            )
            conn.execute("COMMIT")
        except BaseException:
            with contextlib.suppress(Exception):
                conn.execute("ROLLBACK")
            raise
        if receipt is not None and directory is not None:
            _write_migration_receipt(directory, BOX_ID_RECEIPT, receipt)
        if card_receipt is not None and directory is not None:
            _write_migration_receipt(directory, CARD_ID_RECEIPT, card_receipt)


def _home_for(directory: Optional[Path]) -> Optional[Path]:
    """The store's home, from the directory holding the database.

    `files.inventory_dir()` is `home()/inventory`, so the home is the parent — and taking it
    from the ARGUMENT rather than from `files.home()` is what lets a throwaway store under a
    scratchpad be migrated without reaching for the owner's real photographs. The self-test
    depends on it; so does a `.backup()` copy.
    """
    return None if directory is None else Path(directory).parent


def _card_rows_for_naming(conn: sqlite3.Connection) -> List[Tuple[str, dict]]:
    """`(key, record)` for every card, in ascending `(box, index)`.

    THE ORDER IS `_add_box_ids`' ORDER AND FOR ITS STATED REASON: `captured_at` is the more
    meaningful sequence and it is OPTIONAL on these rows, so ordering on it would make the
    result depend on SQLite's row order. Ascending position is present by construction and
    sorts. It matters here only because the `-<n>` duplicate suffix is order-dependent.
    """
    rows = conn.execute("SELECT key, payload FROM cards").fetchall()
    out = []
    for key, text in rows:
        try:
            record = json.loads(text)
        except (TypeError, ValueError):
            record = {}
        try:
            box = int(record.get("box"))
        except (TypeError, ValueError):
            box = None
        try:
            index = int(record.get("index"))
        except (TypeError, ValueError):
            index = None
        out.append(((box is None, box or 0, index is None, index or 0, str(key)), str(key), record))
    out.sort(key=lambda item: item[0])
    return [(key, record) for _sort, key, record in out]


def _prehash_photographs(
    conn: sqlite3.Connection, directory: Optional[Path]
) -> Dict[str, Tuple[str, int, int]]:
    """`{key: (digest, size, mtime_ns)}` for every card whose photograph is on disk.

    OUTSIDE THE LOCK, WHICH IS WHY IT RETURNS THE STAT TRIPLE AND NOT JUST THE DIGEST. The
    file can move between this reading and the transaction — `do_reshoot` is the one writer
    that can do it — so `_add_card_ids` re-stats every entry inside the lock and re-hashes
    any whose `(size, mtime_ns)` has changed, reporting the count as `rehashed`. That is a
    positive counter on purpose: "0 re-hashed" and "this never looked" must not be the same
    output.

    IT READS THE LEGACY ADDRESS AND THE CARD'S OWN NAME, IN THAT ORDER OF EXISTENCE. At
    schema 2 no card has a name yet, so in practice this is the legacy address; the other
    branch is for a store part-way through the relocation whose stamp was reversed.
    """
    from store import photos  # local: `store.photos` imports `store.files`, not this module

    home = _home_for(directory)
    if home is None:
        return {}
    out: Dict[str, Tuple[str, int, int]] = {}
    for key, record in _card_rows_for_naming(conn):
        existing = record.get("cid")
        candidate = None
        if photos.is_photo_cid(existing):
            candidate = photos.path(existing, home)
            if not candidate.is_file():
                candidate = None
        if candidate is None:
            try:
                candidate = photos.legacy_path(record.get("box"), record.get("index"), home)
            except (TypeError, ValueError):
                continue
        try:
            stat = candidate.stat()
            out[key] = (photos.sha256_of(candidate), stat.st_size, stat.st_mtime_ns)
        except OSError:
            continue
    return out


def _name_one_card(
    key: str,
    record: dict,
    prehashed: Dict[str, Tuple[str, int, int]],
    identifications: Dict[str, str],
    home: Optional[Path],
    taken: Dict[str, str],
    counters: Dict[str, int],
) -> str:
    """One card's name, off the ladder, with the source counted. Never returns None.

    THE LADDER ORDER IS THE LOAD-BEARING DECISION AND IT IS DELIBERATELY THE OPPOSITE OF THE
    OBVIOUS ONE. `identifications.photo_sha256` answers every card on this store in 19 ms
    with no I/O, and taking it first would make the whole naming free — and would bind all
    2,535 permanent names THROUGH THE POSITION-KEYED LOOKUP THIS DESIGN EXISTS TO REPLACE,
    without ever reading the bytes it is naming. It is also provably stale in a real window:
    `do_reshoot` writes new bytes and touches neither `cards` nor `identifications`, and D26
    forbids archiving the old photograph, so from a re-shoot until the next paid press that
    row is the digest of bytes that exist nowhere on disk and in no backup. It stays in the
    ladder as a WEAKER source for a card whose photograph has vanished without a reclaim,
    and it is reported by name rather than folded into success.
    """
    from store import photos

    existing = record.get("cid")
    if isinstance(existing, str) and existing:
        # RUNG 1 IS WHAT MAKES A RE-RUN AFTER A CRASH A NO-OP, which is `_add_box_ids`' own
        # rule. Under a digest a re-issue would be harmless — it comes back byte-identical —
        # but the read-first line goes in anyway, because the `-<n>` suffix is
        # order-dependent and a re-run must not renumber one.
        counters["kept"] += 1
        return existing

    digest = None
    source = None
    hashed = prehashed.get(key)
    if hashed is not None:
        digest, source = hashed[0], "disk"
    elif isinstance(record.get("photo_sha256"), str) and record["photo_sha256"]:
        # RUNG 3: D89's reclaim. The photograph is gone on purpose and the record kept its
        # digest, which is exactly the fact this name wants.
        digest, source = record["photo_sha256"], "record"
    elif isinstance(identifications.get(key), str) and identifications[key]:
        digest, source = identifications[key], "identification"

    if digest is None:
        counters["nophoto"] += 1
        return f"{photos.NOPHOTO_PREFIX}{key}@{record.get('captured_at') or ''}"

    counters[source] += 1
    cid = digest
    suffix = 1
    while cid in taken:
        # SHAPE 2: the nth card whose bytes are identical to an earlier card's. 0 of 2,535
        # real photographs and 0 of 132 demo pool files collide, so this has never fired —
        # which is why the self-test PROVOKES it rather than asserting over zero firings.
        suffix += 1
        cid = f"{digest}-{suffix}"
    if suffix > 1:
        counters["suffixed"] += 1
    return cid


def _add_card_ids(
    conn: sqlite3.Connection,
    prehashed: Dict[str, Tuple[str, int, int]],
    directory: Optional[Path],
) -> dict:
    """Schema 2 -> 3: give every card in an existing store its stable name (D172).

    `_add_box_ids`' shape exactly — additive, no-op on a re-run because it reads the existing
    value first, stamp last inside the transaction, receipt carrying a plain-English
    `reverse` sentence. One column, one payload key, no existing key touched.

    IT CAN NEVER REFUSE, and that is a deliberate choice against an operator-pressed
    migration on two grounds: a migration somebody has to remember to run is a migration
    that does not happen, and `_ensure_schema` raising over one unnameable card would take
    every route and every command down. Shape 4 (`nophoto:`) exists instead of a refusal.
    """
    from store import photos

    home = _home_for(directory)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
    if "cid" not in columns:
        conn.execute("ALTER TABLE cards ADD COLUMN cid TEXT")

    identifications: Dict[str, str] = {}
    for key, digest in conn.execute(
        "SELECT key, photo_sha256 FROM identifications"
    ).fetchall():
        if isinstance(digest, str) and digest:
            identifications[str(key)] = digest

    # RE-STAT INSIDE THE LOCK. The file cannot change without its size or mtime changing, so
    # a moved stat is the signal to re-read the bytes rather than to refuse.
    rehashed = 0
    for key, entry in list(prehashed.items()):
        record_digest, size, mtime = entry
        candidate = None
        row = conn.execute("SELECT payload FROM cards WHERE key = ?", (key,)).fetchone()
        if row is None or home is None:
            continue
        try:
            record = json.loads(row[0])
        except (TypeError, ValueError):
            continue
        existing = record.get("cid")
        if photos.is_photo_cid(existing):
            candidate = photos.path(existing, home)
            if not candidate.is_file():
                candidate = None
        if candidate is None:
            candidate = photos.legacy_path(record.get("box"), record.get("index"), home)
        try:
            stat = candidate.stat()
        except OSError:
            del prehashed[key]
            continue
        if (stat.st_size, stat.st_mtime_ns) != (size, mtime):
            prehashed[key] = (photos.sha256_of(candidate), stat.st_size, stat.st_mtime_ns)
            rehashed += 1

    counters = {
        "kept": 0, "disk": 0, "record": 0, "identification": 0, "nophoto": 0, "suffixed": 0,
    }
    taken: Dict[str, str] = {}
    duplicates: List[dict] = []
    unnamed: List[str] = []
    rows = _card_rows_for_naming(conn)
    for key, record in rows:
        cid = _name_one_card(
            key, record, prehashed, identifications, home, taken, counters
        )
        if cid in taken:
            # Unreachable for a photograph cid — the suffix loop guarantees it — and
            # reachable for `nophoto:`, where two cards in one box with the same
            # `captured_at` compose one string. Suffix it the same way rather than letting
            # `cards_cid` refuse the whole migration.
            suffix = 1
            base = cid
            while cid in taken:
                suffix += 1
                cid = f"{base}-{suffix}"
        if photos.digest_of(cid) is not None and photos.digest_of(cid) != cid:
            duplicates.append({"key": key, "cid": cid, "first": taken.get(photos.digest_of(cid))})
        taken[cid] = key
        if not photos.is_photo_cid(cid):
            unnamed.append(key)
        record["cid"] = cid
        conn.execute(
            "UPDATE cards SET cid = ?, payload = ? WHERE key = ?",
            (cid, payload_text(record), key),
        )

    for statement in _CID_INDEXES:
        conn.execute(statement)
    named_from_bytes = counters["disk"] + counters["record"]
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        (CARD_IDS_SEEDED, str(len(rows))),
    )
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        (CARD_ID_SOURCES, json.dumps(counters, sort_keys=True)),
    )
    return {
        "migrated_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "schema": {"from": 2, "to": SCHEMA_VERSION},
        "what": (
            "every card gained a `cid`: the sha256 of the photograph the store held when the "
            "id was issued, frozen from that moment and never recomputed, so a name survives "
            "a re-shoot, a reclaim, a move, a renumber and a box deletion (D172)"
        ),
        "order": "ascending (box, index)",
        "card_ids_seeded": len(rows),
        "card_id_sources": counters,
        # `verified_against_disk` counts the rungs that read BYTES, and it is named that way
        # so `disk: 0` can never read as "no photograph needed hashing".
        "verified_against_disk": named_from_bytes,
        "rehashed": rehashed,
        "unnamed": unnamed,
        "duplicate_photographs": duplicates,
        "reverse": (
            "additive only — no column was dropped, no payload key was overwritten, no row "
            "was removed. To undo: `DROP INDEX cards_cid`, `DROP INDEX cards_cid_missing`, "
            "`UPDATE cards SET cid = NULL`, remove the `cid` key from each payload, delete "
            "the `card_ids_seeded` and `card_id_sources` rows from `meta`, and set the "
            "`schema` row back to 2. THE REVERSE IS FOR A STORE YOU ARE ABOUT TO OPEN WITH "
            "AN OLDER CHECKOUT: on a build that still declares the field, the next read "
            "names every card again — and produces the identical names, because the name is "
            "read off the photograph rather than allocated."
        ),
    }


def _repair(
    conn: sqlite3.Connection,
    *,
    directory: Optional[Path] = None,
    locked: bool = False,
) -> None:
    """Re-issue a name an older build stripped. Loud, never a refusal, never a stop (D172).

    THE HAZARD IS MEASURED AND IT IS LIVE ON THIS MACHINE. A build that does not declare
    `Card.cid` strips it on any ordinary write, silently: `Inventory.parse` filters on
    `__annotations__` and `upsert` names only that build's `column_names`, so the row comes
    back with the column NULL and the payload key gone. No error, and a UNIQUE index does not
    object because SQLite NULLs are never duplicates. There are ~30 worktrees on this machine
    and every one that has not pulled is such a build.

    AND THE NAME IS A DIGEST, SO THE NEXT READ HEALS IT — BYTE-IDENTICALLY. That was measured
    before this was written, and it is the entire argument against an allocator, which would
    have handed the stripped row a fresh number and left every reference to its old one
    pointing at nothing. `docs/specs/stable-card-id.md` §0.6 hazard 3 is why this heals and does not refuse: refusing
    to use the one property the design was chosen for, in the one situation it was bought for,
    is giving it away.

    IT IS LOUD IN THREE PLACES so it can never be a silent re-issue: `cards_reissued` in a receipt, a `card_ids_reissued` history event
    naming every key, and a line in `make status`.

    THE PROBE IS AN INDEX PROBE AND NOT A SCAN, which is what lets it run on every open.
    `cards_cid_missing` is PARTIAL — `WHERE cid IS NULL` — so it holds nothing on a healthy
    store and this costs one empty lookup. `_ensure_schema`'s docstring warns against adding
    work to the every-open path and that warning is about a WRITER waiting on `busy_timeout`;
    this is a read, and an empty one.
    """
    if conn.in_transaction:
        # NESTED, AND THIS IS THE DEADLOCK `_ensure_schema`'s DOCSTRING WARNS ABOUT.
        # `Store(snapshot.directory).history()` opens a second connection inside a write
        # session, so a repair reached from there would either wait on the flock the outer
        # session already holds or open a transaction inside one. The repair is idempotent
        # and the next clean open runs it, so the safe answer is to do nothing and say
        # nothing — the NULL is still there and still reported by `cards audit`.
        return
    try:
        missing = [
            str(row[0])
            for row in conn.execute(
                "SELECT key FROM cards WHERE cid IS NULL ORDER BY key"
            ).fetchall()
        ]
    except sqlite3.OperationalError:
        # No `cid` column on a store stamped current: a hand-reversed file, or a stamp
        # written by something other than `_upgrade`. The upgrade path owns that case.
        return
    if not missing:
        return

    directory = Path(directory) if directory is not None else None
    prehashed = _prehash_photographs(conn, directory)
    guard = (
        _already_locked()
        if (locked or directory is None)
        else files.exclusive(directory)
    )
    with guard:
        missing = [
            str(row[0])
            for row in conn.execute(
                "SELECT key FROM cards WHERE cid IS NULL ORDER BY key"
            ).fetchall()
        ]
        if not missing:
            return
        conn.execute("BEGIN IMMEDIATE")
        try:
            receipt = _reissue_card_ids(conn, missing, prehashed, directory)
            conn.execute("COMMIT")
        except BaseException:
            with contextlib.suppress(Exception):
                conn.execute("ROLLBACK")
            raise
    if directory is not None:
        _write_migration_receipt(directory, CARD_ID_RECEIPT, receipt)


def _reissue_card_ids(
    conn: sqlite3.Connection,
    missing: Sequence[str],
    prehashed: Dict[str, Tuple[str, int, int]],
    directory: Optional[Path],
) -> dict:
    """The heal itself: name the stripped rows off the same ladder, and say so in the history."""
    home = _home_for(directory)
    identifications: Dict[str, str] = {}
    for key, digest in conn.execute(
        "SELECT key, photo_sha256 FROM identifications"
    ).fetchall():
        if isinstance(digest, str) and digest:
            identifications[str(key)] = digest

    taken: Dict[str, str] = {}
    for key, cid in conn.execute(
        "SELECT key, cid FROM cards WHERE cid IS NOT NULL"
    ).fetchall():
        taken[str(cid)] = str(key)

    counters = {
        "kept": 0, "disk": 0, "record": 0, "identification": 0, "nophoto": 0, "suffixed": 0,
    }
    wanted = set(str(key) for key in missing)
    reissued: Dict[str, str] = {}
    for key, record in _card_rows_for_naming(conn):
        if key not in wanted:
            continue
        cid = _name_one_card(
            key, record, prehashed, identifications, home, taken, counters
        )
        suffix = 1
        base = cid
        while cid in taken:
            suffix += 1
            cid = f"{base}-{suffix}"
        taken[cid] = key
        record["cid"] = cid
        reissued[key] = cid
        conn.execute(
            "UPDATE cards SET cid = ?, payload = ? WHERE key = ?",
            (cid, payload_text(record), key),
        )

    at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    conn.execute(
        "INSERT INTO events (at, event, position, payload) VALUES (?, ?, ?, ?)",
        (
            at,
            "card_ids_reissued",
            None,
            payload_text({
                "at": at,
                "event": "card_ids_reissued",
                "keys": sorted(reissued),
                "sources": counters,
                "why": (
                    "these rows carried no name. A build that does not declare `Card.cid` "
                    "strips it on any ordinary write; the name is a digest, so it was read "
                    "again from the same source and came back the same value."
                ),
            }),
        ),
    )
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        (CARD_IDS_SEEDED, str(conn.execute("SELECT count(*) FROM cards").fetchone()[0])),
    )
    return {
        "migrated_at": at,
        "schema": {"from": SCHEMA_VERSION, "to": SCHEMA_VERSION},
        "what": (
            "re-issued a stable name to every card row that had lost one — the signature of "
            "an older build having written the row, which strips fields it does not declare"
        ),
        "cards_reissued": len(reissued),
        "keys": sorted(reissued),
        "card_id_sources": counters,
        "verified_against_disk": counters["disk"] + counters["record"],
        "reverse": (
            "nothing to reverse — these rows held NULL and now hold the name they held "
            "before the strip. The values are re-derived, not allocated, so this is "
            "idempotent."
        ),
    }


def _add_submissions(conn: sqlite3.Connection) -> None:
    """Schema 3: the `submissions` claim table (D174).

    THE PUREST ADDITIVE STEP THERE IS — a table nothing older has, so there is nothing to
    backfill and nothing to read wrong. It writes no receipt file for that reason: `_add_box_ids`
    leaves one because it DERIVED an id for every existing box and a later question about which
    box got which id has no other answer, and there is no corresponding question here.

    AN EMPTY CLAIM TABLE IS THE CORRECT STATE FOR AN UPGRADED STORE, and it is worth saying why
    it is not a loss. A claim protects a press that is happening NOW; every run that was live
    before this build existed was guarded by `_busy_run` and is either finished or is a run this
    build can see on `#/runs`. There is no past to reconstruct, only presses from here on.
    """
    conn.execute(_ddl("submissions", TABLES["submissions"]))
    conn.execute("CREATE INDEX IF NOT EXISTS submissions_state ON submissions(state)")


def _add_readings(conn: sqlite3.Connection) -> None:
    """Schema 5: the `readings` and `readings_sources` tables (D189).

    `_add_submissions`'s case one version up — two tables nothing older has, so there is
    nothing to backfill and nothing to read wrong. No receipt file, for the same reason
    `_add_submissions` writes none: nothing DERIVED an answer for an existing row, so there
    is no later question about where a value came from.

    AN EMPTY READING TABLE IS THE CORRECT STATE FOR AN UPGRADED STORE. The table is a CACHE
    of a filesystem walk (`pipeline/readings.py:collect`), never an independent ledger, and a
    store that has never run `banchi readings adopt --write` answered every price question
    with an empty reading before this table existed too — `_readings()`'s old live walk over
    a store with no runs and no live exports returned `({}, [])` exactly as this table does
    fresh. The first `readings adopt --write` after an upgrade fills it from the same files
    the old function would have walked on its very next request.
    """
    conn.execute(_ddl("readings", TABLES["readings"]))
    conn.execute(_ddl("readings_sources", TABLES["readings_sources"]))


def _add_slabs(conn: sqlite3.Connection) -> None:
    """Schema 15: `slabs`, `slab_snapshots`, `slab_sales` and `slab_sale_links` (D320).

    `_add_readings`'s case: four tables nothing older has, so nothing to backfill."""
    for table in ("slabs", "slab_snapshots", "slab_sales", "slab_sale_links"):
        conn.execute(_ddl(table, TABLES[table]))
    conn.execute("CREATE INDEX IF NOT EXISTS slab_snapshots_cert ON slab_snapshots(cert)")
    conn.execute("CREATE INDEX IF NOT EXISTS slab_sale_links_slab ON slab_sale_links(slab)")


def _add_daily_prices(conn: sqlite3.Connection) -> None:
    """Schema 16: `daily_prices` and `daily_price_updates` (`store/dailyprices.py`).

    `_add_slabs`'s case: two tables nothing older has, so nothing to backfill."""
    for table in ("daily_prices", "daily_price_updates"):
        conn.execute(_ddl(table, TABLES[table]))


def _add_labels(conn: sqlite3.Connection) -> None:
    """`labels` (D326, `store/orders.py:LabelRow`): the TCGTracking label rows.

    `_add_slabs`'s case, a table nothing older has, but WITHOUT A VERSION OF ITS OWN, on
    `_add_run_event_indexes`' precedent: `_upgrade` runs it on every upgrade and `_ensure_labels` on
    every open at the current version, so a store stamped 16 gains the table with no bump. A store
    that is opened by an older build keeps the table and that build reads nothing from it.
    """
    conn.execute(_ddl("labels", TABLES["labels"]))
    conn.execute("CREATE INDEX IF NOT EXISTS labels_pdf_token ON labels(pdf_token)")


def _ensure_labels(
    conn: sqlite3.Connection, seen: set, *, directory: Optional[Path], locked: bool
) -> None:
    """At the current version, create `labels` if `_stored_version` did not see it. The DDL runs
    under the store lock, and only on the open that finds it missing."""
    if "labels" in seen:
        return
    guard = _already_locked() if (locked or directory is None) else files.exclusive(directory)
    with guard:
        _add_labels(conn)


def _add_captured_at_index(conn: sqlite3.Connection) -> None:
    """Schema 6: the `cards_captured_at` index (D192).

    `Rows.descending`/`SqliteSource.descending` power `Inventory.newest_captured` — Home's hero
    deck — with an `ORDER BY captured_at DESC`, and without an index on that column SQLite has no
    choice but to scan the whole table and sort it in a temp B-tree, which is exactly the
    O(store) cost that route exists to avoid. `_INDEXES` alone only reaches a BRAND NEW
    store's `_ensure_schema` branch; every store already stamped at a schema version takes the
    `_repair` path and never runs that loop, so an existing store — the owner's real one
    included — needs this step to ever get the index at all. `CREATE INDEX IF NOT EXISTS`
    makes a re-run of this step (a crash between it and the stamp) a no-op.
    """
    conn.execute("CREATE INDEX IF NOT EXISTS cards_captured_at ON cards(captured_at)")


def _add_run_event_indexes(conn: sqlite3.Connection) -> None:
    """Schema 15: `cards_run` and `events_event`. `_INDEXES` alone only reaches a new store,
    for `_add_captured_at_index`'s reason. `IF NOT EXISTS` makes a re-run a no-op."""
    conn.execute("CREATE INDEX IF NOT EXISTS cards_run ON cards(run)")
    conn.execute("CREATE INDEX IF NOT EXISTS events_event ON events(event)")


def _ensure_run_event_indexes(
    conn: sqlite3.Connection, seen: set, *, directory: Optional[Path], locked: bool
) -> None:
    """At the current version, create either index if `_stored_version` did not see it. The
    DDL runs under the store lock, and only on the open that finds one missing."""
    if {"cards_run", "events_event"} <= seen:
        return
    guard = _already_locked() if (locked or directory is None) else files.exclusive(directory)
    with guard:
        _add_run_event_indexes(conn)


_FTS_TOKENIZE = "unicode61 remove_diacritics 2 tokenchars '/-'"


def _add_search_index(conn: sqlite3.Connection) -> None:
    """Schema 7: FTS5 over the six fields `do_search` has always matched on (item 8).

    ADDITIVE LIKE `_add_submissions`: nothing here can be wrong about an existing row,
    because nothing existing is read to decide what to write — every card's own row is what
    seeds the index, via the rebuild command below, and a rebuild is idempotent by
    definition. The two new columns are backfilled by the ALTER's default (NULL) followed by
    an UPDATE that recomputes them from each row's own stored `number`/`printed_total` —
    there is no ambiguity to resolve, unlike `_add_card_ids`'s photograph hashing.

    ALSO CALLED FROM THE FRESH-STORE BRANCH OF `_ensure_schema`, not only from `_upgrade` —
    `_CID_INDEXES`' own precedent: a step that only ever ran through `if stored < N` would
    never reach a store created new at the current `SCHEMA_VERSION`, which is every
    worktree, the demo seed, and every harness test. Idempotent either way: `ALTER ... ADD
    COLUMN` is guarded by `PRAGMA table_info`, `CREATE VIRTUAL TABLE`/`CREATE TRIGGER` are
    `IF NOT EXISTS`, and the backfill loop and the rebuild are no-ops over zero rows.

    TOKENCHARS INCLUDES `/` AND `-` so a collector number (`039/236`) and a One Piece
    identifier (`OP15-079`) stay one token each rather than being split into three; without
    it `unicode61`'s default word-boundary rule tokenizes `039/236` as two tokens and a
    query for the whole string would still work (FTS5 ANDs bare terms) but a query for just
    `/236` — which nobody types, but which a prefix match on a lone `/` would otherwise
    treat as a wildcard over every row — would not mean what a person expects.

    EXTERNAL CONTENT (`content='cards'`), NOT A COPY. `cards.key` is `TEXT PRIMARY KEY`
    (`_ddl`: `body = f"key TEXT PRIMARY KEY, {typed}, "`), which does NOT alias SQLite's
    rowid — only an `INTEGER PRIMARY KEY` column does that — so `cards` still carries its
    own implicit, stable rowid, and `content_rowid='rowid'` is exactly right. The rowid
    stays stable across a card's whole life because `SqliteSource.upsert` writes
    `ON CONFLICT (key) DO UPDATE`, not `INSERT OR REPLACE` — an UPDATE never changes a row's
    rowid; a REPLACE (delete+insert) would have, which would leave the sync triggers'
    `old.rowid`/`new.rowid` bookkeeping wrong on every ordinary write. D172 fixed exactly
    this defect for a different constraint (`cards_cid`) by naming the conflict target — the
    same property this item leans on was fixed for a different reason two schema versions
    ago.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
    for column in ("number_key", "number_display"):
        if column not in columns:
            conn.execute(f"ALTER TABLE cards ADD COLUMN {column} TEXT")

    # Backfill the two new columns for every existing row, THROUGH `store/numbers.py`'s real
    # functions — never re-derived in SQL. `pipeline/join.py` is NOT the import here:
    # `store/` may not import `pipeline/` (D63 — the arrow runs the other way), so
    # `join_key`/`display_number` live in the leaf module `store/numbers.py` and
    # `pipeline/join.py` re-exports them under the same names for every other caller. There
    # are at most a few tens of thousands of cards even at the 50,000-card projection this
    # whole spec is written for, and this runs once, under the lock, exactly like
    # `_add_card_ids`'s hashing pass. The NEXT ordinary write to any card (always through
    # `_card_columns`) recomputes these two columns anyway, so this backfill only has to be
    # right for cards nobody touches again.
    from store.numbers import display_number as _display_number, join_key as _join_key

    rows = conn.execute("SELECT key, number, payload FROM cards").fetchall()
    for key, number, payload_text_ in rows:
        try:
            record = json.loads(payload_text_)
        except (TypeError, ValueError):
            continue
        printed_total = record.get("printed_total")
        number_key = _join_key(number, printed_total) if (number and printed_total) else ""
        number_display = _display_number(number, printed_total) or ""
        conn.execute(
            "UPDATE cards SET number_key = ?, number_display = ? WHERE key = ?",
            (number_key, number_display, key),
        )

    conn.execute(
        "CREATE VIRTUAL TABLE IF NOT EXISTS cards_fts USING fts5("
        "name, number, sku, set_hint, note, number_key, number_display, "
        "content='cards', content_rowid='rowid', "
        f"tokenize=\"{_FTS_TOKENIZE}\")"
    )
    # THE THREE STANDARD EXTERNAL-CONTENT SYNC TRIGGERS. `note` is not an indexed column of
    # `cards` today (`TABLES["cards"]` has no `note`), so these triggers read it out of
    # `new.payload`/`old.payload` via `json_extract` rather than off a column — the one
    # place this migration reads the payload from a trigger rather than from a dedicated
    # column, because promoting `note` to an indexed column of `cards` is new surface area
    # this item does not need (nothing else in the app filters on it).
    #
    # THREE SEPARATE `conn.execute()` CALLS, NOT ONE `conn.executescript()` — A CORRECTION
    # AGAINST THE ORIGINAL PLAYBOOK, WHICH USED `executescript` AND WAS WRONG. Python's
    # `sqlite3` module documents (and this migration hit) that `executescript()` "commits
    # any pending transaction" before it runs the script — so the `BEGIN IMMEDIATE` this
    # whole migration runs under (`_upgrade`'s own transaction) was silently closed here,
    # and the `COMMIT` at the end of `_upgrade` then raised `cannot commit - no transaction
    # is active`. Measured: reproduced on a store carrying real cards, `conn.in_transaction`
    # reads `True` immediately before this call and `False` immediately after. Three plain
    # `execute()` calls run inside the caller's transaction exactly like every other
    # statement in this function.
    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS cards_fts_ai AFTER INSERT ON cards BEGIN
          INSERT INTO cards_fts(rowid, name, number, sku, set_hint, note, number_key, number_display)
          VALUES (
            new.rowid, new.name, new.number, new.sku, new.set_hint,
            json_extract(new.payload, '$.note'), new.number_key, new.number_display
          );
        END
        """
    )
    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS cards_fts_ad AFTER DELETE ON cards BEGIN
          INSERT INTO cards_fts(cards_fts, rowid, name, number, sku, set_hint, note, number_key, number_display)
          VALUES (
            'delete', old.rowid, old.name, old.number, old.sku, old.set_hint,
            json_extract(old.payload, '$.note'), old.number_key, old.number_display
          );
        END
        """
    )
    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS cards_fts_au AFTER UPDATE ON cards BEGIN
          INSERT INTO cards_fts(cards_fts, rowid, name, number, sku, set_hint, note, number_key, number_display)
          VALUES (
            'delete', old.rowid, old.name, old.number, old.sku, old.set_hint,
            json_extract(old.payload, '$.note'), old.number_key, old.number_display
          );
          INSERT INTO cards_fts(rowid, name, number, sku, set_hint, note, number_key, number_display)
          VALUES (
            new.rowid, new.name, new.number, new.sku, new.set_hint,
            json_extract(new.payload, '$.note'), new.number_key, new.number_display
          );
        END
        """
    )
    # SEEDED BY AN EXPLICIT DELETE-ALL + INSERT-SELECT, NOT BY THE 'rebuild' COMMAND — THIS
    # IS A CORRECTION AGAINST THE ORIGINAL PLAYBOOK, WHICH SPECIFIED 'rebuild' AND WAS WRONG.
    # `INSERT INTO cards_fts(cards_fts) VALUES('rebuild')` re-populates an external-content
    # FTS5 table by running `SELECT rowid, <col1>, <col2>, ... FROM cards` internally,
    # matching each `cards_fts` column to a COLUMN OF THE SAME NAME on `cards` — and `note`
    # is not a column of `cards` (Step 3's own comment says why: it lives in `payload`,
    # read through `json_extract` in the triggers). Measured on this Mac's SQLite (3.54.0):
    # `rebuild` raises `sqlite3.OperationalError: no such column: T.note` the moment
    # `cards_fts`'s DDL names a virtual column the content table does not have — this is not
    # a corner case, it fires on the very first migration run. `delete-all` (which, unlike
    # `rebuild`, does not read back from the content table) followed by an ordinary
    # INSERT...SELECT that computes `note` the same way the triggers do is what the
    # triggers already prove works, so this seeds the index with the identical statement
    # shape rather than inventing a second one. A plain `SELECT note FROM cards_fts`
    # afterwards would ALSO fail for the same reason (external-content mode reads a
    # column's text back from the content table on demand, and `cards` has none named
    # `note`) — irrelevant here, because `do_search` only ever reads `cards_fts.rowid` via
    # `MATCH`/`bm25()`, both of which are answered from the index's own internal structures
    # and never re-fetch column text from the content table.
    conn.execute("INSERT INTO cards_fts(cards_fts) VALUES('delete-all')")
    conn.execute(
        "INSERT INTO cards_fts(rowid, name, number, sku, set_hint, note, number_key, number_display) "
        "SELECT rowid, name, number, sku, set_hint, json_extract(payload, '$.note'), "
        "number_key, number_display FROM cards"
    )


# The exact rows the sweep below rewrites — 99 Riftbound cards captured 2026-08-29, in one run,
# before `app/src/setHint.ts` (2026-08-31, `356dd8f7`) started completing the hint on Enter.
# `pipeline/setnames.py:resolve` already folds the two together for MATCHING; this closes the
# gap for DISPLAY, so a filter drawn on the stored value does not split one drawer into two.
_SET_HINT_SWEEP = {"UNL": "Unleashed"}


def _add_card_order(conn: sqlite3.Connection) -> None:
    """Schema 13: `cards.ord`, every card's order key in its box (D294).

    THE OWNER'S RULING, 2026-09-25: "A key on each card". The key is a number apart from the
    stored index, which never moves (D10, D58). A placement between two cards takes a key
    between theirs.

    EVERY EXISTING CARD GETS THE KEY ITS INDEX ALREADY IS, in the column and in the payload,
    so today's order is the order and no label moves. The stored dividers are indices, and so
    they are keys already: no box record is rewritten. A card that already has a key keeps it,
    so a second run is a no-op.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
    if "ord" not in columns:
        conn.execute("ALTER TABLE cards ADD COLUMN ord REAL")
    conn.execute(
        "UPDATE cards SET payload = json_set(payload, '$.order', CAST(idx AS REAL)) "
        "WHERE idx IS NOT NULL AND json_extract(payload, '$.order') IS NULL"
    )
    conn.execute(
        "UPDATE cards SET ord = CAST(json_extract(payload, '$.order') AS REAL) "
        "WHERE ord IS NULL AND json_extract(payload, '$.order') IS NOT NULL"
    )


def _open_every_box(conn: sqlite3.Connection) -> None:
    """Schema 13, second step: every box is an ordinary box (`D299`).

    THE OWNER'S RULING, 2026-09-25: "what was the point of sealed boxes? lets kill this".
    A sealed box kept `state = 'closed'`, a frozen `capacity` and a `closed_at` in its payload.
    This step removes all three from every box payload, and empties the `state` column where a
    store has one. Nothing reads them any more. Idempotent: a payload without the keys is
    unchanged, and an empty column stays empty.
    """
    conn.execute(
        "UPDATE boxes SET payload = json_remove(payload, '$.state', '$.capacity', '$.closed_at') "
        "WHERE json_type(payload, '$.state') IS NOT NULL "
        "OR json_type(payload, '$.capacity') IS NOT NULL "
        "OR json_type(payload, '$.closed_at') IS NOT NULL"
    )
    columns = {row[1] for row in conn.execute("PRAGMA table_info(boxes)").fetchall()}
    if "state" in columns:
        conn.execute("UPDATE boxes SET state = NULL WHERE state IS NOT NULL")


def _add_set_columns(conn: sqlite3.Connection) -> None:
    """Schema 8: `cards.set_name` and `cards.rarity`
    (D213).

    ADDITIVE LIKE `_add_search_index`'s TWO COLUMNS: the `ALTER`s are guarded by
    `PRAGMA table_info` so a re-run after a crash is a no-op, and nothing existing is READ to
    decide what to write — both columns default to NULL and stay NULL until
    `./banchi cards identity --write` or the next `bind_sku` fills them.
    `_add_search_index`'s own case for why the CID is here rather than derived per read
    applies unchanged: `_copies_out` and `do_search` are both O(cards) already, and a facet
    computed by joining an export on every request would be the same defect this schema
    exists to avoid, sized against a filter this time instead of a search.

    THIS STEP DOES NOT BACKFILL THE COLUMNS THEMSELVES — that is deliberately not a schema
    migration. Filling them means resolving a SKU against whatever export
    `inventory/.exports/<game>/` happens to hold, and an export is exactly the kind of thing
    that ages in (D166) or is fetched for the first time between two opens of this store; a
    migration bound to `SCHEMA_VERSION` runs once, ever, and could never re-answer a card
    whose export arrived a week later. `./banchi cards identity --write` is the
    re-runnable counterpart now (it retired `cards variants`, identity-follows-sku.md §4.2)
    — the same shape `photos`/`prices adopt` already use for a fact this store can only
    partially answer the day it is asked.

    THE 99 `UNL` ROWS ARE SWEPT HERE, though, because that IS a one-time, unconditional
    rewrite with no data outside this file to consult: `_SET_HINT_SWEEP` is a closed table
    of literal strings, not a lookup that can go stale.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
    for column in ("set_name", "rarity"):
        if column not in columns:
            conn.execute(f"ALTER TABLE cards ADD COLUMN {column} TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS cards_set_name ON cards(set_name)")
    for stale, resolved in _SET_HINT_SWEEP.items():
        conn.execute(
            "UPDATE cards SET set_hint = ? WHERE set_hint = ?", (resolved, stale)
        )


def _add_price_history(conn: sqlite3.Connection) -> None:
    """Schema 9: `price_history` and `price_history_sources`
    (D219, `docs/specs/sales-plan.md` §4).

    `_add_readings`'s case one version up — two tables nothing older has, so there is
    nothing to backfill and nothing to read wrong. No receipt file, for the same reason
    `_add_readings` writes none.

    AN EMPTY ARCHIVE IS THE CORRECT STATE FOR AN UPGRADED STORE, and unlike `_add_readings`
    this is not merely convenient — it is the honest answer. The source endpoint's own
    window is 357 days; nothing this build could have captured before this table existed is
    recoverable now, upgrade or not. The first `banchi archive sweep --write` after an
    upgrade starts the archive from whatever the live endpoint can still answer, which is
    all any build, old or new, could ever have gotten.
    """
    conn.execute(_ddl("price_history", TABLES["price_history"]))
    conn.execute(_ddl("price_history_sources", TABLES["price_history_sources"]))
    conn.execute(
        "CREATE INDEX IF NOT EXISTS price_history_sku ON price_history(sku)"
    )


def _add_price_history_summary(conn: sqlite3.Connection) -> None:
    """Schema 14: `price_history_summary`, built ONCE from `price_history` (D219, amended
    2026-09-28). Runs inside `_upgrade`'s locked transaction, so a reader never sees the table
    half-built. From here `PriceArchive.upsert` keeps it current in each write's own
    transaction. `INSERT OR REPLACE`, so a re-run after a crash rebuilds it whole."""
    from store.pricearchive import PriceArchive, _parse_bucket, summaries_of

    conn.execute(_ddl("price_history_summary", TABLES["price_history_summary"]))
    conn.execute(
        "CREATE INDEX IF NOT EXISTS price_history_summary_sku ON price_history_summary(sku)"
    )
    buckets = []
    for key, text in conn.execute("SELECT key, payload FROM price_history"):
        try:
            bucket = _parse_bucket(key, json.loads(text))
        except ValueError:
            bucket = None
        if bucket is not None:
            buckets.append(bucket)
    spec = PriceArchive.SUMMARY
    conn.executemany(
        "INSERT OR REPLACE INTO price_history_summary (key, sku, range, payload) "
        "VALUES (?, ?, ?, ?)",
        [
            (key, row.sku, row.range, payload_text(spec.dump(row)))
            for key, row in summaries_of(buckets).items()
        ],
    )


def _add_price_postings(conn: sqlite3.Connection) -> None:
    """Schema 10: `price_postings` (D243).

    THE SAME PURELY-ADDITIVE SHAPE `_add_readings` AND `_add_price_history` USED, one table
    nothing older has, so there is nothing to backfill and nothing to read wrong: an
    upgraded store's ledger starts empty at the first `emit` or `reprice apply --write` after
    the upgrade. Built with the raw DDL `_ensure_schema`'s fresh-store branch also uses
    (`_PRICE_POSTINGS_DDL`), never through `TABLES`/`_ddl` — see `store/postings.py` for why
    this table is shaped like `events` rather than like `price_history`.

    NOTHING BEFORE THIS TABLE EXISTED IS RECOVERABLE, and that is the honest answer rather
    than a gap: the number this table records was never observed from a live source that
    could be asked again, only composed once at the moment a file was written, so there is
    no upgrade step that could backfill it from anything already on disk.
    """
    conn.execute(_PRICE_POSTINGS_DDL)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS price_postings_sku ON price_postings(sku)"
    )



# LANE 0's composite index, alongside `_INDEXES`'s single-column entries rather than inside
# that tuple: `_INDEXES` only ever names one column, and the product layer's own lookup
# (`product_line`, `set_name`, `product_name`, `number` together) needs all four, `_CID_INDEXES`'
# own reason for living apart from `_INDEXES`.
_SKU_INDEXES = (
    "CREATE INDEX IF NOT EXISTS skus_product ON "
    "skus(product_line, set_name, product_name, number)",
)

# THE TWO VIEWS SPEC SECTION 3.2 NAMES — "no second copy to drift". Both are read-only and
# derive everything from `skus` alone, so a later lane can query either with no migration of
# its own: `sku_products` groups every SKU down to one row per PHYSICAL CARD (product line,
# set, product name, number), collapsing condition, grade and printing; `sku_printings` keeps
# `printing` as a fifth grouping column, so a foil row and a normal row of the same card stay
# apart. `rarity_variants` is `COUNT(DISTINCT rarity)` over the group — 1 for a product whose
# SKUs agree, more than 1 for the audit (§4.3, a later lane) to report; `rarity` itself is
# `MIN(rarity)`, a deterministic representative rather than a guess at which SKU is "the"
# answer when they do not.
_SKU_VIEWS = (
    "CREATE VIEW IF NOT EXISTS sku_products AS "
    "SELECT product_line, set_name, product_name, number, "
    "MIN(rarity) AS rarity, COUNT(DISTINCT rarity) AS rarity_variants, "
    "COUNT(*) AS sku_count, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen "
    "FROM skus GROUP BY product_line, set_name, product_name, number",
    "CREATE VIEW IF NOT EXISTS sku_printings AS "
    "SELECT product_line, set_name, product_name, number, printing, "
    "MIN(rarity) AS rarity, COUNT(DISTINCT rarity) AS rarity_variants, "
    "COUNT(*) AS sku_count, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen "
    "FROM skus GROUP BY product_line, set_name, product_name, number, printing",
)


def _add_skus(conn: sqlite3.Connection) -> None:
    """Schema 11: the `skus` table, its two product-layer views, and `cards.identity_source`
    (lane 0 of `docs/specs/identity-follows-sku.md` §3.2 — owner's ruling, 2026-09-24: "yes
    I'd been saying we build this").

    THE TABLE HALF IS ADDITIVE LIKE `_add_readings`/`_add_price_history`: nothing older has a
    `skus` table, so there is nothing to backfill and nothing to read wrong. An upgraded
    store's table is correctly empty until the first `banchi skus adopt --write`, which
    reads every export already cached under `inventory/.exports/` and `inventory/.live/` —
    unlike `price_history`'s 357-day source window, nothing here ages out, so that first press
    can answer for the store's WHOLE history of fetched exports, not merely what is left of it.

    THE COLUMN HALF IS ADDITIVE LIKE `_add_set_columns`'S TWO COLUMNS: `identity_source`
    defaults to NULL and this step does not fill it — filling it is a later lane's
    `Inventory.bind_sku`, never a migration bound to `SCHEMA_VERSION`, `_add_set_columns`'s
    own reason for leaving `set_name`/`rarity` NULL on every existing card.

    THE VIEWS ARE CREATED HERE TOO, evaluated fresh on every query (`COUNT(DISTINCT rarity)`
    etc. over a table this step just created, empty), so there is nothing to backfill for them
    either — they read whatever `skus` holds at query time, always.

    THE TABLE HALF ALSO ALTERS RATHER THAN ONLY CREATING, and that is not belt-and-braces —
    it is load-bearing against T7's own `check_set_and_rarity` (D213), which builds its
    schema-7 fixture by looping `db.TABLES.items()` and stripping `set_name`/`rarity` from
    EVERY table's column list, `cards`'s own two D213 columns being the only ones that loop
    ever meant. `skus` happens to carry columns of the same two names for an unrelated
    reason (the CSV's own `Set Name`/`Rarity` cells), so that fixture's `skus` table — built
    before this function ever runs — is missing exactly those two columns. A bare `CREATE
    TABLE IF NOT EXISTS` would silently keep that shape forever. `PRAGMA table_info` plus an
    `ALTER ... ADD COLUMN` per missing name is `_add_card_ids`/`_add_set_columns`'s own
    idiom, applied here so this table is correct whatever partial shape created it first.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
    if "identity_source" not in columns:
        conn.execute("ALTER TABLE cards ADD COLUMN identity_source TEXT")
    conn.execute(_ddl("skus", TABLES["skus"]))
    sku_columns = {row[1] for row in conn.execute("PRAGMA table_info(skus)").fetchall()}
    for column in TABLES["skus"]:
        if column not in sku_columns:
            typed = "INTEGER" if column in _INTEGER else "TEXT"
            conn.execute(f"ALTER TABLE skus ADD COLUMN {column} {typed}")
    for statement in _SKU_INDEXES:
        conn.execute(statement)
    for statement in _SKU_VIEWS:
        conn.execute(statement)


def _add_send_claims(conn: sqlite3.Connection) -> None:
    """Schema 12: the `send_claims` table (`store/sendclaims.py`).

    `_add_submissions`'s step one purchase over: a table nothing older has, so there is nothing
    to backfill and nothing to read wrong. No receipt file, for `_add_submissions`'s reason.
    """
    conn.execute(_ddl("send_claims", TABLES["send_claims"]))
    conn.execute("CREATE INDEX IF NOT EXISTS send_claims_state ON send_claims(state)")


def _add_box_ids(conn: sqlite3.Connection) -> dict:
    """Schema 1 -> 2: give every box in an existing store its true index (D145).

    IN ASCENDING BOX NUMBER, which is the only stable order available. The rows carry a
    `created_at` and it would be the more meaningful sequence, but it is optional — the v1
    migration in `Inventory.parse` creates a registry entry for every box a card names and
    gives it none — so ordering on it would put every such box in an arbitrary bucket and
    make the result depend on SQLite's row order. The number is present on every row by
    construction, unique by construction, and sorts. Which box got id 3 does not matter; that
    the same store always produces the same answer does.

    IT IS ADDITIVE AND LOSSLESS. One column is added, one key is added to each payload, and
    no existing key is touched — so the reverse is dropping the field, and every reader that
    has not learned about `bid` yet goes on reading these rows unchanged (`Inventory.parse`
    filters on `Box.__annotations__`, so an unknown key was always survivable in the other
    direction too).

    A BOX THAT ALREADY HAS AN ID KEEPS IT, and its id still counts against the high-water
    mark. That is what makes a re-run after a crash a no-op rather than a renumbering.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(boxes)").fetchall()}
    if "bid" not in columns:
        conn.execute("ALTER TABLE boxes ADD COLUMN bid INTEGER")
    conn.execute("CREATE INDEX IF NOT EXISTS boxes_bid ON boxes(bid)")

    rows = conn.execute("SELECT key, payload FROM boxes").fetchall()
    numbered = []
    for key, text in rows:
        record = json.loads(text)
        try:
            number = int(record.get("box", key))
        except (TypeError, ValueError):
            number = None
        numbered.append((number, str(key), record))
    # A row whose box will not coerce sorts last rather than stopping the migration: it is
    # already unreachable through `Inventory.box`, and refusing to upgrade the store over it
    # would strand every healthy box behind one bad row.
    numbered.sort(key=lambda item: (item[0] is None, item[0] if item[0] is not None else 0, item[1]))

    issued = 0
    for _, (_number, key, record) in enumerate(numbered):
        existing = record.get("bid")
        try:
            existing = None if existing is None else int(existing)
        except (TypeError, ValueError):
            existing = None
        if existing is None:
            issued += 1
            bid = issued
        else:
            bid = existing
            issued = max(issued, existing)
        record["bid"] = bid
        conn.execute(
            "UPDATE boxes SET bid = ?, payload = ? WHERE key = ?",
            (bid, payload_text(record), key),
        )
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
        (BOX_IDS_ISSUED, str(issued)),
    )
    return {
        "migrated_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "schema": {"from": 1, "to": SCHEMA_VERSION},
        "what": (
            "every box gained a `bid`: a true index that is never reused, so a record that "
            "outlives its drawer can say which drawer it meant after the number is handed "
            "out again (D20)"
        ),
        "order": "ascending box number",
        "box_ids_issued": issued,
        "boxes": {key: record["bid"] for _n, key, record in numbered},
        "reverse": (
            "additive only — no column was dropped, no payload key was overwritten, no row "
            "was removed. To undo: `UPDATE boxes SET bid = NULL`, remove the `bid` key from "
            "each payload, delete the `box_ids_issued` row from `meta`, and set the `schema` "
            "row back to 1."
        ),
    }


def _number_legacy_boxes(inventory) -> None:
    """Assign `Box.bid` across a legacy inventory, in ascending box number.

    `_add_box_ids`' rule applied to objects rather than to rows, and it is deliberately a
    second implementation of four lines rather than a shared one: that function edits SQL
    payloads in a database that already exists, this one edits dataclasses on their way into
    a database being created, and the only thing they share is the ORDER — which is stated in
    both docstrings because it is the part a reader has to be able to check.
    """
    def number_of(key, box):
        try:
            return int(box.box)
        except (TypeError, ValueError):
            try:
                return int(key)
            except (TypeError, ValueError):
                return None

    entries = [(number_of(key, box), str(key), box) for key, box in inventory.boxes.items()]
    entries.sort(key=lambda item: (item[0] is None, item[0] if item[0] is not None else 0, item[1]))
    issued = 0
    for _number, key, box in entries:
        if box.bid is None:
            issued += 1
            box.bid = issued
        else:
            issued = max(issued, int(box.bid))
        inventory.boxes[key] = box
    inventory.box_ids_issued = max(inventory.box_ids_issued, issued)


def _write_migration_receipt(directory: Path, name: str, receipt: dict) -> None:
    """The receipt beside the store, in `legacy-json/MIGRATED.json`'s shape and for its
    reason: a later question about what a migration did has an answer that is not a diff of
    two builds. Best effort — a read-only or full disk must not make an already-committed
    upgrade look like a failure."""
    with contextlib.suppress(OSError):
        folder = Path(directory) / MIGRATIONS_DIRNAME
        folder.mkdir(parents=True, exist_ok=True)
        files.write_json(folder / name, receipt)


def box_ids_issued(conn: sqlite3.Connection) -> int:
    """The high-water mark for `Box.bid` (D145). 0 where none has been issued."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (BOX_IDS_ISSUED,)).fetchone()
    if row is None:
        return 0
    try:
        return max(0, int(row[0]))
    except (TypeError, ValueError):
        return 0


def orders_synced_at(conn: sqlite3.Connection) -> Optional[str]:
    """When the last complete order sync ended, or None."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (ORDERS_SYNCED_AT,)).fetchone()
    return str(row[0]) if row and row[0] else None


def orders_sync_unread(conn: sqlite3.Connection) -> List[str]:
    """The keys of the held orders the last complete order sync could not read."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (ORDERS_SYNC_UNREAD,)).fetchone()
    return [str(key) for key in json.loads(row[0])] if row and row[0] else []


def set_orders_sync_unread(conn: sqlite3.Connection, keys: Optional[Sequence[str]]) -> None:
    """Record them, empty included. None writes nothing."""
    if keys is None:
        return
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (ORDERS_SYNC_UNREAD, json.dumps(list(keys)))
    )


def set_orders_synced_at(conn: sqlite3.Connection, value: Optional[str]) -> None:
    """Record it. None, or the figure the file already holds, writes nothing."""
    if value is None or value == orders_synced_at(conn):
        return
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (ORDERS_SYNCED_AT, value)
    )


def live_checked_at(conn: sqlite3.Connection, sku: Optional[str] = None) -> Optional[str]:
    """When the export of the last live check that wrote was taken, or None. With `sku`, the newest
    such export that had a row for it and did not hold it back."""
    key = LIVE_CHECKED_AT if sku is None else f"{LIVE_CHECKED_AT}:{sku}"
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return str(row[0]) if row and row[0] else None


def set_live_checked_at(conn: sqlite3.Connection, value: str, skus: Iterable[str] = ()) -> None:
    """Record a live check that wrote: when its export was taken, and each SKU it read. A SKU's time
    never moves back, so an older file uploaded later does not undo a newer read."""
    conn.execute("BEGIN IMMEDIATE")
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (LIVE_CHECKED_AT, value))
    conn.executemany(
        "INSERT INTO meta (key, value) VALUES (?, ?) "
        "ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE excluded.value > meta.value",
        [(f"{LIVE_CHECKED_AT}:{sku}", value) for sku in skus],
    )
    conn.execute("COMMIT")


def match_sweep_on(conn: sqlite3.Connection) -> bool:
    """Whether the background reader is switched on. Off where the row is absent."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (MATCH_SWEEP,)).fetchone()
    return bool(row) and row[0] == "on"


def set_match_sweep(conn: sqlite3.Connection, on: bool) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (MATCH_SWEEP, "on" if on else "off")
    )


def photos_relocated(conn: sqlite3.Connection) -> Optional[str]:
    """When every photograph reached the card's own name, or None.

    THE GATE ON THE LEGACY PHOTOGRAPH ADDRESS. `store/photos.find` reads
    `captures/cards/box<N>/<idx>.jpg` only while this is None, which is what keeps every
    screen drawing during a resumable move of 4.45 GB — and once it is set that address is
    never consulted again, so the fallback cannot quietly become permanent.
    """
    row = conn.execute(
        "SELECT value FROM meta WHERE key = ?", (PHOTOS_RELOCATED,)
    ).fetchone()
    if row is None or not row[0]:
        return None
    return str(row[0])


def set_box_ids_issued(conn: sqlite3.Connection, value: int) -> None:
    """Record the mark. NEVER LOWERED: a caller handing back a smaller figure than the file
    holds is a snapshot that was read before somebody else issued an id, and honouring it
    would hand that id out twice."""
    current = box_ids_issued(conn)
    wanted = max(current, max(0, int(value or 0)))
    if wanted == current:
        return
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (BOX_IDS_ISSUED, str(wanted))
    )


def _open(db_path: Path) -> sqlite3.Connection:
    # `isolation_level=None` is autocommit: this module issues BEGIN/COMMIT itself, so a
    # transaction is exactly as wide as `Store.write()` says and never as wide as the
    # sqlite3 module guesses from the first statement it sees.
    conn = sqlite3.connect(str(db_path), isolation_level=None, timeout=files.LOCK_TIMEOUT_SECONDS)
    conn.execute(f"PRAGMA busy_timeout = {int(files.LOCK_TIMEOUT_SECONDS * 1000)}")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = FULL")
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


# `open_read_only`'s own bound on its retry — see the function's own docstring for why 3
# and never a bare `while True`. Every real race measured closes on its second attempt.
OPEN_READ_ONLY_MAX_ATTEMPTS = 3


class TooManyRaces(RuntimeError):
    """`open_read_only` hit `OPEN_READ_ONLY_MAX_ATTEMPTS` without a clean open — see its
    own docstring. Not a `sqlite3` exception, so a caller can tell this refusal apart from
    a genuine database error.
    """


def open_read_only(db_path: Path) -> sqlite3.Connection:
    """The one read-only door onto a store file. It never migrates, and it sees every commit.

    NOT `connect`. `connect` always runs `_ensure_schema`, so a preview that opened the store
    through it would PERFORM the migration it claims to preview. Every reader that must not
    migrate opens here instead: `cli/cmd_cards.py`'s previews, `scripts/identity-replay.py`,
    `scripts/d240-tolerance-fit.py`, `scripts/cid-selftest.py`, `scripts/status.py`'s store
    census and `scripts/price-postings-recovery.py` — the last two used to open a bare
    `mode=ro` connection directly, which fails on exactly the cold, fully-committed state
    this door exists to read (see the paragraph below).

    `mode=ro` ALWAYS. SQLite refuses every write through this connection, and the database
    file is never changed.

    PLAIN `mode=ro` IS TRIED FIRST, ALWAYS, BECAUSE IT IS ALREADY CORRECT WHENEVER IT OPENS.
    `_open` above puts the store in WAL mode. A commit lands in `store.sqlite-wal` first. It
    reaches the main file only at a checkpoint, and a checkpoint runs when the last connection
    closes. Plain `mode=ro` reads the WAL through the `-shm` index a live writer already
    keeps, so it sees every commit, checkpointed or not, and it creates no file of its own.
    It only refuses when the store has no side files at all: a cold, fully-checkpointed
    store, or a fresh `.backup` copy (the backup API folds committed WAL pages into the
    copy's own main file). In that one state every commit is already IN the main file, so
    `immutable=1` is exact, and it is the only case this function falls back to it.

    THE FALLBACK IS KEYED ON WHAT MAKES `immutable=1` SAFE, NEVER ON WHICH ERROR THE PLAIN
    OPEN RAISED. PR #463's CI is what forced this: the identical fixture (a cold store, a
    directory denied the write permission SQLite needs to create `-shm`) raised "unable to
    open database file" (`SQLITE_CANTOPEN`) on this Mac's SQLite 3.54.0, but "attempt to
    write a readonly database" on CI's Linux SQLite 3.45.1 — and neither guess at THAT
    build's own error code held either: its real `sqlite_errorname` was neither
    `SQLITE_CANTOPEN_*` nor `SQLITE_READONLY_CANTINIT`, the two this function tried naming
    in turn. A build's wording, and even its own result code, for "I could not set up to
    read the WAL" is not a fact this function can enumerate in advance. What IS a fact,
    checkable directly: `immutable=1` reads the main file exactly as it stands, so it is
    correct precisely when the main file ALREADY holds every commit — which is exactly what
    an absent or empty `-wal` says. So ANY `sqlite3.OperationalError` from the plain open is
    read as "could not set up to read the WAL" and falls back, UNLESS `-wal` already holds
    real content: a live, uncheckpointed commit the main file does not yet have, which
    `immutable=1` would silently miss. In that one case the plain open's own refusal — a
    permission error, a genuine lock conflict, whatever it was — is the true answer, and is
    raised rather than swallowed.

    `sqlite3.connect(...)` ITSELF NEVER RAISES THAT ERROR — IT IS LAZY. SQLite does not touch
    the file, the WAL or the side files until the first statement runs, so a bare `connect()`
    on a store with no side files SUCCEEDS and only the first read on it fails. A version of
    this function that only called `connect()` and returned would never see the failure it
    means to catch, and would hand every caller a connection that raises on its first real
    query instead. `PRAGMA schema_version` is the first statement here, for exactly that
    reason: the cheapest read that forces the open, on any store, schema or none. THE
    IMMUTABLE CONNECTION GETS THE SAME FORCED OPEN, for the opposite reason: a genuinely
    corrupt or unreadable main file must raise HERE, never be handed back as a connection
    that looks fine until its first real query.

    THE FALLBACK REOPENS ITS OWN CHECK, BECAUSE THE FIRST CHECK IS THE FAILED OPEN ABOVE, AND
    TIME PASSES BETWEEN A FAILED OPEN AND THE NEXT ONE. A commit landing in that gap creates
    `store.sqlite-wal` where a moment ago there was none, and an `immutable=1` connection
    opened after that never rereads it — SQLite's own docs for `immutable`: a file that
    changes under an immutable connection "might return incorrect query results and/or
    SQLITE_CORRUPT errors". Measured before this closed: `cards identity --write` found 0
    SKUs in a `skus` table a committed fill had just written, and bound nothing. T7 failed on
    CI for this reason. So the fallback re-checks the WAL immediately AFTER opening
    `immutable=1`, not before: if a commit reached it after all, that immutable snapshot is
    exactly the stale one this whole function exists to refuse, so it is closed and the
    plain `mode=ro` open is tried again — which now succeeds, because the commit that raced
    it left side files behind for it to read.

    THE RETRY IS BOUNDED AT `OPEN_READ_ONLY_MAX_ATTEMPTS`, NEVER A BARE `while True`. Every
    real race closes on its second attempt — the retry's own plain `mode=ro` open succeeds
    because the commit that raced it left side files behind. A bound that low would still
    self-terminate in every case measured; it stays a stated bound rather than an unbounded
    waiter loop on principle, and raises `TooManyRaces` by name if a commit somehow keeps
    landing in this exact gap on every attempt, rather than spinning forever.

    `harness.tests.t7.store_core.check_open_read_only` proves the store half, and
    records the plain open's own `sqlite_errorname`/message in its pass line, so CI's own log
    names the real code the next time a build disagrees. `check_open_read_only_race` forces
    the gap deterministically, by monkeypatching `sqlite3.connect` to land a commit the
    instant this function asks for the `immutable=1` connection, and proves it is caught
    rather than served stale. `check_open_read_only_wal_present_never_falls_back` proves the
    other half: a plain-open failure while `-wal` genuinely holds a commit is raised, never
    swallowed, whatever shape that failure takes.
    """
    if not db_path.is_file():
        raise FileNotFoundError(f"no store at {db_path}")
    wal = Path(f"{db_path}-wal")
    for _attempt in range(OPEN_READ_ONLY_MAX_ATTEMPTS):
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        try:
            conn.execute("PRAGMA schema_version")  # forces the lazy open now, not later
            return conn
        except sqlite3.OperationalError:
            conn.close()
            if wal.is_file() and wal.stat().st_size > 0:
                # `-wal` genuinely holds a commit the main file does not yet have, so
                # `immutable=1` would be exact only by accident. Whatever this refusal
                # means — a real permission problem, a lock conflict, anything — it is not
                # this function's to swallow. THE SHAPE OF THE ERROR NEVER MATTERS HERE,
                # only the WAL's own state does — see the docstring's own account of why
                # naming build-specific error codes was tried twice and failed twice.
                raise
        conn = sqlite3.connect(f"file:{db_path}?mode=ro&immutable=1", uri=True)
        try:
            conn.execute("PRAGMA schema_version")  # forces THIS open too — a genuinely
            # corrupt or unreadable main file raises HERE, never handed back as a connection.
        except sqlite3.OperationalError:
            conn.close()
            raise
        if not (wal.is_file() and wal.stat().st_size > 0):
            return conn
        # THE GAP FIRED: a commit landed between the failed plain open above and this
        # immutable one. Side files exist now, so the retry's plain `mode=ro` open succeeds
        # and reads the commit correctly — never trust the immutable connection we just made.
        conn.close()
    raise TooManyRaces(
        f"The store could not be opened for reading: a write landed in the way {OPEN_READ_ONLY_MAX_ATTEMPTS} times in a row. "
        "Try again, and if it repeats, restart the app on the Mac."
    )


def connect(directory: Path, *, locked: bool = False) -> sqlite3.Connection:
    """The store's database, created empty or imported from the legacy files on first open.

    `locked` says the caller already holds `files.exclusive` — `Store.write()` does — and
    the import must not take it again: an flock is held per open file description, so a
    second handle in the same process would wait on the first until the timeout.
    """
    directory = Path(directory)
    db_path = path(directory)
    if not db_path.is_file():
        directory.mkdir(parents=True, exist_ok=True)
        if legacy_present(directory):
            _import_legacy(directory, locked=locked)
    conn = _open(db_path)
    _ensure_schema(conn, directory=directory, locked=locked)
    return conn


# --------------------------------------------------------------------------- source


class SqliteSource:
    """`store/rows.py`'s `Source` over one table. The only thing here that names a table."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        table: str,
        columns: Sequence[str],
        fixed: Optional[Dict[str, Any]] = None,
    ):
        self.conn = conn
        self.table = table
        self.columns = tuple(columns)
        self.payload_fields = PAYLOAD_FIELDS.get(table, ())
        # A composite-keyed table (`queues`) is one `Rows` per fixed value: every query
        # carries `queue = ?` and every write stores it.
        self.fixed = dict(fixed or {})

    def _where(self, equals: Dict[str, Any]) -> Tuple[str, list]:
        clauses, params = [], []
        for name, value in list(self.fixed.items()) + list(equals.items()):
            if name not in self.columns and name not in self.fixed:
                raise KeyError(f"{self.table} has no indexed column {name!r}")
            if value is None:
                clauses.append(f"{name} IS NULL")
            else:
                clauses.append(f"{name} = ?")
                params.append(value)
        return (" WHERE " + " AND ".join(clauses)) if clauses else "", params

    def get(self, key: str) -> Optional[str]:
        where, params = self._where({})
        where = (where + " AND " if where else " WHERE ") + "key = ?"
        row = self.conn.execute(
            f"SELECT payload FROM {self.table}{where}", params + [str(key)]
        ).fetchone()
        return None if row is None else row[0]

    def has(self, key: str) -> bool:
        where, params = self._where({})
        where = (where + " AND " if where else " WHERE ") + "key = ?"
        return self.conn.execute(
            f"SELECT 1 FROM {self.table}{where}", params + [str(key)]
        ).fetchone() is not None

    def count(self) -> int:
        where, params = self._where({})
        return int(self.conn.execute(f"SELECT COUNT(*) FROM {self.table}{where}", params).fetchone()[0])

    def all(self) -> Iterable[Tuple[str, str]]:
        where, params = self._where({})
        return self.conn.execute(
            f"SELECT key, payload FROM {self.table}{where} ORDER BY key", params
        ).fetchall()

    def where(self, equals: Dict[str, Any]) -> Iterable[Tuple[str, str]]:
        where, params = self._where(equals)
        return self.conn.execute(
            f"SELECT key, payload FROM {self.table}{where} ORDER BY key", params
        ).fetchall()

    def select(self, columns: Sequence[str], equals: Dict[str, Any]) -> Iterable[Tuple[str, tuple]]:
        for name in columns:
            if name not in self.columns and name not in self.payload_fields:
                raise KeyError(f"{self.table} has no indexed column {name!r}")
        where, params = self._where(equals)
        # A row whose payload is not JSON reads as having none of these, never as a failed query.
        wanted = ", ".join(
            f"CASE WHEN json_valid(payload) THEN json_extract(payload, '$.{name}') END"
            if name in self.payload_fields
            else name
            for name in columns
        )
        rows = self.conn.execute(
            f"SELECT key, {wanted} FROM {self.table}{where} ORDER BY key", params
        ).fetchall()
        return [(row[0], tuple(row[1:])) for row in rows]

    def pluck(self, column: str, keys: Sequence[str]) -> Iterable[Tuple[str, Any]]:
        """`(key, column value)` for the named keys that exist: one indexed `key IN` query per
        500 keys, under SQLite's bound-variable limit."""
        if column not in self.columns:
            raise KeyError(f"{self.table} has no indexed column {column!r}")
        where, params = self._where({})
        joiner = " AND " if where else " WHERE "
        found: list = []
        for start in range(0, len(keys), 500):
            chunk = list(keys[start : start + 500])
            marks = ",".join("?" * len(chunk))
            found += self.conn.execute(
                f"SELECT key, {column} FROM {self.table}{where}{joiner}key IN ({marks})",
                params + chunk,
            ).fetchall()
        return [(row[0], row[1]) for row in found]

    def select_in(self, columns: Sequence[str], column: str, values: Sequence[Any]) -> Iterable[Tuple[str, tuple]]:
        """`(key, columns)` of the rows whose indexed `column` (or `key`) is one of `values`: one
        `IN` query per chunk of this connection's bound-variable limit, so the statement count is
        flat in the number of values and the cost follows them, never the table."""
        for name in (*columns, *(() if column == "key" else (column,))):
            if name not in self.columns:
                raise KeyError(f"{self.table} has no indexed column {name!r}")
        where, params = self._where({})
        joiner = " AND " if where else " WHERE "
        size = self.conn.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER) - len(params)
        found: list = []
        for start in range(0, len(values), size):
            chunk = list(values[start : start + size])
            marks = ",".join("?" * len(chunk))
            found += self.conn.execute(
                f"SELECT key, {', '.join(columns)} FROM {self.table}{where}{joiner}{column} IN ({marks}) ORDER BY key",
                params + chunk,
            ).fetchall()
        return [(row[0], tuple(row[1:])) for row in found]

    def payloads(self, keys: Sequence[str]) -> Iterable[Tuple[str, str]]:
        """`(key, payload)` for the named keys that exist, whole rows, in one indexed `key IN`
        query per chunk. A chunk is this connection's own bound-variable limit (250,000 on the
        SQLite Python 3.12 ships), not `pluck`'s 500, so a caller's statement count stays flat
        in its key count far past any live listing count (T7 read budget, rule 8)."""
        where, params = self._where({})
        joiner = " AND " if where else " WHERE "
        size = self.conn.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER) - len(params)
        found: list = []
        for start in range(0, len(keys), size):
            chunk = list(keys[start : start + size])
            marks = ",".join("?" * len(chunk))
            found += self.conn.execute(
                f"SELECT key, payload FROM {self.table}{where}{joiner}key IN ({marks})",
                params + chunk,
            ).fetchall()
        return found

    def high_water(
        self, column: str, equals: Dict[str, Any], unreadable: Sequence[str]
    ) -> Tuple[int, bool]:
        """`(MAX(column) over rows matching equals, or 0; whether ANY row of the table has a
        NULL in one of `unreadable`)` — two indexed probes, no row read. `next_index`'s
        answer (D192 follow-on): the NULL columns are exactly the records `int()` refuses."""
        for name in (column, *unreadable):
            if name not in self.columns:
                raise KeyError(f"{self.table} has no indexed column {name!r}")
        where, params = self._where(equals)
        top = self.conn.execute(
            f"SELECT MAX({column}) FROM {self.table}{where}", params
        ).fetchone()[0]
        base, base_params = self._where({})
        joiner = " AND " if base else " WHERE "
        nulls = " OR ".join(f"{name} IS NULL" for name in unreadable)
        bad = self.conn.execute(
            f"SELECT 1 FROM {self.table}{base}{joiner}({nulls}) LIMIT 1", base_params
        ).fetchone()
        # Clamped at 0 like the walk's `highest = 0`: a box holding only idx <= 0 answers 1.
        return (0 if top is None else max(0, int(top))), bad is not None

    def count_by(self, column: str) -> Dict[Any, int]:
        """`{value: row count}` for one indexed column: one GROUP BY, no row read."""
        if column not in self.columns:
            raise KeyError(f"{self.table} has no indexed column {column!r}")
        where, params = self._where({})
        return {row[0]: int(row[1]) for row in self.conn.execute(
            f"SELECT {column}, COUNT(*) FROM {self.table}{where} GROUP BY {column}", params
        ).fetchall()}

    def distinct(self, column: str) -> Iterable[Any]:
        if column not in self.columns:
            raise KeyError(f"{self.table} has no indexed column {column!r}")
        where, params = self._where({})
        return [row[0] for row in self.conn.execute(
            f"SELECT DISTINCT {column} FROM {self.table}{where}", params
        ).fetchall()]

    def top(
        self, column: str, limit: int, columns: Sequence[str]
    ) -> Iterable[Tuple[str, tuple]]:
        """`(key, column values)` for the `limit` rows with the highest `column`, descending,
        NULLs excluded. One indexed-column ORDER BY LIMIT, never a load of every row to sort
        in Python."""
        query, params = self._ranked(column, columns)
        rows = self.conn.execute(f"{query} LIMIT ?", params + [limit]).fetchall()
        return [(row[0], tuple(row[1:])) for row in rows]

    def descending(
        self, column: str, columns: Sequence[str]
    ) -> Iterator[Tuple[str, tuple]]:
        """`top` for a caller that passes over some rows, so cannot say how many it needs
        (D192/item 2, Home's hero deck). One statement, stepped as the caller asks, so it
        reads the index only as far as the caller goes."""
        query, params = self._ranked(column, columns)
        with contextlib.closing(self.conn.execute(query, params)) as cursor:
            for row in cursor:
                yield row[0], tuple(row[1:])

    def _ranked(self, column: str, columns: Sequence[str]) -> Tuple[str, list]:
        """The `(statement, parameters)` behind `top` and `descending`."""
        if column not in self.columns:
            raise KeyError(f"{self.table} has no indexed column {column!r}")
        for name in columns:
            if name not in self.columns:
                raise KeyError(f"{self.table} has no indexed column {name!r}")
        where, params = self._where({})
        where = (where + f" AND {column} IS NOT NULL") if where else f" WHERE {column} IS NOT NULL"
        wanted = ", ".join(columns)
        return f"SELECT key, {wanted} FROM {self.table}{where} ORDER BY {column} DESC", params

    # ----------------------------------------------------------------- the writes

    def upsert(self, key: str, columns: Dict[str, Any], payload: dict) -> None:
        """Write one row, replacing the one at this key.

        `ON CONFLICT (<primary key>) DO UPDATE`, AND IT WAS `INSERT OR REPLACE` UNTIL D172
        GAVE THIS TABLE A SECOND UNIQUENESS CONSTRAINT. The two are identical while the
        primary key is the only thing a row can collide on, and they stop being identical
        the moment one is not — because `OR REPLACE` resolves a conflict in ANY constraint
        by DELETING the conflicting row. `cards_cid` is UNIQUE, so under the old form a
        second card carrying a name another card already held did not refuse: it silently
        deleted that other card's row, and the store came back one card short with no error.

        THAT MATTERED BECAUSE THE INDEX IS LOAD-BEARING IN AN ARGUMENT, not merely tidy. The
        photograph's path is a pure function of the name (`store/photos.py`), and the claim
        that two cards can never compose one path rests entirely on two cards never holding
        one name. An index that cannot refuse cannot support that claim. Found by
        `scripts/cid-selftest.py:case_two_captures_cannot_compose_one_photograph_path`,
        which asserted the refusal and watched the insert succeed.

        THE CONFLICT TARGET IS NAMED RATHER THAN LEFT OPEN, which is the whole fix: this
        resolves a collision on the row's OWN identity and lets every other constraint
        raise. `queues` is the one table with a composite key, and it is the reason the
        target is built from `self.fixed` rather than hard-coded to `key`.

        UNREACHED IN PRODUCTION TODAY and repaired anyway: a cid is the sha256 of a
        photograph, so two cards holding one name means two records of one photograph, and
        `allocate_capture`'s capture-id replay guard stands in front of that. A guard whose
        correctness depends on another guard never failing is one this repo writes down; a
        constraint that cannot fire is one it fixes.
        """
        self.upsert_many([(key, columns, payload)])

    def upsert_many(self, rows: Sequence[Tuple[str, Dict[str, Any], dict]]) -> None:
        """`upsert` for every `(key, columns, payload)`, in one statement per chunk of the bound-variable limit.

        ONE STATEMENT, NEVER ONE PER ROW. Each statement lets go of the interpreter lock and waits to
        take it back, so a row-by-row write held the store for as long as other requests ran Python."""
        names = list(self.fixed) + ["key"] + list(self.columns) + ["payload"]
        marks = "(" + ", ".join("?" for _ in names) + ")"
        # The primary key, which for every table but `queues` is `key` alone.
        target = ", ".join(list(self.fixed) + ["key"])
        # Everything that is not part of the key gets written on a collision. `excluded` is
        # SQLite's name for the row the INSERT was carrying.
        assignments = ", ".join(
            f"{name} = excluded.{name}" for name in list(self.columns) + ["payload"]
        )
        size = self.conn.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER) // len(names)
        for start in range(0, len(rows), size):
            chunk = rows[start : start + size]
            values: list = []
            for key, columns, payload in chunk:
                values += [*self.fixed.values(), str(key)]
                values += [columns.get(name) for name in self.columns]
                values.append(payload_text(payload))
            self.conn.execute(
                f"INSERT INTO {self.table} ({', '.join(names)}) VALUES {', '.join([marks] * len(chunk))} "
                f"ON CONFLICT ({target}) DO UPDATE SET {assignments}",
                values,
            )

    def rewrite(self, key: str, state: str, payload: str, was: str) -> bool:
        """Set one row's `state` column and raw payload text, only if its state is `was`.

        For a row `parse` refuses, which `upsert` cannot write: it takes a parsed record's columns.
        Returns whether a row changed. DEBT59's release and its undo are the only callers.
        """
        cur = self.conn.execute(
            f"UPDATE {self.table} SET state = ?, payload = ? WHERE key = ? AND state = ?",
            [state, payload, str(key), was],
        )
        return cur.rowcount == 1

    def delete(self, key: str) -> None:
        self.delete_many([key])

    def delete_many(self, keys: Sequence[str]) -> None:
        """Delete every one of `keys`, in one statement per chunk, as `upsert_many` writes."""
        where, params = self._where({})
        joiner = " AND " if where else " WHERE "
        size = self.conn.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER) - len(params)
        for start in range(0, len(keys), size):
            chunk = [str(key) for key in keys[start : start + size]]
            marks = ",".join("?" * len(chunk))
            self.conn.execute(f"DELETE FROM {self.table}{where}{joiner}key IN ({marks})", params + chunk)


def source(conn: sqlite3.Connection, table: str, fixed: Optional[Dict[str, Any]] = None) -> SqliteSource:
    return SqliteSource(conn, table, TABLES[table], fixed)


# ---------------------------------------------------------------------------- flush


def flush_rows(rows: Rows) -> Tuple[int, int]:
    """Write one mapping's diff through its own source. `(deleted, upserted)`.

    EVERY TOUCHED KEY IS CLEARED BEFORE ANY IS WRITTEN, AND THAT IS ABOUT A TRANSIENT STATE
    RATHER THAN ABOUT THE RESULT. A re-key is a delete and an insert — `do_remove_card`'s
    mid-box renumber moves card 4 to index 3, card 5 to index 4, and so on up the box — so
    part-way through the second loop the row at `2/3` carries card 4's name while the row at
    `2/4` still carries it too, because that row has not been rewritten yet. The end state is
    fine and the intermediate one is not, and `cards_cid` is an IMMEDIATE constraint: SQLite
    checks it per statement, not at COMMIT, and it has no deferred form for a unique index.

    So the first pass clears every key the second pass will write. It costs one extra DELETE
    per upserted row inside a transaction that is already paying an fsync, and it is what
    lets the UNIQUE index stay strict — which matters, because that index is what makes two
    cards unable to compose one photograph's path (`store/photos.py`).

    IT DOES NOT WEAKEN THE CONSTRAINT, which is the property worth stating: clearing the
    TOUCHED keys leaves every untouched row in place, so two rows genuinely ending up with
    one name still collide and still raise. `scripts/cid-selftest.py`'s
    `case_two_captures_cannot_compose_one_photograph_path` is the proof, and it fires from a
    second session against a row the first one left behind.

    FOUND BY THE RENUMBER AND NOT BY REASONING. `INSERT OR REPLACE` hid it completely — it
    resolved the transient collision by DELETING the other row — which is the same masking
    that let a duplicate name pass silently, and both were one defect.
    """
    src = rows.source
    if src is None:
        raise files.StoreError(f"{rows.spec.name} is not bound to the database")
    deleted, upserts = rows.changes()
    src.delete_many([*deleted, *(key for key, _columns, _payload in upserts)])
    src.upsert_many(upserts)
    rows.flushed(upserts)
    return len(deleted), len(upserts)


def append_events(conn: sqlite3.Connection, events: Iterable[dict]) -> int:
    count = 0
    for event in events:
        conn.execute(
            "INSERT INTO events (at, event, position, payload) VALUES (?, ?, ?, ?)",
            (
                event.get("at"),
                event.get("event"),
                event.get("position"),
                json.dumps(event, sort_keys=True),
            ),
        )
        count += 1
    return count


def append_postings(conn: sqlite3.Connection, postings: Iterable[dict]) -> int:
    """One `INSERT` per posting, never a `REPLACE` and never keyed on anything a caller could
    collide with by accident — `store/postings.py`'s whole argument. A second posting of a
    SKU already in this table is a second row, always, which is what makes this table worth
    building at all.
    """
    count = 0
    for posting in postings:
        conn.execute(
            "INSERT INTO price_postings (at, sku, price, source, run, replaced) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                posting.get("at"),
                posting.get("sku"),
                posting.get("price"),
                posting.get("source"),
                posting.get("run"),
                posting.get("replaced"),
            ),
        )
        count += 1
    return count


def postings_for_sku(conn: sqlite3.Connection, sku: str) -> List[dict]:
    """Every posting this ledger holds for one SKU, oldest first — the whole point of
    keeping more than one row per SKU."""
    rows = conn.execute(
        "SELECT id, at, sku, price, source, run, replaced FROM price_postings "
        "WHERE sku = ? ORDER BY id",
        (str(sku),),
    ).fetchall()
    return [
        {
            "id": row[0], "at": row[1], "sku": row[2], "price": row[3],
            "source": row[4], "run": row[5], "replaced": row[6],
        }
        for row in rows
    ]


def postings_count(conn: sqlite3.Connection) -> int:
    """How many postings this ledger holds in total — what
    `scripts/price-postings-recovery.py`'s measurement reads to say how few there are next to
    the store's real history of prices asked."""
    return int(conn.execute("SELECT COUNT(*) FROM price_postings").fetchone()[0])


def history(conn: sqlite3.Connection) -> List[dict]:
    """Every event, in the order it was written. Refuses the whole log over one bad row.

    `files.read_jsonl`'s rule carried over unchanged: a log with a row that will not parse is
    a log that cannot be trusted about what it does say, and the readers that depend on it
    — the sale and retirement reversals — already degrade to "origin unknown" rather than
    guessing (`server/capture_server.py:_origin`). The message names the row so a person
    with the `sqlite3` CLI can find it.
    """
    out = []
    for row_id, text in conn.execute("SELECT id, payload FROM events ORDER BY id").fetchall():
        try:
            out.append(json.loads(text))
        except ValueError as exc:
            raise files.StoreError(
                f"History entry {row_id} in the store could not be read. Nothing was changed. Restore the store from a backup with make restore."
            ) from exc
    return out


def events_named(conn: sqlite3.Connection, *names: str) -> List[dict]:
    """Every event of these names, newest first by the row's own id. `history`'s narrower sibling (D134).

    Inventory's Deleted boxes shelf wants only `buried` lines, not a full-table load and filter in Python —
    `history()` stays the reversal readers' full scan (`_state_before_sale` and its twin
    need the whole ordered sequence to find the line just before the one they are asked
    about), and this is the read a screen makes instead. The `event` column holds
    `append_events`' own denormalised copy of the payload's `event` key, and `_INDEXES`
    indexes it, so `WHERE event IN (...)` is an index search. Same
    one-bad-row refusal as `history()`, for the same reason.
    """
    out = []
    marks = ",".join("?" * len(names))
    rows = conn.execute(
        f"SELECT id, payload FROM events WHERE event IN ({marks}) ORDER BY id DESC", names
    ).fetchall()
    for row_id, text in rows:
        try:
            out.append(json.loads(text))
        except ValueError as exc:
            raise files.StoreError(
                f"History entry {row_id} in the store could not be read. Nothing was changed. Restore the store from a backup with make restore."
            ) from exc
    return out


def newest_event(conn: sqlite3.Connection, matches: Callable[[dict], bool]) -> Optional[dict]:
    """The newest event `matches` accepts, or None. It reads newest first and stops there.
    Same one-bad-row refusal as `history()`: a row it cannot read, it cannot rule out."""
    for row_id, text in conn.execute("SELECT id, payload FROM events ORDER BY id DESC"):
        try:
            event = json.loads(text)
        except ValueError as exc:
            raise files.StoreError(
                f"History entry {row_id} in the store could not be read. Nothing was changed. Restore the store from a backup with make restore."
            ) from exc
        if matches(event):
            return event
    return None


def box_cards(conn: sqlite3.Connection, box: int, queue: str) -> List[tuple]:
    """`(key, run, cid, state, sku, reason, identity_source, game)` of one box's cards, in one statement.
    `reason` is the question `queue` still holds open for the card, or None."""
    return conn.execute(
        "SELECT cards.key, cards.run, cards.cid, cards.state, cards.sku, queues.reason, cards.identity_source, cards.game "
        "FROM cards "
        "LEFT JOIN queues ON queues.queue = ? AND queues.key = cards.key AND queues.cleared_by_human = 0 "
        "WHERE cards.box = ? ORDER BY cards.key",
        (queue, box),
    ).fetchall()


def events_at(conn: sqlite3.Connection, key: str, exact: bool = False) -> List[dict]:
    """Every event that could bear on one position, oldest first. `history()`'s scoped
    sibling for the reversal readers (`_answer_before`, `_clearing_event`,
    `_state_before_sale`, `_state_before_retirement`), which today load the whole table and
    filter it in Python.

    SCOPED TO THE BOX, NEVER TO THE BARE POSITION, and that is not a wider margin chosen for
    safety — it is what correctness requires. A `renumbered` line's `position` is the
    DELETED card's own key, not any mover's (`server/capture_server.py:_history`, called
    from the mid-box delete), so a mover's own reversal has to see a line filed under a
    DIFFERENT position in the same box to learn a shift happened above it (D10 ruling 1).
    `position` is always `f"{box}/{index}"` (`store/master.py:position_key`), so every
    event that could matter to a reversal at `key` shares its box's prefix, and that is
    exactly the set `_answer_before`, `_clearing_event`, `_state_before_sale` and
    `_state_before_retirement` scan for today after loading everything ever written.

    GLOB, NOT LIKE. GLOB does a byte comparison and SQLite's optimiser turns a literal-prefix
    GLOB into a range scan on the `events_position` index regardless of
    `case_sensitive_like` — measured on this schema: `EXPLAIN QUERY PLAN` for
    `... WHERE position GLOB '3/*'` reports `SEARCH events USING INDEX events_position
    (position>? AND position<?)`, the same index `history()`'s unindexed full scan never
    touches. No new column and no migration: `position` has been a plain, indexed column
    since this table's DDL, unconditionally, for every schema version this store has ever
    carried.

    A `key` that is not `box/index` cannot be box-scoped, and this never guesses at one: it
    falls back to the full, slow, correct read rather than silently returning an empty or
    wrong-scoped list to a caller whose answer feeds a refusal message.

    `exact=True` reads only the lines filed under `key` itself, an equality search on the
    same index. It is for a reader that skips every other position (`_state_before_sale`,
    `_state_before_retirement`) and so has no use for the box's other lines or its
    `renumbered` markers.

    Same one-bad-row refusal as `history()` and `events_named()`, for the identical reason.
    """
    box = str(key).split("/", 1)[0]
    if exact:
        rows = conn.execute(
            "SELECT id, payload FROM events WHERE position = ? ORDER BY id", (str(key),)
        ).fetchall()
    elif not box.isdigit():
        return history(conn)
    else:
        rows = conn.execute(
            "SELECT id, payload FROM events WHERE position GLOB ? ORDER BY id",
            (f"{box}/*",),
        ).fetchall()
    out = []
    for row_id, text in rows:
        try:
            out.append(json.loads(text))
        except ValueError as exc:
            raise files.StoreError(
                f"History entry {row_id} in the store could not be read. Nothing was changed. Restore the store from a backup with make restore."
            ) from exc
    return out


def dump_tables(conn: sqlite3.Connection) -> Dict[str, List[tuple]]:
    """Every table's rows, ordered. What T7 compares where it used to compare file bytes."""
    out: Dict[str, List[tuple]] = {}
    for table in list(TABLES) + ["events", "price_postings"]:
        order = (
            "id" if table in ("events", "price_postings")
            else ("queue, key" if table == "queues" else "key")
        )
        out[table] = conn.execute(f"SELECT * FROM {table} ORDER BY {order}").fetchall()
    return out


# ------------------------------------------------------------------ the legacy import


@contextmanager
def _already_locked():
    yield


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _import_legacy(directory: Path, *, locked: bool = False) -> None:
    """Build `store.sqlite` from the legacy JSON files, then move them to `legacy-json/`.

    ORDER IS THE SAFETY. The database is built under a temporary name, filled inside one
    transaction, and renamed into place with `os.replace` BEFORE any legacy file moves; a
    crash at any point before the rename leaves the JSON files exactly where they were and
    a stray `.migrating` file this function deletes on the next attempt. A crash between the
    rename and the move leaves both in place, which `make status` reports and this module
    resolves by never reading the JSON again.

    Deferred imports of the dataclass modules, because `store/master.py` must not be an
    import-time dependency of the module that opens the file it is stored in.
    """
    from store.cache import Cache
    from store.master import Inventory
    from store.orders import Ledger
    from store.queues import MAIN, PARKED, Queue

    directory = Path(directory)
    with (_already_locked() if locked else files.exclusive(directory)):
        db_path = path(directory)
        if db_path.is_file():
            return  # somebody else got here first, under the same lock
        staging = db_path.with_name(db_path.name + ".migrating")
        for stray in (staging, Path(str(staging) + "-wal"), Path(str(staging) + "-shm")):
            if stray.exists():
                stray.unlink()

        sources = {name: directory / name for name in legacy_present(directory)}

        def document(name: str):
            # A store that never had a queue, a cache or an order feed has no such file,
            # and `Store.read()` always read an absent one as empty.
            return files.read_json(sources[name]) if name in sources else None

        inventory = Inventory.parse(document(LEGACY_INVENTORY))
        # THE LEGACY STORE'S BOXES GET THEIR TRUE INDEX HERE (D145), because the
        # staging database is created fresh at the CURRENT schema version and so never passes
        # through `_add_box_ids`. Same rule and same order as that step: ascending box number,
        # additive, and a box that somehow already has an id keeps it.
        _number_legacy_boxes(inventory)
        cache = Cache.parse(document(LEGACY_CACHE))
        review = Queue.parse(MAIN, document(LEGACY_REVIEW))
        parked = Queue.parse(PARKED, document(LEGACY_PARKED))
        ledger = Ledger.parse(document(LEGACY_ORDERS))
        events = files.read_jsonl(sources[LEGACY_HISTORY]) if LEGACY_HISTORY in sources else []

        conn = _open(staging)
        try:
            _ensure_schema(conn)
            conn.execute("BEGIN IMMEDIATE")
            counts: Dict[str, int] = {}
            for name, rows in (
                ("cards", inventory.cards),
                ("boxes", inventory.boxes),
                ("listings", inventory.listings),
                ("identifications", cache.entries),
                ("orders", ledger.orders),
                ("fulfilment", ledger.fulfilment),
            ):
                src = source(conn, name)
                for key, obj in rows.items():
                    src.upsert(key, rows.spec.columns(obj), rows.spec.dump(obj))
                counts[name] = len(rows)
            for queue in (review, parked):
                src = source(conn, "queues", {"queue": queue.name})
                for key, obj in queue.entries.items():
                    src.upsert(key, queue.entries.spec.columns(obj), queue.entries.spec.dump(obj))
                counts[f"queues.{queue.name}"] = len(queue.entries)
            counts["events"] = append_events(conn, events)
            set_box_ids_issued(conn, inventory.box_ids_issued)
            conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('migrated_at', ?)",
                (datetime.now(timezone.utc).isoformat(timespec="milliseconds"),),
            )
            conn.execute("COMMIT")
            # The WAL must be folded into the file before the rename, or the renamed file
            # is the database as it was before the import and the WAL is orphaned.
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            conn.close()
        for side in (Path(str(staging) + "-wal"), Path(str(staging) + "-shm")):
            if side.exists():
                side.unlink()
        os.replace(staging, db_path)

        # The reversible export: moved, never deleted, and receipted with each file's digest
        # so a later question about what was imported has an answer.
        legacy = legacy_dir(directory)
        legacy.mkdir(parents=True, exist_ok=True)
        receipt = {
            "migrated_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "database": DB_NAME,
            "counts": counts,
            "files": {},
            "reverse": (
                f"delete {DB_NAME}, {DB_NAME}-wal and {DB_NAME}-shm, then move every file "
                f"in {LEGACY_DIRNAME}/ back up one level"
            ),
        }
        for name, src_path in sources.items():
            receipt["files"][name] = {"sha256": _sha256(src_path), "bytes": src_path.stat().st_size}
            shutil.move(str(src_path), str(legacy / name))
        files.write_json(legacy / RECEIPT_NAME, receipt)
