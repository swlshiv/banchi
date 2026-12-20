---
id:
title: No check fails when a warning covers a control
---
## DEBT-warning-covers-control — No check fails when a warning covers a control

**What.** No check fails when a floating warning covers a control, except on the Section row.

- **Seen.** The dropped-pick warning on `#/capture` covered the Capture button. PR #1214 stopped it covering the button. The rule is D313, which says nothing on screen moves or covers a control unless the person did it: "Nothing covers a control unless the person opened it."
- **Only the Section row.** One check hit-tests the Capture button against the warning, in `app/tests/capture-section.spec.ts`. It runs in "a stale pick falls back to the last section, with one plain sentence" and in "a restore after a re-space requires the stored token to still match (finding 1)", for the sentences those two tests use.
- **Not built.** No check covers a warning on any other control or screen. The likely home is the press registry designed in section 5 of `docs/specs/stability.md`, which is not built either. That registry sums layout shift, so a hit-test of each control would be added to it. The note next-press-still-unchecked records the same gap.
- **Closes when** a check fails on the #1214 defect, a warning drawn over the Capture button, and passes on main.

**Outcome at risk.** The operator cannot press the Capture button while a warning covers it, and no check would fail.
