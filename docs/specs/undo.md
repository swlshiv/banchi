# Undo in Banchi

Built. Code comments cite the section numbers and the `UN-<n>` ids below, so they do not change.

Undo has two mechanisms and no clock. A mis-press is undone in the second with `U`. A
mistake found later is undone from the card's own record. An undo lasts until the next step is built on
it. After that, the fix is an ordinary action. A toast fades on a timer. The undo does not fade with it.

## 1. The model

| path | the writes it covers | how long | where it is reached |
|---|---|---|---|
| the fast path | the newest write on a screen | until built on | `U`, the receipt, and the screen's Undo |
| the slow path | the sale, the retirement, the move, the Review stand-down | until built on | the card's own row on `#/inventory` |
| the record's control | the hand-fill, the stand-down | for the life of the line | the line's own row; a stand-down's Reopen row in Manage |

No server enforces a time limit, except on a capture sitting, which ends after `SITTING_GAP_MINUTES`
(`server/capture_server.py` `_open_sitting`). `undo_too_late` is a state test, not a clock. Every reversal decides
"built on" from a store fact, and the server refuses with a sentence. The screen never guesses.
`store/orders.py`'s `reopen_line` has no window or clock. How long an undo stays offered is the screen's business, and no screen offers a fixed window. The receipt has no
window. `UNDO_WINDOW_MS` is only the toast's TTL (`Inventory.tsx`, `Orders.tsx`).

A stand-down's Undo, and its Reopen row, reopen every named line that is still on its order. A line that has left its
order since is named back and left as it was (`server/capture_server.py` `do_order_close`, `not_reopened`). Manage
offers a Reopen row only on a stood-down line that still owes a copy.

## 2. Two mechanisms, and they are not the same mechanism

- A mis-press, caught within the second. The way back is `U`.
- A mistake found later. A control on a collapsed row on `#/inventory` puts the card back exactly where it was.

Neither is a clock. The fast path is short because a receipt is short. The slow path stays open for as
long as the store says the card is reversible.

## 3. The fast path: the receipt, and `U`

`U` is the one key for the newest reversible write on a screen, wherever the user stands. So undo means
one thing in the product. `kit/undo.ts`'s `useUndoHotkey` is the one primitive that arms it. `make
kit-adoption` fails a screen that binds `U` itself. Pricing's price field keeps a field-scoped `U` for
typing. That exception is listed in `scripts/kit-adoption-allow.json`.

A screen's keys are silent under a sheet, dialog, drawer or full-size photo (`useScreenKeys` in
`app/src/kit/overlay.tsx`). A key that names a layer as the screen's own (`ownLayer`) is still heard under it,
and the screen decides what it does there. The walk's card sheet on a narrow screen keeps the walk's keys and
`U`. Review's queue drawer keeps `U` alone, because it draws the receipts `U` takes back.

On a screen that arms `useUndoHotkey`, `U` under any other layer presses the newest `Undo` a toast on screen
still offers, because a toast draws above every layer. With no such toast it does nothing, and it never reaches
the screen's own write behind the layer. Capture's `U` is its trigger's key (`app/src/trigger.ts`
`manualTrigger`), not this hook: under a layer it does nothing, with a toast or without.

Rank decides the fast path. Rank never decides which rows draw a control. `U` and a toast's own Undo reach
only the newest reversible write. Every sold row keeps its own Undo until that write is built on. This
holds on Inventory and on Cards to pull. Fulfillment's "Pulled today" list works the same way, and a pull from an
earlier day keeps its row and its Undo under "Pulled earlier".
On Cards to pull, `U` takes the sale on the receipt where that sale can be undone. That is the newest sale, except
after a refused Undo put an older sale's receipt back on the sheet. A `U` pressed while an Undo waits, on a sale whose
row is not in view, puts that sale's receipt on the sheet to say so.
There, a `U` that takes back a sale the open receipt does not name puts up a receipt that names that card.
Inventory follows the same receipt rule: a newer receipt with an Undo, whether a sale, move or retire, spends the Undo on every older standing receipt (`remember` in `app/src/Inventory.tsx`). A `U` or a toast's Undo
pressed while a write is out on its screen queues behind that write and shows the queued state (D329, the press
queued state, one write line per screen in `app/src/writeLine.ts`). Inventory, Review and Fulfillment queue this
way, as the walk does (§10). On Review a `U` on an answer still waiting to be sent takes it back there and then, and
nothing is sent for it (`app/src/reviewSaves.ts`). A `U` on an answer on its way that the store then does not confirm
sends nothing, and a toast says so. A save with no answer is sent once more. Where that second send finds the card no
longer waiting, it proves no write of the first: the recent answer goes with no Undo, and a notice names the card. While
a Review `U` that brings a card back waits or is out, no answer, close or group answer is taken, and the screen says
what it waits for. One exception: a newer receipt does not spend the Try Again on a move's Undo that did not
go through, which still reaches its own move (`keepUndo` in `app/src/Inventory.tsx`). On Cards to pull, a sale of
another card waits in the same line and shows the same
state. A second press on a card whose sale is out or waiting sends nothing. Leaving the screen stops no sale: the
screen he comes back to shows what waits and says what each sale came to. A sale with no order that waited behind an
Undo also sends nothing when the orders cannot be read (`doSell` in `app/src/Fulfillment.tsx`).

On Inventory a press acts on the receipt it names and on no other (`doUndo`). A `U` takes the newest receipt standing
when it is pressed. When a newer write has taken that card by the time the press runs, the press undoes nothing and
says so. A toast's Undo and a Try Again wait behind another Undo too, and so does a `U` that presses a toast's Undo
under a layer. A row's Undo is off while a write on another card is out. A `U` on the screen itself sends nothing while
any Undo is out or waiting.

While an Undo waits, a `U` on Inventory or Review, and any Undo pressed on Cards to pull, sends nothing and says that
one is already waiting (`UNDO_ALREADY_WAITING` in `app/src/writeLine.ts`).

The walk is short, and a wrong pull is noticed at once. So the fast path undoes the newest pull. Anything
older belongs to the slow path.

## 4. The slow path: the way back is the card

The way back lives on the departed row on `#/inventory`. It does not live on the order's own line. Pairing
orders with undo would create a bottleneck on both. With the fold open, sold and retired cards sink under
the live ones, at the foot of the drawer.

