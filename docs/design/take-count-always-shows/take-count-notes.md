# Orders walk: the take count always shows

Mockup: `take-count.html` in this folder. Designer kind: informed. It opens from disk with no server and no network.

Deep links take `#s=<state>&n=<closed|open>&w=<1440|820|720>&t=<light|dark|abyssal-bloom|carnival-midway>&o=<both|today|new>`.
States: `one`, `three`, `twelve` (buyers of the card), `solo` (a walk of one buyer), `rows` (a card in two sections),
`rows-short` (the same, short), `rows-picked` (the first place picked).

The page uses the repo's style sheets and fonts. The markup is typed by hand from `app/src/Orders.tsx` `OrderPickPane`,
`app/src/OrdersWalkPane.tsx` `WalkList` and `app/src/CardHero.tsx` `CardHeroHead`. Every name, card and figure is invented.
The buyer rail and the sidebar are left out. New rules are scoped to `.mk-new`, so each Today frame is the screen as it is.
Under each frame a line measures it in the browser. The dashed outline marks the new part.

One version per state. No question goes to the owner. The Show control hides Today or New.

1. **A pick line under the card head.** The pick chip leaves the facts row and leads its own line, between the head and the
   photograph: `app/src/CardHero.tsx` `CardPane` already has a slot there (its `queued` prop, unused on this screen). The
   chip and its width reserves stay as `OrderPickPane` draws them. Departs from: `OrderPickPane` ends the facts row with the
   "For" chip and the pick chip. Gain: the number to take is first in its line and cannot be pushed out. Loss: the first copy
   row starts 77px lower at 1440 and 109px lower at 820 and 720 (59px and 63px in a walk of one buyer). This counts item 6
   too. Pick: this.
2. **Names on the line are whole, then "+N Buyers".** A pane of 620px or wider shows two names, one a line. A narrower pane
   shows one name, on up to two lines. The count stays with the last part of the name. The names box is 40px tall on every
   card, so 1, 3 and 12 buyers give the same boxes. A walk of one buyer shows no names, as today (`showBuyers`). Gain: no
   name is ever cut, and no script measures text. Loss: a wide pane has room for more names than two. Fitting as many as
   the width allows needs that measuring. Pick: this.
3. **All names open over the page.** The button opens the kit's `Popover` (`app/src/kit/overlay.tsx` `Popover`) with every
   buyer and their count. It brings focus, Escape and focus return. Nothing moves, and Mark Sold stays where it is (D313).
   For the builder: the walk's keys must not act while the list is open (`overlayOpen`). Gain: every name in full. Loss:
   the list covers copy rows until it closes. Pick: this.
4. **Each buyer's count is what that buyer is still owed of this card**, in all sections. It comes from the take's `for`
   refs, less the sales this walk has made (`app/src/OrdersWalkPane.tsx` `walkOwedOf` already nets them). A buyer with all
   picked keeps the place and shows a check, so the order holds (D181). The counts add up to "Pick N" plus "N short". Which
   buyer goes without is not decided (D212), so no name is marked short. Names are merged as `takeBuyers` merges them
   today. Gain: the hand knows how many go in each pile. Loss: one new figure to keep right after a sale and an undo.
   Pick: this.
5. **One wording for a card in two places.** The first row still to pick says "Pick N" for all of them, then "M here".
   Each other row says "M here" only. A card in one place says "Pick N". A filled row says "Picked N". No row says "of".
   The pane already says "Pick N" and "M here", and the strip's badge already shows N, so neither changes. "N short" stays on
   the card's last line (`shortSharesOf`). The rows keep their height before and after a pick. The count's held width drops
   from 8 digits to 2 (`app/src/Orders.css` `.orders-walk-pick-count`). Departs from: `WalkList` prints "Pick 1 of 2" on each
   row. Gain: the total is said once. Loss: the second row has no verb, and the total and the shortage can sit on different
   rows. Changes the spec: `docs/specs/order-walk-plan.md` says the row's figure is "Pick N of M", and the builder corrects
   that sentence in this branch. Owner grant: no, the lane brief orders one wording. Pick: this.
6. **A fact shows whole or leaves.** The facts take two fixed lines. The first holds number, set and game, and the game
   then the set leave whole when they do not fit. The second holds finish, rarity and state, and no chip shrinks. The rule
   covers the Orders card pane and its sheet, not `#/inventory`. Gain: no empty oval and no cut word. At 1440 and 820 all of
   the sample's long facts show. Loss: 28px of height, also for a card with short facts. One line would save it, but would
   drop the set or the rarity. Pick: two lines.
