# Product page: the day of the last price, and a failed read of the orders

Mockup: `product-page.html` in this folder. Designer kind: informed. It opens from disk with no server. The sheet
draws the same body.
Source read: `app/src/ProductHistory.tsx` `HistoryBody`, `RangeSection`, `ProductChart`; `app/src/kit/index.tsx`
`Notice`, `UnreadLine`; `server/pipeline_routes.py` `do_product_history`.

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820. States: `old`,
`orders-failed`, `all`.

1. **A range with no price gives the day of the last one:** "No price history in this period. The newest price in the
   history is from Aug 3, 2026." The words sit where "No prices in this period." sits, in the same 160px. The day is read as the
   history card reads it (`history-card-notes.md` item 3). Where no range has a price, today's sentence stays.
   Gain: the person learns how old the data is. Loss: none found. Pick: this.
2. **No asking line or suggestion is added to the page.** `RangeSection` passes neither to `ProductChart` today, and
   the lane keeps what stands. Gain: no new part. Loss: none found. Pick: this.
3. **A failed read of the orders never says "No sales are on record".** The same notice says "Your sales could not be
   read" with Try Again (`UnreadLine` inside a `Notice` of tone `warn`), when the history says never sold, the facts show no sale and
   the orders read failed. That case has no range, so it has no chart and no legend, and this is the only Try Again.
   Gain: true, with a way to read again, and a failure does not look like a fact. Loss: it does not show the server's words. Pick: this.
4. **The box keeps one height** (43.5px at both sizes). The line takes the notice's text size, and the press takes no
   40px floor in the layout; `UnreadLine` already draws its 40px hit area under a thumb. So the retry's busy ring,
   the failure and the sentence after a good read move nothing. Pick: this, over `FailureNotice`, which is taller.
5. **A card whose history has ranges is unchanged.** Its legend already says "Your sales could not be read".

## Not drawn

- The prices and sales block above the name. "No copy sold in the last 30 days." comes from the saved market history,
  not from the orders read, so it stays.
- The sentence does not look at his own sales when the orders read succeeds. That is today's behavior and is not part
  of this state. A builder who lists those sales must keep this slot's height.
