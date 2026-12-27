# Pull walk, directed designer 5: the shelf, lit

## The idea

The shelf is the start and the map. The walk is one card. The envelopes that the card feeds wait at the foot, and the sold card goes into one.

States: `#s=first`, `mid`, `places`, `other`, `sold`, `undo`, `missing`, `box`, `buyer`, `done`, `deep`, each with `&t=light` or `&t=dark`. `&n=N` walks N more cards on.

Keys: Space takes and goes on. U undoes. N is Not Here. B shows what a buyer lacks. 1 to 3 pick another place of the card, and M shows more places. At a gap or on the end page, 1 to 4 pick who goes without. / finds a buyer and Enter ticks. Esc goes to the shelf.

## What it gives up

- One card leads, so the rest of the section is small pictures and lit edges.
- The walk has no list of orders. Each buyer is one key away.
- Envelopes take the bottom sixth of the walk.
- The big card is a 330 px photo at about 1.17 times its size, so it is soft.

## The three choices I am least sure of

- A red outlined slot alone says which envelope the card in hand goes to.
- The first-page and end-page card pictures are small (about 55 px and 40 px).
- "3 on" stays as the figure for how far on. It can read as a count beside Take 3.

## Departures

- One flip for each section: copies come up from the back, one at a time, and the count falls. Departs from: `pipeline/walkplan.py` `plan`. Owner grant: yes.
- Sections stay fullest first, and a tie stays in the open box (16 box openings on this sample). Departs from: `pipeline/walkplan.py` `_drawn_key`. Owner grant: yes.
- Card numbers hold during the walk. Departs from: D58 (a card's number counts cards), `pipeline/join.py` `Position`. Owner grant: yes.
- No list of orders and no card pane on the walk. Departs from: D220 (Orders is Inventory's screen). Owner grant: yes.
- One card to sell at a time, with up to three other places per page and no pictures. Departs from: D279 (pick a count, show every copy). Owner grant: yes.
- The card goes into its envelope, and no banknotes fly. Departs from: `app/src/CardLocations.tsx` `SaleBills`. Owner grant: yes.
- When no spare copy is left, he picks who goes without, and a held copy can move to another envelope. The page names the last buyer in line first. Departs from: `app/src/OrdersWalkPane.tsx` `pickOrderFor`. Owner grant: yes.

## Judge points not followed

- No envelope row, or flat trays: the brief asks for envelopes and parcels with a stamp. They are quieter now and keep fixed places.
- Flying cash: the brief puts the card into the envelope instead.
- "Take 1" with the print's total beside it: the brief's count falls 4, 3, 2, 1. A line names the later cards.
- A box screen without the shelf: the brief asks to see the shelf again. A large box name now leads it.
- A red state that Space cannot pass: the brief says the next press goes on. Space waits 0.9 s only.
- Renumbering after each take: held numbers keep "Card 22" true at the box.
- A text list in the buyer sheet: card pictures stayed, with all buyers listed beside them.

## Limits

Drawn for 1440 by 900 in light and dark. At 820 the walk scrolls; only some states were looked at there. Today's Not Found flow was not compared with Not Here. Some sample photos are cropped and the data does not mark them. The page swaps them by a hand list, so a real app needs that mark.
