"""T7 group: CLI seams, code ledger, identify, review, catalog, realignment, rescue, join.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import base64
import dataclasses
import http.server
import inspect
import io
import json
import hashlib
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

from contextlib import contextmanager, suppress
from decimal import Decimal
from http import HTTPStatus
from unittest import mock
from pathlib import Path
from types import SimpleNamespace
from typing import Optional
from harness.tests import Checks
from cli import __main__ as cli_entry
from cli import cmd_reconcile, resolve, runs
from identify import batch, prompt, sidecar
from pipeline import corpus, games, join, livecheck, routing, setnames, tcgcsv, variant
# `pipeline.skus`, aliased — this module's own `skus` name would collide with
# `store.skus`'s `Skus`/`SkuRow` classes imported right below, and both are used by
# `_seed_sku_table` (identity-follows-sku.md §4.2's review round: a review answer now
# refuses a SKU the `skus` table does not already hold, so fixtures that answer a
# hand-built candidate seed the table first, through the real fold).
from pipeline import skus as sku_pipeline
from pipeline.identity_binding import claims_disagree
from store.skus import SkuRow
from server import capture_server, pipeline_routes, ports, send_routes
from store import cache as cache_mod
from store import db, files, master, photos, queues, submissions
from store import orders as order_store
from store import rows as store_rows
from store.session import Store
from harness.tests.home import central_clock
from harness.tests.t7.common import (
    ARTICUNO_SKU,
    CANDIDATES,
    DUNSPARCE_REVERSE_SKU,
    DUNSPARCE_SKU,
    FIXTURE_EXPORT,
    card_photo,
    JPEG,
    NEVER_BOUND_IDENTITY_SNAPSHOT,
    REPO_ROOT,
    QuietHandler,
    RIFTBOUND_EXPORT,
    _as_http,
    _STRATEGY_BY_GAME,
    _bind,
    _live_export_bytes,
    _refusal_data,
    _refusal_text,
    _seed_sku_table,
    _spawn_server,
    answers,
    append_history,
    back_of,
    capture_payload,
    command,
    corrupt_history,
    entry,
    error_code,
    events_for,
    fake_cid,
    identifications_for,
    isolated_home,
    last_event,
    photo_of,
    quiet,
    refusal,
    request,
    sdk_http,
    seam_run,
    store_tables,
    write_export, cid_at,
)


def _assert_identity_round_trip(checks: Checks, before: dict, after: dict, label: str) -> None:
    """identity-follows-sku.md §8, lane 3a review round: D28's "undo must be exact" — a
    forward write then its own undo must leave the card byte-identical to `before`, except
    `bound_at`, which `Inventory.restore_identity` re-stamps rather than restores verbatim
    (its own docstring, `Inventory.unbind_sku`'s established precedent: "a restore is
    itself an act happening now").
    """
    fields = [f for f in master.Inventory.IDENTITY_SNAPSHOT_FIELDS if f != "bound_at"]
    checks.equal(
        {f: after.get(f) for f in fields},
        {f: before.get(f) for f in fields},
        f"{label}: every identity and bookkeeping field except bound_at is restored "
        f"EXACTLY (D28: undo must be exact) — bound_by/identity_source/read_disputes "
        f"included, not only sku/condition/name/number/printed_total/set_name/rarity",
    )


def _one_open_one_closed(box: int, index: int, open_name: str, closed_name: str) -> None:
    """One card with an open question in `open_name` and an already closed one in `closed_name`.
    The open entry goes first: `Queue.upsert` refuses once either queue holds a closed one. The closed one is
    written directly, since no writer asks a second question in the other queue."""
    with Store().write() as snapshot:
        snapshot.queue(open_name).upsert(entry(box, index))
        snapshot.queue(closed_name).entries[f"{box}/{index}"] = entry(box, index, cleared_by_human=True)


def _questions_closed(key: str, names: tuple) -> tuple:
    store = Store().read()
    return tuple(store.queue(name).entries[key].cleared_by_human for name in names)


def _queues_closed_on(key: str, name: str):
    """The queues the newest `name` history line at `key` says it closed, or None."""
    lines = [event for event in events_for(key) if event.get("event") == name]
    return lines[-1].get("queues_closed") if lines else None


def check_cli_seams(checks: Checks) -> None:
    """The wiring that feeds rules T3-T5 already check.

    `pipeline/` owns the decisions and is tested. What lives in `cli/` is which column a
    value is pulled from and how a record becomes an argument — and a wrong-but-valid input
    passes every existing test while changing every answer.
    """
    checks.note("")
    checks.note("COMMAND SEAMS — cli/resolve.py")

    # THE ONE WORTH THE WHOLE SECTION. routing.cheapest is checked by T4; what is checked
    # here is that the value handed to it comes from TCG Market Price. Reading Marketplace
    # or Low instead parses cleanly, passes T4, and routes every card in every run on a
    # number that is not the card's market price.
    rows = [
        {
            tcgcsv.MARKET_PRICE_COLUMN: "2.00",
            tcgcsv.LOW_PRICE_COLUMN: "0.01",
            tcgcsv.PRICE_COLUMN: "9.99",
        },
        {
            tcgcsv.MARKET_PRICE_COLUMN: "0.75",
            tcgcsv.LOW_PRICE_COLUMN: "0.02",
            tcgcsv.PRICE_COLUMN: "8.88",
        },
    ]
    checks.equal(
        resolve.cheapest_of(rows),
        Decimal("0.75"),
        "cheapest_of reads TCG Market Price — not Marketplace, not Low (D9)",
    )
    checks.ok(
        f"http://localhost:{ports.capture_port()}" in capture_server.DEFAULT_ALLOWED_ORIGINS,
        "AND THE CAPTURE PORT IS IN IT, which D138 made necessary and this list did not "
        "follow. The app is served from THIS process now, so the product's own page is "
        "same-origin with the server it writes to — and a browser sends `Origin` on a "
        "same-origin write. Naming only the dev port refused the owner's first real write "
        "from the built app: a box delete, 403 `origin_not_allowed`, 2026-09-11. Reads are "
        "ungated, so every screen drew correctly and only writing was broken, which is D43's "
        "own failure shape arriving at this control for the third time",
    )
    checks.ok(
        f"http://localhost:{ports.dev_port()}" in capture_server.DEFAULT_ALLOWED_ORIGINS,
        "and the DEV port stays beside it — `make dev` runs there against this server "
        "(D138), so dropping it would refuse every write from the development app while "
        "looking like a tidy-up",
    )

    blank = [{tcgcsv.MARKET_PRICE_COLUMN: "", tcgcsv.LOW_PRICE_COLUMN: "1.00"}]
    checks.ok(
        resolve.cheapest_of(blank) is None,
        "a blank market cell yields no price rather than zero (D9 no_market_data)",
    )

    # The candidate rows the review screen shows beside the photo (D4). Every key here is
    # read by a screen that does not exist yet, so the columns are the contract.
    candidate = resolve._candidate_rows(
        [
            {
                tcgcsv.SKU_COLUMN: "8608859",
                tcgcsv.NAME_COLUMN: "Articuno",
                tcgcsv.SET_COLUMN: "SV09",
                tcgcsv.NUMBER_COLUMN: "161/159",
                tcgcsv.CONDITION_COLUMN: "Near Mint Holofoil",
                tcgcsv.MARKET_PRICE_COLUMN: "4.20",
            }
        ]
    )
    checks.equal(
        sorted(candidate[0]),
        ["condition", "market", "name", "number", "set", "sku"],
        "a candidate row carries exactly the six fields the review screen reads",
    )
    checks.equal(candidate[0]["sku"], "8608859", "and the sku comes from TCGplayer Id")
    checks.equal(
        candidate[0]["market"], "4.20", "and market comes from TCG Market Price"
    )

    # `cli/resolve.py:load` whitelists the detected finish before handing it to the ladder.
    # If that whitelist and the enum drift, a valid finish is dropped on the floor and D3
    # rung 3 never fires — the cross-check that catches a mis-sorted card.
    #
    # THE CHECK HAS CHANGED SHAPE TWICE, BECAUSE THE DEFECT DID. It first looked for each
    # finish as a LITERAL in the source, which was right while `resolve.py` held its own copy
    # of the tuple. That copy went and the check became `finish in variant.FINISHES`.
    #
    # THEN THE ENUM STOPPED HAVING ONE HOME AND STARTED HAVING ONE PER GAME (2026-08-23), and
    # `variant.FINISHES` — Pokemon's three — became the WRONG thing for this seam to consult:
    # the model's `foil` on a Riftbound card fell out of a whitelist belonging to another
    # game and landed as `None`, losing rung 3's cross-check for every non-Pokemon card. The
    # silent drop this case exists to prevent, committed by the expression this case was
    # asserting. So the named single source is now `variant.vocabulary`, which reads the
    # game's own entry out of `pipeline/games.py`.
    #
    # What is asserted is unchanged in substance: the enum is NAMED rather than copied, and
    # no finish is spelled out beside it. T4 asserts the behaviour end to end against a
    # finish added to the registry at runtime, which is the half a source scan can never
    # reach.
    source = (REPO_ROOT / "cli" / "resolve.py").read_text("utf-8")
    checks.ok(
        "variant.vocabulary(game)" in source,
        "resolve.py tests the detected finish against THIS GAME's vocabulary, read from the "
        "registry, not against a second copy of the enum that nothing keeps in step",
        f"pokemon finishes are {variant.FINISHES}",
    )
    checks.ok(
        "finish in variant.FINISHES" not in source,
        "and the defective EXPRESSION is gone — it consulted Pokemon's enum for every game, "
        "which is the bug that lost rung 3 for Riftbound and One Piece. The token itself is "
        "allowed to survive in prose: the comment at that seam names the old test to explain "
        "what went wrong, and a check that forbade the words would forbid the explanation",
    )
    hardcoded = sorted(f for f in variant.FINISHES if f'"{f}"' in source or f"'{f}'" in source)
    checks.equal(
        hardcoded,
        [],
        "and no finish is spelled out in it at all — a literal is how the two drifted apart "
        "the first time",
    )

    # Which export a run joins against. The manifest remembers it so later commands do not
    # need it again; with neither flag nor memory the command refuses and says what to pass.
    with tempfile.TemporaryDirectory() as tmp:
        recorded = runs.Run(
            directory=Path(tmp), manifest={"export": {"path": f"{tmp}/sv09.csv"}}
        )
        checks.equal(
            resolve.export_for(recorded, None),
            Path(f"{tmp}/sv09.csv"),
            "export_for falls back to the export the manifest recorded",
        )
        checks.equal(
            resolve.export_for(recorded, f"{tmp}/other.csv"),
            Path(f"{tmp}/other.csv"),
            "and an explicit --export overrides it",
        )
        caught = checks.raises(
            runs.RunError,
            lambda: resolve.export_for(runs.Run(directory=Path(tmp), manifest={}), None),
            "a run with no export recorded and no flag REFUSES rather than guessing",
        )
        if caught is not None:
            checks.ok(
                "--export" in str(caught),
                "and the refusal names the flag to pass",
                f"message was: {caught}",
            )

# ------------------------------------------------------------------- the code ledger (C8)


def check_code_ledger(checks: Checks) -> None:
    """C8's dispute flow: the transcribed code beside the photograph it was read from.

    A LEDGER OF UNREDEEMED CODES IS A FILE OF BEARER INSTRUMENTS, and every string below is
    an INVENTED code shape in a scratch store — nothing here touches a real card, a real
    ledger, or a tracked file. Three seams, each asserted where it lives:
    `store/files.py:upsert_jsonl`, which keeps "one line per code card" literally true
    across re-identifications; `cli/cmd_identify.py:_code_ledger_lines`, which decides what
    earns a line and what is skipped BY NAME; and the record seam in `run`, which writes
    the PARSER's fields onto the card rather than the raw payload's keys — for a code card
    that is C8's whole mechanism, because the code lands in `number`, `number` is a column
    `GET /search` matches, and the dispute lookup is therefore the existing search.

    THE TRANSPORT IS A FAKE AND IT IS THE ONLY FAKE. `identify` is the one command that
    costs money, so `batch.run_batch` is swapped for a stub that answers each request under
    its own strategy — everything on either side of that seam is the real code: the sidecar
    scan, the cache, the record write, the ledger upsert. Nothing here submits anything.
    """
    checks.note("")
    checks.note("CODE LEDGER — store/files.py, cli/cmd_identify.py, GET /search")

    from cli import __main__ as cli_entry
    from cli import cmd_identify

    # 3-4-3-3, with a `?` for a character the model could not read and a lowercase letter
    # that `normalize_number` would have folded — the two properties the parser must keep.
    code = "GXR-7Q?d-K3M-9TT"

    # ------------------------------------------------------ upsert_jsonl, the index shape
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "codes.jsonl"
        first = [
            {"box": 9, "index": 1, "code": "AAA-1111-AAA-111"},
            {"box": 9, "index": 2, "code": "BBB-2222-BBB-222"},
            {"box": 10, "index": 1, "code": "CCC-3333-CCC-333"},
        ]
        files.upsert_jsonl(path, first, ("box", "index"))
        checks.equal(
            files.read_jsonl(path),
            first,
            "upsert_jsonl writes new keys in the order given",
        )
        corrected = {"box": 9, "index": 2, "code": "BBB-2222-BBB-999", "run": "second"}
        appended = {"box": 11, "index": 1, "code": "DDD-4444-DDD-444"}
        files.upsert_jsonl(path, [corrected, appended], ("box", "index"))
        checks.equal(
            files.read_jsonl(path),
            [first[0], corrected, first[2], appended],
            "a re-identified card REPLACES its own line IN PLACE — order kept, new keys "
            "appended — so `one line per code card` stays literally true and a lookup "
            "needs no last-line-wins rule",
        )
        checks.equal(
            len(path.read_text("utf-8").splitlines()),
            4,
            "four keys, four lines: the file is an INDEX, not a log",
        )
        before = path.read_bytes()
        files.upsert_jsonl(path, [corrected], ("box", "index"))
        checks.equal(
            path.read_bytes(), before, "and re-upserting the same line is idempotent"
        )

    # ------------------------------------------- _code_ledger_lines: what earns a line
    def code_item(photo: str, box, index, raw, *, parsed: bool) -> cmd_identify.Item:
        capture = sidecar.Capture(
            photo=Path(photo), box=box, index=index, set_hint="JTG", game="pokemon_code"
        )
        item = cmd_identify.Item(capture=capture, identification=raw)
        cmd_identify._attach_registry(item)
        if parsed and raw is not None:
            item.parsed = prompt.parse(dict(raw), item.strategy)
        return item

    fresh = code_item(
        "/caps/5-001.jpg",
        5,
        1,
        {"code": code, "name": "Journey Together", "confidence": "high"},
        parsed=True,
    )
    # `parsed` stays None on a cache hit — the payload was parsed on the run that paid for
    # it — so the cached card is the branch that re-parses under the card's own strategy.
    cached = code_item(
        "/caps/5-002.jpg",
        5,
        2,
        {"code": "MMM-5555-MMM-555", "name": "Surging Sparks", "confidence": "medium"},
        parsed=False,
    )
    broken = code_item(
        "/caps/5-003.jpg", 5, 3, {"code": "NNN-6666-NNN-666"}, parsed=False
    )
    blank = code_item(
        "/caps/5-004.jpg",
        5,
        4,
        {"code": "", "name": "Journey Together", "confidence": "low"},
        parsed=True,
    )
    homeless = code_item(
        "/caps/loose.jpg",
        None,
        None,
        {"code": "PPP-7777-PPP-777", "name": "", "confidence": "high"},
        parsed=True,
    )
    pokemon_item = cmd_identify.Item(
        capture=sidecar.Capture(photo=Path("/caps/5-006.jpg"), box=5, index=6),
        identification={"name": "Eiscue", "number": "044", "printed_total": "167"},
    )
    cmd_identify._attach_registry(pokemon_item)

    stamps = {"5/1": "2026-08-23T10:00:00.000Z", "5/2": "2026-08-23T10:00:01.000Z"}
    lines, skipped = cmd_identify._code_ledger_lines(
        [fresh, cached, broken, blank, homeless, pokemon_item],
        "run-t7",
        lambda key: stamps.get(key),
    )
    checks.equal(
        [(line["box"], line["index"], line["code"]) for line in lines],
        [(5, 1, code), (5, 2, "MMM-5555-MMM-555")],
        "a line per code the run holds: the fresh read AND the cached one — a cached "
        "card's answer was already paid for, and re-upserting its line is what heals a "
        "ledger file that was lost, since inventory/ is never in git and nothing else "
        "would re-create it",
    )
    if lines:
        checks.equal(
            lines[0],
            {
                "box": 5,
                "index": 1,
                "code": code,
                "name": "Journey Together",
                "photo": "/caps/5-001.jpg",
                "set_hint": "JTG",
                "captured_at": "2026-08-23T10:00:00.000Z",
                "confidence": "high",
                "run": "run-t7",
            },
            "and the line is the dispute flow's whole index entry — code text beside the "
            "position its photograph is keyed by, the `?` the model wrote for a doubtful "
            "character SURVIVING to the ledger, where it says exactly which character the "
            "owner's re-read should doubt",
        )
    checks.equal(len(skipped), 3, "three cards earn no line, each skipped BY NAME")
    for needle, why in (
        (
            "loose.jpg: no position",
            "a positionless card has no key to file a line under — and it is not "
            "silently dropped: it is already loudly queued as no_position, the stronger "
            "guarantee",
        ),
        (
            "5/4: the model read no code",
            "an empty transcription has nothing to look a dispute up by",
        ),
        (
            "5/3: cached answer does not parse",
            "a cached payload the profile's schema has moved under is named, never "
            "guessed at — re-identifying it is the remedy",
        ),
    ):
        checks.ok(any(needle in line for line in skipped), why, f"skipped: {skipped!r}")
    checks.ok(
        all("5/6" not in line for line in skipped),
        "and the Pokemon card is in NEITHER list — the ledger is pokemon_code's alone",
        f"skipped: {skipped!r}",
    )

    # --------------------------- the record seam and both ledger files, through `run`
    with isolated_home() as home:
        caps = Path(home) / "code-caps"
        caps.mkdir()
        # A DIFFERENT COLOUR EACH, because a card is named by the sha256 of its photograph
        # (D172) and `cards_cid` holds that name UNIQUE. Both were the same flat red, which
        # is two records carrying one name the moment `identify` writes them. A BRIGHT BAND across
        # the top, because a flat dark frame is an empty slot (its 99th-percentile luminance sits
        # under EMPTY_SLOT_P99 and `identify` never sends it): the band clears the cut and leaves
        # each colour, and so each name, as it was.
        for name, red in (("6-001.jpg", 200), ("6-002.jpg", 120)):
            card_photo((red, 40, 40)).save(caps / name, "JPEG")
        (caps / "6-001.json").write_text(
            json.dumps(
                {"box": 6, "position": 1, "game": "pokemon_code", "set_hint": "JTG"}
            ),
            "utf-8",
        )
        (caps / "6-002.json").write_text(
            json.dumps({"box": 6, "position": 2, "game": "misc"}), "utf-8"
        )

        payload_by_strategy = {
            "pokemon_code_v1": {
                "code": code,
                "name": "Journey Together",
                "confidence": "high",
            },
            "misc_card_v1": {
                "name": "Dark Magician",
                "printed_id": "sdy-006",
                "detected_game": "yugioh",
                "language": "English",
                "confidence": "high",
            },
        }
        transported: list = []

        def fake_run_batch(requests, log=None, on_submit=None):
            outcomes = {}
            for request in requests:
                transported.append(request.custom_id)
                raw = dict(payload_by_strategy[request.strategy])
                outcomes[request.custom_id] = batch.Outcome(
                    request.custom_id,
                    batch.SUCCEEDED,
                    identification=prompt.parse(raw, request.strategy),
                )
            return batch.BatchRun(outcomes=outcomes)

        real_run_batch = cmd_identify.batch.run_batch
        cmd_identify.batch.run_batch = fake_run_batch
        try:
            with quiet():
                exit_code = cmd_identify.run(
                    cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                    lambda *a: None,
                )
            checks.equal(exit_code, 0, "`banchi identify` exits 0 over the stub transport")
            checks.equal(
                len(transported), 2, "which was asked for exactly the two photographs"
            )

            recorded = Store().read().inventory
            checks.equal(
                recorded.get("6/1").number,
                code,
                "THE RECORD SEAM WRITES THE PARSER'S FIELDS: a pokemon_code payload has "
                "no `number` key at all, and the transcribed `code` lands in Card.number "
                "with its `?` and its case exactly as transcribed — never "
                "normalize_number-folded, because there is no catalog key here and "
                "`exactly as printed` is the whole instruction the field was authored "
                "under",
            )
            checks.equal(
                recorded.get("6/1").printed_total,
                "",
                "and printed_total stays empty: no join key CAN be built from a "
                "redemption code, so has_number stays honestly False",
            )
            checks.equal(
                recorded.get("6/2").number,
                "sdy-006",
                "a misc payload lands its `printed_id` through the same seam, case kept "
                "— reading .get('number') off the raw payload instead would write a "
                "record only Pokemon's profile could ever fill",
            )

            standing = files.read_jsonl(files.codes_ledger_path())
            checks.equal(
                [(line["box"], line["index"], line["code"]) for line in standing],
                [(6, 1, code)],
                "the standing index holds ONE line — the code card's; the misc card is "
                "not the ledger's business",
            )
            run_dirs = [d for d in sorted(files.runs_dir().iterdir()) if d.is_dir()]
            run_copy = (
                files.read_jsonl(run_dirs[0] / files.CODES_LEDGER_NAME) if run_dirs else []
            )
            checks.equal(
                [(line["box"], line["index"], line["code"]) for line in run_copy],
                [(6, 1, code)],
                "and the run directory carries its own deletable copy — runs/ is "
                "derived, inventory/ is the master",
            )

            # The heal: C8's argument for including a cached card, run for real.
            files.codes_ledger_path().unlink()
            sent_before = len(transported)
            with quiet():
                exit_code = cmd_identify.run(
                    cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                    lambda *a: None,
                )
            checks.equal(exit_code, 0, "a second identify over the same directory exits 0")
            checks.equal(
                len(transported),
                sent_before,
                "and pays for NOTHING — every answer is a cache hit, so the transport is "
                "never called again",
            )
            healed = files.read_jsonl(files.codes_ledger_path())
            checks.equal(
                [(line["box"], line["index"], line["code"]) for line in healed],
                [(6, 1, code)],
                "yet the DELETED standing index is re-created whole from the cached "
                "answer, parsed again under the card's own strategy — the heal is why a "
                "cached code card is included at all",
            )
        finally:
            cmd_identify.batch.run_batch = real_run_batch

    # ------------------------------------------- the dispute lookup is GET /search
    with isolated_home():
        capture_server.do_capture(
            capture_payload(7, game="pokemon_code", set_hint="JTG")
        )
        capture_server.do_capture(capture_payload(7))
        with Store().write() as snapshot:
            pooled = snapshot.inventory.cards["7/1"]
            pooled.name = "Journey Together"
            pooled.number = code
            pooled.sku = "424242"
            # The recorded field nulled while the FILE stays on disk — the shape a record
            # written by `emit` rather than a capture has, and the case that tells the
            # stat apart from `bool(card.photo)`. With both set, a field-reading mutant
            # answers True for the wrong reason and the assertion below proves nothing.
            pooled.photo = None
            decoy = snapshot.inventory.cards["7/2"]
            decoy.sku = "555"
            decoy.name = "Eiscue"
            decoy.note = f"traded beside {code}"

        found = capture_server.do_search(code)["groups"]
        checks.equal(
            [group["sku"] for group in found],
            ["424242", "555"],
            "the exact code string RANKS ITS CARD FIRST — C8's lookup is the existing "
            "search with zero new UI, and exact-on-number outranks the substring match a "
            "chatty note also earns",
        )
        if len(found) == 2:
            group = found[0]
            checks.equal(
                group["number"],
                code,
                "the group answers the code as its number, `?` and case intact",
            )
            copy = group["copies"][0] if group["copies"] else {}
            checks.equal(copy.get("key"), "7/1", "with the code card as its one copy")
            checks.ok(
                copy.get("has_photo") is True,
                "which answers has_photo — the STAT, against a record whose photo field "
                "is null while the file is on disk, so the screen requests GET /photo "
                "and the owner is two taps from the re-read C8 exists for",
            )
            place = copy.get("place") or {}
            checks.ok(
                place.get("located") is False
                and place.get("label") is None
                and place.get("neighbors") is None
                and place.get("section_gaps") is None,
                "and a POOLED place — D24's ruling: a code card is a count, not a slot, "
                "so no label, no neighbors, no gaps, and null rather than zero for the "
                "gap count because `no section at all` is a different fact from `a "
                "countable section with no holes`",
                f"place: {place!r}",
            )
            checks.equal(
                place.get("game"),
                "pokemon_code",
                "stamped with its game, so the screen knows why there is no label",
            )

ONE_PIECE_EXPORT = (
    REPO_ROOT / "fixtures" / "onepiece_export_untouched.csv"
)

# --------------------------------------------------------------- the review catalog lookup


def check_review_catalog(checks: Checks) -> None:
    """GET /review/<box>/<index>/catalog and D77's answer path — the card with no rows.

    ITS OWN ISOLATED HOME, this file's standing lesson: it answers a card, which clears queue
    entries and writes history lines the blocks around it count over stores they build by hand.

    THE DEAD END THIS CLOSES. A queue entry with no candidates could not be answered at all —
    `do_review_answer` refuses it as `no_candidates` — so the only moves were skip, which
    writes nothing and asks again next session, and D37's stand-down, which closes the question
    rather than answering it. The row was usually in the export the whole time: box 1's
    `Master Yi, Wuju Master` was read as `Wuju Master`, dropping the champion, so no exact
    match could find it and the photograph was perfectly good.

    THE GUARD IS NARROWED, NOT REMOVED, AND THAT IS WHAT MOST OF THIS BLOCK ASSERTS. A bare
    SKU still refuses. The SKU is re-read out of THIS CARD'S OWN export inside the write
    lock, so an unknown one refuses and a condition the client invented is discarded rather
    than believed.

    D77 WIDENED WHICH ENTRIES THE FLAG REACHES, AND THIS BLOCK ASSERTS BOTH HALVES. It used
    to reach only an entry with NO candidates, on D77's reasoning that a card the pipeline
    found rows for already has its answer on screen. Box 3 card 66 was the counter-example
    and it was the only open entry in the owner's store: `Nasus, Ascended`, its number
    misread as `8/298` — a real key in that export, belonging to `Get Excited!` — so the
    entry carried two confident rows for a different card while the card's own row sat in
    the same file. What is asserted now is the pair that actually matters: an entry WITH
    rows accepts a catalog answer, and an entry WITH rows still refuses an UNFLAGGED SKU it
    was never offered.
    """
    checks.note("")
    checks.note("REVIEW CATALOG — GET /review/<box>/<index>/catalog, and D77's answer")
    _search_uses_the_newest_export(checks)

    with isolated_home() as home:
        # A run holding the riftbound export, exactly as an app-driven join leaves it: the
        # bytes INSIDE the run, and the manifest naming that copy.
        run_dir = home / "runs" / "2026-08-29-box1-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-08-29T22:37:47+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )

        for _ in range(3):
            capture_server.do_capture(capture_payload(1, game="riftbound"))
        with Store().write() as snapshot:
            for key in ("1/1", "1/2", "1/3"):
                snapshot.inventory.set_state(key, master.IDENTIFIED)
                snapshot.inventory.cards[key].game = "riftbound"
            # The live case: the champion dropped, no number read, no candidate rows.
            snapshot.inventory.cards["1/1"].run = "2026-08-29-box1-01"
            snapshot.review.upsert(
                entry(
                    1,
                    1,
                    candidates=[],
                    reason="no_catalog_row",
                    read={"name": "Wuju Master", "number": None},
                )
            )
            # Records no run at all — a card identified before `run` was written.
            snapshot.review.upsert(entry(1, 2, candidates=[], reason="no_catalog_row"))
            # Has candidates of its own, so the catalog path must never reach it.
            snapshot.inventory.cards["1/3"].run = "2026-08-29-box1-01"
            snapshot.review.upsert(entry(1, 3, market="12.00"))
            # identity-follows-sku.md §4.2's review round: a review answer now refuses a
            # SKU the `skus` table does not already hold. The REAL export this run was
            # joined against is right here, so the fixture seeds the table off the SAME
            # file through the real fold — a real fetch's own shape, not a synthetic one.
            sku_pipeline.apply_rows(
                tcgcsv.read_export(run_dir / "export.csv").rows, at=int(time.time()),
                source="export.csv", skus=snapshot.skus, events=snapshot.inventory.events,
            )

        # --- the lookup ---

        found = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 1, ""),
            "an empty query suggests from the card's own read, which is the arriving case",
        )
        if found is not None:
            names = [str(row["name"]) for row in found["rows"]]
            checks.ok(
                "Master Yi, Wuju Master" in names,
                "D77: the row the pipeline could not find is offered — the read dropped the "
                "champion, so only a substring match recovers it",
            )
            checks.equal(
                found["game"],
                "riftbound",
                "D77: and it is looked up as the game the CARD records, not the default",
            )

        typed = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 1, "191/219"),
            "a typed collector number searches the same export",
        )
        if typed is not None:
            checks.ok(
                any(str(row["number"]) == "191/219" for row in typed["rows"]),
                "D77: a number finds its row",
            )

        empty = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 1, "zzz not a card"),
            "a query matching nothing answers with no rows",
        )
        if empty is not None:
            checks.equal(
                (len(empty["rows"]), empty["found"]),
                (0, 0),
                "D77: and it does NOT guess — an empty result is an empty result",
            )

        refusal(
            checks,
            lambda: capture_server.do_review_catalog(9, 99, ""),
            "card_not_found",
            "a lookup for a card that does not exist refuses",
        )
        # D166: THE EXPORT BELONGS TO THE GAME, so a card with no run is searched all the same.
        held = files.inventory_dir() / files.EXPORTS_DIRNAME / "riftbound"
        held.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, held / "export-tcgplayer-t7.csv")
        no_run = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 2, "191/219"),
            "a card with no run is searched in the game's own export",
        )
        if no_run is not None:
            checks.ok(
                any(str(row["number"]) == "191/219" for row in no_run["rows"]),
                "and finds its row there",
            )

        # A held card whose read spells the name as the export does not ("Volibear, Freijord"). The Correct panel
        # searches with no typed query, so it must not open empty: the first word finds rows, and so does the card's own.
        capture_server.do_capture(capture_payload(1, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.set_state("1/4", master.IDENTIFIED)
            snapshot.inventory.cards["1/4"].game = "riftbound"
            snapshot.inventory.hold_sku("1/4", "8925742", skus=snapshot.skus, read_disputes=True)
            snapshot.inventory.cards["1/4"].read_name = "Volibear, Freijord"
            snapshot.inventory.cards["1/4"].name = "Volibear, Freijord"
        prefilled = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 4, ""),
            "a lookup for a name the export writes otherwise answers",
        )
        if prefilled is not None:
            checks.ok(
                any("Volibear" in str(row["name"]) for row in prefilled["rows"]),
                "a card whose name the export writes otherwise is still offered rows",
                f"query {prefilled.get('query')!r}, {len(prefilled['rows'])} rows",
            )

        # The same read on a card with no listing gets no looser match: Review draws its rows under the digit keys.
        capture_server.do_capture(capture_payload(1, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.set_state("1/5", master.IDENTIFIED)
            snapshot.inventory.cards["1/5"].game = "riftbound"
            snapshot.inventory.cards["1/5"].read_name = "Volibear, Freijord"
            snapshot.inventory.cards["1/5"].name = "Volibear, Freijord"
        unlisted = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 5, ""),
            "a lookup for a card with no listing answers",
        )
        if unlisted is not None:
            checks.equal(
                (unlisted.get("query"), len(unlisted["rows"])),
                ("Volibear, Freijord", 0),
                "a card with no listing is searched on the whole name it was read as, never the first word",
            )

        # --- the answer, and the guard that stays standing ---

        refusal(
            checks,
            lambda: capture_server.do_review_answer(
                1, 1, {"sku": "9192027", "condition": "Near Mint Foil", "cid": cid_at(1, 1)}
            ),
            "no_candidates",
            "WITHOUT the flag a zero-candidate entry still refuses — D77 narrows this guard "
            "and does not remove it",
        )
        refusal(
            checks,
            lambda: capture_server.do_review_answer(
                1,
                1,
                {"sku": "0000000", "condition": "Near Mint Foil", "from_catalog": True, "cid": cid_at(1, 1)},
            ),
            "sku_not_in_catalog",
            "a SKU the export does not carry refuses even WITH the flag — the row is re-read "
            "server-side, so this is never a free-text write",
        )

        before = Store().read().inventory.cards["1/1"].sku
        checks.ok(before is None, "and neither refusal wrote anything")
        before_catalog_answer = Store().read().inventory.identity_snapshot("1/1")

        answered = answers(
            checks,
            lambda: capture_server.do_review_answer(
                1,
                1,
                # A DELIBERATELY WRONG CONDITION. The server takes the row's own, so this is
                # discarded rather than validated — a client that sends the wrong one gets the
                # right one, which is what makes the SKU the only thing the request decides.
                {"sku": "9192027", "condition": "TOTAL NONSENSE", "from_catalog": True, "cid": cid_at(1, 1)},
            ),
            "a catalog-verified row answers the card",
        )
        if answered is not None:
            checks.equal(
                answered["condition"],
                "Near Mint Foil",
                "D77: and the CONDITION comes off the export row, never off the request",
            )

        stored = Store().read()
        card = stored.inventory.cards["1/1"]
        checks.equal(
            (card.sku, card.condition),
            ("9192027", "Near Mint Foil"),
            "the pair lands on the card, which is what a later join reads back as D3 rung 0",
        )
        checks.equal(
            card.rarity,
            "Rare",
            "and rarity lands too, off the same catalog row — `_catalog_row` was missing "
            "the key `_candidate_rows` has carried since D213, so a `from_catalog` answer "
            "used to land `rarity = NULL` here exactly as an uncorrected `do_correct_answer` "
            "did (D252's amendment fixed both at their one shared root)",
        )
        checks.ok(
            stored.review.entries["1/1"].cleared_by_human,
            "and the queue entry is cleared, so the question stops being asked",
        )

        undone = answers(
            checks,
            lambda: capture_server.do_review_answer(1, 1, {"undo": True, "cid": cid_at(1, 1)}),
            "the undo puts the from_catalog answer back",
        )
        if undone is not None:
            checks.equal(undone.get("undone"), True, "and it reports which direction it went")
        _assert_identity_round_trip(
            checks,
            before_catalog_answer,
            Store().read().inventory.identity_snapshot("1/1"),
            "the D77 from_catalog answer's own undo",
        )
        line = [
            event
            for event in Store().history()
            if event.get("event") == "answered" and event.get("position") == "1/1"
        ]
        checks.ok(
            bool(line) and line[-1].get("from_catalog") is True,
            "D77: the history line records that a HUMAN found this row rather than the "
            "pipeline — after the write there is no other evidence which happened",
        )

        # --- D77: an entry WITH rows, whose rows are the wrong card ---
        #
        # THIS BLOCK REPLACES AN ASSERTION THAT SAID THE OPPOSITE, and the reversal is the
        # whole of D77. It read: "an entry WITH candidates is unaffected by the flag: it
        # still answers only from the rows it was offered, which is the laundering guard D77
        # must not reach." That sentence conflated two guards. The laundering guard is that
        # no string a client sends becomes a listing on its own, and it is asserted twice
        # above and once again below — the SKU is re-read out of the card's own export and
        # the condition comes off that row. What the old assertion ALSO froze was that "the
        # pipeline offered rows" means "the pipeline was right", which box 3 card 66
        # falsified: `Nasus, Ascended` with its number misread as `8/298`, two confident
        # `Get Excited!` rows, and the card's real row in the same export.

        answered_over = answers(
            checks,
            lambda: capture_server.do_review_answer(
                1,
                3,
                {"sku": "9192027", "condition": "Near Mint Foil", "from_catalog": True, "cid": cid_at(1, 3)},
            ),
            "D77: an entry WITH candidate rows can be answered from the catalog, because "
            "rows the pipeline offered can be the wrong card and only a human can see that",
        )
        if answered_over is not None:
            checks.equal(
                Store().read().inventory.cards["1/3"].sku,
                "9192027",
                "D77: and the row a human found is what lands, over the rows it was offered",
            )
            over_line = [
                event
                for event in Store().history()
                if event.get("event") == "answered" and event.get("position") == "1/3"
            ]
            checks.ok(
                bool(over_line) and over_line[-1].get("from_catalog") is True,
                "D77: the history line says a HUMAN found this row — the case that most "
                "needs saying, because here the pipeline had a confident offer and was "
                "overruled, and the old `not candidates` clause omitted the flag exactly "
                "here",
            )

        # --- and the guard that is NOT widened ---
        #
        # The flag is what widened; the offer did not. An answer that does not claim a human
        # went and found the row still may not name one the pipeline never proposed.
        # `reopen`, NOT a second `upsert`: that one refuses a position a human has cleared,
        # exactly so a later run cannot re-ask a settled question, and a test that reached
        # around the refusal would be asserting against a store no code path can produce.
        # This is D28's undo hole, used the way the undo uses it — the entry keeps the
        # candidate rows it was built with.
        with Store().write() as snapshot:
            snapshot.inventory.cards["1/3"].sku = None
            snapshot.inventory.cards["1/3"].condition = None
            checks.ok(
                snapshot.review.reopen("1/3"),
                "the answered entry reopens, which is what makes the next check a real one",
            )
        refusal(
            checks,
            lambda: capture_server.do_review_answer(
                1, 3, {"sku": "9192027", "condition": "Near Mint Foil", "cid": cid_at(1, 3)}
            ),
            "sku_not_a_candidate",
            "WITHOUT the flag an entry with rows still answers only from those rows — D77 "
            "widened which entries the flag reaches and not what an unflagged answer may say",
        )
        checks.ok(
            Store().read().inventory.cards["1/3"].sku is None,
            "and that refusal wrote nothing",
        )


def _search_uses_the_newest_export(checks: Checks) -> None:
    """D166: catalog search reads the newest export of the card's game, whatever run it came from.

    The newest Riftbound export alone holds `Zed, Newly Printed`, and an older saved one alone holds
    a set of its own, as a set-scoped export does. A Pokemon export newer still is there to show
    that "newest" is read per game. No card here names a set."""
    with isolated_home() as home:
        now = time.time()
        held = files.inventory_dir() / files.EXPORTS_DIRNAME
        for game in ("riftbound", "pokemon"):
            (held / game).mkdir(parents=True)

        def run_with(name: str, manifest: dict) -> None:
            directory = home / "runs" / name
            directory.mkdir(parents=True)
            (directory / "manifest.json").write_text(
                json.dumps({"created_at": "2026-08-29T22:37:47+00:00", **manifest})
            )

        old = home / "runs" / "2026-08-29-box1-01" / "export.csv"
        run_with("2026-08-29-box1-01", {"joined": True, "exports": {"riftbound": {"path": str(old)}}})
        shutil.copy(RIFTBOUND_EXPORT, old)
        os.utime(old, (now - 10_000, now - 10_000))
        run_with("2026-08-30-box1-01", {"joined": False})
        gone = home / "pkmnscan" / "runs" / "2026-08-31-box1-01" / "export.csv"
        run_with("2026-08-31-box1-01", {"joined": True, "exports": {"riftbound": {"path": str(gone)}}})

        source = tcgcsv.read_export(RIFTBOUND_EXPORT)
        # A row the search offers: it drops a condition the game does not list as Near Mint.
        offered = [r for r in source.rows if str(r["Condition"]) in games.near_mint_conditions("riftbound")]
        checks.ok(bool(offered), "(scope) the Riftbound export holds a Near Mint row to copy")
        newer = dict(offered[0])
        newer.update({"TCGplayer Id": "7777777", "Product Name": "Zed, Newly Printed", "Number": "999/999"})
        newest = held / "riftbound" / "export-tcgplayer-t7-new.csv"
        tcgcsv.write_csv(newest, source.header, [*source.rows, newer])
        os.utime(newest, (now - 100, now - 100))
        shutil.copy(FIXTURE_EXPORT, held / "pokemon" / "export-tcgplayer-t7-new.csv")
        scoped = dict(offered[0])
        scoped.update(
            {"TCGplayer Id": "6666666", "Set Name": "T7 Older Set", "Product Name": "Ahri, Older Set", "Number": "998/999"}
        )
        older = held / "riftbound" / "export-tcgplayer-t7-old.csv"
        tcgcsv.write_csv(older, source.header, [scoped])
        os.utime(older, (now - 5_000, now - 5_000))

        cards = (
            (1, "2026-08-29-box1-01", "a card whose run holds an older export"),
            (2, "2026-08-30-box1-01", "a card whose run was never joined"),
            (3, "2026-08-31-box1-01", "a card whose run records an export that is not on disk"),
        )
        for _ in cards:
            capture_server.do_capture(capture_payload(1, game="riftbound"))
        with Store().write() as snapshot:
            for index, run_name, _why in cards:
                card = snapshot.inventory.cards[f"1/{index}"]
                card.game = "riftbound"
                card.run = run_name

        for index, _run, why in cards:
            found = answers(
                checks,
                lambda at=index: capture_server.do_review_catalog(1, at, "Newly Printed"),
                f"{why} is searched",
            )
            if found is not None:
                checks.equal(
                    (found["game"], [str(row["name"]) for row in found["rows"]]),
                    ("riftbound", ["Zed, Newly Printed"]),
                    f"{why} is searched in the newest export of its own game",
                )

        only_older = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 2, "Older Set"),
            "a card with no set searches for a set only an older export holds",
        )
        if only_older is not None:
            checks.equal(
                [str(row["name"]) for row in only_older["rows"]],
                ["Ahri, Older Set"],
                "and finds it: each set is read from the newest export that holds it",
            )
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(1, 2, candidates=[], reason="no_catalog_row"))
            # The fetch that saved the file put its rows in the SKU table.
            sku_pipeline.apply_rows(
                tcgcsv.read_export(older).rows, at=int(time.time()), source=older.name,
                skus=snapshot.skus, events=snapshot.inventory.events,
            )
        answers(
            checks,
            lambda: capture_server.do_review_answer(
                1, 2, {"sku": "6666666", "condition": "Near Mint", "from_catalog": True, "cid": cid_at(1, 2)}
            ),
            "and the row found there answers the card",
        )
        checks.equal(Store().read().inventory.cards["1/2"].sku, "6666666", "the card takes that row's SKU")

        # A MOVED STORE: the run's recorded path is gone, and its own folder holds the file its digest names.
        moved = dict(offered[0])
        moved.update(
            {"TCGplayer Id": "6200001", "Set Name": "T7 Moved Set", "Product Name": "Sett, Moved Store", "Number": "997/999"}
        )
        stranded = home / "pkmnscan" / "runs" / "2026-09-01-box1-01" / "moved.csv"
        kept = home / "runs" / "2026-09-01-box1-01" / "moved.csv"
        run_with("2026-09-01-box1-01", {"joined": True})
        tcgcsv.write_csv(kept, source.header, [moved])
        os.utime(kept, (now - 20_000, now - 20_000))
        (kept.parent / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-01T22:37:47+00:00",
                    "joined": True,
                    "exports": {
                        "riftbound": {"path": str(stranded), "sha256": hashlib.sha256(kept.read_bytes()).hexdigest()}
                    },
                }
            )
        )
        found = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 2, "Moved Store"),
            "a set whose only price file sits in a moved run's folder is searched",
        )
        if found is not None:
            checks.equal(
                [str(row["name"]) for row in found["rows"]], ["Sett, Moved Store"],
                "after the store moved, search finds the set whose only file is in the run's own folder",
            )

        # A NARROW FILE MADE BY HAND is the newest, and holds one card of a set an older file holds whole.
        def split_row(sku: str, name: str, number: str) -> dict:
            row = dict(offered[0])
            row.update({"TCGplayer Id": sku, "Set Name": "T7 Split Set", "Product Name": name, "Number": number})
            return row

        full = held / "riftbound" / "export-tcgplayer-t7-split-full.csv"
        tcgcsv.write_csv(
            full, source.header,
            [
                split_row("6100001", "Karma, Split Stale", "995/999"),
                split_row("6100002", "Lux, Split Older Only", "996/999"),
                split_row("6100003", "Ashe, Split Older Only", "994/999"),
            ],
        )
        os.utime(full, (now - 4_000, now - 4_000))
        # The narrow file has fewer rows of the set, and one of them is in no other file.
        narrow = held / "riftbound" / "export-tcgplayer-t7-split-narrow.csv"
        tcgcsv.write_csv(
            narrow, source.header,
            [split_row("6100001", "Karma, Split Fresh", "995/999"), split_row("6100004", "Jinx, Split Narrow Only", "993/999")],
        )
        os.utime(narrow, (now - 3_000, now - 3_000))
        found = answers(
            checks,
            lambda: capture_server.do_review_catalog(1, 2, "Split"),
            "a set held by a narrow newer file and a full older one is searched",
        )
        if found is not None:
            names = sorted(str(row["name"]) for row in found["rows"])
            checks.ok(
                "Lux, Split Older Only" in names,
                "a card that only the older file holds is not hidden by a narrower newer file",
                repr(names),
            )
            checks.equal(
                [name for name in names if name.startswith("Karma")], ["Karma, Split Fresh"],
                "a card both files hold is drawn once, from the newer file",
            )
            checks.ok(
                "Jinx, Split Narrow Only" in names,
                "a card that only the file with fewer rows of its set holds is not dropped",
                repr(names),
            )
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(1, 3, candidates=[], reason="no_catalog_row"))
            sku_pipeline.apply_rows(
                tcgcsv.read_export(full).rows, at=int(time.time()), source=full.name,
                skus=snapshot.skus, events=snapshot.inventory.events,
            )
        answers(
            checks,
            lambda: capture_server.do_review_answer(
                1, 3, {"sku": "6100002", "condition": "Near Mint", "from_catalog": True, "cid": cid_at(1, 3)}
            ),
            "a card that only the older file holds can answer a card, as Correct reads the same catalog",
        )


def check_correct_answer(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/correct — D252.

    THE SCENARIO THIS ROUTE WAS BUILT FOR, off the real fixture. A card answered onto the
    wrong catalog row, with the wrong SKU already pushed (and not live: a live copy makes the
    route refuse, `check_correct_answer_waits_for_live`) — `do_review_answer`'s own
    undo refuses `undo_too_late` at exactly this point, and until this route there was no
    other door. This section proves three things in order: the correction itself (the new row
    lands, the old one is released), that item 2 of the brief is answered by
    `pipeline/livecheck.py:compare` — D109's OWN `beyond` bucket, unmodified — rather than by a
    second mechanism, and the reversal.
    """
    checks.note("")
    checks.note("CORRECT A LISTED ANSWER — POST /inventory/<box>/<index>/correct")
    _answer_undo_after_a_correction(checks)
    _correction_closes_the_open_question(checks)

    # Two real rows off the committed Riftbound export, not invented ones.
    old_sku, old_name, old_number = "8926937", "Acceptable Losses", "179/298"
    new_sku, new_name = "8925897", "Adaptatron"

    with isolated_home() as home:
        run_dir = home / "runs" / "2026-09-23-box4-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-23T00:00:00+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )

        for _ in range(3):
            capture_server.do_capture(capture_payload(4, game="riftbound"))
        with Store().write() as snapshot:
            for key in ("4/1", "4/2", "4/3"):
                snapshot.inventory.cards[key].game = "riftbound"
                snapshot.inventory.cards[key].run = "2026-09-23-box4-01"
            # 4/1 — answered wrong, already pushed and NOT live, and IN NO QUEUE — the exact
            # shape D28's undo refuses on and this route exists to reach anyway. A live copy
            # would stop the route, so one physical copy never stands under two SKUs.
            # DIRECT FIELD WRITE, NOT `_bind`: `rarity` must stay unset going in — the
            # same "never carried a rarity at all" shape this function's undo checks
            # elsewhere. `bind_sku` always derives `rarity` alongside `sku`/`condition`.
            snapshot.inventory.set_state("4/1", master.IDENTIFIED)
            snapshot.inventory.cards["4/1"].sku = old_sku
            snapshot.inventory.cards["4/1"].condition = "Near Mint"
            snapshot.inventory.cards["4/1"].name = old_name
            snapshot.inventory.cards["4/1"].number = old_number
            snapshot.inventory.listing(old_sku, condition="Near Mint").set(
                master.PUSHED, 1
            )
            # 4/2 — captured, never identified. Nothing here to correct.
            # 4/3 — identified, then departed. A correction there is a different question.
            snapshot.inventory.set_state("4/3", master.IDENTIFIED)
            snapshot.inventory.cards["4/3"].sku = old_sku
            snapshot.inventory.cards["4/3"].condition = "Near Mint"
            snapshot.inventory.set_state("4/3", master.SOLD)

        refusal(
            checks,
            lambda: capture_server.do_correct_answer(9, 9, {"sku": new_sku, "cid": cid_at(9, 9)}),
            "card_not_found",
            "a correction for a position with no record refuses — this route corrects a "
            "card that exists and never creates one",
        )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 3, {"sku": new_sku, "cid": cid_at(4, 3)}),
            "card_departed",
            "a correction on a SOLD card refuses — a departed card's SKU is a different, "
            "larger question this route does not attempt",
        )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 2, {"sku": new_sku, "cid": cid_at(4, 2)}),
            "not_identified",
            "a correction on a never-identified card refuses — that is do_review_answer's "
            "job, and this route has no wrong answer to correct",
        )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"sku": "0000000", "cid": cid_at(4, 1)}),
            "sku_not_in_catalog",
            "an unknown sku refuses — D77's own guard, reused verbatim: the row is re-read "
            "server-side and never taken on the client's word",
        )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"sku": old_sku, "cid": cid_at(4, 1)}),
            "sku_unchanged",
            "choosing the row the card already carries refuses — there is nothing here to "
            "correct",
        )

        # THE REFUSAL NAMES THE CONFIRM PRESS ONLY WHERE THE SCREEN DRAWS IT. `CardHero.tsx`
        # draws "The listing is right" for an identified card whose identity is still the
        # camera's read. A bound card gets no such press, so its refusal must not name one.
        def unchanged_message() -> str:
            try:
                capture_server.do_correct_answer(4, 1, {"sku": old_sku, "cid": cid_at(4, 1)})
            except capture_server.BadRequest as caught:
                return str(caught)
            return ""

        before_source = Store().read().inventory.cards["4/1"].identity_source
        bound_text = unchanged_message()
        checks.ok(
            "already lists as that" in bound_text and "The listing is right" not in bound_text,
            "sku_unchanged on a card whose identity is not the read names no confirm press",
            f"said: {bound_text!r}",
        )
        with Store().write() as snapshot:
            snapshot.inventory.cards["4/1"].identity_source = master.IDENTITY_READ
        read_text = unchanged_message()
        checks.ok(
            "The listing is right" in read_text,
            "sku_unchanged on a held card (identity_source read) names the confirm press",
            f"said: {read_text!r}",
        )
        place = join.said_place(Store().read().inventory, 4, 1)
        checks.ok(
            read_text.startswith(place)
            and "Box 4, card 1" not in read_text
            and "/inventory/" not in read_text
            and "\u00a7" not in read_text,
            "and it names the place the screens draw, never the store index, a route or a "
            "spec section",
            f"place: {place!r}, said: {read_text!r}",
        )
        with Store().write() as snapshot:
            snapshot.inventory.cards["4/1"].identity_source = before_source

        # ------------------------------------------------------------- the correction itself
        before_release = Store().read().inventory.listings[old_sku]
        checks.equal(
            (before_release.pushed, before_release.live),
            (1, 0),
            "before the correction: the wrong sku is pushed and not live",
        )

        body = answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"sku": new_sku, "cid": cid_at(4, 1)}),
            "the correction succeeds even though the wrong sku is pushed — the "
            "exact case do_review_answer's own undo refuses",
        )
        if body is not None:
            checks.equal(body["sku"], new_sku, "and it reports the new sku")
            checks.equal(body["previous_sku"], old_sku, "and the sku it replaced")
            checks.equal(
                body["released"],
                {"pushed": 1},
                "and what Listing.release gave up on the old sku — least-committed-first, "
                "D34's own rule, so `pushed` goes before `live`",
            )
            checks.equal(
                body["restores_to"]["sku"],
                old_sku,
                "and what an undo would put back, since the NEW sku carries no hold yet",
            )

        card = Store().read().inventory.cards["4/1"]
        checks.equal(
            (card.sku, card.condition),
            (new_sku, "Near Mint"),
            "the new pair lands on the card",
        )
        checks.equal(
            card.name,
            new_name,
            "and the STORED NAME FOLLOWS THE CATALOG (owner's ruling) — it no longer says "
            "the wrong product's name",
        )
        checks.equal(
            card.rarity,
            "Uncommon",
            "and the STORED RARITY FOLLOWS THE CATALOG too — `_catalog_row` was missing "
            "the key `_candidate_rows` has carried since D213, so every correction used to "
            "land `rarity = NULL` whatever the chosen row's own Rarity cell said",
        )
        # STORED VERBATIM, NEVER SPLIT — RIFTBOUND IS A `printed_code` GAME. The reviewer
        # caught the first version of this fix treating every game as Pokemon's
        # `number_and_printed_total` shape: it split `056/298` into `("056", "298")`, which
        # broke the very thing `_key_printed_code` matches against (that function reads
        # `card.number` WHOLE and never consults `printed_total` at all) and wrongly
        # populated `number_key`, which `pipeline/pricearchive.py`'s own comment documents
        # as EMPTY BY DESIGN for a game with no denominator. All three real cards this
        # amendment was written for are Riftbound.
        checks.equal(
            (card.number, card.printed_total),
            ("056/298", None),
            "and the STORED NUMBER FOLLOWS THE CATALOG (the orchestrator's ruling, within "
            "D36, corrected on review) — the chosen row's own `056/298` cell, stored WHOLE "
            "because Riftbound's join key is `printed_code`, not composed from two halves — "
            "not the misread `179/298` left on the card by the wrong answer",
        )
        checks.equal(
            capture_server._card_number_key(card),
            "",
            "and `number_key` stays EMPTY — the documented shape for a `printed_code` game, "
            "never filled by a correction on one",
        )
        checks.equal(
            capture_server._number_display(card),
            "056/298",
            "and `number_display` still reads right — `join.display_number` falls back to "
            "the whole cell when `printed_total` is absent",
        )
        conn = db.connect(files.inventory_dir())
        checks.equal(
            conn.execute(
                "SELECT number_key, number_display FROM cards WHERE key = '4/1'"
            ).fetchone(),
            ("", "056/298"),
            "and the PERSISTED columns agree — `_card_columns` runs on every card write, "
            "this route's own included, so the derivation is not only correct in memory",
        )

        # THE RE-JOIN PROOF (item 3): a corrected Riftbound card's stored number still
        # matches its own export row through the REAL join-key function, `_key_printed_code`
        # — never re-derived here, called straight off `pipeline/join.py`, over the actual
        # export this run holds. This is what "the row this card now carries would survive a
        # fresh join" means, proved rather than asserted by shape alone.
        rejoin_catalog = join.Catalog.from_export(
            tcgcsv.read_export(run_dir / "export.csv"), "riftbound"
        )
        rejoin_key = join._key_printed_code(
            join.IdentifiedCard(
                position=None, name=card.name, number=card.number,
                printed_total=card.printed_total,
            )
        )
        rejoin_rows = rejoin_catalog.rows_for_key(rejoin_key) if rejoin_key else []
        checks.ok(
            any(str(row[tcgcsv.SKU_COLUMN]) == new_sku for row in rejoin_rows),
            "a fresh join over this run's own export, keyed off the corrected card's stored "
            "number through the real `_key_printed_code`, finds the same row the correction "
            "chose — the number this route wrote is not merely display-shaped right, it is "
            "JOIN-shaped right",
            f"rejoin_key={rejoin_key!r} rows={[row[tcgcsv.SKU_COLUMN] for row in rejoin_rows]}",
        )

        after_release = Store().read().inventory.listings[old_sku]
        checks.equal(
            (after_release.pushed, after_release.live),
            (0, 0),
            "and the OLD sku gave up exactly its one pushed copy, with no live copy left "
            "behind for a second listing",
        )
        checks.ok(
            new_sku not in Store().read().inventory.listings,
            "the NEW sku gets no listing record — choosing a catalog row is not pushing "
            "one, and nothing here duplicates what `emit` alone does",
        )

        line = last_event("4/1")
        checks.equal(
            line.get("event"),
            "sku_corrected",
            "the history line is its OWN event name, never `answered` — a correction is a "
            "different claim from an ordinary D4 answer",
        )
        checks.equal(
            line.get("restores_to", {}).get("sku"),
            old_sku,
            "and it carries the old pair, which is what the undo reads back",
        )

        # -------------------------------------------------------- item 2 of the brief itself
        #
        # PROVEN AGAINST THE REAL MODULE, NOT REINVENTED. `pipeline/livecheck.py:compare` is
        # what `banchi reconcile --live` calls — D109's own `beyond` bucket: "TCGplayer's
        # own quantity for a SKU this pipeline never sent — more than it sent". A live export
        # that still shows the old sku's copy (nobody has told TCGplayer yet) now reads as
        # exactly that, with no second mechanism built to say so.
        after = Store().read().inventory
        sold, hand, seen = cmd_reconcile._card_counts(after)
        report = livecheck.compare(
            [{"TCGplayer Id": old_sku, "Total Quantity": "1"}],
            after.listings,
            sold,
            hand,
            seen,
        )
        checks.ok(
            any(row.sku == old_sku for row in report.beyond),
            "the corrected-away sku reads as `beyond` on the very next live reconcile — "
            "TCGplayer still shows it, and nothing here sent it any more",
            f"beyond: {[row.sku for row in report.beyond]}",
        )
        checks.ok(
            not any(row.sku == old_sku for row in report.agreed + report.unexplained),
            "and it does not also read as agreed or unexplained — one bucket, one sentence",
        )

    # Fresh store for the undo path, so the sequencing above cannot leak into it.
    with isolated_home() as home:
        run_dir = home / "runs" / "2026-09-23-box4-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-23T00:00:00+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )
        capture_server.do_capture(capture_payload(4, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.cards["4/1"].game = "riftbound"
            snapshot.inventory.cards["4/1"].run = "2026-09-23-box4-01"
            snapshot.inventory.set_state("4/1", master.IDENTIFIED)
            # DIRECT FIELD WRITE, NOT `_bind`: this card must carry no `rarity`/`number` at
            # all going in — "never carried a number or a rarity at all" is the exact shape
            # the undo assertion below checks the correction restores to. `bind_sku` always
            # derives both together with `sku`/`condition`, so it cannot build this state.
            snapshot.inventory.cards["4/1"].sku = old_sku
            snapshot.inventory.cards["4/1"].condition = "Near Mint"
            snapshot.inventory.cards["4/1"].name = old_name
            snapshot.inventory.listing(old_sku, condition="Near Mint").set(
                master.PUSHED, 1
            )

        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "not_corrected",
            "an undo where nothing was ever corrected refuses",
        )

        capture_server.do_correct_answer(4, 1, {"sku": new_sku, "cid": cid_at(4, 1)})
        corrected_card = Store().read().inventory.cards["4/1"]
        checks.equal(
            (corrected_card.rarity, corrected_card.number, corrected_card.printed_total),
            ("Uncommon", "056/298", None),
            "before the undo: this card never carried a number or a rarity at all — "
            "answered wrong, never corrected before — and the correction still writes "
            "both from the chosen row, exactly as the identified-then-wrong card above did "
            "— stored WHOLE, Riftbound being `printed_code`",
        )

        undone = answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "the undo puts the correction back",
        )
        if undone is not None:
            checks.equal(undone["sku"], old_sku, "the old sku is restored")
        restored_card = Store().read().inventory.cards["4/1"]
        checks.equal(
            (restored_card.sku, restored_card.condition, restored_card.name),
            (old_sku, "Near Mint", old_name),
            "the whole pair — sku, condition and name — comes back",
        )
        checks.equal(
            (restored_card.rarity, restored_card.number, restored_card.printed_total),
            (None, None, None),
            "and rarity/number come back too, to exactly what they were before the "
            "correction — nothing here, since this card was never corrected before — "
            "restored VERBATIM rather than guessed, the same rule `_give_back_listing`'s "
            "own stamps follow",
        )
        restored_listing = Store().read().inventory.listings[old_sku]
        checks.equal(
            restored_listing.pushed,
            1,
            "and the released copy is handed back to the old sku's own record",
        )

        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "not_corrected",
            "a SECOND undo refuses — the card's own sku no longer matches the newest "
            "correction line, which is the ground truth this reversal reads rather than a "
            "flag",
        )

        # --------------------------------------------------------- undo_too_late, symmetric
        capture_server.do_correct_answer(4, 1, {"sku": new_sku, "cid": cid_at(4, 1)})
        with Store().write() as snapshot:
            snapshot.inventory.listing(new_sku, condition="Near Mint").set(
                master.LIVE, 1
            )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "undo_too_late",
            "an undo refuses once the NEW sku is itself out of this Mac — the same guard "
            "do_review_answer's own undo checks, read on the card's current sku",
        )

        corrupt_history(position="4/1")
        caught = checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "a log that will not read refuses rather than guessing a pair back",
        )
        if caught is not None:
            checks.equal(
                getattr(caught, "code", None),
                "correction_origin_unknown",
                "in its own code",
            )

    # ------------------------------------------------- a Pokemon correction, split correctly
    #
    # Item 3's second half. Riftbound above proves the verbatim branch; this proves the
    # OTHER branch — `number_and_printed_total` — still splits, over the committed SV09
    # export, a real row.
    with isolated_home() as home:
        pokemon_sku, pokemon_name, pokemon_number = "8607459", "Accelgor", "013/159"
        wrong_sku = "8607749"  # Alolan Geodude, same export — a real row, just the wrong one
        run_dir = home / "runs" / "2026-09-23-box7-01"
        run_dir.mkdir(parents=True)
        shutil.copy(FIXTURE_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-23T00:00:00+00:00",
                    "joined": True,
                    "exports": {"pokemon": {"path": str(run_dir / "export.csv")}},
                }
            )
        )
        capture_server.do_capture(capture_payload(7, game="pokemon"))
        with Store().write() as snapshot:
            snapshot.inventory.cards["7/1"].game = "pokemon"
            snapshot.inventory.cards["7/1"].run = "2026-09-23-box7-01"
            # DIRECT FIELD WRITE, NOT `_bind`: `rarity` stays unset going in, matching this
            # function's other fixtures — `bind_sku` always derives it with `sku`/`condition`.
            snapshot.inventory.set_state("7/1", master.IDENTIFIED)
            snapshot.inventory.cards["7/1"].sku = wrong_sku
            snapshot.inventory.cards["7/1"].condition = "Near Mint"
            snapshot.inventory.cards["7/1"].name = "Alolan Geodude"
            snapshot.inventory.cards["7/1"].number = "044"
            snapshot.inventory.cards["7/1"].printed_total = "159"

        pokemon_body = answers(
            checks,
            lambda: capture_server.do_correct_answer(7, 1, {"sku": pokemon_sku, "cid": cid_at(7, 1)}),
            "a Pokemon correction succeeds",
        )
        if pokemon_body is not None:
            checks.equal(pokemon_body["sku"], pokemon_sku, "and reports the new sku")
        pokemon_card = Store().read().inventory.cards["7/1"]
        checks.equal(
            (pokemon_card.name, pokemon_card.number, pokemon_card.printed_total),
            (pokemon_name, "013", "159"),
            "a `number_and_printed_total` game DOES split the composed cell — `013/159` "
            "becomes the pair `join_key` built it from, the branch Riftbound above must "
            "never take",
        )
        checks.equal(
            capture_server._card_number_key(pokemon_card),
            pokemon_number,
            "and `number_key` is populated here, unlike the Riftbound case — this is the "
            "game the field was designed for",
        )
        pokemon_catalog = join.Catalog.from_export(
            tcgcsv.read_export(run_dir / "export.csv"), "pokemon"
        )
        pokemon_rejoin_key = join._key_number_and_printed_total(
            join.IdentifiedCard(
                position=None, name=pokemon_card.name, number=pokemon_card.number,
                printed_total=pokemon_card.printed_total,
            )
        )
        pokemon_rejoin_rows = (
            pokemon_catalog.rows_for_key(pokemon_rejoin_key) if pokemon_rejoin_key else []
        )
        checks.ok(
            any(str(row[tcgcsv.SKU_COLUMN]) == pokemon_sku for row in pokemon_rejoin_rows),
            "and a fresh join over the corrected pair, through the real "
            "`_key_number_and_printed_total`, finds the same row",
        )

    # --------------------------------------------- item 4: a MISSING key is not a null claim
    #
    # The three real `sku_corrected` events on the owner's live store predate this fix and
    # carry no `number`/`printed_total` in `restores_to` at all — that route never touched
    # those fields until now. An undo reading a missing key as `None` would ERASE a real
    # number the old line was never responsible for losing. `append_history` hand-writes
    # exactly that pre-fix shape; no route on this branch can produce it any more.
    with isolated_home() as home:
        run_dir = home / "runs" / "2026-09-23-box4-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-23T00:00:00+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )
        capture_server.do_capture(capture_payload(4, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.cards["4/1"].game = "riftbound"
            snapshot.inventory.cards["4/1"].run = "2026-09-23-box4-01"
            # DIRECT FIELD WRITE, NOT `_bind`: `rarity` stays unset, this function's own
            # recurring shape — `bind_sku` always derives it with `sku`/`condition`.
            snapshot.inventory.set_state("4/1", master.IDENTIFIED)
            snapshot.inventory.cards["4/1"].sku = new_sku
            snapshot.inventory.cards["4/1"].condition = "Near Mint"
            snapshot.inventory.cards["4/1"].name = new_name
            # WHATEVER THE CARD CARRIES NOW — this run wrote it after the hand-crafted
            # correction below, exactly as a real one-time repair or a later re-identify
            # would. The undo must leave it exactly here.
            snapshot.inventory.cards["4/1"].number = "999/999"

        append_history(
            [
                {
                    "at": master.now(),
                    "event": "sku_corrected",
                    "position": "4/1",
                    "sku": new_sku,
                    "condition": "Near Mint",
                    "set_name": None,
                    "rarity": None,
                    "name": new_name,
                    "restores_to": {
                        "sku": old_sku,
                        "condition": "Near Mint",
                        "set_name": None,
                        "rarity": None,
                        "name": old_name,
                        # NO "number" KEY. NO "printed_total" KEY. The pre-fix shape,
                        # verbatim — the three real lines on the owner's store look exactly
                        # like this.
                    },
                    "released": None,
                    "old_sku": old_sku,
                    "stamps": None,
                }
            ]
        )

        old_shape_undone = answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "an old-shape correction line (no number/printed_total in restores_to) still "
            "undoes",
        )
        if old_shape_undone is not None:
            checks.equal(
                old_shape_undone["sku"], old_sku, "the fields the old line DID record come back"
            )
        restored = Store().read().inventory.cards["4/1"]
        checks.equal(
            (restored.sku, restored.name),
            (old_sku, old_name),
            "sku and name restore normally — both were recorded on the old-shape line",
        )
        checks.equal(
            restored.number,
            "999/999",
            "but NUMBER IS UNTOUCHED — the old line never recorded what it replaced, and a "
            "MISSING key means leave the field exactly where it stands, never guess `None`",
        )


def _answer_undo_after_a_correction(checks: Checks) -> None:
    """Undo of a Review answer puts back only its own answer: a correction made after it stands."""
    answered_sku, corrected_sku = "8926937", "8925897"
    with isolated_home() as home:
        run_dir = home / "runs" / "2026-09-23-box4-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-23T00:00:00+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )
        capture_server.do_capture(capture_payload(4, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.set_state("4/1", master.IDENTIFIED)
            snapshot.inventory.cards["4/1"].game = "riftbound"
            snapshot.inventory.cards["4/1"].run = "2026-09-23-box4-01"
            sku_pipeline.apply_rows(
                tcgcsv.read_export(run_dir / "export.csv").rows, at=int(time.time()),
                source="export.csv", skus=snapshot.skus, events=snapshot.inventory.events,
            )
            snapshot.review.upsert(
                entry(
                    4, 1,
                    candidates=[{"sku": answered_sku, "name": "Acceptable Losses", "set": "Origins",
                                 "number": "179/298", "condition": "Near Mint", "market": "1.00"}],
                )
            )
        answers(
            checks,
            lambda: capture_server.do_review_answer(
                4, 1, {"sku": answered_sku, "condition": "Near Mint", "cid": cid_at(4, 1)}
            ),
            "setup: the card is answered on Review",
        )
        answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"sku": corrected_sku, "cid": cid_at(4, 1)}),
            "setup: the card is then corrected on Inventory",
        )
        refused = _refusal_text(
            lambda: capture_server.do_review_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)})
        )
        checks.ok(
            refused is not None,
            "the Undo of the older answer refuses once a correction was built on it",
        )
        after = Store().read()
        checks.equal(
            (after.inventory.cards["4/1"].sku, after.review.entries["4/1"].cleared_by_human),
            (corrected_sku, True),
            "and the correction stands: the card keeps the corrected SKU and no question reopens",
        )


def _correction_closes_the_open_question(checks: Checks) -> None:
    """A correction closes the card's open question, and its undo reopens only that one."""
    queue_names = ("review", "parked")
    with isolated_home() as home:
        key = _sent_wrong_card(home, 4, "8926937")
        _one_open_one_closed(4, 1, "review", "parked")
        checks.equal(
            _questions_closed(key, queue_names),
            (False, True),
            "setup: before the correction Review asks about the card and the parked question is closed",
        )
        answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"sku": "8925897", "cid": cid_at(4, 1)}),
            "setup: the card is corrected",
        )
        checks.equal(
            _questions_closed(key, queue_names),
            (True, True),
            "a correction closes the card's open question",
        )
        checks.equal(
            _queues_closed_on(key, "sku_corrected"),
            ["review"],
            "the correction's history line records only the queue it closed",
        )
        answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
            "setup: the correction is undone",
        )
        checks.equal(
            _questions_closed(key, queue_names),
            (False, True),
            "the correction's undo reopens the question it closed and no other",
        )

    _correction_brings_back_a_stood_down_card(checks)


def _correction_brings_back_a_stood_down_card(checks: Checks) -> None:
    """A person who corrects or confirms a stood-down card has said what it is, so it is stood down
    no longer (D37). The undo of that act stands it down again."""
    acts = (
        ("correction", capture_server.do_correct_answer, {"sku": "8925897"}),
        ("confirm", capture_server.do_confirm_identity, {}),
    )
    for act, route, body in acts:
        with isolated_home() as home:
            key = _sent_wrong_card(home, 4, "8926937")
            with Store().write() as snapshot:
                card = snapshot.inventory.cards[key]
                card.identity_source, card.name = "read", "Yi, Ionia"
            _one_open_one_closed(4, 1, "review", "parked")
            answers(
                checks,
                lambda: capture_server.do_review_stand_down(4, 1, {"reason": "not_listing", "cid": cid_at(4, 1)}),
                f"setup ({act}): the card is stood down",
            )
            checks.equal(_marked_stood_down(4), [key], f"(scope, {act}) the card reads stood down")
            answers(checks, lambda route=route, body=body: route(4, 1, {**body, "cid": cid_at(4, 1)}), f"setup: the {act}")
            checks.equal(_marked_stood_down(4), [], f"a {act} brings the stood-down card back")
            answers(
                checks,
                lambda route=route: route(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
                f"setup: the {act} is undone",
            )
            checks.equal(_marked_stood_down(4), [key], f"and the {act}'s undo stands it down again")
            back = answers(
                checks,
                lambda: capture_server.do_review_stand_down(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
                f"setup: the card is brought back after the {act}'s undo",
            )
            checks.equal(
                ((back or {}).get("queues_reopened"), _questions_closed(key, ("review", "parked"))),
                (["review"], (False, True)),
                f"after a {act} and its undo, Bring Back reopens only Review, never the older closed question",
            )


def _sent_wrong_card(
    home, box: int, old_sku: str, *, twin: bool = False, copies: int = 1, bound_by: str = "answer",
    **counts: int
) -> str:
    """One identified Riftbound card bound to `old_sku`, in the run dir `do_correct_answer`
    reads its catalog from, with `old_sku`'s listing record holding `counts` (stage name ->
    copies). Returns the card's position key. Both D252 live-copy checks build on it.

    `twin=True` adds a second identified copy of the same SKU at `<box>/2`, captured two days
    after `<box>/1`. The store cannot name the copy that backs a listing (D7: copies are
    fungible), but it infers the sent ones as the oldest captures (`cli/resolve.py`'s
    `_oldest_first`), so `<box>/1` is the sent copy and `<box>/2` the unsent one. The newer
    copy sits at the higher index too, so a tie on time could not reverse the two.

    `copies=N` puts N identified copies of the SKU at `<box>/1` to `<box>/N`.
    """
    run_dir = home / "runs" / f"2026-09-23-box{box}-01"
    run_dir.mkdir(parents=True)
    shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
    (run_dir / "manifest.json").write_text(
        json.dumps(
            {
                "created_at": "2026-09-23T00:00:00+00:00",
                "joined": True,
                "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
            }
        )
    )
    keys = [f"{box}/{n}" for n in range(1, (2 if twin else copies) + 1)]
    for _ in keys:
        capture_server.do_capture(capture_payload(box, game="riftbound"))
    with Store().write() as snapshot:
        for n, key in enumerate(keys):
            snapshot.inventory.cards[key].game = "riftbound"
            snapshot.inventory.cards[key].run = run_dir.name
            if twin:
                snapshot.inventory.cards[key].captured_at = f"2026-09-2{2 * n}T00:00:00+00:00"
            snapshot.inventory.set_state(key, master.IDENTIFIED)
            _bind(snapshot, key, old_sku, game="riftbound", bound_by=bound_by)
        listing = snapshot.inventory.listing(old_sku, condition="Near Mint")
        for stage, count in counts.items():
            listing.set(stage, count)
    if counts.get("pushed"):
        corpus.Corpus().write()  # a store with a sent copy has its price file
    return keys[0]


def _listing_and_card(key: str, sku: str) -> tuple:
    """What a refused correction must leave exactly as it found it: the card's pair and name,
    and the old SKU's three counts with the stamp of its live reading."""
    store = Store().read().inventory
    card, listing = store.cards[key], store.listings[sku]
    return (
        (card.sku, card.condition, card.name),
        (listing.pushed, listing.staged, listing.live, listing.live_as_of),
    )


def check_correct_answer_live_release(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/correct — a copy that is ONLY live. D252, repealed in
    part by the owner's word that one physical copy is never listed under two SKUs.

    `Listing.release` is least-committed-first: `pushed`, then `staged`, then `live`. This
    fixture starts the old SKU at `pushed=0, staged=0, live=2`, so the one copy a correction
    gives up could only come from `live`. It used to. The route then freed a copy TCGplayer
    still showed, and the card could be listed again under the new SKU. It now refuses, and the
    old SKU's counts and the stamp of its live reading stay exactly as they were.
    """
    checks.note("")
    checks.note("CORRECT A LISTED ANSWER — a live-only copy is never released")

    old_sku, new_sku = "8926937", "8925897"
    original_live_as_of = "2020-01-01T00:00:00+00:00"

    with isolated_home() as home:
        key = _sent_wrong_card(home, 5, old_sku, live=2)
        with Store().write() as snapshot:
            snapshot.inventory.listings[old_sku].live_as_of = original_live_as_of

        before = _listing_and_card(key, old_sku)
        checks.equal(
            before[1],
            (0, 0, 2, original_live_as_of),
            "before the correction: nothing pushed or staged, two copies live, an old reading",
        )
        refusal(
            checks,
            lambda: capture_server.do_correct_answer(5, 1, {"sku": new_sku, "cid": cid_at(5, 1)}),
            "old_sku_still_live",
            "the correction refuses while the old sku has a live copy, even when `live` is "
            "the only stage a release could take from",
        )
        checks.equal(
            _listing_and_card(key, old_sku),
            before,
            "and it wrote nothing: the card, the three counts and `live_as_of` (which "
            "`release()` would have restamped to now) are exactly as they were",
        )

    # The undo gives the released copy back up to the copies not sold (D59), and only once.
    def undo():
        return capture_server.do_correct_answer(7, 1, {"undo": True, "cid": cid_at(7, 1)})

    def correct():
        return capture_server.do_correct_answer(7, 1, {"sku": new_sku, "cid": cid_at(7, 1)})

    with isolated_home() as home:
        _sent_wrong_card(home, 7, old_sku, pushed=1)
        correct()
        with Store().write() as snapshot:
            snapshot.inventory.set_state("7/1", master.SOLD)
        undo()
        checks.equal(
            Store().read().inventory.listings[old_sku].pushed,
            0,
            "a card sold after the correction: the undo leaves nothing pushed with no copy here",
        )

    with isolated_home() as home:
        _sent_wrong_card(home, 7, old_sku, twin=True, pushed=2)
        with Store().write() as snapshot:
            snapshot.inventory.set_state("7/2", master.RETIRED)
        correct()
        later_reading = "2030-01-01T00:00:00+00:00"
        with Store().write() as snapshot:
            snapshot.inventory.listings[old_sku].live_as_of = later_reading
        undo()
        checks.equal(
            Store().read().inventory.listings[old_sku].pushed,
            2,
            "a retired copy still counts as sent: the undo gives the released copy back",
        )
        checks.equal(
            Store().read().inventory.listings[old_sku].live_as_of,
            later_reading,
            "A READING TAKEN BETWEEN THE CORRECTION AND ITS UNDO keeps its time",
        )

    # An unsent copy of the old SKU turns up after the first undo, so the card test and the
    # bound both let a repeat undo through: only the log stops it.
    with isolated_home() as home:
        _sent_wrong_card(home, 7, old_sku, twin=True, pushed=1)
        with Store().write() as snapshot:
            _bind(snapshot, "7/2", "8925000", game="riftbound", bound_by="answer")
        correct()
        condition = Store().read().inventory.cards["7/1"].condition
        undo()
        with Store().write() as snapshot:
            _bind(snapshot, "7/2", old_sku, game="riftbound", bound_by="answer")
            # The card lands on the corrected SKU again with no new correction line.
            _bind(snapshot, "7/1", new_sku, condition=condition, game="riftbound", bound_by="answer")
        with suppress(capture_server.BadRequest):
            undo()
        checks.equal(
            Store().read().inventory.listings[old_sku].pushed,
            1,
            "one correction is undone once: the second undo gives nothing back",
        )


def _names_copies(said: str, count: int) -> bool:
    """Does the refusal say this many copies are to come down?"""
    number = {1: "(1|one)", 2: "(2|two)"}[count]
    noun = "copy" if count == 1 else "copies"
    return re.search(
        rf"\b{number}(\s+(live|more))?\s+{noun}\b|\btake (down |off )?{number}\b", said, re.IGNORECASE
    ) is not None


def _counts(sku: str) -> tuple:
    listing = Store().read().inventory.listings[sku]
    return (listing.pushed, listing.staged, listing.live)


def _spare_copies_cover_live(checks: Checks) -> None:
    """The correction goes through where the copies left on hand under the old SKU, less those that
    open orders hold, are at least `live`: no live copy then needs the card that leaves. The Undo
    gives the released copy back once. Where fewer stay, the refusal says how many copies to take
    down. A live figure with an old stamp, or none, counts at its face value.
    """
    from harness.tests.t7.send_markdown import _open_order

    old_sku, new_sku = "8926937", "8925897"
    old_reading = "2020-01-01T00:00:00+00:00"

    def shelf(home, box: int, copies: int, stamp=old_reading, **counts: int) -> str:
        key = _sent_wrong_card(home, box, old_sku, copies=copies, **counts)
        with Store().write() as snapshot:
            snapshot.inventory.listings[old_sku].live_as_of = stamp
        return key

    def act(box: int, **payload):
        return capture_server.do_correct_answer(box, 1, {**payload, "cid": cid_at(box, 1)})

    # (copies on hand, the old SKU's counts, its live stamp, the counts the correction leaves)
    for box, copies, counts, stamp, left in (
        (20, 38, {"pushed": 38, "live": 35}, old_reading, (37, 0, 35)),
        (21, 3, {"staged": 3, "live": 2}, None, (0, 2, 2)),
    ):
        tag = f"[{copies} on hand, {counts['live']} live]"
        with isolated_home() as home:
            key = shelf(home, box, copies, stamp, **counts)
            before = _listing_and_card(key, old_sku)
            if answers(
                checks,
                lambda box=box: act(box, sku=new_sku),
                f"{tag} the other copies cover every live copy, so the correction goes through",
            ) is None:
                continue
            inventory = Store().read().inventory
            checks.equal(inventory.cards[key].sku, new_sku, f"{tag} the card carries the corrected sku")
            checks.equal(
                _listing_and_card(key, old_sku)[1],
                (*left, stamp),
                f"{tag} one sent copy is given up, never a live one, and the reading keeps its stamp",
            )
            checks.equal(
                resolve.unsent_counts(inventory, {}, skus=[old_sku])[old_sku].unsent,
                0,
                f"{tag} the next send offers no copy of the old sku",
            )
            checks.ok(
                inventory.listings[old_sku].live <= len(inventory.copies_on_hand(old_sku)),
                f"{tag} and it has no live copy of the old sku to take off",
            )
            answers(checks, lambda box=box: act(box, undo=True), f"{tag} the Undo goes through")
            checks.equal(
                _listing_and_card(key, old_sku), before, f"{tag} and it gives the released copy back"
            )
            with suppress(capture_server.BadRequest):
                act(box, undo=True)
            checks.equal(_listing_and_card(key, old_sku), before, f"{tag} once: a second Undo adds nothing")

    def refuses(box: int, key: str, take_down: int, why: str, press=None) -> None:
        before = _listing_and_card(key, old_sku)
        outcome = _refusal_text(press or (lambda: act(box, sku=new_sku)))
        code, said = outcome or ("", "")
        checks.equal(code, "old_sku_still_live", f"{why}: the correction waits")
        checks.ok(
            _names_copies(said, take_down),
            f"{why}: the refusal says how many copies to take down, which is {take_down}",
            f"said: {said!r}",
        )
        checks.equal(_listing_and_card(key, old_sku), before, f"{why}: and it writes nothing")

    for box, copies, live, stamp, take_down, why in (
        (22, 3, 3, old_reading, 1, "3 on hand, 3 live under an old reading"),
        (23, 3, 3, None, 1, "3 on hand, 3 live with no time on the reading"),
        (24, 3, 4, old_reading, 2, "3 on hand, 4 live"),
    ):
        with isolated_home() as home:
            refuses(box, shelf(home, box, copies, stamp, pushed=copies, live=live), take_down, why)

    # A HAND MARK LOWERS NOTHING that may be live (D100): the copy marked sold may have sold away
    # from TCGplayer. A fresh read of 3 then lets the correction through.
    def sold_one(home, box: int) -> str:
        shelf(home, box, 5, pushed=4, live=4)
        capture_server.do_mark_sold(box, 2, {"cid": cid_at(box, 2)})
        return master.position_key(box, 5)

    def correct_new(box: int):
        return capture_server.do_correct_answer(box, 5, {"sku": new_sku, "cid": cid_at(box, 5)})

    def moved(box: int, live: int, label: str) -> None:
        """The unsent fifth copy moves, and no sent copy is given up."""
        if answers(checks, lambda: correct_new(box), label) is not None:
            checks.equal(
                (Store().read().inventory.cards[master.position_key(box, 5)].sku, _counts(old_sku)),
                (new_sku, (4, 0, live)),
                f"{label}: the unsent card moves and no sent copy is given up",
            )

    def pull_second(box: int, number: str) -> None:
        with Store().write() as snapshot:
            # A pull refuses a copy with no stored identity, and the fixture's cards carry none.
            snapshot.inventory.cards[master.position_key(box, 2)].capture_id = f"cap-pulled-{box}"
        capture_server.do_order_pull({
            "source": "TCGplayer", "number": number, "sku": old_sku,
            "targets": [{"box": box, "index": 2, "cid": cid_at(box, 2)}],
        })

    with isolated_home() as home:
        key = sold_one(home, 30)
        checks.equal(_counts(old_sku), (4, 0, 4), "scope: 4 sent, the reading says 4 live, and 1 is marked sold")
        refuses(
            30, key, 1, "4 live, 1 marked sold by hand, 3 stay: the mark lowers nothing",
            press=lambda: correct_new(30),
        )
        with Store().write() as snapshot:
            snapshot.inventory.listings[old_sku].observe_live(3, "2999-01-01T00:00:00+00:00")
        moved(30, 3, "a fresh read of 3 live, which the 3 that stay cover, lets it through")

    # AN ORDER PLACED AFTER THE READING COUNTS ONCE: it lowers what may be live, and holds a copy that stays.
    with isolated_home() as home:
        shelf(home, 34, 5, pushed=4, live=4)
        _open_order(old_sku, 1, "O-NEW")
        moved(34, 4, "4 live, 1 newly ordered, 1 unsent stored wrong: the order counts once, 3 stay for 3 live")

    # The same once the order's card is pulled: the card is sold, and the reading still says 4.
    with isolated_home() as home:
        shelf(home, 37, 5, pushed=4, live=4)
        _open_order(old_sku, 1, "O-PULLED")
        pull_second(37, "O-PULLED")
        moved(37, 4, "4 live, 1 ordered and pulled since the reading: the sale counts once")

    # A read that leaves the figure as it was moves no `live_as_of`, and is still the latest reading.
    with isolated_home() as home:
        key = shelf(home, 35, 5, pushed=4, live=4)
        live = _live_export_bytes({old_sku: 4}).decode("utf-8")
        read = pipeline_routes.do_reconcile_live({"export": {"name": "live.csv", "content": live}, "write": True})
        checks.equal(
            (read.get("wrote"), _listing_and_card(key, old_sku)[1]),
            (True, (4, 0, 4, old_reading)),
            "scope: a later read held the listing and left its figure and its stamp",
        )
        _open_order(old_sku, 1, "O-BEFORE-READ", placed_at="2021-01-01T00:00:00+00:00")
        refuses(
            35, master.position_key(35, 5), 1,
            "an order older than the last read that held the listing is already in its figure",
            press=lambda: correct_new(35),
        )

    # A shipped order newer than the reading with no card pulled takes one that may be live and holds one.
    with isolated_home() as home:
        key = shelf(home, 36, 4, pushed=4, live=4)
        _open_order(old_sku, 1, "O-SHIPPED", status="Shipped - In Transit")
        refuses(36, key, 1, "an order shipped with no card pulled, 3 to stay for 4 live")

    # An order newer than the reading takes one of the three: one copy is to come down, not two.
    with isolated_home() as home:
        sold_one(home, 31)
        _open_order(old_sku, 1, "O-AFTER-SALE")
        code, said = _refusal_text(lambda: correct_new(31)) or ("", "")
        checks.ok(
            code == "old_sku_still_live" and _names_copies(said, 1) and not _names_copies(said, 2),
            "1 sold and 1 newly ordered since the reading: the correction waits on one copy, not two",
            f"code: {code}, said: {said!r}",
        )

    # THE SALE COUNTS ONCE where the order's line was then answered by hand and a marked card stands for it.
    def filled(number: str) -> None:
        capture_server.do_order_fill(
            {"source": "TCGplayer", "number": number, "sku": old_sku, "count": 1, "reason": "sold_separately"}
        )

    def stood_down(number: str) -> None:
        capture_server.do_order_close(
            {"orders": [{"source": "TCGplayer", "number": number}], "reason": order_store.CLOSE_SHIPPED_ELSEWHERE}
        )

    for box, answer, how in ((38, filled, "filled by hand as sold separately"), (39, stood_down, "stood down as shipped elsewhere")):
        with isolated_home() as home:
            sold_one(home, box)
            _open_order(old_sku, 1, "O-HAND")
            answer("O-HAND")
            checks.equal(
                Store().read().ledger.open_quantity(old_sku), 0, f"scope: the line {how} owes nothing"
            )
            moved(box, 4, f"card marked sold, order line {how}: the sale counts once, 3 stay for 3 live")

    # With no marked card the hand fill takes nothing off: the card still reads as on the shelf.
    with isolated_home() as home:
        key = shelf(home, 40, 4, pushed=4, live=4)
        _open_order(old_sku, 1, "O-HAND")
        filled("O-HAND")
        refuses(40, key, 1, "4 live, a line filled by hand with no card marked: the fill lowers nothing")
        _code, said = _refusal_text(lambda: act(40, sku=new_sku)) or ("", "")
        checks.ok(
            "Bring this card back" not in said,
            "with no order still open, the refusal does not send the person to a marked card",
            f"said: {said!r}",
        )

    # A marked card beside an order still open: nothing says whose card it was, so the refusal names the way out.
    with isolated_home() as home:
        sold_one(home, 41)
        _open_order(old_sku, 1, "O-STILL-OPEN")
        code, said = _refusal_text(lambda: correct_new(41)) or ("", "")
        checks.equal(code, "old_sku_still_live", "card marked sold, order line left open: the correction waits")
        checks.ok(
            "Bring this card back" in said,
            "and the refusal says to bring the marked card back and pull it for the order",
            f"said: {said!r}",
        )
        capture_server.do_mark_sold(41, 2, {"undo": True, "cid": cid_at(41, 2)})
        pull_second(41, "O-STILL-OPEN")
        moved(41, 4, "that way out lets the correction through: the pulled card counts once")

    # A MARK GOES TO AN ORDER THE READING HOLDS FIRST. Order A, older than the reading, shipped and its
    # card 2 was marked sold. A newer order B whose card left with no record cannot take that mark.
    def shipped_b() -> None:
        _open_order(old_sku, 1, "O-B", status="Shipped - In Transit")

    def filled_b() -> None:
        _open_order(old_sku, 1, "O-B")
        filled("O-B")

    for box, newer, why in (
        (42, None, "control: order A before the reading, its card marked sold, 3 stay for 4 live"),
        (43, shipped_b, "the same and a newer order B shipped with no card recorded"),
        (44, filled_b, "the same and a newer order B filled by hand as sold separately"),
    ):
        with isolated_home() as home:
            shelf(home, box, 5, pushed=5, live=4)
            _open_order(old_sku, 1, "O-A", status="Shipped - In Transit", placed_at="2019-01-01T00:00:00+00:00")
            capture_server.do_mark_sold(box, 2, {"cid": cid_at(box, 2)})
            if newer is not None:
                newer()
            refuses(box, master.position_key(box, 5), 1, why, press=lambda box=box: correct_new(box))

    # A SHIPPED ORDER WHOSE CARD IS NOT PULLED OR MARKED SOLD STILL OWNS A CARD, so that card does not stay.
    for box, live, why in (
        (45, 3, "4 sent, 1 order shipped with no card pulled, a fresh read of 3 live"),
        (46, 2, "control: the same with a fresh read of 2 live, which the 2 that stay cover"),
    ):
        with isolated_home() as home:
            key = shelf(home, box, 4, pushed=4, live=4)
            _open_order(old_sku, 1, "O-GONE-OUT", status="Shipped - In Transit", placed_at="2019-01-01T00:00:00+00:00")
            with Store().write() as snapshot:
                snapshot.inventory.listings[old_sku].observe_live(live, "2999-01-01T00:00:00+00:00")
            if live == 2:
                answers(checks, lambda box=box: act(box, sku=new_sku), why)
                continue
            refuses(box, key, 1, why)
            _code, said = _refusal_text(lambda box=box: act(box, sku=new_sku)) or ("", "")
            checks.ok(
                "On Orders, pull each card that went out" in said,
                "and the refusal says to pull the shipped order's card on Orders",
                f"said: {said!r}",
            )

    with isolated_home() as home:
        shelf(home, 32, 5, pushed=4, live=4)
        code, _said = _refusal_text(lambda: correct_new(32)) or ("", "")
        checks.equal(code, "", "control: with no sale, 4 stay for 4 live and the unsent copy is corrected")

    with isolated_home() as home:
        shelf(home, 33, 4, pushed=4, live=4)
        code, _said = _refusal_text(lambda: act(33, sku=new_sku)) or ("", "")
        checks.equal(code, "old_sku_still_live", "control: with no sale and no unsent copy, 3 cannot cover 4 live")

    # What open orders still owe is not left on the shelf to cover a live copy.
    with isolated_home() as home:
        key = shelf(home, 25, 4, live=3)
        _open_order(old_sku, 1, "O-SPARE", placed_at="2019-01-01T00:00:00+00:00")
        refuses(25, key, 1, "an open order holds the one spare copy, and no copy was sent")

    with isolated_home() as home:
        shelf(home, 26, 4, live=3)
        _open_order(old_sku, 1, "O-GONE", status="Canceled")
        answers(checks, lambda: act(26, sku=new_sku), "control: a canceled order holds no copy")

    with isolated_home() as home:
        shelf(home, 27, 5, pushed=5, live=3)
        _open_order(old_sku, 1, "O-ONE")
        answers(
            checks,
            lambda: act(27, sku=new_sku),
            "5 on hand, 3 live, 1 owed: the 3 copies left for sale cover the live ones",
        )

    with isolated_home() as home:
        key = shelf(home, 28, 5, pushed=5, live=3)
        _open_order(old_sku, 2, "O-TWO", placed_at="2019-01-01T00:00:00+00:00")
        refuses(28, key, 1, "5 on hand, 3 live, 2 owed")

    # A stood-down copy is on the shelf but backs no listing (D37).
    with isolated_home() as home:
        key = shelf(home, 29, 3, pushed=3, live=2)
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(29, 3))
        capture_server.do_review_stand_down(29, 3, {"reason": "not_listing", "cid": cid_at(29, 3)})
        refuses(29, key, 1, "3 on hand, one of the spares stood down, 2 live")


def check_correct_answer_waits_for_live(checks: Checks) -> None:
    """POST /inventory/<box>/<index>/correct — the owner's word: a sent card's SKU is not
    corrected while the old SKU still has that copy live on TCGplayer.

    THE OUTCOME. `Listing.release` gave up one copy of the old SKU and the card was free to be
    identified again, so one physical copy could stand under two SKUs. The route now waits for
    TCGplayer to let the old copy go. The refusal is read off `live`, not `pushed`: a copy that
    is sent but not yet live can still be corrected, as it always could. And it fires only for
    a copy that was sent: a live twin of the same SKU does not block correcting an unsent copy.

    FOUR STORES, each fresh. Live >= 1 refuses, in words that name the Runs screen and both
    presses, and writes nothing. A newer reading of live 0 lets the same correction through, so
    the wait ends. A card that is pushed but not live answers. Two copies of one SKU with one
    sent and live: the unsent one is corrected, and no live copy is released for it. The first
    block's refusal goes red on code with no wait. Its wording checks and the twin block go red
    on a wait that reads the SKU's `live` alone. The others guard the guard against being too
    wide: a latch, a refusal that reads `pushed`, or one that reads the SKU instead of the copy.
    """
    checks.note("")
    checks.note("CORRECT A LISTED ANSWER — it waits while the old sku is live")

    old_sku, new_sku = "8926937", "8925897"

    with isolated_home() as home, mock.patch.object(send_routes, "_has_session", return_value=False):
        key = _sent_wrong_card(home, 6, old_sku, pushed=1, live=1)
        before = _listing_and_card(key, old_sku)
        outcome = _refusal_text(
            lambda: capture_server.do_correct_answer(6, 1, {"sku": new_sku, "cid": cid_at(6, 1)})
        )
        checks.ok(
            outcome is not None,
            "a sent card whose old sku reads live >= 1 is refused",
            "the correction went through",
        )
        code, said = outcome or ("", "")
        checks.equal(
            code,
            "old_sku_still_live",
            "and the refusal has its own code, so the screen can say what to do next",
        )
        place = join.said_place(Store().read().inventory, 6, 1)
        checks.ok(
            said.startswith(place)
            and "TCGplayer" in said
            and "Box 6, card 1" not in said
            and "/inventory/" not in said
            and "§" not in said
            and not re.search(r"\bD\d+\b", said),
            "and the reason is plain: it names the card's place and TCGplayer, and never the "
            "store index, a route, a spec section or a decision id",
            f"place: {place!r}, said: {said!r}",
        )
        checks.ok(
            _names_copies(said, 1), "and it says one copy is to come down", f"said: {said!r}"
        )
        # THE WAY OUT with no seller sign-in, so no press of the app can take a copy down. The live check is opened by "Refresh" on
        # the Runs screen (`Runs.tsx`) and its sheet is titled "Check what is live"
        # (`LiveReconcile.tsx`), so either names that first press. "Match the store" is the
        # sheet's last press, and it exists only once "Fetch your live listings" has answered, so the
        # fetch comes before it. Correcting again comes last.
        checks.ok(
            re.search(r"\bRuns\b", said, re.IGNORECASE) is not None,
            "and it names the place the live check is run: the Runs screen",
            f"said: {said!r}",
        )
        checks.ok(
            re.search(r"(Refresh|Check what is live).*Fetch your live listings.*Match the store.*correct", said, re.DOTALL)
            is not None,
            "and it names the presses in order, the live check, the fetch, then Match the store, and "
            "then says to correct the card again",
            f"said: {said!r}",
        )
        checks.ok(
            re.search(r"new read of TCGplayer decides.*If it still waits, take 1 copy down", said, re.DOTALL)
            is not None,
            "and it says a new read decides, and only then, if it still waits, to take the copy down",
            f"said: {said!r}",
        )
        checks.equal(
            _listing_and_card(key, old_sku),
            before,
            "and it wrote nothing: card, counts and the live reading's stamp are as they were",
        )
        checks.ok(
            new_sku not in Store().read().inventory.listings
            and last_event(key).get("event") != "sku_corrected",
            "no listing record for the new sku and no correction line in the history",
        )

    # Signed in, the app can take the copy down itself, so it sends nobody on the walk.
    with isolated_home() as home, mock.patch.object(send_routes, "_has_session", return_value=True):
        _sent_wrong_card(home, 6, old_sku, pushed=1, live=1)

        def correct():
            return capture_server.do_correct_answer(6, 1, {"sku": new_sku, "cid": cid_at(6, 1)})

        _code, said = _refusal_text(correct) or ("", "")
        inventory = Store().read().inventory
        card = inventory.cards["6/1"]
        checks.ok(
            bool(card.set_name and card.number and card.condition),
            "scope: the card has a set, a number and a condition to tell it by",
        )
        checks.equal(
            _refusal_data(correct).get("take_offs"),
            [
                {
                    "box": 6, "index": 1, "cid": cid_at(6, 1), "sku": old_sku, "name": card.name or "",
                    "set_name": card.set_name, "number": card.number, "condition": card.condition,
                    "place": join.said_place(inventory, 6, 1),
                    "leaving": 1, "copies": 1, "then": "correct again",
                }
            ],
            "signed in, the refusal offers one press that names the listing, the card's set, number, "
            "condition and place, the copies and the act",
        )
        checks.ok(
            "Take 1 Copy Off TCGplayer" in said and "next visit to Pricing" in said,
            "and it says where the check after the press runs",
            f"said: {said!r}",
        )
        checks.ok(
            "reads TCGplayer first and takes off only what is still too many" in said,
            "and it says the press reads first and may take nothing off",
            f"said: {said!r}",
        )
        checks.ok(
            said != ""
            and re.search(r"Match the store|Fetch your live listings", said, re.IGNORECASE) is None,
            "signed in, the refusal does not send him to the live check on the Runs screen",
            f"said: {said!r}",
        )

    _spare_copies_cover_live(checks)

    # The wait ends. A newer reading says TCGplayer holds none, the way `reconcile --live`
    # records it: through `observe_live`, never a hand-set count. A reading dated far ahead
    # outranks the `set()` stamp the fixture's live count carries.
    with isolated_home() as home:
        _sent_wrong_card(home, 7, old_sku, pushed=1, live=1)
        with Store().write() as snapshot:
            snapshot.inventory.listings[old_sku].observe_live(0, "2999-01-01T00:00:00+00:00")
        checks.equal(
            Store().read().inventory.listings[old_sku].live,
            0,
            "control: the newer reading took, and the old sku now reads live 0",
        )
        released = answers(
            checks,
            lambda: capture_server.do_correct_answer(7, 1, {"sku": new_sku, "cid": cid_at(7, 1)}),
            "once a newer reading puts the old sku at live 0 the correction answers: the "
            "wait ends, it is not a latch",
        )
        if released is not None:
            checks.equal(
                (released["sku"], released["released"]),
                (new_sku, {"pushed": 1}),
                "and it gives up the one pushed copy, as it always did",
            )

    # Sent, never live. The refusal reads `live` alone, not whether anything was sent and not
    # D59's committed count.
    with isolated_home() as home:
        _sent_wrong_card(home, 8, old_sku, pushed=1, live=0)
        sent = answers(
            checks,
            lambda: capture_server.do_correct_answer(8, 1, {"sku": new_sku, "cid": cid_at(8, 1)}),
            "a sent card whose old sku is pushed but not live answers",
        )
        if sent is not None:
            checks.equal(sent["released"], {"pushed": 1}, "and it releases the pushed copy")

    # A live twin. Two copies of one SKU, one sent and live (`<box>/1`, the older capture) and one
    # never sent (`<box>/2`). The SKU's `live` reads 1, but that copy is the twin's, not this one's.
    # Pinned on the store and not on the response shape: the twin's live copy is still on
    # TCGplayer, so no count moves, or a later correction of the twin would find `live` at 0.
    with isolated_home() as home:
        twin_key = _sent_wrong_card(home, 9, old_sku, twin=True, live=1)
        before_twin = _listing_and_card(twin_key, old_sku)
        label = "a live twin of the same sku does not block correcting an unsent copy"
        try:
            unsent = capture_server.do_correct_answer(9, 2, {"sku": new_sku, "cid": cid_at(9, 2)})
        except capture_server.BadRequest as caught:
            checks.ok(False, label, f"refused {caught.code}: {caught}")
            unsent = None
        except Exception as caught:  # noqa: BLE001 — any other raise is the failure
            checks.ok(False, label, f"raised {type(caught).__name__}: {caught}")
            unsent = None
        else:
            checks.ok(True, label)
        if unsent is not None:
            inventory = Store().read().inventory
            checks.equal(
                (inventory.cards["9/2"].sku, inventory.cards["9/1"].sku),
                (new_sku, old_sku),
                "and the unsent copy carries the new sku while its sent twin keeps the old one",
            )
            checks.equal(
                _listing_and_card(twin_key, old_sku)[1],
                before_twin[1],
                "and the twin's live copy is not released: pushed, staged, live and the live "
                "reading's stamp are as they were",
            )

    # The OLDER twin, with a copy unsent. The pool has no sent copy to point at: two on hand and one
    # out leave one copy unsent, and correcting either copy gives up that unsent one. Reading the
    # oldest capture as the sent copy refuses this correction and names a copy nobody can tell apart.
    with isolated_home() as home:
        older_key = _sent_wrong_card(home, 11, old_sku, twin=True, live=1)
        before_older = _listing_and_card(older_key, old_sku)
        label = "correcting the OLDER twin while a copy is unsent neither refuses nor releases"
        try:
            capture_server.do_correct_answer(11, 1, {"sku": new_sku, "cid": cid_at(11, 1)})
        except capture_server.BadRequest as caught:
            checks.ok(False, label, f"refused {caught.code}: {caught}")
        except Exception as caught:  # noqa: BLE001 — any other raise is the failure
            checks.ok(False, label, f"raised {type(caught).__name__}: {caught}")
        else:
            checks.ok(True, label)
            inventory = Store().read().inventory
            checks.equal(
                (inventory.cards["11/1"].sku, inventory.cards["11/2"].sku),
                (new_sku, old_sku),
                "and the corrected copy carries the new sku; the other copy keeps the old one",
            )
            checks.equal(
                _listing_and_card(older_key, old_sku)[1],
                before_older[1],
                "and the old sku's live copy is not released: the counts and the live stamp "
                "are as they were",
            )

    # THE NEVER-SENT COPY CAPTURED FIRST. A join binds a SKU to a copy before any listing file exists
    # (`bound_by="join"`), so the earliest capture can be the copy that was never sent. The sent copy
    # is the later one. Correcting the never-sent copy gives up nothing TCGplayer holds, so the SKU
    # keeps its pushed copy and the next join of the run offers nothing for it: one copy on hand,
    # one out. Reading the oldest capture as the sent copy released the pushed copy here and offered
    # one more copy than exists.
    with isolated_home() as home:
        _sent_wrong_card(home, 12, old_sku, twin=True, pushed=1, bound_by="join")
        corrected = answers(
            checks,
            lambda: capture_server.do_correct_answer(12, 1, {"sku": new_sku, "cid": cid_at(12, 1)}),
            "correcting the never-sent copy captured first answers",
        )
        if corrected is not None:
            checks.ok(
                not corrected.get("released"),
                "and it releases nothing: one copy is on hand unsent, so the copy given up "
                "was one nobody sent",
                f"answer was: {corrected!r}",
            )
        checks.equal(
            Store().read().inventory.listings[old_sku].pushed,
            1,
            "THE SKU KEEPS ITS ONE PUSHED COPY. The copy TCGplayer holds is still listed; "
            "nothing in the store says the corrected copy was the one sent",
        )
        # The run is joined again, as the operator would, so its table holds the SKU's row. Only the
        # still-listed copy is identified: the corrected copy now carries the new SKU, and a join reads
        # identifications, not the store.
        run_dir = home / "runs" / "2026-09-23-box12-01"
        runs.open_run(run_dir).write_identifications(
            identifications_for([(12, 2, "Acceptable Losses", "179/298", None)])
        )
        command(checks, "join", str(run_dir))
        # The worklist re-derives every row's figure from the store as it stands (`_unsent_ledger`),
        # so it is the offer a press would write. The run must be on it first: an absent row reads as
        # zero, and a run that was never listed would pass that way.
        worklist = pipeline_routes.do_pipeline_worklist(["2026-09-23-box12-01"])
        listed = [row["run"] for row in worklist["roster"]]
        checks.ok(
            "2026-09-23-box12-01" in listed,
            "scope: the run is on the worklist, so the figure below is its own",
            f"roster: {listed!r}",
        )
        row = next((r for r in worklist["skus"] if r["sku"] == old_sku), {"add_to_quantity": 0})
        checks.equal(
            row["add_to_quantity"],
            0,
            "and the worklist offers nothing for the old sku: one copy on hand, one listed, so "
            "there is no room. Reading the oldest capture as sent offered one more copy than exists",
        )


def _disputed_card(
    box: int, disputed_sku: str, other_sku: str, *,
    reason: str = routing.LISTING_DISPUTED, offers_disputed: bool = True, **counts: int,
) -> str:
    """One held card bound to `disputed_sku`, with an open review entry of `reason` that offers
    `other_sku` (and `disputed_sku` too, unless `offers_disputed` is False), and `disputed_sku`'s
    listing holding `counts`. The reason defaults to `listing_disputed`. The plain-path cases
    pass `free_reader_disagrees` or `cleared_answer_unreadable`, and a one-candidate group passes
    `offers_disputed=False`. Runs inside the caller's `isolated_home()`. Returns the card's
    position key.
    """
    rows = {
        disputed_sku: ("Jax, Icathia", "1/14"),
        other_sku: ("Jax, Unmatched", "2/14"),
    }
    capture_server.do_capture(capture_payload(box))
    key = f"{box}/1"
    with Store().write() as snapshot:
        for sku, (name, number) in rows.items():
            snapshot.skus.entries[sku] = SkuRow(
                product_line="Riftbound League of Legends Trading Card Game",
                set_name="Origins", product_name=name, number=number,
                rarity="Epic", condition="Near Mint", grade="Near Mint", printing=None,
                first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
            )
        snapshot.inventory.set_state(key, master.IDENTIFIED)
        snapshot.inventory.bind_sku(
            key, disputed_sku, bound_by="answer", skus=snapshot.skus,
            number_strategy="printed_code",
        )
        snapshot.inventory.cards[key].game = "riftbound"
        snapshot.inventory.cards[key].read_name = "Jax, Icathia"
        listing = snapshot.inventory.listing(disputed_sku, condition="Near Mint")
        for stage, count in counts.items():
            listing.set(stage, count)
        snapshot.review.upsert(
            entry(
                box, 1, reason=reason,
                candidates=[
                    {
                        "sku": sku, "name": name, "set": "Origins", "number": number,
                        "condition": "Near Mint", "market": "1.00", "rarity": "Epic",
                    }
                    for sku, (name, number) in rows.items()
                    if offers_disputed or sku == other_sku
                ],
            )
        )
    return key


PLAIN_ENTRY_REASONS = (routing.FREE_READER_DISAGREES, routing.CLEARED_ANSWER_UNREADABLE)


def check_review_answer_sent_copy(checks: Checks) -> None:
    """POST /review/<box>/<index>/answer with another SKU, on a card whose old copy is sent — the
    owner's word that one physical copy never stands under two SKUs, through both review doors.

    THE TWO DOORS. A `listing_disputed` entry takes `_answer_listing_disputed`'s branch
    (identity-follows-sku.md §8.1: "the D252 correction, unchanged in meaning"), which already
    releases the old copy. Every other entry takes the plain path, which used to bind the new SKU
    and leave the old copy counted, so one card was listed twice. Each reason runs the same rows,
    each on a fresh store.

    THE ROWS, per reason:
      sent, live >= 1       refuses `old_sku_still_live`. The card, the three counts, `live_as_of`
                            and every identity field stay as they were, the entry stays open, and
                            no listing record or answer line appears for the other SKU.
      sent, not live        answers. The old SKU gives up its copy (pushed 1 -> 0), and the card
                            carries the other SKU.
      same SKU, live >= 1   answers and changes nothing. A wait keyed on "any live copy" would
                            refuse here, so this row is the control against that over-reach.
      not sent              answers, and no count moves: an unsent copy backs no listing (D147).

    THE UNDO, plain path only. `{"undo": true}` gives the released copy back (pushed rises by one)
    and puts the old SKU on the card again, on two conditions the undo keeps:

      sold since the answer   the undo never raises pushed above the copies on hand. A sale does
                              not draw `pushed` down (D59), so the old SKU still reads one pushed
                              with no copy here, and giving the copy back would overstate it.
      answer already undone   a second undo gives nothing back. The reversed answer's line is
                              still the newest `answered` line at the position, so only the
                              reversal itself can stop a second one.
      retired copy counted    the undo gives the copy back up to the copies not sold, which counts
                              a retired copy as sent (D59), not up to the copies on hand.
    """
    checks.note("")
    checks.note("ANSWER A SENT CARD WITH ANOTHER SKU — the old copy is released, or the answer waits")

    disputed_sku, other_sku = "7100001", "7100002"
    answer = {"sku": other_sku, "condition": "Near Mint"}

    for reason in (routing.LISTING_DISPUTED,) + PLAIN_ENTRY_REASONS:
        tag = f"[{reason}]"

        with isolated_home():
            key = _disputed_card(65, disputed_sku, other_sku, reason=reason, pushed=1, live=1)
            before = _listing_and_card(key, disputed_sku)
            identity_before = Store().read().inventory.identity_snapshot(key)
            refusal(
                checks,
                lambda: capture_server.do_review_answer(65, 1, dict(answer, cid=cid_at(65, 1))),
                "old_sku_still_live",
                f"{tag} an answer with another sku refuses while the old sku has a live copy",
            )
            checks.equal(
                _listing_and_card(key, disputed_sku),
                before,
                f"{tag} and it wrote nothing to the card, the three counts or `live_as_of`",
            )
            checks.equal(
                Store().read().inventory.identity_snapshot(key),
                identity_before,
                f"{tag} and every identity field is as it was",
            )
            checks.ok(
                not Store().read().review.entries[key].cleared_by_human,
                f"{tag} and the entry stays open, so the question is asked again",
            )
            checks.ok(
                other_sku not in Store().read().inventory.listings
                and last_event(key).get("event") not in ("sku_corrected", "answered"),
                f"{tag} no listing record for the other sku, and no correction or answer line",
            )

        with isolated_home():
            key = _disputed_card(66, disputed_sku, other_sku, reason=reason, pushed=1, live=0)
            setup = _listing_and_card(key, disputed_sku)
            checks.equal(
                setup[1][:3],
                (1, 0, 0),
                f"{tag} setup: the old sku has one copy pushed and none staged or live",
            )
            answered = answers(
                checks,
                lambda: capture_server.do_review_answer(66, 1, dict(answer, cid=cid_at(66, 1))),
                f"{tag} control: with the old sku pushed but not live the answer succeeds",
            )
            if answered is not None and reason == routing.LISTING_DISPUTED:
                checks.equal(
                    (answered.get("corrected"), answered.get("previous_sku")),
                    (True, disputed_sku),
                    f"{tag} and it is the correction, replacing the disputed sku",
                )
            checks.equal(
                Store().read().inventory.cards[key].sku,
                other_sku,
                f"{tag} the card carries the other sku",
            )
            checks.equal(
                Store().read().inventory.listings[disputed_sku].pushed,
                0,
                f"{tag} and the old sku gives up its sent copy: pushed falls from one to none",
            )

        with isolated_home():
            key = _disputed_card(67, disputed_sku, other_sku, reason=reason, pushed=1, live=1)
            before = _listing_and_card(key, disputed_sku)
            answers(
                checks,
                lambda: capture_server.do_review_answer(
                    67, 1, {"sku": disputed_sku, "condition": "Near Mint", "cid": cid_at(67, 1)}
                ),
                f"{tag} control: the card's own sku, answered again while live, answers",
            )
            checks.equal(
                _listing_and_card(key, disputed_sku),
                before,
                f"{tag} and nothing changes: the sku, the three counts and `live_as_of`",
            )

        with isolated_home():
            key = _disputed_card(68, disputed_sku, other_sku, reason=reason)
            before = _listing_and_card(key, disputed_sku)
            answers(
                checks,
                lambda: capture_server.do_review_answer(68, 1, dict(answer, cid=cid_at(68, 1))),
                f"{tag} control: a card whose old copy is not sent answers with another sku",
            )
            checks.equal(
                _listing_and_card(key, disputed_sku)[1],
                before[1],
                f"{tag} and the old sku's counts do not move: an unsent copy backs no listing",
            )

        # Three copies on hand, two live: the two that stay cover them.
        with isolated_home():
            key = _disputed_card(95, disputed_sku, other_sku, reason=reason, pushed=3, live=2)
            _disputed_card(96, disputed_sku, other_sku, reason=reason)
            _disputed_card(97, disputed_sku, other_sku, reason=reason)
            if answers(
                checks,
                lambda: capture_server.do_review_answer(95, 1, dict(answer, cid=cid_at(95, 1))),
                f"{tag} the other copies cover every live copy, so the answer goes through",
            ) is not None:
                checks.equal(
                    (Store().read().inventory.cards[key].sku, _counts(disputed_sku)),
                    (other_sku, (2, 0, 2)),
                    f"{tag} the card moves and one sent copy of the old sku is given up, never a live one",
                )
                undo = (
                    capture_server.do_correct_answer
                    if reason == routing.LISTING_DISPUTED
                    else capture_server.do_review_answer
                )
                answers(
                    checks,
                    lambda undo=undo: undo(95, 1, {"undo": True, "cid": cid_at(95, 1)}),
                    f"{tag} the Undo goes through",
                )
                checks.equal(
                    (Store().read().inventory.cards[key].sku, _counts(disputed_sku)),
                    (disputed_sku, (3, 0, 2)),
                    f"{tag} and it gives the released copy back",
                )

        with isolated_home():
            key = _disputed_card(98, disputed_sku, other_sku, reason=reason, pushed=3, live=3)
            _disputed_card(99, disputed_sku, other_sku, reason=reason)
            _disputed_card(100, disputed_sku, other_sku, reason=reason)
            def held_answer():
                return capture_server.do_review_answer(98, 1, dict(answer, cid=cid_at(98, 1)))

            _code, said = _refusal_text(held_answer) or ("", "")
            checks.ok(
                _names_copies(said, 1),
                f"{tag} 3 on hand, 3 live: the refusal says one copy is to come down",
                f"said: {said!r}",
            )
            with mock.patch.object(send_routes, "_has_session", return_value=True):
                _code, said = _refusal_text(held_answer) or ("", "")
                offers = _refusal_data(held_answer).get("take_offs") or []
            checks.equal(
                [(offer["sku"], offer["then"]) for offer in offers],
                [(disputed_sku, "answer again")],
                f"{tag} signed in, the refused answer offers a press whose next act is to answer again",
            )
            checks.ok(
                "answer again" in said and "correct again" not in said,
                f"{tag} and it says to answer again, never to correct again",
                f"said: {said!r}",
            )

        if reason != routing.LISTING_DISPUTED:
            with isolated_home():
                key = _disputed_card(69, disputed_sku, other_sku, reason=reason, pushed=1, live=0)
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(69, 1, dict(answer, cid=cid_at(69, 1))),
                    f"{tag} the sent copy is answered away, so there is a release to undo",
                )
                pushed_answered = Store().read().inventory.listings[disputed_sku].pushed
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(69, 1, {"undo": True, "cid": cid_at(69, 1)}),
                    f"{tag} the answer's own undo goes through",
                )
                pushed_undone = Store().read().inventory.listings[disputed_sku].pushed
                checks.equal(
                    pushed_undone - pushed_answered,
                    1,
                    f"{tag} the undo gives the released copy back: pushed rises by one",
                )
                checks.equal(
                    Store().read().inventory.cards[key].sku,
                    disputed_sku,
                    f"{tag} and the old sku is on the card again",
                )

            with isolated_home():
                key = _disputed_card(70, disputed_sku, other_sku, reason=reason, pushed=1, live=0)
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(70, 1, dict(answer, cid=cid_at(70, 1))),
                    f"{tag} setup: the sent copy is answered away before the card is sold",
                )
                answers(
                    checks,
                    lambda: capture_server.do_mark_sold(70, 1, {"cid": cid_at(70, 1)}),
                    f"{tag} setup: the answered card is sold",
                )
                checks.equal(
                    Store().read().inventory.cards[key].state,
                    master.SOLD,
                    f"{tag} scope: the card is sold",
                )
                checks.equal(
                    Store().read().inventory.listings[disputed_sku].pushed,
                    0,
                    f"{tag} scope: the old sku has no pushed copy before the undo",
                )
                # A refused undo gives nothing back, and the check below accepts that.
                with suppress(capture_server.BadRequest):
                    capture_server.do_review_answer(70, 1, {"undo": True, "cid": cid_at(70, 1)})
                inventory = Store().read().inventory
                pushed_after = inventory.listings[disputed_sku].pushed
                on_hand = len(inventory.copies_on_hand(disputed_sku))
                checks.ok(
                    pushed_after <= on_hand,
                    f"{tag} the undo of a sold answer never raises pushed above the copies on hand",
                    f"pushed is {pushed_after} with {on_hand} copies on hand",
                )

            # The spare copy is what keeps the pool's unsent count above zero, so the second undo
            # gets past `undo_too_late` and only the reversal itself can stop it.
            with isolated_home():
                spare_sku = "7100003"
                key = _disputed_card(71, disputed_sku, other_sku, reason=reason, pushed=1, live=0)
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(71, 1, dict(answer, cid=cid_at(71, 1))),
                    f"{tag} setup: the sent copy is answered away",
                )
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(71, 1, {"undo": True, "cid": cid_at(71, 1)}),
                    f"{tag} setup: the first undo goes through",
                )
                _disputed_card(72, spare_sku, disputed_sku, reason=reason)
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(
                        72, 1, {"sku": disputed_sku, "condition": "Near Mint", "cid": cid_at(72, 1)}
                    ),
                    f"{tag} setup: a spare copy is bound to the disputed sku",
                )
                # A later run asks the same question again, as a listing dispute.
                with Store().write() as snapshot:
                    snapshot.review.upsert(
                        dataclasses.replace(snapshot.review.entries[key], reason=routing.LISTING_DISPUTED)
                    )
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(
                        71, 1, {"sku": disputed_sku, "condition": "Near Mint", "cid": cid_at(71, 1)}
                    ),
                    f"{tag} setup: the listing dispute is confirmed on the card's own sku",
                )
                checks.equal(
                    last_event(key).get("event"),
                    "identity_confirmed",
                    f"{tag} scope: the confirm writes no answer line",
                )
                checks.equal(
                    Store().read().inventory.listings[disputed_sku].pushed,
                    1,
                    f"{tag} scope: the old sku still has one pushed copy before the second undo",
                )
                # A refused second undo gives nothing back, and the check below accepts that.
                with suppress(capture_server.BadRequest):
                    capture_server.do_review_answer(71, 1, {"undo": True, "cid": cid_at(71, 1)})
                checks.equal(
                    Store().read().inventory.listings[disputed_sku].pushed,
                    1,
                    f"{tag} the second undo of one answer gives nothing back: pushed stays at one",
                )

            # A retired copy is still counted as sent (D59: `copies_not_sold` keeps a retirement,
            # because TCGplayer was never told). The undo gives the released copy back up to the
            # copies not sold, so a retired copy does not leave a sent copy with no room.
            with isolated_home():
                key = _disputed_card(93, disputed_sku, other_sku, reason=reason, pushed=2, live=0)
                _disputed_card(94, disputed_sku, other_sku, reason=reason)
                with Store().write() as snapshot:
                    snapshot.inventory.set_state("94/1", master.RETIRED)
                capture_server.do_capture(capture_payload(95))
                inventory = Store().read().inventory
                checks.equal(
                    (
                        inventory.listings[disputed_sku].pushed,
                        len(inventory.copies_on_hand(disputed_sku)),
                        len(inventory.copies_not_sold(disputed_sku)),
                    ),
                    (2, 1, 2),
                    f"{tag} scope: two copies pushed, one on hand and two not sold, the retired copy among them",
                )
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(93, 1, dict(answer, cid=cid_at(93, 1))),
                    f"{tag} setup: the sent copy is answered to the other sku",
                )
                checks.equal(
                    Store().read().inventory.listings[disputed_sku].pushed,
                    1,
                    f"{tag} scope: the release takes one, so pushed falls from two to one",
                )
                answers(
                    checks,
                    lambda: capture_server.do_review_answer(93, 1, {"undo": True, "cid": cid_at(93, 1)}),
                    f"{tag} the undo goes through",
                )
                checks.equal(
                    Store().read().inventory.listings[disputed_sku].pushed,
                    2,
                    f"{tag} the undo gives the released copy back up to the copies not sold: pushed rises to two",
                )


def _group_answer_sent_copies(checks: Checks) -> None:
    """POST /review/group-answer over cards whose old copies are sent — the same owner's word as
    `check_review_answer_sent_copy`, through the group door. It is the second block of
    `check_identity_binding`'s group-answer case, and that case's own fixtures never carry a SKU.

    Each member binds through the single route's own write, so each sent old copy is released
    with it, and one member's own undo gives its copy back. A group with one sent copy still live
    refuses as a whole and writes nothing: the passing member keeps its copy, its SKU and its
    queue entry, and gets no answer line.

    TWO MEMBERS ON ONE OLD SKU share its pool (D147), so the release follows the copies, not the
    order the members come in. With both copies sent, the group releases two. With one copy unsent,
    the first member takes that copy and releases nothing, and the second releases the one sent copy.
    """
    checks.note("")
    checks.note("GROUP ANSWER OVER SENT COPIES — each old copy is released, or the group waits")

    cond = "Near Mint"

    def member(box: int, sku: str) -> dict:
        return {"box": box, "index": 1, "sku": sku, "condition": cond, "cid": cid_at(box, 1)}

    with isolated_home():
        _disputed_card(
            73, "7300001", "7300011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=1,
        )
        _disputed_card(
            74, "7300002", "7300012", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=1,
        )
        answers(
            checks,
            lambda: capture_server.do_review_group_answer(
                {"answers": [member(73, "7300011"), member(74, "7300012")]}
            ),
            "a homogeneous group of sent cards answers",
        )
        inventory = Store().read().inventory
        checks.equal(
            (inventory.listings["7300001"].pushed, inventory.listings["7300002"].pushed),
            (0, 0),
            "each member's old copy is released: pushed falls from one to none on both",
        )
        checks.equal(
            (inventory.cards["73/1"].sku, inventory.cards["74/1"].sku),
            ("7300011", "7300012"),
            "and each card carries its new sku",
        )

        pushed_answered = inventory.listings["7300001"].pushed
        answers(
            checks,
            lambda: capture_server.do_review_answer(73, 1, {"undo": True, "cid": cid_at(73, 1)}),
            "one member's own undo goes through",
        )
        pushed_undone = Store().read().inventory.listings["7300001"].pushed
        checks.equal(
            pushed_undone - pushed_answered,
            1,
            "and it gives that member's released copy back: pushed rises by one",
        )

    with isolated_home():
        _disputed_card(
            75, "7400001", "7400011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=1, live=0,
        )
        _disputed_card(
            76, "7400002", "7400012", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=1, live=1,
        )
        passing_before = _listing_and_card("75/1", "7400001")
        holding_before = _listing_and_card("76/1", "7400002")
        caught = _refusal_text(
            lambda: capture_server.do_review_group_answer(
                {"answers": [member(75, "7400011"), member(76, "7400012")]}
            )
        )
        checks.ok(
            caught is not None,
            "a group with one sent copy still live refuses",
            "the group was written",
        )
        code, said = caught or ("", "")
        checks.equal(
            code,
            "group_entry_refused",
            "as a whole, under the group route's own per-position code",
        )
        checks.ok(
            "TCGplayer" in said,
            "and the message says why: TCGplayer still shows that copy live",
            said,
        )
        checks.ok(
            "Reload the queue" not in said,
            "a group refused only for a live copy asks for no reload, which cannot help it",
            said,
        )
        checks.equal(
            _refusal_data(
                lambda: capture_server.do_review_group_answer(
                    {"answers": [member(75, "7400011"), member(76, "7400012")]}
                )
            ).get("stale"),
            False,
            "and `data.stale` is false where every refusal is a copy still live",
        )
        checks.equal(
            _listing_and_card("75/1", "7400001"),
            passing_before,
            "the passing member is not written: its card, counts and `live_as_of` stay as they were",
        )
        checks.equal(
            _listing_and_card("76/1", "7400002"),
            holding_before,
            "and the refused member is not written either",
        )
        checks.ok(
            last_event("75/1").get("event") != "answered",
            "and the passing member has no answer line",
        )

        # A card with no queue entry beside the live one: that one a reload can help.
        capture_server.do_capture(capture_payload(82))

        def mixed():
            return capture_server.do_review_group_answer(
                {"answers": [member(76, "7400012"), member(82, "7400012")]}
            )

        _code, said = _refusal_text(mixed) or ("", "")
        checks.ok(
            "Reload the queue and filter again" in said and "TCGplayer" in said,
            "beside a member the screen is behind on, the reload is still asked and the live copy still said",
            said,
        )
        checks.equal(
            _refusal_data(mixed).get("stale"), True, "and `data.stale` is true for the member a reload can help"
        )

    # Five copies on hand, three live, so two are spare: a group of two goes, a group of three waits.
    def five_of_one_sku() -> None:
        for box in range(83, 88):
            _disputed_card(
                box, "7700001", "7700011", reason=routing.FREE_READER_DISAGREES,
                offers_disputed=False, **({"pushed": 5, "live": 3} if box == 83 else {}),
            )

    def group(*boxes: int):
        return capture_server.do_review_group_answer(
            {"answers": [member(box, "7700011") for box in boxes]}
        )

    with isolated_home():
        five_of_one_sku()
        if answers(
            checks, lambda: group(83, 84), "a group of two that needs both spare copies goes through"
        ) is not None:
            checks.equal(_counts("7700001"), (3, 0, 3), "and it gives up one sent copy for each member")
            for box in (83, 84):
                answers(
                    checks,
                    lambda box=box: capture_server.do_review_answer(box, 1, {"undo": True, "cid": cid_at(box, 1)}),
                    f"the Undo of the member in box {box} goes through",
                )
            checks.equal(_counts("7700001"), (5, 0, 3), "and the two Undos give both copies back")

    with isolated_home():
        five_of_one_sku()
        before = [_listing_and_card(f"{box}/1", "7700001") for box in (83, 84, 85)]
        code, said = _refusal_text(lambda: group(83, 84, 85)) or ("", "")
        checks.equal(code, "group_entry_refused", "a group of three, one more than the spares, refuses")
        checks.ok(
            _names_copies(said, 1), "and the refusal says one copy is to come down", f"said: {said!r}"
        )
        checks.equal(
            [_listing_and_card(f"{box}/1", "7700001") for box in (83, 84, 85)],
            before,
            "and it refuses whole: no member is written",
        )

    # Two members wait on two old SKUs: each listing gets its own press.
    with isolated_home(), mock.patch.object(send_routes, "_has_session", return_value=True):
        for box, old, new in ((88, "7800001", "7800011"), (89, "7800002", "7800012")):
            _disputed_card(
                box, old, new, reason=routing.FREE_READER_DISAGREES, offers_disputed=False, pushed=1, live=1,
            )
        def both():
            return capture_server.do_review_group_answer(
                {"answers": [member(88, "7800011"), member(89, "7800012")]}
            )

        offers = _refusal_data(both).get("take_offs") or []
        checks.equal(
            sorted((offer["sku"], offer["box"], offer["copies"], offer["then"]) for offer in offers),
            [("7800001", 88, 1, "answer again"), ("7800002", 89, 1, "answer again")],
            "a group that waits on two listings offers one press for each",
        )
        _code, said = _refusal_text(both) or ("", "")
        inventory = Store().read().inventory
        checks.ok(
            all(join.said_place(inventory, box, 1) in said for box in (88, 89)),
            "and the group refusal names the card of each listing",
            f"said: {said!r}",
        )
        checks.equal(
            said.count("reads TCGplayer first"),
            1,
            "and it says how the press works once, not once for each listing",
        )

        # The same two listings, each with a take-off that TCGplayer has not shown yet.
        for stamp, sku, kind in (
            ("20261027-100000", "7800001", "send"),
            ("20261027-100100", "7800002", send_routes.KIND_DOWNLOAD),
        ):
            send_routes._write(
                send_routes.sends_dir() / stamp,
                {"kind": kind, "at": "2026-10-27T10:00:00+00:00", "copies": {}, "taken_off": {sku: 1}},
            )
        _code, said = _refusal_text(both) or ("", "")
        checks.ok(
            all(join.said_place(inventory, box, 1) in said for box in (88, 89)) and "take_offs" not in _refusal_data(both),
            "scope: both listings wait on their take-off, and no second press is offered",
            f"said: {said!r}",
        )
        checks.equal(
            (said.count("already waiting"), said.count("Open Pricing")),
            (1, 1),
            "a group that waits on two take-offs says so once, not once for each listing",
        )
        checks.ok(
            "Upload each file you downloaded" in said,
            "and it still says to upload the file that was downloaded",
            f"said: {said!r}",
        )

    # Two members whose old copies are one SKU share its pool, so what each one releases
    # follows the copies on hand, not the order the members are answered in.
    with isolated_home():
        _disputed_card(
            77, "7500001", "7500011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=2,
        )
        _disputed_card(
            78, "7500001", "7500011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False,
        )
        inventory = Store().read().inventory
        checks.equal(
            (inventory.listings["7500001"].pushed, len(inventory.copies_on_hand("7500001"))),
            (2, 2),
            "scope: two copies of the shared old sku are on hand, and both are pushed",
        )
        answers(
            checks,
            lambda: capture_server.do_review_group_answer(
                {"answers": [member(77, "7500011"), member(78, "7500011")]}
            ),
            "two members sharing a sent old sku answer as a group",
        )
        inventory = Store().read().inventory
        checks.equal(
            inventory.listings["7500001"].pushed,
            0,
            "both sent copies are released: pushed falls from two to none",
        )
        checks.equal(
            (inventory.cards["77/1"].sku, inventory.cards["78/1"].sku),
            ("7500011", "7500011"),
            "and both cards carry the new sku",
        )

    # One copy of the shared old sku is unsent, and the card holding it is not in the group.
    # The first member takes the unsent copy and releases nothing; the second releases the one
    # sent copy. Pushed falls from two to one, not to none.
    with isolated_home():
        _disputed_card(
            79, "7600001", "7600011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False, pushed=2,
        )
        _disputed_card(
            80, "7600001", "7600011", reason=routing.FREE_READER_DISAGREES,
            offers_disputed=False,
        )
        _disputed_card(81, "7600001", "7600012", reason=routing.FREE_READER_DISAGREES)
        inventory = Store().read().inventory
        checks.equal(
            (inventory.listings["7600001"].pushed, len(inventory.copies_on_hand("7600001"))),
            (2, 3),
            "scope: three copies of the shared old sku are on hand, two of them pushed, so one is unsent",
        )
        answers(
            checks,
            lambda: capture_server.do_review_group_answer(
                {"answers": [member(79, "7600011"), member(80, "7600011")]}
            ),
            "two members sharing an old sku with one unsent copy answer as a group",
        )
        inventory = Store().read().inventory
        checks.equal(
            inventory.listings["7600001"].pushed,
            1,
            "one sent copy is released and the unsent one is taken, not released: pushed falls from two to one",
        )


def _refusal_and_row_say_one_name(checks: Checks) -> None:
    """The refusal's words for a run are the words its row on Past Runs draws. `run_names.json` holds the rows
    and the words, and `app/tests/run-panel.spec.ts` draws the same rows. Here the server must send those rows
    and say those words."""
    shared = json.loads(Path(__file__).with_name("run_names.json").read_text())
    with isolated_home():
        for number, name in shared["boxes"].items():
            for _ in range(2):
                capture_server.do_capture(capture_payload(int(number)))
            capture_server.do_put_box(int(number), {"name": name})
        bids = {int(number): Store().read().inventory.box(int(number)).bid for number in shared["boxes"]}
        for run in shared["runs"]:
            row = run["row"]
            manifest: dict = {"created_at": run["created_at"]}
            if row["scope"]:
                manifest["scope"] = dict(row["scope"], bid=bids[row["box"]])
            if row["photographed"] is not None:
                manifest["submitted"] = [str(i) for i in range(row["photographed"])]
            if "holds" in run:
                places = (place.split("/") for place in run["holds"])
                manifest["cards"] = {f"{b}/{i}": {"cid": cid_at(int(b), int(i))} for b, i in places}
            directory = files.runs_dir() / run["run"]
            directory.mkdir(parents=True)
            (directory / "manifest.json").write_text(json.dumps(manifest))
        with central_clock("2026-12-20T12:00"):
            for number in shared["deleted"]:
                capture_server.do_delete_box(number)

        for run in shared["runs"]:
            sent = pipeline_routes._summary(files.runs_dir() / run["run"])
            row = {key: sent[key] for key in run["row"]}
            if row["scope"]:
                row["scope"] = {key: value for key, value in row["scope"].items() if key != "bid"}
            row["already_answered"] = row["already_answered"] or 0
            checks.equal(row, run["row"], f"the server sends the shared row of {run['run']}")
            checks.equal(
                capture_server._runs_to_pick([run["run"]]),
                [run["said"]],
                f"the refusal says {run['run']} in the words of its row",
            )


def check_identity_binding(checks: Checks) -> None:
    """identity-follows-sku.md, lane 3a's own coverage. Every server writer that sets a SKU
    binds through `Inventory.bind_sku` — never `set_state` with an identity kwarg — the new
    confirm press and its undo, and how a `listing_disputed` answer routes on `#/review`.

    D252's own three checks (`check_correct_answer`, `check_correct_answer_live_release`,
    `check_catalog_set_rarity_match`, right beside this one) already prove
    `do_correct_answer`'s field values are unchanged now that it writes them through
    `bind_sku` — the point of THIS section is the bookkeeping those checks never looked at:
    `bound_by`, `identity_source`, and the `skus` table row each writer upserts before it
    binds.
    """
    checks.note("")
    checks.note("IDENTITY BINDING — every SKU writer through bind_sku "
                "(identity-follows-sku.md)")

    _refusal_and_row_say_one_name(checks)

    # ------------------------------------------------------ do_review_answer: bound_by=answer
    with isolated_home():
        capture_server.do_capture(capture_payload(60))
        with Store().write() as snapshot:
            snapshot.inventory.set_state("60/1", master.IDENTIFIED)
            snapshot.review.upsert(entry(60, 1))  # default candidates: both of CANDIDATES
            snapshot.inventory.cards["60/1"].run = "2026-12-15-box60-01"
        # Made at 6:16 PM Central on Dec 14: the run's name holds the next day.
        made = files.runs_dir() / "2026-12-15-box60-01"
        made.mkdir(parents=True)
        (made / "manifest.json").write_text(json.dumps({"created_at": "2026-12-15T00:16:00+00:00"}))

        picked = CANDIDATES[0]

        # §4.2's review round: "no partial upsert into skus" — a review answer REFUSES a
        # SKU the table does not already hold, rather than inventing a partial row off the
        # candidate's own abbreviated shape. Checked BEFORE seeding, so this is a real red
        # rather than an assumed one.
        refusal(
            checks,
            lambda: capture_server.do_review_answer(
                60, 1, {"sku": picked["sku"], "condition": picked["condition"], "cid": cid_at(60, 1)}
            ),
            "sku_unknown",
            "answering a sku the `skus` table has never seen refuses — a review answer "
            "binds to a row the table ALREADY holds, never one it invents",
        )
        said = _refusal_text(
            lambda: capture_server.do_review_answer(
                60, 1, {"sku": picked["sku"], "condition": picked["condition"], "cid": cid_at(60, 1)}
            )
        )
        sentence = said[1] if said else ""
        checks.ok(
            re.search(r"Nothing was (written|changed)", sentence) is not None,
            "the sku_unknown refusal says that nothing was written",
            sentence,
        )
        checks.ok(
            re.search(rf"(?<!SKU )\b{picked['sku']}\b", sentence) is None,
            "the sku_unknown refusal shows no number without saying what it is",
            sentence,
        )
        checks.ok(
            "On Review, open Past Runs" in sentence,
            "the sku_unknown refusal names the screen its remedy is on, since Inventory says it too",
            sentence,
        )
        checks.ok(
            "the card's run" in sentence and "open Match" in sentence,
            "and the card's own run and its Match step, where the fetch can ask for this card's set",
            sentence,
        )
        checks.ok(
            "pick the card's run that says " in sentence and ", Dec 14, 2026 at 6:16 PM, open Match" in sentence,
            "and the run by the Central day and time of its own stamp, as Past Runs says them",
            sentence,
        )
        checks.ok(
            "Details" not in sentence,
            "and, with the day said, it does not point at Details for the run's name",
            sentence,
        )

        # RUNS OF ONE DAY. Past Runs draws a run's box, its count of cards, its day and its time.
        capture_server.do_put_box(60, {"name": "Commons"})

        def made_run(name: str, created: str, box: int, cards: int) -> None:
            directory = files.runs_dir() / name
            directory.mkdir(parents=True, exist_ok=True)
            (directory / "manifest.json").write_text(
                json.dumps({"created_at": created, "scope": {"box": box, "whole_box": False, "cards": cards}})
            )

        def refused_said() -> str:
            said = _refusal_text(
                lambda: capture_server.do_review_answer(
                    60, 1, {"sku": picked["sku"], "condition": picked["condition"], "cid": cid_at(60, 1)}
                )
            )
            return said[1] if said else ""

        made_run("2026-12-15-box60-01", "2026-12-15T00:16:00+00:00", 60, 12)
        made_run("2026-12-10-box61-01", "2026-12-10T18:00:00+00:00", 61, 7)
        lone = refused_said()
        checks.ok(
            "pick the card's run that says Commons, 12 Cards, Dec 14, 2026 at 6:16 PM, open Match" in lone,
            "the only run of its day is named by its box, count, day and time too",
            lone,
        )
        # In the card's run's own minute, over another box with another count.
        made_run("2026-12-14-box61-02", "2026-12-15T00:16:30+00:00", 61, 7)
        shared = refused_said()
        checks.ok(
            "Commons" in shared,
            "with two runs on one day, the refusal names the card's run by its box",
            shared,
        )
        checks.ok(
            re.search(r"\b12 Cards\b", shared) is not None and re.search(r"\b7 Cards\b", shared) is None,
            "with two runs on one day, the refusal gives the card's run's count of cards, not the other run's",
            shared,
        )
        checks.ok(
            "Commons, 12 Cards, Dec 14, 2026 at 6:16 PM, open Match" in shared,
            "control: runs of one minute whose box or count differ say the time with no seconds",
            shared,
        )
        # A third run of that day reads like the card's run: only the start time differs. It claims a card of the
        # box, or Past Runs draws it as a run of a deleted box, which reads otherwise.
        capture_server.do_capture(capture_payload(60))
        with Store().write() as snapshot:
            snapshot.inventory.cards["60/2"].run = "2026-12-14-box60-03"
        made_run("2026-12-14-box60-03", "2026-12-14T21:30:00+00:00", 60, 12)
        alike = refused_said()
        checks.ok(
            "Commons, 12 Cards, Dec 14, 2026 at 6:16 PM, open Match" in alike,
            "two runs of one day that read the same but for their time are told apart by the card's run's Central time",
            alike,
        )
        made_run("2026-12-14-box60-03", "2026-12-15T00:16:40+00:00", 60, 12)
        one_minute = refused_said()
        checks.ok(
            "Commons, 12 Cards, Dec 14, 2026 at 6:16:00 PM, open Match" in one_minute,
            "and where those two started in one minute, the time gives the seconds",
            one_minute,
        )
        with Store().write() as snapshot:
            snapshot.inventory.cards["60/1"].run = None
        said = _refusal_text(
            lambda: capture_server.do_review_answer(
                60, 1, {"sku": picked["sku"], "condition": picked["condition"], "cid": cid_at(60, 1)}
            )
        )
        checks.ok(
            "The card's Details on Inventory name its run." in (said[1] if said else ""),
            "with no day to say, the refusal points at Details for the run's name",
            said,
        )
        checks.ok(
            Store().read().inventory.cards["60/1"].sku is None,
            "and that refusal wrote nothing onto the card",
        )

        # THE TABLE IS SEEDED THE WAY A REAL FETCH OR `banchi skus adopt` WOULD FILL IT —
        # never by this route. `_seed_sku_table` folds through the real
        # `pipeline/skus.py:apply_rows`, the SAME fold `do_pipeline_export`/`do_live_export`
        # use (proved by `check_export_fetch`'s own two new assertions).
        with Store().write() as snapshot:
            _seed_sku_table(snapshot, CANDIDATES)

        answers(
            checks,
            lambda: capture_server.do_review_answer(
                60, 1, {"sku": picked["sku"], "condition": picked["condition"], "cid": cid_at(60, 1)}
            ),
            "and now that the table holds the row, an ordinary D4 answer succeeds",
        )
        card = Store().read().inventory.cards["60/1"]
        checks.equal(
            (card.sku, card.bound_by, card.identity_source),
            (picked["sku"], "answer", master.IDENTITY_SKU),
            "§4.1: the answer binds through `bind_sku`, and `bound_by`/`identity_source` "
            "say so — two fields no version of this route wrote before lane 3a",
        )
        checks.equal(
            card.name,
            picked["name"],
            "and the identity name follows the SKU rather than being left as the read "
            "(§4.2: the OLD route 'leaves name and number as the read')",
        )
        events = Store().history()
        checks.ok(
            any(
                e.get("event") == "sku_bound" and e.get("position") == "60/1"
                for e in events
            ),
            "bind_sku's own history line lands beside the route's",
        )
        checks.ok(
            any(
                e.get("event") == "answered" and e.get("position") == "60/1"
                for e in events
            ),
            "and the route's own `answered` line is UNCHANGED — every existing D4 reader "
            "still finds it",
        )

        # D28: UNDO MUST BE EXACT. The card started never-bound; its undo must restore
        # exactly that, through `Inventory.restore_identity` — no field-by-field code left
        # in `_reverse_answer` (review round, identity-follows-sku.md §8).
        answers(
            checks,
            lambda: capture_server.do_review_answer(60, 1, {"undo": True, "cid": cid_at(60, 1)}),
            "the answer's own undo goes through",
        )
        _assert_identity_round_trip(
            checks,
            NEVER_BOUND_IDENTITY_SNAPSHOT,
            Store().read().inventory.identity_snapshot("60/1"),
            "do_review_answer's undo",
        )

    # ------------------------------------------------ do_review_group_answer: group_answer
    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(61))
        cond = CANDIDATES[0]["condition"]
        with Store().write() as snapshot:
            for i in range(1, 4):
                snapshot.inventory.set_state(f"61/{i}", master.IDENTIFIED)
            for i, sku in ((1, "9201"), (2, "9202"), (3, "9203")):
                snapshot.review.upsert(
                    entry(61, i, candidates=[dict(CANDIDATES[0], sku=sku)])
                )
        # Before the table holds the rows: every card is refused for its listing, which no reload brings.
        unlisted = [
            {"box": 61, "index": i, "sku": f"920{i}", "condition": cond, "cid": cid_at(61, i)}
            for i in range(1, 4)
        ]
        caught = checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_review_group_answer({"answers": unlisted}),
            "a group of unlisted cards refuses",
        )
        code, said = (getattr(caught, "code", ""), str(caught))
        checks.equal(code, "group_entry_refused", "a group of unlisted cards is refused whole")
        checks.equal(
            (getattr(caught, "data", None) or {}).get("stale"),
            False,
            "and `data.stale` says that a reload cannot help a listing that is in no export",
        )
        checks.ok(
            all(join.said_place(Store().read().inventory, 61, i) in said for i in range(1, 4)),
            "and each card is named with its box, since a group can span boxes",
            said,
        )
        # A card with no queue entry beside them: that one a reload can help.
        capture_server.do_capture(capture_payload(61))
        mixed = checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_review_group_answer(
                {"answers": unlisted + [{"box": 61, "index": 4, "sku": "9204", "condition": cond, "cid": cid_at(61, 4)}]}
            ),
            "a group of unlisted cards and one that is not queued refuses",
        )
        checks.equal(
            (getattr(mixed, "data", None) or {}).get("stale"),
            True,
            "and `data.stale` says that a reload can help where one refusal is not about a listing",
        )
        checks.equal(
            (said.count("in no export"), said.count("On Review, open Past Runs")),
            (1, 1),
            "the unlisted cards are said once, with one remedy that names Review",
        )
        checks.ok(all(f"Card {i}" in said for i in range(1, 4)), "and each of them is named", said)
        checks.ok("Reload the queue" not in said, "and no reload is offered for a listing no reload brings", said)
        with Store().write() as snapshot:
            _seed_sku_table(
                snapshot,
                [dict(CANDIDATES[0], sku=sku) for sku in ("9201", "9202", "9203")],
            )
        answers(
            checks,
            lambda: capture_server.do_review_group_answer(
                {
                    "answers": [
                        {"box": 61, "index": 1, "sku": "9201", "condition": cond, "cid": cid_at(61, 1)},
                        {"box": 61, "index": 2, "sku": "9202", "condition": cond, "cid": cid_at(61, 2)},
                        {"box": 61, "index": 3, "sku": "9203", "condition": cond, "cid": cid_at(61, 3)},
                    ]
                }
            ),
            "a homogeneous group answers",
        )
        for i, sku in ((1, "9201"), (2, "9202"), (3, "9203")):
            card = Store().read().inventory.cards[f"61/{i}"]
            checks.equal(
                (card.sku, card.bound_by, card.identity_source),
                (sku, "group_answer", master.IDENTITY_SKU),
                f"§4.2: 61/{i} binds through `bind_sku(bound_by=group_answer)` too, one "
                f"bind per card, against the row the table already held",
            )

        # D28: undo must be exact — one member's own undo, per D29's shape (the write is
        # all-or-nothing, the reversal is per card, through `do_review_answer`).
        answers(
            checks,
            lambda: capture_server.do_review_answer(61, 1, {"undo": True, "cid": cid_at(61, 1)}),
            "one group member's own undo goes through",
        )
        _assert_identity_round_trip(
            checks,
            NEVER_BOUND_IDENTITY_SNAPSHOT,
            Store().read().inventory.identity_snapshot("61/1"),
            "do_review_group_answer's per-card undo",
        )

    # ------------------------------------------------ do_review_group_answer: sent copies
    _group_answer_sent_copies(checks)

    # ------------------------------------------------ do_correct_answer: bound_by=correction
    with isolated_home() as home:
        old_sku, new_sku = "8926937", "8925897"
        run_dir = home / "runs" / "2026-09-24-box62-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps(
                {
                    "created_at": "2026-09-24T00:00:00+00:00",
                    "joined": True,
                    "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
                }
            )
        )
        capture_server.do_capture(capture_payload(62, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.cards["62/1"].game = "riftbound"
            snapshot.inventory.cards["62/1"].run = "2026-09-24-box62-01"
            snapshot.inventory.set_state("62/1", master.IDENTIFIED)
            _bind(snapshot, "62/1", old_sku, game="riftbound")
        before_correction = Store().read().inventory.identity_snapshot("62/1")
        answers(
            checks,
            lambda: capture_server.do_correct_answer(62, 1, {"sku": new_sku, "cid": cid_at(62, 1)}),
            "a correction succeeds",
        )
        card = Store().read().inventory.cards["62/1"]
        checks.equal(
            (card.bound_by, card.identity_source),
            ("correction", master.IDENTITY_SKU),
            "§4.2: `do_correct_answer` binds through `bind_sku(bound_by=correction)` too — "
            "the D252 field values themselves are proved unchanged by "
            "`check_correct_answer`, right beside this section",
        )
        checks.ok(
            Store().read().skus.entries.get(new_sku) is not None,
            "and the new row is upserted into the `skus` table before the bind — "
            "`do_correct_answer` is the one writer left that still fills the table, "
            "because it re-reads a real row off the export (D77) and folds it whole "
            "through `_fold_export_row`, never a partial one",
        )
        last = last_event("62/1")
        checks.equal(
            last.get("event"),
            "sku_corrected",
            "and `sku_corrected` is STILL the last event — bind_sku's own `sku_bound` line "
            "lands first, so `_reverse_correction`'s `last-event` reader is unaffected",
        )

        undone = answers(
            checks,
            lambda: capture_server.do_correct_answer(62, 1, {"undo": True, "cid": cid_at(62, 1)}),
            "and its undo goes through `Inventory.restore_identity` (§8, review round) — "
            "no field-by-field code left in `_reverse_correction`",
        )
        if undone is not None:
            checks.equal(undone["sku"], old_sku, "the old sku is restored")
        _assert_identity_round_trip(
            checks,
            before_correction,
            Store().read().inventory.identity_snapshot("62/1"),
            "do_correct_answer's undo",
        )

    # ---------------------------------------------------- POST .../confirm and its undo (§8.1)
    with isolated_home():
        held_sku = "7000001"
        held_row = SkuRow(
            product_line="Riftbound League of Legends Trading Card Game",
            set_name="Origins",
            product_name="Master Yi, Wuju Master",
            number="191/219",
            rarity="Rare",
            condition="Near Mint",
            grade="Near Mint",
            printing=None,
            first_seen=1_700_000_000,
            last_seen=1_700_000_000,
            source="t7-fixture",
            raw={},
        )
        for _ in range(4):
            capture_server.do_capture(capture_payload(63))
        with Store().write() as snapshot:
            snapshot.skus.entries[held_sku] = held_row
            # 63/1 — the held card: a SKU already on it, a read that disputes it, and
            # `identity_source = read` — §7.3's own T5 shape ("write identity_source =
            # read. Leave every identity field exactly as it is today"). `hold_sku`, the
            # sanctioned writer for exactly this shape (§4.1), in place of the retired
            # `set_state(sku=...)` shortcut.
            snapshot.inventory.set_state("63/1", master.IDENTIFIED)
            snapshot.inventory.hold_sku(
                "63/1", held_sku, skus=snapshot.skus, read_disputes=True
            )
            snapshot.inventory.cards["63/1"].game = "riftbound"
            snapshot.inventory.cards["63/1"].read_name = "Yi, Ionia"
            # §3.1: "read: ...the identity fields equal the evidence fields" — a real held
            # card's `name` already equals its own `read_name`, so the fixture sets both
            # rather than leaving `name` at its default and asking the confirm's undo to
            # derive one restore_identity was never built to derive. `identity_source` and
            # `read_disputes` are already `hold_sku`'s own doing, above.
            snapshot.inventory.cards["63/1"].name = "Yi, Ionia"
            # 63/2 — never identified, for `not_identified`.
            # 63/3 — sold, for `card_departed`. `held_row`'s own row, already in the
            # table above — `bind_sku` directly rather than `_bind`, which would plant a
            # second, different fake row under the same `held_sku` key.
            snapshot.inventory.set_state("63/3", master.IDENTIFIED)
            snapshot.inventory.bind_sku(
                "63/3", held_sku, bound_by="answer", skus=snapshot.skus,
                number_strategy="printed_code",
            )
            snapshot.inventory.set_state("63/3", master.SOLD)
            # 63/4 — a SKU with no row in the table, for `sku_unknown`. DIRECT FIELD
            # WRITE: this is the one state neither `bind_sku` nor `hold_sku` can build —
            # both refuse `SkuUnknown` on a sku with no row, and this fixture needs the
            # card to already carry one anyway, to prove the route refuses it too.
            snapshot.inventory.set_state("63/4", master.IDENTIFIED)
            snapshot.inventory.cards["63/4"].sku = "7000404"
            snapshot.inventory.cards["63/4"].condition = "Near Mint"
            snapshot.inventory.cards["63/4"].game = "riftbound"

        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(99, 99, {"cid": cid_at(99, 99)}),
            "card_not_found",
            "a confirm for a position with no record refuses",
        )
        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 3, {"cid": cid_at(63, 3)}),
            "card_departed",
            "a confirm on a sold card refuses — a departed card's identity is frozen (D134)",
        )
        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 2, {"cid": cid_at(63, 2)}),
            "not_identified",
            "a confirm on a card with no SKU refuses — there is no listing to confirm",
        )
        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 4, {"cid": cid_at(63, 4)}),
            "sku_unknown",
            "a confirm whose SKU is not in the `skus` table refuses rather than guessing",
        )
        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 1, {"sku": "anything", "cid": cid_at(63, 1)}),
            "field_not_settable",
            "confirm never takes a `sku` in the body — it confirms the card's own current "
            "one, or it is `do_correct_answer`'s job",
        )

        # identity-follows-sku.md §5.4/§8.1, review round: "Listed as"/"Read as" ride on
        # `GET /inventory/<box>` too — the route Details' initial render reads, before any
        # press. 63/1 is held: shown (`name`) equals the read by construction, so
        # `listing_differs` is the only one of the two that should be true here.
        before_box = capture_server.do_inventory_box(63)["cards"]["63/1"]
        checks.equal(
            before_box.get("listing"),
            {"name": "Master Yi, Wuju Master", "number": "191/219", "printed_total": None},
            "`_listing_decoration` reads the `skus` table off the card's own SKU and "
            "composes it exactly as `bind_sku` would",
        )
        checks.equal(
            before_box.get("listing_differs"),
            True,
            "and `listing_differs` is true — the listing's own name disputes the shown "
            "name (\"Yi, Ionia\" against \"Master Yi, Wuju Master\")",
        )
        checks.equal(
            before_box.get("reading_differs"),
            False,
            "while `reading_differs` is false — a held card's shown pair equals the read "
            "pair by construction, which is the fix for \"Read as\" repeating "
            "Card:/Number: word for word",
        )

        # A confirm closes the card's open question. The queues are the correction case's, swapped.
        queue_names = ("parked", "review")
        _one_open_one_closed(63, 1, "parked", "review")
        checks.equal(
            _questions_closed("63/1", queue_names),
            (False, True),
            "setup: before the confirm the parked question is open and the Review one is closed",
        )

        before_confirm = Store().read().inventory.identity_snapshot("63/1")
        confirmed = answers(
            checks,
            lambda: capture_server.do_confirm_identity(63, 1, {"cid": cid_at(63, 1)}),
            "confirming a held card succeeds",
        )
        if confirmed is not None:
            checks.equal(confirmed.get("confirmed"), True, "and it reports which direction")
            confirmed_card = confirmed.get("card") or {}
            checks.equal(
                confirmed_card.get("listing_differs"),
                False,
                "§5.4/§8.1: the confirm's own response carries `listing_differs` too, and "
                "it is now false — the identity equals the listing by construction "
                "(`bind_sku` wrote it off this same row)",
            )
            checks.equal(
                confirmed_card.get("reading_differs"),
                True,
                "while `reading_differs` turns true — the camera's read (\"Yi, Ionia\") "
                "still disagrees with the now-bound catalog name, exactly the case "
                "\"Read as\" exists for",
            )
        card = Store().read().inventory.cards["63/1"]
        checks.equal(
            (card.sku, card.bound_by, card.identity_source),
            (held_sku, "confirm", master.IDENTITY_SKU),
            "§8.1: `bind_sku(current sku, bound_by=confirm)` — the SKU never moves",
        )
        checks.equal(
            (card.name, card.number),
            ("Master Yi, Wuju Master", "191/219"),
            "and the identity now follows the table row — Riftbound's `printed_code` "
            "strategy stores the number verbatim",
        )

        checks.equal(
            _questions_closed("63/1", queue_names),
            (True, True),
            "a confirm closes the card's open question",
        )
        checks.equal(
            _queues_closed_on("63/1", "identity_confirmed"),
            ["parked"],
            "the confirm's history line records only the queue it closed",
        )

        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 1, {"cid": cid_at(63, 1)}),
            "already_confirmed",
            "confirming an already-SKU-bound card refuses — there is nothing left to do",
        )

        undone = answers(
            checks,
            lambda: capture_server.do_confirm_identity(63, 1, {"undo": True, "cid": cid_at(63, 1)}),
            "the undo puts the confirm back",
        )
        if undone is not None:
            checks.equal(undone.get("undone"), True, "and it reports which direction")
            undone_card = undone.get("card") or {}
            checks.equal(
                undone_card.get("listing_differs"),
                True,
                "§5.4/§8.1: the undo's own response shows `listing_differs` back to true "
                "— the card is held again and the listing disputes the shown name",
            )
            checks.equal(
                undone_card.get("reading_differs"),
                False,
                "and `reading_differs` back to false — the shown pair equals the read "
                "pair again",
            )
        card = Store().read().inventory.cards["63/1"]
        checks.equal(
            (card.sku, card.identity_source, card.name),
            (held_sku, master.IDENTITY_READ, "Yi, Ionia"),
            "§8.1: the undo returns `identity_source` to `read` — the SKU stays exactly "
            "where it was (a confirm never moves it, so nothing here releases anything), "
            "and the name comes back off `read_name`",
        )
        _assert_identity_round_trip(
            checks,
            before_confirm,
            Store().read().inventory.identity_snapshot("63/1"),
            "do_confirm_identity's undo",
        )
        checks.equal(
            _questions_closed("63/1", queue_names),
            (False, True),
            "the confirm's undo reopens the question it closed and no other",
        )

        refusal(
            checks,
            lambda: capture_server.do_confirm_identity(63, 1, {"undo": True, "cid": cid_at(63, 1)}),
            "not_confirmed",
            "a second undo refuses — the ground truth is the card's own `bound_by`, not a "
            "flag on an event",
        )

    # ------------------------------- a `listing_disputed` answer, routed inside do_review_answer
    with isolated_home():
        disputed_sku = "7100001"
        other_sku = "7100002"
        disputed_row = SkuRow(
            product_line="Riftbound League of Legends Trading Card Game",
            set_name="Origins", product_name="Jax, Icathia", number="1/14",
            rarity="Epic", condition="Near Mint", grade="Near Mint", printing=None,
            first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
        )
        other_row = SkuRow(
            product_line="Riftbound League of Legends Trading Card Game",
            set_name="Origins", product_name="Jax, Unmatched", number="2/14",
            rarity="Epic", condition="Near Mint", grade="Near Mint", printing=None,
            first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
        )
        for _ in range(2):
            capture_server.do_capture(capture_payload(64))
        with Store().write() as snapshot:
            snapshot.skus.entries[disputed_sku] = disputed_row
            snapshot.skus.entries[other_sku] = other_row
            for i in (1, 2):
                snapshot.inventory.set_state(f"64/{i}", master.IDENTIFIED)
                snapshot.inventory.bind_sku(
                    f"64/{i}", disputed_sku, bound_by="answer", skus=snapshot.skus,
                    number_strategy="printed_code",
                )
                snapshot.inventory.cards[f"64/{i}"].game = "riftbound"
                snapshot.inventory.cards[f"64/{i}"].read_name = "Jax, Icathia"
            disputed_candidates = [
                {
                    "sku": disputed_sku, "name": "Jax, Icathia", "set": "Origins",
                    "number": "1/14", "condition": "Near Mint", "market": "1.00",
                    "rarity": "Epic",
                },
                {
                    "sku": other_sku, "name": "Jax, Unmatched", "set": "Origins",
                    "number": "2/14", "condition": "Near Mint", "market": "1.00",
                    "rarity": "Epic",
                },
            ]
            snapshot.review.upsert(
                entry(
                    64, 1, reason=routing.LISTING_DISPUTED, candidates=disputed_candidates,
                )
            )
            snapshot.review.upsert(
                entry(
                    64, 2, reason=routing.LISTING_DISPUTED, candidates=disputed_candidates,
                )
            )

        # --------------------------------------------------------- "the listing is right"
        confirmed = answers(
            checks,
            lambda: capture_server.do_review_answer(
                64, 1, {"sku": disputed_sku, "condition": "Near Mint", "cid": cid_at(64, 1)}
            ),
            "§8.1: answering a `listing_disputed` entry with the card's OWN current sku "
            "confirms rather than re-answering",
        )
        if confirmed is not None:
            checks.equal(
                (confirmed.get("confirmed"), confirmed.get("corrected")),
                (True, False),
                "the response says which press this was",
            )
            checks.ok(
                confirmed.get("review_cleared"),
                "and the queue entry is cleared like any other answer",
            )
        card = Store().read().inventory.cards["64/1"]
        checks.equal(
            (card.bound_by, card.identity_source, card.name),
            ("confirm", master.IDENTITY_SKU, "Jax, Icathia"),
            "the same sku, bound through `bind_sku(bound_by=confirm)` — never `answer`",
        )

        # ------------------------------------------------- "the listing is the wrong card"
        before_disputed_correction = Store().read().inventory.identity_snapshot("64/2")
        corrected = answers(
            checks,
            lambda: capture_server.do_review_answer(
                64, 2, {"sku": other_sku, "condition": "Near Mint", "cid": cid_at(64, 2)}
            ),
            "§8.1: answering with any OTHER sku is the D252 correction, unchanged in "
            "meaning",
        )
        if corrected is not None:
            checks.equal(
                (corrected.get("confirmed"), corrected.get("corrected")),
                (False, True),
                "the response says which press this was",
            )
            checks.equal(
                corrected.get("previous_sku"), disputed_sku,
                "and it reports the sku it replaced, `do_correct_answer`'s own field",
            )
            checks.ok(
                corrected.get("review_cleared"),
                "and the queue entry is cleared here too",
            )
        card = Store().read().inventory.cards["64/2"]
        checks.equal(
            (card.sku, card.bound_by, card.name),
            (other_sku, "correction", "Jax, Unmatched"),
            "the card now carries the OTHER row, bound through "
            "`bind_sku(bound_by=correction)`",
        )
        last = last_event("64/2")
        checks.equal(
            last.get("event"),
            "sku_corrected",
            "and the same `sku_corrected` line `do_correct_answer` itself writes — the two "
            "doors write one shape, exactly as §8.1 says: unchanged in meaning",
        )
        undone = answers(
            checks,
            lambda: capture_server.do_correct_answer(64, 2, {"undo": True, "cid": cid_at(64, 2)}),
            "and the SAME reversal `do_correct_answer` uses on `#/inventory` takes it back, "
            "because the two doors wrote the identical event shape",
        )
        if undone is not None:
            checks.equal(undone["sku"], disputed_sku, "the disputed sku is restored")
        _assert_identity_round_trip(
            checks,
            before_disputed_correction,
            Store().read().inventory.identity_snapshot("64/2"),
            "a listing_disputed correction's undo, through do_correct_answer",
        )

    # -------------------- §4, review round: a group answer refuses listing_disputed entries
    with isolated_home():
        held_sku_a = "7200001"
        held_row_a = SkuRow(
            product_line="Riftbound League of Legends Trading Card Game",
            set_name="Origins", product_name="Jax, Icathia", number="1/14",
            rarity="Epic", condition="Near Mint", grade="Near Mint", printing=None,
            first_seen=1_700_000_000, last_seen=1_700_000_000, source="t7-fixture", raw={},
        )
        for _ in range(3):
            capture_server.do_capture(capture_payload(65))
        with Store().write() as snapshot:
            snapshot.skus.entries[held_sku_a] = held_row_a
            for i in (1, 2):
                snapshot.inventory.set_state(f"65/{i}", master.IDENTIFIED)
                snapshot.inventory.hold_sku(f"65/{i}", held_sku_a, skus=snapshot.skus)
                snapshot.inventory.cards[f"65/{i}"].game = "riftbound"
                snapshot.inventory.cards[f"65/{i}"].read_name = "Jax, Icathia"
                snapshot.inventory.cards[f"65/{i}"].name = "Jax, Icathia"
            # 65/3, an ordinary metadata_detection_disagreement entry, offering the SAME
            # sku and condition — proving the `listing_disputed` refusal fires ahead of
            # the ordinary reasons/uniformity check (which this mixed-reason group would
            # also fail), never folded into `group_not_uniform`'s own findings.
            snapshot.inventory.set_state("65/3", master.IDENTIFIED)
            disputed_candidates = [
                {
                    "sku": held_sku_a, "name": "Jax, Icathia", "set": "Origins",
                    "number": "1/14", "condition": "Near Mint", "market": "1.00",
                    "rarity": "Epic",
                },
            ]
            snapshot.review.upsert(
                entry(65, 1, reason=routing.LISTING_DISPUTED, candidates=disputed_candidates)
            )
            snapshot.review.upsert(
                entry(65, 2, reason=routing.LISTING_DISPUTED, candidates=disputed_candidates)
            )
            snapshot.review.upsert(entry(65, 3, candidates=disputed_candidates))

        def member65(index: int) -> dict:
            return {"box": 65, "index": index, "sku": held_sku_a, "condition": "Near Mint", "cid": cid_at(65, index)}

        caught = checks.raises(
            capture_server.BadRequest,
            lambda: capture_server.do_review_group_answer(
                {"answers": [member65(1), member65(2), member65(3)]}
            ),
            "§4, review round: a group carrying a `listing_disputed` entry refuses — the "
            "confirm/correct decision is per card and a group write has no way to make it "
            "safely",
        )
        if caught is not None:
            checks.equal(
                getattr(caught, "code", None), "group_listing_disputed",
                "refused by its own name, not folded into group_not_uniform",
            )
            checks.ok(
                "65/1" in str(caught) and "65/2" in str(caught) and "65/3" not in str(caught),
                "and it names the DISPUTED members only — 65/3 is an ordinary entry and "
                "was never the problem",
                str(caught),
            )
        checks.ok(
            Store().read().inventory.cards["65/1"].bound_by is None
            and Store().read().inventory.cards["65/2"].bound_by is None
            and Store().read().inventory.cards["65/3"].sku is None,
            "and nothing was written — not even the ordinary member, because the group is "
            "refused whole",
        )


def check_catalog_number_fields_round_trip(checks: Checks) -> None:
    """`join.catalog_number_fields`, round-tripped over every distinct `Number` cell in the
    four committed exports — item 2 of the review on the D252 amendment. `store/numbers.py:
    split_catalog_number` splitting every game's cell on the last `/` was the CRITICAL defect
    the review caught: Riftbound's 13 double-sided token cells (`T01 // T02`) would come out
    mangled, and every ordinary `printed_code` cell would wrongly fill `number_key`.

    NOT `inventory/.exports/*/…csv` — the owner's real cached exports, which this checkout
    does not carry and which the fence this task carries forbids reading from a live rig.
    The four committed fixtures are the portable, CI-safe stand-in the same fence permits:
    ground truth, never modified, present in every checkout. The map line for `fixtures/`
    says so.
    """
    checks.note("")
    checks.note("CATALOG NUMBER FIELDS — round-tripped, game-aware, over every committed "
                "export")

    wide_export = (
        REPO_ROOT / "fixtures" / "pokemon_wide_export_untouched.csv"
    )
    cases = (
        ("pokemon", FIXTURE_EXPORT),
        ("pokemon", wide_export),
        ("riftbound", RIFTBOUND_EXPORT),
        ("one_piece", ONE_PIECE_EXPORT),
    )
    total_checked = 0
    mangled = 0
    double_sided_seen = False
    for game, path in cases:
        export = tcgcsv.read_export(path)
        strategy = games.get(game)["join_key"]
        cells = {
            str(row.get(tcgcsv.NUMBER_COLUMN) or "").strip() for row in export.rows
        }
        cells.discard("")
        for cell in sorted(cells):
            if "//" in cell:
                double_sided_seen = True
            number, printed_total = join.catalog_number_fields(game, cell)
            total_checked += 1
            if strategy == "number_and_printed_total":
                # THE MATCH FOLD, `number_index_key`, NOT RAW STRING EQUALITY. The wide
                # Pokemon export itself carries 99 unpadded cells (`6/236`, SM Cosmic
                # Eclipse) — `number_index_key`'s own docstring measured them, on this
                # exact file, before this test existed. `join_key` always zero-pads, so
                # composing the split pair back reproduces the CANONICAL padded form,
                # `006/236`, never the raw cell for one of those 99 — and that is `join_key`
                # working as designed, not a round-trip failure. `number_index_key` is the
                # fold both sides of a real join already pass through, so it is the
                # correct equivalence here too.
                if join.number_index_key(
                    join.join_key(number, printed_total)
                ) != join.number_index_key(cell):
                    mangled += 1
                    checks.ok(
                        False,
                        f"{game} {cell!r} round-trips through join_key (via number_index_key)",
                        f"got number={number!r} printed_total={printed_total!r}",
                    )
            else:
                if (number, printed_total) != (cell, None):
                    mangled += 1
                    checks.ok(
                        False,
                        f"{game} {cell!r} stored verbatim, never split",
                        f"got number={number!r} printed_total={printed_total!r} — a "
                        f"`printed_code` game's cell must reach `card.number` exactly as "
                        f"the export wrote it",
                    )
    checks.equal(
        mangled,
        0,
        f"{total_checked} distinct Number cells across {len(cases)} committed exports, "
        f"0 mangled",
    )
    checks.ok(
        double_sided_seen,
        "including at least one double-sided token cell (Riftbound's `T02 // T03`) — the "
        "shape the review named by name",
    )
    checks.note(f"{total_checked} cells checked, {mangled} mangled")


def check_catalog_set_rarity_match(checks: Checks) -> None:
    """`server/capture_server.py:_catalog_matches` sees `Set Name`/`Rarity`
    (docs/specs/card-printings.md section 3a).

    THE REAL CASE, OFF THE COMMITTED EXPORT, NOT A HAND-BUILT ONE. `Calm Rune` in
    `fixtures/riftbound_export_untouched.csv` is wider than the owner's own quoted example —
    the loose `wanted in name` rung already recovers `Calm Rune (R02a)`, `(R02b)` and
    `(Alternate Art)` beside the plain product, which this file's own docstring argues for —
    so a bare `Calm Rune` query answers with 16 Near Mint rows across FIVE sets today, and
    that width is exactly why a set word could not narrow anything before this item.

    BOTH LOOSE-NAME DIRECTIONS ARE ASSERTED TOO, because a term-splitting rewrite that
    fixed the reported defect and broke the recovery this function was built for would be a
    real regression wearing a fix's clothes. `Wuju Master`/`Master Yi, Wuju Master` and
    `Master Yi, Tempered`/`Master Yi` are the docstring's own two cases, reproduced here as a
    fixture because the docstring's own measurement (490 of 494 epithets, 38 of 98 champion
    names) is over an export this harness does not carry — the two rows below are what makes
    the CLAIM checkable rather than merely quoted.
    """
    checks.note("")
    checks.note("CATALOG SET/RARITY MATCH — server/capture_server.py:_catalog_matches (3a)")

    export = tcgcsv.read_export(RIFTBOUND_EXPORT)
    catalog = join.Catalog.from_export(export, "riftbound")

    def matched(query: str):
        return capture_server._catalog_matches(catalog, "riftbound", query)

    # WHAT HE TYPES IS NOT THE QUEUE'S OFFER: the search keeps the export's order among rows that the
    # card's claims and the text do not separate, a promo listed first included.
    base = next(r for r in export.rows if r[tcgcsv.CONDITION_COLUMN] == "Near Mint")
    invented = tuple(
        dict(base, **{
            tcgcsv.SKU_COLUMN: sku, tcgcsv.SET_COLUMN: set_name, tcgcsv.CONDITION_COLUMN: condition,
            tcgcsv.NAME_COLUMN: "Zorblat Keeper", tcgcsv.NUMBER_COLUMN: "001/298",
        })
        for sku, set_name, condition in (
            ("promo-normal", "Riftbound Organized Play Promotional Cards", "Near Mint"),
            ("promo-foil", "Riftbound Organized Play Promotional Cards", "Near Mint Foil"),
            ("base-normal", "Origins", "Near Mint"),
            ("base-foil", "Origins", "Near Mint Foil"),
        )
    )
    claimed = join.IdentifiedCard(
        position=join.Position(box=1, index=1), name="Zorblat Keeper", number="001/298",
        metadata_finish=("foil",), game="riftbound",
    )
    checks.equal(
        [row["sku"] for row in capture_server._catalog_matches(
            join.Catalog.from_export(tcgcsv.Export(header=export.header, rows=invented), "riftbound"),
            "riftbound", "Zorblat Keeper", claimed,
        )],
        ["promo-foil", "base-foil", "promo-normal", "base-normal"],
        "the catalog search orders by the claim alone, then the export: no promo moves down",
    )

    unfiltered = matched("Calm Rune")
    checks.equal(
        sorted({row["set"] for row in unfiltered}),
        ["Origins", "Riftbound Organized Play Promotional Cards", "Spiritforged",
         "Unleashed", "Vendetta"],
        "the baseline, unchanged: a query with no set/rarity word answers from every "
        "`Calm Rune`-named row the loose name match already recovered, across five sets",
    )

    narrowed = matched("Calm Rune Spiritforged")
    checks.ok(
        len(narrowed) > 0 and len(narrowed) < len(unfiltered),
        "a set WORD APPENDED to the name query genuinely narrows — fewer rows than the "
        "unfiltered name match, never zero",
        f"unfiltered={len(unfiltered)} narrowed={len(narrowed)}",
    )
    checks.equal(
        {row["set"] for row in narrowed},
        {"Spiritforged"},
        "and EVERY surviving row is that one set — the word filters rather than being "
        "folded into the name test, where it used to change nothing at all",
    )

    bare_set = matched("Spiritforged")
    checks.ok(
        len(bare_set) > 0,
        "a BARE set word returns that set's rows rather than an empty list — the reported "
        "defect was `Spiritforged` alone finding nothing at all",
    )
    checks.ok(
        all(row["set"] == "Spiritforged" for row in bare_set),
        "and every row it returns really is that set — the filter, not a coincidence",
    )
    checks.ok(
        {row["sku"] for row in narrowed} <= {row["sku"] for row in bare_set},
        "and it is a SUPERSET of the name-narrowed answer — the bare set word browses the "
        "whole set, which includes every `Calm Rune` row the first case found",
    )

    # ---- multi-word sets, matched as a PHRASE — the hole a single-term test could not see.
    # Five of this export's twelve sets are multi-word, and `Calm Rune`'s own `Riftbound
    # Organized Play Promotional Cards` printing is exactly the shape that made six of the
    # owner's own Runes carry an UNREACHABLE row past the nine-digit cut: 16 candidates, the
    # multi-word set past row 9, and no typed word — one word at a time — ever narrowed it.
    promo_set = "Riftbound Organized Play Promotional Cards"
    promo_full = matched(f"Calm Rune {promo_set}")
    checks.ok(
        len(promo_full) > 0,
        "the FULL 5-word set name, typed after the name, is consumed as one phrase and "
        "narrows to that set rather than being ignored word by word",
        f"query: 'Calm Rune {promo_set}' -> {len(promo_full)} rows",
    )
    checks.equal(
        {row["set"] for row in promo_full},
        {promo_set},
        "and every surviving row really is that 5-word set",
    )
    checks.ok(
        len(promo_full) <= 9,
        "and the count a person can actually reach is under the nine-digit cut — this is "
        "the printing 3c found unreachable before phrase matching existed",
        f"count: {len(promo_full)}",
    )

    partial_word = matched("Calm Rune Promotional")
    checks.equal(
        {row["set"] for row in partial_word},
        {row["set"] for row in unfiltered},
        "A SINGLE WORD OF A MULTI-WORD SET IS NOT A MATCH — `Promotional` alone is not the "
        "set's own name, so it stays a name term and the query is unchanged; a phrase "
        "matcher that let a partial word narrow would be guessing at what was meant",
    )

    # `Ivern, Green Father` carries a real Secret Garden printing (2 words) beside its
    # Riftbound Organized Play Promotional Cards and Unleashed ones.
    ivern_unfiltered = matched("Ivern")
    ivern_narrowed = matched("Ivern Secret Garden")
    checks.ok(
        0 < len(ivern_narrowed) < len(ivern_unfiltered),
        "a 2-word set phrase (`Secret Garden`) narrows a real multi-printing card too — not "
        "just the 5-word promo set",
        f"unfiltered={len(ivern_unfiltered)} narrowed={len(ivern_narrowed)}",
    )
    checks.equal(
        {row["set"] for row in ivern_narrowed},
        {"Secret Garden"},
        "and only the Secret Garden row(s) survive",
    )

    # `Origins` is a real 1-word set on its own AND the first word of the real 3-word
    # `Origins: Proving Grounds` — longest match first is what keeps typing the short set
    # name from being swallowed by the long one, and vice versa.
    origins_bare = matched("Origins")
    origins_colon = matched("Origins: Proving Grounds")
    checks.ok(
        len(origins_bare) > 0 and len(origins_colon) > 0,
        "both spellings answer",
        f"Origins={len(origins_bare)} 'Origins: Proving Grounds'={len(origins_colon)}",
    )
    checks.equal(
        {row["set"] for row in origins_bare}, {"Origins"},
        "the bare word resolves to the SHORT set, not the long one it is also a prefix of",
    )
    checks.equal(
        {row["set"] for row in origins_colon}, {"Origins: Proving Grounds"},
        "and the full colon phrase resolves to the LONG set — longest match first is what "
        "keeps the two from colliding into one answer",
    )
    checks.ok(
        set(row["sku"] for row in origins_bare).isdisjoint(
            row["sku"] for row in origins_colon
        ),
        "and the two answers share no row — they are genuinely two different sets, not one "
        "query accidentally subsuming the other",
    )

    # ---- both loose-name directions, reproduced as a fixture (docstring's own two cases)

    epithet_rows = (
        {
            tcgcsv.SKU_COLUMN: "9990001",
            tcgcsv.NAME_COLUMN: "Master Yi, Wuju Master",
            tcgcsv.NUMBER_COLUMN: "045",
            tcgcsv.SET_COLUMN: "Origins",
            tcgcsv.RARITY_COLUMN: "Rare",
            tcgcsv.CONDITION_COLUMN: "Near Mint",
            tcgcsv.PRODUCT_LINE_COLUMN: str(games.require("riftbound")["product_line"]),
            tcgcsv.MARKET_PRICE_COLUMN: "1.00",
        },
        {
            tcgcsv.SKU_COLUMN: "9990002",
            tcgcsv.NAME_COLUMN: "Master Yi",
            tcgcsv.NUMBER_COLUMN: "046",
            tcgcsv.SET_COLUMN: "Origins",
            tcgcsv.RARITY_COLUMN: "Rare",
            tcgcsv.CONDITION_COLUMN: "Near Mint",
            tcgcsv.PRODUCT_LINE_COLUMN: str(games.require("riftbound")["product_line"]),
            tcgcsv.MARKET_PRICE_COLUMN: "1.00",
        },
    )
    epithet_export = tcgcsv.Export(
        header=tuple(epithet_rows[0].keys()), rows=epithet_rows
    )
    epithet_catalog = join.Catalog.from_export(epithet_export, "riftbound")

    def epithet_matched(query: str):
        return capture_server._catalog_matches(epithet_catalog, "riftbound", query)

    checks.equal(
        [row["sku"] for row in epithet_matched("Wuju Master")],
        ["9990001"],
        "THE EPITHET CASE STILL WORKS: `Wuju Master` (the champion dropped) still finds "
        "`Master Yi, Wuju Master` — `wanted in name`, unaffected by the set/rarity split "
        "because neither word folds to a known set or rarity",
    )
    checks.equal(
        [row["sku"] for row in epithet_matched("Master Yi, Tempered")],
        ["9990002"],
        "AND THE MIRROR CASE STILL WORKS: `Master Yi, Tempered` (a hallucinated suffix) "
        "still finds the shorter catalogued `Master Yi` — `name in wanted`, for the same "
        "reason",
    )


class _ClaimCard:
    """Everything `join.claim_matches`/`join.rank_by_claims` read off a card, duck-typed —
    `_catalog_matches`'s own `card` parameter never requires `store.master.Card` itself,
    only these four attributes."""

    def __init__(self, rarity_claim=None, metadata_finish=None, set_hint=None, game="riftbound"):
        self.rarity_claim = rarity_claim
        self.metadata_finish = metadata_finish
        self.set_hint = set_hint
        self.game = game


def check_catalog_claim_rank_and_no_cutoff(checks: Checks) -> None:
    """D23's amendment, 2026-09-24: `do_review_catalog` no longer cuts the wire response at
    nine, and its ranking puts the card's own claim-agreeing rows first — `4/383` on the
    owner's real store, over the SAME committed fixture `check_catalog_set_rarity_match`
    already reads.

    `GET /review/4/383/catalog?q=Calm%20Rune` found all 16 `Calm Rune` rows and returned 9,
    silently, before this fix — the owner's own report, and this file's real numbers.
    """
    checks.note("")
    checks.note(
        "D23 AMENDMENT — server/capture_server.py:_catalog_matches, no cutoff, claim rank"
    )

    catalog = join.Catalog.from_export(
        tcgcsv.read_export(RIFTBOUND_EXPORT), "riftbound"
    )

    unranked = capture_server._catalog_matches(catalog, "riftbound", "Calm Rune")
    checks.equal(
        len(unranked), 16,
        "EVERY MATCH IS RETURNED, not the old nine-row cut — the owner's own real count "
        "for this real query",
    )

    claimed_card = _ClaimCard(rarity_claim=("Showcase",))
    ranked = capture_server._catalog_matches(catalog, "riftbound", "Calm Rune", claimed_card)
    checks.equal(
        len(ranked), 16, "the claim ranks; it does not narrow — the same 16 rows either way"
    )
    checks.equal(
        [row.get("rarity") for row in ranked[:4]],
        ["Showcase"] * 4,
        "THE CLAIM-AGREEING ROWS LEAD — all four `Showcase` printings of `Calm Rune` "
        "ranked ahead of every Common, Promo and unclaimed row, none of which agree",
    )
    checks.ok(
        "9139842" in [row["sku"] for row in ranked[:4]],
        "and Spiritforged's own Showcase row — the real SKU the owner's case names — is "
        "one of the four",
    )
    checks.equal(
        {row["sku"] for row in unranked}, {row["sku"] for row in ranked},
        "ranking reorders; it drops nothing and adds nothing",
    )

    # `do_review_catalog` itself, over a real card carrying the claim, end to end.
    with isolated_home() as home:
        run_dir = home / "runs" / "2026-09-11-box4-01"
        run_dir.mkdir(parents=True)
        shutil.copy(RIFTBOUND_EXPORT, run_dir / "export.csv")
        (run_dir / "manifest.json").write_text(
            json.dumps({
                "created_at": "2026-09-11T00:00:00+00:00", "joined": True,
                "exports": {"riftbound": {"path": str(run_dir / "export.csv")}},
            })
        )
        for _ in range(1):
            capture_server.do_capture(capture_payload(4, game="riftbound"))
        with Store().write() as snapshot:
            snapshot.inventory.set_state("4/1", master.IDENTIFIED)
            card = snapshot.inventory.cards["4/1"]
            card.game = "riftbound"
            card.run = "2026-09-11-box4-01"
            card.rarity_claim = ["Showcase"]
            snapshot.review.upsert(
                entry(
                    4, 1, candidates=[], reason="set_ambiguous",
                    read={"name": "Calm Rune", "number": "R02"},
                )
            )

        wired = answers(
            checks,
            lambda: capture_server.do_review_catalog(4, 1, "Calm Rune"),
            "the live route, over a card carrying the claim",
        )
        if wired is not None:
            checks.equal(
                (wired["found"], len(wired["rows"]), wired["truncated"]),
                (16, 16, False),
                "16 found, all 16 on the wire, and truncated is false — under "
                "CATALOG_EGREGIOUS_LIMIT",
            )
            checks.equal(
                [row.get("rarity") for row in wired["rows"][:4]],
                ["Showcase"] * 4,
                "and the card's own stored claim ranks the search exactly as the direct "
                "call above did",
            )


def check_identify_preflight_stage(checks: Checks) -> None:
    """`identify` hashes before it decodes, and `Item.stage` is what makes that safe.

    THE REORDER. The cache is keyed by the photograph's sha256, and `images.prepare`
    computed that digest before opening the image — so decoding every photograph in order
    to ask a question the digest already answers was pure waste on every cache hit.
    `cli/cmd_identify.py` hashes, consults the cache, refuses what has no prompt, and only
    then crops and downscales what is actually being sent.

    THE HAZARD IT SHIPS WITH, WHICH IS WHY THIS CHECK EXISTS. `prepared is None` used to
    mean "this photograph could not be read" AND "there are nothing to send for this card"
    at the same time, because the two were the same set. Five loops tested it and a sixth
    site wrote `prepared.sha256` into the run payload. Hash-first makes a CACHE HIT
    unprepared too, so a reorder that left that test alone would have reported every
    healthy cached card as unreadable, counted it as neither hit nor miss, and written
    `photo_sha256: null` onto its record — where `cli/resolve.realign` reads a missing
    digest as `blind` and D36's realign can no longer re-bind the card to a slot. That is
    `CLAUDE.md`'s "Never silently drop a card", four different ways.

    So the assertions below are one per consumer of the sentinel, over a directory holding
    one of each outcome at once: two readable Pokemon cards, one file that is not an image,
    and one card naming a game no registry entry answers.
    """
    from cli import __main__ as cli_entry
    from cli import cmd_identify

    checks.note("")
    checks.note("IDENTIFY PREFLIGHT — hash, then cache, then prepare (Item.stage)")

    def spoken(lines, prefix):
        """The first preflight line starting with `prefix`. The operator's own view: these
        are the figures they read while deciding whether to spend, so they are what is
        asserted rather than an internal count nobody sees."""
        for line in lines:
            if line.startswith(prefix):
                return line
        return ""

    with isolated_home() as home:
        caps = Path(home) / "stage-caps"
        caps.mkdir()
        # Two readable cards, in a registered game.
        for index in (1, 2):
            card_photo((30, 90 + index, 200)).save(caps / f"4-00{index}.jpg", "JPEG")
            (caps / f"4-00{index}.json").write_text(
                json.dumps({"box": 4, "position": index, "game": "pokemon"}), "utf-8"
            )
        # A file with a .jpg name that no decoder will take. Its BYTES hash perfectly well,
        # which is the whole point: hashing proves the file can be read, never that it is an
        # image, so this card leaves the send list at the prepare pass and not before it.
        (caps / "4-003.jpg").write_bytes(b"this is not a JPEG, it is a sentence\n")
        (caps / "4-003.json").write_text(
            json.dumps({"box": 4, "position": 3, "game": "pokemon"}), "utf-8"
        )
        # A game no registry entry answers: refused by name, before it costs a decode.
        card_photo((200, 40, 40)).save(caps / "4-004.jpg", "JPEG")
        (caps / "4-004.json").write_text(
            json.dumps({"box": 4, "position": 4, "game": "tarot"}), "utf-8"
        )

        sent: list = []
        # HOW MANY PHOTOGRAPHS WERE ACTUALLY DECODED. The reorder's whole subject, and the
        # only thing about it a test can see: hash-first and prepare-everything produce
        # IDENTICAL outcomes — same submissions, same records, same report — and differ
        # only in how much work was done to reach them. Every other assertion here stayed
        # green when the prepare pass's own gate was deleted, so without this counter the
        # guard watches the sentinel and not the change the sentinel exists to make safe.
        decoded: list = []
        real_prepare = cmd_identify.images.prepare

        def counting_prepare(path, **kwargs):
            decoded.append(str(path))
            return real_prepare(path, **kwargs)

        def fake_run_batch(requests, log=None, on_submit=None):
            outcomes = {}
            for request in requests:
                sent.append(request.custom_id)
                outcomes[request.custom_id] = batch.Outcome(
                    request.custom_id,
                    batch.SUCCEEDED,
                    identification=prompt.parse(
                        {
                            "name": "Pikachu",
                            "number": "025",
                            "printed_total": "102",
                            "finish": "normal",
                            "confidence": "high",
                        },
                        request.strategy,
                    ),
                )
            return batch.BatchRun(outcomes=outcomes)

        real_run_batch = cmd_identify.batch.run_batch
        cmd_identify.batch.run_batch = fake_run_batch
        cmd_identify.images.prepare = counting_prepare
        try:
            first: list = []
            with quiet():
                code = cmd_identify.run(
                    cli_entry.build_parser().parse_args(
                        ["identify", str(caps), "--crop", "--engine", "haiku"]
                    ),
                    first.append,
                )
            checks.equal(code, 0, "a first `identify --crop` over the four exits 0")
            checks.equal(
                sorted(sent),
                ["4-2f-1", "4-2f-2"],
                "and submits exactly the two readable, registered cards — the non-image "
                "and the unregistered game are named, not sent. The ids are `_custom_id`'s "
                "hex escape of `4/1` and `4/2`, which is the seam the Batch API's "
                "`^[a-zA-Z0-9_-]+$` forced and not anything this check arranged",
            )
            checks.equal(
                spoken(first, "cache hits"),
                "cache hits      0",
                "on a cold store nothing is a cache hit. THIS LINE IS COUNTED, NOT "
                "SUBTRACTED: it read `len(items) - to_send - unreadable`, and a card "
                "refused for want of a prompt is neither — so every unregistered card in "
                "a directory was reported as a CACHE HIT on the one line an operator "
                "reads to decide whether the run is worth paying for",
            )
            checks.equal(
                spoken(first, "to send"), "to send         2", "two cards are going"
            )
            checks.equal(
                spoken(first, "unreadable"),
                "unreadable      1 — these are NOT sent and NOT dropped:",
                "and exactly ONE photograph is unreadable — the file that is not an image",
            )
            checks.equal(
                len(decoded),
                3,
                "THE FIRST PRESS DECODES THREE OF THE FOUR. The two it is sending, plus "
                "the non-image — whose bytes hashed and then would not open, which is the "
                "one thing hashing cannot answer for. The card naming an unregistered "
                "game is refused BEFORE the prepare pass and costs a hash and nothing "
                "else, where it used to be cropped and downscaled and then refused",
            )
            checks.ok(
                spoken(first, "crop").startswith(
                    "crop            to the detected card — "
                )
                and "of the 2 being sent" in spoken(first, "crop"),
                "THE CROP COUNTERS' DENOMINATOR IS THE SEND LIST AND THE LINE SAYS SO. "
                "They ran over every photograph in the directory while every photograph "
                "was prepared; hash-first prepares only what is going, so they now sum to "
                "`to send`. The phrase is on the line and not in a comment because a "
                "denominator that changes silently is a published measurement rotting",
                f"crop line: {spoken(first, 'crop')!r}",
            )

            # ------------------------------------------------ the second press pays nothing
            sent_after_first = len(sent)
            second: list = []
            with quiet():
                code = cmd_identify.run(
                    cli_entry.build_parser().parse_args(
                        ["identify", str(caps), "--crop", "--engine", "haiku"]
                    ),
                    second.append,
                )
            checks.equal(code, 0, "a second press over the same directory exits 0")
            checks.equal(
                len(sent),
                sent_after_first,
                "and pays for NOTHING — both answers are already in the store",
            )
            checks.equal(
                spoken(second, "cache hits"),
                "cache hits      2",
                "THE CACHE CONSULT READS THE DIGEST, NOT THE PREPARED BYTES. It skipped "
                "on `prepared is None`, which under hash-first is true of every card the "
                "store already owns — so that test would have skipped exactly the set "
                "this loop exists to find, and both cards would have been re-submitted "
                "and re-paid for",
            )
            checks.equal(
                spoken(second, "unreadable"),
                "unreadable      1 — these are NOT sent and NOT dropped:",
                "AND THE UNREADABLE ROSTER STILL NAMES ONE. This is the reorder's whole "
                "hazard in a single figure: `unreadable = [i for i in items if i.prepared "
                "is None]` would name THREE here — the one real failure plus both healthy "
                "cache hits — and on the operator's own last press it would have named "
                "464 cards that were never anything but fine",
            )
            checks.equal(
                spoken(second, "to send"),
                "to send         0",
                "nothing is left to send",
            )
            checks.equal(
                len(decoded) - 3,
                1,
                "AND THE SECOND PRESS DECODES EXACTLY ONE PHOTOGRAPH — the non-image it "
                "must try before it can call it unreadable. THIS IS THE WHOLE CHANGE. "
                "Before the reorder this press decoded all four, because the cache was "
                "consulted after the decode rather than before it, and the digest the "
                "consult needs was computed by `images.prepare` on its way past. On the "
                "operator's own last press that was 678 decodes to answer 214 questions, "
                "at 114.96 ms against 0.687 ms to hash: one dry-run leg of it took 79 s "
                "and now takes 24 s. No other assertion in this check can see it — "
                "hash-first and prepare-everything agree on every outcome and differ only "
                "in the work done to reach them",
            )

            # --------------------------------------------- what the run payload records
            run_dirs = sorted(d for d in files.runs_dir().iterdir() if d.is_dir())
            payload = json.loads(
                (run_dirs[-1] / "identifications.json").read_text("utf-8")
            )["cards"]
            checks.equal(
                sorted(payload),
                ["4/1", "4/2", "4/3", "4/4"],
                "every photograph in the directory is on the record — an identification, "
                "a cache hit or a named failure, never an absence",
            )
            checks.ok(
                all(payload[key]["cached"] for key in ("4/1", "4/2")),
                "the two answered cards are recorded as cache hits",
            )
            checks.ok(
                all(payload[key]["photo_sha256"] for key in ("4/1", "4/2")),
                "AND THEY CARRY THEIR DIGEST. `photo_sha256` read `item.prepared.sha256 "
                "if item.prepared else None`, and a cache hit is never prepared — so a "
                "naive reorder writes null here, and `cli/resolve.py:1108` puts every "
                "record without a digest into `blind`, where D36's realign can no longer "
                "re-bind the card to the slot it is in today",
                f"recorded: {[payload[k]['photo_sha256'] for k in ('4/1', '4/2')]!r}",
            )
            checks.ok(
                payload["4/3"]["photo_sha256"],
                "and so does the card that HASHED AND THEN FAILED TO DECODE — its bytes "
                "were readable, only not an image, so `blind` is strictly smaller than it "
                "was before the reorder rather than larger",
            )
            checks.equal(
                payload["4/3"]["status"],
                "unreadable",
                "which is still recorded `unreadable`: nothing on the wire moved for this",
            )
            checks.equal(
                payload["4/4"]["status"],
                cmd_identify.UNKNOWN_GAME,
                "and the unregistered game is still refused by name, never sent, never "
                "dropped — refused BEFORE the decode now, so it costs one hash",
            )

            # ------------------------------ the run detail says how many it did not send
            from server import pipeline_routes

            def answered_before(run_dir):
                return pipeline_routes.do_pipeline_run(run_dir.name).get("already_answered")

            checks.equal(
                pipeline_routes.do_pipeline_run(run_dirs[-1].name).get("no_answer"), ["4/3", "4/4"],
                "NO ANSWER: the run detail names the places it saved with no answer",
            )
            listed_runs = {row["run"]: row for row in pipeline_routes.do_pipeline_runs()["runs"]}
            checks.equal(
                listed_runs[run_dirs[-1].name].get("no_answer"), ["4/3", "4/4"],
                "NO ANSWER: and so does each row of the run list, which Home counts from",
            )
            checks.equal(
                [listed_runs[d.name].get("already_answered") for d in (run_dirs[0], run_dirs[-1])], [0, 2],
                "ALREADY ANSWERED: and so does each row of the run list, which counts a run's cards before its match",
            )
            checks.equal(answered_before(run_dirs[0]), 0, "ALREADY ANSWERED: the run that paid for both cards skipped none")
            checks.equal(answered_before(run_dirs[-1]), 2, "ALREADY ANSWERED: the second press sent neither card, so both")
            second_run = runs.open_run(run_dirs[-1])
            second_run.set(submitted=["4/1"])
            checks.equal(
                answered_before(run_dirs[-1]), 1,
                "ALREADY ANSWERED: a resume takes its own card's saved answer too, so a card the run sent is not counted",
            )
            second_run.set(submitted=None)
            checks.equal(answered_before(run_dirs[-1]), None, "ALREADY ANSWERED: a run with no record of what it sent cannot say")

            # A run is counted before its press writes its answers file, and a refused send writes none.
            card_photo((200, 200, 30)).save(caps / "4-005.jpg", "JPEG")
            (caps / "4-005.json").write_text(json.dumps({"box": 4, "position": 5, "game": "pokemon"}), "utf-8")

            def counted() -> list:
                """The newest run's row and folder: cards sent, cards answered before, answers file written."""
                newest = sorted(d for d in files.runs_dir().iterdir() if d.is_dir() and d not in run_dirs)[-1]
                row = next(r for r in pipeline_routes.do_pipeline_runs()["runs"] if r["run"] == newest.name)
                return [row.get("photographed"), row.get("already_answered"), (newest / "identifications.json").is_file()]

            during: list = []

            def refused_batch(requests, log=None, on_submit=None):
                during.append(counted())
                raise batch.BatchError("refused by the stub")

            cmd_identify.batch.run_batch = refused_batch
            with quiet():
                cmd_identify.run(
                    cli_entry.build_parser().parse_args(["identify", str(caps), "--crop", "--engine", "haiku"]),
                    [].append,
                )
            checks.equal(
                during, [[1, 2, False]],
                "ALREADY ANSWERED: a run list read during the send counts the two cards answered from the store",
            )
            checks.equal(
                counted(), [1, 2, False],
                "ALREADY ANSWERED: and so does a run whose send was refused, which wrote no answers file",
            )
            refused_run = sorted(d for d in files.runs_dir().iterdir() if d.is_dir() and d not in run_dirs)[-1]
            checks.equal(
                runs.open_run(refused_run).manifest.get("already_answered"),
                {key: payload[key]["photo_sha256"] for key in ("4/1", "4/2")},
                "ALREADY ANSWERED: the press records each stored answer's card name, which places the run in its box",
            )
        finally:
            cmd_identify.batch.run_batch = real_run_batch
            cmd_identify.images.prepare = real_prepare


def check_review_stand_down(checks: Checks) -> None:
    """POST /review/<box>/<index>/stand-down — D37, closing a question without answering it.

    ITS OWN ISOLATED HOME, this file's standing lesson: it clears queue entries, and the
    blocks around it count entries and history lines over stores they build by hand.

    THE CONTROL docs/DESIGN.md ASKED FOR BY NAME. That file has carried Skip as an OPEN
    QUESTION since the review screen was built — *"the screen needs a real defer that records
    a reason, and that is a decision entry rather than a button"* — and the owner pulled the
    trigger on 2026-08-25 asking for a stand-down on a wasted position.

    THE ASSERTION THAT CARRIES THE FEATURE IS THAT THE CARD IS UNTOUCHED. An answer writes a
    SKU and a condition; a retirement writes a terminal state; this writes NEITHER, and if it
    ever does it has silently become one of the other two.
    """
    checks.note("")
    checks.note("STAND DOWN — POST /review/<box>/<index>/stand-down")

    with isolated_home():
        for _ in range(4):
            capture_server.do_capture(capture_payload(3))
        with Store().write() as snapshot:
            for key in ("3/1", "3/2", "3/3", "3/4"):
                snapshot.inventory.set_state(key, master.IDENTIFIED)
            # 3/2 has a stored name and 3/3 has none, so the reply is read both ways.
            snapshot.inventory.cards["3/2"].name = "Stored Name"
            snapshot.review.upsert(entry(3, 1, market="12.00"))
            # No candidates — the case that CANNOT be answered at all, and the one the owner
            # was looking at: a black frame, a hallucinated read, no catalog row.
            snapshot.review.upsert(
                entry(3, 2, candidates=[], reason="no_catalog_row")
            )
            # In both files, so the both-queues clearing is exercised.
            snapshot.review.upsert(entry(3, 3, market="12.00"))
            snapshot.parked.upsert(entry(3, 3, market="0.05"))
            # 3/4 is identified and in no queue at all.
            _seed_sku_table(snapshot, CANDIDATES)

        refusal(
            checks,
            lambda: capture_server.do_review_stand_down(3, 1, {"cid": cid_at(3, 1)}),
            "reason_required",
            "a stand-down with no reason refuses — docs/DESIGN.md asked for a defer that "
            "RECORDS a reason, so a reasonless one is not the feature",
        )
        refusal(
            checks,
            lambda: capture_server.do_review_stand_down(3, 1, {"reason": "because", "cid": cid_at(3, 1)}),
            "stand_down_reason_invalid",
            "a reason outside the vocabulary refuses rather than being recorded verbatim",
        )
        refusal(
            checks,
            lambda: capture_server.do_review_stand_down(
                3, 1, {"reason": "pulled", "cid": cid_at(3, 1)}
            ),
            "stand_down_reason_invalid",
            "and a RETIRE reason is refused here — those four say the card left inventory, "
            "which is the one thing a stand-down must never be recorded as",
        )
        refusal(
            checks,
            lambda: capture_server.do_review_stand_down(
                3, 1, {"reason": "wasted_position", "undo": True, "cid": cid_at(3, 1)}
            ),
            "field_not_settable",
            "a reversal carrying a reason refuses rather than obeying with the reason ignored",
        )
        not_in_queue_text = _refusal_text(
            lambda: capture_server.do_review_stand_down(3, 4, {"reason": "not_listing", "cid": cid_at(3, 4)})
        )
        checks.ok(
            not_in_queue_text is not None
            and not_in_queue_text[0] == "not_in_queue"
            and not_in_queue_text[1].startswith(
                "Box 1, Section 1, Card 4 is in no queue file"
            )
            and "3/4" not in not_in_queue_text[1]
            and "box 3" not in not_in_queue_text[1].lower(),
            "a card in no queue has no question to stand down from, and the refusal NAMES "
            "THE PLACE — Section n, Card m — never the store key `3/4` "
            "(D259)",
            f"got {not_in_queue_text!r}",
        )

        # --- the write itself, on the card that cannot be answered --------------------
        before = Store().read().inventory.cards["3/2"]
        was = (before.state, before.sku, before.condition)

        body = capture_server.do_review_stand_down(3, 2, {"reason": "wasted_position", "cid": cid_at(3, 2)})
        checks.equal(body["stood_down"], True, "the stand-down reports itself")
        checks.equal(body["undone"], False, "and which direction it went")
        checks.equal(body["reason"], "wasted_position", "and echoes the reason recorded")
        checks.equal(
            body.get("name", "no name field"),
            "Stored Name",
            "and names the card as Inventory holds it, not as the queue entry read it",
        )
        checks.equal(
            body["queue_reason"],
            "no_catalog_row",
            "and the QUEUE's own reason beside the operator's — two different strings that "
            "both matter, and the pair is what makes the log answerable to 'which questions "
            "get waved off, and why'",
        )

        snapshot = Store().read()
        checks.ok(
            snapshot.review.entries["3/2"].cleared_by_human,
            "the entry is cleared, so `Queue.upsert` will not re-ask on any later run",
        )
        after = snapshot.inventory.cards["3/2"]
        checks.equal(
            (after.state, after.sku, after.condition),
            was,
            "AND THE CARD IS UNTOUCHED — no sku, no condition, no state. This is the whole "
            "feature: if this ever fails, a stand-down has quietly become an answer or a "
            "retirement",
        )
        checks.ok(
            any(
                event.get("event") == "stood_down" and event.get("position") == "3/2"
                for event in Store().history()
            ),
            "and a `stood_down` line is on the log — the only place the reason survives",
        )
        checks.ok(
            "stood_down" not in master.STATES,
            "`stood_down` is an event and never a state, which T7 asserts for every event "
            "name here: a state would make months of these parse as card states",
        )

        already_cleared_text = _refusal_text(
            lambda: capture_server.do_review_stand_down(3, 2, {"reason": "not_listing", "cid": cid_at(3, 2)})
        )
        checks.ok(
            already_cleared_text is not None
            and already_cleared_text[0] == "already_cleared"
            and already_cleared_text[1].startswith(
                "Box 1, Section 1, Card 2 has already been"
            )
            and "3/2" not in already_cleared_text[1],
            "a second stand-down refuses rather than re-writing a settled question, and "
            "the refusal names the place, never `3/2` (D259)",
            f"got {already_cleared_text!r}",
        )

        # --- both queues, one press ---------------------------------------------------
        unnamed = capture_server.do_review_stand_down(3, 3, {"reason": "cannot_settle", "cid": cid_at(3, 3)})
        checks.equal(
            unnamed.get("name", "no name field"),
            None,
            "a card with no stored name is sent as having none",
        )
        both = Store().read()
        checks.ok(
            both.review.entries["3/3"].cleared_by_human
            and both.parked.entries["3/3"].cleared_by_human,
            "a position held in BOTH files is cleared in both — clearing one would leave the "
            "screen still showing a card whose question is closed",
        )

        # --- the reversal --------------------------------------------------------------
        back = capture_server.do_review_stand_down(3, 2, {"undo": True, "cid": cid_at(3, 2)})
        checks.equal(back["undone"], True, "the reversal reports itself")
        checks.ok(
            not Store().read().review.entries["3/2"].cleared_by_human,
            "and the entry is waiting again",
        )
        second_reversal_text = _refusal_text(
            lambda: capture_server.do_review_stand_down(3, 2, {"undo": True, "cid": cid_at(3, 2)})
        )
        checks.ok(
            second_reversal_text is not None
            and second_reversal_text[0] == "not_stood_down"
            and second_reversal_text[1].startswith(
                "Box 1, Section 1, Card 2 is already waiting in its queue"
            )
            and "3/2" not in second_reversal_text[1],
            "a second reversal refuses — the first reopened the entry, so nothing has to "
            "remember that a reversal happened — and the refusal names the place, never "
            "`3/2` (D259)",
            f"got {second_reversal_text!r}",
        )
        checks.ok(
            second_reversal_text is not None and second_reversal_text[1].endswith("Nothing was changed."),
            "and the second reversal says that nothing was changed",
            f"got {second_reversal_text!r}",
        )

        # --- THE GUARD THAT MATTERS MOST -----------------------------------------------
        # An ANSWERED card must not be reopened through this control. Observed failing
        # against a draft whose reversal only checked `cleared_by_human`.
        answered = {"sku": CANDIDATES[1]["sku"], "condition": CANDIDATES[1]["condition"]}
        capture_server.do_review_answer(3, 1, dict(answered, cid=cid_at(3, 1)))
        answer_guard_text = _refusal_text(
            lambda: capture_server.do_review_stand_down(3, 1, {"undo": True, "cid": cid_at(3, 1)})
        )
        checks.ok(
            answer_guard_text is not None
            and answer_guard_text[0] == "not_stood_down"
            and answer_guard_text[1].startswith(
                "Box 1, Section 1, Card 1 has been answered"
            )
            and "3/1" not in answer_guard_text[1]
            and "/review/" not in answer_guard_text[1],
            "a card closed by an ANSWER refuses this reversal — taking back a real "
            "identification through the un-dismiss control is the one thing it must not "
            "do — and the refusal names the place, never the store key "
            "(D259) or a request path",
            f"got {answer_guard_text!r}",
        )
        still = Store().read().inventory.cards["3/1"]
        checks.equal(
            still.sku,
            answered["sku"],
            "and the answer is still on the card after that refusal",
        )

    _stood_down_stays_down(checks)


def _stood_down_stays_down(checks: Checks) -> None:
    """A card the owner stood down stays down in both queues and in every later join or send, until
    the owner brings it back. Dunsparce 120/159 with no finish is a question; with `normal` the
    catalogue settles it."""
    low = {DUNSPARCE_SKU: "0.10", DUNSPARCE_REVERSE_SKU: "0.10"}

    def open_entries() -> list:
        snap = Store().read()
        return [(q.name, e.position) for q in (snap.review, snap.parked) for e in q.open_entries]

    def stand_down(key: str, reason: str) -> None:
        box, index = (int(part) for part in key.split("/"))
        answers(
            checks,
            lambda: capture_server.do_review_stand_down(box, index, {"reason": reason, "cid": cid_at(box, index)}),
            f"setup: {key} is stood down ({reason})",
        )

    def send(run_dir) -> None:
        with quiet():
            cli_entry.main(["emit", str(run_dir.directory)])

    # --- a question closed in one list is not asked again in the other --------------------
    for first, second, closed_in, routed_to in ((None, low, "review", "parked"), (low, None, "parked", "review")):
        with isolated_home() as home:
            run_dir, _ = seam_run(checks, [(1, 1, "Dunsparce", "120", None)], market=first)
            checks.equal(open_entries(), [(closed_in, "1/1")], f"(scope) the card waits in {closed_in}")
            stand_down("1/1", "not_listing")
            export = write_export(home / "moved-price.csv", market=second)
            command(checks, "join", str(run_dir.directory), "--export", str(export))
            checks.equal(
                open_entries(),
                [],
                f"stood down in {closed_in}, a later join that routes it to {routed_to} asks nothing",
            )

    # --- a later join that can settle it gives it no product ------------------------------
    for reason in queues.STAND_DOWN_REASONS:
        with isolated_home():
            seam_run(checks, [(1, 1, "Dunsparce", "120", None)])
            stand_down("1/1", reason)
            later = runs.create("t7-later-look")
            later.write_identifications(identifications_for([(1, 1, "Dunsparce", "120", "normal")]))
            export = write_export(later.path("export.csv"))
            command(checks, "join", str(later.directory), "--export", str(export))
            send(later)
            inventory = Store().read().inventory
            listing = inventory.listings.get(DUNSPARCE_SKU)
            checks.equal(
                (inventory.cards["1/1"].sku, 0 if listing is None else listing.pushed),
                (None, 0),
                f"stood down ({reason}): a later join that resolves the card binds nothing and a send lists nothing",
            )
            checks.equal(open_entries(), [], f"stood down ({reason}): and it asks nothing again")
            answers(
                checks,
                lambda: capture_server.do_review_stand_down(1, 1, {"undo": True, "cid": cid_at(1, 1)}),
                f"(control, {reason}) the owner brings the card back",
            )
            command(checks, "join", str(later.directory), "--export", str(export))
            checks.equal(
                Store().read().inventory.cards["1/1"].sku,
                DUNSPARCE_SKU,
                f"(control, {reason}) and the same join then gives it its product",
            )

    # --- a card that already carries a SKU, then stood down -------------------------------
    with isolated_home():
        run_dir, _ = seam_run(checks, [(1, 1, "Articuno", "161", None), (1, 2, "Articuno", "161", None)])
        with Store().write() as writable:
            for index in (1, 2):
                writable.parked.upsert(entry(1, index, market="0.05"))
            writable.inventory.record_identification(
                "1/2", name="Charizard", number="161", printed_total="159", confidence="high",
            )
        stand_down("1/1", "wasted_position")
        stand_down("1/2", "wasted_position")
        send(run_dir)
        listing = Store().read().inventory.listings.get(ARTICUNO_SKU)
        checks.equal(
            0 if listing is None else listing.pushed,
            0,
            "a send carries no stood-down card, one that already holds a SKU included",
        )
        checks.equal(
            open_entries(),
            [],
            "and a send does not ask again, in the other list, about a stood-down card whose read disputes its row",
        )

    _stood_down_is_marked_and_comes_back(checks, stand_down)
    _old_stand_down_outlives_a_rekey(checks, stand_down)
    _old_stand_down_is_marked_once(checks, stand_down)
    _stood_down_backs_nothing(checks, stand_down, send)


def _marked_stood_down(box: int) -> list:
    """The positions `GET /inventory/<box>` marks as stood down."""
    cards = capture_server.do_inventory_box(box)["cards"]
    return sorted(key for key, record in cards.items() if record.get("stood_down"))


def _stood_down_is_marked_and_comes_back(checks: Checks, stand_down) -> None:
    """The card's own read says it is stood down, and the way back works after a delete ahead of it
    renumbers the box, when the history line names another position."""
    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(4))
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(4, 3, candidates=[], reason="no_catalog_row"))
        stand_down("4/3", "not_listing")
        checks.equal(_marked_stood_down(4), ["4/3"], "GET /inventory/<box> marks the stood-down card and no other")
        answers(
            checks,
            lambda: capture_server.do_remove_card(4, 1, {"cid": cid_at(4, 1)}),
            "setup: a card ahead of it is removed from the middle of the box",
        )
        checks.equal(_marked_stood_down(4), ["4/2"], "after the renumber the mark is on the card's new position")
        answers(
            checks,
            lambda: capture_server.do_review_stand_down(4, 2, {"undo": True, "cid": cid_at(4, 2)}),
            "and Bring Back works at the new position",
        )
        checks.equal(_marked_stood_down(4), [], "the card brought back carries no mark")

    for open_name, closed_name in (("review", "parked"), ("parked", "review")):
        with isolated_home():
            capture_server.do_capture(capture_payload(4))
            _one_open_one_closed(4, 1, open_name, closed_name)
            stand_down("4/1", "not_listing")
            back = answers(
                checks,
                lambda: capture_server.do_review_stand_down(4, 1, {"undo": True, "cid": cid_at(4, 1)}),
                f"setup: the card stood down in {open_name} is brought back",
            )
            checks.equal(
                ((back or {}).get("queues_reopened"), _questions_closed("4/1", (open_name, closed_name))),
                ([open_name], (False, True)),
                f"Bring Back reopens only what the stand-down closed: {open_name}, never the older "
                f"closed question in {closed_name}",
            )


def _as_main_wrote_it(key: str) -> None:
    """Take the mark off `key`'s closed entries: a stand-down written before the entry carried it,
    known only by the history line at its position."""
    with Store().write() as snapshot:
        for queue in (snapshot.review, snapshot.parked):
            held = queue.entries.get(key)
            if held is not None:
                held.stood_down = None
                queue.entries[key] = held


def _key_of(cid: str) -> str:
    """Where the card named `cid` stands now."""
    cards = Store().read().inventory.cards
    return next((key for key, card in cards.items() if card.cid == cid), "nowhere")


def _old_stand_down_outlives_a_rekey(checks: Checks, stand_down) -> None:
    """A stand-down with no mark on its entry stays one when the card takes a new position: a card
    ahead of it removed, the card moved, a move undone. No join binds it, and Bring Back works."""

    def down() -> list:
        return sorted(Store().read().stood_down())

    def bring_back(key: str, label: str) -> None:
        box, index = (int(part) for part in key.split("/"))
        answers(
            checks,
            lambda: capture_server.do_review_stand_down(box, index, {"undo": True, "cid": cid_at(box, index)}),
            f"{label}: and Bring Back works there",
        )
        checks.equal(down(), [], f"{label}: the card brought back is stood down no longer")

    # --- a card ahead of it is removed. A removal has no undo. ---------------------------
    with isolated_home():
        seam_run(checks, [(1, 1, "Dunsparce", "120", None), (1, 2, "Dunsparce", "120", None)])
        stand_down("1/2", "not_listing")
        _as_main_wrote_it("1/2")
        checks.equal(down(), ["1/2"], "(scope) the history alone says the card is stood down")
        answers(
            checks,
            lambda: capture_server.do_remove_card(1, 1, {"cid": cid_at(1, 1)}),
            "setup: the card ahead of the old stand-down is removed",
        )
        checks.equal(down(), ["1/1"], "an old stand-down stays one when a removal renumbers it")
        later = runs.create("t7-after-removal")
        later.write_identifications(identifications_for([(1, 1, "Dunsparce", "120", "normal")]))
        export = write_export(later.path("export.csv"))
        command(checks, "join", str(later.directory), "--export", str(export))
        checks.equal(
            Store().read().inventory.cards["1/1"].sku,
            None,
            "after the removal a join that could settle the old stand-down gives it no product",
        )
        bring_back("1/1", "after the removal")

    def card_move(cid: str):
        answers(
            checks,
            lambda: capture_server.do_move_card(4, 1, {"cid": cid, "to_box": 5, **back_of(5)}),
            "setup: the card is moved to box 5",
        )
        return lambda: capture_server.do_move_card(4, 1, {"cid": cid, "undo": True})

    def range_move(cid: str):
        body = answers(
            checks,
            lambda: capture_server.do_move_range(4, {
                "indices": [1], "cid": [cid], "to_box": 5, "section_end": 1,
                "layout_token": Store().read().inventory.layout_token(5),
            }),
            "setup: the card is moved to box 5 as a range",
        )
        return lambda: capture_server.do_undo_section_move({"move": (body or {}).get("move")})

    def two_boxes() -> str:
        for box in (4, 5):
            capture_server.do_capture(capture_payload(box))
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(4, 1, candidates=[], reason="no_catalog_row"))
        return cid_at(4, 1)

    # --- stood down before the move --------------------------------------------------------
    for label, move in (("a card move", card_move), ("a range move", range_move)):
        with isolated_home():
            cid = two_boxes()
            stand_down("4/1", "not_listing")
            _as_main_wrote_it("4/1")
            undo = move(cid)
            moved = _key_of(cid)
            checks.ok(moved.startswith("5/"), f"(scope) {label} put the card in box 5", moved)
            checks.equal(down(), [moved], f"an old stand-down stays one after {label}")
            checks.equal(_marked_stood_down(5), [moved], f"and box 5 marks it after {label}")
            answers(checks, undo, f"setup: {label} is undone")
            checks.equal(down(), ["4/1"], f"an old stand-down is still one after the undo of {label}")
            bring_back("4/1", f"after the undo of {label}")

    # --- stood down at the new place, then the move undone ---------------------------------
    # Only the box act: a card move's own Undo refuses once the card has a later line.
    with isolated_home():
        cid = two_boxes()
        undo = range_move(cid)
        moved = _key_of(cid)
        stand_down(moved, "not_listing")
        _as_main_wrote_it(moved)
        checks.equal(down(), [moved], "(scope) the card is stood down where the range move put it")
        answers(checks, undo, "setup: the range move is undone")
        checks.equal(down(), ["4/1"], "a card stood down after a range move stays so through its undo")
        bring_back("4/1", "after the undo of a range move stood down in box 5")


def _old_stand_down_is_marked_once(checks: Checks, stand_down) -> None:
    """Stand-downs known only by their history line: a read writes nothing, and after one write a box
    read takes no more history than it does for stand-downs that carry their mark."""
    down = ["4/1", "4/2", "4/3", "4/4"]
    answered = ["4/5", "4/6"]  # closed by an answer; 4/6 was stood down and brought back first

    def history_rows_of_a_box_read() -> int:
        seen: list = []

        def counting(read):
            def counted(*args, **kwargs):
                found = read(*args, **kwargs)
                seen.append(len(found))
                return found

            return counted

        with mock.patch.object(db, "events_at", counting(db.events_at)), mock.patch.object(
            db, "events_named", counting(db.events_named)
        ):
            capture_server.do_inventory_box(4)
        return sum(seen)

    def cards_asked_of_the_history() -> int:
        with mock.patch.object(db, "events_at", wraps=db.events_at) as asked:
            capture_server.do_inventory_box(4)
        return asked.call_count

    def entries_marked() -> list:
        snap = Store().read()
        return [key for key in (*down, *answered) if snap.review.entries[key].stood_down]

    def run(old: bool) -> tuple:
        with isolated_home():
            for _ in range(len(down) + len(answered)):
                capture_server.do_capture(capture_payload(4))
            with Store().write() as snapshot:
                for index in range(1, len(down) + len(answered) + 1):
                    snapshot.review.upsert(entry(4, index, candidates=[], reason="no_catalog_row"))
            for key in (*down, "4/6"):
                stand_down(key, "not_listing")
            capture_server.do_review_stand_down(4, 6, {"undo": True, "cid": cid_at(4, 6)})
            with Store().write() as snapshot:
                for key in answered:
                    snapshot.review.close(key)
            unwritten, asked_before = None, 0
            if old:
                for key in down:
                    _as_main_wrote_it(key)
                asked_before = cards_asked_of_the_history()
                unwritten = entries_marked()
            capture_server.do_capture(capture_payload(4))  # one ordinary write
            return (unwritten, history_rows_of_a_box_read(), _marked_stood_down(4), entries_marked(),
                    asked_before, cards_asked_of_the_history())

    _, marked_rows, _, _, _, _ = run(old=False)
    unwritten, old_rows, shown, marked, asked_before, asked_after = run(old=True)
    checks.ok(asked_before > 0, "(control) before the write a box read asks the history about a card", str(asked_before))
    checks.equal(
        asked_after,
        0,
        "after one write a box read asks the history about no card, the one brought back and then answered included",
    )
    checks.equal(unwritten, [], "(control) a box read writes no mark on an old stand-down")
    checks.equal(shown, down, "(control) the old stand-downs still read stood down after the write, and no answered card does")
    checks.equal(marked, down, "one write puts the mark on each old stand-down, and on no answered card")
    checks.equal(
        old_rows,
        marked_rows,
        "after one write a box read takes no more history rows than for stand-downs written with their mark",
    )


def _stood_down_backs_nothing(checks: Checks, stand_down, send) -> None:
    """A stood-down card is in no send, so it keeps no other copy's listing alive and lifts no send
    ceiling. Two copies of one SKU, the first stood down."""
    sku = "8926937"
    with isolated_home() as home:
        _sent_wrong_card(home, 4, sku, twin=True, pushed=1)
        with Store().write() as snapshot:
            snapshot.parked.upsert(entry(4, 1, market="0.05"))
        stand_down("4/1", "not_listing")
        held = _refusal_text(lambda: capture_server.do_remove_card(4, 2, {"cid": cid_at(4, 2)}))
        checks.ok(held is not None, "the delete of the only sellable copy is held while one copy is sent")
        checks.equal(
            sorted(k for k in Store().read().inventory.cards if k.startswith("4/")),
            ["4/1", "4/2"],
            "and that delete wrote nothing",
        )
        answers(
            checks,
            lambda: capture_server.do_correct_answer(4, 2, {"sku": "8925897", "cid": cid_at(4, 2)}),
            "setup: the sellable copy is corrected",
        )
        checks.equal(
            Store().read().inventory.listings[sku].pushed,
            0,
            "Correct releases the sent copy: the stood-down twin cannot back it",
        )

    with isolated_home() as home:
        _sent_wrong_card(home, 4, sku, twin=True, pushed=1)
        with Store().write() as snapshot:
            snapshot.parked.upsert(entry(4, 1, market="0.05"))
        stand_down("4/1", "not_listing")
        answers(
            checks,
            lambda: capture_server.do_remove_card(4, 1, {"cid": cid_at(4, 1)}),
            "(control) the stood-down copy itself can be deleted, the sellable copy backing the listing",
        )

    with isolated_home() as home:
        run_dir, _ = seam_run(checks, [(1, 1, "Articuno", "161", None), (1, 2, "Articuno", "161", None)])
        with Store().write() as writable:
            writable.parked.upsert(entry(1, 1, market="0.05"))
        stand_down("1/1", "wasted_position")
        live = home / "live.csv"
        live.write_bytes(_live_export_bytes({ARTICUNO_SKU: 1}))
        with quiet():
            cli_entry.main(["emit", str(run_dir.directory), "--live-guard", str(live)])
        listing = Store().read().inventory.listings.get(ARTICUNO_SKU)
        checks.equal(
            0 if listing is None else listing.pushed,
            0,
            "the live guard trims the send: one copy is live and one is sellable, so none goes",
        )

    _stood_down_twin_in_another_box(checks, stand_down)
    _closed_only_copy_is_named_by_the_live_check(checks, stand_down)


def _closed_only_copy_is_named_by_the_live_check(checks: Checks, stand_down) -> None:
    """One copy live and its only card stood down: nothing may fill that listing, so the live check
    names it to be lowered (D37)."""
    with isolated_home() as home:
        seam_run(checks, [(1, 1, "Articuno", "161", None)])
        with Store().write() as writable:
            writable.parked.upsert(entry(1, 1, market="0.05"))
            writable.inventory.listing(ARTICUNO_SKU, condition="Near Mint").set(master.PUSHED, 1)
        live = home / "live.csv"
        live.write_bytes(_live_export_bytes({ARTICUNO_SKU: 1}))

        def named() -> bool:
            said = command(checks, "reconcile", "--live", str(live))
            section = re.search(r"^live beyond on hand.*?(?=\n\n|\Z)", said, re.MULTILINE | re.DOTALL)
            return section is not None and ARTICUNO_SKU in section.group(0)

        checks.equal(named(), False, "(control) with its one copy sellable the live check does not name the listing")
        stand_down("1/1", "not_listing")
        checks.equal(named(), True, "the live check names a live listing whose only copy is stood down")


def _stood_down_twin_in_another_box(checks: Checks, stand_down) -> None:
    """One copy sent: the sellable one in box 4, stood-down ones elsewhere. Only box 4's copy backs
    the listing, so its `listed` count, its release plan and its delete say so."""
    sku = "8926937"

    def standing(box: int, others: tuple, sellable: tuple = ()) -> None:
        for other in (*others, *sellable):
            capture_server.do_capture(capture_payload(other, game="riftbound"))
            key = f"{other}/1"
            with Store().write() as snapshot:
                snapshot.inventory.set_state(key, master.IDENTIFIED)
                _bind(snapshot, key, sku, game="riftbound")
                if other in others:
                    snapshot.parked.upsert(entry(other, 1, market="0.05"))
            if other in others:
                stand_down(key, "not_listing")

    def listed(box: int) -> int:
        return next(row["listed"] for row in capture_server.do_boxes()["boxes"] if row["box"] == box)

    def releases(box: int) -> list:
        return [row["releases"] for row in capture_server.do_box_listings(box)["listings"]]

    for others in ((6,), (6, 7)):
        said = f"with stood-down copies in boxes {list(others)}"
        with isolated_home() as home:
            _sent_wrong_card(home, 4, sku, pushed=1)
            standing(4, others)
            checks.equal(listed(4), 1, f"{said}: the sellable copy's box counts it as listed")
            checks.equal(releases(4), [{"pushed": 1}], f"{said}: and its release plan gives the one copy up")
            checks.ok(
                _refusal_text(lambda: capture_server.do_delete_box(4)) is not None,
                f"(control, {said}) the box delete is held before the release",
            )
            answers(
                checks,
                lambda: capture_server.do_release_box_listings(4, {"confirm": True}),
                f"{said}: the release is confirmed",
            )
            answers(checks, lambda: capture_server.do_delete_box(4), f"{said}: then the box is deleted")

        with isolated_home() as home:
            _sent_wrong_card(home, 4, sku, pushed=1)
            standing(4, others)
            checks.equal(
                (listed(6), releases(6)),
                (0, [{}]),
                f"(control, {said}) a stood-down copy's box lists nothing and releases nothing",
            )
            answers(
                checks,
                lambda: capture_server.do_delete_box(6),
                f"(control, {said}) and it is deleted with no release",
            )
            checks.equal(
                Store().read().inventory.listings[sku].pushed,
                1,
                f"(control, {said}) the sent copy is still counted",
            )

    # Two copies sent: one sellable in box 4, one closed in box 6, then a twin of the first in box 7.
    for sellable, given, left in (((), 2, 0), ((7,), 1, 1)):
        said = f"two copies sent, sellable twins in boxes {list(sellable)}"
        with isolated_home() as home:
            _sent_wrong_card(home, 4, sku, pushed=2)
            standing(4, (6,), sellable)
            checks.equal(releases(4), [{"pushed": given}], f"{said}: the release plan gives up {given}")
            answers(
                checks,
                lambda: capture_server.do_release_box_listings(4, {"confirm": True}),
                f"{said}: the release is confirmed",
            )
            checks.equal(
                Store().read().inventory.listings[sku].pushed,
                left,
                f"{said}: one release leaves {left} copy sent, the one still backed",
            )
            answers(checks, lambda: capture_server.do_delete_box(4), f"{said}: then the box is deleted")


def check_run_realignment(checks: Checks) -> None:
    """D36 — a run's slot numbers are re-bound to the photographs they were taken from.

    ITS OWN ISOLATED HOME, which is this file's own lesson for the fourth time: this block
    writes photographs into a box, and the blocks above count records and history lines over
    boxes they build card by card.

    THE DEFECT: a run directory is immutable (`cli/runs.py`) and the store is not. D10 ruling 1
    lets a junk capture be deleted from the middle of a box, sliding every higher card down one
    slot; the store remaps records, photographs, sidecars and both queue files and writes a
    `renumbered` event. The run cannot be remapped — it is a record of a past event — so
    re-joining a box edited since it was identified paired every card with its NEIGHBOUR's
    slot, photograph and label. Measured on box 2, 2026-08-24: card `2/7` deleted, 537 cards
    shifted, and a re-join wrote all 47 queue entries one position off.

    Every case below was observed FAILING against the unguarded loader before it was kept.
    """
    def build(bodies, names):
        return {
            "cards": {
                f"2/{i}": {
                    "box": 2,
                    "index": i,
                    "photo": f"captures/cards/box2/{i:04d}.jpg",
                    "photo_sha256": hashlib.sha256(body).hexdigest(),
                    "identification": {"name": names[i], "number": "1", "printed_total": "9", "finish": "normal", "confidence": "high"},
                }
                for i, body in bodies.items()
            }
        }

    with isolated_home() as home:
        box = home / "captures" / "cards" / "box2"
        box.mkdir(parents=True)
        bodies = {i: f"photo-of-card-{i}".encode() for i in (1, 2, 3, 4)}
        names = {1: "Alpha", 2: "Beta", 3: "Gamma", 4: "Delta"}
        for i, body in bodies.items():
            (box / f"{i:04d}.jpg").write_bytes(body)
        original = build(bodies, names)

        # 1. Nothing has moved: the payload comes back as the SAME OBJECT, which is what keeps
        #    a healthy run's join byte-for-byte identical.
        same, moved, departed, unverified = resolve.realign(original)
        checks.ok(same is original, "D36: an unmoved run's payload is returned untouched")
        checks.equal(moved, {}, "D36: and nothing is reported as moved")
        checks.equal(departed, [], "D36: and nothing as departed")
        checks.equal(unverified, [], "D36: and the box counts as verified")

        # 2. Card 2 is deleted mid-box and 3, 4 slide down — exactly D10 ruling 1.
        (box / "0002.jpg").write_bytes(bodies[3])
        (box / "0003.jpg").write_bytes(bodies[4])
        (box / "0004.jpg").unlink()
        rebound, moved, departed, unverified = resolve.realign(original)
        checks.equal(
            moved,
            {"2/3": "2/2", "2/4": "2/3"},
            "D36: cards behind a mid-box delete re-bind to the slot their photograph is in now",
        )
        checks.equal(
            departed, ["2/2"], "D36: and the deleted card is reported departed, not joined"
        )
        checks.equal(
            sorted(rebound["cards"]),
            ["2/1", "2/2", "2/3"],
            "D36: the rebound payload holds the surviving cards at their new slots",
        )
        checks.equal(
            rebound["cards"]["2/2"]["identification"]["name"],
            "Gamma",
            "D36: and the READ travels with its photograph — the whole point, since the old "
            "loader left Gamma's name on Beta's slot and Beta's photograph",
        )
        checks.equal(
            rebound["cards"]["2/2"]["index"],
            2,
            "D36: `index` is rewritten too, not only the key — the position label is built from it",
        )
        # OBSERVED FAILING FIRST, and found on the screen rather than here: the entry read
        # `Mewtwo ex` and rendered `0096.jpg`, a photograph of a different card. `queue_entry`
        # carries this path onto the queue entry verbatim and the review screen renders exactly
        # it, so a rebound record keeping its old path shows the slot's PREVIOUS occupant —
        # this function's own defect, surviving one field deeper.
        checks.equal(
            rebound["cards"]["2/2"]["photo"],
            "captures/cards/box2/0002.jpg",
            "D36: and so is `photo` — the review screen renders that path verbatim",
        )
        checks.equal(
            original["cards"]["2/3"]["index"], 3, "D36: and the run's own payload is not mutated"
        )

        # 3. One photograph at two slots is a question, not an answer.
        (box / "0004.jpg").write_bytes(bodies[3])
        try:
            resolve.realign(original)
            checks.ok(False, "D36: a duplicated photograph must refuse")
        except runs.RunError as refusal:
            checks.ok(
                "more than one slot" in str(refusal),
                "D36: a photograph at two slots refuses rather than picking one",
            )
        (box / "0004.jpg").unlink()

        # 4. A BOX WITH NO PHOTOGRAPHS IS UNVERIFIED, NOT EMPTIED. The first draft of this
        #    declared all 53 of box 1's cards departed, because box 1's photographs had been
        #    deleted while its records lived on — which inverts what the check means. Absence
        #    of photographs is absence of evidence, not evidence of absent cards.
        for photo in box.glob("*.jpg"):
            photo.unlink()
        blind, moved, departed, unverified = resolve.realign(original)
        checks.ok(
            blind is original, "D36: a box with no photographs on disk passes through untouched"
        )
        checks.equal(departed, [], "D36: and NONE of its cards are called departed")
        checks.equal(unverified, [2], "D36: the box is reported unverified instead")

        # 5. TWO RECORDS ON ONE SLOT REFUSE, and this is the disk check's missing twin.
        #    Case 3 above catches one PHOTOGRAPH at two slots. Nothing caught two RECORDS
        #    carrying one digest: both resolve through `at` to the same position and then
        #    collide in the rebuilt payload, where the second write wins.
        #
        #    OBSERVED FAILING FIRST, on exactly this fixture: two cards in, ONE card out,
        #    `departed` empty and nothing printed. A silent drop, inside the function written
        #    to prevent one, which `CLAUDE.md` forbids outright.
        #    A FRESH BOX inside the same home: box 2's photographs were deleted by case 4
        #    above, and re-creating them would re-open assertions already made over them.
        nine = home / "captures" / "cards" / "box9"
        nine.mkdir(parents=True)
        (nine / "0002.jpg").write_bytes(b"one-photo")
        digest = hashlib.sha256(b"one-photo").hexdigest()
        twins = {
            "cards": {
                "9/1": {"box": 9, "index": 1, "photo_sha256": digest, "photo": "a.jpg"},
                "9/3": {"box": 9, "index": 3, "photo_sha256": digest, "photo": "b.jpg"},
            }
        }
        try:
            resolve.realign(twins)
            checks.ok(False, "D36: two records landing on one slot must refuse")
        except runs.RunError as refusal:
            checks.ok(
                "more than one record" in str(refusal),
                "D36: two records claiming one slot refuse rather than one being dropped",
            )
            checks.ok("9/2" in str(refusal), "D36: and the contested slot is named")

        # 6. A POSITIONLESS KEY SURVIVES A REALIGN INSTEAD OF CRASHING IT.
        #    `identify/sidecar.py` keys a capture with no position as `file:<name>` — the
        #    documented shape for a directory of photographs with no sidecars. It is never
        #    in `by_box`, so it can never move, but the rebuild walks EVERY card: one
        #    stray key used to raise an unhandled ValueError the moment anything else in
        #    its box shifted, taking `join` and `emit` down for that run permanently.
        #    OBSERVED FAILING FIRST: `ValueError: not enough values to unpack`.
        stray = {
            "cards": {
                "file:stray.jpg": {"name": "Stray", "photo": "stray.jpg"},
                "9/1": {"box": 9, "index": 1, "photo_sha256": digest, "photo": "a.jpg"},
            }
        }
        out, moved, departed, unverified = resolve.realign(stray)
        checks.ok(
            "file:stray.jpg" in out["cards"],
            "D36: a positionless key passes through a realign untouched",
        )
        checks.equal(
            moved, {"9/1": "9/2"}, "D36: and the card that really moved is still re-bound"
        )


def check_reused_box_refusal(checks: Checks) -> None:
    """D36 (amended) — a run over a box whose number was deleted and reused is refused outright.

    THE CASE `check_run_realignment` CANNOT REACH, because `realign` never opens the store.
    Box 1 was deleted 2026-08-25 with 53 Pokemon cards and its number reused 2026-08-29 for
    133 Riftbound cards (`next_box_number`, D20 amended); `2026-08-22-box1-03` still describes
    the old drawer, none of its digests are among the new box's photographs, so `realign`
    answers `unverified` and passes the keys through — after which the loader reads the
    CURRENT box's records at those keys. Observed on the owner's store: the refusal that fired
    said *"this run holds 53 riftbound card(s) and no export covers that game"* over a Pokemon
    run, because the run predates D21's `game` field and the store rung read the Riftbound
    cards now sitting at its keys, and it sent the operator to change the game on live records
    that were never this run's.

    THE RULE IS `_box_name_for`'s (D56), hoisted to `store/master.py:box_disowns_run` and read
    off the store by `Inventory.box_disowns_run`: the registry entry was made AFTER the run
    started AND the box's cards came from somewhere else. `check_pipeline_routes` asserts the
    route half over the same rule; this asserts the refusal on both paths and through the
    command, the two honest pass-throughs, and the rule's branches directly.
    """
    checks.note("")
    checks.note("REUSED BOX NUMBER — a run over a reallocated box is refused (D36 amended)")

    from cli import __main__ as entry

    def payload_for(with_game: bool) -> dict:
        # Records at keys the NEW box also uses, photographed to bytes on no disk: `realign`
        # finds no `captures/cards/box1` and answers `unverified`, which is exactly the
        # pass-through the refusal has to fire in front of. `with_game=False` is the shape
        # of the real run — it predates D21, so the store rung decides its game.
        cards = {}
        for i, (name, number) in {1: ("Dunsparce", "120"), 2: ("Alpha", "001")}.items():
            record = {
                "box": 1,
                "index": i,
                "photo": f"captures/cards/box1/{i:04d}.jpg",
                "photo_sha256": hashlib.sha256(f"old-box-1-card-{i}".encode()).hexdigest(),
                "identification": {
                    "name": name,
                    "number": number,
                    "printed_total": "159",
                    "confidence": "high",
                    "finish": None,
                },
            }
            if with_game:
                record["game"] = "pokemon"
            cards[f"1/{i}"] = record
        return {"prompt_fingerprint": "t7-reused", "cards": cards}

    def says(caught, label: str, *needles: str) -> None:
        text = str(caught) if caught is not None else ""
        missing = [needle for needle in needles if needle not in text]
        checks.ok(not missing, label, f"missing {missing!r} in:\n{text}")

    other = "2026-08-29-box1-01"
    with isolated_home() as home:
        run = runs.create("box1")
        run.set(
            capture_dir=str(home / "captures" / "cards" / "box1"),
            created_at="2000-01-01T00:00:00+00:00",
        )
        run.write_identifications(payload_for(with_game=False))
        export = write_export(run.path("export.csv"))

        # An EMPTY box disowns nobody, even one registered after the run: the name-it-later
        # flow `check_pipeline_routes` asserts is the same flow for the join.
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1)
        plan = resolve.exports_for(run, [str(export)])
        checks.equal(
            list(plan.by_game),
            ["pokemon"],
            "a box registered after the run but holding no cards is still this run's — an "
            "empty box is not evidence that the drawer changed",
        )

        # The number is reused: three Riftbound cards from another run, at the keys this
        # run's records also use. `ensure_box` stamped the entry above, well after 2000.
        with Store().write() as snapshot:
            for n in (1, 2, 3):
                card, _ = snapshot.inventory.allocate_capture(
                    1, capture_id=f"reused-{n}", game="riftbound", cid=fake_cid(f"reused-{n}")
                )
                snapshot.inventory.record_identification(
                    card.key,
                    name="Moonfall",
                    number="198/219",
                    printed_total="219",
                    confidence="high",
                    run=other,
                )
        born = Store().read().inventory.box(1).created_at
        checks.ok(
            isinstance(born, str) and born > "2000",
            "fixture: the registry entry is stamped after the run started",
            f"created_at: {born!r}",
        )

        # (a) THE REFUSAL, ON BOTH PATHS AND THROUGH THE COMMAND. The `exports_for` path is
        # the one that used to fire the misleading refusal: with no `game` on the records,
        # `_games_needed`'s store rung read `riftbound` off the foreign cards and refused for
        # want of a Riftbound export. It never gets there now.
        caught = checks.raises(
            runs.RunError,
            lambda: resolve.exports_for(run, [str(export)]),
            "a run over a box whose number was deleted and reused since is refused on the "
            "`exports_for` path, before the store rung reads a foreign card's game",
        )
        says(
            caught,
            "and the refusal names the box, the reuse, the registry stamp, the run whose "
            "cards are there now, and that nothing was touched",
            "box 1", "reused", str(born), other, "Nothing was joined",
        )
        checks.ok(
            caught is not None and "riftbound" not in str(caught),
            "and it is NOT the 'no export covers riftbound' refusal — that one blamed the "
            "operator's export for the store's reallocation",
            str(caught),
        )
        caught = checks.raises(
            runs.RunError,
            lambda: resolve.load(run, {"pokemon": export}),
            "and on `load` with a mapping handed straight in, which skips `exports_for`",
        )
        says(caught, "with the same sentence", "box 1", "reused", str(born), other)

        with quiet() as said:
            code = entry.main(["join", str(run.directory), "--export", str(export)])
        checks.equal(code, 1, "`banchi join` over that run exits 1")
        says(said.getvalue(), "and prints the refusal", "REFUSING", "reused", other)
        tables = store_tables()
        checks.equal(
            (tables["queues"], tables["listings"]),
            ([], []),
            "and both queues are empty and no listing was written — refused before anything "
            "was read at this run's keys, let alone written",
        )

        # (b) THE TWO HONEST PASS-THROUGHS. The records carry `game` now, so the store rung
        # is not consulted and the join can be shown to proceed.
        run.write_identifications(payload_for(with_game=True))
        with Store().write() as snapshot:
            snapshot.inventory.box(1).created_at = "1999-01-01T00:00:00+00:00"
        resolved = resolve.load(run, {"pokemon": export})
        checks.equal(
            resolved.unverified_boxes,
            [1],
            "a box registered BEFORE the run passes through as `unverified` — photographs "
            "missing, box unchanged: still the honest pass-through, and `unverified` still "
            "means what it meant",
        )
        with Store().write() as snapshot:
            snapshot.inventory.box(1).created_at = born
            snapshot.inventory.cards.get("1/1").run = run.name
        resolved = resolve.load(run, {"pokemon": export})
        checks.equal(
            resolved.unverified_boxes,
            [1],
            "and a box holding this run's cards is this run's drawer, however young the "
            "registry entry — the card set is what carries it",
        )

    # (c) THE RULE ITSELF, branch by branch, with the stamps the real case carries.
    ran = "2026-08-22T22:40:24+00:00"
    made = "2026-08-29T21:32:35.944+00:00"
    for label, args, expected in (
        ("an empty box disowns nobody", (made, [], "r", ran), False),
        ("a box holding this run's cards is its own", (made, [other, "r"], "r", ran), False),
        ("an unparseable registry stamp abstains", ("last week", [other], "r", ran), False),
        ("an absent run stamp abstains", (made, [other], "r", None), False),
        ("born before the run, holding others' cards: still its own", (ran, [other], "r", made), False),
        ("born after the run AND holding only others' cards: disowned", (made, [other], "r", ran), True),
    ):
        checks.equal(master.box_disowns_run(*args), expected, f"box_disowns_run: {label}")


def check_run_same_second_as_box(checks: Checks) -> None:
    """A run started in the same second as its box, and after it, is the box's own run.

    The box registry stamps `created_at` to the millisecond (`master.now`). A run stamped to
    the whole second reads as up to a second older than it is, so a run started 0.4s after
    its box looked older than the box, and `box_disowns_run` refused its join as a reused
    number. CI run 41874296624 hit this in T7's auto-hold case (n).
    """
    checks.note("")
    checks.note("SAME SECOND — a run started just after its box is not a reused number")
    with isolated_home():
        cards = [(3, 1, "Articuno", "161", None), (3, 2, "Articuno", "161", None)]
        first, _ = seam_run(checks, cards)
        # Register the box at a moment with whole milliseconds into a second and room left in
        # it, so the run below starts in that same second, after the box.
        while not 0.01 <= time.time() % 1 < 0.5:
            time.sleep(0.005)
        with Store().write() as snapshot:
            for key in ("3/1", "3/2"):
                snapshot.inventory.cards.get(key).run = first.name  # as `identify` leaves them
            snapshot.inventory.box(3).created_at = master.now()
            born = snapshot.inventory.box(3).created_at
        run_dir = runs.create("t7-same-second")
        checks.ok(
            master.newer_stamp(born, run_dir.created_at) is not True,
            "a run created after its box never reads as older than the box",
            f"box {born}, run {run_dir.created_at}",
        )
        run_dir.write_identifications(identifications_for(cards))
        export = write_export(run_dir.path("export.csv"))
        command(checks, "join", str(run_dir.directory), "--export", str(export))


def check_run_folder_named_by_central_day(checks: Checks) -> None:
    """A run's folder is named by the US Central day it started on. A folder that exists keeps its name,
    and the run list goes by when a run was made, not by that name."""
    with tempfile.TemporaryDirectory() as tmp:
        kept = Path(tmp) / "2026-10-28-box-01"
        kept.mkdir()
        with central_clock("2026-10-27T12:30", runs):
            by_day = runs.create("box", root=tmp).directory.name
        with central_clock("2026-10-27T19:30", runs):
            by_evening = runs.create("box", root=tmp).directory.name
        checks.equal(by_day, "2026-10-27-box-01", "a run started at 12:30 Central is named for that day")
        checks.equal(by_evening, "2026-10-27-box-02",
                     "a run started at 19:30 Central is named for that day too, never tomorrow")
        checks.ok(kept.is_dir(), "a folder that was already there keeps its name")
    with isolated_home():
        # An evening run whose folder is named for the next day, then a run made later that evening.
        with central_clock("2026-10-27T19:30", runs):
            first = runs.create("box").directory
        first.rename(first.with_name("2026-10-28-box-01"))
        with central_clock("2026-10-27T20:00", runs):
            later = runs.create("box").directory.name
        checks.equal([row["run"] for row in pipeline_routes.do_pipeline_runs()["runs"]],
                     [later, "2026-10-28-box-01"],
                     "the run list puts the run made last first, not the folder named for a later day")


def check_box_true_index(checks: Checks) -> None:
    """A box has a TRUE INDEX that is never reused, and a run over a deleted drawer says so.

    THE OWNER'S REPORT, 2026-09-11, VERBATIM: *"im seeing that i deleted an old box 1, started
    writing into a new box (now new box 1) and if i go on say my runs tab it shows that i'd run
    a 'Box 1' run a long time ago etc. it's confusing."* Their ruling in the same breath: *"box
    #s as indexes should be immutable so if i delete a box # that deleted box's index # is not
    deleted, like box # and index # should not be the same thing, a box needs an index # not
    visible anywhere in the app thats a true index rather than cheaply using boxes as an
    index."*

    THE FIXTURE IS THEIR OWN STORE'S SHAPE, which D36 records: box 1 held 53 Pokemon cards on
    2026-08-22 and box 1 has held 133 Riftbound cards since 2026-08-29. It is built here rather
    than described, because every claim below is about what happens when one number names two
    drawers and no smaller fixture has two drawers in it.

    IT IS NOT `check_reused_box_refusal` AGAIN. That block asserts the older rule — the stamp
    and the card set — which reasons from the SHAPE of the evidence and must abstain when it
    cannot tell. This asserts the identity that makes the same question a lookup, and the two
    coexist on purpose: every run on the owner's machine predates the id, so the older rule is
    what answers their actual complaint and both arms are exercised here against one store.

    WHAT IT DELIBERATELY DOES NOT ASSERT: that the NUMBER stops being reused. D20 hands out the
    lowest free integer and that stays correct — a physical drawer relabelled 1 really is box 1
    — so the reuse is asserted as a REQUIREMENT below rather than guarded against.
    """
    checks.note("")
    checks.note("BOX TRUE INDEX — the drawer's identity outlives its number (D145)")

    OLD_RUN, NEW_RUN = "2026-08-22-box1-03", "2026-08-29-box1-01"

    def manifest(name: str, created: str, bid) -> None:
        directory = files.runs_dir() / name
        directory.mkdir(parents=True, exist_ok=True)
        scope = {"box": 1, "whole_box": True, "cards": None}
        if bid is not None:
            scope["bid"] = bid
        files.write_json(
            directory / "manifest.json",
            {
                "created_at": created,
                "capture_dir": str(files.home() / "captures/cards/box1"),
                "scope": scope,
                "collected": True,
                "joined": True,
            },
        )

    with isolated_home():
        # --- the drawer that is about to depart ------------------------------------------
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            old = inventory.ensure_box(1, name="Pokemon shakedown")
            old.created_at = "2026-08-22T09:00:00+00:00"
            for n in range(53):
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"shakedown-{n}"))
                card.game, card.run = "pokemon", OLD_RUN
            old_bid = old.bid
        checks.equal(old_bid, 1, "the first drawer in an empty store is index 1")
        manifest(OLD_RUN, "2026-08-22T10:12:00+00:00", old_bid)

        # --- the deletion, exactly as `do_delete_box` performs it -------------------------
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            for key in [k for k, c in inventory.cards.items() if int(c.box) == 1]:
                del inventory.cards[key]
            entry = inventory.boxes.pop("1")
            inventory._log(
                "box_deleted", None, box=1, bid=entry.bid, name=entry.name, cards=53, buried=0,
            )

        # --- the number is free: no registry entry, and the deletion record says so -----------
        def departed() -> list:
            row = pipeline_routes._summary(files.runs_dir() / OLD_RUN, pipeline_routes._box_names())
            return [row["box_bid"], row["box_former"], row["box_name"]]

        checks.equal(
            departed(), [old_bid, True, "Pokemon shakedown"],
            "NUMBER NOT REUSED: a run over a deleted drawer says Deleted and keeps the drawer's name",
        )
        manifest(OLD_RUN, "2026-08-22T10:12:00+00:00", None)
        checks.equal(
            departed(), [None, True, None],
            "NUMBER NOT REUSED: a run with no drawer index says Deleted, and takes no name it cannot prove",
        )
        manifest(OLD_RUN, "2026-08-22T10:12:00+00:00", old_bid)

        # --- the replacement, allocated the lowest free NUMBER (D20) ----------------------
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            number = inventory.next_box_number()
            checks.equal(
                number,
                1,
                "THE NUMBER IS STILL REUSED, AND THAT IS THE REQUIREMENT RATHER THAN THE BUG "
                "(D20): a physical drawer relabelled 1 really is box 1, and the owner did not "
                "ask for monotonic numbers. Making this 2 would be 'fixing' the complaint by "
                "changing what the operator reads off the shelf",
            )
            new = inventory.ensure_box(number, name="RB Epics")
            new.created_at = "2026-08-29T14:00:00+00:00"
            for n in range(133):
                card, _ = inventory.allocate_capture(number, cid=fake_cid(f"epics-{n}"))
                card.game, card.run = "riftbound", NEW_RUN
            new_bid = new.bid
        manifest(NEW_RUN, "2026-08-29T15:00:00+00:00", new_bid)

        checks.equal(
            new_bid,
            2,
            "AND THE INDEX IS NOT. The deleted drawer's 1 is spent forever — `next_box_id` is "
            "a high-water mark over a counter a deletion cannot lower, which is D10's rule for "
            "the card index inside a box and the one thing `next_box_number` above is "
            "deliberately not",
        )

        snapshot = Store().read()
        checks.equal(
            snapshot.inventory.box_by_id(old_bid),
            None,
            "the departed drawer's index resolves to nothing — an id answers about ONE drawer "
            "for the life of the store, so None is 'that drawer is gone' and never 'look again "
            "under another key'",
        )
        checks.equal(
            snapshot.inventory.box_by_id(new_bid).name,
            "RB Epics",
            "and the live one resolves to the drawer that was given it",
        )
        checks.equal(
            snapshot.inventory.box(1).bid,
            new_bid,
            "while the NUMBER 1 resolves to whichever drawer is wearing it today — the two "
            "questions are different and now have different keys (D58, one register up)",
        )

        # --- what the runs tab draws ------------------------------------------------------
        names = pipeline_routes._box_names()
        old_row = pipeline_routes._summary(files.runs_dir() / OLD_RUN, names)
        new_row = pipeline_routes._summary(files.runs_dir() / NEW_RUN, names)

        checks.equal(
            [old_row["box"], old_row["box_bid"], old_row["box_former"], old_row["box_name"]],
            [1, old_bid, True, "Pokemon shakedown"],
            "THE COMPLAINT, ANSWERED: the old run still names box 1 — its directory, its "
            "photographs and every refusal about it do — and the wire now says that drawer is "
            "not the box 1 on the shelf, and what it was called. `runBoxLabel` draws `Box 1 "
            "(deleted) · Pokemon shakedown`",
        )
        checks.equal(
            old_row["box_name"],
            "Pokemon shakedown",
            "and the departed drawer's name comes off its own `box_deleted` history line, not "
            "off the registry — there is no registry entry left. D56 forbids STORING a name on "
            "a run because a live name is editable; a deleted drawer's last name cannot be "
            "edited, so it is a fact rather than a stale copy",
        )
        checks.equal(
            [new_row["box"], new_row["box_bid"], new_row["box_former"], new_row["box_name"]],
            [1, new_bid, False, "RB Epics"],
            "AND THE CURRENT RUN IS UNTOUCHED — same number, same screen, no marker, and its "
            "name still joined live off the registry (D56). A fix that marked both would have "
            "traded one confusing row for two",
        )

        # --- the arm the owner's own machine actually takes --------------------------------
        manifest(OLD_RUN, "2026-08-22T10:12:00+00:00", None)
        legacy = pipeline_routes._summary(files.runs_dir() / OLD_RUN, names)
        checks.equal(
            [legacy["box_bid"], legacy["box_former"], legacy["box_name"]],
            [None, True, None],
            "A RUN WRITTEN BEFORE THE ID EXISTS IS STILL CAUGHT, by the older rule "
            "(`box_disowns_run`, D36/D56) — which is EVERY RUN ON THE OWNER'S MACHINE, "
            "including the one that produced the report. It can say THAT the drawer departed "
            "and not WHICH, so there is no name to recover and `Box 1 (deleted)` is the whole "
            "of what it draws",
        )

        # --- the join refuses on the id, where there is one --------------------------------
        inventory = Store().read().inventory
        checks.ok(
            inventory.box_disowns_run(1, OLD_RUN, "2026-08-22T10:12:00+00:00", bid=old_bid)
            is not None,
            "`Inventory.box_disowns_run` refuses on the ID OUTRIGHT where run and box both "
            "carry one — a decision, not the inference the older rule has to make, so "
            "`cli/resolve.py:refuse_reallocated` refuses this join (D36 amended)",
        )
        checks.ok(
            inventory.box_disowns_run(1, NEW_RUN, "2026-08-29T15:00:00+00:00", bid=new_bid)
            is None,
            "and it passes the drawer's OWN run through on the same comparison — the id arm "
            "has exactly two answers and neither is an abstention",
        )
        checks.ok(
            inventory.box_disowns_run(1, OLD_RUN, "2026-08-22T10:12:00+00:00") is not None,
            "with no id passed, the older rule decides, unchanged: the registry entry is "
            "younger than the run and the box's 133 cards are all another run's",
        )


def check_emit_buried_box(checks: Checks) -> None:
    """An emit over a buried box refuses and creates no card (2026-09-27 incident).

    THE CASE: a run over box 3 was joined, then box 3 was deleted (its cards buried, its
    registry row gone). `Inventory.box_disowns_run` used to answer None for a box with no row,
    so the emit upserted a ghost card per position and sent phantom copies. Asserted: the
    deletion record refuses the run on both branches (bid, time), the single and the merged
    path refuse, a position the store holds no card at is refused, the Send screen's mapping
    shows the owner one plain sentence, and a card that MOVED to another live box still sends.
    (D36, D145.)
    """
    checks.note("")
    checks.note("EMIT OVER A BURIED BOX — refused, and no ghost card is born")

    cards = [(3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal")]

    def bury(inventory, *, log: bool) -> None:
        for key in [k for k, c in inventory.cards.items() if int(c.box) == 3]:
            del inventory.cards[key]
        entry = inventory.boxes.pop("3")
        if log:
            inventory._log("box_deleted", None, box=3, bid=entry.bid, name=entry.name,
                           cards=2, buried=2)

    def owner_sentence(said: str) -> str:
        refused = send_routes._empty_send_refusal(said, [], "sent", 1)
        return str(refused.args[-1]) if refused.args else str(refused)

    def server_said(said: str) -> str:
        """What the screen keeps behind "What the server said"."""
        return str((send_routes._empty_send_refusal(said, [], "sent", 1).data or {}).get("detail"))

    # --- both branches of `box_disowns_run`, on the rule itself ---------------------------
    with isolated_home():
        inventory = Store().read().inventory
        gone = [{"event": "box_deleted", "box": 3, "bid": 7, "at": "2026-09-16T02:00:00+00:00"}]
        checks.ok(
            inventory.box_disowns_run(3, "r", "2026-09-01T00:00:00+00:00", bid=7, deleted=gone)
            is not None,
            "bid branch: the run's drawer index equals the deleted drawer's — refused",
        )
        checks.ok(
            inventory.box_disowns_run(3, "r", "2026-09-01T00:00:00+00:00", bid=8, deleted=gone)
            is None,
            "bid branch: a different drawer's index is not the deleted one — passes",
        )
        checks.ok(
            inventory.box_disowns_run(3, "r", "2026-09-01T00:00:00+00:00", deleted=gone)
            is not None,
            "time branch: no index anywhere, deleted after the run started — refused",
        )
        checks.ok(
            inventory.box_disowns_run(3, "r", "2026-09-20T00:00:00+00:00", deleted=gone)
            is None,
            "time branch: deleted BEFORE the run started — not this run's drawer, passes",
        )
        checks.ok(
            inventory.box_disowns_run(3, "r", "2026-09-01T00:00:00+00:00") is None,
            "and with no deletion record and no row the rule still abstains, as before",
        )

    # --- the single path, through the Send screen's mapping -------------------------------
    with isolated_home():
        run_dir, _ = seam_run(checks, cards)
        with Store().write() as snapshot:
            bury(snapshot.inventory, log=True)
        said = command(checks, "emit", str(run_dir.directory), exits=1)
        sentence = owner_sentence(said)
        checks.ok(
            "box 3" in sentence and "nothing was sent" in sentence
            and run_dir.name not in sentence and "REFUSING" not in sentence,
            "a run over a deleted box refuses, and the Send screen shows ONE plain sentence "
            "naming the box, with no run folder name",
            sentence,
        )
        checks.ok(run_dir.name in server_said(said), "the run folder name is kept for What the server said",
                  server_said(said))
        checks.equal(len(Store().read().inventory.cards), 0, "and no card was created")

    # --- the merged path (what Send runs): one good run, one over the buried box ----------
    with isolated_home():
        good, _ = seam_run(checks, [(4, 1, "Articuno", "161", None)])
        bad, _ = seam_run(checks, cards)
        with Store().write() as snapshot:
            bury(snapshot.inventory, log=True)
        before = len(Store().read().inventory.cards)
        said = command(checks, "emit", str(good.directory), str(bad.directory), exits=1)
        checks.ok(
            bad.name in server_said(said) and "box 3" in owner_sentence(said),
            "the merged emit refuses the whole send on the buried run, same sentence",
            said,
        )
        checks.equal(
            len(Store().read().inventory.cards), before,
            "and the merged refusal created no card and stamped nothing",
        )

    # --- a position with no card, in a live box -------------------------------------------
    with isolated_home():
        run_dir, _ = seam_run(checks, cards)
        with Store().write() as snapshot:
            bury(snapshot.inventory, log=False)
            snapshot.inventory.ensure_box(3, name="Holo Binder")
        said = command(checks, "emit", str(run_dir.directory), exits=1)
        sentence = owner_sentence(said)
        checks.ok(
            "(Holo Binder)" in sentence and "card 1" not in sentence.lower() and "3/1" not in sentence
            and "nothing was sent" in sentence,
            "a position with no card refuses, named by its box's name alone, never a key or a store index",
            sentence,
        )
        checks.ok(run_dir.name not in sentence and run_dir.name in server_said(said),
                  "and its run folder name is behind What the server said, out of the sentence", sentence)
        checks.equal(len(Store().read().inventory.cards), 0, "and no card was created")

    # --- the moved card still sends -------------------------------------------------------
    with isolated_home():
        run_dir, _ = seam_run(checks, cards)
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(4)
            snapshot.inventory.move_card("3/1", 4)
        said = command(checks, "emit", str(run_dir.directory))
        checks.ok(
            "pushed" in said and "REFUSING" not in said,
            "a run over box 3 whose card moved to box 4 still sends: nothing here may refuse "
            "a card that is where the store says it is",
            said,
        )


def check_rescue_stranded_run(checks: Checks) -> None:
    """The one-time repair for a run D36 refuses, and the binding that ends the class.

    THE CASE, MEASURED ON THE OWNER'S STORE 2026-09-12 AND REPRODUCED HERE IN MINIATURE.
    `2026-08-29-box1-01` read 133 cards out of box 1. On 2026-09-11 the operator MOVED 99 of
    them into box 3 (D83) — `1/1 -> 3/724` through `3/822` — then deleted box 1, which buried
    the 133 source records (D134), and box 1's number was reused the same evening. So the run
    describes a drawer that no longer exists, `refuse_reallocated` refuses its join forever,
    and 99 identified cards carrying a SKU each were reachable from no press in the product.
    `check_reused_box_refusal` above asserts the refusal; this asserts the way out of it.

    IT IS `realign`'s MECHANISM WITH ONE RESTRICTION LIFTED, AND THAT RESTRICTION IS RIGHT
    WHERE IT IS. `cli/resolve.py:realign` looks for a record's photograph only in the boxes
    THE RUN NAMES, because a join must never follow a card into a drawer nobody asked it
    about. `rescue` searches every live drawer — safe only because it is an explicit operator
    act, previews first, and produces a NEW run rather than changing what a join does. The
    digest rules are `realign`'s unchanged: a digest on two records or on two photographs is a
    question, not a slot, and refuses the whole run.

    AND IT BINDS THE NEW RUN TO THE DRAWER'S `bid` (D145), which is what stops the class
    recurring: box 3 may be deleted and its number reused tomorrow, and the rescue run will
    still say which drawer it was over.
    """
    checks.note("")
    checks.note("RESCUE — a stranded run's cards, re-addressed to where they are now")

    from cli import __main__ as entry
    from cli import cmd_rescue

    def hush(*_args) -> None:
        """A `say` that says nothing: these cases assert the RETURN, not the report."""

    def photo(home, box: int, index: int, body: bytes) -> str:
        directory = home / "captures" / "cards" / f"box{box}"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / f"{index:04d}.jpg").write_bytes(body)
        return hashlib.sha256(body).hexdigest()

    def stranded_payload(digests: dict) -> dict:
        """Two records still describing box 1, exactly as the run wrote them."""
        cards = {}
        for i, (name, number) in {1: ("Dunsparce", "120"), 2: ("Articuno", "145")}.items():
            cards[f"1/{i}"] = {
                "box": 1,
                "index": i,
                "photo": f"captures/cards/box1/{i:04d}.jpg",
                "photo_sha256": digests[i],
                "game": "pokemon",
                "identification": {
                    "name": name,
                    "number": number,
                    "printed_total": "159",
                    "confidence": "high",
                    "finish": None,
                },
            }
        return {"prompt_fingerprint": "t7-rescue", "cards": cards}

    def says(caught, label: str, *needles: str) -> None:
        text = str(caught) if caught is not None else ""
        missing = [needle for needle in needles if needle not in text]
        checks.ok(not missing, label, f"missing {missing!r} in:\n{text}")

    def run_count() -> int:
        return len([d for d in files.runs_dir().iterdir() if d.is_dir()])

    class Args:
        def __init__(self, run_dir, write=False):
            self.run_dir = str(run_dir)
            self.write = write

    other = "2026-09-11-box1-01"

    def reuse_box_one(snapshot, how_many: int = 2) -> None:
        """Box 1's number, reused for somebody else's cards — the reallocation itself."""
        snapshot.inventory.ensure_box(1)
        for n in range(1, how_many + 1):
            card, _ = snapshot.inventory.allocate_capture(
                1, capture_id=f"foreign-{n}", cid=fake_cid(f"foreign-{n}")
            )
            snapshot.inventory.record_identification(
                card.key, name="Moonfall", number="198/219",
                printed_total="219", confidence="high", run=other,
            )

    # ------------------------------------------------------------------ the whole repair
    with isolated_home() as home:
        # The cards are in box 3 now, at 3/2 and 3/3 — the same BYTES the run recorded a
        # digest for, under new names at new indices in a different drawer. Nothing but those
        # bytes ties the run's records to them.
        moved = {1: photo(home, 3, 2, b"rescue-card-one"), 2: photo(home, 3, 3, b"rescue-card-two")}
        run = runs.create("box1")
        run.set(
            capture_dir=str(home / "captures" / "cards" / "box1"),
            created_at="2026-08-29T22:37:47+00:00",
            model="claude-haiku-4-5-20251001",
            rule="match",
            flags={"max_edge": 1200},
            joined=True,
            emitted={"pushed": 133},
            # The source was compared, and one of its sends got no reply.
            reconciled=True,
            unconfirmed=["1/1"],
        )
        run.write_identifications(stranded_payload(moved))
        export = write_export(run.path("export.csv"))
        export_sha = hashlib.sha256(export.read_bytes()).hexdigest()
        # THE PATH THE MANIFEST STORED IS GONE, as it is after the checkout moved: the file of
        # that name still sits in the run's own folder, with the recorded digest.
        gone = home / "old-checkout" / "runs" / run.name / "export.csv"
        run.set(exports={"pokemon": {"path": str(gone), "sha256": export_sha}})

        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3, name="RB Epics")
            # THE TWO RESCUED CARDS ARE NAMED BY THE PHOTOGRAPHS THE RUN READ (D172), which
            # is what makes this block exercise the store-backed digest map rather than the
            # glob the refusal cases below still fall back to. `cards.cid` IS the digest —
            # `cli/resolve.py:_photo_digests` reads the column and puts each row to its file
            # — so a destination card wearing an invented name would match nothing, and the
            # rescue would refuse a run it is supposed to repair. 3/1 keeps an invented name
            # and no photograph: it is the card that is simply not in this run.
            for n, cid in ((1, fake_cid("dest-1")), (2, moved[1]), (3, moved[2])):
                snapshot.inventory.allocate_capture(
                    3, capture_id=f"dest-{n}", game="pokemon", cid=cid
                )
            reuse_box_one(snapshot)

        box3_bid = Store().read().inventory.box(3).bid
        checks.ok(
            isinstance(box3_bid, int) and box3_bid > 0,
            "fixture: box 3 carries a true index (D145)",
            f"bid: {box3_bid!r}",
        )
        checks.ok(
            bool(resolve.disowned_boxes(run.read_identifications(), Store().read().inventory, run)),
            "fixture: the store disowns this run's drawer, which is what makes it stranded",
        )
        # THE JOIN NO LONGER REFUSES IT (D262, amended): both records carry a digest that
        # names a card in box 3, so the join follows them there. Rescue stays for a run whose
        # cards sit in more than one box.
        try:
            resolve.exports_for(run, [str(export)])
            followed = True
        except runs.RunError:
            followed = False
        checks.ok(followed, "and the join follows its cards instead of refusing it")

        # (a) THE PREVIEW PRESSES NOTHING.
        before = run_count()
        with quiet() as said:
            code = cmd_rescue.run(Args(run.directory), print)
        checks.equal(code, 0, "`banchi rescue` previews and exits 0")
        checks.equal(
            run_count(), before,
            "and writes no run directory — the preview is the default and it presses nothing",
        )
        preview = said.getvalue()
        for needle in ("stranded", "2 card(s), all in box 3", "1/1 -> 3/2", "1/2 -> 3/3"):
            checks.ok(needle in preview, f"the preview names {needle!r}", preview)
        checks.ok(
            f"bid           {box3_bid}" in preview,
            "and it names the drawer's true index before anything is written",
            preview,
        )

        # (b) THE WRITE, AND WHAT IT PRODUCES.
        run.set(may_be_billed=["1/1"], sent_at="2000-01-01T00:00:00+00:00")
        # A SECOND PRESS LANDS AS THE FIRST MAKES ITS RUN, after both looks for an earlier rescue could have run.
        real_create = runs.create
        second: list = []

        def racing_create(*args, **kwargs):
            if not second:
                other_press = threading.Thread(
                    target=lambda: cmd_rescue.run(Args(run.directory, write=True), hush), daemon=True
                )
                second.append(other_press)
                other_press.start()
                other_press.join(timeout=3)  # held by the first press's lock; unheld, it ends well inside this
            return real_create(*args, **kwargs)

        with mock.patch.object(cmd_rescue.runs, "create", racing_create), quiet():
            code = cmd_rescue.run(Args(run.directory, write=True), print)
            for press in second:
                press.join(timeout=60)  # a hang guard
        checks.equal(code, 0, "`--write` exits 0")
        checks.equal([press.is_alive() for press in second], [False], "the second press ran and ended (control)")
        checks.equal(run_count(), before + 1, "and two presses at one moment create exactly one run directory")
        rescued = [
            runs.open_run(d)
            for d in sorted(files.runs_dir().iterdir())
            if d.is_dir() and d.name != run.directory.name
        ][0]
        checks.equal(
            rescued.manifest.get("scope"),
            {"box": 3, "whole_box": False, "cards": 2, "bid": box3_bid},
            "THE SCOPE IS THE DRAWER THE CARDS ARE IN, WITH ITS TRUE INDEX ON IT (D145) — "
            "which is the whole reason this run can never become the thing it was derived "
            "from, whatever number that drawer wears later",
        )
        checks.equal(
            rescued.manifest.get(cmd_rescue.RESCUED_FROM),
            run.name,
            "and it names the run it came from, which is the only thing that tells a rescue "
            "run from an ordinary one",
        )
        checks.equal(
            [rescued.manifest.get("joined"), rescued.manifest.get("emitted")],
            [None, None],
            "WHAT IS CARRIED IS THE READING AND WHAT IS DROPPED IS THE SOURCE'S OWN ACTS — a "
            "copied `joined`/`emitted` would claim this run had spent money and sent a file",
        )
        checks.equal(
            [rescued.manifest.get("may_be_billed"), rescued.manifest.get("sent_at")],
            [None, None],
            "a rescue sent nothing, so it carries no send time and nothing that may be billed",
        )
        checks.equal(
            rescued.manifest.get("model"),
            "claude-haiku-4-5-20251001",
            "while the reading itself carries over: these are the same answers, re-addressed",
        )
        checks.equal(
            pipeline_routes._phase(dict(rescued.manifest), False), "join",
            "a rescued run has been read, so it waits for its match and never reads as not started",
        )
        checks.equal(
            pipeline_routes._phase(dict(rescued.manifest, joined=True, emitted={"listed": ["x"]}), False),
            "reconcile",
            "and the source's compare is not carried: once filed, it still waits for its own",
        )
        checks.equal(
            pipeline_routes._summary(rescued.directory)["unconfirmed"], 0,
            "and the source's unanswered send is not shown on the rescued run",
        )
        checks.equal(
            sorted(rescued.read_identifications()["cards"]),
            ["3/2", "3/3"],
            "every record is re-keyed to the position its PHOTOGRAPH is at now — D36's own "
            "sentence, applied across drawers instead of within one",
        )
        checks.equal(
            [
                rescued.read_identifications()["cards"]["3/2"][field]
                for field in ("box", "index", "photo_sha256", "rescued_from_position")
            ],
            [3, 2, moved[1], "1/1"],
            "with the address moved, the DIGEST kept — it is the same bytes and the basis the "
            "record was matched on — and where it came from recorded on the record",
        )
        checks.equal(
            sorted(run.read_identifications()["cards"]),
            ["1/1", "1/2"],
            "AND THE SOURCE RUN IS UNTOUCHED. `cli/runs.py`'s first sentence is that a run is "
            "an immutable input; the repair derives a second run rather than editing the "
            "record of what was read",
        )

        carried = (rescued.manifest.get("exports") or {}).get("pokemon") or {}
        checks.equal(
            [carried.get("path"), carried.get("sha256")],
            [str(rescued.path("export.csv")), export_sha],
            "A NEW RESCUE CARRIES THE SOURCE'S EXPORT when the stored path is gone: the file of "
            "that name in the source run's folder, matched by its sha256",
        )

        # (c) THE RESCUE RUN JOINS, WHICH IS THE POINT.
        plan = resolve.exports_for(rescued, [str(export)])
        checks.equal(
            list(plan.by_game),
            ["pokemon"],
            "and the rescue run passes `refuse_reallocated` — not by weakening it, but "
            "because `scope.bid` matches box 3's own and there is nothing left to infer",
        )

        # (d) SAFE TO RUN TWICE.
        with quiet() as said:
            code = cmd_rescue.run(Args(run.directory, write=True), print)
        checks.equal(code, 0, "a second `--write` exits 0")
        checks.equal(
            run_count(), before + 1,
            "and writes NOTHING — an identical rescue already exists, so the command is "
            "re-runnable rather than a directory generator",
        )
        checks.ok(
            "already rescued" in said.getvalue(),
            "and says so by name rather than silently doing nothing",
            said.getvalue(),
        )

        # AND THE SAME CARDS ARE STILL THE SAME RESCUE AFTER THE STORE MOVED. `photo` is the
        # full path of a file, derived from where the store sat when the first rescue ran.
        first = rescued.read_identifications()
        elsewhere = json.loads(json.dumps(first))
        for record in elsewhere["cards"].values():
            record["photo"] = "/old-checkout/captures/cards/" + record["photo"].rsplit("/", 1)[-1]
        rescued.write_identifications(elsewhere)
        dirs = {d.name for d in files.runs_dir().iterdir() if d.is_dir()}
        with quiet() as said:
            code = cmd_rescue.run(Args(run.directory, write=True), print)
        extra = sorted({d.name for d in files.runs_dir().iterdir() if d.is_dir()} - dirs)
        checks.equal(
            extra,
            [],
            "A RUN ALREADY REBOUND IS NOT WRITTEN A SECOND TIME because the first rescue's "
            "photo path differs",
        )
        checks.ok(
            f"already rescued: {rescued.name}" in said.getvalue(),
            "and the answer names the rescue that already holds these cards",
            said.getvalue(),
        )
        # Put back, so the cases below start from one rescue.
        for name in extra:
            for child in (files.runs_dir() / name).iterdir():
                child.unlink()
            (files.runs_dir() / name).rmdir()
        rescued.write_identifications(first)

        # (e) A HEALTHY RUN IS REFUSED. Rescuing one would put a second run over the same
        # positions in runs/, which is the shape D86 measured a capped send over.
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(Args(rescued.directory), hush),
            "a run the store still reads as its own is refused rather than duplicated",
        )
        says(caught, "and the refusal says so and names the join", "not stranded", "join")

        # (f) THE ID IS THE WHOLE ARM, PROVED BY MOVING NOTHING ELSE. Box 3 is deleted and its
        # number reused: same number, same cards at the same keys, same registry stamp — the
        # ONE thing that changes is the drawer's identity. The older inference rule cannot see
        # this at all, because the box still holds this run's own cards.
        with Store().write() as snapshot:
            snapshot.inventory.box(3).bid = box3_bid + 50
        checks.ok(
            Store().read().inventory.box_disowns_run(
                3, rescued.name, rescued.created_at, bid=box3_bid
            )
            is not None,
            "A DRAWER THAT SWAPPED ITS IDENTITY UNDER A RUN IS REFUSED ON THE ID ALONE — the "
            "number, the cards and the registry stamp are all unchanged, so this is the case "
            "the timestamp-and-card-set rule structurally cannot reach. This is what the run "
            "carrying a `bid` buys",
        )
        checks.ok(
            Store().read().inventory.box_disowns_run(3, rescued.name, rescued.created_at)
            is None,
            "and with no id passed the older rule abstains towards the box being the run's "
            "own, which is correct of it and is exactly why the id has to be recorded",
        )

        # AND A RESCUE OF A RESCUE IS REACHABLE, so it must not collide with itself: the
        # manifest it derives from already carries this command's own three keys.
        before = run_count()
        with quiet():
            code = cmd_rescue.run(Args(rescued.directory, write=True), print)
        checks.equal(code, 0, "a stranded RESCUE run is itself rescuable")
        checks.equal(run_count(), before + 1, "and writes one more run directory")
        again = [
            runs.open_run(d)
            for d in sorted(files.runs_dir().iterdir())
            if d.is_dir() and d.name not in (run.directory.name, rescued.directory.name)
        ][0]
        checks.equal(
            [
                again.manifest.get(cmd_rescue.RESCUED_FROM),
                again.manifest.get("rescued_cards"),
                (again.manifest.get("scope") or {}).get("bid"),
            ],
            [rescued.name, 2, box3_bid + 50],
            "naming the run it came from, counting its own cards, and taking the drawer's NEW "
            "id — not the one it was derived from",
        )

        # A FILE OF THE SAME NAME IS NOT THE SAME EXPORT. The stored path is gone and the file in
        # the source's folder has another digest, so nothing is carried.
        changed = runs.create("box1")
        changed.set(created_at="2026-08-29T22:37:47+00:00")
        changed.write_identifications(stranded_payload(moved))
        write_export(changed.path("export.csv"))
        changed.set(
            exports={"pokemon": {"path": str(home / "old-checkout" / "export.csv"), "sha256": "0" * 64}}
        )
        dirs = {d.name for d in files.runs_dir().iterdir() if d.is_dir()}
        with quiet():
            code = cmd_rescue.run(Args(changed.directory, write=True), print)
        new = sorted({d.name for d in files.runs_dir().iterdir() if d.is_dir()} - dirs)
        checks.equal([code, len(new)], [0, 1], "a run whose export file changed is still rescued")
        checks.equal(
            [runs.open_run(files.runs_dir() / name).manifest.get("exports") for name in new],
            [None],
            "and an export whose sha256 does not match the recorded one is NOT carried",
        )

        # THE FILE MOVED UNDER `inventory/.exports/`, and the source's folder holds none of that name.
        filed = runs.create("box1")
        filed.set(created_at="2026-08-29T22:37:47+00:00")
        filed.write_identifications(stranded_payload(moved))
        content = write_export(home / "filed.csv", market={DUNSPARCE_SKU: "9.99"}).read_bytes()
        filed_sha = hashlib.sha256(content).hexdigest()
        kept = files.inventory_dir() / files.EXPORTS_DIRNAME / "pokemon" / f"t7-{filed_sha[:8]}.csv"
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_bytes(content)
        filed.set(exports={"pokemon": {"path": str(home / "old-checkout" / "gone.csv"), "sha256": filed_sha}})
        dirs = {d.name for d in files.runs_dir().iterdir() if d.is_dir()}
        with quiet():
            code = cmd_rescue.run(Args(filed.directory, write=True), print)
        new = sorted({d.name for d in files.runs_dir().iterdir() if d.is_dir()} - dirs)
        checks.equal(
            (code, [
                (runs.open_run(files.runs_dir() / name).manifest.get("exports") or {}).get("pokemon", {}).get("sha256")
                for name in new
            ]),
            (0, [filed_sha]),
            "a rescue finds its source's export under inventory/.exports/ by the recorded digest",
        )

    # ------------------------------------------------------------------ the refusals
    with isolated_home() as home:
        # ONE RECORD'S DIGEST ON TWO PHOTOGRAPHS: a digest that names two slots is a question.
        # The two records carry DIFFERENT digests on purpose — the payload half of the rule is
        # the case below, and a fixture where both records share one digest fires that instead.
        body = b"rescue-ambiguous"
        digests = {1: photo(home, 3, 2, body), 2: photo(home, 3, 4, b"rescue-unique")}
        photo(home, 3, 3, body)
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            reuse_box_one(snapshot)
        before = run_count()
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(Args(run.directory, write=True), hush),
            "a digest on two photographs refuses the whole run — `realign`'s rule, unchanged",
        )
        says(caught, "and says it is a question rather than a slot", "two photographs", "guessing")
        checks.equal(run_count(), before, "and nothing is written")

    with isolated_home() as home:
        # ONE DIGEST ON TWO RECORDS — the payload half of the same rule, which is where
        # `realign` found a silent drop.
        one = hashlib.sha256(b"rescue-same-record").hexdigest()
        photo(home, 3, 2, b"rescue-same-record")
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload({1: one, 2: one}))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            reuse_box_one(snapshot)
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(Args(run.directory, write=True), hush),
            "and a digest carried by two RECORDS refuses too, before any photograph is read",
        )
        says(caught, "naming what it refuses", "more than one record")

    with isolated_home() as home:
        # THE CARDS ARE SPREAD ACROSS TWO DRAWERS. D180 keeps a run to one box.
        digests = {1: photo(home, 3, 2, b"split-a"), 2: photo(home, 4, 20, b"split-b")}
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            snapshot.inventory.ensure_box(4)
            reuse_box_one(snapshot)
        before = run_count()
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(Args(run.directory, write=True), hush),
            "cards spread across two drawers refuse — a rescue that wrote one run over "
            "several would be a cart nobody has argued for (D180)",
        )
        says(caught, "and names both drawers", "3, 4")
        checks.equal(run_count(), before, "and nothing is written")

    with isolated_home():
        # NOTHING ON A SHELF — the owner's OTHER reallocated run, `2026-08-22-box1-03`, whose
        # 53 cards went with box 1 on 2026-08-25. There is nothing to repair, and the warning
        # `_on_hand_by_run` feeds says so rather than counting it as stranded stock.
        digests = {
            1: hashlib.sha256(b"gone-a").hexdigest(),
            2: hashlib.sha256(b"gone-b").hexdigest(),
        }
        run = runs.create("box1")
        run.set(created_at="2026-08-22T22:40:24+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            reuse_box_one(snapshot)
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(Args(run.directory, write=True), hush),
            "a stranded run whose cards have all left the store is refused rather than "
            "rescued into an empty run — measured: `2026-08-22-box1-03` is exactly this",
        )
        says(caught, "and says the cards have left", "nothing on a shelf")

        with quiet() as said:
            code = entry.main(["rescue", str(run.directory)])
        checks.equal(code, 1, "`banchi rescue` is a real subcommand and exits 1 on a refusal")
        checks.ok("REFUSING" in said.getvalue(), "printing the refusal", said.getvalue())


def check_rescue_discharges_stranded_count(checks: Checks) -> None:
    """A rescued run stops counting as stranded on `#/pricing`.

    `banchi rescue` (D36's own repair, asserted above) re-addresses a stranded run's cards
    to a new, joinable run over the drawer they are actually in — the fix `#/pricing`'s own
    tooltip sends the operator to. It never edits the STRANDED run's manifest or the store's
    `cards.run` column (`cli/cmd_rescue.py`: a rescue derives a second run rather than
    changing the record of what was read), so `_on_hand_by_run` went on counting the same
    cards under the old run's identity forever, and `GET /pipeline/pricing`'s
    `unreachable.reallocated` kept naming a run the operator had already repaired.

    This asserts `do_pipeline_worklist` subtracts every JOINED rescue's own `rescued_cards`
    from the stranded figure (summed, since a run can be rescued more than once), names the
    rescue in `rescued_by`, and — the case that matters as much as the discharge itself —
    does NOT subtract while the rescue is unjoined, because an unjoined rescue's cards are
    not on any worklist yet.
    """
    checks.note("")
    checks.note("RESCUE DISCHARGES THE COUNT — a joined rescue drops the stranded figure")

    from cli import cmd_rescue

    with isolated_home():
        # THE RUN'S OWN NAME IS WHAT `cards.run` MUST MATCH — `runs.create` timestamps it,
        # so it is captured here rather than assumed, and every card below is stamped with
        # the name this run actually got.
        old_run = runs.create("box1")
        OLD_RUN = old_run.directory.name

        # box 1 — the stranded drawer, five cards, all this run's.
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            old = inventory.ensure_box(1, name="Pokemon shakedown")
            old.created_at = "2026-08-22T09:00:00+00:00"
            moved_keys = []
            for n in range(5):
                card, _ = inventory.allocate_capture(1, cid=fake_cid(f"stranded-{n}"))
                card.game, card.run = "pokemon", OLD_RUN
                moved_keys.append(card.key)
            old_bid = old.bid

        old_run.set(
            capture_dir=str(files.home() / "captures/cards/box1"),
            created_at="2026-08-29T22:37:47+00:00",
            scope={"box": 1, "whole_box": True, "cards": None, "bid": old_bid},
            joined=True,
        )

        # box 3 — the drawer all five cards are ACTUALLY in now (D83: moved, not sold or
        # retired). `cards.run` still names `OLD_RUN`: a move changes where a card is,
        # never who read it, which is exactly what makes it stranded rather than gone, and
        # it is also what frees box 1's number to be reused (`next_box_number` counts a
        # card's own `box` column, not only the registry).
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            dest = inventory.ensure_box(3, name="RB Epics")
            dest.created_at = "2026-08-29T14:00:00+00:00"
            dest_bid = dest.bid
            for key in moved_keys:
                inventory.cards.get(key).box = 3

        # THE DELETION AND THE REALLOCATION (D36 — the owner's own store's shape): box 1's
        # registry entry goes, and its NUMBER — never its identity — comes back for an
        # unrelated drawer, the whole reason a run's `bid` and not its box number is what
        # says whether it departed.
        with Store().write() as snapshot:
            inventory = snapshot.inventory
            entry = inventory.boxes.pop("1")
            inventory._log(
                "box_deleted", None, box=1, bid=entry.bid, name=entry.name, cards=0, buried=0,
            )
            number = inventory.next_box_number()
            checks.equal(number, 1, "fixture: box 1's number is free again and reused first")
            reused = inventory.ensure_box(number, name="Someone else's drawer")
            reused.created_at = "2026-09-01T00:00:00+00:00"

        def reallocated_row(payload: dict) -> dict:
            return next(
                r for r in payload["unreachable"]["reallocated"] if r["run"] == old_run.directory.name
            )

        # (a) BEFORE ANY RESCUE — the full on-hand count, no rescue named.
        before = pipeline_routes.do_pipeline_worklist([])
        row = reallocated_row(before)
        checks.equal(
            (row["cards"], row.get("rescued"), row.get("rescued_by")),
            (5, 0, []),
            "before a rescue exists, the stranded run reports every card it still holds and "
            "names no rescue",
        )

        # (b) A RESCUE RUN, over the drawer the cards actually landed in (box 3), JOINED.
        rescue_run = runs.create("box3-rescue")
        rescue_run.set(
            capture_dir=str(files.home() / "captures/cards/box1"),
            created_at="2026-09-13T00:00:00+00:00",
            scope={"box": 3, "whole_box": False, "cards": 3, "bid": dest_bid},
            joined=True,
            **{cmd_rescue.RESCUED_FROM: old_run.directory.name},
            rescued_cards=3,
            rescued_left_behind=2,
        )
        after = pipeline_routes.do_pipeline_worklist([])
        row = reallocated_row(after)
        checks.equal(
            (row["cards"], row["rescued"], row["rescued_by"]),
            (2, 3, [rescue_run.directory.name]),
            "AFTER A JOINED RESCUE the stranded figure drops by exactly what the rescue "
            "carried away, and the row names which run took it",
        )

        # (c) AN UNJOINED RESCUE DOES NOT DISCHARGE ANYTHING — its cards are not on any
        # worklist yet, so dropping the stranded count here would be the false relief this
        # fix must not introduce.
        rescue_run.set(joined=False)
        still = pipeline_routes.do_pipeline_worklist([])
        row = reallocated_row(still)
        checks.equal(
            (row["cards"], row["rescued"], row["rescued_by"]),
            (5, 0, []),
            "an unjoined rescue is invisible to this count — the stranded run reads exactly "
            "as it did before any rescue existed",
        )


def check_rescue_route(checks: Checks) -> None:
    """`POST /pipeline/runs/<name>/rescue` — the CLI reached from a screen, D145.

    `check_rescue_stranded_run` above asserts `cmd_rescue.run` itself; this is the route that
    makes it reachable from `#/runs` at all, and it is not the same shape as every other free
    step. `do_queue_refresh` and `do_pipeline_step` return `console` verbatim (D33) because
    stdout is the one description of what a free command did — but the owner ruled, 2026-09-13,
    that raw machine text may never reach a screen, not even behind a disclosure, and
    `cmd_rescue`'s own sentences carry backticked `banchi …` invocations and decision numbers
    that are exactly the class `no mechanism on screen` refuses. So this route is the deliberate
    exception: it parses `cmd_rescue`'s stdout into a small structured shape, writes the raw
    text to a log file under the run's own directory, and returns no `console` field at all.

    RED TODAY: `pipeline_routes.do_run_rescue` does not exist until this PR.
    """
    checks.note("")
    checks.note("RESCUE ROUTE — POST /pipeline/runs/<name>/rescue, structured and never verbatim")

    def photo(home, box: int, index: int, body: bytes) -> str:
        directory = home / "captures" / "cards" / f"box{box}"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / f"{index:04d}.jpg").write_bytes(body)
        return hashlib.sha256(body).hexdigest()

    def stranded_payload(digests: dict) -> dict:
        cards = {}
        for i, (name, number) in {1: ("Dunsparce", "120"), 2: ("Articuno", "145")}.items():
            cards[f"1/{i}"] = {
                "box": 1,
                "index": i,
                "photo": f"captures/cards/box1/{i:04d}.jpg",
                "photo_sha256": digests[i],
                "game": "pokemon",
                "identification": {
                    "name": name,
                    "number": number,
                    "printed_total": "159",
                    "confidence": "high",
                    "finish": None,
                },
            }
        return {"prompt_fingerprint": "t7-rescue-route", "cards": cards}

    def run_count() -> int:
        return len([d for d in files.runs_dir().iterdir() if d.is_dir()])

    with isolated_home() as home:
        moved = {
            1: photo(home, 3, 2, b"rescue-route-card-one"),
            2: photo(home, 3, 3, b"rescue-route-card-two"),
        }
        run = runs.create("box1")
        run.set(
            capture_dir=str(home / "captures" / "cards" / "box1"),
            created_at="2026-08-29T22:37:47+00:00",
            model="claude-haiku-4-5-20251001",
            rule="match",
            flags={"max_edge": 1200},
            joined=True,
            emitted={"pushed": 133},
        )
        run.write_identifications(stranded_payload(moved))

        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3, name="RB Epics")
            for n, cid in ((1, fake_cid("dest-route-1")), (2, moved[1]), (3, moved[2])):
                snapshot.inventory.allocate_capture(
                    3, capture_id=f"dest-route-{n}", game="pokemon", cid=cid
                )
            snapshot.inventory.ensure_box(1)
            card, _ = snapshot.inventory.allocate_capture(
                1, capture_id="foreign-route-1", cid=fake_cid("foreign-route-1")
            )
            snapshot.inventory.record_identification(
                card.key, name="Moonfall", number="198/219",
                printed_total="219", confidence="high", run="2026-09-11-box1-01",
            )

        box3_bid = Store().read().inventory.box(3).bid

        # (a) THE PREVIEW: `ok:true`, `wrote:false`, and nothing new under `runs/`.
        before = run_count()
        preview = pipeline_routes.do_run_rescue(run.name, {})
        checks.equal(preview["ok"], True, "the preview exits 0")
        checks.equal(preview["wrote"], False, "and reports nothing written")
        checks.equal(run_count(), before, "and creates no run directory")
        checks.ok(
            "console" not in preview,
            "NO RAW STDOUT ON THE WIRE — the owner's 2026-09-13 ruling, and the whole reason "
            "this route exists apart from `do_pipeline_step`",
            preview,
        )
        checks.equal(
            preview["counts"]["rebound"], 2,
            "the structured count agrees with the CLI's own report: 2 cards found",
        )
        checks.equal(
            preview["destination"], {"box": 3, "box_name": "RB Epics"},
            "and names the drawer they are in now",
        )
        log_path = files.runs_dir() / preview["log"]
        checks.ok(
            log_path.is_file() and "1/1 -> 3/2" in log_path.read_text("utf-8"),
            "the raw report lands on disk, under the run's own directory, where a person at "
            "the machine — never a screen — can read it",
            preview,
        )

        # (b) THE WRITE: a new run directory, named on the response.
        wrote = pipeline_routes.do_run_rescue(run.name, {"write": True})
        checks.equal(wrote["ok"], True, "the write exits 0")
        checks.equal(wrote["wrote"], True, "and reports a write")
        checks.equal(run_count(), before + 1, "and creates exactly one new run directory")
        checks.ok(
            isinstance(wrote["new_run"], str) and (files.runs_dir() / wrote["new_run"]).is_dir(),
            "and names the new run, which is the sheet's way back in (`onOpenRun`)",
            wrote,
        )
        rescued = runs.open_run(files.runs_dir() / wrote["new_run"])
        checks.equal(
            rescued.manifest.get("scope"),
            {"box": 3, "whole_box": False, "cards": 2, "bid": box3_bid},
            "the written run is the byte-identical scope `cmd_rescue.run` itself writes — "
            "the route adds a parse, never a second decision",
        )
        checks.ok(
            "console" not in wrote,
            "the write's response carries no raw stdout either",
            wrote,
        )

        # (c) RE-PREVIEWING AFTER THE WRITE names the already-rescued run and writes nothing.
        again = pipeline_routes.do_run_rescue(run.name, {})
        checks.equal(again["ok"], True, "re-previewing after a write still exits 0")
        checks.equal(again["already_rescued"], wrote["new_run"], "and names the existing rescue")
        checks.equal(run_count(), before + 1, "and writes no second run directory")

        # (d) A REFUSAL — the source run itself, which is not stranded (its own box is live).
        healthy = runs.create("box3")
        healthy.set(created_at="2026-08-29T22:37:47+00:00")
        healthy.write_identifications({"prompt_fingerprint": "t7-rescue-route-healthy", "cards": {}})
        refused = pipeline_routes.do_run_rescue(healthy.name, {})
        checks.equal(refused["ok"], False, "a healthy run's rescue refuses")
        checks.equal(refused["reason"], "not_stranded", "and the reason is read off the CLI's own report")
        checks.ok(
            "console" not in refused,
            "a refusal carries no raw stdout either — the log file is the only place it goes",
            refused,
        )


def check_rescue_json_reasons(checks: Checks) -> None:
    """Every reason `cmd_rescue.run --json` can return, pinned against the REAL condition.

    THE COORDINATOR'S OWN FINDING: `_parse_rescue_console` (the substring parser this PR
    replaced) had six branches and only `not_stranded` was ever exercised by anything —
    reword a sentence in `cli/cmd_rescue.py` tomorrow and five reasons silently become the
    wrong code or none at all, with every check green. `--json` (D210) makes
    the command say its own answer rather than have a route guess at it from prose, and this
    is where each of the six codes gets proven against the actual condition that produces it
    — a healthy run, a run whose cards have all left, cards split across two drawers, a
    digest on two photographs, a digest on two records, and a store-backed join's own output
    directory — never a fixture that hands the parser a string.

    EVERY CASE GOES THROUGH `entry.main`, THE REAL CLI ENTRY POINT — never `cmd_rescue.run`
    called directly — so the reason travels through the same argparse `--json` flag a
    terminal or `server/pipeline_routes.py:do_run_rescue` would use.
    """
    checks.note("")
    checks.note("RESCUE --json — every reason code, pinned against the real condition")

    from cli import __main__ as entry

    def photo(home, box: int, index: int, body: bytes) -> str:
        directory = home / "captures" / "cards" / f"box{box}"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / f"{index:04d}.jpg").write_bytes(body)
        return hashlib.sha256(body).hexdigest()

    def stranded_payload(digests: dict) -> dict:
        cards = {}
        for i, (name, number) in {1: ("Dunsparce", "120"), 2: ("Articuno", "145")}.items():
            cards[f"1/{i}"] = {
                "box": 1,
                "index": i,
                "photo": f"captures/cards/box1/{i:04d}.jpg",
                "photo_sha256": digests[i],
                "game": "pokemon",
                "identification": {
                    "name": name,
                    "number": number,
                    "printed_total": "159",
                    "confidence": "high",
                    "finish": None,
                },
            }
        return {"prompt_fingerprint": "t7-rescue-json", "cards": cards}

    def reuse_box_one(snapshot) -> None:
        snapshot.inventory.ensure_box(1)
        card, _ = snapshot.inventory.allocate_capture(
            1, capture_id="reason-foreign", cid=fake_cid("reason-foreign")
        )
        snapshot.inventory.record_identification(
            card.key, name="Moonfall", number="198/219",
            printed_total="219", confidence="high", run="2026-09-11-box1-01",
        )

    def rescue_json(run_dir) -> dict:
        """Run the real CLI, real `--write`, real `--json`, and return the one parsed line."""
        with quiet() as said:
            code = entry.main(["rescue", str(run_dir), "--write", "--json"])
        lines = [line for line in said.getvalue().splitlines() if line.strip().startswith("{")]
        checks.ok(len(lines) == 1, f"exactly one JSON line printed (exit {code})", said.getvalue())
        return json.loads(lines[-1]) if lines else {}

    # ------------------------------------------------------------ not_stranded
    with isolated_home() as home:
        healthy = runs.create("box3")
        healthy.set(created_at="2026-08-29T22:37:47+00:00")
        healthy.write_identifications(stranded_payload(
            {1: hashlib.sha256(b"healthy-1").hexdigest(), 2: hashlib.sha256(b"healthy-2").hexdigest()}
        ))
        # The run says box 1, and box 1 is a live drawer the store still reads as this run's
        # own — no `box_disowns_run` sentence, so nothing is stranded.
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1)
        report = rescue_json(healthy.directory)
        checks.equal(report.get("reason"), "not_stranded", "a healthy run reports not_stranded")

    # ------------------------------------------------------------ none_on_shelf
    with isolated_home() as home:
        digests = {
            1: hashlib.sha256(b"gone-json-a").hexdigest(),
            2: hashlib.sha256(b"gone-json-b").hexdigest(),
        }
        run = runs.create("box1")
        run.set(created_at="2026-08-22T22:40:24+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            reuse_box_one(snapshot)
        report = rescue_json(run.directory)
        checks.equal(report.get("reason"), "none_on_shelf", "cards that have all left the store report none_on_shelf")
        checks.equal(report.get("counts", {}).get("rebound"), 0, "and rebound is 0")

    # ------------------------------------------------------------ spread_across_boxes
    with isolated_home() as home:
        digests = {1: photo(home, 3, 2, b"split-json-a"), 2: photo(home, 4, 20, b"split-json-b")}
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            snapshot.inventory.ensure_box(4)
            reuse_box_one(snapshot)
        report = rescue_json(run.directory)
        checks.equal(report.get("reason"), "spread_across_boxes", "cards split across two drawers report spread_across_boxes")

    # ------------------------------------------------------------ digest_ambiguous_on_disk
    with isolated_home() as home:
        body = b"rescue-json-ambiguous"
        digests = {1: photo(home, 3, 2, body), 2: photo(home, 3, 4, b"rescue-json-unique")}
        photo(home, 3, 3, body)
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload(digests))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            reuse_box_one(snapshot)
        report = rescue_json(run.directory)
        checks.equal(
            report.get("reason"), "digest_ambiguous_on_disk",
            "a digest on two photographs on disk reports digest_ambiguous_on_disk",
        )
        checks.equal(report.get("counts", {}).get("ambiguous"), 1, "naming the one record it touches")

    # ------------------------------------------------------------ digest_twice_in_run
    with isolated_home() as home:
        one = hashlib.sha256(b"rescue-json-same-record").hexdigest()
        photo(home, 3, 2, b"rescue-json-same-record")
        run = runs.create("box1")
        run.set(created_at="2026-08-29T22:37:47+00:00")
        run.write_identifications(stranded_payload({1: one, 2: one}))
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3)
            reuse_box_one(snapshot)
        report = rescue_json(run.directory)
        checks.equal(
            report.get("reason"), "digest_twice_in_run",
            "one digest carried by two records in the RUN itself reports digest_twice_in_run",
        )
        checks.equal(report.get("counts", {}).get("ambiguous"), 1, "naming the one digest")

    # ------------------------------------------------------------ no_identifications
    with isolated_home() as home:
        # THE REACHABLE CONDITION: a store-backed join's own output directory (D188) —
        # `banchi join --keys` writes a run with a report and a pricing table but never
        # `identifications.json`, because there was no frozen snapshot to write one from.
        box, index = 5, 1
        while Store().read().inventory.next_index(box) <= index:
            capture_server.do_capture(capture_payload(box))
        key = master.position_key(box, index)
        with Store().write() as snapshot:
            snapshot.inventory.record_capture(
                master.Card(box=box, index=index, photo=str(photo_of(box, index)))
            )
            snapshot.inventory.record_identification(
                key, name="Dunsparce", number="120", printed_total="159",
                confidence="high", run="an-earlier-run",
            )
        export = write_export(home / "export.csv")
        with quiet():
            code = entry.main(["join", "--keys", key, "--export", str(export)])
        checks.equal(code, 0, "the store-backed join itself exits 0")
        created = [d for d in files.runs_dir().iterdir() if d.is_dir()]
        checks.equal(len(created), 1, "and creates exactly one run directory")
        report = rescue_json(created[0])
        checks.equal(
            report.get("reason"), "no_identifications",
            "a store-backed join's own output directory reports no_identifications",
        )


def check_store_backed_join(checks: Checks) -> None:
    """PR G — `join` without a run directory, reading identifications straight off the store.

    THE PLAN'S OWN NAMED RISK, SETTLED FIRST. `cli/resolve.py:store_payload` is a NEW loader,
    built to answer for a run's `identifications.json` field for field. The surest way to trust
    it is to build one run and one store that describe the SAME three cards the same way —
    `identifications_for`'s own shape, mirrored onto the store through `record_capture` and
    `record_identification`, which is the ordinary writer `cli/cmd_identify.py` uses rather
    than a hand-poked field — load one through `resolve.load` and the other through
    `resolve.load_from_store`, and require every `SkuMatch` and every queue entry the two
    produce to compare EQUAL by dataclass equality: every field, not the ones this test
    happened to think of.

    THE REPLAY BRANCH (D36), THE OTHER WAY ROUND. `load`'s run is REPLAYED and reconciled
    against the store (`realign`, `refuse_reallocated`); `load_from_store` has no frozen
    snapshot to reconcile, so it never calls either — asserted directly below, because a
    loader that silently started calling them over a live read would be re-hashing every
    photograph in the box for nothing.
    """
    checks.note("")
    checks.note("STORE-BACKED JOIN (PR G) — `resolve.load_from_store`, and `join --keys`")

    from cli import __main__ as entry
    from cli import cmd_rescue

    cards = [
        (5, 1, "Dunsparce", "120/159", None),
        (5, 2, "Dunsparce", "120/159", "reverse_holo"),
        (5, 3, "Articuno", "161/159", "holo"),
    ]
    keys = [master.position_key(box, index) for box, index, *_ in cards]

    with isolated_home() as home:
        for box, index, *_ in cards:
            while Store().read().inventory.next_index(box) <= index:
                capture_server.do_capture(capture_payload(box))

        # A run's frozen `identifications.json`, describing three cards — `identifications_for`'s
        # own shape. Created BEFORE the store write below so the store's own `run` stamp can
        # name it: `refuse_reallocated` (D36) refuses a run whose keys are stamped by some
        # OTHER run, on purpose (`check_reused_box_refusal` exercises exactly that refusal),
        # and this fixture wants the ORDINARY case — the store and the run agreeing — not it.
        run_dir = runs.create("t7-store-parity")
        run_dir.write_identifications(identifications_for(cards))
        export = write_export(run_dir.path("export.csv"))

        # The store's own reading, written through the ordinary writers `identify` uses —
        # never a `Card` field poked directly — so this fixture exercises the real path.
        with Store().write() as snapshot:
            for box, index, name, number, finish in cards:
                key = master.position_key(box, index)
                snapshot.inventory.record_capture(
                    master.Card(
                        box=box,
                        index=index,
                        photo=str(photo_of(box, index)),
                        metadata_finish=finish,
                    )
                )
                snapshot.inventory.record_identification(
                    key,
                    name=name,
                    number=number,
                    printed_total="159",
                    confidence="high",
                    detected_finish=finish,
                    run=run_dir.name,
                )

        via_file = resolve.load(run_dir, {"pokemon": export})
        via_store = resolve.load_from_store(run_dir, keys, {"pokemon": export})

        checks.equal(
            set(via_store.matches), set(via_file.matches),
            "the store loader matches the same SKUs the file loader does",
        )
        for sku in via_file.matches:
            checks.equal(
                via_store.matches.get(sku), via_file.matches[sku],
                f"SkuMatch for {sku} agrees FIELD BY FIELD between `load` and "
                f"`load_from_store` (dataclass equality, not a hand-picked subset)",
            )
        checks.equal(
            via_store.failures, via_file.failures,
            "no pre-join failures on either path",
        )
        checks.equal(
            via_store.not_joined, via_file.not_joined,
            "nothing held out of the catalog on either path",
        )
        checks.equal(
            via_store.photos, via_file.photos,
            "the same photo path per position on both paths",
        )
        checks.equal(
            via_store.realigned, {},
            "the store path never realigns — there is no frozen snapshot to reconcile",
        )
        checks.equal(via_store.departed, [], "and never marks a card departed")
        checks.equal(via_store.unverified_boxes, [], "and never marks a box unverified")

        main_file, parked_file = resolve.entries_for(via_file)
        main_store, parked_store = resolve.entries_for(via_store)

        def entry_shape(one):
            # `first_seen` is stamped to "now" by each loader's own pass and is not a fact
            # about the card — excluded here for the reason `check_review_answer` excludes
            # timestamps elsewhere in this file, never because the rest of the shape may drift.
            return (
                one.position, one.box, one.index, one.label, one.photo, one.read,
                one.confidence, one.reason, one.candidates, one.market,
            )

        checks.equal(
            [entry_shape(e) for e in main_store],
            [entry_shape(e) for e in main_file],
            "the main review queue entry the ambiguous Dunsparce card earns is identical "
            "on both paths, candidates and all",
        )
        checks.equal(
            [entry_shape(e) for e in parked_store],
            [entry_shape(e) for e in parked_file],
            "and the parked queue agrees too (empty on this fixture)",
        )

        # ---------------------------------------------------- a card the store never saw
        caught = checks.raises(
            runs.RunError,
            lambda: resolve.store_payload(["999/999"], Store().read().inventory),
            "a key with no card at all is REFUSED, never silently dropped or matched to "
            "the wrong card (`CLAUDE.md`'s standing rule)",
        )
        checks.ok(
            caught is not None and "999/999" in str(caught),
            "and the refusal names the key",
            str(caught) if caught else "",
        )

        # ------------------------------------------------- a real, positioned, unidentified card
        capture_server.do_capture(capture_payload(5))
        blank_key = master.position_key(5, 4)
        payload = resolve.store_payload([blank_key], Store().read().inventory)
        checks.equal(
            payload["cards"][blank_key]["identification"], None,
            "a captured-but-never-identified card gets a real record with `identification: "
            "None` — never refused and never silently skipped, so `_resolve`'s existing "
            "`if not identification` branch routes it to the main queue exactly as an "
            "`identify` failure would",
        )
        checks.equal(
            payload["cards"][blank_key]["box"], 5, "and it still carries its real position"
        )
        # THE PRINTED SET CODE on the store payload (D333): an identified card's
        # identification carries the code the store kept, which is the copy the screen's join
        # reads. Passed only where the store takes it, as in check_queue_refresh_reading.
        code_kw = (
            {"set_code": "VEN"}
            if "set_code" in inspect.signature(master.Inventory.record_identification).parameters
            else {}
        )
        with Store().write() as snapshot:
            snapshot.inventory.record_identification(
                blank_key, name="Calm Rune", number="R02a", printed_total=None,
                confidence="high", **code_kw,
            )
        coded_payload = resolve.store_payload([blank_key], Store().read().inventory)
        checks.equal(
            (coded_payload["cards"][blank_key]["identification"] or {}).get("set_code", "<absent>"),
            "VEN",
            "the store payload's identification carries the printed set code the store kept",
        )

    # -------------------------------------------------------------- the CLI: `join --keys`
    with isolated_home() as home:
        for box, index, *_ in cards:
            while Store().read().inventory.next_index(box) <= index:
                capture_server.do_capture(capture_payload(box))
        with Store().write() as snapshot:
            for box, index, name, number, finish in cards:
                key = master.position_key(box, index)
                snapshot.inventory.record_capture(
                    master.Card(
                        box=box,
                        index=index,
                        photo=str(photo_of(box, index)),
                        metadata_finish=finish,
                    )
                )
                snapshot.inventory.record_identification(
                    key,
                    name=name,
                    number=number,
                    printed_total="159",
                    confidence="high",
                    detected_finish=finish,
                    run="an-earlier-run",
                )
        export = write_export(home / "export.csv")
        keys_arg = ",".join(keys)

        with quiet() as said:
            code = entry.main(["join", "some-run-dir", "--keys", keys_arg, "--export", str(export)])
        checks.equal(
            code, 1,
            "naming a run directory AND --keys together is refused rather than guessed at",
        )
        checks.ok("both" in said.getvalue().lower(), "and says so", said.getvalue())

        with quiet() as said:
            code = entry.main(["join", "--export", str(export)])
        checks.equal(code, 1, "naming NEITHER is refused rather than reading the whole store")
        checks.ok(
            "--keys" in said.getvalue(), "and names the flag that would fix it", said.getvalue()
        )

        def run_names() -> set:
            root = files.runs_dir()
            return {d.name for d in root.iterdir() if d.is_dir()} if root.is_dir() else set()

        before = run_names()
        with quiet() as said:
            code = entry.main(
                ["join", "--keys", keys_arg, "--export", str(export), "--dry-run"]
            )
        checks.equal(code, 0, "a store-backed dry run exits 0")
        checks.equal(
            run_names(), before,
            "and creates NO run directory at all — `_preview`'s own \"no manifest\" line "
            "would otherwise be false the moment `runs.create` ran ahead of it",
        )
        checks.ok(
            "no manifest" in said.getvalue(),
            "and the preview still says so", said.getvalue(),
        )

        with quiet() as said:
            code = entry.main(["join", "--keys", keys_arg, "--export", str(export)])
        checks.equal(code, 0, "the real store-backed join exits 0")
        created = run_names() - before
        checks.equal(len(created), 1, "and creates exactly one new run directory")
        new_run = runs.open_run(files.runs_dir() / next(iter(created)))
        checks.equal(
            new_run.manifest.get("selection"), {"keys": sorted(keys)},
            "the manifest records the selection that was asked for, `identify`'s own style",
        )
        checks.ok(
            not new_run.path(runs.IDENTIFICATIONS).is_file(),
            "and NEVER writes `identifications.json` — there was no snapshot to freeze",
        )
        checks.ok(
            new_run.path(runs.PRICING).is_file() and new_run.path(runs.REPORT).is_file(),
            "and DOES write this join's own report and pricing table, exactly like a "
            "run-directory join does",
        )

        # ------------------------------------------- `_phase` must not read this run as "not
        # started" (D188 footnote). `collected` is never written on a store-backed join, and
        # `_phase` used to gate every stage past "ready"/"identify" on `collected` alone, so
        # this run's badge would read "Not started" beside a real `joined: True` and real
        # `counts.skus` on disk — the exact "one badge, one set of files, disagreeing" defect.
        phase = pipeline_routes._phase(new_run.manifest, live=False)
        checks.ok(
            phase not in ("ready", "identify"),
            "a store-backed join's phase is never `ready`/`identify` — `joined` alone is "
            "sufficient evidence identification happened, by either of D188's two loaders",
            phase,
        )

        # ------------------------------------------------- rescue refuses this run by name
        caught = checks.raises(
            runs.RunError,
            lambda: cmd_rescue.run(
                type("Args", (), {"run_dir": str(new_run.directory), "write": False})(),
                lambda *_: None,
            ),
            "`banchi rescue` refuses a store-backed join's own output directory rather "
            "than crashing on a missing `identifications.json` or treating it as an "
            "ordinary un-stranded run",
        )
        checks.ok(
            caught is not None and "store-backed join" in str(caught),
            "and names WHY — this directory was never an `identify` run",
            str(caught) if caught else "",
        )


def check_run_binds_to_bid(checks: Checks) -> None:
    """A run records its drawer's TRUE INDEX from every path that starts one (D145).

    THE HALF THE RUN OBJECT NEVER ADOPTED. The route has written `bid` into the scope block
    since D145, so a run started from `#/runs` is bound. A run started in a TERMINAL had no
    `scope` block at all, and `_run_box` fell back to parsing the box number out of the capture
    directory's NAME — so `cli/resolve.py:refuse_reallocated` had nothing to compare and the
    older inference rule decided every one of them. This asserts the CLI half, which was the
    last creation path that could still produce a run nobody can bind.

    THERE IS ONE DERIVATION NOW AND THIS CASE DRIVES IT (D180). The message
    below used to read *"the shape `_resolve_scope` writes on the route"* about a call into the
    CLI's own copy — two implementations of one block, asserted to agree by prose in each
    pointing at the other. `pipeline/selection.py:scope_block` is the single reader and both
    callers adapt to it, so the agreement is structural and this case covers both.

    AND `whole_box` IS COUNTED RATHER THAN COMPARED TO A PATH. It used to be
    `capture_dir == captures/cards/boxN`, which stopped being answerable when `--box` became a
    filter over a scan of the whole capture root — the path is the ROOT now, not the drawer. So
    it asks the question the field has always meant: did this run read every photograph the
    drawer holds? The fixture below therefore has to put real files in the drawer, which is
    also what makes the assertion worth more than the path compare was.

    AND THE WARNING COUNTS CARDS RATHER THAN RUNS. `_on_hand_by_run` is what lets
    `#/pricing` say "99 in 1 run over a deleted box" instead of "1 run over a deleted box" —
    the same sentence the owner's store was printing for one run holding 99 sellable cards
    and another holding none.
    """
    checks.note("")
    checks.note("RUN -> BID — every path that starts a run records the drawer's true index")

    from cli import cmd_identify

    class FakeItem:
        def __init__(self, box):
            self.capture = sidecar.Capture(photo=Path("x.jpg"), box=box, index=1)

    with isolated_home() as home:
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(3, name="RB Epics")
            snapshot.inventory.ensure_box(4)
        inventory = Store().read().inventory
        bid3 = inventory.box(3).bid
        bid4 = inventory.box(4).bid
        checks.ok(bid3 != bid4, "fixture: two drawers, two ids", f"{bid3} vs {bid4}")

        own = home / "captures" / "cards" / "box3"
        own.mkdir(parents=True, exist_ok=True)
        # THE DRAWER HOLDS TWO PHOTOGRAPHS, which is what makes `whole_box` answerable at all
        # now: it is a count against the drawer's own directory rather than a comparison against
        # the path the command was pointed at.
        for index in (1, 2):
            (own / f"{index:04d}.jpg").write_bytes(JPEG)
        checks.equal(
            cmd_identify._scope_for([FakeItem(3), FakeItem(3)], inventory),
            {"box": 3, "whole_box": True, "cards": None, "bid": bid3},
            "a terminal run that read BOTH of box 3's photographs records the box, "
            "`whole_box`, and THE DRAWER'S TRUE INDEX — through the one derivation the route "
            "uses, so a preflight's preview and the manifest a press writes cannot disagree",
        )
        checks.equal(
            cmd_identify._scope_for([FakeItem(3)], inventory),
            {"box": 3, "whole_box": False, "cards": 1, "bid": bid3},
            "AND ONE OF THE TWO IS NOT THE WHOLE BOX, so the count is the cards rather than "
            "null. This is the arm the path compare could not answer: under a selection the "
            "scan root is `captures/cards` for a press aimed at one drawer, so `capture_dir == "
            "captures/cards/box3` was never going to be true again",
        )
        (own / "0003.jpg").write_bytes(JPEG)
        checks.equal(
            cmd_identify._scope_for([FakeItem(3), FakeItem(3)], inventory)["whole_box"],
            False,
            "and a third photograph appearing in the drawer makes the same two cards NOT the "
            "whole box — the field is about the drawer's contents and says so",
        )
        (own / "0003.jpg").unlink()
        checks.equal(
            cmd_identify._scope_for([FakeItem(3), FakeItem(4)], inventory),
            None,
            "A RUN WHOSE CAPTURES NAME TWO BOXES GETS NO SCOPE RATHER THAN A GUESSED ONE. "
            "That was D180's rule and it is the part of that entry the selection keeps: a scope "
            "naming one of two drawers would be a claim about cards it is wrong about, and "
            "`2026-08-29-box1-01` — 99 cards the path calls box 1, all in box 3 — is the cost",
        )
        checks.equal(
            cmd_identify._scope_for([FakeItem(9)], inventory),
            {"box": 9, "whole_box": False, "cards": 1, "bid": None},
            "and a box the registry has never seen gets a scope with NO id rather than a "
            "refusal — a run with no id is read by the older rule, which is the arm that has "
            "always worked. Its drawer has no directory either, so it is not a whole box: "
            "nothing can say it was",
        )
        checks.equal(
            cmd_identify._scope_for([], inventory),
            None,
            "no captures, no box, no scope",
        )

    # ------------------------------------------------------------------ the warning's figure
    with isolated_home():
        with Store().write() as snapshot:
            snapshot.inventory.ensure_box(1)
            for n in range(1, 5):
                card, _ = snapshot.inventory.allocate_capture(
                    1, capture_id=f"count-{n}", cid=fake_cid(f"count-{n}")
                )
                snapshot.inventory.record_identification(
                    card.key, name="Moonfall", number="198/219",
                    printed_total="219", confidence="high", run="stranded-run",
                )
        with Store().write() as snapshot:
            # Straight at the field: this case is about the COUNT, and `do_mark_sold`'s own
            # refusals and undo are `check_mark_sold`'s subject.
            snapshot.inventory.cards.get("1/4").state = master.SOLD
        counted = pipeline_routes._on_hand_by_run(
            Store().read().inventory, ["stranded-run", "no-such-run"]
        )
        checks.equal(
            counted.get("stranded-run"),
            3,
            "A RUN'S FIGURE IS WHAT THE STORE STILL HOLDS, NOT WHAT THE RUN READ — four cards "
            "identified, one sold, three on hand. Counted off the CARDS because that is the "
            "number a warning about stranded stock has to carry",
        )
        checks.equal(
            counted.get("no-such-run"),
            None,
            "and a run holding nothing is absent rather than zero, which is what lets the "
            "screen drop a false alarm without dropping a card",
        )


def check_printed_code_profiles(checks: Checks) -> None:
    """`riftbound_card_v1` and `one_piece_card_v1`: the wiring, and the one seam that lies.

    WHAT THIS ASSERTS AND WHAT IT CANNOT. It asserts that a model answer shaped like these
    two profiles' schemas survives every hop between the API and a catalog row — the
    parser, the raw payload written into `identifications.json`, `cli/resolve.py`'s read of
    that payload, the per-game join key, and the fold on both sides of the match. It says
    NOTHING about whether a model can read a Riftbound or One Piece card, because this
    repo holds no photograph of either: there is no eval set, no T1 score, and no accuracy
    figure for either profile. Same standing as T6's synthetic composites — self-consistent
    over a wider range than the evidence covers.

    THE SEAM THAT LIES IS THE FIELD NAME, and it is why this section reaches all the way to
    a real export instead of stopping at `parse`. `cli/resolve.py` reads the RAW model
    payload back out of the run — `identification.get("number")` — and never calls
    `prompt.parse`. So a schema that called this field `printed_code`, or copied misc's
    `printed_id`, would parse perfectly, write a perfectly good record, and then hand the
    join a card with no number at all: every card in the run back as `no_catalog_row`,
    blaming the export. Nothing short of the round trip below can see that, and the
    temptation to rename the field is permanent, because `printed_code` is what the
    registry's `join_key` calls the same idea one file over.

    THE EXPORTS ARE THE REAL ONES AND THE PRICES ARE WHY. Every identifier below is a cell
    that exists, and the pairs are chosen so that dropping a single character lands on a
    different real SKU at a different real price: `066a/298` ($8.89) against `066/298`,
    `303*/298` ($3,420.28) against `303/298` ($384.31). An invented fixture would assert
    that this code is consistent with itself.
    """
    checks.note("")
    checks.note("PRINTED-CODE PROFILES — identify/prompt.py, cli/resolve.py, the join key")

    # ------------------------------------------------- the registry <-> profile seam
    #
    # BOTH DIRECTIONS, because the two files are reconciled at import in one direction only
    # (a registry name with no profile stops the process; a profile no entry names does
    # not). The half that is not checked at import is the half asserted here: the entry
    # still names the profile that was written FOR it.
    for game, strategy in (
        ("riftbound", "riftbound_card_v1"),
        ("one_piece", "one_piece_card_v1"),
    ):
        entry = games.get(game)
        checks.equal(
            entry["prompt"],
            strategy,
            f"the {game} registry entry names {strategy} — it said `unwritten` until "
            "2026-08-23, and asking for it refused rather than reading the card with "
            "another game's prompt",
        )
        chosen = prompt.profile(strategy)

        # D3 rung 3's enum, PER GAME. `variant.FINISHES` is Pokemon's three, and reading it
        # for another game was a real bug fixed in four places on 2026-08-23. Asserted as an
        # exact set rather than by naming `normal`/`foil`, so that widening the registry
        # entry widens this without anyone remembering to.
        offered = chosen.schema["properties"]["finish"]["enum"]
        checks.equal(
            sorted(offered),
            sorted(set(entry["finishes"]) | {prompt.UNKNOWN_FINISH}),
            f"{strategy}'s finish enum is exactly {game}'s own finishes plus `unknown` — "
            "read from the registry entry, never from variant.FINISHES",
        )
        checks.ok(
            not ({"holo", "reverse_holo"} & set(offered)),
            "and it offers no Pokemon-only finish: a `reverse_holo` here would be a "
            "condition string neither game's export carries",
            f"enum was {offered!r}",
        )
        # The prompt text and the schema enum are two statements of one fact, and only the
        # schema is machine-read. A finish the model is allowed to return but is never told
        # about is a member nothing will ever produce.
        for finish in entry["finishes"]:
            checks.ok(
                f"\n  {finish}" in chosen.system,
                f"and {game}'s `{finish}` is described in the system prompt as well as "
                "allowed by the schema — an enum member the prompt never mentions is a "
                "member the model has no reason to choose",
                f"not found in {strategy}'s system prompt",
            )

        # THE FIELD NAME, asserted at the schema before the round trip asserts it in anger.
        checks.equal(
            sorted(chosen.schema["required"]),
            ["confidence", "finish", "name", "number"],
            f"{strategy} asks for FOUR fields and calls the identifier `number` — the key "
            "cli/resolve.py reads off the raw payload",
        )
        checks.ok(
            "printed_total" not in chosen.schema["properties"],
            "and `printed_total` is absent rather than blank: a game keyed by "
            "printed_code has no denominator half, and _key_printed_code never reads "
            "one in either direction",
            f"properties were {sorted(chosen.schema['properties'])!r}",
        )

        # D23's clause lost its A/B on Pokemon for $0.17 and is off in production; shipping
        # it new on a game with no eval set would be unmeasurable by construction. Asserted
        # through `user_text` rather than only on the field, because the field is only half
        # the promise — the other half is that a claim supplied anyway renders nothing.
        checks.equal(chosen.rarity_clause, "", f"{strategy} carries no rarity clause")
        checks.equal(
            prompt.user_text(rarity_claim=("Common", "Rare"), strategy=strategy),
            chosen.user,
            "and a rarity claim supplied anyway renders NOTHING — the turn is byte-for-"
            "byte the unclaimed one",
        )
        # `crop_bands: ()` — nobody has measured where either game puts a title or a
        # number, so the retry turn must not name a band the cropper will never cut.
        checks.equal(tuple(entry["crop_bands"]), (), f"{game} claims no crop bands")
        for band in ("title band", "collector number", "number is printed"):
            checks.ok(
                band not in chosen.user_with_crops,
                f"and {strategy}'s crop-retry turn does not name a `{band}` it cannot "
                "be sent — it describes enlarged views of the same card and nothing more",
                f"turn was: {chosen.user_with_crops!r}",
            )

    # `unwritten` NAMES NOBODY NOW AND STILL REFUSES. This is the case that stops a later
    # session deleting the strategy as dead: it is what the NEXT game registered here lands
    # on, and its refusal is the only thing between that game and Pokemon's contract.
    checks.ok(
        all(entry["prompt"] != prompt.UNWRITTEN for entry in games.GAMES),
        "no registry entry names `unwritten` any more",
        f"still named by: {[e['key'] for e in games.GAMES if e['prompt'] == prompt.UNWRITTEN]!r}",
    )
    checks.equal(
        prompt.PROFILES.get(prompt.UNWRITTEN, "missing"),
        None,
        "and it is kept anyway, mapped to None — the honest value for the next game, "
        "unlike `operator_note`, which named a state the product does not have and was "
        "deleted",
    )
    refusal = checks.raises(
        prompt.UnwrittenPrompt,
        lambda: prompt.profile(prompt.UNWRITTEN),
        "asking for it still refuses BY NAME rather than falling through",
    )
    if refusal is not None:
        checks.ok(
            "do not read this game with another game's prompt" in str(refusal),
            "and the refusal still says what the alternative would cost",
            f"message was: {refusal}",
        )

    # ------------------------------------------------------ the parsers, field by field
    #
    # `066a/298` and `T02 // T03` are the two shapes a fold or a tidy-up would break, and
    # both are asserted through `parse` rather than by reading the schema: the parser is
    # where a later session would reach for `normalize_number`, which upper-cases and
    # strips a leading `#`.
    riftbound_read = prompt.parse(
        {
            "name": "Ahri, Alluring",
            "number": "066a/298",
            "finish": "foil",
            "confidence": "high",
        },
        "riftbound_card_v1",
    )
    checks.equal(
        [riftbound_read.name, riftbound_read.number, riftbound_read.printed_total],
        ["Ahri, Alluring", "066a/298", ""],
        "the identifier lands WHOLE in `number`, case and letter suffix untouched, and "
        "`printed_total` is empty — a half this game does not have rather than one we "
        "failed to read",
    )
    checks.equal(
        riftbound_read.detected_finish,
        "foil",
        "and `foil` survives the parser's whitelist, which is this game's enum and not "
        "Pokemon's",
    )
    checks.equal(
        riftbound_read.has_number,
        False,
        "has_number is False, which is the honest answer to the question it asks: no "
        "number/total key CAN be built for a printed_code game",
    )
    # THE PRINTED SET CODE (D333) is read as its own field, never as the set. A
    # missing one parses as "", which settles nothing. `getattr` keeps a build without the field
    # to a named assert, not an AttributeError.
    checks.equal(
        getattr(
            prompt.parse(
                {"name": "Calm Rune", "number": "R02a", "finish": "foil", "confidence": "high"},
                "riftbound_card_v1",
            ),
            "set_code",
            "<absent>",
        ),
        "",
        "a Riftbound answer with no set_code parses its code as empty, which settles nothing",
    )
    checks.equal(
        getattr(
            prompt.parse(
                {
                    "name": "Calm Rune", "number": "R02a", "finish": "foil",
                    "confidence": "high", "set_code": " VEN ",
                },
                "riftbound_card_v1",
            ),
            "set_code",
            "<absent>",
        ),
        "VEN",
        "and a printed code is read with its spaces stripped",
    )
    checks.equal(
        prompt.parse(
            {
                "name": "Bird // Buff",
                "number": "T02 // T03",
                "finish": "unknown",
                "confidence": "medium",
            },
            "riftbound_card_v1",
        ).number,
        "T02 // T03",
        "a double-sided token keeps the SPACES around its `//` — number_index_key folds "
        "zeros and case and nothing else, so `T02//T03` would fold to `T2//T3` and match "
        "nothing",
    )
    checks.equal(
        prompt.parse(
            {"name": "x", "number": "y", "finish": "unknown", "confidence": "low"},
            "one_piece_card_v1",
        ).detected_finish,
        None,
        "`unknown` maps to None — D3's no-signal case, not a manufactured disagreement",
    )
    checks.equal(
        prompt.parse(
            {
                "name": "Monkey.D.Luffy",
                "number": "ST26-005",
                "finish": "foil",
                "confidence": "high",
            },
            "one_piece_card_v1",
        ).name,
        "Monkey.D.Luffy",
        "and a dotted, unspaced One Piece name survives verbatim — normalize_name folds "
        "case, accents, apostrophes and dashes and does NOT fold a full stop, so a "
        "respaced `Monkey D. Luffy` would never compare equal to what the card prints",
    )
    for strategy in ("riftbound_card_v1", "one_piece_card_v1"):
        checks.raises(
            prompt.MalformedIdentification,
            lambda s=strategy: prompt.parse(
                {
                    "name": "x",
                    "number": "y",
                    "finish": "reverse_holo",
                    "confidence": "high",
                },
                s,
            ),
            f"{strategy} REFUSES a Pokemon finish rather than dropping it to None — a "
            "silent drop here would lose rung 3's cross-check with nothing on screen",
        )
        checks.raises(
            prompt.MalformedIdentification,
            lambda s=strategy: prompt.parse(
                {"name": "x", "number": "y", "finish": "normal", "confidence": "sure"}, s
            ),
            "and an out-of-enum confidence too — routing reads that field",
        )
        checks.raises(
            prompt.MalformedIdentification,
            lambda s=strategy: prompt.parse(
                {"name": "x", "printed_code": "y", "finish": "normal", "confidence": "high"},
                s,
            ),
            "and a payload naming the identifier `printed_code` is a MISSING KEY, loudly "
            "— never a card read with an empty number",
        )

    # ------------------------------ the round trip: raw payload -> resolve -> a real row
    #
    # THE CASE THIS SECTION EXISTS FOR. The payload written into `identifications.json` is
    # `Identification.raw` — the model's own keys — and `cli/resolve.py` reads them back
    # without parsing. Every pair below is chosen so that one dropped character lands on a
    # different real SKU: the fold forgives zero padding and case and forgives nothing else.
    plans = (
        (
            "riftbound",
            RIFTBOUND_EXPORT,
            (
                ("066a/298", "Ahri, Alluring", "foil"),
                # The same card written unpadded. number_index_key strips leading zeros
                # from every digit run on BOTH sides, so this must aggregate onto the SKU
                # above rather than miss — which is why neither prompt demands padding.
                ("66a/298", "Ahri, Alluring", "foil"),
                ("303*/298", "Ahri, Nine-Tailed Fox", "foil"),
            ),
            {
                "8926002": ("066a/298", "Near Mint Foil", 2),
                "8927897": ("303*/298", "Near Mint Foil", 1),
            },
        ),
        (
            "one_piece",
            ONE_PIECE_EXPORT,
            (
                ("OP15-079", "Absalom", "normal"),
                ("op15-79", "Absalom", "normal"),
                ("P-105", "Sabo", "foil"),
            ),
            {
                "9196764": ("OP15-079", "Near Mint", 2),
                "9194101": ("P-105", "Near Mint Foil", 1),
            },
        ),
    )
    for game, export, reads, expected in plans:
        strategy = str(games.get(game)["prompt"])
        with isolated_home() as home:
            run = runs.Run(directory=home, manifest={})
            cards = {}
            for index, (number, name, finish) in enumerate(reads, start=1):
                parsed = prompt.parse(
                    {
                        "name": name,
                        "number": number,
                        "finish": finish,
                        "confidence": "high",
                    },
                    strategy,
                )
                cards[f"7/{index}"] = {
                    "box": 7,
                    "index": index,
                    "game": game,
                    "photo": f"captures/box7/{index:04d}.jpg",
                    # RAW, exactly as `cli/cmd_identify.py` writes it: `item.identification
                    # = dict(outcome.identification.raw)`. Writing the parsed fields here
                    # instead would test a seam the pipeline does not have.
                    "identification": dict(parsed.raw),
                }
            run.write_identifications({"cards": cards})
            report = resolve.load(run, {game: Path(export)}).joins[game].report

        checks.equal(
            report.cards_in, len(reads), f"{game}: every card reached the {game} catalog"
        )
        checks.equal(
            {
                sku: (
                    match.row[tcgcsv.NUMBER_COLUMN],
                    match.condition,
                    len(match.positions),
                )
                for sku, match in report.matches.items()
            },
            expected,
            f"{game}: the model's raw `number` reached a REAL export row through "
            "cli/resolve.py without being parsed on the way — the seam that would have "
            "silently returned no_catalog_row for the whole run if this field were named "
            "`printed_code`",
        )

    # THE PRINTED SET CODE rides the same seam. `raw` is the model's own answer, so the code
    # reaches `cli/resolve.py` as `set_code` and the join settles on it. Calm Rune (R02a) prints
    # in three sets, so this payload's code is the only thing that can name one of them.
    code_read = prompt.parse(
        {"name": "Calm Rune", "number": "R02a", "finish": "foil", "confidence": "high", "set_code": "VEN"},
        "riftbound_card_v1",
    )
    with isolated_home() as home:
        run = runs.Run(directory=home, manifest={})
        run.write_identifications({"cards": {"7/1": {
            "box": 7, "index": 1, "game": "riftbound",
            "photo": "captures/box7/0001.jpg", "identification": dict(code_read.raw),
        }}})
        code_report = resolve.load(run, {"riftbound": Path(RIFTBOUND_EXPORT)}).joins["riftbound"].report
    checks.equal(
        sorted({match.row[tcgcsv.SET_COLUMN] for match in code_report.matches.values()}),
        ["Vendetta"],
        "the code in the raw payload settles Calm Rune (R02a) to the Vendetta printing through "
        "cli/resolve.py, where the number alone leaves three sets on offer",
    )

    # The negative that gives the round trip its meaning: one character dropped is a
    # different card at a different price, and the pipeline does not smooth it over.
    with isolated_home() as home:
        run = runs.Run(directory=home, manifest={})
        run.write_identifications(
            {
                "cards": {
                    f"8/{index}": {
                        "box": 8,
                        "index": index,
                        "game": "riftbound",
                        "photo": f"captures/box8/{index:04d}.jpg",
                        "identification": dict(
                            prompt.parse(
                                {
                                    "name": "Ahri, Nine-Tailed Fox",
                                    "number": number,
                                    "finish": "foil",
                                    "confidence": "high",
                                },
                                "riftbound_card_v1",
                            ).raw
                        ),
                    }
                    for index, number in enumerate(("303*/298", "303/298"), start=1)
                }
            }
        )
        starred = resolve.load(run, {"riftbound": RIFTBOUND_EXPORT}).joins["riftbound"]
    prices = {
        match.row[tcgcsv.NUMBER_COLUMN]: match.market_price
        for match in starred.report.matches.values()
    }
    checks.equal(
        sorted(prices),
        ["303*/298", "303/298"],
        "the asterisk is not decoration: `303*/298` and `303/298` are two different real "
        "SKUs and both are found",
    )
    checks.ok(
        prices.get("303*/298") != prices.get("303/298"),
        "and they are not the same card — a model that reads the asterisk as a footnote "
        "mark lands on a real row for a real card that is not the one in its hand",
        f"prices were {prices!r}",
    )

# ---------------------------------------------------------------------- command refusals


def check_cli_refusals(checks: Checks) -> None:
    """Commands refuse and say what to edit. They never ask.

    `cli/__main__.py` opens with the rule: the pipeline runs unattended, so a command that
    cannot proceed refuses rather than prompting. A prompt in this process is not a bad
    user experience, it is a batch run stopped forever with nobody watching.
    """
    checks.note("")
    checks.note("COMMAND REFUSALS — cli/__main__.py")

    from cli import __main__ as entry

    # TEN SINCE 2026-09-12, and `scan` is still the only one that is free AND writes to a
    # CARD. `prices` writes the CORPUS — `prices adopt` previews unless given `--write`, and
    # `prices show` reads. `reprice` writes the corpus too, on `apply --write` and nowhere else
    # (D100); both of its subcommands preview by default, and neither touches a card. `rescue`
    # writes a RUN DIRECTORY on `--write` and nothing else — never the store, and never the run
    # it is given. `queue` is the newest and is the other free writer: `queue refresh`
    # re-resolves every open entry store-wide and rewrites the QUEUES on `--write`, which is a
    # question rather than a price or a copy — it spends no money, moves no quantity, and
    # cannot reach a `cleared_by_human` entry at all. Still an exact match rather than a
    # superset check: the point of this line is that a command cannot appear in the dispatch
    # without somebody editing this list, and a membership test would let one arrive unnoticed
    # — which matters most for a command that touches the store, as `scan` does. It EARNED that
    # twice in one day: `rescue` and `queue` landed hours apart and each side of the merge
    # counted eight.
    #
    # `cards` IS THE TENTH AND IT ARRIVED WITH D172. Two of its three subcommands write
    # nothing ever — `cards name` is a census and `cards audit` asks whether every card's
    # name still resolves to its photograph — and the third, `cards photos`, is the one
    # thing in this dispatch that moves 4.45 GB that cannot be re-taken, previewing by
    # default and verifying every file against a digest before its old copy is removed.
    #
    # `readings` IS THE ELEVENTH, AND IT ARRIVED WITH D189. `readings adopt`
    # writes the cached market-reading table on `--write` and nowhere else, and `readings
    # show` only reads. Unlike every other writer in this list it holds no operator
    # judgement at all — it is a mechanical newest-wins fold of two files already on disk —
    # so it is the one command here that previews by habit rather than because a real
    # decision hides inside it.
    #
    # `archive` IS THE TWELFTH, AND IT ARRIVED WITH D219. `archive
    # sweep` writes the price-history archive on `--write` and nowhere else, and `archive
    # show` only reads. Unlike `readings adopt`, `sweep --write` is never a full replace —
    # a bucket a pass does not mention survives, because the source's own 357-day window
    # means it may be the only copy of that observation left anywhere.
    #
    # `skus` IS THE THIRTEENTH, AND IT ARRIVED WITH LANE 0 OF
    # `docs/specs/identity-follows-sku.md` (owner's ruling, 2026-09-24: "yes I'd been saying
    # we build this"). `skus adopt` writes the store-owned SKU table on `--write` and
    # nowhere else. Unlike every other writer here, it never fully replaces and never
    # deletes — `store/skus.py`'s own argument, `price_history`'s shape and not
    # `readings`'s — so a SKU an export no longer lists keeps its row.
    checks.equal(
        sorted(entry.COMMANDS),
        ["archive", "boxes", "cards", "emit", "holdings-roster", "identify", "join", "match",
         "prices", "queue", "readings", "reconcile", "reprice", "rescue", "scan", "session", "skus"],
        # `boxes` IS THE FOURTEENTH (D259): `boxes names` gives every
        # unnamed box its stored default name. Previews by default; `--write` is one transaction.
        # `match` IS THE FIFTEENTH (D2, the owner picks the engine): `match status` is free and
        # `match prepare` is the free reader's one-time setup. Nothing starts it but the owner's press.
        # `holdings-roster` IS THE SIXTEENTH (D324, Banchi values the owner's investment holdings): a
        # one-off, read-only value report of a roster CSV.
        # `session` IS THE SEVENTEENTH: it refreshes TCGPLAYER_STORE_COOKIE in `.env` from the
        # owner's Chrome (or the clipboard) and writes by default; `--dry-run` writes nothing.
        "seventeen commands are registered, and only seventeen",
    )

    # No command may read stdin. Asserted against the source of every module the dispatch
    # can reach, because the failure is not visible until an unattended run hangs.
    root = REPO_ROOT
    prompting = []
    for module in sorted((root / "cli").glob("*.py")):
        text = module.read_text("utf-8")
        for needle in ("input(", "getpass", "sys.stdin.read"):
            if needle in text:
                prompting.append(f"{module.name}: {needle}")
    checks.equal(prompting, [], "no command reads from stdin — NO INTERACTIVE PROMPTS, ever")

    with isolated_home():
        missing = Path(files.home()) / "no-such-run"
        for argv, label in (
            (["join", str(missing)], "join"),
            (["emit", str(missing)], "emit"),
            (["reconcile", str(missing), str(missing / "staged.csv")], "reconcile"),
        ):
            with quiet() as said:
                code = entry.main(argv)
            checks.equal(code, 1, f"{label} on an absent run directory exits 1, never raises")
            checks.ok(
                str(missing) in said.getvalue(),
                f"and {label} names the path it could not use",
                f"said: {said.getvalue().strip()!r}",
            )

    # A MANIFEST WHOSE EXPORT HAS GONE. `2026-08-22-box1-03` recorded its export under
    # `~/Downloads`, where it no longer is, and the refusal said `export not found: <path>`
    # and nothing else — the one `exports_for` refusal with no remedy in it, beside three
    # siblings that each name what to do next.
    with isolated_home() as home:
        gone = runs.create("gone-export")
        gone.write_identifications({"prompt_fingerprint": "t7", "cards": {}})
        gone.set(exports={"pokemon": {"path": str(home / "Downloads" / "export.csv")}})
        with quiet() as said:
            code = entry.main(["join", str(gone.directory)])
        checks.equal(code, 1, "join over a manifest whose recorded export is gone exits 1")
        text = said.getvalue()
        checks.ok(
            "--export" in text and "#/runs" in text and "manifest" in text,
            "and the refusal says the manifest recorded it, and names both remedies — "
            "`--export` and the fetch on #/runs",
            f"said: {text.strip()!r}",
        )

    # argparse exits 2 on a usage error, and that is the right code — it is a different
    # failure from a run that could not proceed, and a caller scripting these needs to tell
    # them apart.
    for argv, label in (
        ([], "no subcommand"),
        (["join", "run", "--basis", "nonsense"], "an invalid --basis choice"),
    ):
        try:
            with quiet():
                entry.build_parser().parse_args(argv)
            checks.ok(False, f"{label} is refused by the parser", "parsed without error")
        except SystemExit as caught:
            checks.equal(caught.code, 2, f"{label} exits 2 (usage), not 1")

    # ---------------------------------- `identify` WITH NO PATH IS NO LONGER A USAGE ERROR
    #
    # AND THAT IS THE ONE THING THIS CHANGE COULD HAVE DONE QUIETLY. `capture_dir` was a
    # required positional, so `./banchi identify "$DIR"` with `$DIR` unset exited 2 from
    # argparse; under `nargs="*"` it is an empty list, which is a selection naming nothing,
    # which is EVERY PHOTOGRAPH IN THE STORE — a paid store-wide submission from a typo.
    #
    # THE GUARD MOVED RATHER THAN GOING, and it moved a layer down because that is where the
    # question can be asked at all: argparse cannot see that `--box 3` also names cards. So the
    # command refuses a selection that names NOTHING unless `--all` is typed, and exits 1 —
    # a refusal to proceed, which is a different failure from a usage error and scripts need
    # to tell them apart. The screen does not refuse it: it has the free preflight and a
    # confirm in front of it, and a terminal has a newline.
    with isolated_home():
        parsed = entry.build_parser().parse_args(["identify"])
        checks.equal(
            (parsed.capture_dir, getattr(parsed, "all", None)),
            ([], False),
            "`identify` with no path PARSES now — the positional is a list, and the refusal "
            "below is a layer down where the selection flags can be seen too",
        )
        with quiet() as said:
            code = entry.main(["identify", "--engine", "haiku"])
        checks.equal(code, 1, "and naming nothing exits 1 — a refusal, not a usage error")
        checks.ok(
            "--all" in said.getvalue(),
            "NAMING THE FLAG, which is the whole of the guard: the operator is told the word "
            "to type rather than left to discover that silence meant everything",
            f"said: {said.getvalue().strip()!r}",
        )
        with quiet() as said:
            code = entry.main(["identify", "--all", "--dry-run", "--engine", "haiku"])
        checks.equal(
            code,
            1,
            "and `--all` over an EMPTY store is refused as an empty selection rather than "
            "submitting nothing and reporting success",
        )


def check_identify_dry_run_is_cheap_and_never_under(checks: Checks) -> None:
    """Check cost (`identify --dry-run`) decodes nothing, never quotes under the real send,
    and a keyed selection reads only its own sidecars.

    THE MONEY GATE. The preflight is the quote the operator confirms a paid press against, so
    the estimate may be cheaper to make than the real send but never smaller than it. Measured:
    a dry run decodes and crops every photograph just to quote a cost (15.6 to 19.8 s).
    Three claims, one fixture: 4 large photographs in box 5, 26 small ones in box 6.
    """
    import base64
    import io
    import random
    from decimal import Decimal

    from cli import __main__ as cli_entry
    from cli import cmd_identify
    from identify import images as identify_images

    checks.note("")
    checks.note("IDENTIFY DRY RUN: decodes nothing, never under the real send, reads its own sidecars")

    minted = iter(range(10_000))

    def jpeg(size):
        rng = random.Random(next(minted))
        block = [(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(size[0] * size[1] // 16)]
        image = identify_images.Image.new("RGB", size)
        image.putdata((block * 16)[: size[0] * size[1]])
        out = io.BytesIO()
        image.save(out, "JPEG", quality=90)
        return base64.b64encode(out.getvalue()).decode("ascii")

    def line(lines, prefix):
        return next((x for x in lines if x.startswith(prefix)), "")

    with isolated_home():
        for _ in range(4):
            capture_server.do_capture({"box": 5, "image": jpeg((1900, 2600))})
        for _ in range(26):
            capture_server.do_capture({"box": 6, "image": jpeg((120, 168))})

        # The legacy root exists on every real store; `Selection.roots` lists it first and the
        # command refuses a root that is missing, so the fixture makes it.
        files.home().joinpath("captures", "cards").mkdir(parents=True, exist_ok=True)

        decoded: list = []
        real_prepare = cmd_identify.images.prepare
        real_located = cmd_identify.images.prepare_located

        def counting_prepare(path, **kwargs):
            decoded.append(str(path))
            return real_prepare(path, **kwargs)

        def counting_located(path, **kwargs):
            decoded.append(str(path))
            return real_located(path, **kwargs)

        reads: list = []
        real_read = sidecar.read_sidecar

        def counting_read(path):
            reads.append(str(path))
            return real_read(path)

        sent_bytes: list = []

        def fake_run_batch(requests, log=None, on_submit=None):
            sent_bytes.extend(len(base64.b64decode(r.data_b64)) for r in requests)
            return batch.BatchRun(outcomes={})

        real_run_batch = cmd_identify.batch.run_batch
        cmd_identify.images.prepare = counting_prepare
        cmd_identify.images.prepare_located = counting_located
        sidecar.read_sidecar = counting_read
        cmd_identify.batch.run_batch = fake_run_batch
        try:

            def press(*extra):
                lines: list = []
                with quiet():
                    cmd_identify.run(
                        cli_entry.build_parser().parse_args(
                            ["identify", "--engine", "haiku", "--crop", *extra]
                        ),
                        lines.append,
                    )
                return lines

            # 1. a dry run decodes nothing
            dry = press("--box", "5", "--dry-run")
            checks.equal(
                len(decoded),
                0,
                "A DRY RUN DECODES NOTHING: it quotes from a payload size estimated off the "
                "file, not from a decode-and-crop pass over every photograph",
            )
            checks.ok("to send         4" in dry, "and the dry run still counts 4 to send", f"{dry}")

            # 2. the quote is never under what a real send builds
            real = press("--box", "5")
            real_bytes = sum(sent_bytes)
            checks.ok(
                len(sent_bytes) == 4 and real_bytes > 0,
                "the real send builds 4 requests",
                f"{sent_bytes}",
            )
            quoted = Decimal(line(dry, "estimated cost").split("$")[-1] or "0")
            truth = Decimal(line(real, "estimated cost").split("$")[-1] or "0")
            checks.ok(
                quoted >= truth,
                "THE DRY-RUN COST IS NEVER UNDER THE REAL SEND'S COST",
                f"dry ${quoted} < real ${truth}",
            )
            mb = float(line(dry, "payload").split()[1])
            checks.ok(
                mb >= round(real_bytes / 1_000_000, 1),
                "and the dry-run payload is never under the bytes the real send builds",
                f"dry {mb} MB < real {real_bytes} bytes",
            )

            # 3. a keyed selection reads only its own sidecars
            reads.clear()
            keys = ["6/1", "6/2"]
            press(*[a for k in keys for a in ("--keys", k)], "--dry-run")
            checks.ok(
                0 < len(reads) <= len(keys) + 2,
                "A KEYED SELECTION READS ABOUT k SIDECARS, NEVER N",
                f"read {len(reads)} sidecars for {len(keys)} keys in a store of 30",
            )
        finally:
            cmd_identify.images.prepare = real_prepare
            cmd_identify.images.prepare_located = real_located
            sidecar.read_sidecar = real_read
            cmd_identify.batch.run_batch = real_run_batch


def check_run_and_preview_share_locate_card(checks: Checks) -> None:
    """D125: a paid run and the crop preview cut with `identify.images.prepare_located`.

    The finder is stubbed, never the model: `locate_card` answers a dfine box we choose and
    `detect_card` answers a different one, so each assertion names which finder it reached.
    The batch is faked, so nothing is paid for.
    """
    from unittest import mock

    from PIL import ImageDraw

    from cli import __main__ as cli_entry
    from cli import cmd_identify
    from identify import images
    from server import pipeline_routes

    geo = images.geometry
    size = (1500, 2600)
    base = dict(angle=0.0, fill=1.0, aspect=0.714)
    # A card-shaped box that IS the card, and one cut out of its flat interior (refused).
    good = dict(left=0.2, top=0.19, right=0.87, bottom=0.73)
    inner = dict(left=0.35, top=0.40, right=0.45, bottom=0.52)

    def photograph(path):
        frame = images.Image.new("RGB", size, (26, 28, 32))
        ImageDraw.Draw(frame).rectangle((300, 500, 1300, 1896), fill=(238, 232, 214))
        frame.save(path, format="JPEG", quality=92)

    def fake_run_batch(requests, log=None, on_submit=None):
        return batch.BatchRun(
            outcomes={
                r.custom_id: batch.Outcome(
                    r.custom_id,
                    batch.SUCCEEDED,
                    identification=prompt.parse(
                        {
                            "name": "Pikachu",
                            "number": "025",
                            "printed_total": "102",
                            "finish": "normal",
                            "confidence": "high",
                        },
                        r.strategy,
                    ),
                )
                for r in requests
            }
        )

    def scenario(located, detected):
        """-> (box the run cut with, the preview's sample, the frame's box)."""
        cut: list = []
        real_prepare = images.prepare

        def spying_prepare(path, **kwargs):
            cut.append(kwargs.get("crop_box"))
            return real_prepare(path, **kwargs)

        with isolated_home() as home:
            caps = Path(home) / "captures" / "cards" / "box3"
            caps.mkdir(parents=True)
            photograph(caps / "0001.jpg")
            (caps / "0001.json").write_text(
                json.dumps({"box": 3, "index": 1, "position": 1, "game": "pokemon"}), "utf-8"
            )
            with mock.patch.object(geo, "locate_card", lambda *a, **k: located), mock.patch.object(
                geo, "detect_card", lambda *a, **k: detected
            ), mock.patch.object(cmd_identify.batch, "run_batch", fake_run_batch), mock.patch.object(
                images, "prepare", spying_prepare
            ):
                with quiet():
                    code = cmd_identify.run(
                        cli_entry.build_parser().parse_args(["identify", str(caps), "--crop", "--engine", "haiku"]),
                        lambda line: None,
                    )
                checks.equal(code, 0, "the run exits 0")
                run_cut = list(cut)  # the run's calls only; the preview's come after
                sample = pipeline_routes.do_pipeline_crop_preview(
                    {"box": 3, "crop": True, "max_edge": 1200}
                )["sample"]
            return run_cut, sample

    # 1. The run cuts at locate_card's dfine box, padded 4% a side.
    dfine = geo.CardBox(method="dfine", **base, **good)
    tone = geo.CardBox(method="tone", **base, left=0.25, top=0.21, right=0.83, bottom=0.71)
    cut, sample = scenario(dfine, tone)
    checks.equal(
        [b.method for b in cut if b is not None],
        ["dfine"],
        "a run crops with locate_card's box: the one prepare call carries the dfine box, "
        "not detect_card's",
    )
    cw, ch = (good["right"] - good["left"]) * size[0], (good["bottom"] - good["top"]) * size[1]
    left, top, right, bottom = images.crop_rect(size, cut[-1])
    checks.ok(
        abs((right - left) - cw * 1.08) < 2 and abs((bottom - top) - ch * 1.08) < 2,
        "and it cuts at that rect with the 4% dfine pad a side",
        f"{right - left:.0f}x{bottom - top:.0f} against {cw * 1.08:.0f}x{ch * 1.08:.0f}",
    )
    # 3. The preview draws the rect the run cut.
    checks.equal(
        tuple(sample["rect"]),
        (left, top, right, bottom),
        "the preview's rect equals the run's crop_rect for the same photograph",
    )
    checks.equal(sample["method"], "dfine", "and the preview names the same finder")

    # 2. A refused dfine box falls back to detect_card's box, in the run and the preview.
    bad = geo.CardBox(method="dfine", **base, **inner)
    probe = images.Image.new("RGB", size, (26, 28, 32))
    ImageDraw.Draw(probe).rectangle((300, 500, 1300, 1896), fill=(238, 232, 214))
    checks.ok(
        images.crop_refusal(probe, bad) is not None and images.crop_refusal(probe, tone) is None,
        "fixture: the dfine box is refused and the fallback box is accepted",
    )
    cut, sample = scenario(bad, tone)
    checks.ok(
        bool(cut) and cut[-1] is not None and cut[-1].method == "tone",
        "a refused dfine box falls back: the run's last cut is detect_card's box",
        str([b and b.method for b in cut]),
    )
    checks.equal(
        (sample["method"], tuple(sample["rect"] or ())),
        ("tone", tuple(images.crop_rect(size, tone))),
        "and the preview ends on detect_card's box and rect too",
    )


def check_selection_grammar(checks: Checks) -> None:
    """`pipeline/selection.py` is ONE grammar for which cards a press covers. Four claims.

    (a) A selection that matches nothing returns NOTHING, never every card, and the empty
        answer is refused as `selection_is_empty` (`empty=True`), never returned as a result.
    (b) A malformed term refuses as `selection_invalid` with a reason on BOTH surfaces, the
        route's `parse` and the CLI's argparse adapter. A term that is refused and then
        answered anyway would be a press over every card reported as a press over some.
    (c) Each selector narrows the set, and two or more selectors intersect.
    (d) The route and the CLI parse one expression to one `Selection`, and resolve it to one
        set of cards on the store.
    """
    import socket
    import subprocess
    import urllib.request
    from http import HTTPStatus
    from types import SimpleNamespace

    from cli import __main__ as cli_entry
    from cli import cmd_identify
    from identify import batch as identify_batch
    from pipeline import selection as selection_mod
    from server import pipeline_routes

    sel = selection_mod
    checks.note("")
    checks.note("SELECTION GRAMMAR — pipeline/selection.py, one reader for the route and the CLI")

    # ------------------------------------------------ a stand-in store for `narrow`
    # `narrow` reads only these attributes, so a stand-in is the whole of what it can see.
    # Box 3 is pokemon, with dividers at index 1 and 4 (sections 1 and 2). Box 5 is riftbound.
    rows = {}
    captures = []

    def add(box, index, game, captured_at, state):
        key = f"{box}/{index}"
        captures.append(
            SimpleNamespace(
                box=box, index=index, key=key, has_position=True, game_or_default=game
            )
        )
        rows[key] = (box, index, captured_at, state)

    for index, state in ((1, "identified"), (2, "identified"), (3, "captured")):
        add(3, index, "pokemon", "2026-09-01T10:00:00", state)
    for index in (4, 5, 6):
        add(3, index, "pokemon", "2026-09-12T10:00:00", "captured")
    for index in (1, 2, 3):
        add(5, index, "riftbound", "2026-09-12T10:00:00", "captured")

    class _Cards:
        def select(self, fields, **where):
            state = where.get("state")
            return [
                (key, (box, idx, at))
                for key, (box, idx, at, st) in rows.items()
                if state is None or st == state
            ]

    class _Order:
        def of(self, index):
            return index

    class _Inventory:
        cards = _Cards()

        def box_by_id(self, bid):
            return SimpleNamespace(box=3) if bid == 70 else None

        def sections_for(self, number):
            return (1, 4) if number == 3 else ()

        def box_title(self, number):
            return f"box {number}"

        def box_order(self, box):
            return _Order()

    inventory = _Inventory()

    def narrowed(selection):
        found = sel.narrow(selection, captures, inventory=inventory, run_keys=None)
        return sorted(c.key for c in found)

    everything = sorted(c.key for c in captures)

    # ----------------------------------------------------------------- (a) empty is empty
    for label, selection in (
        ("a box nothing has been photographed into", sel.Selection(box=(9,))),
        ("a key naming a card the store does not hold", sel.Selection(keys=("9/9",))),
        ("a game no card in that drawer claims", sel.Selection(game="pokemon", box=(5,))),
        ("a state no card holds", sel.Selection(state="sold")),
        ("a capture time after every card", sel.Selection(since="2030-01-01")),
        ("a state and a game that never meet", sel.Selection(state="identified", game="riftbound")),
    ):
        got = narrowed(selection)
        checks.equal(got, [], f"(a) {label} selects ZERO cards, never every card")

    try:
        sel.refuse_empty(sel.Selection(box=(9,)), scanned=len(captures))
        checks.ok(False, "(a) an empty answer is refused as selection_is_empty", "it returned")
    except sel.SelectionError as refusal:
        checks.equal(
            (refusal.code, refusal.empty),
            ("selection_is_empty", True),
            "(a) an empty answer is refused as `selection_is_empty` with empty=True",
        )

    # ------------------------------------------------- (b) malformed refuses with a reason
    malformed = (
        ({"box": 0}, "a box that is not positive"),
        ({"box": -1}, "a negative box"),
        ({"box": "3"}, "a box sent as a string"),
        ({"box": True}, "a box sent as a boolean"),
        ({"box": []}, "an empty box list"),
        ({"box": [3, 0]}, "a box list holding a zero"),
        ({"keys": []}, "an empty key list, which must not read as every card"),
        ({"keys": "3/17"}, "keys sent as a bare string"),
        ({"keys": ["3/017"]}, "a key with padding"),
        ({"keys": ["3/0"]}, "a key with index zero"),
        ({"keys": ["3-17"]}, "a key with the wrong separator"),
        ({"keys": ["3/17", 5]}, "a key list holding a number"),
        ({"state": "nonsense"}, "a state the store does not have"),
        ({"game": "not-a-game"}, "a game the registry does not know"),
        ({"game": ""}, "an empty game"),
        ({"since": "yesterday"}, "a capture time that is not an instant"),
        ({"since": ""}, "an empty capture time"),
        ({"section": 2}, "a section with no drawer to be inside"),
        ({"box": [3, 5], "section": 1}, "a section over two drawers"),
        ({"box": 3, "bid": 3}, "a drawer named twice, two ways"),
        ({"indices": [17]}, "`indices`, the retired spelling"),
        ({"scopes": [{"box": 3}]}, "`scopes`, the retired cart"),
        ({"paths": []}, "an empty path list"),
        ({"run": "../secrets"}, "a run name with a separator"),
        ([], "a selection that is not a JSON object"),
    )
    for payload, why in malformed:
        try:
            got = sel.parse(payload)
        except sel.SelectionError as refusal:
            checks.ok(
                refusal.code == "selection_invalid" and str(refusal).strip() != "",
                f"(b) the route refuses {why} as selection_invalid, with a reason",
                f"code={refusal.code!r} message={str(refusal)!r}",
            )
            continue
        checks.ok(False, f"(b) the route refuses {why}", f"it answered: {got!r}")

    # A NULL TERM IS A VALUE AND A VALUE IS REFUSED, never read as "absent" (owner ruling on
    # PR #813: a press never pays for cards it did not name). A caller that means "any" leaves
    # the key out. Each selector is tried alone, then all of them together.
    # The list is read from `Selection`'s fields, never typed here: a term added later that
    # `parse` forgets to refuse as null would widen a press to the whole store, and a typed
    # copy of the list would not notice (review of PR #813).
    null_terms = tuple(field.name for field in dataclasses.fields(sel.Selection))
    null_refused = 0
    for term in null_terms:
        try:
            got = sel.parse({term: None})
        except sel.SelectionError as refusal:
            null_refused += refusal.code == "selection_invalid"
            checks.ok(
                refusal.code == "selection_invalid" and str(refusal).strip() != "",
                f"(b) the route refuses `{term}: null` as selection_invalid, with a reason",
                f"code={refusal.code!r} message={str(refusal)!r}",
            )
            continue
        checks.ok(False, f"(b) the route refuses `{term}: null`", f"it answered: {got!r}")
    checks.ok(
        null_refused == len(dataclasses.fields(sel.Selection)),
        "(b) `parse` refuses as null every term `Selection` has, not fewer",
        f"refused {null_refused} of {len(dataclasses.fields(sel.Selection))} terms",
    )
    try:
        got = sel.parse({term: None for term in null_terms})
    except sel.SelectionError as refusal:
        checks.ok(
            refusal.code == "selection_invalid" and str(refusal).strip() != "",
            "(b) a payload of only null terms is refused as selection_invalid, not read as every photograph",
            f"code={refusal.code!r} message={str(refusal)!r}",
        )
    else:
        checks.ok(False, "(b) a payload of only null terms is refused", f"it answered: {got!r}")

    parser = cli_entry.build_parser()
    for argv, why in (
        (["identify", "--box", "0"], "--box 0"),
        (["identify", "--keys", "3/017"], "--keys with padding"),
        (["identify", "--section", "2"], "--section with no drawer"),
        (["identify", "--box", "3", "--bid", "3"], "--box and --bid naming one drawer twice"),
        (["identify", "--state", "nonsense"], "--state the store does not have"),
    ):
        try:
            got = cmd_identify._selection_from(parser.parse_args(argv))
        except sel.SelectionError as refusal:
            checks.ok(
                refusal.code == "selection_invalid" and str(refusal).strip() != "",
                f"(b) the CLI refuses {why} as selection_invalid, with a reason",
                f"code={refusal.code!r} message={str(refusal)!r}",
            )
            continue
        checks.ok(False, f"(b) the CLI refuses {why}", f"it answered: {got!r}")

    # ---------------------------------------------- (c) each selector narrows, and they meet
    single = (
        ("box 3", sel.Selection(box=(3,)), ["3/1", "3/2", "3/3", "3/4", "3/5", "3/6"]),
        ("boxes 3 and 5", sel.Selection(box=(3, 5)), everything),
        ("bid 70, the drawer that is box 3", sel.Selection(bid=(70,)), ["3/1", "3/2", "3/3", "3/4", "3/5", "3/6"]),
        ("keys", sel.Selection(keys=("3/2", "5/1")), ["3/2", "5/1"]),
        ("game riftbound", sel.Selection(game="riftbound"), ["5/1", "5/2", "5/3"]),
        ("state identified", sel.Selection(state="identified"), ["3/1", "3/2"]),
        ("since 2026-09-10", sel.Selection(since="2026-09-10"), ["3/4", "3/5", "3/6", "5/1", "5/2", "5/3"]),
        ("section 1 of box 3", sel.Selection(box=(3,), section=1), ["3/1", "3/2", "3/3"]),
        ("section 2 of box 3", sel.Selection(box=(3,), section=2), ["3/4", "3/5", "3/6"]),
    )
    for label, selection, expected in single:
        checks.equal(narrowed(selection), expected, f"(c) the {label} selector narrows to its own cards")

    pairs = (
        ("box 3 and state identified", sel.Selection(box=(3,), state="identified"), ["3/1", "3/2"]),
        (
            "box 3, since 09-10 and state captured",
            sel.Selection(box=(3,), since="2026-09-10", state="captured"),
            ["3/4", "3/5", "3/6"],
        ),
        ("game pokemon and keys 3/1 and 5/1", sel.Selection(game="pokemon", keys=("3/1", "5/1")), ["3/1"]),
        ("section 2 of box 3 and keys 3/2 and 3/5", sel.Selection(box=(3,), section=2, keys=("3/2", "3/5")), ["3/5"]),
        (
            "boxes 3 and 5, game riftbound and since",
            sel.Selection(box=(3, 5), game="riftbound", since="2026-09-10"),
            ["5/1", "5/2", "5/3"],
        ),
    )
    for label, selection, expected in pairs:
        checks.equal(narrowed(selection), expected, f"(c) two or more selectors intersect: {label}")

    # ------------------------------------------- the real store: (a) end to end, and (d)
    from harness.tests.t7.common import capture_payload, isolated_home
    from store import files
    from store.session import Store

    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))
        for _ in range(2):
            capture_server.do_capture(capture_payload(6))
        files.home().joinpath("captures", "cards").mkdir(parents=True, exist_ok=True)

        def read_inventory():
            return Store().read().inventory

        held = sorted(c.key for c in pipeline_routes._selection_captures(sel.parse({})))
        k3 = [k for k in held if k.startswith("3/")]
        k6 = [k for k in held if k.startswith("6/")]
        checks.ok(len(held) == 5 and len(k3) == 3, "the store holds 3 cards in box 3 and 2 in box 6", f"{held}")

        for label, payload in (
            ("a key the store does not hold", {"keys": ["9/9"]}),
            ("a box nothing was photographed into", {"box": 9}),
        ):
            found, _ = sel.resolve(
                sel.parse(payload), files.home(), read_inventory=read_inventory, run_keys=None
            )
            checks.equal(found, [], f"(a) end to end, {label} resolves to ZERO cards from the store")

        cases = (
            ({"box": [3, 6]}, ["--box", "3,6"]),
            ({"box": 3}, ["--box", "3"]),
            ({"keys": [k3[0], k6[0]]}, ["--keys", f"{k3[0]},{k6[0]}"]),
            ({"keys": [k3[1], k6[1]]}, ["--keys", k3[1], "--keys", k6[1]]),
            ({"box": 3, "state": "captured"}, ["--box", "3", "--state", "captured"]),
            ({"box": 3, "section": 1}, ["--box", "3", "--section", "1"]),
            ({"game": "pokemon", "since": "2000-01-01"}, ["--game", "pokemon", "--since", "2000-01-01"]),
        )
        for payload, argv in cases:
            route_sel = pipeline_routes._resolve_selection(payload)
            cli_sel = cmd_identify._selection_from(parser.parse_args(["identify", *argv]))
            checks.equal(
                route_sel,
                cli_sel,
                f"(d) the route and the CLI parse {payload} to the same selection",
            )
            route_set = sorted(c.key for c in pipeline_routes._selection_captures(route_sel))
            cli_found, _ = sel.resolve(cli_sel, files.home(), read_inventory=read_inventory, run_keys=None)
            checks.equal(
                route_set,
                sorted(c.key for c in cli_found),
                f"(d) {payload} resolves to the same cards on the route and the CLI",
            )

    # ------------------------------ the identify route refuses a null term before any spend
    # The route is the one that spends. Blocked here: sockets, `urlopen`, the child it would
    # spawn, the hash and the paid read. A route that read `box: null` as absent would resolve
    # every photograph in the store and spawn a paid child, so the refusal is pinned at the
    # door, with the money path closed.
    spawned: list = []
    hashed: list = []
    paid: list = []
    network: list = []

    def no_network(*args, **kwargs):
        network.append(args[:1])
        raise OSError("network blocked for this check")

    def no_spawn(*args, **kwargs):
        spawned.append(args[:1])
        raise OSError("no child for this check")

    def counted(log: list, real_fn):
        def wrapper(*args, **kwargs):
            log.append(args[:1])
            return real_fn(*args, **kwargs)

        return wrapper

    def fake_run_batch(requests, log=None, on_submit=None):
        paid.append(len(requests))
        return identify_batch.BatchRun(outcomes={})

    saved = {
        "popen": subprocess.Popen,
        "sha": cmd_identify.images.sha256_of,
        "run_batch": cmd_identify.batch.run_batch,
        "create_connection": socket.create_connection,
        "connect": socket.socket.connect,
        "urlopen": urllib.request.urlopen,
    }
    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))
        subprocess.Popen = no_spawn
        cmd_identify.images.sha256_of = counted(hashed, saved["sha"])
        cmd_identify.batch.run_batch = fake_run_batch
        socket.create_connection = no_network
        socket.socket.connect = no_network
        urllib.request.urlopen = no_network
        try:
            for payload in (
                {"box": None},
                {"keys": None, "game": None},
                {"box": None, "state": None, "section": None},
            ):
                label = str(payload)
                try:
                    routed = pipeline_routes.do_pipeline_identify({"confirm": True, **payload})
                    checks.ok(False, f"the identify route refuses {label}", f"it answered: {routed!r}")
                except pipeline_routes.PipelineRefusal as refusal:
                    checks.equal(
                        (refusal.status, refusal.code),
                        (HTTPStatus.BAD_REQUEST, "selection_invalid"),
                        f"the identify route refuses {label} as 400 selection_invalid",
                    )
                checks.equal(spawned, [], f"and spawns NO child for {label}")
                checks.equal(hashed, [], f"and hashes NO photograph for {label}")
                checks.equal(paid, [], f"and makes NO paid read for {label}")
                checks.equal(network, [], f"and makes NO network call for {label}")
        finally:
            subprocess.Popen = saved["popen"]
            cmd_identify.images.sha256_of = saved["sha"]
            cmd_identify.batch.run_batch = saved["run_batch"]
            socket.create_connection = saved["create_connection"]
            socket.socket.connect = saved["connect"]
            urllib.request.urlopen = saved["urlopen"]


def check_identify_empty_refuses_before_work(checks: Checks) -> None:
    """`./banchi identify` over a selection that names no card refuses BEFORE any hash, any
    prepare, any paid read, and any network call; it exits 1 and says why.

    THE REFUSAL IS THE MONEY GATE for the empty case. A selection that matches nothing must
    not fall through to the hash, prepare and send passes with an empty list and report a
    success, and it must not reach the network to find out. Four sites are counted: the hash
    (`images.sha256_of`), the decode (`images.prepare` and `prepare_located`) and the paid
    read (`batch.run_batch`). Sockets and `urlopen` are blocked for the press, so a call that
    reaches the network is a recorded failure rather than a silent one. Two empty selections:
    a drawer that was never photographed, and a key the store does not hold.
    """
    import socket
    import urllib.request

    from cli import __main__ as cli_entry
    from cli import cmd_identify
    from identify import batch as identify_batch

    checks.note("")
    checks.note("IDENTIFY, EMPTY SELECTION: refuses before any hash, decode, paid read or network")

    hashed: list = []
    decoded: list = []
    paid: list = []
    network: list = []

    def counted(log: list, real_fn):
        def wrapper(*args, **kwargs):
            log.append(args[:1])
            return real_fn(*args, **kwargs)

        return wrapper

    def no_network(*args, **kwargs):
        network.append(args[:1])
        raise OSError("network blocked for this check")

    def fake_run_batch(requests, log=None, on_submit=None):
        paid.append(len(requests))
        return identify_batch.BatchRun(outcomes={})

    real = {
        "sha": cmd_identify.images.sha256_of,
        "prepare": cmd_identify.images.prepare,
        "located": cmd_identify.images.prepare_located,
        "run_batch": cmd_identify.batch.run_batch,
        "create_connection": socket.create_connection,
        "connect": socket.socket.connect,
        "urlopen": urllib.request.urlopen,
    }

    from harness.tests.t7.common import capture_payload, isolated_home
    from harness.tests.t7.common import quiet as quiet_out

    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))

        cmd_identify.images.sha256_of = counted(hashed, real["sha"])
        cmd_identify.images.prepare = counted(decoded, real["prepare"])
        cmd_identify.images.prepare_located = counted(decoded, real["located"])
        cmd_identify.batch.run_batch = fake_run_batch
        socket.create_connection = no_network
        socket.socket.connect = no_network
        urllib.request.urlopen = no_network
        try:
            for argv, why in (
                (["identify", "--box", "9", "--engine", "haiku"], "a drawer nothing was photographed into"),
                (["identify", "--keys", "9/9", "--engine", "haiku"], "a key the store does not hold"),
            ):
                try:
                    with quiet_out() as said:
                        code = cli_entry.main(argv)
                    text = said.getvalue()
                except Exception as failure:  # noqa: BLE001 — a crash is a finding, not a pass
                    code, text = None, f"raised {failure!r}"
                checks.equal(code, 1, f"`identify` over {why} exits 1")
                checks.ok(
                    "Nothing to identify" in text or "refused" in text,
                    f"and says why, over {why}",
                    f"said: {text.strip()!r}",
                )
                checks.equal(hashed, [], f"and hashes NO photograph over {why}")
                checks.equal(decoded, [], f"and decodes NO photograph over {why}")
                checks.equal(paid, [], f"and makes NO paid read over {why}")
                checks.equal(network, [], f"and makes NO network call over {why}")
        finally:
            cmd_identify.images.sha256_of = real["sha"]
            cmd_identify.images.prepare = real["prepare"]
            cmd_identify.images.prepare_located = real["located"]
            cmd_identify.batch.run_batch = real["run_batch"]
            socket.create_connection = real["create_connection"]
            socket.socket.connect = real["connect"]
            urllib.request.urlopen = real["urlopen"]


def check_selection_unknown_route_keys(checks: Checks) -> None:
    """A selection route refuses a body key it does not know, before any spend.

    Owner ruling: a paid run never covers cards the owner did not name. `{"confirm": true,
    "boxes": [3]}` has no selection term the reader knows (`boxes` is not `box`), so reading it
    as "no terms" would price and run the whole store. The route's own keys (`confirm`, `crop`,
    `max_edge`, `engine`, `reread_matcher`, `retry_budget`, `label`, `offset`) and the
    `Selection` fields still pass. Probed on `_resolve_send` (the seam the preflight, waiting
    and identify routes share) and on the three routes, with the money path closed.
    """
    import inspect
    import re
    import socket
    import subprocess
    import urllib.request
    from http import HTTPStatus

    from cli import cmd_identify
    from identify import batch as identify_batch
    from pipeline import selection as selection_mod
    from server import pipeline_routes

    from harness.tests.t7.common import capture_payload, isolated_home

    checks.note("")
    checks.note("SELECTION ROUTES: an unknown body key is refused, never read as the whole store")

    spawned: list = []
    paid: list = []
    network: list = []

    def no_network(*args, **kwargs):
        network.append(args[:1])
        raise OSError("network blocked for this check")

    def no_spawn(*args, **kwargs):
        spawned.append(args[:1])
        raise OSError("no child for this check")

    def fake_run_batch(requests, log=None, on_submit=None):
        paid.append(len(requests))
        return identify_batch.BatchRun(outcomes={})

    unknown = (
        {"confirm": True, "boxes": [3]},
        {"confirm": True, "box": 3, "sate": "captured"},
        {"confirm": True, "Box": 3},
    )
    known = {
        "confirm": True,
        "crop": False,
        "max_edge": 900,
        "engine": "haiku",
        "reread_matcher": False,
        "retry_budget": 1,
        "label": "a label",
        "offset": 0,
        "box": 3,
    }
    routes = (
        ("do_pipeline_preflight", pipeline_routes.do_pipeline_preflight),
        ("do_pipeline_waiting", pipeline_routes.do_pipeline_waiting),
        ("do_pipeline_identify", pipeline_routes.do_pipeline_identify),
        ("do_pipeline_crop_preview", pipeline_routes.do_pipeline_crop_preview),
    )

    saved = {
        "popen": subprocess.Popen,
        "run_batch": cmd_identify.batch.run_batch,
        "create_connection": socket.create_connection,
        "connect": socket.socket.connect,
        "urlopen": urllib.request.urlopen,
    }
    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))
        subprocess.Popen = no_spawn
        cmd_identify.batch.run_batch = fake_run_batch
        socket.create_connection = no_network
        socket.socket.connect = no_network
        urllib.request.urlopen = no_network
        try:
            for payload in unknown:
                label = str(payload)
                spawned.clear()
                try:
                    pipeline_routes._resolve_send(payload)
                    checks.ok(False, f"_resolve_send refuses {label}", "it resolved a press")
                except pipeline_routes.PipelineRefusal as refusal:
                    checks.equal(
                        (refusal.status, refusal.code),
                        (HTTPStatus.BAD_REQUEST, "selection_invalid"),
                        f"_resolve_send refuses {label} as 400 selection_invalid",
                    )
                for name, route in routes:
                    try:
                        answered = route(dict(payload))
                        checks.ok(False, f"{name} refuses {label}", f"it answered: {str(answered)[:80]!r}")
                    except pipeline_routes.PipelineRefusal as refusal:
                        checks.equal(
                            (refusal.status, refusal.code),
                            (HTTPStatus.BAD_REQUEST, "selection_invalid"),
                            f"{name} refuses {label} as 400 selection_invalid",
                        )
                    except Exception as failure:  # noqa: BLE001 — it got as far as the work
                        checks.ok(False, f"{name} refuses {label}", f"it tried to run: {failure!r}")
                checks.equal(spawned, [], f"and spawns NO child for {label}")
                checks.equal(paid, [], f"and makes NO paid read for {label}")
                checks.equal(network, [], f"and makes NO network call for {label}")

            # Known keys still pass: every route key and a selection term, no refusal.
            try:
                send = pipeline_routes._resolve_send(dict(known))
                checks.equal(
                    send.selection.box, (3,), "_resolve_send still accepts every route key with a box"
                )
            except pipeline_routes.PipelineRefusal as refusal:
                checks.ok(False, "_resolve_send still accepts every route key", f"refused: {refusal}")
            for term in (
                {"paths": ["x"]},
                {"state": "captured"},
                {"bid": 1},
                {"section": 1, "box": 3},
                {"game": "pokemon"},
                {"since": "2000-01-01"},
                {"keys": ["3/1"]},
                {"run": "a-run"},
            ):
                try:
                    pipeline_routes._resolve_send({"confirm": True, **term})
                    checks.ok(True, f"_resolve_send still accepts the selection term {sorted(term)}")
                except pipeline_routes.PipelineRefusal as refusal:
                    checks.ok(False, f"_resolve_send still accepts {sorted(term)}", f"refused: {refusal}")

            # `indices` and `scopes` keep `parse`'s own named refusal, never the generic stray-key one.
            for gone in ("indices", "scopes"):
                try:
                    selection_mod.parse({gone: [1]})
                    named = None
                except selection_mod.SelectionError as err:
                    named = str(err)
                checks.ok(named is not None, f"parse refuses {gone} by name")
                for name, call in (("_resolve_send", pipeline_routes._resolve_send), *routes):
                    try:
                        call({"confirm": True, gone: [1]})
                        checks.ok(False, f"{name} refuses {gone}", "it answered")
                    except pipeline_routes.PipelineRefusal as refusal:
                        checks.equal(
                            (refusal.status, refusal.code, str(refusal)),
                            (HTTPStatus.BAD_REQUEST, "selection_invalid", named),
                            f"{name} gives {gone} the message parse gives",
                        )
                    except Exception as failure:  # noqa: BLE001
                        checks.ok(False, f"{name} refuses {gone}", f"it tried to run: {failure!r}")

            # `_ROUTE_KEYS` is exactly the keys the handlers read, read from their source.
            def drift(route_keys):
                read = set()
                for fn in (
                    pipeline_routes._resolve_send,
                    pipeline_routes._max_edge,
                    pipeline_routes._identify_flags,
                    pipeline_routes.do_pipeline_preflight,
                    pipeline_routes.do_pipeline_waiting,
                    pipeline_routes.do_pipeline_identify,
                    pipeline_routes.do_pipeline_crop_preview,
                ):
                    read |= set(re.findall(r'payload\.get\(\s*"(\w+)"', inspect.getsource(fn)))
                return sorted(read - set(route_keys)), sorted(set(route_keys) - read)

            checks.equal(
                drift(pipeline_routes._ROUTE_KEYS),
                ([], []),
                "_ROUTE_KEYS holds every key a handler reads and no key none reads",
            )
            checks.equal(
                drift(pipeline_routes._ROUTE_KEYS - {"offset"}),
                (["offset"], []),
                "and the reconcile goes red when _ROUTE_KEYS lacks a key a handler reads",
            )
            checks.equal(
                drift(pipeline_routes._ROUTE_KEYS | {"ghost"}),
                ([], ["ghost"]),
                "and goes red when _ROUTE_KEYS holds a key no handler reads",
            )
        finally:
            subprocess.Popen = saved["popen"]
            cmd_identify.batch.run_batch = saved["run_batch"]
            socket.create_connection = saved["create_connection"]
            socket.socket.connect = saved["connect"]
            urllib.request.urlopen = saved["urlopen"]


def check_identify_empty_flag_refuses(checks: Checks) -> None:
    """`./banchi identify` with an empty value for any selection flag exits 2, not "absent".

    `--box 3 --since ""` read `since` as not given, so the press covered all of box 3 where the
    operator typed a bound that failed to expand (`--since "$SITTING"` with the variable unset).
    Owner ruling: a paid run never covers cards the owner did not name. Every selection flag in
    `cmd_identify._selection_from` is tried with an empty value beside a narrowing anchor, with
    the hash, the paid read and the network closed. `--section 0` is the same falsy-read.
    """
    import contextlib
    import io
    import socket
    import urllib.request

    from cli import __main__ as cli_entry
    from cli import cmd_identify
    from identify import batch as identify_batch

    from harness.tests.t7.common import capture_payload, isolated_home
    from harness.tests.t7.common import quiet as quiet_out

    checks.note("")
    checks.note("IDENTIFY, EMPTY FLAG VALUE: exits 2 for every selection flag, never read as absent")

    hashed: list = []
    paid: list = []
    network: list = []

    def no_network(*args, **kwargs):
        network.append(args[:1])
        raise OSError("network blocked for this check")

    def fake_run_batch(requests, log=None, on_submit=None):
        paid.append(len(requests))
        return identify_batch.BatchRun(outcomes={})

    real_sha = cmd_identify.images.sha256_of

    def counted_sha(*args, **kwargs):
        hashed.append(args[:1])
        return real_sha(*args, **kwargs)

    real = {
        "run_batch": cmd_identify.batch.run_batch,
        "create_connection": socket.create_connection,
        "connect": socket.socket.connect,
        "urlopen": urllib.request.urlopen,
    }
    box, state = ["--box", "3"], ["--state", "captured"]
    cases = (
        (["--since", ""], box),
        (["--state", ""], box),
        (["--box", ""], state),
        (["--bid", ""], state),
        (["--game", ""], box),
        (["--keys", ""], box),
        (["--keys", ","], box),
        (["--run", ""], box),
        (["--section", "0"], box),
        ([""], state),
    )
    with isolated_home():
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))
        cmd_identify.images.sha256_of = counted_sha
        cmd_identify.batch.run_batch = fake_run_batch
        socket.create_connection = no_network
        socket.socket.connect = no_network
        urllib.request.urlopen = no_network
        try:
            for empty, anchor in cases:
                hashed.clear()
                argv = ["identify", *anchor, *empty, "--engine", "haiku"]
                label = " ".join(repr(a) if a in ("", ",") else a for a in empty)
                try:
                    with quiet_out(), contextlib.redirect_stderr(io.StringIO()):
                        code = cli_entry.main(argv)
                except SystemExit as stop:
                    code = stop.code
                except Exception as failure:  # noqa: BLE001 — a crash is a finding, not a pass
                    code = f"raised {failure!r}"
                checks.equal(code, 2, f"`identify {' '.join(anchor)} {label}` exits 2")
                checks.equal(len(hashed), 0, f"and hashes NO photograph for {label}")
                checks.equal(paid, [], f"and makes NO paid read for {label}")
                checks.equal(network, [], f"and makes NO network call for {label}")
        finally:
            cmd_identify.images.sha256_of = real_sha
            cmd_identify.batch.run_batch = real["run_batch"]
            socket.create_connection = real["create_connection"]
            socket.socket.connect = real["connect"]
            urllib.request.urlopen = real["urlopen"]


def check_empty_state_refusal_blames_no_missing_folder(checks: Checks) -> None:
    """A `state` selection that chooses no card does not blame a capture folder when photographs exist elsewhere.

    INCIDENT SHAPE: `resolve` answers a `state` selection from the store and reads only the chosen cards' photographs, so
    `scanned` counts photographs READ and is 0 whenever no card is chosen, however many the store holds. `refuse_empty`
    read that 0 as "the folder holds none" and, with `captures/cards` absent (every store captured since the content-addressed
    layout), told the operator "No photos found. The capture folder ... does not exist." That is a false claim about a
    store whose photographs are in `photos/`. The fixture: one card, identified, its photograph in `photos/` and no
    `captures/cards` directory, then `--state captured`. Read through both doors a person uses, the command and the
    preflight route.

    It also holds what the refusal says, which the screen draws verbatim: with no card in the state it says so, and does
    not say that cards of that state name no photograph; with such a card whose photograph is gone, it says no photo was
    found. The photo preview's empty refusal says the same.

    A section, a run and a path are terms too. Where every photograph is there, each door says no card they name is still
    to be read; a missing photograph is claimed only for a card that every term names.
    """
    from cli import __main__ as cli_entry
    from harness.tests.t7.common import quiet as quiet_out
    from pipeline import selection as selection_mod
    from store import photos

    checks.note("")
    checks.note("EMPTY STATE SELECTION — the refusal blames no capture folder while photographs sit under photos/")

    with isolated_home():
        home = files.home()
        capture_server.do_capture(capture_payload(3))
        with Store().write() as snapshot:
            card = snapshot.inventory.cards.get(master.position_key(3, 1))
            card.state = master.IDENTIFIED
            cid = card.cid
        folder = home.joinpath(*selection_mod.CAPTURES)
        checks.ok(photos.path(cid).is_file() and not folder.exists(), "10. the fixture: the photograph is under photos/ and captures/cards does not exist")
        read, _ = selection_mod.resolve(selection_mod.Selection(state="identified"), home, read_inventory=lambda: Store().read().inventory)
        checks.equal([c.key for c in read], ["3/1"], "10. the fixture: that photograph is readable, so no folder is missing from where a photograph is")

        def blames_folder(text: str) -> bool:
            lowered = text.lower()
            return "no photos" in lowered or "does not exist" in lowered or str(folder) in text

        with quiet_out() as said:
            code = cli_entry.main(["identify", "--state", "captured", "--engine", "haiku", "--dry-run"])
        text = said.getvalue()
        checks.ok(code == 1 and "Nothing to identify" in text, "10. `identify --state captured` over no captured card refuses as empty", f"exit {code}, said: {text.strip()!r}")
        checks.ok(not blames_folder(text), "10. and does not say no photos were found or that the capture folder does not exist", f"said: {text.strip()!r}")

        try:
            pipeline_routes.do_pipeline_preflight({"state": "captured"})
            route_code, route_text = None, "did not refuse"
        except pipeline_routes.PipelineRefusal as refused:
            route_code, route_text = refused.code, str(refused)
        checks.equal(route_code, "selection_is_empty", "10. the preflight route refuses the same selection as empty")
        checks.ok(not blames_folder(route_text), "10. and its sentence does not say no photos were found or that the capture folder does not exist", f"said: {route_text!r}")

        def refusal(route, payload: dict) -> str:
            try:
                route(payload)
            except pipeline_routes.PipelineRefusal as refused:
                return str(refused)
            return "did not refuse"

        checks.ok("Nothing to identify: no card is still to be read." in text, "10. the command says no card is still to be read", f"said: {text.strip()!r}")
        checks.equal(route_text, "Nothing to identify: no card is still to be read.", "10. the preflight route says no card is still to be read")
        checks.equal(
            refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured", "box": 9}),
            "Nothing to identify: no card in box 9 is still to be read.",
            "10. with a box it says no card in that box is still to be read",
        )
        checks.equal(
            refusal(pipeline_routes.do_pipeline_crop_preview, {"state": "captured"}),
            "Nothing to preview: no card is still to be read.",
            "10. the photo preview says no card is still to be read",
        )

        with Store().write() as snapshot:
            snapshot.inventory.cards.get(master.position_key(3, 1)).state = master.CAPTURED
        photos.path(cid).unlink()
        checks.equal(
            refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured"}),
            "Nothing to identify: no photo was found for a card that is still to be read.",
            "10. with a card still to be read and its photograph gone it says no photo was found",
        )

    # A section, a run and a path are terms too: a missing photograph is claimed only for a card that every term names.
    with isolated_home():
        home = files.home()
        for _ in range(3):
            capture_server.do_capture(capture_payload(3))
        with Store().write() as snapshot:
            snapshot.inventory.set_sections(3, [1, 3])
            read_card = snapshot.inventory.cards.get(master.position_key(3, 3))
            read_card.state = master.IDENTIFIED
            drawer = snapshot.inventory.box_title(3)
            read_cid = read_card.cid
            cids = [snapshot.inventory.cards.get(master.position_key(3, i)).cid for i in (1, 2, 3)]
        run = runs.create("t7-all-read")
        run.set(label="t7-all-read")
        run.write_identifications({"cards": {"3/3": {"photo": str(photos.path(read_cid))}}})
        elsewhere = home / "elsewhere"
        elsewhere.mkdir()
        checks.ok(all(photos.path(cid).is_file() for cid in cids), "10. the fixture: all three photographs are on disk")
        read, _ = selection_mod.resolve(
            selection_mod.Selection(run=run.name), home, read_inventory=lambda: Store().read().inventory,
            run_keys=lambda _name: run.answered_keys(), run_photos=lambda _name: run.photograph_digests(),
        )
        checks.equal([c.key for c in read], ["3/3"], "10. the fixture: the run names the one card that is read")

        for label, payload, flags, said_of in (
            ("a section", {"box": 3, "section": 2}, ["--box", "3", "--section", "2"], f"in {drawer}, section 2"),
            ("a run", {"run": run.name}, ["--run", run.name], f"in the cards of run {run.name}"),
            ("a path", {"paths": [str(elsewhere)]}, [str(elsewhere)], f"under {elsewhere}"),
        ):
            wanted = f"no card {said_of} is still to be read."
            payload = {"state": "captured", **payload}
            checks.equal(
                refusal(pipeline_routes.do_pipeline_preflight, payload),
                f"Nothing to identify: {wanted}",
                f"10. with {label} the check says no card there is still to be read",
            )
            checks.equal(
                refusal(pipeline_routes.do_pipeline_crop_preview, payload),
                f"Nothing to preview: {wanted}",
                f"10. with {label} the photo preview says the same",
            )
            checks.equal(
                refusal(pipeline_routes.do_pipeline_identify, {**payload, "engine": "haiku", "confirm": True}),
                f"Nothing to identify: {wanted}",
                f"10. with {label} the paid press says the same",
            )
            with quiet_out() as said:
                cli_entry.main(["identify", *flags, "--state", "captured", "--engine", "haiku", "--dry-run"])
            text = said.getvalue()
            checks.ok(f"Nothing to identify: {wanted}" in text, f"10. with {label} the command says the same", f"said: {text.strip()!r}")

        for cid in cids[:2]:
            photos.path(cid).unlink()
        checks.equal(
            refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured", "box": 3, "section": 1}),
            f"Nothing to identify: no photo was found for a card in {drawer}, section 1 that is still to be read.",
            "10. a section whose cards to read lost their photographs says no photo was found",
        )
        checks.equal(
            refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured", "box": 3, "section": 2}),
            f"Nothing to identify: no card in {drawer}, section 2 is still to be read.",
            "10. and the section beside it still claims no missing photograph",
        )

    # A lost photograph is under a named path only where one of its card's two addresses is.
    with isolated_home():
        home = files.home()
        capture_server.do_capture(capture_payload(5))
        with Store().write() as snapshot:
            lost = snapshot.inventory.cards.get(master.position_key(5, 1)).cid
        photos.path(lost).unlink()
        elsewhere, other_box, own_box = home / "elsewhere", home.joinpath(*selection_mod.CAPTURES, "box3"), home.joinpath(*selection_mod.CAPTURES, "box5")
        for folder in (elsewhere, other_box, own_box):
            folder.mkdir(parents=True)

        for folder, label in ((elsewhere, "an empty folder"), (other_box, "another box's capture folder")):
            checks.equal(
                refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured", "paths": [str(folder)]}),
                f"Nothing to identify: no card under {folder} is still to be read.",
                f"10. a card whose lost photograph was never filed under {label} is not reported as under it",
            )
        for folder, label in ((home / "photos", "the photo store"), (own_box, "its own box's capture folder")):
            checks.equal(
                refusal(pipeline_routes.do_pipeline_preflight, {"state": "captured", "paths": [str(folder)]}),
                f"Nothing to identify: no photo was found for a card under {folder} that is still to be read.",
                f"10. a lost photograph is still reported under {label}",
            )


# ----------------------------------------- a paid run ends joined (identify-engine-pick.md, section 7)


def _paid_caps(directory: Path, cards) -> None:
    """One photograph and one sidecar per `(box, position)`, named as a capture directory is named."""
    directory.mkdir()
    for box, position in cards:
        # A color per position, from a hash: a card is named by its photograph (D172), so two
        # presses must never share bytes, and a color taken from the box number clamps past 255.
        # `card_photo`, not a flat frame: a flat dark frame is an empty slot and `identify` never sends it.
        color = tuple(hashlib.sha256(f"{box}/{position}".encode()).digest()[:3])
        card_photo(color).save(directory / f"{box}-{position:03d}.jpg", "JPEG")
        (directory / f"{box}-{position:03d}.json").write_text(
            json.dumps({"box": box, "position": position, "game": "pokemon", "set_hint": "SV09"}), "utf-8"
        )


def _paid_transport(answers: dict):
    """A fake batch transport, answering by store key: a payload, or None for a card it fails."""
    from cli import cmd_identify

    keys = {cmd_identify._custom_id(key): key for key in answers}

    def run_batch(requests, log=None, on_submit=None):
        outcomes = {}
        for item in requests:
            payload = answers[keys[item.custom_id]]
            if payload is None:
                outcomes[item.custom_id] = batch.Outcome(
                    item.custom_id, "errored", error="the transport refused this card"
                )
            else:
                outcomes[item.custom_id] = batch.Outcome(
                    item.custom_id, batch.SUCCEEDED,
                    identification=prompt.parse(dict(payload), item.strategy),
                )
        return batch.BatchRun(outcomes=outcomes)

    return run_batch


def _paid_press(run_dir: Path, caps: Path, engine: str = "haiku"):
    """`banchi identify <caps> --run-dir <run>`, the argv a press's child is started with. Returns (code, lines)."""
    from cli import __main__ as cli_entry
    from cli import cmd_identify

    lines: list = []
    argv = ["identify", str(caps), "--engine", engine, "--run-dir", str(run_dir)]
    with quiet():
        code = cmd_identify.run(cli_entry.build_parser().parse_args(argv), lines.append)
    return code, lines


def _as_child(run_dir: Path) -> None:
    """The marker the server writes when it starts a press: it names the process that runs the press."""
    (run_dir / pipeline_routes.PID_FILE).write_text(f"{os.getpid()}\n")


@contextmanager
def _stand_in_portal(*, cookie: bool = True, body: Optional[bytes] = None):
    """TCGplayer's Filtered Export, stood in for on 127.0.0.1 for the length of the `with`.

    It answers the two calls `server/tcg_export.py` makes: the filter vocabulary, with one set
    (SV09) so the run's hint resolves, and the export, which is the committed SV09 fixture. The URL
    override points here and the cookie is fake, so nothing leaves the machine. CI and BANCHI_HARNESS
    are cleared for the `with`, because `_join_now` skips the join under either, and the join is what
    these cases watch. Yields the request counts, `{"filters": n, "export": n}`.
    """
    filters = {
        "Sets": [{"Text": "All Set Names", "Value": "0"}, {"Text": "SV09: Journey Together", "Value": "4242"}],
        "Rarities": [{"Text": "All Rarities", "Value": "0"}],
        "Conditions": [{"Text": "All Conditions", "Value": "0"}],
        "Printings": [{"Text": "All Printings", "Value": "0"}],
    }
    body = FIXTURE_EXPORT.read_bytes() if body is None else body
    hits = {"filters": 0, "export": 0}

    class Portal(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def _send(self, content_type: str, payload: bytes) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def _export(self) -> None:
            hits["export"] += 1
            self._send("text/csv", body)

        def do_GET(self):  # noqa: N802
            if "getjsonfilters" in self.path:
                hits["filters"] += 1
                self._send("application/json", json.dumps(filters).encode())
            else:
                self._export()

        def do_POST(self):  # noqa: N802
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self._export()

    portal = http.server.HTTPServer(("127.0.0.1", 0), Portal)
    threading.Thread(target=portal.serve_forever, daemon=True).start()
    names = ("BANCHI_TCG_EXPORT_URL", "TCGPLAYER_STORE_COOKIE", "CI", "BANCHI_HARNESS")
    saved = {name: os.environ.get(name) for name in names}
    try:
        os.environ["BANCHI_TCG_EXPORT_URL"] = (
            f"http://127.0.0.1:{portal.server_address[1]}/admin/pricing/downloadexportcsv"
        )
        os.environ.pop("CI", None)
        os.environ.pop("BANCHI_HARNESS", None)
        if cookie:
            os.environ["TCGPLAYER_STORE_COOKIE"] = "TCGAuthTicket_Production=t7-not-a-real-session"
        else:
            os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
        yield hits
    finally:
        portal.shutdown()
        portal.server_close()
        for name, value in saved.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


DUNSPARCE_PAYLOAD = {"name": "Dunsparce", "number": "120", "printed_total": "159", "finish": "normal", "confidence": "high"}


def check_paid_run_ends_joined(checks: Checks) -> None:
    """A paid press ends joined: the manifest says so, and the run's phase is past `join`.

    The press is started the way the server starts one: `--run-dir` names the run and the marker
    names the process running it.
    """
    from cli import cmd_identify

    checks.note("")
    checks.note("PAID RUN ENDS JOINED — stand-in portal, fake batch transport")
    answers = {
        "5/1": DUNSPARCE_PAYLOAD,
        "5/2": {**DUNSPARCE_PAYLOAD, "finish": "reverse_holo"},
        "5/3": {"name": "Articuno", "number": "161", "printed_total": "159", "finish": "holo", "confidence": "high"},
    }
    with isolated_home() as home, _stand_in_portal():
        caps = Path(home) / "paid-caps"
        _paid_caps(caps, [(5, 1), (5, 2), (5, 3)])
        run = runs.create("t7-paid-joined")
        _as_child(run.directory)
        with mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
            code, lines = _paid_press(run.directory, caps)
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
        text = "\n".join(lines)
        checks.ok(code == 0, "the paid press exits 0", text)
        checks.ok(manifest.get("joined") is True, "the run's manifest is joined", text)
        checks.equal(
            pipeline_routes._phase(manifest, False), "emit",
            "and its phase is past `join`: the next step is emit",
        )
        checks.ok(any(line.startswith("joined ") for line in lines), "the summary says the run is joined", text)


def check_paid_run_no_export_holds_at_join(checks: Checks) -> None:
    """With no export to be had, the run stays at `join` and the summary says why, card by card."""
    from cli import cmd_identify

    checks.note("")
    checks.note("PAID RUN, NO EXPORT — the run waits at join, and the summary says so and why")
    answers = {"5/1": DUNSPARCE_PAYLOAD, "5/2": None}  # the failed card puts a "held until join" line in the summary
    with isolated_home() as home, _stand_in_portal(cookie=False):
        caps = Path(home) / "no-export-caps"
        _paid_caps(caps, [(5, 1), (5, 2)])
        run = runs.create("t7-paid-no-export")
        _as_child(run.directory)
        with mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
            code, lines = _paid_press(run.directory, caps)
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
        text = "\n".join(lines)
        checks.ok(code == 0, "the paid press still exits 0 when the join does not run", text)
        checks.ok(manifest.get("joined") is not True, "the run is not joined", text)
        checks.ok(pipeline_routes._phase(manifest, False) == "join", "and its phase stays at `join`", text)
        not_joined = [line for line in lines if line.startswith("not joined")]
        checks.ok(len(not_joined) == 1 and "not signed in" in not_joined[0],
                  "the summary says it is not joined, and gives the reason: TCGplayer is not signed in", text)
        checks.ok(not any("test run" in line for line in lines),
                  "and the reason is the real one, not the test run's sentence", text)
        checks.ok(any(line.strip() == "in the store now: held until join" for line in lines),
                  "the failed card's line says it is held until join", text)


def check_paid_run_readback_matches_queues(checks: Checks) -> None:
    """The summary's read-back counts are the queues', card for card.

    Held for review is a `readers_disagree` or `second_look_unsure` entry. The main queue is every
    other open entry. Settled is a card with no open entry in either queue.
    """
    from cli import cmd_identify
    from harness.tests.t7.engine_pick import _accepted, _unaccepted
    from identify import match

    checks.note("")
    checks.note("PAID RUN READ-BACK — the summary's counts against the queues, card for card")
    accepted = {"6/1"}
    agreed = {"6/5"}  # the free reader's pick is Dunsparce, and so is the paid answer: it settles
    answers = {
        "6/2": DUNSPARCE_PAYLOAD,  # disagrees with the free reader's pick (Raichu): readers_disagree
        "6/3": {"name": "Raichu", "number": "026", "printed_total": "102", "finish": "normal", "confidence": "high"},
        "6/4": None,  # the paid read fails: a failed card
        "6/5": DUNSPARCE_PAYLOAD,
    }

    def pick_dunsparce(key):
        return match.Result(
            key, False, code=match.UNREAD_MARGIN, detail="the free reader is not sure", margin=0.031, floor=0.91,
            candidates=[{"product_id": "8608459", "set": "SV09: Journey Together", "number": "120", "name": "Dunsparce", "cosine": 0.91}],
        )

    def fake_read(requests, index, model=None, aspect=0.716, log=lambda _m: None, promo_games=None):
        out = []
        for item in requests:
            if item.key in accepted:
                out.append(_accepted(item.key))
            elif item.key in agreed:
                out.append(pick_dunsparce(item.key))
            else:
                out.append(_unaccepted(item.key))
        return out

    free_reader = {
        "read": fake_read,
        "status": lambda *_a, **_k: {"ready": True},
        "preflight": lambda requests, *_a, **_k: {
            "cards": len(requests), "can_read": len(requests), "unread": {}, "state": {"ready": True},
        },
    }
    with isolated_home() as home, _stand_in_portal(), mock.patch.multiple(match, **free_reader), \
            mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
        caps = Path(home) / "readback-caps"
        _paid_caps(caps, [(6, 1), (6, 2), (6, 3), (6, 4), (6, 5)])
        run = runs.create("t7-paid-readback")
        _as_child(run.directory)
        code, lines = _paid_press(run.directory, caps, engine="marqo-b")
        text = "\n".join(lines)
        snapshot = Store().read()

        def bucket(key: str) -> str:
            entry = snapshot.review.entries.get(key)
            if entry is not None and not entry.cleared_by_human:
                held = entry.reason in (routing.READERS_DISAGREE, routing.SECOND_LOOK_UNSURE)
                return "held" if held else "main"
            if snapshot.parked.entries.get(key) is not None:
                return "parked"
            return "settled"

        def expected(keys) -> str:
            counts = {name: sum(bucket(key) == name for key in keys) for name in ("held", "main", "parked", "settled")}
            parts = [f"{counts['held']} held for review", f"{counts['main']} in the main queue"]
            if counts["parked"]:
                parts.append(f"{counts['parked']} parked")
            parts.append(f"{counts['settled']} settled")
            return ", ".join(parts)

        looked, failed = ["6/2", "6/3", "6/4", "6/5"], ["6/4"]
        buckets = {bucket(key) for key in looked}
        checks.ok({"held", "main", "settled"} <= buckets,
                  "fixture: the second-look cards reach held for review, the main queue and settled", text)
        read_back = [line.split("in the store now: ", 1)[1] for line in lines if "in the store now: " in line]
        checks.ok(len(read_back) == 2, "the summary reads the queues back for the second look and the failed cards", text)
        if len(read_back) == 2:
            checks.equal(read_back[0], expected(looked), "the second-look counts are the queues' counts")
            checks.equal(read_back[1], expected(failed), "the failed-card counts are the queues' counts")
        checks.ok(code == 0, "the paid press exits 0", text)


def check_paid_run_clears_pid_marker(checks: Checks) -> None:
    """`running.pid` is removed when the run ends, however it ends: a return, a raised error or SIGTERM.

    A marker that names another pid is not this run's, and is left alone.
    """
    from cli import cmd_identify

    checks.note("")
    checks.note("PID MARKER — removed on return, on a raised error and on SIGTERM; another pid's is left alone")
    answers = {"7/1": DUNSPARCE_PAYLOAD}

    def started(name: str):
        run = runs.create(name)
        marker = run.directory / pipeline_routes.PID_FILE
        marker.write_text(f"{os.getpid()}\n")
        return run.directory, marker

    # The run skips its own join under BANCHI_HARNESS: nothing here is about the join, and it never reaches TCGplayer.
    with isolated_home() as home, mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}), \
            mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
        caps = Path(home) / "marker-caps"
        _paid_caps(caps, [(7, 1)])

        run_dir, marker = started("t7-marker-return")
        code, _ = _paid_press(run_dir, caps)
        checks.equal(code, 0, "fixture: a press that returns exits 0")
        checks.ok(not marker.exists(), "a normal return removes the run's own marker")

        run_dir, marker = started("t7-marker-raise")
        with mock.patch.object(cmd_identify, "Store", side_effect=RuntimeError("t7: raised inside the run")):
            checks.raises(RuntimeError, lambda: _paid_press(run_dir, caps), "a raised error reaches the caller")
        checks.ok(not marker.exists(), "and a raised error removes the run's own marker")

        run_dir, marker = started("t7-marker-term")
        harness_handler = signal.signal(signal.SIGTERM, lambda _signo, _frame: None)
        ended = "no outcome"

        def term_then_go_on(*_args, **_kwargs):
            os.kill(os.getpid(), signal.SIGTERM)
            raise RuntimeError("t7: the run went on after SIGTERM")

        try:
            with mock.patch.object(cmd_identify, "Store", side_effect=term_then_go_on):
                try:
                    _paid_press(run_dir, caps)
                    ended = "returned"
                except SystemExit as caught:
                    ended = f"exit {caught.code}"
                except RuntimeError as caught:
                    ended = str(caught)
        finally:
            signal.signal(signal.SIGTERM, harness_handler)
        checks.equal(ended, "exit 143", "SIGTERM ends the run as a normal exit, 143")
        checks.ok(not marker.exists(), "and the marker is removed")

        run = runs.create("t7-marker-other")
        other = os.getppid()
        marker = run.directory / pipeline_routes.PID_FILE
        marker.write_text(f"{other}\n")
        _paid_press(run.directory, caps)
        checks.ok(marker.exists() and marker.read_text().strip() == str(other),
                  "a marker naming another pid is left alone")


def _press_waiting(home: Path, name: str, cards, answers: dict):
    """A paid press whose run is left waiting at `join`: the test-run gate keeps the join from running."""
    from cli import cmd_identify

    caps = Path(home) / f"{name}-caps"
    _paid_caps(caps, cards)
    run = runs.create(name)
    _as_child(run.directory)
    with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}), \
            mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
        _paid_press(run.directory, caps)
    return run


def _run_press_with_log(run, caps: Path, answers: dict):
    """A press run with stderr kept, for the lines a worker thread logs. Returns (code, lines, stderr)."""
    from cli import __main__ as cli_entry
    from cli import cmd_identify

    lines: list = []
    argv = ["identify", str(caps), "--engine", "haiku", "--run-dir", str(run.directory)]
    with quiet() as log, mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport(answers)):
        code = cmd_identify.run(cli_entry.build_parser().parse_args(argv), lines.append)
    return code, lines, log.getvalue()


def check_positionless_failed_card_counts_main_queue(checks: Checks) -> None:
    """A failed card with no position is filed under its file key, and the read-back counts it: one in the main queue."""
    from identify import images as identify_images

    checks.note("")
    checks.note("POSITIONLESS FAILED CARD — the read-back counts it, filed by its file key")
    with isolated_home() as home, _stand_in_portal():
        caps = Path(home) / "loose-caps"
        _paid_caps(caps, [(5, 1)])
        identify_images.Image.new("RGB", (64, 89), (210, 90, 40)).save(caps / "loose-001.jpg", "JPEG")
        (caps / "loose-001.json").write_text(json.dumps({"game": "pokemon", "set_hint": "SV09"}), "utf-8")
        run = runs.create("t7-positionless")
        _as_child(run.directory)
        answers = {"5/1": DUNSPARCE_PAYLOAD, "file:loose-001.jpg": None}
        code, lines, _ = _run_press_with_log(run, caps, answers)
        text = "\n".join(lines)
        read_back = [line.split("in the store now: ", 1)[1] for line in lines if "in the store now: " in line]
        checks.ok(any(line.startswith("joined ") for line in lines), "the run is joined", text)
        checks.ok(
            read_back == ["0 held for review, 1 in the main queue, 0 settled"],
            "the failed positionless card reads one in the main queue after the join",
            text,
        )


def check_run_dir_outside_store_is_not_joined(checks: Checks) -> None:
    """`--run-dir` names a run folder outside the store's runs folder: that run is not joined, and the summary says why.

    A run of the same name in the store is not joined in its place.
    """
    from cli import cmd_identify

    checks.note("")
    checks.note("RUN DIRECTORY OUTSIDE THE STORE — not joined, and the summary says why")
    with isolated_home() as home, _stand_in_portal():
        store_run = runs.create("t7-same-name")
        outside = runs.create("t7-same-name", root=Path(home) / "elsewhere")
        checks.equal(outside.directory.name, store_run.directory.name, "fixture: both runs carry one name")
        caps = Path(home) / "outside-caps"
        _paid_caps(caps, [(5, 1)])
        _as_child(outside.directory)
        with mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({"5/1": DUNSPARCE_PAYLOAD})):
            code, lines = _paid_press(outside.directory, caps)
        text = "\n".join(lines)
        outside_manifest = json.loads((outside.directory / runs.MANIFEST).read_text("utf-8"))
        store_manifest = json.loads((store_run.directory / runs.MANIFEST).read_text("utf-8"))
        checks.ok(
            any(line.startswith("not joined      this run directory is not in the store's runs folder") for line in lines),
            "the summary says the run is not joined, and why",
            text,
        )
        checks.ok(outside_manifest.get("joined") is not True, "the run outside the store is not joined", text)
        checks.ok(store_manifest.get("joined") is not True, "and the same-named run in the store is not joined in its place", text)


def check_join_lock_held_answers_running(checks: Checks) -> None:
    """With `match.lock` held by another join of this run, `do_run_match` answers `running`, and the press says so."""
    import fcntl

    checks.note("")
    checks.note("JOIN LOCK HELD — the run answers `running`, and the press says another join is in progress")
    with isolated_home() as home, _stand_in_portal():
        caps = Path(home) / "lock-caps"
        _paid_caps(caps, [(5, 1)])
        run = runs.create("t7-lock")
        _as_child(run.directory)
        with open(run.directory / "match.lock", "a+") as handle:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            code, lines, _ = _run_press_with_log(run, caps, {"5/1": DUNSPARCE_PAYLOAD})
            answer = pipeline_routes.do_run_match(run.directory.name, {})
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
        text = "\n".join(lines)
        checks.ok(
            answer.get("ran") is False and answer.get("reason") == "running",
            "do_run_match answers `running` while the lock is held",
            repr({k: v for k, v in answer.items() if k != "summary"}),
        )
        checks.ok(
            "not joined      another join of this run is already in progress" in lines,
            "and the press says another join of this run is already in progress",
            text,
        )
        checks.ok(manifest.get("joined") is not True, "and the locked press joins nothing", text)


def check_match_cut_off_by_a_restart_is_tried_again(checks: Checks) -> None:
    """A join killed by a signal (a restart stops the server's process group) leaves no standing problem, and so does
    a join that ran and recorded nothing. The match answers why, and a price refresh counts neither as joined."""
    from cli import cmd_join

    checks.note("")
    checks.note("MATCH CUT OFF — a killed join is asked again by itself; a refusing join still stands")
    not_waiting = {"ran": False, "reason": "not_waiting", "summary": {}}
    for box, name, exit_code in ((5, "t7-killed", -15), (6, "t7-refused", 1), (7, "t7-unrecorded", 0)):
        with isolated_home() as home, _stand_in_portal():
            caps = Path(home) / f"{name}-caps"
            _paid_caps(caps, [(box, 1)])
            run = runs.create(name)
            _as_child(run.directory)
            with mock.patch.object(pipeline_routes, "do_run_match", return_value=not_waiting):
                _run_press_with_log(run, caps, {f"{box}/1": DUNSPARCE_PAYLOAD})
            step = {"ok": exit_code == 0, "exit_code": exit_code, "console": ""}
            if exit_code == 0:  # the join ran, and cards added while it ran kept it from being recorded
                step["sentence"] = cmd_join.NOT_RECORDED_LINE
            with mock.patch.object(pipeline_routes, "do_pipeline_export", return_value={"file": "live.csv"}), \
                    mock.patch.object(pipeline_routes, "do_pipeline_step", return_value=step) as joined:
                first = pipeline_routes.do_run_match(run.directory.name, {})
                second = pipeline_routes.do_run_match(run.directory.name, {})
            standing = (pipeline_routes._read_match(run.directory) or {}).get("problem")
            checks.equal(first.get("ran"), True, f"exit {exit_code}: the fixture's run is waiting to match")
            if exit_code < 0:
                checks.ok(not standing, "a join a restart killed leaves no problem on the run", repr(standing))
                checks.equal(
                    (second.get("ran"), joined.call_count), (True, 2),
                    "and the next automatic match joins it again")
                with mock.patch.object(pipeline_routes, "do_pipeline_export", return_value={"file": "live.csv"}), \
                        mock.patch.object(pipeline_routes, "do_pipeline_step", return_value=step):
                    refreshed = pipeline_routes.do_prices_refresh(history=None)
                checks.equal(
                    ((refreshed.get("steps") or {}).get("join") or {}).get("message"),
                    "A match was stopped before it finished. Banchi tries it again.",
                    "the refresh says a stopped match is tried again")
            elif exit_code == 0:
                checks.equal(
                    (first.get("ok"), first.get("reason"), (first.get("problem") or {}).get("message")),
                    (False, "not_recorded", cmd_join.NOT_RECORDED_LINE),
                    "a join that recorded nothing is not answered as a match, and says why")
                checks.ok(not standing, "it leaves no problem on the run", repr(standing))
                checks.equal((second.get("ran"), joined.call_count), (True, 2), "and the next automatic match joins it again")
                with mock.patch.object(pipeline_routes, "do_pipeline_export", return_value={"file": "live.csv"}), \
                        mock.patch.object(pipeline_routes, "do_pipeline_step", return_value=step):
                    refreshed = pipeline_routes.do_prices_refresh(history=None)
                said = (refreshed.get("steps") or {}).get("join") or {}
                checks.equal(
                    (said.get("joined"), said.get("message")), (0, cmd_join.NOT_RECORDED_LINE),
                    "the refresh does not count an unrecorded join as joined")
            else:
                checks.equal(
                    (second.get("reason"), joined.call_count), ("problem_stands", 1),
                    "control: a join that refused still stands until the owner retries")


def check_join_refusals_say_their_reason(checks: Checks) -> None:
    """Each refusal the join can give has its own sentence. An unexpected error is logged, not only said."""
    import subprocess

    checks.note("")
    checks.note("JOIN REFUSALS — each refusal prints its own sentence; an unexpected error is logged")
    with isolated_home() as home, _stand_in_portal():

        def press(box: int, name: str):
            """One press over its own box and run, so each refusal is the only thing that differs."""
            caps = Path(home) / f"{name}-caps"
            _paid_caps(caps, [(box, 1)])
            run = runs.create(name)
            _as_child(run.directory)
            return run, _run_press_with_log(run, caps, {f"{box}/1": DUNSPARCE_PAYLOAD})

        not_waiting = {"ran": False, "reason": "not_waiting", "summary": {}}
        with mock.patch.object(pipeline_routes, "do_run_match", return_value=not_waiting):
            _, (code, lines, _) = press(11, "t7-not-waiting")
        checks.ok(
            "not joined      the run is not waiting for a join: it is already joined or still being read" in lines,
            "a run not waiting for a join says so in its own sentence",
            "\n".join(lines),
        )

        standing = runs.create("t7-problem-stands")
        (standing.directory / "match.json").write_text(json.dumps({
            "at": "2026-10-22T00:00:00+00:00",
            "problem": {"code": "tcg_export_empty", "message": "TCGplayer sent no rows for this game", "step": "fetch"},
        }), "utf-8")
        _as_child(standing.directory)
        _caps = Path(home) / "problem-caps"
        _paid_caps(_caps, [(12, 1)])
        code, lines, _ = _run_press_with_log(standing, _caps, {"12/1": DUNSPARCE_PAYLOAD})
        checks.ok(
            any(line.startswith("not joined      an earlier join problem stands: TCGplayer sent no rows") for line in lines),
            "a standing problem says so, with its message",
            "\n".join(lines),
        )

        signed_out = {"code": "tcg_session_expired", "message": "The sign-in ran out."}
        refusal = pipeline_routes.PipelineRefusal(HTTPStatus.BAD_GATEWAY, signed_out["code"], signed_out["message"])
        for box, what, answer in (
            (16, "a join that stops on the sign-in", {"return_value": {"ran": True, "problem": signed_out}}),
            (17, "a join refused for the sign-in", {"side_effect": refusal}),
            (18, "a standing sign-in problem", {"return_value": {"ran": False, "reason": "problem_stands", "summary": {"match_problem": signed_out}}}),
        ):
            with mock.patch.object(pipeline_routes, "do_run_match", **answer):
                _, (code, lines, _) = press(box, f"t7-signed-out-{box}")
            checks.ok(
                any(line.startswith("not joined") and "./banchi session" in line for line in lines),
                f"{what} prints the command that takes a new sign-in",
                "\n".join(lines),
            )

        with mock.patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("banchi", 1)):
            _, (code, lines, _) = press(14, "t7-timeout")
        checks.ok(
            any(line.startswith("not joined      the join was refused (step_timed_out): ") for line in lines),
            "a step that times out prints its code",
            "\n".join(lines),
        )

        with mock.patch.object(pipeline_routes, "do_run_match", side_effect=RuntimeError("t7 boom")):
            _, (code, lines, err) = press(15, "t7-unexpected")
        checks.ok(
            "identify auto-join: RuntimeError: t7 boom" in err,
            "an unexpected error is logged to the server log, by its type and message",
            err,
        )
        checks.ok(
            any(line.startswith("not joined      the join could not start because ") for line in lines),
            "and the press says the join could not start",
            "\n".join(lines),
        )


def check_identify_export_starts_at_the_join(checks: Checks) -> None:
    """An identify run starts no export download before its join: the one download is made by the join, on the thread that runs the join, and on no thread the run starts.

    Exactly one export request reaches the portal.
    """
    checks.note("")
    checks.note("EXPORT FROM THE JOIN — no download before the join, none on a thread the run starts, one at most")
    real_match = pipeline_routes.do_run_match
    real_export = pipeline_routes.do_pipeline_export
    real_start = threading.Thread.start
    events: list = []
    started: list = []

    def recording_start(self):
        started.append(self.name)
        return real_start(self)

    def recording_match(name, payload):
        events.append(("join", threading.current_thread().name))
        return real_match(name, payload)

    def recording_export(name, payload):
        events.append(("export", threading.current_thread().name))
        return real_export(name, payload)

    with isolated_home() as home, _stand_in_portal() as hits:
        caps = Path(home) / "export-from-join-caps"
        _paid_caps(caps, [(5, 1)])
        run = runs.create("t7-export-from-join")
        _as_child(run.directory)
        with mock.patch.object(threading.Thread, "start", recording_start), \
                mock.patch.object(pipeline_routes, "do_run_match", recording_match), \
                mock.patch.object(pipeline_routes, "do_pipeline_export", recording_export):
            _, lines, _ = _run_press_with_log(run, caps, {"5/1": DUNSPARCE_PAYLOAD})
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
    kinds = [kind for kind, _ in events]
    join_thread = events[0][1] if events else None
    export_thread = events[1][1] if len(events) > 1 else None
    checks.ok(kinds == ["join", "export"], "the join starts first, and the export is fetched from inside it", repr(events))
    checks.ok(
        export_thread is not None and export_thread == join_thread and export_thread not in started,
        "the export is fetched on the join's own thread, and no thread the run starts fetches it",
        f"events {events!r}, threads started {started!r}",
    )
    checks.ok(hits["export"] == 1, "exactly one export request reaches the portal", repr(hits))
    checks.ok(manifest.get("joined") is True, "and the run is joined", "\n".join(lines))


def check_lock_failure_is_not_running(checks: Checks) -> None:
    """A lock failure that is not contention is not answered `running`: a `flock` that fails with EIO is an error, not "another join"."""
    import errno

    checks.note("")
    checks.note("LOCK FAILURE, NOT CONTENTION — not answered `running`")
    with isolated_home(), _stand_in_portal():
        run = runs.create("t8-lock-failure")
        with mock.patch("fcntl.flock", side_effect=OSError(errno.EIO, "t8 lock failed")) as flock, quiet():
            try:
                answer = pipeline_routes.do_run_match(run.directory.name, {})
                outcome = answer.get("reason") or "answered without a reason"
            except Exception as caught:  # noqa: BLE001 - the answer is what this check reads
                outcome = type(caught).__name__
    checks.ok(flock.called, "the run reaches its lock, so the failure is the lock's own", repr(flock.call_count))
    checks.ok(outcome != "running", "a lock failure that is not contention is not answered `running`", outcome)


# ------------------------------------------------ the token cap: thinking off, the cap's own stop
#
# The real `run_batch`, the real requests and the real collection run. Only the transport is a
# stub: it answers each request from the request it was sent, so a case says what the model did
# at each cap. Nothing is paid for. The wire words are literals (`max_tokens`, 512, 2048,
# `thinking`), never the product's constants, because the contract is what the request carries
# and what the run prints.

CAP_STOP = "max_tokens"
THINKING_TEXT = "The title is clear. The number is at the bottom left."
PIKACHU_ANSWER = json.dumps(
    {"name": "Pikachu", "number": "025", "printed_total": "102", "finish": "normal", "confidence": "high"}
)


def _message(*, text=None, thinking=None, stop="end_turn", output=40):
    content = []
    if thinking is not None:
        content.append(SimpleNamespace(type="thinking", thinking=thinking))
    if text is not None:
        content.append(SimpleNamespace(type="text", text=text))
    usage = SimpleNamespace(input_tokens=1200, output_tokens=output)
    return SimpleNamespace(content=content, stop_reason=stop, usage=usage)


def _succeeded(message):
    return SimpleNamespace(type="succeeded", message=message)


def _errored():
    return SimpleNamespace(type="errored", error=SimpleNamespace(type="api_error"))


def _long_card(params):
    """A card that needs more than 512 tokens: it stops at the cap, and answers at 2048."""
    if params["max_tokens"] < 2048:
        return _succeeded(_message(thinking=THINKING_TEXT, stop=CAP_STOP, output=params["max_tokens"]))
    return _succeeded(_message(thinking=THINKING_TEXT, text=PIKACHU_ANSWER, output=900))


class _StubBatches:
    """The batch calls `identify/batch.py` makes. `answer(custom_id, params, round)` picks each result."""

    def __init__(self, answer):
        self.answer = answer
        self.sent: list = []  # one list of request dicts per batch the run created
        self.results_by_id: dict = {}
        # Both keyed by the batch's round, and each used once. `create_raises` is a create whose reply
        # is an error. `during` runs while that batch is out, before its results come back, and may raise.
        self.create_raises: dict = {}
        self.during: dict = {}

    def create(self, requests):
        self.sent.append(list(requests))
        round_no = len(self.sent)
        if round_no in self.create_raises:
            raise self.create_raises.pop(round_no)
        batch_id = f"msgbatch_stub_{round_no}"
        self.results_by_id[batch_id] = [
            SimpleNamespace(custom_id=r["custom_id"], result=self.answer(r["custom_id"], r["params"], round_no))
            for r in requests
        ]
        return SimpleNamespace(id=batch_id)

    def retrieve(self, batch_id):
        hook = self.during.pop(int(batch_id.rsplit("_", 1)[1]), None)
        if hook is not None:
            hook()
        return SimpleNamespace(id=batch_id, processing_status="ended", request_counts=None)

    def results(self, batch_id):
        return iter(self.results_by_id[batch_id])


class _StubClient:
    def __init__(self, answer):
        self.messages = SimpleNamespace(batches=_StubBatches(answer))

    def with_options(self, **_kwargs):
        return self

    def rounds(self) -> list:
        """Each batch the run sent, as `{custom_id: max_tokens}`."""
        return [{r["custom_id"]: r["params"]["max_tokens"] for r in sent} for sent in self.messages.batches.sent]


def _images_per_card(client) -> list:
    """Each batch's requests as `{custom_id: image blocks}`. A crop retry adds one block a region."""
    return [
        {
            r["custom_id"]: sum(1 for block in r["params"]["messages"][0]["content"] if block.get("type") == "image")
            for r in sent
        }
        for sent in client.messages.batches.sent
    ]


def _identify_stubbed(
    home, answer, indexes, *, crops=None, budget=None, client=None, box=None, extra=(), said=None, bare=False
):
    """One `banchi identify` over cards 1..n in a fresh capture folder. -> (exit code or the
    exception text, the stub client). `budget` is `--retry-budget`; None keeps the default.

    `box` presses over the cards the store already holds in that box (`_capture_cards`), and `indexes`
    is then unused. `client` carries one stub across two presses, `extra` adds flags, and `said`
    collects the lines the run printed. `bare` names no cards at all, as a collect of a run does."""
    from unittest import mock

    from cli import __main__ as cli_entry
    from cli import cmd_identify

    if bare:
        where = []
    elif box is None:
        caps = Path(home) / "captures" / "cards" / "box3"
        caps.mkdir(parents=True, exist_ok=True)  # `indexes=()` presses again over the same folder
        for index in indexes:
            # `card_photo`, not a flat frame: a flat dark frame is an empty slot and `identify` never sends it.
            card_photo((120 + index, 40, 40)).save(caps / f"{index:04d}.jpg", "JPEG")
            (caps / f"{index:04d}.json").write_text(
                json.dumps({"box": 3, "index": index, "position": index, "game": "pokemon"}), "utf-8"
            )
        where = [str(caps)]
    else:
        where = ["--box", str(box)]
    client = client or _StubClient(answer)
    crop_stub = crops if crops is not None else cmd_identify._crop_attachments
    argv = ["identify", *where, "--engine", "haiku", *(["--retry-budget", str(budget)] if budget else []), *extra]
    with mock.patch.object(batch, "_client", lambda *_a, **_k: client), mock.patch.object(
        cmd_identify, "_crop_attachments", crop_stub
    ), quiet():
        try:
            outcome = cmd_identify.run(
                cli_entry.build_parser().parse_args(argv),
                said.append if said is not None else lambda *_a: None,
            )
        except Exception as exc:  # a crash fails its own check; it must not take T7 down
            outcome = f"raised {type(exc).__name__}: {exc}"
    return outcome, client


def _stub_run(answer):
    """One `run_batch` over one card, through the stub client. -> (the run, the stub client)."""
    client = _StubClient(answer)
    request = batch.ImageRequest(custom_id="card-1", media_type="image/jpeg", data_b64="AAAA")
    return batch.run_batch([request], client=client, poll_seconds=0), client


def check_identify_request_thinks_off_under_cap(checks: Checks) -> None:
    """The identification request says `thinking: disabled` and keeps the 512 cap.

    Haiku 5.5 thinks by default and thinking spends the cap, so the request must turn it off.
    """
    request = batch.ImageRequest(custom_id="card-1", media_type="image/jpeg", data_b64="AAAA")
    params = batch.build_request(request)["params"]
    checks.equal(
        params.get("thinking"), {"type": "disabled"},
        "the request says `thinking: disabled`, so every output token is the answer",
    )
    checks.equal(params.get("max_tokens"), 512, "and the first request's cap is 512")


def check_identify_thinking_only_stop_is_named_and_counted(checks: Checks) -> None:
    """A card that spent its whole cap on thinking is named `max_tokens`, not `malformed`.

    The message has a thinking block and no text block, and its stop reason is `max_tokens`.
    The tokens it spent still count on the run.
    """
    run, _client = _stub_run(
        lambda _cid, _params, _round: _succeeded(_message(thinking=THINKING_TEXT, stop=CAP_STOP, output=512))
    )
    outcome = run.outcomes.get("card-1")
    checks.equal(
        getattr(outcome, "status", None), CAP_STOP,
        "the outcome is named `max_tokens`, so the retry gives it room instead of a crop",
    )
    checks.equal(run.usage.output_tokens, 512, "and the 512 tokens it spent are counted on the run")


def check_identify_thinking_then_text_still_parses(checks: Checks) -> None:
    """A thinking block ahead of the answer does not stop the answer from parsing.

    The cap was not reached, so this is a success and nothing is retried.
    """
    run, client = _stub_run(
        lambda _cid, _params, _round: _succeeded(_message(thinking=THINKING_TEXT, text=PIKACHU_ANSWER, output=300))
    )
    outcome = run.outcomes.get("card-1")
    checks.equal(getattr(outcome, "status", None), batch.SUCCEEDED, "a thinking block then a text block under the cap is a success")
    checks.equal(
        getattr(getattr(outcome, "identification", None), "name", None), "Pikachu",
        "and the text block's JSON is the answer that parses",
    )
    checks.equal(len(client.messages.batches.sent), 1, "with no retry round")


def check_identify_retry_carries_the_larger_cap(checks: Checks) -> None:
    """A card that stopped on its cap is re-sent at 2048. The first request carried 512."""
    from cli import cmd_identify

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, lambda _cid, params, _round: _long_card(params), [1])
    cid = cmd_identify._custom_id("3/1")
    rounds = client.rounds()
    checks.equal(outcome, 0, "`banchi identify` exits 0 once the retry answers")
    checks.equal(rounds[:1], [{cid: 512}], "the first request carries the 512 cap")
    checks.equal(rounds[1:2], [{cid: 2048}], "the retry carries 2048, never the same 512 request again")


def check_identify_mixed_retry_round_caps_only_the_long_card(checks: Checks) -> None:
    """One retry round holds a card that stopped on its cap and a card that errored.

    Each keeps its own cap: 2048 for the card that ran out, 512 for the card that did not.
    """
    from cli import cmd_identify

    long_cid = cmd_identify._custom_id("3/1")
    flaky_cid = cmd_identify._custom_id("3/2")
    flaky_attempts: list = []

    def answer(cid, params, _round):
        if cid != flaky_cid:
            return _long_card(params)
        flaky_attempts.append(cid)
        if len(flaky_attempts) == 1:
            return _errored()
        return _succeeded(_message(text=PIKACHU_ANSWER, output=60))

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, answer, [1, 2])
    rounds = client.rounds()
    checks.equal(outcome, 0, "`banchi identify` exits 0 once the mixed retry answers")
    checks.equal(
        rounds[1:2], [{long_cid: 2048, flaky_cid: 512}],
        "the mixed retry round caps only the card that ran out: 2048 for it, 512 for the errored one",
    )


def check_identify_second_cap_stop_queues_identification_failed(checks: Checks) -> None:
    """A card that stops on its cap twice is not re-sent a third time: the budget is one.

    It queues as `identification_failed`, with its photograph and the reason of its last attempt.
    """
    from cli import cmd_identify

    def always_stops(_cid, params, _round):
        return _succeeded(_message(thinking=THINKING_TEXT, stop=CAP_STOP, output=params["max_tokens"]))

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, always_stops, [1])
        run = runs.latest()
        try:
            resolved = resolve.load(run, {"pokemon": FIXTURE_EXPORT})
            main, _parked = resolve.entries_for(resolved)
            failed = [entry for entry in main if entry.reason == routing.IDENTIFICATION_FAILED]
        except Exception as exc:  # a crash fails the checks below by name
            failed = f"raised {type(exc).__name__}: {exc}"
    cid = cmd_identify._custom_id("3/1")
    checks.equal(client.rounds(), [{cid: 512}, {cid: 2048}], "one retry at 2048, then no third request: the budget is one")
    checks.equal(outcome, 0, "`banchi identify` exits 0 with the card queued, not dropped")
    checks.equal(
        len(failed) if isinstance(failed, list) else failed, 1,
        "the card is queued as `identification_failed`, once",
    )
    if isinstance(failed, list) and failed:
        queued = failed[0]
        checks.ok(
            str(queued.photo or "").endswith("0001.jpg"),
            "the queued card carries its photograph",
            f"photo: {queued.photo!r}",
        )
        checks.equal(queued.read.get("status"), CAP_STOP, "its read names the cap stop")
        checks.ok(
            "2048" in str(queued.read.get("error")),
            "its reason is the last attempt's: the answer ran out at 2048 tokens",
            f"error: {queued.read.get('error')!r}",
        )


def check_identify_cap_stops_count_in_the_run_usage(checks: Checks) -> None:
    """The run's manifest counts the output tokens of both cap stops: 512, then 2048."""

    def always_stops(_cid, params, _round):
        return _succeeded(_message(thinking=THINKING_TEXT, stop=CAP_STOP, output=params["max_tokens"]))

    with isolated_home() as home:
        _identify_stubbed(home, always_stops, [1])
        manifest = runs.latest().manifest
    checks.equal(
        (manifest.get("usage") or {}).get("output_tokens"), 512 + 2048,
        "the manifest's output total includes both stops",
    )


def check_identify_max_tokens_card_not_sent_on_crop_path(checks: Checks) -> None:
    """A card that stopped on its cap is not sent with crops, even when a card in its retry round needs them.

    The cure for a cap stop is room. A crop is the cure for a bad read, and it is the wrong one here.
    """
    from cli import cmd_identify

    long_cid = cmd_identify._custom_id("3/1")
    bad_cid = cmd_identify._custom_id("3/2")

    def answer(cid, params, _round):
        if cid == bad_cid:
            return _succeeded(_message(text="I cannot read this card.", output=30))
        return _long_card(params)

    def crop_stub(_item, _say):
        return [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]

    with isolated_home() as home:
        _outcome, client = _identify_stubbed(home, answer, [1, 2], crops=crop_stub)
    images = _images_per_card(client)
    checks.equal(
        images[:1], [{long_cid: 1, bad_cid: 1}],
        "the first request sends each card's photograph alone",
    )
    checks.equal(
        images[1:2], [{long_cid: 1, bad_cid: 2}],
        "the retry round crops the bad read and not the card that stopped on its cap",
    )


def _second_cap_stop_is_final(checks: Checks, budget: int) -> None:
    """A card that stops on its cap at 512 and again at 2048 gets no third request, at any budget."""
    from cli import cmd_identify

    def always_stops(_cid, params, _round):
        return _succeeded(_message(thinking=THINKING_TEXT, stop=CAP_STOP, output=params["max_tokens"]))

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, always_stops, [1], budget=budget)
        run = runs.latest()
        try:
            resolved = resolve.load(run, {"pokemon": FIXTURE_EXPORT})
            main, _parked = resolve.entries_for(resolved)
            failed = [entry for entry in main if entry.reason == routing.IDENTIFICATION_FAILED]
        except Exception as exc:  # a crash fails the checks below by name
            failed = f"raised {type(exc).__name__}: {exc}"
    cid = cmd_identify._custom_id("3/1")
    checks.equal(
        client.rounds(), [{cid: 512}, {cid: 2048}],
        f"at budget {budget}: 512, then 2048, and no third request",
    )
    checks.equal(outcome, 0, f"at budget {budget}: `banchi identify` exits 0 with the card queued, not dropped")
    checks.equal(
        len(failed) if isinstance(failed, list) else failed, 1,
        f"at budget {budget}: the card is queued as `identification_failed`, once",
    )


def check_identify_second_cap_stop_is_final_at_budget_two(checks: Checks) -> None:
    """Budget 2 leaves a retry unspent after the second cap stop. It is not spent: the 2048 request ran out already."""
    _second_cap_stop_is_final(checks, 2)


def check_identify_second_cap_stop_is_final_at_budget_three(checks: Checks) -> None:
    """Budget 3 leaves two retries unspent after the second cap stop. Neither is spent."""
    _second_cap_stop_is_final(checks, 3)


def check_identify_errored_retry_of_a_cap_stop_keeps_the_larger_cap(checks: Checks) -> None:
    """A card stops on its cap, its 2048 retry errors, and the next send is 2048 again.

    The cap follows the card's history. Its last status is `errored`, which says nothing about room.
    """
    from cli import cmd_identify

    def answer(_cid, params, round_no):
        return _errored() if round_no == 2 else _long_card(params)

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, answer, [1], budget=2)
    cid = cmd_identify._custom_id("3/1")
    checks.equal(outcome, 0, "`banchi identify` exits 0 once the third request answers")
    checks.equal(
        client.rounds(), [{cid: 512}, {cid: 2048}, {cid: 2048}],
        "512, then the 2048 retry that errors, then 2048 again and not 512",
    )


def check_identify_mixed_rounds_keep_each_cards_cap_after_both_error(checks: Checks) -> None:
    """A cap stop and an errored card share two retry rounds: 2048 for the first, 512 for the second.

    In round 3 both cards' last status is `errored` and their caps still differ, because only
    one of them has ever run out of room.
    """
    from cli import cmd_identify

    long_cid = cmd_identify._custom_id("3/1")
    flaky_cid = cmd_identify._custom_id("3/2")

    def answer(cid, params, round_no):
        if round_no == 2 or (round_no == 1 and cid == flaky_cid):
            return _errored()
        if cid == long_cid:
            return _long_card(params)
        return _succeeded(_message(text=PIKACHU_ANSWER, output=60))

    with isolated_home() as home:
        outcome, client = _identify_stubbed(home, answer, [1, 2], budget=2)
    rounds = client.rounds()
    checks.equal(outcome, 0, "`banchi identify` exits 0 once the third request answers")
    checks.equal(rounds[:1], [{long_cid: 512, flaky_cid: 512}], "the first request carries 512 for both cards")
    checks.equal(
        rounds[1:2], [{long_cid: 2048, flaky_cid: 512}],
        "round 2: 2048 for the card that ran out, 512 for the one that errored",
    )
    checks.equal(
        rounds[2:3], [{long_cid: 2048, flaky_cid: 512}],
        "round 3, both last answers errored: the card that ran out keeps 2048, the other keeps 512",
    )


# ------------------------------------------------ a run of empty slots, and the line that names the export rule


def _dark_caps(directory: Path, cards, *, game: str, hint=None) -> None:
    """One flat dark photograph (an empty slot) and one sidecar per `(box, position)`. Each photograph
    is a different shade, since a card is named by its photograph (D172); all stay under the empty cut."""
    from PIL import Image

    directory.mkdir(exist_ok=True)
    for box, position in cards:
        shade = 10 + 3 * position + box
        Image.new("RGB", (64, 89), (shade, shade, shade)).save(directory / f"{box}-{position:03d}.jpg", "JPEG")
        claim = {"box": box, "position": position, "game": game}
        if hint is not None:
            claim["set_hint"] = hint
        (directory / f"{box}-{position:03d}.json").write_text(json.dumps(claim), "utf-8")


@contextmanager
def _free_reader(best_by_key: dict):
    """The free reader, ready, answering a dark photograph `empty_slot` with the best match `best_by_key`
    gives its position, and any other photograph an unaccepted margin."""
    from harness.tests.t7.empty_slot import _FakeIndex, _reader
    from identify import match

    def preflight(requests, *_a, **_k):
        return {"cards": len(requests), "can_read": len(requests), "unread": {}, "state": {"ready": True}}

    with mock.patch.object(match, "status", lambda *_a, **_k: {"ready": True}), \
            mock.patch.object(match, "Index", _FakeIndex), \
            mock.patch.object(match, "preflight", preflight), \
            mock.patch.object(match, "read", _reader(best_by_key, [])):
        yield


def check_run_of_only_retired_empty_slots_joins_nothing(checks: Checks) -> None:
    """A run that holds only empty slots, every one retired, has no card to join. The press opens no
    connection to TCGplayer, records no join problem, says plainly that there is nothing to join, and marks
    the run finished: the manifest, the phase, the summary and the list of runs waiting at join all agree.

    The stand-in portal answers the Pokemon export to a Riftbound run, as TCGplayer's did in the
    incident: a press that fetches anyway meets `export_wrong_game`, which blames TCGplayer for a run
    that merely has nothing in it.
    """
    from cli import cmd_identify

    checks.note("")
    checks.note("ONLY EMPTY SLOTS — every card retired: no export fetched, no join problem, and nothing to join said plainly")
    keys = ["9/1", "9/2", "9/3"]
    with isolated_home() as home, _stand_in_portal() as hits:
        caps = Path(home) / "empty-only-caps"
        _dark_caps(caps, [(9, 1), (9, 2), (9, 3)], game="riftbound")
        run = runs.create("t7-only-empty-slots")
        _as_child(run.directory)
        with _free_reader({"9/1": 0.2, "9/2": 0.3, "9/3": 0.1}), \
                mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({})):
            code, lines = _paid_press(run.directory, caps, engine="marqo-b")
        text = "\n".join(lines[-4:])  # the end of the press: the join line and what it said
        checks.ok(code == 0, "the press exits 0", text)
        snapshot = Store().read()
        states = [snapshot.inventory.cards[key].state for key in keys]
        checks.ok(states == [master.RETIRED] * 3, "control: every card was retired as an empty slot", f"states: {states!r}")
        checks.ok(hits == {"filters": 0, "export": 0}, "the press opened no connection to TCGplayer", f"requests: {hits!r}")
        checks.ok(not any("Asked TCGplayer" in line or "export_wrong_game" in line for line in lines),
                  "and it does not blame TCGplayer's category for a run with nothing in it", text)
        checks.ok(any("nothing to join" in line.lower() for line in lines), "and it says there is nothing to join", text)
        checks.ok(not any("waits at join" in line for line in lines), "and it does not leave the run waiting at join")
        problem = (pipeline_routes._read_match(run.directory) or {}).get("problem")
        checks.equal(problem, None, "and no join problem is recorded on the run")
        # FINISHED, NOT WAITING: the press leaves the one stored fact `_phase` reads, and every reader follows it.
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
        checks.equal(manifest.get("nothing_to_join"), True, "and the run's manifest is marked nothing_to_join")
        checks.equal(pipeline_routes._phase(manifest, False), "done", "and its phase is done, so no step waits")
        summary = pipeline_routes._summary(run.directory)
        checks.equal((summary.get("phase"), summary.get("nothing_to_join")), ("done", True),
                     "and the summary the screen reads says done and nothing_to_join")
        checks.ok(run.directory.name not in pipeline_routes._waiting_runs(), "and the run is not listed as waiting at join")
        # THE SCREEN CALLS THIS FOR ANY RUN AT THE MATCH STEP. A press that merely skipped its own join would
        # leave the run at `join` with no problem recorded, and this call would then fetch.
        before = dict(hits)
        pipeline_routes.do_run_match(run.directory.name, {})
        checks.equal(hits, before, "and the screen's later match call opens none either")


def check_match_settles_an_unmarked_run_of_empty_slots(checks: Checks) -> None:
    """A run whose empty slots were retired with no marker on it (retired before the marker existed, or by
    a press that died first) waits at `join`. The screen's match call finishes it: it writes the marker,
    answers `nothing_to_join`, and fetches nothing. Without the marker the run would wait at join for good.

    The unmarked run is made by a real press and then the marker is taken off the manifest, so the cards,
    their retirement and the identifications are exactly what a press leaves. On a tree whose press
    writes no marker, taking it off is a no-op and this reads the run as it stands.
    """
    from cli import cmd_identify

    checks.note("")
    checks.note("UNMARKED EMPTY SLOTS — the match call marks the run finished, answers nothing_to_join, fetches nothing")
    with isolated_home() as home, _stand_in_portal() as hits:
        caps = Path(home) / "unmarked-caps"
        _dark_caps(caps, [(9, 1), (9, 2)], game="riftbound")
        run = runs.create("t7-unmarked-empty-slots")
        _as_child(run.directory)
        with _free_reader({"9/1": 0.2, "9/2": 0.3}), \
                mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({})):
            code, lines = _paid_press(run.directory, caps, engine="marqo-b")
        checks.ok(code == 0, "the press exits 0", "\n".join(lines[-4:]))
        states = [Store().read().inventory.cards[key].state for key in ("9/1", "9/2")]
        checks.ok(states == [master.RETIRED] * 2, "control: every card was retired as an empty slot", f"states: {states!r}")

        path = run.directory / runs.MANIFEST
        manifest = json.loads(path.read_text("utf-8"))
        manifest.pop("nothing_to_join", None)
        files.write_json(path, manifest)
        checks.equal(pipeline_routes._phase(manifest, False), "join", "control: unmarked, the run waits at join")
        checks.ok(run.directory.name in pipeline_routes._waiting_runs(),
                  "control: and it is listed as waiting, so the omission asserted below is the marker's doing")

        before = dict(hits)
        answer = answers(checks, lambda: pipeline_routes.do_run_match(run.directory.name, {}), "the match call answers")
        checks.equal((answer or {}).get("reason"), "nothing_to_join", "the match call answers nothing_to_join")
        checks.equal(hits, before, "and it opens no connection to TCGplayer")
        marked = json.loads(path.read_text("utf-8"))
        checks.equal(marked.get("nothing_to_join"), True, "and it leaves the run marked nothing_to_join")
        checks.equal(pipeline_routes._phase(marked, False), "done", "so the run is done")
        checks.ok(run.directory.name not in pipeline_routes._waiting_runs(), "and no longer listed as waiting at join")


def check_retired_empty_slot_beside_a_real_card_still_joins(checks: Checks) -> None:
    """The control for the case above: with a real card in the run there is something to join, so the
    run is joined, and an empty slot the press kept is filed in review for the reason the press says."""
    from cli import cmd_identify

    checks.note("")
    checks.note("EMPTY SLOTS BESIDE A CARD — the run still fetches and joins; a kept empty slot is filed as card_not_detected")
    with isolated_home() as home, _stand_in_portal() as hits:
        caps = Path(home) / "mixed-caps"
        _paid_caps(caps, [(8, 1)])
        _dark_caps(caps, [(8, 2), (8, 3)], game="pokemon", hint="SV09")
        run = runs.create("t7-empty-beside-card")
        _as_child(run.directory)
        with _free_reader({"8/2": 0.2, "8/3": 0.8}), \
                mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({"8/1": DUNSPARCE_PAYLOAD})):
            code, lines = _paid_press(run.directory, caps, engine="marqo-b")
        text = "\n".join(lines[-4:])  # the end of the press: the join line and what it said
        manifest = json.loads((run.directory / runs.MANIFEST).read_text("utf-8"))
        snapshot = Store().read()
        checks.ok(code == 0, "the press exits 0", text)
        checks.ok(snapshot.inventory.cards["8/2"].state == master.RETIRED, "the dark card with a weak match is retired", text)
        checks.ok(hits["export"] >= 1, "the run fetched its export", text)
        checks.ok(manifest.get("joined") is True, "and is joined", text)
        checks.ok(manifest.get("nothing_to_join") is not True, "and the run is not marked nothing_to_join: one card was on hand")
        checks.equal(pipeline_routes._summary(run.directory).get("nothing_to_join"), False,
                     "and its summary says nothing_to_join is false")
        kept = snapshot.review.entries.get("8/3")
        checks.ok(kept is not None and kept.reason == "card_not_detected" and not kept.cleared_by_human,
                  "and the dark card with a strong match, which the press kept, waits in review as card_not_detected", text)


def check_join_line_names_the_same_day_rule(checks: Checks) -> None:
    """The line before the join says when a fetched export is reused: the same US Central day (D166).
    It no longer says "15 minutes"; 900 s is only the double-press guard on a refresh."""
    from cli import cmd_identify

    checks.note("")
    checks.note("JOIN LINE — it names the same-day rule for a reused export, not fifteen minutes")
    with isolated_home(), mock.patch.dict(os.environ):
        os.environ.pop("CI", None)
        os.environ.pop("BANCHI_HARNESS", None)  # `_join_now` opens no join under either
        run = runs.create("t7-join-line")
        lines: list = []
        with mock.patch.object(pipeline_routes, "do_run_match", return_value={"ok": True}) as joined:
            outcome = cmd_identify._join_now(run, lines.append)
    checks.equal(outcome, None, "control: the join ran and the run is joined")
    checks.ok(joined.called, "control: the join was asked for")
    joining = [line for line in lines if line.startswith("joining")]
    checks.ok(len(joining) == 1, "control: the press says one line before the join", f"lines: {lines!r}")
    said = joining[0] if joining else ""
    checks.ok("minute" not in said.lower() and "900" not in said, "the line does not name a fifteen-minute rule", said)
    checks.ok("day" in said.lower(), "the line names the day rule", said)


# ------------------------------------------------------- a paid answer lands on the card it was read from
#
# Cards are made by the real capture route, so each has its `cid` and `capture_id` before the send.
# The act under test runs while the batch is out, through the real route. The lines a run prints are
# pinned by the words they must carry or must never carry, never by a whole sentence.

PAID_NAMES = ("Pikachu", "Charizard", "Snorlax")


def _jpeg_b64(seed: int) -> str:
    buffer = io.BytesIO()
    card_photo(((60 + 40 * seed) % 250, (40 + 25 * seed) % 250, 90)).save(buffer, "JPEG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def _capture_cards(count: int, *, box: int = 3, **claims) -> None:
    claims.setdefault("game", "pokemon")
    for index in range(1, count + 1):
        capture_server.do_capture(capture_payload(box, image=_jpeg_b64(index + 10 * box), **claims))


def _new_photo() -> None:
    """One more card captured into box 3, with a photograph no other card has."""
    capture_server.do_capture(capture_payload(3, image=_jpeg_b64(99), game="pokemon"))


def _named(name: str, *, confidence: str = "high"):
    text = json.dumps(
        {"name": name, "number": "025", "printed_total": "102", "finish": "normal", "confidence": confidence}
    )
    return _succeeded(_message(text=text))


def _by_place(*, later: str = "Mew"):
    """Card `3/N` is read as `PAID_NAMES[N-1]` the first time it is sent. A place sent a second time
    answers `later`, so an old card's name on a new card is told apart from the new card's own answer."""
    from cli import cmd_identify

    names = {cmd_identify._custom_id(f"3/{i}"): name for i, name in enumerate(PAID_NAMES, 1)}
    seen: set = set()

    def answer(cid, _params, _round):
        first = cid not in seen
        seen.add(cid)
        return _named(names[cid] if first else later)

    return answer


def _held_card(key: str):
    return Store().read().inventory.cards.get(key)


def _name_at(key: str):
    card = _held_card(key)
    return None if card is None else card.name


def _claimed_keys() -> list:
    return sorted(key for claim in Store().read().submissions.live() for key in claim.keys)


def _release_claims() -> None:
    """The operator's release on Runs, after which a card a paid run held can be changed."""
    with Store().write() as snapshot:
        for claim in snapshot.submissions.live():
            snapshot.submissions.release(claim.receipt, submissions.BY_OPERATOR)


def _claim(*keys: str) -> None:
    """A live claim on `keys`, as another paid press writes it."""
    with Store().write() as snapshot:
        claim, conflicts = snapshot.submissions.claim_or_refuse(
            {key: snapshot.inventory.cards[key].cid for key in keys}, snapshot.cache
        )
    assert claim is not None and not conflicts, f"the fixture could not claim {keys}"


def _undo_capture(index: int):
    return capture_server.do_delete_card(3, index, cid_at(3, index))


def _drop_the_line():
    raise ConnectionError("the connection dropped while the batch was out")


def _press_box(client, **kwargs):
    outcome, _ = _identify_stubbed(None, None, [], box=3, client=client, **kwargs)
    return outcome


def _resume(client):
    """Resume the newest run over the same box, with the same outside service."""
    return _press_box(client, extra=("--run-dir", str(runs.latest().directory)))


def _said_text(said: list) -> str:
    return "\n".join(map(str, said))


def _lines_with(said: list, text: str) -> list:
    return [str(line) for line in said if text in str(line)]


def _saved_rows(key: str = "cards") -> dict:
    """The newest run's saved answers, by place. `no_card` is the answers whose card is gone."""
    return (files.read_json(runs.latest().path(runs.IDENTIFICATIONS)) or {}).get(key) or {}


def _one_errored_then(card: str, *, name: str = "Pikachu"):
    """`card` errors in the first round and reads in its retry. Every other card reads at once."""
    from cli import cmd_identify

    flaky = cmd_identify._custom_id(card)

    def answer(cid, _params, round_no):
        if cid != flaky:
            return _named(name)
        return _errored() if round_no == 1 else _named("Charizard")

    return answer


def _places_of(sent: list) -> list:
    """The places of the box 3 cards in one sent batch. The send order follows the photographs, not the places."""
    from cli import cmd_identify

    names = {cmd_identify._custom_id(f"3/{i}"): f"3/{i}" for i in range(1, len(PAID_NAMES) + 1)}
    return [names[request["custom_id"]] for request in sent]


def _hold_as(pid: int) -> None:
    """Every live claim now names process `pid` as its holder, as if that process had written it."""
    started = submissions.proc_start(pid)
    with Store().write() as snapshot:
        for claim in snapshot.submissions.live():
            claim.pid, claim.proc_start = pid, started
            snapshot.submissions.entries[claim.receipt] = claim


@contextmanager
def _other_process(run_dir: Path | None = None):
    """A process that runs until this block ends. With `run_dir`, its command line names that run the way a
    run's child does (`--run-dir`), so a `running.pid` that holds its pid reads as that run's."""
    named = [] if run_dir is None else ["--run-dir", str(run_dir)]
    child = subprocess.Popen(
        [sys.executable, "-c", "import sys; sys.stdin.read()", *named], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    )
    try:
        yield child
    finally:
        child.stdin.close()
        child.stdout.close()
        child.wait(timeout=60)


def _end_uncollected(child) -> str:
    """End `child` and leave it uncollected. -> the state `ps` then gives it."""
    child.stdin.close()
    child.stdout.read()
    deadline = time.monotonic() + 60  # a hang guard, far above the time a process takes to end
    while True:
        state = subprocess.run(
            ["ps", "-o", "state=", "-p", str(child.pid)], capture_output=True, text=True, check=False
        ).stdout.strip()
        if state.startswith("Z") or time.monotonic() > deadline:
            return state
        time.sleep(0.01)


def _after_the_scan(act):
    """Run `act` once, after the press chose its cards and before it hashes their photographs."""
    from pipeline import selection

    real = selection.resolve

    def resolve_then(*args, **kwargs):
        got = real(*args, **kwargs)
        act()
        return got

    return mock.patch.object(selection, "resolve", resolve_then)


def check_paid_answer_skips_an_undone_card(checks: Checks) -> None:
    """The newest card is undone while its batch is out. Its answer makes no card and the run finishes."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = lambda: _undo_capture(2)
        said: list = []
        outcome = _press_box(client, said=said)
        checks.equal(outcome, 0, "a paid run whose newest card was undone still exits 0")
        checks.equal(_name_at("3/1"), "Pikachu", "and the card that stayed gets its own answer (control)")
        checks.ok(_held_card("3/2") is None, "the undone card is not made again by its answer", repr(_held_card("3/2")))
        checks.ok(
            any("3/2" in str(line) for line in said),
            "and the report names the answer that found no card, by its place",
            "\n".join(map(str, said)),
        )


def check_paid_answer_never_lands_on_a_new_card_in_the_place(checks: Checks) -> None:
    """The newest card is undone and another card is captured into its place while the batch is out."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = lambda: (_undo_capture(2), _new_photo())
        outcome = _press_box(client)
        checks.equal(outcome, 0, "a paid run whose card was swapped exits 0")
        checks.equal(_name_at("3/1"), "Pikachu", "the card that stayed is named (control)")
        checks.equal(_name_at("3/2"), None, "the new card in the place does not take the old card's answer")


def check_paid_answer_after_a_removal_stays_off_the_neighbor(checks: Checks) -> None:
    """A middle card is removed after the operator released the claim. The card that slid into its
    place keeps its own identity, and the other answers are still saved."""
    with isolated_home():
        _capture_cards(3)
        slid = cid_at(3, 3)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = lambda: (
            _release_claims(),
            capture_server.do_remove_card(3, 2, {"cid": cid_at(3, 2)}),
        )
        outcome = _press_box(client)
        checks.equal(outcome, 0, "one removed card does not fail the whole paid run")
        checks.equal(_name_at("3/1"), "Pikachu", "the card below the removal gets its answer")
        moved = _held_card("3/2")
        checks.ok(
            moved is not None and moved.cid == slid and moved.name in (None, "Snorlax"),
            "the card that slid down never takes the removed card's name",
            repr(None if moved is None else moved.name),
        )
        checks.ok(_held_card("3/3") is None, "and no card is made at the emptied place", repr(_held_card("3/3")))


def check_paid_answer_skips_a_reshot_card(checks: Checks) -> None:
    """A card is re-shot after the operator released the claim. The old photograph's answer is not
    written on the card that now holds a new photograph."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = lambda: (
            _release_claims(),
            capture_server.do_reshoot(
                3, 1, {"image": _jpeg_b64(99), "capture_id": "t7-paid-reshot", "cid": cid_at(3, 1)}
            ),
        )
        outcome = _press_box(client)
        checks.equal(outcome, 0, "a paid run with a re-shot card exits 0")
        checks.equal(_name_at("3/2"), "Charizard", "the card that was not re-shot is named (control)")
        checks.equal(_name_at("3/1"), None, "the new photograph does not take the old photograph's answer")
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_one_errored_then("3/2"))
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client)
        checks.ok("3/1" in _saved_rows(), "the first press saved the card it then re-shoots (control)")
        capture_server.do_reshoot(
            3, 1, {"image": _jpeg_b64(99), "capture_id": "t7-paid-reshot", "cid": cid_at(3, 1)}
        )
        outcome = _resume(client)
        checks.equal(outcome, 0, "the resume after a re-shoot exits 0")
        checks.ok("3/2" in _saved_rows(), "it saves the retried card (control)")
        checks.ok(
            "3/1" not in _saved_rows(),
            "a resume does not put the old photograph's answer back for the re-shot card",
            repr(_saved_rows().get("3/1")),
        )


def check_paid_resume_never_lands_on_a_new_card_in_the_place(checks: Checks) -> None:
    """The run dies with its batch out, the newest card is swapped, and the run is resumed."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        _release_claims()
        _undo_capture(2)
        _new_photo()
        outcome = _resume(client)
        checks.equal(outcome, 0, "a resume over a swapped card exits 0")
        checks.equal(_name_at("3/1"), "Pikachu", "the card that stayed is named (control)")
        checks.ok(
            _name_at("3/2") != "Charizard",
            "a resume does not give the new card the old card's answer",
            repr(_name_at("3/2")),
        )


def check_capture_undo_drops_the_card_from_a_claim(checks: Checks) -> None:
    """Undo of the newest capture is allowed under a claim, and the claim lets that place go."""
    with isolated_home():
        _capture_cards(3)
        _claim("3/2", "3/3")
        answers(checks, lambda: _undo_capture(3), "undo of the newest card is allowed while a paid run holds it")
        checks.equal(_claimed_keys(), ["3/2"], "and the claim drops that card and keeps the others")
        _new_photo()
        with Store().write() as snapshot:
            claim, conflicts = snapshot.submissions.claim_or_refuse({"3/3": cid_at(3, 3)}, snapshot.cache)
        checks.ok(claim is not None and not conflicts, "so the next card in that place can be read", repr(conflicts))


def _refused_or_followed(checks: Checks, act, held: list, label: str) -> None:
    """An act on a card a paid run holds is refused and changes nothing, or it is allowed and the
    claim names exactly the places where the held cards now stand."""

    def cards():
        return {key: (card.cid, card.capture_id) for key, card in Store().read().inventory.cards.items()}

    before = cards()
    held_cids = [before[key][0] for key in held]
    try:
        _as_http(act)()
    except capture_server.BadRequest as caught:
        checks.equal(caught.code, "card_being_read", f"{label}: refused as a card being read")
        checks.ok("being read by a paid run" in str(caught), f"{label}: in the move's words", str(caught))
        checks.equal(cards(), before, f"{label}: and nothing changed")
        checks.equal(_claimed_keys(), sorted(held), f"{label}: and the claim still holds its cards")
        return
    stands = sorted(key for key, (cid, _shot) in cards().items() if cid in held_cids)
    checks.equal(_claimed_keys(), stands, f"{label}: refused, or the claim follows the cards it holds")


def check_paid_claim_guards_a_removal(checks: Checks) -> None:
    with isolated_home():
        _capture_cards(3)
        _claim("3/1")
        answers(
            checks,
            lambda: capture_server.do_remove_card(3, 2, {"cid": cid_at(3, 2)}),
            "removing a card above every held card is allowed: no held card moves (control)",
        )
    with isolated_home():
        _capture_cards(3)
        _claim("3/2")
        _refused_or_followed(
            checks,
            lambda: capture_server.do_remove_card(3, 1, {"cid": cid_at(3, 1)}),
            ["3/2"],
            "removing a card below a held card",
        )


def check_paid_claim_guards_a_reshoot(checks: Checks) -> None:
    def reshoot(index):
        return capture_server.do_reshoot(
            3, index, {"image": _jpeg_b64(99), "capture_id": "t7-claim-reshot", "cid": cid_at(3, index)}
        )

    with isolated_home():
        _capture_cards(2)
        _claim("3/1")
        answers(checks, lambda: reshoot(2), "a card no paid run holds is re-shot (control)")
    with isolated_home():
        _capture_cards(2)
        _claim("3/1")
        before = (_held_card("3/1").capture_id, photo_of(3, 1).read_bytes())
        # A card keeps its `cid` over a re-shoot, so a claim that only follows the card would still hold it.
        try:
            _as_http(lambda: reshoot(1))()
        except capture_server.BadRequest as caught:
            checks.equal(caught.code, "card_being_read", "re-shooting a held card: refused as a card being read")
            checks.ok("being read by a paid run" in str(caught), "in the move's words", str(caught))
            checks.ok(
                "after that reading lands" in str(caught) and "release" not in str(caught).lower(),
                "while the send's process lives, the words say to wait and name no release",
                str(caught),
            )
            checks.equal(
                (_held_card("3/1").capture_id, photo_of(3, 1).read_bytes()), before, "and the photograph stays"
            )
        else:
            checks.equal(_claimed_keys(), [], "re-shooting a held card: refused, or the claim lets the old photograph go")
    with isolated_home(), _other_process() as other:
        _capture_cards(2)
        _claim("3/1")
        _hold_as(other.pid)
        _end_uncollected(other)
        try:
            _as_http(lambda: reshoot(1))()
            words = "no refusal"
        except capture_server.BadRequest as caught:
            words = str(caught)
        checks.ok(
            "stopped before it finished" in words and "unlock" in words.lower() and "release" not in words.lower(),
            "once the send's process has ended, the words say the read stopped and to unlock the card first",
            words,
        )
        checks.ok("after that reading lands" not in words, "and they do not say to wait for a reading", words)


def check_paid_claim_guards_a_box_delete(checks: Checks) -> None:
    with isolated_home():
        _capture_cards(2)
        _capture_cards(1, box=4)
        _claim("3/1")
        answers(checks, lambda: capture_server.do_delete_box(4), "a box no paid run holds is deleted (control)")
        _refused_or_followed(checks, lambda: capture_server.do_delete_box(3), ["3/1"], "deleting a held box")


def check_paid_landing_keeps_corrections(checks: Checks) -> None:
    """A claim corrected or cleared while the batch is out is still there after the answers land."""

    def claims(index):
        card = _held_card(f"3/{index}")
        return (card.metadata_finish or None, card.set_hint, card.game)

    with isolated_home():
        _capture_cards(3, variant="normal", set_hint="SV09")
        corrected: list = []

        def correct():
            capture_server.do_put_card(3, 1, {"variant": "holo", "set_hint": "SV10", "cid": cid_at(3, 1)})
            capture_server.do_put_card(3, 2, {"variant": None, "set_hint": None, "cid": cid_at(3, 2)})
            capture_server.do_put_card(3, 3, {"game": "riftbound", "cid": cid_at(3, 3)})
            corrected.extend(claims(index) for index in (1, 2, 3))

        client = _StubClient(_by_place())
        client.messages.batches.during[1] = correct
        outcome = _press_box(client)
        checks.equal(outcome, 0, "the paid run exits 0")
        checks.equal(_name_at("3/1"), "Pikachu", "and its answers land (control)")
        checks.equal(len(corrected), 3, "all three corrections were made while the batch was out (control)")
        rows = _saved_rows()
        checks.equal(
            (rows.get("3/1", {}).get("set_hint"), rows.get("3/2", {}).get("set_hint", "no row")),
            ("SV10", None),
            "the join reads the run's record, which holds the set hint as corrected or cleared during the read",
        )
        for index, what in enumerate(
            ("a corrected finish and set hint", "a cleared finish and set hint", "a corrected game"), 1
        ):
            checks.equal(
                claims(index), corrected[index - 1] if len(corrected) == 3 else None, f"{what} stays after the landing"
            )


def check_paid_run_is_collected_only_once_saved(checks: Checks) -> None:
    """The save of the answers fails. The run is not collected, and a resume saves what was paid for."""
    from unittest import mock

    from store import cache as cache_store

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        with mock.patch.object(cache_store.Cache, "put", side_effect=OSError("the disk is full")):
            outcome = _press_box(client)
        checks.ok(outcome != 0, "a run whose save fails does not exit 0 (control)", repr(outcome))
        run_dir = runs.latest()
        checks.ok(not run_dir.collected, "and it is not marked collected", repr(run_dir.manifest.get("collected")))
        outcome = _resume(client)
        checks.equal(outcome, 0, "the resume exits 0")
        checks.equal(len(client.messages.batches.sent), 1, "and buys no second batch")
        checks.equal((_name_at("3/1"), _name_at("3/2")), ("Pikachu", "Charizard"), "and the paid answers are saved")


def check_paid_resume_sends_what_was_never_sent(checks: Checks) -> None:
    """The run dies after its first chunk. The resume collects it and sends the card that never went."""
    from unittest import mock

    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        checks.equal(len(client.messages.batches.sent), 1, "the run died with one chunk sent (control)")
        outcome = _resume(client)
        checks.equal(outcome, 0, "the resume exits 0")
        checks.equal(_name_at("3/1"), "Pikachu", "the sent card is collected (control)")
        checks.equal(_name_at("3/2"), "Charizard", "and the card that was never sent is read")
        checks.equal(len(client.messages.batches.sent), 2, "with one more batch, for that card alone")
    lost, refused = _create_errors()
    for label, failure in (("a refused create", refused), ("a lost reply", lost["a timeout"])):
        with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.during[1] = _drop_the_line
            _press_box(client)
            client.messages.batches.create_raises[2] = failure
            _resume(client)
            checks.equal(len(client.messages.batches.sent), 2, f"{label} on a resume: the second card was tried (control)")
            checks.equal(_name_at("3/1"), "Pikachu", f"{label} on a resume keeps and saves what was collected")
            checks.equal(_claimed_keys(), ["3/2"], f"{label} on a resume holds only the card with no answer")
            checks.ok(not runs.latest().collected, f"{label} on a resume leaves the run open")

    # A RESUME'S SEND THAT WAS TAKEN IS OUT, though an earlier resume counted its card as not sent.
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = refused
        _press_box(client)
        client.messages.batches.create_raises[3] = refused
        _resume(client)
        checks.equal(_open_counts_now(), (1, 0, 1), "a refused resume leaves one card read and one not sent (control)")
        client.messages.batches.during[4] = _stop_the_process
        with suppress(_Killed):
            _resume(client)
        checks.equal(len(client.messages.batches.sent), 4, "the next resume's send was taken (control)")
        checks.equal(
            _open_counts_now(), (1, 1, 0),
            "a process stopped in the wait of a resume's send counts that card as out, not as never sent",
        )


def check_paid_refused_resume_changes_nothing(checks: Checks) -> None:
    """A resume refused because another press holds one of its selection's cards keeps its own claim."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        _new_photo()
        _claim("3/3")
        checks.equal(_claimed_keys(), ["3/1", "3/2", "3/3"], "two claims are live (control)")
        outcome = _resume(client)
        checks.equal(outcome, 1, "the resume is refused (control)")
        checks.equal(_claimed_keys(), ["3/1", "3/2", "3/3"], "and the refused resume leaves its own claim live")
        checks.equal(len(client.messages.batches.sent), 1, "and buys nothing")
    with isolated_home(), _other_process() as other:
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        _hold_as(other.pid)
        outcome = _resume(client)
        checks.equal(outcome, 1, "a resume beside a live process that holds its run is refused")
        checks.equal(_claimed_keys(), ["3/1", "3/2"], "and that process keeps its claim")
        checks.equal(_name_at("3/1"), None, "and the resume collects nothing")


def check_paid_resume_is_not_held_by_an_ended_process(checks: Checks) -> None:
    """A holder that ended and that its parent did not collect still answers signal 0. It holds nothing."""
    with isolated_home(), _other_process() as other:
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        _hold_as(other.pid)
        state = _end_uncollected(other)
        checks.ok(state.startswith("Z"), "the holder has ended and is not collected (control)", repr(state))
        outcome = _resume(client)
        checks.equal(outcome, 0, "a resume is not refused by an ended process")
        checks.equal((_name_at("3/1"), _name_at("3/2")), ("Pikachu", "Charizard"), "and it saves the paid answers")


def check_paid_retry_that_did_not_arrive_keeps_the_run_open(checks: Checks) -> None:
    """The retry batch is submitted and its results do not arrive: a timed-out wait, or a lost line."""
    import anthropic

    from cli import cmd_identify

    flaky = cmd_identify._custom_id("3/2")
    asked = sdk_http().Request("GET", "https://api.invalid/v1/messages/batches/msgbatch_stub_2")
    failures = {
        "the wait timed out": batch.BatchError("msgbatch_stub_2 still in_progress after 3600s"),
        "the line dropped": anthropic.APIConnectionError(request=asked),
    }

    def answer(cid, _params, round_no):
        if cid != flaky:
            return _named("Pikachu")
        return _errored() if round_no == 1 else _named("Charizard")

    for label, failure in failures.items():

        def fail(exc=failure):
            raise exc

        with isolated_home():
            _capture_cards(2)
            client = _StubClient(answer)
            client.messages.batches.during[2] = fail
            _press_box(client)
            run_dir = runs.latest()
            checks.equal(len(client.messages.batches.sent), 2, f"{label}: the retry batch was sent (control)")
            checks.equal(_name_at("3/1"), "Pikachu", f"{label}: the first round's answer is saved")
            checks.ok(not run_dir.collected, f"{label}: the run stays open", repr(run_dir.manifest.get("collected")))
            checks.equal(_claimed_keys(), ["3/2"], f"{label}: and holds only the card being retried")
            client.messages.batches.during[2] = fail
            _resume(client)
            checks.equal(
                (len(client.messages.batches.sent), _claimed_keys(), runs.latest().collected),
                (2, ["3/2"], False),
                f"{label}: a resume that cannot collect the retry sends nothing again and stays open",
            )
            outcome = _resume(client)
            checks.equal(outcome, 0, f"{label}: the resume exits 0")
            checks.equal(len(client.messages.batches.sent), 2, f"{label}: and collects the retry, buying nothing")
            checks.equal(_name_at("3/2"), "Charizard", f"{label}: and the retried card is named")

    _open_read_with_a_failed_card(checks)

    # A PROCESS STOPPED WHILE THE RETRY IS OUT leaves a run that says what was read.
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(answer)
        client.messages.batches.during[2] = _stop_the_process
        with suppress(_Killed):
            _press_box(client)
        checks.equal(len(client.messages.batches.sent), 2, "stopped in the retry wait: the retry was sent (control)")
        checks.equal(
            (_open_counts_now(), runs.latest().manifest.get("read_open")), ((1, 1, 0), True),
            "stopped in the retry wait: the run records one card read and one out, and is open",
        )

    # THE FIRST ANSWER OF A WEAK CARD IS PAID FOR AND KNOWN while its second read is still out.
    weak = cmd_identify._custom_id("3/1")

    def weak_then_better(cid, _params, round_no):
        if round_no > 1:
            return _succeeded(_message(text=json.dumps(DUNSPARCE_PAYLOAD)))  # in the export: it matches
        return _named("Pikachu", confidence="low" if cid == weak else "high")  # in no SV09 export: queued

    def joined_as() -> tuple:
        counts = runs.latest().manifest.get("counts") or {}
        return counts.get("skus"), counts.get("queued_main")

    with isolated_home(), _stand_in_portal():
        _capture_cards(2, set_hint="SV09")
        client = _StubClient(weak_then_better)
        while_out: list = []

        def timed_out():
            while_out.append((_name_at("3/1"), _name_at("3/2")))
            raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

        client.messages.batches.during[2] = timed_out
        _press_box(client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")])
        label = "a weak card's second read is still out"
        checks.equal(
            [_places_of(sent) for sent in client.messages.batches.sent][1:], [["3/1"]],
            f"{label}: only the weak card was sent again (control)",
        )
        checks.equal(while_out, [("Pikachu", "Pikachu")], f"{label}: both first answers are saved before the wait")
        checks.equal((_name_at("3/1"), _name_at("3/2")), ("Pikachu", "Pikachu"), f"{label}: and stay saved after it")
        checks.equal(_claimed_keys(), ["3/1"], f"{label}: only the weak card is held")
        checks.ok(not runs.latest().collected, f"{label}: the run stays open")
        entry = Store().read().review.entries.get("3/2")
        checks.ok(entry is not None, f"{label}: what is saved is matched, and the card with no match is queued")
        summary = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(
            (summary.get("counts") or {}).get("cards_out"), 1, f"{label}: the run still counts the card that is out"
        )
        outcome = _resume(client)
        checks.equal(
            (outcome, len(client.messages.batches.sent), _name_at("3/1"), _claimed_keys(), runs.latest().collected),
            (0, 2, "Dunsparce", [], True),
            f"{label}: a resume lands the second answer over the first and sends nothing",
        )
        checks.equal(joined_as(), (1, 1), f"{label}: and the match is made again, over the second answer")

    # A FORCED SEND OVER A MATCHED OPEN RUN THAT GETS NO ANSWER leaves a batch to collect.
    with isolated_home(), _stand_in_portal():
        _capture_cards(2, set_hint="SV09")
        client = _StubClient(_one_errored_then("3/2"))  # one answer saved, one card with none

        def unanswered() -> None:
            raise batch.BatchError("msgbatch_stub_3 still in_progress after 3600s")

        client.messages.batches.during[2] = unanswered
        client.messages.batches.during[3] = unanswered
        _press_box(client)
        run_dir = Path(runs.latest().directory)
        label = "a forced send with no answer"
        checks.equal(
            (runs.latest().manifest.get("read_open"), runs.latest().manifest.get("joined")), (True, True),
            f"{label}: the run is open and what is saved is matched (control)",
        )
        _press_box(client, extra=("--run-dir", str(run_dir), "--force-resubmit"))
        checks.equal(len(client.messages.batches.sent), 3, f"{label}: the service took the forced batch (control)")
        summary = pipeline_routes._summary(run_dir)
        checks.equal(
            (summary.get("phase"), summary.get("collectable")), ("identify", True),
            f"{label}: the run stays at the read and offers a collect",
        )

    # A MATCH REFUSED WHILE THE READ IS OPEN is the run's to say, until a match of what is saved works:
    # its door's press, or the person's own Fetch and join. A preview and a refused join leave it said.
    for door in ("retry", "own join"):
        with isolated_home():
            _capture_cards(2, set_hint="SV09")
            client = _StubClient(weak_then_better)

            def no_answer() -> None:
                raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

            client.messages.batches.during[2] = no_answer
            with _stand_in_portal(cookie=False):
                _press_box(
                    client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]
                )
            label = f"a match refused while the read is open, then the {door}"
            name = runs.latest().directory.name
            checks.equal(
                (runs.latest().manifest.get("read_open"), runs.latest().manifest.get("joined")), (True, None),
                f"{label}: the run is open and not joined (control)",
            )
            summary = pipeline_routes._summary(Path(runs.latest().directory))
            checks.ok(bool(summary.get("match_problem")), f"{label}: the run's summary says what stopped it",
                      repr((summary.get("phase"), summary.get("match_problem"))))
            code = (summary.get("match_problem") or {}).get("code")

            def said(answer: dict) -> tuple:
                return answer["ok"], (answer["summary"].get("match_problem") or {}).get("code")

            with _stand_in_portal():
                if door == "retry":
                    answer = pipeline_routes.do_run_match(name, {"retry": True})
                    checks.equal(
                        (answer.get("ran"), answer.get("ok"), answer.get("reason"),
                         runs.latest().manifest.get("joined")),
                        (True, True, None, True),
                        f"{label}: a retry matches what is saved",
                    )
                    continue
                bare = pipeline_routes.do_pipeline_step(name, "join", {"dry_run": True})
                sentence = bare.get("sentence") or ""
                checks.ok(
                    bare["ok"] is False and bool(sentence) and "--export" not in sentence,
                    f"{label}: a preview with no price file answers a sentence for the screen, with no flag in it",
                    repr((bare["ok"], bare.get("sentence"), bare["console"])),
                )
                fetched = [pipeline_routes.do_pipeline_export(name, {})["file"]]
                preview = pipeline_routes.do_pipeline_step(name, "join", {"fetched": fetched, "dry_run": True})
                checks.equal(said(preview), (True, code), f"{label}: a preview leaves the problem said")
                figures = preview.get("counts")
                checks.ok(
                    isinstance(figures, dict) and any(isinstance(n, int) and n > 0 for n in figures.values()),
                    f"{label}: a preview answers typed counts of what the match would do",
                    repr(figures),
                )
                no_export = {"exports": [{"name": "other.csv", "content": "a,b\n1,2\n"}]}
                refused = pipeline_routes.do_pipeline_step(name, "join", no_export)
                checks.equal(said(refused), (False, code), f"{label}: a refused join leaves the problem said")
                joined = pipeline_routes.do_pipeline_step(name, "join", {"fetched": fetched})
                checks.equal(
                    (joined["ok"], runs.latest().manifest.get("joined")), (True, True),
                    f"{label}: the join matches what is saved (control)",
                )
                checks.equal(
                    joined["summary"].get("match_problem"), None,
                    f"{label}: and the run no longer says the cards were not matched",
                )

    # A RESUME WITH NOTHING LEFT TO CLAIM. A person's own answer is not read again, so the held card is
    # not claimed again and the run's old claim has to be let go.
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(weak_then_better)

        def wait_ran_out():
            raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

        client.messages.batches.during[2] = wait_ran_out
        _press_box(client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")])
        label = "a held card a person has answered"
        checks.equal(_claimed_keys(), ["3/1"], f"{label}: it is held for its second read (control)")
        with Store().write() as snapshot:
            snapshot.cache.entries["3/1"] = dataclasses.replace(snapshot.cache.entries["3/1"], cleared_by_human=True)
        checks.ok(Store().read().cache.entries["3/1"].cleared_by_human, f"{label}: its answer is a person's (control)")
        outcome = _resume(client)
        checks.equal(
            (outcome, len(client.messages.batches.sent), _claimed_keys()), (0, 2, []),
            f"{label}: a resume sends nothing and holds nothing",
        )

    # A SECOND-LOOK CARD WITH NO PAID ANSWER IS IN NO QUEUE, so the join names it and the receipt does not
    # count it as settled.
    def wait_runs_out() -> None:
        raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

    for label, ends in (("its retry times out", True), ("its retry gets no reply", False)):
        label = f"a second-look card errors and {label}"
        with isolated_home(), _stand_in_portal(), _free_reader({}):
            _capture_cards(2, set_hint="SV09")
            client = _StubClient(_one_errored_then("3/1"))
            if ends:
                client.messages.batches.during[2] = wait_runs_out
            else:
                client.messages.batches.create_raises[2] = _create_errors()[0]["a timeout"]
            _press_box(client, extra=("--engine", "marqo-b"))
            manifest = runs.latest().manifest
            checks.equal(
                (len(manifest.get("second_look") or []), len(client.messages.batches.sent), manifest.get("joined"),
                 _claimed_keys()),
                (2, 2, True, ["3/1"]),
                f"{label}: two second looks, one retry, matched while open, one card held (control)",
            )
            checks.equal(
                (manifest.get("counts") or {}).get("paid_read_out"), 1,
                f"{label}: the match names the one card with no answer",
            )
            if ends:
                _resume(client)
                manifest = runs.latest().manifest
                checks.equal(
                    (runs.latest().collected, manifest.get("joined"), (manifest.get("counts") or {}).get("paid_read_out")),
                    (True, True, None),
                    f"{label}: once the read ends and the run is matched again, no card is named",
                )


def _open_read_with_a_failed_card(checks: Checks) -> None:
    """(Block of `check_paid_retry_that_did_not_arrive_keeps_the_run_open`.) One card reads with no usable
    answer and the other's send gets no reply, so the run stays open over both."""
    label = "an open read with a failed card"
    with isolated_home(), _stand_in_portal(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(2, set_hint="SV09")
        client = _StubClient(lambda _cid, _params, round_no: _errored() if round_no == 1 else _named("Pikachu"))
        client.messages.batches.create_raises[2] = _create_errors()[0]["a timeout"]
        _press_box(client)
        run_dir = runs.latest()
        said: list = []
        _press_box(client, bare=True, extra=("--run-dir", str(run_dir.directory)), said=said)
        checks.equal(
            (len(client.messages.batches.sent), runs.latest().collected, len(_claimed_keys())), (2, False, 1),
            f"{label}: one card was read back with nothing and one is still held (control)",
        )
        summary = pipeline_routes._summary(Path(run_dir.directory))
        checks.equal(
            (summary.get("counts") or {}).get("cards_failed"), 1,
            f"{label}: the run counts the card whose read failed, after the match of what is saved",
        )
        remedy = [line for line in said if "resume, naming the cards" in line]
        checks.ok(
            len(remedy) == 1 and f"--run-dir {run_dir.directory} --keys 3/" in remedy[0],
            f"{label}: the resume printed for the unconfirmed card names it", _said_text(said),
        )
        checks.equal(summary.get("to_identify"), ["3/1", "3/2"], f"{label}: both cards still wait for a read")
        _release_claims()
        _press_box(_StubClient(_by_place()))
        checks.ok(runs.latest().directory != run_dir.directory, f"{label}: a later press read them (control)")
        checks.equal(
            pipeline_routes._summary(Path(run_dir.directory)).get("to_identify"), [],
            f"{label}: once a later read took its cards, the run names none to identify",
        )


def _create_errors():
    """What the SDK raises from `batches.create`: (replies that never arrived, a definite refusal)."""
    import anthropic

    http = sdk_http()
    sent = http.Request("POST", "https://api.invalid/v1/messages/batches")
    lost = {
        "a timeout": anthropic.APITimeoutError(request=sent),
        "a dropped connection": anthropic.APIConnectionError(request=sent),
        "a 500": anthropic.InternalServerError("server error", response=http.Response(500, request=sent), body=None),
    }
    refused = anthropic.AuthenticationError("invalid x-api-key", response=http.Response(401, request=sent), body=None)
    return lost, refused


def check_paid_lost_reply_keeps_the_claim(checks: Checks) -> None:
    """A create whose reply never arrived may have been taken: the cards stay held and are not resent."""
    lost, refused = _create_errors()
    for label, failure in lost.items():
        with isolated_home():
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.create_raises[1] = failure
            said: list = []
            _press_box(client, said=said)
            text = "\n".join(map(str, said)).lower()
            checks.equal(_claimed_keys(), ["3/1", "3/2"], f"{label} on create keeps the claim")
            checks.ok(
                "nothing was spent" not in text and "no batch was submitted" not in text,
                f"{label}: it never says that nothing was spent",
                text,
            )
            checks.ok("confirm" in text, f"{label}: it says the send is not confirmed", text)
            checks.equal(
                [row.get("nothing_bought") for row in pipeline_routes._claim_rows()],
                [False],
                f"{label}: the claim is not called safe to release",
            )
            checks.equal(
                pipeline_routes._summary(Path(runs.latest().directory)).get("unconfirmed"),
                2,
                f"{label}: the run's summary counts the cards of the unconfirmed send",
            )
            again = _StubClient(_by_place())
            _press_box(again)
            checks.equal(len(again.messages.batches.sent), 0, f"{label}: a second press buys nothing")
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = refused
        _press_box(client)
        checks.equal(_claimed_keys(), [], "a definite refusal (401) releases the claim (control)")
        checks.equal(
            (runs.latest().manifest.get("counts") or {}).get("cards_unsent"),
            2,
            "and the run counts both cards of the refused send as not sent",
        )
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(
            (row.get("unconfirmed"), row.get("phase")), (0, "failed"),
            "and a refusal the service answered leaves no card unconfirmed",
        )
        # An older record of a refused send names no reason: `sending`, `not_sent` and `sent_games` alone.
        run = runs.latest()
        run.set(failed_reason=None, failed_sentence=None)

        def reads() -> tuple:
            said_of = pipeline_routes._summary(Path(run.directory))
            return said_of.get("unconfirmed"), said_of.get("may_be_billed"), said_of.get("phase")

        checks.equal(reads(), (0, 0, "ready"), "a refused send with no recorded reason reads as not sent, with no bill")
        run.set(not_sent=["3/1"])
        checks.equal(reads()[0], 2, "one card the record does not call not sent keeps the send unconfirmed")
        run.set(not_sent=["3/1", "3/2"], sending=None)
        checks.equal(reads()[0], 2, "a record that does not say the send ended keeps it unconfirmed")
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = SystemExit("the process was stopped inside the create")
        with suppress(SystemExit):
            _press_box(client)
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(
            (sorted(runs.latest().manifest.get("unconfirmed") or []), row.get("unconfirmed")), (["3/1", "3/2"], 2),
            "a process stopped inside the create leaves both cards on record as unconfirmed",
        )
        checks.ok(row.get("phase") != "failed", "and the run never reads as one that spent nothing", repr(row.get("phase")))
        checks.equal(
            [claim.get("nothing_bought") for claim in pipeline_routes._claim_rows()], [False],
            "and its claim is not called safe to release",
        )
        checks.equal(row.get("claim_held"), True, "and the run says that a claim still holds its cards")
        checks.equal(row.get("read_elsewhere"), False, "a claim this process wrote is no read elsewhere (control)")
        # A read typed at a terminal, paused inside its create call, has these records and a live holder.
        with _other_process() as other:
            _hold_as(other.pid)
            typed = pipeline_routes._summary(Path(runs.latest().directory))
            checks.equal(
                (typed.get("read_elsewhere"), typed.get("collectable")), (True, False),
                "an unconfirmed send that another process still holds is a read going on elsewhere",
            )
        _release_claims()
        checks.equal(
            pipeline_routes._summary(Path(runs.latest().directory)).get("claim_held"), False,
            "and says that none does after the release",
        )
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = lost["a timeout"]
        _press_box(client)
        checks.equal(len(client.messages.batches.sent), 2, "one card is out, one got no reply, one is unsent (control)")
        _release_claims()
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client, bare=True, extra=("--run-dir", str(runs.latest().directory)))
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(
            (row.get("unsent"), row.get("billed_waiting")), (1, 1),
            "a collect that fails part way counts the released card as maybe billed, not as never sent",
        )
        checks.equal(
            (row.get("counts") or {}).get("cards_unsent"), 1,
            "and the count the screen calls not sent leaves that card out",
        )
        said = []
        _press_box(client, bare=True, extra=("--run-dir", str(runs.latest().directory)), said=said)
        checks.equal(len(client.messages.batches.sent), 2, "the collect after the release sends nothing (control)")
        checks.equal(
            pipeline_routes._summary(Path(runs.latest().directory)).get("left_waiting"), 2,
            "and the run records both cards that the collect gave back with no answer",
        )
        billed_lines = _lines_with(said, "may be billed")
        checks.ok(
            any("1 card(s) of this run were sent with no reply" in line for line in billed_lines),
            "after release and collect, the log says the unconfirmed card may be billed",
            _said_text(said),
        )
        unsent_lines = _lines_with(said, "were never sent")
        checks.ok(
            len(unsent_lines) == 1 and "1 card(s)" in unsent_lines[0],
            "and calls only the card that no create was tried for never sent",
            _said_text(said),
        )
        checks.equal(
            pipeline_routes._summary(Path(runs.latest().directory)).get("may_be_billed"), 1,
            "and the finished run still counts the card that may be billed",
        )
    # A RELEASED CARD THAT A LATER PRESS READ has its answer in the store, so it no longer waits.
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = lost["a timeout"]
        _press_box(client)
        first = Path(runs.latest().directory)
        _release_claims()
        checks.equal(
            pipeline_routes._summary(first).get("billed_waiting"), 1,
            "a released card with no answer waits as maybe billed (control)",
        )
        _press_box(_StubClient(_by_place()))
        checks.ok(all(_name_at(f"3/{i}") for i in (1, 2, 3)), "a later press read every card (control)")
        checks.equal(
            pipeline_routes._summary(first).get("billed_waiting"), 0,
            "a card whose answer the store holds is not counted as waiting",
        )
    # NOR IS A CARD A LATER PRESS READ STILL "NEVER SENT" OR "OUT".
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        client.messages.batches.create_raises[2] = refused
        _press_box(client)
        first = Path(runs.latest().directory)
        _release_claims()

        def unread() -> tuple:
            row = pipeline_routes._summary(first)
            counts = row.get("counts") or {}
            return row.get("unsent"), counts.get("cards_unsent", 0), counts.get("cards_out", 0)

        checks.equal(unread(), (2, 2, 1), "two cards never sent and one out, before any later read (control)")
        _press_box(_StubClient(_by_place()))
        checks.ok(all(_name_at(f"3/{i}") for i in (1, 2, 3)), "a later press read all three (control)")
        checks.equal(unread(), (0, 0, 0), "a card a later press read is counted neither as never sent nor as out")

    # A FAILED CARD IS IN NEITHER COUNT, so a later read of it takes nothing off the card that is still out.
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(2)
        client = _StubClient(lambda _cid, _params, round_no: _errored() if round_no == 1 else _named("Pikachu"))
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client)
        first = Path(runs.latest().directory)
        failed, out = (_places_of(sent)[0] for sent in client.messages.batches.sent)
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client, bare=True, extra=("--run-dir", str(first)))

        def still_out() -> tuple:
            counts = pipeline_routes._summary(first).get("counts") or {}
            return counts.get("cards_out", 0), counts.get("cards_failed", 0), _claimed_keys()

        checks.equal(still_out(), (1, 1, [out]), "one card failed and one is still out (control)")
        _press_box(_StubClient(_by_place()), bare=True, extra=("--keys", failed))
        checks.ok(_name_at(failed), "a later press read the failed card (control)")
        checks.equal(still_out(), (1, 1, [out]), "a failed card read later leaves the card that is out counted")

    # A CARD A COLLECT GAVE BACK IS IN NO OPEN COUNT, and it still leaves the never-sent figure once read.
    # A refused send that named it counts it as not sent, and it leaves that count once read too.
    for label, resent in (("a given-back card", False), ("a given-back card a refused resume named", True)):
        with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
            _capture_cards(3)
            client = _StubClient(lambda *_a: _named("Pikachu"))
            client.messages.batches.create_raises[2] = lost["a timeout"]
            _press_box(client)
            first = Path(runs.latest().directory)
            _press_box(client, bare=True, extra=("--run-dir", str(first)))
            given_back = runs.latest().manifest.get("left_waiting") or []
            checks.equal(len(given_back), 1, f"{label}: the collect gave the never-sent card back (control)")

            def never_sent(first=first) -> tuple:
                row = pipeline_routes._summary(first)
                return row.get("unsent"), (row.get("counts") or {}).get("cards_unsent", 0)

            checks.equal(never_sent(), (1, 0), f"{label}: one card was never sent, and no open count holds it (control)")
            if resent:
                client.messages.batches.create_raises[3] = refused
                _press_box(client, bare=True, extra=("--run-dir", str(first), "--keys", given_back[0]))
                checks.equal(len(client.messages.batches.sent), 3, f"{label}: the resume tried to send it (control)")
                checks.equal(never_sent(), (1, 1), f"{label}: the refused send counts it as not sent (control)")
                _release_claims()
            _press_box(_StubClient(_by_place()), bare=True, extra=("--keys", given_back[0]))
            checks.ok(_name_at(given_back[0]), f"{label}: a later press read it (control)")
            checks.equal(never_sent(), (0, 0), f"{label}: once read, it is no longer counted as never sent")

    # A FREE MATCH THAT WAS NEVER SAVED IS IN NO OPEN COUNT, so a later read of it takes nothing off the
    # cards still out.
    from cli import cmd_identify
    from harness.tests.t7.engine_pick import _accepted, _unaccepted
    from identify import match

    def free_read(requests, *_a, **_k):
        return [_accepted(r.key) if r.key in ("3/1", "3/2") else _unaccepted(r.key) for r in requests]

    for label, per_batch, out in (("the second send gets no reply", 1, 1), ("the line drops", 100, 2)):
        label = f"a free match, and {label}"
        with isolated_home(), _stand_in_portal(), _free_reader({}), mock.patch.object(match, "read", free_read), \
                mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", per_batch):
            _capture_cards(4, set_hint="SV09")
            client = _StubClient(lambda *_a: _named("Pikachu"))
            if per_batch == 1:
                client.messages.batches.create_raises[2] = lost["a timeout"]
            else:
                client.messages.batches.during[1] = _drop_the_line
            _press_box(client, extra=("--engine", "marqo-b"))
            first = Path(runs.latest().directory)
            if per_batch != 1:
                _release_claims()

            def cards_out(first=first) -> int:
                return (pipeline_routes._summary(first).get("counts") or {}).get("cards_out", 0)

            checks.equal(
                (sorted(r["custom_id"] for sent in client.messages.batches.sent for r in sent), cards_out()),
                (sorted(map(cmd_identify._custom_id, ("3/3", "3/4"))), out),
                f"{label}: the free reader took two cards and the paid send of the other two is out (control)",
            )
            _press_box(_StubClient(lambda *_a: _named("Pikachu")), bare=True, extra=("--keys", "3/1,3/2"))
            checks.ok(_name_at("3/1") and _name_at("3/2"), f"{label}: a later press read the matched cards (control)")
            checks.equal(cards_out(), out, f"{label}: reading a free match leaves the cards that are out counted")

    # A FORCED OR RESUMED SEND THAT IS REFUSED does not make a card with a lost first send "never sent".
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = lost["a timeout"]
        _press_box(client)
        _release_claims()
        client.messages.batches.create_raises[2] = refused
        _resume(client)
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(row.get("may_be_billed"), 2, "both cards of the lost send may be billed (control)")
        checks.equal(
            (row.get("counts") or {}).get("cards_unsent", 0), 0,
            "a card that may be billed is not counted as not sent after a refused resume",
        )
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = lost["a timeout"]
        _press_box(client)
        _release_claims()
        client.messages.batches.during[3] = _drop_the_line
        _resume(client)
        checks.equal(len(client.messages.batches.sent), 3, "the resume sent the released card and died (control)")
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.equal(
            (row.get("unsent"), row.get("billed_waiting")), (1, 0),
            "a released card that a later batch takes is counted once, in that batch",
        )
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = lost["a timeout"]
        said = []
        _press_box(client, said=said)
        maybe_bought = sorted(key for sent in client.messages.batches.sent for key in _places_of(sent))
        checks.equal(len(maybe_bought), 2, "two chunks were tried and the third card was never sent (control)")
        checks.equal(
            _claimed_keys(), maybe_bought, "a lost reply part way holds what may be bought and lets the unsent card go"
        )
        checks.ok(
            "Resume first" in _said_text(said),
            "and says to resume first, where a paid answer is not saved yet",
            _said_text(said),
        )
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_one_errored_then("3/2"))
        client.messages.batches.create_raises[2] = lost["a timeout"]
        _press_box(client)
        checks.equal(_name_at("3/1"), "Pikachu", "a lost reply on a retry saves the answered card (control)")
        checks.equal(_claimed_keys(), ["3/2"], "and holds only the card with no answer")
        checks.ok(not runs.latest().collected, "and that card keeps its run open")
        _resume(client)
        checks.equal(len(client.messages.batches.sent), 2, "a resume under the claim sends nothing again")
        _release_claims()
        outcome = _resume(client)
        checks.equal(
            (outcome, len(client.messages.batches.sent), _name_at("3/2")),
            (0, 3, "Charizard"),
            "after the operator releases the claim, a resume sends that card and reads it",
        )
    from cli import cmd_identify

    weak = cmd_identify._custom_id("3/1")
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(
            lambda cid, *_a: _named("Pikachu", confidence="low") if cid == weak else _errored()
        )
        client.messages.batches.create_raises[2] = lost["a timeout"]
        said = []
        _press_box(
            client, said=said, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]
        )
        checks.equal(
            sorted(_places_of(client.messages.batches.sent[1])), ["3/1", "3/2"], "both cards were retried (control)"
        )
        checks.equal(_name_at("3/1"), "Pikachu", "a weak answer whose retry got no reply is saved")
        checks.equal(_claimed_keys(), ["3/2"], "and a card with a saved answer is not held")

        def billed() -> tuple:
            summary = pipeline_routes._summary(Path(runs.latest().directory))
            return summary.get("unconfirmed"), summary.get("may_be_billed")

        checks.equal(
            billed(),
            (1, 1),
            "the summary counts one card with no answer, and the answered card's lost retry as maybe billed",
        )
        checks.ok(
            "billed on top" in _said_text(said),
            "and the report says the unconfirmed send may be billed on top of the cost",
            _said_text(said),
        )
        client.messages.batches.during[1] = _drop_the_line
        _resume(client)
        checks.equal(billed()[1], 1, "a resume that cannot collect keeps the send that may be billed")
        client.messages.batches.create_raises[3] = refused
        _press_box(client, extra=("--run-dir", str(runs.latest().directory), "--force-resubmit"))
        checks.equal(len(client.messages.batches.sent), 3, "the forced resume tried the held card again (control)")
        checks.equal(
            billed()[1],
            2,
            "a forced send that is refused keeps both first sends on the record as maybe billed",
        )

    # A RELEASED SEND IS STILL A SEND THAT MAY BE BILLED, whatever the resume after it is told.
    def unsure_and_billed() -> tuple:
        summary = pipeline_routes._summary(Path(runs.latest().directory))
        return summary.get("unconfirmed"), summary.get("may_be_billed")

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = refused
        said = []
        _press_box(client, said=said)
        checks.ok(
            "nothing was spent" in _said_text(said), "a refused first send spent nothing (control)", _said_text(said)
        )
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = lost["a timeout"]
        _press_box(client)
        checks.equal(unsure_and_billed(), (2, 0), "a lost send holds two unconfirmed cards (control)")
        with quiet():
            for row in pipeline_routes._claim_rows():
                pipeline_routes.do_pipeline_submission_release(row["receipt"], {"confirm": True})
        checks.equal(
            unsure_and_billed(), (0, 2),
            "after a release, the run reads them as maybe billed and no longer as not confirmed",
        )
        client.messages.batches.create_raises[2] = refused
        said = []
        _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
        checks.equal(len(client.messages.batches.sent), 2, "the resume after the release tried to send (control)")
        checks.ok(
            "nothing was spent" not in _said_text(said),
            "a refused resume after a lost send never says that nothing was spent",
            _said_text(said),
        )
        checks.equal(unsure_and_billed()[1], 2, "and the run keeps both cards as maybe billed")
        _new_photo()
        _press_box(client, extra=("--run-dir", str(runs.latest().directory)))
        checks.equal(
            [sorted(_places_of(sent)) for sent in client.messages.batches.sent][2:], [["3/1", "3/2"]],
            "with only maybe billed left on record, the run is still resumed: it sends its own cards alone",
        )

    # A CONNECTION THAT NEVER OPENED CARRIED NOTHING. The errors are the real SDK's, over a transport
    # that fails the named way, so only their cause tells them apart.
    for kind in ("ConnectError", "ConnectTimeout"):
        with isolated_home():
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.create_raises[1] = _sdk_create_failure(kind)
            said = []
            _press_box(client, said=said)
            checks.equal(_claimed_keys(), [], f"{kind}: the cards of a send with no connection are not held")
            checks.equal(unsure_and_billed(), (0, 0), f"{kind}: and they are neither unconfirmed nor maybe billed")
            checks.equal(
                (runs.latest().manifest.get("counts") or {}).get("cards_unsent"), 2,
                f"{kind}: the run counts both as not sent",
            )
            checks.ok(
                "may have taken" not in _said_text(said).lower(),
                f"{kind}: it never says that the service may have taken them",
                _said_text(said),
            )
            again = _StubClient(_by_place())
            _press_box(again)
            checks.equal(len(again.messages.batches.sent), 1, f"{kind}: the next press sends them")
    for kind in ("ReadTimeout", "ReadError"):
        with isolated_home():
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.create_raises[1] = _sdk_create_failure(kind)
            _press_box(client)
            checks.equal(_claimed_keys(), ["3/1", "3/2"], f"{kind}: a send that left may be bought, so it is held")


def _sdk_create_failure(kind: str):
    """What the real SDK raises from `batches.create` when its HTTP layer raises `kind`."""
    import anthropic

    http = sdk_http()

    def handler(request):
        raise getattr(http, kind)("simulated", request=request)

    client = anthropic.Anthropic(
        api_key="t7-stub",
        max_retries=0,
        base_url="https://anthropic.example.test",
        http_client=http.Client(transport=http.MockTransport(handler)),
    )
    try:
        client.messages.batches.create(requests=[])
    except anthropic.APIConnectionError as caught:
        return caught
    raise AssertionError(f"the SDK raised nothing for {kind}")


class _Killed(BaseException):
    """The process is stopped: no handler in the run catches it."""


def _stop_the_process():
    raise _Killed()


def _open_counts_now() -> tuple:
    """The newest run's cards read, out and not sent."""
    counts = runs.latest().manifest.get("counts") or {}
    return tuple(counts.get(name, 0) for name in runs.OPEN_COUNTS)


def _reshoot_refusal(index: int) -> str:
    try:
        _as_http(
            lambda: capture_server.do_reshoot(
                3, index, {"capture_id": f"t7-again-{index}", "image": _jpeg_b64(97), "cid": cid_at(3, index)}
            )
        )()
    except capture_server.BadRequest as caught:
        return str(caught)
    return "no refusal"


def check_paid_killed_during_a_send_asks_first(checks: Checks) -> None:
    """A process stopped inside a create leaves `sending` true. That send may have gone."""
    from cli import cmd_identify

    def summary() -> dict:
        return pipeline_routes._summary(Path(runs.latest().directory))

    for label, part, limit in (("the only send", 1, 100), ("a later part", 2, 1)):
        with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", limit), _other_process() as other:
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.create_raises[part] = _Killed()
            with suppress(_Killed):
                _press_box(client)
            run_dir = runs.latest()
            checks.equal(
                (len(client.messages.batches.sent), run_dir.manifest.get("sending")), (part, True),
                f"{label}: the process stopped inside the create (control)",
            )
            unsure = sorted(_places_of(client.messages.batches.sent[part - 1]))
            with _other_process(run_dir.directory) as running:
                (run_dir.directory / pipeline_routes.PID_FILE).write_text(f"{running.pid}\n")
                checks.equal(
                    (summary().get("live"), summary().get("unconfirmed")), (True, 0),
                    f"{label}: while the process runs, the run does not read as unconfirmed (control)",
                )
            (run_dir.directory / pipeline_routes.PID_FILE).unlink()
            _hold_as(other.pid)
            _end_uncollected(other)
            checks.ok(
                summary().get("unconfirmed", 0) > 0,
                f"{label}: once it has stopped, the run itself says the send may have gone",
                repr(summary().get("unconfirmed")),
            )
            words = _reshoot_refusal(int(unsure[0][-1]))
            lower = words.lower()
            checks.ok(
                "console" in lower and lower.find("console") < lower.find("unlock"),
                f"{label}: a re-shoot's refusal names the console before the unlock",
                words,
            )
            said: list = []
            _press_box(client, said=said, extra=("--run-dir", str(run_dir.directory)))
            checks.equal(len(client.messages.batches.sent), part, f"{label}: a resume does not send it again unasked")
            checks.equal(_claimed_keys(), unsure, f"{label}: and keeps its cards held")
            checks.ok("confirm" in _said_text(said).lower(), f"{label}: and says it is not confirmed", _said_text(said))
            if part == 2:
                first = _places_of(client.messages.batches.sent[0])[0]
                checks.equal(_name_at(first), PAID_NAMES[int(first[-1]) - 1], f"{label}: the earlier part is saved")
            _release_claims()
            sent = len(client.messages.batches.sent)
            outcome = _resume(client)
            checks.equal(
                (outcome, len(client.messages.batches.sent), _claimed_keys()), (0, sent + 1, []),
                f"{label}: after a release, a resume sends it",
            )

    # A RETRY IS A SEND TOO. A weak card's first answer is saved, so a lost retry of it may only be billed.
    def sends() -> tuple:
        got = summary()
        return got.get("released"), got.get("unconfirmed"), got.get("may_be_billed")

    weak = cmd_identify._custom_id("3/1")

    def weak_first(cid, *_rest):
        return _named("Pikachu", confidence="low" if cid == weak else "high")

    for label, answer, held, freed in (
        ("a weak card's retry", weak_first, (0, 0, 1), (0, 0, 1)),
        ("an errored card's retry", _one_errored_then("3/1"), (0, 1, 0), (1, 0, 1)),
    ):
        with isolated_home(), _other_process() as other:
            _capture_cards(2)
            client = _StubClient(answer)
            client.messages.batches.create_raises[2] = _Killed()
            with suppress(_Killed):
                _press_box(
                    client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]
                )
            checks.equal(
                [_places_of(sent) for sent in client.messages.batches.sent][1:], [["3/1"]],
                f"{label}: the process stopped inside the retry's create (control)",
            )
            _hold_as(other.pid)
            _end_uncollected(other)
            checks.equal(sends(), held, f"{label}: released, unconfirmed and maybe billed before a release")
            _release_claims()
            checks.equal(sends(), freed, f"{label}: released, unconfirmed and maybe billed after a release")

    # A COLLECT AFTER A STOPPED RETRY. A card whose first answer is saved is let go, so the log never
    # says it stays held or asks for a release. A card with no answer stays held, and the log says so.
    for label, answer, held in (
        ("a weak card's retry", weak_first, []),
        ("an errored card's retry", _one_errored_then("3/1"), ["3/1"]),
    ):
        with isolated_home(), _other_process() as other:
            _capture_cards(2)
            client = _StubClient(answer)
            client.messages.batches.create_raises[2] = _Killed()
            with suppress(_Killed):
                _press_box(
                    client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]
                )
            _hold_as(other.pid)
            _end_uncollected(other)
            said: list = []
            _press_box(client, bare=True, said=said, extra=("--run-dir", str(runs.latest().directory)))
            checks.equal(_claimed_keys(), held, f"{label}, collected: the cards still held (control)")
            text = _said_text(said).lower()
            if held:
                checks.ok("release" in text, f"{label}, collected: the log says to release the claim (control)", text)
                continue
            checks.ok(
                not any(words in text for words in ("stay held", "release the claim", "resume once more")),
                f"{label}, collected: the log never says that the card stays held or waits for a release",
                text,
            )
            checks.ok("billed" in text, f"{label}, collected: and says that the retry may be billed", text)

    # A SECOND SEND INTO A COLLECTED RUN puts it out again, and a release lets a resume send it.
    with isolated_home():
        _capture_cards(1)
        client = _StubClient(_by_place())
        _press_box(client)
        checks.ok(runs.latest().collected, "a second send: the first one finished the run (control)")
        capture_server.do_capture(capture_payload(3, image=_jpeg_b64(98), game="pokemon"))
        client.messages.batches.create_raises[2] = _Killed()
        with suppress(_Killed):
            _resume(client)
        checks.equal(len(client.messages.batches.sent), 2, "a second send: stopped inside its create (control)")
        _resume(client)
        checks.equal(
            (len(client.messages.batches.sent), _claimed_keys()), (2, ["3/2"]),
            "a second send: a resume under the claim holds the card and does not send it",
        )
        _release_claims()
        outcome = _resume(client)
        checks.equal(
            (outcome, len(client.messages.batches.sent), _claimed_keys(), runs.latest().collected),
            (0, 3, [], True),
            "a second send: after a release, a resume sends the card and collects the run",
        )

    # A RECORD WITH NO `in_flight` KEY, as an older press left it: its `sending` stayed true through the
    # wait for the answers. A batch id taken for the send shows that the create ended.
    def as_an_older_press_left_it(**changes) -> None:
        path = Path(runs.latest().directory) / runs.MANIFEST
        manifest = json.loads(path.read_text("utf-8"))
        manifest.pop("in_flight", None)
        files.write_json(path, {**manifest, "sending": True, **changes})

    def unsure_and_billed() -> tuple:
        got = summary()
        return got.get("unconfirmed"), got.get("may_be_billed")

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        _press_box(client)
        checks.ok(runs.latest().collected, "an older finished record: the run is finished (control)")
        as_an_older_press_left_it()
        checks.equal(
            unsure_and_billed(), (0, 0),
            "an older finished record with its batch id: no card reads as not confirmed or maybe billed",
        )
        as_an_older_press_left_it(batches_before=len(runs.latest().batch_ids))
        checks.equal(
            unsure_and_billed(), (0, 2),
            "an older finished record with no batch id for its send: both cards may be billed",
        )

    # A RESCUE AN OLDER PRESS WROTE holds its source's send fields. It sent nothing itself. A rescue whose
    # own send was stopped inside its create names it in `in_flight`, and keeps it.
    for label, changes, want in (
        ("an older rescue with its source's send fields", {"unconfirmed": ["3/1"], "may_be_billed": ["3/2"]}, (0, 0)),
        ("a rescue stopped inside its own send", {"in_flight": ["3/1", "3/2"]}, (2, 0)),
    ):
        with isolated_home():
            _capture_cards(2)
            client = _StubClient(_by_place())
            _press_box(client)
            as_an_older_press_left_it(
                rescued_from="2026-09-23-box3-01", batch_ids=[], batches_before=0, collected=False, written=None,
                **changes,
            )
            checks.equal(unsure_and_billed(), want, f"{label}: cards not confirmed and maybe billed")

    # SEVERAL PARTS, STOPPED INSIDE THE CREATE OF A LATER ONE, with no `in_flight` key. The first part's
    # batch id does not show that the later create ended.
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1), _other_process() as other:
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = _Killed()
        with suppress(_Killed):
            _press_box(client)
        first = _places_of(client.messages.batches.sent[0])[0]
        as_an_older_press_left_it(batched=None)
        _hold_as(other.pid)
        _end_uncollected(other)
        checks.ok(
            sum(unsure_and_billed()) > 0,
            "an older record stopped in a later part: the run says a card may have gone",
            repr(unsure_and_billed()),
        )
        said = []
        _press_box(client, bare=True, said=said, extra=("--run-dir", str(runs.latest().directory)))
        checks.equal(_name_at(first), PAID_NAMES[int(first[-1]) - 1], "the first part is collected (control)")
        checks.equal(len(client.messages.batches.sent), 2, "the collect sends nothing (control)")
        checks.ok(
            "never sent" not in _said_text(said).lower(),
            "Collect never calls the later part's card never sent", _said_text(said),
        )
        checks.ok(
            sum(unsure_and_billed()) > 0, "and the run still says that it may be billed", repr(unsure_and_billed())
        )

    for label, taken, held in (("with its batch id", True, (0, 0)), ("with no batch id", False, (2, 0))):
        with isolated_home(), _other_process() as other:
            _capture_cards(2)
            client = _StubClient(_one_errored_then("3/1"))
            if taken:
                client.messages.batches.during[1] = _stop_the_process
            else:
                client.messages.batches.create_raises[1] = _Killed()
            with suppress(_Killed):
                _press_box(client)
            as_an_older_press_left_it()
            _hold_as(other.pid)
            _end_uncollected(other)
            checks.equal(
                unsure_and_billed(), held,
                f"an older stopped record {label}: cards not confirmed and maybe billed",
            )
            if taken:
                outcome = _resume(client)
                checks.equal(
                    (outcome, len(client.messages.batches.sent), _claimed_keys(), runs.latest().collected),
                    (0, 2, [], True),
                    "an older stopped record with its batch id: a resume collects it, retries the errored card and holds none",
                )


def check_paid_refused_later_part_says_resume_first(checks: Checks) -> None:
    """A release before the resume buys the earlier part again, so the resume is offered first."""
    refused = _create_errors()[1]
    for part, limit in ((2, 1), (1, 100)):
        with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", limit):
            _capture_cards(2)
            client = _StubClient(_by_place())
            client.messages.batches.create_raises[part] = refused
            said: list = []
            _press_box(client, said=said)
            text = _said_text(said).lower()
            if part == 2:
                checks.equal(len(_claimed_keys()), 2, "a later part is refused and the cards stay held (control)")
                checks.ok("resume first" in text, "a refused later part says to resume first", text)
                remedy = [line for line in _lines_with(said, "never sent") if "--run-dir" in line]
                checks.ok(
                    len(remedy) == 1 and f"--run-dir {runs.latest().directory} --keys 3/" in remedy[0],
                    "and the resume it prints for the card never sent names that card", _said_text(said),
                )
            else:
                checks.equal(_claimed_keys(), [], "a refused first part releases the claim (control)")
                checks.ok("resume first" not in text, "and has nothing to resume first", text)


def check_paid_retry_without_a_crop_is_not_sent(checks: Checks) -> None:
    """A low card with nothing to attach is billed once. An errored card and a low card with a crop
    are still sent again."""
    from cli import cmd_identify

    weak = cmd_identify._custom_id("3/1")
    errored = cmd_identify._custom_id("3/2")

    def answer(cid, _params, round_no):
        if cid == errored and round_no == 1:
            return _errored()
        return _named("Pikachu", confidence="low" if cid == weak else "high")

    def crop(_item, _say):
        return [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(answer)
        outcome = _press_box(client, crops=lambda _item, _say: [])
        checks.equal(outcome, 0, "the run exits 0")
        checks.equal(
            [sorted(sent) for sent in client.rounds()][1:], [[errored]],
            "with no crop to attach, only the errored card is sent again, never the low one",
        )
        checks.equal(_name_at("3/1"), "Pikachu", "and the low card keeps the answer it was billed for")
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(answer)
        _press_box(client, crops=crop)
        checks.equal(
            [sorted(sent) for sent in client.rounds()][1:], [sorted([weak, errored])],
            "a low card with a crop to attach is still sent again (control)",
        )


# ------------------------------------------------------ a paid read can be collected, and every run says what became of it


@contextmanager
def _fake_children():
    """The server's child processes, stood in for: nothing starts and nothing is spent. Yields the
    children a press or a collect made, each with its argv. A child is alive until `returncode` is set."""
    spawned: list = []

    class Child:
        def __init__(self, argv, **_kwargs):
            self.argv = list(argv)
            self.pid = 424242 + len(spawned)
            self.returncode = None
            spawned.append(self)

        def poll(self):
            return self.returncode

    real = subprocess.Popen

    def popen(argv, **kwargs):
        # The patch reaches the whole `subprocess` module, so `ps`, which a claim's holder is read by, runs.
        return Child(argv) if argv[0] == str(pipeline_routes.BANCHI) else real(argv, **kwargs)

    with mock.patch.object(pipeline_routes.subprocess, "Popen", popen):
        yield spawned


def _run_dirs() -> list:
    root = files.runs_dir()
    return sorted(d for d in root.iterdir() if d.is_dir()) if root.is_dir() else []


def _press(**selection):
    """`POST /pipeline/identify` for the paid read. -> (the refusal or None, the answer or None)."""
    try:
        _status, body = pipeline_routes.do_pipeline_identify({"confirm": True, "engine": "haiku", **selection})
    except pipeline_routes.PipelineRefusal as refused:
        return refused, None
    return None, body


def _cut_off_run(count: int = 2) -> _StubClient:
    """A paid press whose batch was sent and whose results never arrived. The newest run is that run."""
    _capture_cards(count)
    client = _StubClient(_by_place())
    client.messages.batches.during[1] = _drop_the_line
    _press_box(client)
    return client


def check_paid_run_is_collected_naming_no_cards(checks: Checks) -> None:
    """A run whose batch was sent is finished from its run alone: the selection is the run's own."""
    with isolated_home():
        client = _cut_off_run()
        run_dir = runs.latest()
        checks.ok(bool(run_dir.batch_ids) and not run_dir.collected, "the run is sent and not collected (control)")
        outcome = _press_box(client, bare=True, extra=("--run-dir", str(run_dir.directory)))
        checks.equal(outcome, 0, "a resume that names the run and no cards exits 0")
        checks.equal((_name_at("3/1"), _name_at("3/2")), ("Pikachu", "Charizard"), "and saves the paid answers")
        checks.equal(len(client.messages.batches.sent), 1, "and sends nothing new")
        checks.equal(_claimed_keys(), [], "and lets the claim go")
    real_set = runs.Run.set
    saved: list = []  # (batches on record, cards counted as batched) after each write of a run file

    def watched(self, **fields):
        real_set(self, **fields)
        saved.append((len(self.manifest.get("batch_ids") or []), int(self.manifest.get("batched") or 0)))

    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1), \
            mock.patch.object(runs.Run, "set", watched):
        _cut_off_run()
        checks.ok(any(batches for batches, _ in saved), "the writes of a send were watched (control)", repr(saved))
        checks.ok(
            all(batched >= batches for batches, batched in saved),
            "no write of the run file holds a batch id without the count of its cards",
            repr(saved),
        )


    # A COLLECT THAT SAVED NO ANSWER tells him to press Identify, so its row says whether a card still waits.
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(lambda _cid, _params, _round: _errored())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        run_dir = runs.latest()
        _press_box(client, bare=True, extra=("--run-dir", str(run_dir.directory)))
        summary = pipeline_routes._summary(Path(run_dir.directory))
        checks.equal(
            (runs.latest().collected, runs.latest().manifest.get("written"), _claimed_keys()), (True, [], []),
            "a collect with every read failed is collected, wrote no card and holds none (control)",
        )
        checks.equal(
            summary.get("to_identify"), ["3/1", "3/2"],
            f"a collect that saved no answer names the cards that still wait, in phase {summary.get('phase')}",
        )
        _press_box(_StubClient(_by_place()))
        checks.equal(
            pipeline_routes._summary(Path(run_dir.directory)).get("to_identify"), [],
            "a collect that saved no answer: once a later read took its cards, it names none",
        )


def check_paid_collect_says_what_it_sends(checks: Checks) -> None:
    """One chunk was sent and one card never was. A collect saves the sent card and buys nothing without saying so."""
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        client = _cut_off_run()
        checks.equal(len(client.messages.batches.sent), 1, "the run died with one card never sent (control)")
        said: list = []
        _press_box(client, bare=True, extra=("--run-dir", str(runs.latest().directory)), said=said)
        checks.equal(_name_at("3/1"), "Pikachu", "a collect saves the card that was sent")
        text = "\n".join(said).lower()
        checks.ok(
            len(client.messages.batches.sent) == 1 or "never sent" in text or "not sent yet" in text,
            "and sends nothing new without saying that the card had not been sent", text,
        )


def check_paid_collect_keeps_the_cards_answered_before(checks: Checks) -> None:
    """A card answered from the store at the press is in the run that reads the rest, a collected run too."""
    for cut in (False, True):
        how = "a run whose send was cut off and then collected" if cut else "a run that ran to its end (control)"
        with isolated_home():
            _capture_cards(1)
            _press_box(_StubClient(_by_place()))
            _new_photo()
            client = _StubClient(_by_place())
            if cut:
                client.messages.batches.during[1] = _drop_the_line
            _press_box(client)
            checks.equal(
                [_places_of(sent) for sent in client.messages.batches.sent], [["3/2"]],
                f"{how}: card 3/1 is answered from the store and only 3/2 is sent (control)",
            )
            if cut:
                _press_box(client, bare=True, extra=("--run-dir", str(runs.latest().directory)))
                checks.equal(_name_at("3/2"), "Charizard", "the collect saves the card that was sent (control)")
            checks.equal(sorted(_saved_rows()), ["3/1", "3/2"], f"{how} holds both cards")


def check_paid_batch_past_an_hour_is_waited_for(checks: Checks) -> None:
    """The service allows a batch 24 hours. One that ends after two is collected, not given up. The clock is synthetic."""
    now = [0.0]

    class Clock:
        @staticmethod
        def monotonic():
            return now[0]

        @staticmethod
        def sleep(seconds):
            now[0] += max(seconds, 1)

    with isolated_home():
        _capture_cards(1)
        client = _StubClient(_by_place())
        client.messages.batches.retrieve = lambda batch_id: SimpleNamespace(
            id=batch_id, processing_status="ended" if now[0] > 2 * 3600 else "in_progress", request_counts=None
        )
        said: list = []
        with mock.patch.object(batch, "time", Clock):
            outcome = _press_box(client, said=said)
        checks.equal(outcome, 0, "a batch that takes two hours ends the press with 0")
        checks.equal(_name_at("3/1"), "Pikachu", "and its answer is saved")
        checks.ok("did not run" not in "\n".join(said), "and nothing says the read did not run", "\n".join(said))


def check_paid_run_is_collected_from_the_server(checks: Checks) -> None:
    """`POST /pipeline/runs/<name>/collect` starts one child into that run, and none while it runs."""
    with isolated_home():
        _cut_off_run()
        run_dir = runs.latest().directory
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            with _fake_children() as spawned:
                path = f"/pipeline/runs/{run_dir.name}/collect"
                status, body, _ = request(port, "POST", path, payload={"confirm": True})
                checks.ok(status in (200, 202), "a sent, uncollected run can be collected from the server",
                          f"{status} {body!r}")
                argv = spawned[0].argv if spawned else []
                checks.equal(len(spawned), 1, "by one child")
                checks.ok(
                    "identify" in argv and "--run-dir" in argv and str(run_dir) in argv,
                    "which finishes that run and opens no other", repr(argv),
                )
                status, body, _ = request(port, "POST", path, payload={"confirm": True})
                checks.equal((status, len(spawned)), (409, 1), "a second collect while the first runs is refused")
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)

    def refusal_of_collect(name: str) -> tuple:
        with _fake_children() as children:
            try:
                pipeline_routes.do_run_collect(name, {"confirm": True})
            except pipeline_routes.PipelineRefusal as refused:
                return refused.code, len(children)
        return None, len(children)

    def row() -> dict:
        return pipeline_routes._summary(Path(runs.latest().directory))

    long_ago = "2000-01-01T00:00:00+00:00"
    with isolated_home():
        _cut_off_run()
        run = runs.latest()
        run.set(created_at=long_ago)
        checks.equal(row()["answers_expired"], False, "a batch just sent in an old run is not expired")
        run.set(sent_at=long_ago)
        checks.equal(row()["answers_expired"], True, "a batch sent long ago is expired (control)")
        sent = list(run.batch_ids)
        run.set(sent_at=None)
        checks.equal(row()["answers_expired"], True, "with no batch time, an old run of one send is expired (control)")
        run.set(batch_ids=[*sent, "msgbatch_later"], batches_before=len(sent))
        checks.equal(
            row()["answers_expired"], False,
            "with no batch time, the day the run was made does not date a later send",
        )
        run.set(batch_ids=sent, batches_before=0, sent_at=long_ago)
        checks.equal(refusal_of_collect(run.directory.name), ("answers_expired", 0), "and its collect is refused")
        checks.equal(row().get("claim_held"), True, "an expired run says that a claim still holds its cards")
        _release_claims()
        checks.equal(row().get("claim_held"), False, "and says that none does after the release")

    # PAST THE KEEPING TIME WITH AN ANSWER SAVED, the run is finished over it. Card 3/1 has its first answer
    # saved and its second read lost; card 3/2 has none.
    from cli import cmd_identify

    weak = cmd_identify._custom_id("3/1")
    errored = cmd_identify._custom_id("3/2")

    def first_round(cid, _params, round_no):
        if cid == errored and round_no == 1:
            return _errored()
        return _named("Pikachu", confidence="low" if cid == weak else "high")

    def no_answer() -> None:
        raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(first_round)
        client.messages.batches.during[2] = no_answer
        _press_box(client, crops=lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")])
        run = runs.latest()
        label = "an expired run with a saved answer"
        checks.equal(
            (_name_at("3/1"), _name_at("3/2"), _claimed_keys()), ("Pikachu", None, ["3/1", "3/2"]),
            f"{label}: one first answer is saved and both cards are held (control)",
        )
        checks.equal(
            (bool(run.manifest.get("read_open")), run.path(runs.IDENTIFICATIONS).is_file()), (True, True),
            f"{label}: the read is open and partly saved (control)",
        )
        # A RESTARTED SERVER holds no child handle: the marker and the command line say the collect runs.
        marker = run.directory / pipeline_routes.PID_FILE
        run.set(collect_started=long_ago)
        with _other_process(Path(run.directory)) as child:
            marker.write_text(f"{child.pid}\n")
            _hold_as(child.pid)
            seen = row()
            checks.equal(
                (seen.get("live"), seen.get("read_elsewhere")), (True, False),
                "after a restart, a collect over a partly saved run is this run's own, not a read started on the Mac",
            )
        marker.unlink()
        run.set(collect_started=None)
        used = run.manifest.get("usage")
        run.set(sent_at=long_ago)
        checks.equal((row()["answers_expired"], row()["collectable"]), (True, True), f"{label}: a collect is offered")
        with _fake_children() as children:
            try:
                status = pipeline_routes.do_run_collect(run.directory.name, {"confirm": True})[0]
            except pipeline_routes.PipelineRefusal as refused:
                status = refused.code
        checks.equal(len(children), 1, f"{label}: the server starts it, {status!r}")
        (run.directory / pipeline_routes.PID_FILE).unlink(missing_ok=True)
        fetched: list = []
        real_results = client.messages.batches.results
        client.messages.batches.results = lambda batch_id: fetched.append(batch_id) or real_results(batch_id)
        said: list = []
        outcome = _press_box(client, bare=True, extra=("--run-dir", str(run.directory)), said=said)
        text = _said_text(said)
        checks.equal(
            (outcome, fetched, len(client.messages.batches.sent)), (0, [], 2), f"{label}: it fetches and sends nothing"
        )
        checks.equal(
            (runs.latest().collected, _claimed_keys()), (True, []), f"{label}: it ends collected and holds no card"
        )
        checks.equal(runs.latest().manifest.get("usage"), used, f"{label}: and keeps the usage it had recorded")
        checks.equal(
            runs.latest().manifest.get("left_waiting"), ["3/2"],
            f"{label}: only the card with no answer goes back to waiting",
        )
        checks.ok("nothing new: no answer was fetched" in text, f"{label}: it says that nothing new was bought", text)
        checks.ok("no answer that is still kept" in text, f"{label}: and why the other card waits again", text)

    # A FORCED SEND THAT IS REFUSED TAKES NO BATCH, so an open run has none out after it.
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(first_round)
        client.messages.batches.during[2] = no_answer
        crops = lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]  # noqa: E731
        _press_box(client, crops=crops)
        run_dir = Path(runs.latest().directory)
        checks.equal(row()["phase"], "identify", "an open run with a batch out is at the read (control)")
        client.messages.batches.create_raises[3] = _create_errors()[1]
        _press_box(client, crops=crops, extra=("--run-dir", str(run_dir), "--force-resubmit"))
        checks.equal(len(client.messages.batches.sent), 3, "the forced send was tried (control)")
        checks.ok(
            row()["phase"] != "identify",
            "after a forced send that took no batch, the run does not read as a send still out",
            repr((row()["phase"], row().get("unconfirmed"), row().get("counts"))),
        )

    with isolated_home():
        _cut_off_run()
        run = runs.latest()

        def listed() -> tuple:
            said_of = row()
            return said_of.get("collectable"), said_of.get("no_card_list"), said_of.get("claim_held")

        checks.equal(listed()[:2], (True, False), "a cut-off run that recorded its cards is collectable (control)")
        submitted = run.manifest.get("submitted")
        run.set(submitted=None)
        checks.equal(listed()[:2], (True, False), "`sent_cards` alone names the cards")
        run.set(submitted=submitted, sent_cards=None)
        checks.equal(listed()[:2], (True, False), "`submitted` alone names the cards")
        run.set(submitted=None)
        checks.equal(listed(), (False, True, True), "with neither, no collect is offered and the claim is named")
        checks.equal(refusal_of_collect(run.directory.name), ("nothing_to_collect", 0), "and a collect is refused")
        _release_claims()
        checks.equal(listed(), (False, True, False), "after the release, no claim is named")

    with isolated_home(), _other_process() as other:
        _cut_off_run()
        name = runs.latest().directory.name
        checks.equal(
            (row().get("read_elsewhere"), row()["collectable"]), (False, True),
            "a claim this server wrote is no read elsewhere (control)",
        )
        _hold_as(other.pid)
        checks.equal(
            (row().get("read_elsewhere"), row()["collectable"]), (True, False),
            "while another process reads the run, it says so and offers no collect",
        )
        checks.equal(refusal_of_collect(name), ("run_still_running", 0), "and a collect is refused with no child")
        _end_uncollected(other)
        checks.equal(
            (row().get("read_elsewhere"), row()["collectable"]), (False, True),
            "once that process ends, the collect is offered again",
        )

    with isolated_home():
        _cut_off_run()
        run = runs.latest()
        run.set(unconfirmed=["3/2"], banked=list(run.batch_ids), written=["3/1"])
        checks.equal(
            (row()["collectable"], row()["answers_pending"], row()["saved_answers"]), (False, False, 1),
            "answers saved and a claim still holding an unconfirmed card: no collect, one answer saved",
        )
        checks.equal(row().get("claim_held"), True, "and the cut-off run says that a claim holds the card")
        _release_claims()
        checks.equal(row().get("claim_held"), False, "the released unconfirmed card is held by no claim")
        checks.equal(
            (row()["collectable"], row()["answers_pending"]), (True, False),
            "after the release, a collect finishes the run",
        )
        checks.equal(row()["collect_stopped"], False, "no collect was pressed, so none reads stopped (control)")
        run.set(banked=[], collect_started=long_ago)
        checks.equal(row()["collect_stopped"], True, "a collect that ended with answers unsaved reads stopped")


def check_paid_press_that_died_before_sending_reads_failed(checks: Checks) -> None:
    """A child that ends before any batch leaves a run that reads failed, with its reason, or no run."""
    from cli import __main__ as cli_entry
    from cli import cmd_identify

    marker = "t7marker-no-key-on-this-mac"

    def no_client(*_args, **_kwargs):
        raise batch.BatchError(f"could not construct the Anthropic client: {marker}")

    def row_of(directory):
        return None if not directory.is_dir() else pipeline_routes._summary(directory)

    def phase_of(row):
        return None if row is None else row["phase"]

    with isolated_home():
        _capture_cards(2)
        with _fake_children() as spawned:
            refused, _ = _press(box=3)
        checks.ok(refused is None and len(spawned) == 1, "the press starts a child (control)", repr(refused))
        child = spawned[0]
        run_dir = _run_dirs()[-1]
        with open(run_dir / "console.log", "a", encoding="utf-8") as log, quiet(), \
                mock.patch.object(batch, "_client", no_client):
            code = cmd_identify.run(
                cli_entry.build_parser().parse_args(child.argv[1:]), lambda line: log.write(f"{line}\n")
            )
        child.returncode = code or 1
        checks.ok(
            code != 0 and (not run_dir.is_dir() or not runs.open_run(run_dir).batch_ids),
            "the child died and sent nothing (control)",
        )
        row = row_of(run_dir)
        checks.ok(row is None or row["phase"] == "failed",
                  "a press that died before sending reads failed, never waiting to be read", repr(phase_of(row)))
        checks.ok(row is None or marker in str(row.get("failed_reason")), "and its row carries why, in `failed_reason`",
                  json.dumps(row))

    with isolated_home():
        _capture_cards(2)
        with _fake_children() as spawned:
            _press(box=3)
            run_dir = _run_dirs()[-1]
            checks.equal(phase_of(row_of(run_dir)), "identifying", "a child still running is reading (control)")
            spawned[0].returncode = -9  # killed: it printed and recorded nothing
            row = row_of(run_dir)
        checks.ok(row is None or row["phase"] == "failed", "a killed child's run reads failed too", repr(phase_of(row)))

    with isolated_home():
        _capture_cards(2)
        with mock.patch.object(pipeline_routes.subprocess, "Popen", side_effect=OSError("no such file")):
            try:
                refused, _ = _press(box=3)
            except OSError as exc:  # the refusal is the control, however it is raised
                refused = exc
        checks.ok(refused is not None, "a child that cannot start refuses the press (control)")
        left = [phase_of(row_of(d)) for d in _run_dirs()]
        checks.ok(all(phase == "failed" for phase in left), "and leaves no run waiting to be read", repr(left))

    with isolated_home():
        terminal = runs.create("t7-terminal-preflight")
        terminal.set(selection={"box": [3]})
        unsure = runs.create("t7-unconfirmed")
        unsure.set(started_by="app", submitted=["3/1"], unconfirmed=["3/1"])
        checks.ok(
            pipeline_routes._summary(terminal.directory)["phase"] != "failed",
            "a terminal's run that is still preparing is not failed (control)",
        )
        checks.ok(
            pipeline_routes._summary(unsure.directory)["phase"] != "failed",
            "nor is a send that got no reply: the service may hold it (control)",
        )

    with isolated_home():
        client = _cut_off_run()
        client.messages.batches.create_raises[2] = _create_errors()[1]
        _press_box(client, extra=("--run-dir", str(runs.latest().directory), "--force-resubmit"))
        checks.equal(len(client.messages.batches.sent), 2, "the forced send was tried (control)")
        row = pipeline_routes._summary(Path(runs.latest().directory))
        checks.ok(
            row["phase"] == "failed" and bool(row.get("failed_reason")),
            "a forced send that is refused reads failed with its reason",
            json.dumps([row["phase"], row.get("failed_reason")]),
        )
        checks.equal(row.get("may_be_billed"), 2, "and the paid batch it dropped is on record as maybe billed")
        checks.equal(row.get("collectable"), False, "and no collect is offered for the dropped batch")


def check_paid_second_press_is_refused_while_the_first_starts(checks: Checks) -> None:
    """The first child has written no claim yet. A press over its cards is refused at the press."""
    with isolated_home():
        _capture_cards(2)
        _capture_cards(1, box=4)
        with _fake_children() as spawned:
            first, _ = _press(box=3)
            checks.ok(first is None and len(spawned) == 1, "the first press starts (control)", repr(first))
            second, _ = _press(box=3)
            checks.equal(
                (getattr(second, "status", None), len(spawned), len(_run_dirs())),
                (HTTPStatus.CONFLICT, 1, 1),
                "a second press over the same cards is refused, with no second child and no second run",
            )
            checks.ok(
                "starting" in str(second) and "release" not in str(second),
                "a read that is only starting holds no claim, so the refusal names no release",
                str(second),
            )
            checks.ok("unlock" not in str(second), "and it names no unlock, since there is no claim to unlock", str(second))
            before = len(spawned)
            other, _ = _press(box=4)
            checks.ok(other is None and len(spawned) == before + 1, "a press over other cards starts (control)",
                      repr(other))
            for child in spawned:
                child.returncode = 1
            before = len(spawned)
            again, _ = _press(box=3)
            checks.ok(again is None and len(spawned) == before + 1,
                      "the same cards can be pressed again once the first child ended (control)", repr(again))
            for child in spawned:
                child.returncode = 1
            _claim("3/1")
            held, _ = _press(box=3)
            checks.ok("unlock" in str(held) and "release" not in str(held), "a claim that holds cards is named with its unlock",
                      str(held))


def check_paid_quote_ceiling_covers_the_retry(checks: Checks) -> None:
    """The quote's "at most" counts every send the press may make. Rates are raised so cents show the difference."""
    from decimal import Decimal

    from identify import cost, match

    def figure(lines, prefix):
        found = next((x for x in lines if x.startswith(prefix)), None)
        return None if found is None else Decimal(found.split("$")[1].split()[0])

    def quote(*extra) -> list:
        lines: list = []
        outcome = _press_box(_StubClient(_by_place()), extra=("--dry-run", *extra), said=lines)
        checks.equal(outcome, 0, f"the dry run {extra} exits 0 (control)")
        return lines

    with isolated_home():
        _capture_cards(2)
        with mock.patch.object(cost, "INPUT_PER_MTOK", Decimal(1000)), \
                mock.patch.object(cost, "OUTPUT_PER_MTOK", Decimal(5000)):
            one_send = figure(quote(), "estimated cost")
            with mock.patch.object(match, "MEASURE_MAX", 0), \
                    mock.patch.object(match, "status", lambda: {"ready": True}), \
                    mock.patch.object(match, "preflight", lambda _requests: {"can_read": 2, "unread": {}}):
                free = ("--engine", "marqo-b")
                no_retry = figure(quote(*free, "--retry-budget", "0"), "at most")
                one_retry = figure(quote(*free, "--retry-budget", "1"), "at most")
    checks.ok(one_send is not None and one_send > 0, "one send of the cards has a price (control)", repr(one_send))
    checks.ok(
        no_retry is not None and one_send <= no_retry <= one_send + Decimal("0.01"),
        "with no retry, at most is one send (control)", f"{no_retry} against {one_send}",
    )
    checks.ok(
        one_retry is not None and one_retry >= 2 * one_send,
        "with one retry, at most covers the second send too", f"{one_retry} against {one_send}",
    )


def check_run_selection_leaves_a_reused_place(checks: Checks) -> None:
    """A run names its photographs. A card shot again into a place the run used is not the run's."""
    from pipeline import selection as selection_mod

    def keys(photographs) -> list:
        out, _scanned = selection_mod.resolve(
            selection_mod.Selection(run="r"), files.home(),
            read_inventory=lambda: Store().read().inventory,
            run_keys=lambda _name: ["3/1", "3/2"], run_photos=lambda _name: photographs,
        )
        return sorted(c.key for c in out)

    with isolated_home():
        _capture_cards(2)
        taken = {photos.digest_of(photo_of(3, index).stem) for index in (1, 2)}
        checks.equal(keys(taken), ["3/1", "3/2"], "the run's own cards where they stood (control)")
        _undo_capture(2)
        _new_photo()
        checks.equal(keys(taken), ["3/1"], "a new card in a used place is not pulled into the old run")
        checks.equal(keys(None), ["3/1", "3/2"], "a run that cannot name its photographs is read by its keys (control)")
    with isolated_home():
        _cut_off_run()
        run_dir = runs.latest()
        checks.ok(not run_dir.path(runs.IDENTIFICATIONS).exists(), "no answer of this run is saved (control)")
        taken = {photos.digest_of(photo_of(3, index).stem) for index in (1, 2)}
        named = run_dir.photograph_digests()
        checks.ok(
            named is not None and taken <= named,
            "a cut-off run names the photographs it sent with no saved answer",
            repr(named),
        )


def check_card_first_made_by_the_read_keeps_its_claims(checks: Checks) -> None:
    """A card the store never held is made when its answer lands, with every claim its capture made."""
    from cli import cmd_identify
    from codes import products

    claims = {"set_hint": "SV09", "rarity_claim": ["Common"], "product": products.KEYS[0], "note": "a corner is bent"}
    with isolated_home() as home:
        caps = Path(home) / "claim-caps"
        _paid_caps(caps, [(5, 1)])
        sidecar_file = caps / "5-001.json"
        written = {**json.loads(sidecar_file.read_text("utf-8")), **claims, "variant": "normal"}
        sidecar_file.write_text(json.dumps(written), "utf-8")
        run = runs.create("t7-claims")
        with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}), \
                mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({"5/1": DUNSPARCE_PAYLOAD})):
            code, lines = _paid_press(run.directory, caps)
        card = _held_card("5/1")
        checks.ok(code == 0 and card is not None, "the read makes the card (control)", "\n".join(lines))
        want = {**claims, "metadata_finish": ["normal"], "game": "pokemon"}
        for name in master.CAPTURE_CLAIM_FIELDS:
            if name == "photo":
                continue
            got = getattr(card, name, None)
            got = list(got) if isinstance(got, (list, tuple)) else got
            checks.equal(got, want.get(name), f"the card keeps its capture's `{name}`")


def check_free_reader_keeps_the_stored_set_code(checks: Checks) -> None:
    """The free reader's answer has no set code. Saving it keeps the one a paid read stored."""
    from cli import cmd_identify

    answer = {"name": "Annie", "number": "001/024", "finish": "unknown", "confidence": "high"}

    def save(engine):
        item = cmd_identify.Item(capture=sidecar.load(photo_of(3, 1)))
        cmd_identify._attach_registry(item)
        item.identification = dict(answer)
        item.engine = engine
        with Store().write() as writable:
            wrote = cmd_identify.record_adopted(writable, item, "b")
        checks.ok(wrote, f"the {engine} answer is saved (control)")
        return _held_card("3/1").read_set_code or None

    with isolated_home():
        _capture_cards(1, game="riftbound")
        with Store().write() as writable:
            writable.inventory.record_identification(
                "3/1", name="Annie", number="001/024", printed_total="", confidence="high", set_code="OGN", run="a"
            )
        checks.equal(_held_card("3/1").read_set_code, "OGN", "a paid read stored a set code (control)")
        checks.equal(save(cache_mod.ENGINE_MATCHER), "OGN", "the free reader's answer keeps it")
        checks.equal(save(cache_mod.ENGINE_HAIKU), None, "a paid read that sees no code replaces it (control)")


def check_paid_run_already_joined_is_not_told_to_wait(checks: Checks) -> None:
    """The join at the end of a press finds the run not waiting. The press never says it waits at join."""
    from cli import cmd_identify

    def press(outcome) -> str:
        with isolated_home() as home:
            caps = Path(home) / "joined-caps"
            _paid_caps(caps, [(5, 1)])
            run = runs.create("t7-already-joined")
            with mock.patch.dict(os.environ, {}), \
                    mock.patch.object(pipeline_routes, "do_run_match", lambda _name, _payload: outcome), \
                    mock.patch.object(cmd_identify.batch, "run_batch", _paid_transport({"5/1": DUNSPARCE_PAYLOAD})):
                os.environ.pop("CI", None)
                os.environ.pop("BANCHI_HARNESS", None)
                code, lines = _paid_press(run.directory, caps)
        checks.equal(code, 0, "the press exits 0 (control)")
        return "\n".join(lines)

    text = press({"ran": False, "reason": "not_waiting"})
    checks.ok("waits at join" not in text, "a run that is not waiting for a join is not told it waits", text)
    text = press({"ran": True, "ok": False, "problem": {"code": "match_refused", "message": "no export"}})
    checks.ok("waits at join" in text, "a join that was refused still says the run waits (control)", text)


def check_join_uses_the_claims_the_card_makes_now(checks: Checks) -> None:
    """A finish or a game corrected after the answers landed, then a join: the join does what was asked."""
    from cli import __main__ as cli_entry, cmd_identify
    from harness.tests.t7 import send_markdown
    from pipeline import join as join_places

    normal, reverse = "8608459", "8608464"

    def waiting_run(payload=DUNSPARCE_PAYLOAD, *, photo: int = 0, claims=None) -> Path:
        """Two cards read and waiting at join. `photo` reads one more card instead, with that photograph.
        `claims` are what the two were captured with."""
        if photo:
            capture_server.do_capture(
                capture_payload(3, image=_jpeg_b64(photo), game="pokemon", variant="normal", set_hint="SV09")
            )
        else:
            _capture_cards(2, **(claims or {"variant": "normal", "set_hint": "SV09"}))
        client = _StubClient(lambda _cid, _params, _round: _succeeded(_message(text=json.dumps(payload))))
        with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}):
            checks.equal(_press_box(client), 0, "the paid run is read and waits at join (control)")
        return runs.latest().directory

    def join(run_dir) -> tuple:
        # A send refuses prices read before today, and an export is dated by its file time. The fixture's is
        # the checkout's, which a run over midnight Central leaves on the day before.
        export = files.runs_dir().parent / FIXTURE_EXPORT.name
        shutil.copyfile(FIXTURE_EXPORT, export)
        with quiet() as said:
            cli_entry.main(["join", str(run_dir), "--export", str(export)])
        table = run_dir / "pricing.json"
        rows = json.loads(table.read_text("utf-8"))["skus"] if table.is_file() else []
        bound = {f"{at['box']}/{at['index']}": row["sku"] for row in rows for at in row.get("positions") or []}
        return bound, said.getvalue()

    with isolated_home():
        run_dir = waiting_run()
        capture_server.do_put_card(3, 1, {"variant": "reverse_holo", "cid": cid_at(3, 1)})
        bound, text = join(run_dir)
        checks.equal(bound.get("3/2"), normal, "an uncorrected card binds as it was claimed (control)")
        checks.equal(bound.get("3/1"), reverse, "a finish corrected after the read is the one the join binds")

    with isolated_home():
        run_dir = waiting_run()
        capture_server.do_put_card(3, 1, {"game": "riftbound", "cid": cid_at(3, 1)})
        bound, text = join(run_dir)
        checks.equal(bound.get("3/2"), normal, "the card whose game stayed still joins (control)")
        checks.ok("3/1" not in bound, "a card whose game changed after the read is not joined as the old game",
                  f"{bound}\n{text}")
        checks.ok("join again" not in text.lower(), "and nothing promises that joining again will work", text)

    # A correction AFTER a join bound the card.
    def joined_then_corrected(index: int, *, listing=None, bound_by=None, first=()):
        """Join both cards, set the SKU's listing or the card's binder, correct `index`. -> its SKU after."""
        run_dir = waiting_run()
        join(run_dir)
        key = f"3/{index}"
        for other in first:
            capture_server.do_put_card(3, other, {"variant": "reverse_holo", "cid": cid_at(3, other)})
        with Store().write() as snapshot:
            if listing is not None:
                snapshot.inventory.listings[normal] = master.Listing(sku=normal, **listing)
            if bound_by is not None:
                snapshot.inventory.cards[key].bound_by = bound_by
        card = _held_card(key)
        checks.equal(
            (card.sku, card.bound_by), (normal, bound_by or "join"), f"{key} is bound before the correction (control)"
        )
        capture_server.do_put_card(3, index, {"variant": "reverse_holo", "cid": cid_at(3, index)})
        return _held_card(key).sku

    with isolated_home():
        checks.equal(joined_then_corrected(1), None, "a finish corrected after a join drops the listing it bound")
    with isolated_home():
        checks.equal(joined_then_corrected(1, bound_by="answer"), normal, "a listing a person chose stays")
    with isolated_home():
        checks.equal(
            joined_then_corrected(1, listing={"pushed": 2}), normal,
            "two copies sent and one other on hand: the corrected card keeps its listing",
        )
    with isolated_home():
        checks.equal(
            joined_then_corrected(1, listing={"pushed": 1, "live": 1}), None,
            "one copy sent and now live is counted once, so the other card covers it",
        )
    with isolated_home():
        checks.equal(
            joined_then_corrected(2, first=(1,), listing={"live": 1, "sold_here": 1}), None,
            "a live copy that was sold here is no longer out",
        )

    # A CLAIM THAT AGREES WITH THE PRODUCT LEAVES IT. The product is SV09's Common Dunsparce in Normal.
    for label, claim in (
        ("the product's own rarity", {"rarity_claim": ["Common"]}),
        ("finishes that hold the product's own", {"variant": ["normal", "reverse_holo"]}),
        ("the product's own set, spelled in full", {"set_hint": "SV09: Journey Together"}),
        ("a colon side of its set that no other set holds", {"set_hint": "Journey Together"}),
        ("a bare prefix of its set", {"set_hint": "Journey"}),
        ("its block's code", {"set_hint": "SV"}),
    ):
        with isolated_home():
            join(waiting_run())
            done = capture_server.do_put_box_claims(3, claim)
            checks.equal(done.get("applied"), 2, f"Set claims with {label}: both claims moved (control)")
            checks.equal(
                [_held_card(f"3/{i}").sku for i in (1, 2)], [normal, normal],
                f"Set claims with {label}: no card loses its product",
            )
    # ANOTHER SET DROPS IT, also where the hint is part of the product's set name. `held` is a second set the
    # store knows for the game, in the SKU table or in a saved export alone.
    for label, claim, held in (
        ("another rarity", {"rarity_claim": ["Rare"]}, None),
        ("another set", {"set_hint": "SV08"}, None),
        ("a colon side the SKU table holds as its own set", {"set_hint": "Journey Together"}, ("table", "Journey Together")),
        ("a colon side a saved export holds as its own set", {"set_hint": "SV09"}, ("export", "SV09")),
    ):
        with isolated_home():
            run_dir = waiting_run()
            if held is not None and held[0] == "export":
                # The cards are hinted elsewhere first, so that the claim below changes them.
                for i in (1, 2):
                    capture_server.do_put_card(3, i, {"set_hint": "Journey Together", "cid": cid_at(3, i)})
            join(run_dir)
            checks.equal(
                [_held_card(f"3/{i}").sku for i in (1, 2)], [normal, normal],
                f"Set claims with {label}: each card is bound before the claim (control)",
            )
            if held is not None and held[0] == "table":
                with Store().write() as snapshot:
                    snapshot.skus.entries["1"] = snapshot.skus.entries[normal]._replace(set_name=held[1])
            elif held is not None:
                saved = setnames._export_dir("pokemon")
                saved.mkdir(parents=True, exist_ok=True)
                source = tcgcsv.read_export(FIXTURE_EXPORT)
                row = {**source.by_sku()[normal], "Set Name": held[1]}
                tcgcsv.write_csv(saved / "other.csv", source.header, [row])
            read, completed = [], []
            select, resolve_hint = store_rows.Rows.select, setnames.resolve_for_game

            def counted_select(table, columns, _select=select, _read=read, **equals):
                _read.extend(["set names"] if tuple(columns) == ("set_name",) else [])
                return _select(table, columns, **equals)

            def counted_resolve(hint, game, _resolve=resolve_hint, _completed=completed):
                _completed.append(hint)
                return _resolve(hint, game)

            with mock.patch.object(store_rows.Rows, "select", counted_select), \
                    mock.patch.object(setnames, "resolve_for_game", counted_resolve):
                capture_server.do_put_box_claims(3, claim)
            checks.equal(
                len(read), 1 if "set_hint" in claim else 0,
                f"Set claims with {label}: two cards, and the SKU table's sets are read once, for a hint alone",
            )
            checks.equal(
                len(completed), 1 if "set_hint" in claim else 0,
                f"Set claims with {label}: two cards, and a typed set is completed once",
            )
            checks.equal(
                [_held_card(f"3/{i}").sku for i in (1, 2)], [None, None],
                f"Set claims with {label}: each card loses its product",
            )

    # A BLOCK'S CODE STANDS FOR EACH SET OF ITS BLOCK, as it does in a join.
    with isolated_home():
        join(waiting_run())
        row = Store().read().skus.entries[normal]
    for code, name in (("SWSH", "SWSH10: Astral Radiance"), ("ME", "ME01: Mega Evolution")):
        checks.ok(
            not claims_disagree(
                SimpleNamespace(game="pokemon", set_hint=code), row._replace(set_name=name), {"set_hint"}, [name]
            ),
            f"the block hint {code} agrees with a product of {name}",
        )

    # A CARD THAT LOSES ITS PRODUCT STANDS ON A LIST, in Review or on its run, until the press that ends it.
    def listed(run_dir) -> bool:
        detail = pipeline_routes.do_pipeline_run(run_dir.name)
        for raw in ("console", "manifest", "files", "path", "capture_dir"):
            detail.pop(raw, None)
        return _names_place(capture_server.do_queues(), 3, 1) or _names_place(detail, 3, 1)

    with isolated_home():
        run_dir = waiting_run()
        join(run_dir)
        checks.ok(not listed(run_dir), "a joined card stands on no list (control)")
        capture_server.do_put_card(3, 1, {"variant": "reverse_holo", "cid": cid_at(3, 1)})
        checks.equal(_held_card("3/1").sku, None, "the corrected card lost its product (control)")
        checks.ok(listed(run_dir), "a card that lost its product is named in Review or on its run")
        _bound, text = join(run_dir)
        checks.equal(_held_card("3/1").sku, reverse, "Join again gives it the product of the new finish (control)")
        checks.ok(not listed(run_dir), "and it then stands on no list", text)

    # A LISTING THAT THE NEW CLAIM DISAGREES WITH IS NOT GIVEN BACK, by a join, a send or a queue refresh.
    # SV09 holds one Dunsparce 120/159, so the join can find it whatever the set hint or rarity says.
    def open_question(key: str) -> list:
        return [e for e in capture_server.do_queues()["review"] if f"{e['box']}/{e['index']}" == key]

    def reasons(key: str) -> list:
        return [e["reason"] for e in open_question(key)]

    def in_review(run_dir) -> object:
        """The worklist's row for a loaded batch: how many of its cards Review holds off a send."""
        rows = pipeline_routes.do_pipeline_worklist([run_dir.name])["runs"]
        return next(r for r in rows if r["run"] == run_dir.name).get("in_review")

    def on_page(run_dir) -> object:
        """The same figure on the batch's own page."""
        return pipeline_routes.do_pipeline_run(run_dir.name).get("in_review")

    def worklisted(run_dir) -> list:
        """The places the worklist's rows of this batch hold."""
        work = pipeline_routes.do_pipeline_worklist([run_dir.name])
        return sorted(f"{at['box']}/{at['index']}" for row in work["skus"] for at in row.get("positions") or [])

    def answer() -> None:
        capture_server.do_review_stand_down(3, 1, {"reason": "not_listing", "cid": cid_at(3, 1)})

    def claim(body: dict) -> None:
        capture_server.do_put_card(3, 1, {**body, "cid": cid_at(3, 1)})

    def send(run_dir) -> tuple:
        with quiet() as said:
            code = cli_entry.main(["emit", str(run_dir)])
        return code, said.getvalue()

    for label, wrong in (("another set", {"set_hint": "SV08"}), ("another rarity", {"rarity_claim": ["Rare"]})):
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            claim(wrong)
            checks.equal(_held_card("3/1").sku, None, f"{label}: the card lost its product (control)")
            checks.equal(in_review(run_dir), 1, f"{label}: the worklist counts the question a claim opened, with no join")
            checks.equal(on_page(run_dir), 1, f"{label}: and the batch's own page says the same number")
            polled = next(r for r in pipeline_routes.do_pipeline_runs()["runs"] if r["run"] == run_dir.name)
            checks.equal(
                sorted({"in_review", "in_review_unjoined"} & set(polled)), [],
                f"{label}: the polled run list carries no Review count",
            )
            listing = (open_question("3/1") or [{}])[0].get("listing_off") or {}
            checks.equal(
                (listing.get("set"), listing.get("rarity"), listing.get("condition")),
                ("SV09: Journey Together", "Common", "Near Mint"),
                f"{label}: Review is told which listing came off",
            )
            checks.equal(
                (open_question("3/1") or [{}])[0].get("claim_beside_game"), True,
                f"{label}: and that a claim other than the game changed",
            )
            checks.equal(
                worklisted(run_dir), ["3/2"],
                f"{label}: the worklist's rows leave out a card whose claim agrees with no listing the match gives it",
            )
            _code, text = send(run_dir)
            checks.equal(_held_card("3/1").sku, None, f"{label}: a send before a join does not give it back")
            checks.ok("waits in Review" in text, f"{label}: and it says that the card already waits in Review", text)
            _bound, text = join(run_dir)
            checks.equal(_held_card("3/1").sku, None, f"{label}: a join does not give it back")
            asked = (open_question("3/1") or [{}])[0]
            checks.equal(
                (asked.get("reason"), asked.get("candidates")), ("claim_changed", []),
                f"{label}: it stays in Review with no row offered",
            )
            checks.equal(in_review(run_dir), 1, f"{label}: it still counts after the join")
            with quiet() as said:
                code = cli_entry.main(["queue", "refresh", "--write"])
            checks.equal(code, 0, f"{label}: the queue refresh runs (control)")
            checks.equal(
                (_held_card("3/1").sku, reasons("3/1")), (None, ["claim_changed"]),
                f"{label}: a queue refresh leaves it in Review",
            )
            code, text = send(run_dir)
            checks.ok(
                (code, _held_card("3/1").sku) == (0, None),
                f"{label}: after the join a send goes through and leaves the card out", f"{code}: {text}",
            )
            answer()
            checks.equal((reasons("3/1"), in_review(run_dir)), ([], 0), f"{label}: an answered question is not counted")
            checks.equal(on_page(run_dir), 0, f"{label}: nor on the batch's own page")

    # A CHANGED GAME ALONE IS NOT SAID TO BE ANOTHER CLAIM: that question already speaks of the game.
    with isolated_home():
        run_dir = waiting_run()
        join(run_dir)
        claim({"game": "riftbound"})
        asked = (open_question("3/1") or [{}])[0]
        checks.ok(
            _held_card("3/1").sku is None and "listing_off" in asked,
            "a changed game: the listing comes off and Review is told of it (control)", repr(asked),
        )
        checks.ok("claim_beside_game" not in asked, "a changed game alone: no other claim is said to have changed")
        checks.equal(
            worklisted(run_dir), ["3/2"],
            "a changed game: the worklist's rows leave out the card whose saved read is for the old game",
        )

    # AN EMPTIED CLAIM TAKES THE LISTING OFF TOO, since the join chose the product under it. The next join matches
    # by the ladder, and a send in between lists nothing for the card.
    with isolated_home():
        join(waiting_run(claims={"set_hint": "SV09"}))
        by_ladder = _held_card("3/1").sku
    checks.ok(by_ladder not in (None, reverse), "with no finish claim the ladder gives another finish (control)")
    for label, made, emptied, after in (
        ("an emptied finish", {"variant": "reverse_holo"}, {"variant": None}, by_ladder),
        ("an emptied set hint", {}, {"set_hint": None}, normal),
        ("an emptied rarity", {"rarity_claim": ["Common"]}, {"rarity_claim": None}, normal),
    ):
        with isolated_home():
            run_dir = waiting_run()
            if made:
                claim(made)
            join(run_dir)
            checks.ok(_held_card("3/1").sku is not None, f"{label}: a join bound the card (control)")
            claim(emptied)
            checks.equal(_held_card("3/1").sku, None, f"{label}: the listing comes off")
            checks.equal(in_review(run_dir), 1, f"{label}: the worklist counts the card")
            _code, text = send(run_dir)
            checks.ok(_held_card("3/1").sku is None, f"{label}: a send before a join does not list it", text)
            checks.ok(
                "matches it by its claims as they are now" in text,
                f"{label}: and the refusal says what the join does with it", text,
            )
            _bound, text = join(run_dir)
            checks.ok(_held_card("3/1").sku == after, f"{label}: the next join matches by the ladder", text)

    # A SEND OF SEVERAL RUNS refuses none of them for that card: it leaves the card out until a join.
    with isolated_home():
        first = waiting_run()
        claim({"variant": "reverse_holo"})
        join(first)
        second = waiting_run(photo=99)
        join(second)
        # Card 3/3 was captured after the first batch was read, so only the second batch holds it.
        capture_server.do_put_card(3, 3, {"variant": "reverse_holo", "cid": cid_at(3, 3)})
        checks.equal(
            (in_review(first), in_review(second)), (0, 1), "several runs: a card of another batch is not counted"
        )
        claim({"variant": None})
        checks.equal(_held_card("3/1").sku, None, "several runs: the listing comes off (control)")
        # Both batches read card 3/1, and only the second holds 3/3.
        work = pipeline_routes.do_pipeline_worklist([first.name, second.name])
        checks.equal(
            sorted(row["in_review"] for row in work["runs"]), [1, 2],
            "several runs: each batch counts the shared card (control)",
        )
        checks.equal(work.get("in_review"), 2, "several runs: the loaded batches together count each card once")
        with quiet() as said:
            code = cli_entry.main(["emit", str(first), str(second)])
        checks.equal(code, 0, "several runs: the send goes through (control)")
        checks.equal(
            _held_card("3/1").sku, None, "several runs: a send before a join leaves the emptied card out"
        )
        place = join_places.said_place(Store().read().inventory, 3, 1)
        checks.ok(
            any(line.startswith("not sent") and place in line for line in said.getvalue().splitlines()),
            "several runs: and the send names the card it left out", said.getvalue(),
        )

    # THE SAME SEND FROM THE SCREEN: the receipt names that card.
    with send_markdown.send_portal() as portal, send_markdown.synced_home():
        first = waiting_run()
        claim({"variant": "reverse_holo"})
        join(first)
        second = waiting_run(photo=99)
        join(second)
        claim({"variant": None})
        portal["live"] = _live_export_bytes({normal: 0})
        place = join_places.said_place(Store().read().inventory, 3, 1)
        sent = send_routes.do_send({"runs": [first.name, second.name], "confirm": True})
        checks.equal(
            (sent.get("send") or {}).get("unjoined"), [place],
            "several runs from the screen: the receipt names the card that waits for a join",
        )
        checks.equal(
            (sent.get("send") or {}).get("unjoined_batches"),
            [{
                "run": second.name, "places": [place], "keys": ["3/1"], "more": 0,
                "created_at": runs.open_run(second).manifest.get("created_at"),
            }],
            "and the batch whose Join Again press the receipt offers: the newest that holds the card",
        )

    # A DISPUTED NAME HOLDS A LISTED CARD OFF A SEND, so the run list counts it.
    with isolated_home():
        run_dir = waiting_run()
        join(run_dir)
        with Store().write() as snapshot:
            disputed = resolve.claim_changed_entry(snapshot.inventory.cards["3/1"])
            disputed.reason = routing.NAME_DISPUTED
            disputed.read = {"name": "Pikachu", "number": "025", "printed_total": "159"}
            snapshot.review.upsert(disputed)
        checks.equal(_held_card("3/1").sku, normal, "the card with a disputed name keeps its listing (control)")
        checks.equal(in_review(run_dir), 1, "a disputed name: the listed card counts as held by Review")

    # A WARNING THAT NO JOIN ASKS STAYS THE CARD'S QUESTION through a claim, a join, a refresh and a send.
    def warn(reason: str) -> None:
        with Store().write() as snapshot:
            warning = resolve.claim_changed_entry(snapshot.inventory.cards["3/1"])
            warning.reason = reason
            warning.read = {"name": "Pikachu", "number": "025", "printed_total": "159"}
            snapshot.review.upsert(warning)

    def says_off(key: str) -> bool:
        return any("listing_off" in entry for entry in open_question(key))

    for reason in (routing.LISTING_DISPUTED, routing.FREE_READER_DISAGREES):
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            warn(reason)
            checks.equal(reasons("3/1"), [reason], f"{reason}: the warning is open (control)")
            checks.equal(in_review(run_dir), 0, f"{reason}: a warning on a listed card does not hold it off a send")
            claim({"variant": "reverse_holo"})
            checks.equal(_held_card("3/1").sku, None, f"{reason}: the card lost its product (control)")
            checks.equal(reasons("3/1"), [reason], f"{reason}: the question still stands after the correction")
            checks.ok(says_off("3/1"), f"{reason}: Review says that a claim took the listing off")
            checks.equal(
                (open_question("3/1") or [{}])[0].get("claim_beside_game"), True,
                f"{reason}: and that the finish, not the game alone, changed",
            )
            _bound, text = join(run_dir)
            checks.equal(_held_card("3/1").sku, reverse, f"{reason}: a join gives the listing that agrees (control)")
            checks.equal(reasons("3/1"), [reason], f"{reason}: the question still stands after that join")
            checks.ok(not says_off("3/1"), f"{reason}: a card with a listing is not said to have none")
            with quiet() as said:
                cli_entry.main(["queue", "refresh", "--write"])
            checks.equal(reasons("3/1"), [reason], f"{reason}: a queue refresh leaves it")
            _code, text = send(run_dir)
            checks.equal(reasons("3/1"), [reason], f"{reason}: a send leaves it")

    # A NEW PHOTOGRAPH ENDS WHAT A CLAIM SAID OF THE OLD ONE.
    for label, reason in (("the claim's own question", None), ("a disputed listing", routing.LISTING_DISPUTED)):
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            if reason is not None:
                warn(reason)
            claim({"set_hint": "SV08"})
            checks.ok(says_off("3/1"), f"{label}: the claim's note is there before the re-shoot (control)")
            capture_server.do_reshoot(
                3, 1, {"image": _jpeg_b64(99), "capture_id": "t7-claim-mark", "cid": cid_at(3, 1)}
            )
            checks.equal(
                (reasons("3/1"), says_off("3/1")), ([] if reason is None else [reason], False),
                f"{label}: a re-shoot drops what the claim said",
            )

    # A SECOND CORRECTION ADDS ITS CLAIMS TO THE FIRST ONE'S, and claims that agree end it.
    with isolated_home():
        run_dir = waiting_run()
        join(run_dir)
        claim({"set_hint": "SV08"})
        claim({"rarity_claim": ["Rare"]})
        claim({"set_hint": "SV09"})
        join(run_dir)
        checks.equal(_held_card("3/1").sku, None, "the set put right, the wrong rarity still keeps the listing off")
        claim({"rarity_claim": ["Common"]})
        join(run_dir)
        checks.equal(_held_card("3/1").sku, normal, "with both claims agreeing, a join gives the product (control)")

    # A QUESTION THAT A PERSON CLOSED EARLIER OPENS AGAIN, save on a card that is stood down.
    for label, stood in (("a closed question", None), ("a stood-down card", "not_listing")):
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            with Store().write() as snapshot:
                snapshot.review.upsert(resolve.claim_changed_entry(snapshot.inventory.cards["3/1"]))
                closed = snapshot.review.entries["3/1"]
                closed.cleared_by_human, closed.stood_down = True, stood
                snapshot.review.entries["3/1"] = closed
            checks.equal(reasons("3/1"), [], f"{label}: no open question before the correction (control)")
            claim({"set_hint": "SV08"})
            checks.equal(_held_card("3/1").sku, None, f"{label}: the card lost its product (control)")
            if stood is None:
                checks.equal(reasons("3/1"), ["claim_changed"], f"{label}: the card stands in Review again")
                continue
            checks.equal(
                (reasons("3/1"), _marked_stood_down(3)), ([], ["3/1"]), f"{label}: it stays stood down (control)"
            )
            capture_server.do_review_stand_down(3, 1, {"undo": True, "cid": cid_at(3, 1)})
            join(run_dir)
            checks.equal(_held_card("3/1").sku, None, f"{label}: brought back, a join does not give the listing back")

    # A SEND THAT WOULD MATCH THE NEW CLAIM TAKES NO COPY BEFORE A JOIN, since no screen has shown that
    # listing: a send of one run is refused, and a send of two leaves the card out.
    for label, count in (("a send of one run", 1), ("a send of two runs", 2)):
        with isolated_home():
            sent = []
            for at in range(count):
                sent.append(waiting_run(photo=99 if at else 0))
                join(sent[-1])
            capture_server.do_put_card(3, 1, {"variant": "reverse_holo", "cid": cid_at(3, 1)})
            checks.ok(listed(sent[0]), f"{label}: the corrected card is on a list before it (control)")
            checks.ok(
                not any("3/1" in worklisted(run_dir) for run_dir in sent),
                f"{label}: the worklist's rows leave out a card the send would match to another listing",
            )
            with quiet() as said:
                code = cli_entry.main(["emit", *map(str, sent)])
            checks.equal(_held_card("3/1").sku, None, f"{label}: the send gives the card no listing unseen")
            checks.ok("Join Again" in said.getvalue(), f"{label}: and it names the press that does", said.getvalue())
            checks.equal(code == 0, count > 1, f"{label}: one run is refused, two runs send without the card")
            checks.ok(listed(sent[0]), f"{label}: the card still stands on a list", said.getvalue())
            _bound, text = join(sent[0])
            checks.equal(_held_card("3/1").sku, reverse, f"{label}: Join Again gives it the new finish (control)")

    # A BATCH READ FROM THE STORE, with one card's game corrected and then every card's. Join Again joins it,
    # the card goes to Review, and the fetch asks no export for the old answer's game.
    riftbound_export = Path(FIXTURE_EXPORT).parent / "riftbound_export_untouched.csv"
    for label, corrected, body, waits in (
        ("one card's game corrected", ["3/1"], Path(FIXTURE_EXPORT), ["3/2"]),
        ("every card's game corrected", ["3/1", "3/2"], riftbound_export, []),
    ):
        label = f"a store-read batch, {label}"
        with isolated_home(), _stand_in_portal(body=body.read_bytes()):
            _capture_cards(2, variant="normal", set_hint="SV09")
            with Store().write() as snapshot:
                for key in ("3/1", "3/2"):
                    snapshot.inventory.record_identification(
                        key, name="Dunsparce", number="120", printed_total="159", confidence="high",
                        run="t7-sweep", detected_finish="normal",
                    )
                    snapshot.cache.put(key, dict(DUNSPARCE_PAYLOAD), f"digest-{key}", "t7", game="pokemon")
            command(checks, "join", "--keys", "3/1,3/2", "--export", str(FIXTURE_EXPORT))
            run_dir = runs.latest()
            checks.ok(
                run_dir.store_backed and _held_card("3/1").sku == normal,
                f"{label}: the batch is read from the store and its cards are bound (control)",
            )
            for key in corrected:
                capture_server.do_put_card(3, int(key[-1]), {"game": "riftbound", "cid": cid_at(3, int(key[-1]))})
            try:
                pipeline_routes.do_pipeline_export(run_dir.name, {})
                refused = None
            except pipeline_routes.PipelineRefusal as caught:
                refused = f"{caught.code}: {caught}"
            checks.equal(refused, None, f"{label}: the fetch with no game named is not refused")
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            thread = _spawn_server(httpd)
            try:
                status, raw, _ = request(
                    httpd.server_address[1], "POST", f"/pipeline/runs/{run_dir.name}/join",
                    payload={"cards": ["3/1", "3/2"]},
                )
            finally:
                httpd.shutdown()
                thread.join(timeout=5)
            pressed = json.loads(raw or b"{}")
            checks.equal((status, pressed.get("ok")), (200, True), f"{label}: Join Again joins: {raw[-600:]!r}")
            checks.equal(pressed.get("matched"), waits, f"{label}: it answers which named card has a listing")
            checks.equal(
                [
                    entry["reason"] for entry in capture_server.do_queues()["review"]
                    if f"{entry['box']}/{entry['index']}" in corrected
                ],
                ["game_changed"] * len(corrected),
                f"{label}: each corrected card stands in Review for its game",
            )

    # AN ANSWER READ UNDER THE OLD GAME goes to Review, so a weak one buys no second read.
    weak = cmd_identify._custom_id("3/1")

    def weak_first(cid, *_rest):
        return _named("Pikachu", confidence="low" if cid == weak else "high")

    for label, changed, sends in (("the game stayed (control)", False, 2), ("the game changed", True, 1)):
        with isolated_home():
            _capture_cards(2)
            client = _StubClient(weak_first)
            client.messages.batches.during[1] = _drop_the_line
            crops = {"crops": lambda _item, _say: [batch.Attachment(media_type="image/jpeg", data_b64="QUJD")]}
            with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}):
                _press_box(client, **crops)
                if changed:
                    capture_server.do_put_card(3, 1, {"game": "riftbound", "cid": cid_at(3, 1)})
                # A resume that names the box buys retries. A collect buys none.
                _press_box(client, extra=("--run-dir", str(runs.latest().directory)), **crops)
            checks.equal(len(client.messages.batches.sent), sends, f"{label}: batches sent for a weak answer")

    # A GAME THAT CHANGES WHILE THE READ IS OUT: the answer is the old game's, so the card goes to Review.
    with isolated_home():
        _capture_cards(2, variant="normal", set_hint="SV09")
        client = _StubClient(lambda _cid, _params, _round: _succeeded(_message(text=json.dumps(DUNSPARCE_PAYLOAD))))
        client.messages.batches.during[1] = _drop_the_line
        with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}):
            _press_box(client)
            capture_server.do_put_card(3, 1, {"game": "riftbound", "cid": cid_at(3, 1)})
            checks.equal(
                _press_box(client, bare=True, extra=("--run-dir", str(runs.latest().directory))), 0,
                "the run is collected after the game was corrected (control)",
            )
        row = _saved_rows().get("3/1") or {}
        checks.ok(
            not (row.get("identification") and row.get("game") == "riftbound"),
            "the collect does not record the old game's answer as the new game's", repr(row),
        )
        bound, text = join(runs.latest().directory)
        checks.equal(bound.get("3/2"), normal, "the card whose game stayed joins, with no export for the new game")
        checks.ok("3/1" not in bound and _held_card("3/1").sku is None, "the corrected card is bound to nothing", text)
        review = capture_server.do_queues()["review"]
        checks.ok(_names_place(review, 3, 1), "and it stands in Review", text)
        checks.equal(
            [entry["reason"] for entry in review if (entry["box"], entry["index"]) == (3, 1)], ["game_changed"],
            "its Review question says the game changed, not that the read failed",
        )

    # THE MARK `join` DOES NOT SAY THAT NOBODY CHOSE THE LISTING: a later join writes over the mark of an answer,
    # so the history is asked. By the card route and by the box route, on the box's second card.
    both = ["normal", "reverse_holo"]

    def claim_corrected(route: str, variant, key: str = "3/2") -> int:
        """Correct the finish claim of the card at `key` by `route`. -> the cards that wait for Join Again."""
        box, index = (int(part) for part in key.split("/"))
        if route == "card":
            return capture_server.do_put_card(box, index, {"variant": variant, "cid": cid_at(box, index)})["join_again"]
        body = {"indices": [index], "variant": variant, "cid": [cid_at(box, index)]}
        return capture_server.do_put_box_claims(box, body)["join_again"]

    def asked_about(index: int = 2) -> None:
        """An open question on a card of box 3 that offers both listings of the card."""
        skus = Store().read().skus.entries
        rows = [{**CANDIDATES[0], "sku": sku, "condition": skus[sku].condition} for sku in (normal, reverse)]
        with Store().write() as snapshot:
            snapshot.review.upsert(entry(3, index, candidates=rows))

    def answered_with(sku: str, index: int = 2) -> None:
        asked_about(index)
        condition = Store().read().skus.entries[sku].condition
        capture_server.do_review_answer(3, index, {"sku": sku, "condition": condition, "cid": cid_at(3, index)})

    def a_join_marks_it(sku: str) -> None:
        with Store().write() as snapshot:
            snapshot.inventory.bind_sku(
                "3/2", sku, bound_by="join", skus=snapshot.skus, number_strategy=_STRATEGY_BY_GAME["pokemon"]
            )

    def correct_answer(payload: dict) -> None:
        capture_server.do_correct_answer(3, 2, {**payload, "cid": cid_at(3, 2)})

    def correction_taken_back() -> None:
        answered_with(normal)
        correct_answer({"sku": reverse})
        correct_answer({"undo": True})

    def answer_taken_back() -> None:
        answered_with(normal)
        capture_server.do_review_answer(3, 2, {"undo": True, "cid": cid_at(3, 2)})

    def move_to_box_5(key: str) -> str:
        """Move the card at `key` to the back of a box 5 that holds one card. -> where it stands."""
        box, index = (int(part) for part in key.split("/"))
        cid = cid_at(box, index)
        capture_server.do_capture(capture_payload(5, image=_jpeg_b64(99), game="pokemon"))
        capture_server.do_move_card(box, index, {"cid": cid, "to_box": 5, **back_of(5)})
        return _key_of(cid)

    def card_ahead_removed() -> str:
        """3/1 is removed, so the card at 3/2 slides to 3/1. -> where it stands."""
        cid = cid_at(3, 2)
        capture_server.do_remove_card(3, 1, {"cid": cid_at(3, 1)})
        return _key_of(cid)

    def moved_then_undone() -> str:
        cid = cid_at(3, 2)
        move_to_box_5("3/2")
        capture_server.do_move_card(3, 2, {"cid": cid, "undo": True})
        return _key_of(cid)

    for route in ("card", "box"):
        # Where the listing goes, the corrected claim's question takes the open one's place, and Join Again
        # takes the card up.
        for label, act, chosen, after_sku, after_waits in (
            ("he answered with the same listing: it stays", lambda: answered_with(normal), normal, normal, 0),
            ("he corrected the listing: it stays", lambda: correct_answer({"sku": reverse}), reverse, reverse, 0),
            ("he took a correction of his answer back: it stays", correction_taken_back, normal, normal, 0),
            ("he took his answer back: it goes", answer_taken_back, normal, None, 1),
        ):
            with isolated_home():
                run_dir = waiting_run()
                join(run_dir)
                act()
                a_join_marks_it(chosen)
                waits = claim_corrected(route, "reverse_holo")
                checks.equal(
                    (_held_card("3/2").sku, waits), (after_sku, after_waits),
                    f"by the {route} route, the listing he chose, after {label}, and the Join Again count",
                )

        # THE CHOICE GOES WITH THE CARD: its history lines stay under the positions that it has left.
        for label, move, lands in (
            ("a card ahead of it was removed", card_ahead_removed, "3/1"),
            ("it was moved to another box", lambda: move_to_box_5("3/2"), "5/2"),
            ("its move was undone", moved_then_undone, "3/2"),
            ("it slid and was then moved", lambda: move_to_box_5(card_ahead_removed()), "5/2"),
        ):
            with isolated_home():
                run_dir = waiting_run()
                join(run_dir)
                answered_with(normal)
                a_join_marks_it(normal)
                key = move()
                checks.equal(key, lands, f"by the {route} route, {label}, so it stands at {lands} (control)")
                waits = claim_corrected(route, "reverse_holo", key)
                checks.equal(
                    (_held_card(key).sku, waits), (normal, 0),
                    f"by the {route} route, the listing he chose stays after {label}",
                )

        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            answered_with(normal, index=1)
            card_ahead_removed()
            waits = claim_corrected(route, "reverse_holo", "3/1")
            checks.equal(
                (_held_card("3/1").sku, waits), (None, 1),
                f"by the {route} route, a card that slid into a place takes no choice of the card removed from it",
            )

        # A GAME WITH NO CATALOG: a join holds the card out, so no press gives it a product and no count holds it.
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            checks.equal(_held_card("3/1").sku, normal, f"by the {route} route, the join bound the card (control)")
            if route == "card":
                said = capture_server.do_put_card(3, 1, {"game": "misc", "cid": cid_at(3, 1)})
            else:
                said = capture_server.do_put_box_claims(3, {"indices": [1], "game": "misc", "cid": [cid_at(3, 1)]})
            moved = _held_card("3/1")
            checks.equal((moved.game, moved.sku), ("misc", None), f"by the {route} route, it is now misc with no product (control)")

            def row_count(run_dir=run_dir) -> int:
                return pipeline_routes._summary(run_dir, pipeline_routes._box_names()).get("join_again")

            checks.equal(
                (said["join_again"], row_count()), (0, 0),
                f"by the {route} route, a card corrected to a game with no catalog is in no Join Again count",
            )
            checks.equal(
                (claim_corrected(route, "reverse_holo"), row_count()), (1, 1),
                f"by the {route} route, a card of a catalogued game beside it still counts",
            )

        # THE RECEIPT SAYS THE NUMBER OF THE RUN'S ROW, a card left waiting by an earlier correction too.
        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            first = claim_corrected(route, "reverse_holo", "3/1")
            checks.equal(first, 1, f"by the {route} route, one corrected card waits (control)")
            checks.equal(
                claim_corrected(route, "reverse_holo"), 2,
                f"by the {route} route, the next receipt counts the card already waiting too",
            )
            checks.equal(
                claim_corrected(route, "normal", "3/1"), 0,
                f"by the {route} route, a correction that leaves no further card waiting says nothing",
            )

        with isolated_home():
            # A product that went with its question left closed: no correction can drop that question now.
            run_dir = waiting_run({**DUNSPARCE_PAYLOAD, "finish": "unknown"})
            claim_corrected(route, both)
            join(run_dir)
            condition = Store().read().skus.entries[reverse].condition
            capture_server.do_review_answer(3, 2, {"sku": reverse, "condition": condition, "cid": cid_at(3, 2)})
            with Store().write() as snapshot:
                snapshot.inventory.keep_identity_as_read("3/2")
                snapshot.inventory.unbind_sku("3/2", skus=snapshot.skus, sku=None, bound_by=None)

            def row_waits(run_dir=run_dir) -> int:
                return pipeline_routes._summary(run_dir, pipeline_routes._box_names()).get("join_again")

            closed = Store().read().review.entries.get("3/2")
            checks.equal(
                (_held_card("3/2").sku, closed is not None and closed.cleared_by_human, row_waits()),
                (None, True, 1),
                f"by the {route} route, a card with no product and a closed question waits for Join Again (control)",
            )
            join(run_dir)
            back = Store().read().review.entries.get("3/2")
            checks.equal(
                None if back is None else (back.cleared_by_human, sorted(row["sku"] for row in back.candidates)),
                (False, sorted([normal, reverse])),
                f"by the {route} route, the join asks about that card again",
            )
            checks.equal(row_waits(), 0, f"by the {route} route, and the Join Again count clears")
            checks.ok(
                any(e.get("event") == "unanswered" and e.get("position") == "3/2" for e in Store().history()),
                f"by the {route} route, and the history takes the old answer back",
            )

        # HE ANSWERED WITH ONE LISTING AND A JOIN BOUND ANOTHER. His answer does not hold the join's listing: a
        # claim that disagrees with it takes it off, and one that agrees leaves it and his answer.
        with isolated_home():
            run_dir = waiting_run({**DUNSPARCE_PAYLOAD, "finish": "unknown"})
            join(run_dir)
            answered_with(reverse)
            a_join_marks_it(normal)
            waits = claim_corrected(route, both)
            kept = Store().read().review.entries.get("3/2")
            checks.equal(
                (_held_card("3/2").sku, waits, kept is not None and kept.cleared_by_human), (normal, 0, True),
                f"by the {route} route, a claim that agrees with the join's listing leaves it and the answer",
            )
            waits = claim_corrected(route, "reverse_holo")
            asked = Store().read().review.entries.get("3/2")
            checks.equal(
                (_held_card("3/2").sku, waits), (None, 1),
                f"by the {route} route, he answered with one listing and a join bound another: the listing goes",
            )
            checks.equal(
                None if asked is None else (asked.cleared_by_human, asked.reason), (False, "claim_changed"),
                f"by the {route} route, and the closed question gives way to the claim's own",
            )
            checks.equal(
                last_event("3/2").get("event"), "unanswered",
                f"by the {route} route, and the history says that the answer is taken back",
            )
            join(run_dir)
            checks.equal(
                _held_card("3/2").sku, reverse,
                f"by the {route} route, and Join Again gives the listing that agrees",
            )

        with isolated_home():
            run_dir = waiting_run()
            join(run_dir)
            asked_about()
            capture_server.do_review_stand_down(3, 2, {"reason": "not_listing", "cid": cid_at(3, 2)})
            waits = claim_corrected(route, "reverse_holo")
            join(run_dir)
            after = Store().read()
            kept = after.review.entries.get("3/2")
            checks.equal(
                (
                    None if kept is None else (kept.cleared_by_human, kept.stood_down),
                    "3/2" in after.stood_down(), _held_card("3/2").sku, waits,
                ),
                ((True, "not_listing"), True, None, 0),
                f"by the {route} route, a stood-down card keeps its stand-down, waits for nothing and no join binds it",
            )

    # The other way round: the card was read as Riftbound, so the run alone needs a Riftbound export.
    with isolated_home():
        _capture_cards(1, game="riftbound")
        capture_server.do_capture(
            capture_payload(3, image=_jpeg_b64(77), game="pokemon", variant="normal", set_hint="SV09")
        )
        riftbound = {"name": "Annie", "number": "001/024", "finish": "unknown", "confidence": "high", "set_code": "OGN"}
        answers_by_id = {
            cmd_identify._custom_id("3/1"): riftbound, cmd_identify._custom_id("3/2"): DUNSPARCE_PAYLOAD
        }
        client = _StubClient(lambda cid, _params, _round: _succeeded(_message(text=json.dumps(answers_by_id[cid]))))
        with mock.patch.dict(os.environ, {"BANCHI_HARNESS": "1"}):
            checks.equal(_press_box(client), 0, "a Riftbound card and a Pokemon card are read (control)")
        run_dir = runs.latest().directory
        capture_server.do_put_card(3, 1, {"game": "pokemon", "cid": cid_at(3, 1)})
        bound, text = join(run_dir)
        checks.equal(bound.get("3/2"), normal, "the card whose game stayed joins, with no export for the old game")
        checks.ok("join again" not in text.lower(), "and the join does not ask to be pressed again for it", text)


def check_worklist_join_and_send_agree_card_by_card(checks: Checks) -> None:
    """One batch with a card of each kind. The worklist's rows and counts, the answer of Join Again and the file of the
    send say the same of each card: 3/1 goes; 3/2 lost its listing to an emptied claim and the join declined to name it
    over a newer read; 3/3 is held for a disputed read; 3/4 is kept off TCGplayer; 3/5 needs a price."""
    from harness.tests.t7 import send_markdown

    goes, kept, unpriced = DUNSPARCE_SKU, DUNSPARCE_REVERSE_SKU, ARTICUNO_SKU
    keys = [f"3/{index}" for index in range(1, 6)]

    def newer_read(key: str, name: str, number: str, finish: str) -> None:
        with Store().write() as snapshot:
            snapshot.inventory.record_identification(
                key, name=name, number=number, printed_total="159", confidence="high", run="t7-newer",
                detected_finish=finish,
            )

    with send_markdown.send_portal() as portal, send_markdown.synced_home():
        run, _ = seam_run(
            checks,
            [(3, 1, "Dunsparce", "120", "normal"), (3, 2, "Dunsparce", "120", "normal"),
             (3, 3, "Dunsparce", "120", "normal"), (3, 4, "Dunsparce", "120", "reverse_holo"),
             (3, 5, "Articuno", "161", None)],
            market={unpriced: ""},
        )
        name = run.directory.name
        book = corpus.Corpus.read()
        book.answers[kept] = corpus.Answer(value={"withheld": "bullish"})
        book.write()
        for value in ("SV09", None):
            capture_server.do_put_card(3, 2, {"set_hint": value, "cid": cid_at(3, 2)})
        newer_read("3/2", "Dunsparce", "120", "reverse_holo")
        newer_read("3/3", "Pikachu", "025", "normal")

        previewed = pipeline_routes.do_pressed_step(name, "join", {"cards": keys, "dry_run": True})
        checks.equal(
            (previewed.get("ok"), (previewed.get("counts") or {}).get("queued_main")), (True, 1),
            "a preview counts the card the join would send to Review over a newer read",
        )

        pressed = pipeline_routes.do_pressed_step(name, "join", {"cards": keys})
        checks.equal(pressed.get("ok"), True, "Join Again joins the batch (control)")
        held = Store().read().inventory.cards
        checks.equal(
            [held[key].sku for key in keys], [goes, None, goes, kept, unpriced],
            "only the declined card has no listing after the join (control)",
        )

        asked = [e for e in Store().read().review.open_entries if e.position in keys]
        checks.equal(
            (sorted(e.position for e in asked), runs.open_run(run.directory).manifest["counts"].get("queued_main")),
            (["3/2"], 1),
            "the join's own count of what it sent to Review holds the card it declined over a newer read",
        )

        work = pipeline_routes.do_pipeline_worklist([name])
        rows = {str(row["sku"]): row for row in work["skus"]}
        checks.equal(
            {
                sku: (sorted(f"{at['box']}/{at['index']}" for at in row["positions"]), row["add_to_quantity"])
                for sku, row in rows.items()
            },
            {goes: (["3/1", "3/3"], 1), kept: (["3/4"], 1), unpriced: (["3/5"], 1)},
            "the worklist's rows: no row holds the declined card, and the disputed card is in no copy to add",
        )
        checks.equal(
            (rows.get(goes, {}).get("held_for_read_copies"), rows.get(unpriced, {}).get("bucket")), (1, "no_market_data"),
            "the worklist's rows say which copy is held for its read and which row has no market price",
        )
        counts = next(row for row in work["roster"] if row["run"] == name)
        mine = next(row for row in work["runs"] if row["run"] == name)
        checks.equal(
            (mine.get("in_review"), counts.get("unsent")), (1, 3),
            "the worklist's counts: the declined card waits in Review, and three copies are not sent",
        )
        checks.equal(
            {word: pressed.get(word) for word in ("matched", "kept_off", "unpriced", "unticked", "listed", "held")},
            {"matched": ["3/1"], "kept_off": ["3/4"], "unpriced": ["3/5"], "unticked": [], "listed": [], "held": ["3/3"]},
            "the join's answer: one card goes, one is kept off, one waits for a price, one is held for its read, "
            "one is in none",
        )

        portal["live"] = _live_export_bytes({goes: 0, kept: 0, unpriced: 0}, unpriced=(unpriced,))
        try:
            send_routes.do_send({"runs": [name], "confirm": True})
            refused = None
        except pipeline_routes.PipelineRefusal as caught:
            refused = f"{caught.code}: {caught}"
        checks.equal(
            (refused, {row["ProductConditionId"]: row["AddToQuantity"] for row in portal["rows"]}), (None, {goes: "1"}),
            "the send's file: the one copy that goes, and nothing for the other four cards",
        )
        after = pipeline_routes.do_pipeline_worklist([name])
        checks.equal(
            next(row for row in after["runs"] if row["run"] == name).get("in_review"), 2,
            "after the send the disputed card waits in Review beside the declined one",
        )


def check_a_kept_listing_asks_no_price_list_of_a_new_game(checks: Checks) -> None:
    """A card keeps its listing through a corrected game where a person chose it, or a copy of it is at TCGplayer. Join
    Again is not refused for it, and no fetch asks for a price list of the card's new game."""
    normal = DUNSPARCE_SKU
    for label, chosen in (("a listing a person chose", True), ("a copy at TCGplayer", False)):
        with isolated_home(), _stand_in_portal(body=Path(FIXTURE_EXPORT).read_bytes()):
            _capture_cards(2, variant="normal", set_hint="SV09")
            with Store().write() as snapshot:
                for key in ("3/1", "3/2"):
                    snapshot.inventory.record_identification(
                        key, name="Dunsparce", number="120", printed_total="159", confidence="high",
                        run="t7-sweep", detected_finish="normal",
                    )
                    snapshot.cache.put(key, dict(DUNSPARCE_PAYLOAD), f"digest-{key}", "t7", game="pokemon")
            command(checks, "join", "--keys", "3/1,3/2", "--export", str(FIXTURE_EXPORT))
            run_dir = runs.latest()
            with Store().write() as snapshot:
                if chosen:
                    snapshot.inventory.cards["3/1"].bound_by = "answer"
                else:
                    snapshot.inventory.listings[normal] = master.Listing(sku=normal, pushed=2)
            capture_server.do_put_card(3, 1, {"game": "riftbound", "cid": cid_at(3, 1)})
            checks.equal(_held_card("3/1").sku, normal, f"{label}: the corrected card keeps its listing (control)")
            scope = pipeline_routes.do_pipeline_scope(run_dir.name, {})
            checks.equal(
                [(game["game"], game["cards"]) for game in scope["games"]], [("pokemon", 2)],
                f"{label}: the fetch's preview asks for the listing's game alone",
            )
            try:
                pipeline_routes.do_pipeline_export(run_dir.name, {})
                pressed = pipeline_routes.do_pressed_step(run_dir.name, "join", {"cards": ["3/1", "3/2"]})
                refused = None if pressed["ok"] else pressed["console"][-600:]
            except pipeline_routes.PipelineRefusal as caught:
                refused = f"{caught.code}: {caught}"
            checks.equal(refused, None, f"{label}: the fetch and Join Again are not refused")
            checks.equal(_held_card("3/1").sku, normal, f"{label}: and the card still has its listing")


def _names_place(value, box: int, index: int) -> bool:
    """Whether a route's answer names the card at `box/index`, by its key or its two numbers."""
    key = f"{box}/{index}"
    if isinstance(value, dict):
        if (value.get("box"), value.get("index")) == (box, index) or key in value:
            return True
        return any(_names_place(item, box, index) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_names_place(item, box, index) for item in value)
    return value == key


def check_paid_claim_refusal_names_release_only_when_runs_draws_it(checks: Checks) -> None:
    """Runs draws no Release control while the holder runs, so the refusal does not name one then."""

    def refusal_words() -> str:
        try:
            _as_http(lambda: capture_server.do_remove_card(3, 1, {"cid": cid_at(3, 1)}))()
        except capture_server.BadRequest as caught:
            return str(caught)
        return "no refusal"

    with isolated_home(), _other_process() as other:
        _capture_cards(2)
        _claim("3/1")
        _hold_as(other.pid)
        words = refusal_words()
        checks.ok("being read by a paid run" in words, "a card a running send holds is refused (control)", words)
        checks.ok("release" not in words.lower(), "and the words name no release while the send runs", words)
        _end_uncollected(other)
        words = refusal_words()
        checks.ok("unlock" in words.lower() and "release" not in words.lower(), "once the send has ended, they name the unlock", words)
        with _other_process() as gone:
            _hold_as(gone.pid)
            _end_uncollected(gone)
            claim = Store().read().submissions.live()[0]
            said_of = submissions.conflict_sentence([(claim, ["3/1"])])
            checks.ok("holder is gone" in said_of, "a claim whose holder ended says so (control)", said_of)
            checks.ok("unlock" in said_of and "release" not in said_of, "and names the unlock as its way out", said_of)

    for label, lose in (("nothing was sent", False), ("the send got no reply", True)):
        with isolated_home(), _other_process() as other:
            _capture_cards(2)
            if lose:
                client = _StubClient(_by_place())
                client.messages.batches.create_raises[1] = _create_errors()[0]["a timeout"]
                _press_box(client)
            else:
                _claim("3/1")
            _hold_as(other.pid)
            _end_uncollected(other)
            words = _reshoot_refusal(1)
            checks.ok("unlock" in words.lower() and "release" not in words.lower(), f"{label}: a re-shoot names the unlock", words)
            lower = words.lower()
            checks.equal(
                "console" in lower and lower.find("console") < lower.find("unlock"), lose,
                f"{label}: the refusal names the console, before the release, only where a send may be billed: {words}",
            )


def check_paid_resume_collects_what_it_can(checks: Checks) -> None:
    """Two batches are out and the second cannot be collected. The third card was never sent."""
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
        _capture_cards(3)
        client = _StubClient(_by_place())
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client)
        checks.equal(len(client.messages.batches.sent), 2, "two batches were sent (control)")
        first, second = (_places_of(sent)[0] for sent in client.messages.batches.sent)
        third = next(key for key in ("3/1", "3/2", "3/3") if key not in (first, second))
        client.messages.batches.during[2] = _drop_the_line
        _resume(client)
        checks.equal(_name_at(first), PAID_NAMES[int(first[-1]) - 1], "the first batch's answer is saved")
        checks.equal(_claimed_keys(), sorted([second, third]), "only the cards with no answer stay held")
        checks.equal(len(client.messages.batches.sent), 2, "and nothing is sent")
        checks.ok(not runs.latest().collected, "and the run stays open")
        outcome = _resume(client)
        checks.equal(outcome, 0, "a later resume exits 0")
        checks.equal(
            [len(sent) for sent in client.rounds()], [1, 1, 1], "it buys no card twice: one request for each card"
        )
        checks.equal(
            [_name_at(f"3/{i}") for i in (1, 2, 3)], list(PAID_NAMES), "and every card has its own answer"
        )

    def wait_ran_out():
        raise batch.BatchError("msgbatch_stub_2 still in_progress after 3600s")

    for removed in (False, True):
        with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1):
            _capture_cards(3)
            client = _StubClient(_by_place())
            client.messages.batches.during[2] = wait_ran_out
            _press_box(client)
            checks.equal(len(client.messages.batches.sent), 2, "the third card was never sent (control)")
            first, second = (_places_of(sent)[0] for sent in client.messages.batches.sent)
            third = next(key for key in ("3/1", "3/2", "3/3") if key not in (first, second))
            said: list = []
            if removed:
                _release_claims()
                capture_server.do_remove_card(3, int(third[-1]), {"cid": cid_at(3, int(third[-1]))})
                _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
                gone = _lines_with(said, "before it was sent")
                checks.ok(
                    len(gone) == 1 and third in gone[0] and "nothing was bought" in gone[0],
                    "a never-sent card that was removed is reported as removed before it was sent",
                    _said_text(said),
                )
                continue
            client.messages.batches.during[2] = _drop_the_line
            _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
            unsent = _lines_with(said, "never sent")
            checks.ok(
                len(unsent) == 1 and third in unsent[0] and second not in unsent[0],
                "a resume that cannot collect a later batch names the never-sent card as never sent",
                _said_text(said),
            )
            elsewhere = _lines_with(said, "still out ") + _lines_with(said, "no answer yet ")
            checks.ok(
                any(second in line for line in elsewhere) and not any(third in line for line in elsewhere),
                "and only the card in the uncollected batch is reported as waiting for an answer",
                _said_text(elsewhere),
            )
            counts = runs.latest().manifest.get("counts") or {}
            checks.equal(
                tuple(counts.get(name) for name in ("cards_read", "cards_out", "cards_unsent")),
                (1, 1, 1),
                "and the open run counts one card read, one still out and one not sent",
            )


def check_paid_claim_says_whether_a_release_buys_again(checks: Checks) -> None:
    """A claim is called safe to release only where its run's record proves that no send was taken."""
    with isolated_home():
        _capture_cards(2)
        _claim("3/1")

        def safe() -> list:
            return [row.get("nothing_bought") for row in pipeline_routes._claim_rows()]

        checks.equal(safe(), [True], "a claim with no run yet has sent nothing")
        run = runs.create("t7-claim-bought")
        with Store().write() as snapshot:
            for claim in snapshot.submissions.live():
                snapshot.submissions.attach_run(claim.receipt, run.directory.name)
        checks.equal(safe(), [False], "a run record with no `sending` field is not called safe")
        for label, record, want in (
            ("a run that sent nothing", {"sending": False}, True),
            ("a process that stopped inside a create", {"sending": True}, False),
            ("a run with a batch id", {"sending": False, "batch_ids": ["msgbatch_x"]}, False),
            ("a run with an unconfirmed send", {"sending": False, "batch_ids": [], "unconfirmed": ["3/1"]}, False),
            ("a card recorded as never sent", {"batch_ids": ["msgbatch_x"], "not_sent": ["3/1"]}, True),
        ):
            run.set(**record)
            checks.equal(safe(), [want], f"{label}: nothing_bought is {want}")
        for label, billed, not_sent in (
            ("a lost send still on record as maybe billed", ["3/1"], []),
            ("a card refused after an earlier send of it was lost", ["3/1"], ["3/1"]),
            ("a billed place that no key of the claim names", ["3/9"], []),
        ):
            run.set(sending=False, batch_ids=[], unconfirmed=[], may_be_billed=billed, not_sent=not_sent)
            checks.equal(safe(), [False], f"{label}: nothing_bought is False")
    lost, refused = _create_errors()
    with isolated_home(), mock.patch.object(batch, "MAX_REQUESTS_PER_BATCH", 1), _other_process() as other:
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[2] = lost["a timeout"]
        _press_box(client)
        unsure = _places_of(client.messages.batches.sent[1])[0]
        _release_claims()
        client.messages.batches.create_raises[3] = refused
        _resume(client)
        checks.equal(
            (len(client.messages.batches.sent), _claimed_keys()), (3, [unsure]),
            "a lost part, a release and a refused resume hold that card again (control)",
        )
        checks.equal(
            [row.get("nothing_bought") for row in pipeline_routes._claim_rows()], [False],
            "and its claim is not called safe to release",
        )
        _hold_as(other.pid)  # the refused resume has ended: its claim's holder is gone
        _end_uncollected(other)
        words = _reshoot_refusal(int(unsure[-1]))
        lower = words.lower()
        checks.ok(
            "console" in lower and lower.find("console") < lower.find("unlock"),
            "and a re-shoot's refusal names the console before the unlock",
            words,
        )


def check_paid_unreadable_claim_is_released_and_put_back(checks: Checks) -> None:
    """A submission claim that will not parse blocks every paid send. The server releases it by key on a
    confirm and puts it back, and offers no release while the process that wrote it runs."""
    with isolated_home():
        _capture_cards(2)
        conn = db.connect(Store().directory)
        try:
            with conn:
                for key, pid in (("bad-live", os.getpid()), ("bad-dead", 0)):
                    conn.execute(
                        "INSERT INTO submissions (key, pid, state, started_at, run, payload) "
                        "VALUES (?, ?, 'live', '2026-09-01T00:00:00+00:00', NULL, ?)",
                        (key, pid, '{"pid": "x"}'),
                    )
        finally:
            conn.close()
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            def ask(key: str, verb: str, payload: dict) -> tuple:
                status, body, _ = request(port, "POST", f"/pipeline/submissions/unreadable/{key}/{verb}", payload=payload)
                return status, error_code(body)

            def listed() -> dict:
                _, body, _ = request(port, "GET", "/pipeline/submissions")
                return {row["key"]: row.get("holder_alive") for row in json.loads(body)["unreadable"]}

            checks.equal(listed(), {"bad-live": True, "bad-dead": False},
                         "the list names each unreadable record and says whether its process runs")
            checks.equal(ask("bad-dead", "release", {}), (400, "confirm_required"), "a release asks for a confirm")
            checks.equal(ask("bad-live", "release", {"confirm": True}), (409, "claim_holder_alive"),
                         "a record whose process still runs is not released")
            checks.ok("bad-live" in listed(), "and it stays")
            checks.equal(ask("no-such", "release", {"confirm": True}), (404, "no_such_unreadable_claim"),
                         "a key that is not waiting is a 404")
            checks.equal(ask("bad-dead", "release", {"confirm": True}), (200, None), "a confirmed release answers")
            checks.ok("bad-dead" not in listed(), "and the record is gone from the list")
            checks.equal(ask("bad-dead", "restore", {}), (200, None), "the restore answers")
            checks.ok("bad-dead" in listed(), "and the record is back, unreadable and live")
            checks.equal(ask("bad-dead", "restore", {}), (404, "nothing_to_restore"), "a second restore is refused")
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=60)


def check_paid_resume_keeps_what_an_earlier_save_wrote(checks: Checks) -> None:
    """A resume by state no longer selects a card the run already saved. That card is still the run's."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_one_errored_then("3/2"))
        client.messages.batches.during[2] = _drop_the_line
        by_state = ("--state", "captured")
        _press_box(client, extra=by_state)
        checks.ok(_held_card("3/1").state != master.CAPTURED, "the saved card left the selection (control)")
        said: list = []
        outcome = _press_box(client, said=said, extra=(*by_state, "--run-dir", str(runs.latest().directory)))
        checks.equal(outcome, 0, "the resume exits 0")
        checks.equal(sorted(_saved_rows()), ["3/1", "3/2"], "the run's record keeps the card saved before")
        checks.equal(_lines_with(said, "no card"), [], "and the report does not call that card removed")
    with isolated_home():
        _capture_cards(1)
        client = _StubClient(_one_errored_then("3/2"))
        _press_box(client)
        capture_server.do_capture(capture_payload(3, image=_jpeg_b64(98), game="pokemon"))  # 3/2, not read yet
        client = _StubClient(_one_errored_then("3/2"))
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client)  # 3/1 is answered from the store, so this run saves it and never sends it
        checks.ok("3/1" not in runs.latest().manifest["sent_cards"], "the answered card was not sent (control)")
        _press_box(client, extra=("--state", "captured", "--run-dir", str(runs.latest().directory)))
        checks.ok(
            "3/1" in _saved_rows(),
            "the run's record keeps the card an earlier save wrote without sending it",
            repr(sorted(_saved_rows())),
        )


def check_paid_move_undone_during_the_scan(checks: Checks) -> None:
    """A card's move is undone after the press chose its cards and before it read the store."""

    def moved_card(*, answered: bool = False) -> str:
        """Two cards in box 3 and one in box 4, then 3/2 moved to box 4. -> the moved card's `cid`. Nothing
        is added to either box after the move, or its undo is refused."""
        _capture_cards(2)
        _capture_cards(1, box=4)
        if answered:
            _press_box(_StubClient(_by_place()))
        cid = cid_at(3, 2)
        capture_server.do_move_card(3, 2, {"cid": cid, "to_box": 4, **back_of(4)})
        return cid

    def undo(cid: str):
        return lambda: capture_server.do_move_card(3, 2, {"undo": True, "cid": cid})

    def places(cid: str) -> list:
        return sorted(
            key for key, card in Store().read().inventory.cards.items() if card.cid == cid and card.state != master.MOVED
        )

    for label, cached in (("a card to be bought", False), ("a card with a saved answer", True)):
        with isolated_home():
            cid = moved_card(answered=cached)
            client = _StubClient(lambda *_a: _named("Mew"))
            said: list = []
            with _after_the_scan(undo(cid)):
                outcome, _ = _identify_stubbed(None, None, [], box=4, client=client, said=said)
            checks.equal(outcome, 0, f"{label}: the run does not fail")
            checks.equal([len(sent) for sent in client.rounds()], [1], f"{label}: only the card that stayed is sent")
            checks.equal(places(cid), ["3/2"], f"{label}: the moved card stands once, where the undo put it")
            checks.equal(len(_lines_with(said, "left out")), 1, f"{label}: and it is named as left out")
    with isolated_home():
        cid = moved_card()
        client = _StubClient(lambda *_a: _named("Mew"))
        client.messages.batches.during[1] = _drop_the_line
        _identify_stubbed(None, None, [], box=4, client=client)
        _release_claims()
        with _after_the_scan(undo(cid)):
            outcome, _ = _identify_stubbed(
                None, None, [], box=4, client=client, extra=("--run-dir", str(runs.latest().directory))
            )
        checks.equal(outcome, 0, "a resume over a move undone during its scan exits 0")
        checks.equal(
            (places(cid), _name_at("3/2")), (["3/2"], "Mew"), "and the paid answer lands on the card in its new place"
        )
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        with _after_the_scan(lambda: _undo_capture(2)):
            outcome = _press_box(client)
        checks.equal(outcome, 0, "a capture undone before its photograph is hashed does not fail the run")
        checks.equal(_name_at("3/1"), "Pikachu", "and the other card is saved")


def check_paid_folder_resume_follows_the_recorded_card(checks: Checks) -> None:
    """A photograph sent with no card is recorded at another place before the resume."""
    with isolated_home() as home:
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _identify_stubbed(home, None, [1], client=client)
        record = runs.latest().manifest["sent_cards"]["3/1"]
        checks.ok("cid" not in record, "the send recorded a photograph and no card (control)", repr(record))
        with Store().write() as snapshot:
            snapshot.inventory.record_capture(master.Card(box=3, index=5, cid=record["digest"], game="pokemon"))
        outcome, _ = _identify_stubbed(
            home, None, [], client=client, extra=("--run-dir", str(runs.latest().directory))
        )
        checks.equal(outcome, 0, "the resume exits 0")
        checks.equal(_name_at("3/5"), "Pikachu", "the answer lands on the card recorded from that photograph")
        checks.ok(_held_card("3/1") is None, "and no second card of it is made", repr(_held_card("3/1")))


def check_paid_resume_of_a_run_with_no_card_record_names_a_gone_card(checks: Checks) -> None:
    """A run that recorded no card identities names its cards in `submitted` alone."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        runs.latest().set(sent_cards=None)
        _release_claims()
        _undo_capture(2)
        said: list = []
        outcome = _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
        checks.equal(outcome, 0, "the resume exits 0")
        checks.equal(_name_at("3/1"), None, "no digest says which photograph was sent: its place takes no answer")
        checks.ok(
            any("3/1" in line and "photograph" in line.lower() for line in map(str, said)),
            "and a line names the place and says why, by the photograph",
            _said_text(said),
        )
        checks.equal(len(_lines_with(said, "sent as 3/2")), 1, "and the gone card is named")
        checks.ok("3/2" in _saved_rows("no_card"), "and the run keeps its paid answer")


def check_paid_collect_by_place_asks_the_photograph(checks: Checks) -> None:
    """A cut-off run with no `sent_cards` that holds each photograph's digest, collected by place. A card
    shot again there was never read, and a card whose digest matches takes its answer."""
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        run = runs.latest()
        records = run.manifest["sent_cards"]
        run.write_identifications({"cards": {
            key: {
                "box": 3, "index": int(key[-1]), "photo": record["photo"], "cid": record["cid"],
                "capture_id": record["capture_id"], "photo_sha256": record["cid"],
            }
            for key, record in records.items()
        }})
        run.set(sent_cards=None)
        _release_claims()
        _undo_capture(2)
        _new_photo()
        checks.ok(_held_card("3/2").cid != records["3/2"]["cid"], "another photograph stands at 3/2 (control)")
        said: list = []
        _press_box(client, bare=True, said=said, extra=("--run-dir", str(run.directory)))
        checks.equal(_name_at("3/2"), None, "the card shot again does not take the old answer")
        checks.ok(
            any("3/2" in line and "photograph" in line.lower() for line in map(str, said)),
            "a line names the place and says why, by the photograph",
            _said_text(said),
        )
        checks.equal(_name_at("3/1"), "Pikachu", "the place whose digest matches takes its answer (control)")

    # EVERY PLACE REFUSED: the run has no card to join, so it is finished and says that no card was written.
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = _drop_the_line
        _press_box(client)
        run = runs.latest()
        run.set(sent_cards=None)
        _release_claims()
        said = []
        _press_box(client, bare=True, said=said, extra=("--run-dir", str(run.directory)))
        checks.equal(sorted(_saved_rows("no_card")), ["3/1", "3/2"], "no answer is written to a card (control)")
        summary = pipeline_routes._summary(run.directory)
        checks.equal(
            (summary.get("phase"), summary.get("nothing_to_join"), summary.get("nothing_written")),
            ("done", True, True),
            "the run is finished, and says that no card was written",
        )
        checks.equal(summary.get("nothing_answered"), False, "control: answers came back, so it does not say none did")
        checks.ok(
            "no answer was written to a card" in _said_text(said) and "as an empty slot" not in _said_text(said),
            "the press prints that no answer was written to a card, and nothing of an empty slot", _said_text(said),
        )
        printed = [line for said_line in map(str, said) for line in said_line.splitlines() if line.startswith("no card")]
        checks.ok(
            bool(printed) and max(map(len, printed)) <= 100,
            "each `no card` line fits the log's width, its reason and remedy on their own lines",
            "\n".join(printed),
        )
        # Review reads only the open sitting's cards, so the run says when one of its places is outside it.
        read_run = getattr(capture_server, "do_run_detail", pipeline_routes.do_pipeline_run)
        for label, sitting, outside in (
            ("no sitting is open", [], False),
            ("the sitting holds both places", ["3/1", "3/2"], False),
            ("a place stands outside the sitting", ["3/2"], True),
        ):
            with mock.patch.object(capture_server, "_open_sitting", lambda _inventory, keys=sitting: keys):
                checks.equal(read_run(run.directory.name).get("outside_sitting"), outside, label)


def check_paid_collect_with_every_place_refused_and_no_answer(checks: Checks) -> None:
    """Every place refused and every read errored: no card to join and no answer to keep. The run is finished, not a
    match that stopped, whose Try Again could never work."""
    with isolated_home(), _stand_in_portal():
        _capture_cards(2)
        client = _StubClient(lambda *_a: _errored())

        def take_both_out() -> None:
            _undo_capture(2)
            _undo_capture(1)

        client.messages.batches.during[1] = take_both_out
        _press_box(client)
        run = runs.latest()
        saved = run.read_identifications()
        checks.equal(
            (sorted(saved.get("cards") or {}), sorted(saved.get("no_card") or {}), run.manifest.get("collected")),
            ([], [], True),
            "the run is collected and holds no card and no answer (control)",
        )
        pipeline_routes.do_run_match(run.directory.name, {})
        summary = pipeline_routes._summary(run.directory)
        checks.equal(
            (summary.get("phase"), summary.get("nothing_to_join"), summary.get("nothing_written"),
             summary.get("match_problem")),
            ("done", True, True, None),
            "the run is finished, says no card was written, and names no stopped match",
        )
        checks.equal(summary.get("nothing_answered"), True, "and it says that no answer came back")


def check_paid_gone_card_line_says_what_happened(checks: Checks) -> None:
    """The report's line for a card that is gone says what became of the money paid for it."""

    def line(said) -> str:
        return " | ".join(_lines_with(said, "sent as 3/2 "))

    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.during[1] = lambda: _undo_capture(2)
        said: list = []
        _press_box(client, said=said)
        checks.ok("its answer is written to no card" in line(said), "answered: written to no card", line(said))
    with isolated_home():
        from cli import cmd_identify

        _capture_cards(2)
        gone = cmd_identify._custom_id("3/2")
        client = _StubClient(lambda cid, *_a: _errored() if cid == gone else _named("Pikachu"))
        client.messages.batches.during[1] = lambda: _undo_capture(2)
        said = []
        _press_box(client, said=said)
        checks.ok("nothing was written for it" in line(said), "no answer: nothing was written", line(said))
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_by_place())
        client.messages.batches.create_raises[1] = _create_errors()[0]["a timeout"]
        _press_box(client)
        _release_claims()
        _undo_capture(2)
        said = []
        _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
        checks.ok("Its answer has not arrived" in line(said), "send not confirmed: not arrived", line(said))
    with isolated_home():
        _capture_cards(2)
        client = _StubClient(_one_errored_then("3/1"))
        client.messages.batches.during[2] = _drop_the_line
        _press_box(client)
        _undo_capture(2)
        for which in ("first", "second"):
            if which == "first":
                client.messages.batches.during[2] = _drop_the_line
            said = []
            _press_box(client, said=said, extra=("--run-dir", str(runs.latest().directory)))
            checks.ok(
                "after an earlier save of this run wrote its answer" in line(said),
                f"saved before, on the {which} resume: the line says an earlier save wrote it",
                line(said),
            )


def check_paid_changed_card_is_named_once(checks: Checks) -> None:
    """A card undone after the press read it and before it claimed it is left out, and named once."""
    from cli import cmd_identify
    from identify import images

    real = images.prepare_located
    undone: list = []

    with isolated_home():
        _capture_cards(2)
        second = photo_of(3, 2)

        def prepare_then_undo(path, *args, **kwargs):
            got = real(path, *args, **kwargs)
            if Path(path) == second and not undone:
                undone.append("3/2")
                _undo_capture(2)
            return got

        client = _StubClient(_by_place())
        said: list = []
        with mock.patch.object(images, "prepare_located", prepare_then_undo):
            outcome = _press_box(client, said=said)
        checks.equal((outcome, undone), (0, ["3/2"]), "the card is undone during the press, which exits 0 (control)")
        checks.equal([len(sent) for sent in client.rounds()], [1], "and the undone card is not bought")
        named = _lines_with(said, "3/2")
        checks.ok(len(named) == 1, "the report names it once", _said_text(named))

    # THE STORE HAS BEEN READ AND THE PHOTOGRAPHS ARE BEING PREPARED: the newest card is undone before the
    # first one is read, so its file is gone when the press comes to it. A dry run reads them too.
    for label, module, name, extra, batches in (
        ("a press", images, "prepare_located", (), [2]),
        ("a dry run", cmd_identify, "_quote_bound", ("--dry-run",), []),
    ):
        with isolated_home():
            _capture_cards(3)
            read: list = []
            real = getattr(module, name)

            def undo_then_read(path, *args, _real=real, _read=read, **kwargs):
                if not _read:
                    _undo_capture(3)
                _read.append(path)
                return _real(path, *args, **kwargs)

            client = _StubClient(_by_place())
            said = []
            with mock.patch.object(module, name, undo_then_read):
                outcome = _press_box(client, said=said, extra=extra)
            checks.ok(bool(read), f"{label}: the card was undone as the photographs were being read (control)")
            checks.equal(outcome, 0, f"{label}: a capture undone before it is prepared does not stop the press")
            checks.equal(
                [len(sent) for sent in client.rounds()], batches, f"{label}: the other cards go on, and it does not"
            )
            left = _lines_with(said, "left out")
            checks.ok(len(left) == 1 and "3/3" in left[0], f"{label}: the card is named as left out", _said_text(said))


def check_paid_press_against_a_locked_store_says_so(checks: Checks) -> None:
    """Another program holds the store's database. The press ends with a sentence, not a traceback."""
    with isolated_home():
        _capture_cards(2)
        other = sqlite3.connect(str(db.path(Store().directory)), isolation_level=None)
        try:
            other.execute("BEGIN IMMEDIATE")
            client = _StubClient(_by_place())
            said: list = []
            with mock.patch.object(files, "LOCK_TIMEOUT_SECONDS", 0.2):
                outcome = _press_box(client, said=said)
        finally:
            other.close()
        checks.equal(outcome, 1, "the press ends with an exit code")
        checks.ok("the store is busy" in _said_text(said), "and says that the store is busy", _said_text(said))
        checks.equal(len(client.messages.batches.sent), 0, "and nothing was sent")

    # `--run-dir` ALONE ONLY COLLECTS, so it is offered for a run with a batch out and for no other.
    for label, sent in (("a run with no batch", False), ("a run with a batch out", True)):
        with isolated_home():
            if sent:
                client = _cut_off_run()
                run_dir = runs.latest()
            else:
                _capture_cards(2)
                client = _StubClient(_by_place())
                run_dir = runs.create("t7-busy")
            other = sqlite3.connect(str(db.path(Store().directory)), isolation_level=None)
            try:
                other.execute("BEGIN IMMEDIATE")
                said = []
                with mock.patch.object(files, "LOCK_TIMEOUT_SECONDS", 0.2):
                    _press_box(client, said=said, extra=("--run-dir", str(run_dir.directory)))
            finally:
                other.close()
            text = _said_text(said)
            checks.ok("the store is busy" in text, f"{label}: the press meets the busy store (control)", text)
            checks.equal(f"--run-dir {run_dir.directory}" in text, sent, f"{label}: whether a resume is offered\n{text}")


# ----------------------------------------------- before a paid read, the server says what it reads


def _refused(call) -> tuple:
    """(status, code, sentence) of the refusal `call` raised, or (None, None, its answer)."""
    try:
        answer = call()
    except pipeline_routes.PipelineRefusal as refused:
        return refused.status, refused.code, str(refused)
    return None, None, repr(answer)


def check_read_sweep_poll_holds_the_cards_of_a_starting_read(checks: Checks) -> None:
    """A read holds no claim until it has hashed its photographs. The polled read names its cards as held all the same."""
    with isolated_home():
        _capture_cards(2, set_hint="sv9")
        _capture_cards(1, box=4, set_hint="sv9")
        cards = Store().read().inventory.cards
        pipeline_routes.sweep.remember_tried({key: card.capture_id or "" for key, card in cards.items()})
        asked = "3/1,3/2,4/1"
        with _fake_children() as spawned:
            refused, _ = _press(box=3)
            checks.ok(refused is None and len(spawned) == 1, "the press starts a read (control)", repr(refused))
            checks.equal(_claimed_keys(), [], "and no claim is written yet (control)")
            poll = pipeline_routes.do_pipeline_match_sweep(asked)
            checks.equal(sorted(poll["paid_keys"]), ["3/1", "3/2", "4/1"], "all three wait for a paid look (control)")
            waiting = pipeline_routes.do_pipeline_waiting({"box": 3})
            checks.equal(waiting.get("held"), ["3/1", "3/2"], "the count of waiting cards holds them already (control)")
            checks.equal(sorted(poll["held_keys"]), ["3/1", "3/2"], "the polled read names the starting read's cards as held")
            checks.equal(poll["stuck_keys"], [], "and none of them as locked by a stopped run (control)")
            spawned[0].returncode = 1
            checks.equal(
                pipeline_routes.do_pipeline_match_sweep(asked)["held_keys"], [], "once the child has ended they are free (control)"
            )


def check_read_quote_sentence_says_what_he_named(checks: Checks) -> None:
    """The line the Cost step draws over a paid read: no raw state word, and a box by the name he gave it."""
    from pipeline import selection as selection_mod

    with isolated_home():
        _capture_cards(2, box=34)
        with Store().write() as snapshot:
            snapshot.inventory.set_name(34, "Box 15")
        by_state = pipeline_routes.do_pipeline_preflight({"state": "captured", "engine": "haiku"})
        checks.equal(by_state["total"]["cards"], 2, "the quote is over both cards (control)")
        checks.ok("captured" not in by_state["sentence"].lower(), "the default quote's line holds no raw state word", by_state["sentence"])
        said = pipeline_routes.do_pipeline_preflight({"box": 34, "engine": "haiku"})["sentence"]
        checks.ok("Box 15" in said, "a quote over a named box says its name", said)
        checks.ok("box 34" not in said.lower(), "and not its number", said)
        with mock.patch.object(pipeline_routes, "_start_child", side_effect=OSError(28, "No space left on device")):
            refused, _ = _press(box=34)
        checks.equal(getattr(refused, "code", None), "spawn_failed", "a press whose read cannot start is refused (control)")
        checks.ok("box 34" not in str(refused).lower(), "and its refusal calls no named box by its number", str(refused))
    for state in master.STATES:
        said = selection_mod.Selection(state=state).sentence()
        checks.ok(said != state, f"the line over every {state} card is not the bare state word", said)


def check_read_quote_says_whether_the_holder_still_runs(checks: Checks) -> None:
    """The quote's `claimed` says `stopped` (no holder of these cards runs) and `started_at`, the holder's start."""
    with isolated_home():
        _capture_cards(2)
        _claim("3/1")
        started = Store().read().submissions.live()[0].started_at

        def claimed() -> dict:
            return pipeline_routes.do_pipeline_preflight({"box": 3, "engine": "haiku"})["claimed"] or {}

        held = claimed()
        checks.equal(held.get("cards"), 1, "the quote names the held card (control)")
        checks.equal(held.get("stopped"), False, "a send that still runs is not called stopped")
        checks.equal(held.get("started_at"), started, "and the quote carries when it started, for a clock time")
        checks.equal(held.get("stopped_cards"), 0, "and none of its cards waits for an unlock")
        with _other_process() as other:
            _hold_as(other.pid)
            _end_uncollected(other)
            checks.ok(not submissions.holder_alive(Store().read().submissions.live()[0]), "the holder has ended (control)")
            checks.equal(claimed().get("stopped"), True, "a send that has stopped is called stopped")
            _claim("3/2")
            mixed = claimed()
            checks.equal(mixed.get("cards"), 2, "a second send, still running, holds the other card (control)")
            checks.equal(mixed.get("stopped_cards"), 1, "only the stopped send's card waits for an unlock")
            checks.equal(mixed.get("stopped"), False, "and the two together are not called stopped")


def check_read_sweep_rows_name_section_and_card(checks: Checks) -> None:
    """A row of a Review band sheet carries the section and card number that Inventory gives that card."""
    with isolated_home():
        _capture_cards(3)
        capture_server.do_retire(3, 1, {"cid": cid_at(3, 1), "reason": "master_set"})
        card = capture_server.do_inventory_box(3)["cards"]["3/3"]
        said = card.get("place") or card
        checks.ok(
            said.get("section") is not None and said.get("card") not in (None, 3),
            "Inventory gives the card a section, and a card number that is not its slot (control)", repr(said),
        )
        rows = pipeline_routes.do_pipeline_match_sweep("3/3", "unhinted").get("cards") or []
        checks.equal([row.get("key") for row in rows], ["3/3"], "the sheet lists the card (control)")
        row = rows[0] if rows else {}
        place = row.get("place") or row
        checks.equal(
            (place.get("section"), place.get("card")), (said.get("section"), said.get("card")),
            "the sheet's row carries that section and card number",
        )


def check_read_release_refuses_a_run_being_collected(checks: Checks) -> None:
    """A Collect runs under a claim whose first holder is gone. That claim is not released under it, and no
    sentence calls its read stopped or names an unlock."""
    with isolated_home(), _other_process() as other:
        _cut_off_run()
        _hold_as(other.pid)
        _end_uncollected(other)
        with _fake_children() as spawned:
            pipeline_routes.do_run_collect(runs.latest().directory.name, {"confirm": True})
            [row] = pipeline_routes._claim_rows()
            checks.equal(
                (row["holder_alive"], row["collecting"]), (False, True),
                "the claim's holder is gone and its run is being collected (control)",
            )

            moved = _reshoot_refusal(1)
            checks.ok("being read by a paid run" in moved, "the re-shoot refusal says the card is being read by a paid run", moved)
            checks.ok(
                "stopped before it finished" not in moved and "unlock" not in moved.lower(),
                "and it says neither that the read stopped nor to unlock the card",
                moved,
            )
            refused, _ = _press(box=3)
            pressed = str(refused)
            checks.equal(getattr(refused, "code", None), "cards_already_claimed", "a press over them is refused (control)")
            sentence, _, way = pressed.partition(". Two live batches")
            checks.ok("holder is gone" not in sentence, "its sentence does not call the collected send's holder gone", sentence)
            checks.ok("unlock" not in way.lower(), "and the way out it names holds no unlock", way)

            def release() -> dict:
                return pipeline_routes.do_pipeline_submission_release(row["receipt"], {"confirm": True})

            status, _, said = _refused(release)
            checks.equal(status, HTTPStatus.CONFLICT, f"the release is refused while the Collect runs: {said}")
            checks.equal(_claimed_keys(), ["3/1", "3/2"], "and the cards stay locked")

            _new_photo()
            _claim("3/3")
            refused, _ = _press(box=3)
            _, _, way = str(refused).partition(". Two live batches")
            checks.ok(
                "unlock" in way.lower(), "with a second send that is not being collected, the way out names the unlock", way
            )
            if status is not None:
                spawned[0].returncode = 1
                _, _, said = _refused(release)
                checks.equal(_claimed_keys(), ["3/3"], f"once the Collect has ended, the release frees them (control): {said}")


def check_read_unreadable_claim_says_what_was_not_counted(checks: Checks) -> None:
    """One claim record cannot be read. The count and the cost check were asked for, not a send."""
    with isolated_home():
        _capture_cards(2)
        conn = db.connect(Store().directory)
        try:
            with conn:
                conn.execute(
                    "INSERT INTO submissions (key, pid, state, started_at, run, payload) "
                    "VALUES ('bad', 0, 'live', '2026-09-01T00:00:00+00:00', NULL, ?)",
                    ('{"pid": "x"}',),
                )
        finally:
            conn.close()
        for label, route, payload in (
            ("the count of waiting cards", pipeline_routes.do_pipeline_waiting, {"state": "captured"}),
            ("the cost check", pipeline_routes.do_pipeline_preflight, {"box": 3, "engine": "haiku"}),
        ):
            _, code, said = _refused(lambda route=route, payload=payload: route(payload))
            checks.equal(code, "claim_unreadable", f"{label} is refused (control)")
            lower = said.lower()
            checks.ok("sending stopped" not in lower, f"{label} does not say that a send stopped", said)
            checks.ok("nothing was sent" not in lower, f"{label} speaks of no send", said)
            checks.ok("count" in lower or "cost" in lower, f"{label} says what was not counted", said)
        with _fake_children() as spawned:
            refused, _ = _press(box=3)
            checks.ok(
                refused is not None and "Nothing was sent" in str(refused) and not spawned,
                "a press to spend is still refused as a send that did not go (control)",
                str(refused),
            )


CHECKS = (
    check_cli_seams,
    check_code_ledger,
    check_identify_preflight_stage,
    check_identify_dry_run_is_cheap_and_never_under,
    check_run_and_preview_share_locate_card,
    check_run_folder_named_by_central_day,
    check_review_stand_down,
    check_review_catalog,
    check_correct_answer,
    check_correct_answer_live_release,
    check_correct_answer_waits_for_live,
    check_review_answer_sent_copy,
    check_identity_binding,
    check_catalog_number_fields_round_trip,
    check_catalog_set_rarity_match,
    check_catalog_claim_rank_and_no_cutoff,
    check_run_realignment,
    check_reused_box_refusal,
    check_run_same_second_as_box,
    check_box_true_index,
    check_emit_buried_box,
    check_rescue_stranded_run,
    check_rescue_discharges_stranded_count,
    check_rescue_route,
    check_rescue_json_reasons,
    check_store_backed_join,
    check_run_binds_to_bid,
    check_printed_code_profiles,
    check_cli_refusals,
    check_selection_grammar,
    check_identify_empty_refuses_before_work,
    check_selection_unknown_route_keys,
    check_identify_empty_flag_refuses,
    check_empty_state_refusal_blames_no_missing_folder,
    check_paid_run_ends_joined,
    check_paid_run_no_export_holds_at_join,
    check_paid_run_readback_matches_queues,
    check_paid_run_clears_pid_marker,
    check_positionless_failed_card_counts_main_queue,
    check_run_dir_outside_store_is_not_joined,
    check_join_lock_held_answers_running,
    check_join_refusals_say_their_reason,
    check_match_cut_off_by_a_restart_is_tried_again,
    check_identify_export_starts_at_the_join,
    check_run_of_only_retired_empty_slots_joins_nothing,
    check_match_settles_an_unmarked_run_of_empty_slots,
    check_retired_empty_slot_beside_a_real_card_still_joins,
    check_join_line_names_the_same_day_rule,
    check_lock_failure_is_not_running,
    check_identify_request_thinks_off_under_cap,
    check_identify_thinking_only_stop_is_named_and_counted,
    check_identify_thinking_then_text_still_parses,
    check_identify_retry_carries_the_larger_cap,
    check_identify_mixed_retry_round_caps_only_the_long_card,
    check_identify_second_cap_stop_queues_identification_failed,
    check_identify_cap_stops_count_in_the_run_usage,
    check_identify_max_tokens_card_not_sent_on_crop_path,
    check_identify_second_cap_stop_is_final_at_budget_two,
    check_identify_second_cap_stop_is_final_at_budget_three,
    check_identify_errored_retry_of_a_cap_stop_keeps_the_larger_cap,
    check_identify_mixed_rounds_keep_each_cards_cap_after_both_error,
    check_paid_answer_skips_an_undone_card,
    check_paid_answer_never_lands_on_a_new_card_in_the_place,
    check_paid_answer_after_a_removal_stays_off_the_neighbor,
    check_paid_answer_skips_a_reshot_card,
    check_paid_resume_never_lands_on_a_new_card_in_the_place,
    check_capture_undo_drops_the_card_from_a_claim,
    check_paid_claim_guards_a_removal,
    check_paid_claim_guards_a_reshoot,
    check_paid_claim_guards_a_box_delete,
    check_paid_landing_keeps_corrections,
    check_paid_run_is_collected_only_once_saved,
    check_paid_resume_sends_what_was_never_sent,
    check_paid_refused_resume_changes_nothing,
    check_paid_retry_that_did_not_arrive_keeps_the_run_open,
    check_paid_lost_reply_keeps_the_claim,
    check_paid_killed_during_a_send_asks_first,
    check_paid_refused_later_part_says_resume_first,
    check_paid_retry_without_a_crop_is_not_sent,
    check_paid_run_is_collected_naming_no_cards,
    check_paid_collect_says_what_it_sends,
    check_paid_batch_past_an_hour_is_waited_for,
    check_paid_run_is_collected_from_the_server,
    check_paid_collect_keeps_the_cards_answered_before,
    check_paid_press_that_died_before_sending_reads_failed,
    check_paid_second_press_is_refused_while_the_first_starts,
    check_paid_quote_ceiling_covers_the_retry,
    check_run_selection_leaves_a_reused_place,
    check_card_first_made_by_the_read_keeps_its_claims,
    check_free_reader_keeps_the_stored_set_code,
    check_paid_run_already_joined_is_not_told_to_wait,
    check_join_uses_the_claims_the_card_makes_now,
    check_worklist_join_and_send_agree_card_by_card,
    check_a_kept_listing_asks_no_price_list_of_a_new_game,
    check_paid_resume_is_not_held_by_an_ended_process,
    check_paid_claim_refusal_names_release_only_when_runs_draws_it,
    check_paid_resume_collects_what_it_can,
    check_paid_claim_says_whether_a_release_buys_again,
    check_paid_unreadable_claim_is_released_and_put_back,
    check_paid_resume_keeps_what_an_earlier_save_wrote,
    check_paid_move_undone_during_the_scan,
    check_paid_folder_resume_follows_the_recorded_card,
    check_paid_resume_of_a_run_with_no_card_record_names_a_gone_card,
    check_paid_collect_by_place_asks_the_photograph,
    check_paid_collect_with_every_place_refused_and_no_answer,
    check_paid_gone_card_line_says_what_happened,
    check_paid_changed_card_is_named_once,
    check_paid_press_against_a_locked_store_says_so,
    check_read_sweep_poll_holds_the_cards_of_a_starting_read,
    check_read_quote_sentence_says_what_he_named,
    check_read_quote_says_whether_the_holder_still_runs,
    check_read_sweep_rows_name_section_and_card,
    check_read_release_refuses_a_run_being_collected,
    check_read_unreadable_claim_says_what_was_not_counted,
)
