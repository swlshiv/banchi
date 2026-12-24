# Send card: shipped copies and orders not yet fetched, design notes

Designer kind: informed. Mockup: `send-card.html`. Screen: Pricing. Component:
`app/src/SendCard.tsx` `SendStanding`, the receipt notice after a check.

Deep links, each with `&t=light`, `dark`, `abyssal-bloom` or `carnival-midway`:

- `#s=a` sold and shipped, not marked pulled (two orders). Add `&o=1` to open the list.
- `#s=a1` the same with one copy in one order.
- `#s=b` a copy waiting on your orders.
- `#s=c` both at once.
- `#s=b-older` an earlier send waits on your orders, above a newer live one.
- `#s=b-reading`, `b-take`, `b-sold`, `b-unread`, `b-more`, `b-failed`: the Fetch Orders press.

`&tags=off` hides the dashed tags. The page takes the window's width, so open it at 1440 or 820.
Each state has one version, so the page has no control that hides an option. The CSS is this
branch's own sheets, inlined. The only new rules are under "PROPOSED". Each caption prints three
measured moves: the Send button, Prices as of, and the press beside Send.

## Choices

1. **Shipped copies: the receipt turns green and says what is left to do.** `#s=a`. The check counts
   them as sold, so nothing is missing: "Your last send is live." and Send is open. The line under
   the found count reads "3 copies were sold and shipped, and are not marked pulled here."
   Gain: no press offers a sold card back. Loss: a green notice carries a task. Pick: green,
   because the send is whole. When other copies are really missing, the same line sits in the amber
   receipt beside "Take N Copies Back".
2. **The sentence says "copies", not "of these".** The sold copies can be ones that were live before
   the send, so "3 of these" can be false. The words "marked pulled" are the lane brief's. Orders
   names the same act "Mark Sold". Gain: the sentence is true in every case. Loss: two words for one
   act across the two screens. Pick: the brief's words.
3. **The way to the orders is beside the sentence, on the kit's small quiet button.** One order:
   "Open the Order", a link to
   `#/orders?order=<order key>` (`app/src/Orders.tsx` `ORDER_PARAM`). No order named in the reply:
   "Open Orders", a link to `#/orders?show=done`. Several: "Show 2 Orders",
   a list that floats over the worklist, one row per order: buyer, card, copies, "Open Order".
   It is the fold of the owed take-offs and the moved copies (`.send-moves`), with the same button
   and chevron. Gain: opening it adds no height, no change to Orders. Loss: each order is a separate visit, because Orders has no address for a
   set of orders. Pick: this.
4. **A copy that waits on orders says why.** `#s=b`. "Your orders have not all been fetched since
   this check, so a missing copy may have sold." "All" keeps it true after a narrowed fetch. No time
   is printed, because there may be no last sync.
   No count is printed, because the reply says only that copies wait. The words "held" and "held
   back" are not used here: this card already gives each of them another meaning. Pick: this.
5. **The press fetches in place: "Fetch Orders".** It takes the action slot where "Take 1 Copy Back"
   appears after it. "Send Anyway" stays. A link to Orders is not enough: Orders fetches by the
   device's status filter, and a narrowed fetch records no sync
   (`server/capture_server.py` `_note_order_sync`), so the copy could wait for good.
   The press runs `app/src/server.ts` `fetchOrders` with every status and known orders skipped,
   then `ingestOrders`. One press is one batch, so no run is long enough to need a Stop.
   Gain: one press settles it. Loss: "Fetch" now has a second door, with a shorter name than
   Orders' "Fetch from TCGplayer", which would read here as a live check. Pick: this.
6. **The press answers in its own line.** Missing: "Orders fetched at 3:20 PM. 1 copy is not at
   TCGplayer." and "Take 1 Copy Back". Nothing missing: the receipt turns green, Send opens.
   An unread order: "1 order could not be read, so a missing copy may have sold." More orders
   remain: "Press Fetch Orders again." No answer or a server fault: "Banchi could not finish
   fetching your orders. Press Fetch Orders again.", with
   the server text behind "What the server said". An expired TCGplayer sign-in uses the card's own
   `SignInNotice`, as a send does. Pick: this.
