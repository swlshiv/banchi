# The order walk is a plan, not a list

**Status: BUILT.** The solver, the route and the screen exist. `pipeline/walkplan.py`
implements sections 5 and 6. `harness/tests/t11_walk_plan.py` is its contract. Section 7's
`POST /orders/walk-plan` is `server/capture_server.py:do_order_walk_plan`, with the client call
`app/src/server.ts:walkPlan` and the type `app/src/types.ts:WalkPlan`. Every label is composed
through `_Places.of` (`pipeline/join.py:Position`), never a second formula. The screen is
`#/orders` (section 13). `#/fulfillment` reads the same route for its Owed section.

**Three architectural calls are settled.** The solver runs **on the server**. The old client-side
`buildWalkPlan` was replaced, not extended. The plan is a live read of the walked set. It does
not move on a press (section 8).

`#/orders` and `#/shipping` are two rows of the shell and two routes (D274). No route was added
to `App.tsx`'s `ROUTES` table for the walk.

---

## 1. What the screen must do

Five rules, ranked by cost. The screen keeps each one.

1. **Stop over-pulling.** A row closes when its demand is met, and the copy keeps an undo
   (section 8). Over-pulling stays possible. It must not be the path of least resistance.
2. **Show card photographs.** `#/inventory` and `#/fulfillment` lead with a large photograph,
   the card's physical neighbors and a position bar. The walk does too.
3. **Walk across orders.** The walk covers the whole ticked set in one traversal. Walking one
   buyer after another would send the operator through boxes 1, 2 and 3 for each buyer.
4. **Use counters, not sentences.** One sentence per card is a register no other screen uses.
5. **Rank fullest-first by default.** The ranked view is the default order. It is not behind a
   toggle.

## 2. What the owner asked for

The owner asked for this. The screen adjusts which sections to pull from first, based on the
orders selected to walk. Across all selected orders, it uses the fewest total sections that
satisfy them.

**Two rulings, not reopened:**

- **The cost is SECTIONS, counted flat. More boxes is acceptable.** The owner may change this
  later. So the cost function is a named, swappable input to the solver. **No settings tab is
  specified.** The wire carries the cost function's name. Today exactly one name is legal.
- **Selection is: tick the orders, then walk.** The plan covers exactly the walked set.

## 3. The mandate that shapes every part of this

The owner ruled that boxes and sections must not be demanding to build and operate. The operator
must not have to think in the box and section taxonomy. The screen says which place to open and which
cards to take. The addressing is the machine's problem.

The taxonomy stays. Sections become the thing the solver minimizes. They are the machine's unit,
not the operator's vocabulary. Every section below is judged against that rule.

## 4. Why this is possible only now

**D212, every copy is fungible, so no order claims one.** Before it, `pipeline/orders.py`
handed each line up to `line.quantity` pre-chosen copies and withheld them from every later
order in the pass. The solver had nothing to choose between. D212 removed the exclusive draw.
Every line now carries every candidate copy the store holds. The refusal moved to the write,
`store/orders.py:record_pull`'s `CopyAlreadyPulled`. That is the choice space this solver works in.

D212 also named a cost this document inherits. `GET /orders` became slower when it became
correct. The walk route is a second tier over the same snapshot. It is not a third resolution of
the whole ledger.

## 5. The model

### Demand

For each walked order, for each of its lines, the **outstanding** copy count:

```
demand[sku] = Σ over walked orders of max(0, line.quantity − progress.recorded[sku])
```

`recorded` is the ledger's, from `OrderRow.progress`. It is not the resolver's `fulfilled`,
which since D212 is what could be offered, never what has been taken.

**A stood-down line owes zero.** A line whose `LineProgress.closed` is set adds nothing to
`demand`, whatever `outstanding` reads. `Ledger.unfulfilled` reads `closed` the same way. "How
many copies does this line owe" is a fact about the ORDER. "Is this store still fetching it" is a
fact about this store. A walk asks the second question. `close_line` is the operator saying they
will not ship it, so a hand must not go to that drawer.
`server/capture_server.py:_engine_order` does not apply this filter. It feeds the resolver, which
answers the first question.

Demand is **capped at total availability** before the solve. A SKU the store cannot fill is not
the solver's problem. It is reported as `shortfall`, and it never leaves the instance without a
solution.

### Supply

For each section, the count of on-hand cards wearing each SKU:

```
supply[(box, section)][sku] = |{ cards in that section, state not in {sold, retired, moved} }|
```

A pooled game's cards (D24, `located: false`) have no section. They are **one synthetic stop per
game**, cost 1, always last in the walk order. They are not a section and must not be drawn as one.

### The cost function

```
minimise  Σ over sections s of cost(s) · x[s]
subject to Σ over s of supply[s][k] · x[s]  ≥  demand[k]   for every sku k
           x[s] ∈ {0, 1}
```

`cost(s) = 1` for every section (`COST_SECTIONS` in `COST_FUNCTIONS`). That is the owner's ruling: sections counted flat, boxes
are free.

**Why it is swappable, and what that costs.** `cost` is a named function, selected by a string on
the wire (`plan.cost`) and resolved server-side against a small table. The constraint shape never
changes. Only the objective's coefficients do. Adding `cost_by_box` later is a table entry and a
string, not a second solver. **What this gives up:** a cost that is not a per-section constant
does not fit this shape. "Prefer the box I am standing at" and "prefer sections I have already
opened" make cost depend on the solution, not on the section. They need a different formulation.

### This is not plain set cover, and the distinction is load-bearing

Each section supplies *K* copies of a SKU, and demand is *N* copies. A section with three copies
of a card the walk wants three of covers that card alone. A section with one does not. Plain set
cover cannot say that. This is a **minimum-cardinality set multicover**, an integer program.
Treating it as set cover would send the operator to a drawer for a copy that is not there.

## 6. The solver

### Algorithm

`solve` in `pipeline/walkplan.py` is exact branch and bound in pure Python. It finds the fewest
stops that hold every demanded copy. Its steps run in this order, and each reduction keeps at
least one optimal cover.

1. **Clip** (`_clip`). Drop each stop that holds no demanded SKU. Cap each stop's count of a SKU
   at that SKU's demand. Surplus copies never change the answer.
2. **Refuse the uncoverable** (`Uncoverable`). If the stops together hold less than the demand of
   some SKU, `solve` raises and names that SKU. `plan` caps demand at on-hand copies first, so a
   real store never reaches this.
