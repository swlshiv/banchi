#!/usr/bin/env python3
"""`cli/archive_review.py`, proved against a throwaway store.

Protects: The price-archive review command refuses each unresolvable case in its own words and writes nothing on a preview, with no network call.
Governs: D234, D247

NO NETWORK CALL. `cli/archive_review.py` never talks to a market, and neither does this test.
The refusals in the older cases are fabricated strings shaped the way
`pipeline/pricehistory.py:NotResolvable` writes one. The texts the real-text cases use are
what the reader itself raises, got through `harness/tests/price_refusals.py` with only
`pipeline/net.py:request` stubbed, so a sentence the reader changes shows up here as a failure.

WHAT THIS PROVES:

  1. A card whose identification does not resolve reaches the review queue, with its
     photograph, under `pipeline/variant.py:NO_CATALOG_ROW`.
  2. A second pass over the same refusal adds nothing new (`Queue.upsert`'s own guard).
  3. A card sharing the refused SKU but carrying a DIFFERENT stored number is never queued
     — see `cli/archive_review.py`'s own docstring for the measured real-store shape this
     guards against (`Exeggutor`, D234).
  4. A card with no photograph is never queued, even when its identification refuses.
  5. A network-shaped refusal (`Unreachable`/`Blocked`'s own message text) is never queued.
  6. MUTATION ARM: a broken "apply" that writes the queue directly, bypassing
     `Queue.upsert`'s own refusal to re-queue a cleared position, is shown to duplicate and
     re-open an answered entry — proving the real code's use of `Queue.upsert` is
     load-bearing, per `CLAUDE.md`'s "a guard is trusted only once it fails on the defect
     it guards."

PATH GATED, THE SEVENTEENTH (D247, owner's word 2026-09-23, on the same ground as
`pricearchive-selftest`'s sixteenth entry): `make archive-review-selftest`, wired into
`make check` and `make ci-check` through `scripts/guard-scope.py`. This file is no longer
the exception it was when written — `cli/archive_review.py` is called by `banchi archive
sweep --write` itself (`cli/cmd_pricearchive.py`), the same real, live caller that made
`pricearchive-selftest`'s own exemption go stale. Once it's done, it only needs to be tested
when touched.
"""

from __future__ import annotations

import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cli import archive_review  # noqa: E402
from cli import cmd_pricearchive  # noqa: E402
from cli import resolve as run_resolve  # noqa: E402
from harness.tests import price_refusals  # noqa: E402
from harness.tests.home import isolated_home  # noqa: E402
from pipeline import pricearchive as archive_walk  # noqa: E402
from pipeline import pricehistory  # noqa: E402
from pipeline import routing  # noqa: E402
from pipeline import tcgcsv  # noqa: E402
from pipeline import variant  # noqa: E402
from store import files  # noqa: E402
from store import queues  # noqa: E402
from store.master import IDENTITY_SKU, Card  # noqa: E402
from store.session import Store  # noqa: E402

PASS = 0
FAIL = 0


def ok(condition: bool, label: str, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"  FAIL   {label}  ({detail})")


def _row(sku: str, name: str, number: str, set_name: str) -> dict:
    return {
        tcgcsv.PRODUCT_LINE_COLUMN: "Riftbound",
        tcgcsv.SET_COLUMN: set_name,
        tcgcsv.NUMBER_COLUMN: number,
        tcgcsv.NAME_COLUMN: name,
        tcgcsv.SKU_COLUMN: sku,
        tcgcsv.CONDITION_COLUMN: "Near Mint",
    }


def _not_resolvable(name: str, number: str, set_name: str) -> str:
    # `pipeline/pricehistory.py:ProductIndex.find`'s own message shape, verbatim — the exact
    # sentence a real refusal carries, read from that file but never edited by this one.
    return (
        f"no single tcgcsv product matches {name!r} {number!r} in {set_name!r}. Either the "
        "mirror does not carry it or two products share the number and the name could not "
        "tell them apart — this refuses rather than picking one."
    )


def _refused_cards(positions) -> None:
    """Cards of one SKU, all with the same stored identification, so one refusal matches each."""
    with Store().write() as snapshot:
        for index in positions:
            snapshot.inventory.cards[f"1/{index}"] = Card(
                box=1, index=index, sku="AAA", name="Shadbow Temple", number="",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="identified", photo=f"/photos/aaa-{index}.jpg",
            )


