# A tool opens at its press

Designer kind: directed. Direction: the one finished proposal, finished.

**Idea.** A press and what it opens are one lit outline, in the page. The press does not move. Only
what stands beyond the tool makes room. Every tool, form, list and question uses this one part.

**Gives up.** A long tool takes the window, and the work starts under its foot until it closes. Under
a short tool the work shows whole rows and counts the rest ("1 More").

**Least sure.**
1. After a fetch new buyers stand under the ones already there, so his row never moves. A line at the
   foot of the list says "9 New Below", and a press on it shows them.
2. After a fetch the Add Orders press reads "12 New, 3 Changed" and loses its name until the next
   fetch. The plus and the key `A` stay.
3. A section moves by a press on its numbered block. The blocks look like presses, and also read as a
   chart of section sizes. If that misleads, one word per block is the fix.

**Held still.** The press that opened a tool shows `Esc`, inner presses too, and keeps its width. A
filter on the Review list keeps the tool's height. A sale changes the counts of the copy's own box.

**Finished.** A held row never shortens its alert price. A neighbor keeps one line, set smaller if
it must. In the hold panel the three reasons stand under the Hold press that opened them. The large
card, Note and the alert price stand at the left. Both columns are 320 wide. Note is one line and a
bad alert price is refused beside its field, as today. A box name shows whole in the box list, on two
lines if it must, with the fill bar under it. In a card list, a box name so long that a card name
would be cut puts the number under the name. With Review shut, the card is 320 wide and its place
stands under the answers.

**Departs from.** Every other behavior is today's.
- Departs from: `app/src/Pricing.tsx` `HoldPanel`, which picks a reason and then confirms. Here one
  press on a reason holds, and Release stands where Hold stood. The three reasons, Bullish focused
  first, the note and the alert price stay. Enter in either field holds. `Owner grant: yes`
- Departs from: `app/src/BoxOps.tsx` `BoxOps`, whose move takes picked cards from a settings form.
  Here a whole section moves from its block, and "+ Section 14" opens a section from Inventory, which
  today only Capture does. `Owner grant: yes`
- Departs from: `app/src/BoxOps.tsx` `startEdit`, which fills a field from the box again on each
  open. Here typed words stay until Save or Cancel, and the press says "Unsaved". `Owner grant: yes`
- Departs from: `app/src/BoxOps.tsx` `ReclaimPhotos`. Its name here is "Delete Sold Photos".
  `Owner grant: yes`
- Departs from: `app/src/Pricing.tsx`, which has no key for the filter, the rule or Send. Here they
  are `F`, `R` and `S`. `Owner grant: yes`
- Departs from: `app/src/Orders.tsx` "Hide unpullable". Here it is "Hide Not in Boxes". It still
  hides whole buyers and starts ticked (`pullableAtRest`). `Owner grant: yes`
- Departs from: `app/src/Orders.tsx`, which counts hidden buyers only in the filter. Here "2 Hidden"
  stands under the buyers and opens the filter. `Owner grant: yes`

**820.** Each tool still opens under its press. On Orders the buyers and the buyer's cards stand left
of the card. A list tool keeps its list beside a narrower card. Pricing puts why a row needs him under
the name, and the lowest price under the market price. A card under a deep tool shows whole, with its
places left out. A held note keeps one line there.

**Sample data.** Cards, places and prices come from `real-cards/`. Orders, sign-in, storage and the
paste answer are invented, with two buyers who have nothing in the boxes and four with an unknown
card. A photo that is a piece of its card, or carries a piece of the next one, is swapped for another
photo of the print or left out of the picture lists. Five prints with no second photo are cut again
from the whole photo and held inside the page (`RECUT`). Rift Herald (Alternate Art) and Vilemaw have no
whole photo, so their two orders hold Vi, Peacekeeper (Alternate Art) and Immortal Phoenix, each with
its own number and price. No count changes. The grid of sold photos borrows pictures from the price
list. Filter "All" counts every buyer and draws only the open ones. "Directed" in the navigation foot
names this drawing and is not part of the app.

**Drawn and not wired.** The Pricing filter chips, the search fields, Map and Sets, the box list,
Cards to Pull, Start Walk and Capture. Motion was not judged by eye. Under reduced motion the code
drops the unfold, the spinner, the bills and the smooth scroll.

**More states.** `held`, `nothing` (a buyer with nothing in boxes), `filter`, `statuses`, `pasted`,
`move`, `claims`, `release`, `delete`, `renamed`, `send`, `rule`, `answered`.

**Undrawn, with their place.**
- Retire or move one copy on Inventory: a press at the end of its place row, opening under that row.
- Ticks on buyers: a box left of each buyer's name.
- A refused send, and the other screens.

## The rule

1. Size: as wide as the row or block of its press, as tall as its content. A list or a grid of cards
   takes whole rows to the window's foot; a grid says "1–18 of 212" and turns by the arrows.
2. Stands: joined to its press by one outline, below it, or above when it does not fit below.
3. Moves: the press and its row stay put. Only what stands beyond the tool moves. A fetch adds buyers
   under those already there.
4. Closes: the press again, or `Esc`, with focus back and typed words kept. A one-press job closes
   itself. Only an act with no way back asks twice.
5. At 820: the same, under its press. The three risky presses stay one row. Never a side sheet.
