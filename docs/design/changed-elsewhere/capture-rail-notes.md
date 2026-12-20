# Held line: Capture rail

Mockup: `capture-rail.html` in this folder. Designer kind: informed. It opens from disk with no server.
Items 1 to 6 of `inventory-search-notes.md` hold here too: the words, the form of the press, the kept room, the new
kit `HeldLine`, when the line appears, and what a screen reader hears. They are not repeated.

Deep links take `#s=<state>&p=<place>&form=<text|button>&t=<light|dark>&w=<1440|820>`, plus `h=<ids>` (hidden options).
States: `rest`, `held`, `reading`, `shown`, `failed`, and `dealing` (today, while the dispenser deals).
Places: `dealing`, `own`, `undo`. Each state is drawn at 1440 and 820, in light and dark.
Examples:

- `capture-rail.html#s=held&p=dealing&form=text` (the pick, all four frames)
- `capture-rail.html#s=dealing&p=dealing&form=text&t=light&w=1440`
- `capture-rail.html#s=held&p=undo&form=button&t=dark&w=820`

Sizes: the brief's, 1440 and 820 (`layout.py devices` gives no list). At 1440 the rail column is `--cap-rail-w`, 340px
(`app/src/CaptureScreen.css`). At 820 the tiles are one row of 56px tiles. The film is drawn 692px wide there. That
width is the Inventory frame's, not measured on Capture.

Sample. The rail shows 18 tiles, #226 to #243. The other window undid #243 and #242, so 16 tiles remain after the press.

1. **Where the rail's line goes.** Option "Share the dealing note's line" (id `held-dealing`): the line kept today for
   "Showing the newest 15 while the dispenser deals." (`app/src/CaptureScreen.tsx`, the `Slot` with
   `capture-film-paused`; D316, the dealing rail). Option "Its own line above the tiles" (id `held-own`). Option
   "Share the undo answer's line" (id `held-undo`, the `capture-undo-note` line under the tiles).
   Gain of "Share the dealing note's line": no new empty line. The line sits over the tiles, where a note about the
   whole rail belongs.
   Loss: the two notes share one slot. When both apply, the held line wins, because it carries the press. The dealing
   note comes back after the press. On a coarse pointer the press takes the 40px floor, so the slot is 40px at rest.
   Gain of "Its own line above the tiles": no sharing rule. Loss: a second empty line at rest, in a tight column.
   Loss of "Share the undo answer's line": that line answers this window's own U press. A held line there reads as an
   undo's answer, and an undo while it shows would overwrite it.
   Pick: "Share the dealing note's line".
   Owner grant: yes (it changes how D316's kept line is used).

2. **The slot keeps today's size on a desk.** The dealing note is 17.4px tall at 1440; the held line with the text
   press is 15px. Both are kept as ghosts, so the slot is 17.4px in every state, as today. Measured under each frame.

3. **A stale rail and the U key.** While the line shows, the rail still draws #243 and #242, which the other window
   undid. U (`UNDO_KEY_LABEL`) and a tile press act by capture id. The builder must confirm that an undo of a card
   that is already gone is refused, with an answer in the undo line, and never undoes a different card.

4. **What the press redraws.** The tiles: #243 and #242 go, and the newest tile is #241. In the mockup, dotted
   outlines mark what the other window changed; they are mockup marks, not product.
