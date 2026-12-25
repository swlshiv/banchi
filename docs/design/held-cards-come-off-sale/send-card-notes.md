# Send card: held cards come off sale, design notes

Designer kind: informed. Mockup: `send-card.html`. One version per state. No option is left to
pick, and no item needs an owner grant. No figure on the mockup is real.

"Today" is `main` as this lane found it. The branch `markdown-says-what-it-sent` was not merged
then. It changes none of the drawn states. It gives `app/src/SendCard.tsx` `refusalTitle` a
`download` argument, so the titles below must be read before its download fallbacks.

## Deep links

Add a hash to the file. `#s=<state>` shows one state. With no `s`, all states show.

| `s` | State |
|---|---|
| `take-off` | no price to send, held cards still for sale: the press and the held tile |
| `take-off-list` | the same on the list with live listings (no tiles) |
| `take-off-receipts` | after a take-off: running, accepted, not confirmed, checked, written to a file |
| `take-off-refused` | TCGplayer turned a take-off away |
| `file` | a written file that was never saved, one file and two |
| `file-again` | a second press while that file is not confirmed |
| `price-refused` | one price change, turned away |
| `price-unknown` | one price change, not confirmed |
| `price-written` | one price change written to a file |
| `sold-out` | the only price change is on a card that sold out |

- `t=light`, `dark`, `abyssal-bloom`, `carnival-midway`. With no `t`, the page follows `prefers-color-scheme`.
- `w=820` draws the page in an 820 frame inside a wider window.
- `check=1` prints what moved between today and new.
- `open=said` opens "What the server said". `l=0` hides the dashed Today and New tags.

The sizes are the lane's 1440 and 820.

## What moves

When the take-off appears or clears, nothing in the bar or the list moves: `check=1` reads 0.0px at
1440 and at 820. To get that, the press always holds the width of "Take 88 Copies Off" when it has
no send words, so at rest it is about 2px wider than today. A count of 100 or more widens it by a
few pixels.

A receipt draws under the press, so it moves the list when it appears or clears, as today. Where a
new receipt is taller than today's words for the same case:

| Case | 1440 | 820 |
|---|---|---|
| Two file links with Take Back and Send Anyway | 20px | 48px |
| Take-off running, take-off accepted (longer words) | 0 | 20px |
| One file link, and every other new sentence | 0 | 0 |

## Design choices

1. **With only take-offs owed, the press reads "Take 5 Copies Off"** (`app/src/SendCard.tsx`
   `SendCard`, the `label` and `empty` values). Same button, same icon. Both resting labels sit in
   one cell, the `.send-toggle` pattern of `app/src/SendCard.css`.
   Gain: it says how much comes off, and Download and Refresh never move. Loss: it does not say
   "TCGplayer", which the tile right above does. Pick: this. "Take 5 Copies Off TCGplayer" is wider
   than "Send to TCGplayer" and would push both doors.
2. **The count is copies, not distinct cards.** A physical card that comes off is what this screen
   calls a copy, as in "Send 17 copies" and "Take 17 Copies Back". Gain: one unit on the press, the
   tile and every receipt, and it matches `SendSummary` `taken_off`. Loss: it does not say how many
   different cards. Pick: copies.
3. **The held tile says "5 copies still for sale. This send takes them off."** in place of "Not in
   this send." (`app/src/Pricing.tsx`, the tile `data-tile="held"`). Its `room` is the longest of
   the two. On the list with live listings, the last figure reads "6 kept off TCGplayer, 5 copies
   still for sale" in place of "not in this send". With none still for sale, both keep today's
   words. Gain: today's words become false once the send takes copies off. Loss: none seen. Pick:
   change.
4. **The "Nothing ready yet" tile stays.** It counts copies to go, and there are none.
   Gain: one place says the take-off. Loss: it reads "Nothing ready yet" beside a lit press. Pick:
   keep.
5. **A send that carries copies too keeps today's press words.** The tile or figure says what
   comes off. Gain: one label stays short. Loss: the press does not name the take-off. Pick: keep.
6. **No list of the cards on the bar.** Gain: nothing new pushes the list when a card is held.
   Loss: to see which cards, he uses the "Kept off" press. Pick: the count only.
7. **A take-off receipt says copies came off, and "The cards stay in their box, held."** A
   master-set pull's receipt leaves the second sentence out, since its card is retired. For a
   take-off alone, `TookOff` is not drawn too. Gain: one notice, and it survives a reload. Loss:
   none seen. Pick: one notice.
8. **A checked take-off is drawn only when every take-off landed.** If one lapsed, no receipt is
   drawn, and the press lights again with the count. Gain: no false "they are off". Loss: no
   sentence says one did not land. Pick: the lit press.
9. **The file links sit in the receipt's action slot**, in `written`, and in `short` for a
   download (`app/src/SendCard.tsx` `SendStanding`), from `send.files` and `send.stamp`.
   Departs from: the open Download box draws the links today (`app/src/SendCard.tsx` `SendCard`,
   `.send-download`). It no longer does.
   Gain: one home, still there after a reload or a lost reply, and `.send-files a` still finds one
   link for one file. Loss: the link sits one box below the press that wrote it. Pick: the
   receipt.
10. **A link is a small default button**, as "Take 17 Copies Back" is. Gain: it reads as a press on
    the tinted notice. Loss: heavier than today's ghost link. Pick: the button.
11. **From 640 to 1023 wide, one file link stays beside its sentence**, the `.send-suggestions`
    rule. Two links take their own line. Gain: one file adds no height, and the two other presses
    stay together. Loss: two new CSS rules. Pick: this.
12. **A second press names the earlier file by its time** and says "below". Gain: true, and it
    leads to the link. Loss: the refusal needs the time from the server. Pick: this.
