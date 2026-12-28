# The press is the card's tab (directed 2)

The idea: the press and its card are one outline, like a folder and its tab. The card grows from the press as large as its job. A job's progress and answer stand beside Add Orders in the empty bar, and never open by themselves. Nothing is dimmed, and only a confirm is red.

Gives up: the room of a full-height panel. The card covers what stands under it.

## Least sure of

1. **Manage holds eight choices in one card.** Four say No undo. Gain: one press shows every act and its cost. Loss: a lot to read at once. Pick: keep one card.
2. **The fetch answer shows the changed orders first and folds the new ones.** Gain: what needs you is on top. Loss: one more press to see each new buyer. Pick: fold.
3. **17 cards stand in two columns, read down, one group never split.** The list covers the photo and the question. Gain: all 17 with no scroll, and the focused card large. Loss: the question is out of sight while the list is open.

At 820: the same card at the same press, a list in one column that says how many more, Read and Capture in the title line, and no key caps.

## Departures

- **A fourth Hold reason, Other.** Departs from: `WITHHOLD_REASONS` in `app/src/holds.ts`. Owner grant: yes.
- **Stand Down is one line with its count and date.** Departs from: D203 (the backlog is shown before the press), `ReconcileBacklogPanel` in `app/src/Orders.tsx`. Owner grant: yes.
- **Add Orders and Cards to Pull have words, and Add Orders stands next to its readout.** Departs from: `storeControls` in `app/src/Orders.tsx` (two squares, D274). Owner grant: yes.
- **A card does not trap focus**, so Tab past its end returns to the press. A confirm does. Departs from: `app/src/kit/overlay.tsx`.
- **Type is 13px at least, key caps too.** Departs from: the kit's 10px key caps.

## Kept from today

Release lists each listing and the boxes that still cover it (`ReleaseListings`, `app/src/BoxOps.tsx`). Delete Box waits until the box is released (`DeleteBox`, same file). A card's neighbors say Back and Front (`app/src/PlaceNeighbors.tsx`). The read price is rate times count (`app/src/ReviewBand.tsx`).

Invented: orders, sign-in and storage figures. Keys are proposals. Set Claims, Name Sections and Mark Sold on the screens behind are not drawn further.

## The rule, for all 22 panels

1. **Size**: S 360 (one question), M 400 (a tool), L up to 1328 (a list or a picture); as tall as its content, and a long list ends on a whole row and says how many more.
2. **Stands**: joined to its press; below or above the row, beside its column in a side column, never over the row.
3. **Dimmed**: nothing; only the confirm of an act with no undo stands over a card.
4. **Closes**: Esc, the close button, its press, or a press elsewhere unless typed or running; focus returns to the press.
5. **At 820**: the same card at the same press, L the window less the rail in one column, 40px controls; never from a side or the bottom.

S: Hold, Why It Stopped, Clear Typed Prices, Re-Check Every Waiting Card, Rebind This Run. M: Add Orders, Manage Box, Pricing Rule, What to Mark Down, Check What Is Live, Read a Box, Hand Codes to a Buyer, Build a Lot, Add a Slab, Correct Claims, a filter, one buyer's Orders. L: Runs, the counts behind Review, Buyers, price history, a slab, a photograph, the walk's card.