7. **Both at once: one amber notice, two lines, one press first.** `#s=c`. Fetch Orders comes first,
   because it can change both figures. Each card is in one line only: a card whose whole gap is
   shipped copies is not in the missing list. Pick: this.
8. **Nothing moves, because the boxes are there first.** A waiting or checked receipt keeps one line
   for the orders sentence. A short receipt keeps two. The hidden line holds its own words and
   button, so no pixel height is typed (the `.send-owed-cell` pattern). "Fetch Orders" and "Take N Copies Back"
   each keep a held box, since a receipt can offer both. Gain: the state appears, changes and clears with 0px of movement, as the captions
   measure. Loss: a receipt with nothing to add stands taller than today. By the CSS, a live one
   gains 32px and a short one 56px with a mouse, and 44px and 68px on a touch screen (unmeasured).
   A settled receipt shows blank room until the screen is left. Pick: keep the room. The lane
   brief rules that nothing moves, and `ux-answer-at-press` puts the answer where the press was.
9. **An older receipt that waits says it is older.** `#s=b-older`. The red cases keep it drawn
   behind a newer send. Its title is "An earlier send is not all there yet.", because "Your last
   send" would be false there. It has no "Send Anyway", because it does not lock Send. Gain: two
   receipts never contradict each other. Loss: one more title. Departs from:
   `app/src/SendCard.tsx` `SendStanding`, which titles every short receipt "Your last send".
   Pick: the second title.
10. **One move remains, and it is today's.** A receipt that arrives where no receipt was, and a
   waiting receipt that turns short with its card list, grow as they do now, under the Send button.
   The Send button holds (`app/tests/pricing.spec.ts` pins that). Pick: leave it.
11. **One line for the sends that are not drawn.** An earlier receipt is drawn only when it offers a
   press. The shipped copies of every receipt the card does not draw are one line under it, with one
   "Show N Orders" list, one row per order. Gain: the bar stays compact and the worklist stays in
   view. Loss: the line does not say which send. Pick: this. The mockup shows one receipt and not
   this line.

## For the builder

- The browser cases on this branch name two new summary fields from `server/send_routes.py`
  `_summary`: `sold_unpulled`, a count, and `awaiting_order_read`, a flag. Keep both names.
- The list and the one-order link need the orders too: key, buyer, card names and copies, in a
  second field that no case names yet. With the count alone the card draws "Open Orders", which is
  what the current case presses. Add a case for the list.
- Words drawn only to hold a box must stay out of `textContent`, so draw them with CSS `content`.
  A case that reads the card's words would otherwise read a sentence that is not shown. The hidden
  "Deal with your last send first." is drawn only after a fetch that was pressed while that
  sentence showed, never at first paint.
- The shipped count is what sits in shipped orders, not the size of the old gap. The two can differ.
- Say each SKU's shipped copies on one receipt only, the newest that counts it, as `_sku_snapshot`
  does for the offer. Two receipts must not say the same copies twice.
- `app/src/SendCard.tsx` `openReceipts` must also keep an older short receipt that waits on orders.
  Today it drops it, because nothing is takeable. An older one is a short receipt whose stamp is not
  the last send's. The same test picks its title.
- After a fetch, keep the receipt's rows and lines until the screen is left. A row then reads
  "4 of 4 found". The line "Deal with your last send first." is hidden, not removed.
- The last receipt stays while it names shipped copies, past `app/src/SendCard.tsx` `STANDS_MS`.
  The copies count as sold, so no press offers them back.
- The fetch belongs in one place. Lift the batch step out of `app/src/Orders.tsx` `runFetch`
  rather than write a second one.
- An order that cannot be read keeps its copies waiting. It is let go when the order is pasted on
  Orders at its TCGplayer status and a later fetch completes. After a fetch, the card counts the
  unread orders, and "Show N Unread Orders" opens a list over the worklist: each with its reason, in
  the Orders screen's own list, then the paste step and a link to Orders. "Send Anyway" opens Send
  meanwhile, and the copies stay counted as sent.
