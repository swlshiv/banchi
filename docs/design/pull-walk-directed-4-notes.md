# Pull walk, directed: One Flip

Open `pull-walk-directed-4.html#s=<state>&t=light|dark`. States: `first`, `mid`, `sold`, `missing`, `box`, `buyer`, `done`.

## The idea

He turns each section once, back to front, and the foot of the page is that section as it stands in his hand. The left column says how far to turn, the card number, how many to take, and whose envelope the last card goes into. The right column says who wants the card, and holds the press. A box change is a page of its own.

Card numbers count the cards still in the section (D58, a section closes up after each sale), so the missing card of the first section reads Card 11, not 22.

Keys: Space takes and goes on, X Not Here, U Undo, 1 to 9 another copy or who goes without, B what a buyer of this card lacks, Enter and Esc resume on the first page.

At 820 the left column becomes a row on top, the other places wrap under the section, and the last card, the buyers and the press stand below.

## What it gives up

- No count of the whole run shows during the walk. The first page holds it.
- The first card of a section is still counted from the back.
- Pictures in a section of 18 wanted cards, and on the last page, are small.
- Two photos lost an edge and the card data does not flag them. The page names them itself.

## Three choices I am least sure of

1. All wanted pictures of a section stand up at once. It is rich, and 18 of them are busy.
2. The envelope of the card in his fingers stands low at the left, far from the press.
3. The page picks who goes without (the newest order), and one press on a name changes it.

## Judges' points not taken

- "3 on" gone, card number as headline, or "Take N" as the only large figure: the brief asks for the count to turn, read with the box on his knees. "Next One" is now one small line.
- No box page or buyer panel: the brief asks for both.
- Other copies beside the big card: they keep one row, now with pictures, so the card keeps its place.
- A missing card that Space cannot pass: the brief says the next press goes on. The state is loud, and Found It takes it back.
- Drawn boxes and envelopes, a cream light look, a total on the first page: each adds a layer to a calm page.
- A stop at a new section in the same box: a New Section band says it, with no extra press.

## Departures

Each line is for the owner to rule. None blocks.

1. One flip for each section, one copy at a time, in box order. Departs from: most copies first (`pipeline/walkplan.py` `plan`). The same card comes up again later. Owner grant: yes
2. Copies come up from the back to the front. Departs from: front to back within one take (`pipeline/walkplan.py` `plan`). Owner grant: yes
3. Sections with equal counts stay with the box in hand, so the box changes 14 times here, not 18. Departs from: the box name breaks a tie (`pipeline/walkplan.py` `_drawn_key`). Owner grant: yes
4. Buyers are picked on the first page, which then leaves. Departs from: Orders stays beside the walk (D220, Orders is Inventory's screen). Owner grant: yes
5. One Mark Sold for the copy in hand, not one on each copy row (`app/src/OrdersWalkPane.tsx` `rowsOf`). Owner grant: yes
6. Other copies show as one row of pictures with card numbers, not a row each. Owner grant: yes
7. A missing copy moves to another place by itself, or is counted short with the buyer's name. What Not Here writes to stock is not decided here. Owner grant: yes
8. A taken copy counts for the oldest order first, and the page then names that envelope or parcel. No copy is given to a buyer before the sale. Owner grant: yes
9. Where this copy's photo lost an edge, another copy's photo of the print stands in, marked "Print Photo". Owner grant: yes
10. The dark look: the card lights the page, and cyan marks what he can press. It is outside today's tokens, and only light and dark of the four themes are drawn. Owner grant: yes
11. The big press is much larger than Undo and Not Here. Owner grant: yes

Press motion: only the cards move, in under 200 ms, and the taken one leaves to the lower left. The flying bills of Mark Sold stay. With reduced motion, nothing moves.
