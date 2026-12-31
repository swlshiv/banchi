# Pricing's one list: copies that orders have bought, design notes

Designer kind: informed. Mockup: `pricing.html`. Screen: Pricing. Component: `app/src/Pricing.tsx`
`PricingRow`, and the group heading of a row at its limit.

Deep links, each with `&t=light`, `dark`, `abyssal-bloom` or `carnival-midway`:

- `#s=some` orders bought some copies and one can still go. One row has one order, one has two,
  and one needs you and keeps its reason line.
- `#s=all` every copy that could be sent is bought. The new group stands beside today's limit group.
- `#s=some&o=1` the list of two orders, open.

`&tags=off` hides the dashed tags. With no `t`, the page follows the system. The page takes the
window's width, so open it at 1440 or 820. Each block shows today's rows, then the same cards as
the fix draws them. Each state has one version, so no control hides an option. The CSS is this
branch's own sheets, inlined. The only new rules are under "PROPOSED". The line under the new list
reads each row's height with and without the bought part. It read 0px of difference at 820, 1024,
1280 and 1440.

## Choices

1. **The words are "1 bought, not pulled yet".** They are the lane brief's, and the row case in
   `app/tests/pricing.spec.ts` on this branch reads them. Gain: they name the act that clears the
   part. Loss: a shipped order with no pull has left the shelf, so "yet" reads as a card still to
   fetch. "Not marked pulled" is true of both kinds of order, and loses to the brief. Pick: the
   brief's words.
2. **The other facts keep their words.** "6 on hand, 1 can be sent" and "3 listed" stand as today.
   Only the figure after "can be sent" falls. Gain: nothing to learn. Loss: the parts do not add up
   to the on-hand figure on every row, as today. Pick: keep.
3. **The part is one of the facts, and from 1100px of page width it continues their line.** It sits
   in `.pricing-where` in the document, so it is read with them. It is drawn under Market, level
   with "on hand". Gain: it reads with "3 listed", and the row keeps its height. Loss: it sits under
   the Market, Lowest and Trend headings. Pick: this.
4. **Under 1100px, the part stands in the Now cell, between Qty and Price.** A new copy draws
   nothing there, and the cell's width is held by its own hidden figure. Gain: no price of any
   length reaches it, and it sits beside the figure that fell. Loss: it takes three short lines, away
   from the facts. At 820 the facts column has no room: one more line adds 20px to the row. Pick:
   this. A card with a live listing is the exception, because "Now $x" stands in that cell. Its part
   stays with the facts wherever it would take the Now cell (the Range column too), and its row is
   taller by the lines it wraps to, from the load.
5. **The way to the orders is a link in the row's link ink, not a button.** One order: "Open the
   Order", to `#/orders?order=<order key>` (`app/src/SendCard.tsx` `orderHref`,
   `app/src/Orders.tsx` `ORDER_PARAM`). Gain: it adds no height. A button is 28px tall, and 40px on
   a touch screen, so it grows the row or covers the Qty field. The link's press area is as tall as
   a small button. Loss: it looks lighter than "Unhold". Its words are those of the check's line.
   Pick: the link.
6. **Two orders or more: "Show 2 Orders" opens a list over the rows.** It is the kit's `Popover`,
   which the row's lock already uses. Each line has the buyer, the copies and "Open Order", as
   `app/src/SendCard.tsx` `ShippedLine` draws them. Gain: no row moves. Loss: each order is a
   separate visit, because Orders has no address for a set of orders, and its search reads buyers
   and order numbers, not cards. Pick: this. The walk is not offered: it is addressed by buyer, not
   by card.
7. **A card with nothing left to send stands in its own limit group.** Its heading is "Every copy
   that could be sent is bought by an order". Today's heading, "every copy is already at TCGplayer
   or has left the box", is false for a bought card still in its box. Gain: the heading is the
   reason. Loss: one more heading. The row is drawn as any row at its limit: dimmed facts, no Qty,
   no tick, and the price field, so a price change still goes. The part and its link keep full ink
   there, because they are the way out. Pick: this.
8. **No new color or screen, and no write from Pricing.** The way out is on Orders: pull the card,
   record it by hand, or close the line with `Cancelled or refunded` or `Shipped elsewhere`. A
   shipped order that still owes copies takes the second one alone, as "Already Shipped" under This
   Order. The next read of the list drops the part. An undo there brings it back. Pick: this.
9. **Nothing moves.** The part takes room the row already has empty in both layouts, so a row is as
   tall with it as without. A row moves to the limit group only when the list loads, as today.

## For the builder

- The row's two new fields are `bought` and `bought_orders`, the names the harness cases on this
  branch use. An order in the list has its key, buyer and copies. With no order named, draw the
  sentence and "Open Orders", as `ShippedLine` does.
- Draw the part only when `bought` is 1 or more.
- Use the new heading only when on hand less TCGplayer's figure is above 0 and "can be sent" is 0.
  Where TCGplayer's figure alone leaves nothing, keep today's heading and still draw the part.
- The heading is the server's sentence (`server/pipeline_routes.py` `do_pipeline_worklist`, the
  field `nothing_to_add`). The client composes no reason (`app/src/Pricing.tsx` `groupOf`).
- Draw the part inside `.pricing-where`. Place it from there with `position: absolute` and the grid
  lines of `.pricing-row`, so it takes no track. Under 560px leave it in the flow, where it wraps
  with the facts. The mockup does not draw a phone, because the lane brief names 1440 and 820.
- Give each way out an accessible name with the card or the buyer in it, as the mockup does.
- The mockup places the part by column number with the Send column drawn. Name the grid lines in
  `app/src/Pricing.css` instead, so a list with no Send column places it the same way.
- The Now cell exists only when the list has live listings. A list with a bought row and no live
  listing needs the track too. Decide it at the load, as `groupAtLoad` does, so it never appears
  during a visit. The mockup does not draw this case.
- The Range 7d column draws only with no Send column. Check that its age line stays clear of the
  part there. The mockup does not draw it.
