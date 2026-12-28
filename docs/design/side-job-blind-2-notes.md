# Side jobs: blind design 2

Designer kind: directed. Direction: finish the page that stands, keep its idea. The page was drawn blind, and no part of the app was read for it at any point. Mockup: `side-job-blind-2.html`. Drawn at 1440 by 900, light and dark. Every card, figure and box in it is made up.

At 820 (not drawn, and the page is not fit for it yet) the Set, Number, Where and 30 days columns drop, the head controls and the hold strip wrap to a second line, the mark's slot at the row's end goes, the card tiles go 4 across, and each job still opens from its row.

## Addresses

`side-job-blind-2.html#s=<state>&t=<light|dark>&c=<around|bench>`

- States: `rest`, `orders`, `fetching`, `came`, `signin`, `box`, `cost`, `behind`, `long`, `hold`.
- Extra states: `landed` (the answer arrives while the job is closed), `read` (answer read and closed), `nothing`, `holding`, `card` (the row's card large), `visit` (one of the 300), `copies` (3 copies), `many` (17 copies), `move`, `movecost` (the move question), `moved`, `letgo`.
- `&tags=1` shows the Today and New tags.
- Element to focus per option: `#choice-around`, `#choice-bench`.

## Keys

`N` fetch, or open an unread answer. `A` the last answer. `Shift N` other ways to fetch. `B` box. `M` the big moves. `O` the old prices. `H` hold. `V` the row's card large. `C` its copies. `1` to `4` reason. `U` put back on sale. `G` go to the row of the card shown. `Backspace` back to all the cards, or back to the row you came from. `Esc` leave. `Enter` the main press. `Cmd Enter` confirm an act that cannot be taken back. `/` name field of the 300. With no job open, arrows or `J` `K` move rows. With a job open, arrows walk its tiles, cards, sections or reasons, and the rows stay put.

In the box: `1` to `9` pick a section, then `1` to `4` or the arrows pick where it goes. `Backspace` or `Up` drops the pick. `S` new section. `F` free the photos. `L` let the box go. `R` rename.

## Choices

1. **Option: Around the row** (bold). The chosen row never moves. The job hangs from it, and row and job share one outline. A low row's job opens upward. A job is a whole number of rows, so no row is cut. Gain: the row sits beside the job, and the way back is no move at all. Loss: a big job covers many rows. **Pick.**
2. **Option: Bench below.** A fixed bench holds the card large and every job. Gain: no row is covered by a job. Loss: 7 fewer rows all day, few tiles show at once, and one-press jobs leave the bench mostly empty.
3. **One head for every job,** at the top of the job whether it opens down or up: job name, the way back to the row, then what it does or did. The 300 is the one exception: when it opens upward its head stays by the row, because its height follows the name typed and the field must not move. Gain: he reads what a job is before its tiles. Loss: in an upward job the head is far from the row.
4. **The job stays with its row until it is closed.** A press on another row only closes the job, and a second press picks that row. Arrows never move the job. An opened job takes the keys, so `Enter` is its main press. Gain: the row he came from cannot be lost. Loss: moving on from an open job by mouse takes two presses.
5. **One card view for every card.** A tile of the 17 or the 300, a copy, or the row's own picture or `Look` button opens that card large in the job, with its place, prices, price field, hold and 30-day line. Hold and price act on the card shown and no other. `Back` returns to the tiles where they were, and arrows walk them one card at a time. Up to 3 copies show as large tiles, and a copies job keeps one height, so nothing moves when a copy opens. Gain: he can match the card in his hand, and no act can land on another row. Loss: the tiles are hidden while one card is open, and the row gains a `Look` button (it has a hide control).
6. **The 30-day line runs from 30 days ago to now,** with today's price at its right end and the suggested price as a dashed level. Gain: the price at the right is the one in the row. Loss: a suggestion far from today leaves a wide gap above the line.
7. **Going to the true row** is a button in the job's head beside the card walk. The list scrolls so that row sits where the old one did, and `Back to row 14` reopens the job on the same card. Gain: the place in the 17 is kept. Loss: two presses to reach the row.
8. **New orders is three parts of one fixed width:** fetch, the last answer, other ways. The middle part always holds words: `Fetching 0:02`, `12 new · 3 changed`, `Nothing new`, `Sign-in ran out`, `Stopped`. The open job does not repeat them. It shows what else is true: the money and the cards to pull, the time of the last fetch, or the button that renews the sign-in. Gain: one place to read the answer, open or closed. Loss: the job's own head no longer says how many orders came.
9. **The answer finds him** on that control and as a mark in a slot of its own at the end of the chosen row (running, came, nothing, or failed, and its key). `Back to row 14` uses the same slot. `Look` and `Hold` never move. The mark is a shape and a colour, because the words already show once. Gain: a press is never swapped under the mouse. Loss: the slot is empty most of the day, and the mark does not say how many came.
10. **Hold is two presses:** `Hold`, then a reason directly below (`H` then `1` to `4`). The held mark takes the exact place of `Hold`, shows the reason with a pause sign, and brings the strip back with `Put back on sale`. A typed word belongs to its own card. Gain: holding and undoing both work by mouse or key, and nothing shifts. Loss: the farthest reason is about 400 px from the first press.
11. **The box is drawn from the side:** one section per divider, width by card count, its front card whole, then one edge per card with the sold ones tall and coloured. `+ Section` turns into the new section in its own place, so no other section moves. Gain: size and sold share read by eye, and no card is cut to a sliver. Loss: more than about 12 sections need scrolling, which is not drawn.
12. **Acts that cannot be taken back** ask in place and show what is lost: the sold photos, the box label and its 9 divider labels, or the old and new place of a section. The safe button sits where the first press was, and the delete or move button sits at the far end. `Enter` never deletes. Gain: a double press is safe. Loss: deleting takes a move of the mouse or `Cmd Enter`.
13. **Assumption:** the three acts that cannot be taken back are move a section, delete photos and let a box go. Rename and add section have an undo. Gain: only three questions to meet. Loss: if a move can be undone, its question is one press too many.
14. **A long list says where he is:** the range (`1–35 of 300`) in the job's head and a thumb on a rail at the right. Narrowed by name, the job shrinks to the whole rows its matches need. Gain: he sees that more follows, and the list comes back under a short result. Loss: the 300 shows twice, on the head figure and in the range.
15. **The map of the 300,** named `Where they are`, sits on the other side of the chosen row: press a box to narrow, the stronger the tick the older the price. It has a hide control. Gain: he can cut 300 fast, and the column headings stay. Loss: it covers two more rows.
16. **Two plain names for the figures:** `17 big moves` on `M` and `300 old prices` on `O`, so the key is the first letter. A big move is a suggested price 25% or more away from today's. Gain: two keys he can guess. Loss: two words to learn.
17. **Colour by job:** blue orders, violet box, pink figures, amber (dark: lime) hold. Every `Have` figure is pink, so it reads as a press. Dark is neon on near black. System font. Gain: the open job is known by its colour. Loss: four hues are more to look at than one.
18. **Parts added to the list:** Where, 30 days, Your price, Look, Hold, and the figures 17 and 300 in the head. Columns and `Look` have hide controls. Gain: the space across 1440 carries facts. Loss: it changes the list, not only the side job. **Owner grant: yes.**

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). Score about 31 of 40. The detector gave 1 warning, `dark-glow`. The brief asks for neon on near black, so the glow stays.

Open:

- A big job covers many rows, and the map of the 300 covers two more.
- The other-ways strip holds 8 controls in one line.
- Order tiles do not open an order.
- The 300, opened upward from a low row, still shows its tiles above its head.
- On the card view a far suggestion leaves much of the chart empty.

## Questions for the owner

1. Should New orders fetch on the press, or open first and wait for a second press?
2. Is moving a section an act that cannot be taken back?
3. Is the map of the 300 worth two more rows?
4. Should an order tile open its cards and their places?
