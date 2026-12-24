#!/usr/bin/env python3
"""`pipeline/identity_checks.py`, proved against literal fixtures, and `cli/cmd_cards.py`'s
`identity`, `photos` and `checks` subcommands, proved against a temp store (D239).

Protects: Each stored-data identity check goes red on its own named defect and stays quiet on clean data; `cards identity --write` keeps same-named cards on distinct SKUs and is a no-op on a second run; a preview writes nothing; `cards photos --limit N` moves at most N photographs and stamps nothing short of a full pass.
Governs: D239, D247

EACH CHECK IS PROVED THE WAY `CLAUDE.md` DEMANDS: shown to catch its own named defect, and
shown NOT to fire on the clean data beside it. A guard that has never gone red on the thing
it guards is not trusted here. Four positive arms (one per check, each built from the exact
subject the cited decision entry measured — `102/166` in a 298-card `Origins`, `0934` in a
132-card `ME01: Mega Evolution`, `Shadbow Temple` beside `Shadow Temple`, the 152-character
rules-text name) and four negative arms (the same shape, with the defect removed, proving
the check goes quiet). A ninth arm mutates `flag_denominator_outliers` to compare against
the FIRST denominator seen rather than the DOMINANT one, and shows the mutant flags the
common case instead of the rare one — the argument for "dominant, not first" is not free
without this.

PATH GATED, THE NINETEENTH (D247, owner's word 2026-09-23, on the same ground as
`pricearchive-selftest`'s sixteenth entry): `make identity-checks-selftest`, wired into
`make check` and `make ci-check` through `scripts/guard-scope.py`. The sentence that used to
sit here ("already covered by T7's harness sweep over the CLI surface") had gone stale for a
second, independent reason beyond the dead precedent it cited: `grep -rl identity_checks
harness/` names nothing — `harness/tests/t7_store_and_seams.py` drives `cli/cmd_cards.py`
through `cards_action = "variants"` and `"identity"` alone, never `"checks"`. The CLI cases
below now reach `cards checks`, `cards identity` and `cards photos` through `cmd_cards.run`.

THE CLI CASES NEED A STORE, THE FOUR CLASSES DO NOT. Each CLI case gets a fresh `BANCHI_HOME`
and removes it afterwards. The operator's store is never opened.

`--mutant merge-identities` IS THE RED PROOF FOR THE IDENTITY CASE. It wraps
`master.Inventory.bind_sku` so every card binds to the first SKU seen. The distinct-identity
assertion must then go red. Run it through `verdict`, and without the flag to see green.
"""

from __future__ import annotations

import hashlib
import os
import runpy
import shutil
import sqlite3
import sys
import tempfile
import types
from dataclasses import asdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline.identity_checks import (  # noqa: E402
    CardRecord,
    flag_denominator_outliers,
    flag_digit_count_outliers,
    flag_long_names,
    flag_near_duplicate_names,
)

PASS = 0
FAIL = 0


def ok(condition: bool, label: str, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"  FAIL   {label}  {detail}")


def keys(flags) -> set:
    return {f.key for f in flags}


# ------------------------------------------------------------- class 1: long name


def test_long_name():
    print("class 1 — a name too long to be a card name")
    rules_text = (
        "While you control this battlefield, when you play a spell, if you spent 4 or "
        "more, PREDICT: (Look at the top card of your Main Deck. You may replace it.)"
    )
    cards = [
        CardRecord(key="box3/1", name=rules_text, set_name="Unleashed"),
        CardRecord(key="box3/2", name="Illaoi, Prophet of the Great Kraken", set_name="Unleashed"),
    ]
    flags = flag_long_names(cards)
    ok(keys(flags) == {"box3/1"}, "flags the rules-text name and only it", str(keys(flags)))

    clean = [CardRecord(key="box3/2", name="Illaoi, Prophet of the Great Kraken", set_name="Unleashed")]
    ok(flag_long_names(clean) == [], "quiet on a real, merely-long name")


# ------------------------------------------------------- class 2: denominator outlier


def test_denominator_outlier():
    print("class 2 — a denominator that disagrees with its set")
    # Origins: 298 is dominant (measured 291 of the real store; a handful here stands in),
    # one card reads 166.
    cards = (
        [CardRecord(key=f"origins/{i}", number=f"{i:03d}/298", set_name="Origins") for i in range(1, 6)]
        + [CardRecord(key="origins/bad", number="102/166", set_name="Origins")]
    )
    flags = flag_denominator_outliers(cards)
    ok(keys(flags) == {"origins/bad"}, "flags only the disagreeing denominator", str(keys(flags)))

    clean = [CardRecord(key=f"origins/{i}", number=f"{i:03d}/298", set_name="Origins") for i in range(1, 6)]
    ok(flag_denominator_outliers(clean) == [], "quiet when every denominator agrees")

    # A genuinely rare-but-real print carrying a different denominator (a special edition,
    # a promo reprint) is flagged exactly the same as a misread — this check cannot and does
    # not try to tell the two apart from stored data alone (D234's own boundary: one
    # disagreeing signal never resolves a claim on its own). It is a signal, never a verdict.
    rare_reprint = clean + [CardRecord(key="origins/reprint", number="1/300", set_name="Origins")]
    ok(
        "origins/reprint" in keys(flag_denominator_outliers(rare_reprint)),
        "a rare-but-real different denominator is flagged too — a signal, not a verdict",
    )


def test_denominator_outlier_mutation():
    print("class 2 mutation — dominant, not first-seen")

    def mutant_flag_denominator_outliers(cards):
        """The wrong fix: compare every denominator against the FIRST one this loop saw,
        instead of the one the majority of the set actually carries. Proves the real
        function's choice of `max(..., key=count)` is load-bearing rather than incidental.
        """
        from store.numbers import strip_set_code
        from pipeline.identity_checks import Flag, _CLEAN_NUMBER, _numbers_by_set

        out = []
        for _set_name, in_set in _numbers_by_set(cards).items():
            first_denom = None
            for card in in_set:
                match = _CLEAN_NUMBER.match(strip_set_code(card.number))
                if not match or not match.group(2):
                    continue
                if first_denom is None:
                    first_denom = match.group(2)
                elif match.group(2) != first_denom:
                    out.append(Flag(card.key, "denominator_outlier", "mutant"))
        return out

    # The one disagreeing card happens to be captured FIRST — the mutant then blames the
    # 298 majority instead of the 166 minority.
    cards = [CardRecord(key="origins/bad", number="102/166", set_name="Origins")] + [
        CardRecord(key=f"origins/{i}", number=f"{i:03d}/298", set_name="Origins") for i in range(1, 6)
    ]
    mutant_flags = mutant_flag_denominator_outliers(cards)
    real_flags = flag_denominator_outliers(cards)
    ok(
        keys(mutant_flags) != {"origins/bad"} and keys(real_flags) == {"origins/bad"},
        "the mutant blames the majority; the real check still finds the minority",
        f"mutant={keys(mutant_flags)} real={keys(real_flags)}",
    )


# ------------------------------------------------------ class 3: digit count outlier


def test_digit_count_outlier():
    print("class 3 — more digits than the set has cards")
    cards = (
        [CardRecord(key=f"me01/{i}", number=f"{i:03d}", set_name="ME01: Mega Evolution") for i in range(1, 6)]
        + [CardRecord(key="me01/bad", number="0934", set_name="ME01: Mega Evolution")]
    )
    flags = flag_digit_count_outliers(cards)
    ok(keys(flags) == {"me01/bad"}, "flags only the 4-digit read in a 3-digit set", str(keys(flags)))

    clean = [CardRecord(key=f"me01/{i}", number=f"{i:03d}", set_name="ME01: Mega Evolution") for i in range(1, 6)]
    ok(flag_digit_count_outliers(clean) == [], "quiet when every digit count agrees")

    # Fewer digits than the dominant count is a different defect and is never flagged here.
    short = clean + [CardRecord(key="me01/short", number="5", set_name="ME01: Mega Evolution")]
    ok(
        "me01/short" not in keys(flag_digit_count_outliers(short)),
        "a SHORTER read is not this check's subject",
    )


