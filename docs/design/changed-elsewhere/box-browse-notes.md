# Held line: box walk and Manage box

Mockup: `box-browse.html` in this folder. Designer kind: informed. It opens from disk with no server.
Items 1 to 6 of `inventory-search-notes.md` hold here too: the words, the form of the press, the kept room, the new
kit `HeldLine`, when the line appears, and what a screen reader hears. They are not repeated.

Deep links take `#s=<state>&p=<place>&form=<text|button>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>` (hidden options).
States: `rest`, `held`, `reading`, `shown`, `failed`. Places: `bar`, `status`.
Each state is drawn at 1440 and 820, in light and dark, with the Manage box sheet open beside the page.
Examples:

- `box-browse.html#s=held&p=bar&form=text` (the pick, all four frames)
- `box-browse.html#s=held&p=bar&form=text&t=light&w=820`
- `box-browse.html#s=shown&p=status&form=button&t=dark&w=1440`

Sizes: the brief's, 1440 and 820 (`layout.py devices` gives no list). Rail widths as in `inventory-search-notes.md`.
The Manage sheet is 460px wide (`app/src/BoxOps.tsx`, `Overlay kind="sheet"`, class `bn-sheet inv-sheet`).

Sample. No search; the field says "Search 6 boxes". Box WB1 R2 has 243 captured cards. The other window captured
#244 to #246 into the Body section, so Body goes from 56 to 59. Fury (62), Calm (71) and Mind (54) are collapsed.
Body is open from #236, and row #240 (Hollow Heron) is selected; the card pane shows it.

1. **Where the walk's line goes.** Option "Last row of the filter bar" (id `held-bar`): the same home as under a search
   on the Inventory screen. With no search the count line is quiet (`app/src/kit/filters.tsx` `FilterCount`,
   `quietAtRest`), so the line sits right under the search field. Option "Under the walk's status line"
   (id `held-status`).
   Gain of "Last row of the filter bar": one home for the line, with or without a search. It is above the box list,
   whose counts change too.
   Gain of "Under the walk's status line": it is next to the rows that change.
   Loss of "Under the walk's status line": the box list's counts above it change out of its reach. It needs its own
   13px type, because the status line's 11px is under `--bn-fs-read` (13px).
   Pick: "Last row of the filter bar".
   Owner grant: yes.

2. **The Manage box sheet gets its own line** (id `held-sheet`), at the top of the sheet body, over the Overview
   census (Captured, On Hand, Sold, Retired, Moved, Listing-held, Fill, Next capture). Its room is kept at rest:
   16.3px at 1440, 40px on a coarse pointer, 28px with the ghost button.
   Gain: the census answers "how full is this box"; a stale count there is the worst stale figure on the page.
   Loss: two lines can show at once, in the rail and in the sheet.
   Pick: one return read and one press serve both. A press on either line redraws the walk and the census, and both
   lines go. The builder must confirm that one read can serve both, or say what it costs.

3. **What the press redraws.** The box list's counts, the walk's sections and the census. Body shows 59, the three
   new rows appear in their places, and #240 stays selected. Collapsed sections stay collapsed. In the mockup, dotted
   outlines mark what the other window changed; they are mockup marks, not product.

4. **Not drawn.** The card pane (the right pane) for the selected row. As on Inventory, one read and one press
   serve it.
