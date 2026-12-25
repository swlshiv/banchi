# Pull walk, directed 1: the boxes are the screen

Page: `pull-walk-directed-1.html`, states `#s=first|open|mid|sold|missing|done`, with `&t=light` or `&t=dark`.

**Idea.** Each box is one strip with an edge for every card, and each copy you can take stands up out of it at its true depth. A section unfolds under its own strip as the row in your hand. You watch the shelf empty.

**What it gives up.** The buyer list at the left, and buyer names on short envelope segments. Neighbor art in the row is partly hidden. Strips are tall only while no section is open.

## Choices

1. **Least sure: the strips change height.** Tall strips fill the first view. Enter makes them slim and unfolds one section. Gain: large photos. Loss: the shelf moves once on open and on close. Pick: keep.
2. **Least sure: neighbors stack behind the card.** Back shows up and left, front down and right, both dimmed, with names below. The row under it shows each copy's two neighbors whole. Gain: it reads like the box. Loss: with 8 cards the peek is narrow. Pick: keep.
3. **Least sure: one photo per card, back to front by its first copy.** Each copy in the section is a numbered key under it. Gain: one total, large. Loss: a card with copies far apart sits only at its first one. Pick: keep.
4. **Marks.** Tall bar: take here. Grey stub: spare. Notch: sold. Cross: not there. Red (pink in dark): every copy of the card in hand, in all boxes.
5. **The envelope line is also the buyer pick.** None ticked is all. Press a segment or type a name with B.
6. **Not There.** The walk moves to the card's other places. With none left, it says Short and goes on.
7. **Keys.** Enter or Space: open, Mark Sold, next section. Arrows: card and copy. N: Not There. U: Undo. Esc: close. Z: look closer.

## Departs from his rulings

- **Orders layout** (D220, Orders is Inventory's screen): no buyer list and no card pane. `Owner grant: yes`
- **Sold stays in view** until you leave the section, struck or dimmed (D132, sold is folded away). `Owner grant: yes`
- **Order inside a section** is position, not most copies first. `Owner grant: yes`
- **A sold copy is named to an envelope**, the first owed buyer in order (D212, copies are never claimed). Nothing is claimed before the sale. `Owner grant: yes`

Kept: card numbers count only cards on hand, so they close up after a sale (`pipeline/join.py` `Position`). Sections run fullest first.

**At 820:** strips keep the full width, the cards wrap to two rows of four, and the envelope line shows fill only.

**Data.** The route in `real-cards/pull.js` lists two sections twice with one copy each. The page merges them and takes the second copy from its other place.
