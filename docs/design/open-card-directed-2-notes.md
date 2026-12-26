# Open card, directed: Trading Desk

`open-card-directed-2.html`. States `#s=first`, `sold`, `price`, `search`, each with `&t=light` or `&t=dark`.

**Idea.** The open card is a desk for one position. The card hangs on a wall with its quote and his fills. The tape is on top: day range, market, his sales, his price as a line. Under it every copy is one row, and the row is a slice of its box: back neighbor, ruler, front neighbor. Press 1 to 7 to sell that row. The money flies into the chart and lands as his newest sale.

**Keys** the drawing adds: `[` and `]` read the chart a day at a time, `W` swaps 30 and 85 days, `T` opens Price View, `N` swaps light and dark. Pointing at a copy photo, or walking the rows with the arrows, opens it large under the quote. The card stays on the wall.

**At 820:** the wall folds away, the list drops On Hand and its pictures, the rows drop neighbor pictures and the box strip.

**Gives up:** today's box and section tree at the left, the Details block and Wrong Card? (departure 5).

**Departures**
1. The left column lists cards, not boxes and sections. Box browsing stays in Map. `Owner grant: yes`
2. His price can be typed (P) or dragged here, and reads Not Live Yet until it is posted. Today that is done on Pricing. `Owner grant: yes`
3. The wall shows the card's art at rest. The app would use stock art. This demo has none, so a sold copy's capture, squared up, stands in. `Owner grant: yes`
4. Move and Retire are words under Mark Sold, not the two icons of today. `Owner grant: yes`
5. Wrong Card? and the Details block are not drawn. `Owner grant: yes`

**Least sure**
1. A sold row keeps its slot as Sold, the price and Undo, so no other row moves. Only the newest sale wears U. Sold copies are hidden on the next visit.
2. Digits sell at once. It is the fastest way, and one stray key sells a card (U takes it back). Past nine copies, use the arrows and Enter, and the page scrolls.
3. Price View trades the rows for one column per copy, where the ruler is short and neighbor names wrap. The large look there covers part of the chart while it is open.

**The language, for Pricing, Orders and Home**
1. Type: 11 labels, 13 rows, 15 box names, 19 quote figures, 27 to 30 the one figure that matters. Manrope names a card, Inter says words.
2. Figures: JetBrains Mono, tabular, right-aligned, two decimals, the unit once per column.
3. Labels: small caps, only over a column or a figure.
4. Space: 4, 8, 12, 16. Rows 36 (list), 66 (a copy). No boxes: 1px lines, and one ink line under a table head.
5. Buttons: Act (outline in the accent, key inside, fills when armed), Undo (filled for the newest, outline for older), Minor (a word, its key on the row it acts on), Toggle (inverted when on).
6. Color: the accent means press it. Green and red mean up and down only, always with a sign or arrow. His sales are ink on light, gold on dark.
7. Chart: range bars by day, market as one line, sales a day under it, his sales as diamonds, his price dashed, grid figures left, values tagged right. The scale holds every line.
8. Selected: the inverted row. Pointed at: a pale accent wash.
9. Photo: whole, never cropped. On the wall an 8px mat, one deep shadow, and in dark a glow that stays on the wall. A larger look has one fixed place.
10. Dark: near black, the Abyssal Bloom cyan for presses, its green and pink for up and down, glow only on what is armed.
