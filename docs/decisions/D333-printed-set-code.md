---
id: D333
title: The printed set code and the accepted free read break a set tie
---

# D333 — The printed set code and the accepted free read break a set tie

**Two sources say which set a Riftbound card is from, and the join uses each only to break a set tie.** The paid
read may copy the card's printed set code. An accepted free read carries the set that it matched. The print that
this Mac reads is held by its own limits (D2).

The join settles by either one only where no operator hint covers the tie. Copying a printed code is not guessing.
Naming a set is, and the paid read is never asked for one.

Kind: build
Plan: docs/specs/multi-game.md#12-the-printed-set-code (python)

## The limits

- Riftbound only. `identify/prompt.py` `RIFTBOUND_SCHEMA` holds the optional `set_code`, and the collector number
  never carries it. A game's `accepted_read_breaks_set_tie` line in `pipeline/games.py` turns the free read's set on.
- Each source is its own field. Neither is the set hint. The free read's set is never stored or shown as the code
  that the card prints.
- The Riftbound `set_aliases` rows in `pipeline/games.py` are the one table of codes. The join takes an exact hit
  only: no prefix and no abbreviation rule, because small print misreads by one letter.
- The codes are rows of `set_aliases`, so a typed hint reads them too. No typed answer differs on the fixture's set names.
- Only an accepted free read counts. A read that the free reader did not accept says nothing about the set.
  `cli/resolve.py` `accepted_set` holds this rule.
- A card whose set hint was emptied or changed takes no set from its free read. The free reader reads a hinted card
  against that one set, so the read may only repeat the old hint. The card's history says that the hint changed.
- A blank or unknown code, or a source that names no candidate set, settles nothing.
- A set hint that names another set than the code or the free read sends the card to review. So do a code and a
  free read that name different sets.
- A candidate set that the table does not name counts as a promo or bundle set. It can print the same code, and the
  free reader cannot see its stamp. So neither source settles beside it. It only narrows the offer to the named set
  plus those sets. The order of a queued card's offer does not use this meaning: it moves down only the sets that
  `promo_sets` names (D23).
- A card that the person answered, or that holds a product, keeps it.
- A card that resolves to one set reads neither.
- The store keeps the code as `read_set_code`, and it keeps the free read in its saved answers. So a join, a send
  and a queue refresh off the store all get the same answer.
- A queue refresh takes a settled question out of Review. It lists and prices nothing by itself.

## Why

Reprints share a name and a number across sets, so a box with no set hint sends each of them to review. The card
itself says which set it is, and the free reader has already matched it.

Measured on the owner's Riftbound store, with his picks as the answer:

- On 63 of 63 accepted cards that he answered, the free read's set is the set that he picked.
- Over the stock, the free read's set agrees with the code printed on the card on 6,121 of 6,124 cards.
