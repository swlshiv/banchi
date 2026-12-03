## DEBT-stacked-move-wait-no-red-proof — no test goes red when the stacked-move wait is removed

**What.** Nothing in the tree goes red if `searchStacked` in `app/tests/inventory.spec.ts` stops waiting for the walk's landing.

**Harm.** A later edit can drop that wait and the suite stays green. A stacked move read that lands before the walk then passes unseen.

**Where.** `app/tests/inventory.spec.ts`. PR 1166 made `searchStacked` wait for the walk's landing. Its reviewer found the gap.

**Measured.** In that review, a 1500 ms delay on the box-7 read passed on both the old helper and the new one. The only red was a diagnostic banner read in commit `5e173078b`, which has since been removed.

**Fix, when taken.** Add a case that delays the box-7 read. It goes red with the wait removed and green with the wait in place. Show it red on the helper without the wait, then keep it green.
