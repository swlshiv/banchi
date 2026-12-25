# Inventory: name the buyer, and say what was not read or not moved

Mockup: `inventory.html` in this folder. Designer kind: informed. It opens from disk with no server. Every buyer,
card, box, count and number on it is a sample.

Links: `#s=<state>&t=<theme>&w=<1440|820>`. Add `v=new` or `v=today` for one screen alone, `in=sets` for the Sets
view, and `p=` for a later moment.

- `inventory.html#s=wanted` (also `in=sets`)
- `inventory.html#s=unread` (also `in=sets`; moments `p=busy`, `p=read`)
- `inventory.html#s=refused` (moment `p=pick`). Add `c=<code>` for one sentence of items 9 and 10. The codes that
  work are `card_moved`, `card_changed`, `card_not_found`, `card_sold`, `card_retired`, `box_not_found`, `other`,
  `section_gone`, `section_required` and `card_being_read`. Any other code draws the sentence of the moment:
  `card_moved`, or `section_gone` at `p=pick`.
- `inventory.html#s=nomap`

Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`. Sizes: 1440 and 820 wide. The frame heights (900 and
1180) are assumed. Each New frame prints how far the parts on screen moved when the state appeared.

The CSS and the icon paths are the app's own, copied whole. The new rules are in one block in the page, headed "New
rules the builder needs". The sidebar, photograph, neighbor line, position bar, Card Details and set images are
dashed stand-ins.

No item needs the owner.

## The Wanted mark

1. **Which cards wear it.** Every copy still in a box (not sold, retired or moved) of a card that an open order still
   owes. Read `orders[].progress[]` from `GET /orders`: the order is `open`, the line's `closed_at` is null and its
   `outstanding` is above zero. Match by `sku`.
   Do not read `resolution.orders[].lines[].outstanding`. It is what the resolver could not fill
   (`pipeline/orders.py`, `outstanding`), so it is 0 when a copy is on hand, and the mark would still never draw.
   Do not read `picks`: `do_orders` in `server/capture_server.py` sends none.
   Gain: every copy that can fill the order warns before it is sold.
   Loss: with eight copies and one owed, all eight warn.
   Pick: all of them. The app cannot say which copy the order gets. A shipped order draws no mark, because the
   headline counts open orders only (`app/src/orderBuyers.ts`, `openCopiesOwed`, D63).

2. **The buyer.** The pill reads "Wanted" and the buyer's name (D193). The hover title says how many copies the order
   still needs. It links to the order, as today.
   Two buyers: the oldest order's buyer and "+1", with every name in the title. In the walk list and Sets the
   "+1" is its own part, so a cut name never hides it. No buyer name: the order number, in
   mono, as today.
   Departs from: the pill shows the order number (`app/src/CardLocations.tsx`, `card-locations-claim-id`), and hides
   it under 470px. The name now replaces it and shows at every width, in the UI face.
   Gain: the person knows whose card it is. Loss: the order number leaves the pill.
   Pick: the name. The lane asks for the buyer.

3. **A line kept for the mark on each copy row.** Today the line is absent when empty, so a late mark pushes Mark Sold
   down. It is now always there, on Inventory only (`#/orders` and the Fulfiller draw the same list).
   Gain: nothing moves when the orders answer, fail or clear.
   Loss: each copy row is taller at rest by one small control and a gap, more at touch widths.
   Pick: keep the line. Beside Mark Sold, the sentence and Try Again do not fit at 820.

4. **In the walk list.** A small pill in the row's badge place: the cart and the buyer. It is a `span`, because the row
   is a button. A screen reader hears "Wanted by" first. The word is not drawn, because the pane beside it says it
   (house rule `ux-label-once`).
   Gain: the person sees the claim while walking. No row changes height or place.
   Loss: the buyer is cut with an ellipsis, and a long card name is cut sooner.
   Pick: at most 128px. Under 1280 the pill draws the cart and the "+1" alone, because a cut name there says no one
   and cuts the card's name. The buyer stays in the title, for a screen reader, and in the pane.

5. **In By Set.** A pill in the tile's mark line: the cart, "Wanted" and the buyer. It takes the place of "Last copy" or
   "In master set", because a buyer waits.
   Gain: one mark, one fixed line, so no tile moves.
   Loss: a wanted tile does not also say "Last copy". The buyer is often cut.
   Pick: Wanted first. `docs/specs/master-set.md` section 4 says a tile carries "one of three marks". The builder
   rewrites that sentence.
   One read of the orders serves the pane, the walk list and Sets. `InventorySets` takes it from `Inventory`.

## The orders could not be read

