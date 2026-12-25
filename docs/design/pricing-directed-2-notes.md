# Pricing, directed 2: the chart steers the list

**Idea.** Every price that will change is one point: market value across (log), change in dollars up and down. New cards, which have no change, sit in a lane under it on the same value axis. You drag two edges; what is past them waits for you, and the rows below are those cards. The biggest movers are drawn as their own card art.

Keys: `[` `]` move both edges, `1` to `4` and `K` answer a card, arrows walk the waiting cards, `U` undo, `⌘ ↵` post. A drag on empty chart boxes a group.

**At 820** the rows keep Card, Market, Lowest, Add, Change and Price, the opened card stacks its choices under its chart, and the bar shortens.

**Gives up.** About 390 px of the first view goes to the chart, so four rows show. The group box needs a mouse. Cheap cards crowd into one band that only a box or a list can pick apart.

## Choices, each with its pick

1. **Edges in dollars, not percent.** Gain: a 40% fall on a 30 cent card stays quiet. Loss: no percent view. Pick: dollars.
2. **Start at plus and minus $0.25.** Gain: 95 wait, the same 95 as today. Loss: 34 of them wait for a reason no edge can settle, drawn as diamonds. Pick: keep.
3. **Card art on the far points.** Gain: you know the outliers without a press. Loss: some crowding. Pick: keep (Options hides it).
4. **Card preview on hover.** Gain: a point names itself. Loss: covers part of the chart. Pick: keep (Options).
5. **Rose and Past Peak.** Past Peak is a 60-day high at least 35% over today's market. Gain: hold against sell at a press. Loss: two more words. Pick: keep (Options).
6. **History at the price field.** Gain: no press to see the trend. Loss: covers the rows above. Pick: keep (Options).

## Least sure of

- **The diamonds.** A second shape for "waits whatever the edges say" may read as noise.
- **The bar's units.** New and Kept Off count copies; Rises, Falls and Typed count cards. Rises reads 0 on arrival because every rise waits.
- **A small fall since listing still waits** at the start, so that the count stays 95. Letting the edges release it gives 83.

## Departures

- The edges replace "Up Since You Listed" and "Down Since You Listed" as the reason a row waits. `Owner grant: yes`
- The chart stands above the list, so the list does not start at the top of the page. `Owner grant: yes`
- The press says "Post", a name still waiting for your pick. `Owner grant: yes`
- Light mode adds one color, violet, for New. `Owner grant: yes`

## What the sample cannot show

- Daily sales and your own sales exist for one card only (Moonfall, `#s=history`). Its history ends Nov 14.
- The three refusals after posting are made-up outcomes.
- `#s=ask` shows the one-time question for a price far from market.
