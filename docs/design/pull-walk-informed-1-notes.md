# Pull walk, informed designer 1

Page: `pull-walk-informed-1.html`. States: `#s=first|mid|sold|missing|short|done|buyer` with `&t=light|dark`. `#s=short` is the only copy gone; `#s=buyer` is the end with one buyer open. Data: `real-cards/pull.js`.

## The idea

The open section is the row of cards in front of the hand, Back to Front, and every card still to take stands up as its own picture. The card in hand is large, "Take N" sits over it, and each copy's number stands between the mark's two brackets, its neighbors on both sides.

## Choices

1. **Section row** under the card. Gain: it shows where every wanted card sits. Loss: its pictures are small (hover enlarges). A press never sells. Pick: keep.
2. **Rows sized by copy count.** Gain: two copies get large neighbor pictures, eleven still fit one screen. Loss: rows change height between cards. Pick: keep.
3. **One act per row.** Mark Sold is one width on every row, Not Here beside or under it. A missed row holds Name It Short and Undo where the act was. Keys 1 to 9, 0, −, with Shift for Not Here; N, U, Enter.
4. **Undo names its act.** A row's Undo takes back that row's act. The row under the card and U take back the last one.
5. **Short is never assigned.** When several buyers share a card that is short, each shows a range ("3–4") and the card shows "?".
6. **The end** is a line of cards per buyer. A press opens that buyer's cards, large and named, under the line.
7. **Left list.** Earlier sections fold into one line, so the open one stays in view. A tick shows only when a card's take is in.
8. **Kept:** most-wanted section first and nothing ticked (`docs/specs/order-walk-plan.md`), Mark Sold on every row and the cash on a sale (`app/src/CardLocations.tsx` `MarkSoldButton`), the two neighbors (`app/src/PlaceNeighbors.tsx`).

At 820 the buyers go to one column, the photo sits above the places, and the page scrolls.

## Gives up

The per-copy section strip and ruler, market figures beyond one, and any stock or listing count in the walk.

## Three I am least sure of

1. A shared shortage has no press that records who goes without.
2. From nine copies the rows are thin: neighbor pictures are small and "Not Here" is carried by color and the struck number.
3. The big photo is the best whole photo of the printing, not the copy in hand, picked from a hand list of cut photos.

## Departures

1. Departs from: the card view's strip and ruler on each copy. One section row replaces them, and Back and Front are said there only. `Owner grant: yes`
2. Departs from: a card open at the right at all times. None is open before a tick or at the end. `Owner grant: yes`
3. Departs from: today's acts. Not Here and Name It Short are new, and the app must say what each records. `Owner grant: yes`
