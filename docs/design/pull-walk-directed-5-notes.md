# Pull walk, directed designer 5: the shelf, lit

## The idea

The shelf is the start and the map. The walk is one card. The envelopes that the card feeds wait at the foot, and the sold card goes into one.

States: `#s=first`, `mid`, `places` (other copies of the card in hand), `other` (one of them chosen), `sold`, `undo`, `missing`, `box`, `buyer`, `done`, each with `&t=light` or `&t=dark`.

Keys: Space takes and goes on. U undoes. N says Not Here. B shows what a buyer lacks. 1 to 3 swap the copy in hand for another one. / finds a buyer and Enter ticks the first match. Esc goes back to the shelf.

The end page is a named list of what is short, inside each buyer's envelope or parcel.

## What it gives up

- One card leads, so the rest of the section is small pictures and lit edges.
- The walk shows no list of orders. A buyer's full list is one key away.
- The end page does not draw the packed cards. Press an envelope to see them.

## The three choices I am least sure of

- The open section is magnified in the comb at the top. It can read as bars, not as cards.
- On the end page a short card's picture is about 40 px wide. Its name carries it.
- The envelope row changes from card to card: the card just taken stays at the left with Undo, and the envelopes that the next card feeds stand under it.

## Departures

- One flip for each section: the copies come up from the back to the front, one at a time. A card needed four times comes up four times, and its count falls. Departs from: `pipeline/walkplan.py` `plan`, which takes the card with the most copies first at a stop. Owner grant: yes.
- Sections stay fullest first. On a tie, the walk stays in the open box: 16 box openings on this sample, not 19. Departs from: `pipeline/walkplan.py` `_drawn_key`, which breaks a tie by the box's name. Owner grant: yes.
- Card numbers hold during the walk, so "Card 22" and "3 on" stay true. Departs from: D58 (a card's number counts cards), `pipeline/join.py` `Position`. Owner grant: yes.
- No list of orders and no card pane on the walk. Departs from: D220 (Orders is Inventory's screen). Owner grant: yes.
- One card to sell at a time. Up to three spare places of that card stand in a short list, without pictures. Departs from: D279 (pick a count, show every copy). Owner grant: yes.
- The card goes into its envelope, and no banknotes fly. Departs from: `app/src/CardLocations.tsx` `SaleBills`. Owner grant: yes.

A sale goes to the buyer as today: the fewest still owed first, then the oldest order (`app/src/OrdersWalkPane.tsx` `pickOrderFor`). No copy is given to a buyer before the sale.

## Limits

At 820 the card and its neighbors shrink, the card's facts move above them and the walk scrolls. Only light and dark are drawn. Today's Not Found flow was not compared with Not Here. Some sample photos are cropped and the data does not mark them, so they carry no tag.