13. **Price words name what TCGplayer still shows.** No copy is spoken of, and no take-back time is
    given. Gain: true in each case. Loss: a second set of sentences. Pick: this.

## Words

The mockup draws one of each. The builder uses these too.

| Case | Title | Body |
|---|---|---|
| Take-off running | "Taking 5 copies off TCGplayer." | today's "Started at …" |
| Take-off accepted | "5 copies came off TCGplayer at 2:14 PM." | "The cards stay in their box, held. Banchi checks TCGplayer again after 2:31 PM." |
| Take-off, TCGplayer took some | today's "TCGplayer took 3 of 4 cards." | "Banchi checks TCGplayer again after 2:31 PM. Any still for sale go with your next send." |
| Take-off not confirmed | "TCGplayer has not confirmed that 5 copies came off." | "They may still be for sale. Until Banchi checks, after 2:31 PM, no send takes them off again." Keep today's `staged` and `deciding` sentences in front. Not held: "Banchi checks after 2:31 PM." |
| Take-off checked | "5 copies are off TCGplayer." | "Checked at 2:41 PM." |
| Take-off written | "Take-off of 5 copies written, not confirmed at TCGplayer" | the links only |
| Take-off turned away (`tcg_*`) | "TCGplayer did not take anything off, so 5 copies are still for sale." | |
| Take-off `send_unknown` | "TCGplayer did not confirm this take-off. Do not send it again." | |
| Price turned away (`tcg_*`) | "TCGplayer did not take the price change. It still shows the old price." (plural: "the price changes", "the old prices") | |
| Price `send_unknown` | "TCGplayer did not confirm this price change. Do not send it again." (plural: "these price changes", "them") | |
| Take-off, TCGplayer not reached (`tcg_unreachable`) | "Banchi could not reach TCGplayer, so 5 copies are still for sale." | |
| Price, TCGplayer not reached | "Banchi could not reach TCGplayer, so it still shows the old price." (plural: "the old prices") | |
| Both, TCGplayer not reached | "Banchi could not reach TCGplayer. The held cards are still for sale, and the old prices stand." | |
| Receipt that names nothing, not confirmed | "TCGplayer has not confirmed this send." | "It may have gone through. Banchi checks after 2:31 PM." |
| Price not confirmed, receipt | today's title | "It may be live. Until Banchi checks, after 2:31 PM, this card stays out of every send." Keep `staged` and `deciding`. No "can come back". |
| Price written | today's title | the links only |
| Price, card not live (`not_live`) | "Nothing was sent. Gardevoir ex is not live at TCGplayer, so its price cannot change." | |
| Price, several not live | "Nothing was sent. None of these 3 cards is live at TCGplayer, so there is no price to change." | |
| Price already shown | "Nothing was sent. TCGplayer already shows that price for Gardevoir ex." | |
| Price already sent (`already_sent`) | "This price change was already sent, so nothing was sent again." | |
| Earlier file (`copies_in_file`), Download | "Nothing was written. These copies are in the file written at 1:58 PM, below." | |
| Earlier file (`copies_in_file`), Send | "Nothing was sent. These copies are in the file written at 1:58 PM, below." | |

With no name or time in the answer: "Nothing was sent. The card is not live at TCGplayer, so its
price cannot change." and "Nothing was sent. These copies are in a file written earlier, below."

A Download press writes "Nothing was written" where a send says "Nothing was sent". The screen-reader
line while a take-off runs says "Checking TCGplayer, then taking them off…".

## For the builder

Which words apply, from the receipt:

- take-off alone: `copies` 0, `prices` 0, `taken_off` above 0.
- price change, with or without a take-off: `copies` 0, `prices` above 0. `TookOff` still draws as
  today when `taken_off` is above 0. For a file, the receipt itself says it, on every visit.

`refusalTitle` cannot tell what a press carried. Pass it the press's own figures.

What the server must add:

1. The held cards still for sale: `held_take_offs` (`sku`, `name`, `copies`) beside `owed` on
   `GET /pipeline/sends/owed`, as the lane's tests name it. `useOwedTakeOffs` reads it with the
   worklist, so the first paint holds it. A failed read draws today's "Banchi could not read the
   take-offs owed." with its Try again. The press and the tile add up the copies.
2. Whether a written file is still unconfirmed, in that same read (item 4 below).
3. On a refused press: the prices left out and why (`not_live`, `already`), and the time of the
   written file that holds the copies.
4. On a take-off receipt: whether any take-off lapsed (`server/send_routes.py` `_settle_takes`).

What the screen must not miss:

1. `app/src/Pricing.tsx` counts the held tile from the drawn rows (`progress.held`). A held card of
   a game with no loaded batch may not be drawn. The title must count the server's cards too, or it
   says "0 kept off" over "5 copies still for sale".
2. The bar and `staleRead` in `app/src/Pricing.tsx` look at batches, live rows and the master-set
   list only. Add the held cards still for sale, from the read in item 1 above, so a press exists.
3. A press with kept suggestions alone goes by `sendSuggestions`. It must write the take-off too.
4. A written receipt is hidden where the bar is not drawn. The bar must be drawn while a file is
   unconfirmed, and from the first paint.
5. This visit's own download must draw its receipt from `sent` until the status read lists it.
   `openReceipts` reads the status only, so a failed status read would lose the link.
6. The master-set line keeps its own press. The new count holds held cards only.
7. While a take-off runs, the press keeps its "Take 5 Copies Off" words and spins, as today's press
   keeps its words. A refused take-off is still owed, so the press stays on.
8. The unread status and the short-send lock hold the take-off press, as they hold Send.
9. The new CSS is the block marked PROPOSED in the mockup. `send-one-file` is a receipt with one
   file and no other press.

Not drawn: phone width and the public demo.
