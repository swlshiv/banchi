# Pricing, directed 2: the chart steers the list

**Idea.** Every price that will change is one point: market value across (log), change in dollars up and down. New cards, which have no change, sit in a lane under it on the same value axis. You drag two edges. The cards past them are the rows you answer, one key each.

**Keys.** `[` `]` move both edges. `↑` `↓` change row. `1` to `4` and `K` answer the opened card, else the current row. `+` `-` set Add. `Enter` opens, `←` `→` walk the waiting cards. `W` `N` `R` `F` `T` `O` press a count. `/` search, `S` filters, `Esc` backs out, `U` undo, `⌘ ↵` post. A drag on empty chart boxes a group.

**At 820** the rows keep Card, Market, Lowest, Add, Change and Price (after a post, Keep Off or Post Again replaces Add), the opened card stacks its choices under its chart, and the bar drops its key caps.

**Gives up.** The chart takes 376 px, so four whole rows show at 900 high. The group box needs a mouse. Cheap cards crowd into one band that only a box, a search or a filter picks apart.

## Choices, each with its pick

1. **Edges in dollars, starting at $0.25 each way.** Gain: a 40% fall on a 30 cent card stays quiet. Loss: no percent view. Pick: dollars.
2. **The reason is printed on the row, with the distance from market.** Gain: no press to learn why. Loss: one more line a row. Pick: keep.
3. **Key 1 takes the price in the row.** It is called Rule only when it is 15% over market. Gain: the word is true. Loss: the first choice changes its name by card. Pick: keep.
4. **The next waiting card opens under its own row.** Gain: you keep your place. Loss: the page scrolls, and the chart leaves the view. Pick: keep.
5. **The bar counts cards, waiting ones included.** Gain: a press lists what the count says. Loss: one card can sit in two counts. The Post button alone counts copies.
6. **No Undo after a post.** A posted price is changed by posting again. Loss: no one-press way back.
7. **Card art on the far points; preview on hover.** Gain: outliers have a face. Loss: some cover. Pick: keep (Options hides art, preview).
8. **Rose and Past Peak** (a 60-day high at least 35% over market), and **history at the price field**. Pick: keep (Options).

## Least sure of

- **The order.** Cards past your edges lead, then those that wait at any edge, each by dollars at stake. One list by dollars alone may be better.
- **The diamonds.** A second shape for "waits whatever the edges say" may read as noise.
- **The chart's height.** It gives art and labels room and costs rows.

## Departures

- The edges replace "Up Since You Listed" and "Down Since You Listed" as the reason a row waits. `Owner grant: yes`
- The chart stands above the list, so the list does not start at the top of the page. `Owner grant: yes`
- A row prints its reason. An earlier ruling on a color mockup put reason lines on hover. `Owner grant: yes`
- Search and Filters act on every card, not only inside the count you pressed. `Owner grant: yes`
- The press says "Post", a name still waiting for your pick. `Owner grant: yes`
- Light mode adds one color, violet, for New. `Owner grant: yes`

## What the sample cannot show

- On 483 of 1,071 sample rows, Live plus Add is more than On Hand (one card: 1 on hand, Add 148). After a post, Live can pass On Hand. The product must cap Add at the copies not yet live.
- Daily sales and your own sales exist for one card only (Moonfall, `#s=history`).
- The three refusals after posting are made-up outcomes.
- `#s=ask` shows the one-time question for a price far from market.
