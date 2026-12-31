## DEBT60 — the demo holds nobody back and Start Walk ticks every open buyer

**What.** On Orders, the app holds back at rest a buyer whose open orders are all shipped or completed, and Start Walk ticks only buyers with something on hand to pull. The demo build does neither (`app/src/Orders.tsx` `IS_DEMO`). Every open order in the committed mirror reads `Completed - Paid`, so the hold would leave the demo's list at rest with no open buyer. The demo refuses a ticked set its recording holds no plan for. The case `Orders draws a walk` (`app/tests/demo-coverage.spec.ts`) reads the walk-all plan. The pickable set that `scripts/demo-record.py` `default_view_walkable_orders` records does not apply the hold.

**Outcome at risk.** The public demo does not show the rest view and the walk that the app has.

**Closes when.** The mirror holds open orders that TCGplayer does not call shipped or completed, the recorder's pickable set applies the hold, and that case reads the pickable set's plan. A new mirror takes `make demo-mirror` on the owner's Mac, because it needs the real store (`docs/specs/demo.md` §13). Then delete `IS_DEMO` and each use of it in `app/src/Orders.tsx`, and this entry.
