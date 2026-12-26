# Pull walk, directed designer 5: the shelf, lit

## The idea

The shelf is the start and the map. The walk is one card. The envelopes that the card feeds wait at the foot, and the sold card goes into one.

States: `#s=first`, `mid`, `sold`, `missing`, `box`, `buyer`, `done`, each with `&t=light` or `&t=dark`. `#s=undo` shows a sale put back. Keys: Space takes and goes on, U undo, N not here, B what a buyer lacks, 1 to 3 another copy, Esc back to the shelf.

## What it gives up

- One card leads, so the rest of the section is small pictures and lit edges.
- The walk shows no list of orders. A buyer's full list is one key away.
- The end page shows each envelope's cards as small pictures. A name is one press away.

## The three choices I am least sure of

- The open section is magnified in the comb at the top. It can read as bars, not as cards.
- The envelope row moves when a card feeds one buyer and the next card feeds four.
- A buyer's envelope gets the stamp only when nothing is owed. Few close, because many buyers lack cards that are not in the boxes.

## Departures

- One flip for each section: the copies come up from the back to the front, one at a time. A card needed four times comes up four times, and its count falls. Departs from: `pipeline/walkplan.py` `plan`, which takes the card with the most copies first at a stop. Owner grant: yes.
- Card numbers hold during the walk, so "Card 22" and "3 on" stay true. Departs from: D58 (a card's number counts cards), `pipeline/join.py` `Position`. Owner grant: yes.
- No list of orders and no card pane on the walk. Departs from: D220 (Orders is Inventory's screen). Owner grant: yes.
- One card to sell at a time. Up to three other places of that card stand in one line, without pictures. Departs from: D279 (pick a count, show every copy). Owner grant: yes.
- The card goes into its envelope, and no banknotes fly. Departs from: `app/src/CardLocations.tsx` `SaleBills`. Owner grant: yes.

A sale goes to the buyer as today: the fewest still owed first, then the oldest order (`app/src/OrdersWalkPane.tsx` `pickOrderFor`). No copy is given to a buyer before the sale.

## Limits

At 820 the card and its neighbors shrink, the card's facts move above them and the envelopes wrap, so the walk scrolls. Only light and dark are drawn. Today's Not Found flow was not compared with Not Here.
