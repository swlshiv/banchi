"""T7 group: pipeline sets and stock images.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from unittest import mock

from pathlib import Path
from typing import List
from harness.tests import Checks
from pipeline import games, pricehistory, stockimages
from store.readings import Reading
from store.skus import SkuRow
from server import capture_server, pipeline_routes
from store import master
# `orders` is already `pipeline.orders` above. The store's ledger is a DIFFERENT module
# — the resolver computes and stores nothing, this one persists — so it takes an alias
# rather than shadowing the name half this file's order cases are written against.
from store import orders as order_store
from store.session import Store
from harness.tests.t7.common import (
    cid_at,
    QuietHandler,
    _spawn_server,
    request,
    answers,
    _seed_sku_table,
    capture_payload,
    fake_cid,
    isolated_home,
)


def check_pipeline_sets(checks: Checks) -> None:
    """`GET /pipeline/sets` — the owner's "by set order" view (D293).

    ON HAND MEANS `identified`, NARROWER THAN `do_pipeline_value`'s "not a terminal state":
    a captured-and-not-yet-identified card, a sold one, a retired one and a moved one are
    all excluded, and the fixture below plants one of each so a card wrongly included is a
    row this test can point at.

    THE GROUPING RUNGS: a SKU groups every physical copy of it into one row with a summed
    `qty`; a `sku_unknown` card with a name and a number groups on those; a card with none
    of the three (no SKU, no name, no number) is its own row, because nothing here can tell
    it apart from another blank card, and merging on a shared blank key would silently
    collapse two distinct physical cards into one.

    THE ORDER IS A NATURAL SORT OVER THE RAW `number` COLUMN, never a per-game rule:
    `087/298` < `089a/298` < `090/298`, because the digit run before the letter is compared
    as an integer (87 < 89 < 90) rather than as text, where `'089a' < '090'` would be false.
    """
    checks.note("")
    checks.note("PIPELINE SETS — grouped by set, natural-sorted, on hand only")

    RICH = "9027460"

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="Spiritforged box")

            minted = 0

            def put(sku, name, number, printed_total, set_name, game="riftbound", state=master.IDENTIFIED):
                nonlocal minted
                minted += 1
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"sets-{minted}"))
                card.sku = sku
                card.name = name
                card.number = number
                card.printed_total = printed_total
                card.set_name = set_name
                card.game = game
                card.state = state
                return card

            # THE NATURAL-SORT CASE, three rows of one set, planted out of printed order so
            # a route that merely echoed insertion order would pass by accident.
            put(RICH, "Towering Combatant", "090", "298", "Spiritforged")
            put("8925668", "Ancient Henge", "087", "298", "Spiritforged")
            put("8925669", "Corina Veraza", "089a", "298", "Spiritforged")

            # TWO PHYSICAL COPIES OF ONE SKU — one row, `qty: 2`.
            put(RICH, "Towering Combatant", "090", "298", "Spiritforged")

            # A SECOND SET, SAME GAME — proves grouping is per (game, set), not per game
            # alone. TWO MORE ROWS HERE, "9" and "10", are the digit-WIDTH case a plain
            # lexicographic sort cannot pass: as text "10" < "9" (`'1' < '9'`), so a mutation
            # that dropped the natural sort for `str.lower()` alone would still pass the
            # 087/089a/090 case above (same digit width, so text order and numeric order
            # coincide there) and only goes red on this one.
            put("8611100", "Progress Day", "114", "298", "Origins")
            put("8611101", "Ninth", "9", "298", "Origins")
            put("8611102", "Tenth", "10", "298", "Origins")

            # A SKU_UNKNOWN CARD WITH A NAME AND A NUMBER — groups on those, not dropped for
            # having no SKU.
            put(None, "Read Off The Photo", "200", "298", "Spiritforged")

            # TWO BLANK CARDS — no SKU, no name, no number. Each is its own row: merging them
            # on a shared blank key would report one card where two physical ones are on hand.
            put(None, None, None, None, "Spiritforged")
            put(None, None, None, None, "Spiritforged")

            # NO SET ON FILE — its own group, at the end, never a silent drop.
            put("7000001", "No Set On File", "1", "1", "")

            # THE THREE EXCLUSIONS: not `identified`, so none of these may appear anywhere
            # in the payload.
            put("7100000", None, None, None, None, state=master.CAPTURED)
            put("7100001", "Sold Already", "1", "1", "Spiritforged", state=master.SOLD)
            put("7100002", "Retired Already", "2", "1", "Spiritforged", state=master.RETIRED)
            put("7100003", "Moved Already", "3", "1", "Spiritforged", state=master.MOVED)

        payload = pipeline_routes.do_pipeline_sets()

    groups = {(g["game"], g["set_name"]): g for g in payload["groups"]}

    checks.equal(
        len(payload["groups"]),
        2,
        "two named sets (Spiritforged, Origins) — the excluded states and the no-set "
        "card are not among them",
    )

    spiritforged = groups.get(("riftbound", "Spiritforged"))
    checks.ok(spiritforged is not None, "the Spiritforged group exists")
    if spiritforged is not None:
        # THE TWO BLANK CARDS SHARE THIS SET TOO (checked further down) and their number
        # sorts first — `('',)`, a prefix of every numbered card's own `('', N, '')` — so
        # this order check reads only the rows that have a number at all.
        numbers = [c["number_display"] for c in spiritforged["cards"] if c["number_display"] is not None]
        checks.equal(
            numbers,
            ["087/298", "089a/298", "090/298", "200/298"],
            "NATURAL SORT: 089a sits between 087 and 090 — the digit run compares as an "
            "integer (87 < 89 < 90), not as text, where '089a' < '090' would be false",
        )
        by_number = {c["number_display"]: c for c in spiritforged["cards"]}
        checks.equal(
            by_number["090/298"]["qty"],
            2,
            "two physical copies of one SKU are one row with qty 2, not two rows",
        )
        checks.equal(
            by_number["200/298"]["sku"],
            None,
            "a sku_unknown card groups on its name and number, and is not dropped for "
            "having no SKU",
        )

    origins = groups.get(("riftbound", "Origins"))
    checks.ok(
        origins is not None and len(origins["cards"]) == 3,
        "a second set groups on its own, never folded into the first",
    )
    if origins is not None:
        checks.equal(
            [c["number_display"] for c in origins["cards"]],
            ["9/298", "10/298", "114/298"],
            "DIGIT WIDTH: '9' sorts before '10' numerically, though '10' < '9' as text — "
            "the case a plain string sort passes on 087/089a/090 (same width) and fails "
            "here",
        )

    checks.equal(
        len(payload["no_set"]),
        1,
        "a card with no set on file is one more group, at the end, never a silent drop",
    )
    checks.equal(
        payload["no_set"][0]["name"],
        "No Set On File",
        "and it is the right card",
    )

    blanks = [c for c in spiritforged["cards"] if c["name"] is None] if spiritforged else []
    checks.equal(
        len(blanks),
        2,
        "TWO BLANK CARDS ARE TWO ROWS, not one merged on a shared blank key — the defect "
        "caught against the owner's own store, where four such cards would otherwise have "
        "collapsed into a single row a tap could reach only one of",
    )
    checks.equal(
        len({c["cid"] for c in blanks}),
        2,
        "and each blank row's `cid` names a DIFFERENT physical card",
    )

    all_cards = [c for g in payload["groups"] for c in g["cards"]] + payload["no_set"]
    excluded_names = {"Sold Already", "Retired Already", "Moved Already"}
    checks.ok(
        all(c["name"] not in excluded_names for c in all_cards),
        "a sold, a retired and a moved card are all excluded from every group",
    )
    checks.equal(
        sum(1 for c in all_cards if c["sku"] == "7100000"),
        0,
        "a captured-and-not-yet-identified card carries no set or number to group by, "
        "and is excluded too",
    )
    total_qty = sum(c["qty"] for g in payload["groups"] for c in g["cards"]) + sum(
        c["qty"] for c in payload["no_set"]
    )
    checks.equal(
        total_qty,
        11,
        "on-hand qty sums to exactly the identified cards planted: 3 Spiritforged SKUs + "
        "1 extra RICH copy + 3 Origins + 1 sku_unknown + 2 blanks + 1 no-set = 11",
    )


def check_pipeline_sets_collected(checks: Checks) -> None:
    """`GET /pipeline/sets` `collected` (the master-set spec, sections 3 and 8): true when any
    card of the SKU is `retired` with reason `master_set`. A SKU held only as a master-set copy
    still gets a row, `qty: 0` and `box: null`. A `pulled` retirement never counts."""
    checks.note("")
    checks.note("PIPELINE SETS — collected (master_set retirements)")

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="Master box")
            minted = 0

            def put(sku, number, state, reason=None, set_name="Master Set One"):
                nonlocal minted
                minted += 1
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"collected-{minted}"))
                card.sku = sku
                card.name = f"Card {number}"
                card.number = number
                card.printed_total = "10"
                card.set_name = set_name
                card.game = "riftbound"
                card.state = state
                card.retire_reason = reason
                return card

            put("5000001", "1", master.IDENTIFIED)
            put("5000001", "1", master.RETIRED, master.MASTER_SET)
            put("5000002", "2", master.RETIRED, master.MASTER_SET)
            put("5000003", "3", master.IDENTIFIED)
            put("5000003", "3", master.RETIRED, "pulled")
            put("5000004", "4", master.IDENTIFIED)
            # TWO LABELS FOR ONE SKU: the on-hand copy and the master_set copy name different
            # sets, and a third SKU is on hand in a set while its master_set copy has none.
            put("5000005", "5", master.IDENTIFIED, set_name="Alpha")
            put("5000005", "5", master.RETIRED, master.MASTER_SET, set_name="Alpha: X")
            put("5000006", "6", master.IDENTIFIED)
            put("5000006", "6", master.RETIRED, master.MASTER_SET, set_name="")

        payload = pipeline_routes.do_pipeline_sets()

    all_rows = [c for g in payload["groups"] for c in g["cards"]] + payload["no_set"]
    rows = {c["sku"]: c for c in all_rows}
    row = lambda sku, *fields: tuple(rows.get(sku, {}).get(f) for f in fields)  # noqa: E731
    checks.equal(
        sorted(c["sku"] for c in all_rows),
        sorted(["5000001", "5000002", "5000003", "5000004", "5000005", "5000006"]),
        "one row per SKU across every set label and the no-set list: no phantom qty-0 row "
        "beside an on-hand row",
    )
    checks.equal(
        (row("5000005", "qty", "collected"), row("5000006", "qty", "collected")),
        ((1, True), (1, True)),
        "collected is keyed by SKU across labels: an on-hand copy under one set label and a "
        "master_set copy under another, or under a blank one, still reads collected",
    )
    checks.equal(
        [c["number_display"] for g in payload["groups"] if g["set_name"] == "Master Set One" for c in g["cards"]],
        ["1/10", "2/10", "3/10", "4/10", "6/10"],
        "the master-set-only SKU gets a row, in the set's printed order",
    )
    checks.equal(
        row("5000001", "qty", "collected"),
        (1, True),
        "one on-hand copy plus one master_set copy reads qty 1 and collected true",
    )
    checks.equal(
        row("5000002", "qty", "collected", "box"),
        (0, True, None),
        "a SKU whose only copy is master_set reads qty 0, collected true and box null",
    )
    checks.equal(
        row("5000003", "qty", "collected"),
        (1, False),
        "a pulled copy never counts as collected",
    )
    checks.equal(
        row("5000004", "collected"),
        (False,),
        "an on-hand SKU with no retirement reads collected false",
    )


def check_pipeline_sets_collected_buried(checks: Checks) -> None:
    """A master-set card stays collected after its box is deleted (the master-set spec, section
    3). D134 buries a departed record as a `buried` history line when its box goes, and the
    record leaves the cards table, so the route reads those lines too."""
    checks.note("")
    checks.note("PIPELINE SETS — collected survives a deleted box")

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="Doomed box")
            inventory.ensure_box(2, name="Kept box")
            minted = 0

            def put(box, sku, number):
                nonlocal minted
                minted += 1
                card, _ = inventory.allocate_capture(box, cid=fake_cid(f"buried-{minted}"))
                card.sku = sku
                card.name = f"Card {number}"
                card.number = number
                card.printed_total = "10"
                card.set_name = "Master Set One"
                card.game = "riftbound"
                card.state = master.IDENTIFIED
                return card

            put(1, "6000001", "1")
            put(1, "6000002", "2")
            put(2, "6000002", "2")
        capture_server.do_retire(1, 1, {"cid": cid_at(1, 1), "reason": master.MASTER_SET})
        capture_server.do_retire(1, 2, {"cid": cid_at(1, 2), "reason": master.MASTER_SET})
        capture_server.do_delete_box(1)
        payload = pipeline_routes.do_pipeline_sets()

    rows = {c["sku"]: c for g in payload["groups"] for c in g["cards"]}
    rows.update({c["sku"]: c for c in payload["no_set"]})
    checks.equal(
        (rows.get("6000001", {}).get("qty"), rows.get("6000001", {}).get("collected"),
         rows.get("6000001", {}).get("box")),
        (0, True, None),
        "a buried master_set copy with no copy on hand still reads qty 0 and collected true",
    )
    checks.equal(
        (rows.get("6000002", {}).get("qty"), rows.get("6000002", {}).get("collected")),
        (1, True),
        "a buried master_set copy of a SKU still on hand in another box marks that row collected",
    )
    checks.equal(len(rows), 2, "and adds no second row for it")


def check_pipeline_sets_buried_set_from_sku_table(checks: Checks) -> None:
    """A buried master-set line takes its set from the SKU table (the master-set spec, section 3).

    A `buried` line carries no set name, so `do_pipeline_sets` reads the set off the store's `skus`
    entry for the line's SKU. The card's own set label here is a different set, so only the table
    can name the row's set. The SKU is in the table, so the row sits in that set, qty 0, collected,
    with no box."""
    checks.note("")
    checks.note("PIPELINE SETS — a buried master_set line takes its set from the SKU table")

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="Doomed box")
            card, _ = inventory.allocate_capture(1, cid=fake_cid("buried-sku-table"))
            card.sku = "6000101"
            card.name = "Card 101"
            card.number = "1"
            card.printed_total = "10"
            card.set_name = "Card Set Label"
            card.game = "riftbound"
            card.state = master.IDENTIFIED
            _seed_sku_table(
                snapshot,
                [{"sku": "6000101", "set": "Table Set", "name": "Card 101", "number": "1", "condition": "Near Mint"}],
                product_line="Riftbound League of Legends Trading Card Game",
            )
        capture_server.do_retire(1, 1, {"cid": cid_at(1, 1), "reason": master.MASTER_SET})
        capture_server.do_delete_box(1)
        payload = pipeline_routes.do_pipeline_sets()

    in_groups = [
        (group["set_name"], row)
        for group in payload["groups"]
        for row in group["cards"]
        if row["sku"] == "6000101"
    ]
    checks.equal(
        [(name, row["qty"], row["collected"], row["box"]) for name, row in in_groups],
        [("Table Set", 0, True, None)],
        "the buried line sits in the set the SKU table names, qty 0, collected, with no box",
    )
    checks.ok(
        all(row["sku"] != "6000101" for row in payload["no_set"]),
        "and it is not in the no-set list, which would be the line with no table entry",
    )


def check_stock_images(checks: Checks) -> None:
    """`pipeline/stockimages.py` (`D301`) — both sources stubbed, never a socket.

    THREE THINGS THE REVIEW ROUND NAMED. The Pokemon "CODE: " prefix match — the store's
    own `set_name` for ME01 is "ME01: Mega Evolution" against the vendored tree's plain
    "Mega Evolution", 0 of 542 real-store cards resolving before the fix. A miss answering
    `None`. And the route threading — `do_pipeline_sets`/`do_pipeline_worklist` actually
    carry `image_url` when handed a resolver, and carry `None` (open no socket) when not.

    BOTH SOURCES ARE STUBBED. Pokemon reads a throwaway `vendor/pokemon-tcg-data/`-shaped
    tree under a temp dir, never the real vendored one — this proves the CLASS's own fold,
    not today's snapshot. Riftbound's tcgcsv walk goes through a fake `fetcher`, the same
    `pricehistory.Market(fetcher=...)` idiom `check_price_history` already uses.

    THE BACKGROUND-WARM SHAPE ITSELF (the review's second finding: a cold cache must never
    block a request). `url_for` before `warm()` answers `None` at once, off a fetcher that
    would otherwise sleep; `warm()`'s own threads, joined, are what makes the SECOND call
    deterministic rather than a race against a background thread this test never waited
    for.
    """
    checks.note("")
    checks.note("STOCK IMAGES — both sources stubbed, the prefix fix, and the route thread")

    with tempfile.TemporaryDirectory() as tmp:
        vendor_root = Path(tmp) / "pokemon-tcg-data"
        sets_dir = vendor_root / "sets"
        cards_dir = vendor_root / "cards" / "en"
        sets_dir.mkdir(parents=True)
        cards_dir.mkdir(parents=True)
        (sets_dir / "en.json").write_text(
            json.dumps([
                {"id": "me1", "name": "Mega Evolution"},
                # A REAL SET WHOSE OWN NAME CARRIES A COLON — the review round's own
                # regression: a client-side `^[^:]+:\s*` strip, run unconditionally, turned
                # this into "Classic Collection". The unstripped name must hit HERE, on the
                # first try, before any stripping is ever considered.
                {"id": "cel", "name": "Celebrations: Classic Collection"},
                {"id": "sm12", "name": "Cosmic Eclipse"},
                {"id": "xy12", "name": "Evolutions"},
            ]),
            "utf-8",
        )
        for series_set in ("sm12", "xy12"):
            (cards_dir / f"{series_set}.json").write_text(
                json.dumps([{"number": "1", "images": {"small": f"https://images.pokemontcg.io/{series_set}/1.png"}}]),
                "utf-8",
            )
        (cards_dir / "me1.json").write_text(
            json.dumps([
                {"number": "1", "images": {"small": "https://images.pokemontcg.io/me1/1.png"}},
            ]),
            "utf-8",
        )
        (cards_dir / "cel.json").write_text(json.dumps([]), "utf-8")
        pokemon = stockimages._PokemonImages(root=vendor_root)

        # `SetGroupCard`/`PricingSku` both carry the store's OWN `set_name` cell, which for
        # a Pokemon set is "CODE: Name" — never the vendored tree's plain "Name". This is
        # the exact string the real-store measurement found at 0% before the fix.
        checks.equal(
            pokemon.url_for("ME01: Mega Evolution", "1"),
            "https://images.pokemontcg.io/me1/1.png",
            "the store's 'CODE: Name' set_name still resolves, stripped and refolded",
        )
        checks.equal(
            pokemon.url_for("Mega Evolution", "1"),
            "https://images.pokemontcg.io/me1/1.png",
            "a set_name with no code prefix still matches on its first try",
        )
        checks.equal(
            pokemon.url_for("ME01: Mega Evolution", "001/132"),
            "https://images.pokemontcg.io/me1/1.png",
            "a live export's 'number/total' cell resolves to the vendored bare number "
            "(a sold SKU with no photographed copy, #/revenue)",
        )
        checks.equal(
            pokemon.url_for("ME01: Mega Evolution", "999/132"),
            None,
            "a 'number/total' cell with an unknown number is still a miss",
        )
        checks.equal(
            pokemon.url_for("ME01: Mega Evolution", "999"),
            None,
            "a MISS is None, never a guess — this set exists, this number does not",
        )
        checks.equal(
            pokemon.url_for("ME99: No Such Set", "1"),
            None,
            "an unknown set, prefix stripped or not, is a miss and never raises",
        )
        for written, set_id in (("SM - Cosmic Eclipse", "sm12"), ("XY - Evolutions", "xy12")):
            checks.equal(
                pokemon.url_for(written, "1"), f"https://images.pokemontcg.io/{set_id}/1.png",
                f"TCGplayer's series dash resolves: {written!r}",
            )
        lacks = getattr(pokemon, "lacks", lambda _name: None)
        checks.equal((lacks("ME99: No Such Set"), lacks("SM - Cosmic Eclipse")), (True, False),
                     "a set the read set list does not name is lacked, a named one is not")
        unread = getattr(stockimages._PokemonImages(root=Path(tmp) / "no-tree"), "lacks", lambda _name: None)
        checks.equal(unread("Mega Evolution"), False, "a set list that could not be read lacks nothing")

        # `display_name` — THE REVIEW ROUND'S FIX: `do_pipeline_sets` sends this, not the
        # store's raw `set_name`, so the client carries no regex of its own to keep in step
        # with the resolver's own two-try order.
        checks.equal(
            pokemon.display_name("ME01: Mega Evolution"),
            "Mega Evolution",
            "the code prefix is stripped for display too, resolved through the SAME "
            "two-try lookup as the photo — not a second, independent regex",
        )
        checks.equal(
            pokemon.display_name("Mega Evolution"),
            "Mega Evolution",
            "a set_name with no prefix still resolves on its first try",
        )
        checks.equal(
            pokemon.display_name("Celebrations: Classic Collection"),
            "Celebrations: Classic Collection",
            "THE REGRESSION THIS CASE GUARDS: a REAL set name that carries its own colon "
            "must hit the catalogue UNSTRIPPED and come back whole — a blind "
            "`^[^:]+:\\s*` strip run unconditionally on this string answers 'Classic "
            "Collection' instead, which is exactly the defect a client-side copy of the "
            "regex committed",
        )
        checks.equal(
            pokemon.display_name("ME99: No Such Set"),
            None,
            "a join miss answers None, never a guess at a stripped name",
        )

        images_for_names = stockimages.StockImages(pokemon=pokemon)
        checks.equal(
            images_for_names.display_name("pokemon", "ME01: Mega Evolution"),
            "Mega Evolution",
            "StockImages.display_name delegates to the Pokemon resolver",
        )
        checks.equal(
            images_for_names.display_name("riftbound", "SFD: Spiritforged"),
            None,
            "NEVER FOR RIFTBOUND OR ONE PIECE — the community code-prefix convention this "
            "exists to strip was measured on Pokemon rows alone; a non-Pokemon game answers "
            "None so the caller keeps the store's own name rather than guessing at one",
        )

    def make_fetcher():
        def fetcher(url: str):
            if url.endswith("/categories"):
                return {"results": [
                    {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
                ]}
            if url.endswith("/89/groups"):
                return {"results": [{"name": "Vendetta", "groupId": 24698}]}
            if url.endswith("/89/24698/products"):
                time.sleep(0.2)  # a real tcgcsv products fetch, standing in for the ~2s cold walk
                return {"results": [{
                    "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                    "extendedData": [{"name": "Number", "value": "SP3/006"}],
                }]}
            raise AssertionError(f"unexpected fetch: {url}")
        return fetcher

    # A FRESH INSTANCE, ASKED ONCE, AND NEVER JOINED — `url_for` itself is what schedules a
    # background warm on a miss (its own docstring), so THIS instance's own thread is left
    # to finish on its own; the point of this half is only the CALLING thread's own timing.
    latency = stockimages.StockImages(
        market=pricehistory.Market(cache_dir=None, fetcher=make_fetcher()), pokemon=pokemon
    )
    started = time.time()
    cold = latency.url_for("riftbound", "Vendetta", "SP3/006")
    elapsed = time.time() - started
    checks.equal(cold, None, "a cold cache answers None, never the URL, on the first ask")
    checks.ok(
        elapsed < 0.1,
        f"and it answers in under 100ms even though the fetcher itself sleeps 200ms "
        f"(measured {elapsed*1000:.0f}ms) — the walk never runs on the calling thread",
    )

    # A SECOND, UNTOUCHED INSTANCE, WARMED EXPLICITLY AND JOINED — this is what makes the
    # follow-up read deterministic: `warm()` before any `url_for` call means the ONE thread
    # it returns is the only one racing this test, and joining it settles that race.
    images = stockimages.StockImages(
        market=pricehistory.Market(cache_dir=None, fetcher=make_fetcher()), pokemon=pokemon
    )
    threads = images.warm([("riftbound", "Vendetta")])
    checks.equal(len(threads), 1, "one background thread, for the one pair asked about")
    for thread in threads:
        thread.join(timeout=5)
    checks.equal(
        images.url_for("riftbound", "Vendetta", "SP3/006"),
        "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
        "once the background warm has landed, url_for answers the real URL",
    )
    checks.equal(
        images.warm([("riftbound", "Vendetta")]),
        [],
        "a fresh entry schedules nothing a second time",
    )
    # SPACED-SLASH LOOKUP (measured on a real-store copy: 9 of 1913 on-hand Riftbound
    # misses, of which this shape — a raw number like `019 / 166`, not `019/166` — was the
    # one that was a spacing defect and not a genuine absence). `join.number_index_key`
    # itself is untouched: it keeps a space verbatim by design, so this is a lookup-only
    # fold ahead of it, proved red on a `.bak` copy of the real fixture before the fix.
    checks.equal(
        images.url_for("riftbound", "Vendetta", "SP3 / 006"),
        "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
        "a raw number with spaces around the slash still resolves against a clean index",
    )

    # THE ROUTE THREADING: `do_pipeline_sets`/`do_pipeline_worklist` carry `image_url` only
    # when handed a resolver, and never open a socket when they are not (every OTHER T7
    # case that calls either function bare is this assertion's own regression guard).
    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="stock-image box")
            card, _ = inventory.allocate_capture(1, cid=fake_cid("stock-image-1"))
            card.sku = "8925700"
            card.name = "Ahri, Inquisitive"
            card.number = "SP3/006"
            card.printed_total = "166"
            card.set_name = "Vendetta"
            card.game = "riftbound"
            card.state = master.IDENTIFIED

        bare = pipeline_routes.do_pipeline_sets()
        threaded = pipeline_routes.do_pipeline_sets(images=images)

    bare_row = bare["groups"][0]["cards"][0]
    threaded_row = threaded["groups"][0]["cards"][0]
    checks.equal(
        bare_row["image_url"], None, "no resolver handed in, `image_url` is None, no socket"
    )
    checks.equal(
        threaded_row["image_url"],
        "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
        "a resolver handed in, and the warmed cache answers it, threaded onto the row",
    )

    # THE DISPLAY-NAME FIX, END TO END, THROUGH `do_pipeline_sets` ITSELF (the review round,
    # 2026-09-27): a colon-bearing store `set_name` — one that IS a code prefix, and one that
    # ISN'T — must come back through the route resolved the same way the image already is,
    # never a client-side regex the caller has to keep in step with this route.
    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="display-name box")
            coded, _ = inventory.allocate_capture(1, cid=fake_cid("display-name-1"))
            coded.sku = "8930001"
            coded.name = "Charmander"
            coded.number = "1"
            coded.printed_total = "1"
            coded.set_name = "ME01: Mega Evolution"
            coded.game = "pokemon"
            coded.state = master.IDENTIFIED
            colon, _ = inventory.allocate_capture(1, cid=fake_cid("display-name-2"))
            colon.sku = "8930002"
            colon.name = "Pikachu"
            colon.number = "1"
            colon.printed_total = "1"
            colon.set_name = "Celebrations: Classic Collection"
            colon.game = "pokemon"
            colon.state = master.IDENTIFIED

        bare_names = pipeline_routes.do_pipeline_sets()
        named = pipeline_routes.do_pipeline_sets(images=images)

    checks.equal(
        sorted(g["set_name"] for g in bare_names["groups"]),
        ["Celebrations: Classic Collection", "ME01: Mega Evolution"],
        "no resolver handed in, the store's own set_name ships verbatim, prefix and all",
    )
    checks.equal(
        sorted(g["set_name"] for g in named["groups"]),
        ["Celebrations: Classic Collection", "Mega Evolution"],
        "A RESOLVER HANDED IN: the code prefix is gone from 'ME01: Mega Evolution', and "
        "'Celebrations: Classic Collection' — a REAL colon, not a code — is untouched. "
        "This is the exact regression a client-side blind strip committed: it would have "
        "answered 'Classic Collection' here, which this line goes red on without the fix.",
    )


def check_sales_stock_photo_fallback(checks: Checks) -> None:
    """F2, the owner's report: *"why does the sales page not pull the icons like you're
    able to do on sets and pricing?"* `#/revenue`'s `GET /skus/photos` gains a stock-photo
    fallback for a SKU with no own photographed copy on hand (D89 usually reclaimed it),
    off the SAME `StockImages` resolver Sets and Pricing already use — never a second
    resolver.

    THREE PARTS. `games.game_for_product_line` — the reverse lookup a Sales row's SKU needs,
    since it carries `product_line` text and no `game` key. `StockImages.url_for_product` —
    a SEALED product (no card number) resolving by name, Pokemon included, off the same
    cached tcgcsv group `url_for` already fetches. And `do_skus_photos` itself, end to end:
    the own photo wins, a single's SKU falls back through `url_for`, a sealed SKU falls
    back through `url_for_product`, and a genuine miss stays absent from both fields.
    """
    checks.note("")
    checks.note("SALES STOCK-PHOTO FALLBACK — game_for_product_line, url_for_product, GET /skus/photos (F2)")

    checks.equal(
        games.game_for_product_line("Pokemon"),
        "pokemon",
        "the real singles/sealed catalog wins over pokemon_code, which shares the same text",
    )
    checks.equal(
        games.game_for_product_line("One Piece Card Game"), "one_piece", "a clean match",
    )
    checks.equal(
        games.game_for_product_line("Nothing Registered Claims This"),
        None,
        "an unregistered product line is None, never a guess",
    )
    checks.equal(games.game_for_product_line(""), None, "a blank cell is None")

    def make_fetcher():
        def fetcher(url: str):
            if url.endswith("/categories"):
                return {"results": [
                    {"name": "Pokemon", "categoryId": 3},
                    {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
                ]}
            if url.endswith("/3/groups"):
                return {"results": [{"name": "Scarlet & Violet", "groupId": 501}]}
            if url.endswith("/3/501/products"):
                return {"results": [
                    {"imageUrl": "https://img/etb.jpg", "name": "Scarlet & Violet Elite Trainer Box", "productId": 900001},
                ]}
            if url.endswith("/89/groups"):
                return {"results": [{"name": "Vendetta", "groupId": 24698}]}
            if url.endswith("/89/24698/products"):
                return {"results": [
                    {
                        "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                        "extendedData": [{"name": "Number", "value": "SP3/006"}],
                        "productId": 705996,
                    },
                    {"imageUrl": "https://img/rift-booster.jpg", "name": "Vendetta Booster Box", "productId": 900002},
                    # A NAME COLLISION (review round, 2026-09-27): two distinct products
                    # sharing one name in this same group. `url_for_product` must refuse
                    # rather than answer either one's photo.
                    {"imageUrl": "https://img/collide-a.jpg", "name": "Vendetta Booster Case", "productId": 900003},
                    {"imageUrl": "https://img/collide-b.jpg", "name": "Vendetta Booster Case", "productId": 900004},
                ]}
            raise AssertionError(f"unexpected fetch: {url}")
        return fetcher

    images = stockimages.StockImages(market=pricehistory.Market(cache_dir=None, fetcher=make_fetcher()))
    # `allow_pokemon=True`: THE ONE NAMED EXCEPTION `warm`'s own docstring argues for — see
    # `check_stock_images_pokemon_warm_refusal` below for the DEFAULT case (no exception),
    # which is finding 2's own proof.
    for pair in (("pokemon", "Scarlet & Violet"), ("riftbound", "Vendetta")):
        for thread in images.warm([pair], allow_pokemon=True):
            thread.join(timeout=5)

    checks.equal(
        images.url_for_product("Pokemon", "Scarlet & Violet", "Scarlet & Violet Elite Trainer Box"),
        "https://img/etb.jpg",
        "POKEMON SEALED resolves through tcgcsv — the vendored tree carries no sealed row "
        "at all, unlike a Pokemon CARD's own number",
    )
    checks.equal(
        images.url_for_product(
            "Riftbound League of Legends Trading Card Game", "Vendetta", "Vendetta Booster Box"
        ),
        "https://img/rift-booster.jpg",
        "a non-Pokemon sealed product resolves by name off the SAME cached group its "
        "singles already warmed",
    )
    checks.equal(
        images.url_for_product("Pokemon", "Scarlet & Violet", "No Such Product"),
        None,
        "a sealed-product NAME miss is None, never a guess",
    )
    checks.equal(
        images.url_for_product(
            "Riftbound League of Legends Trading Card Game", "Vendetta", "Vendetta Booster Case"
        ),
        None,
        "TWO PRODUCTS SHARING ONE NAME IN ONE GROUP answer None — never a guess at the "
        "first product a group happens to list (review round, 2026-09-27: a `setdefault` "
        "by-name dict answered the first one silently, breaking D301's own 'never a guess')",
    )

    with isolated_home():
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1, name="skus-photos box")
            # A SOLD SKU the skus table no longer holds: only its order line names it.
            snapshot.ledger.ingest([
                order_store.OrderRecord(
                    source="TCGplayer",
                    number="GONE-1",
                    lines=[
                        order_store.OrderLine(
                            sku="gone-sku",
                            name="Pokemon - Scarlet & Violet: Scarlet & Violet Elite Trainer Box - Unopened",
                        )
                    ],
                )
            ])

        # OWN PHOTO WINS — a real on-hand, photographed card, over anything the SKU table
        # or the resolver could otherwise answer.
        capture_server.do_capture(capture_payload(1, capture_id="own-photo"))
        with Store().write() as snapshot:
            card = snapshot.inventory.get(master.position_key(1, 1))
            card.sku = "own-photo-sku"

        # A SINGLE with no own photo on hand at all — the SKU table's own `number` cell
        # routes through `url_for`, exactly as `#/pricing` and Sets already do.
        with Store().write() as snapshot:
            snapshot.skus.entries["single-sku"] = SkuRow(
                product_line="Riftbound League of Legends Trading Card Game",
                set_name="Vendetta",
                product_name="Ahri, Inquisitive",
                number="SP3/006",
                rarity="Rare",
                condition="Near Mint",
                grade=None,
                printing=None,
                first_seen=1_700_000_000,
                last_seen=1_700_000_000,
                source="t7-fixture",
                raw={},
            )
            # A SEALED SKU, no number at all — routes through `url_for_product` by name.
            snapshot.skus.entries["sealed-sku"] = SkuRow(
                product_line="Pokemon",
                set_name="Scarlet & Violet",
                product_name="Scarlet & Violet Elite Trainer Box",
                number="",
                rarity="",
                condition="",
                grade=None,
                printing=None,
                first_seen=1_700_000_000,
                last_seen=1_700_000_000,
                source="t7-fixture",
                raw={},
            )
            # A SKU no `skus` row and no on-hand copy names at all — a genuine miss.
            # (nothing to write — "miss-sku" is simply never seeded)
            # A SKU whose row exists but whose product line no game claims — also a miss.
            snapshot.skus.entries["unregistered-sku"] = SkuRow(
                product_line="Not A Real Product Line",
                set_name="Anywhere",
                product_name="Anything",
                number="1",
                rarity="",
                condition="",
                grade=None,
                printing=None,
                first_seen=1_700_000_000,
                last_seen=1_700_000_000,
                source="t7-fixture",
                raw={},
            )

        bare = answers(
            checks,
            lambda: capture_server.do_skus_photos(
                ["own-photo-sku", "single-sku", "sealed-sku", "miss-sku", "unregistered-sku"]
            ),
            "no resolver handed in, the route still answers",
        )
        if bare is not None:
            checks.equal(
                bare["stock_photos"], {},
                "no resolver, no stock photos — and no socket, the route's own bare posture",
            )
            checks.ok(
                "own-photo-sku" in bare["photos"],
                "the own photo still answers with no resolver at all",
            )

        threaded = answers(
            checks,
            lambda: capture_server.do_skus_photos(
                ["own-photo-sku", "single-sku", "sealed-sku", "miss-sku", "unregistered-sku"],
                images=images,
            ),
            "a resolver handed in, the route answers",
        )
        if threaded is not None:
            checks.ok(
                "own-photo-sku" in threaded["photos"] and "own-photo-sku" not in threaded["stock_photos"],
                "OWN PHOTO WINS — it never falls through to the resolver even though one "
                "is handed in",
            )
            checks.equal(
                threaded["stock_photos"].get("single-sku"),
                "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                "a SINGLE with no own photo falls back through url_for, by number",
            )
            checks.equal(
                threaded["stock_photos"].get("sealed-sku"),
                "https://img/etb.jpg",
                "a SEALED SKU (no number) falls back through url_for_product, by name — "
                "Pokemon included",
            )
            checks.equal(
                answers(
                    checks,
                    lambda: capture_server.do_skus_photos(["gone-sku"], images=images),
                    "a sold SKU with no skus row",
                )["stock_photos"].get("gone-sku"),
                "https://img/etb.jpg",
                "A SOLD SKU THE skus TABLE NO LONGER HOLDS resolves off its order line's name",
            )
            checks.equal(
                images.url_for_line_name(
                    "Pokemon - Scarlet & Violet: Scarlet & Violet Elite Trainer Box - Pokemon Center Exclusive"
                ),
                None,
                "a longer line name is a different variant: no shorter product's photo",
            )
            checks.ok(
                "miss-sku" not in threaded["photos"] and "miss-sku" not in threaded["stock_photos"],
                "a SKU with no on-hand copy and no skus-table row is absent from both "
                "fields, never a guess",
            )
            checks.ok(
                "unregistered-sku" not in threaded["photos"]
                and "unregistered-sku" not in threaded["stock_photos"],
                "a SKU whose product line no game claims is absent from both fields too",
            )


def check_start_survives_an_unreadable_store(checks: Checks) -> None:
    """A full disk or a damaged page at start: the two courtesy reads `serve` makes never stop the server."""
    import sqlite3

    checks.note("")
    checks.note("START OVER A BAD STORE — the picture warm-up and the reader restart never stop the server")

    def survives(label, call):
        try:
            call()
        except Exception as exc:  # noqa: BLE001 - the raise is the failure
            checks.ok(False, label, f"raised {type(exc).__name__}: {exc}")
        else:
            checks.ok(True, label)

    for error in (
        sqlite3.OperationalError("unable to open database file"),
        sqlite3.DatabaseError("database disk image is malformed"),
    ):
        def broken(*_args, error=error, **_kwargs):
            raise error

        class Unreadable:
            read = broken

        with isolated_home():
            with mock.patch.object(pipeline_routes, "Store", Unreadable):
                survives(f"the picture warm-up survives `{error}`", pipeline_routes.warm_stock_images)
            with mock.patch.object(pipeline_routes.store_db, "open_read_only", broken):
                survives(f"the background reader's restart survives `{error}`", pipeline_routes.ensure_sweep)


def check_stock_images_pokemon_warm_refusal(checks: Checks) -> None:
    """Finding 2, review round 2026-09-27: `warm_stock_images`'s startup pairs are every
    distinct `(game, set_name)` among IDENTIFIED CARDS, Pokemon singles included — `url_for`
    never reads this cache for a Pokemon CARD (it answers off the vendored tree instead), so
    warming it at startup was a real tcgcsv fetch, per Pokemon set the store holds, for
    nothing, on every restart. `warm()` refuses a Pokemon pair BY DEFAULT, restored here;
    only `_tcgcsv_name_lookup`'s own sealed-product lookup may ask for one, by naming
    `allow_pokemon=True` explicitly — this compares the two calls directly, which is the
    real mechanism `warm_stock_images` and `_tcgcsv_name_lookup` each choose between.
    """
    checks.note("")
    checks.note("POKEMON STARTUP WARM REFUSAL — warm(), allow_pokemon (F2, finding 2, review round 2026-09-27)")

    calls: List[str] = []

    def counting_fetcher(url: str):
        calls.append(url)
        if url.endswith("/categories"):
            return {"results": [{"name": "Pokemon", "categoryId": 3}]}
        if url.endswith("/3/groups"):
            return {"results": [
                {"name": "Scarlet & Violet", "groupId": 1},
                {"name": "Paldea Evolved", "groupId": 2},
                {"name": "Obsidian Flames", "groupId": 3},
            ]}
        if url.endswith("/3/1/products") or url.endswith("/3/2/products") or url.endswith("/3/3/products"):
            return {"results": []}
        raise AssertionError(f"unexpected fetch: {url}")

    # THREE DISTINCT POKEMON SETS — the shape `warm_stock_images` would build from a store
    # that has identified Pokemon cards across three sets, the case the review round asked
    # to be shown.
    pairs = [
        ("pokemon", "Scarlet & Violet"),
        ("pokemon", "Paldea Evolved"),
        ("pokemon", "Obsidian Flames"),
    ]
    images = stockimages.StockImages(market=pricehistory.Market(cache_dir=None, fetcher=counting_fetcher))

    # AFTER (the shipped default, no caller names an exception) — `warm_stock_images` calls
    # exactly this, unchanged by F2.
    default_threads = images.warm(pairs)
    for thread in default_threads:
        thread.join(timeout=5)
    checks.equal(
        len(default_threads), 0,
        "warm() schedules NOTHING for a Pokemon pair by default — 0 of 3 threads started",
    )
    checks.equal(
        len(calls), 0,
        f"and NO REQUEST reaches tcgcsv at all — measured {len(calls)} requests at startup, "
        "against 5 before this fix, below (the bug: every restart fetched every Pokemon "
        "set for a lookup url_for never makes)",
    )

    # BEFORE (what the bug did, and the one path that is STILL SUPPOSED to reach here — a
    # Pokemon SEALED lookup, `_tcgcsv_name_lookup`'s own named exception).
    forced_threads = images.warm(pairs, allow_pokemon=True)
    checks.equal(
        len(forced_threads), 3,
        "allow_pokemon=True is the one named exception, and schedules every pair asked",
    )
    for thread in forced_threads:
        thread.join(timeout=5)
    checks.equal(
        len(calls), 5,
        f"and THIS is what the bug did at every restart, unconditionally: measured "
        f"{len(calls)} real tcgcsv requests for 3 Pokemon sets (1 categories + 1 groups, "
        "both shared and cached after the first pair, + 1 products call per set) — 0 with "
        "the refusal restored, against 5 on a cold process before it was",
    )


def check_skus_photos_pending(checks: Checks) -> None:
    """a SKU whose catalogue group is still being fetched answers `pending`, apart
    from a final "no such image". The same ask, once the group has landed, answers the URL."""
    import threading

    checks.note("")
    checks.note("SKUS PHOTOS PENDING — a cold group answers pending, then a URL")
    gate = threading.Event()

    def slow_fetcher(url: str):
        if url.endswith("/categories"):
            return {"results": [{"name": "Pokemon", "categoryId": 3}]}
        if url.endswith("/3/groups"):
            return {"results": [{"name": "Scarlet & Violet", "groupId": 501}]}
        if url.endswith("/3/501/products"):
            gate.wait(timeout=10)
            return {"results": [
                {"imageUrl": "https://img/etb.jpg", "name": "Scarlet & Violet Elite Trainer Box", "productId": 900001},
            ]}
        raise AssertionError(f"unexpected fetch: {url}")

    images = stockimages.StockImages(market=pricehistory.Market(cache_dir=None, fetcher=slow_fetcher))
    with isolated_home():
        with Store().write() as snapshot:
            snapshot.skus.entries["sealed-sku"] = SkuRow(
                product_line="Pokemon", set_name="Scarlet & Violet",
                product_name="Scarlet & Violet Elite Trainer Box", number="", rarity="",
                condition="", grade=None, printing=None, first_seen=1_700_000_000,
                last_seen=1_700_000_000, source="t7-fixture", raw={},
            )
        cold = capture_server.do_skus_photos(["sealed-sku"], images=images)
        checks.equal(cold["pending"], ["sealed-sku"], "a cold group answers pending")
        checks.equal(cold["stock_photos"], {}, "and no URL yet")
        gate.set()
        for _ in range(100):
            if not images.group_pending("pokemon", "Scarlet & Violet"):
                break
            time.sleep(0.05)
        warm = capture_server.do_skus_photos(["sealed-sku"], images=images)
        checks.equal(warm["pending"], [], "a landed group is not pending")
        checks.equal(warm["stock_photos"].get("sealed-sku"), "https://img/etb.jpg", "and answers the URL")


class _FakeTime:
    """The real `time` module with its clock held still, for `stockimages.time` in one case.
    `StockImages` reads its clock as `time.time()` with no injection point; `monotonic` follows
    the same clock, so a stock path that reads either one stays under test."""

    def __init__(self) -> None:
        self.now = 1_000_000.0

    def time(self) -> float:
        return self.now

    def monotonic(self) -> float:
        return self.now

    def __getattr__(self, name):
        return getattr(time, name)


def check_stock_images_retry_after_failed_fetch(checks: Checks) -> None:
    """The Sales screen showed no Riftbound stock photos after ONE DNS failure at server start
    (`tcgcsv.com`, Errno 8). `STOCK_IMAGES` is one `Market` and one `StockImages` for the whole
    process, so a failed catalogue fetch must not become an answer. It does not: `url_for` answers
    None, `group_pending` stays true, and the fetch is tried again after `FETCH_RETRY_SECONDS`,
    not after the ttl. Otherwise `group_pending` would report a final "no photo" and the client
    would stop asking.

    Each failure type runs the same story on a fake clock, no real network, no sleep. The fetcher
    is scripted, so the retry home's host state is not in play: the wait under test is
    `StockImages`'. Both `Offline` and a plain `Unreachable` run the story."""
    checks.note("")
    checks.note("STOCK IMAGES RETRY — a failed catalogue fetch is not a final 'no photo' (Sales, Riftbound)")

    game, set_name, number = "riftbound", "Unleashed", "118/219"
    photo = "https://tcgplayer-cdn.tcgplayer.com/product/685007_200w.jpg"
    # This offset must sit over `FETCH_RETRY_SECONDS` and, to mean "not served for the full
    # ttl", well under the ttl.
    after_wait = 600.0
    checks.ok(
        after_wait < stockimages.TCGCSV_TTL_SECONDS / 2,
        "the probed offset is far inside the ttl, so a fresh answer after it is a retry, not an expiry",
    )

    def story(failure) -> None:
        label = failure.__name__
        clock = _FakeTime()
        network_up = [False]

        def fetcher(url: str):
            if not network_up[0]:
                raise failure("simulated: Errno 8 reaching tcgcsv.com")
            if url.endswith("/categories"):
                return {"results": [
                    {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
                ]}
            if url.endswith("/89/groups"):
                return {"results": [{"name": set_name, "groupId": 24999}]}
            if url.endswith("/89/24999/products"):
                return {"results": [{
                    "imageUrl": photo,
                    "extendedData": [{"name": "Number", "value": number}],
                    "productId": 685007,
                }]}
            raise AssertionError(f"unexpected fetch: {url}")

        real_time = stockimages.time
        stockimages.time = clock
        try:
            images = stockimages.StockImages(
                market=pricehistory.Market(
                    cache_dir=None, fetcher=fetcher, courtesy_delay=0.0, now=clock.time
                )
            )
            for thread in images.warm([(game, set_name)]):
                thread.join(timeout=5)
            checks.equal(
                images.url_for(game, set_name, number), None,
                f"{label}: with the catalogue unreachable url_for answers None",
            )
            checks.ok(
                images.group_pending(game, set_name),
                f"{label}: and the group is still pending, never a final 'no photo' the client stops asking after",
            )

            network_up[0] = True
            clock.now += after_wait
            for thread in images.warm([(game, set_name)]):
                thread.join(timeout=5)
            for _ in range(100):
                if not images.group_pending(game, set_name):
                    break
                time.sleep(0.05)
            checks.equal(
                images.url_for(game, set_name, number), photo,
                f"{label}: once the wait has passed and the catalogue is back, a warm lands the real photo",
            )
        finally:
            stockimages.time = real_time

    story(pricehistory.Offline)
    story(pricehistory.Unreachable)


# The checks below share one scripted Riftbound catalogue and one fake clock. A failed pair
# waits `stockimages.FETCH_RETRY_SECONDS`, so every offset brackets it: 1 s sits inside that
# wait, 600 s sits over it and far inside the ttl.
_RIFTBOUND_LINE = "Riftbound League of Legends Trading Card Game"
_PAIR = ("riftbound", "Unleashed")
_NUMBER = "118/219"
_PHOTO = "https://tcgplayer-cdn.tcgplayer.com/product/685007_200w.jpg"
_OTHER_PHOTO = "https://tcgplayer-cdn.tcgplayer.com/product/111_200w.jpg"
_INSIDE_WAIT = 1.0
_AFTER_WAIT = 600.0


class _Catalog:
    """A scripted tcgcsv for Riftbound, handed to `Market` as its fetcher. `sets` maps a set
    name to `(groupId, number, productId, photo)`. `listed` names the sets the groups list
    holds. While `failure` is an exception class, every ask raises it. `calls` holds every URL
    asked, so a case counts requests instead of guessing at them."""

    def __init__(self, sets, failure=None) -> None:
        self.sets = sets
        self.listed = list(sets)
        self.failure = failure
        self.calls: List[str] = []

    def __call__(self, url: str):
        self.calls.append(url)
        if self.failure is not None:
            raise self.failure("simulated: Errno 8 reaching tcgcsv.com")
        if url.endswith("/categories"):
            return {"results": [{"name": _RIFTBOUND_LINE, "categoryId": 89}]}
        if url.endswith("/89/groups"):
            return {"results": [{"name": name, "groupId": self.sets[name][0]} for name in self.listed]}
        for group_id, number, product_id, photo in self.sets.values():
            if url.endswith(f"/89/{group_id}/products"):
                return {"results": [{
                    "imageUrl": photo,
                    "extendedData": [{"name": "Number", "value": number}],
                    "productId": product_id,
                }]}
        raise AssertionError(f"unexpected fetch: {url}")


@contextlib.contextmanager
def _stock_on_a_clock(catalog, cache_dir=None):
    """`(clock, images)`: a `StockImages` whose `time` and whose `Market` read one fake clock.
    `Market` gets `courtesy_delay=0.0`, so no case sleeps."""
    clock = _FakeTime()
    real_time = stockimages.time
    stockimages.time = clock
    try:
        yield clock, stockimages.StockImages(
            market=pricehistory.Market(
                cache_dir=cache_dir, fetcher=catalog, courtesy_delay=0.0, now=clock.time
            )
        )
    finally:
        stockimages.time = real_time


def _warm(images, *pairs) -> None:
    for thread in images.warm(list(pairs)):
        thread.join(timeout=5)


def check_stock_images_stale_groups_list_is_a_failure(checks: Checks) -> None:
    """A set released after the groups list was pulled. The list on disk is over a day old and
    lacks it, the catalogue is unreachable, and `Market.get` serves the stale list. `group_id`
    then finds no such set and raises `NotResolvable`, which `_fetch_tcgcsv` stored as a final
    empty index: the pair stopped asking for the full ttl though the catalogue never answered.

    It is a FAILURE: the pair stays pending, and once the catalogue is back and the wait has
    passed the new set resolves. `Market` must refetch the list then, though it already
    fetched that slug once in its life. Each failure type runs it, `Offline` and a plain
    `Unreachable`."""
    checks.note("")
    checks.note("STOCK IMAGES STALE GROUPS — a new set behind a stale list is retried, not a final 'no photo'")

    def story(failure) -> None:
        label = failure.__name__
        with tempfile.TemporaryDirectory() as tmp:
            catalog = _Catalog({
                "Origins": (24000, "001/100", 111, _OTHER_PHOTO),
                "Unleashed": (24999, _NUMBER, 685007, _PHOTO),
            })
            catalog.listed = ["Origins"]
            with _stock_on_a_clock(catalog, tmp) as (clock, images):
                seed = pricehistory.Market(
                    cache_dir=tmp, fetcher=catalog, courtesy_delay=0.0, now=clock.time
                )
                seed.groups(seed.category_id(_RIFTBOUND_LINE))
                clock.now += pricehistory.GROUPS_TTL_SECONDS + 3600.0
                catalog.listed = ["Origins", "Unleashed"]
                catalog.failure = failure

                _warm(images, _PAIR)
                checks.equal(
                    images.url_for(*_PAIR, _NUMBER), None,
                    f"{label}: with the catalogue unreachable and a stale list, url_for answers None",
                )
                checks.ok(
                    images.group_pending(*_PAIR),
                    f"{label}: and the group is still pending, never a stored final 'no photo'",
                )
                lacks = getattr(images, "catalog_lacks", lambda *_a: None)
                checks.equal(lacks(*_PAIR), False, f"{label}: a miss on a stale list is a failed read, not an absent set")

                catalog.failure = None
                clock.now += _AFTER_WAIT
                _warm(images, _PAIR)
                for _ in range(100):
                    if not images.group_pending(*_PAIR):
                        break
                    time.sleep(0.05)
                checks.equal(
                    images.url_for(*_PAIR, _NUMBER), _PHOTO,
                    f"{label}: once the wait has passed and the catalogue is back, the new set resolves",
                )
                checks.equal(
                    lacks("riftbound", "No Such Set"), True,
                    f"{label}: a set the catalogue answered without is absent",
                )

    story(pricehistory.Offline)
    story(pricehistory.Unreachable)


def check_stock_images_failed_pair_is_not_refetched_inside_the_wait(checks: Checks) -> None:
    """The back-off itself, counted in requests. The fetcher is scripted, so the retry home's
    host state is not in play: only `StockImages`' wait (`FETCH_RETRY_SECONDS`) stands between
    a second `warm` and a second request. A `_backing_off` that always answers False turns this red."""
    checks.note("")
    checks.note("STOCK IMAGES BACK-OFF — a failed pair is left alone for the wait, then asked again")

    catalog = _Catalog({"Unleashed": (24999, _NUMBER, 685007, _PHOTO)}, failure=pricehistory.Unreachable)
    with _stock_on_a_clock(catalog) as (clock, images):
        _warm(images, _PAIR)
        first = len(catalog.calls)
        checks.ok(first >= 1, "the first warm asks the catalogue", f"asked {first} times")

        clock.now += _INSIDE_WAIT
        _warm(images, _PAIR)
        _warm(images, _PAIR)
        checks.equal(len(catalog.calls), first, "inside the wait a second and a third warm make no request")

        clock.now += _AFTER_WAIT
        _warm(images, _PAIR)
        second = len(catalog.calls)
        checks.ok(second > first, "after the wait a warm asks again", f"asked {second} times in all, {first} before")

        _warm(images, _PAIR)
        checks.equal(len(catalog.calls), second, "and that second failure earns a wait of its own")


def check_stock_images_failed_refresh_keeps_the_good_index(checks: Checks) -> None:
    """A pair that resolved once and then ages past the ttl is refreshed in the background. If
    that refresh fails the last good index keeps answering: the photo does not flicker away,
    and the group is not pending again. Each failure type runs it."""
    checks.note("")
    checks.note("STOCK IMAGES BAD REFRESH — the last good photo keeps answering")

    for failure in (pricehistory.Unreachable, pricehistory.Offline):
        label = failure.__name__
        catalog = _Catalog({"Unleashed": (24999, _NUMBER, 685007, _PHOTO)})
        with _stock_on_a_clock(catalog) as (clock, images):
            _warm(images, _PAIR)
            checks.equal(images.url_for(*_PAIR, _NUMBER), _PHOTO, f"{label}: with the catalogue up the photo lands")

            clock.now += stockimages.TCGCSV_TTL_SECONDS + 1.0
            catalog.failure = failure
            asked = len(catalog.calls)
            _warm(images, _PAIR)
            checks.ok(len(catalog.calls) > asked, f"{label}: the expired pair is refreshed, and the refresh fails")
            checks.equal(
                images.url_for(*_PAIR, _NUMBER), _PHOTO,
                f"{label}: a failed refresh keeps serving the last good photo",
            )
            checks.ok(
                not images.group_pending(*_PAIR),
                f"{label}: and the group does not go back to pending",
            )


def check_stock_images_warm_until_known_skips_a_backing_off_pair(checks: Checks) -> None:
    """`_warm_until_known` is the walk a SOLD order line's unknown set starts, one background
    thread over every candidate split of its name. It passes over a pair that is backing off
    and goes on to the next, and a pair with no cache entry after a failed fetch is not a
    `KeyError`."""
    checks.note("")
    checks.note("STOCK IMAGES WARM UNTIL KNOWN — passes over a backing-off pair, never raises on a cold failure")

    catalog = _Catalog(
        {
            "Unleashed": (24999, _NUMBER, 685007, _PHOTO),
            "Origins": (24000, "001/100", 111, _OTHER_PHOTO),
        },
        failure=pricehistory.Unreachable,
    )
    with _stock_on_a_clock(catalog) as (clock, images):
        _warm(images, _PAIR)
        catalog.failure = None
        clock.now += _INSIDE_WAIT
        images._warm_until_known("riftbound", ["Unleashed", "Origins"])
        checks.ok(
            images.group_pending("riftbound", "Unleashed"),
            "the backing-off pair is passed over: not fetched, still pending",
        )
        checks.equal(
            images.url_for("riftbound", "Origins", "001/100"), _OTHER_PHOTO,
            "and the next candidate is still fetched",
        )

    # A fresh instance with nothing cached: the failure comes before any set is known, so the
    # pair ends with no cache entry at all.
    cold = _Catalog({"Unleashed": (24999, _NUMBER, 685007, _PHOTO)}, failure=pricehistory.Unreachable)
    with _stock_on_a_clock(cold) as (_, images):
        try:
            images._warm_until_known("riftbound", ["Unleashed"])
            raised = None
        except Exception as exc:  # noqa: BLE001 - the exception IS what this asserts
            raised = exc
        checks.ok(raised is None, "a cold pair whose fetch fails does not raise", f"raised {raised!r}")
        checks.ok(images.group_pending("riftbound", "Unleashed"), "and it is still pending, not a stored miss")


def check_stock_images_waits_fit_the_client_window(checks: Checks) -> None:
    """The client re-asks a pending SKU for 1+2+4+8+8+8 = 31 s (`SKU_PHOTO_BACKOFF_MS` in the
    app's `server.ts`) and then answers final. A retry must land well inside that, or the last
    ask comes before it and the tile stays blank until the next page load. The `Market` wait
    is no longer than the pair's, so `Market` is willing again when the pair retries."""
    checks.note("")
    checks.note("STOCK IMAGES WAITS — a retry lands inside the client's 31 s of re-asks")

    checks.ok(
        stockimages.FETCH_RETRY_SECONDS <= 20.0,
        "FETCH_RETRY_SECONDS is 20s or less",
        f"is {stockimages.FETCH_RETRY_SECONDS:.0f}s",
    )
    checks.ok(
        stockimages.FETCH_RETRY_SECONDS >= pricehistory.OFFLINE_WAIT_SECONDS,
        "FETCH_RETRY_SECONDS is at least OFFLINE_WAIT_SECONDS",
        f"{stockimages.FETCH_RETRY_SECONDS:.0f}s against {pricehistory.OFFLINE_WAIT_SECONDS:.0f}s",
    )


def check_stock_images_blocked_pair_is_retried_not_final(checks: Checks) -> None:
    """A real HTTP 403 from tcgcsv, through `Market`'s default fetcher (the real `fetch_json`,
    `urlopen` patched), while a Riftbound pair warms. `_fetch_tcgcsv` reads `Blocked` as no
    answer, as it reads `Unreachable` ("no answer at all"), and `_warm_one` never caches it.
    So the pair stays pending and is not stored as a final "no photo". A warm inside
    `FETCH_RETRY_SECONDS` makes no request; once tcgcsv answers again the photo lands.
    The decision and the stock-images spec are silent on 403, so this follows the code's docstrings."""
    checks.note("")
    checks.note("STOCK IMAGES BLOCKED — a 403 is no answer: retried after the wait, never a final 'no photo'")

    catalog = _Catalog({"Unleashed": (24999, _NUMBER, 685007, _PHOTO)})
    refused = [True]
    asked: List[str] = []

    def urlopen(request, timeout=None):
        url = request.full_url
        asked.append(url)
        if refused[0]:
            raise urllib.error.HTTPError(url, 403, "Forbidden", {}, io.BytesIO(b""))
        return io.BytesIO(json.dumps(catalog(url)).encode("utf-8"))

    clock = _FakeTime()
    real_time = stockimages.time
    stockimages.time = clock
    try:
        images = stockimages.StockImages(
            market=pricehistory.Market(cache_dir=None, courtesy_delay=0.0, now=clock.time)
        )
        with mock.patch.object(urllib.request, "urlopen", urlopen), \
                mock.patch.object(pricehistory, "_sleep", lambda _seconds: None), \
                contextlib.redirect_stderr(io.StringIO()):
            _warm(images, _PAIR)
            checks.equal(
                images.url_for(*_PAIR, _NUMBER), None,
                "blocked: with tcgcsv answering 403, url_for answers None",
            )
            checks.ok(
                images.group_pending(*_PAIR),
                "blocked: and the pair is still pending, never a final 'no photo'",
            )
            first = len(asked)
            checks.ok(first >= 1, "blocked: the first warm asks tcgcsv", f"asked {first} times")

            clock.now += _INSIDE_WAIT
            _warm(images, _PAIR)
            checks.equal(len(asked), first, "blocked: inside the wait a second warm makes no request")

            refused[0] = False
            clock.now += _AFTER_WAIT
            _warm(images, _PAIR)
            for _ in range(100):
                if not images.group_pending(*_PAIR):
                    break
                time.sleep(0.05)
            checks.equal(
                images.url_for(*_PAIR, _NUMBER), _PHOTO,
                "blocked: once the wait has passed and tcgcsv answers, the photo lands",
            )
    finally:
        stockimages.time = real_time


# STOCK MIX, `GET /stock/mix` (docs/specs/sales-screen.md, Mix, checks 1 to 7). One home, `pipeline/stockmix.py`.
# BUILDER CONTRACT, wire names read here: top level `asOf`, `cards`; per card `game set rarity finish state box
# capturedWeek soldWeek sku price soldRecent`; `state` is `Sold`, `On hand`, or a label that says the card is not matched; `price` is the
# SKU's market reading (number or numeric string, null if none); `soldRecent` is 1 under 14 days after `state_at`.
# Each check goes red on a server with no such route, by a failed status assertion first.

MIX_ROUTE = "/stock/mix"
MIX_CARD_KEYS = {
    "game", "set", "rarity", "finish", "state", "box", "capturedWeek", "soldWeek", "sku", "price", "soldRecent",
}


def _mix_sku(set_name="Origins", rarity="Rare") -> SkuRow:
    return SkuRow(
        product_line="Riftbound League of Legends Trading Card Game", set_name=set_name,
        product_name="Ahri", number="001", rarity=rarity, condition="Near Mint", grade=None,
        printing=None, first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
    )


def _mix_iso(delta: timedelta) -> str:
    return (datetime.now(timezone.utc) - delta).isoformat()


def _mix_fixture() -> None:
    """Five cards that count (listed on hand, two sold at 13 and 14 days, two unlisted) and two
    that never do (retired, moved). An order for S1 at a price far from its reading sits beside
    them, so a server that sums orders into the wire shows it."""
    with Store().write() as snapshot:
        inv = snapshot.inventory
        inv.ensure_box(1, name="Alpha")
        snapshot.skus.entries["S1"] = _mix_sku()
        snapshot.readings.entries["S1"] = Reading(market="2.50", at=1_700_000_000, source="t7", kind="run")

        def put(seed, **fields):
            card, _ = inv.allocate_capture(1, cid=fake_cid(f"mix-{seed}"))
            card.game = "riftbound"
            card.captured_at = "2026-09-16T12:00:00+00:00"
            for name, value in fields.items():
                setattr(card, name, value)
            return card

        put("hand", sku="S1", state=master.IDENTIFIED)
        put("sold13", sku="S1", state=master.SOLD, state_at=_mix_iso(timedelta(days=13)))
        put("sold14", sku="S1", state=master.SOLD, state_at=_mix_iso(timedelta(days=14)))
        put("claim", sku=None, state=master.CAPTURED, rarity_claim=["Rare", "Epic"], set_hint="Origins")
        put("noclaim", sku=None, state=master.CAPTURED, rarity_claim=[], metadata_finish=None)
        put("retired", sku="S1", state=master.RETIRED)
        put("moved", sku="S1", state=master.MOVED)
        snapshot.ledger.ingest([
            order_store.OrderRecord(
                source="TCGplayer", number="O-1", placed_at=_mix_iso(timedelta(days=2)),
                lines=[order_store.OrderLine(sku="S1", quantity=1, unit_price="9.99")],
            )
        ])


def _mix_get():
    """`(status, payload or None)` for one read of the route over a real in-process server."""
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    thread = _spawn_server(httpd)
    try:
        status, body, _ = request(
            httpd.server_address[1], "GET", MIX_ROUTE, origin=capture_server.DEFAULT_ALLOWED_ORIGINS[0]
        )
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
    try:
        return status, json.loads(body)
    except (ValueError, TypeError):
        return status, None


def _mix_payload(checks: Checks):
    """The wire payload over the fixture, or `None` after a failed status or shape check."""
    with isolated_home():
        _mix_fixture()
        status, payload = _mix_get()
    if not checks.equal(status, 200, f"GET {MIX_ROUTE} answers 200"):
        return None
    if not checks.ok(isinstance(payload, dict) and isinstance(payload.get("cards"), list), "payload is {asOf, cards: [...]}"):
        return None
    return payload


def check_mix_leaves_out_retired_and_moved(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 1 — retired and moved cards are not on the wire")
    payload = _mix_payload(checks)
    if payload is None:
        return
    cards = payload["cards"]
    checks.equal(len(cards), 5, "five of seven cards count: retired and moved are left out")
    states = [card["state"] for card in cards]
    checks.equal(
        [states.count("On hand"), states.count("Sold"), len(states) - states.count("On hand") - states.count("Sold")],
        [1, 2, 2],
        "states: one on hand, two sold, two with no SKU",
    )


def check_mix_wire_has_no_revenue_and_price_is_the_reading(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 2 — no revenue on the wire, a sold card's price is its market reading")
    payload = _mix_payload(checks)
    if payload is None:
        return
    checks.ok("revenue" not in payload, "no top-level revenue key")
    checks.ok(all("revenue" not in card for card in payload["cards"]), "no per-card revenue key")
    sold = [card for card in payload["cards"] if card.get("state") == "Sold"]
    checks.equal(len(sold), 2, "two sold cards")
    checks.ok(
        bool(sold) and all(card["price"] is not None and abs(float(card["price"]) - 2.5) < 1e-9 for card in sold),
        "a sold card's price is the 2.50 reading, never the 9.99 an order paid",
    )


def check_mix_unlisted_card_reads_its_claim(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 3 — an unlisted card counts by its claimed rarity")
    payload = _mix_payload(checks)
    if payload is None:
        return
    unlisted = [card for card in payload["cards"] if card["sku"] is None]
    checks.equal(
        sorted(card["rarity"] for card in unlisted), ["No claim", "Rare or Epic"],
        "claim joined with ' or ', an empty claim is 'No claim'",
    )
    claimed = [card for card in unlisted if card["rarity"] == "Rare or Epic"]
    checks.ok(bool(claimed) and claimed[0]["set"] == "Origins", "its set is the set hint")
    blank = [card for card in unlisted if card["rarity"] == "No claim"]
    checks.ok(bool(blank) and blank[0]["finish"] == "Unknown", "no metadata_finish reads 'Unknown'")


def check_mix_state_labels(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 4 — a card with no SKU reads as not matched, sold is 'Sold', the rest 'On hand'")
    payload = _mix_payload(checks)
    if payload is None:
        return
    cards = payload["cards"]
    unsold = [card for card in cards if card["state"] != "Sold"]
    checks.equal(sum(card["state"] == "Sold" for card in cards), 2, "state sold reads Sold")
    unmatched = [card["state"] for card in unsold if card["sku"] is None]
    checks.ok(
        bool(unmatched) and len(set(unmatched)) == 1 and unmatched[0] != "On hand",
        "the cards with no SKU share one label of their own",
    )
    checks.ok(
        all("match" in state.lower() and "listed" not in state.lower() for state in unmatched),
        f"a card with no SKU says it is not matched, and nothing about listing: {unmatched}",
    )
    checks.ok(
        any(card["state"] == "On hand" and card["sku"] == "S1" for card in cards),
        "an unsold card with a SKU is On hand",
    )


def check_mix_sold_recent_edge(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 5 — soldRecent is 1 at 13 days and 0 at 14 days")
    payload = _mix_payload(checks)
    if payload is None:
        return
    cards = payload["cards"]
    checks.equal(
        sorted(card["soldRecent"] for card in cards if card["state"] == "Sold"), [0, 1],
        "13 days is recent, 14 is not",
    )
    checks.ok(all(card["soldRecent"] == 0 for card in cards if card["state"] != "Sold"), "a card that did not sell is never recent")


def check_mix_week_is_the_central_week(checks: Checks) -> None:
    """A week starts on the US Central Monday: the Mix lens puts a Sunday-evening sale where the
    Sales chart puts it."""
    checks.note("")
    checks.note("STOCK MIX 8 — capturedWeek and soldWeek are US Central weeks")
    # box name -> (stamp in UTC, the Monday of its US Central week)
    stamps = {
        "Sunday 7:30 PM, winter": ("2026-12-21T01:30:00+00:00", "2026-12-14"),
        "Monday 12:01 AM, winter": ("2026-12-21T06:01:00+00:00", "2026-12-21"),
        "Sunday 8:00 PM, summer": ("2026-06-22T01:00:00+00:00", "2026-06-15"),
        "Monday 12:01 AM, summer": ("2026-06-22T05:01:00+00:00", "2026-06-22"),
    }
    with isolated_home():
        with Store().write() as snapshot:
            inv = snapshot.inventory
            snapshot.skus.entries["S1"] = _mix_sku()
            for box, (name, (stamp, _week)) in enumerate(stamps.items(), start=1):
                inv.ensure_box(box, name=name)
                card, _ = inv.allocate_capture(box, cid=fake_cid(f"mix-week-{box}"))
                card.game, card.sku, card.state = "riftbound", "S1", master.SOLD
                card.captured_at = card.state_at = stamp
        status, payload = _mix_get()
    if not checks.equal(status, 200, f"GET {MIX_ROUTE} answers 200") or not isinstance(payload, dict):
        return
    cards = {card.get("box"): card for card in payload.get("cards", [])}
    for name, (_stamp, week) in stamps.items():
        card = cards.get(name, {})
        checks.equal(card.get("soldWeek"), week, f"a card sold {name} is in the week of {week}")
        checks.equal(card.get("capturedWeek"), week, f"a card captured {name} is in the week of {week}")


def check_mix_wire_allowlist(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 7 — no photograph or buyer field, only the allowed keys")
    payload = _mix_payload(checks)
    if payload is None:
        return
    checks.equal(set(payload), {"asOf", "cards"}, "top level is asOf and cards")
    extra = {key for card in payload["cards"] for key in set(card) - MIX_CARD_KEYS}
    checks.ok(not extra, "every card key is on the allowlist", f"extra: {sorted(extra)}")
    checks.ok(all(set(card) == MIX_CARD_KEYS for card in payload["cards"]), "every card carries all eleven keys")


def check_budget_row(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 6 — the read budget has a row, and its sql is constant at S and 2S")
    from harness.tests.t7 import read_budget

    checks.ok(MIX_ROUTE in read_budget.get_routes(), "do_GET serves '/stock/mix', so its budget row is measured")
    row = read_budget.BUDGET.get(MIX_ROUTE)
    checks.ok(row is not None, "BUDGET has a '/stock/mix' row")
    checks.ok(MIX_ROUTE in read_budget.ROUTE_URLS, "ROUTE_URLS names '/stock/mix'")
    if row is not None:
        checks.equal(row.get("status"), 200, "the row's fixture hits the 200 path")
        checks.equal(row.get("store_read"), 1, "one store read")
    checks.ok((MIX_ROUTE, "sql") not in read_budget.KNOWN_OVER, "sql is equal at S and 2S: no KNOWN_OVER entry")


def check_mix_listed_card_with_no_rarity_reads_unread(checks: Checks) -> None:
    checks.note("")
    checks.note("STOCK MIX 3b — a listed card whose SKU has no rarity or set reads Unread / No set yet, never its claim")
    with isolated_home():
        with Store().write() as snapshot:
            inv = snapshot.inventory
            inv.ensure_box(1, name="Alpha")
            snapshot.skus.entries["S9"] = _mix_sku(set_name="", rarity="")
            card, _ = inv.allocate_capture(1, cid=fake_cid("mix-unread"))
            card.game, card.sku, card.state = "riftbound", "S9", master.IDENTIFIED
            card.rarity_claim, card.set_hint = ["Epic"], "Origins"
        status, payload = _mix_get()
    if not checks.equal(status, 200, f"GET {MIX_ROUTE} answers 200") or not isinstance(payload, dict):
        return
    cards = payload.get("cards", [])
    checks.equal([c.get("rarity") for c in cards], ["Unread"], "a listed card with no SKU rarity reads Unread, not its claim")
    checks.equal([c.get("set") for c in cards], ["No set yet"], "a listed card with no SKU set reads No set yet, not its hint")


# Two products on one number, and three SKUs holding it: each printing, and one the `skus` table
# does not hold, so no product name is known for it.
_SHARED_NUMBER_PRODUCTS = tuple(
    {"productId": product_id, "name": name, "imageUrl": f"https://tcgplayer-cdn.tcgplayer.com/product/{product_id}.jpg",
     "extendedData": [{"name": "Number", "value": "SP4/006"}]}
    for product_id, name in ((800001, "Ahri Twin"), (800002, "Ahri Twin (Alternate Art)"))
)
_SHARED_NUMBER_PICTURES = {
    "9300001": _SHARED_NUMBER_PRODUCTS[0]["imageUrl"],
    "9300002": _SHARED_NUMBER_PRODUCTS[1]["imageUrl"],
    "9300003": None,
}


def _put_shared_number(snapshot, seed: str, *, reclaimed: bool = False) -> None:
    names = {"9300001": _SHARED_NUMBER_PRODUCTS[0]["name"], "9300002": _SHARED_NUMBER_PRODUCTS[1]["name"]}
    for sku in _SHARED_NUMBER_PICTURES:
        card, _ = snapshot.inventory.allocate_capture(1, cid=fake_cid(f"{seed}-shared-{sku}"))
        card.sku, card.name, card.number, card.printed_total = sku, "Ahri Twin", "SP4/006", "166"
        card.set_name, card.game, card.state = "Vendetta", "riftbound", master.IDENTIFIED
        if reclaimed:
            card.photo_reclaimed_at = "2026-09-01T21:00:00+00:00"
        if sku in names:
            snapshot.skus.entries[sku] = SkuRow(
                product_line="Riftbound League of Legends Trading Card Game",
                set_name="Vendetta", product_name=names[sku], number="SP4/006",
                rarity="Rare", condition="Near Mint", grade=None, printing=None,
                first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
            )


def check_search_group_stock_image(checks: Checks) -> None:
    """`GET /search` groups carry `image_url` off the one resolver, so `#/inventory` can draw a
    stock photo where a sold card's own photograph was reclaimed (D89, D301). Same posture as
    `#/pricing`'s worklist rows: the resolver is handed in, a join miss is `None`, and nothing
    here opens a socket.

    BUILDER CONTRACT, read here: `do_search(query, images=None)`, the keyword `do_skus_photos`
    and `do_pipeline_sets` already take; the HTTP dispatch passes `pipeline_routes.STOCK_IMAGES`.
    """
    checks.note("")
    checks.note("SEARCH STOCK IMAGE — every /search group carries image_url, None on a miss")

    calls: list = []

    def fetcher(url: str):
        calls.append(url)
        if url.endswith("/categories"):
            return {"results": [
                {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
            ]}
        if url.endswith("/89/groups"):
            return {"results": [{"name": "Vendetta", "groupId": 24698}]}
        if url.endswith("/89/24698/products"):
            return {"results": [{
                "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                "extendedData": [{"name": "Number", "value": "SP3/006"}],
            }, *_SHARED_NUMBER_PRODUCTS]}
        raise AssertionError(f"unexpected fetch: {url}")

    images = stockimages.StockImages(market=pricehistory.Market(cache_dir=None, fetcher=fetcher))
    for thread in images.warm([("riftbound", "Vendetta")]):
        thread.join(timeout=5)
    warmed_calls = len(calls)

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="search-image box")
            # Both the card's own fields and the SKU table agree, so the answer does not
            # depend on which of the two the code joins through.
            for sku, number, seed in (("9100001", "SP3/006", "hit"), ("9100002", "ZZ9/999", "miss")):
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"search-image-{seed}"))
                card.sku = sku
                card.name = f"Ahri {seed}"
                card.number = number
                card.printed_total = "166"
                card.set_name = "Vendetta"
                card.game = "riftbound"
                card.state = master.IDENTIFIED
                # Only a reclaimed copy draws the stock photo (D89), so only it asks the resolver.
                card.photo_reclaimed_at = "2026-09-01T21:00:00+00:00"
                snapshot.skus.entries[sku] = SkuRow(
                    product_line="Riftbound League of Legends Trading Card Game",
                    set_name="Vendetta", product_name=f"Ahri {seed}", number=number,
                    rarity="Rare", condition="Near Mint", grade=None, printing=None,
                    first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
                )
            _put_shared_number(snapshot, "search", reclaimed=True)

        bare = answers(checks, lambda: capture_server.do_search("ahri"), "no resolver, search answers")
        threaded = answers(
            checks,
            lambda: capture_server.do_search("ahri", images=images),
            "a resolver handed in, search answers",
        )

    absent = "<no image_url key>"
    if bare is not None:
        checks.equal(
            {g["sku"]: g.get("image_url", absent) for g in bare["groups"]},
            {"9100001": None, "9100002": None, **{sku: None for sku in _SHARED_NUMBER_PICTURES}},
            "no resolver handed in: every group carries image_url None, no socket",
        )
    if threaded is not None:
        checks.equal(
            {g["sku"]: g.get("image_url", absent) for g in threaded["groups"]},
            {
                "9100001": "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                "9100002": None,
                **_SHARED_NUMBER_PICTURES,
            },
            "a resolver handed in: a hit carries its URL, a join miss None, and a number two products "
            "share draws the SKU's own product, or None with no name known",
        )
        checks.equal(
            len(calls), warmed_calls,
            "and the search opened no socket of its own: the fetcher saw no new request",
        )


def check_search_group_stock_image_guards(checks: Checks) -> None:
    """The three ways a `/search` group's `image_url` must NOT resolve, or must not raise.

    (a) A `set_hint` is a claim on a stack, not a catalogue set: a card with a hint naming a real
        set and no `set_name` gets `None`, never that hinted set's card (D301, never a guess).
    (b) Only a group holding a reclaimed copy shows the stock photo (D89), so any other group
        answers `None` and asks the resolver nothing.
    (c) A card number stored as an int resolves, or misses, without raising.
    """
    checks.note("")
    checks.note("SEARCH STOCK IMAGE GUARDS — hint is not a set, no reclaimed copy asks nothing, int number")

    def fetcher(url: str):
        if url.endswith("/categories"):
            return {"results": [
                {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
            ]}
        if url.endswith("/89/groups"):
            return {"results": [{"name": "Vendetta", "groupId": 24698}]}
        if url.endswith("/89/24698/products"):
            return {"results": [{
                "imageUrl": "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg",
                "extendedData": [{"name": "Number", "value": "SP3/006"}],
            }]}
        raise AssertionError(f"unexpected fetch: {url}")

    asked: list = []

    class Spy(stockimages.StockImages):
        def url_for(self, game, set_name, number):
            asked.append((game, set_name, number))
            return super().url_for(game, set_name, number)

    images = Spy(market=pricehistory.Market(cache_dir=None, fetcher=fetcher))
    for thread in images.warm([("riftbound", "Vendetta")]):
        thread.join(timeout=5)
    absent = "<no image_url key>"

    def put(inventory, sku, name, number, seed, *, set_name, set_hint=None, reclaimed):
        card, _ = inventory.allocate_capture(1, cid=fake_cid(f"guard-{seed}"))
        card.sku, card.name, card.number, card.printed_total = sku, name, number, "166"
        card.set_name, card.game, card.state = set_name, "riftbound", master.IDENTIFIED
        if set_hint is not None:
            card.set_hint = set_hint
        if reclaimed:
            card.photo_reclaimed_at = "2026-09-01T21:00:00+00:00"
        return card

    with isolated_home():
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1, name="guard box")
            # (a) reclaimed, number in the warmed set, hint names that set, set_name blank.
            put(snapshot.inventory, "9200001", "Guard hint", "SP3/006", "hint", set_name=None, set_hint="Vendetta", reclaimed=True)
            # (b) the same card WITH a real set_name, but its photograph is still on disk.
            put(snapshot.inventory, "9200002", "Guard kept", "SP3/006", "kept", set_name="Vendetta", reclaimed=False)
        answer = answers(checks, lambda: capture_server.do_search("guard", images=images), "search answers")

    if answer is not None:
        by_sku = {g["sku"]: g.get("image_url", absent) for g in answer["groups"]}
        checks.equal(
            by_sku.get("9200001", absent), None,
            "(a) a set_hint naming a real set, with no set_name, answers None, never the hinted set's card",
        )
        checks.equal(
            by_sku.get("9200002", absent), None,
            "(b) a group with no reclaimed copy answers None, though its set and number resolve",
        )
        checks.equal(
            [call for call in asked if call[2] == "SP3/006" and call[1] == "Vendetta"], [],
            "(b) and the resolver was asked nothing about a card with no reclaimed copy "
            f"(asked: {asked!r})",
        )

    # (c) a legacy int `number`: no raise, and the answer is a URL string or None.
    with isolated_home():
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1, name="int box")
            put(snapshot.inventory, "9200003", "Guard int", 6, "int", set_name="Vendetta", reclaimed=True)
        got = answers(checks, lambda: capture_server.do_search("guard", images=images), "(c) an int card number: search answers")
    if got is not None:
        value = {g["sku"]: g.get("image_url", absent) for g in got["groups"]}.get("9200003", absent)
        checks.ok(value is None or isinstance(value, str), f"(c) and its image_url is a string or None (got {value!r})")


def check_inventory_copies_stock_image(checks: Checks) -> None:
    """`POST /inventory/copies` carries `image_url` on each card (D301), for the Orders walk's
    strip of thumbnails (`OrdersWalkPane.tsx:WalkStrip`): a hit is the resolver's hotlinked
    URL, a join miss is `None`, and a call with no resolver is `None` with no socket opened.

    THE RESOLVER IS THE ONE `StockImages`, handed in as `images=` exactly as
    `do_pipeline_sets` and `do_skus_photos` take it (`server/pipeline_routes.py:STOCK_IMAGES`
    at the HTTP dispatch). Its tcgcsv fetcher is stubbed and the cache is warmed and joined,
    so the answer is deterministic. A fetcher that raises on any other URL is the proof that
    no socket is reached: the bare call never constructs one, and a miss reads the cache only.
    """
    checks.note("")
    checks.note("INVENTORY COPIES — image_url on each card, hit, miss and bare (D301)")

    URL = "https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg"

    def fetcher(url: str):
        if url.endswith("/categories"):
            return {"results": [
                {"name": "Riftbound League of Legends Trading Card Game", "categoryId": 89},
            ]}
        if url.endswith("/89/groups"):
            return {"results": [{"name": "Vendetta", "groupId": 24698}]}
        if url.endswith("/89/24698/products"):
            return {"results": [{
                "imageUrl": URL,
                "extendedData": [{"name": "Number", "value": "SP3/006"}],
            }, *_SHARED_NUMBER_PRODUCTS]}
        raise AssertionError(f"unexpected fetch: {url}")

    images = stockimages.StockImages(market=pricehistory.Market(cache_dir=None, fetcher=fetcher))
    for thread in images.warm([("riftbound", "Vendetta")]):
        thread.join(timeout=5)

    with isolated_home():
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            inventory.ensure_box(1, name="walk thumbs box")
            for tag, sku, name, number in (
                ("hit", "8925700", "Ahri, Inquisitive", "SP3/006"),
                ("miss", "8925701", "Not In The Catalog", "SP3/999"),
            ):
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"copies-stock-{tag}"))
                card.sku = sku
                card.name = name
                card.number = number
                card.printed_total = "166"
                card.set_name = "Vendetta"
                card.game = "riftbound"
                card.state = master.IDENTIFIED

            _put_shared_number(snapshot, "copies")

        wanted = {"skus": ["8925700", "8925701", *_SHARED_NUMBER_PICTURES]}
        threaded = answers(
            checks,
            lambda: capture_server.do_inventory_copies(wanted, images=images),
            "a resolver handed in, the route answers",
        )
        bare = answers(
            checks,
            lambda: capture_server.do_inventory_copies(wanted),
            "no resolver handed in, the route still answers",
        )

    if threaded is not None:
        by_sku = {card["sku"]: card for card in threaded["cards"].values()}
        checks.equal(
            by_sku["8925700"].get("image_url", "<absent>"),
            URL,
            "a card the resolver knows carries its hotlinked URL on `image_url`",
        )
        checks.equal(
            by_sku["8925701"].get("image_url", "<absent>"),
            None,
            "a JOIN MISS is None, never a guess and never an absent key",
        )
        checks.equal(
            {sku: by_sku.get(sku, {}).get("image_url", "<absent>") for sku in _SHARED_NUMBER_PICTURES},
            _SHARED_NUMBER_PICTURES,
            "a number two products share draws the SKU's own product, or None with no name known",
        )
    if bare is not None:
        checks.equal(
            sorted(card.get("image_url", "<absent>") for card in bare["cards"].values() if card["sku"] == "8925700"),
            [None],
            "no resolver handed in, `image_url` is None on every card and no socket is opened",
        )


CHECKS = (
    check_pipeline_sets,
    check_pipeline_sets_collected,
    check_pipeline_sets_collected_buried,
    check_pipeline_sets_buried_set_from_sku_table,
    check_stock_images,
    check_inventory_copies_stock_image,
    check_sales_stock_photo_fallback,
    check_stock_images_pokemon_warm_refusal,
    check_skus_photos_pending,
    check_stock_images_retry_after_failed_fetch,
    check_start_survives_an_unreadable_store,
    check_stock_images_stale_groups_list_is_a_failure,
    check_stock_images_failed_pair_is_not_refetched_inside_the_wait,
    check_stock_images_failed_refresh_keeps_the_good_index,
    check_stock_images_warm_until_known_skips_a_backing_off_pair,
    check_stock_images_waits_fit_the_client_window,
    check_stock_images_blocked_pair_is_retried_not_final,
    check_search_group_stock_image,
    check_search_group_stock_image_guards,
    check_mix_leaves_out_retired_and_moved,
    check_mix_wire_has_no_revenue_and_price_is_the_reading,
    check_mix_unlisted_card_reads_its_claim,
    check_mix_listed_card_with_no_rarity_reads_unread,
    check_mix_state_labels,
    check_mix_sold_recent_edge,
    check_mix_week_is_the_central_week,
    check_mix_wire_allowlist,
    check_budget_row,
)