# ---------------------------------------------------- class 4: near-duplicate name


def test_near_duplicate_name():
    print("class 4 — a name one edit from a sibling in the same set")
    cards = [
        CardRecord(key="vendetta/1", name="Shadow Temple", set_name="Vendetta"),
        CardRecord(key="vendetta/2", name="Shadbow Temple", set_name="Vendetta"),
        CardRecord(key="vendetta/3", name="Unrelated Card", set_name="Vendetta"),
    ]
    flags = flag_near_duplicate_names(cards)
    # Symmetric: both spellings are "one edit from a different name this store holds."
    ok(
        keys(flags) == {"vendetta/1", "vendetta/2"},
        "flags both sides of the glued misread, and only those",
        str(keys(flags)),
    )

    clean = [
        CardRecord(key="vendetta/1", name="Shadow Temple", set_name="Vendetta"),
        CardRecord(key="vendetta/3", name="Unrelated Card", set_name="Vendetta"),
    ]
    ok(flag_near_duplicate_names(clean) == [], "quiet with no sibling to be close to")

    # A different set's identical near-miss must never cross the boundary.
    cross_set = clean + [CardRecord(key="origins/x", name="Shadbow Temple", set_name="Origins")]
    ok(
        flag_near_duplicate_names(cross_set) == [],
        "a same-name near-miss in a DIFFERENT set is never flagged",
    )

    def flagged(*names):
        """{name: detail} for the flags over `names`, all in one set."""
        return {names[int(f.key)]: f.detail for f in flag_near_duplicate_names(
            [CardRecord(key=str(n), name=name, set_name="Origins") for n, name in enumerate(names)])}

    for what, pair in (("case", ("Sword at the Ready", "Sword At The Ready")),
                       ("punctuation", ("Kai'Sa, Survivor", "KaiSa Survivor"))):
        got = flagged(*pair)
        ok(not got, f"two names that differ only in {what} are not near duplicates", str(got))
    got = flagged("Charizard ex", "Charizard")
    ok(not got, "a name that is the start of the other is not counted", str(got))
    # Unlike names that only a score with punctuation or spacing stripped lifts over the cutoff.
    for what, pair in (("a short title beside another champion's full name", ("Vex, Gloomist", "Gloomist")),
                       ("two unlike names", ("Zaun Punk", "Zagen, Punk"))):
        got = flagged(*pair)
        ok(not got, f"{what} are not near duplicates", str(got))
    got = flagged("KAI'SA, SURVIVOR", "Kai'Sa Survivour")
    ok(len(got) == 2, "control: a misread letter is still flagged when the case differs too",
       str(got))
    got = flagged("Shadow Strike", "Shadow-Strike", "Shadbow Strlke")
    detail = got.get("Shadow Strike", "")
    ok("Shadbow Strlke" in detail and "Shadow-Strike" not in detail,
       "a punctuation twin does not hide the misread beside it", detail or "not flagged")


def test_near_duplicate_name_measured_case():
    print("class 4 — the doc's own resolved-fine case is flagged too, honestly")
    # D239 names this pair as a real catch, and separately notes
    # the short title "resolved fine" on its own two other copies — the check cannot tell
    # the two apart from stored data alone, which is exactly why it routes to a human.
    cards = [
        CardRecord(key="sf/1", name="Draven, Glorious Executioner", set_name="Spiritforged"),
        CardRecord(key="sf/2", name="Draven, Glorious Executioner", set_name="Spiritforged"),
        CardRecord(key="sf/bad", name="Glorious Executioner", set_name="Spiritforged"),
    ]
    flags = flag_near_duplicate_names(cards)
    ok("sf/bad" in keys(flags), "the short title is flagged against its own full name")


# ----------------------------------------- the cards CLI (cli/cmd_cards.py), against a temp store

MADE: List[Path] = []
PRODUCT_LINE = "Riftbound League of Legends Trading Card Game"


def _mutant_name() -> Optional[str]:
    if "--mutant" not in sys.argv:
        return None
    position = sys.argv.index("--mutant")
    return sys.argv[position + 1] if position + 1 < len(sys.argv) else None


MUTANT = _mutant_name()


def fresh_home() -> Path:
    """A throwaway `BANCHI_HOME` for one case, so a row left by the last case can never be
    what a later assertion reads."""
    where = Path(tempfile.mkdtemp(prefix="banchi-idcheck."))
    MADE.append(where)
    os.environ["BANCHI_HOME"] = str(where)
    (where / "inventory").mkdir(parents=True, exist_ok=True)
    return where


def store_dump(home: Path) -> Tuple[Dict[str, list], Tuple[int, int]]:
    """Every row of every table, and the sizes of the database and its WAL. A press that
    changes ANY byte of the store shows here, not only in its census text."""
    from store import db

    path = db.path(home / "inventory")
    wal = path.with_name(path.name + "-wal")
    conn = sqlite3.connect(str(path))
    try:
        # A VIRTUAL TABLE (the FTS index) is left out: it is derived from `cards`, and reading
        # it as a plain table fails. Rows are compared sorted, so no table's order can hide or
        # fake a change. WITHOUT ROWID tables are read the same way.
        tables = [row[0] for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' "
            "AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name")]
        rows = {name: sorted(repr(row) for row in conn.execute(f'SELECT * FROM "{name}"'))
                for name in tables}
    finally:
        conn.close()
    return rows, (path.stat().st_size, wal.stat().st_size if wal.exists() else 0)


def run_cards(action: str, **options) -> Tuple[int, List[str]]:
    from cli import cmd_cards

    lines: List[str] = []
    args = types.SimpleNamespace(cards_action=action, **options)
    code = cmd_cards.run(args, lines.append)
    return code, lines


def sku_row(name: str, number: str, set_name: str, *, rarity: str = "Common", stamp: int = 1,
            line: str = PRODUCT_LINE):
    from store.skus import SkuRow

    return SkuRow(product_line=line, set_name=set_name, product_name=name,
                  number=number, rarity=rarity, condition="Near Mint", grade=None,
                  printing=None, first_seen=stamp, last_seen=stamp, source="selftest", raw={})


def seed_read_cards(skus: dict, cards: list) -> Dict[str, str]:
    """`seed_store` for cards the camera read. `cards`: [(seed, sku, read_name)]; the listing
    is the SKU's own row and the read number agrees with it, so only the name can dispute."""
    keys = seed_store(skus, [(seed, sku, *skus[sku]) for seed, sku, _read in cards])
    from store.session import Store

    with Store().write() as snapshot:
        for seed, sku, read_name in cards:
            card = snapshot.inventory.cards[keys[seed]]
            card.read_name, card.read_number = read_name, skus[sku][1]
            # The identification of this photograph says the same, as after a real read.
            snapshot.cache.put(card.key, {"name": read_name, "number": skus[sku][1]},
                               card.cid, "selftest")
    return keys


def bind(snapshot, key: str, sku: str, bound_by: str) -> None:
    from pipeline import games

    entry = games.get(snapshot.inventory.cards[key].game)
    snapshot.inventory.bind_sku(
        key, sku, bound_by=bound_by, skus=snapshot.skus, number_strategy=entry["join_key"],
        expected_product_line=entry["product_line"])


def block_under(lines: List[str], label: str) -> List[str]:
    """The line that holds `label`, then each line indented under it."""
    for at, line in enumerate(lines):
        if label in line:
            depth = len(line) - len(line.lstrip())
            block = [line]
            for below in lines[at + 1:]:
                if not below.strip() or len(below) - len(below.lstrip()) <= depth:
                    break
                block.append(below)
            return block
    return []


