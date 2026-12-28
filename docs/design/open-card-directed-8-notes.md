# Inventory, one card open: directed drawing

**Idea.** A copy is a gap in its section, drawn as the two cards on either side of it, under a large card number. You match by eye and sell from the same block.

**Gives up.** The large card picture (196px wide). The box strip over each copy. Sixteen copies in one view: 12 show, "4 Below" holds the rest. The Market column in the list at 820.

**At 820.** The list narrows to 212px, the picture to 112px beside its counts, the copies become one row each in one column, and the page scrolls.

**Data.** `docs/design/real-cards/inventory.js`, with photos in the ignored folder `real-cards/photos/`. Two figures are not in the data: 212 sold photos and 37 listed cards in Manage Box.

**States** (`#s=`, plus `&t=dark` or `&t=light`): `first`, `sold`, `price`, `many`, `search`, `box`, `narrow`. Box extras: `&pick=12`, `&cost=photos`, `&cost=release`. Press extras: `&held=2&choose=retire`, `&held=10&choose=move` (with `s=many`), `&zoom=1`.

## Choices

1. **Neighbors as two photos**, names under them, the bracket mark in the gap. Gain: match by eye. Loss: height. Pick: keep. Departs from: the one-line names in `app/src/PlaceNeighbors.tsx` `PlaceNeighbors`.
2. **Lanes to 7 copies, rows beyond.** Gain: large neighbors when there are few, 12 whole rows when there are many. Loss: two layouts. Pick: keep.
3. **A section states its size once**, in its spine. The ruler shows where in it the card stands. Back and Front are named once on the rulers, and once per column in rows.
4. **A sold lane closes up.** The neighbors slide together at a dashed seam, later cards show "was", Undo stands where the sale was pressed, and the bills burst (`app/src/CardLocations.tsx` `SaleBills`).
5. **Price history opens at the price**, joined to it, and pushes the copies down. Every copy stays in sight.
6. **Manage Box opens from the box name**, in the page (`app/src/BoxOps.tsx`). Both risky presses show their count first and ask in the page.
7. **Search puts the prints side by side** with every card number by box and section.
8. **Retire reasons** are `app/src/cardState.ts` `RETIRE_REASONS`.

## Least sure

- With price history open, Mark Sold, Move and Retire move from the foot of a lane to its head. Keeping them at the foot shrinks the neighbor photos to about 70px.
- Move and Retire are words on every copy. In rows that is 24 words.
- A digit key sells at once. Undo is the only guard.

## Departures

- `D288-repeated-actions-labeled-icons`: Retire is a word, and Move is a word. Mark Sold stays an icon and its key. Owner grant: yes
- `D155-the-section-ruler-leads-the-box`: each copy has a small section ruler, with no box strip and no bounds written inside its ends. Owner grant: yes
- New keys beyond `app/src/App.tsx` `INVENTORY_KEYS`: 1 to 9 and S sell, J and K step copies, M, R, P, Z, D. Owner grant: yes