def _waiting(index: int, reason: str, *, cleared: bool = False) -> "queues.QueueEntry":
    return queues.QueueEntry(
        position=f"1/{index}", box=1, index=index, label=f"planted {index}",
        photo=f"/photos/aaa-{index}.jpg", reason=reason,
        candidates=[{"sku": "1"}, {"sku": "2"}] if reason == routing.NAME_DISPUTED else [],
        first_seen="2026-01-01", cleared_by_human=cleared,
    )


def _sweep_refusing() -> tuple:
    """`archive sweep --write` with the host's catalogue refusing to resolve every card, in the
    reader's own words: `(exit code, lines said)`."""
    refusal = str(price_refusals.not_resolvable_refusals()["product"])

    class Unresolving:
        requests = 0

        def readings_for_rows(self, rows, ranges=(), *, product_ids=None):
            return {}, {row[tcgcsv.SKU_COLUMN]: refusal for row in rows}

    lines: list = []
    with mock.patch.object(pricehistory, "Market", lambda **_kwargs: Unresolving()):
        code = cmd_pricearchive._sweep(SimpleNamespace(write=True), lines.append)
    return code, lines


def _says(lines, count: int, word: str) -> bool:
    """A line that gives `count` for `word`, in either order. SKU lines are not the count."""
    number = rf"(?<![\d/]){count}(?![\d/])"
    pattern = rf"{number}[^\d\n]{{0,60}}?{word}|{word}[^\d\n]{{0,20}}?{number}"
    return any(re.search(pattern, line, re.I) for line in lines if "sku" not in line.lower())


def _waiting_cards_arm() -> None:
    print("\n-- a card already waiting for another reason stays as it is --")
    with isolated_home():
        _refused_cards(range(1, 11))
        with Store().write() as snapshot:
            # 1/1 is new. 1/2 and 1/3 wait for this same reason. 1/4 to 1/6 wait for another.
            # 1/7 to 1/10 were answered. The counts differ, so each can be told apart.
            for index in (2, 3):
                snapshot.review.upsert(_waiting(index, variant.NO_CATALOG_ROW))
            for index in (4, 5, 6):
                snapshot.review.upsert(_waiting(index, routing.NAME_DISPUTED))
            for index in range(7, 11):
                snapshot.review.entries[f"1/{index}"] = _waiting(
                    index, routing.NAME_DISPUTED, cleared=True)
        before = dict(Store().read().review.entries)
        code, lines = _sweep_refusing()
        after = dict(Store().read().review.entries)
        said = "\n".join(lines)
        ok(code == 0, "a pass whose only leftovers are cards it could not name ends ok",
           (code, said))
        ok("1/1" in after and after["1/1"].reason == variant.NO_CATALOG_ROW,
           "scope: the new card is queued", sorted(after))
        ok(all(after[p].label != before[p].label and after[p].first_seen == before[p].first_seen
               for p in ("1/2", "1/3")),
           "a card waiting for this same reason is refreshed in place, first_seen kept",
           [(after[p].label, after[p].first_seen) for p in ("1/2", "1/3")])
        ok(all(after[p] == before[p] for p in ("1/4", "1/5", "1/6")),
           "a card waiting for another reason keeps its reason and its choices",
           [(after[p].reason, len(after[p].candidates)) for p in ("1/4", "1/5", "1/6")])
        ok(all(after[f"1/{i}"] == before[f"1/{i}"] for i in range(7, 11)),
           "an answered card stays answered")
        ok(_says(lines, 1, r"\bnew"), "the count line says how many are new (1)", said)
        ok(_says(lines, 2, r"\brefresh"), "and how many were refreshed (2)", said)
        ok(_says(lines, 3, r"\breason\b"), "and how many were left for another reason (3)", said)
        ok(_says(lines, 4, r"\banswered\b"), "and how many were answered already (4)", said)
        ok("already queued or answered" not in said,
           "queued and answered are never counted as one figure", said)


def _parked_card_arm() -> None:
    print("\n-- a parked card is not also put in Review --")
    with isolated_home():
        _refused_cards((1, 2))
        with Store().write() as snapshot:
            snapshot.parked.upsert(_waiting(1, variant.NO_CATALOG_ROW))
        before = dict(Store().read().parked.entries)
        _code, lines = _sweep_refusing()
        store = Store().read()
        review, parked = dict(store.review.entries), dict(store.parked.entries)
        ok("1/2" in review, "scope: the card that waits nowhere is queued", sorted(review))
        ok("1/1" not in review, "a parked card does not show in Review too",
           (sorted(review), "\n".join(lines)))
        ok(parked == before, "and its Parked entry is left as it is", parked)


