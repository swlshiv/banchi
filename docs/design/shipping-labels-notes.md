# Shipping, envelope labels: design notes

Designer kind: informed. Mockup: `shipping-labels.html`. Spec: `docs/specs/order-pipeline.md`,
sections "The TCGTracking pipe (D326)", "T4" and "T5". Decision D326 (the server calls
TCGTracking). The Orders half is `orders-labels.html`. The frame draws my pick. Each alternative
has its own state and an entry in the Options panel, and each entry has a control that hides it.

Deep links: `#s=rest`, `#s=reading`, `#s=preview`, `#s=peek`, `#s=names`, `#s=unread`,
`#s=again`, `#s=nokey`, `#s=progress`, `#s=stopping`, `#s=stopped`, `#s=receipt`, `#s=partial`,
`#s=labels`, `#s=checking`, `#s=reprint`, `#s=nofile`. Add `&w=820` and `&t=dark` (or
`abyssal-bloom`, `carnival-midway`). With no `t`, the page follows `prefers-color-scheme`.
`&tags=0` hides the Today and New tags, so the screen shows as a person sees it. `&solo=1` draws
the banner and the frame only. `&h=peek,names` hides options. The element that carries the card
choice has the id `order-cards`. Images: `shipping-labels/<state>-<width>-<theme>.png`.

Component: `app/src/OrdersShipStage.tsx` `ShipStage`, at `#/shipping`. The CSS is the repo's own
sheets, inlined at the time of drawing, with `Shipping.css`. The proposed rules are at the end,
under "PROPOSED". With tags on, a dashed gray outline marks what exists today, and a dashed accent
outline marks what this design adds. The card photos are the repo's demo photographs
(`demo-assets/photos`), read from disk; every figure is made up.

## Which cards are in each order

1. **Each order shows its cards: the card strip.** Three tiles at most, fanned: three photos,
   or two and a "+N" count of the rest. The fan is always three tiles wide, so the names start
   at one line down every list. A copy count sits on a photo when the order holds more than one copy,
   as `app/src/OrdersWalkPane.tsx` `WalkStrip` does. The names follow, two lines at most, then
   the order number in small mono. The full list is the strip's name for a screen reader.
   Gain: before a label is bought, you see what goes in the envelope, at a glance, at 1440 and
   820 alike, with no hover. Loss: a row is 72 px, not 44 px, so the sheet scrolls further.
   Pick: yes (`#s=preview`).
2. **Alternative: the card peek** (`#s=peek`). Rows keep the order number and a card count.
   Hover, focus or a press on the count opens the list, with each card's set, number,
   condition and price. Gain: short rows, and the full facts when asked. Loss: at 820 there is
   no hover, so it is a press per order; fifteen envelopes take fifteen opens; and the cards
   never show in a screenshot or at a glance. Pick: no.
3. **Alternative: names only** (`#s=names`). Gain: no photo reads; short rows. Loss: cards are
   told apart by name only, slower than by face. Pick: no.
4. **One home: a kit `OrderCards`** in `app/src/kit/data.tsx`, beside `CardThumb` and
   `CardLine`, with the strip and the peek as its two layouts. Shipping and Orders both call
   it (`building-one-home-per-capability`). It is a kit gap today: nothing in the kit draws an
   order's cards.
5. **Where the strip shows on Shipping**: on each lane row (above today's number, certain mark,
   value and item count, which stay), on each Make Labels row, under each Held Back reason, and
   on each Labels list row. Gain: one look for "an order" everywhere on the page. Loss: lane
   rows grow from about 80 px to about 130 px, so fewer show on one screen.
6. **The data is already on the screen.** `ShipStage` holds `payload.orders` (`GET /orders`)
   and joins it by order number in its `ledger` map; `OrderRow.lines` carries each line's
   `name`, `number`, `condition` and `quantity`. No new read for the names. The photos come
   from `app/src/server.ts` `getSkuPhotosSettled`, the one photo path: batches of 40 SKUs, one
   call in flight, a stock photo when the store's own copy was sold (D298). Cost: one photo
   read per SKU in the export when Shipping opens. The Labels list joins the same way, by order
   number.
