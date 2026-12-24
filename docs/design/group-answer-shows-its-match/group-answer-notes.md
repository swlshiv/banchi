# Review: the listing before a group answer, and what a refusal says

Mockup: `group-answer.html` in this folder. Designer kind: informed. It opens from disk with no server. Every card,
set, number and place on it is a sample. Each photograph is a drawn stand-in.

Links: `#s=<state>&t=<theme>&w=<1440|820>`. Add `v=new` or `v=today` for one screen alone.

- `group-answer.html#s=three`, `#s=twelve`, `#s=differs`
- `group-answer.html#s=gone`, `#s=unundone`, `#s=stopped`, `#s=sku`

Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`. Sizes: 1440 and 820 wide. The frame heights (900 and
1180) are assumed. Each New notice frame prints how far the parts on screen moved: 0.0px in the frames that were
read (`gone`, `unundone`, `stopped`, `sku` in Light, at both widths).

The CSS rules and the icon paths are the app's own, copied with their comments taken out. The new rules stand first
in the second style block.
The sidebar and the summary band are dashed stand-ins. The word Today labels the branch that this lane starts from.
The words are drawn to satisfy the red cases on this lane's branch.

No item needs the owner. Each one follows the lane brief or a repo rule.

## The group panel (`app/src/ReviewQueue.tsx`, `GroupConfirm`)

1. **The listing under each photograph.** Name, number, condition, set, read from `row.entry.candidates[0]`, the row
   that `answerGroup` sends.
   Gain: each card shows what it will be answered with, next to the number printed on it.
   Loss: a cell is about 60px taller, so fewer cards show at once. The grid still scrolls inside itself, and a card
   below its edge needs a scroll to be read, as its photograph does today.
   Pick: under the photograph, not to its right. A side caption doubles the column width and halves the cards per row.

2. **The finish is the listing's condition string** ("Near Mint Foil"), as `CandidateButton` draws it.
   Gain: no parsing in the browser. Loss: a plain card reads "Near Mint" and not "Normal".

3. **No mark on a listing that differs.**
   Gain: the screen claims nothing it cannot know. A wrong match can share the set and the finish of the others.
   Loss: the person reads each caption. The dashed box on the first caption is the mockup's "New" label, not product.

4. **The place is readable.** `PositionLabel` paints the box, section and card in the page's ink, which is the well's
   own color in Light. In `.review-group-pos` they take `--rv-well-ink` and `--rv-well-ink-strong`. The line wraps
   instead of being cut, and sits at the foot of the cell. Gain: readable in all four themes. Loss: two lines.

5. **"the catalog's only grade"** replaces `catalogue's`.

## Notices (`app/src/ReviewQueue.tsx`, `Tray` and `RefusalNotice`)

6. **The notice lies over what is under the tray.** It sits below the receipt or the skipped notice, so their buttons
   stay in reach. With neither, it sits in the empty slot. It covers "Details" until it is dismissed.
   Departs from: `.review-tray` in `app/src/ReviewQueue.css`, where the notice pushes "Details" down.
   Gain: nothing moves when it appears or clears, and the receipt and its Undo stay where they are.
   Loss: "Details" is covered meanwhile. Below 900, scroll the notice into view, not the tray slot: the slot no
   longer holds it. A screen with no card (`.review-lone`, not drawn here) has no tray: the notice stays in the flow
   above the panel, so it covers no words. The person's own press brings it, and Dismiss removes it.

7. **One rule for the words of a refusal on Review.** The server's sentence, with "Reload the page and pick the card
   again." read as "Reload the queue.", so it names the button under it. Where the sentence names no card, the card's
   place goes in front, as `namesCardPlace` decides today. The server's own sentence stays behind "What the server
   said": `_aim_refusal` in `server/capture_server.py` serves other screens too. Its reply names those closing words in
   `data.remedy`, so the screen keeps no copy of them.
   An Undo's notice shows none of its cards, so "than the one on your screen" reads "now" there. The reply names those
   words in `data.on_screen`.
   Add `card_not_found` to `STALE_CODES`, so the notice has Reload the Queue and the card is not put back.
   Gain: today's words, and one rule covers a press, a group press and an Undo. Loss: after the place, "at that place
   in <box>" says it twice.

8. **The Undo of a group goes past a card it cannot take back.** Add `card_changed` and `card_not_found` to
   `FINAL_UNDO_CODES`.
   Departs from: `undoNow`, which stops at the first of the two.
   One title, one sentence to a line: how many came back, one line for each refusal, then `Not undone: <names>.`
   and "Reload the queue. If one of those answers is wrong and the card is still in Inventory, search for its name
   there and correct it." A sold or retired card gets no correction pointer. Where the Undo stopped, the last line
   also reads "To undo <names>, press Undo." A request with no reply reads "<name> may still be answered."
   Each refusal line starts with its card's name. Where a name holds a comma, semicolons part the list of names.
   The line says only that nothing took the act back, because a card can be gone from the store.
   One card alone gets the same lines. After a close, the last words are "may still be closed" or "may still be
   retired", and the pointer names Bring Back to Review, or Bring this card back. The receipt goes when nothing is
   left to take back.
   Gain: each card is told by its place and its name. Loss: a long list makes a tall notice. It is not capped,
   because each card must be named.
   Pick: search by name, not by the old place, because that place no longer holds the card.

9. **A group receipt with part of it left** reads "Undo stopped", then the place (or "2 cards"), with the info icon
   and its Undo. It replaces "Answered all 3 together".
   Gain: true after a lost connection too, where the card may have been taken back. Loss: it no longer says how many
   were answered. The notice above it keeps today's words.

10. **The listing that is not on file** (`sku_unknown`). Words: "That listing is in no export on this Mac. Nothing was
    written. On Review, open Past Runs, pick the run with the date in the card's run name, open Match, press Fetch
    from TCGplayer, then try again. The card's Details on Inventory name its run." A refused group says it once for all its cards, and names each card
    with its box. It draws Reload the Queue only where a card is also stale, which the reply says in `data.stale`.
    Change the sentence where the server makes it (`_row_for_bind` and `_bind_identity`), so each screen and the group
    refusal lose the number. "What the server said" then holds the code alone.
    Gain: words, and a next step. Loss: the notice has no button for Past Runs, which stays in the header.
    The words name the Match step, because the button is inside it and a matched run keeps it shut
    (`app/src/RunPanel.tsx`). They name the card's run, because a run's fetch may ask only for the sets of its cards
    (`server/pipeline_routes.py` `_scope_for_run`).
