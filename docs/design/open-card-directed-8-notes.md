# Inventory, one card open: directed drawing

**Idea.** A copy is a gap in its section, drawn as the two cards on either side of it, under a large card number. You match by eye and sell from the same block.

**Gives up.** The large card picture (148px wide, smaller than the neighbors of one or two copies). The walk from a box to its sections to their cards in box order. The box strip over each copy. Sixteen copies in one view: 12 show and the rows move. The list's Market column at 820. Volume bars on the price chart (the hover reading keeps the count). Seven copies draw neighbors at 80px (91px at 1540), and about 62px while Manage Box is open.

**At 820.** The list is 256px, the picture stands beside its counts, each copy is one row in one column, and the page scrolls.

**States** (`open-card-directed-8.html#s=`, plus `&t=dark` or `&t=light`): `first`, `sold`, `price`, `many`, `search`, `box`, `narrow`. Extras: `&k=retired` or `&k=moved` (with `s=sold`), `&held=2&choose=retire`, `&held=10&choose=move`, `&below=1`, `&card=p0-1` (7 copies), `&card=p5-0` (1 copy), `&box=WB1%20R1`, `&pick=5`, `&cost=photos`, `&cost=release` (with `s=box`), `&q=order%20rune` (with `s=search`), `&zoom=1`. Data: `real-cards/inventory.js`, with photos in the ignored folder `real-cards/photos/`.

## Choices

1. **Neighbors as two photos**, each name under its own photo, and the app's card in its brackets in the gap (`app/src/kit/index.tsx` `Logo`). Inside a pair the gap is 16px; between two copies it is 37px with a line. Departs from: the one-line names in `app/src/PlaceNeighbors.tsx` `PlaceNeighbors`.
2. **One lane form up to 7 copies, rows beyond.** A section is cut across two rows only when that saves a row. "Back" and "Front" stand once, so a sale never moves them.
3. **The rows move by rows.** The two columns stay full and end level. The wheel steps one row, the press steps a view.
4. **A sold, moved or retired copy keeps its place.** In a lane and in a row, its two neighbors meet at an upright dashed seam. A closed row gives the names the same width as an open row, so no name takes a new line. Later cards show "was", and Undo stands where Mark Sold was (`app/src/CardLocations.tsx` `SaleBills`). Retire reasons are `app/src/cardState.ts` `RETIRE_REASONS`.
5. **Move and Retire answer inside their own copy**, over its neighbors. Each answer is as wide as its name.
6. **The price block grows in place** with your own sales. The hovered day is read where the two changes stand. A card with no history says so in the same block.
7. **Manage Box opens under the section whose box name was pressed** (`app/src/BoxOps.tsx`), joined to it. In lanes it goes under that section's row, and the photos draw smaller, so every copy keeps both neighbors and Mark Sold. In rows (8 or more copies, and at 820) it takes the full width under the section, and the other copies go on under it. The rows above it stay still. A section too tall to leave the form room is parted where the form still fits, and goes on under it as Continued. A box with no copy here opens on top, and so does a box named in the list while its section is out of view. One tool is open at a time: the price history, Manage Box, or a Move or Retire.
8. **Search sets the printings side by side** with every card number. The list names the set where two rows share a name and number.

## Least sure

- **Two forms.** Lanes and rows read differently, and the eighth copy changes the page.
- **Neighbor size.** The gap between copies is bought with 10px of photo. One size holds for every lane, so a wide lane shows the same size as a narrow one.
- **A digit key sells at once.** Undo is the only guard.

## Departures

- `D288-repeated-actions-labeled-icons`: Retire and Move are words. Mark Sold stays an icon and its key. Owner grant: yes
- `D155-the-section-ruler-leads-the-box`: each copy has a small section ruler, with no box strip and no bounds inside its ends. Owner grant: yes
- New keys beyond `app/src/App.tsx` `INVENTORY_KEYS`: 1 to 9 and S sell, J and K step copies, M, R, P, Z, D. Owner grant: yes

## Critique

DEGRADED: single-context (no sub-agent tool exposed). 32 of 40. The detector's one finding (the Inter font) is the app's own `--bn-font-ui`. No browser overlay: it needs a server config outside the design folder.

Open: in the two-print and three-print search, and with one or two copies, the lower part of the window can stand empty. A list row that is not Moonfall, Vi or one of the searched prints holds no sample copies. With Manage Box open in rows, a section at the foot of the window scrolls up to show its form, and a section can end in a blank band shorter than a row.
