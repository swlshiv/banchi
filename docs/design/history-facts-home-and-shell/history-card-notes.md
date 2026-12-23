# Price history card: nothing to draw

Mockup: `history-card.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/HistoryFloat.tsx` `HistoryFloat`, `app/src/ProductHistory.tsx` `ProductChart`, `app/src/Pricing.tsx` `PricingFloat`.

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`. The browser width gives the size (1440 or 820).
States: `unread`, `prices-failed`, `history-failed`, `none`, `sales-failed`, `range`, `all`.
The line under each pair measures the card while it reads and in the state. Every state reads "Nothing moves".

1. **A price never read says "not read yet".** The three listing cells say it when the server answers with no prices.
   "not carried" stays only for a reading that lacks that one price.
   Gain: the card no longer says TCGplayer does not carry a price that nobody read. Loss: none found. Pick: this.
   No Try Again, because a second read of the same saved reading changes nothing.
2. **A failed read is said on the heading line, with Try Again.** "Listing prices could not be read" or "Your sales could
   not be read", at the right of "Last 90 days". The three listing cells show a dash. If both fail, one line:
   "Couldn’t read prices and sales", the shorter words that fit beside the heading.
   Gain: the line is empty today, so the card keeps its height at both widths, and one press sits in one place.
   Loss: it is small type, quieter than a notice. Pick: this. A full notice would grow the card.
   The press is the kit's text button (`.bn-filtercount-clear`). It needs a 40px hit area on a coarse pointer, drawn as
   `.bn-icon-btn::before` draws it.
3. **A failed history read sits in the chart box.** `FailureNotice` compact, title "Price history could not be read.",
   Try Again, the server's words behind "What the server said". A refusal draws no Try Again.
   Gain: the box keeps its size. Loss: the legend stays above an empty box. Pick: this.
   The chart box clips today (`.hfloat-chart`, `overflow: hidden`). In the failed state it must not, or the opened
   server text is cut off.
4. **No history exists: "No sales are on record for this card."** Today: "No price history has been read for this card
   yet." The history route always reads, the saved archive first and then the live source
   (`server/pipeline_routes.py` `do_product_history`), so an empty answer means none exists, not "not read".
   Gain: true. Loss: none found. Pick: this.
5. **The heading and the legend name the range that is drawn.** "Last 90 days, each 3 days", "Last 30 days, each day",
   "Last year, each week", from the drawn range's span and `width_days`. The mockup draws "Last 30 days, each day".
   Departs from: `HistoryFloat`, which prints "Last 90 days" and "each week" for every range. Not blocking.
6. **Try Again in focus mode takes no focus.** A card opened by a price field leaves Tab to the next price (spec
   `docs/specs/pricing-suggest.md` section 9c). The new press is out of the tab order there, like Close, and in the tab
   order when the history door opened the card. Gain: Tab still walks the prices. Loss: a keyboard user retries by
   opening the card from its door. Pick: this.
7. **A failed read is not kept.** `app/src/server.ts` `getFloatPriceFacts` and `getFloatHistory` keep answers per SKU.
   Try Again must reach the server.

## Not drawn

- With no room above or below its row, the card takes the larger side's height instead of covering its row or the send
  bar (`HistoryFloat` `move`). Only the chart box gives up height, down to 48px. Where even that does not fit, the chart
  and its legend are left out, and the four prices and "Full History" stay. Nothing on the card is drawn over or cut off.
  It is a placement, not a state of the card.
- The note on the heading line stays outside the `h3`, so the heading reads as the range alone.
