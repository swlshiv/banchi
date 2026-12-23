# D93 — Copies are picked one press each

**Each copy is sold by its own `Mark sold` press, off the copies panel, in any box.** There is no take picker and no `not taken` count. The machine ranks and the person reaches: no copy is preselected (D97, D212). A long line list folds some copies (D97). The walk folds the copies away from the stop behind `N more elsewhere` (`app/src/OrdersWalkPane.tsx` `sparesOf`).

- **An identity is not a view.** `server/capture_server.py` `_copy_row` sends `cid` and `capture_id`, so a press can aim at one copy. `SearchCopy` still refuses `confidence`, to stop a second inventory view growing inside a search.
- **A copy with no capture id takes no pull.** The screen does not aim at it, and the server refuses it (`copy_not_identifiable`).
- **A full line refuses another pull** (`store/orders.py` `OverFulfilled`).
- **A copy pulls once.** The ledger refuses a copy already recorded (`store/orders.py` `CopyAlreadyPulled`). No order claims a copy before that (D212, every copy is fungible).
- **A pooled copy (D24) is never walked**, since it has no slot (`pipeline/orders.py` `_located`).

Reopen for a second pair of hands. Reopen also for a line the resolver answered short while a copy sat takeable. Reopen also for a tap that costs a card.
