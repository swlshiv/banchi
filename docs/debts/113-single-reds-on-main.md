## DEBT113 — two design-check tests went red once on main, with no cause read

**What.** Two design-check tests went red once each on main, and their causes are unread.

- **`boxmap.spec.ts`**, test `grip drag: at 820 wide, a drag held at the bottom edge autoscrolls to a box below the fold`. Job `design-check (8)`, run 2544. The message: `expect(locator).toBeVisible()` timed out at 15 s, with the element not found.
- **`section-ruler.spec.ts`**, test `the tick number under or next to the pin is hidden, and the chip sits mid-track`. Job `design-check (11)`, run 2813. The message names the chip's position on the track.
- **Measured.** 2 of the 100 most recent completed main check runs (window run numbers 2489 to 3148). Each was red on the first attempt and stayed red on main until a later push.
- **Cause.** Cause unread for both. Not read: the traces. Not done: a local run of either.
- **Owner.** shivinate7. **Fix by.** 2026-12-01 (D308, a deadline date is allowed).
- **Outcome at risk.** Each may be a real defect that the next push hid. A drag that autoscrolls wrongly and a chip off the track's middle each cost the operator a wrong read.
- **Closes when.** Each cause is written here, from its trace, and each test passes on main for the window. A real defect moves to its own record.
