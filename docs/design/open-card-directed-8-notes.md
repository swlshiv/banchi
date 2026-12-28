# Inventory, one card open: directed drawing

**Idea.** A copy is a gap in its section, drawn as the two cards on either side of it, under a large card number. You match by eye and sell from the same block.

**Gives up.** The large card picture (148px wide, and no neighbor is drawn larger). The box strip over each copy. Sixteen copies in one view: 12 show, "4 Below" moves the rows. The list's Market column at 820. Volume bars on the price chart (the hover reading keeps the count).

**At 820.** The list is 256px, the picture stands beside its counts, each copy is one row in one column, the next section's header shows under the fold, and the page scrolls.

**States** (`open-card-directed-8.html#s=`, plus `&t=dark` or `&t=light`): `first`, `sold`, `price`, `many`, `search`, `box`, `narrow`. Extras: `&held=2&choose=retire`, `&held=10&choose=move` and `&below=1` (with `s=many`), `&pick=5`, `&cost=photos`, `&cost=release` (with `s=box`), `&zoom=1`. Data: `real-cards/inventory.js`, with photos in the ignored folder `real-cards/photos/`.

## Choices

1. **Neighbors as two photos**, each name centered under its own photo on one line, a bracket mark in the gap. Where two names cannot stand side by side, both wrap by words from the same first line. Departs from: the one-line names in `app/src/PlaceNeighbors.tsx` `PlaceNeighbors`.
2. **One lane form up to 7 copies, rows beyond.** "Back" and "Front" stand once in a section head, so a sale never moves them.
3. **The rows move by rows.** The two columns stay full and end on the last copy. The wheel steps one row, the press steps a view.
4. **A sold, moved or retired copy keeps its lane.** The neighbors close at a dashed seam, later cards show "was", and Undo stands where Mark Sold was (`app/src/CardLocations.tsx` `SaleBills`). Retire reasons are `app/src/cardState.ts` `RETIRE_REASONS`.
5. **The price block grows in place** with your own sales, headed "4 of 7 Sold". The hovered day is read where the two changes stand, so nothing covers the chart or the table.
6. **Manage Box opens from the box name** (three dots) and is as tall as its content (`app/src/BoxOps.tsx`). Beside another section, it takes only its own three or more lanes. Add Section stands with the other box acts.
7. **Search sets the printings side by side** with every card number. The place rows take one height, the fullest print sets it. A window too short for them says how many cards are below.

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

Open: the Move and Retire answer covers the foot of its copy's photos when the price is open (10px) or the window is 800 high (23px). Manage Box pressed on a section one or two lanes wide still folds its row to card numbers.
