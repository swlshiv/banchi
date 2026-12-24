# Inventory: a whole fault sentence, one sentence per panel, and what a wanted tile says

Mockup: `inventory.html` in this folder. Designer kind: informed. It opens from disk with no server and loads the
app's own font files. Every buyer, card, box, count and number on it is a sample. It starts from the screen as
`../inventory-names-the-buyer/inventory.html` and its branch draw it.

Links: `#s=<state>&t=<theme>&w=<1440|820>`. Add `v=new` or `v=today` for one screen alone, with `bare=1`.

- `inventory.html#s=fault` (`c=disk`), `inventory.html#s=fault&c=damaged`
- `inventory.html#s=tile`
- `inventory.html#s=both` (`c=disk`), `inventory.html#s=both&c=damaged`

Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`. Sizes: 1440 and 820 wide. The frame heights (900 and
1180) are assumed. The renders at 820 use touch control sizes. Each New frame prints how far the parts on screen moved, and whether a sentence is cut.

The CSS is the app's own files as they stand on this branch. The new rules are in the page's `new-rules` block. The
sidebar, photograph, neighbor line, position bar, Card Details and card images are dashed stand-ins.

No item asks the owner anything.

## The copy row, with a full disk or a damaged store

1. **The sentence wraps in the row's own room.** `OrdersUnreadNotice` (`app/src/CardLocations.tsx`) is unchanged in
   words. Only a full disk and a damaged store give it a body (`app/src/server.ts`, `storeFaultSentence`), so a rule
   on `.bn-notice-body` reaches those two faults alone. It sets `white-space: normal`, `--bn-fs-xs`, and
   `margin-block: -8px`, so the notice takes the two row gaps around its line. The row keeps its height.
   Gain: the person reads what to do, where the Wanted mark goes. Nothing moves.
   Loss: the type is small. The warn tint touches the line above and the press below.
   Departs from: the sentence stands on one line with an ellipsis (`app/src/Inventory.css`,
   `.inventory-copies .card-locations-state > .bn-notice-compact .bn-notice-text`).
   Pick: wrap. A taller line kept at rest would cost every copy row, every day, for two rare faults. A fold would
   hide the sentence, and a fault sentence stands in sight (`app/src/kit/index.tsx`, `FailureNotice`).

2. **In a narrow copies column, Try Again draws its mark alone.** Under 480px of the `copies` container, and only
   on these two faults. The word stays the button's name and hover title. The builder wraps the word in a span, or
   draws the kit `IconButton`.
   Gain: the sentence holds three lines, so it fits with touch and with mouse sizes.
   Loss: the word is not on screen there.
   Departs from: the button shows "Try Again" at every width.
   Pick: the mark. With the word kept, and mouse sizes, the card panel grows 11px at 820 and the copy row grows
   25px at 1024.

## A By Set tile that an open order wants

3. **Wanted goes first.** The mark line holds one pill. At 820 a tile is about 137px inside, and "Wanted" with a
   name already ends in an ellipsis, so a second pill has no room there or at 1440.
   Gain: the buyer is named, and no tile moves. Loss: the old mark leaves the mark line.
   Pick: Wanted. A buyer waits.
   Not drawn: a second mark line. It has to be kept on every tile before the orders answer, so every row of the
   grid grows for good.

4. **A wanted last copy keeps the warn tone on its count.** "1 copy" turns warn (`app/src/InventorySets.tsx`,
   `SetCardTile`). The words and the width do not change. The title adds "Last copy."
   Gain: both facts show before a sale: who waits, and that no other copy is left.
   Loss: the words "Last copy" are not on that tile.
   Pick: the tone. "1 copy" says it in words, and the words "Last copy" would widen the pill and can wrap the line
   beside a finish such as "Holofoil".

5. **A wanted card that is in the master set says so off screen.** Its title and its screen-reader text add "In
   your master set." Its count stays in the plain tone, one copy or more.
   Gain: nothing on the tile moves or competes with the buyer.
   Loss: a sighted person who does not hover does not see it.
   On a touch screen there is no hover, so only a screen reader hears it.
   Pick: leave it off the tile. That card is already kept, so selling this copy takes nothing from the set. The
   last copy that is not yet kept is the one a sale can lose.

6. **The sentence for `docs/specs/master-set.md`, section 4.** The builder writes it: "A wanted tile draws Wanted
   alone: at 820 and 1440 it has no room for two marks, and a buyer waits. A wanted last copy draws its copy count
   in the warn tone. A wanted master-set row says so in its title and to a screen reader, because that copy is
   already kept."
   This changes the spec. The lane brief orders the sentence, so nothing waits on the owner.

## One panel where the search and the orders both failed

7. **One notice, one sentence, one press.** When `storeFaultSentence` gives the same sentence for the search and
   for the orders, `CopiesPanel` (`app/src/Inventory.tsx`) draws the search's `FailureNotice` alone, `compact`. Its
   title is "Could not read your orders or this card's copies." Its Try Again reads both, as `OrdersUnreadNotice`
   does for orders and prices. "What the server said" stays. Any other pair of failures draws as today.
   Gain: the sentence is read once, and one press tries both.
   Loss: the title no longer says that the search did not answer.
   Pick: one notice.

8. **It lies on the dimmed copy, under the place line.** It starts below the room for a place line of two lines,
   which a long box name takes, and it uses 8px of top and bottom padding. The list is inert after a failed search and holds the
   card's own copy. The notice takes the `.browse-unread` stack (`app/src/BoxBrowse.css`), with the kit's
   `bn-narrow-column` and an opaque ground under the danger tint.
   Gain: nothing moves when it appears or clears, and the card's place stays readable.
   Loss: the dead presses are under the notice. An opened "What the server said" grows down past the row.
   Departs from: the notice stands above the list and pushes it down (`app/src/Inventory.tsx`, `CopiesPanel`).
   Pick: lie on the copy.

## For the builder

9. The same rule, one sentence per panel, reaches the Answer block of `app/src/BoxShelf.tsx` and the product
   page's price, history and comparison notices: the first notice keeps the fault sentence and the later ones draw
   their title and press alone. This mockup does not draw those two screens.
10. A search that fails alone still stands above the list and pushes it. The stack of item 8 fits it too. This lane
    does not change it.
