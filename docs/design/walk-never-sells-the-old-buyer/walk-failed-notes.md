# Orders walk: the plan could not be read

Mockup: `walk-failed.html` in this folder. Designer kind: informed. It opens from disk with no network.
Deep links take `#s=<state>&o=<both|new|today>&w=<1440|820|820list>&t=<light|dark|abyssal-bloom|carnival-midway>`, plus `tags=off`.
States: `loaded`, `held`, `failed`, `missing`, `retry`, `cleared`, `switch`, `first`. `820` is the walk. `820list` is the same width with the buyer list open.
`o=both` shows Today beside New. In state `failed`, a press on Try Again runs through `retry` to `cleared`.
The sizes come from the brief: `layout.py devices` answers "unknown" for this repo.
Every buyer, card, order number, box and price is made up. The card pane is a simplified stand-in. The strip, the walk list
and the notices use main's own classes and stylesheets.

There is one version of each state. No item needs a grant.

1. **The pane says it could not read, with Try Again.** A warn `Notice` at the top of an empty card panel. The title is the walk list's
   own: "Could not read where the copies are". The press is "Try Again". The server's message and code sit behind "What the server said".
   Gain: the person sees why there is no card, where the card was, and one press reads again. Loss: the same title is on the screen
   twice, in the list and in the pane. Pick: this. `FailureNotice` is not used, because it drops the press for a refusal. `Retry` is not
   used, because its danger tone would sit beside the list's warn tone.
   Departs from: `app/src/Orders.tsx` `OrderPickPane`, which has no failure check and draws the last buyer's card.
2. **The card panel keeps its height.** The panel is as tall as the card panel it replaces. The arrows row keeps its place and is not
   drawn. Gain: nothing below or beside it moves. Loss: a large empty panel under the notice at 1440. Pick: this.
   Measure the height before the swap, as `app/src/OrdersMissing.tsx` `HoldWalkHeight` does. Do not keep the old card hidden in the page,
   because its presses would stay there. A first read that fails has no earlier panel (state `first`). It takes the rule of
   `.orders-cardcol .browse-band`: `min(720px, max(520px, calc(100dvh - 280px)))`. That is the band without the card's head, so the
   panel grows when the first card lands. The head's height is unknown until a card is read.
3. **The strip keeps its box and draws no picture.** The bar is painted only when it has "N not in boxes" to say. That count comes from
   the order, not from the plan. Gain: the panel stays where it was, and nothing in the strip can be pressed. Loss: with no count, the
   strip is a blank gap. Pick: this. The box holds one hidden `.bn-thumb-md` drawn as a block, so no height is typed. It does not
   take the class `.orders-strip-card`, which is a card to press. A first
   read that fails follows today's rule: a strip only for the count.
4. **The walk column keeps its height too.** It takes the screen's held rule, `.orders-walk[data-held]`, at the height of the frame before,
   and the same height as a `min-height`. Gain: the buyer list under it stays under the pointer, whatever the failed list holds. Loss:
   blank space under the list's notice, and a long "Not in Boxes" group scrolls inside the column. Pick: this. While walking at 820
   the screen's own rule sets the held height to `auto`, so the `min-height` is what holds there.
5. **The Fold button holds its place and is not drawn.** Gain: the screen never says "Fold 0 Sections", which a failed first read says
   today. Loss: none seen. Pick: this.
6. **The list's notice does not change.** Gain: the words the list uses today stay its words. Loss: it says "Pick a buyer again, or
   reload the page." beside a Try Again button. Both work. Pick: this, because the lane changes the pane and the strip.
7. **Missing cards stay in the walk list.** While the read has failed, they stay in the list's last group and do not move into the pane.
   Gain: they do not jump into the pane and back out when Try Again works. Loss: the pane does not show them large. Pick: this.
   `app/src/Orders.tsx` `missingInPane` needs `walk.failure === null`.
8. **Try Again keeps the failed frame until the answer lands.** The button shows the kit's busy ring at the same width. The list keeps
   its notice and does not turn into loading rows. Gain: one change on screen, when there is an answer. Loss: the title still says the
   read failed while the next read is out. Pick: this.
   Departs from: `app/src/OrdersWalkPane.tsx` `useOrderWalk`, whose read clears `failure` when it starts.
9. **Another buyer after a failure holds the failed frame, dimmed.** It is dead until the new answer lands, as the old frame is today.
   Gain: no blank flash between two buyers. Loss: none seen. Pick: this.
   Departs from: `useOrderWalk`, whose `held` is true only while a plan is drawn.
10. **A read that works may change sizes, and so may a failed first read.** Neither is held.
    A read that works (state `cleared`) draws the new buyer's own list, as any buyer press does today. In the sample at 1440 the walk
    column goes from 495px to 384px and the buyer list rises 111px. Holding the height would leave a blank gap under a good list.
    A failed first read (state `first`) draws a panel where the pane was empty. At 820 while walking, the pane sits above the walk
    list, so the list moves down 620px. A first read that works moves it further today. Gain: a good list has no gap, and the pane
    can speak. Loss: these two changes of size. Pick: this.
11. **The walk line loses its "next:" place.** With no plan there is no next card. Today it gives the last buyer's place under the new
    buyer's name (state `failed`, `w=820`). Pick: this.

## For the builder

- After a failed read, `rows` and `sections` are empty for this selection. `useWalkKeys` then does nothing, so 1 to 9 and the arrows are dead.
- A failed re-read for the same buyer keeps the cards, as today. Nothing new is drawn for it.
- `onSell` refusing a plan read for another selection draws nothing new. No press on the screen can reach it.
- The focus re-read in `useOrderWalk` only sets the plan. When it works after a failure, it must also clear `failure`.
- Keep Undo working. `queueReversal` reads the card's name from the plan's takes. If the plan is emptied, check that U and the toast's
  Undo still reverse the last sale.
- A busy Try Again is disabled, so it loses focus. If focus was on Try Again, move it to the walk column, the skip link's landing, when
  the frame clears, with `preventScroll`. Do not move focus otherwise.
- `HoldWalkHeight`'s `componentDidUpdate` deletes `data-held` on every update where no card arrived by a sale. An attribute set beside
  it is wiped. Give that component a second reason to hold: the read failed.
- Pass the label "Try Again" (Title Case). The kit's `Retry` default is "Try again".
- The mockup adds no stylesheet rule to the screen: a measured height, and `visibility: hidden` on the placeholder thumb, the arrows
  row and the Fold button.
- Under 560px of column the pane is not drawn, so the list's notice has no press there. Phone widths are not drawn here.