def listed_under(lines: List[str], label: str) -> List[str]:
    """The first word of each line indented under the line that holds `label`."""
    return [line.split()[0].rstrip(":,") for line in block_under(lines, label)[1:]]


def verdict_line(lines: List[str]) -> str:
    return " | ".join(line.strip() for line in lines if line.strip().startswith("VERDICT"))


def seed_store(skus: dict, cards: list, *, identified: bool = True) -> Dict[str, str]:
    """`skus`: {sku: (name, number, set_name)}. `cards`: [(seed, sku, name, number,
    set_name)]. Each card is named by `sha256(seed)`, a photograph-shaped name with no file
    behind it. Returns {seed: card key}."""
    from store import master
    from store.session import Store

    keys: Dict[str, str] = {}
    with Store().write() as snapshot:
        for sku, (name, number, set_name) in skus.items():
            snapshot.skus.fold(sku, sku_row(name, number, set_name))
        for seed, sku, name, number, set_name in cards:
            card, _ = snapshot.inventory.allocate_capture(
                1, game="riftbound", cid=hashlib.sha256(seed.encode()).hexdigest())
            card.name, card.number, card.set_name, card.sku = name, number, set_name, sku
            if identified:
                card.state = master.IDENTIFIED
            keys[seed] = card.key
    return keys


MIND_RUNE_SKUS = {
    "CR-VEN-001": ("Mind Rune", "R03a", "Vendetta"),
    "CR-VEN-002": ("Mind Rune", "R03b", "Vendetta"),
}
MIND_RUNE_CARDS = [
    ("first", "CR-VEN-001", "Mind Rune", "R03a", "Vendetta"),
    ("second", "CR-VEN-002", "Mind Rune", "R03b", "Vendetta"),
]


def install_merge_mutant():
    """`--mutant merge-identities`: every `bind_sku` call binds the FIRST SKU this run saw.
    The patch lives in this process only, so no product file is touched. Returns the undo."""
    from store import master

    real = master.Inventory.bind_sku
    first: Dict[str, str] = {}

    def merged(self, key, sku, **kwargs):
        first.setdefault("sku", sku)
        return real(self, key, first["sku"], **kwargs)

    master.Inventory.bind_sku = merged
    return lambda: setattr(master.Inventory, "bind_sku", real)


def case_same_name_different_numbers_keep_distinct_identities() -> None:
    print("cards identity --write — two cards named alike, numbered apart, stay two identities")
    fresh_home()
    keys = seed_store(MIND_RUNE_SKUS, MIND_RUNE_CARDS)
    undo = install_merge_mutant() if MUTANT == "merge-identities" else None
    try:
        code, _lines = run_cards("identity", write=True)
    finally:
        if undo is not None:
            undo()

    from store import master
    from store.session import Store

    cards = Store().read().inventory.cards
    first, second = cards[keys["first"]], cards[keys["second"]]
    ok(code == 0, "the write exits 0", f"exit {code}")
    ok(
        (first.sku, second.sku) == ("CR-VEN-001", "CR-VEN-002"),
        "each card keeps its own SKU",
        f"first {first.sku}, second {second.sku}",
    )
    ok(
        (first.number, second.number) == ("R03a", "R03b"),
        "and its own number, so the same name does not merge them",
        f"first {first.number}, second {second.number}",
    )
    ok(
        first.identity_source == second.identity_source == master.IDENTITY_SKU,
        "both are bound by SKU (identity_source), not left on the read",
        f"{first.identity_source}, {second.identity_source}",
    )


def case_second_identity_write_changes_nothing() -> None:
    print("cards identity --write, twice — the second press is a no-op")
    home = fresh_home()
    seed_store(MIND_RUNE_SKUS, MIND_RUNE_CARDS)
    _code, first = run_cards("identity", write=True)
    ok(
        any("bound (T1/T2/T3/T4u, bound_by=migration): 2" in line for line in first),
        "the first press binds both cards, so the second has something to repeat",
        "; ".join(line for line in first if "bound" in line),
    )
    before, sizes_before = store_dump(home)
    _code, second = run_cards("identity", write=True)
    ok(
        any("bound (T1/T2/T3/T4u, bound_by=migration): 0" in line for line in second),
        "the second press binds nothing",
    )
    ok(
        any("already correctly bound, skipped: 2" in line for line in second),
        "and skips both cards as already correct",
    )
    after, sizes_after = store_dump(home)
    changed = sorted(
        name for name in set(before) | set(after) if before.get(name) != after.get(name)
    )
    ok(not changed, "no table changes on the second press", f"changed: {changed}")
    ok(sizes_before == sizes_after, "and the database and its WAL keep their sizes",
       f"{sizes_before} -> {sizes_after}")

    second_write_keeps_what_a_person_said()
    second_write_brings_a_drifted_card_in_line()
    a_game_mismatch_stops_only_its_own_card()
    a_mismatched_card_is_left_as_it_is()


def press(**options) -> Tuple[Optional[int], List[str], str]:
    """`cards identity`, with a press that raises turned into something an assert can name."""
    try:
        code, lines = run_cards("identity", **options)
    except Exception as exc:  # noqa: BLE001 — the raise is the failure under test
        return None, [], repr(exc)
    return code, lines, ""


def a_game_mismatch_stops_only_its_own_card() -> None:
    print("cards identity --write — a game mismatch stops its own card, and no other")
    fresh_home()
    from store import master
    from store.session import Store

    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 3)}
    keys = seed_read_cards(skus, [("good", "CR-1", "Listed Card 1"),
                                  ("mismatched", "CR-2", "Listed Card 2")])
    with Store().write() as snapshot:
        bind(snapshot, keys["mismatched"], "CR-2", "join")
        snapshot.inventory.cards[keys["mismatched"]].game = "pokemon"
        # The row's facts changed, so a press that binds this card has something to write.
        snapshot.skus.fold("CR-2", sku_row(
            "Listed Card 2", "R02", "Vendetta", rarity="Rare", stamp=2))

    code, lines, raised = press(write=True)
    ok(not raised, "one mismatched card does not abort the press", raised)
    good = Store().read().inventory.cards[keys["good"]]
    ok(good.identity_source == master.IDENTITY_SKU, "the good card beside it is bound",
       str(good.identity_source))
    named = listed_under(lines, "game disagrees with its SKU")
    ok(keys["mismatched"] in named, "the mismatched card is named",
       f"{keys['mismatched']} not in {named}")
    ok(code == 1, "and the run fails", f"exit {code}")
    advice = " ".join(line.strip() for line in block_under(lines, "game disagrees with its SKU"))
    ok("game" in advice.lower() and "listing" in advice.lower(),
       "the report names both ways on, the card's game or its listing", advice)


