# Changed in another window: Inventory search

Mockup: `inventory-search.html` in this folder. Designer kind: informed. It opens from disk with no server.
The owner ruled that this is a toast, not a reserved line. Items 1 to 7 hold for all three mockups in this folder.
`box-browse-notes.md` and `capture-rail-notes.md` point here.

Deep links take `#s=<state>&form=<line|action>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>` (hidden options).
The other two mockups add `p=<place>`.
States: `rest` (no change seen), `held` (the toast stands), `reading` (after the press, the read runs), `shown` (the
new answer is drawn; no toast), `dismissed` (the × was pressed; no toast, the old answer stays), `failed` (the read
after the press failed). Each state is drawn at 1440 and 820, in light and dark. Examples:

- `inventory-search.html#s=held&form=line` (the pick, all four frames)
- `inventory-search.html#s=reading&form=line&t=light&w=820`
- `inventory-search.html#s=failed&form=action&t=dark&w=1440`

Each frame is one viewport. The toast stack sits in it where kit.css `.bn-toasts` puts it on the screen. Under each
frame, a measure line says: whether any part of the screen moves when the toast is taken out (every state says
"Nothing moves"), the toast's size and offsets, what it covers by name, and on Capture whether it covers the camera
or the shutter.

Sizes. `layout.py devices` gives no device list, so the widths are the brief's: 1440 and 820. The brief gives no
heights. I assumed 1440 × 900 (a desk) and 820 × 1180 (an iPad in portrait). The rail and pane widths come from
BoxBrowse.css `.browse-body`. The shell's sidebar, the page head and the card pane below its head are stand-ins.
The 820 frames act as a coarse pointer, so the toast's press is 40px tall there.

Sample. The store has 6 boxes. The search is "rengar". The other window sold rows #42 and #43 of WB1 R2, so the walk
has 12 matches after the press, not 14.

## Common to all three screens

1. **A toast, not a line.** The kit's one toast stack (`app/src/kit/toast.tsx` `toast`, drawn by `Toaster`), kind
   `status`, with `ttlMs: 0`. With no clock it has no drain bar, and it stays until the person presses
   "Show it again" or its ×.
   Gain: it floats, so nothing on the screen moves and no room is kept at rest (D313 holds with no reserved row).
   One home for every screen. It reuses the stack's own placement rules.
   Loss: it covers whatever is under it while it stands (named per frame).
   Pick: the toast. This is the owner's ruling.

2. **The words.** Title "This changed in another window."; press "Show it again" (the brief's words, and the press name
   ReviewBand uses in `app/src/ReviewBandSheet.tsx` `BandSheet`). After a failed read: "It did not load." with
   "Try again".

3. **The form of the press.** Option "A line inside the toast" (id `press-line`): a `ToastLine` with a `ToastPress`
   under the title (`app/src/kit/toast.tsx` `ToastLine`, `ToastPress`). Option "The toast's action button"
   (id `press-action`): the toast's own `action`, at its right, as a receipt draws Undo.
   Gain of "A line inside the toast": a `ToastPress` never dismisses the toast. While the read runs, a ring turns in
   the press, so the answer is at the press. A failed read changes the line in place. The toast is sized by its
   tallest line from the first paint, so nothing in it moves.
   Loss of "A line inside the toast": the held toast is taller than it needs to be (103px at 1440, 115px at 820),
   because it keeps the failed line's room.
   Gain of "The toast's action button": it is the shortest toast (52px at 1440, 64px at 820), and it is the same
   form as every receipt.
   Loss of "The toast's action button": `Toaster` dismisses the toast on the press, before the read lands. Nothing on
   screen says a read runs. A failure needs a second toast.
   Pick: "A line inside the toast".
   Owner grant: yes.

4. **When the toast appears.** On return to the window: on `focus` and on `visibilitychange`, after a 300ms pause,
   one silent read, as `app/src/OrdersWalkPane.tsx` `useOrderWalk` rereads its walk. If the read differs from what is
   on screen, the toast appears. If the read fails, nothing appears and the screen stays as it is. While the toast
   stands, a later return that finds a newer difference raises no second toast; the one press shows the newest read.
   Departs from: `useOrderWalk` puts a changed answer on screen at once. Here the screen holds it until the press
   (D181, the press takes the order again; D313, nothing moves unless the person moves it).

5. **After the ×.** The toast goes, and the screen keeps the old answer. The next return that finds a difference from
   what is on screen raises the toast again. The person is never left on a stale screen with no word of it after a
   later return.
   Owner grant: yes.

6. **The stack's limit of five.** `toast` fades the oldest standing toast when a sixth arrives. A toast with no clock
   can be pushed out that way, for example by a run of receipts on Capture. The builder must keep this toast standing,
   or raise it again on the next return. This needs a change in `app/src/kit/toast.tsx`, outside my scope.

7. **What a screen reader hears.** The stack is `aria-live="polite"` (`Toaster`), so the title and the press are read
   once. The toast takes no focus, so a key press still reaches the screen. A failed read in "The toast's action
   button" form is a fault toast, `role="alert"`.

## This screen

8. **Where the toast sits.** The stack's own place: 16px in from the bottom right, at most 380px wide
   (kit.css `.bn-toasts`). At both widths it is over the card pane, below the card's head, and clear of the rail.
   No new rule.

9. **The press redraws the whole walk.** The press reads the walk again and redraws it: 14 matches become 12, the box
   list and the count line update, and the current row (#3) keeps the selection. Nothing changes before the press.
