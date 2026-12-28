# Orders with its walk, directed 8

Designer kind: directed. Direction: finish the page that stands, keep its idea.

Page: `orders-head-directed-8.html`. States: `#s=first|several|mid|sold|missing|short|done|filter|narrow|add|standdown|manage|refused|refusedcopy`, each with `&t=dark` (Abyssal Bloom), `&t=light`, `&t=plain` or `&t=carnival`. Every buyer is invented.

**The idea.** One Orders screen. Start Walk turns it into one flip through each section: the card in the hand, the cards at its two sides, who gets it, and one key that takes it and goes on.

**What it gives up.** The walk shows one copy of each card it takes, not a table. The buyer list is folded away while you walk. The section track shows size and progress, not a figure per section.

**At 820.** The press panel goes under the three cards, the card lies flat over its copies, and the figures take their own line.

## Choices

Each one is the pick.

1. **One flip per section, in card number order.** Gain: the hand never goes back. Loss: the card with the most copies is not first. Departs from: `pipeline/walkplan.py` `plan`. Owner grant: yes.
2. **The walk shows the one copy it takes.** Gain: no choice at the box. Loss: the other copies are one Stop Walk away. Departs from: every copy shown (D279). Owner grant: yes.
3. **One Mark Sold on every copy.** Space in the walk, 1 to 9 outside it. A sale moves no row and changes no key. Live stays as it was read (D100).
4. **Not Here on X** writes nothing to stock. The walk takes another copy, or the buyer goes without, under Not at Its Place. Found It takes it back. The turn words then count from the card in view: This Card when it is the one to take. Loss: the missing card is recorded nowhere. Owner grant: yes.
5. **Each copy goes to the oldest order first.** Gain: no question at the box. Loss: a newer buyer cannot be served first. Departs from: no order claims a copy (D212). Owner grant: yes.
6. **Rulers in ink, Back and Front at the ends.** Departs from: D310 ruler ticks. Owner grant: yes.
7. **The screen moves on after a buyer's last copy.** The number keys wait 1.2 seconds, caps faint. Departs from: UX-197 (a finished buyer stays put) and D057 (one press sells). Owner grant: yes.
8. **A number key sells only a copy whose row is in view.** Otherwise it brings the row into view. Under the large photo no key sells. Departs from: D057. Owner grant: yes.
9. **Spare room is used.** Copies elsewhere fill it. A card with one or two copies draws each between its two neighbors, large, with a taller ruler; a single copy takes the walk's wide press. Loss: the row changes size from card to card.
10. **A sold row of the walk closes up** (D132). The newest one stays with its Undo. Loss: the list is no record of the walk; the envelope is.
11. **Every figure counts the same buyers:** those listed, narrowed to the ticked ones. A search with no match reads 0 and keeps the chosen buyer's card. The walk's bar names one ticked buyer and never counts several.
12. **A refused sale is said at the press:** Not Marked Sold, why, and the same press again.
13. **A finished envelope shows its cards as large as they fit.** A finished walk gives one row per buyer and says All Picked. Loss: the finished walk scrolls.
14. **Twin prints are told apart** in every list, envelope and neighbor. A trimmed photo or another copy's photo is named.
15. **Tools open joined to their press;** F, A, C and M press Filter, Add Orders, Cards to Pull and Manage. Departs from: the Add Orders sheet in `app/src/Orders.tsx`.

## Least sure of

- Choice 7: the 1.2 seconds. The other way is that the first number after a move-on only arms.
- Choice 9: the large three cards repeat the card's photo beside the big one.
- Choice 11: zeros in the head while a search matches nobody.

## Not drawn

A phone. Fetch, Shipping and Cards to Pull answer with a short message. The lists of scrap and trimmed photos were made by eye.