def a_mismatched_card_is_left_as_it_is() -> None:
    print("cards identity --write — a mismatched card is left as it is, in every state")
    from store.session import Store

    skus = {"CR-1": ("Listed Card 1", "R01", "Vendetta")}
    # (state, read name, bound_by, the row's facts change after the bind)
    states = (
        ("disputed unbound", "Entirely Different", None, False),
        ("disputed join-bound", "Entirely Different", "join", False),
        ("confirmed", "Entirely Different", "confirm", True),
        ("no stored read", None, None, False),
    )
    for state, read, bound_by, renamed in states:
        fresh_home()
        if read:
            key = seed_read_cards(skus, [("one", "CR-1", read)])["one"]
        else:
            key = seed_store(skus, [("one", "CR-1", *skus["CR-1"])])["one"]
        with Store().write() as snapshot:
            if not read:
                snapshot.inventory.cards[key].name = "Entirely Different"
            if bound_by:
                bind(snapshot, key, "CR-1", bound_by)
            snapshot.inventory.cards[key].game = "pokemon"
            if renamed:
                snapshot.skus.fold("CR-1", sku_row("Renamed Card", "R01", "Vendetta", stamp=2))

        def held_now(key=key):
            store = Store().read()
            return asdict(store.inventory.cards[key]), store.review.entries.get(key)

        before = held_now()
        _code, preview, raised = press(write=False)
        named = listed_under(preview, "game disagrees with its SKU")
        ok(key in named, f"{state}: the preview names the card", f"{key} not in {named} {raised}")
        _code, _lines, raised = press(write=True)
        ok(not raised, f"{state}: the press completes", raised)
        card_after, entry_after = held_now()
        changed = {field: (value, card_after[field])
                   for field, value in before[0].items() if card_after[field] != value}
        ok(not changed, f"{state}: the card is unchanged, its read included", str(changed))
        ok(entry_after is None, f"{state}: and no review entry is opened",
           str(getattr(entry_after, "reason", entry_after)))

    a_departed_mismatch_does_not_fail_the_run()
    a_wrong_game_is_not_also_counted_as_drift()
    a_departed_held_card_is_left_alone()
    a_card_changed_after_the_preview_is_not_written()


def a_departed_mismatch_does_not_fail_the_run() -> None:
    print("cards identity — a card that has left, with the wrong game, does not fail the run")
    from store import master
    from store.session import Store

    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 3)}
    for state in (master.SOLD, master.RETIRED):
        fresh_home()
        keys = seed_read_cards(skus, [("good", "CR-1", "Listed Card 1"),
                                      ("gone", "CR-2", "Listed Card 2")])
        with Store().write() as snapshot:
            for seed, sku in (("good", "CR-1"), ("gone", "CR-2")):
                bind(snapshot, keys[seed], sku, "confirm")
            card = snapshot.inventory.cards[keys["gone"]]
            card.state, card.game = state, "pokemon"
        before = asdict(Store().read().inventory.cards[keys["gone"]])
        for write in (False, True):
            press_name = "the press" if write else "the preview"
            code, lines, raised = press(write=write)
            ok(code == 0 and "fail" not in verdict_line(lines),
               f"{state}: {press_name} does not fail for it",
               f"exit {code}, verdict {verdict_line(lines)!r} {raised}")
            ok(any(keys["gone"] in line for line in lines),
               f"{state}: {press_name} still names it", keys["gone"])
        ok(asdict(Store().read().inventory.cards[keys["gone"]]) == before,
           f"{state}: and the card is unchanged")


def a_wrong_game_is_not_also_counted_as_drift() -> None:
    print("cards identity — a card whose game alone is wrong is not also counted as drifted")
    fresh_home()
    from store.session import Store

    # A number with a slash is what the two games store differently.
    skus = {f"CR-{n}": (f"Listed Card {n}", f"00{n}/298", "Vendetta") for n in range(1, 3)}
    keys = seed_read_cards(skus, [("game", "CR-1", "Listed Card 1"),
                                  ("drift", "CR-2", "Listed Card 2")])
    with Store().write() as snapshot:
        for seed, sku in (("game", "CR-1"), ("drift", "CR-2")):
            bind(snapshot, keys[seed], sku, "confirm")
        snapshot.inventory.cards[keys["game"]].game = "pokemon"
        snapshot.skus.fold("CR-2", sku_row("Renamed Card", "002/298", "Vendetta", stamp=2))

    _code, lines = run_cards("identity", write=False)
    mismatched = listed_under(lines, "game disagrees with its SKU")
    drifted = listed_under(lines, "identity drift")
    ok(keys["game"] in mismatched, "the card is named for its game", str(mismatched))
    ok(keys["game"] not in drifted, "and is not also counted as drifted", str(drifted))
    ok(keys["drift"] in drifted,
       "control: a card with the right game and a changed row is still drifted", str(drifted))


def a_departed_held_card_is_left_alone() -> None:
    print("cards identity --write — a held card that has left is never bound, and is listed apart")
    fresh_home()
    from store import master
    from store.session import Store

    # A "-disputed" card's read still disputes its listing at the second press, so it stays in
    # a held class. The others' reads agree by then, so they land in a deriving class.
    states = {"retired": master.RETIRED, "sold": master.SOLD, "on-hand": None,
              "sold-disputed": master.SOLD, "on-hand-disputed": None}
    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 6)}
    keys = seed_read_cards(skus, [(seed, f"CR-{n}", "Entirely Different")
                                  for n, seed in enumerate(states, start=1)])
    run_cards("identity", write=True)
    cards = Store().read().inventory.cards
    held = [seed for seed in states if cards[keys[seed]].identity_source == master.IDENTITY_READ]
    ok(len(held) == len(states), "the first press holds all five, so the case can fail", str(held))

    with Store().write() as snapshot:
        for n, (seed, state) in enumerate(states.items(), start=1):
            card = snapshot.inventory.cards[keys[seed]]
            if not seed.endswith("-disputed"):
                card.read_name = f"Listed Card {n}"  # a later read agrees with the listing
            if state:
                card.state = state

    departed = ("retired", "sold", "sold-disputed")
    before = {seed: asdict(Store().read().inventory.cards[keys[seed]]) for seed in states}
    _code, lines = run_cards("identity", write=True)
    after = {seed: asdict(Store().read().inventory.cards[keys[seed]]) for seed in states}
    for seed in departed:
        changed = {field: (value, after[seed][field])
                   for field, value in before[seed].items() if after[seed][field] != value}
        ok(not changed, f"{seed}: the press leaves the card as it was", str(changed))
    ok(after["on-hand"]["identity_source"] == master.IDENTITY_SKU,
       "control: the held card still on hand, whose read now agrees, is bound",
       str(after["on-hand"]["identity_source"]))

    left = listed_under(lines, "HELD CARDS THAT HAVE LEFT")
    still_held = listed_under(lines, "HELD CARDS:")
    want = sorted(keys[seed] for seed in departed)
    ok(sorted(left) == want,
       "every held card that has left is listed as left, in a held class too", f"{left} != {want}")
    ok(not set(still_held) & set(want),
       "and none of them is listed again with the cards still held", str(still_held))
    ok(keys["on-hand-disputed"] in still_held,
       "control: a held card still on hand stays with the cards still held", str(still_held))
    summary = [line.strip() for line in lines if " derive, " in line]
    wanted = "1 derive, 1 held (1 identified, 0 sold), 3 held and left"
    ok(summary == [wanted], "the summary counts every card that left apart",
       f"{summary}, wanted {wanted!r}")


def a_card_changed_after_the_preview_is_not_written() -> None:
    print("cards identity --write — a card confirmed or re-read after the preview is left alone")
    from unittest import mock

    from pipeline import identity_binding
    from server import capture_server
    from store import master
    from store.session import Store

    def confirm(key):
        card = Store().read().inventory.cards[key]
        capture_server.do_confirm_identity(card.box, card.index, {"cid": card.cid})

    def reread(key):
        with Store().write() as snapshot:
            snapshot.inventory.cards[key].read_name = "Entirely Different"

    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 3)}
    # (what happens in between, the read the preview plans from)
    for what, act, read in (("confirmed", confirm, "Entirely Different"),
                            ("re-read", reread, "Listed Card 1")):
        fresh_home()
        keys = seed_read_cards(skus, [("changed", "CR-1", read), ("still", "CR-2", read.replace(
            "Listed Card 1", "Listed Card 2"))])
        real = identity_binding.plan_migration
        seen: List[dict] = []

        def plan_then_act(*args, act=act, key=keys["changed"], seen=seen, real=real):
            plan = real(*args)
            if not seen:
                act(key)
                seen.append(asdict(Store().read().inventory.cards[key]))
            return plan

        with mock.patch.object(identity_binding, "plan_migration", plan_then_act):
            _code, _lines, raised = press(write=True)
        ok(bool(seen) and not raised, f"{what}: the change lands between preview and write", raised)
        store = Store().read()
        card = asdict(store.inventory.cards[keys["changed"]])
        changed = {field: (value, card[field])
                   for field, value in (seen[0] if seen else {}).items() if card[field] != value}
        ok(not changed, f"{what}: the press leaves the card as the change left it", str(changed))
        ok(keys["changed"] not in store.review.entries,
           f"{what}: and opens no question about it")
        still = store.inventory.cards[keys["still"]]
        want = master.IDENTITY_READ if what == "confirmed" else master.IDENTITY_SKU
        ok(still.identity_source == want,
           f"{what} control: the card nobody touched is written as planned",
           str(still.identity_source))


