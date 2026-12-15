---
id: DEBT131
title: Nothing refuses a fixed millisecond bar in the capture-freeze cases
---
## DEBT131 — Nothing refuses a fixed millisecond bar in the capture-freeze cases

**What.** No check refuses a fixed millisecond bound on a long-task read in `app/tests/capture-freeze.spec.ts`, though the comment above `GROWTH` there says long tasks "are reported in the message and are not the bar".

- **Seen.** PR 1206 added an absolute long-task bound (`LONG_TASK_BOUND_MS`, 250 ms, first 150 ms) to two 800-card cases. At the same 4x throttle the longest task read 100 to 165 ms on the owner's Mac and 577 to 962 ms on the CI runner (runs 49437014691 and 49438456604, `gh run view <run> --log-failed`), so CI went red on two heads. Commit `15eb4f09c` removed the bar; the cases now assert only clock-free facts (first batch, step sizes, drawn prefix).
- **Not fixed because** one file's convention is cheap to follow by reading and costly to lint: a scanner would have to tell a millisecond bar on a long-task read from the file's allowed `NOISE_MS` growth bound.
- **The fix.** A check in `make docs-audit` or the spec's own lint that fails a `toBeLessThan(<ms>)` on a `longTasks` or `blockedMs` read in that file unless it is the `GROWTH` comparison.
- **Closes when** the check exists and goes red on that assert.

**Outcome at risk.** A rail change that is fine on the owner's Mac goes red on CI, or a bar loose enough to pass on CI lets a real stall through; either costs a review round.