3. **Dominance** (`_dominated`). Drop stop *B* when another stop *A* holds every SKU *B* holds,
   and holds the whole demand of each. A stop can be walked to only once, so covering *B*'s
   copies is not enough: *A* must hold the demand itself. This is safe only because the cost is a
   constant per stop. A non-constant cost must revisit this step. Of two identical stops that
   both pass, the one earlier in walk order survives.
4. **Forced stops** (`_reduce`). A stop is forced when the other stops cannot supply what the walk
   still wants of some SKU it holds. Take every forced stop, subtract what it supplies from the
   demand, and clip the rest to the smaller demand. Repeat, re-running dominance each round, until
   no stop is forced.
5. **Components** (`_components`). Split what is left into groups that share no SKU. A group
   cannot help another, so each is searched alone and the covers are added.
6. **Search** (`_search`). Within each group, branch on the SKU with the fewest usable suppliers,
   and try each supplier in turn. Once a supplier's branch is searched, later siblings ban it.
   Identical stops are tried once: a stop is skipped when its earlier twin is already banned. A
   branch is pruned when `chosen + ceil(outstanding / best single-stop coverage)` is at least the
   incumbent's size.

**Incumbent** (`_greedy`). Greedy takes the stop that covers the most outstanding copies, one at
a time. It keeps a heap of last-seen coverages, so it rescores only the top stop. Past its
deadline it stops choosing the best stop and takes, in walk order, each stop that still helps.
Its deadline is the solve budget, with a floor of 0.5 s.

**Budget.** The solve budget is 2 s (`DEFAULT_BUDGET_S`). The search checks the clock at every
node. When the budget runs out, it returns the smaller of the incumbent and the greedy cover over
every stop, flagged as not exact. A budget spent before the search starts returns the greedy cover,
flagged the same way.

**Exactness.** A cover is `exact` only when every group's search finishes inside the budget and
the cover meets the demand. A cover short of demand is never exact.

**Plan.** `plan` caps each SKU's demand at its on-hand copies before the solve. Every owed copy is
then walked or listed in `shortfall`. A SKU whose chosen stops do not reach all its on-hand
copies is listed with `on_hand` set to the count walked.

### Why this formulation, and what it costs

Branching on section index did not finish a full-ledger instance in 30 s. Branching on the scarcest
SKU, over dominance-reduced stops, does. The difference is the formulation, not the language. No
solver library is used. `requirements.txt` argues every dependency it carries, and a millisecond
solve does not earn a new one.

The solver earns its place on the ticked subsets the owner walks. A design argued on the whole
ledger would be argued on a number that shrinks as the tick list grows. On the owner's store,
greedy has matched the optimum at every size measured.

**Measured** on the owner's store, from a read-only copy: 97 walkable orders over 65 sections. The
solve takes 0-2 ms and is exact. The whole plan takes 64-101 ms. The earlier dominance rule dropped
7 owed copies on that store. This rule walks all of them, at 1 to 5 more stops. Sparse synthetic
walks can reach the 2 s budget and return a valid cover with `exact: false`. The harness does not
assert timing. A timing assertion on a shared CI machine is a flake, not a guard
(`harness/tests/t11_walk_plan.py`).

### Where it runs

**Server-side, in `pipeline/walkplan.py`**, for three reasons.

- This repo forbids pipeline logic in the browser. "Which copies satisfy which demand" is pipeline
  reasoning over inventory.
- The harness can test it. A browser solver is reachable only by a Playwright suite, which
  `make design-check` keeps off the commit path. A case over a seeded store runs in `make harness`.
