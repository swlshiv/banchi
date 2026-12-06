---
id:
title: Glossary word rulings
---
# D-glossary-rulings — Glossary word rulings

**Every glossary term is renamed everywhere it appears, stored names included, and each word below is settled.**

Kind: process
Home: GLOSSARY.md

## Rename scope

**The rename is full.** Every glossary term is renamed in code, the CLI, routes, screens and docs, not only the box and run terms (waiting-page items 94 and 183).

**Stored names rename too.** Keys written to the store and the code fields that read them are renamed (waiting-page item 184).

**The stored-name rename is one atomic lane.** Stored keys and the code fields change together. The payload parse drops any key that is not a dataclass field (`store/cache.py` `_parse_entry`), so a half-done rename loses data.

**Before that lane,** the owner's store gets a backup, and an undo exists that runs without the new schema.

**The lane runs on the owner's store only at an owner restart,** after an owner-run `make backup`.

**The `events` table is history.** Its rows are never rewritten, and its readers accept both spellings.

**Fixtures are never modified.**

**This overrides two add-only rules:** the rule that every migration step is additive, stated in `store/db.py` `_upgrade`, and the lossless rule in D145 (a box's bid is hidden) where it says the same.

## Pause and fault

**Paused means the owner paused it. Stopped means a fault.** This holds on every surface: captures, send and the rest (waiting-page items 197 and 205).

## Hold, claim and lock words

- **Box hold words** are "Counted as listed" and "Stop counting as listed" (waiting-page item 195).
- **Claims** means only the owner's own labels on a card. **Lock** means the hold (waiting-page item 191).

## Names for a setting and a state

- The pricing setting is named **Price Rule** (waiting-page item 190).
- A photo the free reader crashed on is **Reader failed** (waiting-page item 192).

## Pending

- The box and run words (waiting-page item 95).
- The draft word list, reviewed row by row (waiting-page item 193).

Each lane that renames a term cites this record.
