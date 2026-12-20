# The committed pool holds copies that were never sent

A join binds a SKU before any listing file exists (`cli/cmd_join.py` `apply_join`).
So `cli/resolve.py` `_committed_keys`, which marks the oldest copies as already sent, can mark an older copy that was never sent.
A newer copy that was sent then reads as unsent in its own run. A re-send of that run can offer the older batch's quantity.
The total listed never passes the copies on hand, by a code read. No run has measured it.

The owner accepted this and ruled that the fix merges first, and that sending then counts copies per SKU as one pool with no copy marked.
