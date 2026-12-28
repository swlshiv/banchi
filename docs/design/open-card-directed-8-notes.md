# Inventory, one card open: directed drawing

**Idea.** A copy is a gap in its section, drawn as the two cards on either side of it, under a large card number. You match by eye and sell from the same block.

**Gives up.** The large card picture (148px wide). The box strip over each copy. Sixteen copies in one view: 12 show, "4 Below" holds the rest. The list's Market column at 820. Volume bars on the price chart (the hover readout keeps the count).

**At 820.** The list narrows, the picture stands beside its counts, each copy is one row in one column, the next section's header shows under the fold, and the page scrolls.

**States** (`open-card-directed-8.html#s=`, plus `&t=dark` or `&t=light`): `first`, `sold`, `price`, `many`, `search`, `box`, `narrow`. Extras: `&held=2&choose=retire`, `&held=10&choose=move` (with `s=many`), `&pick=12`, `&cost=photos`, `&cost=release` (with `s=box`), `&zoom=1`. Data: `real-cards/inventory.js`, with photos in the ignored folder `real-cards/photos/`.

## Choices

1. **Neighbors as two photos**, names under them, a bracket mark in the gap. Departs from: the one-line names in `app/src/PlaceNeighbors.tsx` `PlaceNeighbors`.
2. **One lane form up to 7 copies, rows beyond.** The lanes per row are chosen so the photos come out largest, so 1, 2 or 7 copies fill the width.
3. **A sold, moved or retired copy keeps its lane.** The neighbors close at a dashed seam, later cards show "was", and Undo stands where Mark Sold was (`app/src/CardLocations.tsx` `SaleBills`). Retire reasons are `app/src/cardState.ts` `RETIRE_REASONS`.
4. **The price block grows in place** to hold the history and your own sales. It pushes the lanes down about 50px and moves no press within them.
5. **Manage Box opens where its box name was pressed** (`app/src/BoxOps.tsx`), and keeps every card number of that row in sight. A risky press asks in its own place.
6. **Search sets the printings side by side** with every card number by box and section.

## Least sure

- **Two forms.** Lanes and rows read differently, and the eighth copy changes the page.
- **Move and Retire are words on every copy.** In rows that is 24 words.
- **A digit key sells at once.** Undo is the only guard.

## Departures

- `D288-repeated-actions-labeled-icons`: Retire and Move are words. Mark Sold stays an icon and its key. Owner grant: yes
- `D155-the-section-ruler-leads-the-box`: each copy has a small section ruler, with no box strip and no bounds inside its ends. Owner grant: yes
- New keys beyond `app/src/App.tsx` `INVENTORY_KEYS`: 1 to 9 and S sell, J and K step copies, M, R, P, Z, D. Owner grant: yes

## Critique

DEGRADED: single context (no sub-agent tool). 32 of 40. The detector's one finding (the Inter font) is the app's own `--bn-font-ui`.
