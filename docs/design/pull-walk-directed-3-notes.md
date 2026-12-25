# Pull walk, directed 3: envelopes fill along the top

Each buyer is a small envelope, or a carton for a parcel, on a shelf along the top. Cards look out of it
as they are pulled. One card stands large below, between its two neighbors. Mark Sold sends it to an
envelope. A full one closes under a stamp. The end screen is the envelopes themselves.

It gives up: the buyer list with a row of facts per buyer, about 200px of height to the shelf, and a first
screen that shows more than the first three rows of the walk.

Kept from the app: digits sell that copy and the arrows step (`app/src/OrdersWalkPane.tsx` `useWalkKeys`),
J and K step too (`app/src/Orders.tsx`), bills fly on a sale (`app/src/CardLocations.tsx` `SaleBills`), the
card mark stands between neighbor names (`app/src/PlaceNeighbors.tsx`), and numbers close up after a sale
(D58, a card's number counts cards).

## Choices

1. **The shelf replaces the buyer list.** Gain: who is filling and who is full shows without reading.
   Loss: names are small and order age sits one press down. Pick: keep. Departs from the Orders layout of
   list at left, card at right, in Inventory's shape. The navigation is folded. `Owner grant: yes`
2. **The app names the next envelope,** the buyer closest to full. A press on another name changes it. No
   copy is claimed. The first copy in the section stands on the stage and Return sells it. Gain: one key per
   card. Loss: the app chooses who fills first. Pick: keep. `Owner grant: yes`
3. **A press on an envelope opens it; the circle in its flap ticks it.** Gain: any envelope opens at any
   time. Loss: starting one buyer takes a second press. Pick: keep. Departs from: press one to start.
   `Owner grant: yes`
4. **Paper, kraft, tape, a seal color and a finished stamp** (the Japanese character). Gain: a closed
   envelope is seen from across the room. Loss: colors that `app/src/tokens.css` does not hold.
   Pick: keep. `Owner grant: yes`
5. **The large card is the printing's picture;** each copy row and neighbor shows that copy's own photo.
   Gain: a sharp card that fills the stage. Loss: wear on this copy shows only small. Pick: keep.
6. **Not Here greys the stage and lists the other places.** Naming one short is a second, separate key and
   falls on the last buyer in line. Gain: the walk goes on. Loss: two acts where the card is truly gone.
7. **Every copy is one row of one size, with the same Mark Sold.** Gain: no row outranks another. Loss: a
   card with more than eight copies scrolls the page.
8. **The end screen puts what is missing under each open envelope.** Gain: all 28 on one screen. Loss: the
   pictures are small until the envelope is pressed.

## Least sure

- Choice 2: whether the closest to full is the right envelope to fill first.
- Choice 5: whether the large card should be this copy's photo, poor crop and all.
- Choice 1: whether 28 envelopes read well from the desk chair.

## At 820

The shelf wraps to four rows, the card stands above the copy list, and the page scrolls.
