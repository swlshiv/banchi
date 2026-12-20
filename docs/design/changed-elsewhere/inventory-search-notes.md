# Held line: Inventory search

Mockup: `inventory-search.html` in this folder. Designer kind: informed. It opens from disk with no server.
Items 1 to 6 hold for all three mockups in this folder. `box-browse-notes.md` and `capture-rail-notes.md` point here.

Deep links take `#s=<state>&p=<place>&form=<text|button>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>` (hidden options).
States: `rest` (no change seen), `held` (the line shows), `reading` (after the press, the read runs), `shown`
(the new data is drawn and the line is gone), `failed` (the read after the press failed).
Places on this screen: `count`, `status`. Each state is drawn at 1440 and 820, in light and dark.
Examples:

- `inventory-search.html#s=held&p=count&form=text` (the pick, all four frames)
- `inventory-search.html#s=held&p=count&form=text&t=dark&w=820`
- `inventory-search.html#s=failed&p=status&form=button&w=820`

Under each frame, a measure line gives the kept room, the slot height and the drawn line height. It prints MOVES if
the line is taller than its room. Every drawn state prints "Nothing below it moves".

Sizes. `layout.py devices` gives no device list for this repo, so the sizes are the brief's: 1440 and 820.
The rail and pane widths come from BoxBrowse.css `.browse-body`: 300px and 820px at 1440, 268px and 408px at 820.
The 820 frames emulate a coarse pointer (an iPad): `--bn-control-h-sm` is 40px there, as tokens.css sets it.

Sample. The store has 6 boxes. The search is "rengar". Box WB1 R2 has 14 matches. The other window sold rows #42 and
#43, so the walk has 12 matches after the press.

## Common to all three screens

1. **The words.** "This changed in another window." with the press "Show it again" (the brief's words). After the
   press, while the read runs, the press shows busy. If that read fails, the line says "It did not load." with the
   press "Try again".
   Gain: "Show it again" is the press name ReviewBand already uses (`app/src/ReviewBandSheet.tsx` `BandSheet`,
   `.rbs-moved`). One name, one act, on every screen.
   Loss: the line does not say what changed. The person cannot judge whether it matters before the press.
   Pick: the brief's words.

2. **The form of the press.** Option "Text press" (id `press-text`): a copy of the count line's Clear press
   (`app/src/kit/data.css` `.bn-filtercount-clear`), in the accent colour. Option "Ghost button" (id `press-button`):
   the kit's ghost small Button, as ReviewBand draws it.
   Gain of "Text press": the line fits one row in the 300px rail, 16.3px tall. It reads as part of the line it sits in.
   Gain of "Ghost button": it matches ReviewBand exactly.
   Loss of "Ghost button": it wraps to two rows even in the 300px rail at 1440 (48.3px kept room), and to 60.3px at 820.
   Pick: "Text press".
   Departs from: `app/src/ReviewBandSheet.tsx` `BandSheet` draws "Show it again" as a ghost small Button.
   Owner grant: yes.

3. **The kept room (D313, nothing moves unless the person moves it).** The line's room is kept at rest too. A proposed
   kit `HeldLine` always draws an invisible copy of the line (the ghost) and lays the live line over it in the same
   grid cell. The slot is the height of the larger of the two.
   Gain: the line can appear and go with nothing below it moving.
   Loss: an empty band at rest on every screen that holds the line: 16.3px at 1440, two rows (56.3px) in the 268px
   rail at 820, and 40px on a coarse pointer.
   Pick: keep the room.
   Owner grant: yes.

4. **Why a new kit `HeldLine`, not the kit `Slot`.** The kit `Slot` (`app/src/kit/index.tsx` `Slot`) drops its ghost
   once the line shows. That is right when the ghost and the line are the same words. Here a slot can hold two tenants
   (the Capture dealing note) and a failed line with other words. The slot must be the size of the largest tenant
   in every state. The new component is product code, so a builder writes it.

5. **When the line appears.** On return to the window: on `focus` and on `visibilitychange`, after a 300ms pause, one
   silent read, as `app/src/OrdersWalkPane.tsx` `useOrderWalk` rereads its walk. If the read differs from what is on
   screen, the line shows. If the read fails, nothing shows and the screen stays as it is.
   Departs from: `useOrderWalk` puts a changed answer on screen at once. Here the screen holds it until the press
   (D181, the press takes the order again; D313).

6. **What a screen reader hears.** The slot's wrapper is `aria-live="polite"`. The ghost is `aria-hidden` and takes no
   focus. When the line shows, a reader hears the words and the press name once.

## This screen

7. **Where the line goes.** Option "Under the count line" (id `held-count`): the last row of the filter bar, under
   "5 of 6 boxes, filtered by “rengar”". Option "Under the walk's status line" (id `held-status`).
   Gain of "Under the count line": the line sits beside the count that it makes stale. It stays in view while the
   walk scrolls.
   Gain of "Under the walk's status line": it is nearer the rows that changed.
   Loss of "Under the walk's status line": it scrolls away with the walk.
   Pick: "Under the count line".
   Owner grant: yes.

8. **The press redraws the whole walk.** The press reads the walk again and redraws it: 14 matches become 12, the
   count line updates, and the selected row stays selected if it still exists. Nothing changes before the press.

9. **Not drawn.** The card pane (the right pane) can also go stale. This mockup does not draw a line there. One read
   and one press serve the rail and the pane together.
