# Pull walk, directed: One Flip

Open `pull-walk-directed-4.html#s=<state>&t=light|dark`. States: `first`, `mid`, `sold`, `missing`, `box`, `buyer`, `done`.

## The idea

The section stands at the foot as it stands in the hand, so each section is turned once, back to front. That one object is the ruler, the list of what comes and the place. A thin line ties the card in hand to the big card above it. The left column says how many cards to turn. The right column says who the card is for and takes it.

Keys: Space takes and goes on, X Not Here, U Undo, 1 to 3 another copy, B what a buyer lacks, W gives a short card to the other buyer.

At 820 the left column becomes a row on top, the buyers and the press move under the section, and the box row wraps to two rows of seven.

## What it gives up

- No count of the whole run shows during the walk. The first and last pages hold it.
- At the first card of a section he still counts from the back, because no card of it is taken yet.
- The pictures in the section are small (66 by 92). Their two heights are only for room.
- Wanted cards take wider slots than the others, so the edges are not spaced to scale.
- Ten cards have no photo of any copy with a whole edge. They say "Edge Lost".

## Three choices I am least sure of

1. Pictures of all wanted copies stand up at once. It is rich, and 18 of them are busy.
2. The buyers for the card in hand take the top right as a list, not one name.
3. The page picks who goes without (the newest order), and W changes it after.

## Departures

Each line is for the owner to rule. None blocks.

1. One flip for each section, one copy at a time, in box order. Departs from: densest card first (`pipeline/walkplan.py` `plan`). Gain: each section is turned once. Loss: the same card comes up again later. Owner grant: yes
2. Copies come up from the back to the front. Departs from: copies of one take go front to back (`pipeline/walkplan.py` `plan`). Owner grant: yes
3. Buyers are picked on the first page, which then leaves. Departs from: Orders stays beside the walk (D220, Orders is Inventory's screen). Owner grant: yes
4. One Mark Sold for the copy in hand, not one on each copy row (`app/src/OrdersWalkPane.tsx` `rowsOf`). Owner grant: yes
5. Other copies show as one line of places, three and then a count, not as a row each. Owner grant: yes
6. The page sends a missing copy to another place by itself, or counts it short and names the buyer. What Not Here writes to stock is not decided here. Owner grant: yes
7. A card number counts as the section stood when it was opened. Taken cards do not renumber it (D58, a section closes up after each sale). Owner grant: yes
8. A taken copy counts for the oldest order first in the buyer view. No copy is given to a buyer before the sale. Owner grant: yes
9. Where this copy's photo lost an edge, the photo of another copy of the print stands in, and the title says "Print Photo". Owner grant: yes
10. The dark look: the card lights the page, and cyan marks what he can press. It is outside today's tokens, and only light and dark of the four themes are drawn. Owner grant: yes
11. The big press is much larger than Undo and Not Here. Owner grant: yes

Press motion: only the cards move, in 170 ms. The flying bills of Mark Sold stay. With reduced motion, nothing moves.
