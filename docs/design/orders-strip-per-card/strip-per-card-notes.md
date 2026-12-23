# Orders strip: one picture per card

Mockup: `strip-per-card.html` in this folder. Designer kind: informed. It opens from disk with no network.
Deep links take `#s=<state>&o=<new|today>&w=<1440|820|820list>&t=<light|dark>`, plus `tags=off`.
States: `lone`, `lonemissing`, `loneheld`, `mixed`, `part`, `all`. `820` is the walk. `820list` is the same width with the buyer list open.
The pictures, the walk rows, Mark Sold, Undo and the arrows work, so each rule below can be tried. `Reset` puts the state back.
The sizes come from the brief: `layout.py devices` answers "unknown" for this repo.
Every buyer, card, order number and price is made up. The big card pane is a simplified stand-in. The strip and the walk list use
the repo's own markup and CSS.

There is one design, because the brief settles it. `Today` draws main's strip on the same data, for comparison.

1. **One picture per SKU.** The takes of one SKU join into one picture, in the order the walk first meets the card.
   The picture is the first copy of the first take, so a sale or a step never swaps it.
   Gain: the strip shows what the buyer gets, with no card twice. Loss: the strip no longer says that a card is in two sections.
   The walk list still does. Pick: this.
   Departs from: `app/src/OrdersWalkPane.tsx` `WalkStrip`, which maps `allTakeLinesOf(walk.sections)`.
   Owner grant: yes. It changes the strip's sentence in `docs/specs/order-walk-plan.md`. The brief directs the change.
2. **The badge is the summed `wanted`.** 1 and 1 say 2. It does not count down after a sale, as today.
   Gain: one number to pick for the card. Loss: it can be more than the section in hand holds, so the pane's "1 here" says that. Pick: this.
3. **The tick waits for every copy.** It shows when the distinct sold copies of the SKU reach the badge's number. With 1 of 2 sold, the
   picture has no tick and does not fade (state `part`). Gain: a tick means the card is finished. Loss: the strip does not show that one is done. The walk row does. Pick: this.
4. **The ring shows when any take of the SKU is current** (state `part` stands on the second section).
   Gain: the ring never leaves the card on the pane. Loss: a step from one section to the other does not move it. Pick: this.
5. **A press goes to the work that is left.** It selects the first unsold row of the first unpicked take. When every take is picked, it
   selects the first row. Departs from: `WalkStrip`, whose press always selects the first row. The brief directs it.
   Gain: one press reaches a copy still to pick. Loss: a press does not reach a picked section. The walk row does. Pick: this.
6. **The hide rule counts cards.** One card in two sections with nothing missing draws no strip (state `lone`). The card pane
   then starts 129px higher than today, at 1440 and at 820. With a "not in boxes" pill, the strip stays (`lonemissing`).
   A walk of several orders also keeps it, with the pill's space held (`loneheld`), because `holds` does not change.
   Gain: no strip that repeats the pane's own card. Loss: none seen. Pick: this.

## For the builder

- **No CSS changes.** The strip in the mockup uses main's `.orders-strip*` rules as they are. The change is the grouping only.
- **Do not add up `pickedOf` across the takes.** Every take lists every copy on hand, and `soldAgainstOf` counts a sold spare for each take. One
  spare sold would count twice and tick a 2 too early. Collect the sold copy keys of the SKU in one set and compare its size with the sum.
- **The strip and the walk list can disagree, by the rules above.** Two copies sold at one section tick the picture, while the other
  section's row still says Pick. One spare sold can mark both rows Picked, while the picture has no tick. The walk list is out of scope.
- **All picked keeps its strip only while the order is open.** State `all` has a missing card for that reason. When the last sale closes a
  buyer's only order, the walked set is empty, `useOrderWalk` drops the plan, and the strip goes, as today.
- **Two conditions of one card look the same in the strip.** The picture, the `title` and the spoken name carry no condition. Main does
  this too, so the mockup keeps it. Adding the condition to the `title` and the spoken name would tell them apart. It is not drawn.
- **Spec sentence to replace,** in `docs/specs/order-walk-plan.md`, "What C is, as built". Suggested text: "It draws one photograph per card
  (one SKU) in walk order, with the count to pick from every section. It rings the card the walk stands on, ticks a card once that many
  copies are sold, and ends with "N not in boxes". A press shows the card's first section that still has a copy to pick."
- **Seen and not changed:** with all picked at 820, the walk line says "0 cards to pick, next: Fair Box, Section 1, Card 31". `nextRow` in
  `app/src/Orders.tsx` takes the first unsold copy, even when its section needs no more. Read from the code, not run.
