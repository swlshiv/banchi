## DEBT60 — the demo's Start Walk still ticks every open buyer

**What.** On Orders, Start Walk ticks only buyers with something on hand to pull, and the list holds back a buyer whose open orders are all shipped or completed. The demo build does neither (`app/src/Orders.tsx` `IS_DEMO`): Start Walk there sends the recorded walk-all set. The reason was that the recording held no walk plan for the pickable set. The committed mirror now holds that plan. What still needs the stopgap is the case `Orders draws a walk` in `app/tests/demo-coverage.spec.ts`, which reads the walk-all plan.

**Outcome at risk.** The public demo does not show the rest view and the walk that the app has.

**Closes when.** That case reads the pickable set's plan. Then delete `IS_DEMO` and each use of it in `app/src/Orders.tsx`, and this entry.
