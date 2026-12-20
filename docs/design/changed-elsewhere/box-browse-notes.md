# Changed in another window: box walk and Manage box

Mockup: `box-browse.html` in this folder. Designer kind: informed. It opens from disk with no server.
Items 1 to 7 of `inventory-search-notes.md` hold here too: the toast, the words, the form of the press, when the toast
appears, after the ×, the stack's limit of five, and what a screen reader hears. They are not repeated.

Deep links take `#s=<state>&p=<left|over>&form=<line|action>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>`.
Each state is drawn at 1440 × 900 and 820 × 1180 (heights assumed), in light and dark, with the Manage box sheet open
over the page. Examples:

- `box-browse.html#s=held&p=left&form=line` (the pick, all four frames)
- `box-browse.html#s=held&p=over&form=line&t=light&w=820`
- `box-browse.html#s=shown&p=left&form=line&t=dark&w=1440`

The sheet is `min(460px, 100vw)` wide (`app/src/BoxOps.tsx` `BoxOps`, kit `Overlay` kind sheet, class
`bn-sheet inv-sheet`), over the kit's scrim.

Sample. No search; the field says "Search 6 boxes". The other window captured #244 to #246 into WB1 R2's Body section.
Row #240 (Hollow Heron) is selected; the card pane shows it.

1. **With the sheet closed.** The stack's own place, over the card pane, as on Inventory search. No new rule.

2. **With the sheet open.** Option "Left of the sheet" (id `toast-left`): the stack steps left of the sheet, as it
   already does beside the Codes sheet (`app/src/Codes.css`, the `body[data-codes-sheet] .bn-toasts` rule). Option
   "Over the sheet's foot" (id `toast-over`): the stack stays in its own place, over the sheet's lower groups (the
   stack's z-index is 80, the sheet's 61).
   Gain of "Left of the sheet": it never covers the census that it makes stale. It follows a placement the app
   already uses.
   Loss: a new rule for this sheet. At 820 the room left of the sheet is 360px, so the toast is 328px wide.
   Gain of "Over the sheet's foot": no new rule.
   Loss: it covers part of the sheet while it stands, most of its width at 820.
   Pick: "Left of the sheet". The rule is product CSS, outside my scope.
   Owner grant: yes.

3. **One read serves the screen.** The press reads the box once and redraws the walk, the box list and the sheet's
   census. Body goes from 56 to 59, the three new rows join the end of Body, and #240 stays selected. Collapsed
   sections stay collapsed. In the mockup, dotted outlines mark what the other window changed; they are not product.