**What it covers.**

- Sold is one state. A pull marks the card sold. There is no second state called pulled.
- The retirement's reversal takes `{"undo": true}` on the retire route. `_state_before_retirement`
  computes what it goes back to.
- A move is undoable while it is the newest write in either box (UN-14). It is refused while a paid read holds the card (D262, D174).

**What it writes.** It resurrects the card at its own index. Nothing renumbers. The stored index never
moves (D58). A departure leaves a gap, and the returning card closes it. D10's permanence rule covers
renumbering and index reuse. Neither happens here.

It reverses the order ledger in the same write, where the ledger holds the copy. Otherwise the card could
be back on the shelf while the line still counts it fulfilled. The order would then claim a shipment that
did not happen, and the card would go to the next buyer.

## 5. The order record keeps the fact and drops the position

The operator ruled that a fulfilled order need not stay connected to inventory positions. A past order should keep only the details: what was pulled, and how many.

During the walk, positions are real. Mark a copy sold, and that specific indexed card is sold.
`U` brings that one back. Afterwards, a past order says what left, not where it was. Its line reads the
card and the count. It draws no drawer, no index and no way back. This is D212 (every copy is fungible and
no order claims one), arriving one screen later. `OrderLineProgress` no longer joins a position per copy at
read time.

## 6. The capture strip has per-card granularity

`POST /inventory/<box>/<index>/remove` deletes one capture mid-box and slides every higher card down one
index (D10 ruling 1, the one sanctioned renumber). It takes the target's `cid` as its aim, as every card write does (D332). It
refuses `renumber_blocked` if any higher card in the drawer has sold, retired or moved. A listed copy above does not
block (D10 ruling 1).
`app/src/server.ts`'s `removeCardInPlace` is the client half. The capture strip's rows carry the same press
that `BoxBrowse.tsx`'s `CardOps` has. The slide is wanted, because the cards are still in the hand.
The strip calls the press removing, so it sends `removing` and the refusals say remove. Inventory's say delete.

`U` still undoes the newest capture. The strip lists the whole sitting, newest first, across drawers, in the
order the hand took them (D164). The granular press sits beside it.

## 7. What this does not do

- It adds no clock and removes no capability. It changes where each reversal can be reached from.
- It does not put a control on the Fulfiller's screen. His newest sale keeps its Undo until a newer sale or
  the next step builds on it. The slow path is owner work, and the shell-less screen has no route to it
  (D5, D31).
- It does not make `#/inventory` a general writer of the order ledger. One write reverses one pull, because
  the two halves are one act.

## 8. Checks that hold

- Three widths, both themes.
- The sale undo's ledger half is mutation-tested against the divergence it closes. Pull a copy, reverse it
  from the card, and assert that the line no longer counts it.
- The resurrect renumbers nothing. The index the card comes back to is the index it left from.
- `renumber_blocked` reaches the capture strip as a sentence that names the blocking card.
- The copy ceiling is measured and reported either way (D284).
- `U`'s binding is in `SHORTCUTS`.
- `check_undo_until_built_on` in T7 proves each server half of §11.

## 9. What would reopen this

A second operator. Every ruling here assumes one hand. The fast path is one hand's own newest press. The
slow path assumes that the card in front of you is the card you are reversing. Two people pulling from the
same drawers changes what a resurrect means to the other person.

## 10. The order walk's own row: a rank, never a clock

