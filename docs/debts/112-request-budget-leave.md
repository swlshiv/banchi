## DEBT112 — the Capture screen's sweep read is counted as still asking after the screen is left

**What.** The test `a screen that is left stops asking, and what it had open is aborted` in `tests/request-budget.spec.ts` goes red on `design-check (11)` when a `GET /pipeline/match/sweep` read, sent by the Capture screen, is still open or is sent after the screen is left.

- **Test and job.** `design-check (11)`, `request-budget.spec.ts`, chromium. The message: `leave:#/capture: 1 paths keep asking after leaving (GET /pipeline/match/sweep), limit 0`.
- **Measured.** Red on the first attempt in 5 of the 100 most recent completed main check runs (run numbers 2561, 2636, 2781, 2852 and 3110, the window being run numbers 2489 to 3148). Run 3110 (id 40942631828) passed on its second attempt. No Playwright retry is set, so each red was a real assertion failure.
- **Cause.** A test attribution bug, not an app leak. Read from a local repro (about 1 run in 60). Capture's bare sweep read is aborted at the leave (`net::ERR_ABORTED`) and nothing is kept. The read charged to Capture was Review's own keyed sweep read (`?keys=`), asked after Review's queue answered. The leave rule named reads by path alone, and Review's cold-mount baseline sometimes went quiet before that read, so it read as Capture asking again.
- **Fixed.** The leave rule names a read by method, path and query names (`app/tests/leaveJudge.ts`), and its failure message splits kept from asked after the leave. The app code is unchanged.
- **Owner.** shivinate7. **Fix by.** 2026-12-01 (D308, a deadline date is allowed).
- **Outcome at risk.** A screen that keeps a read after it is left spends requests the budget does not allow. The check guards that budget, and a timing race can hide a real leak behind a red that clears on rerun.
- **Retire.** `app/tests/request-budget.spec.ts` — the leave case passes with reads named by method, path and query.
- **Closes when.** The cause is written here, from the trace or a local run. Then either the leak is fixed, or the check is split so a read sent before the leave is not counted.
