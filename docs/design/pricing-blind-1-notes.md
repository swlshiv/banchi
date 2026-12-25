# Pricing mockup notes: blind designer pricing-blind-1

Designer kind: blind. A directed pass then finished the page and kept its idea. Neither pass read a current screen,
code, spec or token file of this repo, so the page has no "Today:" or "New:" labels. All figures, card names and
buyers are invented.

Page: `pricing-blind-1.html`. Desktop 1440 by 900, light and dark. An address is
`#s=<state>&t=<light|dark>&c=<tideline|hands>`, with states `first`, `one`, `many`, `ready`, `sent` and `all`.
With no `c`, the page opens Tideline. The strip at the top is mockup chrome. Its × hides one option.
The field, the chart and the card column work at this size only. A field card shows its photo cropped to 118%, to
cut the tray it is shot on. Larger pictures show the whole photo, because some cards sit off centre.

At 820 wide (not drawn, not checked): the top row takes two rows and drops the find box, the card column moves
above the field, and Six hands goes to two columns.

## Choices

1. **Tideline (the bold option).** One field. Across is the market price. Up and down is his price against the
   market. His rule is a glowing line, and the floor bends it up at the cheap end. A card under the line has room
   to rise, and a card over it asks too much.
   A card stands where its two figures say. To show itself it may give way by at most 16% of market and 10% of
   the ratio. It never crosses the market line or, at the rule it opened with, the rule line. Cards overlap like a
   hand of cards, the lower one on top, and at least half of each card stays in sight.
   Gain: the question of what rose far enough to reprice is answered by where a card sits, with no list to read.
   Loss: a card is 54 by 81 and partly covered. Both axes are stretched where the cards crowd, so read them by
   their ticks. Pointing at a card shows it large and whole.
   Pick: yes.

2. **Six hands.** The first screen is the six reasons, each a fan of pictures with one press. Open a group to go
   through it card by card with a large picture, or see all its cards side by side.
   Gain: nothing to learn, large pictures, and a day can end in six presses.
   Loss: a fan shows only 7 cards of a group, and no screen shows how far the whole stock has moved.
   Pick: second. Its side-by-side sheet could move into Tideline as the view of one group.

3. **One top row tells the order of work.** Market age, rule, cards waiting, send. Each has a fixed place, and
   the send control shows what it will send. The count beside the waiting cards says 762 by rule and 214 typed.
   Gain: it shows when to type prices and that send is the last act. Loss: 68 pixels of height.
   Pick: keep.

4. **The card column never moves or slides.** Picture, market and its age, lowest asked, his price, the change,
   30-day sales, 60-day line, next price, copies, the next six cards. In the deep look the 60-day line gives its
   box to a small map of the field, because the large chart beside it shows the same line.
   Gain: the place in the field or the group is kept. Loss: 400 pixels of width.
   Pick: keep.

5. **The number on a card means one thing.** It is the change to his price (▲28¢, ▼11¢), "new $1.59" for a card
   not up yet, "type" where no price is offered, and "kept". An outlined tag is offered. A filled tag is taken.
   Gain: one reading in the field, the next cards, the strips and the fans. Loss: his price now is in the card
   column and the pointed card only.
   Pick: keep.

6. **Dearest first, then neighbour to neighbour.** The queue sweeps the field from the dear end to the cheap end,
   up one column and down the next. The cards with no market come last.
   Gain: the next card is close to the last one, and a short day still covers the money. Loss: the first card is
   at the far side of the field from the card column.
   Pick: keep.

7. **Deep look (`z`).** The field gives way to a 60-day chart with his price, the lowest asked, the next price,
   a 7-day average, sales by day, and 14, 30 and 60 day ranges.
   Gain: room for analysis without a new page. Loss: the field is out of sight while it is open.
   Pick: keep. The lowest asked price has no history in the data, so it is drawn only at today.

8. **One press settles a group, and the same place undoes it.** A press takes offered prices only. For "No
   market" it takes the 3 offers and leaves 2 cards to type. The card column then goes to a card of that group:
   one still to type, else the one with the biggest change. The chip shows the group's change on one line.
   Gain: 95 decisions can be six presses, and no price is ever made up. Loss: a group can go through with no
   card looked at.
   Pick: keep.

