# Cards to Pull: how many to pull, a second sale that waits, and a failed sale

Mockup: `fulfillment.html` in this folder. Designer kind: informed. It opens from disk. It builds on the branch
`fulfiller-sells-for-an-order`, so "Today" on the page means that branch.

## Deep links

- `#s=count` each owed card says how many to pull, after one sale, and on a card held with only a refusal.
- `#s=waits` a second sale waits, on a card view and on the list.
- `#s=failed` the first sale fails, on the receipt and on its own card.
- `#s=after` the second sale saves while the failed one is unread.
- `&t=light`, `&t=dark`, `&t=abyssal-bloom`, `&t=carnival-midway` pick the theme.
- `&v=screen` draws the New screen alone, with the receipt where the device puts it. `&v=screen&to=action`
  scrolls to the sale button, for 820.

The page prints under a frame how far any marked part moved between states. It reads 0px on the card view and on
the list.

## Choices

No item needs an owner grant. There is one version of each state.

1. **The count is in the owed card's own heading: "2 of Tidepool Newt".** D279 (pick a count) words it. It shows
   for one copy too. The figure is heavy and "of" is light, as `.ff-place-num` over `.ff-place-key`. A card with
   no name reads "2 of a card with no name yet".
   - Gain: the number is beside the name she matches. No new line, and it is there from the first paint.
   - Loss: the heading is longer, so a long name can take a second line.
   - Pick: the heading. Only `.ff-owed-card` passes the figure to `app/src/CardLocations.tsx` `FulfillerCard`.
     A search result has none.

2. **The figure is never older than the copies under it.** It falls in the same render that the sold copy leaves.
   A card held with only a refusal draws no figure.
   - Gain: it never says "2 of" when one is already in her hand, or "1 of" over "no longer needed".
   - Loss: `app/src/Fulfillment.tsx` `noteOwed` sets what each order owes, and not `wanted`, so the builder
     must take this screen's own sale out of the figure until the next read.
   - Pick: as drawn.

3. **A waiting sale takes the queued mark and one line under the button.** D329 (a press that must wait says so).
   The words are "Waits for the other sale to save." Behind an undo they are "Waits for the undo to save."
   `app/src/writeLine.ts` `sayQueued` makes both. "Other" follows `app/src/Fulfillment.tsx` `wordsFor`.
   - Gain: the same mark and words as a queued Undo. They fit the room the sale cell already keeps.
   - Loss: in the 250px column of a copy at 1440 the words take two lines. On a card opened before the orders
     were read, the order line under them can make the cell taller, downward. Unmeasured.
   - Pick: as drawn. `app/src/PullConfirm.tsx` `PullConfirm` needs the queued face that
     `app/src/kit/index.tsx` `Button` has: `data-busy="queued"`, the mark, and no press.

4. **The sale that is out shows no new sign, as today.** Only a waiting sale is marked.
   - Gain: a quick sale does not flash on every press.
   - Loss: a long first sale shows only the press dip. When the waiting sale goes out, its mark goes and the
     button looks at rest. A second press on either does nothing.
   - Pick: as today. The other way is the kit's busy ring, which the Pulled today Undo uses.

5. **A copy keeps "Pulled." and "Mark it sold" from the sale press until its answer.**
   Departs from: `app/src/Fulfillment.tsx` `faceOf`, where one `pulledKey` holds the only pulled copy.
   - Gain: no card flips back to Pull by itself while its sale waits or is out.
   - Loss: a list can show more than one blue button. Only the newest takes a press.
   - Pick: keep the face.

6. **A failed sale's words on the receipt name the card.** The card's own cell keeps today's words. The
   sentences for the receipt are:
   - "The store did not confirm the sale of Moss Wren. If that card is still listed, mark it sold again."
   - "Nothing was saved for Moss Wren. If that card is still listed, mark it sold again."
   - "The list has changed since it was opened. If Moss Wren is still on Cards to Pull, press Pull. If not, put
     that card back where you found it." With a search open: "Clear the search to see if Moss Wren is still
     needed. If not, put that card back where you found it."
   - "Moss Wren is no longer for sale. Put that card back where you found it."
   - "Moss Wren is no longer needed for this order. Put that card back where you found it."
   - Gain: "mark it sold again" cannot be read as the button of the card that is open.
   - Loss: the receipt says the name twice.
   - Pick: name it. A card with no name is "the card at" its place (`app/src/Fulfillment.tsx` `named`).

7. **A failed sale stays said when the next sale saves.** The new receipt carries it, in the refusal box, on its
   own row under the whole receipt. It uses the words of `app/src/Fulfillment.tsx` `alsoUnconfirmed`, with the
   place. For the other failures it names the card and its place the same way. An "Already sold." receipt also stays
   said under a newer receipt until he closes it, and the cards somebody else sold share one box.
   - Gain: the lost sale is not wiped by the next success. Undo stays beside the card it takes back.
   - Loss: a taller sheet, and one press on the X closes both.
   - Pick: as drawn.
   - Builder: two places wipe it today. `runSell` clears `trouble` when the waiting sale starts, which also
     clears words on another card's cell. `remember` drops a receipt with no row under a newer one.

## For the builder

- `doSell` refuses only a press on a card whose sale is out or waiting. `busyKey` is one value, so the waiting
  state needs its own key per card. More than one sale can wait.
- `drop` already clears only the marks of the card that sold.
- A reload loses a waiting sale, which was never sent. Keep the waiting cards in the sitting, and say "Not sold."
  with "Nothing was saved for" the card, on the receipt drawn in state 7.
- Correct the B23 paragraph of `docs/DESIGN.md`: the badge numbers the copies, and the heading says the count.

## Not drawn

The brief's draw list names three states. These two use the drawn receipt with no new look.

- A refused `U` for an older sale: raise its receipt to the sheet when its row cannot be seen.
  `app/src/Fulfillment.tsx` `runUndo` asks only that the row exists.
- "Already sold" after his own lost press: this branch already says "Your press may have saved it, or somebody
  else sold it." with no Undo (`unprovenSale`). The lane asks for an Undo when the sale is this device's own. A
  lost answer does not prove that, and an Undo could take back another person's sale. Keep no Undo until the
  device can prove it.
