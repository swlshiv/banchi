# Shipping tells the truth: the new states

Mockup: `shipping.html` in this folder. Designer kind: informed. Deep links take `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, with `v=today|new|both` and `m=off` to hide the "New" marks.
States: `loaded`, `canceled`, `shipped`, `partial`, `allcanceled`, `expired`, `gone`, `notmac`. `#check=1` compares the box of every card, lane head, row and file button against `loaded` at the window's width.
Sizes: 1440 and 820 by the window's width, and 390 for `notmac`. The phone's top and tab bars are not drawn. Every name, order number and figure is a sample.
The `PROPOSED` block in the mockup's CSS is the only new CSS. Everything above it is the repo's own, inlined.

1. **A row's state is a pill on its top line.** "Canceled" (warn), "Already Shipped" (warn) or "Closed" (neutral), with the kit's small `Pill`, beside the certain/inferred mark. Order of precedence: canceled, shipped, closed.
   Gain: it is read first when scanning a lane, and it adds no line. Loss: the top line is tight at 820. Pick: this.
2. **A canceled row is recessed.** Sunken ground and a hairline, full-strength text, no certain/inferred mark (a green check there reads as "go").
   Gain: it reads as not going. Loss: it is quieter than its neighbors, so the pill carries the alarm. Pick: this.
3. **The foot says what to do with a canceled order.** Where the pick location sits: "Not in the file" in the parcel lane, "Do not pack" in the other two. A canceled order has no pick location.
   An order that a saved file holds, canceled since, says "In a file you saved" instead. The pill says Canceled, so the foot does not say it again. The import card says what to do.
   Gain: it is true of the copy already saved, and the row keeps one line. Loss: a third wording. Pick: this.
4. **The file card counts what it left out.** "1 canceled order left out" beside the file size. It counts every canceled parcel order, so the lane head's 3 listed is 2 on Download plus 1 left out. A narrow card gives the count its own line, held from the first read.
   An order canceled after a download is also warned on, on a line under the import card's presses: "1 canceled order is in a file you saved. Do not import any file saved before the cancel. If you did, remove the order in Pirate Ship. A new download leaves it out." For more than one: "2 canceled orders are in files you saved. Do not import any file saved before the cancel. If you did, remove the orders in Pirate Ship. A new download leaves them out." It names no single file, because more than one saved file may hold the order. Where the card has no Download press, the last sentence is dropped. A newer file does not end the warning, because an older one may be in Pirate Ship. The line's room is held from the first read of an export: two, three or four lines, as the card narrows.
   Gain: the figures add up on screen. Loss: one more figure in the card, and a saved order is both counted and warned on. Pick: this.
5. **Every parcel order canceled.** The card is today's "Nothing to download" one, with "All 3 parcel orders are canceled." or "The only parcel order is canceled." Today's "No orders in the parcel lane." would be false.
   Gain: true. Loss: none. Pick: this.
6. **A count, never a false "every copy pulled".** Say it only when every `progress` row has `recorded >= wanted` (the order totals only when there are no rows). Otherwise "1 of 3 pulled". `app/src/orderBuyers.ts` `copiesOwedOf` is not enough, because it skips stood-down lines.
   The count is gray on any row with a pill. It stays accent on an open order and green only on a packable one.
   Gain: green means ready to pack. Loss: a shipped, fully pulled order loses its green. Pick: this.
7. **An expired or dropped export stays on screen.** The lanes and rows stay. The file card changes in place: warn edge, warn icon, "Export expired" or "Export not held", one sentence, and "Read an Export" in the Replace button's place. The import card says "Nothing to download". Locations and Download are gone but keep their room.
   Sentences: "This file’s time ran out. Read it again to download." and "Banchi no longer holds this file. Read it again to download."
   Gain: nothing moves (D313), the person keeps their place mid-packing, and no control is left that cannot work. Loss: the import card is mostly blank, and the names stay on screen until they are cleared or read again. Pick: this.
   Departs from: the earlier restart behavior, which cleared the batch and showed a notice over an empty drop zone. A restart now takes this same in-place state (`app/src/OrdersHubStore.ts` `loseBatch`).
8. **The trash button clears the list.** On a gone export it is "Clear This List", not "Forget This File": there is no file left to forget, and the press sends nothing.
   Gain: the person can clear the names. Loss: one button has two names. Pick: this.
9. **Not the Mac: the reason sits under the button.** "This file holds buyers’ addresses, so only the Mac downloads it. There, read the export, press Locations, then Download." It is the button's `aria-describedby`.
   Gain: the reason is next to the press, and the Locations step is named. Loss: the import card ends on three lines of text on a phone. Pick: this.
   This state comes from pull request 1272, which is not merged. Bring main in after it lands.

## For the builder

The mockup agrees with the red cases already on this branch in `app/tests/shipping.spec.ts`.

- The pill and the count come from the ledger join the row already uses. "Closed" is: not open, not canceled or shipped, and a line short.
- "Not in the file" must say what the server does. `app/src/types.ts` `ShippingRow` carries what the last reply did, and the download asks the ledger again. A parcel row the ledger now holds as canceled is left out too, so the counts take it off.
- A saved copy is read for the orders it holds (`app/src/OrdersHubStore.ts` `noteSavedFile`). The record is every order that any file saved here holds (`app/src/deviceMemory.ts` `rememberSavedOrders`). It lasts 30 days in this browser; another browser or device has no record. A press with a modifier key, or a save from the link's menu, is not seen.
- "Read it again to download." is said only where the card has something to download.
- Start a timer at each reply from `expires_in`, and check the deadline again when the page becomes visible, because a sleeping device delays timers. The timer gives "Export expired". `no_such_batch` on Locations, or a server restart, gives "Export not held". After expiry, keep "Export expired".
- A press on "Forget This File" that answers `no_such_batch` clears to the drop zone, with "Banchi was no longer holding this file." The person asked for it to go.
- Hold room by construction: the `.shipping-swap` cell for the meta line, the file row, the button label and Download's count, and the kit's `Slot` with a `ghost` for the hidden buttons and the stamp note. The ghost is spans: it holds no link and no `shipping-download` class.
- The gone sentence carries `shipping-note` and `role="status"`.
- A gone export with no orders keeps the empty panel, with "Read an Export" for Replace and "Close This Export" beside it: there is no list to clear.

## Not drawn

- The refused replacement file (lane item 7). Its sentence sits under the file card's presses, in room held for four lines, with `shipping-note` and the alert mark, and names both files. The meta line stays. An export with no orders draws it under its panel.
- A shipped count on the file card. The lane brief asks for the row only. On a phone the lanes start folded, so a shipped row is unseen until its lane is opened.
