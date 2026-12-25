# Inventory: an old Undo

Mockup: `inventory.html`. Sizes 1440 by 900 and 820 by 1180 (the heights are assumed). Themes
`light`, `dark`, `abyssal-bloom`, `carnival-midway`. No figure on the page is real. The critique of
this lane's pages is in `manage-box-notes.md`.

## Deep links

`inventory.html#s=<state>&p=<moment>&v=<show>&w=<width>&t=<theme>`

- `s`: `undo` (the sale receipt, a row's Undo and the U key), `menu` (Bring this card back).
- `p`: `held`, `fresh`, `rest`. `v`: `both`, `new`, `today`. `bare=1` draws one frame at 1 to 1.

Examples: `inventory.html#s=undo&p=held`, `inventory.html#s=menu&p=held&t=abyssal-bloom&w=820`.

## Choices

The brief asks for one version per state, so no item has an option to hide.

1. **A refused Undo is a refusal toast where the receipt stood.** Title "The card was not put
   back". Body: the card's name and place, then "It was sold again in another window, and that sale
   stands." Press: "Show It Again". It has no clock. Departs from: `app/src/Inventory.tsx`
   `undoNow`, where today the old Undo reverses the newer sale and reads "Sale undone". Gain: the
   sale that another window made stays. The body names the card, so it reads true after the walk
   has moved on. Loss: four lines of body at the kit's toast width. Pick: the toast.
2. **The spent receipt goes, and the row keeps its button slot empty.** The refusal is final
   (`app/src/server.ts` `isFinalUndoRefusal`), so no Undo is offered again. Gain: nothing on the
   row moves. Loss: an empty slot until the walk is drawn again. Pick: keep the slot.
3. **Show It Again reads the store and stands the walk on that card.** It uses the walk's own
   `goToCard`. Gain: the person sees the card as it is now, with no search. Loss: it moves the
   walk, which the person asked for by pressing. Pick: move to the card.
4. **In the card menu, the refusal is a `Notice` at the end of the menu.** Title "The card was not
   put back.", the same body sentence, and "Show It Again", which closes the menu. "Bring this card
   back" is disabled while it stands, because pressing it again can only be refused. The menu draws
   its trouble this way today (`app/src/BoxBrowse.tsx`). Gain: the answer is at the press, and
   nothing on the screen behind the menu moves. Loss: the menu grows downward, and the kit's notice
   puts its icon on its own line at this width. Pick: in the menu.
5. **The server names the sale by the card's `state_at`** (the brief). The sentence has one home
   with the box refusals, `app/src/server.ts`.

## Not drawn

- **Cards to Pull** (`app/src/Fulfillment.tsx` `unsell`). Its undo is refused by the same check.
  The brief names three screens, so it is not drawn. Suggested words, with no server text, as
  `failureWords` writes them there: "This card was sold again, so it was not put back."
- **The price tick** (`server/send_routes.py` `_refuse_past_cap`). A send must refuse a row whose
  tick was taken off. `app/src/SendCard.tsx` already draws both shapes, so no new one is needed:
  `SuggestionNotes` for one row ("<name> was left out. Its tick was taken off since you loaded this
  list. Check it in your list and send again.") and `refusalTitle` when nothing is left ("A tick on
  this list was taken off since you loaded it, so nothing was sent. Reload the list."). The words
  name no window, because this window can take a tick off while a send runs. A press refused for
  another reason draws `SuggestionNotes` under the refusal, for the rows it had already left out.
  The reply's `left_out` rows carry a reason field to choose the words.