- It works on one snapshot its caller passes in (`plan`'s `inventory` and `ledger`). It reads no
  file, takes no lock and writes nothing. A client would need the whole inventory to do the same
  arithmetic, which is the second store this repo does not have.

The client already holds every pick after `POST /orders/picks`, so a browser solve would add no
request. It is refused for the three reasons above, not because the data is absent.

## 7. The route

```
POST /orders/walk-plan
  { "keys": ["source:number", ...],        required, non-empty, capped at ORDER_PICKS_LIMIT
    "cost": "sections" }                   optional, defaults to "sections", one legal value
```

The body carries the keys, because an order key is `source:number` and a number may legally carry
a colon. The route follows `POST /orders/picks`. It takes one `Store().read()` snapshot, takes no
lock and writes nothing. A key the ledger does not hold is **skipped, not refused**. An empty
`keys` list is **refused, not answered empty**. An unknown `cost` is refused by name, with the
legal values in the message.

The answer is `WalkPlan` in `app/src/types.ts`:

- `cost`: the cost function's name.
- `stops[]` (`WalkPlanStop`): one reach each. It has `key`, `box`, `box_name`, `section`,
  `section_name`, `pooled`, `game`, `order` (1-based, the drawn order), `span` and the box total,
  so the span chip can read `#242–284 of 987`. Its `takes[]` (`WalkPlanTake`) carry `sku`, `name`,
  `number_display`, `wanted`, `for[]` (the orders that want it, each with `owed`) and `copies[]`.
- `shortfall[]`: SKUs the store cannot fill, with `wanted`, `on_hand` and `short`.
- `counts`: `stops`, `boxes`, `copies`, `sections_considered`, `sections_candidate`, `exact` and
  `solve_ms`.

**`copies` carries every on-hand copy of that SKU in the whole store, not `wanted` of them.** The
stop's own copies come first, densest first. Every other copy follows in box-walk order, by box and
then by order key (D294). D93, D97 and D212 hold: the machine ranks, the person reaches. The plan
says how many to take. It does not pick which.

Each copy is a `WalkPlanCopy` with its `key`, `state`, `has_photo`, `capture_id`, `cid`, `here`
(the copy stands at this stop) and full `place`. The route reads the store-wide copies from the
snapshot it already holds. It never calls `search()` per card. On a large walk that would be one
whole-store read per card.

**Two registers, not one.** `stop.takes` rank densest first (`count` descending). That is which
card to reach for first. A take's `copies` rank front to back, by slot. That is which copy of one
card, once a hand is at it.

**`cid` is on each copy**, so the walk addresses a photograph by the card's own name (D172, D183),
as `#/inventory` and `#/fulfillment` do.

**The route uses the ordinary `_Places`.** It is lazy per box. It runs once per walked set and
covers only the boxes the plan touches, which the solver keeps few. So the neighbor decoration is
affordable here. `do_orders` uses a narrower constructor, because its picks span most of the store.

**`exact: false` is reachable.** The solver takes a wall-clock budget (`DEFAULT_BUDGET_S`). When it
runs out, the best cover found returns, flagged. No screen draws the flag today. **That is
unbuilt.** A silent fallback to greedy is the failure the field exists to prevent. A screen that
draws a plan should say the plan is a good one, not the best one. The harness asserts that `exact`
can be false (`harness/tests/t11_walk_plan.py`).

## 8. The screen

`#/orders` is one screen (section 13). The walk is not a separate mode with its own tab. Selecting
an order in the rail starts its walk at once, as opening a box in `#/inventory` does. The rules
below hold for the walk in that screen.

### Selecting

- **Nothing is ticked by default.** The operator names who the walk is for, every time. With no
  order selected, no walk runs.
- **A tick does not survive a filter that hides its row**, and filtering back does not bring it
  back. The stored set is pruned. A render-time intersection would hand the tick back when the
  filter clears. `app/tests/orders.spec.ts` asserts both directions. The walk says how many buyers
  a filter took out of it (`walkNote`).
- **The bulk tick controls act on the rows in view**, because only those rows can hold a tick. One
  control toggles every shown buyer into the walk (`Walk N`, and `Stop` when all are ticked).
- The walked set is the selected order plus every ticked one. The walk covers the orders that own a
  walkable body (`ownsAWalkableBody`), not only the open ones. A completed order can still owe copies.
  Where this spec sets shipped orders apart from open ones, it means completed orders with copies
  unrecorded. A shipped order that has not completed is open, and counts as open (D063).
- **Opening a buyer is not ticking one.** `#/orders` opens the first buyer in the list on its own,
  as `#/inventory` opens its first box. The tick set stays empty. On a phone no sheet opens by
  itself.

### The plan moves when the walked set moves, on a return, and on each write's answer

`app/src/OrdersWalkPane.tsx:useOrderWalk` fetches `POST /orders/walk-plan` again when the key set
changes. A press that leaves the key set unchanged fetches it only after a failed read: Try Again,
or a buyer already walked pressed again. On a return (window focus, or the tab becoming visible) it fetches
once more, after a 300 ms debounce and silently. A write's answer sets its own order's `owed`
(`applyOwed`) and the refreshed places, and nothing else on the plan moves. A plan is drawn and sold
from only for the walk it was read for. While a read is out, the old plan stands dimmed. A read that fails for another walk leaves no
plan: the card panel says so and offers Try Again. A failed read for the same walk keeps its plan. Where an order has left the
key set or come back, a toast then says so and offers Try Again.

**An order that a press of this walk was for may close and leave the key set, and the walk is the same walk**
(`closedInWalk`). That holds whatever the store answered the press: a sale, a refusal because another screen had the copy,
or no answer. A press is for every order of its pick, so a sale that the other screen recorded on another of them counts
too. So it is when that order comes back, as after the Undo. The sold and refused rows and their Undo stand through both,
also when the plan read that follows fails. A partial sale followed by a stand-down of the rest of that order therefore
keeps the same walk. An order that leaves while it can still be walked, as an unticked buyer's does, or one that no press
of this walk was for, starts another walk. Unticking a buyer whose orders this walk already closed changes no key, so that
buyer's rows stay. When the last open order of the walk closes, the walk reads Done, and the toast's Undo and `U` undo the
sale.
The screen's re-reads after a write (`useRereadOnWrite` in
`app/src/Orders.tsx`, whatever the write's outcome) re-read the orders and the store, not the plan. The
walk's own Undo, and a write made on this screen off the walk (a pull, a hand fill, a stand-down, a
reopen and their undos), also read the plan again, whatever the write came to. An
answer for any other key set is dropped, whenever it lands. There is no `Re-plan` control. A new order that arrives is not in the walked set, so it does not touch the
walk.

**A read for the same walk does not choose again** (`holdWalk`). The walk keeps its stops, its
copies and their order. It takes each card's place from the answer, matched by card id (D172), and
the `owed` and listing figures. Once nothing owes a card the answer names no copy of it, and the
places come from `POST /inventory/copies`, with their neighbors from each of those boxes
(`readOnHand`). A sold copy lowers what its take still asks for. A copy taken
elsewhere counts as picked only as far as the orders owe that much less. A sale taken back on another
screen raises it, and that copy is offered again. A card the walk never listed joins its take as a
spare. A copy moved to another box, or to a section that is not its stop's, no longer covers its
stop, and becomes a spare at its new place. A renamed box or section renames its stop. The walk takes
the answer as a new plan only when the held copies cannot cover what is owed, the answer's
`shortfall` for a held card grew, or a card is owed that it does not hold. A new plan for the same
walk keeps the rows this walk sold, with their Undo (`keepingSales`). A kept row whose pick the answer
does not list keeps the card's other copies as spares, so On Hand still counts them, also where the read of the copies on
hand failed. A press refused because
another screen sold or pulled the copy first is no sale of the walk's: its row reads Sold, the
line still asks for the copy, and the walk reads the plan again, so a shortage that the refusal
shows is drawn at once. A new plan keeps that row too, so the card pane never steps to another
card's Mark Sold under the pointer. Where no line can ask a copy of the card and the store is short,
the list and the pane's chip say `N short` alone. A read that a write overtook changes none of the held
rows, and is asked once more when the write line is empty.

While the walk holds its stops, a copy that leaves the store marks its own row and moves nothing
around it (D313). The stop stays in the list even when every copy in it has left the store, because
removing it would move the rest. A toast is the ceiling of the interruption. `CopyAlreadyPulled` has the same shape: the row
that lost marks itself.

**The freeze is about RANKING, never about where a card sits.**

- **Held while the walked set stays the same:** which places the walk visits and which cards it
  asks for. Also the order of the stops, the rows and the copies. Neither a pull nor a return
  re-solves anything, while the held copies cover what is owed. This is D181 and D313 applied to the
  walk.
- **Refreshed on every pull, for the rows still ahead in the box that changed:** the card's
  neighbors, its own number and its position bar. These are not the plan. They describe a card that
  is still the same card at the same place in the list, said correctly, not stale.

The walk's own normal operation forces this. The solver packs a walk into few drawers, so two cards
at one stop are likely to be neighbors. Pull the first, and D58 renumbers everything after it in
that box. The second card's neighbor line would then name a card that is gone. So **all positional
facts refresh together, or none do**. A line between them would be arbitrary, and they come back in
one query.

