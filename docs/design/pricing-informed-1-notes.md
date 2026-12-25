# pricing-informed-1: the waterline

Designer kind: informed.

**Idea.** Your price is a line drawn across the card's own 60 days, and that line runs into the price field. Green is where the market met your price. The choices stand on the chart at their own height, so a press on one moves the line.

States: `#s=first`, `one`, `many`, `ready`, `sent`, each with `&t=light` or `&t=dark`.

Keys: arrows move, Enter edits and goes to the next waiting card, R L K X answer a card, − = set copies, H history, Space picture, U undo, Shift-Enter settles a group, Cmd-Enter sends.

At 820 the chart drops under the facts, the Lowest column goes (the chart still marks Low) and the open card's choices go under its chart.

**Gives up.** Five or six cards fit a screen, not ten. A sent card cannot be repriced until Back to the List.

**Choices.**
1. The chart is scaled to the market alone, so it never moves. A price off the scale is pinned to the top or bottom edge, dotted, with ▲ or ▼ on its figure. Loss: the distance to a far price is not to scale.
2. On Hand, Live and Add are named once, as column heads. Add is a plain 0 where no other copy can go up.
3. The answer to a press (what a group did, Undo) stands in the line under the heads, which stays at the top. No toast covers a row.
4. Low and Live are their own sources. Typed counts only a price you keyed.
5. After a send the rows are records: the new Live figure, no steppers, no choices. A refused card keeps one press. A card with no such printing stays out of the next send.

**Three least sure.**
1. Add is at most On Hand − Live − Kept Off. The data file asks for more on 526 rows, so this page has 672 copies ready where the file says 1,355. Switcheroo still reads Live 14, On Hand 7: that is the file.
2. Green can read as "it would have sold". The market price is not a sale.
3. Climbing is 15% or more in 14 days. Looks Finished is 20% or more under the high of a run of 25% or more, a week old or older. Both cut-offs are mine, and both count only cards on hand or live.

**Departures.**
1. The top folds to one line. Gone from it: the value line, the Excluded line, the sold-but-not-pulled orders notice, the movers panel (`app/src/PriceMovers.tsx`), Show Every Price, Download File and Refresh Now. Each still needs a home. Departs from: today's `Pricing`. Owner grant: yes
2. The tick is replaced by an answer (Rule, Low, Live, a typed price or Keep Off). Departs from: `app/src/Pricing.tsx` `PricingRow`. Owner grant: yes
3. The 161 cards with no copy to list fold into one line at the end, out of the dearest-first order. Owner grant: yes
4. Dark is a new palette: near black, cyan for your price, mint for market met, amber for waiting, gold for market money. Owner grant: yes

**Drawn, not from data.** In `sent`, the two refusals are invented, and one unsold card is kept off so that a takedown shows.
