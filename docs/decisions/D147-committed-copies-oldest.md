# D147 — Copies of one SKU are one pool

**Copies of one SKU are a fungible pool (D212). No slot and no copy is ever marked, picked or inferred as the listed one.** The store records how many copies of a SKU are out, never which. The owner's pool ruling covers this rule and each rule below that follows from it.

Kind: build
Plan: docs/decisions/D147-committed-copies-oldest.md#the-rule (web)

## The rule

- **Unsent is copies on hand less copies out, less copies bought, counted once per SKU across every run and box.** `pipeline/sendguard.py` `unsent` is the home. Copies out is D59's figure, `cli/resolve.py` `_copies_out`. Copies bought are those an open order still owes and those on a shipped order with no pull (D273 R-S2), for orders placed by the time of the live reading used (`store/orders.py` `Ledger`'s `bought`). A later order is still inside TCGplayer's figure. An order with no readable time counts. An open order holds each copy it still owes. A shipped order holds no more copies than were on hand and captured by its own time and that no earlier shipped order holds. What open orders hold takes nothing from that bound. A copy with no capture time counts as captured before. `pipeline/sendguard.py` `on_hand_keys` says which copies are on hand: every unsold card carrying the SKU, plus an act's matched copies that carry no SKU yet. A copy counts under the SKU its store card carries. Standing a line down ends its hold. It puts back no copy that TCGplayer still counts, so the screen says that the copies are no longer held for the order, never that they can be sent.
- **A claim is counted forward from its first send.** The first send records what TCGplayer showed live (`store/master.py` `Listing`'s `first_reading`). Those copies stand beside what the sends add, whether or not a send has landed. Each order placed since takes its copies off, whatever becomes of the order here: pulled, filled by hand or closed. A canceled order takes none. An order with no readable time takes none, a pull of its card included, and it holds what it asks for: the offer may be one copy too low, never one too high. Each card sold by hand takes one off, unless an order with no card recorded stands for it (`store/orders.py` `stands_for`), or no copy can have been live. A copy that leaves the claim by an Unhold, a take-off or a release leaves each live figure a later send recorded too (`store/master.py` `Listing`'s `_move_live_seen`). The figure is never under 0 at any step, and a reading is a floor at its own time (`cli/resolve.py` `_claim_out`).
- **A claim that recorded no first reading is aged by its sales.** A bought copy comes off copies out only where the live reading shows copies live and its order was placed since the oldest send still counted there (`store/master.py` `Listing`'s `claim_since`). A claim with no send time takes the time the SKU was first seen live. An older order, or neither time, leaves them counted out. Closing its line puts none of them back, less each card sold by hand between the order and the close. It never comes off the copies that a send added after its order was placed (`store/master.py` `Listing`'s `later_sends`, `store/orders.py` `Bought`'s `taken_from`).
- **Never list more copies of a SKU than are on hand.** A press adds at most its own copies, and never more than the unsent count (`pipeline/join.py` `SkuMatch`'s `sendable`). A re-send adds only unsent copies. An unreadable count refuses.
- **The screen's figure is the press's figure.** Each worklist figure counts the copies carrying the SKU plus the matched copies of the runs that press would send.
- **The leave rule.** An act that takes k copies of a SKU needs no release only while k fits in its unsent count, summed over the whole act. This count takes off no copies bought (`cli/resolve.py` `unsent_counts`): it asks whether the copies out are still backed, and offers nothing for sale. Undo, the mid-box remove, a box delete, a correction and the undo offers ask it (`server/capture_server.py` `_would_go_short`). A correction is refused only when no other copy can back the listing: the old SKU has no unsent copy and TCGplayer shows it live (D252). It releases one copy of the old SKU only where none is unsent. A review answer that names another SKU is a correction under this rule, and a group answer sums the copies that leave one SKU. A box release gives up only the shortfall (D34).
- **A send leaves a stamped copy alone.** A card already carrying the SKU is never rebound, so who named it stays on the record. One that also carries a run gets no write at all, so the press does not choose which copy to stamp again.

## Why

Which copy went to TCGplayer cannot be known: an import file holds a SKU and a quantity. Reading the oldest captures as the sent ones offered a run nothing while an unsent copy sat on its shelf, and refused to remove a copy nobody had sent.

## What it costs

Two runs of one SKU can each say a copy could go from them, so per-run figures are never summed. A copy that carries no SKU and that the act did not match is not counted, so a press and the guards then err low.

Reopen if the owner wants one copy named as the listed one.
