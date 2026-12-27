# Pull walk, directed designer 5: the shelf, lit

## The idea

The shelf is the start and the map. The walk is one card. The envelopes that the card feeds wait at the foot, and the sold card goes into one. The one for the card in hand is a red plate with the buyer's name.

States: `#s=first`, `mid`, `places`, `other`, `sold`, `undo`, `missing`, `box`, `buyer`, `done`, `deep`, each with `&t=light` or `&t=dark`. `&n=N` walks N more cards on. `#s=mid&n=25` opens the box with the longest name.

Keys: Space takes and goes on. U undoes. N is Not Here. B shows what the buyer of the card in hand lacks. 1 to 3 pick another place of the card, and M shows more places. At a gap or on the end page, 1 to 4 pick who goes without. / finds a buyer and Enter ticks. Esc goes to the shelf.

## What it gives up

- One card leads, so the rest of the section is small pictures and lit edges.
- The walk has no list of orders. Each buyer is one key away.
- Envelopes take the bottom sixth of the walk.
- The end page scrolls. The finished envelopes stand shut in one row at the top, and the open ones lie under it with large cards.
- The big card is a 330 px photo at about 1.17 times its size, so it is soft.

## The three choices I am least sure of

- The red plate for the card in hand is loud, and it can pull the eye from the card.
- The open envelopes on the end page have a thin front, and they can read as trays.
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

- No envelopes, or flat trays: the brief asks for envelopes and parcels with a stamp.
- Flying cash: the brief puts the card into the envelope.
- "Take 1" with a total beside it: the brief's count falls 4, 3, 2, 1.
- A box screen without the shelf: the brief asks to see the shelf again.
- A red state that Space cannot pass: the brief says the next press goes on. Space waits 0.9 s only.
- Renumbering after each take: held numbers keep "Card 22" true at the box.
- A text list in the buyer sheet: card pictures stayed.

## Limits

Drawn for 1440 by 900 in light and dark, not the two other dark themes. At 820 only some states were looked at. Today's Not Found flow was not compared with Not Here.

Some sample photos are cropped. The page shows another copy of the same print by a hand list, so a real app needs that mark. Three of these copies have a black foot. Renekton, Brute and Thousand-Tailed Watcher have no whole photo.

Left alone, because each needs a new idea or a better photo: the soft big card, "3 on", the small fanned cards on the first page, and the many colours of the dark look.
