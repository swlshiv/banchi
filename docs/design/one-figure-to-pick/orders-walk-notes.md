# Orders walk: the shipped share, and one missing row per printing

Mockup: `orders-walk.html` in this folder. Designer kind: informed. It opens from disk with no network.
Deep links take `#s=<state>&w=<1440|820|820walk>&t=<light|dark|abyssal-bloom|carnival-midway>`, plus `p=1` (the first card is
sold), `p=2` (states `a` and `a2`: one sale closed the shipped order and a new plan is drawn) and `long=1` (long buyer names).
States: `a` (one buyer, part shipped), `a2` (two buyers, one card in two sections), `b` (all shipped), `c` (missing cards in the
walk list), `cpane` (missing cards with nothing to pick).
Each state draws today beside new, or today above new. It draws the walk column, and for the missing cards the strip too.
The column is 300px at 1440 and 268px at 820. The content column is 1140px at 1440 and 724px at 820.
Every buyer, card and figure is made up. The CSS is the repo's own, inlined. The `PROPOSED` block at its foot is two rules.
A line under the controls reports the row heights, anything clipped, and whether the missing rows add up.

No item here needs an owner grant. The lane brief orders both changes and the correction to the spec.

## The shipped share

1. **The words.** A row whose pick holds copies for shipped orders says "1 on shipped orders".
   It is the head's own phrase and count (`app/src/Orders.tsx` `OrderPanel`, and the several-buyer head). The number counts
   copies of this row's pick, so it is never more than the row's "Pick" figure.
   A card in two sections draws two rows. Open orders take the copies first, in walk order, so only the last row or rows
   carry the share. The rows then add up to the head. No section owns the shipped copy, because copies are interchangeable
   (D212), so this last-row rule is for display only. It does not say which order a sale is recorded on.
   Gain: one term, and rows that add up. Loss: the convention names one row, though either copy would do.
   The other choice, "1 of 2 on shipped orders" on both rows, reads as a part of the pick but can be read as two shipped
   copies, and it repeats "of 2". Pick: "1 on shipped orders".
2. **Where it sits.** On its own line, last in the row, at the right, under the pick figure.
   Beside "Pick 2 of 2" it does not fit: the 268px column has about 240px for the slot numbers, the pick and the share.
   The buyer line is left alone, so no name is cut shorter than today.
   Gain: the share is never cut and reads with the pick. Loss: a row with a share is 18px taller than today's.
   Pick: this.
3. **Nothing moves (D313).** A walk row holds the share line from the first paint when a shipped order wants its card,
   on every row of that card. A row with no share holds the line unseen (`visibility: hidden`), as
   `.orders-strip-missing.is-held` does. The room stays until the person changes the walk, a new plan included. So a share
   that appears, clears or changes rows never changes a row's height. A sale can bring a new plan, for one when it closes
   the shipped order: open `p=2` and compare the row heights with the same state before the sale.
   Within one plan the words stay as drawn, like "Pick 2 of 2": a picked row keeps them.
   The head's "on shipped orders" is what is left, so it falls as sales are recorded.
   One case has no held room: an order that ships while a walk is up. Its row takes the line at once and grows by it,
   because a row that says nothing puts a card too many in the parcel.
   Gain: the share line moves no row, save then. Loss: a card in two sections has one row that is 18px taller and says
   nothing. Pick: this.
   One movement is today's and stays: a row with three slot numbers in a narrow column grows from 55px to 69px when it turns
   "Picked", in the Today column too (`b` at 1440 with `p=1`). The likely cause is that the wider word wraps the slot numbers.
   The share line does not cause it, and this lane does not fix it.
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
10. **What does not change.** The place of the list, its picture sizes, the folding "Not in Boxes" head, the card pane and
    its pick chip. A walk row changes only by the share line.
11. **Not drawn: a condition on the walk row.** The lane asks that two conditions of one card can be told apart on a row. The
    designer brief does not list that state. It shares the row's 268px with the share line.

## For the builder

- **The share's figure.** For each card: `openOwed` is what open orders still want, `of` is `pickFigureOf`'s `of`, and the
  card's share is `of - openOwed`, never below 0 and never above the shipped orders' owed. Give it to the card's rows from
  the last in walk order back, each taking at most its `take.wanted`. The head's "on shipped orders" must be the sum of the
  cards' shares. Then the shipped figure cannot count a copy that "to pick" counts.
- **Read the figure once per plan, and hold the room per walk.** `owedBySku` follows the orders' re-reads and a sale's
  answer replaces `ref.owed`. So take each row's share when the plan is drawn, in the same paint as the rows. Keep the set of
  SKUs that a shipped order has wanted since the person last changed the walk (the same scope `HoldWalkHeight` reads), and
  draw the line on all their rows, unseen where the share is 0, a short card included.
- **Found, and not changed by this lane: which order a sale goes to.** `app/src/OrdersWalkPane.tsx` `pickOrderFor` records
  a sale on the order with the fewest copies left, then the oldest. That is often the shipped one. He can take the copy he
  means for the parcel, have it recorded on the shipped order, and get a new plan with no share. The copy still to pick then
  reads as a second one for the parcel. This mockup draws today's rule (`p=2`).
- **The rules to copy** are `.orders-walk-shipped` and its `.is-held`, a span after `.orders-walk-pick` and `.orders-walk-for`. It spans the row's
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
