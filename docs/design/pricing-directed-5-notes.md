# pricing-directed-5: the table, with his price on the days

Designer kind: directed. Started from pricing-informed-1. A second pass finished this page.

**Idea.** His price is a line across the card's own 60 days that runs into the price field. A proposed price is thin and dashed. A price that will post is solid and heavy. Days the market met it are filled. The days are the heaviest mark on a waiting row, and the card in hand says Still Climbing or Looks Finished large.

States: `#s=first`, `one`, `history`, `typed`, `many`, `ready`, `sent`, `review`, each with `&t=dark` or `&t=light`. `history` opens Moonfall, the one card with day-by-day sales and his own sales in the data.

At 820 the chart drops under the facts, the Lowest column goes and the opened row stacks.

**Choices.**
1. Waiting rows are 254 px, so three cards fill a screen and the picture is 174 px wide. Rows that need nothing are 127 px. Gain: the card is known by eye. Loss: 95 waiting cards make a long list.
2. Choices, the sentence and History stand only on the row in hand. H opens it in place with four presses.
3. A group press reads "See N More First" until the last card has been on screen. It takes every card that waits there except a price that still asks, which stays in hand with its Earlier figure.
4. The receipt stands right above the next group. It counts only what the press did and names apart a price he typed there. It draws the seven largest changes large, and "+N More" draws the rest.
5. Post with cards still waiting shows the six lines and the cards that stay back. Only Command Enter or the Post button posts.
6. A copy the camera cut is named as cut. Where the data holds a whole copy of the same print (Moonfall), that one is drawn.

**Gives up.** Rows on screen: three waiting cards, or six quiet ones. The receipt no longer shows every card at once. After a post, a card is changed only from the list again.

**Three least sure.**
1. A price far above every day stands past a torn break, so that distance is not to scale.
2. "See N More First" takes ten presses before Raise All 29.
3. Still Climbing (15% or more in 14 days) and Looks Finished (20% or more under the high of a 25% run) are cut-offs I chose.

**Departures.**
1. Price history opens in the row, not as a floating card at the price box. Departs from: `app/src/HistoryFloat.tsx`. Owner grant: yes
2. The top line drops the value line, the movers panel (`app/src/PriceMovers.tsx`), Show Every Price, Download File and Refresh Now. Each still needs a home. Owner grant: yes
3. The tick is replaced by an answer (Yours or Live, Rule, Lowest, a typed price, Keep Off). Departs from: `app/src/Pricing.tsx` `PricingRow`. Owner grant: yes
4. Cards with no copy to list fold into one line at the end, out of dearest-first order. Owner grant: yes
5. Dark is a new near-black palette with cyan for presses. A posted price line wears the same cyan, and a press on it opens the field. Owner grant: yes
6. Reasons jump on Shift 1 to 6, not 1 to 6, because a bare digit types a price. Owner grant: yes

**Not from data.** The two refusals in `sent` are invented. Which photos are cut was judged by eye. Other opened cards show the market and the 30-day sales count, with no volume bars.
