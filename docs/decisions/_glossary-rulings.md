---
id:
title: Glossary word rulings
---
# D-glossary-rulings — Glossary word rulings

**The rulings below are settled, and every glossary term is renamed everywhere it appears, stored names included; the Pending words are not.**

Kind: process
Home: GLOSSARY.md

The `Home:` file, the root `GLOSSARY.md`, lands with lane B (PR pending).

## Rename scope

**The rename is full.** Every glossary term is renamed in screens, documents, records and code, not only the box and run terms (waiting-page items 94 and 183).

**Stored names rename too.** Keys written to the store and the code fields that read them are renamed (waiting-page item 184).

**This overrides two add-only rules:** the rule that every migration step is additive, stated in the `store/db.py` `_upgrade` docstring, and the lossless rule in D145 (a box's bid is hidden) where it says the same.

## Pause and fault

**An action the owner paused and a fault get different words on every surface** (waiting-page item 205). Item 197 b put "stopped" on capture faults, and captures already use "paused" for the owner's own pause.

## Hold, claim and lock words

- **Box hold words** are "Counted as listed" and "Stop counting as listed" (waiting-page item 195).
- **Claims** means only the owner's own labels on a card. **Lock** means the hold (waiting-page item 191).

## Names for a setting, a state and the paid reader

- The pricing setting is named **Price Rule** (waiting-page item 190).
- A photo the free reader crashed on is **Reader failed** (waiting-page item 192).
- The paid reader's tooltip names no model. The note names it **Banchi AI** (waiting-page item 194, option c).

## Pending

- The box and run words (waiting-page item 95).
- The draft word list, reviewed row by row (waiting-page item 193).

## How the work is done

- **One atomic lane.** The stored-name rename and the code-field rename land together. The payload parse drops any key that is not a dataclass field (`store/cache.py` `_parse_entry`), so a half-done rename loses data.
- **Backup and undo first.** Before that lane, the owner's store gets a backup, and an undo that runs without the new schema.
- **Owner restart only.** The lane runs on the owner's store only at an owner restart, after an owner-run `make backup`.
- **Send and the rest use the captures pair.** Item 205 applies to send and the rest with "paused" for an action the owner paused and "stopped" for a fault. This application is how the work is done. It is not a ruling.
- **Requirement on the rename lane.** The `events` table is history, never rewritten, and each of its readers must accept both spellings. Today `store/db.py` `events_named` matches one spelling of the event name.
- **Fixtures are never modified.** This is an existing repo rule (CLAUDE.md, Real CSV libraries only), not a new one.

Each lane that renames a term cites this record.
