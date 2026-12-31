# D147 — Copies of one SKU are one pool

**Copies of one SKU are a fungible pool (D212). No slot and no copy is ever marked, picked or inferred as the listed one.** The store records how many copies of a SKU are out, never which. The owner's pool ruling covers this rule and each rule below that follows from it.

Kind: build
Plan: docs/decisions/D147-committed-copies-oldest.md#the-rule (web)

## The rule

- **Unsent is copies on hand less copies out, counted once per SKU across every run and box.** `pipeline/sendguard.py` `unsent` is the home. Copies out is D59's figure, `cli/resolve.py` `_copies_out`. `pipeline/sendguard.py` `on_hand_keys` says which copies are on hand: every unsold card carrying the SKU, plus an act's matched copies that carry no SKU yet. A copy counts under the SKU its store card carries.
- **Never list more copies of a SKU than are on hand.** A press adds at most its own copies, and never more than the unsent count (`pipeline/join.py` `SkuMatch`'s `sendable`). A re-send adds only unsent copies. An unreadable count refuses.
- **The screen's figure is the press's figure.** Each worklist figure counts the copies carrying the SKU plus the matched copies of the runs that press would send.
- **The leave rule.** An act that takes k copies of a SKU needs no release only while k fits in its unsent count, summed over the whole act. Undo, the mid-box remove, a box delete, a correction and the undo offers ask it (`server/capture_server.py` `_would_go_short`). A correction is refused only where the copies that stay for sale under the old SKU, less those open orders hold, are fewer than may be live: the last reading and the copies sent and not read since, less what orders placed after the latest reading took (D252). It releases one copy of the old SKU only where none is unsent, never a live one. A review answer that names another SKU is a correction under this rule, and a group answer sums the copies that leave one SKU. A box release never lowers `live`: a listing whose live count the other boxes cannot back gives up nothing, and every other one comes down to what they back (D34).
- **A send leaves a stamped copy alone.** A card already carrying the SKU is never rebound, so who named it stays on the record. One that also carries a run gets no write at all, so the press does not choose which copy to stamp again.

## Why

Which copy went to TCGplayer cannot be known: an import file holds a SKU and a quantity. Reading the oldest captures as the sent ones offered a run nothing while an unsent copy sat on its shelf, and refused to remove a copy nobody had sent.

## What it costs

Two runs of one SKU can each say a copy could go from them, so per-run figures are never summed. A copy that carries no SKU and that the act did not match is not counted, so a press and the guards then err low.

Reopen if the owner wants one copy named as the listed one.
