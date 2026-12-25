# Pull walk, directed 1: the boxes are the screen

Page: `pull-walk-directed-1.html`. States: `#s=first|open|mid|sold|missing|done|notin`, each with `&t=light` or `&t=dark`.

**Idea.** Each box is one strip with an edge for every card, and each copy you can take stands up out of it at its true depth. A section unfolds under its own strip as the row in your hand. You watch the shelf empty.

**What it gives up.** The buyer list at the left. A section of five or more cards reads as two rows, not one.

## Choices

1. **Least sure: two rows.** Up to four cards stand in one row, five or more in two. Gain: each neighbor is whole, with the back one higher at the left and the front one lower at the right. Loss: a longer eye path. Pick: keep.
2. **Least sure: hollow marks.** Solid means take this copy. Hollow means the section holds more copies than you take, so any of them will do. Gain: two marks never mean take one, and no copy is picked for you. Loss: one more mark to learn. Pick: keep.
3. **Least sure: the strips change height.** Tall strips fill the first view; an open section makes them slim. Gain: large cards. Loss: the shelf moves on open and close. Pick: keep.
4. **One figure per card.** "Take 4" is the total. "3 Here" stands under it when some are planned elsewhere. The section head adds Here, Later and Sold.
5. **Not There.** The card goes to another planned section that has a spare copy, or a new section joins the walk. Enter then moves on. It never sells from a section you have not opened. With no copy left, one named buyer goes without.
6. **The card in the middle** is the printing's main photo. Neighbors and copy tiles are each copy's own.
7. **The envelope line** is the buyer pick: first name and count. Green is in; the thin amber end is owed and not in boxes. Full means the whole order is in.
8. **Keys.** Enter or Space: open, Mark Sold, next. Arrows: card and copy. N: Not There. U: Undo. B: buyer. Z: zoom. Esc: close.
9. **Done.** Each envelope shows every card it got, large enough to check. Press a picture to zoom, a name for what is owed.
10. **Not in Boxes** takes the shelf's place: card, buyer and last place. Esc returns.

## Departs from his rulings

- Departs from: Orders is Inventory's screen (D220). No buyer list and no card pane. `Owner grant: yes`
- Departs from: sold is hidden (D132). Sold stays, faded, until you leave the section. `Owner grant: yes`
- Departs from: most copies first inside a section. The order is position in the box. `Owner grant: yes`
- Departs from: no copy is claimed (D212). A sold copy is named to the first buyer still owed, and a shortfall to the last. Nothing is claimed before the sale. `Owner grant: yes`

Kept: card numbers count only cards on hand, so they close up after a sale (`pipeline/join.py` `Position`). Sections run fullest first.

**At 820:** strips keep the full width, the cards stand two to a row and the page scrolls, and the envelope line shows counts without names.

**Data.** `real-cards/pull.js` lists two sections twice; the page merges them. It puts three card numbers past their section's count; the page draws that section as long as its highest number. Every card in it has a photo, so `#s=missing` takes one away to draw a card never photographed.
