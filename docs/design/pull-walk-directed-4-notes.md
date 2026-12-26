# Pull walk, directed: One Flip

Open `pull-walk-directed-4.html#s=<state>&t=light|dark`. States: `first`, `mid`, `sold`, `missing`, `box`, `buyer`, `done`.

## The idea

The section stands at the foot as it stands in the hand, so each section is turned once, back to front. It is the ruler, the list of what comes and the place, tied by a line to the big card above it. The left column is the way: how many to turn, the card number, how many to take, and under it what just happened, with Undo. The right column is who the card is for, and the press. The row under the section holds every other place of the card, each with its key.

Keys: Space takes and goes on, X Not Here, U Undo, 1 to 9 another copy, or who goes without when a card is short, B what a buyer of this card lacks, Enter and Esc resume on the first page.

A sale is never forgotten. Back on the first page mid-walk, the big press resumes and the counts show what is left. Ticking buyers there plans only what is still owed to them.

At 820 the way becomes a row on top, the places wrap under the section, and the last act, the buyers and the press stand below.

## What it gives up

- No count of the whole run shows during the walk. The first page holds it.
- At the first card of a section he still counts from the back.
- The pictures in the section are small and stand at two heights when crowded. Wanted cards take wider slots, so the edges are not spaced to scale.
- The end page scrolls: 100 rows of bought cards do not fit one view. The Not in Boxes list stays beside them.
- Two photos lost an edge and the card data does not flag them. The page names them itself; the data should.

## Three choices I am least sure of

1. All wanted pictures of a section stand up at once. It is rich, and 18 of them are busy.
2. The answer to a press stands low at the left, not at the press itself.
3. The page picks who goes without (the newest order), and one press on a name changes it.

## Departures

Each line is for the owner to rule. None blocks.

1. One flip for each section, one copy at a time, in box order. Departs from: most copies first (`pipeline/walkplan.py` `plan`). Gain: each section is turned once. Loss: the same card comes up again later. Owner grant: yes
2. Copies come up from the back to the front. Departs from: copies of one take go front to back (`pipeline/walkplan.py` `plan`). Owner grant: yes
3. Sections with equal counts stay with the box in hand, so the box changes 14 times here, not 18. Departs from: the box name breaks a tie (`pipeline/walkplan.py` `_drawn_key`). Owner grant: yes
4. Buyers are picked on the first page, which then leaves. Departs from: Orders stays beside the walk (D220, Orders is Inventory's screen). Owner grant: yes
5. One Mark Sold for the copy in hand, not one on each copy row (`app/src/OrdersWalkPane.tsx` `rowsOf`). Owner grant: yes
6. Other copies show as one row of card numbers by section, not a row each with pictures. Owner grant: yes
7. The page sends a missing copy to another place by itself, or counts it short and names the buyer. What Not Here writes to stock is not decided here. Owner grant: yes
8. A card number counts as the section stood when it was opened. Taken cards do not renumber it (D58, a section closes up after each sale). Owner grant: yes
9. A taken copy counts for the oldest order first. No copy is given to a buyer before the sale. Owner grant: yes
10. Where this copy's photo lost an edge, the photo of another copy of the print stands in, and the page says "Print Photo". Owner grant: yes
11. The dark look: the card lights the page and wears a cyan edge, and cyan marks what he can press. It is outside today's tokens, and only light and dark of the four themes are drawn. Owner grant: yes
12. The big press is much larger than Undo and Not Here. Owner grant: yes

Press motion: only the cards move, in under 200 ms, and the taken one leaves to the lower left. The flying bills of Mark Sold stay. With reduced motion, nothing moves.
