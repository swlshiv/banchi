# Orders walk: the shipped share, and one missing row per printing

Mockup: `orders-walk.html` in this folder. Designer kind: informed. It opens from disk with no network.
Deep links take `#s=<state>&w=<1440|820|820walk>&t=<light|dark|abyssal-bloom|carnival-midway>`, plus `p=1` (the first card is
sold) and `long=1` (long buyer names).
States: `a` (one buyer, part shipped), `a2` (two buyers, one card in two sections), `b` (all shipped), `c` (missing cards in the
walk list), `cpane` (missing cards with nothing to pick).
Each state draws today beside new, or today above new. It draws the walk column, and for the missing cards the strip too.
The column is 300px at 1440 and 268px at 820. The content column is 1140px at 1440 and 724px at 820.
Every buyer, card and figure is made up. The CSS is the repo's own, inlined. The `PROPOSED` block at its foot is one rule.
A line under the controls reports the row heights, anything clipped, and whether the missing rows add up.

No item here needs an owner grant. The lane brief orders both changes and the correction to the spec.

## The shipped share

1. **The words.** A row whose pick holds copies for shipped orders says "1 of 2 on shipped orders".
   "on shipped orders" is the head's own phrase (`app/src/Orders.tsx` `OrderPanel`, and the several-buyer head).
   "of 2" is the row's own total, so the share reads as a part of the pick, not as an extra copy.
   A card in two sections draws two rows, "Pick 1 of 2" each. Both say "1 of 2 on shipped orders", so the two do not add to
   two shipped copies. No section owns the shipped copy, because copies are interchangeable (D212).
   Gain: one form for every row, shipped-only rows too ("2 of 2"). Loss: "of 2" repeats the line above. Pick: this.
2. **Where it sits.** On its own line, last in the row, at the right, under the pick figure.
   Beside "Pick 2 of 2" it does not fit: the 268px column has about 240px for the slot numbers, the pick and the share.
   The buyer line is left alone, so no name is cut shorter than today.
   Gain: the share is never cut and reads with the pick. Loss: a row with a share is 18px taller than today's.
   Pick: this.
3. **Nothing moves (D313).** The share is a figure of the pick, like "Pick 2 of 2". It is read once, when the plan is drawn,
   and it holds until the next plan. A sale does not change it, and a picked row keeps it. So it never appears or clears under
   the hand. The mockup's row heights with and without `p=1` show that the share's own line stays the same.
   The head's "on shipped orders" is what is left, so it falls as sales are recorded.
   Why it holds: the walk records a sale against the order with the fewest copies left (`app/src/OrdersWalkPane.tsx`
   `pickOrderFor`), which is often the shipped one. A share that cleared then would leave "Pick 2 of 2" alone, and both copies
   could go in the parcel.
   Gain: still rows, and the warning stays until the pick is done. Loss: after that sale the row and the head differ, one
   telling the pick and one what is left. Pick: this.
4. **Weight.** The pick figure's size and weight, in the second ink. No pill and no icon: a warn pill means a fault
   (`N short`), and nothing here is at fault. Gain: quiet, and it reads as part of the pick. Loss: it does not shout.
5. **The all-shipped walk.** Rows say the share. The head does not change. At 820 while walking the head is hidden
   (`app/src/Orders.css`, `.orders-stage.is-walking .orders-walk-head`), so the row is where "shipped" is said.
6. **A short row has no share.** Open orders take the copies first (D63), so a card that is short for open orders has none
   left for a shipped one. The two never stand on one row.

## One missing row per printing

7. **One row per printing.** Departs from: `app/src/OrdersMissing.tsx` `missingCards`, one row per order line. The lane brief
   orders it: a shared shortage belongs to no single line, so today it is not listed at all.
   The count, the group head, the strip pill and the head's "to pick" come from the same per-printing figure.
   Gain: the list, the strip and the headline agree. Loss: a row no longer names the order number. Manage still does.
8. **Who wants it.** "Wanted by Ada Lovelace, Grace Hopper", each name once (`app/src/OrdersWalkPane.tsx` `takeBuyers`).
   Today's "For Ada Lovelace" would read as "1 missing" for each name. A walk of one buyer draws no names, as today.
   The names wrap and are never cut. Gain: true for a shared shortage. Loss: a long list of names makes a tall row. Pick: this.
9. **The reason** stays today's short words (`app/src/orderReasons.ts` `missingReason`). Where more than one buyer wants the
   printing, it does not say "already sold to this buyer", because that is one buyer's fact. It says "None left: 1 sold".
10. **What does not change.** The place of the list, its picture sizes, the folding "Not in Boxes" head, the walk's rows, the
    card pane and its pick chip.

## For the builder

- **The share's figure.** For each card: `openOwed` is what open orders still want, `of` is `pickFigureOf`'s `of`, and the
  share is `of - openOwed`, never below 0 and never above the shipped orders' owed. The head's "on shipped orders" must be the
  sum of that figure, one per card and not one per row. Then `shippedToPick` cannot count a copy that "to pick" counts.
- **Read it once per plan.** `owedBySku` follows the orders' re-reads and a sale's answer replaces `ref.owed`. So take the
  share when the plan is drawn, and keep it until the plan is replaced. Draw it in the same paint as the rows.
- **The rule to copy** is `.orders-walk-shipped`, a span after `.orders-walk-pick` and `.orders-walk-for`. It spans the row's
  grid without a new named area, so a row with no share keeps today's height.
- **`plan.shortfall` counts shipped orders.** `pipeline/walkplan.py` `demand` sums every walked key. D63 says a shipped copy is
  never called missing. So for each printing, missing is the open orders' wanted less `on_hand`, never below 0, and the names
  are the refs of open orders only. A printing with 0 is not listed.
- **Holding the column** (`app/src/OrdersMissing.tsx` `HoldWalkHeight`) reads the cards' keys. A key becomes the SKU.
- **Picture, set, number and condition** are not on `WalkPlanShort`. Read them from the first open order line for the SKU, as
  `missingCards` does now.
- **Spec sentences to correct** in `docs/specs/order-walk-plan.md`: section 14's formula (`pick` and `short` are worked per
  printing over the open orders, not summed line by line), and section 13's "**The missing cards** are `OrdersMissing.tsx`: one
  row per order line with `outstanding > 0`".
