#!/usr/bin/env python3
"""`pipeline/identity_binding.py` — the migration's classifier and the merged D242
report (`docs/specs/identity-follows-sku.md` §5.5, §7, lane 2) — proved against literal
fixtures. No store, no network, no `Store()` — every function under test is pure, over plain
`store.master.Card`/`store.skus.SkuRow` objects built in memory.

Protects: The identity migration classifier and its report give every class in order and exclude human-bound cards.
Governs: D242

WHAT THIS PROVES, in the lane's own words (§11's "done when" line): "every class and its
order, the human-bound exclusion, and both report halves."

  EVERY CLASS, IN ORDER   one arm per T1/T2/T3/T4s/T4u/T5/T6/`sku_unknown`, plus one arm
                          proving T3 is tested BEFORE T5 — a human act on a disputing read
                          must derive, never hold, because ordering is the whole of §7.2's
                          table.
  THE HUMAN-BOUND          §5.5's own exclusion: `audit()`'s name half/number half must
  EXCLUSION                 never flag a card `bound_by` an `answer`/`group_answer`/
                          `correction`/`confirm` act, even when its read genuinely disputes
                          its row — "a human who chose that SKU off the photograph has
                          already answered the report's question."
  BOTH REPORT HALVES       §4.3's three audit failures (identity drift, SKU absent from the
                          table, rarity disagreement) AND §5.5's name half/number half —
                          proved to fire and proved to stay silent when nothing is wrong
                          (`verification-cry-wolf-guard-is-spent`'s own worry).

Every arm is a MEASUREMENT or a REFUSAL over a fixture built to need it, never a
restatement of the code — `scripts/identity-store-selftest.py`'s own rule, carried over.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Dict, Optional

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import identity_binding as ib  # noqa: E402
from store.master import (  # noqa: E402
    IDENTIFIED,
    IDENTITY_SKU,
    Card,
)
from store.skus import SkuRow  # noqa: E402

PASS = 0
FAIL = 0


def ok(condition: bool, label: str, detail: object = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"  FAIL   {label}")
        if detail != "":
            for line in str(detail).splitlines()[:8]:
                print(f"         {line}")


# ------------------------------------------------------------------------------ the fixtures


def sku_row(
    sku: str, name: str, number: str, *, line: str = "Pokemon", set_name: str = "Sword & Shield",
    rarity: str = "Common", market: str = "1.00", condition: str = "Near Mint",
) -> SkuRow:
    """One `SkuRow`, the six fact cells and a `raw` shaped exactly as `pipeline/skus.py:
    row_from_csv` builds it, so `held_review_candidates`'s own reads off `.raw` (the SKU,
    the market price) have something real to find."""
    return SkuRow(
        product_line=line, set_name=set_name, product_name=name, number=number,
        rarity=rarity, condition=condition, grade="Near Mint", printing=None,
        first_seen=1, last_seen=1, source="fixture.csv", raw={
            "TCGplayer Id": sku, "Product Line": line, "Set Name": set_name,
            "Product Name": name, "Number": number, "Rarity": rarity,
            "Condition": condition, "TCG Market Price": market,
        },
    )


def card(
    key_suffix: int, *, sku: Optional[str], game: str = "pokemon", state: str = IDENTIFIED,
    name: Optional[str] = None, number: Optional[str] = None, printed_total: Optional[str] = None,
    cid: Optional[str] = None, captured_at: str = "2026-01-01T00:00:00+00:00",
    identity_source: Optional[str] = None, bound_by: Optional[str] = None,
    read_name: Optional[str] = None, read_number: Optional[str] = None,
    read_printed_total: Optional[str] = None,
) -> Card:
    return Card(
        box=1, index=key_suffix, sku=sku, game=game, state=state, captured_at=captured_at,
        name=name, number=number, printed_total=printed_total, cid=cid,
        identity_source=identity_source, bound_by=bound_by, read_name=read_name,
        read_number=read_number, read_printed_total=read_printed_total,
    )


def main() -> int:
    # ------------------------------------------------------------------ number_agrees (§6)
    print("number_agrees (§6, 'equal or blank')")
    ok(ib.number_agrees("number_and_printed_total", "24", "132", "024/132"),
       "Pokemon: zero-padded read composes to the row's own cell")
    ok(ib.number_agrees("number_and_printed_total", None, None, "024/132"),
       "Pokemon: blank read is no evidence — agrees")
    ok(ib.number_agrees("number_and_printed_total", "24", None, "024/132"),
       "Pokemon: half a pair (no denominator) is blank too — agrees")
    ok(not ib.number_agrees("number_and_printed_total", "61", "298", "276/298"),
       "Pokemon: a genuinely different number disagrees")
    ok(ib.number_agrees("printed_code", "179/298", None, "179/298"),
       "Riftbound: verbatim match agrees")
    ok(ib.number_agrees("printed_code", "UNL - 150/219", None, "150/219"),
       "Riftbound: a glued set code strips (D55/D67) and then agrees")
    ok(ib.number_agrees("printed_code", None, None, "150/219"),
       "Riftbound: blank read agrees")
    ok(not ib.number_agrees("printed_code", "179/298", None, "066a/298"),
       "Riftbound: a genuinely different identifier disagrees")
    ok(not ib.number_agrees("number_and_printed_total", "84/198", None, "084/132"),
       "Pokemon: a read carrying its own /total judges on it with no printed_total — 198 vs 132 disagrees")
    ok(ib.number_agrees("number_and_printed_total", "84/132", None, "084/132"),
       "Pokemon: a read carrying its own /total, none stored, agrees when the total matches")
    ok(ib.number_agrees("number_and_printed_total", "84", None, "084/132"),
       "Pokemon: a bare number with no total stays blank — agrees (documented)")
    ok(ib.number_agrees("number_and_printed_total", "SVI 084/132", None, "084/132"),
       "Pokemon: a glued set code strips before the own-total fold, none stored — agrees")
    ok(ib.number_agrees("number_and_printed_total", "84/", None, "084/132"),
       "Pokemon: a one-sided slash (84/) carries no total — blank, agrees")
    ok(ib.number_agrees("number_and_printed_total", "/132", None, "084/132"),
       "Pokemon: a one-sided slash (/132) carries no number — blank, agrees")
    wrong = ib.classify_card(
        sku="700", game="pokemon", row=sku_row("700", "Pikachu", "084/132"),
        read_name="Pikachu", read_number="84/198", read_printed_total=None, human_sku=None,
        products_by_line={},
    )
    ok(wrong.cls == ib.T4U,
       "classify_card: Pikachu 84/198 (no stored total) against 084/132 is a number move (T4U), not T1",
       wrong.cls)

    # ------------------------------------------------------------------- name_fold_matches
    print("\nname_fold_matches (T1's own test)")
    ok(ib.name_fold_matches("Pikachu", "Pikachu"), "byte-identical folds equal")
    ok(ib.name_fold_matches("pikachu", "Pikachu"), "case is folded")
    ok(ib.name_fold_matches("Stufful - 111/132", "Stufful"),
       "an embedded collector number is folded away on the read side too")
    ok(ib.name_fold_matches("Rengar, Unseen", "Rengar, Unseen (Alternate Art)"),
       "a catalog qualifier is folded away — this is the FOLD test, not the uniqueness one")
    ok(not ib.name_fold_matches("Corfish", "Corphish"), "a near miss is NOT an exact fold")
    ok(not ib.name_fold_matches("", "Pikachu"), "a blank read matches nothing")

    # --------------------------------------------------------- product ambiguity (D162)
    print("\ndistinct_products_by_line / matching_products (D162, T4s vs T4u)")
    unique_skus: Dict[str, SkuRow] = {
        "300": sku_row("300", "Aspirant's Climb", "276/298"),
    }
    by_line = ib.distinct_products_by_line(unique_skus)
    unique_products = ib.matching_products("Aspirant's Climb", by_line["Pokemon"])
    ok(len(unique_products) == 1, "one product named 'Aspirant's Climb' -> unique (T4u)",
       unique_products)

    ambiguous_skus: Dict[str, SkuRow] = {
        "301": sku_row("301", "Swain, Visionary", "065/100"),
        "302": sku_row("302", "Swain, Visionary", "065/166"),
    }
    by_line2 = ib.distinct_products_by_line(ambiguous_skus)
    ambiguous_products = ib.matching_products("Swain, Visionary", by_line2["Pokemon"])
    ok(len(ambiguous_products) == 2,
       "two products share 'Swain, Visionary' -> ambiguous (T4s)", ambiguous_products)

    two_conditions: Dict[str, SkuRow] = {
        "303": sku_row("303", "Pikachu", "025/202"),
        "304": sku_row("304", "Pikachu", "025/202", rarity="Common"),
    }
    dedup_line = ib.distinct_products_by_line(two_conditions)
    ok(len(dedup_line["Pokemon"]) == 1,
       "two SKUs, same (set, name, number) — one PRODUCT, conditions collapsed",
       dedup_line["Pokemon"])

    # ------------------------------------------------------------- newest_human_sku (§3.1)
    print("\nnewest_human_sku (§3.1's '6/53' finding, the replay's own newest-human-act check)")
    events = [
        {"at": "2026-01-01T00:00:00+00:00", "event": "answered", "position": "1/1",
         "sku": "111"},
    ]
    ok(ib.newest_human_sku(events, "1/1", "2026-01-01T00:00:00+00:00") == "111",
       "one qualifying answered event is found")
    ok(ib.newest_human_sku(events, "1/2", "2026-01-01T00:00:00+00:00") is None,
       "a different position finds nothing")
    ok(ib.newest_human_sku([], "1/1", "2026-01-01T00:00:00+00:00") is None,
       "no events at all -> None, never a guess")

    reused_position = [
        {"at": "2026-01-01T00:00:00+00:00", "event": "answered", "position": "1/1",
         "sku": "OLD-SKU"},
    ]
    ok(ib.newest_human_sku(reused_position, "1/1", "2026-02-01T00:00:00+00:00") is None,
       "an answer BEFORE this card's own captured_at belongs to the card that used to sit "
       "at this position (the '6/53' finding) — never credited to this one")

    newest_wins = [
        {"at": "2026-01-01T00:00:00+00:00", "event": "answered", "position": "1/1",
         "sku": "111"},
        {"at": "2026-01-02T00:00:00+00:00", "event": "sku_corrected", "position": "1/1",
         "sku": "222"},
    ]
    ok(ib.newest_human_sku(newest_wins, "1/1", "2026-01-01T00:00:00+00:00") == "222",
       "the NEWEST human act wins — a correction overrides its own earlier answer")

    # ---------------------------------------------------------------- backfill_read (§3.4)
    print("\nbackfill_read (§3.4, keyed by photograph digest)")
    identifications = {
        "digest-a": {"identification": {"name": "Read Name", "number": "1",
                                         "printed_total": "236"}},
    }
    ok(ib.backfill_read("digest-a", identifications, "Old", "0", "0")
       == ("Read Name", "1", "236"),
       "a matching digest wins over the card's current fields")
    ok(ib.backfill_read("digest-missing", identifications, "Old", "0", "0")
       == ("Old", "0", "0"),
       "no matching digest falls back to the card's current fields")
    ok(ib.backfill_read(None, identifications, "Old", "0", "0") == ("Old", "0", "0"),
       "no cid at all falls back too — never a KeyError")

    # A STORED READING IS NEVER REPLACED BY THE LISTING'S OWN NAME. A bound card's identity
    # fields are the SKU's, so a fallback onto them erases what the camera read.
    stored_row = sku_row("450", "Punch First", "010/202")

    def stored(read_name, read_number, read_total, *, cid, identifications):
        bound = card(
            20, sku="450", identity_source=IDENTITY_SKU, bound_by="join", cid=cid,
            name="Punch First", number="010", printed_total="202", read_name=read_name,
            read_number=read_number, read_printed_total=read_total,
        )
        got = ib.plan_migration([bound], {"450": stored_row}, [], identifications).plans[0]
        return got.read_name, got.read_number, got.read_printed_total

    old_photo = {"digest-old": {"identification": {
        "name": "Punch First", "number": "10", "printed_total": "202"}}}
    newer = ("Riposte", "44", "202")
    got = stored(*newer, cid="digest-none", identifications=old_photo)
    ok(got == newer, "no identification matches the cid: the stored reading is kept", got)
    got = stored(*newer, cid="digest-old", identifications=old_photo)
    ok(got == newer,
       "the matching identification is the first photograph's (the free reader's path): "
       "the stored reading is kept", got)
    got = stored("", "44", "202", cid="digest-old", identifications=old_photo)
    ok(got == ("", "44", "202"), "a stored blank name is a reading too, and is kept", got)
    got = stored(None, None, None, cid="digest-old", identifications=old_photo)
    ok(got == ("Punch First", "10", "202"),
       "control: a card with no stored reading is still backfilled from its identification", got)

    # ------------------------------------------------------------------- classify_card
    print("\nclassify_card — every class, tested in §7.2's own order")

    pokemon_row = sku_row("400", "Pikachu", "025/202")
    products = {"Pokemon": [pokemon_row]}

    t1 = ib.classify_card(
        sku="400", game="pokemon", row=pokemon_row, read_name="Pikachu",
        read_number="25", read_printed_total="202", human_sku=None,
        products_by_line=products,
    )
    ok(t1.cls == ib.T1 and t1.new_name == "Pikachu" and t1.new_number == "025",
       "T1: exact fold match, number agrees — derives", t1)

    t2 = ib.classify_card(
        sku="400", game="pokemon", row=pokemon_row, read_name="Pikcahu",
        read_number="25", read_printed_total="202", human_sku=None,
        products_by_line=products,
    )
    ok(t2.cls == ib.T2, "T2: a near miss, not disputed, number agrees — derives", t2)

    t3 = ib.classify_card(
        sku="400", game="pokemon", row=pokemon_row, read_name="totally wrong reading",
        read_number="999", read_printed_total="999", human_sku="400",
        products_by_line=products,
    )
    ok(t3.cls == ib.T3 and t3.new_name == "Pikachu",
       "T3: a human act chose this exact SKU — derives, EVEN THOUGH the read disputes it "
       "on both name and number (ordering: T3 is tested before T5)", t3)

    t4u_row = sku_row("401", "Aspirant's Climb", "276/298")
    t4u = ib.classify_card(
        sku="401", game="pokemon", row=t4u_row, read_name="Aspirant's Climb",
        read_number="61", read_printed_total="298", human_sku=None,
        products_by_line={"Pokemon": [t4u_row]},
    )
    ok(t4u.cls == ib.T4U and t4u.new_number == "276",
       "T4u: number disagrees, name names exactly one product (D162) — derives", t4u)

    swain_a = sku_row("402", "Swain, Visionary", "065/100")
    swain_b = sku_row("403", "Swain, Visionary", "065/166")
    t4s = ib.classify_card(
        sku="402", game="pokemon", row=swain_a, read_name="Swain, Visionary",
        read_number="065", read_printed_total="166", human_sku=None,
        products_by_line={"Pokemon": [swain_a, swain_b]},
    )
    ok(t4s.cls == ib.T4S,
       "T4s: number disagrees, name names two products — HELD, never derives", t4s)

    t5 = ib.classify_card(
        sku="400", game="pokemon", row=pokemon_row, read_name="Something else entirely",
        read_number="25", read_printed_total="202", human_sku=None,
        products_by_line=products,
    )
    ok(t5.cls == ib.T5, "T5: read name disputes the row, no human act — HELD", t5)

    t5_blank = ib.classify_card(
        sku="400", game="pokemon", row=pokemon_row, read_name=None,
        read_number="25", read_printed_total="202", human_sku=None,
        products_by_line=products,
    )
    ok(t5_blank.cls == ib.T5, "T5: a blank read name — HELD, never a guessed agreement",
       t5_blank)

    t6 = ib.classify_card(
        sku=None, game="pokemon", row=None, read_name="Bulbasaur", read_number="1",
        read_printed_total="202", human_sku=None, products_by_line=products,
    )
    ok(t6.cls == ib.T6, "T6: no SKU at all — nothing to derive", t6)

    unknown = ib.classify_card(
        sku="999999", game="pokemon", row=None, read_name="Mystery", read_number="1",
        read_printed_total="1", human_sku=None, products_by_line=products,
    )
    ok(unknown.cls == ib.SKU_UNKNOWN,
       "a SKU absent from the table — sku_unknown, bind_sku would refuse it too", unknown)

    other_line = sku_row(
        "404", "Pikachu", "025/202", line="Riftbound League of Legends Trading Card Game",
    )

    def on_other_line(*, game="pokemon", read_name="Pikachu", human_sku=None, bound_by=None):
        return ib.classify_card(
            sku="404", game=game, row=other_line, read_name=read_name, read_number="25",
            read_printed_total="202", human_sku=human_sku, products_by_line=products,
            identity_source=IDENTITY_SKU if bound_by else None, bound_by=bound_by,
        ).cls

    got = on_other_line(bound_by="confirm")
    ok(got == ib.GAME_MISMATCH, "game_mismatch is tested before settled", got)
    got = on_other_line(human_sku="404")
    ok(got == ib.GAME_MISMATCH, "game_mismatch is tested before T3", got)
    got = on_other_line(read_name="Something else entirely")
    ok(got == ib.GAME_MISMATCH, "game_mismatch is tested before T5", got)
    got = on_other_line(game="misc", bound_by="confirm")
    ok(got == ib.SETTLED,
       "control: a game with no product line (misc) is never a mismatch", got)

    ok(ib.derives(ib.T1) and ib.derives(ib.T2) and ib.derives(ib.T3) and ib.derives(ib.T4U),
       "derives() is exactly T1/T2/T3/T4u")
    ok(ib.held(ib.T4S) and ib.held(ib.T5) and not ib.held(ib.T1),
       "held() is exactly T4s/T5")
    ok(not (set(ib.DERIVING_CLASSES) & set(ib.HELD_CLASSES)),
       "no class is ever both — the ladder's own invariant")

    # ------------------------------------------------------------------- audit() — §4.3
    print("\naudit() — §4.3's three failures, silent when nothing is wrong")
    clean_row = sku_row("500", "Charmander", "004/202")
    clean_card = card(
        1, sku="500", identity_source=IDENTITY_SKU, bound_by="migration",
        name="Charmander", number="004", printed_total="202",
    )
    clean_card.rarity = clean_row.rarity
    clean_card.set_name = clean_row.set_name
    clean_card.condition = clean_row.condition
    findings = ib.audit([clean_card], {"500": clean_row}, set())
    ok(not findings.identity_drift and not findings.sku_not_in_table
       and not findings.rarity_disagreement,
       "a correctly-bound card, alone, raises NOTHING — a guard silent when it should be",
       findings)

    drifted_row = sku_row("501", "Squirtle (reprint)", "007/202")
    drifted_card = card(
        2, sku="501", identity_source=IDENTITY_SKU, bound_by="migration",
        name="Squirtle", number="007", printed_total="202",
    )
    findings2 = ib.audit([drifted_card], {"501": drifted_row}, set())
    ok(findings2.identity_drift == [(drifted_card.key, "501")],
       "a bound card whose stored identity no longer equals its SKU row — CAUGHT",
       findings2.identity_drift)

    missing_card = card(3, sku="502")
    findings3 = ib.audit([missing_card], {}, {"777"})
    ok((missing_card.key, "502") in findings3.sku_not_in_table,
       "a card whose SKU is absent from the table — CAUGHT")
    ok(("listings", "777") in findings3.sku_not_in_table,
       "a `listings` SKU absent from the table — CAUGHT too (§4.3's second bullet)")

    disagreeing = {
        "503": sku_row("503", "Charmander", "004/202", rarity="Common"),
        "504": sku_row("504", "Charmander", "004/202", rarity="Rare"),
    }
    findings4 = ib.audit([], disagreeing, set())
    ok(len(findings4.rarity_disagreement) == 1,
       "one product whose SKUs disagree on rarity — CAUGHT (§4.3's third bullet)",
       findings4.rarity_disagreement)

    two_numbers = {
        "505": sku_row("505", "Charmander", "004/202", rarity="Common"),
        "506": sku_row("506", "Charmander", "005/202", rarity="Rare"),
    }
    findings_numbers = ib.audit([], two_numbers, set())
    ok(not findings_numbers.rarity_disagreement,
       "control: one name on two numbers is two products, so two rarities disagree with nothing",
       findings_numbers.rarity_disagreement)

    # ----------------------------------------------- the approved-bound exclusion (§5.5)
    print("\nthe approved-bound exclusion (§5.5, D242's replacement)")
    disputing_row = sku_row("600", "Rell, Magnetic Storm", "100/298")
    automatic_card = card(
        4, sku="600", identity_source=IDENTITY_SKU, bound_by="join",
        read_name="Rell, Noxus", read_number="100", read_printed_total="298",
    )
    automatic_card.name = disputing_row.product_name
    automatic_card.number = "100"
    automatic_card.printed_total = "298"
    automatic_card.rarity = disputing_row.rarity
    automatic_card.set_name = disputing_row.set_name
    automatic_card.condition = disputing_row.condition
    findings5 = ib.audit([automatic_card], {"600": disputing_row}, set())
    ok(automatic_card.key in findings5.name_half,
       "an AUTOMATICALLY bound card (bound_by=join) whose read disputes its row — CAUGHT "
       "in the name half", findings5.name_half)

    confirmed_card = card(
        5, sku="600", identity_source=IDENTITY_SKU, bound_by="confirm",
        read_name="Rell, Noxus", read_number="100", read_printed_total="298",
    )
    confirmed_card.name = disputing_row.product_name
    confirmed_card.number = "100"
    confirmed_card.printed_total = "298"
    confirmed_card.rarity = disputing_row.rarity
    confirmed_card.set_name = disputing_row.set_name
    confirmed_card.condition = disputing_row.condition
    findings6 = ib.audit([confirmed_card], {"600": disputing_row}, set())
    ok(confirmed_card.key not in findings6.name_half,
       "the IDENTICAL dispute, but bound_by=confirm — SILENT. A human already answered "
       "this report's question (§5.5's own words), and a guard that goes red on an "
       "answered question is spent", findings6.name_half)
    for act in ("answer", "group_answer", "correction"):
        excluded = card(
            6, sku="600", identity_source=IDENTITY_SKU, bound_by=act,
            read_name="Rell, Noxus", read_number="100", read_printed_total="298",
        )
        excluded.name = disputing_row.product_name
        excluded.number = "100"
        excluded.printed_total = "298"
        findings_act = ib.audit([excluded], {"600": disputing_row}, set())
        ok(excluded.key not in findings_act.name_half,
           f"bound_by={act!r} is excluded too — every member of APPROVED_BOUND_BY")

    # REVIEWED HIGH, 2026-09-24: `migration` belongs in the exclusion too — without it,
    # every card the press itself bound reports its own approved dispute FOREVER, on every
    # future preview, which is exactly the cry-wolf failure §5.5 exists to prevent.
    migration_card = card(
        9, sku="600", identity_source=IDENTITY_SKU, bound_by="migration",
        read_name="Rell, Noxus", read_number="100", read_printed_total="298",
    )
    migration_card.name = disputing_row.product_name
    migration_card.number = "100"
    migration_card.printed_total = "298"
    migration_card.rarity = disputing_row.rarity
    migration_card.set_name = disputing_row.set_name
    migration_card.condition = disputing_row.condition
    findings_migration = ib.audit([migration_card], {"600": disputing_row}, set())
    ok(migration_card.key not in findings_migration.name_half,
       "bound_by='migration' is excluded too — the owner approved this dispute AT "
       "MIGRATION TIME (ruling 2, '38 disputed names... listed once'); reporting it again "
       "on every later preview is the bug this fix closes (RED before, GREEN after)",
       findings_migration.name_half)
    ok(not findings_migration.identity_drift,
       "identity_drift is UNAFFECTED by the exclusion — this card's stored identity still "
       "matches its SKU row, so there is nothing to drift-catch here", findings_migration)

    drifted_migration_row = sku_row("601", "Rell, Magnetic Storm (reprint)", "100/298")
    drifted_migration_card = card(
        10, sku="601", identity_source=IDENTITY_SKU, bound_by="migration",
        name="Rell, Magnetic Storm", number="100", printed_total="298",
    )
    drifted_migration_card.rarity = drifted_migration_row.rarity
    drifted_migration_card.set_name = drifted_migration_row.set_name
    drifted_migration_card.condition = drifted_migration_row.condition
    findings_migration_drift = ib.audit(
        [drifted_migration_card], {"601": drifted_migration_row}, set(),
    )
    drifted_keys = [key for key, _sku in findings_migration_drift.identity_drift]
    ok(drifted_migration_card.key in drifted_keys,
       "identity_drift STILL catches a migration-bound card whose SKU facts changed since "
       "(a real TCGplayer rename, §9 risk 3) — the exclusion is name_half/number_half only",
       findings_migration_drift.identity_drift)

    number_disputing = card(
        7, sku="600", identity_source=IDENTITY_SKU, bound_by="join",
        read_name="Rell, Magnetic Storm", read_number="999", read_printed_total="298",
    )
    number_disputing.name = disputing_row.product_name
    number_disputing.number = "100"
    number_disputing.printed_total = "298"
    findings7 = ib.audit([number_disputing], {"600": disputing_row}, set())
    ok(number_disputing.key in findings7.number_half,
       "the number half fires independently of the name half", findings7.number_half)

    # ------------------------------------------------------- held_review_candidates (§7.3)
    print("\nheld_review_candidates — D253's two sets plus the SKU's own row")
    candidates = ib.held_review_candidates(
        swain_a, "pokemon", "Swain, Visionary", "065", "166",
        {"Pokemon": [swain_a, swain_b]},
    )
    tags = {c["sku"]: c.get("found_by") for c in candidates}
    ok(tags.get("402") == "listing", "the card's own bound SKU is tagged `listing`", tags)
    ok(tags.get("403") == "name",
       "the OTHER product this name also names is tagged `name` (D253's name set)", tags)
    ok(len(candidates) == 2, "no product is listed twice", candidates)

    # THE CHOICES ARE THE LISTABLE ROWS. Each product's table order starts with a played row.
    def offered(
        rows, *, detected=None, claimed=None, condition="Near Mint", read_name="Abra",
        read_number=None, read_total=None, bound="800", game="pokemon", keep_bound=False,
    ):
        table = {row.raw["TCGplayer Id"]: row for row in rows}
        held_card = card(
            21, sku=bound, game=game, read_name=read_name, read_number=read_number,
            read_printed_total=read_total,
        )
        held_card.detected_finish = detected
        held_card.metadata_finish = claimed
        held_card.condition = condition
        plan = ib.plan_migration([held_card], table, [], {})
        entry_ = ib.held_review_entry(held_card, table[bound], plan)
        return sorted(c["sku"] for c in entry_.candidates if keep_bound or c["sku"] != bound)

    listing = sku_row("800", "Wrong Card", "001/202")
    abra = [
        listing,
        sku_row("801", "Abra", "063/202", condition="Lightly Played"),
        sku_row("802", "Abra", "063/202", condition="Near Mint"),
        sku_row("803", "Abra", "063/202", condition="Near Mint Holofoil"),
        sku_row("804", "Abra", "063/202", condition="Near Mint Reverse Holofoil"),
        sku_row("805", "Abra", "063/202", condition="Lightly Played Holofoil"),
    ]
    got = offered(abra, detected="holo")
    ok(got == ["803"],
       "a camera-read finish offers that finish's listable row only, whatever the listing's "
       "condition on the card says", got)
    got = offered(abra, claimed="holo")
    ok(got == ["803"], "a claimed finish offers that finish's listable row only", got)
    got = offered(abra)
    ok(got == ["802", "803", "804"],
       "an unknown finish offers one listable row per finish, never a played one", got)
    by_number = [
        listing,
        sku_row("811", "Kadabra", "064/202", condition="Damaged"),
        sku_row("812", "Kadabra", "064/202", condition="Near Mint"),
    ]
    got = offered(by_number, read_number="64", read_total="202")
    ok(got == ["812"], "a product found by the read number offers its listable row too", got)
    sealed = [listing, sku_row("821", "Abra Box", "", condition="Unopened")]
    got = offered(sealed, read_name="Abra Box")
    ok(got == ["821"], "control: a sealed product's Unopened row is still offered", got)

    twins = [
        sku_row("830", "Eevee", "133/202"),
        sku_row("831", "Eevee (Pokemon Center Exclusive)", "133/202"),
    ]
    got = offered(twins, bound="830", read_name="Eevee")
    ok(got == ["831"],
       "a different product with the listing's own set and number is offered too", got)

    own = [
        sku_row("840", "Abra", "063/202", condition="Near Mint"),
        sku_row("841", "Abra", "063/202", condition="Near Mint Holofoil"),
    ]
    got = offered(own, bound="840", detected="holo", keep_bound=True)
    ok(got == ["840", "841"],
       "a holo-read card held on a non-foil listing is offered the listing's row and the "
       "Holofoil row of the same product", got)

    # One product in several finishes stays ONE product to D162's uniqueness question.
    finishes = {r.raw["TCGplayer Id"]: r for r in abra[1:]}
    one = ib.plan_migration(
        [card(22, sku="802", cid="digest-abra")], finishes, [],
        {"digest-abra": {"identification": {
            "name": "Abra", "number": "9", "printed_total": "202"}}},
    )
    ok(one.plans[0].cls == ib.T4U,
       "control: one name in several finish rows is still unique (T4u), never held",
       one.plans[0].cls)

    entry = ib.held_review_entry(
        card(8, sku="402", state=IDENTIFIED, read_name="Swain, Visionary",
             read_number="065", read_printed_total="166"),
        swain_a, ib.plan_migration([], {"402": swain_a, "403": swain_b}, [], {}),
    )
    ok(entry.reason == "listing_disputed", "the review entry's reason is +listing_disputed",
       entry.reason)
    ok(entry.candidates and entry.candidates[0]["sku"] == "402",
       "the entry's own candidates lead with the bound SKU's row", entry.candidates)

    # ---------------------------------------------------- already_cleared (§7.3, HIGH fix)
    print("\nalready_cleared — BOTH queues, not just review (2026-09-24 review finding)")

    class _FakeEntry:
        def __init__(self, reason: str, cleared: bool):
            self.reason = reason
            self.cleared_by_human = cleared

    ok(ib.already_cleared({}, {}, "1/1") is None,
       "neither queue holds anything for this position — nothing blocks it")
    ok(ib.already_cleared({"1/1": _FakeEntry("no_catalog_row", False)}, {}, "1/1") is None,
       "an OPEN (unanswered) review entry does not block — only a CLEARED one does")
    ok(ib.already_cleared(
        {"1/1": _FakeEntry("no_catalog_row", True)}, {}, "1/1",
    ) == ("review", "no_catalog_row"),
       "a human-cleared REVIEW entry blocks and names its queue and reason")
    # THE REPRODUCTION: a card set aside with D37's stand-down sits in PARKED, never
    # REVIEW — `cli/cmd_cards.py`'s own `--write` loop used to check `snapshot.review.
    # entries` alone and missed this, opening a new `listing_disputed` entry over a
    # position a human had already cleared under `set_ambiguous`. RED on 27334bed.
    ok(ib.already_cleared(
        {}, {"3/747": _FakeEntry("set_ambiguous", True)}, "3/747",
    ) == ("parked", "set_ambiguous"),
       "a human-cleared PARKED entry blocks too, and is told apart from a review one — "
       "GREEN after the fix", "3/747 reproduces the coordinator's own finding")
    ok(ib.already_cleared(
        {}, {"1/1": _FakeEntry("set_ambiguous", False)}, "1/1",
    ) is None,
       "an OPEN parked entry (never answered, just low-value) does not block either")

    # ---------------------------------------------------- identity_moves (§7.1, LOW fix)
    print("\nCardPlan.identity_moves — the real dispute/fold tests, not .upper() (§7.1)")

    def plan_for(cls_row: SkuRow, *, cls: str, read_name, read_number, read_printed_total,
                 new_name, new_number, new_printed_total) -> "ib.CardPlan":
        classification = ib.Classification(
            cls=cls, row=cls_row, new_name=new_name, new_number=new_number,
            new_printed_total=new_printed_total,
        )
        return ib.CardPlan(
            key="1/1", sku="700", game="pokemon", state=IDENTIFIED, cid=None,
            classification=classification, read_name=read_name, read_number=read_number,
            read_printed_total=read_printed_total, old_name=read_name,
            old_number=read_number, old_printed_total=read_printed_total,
        )

    t1_row = sku_row("700", "Pikachu", "025/202")
    t1_plan = plan_for(
        t1_row, cls=ib.T1, read_name="Pikachu", read_number="25", read_printed_total="202",
        new_name="Pikachu", new_number="025", new_printed_total="202",
    )
    ok(not t1_plan.identity_moves, "T1: exact match, nothing moves", t1_plan)

    t2_plan = plan_for(
        t1_row, cls=ib.T2, read_name="Pikcahu", read_number="25", read_printed_total="202",
        new_name="Pikachu", new_number="025", new_printed_total="202",
    )
    ok(not t2_plan.identity_moves,
       "T2: a near miss is a SPELLING change, never a move — the real bug this fix closes "
       "(the old .upper() test would have flagged this one too, but for the wrong reason)",
       t2_plan)

    t4u_row = sku_row("701", "Aspirant's Climb", "276/298")
    t4u_plan = plan_for(
        t4u_row, cls=ib.T4U, read_name="Aspirant's Climb", read_number="61",
        read_printed_total="298", new_name="Aspirant's Climb", new_number="276",
        new_printed_total="298",
    )
    ok(t4u_plan.identity_moves, "T4u: the number genuinely moves", t4u_plan)

    t3_row = sku_row("702", "Rell, Magnetic Storm", "100/298")
    t3_name_moves = plan_for(
        t3_row, cls=ib.T3, read_name="Rell, Noxus", read_number="100",
        read_printed_total="298", new_name="Rell, Magnetic Storm", new_number="100",
        new_printed_total="298",
    )
    ok(t3_name_moves.identity_moves,
       "T3: a human-chosen SKU whose READ NAME disputes it — a real move, and the case "
       "the old .upper() test undercounted 30-for-fewer on the real store", t3_name_moves)

    t3_number_moves = plan_for(
        t3_row, cls=ib.T3, read_name="Rell, Magnetic Storm", read_number="999",
        read_printed_total="298", new_name="Rell, Magnetic Storm", new_number="100",
        new_printed_total="298",
    )
    ok(t3_number_moves.identity_moves,
       "T3: a human-chosen SKU whose READ NUMBER disagrees — the case the old test missed "
       "ENTIRELY (`number_moves = cls == T4U` never looked at T3 at all)", t3_number_moves)

    t3_no_move = plan_for(
        t3_row, cls=ib.T3, read_name="Rell, Magnetic Storm", read_number="100",
        read_printed_total="298", new_name="Rell, Magnetic Storm", new_number="100",
        new_printed_total="298",
    )
    ok(not t3_no_move.identity_moves,
       "T3: read name AND number both already agree — most of the 612 (435 of them, per "
       "§7.2) are exactly this, and none of them should count as a move", t3_no_move)

    def bound_plan(row, *, bound_by, name, number, read_name, read_number):
        held_card = card(
            30, sku="710", identity_source=IDENTITY_SKU, bound_by=bound_by, name=name,
            number=number, printed_total="202", read_name=read_name,
            read_number=read_number, read_printed_total="202",
        )
        return ib.plan_migration([held_card], {"710": row}, [], {}).plans[0]

    def settled_plan(row):
        return bound_plan(row, bound_by="confirm", name="Old Name", number="004",
                          read_name="Entirely Different", read_number="4")

    got = settled_plan(sku_row("710", "New Name", "004/202"))
    ok(got.cls == ib.SETTLED and got.identity_moves,
       "a settled card that follows its row's changed name, against its read, is a move",
       (got.cls, got.identity_moves))
    got = settled_plan(sku_row("710", "Old Name", "009/202"))
    ok(got.cls == ib.SETTLED and got.identity_moves,
       "a settled card that follows its row's changed number, against its read, is a move",
       (got.cls, got.identity_moves))
    got = settled_plan(sku_row("710", "Old Name", "004/202", rarity="Rare"))
    ok(got.cls == ib.SETTLED and not got.identity_moves,
       "control: a settled card whose row changed only its rarity is no move",
       (got.cls, got.identity_moves))
    got = bound_plan(sku_row("710", "Old Name", "004/202"), bound_by="join", name="Old Name",
                     number="004", read_name="Old Name", read_number="61")
    ok(got.cls == ib.T4U and not got.identity_moves,
       "control: an undrifted join-bound T4u card draws what it drew, so it is no move",
       (got.cls, got.identity_moves))

    # -------------------------------------------------------------------- plan_migration
    print("\nplan_migration / class_counts — the whole pass, end to end")
    cards = [
        card(10, sku="400", cid="digest-1", state=IDENTIFIED),
        card(11, sku=None, state=IDENTIFIED),
    ]
    identifications_by_digest = {
        "digest-1": {"identification": {"name": "Pikachu", "number": "25",
                                         "printed_total": "202"}},
    }
    plan = ib.plan_migration(cards, {"400": pokemon_row}, [], identifications_by_digest)
    counts = plan.counts
    ok(counts[ib.T1] == 1 and counts[ib.T6] == 1,
       "one T1 (backfilled from the identifications digest), one T6 (no SKU)", counts)
    ok(sum(counts.values()) == len(cards), "every card lands in exactly one class")

    print("\nidentity-binding self-test: {0} passed{1}".format(
        PASS, ", {0} FAILED".format(FAIL) if FAIL else ""))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
