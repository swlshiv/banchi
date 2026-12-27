# A card the rule cannot price stays behind: design notes

Designer kind: informed. Page: `pricing.html`. Sizes 1440 and 820, four themes. Deep links: `#s=row`, `#s=bar`,
`#s=headline`, each with `&t=light|dark|abyssal-bloom|carnival-midway`; `#check=1` prints the movement measure.
One version per state was ordered, so the state switch stands where a press that hides an option would.

No item needs an owner grant.

## What the builder must know first

Before the fix every price field was empty under a custom rule, because the screen worked a figure out only for a
named rule. The fix prices each row at the current rule: the server sends the figure (`rule_price`), and
`app/src/Pricing.tsx` `suggestionFor` puts it in the field. The state drawn here is what is left: a row that has no
price for the rule to start from. Under 15% over market that is a card with no market price.

Read from the code and not run: a rule on the lowest listing can meet a card that has a market price and no lowest
listing. `app/src/standing.ts` `rowShare` asks only for the market price, so it counts that card as ready. It must count
as needing a price, by the same rule on Pricing and on Home (`app/src/standing.ts` `sendCounts`).

## The row

1. **One reason line, in the row's own place** (`app/src/Pricing.tsx` `PricingRow`).
   - A new card: "No market price for your rule. Not in this send."
   - A card with a copy already live: "No market price for your rule. New copies are not in this send."
   - A rule on the lowest listing: the same two lines, opening "No lowest listing".
   - The price field names this line as its description (`aria-describedby`), so a screen reader reads the reason
     at the field.
   - Gain: the row says why its field is empty and what the send does.
   - Loss: the row is one line taller than today's, and it repeats what the empty Market cell shows.
   - Pick: add it. The line is only for a row with copies to add and no price. A live listing with none keeps the
     server's own reason.
2. **The field stays empty, and From says "No price yet"** (`app/src/Pricing.tsx` `fromWord`).
   - Departs from: a live listing with no price says "Live" under From today, beside an empty field.
   - Gain: one word for one fact on both kinds of row. Loss: the row no longer says it is live there; the "listed"
     count on its copies line still does.
   - Pick: "No price yet".
3. **A typed price keeps the line and swaps its words.**
   - New card: "Goes with the next send." Card with a live copy: "Goes with the next send. Live copies take this
     price too."
     Clear the field and the first words come back. At the next load a row with a saved price draws no line.
   - Gain: no row under it moves. Loss: one quiet sentence that a row with a price does not need.
   - Pick: keep the line for the visit.
4. **A rule press never adds the line mid-visit.** A row that a new rule leaves with no price uses the short line
   under the field, as `app/src/Pricing.tsx` `PricingRow` draws `pricing-state`, and takes the full line at the next
   load.
   - Gain: a press moves no row. Loss: that row's reason is short until a reload. Pick: hold the line back.
5. **The copies line keeps today's words**, "2 on hand, 2 can be sent".
   - Gain: the line does not change length when a price is typed; at 820 a shorter line made the row jump.
   - Loss: "can be sent" sits above "stays behind". Pick: keep it. It states room under the cap, and the reason line
     states the price.

## The send bar

6. **One more part in the figures line**, beside the kept-off part (`app/src/Pricing.tsx` `figures`):
   "7 cards need a price, not in this send", with the press "Price Them".
   - The headline says how much goes, this part says how many stay.
   - Always drawn, at 0 too, like "0 rises". At 0 the press keeps its box and is hidden. The loading bar is unchanged.
   - It counts cards, the unit of `app/src/standing.ts` `emptySendTitle`. It must count the rows with copies to add and
     no price, and no other row.
   - Gain: no new line in the send card, and nothing moves as the count changes.
   - Loss: the bar is 22px taller than today at 1440 and at 820, because the part takes a second or third line.
   - Pick: the figures part. A compact notice of its own in the send card is a whole line with its press, as
     tall as the prices line, for good.
7. **"Price Them" is the tile's press** (`app/src/Pricing.tsx` `pricedTile` and `showRows`), which the one list does not
   draw today. The filter line's own "Clear" is the way back.
   - Gain: no new filter and no new way back.
   - Loss: the "No market price" band (`app/src/Pricing.tsx` `bandOf`) matches only a blank market price. For a rule on
     the lowest listing the press must show exactly the rows counted.
   - Pick: the tile's press.
8. **The only new style rules**, at the head of the page under "PROPOSED".
   - The three `.bn-tile .bn-btn.bn-tile-act` rules in `app/src/kit.css` take `.pricing-figures-parts` as a second
     selector. The page carries a written-out copy only so that it can draw them.
   - In this part the hit area is `inset: -14px -8px -8px`, not the tile's `-12px -8px`. The send press sits 8px
     under the words and paints over the rest, which left 38px. The builder keeps 40px.
   - `.pricing-figures-parts [data-off]` is hidden.
   - The count takes the warn tone while it is not 0, as the tile and the row's line do. Loss: under Carnival Midway
     the warn and accent colors sit close; the words and the press's weight still separate them.

## The headline

9. **Copies and price changes, each by name**, in the words of `app/src/SendCard.tsx` `carried`: "149 copies and 29
   price changes ready to send." One side alone drops the other. 1 reads "1 copy", "1 price change".
   - Departs from: a price typed on a live card is counted under "typed by you" today. It now counts as a rise or a
     fall, so that new plus typed make the copies and rises plus falls make the price changes. A change with no live
     price to compare counts as a rise and adds no dollars.
   - Gain: every part adds up to the headline. Loss: "typed by you" no longer shows a typed change.
   - Pick: move it.
10. **The press keeps its words.** It already counts the two apart.

## Not drawn

The refusal's reason, the disputed card, the 25% limit's words and Home's count are not among the states this page was
asked for. The page draws no refusal for these rows, because the send no longer refuses for them.