`POST /orders/pull` takes `refresh` and answers `refreshed`, in both directions. `refresh` is a list
of `{box, index}` that the caller still draws and is not pulling. It carries no `capture_id`, because
nothing is aimed at. `refreshed` is one post-write `Place` per position whose box the press touched.
`refresh` has no length limit, so it never refuses a sale or its undo. A position in any other box is skipped. `places` stays the pre-write receipt. `useOrderWalk` puts
`refreshed` onto the held plan's own copies, so each copy has one place, and the list, the section
title, the pane and the buttons all read it. An undo also asks about the card that is coming back. A
row that has gone keeps its neighbor line. Where a box read for neighbors fails, a card still in its
box and section keeps the ones the walk holds (`withHeldNeighbors`).

**A copy that is no longer there prints no card number**, because that number is now the next card's.
Its row reads `Card —` and names no number on its button. Its ruler ends where a copy still in that
section says the section ends. With no such copy, the section is as long as the copies that left it
make it, one card shorter for each (`closedUp`). The list prints the numbers of the copies still
there. A picked line, and a line with no copy still there, prints `—`. The list's slot keeps the room
of what it first drew. The section title counts from a copy still there, and says no count where the
section has none. A copy that left on another screen keeps its row, reads Gone, and offers no press:
the answer does not say whether it was sold, retired or removed. A line that wants nothing reads Not
needed in the list and Not Needed on the pane's chip, unless it is the one to say the card's shortage.
Where a press found its copy already sold on another screen, or got no answer and a read then showed
the copy gone, and its stop holds no other, the line reads Gone in both places instead, because the
card may still be needed or the store may have sold it for this order (`goneFromStop`). Where a press
got no answer and the last read said nothing of the card, because the plan names it nowhere and the
on-hand read failed, the line reads May be sold in the list and May Be Sold on the chip (`saleUntold`).
The stage then says Could not read where every copy is, and its Try again reads the copies and the walk
plan. The line is never folded as picked. It prints `—` for its card numbers. A line that wants nothing, and a filled line whose orders owe no copy of the card,
offer no Mark Sold, by press or by key. Their digit key sells nothing and says why: "Nobody here still
owes a copy" where no order owes the card, and that the walk asks for no copy of it here where one
still does. One such refusal stands, and another press brings it in anew (`toastOnce`). A card no line wants is muted in the strip and carries no count. Start Walk stands on the
first stop. A tick and a re-read keep the place.

Nothing here may move anything on screen (D313). A refreshed fact changes the text inside a row that
is already there, at a height already reserved. A row that grows or shrinks on another row's press is
this rule built wrong.

### How a row closes

A copy is pressed with **Mark sold**, the same button and word as `#/inventory` (D57). On this screen
the press also records the copy against an owing order. D212 says no order claims a copy, and the
write refuses a full line.

- A card says its total once (D279, D212): its first line still to pick says **Pick N**, and no line
  says "of". `N` is capped at what is on hand (`take.copies.length`): it must never count a copy that
  the store does not have. Every other line of the card says **M here**, the copies to take at its
  place, and the first line says it too where `M` is under `N`. These are the pane's and the strip's
  own figures. A filled line reads `Picked`, with the count it asked for.
- The pane's figures stand on their own line under the card head, the number to take first
  (`.orders-take`). Where the walk holds several buyers, the names follow: two whole names on a wide
  pane, one on a narrow one, each with what that buyer is still owed of the card, and `+N Buyers`
  opens every one of them over the page. A buyer who is owed none keeps the place: a check where the
  card was picked for them, and **Not Needed** where it was not, such as a line closed with Not
  Shipping. Where the line asks for nothing and the chip says Gone or May Be Sold, that word stands
  there instead. A long name wraps and is never cut. Where a return finds a buyer owed none and the orders
  read still says they are owed, the walk reads the orders for this word alone (`readWalk`): the buyer
  list, the figures and the walked set stay as they were.
- A fact on the pane's facts lines (number, set, game, finish, rarity, state) shows whole or leaves.
- **A card's shortage is said on one row**: the card's last line that wants a copy and is drawn
  (`shortSharesOf`), so a line that Hide picked folds hands it to another. It reads "N short".
  The figure is the walk plan's `shortfall`, because a return reads the plan and not the orders
  (`useWalkShorts`). It leaves out what only shipped orders want, so shipped orders are never short
  (D63). A sale in the walk leaves it as it is. The orders read can only lower it: after a stand-down
  or a hand fill. The pane's chip reads the same figure, beside "Picked" on a filled line. "Not in boxes" in the buyer's panel, its Manage
  sheet, the strip and the missing cards takes the larger of this figure and the orders read's own, and
  "to pick" loses those copies (`withShorts`). Where the orders read's figure for a card has not
  moved since the plan first said its shortage, or since the last return to the window, the plan's is the newer
  one, and they take it even where it is lower: a copy that came back is missing nowhere. A buyer with a missing copy on an order
  still to send reads no "Ready" (section 14).
- **What a line still asks for has one function** (`stillAsked`): wanted, less what this walk sold for
  it, less what was waived. A sold copy counts for one line and no more (`askedNow`): the line it was
  pressed at, whichever stop's copy it was. A sale past what that line has room for counts for the
  card's next line that is still short, in the walk's order. **A line's share moves at once**: where a
  sale or a copy gone leaves a line's stop without the copies it still asks for, a line of the card that
  holds them takes them on, so that line can read Not needed. The walk works this from the plan as first
  drawn each time, so an undo gives back what the sale moved. The list row's `N`, the pane, the strip's badge, the
  next place and the walk head read it, and a card's badge is the sum of its lines. A card that asks
  for nothing more shows a check in the strip, with no number. A
  return does not read the orders, so for a card with a copy sold or gone, `M` follows the held plan
  (`walkOwedOf`) and the walk head counts no more than the walk asks.
- A row whose pick holds copies for shipped or completed orders also says "N on shipped orders", last in the row,
  so the person pulling is told. It says it of a shipped order that is still open too, and so do the head and the
  buyer's panel, though "to pick" counts that copy as well. Orders whose cards have not gone out take the copies first,
  in walk order, so a card's last rows carry the share. It is worked out when a plan is read, and again when an order in that plan ships while the walk is
  up: a row then takes the line at once and grows by it. A picked row keeps its words. Every row of a card that a shipped order wants holds the line, unseen
  where the share is none, until the person changes who is walked (D313). A card in two conditions says the
  condition on its rows.
- **Undo is per copy and has no clock** (`docs/specs/undo.md` §2-3, D164). A copy's `Undo` stays until
  a newer pull takes the "newest" rank from it, or the walk resets. `UNDO_WINDOW_MS` is only the
  toast's own lifetime.
