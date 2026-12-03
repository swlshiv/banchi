# C7 — Automation, gated on singles Gate B

`ORDER.CREATED` webhook → dequeue N codes → Trading API `AddMemberMessageAAQToPartner` (75 calls per
60s, 90-day order window; no REST equivalent exists) → mark shipped → decrement listing quantity.

Until Gate B passes: manual listing and semi-manual code delivery. Cash flow can start there.
