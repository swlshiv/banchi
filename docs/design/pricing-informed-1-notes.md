# pricing-informed-1: the waterline

**Idea.** The price is a line drawn across the card's own 60 days, and that line runs into the price field. Green is where the market met your price. The choices (Rule, Low, Live, Typed) stand on the chart at their own height, so a press on one moves the line. Under it: "Market reached $6.36 on 15 of 60 days".

States: `#s=first`, `one`, `many`, `ready`, `sent`, each with `&t=light` or `&t=dark`.

Keys: arrows move, Enter edits and goes to the next waiting card, R L K X answer a card, − = set copies, H history, Space picture, U undo, Shift-Enter settles a group, Cmd-Enter sends.

At 820 the chart drops under the facts and the Lowest column goes (the chart still marks Low).

**Gives up.** Five or six cards fit a screen, not ten. The per-row tick goes: an answer is what puts a waiting card in the send (today `app/src/Pricing.tsx` `PricingRow` has a tick).

**Three least sure.**
1. Green can read as "it would have sold". The market price is not a sale.
2. Rose is 15% or more in 14 days. Looks Finished is 20% or more under the high of a run of 25% or more, a week old or older. Both cut-offs are mine.
3. The tall row. The picture and the chart set its height.

**Departures.**
1. The top folds to one line. Gone from it: the value line, the Excluded line, the sold-but-not-pulled orders notice, the movers panel (`app/src/PriceMovers.tsx`), Show Every Price, Download File and Refresh Now. Each still needs a home. Departs from: today's `Pricing`. Owner grant: yes
2. The tick is replaced by an answer (Rule, Low, Keep, a typed price or Keep Off). Owner grant: yes
3. The 161 cards with no copy to list fold into one line at the end, out of the dearest-first order. Owner grant: yes
4. Dark is a new palette: near black, cyan for your price, mint for market met, amber for waiting, gold for market money. Owner grant: yes

**Drawn, not from data.** The two refusals in `sent` are invented. In the data file, many rows have live plus copies to add above copies on hand; the page shows the file's figures as they are.
