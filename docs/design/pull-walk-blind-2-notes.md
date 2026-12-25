# Pull walk: blind designer 2

Mockup: `pull-walk-blind-2.html`. Drawn at 1440 by 900, light and dark. The phone width is not drawn.
Every figure, name and card on it is sample data. All of it is new: it was drawn without the current screen.

Addresses: `#s=first|mid|sold|missing|done`, `&t=light|dark`, and `&c=keys` for the second concept
(without it the page shows Open box). The element that carries the choice is `#stage-box` or `#board-keys`.

The bar at the top hides a concept (the cross beside its name) and each optional part (the part buttons).

At 820 (not drawn): one column, the walk ribbon scrolls sideways, the card facts drop under the three
pictures, the side view scrolls, and Keys goes to three tiles a row.

## Choices

1. **Open box (concept, bold).** The screen is the open section: three large pictures (behind, wanted,
   in front) above the section cut open from the side, back to front, with each wanted card standing
   over its exact place.
   Gain: one key does the whole walk, the eyes stay in one spot, and the neighbors are large.
   Loss: one card at a time gets the full view.
   **Pick this one.**

2. **Keys (concept).** The whole section is dealt onto the keyboard, back to front, one letter for each
   copy. A press takes that card and stamps the buyer's name on it.
   Gain: every card of the section is in sight, and any one is a single press, with no stepping.
   Loss: small pictures, the eyes travel, and a section over 21 copies needs a second page (not drawn).

3. **Side view under the cards (Open box).** Every card of the section is one thin edge; a take closes
   the row from the front end.
   Gain: shows how deep to reach and what comes next. Loss: 230 px of height. Pick: keep.

4. **Walk ribbon (Open box).** All sections in walk order, as wide as the cards they give. The current
   and next ones carry their box and section.
   Gain: how much is left, and which box to reach for next. Loss: the narrow ones show a count only.
   Pick: keep.

5. **One colour for each box.** The header, ribbon and first screen take the colour of the box.
   Gain: the right box by eye. Loss: the real boxes have no such colour unless stickers go on them.
   Pick: keep.

6. **Take names the pile.** The button reads the buyer who gets this card: the oldest order still
   short of it. So the cards are sorted as they leave the box, and a short card falls on the newest order.
   Gain: no second sorting pass. Loss: 28 piles need desk room. Pick: keep.
   Owner grant: yes. Nothing said who gets a card that several buyers want.

7. **Walk order is held from Start.** The order is most cards first, over sample places. A missing card or
   a take from another place changes counts; no section moves. A section added later goes to the end.
   Gain: nothing jumps under the hand. Loss: after a miss the order can stop being the shortest.
   Pick: hold it.
   Owner grant: yes.

8. **Not there.** The gap shows two neighbors each side, in case the card slipped. Every other place is
   listed with its neighbors, on keys 1 to 4. Space carries on. With no other copy the card is listed short.
   Gain: the walk never stops. Loss: the other-place pictures are small. Pick: keep.

9. **Way back.** Z (Backspace in Keys) returns the last take and says between which two cards it goes.
   A click on any card in hand returns that one. Both end when that buyer's envelope is marked packed.
   Pick: keep.

10. **Rest are in hand (key A, Open box).** Records, in one press, each card left in the section that has
    only one place it could have come from. One press takes them all back.
    Gain: for cards already out of the box. Loss: a wrong press records many. Pick: keep.

11. **A walk in hand is kept.** Leaving for the buyer list and coming back says Carry on, and the buyers
    cannot change until the walk ends. Loss: no adding a late buyer mid-walk. Pick: keep.
    Keeping it across a reload is for the build; the mockup does not save.

12. **One order at a time.** Keep one buyer (a double click, or Oldest one only). The end screen then
    offers the next buyer. Pick: keep.

13. **End screen.** Open box: a slip for each buyer, with a short list at the side grouped as not found,
    sealed and sold out. Keys: the envelope tiles filled, with the short cards as a strip of pictures.
    A click marks an envelope packed. Pick: the Open box one, because the short list names every card
    and buyer at once.

14. **First screen.** Open box: the six boxes, each section lit with its count, and buyers as chips.
    Keys: the 28 envelopes as tiles. Pick: the boxes, with the envelope tiles if the buyer is how he
    starts most days.

## Critique

DEGRADED: single context (no sub-agent tool in this session). Detector and design review ran one after
the other; the browser overlay was not run, and renders came from `shoot`.

| Finding | Result |
|---|---|
| The pile was not named at the press | Fixed: item 6 |
| Neighbor names too small in Keys | Fixed: 12 px under the three pictures |
| A bulk take needed one undo for each card | Fixed: item 10 |
| The next box was unnamed in the ribbon | Fixed |
| The three process steps looked like buttons | Fixed |
| Mock bar with no inset (detector) | Fixed |
| Coloured glow (detector) | Kept: the brief asks for neon in the dark look |
| Striped fills (detector, advisory) | Kept: they are card edges in a box and an empty slot |
| Sealed packs are drawn in the 2 by 3 card shape | Open: their real shape is not known |
