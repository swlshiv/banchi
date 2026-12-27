# Tools open where pressed (directed designer, direction: it opens in the page, where he pressed)

Page: `side-job-directed-1.html`. States: `#s=rest|orders|fetching|came|came-open|signin|box|cost|cost-move|behind|long|long-mid|hold`, plus `&t=dark` or `&t=light`. 1440 first. At 820 it is one column and the press row stays one line, so the neck never crosses another control.

**Idea.** The press becomes the tab of what it opened. Press and tool share one lit edge, so the source and the way out are in one place.

## Choices (gain, loss, pick)

1. **Joined tab, no header, no Close button.** Gain: the press is the title and the close (press again, or Esc). Loss: each tool needs a press with words. Pick: keep.
2. **Nothing has its own scroller.** A tool taller than the window pins its press row to the top and its act buttons to the bottom. The page moves only far enough to show the tool, never past the row, and goes back on close. Gain: 300 cards with no box inside a box. Loss: the page is long. Pick: keep.
3. **The answer of a closed tool stands on its press and its nav icon.** New buyers join the foot of the list, so no row moves under him. Loss: he does not see them until he presses or scrolls. Pick: keep.
4. **Every act with no way back shows its cost in the same tool, then takes a second press.** Move a section, delete sold photos, release. No confirm window. Pick: keep.
5. **The list behind a count is a wall of cards** with a filter per reason. Gain: 17 cards in one view, matched by eye. Loss: today's per-reason headings. The reason's fix line shows when its filter is on. Pick: wall.

## Departures from today

- `Owner grant: yes`. Departs from: `BoxBrowse.tsx` `BoxIdentity`, where Manage is a gear in the left panel. The box gets a full-width line above both columns, so its tool gets the whole page.
- `Owner grant: yes`. Departs from: `Pricing.tsx` `HoldPanel`, three reasons. A fourth, No Reason, writes the empty reason that `pipeline/decisions.py` `UNSPECIFIED` already takes.
- `Owner grant: yes`. Departs from: `BoxOps.tsx`, where Move takes cards and a section is not an act. The box ruler moves one section, and `+ Section 14` adds one at the next card. Section Starts, Section Names, Claims and Move Cards stay as presses (their insides are not drawn).
- Not drawn: the not-filed count's price-list fetch and "What the server said" (`ReviewBandSheet.tsx`). Both stay inside the tool.

## Least sure

1. A tool in a narrow list column (a buyer's own orders). The rule below moves that press to a full-width row, and I did not draw it.
2. The wall sorts by reason. A pull from the boxes wants place order.
3. A fetch that ends while he is far down another screen is seen only on the nav icon.

## The rule for all 22 (`Sheet`, `Overlay kind="sheet"`)

1. **Size:** the full width of its column, as tall as its content, never a scroller of its own.
2. **Where:** directly under the press or row, joined to it; a press in a narrow column moves to a full-width row.
3. **Dimmed:** nothing; what is below moves down once and comes back.
4. **Closes:** its press again or Esc, focus goes back, typed words stay; one tool open per page; only an act with no way back asks twice.
5. **At 820:** the same, one column; a tool taller than the window pins its press on top and its buttons at the foot. No bottom sheet.