`app/src/OrdersWalkPane.tsx` offers `Undo` in the walk's own row, but only on the newest pull this walk made.
"Newest" is a position, not a countdown. A pull is newest until a later pull replaces it. Undoing the newest
pull hands the rank back to the pull before it, if one still stands. Only one row ever carries `Undo`, so a
walk never piles up open buttons. An older sold copy is a dead end in this row on purpose. Its way back is the
card on `#/inventory` (§4). A test fakes the clock and advances it past the old window. `Undo` on the newest pull survives. The row's one `Undo` is picked by `newestOf` in `app/src/OrdersWalkPane.tsx`.

A press taken behind a sale that is still saving shows the queued state at once (D329, the press queued state).
The walk is its first user; Inventory, Review and Fulfillment share it (§3). The row's
Undo is the kit `IconButton` that `CardLocations.UndoSaleButton` renders, drawn by `OrdersWalkPane.RowAction`. It takes
`busy="queued"`, the hourglass badge, and "Waits for the sale to save." beside it (`QueuedNote`). The kit `Button`
and `IconButton` share that face, typed as `kit.Busy`. While its sale is saving, the row's own Undo is
disabled, so `U` is the press that takes it. Once a press is taken, the control is queued, not disabled: it has no
`disabled` attribute, carries `aria-disabled`, and ignores clicks. When no row shows the Undo, `OrdersWalkPane.undoWalkSale` shows a status
toast, "Undo waits for the sale to save", instead. When the sale lands, the queued reversal runs, and the normal
"Pull undone" receipt replaces the queued state. A reversal stays queued until its own write goes out. Where the sale
has already saved and it waits behind another press, its words are "Waits for the earlier press to save."
A sale whose Undo is queued posts no receipt. So the toast that says the Undo waits has no time limit, and it stands
until "Pull undone", or the refusal, takes its place (`onWalkPull` in `app/src/Orders.tsx` asks `walkReversalHeld`).

The `U` key on the Pull stage undoes the newest press. A sale still queued in the walk's line is canceled, and the
server is never called. A sale whose write is in flight takes the press and queues its reversal behind that write,
shown as the queued state below. Otherwise `U` reverses the newest pull that still stands, whatever was clicked
since. Once that pull is undone, the next `U` reverses the pull now newest. While the newest pull's reversal is
queued or out, a second `U` sends nothing, so it never queues a second reversal of the same copy and never reaches
past it to an older pull. `U` runs the callback of `useUndoHotkey` in `app/src/Orders.tsx`: `newestWalkSale` finds the newest sale still in the walk's line, which `undoWalkSale` cancels or reverses, and `newestUndoablePull` returns null while `reversalHeld` is true. `undoFromToast` queues its reversal with `inWalkLine` in `app/src/OrdersWalkPane.tsx`, so it runs behind any write in flight. A pull leaves the list, and its receipt loses its `Undo`, once it is undone by any route, once the ledger says it is
no longer recorded (`pull_not_recorded`), or once the server answers its reversal with any refusal (a 4xx, such as
`sale_built_on`, whose order has moved on, or `pull_entry_refused`). The next `U` then reaches the pull before it. After such a refusal the walk's row reads Sold with no Undo. `forgetPull` in `app/src/Orders.tsx` takes the pull off the list, and takes the Undo off its receipt and off the toasts of its failed Undos. `undoPullNow`, the walk's own Undo and `onPutBack` call it through `sayUndone` on success and on `pull_not_recorded`. The words about one copy are filed together (`saleAbout`): its receipt, every answer to its Undo and to `onPutBack`, "Nothing was sent", a sale that did not come back marked, and "Undo waits for the sale to save". Each new one takes the place of the newest of them that stands and takes every older one down (`toastOnce`), with one exception: a refusal that offers no `Undo` leaves a receipt standing. So a failed `Undo` that offers `Undo` again takes its receipt's place, and a final refusal leaves a receipt that still stands. So once an Undo from this screen has put the card back, or has learned that it was back, that sale's receipt no longer stands. A new sale of the copy posts its receipt the same way. Where another message stands after the words it would replace, the receipt is posted last, so the newest `Undo` on screen is the last one (`pressUndoToast`). A sale reversed from another screen may keep its receipt here until this screen sells the copy again. `sayUndoFailed` in the same file calls `forgetPull` on a final refusal, where the sale stands and keeps the receipt it has, and `isFinalUndoRefusal` in `app/src/server.ts` is true only for a refusal with a 4xx status. Every undo outcome starts the screen's re-reads (`afterWrite`, not awaited), before the pull's list entry is changed or kept. A
network failure, a server fault (5xx) or a busy store leaves the pull in the list, so `U` retries it. A receipt
toast's `Undo` follows the same rank: a newer recorded pull takes the control off every older receipt, and a press on
the newest receipt while its reversal is queued or out sends nothing and says that one is already waiting. A receipt whose Undo was spent stays spent, even after the newer write is undone, so the way back to the older write is `U` and the row (and, on Inventory, the card), never the old toast: `clearToastAction` in `app/src/kit/toast.tsx` sets `spent`, and nothing restores it. A sale still queued or in flight is not yet a pull
that stands, so during that window an older receipt still reverses its own copy, behind the write in flight. `undoFromReceipt` in `app/src/Orders.tsx` sends a reversal only when the receipt's pull is the newest and its reversal is idle. Otherwise it says why it sent nothing: a newer sale stands, an undo of the card is already waiting, or the sale can no longer be undone from here. A failed Undo's toast offers Undo again unless the refusal is final (`undoFailureToast`). An Undo that no walk holds has the mounted walk read its plan again (`rereadWalk` in `app/src/OrdersWalkPane.tsx`). `notePull` in `app/src/Orders.tsx` calls `clearToastAction` in `app/src/kit/toast.tsx` on every older receipt, which takes its Undo control off.

