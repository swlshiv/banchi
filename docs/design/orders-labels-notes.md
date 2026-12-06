# Orders, each order's cards and its label word: design notes

Designer kind: informed. Mockup: `orders-labels.html`. Spec: `docs/specs/order-pipeline.md`,
sections "T4" (`#/orders` may show a status word only, D69, the order screen and its lanes) and
"T5". The Shipping half, where labels are made and scans are checked, is `shipping-labels.html`,
and its notes hold the card strip's shared items (`shipping-labels-notes.md` items 1 to 7). The
frame draws my pick. The alternative has its own state and an entry in the Options panel, with a
control that hides it.

Deep links: `#s=none`, `#s=made`, `#s=moving`, `#s=delivered`, `#s=held`, `#s=several`,
`#s=parcel`, `#s=manage`, `#s=order`, `#s=peek`. Add `&w=820` and `&t=dark` (or
`abyssal-bloom`, `carnival-midway`). With no `t`, the page follows `prefers-color-scheme`.
`&tags=0` hides the Today and New tags. `&solo=1` draws the banner and the frame only. `&h=peek`
hides the option. The element that carries the choice has the id `order-cards`. Images:
`orders-labels/<state>-<width>-<theme>.png`.

Components: `app/src/Orders.tsx` `OrderPanel` (the buyer's panel at the top of the walk),
`ManagePanel` (the Manage sheet's order lines), `OrderDetail` (one order, opened in Manage) and
`BuyerRow` (the buyer list). The CSS is the repo's own sheets, inlined at the time of drawing, with
`Orders.css`. The headline, the walk, the buyer list and the card pane are today's, drawn simply
and marked Today. The card photos are the repo's demo photographs; every figure is made up.

## Which cards are in each order

1. **Pick: each order in the buyer's panel is a block with its cards** (`#s=none` to
   `#s=several`). The card strip (photos, names, the order number), then the order's status
   when the buyer has several orders, then its label word. Gain: the walk merges a buyer's
   orders into one pick list (`app/src/OrdersWalkPane.tsx` `useOrderWalk`), so today nothing on the main
   view says which card went in which order; the block says it. It also holds for a done order,
   whose walk has nothing left to show. Loss: the panel grows, about 120 px per order, and
   pushes the walk down in the rail. Pick: yes.
2. **Alternative: the card peek** (`#s=peek`). The panel and the buyer rows stay as today.
   Hovering or focusing a buyer row opens its orders and their cards beside the row. Gain:
   nothing grows. Loss: hover only; at 820 a press opens the buyer, as today, so the peek never
   shows there; and nothing shows the cards at a glance. It also adds behavior to a row that
   `BuyerRow`'s comment records the owner's ruling on: a row carries a name and one figure, no
   status chip. **Owner grant: yes**, if picked. Pick: no.
3. **Manage, the buyer's orders** (`#s=manage`): each order's line leads with its cards; its
   status and label word sit at the end. Today's line is the number and a detail.
4. **Manage, one order** (`#s=order`): "What Was Ordered" lists every card: photo, name, set
   and number, condition, price, copies. **Departs from:** `app/src/Orders.tsx` `OrderDetail`,
   which draws no lines once `ownsAWalkableBody` is false, so a done order shows only its head
   and "All 4 sold". The list here is read-only, so no Pull, fill or stand-down control comes
   back. Not blocking.
5. **The data is already on the screen.** `GET /orders` gives `OrderRow.lines` (name, number,
   condition, quantity). The photos come from `app/src/server.ts` `getSkuPhotosSettled`, with a
   stock photo where the store's own copy was sold (D298). The same kit `OrderCards` draws it on
   Shipping (`shipping-labels-notes.md` item 4).
6. **A line nothing has named** shows "Not Identified Yet" and the kit's no-photo thumb
   (`#s=several`, the third order).

## The label word

7. **The word sits on the order it belongs to**, in the block, after the status. It moved from
   the panel's facts row: with each order in its own block, the word reads as that order's.
   For a buyer with several orders, the count "2 of 3 labeled" is gone, because each block
   carries its own word.
8. **One word per order, from the store's label row, joined on the order number.** The screen
   reads `GET /shipping/labels` with the orders, the way the hub joins the shipping lanes
   (`lanesByOrder`). The word is in the first paint, so it never grows a row after it lands
   (D313). Loss: one more read when Orders loads.
9. **The words are Shipping's, in this screen's casing.** "Label made", "On its way",
   "Delivered", "Held up". Shipping's "Not Checked", "No Scan Yet" and "Unclear" read "Label
   made" here. Tones: "On its way" accent, "Delivered" ok, "Held up" warn with the alert icon,
   "Label made" plain. The mapping has one home, shared with Shipping.
10. **No word for an order with no label row** (`#s=none`), **and none for a parcel order**
    (`#s=parcel`): Pirate Ship labels are not read back.
11. **Nothing here acts.** You mark orders shipped on TCGplayer (D326), and Reprint and Check
    Scans stay on Shipping.

## The look

12. **Cards lead, numbers recede.** The order number is small mono under the cards (the mono
    face is for machine strings). Blocks sit on the sunken surface with a
    hairline, so they read as parts of the panel, not panels of their own.
13. **The rest of the screen is drawn, not stood in for**, so the page is judged whole. The
    headline, the walk, the buyer list and the card pane are approximated from the code
    (`Orders.css` and the components named above), not captured from the running screen; the
    walk's section name and the hero's layout are guesses. This design does not change them.
14. **Still images settle every entrance**, so no part is caught mid-fade.

## Buyer privacy

15. **As today: the buyer's display name and nothing else** (`OrderRow.buyer`, D193). No
    address, email or payment shows. The public demo shows buyer names with every address blank
    (D295). Cards are not buyer info.

## Alternatives drawn before, not redrawn (each pick stands)

- The label word on each buyer row. Pick: no; a row carries a name and one figure.
- A Show choice per label word in the filter bar. Pick: no; Shipping's Labels list sorts these.
- The label word in place of the lane pill once a label exists. Pick: no; it loses the lane word.
- The label word in the walk's done line. Pick: no; it shows only once every card is sold.

Needs wire field: none. The blocks read `OrderRow.lines`, its status and the stored scan answer.
A `pending` label row draws no word: only a `made` label is a label.
