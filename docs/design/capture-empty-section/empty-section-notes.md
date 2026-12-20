# Capture: an empty last section goes when the box changes

Mockup: `empty-section.html`. Designer kind: informed. Sample figures only.

Ruling: D10 (positions and sections), section "Leaving a box drops an empty last section no card
was ever in" (on branch `worktree-agitated-lamarr-b7be0c`, not yet on main). It fires when Capture
changes box. It does not fire on leaving Capture or on Clear setup. No Put back button.

Deep links (hash): `#s=before`, `#s=removed` (default), `#s=put-back`; `t=light|dark`; `d=0` hides
the divider clause; `tone=quiet|ok`; `tags=0` hides the Today and New tags. Example:
`empty-section.html#s=removed&t=dark&d=0`. Focus element: `#section-note`.

Drawn at 1440 and 820, light and dark. At 820 the rail sits right of the viewfinder, as today.

1. **Where the receipt shows.** In the existing section note line under the Section button
   (`app/src/CaptureScreen.tsx` `CaptureScreen`, the `.capture-section` block). Gain: the one place
   section receipts already live, next to the key that puts the section back. Loss: none found.
   Pick: this line.

2. **The line is always kept, 2 lines tall (D313).** Today the note `<p>` renders only when
   `sectionNote` is set, so a note that arrives after a box change would push Review and Recent
   down. The box change is a press, but the removal is a write the operator did not ask for.
   The mockup reserves the line with `block-size: 2lh`, not `min-block-size`: with a minimum, the
   mono figures and the S chip grew the two lines by 1px and Review moved. The box name truncates
   at 16ch, so "S there puts it back" still shows with a long name (tried at 820 with a 33-letter
   name: only the divider clause clipped). The two lines clamp with an ellipsis past that; the
   status line still reads the whole sentence.
   Checked on the final file: Review and Recent sit on the same pixel rows in all four states
   (before, removed, put back, check tone), at 1440 and 820.
   Gain: nothing moves. Loss: two empty lines of room when there is no note. Pick: reserve.
   Departs from: today's `.capture-section`, where Review sits two lines higher at rest. Not
   blocking; D313 asks for it.
   The slot covers `sectionNote` only. The same block has two more lines that render only when
   needed: the `held` line (`blockerWord.unsaved`) and the `renumbered` line after an S on a middle
   section. Both still push Review down, and today's plain S receipt does too. That is a D313 miss
   that exists today, not new with this feature. Do not put the renumbered sentence inside this
   fixed slot: `overflow: hidden` would clip it.
   Builder change: `app/src/CaptureScreen.css` (the note slot) and a row in
   `app/tests/stability.spec.ts`.

3. **Copy.** `Removed empty` + [`Section N` · box name] + `.` + [S chip] + `there puts it back.`
   Sample: "Removed empty Section 4 · RB Epics. S there puts it back." The dot is drawn by CSS
   (D218), so the text a screen reader or a copy gets is "Removed empty Section 4 RB Epics."
   Section first, so "empty" reads with the section and never with the box. The two facts are the
   existing `capture-inline-label` with two `capture-list-part` spans; the box name is a typed
   value (`data-typed`). Gain: names the section, the box left and the key, in the shape of
   today's receipt ("Section" + [Section 4 · from card 41]). Loss: "S there" asks the operator to
   know that S adds at the back of the box on screen. Pick: this copy.

4. **Option: the divider clause, " Pull its divider."** The first brief asked for it; the D10
   ruling text does not name it. Gain: the plastic divider in the real box matches the record.
   Loss: three more words; the line fills both reserved lines at 820. Toggle: `d=0` hides it.
   Pick: keep it, because a divider left in the box puts the next cards behind a section that no
   longer exists. Owner grant: yes.

5. **Tone: quiet, no icon (pick) or the green check.** Toggle `tone=ok`. Quiet is today's
   `sectionNote.quiet` style. Gain: the removal is neither an error nor the operator's own act, so
   it does not claim a success they made. Loss: easier to miss than the check. Pick: quiet.

6. **Which box changes fire it.** Every `setBox` in `app/src/CaptureScreen.tsx`:
   - `chooseBox`: fires. The Box picker and `takeBoxEntry` (typed name or number) both reach it.
   - the restore effect on load (`restoredBoxRef`): does not fire. It sets no box when the
     remembered drawer is gone or is a different drawer now.
   - `clearSetup`: does not fire (the ruling).
   - `clearSetup`'s own undo, which puts the cleared box back: does not fire.
   `chooseBox` does not clear `sectionNote` today, so a stale note from the box left would show on
   the new box. The builder sets the removal note after the switch, and clears any older note
   there. Departs from: today's `chooseBox`, which leaves `sectionNote` as it was. Not blocking.

7. **Put back.** Back in RB Epics, S adds Section 4 again and today's receipt shows
   (`#s=put-back`, unchanged). The removal note is gone once S runs (`doSection` clears it).

8. **What stays (from the ruling), nothing drawn.** A named empty last section stays, with no
   note. A section that a sale or a move emptied stays. A divider typed ahead in Manage box also
   goes, with the same note. Leaving Capture and Clear setup remove nothing.

9. **Not drawn.** No prompt on open (separate open question). No Put back button. No "came back
   to Capture" state.
