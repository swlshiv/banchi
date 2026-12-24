# Inventory: a whole fault sentence, one sentence per panel, and both marks on a wanted tile

Mockup: `inventory.html` in this folder. Designer kind: informed. It opens from disk with no server and loads the
app's own font files. Every buyer, card, box, count and number on it is a sample. It starts from the screen as
`../inventory-names-the-buyer/inventory.html` draws it.

Links: `#s=<state>&t=<theme>&w=<1440|820>`. Add `v=new` or `v=today` for one screen alone, with `bare=1`.

- `inventory.html#s=fault` (`c=disk`), `inventory.html#s=fault&c=damaged`
- `inventory.html#s=tile`
- `inventory.html#s=both` (`c=disk`), `inventory.html#s=both&c=damaged`

Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`. Sizes: 1440 and 820 wide. The frame heights (900 and
1180) are assumed. The renders at 820 use touch control sizes. Each New frame prints how far the parts on screen
moved, and whether a sentence is cut.

The CSS is the app's own files as they stand on this branch. The new rules are in the page's `new-rules` block. The
sidebar, photograph, neighbor line, position bar, Card Details and card images are dashed stand-ins.

No item asks the owner anything.

## The copy row, with a full disk or a damaged store

1. **The sentence wraps in the row's own room.** `OrdersUnreadNotice` (`app/src/CardLocations.tsx`) keeps its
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

3. **The tile says both.** It keeps two mark lines. The mark it has from the first read ("Last copy" or "In master
   set") takes the first. "Wanted" and the buyer take the next free one (`app/src/InventorySets.tsx`,
   `SetCardTile`).
   Gain: before a sale the person reads who waits, and whether this is the last copy or the card is already kept.
   A claim that arrives late moves nothing.
   Loss: every tile is 26px taller, the ones with no mark too.
   Departs from: the tile has one mark line, and Wanted takes the place of the other two (`SetCardTile`).
   Pick: two lines on every tile. At 820 a tile is about 137px inside, so two pills do not stand side by side. A
   line kept only on marked tiles would make tile heights depend on the mark.

4. **The sentence for `docs/specs/master-set.md`, section 4.** The builder writes it in place of "It comes before
   the two marks below": "A tile keeps two mark lines. Last copy or In master set takes the first. Wanted takes the
   next free line, so a wanted tile says both."
   This changes the spec. The lane brief orders the sentence, so nothing waits on the owner.

## One panel where the search and the orders both failed

5. **One notice, one sentence, one press.** When `storeFaultSentence` gives the same sentence for the search and
   for the orders, `CopiesPanel` (`app/src/Inventory.tsx`) draws the search's `FailureNotice` alone, `compact`. Its
   title holds both sentences the screen says today: "The search did not answer. Could not read your orders." Its
   Try Again reads both, as `OrdersUnreadNotice` does for orders and prices. "What the server said" stays. Any other
   pair of failures draws as today.
   Gain: the sentence is read once, and one press tries both.
   Loss: the two reads no longer have a press each.
   Pick: one notice. Two notices, the second with no sentence, do not fit over one row at 820.

6. **It lies on the dimmed copy, under the place line.** The list is inert after a failed search and holds the
   card's own copy. The notice takes the `.browse-unread` stack (`app/src/BoxBrowse.css`), with the kit's
   `bn-narrow-column` and an opaque ground under the danger tint. It starts below the room for a place line of two
   lines, which a long box name takes, and it uses 8px of top and bottom padding.
   Gain: nothing moves when it appears or clears, and the card's place stays readable.
   Loss: the dead presses are under the notice. An opened "What the server said" grows down past the row.
   Departs from: the notice stands above the list and pushes it down (`app/src/Inventory.tsx`, `CopiesPanel`).
   Pick: lie on the copy. The notice stays outside the inert list, so its press works.

## For the builder

7. The other panels with two failed reads follow "one sentence": the Answer block of `app/src/BoxShelf.tsx` and
   the product page. The first notice keeps the fault sentence, and a later one draws its title and press alone.
   This mockup does not draw those two screens, the By Set bar or the history card.
8. A search that fails alone still stands above the list and pushes it. The stack of item 6 fits it too. This lane
   does not change it.