def second_write_keeps_what_a_person_said() -> None:
    print("cards identity --write, again — a card a person answered, moved or corrected stays")
    fresh_home()
    from server import capture_server
    from store import master
    from store.session import Store

    people = ("confirmed", "sold", "answered-moved", "bound-moved", "undone")
    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 8)}
    seeds = [(seed, f"CR-{n}", "Entirely Different")
             for n, seed in enumerate((*people, "machine"), start=1)]
    keys = seed_read_cards(skus, seeds)
    with Store().write() as snapshot:
        for seed, sku, _read in seeds:
            bind(snapshot, keys[seed], sku, "join")
    run_cards("identity", write=True)  # the first press holds all six and asks about each

    cards = Store().read().inventory.cards
    held = [seed for seed, *_ in seeds if cards[keys[seed]].identity_source == master.IDENTITY_READ]
    ok(len(held) == len(seeds), "the first press holds all six, so the case can fail", str(held))

    for seed in ("confirmed", "sold"):
        card = Store().read().inventory.cards[keys[seed]]
        capture_server.do_confirm_identity(card.box, card.index, {"cid": card.cid})
    with Store().write() as snapshot:
        inventory = snapshot.inventory
        inventory.cards[keys["sold"]].state = master.SOLD
        for seed, sku in (("answered-moved", "CR-3"), ("bound-moved", "CR-4")):
            act = "answer" if seed == "answered-moved" else "migration"
            bind(snapshot, keys[seed], sku, act)
            if act == "answer":
                inventory.events.append({"at": master.now(), "event": "answered",
                                         "position": keys[seed], "sku": sku})
            _tombstone, moved = inventory.move_card(keys[seed], 2)
            keys[seed] = moved.key
        bind(snapshot, keys["undone"], "CR-5", "migration")
        before_correction = inventory.identity_snapshot(keys["undone"])
        bind(snapshot, keys["undone"], "CR-7", "correction")
        inventory.events.append({"at": master.now(), "event": "sku_corrected",
                                 "position": keys["undone"], "sku": "CR-7"})
        inventory.restore_identity(keys["undone"], before_correction,
                                   event="sku_correction_undone")
        # The person set the sixth card's question aside; its card is still held.
        snapshot.review.entries[keys["machine"]].cleared_by_human = True

    def kept(seed):
        card = Store().read().inventory.cards[keys[seed]]
        return card.sku, card.identity_source, card.bound_by, card.name

    def open_questions():
        entries = Store().read().review.entries
        return {seed for seed in people
                if (entry := entries.get(keys[seed])) is not None and not entry.cleared_by_human}

    asked_before = open_questions()
    before = {seed: kept(seed) for seed in people}
    ok(all(row[1] == master.IDENTITY_SKU for row in before.values()),
       "all five are bound by SKU before the press, so the case can fail", str(before))
    _code, preview = run_cards("identity", write=False)
    summary = "; ".join(line.strip() for line in preview if " held (" in line)
    ok(" 1 held (" in summary,
       "the preview counts the five as settled: only the machine-bound card is held", summary)
    _code, lines = run_cards("identity", write=True)
    for seed in people:
        ok(kept(seed) == before[seed], f"{seed}: the press leaves it as the person left it",
           f"{before[seed]} -> {kept(seed)}")
    asked = open_questions() - asked_before
    ok(not asked, "and the press opens no new question about any of the five", str(sorted(asked)))
    ok(kept("machine")[1] == master.IDENTITY_READ,
       "control: a machine-bound card whose read disputes its listing is still held",
       str(kept("machine")))
    ok(not any("UNDER A DIFFERENT REASON" in line for line in lines),
       "a question cleared under this same reason is never called a different one",
       "; ".join(line.strip() for line in lines if "REASON" in line))


def second_write_brings_a_drifted_card_in_line() -> None:
    print("cards identity --write, after the listing's facts change — the card follows, "
          "and keeps who bound it")
    fresh_home()
    from store import master
    from store.session import Store

    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 4)}
    bound = {"machine": ("CR-1", "join"), "confirmed": ("CR-2", "confirm"),
             "sold": ("CR-3", "confirm")}
    keys = seed_read_cards(skus, [
        ("machine", "CR-1", "Listed Card 1"),
        ("confirmed", "CR-2", "Entirely Different"),
        ("sold", "CR-3", "Entirely Different"),
    ])
    with Store().write() as snapshot:
        for seed, (sku, bound_by) in bound.items():
            bind(snapshot, keys[seed], sku, bound_by)
        snapshot.inventory.cards[keys["sold"]].state = master.SOLD
        for sku, (name, number, set_name) in skus.items():
            snapshot.skus.fold(sku, sku_row(f"{name} (Alternate Art)", number, set_name, stamp=2))

    run_cards("identity", write=True)
    cards = Store().read().inventory.cards
    for seed, (sku, bound_by) in bound.items():
        card = cards[keys[seed]]
        got = (card.name, card.identity_source, card.bound_by)
        want = (f"{skus[sku][0]} (Alternate Art)", master.IDENTITY_SKU, bound_by)
        ok(got == want, f"{seed}: the card takes the row's new facts and keeps who bound it",
           f"{got}, wanted {want}")

    the_replay_names_a_bound_card_that_follows_its_row()


def the_replay_names_a_bound_card_that_follows_its_row() -> None:
    print("identity-replay — a bound card that follows its row is counted, named and passes")
    home = fresh_home()
    from store import db
    from store.session import Store

    replay = runpy.run_path(str(ROOT / "scripts" / "identity-replay.py"))["replay"]
    skus = {"CR-1": ("Listed Card 1", "R01", "Vendetta")}
    key = seed_read_cards(skus, [("one", "CR-1", "Entirely Different")])["one"]
    with Store().write() as snapshot:
        bind(snapshot, key, "CR-1", "confirm")
        snapshot.skus.fold("CR-1", sku_row("Renamed Card", "R09", "Vendetta", stamp=2))

    lines: List[str] = []
    conn = sqlite3.connect(str(db.path(home / "inventory")))
    try:
        code = replay(conn, lines.append)
    finally:
        conn.close()
    counted = [line for line in lines if "identity move(s)" in line]
    ok(any(line.startswith("1 identity move(s)") for line in counted),
       "the replay counts one move", str(counted))
    named = listed_under(lines, "drawn identity follows their SKU row")
    ok(key in named, "and names the card as one that follows its row", f"{key} not in {named}")
    ok(code == 0, "and passes", f"exit {code}")


def case_identity_preview_writes_nothing() -> None:
    print("cards identity, no --write — the preview writes nothing")
    home = fresh_home()
    seed_store(MIND_RUNE_SKUS, MIND_RUNE_CARDS)
    before = store_dump(home)
    code, lines = run_cards("identity", write=False)
    ok(
        any(" 2 derive, 0 held" in line for line in lines),
        "the preview finds both cards derivable, so the case can fail",
        "; ".join(line for line in lines if "derive" in line),
    )
    ok(any("Nothing was written" in line for line in lines), "and says it wrote nothing")
    ok(code == 2 and "not known" in verdict_line(lines),
       "no card is bound to its SKU yet, so the verdict is not known",
       f"exit {code}, verdict {verdict_line(lines)!r}")
    ok(store_dump(home) == before, "every table and both file sizes are unchanged")

    preview_names_each_card_and_gives_a_verdict()


