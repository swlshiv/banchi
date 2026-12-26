# Real cards for the new drawings

Three data files for mockups in this folder: real cards, places, photos and prices of the public demo, at the size of a normal day. The buyers are invented. The files are drawing material: no code of the app reads them.

Use: `<script src="real-cards/pull.js"></script>` from a page in `docs/design/`. A photo is `real-cards/photos/<photo>.jpg`, where `photo` is a value such as `1/669`. Each photo is 330 by 461: one upright card, straightened and cut to its edges, so the card fills the picture.

Git ignores that folder. Fill it once in a new checkout, from the root of the repo:

```
cp -R /Users/shivinate/Developer/banchi-design-review/review/direction/kit/out/square docs/design/real-cards/photos
```

The same values under `../../demo-assets/mirror/photos/` lead to the photos as they were taken, 360 by 540, with the tray around the card.

## `pull.js`: `window.PULL`

- `counts`: 105 cards to take (`toPick`) of 65 printings, for 28 buyers, in 27 sections; 138 owed cards are not in the boxes (`notInBoxes`); 243 owed in all.
- `boxes[]`: `name`, `cards`, `sections[]` with `n` and `cards` (cards on hand in it). Card 1 is at the far back. The back is drawn at the left.
- `buyers[]`: `name`, `inBoxes`, `notInBoxes`, `worth` (dollars of the cards in the boxes), `ship` (Envelope or Parcel), `ordered`.
- `cards[]`: one per printing: `id`, `name`, `number`, `set`, `rarity`, `foil`, `condition`, `game`, `photo`, `market`, `take` (cards to take in all), `for[]` (`buyer`, `qty`), `places[]`: every copy on hand, with `box`, `section`, `card` of `of`, its own `photo`, its neighbors `back` and `front` (`name`, `photo`), and `cut` when the camera lost an edge of this copy: draw the photo of the print for it, and say so.
- `route[]`: the sections to open, the one that gives the most first: `box`, `section`, `take[]` (`card` id, `n`). 27 stops: 18 cards in the first, one in each of the last seven.
- `missing[]`: owed and not in the boxes: `name`, `qty`, `for[]`, `sealed` (a pack or a box of cards), else the card with the section where its last copy stood (`last`).

## `pricing.js`: `window.PRICES`

- `counts`: 1,071 rows; 95 need a word; 1,355 copies ready to list, 852 of them on cards that are not listed; the rises and falls of live prices; the prices typed by hand; the copies kept off.
- `rule`: 15% over market, never under $0.15. `age`: how old the market prices are.
- `why`: the six reasons a row needs a word, each with its words and its count: `up`, `down`, `slow`, `thin`, `none`, `far`.
- `rows[]`, dearest first: `id`, `name`, `number`, `set`, `rarity`, `foil`, `game`, `photo`, `market`, `low` (lowest price others ask), `live` (copies listed), `price` (its price on TCGplayer now, or null), `next` (the price that the next send gives it), `how` (`rule` or `typed`), `onHand` (never less than `live`, `add` and `keptOff` together), `add` (copies the next send adds), `keptOff`, `sold30` (sales on TCGplayer in 30 days), `trend` (market of each day, up to 60 days), `why` (only when it needs a word), `days` (days unsold, only with `slow`).

## `inventory.js`: `window.STOCK`

One open card with seven copies, and the list beside it: `card`, `copies[]` (as `places[]` above), `history[]` (`at`, `market`, `low`, `high`, `sold` for each of 85 days), `mySales[]` (`at`, `price`), `list[]` (61 cards: the open one first), `boxes[]`.

`many`: a second card for the state with many copies: `card`, and `copies[]`, sixteen of them. `prints[]`: twelve names that stand in the boxes in more than one print: `name`, `prints[]` (each a card with its own set, number, photo, `market`, `onHand` and `copies[]`), for a search that must tell two prints apart.
