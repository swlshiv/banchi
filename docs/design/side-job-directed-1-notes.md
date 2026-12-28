# Tools open where pressed (directed designer, direction: finish the page that stands)

Page: `side-job-directed-1.html`. Add `&t=dark` or `&t=light` to `#s=` `rest`, `orders`, `fetching`, `fetching-open`, `came`, `came-open`, `signin-shut`, `signin`, `box`, `cost`, `cost-move`, `cost-release`, `cost-delete`, `behind`, `behind-card`, `long`, `long-mid`, `hold`, `held`. `#s=orders&old=1` shows Stand Down.

**Idea.** The press is the lamp. What was pressed turns solid, a neck of that color runs down, and what it opened is lit from that point. One part does this for a bar press, a section, a risky act, a card and a price row. A risky act lights red.

**Gives up.** One tool per page. A second filled press can stand beside Start Walk or Read the 17. The page grows where a tool opens.

## Choices (gain, loss, pick)

1. **No header, no Close button.** Gain: the press is the title and the way out (press again, or Esc). Loss: each tool needs a press with words. Pick: keep.
2. **Every act with no way back shows its cost under its own press, then takes a second press.** Move and Delete Box show the real cards that go. Delete Sold Photos shows no picture, because the sample has none of the sold cards. Pick: keep.
3. **The list behind a count is a wall of cards.** A card opens in place under its row; arrows walk the cards. Sorted by reason, or by box. Pick: keep.

## Departures from today

- `Owner grant: yes`. Departs from: `BoxBrowse.tsx` `BoxIdentity`, where Manage is a gear in the left panel. The box gets a full-width line above both columns.
- `Owner grant: yes`. Departs from: `BoxOps.tsx`, where Move takes cards. A section on the box ruler moves whole, and `+ Section 14` adds one.
- `Owner grant: yes`. Departs from: `Pricing.tsx` `HoldPanel`, three reasons. No Reason is a fourth, chosen at the start, and writes `pipeline/decisions.py` `UNSPECIFIED`.
- `Owner grant: yes`. Departs from: `Pricing.tsx`, where a row's hold press is a lock. It is the word Hold.
- `Owner grant: yes`. Departs from: `ReviewBandSheet.tsx` `Row`, a link to Inventory. The card opens in place.
- Not drawn: the not-filed count's price-list fetch, "What the server said", and the insides of Section Starts, Section Names, Claims and Move Cards.

## Least sure

1. Manage Box holds many presses in one tool: the name, four editors, each section and three acts.
2. A tool for a press in a narrow list column. The rule moves it to a full-width row, and no state draws it.
3. A fetch that ends while another screen is up shows only on the Orders icon.

**At 820:** one column; the three risky acts stay in one row, so each cost still opens under its press.

## The rule for all 22 (`Sheet`, `Overlay kind="sheet"`)

1. **Size:** the full width of its column, as tall as its content, never a scroller of its own.
2. **Where:** directly under the press or row, which lights and joins it; a press inside a tool does the same one level down.
3. **Dimmed:** nothing; what is below moves down once and comes back.
4. **Closes:** its press again or Esc, focus goes back, typed words stay; one tool per page; only an act with no way back asks twice.
5. **At 820:** the same, one column; a tool taller than the window pins its press on top. No bottom sheet.
