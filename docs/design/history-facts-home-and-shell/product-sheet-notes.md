# Product sheet: nothing to draw

Mockup: `product-sheet.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/ProductHistory.tsx` `ProductSheet`, `HistoryBody`, `useProductHistory`, `usePrintings`;
`app/src/PriceFacts.tsx` `PriceFactsBlock`.

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820. The sheet is 420px at both.
States: `facts-unread`, `facts-failed`, `facts-none`, `history-failed`, `history-unmatched`, `history-none`,
`history-saved`, `sales-failed`, `printings-failed`, `all`.

1. **A state sits over the loading frame.** A failed, refused or empty read takes the size the part has while it reads.
   An empty sentence sits over its own section's body. History: the loading and failed area keeps a 10rem floor.
   Gain: nothing moves. Loss: a short message leaves blank room. Pick: this.
2. **Price facts failed: "Prices and sales could not be read."** with Try Again (`FailureNotice`). The headings and the
   dashes stay, and the notice sits in the sales body, the one slot tall enough for it. A refusal has no Try Again.
   Gain: today's bare notice has no way to read again. Loss: the notice is not at the top. Pick: this, over a notice
   on an empty block, which leaves most of the sheet blank.
3. **A store that cannot be read is a failure, not "not read yet".** `server/pipeline_routes.py` `do_price_facts`
   answers with empty values when the store read fails, and `pipeline/pricerefresh.py` `read_trends` answers `{}` when
   its file cannot be read. Both must reach the screen as a failure, or the three "not read" sentences stay false.
4. **Read with no sale: "No copy sold in the last 30 days."** Today it says no sales history is saved and sends the
   person to Pricing. The server must say that the card's sales history was read (today `through` is empty both ways).
   Gain: true, and no useless errand. Loss: one new field. Pick: this.
5. **History failed: "Price history could not be read."** with Try Again. No match: "Banchi could not match this card to
   a price listing.", no Try Again. A card with no catalogue: "This card has no price history.", no Try Again (not
   drawn). The server's words sit behind "What the server said". For `history_unresolved` the server must send plain
   words: today it sends the reader's own (`tcgcsv`, "committed exports"). The "What You Got" block takes the same
   notice when its own read fails.
6. **No sale on record:** "No sales are on record for this card." and "No prices in this period." Today: "This product
   has never been recorded to sell over the ranges read here." and "No priced buckets in this range."
7. **Saved history says "Read from the saved archive."** Today it adds that the market site could not be reached, though
   it was never asked. `app/tests/product-history.spec.ts` pins the old sentence.
8. **The start date reads "May 1, 2026"** through `app/src/dates.ts` `dayDate`.
9. **Failed orders no longer hide the history.** The chart, printings and ranges draw. The legend's "Your sale" entry
   becomes "Your sales could not be read" with Try Again, and "Sales older than this history" is left out.
   Gain: the history stays. Loss: the legend is a quiet place. Pick: this.
10. **Failed printings search: "Other printings could not be read", Try Again,** in the 20px gap under the product's
    name. Gain: it moves nothing, and a card with one printing still draws nothing. Loss: the line is tight between the
    pills and the next sentence. Pick: this.

## Words only, not drawn

- `#/product` with nothing chosen: "Search for a card to see its history." (today "Enter a SKU to see its history.").
- The sheet closes when the route changes (`app/src/App.tsx`, the path effect calls `closeSheet`); a query change on the
  same screen keeps it. "Refresh now on Pricing" closes it too, even with Pricing already under it, where the route does
  not change. No new state.
