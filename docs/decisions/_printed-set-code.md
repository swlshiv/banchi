---
id:
title: The paid read reports the printed set code
---

# D-printed-set-code — The paid read reports the printed set code

**The paid read may copy a Riftbound card's printed set code, and the join uses it only to break a set tie.**

The join settles by the code only where no operator hint covers the tie. Copying a printed code is not guessing. Naming a set is, and the model is
never asked for one.

Kind: build
Plan: docs/specs/multi-game.md#12-the-printed-set-code (python)

## The limits

- Riftbound only. `identify/prompt.py` `RIFTBOUND_SCHEMA` holds the optional `set_code`. The collector number never
  carries it.
- The code is its own field, never the set hint. The Riftbound `set_aliases` rows in `pipeline/games.py` are the one table. The join takes
  an exact hit only: no prefix and no abbreviation rule, because small print misreads by one letter.
- The codes are rows of `set_aliases`, so a typed hint reads them too. No typed answer differs on the fixture's set names.
- A blank or unknown code, or one that names no candidate set, leaves the card `set_ambiguous` with every candidate.
- A set hint and a code that name different sets send the card to review.
- A candidate set that the table does not name is a promo or bundle set. It can print the same code, so the code
  settles nothing beside it. It only narrows the offer to the named set plus those sets.
- A card that resolves to one set does not read the code.
- The store keeps the code as `read_set_code`, so a join, a send and a queue refresh off the store read what the
  paid read saw.

## Why

Reprints share a name and a number across sets, so a box with no set hint sends each of them to review. The card
itself says which set it is.
