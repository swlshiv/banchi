# Orders: the missing cards, with their pictures

Mockup: `missing-cards.html` in this folder. Designer kind: informed. It opens from disk with no network.
Deep links take `#s=<state>&o=<option>&w=<1440|820|820walk>&t=<light|dark>`, plus `h=<ids>` (hidden options) and `tags=off`.
States: `unseen`, `gone`, `short`, `mixed`, `walk`, `noimage`, `long`, `waiting`, `complete`.
Options: `pane` (the pick), `list`, and `today` (the screen now, for comparison).
`820` is the screen with the buyer list open. `820walk` is the same width in walk mode, which folds the header and the list away.
The sizes come from the brief: `layout.py devices` answers "unknown" for this repo.
Every buyer, order number, card and price is made up. The card pictures are stand-ins drawn in the page. The built screen draws
the catalog's picture. The `PROPOSED` block at the foot of the CSS is the part a builder copies.
A line under the controls checks each state: the rows add up to the "not in boxes" figure, and nothing runs off the frame.

1. **Where the missing cards go.** Two options, each with a Hide control.
   - In the card pane: the strip lists the missing cards beside the ones to pick. With nothing to pick, they fill the pane.
     Gain: the picture is large where the pane is blank today, and in walk mode at 820 the list is the first thing on the page.
     Loss: the card pane starts lower when cards are missing (item 4 has the figures).
   - In the walk list: the missing cards are the last group of the walk. Gain: the card pane does not move, and it works at
     phone width as it is. Loss: the picture stays 64px wide, the large pane stays blank, and a long walk puts the group far down.
     At 820 in walk mode the group is below the card pane and every row to pick, so it takes a scroll to see.
   Pick: In the card pane.
   Departs from: `app/src/OrdersWalkPane.tsx` `WalkStrip`, which closes the strip with a count and names no card.
   Owner grant: yes. `docs/specs/order-walk-plan.md` says the strip "ends with" the count, and that the rail's walk is one line
   a card. The first option changes the strip's sentence. The second changes the rail's.
2. **What a row says.** The picture, the name, then set, number and condition (the kit's `CardLine`), then the copies missing and
   one short reason. The count is the line's `outstanding`, never `owed`, so the rows add up to the figure on the screen.
   Gain: one look answers which card, how many and why. Loss: a row is four or five lines tall. Pick: this.
3. **The count pill leads the group.** Today's "N not in boxes" pill moves from the end of the strip to the head of the missing
   cards. Gain: no new label. Loss: the pill is no longer at the strip's end. Pick: this. It applies to the first option only.
   Owner grant: yes, the same sentence of the spec as item 1.
4. **A long list scrolls in place while there are cards to pick.** It stops at 16rem, and its edge shades while more rows are
   below. With nothing to pick, there is no limit. Measured in the mockup, the card pane starts at:
   - 1440: 313px today, 339px with two missing, 506px with nine lines missing.
   - 820, list open: 319px today, 552px with two missing, 617px with nine.
   - 820, walking: 203px today, 331px with two missing, 396px with nine.
   Gain: the card to pick stays near the top on a long walk. Loss: past about four rows, the rest need a scroll.
   Pick: scroll in place. The list takes keyboard focus only when it scrolls.
   The spec's "The pane never scrolls inside itself" is about `CardPane`, which does not change. This scroll is in the strip above it.
5. **Nothing to pick: the picture is as wide as the card pane's own.** One missing card takes a 34% column, which is the
   photograph's column in `app/src/BoxBrowse.css` `.browse-band`. Two or more share the pane at 160px or wider.
   Gain: the picture is easy to see, in the place the eye already goes. Loss: many missing cards make a long page. Pick: this.
6. **The reasons, in short words.** Read `app/src/orderBuyers.ts` `lineReason`, not the raw `reason`.

   | Reason | The row says |
   |---|---|
   | `sku_unseen` | Never in this store |
   | `sku_unknown` | Priced once, but no copy is on record |
   | `no_copies_on_hand` | None left: 3 sold, 1 retired (only the counts above zero, as `breakdownOf` does) |
   | `short`, with copies on hand | Only 1 on hand |
   | `short`, with none on hand | None left, 1 already sold to this buyer |
   | `not_a_single` | Sealed, picked by hand |

   The long label, the remedy and the stand-down buttons stay in Manage. Gain: the row stays short. Loss: a second set of
   words for the six reasons. Put the short set beside `ORDER_REASON_LABELS` in `app/src/orderReasons.ts`. Pick: this.
7. **Several buyers.** Each row says "For" and the buyer. The order number shows only when that buyer has more than one open
   order. Two buyers who want the same card get two rows. Gain: each row stands alone. Loss: a card can show twice.
   Pick: one row per order line.
8. **No picture.** The slot draws the kit's "No photo found" state, and the name stays beside it. A picture is matched on the
   exact set and number. A foil and a plain printing can share one catalog picture (D301, stock photos are hotlinked), so the
   condition always shows. While the answer is out, the slot holds its size (`CardThumb` `pending`). Pick: this.
9. **What does not change.** Which cards the walk holds, the walk list, the card pane, Manage, and the line "No copy of these
   cards is on hand." An order with nothing missing draws exactly as it does today. A missing card is not a button.

## For the builder

- **The pictures already have a route.** `app/src/server.ts` `getSkuPhotosSettled` answers a picture, "still loading" or none for each
  SKU. `app/src/Revenue.tsx` uses it. No new route is needed.
- **A never-seen single may still get no picture.** For a SKU the `skus` table does not hold, the route calls
  `pipeline/stockimages.py` `StockImages`'s `url_for_line_name`. That method matches the product name exactly and drops only " - Unopened". A
  single's line name also carries "- #090/166 - Near Mint Foil", so it would miss. Read from the code, not run. The fix is to
  read the set and the number out of the line and call `url_for`. Without it, the case that started this work can show "No photo found".
- **A shortage shared by two buyers is not in these rows.** Each line counts its own `outstanding` against every copy on hand
  (`pipeline/orders.py`; D212, every copy is fungible). When two buyers want the last copy, neither line is short, so
  neither is listed. The walk row already says "1 short" from the plan. Read from the code, not run.
- **Below 560px of column the card pane is hidden.** Draw the same group in the walk column there, in place of the "No copy of
  these cards is on hand." line. The mockup does not draw a phone.
- **Seen and not changed:** with nothing to pick, the walk still offers "Fold 0 Sections", which does nothing.
