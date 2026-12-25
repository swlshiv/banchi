# Open card: blind designer 1

Page: `open-card-blind-1.html`. Designer kind: blind. Desktop width, 1440 by 900, light and dark. Every figure and name is invented.

Addresses: `#s=first|sold|price|search`, then `&c=boxes|board` and `&t=light|dark`. With no `c`, the page opens Open boxes. Each concept's root is `#concept-boxes` or `#concept-board`. The top bar hides a concept with its cross.

At 820 the page folds to one column: search on top, then the card at half width beside its figures, then each box with its copies one under another, then the price. Not drawn.

Keys: `1` to `7` sell that copy, arrows walk the copies, `Enter` presses, `Z` undoes the last sale, `P` opens and closes the price, `/` finds, `Esc` goes back.

## Choices

1. **Open boxes (bold).** Each box that holds the card is drawn as a box: its name on the back end, a tab for each section, the section as a row of card edges, and each copy standing up out of its place between its two neighbors.
   - Gain: the screen matches what his hand does. Two copies in one section share one row, so one reach is seen. Nothing else scrolls or opens.
   - Loss: it is made for up to about 7 copies. A box with more than 3 copies needs a second line, and many boxes need the stage to scroll. Neither is drawn.
   - Pick: yes.
2. **Pick board.** One row for each copy, in the same order, with box, section and position in large type, and the three cards in their left-to-right order.
   - Gain: it scans as a list, takes any number of copies by scrolling, and every Sold button is in one column.
   - Loss: the cards are small (58 px wide), and the screen is more ordinary.
   - Pick: no, keep as the fallback for a card with many copies.
3. **One color for each box, fixed by its name.** Owner grant: yes (new colors, chosen without the repo's tokens).
   - Gain: the box is known before its name is read. A matching sticker on the real box would carry it to the shelf.
   - Loss: six colors compete a little with card art, and two boxes with close colors are still told apart by name only.
   - Pick: yes.
4. **A tall condensed face (DIN Condensed, on every Mac) for box names, positions and money.** Owner grant: yes (a second face).
   - Gain: large figures fit narrow places and read at arm's length.
   - Loss: two faces on one screen.
   - Pick: yes.
5. **No copy is the main one.** Nothing is selected on arrival. Numbers follow the walking order: box, section, then from the back.
   - Gain: the key is also the order to pick in.
   - Loss: a copy's number changes when a copy before it leaves stock. The real screen should keep the numbers until he leaves the card.
   - Pick: yes.
6. **One press sells, with no question.** The button or its digit. Undo appears in the same box, and `Z` does the same.
   - Gain: one press, and nothing moves.
   - Loss: a stray digit sells a copy. The stamp and the Undo are the guard.
   - Pick: yes.
7. **A sale is recorded at his price and takes one from "up for sale".** Owner grant: yes (this is product behaviour the job does not state).
   - Gain: no form at the box.
   - Loss: a sale in person at another price, or of a copy that is not listed, is recorded wrong. The other choice is a price field on the Undo line.
   - Pick: as drawn.
8. **The reward.** The card lifts out, a stamp with the money lands in its place, a burst leaves it, and the counts turn to the sale color. Reduced motion shows the stamp only.
   - Gain: a slip is seen at once, where the press was.
   - Loss: a little play on a screen used for hours. It lasts under a second.
   - Pick: yes.
9. **The price is on the first screen, and grows in place of the copies.** Open boxes puts it beside the last box. Pick board puts a strip above the rows. The card never moves.
   - Gain: no page to open.
   - Loss: the large price hides the copies until `P` or `Esc`.
   - Pick: yes.
10. **The chart.** Market as a line, low to high as a band, number sold in its own strip below, his sales as diamonds, his price and the lowest other ask as dashed lines, and 7, 30 or 85 days.
    - Gain: all of the data with one scale for each plot.
    - Loss: the lowest-ask line shows on 85 days only, so the short ranges keep their detail.
    - Pick: yes.
11. **Search answers with pictures.** Open boxes shows the prints large across the page. Pick board nests them under the name in the list and previews the highlighted one as the big card.
    - Gain: the print is picked by eye.
    - Loss: the open card leaves the screen (Open boxes) or the list is narrow (Pick board).
    - Pick: the large prints.
12. **The list counts by name, the card counts by print.** The list says 10, the card says 7, and "1 of 3 prints" joins them and opens the prints.
    - Gain: the list stays one row for each name.
    - Loss: two numbers for one card.
    - Pick: as drawn.
13. **A neighbor grows under the pointer.** Nothing else moves.
    - Gain: the check beside the card gets a large picture with no press.
    - Loss: it needs the pointer. Keys do not enlarge a neighbor.
    - Pick: yes.
14. **Two looks, each drawn on purpose.** Dark has neon edges and lit box names on near black. Light has solid box labels on a cool white.
    - Gain: each look is finished.
    - Loss: the glow is strong. It can be turned down without a layout change.
    - Pick: yes.

## Self-critique

⚠️ DEGRADED: single-context (a designer cannot spawn the two assessors). The browser overlay was not run: the guard refuses the server it needs.

Score 29 of 40 on the ten usability heuristics, taken before the fixes below.

Fixed:
- Seven solid buttons were brighter than the card. They now take their box color as an edge.
- The sale counts on the small chart were bare numbers. They now say "sold".
- "3 prints" did not explain the two counts. It now says "1 of 3 prints".
- Neighbors were too small to check. They grow under the pointer.
- The enlarged neighbor left the screen on the top and bottom boxes.
- A sale and an undo now speak to a screen reader, and each group of three says which card is behind and which is in front.
- The bars of the 7-day chart ran past the plot.

Left:
- An Undo is on the copy only. After he opens another card, only `Z` reaches it, and that step is not drawn.
- The detector reports the dark glow. It is asked for by the job.
- The detector reports mostly 4 px spacing. The screen is dense on purpose.

## Questions

1. Which structure goes on: Open boxes (recommended), Pick board, or Open boxes with the board for a card with more than 7 copies?
2. A sale: at his price with no field (recommended), or with a price he can change on the Undo line?
3. The list: one row for each name (recommended), or one row for each print?