7. **Four states that are not "no cards"**:
   - the order is not among the orders Banchi has read (`#s=unread`): a dashed empty frame and
     "Banchi has not read this order's cards yet." Its label can still be made from the export.
   - a photo not answered yet: the kit's pending thumb (`CardThumb` `pending`).
   - a SKU with no photo of either kind: the kit's no-photo thumb.
   - a line nothing has named: "Not Identified Yet", the walk's own words.
   While the preview reads (`#s=reading`), each row is loading bars in the strip's box, with no
   text under them, and the large figure is a bar too: no count shows while the line says
   "Counting the orders." Nothing moves when the answer lands (D313).

## The look

8. **One large figure in the sheet: the count the press will buy.** "15 envelopes to label"
   in the display face, with the envelope beside it, and the fee line under it: "Nothing is
   bought until you press Make 15 Labels." The held-back count sits once, on the Held Back
   title. While labels are made, the
   figure counts them ("5 of 15 made") over the progress bar.
9. **The rows sit in one well**, divided by hairlines, so fifteen orders read as one list. The
   label being made is tinted; rows not tried are dimmed; made rows keep full color.
10. **The order number recedes.** It is a machine string, so it is small mono under the cards
    (the mono face is for machine strings). The cards carry the row.
11. **The sheet is 600 px**, not the kit's 420 px: a row holds the strip, the value, the switch
    and the row's answer.