## 11. The undo rules

The owner's rulings, in plain words:

- Undo lasts from the history, with no time limit.
- A press that cannot be undone gets no confirm, with one exception (Q2).
- A one-card price change asks first and also offers Undo, because it changes what buyers pay (D273,
  one press sends listings live).
- An undo lasts until the next step is built on it. The owner chose the recommended option.
- Capture mistakes are the largest source of pain, at 50%. Marking the wrong card sold is 30%. A wrong
  review answer is 20%.

### 11.1 The one undo model

An undo has no clock. It lasts until a later step depends on the action: "built on". After that, the fix is
an ordinary action.

- A clock limits nothing. A toast fades, and the undo does not.
- "Built on" limits both paths.
- "Never ask" holds everywhere except one press. A press that cannot be undone gets an undo instead. The one
  exception is "undo just N" on the capture strip (Q2). It keeps its confirm and stays permanent. A one-card
  price change is outside this rule: it asks first and has an Undo.

| Action | Built on when | The fix after that |
|---|---|---|
| Capture | Its sitting ends, or its SKU has a listing and no copy unsent (D10 ruling 2, D147). A sitting ends at a 30-minute gap (`SITTING_GAP_MINUTES`, D121, D164). "Undo just N" is permanent and asks first (Q2). | Sitting ended: Delete this card on Inventory (D10 ruling 1). Listing hold: pull the listing on TCGplayer, or mark the copy sold. |
| Sale on Inventory | Its photograph is reclaimed (D89), or its box is buried (D134). | "This card is still here" puts the card back. A shipped order re-points (§11.8). |
| Sale on Orders | Its order ships or closes after the sale (a cancel, or `has_gone_out` in `store/orders.py`, and the order's `changed_at` not earlier than the sale), or as for Inventory. An order whose shipment Banchi observed before the sale does not build on the sale. A cancel alone does not build on it. A canceled order's sale undoes when the store knows the order never shipped (`Ledger.never_shipped`), and builds on it otherwise. The store knows that when `OrderRecord.seen_shipped` is false (`Ledger.ingest` sets it false only on a known pre-ship status (`PRE_SHIP_STATUSES`, `Ready to Ship`), and true on any other status except a cancel; true is never cleared; an order held before the flag existed, or first seen at a cancel, stays unknown until a pre-ship read, and one held before the flag at a status that reads as shipped is true at the next read), the order's number, in any case, has no label row (a claim with no answer counts), no line is hand-filled, no line is closed as shipped elsewhere, and no shipped-elsewhere press found a line already pulled (`Ledger.say_shipped`), save one whose Undo has since taken it back, also where the press closed no line (`Ledger.reopen_line`). | The same "still here" press. The order keeps its count, and its line becomes a hand-fill (§11.8). Orders lists the pulled copies of a canceled order, and of a whole order stood down as not shipping (`order_not_shipping`), under "Put Back" (§11.10). A line closed on its own as not shipping (`not_shipping`) lists none: its pulled copies still ship. |
| Sale on Cards to pull | The same as Orders. The Fulfiller keeps the fast path only (D5, D31). | The owner's press on Inventory. |
| Retire | Its box is buried (D134). | None needed. Nothing downstream reads a retirement. |
| Move | Either box changes: a capture, a sale, a retire or a move in either box. | A new move. |
| Review answer | Its SKU has a listing and no copy unsent (`undo_too_late`, D147), another act has bound the card since (`not_answered`), or the card has left (`card_departed`). | The card's own correction route (D252). For a card that has left, first reverse its sale or retirement. |
| Review close, stand-down | A correction or a confirm names the card. | None needed: that act brings the card back. Until then, Bring Back to Review on the card's own pane. |
| Review close, retire | As for Retire. | As for Retire. |
| Typed price | The next send carries it. | Type the price again and send. |
| Clear typed | The next send carries any cleared SKU. A SKU typed since is kept. | Type the prices again. |
| Hold | Never. A hold withholds, and nothing reads past it. | Release puts back the answer the hold replaced, value and channel, kept in the hold's `before` field. A hold with no earlier answer releases to none. A release, and `U` on a hold, keep the answer's first date. `corpus.stamp_answers` does not re-date a price that returns from a hold. The server sets the hold's kept date from the stored answer it replaces, and never takes it from the client. |
| Cut-off change | The next send prices by it. | Set the cut-off again. |
| Divider | A card is captured into its section. A divider `S` put after a middle section is taken out by its key (D300). | Manage box edits the sections (`Inventory.set_sections`). |

### 11.2 What the store guarantees

- `scripts/demo-seed.py` writes the state lines that a real card's life writes (UN-4). Without an earlier state
  line, `_state_before_sale` and `_state_before_retirement` refuse to guess. Every undo on the demo would refuse.
- `do_retire` touches no queue entry. Every open-entry read skips a departed card (`Queue.owed_entries`, UN-8).
  A card retired from Review therefore stays out of Review. The retire undo brings it back with no second write.
- An undo, like every write that names a card by its position, carries that card's `cid` and writes nothing when
  another card sits there (D332). For the move undo and the capture undo, a move's tombstone counts as naming
  the card that left it.
- A sale undo from a screen also names the sale it takes back, by the card's `state_at`. A card sold again since is
  refused (`sale_changed`), and that sale stands. Inventory and its card menu offer "Show It Again". Orders offers
  none, because it draws the new read by itself.

### 11.3 The rules, by id

Capture is 50% of the pain, a wrong sale 30%, a wrong Review answer 20%. "Q" names the owner question in
§11.7 that answered the item.

| id | Behavior | Mechanism | Files | The check that proves it | Q |
|---|---|---|---|---|---|
| UN-1 | The capture strip lists the whole sitting, newest first, in a scrolling strip. | Fast | `app/src/CaptureScreen.tsx`, its CSS, `app/tests/capture-undo.spec.ts` | A 36-shot case reaches capture 24 both ways. | Q1 |
| UN-2 | A reload does not end the sitting. The store rebuilds it by the 30-minute gap. | Fast | `server/capture_server.py` (`GET /capture/sitting`), `app/src/server.ts`, `app/src/types.ts`, `CaptureScreen.tsx` | Capture, reload, and the strip still lists the sitting. | no |
| UN-3 | "Remove just this card?" keeps its confirm. Its words say the removal is permanent and deletes the photo. | Confirm | `app/src/CaptureScreen.tsx`, `app/tests/capture-undo.spec.ts` | The dialog's text names both facts. | Q2 |
| UN-4 | The demo seed logs the state lines that a real capture, answer and sale log. | Both | `scripts/demo-seed.py`, a demo self-test | Every seeded card has an origin. | no |
| UN-5 | The newest sale keeps Undo in its row and on the page. Rank replaces the clock. | Fast | `app/src/Inventory.tsx`, `Orders.tsx`, `Fulfillment.tsx`, their specs | Undo still works after a faked 60 s. A newer sale moves it. | Q1 |
| UN-6 | A sold copy keeps its place, and its control becomes Undo (D57). The walk never advances itself. | Fast | `app/src/OrdersWalkPane.tsx`, `Fulfillment.tsx`, their specs | A rect-diff after a pull: no other row moves (D313). | no |
| UN-7 | A sale refuses its undo once built on: its order ships not earlier than the sale. "This card is still here" puts the card back. A shipped order's line re-points to a hand-fill (§11.8). A cancel is no shipment: a canceled order's sale undoes when the store knows the order never shipped (§11.1). | Slow | `server/capture_server.py`, `store/orders.py`, `app/src/BoxBrowse.tsx`, `Orders.tsx`, `server.ts` | Ship an order after the sale, then undo: a refusal. An order shipped before the sale undoes. A sale on an order that shipped, was hand-filled, closed as shipped elsewhere, labeled, or read at an unknown status, then canceled, refuses. "Still here" restores the card, and the order keeps its count. | no |
| UN-8 | A departed card owes no answer. Open-entry reads skip it. | Both | `server/capture_server.py`, `app/src/ReviewQueue.tsx` (copy) | Retire from Review, then reload. The card is gone, and undo brings it back. | no |
| UN-9 | On a phone the Review receipt is in view, and its arrow meets the 40 px floor (D117). | Fast | `app/src/ReviewQueue.tsx`, its spec | At 390, Undo is in view and 40 px or more. | no |
| UN-10 | One kit hook arms `U`. | Fast | `app/src/kit/undo.ts`, `App.tsx` `SHORTCUTS`, `Gallery.tsx` | One spec presses `U` on each screen. `make kit-adoption` fails a screen that binds `U` itself. | no |
| UN-11 | The server keeps every "Clear typed" not yet restored, until a send builds on it. Each Undo names its own clear. The Restore notice lists every one, newest first, and folds past three. | Both | `server/pipeline_routes.py`, `pipeline/corpus.py`, `Pricing.tsx`, `ClearPrices.tsx` | Clear, reload, and restore. A send between the clear and the restore refuses it. | no |
| UN-12 | A Pricing hold answers `U`, and one `U` undoes a whole hold. | Fast | `app/src/Pricing.tsx`, its spec | Hold a no-market SKU, press `U` once. The hold is fully gone. | no |
| UN-13 | A cut-off change has a receipt and a stack entry that holds the prior value. | Fast | `app/src/Pricing.tsx`, its spec | Change it, press `U`, and the old value is back. | no |
| UN-14 | A move is undone by deleting the transplant while it is the newest, and restoring the tombstone. | Both | `store/master.py`, `server/capture_server.py`, `Inventory.tsx` | Move, then undo. The card is back at its index, and nothing else moves. | Q1 |
| UN-15 | While no card is behind a divider, `U` drops it through `DELETE /boxes/<box>/sections?div=<key>`. | Fast | `CaptureScreen.tsx`, `closeSection`, `Inventory.close_section` | Press `S`, then `U`. The sections are as before. | no |

`Inventory.tsx`'s Move-to-box receipt carries Undo (`undoMove`). It survives until the move is built on
(`move_built_on`). Then its Undo is an ordinary move back (`moveBack`), into the section the card came from. When that
box's sections changed, it uses the section that holds the card's old place now. When the store names no section, the
screen says that the card stays, offers Show Card to reach it and use Move there, and the receipt goes. A move's Undo
that did not go through and can still be pressed keeps the receipt, and its toast carries Try Again: no answer, a boxes
read that failed, a card being read, or a card sold from this screen, whose row holds that Undo
(`moveUndoFailed`). A card sold elsewhere also keeps the receipt. Its toast names Bring this card back under
Actions (`leftSentence`) and carries Try Again, which works once that is pressed, and Show Card, whose press leaves the
toast standing. A retired row holds no Undo: only the retirement's 20 s toast, `U`, or Bring this card back takes it
back. So a retired card gets the same toast, wherever it was retired. A refused Move says the same words with Show Card
alone, and so do a refused Mark Sold of a retired card and a refused Retire of a sold card. That Mark Sold also says to
mark the card sold once it is back. Each of these refusals opens with the place the pressed copy was drawn at, so
presses on several copies of one card read apart. The box sheet's refused Move does the same, and its toast names the
card (`moveRefusedLeft`). After a refused Mark Sold or Retire of a card that left, that row offers neither until the
store is read again. The sheet keeps its destination, its section and its hand pick for the next press of Move on that
box, without the card that left. For a card that moved since it was drawn or ticked, and that the move links still lead
to, both the box sheet's Move and the one-card Move dialog say that it moved, and Show Card goes to where the card is
now. Mark Sold of a card sold elsewhere
says Already sold, and
Retire of a card retired elsewhere says Already retired, each with no Undo. When the card has already left where the
move put it, the screen follows the store's `moved_to` records (`followMoves`) and says where the card is now, or that it
was sold or retired there. It says the card was deleted only where the store cleared the link. Where the links lead to no
card, it says that Banchi cannot follow this card's moves from here, and offers a search for the card's name. After a move
back the walk follows the card, if it still stood on a place the card left (`WalkTo`'s `from`). A moved record's row
offers no write: the row and the photo pane say where the card is now and lead there (`useMovedWhere`, off `stands_at`).
`BoxOps.tsx`'s batched move (cards picked in its sheet or the whole box, D83) has no undo. It spends every receipt of a
card that it takes (`sheetMoved` in `app/src/Inventory.tsx`), so no Undo, Try Again or `U` takes that move back.

When a delete of a lower card took the card's number down, the move back aims at the new number (`slidTo`). It follows
only a lower number in the same box. A Try Again, and a toast that says where the card is, go when the screen goes
and when that card is moved again on this screen, from its row or from the box sheet. One that is posted after the
screen has gone has no press. It says what to do next, or where the card is now. It stays until it is dismissed, or until that card is moved on
the screen drawn next. While a move's Undo is out or waiting, the page asks before a reload (`holdUnload`), and a
reload confirmed there loses the receipt. One failed read of the boxes is said once, in the Undo's toast
(`SAYS_BOXES_UNREAD`). That toast names a full disk or a damaged store (`storeFaultSentence` in `app/src/server.ts`).
It also says that the box list is old, for as long as it is. Closing it, or an Undo of
its receipt that is pressed while it stands and sends nothing, brings back the screen's own old-list toast, once it
has faded, if the list is still old.

### 11.7 The owner's rulings

**Q1. Change the clock sentences in D164, D28, D57, §4 and §7 to "until it is built on"?** The owner chose
the recommended option: switch all five. D164, D28 and D57 each carry the amendment. UN-14 is in.

**Q2. How does "undo just 24" work with no confirm?** The owner chose to keep the confirm here only. "Undo
just N" keeps its confirm and stays permanent. It is the one exception to "Never ask".

### 11.8 The store halves

T7's `check_undo_until_built_on` proves each one.

- **UN-7, "This card is still here", on a shipped order.** It is `{"still_here": true}` on the sold route.
  The card goes back. The order keeps its count (D212). The card's capture id comes off the line as a
  `sold_separately` hand-fill. If the id stayed on the line, a later pull of the same card would refuse as a
  second shipment. On an open order, "still here" releases the line, as a plain undo does (§4). The owner's
  ruling: the card goes back, and the order re-points. The SKU's `sold_here` falls by one.
- **UN-2, the server decides when the sitting ended.** `GET /capture/sitting` answers `open: false` and no
  cards once the newest capture is more than 30 minutes old. The capture undo route reads the same rule. It
  refuses `capture_built_on` for a card outside the open sitting, after the refusals of a moved, sold, retired or
  listed card (`card_moved`, `undo_too_late`). The fix after that is Delete this card on Inventory. Where a sold,
  retired or moved card after it blocks that delete, the refusal names the card and offers only an act that lets
  the delete through. No act does so where the move of a later card cannot be undone, or where the listing would
  still need this card's copy after every later sale and retirement is taken back. Then the card stays, and the
  refusal says to retire it if it leaves the box. The refusal of a moved-in card does the same.
  `SITTING_GAP_MINUTES` copies `app/src/storeHistory.ts`'s `GAP_MINUTES`. T7 reads the TypeScript constant and
  fails when they differ.
- **UN-14.** A transplant carries `moved_from`. The sitting read leaves out tombstones and transplants. The
  capture undo refuses a transplant with `capture_built_on`, so it cannot delete a moved card or its photo. A
  tombstone's name is `moved:<name>@<its key>`. So a card moved back, or on to a third box, leaves distinct
  tombstones, and the UNIQUE index holds. The card's own name does not change (D172). The move undo reads the
  older bare form too. A divider put in behind the transplant builds on the move. A batch move is undone one
  card at a time, and only its last card is the newest.
  A move's tombstone above a card blocks that card's capture undo and its mid-box remove. Each refusal names
  the move. Inventory keeps a move's Undo only while it stays open, so a refusal carries a move undo's aim, and
  Capture and Inventory's delete dialog draw Undo Move under it. A later move out of a box builds on every
  earlier one, so at most one move above a card can be undone. The refusal carries the aim only where that is
  every move above the card. A move that cannot be undone stays. For the capture undo, a card that Undo does
  not delete stays too. The refusal then names what stays, says what can still be done, and offers no press.
  A sold or retired card above stays unless the sale or retirement was a mistake. Undoing it changes the box,
  so where a move can also be undone, the refusal offers Undo Move and says to press it first. The remove of a
  sold or retired card does the same. A capture undo aimed at a card that has since moved follows the same
  rules. That press takes back one card, so only a one-card move is offered it: a move of several cards, or a
  Map move, counts as one that cannot be undone from the refusal. After a reload Capture offers no tile for a
  moved card's old place.
- **A chain of moves undoes one link.** Move a card from A to B, then from B to C. Undo the second move, and the
  card is back at B. The first move is then built on, because box B changed. Its fix is an ordinary move back to A.
- **The move undo restores the order key too (D294).** The card comes home at its own index and at its own place
  in the walk. A section reorder inside a box does not build on a move, because it writes no card history.

### 11.9 The capture screen

- **UN-1.** `CaptureScreen.tsx`'s `undoStack` is the whole sitting. `.capture-undo-list` scrolls inside its own
  footer, with a fixed `max-height` at desktop. The tablet breakpoint keeps its own horizontal scroll. Neither
  grows the page.
- **UN-15.** `doSection` remembers the box it opened the divider in (`pendingDivider`). `U` takes that divider
  back out through `closeSection`, with the key that `S`'s answer gave it. The store removes only that divider,
  and only while it is the last and empty. It refuses a stale `U` as `divider_built_on`. A refusal clears
  `pendingDivider`, so the next `U` reaches the captures. A press with no answer keeps it while the divider may
  still stand, so the next `U` tries the divider again. The route removes a divider by key, not by
  `updateBox({ sections })`. That route reads card counts, but the box's `sections` are order keys, so other
  dividers would move (D294). `U` fires only while `pendingDivider` is the newer of the two reversible writes,
  compared by `at` against the sitting's newest shot. A capture into the same box clears it, because the divider
  is built on.
- **UN-3.** `do_remove_card` still consumes the photograph and slides the later cards down, with no undo. The
  dialog says "This permanently deletes the record and its photograph".
- **UN-2, screen half.** `getCaptureSitting()` runs once. It waits for the game registry, which is the one thing
  that can resolve a hydrated card's `game` key into a `GameEntry`. A second read would duplicate every row
  `shots` already holds. `undoNote` reads `capture_built_on` as it reads every other refusal: the server's own
  sentence and code, unchanged. It also offers an "Open on Inventory" button, which opens Inventory at the refused
  card. The answer to "Undo Move" keeps that button, because the refusal may say to delete the card after that
  press. Where it does, the answer to a move undone says to delete the card on Inventory, and first to undo any
  sale or retirement of a later card that was a mistake: the screen cannot tell whether one stands. No press
  below comes to stand where "Undo Move" was.

### 11.10 The sale, Review and Pricing screens

- **UN-5.** `Inventory.tsx`, `Orders.tsx` and `Fulfillment.tsx` keep a receipt list ranked by recency. A clock
  never prunes it. `remember` prepends and dedupes by key.
- **UN-6.** `OrdersWalkPane.tsx` does not advance itself. The sold copy's own `RowAction` reads `receipts` fresh
  on every render, and it turns into `Undo` in the row it was pressed from. Nothing else on the pane re-mounts,
  so no other row's button can land under a repeated tap. The operator moves on with `J` or `K`, or by a row in
  the walk list. `OrderDetail` always renders `PickLine` with `hidePicks`, so `PickLine` never draws a takeable
  copy's Mark sold. A fix there would be unreachable. Fulfillment's row-per-card list never removed a copy the
  way Orders did. Its defect was the `.ff-sheet`, and it needed no row freeze.
- **UN-9, UN-10.** `kit/undo.ts`'s `useUndoHotkey` is the one `U` primitive. `kit/index.tsx`'s `PageUndo` is a
  header door. Review does not draw it (§11.12). `Page` has no `undo` prop. `Gallery.tsx`'s specimen draws
  `PageUndo` and its `.bn-page-undo` wrapper directly. A screen that wants the header door writes that same pair.
- **UN-12.** `Pricing.tsx`'s `Undo` type is `{ id } & ({ kind: 'answer', writes } | { kind: 'cutoff', before })`.
  Each `writes` item holds a SKU, its prior answer and its channel. `setHold` pushes both fields it touches as one
  `answer` entry.
- **UN-13.** The store-wide cut-off (`setCut`) has a receipt and a `{ kind: 'cutoff', before }` entry. That entry
  holds the prior `threshold` and `sub_threshold`. It reverts on the same pop that other entries use.
- **UN-7, screen half.** `BoxBrowse.tsx`'s `CardOps` offers "This card is still here" (`saleStillHere`) once the
  ordinary reversal refuses `sale_built_on`. It is never a retry of the same request. The card is back in stock,
  and the order line it was pulled for is marked filled by hand. `Orders.tsx`'s `PutBackList` follows the same
  order. "Put Back" is the plain reversal of the pull. Only a row that refuses `sale_built_on` then offers "This Card
  Is Still Here", and it says to press only with the card in hand. A hand-filled copy on a canceled order reads
  "Closed by Hand", and a copy pulled for it reads "Pulled", since it sold nothing.
- **UN-14, screen half.** `Inventory.tsx`'s `Receipt.kind` includes `'move'`. `doMove` folds a move into the same
  `remember` and `receipts` list that a sale or retirement uses. `U` and the toast's own Undo reach it, ranked the
  same way. `Receipt` keeps the transplant's current box, index and capture id. On `move_built_on`, an ordinary
  `moveCard` aims at that current position and goes back to the receipt's own origin box. It is never a second
  route, the way UN-7's `saleStillHere` is.
- **UN-11, screen half.** `Pricing.tsx` reads `GET /pricing`'s `last_clear` and offers "Restore N cleared" once the
  toast that named the clear is gone. `restoreLastClear`'s own answer carries no per-SKU values. So the screen reads
  the corpus fresh afterward, and takes each restored SKU's answer from that read.

### 11.11 One vocabulary

Every write that an Undo press or a toast's own Undo reaches reads `"<what it undid> undone"`. This holds whether
it is a provable reversal or a different write with the same visible effect. A refusal stays its own plain
sentence. It is a reason to give, not an outcome to name. Never borrow "undone" for a refusal.

- Sale, retirement, move, hold and cut-off read "Sale undone", "Retirement undone" and "Move undone".
- `BoxBrowse.tsx`'s `CardOps.resurrect` reads "Sale undone" or "Retirement undone".
- `CardOps.stillHere` (UN-7's `saleStillHere`, a different write, reached only after an ordinary reversal refuses
  `sale_built_on`) reads "Card undone".
- Orders' pull undo reads "Pull undone". Its `pull_not_recorded` case, where the pull was already reversed
  elsewhere, reads "Already undone".
- Pricing's restore reads "N prices undone".
- Refusals read plainly: `Not undone` and "The card was not put back". The reason goes in the body,
  never the raw code.

### 11.12 Review draws no header undo

`.review-tray`'s own row, in the body, reserves its height and moves nothing when the receipt mounts. A second,
unreserved receipt in the page header pushed `.review-filters` and everything below it down 56px on the first
answer of a session. Reserving that header row would cost `#/review`'s no-scrolling floor 54px it has no slack for. So
`ReviewQueue.tsx` draws only the in-body Tray, inside `.review-body`, on screen with the card at every width the
product ships. That keeps D313 and the no-scrolling floor intact together.

An overlay `.bn-page-undo` never moves layout. So a screen that needs both a header door and zero reserved space
can build one from `PageUndo`.
