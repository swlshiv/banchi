# Pull walk, directed: One Flip

Open `pull-walk-directed-4.html#s=<state>&t=light|dark`. States: `first`, `mid`, `sold`, `missing`, `box`, `buyer`, `done`.

## The idea

He turns each section once, back to front, and the foot of the page is that section as it stands in his hand: one equal slot for each card still in it, so a card stands at its true depth, and taken cards are gone. The left column says how far to turn in a small line, the card number large, how many to take largest, and whose envelope the last card goes into. The right column says who wants the card, and holds the press. Past the end of a section a divider stands before the neighbor, with its section named. A box change is a page of its own.

Card numbers count the cards still in the section (D58, a section closes up after each sale), so the missing card of the first section reads Card 11, not 22.

Keys: Space takes and goes on, X Not Here, U Undo, 1 to 9 another copy or who goes without, B what a buyer of this card lacks, Enter and Esc resume on the first page.

At 820 the left column becomes a row on top, the other places wrap under the section, and the last card, the buyers and the press stand below.

## What it gives up

- No count of the whole run shows during the walk. The first page holds it.
- The first card of a section is still counted from the back.
- The row is a map, not a picture to match: where wanted cards stand close, they overlap.
- The last page scrolls, about three screens for a full walk, so that each card is over 90 px wide. The first screen ends on a whole row, and Not in Boxes stays beside it.
- Where a card stands in many sections, the other copies are small, and a tenth copy has no number key.
- Two photos lost an edge and the card data does not flag them. The page names them itself.

## Three choices I am least sure of

1. All wanted pictures of a section stand up at once, over each other where they are close. It is rich, and 18 of them are busy.
2. The envelope of the card in his fingers stands low at the left, far from the press.
3. The page picks who goes without (the newest order), and one press on a name changes it.

## Judges' points not taken

- "3 on" gone: the brief asks for the count to turn. It is now a small line, like "Next One".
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
12. Mark Sold keeps the flying bills of today (`app/src/CardLocations.tsx` `UndoSaleButton`), and here they fall below the press, clear of Not Here. Departs from: on a press only the cards move. Owner grant: yes

Left from the last reading, each needing a new idea or a new layer: the envelope name stands far from Mark Sold, the other copies have no neighbors, the space under For and under the row stays empty, the first page's shelf heads make no columns, and Vilemaw's only photo shows the tray edge.

Press motion: only the cards move, in under 200 ms, and the taken one leaves to the lower left. The bills of Mark Sold are the one other motion (departure 12). With reduced motion, nothing moves.
