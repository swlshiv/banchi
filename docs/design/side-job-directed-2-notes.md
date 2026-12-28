# The press is the card's tab (directed 2)

Designer kind: directed. Direction: a card that floats at the press, finished.

The idea: a press and its card are one lit outline, and the press wears what the card holds. A running fetch fills Add Orders from left to right. The answer, an Undo and kept typing stand on the press. Nothing opens or grows unasked, nothing is dimmed, and only a confirm is red.

Gives up: the room of a full-height panel. The card covers what stands under it.

## Choices

1. **The press holds the job.** Gain: one place to look, and it is the press he used. Loss: the press widens into the bar. Pick: keep.
2. **On another screen the same press stands at the right of the title line.** Gain: progress and answer find him and cover no row. Loss: an Orders press on a Pricing screen. Pick: keep.
3. **The answer pictures the 19 new cards under the 3 changes.** Gain: he sees what sold. Loss: a tall card, and buyers are one more press away. Pick: keep.
4. **Manage Box groups four acts under one No Undo, each led by its count in large figures.** Gain: the cost reads first. Loss: the group is tall. Pick: keep.
5. **A list card shows the focused card large, with section and card number in large figures.** Gain: two printings can be told apart. Loss: the list covers the Review photo and question. Pick: cover.

## Least sure of

1. **The glow around a lit press and its card.** Gain: the live tool is found at once in the dark look. Loss: a detector calls glow a machine habit. Pick: keep, on lit things only.
2. **One Manage card for eight choices.** Gain: one press shows every act. Loss: much to read. Pick: keep one card.
3. **17 cards in two columns, read down.** Gain: all of them with no scroll. Loss: two places for the eye to start. Pick: two columns, one column for 300.

At 820: the same card at the same press, a list in one column that says how many more, one segment on the press, and no key caps.

## Departures

- **A fourth Hold reason, Other.** Departs from: `WITHHOLD_REASONS` in `app/src/holds.ts`. Owner grant: yes.
- **Stand Down is one line with its count and date.** Departs from: D203 (backlog shown before the press), `ReconcileBacklogPanel` in `app/src/Orders.tsx`. Owner grant: yes.
- **Add Orders and Cards to Pull have words.** Departs from: `storeControls` in `app/src/Orders.tsx`, D274 (two icon squares). Owner grant: yes.
- **A card does not trap focus**, so Tab past its end returns to the press. A confirm does. Departs from: `app/src/kit/overlay.tsx`.
- **Type is 13px at least, key caps too.** Departs from: the kit's 10px key caps.

Kept from today: Release lists each listing and the boxes that still cover it, and Delete Box waits for it (`ReleaseListings` and `DeleteBox`, `app/src/BoxOps.tsx`). Neighbors say Back and Front (`app/src/PlaceNeighbors.tsx`). The read price is rate times count (`app/src/ReviewBand.tsx`). Orders, sign-in and storage figures are invented, and keys are proposals.

## The rule, for all 22 panels

1. **Size**: S 360 (one question), M 440 (a tool), L up to 1328 (a list or a picture); as tall as its content, and a long list ends on a whole row and says how many more.
2. **Stands**: joined to its press; below or above the row, beside its column in a side column, never over the row.
3. **Dimmed**: nothing; only the confirm of an act with no undo stands over a card.
4. **Closes**: Esc, the close button, its press, or a press elsewhere unless typed or running; the press then wears the job, answer, Undo or typed words, and focus returns to it.
5. **At 820**: the same card at the same press, L the window less the rail in one column, 40px controls; never from a side or the bottom.

S: Hold, Why It Stopped, Clear Typed Prices, Re-Check Every Waiting Card, Rebind This Run. M: Add Orders, Manage Box, Pricing Rule, What to Mark Down, Check What Is Live, Read a Box, Hand Codes to a Buyer, Build a Lot, Add a Slab, Correct Claims, a filter, one buyer's Orders. L: Runs, the counts behind Review, Buyers, price history, a slab, a photograph, the walk's card.
