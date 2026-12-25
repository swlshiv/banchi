# Inventory: a moved card says where it is

Mockup: [inventory.html](inventory.html). Designer kind: informed. Every figure on it is a sample.

Deep links: `inventory.html#s=<state>&p=<moment>&t=<theme>&w=<1440|820>`.

| State | `s` | `p` |
|---|---|---|
| Moved record | `moved` | `found`, `reading`, `unread` |
| Moved, then left | `after` | `sold`, `retired`, `gone` |
| Sold on another screen | `refused` | `move`, `retire`, `undo`, `actions` |

Themes (`t`): `light`, `dark`, `abyssal-bloom`, `carnival-midway`. `v=today` shows the screen as the base branch draws it. `m=0` hides the dashed marks.

Each new state was measured against the moment before it, at 1440 and 820 in the light theme: the largest change is 0.0px. The page prints the figure.

No question goes to the owner. The rule that nothing moves unless the person moved it (D313) and the lane brief settle each choice below.

## The moved record's photo pane

1. **The pane says the card moved.** "This card and its photo moved to Spares." A moved record has no photo of its own, so today the `photo === null` branch of `app/src/CardHero.tsx` `PhotoPanel` wins and says that no photo was stored. The builder draws the move before that branch.
   - Gain: nothing reads as lost.
   - Loss: the shared sentence changes on Pricing and Review too.
   - Pick: change the words in `app/src/CardHero.tsx` `noPhotoSentence`, its one home. Say "and its photo" only when the card at the destination has a photo. Where it has none, say "This card moved to Spares." One case in `app/tests/inventory.spec.ts` still asks for "This card moved to another box" and needs the new words.
   - Departs from: `app/src/CardHero.tsx` `noPhotoSentence`.

2. **Show Card takes the place of Add a photo.** `app/src/BoxBrowse.tsx` `ReshootControl` returns nothing for a moved record, as it does for a sold or retired one. Show Card calls `app/src/Inventory.tsx` `showCard`.
   - Gain: the way to the card is where the eye already is, and no photo can be put on an old record.
   - Loss: none.
   - Pick: this.

3. **The row says where.** "Now at Spares, Section 1, Card 42 of 42" and an arrow, in the action slot that a moved row leaves empty (`app/src/Inventory.tsx` `Action`). It reuses `.card-locations-goto` and `app/src/CardLocations.tsx` `RowIdentity`. The new rule is `.card-locations-owner .card-locations-action > .card-locations-goto { align-items: center; }`.
   - Gain: the row answers where the card is, and the slot's height is already held.
   - Loss: the pane and the row both lead to one place.
   - Pick: both, as the brief asks.

4. **No On Hand figure.** Today the head says On Hand 0, which counts the old record and not the card. The head keeps the figures' room and draws nothing, the form `app/src/CardHero.tsx` `CardHeroHead` has for `figuresEmpty`. The new rule `.browse-hero-lead[data-empty]:not(:has(.browse-hero-empty)) { border-top-color: transparent; }` removes a line over blank space at 820.
   - Gain: no false figure.
   - Loss: a blank band in the card head.
   - Pick: blank. The new place's counts belong to the card there, one press away.

5. **Reading and a failed read.** While the read is out, the pane says "This card moved." with Show Card busy. A failed read says "This card moved. Where it is now could not be read." with Try Again. The row claims no place in either. Two rules hold the box: `.browse-absent .absent-photo.is-moved p { min-block-size: 3lh; display: grid; align-content: center; }` and `.browse-absent .absent-photo.is-moved .bn-btn { min-inline-size: 18ch; justify-content: center; }`.
   - Gain: nothing on screen moves when the answer lands.
   - Loss: a short sentence sits in a three-line box.
   - Pick: this.

6. **Moved, then left.** "This card moved to Spares. It was sold there." (or "retired there"), with Show Card, and the row says "Sold from" or "Retired from" with the number struck. When the store says the card was deleted: "This card moved, and was deleted afterwards.", no press, and the row says "Not in any box now". Where the links lead to no card, or run past their cap: "Banchi cannot follow this card's moves from here.", with Search by Name, and the row claims no place.
   - Gain: a card that moved and was sold reads differently from one that only moved.
   - Loss: none. It is the same read.
   - Pick: this. `app/src/Inventory.tsx` `followMoves` says which ending it found, so nothing is said of where a card is that the store does not say.

7. **A card with no name and no SKU.** The panel's note that it is the only copy and gets a SKU later (`app/src/Inventory.tsx` `loneCopy`) is false on a moved record. Hide it there. Not drawn, because it only goes away.

## The sold refusal for a sale made on another screen

8. **The toast names a remedy that is there.** Title "This press did not move Hollow Heron." (or "did not retire"). Body "It is sold. If the sale was a mistake, show the card, then press Bring this card back under Actions." Press: Show Card, as `app/src/Inventory.tsx` `tellWhere` draws it. With no name, the title says "this card".
   - Gain: every step it names is on screen. The menu item is there today (`app/src/BoxBrowse.tsx` `CardOps`).
   - Loss: two presses where a row Undo is one.
   - Pick: this. A sale made elsewhere has no receipt here, and this lane adds no row Undo.
   - A retired card takes the same form, with "retired" and "retirement".
   - A sale that this screen holds the receipt for keeps today's sentence: its row has Undo.
   - Where the order has shipped, Bring this card back refuses and the menu then offers "This card is still here". The toast needs no second sentence.
   - Departs from: `app/src/Inventory.tsx` `report`, which shows the server's sentence.

9. **What the press does besides.** On `card_sold` the Move panel closes, the walk keeps the row (`holdRank`), and Show Card reaches the sold copy even while sold rows are folded. A refused Undo of a move keeps its receipt, so the same Undo works after the sale is taken back.

10. **The sale is checked before the section.** `server/capture_server.py` `do_move_card` and `do_move_cards` find the section slot before `_move_one` checks the card's state, so a sold card can be told that it "stays in" a box (`app/src/Inventory.tsx` `undoNow`). Check the state first. Say "is no longer in" a box only after a read found the card outside it. A card that only slid one place has not left, and a box that cannot be read says so, with Try Again.

## Words only, not drawn

11. **Queued Undo of a move.** The toast "Waits for the sale to save." shows `receipt.place`, where the move had put the card (`app/src/Inventory.tsx` `doUndo`). Give a move receipt no body there.

12. **The old box list.** In `app/src/BoxBrowse.tsx`, the `useChangedElsewhere` call returns early when nothing changed, and the old-list toast stays. A read that worked clears it. Show the deleted-boxes shelf when its own read worked.

13. **A very old reading.** `app/src/cardState.ts` `readingBound` says "Recent, 115 days". The bound is there already: from `app/src/cardState.ts` `STALE_READING_DAYS` on, say the age alone, for example "115 days".

## Critique

DEGRADED: single-context (no sub-agent tool exposed). Both assessments ran one after the other in one context.

Fixed:
- A line over blank space in the card head at 820 (item 4).
- A five-line refusal body with three steps, now two steps.
- Try Again and Show Card had different widths, so the button's edges moved (item 5).

Left as is:
- The detector flags a shimmer and a striped fill. Both are the app's own CSS, copied into the page.
- At 820 a toast covers part of the card head. That is the kit's toast place.
