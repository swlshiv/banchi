"""`banchi cards` — the card's stable name and, since lane 2 of `docs/specs/
identity-follows-sku.md`, its identity: preview it, audit it, move the photographs.

EIGHT SUBCOMMANDS AND SIX OF THEM WRITE NOTHING EVER.

  cards name            what the naming would do, or has done — the source census, every
                        card that would land `nophoto:`, every duplicate photograph, and
                        the receipt
  cards audit           does every card's name still resolve to its photograph? THREE
                        verdicts, never two, and the third is `not known`
  cards checks          the four stored-data identification checks (D239):
                        a name too long, a denominator or digit count that disagrees with
                        its set, a name one edit from a sibling in the same set. Review
                        signals, never repairs, never a catalogue call.
  cards identity         `docs/specs/identity-follows-sku.md` §5.5, §7 (lane 2): the
                        migration's own classifier AND the merged D242 report — every
                        card's class (settled, T1-T6, `sku_unknown`,
                        `game_mismatch`), the §4.3 audit, and
                        the name/number contradiction halves, each card named, ending in
                        pass, fail or not known. Previews by default; `--write`
                        performs the one-time migration. `cards contradictions` and `cards
                        sku-names` retire into this — see their own subcommands below.
  cards contradictions  RETIRED into `cards identity` (§5.5). Prints one line and exits.
  cards sku-names       RETIRED into `cards identity` (§5.5's sibling). Prints one line
                        and exits.
  cards photos          move the corpus off the legacy `(box, index)` address onto the
                        card's own name. Previews by default; `--write` performs it
  cards variants        RETIRED into `cards identity --write` (§4.2). Prints one line,
                        writes nothing, and exits 2.

`name`, `audit`, `checks`, `identity`, `contradictions` AND `sku-names` OPEN THE STORE
READ-ONLY AND MUST NEVER CALL `db.connect`. That function is the single entry to the store
and it always calls `_ensure_schema`, so a preview routed through it would PERFORM the
migration it claims to be previewing. It is a hard property with a harness arm behind it,
and it is why `name`, `audit`, `checks` and `identity` all talk to `sqlite3` directly
through this module's own `_read_only`, instead of going through `store.session` — `cards
identity`'s own reader functions (`pipeline/identity_binding.py:read_cards`/`read_skus`/
`read_human_events`/`read_identifications_by_digest`/`listing_skus`) take the connection
this door opens and never call `db.connect` themselves. `cards identity --write` is the one
exception among the three identity-aware subcommands: it previews with the read-only door
and then, only once it has decided what to write, opens `store.Store().write()` for the
press itself — `cards photos`' own preview-then-write shape, not a new one.

`cards photos` IS THE ONE THING HERE THAT TOUCHES 4.45 GB THAT CANNOT BE RE-TAKEN, which is
why it previews first and why every file it moves is verified against a digest that was
already proved. `store/photos.py:adopt` is the per-card step and its docstring carries the
argument for the link-verify-unlink order; this module is the driver, the census and the
report.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import time

from cli import cmd_sku_contradictions, cmd_sku_name_contradictions, resolve
from pipeline import games as games_module
from pipeline import identity_binding as ib
from pipeline import identity_checks
from pipeline.routing import LISTING_DISPUTED
from store import Store, db, files, master, photos
from store.master import IDENTITY_READ, IDENTITY_SKU
from store.numbers import NUMBER_AND_PRINTED_TOTAL, join_key, strip_set_code

# The ladder's own names, in the order `_name_one_card` tries them, so a report can rank a
# source by how much it is worth rather than printing a dict in hash order.
SOURCE_ORDER = ("kept", "disk", "record", "identification", "nophoto")


def _read_only(directory: Path) -> sqlite3.Connection:
    """The store through `store/db.py:open_read_only`, WITHOUT `db.connect`: it never
    migrates, and it sees every commit, including one still in the WAL."""
    return db.open_read_only(db.path(directory))


def _meta(conn: sqlite3.Connection) -> Dict[str, str]:
    try:
        return {str(k): str(v) for k, v in conn.execute("SELECT key, value FROM meta")}
    except sqlite3.OperationalError:
        return {}


def _has_cid(conn: sqlite3.Connection) -> bool:
    return "cid" in {row[1] for row in conn.execute("PRAGMA table_info(cards)")}


def _cards(conn: sqlite3.Connection) -> List[Tuple[str, Optional[str], Optional[int], Optional[int], dict]]:
    """`(key, cid, box, idx, record)` for every card, in ascending position."""
    select = "SELECT key, cid, box, idx, payload FROM cards" if _has_cid(conn) else (
        "SELECT key, NULL AS cid, box, idx, payload FROM cards"
    )
    out = []
    for key, cid, box, idx, text in conn.execute(select):
        try:
            record = json.loads(text)
        except (TypeError, ValueError):
            record = {}
        out.append((str(key), cid, box, idx, record))
    out.sort(key=lambda row: (row[2] is None, row[2] or 0, row[3] is None, row[3] or 0, row[0]))
    return out


def _relocated(conn: sqlite3.Connection) -> bool:
    return bool(_meta(conn).get(db.PHOTOS_RELOCATED))


# ------------------------------------------------------------------------- cards name


def _name(args, say) -> int:
    directory = files.inventory_dir()
    conn = _read_only(directory)
    meta = _meta(conn)
    rows = _cards(conn)
    home = directory.parent

    say(f"STORE  {db.path(directory)}")
    say(f"  schema {meta.get('schema', '?')}   cards {len(rows)}")
    if not _has_cid(conn):
        say("  NO `cid` COLUMN. This store has not been named yet; the next read names it.")
    seeded = meta.get(db.CARD_IDS_SEEDED)
    say(f"  card_ids_seeded {seeded if seeded is not None else '(never)'}")
    sources = meta.get(db.CARD_ID_SOURCES)
    if sources:
        try:
            census = json.loads(sources)
        except (TypeError, ValueError):
            census = {}
        say("  sources: " + "  ".join(
            f"{name}={census.get(name, 0)}" for name in SOURCE_ORDER
        ))
        # `disk: 0` MUST NEVER READ AS "NO PHOTOGRAPH NEEDED HASHING", so it is said out loud.
        if not census.get("disk") and not census.get("record"):
            say("  NOT ONE CARD WAS NAMED FROM ITS OWN BYTES. Every name here came from a "
                "weaker source; `cards audit` is the thing that can say whether they are right.")
        weak = census.get("identification", 0)
        if weak:
            say(f"  {weak} card(s) named from an identification row rather than from a "
                "photograph — a digest that `do_reshoot` can leave stale. Named below.")
    say("")

    # What the naming WOULD do, computed here rather than read back, so a store that has not
    # been named yet produces the same report shape as one that has.
    counters = {name: 0 for name in SOURCE_ORDER}
    counters["suffixed"] = 0
    unnamed: List[str] = []
    weak_keys: List[str] = []
    seen: Dict[str, str] = {}
    duplicates: List[Tuple[str, str, str]] = []
    identifications = {
        str(k): v for k, v in conn.execute(
            "SELECT key, photo_sha256 FROM identifications"
        ) if v
    }
    relocated = _relocated(conn)
    first = last = None
    for key, cid, box, idx, record in rows:
        if isinstance(cid, str) and cid:
            counters["kept"] += 1
            digest = photos.digest_of(cid)
            if digest and digest in seen and seen[digest] != key:
                duplicates.append((key, seen[digest], cid))
            if digest:
                seen.setdefault(digest, key)
            if not photos.is_photo_cid(cid):
                unnamed.append(key)
            if first is None:
                first = (key, cid)
            last = (key, cid)
            continue
        found = photos.find(cid, box, idx, relocated=relocated, home=home)
        if found is not None:
            counters["disk"] += 1
            continue
        if record.get("photo_sha256"):
            counters["record"] += 1
        elif identifications.get(key):
            counters["identification"] += 1
            weak_keys.append(key)
        else:
            counters["nophoto"] += 1
            unnamed.append(key)

    say("WHAT THE NAMING SEES NOW")
    say("  " + "  ".join(f"{name}={counters[name]}" for name in SOURCE_ORDER))
    if weak_keys:
        say(f"  named by an identification row ({len(weak_keys)}): " + ", ".join(weak_keys[:40]))
    if unnamed:
        say(f"  NO PHOTOGRAPH AND NO DIGEST ({len(unnamed)}) — these get `nophoto:` names, "
            "which is a shape and never a NULL:")
        for key in unnamed[:40]:
            say(f"    {key}")
        if len(unnamed) > 40:
            say(f"    … and {len(unnamed) - 40} more")
    if duplicates:
        say(f"  DUPLICATE PHOTOGRAPHS ({len(duplicates)}) — the second and later of each get "
            "a `-<n>` suffix:")
        for key, other, cid in duplicates[:20]:
            say(f"    {key} shares bytes with {other}  ({cid})")
    if first is not None:
        # TWO CARDS A HUMAN CAN CHECK BY HAND with `sha256sum`, which is the only part of this
        # report that does not depend on trusting the program that printed it.
        say("")
        say("  CHECK EITHER OF THESE BY HAND:")
        by_key = {key: (cid, box, idx) for key, cid, box, idx, _r in rows}
        for label, pair in (("first", first), ("last", last)):
            if pair is None:
                continue
            key, cid = pair
            say(f"    {label} {key}  cid {cid}")
            stored_cid, box, idx = by_key.get(key, (cid, None, None))
            found = photos.find(stored_cid, box, idx, relocated=relocated, home=home)
            if found is not None:
                say(f"      sha256sum {found}")

    receipt = directory / db.MIGRATIONS_DIRNAME / db.CARD_ID_RECEIPT
    say("")
    if receipt.is_file():
        say(f"RECEIPT {receipt}")
        try:
            payload = json.loads(receipt.read_text("utf-8"))
        except (OSError, ValueError) as exc:
            say(f"  unreadable: {exc}")
        else:
            for field in ("migrated_at", "card_ids_seeded", "verified_against_disk",
                          "rehashed", "cards_reissued"):
                if field in payload:
                    say(f"  {field}: {payload[field]}")
            if payload.get("reverse"):
                say("  reverse: " + payload["reverse"])
    else:
        say(f"RECEIPT none at {receipt} — this store has not been named by this build.")

    count, total = photos.survey(home)
    say("")
    say(f"PHOTOGRAPH STORE  {photos.root(home)}")
    say(f"  {count} photograph(s), {total:,} bytes")
    say(f"  photos_relocated: {'yes' if relocated else 'NO — the legacy address is still read'}")
    conn.close()
    say("")
    say("NOTHING WAS WRITTEN. This command opens the store read-only and never calls "
        "`db.connect`, because that function performs the migration it would be previewing.")
    return 0


# ------------------------------------------------------------------------ cards audit


def _audit(args, say) -> int:
    """Does every card's name still resolve to its photograph?

    THREE VERDICTS, NEVER TWO, AND THE THIRD IS WHY THIS IS WORTH RUNNING. A check shaped
    "for every card, sha256(file) == cid" over zero rows prints `checked 0, mismatch 0` and
    reads as a pass; this repo has hit that shape enough times to have a rule about it. So an
    absent column, a NULL name, or no photographs at all is `not known` and exits non-zero.

    WHAT IT PROVES IS TEMPORAL. Run immediately after the naming it is close to tautological
    — the naming read those bytes and this reads them again. Its value is that it proves the
    link STILL holds later, after renumbers, moves, deletions and reclaims.
    """
    directory = files.inventory_dir()
    conn = _read_only(directory)
    meta = _meta(conn)
    home = directory.parent
    rows = _cards(conn)
    relocated = _relocated(conn)

    unknown: List[str] = []
    if not _has_cid(conn):
        unknown.append("the `cid` column is absent — this store has never been named")
    nulls = [key for key, cid, *_rest in rows if not cid]
    if nulls:
        unknown.append(
            f"{len(nulls)} card(s) carry no name: {', '.join(nulls[:12])}"
            f"{' …' if len(nulls) > 12 else ''}. An older build strips the column on any "
            "ordinary write; the next read re-issues them."
        )
    if not rows:
        unknown.append("there are no cards in this store")

    checked = match = mismatch = 0
    excused: List[Tuple[str, str]] = []
    missing: List[str] = []
    unprovable: List[Tuple[str, str]] = []
    failures: List[Tuple[str, str, str]] = []
    nbytes = 0

    # THE EXCUSED SET COMES FROM A RECORDED DIGEST AND NEVER FROM THE BARE FACT OF A
    # RE-SHOOT. D172 §7 item 1 is the doubt this answers: the one `reshot` event on the
    # owner's store carries two capture ids and NO digest at all, so before this there was
    # nothing to excuse a re-shot card WITH. `do_reshoot` records `photo_sha256` now, and a
    # `reshot` line without one is a NAMED UNPROVABLE rather than an excuse.
    # The excuse belongs to the card, so it is found by the line's `cid`. A line with none
    # is found by its place, and only such a line is.
    reshot_by_cid: Dict[str, List[str]] = {}
    reshot_by_place: Dict[str, List[str]] = {}
    try:
        for position, text in conn.execute(
            "SELECT position, payload FROM events WHERE event = 'reshot'"
        ):
            try:
                payload = json.loads(text)
            except (TypeError, ValueError):
                payload = {}
            line_cid = payload.get("cid")
            lines, name = ((reshot_by_cid, str(line_cid)) if line_cid
                           else (reshot_by_place, str(position)))
            lines.setdefault(name, []).append(payload.get("photo_sha256") or "")
    except sqlite3.OperationalError:
        pass

    for key, cid, box, idx, record in rows:
        if not cid:
            continue
        checked += 1
        want = photos.digest_of(cid)
        found = photos.find(cid, box, idx, relocated=relocated, home=home)
        if found is None:
            if record.get("photo_reclaimed_at"):
                excused.append((key, "photograph reclaimed on purpose (D89)"))
            elif not photos.is_photo_cid(cid):
                excused.append((key, f"name is a {cid.split(':', 1)[0]}: shape, which names "
                                     "no photograph"))
            else:
                missing.append(key)
            continue
        nbytes += found.stat().st_size
        actual = photos.sha256_of(found)
        if actual == want:
            match += 1
            continue
        recorded = reshot_by_cid.get(cid, []) + reshot_by_place.get(key, [])
        digests = [d for d in recorded if d]
        if digests and actual in digests:
            excused.append((key, f"re-shot, and the `reshot` line records {actual[:12]}…"))
            continue
        if recorded and not digests:
            unprovable.append((key, "a `reshot` line with no recorded digest — the bare fact "
                                    "of a re-shoot is never an excuse"))
            continue
        mismatch += 1
        failures.append((key, want or "?", actual))

    count, total = photos.survey(home)
    say(f"CID AUDIT  {db.path(directory)}")
    say(f"  schema {meta.get('schema', '?')}   cards {len(rows)}   photographs {count}")
    say(f"  checked {checked}   match {match}   mismatch {mismatch}   excused {len(excused)}")
    say(f"  read {nbytes:,} bytes")
    if missing:
        say(f"  NO FILE AT EITHER NAME ({len(missing)}): " + ", ".join(missing[:20]))
    if unprovable:
        say(f"  UNPROVABLE ({len(unprovable)}):")
        for key, why in unprovable[:20]:
            say(f"    {key}  {why}")
    if failures:
        say(f"  MISMATCH ({len(failures)}):")
        for key, want, actual in failures[:40]:
            say(f"    {key}  named {want[:16]}…  file hashes {actual[:16]}…")
    if excused and getattr(args, "verbose", False):
        say(f"  excused ({len(excused)}):")
        for key, why in excused[:40]:
            say(f"    {key}  {why}")
    conn.close()

    if not checked and not unknown:
        unknown.append("no card carried a name to check")
    if unknown:
        say("")
        say("VERDICT: not known")
        for line in unknown:
            say(f"  {line}")
        say("  `not known` is a third verdict on purpose. A check over zero rows prints "
            "`checked 0, mismatch 0` and reads as a pass, and that is the shape this repo "
            "keeps paying for.")
        return 2
    if failures or missing or unprovable:
        say("")
        say("VERDICT: fail")
        return 1
    say("")
    say("VERDICT: pass — every named card's photograph hashes to its name, or is excused by "
        "a recorded digest.")
    return 0


# ------------------------------------------------------------------------ cards checks


def _checks(args, say) -> int:
    """The four stored-data checks `D239` builds: read-only, no catalogue,
    no network, never a repair. Opens the store the same way `audit` does, straight
    `sqlite3`, never `db.connect` — a migration is not a preview's business. The name and
    number judged are what the camera read (`cli/resolve.card_reading`), never a bound
    card's listing. `set_name` is the SKU's fact.
    """
    directory = files.inventory_dir()
    conn = _read_only(directory)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(cards)")}
    cards = ib.read_cards(conn)
    conn.close()

    if "set_name" not in columns:
        say("VERDICT: not known — this store has no `set_name` column, so class 2, 3 and 4 "
            "cannot be checked. Any write press adds it on open, such as "
            "`banchi cards identity --write`.")
        return 2
    if not cards:
        say("VERDICT: not known — there are no cards in this store")
        return 2

    rows = []
    unread = 0
    for card in cards:
        reading = resolve.card_reading(card)
        if reading.outcome == resolve.READING_UNAVAILABLE:
            unread += 1
        number = reading.number
        strategy = games_module.get(card.game or games_module.DEFAULT_GAME)["join_key"]
        if (strategy == NUMBER_AND_PRINTED_TOTAL and number and reading.printed_total
                and "/" not in number):
            number = join_key(strip_set_code(number), reading.printed_total)
        rows.append(identity_checks.CardRecord(
            key=card.key, name=reading.name or None, number=number, set_name=card.set_name,
        ))
    if unread == len(cards):
        say(f"VERDICT: not known — none of the {len(cards)} card(s) carries a stored read")
        return 2

    results = identity_checks.run_all(rows)
    total = sum(len(flags) for flags in results.values())
    say(f"IDENTITY CHECKS  {db.path(directory)}")
    say(f"  cards {len(rows)}")
    if unread:
        say(f"  not judged, no stored read: {unread}")
    for name, flags in results.items():
        say(f"  {name}: {len(flags)}")
        if flags and getattr(args, "verbose", False):
            for flag in flags:
                say(f"    {flag.key}  {flag.detail}")
    say("")
    say(f"VERDICT: {total} flag(s). Each is a review signal, never a repair — look at the "
        "photo before touching the card.")
    return 0


# ---------------------------------------------------------------------- cards identity


def _read_plan(directory: Path) -> Tuple["ib.MigrationPlan", "ib.AuditFindings", Dict[str, "ib.SkuRow"]]:
    """The whole read-only pass §7 and §4.3 need — one `_read_only` connection, closed
    before this returns. Shared by the preview and by `--write`'s own preview-then-write
    shape (`cards photos`' own idiom, not a new one)."""
    conn = _read_only(directory)
    try:
        cards = ib.read_cards(conn)
        skus = ib.read_skus(conn)
        events = ib.read_human_events(conn)
        identifications = ib.read_identifications_by_digest(conn)
        listings = ib.listing_skus(conn)
    finally:
        conn.close()
    plan = ib.plan_migration(cards, skus, events, identifications)
    findings = ib.audit(cards, skus, listings)
    return plan, findings, skus


def _print_plan(plan: "ib.MigrationPlan", findings: "ib.AuditFindings", say) -> None:
    counts = plan.counts
    # A held card that has left is listed once, apart, whatever its class: neither total
    # below holds it, and the summary line counts it on its own.
    gone = [p for p in plan.plans if ib.left_while_held(p)]
    derive_total = sum(counts[c] for c in ib.DERIVING_CLASSES) - sum(
        1 for p in gone if ib.derives(p.cls)
    )
    held = [p for p in plan.plans if ib.held(p.cls) and not ib.left_while_held(p)]
    held_total = len(held)
    identified_held = sum(1 for p in held if p.state == master.IDENTIFIED)
    sold_held = sum(1 for p in held if p.state == master.SOLD)
    other_held = held_total - identified_held - sold_held

    say("CLASSES (identity-follows-sku.md §7.2)")
    say(f"  settled {counts[ib.SETTLED]:>3}  keep — bound by a person or an earlier press")
    say(f"  T3   {counts[ib.T3]:>5}  derive — a human act chose this SKU")
    say(f"  T5   {counts[ib.T5]:>5}  HOLD — read disputes the SKU, or is blank, no human act")
    say(f"  T4s  {counts[ib.T4S]:>5}  HOLD — number disagrees, name names more than one product")
    say(f"  T4u  {counts[ib.T4U]:>5}  derive — number disagrees, name names exactly one (D162)")
    say(f"  T1   {counts[ib.T1]:>5}  derive — name equal after the fold")
    say(f"  T2   {counts[ib.T2]:>5}  derive — name a near miss, not disputed")
    say(f"  T6   {counts[ib.T6]:>5}  no SKU — nothing to derive")
    say(f"  {ib.SKU_UNKNOWN:<4} {counts[ib.SKU_UNKNOWN]:>5}  SKU not yet in the table")
    say(f"  {ib.GAME_MISMATCH:<4} {counts[ib.GAME_MISMATCH]:>5}  left as it is — the card's "
        "game and its SKU disagree")
    say("")
    say(f"  {derive_total} derive, {held_total} held "
        f"({identified_held} identified, {sold_held} sold"
        + (f", {other_held} other" if other_held else "") + ")"
        + (f", {len(gone)} held and left" if gone else ""))
    if gone:
        say("")
        say(f"HELD CARDS THAT HAVE LEFT, left as they are ({len(gone)}):")
        for p in gone:
            say(f"    {p.key}  {p.cls}  {p.state}")
    if held:
        say("")
        say("HELD CARDS:")
        for p in held:
            say(f"    {p.key}  {p.cls}  {p.state}")

    # §7.2's own test for this list: the READ DISPUTES THE ROW (`ib.name_disputes`, the
    # exact test T5's gate already runs), never a bare string inequality — a T1/T2-shaped
    # spelling difference reaching T3 by way of a human's own correction is not a dispute,
    # and counting it as one over-reported this list 148-for-38 on the owner's store before
    # this fix.
    disputed_names = [
        p for p in plan.plans
        if p.cls == ib.T3 and p.classification.row is not None
        and ib.name_disputes(p.read_name, [ib._row_dict(p.classification.row)])
    ]
    if disputed_names:
        say("")
        say(f"T3 CARDS WHOSE DRAWN NAME WILL DISPUTE THE READ ({len(disputed_names)}, "
            "ruling 2 — derive, listed once):")
        for p in disputed_names[:80]:
            say(f"    {p.key}  read {p.read_name!r}  ->  {p.classification.new_name!r}")
        if len(disputed_names) > 80:
            say(f"    … and {len(disputed_names) - 80} more")

    say("")
    _print_findings(findings, say)


def _print_findings(findings: "ib.AuditFindings", say) -> None:
    """Each count of the report, with what it counted named under it."""
    say("AUDIT (§4.3) — the store's own health, over whatever bindings already exist")
    say(f"  identity drift (bound card disagrees with its SKU row): {len(findings.identity_drift)}")
    for key, sku in findings.identity_drift:
        say(f"    {key}  SKU {sku}")
    say(f"  SKU absent from the table: {len(findings.sku_not_in_table)}")
    for key, sku in findings.sku_not_in_table:
        say(f"    {key}  SKU {sku}")
    say(f"  product rarity disagreement: {len(findings.rarity_disagreement)}")
    for (line, set_name, name, number), rarities in findings.rarity_disagreement:
        say(f"    {line} / {set_name} / {name} / {number}: {', '.join(rarities)}")
    say("  card's game disagrees with its SKU, left as it is — correct whichever is wrong, "
        f"the card's game or its listing: {len(findings.game_mismatches)}")
    for key, why in findings.game_mismatches:
        say(f"    {key}  {why}")
    if findings.departed_mismatches:
        say("  card(s) that have left, with a game and a SKU that disagree, left as they are: "
            f"{len(findings.departed_mismatches)}")
        for key, why in findings.departed_mismatches:
            say(f"    {key}  {why}")
    say(f"  bound cards held on their read (identity_source=read): {len(findings.held_on_read)}")
    for key, sku in findings.held_on_read:
        say(f"    {key}  SKU {sku}")

    say("")
    say("NAME/NUMBER CONTRADICTIONS (§5.5 — replaces `cards contradictions`/`cards "
        "sku-names`, owner-approved bindings excluded: a human answer/correction/confirm, "
        "or this press's own migration)")
    say(f"  name half (read disputes its own bound SKU): {len(findings.name_half)}")
    for key in findings.name_half:
        say(f"    {key}")
    say(f"  number half (read number disagrees with its own bound SKU): {len(findings.number_half)}")
    for key in findings.number_half:
        say(f"    {key}")


def _identity_verdict(plan: "ib.MigrationPlan", findings: "ib.AuditFindings", say) -> int:
    """§4.3's three verdicts, and the report's last line. The name and number halves and a
    held card are review signals, so none of them fails the run. A pass speaks only for the
    cards that were compared."""
    failures = [
        f"{len(found)} {what}" for found, what in (
            (findings.identity_drift, "card(s) disagree with their SKU row"),
            (findings.sku_not_in_table, "SKU(s) absent from the table"),
            (findings.rarity_disagreement, "product(s) with two rarities"),
            (findings.game_mismatches, "card(s) whose game disagrees with their SKU"),
        ) if found
    ]
    say("")
    if failures:
        say(f"VERDICT: fail — {'; '.join(failures)}. Each is named above.")
        return 1
    if not findings.compared:
        say("VERDICT: not known — no card takes its identity from its SKU, so no card was "
            "compared with its row")
        return 2
    others = sum(1 for p in plan.plans if p.sku) - findings.compared
    say(f"VERDICT: pass — {findings.compared} card(s) that take their identity from their SKU "
        "agree with their SKU row, and every SKU is in the table"
        + (f". {others} other card(s) with a SKU were not compared" if others else ""))
    return 0


def _identity(args, say) -> int:
    """`docs/specs/identity-follows-sku.md` §5.5, §7 (lane 2). Previews by default; `--write`
    performs the one-time migration. NEVER calls `db.connect` for the preview half — see the
    module docstring."""
    write = bool(getattr(args, "write", False))
    directory = files.inventory_dir()
    plan, findings, skus = _read_plan(directory)

    say(f"IDENTITY  {db.path(directory)}")
    say(f"  {len(plan.plans)} card(s) checked; {'WRITING' if write else 'PREVIEW, nothing will be written'}")
    say("")
    _print_plan(plan, findings, say)

    if not write:
        say("")
        say("Nothing was written. Re-run with `--write` to bind every deriving class and "
            "hold the rest — re-runnable, and a card already bound correctly is skipped.")
        return _identity_verdict(plan, findings, say)

    started = time.monotonic()
    census = {
        "bound": 0, "unchanged": 0, "held": 0, "review_opened": 0,
        "review_already_open": 0, "review_blocked": 0, "sold_reported": 0,
        "skipped_moved": 0,
    }
    refreshed: List[str] = []
    blocked_entries: List[Tuple[str, str, str]] = []
    with Store().write() as snapshot:
        for p in plan.plans:
            card = snapshot.inventory.cards.get(p.key)
            planned = (p.cid, p.sku, p.identity_source, p.bound_by, p.game)
            if (
                card is None
                or (card.cid, card.sku, card.identity_source, card.bound_by,
                    card.game or games_module.DEFAULT_GAME) != planned
                or (ib.has_stored_read(card) and ib.stored_read(card)
                    != (p.read_name, p.read_number, p.read_printed_total))
            ):
                # THE IN-LOCK RE-CHECK §7.3 NAMES, the one `cards photos` also makes: a
                # card that was bound, confirmed or re-read between the preview above and
                # this write is a card this pass no longer has authority to describe.
                census["skipped_moved"] += 1
                continue
            if p.cls == ib.GAME_MISMATCH:
                # Left as it is, the stored read included. The report names it.
                continue
            if ib.left_while_held(card):
                if card.state == master.SOLD:
                    census["sold_reported"] += 1
                continue
            if not ib.has_stored_read(card):
                card.read_name = p.read_name
                card.read_number = p.read_number
                card.read_printed_total = p.read_printed_total
            if p.cls == ib.SETTLED or ib.derives(p.cls):
                bound = card.identity_source == IDENTITY_SKU
                if bound and not ib.drifted(card, snapshot.skus.entries[card.sku]):
                    census["unchanged"] += 1
                    continue
                row = snapshot.skus.entries[p.sku]
                strategy = games_module.get(p.game)["join_key"]
                product_line = games_module.get(p.game).get("product_line")
                disputed = ib.name_disputes(p.read_name, [ib._row_dict(row)])
                # A card already bound keeps who bound it and when. Only the SKU's facts
                # moved.
                snapshot.inventory.bind_sku(
                    p.key, p.sku, bound_by=card.bound_by if bound else "migration",
                    skus=snapshot.skus, number_strategy=strategy,
                    expected_product_line=product_line, read_disputes=disputed,
                    at=card.bound_at if bound else None,
                )
                if bound:
                    refreshed.append(p.key)
                    continue
                # THE CLASS, RECORDED ON THE EVENT (§7.3, "with the class recorded on the
                # event") — `bind_sku`'s own `event=` only renames the line, and lane 1's
                # signature (owned by that lane, not this one) carries no field for it, so
                # this is a second, plain line beside the one `bind_sku` already appends,
                # never a second WRITER of the identity itself.
                snapshot.inventory.events.append({
                    "at": master.now(), "event": "identity_migration_classified",
                    "position": p.key, "sku": p.sku, "class": p.cls,
                })
                census["bound"] += 1
            elif ib.held(p.cls):
                if card.identity_source != IDENTITY_READ:
                    # `Inventory.hold_sku` (identity-follows-sku.md §4.1/§4.3, lane 7): the
                    # sanctioned "the SKU is known, the read disputes it" writer, replacing
                    # the `card.identity_source = IDENTITY_READ` this branch wrote directly
                    # before that lane. `sku=None` — this press has no SKU to offer; the
                    # card already carries whatever one it is disputing, from before this
                    # migration ran — so the lookup is skipped and `card.sku` stays exactly
                    # as it is. `read_disputes=None` (the default) leaves that field alone
                    # too: this migration has no fresh dispute test of its own to run here.
                    snapshot.inventory.hold_sku(
                        p.key, event="identity_migration_held",
                    )
                    census["held"] += 1
                if card.state == master.IDENTIFIED:
                    # MEASURED ON THE OWNER'S STORE: held, identified cards already carry a
                    # HUMAN-CLEARED entry from an earlier, DIFFERENT question — 3/968 and
                    # 3/987 under `no_catalog_row` in the REVIEW queue, 3/747 and 3/811 under
                    # `set_ambiguous` in the PARKED queue (D37's stand-down: a human set them
                    # aside rather than answering). §7.3's own premise ("a held card has no
                    # answered entry... every held card is in the no-human class") is false
                    # for all four. BOTH QUEUES ARE CHECKED — `_drop_from_stores`'s own
                    # comment in `server/capture_server.py` is the precedent: "a position can
                    # hold an entry in each file... nothing in store/queues.py prevents it" —
                    # so a card cleared in EITHER one has already had its question answered,
                    # and `Queue.upsert` (D167/D4's own protection: never re-queue a position
                    # a human already answered) correctly refuses on the review side rather
                    # than overwriting that human's line. Reported rather than forced through.
                    review_existing = snapshot.review.entries.get(p.key) or snapshot.parked.entries.get(p.key)
                    cleared_in = ib.already_cleared(
                        snapshot.review.entries, snapshot.parked.entries, p.key,
                    )
                    if cleared_in is not None:
                        census["review_blocked"] += 1
                        blocked_entries.append((p.key, cleared_in[1], cleared_in[0]))
                    elif review_existing is not None and review_existing.reason == LISTING_DISPUTED:
                        # RE-RUNNABLE (§7.3): an entry this same press already opened is
                        # left exactly as it is rather than upserted again — upserting an
                        # identical entry is harmless, but "re-runnable" means the SECOND
                        # `--write` is a no-op, and this is the one write this branch could
                        # otherwise repeat on every pass.
                        census["review_already_open"] += 1
                    else:
                        entry = ib.held_review_entry(card, p.classification.row, plan)
                        snapshot.review.upsert(entry)
                        census["review_opened"] += 1
                elif card.state == master.SOLD:
                    census["sold_reported"] += 1
    elapsed = time.monotonic() - started

    say("")
    say("WROTE")
    say(f"  bound (T1/T2/T3/T4u, bound_by=migration): {census['bound']}")
    say(f"  already correctly bound, skipped: {census['unchanged']}")
    say(f"  bound cards given their SKU's new facts: {len(refreshed)}")
    for key in refreshed:
        say(f"    {key}")
    say(f"  held (identity_source=read): {census['held']}")
    say(f"  review entries opened (listing_disputed): {census['review_opened']}")
    if census["review_already_open"]:
        say(f"  already open from an earlier --write, untouched: {census['review_already_open']}")
    if census["review_blocked"]:
        say(f"  HELD, IDENTIFIED, ITS QUESTION ALREADY CLEARED BY A PERSON — no new entry "
            f"opened, D167/D4's own protection: {census['review_blocked']}")
        for key, reason, queue in blocked_entries:
            say(f"    {key}  already cleared in {queue}, under {reason!r}")
    say(f"  sold and held, report only: {census['sold_reported']}")
    if census["skipped_moved"]:
        say(f"  SKIPPED, the card changed since the preview: {census['skipped_moved']}")
    say(f"  write took {elapsed:.2f}s, including every FTS index trigger the identity "
        "writes above fired (§5.2 — no FTS change was needed, the existing trigger indexes "
        "the new `name`/`number` on every UPDATE)")
    after_plan, after_findings, _ = _read_plan(directory)
    say("")
    say("AFTER THE WRITE")
    _print_findings(after_findings, say)
    return _identity_verdict(after_plan, after_findings, say)


# ----------------------------------------------------------------------- cards photos


def _move_sidecar(key, cid, sidecar, box, idx, record, home, refusals, census) -> bool:
    """Bring a card's legacy sidecar to its name. True when a sidecar was moved or rewritten.

    `sidecar` is the one beside the card's own photograph. `photos.adopt_sidecar` leaves one
    that is not this card's where it is.

    A SIDECAR THAT CANNOT MOVE IS REWRITTEN FROM THE STORE'S RECORD (`photos.claims_payload`),
    because the sidecar is the backup the store is rebuilt from and a card without one has
    none. Only when that write fails too is the card counted refused, so the run exits
    non-zero and does not stamp. When `adopt_sidecar` failed after the target already
    existed (copied, source not unlinked), the target is kept and not rewritten.
    """
    if not sidecar.is_file():
        return False
    try:
        return photos.adopt_sidecar(sidecar, cid, home) != "left"
    except OSError:
        if photos.sidecar_path(cid, home).is_file():
            return True
    claims = {name: record.get(name) for name in photos.CLAIM_WIRE_NAMES}
    try:
        photos.write_sidecar(cid, photos.claims_payload(box, idx, claims), home)
        return True
    except OSError as exc:
        census["refused"] += 1
        refusals.append((key, f"sidecar: {exc}"))
        return False


class _LegacyByContent:
    """The photographs still at a box-and-number address, found by their bytes.

    For a store whose records shifted before the move: a card's photograph is then under
    another card's number. Each file is read once, and only when a card needs the search.
    """

    def __init__(self, home: Path) -> None:
        self.home = home
        self.found: Optional[Dict[str, List[Path]]] = None

    def find(self, digest: str) -> Optional[Path]:
        if self.found is None:
            self.found = {}
            for entry in photos.legacy_photos(self.home):
                self.found.setdefault(photos.sha256_of(entry), []).append(entry)
        return next((entry for entry in self.found.get(digest, []) if entry.is_file()), None)


def _photos(args, say) -> int:
    """Move the corpus onto the card's own name. Previews unless `--write`.

    RESUMABLE AND VERIFIED PER CARD, which is `store/photos.py:adopt`'s whole design: hard
    link, re-hash the destination, THEN unlink the source, so the bytes exist under at least
    one name at every instant and a re-run finishes whatever a kill interrupted.

    IT TAKES NO STORE WRITE LOCK AND OPENS THE DATABASE READ-ONLY — except for the one
    statement that stamps `photos_relocated` when a pass finds every card at its name. So it
    can be interrupted freely, it cannot corrupt a transaction, and it does not contend with
    a live capture server for the flock.
    """
    write = bool(getattr(args, "write", False))
    accept = bool(getattr(args, "accept", False))
    limit = getattr(args, "limit", None)
    if limit is not None and int(limit) < 0:
        say("--limit must be 0 or more.")
        return 2
    if accept and not write:
        say("--accept goes with --write. Nothing was moved.")
        return 2
    directory = files.inventory_dir()
    conn = _read_only(directory)
    home = directory.parent
    if not _has_cid(conn):
        say("This store has no `cid` column, so no photograph has a name to move to. Open "
            "the store once with this build — the next read names every card — then run "
            "this again.")
        conn.close()
        return 2
    rows = _cards(conn)
    already_relocated = _relocated(conn)
    conn.close()

    say(f"PHOTOGRAPHS -> {photos.root(home)}")
    say(f"  {len(rows)} card(s); {'WRITING' if write else 'PREVIEW, nothing will be moved'}")
    if already_relocated:
        say("  this store is already stamped `photos_relocated`; a re-run moves anything "
            "that arrived since.")
    say("")

    census = {
        "already": 0, "moved": 0, "refused": 0, "unnamed": 0, "no_file": 0,
        "sidecars": 0, "reclaimed": 0,
    }
    refusals: List[Tuple[str, str]] = []
    missing: List[str] = []
    bytes_moved = 0
    would: List[Tuple[str, Path, Path]] = []

    stopped_at_limit = False
    by_content = _LegacyByContent(home)
    claimed = {photos.digest_of(row[1]) for row in rows if photos.is_photo_cid(row[1])}
    for key, cid, box, idx, record in rows:
        # `--limit 0` moves none; the test is `is not None`, never truthiness.
        if limit is not None and census["moved"] >= int(limit):
            stopped_at_limit = True
            break
        if not photos.is_photo_cid(cid):
            # A `moved:` tombstone or a `nophoto:` card names no file. Neither is a problem
            # and both are counted rather than skipped silently.
            census["unnamed"] += 1
            continue
        source = photos.legacy_path(box, idx, home) if box is not None and idx is not None \
            else None
        target = photos.path(cid, home)
        digest = photos.digest_of(cid)
        found = source if source is not None and source.is_file() else None
        if target.is_file():
            census["already"] += 1
            if not write or source is None:
                continue
            # A SOURCE STILL SITTING AT THE OLD ADDRESS WITH THE CARD'S OWN BYTES IS THE
            # FOOTPRINT OF AN INTERRUPTED RUN, and clearing it finishes that run. Other bytes
            # are another card's photograph: it and its sidecar stay for that card.
            if found is not None:
                if photos.sha256_of(found) != digest:
                    continue
                try:
                    photos.adopt(found, cid, home)
                except files.StoreError as exc:
                    census["refused"] += 1
                    refusals.append((key, str(exc)))
            # A KILL BETWEEN THE PHOTO MOVE AND THE SIDECAR MOVE LEAVES THE SIDECAR AT ITS
            # LEGACY ADDRESS. Move it now, or rewrite it from the record.
            sidecar = source.with_suffix(photos.SIDECAR_SUFFIX)
            if _move_sidecar(key, cid, sidecar, box, idx, record, home, refusals, census):
                census["sidecars"] += 1
            continue
        if record.get("photo_reclaimed_at"):
            census["reclaimed"] += 1
            continue
        # THE ADDRESS FIRST, THE BYTES SECOND. The preview reads no photograph it can place.
        if found is None or (write and photos.sha256_of(found) != digest):
            own = by_content.find(digest)
            if own is not None:
                found = own
            elif found is not None and photos.sha256_of(found) in claimed:
                # Another card's photograph stays for that card. A damaged file is left to `adopt`.
                census["refused"] += 1
                refusals.append((key, "the file at its address is another card's photograph, "
                                      "and its own was not found"))
                continue
        if found is None:
            census["no_file"] += 1
            missing.append(key)
            continue
        if not write:
            would.append((key, found, target))
            bytes_moved += found.stat().st_size
            census["moved"] += 1
            continue
        size = found.stat().st_size
        try:
            verdict = photos.adopt(found, cid, home)
        except files.StoreError as exc:
            census["refused"] += 1
            refusals.append((key, str(exc)))
            continue
        census[verdict] += 1
        if verdict == "moved":
            bytes_moved += size
        sidecar = found.with_suffix(photos.SIDECAR_SUFFIX)
        if _move_sidecar(key, cid, sidecar, box, idx, record, home, refusals, census):
            census["sidecars"] += 1

    say("  " + "  ".join(f"{name}={value}" for name, value in census.items()))
    say(f"  {bytes_moved:,} bytes {'moved' if write else 'would move'}")
    if census["already"]:
        say("  A photograph already at its name is not read here: `banchi cards audit` checks "
            "its contents.")
    if would:
        say("")
        say("  FIRST FEW:")
        for key, source, target in would[:10]:
            say(f"    {key}  {source.name} -> {target.relative_to(home)}")
        if len(would) > 10:
            say(f"    … and {len(would) - 10} more")
    if refusals:
        say("")
        say(f"  REFUSED ({len(refusals)}) — each left exactly where it was:")
        for key, why in refusals[:20]:
            say(f"    {key}  {why}")
        if len(refusals) > 20:
            say(f"    … and {len(refusals) - 20} more")
    if missing:
        say("")
        say(f"  NO PHOTOGRAPH FOUND ({len(missing)}):")
        for key in missing[:20]:
            say(f"    {key}")
        if len(missing) > 20:
            say(f"    … and {len(missing) - 20} more")
    left = list(photos.legacy_photos(home)) if write and not stopped_at_limit else []
    if left:
        say("")
        say(f"  STILL AT A BOX-AND-NUMBER ADDRESS ({len(left)}) — left where they are:")
        for entry in left[:20]:
            say(f"    {entry.relative_to(home)}")

    if not write:
        say("")
        say("Nothing was moved. Re-run with `--write` to perform it; it is resumable, so a "
            "kill costs nothing and a second run finishes it.")
        return 0

    # THE STAMP IS THE LAST THING AND ONLY ON A CLEAN PASS. Until it is set, `photos.find`
    # still reads the legacy address, which is what keeps every screen drawing during a
    # partial move; once set, the legacy address is never consulted again.
    outstanding = census["refused"] + census["no_file"]
    if outstanding and not accept:
        say("")
        retake = ("Retake the photo of each card named above (Re-Shoot This Photo on the "
                  "Inventory screen)")
        if already_relocated:
            say(f"  {outstanding} card(s) are not at their name. This store is already stamped "
                "`photos_relocated`, and it stays stamped.")
            say(f"  {retake}.")
            return 1
        # The server refuses a remove and a move on this same test (`_refuse_unmoved_photos`).
        held = photos.first_at_legacy_address(home) is not None
        say(f"  {outstanding} card(s) are not at their name, so `photos_relocated` is NOT "
            "stamped and the legacy address is still read."
            + (" Until it is stamped, a card cannot be removed or moved." if held else ""))
        say(f"  {retake}, then run this again. For a card that cannot be retaken, `banchi cards "
            "photos --write --accept` stamps anyway: a file left at a box-and-number address "
            "is never read again, and none is deleted.")
        return 1
    if stopped_at_limit:
        say("")
        if already_relocated:
            say("  Stopped at --limit. Run again to move the rest.")
        else:
            say("  Stopped at --limit, so `photos_relocated` is NOT stamped and the legacy "
                "address is still read. Run again to move the rest.")
        return 0
    with files.exclusive(directory):
        conn = db.connect(directory, locked=True)
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
                (db.PHOTOS_RELOCATED, master.now()),
            )
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        conn.close()
    say("")
    if outstanding:
        say(f"  ACCEPTED: {outstanding} card(s) named above are not at their name.")
    say("  STAMPED `photos_relocated`. The legacy `(box, index)` address is never read "
        "again — a renumber moves no file, a move moves no file, and two cards cannot "
        "compose one photograph's name.")
    return 0


