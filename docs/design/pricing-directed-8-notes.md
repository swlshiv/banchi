# pricing-directed-8: the finished Pricing drawing (directed)

**The idea.** The 95 waiting cards are six walls of whole cards. One press settles a wall, it folds to a thin strip of its cards, and the next wall's head takes the top of the window. A pressed card and the panel under it are one outlined shape, with the seller's price drawn across the market's sixty days. Every tool opens in the page at its press.

**It gives up** density: five or six cards stand in a row, so the 95 take a long scroll and are never one table.

**Least sure**

1. A clicked group press settles cards below the edge that were not seen. Its key first shows the last card and asks again. A click settles at once, because Undo stays on the strip.
2. A settled card keeps its full color. Only its tick and solid underline say that it is settled. Drained art means Kept Off and nothing else.
3. An open far card moves its small chart into the panel and leaves that place blank, so that nothing on the card moves.

**Departures**

1. Hold has a fourth reason, No Reason (`app/src/holds.ts` `WITHHOLD_REASONS` has three). Owner grant: yes
2. Hold's reasons are picked with 1 to 4. Departs from: `app/src/holds.ts` `WITHHOLD_KEYS` (B, K, X). On the open card K already means Keep, and N the new price. Owner grant: yes
3. The sixty days are drawn in the open card, not in a floating card (`app/src/HistoryFloat.tsx`). Owner grant: yes
4. A locked Send says why on the button, not on a line below it (D273, one press sends listings live). Owner grant: yes
5. Not drawn: the one-card price change with its Undo (D273), "Download the file instead" and the take-offs still owed (`app/src/SendCard.tsx`). A port keeps them. Owner grant: yes

**Kept from the app:** Hold opens on Bullish (`app/src/Pricing.tsx` `HoldPanel`), Send Anyway opens the lock, a copy TCGplayer already had is Trimmed, not missing (`app/src/SendCard.tsx` `TrimList`), and a card worth less than the floor lists at the floor, so a lowest price under the floor is offered as At Floor (D99, the floor is the lowest price).

**Rules the drawing follows**

- "Was" is the price listed on TCGplayer and no other. A card with no listed price says New, and a dropped typed price on a listed card says Stays as listed.
- A press that changes many cards answers in one strip with the cards, the count and Undo. A press that settles one card puts Undo in the wall's head. Each stays until the next act.
- Under a row, the panel holds the chart and the choices. The price, the copies and Hold stay in the row.
- The early Send view has one press back, Back to the waiting cards, with Esc.
- The last 7 days decide Climbing, Falling or Level (a move under 2% is Level). Charts light the same 7 days.
- A strip and a preview show whole cards, then one +N.

**At 820** the rail stays. The wall tabs and the other 976 take a second line, walls hold four cards a row, the three far cards drop their charts, Below Low moves onto the art, the open card puts its chart beside its price, strips take two lines, the cards after a send become rows that keep their pictures, and Kept Off is one strip. Rows keep Market, Lowest, To Add and the price.

**For the builder**

- No type is under 13px, so the kit's smaller sizes rise on this page.
- Invented, because the data has none: the send log, the one Removed card and the four that did not arrive.
- An open order's copies are held back on the quiet cards only. The two sample files disagree on the 95.
- Vilemaw, Shurelya's Requiem and one more photo are cut by the camera. The open card says so. Stock photos as Pricing's main view (D301, stock photos are hotlinked) would mend them.
- A press during the reveal scroll finishes the scroll first, so the open shape ends inside the window.
- Abyssal Bloom, Light, Dark and Carnival Midway were looked at. Motion was not.
