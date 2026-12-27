# A card that floats at the press (directed 2)

The idea: the press and its card are one thing. The press lights, a tail ties the card to it, and the card grows out of the press. A running job shrinks the card to one line. A closed card leaves its run, its answer or your typed words on the press. Nothing dims and nothing moves.

## Choices

1. **A running job is a slip, not a card.** Gain: it covers one line while you work. Loss: the other fetch options hide until the run ends. Pick: the slip.
2. **One card at a time.** A second press folds the first into its own press, with a dot, a progress line or a count. Gain: two jobs never fight for room. Loss: you cannot read two tools at once. Pick: one.
3. **Lists stand in two columns with the reason as a group head.** Box, Section and card number are columns at 18px. Gain: 17 cards fit with no scroll; 300 get filters and a find field. Loss: two columns are read left to right, not down. Least sure of this.
4. **A fourth Hold reason, Other**, takes your own words. Today `app/src/holds.ts` has three. Departs from: `WITHHOLD_REASONS`. Owner grant: yes.
5. **Stand Down is one line with its count and date.** Today `ReconcileBacklogPanel` (`app/src/Orders.tsx`) shows the date field, the status counts and each Ready to Ship order before the press. Departs from: D203 (backlog shown before the press). The default date still takes no live order. Least sure of this. Owner grant: yes.
6. **Manage Box keeps Set Claims, Name Sections and Delete Box as small links.** The brief names five acts; `app/src/BoxOps.tsx` holds more, and none is dropped. The eight overview figures become two on the box head.
7. **The fetch answer lists each buyer.** A name opens that buyer. New cards join the buyer's count and no row moves. Least sure: twelve rows may be more than you want; three changes alone could do.
8. **A card does not trap focus.** Tab past its end returns to the press. Departs from: `app/src/kit/overlay.tsx` (a sheet traps focus). The confirm still traps it.
9. **Type is 13px at least, key caps included.** The kit's key caps are 10px.

Given up: the room of a full-height panel. A tool that outgrows 400px wide has to fold its rare parts.

Keys are proposals: A, M, H, then Enter; B, K, X, O in Hold; arrows in a list; U to undo; Esc to close. Figures for orders, sign-in and storage are invented. The screens behind are drawn thin; only the tools are the proposal.

## The rule, for all the panels

1. **Size**: S 360 (one question), M 400 (a tool), L 920 (a list or a picture); as tall as its content, at most the window less 24, then the body scrolls.
2. **Stands**: below the press's row, else above; beside its column in a side column; flips left at the window's edge; never over the row; the tail points at the press.
3. **Dimmed**: nothing. Only the confirm of an act with no undo stands over a card.
4. **Closes**: Esc, the close button, its press, or a press elsewhere unless typed or running; focus returns to the press; a run goes on and its answer comes to the press or its page in the rail.
5. **At 820**: the same card at the same press; L is the window less 16 in one column; no key caps, 40px controls; never from the side or the bottom.

S: Hold, Why It Stopped, Clear Typed Prices, Re-Check Every Waiting Card, Rebind This Run. M: Add Orders, Manage Box, Pricing Rule, What to Mark Down, Check What Is Live, Read a Box, Hand Codes to a Buyer, Build a Lot, Add a Slab, Correct Claims, a filter, one buyer's Orders. L: Runs, the counts behind Review, Buyers, price history, a slab, a photograph, the walk's card.