def preview_names_each_card_and_gives_a_verdict() -> None:
    print("cards identity — names the card under each count, and ends with a verdict")
    from store.session import Store

    skus = {f"CR-{n}": (f"Listed Card {n}", f"R0{n}", "Vendetta") for n in range(1, 3)}

    def report(change=None, *, read="Listed Card 1", bound_by="join"):
        """A store of two bound cards, `change` applied, then the preview."""
        fresh_home()
        keys = seed_read_cards(skus, [("one", "CR-1", read), ("two", "CR-2", "Listed Card 2")])
        with Store().write() as snapshot:
            if bound_by:
                bind(snapshot, keys["one"], "CR-1", bound_by)
            bind(snapshot, keys["two"], "CR-2", "join")
            if change:
                change(snapshot, keys["one"])
        code, lines = run_cards("identity", write=False)
        return keys["one"], code, lines

    def says(word, code, lines):
        line = verdict_line(lines)
        ok(word in line and (code == 0) == (word == "pass"),
           f"the report ends '{word}'", f"exit {code}, verdict {line!r}")

    _key, code, lines = report()
    print("  clean store")
    says("pass", code, lines)
    ok("not compared" not in verdict_line(lines),
       "control: every card was compared, so the pass line counts none as not compared",
       verdict_line(lines))

    print("  a card with a SKU that is not bound to it")
    _key, code, lines = report(bound_by=None)
    says("pass", code, lines)
    ok("1 other card(s) with a SKU were not compared" in verdict_line(lines),
       "the pass line counts the cards it did not compare", verdict_line(lines))

    def drift(snapshot, key):
        snapshot.skus.fold("CR-1", sku_row("Renamed Card", "R01", "Vendetta", stamp=2))

    def absent(snapshot, key):
        snapshot.inventory.cards[key].sku = "CR-GONE"

    for what, label, change in (("drift", "identity drift", drift),
                                ("absent SKU", "SKU absent", absent)):
        print(f"  {what}")
        key, code, lines = report(change)
        named = listed_under(lines, label)
        ok(key in named, f"{what}: the card is named under its count", f"{key} not in {named}")
        says("fail", code, lines)

    def two_rarities(snapshot, key):
        snapshot.skus.fold("CR-9", sku_row("Listed Card 1", "R01", "Vendetta", rarity="Rare"))

    print("  one product with two rarities")
    _key, code, lines = report(two_rarities)
    says("fail", code, lines)

    print("  a read that disputes a machine-bound card")
    key, code, lines = report(read="Entirely Different")
    named = listed_under(lines, "name half")
    ok(key in named, "name half: the card is named under its count", f"{key} not in {named}")
    says("pass", code, lines)

    def other_number(snapshot, key):
        snapshot.inventory.cards[key].read_number = "R09"

    print("  a read number that disputes a machine-bound card")
    key, code, lines = report(other_number)
    named = listed_under(lines, "number half")
    ok(key in named, "number half: the card is named under its count", f"{key} not in {named}")
    says("pass", code, lines)

    print("  a card the press would hold")
    key, code, lines = report(read="Entirely Different", bound_by=None)
    ok(any(line.split()[:1] == [key] for line in lines), "the held card is named",
       "; ".join(line.strip() for line in lines if "held" in line))

    print("  no cards")
    fresh_home()
    seed_store(skus, [])
    code, lines = run_cards("identity", write=False)
    says("not known", code, lines)


def seed_legacy_photographs(count: int) -> List[Tuple[str, int, int, bytes]]:
    """`count` photographs at the LEGACY `(box, index)` address, each named by its own digest,
    the way a store looks before `cards photos` has moved it. Returns (cid, box, index, bytes)."""
    from store import photos
    from store.session import Store

    blobs = [b"\xff\xd8" + hashlib.sha256(f"photo-{n}".encode()).digest() * 4
             for n in range(1, count + 1)]
    placed = []
    with Store().write() as snapshot:
        for blob in blobs:
            cid = hashlib.sha256(blob).hexdigest()
            card, _ = snapshot.inventory.allocate_capture(3, game="pokemon", cid=cid)
            placed.append((cid, card.box, card.index, blob))
    home = Path(os.environ["BANCHI_HOME"])
    for _cid, box, index, blob in placed:
        target = photos.legacy_path(box, index, home)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(blob)
    return placed


def case_photos_limit_touches_at_most_n() -> None:
    print("cards photos --limit 2 — moves at most two photographs, and says so")
    home = fresh_home()
    from store import db, photos

    placed = seed_legacy_photographs(5)
    code, preview = run_cards("photos", write=False, limit=2)
    ok(
        code == 0 and any("moved=2" in line for line in preview),
        "the preview stops at two, so the case can fail",
        "; ".join(line for line in preview if "moved" in line),
    )
    ok(
        all(photos.legacy_path(box, index, home).is_file() for _c, box, index, _b in placed),
        "and the preview moves none of the five",
    )

    code, _lines = run_cards("photos", write=True, limit=2)
    moved = [(cid, box, index) for cid, box, index, _b in placed
             if photos.path(cid, home).is_file()]
    unmoved = [(cid, box, index) for cid, box, index, _b in placed
               if (cid, box, index) not in moved]
    ok(len(moved) <= 2, "at most two photographs reach their own name", f"{len(moved)} did")
    ok(len(moved) == 2, "and exactly two, the limit", f"{len(moved)} did")

    conn = sqlite3.connect(str(db.path(home / "inventory")))
    try:
        stamped = conn.execute(
            "SELECT count(*) FROM meta WHERE key = ?", (db.PHOTOS_RELOCATED,)
        ).fetchone()[0] == 1
    finally:
        conn.close()
    reachable = [photos.find(cid, box, index, relocated=stamped, home=home) is not None
                 for cid, box, index in unmoved]
    ok(not stamped, "a pass that stops at the limit does not stamp photos_relocated",
       f"stamped={stamped}")
    ok(
        all(reachable),
        "the three photographs not yet moved are still found after a partial write",
        f"found {sum(reachable)} of {len(unmoved)}",
    )


def case_photos_limit_zero_moves_nothing() -> None:
    print("cards photos --limit 0 — previews no photographs")
    fresh_home()
    seed_legacy_photographs(3)
    _code, lines = run_cards("photos", write=False, limit=0)
    ok(
        any("moved=0" in line for line in lines),
        "`--limit 0` names zero photographs",
        "; ".join(line for line in lines if "moved" in line),
    )


def case_cards_checks_reaches_the_cli() -> None:
    print("cards checks — a denominator outlier is flagged through the CLI, by key")
    fresh_home()
    keys = seed_store(
        {},
        [(f"origins-{n}", None, "Origins card", f"{n:03d}/298", "Origins")
         for n in range(1, 6)]
        + [("origins-bad", None, "Origins card", "102/166", "Origins")],
        identified=False,
    )
    code, lines = run_cards("checks", verbose=True)
    ok(code == 0, "the checks exit 0 on a store that has cards")
    ok(
        any(line.strip().startswith(f"{keys['origins-bad']}  ") for line in lines),
        "the minority denominator is listed under its own key",
        "; ".join(line for line in lines if "denominator" in line or "flag" in line),
    )
    ok(any("VERDICT: 1 flag(s)" in line for line in lines), "and the verdict counts one flag")

    checks_judge_what_the_camera_read()


