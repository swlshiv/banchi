---
id: D332
title: A card write names its card by cid
---
# D332 — A card write names its card by cid

A write that names a card by its position also carries that card's `cid`, and the server writes nothing when the position holds another card.

Kind: build
Plan: docs/specs/undo.md#112-what-the-store-guarantees (python)
Plan: docs/specs/undo.md#112-what-the-store-guarantees (web)

**Why.** A position can come to hold another card: a mid-box delete, an undo and then a capture, a box number used again. A screen that loaded before the change would write the wrong card and be told it worked.

**The aim is `cid` (D172).** It is frozen and unique, and it follows a card through a re-shoot, a move and a renumber. `capture_id` names one photograph, so a re-shoot changes it.

**One check, under the write's lock, before the state refusals.** `store/master.py` `Inventory`'s `aimed_card` is the home, and `aimed_cards` is its list form. The refusals are the subclasses of `store/master.py` `AimRefused`, and `server/capture_server.py` `_aim_refusal` turns them into HTTP answers once. A list write is refused whole.

**An undo aims at the same `cid`.** For the two undos, the move's and the capture's, and no other write, a move's tombstone counts as naming the card that left it. The capture undo then refuses it as moved.

**The client cannot leave it out.** Every card write function takes a `CardAim`. It goes through `app/src/server.ts` `cardWrite`, or sends one `cid` per card. `app/eslint.config.js` `CARD_PATH_RULES` refuses a card path spelled by hand. `app/src/demoServer.ts` `aimed` is a named copy of the check, because the published demo runs no Python.

**What it does not cover.** A write that names no card by position carries no aim: a box, a section divider, an order line or a new capture. A paid run's key list and `./banchi cards bind` take no position from a screen.
