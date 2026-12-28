# Side jobs: blind design 2

Designer kind: blind. The last round finished the page that an earlier round left, and kept its idea. This round read no part of the app, and the earlier notes record the same for theirs. Mockup: `side-job-blind-2.html`. Drawn at 1440 by 900, light and dark. Every card, figure and box in it is made up.

At 820 (not drawn, and the page is not fit for it yet) the Set, Number, Where and 30 days columns drop, the head controls and the hold strip wrap to a second line, box section names shorten, the card tiles go 4 across, and each job still opens from its row.

## Addresses

`side-job-blind-2.html#s=<state>&t=<light|dark>&c=<around|bench>`

- States: `rest`, `orders`, `fetching`, `came`, `signin`, `box`, `cost`, `behind`, `long`, `hold`.
- Extra states: `landed` (the answer arrives while the job is closed), `read` (answer read and closed), `nothing`, `holding`, `card` (the row's card large), `visit` (one of the 300), `copies` (3 copies), `many` (17 copies), `move`, `movecost` (the move question), `moved`, `letgo`.
- `&tags=1` shows the Today and New tags.
- Element to focus per option: `#choice-around`, `#choice-bench`.

## Keys

`N` fetch, or open an unread answer. `A` the last answer. `Shift N` other ways to fetch. `B` box. `M` the 17. `O` the 300. `H` hold. `V` the row's card large. `C` its copies. `1` to `4` reason. `U` put back on sale. `R` rename. `/` name field of the 300. `G` go to the row of the card shown. `Backspace` back to all the cards, or back to the row you came from. `Esc` leave. `Enter` the main press. `Cmd Enter` confirm an act that cannot be taken back. With no job open, arrows or `J` `K` move rows. With a job open, arrows walk its tiles, cards, sections or reasons, and the rows stay put.

## Choices

1. **Option: Around the row** (bold). The chosen row never moves. The job hangs from it, and row and job share one outline. A low row's job opens upward. A job is a whole number of rows, so no row is cut. Gain: the row sits beside the job, and the way back is no move at all. Loss: a big job covers many rows. **Pick.**
2. **Option: Bench below.** A fixed bench holds the card large and every job. Gain: no row is covered by a job. Loss: 7 fewer rows all day, few tiles show at once, and one-press jobs leave the bench mostly empty.
3. **One head for every job:** job name, `row 14 Esc`, then what it does or did. Gain: one thing to learn. Loss: a one-press job still takes one row.
4. **The job stays with its row until it is closed.** A press on another row only closes the job, and a second press picks that row. Arrows never move the job. An opened job takes the keys, so `Enter` is its main press. Gain: the row he came from cannot be lost. Loss: moving on from an open job by mouse takes two presses.
5. **One card view for every card.** A tile of the 17 or the 300, a copy, or the row's own picture or `Look` button opens that card large in the job, with its place, prices, price field, hold and 30-day line. Hold and price act on the card shown and no other. `Back` returns to the tiles where they were, and arrows walk them one card at a time. Up to 3 copies show as large tiles. Gain: he can match the card in his hand, and no act can land on another row. Loss: the tiles are hidden while one card is open, and the row gains a `Look` button (it has a hide control).
6. **Going to the true row** is a second press inside the card view, for cards that are in this list. The list scrolls so that row sits where the old one did, and `Back to row 14` reopens the job on the same card. Gain: the place in the 17 is kept. Loss: two presses to reach the row.
7. **New orders is three parts of one fixed width:** fetch, the last answer, other ways. A fetch can be stopped, and then answers that nothing was fetched. Gain: one press fetches, and the answer stays reachable until the next fetch. Loss: a wide control in the head.
8. **The answer finds him** on that control and as a small mark in the last cell of the chosen row (running, new, or failed, and its key). The words show in one place only. Gain: he sees it where he is looking. Loss: the mark does not say what came. It has a hide control.
9. **Hold is two presses:** `Hold`, then a reason directly below (`H` then `1` to `4`). The `Held` mark is a button that brings the strip back, with `Put back on sale`. A typed word belongs to its own card. Gain: holding and undoing both work by mouse or key. Loss: the farthest reason is about 400 px from the first press.
10. **The box is drawn from the side:** one section per divider, width by card count, its front card whole, then one edge per card with the sold ones tall and coloured. Gain: size and sold share read by eye, and no card is cut to a sliver. Loss: more than about 12 sections need scrolling, which is not drawn.
11. **Acts that cannot be taken back** ask in place and show what is lost: the sold photos, the box label and its 9 divider labels, or the old and new place of a section. The safe button sits where the first press was, and the delete or move button sits at the far end. `Enter` never deletes. Gain: a double press is safe. Loss: deleting takes a move of the mouse or `Cmd Enter`.
12. **Assumption:** the three acts that cannot be taken back are move a section, delete photos and let a box go. Rename and add section have an undo. Gain: only three questions to meet. Loss: if a move can be undone, its question is one press too many.
13. **300 cards:** a two-row map on the other side of the chosen row (press a box to narrow, the stronger the tick the older the price) and a name filter. The map has a hide control. Gain: he can cut 300 fast, and the column headings stay. Loss: it covers two more rows.
14. **Colour by job:** blue orders, violet box, pink figures, amber (dark: lime) hold. Every `Have` figure is pink, so it reads as a press. Dark is neon on near black. System font. Gain: the open job is known by its colour. Loss: four hues are more to look at than one.
15. **Parts added to the list:** Where, 30 days, Your price, Look, Hold, and the figures 17 and 300 in the head. Columns and `Look` have hide controls. Gain: the space across 1440 carries facts. Loss: it changes the list, not only the side job. **Owner grant: yes.**

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). Score about 30 of 40. The detector gave 1 warning, `dark-glow`. The brief asks for neon on near black, so the glow stays.

Fixed in the last round:

- The dark glow never lit.
- Answer tiles and bench panes left large empty areas.
- The box and move questions did not show what is lost.
- A stopped fetch vanished with no answer.
- `Back to row 14` lost the card it was on.
- A job opened by mouse did not take the keys.
- Counts and status words showed twice.

Open:

- A big job covers many rows, and the 300 map covers two more.
- The other-ways strip holds 8 controls in one line.
- Order tiles do not open an order.
- The page lists no keys for rename, copies or row moves.

## Questions for the owner

1. Should New orders fetch on the press, or open first and wait for a second press?
2. Is moving a section an act that cannot be taken back?
3. Is the 300-card box map worth two more rows?
