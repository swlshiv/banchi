# Inventory, one card open: directed drawing

**Idea.** A copy is a gap in its section, drawn as the two cards on either side of it, under a large card number. You match by eye and sell from the same block.

**Gives up.** The large card picture (148px wide, smaller than the neighbors of one or two copies). The walk from a box to its sections to their cards in box order. The box strip over each copy. Sixteen copies in one view: 12 show, "4 Below" moves the rows. The list's Market column at 820. Volume bars on the price chart (the hover reading keeps the count).

**At 820.** The list is 256px, the picture stands beside its counts, each copy is one row in one column, and the page scrolls.

**States** (`open-card-directed-8.html#s=`, plus `&t=dark` or `&t=light`): `first`, `sold`, `price`, `many`, `search`, `box`, `narrow`. Extras: `&k=retired` or `&k=moved` (with `s=sold`), `&held=2&choose=retire`, `&held=10&choose=move`, `&below=1`, `&card=p0-1` (7 copies), `&box=WB1%20R1`, `&pick=5`, `&cost=photos`, `&cost=release` (with `s=box`), `&q=order%20rune` (with `s=search`), `&zoom=1`. Data: `real-cards/inventory.js`, with photos in the ignored folder `real-cards/photos/`.

## Choices

1. **Neighbors as two photos**, each name under its own photo, and the app's card in its brackets in the gap (`app/src/kit/index.tsx` `Logo`). Where two names cannot stand side by side, both wrap by words from the same first line. Departs from: the one-line names in `app/src/PlaceNeighbors.tsx` `PlaceNeighbors`.
2. **One lane form up to 7 copies, rows beyond.** A section is cut across two rows only when that saves a row. "Back" and "Front" stand once, so a sale never moves them.
3. **The rows move by rows.** The two columns stay full and end level. The wheel steps one row, the press steps a view.
4. **A sold, moved or retired copy keeps its lane.** The neighbors close at a dashed seam, later cards show "was", and Undo stands where Mark Sold was (`app/src/CardLocations.tsx` `SaleBills`). Retire reasons are `app/src/cardState.ts` `RETIRE_REASONS`.
5. **Move and Retire answer inside their own copy.** A lane gives up its neighbors for the list of answers. A row lays them over its names and front photo.
6. **The price block grows in place** with your own sales, headed "4 of 7 Sold". The hovered day is read where the two changes stand, so nothing covers the chart or the table.
7. **Manage Box opens from the box name** (three dots, `app/src/BoxOps.tsx`). It takes the box's own row, or opens under a narrow section so that the other boxes keep their photos. A box with no copy here opens on top.
8. **Search sets the printings side by side** with every card number. Three printings put the picture over the facts when every place still shows.

## Least sure

- **Two forms.** Lanes and rows read differently, and the eighth copy changes the page.
- **Move and Retire are words on every copy.** In rows that is 24 words.
- **A digit key sells at once.** Undo is the only guard.

## Departures

- `D288-repeated-actions-labeled-icons`: Retire and Move are words. Mark Sold stays an icon and its key. Owner grant: yes
- `D155-the-section-ruler-leads-the-box`: each copy has a small section ruler, with no box strip and no bounds inside its ends. Owner grant: yes
- New keys beyond `app/src/App.tsx` `INVENTORY_KEYS`: 1 to 9 and S sell, J and K step copies, M, R, P, Z, D. Owner grant: yes

## Critique

DEGRADED: single-context (no sub-agent tool exposed). 31 of 40. The detector's one finding (the Inter font) is the app's own `--bn-font-ui`.

Open: while Manage Box stands in its box's row, that row's copies show card numbers only. Under a narrow section, the strip's tiles are very tall and the next row starts below the window.
