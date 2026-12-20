# Slab details under the row: notes

Mockup: `docs/design/details-under-row/slabs.html`. Designer kind: informed.
It replaces the slab sheet (`app/src/Slabs.tsx` `SlabSheet`, opened from `LedgerRow`'s Card button) with a panel under the pressed row.
Every figure, name and date in the mockup is a sample.

## How to open one state

- States: `#s=closed`, `#s=open`, `#s=loading`, `#s=two`, `#s=nosales`.
- Width: add `&w=820`. With no `w`, the page draws 1440.
- Theme: add `&t=dark` or `&t=light`. With no `t`, the page follows `prefers-color-scheme`.
- `&bare` hides the mockup chrome (state list and options) and leaves the screen.
- `&h=one-open,ladder-list` hides those options. Each option also has a "Hide this option" button.
- Focus ids: an option is `opt-<id>`. The open panel is `slab-detail-<row key>`, for example `slab-detail-g` for Giratina V.
- Sizes 1440 and 820 and both themes come from the repo's `CLAUDE.md` ("Banchi's sizes"). `layout.py devices` gives no other size for this repo.

## Choices

1. **The name button opens the panel.**
   Today the Card cell's button opens the sheet (`app/src/Slabs.tsx` `LedgerRow`). The same press now opens the panel, with a chevron that turns, `aria-expanded` and `aria-controls`.
   Gain: no new control and no wider table. Loss: the chevron is less visible than a column of its own.
   Pick: the name button. Option `chevron-column` shows the other way.

2. **Each panel stays open until its own press closes it (option `many-open`).**
   This is the Sales pattern (`app/src/Revenue.tsx` `expanded`, a Set). A second press opens a second panel and leaves the first.
   Gain: nothing above the pressed row ever moves, which is the ruling. Loss: the page can get long.
   Pick: `many-open`. `close-below` is shown too. `one-open` breaks the ruling and is shown only to cull.
   Departs from: `SlabSheet` shows one slab at a time.

3. **The panel opens at its full height in one step, and holds it while Card Ladder is read.**
   Every block has its loaded height from the first paint. The grade ladder cell is a fixed 72px with three lines, also while loading. Measured from the renders: open and loading are both 1485px tall at 1440 and 1846px at 820.
   Gain: D313 (nothing moves unless the person moved it). Loss: the shape of some blocks is fixed (items 4 and 5).

4. **The grade ladder is one strip, scrolled to the slab's own grade.**
   Today the sheet lists every grade (`app/src/Slabs.tsx` `SlabBody`). The length of that list is known only after the read, so a list would grow when the answer lands.
   Gain: a fixed height. Loss: low grades are off to the left at 820 and need a scroll.
   Pick: the strip. Option `ladder-list` shows the list.
   Departs from: `SlabBody`'s ladder list. Owner grant: yes.

5. **Snapshots show the five newest days, with "Show all N days".**
   Gain: a fixed height, the same reason as item 4. Loss: one more press for older days.
   Departs from: `SlabBody` lists every snapshot. Owner grant: yes.

6. **A slab with no sale at its grade says so on the row, and its panel is shorter from the first paint.**
   State `#s=nosales`. The row already shows "No sales" in Card Ladder's column, so the height is known before the press.
   Gain: no blank sale block. Loss: none found.

7. **Remove sits at the panel's foot, on the right.**
   Today Remove is in the sheet. In the panel it is far from the row's toggle, so a press meant to close the panel cannot land on it.
   Gain: a safer place for a danger press. Loss: one more scroll to reach it on a tall panel.
   After Remove, the row and its panel leave, and the next row takes their place.

8. **The panel is pinned to the visible width of the scrolling table.**
   The ledger is 1144px wide (`app/src/Slabs.tsx` `TABLE_MIN`) and scrolls sideways at 820. The panel is `position: sticky; left: 0` and as wide as the frame (`100cqi`).
   Gain: the panel never scrolls off to the side with the columns. Loss: it needs a container query, new in this repo's CSS.

9. **The panel's blocks reflow at the panel's own width.**
   At 1440: Worth, Sales at the Grade and Sales Speed in a row, the ladder across, then Snapshots and Population. At 820: Worth and Population, Sales Speed beside them, then sales, ladder and snapshots full width.
   Gain: no squeezed table at 820. Loss: the reading order differs between the two widths.

10. **No scroll on open.** The page does not scroll the panel into view.
    Gain: nothing moves that the person did not move. Loss: a panel opened on the last visible row starts below the fold.

11. **Escape closes the panel that holds focus, and focus returns to its toggle.**
    Gain: the keyboard way back the sheet has today. Loss: none found.

12. **The open row and its panel share one ground (`--bn-surface-2`).**
    This is the Sales detail look (`.revenue-detail-table`). Gain: the eye ties the panel to its row. Loss: none found.

## For a builder or a record (outside the design folder)

- Lift the Sales detail-row pattern into the kit, so Slabs, Pricing and Sales use one home.
- The ruling needs a home in a decision or a spec before the build.
