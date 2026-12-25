# Open card: blind designer 1, finished by a directed designer

Page: `open-card-blind-1.html`. Drawn first by a blind designer, then finished by a directed designer with one direction: finish the page that stands and keep its idea. Neither read the app. Desktop width, 1440 by 900, light and dark. Every figure and name is invented.

Addresses: `#s=first|sold|price|search&t=light|dark`. Add `&c=board` for Pick board, `&k=vael-plain|vael-promo|valley` for another print or card, `&q=wh` for what is typed. Each concept's root is `#concept-boxes` or `#concept-board`. The top bar hides a concept with its cross.

At 820 the page folds to one column: search on top, then the card at half width beside its figures, then each box with its copies one under another, then the price. Not drawn.

Keys: `1` to `7` sell that copy, arrows walk the copies, `Enter` presses, `Z` undoes the last sale of the open card, `B` and `F` show the card behind or in front of the current copy large, `P` opens and closes the price, the left and right arrows read the price one day at a time (`Shift` for seven days), `/` finds, `Esc` goes back.

## Choices

1. **Open boxes (bold).** Each box that holds the card is drawn as a box: its name on the back end, a tab for each section, the section as a row of card edges, and each copy pulled up between its two neighbors. A box alone in its row takes the whole width.
   - Gain: the screen matches what the hand does. Two copies in one section share one row, so one reach is seen.
   - Loss: it is made for up to 7 copies. The page draws no more than that and says so.
   - Pick: yes.
2. **Pick board.** One row for each copy, in the same order, with box, section and position in large type, and the three cards in their left-to-right order.
   - Gain: it scans as a list and every Sold button is in one column.
   - Loss: the screen is more ordinary and the neighbors are 62 px wide.
   - Pick: no, keep as the fallback for a card with many copies.
3. **The two neighbors are the large pictures, the copy is the small one.** The copy is already large on the left, so here it only marks the slot. Neighbors are 92 px wide with 13 px names.
   - Gain: the check beside the card is made by eye with no press.
   - Loss: the copy's own photo is small. Its large form is the card on the left.
   - Pick: yes.
4. **A neighbor shows large beside its copy.** Point at it, click it, or press `B` or `F`. The large picture stands on the neighbor's own side and stays inside the window.
   - Gain: the copy, its position and its button stay in sight.
   - Loss: it covers the next group while it shows.
   - Pick: yes.
5. **One color for each box, fixed by its name.** Owner grant: yes (new colors, chosen without the repo's tokens). A fall in price has its own red.
   - Gain: the box is known before its name is read. A matching sticker on the real box would carry it to the shelf.
   - Loss: six colors compete a little with card art, and one box color is close to the red of a fall.
   - Pick: yes.
6. **A tall condensed face (DIN Condensed, on every Mac) for box names, sections, positions and money.** Owner grant: yes (a second face).
   - Gain: large figures fit narrow places and read at arm's length.
   - Loss: two faces on one screen.
   - Pick: yes.
7. **A foil or promo mark is on the picture itself.** A sheen and a corner badge. Each print has its own picture.
   - Gain: the print is told apart by eye.
   - Loss: the sheen changes the color of a real photo a little.
   - Pick: yes.
8. **No copy is the main one.** Nothing is selected on arrival. Numbers follow the walking order: box, section, then from the back.
   - Gain: the key is also the order to pick in.
   - Loss: the real screen should keep the numbers until the card is left, so a number never moves under the finger.
   - Pick: yes.
9. **One press sells, with no question.** The button or its digit. Undo appears in the same place, and `Z` does the same. A second click in the first 600 ms does nothing.
   - Gain: one press, and nothing moves.
   - Loss: a stray digit sells a copy. The stamp and the Undo are the guard.
   - Pick: yes.
10. **A sale is recorded at the asking price and takes one from "up for sale".** Owner grant: yes (product behaviour the job does not state).
    - Gain: no form at the box.
    - Loss: a sale in person at another price, or of a copy that is not listed, is recorded wrong. The other choice is a price field on the Undo line.
    - Pick: as drawn.
11. **The reward.** The picture lifts out of its slot and is gone, the slot stays empty, a stamp with the money lands on it, a burst leaves it, and the counts turn to the sale color. Reduced motion shows the stamp only.
    - Gain: the card is seen to leave, where the press was.
    - Loss: a little play on a screen used for hours. It lasts under a second.
    - Pick: yes.
12. **The history keeps a row for today.** It is empty until a sale.
    - Gain: a sale moves no past day.
    - Loss: one row of space on a day with no sale.
    - Pick: yes.
13. **The price is on the first screen, and grows in place of the copies.** The card never moves. With one box or two rows of boxes, the chart takes the room below.
    - Gain: no page to open.
    - Loss: the large price hides the copies until `P` or `Esc`.
    - Pick: yes.
14. **The chart.** Market as a line, low to high as a band, number sold in its own strip with the seller's part in the sale color, sales as diamonds, and 7, 30 or 85 days. The asking price and the lowest other ask are marks at today's edge, not lines across past days.
    - Gain: today's prices cannot be read as past prices.
    - Loss: the eye carries today's price across the plot by itself.
    - Pick: yes.
15. **Search answers with pictures.** Open boxes shows the prints large across the page, with other matches under them. A card with one print also lists where its copies stand. Pick board nests the prints under the name and previews the highlighted one as the big card.
    - Gain: the print is picked by eye.
    - Loss: the open card leaves the screen (Open boxes) or the list is narrow (Pick board).
    - Pick: the large prints.
16. **The list counts by name, the card counts by print.** The list says 10, the card says 7, and "1 of 3 prints" joins them and opens the prints.
    - Gain: the list stays one row for each name.
    - Loss: two numbers for one card.
    - Pick: as drawn.
17. **Two looks, each drawn on purpose.** Dark has neon edges and lit box names on near black. Light has solid box labels on a cool white.
    - Gain: each look is finished.
    - Loss: the glow is strong. It can be turned down with no layout change.
    - Pick: yes.

## What the sample draws

Vael, Tide Warden (three prints) and Valley Shrike are written by hand. Each other card with 7 copies or fewer gets copies, neighbors and a price history made from its name, so each choice in the list and the search opens that card. A card with more than 7 copies opens with its figures and price, and a note in place of its boxes. The list holds 55 names of about 900, and scrolls.

## Self-critique

DEGRADED: single-context (a designer cannot spawn the two assessors). The browser overlay was not run: the guard refuses the server it needs. The repo's product and design files were not read, so the critique's context step was skipped.

Score 32 of 40 on the ten usability heuristics. Error prevention (a stray digit sells) and help (key hints only) score lowest.

The detector's findings:
- Dashed stem drawn as repeating stripes: fixed, it is a dashed border.
- Dark glow: left, the job asks for neon.
- Mostly 4 px spacing: left, the screen is dense on purpose.

Left:
- More than 7 copies of one card need a wrap or a scroll that is not drawn.
- An Undo is on the copy only. After another card is opened, going back to the first shows it again.
- Judged with stand-in pictures before the push, and with sample photos after it.

## Questions

1. Which structure goes on: Open boxes (recommended), Pick board, or Open boxes with the board for a card with more than 7 copies?
2. A sale: at the asking price with no field (recommended), or with a price that can be changed on the Undo line?
3. The list: one row for each name (recommended), or one row for each print?
