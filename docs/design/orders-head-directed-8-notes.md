# Orders with its walk, directed 8

Designer kind: directed. Direction: finish the page that stands, keep its idea.

Page: `orders-head-directed-8.html`. States: `#s=first|several|mid|sold|missing|short|done|filter|narrow|add|standdown|manage`, each with `&t=dark` (Abyssal Bloom), `&t=light`, `&t=plain` or `&t=carnival`. Every buyer is invented.

**The idea.** One Orders screen. Start Walk turns it into one flip through each section: the card in the hand, the cards at its two sides, who gets it, and one key that takes it and goes on.

**What it gives up.** The walk shows one copy of each card it takes, not a table. The buyer list is folded away while you walk. The section track shows size and progress, not a figure per section.

**At 820.** The press panel goes under the three cards, the card lies flat and low over its copies, and the figures take their own line.

## Choices

Each one is the pick.

1. **One flip per section, in card number order.** Gain: the hand never goes back. Loss: the card with the most copies is not first. Departs from: `pipeline/walkplan.py` `plan`. Owner grant: yes.
2. **The walk shows the one copy it takes.** Gain: no choice at the box. Loss: the other copies are one Stop Walk away. Departs from: every copy shown (D279). Owner grant: yes.
3. **One Mark Sold on every copy.** Space in the walk, 1 to 9 outside it. A sale moves no row and changes no key. Live stays as it was read (D100).
4. **Not Here on X** writes nothing to stock. The walk takes another copy, or the buyer goes without. Found It takes it back. Gain: the walk never stops. Loss: the missing card is recorded nowhere. Owner grant: yes.
5. **Each copy goes to the oldest order first.** Gain: no question at the box. Loss: a newer buyer cannot be served first.
6. **Rulers in ink, Back and Front at the ends.** Departs from: D310 ruler ticks. Owner grant: yes.
7. **The screen moves on after a buyer's last copy.** The number keys wait 1.2 seconds, caps faint, so a second press sells nothing of the next buyer's. Departs from: UX-197 (a finished buyer stays put) and D057 (one press sells). Owner grant: yes.
8. **A number key sells only a copy whose row is in view.** Otherwise it brings the row into view and sells nothing. Under the large photo no key sells. Gain: nothing sells unseen. Loss: a second press. Departs from: D057. Owner grant: yes.
9. **Spare room takes the copies elsewhere**, under an Elsewhere head. "N More Elsewhere" counts the rest. Gain: no blank half. Loss: a far copy stands close to a near one.
10. **The three cards alone set the walk's height**, so Space and the ruler hold still. A long envelope list folds to "+N More". Loss: fewer names show.
11. **Buyers opens under the walk list.** A search or filter that hides the chosen buyer shows the first one left; with no match there is no buyer card.
12. **A finished envelope shows its cards as large as they fit**; a finished walk gives one row per buyer. Loss: the finished walk scrolls.
13. **A trimmed photo is named**: Photo of Another Copy or Trimmed Photo.
14. **Tools open joined to their press**, and a taken walk row dims with a check, with no hide-picked control. Departs from: the Add Orders sheet in `app/src/Orders.tsx` and `app/src/OrdersWalkPane.tsx`.

## Least sure of

- Choice 7: the 1.2 seconds. The other way is that the first number after a move-on only arms.
- Choice 9: an Elsewhere copy looks like a near one; only its head and box differ.
- The section track with no figures: the counts are in the list and on hover.

## Not drawn

A phone. A sale the server refuses. Fetch, Shipping and Cards to Pull answer with a short message. The lists of scrap and trimmed photos were made by eye.
