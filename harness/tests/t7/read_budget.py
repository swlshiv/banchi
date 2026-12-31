"""T7 group: the server read budget, per route (D173, a rule that can be enforced is).

INCIDENT: `GET /capture/sitting` took up to 71.6 s on the owner's store, because it walked a
box once per card. PR #711 fixed it. Nothing in the suite counted work per request, so the
same shape could return in any other read route unseen. This check counts WORK, never wall time.

WHAT IT DOES. One fixture store is built at two sizes, S and 2S (the box count stays fixed,
the card, order and queue counts double). Every GET route of `CaptureHandler.do_GET`, plus the
read-only POSTs in `POST_READS`, is called once per size through a real in-process server.
`COUNTERS` are read per request: SQL statements (sqlite's trace callback on every connection
`store/db` opens), `json.loads` calls in `store/rows`, `records_in`, `layout_of`,
`_Places.__init__`, `Store.read`, `Store.write`, `read_sidecar` and `read_export`. Two more are read
only for the routes in `PHOTO_WALK_FREE`: `scan` (calls to `sidecar.scan`) and `walk` (directory
entries listed under the photograph roots, `captures/` and `photos/`).

Eight rules:
1. EXACT BUDGET. `BUDGET[route]` holds each counter's value at size S. Over it fails. Under it
   fails with "lower to N" (the `UNSCOPED_WALK_EXPECTED` ratchet in `scripts/docs_audit/core.py`).
2. GROWTH. `CONSTANT` counters must be equal at S and 2S. `json_loads` and `read_sidecar` may
   grow with the rows returned. A growing constant counter fails, unless `KNOWN_OVER` holds
   it. `KNOWN_OVER[(route, counter)] = (at S, at 2S)` must match exactly. It only shrinks: a
   counter that is now constant, or lower, fails with "remove" or "lower to".
3. ROUTES. A route `do_GET` serves with no `ROUTE_URLS` or `EXEMPT` row fails by name. So does a
   row for a route that is gone.
   Some routes are budgeted on their miss path only: DEBT85.
4. INDEX. EXPLAIN QUERY PLAN runs on every SELECT a route made. A `SCAN <table>` not in
   `SCAN_ALLOWED` fails. A stale `SCAN_ALLOWED` entry fails. The list only shrinks.
5. PHOTO WALK. A route in `PHOTO_WALK_FREE` answers from the store and a few named photographs. It
   calls `sidecar.scan` zero times and lists zero directory entries under the photograph roots, at
   S and 2S. INCIDENT: `POST /pipeline/waiting` with `{"state": "captured"}` took up to 132 s on the
   owner's store, because a state selection fell back to a scan of every photograph (rglob, is_file,
   one JSON read each) to keep a few cards. `read_sidecar` alone cannot see a walk that reads none.
   The rows are the three selections the store can answer alone: `state`, `since`, and `state` with `box`.
   A drawer, id, section, game, keys or run term with no state or time is also answered from the store, but its photograph
   guard lists the roots once, so it is not a row here: `check_store_answers_without_a_walk` holds it to no scan and one listing.
   The keyed preflight row is measured on a fixture with no stray photograph; `STRAY_KEYS_ROW` is the same keys with strays.

6. JSON FLAT. A route in `JSON_FLAT` parses the same number of rows at S and 2S, so its work follows the rows it
   answers and never the store. INCIDENT: `GET /boxes` took up to 35 s, `GET /search` up to 28 s and
   `GET /capture/sitting` up to 72 s on the owner's store, because `_Places` walked each box it touched through
   `Inventory.records_in`, which parses a whole `Card` per record, to read an index, a name, a state, a game and an
   order that are all indexed columns. `check_box_walk_json_flat` holds the rule on a fixture of its own. The shared
   fixture cannot: the sitting and the search hits there grow with the store, and a card already parsed as a hit hides
   its box from the walk. Here each answer is three rows at every size, in boxes that grow.

7. QUEUE FLAT. `GET /queues` makes the same number of SQL statements at S and 2S while its queued entries double, each on a
   position of its own. The answer grows by design (a row per entry), so unlike rule 6 the rows answered are held to the
   queued count and `json_loads` may follow them; the statements may not. The shared fixture queues the same three positions
   at every size (`entry(4, 1 + n % 3)`), so a statement per queued card is a constant there and only
   `check_queue_read_flat`, on a fixture of its own, can see it grow.

8. LIVE WIRE FLAT. `GET /pipeline/pricing` and `GET /pipeline/markdowns/<stamp>/table` both call `pipeline_routes._live_wire`, so
   each makes the same number of SQL statements at S and 2S while its live listings double. The shared fixture holds no live
   export, so `_live_wire` answers no rows there and a statement per listing cannot show. Measured: three per listing, the
   archive summary (`_market_on`), the `listings` row and the `readings` row (a `Rows.get` each, where one bulk read serves
   all). `check_live_wire_flat` builds a live export, a reading, a first-live day and an archive bucket for every listing, on a
   fixture of its own, and holds the answered rows to the count.

9. WORKLIST WORK. `GET /pipeline/pricing` does each piece of work once per read, on fixtures of its own. INCIDENT: it took
   2.0 s of processor time at 3,000 rows and 3.3 s at 6,000, and it runs on every load of Pricing.
   - `check_worklist_places_flat`: doubling the copies adds no statement and works out no box divider again.
   - `check_worklist_ledger_index`: what one more run costs does not grow with the SKUs on the list.
   - `check_worklist_walks_own_skus`: what one more run costs does not grow with the rows of its export.
   - `check_worklist_runs_opened_once`: each run is opened once.
   - `check_worklist_unused_run_work`: nothing is worked out per run that the answer then drops, and only the rows the
     list draws are priced.
   - `check_live_wire_asks_archive_for_figures`: the archive is asked, and a bucket built, only where a figure can come of it.
   - `check_last_sales_builds_no_card`: the last sales parse no sold card.
   - `check_worklist_unsent_per_run`: two runs that share a SKU still each count their own copies only.
10. CLEARS READ ONCE. `GET /pricing` (`check_pricing_clears_one_query`) makes the same number of statements however many
    cards the kept clears hold. It asked the store once per cleared card, twice over.

Two checks hold the answer of those selections to the full scan (`sidecar.scan` over every photograph,
then `narrow`):
- `check_selection_scan_equivalence`: the answer equals the scan key for key, in the same order, for a
  store where every photograph that claims a chosen key belongs to a chosen card.
- `check_selection_drops_strays`: the one place the answer differs from the scan. A photograph whose
  sidecar claims a chosen key but belongs to an unchosen card, or to no card, is not returned. A chosen
  card's own photograph always is.
- `check_selection_reads_under_the_given_home`: `resolve` finds the chosen cards' photographs under the `home` it is
  given when that is not `files.home()`, for a state and for a keys selection, and reads only those.

Four checks hold the store's answer for `box`, `bid`, `section`, `game` and `run` (no `sidecar.scan` in any of them):
- `check_store_answers_without_a_walk`: no scan on a stray-free world, and one listing of the roots for each form the guard reads.
- `check_selection_forms_equal_the_scan`: every form's answer equals the scan plus `narrow`, at the empty store and a full one.
- `check_stray_photograph_takes_the_scan`: one photograph no card owns sends those terms, keys and runs to the scan, and the answer keeps it.
- `check_no_store_takes_the_scan`: with no store file, those terms scan, answer as the scan does, and create no store.
- `check_moved_card_judged_by_its_record`: a card moved after its capture is in the drawer its record names, with and without a stray.

One check holds the answers of the three `JSON_FLAT` reads to `PINS`:
- `check_box_walk_equivalence`: the box rows, the positions with their neighbours, and the order the sitting and the
  search answer in, for a small world that holds every shape the walk reads (`PIN_WORLD`). `PINS` holds those rows.

One check holds the waiting route's answer to a moved card, in every form the route takes:
- `check_waiting_route_judges_moved_card`: the answer keys the moved card by its record, `{}`, `keys`, `run`, `paths` and
  `state` alike, and a `moved` selection is empty, because a tombstone holds no photograph.

The per-request memos (`check_memo_*`) hold each reader to a rule that is read off a counter and never off time. A repeat
call over unchanged files adds no `misses` to its `files.FileMemo`, and a file given a new version adds one.
`MarketMemory`'s `disk_reads` counts the catalog lists read from disk, so a list it already holds adds none. An edit a
caller makes to what a memo handed it never reaches the next read (`check_memo_held_*`).

Three checks hold what parsed price files (`tcgcsv.read_export`) cost:
- `check_memo_export_cells_kept_once`: equal cells and header names are one object, within a file and over all files.
- `check_memo_export_cells_freed`: a cell of a file which left the cache is held by nothing.
- `check_memo_export_rows_built_as_read`: `parse` holds no second copy of the whole file while it builds the rows. A list of
  every line, or a text buffer of the file, costs CPU on every read. It counts bytes (`tracemalloc`), not time.
"""

from __future__ import annotations

import copy
import csv
import itertools
import json
import os
import re
import shutil
import sqlite3
import sys
import time
import tracemalloc
from pathlib import Path

from harness.tests import Checks
from harness.tests.home import run_folder
from harness.tests.t7 import server_routes
from harness.tests.t7.common import (
    ARTICUNO_SKU,
    DUNSPARCE_SKU,
    REPO_ROOT,
    QuietHandler,
    _spawn_server,
    capture_payload,
    entry,
    fake_cid,
    identifications_for,
    isolated_home,
    photograph,
    request,
    seam_run, cid_at,
)
from cli import cmd_reprice, runs
from identify import sidecar
from pipeline import corpus, games, holdings, join, pricehistory, pricerefresh, selection as selection_mod, tcgcsv, worklist
from server import capture_server, pipeline_routes, send_routes
from store import db, files, master, orders as order_store, photos, rows
from store.readings import Reading
from store.session import Store
from store.pricearchive import PriceArchive
from store.skus import SkuRow

TABLE_STAMP = "20260102-000000"  # the one markdown the table route reads; the other markdown routes keep their 404 stamp
SIZES = (150, 300)  # S and 2S: cards, orders and queue entries
BOXES = (1, 2, 3)

COUNTERS = (
    "sql", "json_loads", "records_in", "layout_of", "places",
    "store_read", "store_write", "read_sidecar", "read_export",
)
CONSTANT = ("sql", "records_in", "layout_of", "places", "store_read", "store_write", "read_export")
# Counted on every request, budgeted only for `PHOTO_WALK_FREE`: a whole-store selection walks the disk by design.
WALK_COUNTERS = ("scan", "walk")

# Routes `do_GET` serves that this check does not call, each with the reason. A route listed
# here is named, never silent; "no budget row" for any other route fails.
EXEMPT = {
    "/tcg/sets": "opens a socket to TCGplayer",
}

# One concrete URL per route key. A key is a literal path, or the name of the module's regex.
# `{run}`, `{cid}` are filled from the fixture.
ROUTE_URLS = {
    "/status": "/status",
    # The Session button's read: the save-time file and the Mac check, no card store, so its budget is zero.
    "/session": "/session",
    "/inventory": "/inventory",
    "_INVENTORY_BOX_RE": "/inventory/1",
    # The take-off's read on a card that is not a master_set pull: the fixture holds none, and a
    # master_set card would move every box row. Budgeted on the refusal path (as DEBT85 is).
    "_TAKE_OFF_RE": "/inventory/4/1/take-off",
    "/inventory/recent": "/inventory/recent?limit=3",
    "/inventory/history": "/inventory/history",
    "/queues": "/queues",
    "/capture/sitting": "/capture/sitting",
    "/boxes": "/boxes",
    "/graveyard": "/graveyard",
    "/games": "/games",
    "/orders": "/orders",
    "/codes": "/codes",
    "/codes/lots": "/codes/lots",
    "/search": "/search?q=SKU",
    "/skus/photos": "/skus/photos?sku=SKU1",
    "_REVIEW_CATALOG_RE": "/review/4/1/catalog?q=a",
    "_BOX_LISTINGS_RE": "/boxes/1/listings",
    "_BOX_PHOTOS_RE": "/boxes/1/photos",
    "_BOXES_ITEM_RE": "/boxes/1",
    "_PHOTO_BY_CARD_RE": "/photo/by-card/{cid}",
    "_PHOTO_RE": "/photo/4/1",
    "/pricing": "/pricing",
    "/pipeline/pricing": "/pipeline/pricing",
    "/pipeline/value": "/pipeline/value",
    "/pipeline/sets": "/pipeline/sets",
    "/pipeline/price-now": "/pipeline/price-now?sku=SKU1",
    "/pipeline/trends-saved": "/pipeline/trends-saved",
    "/pipeline/movers": "/pipeline/movers",
    "/pipeline/price-facts": "/pipeline/price-facts?sku=SKU1",
    "/pipeline/prices/refresh": "/pipeline/prices/refresh",
    "/pipeline/holdings-value": "/pipeline/holdings-value",
    "/pipeline/submissions": "/pipeline/submissions",
    "/pipeline/match": "/pipeline/match",
    "/pipeline/match/sweep": "/pipeline/match/sweep",
    "/pipeline/runs": "/pipeline/runs",
    "/pipeline/markdowns": "/pipeline/markdowns",
    "/pipeline/sends": "/pipeline/sends",
    # Its own read, not a field on `/pipeline/sends`: it scans every retired card (master-set spec, section 5).
    "/pipeline/sends/owed": "/pipeline/sends/owed",
    "_MARKDOWN_TABLE_RE": "/pipeline/markdowns/{table_stamp}/table",
    "_MARKDOWN_HISTORY_RE": "/pipeline/markdowns/20260101-000000/history?sku=SKU1",
    "_MARKDOWN_TRENDS_RE": "/pipeline/markdowns/20260101-000000/trends?sku=SKU1",
    "_SEND_FILE_RE": "/pipeline/sends/20260101-000000/file?name=import.csv",
    "_MARKDOWN_FILE_RE": "/pipeline/markdowns/20260101-000000/file?name=a.csv",
    "_RUN_FILE_RE": "/pipeline/runs/{run}/file?name=export.csv",
    "_RUN_PRICING_RE": "/pipeline/runs/{run}/pricing",
    "_RUN_HISTORY_RE": "/pipeline/runs/{run}/history?sku=SKU1",
    "_RUN_TRENDS_RE": "/pipeline/runs/{run}/trends?sku=SKU1",
    "_PRODUCT_REALIZED_RE": "/pipeline/products/SKU1/realized",
    "_PRODUCT_HISTORY_RE": "/pipeline/products/SKU1/history",
    "_RUN_SCOPE_RE": "/pipeline/runs/{run}/scope",
    "_RUN_ITEM_RE": "/pipeline/runs/{run}",
    "_SHIPPING_FILE_RE": "/shipping/batches/abc/file",
    # The label routes (D326) are budgeted on their miss path, as DEBT85 is: the fixture holds no label row and no held
    # batch, and a label row scales with the labels bought, never with the cards. The token is 32 hex that no row owns.
    "/shipping/labels": "/shipping/labels",
    "_SHIPPING_LABEL_PDF_RE": "/shipping/labels/0123456789abcdef0123456789abcdef/pdf",
    "_SHIPPING_BATCH_LABELS_PDF_RE": "/shipping/batches/abc/labels/pdf",
    "/stock/mix": "/stock/mix",
    "/slabs": "/slabs",
    "_SLABS_ITEM_RE": "/slabs/psa/12345678",
}

# The POST reads whose answer is a few cards chosen by the store: a card state, a capture time, a state in one box.
# Their fixture adds a prep (`_waiting_prep`).
STATE_ROW = "POST /pipeline/waiting state"
SINCE_ROW = "POST /pipeline/waiting since"
STATE_BOX_ROW = "POST /pipeline/waiting state box"
WAITING_ROWS = (STATE_ROW, SINCE_ROW, STATE_BOX_ROW)

# `_build` stamps its cards with the clock, so the `since` row cuts at a date no run can pass, and the box 9 cards are
# moved before it (`_waiting_prep`).
LONG_AGO = "2019-01-01T00:00:00+00:00"
WAITING_SINCE = "2020-01-01"

# The keyed preflight row answers from the store only on a fixture with no stray photograph, so its budget is measured
# on one (`STRAY_FREE_ROWS`). The same keys on the fixture WITH strays make the scan: `STRAY_KEYS_ROW` is that cost.
STRAY_KEYS_ROW = "POST /pipeline/preflight keys with strays"
STRAY_FREE_ROWS = ("POST /pipeline/preflight keys",)

# Read-only POSTs, named by hand: `do_GET` cannot list them.
POST_READS = {
    "POST /pipeline/waiting": ("/pipeline/waiting", {}),
    "POST /inventory/copies": ("/inventory/copies", {"skus": ["SKU1", "SKU2"]}),
    "POST /pipeline/preflight": ("/pipeline/preflight", {}),
    "POST /pipeline/preflight keys": ("/pipeline/preflight", {"keys": ["4/1", "4/2"]}),
    STRAY_KEYS_ROW: ("/pipeline/preflight", {"keys": ["4/1", "4/2"]}),
    "POST /orders/walk-plan": ("/orders/walk-plan", {"keys": ["tcgplayer:o-1", "tcgplayer:o-2"]}),
    # What `RunsComposer.selectionOf` sends for the "needed" start. The answer is the captured cards that have a photograph.
    STATE_ROW: ("/pipeline/waiting", {"state": "captured"}),
    SINCE_ROW: ("/pipeline/waiting", {"since": WAITING_SINCE}),
    STATE_BOX_ROW: ("/pipeline/waiting", {"state": "captured", "box": [4]}),
}

# Cards that are photographed in the fixture, and captured after `_waiting_prep`: 4/1, 4/2 and 4/3. It is the whole
# answer of each row in `WAITING_ROWS`, and it must be equal at S and 2S or the row could never be flat.
WAITING_ANSWER = 3

# The one route whose fixture adds cards of its own, after every other route has been measured, so
# their counts do not move: sold, unlisted, retired and moved cards, which is the hit path of
# `GET /stock/mix` and not only its empty path (DEBT85). Cards scale with the size, SKUs do not.
MIX_ROUTE = "/stock/mix"


