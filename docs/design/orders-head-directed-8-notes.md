# Orders with its walk, directed 8

Designer kind: directed. Direction: finish the page that stands, keep its idea.

Page: `orders-head-directed-8.html`. States: `#s=first|several|mid|sold|missing|short|done|filter|narrow|add|standdown|manage`, each with `&t=dark` (Abyssal Bloom) or `&t=light`.

**The idea.** One Orders screen. Start Walk turns it into one flip through each section: the card in the hand, the cards at its two sides, who gets it, and one key that takes it and goes on.

**What it gives up.** The walk shows one card, not a table of all of them. The buyer list leaves the screen while you walk. The section track shows size and progress, not a figure per section.

**Folds.** Under 1200 px the column narrows, the track goes and the envelope rows stack. At 820 the act panel goes under the three cards, the card lies flat over its copies, and the figures take their own line.

## Choices

1. **One flip per section, in card number order.** Gain: the hand never goes back. Loss: the card with the most copies is not first. Departs from: `pipeline/walkplan.py` `plan`. Owner grant: yes.
2. **One Mark Sold for the card in the hand**, on Space. Out of the walk each copy has its own (keys 1 to 9); the copy the walk takes is filled, the spares are tinted. Gain: no aim. Loss: the two tones must be learned. Owner grant: yes.
3. **Not Here on X.** It writes nothing to stock. The walk takes another copy, or the buyer goes without and the card counts as not in boxes. A press on the crossed row brings Found It back. Gain: the walk never stops. Loss: the missing card is recorded nowhere. Owner grant: yes.
4. **Each copy goes to the oldest order first**, and one card stands in one stop only. Gain: no question at the box. Loss: a newer buyer cannot be served first.
5. **Rulers in ink, Back and Front at the two ends.** Departs from: D310 card ruler ticks. Owner grant: yes.
6. **The screen moves on after a buyer's last copy or a stand-down.** Undo stays on a strip in the same place. Gain: no blank, no extra press. Loss: the row the hand was on is left. Departs from: UX-197, a finished buyer stays put (the finished set in `app/src/Orders.tsx`). The other way is drawn: press that buyer and their envelope stands. Pick: move on. Owner grant: yes.
7. **A finished envelope shows its cards large and named**; a finished walk gives one row per buyer. Gain: check the envelope by eye. Loss: the last view scrolls.
8. **Tools open joined to their press**, never from the side. Departs from: the Add Orders sheet in `app/src/Orders.tsx`.
9. **No hide-picked control.** A taken row dims with a check and the list scrolls itself. Departs from: `app/src/OrdersWalkPane.tsx`.
10. **Stand Down Old Orders** sits under Add Orders, with Undo, and the walk is planned again after it. Keeps `app/src/Orders.tsx` `ReconcileBacklogPanel`.

## Least sure of

- Choice 6.
- The two tones in choice 2.
- The section track with no figures: the counts are in the list and on hover.

## Not drawn

Plain Dark, Carnival Midway and a phone. Buyers are made up, and some pictures are of another copy of the same print. Fetch, Shipping and Cards to Pull answer with a short message.
