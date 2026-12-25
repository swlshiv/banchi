# Open card in Inventory: Card art leads (directed)

## The idea
The card lights the room. The large photo is the only source of color: its hues wash the page (dark) or cast a colored shadow on paper (light), mark the picked copy and tint the price range. Arrow to another card and the room changes. The figures sit under the art as film credits. Every copy is a tile with its own photo, its place, and both neighbors as photos. The folded navigation buys the width.

## Choices (gain / loss; my pick is what is drawn)
1. No copy is marked at rest. Point, press or ←→ rings one and names it under the art. Gain: all copies equal. Loss: the large photo at rest does not say which copy it is.
2. 1 to 7 sell at once, but never a copy out of view: the first press brings it in, the second sells. Gain: one press, no unseen sale. Loss: a stray digit is a real sale until you see it (U).
3. P opens the price history under the card, which steps back. Gain: no copy moves; all keys keep their copy; ←→ read a day, Shift for a week. Loss: the history is 356 wide.
4. More unrolls Move and Retire under the copy and pushes the rows below. Gain: covers nothing. Loss: the page scrolls while it is open.
5. Undo stands on the sold tile, and at the foot of the list when that tile is out of view. Gain: always in reach. Loss: two homes.
6. A red card selects in ember orange, so selection never reads as an error.

## What it gives up
- Action blue: buttons and selection are ink or the card's own color.
- The box panel and section tree: the list is cards.
- Not drawn: Map, Sets, Details, Hide Sold, the Wanted mark, price history of other cards (the data has one).
- 8 or more copies scroll; the art stays pinned.

## Least sure
1. Choice 2: the second press is a new rule to learn.
2. The large photo is one copy's photo. The app would have to pick one that holds the whole card.
3. The camera cut some cards, and white trays make a wide pale frame. Nothing is cropped.

## Kept from today
Copy order, fullest section first, and a sold copy keeps its slot (`app/src/CardLocations.tsx` `OwnerRows`). Cash flies (`SaleBills`). Neighbors and the card mark (`app/src/PlaceNeighbors.tsx`). Retire reasons (`app/src/cardState.ts` `RETIRE_REASONS`). Move asks box, then section (`app/src/Inventory.tsx` `MovePanel`).

## Departures
- Move and Retire are words behind More, not two icons on each copy. Departs from: `app/src/Inventory.tsx` `IconButton`. Owner grant: yes
- One ruler per copy, without the strip of the box's sections or numbered ticks. Departs from: `app/src/PositionBar.tsx` `PositionBar`. Owner grant: yes
- Color comes only from cards. Departs from: the light theme's blue for action and selection. Owner grant: yes
- Price history opens in the left column, not as a floating card at the price box, and not under what was pressed. Departs from: D313. Owner grant: yes
- The list shows cards, not boxes and sections. Departs from: `app/src/Inventory.tsx`. Owner grant: yes

## Data
- The list is the 65 sample cards whose copies have places (`real-cards/pull.js`, plus the open card). Cards of `inventory.js` with no places are left out.
- A section's count is never below its furthest card: `pull.js` holds card 43 in a section of 42, so all of that section reads "of 43". Another section holds cards 32 and 33 of 29.

At 820: the list folds to thumbnails, the art and credits sit side by side on top, and the copies run three across below.

## The language, for every screen
1. Type: Manrope 44 name, 15 box. Inter 13 text, 11 label. Mono 31 figure, 19 card number.
2. Space: 4, 8, 12, 24. Work starts 10 from the top.
3. Ground and ink are gray. Color comes from a card's photo. Green is only cash.
4. Light: the card glows (dark) or casts a colored shadow on paper (light).
5. Buttons: outlined with word and key (an act), filled ink (Undo), plain word (More, Close).
6. Figure: large mono value beside a small gray name on one spine. Rows: mono, right-aligned.
7. Chart: ink line, the card's color for range and your sales, gray volume on its own strip, labels on the marks.
8. Selected: a ring in the card's color (ember for red), with a faint tint on a row.
9. Photo: whole, 2:3, 8 corner (12 large), hairline edge, no mat, no crop. Foil glints under the pointer.
10. A key is printed on the control it presses.
