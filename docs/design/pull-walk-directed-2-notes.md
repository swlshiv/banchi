# Pull Walk, one long run (directed)

**Idea.** The walk is one conveyor on one screen. The card in hand is large and fixed, with its two neighbors on both sides of it as they stand in the box. Cards to come wait under it, taken cards slide up, and the section number is huge as you enter it. Under the card the section is seen edge-on, one sliver a card: pulled cards leave gaps.

**Gives up.** The buyer list beside the card, any overview of the boxes during the walk, and jumping to a section (you can only look ahead with the arrows).

**Choices** (gain, loss, my pick)

1. Buyers are picked on a start line, none ticked, then leave the screen. Gain: the card gets the width. Loss: to change buyers you finish or start a new walk. Pick: keep. Departs from: today's Orders layout, list at left and card at right. `Owner grant: yes`
2. Order as today: fullest section first, then most copies, then name (`app/src/Orders.tsx` `cardsHere`, `pipeline/walkplan.py` `Stop` takes), copies by ascending card number. Gain: nothing new to learn. Loss: the hand can jump about inside a section. Pick: keep.
3. A card split across sections shows its whole total at first ("3 here, 1 in WB1 R2, Section 2") and comes back there for the rest. Gain: no walking back and forth. Loss: that card shows twice. `Owner grant: yes`
4. "Not Here" (X) moves to the next copy, and "Name It Short" (S) closes the line. Both are new. Gain: the walk never stops. Loss: what they write to stock is undecided; I would write nothing yet. `Owner grant: yes`
5. A new dark palette: near black, with cyan for the place, orange for the section, mint for sold, pink for short, gold for money. Light keeps the app's colors. Loss: these values are not in the tokens. `Owner grant: yes`
6. After the first sale in a section, its huge name shrinks to the top left. Gain: the card never moves. Loss: a quiet corner until the next section.

**Least sure of**

- Space marks the lowest-numbered copy in this section unless you press another number. It claims none for a buyer, but it is a default.
- The big picture is the photo of that very copy. Some photos are close-ups that cut the card. The printing's stock art would be cleaner and less true.
- A taken card in the top line is small, about 50 px wide: enough to recognize, not to read.

**At 820** the two side columns drop under the card, the neighbors stay beside it, the taken line hides and the choices wrap.

The data has no card without a photo; that case is drawn in code only (a named blank card).
