"""T7 group: markdown, the send guard and its review rounds, the pricing route.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import contextlib
import csv
import errno
import json
import http.client
import http.server
import inspect
import os
import shutil
import sqlite3
import re
import subprocess
import tempfile
import textwrap
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import envfile

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from http import HTTPStatus
from pathlib import Path
from types import SimpleNamespace
from typing import Dict, List, Optional, Tuple
from unittest import mock
from harness.tests import Checks
from cli import cmd_reprice, resolve, runs
from pipeline import corpus, reprice, sendguard, tcgcsv
from server import capture_server, pipeline_routes, send_routes, tcg_export, tcg_import, tcg_session
from store import clock, db, files, master, sendclaims
from store import orders as order_store
from store.session import Store
from harness.tests.t7.orders import order_portal, portal_window
from harness.tests.t7.read_budget import _Meter
from harness.tests.t7.common import (
    cid_at,
    ARTICUNO_SKU,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    FIXTURE_EXPORT,
    QuietHandler,
    REPO_ROOT,
    RIFTBOUND_EXPORT,
    SEAM_SKUS,
    _live_export_bytes,
    _seed_sku_table,
    _spawn_server,
    answers,
    attempt,
    capture_payload,
    command,
    error_code,
    isolated_home,
    quiet,
    request,
    scripted_wire,
    seam_run,
    write_export,
)


def check_markdown(checks: Checks) -> None:
    """The live listings that are not selling, marked down and pushed back (D100).

    THE ONE INVARIANT THAT CARRIES MONEY IS ASSERTED FOUR TIMES, in four different ways,
    because the defect it prevents has already happened once on the owner's real store.
    `Add to Quantity` is a DELTA against the quantity TCGplayer already holds — measured:
    72,701 real export rows carry "0", including all 649 on which TCGplayer simultaneously
    reported live copies — and one import file uploaded twice left nine SKUs at exactly
    `2 x pushed - sold`. So: the worklist carries 0, the upload carries 0, a worklist handed
    back carrying 4 still produces an upload carrying 0, and the whole file refuses rather
    than write a row that does not.

    THE UPLOAD IS BUILT FROM THE MANIFEST'S BYTES AND NOT FROM THE FILE THE OPERATOR HANDS
    BACK, which is the structural half of the same argument: only `TCGplayer Id` and
    `TCG Marketplace Price` are read out of the worklist, so a spreadsheet's reformatting —
    a stripped leading zero in `Number`, a trailing zero gone from a price, a re-rendered
    empty cell — cannot reach TCGplayer through this path. The case below mangles all three
    and asserts the output is byte-identical to the unmangled one.

    AND A PRICE IS COMPARED AS `Decimal`, NEVER AS TEXT. A live export writes four decimal
    places ("0.6600") where this pipeline writes two ("0.66"); those are equal as money and
    different as bytes, and a string comparison would read every untouched row as an edit and
    mark down the whole store on a rounding artefact.

    THE AGE TERM IS A PROXY AND THE REPORT SAYS SO. The store cannot measure how long a
    listing has been live — `Listing` has no first-listed stamp, and `live_as_of` is absent
    from all 443 stored payloads on the owner's store — so what is measured is the oldest
    capture of any card that ever carried the SKU. The sentence is asserted here because it
    is the one thing in the report that is not what it looks like.
    """
    checks.note("")
    checks.note("MARKDOWN — the live listings that are not selling")

    # THE REVERSE-HOLO COPY IS HERE TO BE PRICED AT THE FLOOR. Without a card carrying it the
    # SKU would be refused as `not_this_store` before the floor was ever consulted, and the
    # case below would pass for the wrong reason.
    cards = [
        (3, 1, "Dunsparce", "120", "normal"),
        (3, 2, "Dunsparce", "120", "normal"),
        (3, 3, "Articuno", "161", None),
        (3, 4, "Dunsparce", "120", "reverse_holo"),
    ]

    def live_export(path, *, live, asking, sold_out=()):
        """A My Pricing export: the seam rows, live, with an asking price on each.

        `TCG Marketplace Price` is BLANK on every row of the Filtered Export fixture, and
        populated on 441 of 441 live rows of the owner's real My Pricing download. That
        difference is the whole reason `reprice.BASIS_ASKING` is local to that module rather
        than added to `pricing.BASES`: a basis reading this column would leave the price
        untouched on an ordinary listing run with nothing anywhere raising.
        """
        source = tcgcsv.read_export(FIXTURE_EXPORT)
        by_sku = source.by_sku()
        rows = []
        for sku in SEAM_SKUS:
            row = dict(by_sku[sku])
            row[tcgcsv.LIVE_QUANTITY_COLUMN] = "0" if sku in sold_out else str(live.get(sku, 1))
            # FOUR DECIMAL PLACES, THE WAY THE REAL EXPORT WRITES THEM. Two decimals here
            # would let a string comparison pass every case below.
            row[tcgcsv.PRICE_COLUMN] = f"{Decimal(asking[sku]):.4f}"
            rows.append(row)
        tcgcsv.write_csv(path, source.header, rows)
        return Path(path)

    def rows_of(path):
        return list(tcgcsv.read_export(path).rows)

    with synced_home() as home:
        run_dir, _ = seam_run(checks, cards)
        book = corpus.Corpus.read()
        book.sub_threshold = "floor"
        book.write()
        command(checks, "emit", str(run_dir.directory))

        # OWNED THIRTY DAYS, WRITTEN INTO THE STORE RATHER THAN WAITED FOR. The window's third
        # term reads `Card.captured_at` over every card that ever carried the SKU, and a
        # capture taken a moment ago is `too_young` for every window a person would ask for.
        old = "2026-08-01T00:00:00.000+00:00"
        with Store().write() as writable:
            for box, index, *_ in cards:
                writable.inventory.cards[master.position_key(box, index)].captured_at = old

        export = live_export(
            home / "live.csv",
            live={DUNSPARCE_SKU: 2, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            asking={DUNSPARCE_SKU: "2.00", DUNSPARCE_REVERSE_SKU: "0.40", ARTICUNO_SKU: "20.00"},
        )

        said = command(checks, "reprice", "list", str(export), "--days", "7", "--percent", "10")
        checks.ok("DRY RUN" in said, "IT PREVIEWS BY DEFAULT — nothing is written without --write")
        checks.ok(
            not (files.inventory_dir() / cmd_reprice.DIRNAME).exists(),
            "and the preview created no directory at all, not an empty one",
        )
        # THE SUBSTITUTION IS STILL NAMED — and the assertion moved from "the proxy paragraph
        # is present" to "the report says WHICH CLOCK IT USED", because printing the proxy
        # paragraph unconditionally became a lie of its own once `Listing.first_seen_live`
        # gave some rows a real listing age. D100's rule cuts both ways: a substitution nobody
        # is told about is a lie, and so is one claimed where it is not happening. This
        # fixture's store has no sightings, so every row falls back and the sentence is owed.
        checks.ok(
            "fall back to OWNERSHIP" in said and "never the age itself" in said,
            "THE PROXY IS NAMED ON THE REPORT'S OWN HEADER, for the rows that actually use "
            "it. The store cannot say how long these listings have been live, and a "
            "substitution the operator is not told about is a lie",
            said,
        )
        checks.ok(
            "dated by FIRST SIGHTING" not in said,
            "AND THE REPORT DOES NOT CLAIM A SIGHTING IT DOES NOT HAVE. No reconcile has run "
            "over this store, so no row has a listing age and none may be reported as having "
            "one — the same rule, pointed the other way",
            said,
        )
        checks.ok(
            f"[{reprice.AT_FLOOR}]" in said,
            f"the $0.40 listing is refused as `{reprice.AT_FLOOR}` rather than written as a "
            f"no-op row — there is nowhere down to go, and D9's floor is what says so",
        )

        command(checks, "reprice", "list", str(export), "--days", "7", "--percent", "10", "--write")
        made = sorted((files.inventory_dir() / cmd_reprice.DIRNAME).iterdir())
        checks.equal(len(made), 1, "--write made exactly one markdown directory")
        directory = made[0]
        worklist = rows_of(directory / cmd_reprice.WORKLIST)
        checks.equal(
            sorted(row[tcgcsv.SKU_COLUMN] for row in worklist),
            sorted([DUNSPARCE_SKU, ARTICUNO_SKU]),
            "the worklist holds the two listings above the floor and not the one at it",
        )
        checks.equal(
            sorted({row[tcgcsv.QUANTITY_COLUMN] for row in worklist}),
            ["0"],
            "EVERY WORKLIST ROW CARRIES `Add to Quantity` 0. The worklist is export-shaped and "
            "therefore uploadable by accident; this is what makes that harmless",
        )
        original = tcgcsv.read_export(export).by_sku()
        for row in worklist:
            try:
                tcgcsv.check_only_writable_changed(original[row[tcgcsv.SKU_COLUMN]], row)
                clean = True
            except tcgcsv.ReadOnlyColumn:
                clean = False
            checks.ok(
                clean,
                f"and {row[tcgcsv.SKU_COLUMN]}'s worklist row differs from the export in the "
                f"two writable columns and nowhere else",
            )

        # ---------------------------------------------------------------- reading it back
        said = command(checks, "reprice", "apply", str(directory / cmd_reprice.WORKLIST))
        checks.ok("DRY RUN" in said, "apply previews by default too")
        checks.ok(
            not (directory / cmd_reprice.IMPORT).exists(),
            "and wrote no import file — the last press before bytes leave for a marketplace",
        )

        command(checks, "reprice", "apply", str(directory / cmd_reprice.WORKLIST), "--write")
        upload = rows_of(directory / cmd_reprice.IMPORT)
        checks.equal(
            sorted({row[tcgcsv.QUANTITY_COLUMN] for row in upload}),
            ["0"],
            "EVERY UPLOADED ROW CARRIES `Add to Quantity` 0, so the file lowers prices and "
            "cannot add, remove or delete a copy — uploading it twice is a no-op the second "
            "time, which is not true of an import from `emit`",
        )
        checks.equal(
            {row[tcgcsv.SKU_COLUMN]: row[tcgcsv.PRICE_COLUMN] for row in upload},
            {DUNSPARCE_SKU: "1.80", ARTICUNO_SKU: "18.00"},
            "and the prices are the rule's, rounded then floored, off the ASKING price",
        )
        answered = corpus.Corpus.read().answers
        checks.equal(
            {sku: answered[sku].value for sku in (DUNSPARCE_SKU, ARTICUNO_SKU)},
            {DUNSPARCE_SKU: "1.80", ARTICUNO_SKU: "18.00"},
            "THE ANSWER GOES IN THE CORPUS, KEYED BY SKU (D86). Without it the next `emit` "
            "over another copy re-lists at the rule price and quietly undoes the markdown",
        )

        # ------------------------------------------------------------------- the ratchet
        said = command(checks, "reprice", "list", str(export), "--days", "7", "--percent", "10")
        checks.ok(
            f"[{reprice.PRICED_RECENTLY}]" in said,
            f"THE RATCHET. A SKU this store answered inside the window is refused as "
            f"`{reprice.PRICED_RECENTLY}` — `undercut:10` run daily compounds to -52% in a "
            f"week, with every single run justified because the card still has not sold",
        )
        said = command(
            checks, "reprice", "list", str(export), "--days", "7", "--percent", "10", "--again"
        )
        checks.ok(
            f"[{reprice.PRICED_RECENTLY}]" not in said,
            "and `--again` lifts it, which is the only way past it",
        )

        # --------------------------------------------------- what the operator hands back
        def hand_back(name, mutate):
            """Write an edited worklist into its own directory, beside the same manifest."""
            target = files.inventory_dir() / cmd_reprice.DIRNAME / name
            target.mkdir(parents=True, exist_ok=True)
            shutil.copy(directory / cmd_reprice.MANIFEST, target / cmd_reprice.MANIFEST)
            edited = [dict(row) for row in rows_of(directory / cmd_reprice.WORKLIST)]
            edited = mutate(edited)
            tcgcsv.write_csv(
                target / cmd_reprice.WORKLIST, tcgcsv.CANONICAL_HEADER, edited
            )
            return target

        def apply_edited(target):
            from cli import __main__ as entry

            with quiet() as said:
                code = entry.main(
                    ["reprice", "apply", str(target / cmd_reprice.WORKLIST), "--write"]
                )
            return code, said.getvalue()

        def raised(rows):
            rows[0][tcgcsv.PRICE_COLUMN] = "99.99"
            return rows

        code, said = apply_edited(hand_back("20200101-000001", raised))
        # THIS ASSERTION IS THE INVERSE OF THE ONE IT REPLACES (D107). It used to read "a
        # raised price refuses the whole file — this path only lowers". The owner asked for
        # raises, and what was retired is the REFUSAL, not the care: the rule still cannot
        # propose one (`plan` refuses `NOT_A_MARKDOWN`), so a price above `was` is one a person
        # typed, and the file says so on its face rather than passing quietly.
        written = (files.inventory_dir() / cmd_reprice.DIRNAME / "20200101-000001"
                   / cmd_reprice.IMPORT)
        checks.ok(
            code == 0 and written.exists(),
            "AN OPERATOR'S RAISE GOES THROUGH — the screen offers a price field and this is "
            "what makes it one the pipeline will honour in both directions",
        )
        checks.ok(
            "RAISED" in said or "raised" in said.lower(),
            "and the report SAYS SO. A row pointing up inside a thing called a markdown is the "
            "one an operator most needs told about",
        )
        # THE MONEY FIGURE DOES NOT NET, which is the part a careless implementation gets
        # wrong: `given_up` answers "what does pressing this cost me", and a raise offsetting a
        # markdown would report a file that cuts $40 and lifts $40 as free.
        sent = tcgcsv.read_export(written).rows
        checks.ok(
            any(row[tcgcsv.PRICE_COLUMN] == "99.99" for row in sent),
            "and the raised price is what reaches the upload, unrounded and unmodified",
        )
        checks.ok(
            all(row[tcgcsv.QUANTITY_COLUMN] == "0" for row in sent),
            "AND EVERY ROW STILL CARRIES `Add to Quantity` 0 — D100's invariant is about "
            "quantity and is untouched by which way the price moved",
        )

        def duplicated(rows):
            return rows + [dict(rows[0])]

        code, said = apply_edited(hand_back("20200101-000002", duplicated))
        checks.ok(
            code == 1 and f"[{reprice.DUPLICATE}]" in said,
            "A DUPLICATED SKU REFUSES THE WHOLE FILE (D7). Two rows with one `TCGplayer Id` "
            "in one import is undefined behaviour at TCGplayer, not a row to skip past",
        )

        def carrying_quantity(rows):
            for row in rows:
                row[tcgcsv.QUANTITY_COLUMN] = "4"
            return rows

        target = hand_back("20200101-000003", carrying_quantity)
        code, _ = apply_edited(target)
        checks.equal(
            sorted({row[tcgcsv.QUANTITY_COLUMN] for row in rows_of(target / cmd_reprice.IMPORT)}),
            ["0"],
            "A WORKLIST HANDED BACK CARRYING A QUANTITY STILL PRODUCES AN UPLOAD CARRYING 0. "
            "The quantity is not a variable on this path: the upload is built from the "
            "manifest's bytes, and the operator's file supplies only the SKU and the price",
        )

        def like_a_spreadsheet(rows):
            """What Excel does to a CSV it opens and saves."""
            for row in rows:
                row[tcgcsv.NUMBER_COLUMN] = row[tcgcsv.NUMBER_COLUMN].lstrip("0")
                row[tcgcsv.LOW_PRICE_COLUMN] = "0.01"
                row["Photo URL"] = "0"
            return rows

        target = hand_back("20200101-000004", like_a_spreadsheet)
        apply_edited(target)
        checks.equal(
            (target / cmd_reprice.IMPORT).read_bytes(),
            (directory / cmd_reprice.IMPORT).read_bytes(),
            "AND A MANGLED WORKLIST PRODUCES A BYTE-IDENTICAL UPLOAD. A spreadsheet strips a "
            "leading zero from `Number` and a trailing one from a price; none of it can reach "
            "TCGplayer, because the edited file is an instruction sheet and never a source of "
            "bytes",
        )

        def four_decimals(rows):
            """The export's own rendering of the price already in the file."""
            for row in rows:
                row[tcgcsv.PRICE_COLUMN] = f"{Decimal(row[tcgcsv.PRICE_COLUMN]):.4f}"
            return rows

        target = hand_back("20200101-000005", four_decimals)
        code, said = apply_edited(target)
        checks.ok(
            f"[{reprice.UNCHANGED}]" not in said and (target / cmd_reprice.IMPORT).exists(),
            "A PRICE IS COMPARED AS `Decimal`, NEVER AS TEXT. The export writes four decimal "
            "places and this writer emits two; equal as money, different as bytes, and a "
            "string comparison would mark down the whole store on a rounding artefact",
        )

        # ------------------------------------------------------- what the window refuses
        stranger = live_export(
            home / "stranger.csv",
            live={DUNSPARCE_SKU: 2, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            asking={DUNSPARCE_SKU: "2.00", DUNSPARCE_REVERSE_SKU: "5.00", ARTICUNO_SKU: "20.00"},
            sold_out=(ARTICUNO_SKU,),
        )
        said = command(checks, "reprice", "list", str(stranger), "--days", "7", "--again")
        checks.ok(
            f"[{reprice.SOLD_OUT}]" in said,
            f"a row TCGplayer holds no copies of is `{reprice.SOLD_OUT}` — the export keeps "
            f"the row and there is no listing to re-price",
        )

        with Store().write() as writable:
            writable.inventory.set_state(master.position_key(3, 1), master.SOLD)
        said = command(checks, "reprice", "list", str(export), "--days", "7", "--again")
        checks.ok(
            f"[{reprice.SOLD_RECENTLY}]" in said,
            f"A COPY THAT SOLD INSIDE THE WINDOW IS `{reprice.SOLD_RECENTLY}`, read off the "
            f"CARD RECORDS and never the event log: one of the 193 `sold` events on the "
            f"owner's store carries no `sku` key, and a query over the log loses it silently",
        )


def check_markdown_floor(checks: Checks) -> None:
    """The floor a markdown obeys is the STORE's cut-off (D9, amended 2026-09-09).

    THE DEFECT, MEASURED ON THE OWNER'S REAL STORE ON 2026-09-09. `policy.threshold` was
    $0.29; every clamp in `pipeline/reprice.py` read `pricing.FLOOR`. `reprice apply` over a
    354-row worklist wrote 49 SKUs and refused 293 as `below_floor`, naming *"below the $0.40
    floor"* — a figure the store had not used for a week — after writing all 342 answers into
    `prices.json`. So the screen said the work was done, the corpus agreed, and the spreadsheet
    that goes to TCGplayer carried a seventh of it.

    BOTH DIRECTIONS ARE ASSERTED, because a fix that only widens is a fix that removed a guard.
    A cut-off LOOSER than a price lets it through; a cut-off TIGHTER than it still refuses.

    AND THE OFFER IS ASSERTED TOO, not just the apply. `plan` refuses a candidate already at or
    under the floor as `at_floor`, so at $0.40 a $0.35 listing was never proposed either — the
    two halves of one figure, and a fix to one of them would leave the other silently wrong.
    """
    checks.note("")
    checks.note("MARKDOWN FLOOR — the store's cut-off, in both directions")

    cards = [
        (3, 1, "Dunsparce", "120", "normal"),
        (3, 2, "Articuno", "161", None),
    ]

    def live_export(path, *, asking, market=None, low=None):
        source = tcgcsv.read_export(FIXTURE_EXPORT)
        by_sku = source.by_sku()
        rows = []
        for sku in SEAM_SKUS:
            row = dict(by_sku[sku])
            row[tcgcsv.LIVE_QUANTITY_COLUMN] = "1" if sku in asking else "0"
            row[tcgcsv.PRICE_COLUMN] = f"{Decimal(asking.get(sku, '0')):.4f}"
            row[tcgcsv.MARKET_PRICE_COLUMN] = (market or {}).get(sku, row[tcgcsv.MARKET_PRICE_COLUMN])
            row[tcgcsv.LOW_PRICE_COLUMN] = (low or {}).get(sku, row[tcgcsv.LOW_PRICE_COLUMN])
            rows.append(row)
        tcgcsv.write_csv(path, source.header, rows)
        return Path(path)

    with synced_home() as home:
        run_dir, _ = seam_run(checks, cards)
        book = corpus.Corpus.read()
        # THE OWNER'S OWN FIGURE, WHICH IS WHAT MAKES THIS A REGRESSION TEST RATHER THAN A
        # PARAMETER SWEEP: $0.29 is below D9's $0.40, so every constant-reading clamp in the
        # pipeline disagrees with it and disagrees in the direction that costs an upload.
        book.threshold = "0.29"
        book.sub_threshold = {"flat": "0.29"}
        book.write()
        # `emit` IS WHAT PUTS THE SKU ON THE CARD RECORD, and without it every row here is
        # `too_young` — dated by neither clock, because `owned_since` is keyed by SKU and the
        # store does not know one until the pipeline chooses it. Not incidental setup: it is
        # also the half of this amendment the join path owns, so the file it writes is the
        # $0.29 store's own listed price.
        command(checks, "emit", str(run_dir.directory))

        old = "2026-08-01T00:00:00.000+00:00"
        with Store().write() as writable:
            for box, index, *_ in cards:
                writable.inventory.cards[master.position_key(box, index)].captured_at = old

        # $0.35 SITS BETWEEN THE TWO FIGURES, WHICH IS THE WHOLE POINT. At the store's $0.29 it
        # is a live listing with room to fall; at `pricing.FLOOR` it is already under the floor.
        export = live_export(home / "live.csv", asking={DUNSPARCE_SKU: "0.35"})
        said = command(
            checks, "reprice", "list", str(export), "--days", "7", "--percent", "10", "--write"
        )
        checks.ok(
            "floored at $0.29" in said,
            "THE REPORT NAMES THE STORE'S FIGURE. `below_floor`'s own sentence carries no "
            "number on purpose, so this line is the only place the floor is printed and it can "
            "only print the value actually used",
            said,
        )
        checks.ok(
            f"[{reprice.AT_FLOOR}]" not in said,
            f"AND THE $0.35 LISTING IS OFFERED. At `pricing.FLOOR` it was refused "
            f"`{reprice.AT_FLOOR}` — 'nowhere down to go' against a floor the operator had "
            f"moved — so the rule never proposed the row the apply then never wrote",
            said,
        )
        directory = sorted((files.inventory_dir() / cmd_reprice.DIRNAME).iterdir())[-1]
        offered = [row[tcgcsv.SKU_COLUMN] for row in tcgcsv.read_export(
            directory / cmd_reprice.WORKLIST
        ).rows]
        checks.equal(
            offered,
            [DUNSPARCE_SKU],
            "and the worklist holds it — the proposal is $0.32, which is `undercut:10` off "
            "$0.35 rounded, clamped at $0.29 rather than lifted to $0.40",
        )

        def hand_priced(name, price, *, cut_off=None):
            """Hand one price back, optionally after moving the store's cut-off under it."""
            from cli import __main__ as entry

            target = files.inventory_dir() / cmd_reprice.DIRNAME / name
            target.mkdir(parents=True, exist_ok=True)
            shutil.copy(directory / cmd_reprice.MANIFEST, target / cmd_reprice.MANIFEST)
            rows = [dict(row) for row in tcgcsv.read_export(
                directory / cmd_reprice.WORKLIST
            ).rows]
            for row in rows:
                row[tcgcsv.PRICE_COLUMN] = price
            tcgcsv.write_csv(target / cmd_reprice.WORKLIST, tcgcsv.CANONICAL_HEADER, rows)
            if cut_off is not None:
                moved = corpus.Corpus.read()
                moved.threshold = cut_off
                moved.write()
            with quiet() as out:
                code = entry.main(
                    ["reprice", "apply", str(target / cmd_reprice.WORKLIST), "--write"]
                )
            return target, code, out.getvalue()

        target, code, said = hand_priced("20200101-000101", "0.29")
        upload = target / cmd_reprice.IMPORT
        checks.ok(
            code == 0 and upload.is_file(),
            "A PRICE AT THE STORE'S OWN CUT-OFF REACHES THE UPLOAD. This is the row that was "
            "refused 293 times on the owner's store: the answer went into `prices.json` and "
            "the spreadsheet TCGplayer reads did not carry it",
            said,
        )
        # READ ONLY IF IT IS THERE, so a regression reports as a NAMED failure rather than as a
        # `FileNotFoundError` out of the middle of the module. Measured while mutation-testing
        # this block: three of the four arms make the upload not exist, and a traceback aborts
        # T7 before a single one of these sentences is printed — so the guard fires and says
        # nothing about which floor was wrong.
        checks.equal(
            {row[tcgcsv.SKU_COLUMN]: row[tcgcsv.PRICE_COLUMN]
             for row in tcgcsv.read_export(upload).rows} if upload.is_file() else None,
            {DUNSPARCE_SKU: "0.29"},
            "and it is the operator's figure, unrounded and unlifted",
        )
        checks.ok(
            f"[{reprice.BELOW_FLOOR}]" not in said,
            f"with no `{reprice.BELOW_FLOOR}` anywhere in the report",
            said,
        )

        # ---------------------------------------------------- and the guard still bites
        target, code, said = hand_priced("20200101-000102", "0.29", cut_off="0.50")
        checks.ok(
            f"[{reprice.BELOW_FLOOR}]" in said and not (target / cmd_reprice.IMPORT).exists(),
            f"TIGHTEN THE CUT-OFF ABOVE THE PRICE AND THE SAME FILE IS REFUSED "
            f"`{reprice.BELOW_FLOOR}`. The floor FOLLOWS the store; it was not removed, and a "
            f"widening that could not still refuse would have deleted the guard rather than "
            f"corrected it",
            said,
        )
        checks.ok(
            "floored at $0.50" in said,
            "AND THE FIGURE IS READ AT THE PRESS RATHER THAN OFF THE MANIFEST. The survey was "
            "taken at $0.29; what a price may not go below is the cut-off in force when the "
            "operator presses, which is the figure on the screen in front of them",
            said,
        )

        # ------------------------------------------- the mark-down's ready-made rules (D103)
        def cut_to(figure):
            moved = corpus.Corpus.read()
            moved.threshold = figure
            moved.write()

        def presets_of(rows):
            row = next((one for one in rows if one.get("sku") == DUNSPARCE_SKU), {})
            return tuple(
                Decimal(value) if value is not None else None
                for value in ((row.get("presets") or {}).get(name)
                              for name in ("market_match", "market_undercut_5", "low_undercut_1"))
            )

        cut_to("0.14")
        low_export = live_export(
            home / "live-low.csv", asking={DUNSPARCE_SKU: "0.35"},
            market={DUNSPARCE_SKU: "0.20"}, low={DUNSPARCE_SKU: "0.16"},
        )
        markdowns = files.inventory_dir() / cmd_reprice.DIRNAME
        before = set(markdowns.iterdir())
        command(checks, "reprice", "list", str(low_export), "--days", "7", "--percent", "10", "--again", "--write")
        fresh = sorted(set(markdowns.iterdir()) - before)
        checks.ok(len(fresh) == 1, "the low-priced read wrote one new mark-down", str(fresh))
        lens = fresh[-1] if fresh else directory
        survey = lens / cmd_reprice.SURVEY
        payload = json.loads(survey.read_text())
        checks.equal(
            presets_of(payload["skus"]),
            (Decimal("0.20"), Decimal("0.19"), Decimal("0.16")),
            "a new mark-down read writes preset prices floored at the store's $0.14",
        )

        for row in payload["skus"]:
            row["presets"] = {name: "0.40" for name in row.get("presets") or {}}
        survey.write_text(json.dumps(payload))
        frozen = survey.read_bytes()
        checks.equal(
            presets_of(pipeline_routes.do_markdown_table(lens.name)["skus"]),
            (Decimal("0.20"), Decimal("0.19"), Decimal("0.16")),
            "the mark-down table serves a frozen $0.40 preset at the card's own price",
        )
        # THE PRESS WRITES THE FIGURE THE TABLE SERVED, AND THE FILE CARRIES THAT FIGURE.
        served = presets_of(pipeline_routes.do_markdown_table(lens.name)["skus"])[0]
        directory = lens
        target, code, said = hand_priced("20200101-000103", str(served))
        upload = target / cmd_reprice.IMPORT
        checks.equal(
            {row[tcgcsv.SKU_COLUMN]: row[tcgcsv.PRICE_COLUMN]
             for row in tcgcsv.read_export(upload).rows} if upload.is_file() else None,
            {DUNSPARCE_SKU: "0.20"},
            "Match Market on a mark-down puts the card's $0.20 in the upload file, not $0.40",
        )
        cut_to("0.18")
        checks.equal(
            presets_of(pipeline_routes.do_markdown_table(lens.name)["skus"]),
            (Decimal("0.20"), Decimal("0.19"), Decimal("0.18")),
            "the mark-down table follows a floor changed after the read",
        )
        checks.ok(survey.read_bytes() == frozen, "and serving rewrites no mark-down on disk")


def check_markdown_lens(checks: Checks) -> None:
    """`survey.json`, and the rows the offer never held (D103).

    THE LENS'S PREMISE IS THAT STALENESS IS A FILTER, so `#/pricing` has to be able to draw —
    and price — a live listing the rule declined to propose. Today's manifest holds `plan.rows`
    alone, which on the owner's export is ~109 of 441; the other ~332 had no bytes anywhere and
    were refused `not_in_worklist`.

    THE RECORD WIDENS AND THE OFFER DOES NOT, and every assertion here is about that seam.
    `survey.json` carries every candidate with its verdict; `worklist.csv` still carries only
    the rows the rule proposed, which is what keeps D100's *"every file this feature writes is
    safe to upload, whichever one the operator grabs"* true — a 441-row worklist proposing
    prices on rows the rule refused would mark down the whole store if uploaded by accident.

    AND `dropped` FOLLOWS THE OFFER RATHER THAN THE RECORD. That figure means "SKUs this file
    was written for that you deleted", and measured over the wider set it would tell an
    operator who priced three cards that they had deleted four hundred. It is the assertion
    that catches the sloppy version of this whole change.
    """
    checks.note("")
    checks.note("MARKDOWN LENS — the survey, and pricing a row the offer never held")

    cards = [
        (3, 1, "Dunsparce", "120", "normal"),
        (3, 2, "Dunsparce", "120", "normal"),
        (3, 3, "Articuno", "161", None),
        (3, 4, "Dunsparce", "120", "reverse_holo"),
    ]

    def live_export(path, *, live, asking, sold_out=()):
        source = tcgcsv.read_export(FIXTURE_EXPORT)
        by_sku = source.by_sku()
        rows = []
        for sku in SEAM_SKUS:
            row = dict(by_sku[sku])
            row[tcgcsv.LIVE_QUANTITY_COLUMN] = "0" if sku in sold_out else str(live.get(sku, 1))
            row[tcgcsv.PRICE_COLUMN] = f"{Decimal(asking[sku]):.4f}"
            rows.append(row)
        tcgcsv.write_csv(path, source.header, rows)
        return Path(path)

    with synced_home() as home:
        run_dir, _ = seam_run(checks, cards)
        book = corpus.Corpus.read()
        book.sub_threshold = "floor"
        book.write()
        command(checks, "emit", str(run_dir.directory))

        old = "2026-08-01T00:00:00.000+00:00"
        with Store().write() as writable:
            for box, index, *_ in cards:
                writable.inventory.cards[master.position_key(box, index)].captured_at = old

        # ARTICUNO IS SOLD OUT, AND `--limit 1` DEFERS ONE OF THE TWO THAT QUALIFY. So the
        # survey holds three rows in all three standings — one offered, one deferred, one
        # refused — and the offer holds exactly one. That gap is the whole subject here.
        #
        # `at_risk` RANKS THEM: the reverse holo asks $5.00 over one live copy and Dunsparce
        # $2.00 over two, so the limit keeps the reverse holo and defers Dunsparce.
        export = live_export(
            home / "live.csv",
            live={DUNSPARCE_SKU: 2, DUNSPARCE_REVERSE_SKU: 1, ARTICUNO_SKU: 1},
            asking={DUNSPARCE_SKU: "2.00", DUNSPARCE_REVERSE_SKU: "5.00", ARTICUNO_SKU: "20.00"},
            sold_out=(ARTICUNO_SKU,),
        )

        command(
            checks, "reprice", "list", str(export),
            "--days", "7", "--percent", "10", "--limit", "1", "--write",
        )
        directory = sorted((files.inventory_dir() / cmd_reprice.DIRNAME).iterdir())[0]

        manifest = json.loads((directory / cmd_reprice.MANIFEST).read_text("utf-8"))
        survey = json.loads((directory / cmd_reprice.SURVEY).read_text("utf-8"))
        by_sku = {row["sku"]: row for row in survey["skus"]}

        checks.equal(
            sorted(manifest["skus"]),
            [DUNSPARCE_REVERSE_SKU],
            "THE OFFER STAYS NARROW. Only the row the rule proposed is in the manifest, which "
            "is what keeps `worklist.csv` safe to upload by accident",
        )
        checks.equal(
            sorted(by_sku),
            sorted(sku for sku in SEAM_SKUS if sku != ARTICUNO_SKU),
            "and the SURVEY holds every LIVE row the export carried, including the ones the "
            "rule refused — the lens draws all of them or it is a gate wearing a filter's "
            "name. `live` is the one word doing work: a row TCGplayer holds no copies of is "
            "not a row this screen can act on, and it is dropped (see below)",
        )
        checks.equal(
            (by_sku[DUNSPARCE_REVERSE_SKU]["standing"], by_sku[DUNSPARCE_REVERSE_SKU]["skip"]),
            ("offered", None),
            "the proposed row is `offered` and carries no refusal code",
        )
        checks.equal(
            (by_sku[DUNSPARCE_SKU]["standing"], by_sku[DUNSPARCE_SKU]["skip"]),
            ("deferred", None),
            "A DEFERRED ROW CARRIES NO CODE EITHER, which is why `standing` exists. It "
            "QUALIFIED and fell below `--limit`, so a screen reading `skip` alone cannot tell "
            "it from an offered row — and only one of the two is in the worklist",
        )
        # INVERTED 2026-09-07. This asserted that the sold-out row was in the survey carrying
        # `SOLD_OUT`, which was right while every refusal was drawn — and `sold_out` is the one
        # refusal nothing can be done about, `UNPRICEABLE_CODES`' only member since D109. On
        # the owner's export it is 372 of 759 rows, so the lens drew nearly twice as many dead
        # rows as live ones. The principle it was protecting — a REFUSED row is still drawn —
        # is unchanged and asserted on a live refusal in `check_pricing_reach`.
        checks.ok(
            ARTICUNO_SKU not in by_sku,
            "AND A SOLD-OUT ROW IS NOT IN THE SURVEY AT ALL. There is no live listing for a "
            "price to edit, so it can never be answered and would only be something to "
            "scroll past",
        )
        # (THE REPORT STILL NAMES IT is asserted in `check_markdown`, which holds the command's
        # stdout; this block only has the files on disk.)
        checks.ok(
            all(row.get("row") for row in survey["skus"]),
            "EVERY SURVEY ROW CARRIES THE VERBATIM EXPORT ROW. It is what an upload's bytes "
            "are built from and what the five identity cells of a price history are read out "
            "of — a survey without it could be drawn and never acted on",
        )

        # ------------------------------------------- pricing a row the offer never held
        def apply_edits(target, edits, *, revision=None):
            from cli import __main__ as entry

            tcgcsv.write_csv(
                target / cmd_reprice.WORKLIST,
                (tcgcsv.SKU_COLUMN, tcgcsv.PRICE_COLUMN),
                [{tcgcsv.SKU_COLUMN: sku, tcgcsv.PRICE_COLUMN: price} for sku, price in edits],
            )
            argv = ["reprice", "apply", str(target / cmd_reprice.WORKLIST), "--write"]
            if revision is not None:
                argv += ["--corpus-revision", revision]
            with quiet() as said:
                code = entry.main(argv)
            return code, said.getvalue()

        # DUNSPARCE IS DEFERRED — in the survey, out of the offer — and priced here anyway.
        # Two columns, because that is exactly what the screen will send.
        code, said = apply_edits(directory, [(DUNSPARCE_SKU, "1.50")])
        checks.ok(
            code == 0 and f"[{reprice.NOT_IN_WORKLIST}]" not in said,
            "A ROW THE OFFER NEVER HELD IS PRICEABLE, because the survey holds its bytes. This "
            "is the refusal's own argument applied honestly: it protects against there being "
            "no row to build, and there is one",
        )
        # READ THROUGH A GUARD RATHER THAN OFF THE PATH, so that reverting the widening reports
        # this assertion by name instead of tracebacking three lines later on a missing file. A
        # harness that raises tells you something broke; one that fails tells you what.
        pushed = (
            list(tcgcsv.read_export(directory / cmd_reprice.IMPORT).rows)
            if (directory / cmd_reprice.IMPORT).is_file()
            else []
        )
        checks.equal(
            [row[tcgcsv.SKU_COLUMN] for row in pushed],
            [DUNSPARCE_SKU],
            "and the upload carries it",
        )
        checks.equal(
            sorted({row[tcgcsv.QUANTITY_COLUMN] for row in pushed}),
            ["0"],
            "carrying `Add to Quantity` 0, like every other file on this path",
        )
        original = tcgcsv.read_export(export).by_sku()
        try:
            tcgcsv.check_only_writable_changed(original[DUNSPARCE_SKU], pushed[0])
            clean = True
        except (tcgcsv.ReadOnlyColumn, IndexError):
            clean = False
        checks.ok(
            clean,
            "AND ITS BYTES CAME FROM THE SURVEY'S COPY OF THE EXPORT ROW, not from the two "
            "columns handed back — the same property the manifest gives an offered row",
        )
        checks.ok(
            "deleted from the worklist  1 SKU(s)" in said,
            "`dropped` COUNTS THE OFFER AND NOT THE SURVEY. One row was offered and not handed "
            "back; measured over the record this would have claimed three",
        )

        # ------------------------------------------------------ the rows that may never go
        code, said = apply_edits(directory, [(ARTICUNO_SKU, "9.00")])
        # THE REFUSAL MOVED AND THE PROPERTY DID NOT. This expected `[sold_out]` while the
        # survey still carried the row; it no longer does, so `read_back`'s bytes check fires
        # first and the complaint becomes `not_in_worklist`. That is the one `read_back`'s own
        # comment calls "the one that is true": there IS no row for this SKU here. The state is
        # unreachable from the screen — the row is not drawn — and stays reachable only by
        # hand-editing a worklist, which is exactly what this asserts still refuses.
        checks.ok(
            code == 0 and f"[{reprice.NOT_IN_WORKLIST}]" in said,
            f"a `{reprice.SOLD_OUT}` row is refused however good its price — TCGplayer "
            f"holds no copies, so there is no listing for a price to edit",
        )

        # ----------------------------------------------------------------- the ratchet
        answered = corpus.Corpus.read().answers.get(DUNSPARCE_SKU)
        checks.ok(
            answered is not None and bool(answered.at) and answered.channel == "price",
            "the applied price is stamped, which is what the ratchet reads next time",
        )

        # ------------------------------------------------------ the stale-write refusal
        code, said = apply_edits(
            directory, [(DUNSPARCE_REVERSE_SKU, "3.00")], revision="not-the-digest"
        )
        checks.ok(
            code == 1 and "REFUSED" in said,
            "A STALE CORPUS REVISION REFUSES THE WHOLE FILE. `PUT /pricing` has been guarded "
            "since D86 while this command was not, and now that the press lives on `#/pricing` "
            "a tab open during an apply is the ordinary case rather than a race",
        )
        checks.ok(
            DUNSPARCE_REVERSE_SKU not in corpus.Corpus.read().answers
            or corpus.Corpus.read().answers[DUNSPARCE_REVERSE_SKU].value != "3.00",
            "and it writes NOTHING — the refusal runs before a byte is built, because a file "
            "built against a corpus the operator cannot see moves money on nobody's decision",
        )
        code, said = apply_edits(
            directory, [(DUNSPARCE_REVERSE_SKU, "3.00")], revision=corpus.revision()
        )
        checks.ok(
            code == 0 and corpus.Corpus.read().answers[DUNSPARCE_REVERSE_SKU].value == "3.00",
            "while the current digest lands, which is what makes the guard a guard rather "
            "than a wall",
        )

        # ------------------------------------------------- a window that proposes nothing
        # THE MOST ORDINARY WAY TO ASK FOR THE WHOLE TABLE. On the owner's real store
        # `--days 10` selects zero rows because the oldest capture is nine days old, and this
        # used to return before writing anything — leaving the lens no stamp to open.
        #
        # AND IT LANDS IN ITS OWN DIRECTORY EVEN THOUGH IT RUNS IN THE SAME SECOND AS THE ONE
        # ABOVE, which is the collision `_stamp` now walks past. Before that, this call
        # replaced the first markdown's manifest with an empty offer and every assertion above
        # about `directory` was quietly about a different survey.
        command(checks, "reprice", "list", str(export), "--days", "9999", "--write")
        made = sorted((files.inventory_dir() / cmd_reprice.DIRNAME).iterdir())
        checks.equal(
            len(made),
            2,
            "TWO WRITES IN ONE SECOND ARE TWO MARKDOWNS. `_stamp` advances a second at a time "
            "until the name is free rather than growing a suffix — `[0-9]{8}-[0-9]{6}` is an "
            "ADDRESS, spelled in five route patterns, so a `-2` would make the second markdown "
            "unreachable instead of merely lost",
        )
        checks.equal(
            sorted(json.loads((made[0] / cmd_reprice.MANIFEST).read_text("utf-8"))["skus"]),
            [DUNSPARCE_REVERSE_SKU],
            "and the FIRST markdown's offer is untouched by the second — the collision used "
            "to overwrite it, so a worklist was judged against an offer that was not its own",
        )
        empty = made[-1]
        checks.ok(
            (empty / cmd_reprice.WORKLIST).is_file()
            and not list(tcgcsv.read_export(empty / cmd_reprice.WORKLIST).rows),
            "A SURVEY THAT PROPOSES NOTHING STILL WRITES, with a HEADER-ONLY worklist rather "
            "than no worklist — the directory's shape is invariant, and the lens is reached BY "
            "a stamp on a screen whose premise is that staleness is a filter",
        )
        checks.equal(
            len(json.loads((empty / cmd_reprice.SURVEY).read_text("utf-8"))["skus"]),
            len([sku for sku in SEAM_SKUS if sku != ARTICUNO_SKU]),
            "and the survey holds every LIVE row, which is the whole point of writing at all "
            "— the sold-out one is not among them, and a lens reached by a stamp draws what "
            "can still be priced rather than everything the export happened to carry",
        )

        # -------------------------------------- the screen's press, through the route (D103)
        #
        # THE ASSERTION THAT MAKES `edits` SAFE. `#/pricing` holds `{sku -> price}` and has no
        # CSV writer — `app/package.json` carries two runtime dependencies and PapaParse is
        # not one — so the pairs arrive as JSON and the ROUTE materialises them with the
        # repo's own writer. That is a second entry point upstream of the file, and the only
        # thing that makes it as safe as the tested one is that it produces the same bytes.
        edits = [{"sku": DUNSPARCE_SKU, "price": "1.25"}]
        answer = pipeline_routes.do_markdown_apply(directory.name, {"edits": edits, "write": True})
        checks.ok(answer["ok"] and answer["wrote"], "the screen's press writes an upload")
        by_edits = (directory / cmd_reprice.IMPORT).read_bytes()

        tcgcsv.write_csv(
            directory / cmd_reprice.WORKLIST,
            (tcgcsv.SKU_COLUMN, tcgcsv.PRICE_COLUMN),
            [{tcgcsv.SKU_COLUMN: DUNSPARCE_SKU, tcgcsv.PRICE_COLUMN: "1.25"}],
        )
        (directory / cmd_reprice.IMPORT).unlink()
        pipeline_routes.do_markdown_apply(directory.name, {"write": True})
        checks.equal(
            by_edits,
            (directory / cmd_reprice.IMPORT).read_bytes(),
            "AND IT IS BYTE-IDENTICAL TO THE FILE THE WORKLIST PATH PRODUCES. `edits` is a "
            "second door into the money path, and this is what says the two doors open on "
            "one room — every gate `check_markdown` proves over a spreadsheet runs over this",
        )
        checks.ok(
            (directory / "edited-screen.csv").is_file(),
            "and the press leaves its instruction sheet on disk beside the upload, so `what "
            "did I send` has an answer six months later",
        )

        # `wrote` IS ANSWERED BY THE FILE BEING THERE. `_apply` exits 0 with nothing written
        # when every row is refused, and this route used to report `wrote: true` over an
        # `import.csv` that does not exist — the screen would then offer a download of nothing.
        (directory / cmd_reprice.IMPORT).unlink()
        refused_all = pipeline_routes.do_markdown_apply(
            directory.name, {"edits": [{"sku": ARTICUNO_SKU, "price": "9.00"}], "write": True}
        )
        checks.ok(
            refused_all["ok"] and not refused_all["wrote"],
            "a press whose every row was refused reports `wrote: false` — answered by the "
            "file being there rather than by the flag that was asked for",
        )
        checks.ok(
            bool(refused_all.get("revision")),
            "and every press answers with the NEW corpus digest, so the screen adopts it and "
            "its next keystroke is not refused for a write it made itself",
        )

        # AN OLDER FILE ON DISK IS NOT THIS PRESS'S FILE. `wrote` true here sends the earlier prices.
        pipeline_routes.do_markdown_apply(directory.name, {"edits": edits, "write": True})
        earlier_file = (directory / cmd_reprice.IMPORT).read_bytes()
        again = _apply_outcome(
            directory, [{"sku": ARTICUNO_SKU, "price": "9.00"}]
        )
        checks.equal(
            again.get("wrote"),
            False,
            "`wrote` IS TRUE ONLY WHEN THIS PRESS WROTE THE FILE: every price was refused and an "
            "earlier press's file is on disk",
        )
        checks.equal(
            (directory / cmd_reprice.IMPORT).read_bytes(),
            earlier_file,
            "and the earlier file is left as it was, the record of that press",
        )

        # ANOTHER DEVICE SAVES A PRICE after the screen read the book: the screen's press is refused before it writes.
        screen_read = corpus.revision()
        code, said = apply_edits(directory, [(DUNSPARCE_REVERSE_SKU, "4.00")])
        checks.ok(code == 0 and corpus.revision() != screen_read, "PRECONDITION: the other device's save moved the book")
        other_file, other_book = (directory / cmd_reprice.IMPORT).read_bytes(), corpus.revision()
        stale = pipeline_routes.do_markdown_apply(
            directory.name, {"edits": edits, "write": True, "revision": screen_read}
        )
        checks.equal(
            (stale["wrote"], stale["moved"]),
            (False, True),
            "A PRESS OF A SCREEN BEHIND THE BOOK writes nothing, and answers that the prices moved",
        )
        checks.equal(
            ((directory / cmd_reprice.IMPORT).read_bytes(), corpus.revision()),
            (other_file, other_book),
            "and neither the upload file nor the saved prices changed",
        )
        fresh = pipeline_routes.do_markdown_apply(
            directory.name, {"edits": edits, "write": True, "revision": corpus.revision()}
        )
        checks.equal((fresh["wrote"], fresh["moved"]), (True, False), "control: the press of a screen that is current writes")

        for payload, code in (
            ({"edits": [], "write": False}, "edits_invalid"),
            ({"edits": [{"sku": DUNSPARCE_SKU}], "write": False}, "edits_invalid"),
            ({"edits": edits, "worklist": {"name": "x.csv", "content": "a,b\n1,2\n"}}, "worklist_and_edits"),
        ):
            try:
                pipeline_routes.do_markdown_apply(directory.name, payload)
                checks.ok(False, f"the route refuses `{code}`", "it answered instead")
            except pipeline_routes.PipelineRefusal as refusal:
                checks.equal(refusal.code, code, f"the route refuses `{code}` by name")


def check_markdown_push(checks: Checks) -> None:
    """A mark-down reaches TCGplayer by the one send press. The routes that pushed and published without reading
    what is live are gone (D273), the discard of a staged upload stays, and the transport refuses a bad file.

    NOTHING HERE TOUCHES THE NETWORK: every request is answered before `server/tcg_import.py` would open a
    connection.
    """
    checks.note("")
    checks.note("MARKDOWN PUSH — the routes that are left")

    with synced_home() as home:
        stamp = "20260906-120000"
        directory = home / "inventory" / "markdowns" / stamp
        directory.mkdir(parents=True)
        (directory / cmd_reprice.IMPORT).write_text("TCGplayer Id\n1\n", encoding="utf-8")

        # A mark-down that exists, with its file: a route that is still there answers about it, never 404.
        for press in ("push", "publish"):
            status, _ = _send_over_wire({}, f"/pipeline/markdowns/{stamp}/{press}")
            checks.equal(status, 404, f"no route moves a mark-down by `{press}` without reading what is live")
        status, body = _send_over_wire({"confirm": True}, f"/pipeline/markdowns/{stamp}/rollback")
        checks.equal(
            (status, (body.get("error") or {}).get("code")),
            (409, "nothing_staged"),
            "the discard of a staged upload is still a route",
        )

        pipeline_routes._write_push(
            directory,
            {
                "upload_id": "abc",
                "rows": 1,
                "accepted": 1,
                "messages": [],
                "pushed_at": "2026-09-06T12:00:00+00:00",
                "published_at": "2026-09-06T12:05:00+00:00",
            },
        )
        # A ROLLBACK IS REFUSED ONCE IT IS PUBLISHED: nothing is left staged to discard (D100).
        try:
            pipeline_routes.do_markdown_rollback(directory.name, {"confirm": True})
            checks.ok(False, "a rollback after publish refuses", "it answered instead")
        except pipeline_routes.PipelineRefusal as refusal:
            checks.equal(refusal.code, "already_published",
                         "a rollback after publish refuses by name")

        # THE RECEIPT REACHES THE SCREEN, which is the reload path.
        summary = pipeline_routes._markdown_summary(directory.name)
        checks.equal(
            (summary.get("pushed") or {}).get("upload_id"),
            "abc",
            "and the markdown summary carries the push receipt, so a reload finds it",
        )

    # THE TRANSPORT'S OWN GATES, over rows rather than routes. `_check` runs before a
    # transaction is opened, so a bad file is a refusal with nothing sent rather than a
    # half-written staged upload.
    checks.note("")
    checks.note("MARKDOWN PUSH — what the transport refuses to send")
    good = {
        "Id": 0,
        "ProductConditionId": "123",
        "CategoryName": "Pokemon",
        "SetName": "S",
        "ProductName": "P",
        "ConditionName": "Near Mint",
        "AddToQuantity": "0",
        "MyPrice": "1.00",
        "ProOnlineStoreReserveQuantity": "",
        "ProOnlineStorePrice": "",
        "Number": "1/1",
    }
    for code, mutate in (
        ("tcg_import_empty", None),
        ("tcg_import_no_sku", {"ProductConditionId": ""}),
        ("tcg_import_bad_price", {"MyPrice": "nope"}),
        ("tcg_import_bad_price", {"MyPrice": "0"}),
        ("tcg_import_bad_price", {"MyPrice": "200001"}),
        ("tcg_import_bad_quantity", {"AddToQuantity": "x"}),
        # D100's invariant, asserted a fifth time and at the last possible moment: nothing on
        # this path may move a copy, so a row that would is refused at the wire rather than
        # relied upon to have been filtered upstream.
        ("tcg_import_moves_quantity", {"AddToQuantity": "1"}),
    ):
        rows = [] if mutate is None else [dict(good, **mutate)]
        try:
            tcg_import._check(rows)
            checks.ok(False, f"the transport refuses `{code}`", "it accepted instead")
        except tcg_import.FetchRefusal as refusal:
            checks.equal(refusal.code, code, f"the transport refuses `{code}` by name")

    tcg_import._check([good])
    checks.ok(True, "and a well-formed zero-quantity row passes every one of them")

    # THE WIRE FORMAT IS jQUERY'S DEEP FORM ENCODING AND NOT JSON, which is what their server
    # reads: `data[0][MyPrice]`. `urlencode` alone would stringify the whole list into one
    # value and the server would see no rows at all.
    body = tcg_import._form({"data": [good], "type": "Pricing"}).decode("utf-8")
    checks.ok(
        "data%5B0%5D%5BMyPrice%5D=1.00" in body and "type=Pricing" in body,
        "the row goes on the wire as `data[0][MyPrice]`, which is what their importer reads",
    )
    # LOWERCASE ON INITIALIZE, camelCase ON UPLOAD. Their bundle really does spell it both
    # ways, and matching by symmetry instead of by reading would break the upload silently.
    checks.equal(
        (tcg_import.INITIALIZE, tcg_import.UPLOAD, tcg_import.CHUNK_SIZE, tcg_import.SCOPE_THIS_UPLOAD),
        ("/admin/pricing/initializeexportcsv", "/admin/pricing/uploadexportcsv", 750, 3),
        "and the endpoints, the chunk size and the pinned scope are the ones read off their bundle",
    )


# The sign-in redirect names the portal's own logon page, the shape `server/tcg_export.py` documents
# (`pipeline_fetch.py` stubs it the same way). `portal_http.classify` reads a Location that carries
# `portal_http.LOGON_MARKER` as a logon, so an expired session is classified as a sign-in, and the
# relative Location keeps the redirect on the loopback portal.
SIGN_IN_REDIRECT = "/admin/account/logon?ReturnUrl=%2fAdmin%2fPricing"


@contextmanager
def send_portal():
    """A loopback TCGplayer: the live export GET and the five pricing POSTs, and a record of
    every call. NOTHING HERE CAN REACH THE REAL PORTAL: `tcg_import._url` and
    `tcg_export.live_endpoint` both follow `BANCHI_TCG_EXPORT_URL`, which is set to this
    socket, and `envfile` is made hermetic so a real `.env` cannot supply a real cookie.

    THE MODES, EACH A WAY THE REAL PORTAL CAN ANSWER THAT A SEND MUST SURVIVE:

      `fail`      endpoints (the last path segment) that answer 500 — an UNCLEAR answer: the
                  server may have done the work before it failed. `{"rollbackexportcsv"}` is
                  the rollback-refused mode.
      `refuse`    endpoints that answer 400 — a CLEAR refusal: the request was turned away.
      `slow`      endpoint -> seconds to sleep before answering (`"GET"` for the live read).
                  Past `tcg_export.TIMEOUT_S` this is the slow mode, and the work still lands.
      `turn_away` how many rows of each upload chunk `SuccessfulProductCount` leaves out —
                  the partial-accept mode.
      `published_then_5xx`  `movetolive` publishes, then answers 500 — the portal did the
                  work and said it failed.
      `publish_says_no`     `movetolive` answers 200 `{"Success": false}`, a clear refusal.
      `hold`      endpoint -> a `threading.Event` the handler waits on before answering, so a
                  case can look at a press while it is still running.
      `gate`      a `threading.Barrier` the live read waits on, so two presses overlap.
      `cut`       the bytes of the live export sent before the connection closes, under a
                  declared length of the whole file.
      `catalog`   the CATALOGUE export a run's match fetches (a POST to the export URL), with
                  `filters` as the set list `getjsonfilters` answers. `signed_out` reaches it.

    `state["live"]` is the export body; `state["signed_out"]` makes the GET redirect to the
    login page. The server is THREADED, as the real one is: a rollback sent while a slow chunk
    is still sleeping must be answered, not queued behind it.
    """
    state = {
        "live": _live_export_bytes({DUNSPARCE_SKU: 0}),
        "signed_out": False,
        "fail": set(),
        "refuse": set(),
        "slow": {},
        "turn_away": 0,
        "published_then_5xx": False,
        "publish_says_no": False,
        "hold": {},
        "gate": None,
        "cut": None,
        "catalog": FIXTURE_EXPORT.read_bytes(),
        "filters": {
            "Sets": [
                {"Text": "All Set Names", "Value": "0"},
                {"Text": "SV09: Journey Together", "Value": "4242"},
            ],
            "Rarities": [{"Text": "All Rarities", "Value": "0"}],
            "Conditions": [{"Text": "All Conditions", "Value": "0"}],
            "Printings": [{"Text": "All Printings", "Value": "0"}],
        },
        "calls": [],
        "rows": [],
        "moved": [],
        "rolled": [],
        "uploads": 0,
    }

    class Portal(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def _answer(self, status, body, kind="application/json"):
            try:
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                # THE CLIENT GAVE UP (the slow mode's whole point). The work above stands.
                pass

        def _wait(self, name):
            held = state["hold"].get(name)
            if held is not None:
                held.wait(20)
            delay = state["slow"].get(name)
            if delay:
                time.sleep(delay)

        def do_GET(self):  # noqa: N802
            state["calls"].append(("GET", urllib.parse.urlparse(self.path).path))
            if "getjsonfilters" in self.path:
                self._answer(200, json.dumps(state["filters"]).encode("utf-8"))
                return
            gate = state["gate"]
            if gate is not None:
                with contextlib.suppress(threading.BrokenBarrierError):
                    gate.wait(3)
            self._wait("GET")
            if state["signed_out"]:
                self.send_response(302)
                self.send_header("Location", SIGN_IN_REDIRECT)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if state["cut"] is not None:
                self.send_response(200)
                self.send_header("Content-Type", "text/csv")
                self.send_header("Content-Length", str(len(state["live"])))
                self.end_headers()
                self.wfile.write(state["live"][: state["cut"]])
                self.close_connection = True
                return
            self._answer(200, state["live"], "text/csv")

        def do_POST(self):  # noqa: N802
            path = urllib.parse.urlparse(self.path).path
            name = path.rsplit("/", 1)[-1]
            length = int(self.headers.get("Content-Length") or 0)
            form = urllib.parse.parse_qs(
                self.rfile.read(length).decode("utf-8"), keep_blank_values=True
            )
            state["calls"].append(("POST", name))
            if name == "downloadexportcsv":
                if state["signed_out"]:
                    self.send_response(302)
                    self.send_header("Location", SIGN_IN_REDIRECT)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self._answer(200, state["catalog"], "text/csv")
                return
            if name in state["refuse"]:
                self._wait(name)
                self._answer(400, b"{}")
                return
            if name in state["fail"]:
                self._wait(name)
                self._answer(500, b"{}")
                return
            answer: dict = {}
            if name == "initializeexportcsv":
                state["uploads"] += 1
                answer = {"StagedPricingUploadId": f"u-{state['uploads']}"}
            elif name == "uploadexportcsv":
                rows: Dict[int, dict] = {}
                for key, values in form.items():
                    found = re.match(r"^data\[(\d+)\]\[(\w+)\]$", key)
                    if found:
                        rows.setdefault(int(found.group(1)), {})[found.group(2)] = values[0]
                kept = [rows[index] for index in sorted(rows)]
                kept = kept[: max(0, len(kept) - int(state["turn_away"]))]
                state["rows"] += kept
                answer = {"SuccessfulProductCount": len(kept), "Messages": []}
            elif name == "movetolive":
                state["moved"].append(form.get("stagedPricingUploadId", [""])[0])
                if state["published_then_5xx"]:
                    self._wait(name)
                    self._answer(500, b"{}")
                    return
                answer = {"Success": not state["publish_says_no"]}
            elif name == "rollbackexportcsv":
                state["rolled"].append(form.get("stagedPricingUploadId", [""])[0])
            self._wait(name)
            self._answer(200, json.dumps(answer).encode("utf-8"))

    keys = (
        "BANCHI_TCG_EXPORT_URL",
        "TCGPLAYER_STORE_COOKIE",
        "BANCHI_TCG_USER_AGENT",
        envfile.FROM_FILE_ENV,
    )
    previous = {name: os.environ.get(name) for name in keys}
    portal = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Portal)
    portal.daemon_threads = True
    thread = _spawn_server(portal)
    os.environ["BANCHI_TCG_EXPORT_URL"] = (
        f"http://127.0.0.1:{portal.server_address[1]}/admin/pricing/downloadexportcsv"
    )
    os.environ["TCGPLAYER_STORE_COOKIE"] = "TCGAuthTicket_Production=t7-send-not-a-real-session"
    os.environ.pop("BANCHI_TCG_USER_AGENT", None)
    env_before = (envfile.ENV_FILE, set(envfile._from_file), envfile._loaded)
    envfile.ENV_FILE = Path(tempfile.gettempdir()) / "t7-send-no-such.env"
    envfile._from_file.clear()
    os.environ.pop(envfile.FROM_FILE_ENV, None)
    envfile._loaded = False
    try:
        yield state
    finally:
        portal.shutdown()
        portal.server_close()
        thread.join(5)
        envfile.ENV_FILE, from_file, envfile._loaded = env_before
        envfile._from_file.clear()
        envfile._from_file.update(from_file)
        for name, value in previous.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def _refusal_text_route(fn) -> Optional[Tuple[str, str]]:
    """`(code, message)` off the `PipelineRefusal` `fn` raised, or None if it answered. For a case
    whose refusal must NAME a card, where the message is the contract."""
    try:
        fn()
    except pipeline_routes.PipelineRefusal as caught:
        return (caught.code, str(caught))
    return None


def _route_refusal(fn) -> Optional[str]:
    """The `PipelineRefusal` code `fn` raised, or None if it answered."""
    try:
        fn()
    except pipeline_routes.PipelineRefusal as caught:
        return caught.code
    return None


def check_send_guard(checks: Checks) -> None:
    """The double-send guard, at the command: TCGplayer never ends up holding more than is here.

    THE OWNER'S RULING (`D273`): a send "never doubles a quantity".
    THE DEFECT IS SHOWN FIRST, THEN THE GUARD. A store whose bookkeeping says nothing is out,
    while TCGplayer's own export says all three copies are live — the D100 §2 shape, a file
    uploaded by hand. `emit` alone writes all three again. `emit --live-guard` over the same
    store writes none, and names the card.
    """
    checks.note("")
    checks.note("SEND GUARD — a file never leaves TCGplayer holding more than is on hand")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    def written(run_dir):
        rows = tcgcsv.read_export(run_dir.path(runs.IMPORT_MERGED)).rows
        return {row[tcgcsv.SKU_COLUMN]: row[tcgcsv.QUANTITY_COLUMN] for row in rows}

    live = Path(tempfile.mkdtemp()) / "live.csv"

    with synced_home():
        run_dir, _ = seam_run(checks, cards)
        command(checks, "emit", str(run_dir.directory))
        checks.equal(
            written(run_dir).get(ARTICUNO_SKU),
            "3",
            "THE DEFECT: with no guard, a store that has lost track of three live copies "
            "writes all three again — a doubled quantity the moment the file is uploaded",
        )

    for held_live, goes in ((3, None), (2, "1")):
        live.write_bytes(_live_export_bytes({ARTICUNO_SKU: held_live, DUNSPARCE_SKU: 0}))
        with synced_home():
            run_dir, _ = seam_run(checks, cards)
            said = command(checks, "emit", str(run_dir.directory), "--live-guard", str(live))
            checks.equal(
                written(run_dir).get(ARTICUNO_SKU),
                goes,
                f"WITH THE GUARD, TCGplayer holding {held_live} of 3 leaves room for "
                f"{goes or 'none'}: live plus added never passes what is on hand",
            )
            checks.equal(
                written(run_dir).get(DUNSPARCE_SKU),
                "1",
                "and a card TCGplayer does not hold goes out untouched",
            )
            report = send_routes._guard_line(said) or {}
            trimmed = {row["sku"]: row for row in report.get("trimmed", [])}
            checks.ok(
                ARTICUNO_SKU in trimmed
                and trimmed[ARTICUNO_SKU]["would"] == 3
                and trimmed[ARTICUNO_SKU]["live"] == held_live,
                f"the trim is NAMED in the command's JSON line, with the figures: {report}",
            )
            listing = Store().read().inventory.listings.get(ARTICUNO_SKU)
            checks.equal(
                0 if listing is None else listing.pushed,
                int(goes or 0),
                "and `pushed` follows the trimmed file, never the untrimmed one",
            )

    # A GUARD FILE THAT CANNOT BE READ REFUSES THE WRITE. It never fails open to no guard.
    with synced_home():
        run_dir, _ = seam_run(checks, cards)
        from cli import __main__ as entry

        with quiet() as said:
            code = entry.main(
                ["emit", str(run_dir.directory), "--live-guard", "/no/such/live.csv"]
            )
        checks.ok(
            code == 1 and not run_dir.path(runs.IMPORT_MERGED).exists(),
            f"an unreadable guard file writes nothing. exit {code}: {said.getvalue()[-200:]!r}",
        )

    # THE PURE RULE, ONCE, WITHOUT A STORE: a departed copy is not on hand, and a matched
    # position the store has never seen is.
    sold = master.Card(box=1, index=1)
    sold.sku, sold.state = "9", master.SOLD
    kept = master.Card(box=1, index=2)
    kept.sku = "9"
    cards_by_key = {"1/1": sold, "1/2": kept}
    checks.equal(
        sendguard.on_hand([kept], cards_by_key, ["1/1", "1/2", "1/3"]),
        2,
        "on hand is the store's unsold copies union this send's matched positions, less "
        "every copy that has left",
    )
    checks.equal(sendguard.room(live=5, held=3), 0, "room is never negative")


def check_live_refresh_expired_sign_in(checks: Checks) -> None:
    """A LIVE REFRESH ("Check what is live") past a sign-in that has expired answers
    `tcg_session_expired`, the code the card turns into its Use Chrome's Sign-in press. Any other
    refusal of the same read keeps `live_check_failed`. Neither writes to TCGplayer."""
    checks.note("")
    checks.note("LIVE REFRESH — an expired sign-in is named; any other refusal keeps live_check_failed")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        pushed_before = _pushed(ARTICUNO_SKU)
        portal["calls"].clear()
        portal["signed_out"] = True
        checks.equal(
            _route_refusal(lambda: send_routes.do_live_check({"force": True})),
            "tcg_session_expired",
            "A REFRESH PAST AN EXPIRED SIGN-IN answers `tcg_session_expired`, so the card offers Use Chrome's Sign-in",
        )
        checks.equal(
            [name for kind, name in portal["calls"] if kind == "POST"],
            [],
            "and the refresh writes nothing to TCGplayer",
        )
        checks.equal(_pushed(ARTICUNO_SKU), pushed_before, "and no copy's count moved")

    with send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        portal["live"] = b""
        checks.equal(
            _route_refusal(lambda: send_routes.do_live_check({"force": True})),
            "live_check_failed",
            "ANY OTHER REFUSAL OF THE SAME READ keeps `live_check_failed`: an empty export is not a sign-in",
        )


def check_live_read_no_saved_sign_in(checks: Checks) -> None:
    """With no usable saved sign-in, a send and a live refresh keep the sign-in's own `tcg_cookie_*`
    code, so the screen draws the press. Neither writes to TCGplayer."""
    checks.note("")
    checks.note("LIVE READ — a missing or malformed sign-in is named, on a send and on a refresh")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    for cookie, code in ((None, "tcg_cookie_missing"), ("not-a-cookie", "tcg_cookie_malformed")):
        with send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            saved = os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
            if cookie is not None:
                os.environ["TCGPLAYER_STORE_COOKIE"] = cookie
            try:
                sent = _route_refusal(lambda name=run_dir.name: send_routes.do_send({"runs": [name], "confirm": True}))
                checked = _route_refusal(lambda: send_routes.do_live_check({"force": True}))
            finally:
                os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
                if saved is not None:
                    os.environ["TCGPLAYER_STORE_COOKIE"] = saved
            checks.equal(sent, code, f"A SEND with that sign-in answers `{code}`")
            checks.equal(checked, code, f"A LIVE REFRESH with that sign-in answers `{code}`")
            checks.equal([name for kind, name in portal["calls"] if kind == "POST"], [], f"and neither writes to TCGplayer (`{code}`)")


def check_send_hold_takes_off(checks: Checks) -> None:
    """The press takes a held SKU's live copies off: one negative row, sized by the press's own
    fresh live read, and the store changes only when the live check confirms.

    THE OWNER'S RULING (D100's open question), AS THE REVIEW OF PR #768 REDESIGNED IT. The size
    is the fresh read's live quantity for the held SKU, never the store's. Nothing in the store
    moves at write time, so a take-off that fails, is only downloaded, or is never confirmed
    heals on the next press. `_summary` carries the count as `taken_off` for `SendCard`.
    `_already_pushed` still refuses a real double send, including a take-off pressed twice.
    """
    checks.note("")
    checks.note("SEND PRESS — a held SKU's live copies come off, and the store waits for the check")

    def hold(sku, reason):
        book = corpus.Corpus.read()
        if reason is None:
            book.answers.pop(sku, None)
        else:
            book.answers[sku] = corpus.Answer(value={"withheld": reason})
        book.write()

    def send(names, **extra):
        """The press's answer, or the refusal's code."""
        try:
            return send_routes.do_send({"runs": names, "confirm": True, **extra})
        except pipeline_routes.PipelineRefusal as caught:
            return {"refused": caught.code}

    def press(run_dir, **extra):
        return send([run_dir.name], **extra)

    def refused_press():
        """A no-run press that must be refused: `(code, sentence)`."""
        return _refusal_text_route(lambda: send_routes.do_send({"runs": [], "confirm": True})) or (None, "")

    def take_flag():
        """`data.take` of a refused no-run press."""
        try:
            send_routes.do_send({"runs": [], "confirm": True})
        except pipeline_routes.PipelineRefusal as caught:
            return (getattr(caught, "data", None) or {}).get("take")
        return None

    def taken(answer):
        return (answer.get("send") or {}).get("taken_off")

    def owed_held():
        """The held cards' take-offs the server names for the send card, as (sku, name, copies)."""
        rows = send_routes.do_owed_take_offs().get("held_take_offs") or []
        return [(row.get("sku"), row.get("name"), row.get("copies")) for row in rows]

    # ------------------------------------------------ the take, and the store waiting
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        start = _listing_counts()
        hold(ARTICUNO_SKU, "bullish")
        portal["rows"].clear()
        answer = press(run_dir)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            f"THE PORTAL RECEIVED ONE NEGATIVE ROW, the fresh read's three. Press: {answer.get('refused', 'sent')}",
        )
        checks.equal(
            (answer.get("send") or {}).get("taken_off"),
            3,
            "and the receipt names how many copies come off (`taken_off`, read by SendCard)",
        )
        checks.equal(
            (answer.get("send") or {}).get("taken_off_outstanding"),
            3,
            "and all three are still open before a live read (`taken_off_outstanding`)",
        )
        checks.equal(
            (answer.get("send") or {}).get("taken_off_names"),
            [tcgcsv.read_export(FIXTURE_EXPORT).by_sku()[ARTICUNO_SKU][tcgcsv.NAME_COLUMN]],
            "AND WHICH CARDS THEY ARE OF, by name (`taken_off_names`)",
        )
        checks.equal(
            _listing_counts(),
            start,
            "THE STORE CHANGED NOTHING AT WRITE TIME: `pushed` and `live` wait for the check",
        )
        sent = (answer.get("send") or {}).get("stamp")
        if sent:
            _age_receipt(sent)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            send_routes.do_live_check({})
            checks.equal(
                _listing_counts(),
                (0, 0),
                "THE LIVE CHECK THAT FINDS THEM GONE is what lowers `pushed` and `live`",
            )
            settled = send_routes.do_sends()["sends"][0]
            checks.equal(
                (settled["taken_off"], settled.get("taken_off_outstanding")),
                (3, 0),
                "A SETTLED TAKE-OFF KEEPS ITS COUNT AND HAS NONE STILL OPEN",
            )

    # ------------------------------------------------ a failed take-off leaves the store alone
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        start = _listing_counts()
        hold(ARTICUNO_SKU, "keeping")
        portal["refuse"] = {"uploadexportcsv"}
        failed = press(run_dir)
        checks.ok("refused" in failed, "TCGplayer turns the take-off away, and the press fails")
        checks.equal(
            _listing_counts(),
            start,
            "`_fail` LEAVES THE STORE UNCHANGED: a take-off that never landed took nothing, and "
            "must not put copies back on top of what is still counted",
        )
        portal["refuse"] = set()
        portal["rows"].clear()
        press(run_dir)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            "THE NEXT PRESS HEALS IT: it re-reads live and takes off what is still there",
        )

    # ------------------------------------------------ a download's take-off is outstanding
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        start = _listing_counts()
        hold(ARTICUNO_SKU, "next_batch")
        press(run_dir, download=True)
        checks.equal(_listing_counts(), start, "a downloaded take-off changes nothing in the store")
        portal["rows"].clear()
        press(run_dir)
        checks.ok(
            ARTICUNO_SKU not in _portal_rows(portal),
            "A DOWNLOADED FILE IS A TAKE-OFF OUTSTANDING: the next press writes no second row "
            "for the SKU until a newer live read settles or lapses the first",
        )

    # ------------------------------------------------ an unknown answer leaves the store alone
    for copies, card, again in ((3, "the held cards", "them"), (1, "the held card", "it")):
        with _case(checks, f"an unconfirmed take-off of {copies}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal, count=copies, live=copies)
            start = _listing_counts()
            hold(ARTICUNO_SKU, "keeping")
            portal["published_then_5xx"] = True
            code, said = _refusal_text_route(
                lambda run_dir=run_dir: send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            ) or (None, "")
            checks.equal(
                _listing_counts(),
                start,
                "A TAKE-OFF TCGPLAYER ANSWERED 500 TO is unknown, and the store stays as it was",
            )
            checks.ok(
                f"whether {card} came off" in said and f"Do not send {again} again" in said,
                f"A TAKE-OFF OF {copies} IS '{card}' AND '{again}'. {code}: {said}",
            )

    # ------------------------------------------------ a take-off pressed twice is refused
    with send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        press(run_dir)
        portal["rows"].clear()
        again = press(run_dir)
        checks.ok(
            "refused" in again and not portal["rows"],
            "THE SAME TAKE-OFF TWICE INSIDE THE UPLOAD WINDOW IS A DOUBLE SEND: refused, "
            f"nothing reaches TCGplayer. Got: {again.get('refused', 'sent')}",
        )

    # ------------------------------------------------ `_already_pushed` on take-off receipts
    def receipt(stamp, age_s, **fields):
        now = clock.now()
        at = clock.iso(now - timedelta(seconds=age_s))
        send_routes._write(
            send_routes.sends_dir() / stamp,
            {
                "kind": "send", "taken_back_at": None, "at": at,
                "pushed": {"upload_id": "u", "pushed_at": at},
                **fields,
            },
        )

    with synced_home():
        receipt("20260924-110000", 120, digest="d-take", copies={}, taken_off={ARTICUNO_SKU: 3})
        receipt("20260924-110100", 60, digest="d-take-2", copies={}, taken_off={ARTICUNO_SKU: 3})
        checks.equal(
            send_routes._already_pushed("d-take"),
            "20260924-110000",
            "A TAKE-OFF RECEIPT WITH NO COPIES IS STILL A PUSH: a later take-off of the same "
            "SKU does not excuse the same bytes pressed again inside the window",
        )
    with synced_home():
        receipt("20260924-110000", 120, digest="d-sent", copies={ARTICUNO_SKU: 2})
        receipt("20260924-110100", 60, digest="d-part", copies={}, taken_off={ARTICUNO_SKU: 1})
        checks.equal(
            send_routes._already_pushed("d-sent"),
            "20260924-110000",
            "A PARTIAL TAKE (1 of 2) DOES NOT CLEAR THE SEND: one copy is still pending at "
            "TCGplayer, so the same two bytes again would double it",
        )
    price = {ARTICUNO_SKU: {"price": "25.00", "was": "22.03"}}
    for label, fields, expected in (
        ("prices alone double nothing", {"copies": {}, "taken_off": {}}, None),
        ("prices beside copies are still a push", {"copies": {DUNSPARCE_SKU: 1}, "taken_off": {}}, "20260924-110000"),
        ("prices beside a take-off are still a push", {"copies": {}, "taken_off": {DUNSPARCE_SKU: 1}}, "20260924-110000"),
    ):
        with synced_home():
            receipt("20260924-110000", 60, digest="d-price", prices=price, **fields)
            checks.equal(send_routes._already_pushed("d-price"), expected, f"THE DIGEST GUARD: {label}")

    # ------------------------------------------------ a held card of a game no run of the send holds
    other_sku = next(
        tcgcsv.sku_cell(row)
        for row in tcgcsv.read_export(RIFTBOUND_EXPORT).rows
        if row.get(tcgcsv.MARKET_PRICE_COLUMN)
    )
    split = {"download": True, "split_threshold": True}
    for label, two_runs, extra in (
        ("one run", False, {}),
        ("two runs", True, {}),
        ("one run, split download", False, split),
    ):
        with _case(checks, f"another game's hold, {label}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal)
            names = [run_dir.name]
            if two_runs:
                second, _ = seam_run(checks, [(3, 4, "Dunsparce", "120", "normal")])
                names.append(second.name)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0, other_sku: 2})
            hold(ARTICUNO_SKU, "keeping")
            hold(other_sku, "keeping")
            portal["rows"].clear()
            answer = send(names, **extra)
            if not extra:
                checks.equal(
                    _portal_rows(portal).get(ARTICUNO_SKU),
                    "-3",
                    f"{label}: the held card of the run's own game comes off. Press: {answer.get('refused', 'sent')}",
                )
                checks.equal(
                    _portal_rows(portal).get(other_sku),
                    "-2",
                    f"{label}: THE HELD CARD OF ANOTHER GAME COMES OFF IN THE SAME PRESS",
                )
            checks.equal(taken(answer), 5, f"{label}: and the receipt counts both take-offs")

    # ------------------------------------------------ no run at all, and a held card is live
    with _case(checks, "no run, nothing held"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["rows"].clear()
        answer = send([])
        checks.equal(
            (answer.get("refused"), portal["rows"]),
            ("runs_required", []),
            "NO RUN AND NOTHING HELD IS STILL REFUSED, and nothing reaches TCGplayer",
        )
        checks.equal(owed_held(), [], "and no held card's take-off is named")

    with _case(checks, "no run, Send"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        checks.equal(owed_held(), [(ARTICUNO_SKU, "Articuno", 3)], "THE SERVER NAMES THE HELD CARD'S OWED TAKE-OFF")
        portal["rows"].clear()
        answer = send([])
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            f"A SEND WITH NO RUN TAKES THE HELD CARD OFF. Press: {answer.get('refused', 'sent')}",
        )
        checks.equal(taken(answer), 3, "and its receipt counts the take-off")
        checks.equal(
            (answer.get("send") or {}).get("master_set_pull"), False, "and a held card's take-off is no master-set pull's"
        )

    with _case(checks, "no run, Download"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        answer = send([], download=True)
        checks.equal(
            taken(answer), 3, f"A DOWNLOAD WITH NO RUN WRITES THE TAKE-OFF. Press: {answer.get('refused', 'written')}"
        )
        checks.equal(owed_held(), [], "a take-off already in a file is owed no more")
        portal["rows"].clear()
        code, said = refused_press()
        checks.equal(portal["rows"], [], "and the next press writes no second row for it")
        checks.ok(
            code == "copies_in_file" and "The take-off is in the file written" in said,
            f"THE SECOND PRESS NAMES THE FILE THE TAKE-OFF WAITS IN, never that no cards are picked. {code}: {said}",
        )
        checks.equal(take_flag(), True, "and its data says the refusal speaks of a take-off")

    # ------------------------------------------------ a take-off that waits in a send
    for label, broken, turned_away, expected, says in (
        ("after an unconfirmed send", True, False, "send_held", "has not confirmed the take-off"),
        ("after a clean send", False, False, "already_sent", "The take-off was already sent"),
        ("after a send with a row turned away", False, True, "send_held", "has not confirmed the take-off"),
    ):
        with _case(checks, f"a second press {label}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal)
            hold(ARTICUNO_SKU, "keeping")
            portal["published_then_5xx"] = broken
            stamp = (send([]).get("send") or {}).get("stamp")
            portal["published_then_5xx"] = False
            if turned_away:
                record = send_routes._read(send_routes.sends_dir() / stamp)
                record["pushed"] = dict(record.get("pushed") or {}, rows=2, accepted=1)
                send_routes._write(send_routes.sends_dir() / stamp, record)
            portal["rows"].clear()
            code, said = refused_press()
            checks.equal(
                (code, portal["rows"], says in said),
                (expected, [], True),
                f"{label}: THE SECOND PRESS NAMES WHERE THE TAKE-OFF WAITS. Said: {said}",
            )
            loaded = press(run_dir)
            checks.equal(
                (loaded.get("refused"), portal["rows"]),
                (expected, []),
                f"{label}: A PRESS WITH A RUN LOADED AND NOTHING TO ADD IS REFUSED THE SAME WAY",
            )

    # ------------------------------------------------ an old take-off file, and no live check
    with _case(checks, "a send after an old take-off file"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        written = send([], download=True)
        _age_receipt((written.get("send") or {}).get("stamp"))
        portal["rows"].clear()
        answer = press(run_dir)
        checks.equal(
            _portal_rows(portal),
            {ARTICUNO_SKU: "-3"},
            f"A TAKE-OFF FILE PAST ITS WAIT, ITS CARD STILL LIVE: the send takes it off. Press: {answer.get('refused', 'sent')}",
        )

    # ------------------------------------------------ a prices file that cannot be read
    with _case(checks, "a damaged prices file"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        capture_server.do_retire(3, 3, {"cid": cid_at(3, 3), "reason": "master_set"})
        hold(ARTICUNO_SKU, "keeping")
        second, _ = seam_run(checks, [(9, 1, "Dunsparce", "120", "normal")])
        files.prices_path().write_bytes(b"{")
        portal["rows"].clear()
        def answered(route):
            """The route's answer, its refusal as `(code, sentence)`, or the name of what else it raised."""
            try:
                return _refusal_text_route(route) or ("answered", "")
            except ValueError as raised:
                return (type(raised).__name__, str(raised))

        typed = [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"}]
        for label, names, prices in (
            ("a send", [run_dir.name], []),
            ("a send of two runs", [run_dir.name, second.directory.name], []),
            ("a press with no run", [], []),
            ("a press with no run that names a typed price", [], typed),
        ):
            try:
                send_routes.do_send({"runs": names, "confirm": True, "prices": prices})
                code, said, behind = "answered", "", ""
            except pipeline_routes.PipelineRefusal as caught:
                code, said, behind = caught.code, str(caught), str((caught.data or {}).get("detail"))
            except ValueError as raised:
                code, said, behind = type(raised).__name__, str(raised), ""
            checks.equal(
                (
                    code,
                    "saved prices cannot be read" in said,
                    "prices.json" in behind,
                    "prices.json" in said,
                    "then try again" in said,
                    portal["rows"],
                ),
                ("not_sendable", True, True, False, True, []),
                f"A DAMAGED PRICES FILE, {label}: the saved prices and the next step are said, and the file is named "
                f"behind the fold alone. Said: {said}",
            )
        read = {}
        code, said = answered(lambda: read.update(send_routes.do_owed_take_offs()))
        checks.equal(
            (
                [row.get("sku") for row in read.get("owed") or []],
                read.get("held_take_offs"),
                read.get("held_unfiled"),
            ),
            ([ARTICUNO_SKU], [], []),
            f"A DAMAGED PRICES FILE: the owed take-off is still listed, and no held card is named. {code}: {said}",
        )

    with _case(checks, "a lost prices file, no run"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        files.prices_path().unlink()
        portal["rows"].clear()
        answer = send([])
        checks.equal(
            (answer.get("refused"), portal["rows"]),
            ("prices_lost", []),
            "A LOST PRICES FILE IS NAMED, never read as nothing to take off",
        )

    # ------------------------------------------------ the read finds nothing to take off
    for label, loaded in (("no run", False), ("a run with no ready copy", True)):
        with _case(checks, f"sold at TCGplayer, {label}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal)
            hold(ARTICUNO_SKU, "keeping")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            portal["rows"].clear()
            names = [run_dir.name] if loaded else []
            code, said = _refusal_text_route(
                lambda names=names: send_routes.do_send({"runs": names, "confirm": True})
            ) or (None, "")
            checks.equal(
                (code, portal["rows"]),
                ("nothing_to_take_off", []),
                f"{label}: A TAKE-OFF THE LIVE READ FINDS NOTHING FOR IS REFUSED AS NOTHING TO TAKE OFF. Said: {said}",
            )
            checks.ok("there is nothing to take off" in said, f"{label}: and the sentence says so. Said: {said}")

    # ------------------------------------------------ kept-off cards whose live rows have no file
    for label, skus, words in (
        ("two kept-off cards", (ARTICUNO_SKU, DUNSPARCE_SKU),
         ("2 cards you keep off TCGplayer", "Articuno", "Dunsparce", "Take their copies off at TCGplayer")),
        ("one kept-off card", (ARTICUNO_SKU,),
         ("Articuno", "which you keep off TCGplayer", "Take its copies off at TCGplayer")),
    ):
        with _case(checks, f"{label} with other columns"), send_portal() as portal, synced_home():
            _settled_live(checks, portal)
            source = tcgcsv.read_export(FIXTURE_EXPORT)
            header = [column for column in source.header if column != "Photo URL"] + ["Extra Note"]
            live_rows = [
                {column: dict(source.by_sku()[sku], **{tcgcsv.LIVE_QUANTITY_COLUMN: "2"}).get(column, "") for column in header}
                for sku in skus
            ]
            path = Path(tempfile.mkdtemp()) / "live.csv"
            tcgcsv.write_csv(path, header, live_rows)
            portal["live"] = path.read_bytes()
            with Store().write() as writable:
                _seed_sku_table(writable, [{"sku": DUNSPARCE_SKU, "name": "Dunsparce"}])
                writable.inventory.listing(DUNSPARCE_SKU).live = 2
            for sku in skus:
                hold(sku, "keeping")
            portal["rows"].clear()
            _code, said = _refusal_text_route(lambda: send_routes.do_send({"runs": [], "confirm": True})) or (None, "")
            checks.equal(
                [part for part in words if part not in said],
                [],
                f"{label}: ONE PRESS NAMES EVERY CARD IT CANNOT TAKE OFF, as kept off TCGplayer. Said: {said}",
            )
            checks.equal(portal["rows"], [], f"{label}: and nothing is sent: a card left behind would stay for sale")

    # ------------------------------------------------ a held card of a line Banchi files no list for
    with _case(checks, "a held card of an unfiled line"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        unfiled = "9000001"
        source = tcgcsv.read_export(FIXTURE_EXPORT)
        filed_row = dict(source.by_sku()[ARTICUNO_SKU], **{tcgcsv.LIVE_QUANTITY_COLUMN: "3"})
        unfiled_row = dict(
            filed_row,
            **{tcgcsv.SKU_COLUMN: unfiled, tcgcsv.PRODUCT_LINE_COLUMN: "Magic", tcgcsv.LIVE_QUANTITY_COLUMN: "2"},
        )
        path = Path(tempfile.mkdtemp()) / "live.csv"
        tcgcsv.write_csv(path, source.header, [filed_row, unfiled_row])
        portal["live"] = path.read_bytes()
        with Store().write() as writable:
            _seed_sku_table(writable, [{"sku": unfiled, "name": "Black Lotus"}], product_line="Magic")
            writable.inventory.listing(unfiled).live = 2
        hold(unfiled, "keeping")
        portal["rows"].clear()
        for press_number in ("first", "second"):
            answer = send([])
            checks.equal(
                (answer.get("refused"), portal["rows"]),
                ("runs_required", []),
                f"{press_number} press: A HELD CARD NO SEND CAN FILE IS NOTHING TO SEND",
            )
        read = send_routes.do_owed_take_offs()
        checks.equal(read.get("held_take_offs"), [], "it is not counted as a take-off the next send makes")
        checks.equal(
            [(card["sku"], card["name"], card["copies"]) for card in read.get("held_unfiled") or []],
            [(unfiled, "Black Lotus", 2)],
            "and the server names it apart, for the card to say",
        )
        # A filed held card that sold: nothing Banchi can take off, while the unfiled one is still for sale.
        hold(ARTICUNO_SKU, "keeping")
        path = Path(tempfile.mkdtemp()) / "sold.csv"
        tcgcsv.write_csv(path, source.header, [dict(filed_row, **{tcgcsv.LIVE_QUANTITY_COLUMN: "0"}), unfiled_row])
        portal["live"] = path.read_bytes()
        code, said = _refusal_text_route(lambda: send_routes.do_send({"runs": [], "confirm": True})) or (None, "")
        checks.ok(
            code == "nothing_to_take_off" and "that Banchi can take off" in said,
            f"IT SPEAKS ONLY OF WHAT BANCHI CAN TAKE OFF, never that nothing is for sale. {code}: {said}",
        )

    # ------------------------------------------------ a typed price on the card that comes off
    with _case(checks, "a price and a take-off of one card, no run"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3}, {ARTICUNO_SKU: "22.03"})
        hold(ARTICUNO_SKU, "keeping")
        portal["rows"].clear()
        answer = send([], prices=[{"sku": ARTICUNO_SKU, "price": "25.00", "was": "22.03"}])
        checks.equal(
            (len(portal["rows"]), _portal_rows(portal)),
            (1, {ARTICUNO_SKU: "-3"}),
            f"ONE ROW FOR THE CARD, ITS TAKE-OFF: a price row never rides beside it. Press: {answer.get('refused', 'sent')}",
        )

    with _case(checks, "a price-only press beside a hold"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"}
        )
        hold(DUNSPARCE_SKU, "keeping")
        portal["rows"].clear()
        answer = send([], prices=[{"sku": ARTICUNO_SKU, "price": "25.00", "was": "22.03"}])
        rows = _portal_rows(portal)
        checks.equal(
            rows.get(ARTICUNO_SKU), "0", f"the price change goes. Press: {answer.get('refused', 'sent')}"
        )
        checks.equal(rows.get(DUNSPARCE_SKU), "-1", "AND THE HELD CARD COMES OFF IN THE SAME FILE")
        claim = Store().read().send_claims.get((answer.get("send") or {}).get("stamp"))
        checks.ok(claim is not None and DUNSPARCE_SKU in claim.skus, "and the press claimed the card it takes off")

    # ------------------------------------------------ this send's cap takes listed copies down
    third = next(
        tcgcsv.sku_cell(row)
        for row in tcgcsv.read_export(FIXTURE_EXPORT).rows
        if tcgcsv.sku_cell(row) not in (ARTICUNO_SKU, DUNSPARCE_SKU) and row.get(tcgcsv.MARKET_PRICE_COLUMN)
    )
    def down(names=(), **extra):
        return send(list(names), take_down=True, **extra)

    with _case(checks, "a cap with no take-down choice"), send_portal() as portal, synced_home():
        run_dir = _settled_live(checks, portal)
        portal["rows"].clear()
        bare = send([], cap=1)
        loaded = press(run_dir, cap=1)
        checks.equal(
            (bare.get("refused"), "refused" in loaded, portal["rows"]),
            ("runs_required", True, []),
            "A CAP ALONE TAKES NOTHING OFF: with no take-down choice no row reaches TCGplayer",
        )

    for label, loaded in (("no run", False), ("a run with no ready copy", True)):
        with _case(checks, f"taken down to the cap, {label}"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal)
            start = _listing_counts()
            names = [run_dir.name] if loaded else []
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 2})
            portal["rows"].clear()
            answer = down(names, cap=1)
            checks.equal(
                _portal_rows(portal),
                {ARTICUNO_SKU: "-2", DUNSPARCE_SKU: "-1"},
                f"{label}: EACH CARD COMES DOWN TO THE CAP AND NO FURTHER. Press: {answer.get('refused', 'sent')}",
            )
            checks.equal(
                (taken(answer), (answer.get("send") or {}).get("taken_down"), _listing_counts()),
                (3, 3, start),
                f"{label}: the receipt counts them as taken down, and the store waits for the check",
            )
            checks.equal(
                send_routes.do_owed_take_offs().get("outstanding"),
                sorted([ARTICUNO_SKU, DUNSPARCE_SKU]),
                f"{label}: and the server names the cards whose take-off waits",
            )
            # A THIRD CARD IS NOW OVER THE CAP, so the next press has a file of its own and no double-send guard stops it.
            with Store().write() as writable:
                _seed_sku_table(writable, [{"sku": third, "name": "Third"}])
                writable.inventory.listing(third).live = 2
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 2, third: 2})
            portal["rows"].clear()
            again = down(names, cap=1)
            checks.equal(
                _portal_rows(portal),
                {third: "-1"},
                f"{label}: NO SECOND TAKE-OFF WHILE ONE IS OUTSTANDING: only the new card gets a row. "
                f"Press: {again.get('refused', 'sent')}",
            )

    for label, live, cap in (("at the cap", 3, 3), ("under the cap", 1, 3), ("with none live", 0, 1)):
        with _case(checks, f"a card {label}"), send_portal() as portal, synced_home():
            _settled_live(checks, portal)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            portal["rows"].clear()
            code, said = _refusal_text_route(
                lambda cap=cap: send_routes.do_send(
                    {"runs": [], "confirm": True, "cap": cap, "take_down": True}
                )
            ) or (None, "")
            checks.equal(
                (code, portal["rows"], "more listed than your number" in said),
                ("nothing_to_take_off", [], True),
                f"A CARD {label} GETS NO ROW, never one below the cap or 0. Said: {said}",
            )

    with _case(checks, "a held card beside a take-down"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 2})
        hold(ARTICUNO_SKU, "keeping")
        portal["rows"].clear()
        answer = down(cap=1)
        checks.equal(
            (_portal_rows(portal), taken(answer), (answer.get("send") or {}).get("taken_down")),
            ({ARTICUNO_SKU: "-3", DUNSPARCE_SKU: "-1"}, 4, 1),
            f"A HELD CARD COMES OFF WHOLE, never only to the cap, and is not counted as taken down. "
            f"Press: {answer.get('refused', 'sent')}",
        )

    # ------------------------------------------------ a press that stops after `emit` counted it
    def stopped(name, **extra):
        """A no-run press that dies where `send_routes.<name>` is called: `(code, sentence)`."""

        def broke(_arg):
            raise RuntimeError("the read broke")

        with _patched(send_routes, name, broke):
            return _refusal_text_route(lambda: send_routes.do_send({"runs": [], "confirm": True, **extra})) or (None, "")

    def newest():
        return send_routes.do_sends()["sends"][0]

    for copies, again in ((3, "them"), (1, "it")):
        with _case(checks, f"a take-off press of {copies} that dies after emit"), send_portal() as portal, synced_home():
            run_dir = _settled_live(checks, portal)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: copies})
            hold(ARTICUNO_SKU, "keeping")
            code, said = stopped("_gone_names")
            checks.equal(code, "send_unknown", "a take-off press that dies after the count ends unknown")
            checks.ok(
                "wrote the take-off" in said and not re.search(r"\bcop(y|ies)\b", said),
                f"THE SENTENCE NAMES THE TAKE-OFF, NEVER COPIES. Said: {said}",
            )
            checks.ok(f"Do not send {again} again" in said, f"A TAKE-OFF OF {copies} IS '{again}'. Said: {said}")
            sent = newest()
            checks.equal(
                (sent["state"], sent["copies"], sent["taken_off"]),
                ("unknown", 0, copies),
                "AND THE RECEIPT NAMES THE TAKE-OFF, read off the written file",
            )
            # Nothing was pushed, so a live count that falls to 0 is not this press's doing.
            _age_receipt(sent["stamp"])
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
            send_routes.do_live_check({})
            checks.equal(_listing_counts()[0], 3, "A TAKE-OFF NEVER PUSHED LOWERS NOTHING AT THE CHECK")
            checks.equal(newest().get("take_lapsed"), True, "and it lapses")
            checks.equal(
                (newest()["taken_off"], newest().get("taken_off_outstanding")),
                (copies, 0),
                "A LAPSED TAKE-OFF KEEPS ITS COUNT AND HAS NONE STILL OPEN: the card is owed again",
            )
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: copies})
            portal["rows"].clear()
            answer = send([run_dir.name])
            checks.equal(
                _portal_rows(portal),
                {ARTICUNO_SKU: f"-{copies}"},
                f"so the next press takes the held card off again. Press: {answer.get('refused', 'sent')}",
            )

    with _case(checks, "a price change and a take-off that die after emit"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"}
        )
        hold(DUNSPARCE_SKU, "keeping")
        code, said = stopped("_gone_names", prices=[{"sku": ARTICUNO_SKU, "price": "25.00", "was": "22.03"}])
        sent = newest()
        checks.equal(
            (code, sent["copies"], sent["prices"], sent["taken_off"]),
            ("send_unknown", 0, 1, 1),
            f"THE RECEIPT NAMES THE PRICE CHANGE AND THE TAKE-OFF. Said: {said}",
        )

    with _case(checks, "a take-off press whose file cannot be read"), send_portal() as portal, synced_home():
        _settled_live(checks, portal)
        hold(ARTICUNO_SKU, "keeping")
        code, said = stopped("_copies")
        checks.equal(code, "send_unknown", "a press whose file cannot be read still ends unknown")
        checks.ok(
            said.startswith("Banchi stopped partway through this send.") and not re.search(r"\bcop(y|ies)\b", said),
            f"AND IT SAYS NOTHING OF WHAT IT HELD. Said: {said}",
        )
        sent = newest()
        checks.equal((sent["state"], sent["held"]), ("unknown", True), "and its receipt is settled and held")


def _press_thread(fn, answers, index):
    """Run one press on its own thread and keep what it answered, or the code it refused."""

    def go():
        try:
            answers[index] = ("sent", fn())
        except pipeline_routes.PipelineRefusal as caught:
            answers[index] = ("refused", caught.code)
        except Exception as caught:  # noqa: BLE001 — the case reports it, never swallows it
            answers[index] = ("raised", f"{type(caught).__name__}: {caught}")

    thread = threading.Thread(target=go, daemon=True)
    thread.start()
    return thread


@contextmanager
def _mutant(module, name: str, old: str, new: str):
    """`module.name` run with ONE literal change to its own source, for this block only.

    THE MUTANT IS NEVER WRITTEN TO A FILE. The function's source is read, the anchor `old` is
    replaced by `new`, and the result is compiled into the module's own namespace. The original
    function object is put back on the way out. An anchor that is not found exactly once means
    the mutant is stale, and the block refuses to run rather than prove nothing."""
    original = getattr(module, name)
    source = textwrap.dedent(inspect.getsource(original))
    found = source.count(old)
    if found != 1:
        raise AssertionError(f"mutant of {name}: its anchor is found {found} times, not once; the mutant is stale")
    exec(compile(source.replace(old, new), f"<mutant {name}>", "exec"), module.__dict__)
    try:
        yield
    finally:
        setattr(module, name, original)


@contextmanager
def _after_call(module, name: str, action):
    """`module.name` as it is, then `action()` on the way out: the one hook that puts a sale
    between a read and the size that follows it."""
    original = getattr(module, name)

    def hooked(*args, **kwargs):
        answer = original(*args, **kwargs)
        action()
        return answer

    setattr(module, name, hooked)
    try:
        yield
    finally:
        setattr(module, name, original)


@contextmanager
def _short_timeout(seconds: float):
    """The transport's timeout, lowered for one case so the slow mode is past it quickly."""
    before = tcg_export.TIMEOUT_S
    tcg_export.TIMEOUT_S = seconds
    try:
        yield
    finally:
        tcg_export.TIMEOUT_S = before


def _age_receipt(stamp: str) -> None:
    """Move a receipt's wait into the past: the lag has passed for it.

    The publish is aged too, when there is one: `reconcile --live` keeps the stored figure of a
    SKU published inside the last lag (`cmd_reprice.published_recently`). That guard dates a
    receipt by `published_at`, or by `unknown.at` for a send whose outcome is unknown, so both
    are aged. A receipt with neither is never read by the guard.
    """
    directory = send_routes.sends_dir() / stamp
    record = send_routes._read(directory)
    record["check_after"] = "2000-01-01T00:00:00+00:00"
    if record.get("published_at"):
        record["published_at"] = "2000-01-01T00:00:00+00:00"
    if (record.get("unknown") or {}).get("at"):
        record["unknown"]["at"] = "2000-01-01T00:00:00+00:00"
    send_routes._write(directory, record)


def _posts(portal) -> List[str]:
    return [name for kind, name in portal["calls"] if kind == "POST"]


def _listing_counts() -> tuple:
    """The store's `(pushed, live)` for the Articuno listing, or `(0, 0)` with none."""
    listing = Store().read().inventory.listings.get(ARTICUNO_SKU)
    return (0, 0) if listing is None else (listing.pushed, listing.live)


def _take_off_postings() -> list:
    """The `take-off` rows the postings ledger holds for the Articuno, oldest first (D243)."""
    conn = db.connect(files.inventory_dir())
    try:
        return [entry for entry in db.postings_for_sku(conn, ARTICUNO_SKU) if entry["source"] == "take-off"]
    finally:
        conn.close()


def _portal_rows(portal) -> dict:
    """The rows the portal received, as `{ProductConditionId: AddToQuantity}`."""
    return {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]}


def _settled_live(checks: Checks, portal, count: int = 3, live: int = 3):
    """`count` Articuno copies sent AND confirmed live at `live`: the take-off cases' starting point.

    The send is aged past its check wait, then the live check reads `live`, so the store's
    `pushed` and `live` both read `live` when this returns.
    """
    run_dir, _ = seam_run(checks, [(3, i, "Articuno", "161", None) for i in range(1, count + 1)])
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
    sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
    _age_receipt(sent["stamp"])
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
    send_routes.do_live_check({})
    return run_dir


@contextmanager
def _case(checks: Checks, label: str):
    """One case of many: a case that raises is a FAIL naming it, and the next case still runs."""
    try:
        yield
    except Exception:  # noqa: BLE001 — reported, never swallowed
        import traceback

        checks.ok(False, f"{label}: the case raised", traceback.format_exc()[-1500:])


def _age_checks(stamp: str) -> None:
    """Move a receipt's checks into the past: the next re-read and a download's second check are due."""
    directory = send_routes.sends_dir() / stamp
    record = send_routes._read(directory)
    # A DAY APART, so a download's second check stays one wait after its first.
    record["first_checked_at"] = "2000-01-01T00:00:00+00:00"
    record["checked_at"] = "2000-01-02T00:00:00+00:00"
    send_routes._write(directory, record)


def _checked_twice(stamp: str) -> None:
    """A downloaded file's two checks past its wait, the second one wait after the first: its copies
    can then come back."""
    _age_receipt(stamp)
    send_routes.do_live_check({})
    _age_checks(stamp)
    send_routes.do_live_check({})


@contextmanager
def _receipt_write_fails(nth: int = 1):
    """The `nth` write of a receipt that carries a settled take fails as a full disk does. Only
    once, so a put-back can still write. Yields the list of writes refused."""
    real = send_routes._write
    seen: List[Path] = []
    refused: List[str] = []

    def write(directory, record):
        if record.get("take_settled") and not refused:
            seen.append(directory)
            if len(seen) == nth:
                refused.append(directory.name)
                raise OSError(errno.ENOSPC, "No space left on device")
        real(directory, record)

    with _patched(send_routes, "_write", write):
        yield refused


@contextmanager
def _settle_commit_fails():
    """The COMMIT of the settle's own store write (`_lower_takes`) fails, and no earlier one, so
    the receipts it wrote are there to put back. Yields the list of commits refused."""
    real = send_routes._lower_takes
    refused: List[str] = []

    def lower(*args, **kwargs):
        with _store_commit_fails() as seen:
            try:
                return real(*args, **kwargs)
            finally:
                refused.extend(seen)

    with _patched(send_routes, "_lower_takes", lower):
        yield refused


@contextmanager
def _settle_stops_before_commit():
    """The server stops between the settle's receipts and its commit: the store never takes the
    write, and no put-back runs. Yields the list of commits refused."""
    with _patched(send_routes, "_receipt_undone_on_failure", lambda undo: contextlib.nullcontext()), \
            _settle_commit_fails() as refused:
        yield refused


def _banner_send(stamp: str) -> dict:
    """One send's row as `#/pricing`'s SendCard reads it, from `do_sends`."""
    return next(row for row in send_routes.do_sends()["sends"] if row["stamp"] == stamp)


def _press_and_age(checks: Checks, portal, cards, live: Dict[str, int]) -> str:
    """Send `cards` through the real route with TCGplayer showing `live`; return the stamp.

    The wait is aged, and so is the publish: `reconcile --live` keeps the stored figure of a
    SKU published inside the last lag (`cmd_reprice.published_recently`), so a case that reads
    the store past the wait must age `published_at` too, or the reading is refused as recent.
    """
    run_dir, _ = seam_run(checks, cards)
    portal["live"] = _live_export_bytes(live)
    stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
    _age_receipt(stamp)
    return stamp


def _from_press(stamp: str, seconds: int) -> str:
    """A stamp `seconds` after the receipt's own press (before it when negative), so an order's
    `placed_at` is set against the press and never against the real date."""
    pressed = clock.parse(send_routes._read(send_routes.sends_dir() / stamp)["at"])
    return clock.iso(pressed + timedelta(seconds=seconds))


def _open_order(
    sku: str, quantity: int, number: str, placed_at: str = "2026-10-06T23:00:00+00:00", status: str = "Pending",
    buyer: Optional[str] = None, name: Optional[str] = None, seen: Optional[str] = None,
) -> None:
    """An order for `sku`, open unless `status` says otherwise, written through the ledger's own
    `ingest`, as a sync writes it. `seen` is when that sync saw it (`changed_at`), else now."""
    stamped = contextlib.nullcontext() if seen is None else _patched(order_store, "now", lambda: seen)
    with stamped, Store().write() as snapshot:
        snapshot.ledger.ingest(
            [
                order_store.OrderRecord(
                    source="TCGplayer",
                    number=number,
                    status=status,
                    placed_at=placed_at,
                    buyer=buyer,
                    lines=[order_store.OrderLine(sku=sku, quantity=quantity, name=name)],
                )
            ]
        )


def _check_snapshot_shipped_order(checks: Checks) -> None:
    """A copy that sold and was shipped, with no pull recorded here, is sold too.

    Four copies are sent and one shows live, or all four in the row for a card that is not short.
    Each row says what order stands for copies, and what the check may then offer back. An order takes a
    copy off where it is placed since the press and is either shipped, not canceled and not stood down,
    or has its line stood down as shipped elsewhere, its order open or shipped.
    """
    checks.note("")
    checks.note("SEND SNAPSHOT 2 — shipped orders with no pull recorded here")
    cards = _articuno_cards(range(1, 5))
    shipped = "Shipped - In Transit"
    #        label, status, copies ordered, seconds from the press, why stood down, live, takeable, sold unpulled
    elsewhere, not_shipping = order_store.CLOSE_SHIPPED_ELSEWHERE, order_store.CLOSE_NOT_SHIPPING
    rows = (
        ("three shipped and never pulled here", shipped, 3, 0, None, 1, 0, 3),
        ("one shipped, two never landed", shipped, 1, 0, None, 1, 2, 1),
        ("one shipped, every sent copy still live", shipped, 1, 0, None, 4, 0, 1),
        ("control: a canceled order", "Canceled", 3, 0, None, 1, 3, 0),
        ("control: a line stood down", shipped, 3, 0, not_shipping, 1, 3, 0),
        ("a shipped order stood down as shipped elsewhere", shipped, 3, 0, elsewhere, 1, 0, 0),
        ("an open order stood down as shipped elsewhere", "Pending", 3, 0, elsewhere, 1, 0, 0),
        ("control: an order placed before the oldest press", shipped, 3, -86400, None, 1, 3, 0),
    )
    for label, status, ordered, offset, stood_down, live, takeable, sold in rows:
        with _case(checks, f"shipped orders: {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            # A shipped order holds cards captured by the last time the store saw it change, so the order
            # older than the send is seen then too, before the cards were captured.
            _open_order(
                ARTICUNO_SKU, ordered, "O-SHIPPED", _from_press(stamp, offset), status,
                seen=_from_press(stamp, offset) if offset < 0 else None,
            )
            if stood_down:
                with Store().write() as snapshot:
                    snapshot.ledger.close_line(order_store.order_key("TCGplayer", "O-SHIPPED"), ARTICUNO_SKU, stood_down)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            send_routes.do_live_check({})
            summary = _banner_send(stamp)
            checks.equal(summary["takeable"], takeable, f"SOLD COPIES NEVER GO BACK ({label}): copies offered back")
            checks.equal(summary.get("sold_unpulled") or 0, sold, f"({label}) copies the send names as sold and not pulled")
            checks.equal(
                [row["key"] for row in summary.get("sold_unpulled_orders") or ()],
                [order_store.order_key("TCGplayer", "O-SHIPPED")] if sold else [],
                f"({label}) the orders the send names",
            )
            if takeable:
                continue
            checks.equal(summary["state"], "checked", f"({label}) the send is all accounted for, never short")
            before = _listing_counts()
            _, refused = attempt(lambda stamp=stamp: send_routes.do_take_back(stamp, {"confirm": True}))
            checks.ok(refused is not None, f"({label}) THE TAKE BACK PRESS ITSELF is refused")
            checks.equal(_listing_counts(), before, f"({label}) and no copy goes back on the list")

    with _case(checks, "shipped orders: a pulled copy is taken off once"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
        _open_order(ARTICUNO_SKU, 1, "O-PULLED", _from_press(stamp, 0), shipped)
        with Store().write() as snapshot:  # a pull is recorded against the card's capture id
            snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-1"
        capture_server.do_order_pull(
            {
                "source": "TCGplayer", "number": "O-PULLED", "sku": ARTICUNO_SKU,
                "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
            }
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary.get("sold_unpulled") or 0),
            (2, 0),
            "control: A PULLED COPY IS COUNTED SOLD ONCE: two of four are missing, and none is named as unpulled",
        )

    # A CARD MARKED SOLD BY HAND IS ONE OF THE SHIPPED COPIES, so one sale is taken off once. Each
    # shipped order takes one copy. A line filled by hand is the same sale as one mark.
    # Each order is placed at the press: a mark made before its order was placed cannot stand for it,
    # and these marks are made as soon as the case runs.
    #        label, shipped orders, marked, undone, filled by hand, live, takeable, sold unpulled
    rows = (
        ("control: nothing marked", 1, 0, False, False, 2, 1, 1),
        ("marked sold", 1, 1, False, False, 2, 1, 0),
        ("marked sold, then Undo", 1, 1, True, False, 2, 1, 1),
        ("two shipped, one marked", 2, 1, False, False, 1, 1, 1),
        ("two shipped, both marked", 2, 2, False, False, 1, 1, 0),
        ("two shipped, one marked and filled by hand", 2, 1, False, True, 1, 1, 1),
    )
    for label, orders, marked, undone, filled, live, takeable, sold in rows:
        with _case(checks, f"marked and shipped: {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            for number in range(1, orders + 1):
                _open_order(ARTICUNO_SKU, 1, f"O-MARK-{number}", _from_press(stamp, 0), shipped)
            if filled:
                with Store().write() as snapshot:
                    snapshot.ledger.record_fill(order_store.order_key("TCGplayer", "O-MARK-1"), ARTICUNO_SKU, 1, "marked sold on Inventory")
            for index in range(1, marked + 1):
                capture_server.do_mark_sold(3, index, {"cid": cid_at(3, index)})
                if undone:
                    capture_server.do_mark_sold(3, index, {"undo": True, "cid": cid_at(3, index)})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            send_routes.do_live_check({})
            summary = _banner_send(stamp)
            checks.equal(
                (summary["state"], summary["takeable"], summary["check"]["found"]),
                ("short", takeable, 4 - takeable),
                f"ONE SALE IS TAKEN OFF ONCE ({label}): the copy that never landed is offered back",
            )
            checks.equal(summary.get("sold_unpulled") or 0, sold, f"({label}) copies the send names as sold and not pulled")

    _check_shipped_order_rows(checks, cards)
    _check_shipped_order_dates(checks)
    _check_shipped_order_statements(checks)
    _check_shipped_order_old_send(checks, cards)
    _check_shipped_order_taken_back(checks, cards)
    _check_copy_gone_and_shipped(checks, cards)
    _check_orders_after_the_reading(checks)
    _check_shipped_order_filled_by_hand(checks, cards)


def _check_copy_gone_and_shipped(checks: Checks, cards) -> None:
    """A retired card stands for no order's copy, so the shipped copy stays held. Nothing in the store says
    whether the retired card is the one the order took or another one, damaged, lost or given away."""
    shipped = "Shipped - In Transit"
    #        label, how one sent copy left, live, copies offered back
    rows = (
        ("control: marked sold", "mark", 2, 1),
        ("a sent card retired after the order was placed", "retire", 2, 0),
        ("control: retired, every other copy live", "retire", 3, 0),
    )
    for label, how, live, takeable in rows:
        with _case(checks, f"gone and shipped: {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            _open_order(ARTICUNO_SKU, 1, "O-GONE", _from_press(stamp, 0), shipped)
            if how == "mark":
                capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
            else:
                capture_server.do_retire(3, 1, {"reason": "damaged", "cid": cid_at(3, 1)})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            send_routes.do_live_check({})
            checks.equal(
                _banner_send(stamp)["takeable"], takeable,
                f"A RETIRED CARD IS NOT AN ORDER'S COPY ({label}): copies offered back",
            )

    # A CARD RETIRED LONG BEFORE THE PRESS, and an order that cannot be shown to be older than the press.
    #        label, the order's date ("day" is the press's own, with no time),
    #        seconds before the press that one card was retired (0: none), offered back
    rows = (
        ("control: no date, no card gone before", None, 0, 0),
        ("no date", None, 200 * 86400, 0),
        ("control: a date and no time, no card gone before", "day", 0, 0),
        ("a date and no time", "day", 3600, 0),
    )
    for label, placed, gone, takeable in rows:
        with _case(checks, f"gone before the send: {label}"), send_portal() as portal, synced_home():
            if gone:
                seam_run(checks, [(4, 1, "Articuno", "161", None)])
                with Store().write() as snapshot:
                    snapshot.inventory.cards[master.position_key(4, 1)].sku = ARTICUNO_SKU
                capture_server.do_retire(4, 1, {"reason": "damaged", "cid": cid_at(4, 1)})
            stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
            if gone:
                with Store().write() as snapshot:
                    snapshot.inventory.cards[master.position_key(4, 1)].state_at = _from_press(stamp, -gone)
            day = clock.central_day(clock.parse(_from_press(stamp, 0))).isoformat()
            _open_order(ARTICUNO_SKU, 1, "O-UNTIMED", day if placed == "day" else None, shipped)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            send_routes.do_live_check({})
            checks.equal(
                _banner_send(stamp)["takeable"], takeable,
                f"A CARD RETIRED BEFORE THE SEND IS NOT AN ORDER'S COPY ({label}): copies offered back",
            )

    with _case(checks, "gone and shipped: marked sold, then its box deleted"), send_portal() as portal, synced_home():
        split = [(3, 1, "Articuno", "161", None)] + [(4, i, "Articuno", "161", None) for i in range(1, 4)]
        stamp = _press_and_age(checks, portal, split, {ARTICUNO_SKU: 0})
        _open_order(ARTICUNO_SKU, 1, "O-BURIED", _from_press(stamp, 0), shipped)
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        capture_server.do_delete_box(3)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["takeable"], summary.get("sold_unpulled") or 0),
            (1, 0),
            "A SALE WHOSE BOX WAS DELETED IS TAKEN OFF ONCE: the missing copy is offered back, "
            "and no order is named as not pulled",
        )


def _check_orders_after_the_reading(checks: Checks) -> None:
    """An order placed after TCGplayer was read cannot be why that reading showed a copy short.

    Two copies are sent and one shows live, so one is missing."""
    cards = _articuno_cards(range(1, 3))
    #        label, status, pulled here
    kinds = (
        ("shipped and not pulled", "Shipped - In Transit", False),
        ("open", "Pending", False),
        ("pulled", "Ready to Ship", True),
    )
    for label, status, pulled in kinds:
        #                  when, offered back
        for when, takeable in (("before the reading", 0), ("after the reading", 1)):
            name = f"order {label}, placed {when}"
            with _case(checks, name), send_portal() as portal, synced_home():
                stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
                send_routes.do_live_check({})
                checks.equal(_banner_send(stamp)["takeable"], 1, f"PRECONDITION ({name}): one copy is missing")
                read = clock.parse(send_routes._read(send_routes.sends_dir() / stamp)["checked_at"])
                placed = _from_press(stamp, 0) if takeable == 0 else clock.iso(read + timedelta(seconds=60))
                _open_order(ARTICUNO_SKU, 1, "O-WHEN", placed, status)
                if pulled:
                    with Store().write() as snapshot:
                        snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-when"
                    capture_server.do_order_pull(
                        {
                            "source": "TCGplayer", "number": "O-WHEN", "sku": ARTICUNO_SKU,
                            "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
                        }
                    )
                summary = _banner_send(stamp)
                checks.equal(
                    summary["takeable"], takeable,
                    f"ONLY AN ORDER PLACED BEFORE THE READING EXPLAINS A SHORTFALL ({name}): copies offered back",
                )
                if status.startswith("Shipped"):
                    checks.equal(summary.get("sold_unpulled") or 0, 1, f"({name}) the copy is still named as not pulled")

    # AN ORDER PLACED WHILE THE EXPORT WAS FETCHED CAN BE IN IT. The clock is the case's own: the fetch ends
    # 60 s after the press, and the order is placed half a second into that last second.
    for status in ("Ready to Ship", "Shipped - In Transit"):
        name = f"order {status}, placed while the export was fetched"
        with _case(checks, name), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            pressed = clock.now()
            moment = [pressed]

            def place(status=status, moment=moment) -> None:
                moment[0] += timedelta(seconds=60)
                _open_order(ARTICUNO_SKU, 1, "O-FETCH", clock.iso(moment[0] + timedelta(milliseconds=500)), status)

            with _patched(clock, "now", lambda moment=moment: moment[0]), \
                    _after_call(send_routes, "_fetch_live", place):
                send_routes.do_live_check({})
            checks.equal(
                send_routes._read(send_routes.sends_dir() / stamp)["checked_at"], clock.iso(pressed),
                f"PRECONDITION ({name}): the order is later than the press",
            )
            checks.equal(
                _banner_send(stamp)["takeable"], 0,
                f"AN ORDER PLACED DURING THE FETCH EXPLAINS A SHORTFALL ({name}): copies offered back",
            )


    # A DATE WITH NO TIME CAN BE ANY MOMENT OF ITS DAY, so on the day of the reading it can precede it. The
    # export is read at 10:00 UTC the day after the press, before the noon that such a date is stored as.
    for days, takeable in ((0, 0), (1, 1)):
        name = f"order with a date and no time, {days} days after the day of the reading"
        with _case(checks, name), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            day = clock.central_day(clock.parse(_from_press(stamp, 86400)))
            read = datetime(day.year, day.month, day.day, 10, tzinfo=timezone.utc)
            with _patched(clock, "now", lambda read=read: read):
                send_routes.do_live_check({})
            checks.equal(
                send_routes._read(send_routes.sends_dir() / stamp).get("checked_at"), clock.iso(read),
                f"PRECONDITION ({name}): the export is read at 10:00 UTC",
            )
            _open_order(ARTICUNO_SKU, 1, "O-DATE", clock.utc_stamp((day + timedelta(days=days)).isoformat()))
            checks.equal(
                _banner_send(stamp)["takeable"], takeable,
                f"A DATE ON THE DAY OF THE READING EXPLAINS A SHORTFALL ({name}): copies offered back",
            )


def _check_shipped_order_filled_by_hand(checks: Checks, cards) -> None:
    """A line closed by hand, with no card marked sold, does not put its copy back on offer.

    Four copies are sent and one shows live. One is in an order, so two are missing. A shipped order stood
    down as already shipped has been answered too: its copy stays counted as sold, and is no longer named."""
    #        label, status, the reason the press sends
    rows = (
        ("shipped, stood down as Already Shipped", "Shipped - In Transit", order_store.CLOSE_SHIPPED_ELSEWHERE),
        ("shipped, Already Sent","Shipped - In Transit", "sold_separately"),
        ("shipped, Shipped by Hand", "Shipped - In Transit", "off_system"),
        ("open, Already Sent", "Pending", "sold_separately"),
    )
    for label, status, reason in rows:
        with _case(checks, f"filled by hand: {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            _open_order(ARTICUNO_SKU, 1, "O-HAND", _from_press(stamp, 0), status)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            send_routes.do_live_check({})
            checks.equal(_banner_send(stamp)["takeable"], 2, f"PRECONDITION ({label}): two copies are missing")
            stood_down = reason == order_store.CLOSE_SHIPPED_ELSEWHERE
            if stood_down:
                checks.equal(_banner_send(stamp).get("sold_unpulled"), 1, f"PRECONDITION ({label}): the copy is named")
                capture_server.do_order_close({"orders": [{"source": "TCGplayer", "number": "O-HAND"}], "reason": reason})
            else:
                capture_server.do_order_fill(
                    {"source": "TCGplayer", "number": "O-HAND", "sku": ARTICUNO_SKU, "count": 1, "reason": reason}
                )
            summary = _banner_send(stamp)
            checks.equal(
                summary["takeable"], 2,
                f"A LINE ANSWERED BY HAND OFFERS NO SOLD COPY BACK ({label}): copies offered back",
            )
            if stood_down:
                checks.equal(summary.get("sold_unpulled") or 0, 0, f"({label}) the answered copy is no longer named")


def _check_shipped_order_taken_back(checks: Checks, cards) -> None:
    """A take back marks no order, so the send still names the copies sold and shipped.

    Four copies are sent. In the first row one shows live and one is in a shipped order, so two
    come back. In the second none shows live, all four come back, and the shipped order is synced
    after that.
    """
    #        label, live, copies ordered, order synced after the take back, copies taken back
    rows = (
        ("part taken back", 1, 1, False, 2),
        ("every copy taken back", 0, 2, True, 4),
    )
    for label, live, ordered, late, back in rows:
        with _case(checks, f"shipped orders, {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})

            def order(stamp=stamp, ordered=ordered) -> None:
                _open_order(ARTICUNO_SKU, ordered, "O-KEPT", _from_press(stamp, 0), "Shipped - In Transit")

            if not late:
                order()
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
            send_routes.do_live_check({})
            checks.equal(_banner_send(stamp)["takeable"], back, f"control: ({label}) copies offered back")
            send_routes.do_take_back(stamp, {"confirm": True})
            if late:
                order()
            summary = _banner_send(stamp)
            checks.equal(summary["state"], "taken_back", f"control: ({label}) the receipt is taken back")
            checks.equal(
                (summary.get("sold_unpulled"), [row["key"] for row in summary.get("sold_unpulled_orders") or ()]),
                (ordered, [order_store.order_key("TCGplayer", "O-KEPT")]),
                f"A TAKE BACK KEEPS THE SHIPPED COPIES NAMED ({label}): the copies and their order",
            )


def _check_shipped_order_rows(checks: Checks, cards) -> None:
    """The screen's way to the orders: one row per shipped order, with what names it."""
    shipped = "Shipped - In Transit"
    for label, orders in (("one order", 1), ("two orders", 2)):
        with _case(checks, f"shipped order rows: {label}"), send_portal() as portal, synced_home():
            stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
            _open_order(ARTICUNO_SKU, 2, "O-NAMED", _from_press(stamp, 1), shipped, "Ada Birch", "Articuno, as ordered")
            # A row reads the receipt's name for the SKU, whether or not the order line has its own.
            if orders == 2:
                _open_order(ARTICUNO_SKU, 1, "O-BARE-LINE", _from_press(stamp, 2), shipped)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            send_routes.do_live_check({})
            sent_as = send_routes._read(send_routes.sends_dir() / stamp)["names"][ARTICUNO_SKU]
            wanted = [
                {"key": order_store.order_key("TCGplayer", "O-NAMED"), "buyer": "Ada Birch",
                 "names": [sent_as], "copies": 2},
                {"key": order_store.order_key("TCGplayer", "O-BARE-LINE"), "buyer": None,
                 "names": [sent_as], "copies": 1},
            ][:orders]
            checks.equal(
                _banner_send(stamp).get("sold_unpulled_orders"), wanted,
                f"THE SEND NAMES THE ORDERS ({label}): key, buyer, card names and copies of each",
            )


def _check_shipped_order_dates(checks: Checks) -> None:
    """A shipped order stored with a date and no time may have been placed after a press that day.

    The press is 1 PM Central on December 18, fixed, so no case depends on when it runs.
    """
    since = clock.parse("2026-12-18T19:00:00+00:00")
    #        number, placed_at, counted as placed since the press
    rows = (
        ("O-DATE-BARE", "2026-12-18", True),
        ("O-DATE-NOON", clock.utc_stamp("2026-12-18"), True),
        ("O-DAY-BEFORE-BARE", "2026-12-17", False),
        ("O-DAY-BEFORE-NOON", clock.utc_stamp("2026-12-17"), False),
        ("O-TIMED-BEFORE", "2026-12-18T18:30:00+00:00", False),
    )
    with _case(checks, "shipped orders: a date and no time"), isolated_home():
        for number, placed_at, _ in rows:
            _open_order(ARTICUNO_SKU, 1, number, placed_at, "Shipped - In Transit")
        counted = {order.number for order, _ in send_routes._reading().shipped_unpulled(ARTICUNO_SKU, since)}
        for number, placed_at, wanted in rows:
            checks.equal(number in counted, wanted, f"A DATE WITH NO TIME ({number}, {placed_at}): counted since the press")


def _check_shipped_order_statements(checks: Checks) -> None:
    """The ledger walks behind the check cost the same statements however many orders hold the SKU."""
    since = clock.parse("2026-12-18T19:00:00+00:00")

    def cost(orders: int) -> Tuple[int, int]:
        with isolated_home():
            for index in range(orders):
                _open_order(ARTICUNO_SKU, 1, f"O-COST-{index}", "2026-12-19T12:00:00+00:00", "Shipped - In Transit")
                _open_order(ARTICUNO_SKU, 1, f"O-OPEN-{index}", "2026-12-19T12:00:00+00:00")
            with _Meter() as shipped:
                named = send_routes._reading().shipped_unpulled(ARTICUNO_SKU, since)
            with _Meter() as still_open:
                owed = Store().read().ledger.open_quantity(ARTICUNO_SKU)
            checks.equal((len(named), owed), (orders, orders), f"control: each walk reads all {orders} orders")
            return shipped.counts["sql"], still_open.counts["sql"]

    with _case(checks, "shipped orders: statement count"):
        few, many = cost(2), cost(40)
        checks.ok(min(few) > 0, "control: the meter sees each walk's statements")
        checks.equal(many[0], few[0], "THE SHIPPED WALK costs the same statements with 2 orders and with 40")
        checks.equal(many[1], few[1], "OPEN_QUANTITY costs the same statements with 2 orders and with 40")


def _newer_sends(count: int) -> None:
    """`count` receipts stamped far ahead, so none can sort before a real press."""
    for index in range(count):
        stamp = f"29990101-{index:06d}-aaaaaa"
        send_routes._write(
            send_routes.sends_dir() / stamp,
            {"stamp": stamp, "kind": "send", "phase": "done", "failure": {"code": "x", "message": "x"},
             "taken_back_at": "2026-09-24T12:00:00+00:00"},
        )


def _check_shipped_order_old_send(checks: Checks, cards) -> None:
    """A send older than the newest `SENDS_SHOWN` stays listed while it names unpulled copies."""
    shipped = "Shipped - In Transit"
    with _case(checks, "shipped orders: an old send"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 4})
        send_routes.do_live_check({})
        summary = _banner_send(stamp)
        checks.equal(
            (summary["state"], summary["takeable"]),
            ("checked", 0),
            "PRECONDITION: every copy was seen live, so the send offers nothing back",
        )
        _newer_sends(send_routes.SENDS_SHOWN)
        # Shipped and owing the SKU, but placed before the press: the send names nothing.
        _open_order(ARTICUNO_SKU, 1, "O-EARLIER", _from_press(stamp, -86400), shipped)
        checks.ok(
            stamp not in [row["stamp"] for row in send_routes.do_sends()["sends"]],
            "control: an old send that names no unpulled copy ages off the list",
        )
        # A LATER READ SHOWS ONE: the three that left were seen live, so they are held, not offered.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        _name, path = send_routes._fetch_live("moved")
        send_routes._reconcile(path, "moved")
        _open_order(ARTICUNO_SKU, 2, "O-LATE", _from_press(stamp, 1), shipped)
        listed = {row["stamp"]: row.get("sold_unpulled") for row in send_routes.do_sends()["sends"]}
        checks.equal(
            listed.get(stamp), 2,
            "AN OLD SEND THAT NAMES UNPULLED COPIES IS STILL LISTED, however many newer sends there are",
        )

        # Past the newest shown, the read walks the ledger: its statements may not follow the shipped orders.
        def statements() -> int:
            with _Meter() as meter:
                send_routes.do_sends()
            return meter.counts["sql"]

        before = statements()
        for number in range(5):
            _open_order(DUNSPARCE_SKU, 1, f"O-MORE-{number}", _from_press(stamp, 1), shipped)
        checks.ok(before > 0, "control: the meter sees the read's statements")
        checks.equal(statements(), before, "FIVE MORE SHIPPED ORDERS ADD NO STATEMENT to the sends read")


# ------------------------------------------------------------ a copy an order has bought is not offered

#: Order dates on either side of any live reading a case takes, so no assert reads the real date.
_ORDERED_BEFORE = "2020-01-01T00:00:00+00:00"
_ORDERED_AFTER = "2099-01-01T00:00:00+00:00"
_IN_TRANSIT = "Shipped - In Transit"
_WAY_ORDER = "O-WAY"


def _bought_run(checks: Checks, live: int):
    """Four Articuno copies in box 3, joined while TCGplayer shows `live` of them."""
    run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 5)), live={ARTICUNO_SKU: live})
    return run_dir


def _bought_row() -> dict:
    return next(row for row in pipeline_routes.do_pipeline_worklist([])["skus"] if row["sku"] == ARTICUNO_SKU)


def _bought_emit(run_dir) -> Tuple[int, str]:
    """The copies `banchi emit` writes for the Articuno, and what it printed. Nothing to add is exit 1."""
    from cli import __main__ as entry

    with quiet() as said:
        entry.main(["emit", str(run_dir.directory)])
    path = run_dir.path(runs.IMPORT_MERGED)
    rows = tcgcsv.read_export(path).rows if path.is_file() else []
    written = sum(int(row[tcgcsv.QUANTITY_COLUMN]) for row in rows if row[tcgcsv.SKU_COLUMN] == ARTICUNO_SKU)
    return written, said.getvalue()


def _bought_send(portal, run_dir, live: int) -> Tuple[int, Optional[str]]:
    """The copies one press sends for the Articuno while the fresh export shows `live`, and the
    refusal's text when the press was refused."""
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
    portal["rows"].clear()
    _, refused = attempt(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
    sent = sum(int(row["AddToQuantity"]) for row in portal["rows"] if row["ProductConditionId"] == ARTICUNO_SKU)
    return sent, None if refused is None else f"{type(refused).__name__}: {refused}"


def check_bought_copies_not_offered(checks: Checks) -> None:
    """A copy an order has bought is never offered for sale again (D273: open orders count as sold).

    Four copies are on hand. A sale lowers TCGplayer's live figure at once, and the card stands in
    its box until it is pulled, so on hand less live offers the sold copy back. Each row of the
    table says what orders stand against the card, and the copies that may still be sent. The
    worklist, `banchi emit`'s file and the send press answer the same figure. No order claims a
    certain copy (D212): copies are counted, none is named.
    """
    checks.note("")
    checks.note("BOUGHT COPIES — a copy an order has bought is not offered again")
    # label, live at TCGplayer, orders (copies, placed at, status), copies to send, copies held for orders
    open_, shipped = "Pending", _IN_TRANSIT
    rows = (
        ("control: no order", 1, (), 3, 0),
        ("an open order before the reading", 1, ((1, _ORDERED_BEFORE, open_),), 2, 1),
        ("control: an open order after the reading is still inside TCGplayer's figure", 1,
         ((1, _ORDERED_AFTER, open_),), 3, 0),
        ("an open order with no time", 1, ((1, None, open_),), 2, 1),
        ("an open order whose time cannot be read", 1, ((1, "soon", open_),), 2, 1),
        ("a shipped order with no pull", 1, ((1, _ORDERED_BEFORE, shipped),), 2, 1),
        ("control: a shipped order after the reading", 1, ((1, _ORDERED_AFTER, shipped),), 3, 0),
        ("a shipped order with no time", 1, ((1, None, shipped),), 2, 1),
        ("control: a canceled order", 1, ((1, _ORDERED_BEFORE, "Canceled"),), 3, 0),
        ("two orders of one card", 1, ((1, _ORDERED_BEFORE, open_), (1, _ORDERED_BEFORE, shipped)), 1, 2),
        ("every copy not at TCGplayer is bought", 1, ((3, _ORDERED_BEFORE, open_),), 0, 3),
        ("more bought than are unsent: never under 0", 1, ((9, _ORDERED_BEFORE, open_),), 0, None),
    )
    for label, live, orders, free, held in rows:
        def place(orders=orders) -> None:
            for number, (copies, placed_at, status) in enumerate(orders, start=1):
                _open_order(ARTICUNO_SKU, copies, f"O-{number}", placed_at, status)

        with _case(checks, f"bought, worklist: {label}"), synced_home():
            _bought_run(checks, live)
            place()
            listing = pipeline_routes.do_pipeline_worklist([])
            row = next(each for each in listing["skus"] if each["sku"] == ARTICUNO_SKU)
            checks.equal(row["add_to_quantity"], free, f"bought, worklist ({label}): copies that can be sent")
            checks.equal(row["on_hand"], 4, f"bought, worklist ({label}): an order takes no card off the shelf")
            checks.equal(
                sum(chip["unsent"] for chip in listing["roster"]), free,
                f"bought, worklist ({label}): the run's own count of copies to send",
            )
            if held is not None:
                checks.equal(row.get("bought", 0), held, f"bought, worklist ({label}): the row's `bought` count")
            if held:
                named = row.get("bought_orders") or []
                checks.equal(
                    (sorted(each["key"] for each in named), sum(each["copies"] for each in named)),
                    (sorted(order_store.order_key("TCGplayer", f"O-{n}") for n in range(1, len(orders) + 1)), held),
                    f"bought, worklist ({label}): the row names the orders that hold the copies",
                )
            if not free:
                reason = str(row.get("nothing_to_add") or "")
                checks.equal(row["at_cap"], True, f"bought, worklist ({label}): the row stands as a row at its limit")
                checks.ok("bought" in reason.lower(), f"bought, worklist ({label}): the reason says bought", reason)
                for stale in ("already at TCGplayer", "has left the box"):
                    checks.ok(stale not in reason, f"bought, worklist ({label}): the reason never says {stale!r}", reason)

        with _case(checks, f"bought, emit: {label}"), synced_home():
            run_dir = _bought_run(checks, live)
            place()
            written, said = _bought_emit(run_dir)
            checks.equal(written, free, f"bought, emit ({label}): copies in the file\n{said}")
            if not free:
                checks.ok("bought" in said.lower(), f"bought, emit ({label}): the left-out card says bought", said)
                for stale in ("already listed or has left the box", "already holds every copy"):
                    checks.ok(stale not in said, f"bought, emit ({label}): never says {stale!r}", said)

        with _case(checks, f"bought, send: {label}"), send_portal() as portal, synced_home():
            run_dir = _bought_run(checks, live)
            place()
            sent, refused = _bought_send(portal, run_dir, live)
            checks.equal(sent, free, f"bought, send ({label}): copies TCGplayer received ({refused})")

    # THE PRESS READS TCGPLAYER AGAIN, so an order placed after the join and before the press is
    # already off the figure the press reads.
    with _case(checks, "bought, send: an order between the join and the press"), send_portal() as portal, synced_home():
        run_dir = _bought_run(checks, 1)
        _open_order(ARTICUNO_SKU, 1, "O-BETWEEN", clock.iso(datetime.now(timezone.utc)), open_)
        sent, refused = _bought_send(portal, run_dir, 1)
        checks.equal(sent, 2, f"bought, send (between): copies TCGplayer received ({refused})")

    _check_bought_ways_out(checks)
    _check_bought_past_pending_send(checks)
    _check_bought_stamp_kept(checks)
    _check_bought_merged(checks)
    _check_bought_empty_reason(checks)
    _check_bought_beside_disputed_read(checks)

    # THE PRICE CHANGE STILL GOES when the orders leave no copy to add.
    with _case(checks, "bought, send: a price change with every copy bought"), send_portal() as portal, synced_home():
        run_dir = _bought_run(checks, 1)
        _open_order(ARTICUNO_SKU, 3, "O-ALL", _ORDERED_BEFORE, open_)
        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU] = corpus.Answer(value="24.00")
        book.write()
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        was = str(next(iter(csv.DictReader(portal["live"].decode("utf-8-sig").splitlines())))[tcgcsv.PRICE_COLUMN])
        _, refused = attempt(lambda: send_routes.do_send({
            "runs": [run_dir.name],
            "confirm": True,
            "prices": [{"sku": ARTICUNO_SKU, "price": "24.00", "was": was}],
        }))
        got = {row["ProductConditionId"]: (row["AddToQuantity"], row["MyPrice"]) for row in portal["rows"]}
        checks.equal(got, {ARTICUNO_SKU: ("0", "24.00")}, f"bought: the price goes with no copy added ({refused})")


def _check_bought_ways_out(checks: Checks) -> None:
    """A wrong hold is lifted by what already exists, at once, and undoing that puts it back."""
    line = {"source": "TCGplayer", "number": _WAY_ORDER, "sku": ARTICUNO_SKU}
    target = {"box": 3, "index": 1}

    def close(reason):
        return (
            lambda: capture_server.do_order_close({"lines": [line], "reason": reason}),
            lambda: capture_server.do_order_close({"lines": [line], "undo": True}),
        )

    def pull():
        with Store().write() as snapshot:  # a pull is recorded against the card's capture id
            snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-1"
        capture_server.do_order_pull({**line, "targets": [dict(target, cid=cid_at(3, 1))]})

    def put_back():
        capture_server.do_order_pull({"undo": True, "targets": [dict(target, cid=cid_at(3, 1))]})

    # label, status, (the act, its undo), after the act: (copies to send, on hand)
    ways = (
        ("cancelled or refunded", "Pending", close(order_store.CLOSE_NOT_SHIPPING), (3, 4)),
        ("shipped elsewhere", _IN_TRANSIT, close(order_store.CLOSE_SHIPPED_ELSEWHERE), (3, 4)),
        ("recorded by hand", "Pending", (
            lambda: capture_server.do_order_fill({**line, "count": 1, "reason": order_store.FILL_OFF_SYSTEM}),
            lambda: capture_server.do_order_fill({**line, "count": 1, "undo": True}),
        ), (3, 4)),
        # The pulled card leaves the shelf, and TCGplayer still holds the one copy it held.
        ("pulled, on an open order", "Pending", (pull, put_back), (2, 3)),
        ("pulled, on a shipped order", _IN_TRANSIT, (pull, put_back), (2, 3)),
    )

    def figures() -> tuple:
        row = _bought_row()
        return row["add_to_quantity"], row["on_hand"], row.get("bought", 0)

    for label, status, (act, undo), (free, on_hand) in ways:
        with _case(checks, f"bought, way out: {label}"), synced_home():
            _bought_run(checks, 1)
            _open_order(ARTICUNO_SKU, 1, _WAY_ORDER, _ORDERED_BEFORE, status)
            checks.equal(figures(), (2, 4, 1), f"bought ({label}): held while the line owes the copy")
            act()
            checks.equal(figures(), (free, on_hand, 0), f"bought ({label}): the count of held copies falls at once")
            undo()
            checks.equal(figures(), (2, 4, 1), f"bought ({label}): undo holds the copy again")

    # THE COPY WAS SENT, so a claim holds it. A line stood down as shipped elsewhere says that the card
    # went out with no pull (D203), so the copy stays counted out. Only a line that is canceled or
    # refunded gives its copy back. `old` is a claim with no first reading, as main wrote it.
    # label, copies sent (all on hand), live before the order, live after it
    for label, sent, shown, left in (
        ("1 sent, 1 live", 1, 1, 0),
        ("3 sent, 3 live", 3, 3, 2),
        ("2 sent, 1 live", 2, 1, 0),
    ):
        for claim, status, reason, free in (
            ("new", "Pending", order_store.CLOSE_SHIPPED_ELSEWHERE, 0),
            ("new", _IN_TRANSIT, order_store.CLOSE_SHIPPED_ELSEWHERE, 0),
            ("old", "Pending", order_store.CLOSE_SHIPPED_ELSEWHERE, 0),
            ("new", "Pending", order_store.CLOSE_NOT_SHIPPING, 1),  # control: the card is still in the box
        ):
            case = f"{label}, {claim} claim, {status}, {reason}"
            with _case(checks, f"bought, a sent copy stood down: {case}"), send_portal() as portal, synced_home():
                run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, sent + 1)), live={ARTICUNO_SKU: 0})
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
                stamp = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]["stamp"]
                _age_receipt(stamp)
                checks.equal(_pushed_count(ARTICUNO_SKU), sent, f"control: ({case}) every copy is sent")
                if claim == "old":
                    with Store().write() as snapshot:
                        snapshot.inventory.listing(ARTICUNO_SKU).first_reading = None

                def read(quantity: int) -> None:
                    moment = clock.iso(datetime.now(timezone.utc))
                    with Store().write() as snapshot:
                        listing = snapshot.inventory.listing(ARTICUNO_SKU)
                        listing.observe_live(quantity, moment)
                        listing.sight(moment)

                read(shown)
                _open_order(ARTICUNO_SKU, 1, _WAY_ORDER, clock.iso(datetime.now(timezone.utc)), status)
                read(left)
                checks.equal(_offered(), 0, f"control: ({case}) nothing is offered while the line owes the copy")
                capture_server.do_order_close({"lines": [line], "reason": reason})
                checks.equal(_offered(), free, f"A STOOD-DOWN SENT COPY ({case}): copies offered")
                # A press that would repeat the first one row for row is refused for that, so one copy sends none.
                if sent > 1:
                    went, refused = _bought_send(portal, run_dir, left)
                    checks.equal(went, free, f"A STOOD-DOWN SENT COPY ({case}): copies the next press sends ({refused})")

    # ONE SALE IS TAKEN OFF ONCE: a card marked sold by hand is the shipped order's own copy.
    with _case(checks, "bought: a shipped copy marked sold by hand"), synced_home():
        _bought_run(checks, 1)
        _open_order(ARTICUNO_SKU, 1, _WAY_ORDER, _ORDERED_BEFORE, _IN_TRANSIT)
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        checks.equal(figures(), (2, 3, 0), "bought: a copy marked sold by hand is taken off once, neither held nor offered twice")


def _emit_said(*run_dirs, flags=()) -> Tuple[int, str]:
    """`banchi emit` over `run_dirs`: its exit code and what it printed."""
    from cli import __main__ as entry

    with quiet() as said:
        code = entry.main(["emit", *[str(one.directory) for one in run_dirs], *flags])
    return code, said.getvalue()


def _pushed_at() -> Optional[str]:
    return getattr(Store().read().inventory.listings[ARTICUNO_SKU], "pushed_at", None)


def _set_pushed_at(moment: str) -> None:
    with Store().write() as snapshot:
        snapshot.inventory.listing(ARTICUNO_SKU).pushed_at = moment


def _offered() -> int:
    """The Articuno copies the worklist offers. A run with nothing left to send draws no row."""
    rows = pipeline_routes.do_pipeline_worklist([])["skus"]
    return sum(row["add_to_quantity"] for row in rows if row["sku"] == ARTICUNO_SKU)


def _check_bought_past_pending_send(checks: Checks) -> None:
    """Copies sent and not yet seen live stay counted out past orders older than the send. Only an
    order placed since the claim's oldest send can have bought one of them."""
    for label, flags in (("with --cap", ("--cap", "4")), ("without --cap", ())):
        with _case(checks, f"bought, a send not yet seen live, {label}"), synced_home():
            run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 9)), live={ARTICUNO_SKU: 0})
            _emit_said(run_dir, flags=("--cap", "4"))
            checks.equal(_pushed_count(ARTICUNO_SKU), 4, f"control: ({label}) four copies are sent")
            checks.equal(_offered(), 4, f"control: ({label}) the other four are offered")
            for number in range(1, 5):
                _open_order(ARTICUNO_SKU, 1, f"O-OLD-{number}", _ORDERED_BEFORE, "Shipped - Delivered")
            checks.equal(_offered(), 0, f"SENT COPIES STAY OUT ({label}): the worklist offers none of the bought four")
            _, said = _emit_said(run_dir, flags=flags)
            checks.equal(
                _pushed_count(ARTICUNO_SKU), 4,
                f"SENT COPIES STAY OUT ({label}): older orders add nothing to the next file\n{said}",
            )

    with _case(checks, "bought: an order placed since the send"), synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 9)), live={ARTICUNO_SKU: 0})
        _emit_said(run_dir, flags=("--cap", "4"))
        # Placed at the send itself, and TCGplayer is then read at 3 of the 4: one sold.
        _open_order(ARTICUNO_SKU, 1, "O-SINCE", _pushed_at() or clock.iso(datetime.now(timezone.utc)))
        with Store().write() as snapshot:
            snapshot.inventory.listing(ARTICUNO_SKU).set(master.LIVE, 3)
        row = _bought_row()
        checks.equal(
            (row["add_to_quantity"], row.get("bought", 0)), (4, 1),
            "AN ORDER PLACED SINCE THE SEND IS TAKEN OFF ONCE: not from the copies out and again as bought",
        )

    def figures() -> tuple:
        """The copies offered and held as bought. A card with nothing left to send draws no row."""
        rows = pipeline_routes.do_pipeline_worklist([])["skus"]
        return _offered(), sum(row.get("bought", 0) for row in rows if row["sku"] == ARTICUNO_SKU)

    def read_live(quantity: int) -> None:
        with Store().write() as snapshot:
            snapshot.inventory.listing(ARTICUNO_SKU).set(master.LIVE, quantity)

    first_send, ordered = "2021-01-01T00:00:00+00:00", "2022-01-01T00:00:00+00:00"

    # FOUR SENT, ONE OF THEM SOLD, THEN ONE MORE SENT. Six copies: four are at TCGplayer, one is
    # bought and one was never sent.
    with _case(checks, "bought: an order placed between two sends"), synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 7)), live={ARTICUNO_SKU: 0})
        _emit_said(run_dir, flags=("--cap", "4"))
        _set_pushed_at(first_send)
        _open_order(ARTICUNO_SKU, 1, "O-BETWEEN-SENDS", ordered)
        read_live(3)
        _, said = _emit_said(run_dir, flags=("--cap", "4"))
        checks.equal(_pushed_count(ARTICUNO_SKU), 5, f"control: the second send carries one copy\n{said}")
        checks.equal(_pushed_at(), first_send, "A SECOND SEND LEAVES THE STAMP of the oldest copy claimed")
        read_live(4)
        checks.equal(figures(), (1, 1), "AN ORDER OLDER THAN THE LAST SEND is taken off once: one copy was never sent")

    # A STORED CLAIM WITH NO SEND STAMP is dated by the first time the SKU was seen live. With
    # neither time, no order can be shown to have bought a copy of it, so the claim stays whole.
    for label, seen, wanted in (
        ("seen live before the order", first_send, (1, 1)),
        ("control: never seen live", None, (0, 1)),
    ):
        with _case(checks, f"bought, a claim with no send stamp: {label}"), synced_home():
            run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 7)), live={ARTICUNO_SKU: 0})
            with Store().write() as snapshot:
                listing = snapshot.inventory.listing(ARTICUNO_SKU)
                listing.set(master.PUSHED, 5)
                listing.set(master.LIVE, 4)
                listing.pushed_at = None
                listing.first_seen_live = seen
            _open_order(ARTICUNO_SKU, 1, "O-NO-STAMP", ordered)
            checks.equal(figures(), wanted, f"A CLAIM WITH NO STAMP ({label}): copies offered and held as bought")
            if wanted[0]:
                _, said = _emit_said(run_dir)
                checks.equal(_pushed_count(ARTICUNO_SKU), 6, f"control: the send carries the one copy\n{said}")
                checks.equal(_pushed_at(), None, "A SEND ON A CLAIM WITH NO STAMP does not date the older copies")

    # AN OLD CLAIM WITH NO FIRST READING, AND ITS ORDER LINE CLOSED. Six copies, five sent, four live,
    # one owed. Closing the line frees the order's copy. A card sold by hand before the close is that
    # line's card, so it is taken off once and nothing more is freed.
    for label, marked, wanted in (
        ("nothing sold", 0, (2, 0)),
        ("control: its card sold by hand before the close", 1, (1, 0)),
    ):
        with _case(checks, f"bought, an old claim, its line closed: {label}"), synced_home():
            _bought_seam(checks, _articuno_cards(range(1, 7)), live={ARTICUNO_SKU: 0})
            with Store().write() as snapshot:
                listing = snapshot.inventory.listing(ARTICUNO_SKU)
                listing.set(master.PUSHED, 5)
                listing.set(master.LIVE, 4)
                listing.pushed_at = first_send
            _open_order(ARTICUNO_SKU, 1, "O-OLD-CLAIM", ordered)
            if marked:
                capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
            else:
                checks.equal(figures(), (1, 1), f"control: ({label}) one copy is held while the line is open")
            capture_server.do_order_close({
                "lines": [{"source": "TCGplayer", "number": "O-OLD-CLAIM", "sku": ARTICUNO_SKU}],
                "reason": order_store.CLOSE_NOT_SHIPPING,
            })
            checks.equal(figures(), wanted, f"A CLOSED LINE ON AN OLD CLAIM ({label}): copies offered and held")


def _check_bought_stamp_kept(checks: Checks) -> None:
    """Putting a claim back is not a send: a release undo and Rehold leave `pushed_at` as it was, so
    an order placed since the send still counts as placed since it."""
    sent, since = "2021-01-01T00:00:00+00:00", "2022-01-01T00:00:00+00:00"

    with _case(checks, "bought: a release undo keeps the send stamp"), synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 9)), live={ARTICUNO_SKU: 0})
        _emit_said(run_dir, flags=("--cap", "4"))
        _set_pushed_at(sent)
        _open_order(ARTICUNO_SKU, 1, "O-SINCE", since)
        before = _bought_row()["add_to_quantity"]
        with Store().write() as snapshot:
            released = snapshot.inventory.listing(ARTICUNO_SKU).release(1)
            capture_server._give_back_listing(snapshot.inventory, ARTICUNO_SKU, None, released)
        checks.equal(_pushed_count(ARTICUNO_SKU), 4, "control: the undo puts the released copy back")
        checks.equal(_pushed_at(), sent, "A RELEASE UNDO LEAVES THE SEND STAMP as it was")
        checks.equal(_bought_row()["add_to_quantity"], before, "A RELEASE UNDO gives the same copies to send")

    with _case(checks, "bought: Rehold keeps the send stamp"), send_portal() as portal, synced_home():
        _held_sku_fixture(checks, portal)
        _set_pushed_at(sent)
        unhold = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        send_routes.do_rehold(
            ARTICUNO_SKU, {"confirm": True, "copies": unhold["unheld"], "pushed": unhold["pushed"]}
        )
        checks.equal(_held(ARTICUNO_SKU), 1, "control: Rehold holds the copy again")
        checks.equal(_pushed_at(), sent, "REHOLD LEAVES THE SEND STAMP as it was")


def _two_box_runs(checks: Checks):
    """Two runs that each hold two Articuno copies, in boxes 3 and 4."""
    return [
        _bought_seam(checks, [(box, index, "Articuno", "161", None) for index in (1, 2)], live={ARTICUNO_SKU: 0})[0]
        for box in (3, 4)
    ]


def _check_bought_merged(checks: Checks) -> None:
    """The send of several runs takes the bought copies off too."""
    for label, ordered, wanted in (("control: no order", 0, 4), ("one copy bought", 1, 3)):
        with _case(checks, f"bought, merged send: {label}"), synced_home():
            run_dirs = _two_box_runs(checks)
            if ordered:
                _open_order(ARTICUNO_SKU, ordered, "O-MERGED", _ORDERED_BEFORE)
            _, said = _emit_said(*run_dirs)
            checks.equal(
                _pushed_count(ARTICUNO_SKU), wanted,
                f"TWO RUNS HOLD ONE CARD ({label}): copies in the one file\n{said}",
            )


def _check_bought_empty_reason(checks: Checks) -> None:
    """A send left empty because orders bought the copies says so, on the command line and at the
    press. TCGplayer holds none of these copies and nothing is held back."""
    line = "orders have bought the copies that could be sent of 1 card"
    sentence = "Orders have bought the copies that could be sent of 1 card ("
    for label, runs_of in (("one run", 1), ("two runs", 2)):
        with _case(checks, f"bought, empty emit: {label}"), synced_home():
            if runs_of == 1:
                run_dirs = [_bought_run(checks, 0)]
            else:
                run_dirs = _two_box_runs(checks)
            _open_order(ARTICUNO_SKU, 4, "O-ALL", _ORDERED_BEFORE)
            code, said = _emit_said(*run_dirs)
            checks.ok(code == 1 and line in said, f"AN EMPTY EMIT SAYS ORDERS BOUGHT THE COPIES ({label})", said)

    cards = _articuno_cards(range(1, 5))
    rows = (
        ("only bought cards", cards, None, "nothing_to_send"),
        ("a bought card and an unpriced card", cards + [(3, 5, "Dunsparce", "120", "normal")],
         {DUNSPARCE_SKU: ""}, "needs_price"),
    )
    for label, held, market, code in rows:
        with _case(checks, f"bought, empty press: {label}"), send_portal() as portal, synced_home():
            run_dir, _ = _bought_seam(checks, held, live={ARTICUNO_SKU: 0}, market=market)
            _open_order(ARTICUNO_SKU, 4, "O-ALL", _ORDERED_BEFORE)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            _, refused = attempt(lambda name=run_dir.name: send_routes.do_send({"runs": [name], "confirm": True}))
            said = str(refused)
            empty = (getattr(refused, "data", None) or {}).get("empty") or {}
            checks.equal(getattr(refused, "code", None), code, f"AN EMPTY PRESS ({label}): the code")
            checks.ok(sentence in said, f"AN EMPTY PRESS ({label}): says orders bought the copies", said)
            checks.ok(
                "already at TCGplayer" not in said and "Every card on this list needs a price" not in said,
                f"AN EMPTY PRESS ({label}): states no false reason", said,
            )
            checks.equal(
                (empty.get("bought"), len(empty.get("bought_names") or [])), (1, 1),
                f"AN EMPTY PRESS ({label}): the figures the title is worded from",
            )


def _check_bought_beside_disputed_read(checks: Checks) -> None:
    """One copy held back for a disputed read and one bought by an open order, and nothing else on
    hand: the two holds count apart, and neither copy goes. Answered in Review as another listing, the
    held copy leaves the product, and what stays is bought."""
    with _case(checks, "bought, beside a disputed read"), send_portal() as portal, synced_home():
        run_dir, _ = _bought_seam(
            checks, [(3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal")],
            live={DUNSPARCE_SKU: 0},
        )
        with Store().write() as snapshot:
            snapshot.inventory.record_identification(
                master.position_key(3, 2), name="Charizard", number="4", printed_total="102", confidence="high",
            )
            snapshot.inventory.cards[master.position_key(3, 2)].run = run_dir.name  # the correction reads its export
        _open_order(DUNSPARCE_SKU, 1, "O-DISPUTED", _ORDERED_BEFORE)
        portal["live"] = _live_export_bytes({DUNSPARCE_SKU: 0, DUNSPARCE_REVERSE_SKU: 0})

        def row() -> dict:
            rows = pipeline_routes.do_pipeline_worklist([])["skus"]
            return next((each for each in rows if each["sku"] == DUNSPARCE_SKU), {})

        def figures() -> tuple:
            now = row()
            return tuple(now.get(key) for key in (
                "on_hand", "add_to_quantity", "nothing_to_add", "held_for_read_copies", "bought",
            ))

        heading = "Held back: a name read from a photo does not match its card."
        checks.equal(figures(), (2, 0, f"{heading} Press Send to put each held card in Review.", 1, 1),
                     "BESIDE A DISPUTED READ: one held copy and one bought copy, under the hold's heading")
        attempt(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        checks.equal(
            [each["AddToQuantity"] for each in portal["rows"] if each["ProductConditionId"] == DUNSPARCE_SKU
             and each["AddToQuantity"] != "0"], [], "BESIDE A DISPUTED READ: the file of a send writes no copy",
        )
        checks.equal(figures(), (2, 0, f"{heading} Answer each held card in Review.", 1, 1),
                     "BESIDE A DISPUTED READ: the send put the held copy in Review")
        capture_server.do_correct_answer(3, 2, {"sku": DUNSPARCE_REVERSE_SKU, "cid": cid_at(3, 2)})
        checks.equal(figures(), (1, 0, sendguard.ALL_BOUGHT, 0, 1),
                     "BESIDE A SETTLED READ: orders bought every copy that could be sent")


def _captured_at(stamp: Optional[str] = "2019-01-01T00:00:00+00:00", indexes=None) -> None:
    """Date the copies' capture. An order holds no copy captured after it was placed, so a case whose
    orders are old dates its cards before them."""
    with Store().write() as snapshot:
        for key, card in list(snapshot.inventory.cards.items()):
            if indexes is None or card.index in indexes:
                snapshot.inventory.cards[key].captured_at = stamp


def _bought_seam(checks: Checks, cards, **kwargs):
    """`seam_run`, with every card captured before every order these cases place."""
    built = seam_run(checks, cards, **kwargs)
    _captured_at()
    return built


def _set_live(quantity: int) -> None:
    with Store().write() as snapshot:
        snapshot.inventory.listing(ARTICUNO_SKU).set(master.LIVE, quantity)


def _figures() -> tuple:
    """The Articuno copies the worklist offers and holds as bought."""
    rows = pipeline_routes.do_pipeline_worklist([])["skus"]
    return _offered(), sum(row.get("bought", 0) for row in rows if row["sku"] == ARTICUNO_SKU)


def check_bought_money_points(checks: Checks) -> None:
    """Three ways a copy was written for TCGplayer twice. Each needs a copy listed outside this
    Mac, or an order older than the send, which the model of the shelf does not draw."""
    checks.note("")
    checks.note("BOUGHT COPIES, THE MONEY POINTS: no copy goes out twice")

    # A PULL FOR AN ORDER DATED ON THE READING'S OWN DAY. The order has a date and no time, so the reading
    # of two live may already show its sale: it is not taken off that reading again. An order dated after
    # the reading cannot be in it, so its pull leaves the live figure and the offer is two.
    for label, ordered, wanted in (
        ("dated on the day of the reading", "2031-05-05", 1),
        ("control: dated after the reading", "2031-05-06", 2),
    ):
        with _case(checks, f"bought, a pull for an order with a date alone, {label}"), synced_home():
            _bought_seam(checks, _articuno_cards(range(1, 5)), live={ARTICUNO_SKU: 2})
            with Store().write() as snapshot:  # a pull is recorded against the card's capture id
                snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-dated"
                listing = snapshot.inventory.listing(ARTICUNO_SKU)
                listing.observe_live(2, "2031-05-05T12:00:00+00:00")
                listing.sight("2031-05-05T12:00:00+00:00")
            _open_order(ARTICUNO_SKU, 1, "O-DATED", ordered)
            capture_server.do_order_pull({
                "source": "TCGplayer", "number": "O-DATED", "sku": ARTICUNO_SKU,
                "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
            })
            checks.equal(_offered(), wanted, f"A PULL OF A DATE-ONLY ORDER ({label}): copies offered")

    # A CLAIM WITH NO FIRST READING: one copy sent, two copies then sold by hand, two more sent. The second
    # sale was made before the later send, so it takes none of its copies: two of three on hand are out.
    with _case(checks, "bought, an old claim with sales before a later send"), synced_home():
        _bought_seam(checks, _articuno_cards(range(1, 6)), live={ARTICUNO_SKU: 0})
        with Store().write() as snapshot:
            for index in (1, 2):
                snapshot.inventory.set_state(master.position_key(3, index), master.SOLD)
                snapshot.inventory.cards[master.position_key(3, index)].state_at = "2022-01-01T00:00:00+00:00"
            listing = snapshot.inventory.listing(ARTICUNO_SKU)
            listing.bump(master.PUSHED, 3)
            listing.pushed_at, listing.first_reading = "2021-01-01T00:00:00+00:00", None
            listing.later_sends = [["2023-01-01T00:00:00+00:00", 2, "s-later", 0, None]]
        checks.equal(_offered(), 1, "AN OLD SALE CANCELS NO COPY OF A LATER SEND: copies offered")

    # Five on hand. A shipped order older than the send, two copies sent and not read live, a reading
    # of nothing, then Mark Sold by hand: the mark is that order's card. Two are free.
    for label, since, wanted in (
        ("the order is older than the send", False, 2),
        ("control: the order is placed since the send", True, 3),
    ):
        with _case(checks, f"bought, a hand mark after a reading of nothing: {label}"), synced_home():
            run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 6)), live={ARTICUNO_SKU: 0})
            if not since:
                _open_order(ARTICUNO_SKU, 1, "O-MARK", _ORDERED_BEFORE, _IN_TRANSIT)
            _emit_said(run_dir, flags=("--cap", "2"))
            checks.equal(_pushed_count(ARTICUNO_SKU), 2, f"control: two copies are sent ({label})")
            if since:
                _open_order(ARTICUNO_SKU, 1, "O-MARK", _pushed_at(), _IN_TRANSIT)
            _set_live(0)
            capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
            checks.equal(_figures(), (wanted, 0), f"A HAND MARK AFTER A READING OF NOTHING ({label}): copies offered")

    # Five on hand, one listed outside this Mac, three sent and not read live. A buyer takes the live
    # one: TCGplayer then shows nothing, and the three are still coming. One is free.
    with _case(checks, "bought: an order takes a live copy, never a copy still on its way"), synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 6)), live={ARTICUNO_SKU: 1})
        _emit_said(run_dir, flags=("--cap", "4"))
        checks.equal(_pushed_count(ARTICUNO_SKU), 3, "control: three copies are sent beside the one live")
        _open_order(ARTICUNO_SKU, 1, "O-LIVE", _pushed_at())
        _set_live(0)
        checks.equal(_figures(), (1, 1), "A READING OF NOTHING KEEPS THE CLAIM: one copy is offered, one held")

    # Four on hand, one listed outside this Mac, three in the first Download. Its buyer comes before
    # the second Download, which must write none of the three again.
    with _case(checks, "bought: two Downloads one after the other"), send_portal() as portal, synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 5)), live={ARTICUNO_SKU: 1})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        send_routes.do_send({"runs": [run_dir.name], "download": True})
        checks.equal(_pushed_count(ARTICUNO_SKU), 3, "control: the first Download writes three copies")
        _open_order(ARTICUNO_SKU, 1, "O-BETWEEN-DOWNLOADS", _pushed_at())
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        _, refused = attempt(lambda: send_routes.do_send({"runs": [run_dir.name], "download": True}))
        checks.equal(
            _pushed_count(ARTICUNO_SKU), 3,
            f"A SECOND DOWNLOAD WRITES NO COPY THE FIRST ONE WROTE ({refused})",
        )

    # Copies listed outside this Mac, then the first send, then orders that buy the listed ones. The
    # reading still shows a listed one, and the sent ones are on their way: none of them is free.
    for label, on_hand, beside, cap, ordered, reading, wanted in (
        ("two listed, two sent, one sold", 5, 2, 4, 1, 1, (1, 1)),
        ("two listed, three sent, one sold", 6, 2, 5, 1, 1, (1, 1)),
        ("three listed, two sent, two sold", 7, 3, 5, 2, 1, (2, 2)),
        ("control: one listed and sold, the reading shows nothing", 5, 1, 4, 1, 0, (1, 1)),
    ):
        with _case(checks, f"bought, the first send: {label}"), synced_home():
            run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, on_hand + 1)), live={ARTICUNO_SKU: beside})
            _emit_said(run_dir, flags=("--cap", str(cap)))
            checks.equal(_pushed_count(ARTICUNO_SKU), cap - beside, f"control: the send goes out ({label})")
            for number in range(1, ordered + 1):
                _open_order(ARTICUNO_SKU, 1, f"O-FIRST-{number}", _pushed_at())
            with Store().write() as snapshot:
                snapshot.inventory.listing(ARTICUNO_SKU).observe_live(reading, clock.iso(datetime.now(timezone.utc)))
            checks.equal(
                _figures(), wanted,
                f"THE FIRST SEND COUNTS WHAT WAS LIVE BESIDE IT ({label}): copies offered and held",
            )

    # A later send that is taken back gives up its own record, and an older order takes from the
    # claim again.
    with _case(checks, "bought: a later send taken back"), synced_home():
        run_dir, _ = _bought_seam(checks, _articuno_cards(range(1, 7)), live={ARTICUNO_SKU: 0})
        _emit_said(run_dir, flags=("--cap", "4"))
        _set_pushed_at("2021-01-01T00:00:00+00:00")
        _open_order(ARTICUNO_SKU, 1, "O-BEFORE-LATER", "2022-01-01T00:00:00+00:00")
        _set_live(3)
        with Store().write() as snapshot:
            listing = snapshot.inventory.listing(ARTICUNO_SKU)
            push, unpush = getattr(listing, "push", None), getattr(listing, "unpush", None)
            if push is not None and unpush is not None:
                push(1, "later")
                unpush(1, "later")
        checks.equal(_pushed_count(ARTICUNO_SKU), 4, "control: the later send is taken back")
        checks.equal(_figures(), (2, 1), "A LATER SEND TAKEN BACK leaves the older order its copy of the claim")

    # The same through the Take Back press. A send of two, an order that buys one of them, then a send of
    # three: TCGplayer shows the first send's other copy and none of the second's. Five on hand, one
    # live and one owed, so three are free once the second send is taken back.
    with _case(checks, "bought, Take Back: the later of two sends"), send_portal() as portal, synced_home():
        first = _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
        # The first press and its order are dated in the past, so the second press is surely after both.
        directory = send_routes.sends_dir() / first
        record = send_routes._read(directory)
        record["at"] = "2021-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        _set_pushed_at("2021-01-01T00:00:00+00:00")
        _open_order(ARTICUNO_SKU, 1, "O-BACK", "2022-01-01T00:00:00+00:00")
        # THREE COPIES IN THE SECOND SEND: a file with the first one's rows is refused as a double send.
        second = [(4, index, "Articuno", "161", None) for index in (1, 2, 3)]
        stamp = _press_and_age(checks, portal, second, {ARTICUNO_SKU: 1})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["takeable"], 3, "control: the second send's copies are offered back")
        send_routes.do_take_back(stamp, {"confirm": True})
        checks.equal(_offered(), 3, "AFTER A TAKE BACK the copies Pricing offers are the truth")

    # THE SEND TAKEN BACK IS THE ONE AN ORDER BOUGHT FROM SINCE. Two sends, the first all live. The
    # order is placed after the second, and TCGplayer then shows the first alone: one copy of the
    # second sold, two never arrived. Only those two come back, and two of five are free.
    with _case(checks, "bought, Take Back: the send an order has bought from since"), send_portal() as portal, synced_home():
        _press_and_age(checks, portal, _articuno_cards(range(1, 3)), {ARTICUNO_SKU: 0})
        second = [(4, index, "Articuno", "161", None) for index in (1, 2, 3)]
        stamp = _press_and_age(checks, portal, second, {ARTICUNO_SKU: 2})
        # PLACED AT THE SECOND SEND'S OWN MOMENT, so before the check reads and after the copies went:
        # a second past the receipt's press falls on either side of them as the run is slow or fast.
        _open_order(ARTICUNO_SKU, 1, "O-BOUGHT-SINCE", Store().read().inventory.listing(ARTICUNO_SKU).later_sends[-1][0])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2})
        send_routes.do_live_check({})
        checks.equal(_banner_send(stamp)["takeable"], 2, "THE SOLD COPY IS NOT OFFERED BACK: two never arrived")
        moved = send_routes.do_take_back(stamp, {"confirm": True})["moved"]
        checks.equal((moved, _offered()), (2, 2), "TAKE BACK OF A SEND BOUGHT FROM SINCE: copies moved, then offered")

    # AN ORDER OLDER THAN THE SEND THAT SYNCS AFTER IT. Its copy takes from the shelf alone, so two of
    # the three sent copies are all that the shelf leaves. A second press brings back the third.
    with _case(checks, "bought, Take Back: an older order synced after the send"), send_portal() as portal, synced_home():
        stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
        _open_order(ARTICUNO_SKU, 1, "O-LATE-SYNC", _from_press(stamp, -86400))
        send_routes.do_live_check({})
        offered_back = _banner_send(stamp)["takeable"]
        moved = send_routes.do_take_back(stamp, {"confirm": True})["moved"]
        checks.equal(
            (offered_back, moved, _banner_send(stamp)["takeable"], _offered()), (2, 2, 1, 1),
            "NO PRESS OFFERS MORE THAN THE SHELF LEAVES: offered back, moved, still offered back, free to send",
        )
        moved = send_routes.do_take_back(stamp, {"confirm": True})["moved"]
        checks.equal((moved, _offered()), (1, 2), "THE SECOND PRESS BRINGS BACK THE REST: moved, free to send")

    # A DELETED BOX TAKES ITS PULLED CARD'S RECORD, NOT ITS SALE. The order is older than the send, so
    # its card takes nothing off the claim, before the box is deleted and after.
    with _case(checks, "bought: a box with a pulled card is deleted"), synced_home():
        cards = _articuno_cards([1]) + [(4, index, "Articuno", "161", None) for index in range(1, 5)]
        run_dir, _ = _bought_seam(checks, cards, live={ARTICUNO_SKU: 1})
        _open_order(ARTICUNO_SKU, 1, "O-BOX", _ORDERED_BEFORE)
        _emit_said(run_dir)
        checks.equal(_pushed_count(ARTICUNO_SKU), 3, "control: three copies are sent beside the one live and the one owed")
        with Store().write() as snapshot:  # a pull is recorded against the card's capture id
            snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-box"
        capture_server.do_order_pull({
            "source": "TCGplayer", "number": "O-BOX", "sku": ARTICUNO_SKU,
            "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
        })
        checks.equal(_offered(), 0, "control: with the card pulled, no copy is free")
        capture_server.do_delete_box(3)
        checks.equal(_offered(), 0, "A BOX DELETE GIVES BACK NO COPY that the order took")

    # THE SAME CARD, PULLED BEFORE THE SEND. Its sale is older than the send, so it stands for no later
    # one: the listed copy sold by hand afterwards comes off the claim, its box deleted or not. Four cards
    # are left, three listed, and one is free.
    with _case(checks, "bought: a later hand sale after an older pulled card's box is deleted"), synced_home():
        cards = _articuno_cards([1]) + [(4, index, "Articuno", "161", None) for index in range(1, 5)]
        cards += [(5, 1, "Articuno", "161", None)]
        run_dir, _ = _bought_seam(checks, cards, live={ARTICUNO_SKU: 1})
        _open_order(ARTICUNO_SKU, 1, "O-OLD-PULL", _ORDERED_BEFORE)
        with Store().write() as snapshot:  # a pull is recorded against the card's capture id
            snapshot.inventory.cards[master.position_key(3, 1)].capture_id = "pulled-old"
        capture_server.do_order_pull({
            "source": "TCGplayer", "number": "O-OLD-PULL", "sku": ARTICUNO_SKU,
            "targets": [{"box": 3, "index": 1, "cid": cid_at(3, 1)}],
        })
        _emit_said(run_dir, flags=("--cap", "4"))
        checks.equal(
            (_pushed_count(ARTICUNO_SKU), _offered()), (3, 1),
            "control: three copies are sent beside the one live, and one is free",
        )
        capture_server.do_delete_box(3)
        capture_server.do_mark_sold(5, 1, {"cid": cid_at(5, 1)})
        capture_server.do_delete_box(5)
        checks.equal(_offered(), 1, "A HAND SALE AFTER AN OLD PULL COMES OFF THE CLAIM: copies offered")

    _check_bought_claim_moves(checks)


def _check_bought_claim_moves(checks: Checks) -> None:
    """Copies that leave the claim by no sale (Unhold, a take-off, a release) or return to it move the
    live figure that each later send recorded."""

    def two_sends(portal, first: int, second: int, beside: int = 0) -> str:
        """A send of `first` copies, seen live. Then `beside` more listed outside this Mac, and a run of
        `second` cards. Returns the second send's stamp."""
        _press_and_age(checks, portal, _articuno_cards(range(1, first + 1)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: first})
        send_routes.do_live_check({})
        cards = [(4, index, "Articuno", "161", None) for index in range(1, second + 1)]
        return _press_and_age(checks, portal, cards, {ARTICUNO_SKU: first + beside})

    def reads(portal, live: int) -> None:
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: live})
        send_routes.do_live_check({"force": True})

    # Every copy lands, then `removed` are taken off TCGplayer by hand. Unhold frees exactly those.
    for label, first, second, removed in (
        ("fewer than the first send", 2, 3, 1),
        ("more than the first send holds", 1, 3, 2),
    ):
        with _case(checks, f"bought, Unhold after a later send: {label}"), send_portal() as portal, synced_home():
            two_sends(portal, first, second)
            reads(portal, first + second)
            reads(portal, first + second - removed)
            checks.equal((_held(ARTICUNO_SKU), _offered()), (removed, 0), f"control: ({label}) the copies are held")
            send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
            checks.equal(_offered(), removed, f"AFTER UNHOLD ({label}) the copies freed can be sent")

    with _case(checks, "bought: a take-off settles after a later send"), send_portal() as portal, synced_home():
        two_sends(portal, 2, 3)
        reads(portal, 5)
        stamp = _press_and_age(
            checks, portal, [(5, 1, "Dunsparce", "120", "normal")], {ARTICUNO_SKU: 5, DUNSPARCE_SKU: 0}
        )
        # The take-off is what its emit would have written as a negative row, recorded here.
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["taken_off"] = {ARTICUNO_SKU: 1}
        send_routes._write(directory, record)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 4, DUNSPARCE_SKU: 1})
        send_routes.do_live_check({"force": True})
        checks.equal(_pushed_count(ARTICUNO_SKU), 4, "control: the take-off settled")
        checks.equal(_offered(), 1, "AFTER A TAKE-OFF SETTLES the copy taken off can be sent")

    # One copy listed outside this Mac, so the second send's live figure is above the first send's own
    # copies. Unhold frees one, and Rehold holds it again.
    with _case(checks, "bought: Unhold, then Rehold, beside outside stock"), send_portal() as portal, synced_home():
        two_sends(portal, 2, 3, beside=2)
        checks.equal(_pushed_count(ARTICUNO_SKU), 3, "control: the second send carries one copy")
        reads(portal, 5)
        reads(portal, 2)
        checks.equal((_held(ARTICUNO_SKU), _offered()), (1, 0), "control: one copy is held")
        unhold = send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        checks.equal(_offered(), 1, "AFTER UNHOLD the copy removed by hand can be sent")
        send_routes.do_rehold(ARTICUNO_SKU, {"confirm": True, "copies": unhold["unheld"], "pushed": unhold["pushed"]})
        checks.equal((_held(ARTICUNO_SKU), _offered()), (1, 0), "REHOLD PUTS THE CLAIM BACK: the held copy is not offered")

    # A send pressed while a copy is held, beside two listed outside this Mac. The held copy is in the
    # claim, so Unhold then lowers the live figure that send recorded to what TCGplayer showed.
    with _case(checks, "bought: a send pressed while a copy is held"), send_portal() as portal, synced_home():
        _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3})
        send_routes.do_live_check({})
        reads(portal, 2)
        checks.equal(_held(ARTICUNO_SKU), 1, "control: one copy is held before the second send")
        cards = [(4, index, "Articuno", "161", None) for index in (1, 2, 3)]
        _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 4})
        checks.equal(_pushed_count(ARTICUNO_SKU), 5, "control: the second send carries two copies")
        send_routes.do_unhold(ARTICUNO_SKU, {"confirm": True})
        _set_live(3)  # a later reading, and it does not show the second send yet
        checks.equal(_offered(), 0, "A SEND PRESSED WHILE A COPY IS HELD: after Unhold no copy goes out twice")

    # The same stock, and a release: the copy the box cannot cover leaves the claim, and its undo returns.
    with _case(checks, "bought: a release and its undo beside outside stock"), send_portal() as portal, synced_home():
        two_sends(portal, 2, 3, beside=2)
        reads(portal, 5)
        _set_live(2)  # a later reading shows fewer live
        checks.equal(_offered(), 0, "control: the claim still counts every copy sent")
        with Store().write() as snapshot:
            released = snapshot.inventory.listing(ARTICUNO_SKU).release(1)
        checks.equal(_offered(), 1, "AFTER A RELEASE the copy released can be sent")
        with Store().write() as snapshot:
            capture_server._give_back_listing(snapshot.inventory, ARTICUNO_SKU, None, released)
        checks.equal(_offered(), 0, "A RELEASE UNDO PUTS THE CLAIM BACK")


def check_bought_rows_and_capture(checks: Checks) -> None:
    """A card with every free copy bought keeps a row under the bought heading. A shipped order's hold
    ends with the capture time: it cannot have sent a card captured after it was seen shipped."""
    checks.note("")
    checks.note("BOUGHT COPIES, ITS ROW AND THE CAPTURE TIME")
    for label, on_hand, live in (("two on hand, none listed", 2, 0), ("three on hand, one listed", 3, 1)):
        for where in ("in the run", "in no run"):
            with _case(checks, f"bought, row: {label}, copies {where}"), synced_home():
                _bought_seam(checks, _articuno_cards(range(1, on_hand + 1)), live={ARTICUNO_SKU: live})
                if where == "in no run":
                    # Moved after the join: the run's own places are empty, and the copies are on hand.
                    with Store().write() as snapshot:
                        for index in range(1, on_hand + 1):
                            snapshot.inventory.move_card(master.position_key(3, index), 4)
                _open_order(ARTICUNO_SKU, 2, "O-ROW", _ORDERED_BEFORE)
                rows = pipeline_routes.do_pipeline_worklist([])["skus"]
                row = next((each for each in rows if each["sku"] == ARTICUNO_SKU), None)
                checks.equal(
                    None if row is None else
                    (row["on_hand"], row["add_to_quantity"], row.get("bought"), row.get("nothing_to_add")),
                    (on_hand, 0, 2, sendguard.ALL_BOUGHT),
                    f"A ROW WITH EVERY FREE COPY BOUGHT ({label}, {where}): stands under the bought heading",
                )

    october, december = "2026-10-06T23:00:00+00:00", "2026-12-05T12:00:00+00:00"
    # label, the order's status, its time, its copies, (copies, capture time) changed from before the order, wanted,
    # and the copies of an open order placed ahead of it.
    # A shipped order is seen shipped the day after its placing, and cannot have sent a card captured after
    # that. A card captured between the two can be in its package. An open one still owes every copy, and what it owes
    # takes nothing from a shipped order's bound: a later copy can still fill it.
    shipped, open_ = _IN_TRANSIT, "Pending"
    seen, seen_late = "2026-10-07T23:00:00+00:00", "2026-12-10T12:00:00+00:00"
    late = "seen shipped late"
    for label, status, placed, copies, changed, wanted, ahead in (
        ("shipped, every copy captured after the order", shipped, october, 1, (range(1, 5), december), (4, 0), 0),
        ("shipped, one of three captured before the order", shipped, october, 3, (range(2, 5), december), (3, 1), 0),
        ("open, every copy captured after the order", open_, october, 1, (range(1, 5), december), (3, 1), 0),
        ("open, one of three captured before the order", open_, october, 3, (range(2, 5), december), (1, 3), 0),
        ("control: a copy with no capture time", shipped, october, 1, (range(1, 5), None), (3, 1), 0),
        ("control: a date-only order, captured that day", shipped, "2026-10-06", 1,
         (range(1, 5), "2026-10-06T15:00:00+00:00"), (3, 1), 0),
        ("shipped, behind an open order, two copies captured after both", shipped, october, 2,
         (range(3, 5), december), (0, 4), 2),
        ("shipped, every copy captured between its placing and its shipping", late, october, 1,
         (range(1, 5), december), (3, 1), 0),
    ):
        with _case(checks, f"bought, capture time: {label}"), synced_home():
            _bought_seam(checks, _articuno_cards(range(1, 5)), live={ARTICUNO_SKU: 0})
            _captured_at(changed[1], changed[0])
            if ahead:
                _open_order(ARTICUNO_SKU, ahead, "O-AHEAD", "2026-10-05T12:00:00+00:00")
            when = seen_late if status == late else seen
            _open_order(ARTICUNO_SKU, copies, "O-CAPTURE", placed, shipped if status == late else status, seen=when)
            checks.equal(_figures(), wanted, f"THE HOLD ENDS WITH THE CAPTURE TIME ({label}): offered and held")


# ------------------------------------------------------------ the model of the shelf

_MODEL_SKU = "1001"
_MODEL_STEPS = 4  # every order of up to four events, all of them
_MODEL_OLD_STEPS = 5  # and up to five of the first eleven
_MODEL_COPIES = 3
_MODEL_ROW_COPIES = 5  # a named row may capture more than the walk does
_MODEL_OPEN, _MODEL_SHIPPED = "Pending", "Shipped - In Transit"
_MODEL_OLD_EVENTS = (
    "capture", "list outside", "send", "send one", "read", "order", "order, no time", "ship", "pull", "mark", "close",
)
_MODEL_EVENTS = _MODEL_OLD_EVENTS + (
    "order two", "already shipped", "delete box", "lost", "remove", "take off", "check", "take back", "unhold",
)
#: A send that a check has seen, then up to three more events: `unhold` needs that many to be reached.
_MODEL_SEEN = ("send", "check")
_MODEL_SEEN_STEPS = len(_MODEL_SEEN) + 3
#: (label, copies captured, events) for each fault that the random hunt found. The walk plays no
#: `reopen`, `fill`, `unfill`, `unpull`, `unmark` or mistaken fill, so only a row does.
_MODEL_ROWS = (
    (
        "a hand sale after Already Shipped is not that line's card", 2,
        ("send", "read", "order", "already shipped", "mark", "check"),
    ),
    (
        "an order with no readable time takes no hand mark from a line stood down", 2,
        ("send", "read", "mark", "order, no time", "already shipped", "check"),
    ),
    (
        "Take Back after a canceled line offers no more than the shelf leaves", 2,
        ("send", "read", "order two", "close", "send", "lost", "check"),
    ),
    (
        "Unhold takes no sent copy off the claim for a held copy that was never in it", 2,
        ("list outside", "send", "remove", "lost", "check", "take back", "send", "unhold"),
    ),
    (
        "Unhold frees the held copy after the first send's copy has sold", 2,
        ("send one", "read", "mark", "send", "check", "remove", "check", "unhold", "read"),
    ),
    (
        "a settled take-off frees its copy after the first send's copy has sold", 2,
        ("send one", "read", "mark", "send", "read", "take off", "check"),
    ),
    (
        "a check holds a removed copy again after a take-off emptied the claim", 3,
        ("list outside", "send one", "check", "remove", "take off", "check", "send", "unhold"),
    ),
    (
        "Unhold takes the held copy off what the claim held before a later send", 2,
        ("send", "capture", "check", "remove", "check", "send", "mark", "mark", "unhold"),
    ),
    (
        "Take Back of the newest send frees a copy when a take-off used its figure", 3,
        ("send one", "send one", "send", "lost", "take off", "check", "take back", "read"),
    ),
    (
        "a second take-off comes off the newest send that still counts a copy", 3,
        ("send one", "send one", "send", "lost", "take off", "check", "take off", "check"),
    ),
    # A NAMED LOW HOLD, and the press that ends it: a canceled order's copy that a check holds can stay
    # counted through the next send, until Take Back.
    (
        "Take Back ends the low offer after a canceled order's copy was held", 3,
        ("send", "lost", "check", "order two", "close", "check", "send one", "check", "take back", "read"),
    ),
    # No press ends this one: Unhold has run and no receipt offers Take Back.
    (
        "a canceled order's held copy comes free again after Unhold", 2,
        ("send", "check", "order two", "close", "check", "send one", "check", "unhold", "read"),
    ),
    (
        "a line reopened after a hand sale is not offered before the next reading", 2,
        ("list outside", "order", "close", "mark", "reopen"),
    ),
    (
        "a line reopened after Take Back is bought, though the live figure never changed", 3,
        ("list outside", "send one", "order", "check", "close", "take back", "reopen", "read"),
    ),
    (
        "an order with no readable time, filled by hand, never lets the sent copy be offered again", 2,
        ("list outside", "order, no time", "send", "read", "mark", "fill"),
    ),
    (
        "a card marked sold while its line was stood down is not its card after reopen", 2,
        ("list outside", "order", "close", "mark", "reopen", "read", "ship"),
    ),
    (
        "a card marked sold while its line was full is not its card after the pull is undone", 2,
        ("list outside", "order", "pull", "mark", "unpull", "ship", "read"),
    ),
    (
        "Take Back counts no card that a reopened shipped order holds", 1,
        ("list outside", "order", "ship", "already shipped", "send", "lost", "reopen", "check"),
    ),
    (
        "a check that reads the same figure dates the claim past the order it saw", 2,
        ("send one", "send", "order", "close", "check", "take back", "reopen"),
    ),
    (
        "a pull for an order the reading cannot show keeps its listed copy from a hand sale", 3,
        ("list outside", "send one", "order", "already shipped", "mark", "reopen", "pull"),
    ),
    (
        "a filled line takes no card from the claim that was marked while it was stood down", 4,
        ("list outside", "order", "close", "send one", "mark", "send one", "reopen", "mark", "fill"),
    ),
    (
        "a hand sale while a line was stood down comes off the claim, also after it is reopened", 2,
        ("send", "read", "order", "close", "mark", "reopen", "already shipped", "read"),
    ),
    (
        "a line that an earlier hand mark covers takes no later mark from the claim", 3,
        ("list outside", "order", "ship", "mark", "send", "read", "mark", "take off", "check"),
    ),
    (
        "a card filled on an order with no readable time is not also another order's card", 2,
        ("list outside", "capture", "order, no time", "send", "read", "order two", "mark", "read", "fill", "ship"),
    ),
    # NOTHING RECORDS WHOSE CARD A MARK WAS in the next three: the truth is the model's line, a case the
    # store cannot rule out, and a copy held back is safer than one sold twice.
    (
        "a hand mark made while two lines owed still leaves the other line its copy", 3,
        ("send", "check", "order two", "order", "read", "mark", "close", "ship"),
    ),
    (
        "Take Back counts no copy of a hand mark made while two lines owed", 2,
        ("capture", "send", "read", "order two", "order", "mark", "close", "already shipped", "check"),
    ),
    (
        "a mark and a pull fill a line, so a later mark is not its card once the pull is undone", 3,
        ("send one", "send one", "read", "order two", "read", "pull", "mark", "mark", "unpull", "ship"),
    ),
    (
        "Take Back counts no copy of a later mark once the pull of a filled line is undone", 3,
        ("send", "read", "order two", "mark", "pull", "mark", "unpull", "check", "ship"),
    ),
    (
        "a fill recorded after the marks does not move the pull's span past them", 3,
        ("send", "read", "order two", "pull", "mark", "mark", "fill", "unpull", "check", "ship"),
    ),
    # Nothing is listed at the second mark and nothing records whose card it was, so the copy is held.
    (
        "a fill recorded after the marks does not raise the offer once the pull is undone", 5,
        (
            "send one", "send one", "check", "order two", "mark", "pull", "mark", "fill", "send one", "unpull",
            "ship",
        ),
    ),
    (
        "a hand sale while a line was filled by mistake is not its card once the fill is undone", 2,
        ("send", "read", "order", "fill by mistake", "mark", "undo fill", "ship", "check"),
    ),
    # Nothing is listed at the mark and nothing records whose card it was, so the copy is held.
    (
        "the offer holds the order's copy once a mistaken fill is undone", 2,
        ("list outside", "order", "read", "fill by mistake", "mark", "undo fill", "ship"),
    ),
    (
        "a fill recorded again after its undo is the same copy, and takes no second place", 3,
        (
            "send", "check", "order two", "mark", "check", "already shipped", "reopen", "fill", "mark", "unfill",
            "fill", "fill",
        ),
    ),
    # Both sent copies were bought: by the order, and by the sale that the mark records. The store cannot
    # tell that mark from the filled line's card, so Take Back takes the smaller figure and the offer holds.
    (
        "Take Back counts no copy of a hand mark made while a mistaken fill stands", 2,
        ("send", "read", "order", "fill by mistake", "mark", "check"),
    ),
    (
        "Take Back counts no copy of a hand mark made while a shipped order and a later one owed", 3,
        ("send", "read", "order", "ship", "order", "mark", "already shipped", "mark", "check"),
    ),
    (
        "a hand mark recorded as one line's fill is not also a later shipped order's card", 5,
        (
            "send", "read", "order two", "order", "mark", "order two", "already shipped", "check", "mark", "fill",
            "ship",
        ),
    ),
    (
        "a hand mark recorded as a shipped line's fill is not also that line's other card", 4,
        (
            "send", "mark", "check", "unmark", "order two", "order two", "ship", "ship", "mark", "already shipped",
            # The stood-down line's copy went out, so only a new card leaves one to send.
            "capture", "send", "mark", "fill",
        ),
    ),
    (
        "a dateless order canceled and reopened never lets a sent copy be offered again", 4,
        (
            "send one", "send one", "order, no time", "close", "mark", "mark", "send", "reopen", "mark", "fill",
            "capture",
        ),
    ),
    (
        "Take Back counts no copy of a mark beside a two-copy order that was marked and then filled by mistake", 3,
        ("send", "read", "order two", "mark", "fill by mistake", "mark", "check", "ship"),
    ),
    (
        "Take Back counts no later order's mark, given to it, while that order was filled by mistake", 4,
        ("send", "read", "order two", "check", "order", "mark", "close", "fill by mistake"),
    ),
    # The pull's sale carries the press's time, so it reads as newer than a reading that already holds it.
    (
        "pulling a reopened order with no readable time does not free the listed copy", 2,
        ("send one", "check", "order, no time", "close", "check", "unhold", "reopen", "list outside", "pull"),
    ),
    # NAMED LOW HOLDS, each with the events that end it.
    (
        "undoing a fill frees the copy that a later hand sale was taken for", 4,
        (
            "send", "check", "order two", "mark", "order", "ship", "fill", "already shipped", "close", "mark", "read",
            "unfill", "read",
        ),
    ),
    (
        "undoing a mistaken fill on a line since canceled ends the low offer it left", 3,
        ("send", "read", "order two", "fill by mistake", "close", "mark", "read", "undo fill", "read"),
    ),
    (
        "a fill recorded again ends the low offer that an undone fill left", 3,
        (
            "send", "read", "order two", "mark", "take off", "fill", "ship", "mark", "unfill", "fill", "check",
        ),
    ),
    (
        "a send, a check and Take Back free a copy that an earlier Take Back moved and left counted", 3,
        (
            "send one", "send", "lost", "remove", "check", "mark", "take back", "check", "take back", "check", "send",
            "read", "check", "take back", "read",
        ),
    ),
    (
        "undoing a mistaken fill ends the low offer it left beside a shipped order", 2,
        ("send", "check", "order two", "fill by mistake", "ship", "mark", "check", "undo fill", "read"),
    ),
    (
        "a check and Take Back free the copy of an order that the feed canceled", 1,
        ("send", "read", "order", "feed cancel", "check", "take back", "read"),
    ),
    (
        "Unhold, a check and Unhold free a removed copy beside a canceled order's held one", 2,
        (
            "send", "check", "order two", "close", "check", "send one", "check", "remove", "unhold", "check",
            "unhold", "read",
        ),
    ),
    (
        "Take Back counts no copy of a hand mark that was undone", 3,
        (
            "send", "read", "order two", "pull", "mark", "mark", "unpull", "check", "mark", "unmark",
            "already shipped",
        ),
    ),
    (
        "a line whose copy was marked before the send takes no later mark", 4,
        ("list outside", "order", "mark", "send one", "read", "mark", "read"),
    ),
)
#: Past every date a store holds, and never the real clock.
_MODEL_START = datetime(2030, 1, 1, 0, 17, tzinfo=timezone.utc)
_MODEL_SENDS = Path("/model-sends")  # named, never made: every read and write of a receipt is the shelf's


class _ModelOrder:
    def __init__(self, number: str, placed_at, quantity: int) -> None:
        self.number, self.placed_at, self.quantity, self.status = number, placed_at, quantity, _MODEL_OPEN
        self.owed = quantity  # copies bought whose card is still in the box
        self.marked = 0  # of them, those a hand mark took out
        self.filled = 0  # of `marked`, those recorded on the line
        self.stood, self.reason = 0, None  # what a stand-down took off `owed`, and why
        self.mistaken = 0  # copies recorded as filled by mistake, with no card marked for them
        self.shipped_at = None  # when the store saw it shipped


class _ModelShelf:
    """The store (`inventory`, `ledger`, `send_claims`) as the send routes read it, the receipts of
    its sends, and beside them THE TRUTH: where each copy really is."""

    def __init__(self, captured: int, room=None) -> None:
        self.step = 0
        self.room = room or _MODEL_COPIES  # the most cards this shelf captures
        self.inventory = master.Inventory()
        self.ledger = order_store.Ledger()
        self.send_claims = sendclaims.SendClaims()  # in memory: the real table, which a settle marks
        self.receipts: dict = {}
        self.orders: list = []
        self.cards_made = 0
        self.listed = 0  # copies live at TCGplayer
        self.sent = 0  # copies in a file that will show at the next read
        self.lost = 0  # copies in a file that never reaches TCGplayer: free again
        self.removed = 0  # copies the owner took down at TCGplayer by hand, not yet back on the list
        self.canceled = 0  # copies whose order was canceled or refunded: free again
        self.taking = 0  # copies a take-off removed that no check has settled
        self.either = 0  # hand marks made while two lines owed: nothing says which line each was
        self.beside_mistake: dict = {}  # card key to the mistaken order that stood at its hand mark
        self.listed_outside = False  # the one copy listed by hand
        self.pulls: list = []  # (card key, order) for each pull, the newest last
        self.sales_by_hand: list = []  # (card key, order, two lines owed, took a listed copy, step) each
        self.read_step = 0  # the step of the newest live reading
        for _ in range(captured):
            self._capture()

    def moment(self) -> datetime:
        return _MODEL_START + timedelta(hours=self.step)

    def now(self) -> str:
        return clock.iso(self.moment())

    # ------------------------------------------------------------------ the truth

    def boxed(self) -> list:
        return [key for key, card in self.inventory.cards.items() if card.state != master.SOLD]

    def waiting(self) -> int:
        """The copies bought whose card is still in the box. A SHIPPED order's package holds no card
        captured after the store saw the order shipped."""
        captured = [clock.parse(self.inventory.cards[key].captured_at) for key in self.boxed()]
        # While a mistaken fill stands the store was told the copy went, so no code can hold it.
        owed = {order.number: max(0, order.owed - order.mistaken) for order in self.orders}
        total = sum(owed[order.number] for order in self.orders if order.status == _MODEL_OPEN)
        gone = 0
        for order in sorted(self.orders, key=lambda each: each.shipped_at or each.placed_at or ""):
            if order.status != _MODEL_OPEN:
                left = None if order.placed_at is None else clock.parse(order.shipped_at or order.placed_at)
                there = sum(1 for at in captured if left is None or at <= left)
                gone += max(0, min(owed[order.number], there - gone))
        return total + gone

    def went_out(self) -> int:
        """The copies of lines stood down as already shipped: they went out with no pull (D203)."""
        return sum(
            max(0, order.stood - order.mistaken)
            for order in self.orders
            if order.reason == order_store.CLOSE_SHIPPED_ELSEWHERE
        )

    def free(self) -> int:
        # NO CLAIM HOLDS THE COPY LISTED BY HAND, so its stand-down may offer it (`holds` allows either).
        gone = max(0, self.went_out() - self.listed_outside)
        return max(0, len(self.boxed()) - self.listed - self.sent - self.waiting() - gone)

    def holds(self) -> int:
        """The copies the offer may stay under the truth by. Each hold, and the event that ends it:
        an order with NO READABLE TIME holds what it asks for (nothing ends it: D147); a hand mark
        beside an OPEN order may or may not be its card (`ship` or `pull`); a hand mark made while
        TWO LINES owed may be either's (the other line's `pull` or stand-down); a hand mark made
        while a MISTAKEN FILL stands may be that line's card (`undo fill`); a LOST copy and a
        TAKE-OFF are still counted out until a `check` (then `take back`); a copy REMOVED by hand,
        and each copy a check HOLDS as removed (R-S4), until `unhold`."""
        undated = sum(order.quantity for order in self.orders if order.placed_at is None)
        marked = sum(
            order.marked for order in self.orders if order.placed_at is not None and order.status == _MODEL_OPEN
        )
        entry = self.inventory.listings.get(_MODEL_SKU)
        held = entry.held_copies if entry is not None else 0
        # NO READING TELLS A MARK AFTER A TRUE FILL FROM ONE AFTER A MISTAKEN FILL, so a low offer may stand.
        beside = len({order.number for order in self.beside_mistake.values() if order.mistaken})
        outside = min(self.went_out(), int(self.listed_outside))
        return undated + marked + self.either + beside + self.lost + max(self.removed, held) + self.taking + outside

    def bound(self) -> int:
        """The most Take Back may offer: the sent copies TCGplayer does not show and nobody has."""
        return min(self.lost + self.removed + self.canceled, self.free())

    # ------------------------------------------------------------------ the code

    def offer(self) -> int:
        """What Pricing offers, as the worklist asks it."""
        rows = resolve._rows_for(self.inventory, [_MODEL_SKU])[_MODEL_SKU]
        bought = resolve.bought_copies(
            self.inventory, self.ledger, resolve.read_times(self.inventory, {}), [_MODEL_SKU], {_MODEL_SKU: rows}
        ).get(_MODEL_SKU)
        out, _live = resolve._out_for(
            self.inventory.listings.get(_MODEL_SKU), None, rows,
            self.inventory.buried_sales().get(_MODEL_SKU, ()), bought,
        )
        return sendguard.unsent(out or 0, self.boxed(), 0 if bought is None else bought.copies)

    def newest_first(self) -> list:
        """The receipts as `send_routes._receipts` answers them: a copy of each, newest press first."""
        found = [(stamp, self.read_receipt(stamp)) for stamp in self.receipts]
        return sorted(found, key=lambda item: send_routes._press_order(*item), reverse=True)

    def read_receipt(self, stamp: str) -> dict:
        return {key: dict(value) if isinstance(value, dict) else value for key, value in self.receipts[stamp].items()}

    def takeable(self) -> list:
        """(stamp, copies) for each receipt that offers Take Back now, as the send card asks it."""
        if not any(record["check"] for record in self.receipts.values()):
            return []
        reading = send_routes.Reading(self.newest_first(), self)
        offers = [(stamp, send_routes._judge(stamp, record, reading).offer) for stamp, record in reading.receipts]
        return [(stamp, offer[_MODEL_SKU]) for stamp, offer in offers if offer.get(_MODEL_SKU)]

    def observe(self) -> None:
        """A live export read now, as `reconcile --live` records it."""
        self.read_step = self.step
        if self.listed or self.inventory.listings.get(_MODEL_SKU) is not None:
            entry = self.inventory.listing(_MODEL_SKU)
            entry.observe_live(self.listed, self.now())
            if self.listed:
                entry.sight(self.now())

    # ------------------------------------------------------------------ the events

    def _capture(self) -> None:
        self.cards_made += 1
        number = self.cards_made
        # ONE BOX A COPY, so a box of departed cards can be deleted while the others stand.
        self.inventory.cards[master.position_key(number, 1)] = master.Card(
            box=number, index=1, sku=_MODEL_SKU, state=master.IDENTIFIED, captured_at=self.now(),
            state_at=self.now(), capture_id=f"copy-{number}",
        )

    def _receipt(self, copies: dict, taken: dict) -> dict:
        live = {_MODEL_SKU: self.listed}
        return {
            "kind": send_routes.KIND_SEND, "phase": send_routes.PHASE_DONE, "at": self.now(),
            "published_at": self.now(), "check_after": clock.iso(self.moment() + send_routes._lag()),
            "copies": copies, "copies_total": sum(copies.values()), "taken_off": taken,
            "live_before": live, "live_seen": live, "names": {_MODEL_SKU: "Card"},
            "check": None, "checked_at": None, "taken_back_at": None, "failure": None,
        }

    def _ingest(self, order: _ModelOrder) -> None:
        self.ledger.ingest([order_store.OrderRecord(
            source="TCGplayer", number=order.number, status=order.status, placed_at=order.placed_at,
            lines=[order_store.OrderLine(sku=_MODEL_SKU, quantity=order.quantity)],
        )])

    def _leave(self, key: str, sold_at=None) -> None:
        self.inventory.set_state(key, master.SOLD)
        entry = self.inventory.listings.get(_MODEL_SKU)
        if entry is not None:
            entry.sale(at=sold_at or self.now())

    def play(self, event: str) -> bool:
        """Do one event, as the store and the server do it. False where the shelf does not allow it."""
        self.step += 1
        # AN ORDER SYNCS AS IT IS PLACED: the last complete sync is never older than a reading.
        self.ledger.synced_at = clock.iso(self.moment() + timedelta(seconds=2))
        entry = self.inventory.listings.get(_MODEL_SKU)
        owing = [order for order in self.orders if order.owed]
        if event == "capture":
            if self.cards_made >= self.room:
                return False
            self._capture()
        elif event == "list outside":
            # One copy put up for sale by hand, before this Mac sends any, and read by the store.
            if self.listed_outside or (entry is not None and entry.pushed) or self.free() < 1:
                return False
            self.listed_outside = True
            self.inventory.listing(_MODEL_SKU)
            self.listed += 1
            self.observe()
        elif event in ("send", "send one"):
            if self.taking:  # a card with a take-off on its way is not sent
                return False
            self.listed, self.sent = self.listed + self.sent, 0  # past the last publish's wait, so it shows
            self.observe()  # the press reads what is live first
            offered = self.offer()
            if offered < (1 if event == "send" else 2):
                return False
            copies = offered if event == "send" else 1
            stamp = f"send-{self.step:02d}"
            self.inventory.listing(_MODEL_SKU).push(copies, stamp, self.listed)
            self.receipts[stamp] = self._receipt({_MODEL_SKU: copies}, {})
            self.sent += copies
        elif event == "read":
            if entry is None:
                return False
            self.listed, self.sent = self.listed + self.sent, 0
            self.observe()
        elif event == "lost":
            if not self.sent:
                return False
            self.sent, self.lost = self.sent - 1, self.lost + 1
        elif event == "remove":
            if not self.listed or self.taking:
                return False
            self.listed, self.removed = self.listed - 1, self.removed + 1
        elif event == "take off":
            if not self.listed or self.sent or self.taking:
                return False
            self.observe()
            self.receipts[f"take-{self.step:02d}"] = self._receipt({}, {_MODEL_SKU: 1})
            self.listed, self.taking = self.listed - 1, 1
        elif event == "check":
            # The live check past every wait: each copy that will show has shown.
            if not self.receipts:
                return False
            self.listed, self.sent = self.listed + self.sent, 0
            send_routes.do_live_check({"force": True})
            self.taking = 0
        elif event == "take back":
            offers = self.takeable()
            if not offers:
                return False
            back = send_routes.do_take_back(offers[0][0], {"confirm": True})["moved"]
            for name in ("lost", "removed", "canceled"):
                taken = min(back, getattr(self, name))
                setattr(self, name, getattr(self, name) - taken)
                back -= taken
        elif event == "unhold":
            if entry is None or not entry.held_copies:
                return False
            try:
                count = send_routes.do_unhold(_MODEL_SKU, {"confirm": True})["unheld"]
            except pipeline_routes.PipelineRefusal:  # no receipt counts the card out: the press changes nothing
                return False
            self.removed -= min(self.removed, count)
        elif event in ("order", "order, no time", "order two"):
            quantity = 2 if event == "order two" else 1
            if self.listed < quantity or len(self.boxed()) - self.waiting() < quantity:
                return False
            self.listed -= quantity
            placed = None if event == "order, no time" else self.now()
            order = _ModelOrder(f"O-{len(self.orders) + 1}", placed, quantity)
            self.orders.append(order)
            self._ingest(order)
        elif event == "ship":
            unshipped = [order for order in owing if order.status == _MODEL_OPEN]
            if not unshipped:
                return False
            unshipped[0].status, unshipped[0].shipped_at = _MODEL_SHIPPED, self.now()
            self._ingest(unshipped[0])
        elif event == "pull":
            if not owing or not self.boxed():
                return False
            order, key = owing[0], self.boxed()[0]
            self.ledger.record_pull(
                order_store.order_key("TCGplayer", order.number), _MODEL_SKU, [self.inventory.cards[key].capture_id]
            )
            order.owed -= 1
            self._leave(key, order.placed_at)
            self.pulls.append((key, order))
        elif event == "unpull":  # the undo of the newest pull: the card is back and the line owes it
            if not self.pulls:
                return False
            key, order = self.pulls[-1]
            card = self.inventory.cards.get(key)
            # `_order_built_on` refuses the undo once the order has shipped.
            if card is None or card.state != master.SOLD or order.stood or order.status != _MODEL_OPEN:
                return False
            self.pulls.pop()
            self.ledger.forget_pull(order_store.order_key("TCGplayer", order.number), _MODEL_SKU, [card.capture_id])
            sold_at = order.placed_at or card.state_at
            self.inventory.set_state(key, master.IDENTIFIED)
            if entry is not None:
                entry.sale(undone=True, at=sold_at)
            order.owed += 1
        elif event == "mark":
            if not self.boxed():
                return False
            open_to = [order for order in owing if order.owed > order.mistaken]  # a mistaken fill looks full
            order = open_to[0] if open_to else None
            either, listed = len(open_to) > 1, order is None and self.listed > 0
            mistaken = [each for each in owing if each.mistaken]
            if order is None and mistaken:
                self.beside_mistake[self.boxed()[0]] = mistaken[0]
            self.sales_by_hand.append((self.boxed()[0], order, either, listed, self.step))
            self.either += either
            self.listed -= listed
            if order is not None:
                order.owed, order.marked = order.owed - 1, order.marked + 1
            self._leave(self.boxed()[0])
        elif event == "unmark":  # the undo of the newest hand sale: the card is back in its box
            if not self.sales_by_hand:
                return False
            key, order, either, listed, step = self.sales_by_hand[-1]
            card = self.inventory.cards.get(key)
            # A mark that took a listed copy is undone only before anything read TCGplayer.
            if card is None or card.state != master.SOLD or (listed and self.read_step > step):
                return False
            if order is not None and (order.stood or order.marked <= order.filled):
                return False
            self.sales_by_hand.pop()
            self.beside_mistake.pop(key, None)
            marked_at = card.state_at
            self.inventory.set_state(key, master.IDENTIFIED)
            if entry is not None:
                entry.sale(undone=True, at=marked_at)
            self.either -= either
            self.listed += listed
            if order is not None:
                order.owed, order.marked = order.owed + 1, order.marked - 1
        elif event == "fill by mistake":  # an open line recorded as filled, with no card marked for it
            blind = [order for order in owing if order.status == _MODEL_OPEN and not order.mistaken]
            if not blind:
                return False
            blind[0].mistaken = 1
            self.ledger.record_fill(
                order_store.order_key("TCGplayer", blind[0].number), _MODEL_SKU, 1, order_store.FILL_SOLD_SEPARATELY
            )
        elif event == "undo fill":
            mistaken = [order for order in self.orders if order.mistaken]
            if not mistaken:
                return False
            mistaken[0].mistaken = 0
            self.ledger.forget_fill(order_store.order_key("TCGplayer", mistaken[0].number), _MODEL_SKU, 1)
        elif event == "unfill":  # the undo of a fill that was true: the card stays sold, and `fill` records it again
            recorded = [order for order in self.orders if order.filled]
            if not recorded:
                return False
            recorded[-1].filled -= 1
            self.ledger.forget_fill(order_store.order_key("TCGplayer", recorded[-1].number), _MODEL_SKU, 1)
        elif event == "delete box":
            gone = [(key, card) for key, card in self.inventory.cards.items() if card.state == master.SOLD]
            if not gone:
                return False
            key, card = gone[0]
            # The `buried` line `do_delete_box` writes, then the record goes.
            self.inventory._log(
                master.BURIED, key, state=card.state, state_at=card.state_at, capture_id=card.capture_id, sku=card.sku
            )
            del self.inventory.cards[key]
        elif event == "fill":  # the card marked sold for a line is recorded on it (sold separately)
            unrecorded = [order for order in self.orders if order.marked > order.filled and not order.stood]
            if not unrecorded:
                return False
            order = unrecorded[0]
            self.ledger.record_fill(
                order_store.order_key("TCGplayer", order.number), _MODEL_SKU, 1, order_store.FILL_SOLD_SEPARATELY
            )
            order.filled += 1
        elif event == "reopen":  # the way back from a stand-down: the line owes its copies again
            stood = [order for order in self.orders if order.stood]
            if not stood:
                return False
            order = stood[0]
            self.ledger.reopen_line(order_store.order_key("TCGplayer", order.number), _MODEL_SKU)
            if order.reason == order_store.CLOSE_NOT_SHIPPING:
                self.canceled = max(0, self.canceled - order.stood)
            order.owed, order.stood = order.stood, 0
        elif event == "feed cancel":  # the order feed cancels an open order, so its card is free again
            live = [order for order in owing if order.status == _MODEL_OPEN]
            if not live:
                return False
            live[0].status = "Canceled"
            self._ingest(live[0])
            self.canceled, live[0].owed = self.canceled + live[0].owed, 0
        else:  # "close" (Cancelled or Refunded) and "already shipped": the line is stood down
            if not owing:
                return False
            order = owing[0]
            order.reason = order_store.CLOSE_NOT_SHIPPING if event == "close" else order_store.CLOSE_SHIPPED_ELSEWHERE
            self.ledger.close_line(order_store.order_key("TCGplayer", order.number), _MODEL_SKU, order.reason)
            if event == "close":
                self.canceled += order.owed
            order.stood, order.owed = order.owed, 0
        return True


@contextmanager
def _model_time():
    """The clock, the store and the receipts of the send routes are the playing shelf's. The press,
    the check, Take Back and Unhold are the server's own; only their reads and writes are replaced."""
    playing: list = []

    def nothing(*_args, **_kwargs):
        return None

    def reconcile(_path, _step) -> str:
        playing[-1].observe()
        return ""

    def live_quantities(_path, _step) -> dict:
        return {_MODEL_SKU: playing[-1].listed} if playing[-1].listed else {}

    def keep(directory, record) -> None:
        playing[-1].receipts[directory.name] = dict(record)

    def stamp_text() -> str:
        return playing[-1].now()

    def store():
        return SimpleNamespace(
            read=lambda: playing[-1], write=lambda: contextlib.nullcontext(playing[-1]), directory=None
        )

    patches = [
        mock.patch.object(master, "now", stamp_text),
        mock.patch.object(order_store, "now", stamp_text),
        mock.patch.object(sendclaims, "proc_start", lambda _pid: None),  # a `ps` a claim, over thousands of plays
        mock.patch.object(clock, "now", lambda: playing[-1].moment()),
        mock.patch.object(cmd_reprice, "published_recently", lambda *_a, **_k: {}),
        mock.patch.multiple(
            send_routes,
            Store=store,
            files=SimpleNamespace(exclusive=lambda *_: contextlib.nullcontext(), log_note=nothing),
            sends_dir=lambda: _MODEL_SENDS,
            _open_send=lambda stamp: _MODEL_SENDS / stamp,
            _receipts=lambda: playing[-1].newest_first(),
            _read=lambda directory: playing[-1].read_receipt(directory.name),
            _write=keep,
            _summary=lambda *_a, **_k: {},
            _held_stamps=lambda *_a: frozenset(),
            _release=nothing,
            _close_uncounted=nothing,
            _markdown_due_list=lambda *_a: [],
            _fetch_live=lambda _step: ("model", None),
            _reconcile=reconcile,
            _live_quantities=live_quantities,
        ),
    ]
    with contextlib.ExitStack() as stack:
        for patch in patches:
            stack.enter_context(patch)
        yield playing


def _model_replay(playing: list, captured: int, events: tuple, room=None):
    shelf = _ModelShelf(captured, room)
    playing[:] = [shelf]
    for event in events:
        if not shelf.play(event):
            return None
    return shelf


def _model_broken(shelf, after_read: bool) -> list:
    """Each rule the shelf breaks now, as (kind, what the code said, what is true)."""
    broken = []
    offered, free = shelf.offer(), shelf.free()
    if offered > free:
        kind = "undated" if any(order.placed_at is None for order in shelf.orders) else "over"
        broken.append((kind, f"offered {offered}", f"truth {free}"))
    elif after_read and offered < free - shelf.holds():
        broken.append(("short", f"offered {offered}", f"truth {free}, held {shelf.holds()}"))
    back = sum(copies for _stamp, copies in shelf.takeable())
    if back > shelf.bound():
        broken.append(("takeable", f"Take Back offers {back}", f"at most {shelf.bound()}"))
    return broken


def check_bought_shelf_model(checks: Checks) -> None:
    """A SMALL MODEL OF THE SHELF for the unsent count and Take Back (D147, D273): one product, up to
three copies.

The model holds the truth (which copies are in the box, listed, bought, lost) and plays every order of
up to four events, up to five of the first eleven, and up to three after a send that a check saw.
After each event the offer of the code, as the
worklist asks it, and what each send's Take Back offers are compared with the truth. It reads no store
on disk: the shelf is the store that the send routes read (`_model_time`).

WHAT THE MODEL TAKES AS TRUE:
  - A send is in a file until the next live read, which shows it live, but for a LOST copy. The next
    press and a check run past every wait, so both read it.
  - Before this Mac sends a copy, one can be listed by hand, once, and the store reads it.
  - An order buys one listed copy, or two. The copy stays in the box until a pull or a hand mark.
  - A line filled by mistake looks full until that is undone, so a hand mark then sells a listed copy.
  - A hand mark beside an order that still owes a card is that order's card (the first such line).
    With no such order it is a listed copy that sold (D7), or a copy from the box when nothing is
    listed.
  - A canceled line leaves the card in the box, free, and puts a sent copy back on what Take Back may
    offer. A line stood down as already shipped went out with no pull (D203): its copy is not free. The
    one exception is the copy listed by hand, which no send claims: it may read either way.
  - A copy removed at TCGplayer by hand and a take-off leave their card in the box, free.
  - A shipped order's card was captured before the store saw it shipped: it holds no later one.

The holds, where the offer may stay under the truth, are `_ModelShelf.holds`.
    """
    checks.note("")
    checks.note("BOUGHT COPIES, THE MODEL OF THE SHELF: every order of up to four events, five of the old ones")
    found: dict = {name: [] for name in ("over", "short", "takeable", "undated")}
    played = 0

    def judge(shelf, captured: int, events: tuple, after_read: bool) -> None:
        for kind, said, true in _model_broken(shelf, after_read):
            found[kind].append((len(events), captured, events, said, true))

    with _model_time() as playing:
        for captured in range(1, _MODEL_COPIES + 1):
            waiting: list = [(), _MODEL_SEEN]
            while waiting:
                events = waiting.pop()
                shelf = _model_replay(playing, captured, events)
                if shelf is None:
                    continue
                played += 1
                last_is_read = events[-1:] in (("read",), ("check",))
                judge(shelf, captured, events, last_is_read)
                steps = _MODEL_SEEN_STEPS if events[:2] == _MODEL_SEEN else _MODEL_STEPS
                if len(events) < steps:
                    waiting.extend(events + (event,) for event in _MODEL_EVENTS)
                elif len(events) < _MODEL_OLD_STEPS and set(events) <= set(_MODEL_OLD_EVENTS):
                    waiting.extend(events + (event,) for event in _MODEL_OLD_EVENTS)
                # A live read that follows the last event.
                if not last_is_read and shelf.play("read"):
                    judge(shelf, captured, events + ("read",), True)

    checks.ok(played > 1000, "control: the model played its orders of events", str(played))
    for kind, claim in (
        ("over", "THE MODEL: never more offered than the truth"),
        ("takeable", "THE MODEL: Take Back never offers a copy that TCGplayer shows or somebody has"),
        ("short", "THE MODEL: after a live read the offer is the truth, but for the holds"),
        ("undated", "AN ORDER WITH NO READABLE TIME never lets a copy be offered twice"),
    ):
        shortest = "\n".join(
            f"{captured} captured, then {', '.join(events) or 'nothing'}: {said}, {true}"
            for _n, captured, events, said, true in sorted(found[kind])[:5]
        )
        checks.ok(not found[kind], f"{claim} ({len(found[kind])} orders of events break it)", shortest)

    # THE SHORTEST ORDERS THAT BROKE A RULE, longer than the walk above reaches.
    with _model_time() as playing:
        for label, captured, events in _MODEL_ROWS:
            with _case(checks, f"the model: {label}"):
                shelf = _model_replay(playing, captured, events, _MODEL_ROW_COPIES)
                last_is_read = events[-1] in ("read", "check")
                broken = None if shelf is None else [
                    f"{said}, {true}" for _kind, said, true in _model_broken(shelf, last_is_read)
                ]
                checks.equal(broken, [], f"THE MODEL, {label}: no rule is broken after {', '.join(events)}")


def _check_unreadable_held_order(checks: Checks) -> None:
    """An order the store already holds, which can no longer be read, holds only the cards it lists.

    Three Articuno are sent and none shows live. The held order's status moves, so the next fetch
    reads it again and fails on it. A fetch that also brings a new order records the sync only when
    that order is stored."""
    checks.note("SEND SNAPSHOT 6 — a held order that cannot be read again")
    #        label, the SKU the held order lists, whether the Articuno copies are held, new orders
    rows = (
        ("control: it lists this card", ARTICUNO_SKU, True, 0),
        ("it lists another card", DUNSPARCE_SKU, False, 0),
        ("it lists this card, and the fetch brings a new order", ARTICUNO_SKU, True, 1),
    )
    for label, sku, held, new in rows:
        both = portal_window(["Ready to Ship"] * 2)
        window, arriving = both[:1], both[1 : 1 + new]
        number = window[0]["orderNumber"]
        lines = {"products": [{"skuId": int(sku), "quantity": 1, "name": "A card", "unitPrice": 1.0}]}
        with _case(checks, f"unreadable held order: {label}"), send_portal() as portal, isolated_home():
            # THE ORDER PORTAL AND THE SEND PORTAL both answer `urlopen`, so it is open for the fetches alone.
            with order_portal(window) as canned:
                canned.faults = {number: lines}
                found = capture_server.do_order_fetch({"all_statuses": True, "skip_known": True})
                capture_server.do_order_ingest({"orders": found["orders"]})
            stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
            with _patched(order_store, "now", lambda: "2000-01-01T00:00:00.000+00:00"):
                _complete_sync()
            send_routes.do_live_check({})
            checks.equal(_banner_send(stamp)["takeable"], 0, f"PRECONDITION ({label}): the old sync holds the copies")
            window[0]["orderStatus"] = "Shipped - In Transit"
            with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
                with order_portal(window + arriving) as canned:
                    canned.faults = {number: {"products": []}}
                    again = capture_server.do_order_fetch({"all_statuses": True, "skip_known": True})
                checks.equal(
                    ([row["number"] for row in again["unread"]], len(again["orders"])), ([number], new),
                    f"PRECONDITION ({label}): the held order is unread, beside the new orders",
                )
                if new:
                    capture_server.do_order_ingest({"orders": again["orders"]})
                    checks.equal(
                        clock.parse(Store().read().ledger.last_sync()), clock.parse("2099-01-01T00:00:00+00:00"),
                        f"PRECONDITION ({label}): storing the new order records the sync",
                    )
            takeable = _banner_send(stamp)["takeable"]
            if held:
                checks.equal(takeable, 0, f"AN UNREADABLE ORDER HOLDS ITS OWN CARD ({label}): copies offered back")
                _, refused = attempt(lambda stamp=stamp: send_routes.do_take_back(stamp, {"confirm": True}))
                checks.equal(getattr(refused, "code", None), "take_back_held", f"control: ({label}) the press says held")
                checks.ok(
                    "an order could not be read" in str(refused),
                    f"THE HELD PRESS NAMES THE UNREAD ORDER ({label}): {refused}",
                )
            else:
                checks.ok(takeable > 0, f"AN UNREADABLE ORDER HOLDS NO OTHER CARD ({label}): copies offered back")


def _check_checked_release_fails(checks: Checks) -> None:
    """A check whose release of the send claim fails once leaves no live claim after the next check."""
    with _case(checks, "the release after a check fails"), send_portal() as portal, synced_home():
        # ONLY A SEND NOT CONFIRMED STILL HOLDS ITS CLAIM at the check: a confirmed one released it.
        portal["published_then_5xx"] = True
        run_dir, _ = seam_run(checks, [(3, 1, "Articuno", "161", None)])
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
        attempt(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        stamp = send_routes.do_sends()["sends"][0]["stamp"]
        _age_receipt(stamp)
        checks.equal(
            getattr(Store().read().send_claims.get(stamp), "state", None) == "released", False,
            "PRECONDITION: the unconfirmed send holds its claim",
        )
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        claims = type(Store().read().send_claims)
        real = claims.release
        failed: List[str] = []

        def release(self, key, by, *args, **kwargs):
            if by == "checked" and not failed:
                failed.append(key)
                raise OSError(errno.ENOSPC, "No space left on device")
            return real(self, key, by, *args, **kwargs)

        with _patched(claims, "release", release), contextlib.suppress(OSError):  # the disk error is the stop itself
            send_routes.do_live_check({})
        checks.equal(failed, [stamp], "PRECONDITION: the first check's release failed")
        send_routes.do_live_check({})
        checks.equal(
            getattr(Store().read().send_claims.get(stamp), "state", None),
            "released",
            "A RELEASE THAT FAILED IS MADE BY THE NEXT CHECK: the send keeps no live claim",
        )


def _seed_sync() -> None:
    """A synced order ledger whose sync is later than every reading in the snapshot cases.

    The snapshot holds a shortfall while the last complete order sync (`Ledger.last_sync`) is
    older than the reading, and while none is on record. These cases are about the copies, not
    the sync, so the seed records a sync stamped after the reading, with an order for an
    unrelated SKU. It changes no copy. Only the empty-ledger case leaves the ledger empty.
    """
    with _patched(order_store, "now", lambda: "2099-01-01T00:00:00.000+00:00"):
        _open_order("9999999", 1, "O-SEED-SYNC")
        _complete_sync()


def _complete_sync() -> None:
    """A complete order sync on record, at whatever `order_store.now` reads."""
    with Store().write() as snapshot:
        snapshot.ledger.record_sync()


@contextmanager
def synced_home():
    """`isolated_home()` with a synced order ledger. The snapshot holds a shortfall while no
    sync is known (F3-ii), and the send cases below are about the copies, not the sync. The
    one case that needs an empty ledger uses `isolated_home()` itself."""
    with isolated_home() as home:
        _seed_sync()
        yield home


# ------------------------------------------------------------------ auto-hold (D273 R-S4)
#
# A copy seen live at a send check, which later drops from live with no sale and no open order,
# is the owner's hand removal. Banchi holds it: never missing, never offered back, never re-sent
# until the owner unholds it. THE CONTRACT THE BUILDER MEETS, named here once:
#   - the listing's held count is the store field `HELD_FIELD` on each SKU's `Listing`;
#   - the unhold press is `send_routes.do_unhold(sku, {"confirm": True})`, route
#     `POST /pipeline/held/<sku>/unhold`, shaped like `do_take_back`.
# Every case reads the count through `_held`, which is the only place the field name appears.

HELD_FIELD = "held_copies"


def _held(sku: str) -> int:
    """The listing's held count. A store with no such field holds none, so a case that expects a
    hold fails on its assertion, never on a crash."""
    listing = Store().read().inventory.listings.get(sku)
    count = getattr(listing, HELD_FIELD, None)
    return 0 if count is None else int(count)


def _articuno_cards(indexes) -> list:
    return [(3, index, "Articuno", "161", None) for index in indexes]


def _newer_receipt(sku: str, copies: int, *, found: int, reading: int) -> str:
    """A checked receipt written as the store would hold it, dated after every receipt so far.

    Its check records `reading` for `sku`, the figure the newest check of the SKU takes. Only
    the case that needs a newer check uses it, so it stands in for a real press and check. The
    press also raises `pushed` by its copies, as a real press does.
    """
    stamp = send_routes._new_stamp()
    stamped = clock.iso(clock.now())
    with Store().write() as snapshot:
        snapshot.inventory.listings[sku].bump(master.PUSHED, copies)
    send_routes._write(
        send_routes.sends_dir() / stamp,
        {
            "kind": "send", "stamp": stamp, "at": stamped, "copies": {sku: copies},
            "copies_total": copies, "names": {sku: "Articuno"}, "live_before": {sku: 0},
            "sold_before": {sku: 0}, "pushed": {"upload_id": "u", "rows": copies, "accepted": copies},
            "published_at": "2000-01-01T00:00:00+00:00", "check_after": "2000-01-01T00:00:00+00:00",
            "phase": "done", "checked_at": stamped, "first_checked_at": stamped,
            "check": {
                "export": "newer", "found": found, "expected": copies, "missing": [],
                "found_by_sku": {sku: found}, "reading": {sku: {"live": reading, "as_of": stamped}},
            },
        },
    )
    return stamp


def _held_sku_fixture(checks: Checks, portal) -> str:
    """The state the (j), (l), (m), (n) and (o) cases start from: five copies sent and found, four
    sold, and live reads zero.

    One copy is held and still on the shelf, and the listing's `pushed` is five. Returns the
    stamp of the send that carried the five copies.
    """
    stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 6)), {ARTICUNO_SKU: 0})
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: 5})
    send_routes.do_live_check({})
    for index in range(1, 5):
        capture_server.do_mark_sold(3, index, {"cid": cid_at(3, index)})
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0})
    send_routes.do_live_check({"force": True})
    return stamp


def _pushed(sku: str) -> int:
    return int(Store().read().inventory.listings[sku].pushed)


def _publishing_receipt(sku: str) -> str:
    """The newest receipt, one copy of `sku` counted out, from a press still running.

    Its shape is `_newer_receipt`'s, with the phase its press is in. It is checked, so the
    snapshot can judge it (it judges only when every receipt that counts the SKU out has a check
    past its wait). Its holder is a live process this test did not start, so `_press_running`
    reads it as running. Its copy is a real card on the shelf, which the case captures.
    """
    stamp = _newer_receipt(sku, 1, found=1, reading=0)
    directory = send_routes.sends_dir() / stamp
    record = send_routes._read(directory)
    record["phase"] = "publishing"
    record["publish_started_at"] = record["at"]
    record["holder"] = {"pid": os.getppid()}
    # `_newer_receipt` dates the press in the same second as the press before it, and a press's
    # order is its second, then `pressed_ns`. Stamp this press the moment it is written, so it is
    # the newest receipt, as a press in flight is.
    record["pressed_ns"] = time.time_ns()
    send_routes._write(directory, record)
    return stamp


class _CommitFails:
    """The store's connection, with COMMIT refused and everything else passed through
    (ROLLBACK included, so the real transaction is really undone, as a disk error leaves it)."""

    def __init__(self, conn, refused: List[str]):
        self._conn = conn
        self._refused = refused

    def execute(self, sql, *args, **kwargs):
        if str(sql).strip().upper() == "COMMIT":
            self._refused.append(str(sql))
            raise sqlite3.OperationalError("disk I/O error")
        return self._conn.execute(sql, *args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._conn, name)


@contextmanager
def _store_commit_fails(after_lock=None):
    """Makes the COMMIT of every store write fail (a disk error at COMMIT, after every row was
    flushed) and yields the list of commits refused. Armed for the press alone: both patches are
    lifted on exit, before anything is read.

    `after_lock`, when given, runs once, right after a failed write has released the store's lock and
    before the next line of the press runs: the one moment a writer that takes the store's lock
    (a Dismiss) can land between a failed write and whatever the press does about it (D273, R-S4).
    The connection seam alone cannot reach it, because the lock is still held when COMMIT raises."""
    real_connect, real_exclusive = db.connect, files.exclusive
    refused: List[str] = []
    fired: List[bool] = []

    @contextmanager
    def exclusive(directory, *args, **kwargs):
        try:
            with real_exclusive(directory, *args, **kwargs):
                yield
        except BaseException:
            if not fired and Path(directory) == Store().directory:
                fired.append(True)
                after_lock()
            raise

    db.connect = lambda *args, **kwargs: _CommitFails(real_connect(*args, **kwargs), refused)
    if after_lock is not None:
        files.exclusive = exclusive
    try:
        yield refused
    finally:
        db.connect, files.exclusive = real_connect, real_exclusive


def _unheld_marks() -> Dict[str, object]:
    """Each receipt's `unheld`, by stamp: what a press that failed must leave exactly as it found it."""
    return {stamp: record.get("unheld") for stamp, record in send_routes._receipts()}


@contextmanager
def _patched(owner, name: str, value):
    """Swap one attribute for one case, and put it back whatever the case did."""
    before = getattr(owner, name)
    setattr(owner, name, value)
    try:
        yield
    finally:
        setattr(owner, name, before)


class _Died(BaseException):
    """A server dying mid-press, as the code under test sees it: nothing after this line runs,
    and no `except Exception` catches it."""


def _markdown_dir(
    home: Path,
    stamp: str,
    price: str = "19.99",
    *,
    at: Optional[str] = None,
    also: Tuple[str, ...] = (),
    extra: Optional[Dict[str, str]] = None,
) -> Path:
    """A mark-down directory holding one price row for Articuno, as `reprice list` writes it.

    WITH ITS SURVEY, which the send reads twice (the owner's ruling, 2026-09-26): its `at` says
    whether the read is fresh enough to send from, and its asking price is the price the screen
    drew, which the fresh read must still show. The asking price is the fixture's market price,
    the same figure `_live_export_bytes` puts live. `at` defaults to now. `also` names more SKUs,
    each with its own row at the same price. `extra` is SKU -> price for more rows, each read and
    priced the same way."""
    directory = home / "inventory" / "markdowns" / stamp
    directory.mkdir(parents=True)
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    prices = {ARTICUNO_SKU: price, **{sku: price for sku in also}, **(extra or {})}
    originals = {sku: source.by_sku()[sku] for sku in prices}
    tcgcsv.write_csv(
        directory / cmd_reprice.IMPORT,
        source.header,
        [dict(originals[sku], **{tcgcsv.QUANTITY_COLUMN: "0", tcgcsv.PRICE_COLUMN: each}) for sku, each in prices.items()],
    )
    files.write_json(
        directory / cmd_reprice.SURVEY,
        {
            "kind": "survey",
            "at": at or master.now(),
            "asked": {},
            "counts": {},
            "skus": [
                {
                    "sku": sku,
                    "standing": "offered",
                    "skip": None,
                    "name": original.get(tcgcsv.NAME_COLUMN, ""),
                    "asking": str(original.get(tcgcsv.MARKET_PRICE_COLUMN) or ""),
                    "live": 1,
                    "sealed": False,
                    "row": dict(original),
                }
                for sku, original in originals.items()
            ],
        },
    )
    return directory


def _live_export_priced(quantities: Dict[str, int], prices: Dict[str, str]) -> bytes:
    """A live export holding these quantities, and these marketplace prices where named."""
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    by_sku = source.by_sku()
    rows = []
    for sku, quantity in quantities.items():
        row = dict(by_sku[sku], **{tcgcsv.LIVE_QUANTITY_COLUMN: str(quantity)})
        if sku in prices:
            row[tcgcsv.PRICE_COLUMN] = prices[sku]
        rows.append(row)
    path = Path(tempfile.mkdtemp()) / "live.csv"
    tcgcsv.write_csv(path, source.header, rows)
    return path.read_bytes()


def _dead_pid() -> int:
    gone = subprocess.Popen(["true"])
    gone.wait()
    return gone.pid


def _markdown_said(stamp: str) -> Optional[str]:
    """The word `GET /pipeline/sends` has for one mark-down, or None."""
    return send_routes.do_sends().get("markdowns", {}).get(stamp)


def check_send_review_r3(checks: Checks) -> None:
    """The round-2 adversarial review's failures (F1-F6, and three more), each red first.

    EVERY CASE HERE WENT RED ON THE ROUND-2 BUILD. A failure after the receipt was written left
    it "sending" for as long as the server lived; a mark-down press that died left a claim
    nothing released; the check read a missing baseline as zero; a press that sent nothing
    left a claim; the stale half of the claim had no case; a listing row could carry no copy;
    and a downloaded file offered its copies back after one check, although the owner may have
    uploaded it late. (Round 3's price wait had a case here too. Round 4 removed the wait, whose
    premise was false, and `check_send_review_r4`'s H3 case proves the price a send carries.)
    """
    checks.note("")
    checks.note("SEND REVIEW, ROUND 3 — what the round-2 review found, each red first")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))
    empty = {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0}
    real_run_sync = pipeline_routes._run_sync

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    def receipt(stamp):
        return [s for s in send_routes.do_sends()["sends"] if s["stamp"] == stamp][0]

    def press(run_dir):
        return _route_refusal(
            lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        )

    def apply_says(stamp, closed=None):
        """What the file's write says of an unconfirmed send. It writes the price the fixture holds, so no price changes.
        `closed` is why the read takes no file, or None where it is open and the file is written."""
        directory = pipeline_routes._markdowns_dir() / stamp
        files.write_json(directory / cmd_reprice.MANIFEST, {"at": master.now(), "asked": {}, "skus": {}})
        answer = pipeline_routes.do_markdown_apply(
            stamp, {"edits": [{"sku": ARTICUNO_SKU, "price": "19.99"}], "write": True, "typed": [ARTICUNO_SKU]}
        )
        checks.equal(
            (answer["wrote"], answer["closed"]), (closed is None, closed),
            f"{stamp}: a read whose prices are live or held takes no file",
        )
        return answer.get("unconfirmed")

    def table_sent(stamp):
        return pipeline_routes.do_markdown_table(stamp).get("sent")

    # --------------------------- F1: the emit step times out after the receipt is written
    with _case(checks, "F1: a timed-out step after the receipt"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)

        def timed_out(argv, timeout):
            code, console = real_run_sync(argv, timeout)
            if len(argv) > 1 and argv[1] == "emit":
                # THE CHILD COMMITTED, THEN THE WAIT RAN OUT: the copies are counted and the
                # press never heard so.
                raise pipeline_routes.PipelineRefusal(
                    HTTPStatus.GATEWAY_TIMEOUT, "step_timed_out", "emit did not finish"
                )
            return code, console

        with _patched(pipeline_routes, "_run_sync", timed_out):
            code = press(run_dir)
        checks.equal(
            code, "send_unknown",
            "F1: A STEP THAT TIMES OUT AFTER THE COPIES WERE COUNTED is unknown",
        )
        sends = send_routes.do_sends()["sends"]
        stamp = sends[0]["stamp"] if sends else ""
        checks.ok(
            bool(sends) and sends[0]["state"] == "unknown" and sends[0]["held"],
            f"F1: the receipt reads unknown and holds its cards, never 'sending': "
            f"{[(s['state'], s['held']) for s in sends]}",
        )
        checks.equal(_posts(portal), [], "F1: and nothing reached TCGplayer's write side")
        if stamp:
            _age_receipt(stamp)
            portal["live"] = _live_export_bytes(empty)
            send_routes.do_live_check({})
            after = receipt(stamp)
            checks.ok(
                after["state"] == "short" and after["takeable"] == 4 and not after["held"],
                f"F1: THE CHECK PAST THE WAIT RESOLVES IT: none found, the hold released, all "
                f"four offered back: {after['state']}, {after['takeable']}, held {after['held']}",
            )

    # --------------------------- F1: any other error before "sending"
    with _case(checks, "F1: an error before sending"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)

        def broken(_skus):
            raise RuntimeError("the store read broke")

        with _patched(send_routes, "_gone_names", broken):
            code = press(run_dir)
        checks.equal(code, "send_unknown", "F1: AN ERROR AFTER THE COPIES WERE COUNTED is unknown")
        sends = send_routes.do_sends()["sends"]
        checks.ok(
            bool(sends) and sends[0]["state"] == "unknown" and sends[0]["held"]
            and bool(sends[0]["check_after"]),
            f"F1: unknown, held, and it says when Banchi checks: "
            f"{[(s['state'], s['held'], s['check_after']) for s in sends]}",
        )
        checks.equal(pushed(ARTICUNO_SKU), 3, "F1: and the copies stay counted until the check")

    # --------------------------- F1: a timeout before anything was counted leaves nothing
    with _case(checks, "F1: a timeout before the count"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)

        def never_ran(argv, timeout):
            if len(argv) > 1 and argv[1] == "emit":
                raise pipeline_routes.PipelineRefusal(
                    HTTPStatus.GATEWAY_TIMEOUT, "step_timed_out", "emit did not finish"
                )
            return real_run_sync(argv, timeout)

        with _patched(pipeline_routes, "_run_sync", never_ran):
            code = press(run_dir)
        checks.equal(code, "step_timed_out", "F1: a step that counted nothing is its own refusal")
        checks.equal(
            (send_routes.do_sends()["sends"], Store().read().send_claims.live(), pushed(ARTICUNO_SKU)),
            ([], [], 0),
            "F1: and it leaves no receipt, no claim and no copy counted",
        )

    # ------------- F2: a mark-down press that died leaves a claim the check resolves
    for died_at, pushed_first in (("the live read", False), ("the publish", True)):
        label = f"F2: a mark-down press that died at {died_at}"
        with _case(checks, label), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-130000")
            if pushed_first:
                pipeline_routes._write_push(
                    directory,
                    {"upload_id": "u-7", "rows": 1, "accepted": 1, "messages": [],
                     "pushed_at": "2026-09-24T13:00:05+00:00", "published_at": None},
                )
            with Store().write() as writable:
                claim = writable.send_claims.claim(
                    "md-20260924-130000", "markdown", {ARTICUNO_SKU: 0}, pid=_dead_pid()
                )
                claim.started_at = "2026-09-01T13:00:00+00:00"
                writable.send_claims.entries[claim.stamp] = claim
            checks.equal(
                apply_says(directory.name, closed="held"), True,
                f"{label}: A CLAIM STILL HELD: the file's write says the send is unconfirmed",
            )
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes(empty)
            try:
                send_routes.do_send({"runs": [run_dir.name], "confirm": True})
                code, said = None, ""
            except pipeline_routes.PipelineRefusal as refusal:
                code, said = refusal.code, str(refusal)
            checks.ok(
                code == "price_change_held" and "price change" in said and "pressed at 8:00 AM" in said
                and "UTC" not in said,
                f"{label}: THE LISTING SEND NAMES THE MARK-DOWN THAT BLOCKS IT: {code}: {said}",
            )
            checks.ok(
                send_routes.do_sends()["due"],
                f"{label}: A DEAD PRESS'S CLAIM IS AN UNKNOWN MARK-DOWN, and past its wait the "
                f"check is due",
            )
            # TCGplayer's price is still the old one: the file never went live.
            portal["live"] = _live_export_priced(empty, {ARTICUNO_SKU: "25.00"})
            send_routes.do_live_check({})
            checks.equal(
                Store().read().send_claims.live(),
                [],
                f"{label}: THE CHECK RELEASES THE DEAD PRESS'S CLAIM, with no price re-sent",
            )
            checks.equal(
                [name for name in _posts(portal) if name == "movetolive"],
                [],
                f"{label}: and nothing was published to clear it",
            )
            portal["live"] = _live_export_bytes(empty)
            sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
            checks.equal(sent["copies"], 4, f"{label}: and the listing send goes through after it")

    # ------------------------- F2: an error inside a mark-down press is held, not stuck
    with _case(checks, "F2: an error inside a mark-down press"), send_portal() as portal, \
            synced_home() as home:
        directory = _markdown_dir(home, "20260924-140000")
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})

        def broken_push(rows, filename="import.csv", *, listing=False):
            raise RuntimeError("the socket broke in a way nothing names")

        checks.equal(
            apply_says(directory.name), None,
            "F2: before the first send, the file's write says no send is unconfirmed",
        )
        with _patched(tcg_import, "push_to_staged", broken_push):
            code = _route_refusal(
                lambda: send_routes.do_markdown_send(directory.name, {"confirm": True})
            )
        checks.equal(code, "send_unknown", "F2: AN ERROR MID-PRESS is unknown, not a crash")
        record = pipeline_routes._read_push(directory) or {}
        checks.ok(
            bool(record.get("unknown")) and bool(record.get("check_after")),
            f"F2: and the receipt says so, with its wait: {sorted(record)}",
        )
        checks.equal(_markdown_said(directory.name), "unknown", "F2: and the status read calls it unknown")
        checks.equal(
            (record.get("unknown") or {}).get("silent"), None,
            "F2: and a press TCGplayer never answered is not put down to Banchi",
        )
        checks.equal(apply_says(directory.name, closed="held"), True, "F2: AFTER AN UNKNOWN SEND the file's write says it is unconfirmed")
        checks.equal(table_sent(directory.name), None, "F2: and the table names nothing sent for a read that is not published")
        record["check_after"] = "2000-01-01T00:00:00+00:00"
        pipeline_routes._write_push(directory, record)
        send_routes.do_live_check({})
        checks.equal(Store().read().send_claims.live(), [], "F2: and the check past the wait releases it")
        checks.equal(_markdown_said(directory.name), "not_live", "F2: and the status read then says it did not go live")

    # ------------------- the claim's release fails AFTER TCGplayer published: never a plain 5xx
    release, real_now = send_routes._release, clock.now

    def cannot_release(stamp, by):
        if by == "published":
            raise files.StoreError("the store could not be written")
        release(stamp, by)

    for which in ("mark-down", "listing"):
        label = f"a {which} publish whose release fails"
        with _case(checks, label), send_portal() as portal, synced_home() as home:
            if which == "mark-down":
                directory = _markdown_dir(home, "20260924-141500")
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
                path, payload = f"/pipeline/markdowns/{directory.name}/send", {"confirm": True}
            else:
                run_dir, _ = seam_run(checks, cards)
                portal["live"] = _live_export_bytes(empty)
                path, payload = "/pipeline/send", {"runs": [run_dir.name], "confirm": True}
            if which == "mark-down":
                checks.equal(table_sent(directory.name), None, f"{label}: before the send, the table names nothing sent")
            with _patched(send_routes, "_release", cannot_release):
                status, body = _send_over_wire(payload, path)
            checks.equal(len(portal["moved"]), 1, f"{label}: TCGplayer did publish")
            checks.equal(
                (status, (body.get("error") or {}).get("code")),
                (409, "send_unknown"),
                f"{label}: ONCE PRICES MAY BE LIVE the press answers send_unknown, never a plain 5xx",
            )
            checks.equal(((body.get("error") or {}).get("data") or {}).get("silent"), "banchi",
                         f"{label}: and it says Banchi, not TCGplayer, is who could not say")
            checks.equal(len(Store().read().send_claims.live()), 1, f"{label}: and the claim is left")
            if which == "mark-down":
                checks.equal(
                    _markdown_said(directory.name), "unknown",
                    f"{label}: A CLAIM STILL HELD IS NOT SETTLED: the status read says unknown over a published record",
                )
                checks.equal(apply_says(directory.name, closed="published"), True, f"{label}: and the file's write says it is unconfirmed")
                checks.equal(table_sent(directory.name), [ARTICUNO_SKU], f"{label}: and the table names what was sent")
            if which == "listing":
                for stamp, _record in send_routes._receipts():
                    _age_receipt(stamp)
            with _patched(clock, "now", lambda: real_now() + timedelta(days=1)):
                send_routes.do_live_check({})
            checks.equal(Store().read().send_claims.live(), [], f"{label}: and the live check past the wait settles it")
            if which == "mark-down":
                checks.equal(_markdown_said(directory.name), "live", f"{label}: and the status read then says it is live")
                checks.equal(apply_says(directory.name, closed="published"), None, f"{label}: after a confirmed send, the file's write says none is unconfirmed")

    # ------------------- TCGplayer published, then the receipt itself cannot be written
    real_write, real_push = send_routes._write, pipeline_routes._write_push

    def cannot_record(directory, record, real_write=real_write):
        if record.get("published_at"):
            raise files.StoreError("the receipt could not be written")
        real_write(directory, record)

    def cannot_record_push(directory, record, real_push=real_push):
        if record.get("published_at"):
            raise files.StoreError("the receipt could not be written")
        real_push(directory, record)

    for which in ("mark-down", "listing"):
        label = f"a {which} publish whose receipt cannot be written"
        with _case(checks, label), send_portal() as portal, synced_home() as home:
            if which == "mark-down":
                directory = _markdown_dir(home, "20260924-141600")
                portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
                path, payload = f"/pipeline/markdowns/{directory.name}/send", {"confirm": True}
            else:
                run_dir, _ = seam_run(checks, cards)
                portal["live"] = _live_export_bytes(empty)
                path, payload = "/pipeline/send", {"runs": [run_dir.name], "confirm": True}
            with _patched(send_routes, "_write", cannot_record), \
                    _patched(pipeline_routes, "_write_push", cannot_record_push):
                status, body = _send_over_wire(payload, path)
            checks.equal(len(portal["moved"]), 1, f"{label}: TCGplayer did publish")
            checks.equal((status, (body.get("error") or {}).get("code")), (409, "send_unknown"),
                         f"{label}: the press answers send_unknown")
            kept = (
                pipeline_routes._read_push(directory) if which == "mark-down"
                else send_routes._receipts()[0][1]
            )
            checks.equal(
                ((kept or {}).get("unknown") or {}).get("silent"), "banchi",
                f"{label}: and the receipt keeps that Banchi could not say, for a later read of it",
            )

    # ------------------- a held mark-down, then another price written: the check judges what was SENT
    for what, shown, word in (
        ("shows the sent price", "19.99", "live"),
        ("still shows the old price", "25.00", "not_live"),
    ):
        label = f"an apply under a held mark-down, and TCGplayer {what}"
        with _case(checks, label), send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260924-160000")
            files.write_json(directory / cmd_reprice.MANIFEST, {"at": master.now(), "asked": {}, "skus": {}})
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            portal["published_then_5xx"] = True
            checks.equal(
                _route_refusal(lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})),
                "send_unknown",
                f"{label}: the send of 19.99 is held",
            )
            wrote = pipeline_routes.do_markdown_apply(
                directory.name,
                {"edits": [{"sku": ARTICUNO_SKU, "price": "21.00"}], "write": True, "typed": [ARTICUNO_SKU]},
            )
            checks.equal((wrote["wrote"], wrote["closed"]), (False, "held"), f"{label}: and no file is written under the hold")
            record = pipeline_routes._read_push(directory) or {}
            record["check_after"] = "2000-01-01T00:00:00+00:00"
            pipeline_routes._write_push(directory, record)
            portal["live"] = _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: shown})
            send_routes.do_live_check({})
            checks.equal(Store().read().send_claims.live(), [], f"{label}: the check settles the hold")
            checks.equal(
                _markdown_said(directory.name), word,
                f"{label}: THE CHECK JUDGES THE SENT ROWS, never the file written after the send: {word}",
            )

    # ------------------- a price written while the press reads what is live: the press sends what it took
    label = "an apply during the press's live read"
    with _case(checks, label), send_portal() as portal, synced_home() as home:
        directory = _markdown_dir(home, "20260924-161000")
        files.write_json(directory / cmd_reprice.MANIFEST, {"at": master.now(), "asked": {}, "skus": {}})
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        portal["published_then_5xx"] = True
        fetch = send_routes._fetch_live

        applied: List[dict] = []

        def fetch_then_apply(*args, applied=applied, **kwargs):
            answer = fetch(*args, **kwargs)
            applied.append(pipeline_routes.do_markdown_apply(
                directory.name,
                {"edits": [{"sku": ARTICUNO_SKU, "price": "21.00"}], "write": True, "typed": [ARTICUNO_SKU]},
            ))
            return answer

        with _patched(send_routes, "_fetch_live", fetch_then_apply):
            code = _route_refusal(lambda: send_routes.do_markdown_send(directory.name, {"confirm": True}))
        checks.equal(code, "send_unknown", f"{label}: the send is held")
        checks.equal(
            [(one["wrote"], one["closed"]) for one in applied], [(False, "held")],
            f"{label}: the apply during the press writes no file",
        )
        checks.equal(
            [row["MyPrice"] for row in portal["rows"]], ["19.99"],
            f"{label}: THE PRESS PUSHES THE PRICE IT TOOK, not the one written while it ran",
        )
        record = pipeline_routes._read_push(directory) or {}
        record["check_after"] = "2000-01-01T00:00:00+00:00"
        pipeline_routes._write_push(directory, record)
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: "19.99"})
        send_routes.do_live_check({})
        checks.equal(_markdown_said(directory.name), "live", f"{label}: and the check judges that price")

    # ------------------- a row the press leaves out is not among the sent rows
    label = "a mark-down with one row left out"
    with _case(checks, label), send_portal() as portal, synced_home() as home:
        directory = _markdown_dir(home, "20260924-162000", also=(DUNSPARCE_SKU,))
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0})
        answer = send_routes.do_markdown_send(directory.name, {"confirm": True})
        checks.equal([note["sku"] for note in answer["left"]], [DUNSPARCE_SKU], f"{label}: the press names it")
        kept = directory / "sent.csv"
        checks.equal(
            sorted(tcgcsv.sku_cell(row) for row in tcgcsv.read_export(kept).rows) if kept.is_file() else None,
            [ARTICUNO_SKU],
            f"{label}: SENT.CSV HOLDS ONLY WHAT WENT",
        )
        checks.equal(
            sorted(cmd_reprice.published_recently()), [ARTICUNO_SKU],
            f"{label}: and the publish window names no card that was left out",
        )

    # ------------------- the press writes and releases between the status read's two reads
    label = "a press that finishes between the two reads"
    with _case(checks, label), send_portal(), synced_home() as home:
        directory = _markdown_dir(home, "20260924-163000")
        record = {"upload_id": "u-9", "rows": 1, "accepted": 1, "messages": [],
                  "pushed_at": "2026-09-24T16:30:05+00:00", "published_at": None}
        pipeline_routes._write_push(directory, record)
        stamp = "md-20260924-163000"
        with Store().write() as writable:
            writable.send_claims.claim(stamp, "markdown", {ARTICUNO_SKU: 0}, pid=os.getppid())
        claims = type(Store().read().send_claims)
        read_claims, read_push = claims.live, pipeline_routes._read_push
        finished: List[bool] = []

        def finish_after(answer):
            # The press ends right after whichever read comes first, once.
            if not finished:
                finished.append(True)
                pipeline_routes._write_push(directory, dict(record, published_at="2026-09-24T16:30:10+00:00"))
                send_routes._release(stamp, "published")
            return answer

        def claims_then_finish(self, *args, **kwargs):
            return finish_after(read_claims(self, *args, **kwargs))

        def push_then_finish(path):
            return finish_after(read_push(path))

        words: Dict[str, str] = {}
        with _patched(claims, "live", claims_then_finish), _patched(pipeline_routes, "_read_push", push_then_finish):
            send_routes._markdown_records(words)
        checks.ok(bool(finished), f"{label}: the press did finish between the reads")
        checks.ok(
            words.get(directory.name) in ("sending", "live"),
            f"{label}: A PRESS THAT PUBLISHED IS NEVER TOLD AS NOT LIVE, nor left with no word: {words.get(directory.name)}",
        )
        checks.equal(_markdown_said(directory.name), "live", f"{label}: and the next read says it is live")

    # ------------------- a receipt that will not parse says nothing either way
    for what, garbled, word in (("no receipt", False, "not_live"), ("a receipt that will not parse", True, None)):
        label = f"a mark-down with {what} and no claim"
        with _case(checks, label), synced_home() as home:
            directory = _markdown_dir(home, "20260924-164000")
            if garbled:
                (directory / pipeline_routes.PUSH_RECORD).write_text("{", encoding="utf-8")
            checks.equal(_markdown_said(directory.name), word, f"{label}: the status read's word is {word}")

    # ------------------- a second price change over a mark-down that is running, or waits on the check
    for what, holder, word, code, said_of_it in (
        ("running", os.getppid, "sending", "send_in_progress", "is being sent to TCGplayer now"),
        ("held", _dead_pid, "unknown", "price_change_held", "TCGplayer has not confirmed it"),
    ):
        label = f"a second price change over a {what} mark-down"
        with _case(checks, label), send_portal() as portal, synced_home() as home:
            with Store().write() as writable:
                claim = writable.send_claims.claim(
                    "md-20260924-130000", "markdown", {ARTICUNO_SKU: 0}, pid=holder()
                )
                claim.started_at = "2026-09-24T13:00:00+00:00"
                writable.send_claims.entries[claim.stamp] = claim
            directory = _markdown_dir(home, "20260924-150000")
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
            checks.equal(_markdown_said("20260924-130000"), word, f"{label}: the status read says {word}")
            try:
                send_routes.do_markdown_send(directory.name, {"confirm": True})
                got, said = None, ""
            except pipeline_routes.PipelineRefusal as refusal:
                got, said = refusal.code, str(refusal)
            checks.equal(got, code, f"{label}: the press is refused by name")
            checks.ok("UTC" not in said, f"{label}: the time is the store's local time, not UTC: {said}")
            checks.ok(
                re.search(r"price change pressed at 0?8:00", said) is not None and said_of_it in said,
                f"{label}: and it says which price change holds the card, and where that stands: {said}",
            )
            checks.equal(portal["calls"], [], f"{label}: and TCGplayer is asked nothing")

    # ------------------- F4: the server dies after emit counted, before the baseline
    with _case(checks, "F4: a death before the baseline"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        # TCGplayer already holds two Articuno the store never recorded, so the guard sends one.
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0})

        def died(_path):
            raise _Died()

        try:
            with _patched(send_routes, "_copies", died):
                send_routes.do_send({"runs": [run_dir.name], "confirm": True, "press_id": "press-died"})
        except _Died:
            pass
        stamp = send_routes._receipts()[0][0]
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record["holder"] = {"pid": _dead_pid(), "proc_start": "gone"}
        send_routes._write(directory, record)
        checks.equal(
            receipt(stamp).get("press_id"),
            "press-died",
            "THE RECEIPT OF A SEND THAT DIED IN THE MIDDLE GIVES ITS PRESS'S ID BACK",
        )
        record["phase"] = "deciding"
        record.pop("unknown", None)
        record.pop("check_after", None)
        send_routes._write(directory, record)
        checks.equal(receipt(stamp)["state"], "unknown", "F4: a press that died after the count is unknown")
        # NOTHING WAS PUSHED. TCGplayer still holds the two it held before.
        _age_receipt(stamp)
        send_routes.do_live_check({})
        after = receipt(stamp)
        checks.ok(
            after["state"] == "short" and after["takeable"] == 2,
            f"F4: THE CHECK READS THE BASELINE TAKEN BEFORE THE COUNT: two live before, two now, "
            f"so neither copy this send counted went, and both come back: {after['state']}, "
            f"{after['takeable']}, {after['check']}",
        )

    # ------------------------------------------ F5: a press that sends nothing claims nothing
    with _case(checks, "F5: a press that sends nothing"), send_portal() as portal, \
            synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        before = sorted(Store().read().send_claims.entries.keys())
        checks.equal(press(run_dir), "nothing_to_send", "F5: a second press has nothing to send")
        after_rows = sorted(Store().read().send_claims.entries.keys())
        checks.equal(
            (after_rows, Store().read().send_claims.live()),
            (before, []),
            "F5: A PRESS THAT SENDS NOTHING WRITES NO CLAIM, live or released",
        )

    # ------------- F5b: one unreadable live claim must not kill the Sends list (DEBT59)
    with _case(checks, "F5b: an unreadable live claim"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        conn = db.connect(Store().directory)
        try:
            conn.execute(
                "INSERT INTO send_claims (key, pid, state, started_at, kind, payload) "
                "VALUES ('bad-row', 1, 'live', '2026-09-01T00:00:00+00:00', 'send', '{\"pid\": \"x\"}')"
            )
            conn.commit()
        finally:
            conn.close()
        try:
            listed = send_routes.do_sends()
        except Exception as exc:  # noqa: BLE001
            listed = {"sends": [], "unreadable_claims": repr(exc)}
        checks.equal(
            ([row["stamp"] for row in listed["sends"]], listed["unreadable_claims"]),
            ([sent["stamp"]], 1),
            "F5b: THE LIST DRAWS EVERY READABLE SEND AND FLAGS THE UNREADABLE CLAIM",
        )
        try:
            Store().read().send_claims.overlap([ARTICUNO_SKU])
            refused = False
        except files.UnreadableClaim:
            refused = True
        checks.ok(refused, "F5b: and a path that guards a send still refuses over that claim")

    # ------------- F5d: an unreadable live claim blocks the press until a person releases it (DEBT59)
    with _case(checks, "F5d: release an unreadable claim"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        conn = db.connect(Store().directory)
        try:
            conn.execute(
                "INSERT INTO send_claims (key, pid, state, started_at, kind, payload) "
                "VALUES ('bad-row', 1, 'live', '2026-09-01T00:00:00+00:00', 'listing', '{\"pid\": \"x\"}')"
            )
            conn.commit()
        finally:
            conn.close()
        copies_before = Store().read().send_claims.entries.source.count()
        try:
            send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            blocked = False
        except Exception as exc:  # noqa: BLE001
            blocked = getattr(exc, "code", "") == "claim_unreadable" and "UnreadableClaim" not in str(exc)
        checks.ok(blocked, "F5d: AN UNREADABLE LIVE CLAIM BLOCKS THE PRESS, it is never skipped")
        checks.equal(
            Store().read().send_claims.entries.source.count(),
            copies_before,
            "F5d: the blocked press wrote no claim",
        )
        listed = send_routes.do_sends()
        checks.equal(
            listed["unreadable"],
            [{"key": "bad-row", "kind": "listing", "started_at": "2026-09-01T00:00:00+00:00"}],
            "F5d: THE LIST DRAWS THE UNREADABLE CLAIM BY KEY, kind and start",
        )
        checks.equal(
            _route_refusal(lambda: send_routes.do_release_unreadable("bad-row", {})),
            "confirm_required",
            "F5d: release asks for a confirm",
        )
        checks.equal(
            _route_refusal(lambda: send_routes.do_release_unreadable("md-20260901-101500", {})),
            "confirm_required",
            "F5d: a mark-down's claim asks for a confirm too",
        )
        try:
            send_routes.do_release_unreadable("md-20260901-101500", {})
            said = ""
        except pipeline_routes.PipelineRefusal as caught:
            said = str(caught)
        checks.ok("price change is not confirmed" in said, "F5d: and that confirm says the price change is unconfirmed")
        checks.equal(
            _route_refusal(lambda: send_routes.do_release_unreadable("no-such", {"confirm": True})),
            "no_such_unreadable_claim",
            "F5d: a key that is not unreadable is a 404, nothing written",
        )
        answer = send_routes.do_release_unreadable("bad-row", {"confirm": True})
        checks.equal(
            (answer["released"]["key"], answer["status"]["unreadable"]),
            ("bad-row", []),
            "F5d: RELEASE ANSWERS A RECEIPT and the list no longer carries the claim",
        )
        tomb = json.loads(Store().read().send_claims.entries.source.get("bad-row"))
        checks.equal(
            (tomb["state"], tomb["released_by"], tomb["unreadable_was"]),
            ("released", "operator", '{"pid": "x"}'),
            "F5d: the row stays as a tombstone that keeps the original text",
        )
        freed = send_routes.do_restore_unreadable("bad-row", {})["status"]["unreadable"]
        checks.equal(
            (len(freed), _route_refusal(lambda: send_routes.do_restore_unreadable("bad-row", {}))),
            (1, "nothing_to_restore"),
            "F5d: UNDO PUTS THE ROW BACK LIVE, and a second undo is refused",
        )
        send_routes.do_release_unreadable("bad-row", {"confirm": True})
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True})["send"]
        checks.ok(sent["stamp"], "F5d: RELEASE FREES THE PRESS: it sends")

    # ------------- F5e: a READABLE live claim cannot be released from here (DEBT59)
    with _case(checks, "F5e: a readable claim is not releasable by key"), synced_home():
        with Store().write() as writable:
            writable.send_claims.claim("20260901-101500", sendclaims.KIND_LISTING, {"S1": 1}, pid=os.getpid())
        checks.equal(
            _route_refusal(lambda: send_routes.do_release_unreadable("20260901-101500", {"confirm": True})),
            "no_such_unreadable_claim",
            "F5e: A READABLE CLAIM IS REFUSED, and it is the held send's own way out that frees it",
        )
        checks.equal(
            [claim.stamp for claim in Store().read().send_claims.live()],
            ["20260901-101500"],
            "F5e: and the claim is still live",
        )

    # ------------- F5c: a copy `set_state` could not stamp is named in the emit result
    with _case(checks, "F5c: unstamped copies are named"):
        from types import SimpleNamespace as NS
        from cli import cmd_emit

        class NoRecord:
            cards: dict = {}

            def set_state(self, key, state, **kw):
                return False

        position = NS(box=1, index=7)
        match = NS(
            sku="S1", row={}, condition="NM", live_positions=[position],
            uncommitted_positions=[position],
        )
        writable = NS(inventory=NoRecord())
        _, _, single = cmd_emit._stamp_single(
            writable, NS(matches={"S1": match}, joins={}), {"S1"}, {}, NS(name="r"), {}, {}
        )
        leg = NS(run="r", match=match)
        row = NS(sku="S1", game=None, legs=[leg], match=match)
        plan = NS(skus=[row], live_keys={"S1": set()})
        _, _, merged = cmd_emit._stamp_merged(writable, plan, {"S1"}, {})
        said: List[str] = []
        cmd_emit._report_unstamped(merged, said.append)
        checks.ok(
            len(single) == 1 and len(merged) == 1 and any("unstamped" in line for line in said),
            f"F5c: BOTH STAMP PATHS COUNT THE MISS AND THE RESULT SAYS SO: {single} {merged} {said}",
        )

    # --------------- F6: a hand emit between a press's plan and its save refuses the press
    with _case(checks, "F6: the stale half of the claim"), synced_home():
        run_dir, _ = seam_run(checks, cards)
        from cli import __main__ as entry
        from cli import cmd_emit

        real_guard = cmd_emit._apply_guard
        own = Path(tempfile.mkdtemp())
        interleaved: List[bool] = []

        def plan_then_hand_emit(*args, **kwargs):
            # `_apply_guard` RUNS AFTER THE PLAN IS DECIDED AND BEFORE THE STORE WRITE: the
            # exact gap the stale check covers. The hand emit lands in it, once (it runs this
            # same function itself).
            if not interleaved:
                interleaved.append(True)
                with quiet():
                    entry.main(["emit", str(run_dir.directory)])
            return real_guard(*args, **kwargs)

        with _patched(cmd_emit, "_apply_guard", plan_then_hand_emit), quiet() as said:
            code = entry.main(
                ["emit", str(run_dir.directory), "--send-dir", str(own),
                 "--send-claim", "20260924-150000-cccccc"]
            )
        claim_line = send_routes._json_line(said.getvalue(), "send_claim") or {}
        checks.ok(
            code == 1 and ARTICUNO_SKU in (claim_line.get("stale") or []),
            f"F6: A HAND EMIT THAT SAVED WHILE THE PRESS DECIDED makes the press refuse, naming "
            f"the moved card: exit {code}, {claim_line}",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), Store().read().send_claims.get("20260924-150000-cccccc")),
            (3, None),
            "F6: and the copies are counted once, by the hand emit, with no claim written",
        )

    # --------- F6, the live half: a live count that moves between a press's plan and its save
    # THE SAME GAP, AND THE MOVER IS TCGPLAYER'S LIVE COUNT, NOT A HAND EMIT. The stale check reads
    # `live` with `pushed` and `staged` (`_listing_basis`, the round-3 review's F3). A check that
    # compares only the last two passes the F6 block above, so this block is the one that goes red.
    with _case(checks, "F6: a live count that moves mid-press"), synced_home():
        run_dir, _ = seam_run(checks, cards)
        from cli import __main__ as entry
        from cli import cmd_emit

        def counts():
            listing = Store().read().inventory.listings.get(ARTICUNO_SKU)
            return (0, 0, 0) if listing is None else (listing.pushed, listing.staged, listing.live)

        real_guard = cmd_emit._apply_guard
        own = files.home() / "live-send"
        own.mkdir(parents=True, exist_ok=True)
        moves: List[tuple] = []

        def plan_then_live_moves(*args, **kwargs):
            # The gap, as F6 above: the plan is decided and the write has not begun. A reading of
            # TCGplayer's live count lands in it, and `pushed` and `staged` do not move.
            if not moves:
                before = counts()
                with Store().write() as writable:
                    listing = writable.inventory.listings.setdefault(
                        ARTICUNO_SKU, master.Listing(sku=ARTICUNO_SKU)
                    )
                    listing.observe_live(2, "2026-09-24T15:00:00+00:00")
                moves.append((before, counts()))
            return real_guard(*args, **kwargs)

        with _patched(cmd_emit, "_apply_guard", plan_then_live_moves), quiet() as said:
            code = entry.main(
                ["emit", str(run_dir.directory), "--send-dir", str(own),
                 "--send-claim", "20260924-160000-dddddd"]
            )
        checks.equal(
            moves[0] if moves else None,
            ((0, 0, 0), (0, 0, 2)),
            "PRECONDITION: the mid-press reading moved ARTICUNO's live count from 0 to 2, and "
            "left its pushed and staged counts where they were",
        )
        claim_line = send_routes._json_line(said.getvalue(), "send_claim") or {}
        checks.ok(
            code == 1 and ARTICUNO_SKU in (claim_line.get("stale") or []),
            f"F6: A LIVE COUNT THAT MOVED MID-PRESS makes the press refuse, naming the moved "
            f"card: exit {code}, {claim_line}",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), Store().read().send_claims.get("20260924-160000-dddddd")),
            (0, None),
            "F6: and nothing is counted sent, with no claim written",
        )

    # --------------------------- the listing door and a row that adds no copy
    # REVERSED IN ROUND 5 ON THE OWNER'S RULING (2026-09-24, "Allow mixed"): the listing door
    # takes a price-only row now, so a send can reprice live cards. `check_send_review_r5`.
    with _case(checks, "the listing door: a zero row"):
        good = {
            "Id": 0, "ProductConditionId": "123", "CategoryName": "Pokemon", "SetName": "S",
            "ProductName": "P", "ConditionName": "Near Mint", "AddToQuantity": "0",
            "MyPrice": "1.00", "ProOnlineStoreReserveQuantity": "", "ProOnlineStorePrice": "",
            "Number": "1/1",
        }
        checks.equal(
            _refusal_code_transport([good], listing=True),
            None,
            "A LISTING ROW THAT ADDS NO COPY IS A PRICE-ONLY ROW, D100's own shape (the mixed "
            "send, round 5)",
        )
        checks.equal(
            _refusal_code_transport([good], listing=False),
            None,
            "and the same row still passes the price door",
        )

    # --------- the orchestrator's call: a downloaded file takes back after a second check
    with _case(checks, "a downloaded file: take back after a second check"), \
            send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes(empty)
        stamp = send_routes.do_send({"runs": [run_dir.name], "download": True})["send"]["stamp"]
        _age_receipt(stamp)
        send_routes.do_live_check({})
        first = receipt(stamp)
        checks.ok(
            first["takeable"] == 0 and first["state"] == "written" and bool(first["take_back_after"]),
            f"A DOWNLOADED FILE IS NOT OFFERED BACK AFTER ONE CHECK: the owner may upload it "
            f"late. {first['state']}, {first['takeable']}, after {first['take_back_after']}",
        )
        checks.equal(
            send_routes.do_live_check({})["ran"], False, "and the second check waits one more wait"
        )
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        for key in ("checked_at", "first_checked_at"):
            if record.get(key):
                record[key] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        checks.ok(send_routes.do_sends()["due"], "one wait after the first check, the second is due")
        send_routes.do_live_check({})
        second = receipt(stamp)
        checks.equal(
            (second["state"], second["takeable"]),
            ("short", 4),
            "and a second check that still finds none offers all four back",
        )


class _GatedStore:
    """`Store`, with the first two `write()` calls held at a barrier until both arrive. Two
    presses at once then enter their store write together, which is the race a take-back must
    survive. Reads pass straight through."""

    gate: Optional[threading.Barrier] = None
    arrived: List[int] = []

    def __init__(self, *args, **kwargs):
        self._real = Store(*args, **kwargs)

    def read(self, *args, **kwargs):
        return self._real.read(*args, **kwargs)

    def write(self, *args, **kwargs):
        if self.gate is not None and len(self.arrived) < 2:
            self.arrived.append(1)
            with contextlib.suppress(threading.BrokenBarrierError):
                self.gate.wait()
        return self._real.write(*args, **kwargs)


def check_send_review_r5(checks: Checks) -> None:
    """Round 5: the mixed send (the owner's ruling, 2026-09-24: "Allow mixed"), and the order of
    two presses in one second. Each case went red on the round-4 build before the fix.

    ONE PRESS LISTS NEW COPIES AND REPRICES LIVE ONES. A card already live that this press adds
    no copy of, whose TYPED price differs from TCGplayer's, rides the send as a price-only row
    (Add to Quantity 0). It never claims, counts or takes back a copy. The check past the wait
    compares its price with TCGplayer's. A rule price never reaches a live listing this way.
    """
    checks.note("")
    checks.note("SEND REVIEW, ROUND 5 — the mixed send, and two presses in one second")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    def receipt(stamp):
        return [s for s in send_routes.do_sends()["sends"] if s["stamp"] == stamp][0]

    def typed(sku, price):
        book = corpus.Corpus.read()
        book.answers[sku] = corpus.Answer(value=price)
        book.write()

    def portal_rows(portal):
        return {
            row["ProductConditionId"]: (row["AddToQuantity"], row["MyPrice"]) for row in portal["rows"]
        }

    # ------------- M1: one press lists the new copy and reprices the live card
    with _case(checks, "M1: a mixed send"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        # THE SCREEN NAMES A 0 FOR EVERY ROW IT HOLDS OUT, one that waits for a tick or a price, so a long list sends
        # thousands beside the cards that go. Each pair reaches the real `emit` child as arguments.
        held_out = {str(700000 + number): 0 for number in range(6000)}
        checks.equal(
            _route_refusal(lambda: send_routes.do_send(
                {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0, **held_out}, "confirm": True}
            )),
            None,
            "M1: a send that holds out 6,001 rows at 0 is not refused for their number",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
            (3, 0),
            "M1: and it sends the three Articuno copies and none of a row held at 0",
        )
        # THE ARTICUNO WENT LIVE AT 22.03. The owner now types 30.00 for it, and the Dunsparce
        # is still unsent.
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"}
        )
        typed(ARTICUNO_SKU, "30.00")
        portal["rows"].clear()
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"}]})["send"]
        checks.equal(
            portal_rows(portal).get(ARTICUNO_SKU),
            ("0", "30.00"),
            "M1: THE LIVE CARD'S NEW PRICE RIDES THE SEND as a price-only row: Add to Quantity 0, "
            "at the typed 30.00",
        )
        checks.equal(
            portal_rows(portal).get(DUNSPARCE_SKU, ("?",))[0],
            "1",
            "M1: and the same press lists the new Dunsparce copy",
        )
        checks.equal(
            (pushed(ARTICUNO_SKU), pushed(DUNSPARCE_SKU)),
            (3, 1),
            "M1: A PRICE-ONLY ROW COUNTS NO COPY: the Articuno stays at three sent, the "
            "Dunsparce is one",
        )
        claim = Store().read().send_claims.get(sent["stamp"])
        checks.equal(
            dict(claim.skus) if claim else None,
            {DUNSPARCE_SKU: 1, ARTICUNO_SKU: 0},
            "M1: and the press claimed the card it adds a copy of, and the repriced card at 0 copies (round 6, S3)",
        )
        checks.equal(
            (sent["copies"], sent["prices"]),
            (1, 1),
            "M1: the receipt names one copy and one price change, apart",
        )
        conn = db.connect(files.inventory_dir())
        try:
            postings = [
                entry
                for entry in db.postings_for_sku(conn, ARTICUNO_SKU)
                if entry["source"] == "emit-price"
            ]
        finally:
            conn.close()
        checks.equal(
            [(entry["price"], entry["replaced"]) for entry in postings],
            [("30.00", "22.03")],
            "M1: the price change is a posting, and it names the live price it replaced (D243)",
        )
        # THE WAIT PASSES. TCGplayer shows the new price, and the Dunsparce never showed.
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "30.00"}
        )
        _age_receipt(sent["stamp"])
        send_routes.do_live_check({})
        after = receipt(sent["stamp"])
        checks.equal(
            (after["price_check"] or {}).get("matched"),
            1,
            "M1: THE CHECK PAST THE WAIT COMPARES THE PRICE with TCGplayer's, as a mark-down's does",
        )
        checks.equal(
            (after["state"], after["takeable"]),
            ("short", 1),
            "M1: and Take back offers only the copy it did not find, never the price row",
        )

    # ------------- M2: a price-only press; a rule price and an unchanged price send nothing
    with _case(checks, "M2: prices only"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        live = {ARTICUNO_SKU: 3, DUNSPARCE_SKU: 1}
        portal["live"] = _live_export_priced(live, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"})
        typed(ARTICUNO_SKU, "22.03")
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "22.03", "was": "22.03"}]})),
            "nothing_to_send",
            "M2: A TYPED PRICE TCGPLAYER ALREADY SHOWS IS NO CHANGE, and a RULE price that differs "
            "from the live one (the Dunsparce) never reaches a live listing: nothing is sent",
        )
        typed(ARTICUNO_SKU, "25.00")
        portal["rows"].clear()
        sent = send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "25.00", "was": "22.03"}]})["send"]
        checks.equal(
            portal_rows(portal),
            {ARTICUNO_SKU: ("0", "25.00")},
            "M2: A PRESS OF PRICE CHANGES ONLY SENDS AND MAKES LIVE, one price-only row",
        )
        checks.equal(
            (sent["state"], sent["copies"], sent["prices"], pushed(ARTICUNO_SKU)),
            ("waiting", 0, 1, 3),
            "M2: its receipt waits for the check, and no copy was counted",
        )

        def row_says() -> tuple:
            rows = pipeline_routes.do_pipeline_worklist([])["live"]
            row = next((one for one in rows if one["sku"] == ARTICUNO_SKU), {})
            return (row.get("asking"), row.get("sent_price"), row.get("sent_read"))

        checks.equal(
            row_says(), ("22.03", "25.00", None),
            "M2: the export still asks the old price, so the row says the saved price went, off the send's receipt",
        )
        typed(ARTICUNO_SKU, "26.00")
        checks.equal(row_says(), ("22.03", "25.00", None), "M2: and the price it names is the one sent, never the one saved since")
        typed(ARTICUNO_SKU, "25.00")
        portal["live"] = _live_export_priced(live, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"})
        _age_receipt(sent["stamp"])
        checks.equal(
            row_says(), ("22.03", None, sent["stamp"]),
            "M2: an export read after the publish wait that still asks the old price no longer says the price went, "
            "and names the press that read answers",
        )
        send_routes.do_live_check({})
        after = receipt(sent["stamp"])
        checks.equal(
            (after["state"], after["takeable"], [row["sku"] for row in after["price_check"]["missing"]]),
            ("short", 0, [ARTICUNO_SKU]),
            "M2: A PRICE TCGPLAYER DOES NOT SHOW IS NAMED, and nothing is offered back: another "
            "price change is the way a live price moves again",
        )
        checks.equal(
            row_says()[:2], ("22.03", None),
            "M2: a price the check did not find live is no longer said to have gone",
        )

    def show(portal, price, copies=3):
        portal["live"] = _live_export_priced(
            {ARTICUNO_SKU: copies, DUNSPARCE_SKU: 1}, {ARTICUNO_SKU: price, DUNSPARCE_SKU: "9.99"}
        )

    def all_live(portal, copies=3):
        """A run whose copies are all sent, and Articuno at 22.03 with `copies` live."""
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "confirm": True})
        show(portal, "22.03", copies)
        return run_dir

    def reprice_press(run_dir, price, was, **extra):
        """A press of one price change: `(refusal or None, the send or {})`."""
        typed(ARTICUNO_SKU, price)
        payload = {"runs": [run_dir.name], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": price, "was": was}]}
        try:
            return None, send_routes.do_send(dict(payload, **extra))["send"]
        except pipeline_routes.PipelineRefusal as caught:
            return (caught.code, str(caught)), {}

    copy_words = re.compile(r"\bcop(y|ies)\b", re.IGNORECASE)

    with _case(checks, "a price moved back and forth"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        for price, was in (("25.00", "22.03"), ("22.03", "25.00")):
            refused, _ = reprice_press(run_dir, price, was)
            checks.equal(refused, None, f"the price change to {price} goes")
            show(portal, price)
        portal["rows"].clear()
        refused, _ = reprice_press(run_dir, "25.00", "22.03")
        checks.equal(refused, None, "A PRICE CHANGED BACK AGAIN INSIDE THE UPLOAD WINDOW GOES: it doubles nothing")
        checks.equal(
            portal_rows(portal), {ARTICUNO_SKU: ("0", "25.00")}, "and TCGplayer receives the row again"
        )

    for label, mode, endpoint in (
        ("a refused upload", "refuse", "uploadexportcsv"),
        ("a refused publish", "refuse", "movetolive"),
        ("an unclear publish", "fail", "movetolive"),
    ):
        with _case(checks, f"price-only words, {label}"), send_portal() as portal, synced_home():
            run_dir = all_live(portal)
            portal[mode] = {endpoint}
            refused, _ = reprice_press(run_dir, "25.00", "22.03")
            said = refused[1] if refused else ""
            checks.ok(
                bool(refused) and not copy_words.search(said) and "price" in said.lower(),
                f"A PRICE-ONLY SEND WITH {label.upper()} SPEAKS OF THE PRICE, NEVER OF COPIES. Said: {said}",
            )
        with _case(checks, f"copy words, {label}"), send_portal() as portal, synced_home():
            run_dir, _ = seam_run(checks, cards)
            portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
            portal[mode] = {endpoint}
            said = _refusal_text_route(
                lambda run_dir=run_dir: send_routes.do_send({"runs": [run_dir.name], "confirm": True})
            )
            checks.ok(
                bool(said) and bool(copy_words.search(said[1])),
                f"a send that holds copies with {label} still speaks of its copies. Said: {said}",
            )

    with _case(checks, "a price change beside a take-off"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        book = corpus.Corpus.read()
        book.answers[DUNSPARCE_SKU] = corpus.Answer(value={"withheld": "keeping"})
        book.write()
        portal["refuse"] = {"uploadexportcsv"}
        refused, _ = reprice_press(run_dir, "25.00", "22.03")
        said = refused[1] if refused else ""
        checks.ok(
            bool(refused) and bool(re.search(r"\bcop(y|ies)\b|\bc[ao]me off\b|\bheld\b", said, re.IGNORECASE)),
            f"a refused send that also takes a card off is not worded as a price change alone. Said: {said}",
        )

    with _case(checks, "price-only words, a download"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        refused, sent = reprice_press(run_dir, "25.00", "22.03", download=True)
        checks.equal(
            (refused, sent.get("state"), sent.get("copies"), sent.get("take_back_after")),
            (None, "written", 0, None),
            "A PRICE-ONLY FILE GIVES NO TIME TO TAKE COPIES BACK: it holds none",
        )

    with _case(checks, "price-only words, a sold-out card"), send_portal() as portal, synced_home():
        run_dir = all_live(portal, copies=0)
        refused, _ = reprice_press(run_dir, "25.00", "22.03")
        code, said = refused or (None, "")
        checks.equal(code, "not_live", f"A PRICE FOR A SOLD-OUT CARD IS REFUSED AS NOT LIVE. Said: {said}")
        checks.ok(
            "not live" in said.lower() and "already at tcgplayer" not in said.lower(),
            f"and the sentence says the card is not live, never that TCGplayer has its copies. Said: {said}",
        )

    with _case(checks, "price-only words, beside an outstanding take-off"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU] = corpus.Answer(value={"withheld": "keeping"})
        book.write()
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})), None, "the held card's take-off goes"
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03", DUNSPARCE_SKU: "9.99"})
        typed(DUNSPARCE_SKU, "12.00")
        code, said = _refusal_text_route(
            lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [{"sku": DUNSPARCE_SKU, "price": "12.00", "was": "9.99"}]})
        ) or (None, "")
        checks.equal(code, "not_live", f"a price for a sold-out card is refused as not live. Said: {said}")
        checks.ok(
            "a take-off is already outstanding" in said,
            f"AND THE REFUSAL STILL NAMES THE TAKE-OFF THAT WAITS. Said: {said}",
        )

    # ------------- a second press over a downloaded file says where the copies are
    with _case(checks, "a second press over a downloaded file"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": [run_dir.name], "download": True})
        for name, extra in (("Send", {"confirm": True}), ("Download", {"download": True})):
            code, said = _refusal_text_route(
                lambda extra=extra: send_routes.do_send({"runs": [run_dir.name], **extra})
            ) or (None, "")
            checks.equal(code, "copies_in_file", f"{name} again: REFUSED AS SITTING IN AN EARLIER FILE. Said: {said}")
            checks.ok(
                "file" in said.lower() and "already at tcgplayer" not in said.lower(),
                f"{name} again: it points to the file, and never says TCGplayer has the copies. Said: {said}",
            )
    with _case(checks, "copies in a file beside an outstanding take-off"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        second, _ = seam_run(checks, [(3, 9, "Dunsparce", "120", "normal")])
        names = [run_dir.name, second.name]
        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU] = corpus.Answer(value={"withheld": "keeping"})
        book.write()
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0})
        send_routes.do_send({"runs": names, "download": True})
        code, said = _refusal_text_route(lambda: send_routes.do_send({"runs": names, "confirm": True})) or (None, "")
        checks.equal(code, "copies_in_file", f"the second press is refused for the copies in the file. Said: {said}")
        checks.ok(
            "Copies on this list are in" in said and "a take-off is already outstanding" in said,
            f"AND IT STILL NAMES THE OUTSTANDING TAKE-OFF, and claims only the copies that are in the file. Said: {said}",
        )

    with _case(checks, "a second press over confirmed copies"), send_portal() as portal, synced_home():
        run_dir = all_live(portal)
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True})),
            "nothing_to_send",
            "copies that went by Send, with no file waiting, are still nothing to send",
        )

    # ------------- M3: a price change never races a mark-down over the same card
    with _case(checks, "M3: a mark-down holds the card"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        typed(ARTICUNO_SKU, "30.00")
        with Store().write() as writable:
            writable.send_claims.claim(
                f"{send_routes.MARKDOWN_CLAIM}20260924-110000",
                sendclaims.KIND_MARKDOWN,
                {ARTICUNO_SKU: 0},
                pid=_dead_pid(),
            )
        portal["rows"].clear()
        checks.equal(
            _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True, "prices": [{"sku": ARTICUNO_SKU, "price": "30.00", "was": "22.03"}]})),
            "price_change_held",
            "M3: A PRICE CHANGE OVER A CARD A MARK-DOWN HOLDS IS REFUSED by name, and the whole "
            "press sends nothing",
        )
        checks.equal(portal["rows"], [], "M3: and TCGplayer receives no row")

    # ------------- the listing door takes a price-only row, and never a negative one
    with _case(checks, "the listing door"):
        good = {
            "Id": 0, "ProductConditionId": "123", "CategoryName": "Pokemon", "SetName": "S",
            "ProductName": "P", "ConditionName": "Near Mint", "AddToQuantity": "0",
            "MyPrice": "1.00", "ProOnlineStoreReserveQuantity": "", "ProOnlineStorePrice": "",
            "Number": "1/1",
        }
        checks.equal(
            _refusal_code_transport([good, dict(good, ProductConditionId="124", AddToQuantity="2")], listing=True),
            None,
            "THE LISTING DOOR TAKES A MIXED FILE: a price-only row beside a row that adds copies",
        )
        checks.equal(
            _refusal_code_transport([dict(good, AddToQuantity="-1")], listing=True),
            "tcg_import_moves_quantity",
            "and still refuses a row that would take a copy away",
        )

    # ------------- two presses in one second are ordered by when they were pressed
    with _case(checks, "two presses in one second"), synced_home():
        older, newer = "20260924-120000-ffffff", "20260924-120000-000000"
        for stamp, ns in ((older, 1_000), (newer, 2_000)):
            send_routes._write(
                send_routes.sends_dir() / stamp,
                {
                    "stamp": stamp, "kind": "send", "at": "2026-09-24T12:00:00+00:00",
                    "pressed_ns": ns, "phase": "done", "copies": {ARTICUNO_SKU: 1},
                    "copies_total": 1, "live_before": {ARTICUNO_SKU: 0},
                    "sold_before": {ARTICUNO_SKU: 0}, "published_at": "2026-09-24T12:00:05+00:00",
                    "check_after": "2000-01-01T00:00:00+00:00", "files": ["import.csv"],
                },
            )
        checks.equal(
            [stamp for stamp, _ in send_routes._receipts()],
            [newer, older],
            "THE RECEIPT LIST IS NEWEST PRESS FIRST, not by the stamp's random tail",
        )
        receipts = send_routes._receipts()
        unread = "sold_now" in inspect.signature(send_routes._credits).parameters
        checks.ok(not unread, "THE LEDGER TAKES NO `sold_now`: it never reads one, each sale is counted by its own time")
        credits = send_routes._credits(
            receipts,
            frozenset({older, newer}),
            {older: {ARTICUNO_SKU: 1}, newer: {ARTICUNO_SKU: 1}},
            {ARTICUNO_SKU: 1},
            *(({ARTICUNO_SKU: 0},) if unread else ()),
            datetime.now(timezone.utc),
        )
        checks.equal(
            (credits[older].get(ARTICUNO_SKU), credits[newer].get(ARTICUNO_SKU)),
            (1, 0),
            "AND THE CREDIT LEDGER AGREES: one live copy goes to the send pressed first",
        )


def _typed_answer(sku: str, price: str) -> None:
    """One typed price on the worklist: the corpus answer the screen's own button counts."""
    book = corpus.Corpus.read()
    book.answers[sku] = corpus.Answer(value=price)
    book.write()


def _listed_prices(portal) -> dict:
    """The rows the portal received, as `{ProductConditionId: (AddToQuantity, MyPrice)}`."""
    return {row["ProductConditionId"]: (row["AddToQuantity"], row["MyPrice"]) for row in portal["rows"]}


def _send_over_wire(payload: dict, path: str = "/pipeline/send") -> Tuple[int, dict]:
    """A send route (`POST /pipeline/send` unless named) on a loopback capture server: `(status, body)`, as the screen gets it."""
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)
    try:
        status, body, _ = request(port, "POST", path, payload=payload)
    finally:
        httpd.shutdown()
        thread.join(timeout=5)
    return status, json.loads(body or b"{}")


def check_send_review_r6(checks: Checks) -> None:
    """Round 6: the fresh review of round 5 (B1-B3, S1-S4, N2), each red first on the round-5
    build. Probes P1-P7 are the reviewer's, turned into cases.

    THE ORCHESTRATOR'S RULING ON THE OWNER'S WORDS: only a price the SCREEN named rides a send.
    A corpus answer the owner did not type on the worklist never does. A named price whose live
    figure moved since the screen drew it is left out and named (D273); one
    TCGplayer already shows is
    left out and named. A named price under the floor is refused, as the mark-down door does.
    """
    checks.note("")
    checks.note("SEND REVIEW, ROUND 6 — only a named price rides; the reviewer's probes")

    cards = [(3, i, "Articuno", "161", None) for i in (1, 2, 3)]
    cards.append((3, 4, "Dunsparce", "120", "normal"))

    def pushed(sku):
        listing = Store().read().inventory.listings.get(sku)
        return 0 if listing is None else listing.pushed

    def receipt(stamp):
        return [s for s in send_routes.do_sends()["sends"] if s["stamp"] == stamp][0]

    typed = _typed_answer
    portal_rows = _listed_prices

    def named(price, was):
        return [{"sku": ARTICUNO_SKU, "price": price, "was": was}]

    def articuno_live(run_dir, portal, price="22.03"):
        """Every Articuno sent and live at `price`; the Dunsparce still unsent."""
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: price})
        portal["rows"].clear()

    # ------------- P1 (S1): a named price under the store's floor is refused, by name
    with _case(checks, "P1: under the floor"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        articuno_live(run_dir, portal)
        typed(ARTICUNO_SKU, "0.05")
        refused = _refusal_text_route(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "prices": named("0.05", "22.03")}
        ))
        checks.equal(
            (refused or ("", ""))[0],
            "price_refused",
            "P1: A NAMED PRICE UNDER THE FLOOR IS REFUSED, the mark-down door's own rule",
        )
        checks.ok("under the store's floor" in (refused or ("", ""))[1], f"P1: and named: {refused}")
        checks.equal(portal["rows"], [], "P1: and TCGplayer receives no row")

    # ------------- P2 (B1): the guard trims a listing to nothing; an unnamed price never rides
    with _case(checks, "P2: an unnamed price after a trim"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 3, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        typed(ARTICUNO_SKU, "30.00")
        portal["rows"].clear()
        checks.equal(
            _route_refusal(lambda: send_routes.do_send(
                {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
            )),
            "nothing_to_send",
            "P2: A PRICE THE BUTTON DID NOT NAME NEVER RIDES: the guard held back every Articuno, "
            "and its typed 30.00 does not go out as a price change",
        )
        checks.equal(portal["rows"], [], "P2: and TCGplayer receives no row")

    # ------------- P3 (N1, kept): Qty 0 with a named price moves the price, and no copy
    with _case(checks, "P3: Qty 0 and a named price"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, "confirm": True}
        )
        portal["live"] = _live_export_priced({ARTICUNO_SKU: 1, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
        typed(ARTICUNO_SKU, "30.00")
        portal["rows"].clear()
        send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 1},
             "confirm": True, "prices": named("30.00", "22.03")}
        )
        checks.equal(
            (portal_rows(portal).get(ARTICUNO_SKU), pushed(ARTICUNO_SKU)),
            (("0", "30.00"), 1),
            "P3: QTY 0 AND A NAMED PRICE is the owner's price-only edit: the price moves, no copy does",
        )

    # ------------- P4 (S2): a press that died mid-push reads as possibly staged
    with _case(checks, "P4: a hard crash mid-push"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        portal["fail"] = {"movetolive", "rollbackexportcsv"}
        _route_refusal(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True}
        ))
        portal["fail"] = set()
        stamp = send_routes._receipts()[0][0]
        directory = send_routes.sends_dir() / stamp
        record = send_routes._read(directory)
        record.update({
            "phase": "sending", "unknown": None, "check_after": None, "publish_started_at": None,
            "pushed": {"upload_id": "u-1", "rows": 1, "accepted": 1, "messages": []},
            "holder": {"pid": _dead_pid(), "proc_start": "x"},
        })
        send_routes._write(directory, record)
        checks.equal(
            (receipt(stamp)["state"], receipt(stamp)["staged"]),
            ("unknown", True),
            "P4: A RECEIPT LEFT IN PHASE SENDING BY A DEAD SERVER READS AS POSSIBLY STAGED",
        )
        record = send_routes._read(directory)
        record["at"] = "2000-01-01T00:00:00+00:00"
        send_routes._write(directory, record)
        send_routes.do_live_check({})
        send_routes.do_take_back(stamp, {"confirm": True})
        checks.equal(
            receipt(stamp)["warning"],
            "staged",
            "P4: and after the check and Take back it keeps the Staged warning until dismissed",
        )

    # ------------- P5 (S3): an unconfirmed price change holds its card from a mark-down
    with _case(checks, "P5: a held price change"), send_portal() as portal, synced_home() as home:
        run_dir, _ = seam_run(checks, cards)
        articuno_live(run_dir, portal)
        typed(ARTICUNO_SKU, "30.00")
        portal["fail"] = {"movetolive"}
        code = _route_refusal(lambda: send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "prices": named("30.00", "22.03")}
        ))
        portal["fail"] = set()
        held = [claim for claim in Store().read().send_claims.live() if ARTICUNO_SKU in claim.skus]
        checks.equal(
            (code, [dict(claim.skus) for claim in held]),
            ("send_unknown", [{ARTICUNO_SKU: 0}]),
            "P5: AN UNCONFIRMED PRICE-ONLY SEND CLAIMS ITS CARD AT 0 COPIES",
        )
        markdown = _markdown_dir(home, "20260924-130000", "19.99")
        checks.equal(
            _route_refusal(lambda: send_routes.do_markdown_send(markdown.name, {"confirm": True})),
            "send_held",
            "P5: so a mark-down over the same card is refused as held, not running, until the check says what happened (round 7, R6-4)",
        )
        _age_receipt(send_routes._receipts()[0][0])
        send_routes.do_live_check({})
        checks.equal(
            [claim.stamp for claim in Store().read().send_claims.live()],
            [],
            "P5: and the check past the wait releases the claim",
        )

    # ------------- P7 (B1, B2): a price the screen did not name, or whose live price moved
    with _case(checks, "P7: the live price moved"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        articuno_live(run_dir, portal)
        typed(ARTICUNO_SKU, "25.99")
        status, body = _send_over_wire(
            {"runs": [run_dir.name], "confirm": True, "prices": named("25.99", "25.99")}
        )
        sent = body.get("send") or {}
        checks.equal(
            (status, [(n.get("sku"), n.get("why"), n.get("live")) for n in sent.get("prices_left") or []]),
            (200, [(ARTICUNO_SKU, "live_moved", "22.03")]),
            "P7: A NAMED PRICE WHOSE LIVE FIGURE MOVED SINCE THE SCREEN DREW IT IS LEFT OUT and "
            "named with TCGplayer's figure, not refused (D273)",
        )
        checks.equal(
            (sorted(portal_rows(portal)), sent.get("prices")),
            ([DUNSPARCE_SKU], 0),
            "P7: AND THE REST GOES: the send lists the Dunsparce and leaves the Articuno's price alone",
        )

    # ------------- a named price TCGplayer already shows is left out and named, not refused
    with _case(checks, "already live"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        articuno_live(run_dir, portal)
        typed(ARTICUNO_SKU, "22.03")
        sent = send_routes.do_send(
            {"runs": [run_dir.name], "confirm": True, "prices": named("22.03", "19.99")}
        )["send"]
        checks.equal(
            ([note["why"] for note in sent["prices_left"]], list(portal_rows(portal))),
            (["already"], [DUNSPARCE_SKU]),
            "A NAMED PRICE TCGPLAYER ALREADY SHOWS IS LEFT OUT AND NAMED, and the press still goes",
        )

    # ------------- N2: a price row on a card that sold out settles, named
    with _case(checks, "N2: sold out after the send"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        articuno_live(run_dir, portal)
        typed(ARTICUNO_SKU, "30.00")
        sent = send_routes.do_send(
            {"runs": [run_dir.name], "quantities": {DUNSPARCE_SKU: 0}, "confirm": True,
             "prices": named("30.00", "22.03")}
        )["send"]
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        _age_receipt(sent["stamp"])
        send_routes.do_live_check({})
        after = receipt(sent["stamp"])
        checks.equal(
            (after["state"], [row["sku"] for row in (after["price_check"] or {}).get("gone") or []]),
            ("checked", [ARTICUNO_SKU]),
            "N2: A PRICE ROW ON A CARD THAT SOLD OUT SETTLES, and names the card, never short for ever",
        )

    # ------------- S4: a rollback's answer is not proof
    with _case(checks, "S4: after a rollback"), send_portal() as portal, synced_home():
        run_dir, _ = seam_run(checks, cards)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
        portal["refuse"] = {"movetolive"}
        code = _route_refusal(lambda: send_routes.do_send({"runs": [run_dir.name], "confirm": True}))
        stamp = send_routes._receipts()[0][0]
        checks.equal(
            (code, receipt(stamp)["warning"]),
            ("send_rolled_back", "rolled_back"),
            "S4: A ROLLED-BACK PRESS IS `send_rolled_back`, never a retry, and it keeps a "
            "'check the Staged list' warning",
        )
        send_routes.do_dismiss(stamp, {})
        checks.equal(receipt(stamp)["warning"], None, "S4: until the owner dismisses it")

    # ------------- B3 and S4: a mark-down's rollback is named for what it is
    with _case(checks, "B3: a mark-down rolled back"), send_portal() as portal, synced_home() as home:
        directory = _markdown_dir(home, "20260924-140000", "19.99")
        pipeline_routes._write_push(directory, {"upload_id": "u-9", "rows": 1, "accepted": 1})
        answer = pipeline_routes.do_markdown_rollback(directory.name, {"confirm": True})
        note = files.read_json(directory / send_routes.ROLLED_BACK_RECORD, {}) or {}
        checks.equal(
            (answer.get("check_staged"), note.get("live"), note.get("check_staged")),
            (True, False, True),
            "B3: A MARK-DOWN ROLLED BACK IS RECORDED AS NOT LIVE, AND 'CHECK THE STAGED LIST'",
        )


#: The answer to a press whose only named price moved (`live_moved`): a refusal that names the card.
_MOVED_ONLY = "named: price_refused"


def _moved_answer(status: int, body: dict, sku: str) -> str:
    """How a press answered a named price whose live figure moved: `_MOVED_ONLY` when the refusal
    names `sku` as `live_moved`, else the answer's own code. A bare `nothing_to_send` reads as
    `409 nothing_to_send`, which names no card."""
    error = body.get("error") or {}
    if status == 409 and error.get("code") == "price_refused":
        refused = (error.get("data") or {}).get("refused") or []
        if any(note.get("sku") == sku and note.get("why") == "live_moved" for note in refused):
            return _MOVED_ONLY
    return f"{status} {error.get('code') or 'answered'}"


def _two_live_articuno(portal, run_names) -> None:
    """Two live copies of Articuno at 22.03, and the screen showed 25.99. The third copy is the
    listing row: a new copy that would move both live copies to the typed 30.00. The setup press
    sends `run_names`' copies, Articuno at 2 and Dunsparce at 0, so one run or several both work."""
    portal["live"] = _live_export_bytes({ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})
    send_routes.do_send(
        {"runs": list(run_names), "quantities": {ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, "confirm": True}
    )
    portal["live"] = _live_export_priced({ARTICUNO_SKU: 2, DUNSPARCE_SKU: 0}, {ARTICUNO_SKU: "22.03"})
    portal["rows"].clear()
    _typed_answer(ARTICUNO_SKU, "30.00")


def _store_backed_run(checks: Checks, home: Path, cards, only=None, stamp=True) -> "runs.Run":
    """A run made the way the sweep makes one: cards identified IN THE STORE, then
    `banchi join --keys` (the store-backed join `cli/cmd_match.py` calls through
    `resolve.load_from_store`). Its directory holds `manifest.json` with `selection.keys` and
    `pricing.json`, and NEVER `identifications.json` (D65, a sweep card reads as a press card)."""
    from cli import __main__ as entry

    keys = []
    for box, index, name, number, finish in cards:
        while Store().read().inventory.next_index(box) <= index:
            capture_server.do_capture(capture_payload(box))
        keys.append(master.position_key(box, index))
        with Store().write() as snapshot:
            snapshot.inventory.record_identification(
                keys[-1], name=name, number=number, printed_total="159", confidence="high",
                run="t7-sweep", detected_finish=finish,
            )
    files.runs_dir().mkdir(parents=True, exist_ok=True)
    before = {d.name for d in files.runs_dir().iterdir()}
    export = write_export(home / "sweep-export.csv")
    with quiet():
        keys = [k for k in keys if only is None or k in only]
        code = entry.main(["join", "--keys", ",".join(keys), "--export", str(export)])
    checks.equal(code, 0, "fixture: the store-backed join writes the sweep-shaped run")
    made = [d for d in files.runs_dir().iterdir() if d.name not in before]
    checks.equal(len(made), 1, "fixture: exactly one run directory")
    run = runs.open_run(made[0])
    with Store().write() as snapshot:  # the sweep stamps each card it adopts with its run's name
        for key in keys if stamp else ():
            snapshot.inventory.cards[key].run = run.name
    checks.ok(
        not run.path(runs.IDENTIFICATIONS).exists() and (run.manifest.get("selection") or {}).get("keys") == keys,
        "fixture: the run holds selection.keys and no identifications.json",
    )
    return run


def _screen_not_sent(esbuild: Path, lists: List[List[str]]) -> List[str]:
    """The sentence the receipt draws for each list of gone cards, off `goneSentence` in `app/src/goneCards.ts`."""
    source = REPO_ROOT / "app" / "src" / "goneCards.ts"
    with tempfile.TemporaryDirectory() as tmp:
        bundle = Path(tmp) / "gone-cards.cjs"
        subprocess.run(
            [str(esbuild), str(source), "--bundle", "--format=cjs", "--platform=node", "--log-level=error",
             f"--outfile={bundle}"],
            check=True,
        )
        script = (
            f"const s = require({json.dumps(str(bundle))});"
            f"const lists = {json.dumps(lists)};"
            "process.stdout.write(JSON.stringify(lists.map((gone) => s.goneSentence(gone))));"
        )
        done = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=False)
        if done.returncode != 0:
            raise RuntimeError(f"node could not read the receipt: {done.stderr.strip()[:900]}")
        return json.loads(done.stdout)


def _pushed_count(sku: str) -> int:
    """`pushed` of the SKU's listing, 0 when the store holds no listing."""
    listing = Store().read().inventory.listings.get(sku)
    return 0 if listing is None else listing.pushed


def _csv_quantity(path: Path, sku: str) -> int:
    """`Add to Quantity` for `sku` in one import file."""
    import csv

    with open(path, newline="", encoding="utf-8") as handle:
        return sum(
            int(row[tcgcsv.QUANTITY_COLUMN] or 0)
            for row in csv.DictReader(handle)
            if row[tcgcsv.SKU_COLUMN] == sku
        )


def _import_quantity(text: str, sku: str) -> Optional[int]:
    """`Add to Quantity` for `sku` in the import file the send printed, None if it wrote none."""
    targets = re.findall(r"^import\s.*->\s*(.+)$", text, re.MULTILINE)
    if not targets or not Path(targets[-1].strip()).exists():
        return None
    return _csv_quantity(Path(targets[-1].strip()), sku)


@contextmanager
def _sale_after_write(file_at: List[Path], sell):
    """For the FIRST `join.write_import` call: once it returns (the file is on disk, the store lock
    is not yet taken) record the path it wrote in `file_at`, then run `sell`."""
    from pipeline import join as pipeline_join

    real_write = pipeline_join.write_import

    def write_then_sell(*args, **kwargs):
        out = real_write(*args, **kwargs)
        if not file_at:
            file_at.append(Path(args[1] if len(args) > 1 else kwargs["path"]))
            sell()
        return out

    with _patched(pipeline_join, "write_import", write_then_sell):
        yield


def check_schema_eleven_then_twelve(checks: Checks) -> None:
    """Two branches each took schema 11. Main's identity lane took it for `skus` and
    `cards.identity_source`. The send lane took it for `send_claims`, which is now 12.

    A store at 10 must pass through 11 and then 12. A store that main already moved to 11
    must still get `send_claims`, and keep its `skus` rows. Each case builds the older shape
    from a fresh store, stamps the older number, and lets the next ordinary read upgrade it.
    """
    def shape(store_path):
        conn = sqlite3.connect(store_path)
        try:
            stamp = conn.execute("SELECT value FROM meta WHERE key = 'schema'").fetchone()
            tables = {
                row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            views = {
                row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='view'")
            }
            columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)").fetchall()}
            skus_rows = (
                conn.execute("SELECT COUNT(*) FROM skus").fetchone()[0] if "skus" in tables else None
            )
        finally:
            conn.close()
        return stamp, tables, views, columns, skus_rows

    checks.equal(
        db.SCHEMA_VERSION, 16,
        "the current schema is 16: skus at 11, send_claims at 12, the order key at 13 (D294), the price summary at 14 (D219), slabs, slab_snapshots and slab_sales at 15 (D320), daily_prices at 16",
    )

    # --- a store at 10 has neither table -------------------------------------------------
    with synced_home():
        capture_server.do_capture(capture_payload(1))
        store_path = str(files.inventory_dir() / "store.sqlite")
        conn = sqlite3.connect(store_path, isolation_level=None)
        try:
            conn.execute("DROP VIEW IF EXISTS sku_products")
            conn.execute("DROP VIEW IF EXISTS sku_printings")
            conn.execute("DROP TABLE IF EXISTS skus")
            conn.execute("DROP TABLE IF EXISTS send_claims")
            conn.execute("ALTER TABLE cards DROP COLUMN identity_source")
            conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '10')")
        finally:
            conn.close()
        stamp, tables, _views, columns, _rows = shape(store_path)
        checks.equal(
            (stamp, "skus" in tables, "send_claims" in tables, "identity_source" in columns),
            (("10",), False, False, False),
            "the fixture really is a schema-10 store",
        )
        Store().read()
        stamp, tables, views, columns, _rows = shape(store_path)
        checks.equal(
            (stamp, "skus" in tables, "send_claims" in tables, "identity_source" in columns,
             {"sku_products", "sku_printings"} <= views),
            ((str(db.SCHEMA_VERSION),), True, True, True, True),
            "a schema-10 store passes through 11 and then 12, and gains both tables",
        )
        checks.equal(
            sorted(Store().read().inventory.cards), ["1/1"], "and its card survives the upgrade"
        )

    # --- a store main already moved to 11 has `skus` and no `send_claims` ----------------
    with synced_home():
        capture_server.do_capture(capture_payload(1))
        store_path = str(files.inventory_dir() / "store.sqlite")
        conn = sqlite3.connect(store_path, isolation_level=None)
        try:
            conn.execute("DROP TABLE IF EXISTS send_claims")
            conn.execute(
                "INSERT INTO skus (key, product_name, payload) VALUES ('7777', 'Venusaur', ?)",
                (json.dumps({"sku": "7777", "product_name": "Venusaur"}),),
            )
            conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '11')")
        finally:
            conn.close()
        stamp, tables, _views, _columns, rows = shape(store_path)
        checks.equal(
            (stamp, "skus" in tables, "send_claims" in tables, rows),
            (("11",), True, False, 1),
            "the fixture really is a schema-11 store from main, with one skus row",
        )
        Store().read()
        stamp, tables, _views, _columns, rows = shape(store_path)
        checks.equal(
            (stamp, "send_claims" in tables, rows),
            ((str(db.SCHEMA_VERSION),), True, 1),
            "a schema-11 store from main gains send_claims at 12 and keeps its skus row",
        )

    # --- a store the UX branch stamped 11 has `send_claims` and no `skus` ----------------
    # The UX branch took 11 for `send_claims` before the merge moved it to 12. Its stamp says
    # 11, and it is not main's 11. It must still get `skus`, the views and
    # `cards.identity_source`, or the first card write fails on the missing column.
    with synced_home():
        capture_server.do_capture(capture_payload(1))
        store_path = str(files.inventory_dir() / "store.sqlite")
        conn = sqlite3.connect(store_path, isolation_level=None)
        try:
            conn.execute("DROP VIEW IF EXISTS sku_products")
            conn.execute("DROP VIEW IF EXISTS sku_printings")
            conn.execute("DROP TABLE IF EXISTS skus")
            conn.execute("ALTER TABLE cards DROP COLUMN identity_source")
            conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '11')")
        finally:
            conn.close()
        stamp, tables, _views, columns, _rows = shape(store_path)
        checks.equal(
            (stamp, "skus" in tables, "send_claims" in tables, "identity_source" in columns),
            (("11",), False, True, False),
            "the fixture really is the UX branch's schema-11 store: send_claims and no skus",
        )
        Store().read()
        stamp, tables, views, columns, _rows = shape(store_path)
        checks.equal(
            (stamp, "skus" in tables, "send_claims" in tables, "identity_source" in columns,
             {"sku_products", "sku_printings"} <= views),
            ((str(db.SCHEMA_VERSION),), True, True, True, True),
            "the UX branch's schema-11 store reaches 12 with skus, both views and "
            "cards.identity_source",
        )
        try:
            capture_server.do_capture(capture_payload(1))
            wrote = None
        except Exception as exc:  # the failure this case exists for is a sqlite error
            wrote = f"{type(exc).__name__}: {exc}"
        checks.equal(wrote, None, "and a card write on that store works")
        checks.equal(
            sorted(Store().read().inventory.cards), ["1/1", "1/2"],
            "and both cards are in the store",
        )


def check_run_match(checks: Checks) -> None:
    """Q4 of the flow interview: matching runs by itself when a reading finishes, and a problem
    becomes the run's next step. Against the stand-in portal's catalogue export.

    `POST /pipeline/runs/<name>/match` is what the screen calls when it sees a run reach the
    match step. What is asserted: a finished reading is matched with nobody pressing anything;
    a refusal is recorded as the run's `match_problem` and is NOT asked again by the next
    automatic call; the door's own press (`retry`) asks again; and a run that is not waiting
    for a match is left alone.
    """
    checks.note("")
    checks.note("RUN MATCH — matching runs by itself when the reading finishes (Q4)")
    cards = [(3, 1, "Dunsparce", "120/159", "normal"), (3, 2, "Articuno ex", "161/159", None)]

    def reading_done(hinted, these=cards):
        """A run whose reading has finished: identified, collected, not yet matched."""
        run, _ = seam_run(checks, these, join=False)
        path = run.directory / pipeline_routes.run_files.IDENTIFICATIONS
        payload = json.loads(path.read_text())
        for at, key in enumerate(sorted(payload["cards"])):
            payload["cards"][key].pop("set_hint", None)
            if at < hinted:
                payload["cards"][key]["set_hint"] = "SV09"
        path.write_text(json.dumps(payload))
        run.set(collected=True)
        return run

    def exports(portal):
        return [name for kind, name in portal["calls"] if kind == "POST" and name == "downloadexportcsv"]

    with _case(checks, "Q4: a finished reading matches by itself"), send_portal() as portal, \
            synced_home():
        run = reading_done(hinted=len(cards))
        checks.equal(
            pipeline_routes._summary(run.directory)["phase"],
            "join",
            "a finished reading waits for its match",
        )
        answer = pipeline_routes.do_run_match(run.name, {})
        checks.ok(
            answer["ran"] and answer["ok"],
            f"THE MATCH RAN WITH NOBODY PRESSING: {answer.get('problem')}",
        )
        checks.equal(len(exports(portal)), 1, "it fetched the catalogue once")
        checks.ok(
            answer["summary"]["phase"] != "join" and answer["summary"]["match_problem"] is None,
            f"and the run moved on to its next step: {answer['summary']['phase']}",
        )
        again = pipeline_routes.do_run_match(run.name, {})
        checks.equal(
            (again["ran"], again["reason"], len(exports(portal))),
            (False, "not_waiting", 1),
            "a run that is not waiting for a match is left alone",
        )

    def matched_together(first, second, fetch_fails: bool):
        """Both runs' matches at once. The first price-list download stays open until a second one is
        asked, or for 5 s where the second match waits for it. Returns the answers and the download count."""
        fetch = pipeline_routes.tcg_export.fetch
        asked: list = []
        two = threading.Event()
        opened = threading.Event()

        def gated(scope):
            asked.append(scope)
            if len(asked) > 1:
                two.set()
                return fetch(scope)
            opened.set()
            two.wait(5)
            if fetch_fails:
                raise pipeline_routes.tcg_export.FetchRefusal("tcg_unavailable", "TCGplayer did not answer.")
            return fetch(scope)

        answers: dict = {}

        def press(run):
            try:
                answers[run.name] = pipeline_routes.do_run_match(run.name, {})
            except Exception as caught:  # noqa: BLE001 — asserted on by the caller
                answers[run.name] = {"ok": False, "raised": f"{type(caught).__name__}: {caught}"}

        with mock.patch.object(pipeline_routes.tcg_export, "fetch", gated):
            threads = [threading.Thread(target=press, args=(run,), daemon=True) for run in (first, second)]
            threads[0].start()
            opened.wait(30)
            threads[1].start()
            for thread in threads:
                thread.join(120)
        return [answers.get(run.name) or {} for run in (first, second)], len(asked)

    others = [(4, 1, "Articuno ex", "161/159", None)]
    with _case(checks, "two runs of one game matched at once"), send_portal(), synced_home():
        first, second = reading_done(len(cards)), reading_done(len(others), others)
        answers, downloads = matched_together(first, second, fetch_fails=False)
        checks.equal(
            [a.get("ok") for a in answers], [True, True],
            "TWO RUNS OF ONE GAME MATCHED AT ONCE: both match",
        )
        checks.equal(downloads, 1, "and TCGplayer is asked for the game's price list once, not once per run")

    from harness.tests.t7.free_adopt import _portal, _two_game_run

    # A run of two games fetches in a loop, one list for each.
    with _case(checks, "two runs of the same two games matched at once"), isolated_home(), _portal() as asked:
        first, second = _two_game_run("riftbound")[0], _two_game_run("riftbound")[0]
        answers, _ = matched_together(first, second, fetch_fails=False)
        checks.ok(
            [a.get("ok") for a in answers] == [True, True],
            "TWO RUNS OF THE SAME TWO GAMES MATCHED AT ONCE: both match",
            f"{[a.get('raised') or a.get('problem') for a in answers]}",
        )
        checks.equal(
            sorted(category for category, _sets in asked), [3, 89],
            "and TCGplayer is asked for each game's price list once, not once per run",
        )

    with _case(checks, "two runs matched at once, the first download failing"), send_portal(), synced_home():
        first, second = reading_done(len(cards)), reading_done(len(others), others)
        answers, downloads = matched_together(first, second, fetch_fails=True)
        checks.equal(
            ([a.get("ok") for a in answers], downloads), ([False, True], 2),
            "a download that fails holds nothing back: the other run downloads for itself and matches",
        )

    with _case(checks, "Q4: a problem becomes the next step"), send_portal() as portal, \
            synced_home():
        run = reading_done(hinted=0)
        answer = pipeline_routes.do_run_match(run.name, {})
        problem = answer["summary"]["match_problem"] or {}
        checks.equal(
            (answer["ok"], problem.get("code")),
            (False, "export_needs_set_hint"),
            "A CARD WITH NO SET is the run's next step, by name",
        )
        said = str(problem.get("message") or "")
        checks.ok(
            "#/" not in said and "Manage" in said and "Set Claims" in said and "Manage box" not in said,
            "and its sentence names the places in words, never a route",
            said,
        )
        checks.equal(
            pipeline_routes._summary(run.directory)["match_problem"]["code"],
            "export_needs_set_hint",
            "and every read of the run says so, until it is fixed",
        )
        calls = len(portal["calls"])
        standing = pipeline_routes.do_run_match(run.name, {})
        checks.equal(
            (standing["ran"], standing["reason"], len(portal["calls"])),
            (False, "problem_stands", calls),
            "THE NEXT AUTOMATIC CALL DOES NOT ASK AGAIN over a problem that stands",
        )
        run = runs.open_run(run.directory)
        path = run.directory / pipeline_routes.run_files.IDENTIFICATIONS
        payload = json.loads(path.read_text())
        for key in payload["cards"]:
            payload["cards"][key]["set_hint"] = "SV09"
        path.write_text(json.dumps(payload))
        fixed = pipeline_routes.do_run_match(run.name, {"retry": True})
        checks.ok(
            fixed["ok"] and fixed["summary"]["match_problem"] is None,
            "and the door's own press asks again, and the fixed run matches",
        )

    with _case(checks, "Q4: a run waiting on its own stored problem leaves the refresh's join step ok"), send_portal() as portal, \
            synced_home():
        run = reading_done(hinted=0)
        held = pipeline_routes.do_run_match(run.name, {})
        checks.equal(
            (held["ok"], (held["summary"]["match_problem"] or {}).get("code")),
            (False, "export_needs_set_hint"),
            "the run stores its own problem first, by the route the case above takes",
        )
        answer = pipeline_routes.do_prices_refresh(history=None)
        join = (answer.get("steps") or {}).get("join") or {}
        checks.equal(
            join.get("ok"), True,
            "a refresh that finds the run waiting on its own problem leaves the join step ok",
        )
        checks.ok(
            "waits on its own problem" in str(join.get("message") or ""),
            "and the join step's note says it waits on its own problem",
            json.dumps(join)[:400],
        )
        checks.ok(
            str(join.get("message") or "").startswith("A match waits on its own problem")
            and run.name not in str(join.get("message")),
            "the note is drawn on Pricing, so it names no run by its folder",
            json.dumps(join)[:400],
        )
        checks.equal(
            answer.get("ok"), True,
            "so the refresh is not failed: its listings, catalog and join all came out ok",
        )

    with _case(checks, "Q4: a signed-out session is the next step"), send_portal() as portal, \
            synced_home():
        run = reading_done(hinted=len(cards))
        portal["signed_out"] = True
        answer = pipeline_routes.do_run_match(run.name, {})
        checks.equal(
            (answer["summary"]["match_problem"] or {}).get("code"),
            "tcg_session_expired",
            "A SIGN-IN THAT HAS EXPIRED is the run's next step, never a silent stall",
        )

        def named_after(seconds):
            tcg_session.record_saved(at=int(time.time()) + seconds)
            return pipeline_routes._summary(run.directory)["match_problem"].get("signed_in_at")

        # the cookie counts as read from `.env`: a real variable would shadow the saved sign-in (`send_portal` restores this)
        os.environ[envfile.FROM_FILE_ENV] = "TCGPLAYER_STORE_COOKIE"
        checks.equal(named_after(-3600), None, "a sign-in saved before the refusal answers nothing")
        named = named_after(60)
        checks.equal(
            named, tcg_session.saved_at(),
            "A SIGN-IN SAVED AFTER THE REFUSAL is named on the problem, so a screen asks the match again",
        )


def _refusal_code_transport(rows, *, listing: bool) -> Optional[str]:
    try:
        tcg_import._check(rows, listing=listing)
    except tcg_import.FetchRefusal as refusal:
        return refusal.code
    return None


def check_live_markdown_guards(checks: Checks) -> None:
    """The Live tab's four rules (the owner's rulings, 2026-09-26), each red under its own
    mutation: a fresh read before any send, no mark-down for a card with no market price, a
    dollar cap on top of the percentage, and a Singles / Sealed filter the apply holds the
    screen to. And the mark-down send checks each price against the fresh read (D273)."""
    checks.note("")
    checks.note("LIVE TAB — fresh read, no-market skip, dollar cap, sealed filter")

    now = datetime(2026, 9, 26, 12, 0, 0, tzinfo=timezone.utc)
    long_ago = (now - timedelta(days=30)).isoformat()

    def listing(sku, asking, market, condition="Near Mint"):
        return {
            tcgcsv.SKU_COLUMN: sku,
            tcgcsv.NAME_COLUMN: sku,
            tcgcsv.CONDITION_COLUMN: condition,
            tcgcsv.LIVE_QUANTITY_COLUMN: "1",
            tcgcsv.PRICE_COLUMN: asking,
            tcgcsv.MARKET_PRICE_COLUMN: market,
        }

    rows = [
        listing("SINGLE", "100.0000", "80.00"),
        listing("NO-MARKET", "6000.0000", ""),
        listing("SEALED", "349.9900", "300.00", tcgcsv.SEALED_CONDITION),
    ]

    def plan(cap=None):
        return reprice.plan(
            rows,
            owned_since={row[tcgcsv.SKU_COLUMN]: long_ago for row in rows},
            now=now,
            days=7,
            rule="undercut:10",
            basis=reprice.BASIS_ASKING,
            floor=Decimal("0.25"),
            cap=cap,
        )

    # ------------------------------------------------------------- no market, no mark-down
    uncapped = plan()
    skipped = {c.sku: c.skip for group in uncapped.skipped.values() for c in group}
    checks.equal(
        skipped.get("NO-MARKET"),
        reprice.NO_MARKET,
        "SKIP NO-MARKET CARDS: a card with no market price is refused `no_market`, even on the "
        "asking-price basis that could price it",
    )
    checks.ok(
        "NO-MARKET" not in {c.sku for c in uncapped.rows},
        "and it is not in the mark-down set, so no rule lowers it",
    )

    # -------------------------------------------------------------------- the dollar cap
    proposed = {c.sku: c.proposed for c in uncapped.rows}
    checks.equal(proposed.get("SINGLE"), Decimal("90.00"), "with no cap, 10% off $100 is $90")
    capped = {c.sku: c.proposed for c in plan(Decimal("5.00")).rows}
    checks.equal(
        capped.get("SINGLE"),
        Decimal("95.00"),
        "A $5 CAP CLAMPS THE RULE: 10% off $100 would take $10, so the proposal is $95",
    )
    checks.equal(plan(Decimal("5.00")).asked.get("cap"), "5.00", "and the read records its cap")
    back = reprice.read_back(
        [{tcgcsv.SKU_COLUMN: "SINGLE", tcgcsv.PRICE_COLUMN: "80.00"}],
        {"SINGLE": "100.0000"},
        floor=Decimal("0.25"),
    )
    checks.equal(
        [e.sku for e in back.edits],
        ["SINGLE"],
        "THE CAP IS THE RULE'S ONLY (\"Rule only\"): a price typed $20 under the live one goes as "
        "typed, whatever the read's cap",
    )

    # ------------------------------------ an earlier answer goes out only when it is higher
    back = reprice.read_back(
        [
            {tcgcsv.SKU_COLUMN: "LOWER", tcgcsv.PRICE_COLUMN: "80.00"},
            {tcgcsv.SKU_COLUMN: "HIGHER", tcgcsv.PRICE_COLUMN: "120.00"},
            {tcgcsv.SKU_COLUMN: "TYPED-NOW", tcgcsv.PRICE_COLUMN: "70.00"},
            {tcgcsv.SKU_COLUMN: "RULE", tcgcsv.PRICE_COLUMN: "90.00"},
        ],
        {"LOWER": "100.0000", "HIGHER": "100.0000", "TYPED-NOW": "100.0000", "RULE": "100.0000"},
        floor=Decimal("0.25"),
        earlier={
            "LOWER": Decimal("80.00"),
            "HIGHER": Decimal("120.00"),
            "TYPED-NOW": Decimal("75.00"),
            "RULE": Decimal("90.00"),
        },
        proposed={"RULE": Decimal("90.00")},
    )
    checks.equal(
        ({e.sku: e.refusal for e in back.refused}, sorted(e.sku for e in back.edits)),
        ({"LOWER": reprice.EARLIER_LOWER}, ["HIGHER", "RULE", "TYPED-NOW"]),
        "\"IF THE PRICE I'VE TYPED IS HIGHER YEA\": a lower answer stored before the read is "
        "refused, a higher one goes, a price written after the read goes, and the rule's own "
        "price goes",
    )
    checks.raises(reprice.InvalidCap, lambda: reprice.check_cap("0"), "a cap of $0 is refused")

    # ------------------------------------------------------------------ the sealed rule
    checks.equal(
        [reprice.is_sealed(row) for row in rows],
        [False, False, True],
        "SEALED IS THE `Unopened` CONDITION, and nothing else",
    )
    checks.equal(
        [cmd_reprice._surveyed(c, "offered").get("sealed") for c in uncapped.rows],
        [reprice.is_sealed(c.row) for c in uncapped.rows],
        "and the survey carries it per row, so the Live tab can filter by it",
    )

    # ------------------------------------------------------------------ a fresh read
    # A READ IS FRESH WHEN IT BEGAN TODAY (US Central). `now` is 07:00 Central on 26 September, so the
    # instants below sit either side of that day's midnight. The daylight-saving shifts are in `price_fresh`.
    checks.equal(
        [
            reprice.read_is_fresh("2026-09-26T05:00:00+00:00", now),  # 00:00 Central, today
            reprice.read_is_fresh("2026-09-26T04:59:59+00:00", now),  # 23:59:59 Central, yesterday
            reprice.read_is_fresh("2026-09-25T13:00:00+00:00", now),  # 08:00 Central, yesterday, 23 h before now
            reprice.read_is_fresh(None, now),
        ],
        [True, False, False, False],
        "A READ IS FRESH WHEN IT BEGAN TODAY (US Central), and one nothing can date is not fresh",
    )
    with send_portal() as portal, synced_home() as home:
        stale = _markdown_dir(home, "20260926-100000", at=long_ago)
        portal["live"] = _live_export_bytes({ARTICUNO_SKU: 1})
        checks.equal(
            _route_refusal(lambda: send_routes.do_markdown_send(stale.name, {"confirm": True})),
            "read_stale",
            "REQUIRE A FRESH READ: a mark-down from a read a month old refuses",
        )
        checks.equal(portal["calls"], [], "and it refuses before TCGplayer is asked anything")

        # THE APPLY REFUSES A STALE READ TOO, so "Download the file instead" cannot write one.
        manual = _markdown_dir(home, "20260926-100100", at=long_ago)
        (manual / cmd_reprice.IMPORT).unlink()
        files.write_json(manual / cmd_reprice.MANIFEST, {"at": long_ago, "asked": {}, "skus": {}})
        worklist = pipeline_routes._write_edits(manual, [{"sku": ARTICUNO_SKU, "price": "19.99"}])
        said = command(checks, "reprice", "apply", str(worklist), "--write", exits=1)
        checks.ok(
            "on an earlier day" in said and not (manual / cmd_reprice.IMPORT).exists(),
            "and `reprice apply --write` over a stale read writes no file",
            said,
        )

    # AN EARLIER, LOWER ANSWER, THROUGH THE COMMAND: `_apply` reads the corpus's own stamps.
    with synced_home() as home:
        fresh_at = master.now()
        directory = _markdown_dir(home, "20260926-100200", at=fresh_at)
        (directory / cmd_reprice.IMPORT).unlink()
        files.write_json(directory / cmd_reprice.MANIFEST, {"at": fresh_at, "asked": {}, "skus": {}})
        # BACKDATED BY HAND, WHICH IS ONLY EVER SETUP HERE: there is no real path that writes
        # an answer dated in 2026-01 without the wall clock actually being there, so seeding
        # "an old answer already sat in the corpus" has no route to go through.
        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU] = corpus.Answer(value="19.99", at="2026-01-01T00:00:00.000+00:00")
        book.write()
        worklist = pipeline_routes._write_edits(directory, [{"sku": ARTICUNO_SKU, "price": "19.99"}])
        said = command(checks, "reprice", "apply", str(worklist), "--write")
        checks.ok(
            f"[{reprice.EARLIER_LOWER}]" in said and not (directory / cmd_reprice.IMPORT).exists(),
            "an answer stored before the read, lower than the live price, writes no file",
            said,
        )

        # A DIFFERENT PRICE, WRITTEN AFTER THE READ THROUGH THE REAL SAVE PATH. The case this
        # replaces built `corpus.Answer(at=master.now())` BY HAND, which never runs
        # `stamp_answers` at all and so cannot tell a real "after this read" from a fake one.
        # `do_pricing_corpus_write` is what `#/pricing` actually calls.
        seeded = dict(pipeline_routes.do_pricing_corpus()["corpus"], skus={ARTICUNO_SKU: {"value": "20.00"}})
        pipeline_routes.do_pricing_corpus_write({"corpus": seeded})
        checks.ok(
            str(corpus.Corpus.read().answers[ARTICUNO_SKU].at or "") >= fresh_at,
            "and `stamp_answers` dates a CHANGED answer to now, which is after the read",
        )
        worklist = pipeline_routes._write_edits(directory, [{"sku": ARTICUNO_SKU, "price": "20.00"}])
        said = command(checks, "reprice", "apply", str(worklist), "--write")
        checks.ok(
            (directory / cmd_reprice.IMPORT).exists(),
            "and a genuinely new price, saved through the real route after the read, is written",
            said,
        )

    # THE ACTUAL DEFECT: A PRICE RETYPED, UNCHANGED, THROUGH THE REAL SAVE PATH. `stamp_answers`
    # keeps the OLD `at` here on purpose (its own ratchet rule, for `priced_recently`) — so
    # retyping, on this visit, a price already stored from days ago leaves the timestamp
    # pointing at the past, and `_apply`'s `earlier` map still calls it "earlier". The owner's
    # ruling, 2026-09-26: "if the price i've typed is higher yea" — but this price is retyped,
    # not raised, and is refused for a reason ("typed before this read") that is false this
    # time. Only naming the SKU as typed THIS VISIT (`typed`, D273's `typedHere`) fixes it,
    # because the caller is the one witness the timestamp cannot be.
    with synced_home() as home:
        old_at = "2026-01-01T00:00:00.000+00:00"
        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU] = corpus.Answer(value="19.99", at=old_at)
        book.write()

        fresh_at = master.now()
        directory = _markdown_dir(home, "20260926-100250", at=fresh_at)
        (directory / cmd_reprice.IMPORT).unlink()
        files.write_json(directory / cmd_reprice.MANIFEST, {"at": fresh_at, "asked": {}, "skus": {}})

        # THE RETYPE, THROUGH THE REAL SAVE PATH — same value, so `stamp_answers` keeps `old_at`.
        seeded = dict(pipeline_routes.do_pricing_corpus()["corpus"], skus={ARTICUNO_SKU: {"value": "19.99"}})
        pipeline_routes.do_pricing_corpus_write({"corpus": seeded})
        checks.equal(
            corpus.Corpus.read().answers[ARTICUNO_SKU].at,
            old_at,
            "AN UNCHANGED RETYPE KEEPS THE OLD `at`, through the real save path",
        )

        refused = pipeline_routes.do_markdown_apply(
            directory.name, {"edits": [{"sku": ARTICUNO_SKU, "price": "19.99"}], "write": True}
        )
        checks.ok(
            not refused["wrote"] and f"[{reprice.EARLIER_LOWER}]" in refused["console"],
            "WITHOUT NAMING THE VISIT: the price the owner just retyped is refused for a false "
            "reason, because the timestamp alone cannot see this visit",
            refused["console"],
        )

        rescued = pipeline_routes.do_markdown_apply(
            directory.name,
            {
                "edits": [{"sku": ARTICUNO_SKU, "price": "19.99"}],
                "write": True,
                "typed": [ARTICUNO_SKU],
            },
        )
        checks.ok(
            rescued["ok"] and rescued["wrote"],
            "NAMING THE VISIT (`typed`, `Pricing.tsx`'s `typedHere`) RIDES: the caller is the "
            "witness the timestamp cannot be",
            rescued["console"],
        )

    # ------------------------------------------- each price, checked against the fresh read
    for label, live, code in (
        ("TCGplayer moved the price", _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: "30.00"}), "price_refused"),
        ("TCGplayer already shows it", _live_export_priced({ARTICUNO_SKU: 1}, {ARTICUNO_SKU: "19.99"}), "nothing_to_send"),
        ("TCGplayer holds no copy", _live_export_bytes({ARTICUNO_SKU: 0}), "nothing_to_send"),
    ):
        with send_portal() as portal, synced_home() as home:
            directory = _markdown_dir(home, "20260926-110000")
            portal["live"] = live
            checks.equal(
                _route_refusal(
                    lambda directory=directory: send_routes.do_markdown_send(directory.name, {"confirm": True})
                ),
                code,
                f"THE FRESH READ JUDGES EACH PRICE: {label}, so the mark-down refuses ({code})",
            )
            checks.equal(
                [name for kind, name in portal["calls"] if kind == "POST"],
                [],
                f"{label}: and nothing is pushed",
            )
            checks.equal(
                [claim.stamp for claim in Store().read().send_claims.live()],
                [],
                f"{label}: and its claim is released",
            )

    # --------------------------------------------------------------- the sealed filter
    with synced_home() as home:
        directory = _markdown_dir(home, "20260926-120000")
        edits = [{"sku": ARTICUNO_SKU, "price": "19.99"}]
        checks.equal(
            _route_refusal(
                lambda: pipeline_routes.do_markdown_apply(directory.name, {"edits": edits, "kind": "sealed"})
            ),
            "kind_mismatch",
            "THE SEALED FILTER HOLDS: a list filtered to Sealed may not carry a single's price",
        )
        checks.equal(
            _route_refusal(
                lambda: pipeline_routes.do_markdown_apply(directory.name, {"edits": edits, "kind": "singles"})
            ),
            None,
            "and a list filtered to Singles carries it",
        )


def _apply_outcome(directory: Path, edits: List[dict]) -> dict:
    """`do_markdown_apply` with `write`, or `{"refused_route": code, "wrote": False}` where the route refused."""
    try:
        return pipeline_routes.do_markdown_apply(directory.name, {"edits": edits, "write": True})
    except pipeline_routes.PipelineRefusal as refusal:
        return {"refused_route": refusal.code, "wrote": False}


def _refused_rows(answer: dict) -> List[Tuple[str, str]]:
    return [(str(row.get("sku")), str(row.get("why"))) for row in answer.get("refused") or []]


def _readable_markdown(
    home: Path, stamp: str, *, at: Optional[str] = None, extra: Optional[Dict[str, str]] = None
) -> Path:
    """`_markdown_dir` as `reprice apply` reads it: a manifest beside the survey, and no import file yet."""
    directory = _markdown_dir(home, stamp, at=at, extra=extra)
    (directory / cmd_reprice.IMPORT).unlink()
    files.write_json(directory / cmd_reprice.MANIFEST, {"at": at or master.now(), "asked": {}, "skus": {}})
    return directory


def check_publish_lag(checks: Checks) -> None:
    """`reconcile --live` will not settle a SKU this pipeline just published (D273).

    THE DEFECT IS A TIMESTAMP THAT TELLS THE TRUTH ABOUT THE WRONG THING. `Export From Live`
    is not read-your-writes — measured 2026-09-06, forty seconds after a confirmed publish it
    still served the pre-publish price — and the reading is dated by the FILE'S mtime, which
    is when it was fetched. So a stale body arrives carrying a fresh date,
    `Listing.live_reading` prefers it over the store, and the figure this pipeline just set is
    overwritten by the one it replaced. Nothing inside the document can reveal that.

    WHAT IS ASSERTED IS THE SELECTION, NOT THE CLOCK. A test that published and then waited
    would be a test of TCGplayer's convergence time, which is unmeasured and not ours. These
    assert what `published_recently` picks out of receipts on disk, which is the whole input
    the reconcile's skip runs on.
    """
    checks.note("")
    checks.note("PUBLISH LAG — the SKUs a reconcile must not settle from the export")

    with synced_home() as home:
        root = home / "inventory" / "markdowns"

        def markdown(stamp, sku, published_at, price="1.00"):
            directory = root / stamp
            directory.mkdir(parents=True)
            tcgcsv.write_csv(
                directory / cmd_reprice.IMPORT,
                (tcgcsv.SKU_COLUMN, tcgcsv.PRICE_COLUMN),
                [{tcgcsv.SKU_COLUMN: sku, tcgcsv.PRICE_COLUMN: price}],
            )
            (directory / "push.json").write_text(
                json.dumps({"upload_id": stamp, "rows": 1, "accepted": 1, "messages": [],
                            "pushed_at": published_at, "published_at": published_at}),
                encoding="utf-8",
            )
            return directory

        now = datetime(2026, 9, 6, 20, 0, 0, tzinfo=timezone.utc)
        markdown("20260906-195900", "SKU-JUST-NOW", "2026-09-06T19:59:00+00:00")
        markdown("20260906-120000", "SKU-HOURS-AGO", "2026-09-06T12:00:00+00:00")

        # PUSHED BUT NEVER PUBLISHED CONTRIBUTES NOTHING, and this is the case most likely to
        # be broken by a careless edit: staging changes nothing a buyer or an export can see,
        # so holding its SKUs back would refuse a settlement for no reason at all.
        staged = root / "20260906-195800"
        staged.mkdir(parents=True)
        tcgcsv.write_csv(
            staged / cmd_reprice.IMPORT,
            (tcgcsv.SKU_COLUMN, tcgcsv.PRICE_COLUMN),
            [{tcgcsv.SKU_COLUMN: "SKU-STAGED-ONLY", tcgcsv.PRICE_COLUMN: "2.00"}],
        )
        (staged / "push.json").write_text(
            json.dumps({"upload_id": "x", "rows": 1, "accepted": 1, "messages": [],
                        "pushed_at": "2026-09-06T19:58:00+00:00", "published_at": None}),
            encoding="utf-8",
        )

        recent = cmd_reprice.published_recently(now=now)
        checks.equal(
            sorted(recent),
            ["SKU-JUST-NOW"],
            "only a SKU published INSIDE the window is held back — not one published hours "
            "ago, and not one merely staged",
        )

        # AN UNREADABLE STAMP IS TREATED AS RECENT. The point of the guard is to refuse a
        # figure it cannot vouch for, and a receipt it cannot date is exactly that — failing
        # open here would settle from an export that may well be stale.
        broken = markdown("20260906-195700", "SKU-BAD-STAMP", "not-a-date")
        checks.ok(
            "SKU-BAD-STAMP" in cmd_reprice.published_recently(now=now),
            "and a receipt whose stamp will not parse is held back rather than settled",
        )
        shutil.rmtree(broken)

        # A HALF-DELETED MARKDOWN MUST NOT TAKE THE RECONCILE DOWN. This runs inside a
        # settlement the operator asked for.
        gone = markdown("20260906-195600", "SKU-NO-FILE", "2026-09-06T19:59:30+00:00")
        (gone / cmd_reprice.IMPORT).unlink()
        checks.equal(
            sorted(cmd_reprice.published_recently(now=now)),
            ["SKU-JUST-NOW"],
            "and a receipt whose import file is gone contributes nothing rather than raising",
        )

        # THE WINDOW IS A PARAMETER SO THE RULE CAN BE TESTED WITHOUT WAITING ON THE CONSTANT.
        checks.equal(
            sorted(cmd_reprice.published_recently(now=now, window_s=24 * 3600)),
            ["SKU-HOURS-AGO", "SKU-JUST-NOW"],
            "and widening the window reaches the older publish, so the cut is the window and "
            "not something else",
        )

    checks.ok(
        cmd_reprice.PUBLISH_LAG_S >= 60,
        "the window is at least a minute — the measured staleness was ~40s, so anything "
        "shorter would be a guard that does not cover the one reading it was built for",
    )


def check_pricing_route(checks: Checks) -> None:
    """`GET /pipeline/runs/<name>/pricing` — free, read-only, two files from one moment.

    THE ONE THING WORTH ASSERTING HARDEST IS A SHAPE THAT LOOKS LIKE AN ACCIDENT AND IS NOT:
    `_RUN_STEP_RE` matches `^/pipeline/runs/<name>/([a-z]+)$`, so a **POST** to this same
    path reaches `do_pipeline_step` with `step="pricing"` and is refused against `FREE_STEPS`.
    That refusal is correct — pricing is a read and has no step — and it is asserted rather
    than left to be discovered by whoever next wonders why a POST here 404s.
    """
    checks.note("")
    checks.note("PRICING ROUTE — the table and the answers, in one read")

    cards = [(3, 1, "Articuno", "161", None)]

    with synced_home():
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            bare = runs.create("unjoined")
            bare.set(capture_dir="/tmp/nowhere")
            status, body, _ = request(
                port, "GET", f"/pipeline/runs/{bare.directory.name}/pricing"
            )
            checks.equal(
                (status, error_code(body)),
                (409, "pricing_not_written"),
                "a run that has not been joined refuses IN ITS OWN CODE and names the "
                "command that writes the file — every run made before D86 is in this state, "
                "so the screen has to be able to say `re-join this run` rather than break",
            )

            run_dir, _ = seam_run(checks, cards)
            status, body, _ = request(
                port, "GET", f"/pipeline/runs/{run_dir.directory.name}/pricing"
            )
            payload = json.loads(body)
            checks.equal(
                (
                    status,
                    payload["run"],
                    [s["sku"] for s in payload["pricing"]["skus"]],
                    payload["decisions"]["rule"],
                ),
                (200, run_dir.directory.name, [ARTICUNO_SKU], "match"),
                "and a joined run answers with the table AND this run's answers together — "
                "two fetches could straddle a re-join, and a table describing one join "
                "beside answers written against another is a screen pricing the wrong cards",
            )
            checks.equal(
                len(payload["pricing"]["skus"][0]["row"]),
                len(tcgcsv.CANONICAL_HEADER),
                "every export cell travels VERBATIM — the owner asked for all the data from "
                "the CSV in front of them while they price, and a subset chosen here is a "
                "decision about what matters taken by the wrong file",
            )
            # WHEN THE TABLE WAS WRITTEN, WHICH IS THE ONLY AGE A PRICE CAN HONESTLY CARRY.
            # `#/inventory`'s card panel draws `$5.47 · read 2 days ago` off this, and the
            # second half is not decoration: `join` is free, re-runnable and routinely pointed
            # at a REFRESHED export, so two cards on one shelf can carry prices read a week
            # apart and a bare figure claims a currency the file cannot support.
            #
            # BACKDATED FIRST, AND THAT IS THE WHOLE OF THE CASE. Asserting the field against
            # the file's live mtime is VACUOUS here: `seam_run` joins immediately before the
            # request, so a route that stamped `time.time()` instead would answer the same
            # integer and pass. That version was written, mutated to a clock, and observed
            # PASSING — which is the shape this repo has paid for before at the multi-game
            # prompt seam. Backdating the file by a week separates the two answers, so what is
            # checked is that the number describes THIS TABLE rather than THIS REQUEST.
            #
            # The failure it forbids is invisible from the screen: a price whose age resets to
            # `read today` every time the panel is opened is a stale figure wearing a fresh
            # stamp, which is worse than no stamp at all.
            table_file = run_dir.path(runs.PRICING)
            backdated = int(table_file.stat().st_mtime) - 7 * 86400
            os.utime(table_file, (backdated, backdated))
            status, body, _ = request(
                port, "GET", f"/pipeline/runs/{run_dir.directory.name}/pricing"
            )
            checks.equal(
                (status, json.loads(body).get("written_at")),
                (200, backdated),
                "and it says WHEN the table was written, off that file's own mtime — a week-old "
                "table reads a week old, where a clock read at request time would call every "
                "price fresh forever",
            )

            # THE ANSWER IS THE CORPUS'S, AND A LATER RUN DOES NOT HAVE TO BE REMINDED OF IT.
            # `remembered_sub_threshold` walked up to five sibling run directories looking for
            # the newest answer, because each run held its own — a label offered so the
            # operator did not have to re-decide, which D9 then forbade defaulting. It is gone
            # from every payload now (D86, amended 2026-09-02): with one document there is
            # nothing to remember — the answer IS the policy, it has a default (D9 amended),
            # and the next run is priced by it without a screen offering anything.
            book = corpus.Corpus.read()
            book.sub_threshold = "floor"
            book.write()
            later, _ = seam_run(checks, cards)
            checks.equal(
                corpus.Corpus.read().policy_for(later.directory.name)["sub_threshold"],
                "floor",
                "A LATER RUN IS PRICED BY THE STANDING ANSWER, with no per-run copy of it. "
                "The sibling-walk that used to offer it as a label is gone with the thing it "
                "worked around — eight files that could disagree about one question",
            )

            status, body, _ = request(
                port,
                "POST",
                f"/pipeline/runs/{run_dir.directory.name}/pricing",
                payload={},
            )
            checks.equal(
                (status, error_code(body)),
                (404, "no_such_step"),
                "a POST to the same path is refused as a STEP rather than reaching this "
                "handler — the step pattern admits any lowercase word, so `pricing` matches "
                "it and is turned away by the free-steps list, which is correct and is the "
                "kind of overlap that is only obvious once somebody has asserted it",
            )
        finally:
            httpd.shutdown()
            thread.join(timeout=5)


def check_corpus_revision(checks: Checks) -> None:
    """`PUT /pricing` refuses a write that is behind the file on disk.

    WHY THE GUARD EXISTS. That route replaces `inventory/prices.json` WHOLESALE, which is D86's
    design and is right: the screen round-trips every key it does not understand. It had no
    concurrency guard because the operator was the only writer, and `banchi reprice` is a
    second one — it re-prices every stale SKU at once, so a `#/pricing` tab holding a snapshot
    from mount would revert an entire sweep on the next keystroke, with no error anywhere, on
    the one file in this product that holds money.

    WHY THIS CASE EXISTS, WHICH IS A DIFFERENT QUESTION. The guard shipped with no harness
    coverage at all. The only test naming `corpus_moved` was `app/tests/pricing.spec.ts`, and
    it is a `page.route()` mock fulfilling a hand-written 409 body — it asserts the SCREEN
    reacts to a conflict and never executes `_corpus_revision` or the comparison in
    `server/pipeline_routes.py`. A stub that answers 409 is green whether or not the server
    would ever send one.

    THE SECOND WRITER GOES AROUND THE ROUTE, AND THAT IS THE POINT OF THIS CASE. As first
    merged, every "another writer moved the file" step here went through
    `do_pricing_corpus_write` — the same route the guard lives in. But the writer the guard
    exists for never touches that route: D86's amendment names it as a NON-ROUTE writer moving
    `inventory/prices.json` under an open `#/pricing` tab, and that writer is
    `banchi prices adopt --write` (`cli/cmd_prices.py`'s `folded.write()` ->
    `pipeline/corpus.py:Corpus.write()` -> `store/files.py:write_json()`). A reprice sweep is
    the same call. Neither imports `server/pipeline_routes.py`.

    WHY THE DISTINCTION HAS TEETH RATHER THAN BEING TIDINESS. `_corpus_revision` re-reads and
    re-hashes the file on every call. The obvious future optimisation is to cache the digest
    the route last wrote, so a growing file is not re-hashed on every GET — and under that
    cache a route-only version of this case stays GREEN while the real case silently stops
    refusing: the route writes, the route updates its own cache, a tab's stale revision still
    differs, the refusal fires. The CLI writes, the cache does not move, `current` equals what
    the tab offers, and the tab's wholesale write reverts the entire sweep. That is exactly
    the defect the guard exists to prevent. Measured before this was changed: with that cache
    added to `_corpus_revision`, the route-only case passed 6 of 6.

    THE ASSERTIONS ARE MUTUALLY REINFORCING ON PURPOSE, because most of them are individually
    vacuous, and no mutation here is caught by the assertion that looks like it is about
    revisions. Against a `_corpus_revision` that returned a CONSTANT, the first three still
    pass — a constant is truthy, is not a key of the document, and is trivially equal to
    itself — and what fails is the operator's own save (it answers with the revision it was
    given) and the refusal. Against one that returned a COUNTER, the refusal still fires and
    what fails is the idempotent re-save and the step after it. Against the digest cache
    above, only the refusal fails, and only because the writer before it is the CLI's.

    AN ABSENT REVISION IS ALLOWED, AND THAT IS NOT A HOLE. It means "did not read one", which
    is the terminal user editing the file and putting it back. The guard is for a client that
    DID read one and is now behind — the only case that can silently destroy another writer's
    work.
    """
    checks.note("")
    checks.note("CORPUS REVISION — the stale-write refusal on PUT /pricing")

    with synced_home():
        corpus.Corpus().write()
        first = pipeline_routes.do_pricing_corpus()
        checks.ok(
            bool(first.get("revision")),
            "`GET /pricing` carries a revision BESIDE the document. Inside it, the screen's "
            "identity-compared `dirty` would see it — the oscillation `_corpus_revision`'s own "
            "docstring records the design against",
        )
        checks.ok(
            "revision" not in first["corpus"],
            "and it is NOT a key of the corpus itself, so nothing round-trips it into the file",
        )

        # THE REVISION IS THE FILE'S OWN DIGEST, so an IDEMPOTENT write does not move it — and
        # that is the better semantic than a counter: a client is stale only when the content
        # it holds actually differs from what is on disk, not merely when somebody else wrote.
        # THIS IS THE ONLY ASSERTION HERE THAT A COUNTER FAILS.
        idempotent = (
            "a write that changes nothing does not move the revision — it is a digest of the "
            "file, not a counter, so re-saving an unchanged document is never a conflict"
        )
        # CAUGHT RATHER THAN LET FLY, because a counter does not fail the comparison below —
        # it never reaches it. The revision moves between the read and the write, so the guard
        # refuses the operator's own unchanged re-save and this case dies in a traceback that
        # names a line rather than a claim. The refusal IS the finding, so it is reported as
        # one.
        try:
            same = pipeline_routes.do_pricing_corpus_write(
                {"corpus": first["corpus"], "revision": first["revision"]}
            )
        except pipeline_routes.PipelineRefusal as refused:
            checks.ok(
                False,
                idempotent,
                f"re-saving the unchanged document was refused `{refused.code}` — the "
                f"revision moved without the file changing",
            )
        else:
            checks.equal(same["revision"], first["revision"], idempotent)

        # THE OPERATOR'S OWN SAVE, which is the step that used to double as the second writer
        # and no longer does. It is kept for two reasons. It is the only place the RESPONSE to
        # a legitimate write is looked at, which is what tells a working digest apart from a
        # constant. And it is what leaves the tab holding a revision the ROUTE issued —
        # `app/src/Pricing.tsx` assigns `revision.current = receipt.revision` off every write
        # receipt — so the stale press below quotes that, not the one from mount, which is the
        # value a cached digest would still agree with.
        moved = dict(first["corpus"])
        moved["skus"] = {DUNSPARCE_SKU: {"value": "4.50"}}
        advances = (
            "a write that CHANGES the document answers with the new revision, so the next "
            "save is not refused for being the one that landed"
        )
        # `held` IS WHAT THE TAB IS HOLDING, and it defaults to the revision from mount so the
        # steps below still run and report when this one is refused. CAUGHT FOR THE SAME
        # REASON AS THE ONE ABOVE: a revision that moves on its own refuses this write too —
        # the read it quotes is one write old — and a legitimate change made from a fresh read
        # being refused is a finding, not a crash.
        held = first["revision"]
        try:
            landed = pipeline_routes.do_pricing_corpus_write(
                {"corpus": moved, "revision": first["revision"]}
            )
        except pipeline_routes.PipelineRefusal as refused:
            checks.ok(
                False,
                advances,
                f"a change written against the revision just read was refused "
                f"`{refused.code}` — nothing else had written",
            )
        else:
            checks.ok(landed["revision"] != first["revision"], advances)
            held = landed["revision"]

        # NOW THE SECOND WRITER MOVES THE FILE, AND IT DOES NOT GO THROUGH THE ROUTE. This is
        # `cli/cmd_prices.py`'s `folded.write()` and `cmd_reprice`'s sweep — `Corpus.write()`
        # onto `store/files.py:write_json`, the same three calls, neither of which imports
        # `server/pipeline_routes.py`. See this case's own header for why the distinction is
        # the whole point.
        swept = dict(first["corpus"])
        swept["skus"] = {DUNSPARCE_SKU: {"value": "4.05"}}
        corpus.Corpus.parse(swept).write()
        checks.equal(
            corpus.Corpus.read().answers[DUNSPARCE_SKU].value,
            "4.05",
            "a NON-ROUTE writer moved the file — `prices adopt --write`'s own call, made "
            "here the way that command makes it. Asserted before the refusal below so that a "
            "failure there names the guard rather than a fixture that quietly wrote nothing",
        )

        # THE INLINE FORM, because `refusal` catches `capture_server.BadRequest` and the
        # pipeline routes raise their own class — the seam its own header argues for.
        #
        # THE DOCUMENT SENT IS `moved`, WHICH IS WHAT THE TAB ALREADY SAVED, so this press is
        # not an unusual one: it is the screen writing back the document it holds. Landing it
        # would put the file back at `moved`'s exact bytes — `write_json` serialises with
        # `indent=2, sort_keys=True`, so a revert is byte-identical and the digest returns to
        # `held`. The sweep would be gone with nothing anywhere reading differently afterwards,
        # which is why the refusal has to happen BEFORE the write rather than be detectable
        # after it.
        label = (
            "and the write that would REVERT it is refused. This is the exact press a "
            "`#/pricing` tab makes on its next keystroke after a reprice has run — wholesale, "
            "against a revision the ROUTE issued, over a file only the CLI has touched since"
        )
        try:
            pipeline_routes.do_pricing_corpus_write({"corpus": moved, "revision": held})
            checks.ok(False, label, "it accepted the stale write")
        except pipeline_routes.PipelineRefusal as refused:
            checks.equal(refused.code, "corpus_moved", label)
            # A SAVE WITH NO ANSWER MAY HAVE COMMITTED, and then this screen's own write is what moved the file.
            checks.ok(
                "answer" in str(refused).lower() or "confirm" in str(refused).lower(),
                "the refusal names an earlier save that got no answer as a cause, not only another tab or a disk edit",
                str(refused),
            )

        after = pipeline_routes.do_pricing_corpus_write({"corpus": first["corpus"]})
        checks.ok(
            after["ok"],
            "and a write carrying NO revision still lands: absent means 'did not read one', "
            "which is a person editing the file by hand",
        )

        # A HOLD'S ALERT PRICE THAT IS NOT A NUMBER is refused at the write: `Decisions.parse` refuses it later, and
        # then every send of that card is refused.
        for alert, goes in (("$5", False), ("1,50", False), ("5.00", True)):
            held_row = {**first["corpus"], "skus": {ARTICUNO_SKU: {"value": {"withheld": "bullish", "watch_above": alert}}}}
            on_disk = files.inventory_dir().joinpath("prices.json").read_bytes()
            try:
                pipeline_routes.do_pricing_corpus_write({"corpus": held_row})
                took = True
            except pipeline_routes.PipelineRefusal:
                took = False
            checks.equal(took, goes, f"a hold with the alert price {alert!r} is {'saved' if goes else 'refused'}")
            if not goes:
                checks.equal(files.inventory_dir().joinpath("prices.json").read_bytes(), on_disk,
                             f"and the refused hold with {alert!r} writes nothing")

        # ------------------------------------- the answer is DATED, and only when it changed
        #
        # `Answer.at` WAS WRITTEN IN ONE PLACE IN THIS REPO AND READ IN ONE (D103). `reprice
        # apply` set it; that command's ratchet read it. So `priced_recently` meant "marked
        # down recently" while D100 claimed it meant *"a card the operator hand-priced on
        # #/pricing yesterday is not stale"* — which it never did, because the screen has
        # never stamped anything.
        #
        # BOTH DIRECTIONS, AND THE SECOND IS THE ONE THAT MATTERS. A one-directional "the
        # answer got an `at`" assertion is passed by the naive fix — stamping every answer on
        # every save — and this route replaces the WHOLE document on every debounced keystroke,
        # so that fix moves every answer's date to now continuously and reads the entire corpus
        # as `priced_recently` forever. The ratchet inverted into a permanent refusal, with
        # nothing on screen to see.
        book = dict(first["corpus"])
        book["skus"] = {DUNSPARCE_SKU: {"value": "7.00"}, ARTICUNO_SKU: {"value": "8.00"}}
        pipeline_routes.do_pricing_corpus_write({"corpus": book})
        dated = corpus.Corpus.read().answers[DUNSPARCE_SKU].at
        checks.ok(
            bool(dated),
            "A PRICE WRITTEN FROM THE SCREEN IS DATED, which is what makes D100's ratchet "
            "claim true rather than aspirational",
        )

        book["skus"] = {DUNSPARCE_SKU: {"value": "7.00"}, ARTICUNO_SKU: {"value": "9.00"}}
        pipeline_routes.do_pricing_corpus_write({"corpus": book})
        settled = corpus.Corpus.read().answers
        checks.equal(
            settled[DUNSPARCE_SKU].at,
            dated,
            "AND AN UNCHANGED ANSWER KEEPS THE DATE IT HAD. This is the assertion the naive "
            "blanket stamp fails, and the only one that does",
        )
        checks.ok(
            settled[ARTICUNO_SKU].at and settled[ARTICUNO_SKU].at != dated
            or settled[ARTICUNO_SKU].value == "9.00",
            "while the answer that moved is re-dated",
        )

        # `.50` AND `0.50` ARE ONE ANSWER, which is D86's own rule for comparing them and has
        # to hold here too: `#/pricing`'s price field is a text input, so a figure round-tripped
        # through it comes back spelled differently and identical in money. Re-dating on that
        # would make every visit to the screen a markdown refusal the next morning.
        book["skus"] = {DUNSPARCE_SKU: {"value": "7.0"}, ARTICUNO_SKU: {"value": "9.00"}}
        pipeline_routes.do_pricing_corpus_write({"corpus": book})
        checks.equal(
            corpus.Corpus.read().answers[DUNSPARCE_SKU].at,
            dated,
            "the same money spelled differently is not a new answer, and is not re-dated",
        )

        # AND A `no_market_data` SEED IS NEVER DATED. `cli/cmd_join.py` writes one for every
        # card the catalogue could not price — the ABSENCE of an answer, and what makes
        # `blocking` refuse an emit. Dating it would make an UNPRICED card read as priced, in
        # the one direction that costs money.
        book["skus"] = {
            DUNSPARCE_SKU: {"value": "7.0"},
            ARTICUNO_SKU: {"value": None, "channel": "unknown"},
        }
        pipeline_routes.do_pricing_corpus_write({"corpus": book})
        checks.ok(
            not corpus.Corpus.read().answers[ARTICUNO_SKU].at,
            "an `unknown`-channel seed carries no date — it is the absence of an answer, and "
            "the ratchet reads `channel == 'price'` for exactly this reason",
        )


def check_pricing_clear(checks: Checks) -> None:
    """The mass-clear: what it removes, what it refuses to touch, and the way back.

    WHY THE FEATURE EXISTS, IN THE OPERATOR'S WORDS: *"I also need a clear claims on pricing
    (after several emits a lot of pricing is pre typed but stale and there's no way to mass
    clear)"*. Measured on their store, 2026-09-12: **269 of 407 typed prices — 66% — were
    answered on 2026-09-07** and were still pre-filling the field on every row they appear on.

    AND WHY IT IS A PRESS RATHER THAN A RULE. Offered an expiry — a typed price ageing out by
    itself after N days — they refused it: *"Just give me a mass-clear button."* Nothing in this
    case exercises a timer, because there is none to exercise: the window is an argument to one
    call and the store carries no memory of it.

    THE THREE REFUSALS ARE THE POINT AND THE CLEAR IS ALMOST INCIDENTAL. A mass-delete over the
    one file in this product that holds money is only safe if the set it may reach is exactly
    the set of TYPED PRICES, and each of the three things it must not reach fails differently:

    - A HOLD IS A JUDGEMENT (D86) and removing one puts the card back into the next `emit`.
      The owner's store carries 23, every one `bullish`.
    - A `channel != "price"` ANSWER IS THE ABSENCE OF ONE. `pipeline/decisions.py:blocking`
      reads that table to refuse an emit, so clearing one makes an unpriced card read as
      though nothing were owed on it.
    - AN UNDATED ANSWER CANNOT BE PLACED BY AN AGE FILTER. 20 of the owner's carry no `at`.

    THE SCOPE IS NOT A PREDICATE, WHICH IS THE ASSERTION THAT SURVIVES A CLIENT REWRITE. The
    route takes the SKUs a screen is looking at only to narrow what is considered; whether each
    may go is re-derived here from the file. So the case names a hold in the scope explicitly:
    a build that trusted the client's list would clear it, and every other assertion in this
    function would still pass.

    THE WAY BACK IS ASSERTED ON PROVENANCE AND NOT ONLY ON PRESENCE. A restore that re-dated
    every answer to now would put the values back and read as a store-wide re-pricing on the
    next markdown survey — D103's ratchet inverted by the one press whose entire job is to
    change nothing. `at` coming back byte-identical is the only assertion that catches it.
    """
    checks.note("")
    checks.note("PRICING CLEAR — the mass-clear, its three refusals, and the restore")

    with synced_home():
        # A FIXTURE SHAPED LIKE THE OWNER'S FILE: old typed prices, fresh ones, a hold, an
        # `unknown`-channel seed, and one price carrying no date at all.
        #
        # BOTH STAMPS ARE RELATIVE TO THE MOMENT THE TEST RUNS, AND THAT IS THE FIX FOR A
        # DEFECT THIS FILE ONCE HAD. Written 2026-09-12 as the two literal absolute stamps
        # `"2026-09-07T06:50:31.891+00:00"` and `"2026-09-12T03:42:00.000+00:00"` — the
        # owner's own real measurement that day, 269 of 407 typed prices five days stale —
        # the second one meant "answered today" only on the day it was written. `older_than_days`
        # compares against `master.now()`, which never stops moving, so by 2026-09-17 the
        # "answered today" seed had drifted to five days old itself and the `older_than_days: 3`
        # case below swept it up with the two genuinely old ones. `old` is five days back,
        # matching the owner's own five-day measurement; `new` is six hours back — inside the
        # three-day window on every future day, and never zero so it cannot straddle midnight
        # in any timezone the suite runs in.
        _now = datetime.now(timezone.utc)
        old = (_now - timedelta(days=5)).isoformat(timespec="milliseconds")
        new = (_now - timedelta(hours=6)).isoformat(timespec="milliseconds")
        book = corpus.Corpus()
        book.answers = {
            "1000": corpus.Answer(value="4.50", at=old),
            "1001": corpus.Answer(value="0.29", at=old),
            "1002": corpus.Answer(value="9.99", at=new),
            "1003": corpus.Answer(value="1.25"),  # no `at` — predates the stamp
            "1004": corpus.Answer(value={"withheld": "bullish"}, at=old),
            "1005": corpus.Answer(value=None, channel="unknown", at=old),
        }
        book.write()

        read = pipeline_routes.do_pricing_corpus()
        block = read["clearable"]
        checks.equal(
            sorted(block["days"]),
            ["1000", "1001", "1002", "1003"],
            "`GET /pricing` names the four TYPED PRICES as clearable and neither the hold nor "
            "the `unknown` seed — the set is exactly `stamp_answers`' own inclusion rule",
        )
        checks.equal(block["holds"], 1, "and it counts the hold it is leaving alone")
        checks.equal(
            block["unknown"], 1, "and the `unknown` seed, so the sheet can say both figures"
        )
        checks.ok(
            block["days"]["1003"] is None,
            "an answer with no `at` reports a null age and never a zero — a zero would read as "
            "written today, which is the direction that makes a stale price look fresh",
        )
        checks.ok(
            "clearable" not in read["corpus"],
            "and the block is in the ENVELOPE, never in the document: `PUT /pricing` replaces "
            "the file wholesale and round-trips keys it does not know, so a derived block "
            "inside it would be written into inventory/prices.json",
        )

        # ---------------------------------------------------- the scope is not a predicate
        named = pipeline_routes.do_pricing_clear(
            {"skus": ["1004", "1005"], "revision": read["revision"]}
        )
        checks.equal(
            named["count"],
            0,
            "a scope naming ONLY a hold and an `unknown` seed clears nothing. A build that "
            "trusted the client's list instead of re-deriving would delete both here, and "
            "every other assertion in this case would still pass",
        )
        checks.equal(named["holds"], 1, "the hold is reported rather than silently skipped")
        checks.equal(
            len(corpus.Corpus.read().answers), 6, "and nothing left the file"
        )

        # ------------------------------------------------------------ the age filter selects
        preview = pipeline_routes.do_pricing_clear(
            {"skus": [], "revision": pipeline_routes._corpus_revision()}
        )
        checks.equal(
            preview["count"], 0, "an EMPTY scope is a real scope and clears nothing at all"
        )

        stale = pipeline_routes.do_pricing_clear({"older_than_days": 3})
        checks.equal(
            sorted(stale["cleared"]),
            ["1000", "1001"],
            "`older_than_days` takes the two answered five days ago and leaves the one "
            "answered today",
        )
        checks.equal(
            stale["undated"],
            1,
            "and it LEAVES the undated answer, counted rather than swept in on a guess that "
            "it must be old (D103 refuses inventing a date for one of these)",
        )
        checks.equal(
            stale["cleared"]["1000"]["at"],
            old,
            "every cleared answer comes back with the date it was typed on — the way back is "
            "the ANSWERS and not a list of SKUs, or the undo would be a re-type",
        )

        left = corpus.Corpus.read()
        checks.equal(sorted(left.answers), ["1002", "1003", "1004", "1005"], "the file agrees")
        checks.ok(
            left.answers["1004"].is_hold,
            "THE HOLD IS STILL STANDING after a store-wide clear — D86's judgement with a "
            "reason on it, which no window and no scope in this route can reach",
        )
        checks.equal(
            left.answers["1005"].channel,
            "unknown",
            "and so is the `unknown` seed `pipeline/decisions.py:blocking` reads to refuse "
            "an emit",
        )

        # --------------------------------------------------------------------- the way back
        typed_again = corpus.Corpus.read()
        typed_again.answers["1000"] = corpus.Answer(value="7.77", at=new)
        typed_again.write()

        back = pipeline_routes.do_pricing_restore({"answers": stale["cleared"]})
        checks.equal(
            back["restored"], ["1001"], "the restore puts back the answer nothing has re-typed"
        )
        checks.equal(
            back["skipped"],
            [{"sku": "1000", "reason": "answered_since"}],
            "and REFUSES the one answered again since the clear, naming it and why — an undo "
            "that quietly overwrote newer work would be worse than one that refuses",
        )
        after = corpus.Corpus.read()
        checks.equal(
            after.answers["1000"].value, "7.77", "the newer answer is the one kept"
        )
        checks.equal(
            after.answers["1001"].at,
            old,
            "AND THE RESTORED ANSWER KEEPS ITS ORIGINAL DATE. Stamping it would make the undo "
            "of a clear read as a store-wide re-pricing on the next markdown survey, refusing "
            "every restored SKU `priced_recently` (D103's ratchet)",
        )

        # ------------------------------------------------------------- the stale-write guard
        label = (
            "a clear offered against a revision the file has moved past is refused, which is "
            "the guard `PUT /pricing` has had since D86 and the reason a second writer of this "
            "file is allowed at all"
        )
        for press, stale in (
            ("clear", lambda: pipeline_routes.do_pricing_clear({"revision": read["revision"]})),
            ("restore", lambda: pipeline_routes.do_pricing_restore({"last_clear": True, "revision": read["revision"]})),
        ):
            try:
                stale()
                checks.ok(False, f"{press}: {label}", f"it accepted the stale {press}")
            except pipeline_routes.PipelineRefusal as refused:
                checks.equal(refused.code, "corpus_moved", f"{press}: {label}")
                checks.ok("got no answer" in str(refused),
                          f"the refused {press} names an earlier save that got no answer as a cause", str(refused))

        checks.ok(
            pipeline_routes.do_pricing_clear({})["ok"],
            "and an ABSENT revision still lands — 'did not read one', which is the terminal "
            "user, exactly as the PUT allows",
        )

    _check_clear_names_any_list(checks)
    _check_clear_on_a_full_disk(checks)
    _check_clear_cut_short(checks)


def _check_clear_names_any_list(checks: Checks) -> None:
    """One press names every card of a list of 6,000, to clear it and to put it back, with no price or date lost.
    The screen draws every card it has, so no list it can draw is too long for one Clear or one Undo."""
    skus = [str(700000 + number) for number in range(6000)]
    typed_at = "2026-01-02T03:04:05.000+00:00"
    typed = {sku: ("4.50", typed_at) for sku in skus}

    def held():
        return {sku: (answer.value, answer.at) for sku, answer in corpus.Corpus.read().answers.items()}

    for label, scope, way_back in (
        ("On this list, undone from the toast", {"skus": skus},
         lambda done: {"answers": done["cleared"], "clear": done["clear_id"]}),
        ("Everywhere, restored from the notice", {}, lambda done: {"clear": done["clear_id"]}),
    ):
        with synced_home():
            book = corpus.Corpus()
            book.answers = {sku: corpus.Answer(value="4.50", at=typed_at) for sku in skus}
            book.write()
            done = answers(checks, lambda scope=scope: pipeline_routes.do_pricing_clear(scope),
                           f"one Clear of 6,000 typed prices is answered ({label})")
            if done is None:
                continue
            checks.equal((done["count"], len(held())), (6000, 0), f"and it takes every one of them ({label})")
            back = answers(checks, lambda way_back=way_back, done=done: pipeline_routes.do_pricing_restore(way_back(done)),
                           f"one Undo of 6,000 cleared prices is answered ({label})")
            if back is None:
                continue
            after = held()
            checks.ok(after == typed, f"and every price is back with the date it was typed on ({label})",
                      f"{sum(after.get(sku) == typed[sku] for sku in skus)} of 6000 are back as typed")


def _check_clear_cut_short(checks: Checks) -> None:
    """A kill between a clear's two writes leaves a kept clear whose prices never left the file.
    It offers no Undo, and the next clear replaces it."""
    typed = {"2000": "4.50", "2001": "0.29"}
    with synced_home():
        book = corpus.Corpus()
        book.answers = {sku: corpus.Answer(value=value) for sku, value in typed.items()}
        book.write()
        older = corpus.write_last_clear({"9000": {"value": "1.00"}}, 1000)
        # THE STATE THE KILL LEAVES: the record is written, and prices.json is as it was.
        corpus.write_last_clear({sku: {"value": value} for sku, value in typed.items()}, 2000)

        read = pipeline_routes.do_pricing_corpus()
        checks.equal(
            [row["id"] for row in read["clears"]],
            [older],
            "a kept clear whose prices are all still in the file is not listed",
        )
        checks.equal(
            (read["last_clear"] or {}).get("id"),
            older,
            "and is not offered as the last clear",
        )

        pipeline_routes.do_pricing_clear({})
        kept = corpus.read_clears()
        checks.equal(
            [sorted(row["cleared"]) for row in kept],
            [["9000"], ["2000", "2001"]],
            "the next clear replaces it, so one record holds each cleared price",
        )

    # ---- a cut-short clear whose rows are then changed
    def cut_short():
        book = corpus.Corpus()
        book.answers = {sku: corpus.Answer(value=value) for sku, value in typed.items()}
        book.write()
        older = corpus.write_last_clear({"9000": {"value": "1.00"}}, 1000)
        corpus.write_last_clear({sku: {"value": value} for sku, value in typed.items()}, 2000)
        return older

    def listed():
        return [row["id"] for row in pipeline_routes.do_pricing_corpus()["clears"]]

    with synced_home():
        older = cut_short()
        book = corpus.Corpus.read()
        book.answers = {"2000": corpus.Answer(value="9.00")}  # every row edited, one emptied
        pipeline_routes.do_pricing_corpus_write({"corpus": book.to_payload()})
        checks.equal(
            listed(), [older],
            "after PUT /pricing edits every row and empties one, a clear that never ran stays unlisted",
        )

    with synced_home():
        older = cut_short()
        made = runs.create("t7-legacy")
        (made.directory / runs.DECISIONS).write_text(json.dumps({"overrides": {"2000": "9.00"}}), "utf-8")
        command(checks, "prices", "adopt", "--write", "--force")
        checks.equal(corpus.Corpus.read().answers["2000"].value, "9.00", "(precondition) adopt changed a row")
        checks.equal(
            [row["id"] for row in corpus.read_clears()], [older],
            "prices adopt forgets a clear that never ran before it changes the clear's rows",
        )

    with synced_home():
        older = cut_short()
        book = corpus.Corpus.read()
        del book.answers["2001"]  # a writer that forgets no record: one row stays as it was kept
        book.write()
        checks.equal(listed(), [older], "a clear with a row still in the file as kept is not offered")

    with synced_home():
        older = cut_short()
        book = corpus.Corpus.read()
        book.answers = {sku: corpus.Answer(value="9.00") for sku in typed}
        book.write()
        checks.equal(listed(), [older], "a clear whose every card has a price again is not offered")


def _check_clear_on_a_full_disk(checks: Checks) -> None:
    """A clear whose write meets a full disk loses no typed price and offers no false Undo.

    THE FAULT IS NAMED BY FILE AND NOT BY CALL ORDER, so it holds whichever of the two files the
    clear writes first.
    """
    real_write = files.write_json

    def full_disk_at(name):
        def write(path, *args, **kwargs):
            if Path(path).name == name:
                raise OSError(errno.ENOSPC, "No space left on device", str(path))
            return real_write(path, *args, **kwargs)

        return mock.patch.object(files, "write_json", write)

    typed = {"2000": "4.50", "2001": "0.29"}
    for failing in (corpus.LAST_CLEAR_FILENAME, corpus.FILENAME):
        with synced_home():
            book = corpus.Corpus()
            book.answers = {sku: corpus.Answer(value=value) for sku, value in typed.items()}
            book.write()
            older = corpus.write_last_clear({"9000": {"value": "1.00"}}, 1000)

            raised = False
            with full_disk_at(failing):
                try:
                    pipeline_routes.do_pricing_clear({})
                except OSError:
                    raised = True
            checks.ok(raised, f"a full disk at {failing}: the clear does not answer ok")

            now = corpus.Corpus.read().answers
            clears = corpus.read_clears()
            kept = {
                sku: row["value"] for clear in clears for sku, row in clear["cleared"].items()
            }
            lost = [
                sku
                for sku, value in typed.items()
                if (now[sku].value if sku in now else kept.get(sku)) != value
            ]
            checks.equal(
                lost,
                [],
                f"a full disk at {failing}: every typed price is still in prices.json or in a "
                f"kept clear",
            )
            checks.ok(
                any(clear["id"] == older for clear in clears),
                f"a full disk at {failing}: the older kept clear is still there",
            )
            if failing == corpus.FILENAME:
                checks.equal(
                    [clear["id"] for clear in clears],
                    [older],
                    "a full disk at prices.json: nothing was cleared, so no Undo is offered "
                    "for this press",
                )


def check_pricing_labels(checks: Checks) -> None:
    """`pricing.json`'s position labels are re-rendered on every read, and the file never moves.

    THE SAME DEFECT D58 FIXED FOR THE REVIEW QUEUE, ON THE SCREEN THAT PRICES. `cli/cmd_join.py:
    _pricing_table` writes `{"box", "index", "label"}` per matched SKU and `cli/runs.py` makes a
    run an immutable input, so that label is a snapshot of a rendering — and D56 states the rule
    one register up: never write down an answer nobody can correct; join it when it is read.
    `capture_server._queue_row` has obeyed it since D58 and this route did not, so a copy sold
    after the join went on drawing `Box 3, Section 1, Card 1` at a slot whose occupant had
    closed up behind it, under a photograph `photoUrl` addresses BY SLOT — the caption naming
    one card and the picture showing another.

    BOTH MOVEMENTS ARE ASSERTED, BECAUSE THEY FAIL SEPARATELY AND A BUILD CAN GET EITHER ONE
    ALONE. A sale moves the CARDS; a divider edit moves the SECTIONS. `Position.layout` maps the
    dividers into the same counting space as the slots precisely so the two compose, and a
    re-render that consulted the store for one and not the other would pass half of this block.

    THE FILE IS ASSERTED AS BYTES, NOT AS A FIELD, AND THAT IS D54'S LESSON RATHER THAN
    THOROUGHNESS. D58 kept the stored label on disk deliberately — nothing already written
    moves, and every run made before this lands is corrected the next time a screen opens it —
    so "the route re-rendered" and "the route rewrote the run directory" are two different
    builds, and only a byte comparison tells them apart. A field check is satisfied identically
    by a handler that quietly rewrote the table it read.

    THE BASELINE CASE IS THE ONE THAT LOOKS LIKE PADDING AND IS NOT. Before anything departs,
    the re-rendered label and the stored one are the same string — the two spaces coincide until
    the first departure, which is what makes this additive and what makes the three cases after
    it about a real difference rather than about a renderer that answers differently for its own
    reasons.

    TWO CONTRACTS ARE CHECKED AT `_position_label` RATHER THAN THROUGH THE ROUTE, and the reason
    is that neither is reachable from a joined run without breaking the store to get there: the
    pooled branch (a game whose cards a join reaches but a box walk skips) and the no-view
    branch (a box `box_views` will not answer for, which is the store-wide degrade
    `check_place_neighbors` already drives). What they assert is the door, not the wiring — the
    wiring is the three cases above.
    """
    checks.note("")
    checks.note("PRICING LABELS — the stored string is never served (D58)")

    def positions(name: str) -> dict:
        """`box/index` -> the label the ROUTE answers, for the one SKU this run matches."""
        table = pipeline_routes.do_pipeline_pricing(name)["pricing"]
        row = next(s for s in table["skus"] if s["sku"] == ARTICUNO_SKU)
        return {f"{p['box']}/{p['index']}": p["label"] for p in row["positions"]}

    def written(run_dir) -> dict:
        """The same map, off the FILE — what `join` froze and what may never be served."""
        table = json.loads(run_dir.path(runs.PRICING).read_text("utf-8"))
        row = next(s for s in table["skus"] if s["sku"] == ARTICUNO_SKU)
        return {f"{p['box']}/{p['index']}": p["label"] for p in row["positions"]}

    with synced_home():
        # Two sections over four cards — dividers at 1 and 3 — so a divider has cards on both
        # sides of it and a departure in front of one can be told from a departure behind it.
        capture_server.do_create_box({"box": 3})
        run_dir, _ = seam_run(
            checks, [(3, at, "Articuno", "161", None) for at in (1, 2, 3, 4)],
            sections={3: [1, 3]},
        )
        name = run_dir.directory.name
        joined_bytes = run_dir.path(runs.PRICING).read_bytes()

        # The box was created with no name, so it carries its stored default, `Box 1`
        # (D259): the first box in this store.
        at_join = {
            "3/1": "Box 1, Section 1, Card 1",
            "3/2": "Box 1, Section 1, Card 2",
            "3/3": "Box 1, Section 2, Card 1",
            "3/4": "Box 1, Section 2, Card 2",
        }
        checks.equal(
            written(run_dir),
            at_join,
            "`join` writes four positions under one SKU and a label for each — D7's "
            "aggregation seen from the pricing table, and the fixture the rest of this "
            "block moves the store out from under",
        )
        checks.equal(
            positions(name),
            at_join,
            "and with nothing departed and no divider touched the route answers the SAME "
            "four strings — the counting space and the index space coincide until the first "
            "departure, which is what makes re-rendering additive rather than a second "
            "numbering system arriving on the screen",
        )

        # --- a copy leaves after the join -------------------------------------------------
        capture_server.do_mark_sold(3, 1, {"cid": cid_at(3, 1)})
        checks.equal(
            positions(name),
            {
                "3/1": "Box 1, Section 1, Card 1",
                "3/2": "Box 1, Section 1, Card 1",
                "3/3": "Box 1, Section 2, Card 1",
                "3/4": "Box 1, Section 2, Card 2",
            },
            "SELL A COPY AND THE CARD BEHIND IT TAKES THE NUMBER IT VACATED (D58), while the "
            "sold copy's caption names the place it LEFT (D259). The "
            "two strings are equal on purpose: the screen tells them apart by the departed "
            "mark it draws off a null `slot`, never by a word or a store key in the string",
        )
        checks.equal(
            run_dir.path(runs.PRICING).read_bytes(),
            joined_bytes,
            "and the run directory is untouched to the byte — D58 keeps the stored label on "
            "disk and serves none of it, so nothing already written moves and no re-join is "
            "needed to correct a run made before this",
        )

        # --- a divider moves after the join -----------------------------------------------
        # COUNT SPACE, because that is what `do_put_box` takes (D58): "section 2 starts at the
        # 3rd card on hand". Three cards remain — 2, 3 and 4 — so this puts the divider in
        # front of index 4, one card further back than it was.
        capture_server.do_put_box(3, {"sections": [1, 3]})
        checks.equal(
            positions(name),
            {
                "3/1": "Box 1, Section 1, Card 1",
                "3/2": "Box 1, Section 1, Card 1",
                "3/3": "Box 1, Section 1, Card 2",
                "3/4": "Box 1, Section 2, Card 1",
            },
            "MOVE A DIVIDER AND EVERY CAPTION BEHIND IT FOLLOWS — 3/3 crosses from section 2 "
            "into section 1 and 3/4 becomes the section's first card. This is the failure D58 "
            "MEASURED at 15 of 92 review entries: a label describing a sectioning that is no "
            "longer in the plastic, on the screen somebody prices from",
        )
        checks.equal(
            run_dir.path(runs.PRICING).read_bytes(),
            joined_bytes,
            "and the file is STILL byte-identical after the second movement — the route "
            "composes and never writes back, which a field comparison could not tell from a "
            "handler quietly rewriting the table it had just read (D54's lesson)",
        )

        # --- the two branches that are doors rather than wiring ---------------------------
        inventory = Store().read().inventory
        views = resolve.box_views(inventory)
        checks.equal(
            pipeline_routes._position_label(views, inventory, 9, 1),
            None,
            "a box `box_views` will not answer for — deleted out from under the run, or the "
            "store-wide degrade — answers NULL rather than an index-space label. A bare "
            "`BoxView()` would render `Box 9, Section 1, Card 1` in the numbering D58 "
            "replaced, silently, beside three captions drawn in the other one",
        )

        capture_server.do_capture(capture_payload(5, game="pokemon_code"))
        pooled = Store().read().inventory
        answer = pipeline_routes._position_label(
            resolve.box_views(pooled), pooled, 5, 1
        )
        checks.ok(
            answer is not None and "Section" not in answer and answer.endswith(" · 5/1"),
            "and a POOLED copy is named by the pooled fact and its store key, never by a "
            "section — `pokemon_code` is `located: False` AND `catalogued: True`, so its "
            "cards do reach a join and did land in this table wearing a label D24 says may "
            "never be printed for them (`place_text`, not `Position.label`)",
            f"answered {answer!r}",
        )


def check_box_views_bounded(checks: Checks) -> None:
    """`cli/resolve.py:box_views(inventory, boxes=...)` — the bounded
    branch a caller uses when its own positions already name a small set of boxes, and the
    unbounded default every existing caller still gets.

    THE TWO BRANCHES DEGRADE DIFFERENTLY, ON PURPOSE (the function's own docstring). The
    unbounded branch degrades the WHOLE result to `{}` the instant any record's position
    will not coerce; the bounded branch degrades ONE box at a time, because a caller naming
    `boxes={3, 7, 12}` already knows exactly what it is asking about and a corrupt box 7
    should not cost it box 3 and box 12's views too.
    """
    checks.note("")
    checks.note("BOX_VIEWS BOUNDED — a caller that already knows which boxes it wants")

    with synced_home():
        capture_server.do_create_box({"box": 1, "sections": [1]})
        capture_server.do_create_box({"box": 2, "sections": [1]})
        capture_server.do_create_box({"box": 3, "sections": [1]})
        for box in (1, 2, 3):
            for _ in range(2):
                capture_server.do_capture(capture_payload(box))

        inventory = Store().read().inventory
        unbounded = resolve.box_views(inventory)
        bounded = resolve.box_views(inventory, boxes={1, 3})

        checks.equal(
            sorted(bounded), [1, 3], "the bounded call answers ONLY for the boxes named"
        )
        checks.equal(
            bounded[1], unbounded[1], "and agrees with the unbounded call on box 1"
        )
        checks.equal(
            bounded[3], unbounded[3], "and agrees with the unbounded call on box 3"
        )
        checks.ok(
            2 not in bounded,
            "a box NOT in `boxes` is absent from the bounded result even though the "
            "unbounded call would include it",
        )

        # --- a corrupt INDEX in one requested box degrades only that box -------------------
        # (`box` itself stays readable, which is what a bounded `select(box=n)` query can
        # still see — a record whose own `box` column is unreadable is a separate, named gap
        # in `box_views`'s own docstring, not what this case exercises.)
        with Store().write() as snapshot:
            snapshot.inventory.cards["3/1"].index = "not-a-number"
        degraded = resolve.box_views(Store().read().inventory, boxes={1, 3, 99})
        checks.ok(
            1 in degraded and 3 not in degraded,
            "box 3's own corrupt index degrades box 3 alone — box 1, also requested, still "
            "answers, which is a genuine deviation from the store-wide branch's "
            "all-or-nothing degrade",
            f"degraded keys were: {sorted(degraded)!r}",
        )
        checks.ok(
            99 not in degraded,
            "a requested box that holds no on-hand card at all is simply absent, never a "
            "refusal",
        )


def check_withholding(checks: Checks) -> None:
    """A withheld SKU writes no row, moves no count, and is still FINDABLE (D86).

    THE OWNER ASKED THE QUESTION THIS SECTION ANSWERS. Shown that a held card would keep
    `state: captured` and carry no `sku`, they said: "Wait i want to be able to find it, why
    can't it be emitted?" It can. `cli/cmd_emit.py` had one `continue` doing two jobs —
    skipping the identity write and the `pushed` bump together — which was correct only while
    "reached a file" and "we know what this is" meant the same thing. A withhold is the first
    thing that splits them.

    So the three facts below are asserted together, because the value of each depends on the
    other two: no import row, no `pushed`, and the card knows what it is.
    """
    checks.note("")
    checks.note("WITHHOLDING — no row, no count, still findable")

    cards = [
        (3, 1, "Dunsparce", "120", "normal"),
        (3, 2, "Articuno", "161", None),
    ]

    with synced_home():
        run_dir, _ = seam_run(checks, cards)
        # THE HOLD IS THE CORPUS'S AND OUTLIVES THE RUN (D86).
        book = corpus.Corpus.read()
        book.sub_threshold = "floor"
        book.answers[ARTICUNO_SKU] = corpus.Answer(
            value={
                "withheld": "bullish",
                "watch_above": "30.00",
                "note": "holding for rotation",
            }
        )
        book.write()

        said = command(checks, "emit", str(run_dir.directory))
        listed = tcgcsv.read_export(run_dir.path(runs.IMPORT_MERGED))
        checks.equal(
            [row[tcgcsv.SKU_COLUMN] for row in listed.rows],
            [DUNSPARCE_SKU],
            "A WITHHELD SKU WRITES NO IMPORT ROW, and the SKU beside it still does — a hold "
            "that emptied the file would be a hold nobody could tell from a broken emit",
        )

        inventory = Store().read().inventory
        held_card = inventory.get("3/2")
        checks.equal(
            (held_card.state, held_card.sku, held_card.condition),
            (master.IDENTIFIED, ARTICUNO_SKU, "Near Mint Holofoil"),
            "AND ITS CARD STILL KNOWS WHAT IT IS. The identity is a fact about the physical "
            "object that the join established; nothing about withholding it makes that fact "
            "less true, and a card carrying no `sku` is invisible to GET /search and every "
            "SKU-keyed surface in the product",
        )
        checks.equal(
            inventory.listings.get(ARTICUNO_SKU),
            None,
            "AND NO COUNT MOVED — not even an empty record. `pushed` means a CSV was written "
            "and none was; `cli/resolve.py` counts `pushed + staged` back as copies out, so a "
            "count moved here would make the next run treat copies it never listed as already "
            "out",
        )
        checks.ok(
            "withheld" in said and ARTICUNO_SKU in said,
            "and `emit` NAMES the hold as it commits the file — the moment a person can "
            "still change their mind is the moment it is worth saying, which is why this is "
            "a warning rather than a refusal",
        )

        # --- the watch, on the next join -------------------------------------------------
        said = command(
            checks, "join", str(run_dir.directory), "--export", str(run_dir.path("export.csv"))
        )
        checks.ok(
            "WATCH" not in said,
            "a watch set ABOVE the market says nothing — an alert that fires on every join "
            "is an alert nobody reads",
        )

        book = corpus.Corpus.read()
        book.answers[ARTICUNO_SKU].value["watch_above"] = "1.00"
        book.write()
        said = command(
            checks, "join", str(run_dir.directory), "--export", str(run_dir.path("export.csv"))
        )
        checks.ok(
            "WATCH" in said and "Articuno" in said and "$1.00" in said,
            "and one the market has passed is reported BY NAME on the run — `join` is free, "
            "re-runnable and pointed at a refreshed export, which is the only moment a price "
            "has moved and the only moment a watch has anything to say",
        )

        checks.equal(
            corpus.Corpus.read().answers[ARTICUNO_SKU].value,
            {"withheld": "bullish", "watch_above": "1.00", "note": "holding for rotation"},
            "and the hold ROUND-TRIPS through the re-join unchanged — reason, watch and note. "
            "`join` rewrites this file on every run, so a hold that lost its note would lose "
            "it on the first free command the operator pressed",
        )

        # --- a re-emit that HAS something new to say (D54) --------------------------------
        #
        # THE CASE THAT STOPS THE FIX BEING "EMIT ONCE, EVER". The block above proves a
        # no-op re-emit leaves the file alone; on its own, that assertion is satisfied just
        # as well by an emitter that refuses every second press. Lifting a hold is the
        # ordinary reason to emit again, and what must then be written is the DELTA — the
        # copies not already sent — because TCGplayer's Import to Staged ADDS quantity, so a
        # file repeating already-imported rows double-stages them. That is Gate B's recorded
        # 37-copy defect, and it is why a re-emit may not simply rewrite the whole file.
        book = corpus.Corpus.read()
        del book.answers[ARTICUNO_SKU]
        book.write()
        command(
            checks, "join", str(run_dir.directory), "--export", str(run_dir.path("export.csv"))
        )
        freed = command(checks, "emit", str(run_dir.directory))

        delta = tcgcsv.read_export(run_dir.path(runs.IMPORT_MERGED))
        checks.equal(
            [row[tcgcsv.SKU_COLUMN] for row in delta.rows],
            [ARTICUNO_SKU],
            "A RE-EMIT WRITES WHAT HAS NOT BEEN SENT, AND ONLY THAT. Dunsparce went in the "
            "first emit and its copies are at `pushed`; re-writing its row would import "
            "three copies a second time",
        )
        checks.equal(
            sorted(runs.open_run(run_dir.directory).emitted_skus),
            sorted([DUNSPARCE_SKU, ARTICUNO_SKU]),
            "AND THE RECORD IS THE UNION ACROSS BOTH EMITS, not the last delta. `reconcile` "
            "reports in BOTH directions against this list, so a record holding only the "
            "second emit would put Dunsparce in `rows_without_cards` — reconcile accusing "
            "something else of writing a row it wrote itself",
        )
        checks.equal(
            runs.open_run(run_dir.directory).emitted["emits"],
            2,
            "and the record counts the emits that wrote a row, so a later reader can tell a "
            "run that was emitted once from one that was worked over several sittings",
        )
        checks.ok(
            "next: import" in freed,
            "and THIS re-emit does tell the operator to import, because this one wrote "
            "something — the no-op branch is the one that stays quiet",
            freed,
        )


_REFUSED = urllib.error.URLError(ConnectionRefusedError(errno.ECONNREFUSED, "simulated: connection refused"))


def check_tcg_import_post_retries_only_what_was_never_sent(checks: Checks) -> None:
    """D319 (one retry home), owner ruling: a TCGplayer WRITE retries only if it was never sent.

    `tcg_import._post` changes the operator's listings, so a second request after one that may have
    reached TCGplayer could list the same cards twice. A connect failure before send (urllib raises
    `URLError`, no response) is the one thing it retries. A 5xx, a 429, a timeout and a dropped
    connection are each ONE request. The refusal is as before: a status the portal answered is
    `tcg_write_refused` carrying that status, and `send_routes` tells a turned-away 4xx from a 5xx
    that may have done the work by it; a drop is `tcg_unreachable`.

    The wire is scripted below `urlopen`, and the portal URL is a `.test` name: nothing is sent."""
    checks.note("")
    checks.note("TCG IMPORT WRITE — only a connect failure before send is retried (scripted wire)")
    os.environ[tcg_export.COOKIE_ENV] = "session=fixture"
    os.environ[tcg_export.URL_ENV] = "https://portal.example.test/admin/pricing/downloadexportcsv"
    accepted = (200, b'{"ok": true}', {"Content-Type": "application/json"})

    def post(steps):
        with scripted_wire(*steps) as wire:
            got, caught = attempt(lambda: tcg_import._post("/admin/pricing/stagedupload", {"a": "b"}))
        return got, caught, wire

    got, caught, wire = post([_REFUSED, accepted])
    sent = [(r["method"], r["data"]) for r in wire.requests]
    checks.ok(
        got == {"ok": True} and len(sent) == 2 and sent[0] == sent[1] and sent[0][0] == "POST",
        "a connect failure before send is retried: the second request carries the same body and is answered",
        f"got {got!r} {caught!r}, sent {[(m, bool(d)) for m, d in sent]}",
    )
    for status in (503, 429, 502, 504, 500):
        got, caught, wire = post([status, accepted])
        checks.ok(
            isinstance(caught, tcg_export.FetchRefusal) and caught.code == "tcg_write_refused"
            and caught.status == status and len(wire.requests) == 1 and not wire.pauses,
            f"HTTP {status} is ONE request, no pause, and `tcg_write_refused` carrying {status}",
            f"got {got!r} {caught!r} status {getattr(caught, 'status', None)}, "
            f"{len(wire.requests)} requests, pauses {wire.pauses}",
        )
    for drop in (
        TimeoutError("simulated: no answer after send"),
        http.client.RemoteDisconnected("simulated: closed without a response"),
        ConnectionResetError(errno.ECONNRESET, "simulated: reset by peer"),
    ):
        got, caught, wire = post([drop, accepted])
        checks.ok(
            isinstance(caught, tcg_export.FetchRefusal) and caught.code == "tcg_unreachable"
            and len(wire.requests) == 1 and not wire.pauses,
            f"{type(drop).__name__} after send is ONE request, no pause, and `tcg_unreachable`",
            f"got {got!r} {caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}",
        )


@contextmanager
def _writes_held():
    """A list that is non-empty exactly while this process holds a store write."""
    held: list = []
    real = Store.write

    @contextmanager
    def tracked(self, *args, **kwargs):
        with real(self, *args, **kwargs) as writable:
            held.append(1)
            try:
                yield writable
            finally:
                held.pop()

    with mock.patch.object(Store, "write", tracked):
        yield held


def _two_names_sent(checks: Checks, portal) -> str:
    """Three Articuno and two Dunsparce sent, none live yet, and the wait over. Returns the stamp."""
    book = corpus.Corpus.read()
    book.sub_threshold = "floor"
    book.write()
    cards = _articuno_cards(range(1, 4)) + [(3, i, "Dunsparce", "120", "normal") for i in (4, 5)]
    return _press_and_age(checks, portal, cards, {ARTICUNO_SKU: 0, DUNSPARCE_SKU: 0})


def _sends_read_cost(checks: Checks, names: int) -> Tuple[int, int, int]:
    """(order lines looked up, last-sync reads, copies offered back) by ONE `do_sends` over
    three open orders, with `names` card names sent and none live."""
    with send_portal() as portal, synced_home():
        for number in ("O-1", "O-2"):
            _open_order(DUNSPARCE_REVERSE_SKU, 1, number)
        _open_order(ARTICUNO_SKU, 1, "O-3")
        if names == 2:
            stamp = _two_names_sent(checks, portal)
        else:
            stamp = _press_and_age(checks, portal, _articuno_cards(range(1, 4)), {ARTICUNO_SKU: 0})
        send_routes.do_live_check({})
        lines: list = []
        syncs: list = []
        real_line, real_sync = order_store.OrderRecord.line_for, order_store.Ledger.last_sync

        def line_for(self, sku):
            lines.append(1)
            return real_line(self, sku)

        def last_sync(self):
            syncs.append(1)
            return real_sync(self)

        with mock.patch.object(order_store.OrderRecord, "line_for", line_for), \
                mock.patch.object(order_store.Ledger, "last_sync", last_sync):
            answer = send_routes.do_sends()
        offered = next(row for row in answer["sends"] if row["stamp"] == stamp)["takeable"]
        return len(lines), len(syncs), offered


def _live_export_with(cell: Optional[str]) -> bytes:
    """A live export whose one Articuno row says `cell` for `Total Quantity`, or that has no such
    column at all when `cell` is None."""
    column = tcgcsv.LIVE_QUANTITY_COLUMN
    source = tcgcsv.read_export(FIXTURE_EXPORT)
    row = dict(source.by_sku()[ARTICUNO_SKU])
    header = [name for name in source.header if cell is not None or name != column]
    if cell is None:
        row.pop(column, None)
    else:
        row[column] = cell
    return tcgcsv.write_csv(Path(tempfile.mkdtemp()) / "live.csv", header, [row])


def check_markdown_short_line(checks: Checks) -> None:
    """A price file with one short line is refused in words that name the line and say that nothing was read."""
    checks.note("")
    checks.note("PRICE FILE WITH A SHORT LINE - the refusal names the line")

    def said(content):
        """What `POST /pipeline/markdowns` answers for this upload, as a refusal or as the command's output."""
        try:
            answer = pipeline_routes.do_markdown_list({"export": {"name": "live.csv", "content": content}, "basis": "asking"})
        except pipeline_routes.PipelineRefusal as refusal:
            return False, str(refusal)
        return answer["ok"], answer["console"]

    with isolated_home():
        whole = _live_export_bytes({DUNSPARCE_SKU: 1}).decode("utf-8")
        ok, words = said(whole)
        checks.ok(ok, "the control: the whole file is read", words)

        ok, words = said(whole + '"1"\r\n')
        checks.ok(not ok, "a file with a short line is refused", words)
        checks.ok("Line 3" in words, "the refusal names the short line", words)
        checks.ok("nothing was read" in words.lower(), "the refusal says that nothing was read", words)
        checks.ok("Traceback" not in words, "the refusal is no traceback", words)


CHECKS = (
    check_markdown,
    check_markdown_short_line,
    check_markdown_floor,
    check_markdown_lens,
    check_markdown_push,
    check_send_guard,
    check_live_refresh_expired_sign_in,
    check_live_read_no_saved_sign_in,
    check_send_hold_takes_off,
    check_bought_copies_not_offered,
    check_bought_money_points,
    check_bought_rows_and_capture,
    check_bought_shelf_model,
    check_send_review_r3,
    check_send_review_r5,
    check_send_review_r6,
    check_live_markdown_guards,
    check_schema_eleven_then_twelve,
    check_run_match,
    check_publish_lag,
    check_withholding,
    check_pricing_route,
    check_corpus_revision,
    check_pricing_clear,
    check_pricing_labels,
    check_box_views_bounded,
    check_tcg_import_post_retries_only_what_was_never_sent,
)


if __name__ == "__main__":
    # `PYTHONPATH=<repo root> python3 harness/tests/t7/send_markdown.py [check ...]`: this group's checks,
    # or only the named ones, under the one runner's rules (`hermetic`, refused network). The exit code is
    # the verdict. A name this group does not hold is refused, never silently skipped.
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
