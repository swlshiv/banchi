# Pull walk: blind designer 2, finished

Mockup: `pull-walk-blind-2.html`. Designer kind: directed (finish the page that stands, keep its idea).
The first drawing was blind, and this pass read no more of the app than it did. Drawn at 1440 by 900,
light and dark. The phone width is not drawn. Every figure, name and card on it is sample data. All of
it is new.

Addresses: `#s=first|mid|sold|missing|done`, `&t=light|dark`, and `&c=keys` for the second concept
(without it the page shows Open box). Three more states: `#s=back` (first screen mid-walk),
`#s=short` (the slips mid-walk) and `#s=slip` (one slip open at the end). The element that carries the
choice is `#stage-box` or `#board-keys`.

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

4. **Walk ribbon (Open box).** All sections in walk order. Each stop takes its width at Start, from the
   cards it gives, and never changes it. The current one is filled. One line under the ribbon names the
   next three boxes and sections.
   Gain: nothing moves under a press, and the next box to reach for is still named.
   Loss: a stop shows a count only; its box is told by colour, or by the line when it is next.
   Pick: keep.

5. **One colour for each box.** The header, ribbon and first screen take the colour of the box. A lit
   section has a neon edge and number in the dark look.
   Gain: the right box by eye. Loss: the real boxes have no such colour unless stickers go on them.
   Pick: keep.

6. **Take names the pile.** The button reads the buyer who gets this card: the oldest order still
   short of it. So the cards are sorted as they leave the box, and a short card falls on the newest order.
   Gain: no second sorting pass. Loss: 26 piles need desk room. Pick: keep.
   Owner grant: yes. Nothing said who gets a card that several buyers want.

7. **Walk order is held from Start.** The order is most cards first, over sample places. A missing card or
   a take from another place changes counts; no section moves. A section added later goes to the end.
   Gain: nothing jumps under the hand. Loss: after a miss the order can stop being the shortest.
   Pick: hold it.
   Owner grant: yes.

8. **The wanted count follows the place.** Choosing another place (a click, or keys 1 to 4) moves the
   count there. A card taken where none was planned reads **Take it here**, in a plain button, and names
   the section it was planned from. The press moves one count and takes the card.
   Gain: any copy will do, and no section asks for a card already in hand. Loss: a stray press moves the
   plan; Put back returns the card, and the count stays at the new place. Pick: keep.

9. **How many, in words and figures.** Three tiles: to take here, in all (with how many are in hand),
   and the place counted from the back.
   Gain: no outline to count. Loss: three figures side by side. Pick: keep.

10. **The acts sit around Take.** Put back is left of it, Not there is right of it, and both are level with
    it. In the Not there state the same three places hold Undo, Found it and Carry on. The receipt, with
    the two cards it goes back between, stays in the right column.
    Gain: an undo is one card's width away. Loss: Not there is near Take; Z takes it back. Pick: keep.

11. **Not there.** The gap shows two neighbors each side, in case the card slipped. Every other place is
    listed with its neighbors, on keys 1 to 4. Space carries on. With no other copy the card is listed
    short.
    Gain: the walk never stops. Loss: the neighbors of other places are 44 px wide. Pick: keep.

12. **Rest are in hand (key A, Open box).** The button says how many cards it will record. It takes each
    card left in the section that has only one place it could have come from. One press takes them all
    back, and the screen returns to the card that was in view.
    Gain: for cards already out of the box. Loss: a wrong press records many. Pick: keep.

13. **A walk in hand is kept, and shows what is left.** Esc goes to the boxes. The total, each section,
    each box and each buyer show what is left. A section all in hand shows a tick. The buyers cannot
    change until the walk ends. Loss: no adding a late buyer mid-walk. Pick: keep.
    Keeping it across a reload is for the build; the mockup does not save.

14. **Short means short.** Mid-walk, the short link opens the slips with three figures: in hand, still to
    pull, and short. Short counts only sealed, sold out and not found. A card still to pull is drawn faint
    on its slip. Esc goes back to the walk. Pick: keep.

15. **End screen: slips that open in place.** Each slip has its own packed box. The rest of the slip opens
    it over its own place, with every card, its name and count, and each short line with its reason.
    Arrows pick a slip, Enter opens it, Space marks it packed and goes to the next, so the envelopes come
    one after another with no search. Esc closes the slip, then leaves for the boxes. A press on a short
    line lights the buyers it falls on. Keys draws the same slips as envelope tiles.
    Gain: what each buyer got is readable without leaving the screen.
    Loss: an open slip covers its neighbors. Pick: the Open box layout, for its short list.

16. **One order at a time.** Keep one buyer (a double click, or Oldest one only). The end screen then
    offers the next buyer. Pick: keep.

17. **First screen.** Open box: the six boxes, each section lit with its count, and buyers as chips with
    their age and short count. Keys: the envelopes as tiles. Pick: the boxes, with the envelope tiles if
    the buyer is how he starts most days.

## Critique

DEGRADED: single context (no sub-agent tool in this session). Design review ran first, then the
detector. The browser overlay was not run, and renders came from `shoot`. No snapshot was stored.

| Finding | Result |
|---|---|
| The packed button read as a state, not an act | Fixed: Mark packed |
| Mock bar with no inset (detector) | Fixed |
| Coloured glow (detector) | Kept: the brief asks for neon in the dark look |
| Striped fills (detector, advisory) | Kept: they are card edges in a box and an empty slot |
| A ribbon stop tells its box by colour, and by name only when it is one of the next three | Open: item 4 |
| Buyers on the first screen are picked by mouse, not by key | Open |
| Card pictures are empty fills, so no size was judged with a real photo | Open until drawn with photos |
| Juno Park's closed slip holds 13 pictures at 16 px wide | Open: the open slip shows them large |
| Sealed packs are drawn in the 2 by 3 card shape | Open: their real shape is not known |
