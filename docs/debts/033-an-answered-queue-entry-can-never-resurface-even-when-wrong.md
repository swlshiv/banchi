## 33 — An answered queue entry can never resurface, even when it is wrong

**What.** `store/queues.py:Queue.upsert` refuses to re-queue a position that carries `cleared_by_human` (D167: an answer outlives the question that produced it) and has no exception for an answer later shown wrong. A card answered once is later contradicted by a live catalogue lookup or by its own SKU's other copies. It cannot reach a person through the standing queue again. The gap stands for a genuinely wrong answer: it cannot reach a person through the review queue. A SKU number contradiction has the same shape and no queue to land in.

**Outcome at risk.** A wrong answer stays wrong on a sold card, on a card with no SKU, or on a card whose old SKU is live, and the card cannot be archived through review. The app gets no third state.

**Remedy 1: Inventory's Wrong card control.** `app/src/CardHero.tsx` `ListingCorrection` and `server/capture_server.py` `do_correct_answer` (D252) correct an identified card on hand, and close the card's open question. Limits: the card needs a SKU (`ListingCorrection`'s SKU check), it works on `#/inventory` only, and it is refused while the old SKU is live, unless an unsent copy of that SKU is left to take (`_sent_copy_listing`, D147). A sold card still cannot be corrected.

**Remedy 2, for the rest: a back-end repair by an operator session** (Claude Code against the store), not a screen. A repair needs:

- **Finding the cards.** `cleared_by_human` queue entries (`store/queues.py`) that a later fact contradicts: a live catalog lookup that disagrees with the answer, or a SKU whose copies disagree on the number. The archive sweep's refusals list them.
- **What to change.** Reopen the entry or correct the card through the store's own write path (`Store().write()`), never by editing the SQLite file.
- **The owner's word, per repair.** It writes the owner's store, so each repair is named and approved first, with a backup taken before it.
