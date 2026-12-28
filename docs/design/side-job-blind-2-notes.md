# Side jobs: blind design 2

Designer kind: blind. Mockup: `side-job-blind-2.html`. Drawn at 1440 by 900, light and dark. Every card, figure and box in it is made up.

At 820 the Set, Number, Where and 30 days columns drop, the card tiles wrap 4 across, and each job still opens from its row (not drawn).

## Addresses

`side-job-blind-2.html#s=<state>&t=<light|dark>&c=<around|bench>`

- States: `rest`, `orders`, `fetching`, `came`, `signin`, `box`, `cost`, `behind`, `long`, `hold`.
- Extra states: `landed` (the answer arrives while the job is closed), `nothing`, `holding`, `copies`, `move`, `moved`, `letgo`.
- `&tags=1` shows the Today and New tags.
- Element to focus per option: `#choice-around`, `#choice-bench`.

## Keys

`N` fetch or open the answer. `Shift N` other ways to fetch. `B` box. `M` the 17. `O` the 300. `H` hold. `C` copies of the row. `1` to `4` reason. `U` put back on sale. `R` rename. `Esc` leave. `Enter` the main press. `Cmd Enter` confirm an act that cannot be taken back. Arrows or `J` `K` move rows; arrows walk the card tiles. `Backspace` return from a visited card.

## Choices

1. **Option: Around the row** (bold). The chosen row never moves. The job hangs from it, and the row and job share one outline. Gain: the row is beside the job, and the way back is no move at all. Loss: the job covers rows below, so only that row and the rows above stay readable. **Pick.**
2. **Option: Bench below.** A fixed bench holds the row's card large and every job. Gain: no row is ever covered, and the card stays in view. Loss: 8 fewer rows all day, the 300 show 18 at a time, and one-press jobs leave the bench mostly empty.
3. **One head for every job:** job name, `row 14 Esc`, then what it does or what it did. Gain: one thing to learn. Loss: a one-press job still takes one row of height.
4. **A job takes only the room it needs:** a strip for hold, a block for the box, the whole lower sheet for 17, both sides of the row for 300. A row near the bottom sends the job upward. Gain: small jobs hide little. Loss: the job's height differs by job.
5. **New orders fetches on the press.** The job opens only for an answer, a sign-in, or the `...` button (2 years, kinds, pasted text). Gain: one press, and he goes on working. Loss: this one button acts before it opens.
6. **The answer finds him** on the job's button and in the last cell of the chosen row. Each part has a hide control. Gain: he sees it where he is looking. Loss: it shows twice.
7. **Hold is two presses:** `Hold`, then a reason directly below (`H` then `1` to `4`). The added word saves as he types. Gain: short travel. Loss: the far reason is 430 px from the first press.
8. **The box is drawn from the side:** one divider per section, width by card count. Press a section to move it. Gain: he sees the box he holds. Loss: more than about 12 sections need scrolling, which is not drawn.
9. **Acts that cannot be taken back** ask over the job, in place, and show the photos or places lost. `Keep` sits where the first press was. `Enter` never deletes. Gain: a double press is safe. Loss: deleting takes a move or `Cmd Enter`.
10. **Assumption:** the three acts that cannot be taken back are move a section, delete photos and let a box go. Rename and add section have an undo.
11. **The cards behind a number:** tall tiles up to 18, compact tiles above that. A tile goes to its card and leaves a `Back to row 14` button. Gain: all 17 show at once. Loss: going to a card scrolls the list.
12. **300 cards:** a map by box above the row (press a box to narrow, darker is older) and a name filter. The map has a hide control. Gain: he can cut 300 fast. Loss: it covers the rows above too.
13. **Colour by job:** blue orders, violet box, pink figures, amber (dark: lime) hold. Dark is neon on near black. System font, as the house tokens say. Loss: four hues are more to look at than one.
14. **Parts added to the list:** Where, 30 days, Your price, Hold, and the figures 17 and 300 in the head. The job asks for none of the first three. Where and 30 days have a hide control. Gain: the space across 1440 carries facts. Loss: it changes the list, not only the side job. **Owner grant: yes.**

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). Score 30 of 40. The detector found 0 issues.

Fixed:

- The question over the box was cut by the job's head.
- Let a box go had no way to show its cost.
- A moved section stayed in the box.
- A new section had no name field.
- The orders answer overran its button.
- The Hold reasons sat under `Esc`.
- The fetch needed two presses.
- The bench had no Stop button while a fetch ran.
- A keyboard press lost the focus.

Open:

- The `...` view holds 8 controls in one line.
- Order tiles do not open an order.
- No help screen lists the keys.

## Questions for the owner

1. Should New orders fetch on the press, or open first and wait for a second press?
2. Is moving a section an act that cannot be taken back?
3. Is the 300-card box map worth covering the rows above?
