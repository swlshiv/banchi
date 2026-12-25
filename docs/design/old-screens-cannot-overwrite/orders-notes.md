# Orders: a press on an old screen

Mockup: `orders.html`. Sizes 1440 by 900 and 820 by 1180 (the heights are assumed). Themes
`light`, `dark`, `abyssal-bloom`, `carnival-midway`. No figure on the page is real. The critique of
this lane's pages is in `manage-box-notes.md`.

## Deep links

`orders.html#s=<state>&p=<moment>&v=<show>&w=<width>&t=<theme>`

- `s`: `pull-undo`, `stand-some` (one line already pulled), `stand-none` (every line pulled),
  `stand-closed` (stood down in another window).
- `p`: `held`, `fresh`, `rest`. `v`: `both`, `new`, `today`. `bare=1` draws one frame at 1 to 1.

Examples: `orders.html#s=stand-some&p=held`, `orders.html#s=stand-closed&p=fresh&t=carnival-midway`.

## Choices

The brief asks for one version per state, so no item has an option to hide.

1. **A refused pull Undo says what Inventory's toast says, with no press.** The walk's row reads
   Sold with no Undo (`app/src/OrdersWalkPane.tsx` `strandLineSale`), and the button slot stays. The
   screen and the walk read again by themselves, so "Show It Again" would change nothing
   (`app/src/Orders.tsx` `undoFailureToast`). Departs from: `orders.html`, which draws that press.
   Gain: one sentence for one fact on both screens, and no dead press. Loss: none seen. Pick: no
   press.
2. **Some lines pulled: the press lands on the rest.** The panel draws the new read, as it does
   after any stand-down. The receipt "Stood down 1 order" keeps its Undo, which covers only the
   lines this press closed. One more line in it: "Hollow Heron was already pulled, so it stays
   sold." For more lines: "2 lines were already pulled, so they stay sold." It has no press,
   because the panel is already new. Gain: the sold card stays sold, and the person is told. Loss:
   the line leaves with the receipt; the panel's "All 2 sold" still says it. Pick: a receipt line.
3. **Every line pulled: nothing is stood down.** Refusal toast "Nothing to stand down", "Every copy
   of this order was pulled in another window. Those cards stay sold." It has no press, because the
   screen and the walk read again by themselves (`app/src/Orders.tsx` `refuseStandDown`). No receipt
   and no Undo. "Already Shipped" still notes the press: its receipt adds "The order is noted as
   already shipped." and its Undo takes the note back. Departs from: `orders.html`, which draws
   "Show It Again", and `app/src/Orders.tsx` `sayNothingToStandDown`, an `ok` toast that reads
   "Every line of this order is already closed." and expires. Gain: a filled order is never
   recorded as canceled. Loss: none seen. Pick: refuse.
4. **Stood down in another window: the first reason stays.** "This order was already stood down in
   another window as <reason>. That reason stays." The reason is the screen's own label, from
   `app/src/Orders.tsx` `STAND_DOWN_REASON_LABEL`. Where the lines hold two reasons: "This order was already stood down
   in another window. Each line keeps its first reason." Where only some lines were stood down
   there, the press lands on the rest and the receipt line reads "Tide Cantor was already stood
   down, so it keeps its first reason." Gain: a canceled order is never written over as shipped,
   and no Undo offers to reopen it. Loss: to change a reason, the person reopens the line first.
   Pick: keep the first.

## Not drawn, and for the builder

- **The backlog presses** (`app/src/Orders.tsx` `onStandDown` and `onReconcileBacklog`) follow items 2 to 4. Their line
  reads "1 order was already pulled or closed, and was left as it is." With nothing left, their
  body "Those orders are already closed." becomes "Those orders are already pulled or closed."
- **The whole order stood down as not shipping** skips no pulled line: its pulled cards do not ship, so the line is stood
  down and its cards are listed under Put Back. Item 2's line reads "Hollow Heron was already pulled. Put it back: it is
  listed under Put Back on this order." Item 3 does not apply to it.
- **One line's stand-down** (`app/src/Orders.tsx` `LineStandDown`) follows the same three rules.
- The check has one home on the server, `store/orders.py` `Ledger.close_line` and
  `server/capture_server.py` `do_order_close`. The answer names the skipped pulled lines under
  `pulled`, as the cases on this branch read it, so the app can word items 2 and 3. It must also
  say which lines already held a reason, and which one, for item 4.
- At 820 the toast covers the foot of the Manage sheet, as every toast does there today.
