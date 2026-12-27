# pricing-directed-5: the table, with his price on the days

Designer kind: directed. Started from pricing-informed-1. Later passes finish this page.

**Idea.** His price is a line across the card's own 60 days that runs into the price field. A proposed price is thin and dashed. A price that will post is solid. The card in hand is large and says Still Climbing or Looks Finished. Every other card is a short row under one set of columns.

States: `#s=first`, `one`, `history`, `typed`, `many`, `ready`, `sent`, `review`, each with `&t=dark` or `&t=light`. At 820 the chart drops under the facts, the Lowest column goes, and the opened card puts its choices two by two.

**Choices.**
1. The row in hand is 296 px and every other row 124 px, so five whole cards show. Gain: less paging. Loss: a waiting picture not in hand is 80 px wide. Under a group receipt the row in hand is 288 px, so the view still ends on a whole row.
2. The hand always moves to the same place under the bars. After the last waiting card the page goes to the top.
3. A group press reads "See N More First" until the last card has been on screen. It leaves out a price that still asks. 22 group presses settle all 95.
4. K keeps the price he typed, and the figure it replaced is named Earlier (or Live). K, R, L, O and Return settle the card in hand and move to the next. A far price that he has just typed asks first, on K as on Return, and the second press keeps it. The No Market group press keeps the live prices and leaves the unlisted card off.
5. One band holds the group name, the column heads and the group press.
6. A price that still asks does not post. Before You Post names it and shows every card that stays back.
7. Before You Post and Nothing Waits show the cards kept off. Nothing Waits also shows the 18 dearest cards going out, whole.
8. A settled group leaves a 132 px strip: cards 90 px wide with name and prices, so four rows stay under it. Gain: the work stays on screen. Loss: the receipt's pictures are small.

**Gives up.** A group of 29 takes five presses before its group press works. The receipt draws only the five largest changes until "+N More". After a post, a card is changed only from the list again.

**Three least sure.**
1. 80 px waiting pictures: two prints with the same art look alike.
2. A price far above every day stands past a torn break, so that distance is not to scale.
3. Still Climbing (15% or more in 14 days) and Looks Finished (20% or more under the high of a 25% run) are cut-offs I chose.

**Departures.**
1. Price history opens in the row, not as a floating card at the price box. Departs from: `app/src/HistoryFloat.tsx`. Owner grant: yes
2. The top line drops the value line, the movers panel (`app/src/PriceMovers.tsx`), Show Every Price, Download File and Refresh Now. Each still needs a home. Owner grant: yes
3. The tick is replaced by an answer (Yours or Live, Rule, Lowest, a typed price, Keep Off). Departs from: `app/src/Pricing.tsx` `PricingRow`. Owner grant: yes
4. Cards with no copy to list fold into one line at the end, out of dearest-first order. Owner grant: yes
5. Dark is a near-black palette with cyan for presses. A posted price line wears the same cyan. Owner grant: yes
6. Reasons jump on Shift 1 to 6, not 1 to 6, because a bare digit types a price. Owner grant: yes
7. After he types a price, K is his, so going back to Live or to Earlier is a press with no key of its own. U undoes the last act. Owner grant: yes

**Not taken from the judges.**
- Six rows at the old picture width: a whole portrait card does not fit. Five rows show.
- The opened card as the normal view: it leaves too few cards on screen. H opens it.
- A small total on the sent screen: the live count stays the large figure, with the send's result under it.
- Folded groups on Nothing Waits: six lines and the wall say the same.
- Which physical copies to leave: the price data holds no box or section.
- Stock art: the data has none.
- AI proposals, theses and a live price change after post: not drawn.

**Left as it was.** Picture width in other rows, how waiting rows differ from the rest, long names in the row in hand, the price line behind a tag, the failed card's narrow column, the bare-digit keys, the small Largest Single Change picture and the light look.

**Not from data.** The two refusals in `sent` are invented. Which photos are cut was judged by eye. Only Moonfall has day-by-day sales, so other opened cards draw no volume bars.
