---
id:
title: Nothing refuses a fixed millisecond bar in the capture-freeze cases
---
## DEBT-freeze-no-ms-bound — Nothing refuses a fixed millisecond bar in the capture-freeze cases

**What.** No check refuses a fixed millisecond bound on a long-task read in `app/tests/capture-freeze.spec.ts`, though the file's own comment above `GROWTH` says a fixed number does not carry across machines and that long tasks are "not the bar".

- **Seen.** PR 1206 added an absolute long-task bound (`LONG_TASK_BOUND_MS`, 250 ms, first 150 ms) to two cases. It read 100 to 165 ms on a Mac and 577 to 962 ms on the CI runner at the same 4x throttle, so CI went red on two heads and the bar was removed.
- **Not fixed because** one file's convention is cheap to follow by reading and costly to lint: a scanner would have to tell a millisecond bar on a long-task read from the file's allowed `NOISE_MS` growth bound.
- **The fix.** A check in `make docs-audit` or the spec's own lint that fails a `toBeLessThan(<ms>)` on a `longTasks` or `blockedMs` read in that file unless it is the `GROWTH` comparison.
- **Closes when** the check exists and goes red on that assert.

**Outcome at risk.** A rail change that is fine on the owner's Mac goes red on CI, or a bar loose enough to pass on CI lets a real stall through; either costs a review round.