def _mix_prep(size: int) -> None:
    from datetime import datetime, timedelta, timezone

    stamp = (datetime.now(timezone.utc) - timedelta(days=3)).isoformat()
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for k in range(12):
            snapshot.skus.entries[f"SKU{k}"] = SkuRow(
                product_line="Riftbound League of Legends Trading Card Game", set_name="Origins",
                product_name=f"Card {k}", number=str(k), rarity="Rare", condition="Near Mint", grade=None,
                printing=None, first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
            )
            snapshot.readings.entries[f"SKU{k}"] = Reading(market="1.25", at=1_700_000_000, source="t7", kind="run")
        for n in range(size // 3):
            card, _ = inv.allocate_capture(BOXES[n % len(BOXES)], cid=fake_cid(f"mix-{n}"))
            kind = n % 4
            if kind == 0:
                card.sku, card.state, card.state_at = f"SKU{n % 12}", master.SOLD, stamp
            elif kind == 1:
                card.sku, card.state, card.rarity_claim, card.set_hint = None, master.CAPTURED, ["Rare"], "Origins"
            elif kind == 2:
                card.sku, card.state = f"SKU{n % 12}", master.RETIRED
            else:
                card.sku, card.state = f"SKU{n % 12}", master.MOVED


def _waiting_prep(checks: Checks, size: int) -> None:
    """Freezes the answer of every row in `WAITING_ROWS` at `WAITING_ANSWER` cards for every size.

    `seam_run` photographs one more box 9 card for every 50 of the size, and all of them are `captured` and stamped with
    the clock, so the photographed cards a selection keeps would be 6 at S and 9 at 2S: a read of exactly those sidecars
    would look like growth. The box 9 cards leave `captured` and move to `LONG_AGO` here, as a joined run's cards leave
    `captured`. They keep their photographs, so a read of the sidecar of every photographed card still grows, and fails."""
    with Store().write() as snapshot:
        for card in snapshot.inventory.cards.values():
            if card.box == 9:
                card.state, card.captured_at = master.IDENTIFIED, LONG_AGO
    inventory = Store().read().inventory
    photographed = [
        card for card in inventory.cards.values()
        if photos.find(card.cid, card.box, card.index, relocated=False) is not None
    ]
    by_state = [card for card in photographed if card.state == master.CAPTURED]
    by_time = [card for card in photographed if (card.captured_at or "") >= WAITING_SINCE]
    for what, kept in (("captured", by_state), ("captured since the cut", by_time)):
        checks.equal(len(kept), WAITING_ANSWER, f"7. the waiting rows' fixture holds {WAITING_ANSWER} photographed cards {what} at size {size}")


# Routes that would shell out: the child is replaced by a fake that exits 0, so the in-process half
# is what is counted. route -> (module, name, replacement).
STUBS = {
    "POST /pipeline/preflight": (pipeline_routes, "_run_sync", lambda argv, timeout: (0, "")),
    "POST /pipeline/preflight keys": (pipeline_routes, "_run_sync", lambda argv, timeout: (0, "")),
    STRAY_KEYS_ROW: (pipeline_routes, "_run_sync", lambda argv, timeout: (0, "")),
}

# route -> {"status": the HTTP status the fixture must get, counter: value at size S}. A counter
# at 0 is omitted. A route whose status changes fails, so a hit path never turns into a 404 unseen.
BUDGET = {
    '/status': {"status": 200, 'sql': 25, 'json_loads': 3, 'store_read': 1},
    '/session': {"status": 200},
    '/inventory': {"status": 200, 'sql': 23, 'json_loads': 161, 'places': 1, 'store_read': 1},
    '_INVENTORY_BOX_RE': {"status": 200, 'sql': 25, 'json_loads': 51, 'records_in': 1, 'places': 1, 'store_read': 1},
    # 409: the card at 4/1 is not a master_set pull, so the miss path. See the ROUTE_URLS row.
    '_TAKE_OFF_RE': {"status": 409, 'sql': 11, 'json_loads': 1, 'store_read': 1},
    # The deck draws each card's finish off its SKU row: one statement and one parse for the fixture's SKU.
    '/inventory/recent': {"status": 200, 'sql': 19, 'json_loads': 5, 'places': 1, 'store_read': 1},
    '/inventory/history': {"status": 200, 'sql': 12, 'store_read': 1},
    # sql 23: 20 statements that do not depend on the queued entries (the store open, both queues, the queued cards' states,
    # box 4's name, positions, columns and order) and 3 that read the queued claims in one pass: `_Places.read_claims` plucks
    # `game`, `cid` and `capture_id` for every queued position, one statement per column. `game_entry` and `_queue_row` answer
    # from that read, so no card is fetched or parsed per queued position. The fixture queues the same 3 positions at every
    # size (`entry(4, 1 + n % 3)`), so this row cannot show a per-card read come back: `check_queue_read_flat` holds it.
    '/queues': {"status": 200, 'sql': 20, 'json_loads': 4, 'places': 1, 'store_read': 1},
    '/capture/sitting': {"status": 200, 'sql': 185, 'json_loads': 86, 'places': 1, 'store_read': 1},
    '/boxes': {"status": 200, 'sql': 41, 'json_loads': 5, 'places': 1, 'store_read': 1},
    '/graveyard': {"status": 200, 'sql': 20, 'store_read': 1},
    '/games': {"status": 200},
    '/orders': {"status": 200, 'sql': 186, 'json_loads': 300, 'store_read': 1},
    # Each code with a photograph says where it is (`join.said_place`), which only the store holds: one open, each box read once.
    '/codes': {"status": 200, 'sql': 10, 'store_read': 1},
    '/codes/lots': {"status": 200},
    '/search': {"status": 200, 'sql': 175, 'json_loads': 150, 'places': 1, 'store_read': 1},
    '/skus/photos': {"status": 200, 'sql': 13, 'json_loads': 163, 'store_read': 1},
    '_REVIEW_CATALOG_RE': {"status": 200, 'sql': 12, 'json_loads': 2, 'store_read': 1, 'read_export': 1},
    '_BOX_LISTINGS_RE': {"status": 200, 'sql': 20, 'json_loads': 1, 'store_read': 1},
    '_BOX_PHOTOS_RE': {"status": 200, 'sql': 16, 'json_loads': 51, 'records_in': 2, 'store_read': 1},
    '_BOXES_ITEM_RE': {"status": 404},
    '_PHOTO_BY_CARD_RE': {"status": 200},
    '_PHOTO_RE': {"status": 200, 'sql': 11, 'json_loads': 1, 'store_read': 1},
    '/pricing': {"status": 200},
    # The bought count (D273) reads every order, one parse each, and their pulls by key: 2 statements.
    # The stood-down cards (D37) are 2 statements more.
    '/pipeline/pricing': {"status": 200, 'sql': 44, 'json_loads': 162, 'store_read': 2, 'read_export': 3},
    '/pipeline/value': {"status": 200, 'sql': 218, 'json_loads': 170, 'store_read': 3},
    # sql 13: the retired-cards read and the buried-lines read behind `collected` (the master-set spec, section 3).
    '/pipeline/sets': {"status": 200, 'sql': 13, 'store_read': 1},
    '/pipeline/price-now': {"status": 200, 'sql': 12, 'store_read': 1},
    '/pipeline/trends-saved': {"status": 200},
    '/pipeline/movers': {"status": 200, 'sql': 11, 'json_loads': 1, 'store_read': 1},
    # sql 13: a SKU with no saved strip reads the price archive once for one (`_archive_strip`).
    '/pipeline/price-facts': {"status": 200, 'sql': 13, 'json_loads': 13, 'store_read': 1},
    '/pipeline/prices/refresh': {"status": 200},
    '/pipeline/holdings-value': {"status": 200, 'sql': 25, 'json_loads': 150, 'store_read': 1},
    '/pipeline/submissions': {"status": 200, 'sql': 11, 'store_read': 1},
    '/pipeline/match': {"status": 200, 'sql': 2},
    '/pipeline/match/sweep': {"status": 200, 'sql': 10},
    '/pipeline/runs': {"status": 200, 'sql': 16, 'json_loads': 5, 'store_read': 1},
    '/pipeline/markdowns': {"status": 200},
    '/pipeline/sends': {"status": 200, 'sql': 44, 'store_read': 4},
    # sql 11: the retired-card read the owed list makes. The fixture holds no master_set pull, so it lists none.
    '/pipeline/sends/owed': {"status": 200, 'sql': 11, 'store_read': 1},
    # THE MIX ROW: one `cards` statement joined to `skus`, `readings` and `boxes` (docs/specs/sales-screen.md,
    # Mix, "Route"). `sql` is the store open's own statements plus that one, equal at S and 2S.
    '/stock/mix': {"status": 200, 'sql': 11, 'store_read': 1},
    # One store open (11 statements) and one `Store.read`, equal at S and 2S: the on_hand count must come from that one read, never a query per row.
    # MY SLABS (D320), on SEEDED tables (`_seed_slabs`: size // 10 slabs, each with a snapshot and three sales, two slabs
    # sharing one sale). The item route is a hit: its statements follow its own three sales, so they are equal at S and 2S.
    # `/slabs` is the whole list in a fixed number of statements, equal at S and 2S: the store open (10), then one read of `slabs`
    # and one of the sale-links index (the no-sales flag). The newest snapshot rides on the slab row, so the list never reads
    # `slab_snapshots`, a table that gains a row per slab per day. A statement per slab grows with the slab count and fails the
    # growth rule. `json_loads` is one parse per slab row (15 slabs at S).
    '/slabs': {"status": 200, 'sql': 12, 'json_loads': 15, 'store_read': 1},
    '_SLABS_ITEM_RE': {"status": 200, 'sql': 16, 'json_loads': 8, 'store_read': 1},
    # sql 13: the store open (11), then the two reads `_live_wire` makes through `cmd_reprice.last_sales`: the sold cards
    # (`inventory.cards.select`) and the `buried` lines (`inventory.buried_sales`). This fixture holds no live export, so the
    # wire's per-listing work is not here: `check_live_wire_flat` holds that.
    '_MARKDOWN_TABLE_RE': {"status": 200, 'sql': 13, 'json_loads': 0, 'store_read': 1},
    '_MARKDOWN_HISTORY_RE': {"status": 404},
    '_MARKDOWN_TRENDS_RE': {"status": 404},
    '_SEND_FILE_RE': {"status": 404},
    '_MARKDOWN_FILE_RE': {"status": 404},
    '_RUN_FILE_RE': {"status": 200},
    '_RUN_PRICING_RE': {"status": 200, 'sql': 25, 'json_loads': 3, 'store_read': 2},
    '_RUN_HISTORY_RE': {"status": 404},
    '_RUN_TRENDS_RE': {"status": 200, 'sql': 10, 'store_read': 1},
    '_PRODUCT_REALIZED_RE': {"status": 200},
    '_PRODUCT_HISTORY_RE': {"status": 409, 'sql': 16, 'json_loads': 153, 'store_read': 1},
    # One store read: each card's game and set as it claims them now, so the preview and the fetch ask for the same ones.
    '_RUN_SCOPE_RE': {"status": 200, 'sql': 10, 'store_read': 1},
    '_RUN_ITEM_RE': {"status": 200, 'sql': 16, 'json_loads': 5, 'store_read': 1},
    '_SHIPPING_FILE_RE': {"status": 400},
    '/shipping/labels': {"status": 200, 'sql': 12, 'store_read': 1},
    '_SHIPPING_LABEL_PDF_RE': {"status": 404, 'sql': 11, 'store_read': 1},
    # A batch that is not held refuses before any store read.
    '_SHIPPING_BATCH_LABELS_PDF_RE': {"status": 404},
    # 12 statements and one store open, shared by the selection and the claims. The card records are read for the record position.
    'POST /pipeline/waiting': {"status": 200, 'sql': 12, 'store_read': 1, 'read_sidecar': 21},
    'POST /inventory/copies': {"status": 200, 'sql': 46, 'json_loads': 28, 'places': 1, 'store_read': 1},
    # 12 statements and one store open. `_places` reads the cards of the photographs the request listed, and `scope_block` reads records only for captures with no position.
    'POST /pipeline/preflight': {"status": 200, 'sql': 12, 'store_read': 1, 'read_sidecar': 21},
    # 15 statements and one store open. `_places` looks up the cards of the photographs by content name and by legacy position, one `IN` lookup per chunk.
    'POST /pipeline/preflight keys': {"status": 200, 'sql': 15, 'json_loads': 3, 'store_read': 1, 'read_sidecar': 2},
    # The same keys on the fixture WITH unowned photographs. The keyed guard sends the press to the scan, which reads every
    # sidecar under the roots: correctness over speed where a hand-filed photograph exists, so a stray is never skipped.
    # The sidecar count grows with those photographs by design, and is not in `SIDECAR_FLAT`.
    STRAY_KEYS_ROW: {"status": 200, 'sql': 13, 'json_loads': 1, 'store_read': 1, 'read_sidecar': 21},
    'POST /orders/walk-plan': {"status": 200, 'sql': 28, 'json_loads': 30, 'places': 1, 'store_read': 1},
    # One store open, shared by the selection and the claims, and 12 statements. `read_sidecar` is the WAITING_ANSWER cards' own sidecars and nothing else.
    STATE_ROW: {"status": 200, 'sql': 12, 'store_read': 1, 'read_sidecar': WAITING_ANSWER},
    SINCE_ROW: {"status": 200, 'sql': 12, 'store_read': 1, 'read_sidecar': WAITING_ANSWER},
    STATE_BOX_ROW: {"status": 200, 'sql': 12, 'store_read': 1, 'read_sidecar': WAITING_ANSWER},
}

# Keyed routes: `read_sidecar` reads only the named cards' own sidecars, so it is constant too.
# A selection by state or time is the same shape once it is answered from the store: only the chosen cards' sidecars.
SIDECAR_FLAT = ("POST /pipeline/preflight keys", *WAITING_ROWS)

# Routes that must not walk the photograph roots: no `sidecar.scan`, no directory entries listed under `captures/` or `photos/`.
PHOTO_WALK_FREE = WAITING_ROWS

# (route, counter) -> (value at S, value at 2S): a constant counter that still grows. Only shrinks.
KNOWN_OVER = {
    ('/capture/sitting', 'sql'): (185, 341),
    ('/orders', 'sql'): (186, 336),
    ('/search', 'sql'): (175, 325),
    # The statements include the orders and their pulls for the bought count, and the stood-down cards (D37).
    # The growth stays 3.
    ('/pipeline/pricing', 'sql'): (44, 47),
    ('/pipeline/pricing', 'read_export'): (3, 6),
    # One statement more at S and at 2S: the join binds the box 9 Articuno SKU at match (`cli/cmd_join.py` `_bind_matched`).
    # The growth stays 153.
    ('/pipeline/value', 'sql'): (218, 371),
    ('POST /inventory/copies', 'sql'): (46, 70),
}

# EXPLAIN QUERY PLAN `SCAN` allowed today, as `table` (no WHERE) or `table.column` (the WHERE
# column has no index, so the statement walks the table). Only shrinks.
SCAN_ALLOWED = frozenset({
    'boxes',
    'cards',
    'identifications.json_extract',
    'labels',  # GET /shipping/labels is the full list, the same shape as boxes and cards
    'listings',
    'orders',
    'readings',
    'readings_sources',
    'skus',
    'slabs',  # GET /slabs is the full list, the same shape as boxes and cards
})


# --------------------------------------------------------------------------- the routes

def get_routes(method: str = "do_GET") -> list:
    """The route keys `method` (`do_GET` or `do_POST`) serves (`harness/tests/t7/server_routes.py`)."""
    return server_routes.Server(Path(capture_server.__file__).parent).read(method[len("do_"):])[0]


# --------------------------------------------------------------------------- the counters

class _Proxy:
    """A module stand-in: `overrides` by name, every other attribute from the real module."""

    def __init__(self, real, **overrides) -> None:
        self.__dict__["_real"] = real
        self.__dict__.update(overrides)

    def __getattr__(self, name):
        return getattr(self.__dict__["_real"], name)


class _Listing:
    """An `os.scandir` iterator that counts each entry it yields, and is a context manager as `os.scandir`'s is."""

    def __init__(self, inner, bump) -> None:
        self._inner, self._bump = inner, bump

    def __iter__(self):
        return self

    def __next__(self):
        entry = next(self._inner)
        self._bump(1)
        return entry

    def __enter__(self):
        self._inner.__enter__()
        return self

    def __exit__(self, *exc):
        return self._inner.__exit__(*exc)

    def close(self) -> None:
        self._inner.close()


class _Meter:
    """Patches the seams, counts, and puts them back. One request at a time."""

    def __init__(self) -> None:
        self.counts = dict.fromkeys(COUNTERS + WALK_COUNTERS, 0)
        self.selects: set = set()
        self.event_reads = 0  # statements that read the history table
        self._undo: list = []

    def _wrap(self, owner, name, counter, *, ctx=False):
        real = getattr(owner, name)
        meter = self

        def counted(*args, **kwargs):
            meter.counts[counter] += 1
            return real(*args, **kwargs)

        def counted_ctx(*args, **kwargs):
            meter.counts[counter] += 1
            return real(*args, **kwargs)

        setattr(owner, name, counted_ctx if ctx else counted)
        self._undo.append(lambda: setattr(owner, name, real))

    def __enter__(self):
        meter = self
        real_connect = sqlite3.connect

        def connect(*args, **kwargs):
            conn = real_connect(*args, **kwargs)

            def trace(statement):
                meter.counts["sql"] += 1
                if "FROM events" in statement:
                    meter.event_reads += 1
                if statement.lstrip()[:6].upper() == "SELECT":
                    meter.selects.add(statement)

            conn.set_trace_callback(trace)
            return conn

        sqlite3.connect = connect  # every module's connection, not only `store/db.connect`
        self._undo.append(lambda: setattr(sqlite3, "connect", real_connect))

        real_json = rows.json

        def loads(*args, **kwargs):
            meter.counts["json_loads"] += 1
            return real_json.loads(*args, **kwargs)

        rows.json = _Proxy(real_json, loads=loads)
        self._undo.append(lambda: setattr(rows, "json", real_json))

        self._wrap(master.Inventory, "records_in", "records_in")
        self._wrap(master.Inventory, "layout_of", "layout_of")
        real_init = capture_server._Places.__init__

        def init(this, *args, **kwargs):
            meter.counts["places"] += 1
            return real_init(this, *args, **kwargs)

        capture_server._Places.__init__ = init
        self._undo.append(lambda: setattr(capture_server._Places, "__init__", real_init))
        self._wrap(Store, "read", "store_read")
        self._wrap(Store, "write", "store_write", ctx=True)
        self._wrap(sidecar, "read_sidecar", "read_sidecar")
        self._wrap(tcgcsv, "read_export", "read_export")
        self._wrap(sidecar, "scan", "scan")
        self._watch_photo_roots()
        return self

    def _watch_photo_roots(self) -> None:
        """Counts the entries any directory listing returns under `captures/` and `photos/`. `rglob`, `glob`, `iterdir`
        and `os.walk` all list through `os.scandir` or `os.listdir` (Python 3.12, which CI pins), so a walk written inside
        a route is counted as well as the one in `sidecar.scan`. A path built for one card (`is_file`) lists nothing."""
        roots = (str(files.home() / "captures"), str(photos.root()))
        real_scandir, real_listdir = os.scandir, os.listdir

        def bump(n: int) -> None:
            self.counts["walk"] += n

        def watched(args, kwargs) -> bool:
            target = args[0] if args else kwargs.get("path")
            try:
                return os.fspath(target).startswith(roots)
            except TypeError:  # a descriptor, bytes or no path: not one of ours
                return False

        def scandir(*args, **kwargs):
            inner = real_scandir(*args, **kwargs)
            return _Listing(inner, bump) if watched(args, kwargs) else inner

        def listdir(*args, **kwargs):
            names = real_listdir(*args, **kwargs)
            if watched(args, kwargs):
                bump(len(names))
            return names

        os.scandir, os.listdir = scandir, listdir
        self._undo.append(lambda: setattr(os, "scandir", real_scandir))
        self._undo.append(lambda: setattr(os, "listdir", real_listdir))

    def __exit__(self, *exc):
        for undo in reversed(self._undo):
            undo()
        self._undo.clear()


# --------------------------------------------------------------------------- the fixture

SLAB_CERT0 = 12345678  # slab 0 is `psa:12345678`, the cert `ROUTE_URLS["_SLABS_ITEM_RE"]` reads
SLAB_GRADERS = ("psa", "bgs", "sgc")  # `bgs` is stored as `beckett`: more than one grader in the key


def _seed_slabs(snapshot, size: int) -> None:
    """`size // 10` slabs, each with one snapshot and three sales, through `store/slabs.py`'s own writers.

    Slabs 2k and 2k+1 read the same sale `shared-k`, so a sale is linked to two slabs. Per-slab sales stay at three at every
    size, so the item route costs the same at S and 2S while a query run once per slab in `GET /slabs` grows."""
    table = snapshot.slabs
    for n in range(size // 10):
        cert, grader = str(SLAB_CERT0 + n), SLAB_GRADERS[n % len(SLAB_GRADERS)]
        table.add(cert, grader, profile_id=f"profile-{n}", identity={"label": f"Slab {n}", "grade": "10"},
                  subgrades=None, added="2026-01-15")
        table.record_snapshot(
            cert, grader, "2026-01-15", cl_value="10.00", cl_confidence=3, estimated_value="9.50", estimated_confidence=2,
            last_sale_price="9.00", last_sale_date="2026-01-10", population=100, gem_rate=0.5, speed=None,
            ladder=[{"grade": "10", "label": "Gem Mint", "cl_value": "10.00", "cl_confidence": 3}],
        )
        table.record_sales(cert, grader, [
            {"id": f"own-{n}-{part}", "date": f"2026-01-0{part + 1}", "price": "9.00"} for part in range(2)
        ] + [{"id": f"shared-{n // 2}", "date": "2026-01-09", "price": "8.50"}])


def _build(checks: Checks, size: int, *, strays: bool = True) -> dict:
    """The store at one size. Box count is fixed; cards, orders and queue entries scale. `strays=False` files no
    photograph that no card owns, so the keyed and drawer forms the photograph guard reads answer from the store."""
    from datetime import datetime, timedelta, timezone

    runs_made = [
        seam_run(checks, [(9, k, "Articuno", "161", None)])[0] for k in range(1, size // 50 + 1)
    ]
    run = runs_made[0]
    for _ in range(3):  # three real photographs in box 4, for the photo routes
        capture_server.do_capture(capture_payload(4))
    if strays:  # unfiled photographs that scale the full scan
        shelf = files.home().joinpath("captures", "cards", "box6")
        shelf.mkdir(parents=True, exist_ok=True)
        for n in range(size // 10):
            (shelf / f"p{n}.jpg").write_bytes(b"x")
            (shelf / f"p{n}.json").write_text('{"box": 6, "index": %d}' % (n + 1))
    stale = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for n in range(size):
            card, _ = inv.allocate_capture(BOXES[n % len(BOXES)], cid=fake_cid(f"rb-{n}"))
            card.sku = f"SKU{n % 12}"
            if n % 2:
                card.captured_at = stale
        for n in range(size // 3):
            snapshot.review.upsert(entry(4, 1 + n % 3, market="1.00"))
        snapshot.ledger.ingest([
        order_store.OrderRecord(
            source="TCGplayer", number=f"O-{n}",
            placed_at=(datetime.now(timezone.utc) - timedelta(days=n % 28)).isoformat(),
            lines=[order_store.OrderLine(sku=f"SKU{n % 12}", quantity=1)],
        )
        for n in range(size)
        ])
        _seed_slabs(snapshot, size)
    cid = Store().read().inventory.cards[master.position_key(4, 1)].cid
    _write_survey(size)
    return {"run": run.directory.name, "cid": cid, "table_stamp": TABLE_STAMP}


def _write_survey(size: int, skus: tuple = (), cells: dict | None = None) -> None:
    """One markdown whose survey holds `size` live rows (SKU0..), or exactly `skus`, so the table route's work per row shows as growth.
    `cells` maps a SKU to its export row's cells (the survey's `row`); a SKU it does not name keeps `{}`."""
    import json

    from cli import cmd_reprice

    directory = files.inventory_dir() / cmd_reprice.DIRNAME / TABLE_STAMP
    directory.mkdir(parents=True, exist_ok=True)
    named = skus or tuple(f"SKU{n}" for n in range(size))
    rows_ = [
        {"sku": sku, "standing": "offered", "skip": None, "name": sku, "market": "1.00", "row": (cells or {}).get(sku, {})}
        for sku in named
    ]
    (directory / cmd_reprice.SURVEY).write_text(json.dumps({"at": None, "asked": {}, "counts": {}, "source": {}, "skus": rows_}), "utf-8")


# --------------------------------------------------------------------------- the run

def measure(checks: Checks, size: int, *, strays: bool = True, only=None) -> tuple:
    """`({route: {counter: n}}, {table: routes that SCAN it}, {route: status})` at one size. `strays=False` builds the
    fixture with no unowned photograph, and `only` names the rows to measure (None for all of them)."""
    out, selects, statuses, found = {}, {}, {}, {}
    with isolated_home():
        names = _build(checks, size, strays=strays)
        Store().read()
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            calls = {key: ("GET", url.format(**names), None) for key, url in ROUTE_URLS.items() if key != MIX_ROUTE}
            calls.update({key: ("POST", url, body) for key, (url, body) in POST_READS.items()})
            if MIX_ROUTE in ROUTE_URLS:
                calls[MIX_ROUTE] = ("GET", ROUTE_URLS[MIX_ROUTE], None)  # last: its fixture adds cards
            if only is not None:
                calls = {key: call for key, call in calls.items() if key in only}
            origin = capture_server.DEFAULT_ALLOWED_ORIGINS[0]
            for key, (method, url, body) in calls.items():
                if key == MIX_ROUTE:
                    _mix_prep(size)
                if key in WAITING_ROWS:
                    _waiting_prep(checks, size)
                stub = STUBS.get(key)
                real = getattr(stub[0], stub[1]) if stub else None
                if stub:
                    setattr(stub[0], stub[1], stub[2])
                try:
                    with _Meter() as meter:
                        status, _, _ = request(port, method, url, origin=origin, payload=body)
                finally:
                    if stub:
                        setattr(stub[0], stub[1], real)
                out[key] = dict(meter.counts)
                selects[key] = set(meter.selects)
                statuses[key] = status
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
        found = scans(selects, checks)
    return out, found, statuses


def scans(selects: dict, checks: Checks) -> dict:
    """`{key: {routes}}` for every non-covering `SCAN <table>` in an EXPLAIN QUERY PLAN of a counted
    SELECT. The key is `table.column` for the statement's first WHERE column, else `table`."""
    found: dict = {}
    conn = sqlite3.connect(str(db.path(files.inventory_dir())))
    try:
        for route, statements in selects.items():
            for statement in statements:
                try:
                    plan = conn.execute("EXPLAIN QUERY PLAN " + statement).fetchall()
                except sqlite3.Error as exc:
                    checks.note(f"  EXPLAIN failed for {route}: {exc}: {' '.join(statement.split())[:120]}")
                    continue
                where = re.search(r"\bWHERE\s+\(?(\w+)", statement, re.IGNORECASE)
                for *_, detail in plan:
                    match = re.match(r"SCAN (\w+)(?!.*COVERING)", detail)
                    if match and not match.group(1).startswith("sqlite_"):
                        key = match.group(1) + (f".{where.group(1)}" if where else "")
                        found.setdefault(key, set()).add(route)
    finally:
        conn.close()
    return found


def check_server_read_budget(checks: Checks) -> None:
    checks.note("")
    checks.note("SERVER READ BUDGET — work per route, at S and 2S")
    problems: list = []
    served = get_routes()
    known = set(ROUTE_URLS) | set(EXEMPT)
    for route in served:
        if route not in known:
            problems.append(f"route {route!r} has no ROUTE_URLS row and no EXEMPT reason")
    for route in sorted(k for k in known - set(served) if not k.startswith("POST ")):
        problems.append(f"stale row {route!r}: do_GET no longer serves it")
    posted = {f"POST {key}" for key in get_routes("do_POST") if isinstance(key, str) and key.startswith("/")}
    for route, (url, _) in POST_READS.items():
        if f"POST {url}" not in posted:
            problems.append(f"stale row {route!r}: do_POST no longer serves {url}")
    for route in sorted(k for k in set(BUDGET) | set(EXEMPT) if k.startswith("POST ")):
        if route not in POST_READS and route not in EXEMPT:
            problems.append(f"stale row {route!r}: no POST_READS entry")
    from pipeline import pricehistory
    from unittest import mock

    def mirror_has_no_such_product(self, row):
        """The answer a live read of a SKU the mirror does not list gives, so the mirror is not asked.

        That answer is `history_unresolved` (409), which is what BUDGET holds. T7 refuses the network,
        so an unstubbed read would answer 502 and this check would read it as a failure."""
        raise pricehistory.NotResolvable("The price mirror lists no product for this SKU.")

    with mock.patch.object(pricehistory.Market, "reading_for_row", mirror_has_no_such_product):
        small, found, statuses = measure(checks, SIZES[0])
        big, _, _ = measure(checks, SIZES[1])
        # The keyed row answers from the store only where no photograph is a stray, so it is measured on a fixture with none.
        clean_small, _, clean_statuses = measure(checks, SIZES[0], strays=False, only=STRAY_FREE_ROWS)
        clean_big, _, _ = measure(checks, SIZES[1], strays=False, only=STRAY_FREE_ROWS)
    small.update(clean_small)
    big.update(clean_big)
    statuses.update(clean_statuses)
    for route, status in statuses.items():
        if status >= 500:
            problems.append(f"{route} failed with a server error ({status})")
        elif route in BUDGET and BUDGET[route].get("status") != status:
            problems.append(f"{route} status {status}, budget says {BUDGET[route].get('status')}")

    for route in small:
        want = BUDGET.get(route)
        if want is None:
            problems.append(f"{route} has no BUDGET row: {_row(small[route])}")
            continue
        for counter in COUNTERS:
            got, budget = small[route][counter], want.get(counter, 0)
            if got > budget:
                problems.append(f"{route} {counter}: {got} over budget {budget}")
            elif got < budget:
                problems.append(f"{route} {counter}: {got} under budget {budget}, lower to {got}")
        for counter in CONSTANT + (('read_sidecar',) if route in SIDECAR_FLAT else ()):
            now = (small[route][counter], big[route][counter])
            over = KNOWN_OVER.get((route, counter))
            if now[0] == now[1]:
                if over is not None:
                    problems.append(f"{route} {counter} is constant now ({now[0]}): remove its KNOWN_OVER entry")
            elif over is None:
                problems.append(f"{route} {counter} grows with the store: {now[0]} at S, {now[1]} at 2S")
            elif now != over:
                problems.append(
                    f"{route} {counter} KNOWN_OVER {over} measured {now}: "
                    + ", ".join(
                        f"{label} {got} " + (f"over {had}" if got > had else f"under {had}, lower to {got}")
                        for label, got, had in zip(("S", "2S"), now, over)
                        if got != had
                    )
                )
    for route, _counter in sorted(KNOWN_OVER):
        if route not in small:
            problems.append(f"KNOWN_OVER names {route!r}, which is not a route")

    for route in PHOTO_WALK_FREE:
        if route not in small:
            problems.append(f"PHOTO_WALK_FREE names {route!r}, which is not a route")
            continue
        for counter, what in (("scan", "calls to sidecar.scan"), ("walk", "directory entries listed under the photograph roots")):
            now = (small[route][counter], big[route][counter])
            if any(now):
                problems.append(
                    f"{route} makes {what}: {now[0]} at S, {now[1]} at 2S"
                    + (" (grows with the store)" if now[0] != now[1] else "")
                    + ". It must answer from the store and the chosen cards' own photographs, never a scan of every photograph"
                )

    for table, routes in sorted(found.items()):
        if table not in SCAN_ALLOWED:
            problems.append(f"SCAN {table} (routes: {sorted(routes)[:4]}) is not in SCAN_ALLOWED")
    for table in sorted(SCAN_ALLOWED - set(found)):
        problems.append(f"SCAN_ALLOWED names {table}, which no route scans now: remove it")
    for problem in problems:
        checks.ok(False, problem)
    checks.ok(
        not problems,
        f"{len(small)} routes inside their read budget, constant counters equal at S and 2S",
    )


def _row(counts: dict) -> str:
    return "{" + ", ".join(f"{k!r}: {v}" for k, v in counts.items() if v) + "}"


# `detail=paid` over three keys, measured on the build: equal at S and 2S. One of them is the
# set-aside look, one select per chunk of keys. The rows' section and card numbers come from a walk of
# their boxes only.
DETAIL_PAID_SQL = 10


def _detail_read(checks: Checks, size: int) -> tuple:
    """`(status, has_cards, counts, lock_probes)` for one `detail=paid` read over a fixed scope, at one store size."""
    from unittest import mock

    from identify import sweep

    with isolated_home():
        _build(checks, size)
        inv = Store().read().inventory
        keys = [master.position_key(4, n) for n in (1, 2, 3)]  # the fixed scope: three paid cards, whatever the store holds
        for n in (1, 2, 3):
            capture_server.do_put_card(4, n, {"set_hint": "sv9", "cid": cid_at(4, n)})
        inv = Store().read().inventory
        sweep.remember_tried({key: inv.cards[key].capture_id or "" for key in keys})
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        probes = []
        try:
            url = "/pipeline/match/sweep?keys=" + ",".join(keys) + "&detail=paid"
            with mock.patch.object(sweep, "acquire_lock", lambda: probes.append(1)), mock.patch.object(
                sweep, "running", lambda: probes.append(1) or False
            ), _Meter() as meter:
                status, body, _ = request(port, "GET", url, origin=capture_server.DEFAULT_ALLOWED_ORIGINS[0])
            import json

            has = status == 200 and "cards" in json.loads(body)
            return status, has, dict(meter.counts), len(probes), url
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)


def check_detail_read_budget(checks: Checks) -> None:
    """BAND SHEETS 7 (`identify-engine-pick.md`, 10.5): `GET /pipeline/match/sweep?keys=..&detail=paid` is a photo-lane read
    that takes no lock, opens the store read-only (no `Store.read`, no write), and does the same work at S and 2S for a fixed
    scope. It answers `cards`. The pin is measured on the build: this check holds the shape, `BUDGET` the number."""
    checks.note("")
    checks.note("DETAIL READ BUDGET — the sheet's one read, at S and 2S")
    small = _detail_read(checks, SIZES[0])
    big = _detail_read(checks, SIZES[1])
    checks.equal(small[0], 200, "7. the detail read answers")
    checks.ok(small[1] and big[1], "7. it answers `cards`")
    checks.ok(capture_server.photo_lane_path(small[4]), "7. it rides the photo lane")
    checks.equal(small[3] + big[3], 0, "7. it takes no lock (no sweep.running, no sweep.acquire_lock)")
    for counter in ("store_read", "store_write"):
        checks.equal((small[2][counter], big[2][counter]), (0, 0), f"7. it makes no {counter} (the store is opened read-only)")
    for counter in ("sql", "records_in", "layout_of", "places"):
        checks.equal(small[2][counter], big[2][counter], f"7. {counter} is equal at S and 2S for a fixed scope")
    checks.equal(small[2]["sql"], DETAIL_PAID_SQL, "7. detail=paid makes its measured SQL statements (cards and boxes, chunked by key count)")


def check_markdown_table_on_hand(checks: Checks) -> None:
    """7b-29: the markdown table route sends `on_hand` per row, the copies still in a box. A SKU whose copies all
    sold reads 0, a SKU with copies on hand reads n, and a SKU the store never held reads 0."""
    checks.note("")
    checks.note("MARKDOWN TABLE on_hand (7b-29)")
    with isolated_home():
        with Store().write() as snapshot:
            inv = snapshot.inventory
            for n, (sku, state) in enumerate(
                [("SOLD1", master.SOLD), ("SOLD1", master.SOLD), ("HELD3", None), ("HELD3", None), ("HELD3", master.SOLD), ("HELD3", None)]
            ):
                card, _ = inv.allocate_capture(1, cid=fake_cid(f"oh-{n}"))
                card.sku = sku
                if state:
                    card.state = state
        _write_survey(0, ("SOLD1", "HELD3", "NEVER"))
        got = {row["sku"]: row.get("on_hand") for row in pipeline_routes.do_markdown_table(TABLE_STAMP)["skus"]}
    checks.equal(got, {"SOLD1": 0, "HELD3": 3, "NEVER": 0}, "7b-29. the table sends on_hand: 0 when every copy sold, n when n are in a box")


# --------------------------------------------------------------------------- the selection equivalence

OLD, NEW, SINCE = "2026-03-01T10:00:00+00:00", "2026-05-01T10:00:00+00:00", "2026-04-01"

# `(payload, the position keys the answer keeps, in order)`, for the world `_equivalence_world` builds. Each key is where the
# card's RECORD puts the photograph (waiting-page item 178), whatever the sidecar claims: 2/1's photograph is keyed 2/1,
# 4/4's 4/4 and 4/3's 4/3. Scan order is the `captures/cards` root first (path order), then the `photos` root (digest order,
# 9 a b c d e f). Why each answer is what it is:
#   7/1 is a legacy-address photograph, so it comes first in the scan. Card 2/1 is in box 2, so `box` 3 keeps none of it.
#   4/2 is captured OLD, so `since` drops it. 8/1 is identified and kept by `since` alone.
#   A photograph no card owns (4/9, and 6/1 at the legacy address) is a stray: `state` and `since` never keep it, because
#   they keep only the positions the chosen cards hold. 5/1 and 5/2 are cards with no photograph, so they keep nothing.
EQUIVALENCE_CASES = (
    ({"state": "captured"}, ["7/1", "2/1", "4/4", "4/3", "4/2", "4/1"]),
    ({"state": "captured", "since": SINCE}, ["7/1", "2/1", "4/4", "4/3", "4/1"]),
    ({"since": SINCE}, ["7/1", "2/1", "8/1", "4/4", "4/3", "4/1"]),
    ({"state": "captured", "box": [4]}, ["4/4", "4/3", "4/2", "4/1"]),
    ({"state": "captured", "box": [3]}, []),  # card 2/1 is in box 2 (its sidecar's claim of box 3 does not count)
    ({"state": "captured", "box": [5]}, []),
    ({"state": "captured", "box": [7]}, ["7/1"]),
    ({"state": "identified"}, ["8/1"]),
)


def _digest(char: str) -> str:
    """A photograph name chosen by hand: 64 hex digits sort by their first, so the order the files lie in is set here."""
    return char * 64


def _equivalence_world(relocated: bool) -> None:
    """The store and the disk the equivalence cases read. Every shape the full scan answers that a store-driven answer could get wrong:

    - content-store photographs whose names sort the opposite way to their positions (order);
    - 4/3 whose sidecar claims 4/7, a position no card holds, and 4/4 whose sidecar claims 4/1, another captured card's;
    - 2/1 whose sidecar claims box 3, where a captured card with no photograph, 3/1, sits (the `box` term reads the card's drawer, box 2);
    - 5/1, 5/2 and 3/1: captured cards with no photograph; 8/1: an identified card with one;
    - 7/1: a captured card whose only photograph is at the legacy `(box, index)` address;
    - two photographs no card is at: 4/9 in the content store and 6/1 at the legacy address.
    `relocated` stamps `meta.photos_relocated`, after which `store/photos.find` no longer looks at the legacy address."""
    filed = (  # (box, index, digest char, the position the sidecar claims, state, captured_at)
        (4, 1, "f", (4, 1), master.CAPTURED, NEW),
        (4, 2, "e", (4, 2), master.CAPTURED, OLD),
        (4, 3, "d", (4, 7), master.CAPTURED, NEW),
        (4, 4, "c", (4, 1), master.CAPTURED, NEW),
        (8, 1, "b", (8, 1), master.IDENTIFIED, NEW),
        (2, 1, "9", (3, 1), master.CAPTURED, NEW),
    )
    bare = ((5, 1), (5, 2), (3, 1), (7, 1))  # captured, NEW, no photograph at the card's own name
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for box, index, char, _, state, at in filed:
            card, _ = inv.allocate_capture(box, cid=_digest(char))
            card.state, card.captured_at = state, at
            if card.index != index:
                raise AssertionError(f"the equivalence fixture put {box}/{card.index} where it meant {box}/{index}")
        for box, index in bare:
            card, _ = inv.allocate_capture(box, cid=fake_cid(f"eq-{box}/{index}"))
            card.state, card.captured_at = master.CAPTURED, NEW
            if card.index != index:
                raise AssertionError(f"the equivalence fixture put {box}/{card.index} where it meant {box}/{index}")
    for _, _, char, (box, index), _, _ in filed:
        photos.write(_digest(char), photograph())
        photos.write_sidecar(_digest(char), photos.claims_payload(box, index, {}))
    photos.write(_digest("a"), photograph())  # in the content store, and no card is at 4/9
    photos.write_sidecar(_digest("a"), photos.claims_payload(4, 9, {}))
    for box, index in ((7, 1), (6, 1)):  # 7/1 is a card, 6/1 is not
        _write_legacy(box, index, (box, index))
    if relocated:
        _mark_relocated()


def _write_legacy(box: int, index: int, claims: tuple, home: Path | None = None) -> None:
    """A photograph at the legacy `(box, index)` address under `home` (the store's own when None), whose sidecar claims the position `claims`."""
    import json

    target = photos.legacy_path(box, index, home)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(photograph())
    target.with_suffix(".json").write_text(json.dumps({"box": claims[0], "index": claims[1]}), "utf-8")


def _mark_relocated() -> None:
    """Stamps `meta.photos_relocated`, as the move of every photograph to the content store does."""
    conn = db.connect(files.inventory_dir())
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (db.PHOTOS_RELOCATED, NEW))
        conn.execute("COMMIT")
    finally:
        conn.close()


def _view(captures, home: Path) -> list:
    """What the equivalence compares: each capture's position key and its photograph, so a swapped or doubled photograph shows."""
    return [(capture.key, str(capture.photo.relative_to(home)) if home in capture.photo.parents else str(capture.photo)) for capture in captures]


def _card_places(home: Path, inventory) -> dict:
    """`{photograph path: (box, index, game)}` for every card's photograph, at its name and at its legacy address, read off the
    card records here and not through `selection_mod`. A drawer term judges a photograph by its card's drawer where it has one
    (D180), so the reference needs the same map."""
    places: dict = {}
    for card in inventory.cards.values():
        place = (card.box, card.index, str(card.game or games.DEFAULT_GAME).strip().lower())
        if photos.is_photo_cid(card.cid):
            places[os.fspath(photos.path(card.cid, home))] = place
        if card.box is not None and card.index is not None:
            places.setdefault(os.fspath(photos.legacy_path(card.box, card.index, home)), place)
    return places


class _JudgedByRecord:
    """A scanned capture seen through its card's record: `box`, `index` and `game_or_default` are the card's, and every other
    field (the key, the photograph) is the sidecar's. The drawer terms read those three, so `narrow` judges the card's drawer
    without a keyword it may not take."""

    def __init__(self, capture, place) -> None:
        self._capture = capture
        self.box, self.index, self.game_or_default = place

    def __getattr__(self, name):
        return getattr(self._capture, name)


def _full_scan(selection, home: Path, run_keys=None, store: bool = True) -> list:
    """The reference: `sidecar.scan` over every photograph under both roots, then `narrow`. Written out here and not read
    from `selection_mod.resolve`, so the reference is the scan itself and never the code under test. Where a store file
    exists a photograph of a card is judged by that card's record (`_card_places`, D180), and a stray by its sidecar, so the
    reference judges as the resolver does. `store=False` reads no store, for a world with no store file, where every photograph is judged
    by its sidecar."""
    found: list = []
    for root in (home / "captures" / "cards", photos.root(home)):
        if root.is_dir():
            found += sidecar.scan(root)
    inventory = Store().read().inventory if store else None
    if inventory is not None:
        places = _card_places(home, inventory)
        found = [_JudgedByRecord(c, places[os.fspath(c.photo)]) if os.fspath(c.photo) in places else c for c in found]
    return _view_at_record(selection_mod.narrow(selection, found, inventory=inventory, run_keys=run_keys), home)


def _view_at_record(captures, home: Path) -> list:
    """`_view`, with a capture that has a card keyed at the card's record position, as `resolve` returns it (waiting-page item
    178): a card moved after its capture is keyed by where its record puts it, and a stray by its sidecar."""
    out = []
    for capture in captures:
        key = f"{capture.box}/{capture.index}" if isinstance(capture, _JudgedByRecord) and capture.has_position else capture.key
        out.append((key, str(capture.photo.relative_to(home)) if home in capture.photo.parents else str(capture.photo)))
    return out


def check_selection_scan_equivalence(checks: Checks) -> None:
    """A state or `since` selection resolves to the same captures, in the same order, as scanning every photograph and
    narrowing: through `selection_mod.resolve` and through the answer of `POST /pipeline/waiting`. The world holds no stray
    (no photograph claims a chosen key for a card the terms do not choose), so the scan and the answer have no reason to
    differ. A card dropped, a card added, a photograph at the legacy address missed (the store says relocated or not), or
    the order changed fails here by case."""
    checks.note("")
    checks.note("SELECTION EQUIVALENCE — state and since answers equal the full scan plus narrow")
    for relocated in (False, True):
        setting = "relocated" if relocated else "legacy address still read"
        with isolated_home():
            home = files.home()  # resolved, as every caller passes it: on macOS the temporary directory's own spelling differs
            _equivalence_world(relocated)
            checks.equal(bool(Store().read().inventory.photos_relocated), relocated, f"8. the fixture is {setting}")
            for payload, want in EQUIVALENCE_CASES:
                label = f"{payload} ({setting})"
                selection = selection_mod.parse(dict(payload))
                reference = _full_scan(selection, home)
                checks.equal([key for key, _ in reference], want, f"8. the fixture: the full scan keeps these positions for {label}")
                got, _ = selection_mod.resolve(selection, home, read_inventory=lambda: Store().read().inventory)
                checks.equal(_view(got, home), reference, f"8. resolve answers {label} as the full scan does")
                routed = pipeline_routes.do_pipeline_waiting(dict(payload))
                checks.equal(routed, {"keys": sorted(set(want)), "claimed": 0}, f"8. the waiting route answers {label} with the full scan's cards")


# --------------------------------------------------------------------------- the stray ruling

# A STRAY IS A PHOTOGRAPH WHOSE SIDECAR CLAIMS A CHOSEN KEY BUT WHICH BELONGS TO AN UNCHOSEN CARD OR TO NO CARD. The
# full scan keeps it, because it judges by the key each sidecar recorded. A state or `since` term asks which cards the
# store holds, so the answer is the chosen cards' own photographs and a stray is dropped. No chosen card is dropped:
# its own photograph is returned at the content store or the legacy address.
#
# Cards, `(box, index, digest char of its own photograph or None, state, captured_at, the position that photograph claims)`:
STRAY_CARDS = (
    (4, 1, "f", master.CAPTURED, NEW, (4, 1)),    # chosen by state and by time; its photograph is X below
    (4, 2, "e", master.IDENTIFIED, OLD, (5, 1)),  # chosen by neither; its photograph claims 5/1
    (5, 1, None, master.CAPTURED, NEW, None),     # chosen, no photograph: only a stray can put 5/1 in the route's answer
    (5, 2, None, master.CAPTURED, NEW, None),     # the same
    (7, 1, None, master.CAPTURED, NEW, None),     # chosen; its photograph is at the legacy address (L below)
    (8, 1, "b", master.IDENTIFIED, NEW, (8, 1)),  # chosen by time only; its photograph is Z below
)
# Photographs no card owns: two in the content store and one at the legacy address (None), `(digest char, position claimed)`.
STRAY_ORPHANS = (("d", (4, 1)), ("c", (5, 2)), (None, (4, 1)))
# `(payload, the chosen cards' own photographs in scan order, strays the full scan keeps and the answer must not)`.
# The count is what the full scan keeps that the answer must not return. A `state` or `since` term keeps the positions its
# chosen cards hold, by record (waiting-page item 178), so card 4/2's photograph (`e`, captured OLD, identified) is dropped by
# `state` and by `since`, and a stray keeps its sidecar's position: `d` and the legacy one claim 4/1, and `c` claims 5/2.
STRAY_CASES = (
    ({"state": "captured"}, ("L", "X"), 3),
    ({"since": SINCE}, ("L", "Z", "X"), 3),
    ({"state": "captured", "since": SINCE}, ("L", "X"), 3),
    # The box term drops `c`, which claims box 5. `e` is in box 4 by its record, and `state` drops it.
    ({"state": "captured", "box": [4]}, ("X",), 2),
)


def _stray_world(relocated: bool) -> None:
    """The store and the disk of `STRAY_CARDS` and `STRAY_ORPHANS`: strays beside a chosen photograph that claim its key
    (orphans claiming 4/1), strays for chosen cards with no photograph (the unchosen card 4/2 claiming 5/1, an orphan
    claiming 5/2), and a stray at the legacy address (6/1, claiming 4/1)."""
    with Store().write() as snapshot:
        for box, index, char, state, at, _ in STRAY_CARDS:
            card, _ = snapshot.inventory.allocate_capture(box, cid=_digest(char) if char else fake_cid(f"stray-{box}/{index}"))
            card.state, card.captured_at = state, at
            if card.index != index:
                raise AssertionError(f"the stray fixture put {box}/{card.index} where it meant {box}/{index}")
    for char, claims in [(c, p) for _, _, c, _, _, p in STRAY_CARDS if c] + [(c, p) for c, p in STRAY_ORPHANS if c]:
        photos.write(_digest(char), photograph())
        photos.write_sidecar(_digest(char), photos.claims_payload(*claims, {}))
    _write_legacy(7, 1, (7, 1))
    _write_legacy(6, 1, next(p for c, p in STRAY_ORPHANS if c is None))
    if relocated:
        _mark_relocated()


def check_selection_drops_strays(checks: Checks) -> None:
    """A state or `since` selection returns the chosen cards' own photographs and no stray, through `selection_mod.resolve`
    and through the answer of `POST /pipeline/waiting`. Each case checks the stray and the dropped card apart, so a failure
    says which one it is. The fixture check says the full scan does keep the strays, so the cases cannot pass for want of one."""
    checks.note("")
    checks.note("STRAY PHOTOGRAPHS — a state or since selection drops a photograph that claims a chosen key for a card it does not choose")
    for relocated in (False, True):
        setting = "relocated" if relocated else "legacy address still read"
        with isolated_home():
            home = files.home()
            _stray_world(relocated)
            checks.equal(bool(Store().read().inventory.photos_relocated), relocated, f"9. the fixture is {setting}")
            own = {
                "X": (photos.path(_digest("f")), "4/1"),
                "Z": (photos.path(_digest("b")), "8/1"),
                "L": (photos.legacy_path(7, 1), "7/1"),
            }
            for payload, names, strays in STRAY_CASES:
                label = f"{payload} ({setting})"
                want = [(own[name][1], str(own[name][0].relative_to(home))) for name in names]
                selection = selection_mod.parse(dict(payload))
                scanned = _full_scan(selection, home)
                checks.equal(len([view for view in scanned if view not in want]), strays, f"9. the fixture: the full scan keeps {strays} strays for {label}")
                got, _ = selection_mod.resolve(selection, home, read_inventory=lambda: Store().read().inventory)
                seen = _view(got, home)
                checks.equal([view for view in seen if view not in want], [], f"9. {label}: no stray is returned")
                checks.equal([view for view in want if view not in seen], [], f"9. {label}: every chosen card's own photograph is returned")
                routed = pipeline_routes.do_pipeline_waiting(dict(payload))
                checks.equal(routed, {"keys": sorted({key for key, _ in want}), "claimed": 0}, f"9. the waiting route answers {label} with the chosen cards' keys only")


# --------------------------------------------------------------------------- the home passthrough

def check_selection_reads_under_the_given_home(checks: Checks) -> None:
    """`resolve(selection, home)` finds the chosen cards' photographs under `home`, where `home` is not `files.home()`.

    The store (the cards, their names and states) is read through `read_inventory` and sits in the process's own home; the
    photographs sit only under another directory, `other`, in both layouts (content store and legacy address). A state
    selection and a keys selection must each return the chosen cards' photographs from `other`, and read only those
    (`scanned` is the count of photographs read, so a fall-back to scanning `other` would count all three). The last case
    runs the same two selections with `home` dropped on the way into `_keyed` and requires a different answer, so the
    fixture can tell the defect from the fix."""
    import tempfile

    checks.note("")
    checks.note("HOME PASSTHROUGH — resolve reads the chosen cards' photographs under the home it is given")
    with isolated_home():
        own = files.home()
        with Store().write() as snapshot:
            inv = snapshot.inventory
            for box, char, state in ((4, "f", master.CAPTURED), (8, "b", master.IDENTIFIED)):
                card, _ = inv.allocate_capture(box, cid=_digest(char))
                card.state, card.captured_at = state, NEW
            card, _ = inv.allocate_capture(6, cid=fake_cid("home-legacy"))  # captured, its photograph is at the legacy address
            card.state, card.captured_at = master.CAPTURED, NEW
        with tempfile.TemporaryDirectory() as tmp:
            other = Path(tmp).resolve()
            for box, char in ((4, "f"), (8, "b")):
                photos.write(_digest(char), photograph(), other)
                photos.write_sidecar(_digest(char), photos.claims_payload(box, 1, {}), other)
            _write_legacy(6, 1, (6, 1), other)
            checks.equal(
                [p for p in (own / "photos", own / "captures") if p.exists()], [],
                "10. the fixture: no photograph is under the process's own home, so only `other` can answer",
            )
            read_inventory = lambda: Store().read().inventory  # noqa: E731
            wanted_state = [("4/1", f"photos/{_digest('f')[:2]}/{_digest('f')}.jpg"), ("6/1", "captures/cards/box6/0001.jpg")]
            wanted_keys = [("8/1", f"photos/{_digest('b')[:2]}/{_digest('b')}.jpg")]

            def answer(payload):
                got, scanned = selection_mod.resolve(selection_mod.parse(dict(payload)), other, read_inventory=read_inventory)
                return sorted(_view(got, other)), scanned

            checks.equal(answer({"state": "captured"}), (sorted(wanted_state), 2), "10. a state selection returns the chosen cards' photographs from `other`, and reads only those two")
            checks.equal(answer({"keys": ["8/1"]}), (wanted_keys, 1), "10. a keys selection returns the chosen card's photograph from `other`, and reads only that one")

            real_keyed = selection_mod._keyed
            selection_mod._keyed = lambda selection, home, *rest: real_keyed(selection, files.home(), *rest)
            try:
                dropped = (answer({"state": "captured"}), answer({"keys": ["8/1"]}))
            finally:
                selection_mod._keyed = real_keyed
            checks.ok(
                dropped[0] != (sorted(wanted_state), 2) and dropped[1] != (wanted_keys, 1),
                "10. the fixture can tell: with `home` dropped on the way into `_keyed`, both answers change",
                f"{dropped}",
            )


# --------------------------------------------------------------------------- the store's answer without a scan

# A drawer, id, section or game term with no state, time, key or run is answered by the store's columns when every
# photograph under the roots belongs to a card (`selection._places` reports no stray), and by the scan otherwise.
# A run reads the photographs of its own keys and never lists the roots. Rule 5 does not hold these as rows: its
# photograph guard lists the roots once, which rule 5 counts as walk, so the one listing is checked here instead.
RUN_NAME = "r1"
CLEAN_GAMES = ("pokemon", None, "riftbound")  # None: a card with no game claim, the default game
FORM_SIZES = (0, 300)  # the empty store and a full one
STRAY = _digest("a")  # a photograph no card owns, claiming card 3/1


def _clean_world(count: int) -> tuple:
    """A store of `count` cards with a photograph and a sidecar each, every photograph owned by its card and every sidecar
    agreeing with it: the state the store's answer is exact for. Returns `(bids, keys)`: the permanent id of box 3, 5 and 7,
    and the position keys of the first tenth of the cards, which is the run's keys."""
    bids: dict = {}
    placed: list = []
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for number in (3, 5, 7):
            bids[number] = inv.ensure_box(number).bid
        for i in range(count):
            box = 7 if i % 11 == 0 else (3 if i % 3 else 5)
            game = CLEAN_GAMES[i % 3] if box == 3 else "riftbound"
            claims = {"game": game} if game else {}
            cid = fake_cid(f"clean-{i}")
            card, _ = inv.allocate_capture(box, cid=cid, **claims)
            card.state = master.CAPTURED if i % 4 else master.IDENTIFIED
            card.captured_at = NEW if i % 5 else OLD
            placed.append((box, card.index, cid, claims))
        three = inv.ensure_box(3)  # two dividers at every size, so section 2 names a real section in the empty store too
        three.sections = [1, max(2, count // 4)]
        inv.boxes[3] = three
    for box, index, cid, claims in placed:
        photos.write(cid, photograph())
        photos.write_sidecar(cid, photos.claims_payload(box, index, claims))
    keys = [f"{box}/{index}" for box, index, _, _ in placed[: max(10, count // 10)]]
    return bids, keys


def _run_keys_of(keys: list):
    """The run `RUN_NAME` names `keys`, and every other name names none."""
    return lambda name: list(keys) if name == RUN_NAME else []


def _forms(bids: dict, keys: list) -> tuple:
    """Every form the equivalence holds: the drawer, id, section and game terms, a run, and the forms the store already answered.
    A `keys` form needs at least one key, which an empty store does not have (`keys` refuses an empty list)."""
    forms = (
        {"box": [7]}, {"box": [3]}, {"box": [5]}, {"box": [3, 5]}, {"box": [3, 3]}, {"box": [9]},
        {"bid": [bids[3]]}, {"bid": [bids[5], bids[3]]},
        {"box": [3], "section": 1}, {"box": [3], "section": 2}, {"bid": [bids[3]], "section": 2},
        {"game": "pokemon"}, {"game": "riftbound"},
        {"box": [3], "game": "pokemon"}, {"box": [5], "game": "pokemon"},
        {"box": [3], "state": "captured"}, {"game": "riftbound", "since": SINCE},
        {"box": [3], "keys": keys[:5]}, {"run": RUN_NAME}, {"run": RUN_NAME, "box": [3]},
        {"run": "none"}, {"state": "captured"}, {"keys": keys[:5]},
    )
    return tuple(form for form in forms if keys or "keys" not in form)


def _lists_once(payload: dict, keys: list) -> bool:
    """Whether `resolve` lists the photograph roots once for this form: the photograph guard's one listing. A state or time term
    reads no guard. A drawer, id, section or game term reads it. A keys term reads it when there is a key. A run reads it only
    when the run names a key: a run with no key selects no card and skips the guard."""
    if "state" in payload or "since" in payload:
        return False
    if "keys" in payload:
        return bool(keys)
    if "run" in payload:
        return payload["run"] == RUN_NAME and bool(keys)
    return True


def _listed(home: Path) -> int:
    """The directory entries one listing of the photograph roots returns, as `selection.roots` names them (`captures/cards`, and
    the content store where it is). Counted outside the meter, so it is what `_Meter`'s walk count reads for one listing."""
    total = 0
    for root in (home / "captures" / "cards", photos.root(home)):
        if root.is_dir():
            for _, dirs, names in os.walk(root):
                total += len(dirs) + len(names)
    return total


def _resolve_counted(payload: dict, run_keys) -> tuple:
    """`(captures, counts)`: one `resolve` of `payload` under the meter. `counts` holds `scan` and `walk` among the others."""
    with _Meter() as meter:
        got, _ = selection_mod.resolve(
            selection_mod.parse(dict(payload)), files.home(),
            read_inventory=lambda: Store().read().inventory, run_keys=run_keys,
        )
    return got, dict(meter.counts)


def check_store_answers_without_a_walk(checks: Checks) -> None:
    """Every form `resolve` answers on a stray-free world makes no `sidecar.scan`. A form the photograph guard reads (a drawer,
    id, section or game term, a keys term, or a run that names a key) lists the photograph roots once, and no other form
    lists them: a state or time term, and a run with no key. At the empty store and a full one."""
    checks.note("")
    checks.note("STORE ANSWERS WITHOUT A SCAN — no form makes a sidecar.scan; the forms the guard reads list the roots once")
    for size in FORM_SIZES:
        with run_folder() as run, isolated_home(run):
            home = files.home()
            bids, keys = _clean_world(size)
            listed = _listed(home)
            checks.equal(listed > 0, bool(size), f"14. the fixture: the photograph roots hold entries at {size} cards")
            for payload in _forms(bids, keys):
                _, counts = _resolve_counted(payload, _run_keys_of(keys))
                label = f"{payload} at {size} cards"
                checks.equal(counts["scan"], 0, f"14. {label} makes no sidecar.scan")
                want = listed if _lists_once(payload, keys) else 0
                checks.equal(counts["walk"], want, f"14. {label} lists the photograph roots {'once' if want else 'not at all'}")


def check_selection_forms_equal_the_scan(checks: Checks) -> None:
    """`resolve` answers every form as the scan plus `narrow` does: the same cards, the same photographs, in the same order.
    The world holds no stray, so the store's answer and the scan's have no reason to differ. At the empty store and a full one."""
    checks.note("")
    checks.note("SELECTION FORMS — resolve answers each form as the full scan plus narrow does, key for key and in order")
    for size in FORM_SIZES:
        with run_folder() as run, isolated_home(run):
            home = files.home()
            bids, keys = _clean_world(size)
            run_keys = _run_keys_of(keys)
            if size:
                kept = _full_scan(selection_mod.parse({"box": [3]}), home, run_keys)
                checks.ok(bool(kept), f"15. the fixture: the full scan keeps cards in box 3 at {size} cards")
            for payload in _forms(bids, keys):
                want = _full_scan(selection_mod.parse(dict(payload)), home, run_keys)
                got, _ = _resolve_counted(payload, run_keys)
                checks.equal(_view(got, home), want, f"15. {payload} at {size} cards: resolve answers as the scan does")


def check_stray_photograph_takes_the_scan(checks: Checks) -> None:
    """A photograph no card owns sends a drawer, id, section, game, keys or run term to the scan. A stray whose sidecar claims a
    position a card holds (3/1, a key of the run and of the keys term) takes no part: the answer is the cards' own photographs,
    one for each position. A stray at a position no card holds is still a card."""
    checks.note("")
    checks.note("STRAY PHOTOGRAPH — a stray never takes a place a card holds, and one at a free place is still read")
    free = _digest("9")
    with run_folder() as run, isolated_home(run):
        home = files.home()
        bids, keys = _clean_world(300)
        photos.write(STRAY, photograph())
        photos.write_sidecar(STRAY, photos.claims_payload(3, 1, {}))
        stray = str(photos.path(STRAY).relative_to(home))
        photos.write(free, photograph())
        photos.write_sidecar(free, photos.claims_payload(3, 999, {}))
        free_view = ("3/999", str(photos.path(free).relative_to(home)))
        checks.ok(photos.path(STRAY).is_file() and "3/1" in keys, "16. the fixture: the stray is on disk and claims a card's place")
        run_keys = _run_keys_of(keys)
        for payload in (
            {"box": [3]}, {"box": [3, 5]}, {"bid": [bids[3]]}, {"game": "pokemon"}, {"box": [3], "section": 1},
            {"keys": keys[:5]}, {"box": [3], "keys": keys[:5]}, {"run": RUN_NAME}, {"run": RUN_NAME, "box": [3]},
        ):
            want = [view for view in _full_scan(selection_mod.parse(dict(payload)), home, run_keys) if view[1] != stray]
            got, counts = _resolve_counted(payload, run_keys)
            seen = _view(got, home)
            checks.equal(counts["scan"], 1, f"16. {payload} with a stray photograph makes one sidecar.scan")
            checks.equal([p for _, p in seen if p == stray], [], f"16. {payload}: the stray on a card's place is not read")
            checks.equal(sorted(key for key, _ in seen), sorted({key for key, _ in seen}), f"16. {payload}: no place is read twice")
            checks.equal([v for v in seen if v != free_view], [v for v in want if v != free_view], f"16. {payload}: every card's own photograph is read")
        got, _ = _resolve_counted({"box": [3]}, run_keys)
        checks.ok(free_view in _view(got, home), "16. a stray at a place no card holds is still read")


def check_no_store_takes_the_scan(checks: Checks) -> None:
    """With no store file, a drawer, game, keys or run term takes the scan, answers as the scan does, and creates no store file.
    A `bid` names a drawer the store holds, so with no store file it is refused as an unknown id, and the refusal creates no
    store file either."""
    checks.note("")
    checks.note("NO STORE FILE — a drawer, game, keys or run term scans, a bid is refused, and a free read creates no store")
    with run_folder() as run, isolated_home(run):
        home = files.home()
        store = db.path(files.inventory_dir())
        for i in range(300):
            cid = fake_cid(f"bare-{i}")
            photos.write(cid, photograph())
            photos.write_sidecar(cid, photos.claims_payload(3 if i % 3 else 5, i // 3 + 1, {"game": "pokemon"} if i % 2 else {}))
        checks.ok(not store.is_file(), "17. the fixture: there is no store file")
        run_keys = _run_keys_of(["3/1", "3/2", "5/1"])
        for payload in (
            {"box": [3]}, {"box": [3, 5]}, {"game": "pokemon"}, {"box": [3], "game": "pokemon"},
            {"keys": ["3/1", "3/2"]}, {"run": RUN_NAME}, {"run": RUN_NAME, "box": [3]},
        ):
            want = _full_scan(selection_mod.parse(dict(payload)), home, run_keys, store=False)
            checks.ok(bool(want), f"17. the fixture: the scan keeps cards for {payload}")
            got, counts = _resolve_counted(payload, run_keys)
            checks.equal(counts["scan"], 1, f"17. {payload} with no store file makes one sidecar.scan")
            checks.equal(_view(got, home), want, f"17. {payload} with no store file answers as the scan does")
            checks.ok(not store.exists(), f"17. {payload} with no store file creates no store file")
        # A bid with no store file: the id is unknown, so it is refused with the same sentence an open store gives, and the
        # refusal reads the store only after the file is looked for. It answers no scan, so there is no scan count to hold.
        refusal = None
        try:
            selection_mod.resolve(
                selection_mod.parse({"bid": [1]}), home,
                read_inventory=lambda: Store().read().inventory, run_keys=run_keys,
            )
        except selection_mod.SelectionError as exc:
            refusal = str(exc)
        checks.ok(
            refusal is not None and "No drawer has the permanent id 1" in refusal,
            "17. {'bid': [1]} with no store file is refused as an unknown id", f"resolve answered: {refusal!r}",
        )
        checks.ok(not store.exists(), "17. {'bid': [1]} with no store file creates no store file")


def check_moved_card_judged_by_its_record(checks: Checks) -> None:
    """A card moved after its capture is in the drawer its card record names, and is keyed where its record puts it (waiting-page
    item 178). Its sidecar still names the drawer and position it left (D183 leaves sidecars alone). So a card moved to box 5
    is out of box 3 and in box 5, at 5/1: its claim key is 5/1 (`_send_keys`), its press scopes as box 5, bid 2, and `state`
    and `since` include it. With a stray the press scans, and the scan judges the card by its record too, while the stray is
    judged by its sidecar."""
    checks.note("")
    checks.note("MOVED CARD — a card is in the drawer and at the position its record names, not the ones its sidecar still names")
    for with_stray in (False, True):
        setting = "with a stray" if with_stray else "no stray"
        scans = 1 if with_stray else 0
        with run_folder() as run, isolated_home(run):
            home = files.home()
            moved_cid = fake_cid("moved-card")
            with Store().write() as snapshot:
                snapshot.inventory.ensure_box(3)  # box 3 first, so box 5 is the second drawer and its id is 2
                card, _ = snapshot.inventory.allocate_capture(5, cid=moved_cid)
                card.state, card.captured_at = master.CAPTURED, NEW
                checks.equal((card.box, card.index, snapshot.inventory.box(5).bid), (5, 1, 2), f"18. the fixture: the moved card is at 5/1 in box id 2 ({setting})")
            photos.write(moved_cid, photograph())
            photos.write_sidecar(moved_cid, photos.claims_payload(3, 1, {}))  # the drawer and position it left
            moved_view = ("5/1", str(photos.path(moved_cid, home).relative_to(home)))
            if with_stray:
                photos.write(STRAY, photograph())
                photos.write_sidecar(STRAY, photos.claims_payload(3, 9, {}))
            stray_view = ("3/9", str(photos.path(STRAY, home).relative_to(home))) if with_stray else None
            for payload, want, expected_scans in (
                ({"box": [3]}, [stray_view] if with_stray else [], scans),
                ({"box": [5]}, [moved_view], scans),
                ({"state": "captured"}, [moved_view], 0),
                ({"state": "captured", "box": [5]}, [moved_view], 0),
                ({"state": "captured", "box": [3]}, [], 0),
                ({"since": SINCE}, [moved_view], 0),
            ):
                label = f"{payload} ({setting})"
                checks.equal(_full_scan(selection_mod.parse(dict(payload)), home), want, f"18. the fixture: the scan keys the moved card at its record for {label}")
                got, counts = _resolve_counted(payload, None)
                checks.equal(counts["scan"], expected_scans, f"18. {label} makes {expected_scans} sidecar.scan")
                checks.equal(_view(got, home), want, f"18. {label}: the moved card is in the drawer and at the position its record names")
                if payload == {"box": [5]}:
                    checks.equal(pipeline_routes._send_keys(got), ["5/1"], f"18. the box 5 press claims ['5/1'] ({setting})")
                    scope = pipeline_routes._scope_for_send(got)
                    checks.equal(
                        None if scope is None else {"box": scope["box"], "bid": scope["bid"]}, {"box": 5, "bid": 2},
                        f"18. the box 5 press scopes as box 5, bid 2 ({setting})",
                    )


def check_no_store_for_section_state_and_since(checks: Checks) -> None:
    """With no store file, `section`, `state` and `since` create no store, as `bid` and the drawer terms already do, and answer
    from an empty store: a state or time term keeps no card, and a section is the drawer's photographs under the default divider."""
    checks.note("")
    checks.note("NO STORE FOR SECTION, STATE AND SINCE — each answers from an empty store and creates no store file")
    for payload, want in (
        ({"box": [3], "section": 1}, ["3/1"]),
        ({"state": "captured"}, []),
        ({"since": SINCE}, []),
    ):
        with run_folder() as run, isolated_home(run):
            home = files.home()
            cid = fake_cid("bare-section")
            photos.write(cid, photograph())
            photos.write_sidecar(cid, photos.claims_payload(3, 1, {}))
            store = db.path(files.inventory_dir())
            checks.ok(not store.is_file(), f"19. the fixture: there is no store file for {payload}")
            got, _ = _resolve_counted(payload, None)
            checks.equal(_view(got, home), [(key, str(photos.path(cid, home).relative_to(home))) for key in want], f"19. {payload} with no store file answers from an empty store")
            checks.ok(not store.exists(), f"19. {payload} with no store file creates no store file")


def _run_photo_identities(run_dir) -> list:
    """`(photo_sha256, digest of the photo's content name)` for each card a run's answers hold, in key order. Read from the
    identifications the run wrote, so the fixture asserts what a run records, whatever the reader of it does."""
    cards = runs.open_run(run_dir).read_identifications()["cards"]
    return [
        (card.get("photo_sha256"), photos.digest_of(Path(str(card.get("photo") or "")).stem))
        for _, card in sorted(cards.items())
    ]


def _moved_card_world() -> tuple:
    """The moved-card world of `check_waiting_route_judges_moved_card`, built the way the product moves a card. Card 3/1 and
    card 3/2 are photographed and captured, and two runs naming both are recorded BEFORE the move: one whose photographs
    carry their content names (a digest each), and one whose answers carry only a legacy photo string, with no digest and no
    content name. Then `Inventory.move_card` leaves a MOVED tombstone at 3/1 and a transplant at 5/1 that keeps the
    photograph's name. The sidecar still claims 3/1 (D183 leaves sidecars alone). Returns `(the run with digests, the legacy
    run, the re-shot run, the moved card's cid, the neighbor's cid)`, the runs as directories. The re-shot run is the digest
    run with 3/1's `photo_sha256` set to a digest of other bytes, as a re-shot card's entry carries: its name still says the
    card's own cid."""
    moved_cid, neighbor_cid = fake_cid("waiting-moved"), fake_cid("waiting-neighbor")
    with Store().write() as snapshot:
        inventory = snapshot.inventory
        moved, _ = inventory.allocate_capture(3, cid=moved_cid)
        moved.state, moved.captured_at = master.CAPTURED, NEW
        near, _ = inventory.allocate_capture(3, cid=neighbor_cid)
        near.state, near.captured_at = master.CAPTURED, NEW
    photos.write(moved_cid, photograph())
    photos.write_sidecar(moved_cid, photos.claims_payload(3, 1, {}))  # the position it left
    photos.write(neighbor_cid, photograph())
    photos.write_sidecar(neighbor_cid, photos.claims_payload(3, 2, {}))
    cards = [(3, 1, "Moved Card", "1", None), (3, 2, "Neighbor", "2", None)]
    digests = runs.create("t7-waiting-before")
    digests.write_identifications(identifications_for(cards))
    legacy = runs.create("t7-waiting-legacy")
    payload = identifications_for(cards)
    for box, index, *_ in cards:
        payload["cards"][master.position_key(box, index)]["photo"] = str(capture_server.legacy_photo_path(box, index))
    legacy.write_identifications(payload)
    reshot = runs.create("t7-waiting-reshot")
    shot = identifications_for(cards)
    shot["cards"][master.position_key(3, 1)]["photo_sha256"] = fake_cid("waiting-re-shot")
    reshot.write_identifications(shot)
    with Store().write() as snapshot:
        snapshot.inventory.move_card("3/1", 5)
    return digests.directory, legacy.directory, reshot.directory, moved_cid, neighbor_cid


def check_waiting_route_judges_moved_card(checks: Checks) -> None:
    """`POST /pipeline/waiting` keys a moved card by its record in every form of the selection, and a `moved` selection
    answers nothing. `check_moved_card_judged_by_its_record` builds its moved card by allocating straight into box 5, so the
    store has no tombstone and a `moved` selection has nothing to find. This world is built the way the product moves a card
    (`_moved_card_world`): the answer is the record's keys in every form, and the tombstone is no answer because it holds no
    photograph. A run recorded before the move names 3/1 and 3/2 and returns the moved card once, at 5/1, whether it names its
    photographs by digest, by a legacy photo string alone (then the sidecar key decides), or by a digest that differs from the
    name's (a re-shot card). The over-selection guard is a
    second world: a card captured after the move, whose photograph claims the freed slot's key 3/1, is not in a run that
    records digests. The product cannot file a new record at 3/1 (the tombstone keeps the key and `next_index` is a
    high-water mark), so that card's record is 3/3 and only its photograph's claim is 3/1."""
    checks.note("")
    checks.note("WAITING ROUTE, MOVED CARD — every form of the waiting answer keys a moved card by its record")
    with run_folder() as run, isolated_home(run):
        home = files.home()
        run_digests, run_legacy, run_reshot, moved_cid, neighbor_cid = _moved_card_world()
        # THE SCOPE FIRST (P7): the cases below depend on a tombstone at 3/1, a captured transplant at 5/1 with the moved
        # photograph's name, and a captured card at 3/2. Without them the answers say nothing about the moved card.
        inventory = Store().read().inventory
        tombstone, landed = inventory.cards.get("3/1"), inventory.cards.get("5/1")
        checks.equal(
            (None if tombstone is None else tombstone.state, None if landed is None else (landed.state, landed.cid)),
            (master.MOVED, (master.CAPTURED, moved_cid)),
            "20. the fixture: 3/1 is the moved tombstone and 5/1 the captured card with the moved photograph's name",
        )
        neighbor = inventory.cards.get("3/2")
        checks.equal(
            None if neighbor is None else (neighbor.state, neighbor.cid), (master.CAPTURED, neighbor_cid),
            "20. the fixture: 3/2 is the captured neighbor, and no card holds 3/1 but the tombstone",
        )
        # THE RUNS' SCOPE: the digest run names both photographs by digest, and the legacy run names them by a photo string
        # with no digest and no content name, which is the one shape that falls back to the sidecar key.
        checks.equal(
            [digest for _, digest in _run_photo_identities(run_digests)], [moved_cid, neighbor_cid],
            "20. the fixture: the run recorded before the move names its photographs by digest",
        )
        checks.equal(
            _run_photo_identities(run_legacy), [(None, None), (None, None)],
            "20. the fixture: the legacy run names its photographs by a legacy photo string, with no digest",
        )
        # A RE-SHOT CARD: its entry's photo_sha256 is the digest of the bytes it was re-shot as, while its name is still the
        # card's own cid, so the two digests differ for the moved card's photograph.
        checks.equal(
            _run_photo_identities(run_reshot), [(fake_cid("waiting-re-shot"), moved_cid), (None, neighbor_cid)],
            "20. the fixture: the re-shot run's moved photograph has a photo_sha256 that differs from its name's digest",
        )
        # A run recorded after the move names the cards at their record positions, which is what a press makes.
        run_after = runs.create("t7-waiting-after")
        run_after.write_identifications(identifications_for([(5, 1, "Moved Card", "1", None), (3, 2, "Neighbor", "2", None)]))
        paths = [str(photos.root(home))]
        both = ["3/2", "5/1"]
        for label, payload, want in (
            ("state captured", {"state": "captured"}, both),
            ("keys", {"keys": both}, both),
            ("run recorded after the move", {"run": run_after.directory.name}, both),
            ("run recorded before the move, by digest", {"run": run_digests.name}, both),
            ("run recorded before the move, by a legacy photo string", {"run": run_legacy.name}, both),
            ("run recorded before the move, with a re-shot photograph", {"run": run_reshot.name}, both),
            ("no terms", {}, both),
            ("paths", {"paths": paths}, both),
            ("paths and keys", {"paths": paths, "keys": both}, both),
            ("paths and state captured", {"paths": paths, "state": "captured"}, both),
            ("state moved", {"state": "moved"}, []),
            ("paths and state moved", {"paths": paths, "state": "moved"}, []),
        ):
            routed = pipeline_routes.do_pipeline_waiting(dict(payload))
            checks.equal(routed, {"keys": want, "claimed": 0}, f"20. the waiting route answers {label} with the record's keys {want}")
        # THE MOVED CARD ONCE: the route dedupes its keys, so the photographs each run reads are counted here.
        for label, name in (
            ("by digest", run_digests.name),
            ("by a legacy photo string", run_legacy.name),
            ("with a re-shot photograph", run_reshot.name),
        ):
            read = pipeline_routes._selection_captures(selection_mod.parse({"run": name}))
            checks.equal(sorted(pipeline_routes._send_keys(read)), both, f"20. the run recorded before the move, {label}, reads the moved card once, at 5/1")
    # THE OVER-SELECTION GUARD, in a world of its own so the cases above keep their answers. A card captured since the move
    # has a record at 3/3 and a photograph whose sidecar claims 3/1, the key the run names for the moved card. The run here
    # records digests, so a card is in it only by its own photograph's digest.
    with run_folder() as run, isolated_home(run):
        run_digests, _, _, _, _ = _moved_card_world()
        checks.ok(
            all(digest for _, digest in _run_photo_identities(run_digests)),
            "20. the fixture: the run recorded before the move records digests",
        )
        guard_cid = fake_cid("waiting-guard")
        with Store().write() as snapshot:
            guard, _ = snapshot.inventory.allocate_capture(3, cid=guard_cid)
            guard.state, guard.captured_at = master.CAPTURED, NEW
        photos.write(guard_cid, photograph())
        photos.write_sidecar(guard_cid, photos.claims_payload(3, 1, {}))
        placed = Store().read().inventory.cards.get("3/3")
        checks.equal(None if placed is None else placed.cid, guard_cid, "20. the fixture: the card captured since the move has its record at 3/3")
        routed = pipeline_routes.do_pipeline_waiting({"run": run_digests.name})
        checks.ok("3/2" in routed["keys"], "20. the fixture: the run recorded before the move still answers its own neighbor", f"answered: {routed}")
        checks.ok(
            "3/3" not in routed["keys"],
            "20. a run recorded before the move does not return a card captured since the move, into the freed slot's key 3/1",
            f"answered: {routed}",
        )


# --------------------------------------------------------------------------- the box walk, parsed rows

# `{route: url}`: the three reads that reach `_Places` for every card they answer. `/boxes` answers a row per box,
# `/capture/sitting` a row per card of the sitting, and `/search` a copy per card of the group the query finds.
FIND_NAME = "Quillfeather"
FIND_SKU = "SKUFIND"
JSON_FLAT = {
    "/boxes": "/boxes",
    "/capture/sitting": "/capture/sitting",
    "/search": f"/search?q={FIND_NAME}",
}
# Each answer holds this many rows at every size: the three boxes, the three cards stamped now, the three copies of FIND_SKU.
JSON_FLAT_ANSWER = 3


def _walk_world(size: int) -> int:
    """The store the JSON FLAT rule reads: `size` cards in `BOXES`, all stamped `LONG_AGO` and named, then `JSON_FLAT_ANSWER`
    more half way along, one per box. Those alone are stamped now (so the sitting is exactly them), and alone carry
    `FIND_NAME` and `FIND_SKU` (so the search group is exactly them). Their boxes hold `size / 3` records each and grow with
    `size`. Returns how many records the store holds."""
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for n in range(size):
            card, _ = inv.allocate_capture(BOXES[n % len(BOXES)], cid=fake_cid(f"bw-{n}"))
            card.name, card.captured_at = f"Filler {n}", LONG_AGO
            if n == size // 2:
                for box in BOXES:
                    found, _ = inv.allocate_capture(box, cid=fake_cid(f"bw-find-{box}"))
                    found.name, found.sku = FIND_NAME, FIND_SKU
    return len(Store().read().inventory.cards)


def _answer_rows(route: str, body: bytes) -> int:
    """How many rows the route's answer holds: boxes, sitting cards, or copies across every group."""
    import json

    answer = json.loads(body)
    if route == "/boxes":
        return len(answer["boxes"])
    if route == "/capture/sitting":
        return len(answer["cards"])
    return sum(len(group["copies"]) for group in answer["groups"])


def _walk_read(size: int) -> tuple:
    """`(cards in the store, {route: (status, rows answered, json_loads)})` for the `JSON_FLAT` reads at one store size."""
    out: dict = {}
    with isolated_home():
        held = _walk_world(size)
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            for route, url in JSON_FLAT.items():
                with _Meter() as meter:
                    status, body, _ = request(port, "GET", url, origin=capture_server.DEFAULT_ALLOWED_ORIGINS[0])
                out[route] = (status, _answer_rows(route, body) if status == 200 else None, meter.counts["json_loads"])
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
    return held, out


def check_box_walk_json_flat(checks: Checks) -> None:
    """Rule 6. Each `JSON_FLAT` read answers `JSON_FLAT_ANSWER` rows at S and at 2S, and parses the same number of rows both times.
    A fixture that answered nothing, or a different number of rows, could not tell a flat read from a broken one: that
    fails by route and size before the counts are compared. A meter that sees no parse at all fails as well, so a store
    that moved off `rows.json` cannot turn every count into a quiet 0 == 0."""
    checks.note("")
    checks.note("BOX WALK JSON FLAT — rows parsed per request, at S and 2S")
    problems: list = []
    (held_small, small), (held_big, big) = _walk_read(SIZES[0]), _walk_read(SIZES[1])
    if held_big <= held_small:
        problems.append(f"the fixture's boxes do not grow: {held_small} records at S, {held_big} at 2S")
    for route in JSON_FLAT:
        for label, got in (("S", small[route]), ("2S", big[route])):
            if got[0] != 200:
                problems.append(f"{route} answered {got[0]} at {label}")
            elif got[1] != JSON_FLAT_ANSWER:
                problems.append(f"{route} answers {got[1]} rows at {label}, the fixture holds it at {JSON_FLAT_ANSWER}")
            elif not got[2]:
                problems.append(f"{route} parsed no row at {label}: the meter no longer sees the store's parse")
        if small[route][2] != big[route][2]:
            problems.append(f"{route} json_loads grows with the store: {small[route][2]} at S, {big[route][2]} at 2S")
    for problem in problems:
        checks.ok(False, problem)
    checks.ok(not problems, f"11. {len(JSON_FLAT)} reads parse the same rows at S and 2S, and answer {JSON_FLAT_ANSWER} rows each")


# --------------------------------------------------------------------------- the queue read, statements

def _queue_world(size: int) -> int:
    """`size` cards in `BOXES`, the first `size // 3` of them queued for review, each at a position of its own. The
    positions span every box and double with `size`. Returns how many entries are queued."""
    queued = size // 3
    with Store().write() as snapshot:
        inv = snapshot.inventory
        for n in range(size):
            card, _ = inv.allocate_capture(BOXES[n % len(BOXES)], cid=fake_cid(f"qf-{n}"))
            card.name = f"Filler {n}"
            if n < queued:
                snapshot.review.upsert(entry(card.box, card.index, market="1.00"))
    return queued


def _queue_read(size: int) -> dict:
    """What `GET /queues` answered and cost at one store size: status, rows, distinct positions, queued, statements."""
    import json

    with isolated_home():
        queued = _queue_world(size)
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            with _Meter() as meter:
                status, body, _ = request(port, "GET", "/queues", origin=capture_server.DEFAULT_ALLOWED_ORIGINS[0])
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
    answer = json.loads(body) if status == 200 else {"review": [], "parked": []}
    rows = answer["review"] + answer["parked"]
    return {
        "status": status, "rows": len(rows), "distinct": len({(row["box"], row["index"]) for row in rows}),
        "queued": queued, "sql": meter.counts["sql"],
    }


def check_queue_read_flat(checks: Checks) -> None:
    """Rule 7. `GET /queues` answers one row per queued entry, each on its own position, and makes the same number of SQL
    statements at S and at 2S. The answer is held to the queued count at both sizes first: a fixture that queued the same
    few positions, or answered nothing, could not tell a flat read from one that fetches a card per entry. A meter that
    sees no statement fails as well. The rows grow here, so the rule is on the statements and not on the rows."""
    checks.note("")
    checks.note("QUEUE READ FLAT — statements per request, at S and 2S")
    problems: list = []
    small, big = _queue_read(SIZES[0]), _queue_read(SIZES[1])
    for label, got in (("S", small), ("2S", big)):
        if got["status"] != 200:
            problems.append(f"/queues answered {got['status']} at {label}")
        elif not got["rows"] == got["distinct"] == got["queued"]:
            problems.append(
                f"/queues answers {got['rows']} rows on {got['distinct']} distinct positions at {label}, the fixture queues {got['queued']}"
            )
        elif not got["sql"]:
            problems.append(f"/queues made no statement at {label}: the meter no longer sees the store")
    if not problems and big["queued"] <= small["queued"]:
        problems.append(f"the fixture's queue does not grow: {small['queued']} entries at S, {big['queued']} at 2S")
    if not problems and small["sql"] != big["sql"]:
        problems.append(
            f"/queues sql grows with the queued entries: {small['sql']} statements for {small['queued']} entries at S, "
            f"{big['sql']} for {big['queued']} at 2S. It must read the queued cards in a fixed number of statements"
        )
    for problem in problems:
        checks.ok(False, problem)
    checks.ok(not problems, "13. /queues makes the same number of statements at S and 2S, while its queued entries double")


# --------------------------------------------------------------------------- the box list's digests, statements


def _digest_read(size: int) -> dict:
    """What the digests add to `do_boxes` at one store size, in SQL statements, and whether a write over each box
    accepts the digest that the list of all boxes gave. The boxes hold a sold card and a second section."""
    with isolated_home():
        _walk_world(size)
        with Store().write() as snapshot:
            snapshot.inventory.set_state(f"{BOXES[1]}/1", master.SOLD)
        capture_server.do_put_box(BOXES[1], {"sections": [1, 5]})
        capture_server.do_boxes(with_digest=True)  # warm the process memos, so the two reads differ by the digests alone
        counts = {}
        answered = {}
        for with_digest in (False, True):
            with _Meter() as meter:
                answered = capture_server.do_boxes(with_digest=with_digest)
            counts[with_digest] = meter.counts["sql"]
        digests = {row["box"]: row.get("content_digest") for row in answered["boxes"]}
        refused = []
        for box in BOXES:
            try:
                capture_server.do_put_box(box, {"section_names": {"1": "Front"}, "content_digest": digests.get(box)}, wire=True)
            except capture_server.BadRequest as exc:
                refused.append((box, exc.code))
    return {"sql": counts[False], "added": counts[True] - counts[False], "boxes": len(digests), "refused": refused}


def check_box_digest_reads(checks: Checks) -> None:
    """The box list with `content_digest` adds the same number of SQL statements at S and at 2S cards, never one for
    each card. The digest that the list gives for a box is the one a write over that box holds it to."""
    checks.note("")
    checks.note("BOX LIST DIGESTS — statements added per request, at S and 2S")
    small, big = _digest_read(SIZES[0]), _digest_read(SIZES[1])
    checks.equal((small["boxes"], big["boxes"]), (len(BOXES), len(BOXES)), "the list holds every box at both sizes")
    checks.ok(small["sql"] > 0, "the meter sees the box list's statements")
    checks.equal(big["added"], small["added"], "the digests add no statement for each card (S, then 2S)")
    checks.equal(
        (small["refused"], big["refused"]), ([], []),
        "control: a write over each box accepts the digest that the list of all boxes gave",
    )


# --------------------------------------------------------------------------- the live wire, statements

LIVE_STAMP = "20260102-000100"  # the one live export the live-wire fixture fetched
# The two routes that call `_live_wire`, each with the URL that reaches it and how many rows of its answer carry the wire.
LIVE_WIRE_ROUTES = {
    "/pipeline/pricing": ("/pipeline/pricing", lambda answer: len(answer.get("live") or [])),
    "_MARKDOWN_TABLE_RE": (
        f"/pipeline/markdowns/{TABLE_STAMP}/table",
        lambda answer: sum(1 for row in answer.get("skus") or [] if "group" in row),
    ),
}


def _live_world(size: int, *, gaps: bool = False) -> None:
    """`size` live listings, SKU0.., each with everything `_live_wire` reads per listing: a row in the newest live export
    with a copy and an asking price, a reading, a first-live day, and an archive month bucket on that day. That is the hit
    path of `_market_on`. One transaction writes them all: `one_list_wire`'s `_set_listing`, `_market_reading` and `_bucket`
    open one each, which is `size` times three opens here.

    `gaps` leaves `SKU0` with no first-live day and `SKU1` with no reading, and gives every listing a second month bucket
    that starts after the first-live day."""
    from harness.tests.t7.common import FIXTURE_EXPORT
    from harness.tests.t7.one_list_wire import _day, _noon
    from store.pricearchive import RANGE_WIDTH_DAYS, Bucket

    source = tcgcsv.read_export(FIXTURE_EXPORT)
    folder = files.inventory_dir() / pipeline_routes.LIVE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    tcgcsv.write_csv(
        folder / f"{pipeline_routes.LIVE_PREFIX}{LIVE_STAMP}.csv",
        source.header,
        [
            dict(source.rows[0], **{tcgcsv.SKU_COLUMN: f"SKU{n}", tcgcsv.LIVE_QUANTITY_COLUMN: "1", tcgcsv.PRICE_COLUMN: "1.00"})
            for n in range(size)
        ],
    )
    listed = _day(5).isoformat()
    with Store().write() as snapshot:
        for n in range(size):
            sku = f"SKU{n}"
            snapshot.inventory.listing(sku).first_seen_live = None if gaps and n == 0 else _noon(_day(5))
            if not (gaps and n == 1):
                snapshot.readings.entries[sku] = Reading(market="1.25", at=1_700_000_000, source="t7", kind="run", low_with_shipping="1.40")
        snapshot.archive.upsert({
            f"SKU{n}:month:{listed}": Bucket(f"SKU{n}", 4242, "month", RANGE_WIDTH_DAYS["month"], listed, "1.00", 5, 2, None, None, 0)
            for n in range(size)
        })
        if gaps:
            later = _day(2).isoformat()
            snapshot.archive.upsert({
                f"SKU{n}:month:{later}": Bucket(f"SKU{n}", 4242, "month", RANGE_WIDTH_DAYS["month"], later, "9.00", 5, 2, None, None, 0)
                for n in range(size)
            })


def _live_wire_read(size: int) -> dict:
    """`{route: {"status", "rows", "sql"}}` for each route in `LIVE_WIRE_ROUTES`, on a store of `size` live listings.
    The survey holds the same `size` SKUs, so the table route has a row for every listing the wire carries."""
    import json

    out = {}
    with run_folder() as run, isolated_home(run):
        _live_world(size)
        _write_survey(size)
        Store().read()
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            for route, (url, rows_of) in LIVE_WIRE_ROUTES.items():
                with _Meter() as meter:
                    status, body, _ = request(port, "GET", url, origin=capture_server.DEFAULT_ALLOWED_ORIGINS[0])
                answer = json.loads(body) if status == 200 else {}
                out[route] = {"status": status, "rows": rows_of(answer), "sql": meter.counts["sql"]}
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
    return out


def check_live_wire_flat(checks: Checks) -> None:
    """Rule 8. `GET /pipeline/pricing` and the markdown table route call `_live_wire`, and each makes the same number of
    SQL statements at S and at 2S while its live listings double. Each listing has a reading and a first-live day, so
    `_market_on` has work to do for every one. The wire's rows are held to the listing count at both sizes first: a fixture
    that carried no listing, or a route that dropped the wire, could not tell a flat read from one that queries per listing.
    The rows grow here, so the rule is on the statements and not on the rows."""
    checks.note("")
    checks.note("LIVE WIRE FLAT — statements per request, at S and 2S live listings")
    problems: list = []
    small, big = _live_wire_read(SIZES[0]), _live_wire_read(SIZES[1])
    for route in LIVE_WIRE_ROUTES:
        before = len(problems)
        for label, got, listings in (("S", small[route], SIZES[0]), ("2S", big[route], SIZES[1])):
            if got["status"] != 200:
                problems.append(f"{route} answered {got['status']} at {label}")
            elif got["rows"] != listings:
                problems.append(f"{route} carries the live wire on {got['rows']} rows at {label}, the fixture lists {listings}")
            elif not got["sql"]:
                problems.append(f"{route} made no statement at {label}: the meter no longer sees the store")
        if len(problems) == before and small[route]["sql"] != big[route]["sql"]:
            problems.append(
                f"{route} sql grows with the live listings: {small[route]['sql']} statements for {SIZES[0]} listings at S, "
                f"{big[route]['sql']} for {SIZES[1]} at 2S. It must read the archive, the listings and the readings for every listing in a fixed number of statements"
            )
    for problem in problems:
        checks.ok(False, problem)
    checks.ok(
        not problems,
        f"14. {len(LIVE_WIRE_ROUTES)} routes carry _live_wire in the same number of statements at S and 2S, while their live listings double",
    )


def check_live_wire_asks_archive_for_figures(checks: Checks) -> None:
    """Rule 9. A market on the first-live day needs that day and a reading, so the archive is asked for those listings
    only, and no bucket is built for a window that starts after the day."""
    checks.note("")
    checks.note("LIVE WIRE ARCHIVE — asked only where a market on the first-live day can come of it")
    with run_folder() as folder, isolated_home(folder):
        _live_world(4, gaps=True)
        corpus.Corpus().write()
        real_summaries, real_bucket_on = PriceArchive.summaries, pipeline_routes.realized.bucket_on
        real_live_rows = worklist.live_rows
        asked, built, figured = [], [], {}

        def live_rows(listings, *args):
            figured.update({one["sku"]: str(one["market_listed"]) for one in listings})
            return real_live_rows(listings, *args)

        def summaries(this, skus, ranges):
            asked.extend(skus)
            return real_summaries(this, skus, ranges)

        def bucket_on(day, buckets):
            held = list(buckets)
            built.extend((b.start, day) for b in held)
            return real_bucket_on(day, held)

        PriceArchive.summaries, pipeline_routes.realized.bucket_on = summaries, bucket_on
        worklist.live_rows = live_rows
        try:
            pipeline_routes._live_wire(Store().read(), corpus.Corpus.read())
        finally:
            PriceArchive.summaries, pipeline_routes.realized.bucket_on = real_summaries, real_bucket_on
            worklist.live_rows = real_live_rows
        checks.equal(
            figured,
            {"SKU0": "None", "SKU1": "None", "SKU2": "1.00", "SKU3": "1.00"},
            "every listing is weighed with the market of its first-live day where it has a day and a reading",
        )
        checks.equal(
            sorted(asked), ["SKU2", "SKU3"],
            "the archive is asked for no listing that lacks a first-live day or a reading",
        )
        checks.ok(built != [], "the market on the day is read through `realized.bucket_on`")
        checks.equal(
            [(start, day) for start, day in built if start > day], [],
            "no bucket is built for a window that starts after the first-live day",
        )


def check_last_sales_builds_no_card(checks: Checks) -> None:
    """Rule 9. The last sale of each SKU is read off two columns, so no sold card is parsed."""
    checks.note("")
    checks.note("LAST SALES — no sold card is built, at 5 and 50 sold cards")
    loads = {}
    for size in (5, 50):
        with run_folder() as folder, isolated_home(folder):
            stamp = "2026-01-02T12:00:00+00:00"
            with Store().write() as snapshot:
                for n in range(size):
                    card, _ = snapshot.inventory.allocate_capture(1, cid=fake_cid(f"sold-{n}"))
                    card.sku, card.state, card.state_at = f"SKU{n}", master.SOLD, stamp
            inventory = Store().read().inventory
            with _Meter() as meter:
                sold = cmd_reprice.last_sales(inventory)
            loads[size] = meter.counts["json_loads"]
            checks.equal(sold, {f"SKU{n}": stamp for n in range(size)}, f"each of {size} sold SKUs says when it sold")
    checks.equal(loads[50], loads[5], "the read parses no more records for 50 sold cards than for 5")


# --------------------------------------------------------------------------- the worklist's own work

WORK_SKUS = (60, 240)  # the SKUs on the list, and four times as many
WORK_RUNS = 8  # runs added beside the one that holds the cards
WORK_EXPORT_ROWS = 2000  # rows no run holds, added to the export


def _work(fn) -> int:
    """The lines run and the frames entered in `server/pipeline_routes.py` while `fn` runs: a count of work, not of time.
    A loop counts each turn and a generator each value it gives."""
    target, count = pipeline_routes.__file__, [0]

    def trace(frame, event, _arg):
        if frame.f_code.co_filename != target:
            return None
        if event in ("call", "line"):
            count[0] += 1
        return trace

    before = sys.gettrace()
    sys.settrace(trace)
    try:
        fn()
    finally:
        sys.settrace(before)
    return count[0]


def _list_world(checks: Checks, skus: int, *, extra_runs: int = 0, export_extra: int = 0, same_list: bool = False) -> str:
    """One joined run whose table lists `skus` SKUs, one card each, and `extra_runs` copies of it whose tables list
    nothing, or the same SKUs with `same_list`. `export_extra` adds rows to the export that no card carries. Returns the first run's name."""
    run = seam_run(checks, [(9, 1, "Articuno", "161", None)])[0]
    table = run.path(runs.PRICING)
    pricing = json.loads(table.read_text())
    template = pricing["skus"][0]
    listed = []
    with Store().write() as snapshot:
        for n in range(skus):
            card, _ = snapshot.inventory.allocate_capture(2, cid=fake_cid(f"worklist-{n}"))
            card.sku, card.run, card.state = f"SKU{n}", run.directory.name, master.IDENTIFIED
            listed.append(dict(
                template, sku=f"SKU{n}", positions=[{"box": card.box, "index": card.index}], add_to_quantity=1, copies=1,
                row=dict(template["row"], **{tcgcsv.SKU_COLUMN: f"SKU{n}"}),
            ))
    table.write_text(json.dumps(dict(pricing, skus=listed)))
    if export_extra:
        for path in run.export_files.values():
            export = tcgcsv.read_export(path)
            one = dict(export.rows[0])
            tcgcsv.write_csv(path, export.header, [dict(row) for row in export.rows] + [
                dict(one, **{tcgcsv.SKU_COLUMN: f"ELSE{n}"}) for n in range(export_extra)
            ])
    for n in range(extra_runs):
        other = run.directory.with_name(f"{run.directory.name}-x{n}")
        shutil.copytree(run.directory, other)
        (other / runs.PRICING).write_text(json.dumps(dict(pricing, skus=listed if same_list else [])))
    return run.directory.name


def _extra_run_work(checks: Checks, label: str, skus: int, export_extra: int = 0) -> int:
    """The work `WORK_RUNS` more runs add to one worklist read, over a list of `skus` SKUs."""
    out = []
    for extra in (0, WORK_RUNS):
        with run_folder() as folder, isolated_home(folder):
            _list_world(checks, skus, extra_runs=extra, export_extra=export_extra)
            answer = pipeline_routes.do_pipeline_worklist([])  # warm: the parsed files are held from here
            checks.ok(
                len(answer["roster"]) == 1 + extra and len(answer["skus"]) >= skus,
                f"{label}: the list holds {skus} SKUs over {1 + extra} runs",
                f"{len(answer['skus'])} rows over {len(answer['roster'])} runs, skipped {answer['skipped']}",
            )
            out.append(_work(lambda: pipeline_routes.do_pipeline_worklist([])))
    return out[1] - out[0]


def check_worklist_places_flat(checks: Checks) -> None:
    """Rule 9. A box's layout is worked out once per read and its cards are read together, not once per copy."""
    checks.note("")
    checks.note("WORKLIST PLACES — one layout and one card read per box, however many copies it holds")
    # A table written before the join named each place's card names none, and is read as long as its run is.
    for form in ("a table that names its cards", "a table that names none"):
        seen = {}
        for copies in (12, 24):
            with run_folder() as folder, isolated_home(folder):
                run = seam_run(checks, [(1, n, "Articuno", "161", None) for n in range(1, copies + 1)], sections={1: [1, 6]})[0]
                if form == "a table that names none":
                    table = run.path(runs.PRICING)
                    pricing = json.loads(table.read_text())
                    for row in pricing["skus"]:
                        for at in row["positions"]:
                            at.pop("cid", None)
                    table.write_text(json.dumps(pricing))
                with Store().write() as snapshot:
                    snapshot.inventory.cards[master.position_key(1, 2)].state = master.SOLD
                pipeline_routes.do_pipeline_worklist([])
                real, dividers = join.Position._divider, [0]

                def counted(this, start, _real=real, _count=dividers):
                    _count[0] += 1
                    return _real(this, start)

                join.Position._divider = counted
                try:
                    with _Meter() as meter:
                        answer = pipeline_routes.do_pipeline_worklist([])
                finally:
                    join.Position._divider = real
                row = next(r for r in answer["skus"] if r["sku"] == ARTICUNO_SKU)
                labels = {at["index"]: at["label"] for at in row["positions"]}
                seen[copies] = {"sql": meter.counts["sql"], "dividers": dividers[0]}
                checks.equal(
                    (len(labels), labels.get(3), labels.get(7)),
                    (copies, "Box 1, Section 1, Card 2", "Box 1, Section 2, Card 2"),
                    f"{form}: each of {copies} places says where its card stands, past a sold card in the box",
                )
        small, big = seen[12], seen[24]
        checks.equal(
            big["sql"], small["sql"],
            f"{form}: the read makes the same number of statements for 24 copies as for 12",
        )
        checks.equal(
            big["dividers"], small["dividers"],
            f"{form}: the box's dividers are worked out the same number of times for 24 copies as for 12",
        )


def check_worklist_ledger_index(checks: Checks) -> None:
    """Rule 9. A run's copies of a SKU are looked up, not searched for run by run for every SKU on the list."""
    checks.note("")
    checks.note("WORKLIST LEDGER — what one more run costs does not grow with the SKUs")
    few, many = (_extra_run_work(checks, "ledger", skus) for skus in WORK_SKUS)
    checks.ok(
        many <= few * 1.5,
        "the work of one more run does not grow with the SKUs on the list",
        f"{WORK_RUNS} more runs add {few} steps over {WORK_SKUS[0]} SKUs and {many} over {WORK_SKUS[1]}",
    )


def check_worklist_walks_own_skus(checks: Checks) -> None:
    """Rule 9. A run's live readings are taken for its own cards. Its export is not walked row by row."""
    checks.note("")
    checks.note("WORKLIST EXPORTS — what one more run costs does not grow with its export")
    small, big = (_extra_run_work(checks, "export", 20, extra) for extra in (0, WORK_EXPORT_ROWS))
    checks.ok(
        big <= small * 1.5,
        "the work of one more run does not grow with the rows of the export it was joined against",
        f"{WORK_RUNS} more runs add {small} steps over the plain export and {big} with {WORK_EXPORT_ROWS} more rows in it",
    )


def check_worklist_runs_opened_once(checks: Checks) -> None:
    """Rule 9. Opening a run copies its manifest, so one read opens each run once."""
    checks.note("")
    checks.note("WORKLIST RUNS — each run opened once per read")
    with run_folder() as folder, isolated_home(folder):
        _list_world(checks, 3, extra_runs=2)
        pipeline_routes.do_pipeline_worklist([])
        real, opened = runs.Run.__post_init__, {}

        def counted(this):
            opened[this.directory.name] = opened.get(this.directory.name, 0) + 1
            real(this)

        runs.Run.__post_init__ = counted
        try:
            answer = pipeline_routes.do_pipeline_worklist([])
        finally:
            runs.Run.__post_init__ = real
        names = {row["run"] for row in answer["roster"]}
        checks.equal(len(names), 3, "the read covers three runs")
        checks.equal(
            {name: n for name, n in opened.items() if n != 1}, {},
            "no run is opened more than once in a read",
        )


def check_worklist_unused_run_work(checks: Checks) -> None:
    """Rule 9. The worklist answers no run's `decisions` and no held-market figure, so it works out neither. The
    single-run route still answers both."""
    checks.note("")
    checks.note("WORKLIST LEFTOVERS — nothing worked out per run and then dropped")
    with run_folder() as folder, isolated_home(folder):
        name = _list_world(checks, 3, extra_runs=2, same_list=True)
        pipeline_routes.do_pipeline_worklist([])
        real_scoped, real_cutoff = corpus.Corpus.scoped_to, holdings.held_market_cutoff
        real_prices = pipeline_routes._rule_prices
        scoped, cutoffs, priced = [], [], []

        def rule_prices(rows, book, run_name):
            rows = list(rows)
            priced.extend(rows)
            return real_prices(rows, book, run_name)

        def scoped_to(this, *args, **kwargs):
            scoped.append(1)
            return real_scoped(this, *args, **kwargs)

        def held_market_cutoff(*args, **kwargs):
            cutoffs.append(1)
            return real_cutoff(*args, **kwargs)

        corpus.Corpus.scoped_to, holdings.held_market_cutoff = scoped_to, held_market_cutoff
        pipeline_routes._rule_prices = rule_prices
        try:
            answer = pipeline_routes.do_pipeline_worklist([])
        finally:
            corpus.Corpus.scoped_to, holdings.held_market_cutoff = real_scoped, real_cutoff
            pipeline_routes._rule_prices = real_prices
        checks.ok(
            len(answer["roster"]) == 3 and all("presets" in row and "rule_price" in row for row in answer["skus"]),
            "the list still prices every row, over three runs",
        )
        checks.equal(
            len(priced), len(answer["skus"]),
            "three runs list the same SKUs and only the rows the list draws are priced",
        )
        checks.ok(
            len(scoped) <= 3,
            "each run's answers are narrowed once at most: the list sends none of them",
            f"{len(scoped)} times for 3 runs",
        )
        checks.equal(len(cutoffs), 0, "the list works out no held-market cutoff: it sends none")
        one = pipeline_routes.do_pipeline_pricing(name)
        checks.ok(
            one["decisions"] is not None and "held_market_cutoff" in one and "held_market_readings" in one,
            "the single-run route still answers its decisions and its held-market figures",
        )


def check_worklist_unsent_per_run(checks: Checks) -> None:
    """Rule 9. A count over some runs holds those runs' copies only, also where another run holds the same SKU."""
    checks.note("")
    checks.note("WORKLIST COUNTS — two runs that share a SKU")
    with run_folder() as folder, isolated_home(folder):
        first = seam_run(checks, [(3, n, "Articuno", "161", None) for n in range(1, 4)])[0].directory.name
        second = seam_run(checks, [(4, n, "Articuno", "161", None) for n in range(1, 3)])[0].directory.name

        def can_go(wanted: list) -> int:
            answer = pipeline_routes.do_pipeline_worklist(wanted)
            return next(r for r in answer["skus"] if r["sku"] == ARTICUNO_SKU)["add_to_quantity"]

        roster = pipeline_routes.do_pipeline_worklist([])["roster"]
        checks.equal(
            {row["run"]: row["unsent"] for row in roster}, {first: 3, second: 2},
            "each run says how many copies of its own are unsent",
        )
        checks.equal(
            (can_go([first]), can_go([second]), can_go([])), (3, 2, 5),
            "one run alone offers its own copies, and both together offer all five",
        )


def check_pricing_clears_one_query(checks: Checks) -> None:
    """Rule 10. `GET /pricing` asks the store about the cleared cards together. A price posted after a clear for any
    one of its cards, the last one too, still takes that clear off the list."""
    checks.note("")
    checks.note("KEPT CLEARS — statements per read, at 5 and 40 cleared cards")
    statements = {}
    for size in (5, 40):
        with run_folder() as folder, isolated_home(folder):
            corpus.Corpus().write()
            now = int(time.time())
            older = corpus.write_last_clear({f"OLD{n}": {"value": "1.00"} for n in range(size)}, now - 100)
            newer = corpus.write_last_clear({f"NEW{n}": {"value": "2.00"} for n in range(size)}, now - 50)
            pipeline_routes.do_pricing_corpus()
            with _Meter() as meter:
                read = pipeline_routes.do_pricing_corpus()
            statements[size] = meter.counts["sql"]
            checks.equal(
                ([c["id"] for c in read["clears"]], [c["count"] for c in read["clears"]], read["last_clear"]["id"]),
                ([newer, older], [size, size], newer),
                f"both clears of {size} cards are offered, the newest first",
            )
            with Store().write() as snapshot:
                snapshot.postings.record(sku=f"NEW{size - 1}", price="2.00", source="emit")
            read = pipeline_routes.do_pricing_corpus()
            checks.equal(
                ([c["id"] for c in read["clears"]], (read["last_clear"] or {}).get("id")),
                ([older], older),
                f"a price posted for the last of {size} cards takes that clear off the list",
            )
    checks.equal(
        statements[40], statements[5],
        "the read makes the same number of statements for 40 cleared cards as for 5",
    )


# --------------------------------------------------------------------------- the box walk, answers

# What the three reads answer for `PIN_WORLD`. Every fact the
# walk reads is here: a name set, empty and absent, a sold, a retired and a moved record, a pooled game and an unregistered
# one, a card placed mid-box, a box of more than nine records, declared sections, a named section, and a box nothing is
# left in. The card is `(name, state, game, order, sku)` and the cards of a box are indexes 1, 2, 3 ... in this order.
_CAP, _SOLD, _GONE, _MOVED = master.CAPTURED, master.SOLD, master.RETIRED, master.MOVED
PIN_FIND = "Pikachu"
PIN_WORLD = {
    1: (
        (PIN_FIND, _CAP, None, None, "SKUPK"),
        (None, _CAP, None, None, None),
        ("", _CAP, None, None, None),
        (PIN_FIND, _SOLD, None, None, "SKUPK"),
        ("Cy", _CAP, None, None, None),
        (PIN_FIND, _CAP, "pokemon_code", None, "SKUPK"),
        ("Eve", _GONE, None, None, None),
        ("Flo", _MOVED, None, None, None),
        (None, _CAP, None, None, None),
        (None, _CAP, None, None, None),
        ("Gus", _CAP, "no_such_game", None, None),
        (PIN_FIND, _CAP, None, None, "SKUPK"),
    ),
    2: (
        (None, _CAP, None, None, None),
        (PIN_FIND, _CAP, None, None, "SKUPK"),
        ("Ivy", _SOLD, None, None, None),
        (None, _CAP, None, None, None),
        (PIN_FIND, _CAP, None, None, None),
        ("Jo", _CAP, None, 2.5, None),
    ),
    3: (
        (None, _CAP, None, None, None),
        (PIN_FIND, _CAP, None, None, "SKUPK"),
        (None, _CAP, None, None, None),
        (None, _GONE, None, None, None),
    ),
    4: (
        ("Zed", _SOLD, None, None, None),
        (None, _GONE, None, None, None),
    ),
}
PIN_BOX_NAMES = {1: "Alpha", 2: "Shelf"}
PIN_SECTIONS = {1: [1, 5, 9], 3: [1, 3]}
PIN_SECTION_NAMES = {1: {2: "Bulk"}}


def _pin_world() -> None:
    """`PIN_WORLD` in the store. Each card is stamped a second after the last, all within the sitting, so the sitting's
    order is the order they were made in. Nothing a pin reads comes from a clock."""
    from datetime import datetime, timedelta, timezone

    first = datetime.now(timezone.utc) - timedelta(minutes=10)
    with Store().write() as snapshot:
        inv = snapshot.inventory
        made = 0
        for box, cards in PIN_WORLD.items():
            inv.ensure_box(box, name=PIN_BOX_NAMES.get(box))
            for name, state, game, order, sku in cards:
                card, _ = inv.allocate_capture(box, cid=fake_cid(f"pin-{box}-{made}"))
                card.name, card.state, card.game, card.order, card.sku = name, state, game, order, sku
                card.captured_at = (first + timedelta(seconds=made)).isoformat()
                made += 1
        for box, layout in PIN_SECTIONS.items():
            inv.set_sections(box, layout)
        for box, names in PIN_SECTION_NAMES.items():
            inv.set_section_names(box, names)


def _pin_place(place: dict) -> tuple:
    """The `place` block as the walk shapes it: the numbers, the section bounds and the neighbours' index, slot, name and run."""
    near = place["neighbors"]

    def side(one):
        return None if one is None else (one["index"], one["slot"], one["name"], one["unread"])

    return (
        place["located"], place["label"], place.get("order"), place["slot"], place["section"], place["card"],
        place["section_start"], place["section_end"], place["box_total"], place["fraction"], place["section_gaps"],
        None if near is None else (side(near["prev"]), side(near["next"])),
    )


def _pin_boxes() -> list:
    return [
        (
            row["box"], row["name"], row["cards"], row["on_hand"], row["sold"], row["retired"], row["moved"],
            row["fill"], row["next_index"], [tuple(span[k] for k in ("section", "start", "end", "count", "name")) for span in row["sections_detail"]],
        )
        for row in capture_server.do_boxes()["boxes"]
    ]


def _pin_sitting() -> list:
    return [
        (row["key"], row["state"], row["label"], row["section"], row["card"], _pin_place(row["place"]))
        for row in capture_server.do_capture_sitting()["cards"]
    ]


def _pin_search() -> list:
    return [
        (group["sku"], group["on_hand"], [(copy["key"], copy["state"], _pin_place(copy["place"])) for copy in group["copies"]])
        for group in capture_server.do_search(PIN_FIND)["groups"]
    ]


def _pins() -> dict:
    """`{route: pins}` for `PIN_WORLD`: the box rows, the sitting rows in the order served, and the search groups with each copy.
    A read that raises answers the raise, so a rewrite that breaks one route fails that route and not the whole run."""
    out: dict = {}
    for route, read in (("boxes", _pin_boxes), ("sitting", _pin_sitting), ("search", _pin_search)):
        try:
            out[route] = read()
        except Exception as exc:  # noqa: BLE001
            out[route] = [f"raised {type(exc).__name__}: {exc}"]
    return out


# `_pins()` for `PIN_WORLD`, one row each. Boxes: `(box, name, cards, on_hand, sold, retired, moved, fill, next_index, [(section, start, end, count, name)])`.
# Sitting: `(key, state, label, section, card, place)`. Search: `(sku, on_hand, [(key, state, place)])`. Place: `(located, label, order, slot,
# section, card, section_start, section_end, box_total, fraction, section_gaps, (prev, next))`, a neighbour `(index, slot, name, unread)`.
PINS = {
    "boxes": [
        (1, 'Alpha', 12, 8, 1, 1, 1, 12, 13, [(1, 1, 3, 3, None), (2, 4, 4, 1, 'Bulk'), (3, 5, 8, 4, None)]),
        (2, 'Shelf', 6, 5, 1, 0, 0, 6, 7, [(1, 1, 5, 5, None)]),
        (3, 'Box 3', 4, 3, 0, 1, 0, 4, 5, [(1, 1, 2, 2, None), (2, 3, 3, 1, None)]),
        (4, 'Box 4', 2, 0, 1, 1, 0, 2, 3, [(1, 1, None, 0, None)]),
    ],
    "sitting": [
        ('1/1', 'captured', 'Alpha, Section 1, Card 1', 1, 1, (True, 'Alpha, Section 1, Card 1', 1, 1, 1, 1, 1, 3, 8, 0.0, 0, (None, (2, 2, None, 2)))),
        ('1/2', 'captured', 'Alpha, Section 1, Card 2', 1, 2, (True, 'Alpha, Section 1, Card 2', 2, 2, 1, 2, 1, 3, 8, 0.125, 0, ((1, 1, 'Pikachu', 0), (3, 3, None, 1)))),
        ('1/3', 'captured', 'Alpha, Section 1, Card 3', 1, 3, (True, 'Alpha, Section 1, Card 3', 3, 3, 1, 3, 1, 3, 8, 0.25, 0, ((2, 2, None, 1), (5, 4, 'Cy', 0)))),
        ('1/4', 'sold', 'Alpha, Section 1, Card 4', 1, None, (True, 'Alpha, Section 1, Card 4', 4, None, 1, None, 1, 3, 8, None, 0, ((3, 3, None, 2), (5, 4, 'Cy', 0)))),
        ('1/5', 'captured', 'Alpha, Section 2, Card 1', 2, 1, (True, 'Alpha, Section 2, Card 1', 5, 4, 2, 1, 4, 4, 8, 0.375, 0, ((3, 3, None, 2), (9, 5, None, 2)))),
        ('1/6', 'captured', 'Pokémon code cards \u00b7 pooled', None, None, (False, None, None, None, None, None, None, None, 0, None, None, None)),
        ('1/7', 'retired', 'Alpha, Section 2, Card 2', 2, None, (True, 'Alpha, Section 2, Card 2', 7, None, 2, None, 4, 4, 8, None, 0, ((5, 4, 'Cy', 0), (9, 5, None, 2)))),
        ('1/9', 'captured', 'Alpha, Section 3, Card 1', 3, 1, (True, 'Alpha, Section 3, Card 1', 9, 5, 3, 1, 5, 8, 8, 0.5, 0, ((5, 4, 'Cy', 0), (10, 6, None, 1)))),
        ('1/10', 'captured', 'Alpha, Section 3, Card 2', 3, 2, (True, 'Alpha, Section 3, Card 2', 10, 6, 3, 2, 5, 8, 8, 0.625, 0, ((9, 5, None, 1), (11, 7, 'Gus', 0)))),
        ('1/11', 'captured', 'Alpha, Section 3, Card 3', 3, 3, (True, 'Alpha, Section 3, Card 3', 11, 7, 3, 3, 5, 8, 8, 0.75, 0, ((10, 6, None, 2), (12, 8, 'Pikachu', 0)))),
        ('1/12', 'captured', 'Alpha, Section 3, Card 4', 3, 4, (True, 'Alpha, Section 3, Card 4', 12, 8, 3, 4, 5, 8, 8, 0.875, 0, ((11, 7, 'Gus', 0), None))),
        ('2/1', 'captured', 'Shelf, Section 1, Card 1', 1, 1, (True, 'Shelf, Section 1, Card 1', 1, 1, 1, 1, 1, 5, 5, 0.0, 1, (None, (2, 2, 'Pikachu', 0)))),
        ('2/2', 'captured', 'Shelf, Section 1, Card 2', 1, 2, (True, 'Shelf, Section 1, Card 2', 2, 2, 1, 2, 1, 5, 5, 0.2, 1, ((1, 1, None, 1), (6, 3, 'Jo', 0)))),
        ('2/3', 'sold', 'Shelf, Section 1, Card 4', 1, None, (True, 'Shelf, Section 1, Card 4', 3, None, 1, None, 1, 5, 5, None, 1, ((6, 3, 'Jo', 0), (4, 4, None, 1)))),
        ('2/4', 'captured', 'Shelf, Section 1, Card 4', 1, 4, (True, 'Shelf, Section 1, Card 4', 4, 4, 1, 4, 1, 5, 5, 0.6, 1, ((6, 3, 'Jo', 0), (5, 5, 'Pikachu', 0)))),
        ('2/5', 'captured', 'Shelf, Section 1, Card 5', 1, 5, (True, 'Shelf, Section 1, Card 5', 5, 5, 1, 5, 1, 5, 5, 0.8, 1, ((4, 4, None, 1), None))),
        ('2/6', 'captured', 'Shelf, Section 1, Card 3', 1, 3, (True, 'Shelf, Section 1, Card 3', 2.5, 3, 1, 3, 1, 5, 5, 0.4, 1, ((2, 2, 'Pikachu', 0), (4, 4, None, 1)))),
        ('3/1', 'captured', 'Box 3, Section 1, Card 1', 1, 1, (True, 'Box 3, Section 1, Card 1', 1, 1, 1, 1, 1, 2, 3, 0.0, 0, (None, (2, 2, 'Pikachu', 0)))),
        ('3/2', 'captured', 'Box 3, Section 1, Card 2', 1, 2, (True, 'Box 3, Section 1, Card 2', 2, 2, 1, 2, 1, 2, 3, 0.3333333333333333, 0, ((1, 1, None, 1), (3, 3, None, 1)))),
        ('3/3', 'captured', 'Box 3, Section 2, Card 1', 2, 1, (True, 'Box 3, Section 2, Card 1', 3, 3, 2, 1, 3, 3, 3, 0.6666666666666666, 0, ((2, 2, 'Pikachu', 0), None))),
        ('3/4', 'retired', 'Box 3, Section 2, Card 2', 2, None, (True, 'Box 3, Section 2, Card 2', 4, None, 2, None, 3, 3, 3, None, 0, ((3, 3, None, 1), None))),
        ('4/1', 'sold', 'Box 4, Section 1, Card 1', 1, None, (True, 'Box 4, Section 1, Card 1', 1, None, 1, None, 1, None, 0, None, 2, (None, None))),
        ('4/2', 'retired', 'Box 4, Section 1, Card 1', 1, None, (True, 'Box 4, Section 1, Card 1', 2, None, 1, None, 1, None, 0, None, 1, (None, None))),
    ],
    "search": [
        ('SKUPK', 5, [('1/1', 'captured', (True, 'Alpha, Section 1, Card 1', 1, 1, 1, 1, 1, 3, 8, 0.0, 0, (None, (2, 2, None, 2)))), ('1/4', 'sold', (True, 'Alpha, Section 1, Card 4', 4, None, 1, None, 1, 3, 8, None, 0, ((3, 3, None, 2), (5, 4, 'Cy', 0)))), ('1/6', 'captured', (False, None, None, None, None, None, None, None, 0, None, None, None)), ('1/12', 'captured', (True, 'Alpha, Section 3, Card 4', 12, 8, 3, 4, 5, 8, 8, 0.875, 0, ((11, 7, 'Gus', 0), None))), ('2/2', 'captured', (True, 'Shelf, Section 1, Card 2', 2, 2, 1, 2, 1, 5, 5, 0.2, 1, ((1, 1, None, 1), (6, 3, 'Jo', 0)))), ('3/2', 'captured', (True, 'Box 3, Section 1, Card 2', 2, 2, 1, 2, 1, 2, 3, 0.3333333333333333, 0, ((1, 1, None, 1), (3, 3, None, 1))))]),
        (None, 1, [('2/5', 'captured', (True, 'Shelf, Section 1, Card 5', 5, 5, 1, 5, 1, 5, 5, 0.8, 1, ((4, 4, None, 1), None)))]),
    ],
}


def check_box_walk_equivalence(checks: Checks) -> None:
    """The three reads answer `PINS` for `PIN_WORLD`: the same box rows, the same positions and neighbours, the same order.
    A row that moved, a position number, a name, a state, a neighbour or a run of unread cards that changed fails by route,
    and the first rows that differ are printed beside what was pinned."""
    checks.note("")
    checks.note("BOX WALK EQUIVALENCE — the box rows and positions the three reads answer")
    with isolated_home():
        _pin_world()
        got = _pins()
    checks.equal(sorted(got), sorted(PINS), "12. every read the world answers has its pins")
    for route, rows_ in got.items():
        want = PINS.get(route, [])
        diffs = [f"row {i}: answered {a!r}, pinned {b!r}" for i, (a, b) in enumerate(zip(rows_, want)) if a != b]
        if len(rows_) != len(want):
            diffs.append(f"{len(rows_)} rows answered, {len(want)} pinned")
        checks.ok(not diffs, f"12. {route} answers the pinned rows and positions", "\n".join(diffs[:4]))


# --------------------------------------------------------------------------- the set hint's export parses

SET_HINT_ROW = "POST /capture set_hint"
# One more export than `tcgcsv.read_export` keeps, so a scan through that cache evicts every file before it returns.
SET_HINT_EXPORTS = tcgcsv._CACHE_MAX + 1
# Parses per request: the first save reads each export once, an identical second save reads none.
SET_HINT_BUDGET = {"first": SET_HINT_EXPORTS, "again": 0, "one new export": 1, "one export rewritten": 1}
# The set the rewritten export names, which no other export holds: the next save must see it.
REWRITTEN_SET = "Rewritten Set For The Budget"
# The set of an export that cannot be read at first: its names must appear once it can.
LOCKED_SET = "Locked Set For The Budget"


def _small_export(set_name: str | None = None) -> bytes:
    """The Riftbound fixture's header and first 20 rows: a real export, cheap to parse many times.
    `set_name` replaces every row's `Set Name`."""
    import csv
    import io

    fixture = tcgcsv.parse((REPO_ROOT / "fixtures" / "riftbound_export_untouched.csv").read_bytes())
    out = io.StringIO(newline="")
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(fixture.header)
    for row in fixture.rows[:20]:
        cells = dict(row, **({tcgcsv.SET_COLUMN: set_name} if set_name else {}))
        writer.writerow([cells[column] for column in fixture.header])
    return out.getvalue().encode(tcgcsv.ENCODING)


def check_set_hint_parse_budget(checks: Checks) -> None:
    """A set-hinted `POST /capture` parses each export on disk once per file version, never once per save.

    INCIDENT: the owner's Riftbound folder held 76 exports, 145 MB. Every capture with a set hint asked
    `setnames.known_sets`, which parsed all of them through `read_export`'s cache of `_CACHE_MAX` files, so each
    file was evicted before the scan came back to it: 3.4 s a save, 157 saves in one sitting. The counter is
    `tcgcsv.parse` calls, the real work, so a cache hit costs nothing and a cache that thrashes shows."""
    checks.note("")
    checks.note("SET HINT PARSES — POST /capture with a set_hint parses each export once (pipeline/setnames.py:known_sets)")
    small = _small_export()
    measured: dict = {}
    with isolated_home():
        exports = files.inventory_dir() / files.EXPORTS_DIRNAME / "riftbound"
        exports.mkdir(parents=True, exist_ok=True)
        for n in range(SET_HINT_EXPORTS):
            (exports / f"export-{n}.csv").write_bytes(small)
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        origin = capture_server.DEFAULT_ALLOWED_ORIGINS[0]
        parses: list = []
        real = tcgcsv.parse

        def counted(*args, **kwargs):
            parses.append(1)
            return real(*args, **kwargs)

        # `tcgcsv.parse` alone, not `_Meter`: the meter's photograph-root watch serves reads, not a capture that writes one.
        tcgcsv.parse = counted
        try:
            for label in SET_HINT_BUDGET:
                if label == "one new export":
                    (exports / "export-new.csv").write_bytes(small)
                if label == "one export rewritten":
                    # In place, at a new size: a memo that ignored the file's version would keep its old names.
                    (exports / "export-0.csv").write_bytes(_small_export(REWRITTEN_SET))
                before = len(parses)
                # A new photograph each time: the same bytes again is the same card, which the store refuses.
                body = capture_payload(1, game="riftbound", set_hint="Origins")
                status, answer, _ = request(port, "POST", "/capture", origin=origin, payload=body)
                checks.ok(status == 201, f"{SET_HINT_ROW} ({label}) answers 201", f"got {status}: {str(answer)[:200]}")
                measured[label] = len(parses) - before
        finally:
            tcgcsv.parse = real
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
        from pipeline import setnames

        rewritten = REWRITTEN_SET in setnames.known_sets("riftbound")
        # A read that fails is not kept: once the file reads, its names are there.
        target = exports / "export-locked.csv"
        target.write_bytes(_small_export(LOCKED_SET))
        target.chmod(0)
        try:
            unreadable = LOCKED_SET not in setnames.known_sets("riftbound")
        finally:
            target.chmod(0o644)
        readable_again = LOCKED_SET in setnames.known_sets("riftbound")
    for label, budget in SET_HINT_BUDGET.items():
        checks.equal(measured.get(label), budget, f"{SET_HINT_ROW}, {label}: export parses")
    checks.ok(rewritten, "a rewritten export's new set name is known on the next read, not its old names")
    if os.geteuid() == 0:
        # Root reads a mode-0 file, so the export is never unreadable and the pair cannot hold.
        checks.skip("t7-locked-export-as-root", "root reads a mode-0 file; run as a normal user to check a failed read is not kept")
    else:
        checks.ok(unreadable, "an export that cannot be read gives no names while it cannot")
        checks.ok(readable_again, "an export that could not be read once is read again, not kept empty")


# --------------------------------------------------------------------------- the per-request memos

# A memo holds one value per file version (`store/files.py`'s `file_version`: inode, modification time and size).
# A case gives a file a new version by setting its modification time, never by waiting for one, so no verdict sleeps.
_VERSIONS = itertools.count(1)
# Every cache list in the market case is written and read at this one instant, so no verdict reads the wall clock.
_SYNTHETIC_NOW = 1000.0
_SEND_STAMPS = ("20260102-000000", "20260102-000001")
_CATALOG_LISTS = {
    "tcgcsv/categories": {"results": [{"categoryId": 89, "name": "Riftbound League of Legends Trading Card Game"}]},
    "tcgcsv/89/groups": {"results": [{"groupId": 24560, "name": "Unleashed"}]},
}


def _new_version(path) -> None:
    """Give `path` a modification time it has not had, so `file_version` sees a new version."""
    stat = Path(path).stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + next(_VERSIONS) * 10**9))


def _memo(owner, name: str):
    """The `files.FileMemo` that `owner.<name>` holds, or None. Without one, every call re-reads its file."""
    memo = getattr(owner, name, None)
    return memo if isinstance(memo, files.FileMemo) else None


def _counted(checks: Checks, label: str, memo) -> bool:
    """True when `memo` is a FileMemo with a `misses` counter. Otherwise one named failure, and the caller stops: the
    reader re-reads its file on every call and nothing counts the re-read, so no later step can mean anything."""
    if isinstance(getattr(memo, "misses", None), int):
        return True
    checks.ok(
        False,
        f"{label} is a FileMemo that counts its misses",
        "no such memo holds this read, so every call re-reads its file and nothing counts the re-read",
    )
    return False


def _memo_rereads(checks: Checks, label: str, memo, paths, call) -> None:
    """The counter rule each file memo is held to, read off `memo.misses` around each call.

    Three steps. The first call over files the memo has not seen adds one miss per file. That scope step proves the
    fixture reaches the memo, so the two steps after it mean something. An identical second call adds none. A file
    given a new version adds one. A memo with no `misses` counter fails by its name, and nothing else runs."""
    if not _counted(checks, label, memo):
        return
    for path in paths:
        _new_version(path)
    before = memo.misses
    call()
    checks.equal(memo.misses - before, len(paths), f"{label}: the first call over its files adds one miss per file")
    before = memo.misses
    call()
    checks.equal(memo.misses - before, 0, f"{label}: an identical second call over unchanged files adds no miss")
    _new_version(paths[0])
    before = memo.misses
    call()
    checks.equal(memo.misses - before, 1, f"{label}: a file given a new version adds one miss")


def check_memo_run_files_rereads(checks: Checks) -> None:
    """The three memos a joined run's routes read: its manifest (`_MANIFESTS`), its prices file (`_PRICING_TABLES`) and
    its export (`_EXPORT_LIVE`). The run is a real join, so the files are the ones a route reads."""
    checks.note("")
    checks.note("MEMO REREADS, A RUN'S FILES — manifest, prices file and export")
    with run_folder() as folder, isolated_home(folder):
        opened, _ = seam_run(checks, [(3, 1, "Articuno", "161", None)])
        prices = opened.path(runs.PRICING)
        exports = list(opened.exports_by_game.values())
        _memo_rereads(
            checks, "pipeline_routes._MANIFESTS", _memo(pipeline_routes, "_MANIFESTS"),
            [opened.directory / runs.MANIFEST], lambda: pipeline_routes._manifest(opened.directory),
        )
        _memo_rereads(
            checks, "pipeline_routes._PRICING_TABLES", _memo(pipeline_routes, "_PRICING_TABLES"),
            [prices], lambda: pipeline_routes._read_pricing(prices),
        )
        checks.ok(len(exports) == 1, "the joined run names one export, the one the live walk reads", f"got {len(exports)}")
        if len(exports) == 1:
            _memo_rereads(
                checks, "pipeline_routes._EXPORT_LIVE", _memo(pipeline_routes, "_EXPORT_LIVE"),
                exports, lambda: pipeline_routes._run_live_by_sku([opened]),
            )


def check_memo_sends_and_trends_rereads(checks: Checks) -> None:
    """The receipts a send list reads (`_RECEIPT_RECORDS`) and the saved strips a trends read reads (`_TRENDS`).
    Empty first: no send on disk and nothing saved answer empty. Then two receipts and two saved SKUs, the full shape."""
    checks.note("")
    checks.note("MEMO REREADS, SENDS AND SAVED TRENDS")
    with run_folder() as folder, isolated_home(folder):
        checks.equal(send_routes._receipts(), [], "no send on disk: the receipts answer is empty")
        checks.equal(pricerefresh.read_trends(), {}, "nothing saved: the trends answer is empty")
        receipts = []
        for stamp in _SEND_STAMPS:
            path = send_routes.sends_dir() / stamp / send_routes.RECEIPT
            files.write_json(path, {"kind": "send"})
            receipts.append(path)
        _memo_rereads(
            checks, "send_routes._RECEIPT_RECORDS", _memo(send_routes, "_RECEIPT_RECORDS"),
            receipts, send_routes._receipts,
        )
        trends = pricerefresh.trends_path()
        files.write_json(trends, {"skus": {DUNSPARCE_SKU: {"at": 1, "ranges": []}, ARTICUNO_SKU: {"at": 1, "ranges": []}}})
        _memo_rereads(checks, "pricerefresh._TRENDS", _memo(pricerefresh, "_TRENDS"), [trends], pricerefresh.read_trends)


def check_memo_held_pricing(checks: Checks) -> None:
    """`do_pipeline_pricing` hands out a copy of the prices file its memo holds. An edit to the table a caller got back never
    reaches the next read: not a top-level key, and not a key of a position. The label is re-rendered on every read, so an
    edit to it shows nothing by itself. The two keys that are not re-rendered are what show the sharing."""
    checks.note("")
    checks.note("HELD VALUES, PRICING — an edit to a table a caller got back never reaches the next read")
    with run_folder() as folder, isolated_home(folder):
        opened, _ = seam_run(checks, [(3, 1, "Articuno", "161", None)])
        name = opened.directory.name
        first = pipeline_routes.do_pipeline_pricing(name)
        found = [sku for sku in first["pricing"]["skus"] if sku.get("sku") == ARTICUNO_SKU]
        checks.ok(
            len(found) == 1 and bool(found[0]["positions"]),
            "the table names the card with a position to edit",
            f"rows named the card: {len(found)}",
        )
        if len(found) != 1 or not found[0]["positions"]:
            return
        snapshot = copy.deepcopy(first["pricing"])
        first["pricing"]["tampered"] = True
        place = found[0]["positions"][0]
        place["label"] = "EDITED"
        place["tampered"] = True
        second = pipeline_routes.do_pipeline_pricing(name)
        checks.equal(second["pricing"], snapshot, "a second read is the table the memo holds, not the one a caller edited")


def check_memo_held_receipts(checks: Checks) -> None:
    """`_receipts` hands each caller a copy of the top level of the record its memo holds. A key a caller sets on its answer
    (the level `_live_check` edits) never reaches the next read."""
    checks.note("")
    checks.note("HELD VALUES, RECEIPTS — a key set on one answer never reaches the next read")
    with run_folder() as folder, isolated_home(folder):
        files.write_json(
            send_routes.sends_dir() / _SEND_STAMPS[0] / send_routes.RECEIPT,
            {"kind": "send", "unheld": {ARTICUNO_SKU: 1}},
        )
        first = send_routes._receipts()
        checks.equal(len(first), 1, "the one receipt on disk answers once")
        if len(first) != 1:
            return
        snapshot = copy.deepcopy(first)
        first[0][1]["tampered"] = True
        checks.equal(send_routes._receipts(), snapshot, "a second read is the record the memo holds, not the one a caller set a key on")


def check_memo_held_trends(checks: Checks) -> None:
    """`read_trends` hands each caller a copy of the top dict its memo holds (`save_strips` sets and drops keys on it). A key a
    caller adds to its answer never reaches the next read."""
    checks.note("")
    checks.note("HELD VALUES, TRENDS — a key a caller adds to its answer never reaches the next read")
    with run_folder() as folder, isolated_home(folder):
        files.write_json(pricerefresh.trends_path(), {"skus": {DUNSPARCE_SKU: {"at": 1, "ranges": []}}})
        first = pricerefresh.read_trends()
        checks.ok(bool(first), "the saved strips answer with their SKU", f"got {first!r}")
        if not first:
            return
        snapshot = copy.deepcopy(first)
        first["TAMPERED-SKU"] = {"at": 1, "ranges": []}
        checks.equal(pricerefresh.read_trends(), snapshot, "a second read is the dict the memo holds, not the one a caller added to")


def check_memo_markdown_facts_rereads(checks: Checks) -> None:
    """The four fields of a markdown's manifest the list draws (`_MARKDOWN_FACTS`). A markdown with no manifest answers the
    empty facts first, with no miss counted for a file that is not there."""
    checks.note("")
    checks.note("MEMO REREADS, MARKDOWN FACTS — the four fields the markdown list draws")
    memo = _memo(pipeline_routes, "_MARKDOWN_FACTS")
    if not _counted(checks, "pipeline_routes._MARKDOWN_FACTS", memo):
        return
    with run_folder() as folder, isolated_home(folder):
        absent = folder / "no-markdown-manifest" / cmd_reprice.MANIFEST
        checks.equal(
            pipeline_routes._markdown_facts(absent), (None, {}, None, 0),
            "a markdown with no manifest answers the empty facts",
        )
        manifest = folder / "markdown" / cmd_reprice.MANIFEST
        files.write_json(
            manifest,
            {"at": "2026-01-02T00:00:00Z", "asked": {"8608859": 1}, "source": {"path": "export.csv"}, "skus": {ARTICUNO_SKU: {}}},
        )
        _memo_rereads(
            checks, "pipeline_routes._MARKDOWN_FACTS", memo,
            [manifest], lambda: pipeline_routes._markdown_facts(manifest),
        )


def check_memo_market_disk_reads(checks: Checks) -> None:
    """`MarketMemory`'s `disk_reads`, the one counter kept per cache directory in `_MARKET_MEMORIES`. The memory answers by
    TTL and not by file version, so a list it holds is never read again, touched or not. The rule is therefore: a list the
    memory has not held is read from disk once, a second request over it reads none, and a walk over lists on disk makes no
    network call. The clock is synthetic, and the fetch is recorded, never made."""
    checks.note("")
    checks.note("MEMO REREADS, CATALOG LISTS — the market memory's disk reads")
    with run_folder() as folder, isolated_home(folder):
        memories = getattr(pipeline_routes, "_MARKET_MEMORIES", None)
        if memories is None:
            checks.ok(
                False,
                "pipeline_routes._MARKET_MEMORIES keeps a MarketMemory per cache directory",
                "no memory is kept between requests, so each request reads every catalog list again",
            )
            return
        cache_dir = pipeline_routes.market_cache_dir()
        pipeline_routes._history_market()
        memory = memories.get(str(cache_dir))
        checks.ok(
            isinstance(getattr(memory, "disk_reads", None), int),
            "the cache directory's MarketMemory counts its disk reads",
        )
        if not isinstance(getattr(memory, "disk_reads", None), int):
            return
        for slug, payload in _CATALOG_LISTS.items():
            files.write_json(cache_dir / f"{slug}.json", {"fetched_at": _SYNTHETIC_NOW, "payload": payload})
        fetched: list = []

        def read(slug: str) -> None:
            """One request's Market over the shared memory, asking for one catalog list."""
            market = pricehistory.Market(
                cache_dir=cache_dir,
                fetcher=lambda url: fetched.append(url) or {},
                memory=memory,
                now=lambda: _SYNTHETIC_NOW,
            )
            market.get(f"https://unused.invalid/{slug}", slug, 60.0, catalog=True)

        before = memory.disk_reads
        read("tcgcsv/categories")
        checks.equal(memory.disk_reads - before, 1, "the first request reads a catalog list the memory has not held once, from disk")
        before = memory.disk_reads
        read("tcgcsv/categories")
        checks.equal(memory.disk_reads - before, 0, "a second request over the same list reads no disk")
        before = memory.disk_reads
        read("tcgcsv/89/groups")
        checks.equal(memory.disk_reads - before, 1, "the next list the memory has not held is read from disk once")
        checks.equal(fetched, [], "every list was on disk, so no request reached the network")


def check_memo_same_size_rewrite(checks: Checks) -> None:
    """`file_version` keys a file on its change time as well. A rewrite that keeps the size and pins the modification time
    back with `os.utime` (`cmd_join` does this for `pricing.json`) is a new version: the memo misses and serves the new
    bytes. Without the change time in the key, both values are equal, so the memo serves the old answer."""
    checks.note("")
    checks.note("MEMO SAME-SIZE REWRITE — a rewrite that pins the modification time is still a new version")
    memo = _memo(pipeline_routes, "_PRICING_TABLES")
    if not _counted(checks, "pipeline_routes._PRICING_TABLES", memo):
        return
    with run_folder() as folder:
        table = folder / "pricing.json"
        old = b'{"snap_at": "2026-01-02", "skus": []}\n'
        new = b'{"snap_at": "2026-01-03", "skus": []}\n'
        table.write_bytes(old)
        pinned = table.stat()
        before = memo.misses
        first = pipeline_routes._read_pricing(table)
        checks.equal(memo.misses - before, 1, "the first read of the prices file adds one miss")
        checks.equal(first["snap_at"], "2026-01-02", "the first read answers the bytes on disk")
        table.write_bytes(new)
        os.utime(table, ns=(pinned.st_atime_ns, pinned.st_mtime_ns))
        after = table.stat()
        checks.ok(
            after.st_size == pinned.st_size and after.st_mtime_ns == pinned.st_mtime_ns,
            "the rewrite keeps the size and the modification time is pinned back",
            f"size {pinned.st_size} -> {after.st_size}, mtime {pinned.st_mtime_ns} -> {after.st_mtime_ns}",
        )
        before = memo.misses
        second = pipeline_routes._read_pricing(table)
        checks.equal(memo.misses - before, 1, "a same-size rewrite with its modification time pinned back adds one miss")
        checks.equal(second["snap_at"], "2026-01-03", "the memo serves the new bytes, not the value it held")


def check_memo_market_expired_takeover(checks: Checks) -> None:
    """A shared catalog entry that has expired gives way to a newer file on disk, so a walk takes the other process's refresh
    and makes no request. The clock is synthetic: the list is fetched at 1000 and refreshed on disk at 1100, and the second
    walk runs at 1100 with a TTL of 60."""
    checks.note("")
    checks.note("MEMO EXPIRED ENTRY — a newer file on disk takes over an expired shared entry")
    old = {"results": [{"categoryId": 89, "name": "Old"}]}
    new = {"results": [{"categoryId": 89, "name": "New"}]}
    with run_folder() as folder:
        cache_dir = folder / "cache"
        slug = "tcgcsv/categories"
        listed = cache_dir / f"{slug}.json"
        clock = [1000.0]
        memory = pricehistory.MarketMemory()
        fetched: list = []

        def walk():
            """One request's Market over the shared memory, asking for the list with a TTL of 60 on the synthetic clock."""
            market = pricehistory.Market(
                cache_dir=cache_dir,
                fetcher=lambda url: fetched.append(url) or {"results": []},
                memory=memory,
                now=lambda: clock[0],
            )
            return market.get(f"https://unused.invalid/{slug}", slug, 60.0, catalog=True)

        files.write_json(listed, {"fetched_at": 1000.0, "payload": old})
        before = memory.disk_reads
        checks.equal(walk(), old, "a fresh list is read from disk and served")
        checks.equal(memory.disk_reads - before, 1, "the first walk reads the list from disk once")
        files.write_json(listed, {"fetched_at": 1100.0, "payload": new})
        clock[0] = 1100.0
        before = memory.disk_reads
        got = walk()
        checks.equal(got, new, "an expired shared entry gives way to the newer file on disk")
        checks.equal(memory.disk_reads - before, 1, "the expired entry reads the file on disk once")
        checks.equal(fetched, [], "the walk takes the disk file and makes no request")


def _export_file(path: Path, names, set_name: str, price: str) -> Path:
    header = (tcgcsv.SKU_COLUMN, tcgcsv.SET_COLUMN, tcgcsv.NAME_COLUMN, tcgcsv.PRICE_COLUMN)
    tcgcsv.write_csv(path, header, [dict(zip(header, (f"90{n:05d}", set_name, name, price))) for n, name in enumerate(names)])
    return path


def _turn_the_cache_over(folder: Path, set_name: str) -> Path:
    """Read twice as many other files as the cache holds, and give the last one read, which the cache still holds."""
    for n in range(2 * tcgcsv._CACHE_MAX):
        path = _export_file(folder / f"filler-{n}.csv", [f"Filler Card {n}"], set_name, "0.50")
        tcgcsv.read_export(path)
    return path


def check_memo_export_cells_kept_once(checks: Checks) -> None:
    """Price files are versions of one catalogue, so the server keeps each equal cell once, whatever file holds it."""
    checks.note("")
    checks.note("PRICE FILE CELLS - two files with equal cells hold one object for each")
    with run_folder() as folder:
        set_name = f"One Catalogue {folder.name}"  # read from a file, so no constant of this module is the same object
        names = [f"Billy & O'Nare, {folder.name}", f"Accelgor {folder.name}"]
        monday = _export_file(folder / "monday.csv", names, set_name, "1.25")
        tuesday = _export_file(folder / "tuesday.csv", names, set_name, "1.75")
        first, second = tcgcsv.read_export(monday), tcgcsv.read_export(tuesday)

        checks.equal(
            [row[tcgcsv.NAME_COLUMN] for row in second.rows], names,
            "the fixture: the second file holds the same cards",
        )
        checks.ok(
            all(a[tcgcsv.NAME_COLUMN] is b[tcgcsv.NAME_COLUMN] for a, b in zip(first.rows, second.rows)),
            "an equal cell of two files is one object",
        )
        checks.ok(first.rows[0][tcgcsv.SET_COLUMN] is first.rows[1][tcgcsv.SET_COLUMN], "an equal cell of two rows of one file is one object")
        checks.ok(all(a is b for a, b in zip(first.header, second.header)), "a header name of two files is one object")
        checks.ok(all(a is b for a, b in zip(first.rows[0], second.rows[0])), "the column names that the rows of two files are read by are one object each")
        checks.equal({type(row) for row in first.rows + second.rows}, {dict}, "a row is a plain dict")
        checks.equal(tcgcsv.render(first.header, first.rows), monday.read_bytes(), "a file that was read is written back as the same bytes")

        stayed = _turn_the_cache_over(folder, set_name)
        later = tcgcsv.read_export(_export_file(folder / "later.csv", ["Filler Card Again"], set_name, "2.00"))
        checks.ok(
            later.rows[0][tcgcsv.SET_COLUMN] is tcgcsv.read_export(stayed).rows[0][tcgcsv.SET_COLUMN],
            "after other files left the cache, a new file still shares its cells with a file that stayed",
        )

        broken = folder / "broken.csv"
        broken.write_bytes(b'TCGplayer Id,Set Name\r\n"1","A"\r\n"2"\r\n')
        said = ""
        try:
            tcgcsv.read_export(broken)
        except tcgcsv.MalformedCsv as error:
            said = str(error)
        checks.equal(said, "Line 3: 1 fields, header has 2", "a broken file is refused in the same words")

        # The rows are built as the lines are read, so a later fault of the file is met after an earlier one.
        short = b'TCGplayer Id,Set Name\r\n"1"\r\n'
        refused = None
        try:
            tcgcsv.parse(short + b'"2","' + b"x" * (csv.field_size_limit() + 1) + b'"\r\n')
        except (tcgcsv.MalformedCsv, csv.Error) as error:
            refused = type(error)
        checks.equal(refused, csv.Error, "a line that the CSV reader refuses is reported before an earlier short line")

        far = b"TCGplayer Id,Set Name\r\n" + b'"2","A"\r\n' * 4000 + b'"3","\xff"\r\n'
        position = -1
        try:
            tcgcsv.parse(far)
        except UnicodeDecodeError as error:
            position = error.start
        checks.equal(position, far.index(b"\xff"), "a byte that is not UTF-8 is named by its position in the whole file")


def check_memo_export_cells_freed(checks: Checks) -> None:
    """A server runs for weeks and prices change every day, so a cell that no file in memory holds is freed."""
    checks.note("")
    checks.note("PRICE FILE CELLS - a cell of a file which left the cache is held by nothing")
    with run_folder() as folder:
        gone = _export_file(folder / "gone.csv", [f"Only In This File {folder.name}"], f"Old Set {folder.name}", "3.00")
        cell = tcgcsv.read_export(gone).rows[0][tcgcsv.NAME_COLUMN]
        _turn_the_cache_over(folder, f"New Set {folder.name}")
        checks.ok(str(gone) not in [key[0] for key in tcgcsv._cache], "the fixture: the file left the cache")

        control = " ".join(["Held By This Name Alone", folder.name])  # made at run time, held by one local, as `cell` should be
        checks.equal(sys.getrefcount(cell), sys.getrefcount(control), "a cell of a file which left the cache is held by nothing else")


def check_memo_export_rows_built_as_read(checks: Checks) -> None:
    """A list of every line, or a second copy of the text, held while the rows are built costs CPU on every read."""
    checks.note("")
    checks.note("PRICE FILE ROWS - each row is built as its line is read, with no second copy of the file")
    header = (tcgcsv.SKU_COLUMN, tcgcsv.SET_COLUMN, tcgcsv.NAME_COLUMN, tcgcsv.PRICE_COLUMN)
    data = tcgcsv.render(header, [dict(zip(header, (str(n % 50), "One Set", f"Card {n % 70}", "1.25"))) for n in range(5000)])
    held = tcgcsv.parse(data)  # every cell is in memory now, so the measured read makes no new cell that it keeps
    tracemalloc.start()
    try:
        export = tcgcsv.parse(data)
        kept, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    checks.equal((len(held.rows), len(export.rows)), (5000, 5000), "the fixture: both reads give every row")
    checks.ok(
        peak - kept < 2 * len(data),
        "a read holds little beyond the rows it gives",
        f"{peak - kept} bytes beyond the rows, for a file of {len(data)} bytes",
    )


CHECKS = (
    check_server_read_budget,
    check_set_hint_parse_budget,
    check_detail_read_budget,
    check_markdown_table_on_hand,
    check_selection_scan_equivalence,
    check_selection_drops_strays,
    check_selection_reads_under_the_given_home,
    check_store_answers_without_a_walk,
    check_selection_forms_equal_the_scan,
    check_stray_photograph_takes_the_scan,
    check_no_store_takes_the_scan,
    check_moved_card_judged_by_its_record,
    check_no_store_for_section_state_and_since,
    check_waiting_route_judges_moved_card,
    check_box_walk_json_flat,
    check_box_walk_equivalence,
    check_queue_read_flat,
    check_box_digest_reads,
    check_live_wire_flat,
    check_live_wire_asks_archive_for_figures,
    check_last_sales_builds_no_card,
    check_worklist_places_flat,
    check_worklist_ledger_index,
    check_worklist_walks_own_skus,
    check_worklist_runs_opened_once,
    check_worklist_unused_run_work,
    check_worklist_unsent_per_run,
    check_pricing_clears_one_query,
    check_memo_run_files_rereads,
    check_memo_sends_and_trends_rereads,
    check_memo_markdown_facts_rereads,
    check_memo_market_disk_reads,
    check_memo_held_pricing,
    check_memo_held_receipts,
    check_memo_held_trends,
    check_memo_same_size_rewrite,
    check_memo_market_expired_takeover,
    check_memo_export_cells_kept_once,
    check_memo_export_cells_freed,
    check_memo_export_rows_built_as_read,
)


if __name__ == "__main__":  # `python -m harness.tests.t7.read_budget`: print the measured tables
    from harness.tests.t7.common import hermetic

    c = Checks()
    with hermetic():
        s, sel, st = measure(c, SIZES[0])
        b, _, _ = measure(c, SIZES[1])
        for route in s:
            print(f"{route!r}: {_row(s[route])},  # {st[route]}")
        print("--- growth")
        for route in s:
            for k in CONSTANT:
                if s[route][k] != b[route][k]:
                    print(f"({route!r}, {k!r}): ({s[route][k]}, {b[route][k]}),")
        print("--- scans", {t: sorted(r) for t, r in sel.items()})
