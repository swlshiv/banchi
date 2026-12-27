# D27 — Session state is device-local

**The capture screen's scratch state may live in `sessionStorage`.** `CLAUDE.md`'s ban on browser storage is about inventory. D13 puts one truth on the Mac, so two devices cannot disagree about where a card is. That rule never covered the capture screen's scratch state.

Box number, set hint, finish claim, rarity claim and the in-flight `capture_id` are device-local. They mean nothing anywhere else. They were `useState`, so a reload lost all of them. The in-flight id matters most. A reload during a halt makes a lost-response ambiguity permanently unresolvable. D10's high-water mark then hands the burned position to the next physical card.

**Session state is `sessionStorage`, never `localStorage`.** The permitted keys are named below, so a lint rule can enforce the boundary. Session scope is the point. A new tab is a new session, and nothing about a shift survives closing the browser.

### The roster

The whole set, as the app spells it:

```
banchi.session.captureId  banchi.run-scope  banchi.session.homeDeck  banchi.session.fulfiller  banchi.session.pendingDivider
```

`app/src/CaptureScreen.tsx`'s `SESSION_KEYS` declares the first and the last. `app/src/runHandoff.ts` declares the second. `app/src/Home.tsx` declares the third. `app/src/Fulfillment.tsx` declares the fourth. `make docs-audit`'s `storage keys` row holds this fence against the keys the app writes, in both directions. `check_storage_keys` reconciles the fence against every `sessionStorage` key under `app/src`. It reads the fence only. The argument for keeping `captureId` session-scoped is in the comment above `SESSION_KEYS`. Prose around it is not checked.

### Settings that left this carve-out

D142 moved six capture settings (`box`, `setHint`, `finish`, `game`, `rarityClaim`, `product`) into `app/src/deviceMemory.ts`'s `banchi.capture.setup`. A shift ends when the operator stops feeding cards, not when a tab closes. Those settings persist across tabs.

### Key naming

Every browser-storage key this app writes is `banchi.*`. There is no frozen set to remember. The `pkmnscan.` prefix was not kept. D94 covers a storage key like every other name. Old values are abandoned in place. No migration runs and no read-time fallback exists, because a fallback read can never safely be deleted afterwards. Removing it strands any browser that has not opened the app since.

Cost of the rename: two `localStorage` keys were lost on the rig (the remembered 4K capture card and the quarter turn). Seven `sessionStorage` keys were lost too, but only in a tab left open across a deploy. The exception is `captureId`. A capture in flight when the new build loads could burn a position. D10's high-water mark would then hand that position to the next card. `run-scope` is the cheapest of the ten. Reading nothing is its safe answer. Its purpose is to stop a press paying for more than the operator ticked.

### A handoff, not a memory

`banchi.run-scope` carries a box and the cards ticked in it from `#/inventory` to `#/runs` (D39). The pipeline has a route of its own. The one mass-select in the product does not. It qualifies on this entry's own test: device-local, meaningless elsewhere, and not a fact about where a card is. It is `sessionStorage` because a tick list that outlived the browser would filter a spend button that nobody alive remembers setting.

It differs from the other keys in what a reload means. Those exist so a reload does not lose the shift. This one exists so a reload does not silently widen what the next press pays for. It is cleared deliberately on three routes rather than expiring: the operator's control, picking a box, and arriving from `#/inventory` with nothing ticked. `app/src/runHandoff.ts` is the one module that reads or writes it.

### The Home deck

`banchi.session.homeDeck` records that the deck's full entry already played in this sitting, so a reload inside the sitting does not replay it (`docs/specs/motion.md`, P3). It names no card, box or position. A new sitting should play the deck again, which is why it is session scope and not device scope.

### The Fulfiller's sitting

`banchi.session.fulfiller` holds the Fulfiller's undo list and every sale that is being written or got no answer, so a reload loses none. It also holds which card in hand this tab pulled. A sale is stored before its request is sent and dropped when the server answers it. A sale with no answer stays, one for each card. The next inventory read says whether each card left, after a reload too. A sold card then has a receipt and no Undo, because nothing records whose press sold it. One receipt names every card that one read finds sold. A later answer drops an unanswered sale only when it says that the card was saved, already sold or retired. A read that shows a card still on hand drops its stored sale, and after a reload the second such read does. A sale in the undo list keeps the place it was sold from, so its receipt can name the place and its Undo can aim. It keeps the order number and no buyer name. A new tab starts with an empty sitting.

### The card in the Fulfiller's hand

A card he pulled and has not marked sold is not session state. It is in his hand until he sells it or puts it back, whatever happens to the tab. `banchi.fulfiller.hand` in `localStorage` (`app/src/deviceMemory.ts`) holds the one hand of the device, so a closed tab, a closed browser and a second tab all have it. An iPad asks nothing before it closes a page, so a leave warning protects nothing there. It holds the card as it was pulled, without the buyer's name, its photo name, the time of the pull and what drew it. It is read against each inventory read, so the store still decides where a card is (D13). The card is found by its own name (D172), and the hand follows it to another slot or box, as after a delete ahead of it (D10). A copy sold or retired elsewhere, or gone from the store, leaves the hand, and the screen says so. A card pulled for an order that no open order wants now offers Put It Back in place of the sale. A tab puts back by browsing only a card it pulled itself. A Pull that takes any other card out of the hand names that card. A hand pulled on an earlier day says when. On the way back, a card that no list and no search on screen draws opens on its own page, unless he has opened a card or typed a search first.

`useCamera.ts` argues this carve-out informally for the device id and the rotation chip. This entry generalizes that and makes it checkable.

### The pending divider

`banchi.session.pendingDivider` holds the divider that `U` still takes back: its box, its key, its time and the pick before it. Without it, `U` after a reload deletes the newest card and its photo in place of the empty divider. It is session scope because an undo belongs to the sitting that did the act.

**Trigger mode is not covered.** D19 keeps arming an act. An armed machine that survives a reload is the automatic behavior that entry refuses.
