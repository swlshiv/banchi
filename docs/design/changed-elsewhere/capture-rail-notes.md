# Changed in another window: Capture

Mockup: `capture-rail.html` in this folder. Designer kind: informed. It opens from disk with no server.
Items 1 to 7 of `inventory-search-notes.md` hold here too: the toast, the words, the form of the press, when the toast
appears, after the ×, the stack's limit of five, and what a screen reader hears. They are not repeated.

Deep links take `#s=<state>&p=<last|stack>&form=<line|action>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>`.
Each state is drawn at 1440 × 900 and 820 × 1180 (heights assumed), in light and dark. Examples:

- `capture-rail.html#s=held&p=last&form=line` (the pick, all four frames)
- `capture-rail.html#s=held&p=stack&form=action&t=dark&w=1440` (the measure flags the viewfinder)
- `capture-rail.html#s=failed&p=last&form=line&t=light&w=820`

Geometry, from `app/src/CaptureScreen.css`, not measured on a live screen.
At 1440 × 900 (the desk layout, `.capture-shell`): rail 340px (`--cap-rail-w`), the stage, and the last capture
column, `max(250px, (stage height − 164px) × 9 / 16)` (`--cap-last-w`), 337.5px here, with 32px page padding.
At 820 × 1180 (its 1279px query): the stage 380.5px wide and 720px tall at the left, the run card and the last capture
at the right, the Recent rail across, the claim cards under it, with 20px page padding.
The Recent rail is drawn as it is. The viewfinder, the run card with its shutter, the last capture, the shell and the
page head are stand-ins at those sizes.

Sample. The rail shows 18 tiles, #226 to #243. The other window undid #243 and #242.

1. **Where the toast sits.** Option "Clear of every press" (id `toast-last`). At 1280 and wider, the stack's right
   edge is the page's and its width is the last capture column's. Below 1280, the stack moves to the top right, over
   the page head's counts. Option "The stack's own place" (id `toast-stack`): 16px in from the bottom right, 380px
   wide.
   Gain of "Clear of every press": the measure finds it clear of the viewfinder and the shutter in every frame. At 820
   it is also clear of the Recent tiles, which are undo presses. At 1440 it covers the foot of the last capture (the
   reader's words about the newest card), which the press redraws anyway. The top placement follows the stack's move
   to the top beside the Codes sheet on a phone (`app/src/Codes.css`).
   Loss of "Clear of every press": two new rules for Capture. At 820 it hides the page head's counts while it stands.
   If the page is scrolled down, the run card can pass under it.
   Loss of "The stack's own place": at 1440 × 900 the 380px toast is wider than the 337.5px column, so it reaches
   2.5px onto the viewfinder (the measure flags it). At 1440 × 800 the column is 281px, so it covers about 59px of the
   viewfinder. At 820 it covers the foot of the Recent tiles.
   Pick: "Clear of every press". The rules are product CSS, outside my scope. The width needs `--cap-last-w`, which
   is set on the Capture page, not on the body that holds the stack, so the builder must carry it there.
   Owner grant: yes.

2. **A stale rail and the U key.** While the toast stands, the rail still draws #243 and #242. U
   (`UNDO_KEY_LABEL`) and a tile press act by capture id. The builder must confirm that an undo of a card that is
   already gone is refused, with an answer in the undo line, and never undoes a different card.

3. **The dealing note is unchanged.** The toast floats, so the line kept for "Showing the newest 15 while the dispenser
   deals." (D316) keeps its own place. Nothing shares a line.

4. **What the press redraws.** The press takes the sitting again (`app/src/CaptureScreen.tsx` `getCaptureSitting`):
   #243 and #242 go, the newest tile and the last capture are #241, and U names #241. In the mockup, dotted outlines
   mark what the other window changed; they are not product.