def _variants(args, say) -> int:
    """RETIRED into `cards identity --write` (`docs/specs/identity-follows-sku.md` §4.2, §9
    item 7). This press wrote `set_name` and `rarity` onto a card directly, off an export
    file. `Inventory.bind_sku` is now the one writer of those two fields. It copies them from
    the `skus` table, which `banchi skus adopt --write` fills from every export this press
    read, plus the live exports. So `cards identity --write` fills every card this press
    filled, and it also moves the rest of the identity with them.

    Two cases this press filled and nothing fills now, both on purpose. A HELD card (T4s,
    T5) keeps its identity exactly as it is (§7.3). Its SKU is disputed, so a SKU fact on it
    would be a guess. A card whose SKU is not in the table (`sku_unknown`) keeps a null set,
    as this press already did for a SKU no export resolved. `cards identity` lists both.

    REFUSES WITH EXIT 2, NOT 0 like `cards contradictions`. That command wrote nothing, so
    an exit of 0 told the operator no lie. This one was a write press, and an exit of 0 on
    `--write` would say that a write happened."""
    say("`cards variants` is retired. Run `./banchi cards identity` to preview, then "
        "`--write`. It fills `set` and `rarity` from the SKU table for every card it binds. "
        "Nothing was written.")
    return 2


# --------------------------------------------------------------------------- dispatch


_SUBCOMMANDS = {
    "name": _name,
    "audit": _audit,
    "checks": _checks,
    "identity": _identity,
    "contradictions": cmd_sku_contradictions.run,
    "sku-names": cmd_sku_name_contradictions.run,
    "photos": _photos,
    "variants": _variants,
}


def run(args, say) -> int:
    action = getattr(args, "cards_action", None)
    handler = _SUBCOMMANDS.get(action)
    if handler is None:
        say("banchi cards <name|audit|checks|identity|contradictions|sku-names|photos|variants>")
        return 2
    return handler(args, say)
