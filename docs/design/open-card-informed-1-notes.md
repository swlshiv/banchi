# Open card, informed drawing 1

States: `open-card-informed-1.html#s=first|sold|price|search&t=light|dark` (also `t=abyssal`, `t=carnival`).

**The idea.** Each copy stands in the logo's two brackets, between the two cards it sits between in its box. Sell it and the brackets stay, empty. The find is the picture, and no tile or line is needed round it.

**What it gives up.** The labelled box and section numbers on the ruler. The box accordion at the left. Room past seven copies: the eighth place is price, so copy 8 starts a third row. Calm: seven solid Mark Sold buttons carry a lot of accent.

**At 820** the list stays at the left, narrows to 192px and drops Market, and the copies run two across.

## Choices

1. **Neighbor photos, back at the left and front at the right.** Gain: a hand can match the art in the box. Loss: at 46px they read by color and shape only (hover enlarges). Pick: keep.
2. **Brackets as the only photo frame and the only selection mark.** Gain: one memorable thing, and no lines elsewhere. Loss: the sold place depends on knowing the mark. Pick: keep.
3. **A figure is the number then its word, on one line.** Gain: no gray label over a number. Loss: figures do not stack into columns. Pick: keep.
4. **One tick per card under a strip of sections.** Gain: the position is countable. Loss: no 10, 20, 30 marks. Pick: keep, and number the strip if it reads blank.
5. **The eighth place is his sales over price, opening under the header.** Gain: no side sheet, and price is on the first view. Loss: the open chart pushes the copies down. Pick: keep.
6. **A sold place holds until the card is left.** Gain: Undo is where the press was, and nothing moves. Loss: one empty slot shows for a while. Sold copies are gone on return. Pick: keep.

**Least sure of:** the size of the neighbor photos (1), words on Mark Sold at seven copies, and the unnumbered section strip (4).

## Departs from his rulings

- `Owner grant: yes` Departs from: the one-line Name, card mark, Name (`app/src/PlaceNeighbors.tsx` `PlaceNeighbors`). Two photos with names replace it.
- `Owner grant: yes` Departs from: D288 (repeated actions are labeled icons). Mark Sold, Move and Retire show words. Mark Sold is 136px, not 128 (`app/src/CardLocations.tsx` `MarkSoldButton`).
- `Owner grant: yes` Departs from: D155 (the section ruler leads the box). No section bounds inside the ruler ends, and no number on the pin.
- `Owner grant: yes` Departs from: D272 (one page width, one scaffold). The card name is the h1, and there is no Inventory title.
- `Owner grant: yes` Departs from: the box, section, card list (`app/src/BoxBrowse.tsx` `BoxBrowse`). The list shows cards with picture, Qty and Market, and boxes sit behind All Boxes.
- `Owner grant: yes` Departs from: the header figures (`app/src/CardHero.tsx` `CardHeroHead`). Lowest Listed is added, the rest sit under Details.
- `Owner grant: yes` Departs from: the key set (`app/src/App.tsx` `INVENTORY_KEYS`). New: 1 to 7 Mark Sold, T price, D details, M move, R retire.

Drawn but not wired: Map, Sets, All Boxes, Filter, Wrong Card, Show Sold Copies, and opening another card.

## The language, in ten lines

1. Type: Manrope for names and counts, Inter for words, JetBrains Mono for money and keys.
2. Sizes: 32 page name, 30 count, 27 money figure, 24 card number, 16 heading, 13 body, 12 second, 11 floor.
3. Spaces: 4, 8, 12, 16, and 22 between rows. Space groups things, not boxes or lines.
4. Primary button: solid accent, 34px, radius 8, mark and word and key. One per copy.
5. Other buttons: bare word (quiet), or a 1.5px outline (Undo, Open). Each act shows its key.
6. Figure: a large number then a small word, on one baseline. Money is mono, right-aligned in columns.
7. Chart: one ink line, a tint band, gray volume, a dashed live price, his sales as green bracketed dots.
8. Selected: the two brackets and an accent tint. Never a border round the whole thing.
9. Photo frame: two brackets, upper left and lower right, and a soft shadow. No box, no border.
10. Surfaces: flat by default. Only a panel that opened floats. Dark is near black, and neon marks only position and action.
