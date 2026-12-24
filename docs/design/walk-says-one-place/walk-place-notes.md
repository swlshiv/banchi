# Orders walk: every card has one place

Mockup: `walk-place.html` in this folder. Designer kind: informed. It opens from disk with no server and no network.
Deep links take `#s=<state>&w=<1440|820>&t=<light|dark|abyssal-bloom|carnival-midway>&o=<both|today|new>`.
States: `sold` (sold in this walk), `elsewhere` (sold on another screen), `spare` (the same, with the pane on a line a spare
still covers), `agree` (list and pane give one number).

The list, the card pane, the copy rows, the strip and the arrows are the repo's own components, rendered with sample data
and the repo's stylesheets. The page header and the walk head are typed by hand from `app/src/Orders.tsx`. The buyer rail,
the sidebar and the photograph are left out or stand in. Frames are the page column: 1204px at 1440, 756px at 820.
Under each New frame a line measures its boxes against the same walk before the sale.

One version per state. No question goes to the owner. The Show control hides Today or New.

1. **Each copy's place is worked out once.** `app/src/OrdersWalkPane.tsx` `useOrderWalk` settles it, and every reader takes
   that one: `WalkList`'s slot, `stopTitle`, `groupOf` (the pane rows and their button names), the strip, and the header
   line under 1000px. The header line is `app/src/Orders.tsx` `nextRow`, a reader the finding did not name. Today it
   prints the plan's old number. Gain: one number everywhere. Loss: none on screen. Pick: this.
2. **The list prints a number only for a copy still in the box.** A line with no such copy here prints "—", which
   `WalkList` already draws for a line with no number. So does a picked line, whatever its stop still holds. "(either)" is
   judged against the copies still wanted here. Gain: no number in the list points at another card. Loss: a picked line no
   longer says where it was picked from. Pick: this. A finished card in the strip shows the check with no number: a
   drawing with a check and a number is superseded.
3. **The slot keeps the size it was first drawn at.** The first text stays in the same grid cell, not visible, as
   `.orders-walkall-caption` does in `app/src/Orders.css`: CSS draws it from an attribute, so the slot's own text
   stays the live numbers alone. Where a line holds two or more copies here and the card has a
   spare elsewhere, that first text includes "(either)", because a spare's sale can add it. From 560px the slot sits under
   the name, so only the row's height is at stake, when a long list of numbers wraps. The sample's numbers do not wrap, so
   this case holds by the grid's construction and is not drawn. Gain: no row changes height on a sale or its undo. Loss:
   blank room after a shorter list. Pick: this.
4. **The section title counts from an unsold row.** The count is spoken and not drawn (`app/src/SectionTitle.tsx`), so
   nothing moves. With no unsold row in the section, the title says no count. The pill at the right is the number of lines,
   and it does not change. Gain: the spoken count is true. Loss: a section with everything sold says no count. Pick: this.
5. **A sold copy's row has no card number: "Card —".** This holds for a sale in this walk and for one on another screen.
   The ruler keeps its height, drops its marker as it does for a departed copy, and ends at the section's present total.
   The "—" is the list's own.
   Departs from: `app/src/CardLocations.tsx` `RowIdentity`, which strikes through a departed card's number (the label shape
   of D259, boxes show names only). The walk holds no departed label for a sold copy. `staleAfter` leaves sold copies out
   of every refresh, so any figure it kept would go stale, and at first it equals the next card's number. Keeping the span
   with a dash also keeps the line's height. Gain: never two rows that read the same card number. Loss: Inventory shows a
   struck number where the walk shows a dash. Pick: the dash.
6. **A copy sold on another screen keeps its row, with the "Gone" pill.** No Mark Sold and no Undo.
   `app/src/OrdersWalkPane.tsx` `RowAction` draws it: the answer does not say whether the copy was sold, retired or
   removed. The action cell already holds its size.
   The pane stays where he stood. The digit keys, the next pick and the header line pass over the marked copy. Gain: the
   row does not vanish under his hand. Loss: a row that can take no press stays in the pane. Pick: this.
7. **A marked copy does not by itself make a line picked.** A line reads "Picked" only when the fresh answer wants
   nothing more from it (Tide Oracle). A line still owed and covered by a spare reads "—" with "Pick 1 of 1", and its pane
   offers "1 more elsewhere" and reads "Pick 1", "0 here" (Stone Herald). So the walk needs two facts apart: which copies
   are drawn sold, and which count against a take. With one set for both, the pick chip and the list row
   would both call Stone Herald picked. Gain: a card still owed is not struck through. Loss: in the list alone, "—" does not say why; the
   pane does. A "Sold" pill in the list was rejected, because it can wrap the pick cell and grow the row. Pick: this.

Not drawn: Start Walk selecting the first row (no new look), and the case where the held copies no longer cover what is
owed (the walk plans again, as a new walk does). The sample places have no neighbor line. In the build, a sold row and a
Gone row keep their neighbor line (`docs/specs/order-walk-plan.md` section 8).