6. **List view.** On the walked copy's line: the kit's compact `Notice`, in warn, "Could not read your orders." and
   "Try Again", one line, no taller than the line. Each other copy still in a box wears the warn triangle alone. If the walked copy has left the box, the first copy still in a box takes the
   sentence. The walk list draws no mark.
   Gain: the sentence sits where the mark would, once, and no copy reads as free.
   Loss: the walk list says nothing by itself. The server's own words are not shown, for lack of room.
   Pick: one sentence per view.

7. **Sets view.** The kit `Notice`, in warn, beside the set picker and the toggle, with "Try Again".
   Gain: it uses room that is empty today, so the grid does not move.
   Loss: it is not on the tiles. They keep "Last copy" and "In master set", which can stand on a wanted card.
   Pick: the notice. A triangle on every tile is noise.

8. **The read's life.** While the first read is out, the line is empty. A later read that fails replaces the marks with
   the unread state, so no old claim reads as current. "Try Again" reads the orders only, and turns busy. A good read
   draws the marks. A second failure leaves the same sentence. A return to the window reads the orders too: a changed
   answer waits for "Show it again", and a return read that fails says nothing and leaves the marks (D313).
   Gain: one true state at a time. Loss: a mark that was right a moment ago goes.
   Pick: replace the marks.

## A Move that was refused

9. **A refusal this dialog cannot clear.** The notice takes the place of the intro line and the Box press. Both keep
   their room, unseen, the stack `.browse-unread` uses. The section rows stay, dimmed and
   disabled (`SectionPicker` needs that prop). Move is off. Cancel
   stays. No toast (`app/src/Inventory.tsx`, `moveNow`).

   | Code | Sentence |
   |---|---|
   | `card_sold` | This card is sold. Press Cancel. Undo the sale only if it was a mistake. |
   | `card_retired` | This card is retired. Press Cancel. Undo that only if it is in the box. |
   | `card_moved`, `card_departed` | This card was already moved. Press Cancel, then pick it where it is now. |
   | `card_changed` | This place holds a different card now. Press Cancel, then find it again. |
   | `card_not_found` | That card is gone from this place. Press Cancel, then find it again. |
   | `box_not_found` | That box is gone. Press Cancel, then press Move again. |
   | `demo_read_only` | The server's own sentence, because no further press works in the demo. |
   | `sections_invalid` | That box's sections cannot be read. Press Cancel, then fix that box under Manage. |
   | `cid_required` | This screen did not say which card to move. Press Cancel, then reload the page. |

   The server's sentence and code sit behind "What the server said". It carries a raw store key.
   Gain: the reason is at the press, and the dialog keeps its size.
   Loss: the box picked is hidden while the notice stands.
   Pick: one notice in one place. Keep each sentence no longer than the `card_moved` one, so it holds one line.

10. **A refusal the person can clear.**

    | Code | Sentence | Move |
    |---|---|---|
    | `section_gone` | That section is gone. Choose another, then press Move. | Off until a section is picked |
    | `section_required`, `section_invalid`, `layout_token_required` | Choose a section, then press Move. | Off until a section is picked |
    | `card_being_read` | A paid run holds this card. Press Move once it ends or you release it on Runs. | On |
    | any other 4xx | The store did not move this card. Press Move to try again. | On |

    A section pick clears the notice, and the Box press shows again. The list of sections keeps its height when the
    fresh read has fewer of them, so the dialog does not shrink.
    Gain: the person goes on in the same dialog. Loss: an empty row's height can show under the list.
    Pick: keep the height.

11. **No answer is not a refusal.** A 5xx or a lost connection keeps today's "did not confirm" wording
    (`app/src/server.ts`, `gotNoAnswer`), because the card may have moved. `store_busy` is a 503, so this dialog
    does not draw it.

## Map with no boxes

12. **One sentence and one press**: the kit `EmptyState` with the box mark, the title "No boxes yet, so capture a card
    to make one." and no body, and "Capture a Card" to `#/capture`. No mode bar and no Layout button. It draws only
    when the read answered with no box. A failed read keeps "Try Again".
    Gain: it says what is missing and what fills it, in one sentence.
    Loss: the List view's empty block says it in two lines and writes its button "Capture a card", so the two views
    differ until that block takes these words.
    Pick: one sentence, and a Title Case button (`docs/DESIGN.md` R5).

## For the builder

13. `CopyClaim` needs the buyer. `CardLocations` needs a way to draw the unread state and its press.
    `SectionPicker` needs a way to be disabled. The red cases for these states are on this branch in
    `app/tests/inventory.spec.ts`, and the sentences above use the words they look for.
    If a price read and the orders read both fail in Sets, one notice beside the picker names both, and its Try Again
    reads both: two notices are taller than the room there. This mockup does not draw that case.
