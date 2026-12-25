# Open card in Inventory: Card art leads (directed)

## The idea
The card lights the room. The large photo is the only source of color: its hues wash the page (dark) or cast a colored shadow on paper (light), mark the chosen copy, and tint the price range. Arrow to another card and the whole room changes. The figures sit under the art as film credits: names right, values left, one spine. Every copy is a photo tile with its neighbors' photos, so the eye can match the card in the box. Keys 1 to 7 mark that copy sold. The folded navigation buys the width.

## What it gives up
- Action blue: buttons and selection are ink or the card's own color.
- The box panel and section tree at the left (`app/src/Inventory.tsx`): the list is cards.
- Not drawn: the card's menu, the Details section, the Hide Sold switch, the Wanted mark.
- Room: 8 or more copies scroll (the art stays pinned). Four or fewer get larger tiles and leave space below.
- "Back", "Front", "Section" and "Card" repeat on every tile.

## Least sure
1. A number key sells at once. U takes it back. A stray digit is a real sale until you see it.
2. The large photo is one copy's photo (the pointed one, at rest the first that holds the whole card). The app would have to judge that. A stock photo would avoid it.
3. The camera cut some cards, and white trays make a wide pale frame. Nothing is cropped here.

## Kept from today
Copy order, fullest section first, and a sold copy keeps its slot until you leave (`app/src/CardLocations.tsx` `OwnerRows`). Cash flies (`SaleBills`). Neighbors and the card mark (`app/src/PlaceNeighbors.tsx`). Retire reasons (`app/src/cardState.ts` `RETIRE_REASONS`). Move asks box, then section, with no default (`app/src/Inventory.tsx` `MovePanel`).

## Departures
- Move and Retire are words behind More, not two icons on each copy. Departs from: `app/src/Inventory.tsx` `IconButton`. Owner grant: yes
- Color comes only from cards. Departs from: the light theme's blue for action and selection. Owner grant: yes
- Price history unfolds above the copies and pushes them down. Departs from: the floating price card. Owner grant: yes
- The list shows cards, not boxes and sections. Departs from: `app/src/Inventory.tsx`. Owner grant: yes
- New: number keys sell, neighbor photos, the price tile.

At 820: the list folds to thumbnails, the art and credits sit side by side on top, and the copies run three across below.

Data: `real-cards/pull.js` has one copy at card 43 of 42 (Thrill of the Hunt). It is drawn as 43 of 43.

## The language, for every screen
1. Type: Manrope 44 name, 18 panel title, 15 box. Inter 13 text, 11 label. Mono 31 figure, 19 card number.
2. Space: 4, 8, 12, 24. Work starts 14 from the top.
3. Ground and ink are gray. Color comes from a card's photo. Green is only cash.
4. Light: the card glows (dark) or casts a colored shadow on paper (light).
5. Buttons: outlined with word and key (an act), filled ink (Undo), plain word (More, Close).
6. Figure: large mono value beside a small gray name on one spine. Rows: mono, right-aligned.
7. Chart: ink line, the card's color for range and your sales, gray volume on its own axis, labels on the marks.
8. Selected: a ring and faint tint in the card's color. No side stripe.
9. Photo: whole, 2:3, 8 corner (12 large), hairline edge, no mat, no crop. Foil shines under the pointer.
10. A key is printed on the control it presses.