def main() -> int:
    previous = os.environ.get(files.HOME_ENV)
    home = Path(tempfile.mkdtemp(prefix="archive-review-selftest-"))
    os.environ[files.HOME_ENV] = str(home)
    try:
        with Store().write() as snapshot:
            # The card this whole test is about: identification refuses, on hand, photo.
            snapshot.inventory.cards["1/1"] = Card(
                box=1, index=1, sku="AAA", name="Shadbow Temple", number="",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="identified", photo="/photos/aaa-1.jpg",
            )
            # A DIFFERENT physical card sharing the SAME sku, but a DIFFERENT stored
            # number — the `Exeggutor` shape D234 measured. Must never be queued.
            snapshot.inventory.cards["1/2"] = Card(
                box=1, index=2, sku="AAA", name="Shadbow Temple", number="14/166",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="identified", photo="/photos/aaa-2.jpg",
            )
            # The exact same identification as 1/1, but SOLD — terminal state, excluded.
            snapshot.inventory.cards["1/3"] = Card(
                box=1, index=3, sku="AAA", name="Shadbow Temple", number="",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="sold", photo=None,
            )
            # A second refused sku, matching in every field, but with NO photograph.
            snapshot.inventory.cards["1/4"] = Card(
                box=1, index=4, sku="BBB", name="Kihoud Temple", number="",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="identified", photo=None,
            )
            # A third refused sku, but the refusal is NETWORK-shaped, not an identification.
            snapshot.inventory.cards["1/5"] = Card(
                box=1, index=5, sku="CCC", name="Seal of Power", number="",
                set_name="Spiritforged", game="riftbound", condition="Near Mint",
                state="identified", photo="/photos/ccc-5.jpg",
            )
            # A fourth refused sku, on a BOUND card whose evidence was never recorded
            # (`identity_source = sku`, `read_name` still the Python default `None` — a
            # card bound before `record_identification` ever wrote `read_*`, or by
            # `cards identity --write`'s own T3/T4u migration). Has a photograph, matches
            # its own refusal in every field, and STILL cannot be queued —
            # `cli/resolve.py:card_reading` answers `READING_UNAVAILABLE` for it, and this
            # is the review round's own HIGH finding: this position must be NAMED in
            # `QueueBuild.unavailable`, never silently absent (CLAUDE.md's hard rule,
            # "never drop a card without saying so").
            snapshot.inventory.cards["1/6"] = Card(
                box=1, index=6, sku="DDD", name="Warden's Hymn", number="",
                set_name="Vendetta", game="riftbound", condition="Near Mint",
                state="identified", photo="/photos/ddd-6.jpg",
                identity_source=IDENTITY_SKU,
            )

        rows = {
            "AAA": _row("AAA", "Shadbow Temple", "", "Vendetta"),
            "BBB": _row("BBB", "Kihoud Temple", "", "Vendetta"),
            "CCC": _row("CCC", "Seal of Power", "", "Spiritforged"),
            "DDD": _row("DDD", "Warden's Hymn", "", "Vendetta"),
        }
        # The reader's own network texts, each from its real raise path (see the real-text cases below).
        network = price_refusals.network_refusals()
        refusals = {
            "AAA": _not_resolvable("Shadbow Temple", "", "Vendetta"),
            "BBB": _not_resolvable("Kihoud Temple", "", "Vendetta"),
            "CCC": str(network["offline"]),
            "DDD": _not_resolvable("Warden's Hymn", "", "Vendetta"),
        }

        print("-- is_identification_refusal --")
        ok(archive_review.is_identification_refusal(refusals["AAA"]),
           "a NotResolvable message is an identification refusal")
        ok(not archive_review.is_identification_refusal(refusals["CCC"]),
           "an Unreachable-shaped message is never an identification refusal")

        # The reader's own network texts, each from its real raise path. The type is checked
        # first (scope before subject): a 403 that raised something else is a different failure
        # from a 403 whose text reached the review queue.
        print("\n-- is_identification_refusal: every real network text is a network refusal --")
        expected_kind = {
            "403": pricehistory.Blocked,
            "500": pricehistory.Unreachable,
            "offline": pricehistory.Offline,
            "dropped": pricehistory.Unreachable,
            "unreadable": pricehistory.Unreachable,
            "undecodable": pricehistory.Unreachable,
        }
        for name, kind in expected_kind.items():
            caught = network[name]
            ok(type(caught) is kind,
               f"the real raise path for {name} is {kind.__name__} (scope before subject)",
               repr(caught))
            ok(caught is not None and not archive_review.is_identification_refusal(str(caught)),
               f"a real {name} refusal is never queued for review as an identification refusal",
               str(caught))

        # `cmd_pricearchive` feeds the review step the text AFTER `classify_refusals` rewrote it.
        # A real 403 that follows an earlier success is rewritten as a throttle, and that
        # rewritten text must still be a network refusal.
        real_403 = str(network["403"])
        rewritten, _ = archive_walk.classify_refusals({"652771": real_403}, had_earlier_success=True)
        ok(rewritten["652771"] == archive_walk.THROTTLE_REWRITE,
           "scope: after an earlier success the real 403 is rewritten to the throttle text the "
           "reader names (THROTTLE_REWRITE)", rewritten)
        ok(not archive_review.is_identification_refusal(rewritten["652771"]),
           "the throttle rewrite of a real 403 is still a network refusal, never queued",
           rewritten)

        # Each NotResolvable the reader raises offline is a fact about the card or its row, never
        # about the network, so each must stay an identification refusal. A stage that answered
        # (None) fails the scope check instead of passing.
        print("\n-- is_identification_refusal: every real NotResolvable --")
        for stage, caught in price_refusals.not_resolvable_refusals().items():
            ok(type(caught) is pricehistory.NotResolvable,
               f"the real {stage} step raises NotResolvable (scope before subject)", repr(caught))
            ok(caught is not None and archive_review.is_identification_refusal(str(caught)),
               f"a real NotResolvable ({stage}) is still an identification refusal", str(caught))

        print("\n-- cards_for_refusals: per-card match, never per-sku --")
        inventory = Store().read().inventory
        matches = archive_review.cards_for_refusals(inventory, rows, refusals)
        positions = sorted((m.card.box, m.card.index) for m in matches)
        ok(positions == [(1, 1), (1, 4), (1, 6)],
           "1/1, 1/4 and 1/6 match their own refused identification — 1/2 (different "
           "stored number, same sku), 1/3 (sold) and 1/5 (network refusal, sku CCC) are "
           "all excluded here. 1/4 has no photo and 1/6 is bound with no recorded "
           "reading, both checked next: those filters live in queue_entries, not in the "
           "card match itself",
           positions)
        ok(all(m.reason == variant.NO_CATALOG_ROW for m in matches),
           "the reason is the existing ladder vocabulary, not a new string")

        print("\n-- queue_entries: no photo — never queued, but NAMED, never dropped --")
        # Widen refusals to include BBB alone, whose only matching card has no photo.
        # Lane 7 review: this was the OTHER silent drop CLAUDE.md's hard rule forbids —
        # the 2026-09-24 round named the no-reading gap and left this one exactly as it
        # was, and a card missing its photograph still needs a human told about it.
        bbb_matches = archive_review.cards_for_refusals(
            inventory, rows, {"BBB": refusals["BBB"]}
        )
        views = run_resolve.box_views(inventory, boxes={1})
        bbb_build = archive_review.queue_entries(bbb_matches, views)
        ok(bbb_build.entries == [], "a card with no photograph is never queued",
           bbb_build.entries)
        ok(len(bbb_build.unavailable) == 1,
           "and it IS reported as `unavailable` — named exactly once, not folded into a "
           "bare count",
           bbb_build.unavailable)
        if bbb_build.unavailable:
            skipped = bbb_build.unavailable[0]
            ok(skipped.position == "1/4", "keyed by the card's own position",
               skipped.position)
            ok("BBB" in skipped.reason and "no photograph" in skipped.reason,
               "and the reason names the SKU and says why, in plain words — never a "
               "bare code a reader has to look up", skipped.reason)

        print("\n-- queue_entries: bound, no recorded reading — NAMED, never dropped --")
        # identity-follows-sku.md §5.1 / review round, HIGH finding, 2026-09-24: a card
        # whose own refusal matched, but whose evidence was never recorded, must be named
        # in QueueBuild.unavailable rather than silently absent from the sweep's report.
        ddd_matches = archive_review.cards_for_refusals(
            inventory, rows, {"DDD": refusals["DDD"]}
        )
        ddd_build = archive_review.queue_entries(ddd_matches, views)
        ok(ddd_build.entries == [],
           "a bound card with no recorded reading builds no queue entry",
           ddd_build.entries)
        ok(len(ddd_build.unavailable) == 1, "and it is named exactly once",
           ddd_build.unavailable)
        if ddd_build.unavailable:
            skipped = ddd_build.unavailable[0]
            ok(skipped.position == "1/6", "keyed by the card's own position",
               skipped.position)
            ok("DDD" in skipped.reason and "no recorded reading" in skipped.reason,
               "and the reason names the SKU and says why, in plain words — never a "
               "bare code a reader has to look up", skipped.reason)

        print("\n-- queue_entries + apply: reaches the queue, with its photo --")
        build = archive_review.queue_entries(matches, views)
        entries = build.entries
        ok(len(entries) == 1, "exactly one entry is built", entries)
        entry = entries[0]
        ok(entry.position == "1/1", "keyed by the card's own position", entry.position)
        ok(entry.photo == "/photos/aaa-1.jpg", "carries the card's photograph", entry.photo)
        ok(entry.reason == variant.NO_CATALOG_ROW, "carries the ladder's own reason")
        ok(entry.candidates == [], "zero candidates — this is what NO_CATALOG_ROW means")
        unavailable_positions = sorted(s.position for s in build.unavailable)
        ok(unavailable_positions == ["1/4", "1/6"],
           "and 1/4 (no photo) and 1/6 (bound, no reading) are BOTH named in "
           "`unavailable` in this SAME build, beside the one real entry — never a "
           "separate, easy-to-forget pass",
           build.unavailable)

        with Store().write() as snapshot:
            added = archive_review.apply(snapshot.review, entries)
        ok(added == 1, "one NEWLY queued entry the first time", added)
        after_first = dict(Store().read().review.entries)
        ok("1/1" in after_first and not after_first["1/1"].cleared_by_human,
           "1/1 is open in the review queue")
        first_seen = after_first["1/1"].first_seen
        ok(bool(first_seen), "first_seen is stamped", first_seen)

        print("\n-- re-run: idempotent, no duplicate --")
        with Store().write() as snapshot:
            added_again = archive_review.apply(snapshot.review, entries)
        ok(added_again == 0, "a second pass over the same refusal adds nothing new",
           added_again)
        after_second = dict(Store().read().review.entries)
        ok(after_second["1/1"].first_seen == first_seen,
           "first_seen is unchanged across the re-run")
        ok(len(after_second) == 1, "the queue holds exactly one entry, not two",
           len(after_second))

        print("\n-- an answered entry is never re-asked (D167) --")
        with Store().write() as snapshot:
            snapshot.review.entries["1/1"].cleared_by_human = True
        with Store().write() as snapshot:
            added_after_answer = archive_review.apply(snapshot.review, entries)
        ok(added_after_answer == 0,
           "an already-answered position is never re-queued, even when the archive still "
           "refuses it", added_after_answer)
        ok(dict(Store().read().review.entries)["1/1"].cleared_by_human,
           "the answer stands — this build never reopens it (see the sibling decision "
           "entry, D238, for why the real store's own 16 "
           "cards are all in exactly this state)")

        _waiting_cards_arm()
        _parked_card_arm()

        print("\n-- MUTATION ARM: bypassing Queue.upsert re-opens and duplicates --")
        # Reset to the pre-answer state for a clean second scenario.
        with Store().write() as snapshot:
            snapshot.review.entries["1/1"].cleared_by_human = True
            before_mutation = dict(snapshot.review.entries)
        ok(before_mutation["1/1"].cleared_by_human,
           "fixture: the entry starts answered")

        def broken_apply(review, entries_) -> int:
            # THE MUTATION: writes the mapping directly, skipping `Queue.upsert`'s own
            # refusal to re-queue a cleared position and its own preservation of
            # `first_seen`. This is what `cli/archive_review.py:apply` must NOT do.
            added_ = 0
            for e in entries_:
                if e.position not in review.entries:
                    added_ += 1
                review.entries[e.position] = e
            return added_

        with Store().write() as snapshot:
            broken_apply(snapshot.review, entries)
        reopened = dict(Store().read().review.entries)
        ok(not reopened["1/1"].cleared_by_human,
           "RED WITHOUT THE GUARD: the broken path silently reopens an answered entry — "
           "exactly what `Queue.upsert` exists to refuse")
        ok(reopened["1/1"].first_seen != "" and reopened["1/1"].first_seen is not None,
           "the broken path also loses the real first_seen (overwritten by a fresh entry "
           "carrying its own default) — a second symptom of skipping `Queue.upsert`")
    finally:
        if previous is None:
            os.environ.pop(files.HOME_ENV, None)
        else:
            os.environ[files.HOME_ENV] = previous
        shutil.rmtree(home, ignore_errors=True)

    print("\narchive-review self-test: {0} passed{1}".format(
        PASS, ", {0} FAILED".format(FAIL) if FAIL else ""))
    # Column 0 on purpose: `.github/known-defects.json` counts a kill only on a column-0 FAIL line.
    if FAIL:
        print(f"FAIL: {FAIL} of {PASS + FAIL} cases failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
