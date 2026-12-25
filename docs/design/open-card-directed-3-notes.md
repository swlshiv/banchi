# Open card, directed 3: Neon Night

**Idea.** Seven equal lanes, one per copy. Each reads as the hand works: photo, box, section, a very large card number, the section drawn as its card edges from back to front, the two neighbors with the card mark between them, Mark Sold. The logo bracket frames the name of the card in hand. Each color has one job.

**Gives up.** One very large card picture (a press or Z enlarges, arrows step the copies). The full menu. Price history at a glance over the price: it now takes a press.

**Least sure**

1. Keys 1 to 7 mark that copy sold in one press. U undoes. A stray digit sells a card.
2. Seven across. An eighth copy starts a second row, so a card with 40 copies scrolls a long way.
3. The open price history pushes the lanes down. Photo, box and number stay in view at 900 high; Mark Sold drops below the fold, and the digit keys still work.

**Departures**

1. Departs from: the type in `tokens.css`. Names are Avenir Next Condensed, figures DIN Condensed (both on the Mac, tabular digits). `Owner grant: yes`
2. Departs from: ink for money in light. Money is the app's cash green there, on figures, the market line and Mark Sold. `Owner grant: yes`
3. Departs from: the price history that surfaces by itself at the price. It opens on a press or P, under the header, and pushes down. `Owner grant: yes`
4. Departs from: Carnival Midway's gold accent. The way through the app is teal there, so gold means money only. `Owner grant: yes`
5. Departs from: the two themes' colored menu groups, `--bn-danger` and the live color. One menu color; wrong is magenta; live is orange. `Owner grant: yes`
6. Departs from: D288, icons for Retire and Move. Both are quiet words. `Owner grant: yes`
7. Departs from: today's header counts. Captured and Sold move into Details (D), on the foot line. `Owner grant: yes`

**Kept.** The sale's bills, and their reverse on Undo. The U cap only on the newest sale (`app/src/Inventory.tsx` `undoKeyOn`). The box and section tree, collapsed under the list. A sold copy holds its lane with Undo; later numbers in its section count down and show what they were. The app's left and right arrows step to the next card and open it (`app/src/App.tsx` `INVENTORY_KEYS`): the sample has one card's copies, so here they move a dashed cursor and Enter opens.

**At 820:** the list is 264px, the header's chart takes its own line, and copies wrap three to a row.

**The language**

1. Type: 64 card name, 58 money, 68 card number, 46 count, 19 box, 15 list name, 13 body, 11 to 12 label.
2. Spaces: 4, 8, 12, 16, 20, 24. Lanes 12 apart. Targets 48 high, quiet words 28.
3. Buttons: money (money-color edge, cash mark, word, key; tinted in light), way (way-color edge, for Undo), quiet word. No solid fill.
4. Color: way = cyan or teal (indigo in light), money = gold (green in light), live = orange, wrong = magenta (crimson in light).
5. Figure: condensed, large, no box; a small Title Case label beside or under it; money in columns, right-aligned; a name is never cut.
6. Chart: market line in money color, your sales as diamonds with prices clear of the line, your price dashed in the live color, labelled axes. The large one adds the low to high band and marks a day above the scale.
7. Chosen: a tinted row with a way-color edge and a soft bloom. The cursor is a dashed edge with the Enter key. Never a one-side border.
8. In hand: the logo's two bracket arms around the name, once per screen.
9. Photo: 2:3, whole, never cropped. The dearest tenth of foils get a thin foil edge and one glimmer.
10. Depth: dark is near black with the theme's low glows and no panels; light keeps its white panel.
