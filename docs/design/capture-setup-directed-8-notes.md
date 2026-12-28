# Capture, directed 8

Designer kind: directed. Direction: finish the page that stands, keep its idea.

**Idea.** One line of work: Next, the camera, Saved. Two very large card numbers share one line, one on each side of the picture. A stop colors the camera's frame, the one bar, and the number of the missing card.

**Gives up.** The camera is a middle column, not a full stage. "All" and the larger photo each take the right column while open. Under 1280 wide the presence meter is not drawn.

**All** runs to the foot, and its rows fill the height. A sitting that fits takes the largest cards that hold it (24 cards: about 74 px at 1440 and 1540 by 900, a little under Recent's). A longer one scrolls in whole rows of cards at least 76 px wide.

**At 820.** The saved card stands under the camera beside the column; below both, the counts in one line and eight Recent cards. Under 1200 wide this fold applies. At 820 by 1180 nothing is cut; a shorter window scrolls.

## Least sure

1. **Recent keeps the box's older cards** behind this sitting's cards, numbers muted, no press on them. Gain: the column never empties at the first capture or a new section. Loss: two kinds of card in one grid.
2. **With no box, the right column lists the boxes** with a find field (B). Gain: no bare third. Loss: the Box row offers the same list.
3. **Details sits under the picture**, beside Capture and Tuning; its words open below the frame. Gain: the bar keeps one height and nothing is covered. Loss: the press is far from the bar it explains.

## Departures

Today is `app/src/CaptureScreen.tsx`; the rest keeps its behaviour.

1. Heads are words, not tracked capitals; the card's claims are plain text. Departs from: `app/src/kit.css` `.bn-label`. Owner grant: yes
2. Under a stop only the bar's press is solid; else Start Dispenser, or Capture in Manual. Chosen segments are a tint. Departs from: `.bn-seg-item` in Abyssal Bloom. Owner grant: yes
3. Before the first capture the right column shows the front card, the totals and the cards behind it. Departs from: an empty Last Capture. Owner grant: yes
4. Recent holds older cards of the box (Least sure 1). Departs from: this sitting only. Owner grant: yes
5. The box list in the right column (Least sure 2). Owner grant: yes
6. The Capture press stands under the picture, not in the set-up column. Owner grant: yes
7. Under a fault the camera's head reads "Captures Stopped"; "Paused" is only Space. After a mouse press takes cards back, no card keeps focus.
8. Held photo: Box, Section, New Section, Clear, Undo, trash and Recent are drawn off; a press says "Retry Saving First".
9. Gaps counts a card not taken as well as one not saved, and reads a dash when unknown. A section answer does not take the card: the bar asks for it.
10. Off camera is a glyph. A dispenser stop's press lives in the bar only. Phase and fires are in Tuning.
11. `]` also answers Last Section; `[` does nothing while a section is asked (departs from `stepSection`).

## For the builder

- A box row, its Front Card and Behind It read one place, so one read serves all three. A box whose front section is empty shows that section's divider card, in the row and after the press. The photos are samples; the Pokémon box's come from `pricing.js`.
- Every state has an address: `#s=<state>&t=dark|light`; every stop `#s=missed&k=<key>`, listed at `#s=stops`; `d=1` opens Details.