- **The pane does not advance itself** (UN-6). A new card must not light under the finger that just
  sold. The sold copy's row turns into `Undo` in place (D57). Nothing else moves (D313). The operator
  steps on `J` and `K`.
- **Hide picked folds on a press, never on a sale** (D304, D263, D313). A sale that lands while it is
  on leaves the row in place. It folds at the next press or load. The count on the toggle is the rows
  it hides, or, while it is off, the rows a press would hide.
- **A stop can hold more candidates than a take wants.** Then the row says `(either)`, because every
  copy is fungible. It never picks one for the operator (D97).
- **The plan's `owed` and each write's answer decide which order a press records against.** The walk
  keeps no tally of its own. `_walk_plan_order_ref` puts `owed` on every ref: the ledger's own
  `outstanding`, zeroed for a stood-down line. Each sale and undo answers with its order's `owed`
  (`do_order_pull`), and the walk sets its held figure from that answer (`applyOwed`). A sale still
  queued or sending is taken off first (`unansweredOf`). A press is recorded on an order whose cards
  have not gone out before one that shipped or completed (`app/src/orderBuyers.ts` `pickRank`): an open
  order not shipped, then an open shipped one, then a completed one that still owes. Within one of those
  ranks it takes the ref whose remaining
  (`owed` less those sales) is smallest and still positive. It returns `null`,
  never `for[0]`, once no ref owes. Ties go to the order placed longest ago. The order closest to done
  is the one a single short copy most likely finishes. `pickOrderFor` must never fall back to
  `for[0]`, because that sends presses to an already full order (`over_fulfilled`). This rule decides
  only which order a press records against. It never decides which physical copy answers it. Do
  not put the options "decide at Start, keep live, or ask at the press" to the owner again.

### Leaving mid-walk loses nothing

**A pull is banked at the press.** `store/orders.py:record_pull` writes to the ledger when the button
is pressed. A walk abandoned after three pulls has three pulls recorded. **The next plan asks only
for what is still owed**, because demand is `quantity − progress.recorded`. A half-filled line shrinks
and may re-route. That is a new plan over what is left, not a plan that changed under a hand.

### The shortfall

The plan reports the SKUs the store cannot fill, in `shortfall`. `#/orders` draws that state per line,
as reason chips and in the buyer's own figures (section 14). It also names each missing line with its picture, without
opening any sheet (section 18, "The missing cards").
`Fulfillment.tsx` counts `plan.shortfall`, so its empty state never claims that nothing waits.

## 9. What is deleted

- **`WalkCards` and the sentence block.** Counters replace them.
- **`buildWalkPlan`.** It grouped by box, ranked by density, covered one order and tallied sections for
  display. It was a sort. The plan is a cover with multiplicities across many orders. Nothing of its
  shape survived the change of unit, scope and objective.
- **The `By order` fold as a hidden ranked view**, and `buildWalk`'s grouping. The client renders `stops`
  as the route sends them and derives none.
- **`WalkSelect`, the mode strip, `PullMode` and `HubState.mode`.** The rail is the selection.
- **The walk-only pane and row.** `#/orders` reuses `CardPane` and `CardLocations` whole (D304). The
  walk-only stop, take header, copy row, bars and pill were deleted, not adapted.

## 9a. Rules from the first builds

1. **Do not design a walk-only row.** `CardLocations` already draws the photograph, the position bar and
   the neighbors. The taxonomy on every row is the defect this document exists to remove.
2. **A list of orders needs the controls the order list already has.** Search, status filter, sort and
   tick-all belong to the one list the operator reads (section 12).
3. **Verify a screen against volume.** A small fixture hides defects that show at hundreds of orders.
4. **`make check` does not run the browser suite.** `make design-check` is outside it. Check the
   verdict's own `counts.total`. A `PW_ARGS` `--grep` with spaces silently becomes a file filter.
5. **D97's "N orders complete in this pass" head figure is gone.** The walk holds no pass. D97's argument
   is unanswered, not repealed. The owner ruled the figure is not needed now. A rebuild could count it off
   the presses of the walk.

## 10. What this gives up

- **The plan can be worse for a hand already at a drawer.** A constant per-section cost cannot know where
  the operator stands. A plan of 14 sections may send them back to box 1 after box 6. Section 5 says why
  that cost does not fit this formulation.
- **Fewer sections is not always less work.** A section with 70 cards costs the same as one with 33. That
  is the price of the flat-cost ruling. A second cost function would address it first.
- **The plan does not refresh mid-set.** Ranking is held while the walked set stays the same, and the
  held copies cover what is owed. The remedy for a drifted plan is to change the walked set, which
  re-solves it. Every pull is already banked.
- **A second operator is worse off than today.** D212 named this. Two hands that pull at once learn of a
  conflict only at `CopyAlreadyPulled`. This design does not address two hands.
- **The minimization is invisible when it does nothing.** At full walkable scale it selects every candidate
  section, and the operator cannot tell a solved plan from a listed one. Nothing on screen distinguishes
  them, by design. A badge that says "optimal" would be noise where it is trivially true.
- **A collapsed row hides its copies.** The map D97 argues for is one press away, not on screen.
- **One more route on the order path.** `GET /orders`, then `POST /orders/picks`, then `POST /orders/walk-plan`.

## 11. What would reopen this

- **The owner asks for a different cost function.** A per-section constant is a table entry. Anything that
  depends on the operator's position is a reformulation.
- **A ticked set that does not solve exactly.** `exact: false` in a real answer means that the solver's
  budget, bound or formulation is the subject, not the screen.
- **A second operator.** Two hands change what a held ranking is worth. D212's own reopening condition is
  the same one.
- **A copy going mid-walk turns out to be common.** The absence of a `Re-plan` control rests on the owner's
  estimate that it does not happen. A count of `gone, skip` rows over real walks would settle it. If it is
  not near zero, the control comes back as a press. An automatic recompute stays refused while the held
  copies cover what is owed.
- **Sections stop fragmenting.** The objective assumes sections are finer than boxes. A store that stops
  sectioning makes the cost function equal to counting boxes.

## 12. One screen, and the list that is already there

**The walk selects from the list the operator already reads.** That list is the selection. There is no
second list behind a tab.

- **The left column is the orders**, with every control the list has (search, status, sort) and a tick per
  walkable row.
- **The main column is the walk.**
- **No mode strip.** `By buyer` and `Walk the boxes` are one screen. The filters that once hid when the walk
  began are the selecting tool now.
