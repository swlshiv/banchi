# Orders with its walk, directed 8

Page: `orders-head-directed-8.html`. States: `#s=first|several|mid|sold|missing|short|done|filter|narrow|add|standdown|manage`, each with `&t=dark` (Abyssal Bloom) or `&t=light`.

**The idea.** One Orders screen. Start Walk turns the same screen into one flip through each section: the card in the hand, the cards at its two sides, who gets it, and one key that takes it and goes on.

**What it gives up.** The walk shows one card, not a table of all of them. The buyer list leaves the screen while you walk (a press on the buyer count brings it back). The section track shows size and progress, not a figure per section.

**Folds at 820.** Left column 264 px, the act panel goes under the three cards, the card column lies flat, the section track and the list pictures go away, the four figures take their own line.

## Choices

1. **One flip per section, in card number order.** Gain: the hand never goes back. Loss: the card with the most copies is not first. Departs from: `pipeline/walkplan.py` `plan` (card order inside a section; section order is kept). Owner grant: yes.
2. **One Mark Sold for the card in the hand** while walking, on Space. Each copy still has its own when not walking (keys 1 to 9). Gain: no aim. Loss: a later card cannot be marked first without a step to it. Owner grant: yes.
3. **Not Here on X.** It writes nothing to stock. The walk takes another copy (same section, else a later one), or the buyer goes without. Undo is Found It. Gain: the walk never stops. Loss: the missing card is not recorded anywhere. New to `app/src/OrdersWalkPane.tsx`. Owner grant: yes.
4. **Each copy goes to the oldest order first.** Gain: no question at the box. Loss: a newer buyer cannot be served first from the walk.
5. **Rulers in ink, Back and Front at the ends of the two strips.** The one press colour stays for presses. Departs from: D310, the card ruler ticks (accent chip, words under the card ruler). Owner grant: yes.
6. **Tools open joined to their press** (Add Orders, Filter, Manage) and push or cover the page, never from the side. Departs from: the sheet that `app/src/Orders.tsx` opens for Add Orders.
7. **No fold or hide-picked controls.** A taken row dims with a check and the list scrolls itself. Departs from: `app/src/OrdersWalkPane.tsx` Hide picked.
8. **Stand Down Old Orders** sits under Add Orders, counts only orders with nothing sold, with Undo. Keeps `app/src/Orders.tsx` `ReconcileBacklogPanel` (its `pool`).
9. **Mark Sold and Undo keep the app's parts.** `app/src/CardLocations.tsx` `MarkSoldButton`.
10. **Captions and sentences in sentence case, labels and presses in Title Case** (`docs/DESIGN.md` copy rules).

## Least sure of

- The order in choice 1.
- The section track with no figures: the counts are in the list and on hover.
- Choice 3 moving to another copy by itself.

## Not drawn

The plain Dark and Carnival Midway themes, and a phone. The page stands on made-up buyers. Some pictures are of another copy of the same print. Fetch, Shipping and Cards to Pull answer with a short message.
