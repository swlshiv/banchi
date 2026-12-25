# Open card, informed drawing 1

States: `open-card-informed-1.html#s=first|sold|price|search&t=light|dark` (also `t=abyssal`, `t=carnival`).

**The idea.** Each copy is its card standing in its box: the card behind, yours between the logo's two brackets, the card in front, and its number riding a ruler where your hand goes. Sell it and the brackets light green, empty.

**What it gives up.** Size for your own photo (112 wide), so each neighbor reads by its art (64 wide). The strip of sections. An eighth copy starts a third row.

**At 820** the list stays at the left, narrows to 192px and drops Market, the copies run two across, and the header takes two lines.

## Choices

1. **Neighbors grow, your photo shrinks.** Gain: neighbors differ, your seven photos are one card. Loss: condition needs a click. Pick: keep.
2. **Big brackets at the logo's proportion, the only photo frame and selection mark.** Gain: one memorable thing. Loss: heavy in light. Pick: keep.
3. **The card number is the largest figure on a copy and moves along the ruler.** Gain: where to reach is read before the words. Loss: numbers do not line up in a column. Pick: keep.
4. **Price history draws the copies smaller.** Gain: a number key never sells a copy that is off the screen. Loss: photos change size on a press. Pick: keep.
5. **Mark Sold is an outline and fills under the pointer; Undo is the only solid button.** Gain: pictures lead, and what was just done is loudest. Loss: the main act is quieter. Pick: keep.
6. **A sold place holds until the card is left.** Gain: Undo is where the press was. Loss: an empty slot shows for a while. Pick: keep.

**Least sure of:** choice 1, choice 4, choice 5.

## Departs from his rulings

- `Owner grant: yes` Departs from: the one-line Name, card mark, Name (`app/src/PlaceNeighbors.tsx` `PlaceNeighbors`). Two photos with names replace it.
- `Owner grant: yes` Departs from: D288 (repeated actions are labeled icons). Mark Sold, Move and Retire show words; Mark Sold is 130px, not 128 (`app/src/CardLocations.tsx` `MarkSoldButton`).
- `Owner grant: yes` Departs from: D155 (the section ruler leads the box). The ruler holds this section only, marked in tens.
- `Owner grant: yes` Departs from: D313 (a press to see more opens under what was pressed). Price history also draws the copies smaller.
- `Owner grant: yes` Departs from: D272 (one page width, one scaffold). The card name is the h1, and there is no Inventory title.
- `Owner grant: yes` Departs from: the box, section, card list (`app/src/BoxBrowse.tsx` `BoxBrowse`). The list shows cards with picture, Qty and Market; boxes sit behind All Boxes.
- `Owner grant: yes` Departs from: the header figures (`app/src/CardHero.tsx` `CardHeroHead`). Market and the live price lead, Lowest Listed is added, the rest sit under Details.
- `Owner grant: yes` Departs from: the key set (`app/src/App.tsx` `INVENTORY_KEYS`). New: 1 to 7 Mark Sold, T price, D details, M move, R retire, and left and right read days while price history is open.

Not wired: Map, Sets, All Boxes, Filter, Wrong Card, Show Sold Copies, another card. The list picture of Moonfall is a whole copy photo.

## The language, in ten lines

1. Type: Manrope for names and counts, Inter for words, JetBrains Mono for money.
2. Sizes: 40 name and card number, 32 leading money, 22 state word, 16 heading, 13 body, 12 second, 11 floor.
3. Spaces: 4, 8, 12 inside a thing, 30 or more between things. Space groups, not boxes or lines.
4. Buttons: accent outline that fills (the main act), bare word (the rest), solid ink (Undo). Each shows its key.
5. Figure: the number, then its word, on one line. The one or two that matter lead; the rest sit small.
6. Chart: one ink line, a tint band, gray volume, a dashed live price, his sales as green bracketed dots.
7. Selected: the two brackets and a tint. A ring is keyboard focus only.
8. Photo frame: a soft shadow. The brackets mark the one that is yours. The end of a box is a solid wall.
9. A panel that opens sits under what was pressed; a menu pushes down, never floats over a press.
10. Dark is near black, and neon marks only position and action. More listed than on hand is red, never blocked.