def checks_judge_what_the_camera_read() -> None:
    print("cards checks — a bound card is judged on what the camera read, not on its listing")
    fresh_home()
    from store.session import Store

    # (seed, set, name, listing number, read number, read total)
    rows = [(f"o{n}", "Origins", "Origins card", f"{n:03d}/298", f"{n:03d}/298", None)
            for n in range(1, 6)]
    rows += [(f"s{n}", "Scarlet", "Scarlet card", f"{n:03d}/198", f"{n:03d}", "198")
             for n in range(1, 6)]
    rows += [
        ("misread", "Origins", "Origins card", "006/298", "102/166", None),
        ("pair-misread", "Scarlet", "Scarlet card", "006/198", "102", "166"),
        ("never-read", "Origins", "Origins card", "007/999", None, None),
    ]
    skus = {f"CR-{seed}": (name, number, set_name)
            for seed, set_name, name, number, _read, _total in rows}
    keys = seed_store(skus, [(seed, f"CR-{seed}", *skus[f"CR-{seed}"]) for seed, *_ in rows])
    with Store().write() as snapshot:
        for seed, set_name, name, number, read, total in rows:
            if set_name == "Scarlet":  # a printed total stored beside its number is Pokemon's
                snapshot.skus.fold(f"CR-{seed}", sku_row(
                    name, number, set_name, stamp=2, line="Pokemon"))
                snapshot.inventory.cards[keys[seed]].game = "pokemon"
            bind(snapshot, keys[seed], f"CR-{seed}", "join")
            card = snapshot.inventory.cards[keys[seed]]
            card.read_name = name if read else None
            card.read_number, card.read_printed_total = read, total
    _code, lines = run_cards("checks", verbose=True)
    flagged = {line.split()[0] for line in lines if line.startswith("    ")}
    ok(keys["misread"] in flagged, "a misread number on a bound card is flagged by key",
       str(sorted(flagged)))
    ok(keys["pair-misread"] in flagged,
       "a misread printed total, stored beside its number, is flagged by key",
       str(sorted(flagged)))
    ok(keys["never-read"] not in flagged,
       "a bound card with no stored read is not judged on its listing's number",
       str(sorted(flagged)))


def stamped_at(home: Path) -> bool:
    """Whether `meta.photos_relocated` is set, read with plain sqlite3 so the check itself
    never migrates or stamps."""
    from store import db

    conn = sqlite3.connect(str(db.path(home / "inventory")))
    try:
        return conn.execute(
            "SELECT count(*) FROM meta WHERE key = ?", (db.PHOTOS_RELOCATED,)
        ).fetchone()[0] == 1
    finally:
        conn.close()


def legacy_still_there(placed) -> bool:
    from store import photos

    home = Path(os.environ["BANCHI_HOME"])
    return all(photos.legacy_path(box, index, home).is_file() for _c, box, index, _b in placed)


def case_limited_pass_reports_a_corrupt_photo() -> None:
    print("cards photos --write --limit 2 — a corrupt photo is refused and the pass exits non-zero")
    home = fresh_home()
    from store import photos

    placed = seed_legacy_photographs(4)
    _cid, box, index, _blob = placed[0]
    photos.legacy_path(box, index, home).write_bytes(b"not the photograph")
    code, lines = run_cards("photos", write=True, limit=2)
    ok(
        any("refused=1" in line for line in lines),
        "the census counts the corrupt photo as refused",
        "; ".join(line for line in lines if "refused" in line or "moved" in line),
    )
    ok(code != 0, "the limited pass exits non-zero, as the unlimited pass does", f"exit {code}")

    control = fresh_home()
    placed = seed_legacy_photographs(4)
    _cid, box, index, _blob = placed[0]
    photos.legacy_path(box, index, control).write_bytes(b"not the photograph")
    code, _lines = run_cards("photos", write=True, limit=None)
    ok(code != 0, "control: the unlimited pass over the same corrupt photo exits non-zero",
       f"exit {code}")


def case_negative_limit_is_refused() -> None:
    print("cards photos --write --limit -1 — refused with exit 2, and moves nothing")
    fresh_home()
    placed = seed_legacy_photographs(3)
    code, _lines = run_cards("photos", write=True, limit=-1)
    ok(code == 2, "a negative limit is refused with exit 2", f"exit {code}")
    ok(legacy_still_there(placed), "and no photograph is moved")
    ok(not stamped_at(Path(os.environ["BANCHI_HOME"])), "and nothing is stamped")


def case_write_limit_zero_moves_nothing_and_stamps_nothing() -> None:
    print("cards photos --write --limit 0 — moves none and stamps nothing")
    home = fresh_home()
    placed = seed_legacy_photographs(3)
    _code, lines = run_cards("photos", write=True, limit=0)
    ok(any("moved=0" in line for line in lines), "the census names zero moved",
       "; ".join(line for line in lines if "moved" in line))
    ok(legacy_still_there(placed), "and every photograph is still at its legacy address")
    ok(not stamped_at(home), "and photos_relocated is not stamped")


def case_limited_then_full_pass_reaches_every_photo() -> None:
    print("cards photos --limit 2, then a full pass — stamped, and every photo reachable")
    home = fresh_home()
    from store import photos

    placed = seed_legacy_photographs(5)
    code, _lines = run_cards("photos", write=True, limit=2)
    ok(code == 0 and not stamped_at(home), "the limited pass stamps nothing")
    code, _lines = run_cards("photos", write=True, limit=None)
    ok(code == 0, "the full pass exits 0", f"exit {code}")
    ok(stamped_at(home), "and stamps photos_relocated")
    reachable = [
        photos.find(cid, box, index, relocated=True, home=home) is not None
        for cid, box, index, _b in placed
    ]
    ok(all(reachable), "and every photograph is reachable at its name",
       f"{sum(reachable)} of {len(placed)}")


def case_kill_between_photo_and_sidecar_leaves_sidecar_reachable() -> None:
    print("cards photos --write — a kill after the photo moved, before its sidecar, loses nothing")
    home = fresh_home()
    from store import photos

    placed = seed_legacy_photographs(2)
    cid, box, index, blob = placed[0]
    legacy = photos.legacy_path(box, index, home)
    sidecar = legacy.with_suffix(photos.SIDECAR_SUFFIX)
    sidecar.write_text("{}")
    # The interrupted run: the photograph is at its name, its sidecar is still at the old address.
    target = photos.path(cid, home)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(blob)
    legacy.unlink()
    code, _lines = run_cards("photos", write=True, limit=None)
    found = photos.find_sidecar(cid, box, index, relocated=True, home=home)
    ok(code == 0 and stamped_at(home), "the run finishes and stamps",
       f"exit {code}, stamped={stamped_at(home)}")
    ok(found is not None, "and the sidecar is reachable once relocated",
       f"find_sidecar(relocated=True)={found}, legacy sidecar still there={sidecar.is_file()}")


def mark_record(cid: str, marker: str) -> None:
    """Put a note on the store's record for `cid`, so a sidecar written from the record can
    be told from one copied from a file."""
    from store import db

    home = Path(os.environ["BANCHI_HOME"])
    conn = sqlite3.connect(str(db.path(home / "inventory")))
    try:
        conn.execute("UPDATE cards SET payload = json_set(payload, '$.note', ?) WHERE cid = ?",
                     (marker, cid))
        conn.commit()
    finally:
        conn.close()


def check_fresh_sidecar(home: Path, cid: str, marker: str, code: int) -> None:
    from store import photos

    ok(code == 0, "the run exits 0 although the sidecar cannot move", f"exit {code}")
    ok(stamped_at(home), "and it stamps photos_relocated")
    fresh = photos.sidecar_path(cid, home)
    text = fresh.read_text() if fresh.is_file() else ""
    ok(marker in text, "and a sidecar at the new address holds the card's record from the store",
       f"{fresh.name} exists={fresh.is_file()}")


