# D29 — Identical queue entries answer as a group

**Two kinds of group may be answered with one press.** The server enforces both (`server/capture_server.py` `do_review_group_answer`).

- **An ordinary group.** The entries share one reason code and one condition grade. Each offers exactly ONE candidate, its own.
- **A clarified group.** The owner states facts, each "not this value" of a rarity, a set or a condition. Each card offers two or more rows, and the facts leave it exactly one. The group shares one condition grade. Its reason codes may differ: the facts are what the cards share.

**A guessed row never makes a group.** A card with no listing (`no_catalog_row`) is offered rows that only guess what it is (D35), so neither kind takes it, whatever its row count. A guessed row on a disputed name or a rarity mismatch is marked as found by name, so no fact answers that card (D253).

Kind: build
Plan: docs/specs/order-flow.md#103--d29s-group-answers (python)
Plan: docs/specs/order-flow.md#103--d29s-group-answers (web)

**A shared SKU is not required. It cannot be what "same single candidate" means.** Sixteen cards are sixteen catalog rows. Answering card A with card B's SKU would be corruption that looks like a reading. The write validates everything, then writes everything, in one store session. A refused group (`group_entry_refused` or `group_not_uniform`) exits with zero edits. Every position gets its own `answered` line, tagged `group: N`, and tagged with the facts where there are any. The group confirm is the review screen's first solid accent fill. A group is legal because the eligibility conditions reduce the state to one action. Undo reverses per position through the single route. A partial reversal is reported as partial. The system does not pretend to atomicity it does not have.

**What holds a wrong fact.** A wrong fact lists the wrong printing, and a promo row can cost thousands of dollars.

- The server checks for itself that each card still waits, that the row is its own, and that the facts sent leave that one row. A card the facts rule nothing out of is refused.
- A parked card and a card with two readings that disagree are never answered by a fact. The reason can say it (the name against the number, the free reader against the filed card, one reader against the other). So can the rows, each marked with the reading that found it, where the card keeps an earlier reason. A card whose listing is in question is never a group member.
- A fact that would leave a waiting card with no row is not offered.
- A check comes before the write. It shows what each card becomes, the dearest row each gives up, and every photograph, the riskiest first. A given-up row with no market price is unknown, so it counts as the dearest. A copy can be left out. No press skips it.
- A fact writes nothing and lasts for one sitting. A reload, or a card that comes later, starts with none.

**This reopens D4's one-card-at-a-time rule, narrowly, on evidence D4 did not have.** Gate B's queue held 16 of 53 cards, **every one with the same reason code**. Detection agreed with itself across every duplicate pair: both Thievuls, both Eiscues, both Pyroars. One systematic fact about the rig's lighting caused sixteen identical taps. The discarded pre-rotation run queued 45 with one shared cause.

**Grouping and filtering are always on. A group write happens only for one of the two kinds above.** Anything looser is a bulk write over cards a human has not compared. D4 exists to prevent that.

D4's digital-only, one-tap choice beside the photo is unchanged for every card outside a group. A group write still shows the photographs it is about to answer for.
