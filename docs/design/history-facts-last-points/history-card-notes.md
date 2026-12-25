# Price history card: the last price, and the day of Market

Mockup: `history-card.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/HistoryFloat.tsx` `HistoryFloat`, `pickRange`, `latestMarketDay`; `app/src/ProductHistory.tsx`
`ProductChart`; `app/src/PriceFacts.tsx` `marketDay`; `server/pipeline_routes.py` `do_price_facts`.

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820. States: `old`, `saved-day`, `all`.
The line under each pair measures the card while it reads and in the state.

1. **No market price in the last 90 days: the chart keeps its frame, the asking line and the suggestion.** The date
   ticks are the 90-day window. The price ticks come from the asking price and the suggestion. His sales inside the
   window are drawn as today. Gain: the legend's marks are on the chart. Loss: a chart with no market line. Pick: this.
   `ProductChart` takes its dates from the points, so it needs the window's two ends from `HistoryFloat`.
   With no asking price, no suggestion and no sale, the words stand alone, centered.
2. **The marks sit on the lower 45% of the plot, and the words sit above them.** Gain: no line crosses a word.
   Loss: the price steps are closer together. Pick: this. Where a capped card leaves the chart box under 90px, draw the
   words alone.
3. **The words: "No price history in the last 90 days. The newest price in the history is from Aug 3, 2026."** They say
   "history" because Market under the chart can be a newer saved reading, and "no price" would then be false.
   The day is the newest point with a market price in **any** range of the answer. Today `latestMarketDay` reads one
   range only, and that one can be empty while a longer one has points. Where no range has one, draw the first
   sentence alone. Gain: true, and it gives the day. Loss: two lines of text on a chart. Pick: this.
4. **The legend does not change.** Removing an entry would wrap the legend another way and move the card. Gain:
   nothing moves. Loss: "Market" is named with no line, and the words say why. Pick: this.
5. **A saved reading shows its day under Market.** The day is the reading's own read time, the facts' `at`, which is
   the time the product sheet's "Read …" line gives. `marketDay` answers null here on purpose, because the sheet
   already says that line, so the card adds the day and `marketDay` does not change. Gain: the person sees why the
   chart can end on another price. Loss: today's day shows on a reading made today. Pick: this.
   Not picked: showing the newer live figure as Market. `market_now` is the figure that Sales compares against, and
   the card would then disagree with Sales.
6. **Below 1100px the Market day sits against its price** (`.hfloat-day` moves up by `--bn-1` and keeps the space
   under it). Gain: it no longer reads as the date of "Lowest, shipped" (filed in this lane's brief). The card keeps
   its height. Loss: none found. Pick: this.
