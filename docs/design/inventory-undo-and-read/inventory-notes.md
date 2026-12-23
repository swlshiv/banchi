# Inventory: a failed boxes read, and a move that cannot be undone

Mockup: `inventory.html` in this folder. Designer kind: informed. It opens from disk with no server. Every name,
count and number on it is a sample.

Links: `#s=<state>&t=<theme>&w=<1440|820>`. Add `v=new` or `v=today` for one screen alone, and `p=busy` or
`p=again` for a later moment.

- `inventory.html#s=unread` (moments `p=busy`)
- `inventory.html#s=stale` (moments `p=busy`, `p=again`)
- `inventory.html#s=undo`

Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`. Sizes: 1440 and 820 wide. The frame heights are
assumed. Each New frame prints how far the parts that stay on screen moved when the state appeared.

The CSS and the icon paths are the app's own, copied whole. The sidebar, the photograph, the neighbor line and the
position bar are dashed stand-ins.

No item needs the owner. Each follows a shipped pattern or a repo rule.

## The boxes were never read

1. **The notice.** The kit's `Retry` (`app/src/kit/index.tsx`), titled "Could not read your boxes", as
   `app/src/MixView.tsx` titles "Could not read your stock". The server's text sits behind "What the server said".
   It takes the place of the loading shape. The empty state and "Capture a card" are not drawn.
   Gain: it reads as a failed read, never as an empty store.
   Loss: it is red even when the server's answer was a refusal.
   Pick: `Retry`, not `FailureNotice`. `FailureNotice` draws no button for a refusal, and the press must always be
   there.

2. **The area keeps its size.** The loading shape stays under the notice, unseen (`.mk-hold` in the mockup is the
   one new CSS rule, for `app/src/BoxBrowse.css`).
   Gain: the page is as tall as it was while loading, with no written height.
   Loss: a hidden node for each failed read. Set `aria-hidden` on it.

3. **Try Again.** The notice stays and its button turns busy. The loading shape does not come back first. A read
   that succeeds draws the boxes. One that fails again leaves the same notice.
   Gain: nothing moves at the press. Loss: none found.

4. **What the builder must hold** (`app/src/BoxBrowse.tsx`).
   - A failed read wins over `noBoxesYet` and over `buriedOnly`. Today, with records from deleted boxes, a failed
     read would draw only the Deleted boxes rail.
   - Draw one notice. While this one stands, do not also draw the deleted-records notice. The same press reads both
     again (`reloads`).
   - A failed read is not an answer for the shelf pick (the effect in `app/src/BoxBrowse.tsx` that reads
     `boxesAnswered` and `wanted`). After a good Try Again the screen opens the box the address asked for, never
     the Deleted boxes shelf. Today a failed read with deleted records picks that shelf and forgets the asked box.

## A later read failed and the old list stands

5. **A toast that stays.** Title "Could not read your boxes.", line "This is the old box list.", press "Try Again".
   It has no clock. It follows `ShowAgain` in `app/src/changedElsewhere.tsx` (`ToastLine` and `ToastPress`).
   A second failure says "Still the old box list." in the same box.
   Gain: nothing on screen moves or makes room.
   Loss: it sits away from the box list, and after its close button the old list has no mark.
   Pick: the toast. A banner above or inside the rail pushes the list down. The rail keeps no empty line at rest
   (`app/src/kit/filters.tsx`, `quietAtRest`).

6. **What the builder must hold.**
   - One such toast at most. A new failure replaces it. A read that succeeds removes it.
   - Show it only while the old list is still drawn. If the box's own card read fails too, `setRows(null)` removes
     the list and the notice that is there today speaks. Then this toast is false, so remove it.
   - The return read (`useChangedElsewhere`) stays as it is.
   - At 820 it can stack on a receipt toast and cover copy rows. That gap is `inventory-toast-covers-row-undo` in
     `docs/notes`.

## A move that cannot be undone

7. **The message.** A refusal toast, amber, with one press, "Show Card", and no clock: "Hollow Heron stays in
   Spares." and "The sections of Drawer A changed, so Undo cannot put it back. Show the card, then use Move." A card
   with no name reads "This card". The built screen differs from the mockup, which draws a second row for the live
   card: the walk stands on the old record, where Move is refused, so the press takes it to the card.
   Gain: it says where the card is and what to press, with no server words.
   Loss: the person opens Move by hand.
   Pick: no card number, because the number the receipt holds may be old. No Move press in the toast, because the
   section must be the person's own pick.

8. **The receipt goes.** Drop the receipt and its toast, so no Undo and no `U` offers this move
   (`app/src/Inventory.tsx`, `undoNow`). The next `U` reaches the write before it, as after any spent receipt.

9. **When this message is true.** Use it only when the answer proves that nothing moved: the section is gone, the
   layout changed, or the server cannot name the section. If the card has left the box it went to, say the server's
   refusal, and drop the receipt and its toast too. That refusal is permanent, so a kept receipt would fail at every
   later `U`. A card that is sold, retired or being read keeps the receipt, because a later press can work. So does a
   5xx or a lost connection, because the card may have moved. There, use the "The store did not confirm" wording
   (`app/src/server.ts`, `gotNoAnswer` and `unconfirmedWrite`). A failed boxes read between the two tries says that
   the card stays and that the boxes could not be read. Each kept case is one toast with "Try Again", which a touch
   screen can press. It replaces the one before it and goes when the receipt goes.

10. **A move back that works** to the end of a section keeps today's "Move undone" toast. Its body names where the
    card landed. The walk follows the card, if it still stood on a place the card left. It needs no new drawing.

## Words

11. **"Try Again".** `docs/DESIGN.md` R5 gives a button Title Case. The kit's `Retry` defaults to "Try again", so
    the notice passes `retryLabel="Try Again"`.
