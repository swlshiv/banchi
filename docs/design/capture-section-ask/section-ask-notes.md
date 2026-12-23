# Capture: ask for a new section after a pause

Mockup: `section-ask.html`. Designer kind: informed. Sample figures only.

Ruling: after more than 10 cards in one section and a 10-second pause with no capture, Capture
asks "start a new section?". It only asks. It never presses S itself. Two answers: one starts a new
section (what S does), and Not Now hides the ask until 10 more cards.

Deep links (hash): `#s=hidden`, `#s=asking` (default), `#s=not-now`, `#s=started`; `t=light|dark`;
`opt=buttons` (pick) or `opt=lit`; `ptr=fine|coarse` (touch sizes); `tags=0` hides the Today and
New tags. Example: `section-ask.html#s=asking&t=dark&tags=0`. Focus element: `#section-ask`.

Drawn at 1440 and 820, light and dark. At 820 the rail sits right of the viewfinder, as today.
Checked on the final file: the Section button and Review sit on the same pixel rows in all four
states, at 1440 and 820, both themes, touch sizes and the `opt=lit` option (image diff of each
state against `s=hidden`; the only changed rows are inside the note line).

1. **Where the ask shows: the note line under the Section button.** That is
   `.capture-section-note` in `app/src/CaptureScreen.tsx` `CaptureScreen`, the line that holds
   `sectionNote` (the S receipt and the empty-section removal note). It is already always drawn
   and already a polite live region. It sits under the button that does the same act.
   Not `.capture-section-slot`: that is the Section *row* in the setup fields. Its second line
   (`sectionWarn`, where "Your pick expired." shows) is one short line that carries "next card N",
   must fit whole (`STALE_PICK_NOTE`), and has no room for two presses.
   Not `.capture-halt`: the halt is a blocking alert that says capture stopped, covers the page
   head and has role alert. This ruling only asks and never stops.
   Gain: no new place, the answer sits beside the key that does it. Loss: none found. Pick: the note line.

2. **The line holds two layers in one grid cell, so nothing moves (D313).** Today's note and
   the ask share one cell; the one not in use is `visibility: hidden`, so it keeps its box and
   leaves the tab order and what a screen reader reads. The cell is always the taller layer, by
   construction, at every pointer size, never by a tuned pixel. The ask's sentence is one line
   with an ellipsis, so a count that grows a digit never adds a line.
   Gain: the ask comes and goes and the Section button and Review hold still. Loss: the line is
   taller at rest than today: one text line plus a small button (about 16px more with a mouse,
   about 28px more on touch, where small buttons are 40px).
   Departs from: today's `.capture-section-note` (`block-size: 2lh`), where Review sits higher at
   rest. Not blocking. Owner grant: yes.
   Builder change: `app/src/CaptureScreen.css` (the cell and its two layers) and a row in
   `app/tests/stability.spec.ts` beside S21 that shows the ask layer. Keep the class
   `.capture-section-note` on the note layer, which stays 2lh, and give the cell a new class.
   S21 writes a note into `.capture-section-note`; on the cell it would wipe the ask layer, the
   cell would drop to 2lh and Review would move.

3. **Copy.** Sentence: "Start a new section? Section 3 has 14 cards." The question first, so a
   clip at a narrow rail only ever cuts the count. Buttons: "New Section" with the S key cap,
   and "Not Now". The ruling wrote "Not now"; the label is "Not Now" because buttons take Title
   Case (`docs/DESIGN.md` R5). No timer, no decision, no mechanism word, no typed dot.
   Gain: says why (the count) and what each press does. Loss: "New Section" and the Section
   button above name one act two ways. Pick: this copy. Item 4 removes the second name if wanted.

4. **Option: who carries the yes.** Toggle `opt=`.
   - `buttons` (pick): the ask has its own two buttons, New Section (tint, S cap) and Not Now.
     Gain: both answers in one place, read as one question. Loss: a second button for the act the
     Section button already does.
   - `lit`: the Section button above turns to the tint while asking and is the yes; the ask is
     the sentence and Not Now side by side. Gain: one act, one button, and a shorter line at rest
     (2 lines, about today's height). Loss: the person must see that the button above answers the
     question.
   Pick: `buttons`, because the ruling names two presses in the ask.

5. **The old note gives way.** Nothing on a capture clears `sectionNote`, so the line may still
   hold an old S receipt (`#s=hidden` shows "Section 3, from card 41") or a removal note. The ask
   replaces it. New Section (or S) shows today's receipt (`#s=started`). Not Now leaves the line
   empty (`#s=not-now`) and does not bring the old note back.

6. **When it asks.** The count is the cards in the section the next card goes to (the picked
   section, or the last). It asks when that count is more than 10, at least one card was captured
   in this sitting since the box was chosen, and 10 seconds passed since the last capture. It does
   not ask while the Section button is off (no box, a photo still saving, S busy) or while a halt
   is up. Not Now hides it until the count is 10 more than when Not Now was pressed; a new section
   or a box change resets that. Owner grant: yes (the ruling does not say whether a section that
   already held 200 cards from an earlier sitting counts).

7. **A capture while it asks.** Pick: the ask goes on the next capture, which does not count as
   Not Now, and comes back at the next 10-second pause while the count is still over the line.
   Gain: the count shown is never stale, and the ask stays tied to a pause. Loss: someone who
   ignores it sees it again at each pause. Other way: the ask stays up and its count ticks.
   Owner grant: yes.

8. **Keys and focus.** S answers yes, as it does today. Not Now has no key: a new key would need
   a place in `SHORTCUTS` and must not take a field letter. The ask never takes focus. The
   sentence has its own polite live region, text only, so the two buttons are not read out with
   it. The sentence text is put into that region when the ask shows (a change of `visibility`
   alone is not a sure way to get it read); the line keeps 1lh while empty. Not checked with a
   screen reader. Not drawn: Esc as Not Now.

9. **What stays as it is, nothing drawn.** The Section button, its label and S cap; the Section
   row and its second line ("next card N", "Your pick expired."); the dispenser line; the halt;
   Review; the `held` and `renumbered` lines (they still push Review down, a miss that exists
   today and is not new here).