def case_sidecar_that_cannot_move_is_rewritten_from_the_store() -> None:
    print("cards photos --write — a sidecar that cannot move is rewritten at the new address")
    from unittest import mock
    from store import photos

    home = fresh_home()
    placed = seed_legacy_photographs(2)
    cid, box, index, _blob = placed[0]
    photos.legacy_path(box, index, home).with_suffix(photos.SIDECAR_SUFFIX).write_text("{}")
    mark_record(cid, "from-the-store")
    with mock.patch.object(photos, "adopt_sidecar", side_effect=OSError("disk said no")):
        code, _lines = run_cards("photos", write=True, limit=None)
    check_fresh_sidecar(home, cid, "from-the-store", code)


def case_rerun_with_sidecar_that_cannot_move_is_rewritten_from_the_store() -> None:
    print("cards photos --write — a rerun, photo moved and sidecar stuck, rewrites the sidecar")
    from unittest import mock
    from store import photos

    home = fresh_home()
    placed = seed_legacy_photographs(2)
    cid, box, index, blob = placed[0]
    legacy = photos.legacy_path(box, index, home)
    legacy.with_suffix(photos.SIDECAR_SUFFIX).write_text("{}")
    mark_record(cid, "from-the-store")
    target = photos.path(cid, home)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(blob)
    legacy.unlink()
    with mock.patch.object(photos, "adopt_sidecar", side_effect=OSError("disk said no")):
        code, _lines = run_cards("photos", write=True, limit=None)
    check_fresh_sidecar(home, cid, "from-the-store", code)


def case_after_the_stamp_the_sidecar_is_at_its_name_and_legacy_is_not_read() -> None:
    print("find_sidecar(relocated=True) — the sidecar is at its name; a stray legacy file is not read")
    from store import photos

    home = fresh_home()
    placed = seed_legacy_photographs(2)
    (cid_a, box_a, index_a, _a), (cid_b, box_b, index_b, _b) = placed
    photos.legacy_path(box_a, index_a, home).with_suffix(photos.SIDECAR_SUFFIX).write_text("{}")
    code, _lines = run_cards("photos", write=True, limit=None)
    ok(code == 0 and stamped_at(home), "the pass stamps, so the case is the relocated one")
    found = photos.find_sidecar(cid_a, box_a, index_a, relocated=True, home=home)
    ok(found == photos.sidecar_path(cid_a, home), "the moved sidecar is found at its name",
       f"find_sidecar(relocated=True)={found}")
    stray = photos.legacy_path(box_b, index_b, home).with_suffix(photos.SIDECAR_SUFFIX)
    stray.write_text('{"note": "someone else"}')
    found = photos.find_sidecar(cid_b, box_b, index_b, relocated=True, home=home)
    ok(found is None, "a stray file at the legacy address is not returned for a card with none",
       f"find_sidecar(relocated=True)={found}")


def case_stray_legacy_photo_is_not_returned_once_relocated() -> None:
    print("photos.find(relocated=True) — a stray legacy photo is not returned for a nameless card")
    from store import photos

    home = fresh_home()
    stray = photos.legacy_path(3, 17, home)
    stray.parent.mkdir(parents=True, exist_ok=True)
    stray.write_bytes(b"\xff\xd8 someone else's card")
    found = photos.find("nophoto:3/17@x", 3, 17, relocated=True, home=home)
    ok(found is None, "the legacy address is not consulted after the stamp", f"find={found}")
    control = photos.find("nophoto:3/17@x", 3, 17, relocated=False, home=home)
    ok(control == stray, "control: before the stamp the same call does read it", f"find={control}")


def case_sidecar_and_rewrite_both_fail_refuses_the_card() -> None:
    print("cards photos --write — a sidecar that can neither move nor be rewritten refuses the card")
    from unittest import mock
    from store import photos

    home = fresh_home()
    placed = seed_legacy_photographs(2)
    cid, box, index, _blob = placed[0]
    legacy = photos.legacy_path(box, index, home).with_suffix(photos.SIDECAR_SUFFIX)
    legacy.write_text("{}")
    with mock.patch.object(photos, "adopt_sidecar", side_effect=OSError("move said no")), \
            mock.patch.object(photos, "write_sidecar", side_effect=OSError("write said no")):
        code, lines = run_cards("photos", write=True, limit=None)
    ok(code != 0, "the run exits non-zero", f"exit {code}")
    ok(any("refused=1" in line for line in lines), "and the census counts the card as refused",
       "; ".join(line for line in lines if "refused" in line))
    ok(not stamped_at(home), "and nothing is stamped")
    ok(legacy.is_file(), "and the legacy sidecar is left where it was")


def case_copied_sidecar_whose_source_cannot_go_is_not_rewritten() -> None:
    print("cards photos --write — a sidecar copied, then its source stuck, keeps the copied file")
    from unittest import mock
    from store import photos

    home = fresh_home()
    placed = seed_legacy_photographs(2)
    cid, box, index, _blob = placed[0]
    legacy = photos.legacy_path(box, index, home).with_suffix(photos.SIDECAR_SUFFIX)
    legacy.write_text('{"box": %d, "index": %d, "note": "the-sidecar-itself"}' % (box, index))
    mark_record(cid, "from-the-store")
    real_unlink = photos.unlink

    def stuck_sidecar(target):
        if target is not None and target.suffix == photos.SIDECAR_SUFFIX:
            raise OSError("unlink said no")
        return real_unlink(target)

    with mock.patch.object(photos, "unlink", side_effect=stuck_sidecar):
        code, _lines = run_cards("photos", write=True, limit=None)
    copied = photos.sidecar_path(cid, home)
    text = copied.read_text() if copied.is_file() else ""
    ok("the-sidecar-itself" in text and "from-the-store" not in text,
       "the copy at the new address is not rewritten from the record",
       f"exists={copied.is_file()}, text={text!r}")
    ok(code == 0 and stamped_at(home), "and the run finishes and stamps",
       f"exit {code}, stamped={stamped_at(home)}")


TESTS = [
    test_long_name,
    test_denominator_outlier,
    test_denominator_outlier_mutation,
    test_digit_count_outlier,
    test_near_duplicate_name,
    test_near_duplicate_name_measured_case,
    case_same_name_different_numbers_keep_distinct_identities,
    case_second_identity_write_changes_nothing,
    case_identity_preview_writes_nothing,
    case_photos_limit_touches_at_most_n,
    case_photos_limit_zero_moves_nothing,
    case_cards_checks_reaches_the_cli,
    case_limited_pass_reports_a_corrupt_photo,
    case_negative_limit_is_refused,
    case_write_limit_zero_moves_nothing_and_stamps_nothing,
    case_limited_then_full_pass_reaches_every_photo,
    case_kill_between_photo_and_sidecar_leaves_sidecar_reachable,
    case_sidecar_that_cannot_move_is_rewritten_from_the_store,
    case_rerun_with_sidecar_that_cannot_move_is_rewritten_from_the_store,
    case_after_the_stamp_the_sidecar_is_at_its_name_and_legacy_is_not_read,
    case_stray_legacy_photo_is_not_returned_once_relocated,
    case_sidecar_and_rewrite_both_fail_refuses_the_card,
    case_copied_sidecar_whose_source_cannot_go_is_not_rewritten,
]


def main() -> int:
    saved = os.environ.get("BANCHI_HOME")
    try:
        for test in TESTS:
            test()
    finally:
        if saved is None:
            os.environ.pop("BANCHI_HOME", None)
        else:
            os.environ["BANCHI_HOME"] = saved
        for where in MADE:
            shutil.rmtree(where, ignore_errors=True)
    print()
    print(f"{PASS} passed, {FAIL} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