- **A filter narrows what the walk covers**, because the list and the selection are the same thing.
- **The walk covers the walked set.** The list may keep filtering, sorting and unticking. A change to the
  walked set re-solves the plan (section 8).

## 13. Orders is inventory's screen with orders in the rail

**The owner ruled:** walking an order is a tailored prompt that still uses the inventory engine. The left
portion of the inventory screen turns into orders, and the sort is by density. The walk uses Inventory's UI
and words exactly. **Do not design a stop, a row or a walk-only component where Inventory already has one.**
If the walk needs something the card pane does not draw, add it to Inventory, and both screens get it.

**`#/inventory` is not touched.** `#/orders` is its own row (D274) and takes Inventory's skeleton: the rail,
the card pane, the strip between them and the header. The layout, the row detail, the pane and the phone order
are D304's. D220 and D274 hold the arguments.

### The header

Inventory's: `Orders`, one line under it, and a count chip at top right.

### The rail

1. **The search slot:** the buyer search, the status select and the sort (D296).
2. **Where Inventory lists boxes, Orders lists orders.** One row per buyer, with the buyer, the placed date,
   what is left with its bar, and the status. A tick sits beside each walkable row. Clicking an order selects
   it, and its walk starts at once. Ticking others joins them to the walk, live, and each tick re-plans. The walk has a `Start Walk` button with an `N buyers` caption (B17, built). Clicking B while walking A replaces A. The walked set is the selected order plus every
   ticked one.
3. **Where Inventory shows the box panel, Orders shows the selected order's panel.** It has the order id, the
   buyer's name, `Manage`, the status pill and the census figures in the kit's `bn-stat`. **Behind `Manage`**
   are the Add orders well (fetch and paste), the fetch receipt, the status picker and both stand-down prompts.
4. **The strip:** `collapse all`, the section count and `Hide sold`, as Inventory draws it. `Hide sold` reads
   Inventory's own stored key (D132).
5. **Where Inventory lists sections and cards, Orders lists the walk.** Boxes and sections come in density order
   (the solver), the cards sit under each, the current card is lit, and sold copies fold under `Hide sold`. A
   press on a card lands on it. `J` and `K` step through the walk list.

### The main pane

Inventory's card pane: `CardHero.tsx:CardPane` for the head, and `CardLocations` for every on-hand copy with its
position facts. The walk's chosen copy comes first (D212). The copies in the section the operator stands in come
first. The order is held for the walk (section 8). A sale refreshes the positions as Inventory already does. No
Details fold sits on this screen (D304). The card's details table stays on `#/inventory` alone. **`Mark sold` is
the button and the word.**

### Words

Inventory's only: box, section, card, copy, on hand, sold, Mark sold. The buyer row's "all pulled" reads "all
sold". The order pill reads **`Ready`**, one word. A typed middle dot is in no string (D218).

A nameless buyer's name slot reads `MM-DD-YY_XXXXX`. `app/src/orderView.ts:unnamedBuyerLabel` composes it once: the
group's placed date in UTC, an underscore, and the last five characters of the group's most recent order id.
`BuyerRow`, `OrderPanel`, the phone rail chip and the Manage sheet's title all read it. A nameless group holds one
order today, because `orderBuyers.ts` keys a nameless order on itself. The full id stays in the order slot alone.

### Answers after review

- **Copy budget (D284).** The reused pane carries Inventory's vocabulary. Hiding facts on one screen would make the
  two panes differ, so the words are kept.
- **`#8 of 34` is the whole caption on every screen**, with no `so far`. The section line reads `card 7 of 14` for a
  growing section and `card 7 of 14 slots` for a settled one.
- **The pane's `market` and `listings` facts come from the same reads as `#/inventory`.** `POST /inventory/copies`
  answers `listings` beside `cards`. Unknown: where in `Orders.tsx` the market read is wired today.
- **Small readings that were defects.** A buyer row's per-order pill shows the status word, not the order's number.
  "Hide unknown SKUs" filters `sku_unseen`, the "Never seen" chip's own reason. The bulk tick controls read "Tick
  shown" and "Untick shown", as `#/inventory` says.

## 14. The screen's own arithmetic, one formula, one unit

**Every count `#/orders` draws over a set of open orders reconciles in one unit: copies.** Work this formula SKU
by SKU, over the lines of the set, then add the SKUs up:

```
owed = pick + not_in_boxes
not_in_boxes = max(sum of line.outstanding, owed - on_hand), never above owed
```

- `owed` is the sum of `line.owed`. What the orders still want. A stood-down line adds nothing.
- `not_in_boxes` is one figure for the SKU. Every order that wants a card is offered every copy of it (D212), so two
  orders over one copy both answer `outstanding: 0`. The shortage is theirs together, and no line's.
- `pick` is the rest: `owed - not_in_boxes`.

The headline, a buyer's figures, and the walk's head, chip, strip and missing list all work it in one place
(`app/src/orderBuyers.ts` `copiesBySku`), each over its own set. A line's reason still says why that line came up
short: `no_copies_on_hand` or `short` (nothing left on hand), or `sku_unseen`, `sku_unknown` or `not_a_single`
(never carried, or sealed product). `statusOf` ranks a buyer by the reasons.

The share of the same SKU for the orders whose cards have gone out, a shipped one still open included, is
`min(their owed, on_hand - the other orders' owed)`, never below zero (D63). It is said as "on shipped orders", in the
head, the buyer's panel and the walk row, and never added to `pick`. The orders still to send take the copies first.

The header and the walk's count answer two different questions. One counts the whole store. The other counts only
the walked subset. Neither said which question it answered, so together they read as one contradicted claim. The
header states its own breakdown once (`verdictOf`). It is a stat row like Inventory's box panel: copies owed,
buyers, to pick, and not in boxes, all over the open orders, a shipped one that is still open included (D063). A completed order that still owes copies stays walkable and is counted in none of them. Each label names its unit, so a copy count never reads as
buyers. A reader can see the identity holds without the walk's number matching. A buyer row draws its owed copies as
a bare number, and the header says the unit once. The opened buyer's pane splits that number into to pick and not in
boxes, then sold. A buyer with both open and shipped orders also reads the cards on shipped orders, the sum of what the
walk rows say. An open shipped order's copy is in "to pick" too, so "to pick" and "on shipped orders" do not add up to
the walk's copies.

