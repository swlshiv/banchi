# Pricing mockup notes: blind designer pricing-blind-1

Designer kind: blind. No current screen, code, spec or token file of this repo was read, so the page has no
"Today:" or "New:" labels. All figures, cards and buyers are invented.

Page: `pricing-blind-1.html`. Desktop 1440 by 900, light and dark. An address is
`#s=<state>&t=<light|dark>&c=<tideline|hands>`, with states `first`, `one`, `many`, `ready`, `sent` and `all`.
With no `c`, the page opens Tideline. The strip at the top is mockup chrome. Its × hides one option.

At 820 wide (not drawn): the top row takes two rows and drops the find box, the card column moves above the
field, and Six hands goes to two columns.

## Choices

1. **Tideline (the bold option).** One field. Across is the market price. Up and down is his price against the
   market. His rule is a glowing line, and the 15 cent floor bends it up at the cheap end. A card under the line
   has room to rise, and a card over it asks too much. The 95 waiting cards stand where they belong.
   Gain: the question of what rose far enough to reprice is answered by where a card sits, with no list to read.
   Loss: a field card is only 42 by 63. Pointing at one shows it large, but the eye cannot compare 95 pictures
   at full size. The axes need one day to learn.
   Pick: yes.

2. **Six hands.** The first screen is the six reasons, each a fan of pictures with one press. Open a group to go
   through it card by card with a large picture, or see all its cards side by side.
   Gain: nothing to learn, large pictures, and a day can end in six presses.
   Loss: a fan shows only 7 cards of a group, and no screen shows how far the whole stock has moved.
   Pick: second. Its side-by-side sheet could move into Tideline as the view of one group.

3. **One top row tells the order of work.** Market age, rule, cards waiting, send. Each has a fixed place, and
   the send control shows what it will send.
   Gain: it shows when to type prices and that send is the last act. Loss: 68 pixels of height.
   Pick: keep.

4. **The card column never moves or slides.** Picture, market and its age, lowest asked, his price, the change,
   30-day sales, 60-day line, next price, copies, the next six cards.
   Gain: the place in the field or the group is kept. Loss: 400 pixels of width.
   Pick: keep.

5. **Deep look (`z`).** The field gives way to a 60-day chart with his price, the lowest asked, the next price,
   a 7-day average, sales by day, 14, 30 and 60 day ranges, and a small map with his place.
   Gain: room for analysis without a new page. Loss: the field is out of sight while it is open.
   Pick: keep. The lowest asked price has no history in the data, so it is drawn only at today.

6. **One press settles a group, and the same place undoes it.** A press takes offered prices only. For "No
   market" it takes the 3 offers and leaves 2 cards to type.
   Gain: 95 decisions can be six presses, and no price is ever made up. Loss: a group can go through with no
   card looked at.
   Pick: keep.

7. **Nothing changes place after a press.** Field places are set once, on arrival. A new rule moves the line and
   the offers, not the cards. A settled card gets a tick and its new price where it stands.
   Gain: the eye keeps its map. Loss: after a rule change, a card's place no longer matches the line exactly.
   Pick: keep.

8. **Every card in reach (`a`).** Tideline draws all 1,071 kinds as one small tile each, stacked by market price.
   Point at one to see it, press it to price it. Six hands draws a picture grid with filters.
   Gain: cheap cards stay in reach without a list of hundreds of rows. Loss: a tile is too small to know a card
   by sight until pointed at.
   Pick: the tiles.

9. **Keys.** One hand does the card work: arrows move and set copies, digits type, Enter takes. Group keys are
   on the left hand. Sending from the summary takes Command and Enter, so a run of Enter presses cannot send.
   Gain: a card can stay in the other hand. Loss: send by keys is two keys.
   Pick: keep.

10. **Send works while cards still wait.** The summary says how many, and they keep their price.
    Gain: the cheap cards go up on a busy day. Loss: a waiting card can be forgotten for a day.
    Pick: allow it. Owner grant: yes.

11. **Typed prices.** With a point the figure is dollars (`1.25`). With no point it is cents (`58`).
    Gain: fewer keys for cheap cards. Loss: `3` means 3 cents, not 3 dollars.
    Pick: keep. The product needs a live preview of the read value, which the mockup does not draw.
    Owner grant: yes.

12. **The machine helps, and the hand works without it.** One line says why each price is offered. The find box
    also takes a change in words, marks the cards it means, and waits for a press.
    Gain: a whole kind of change in one sentence. Loss: the mockup only matches a few words, and a real reader of
    words can be wrong, so the preview must stay.
    Pick: keep the line. The words box is an extra.

13. **Last copy.** A short amber note, no block.
    Gain: no press is stopped. Loss: it is easy to miss. Pick: keep.

14. **Sent.** The cards that did not arrive come first, large, each with the reason and one act. What arrived is
    a count and a wall.
    Gain: failure is read in pictures. Loss: price changes that fail would need the same place; the sample has
    none.
    Pick: keep.

15. **Colour.** Each reason has one colour. Raising and lowering also carry ▲, ▼ and a sign, because green and
    pink look close to some colour-blind eyes. System font, 4 pixel steps, 8 pixel corners.
    Dark is neon on near black with a yellow line and send control. Light is cool paper with a blue one.
    Gain: two finished looks that read as one product. Loss: six colours is much colour for long hours.
    Pick: keep.

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). Both passes ran here, one after the other. No overlay was
injected; the pages were judged from `shoot` renders. Self score: 30 of 40, weakest in help (2 of 4).

Fixed: field cards could not be judged (now large on pointing); a group press set invented prices; Enter after
the last card could send; card ages disagreed with the market age; a new rule reshuffled the field; small
price text raised to 12 pixels.

Left: the detector flags the glow (asked for in the dark look), 11 pixel key caps and tags, and repeated 4 pixel
gaps. No help page. Keys show on controls, but not all of them.