9. **A press moves no card.** A new rule moves the line, the offers and the counts. A card with no price of its
   own stands on its offer, so it follows the line.
   Gain: the eye keeps its map. Loss: a card within a few pixels of the new line can sit across it.
   Pick: keep.

10. **Every card in reach (`a`).** Tideline draws all 1,071 kinds as one small tile each, stacked by market price
    on its own axis. A waiting card has a border in its group colour, and a typed price a grey border. Six hands
    draws them as a picture grid with filters. Each filter's count is the number of cards it draws.
    Gain: cheap cards stay in reach without a list of hundreds of rows. Loss: a Tideline tile is too small to know
    a card by sight until pointed at.
    Pick: the tiles.

11. **Keys.** One hand does the card work: arrows move and set copies, digits type, Enter takes. Group keys are
    on the left hand. Sending from the summary takes Command and Enter, so a run of Enter presses cannot send.
    Gain: a card can stay in the other hand. Loss: send by keys is two keys.
    Pick: keep.

12. **Send works while cards still wait.** The summary says how many, and they keep their price.
    Gain: the cheap cards go up on a busy day. Loss: a waiting card can be forgotten for a day.
    Pick: allow it. Owner grant: yes.

13. **Typed prices.** With a point the figure is dollars (`1.25`). With no point it is cents (`58`). While he
    types, the button names the price Enter will set ("Set 3¢"). Under the floor the button turns amber and the
    line under it says so, and says how to type dollars. Enter still sets it, and the answer stays beside Undo.
    Gain: fewer keys for cheap cards, and no silent 3¢. Loss: a price under the floor is warned about, not stopped.
    Pick: keep. Owner grant: yes.

14. **The machine helps, and the hand works without it.** One line says why each price is offered. The find box
    also takes a change in words. It dims the other cards and puts its answer where the group chips are, with one
    button that names how many offered prices it will take.
    Gain: a whole kind of change in one sentence. Loss: the mockup only matches a few words, and a real reader of
    words can be wrong, so the preview must stay.
    Pick: keep the line. The words box is an extra.

15. **Last copy.** A short amber note when copies being added leave none back. No block.
    Gain: no press is stopped. Loss: it is easy to miss. Pick: keep.

16. **Sent.** The copies that did not arrive come first, large, each with the reason and at most one act. A send
    again changes that card, the counts and the headline. The left column gives the net change to what he asks on
    prices already up. Under the failures are the 28 dearest cards that arrived, with price and name.
    Gain: failure is read in pictures. Loss: price changes that fail would need the same place, and the sample has
    none.
    Pick: keep.

17. **Colour.** Each reason has one colour, on the failed cards too. Raising and lowering also carry ▲ and ▼,
    because green and pink look close to some colour-blind eyes. System font, 4 pixel steps, 8 pixel corners.
    Dark is neon on near black with a yellow line and send control. Light is cool paper with a blue one.
    Gain: two finished looks that read as one product. Loss: six colours is much colour for long hours.
    Pick: keep.

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). Both passes ran here, one after the other. No overlay was
injected, and the page was judged from `shoot` renders.

| Heuristic | Score | Key issue |
|---|---|---|
| Visibility of system status | 3 | the typed answer is small beside Undo |
| Match with the real world | 3 | the stretched axes take learning |
| User control and freedom | 4 | |
| Consistency and standards | 3 | Six hands shows "old new" pairs where Tideline shows the change |
| Error prevention | 3 | a price under the floor is warned, not stopped |
| Recognition rather than recall | 3 | arrow and group keys show on some controls only |
| Flexibility and efficiency | 4 | |
| Aesthetic and minimalist design | 3 | 90 pictures in one field is dense |
| Error recovery | 3 | a failed price change is not drawn |
| Help | 2 | no help page |
| **Total** | **31/40** | Good |

Fixed in this pass: text under 12 pixels in the product; names cut off in the arrived cards; Enter after a words
search priced the current card instead of answering the preview; the preview button did not say what it would do.

Left: the detector flags the glow (asked for in the dark look) and one bar chart baseline as cramped padding,
which is a false reading.