The pill of a buyer walked for shipped or completed orders alone reads "Shipped". Where none of them is open and a
copy of theirs is recorded on an order that the feed has not shipped (`hasCopiesToShip`), it reads "Done" instead.
Such a buyer has no state in the "Show" facet and no ready lead. "Partly picked" lists one only for a copy the store
cannot give, and with nothing sold its row says "short", not "still owed". While shipped or completed orders keep a walk
going after every other order is filled, "Go to Shipping" stands under its rows. A walk that can end so holds the foot's
room from the first paint, unseen, so the press covers no row when it comes. It stays at the foot of the walk column
while the rows of a held column scroll behind it.

While a buyer has an open order whose cards have not gone out, only those orders decide the pill, the "Ready" facet with
its count and the ready lead (`statusOrdersOf`). The figures still count every open order, and "Partly picked" still
lists the buyer for a copy a shipped order is short of, because Home counts it.

A buyer row says "Shipped" in plain text, or "N shipped" for a buyer of several orders, for each order that shipped
and is open or filled. Cards to Pull says the same word over a card an open shipped order wants, and on that order's
line of an open card. A copy's Wanted mark names the order that a sale would be recorded on first (`pickRank`), then
the oldest.

A buyer chip must not disagree with that buyer's own figures, save that it leaves out a shipped order beside one still
to send. A stood-down line makes no buyer short and is in no
chip's count (`statusOf`, `lookWords`). `lookWords` sums every reason's `outstanding`, never
`owed` and never only the loudest reason. One reason explains the whole total, and the chip names it ("7 short"). Two
or more reasons together read "N review". A shortage the buyer's own orders share is no line's `outstanding`. It
counts as "short": the chip adds it, and a buyer whose lines can each be filled alone, but not all together, is not
ready. A shortage two buyers share leaves each buyer's own figures and chip as they are. The "Partly picked" filter
lists both, because Home counts their orders. A row listed for that shared copy alone says "shares a short card".

A shortage the walk plan knows and the orders read does not counts as "short" too, and the chip adds it
(`statusWithUnboxed`). A copy the newer plan finds back leaves the count. A buyer who is short reads "Partly picked"
only with a copy picked (D304). With none picked the pill reads "N short", the "not in boxes" figure beside it. The
buyer's pill over the walk holds the width of "Partly picked" whatever it says, so no return, sale or Undo changes its
box (D313). An order's row in Manage reads "Short" where its unfilled lines are only short of copies or have none
left, and "Partly picked" once a copy of it is sold.
An order that wants a card its buyer is short of does not read "Ready" there, and a card the newer plan finds every
copy of leaves no order "Short" for it. Nor does a line of it read short or say that no copy is left, so it offers no
stand-down press. A stood-down line of an opened order says "Stood down", with
no remaining figure and no press. The narrow chip over the walk says no "0 cards to pick" before the next place.

Orders chips keep their form and have a hover text box that explains each one (B16, built).

## 15. Every copy is fungible, and the row says so

A take's slot list can outnumber what it wants. `wanted = 1` over two candidate cards at the same stop is not an
error. It is D212 reaching the row. Without a word, a row that prints both card numbers reads as "take both". So
`OrdersWalkPane.tsx` appends `(either)` only when the stop holds more candidates than the take wants. It never picks
one for the operator (D97). It says the choice is free.

## 16. The walk rejoins Inventory's own components

`D304` (orders walk reuses Inventory's rows) names where the built screen drifted from D220 and D274. This section
holds the one argument that belongs in this spec: the sort key.

**The sort key changes, and only in `plan`.** `StopKey.walk_order` has four callers in `pipeline/walkplan.py`. Three
are the solver's own determinism and stay untouched: `_dominated` (the order dominated stops are dropped in), `_greedy`
(the order candidates are offered in, which breaks ties) and `solve` (the supplier order the exact search walks). The
fourth, `plan`, is the drawn order. A change to `walk_order` itself can change which stops the solver picks on a tie.
That would change what the walk holds, not only its order.

So `plan` alone changes. Its key is `_drawn_key`: `(pooled flag, density, natural name key of inventory.box_title(box),
section)`. Density is `Stop.copies`, the count of cards the stop's takes already ask for. The box name breaks a tie
only, in natural order, so "WB1 R2" sorts before "WB1 R10". The name is never the hidden box number (D259). Pooled
stops stay last.

Every reader of the drawn order follows the wire:

- `do_order_walk_plan` and `_walk_plan_stop` serialize `result.stops` in order and send `order`.
- `OrdersWalkPane.tsx:rowsOf` sorts nothing of its own.
- `app/src/Fulfillment.tsx` folds `plan.stops[].takes[]` to one entry per SKU, and the screen must keep first-seen order
  wherever a person sees it.
- `app/src/orderView.ts`'s "Fewest drawers" buyer sort reads counts, not order.
- `harness/tests/t11_walk_plan.py` asserts that `order` is contiguous from 1, and has a case with two boxes whose number
  order and name order disagree.

## 17. How each screen ranks a search — one shared record

Inventory and the Orders walk both lead with section density. They break a tie the same way. D132 (Inventory) and D304
(the walk) each point here.

**Inventory's box rail under a search** (`app/src/BoxBrowse.tsx`'s `order`):

1. Main key: the most LIVE copies of the answer in the box's best section. A box is ranked by its fullest section,
   never by its total. Only the best rank tier that still has a live copy counts.
2. Tie: the box's natural name (`boxTitle`, digit runs compared as numbers, so "Box 2" comes before "Box 10").
3. Then the box's own `bid`, newest first, then the box number.

