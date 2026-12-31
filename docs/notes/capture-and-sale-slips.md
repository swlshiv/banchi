- capture-and-sale-slips: plan for catching or undoing forgotten steps and mis-presses in capture and mark sold. The picks below are not built. Read from code at `0463ec7de`. Nothing was run.

## Ideas, by harm over effort

Each test fails on the code above.

14. **One Recent tile press deletes many cards.** The count on the tile is the designed guard (D10, `docs/DESIGN.md`). Fix without a dialog: the receipt from `undoNote` says which cards to shoot again. Departs from: "Undone" only. Test: undo three, expect the three named.
15. **The box and claims carry into the next sitting.** Fix, Capture: reuse `restoreNote` and open the box field once at a new sitting. Departs from D142 (the setup outlives the browser), which restores silently. Test: an old sitting's setup, expect the note.

## Smaller, not ranked

- Typing fields swallow `C`, `U` and `S`, and a `C` typed in the set hint changes the saved hint.
- Orders walk keys sell at once, and only the newest sale keeps Undo in its row.
- On Inventory, Undo replaces Mark Sold in place, so a double tap reverses the sale (D57 names this).
- Two devices into one box interleave positions with no warning. Not run.