12. **Still images settle every entrance.** The earlier stills caught the lane rows mid-fade
    (`.shipping-row`'s `bn-page-in`), which read as a gray screen. The mockup draws each part at
    rest. The product is unchanged.

## The money gate (kept)

13. **The preview is free, and the confirm is absent until it answers** (spec T4). While it
    reads, the foot holds an empty slot the size of the confirm (`bn-slot`). Every state's
    summary sits in one grid cell, so the list under it never moves (D313). The cell keeps the
    tallest state's height. Each line sits directly under the one before it: the fee line,
    "Counting the orders" and the receipt's print line sit under the figure, and the spare
    height falls below them as the space before the list.
14. **Insurance is a switch on each row, off by default** (D326). The confirm sends the orders
    whose switch is on as `insured`. After the confirm the switches are off, with the choice
    still shown.
15. **Held back is one line per reason, with its orders under it**, each as its cards. Keyed by
    the preview row's `reason`:
    - `parcel`: "3 orders go in a parcel, so they ship with the Pirate Ship file."
    - `needs_a_look`: "1 order needs a look first. Banchi cannot tell envelope from parcel."
    - `no_full_street`: "1 order has no full street address in the export. Fix it on
      TCGplayer, then read the export again."
    - `already_labelled`: "6 orders have a label already, so they are not bought twice."
    An unknown code shows "This order cannot get a label here." with the code behind "What the
    server said". The alternative, one row per order with its own sentence, was drawn before
    and is not redrawn: the pick stands.
16. **No key or no shipper number: the preview says why, and the confirm is absent**
    (`#s=nokey`). The preview carries `key_present` and `shipper_present`.
    - no key: "Banchi has no TCGTracking key on this Mac, so it cannot buy labels. Add the key
      to Banchi's settings file, then press Read Again. Nothing is bought."
    - no shipper number: the same, with "no shipper number for your TCGTracking account".
    A refused confirm: `tracking_key_missing` and `tracking_shipper_missing` say the same,
    opening with "Nothing was bought."; `tracking_auth_rejected` says "Nothing was bought.
    TCGTracking did not accept the key. Check it in your TCGTracking account, then press Make
    15 Labels again."; `tracking_invalid` marks that row "Refused"; `tracking_rate_limited` is
    the partial receipt. Each puts the server's words behind "What the server said".

## Making the labels (kept)

17. **Progress is read from the store's label list during the press.** While the confirm is
    open, the screen reads `GET /shipping/labels` once a second and stops when the confirm
    answers. A `pending` row says "Making"; only a `made` row says "Made". These reads happen
    only during your own press.
18. **Close is off while labels are made, with its reason on hover.** The builder ties the
    reason to the button with `aria-describedby`.
19. **Stop After This Label sends `POST /shipping/batches/<b>/labels/stop`.** It turns its ring
    in its own place; the label being made finishes, so nothing is left half bought. The
    stopped receipt: "Stopped after 6 labels, as you asked. 9 were not tried. Make the Other 9
    asks for those only, and the 6 made are not bought twice."

## The receipt and Reprint (kept)

20. **All made (`#s=receipt`): the figure "15 labels made", Print All 15 Labels, and Reprint on
    each row.** Print All opens `GET /shipping/batches/<b>/labels/pdf` in a new tab.
21. **Stopped early (`#s=partial`, `#s=stopped`): made, refused and not tried show on each
    row.** Make the Other 9 opens a new preview over the rest only (`#s=again`).
22. **Reprint, against `GET /shipping/labels/<pdf_token>/pdf`.** An icon button, the printer, 40
    px, named "Reprint the label for order N", because the word on every row is one label many
    times. States in one cell (`#s=reprint`): idle; opening (the ring); failed ("Banchi could
    not open this label's file. Nothing was bought." in the scan line's place, and Try Again).
    It never creates a label.

## Tracking back (kept)

23. **The Labels list is read from the store and sits last on the page** (spec T5). Each label
    leads with its cards. Delivered labels fold under "Show 12 Delivered". The list is on the
    page with no export read (`#s=nofile`). The scan word and the Insured chip are one cluster,
    in one place at both widths. At 820 the made date and that cluster share the top line and
    the scan line sits under them; the pair is centered on the row, at the same height in every
    row.
24. **Check Scans is one press, on demand.** Its answer lands on the line under the title,
    held from the first paint. The order of rows does not change on a check.
25. **Six scan words**: "Not Checked", "No Scan Yet", "On Its Way", "Delivered", "Held Up"
    (warn: a problem, or no new scan in 3 days) and "Unclear" (warn, its words behind "What the
    server said"). The vocabulary is unmeasured until the first live lookup. The mapping has one
    home, shared with Orders.

## Words that change

26. **The no-export note is no longer true** (`ShipStage`, the note under the drop). It says
    "Nothing is saved". After D326 the store keeps each envelope order's address and its label.
    New: "Banchi keeps each envelope order's address, so it can make the label. The file is
    forgotten after 30 minutes. No buyer info shows here." It now sits in its own quiet line
    with a lock icon (`#s=nofile`). With tags on, the old note shows struck above it.
    **Owner grant: yes**, because it changes a sentence you read as a promise.

## Buyer privacy

27. **Shipping shows no buyer info.** The joined `OrderRow` carries `buyer`; Shipping does not
    draw it. Cards are not buyer info. The public demo shows buyer names on Orders only, with
    every address blank (D295).

## Alternatives drawn before, not redrawn (each pick stands)

- The preview as an inline panel under the Envelope labels card, not a sheet. Pick: the sheet.
- Progress by one confirm per order, sent by the screen in turn. Pick: the list read (item 17).
- Make Labels as the primary button and Download as default. Pick: no swap.
- A label word on each envelope lane row too. Pick: no; the word would show twice.
- The Labels list with no Delivered fold. Pick: the fold.
- No Reprint on the receipt. Pick: Reprint on each row.

## Kit gaps (described, not built)

28. **`OrderCards`** (item 4). Its strip is `.bn-ordercards` in the mockup; its peek is the
    kit's `.bn-menu` in a `.bn-popover`.
29. **A switch.** No kit primitive. Proposed: a kit `Switch`, a checkbox with `role="switch"`,
    36 by 20 px, accent when on, its hit area padded to 40 px.
30. **A printer icon.** `app/src/kit/Icon.tsx` has none. One meaning: print a label file.

## Needs wire field (the contract does not carry these)

- `envelope` on the preview: the envelope size the summary shows. Without it, the builder
  leaves the Envelope fact out.