**The Orders walk** (`pipeline/walkplan.py`'s `_drawn_key`):

1. Main key: `Stop.copies`, the density of the section. Pooled stops last.
2. Tie: the box name from `box_title`, in natural order (`_natural_key`).
3. Then the section number.

**With no search**, Inventory ranks by this device's box recency, then `bid`, then the box number (D132). The walk has
no no-search order.

**Inventory's rail filter.** "In stock only" lives in the rail's filter menu, on by default, and is marked only when it
is off. With the rail folded, no mark shows. The owner accepted that.

**The order is frozen once taken** (D181, D313, `app/src/frozenRank.ts`). A copy that left since the order was taken
still counts for its section. So a sale never re-ranks a list under the hand that made it. The walk's ranking is held
the same way (section 8).

One difference stays. Inventory's natural sort is the platform's `Intl.Collator` with `numeric`. The walk's is
`_natural_key`. Python and TypeScript cannot share one function. The two agree on digit runs and case, and may differ on
punctuation and accents.

## 18. Design pass: why Orders reads a step behind

**Status: C is built. A and B are not built.** The owner picked C. A is inside C. B is dropped. The prototypes sat on
scratch branches `scratch/orders-pass-a`, `-b` and `-c`.

### What the good screens do that Orders does not

This list describes the screen before C. Measured against `#/inventory`, `#/` and `#/revenue` at 1440 and 820, in both
themes, on the demo mirror:

- **One hero.** Inventory gives one pane most of the width: the card's head, three big figures, then the photograph
  beside every copy's location. Orders splits the width into three near-equal columns, so no column leads.
- **The two halves of Inventory's hero are torn apart.** Orders draws the locations inline in the middle column and the
  photograph in a narrow right column. Below the photograph the right column is empty.
- **The order is never seen whole.** Sales and Home lead with photographs. Orders shows one photograph at a time, and
  folds the cards no box holds behind "N more elsewhere" or a count.
- **The rail is not Inventory's rail.** Inventory's rail is a short list, the open item's panel, and its card list, one
  line a card. Orders puts the open buyer's panel and walk in a second column, beside a full-height list.
- **The press is small.** Mark sold is an icon press inside each location card, repeated down a long scroll. Home has one
  clear primary press.
- **Kit use is good, motion is good, stability holds (D313).** These are not the gap.

### The directions

- **A, Inventory's hero.** The section 13 skeleton, drawn as written. The rail holds the buyers, the open buyer's panel
  and the walk, one line a card. The pane is `CardPane` with `CardLocations` as its `detail`, photograph beside every
  copy. Fixes hierarchy, the empty column and the split hero. Cost: the walk rows lose their inline locations. The pane
  draws every copy of the card, so spares are no longer folded. The digit keys must follow the pane's order.
- **B, the order as photographs.** No card pane. The open buyer's whole order is a grid of photo tiles in walk order.
  Each tile has its section, card numbers and Mark sold. The cards no box holds close it as a list. Fixes "never seen
  whole". **Dropped:** a one-card buyer leaves the pane mostly empty again. The location ruler is lost. It departs from
  section 13.
- **C, A plus the order's strip.** A, with one row of photographs above the hero: every card in the open order, in walk
  order, ticked when picked, the current one ringed, and the count no box holds at its end. A press shows that card in the
  hero. Not drawn for a one-card order. Fixes everything A fixes, plus "never seen whole". Cost: A's cost plus one component.

### Pick

**C.** It is Inventory's screen, as section 13 asks, so the two screens stay one design. The strip answers the one question
Inventory never has to: what does this buyer get.

### What C is, as built

- **The rail** holds the walk, then the buyers. The walk is the open buyer's panel and one line a card to pick. Where
  cards are missing too, they end the walk list. It sits above the buyer list at 1440 and 820. A walk line carries no
  copies.
- **The fold is back.** The strip shows one buyer's cards, not the sections to hunt across checked buyers. A button in
  `.orders-walk-tools` reads "Fold N sections", or "Open N sections" while any section is folded. It sets every section at
  once. A press on a section header toggles that one. Folded, every header shows at once.
- **The walk re-reads once on return.** When the window regains focus or the tab becomes visible, `useOrderWalk` asks
  `walkPlan` again. Both events make one debounced read. It is silent, keeps the held stops and copies and takes their
  places from the answer (section 8), and never polls.
- **The pane** is `CardPane`. `CardLocations` is its `detail`, so the photograph sits beside the copies. Mark sold stays the
  small per-copy icon press, with the tick on a picked card. No large primary press is added.
- **The spares fold again.** The pane draws the copies at the stop. A quiet "N more elsewhere" press under them opens the
  rest in the same list (`useOrderWalk`'s `currentWhere`).
- **The digit keys follow the pane.** `useWalkKeys` and the key caps read one list, `keyedCopiesOf`: the copies at the stop,
  then the opened spares. They do nothing while a read is out (`OrderWalk.held`).
- **The strip** is `WalkStrip` in `OrdersWalkPane.tsx`. It draws one photograph per card (one SKU) in walk
  order, with the count still to pick from every section. It rings the card the walk stands on, ticks a card once it asks
  for no more copies, and ends with "N not in boxes". A sale counts for the pick it was pressed at, and one past that pick's
  count fills the next section still short (`askedNow`). A press shows the card's first section that still has a copy to pick. A one-card
  order with nothing missing draws no strip. In a walk of several orders the strip and the count's space are drawn from the start, because a
  sale to one order can leave another's line short. A card the inventory read has not answered draws the no-photo state.
- **The missing cards** are `OrdersMissing.tsx`: one row per SKU that is not in boxes (section 14), so the rows add up
  to "N not in boxes". Both count open orders only (D063). After a return, the walk plan can know of a missing copy that
  the orders read does not. The rows, the strip and the buyer's panel all count it (`withShorts`), and such a row
  says its reason from the copies still on hand. A row has the line's stock picture, name, set, number, condition, the count and a short reason, and who
  wants it where the walk holds more than one buyer. The walk's sections pick the place, never the copies left to pick. With no
  section they stand large in the card pane (in the walk column where the pane is hidden). With sections they are the
  last group of the walk list, under a folding "Not in Boxes" head with the count. A sale can add a card there. From a
  Mark Sold press the walk column keeps its height and scrolls in place, so the buyer list under it holds still
  (`HoldWalkHeight`, D313), through the Done state of a finished walk. For as long, the card column keeps at least the
  height it had at each press, so a finished walk makes the page no shorter. Both take their own height again when the
  person changes what he sees, or undoes every sale. After the last Undo the hold ends once the reads that follow it
  have ended, the walk's own plan read among them, and the walk that they give is drawn. A read with no answer counts
  as ended at the limit of one round of re-reads (`withinRoundLimit`). While a plan is read, the figures and the
  missing cards say the orders as they were before, and "sold" also counts the walk's own sales that read does not yet
  count (`aheadOfRead`), so "to pick", "not in boxes" and "sold" add up.
- **The pane never scrolls inside itself.** Its band keeps Inventory's height as a floor and grows past it. From 1000px the
  column is sticky. A column taller than the window turns sticky off (`data-tall`), so the page's own scroll reaches every copy.
- **A digit sells only what can be seen.** Below the pane's breakpoint the pane is hidden until the card sheet opens. The
  keys do nothing until it does.
- **Nothing moves unless the person moved it (D313).** The strip, the pane and the panel read the held plan and the held
  buyer (`useHeld`) while a read is out. The strip's photographs sit in the kit's fixed thumbnail frames.
  `app/tests/stability.spec.ts` holds the rows for buyer open, buyer step, sale and undo at 1440 and 820, each with a wide face.
