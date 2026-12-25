# Pricing: listed cards show their suggested price, design notes

Designer kind: informed. Mockup: `pricing-live-changes.html`. One version per state. No option is
left to pick, and no item needs an owner grant. It is drawn on top of the sends lane's screen
(`sends-tell-the-truth`) and changes nothing that lane fixes.

## Deep links

Add a hash to the file. `#s=<state>` shows one state. With no `s`, all states show.

| `s` | State |
|---|---|
| `needs` | A listed card under Needs You, unticked |
| `suggested` | A listed card under Suggested Changes, ticked |
| `send` | The send button with 312 price changes and 41 live copies moving |
| `open` | The list of every moved price, open |
| `none` | No price moves |
| `loading` | The bar while the list loads |

- `t=light`, `dark`, `abyssal-bloom`, `carnival-midway`. With no `t`, the page follows `prefers-color-scheme`.
- `w=820` draws the page in an 820 frame inside a wider window.
- `check=1` prints what moves between draws.
- `l=0` hides the dashed Today and New tags.

The sizes are 1440 and 820. The repo's device list answered unknown.

## Design choices

1. **The listed card stays its own run row, with the listing's facts laid on it.** It keeps the
   photograph, which is the press that shows each copy's place. It keeps "4 on hand", "3 listed",
   "removed by you" and Unhold. It gains "Now $x", the suggested price in the
   field, "Suggested" under From, the reason and the tick. It leaves the group "every copy is already
   at TCGplayer or has left the box" for the group the server names.
   Gain: one row per card, and nothing he used on it goes away. Loss: it is one line taller than a
   live listing's row. Pick: this. Drawing the plain listing row instead would lose the photograph
   and Unhold.
2. **Market and Lowest show the listing's own reading.** The suggestion and its reason are made from
   it. Gain: the row does not argue with its reason. Loss: the figure can differ from the run's.
   Pick: the listing's.
3. **"0 can be sent" leaves a row that has a suggestion.** The line reads "4 on hand". The row has
   a Send tick, and a tick beside "0 can be sent" reads as false.
   Departs from: `app/src/Pricing.tsx` `PricingRow`, `copiesLine`. A listed card with no suggestion
   keeps the line.
   Gain: the tick reads true. Loss: the row no longer says that no new copy can go. "3 listed"
   beside "4 on hand" and "removed by you" carry that. Pick: leave it out.
4. **The row is not dimmed.** A row that asks for a tick is not a finished row.
   Departs from: `app/src/Pricing.css` `.pricing-row[data-cap='full']`, which fades every such row.
   A listed card with no live listing keeps the fade.
   Gain: the row reads as work to do. Loss: a listed card no longer looks different from a card with
   copies to add, apart from its counts. Pick: full strength.
5. **The button counts every price change.** "Send All 96 SKUs and 312 Price Changes, 41 Live Copies
   Move to New Prices". With no live copy moving: "Send All 96 SKUs and 312 Price Changes to
   TCGplayer". With no price change: today's "Send 131 copies to TCGplayer". These are today's words
   (`app/src/SendCard.tsx` `pressCarries`, `MovesPhrase`), counting `listedChanges` and
   `priceChanges` together. When every live copy moves to one price, the button keeps today's
   "Move to $x". The mockup draws only "New Prices". The sibling lane counts copies on this button
   too (see "Another lane owns"), so build the count once.
   Departs from: the same file, which today leaves `listed` out of the count when a live copy moves,
   and calls a price change a copy on the one list when none does.
   Gain: the button names what it sends. Loss: with both counts it runs to two lines. Pick: this.
6. **The button's box comes from the row, not from its words.** From 768px up it grows from 22rem to
   28rem and wraps inside its own height, with its lines set from the left and balanced.
   Gain: Download and Refresh stay where they are at 1, 312 or 999 price changes. Loss: "Send to TCGplayer" at rest is a wider button. Pick: the fixed box.
7. **One line under the button, always there, names the prices.** It takes the shape of
   `SuggestionNotes`: the sentence, then "Show Every Price" at the end of the same row. With nothing
   to move it says "This press changes no live price." With prices to move it says "Live prices this
   press changes." A new copy's first price is not a change. The loading bar holds its room, empty.
   Departs from: the live-copy list `app/src/SendCard.tsx` drew, which showed nothing below two different prices. `PricesList` takes its place.
   Gain: no tick ever adds or removes a line. With prices moving, the bar is 18px shorter than today
   at 1440 and the same height at 820. Loss: with nothing moving, the bar is 56px taller at 1440 and
   58px at 820. Pick: always there.
8. **The open list holds every moved price under two headings.** "Price changes" holds each listed
   suggestion and typed price as "name, set, old to new". The set tells two printings of one name
   apart, as the take-off list does. The set comes from the row, for both headings. "Live copies that move" holds each card whose
   new copies move its live ones, with its live copy count, as today. The two heading counts are the
   button's two counts. A listing on the wire carries no copy count, so a price change shows none.
   The list floats over the rows in today's scroll box.
   Departs from: that list, which held the live copies only, and D273's rule for moves to more than one
   price, which this widens to every price change. No grant is needed: the
   lane's brief asks for this open list and puts no question to the owner, and D273's rule for live
   copies stays as it is.
   Gain: he can read every price before the press. Loss: about 340 lines is a long scroll. Pick: one
   list in page order, with no search. The rows themselves have the filter and the search.
9. **Two group ledes speak about new copies.** Suggested Changes: "Ticked rows and prices typed on this
   visit go. New copies go, ticked or not." A row there can have no Send box and still send its new
   copies. Going at the Rule: "New copies go at your rule, the floor or a price you chose." A listed
   card with no copy to add and no suggestion sits there, and nothing goes for it. The mockup does not
   draw Going at the Rule.
10. **A saved price that no press carries says "Not sent. Retype it."** under the field. The mockup does
   not draw this row. The words are on the screen because a touch screen shows no hover title, and they
   fit the one line the price cell keeps.
11. **A reason line can end with "Suggested $x."**, on a listed card that had a saved price and on a card
   with copies to add that is offered the suggestion. The mockup's rows do not draw this sentence. The field shows the same figure while the row is ticked. The
   sentence stays so that the figure is still on the row when the box is unticked, and a tick moves
   nothing.

## What moves

`check=1` at 1440 and 820: nothing in the bar moves between 0, 1, 2, 312, 313 or 999 moves, or when
the list opens. Ticking or unticking the new row moves nothing. Two moves stay, and both happen on
today's screen:

- Unhold takes its line off the row: 30px at 1440 and 42px at 820, as today.
- "Deal with your last send first." appearing moves Download 101px at 1440. Today it moves 173px.

## For the builder

- **Entering the row in `listed` is not enough** (`app/src/pricingSource.ts` `oneListSource`).
  `PricingRow` drops the photograph press and the copies line for every `listed` SKU, `answerFor`
  reads a listed row's typed price from the visit, and `askedFor` and the arrival order are about new
  copies. Test each on a row that is both at cap and live.
- Lay the listing's `asking`, `group`, `market` and `low` on the run row. Keep its `positions`,
  `listing` (so `held_copies` stays) and `in`.
- `flagOf` answers nothing for a row at cap. A typed price on this row should flag as a live
  listing's does.
- A SKU in `listed` leaves `priceChanges`, so a typed price goes once, in `listedChanges`.
- `priceChanges` and `listedChanges` carry no name. Take each name and set from its row.
- `data-listed` is new. `PricingRow` sets it on a row with a suggestion, and the rule that stops the
  fade reads it.
- Draw the list's lines only while it is open. A closed list of 340 lines still redraws on each tick.
- The new CSS is the block marked PROPOSED in the mockup. Its `send-press-wide` class goes on the
  `SendCard` press and on the loading bar's press. Its `send-prices` class goes on the new line, so
  no other notice takes those rules.
- `app/tests/pricing.spec.ts` presses "Send ... to TCGplayer" on the one list. Re-read each case that
  has a price change and no live copy move.
- Rows that can still add copies are not drawn. They take the same suggested price, reason and tick.
  Keep one tick a row: it sends that price for the new copies and the live ones.

## Another lane owns

`pricing-shows-what-it-sends` changes two things that this mockup touches.

- The headline "443 copies ready to send." counts price changes as copies. It is drawn as today.
  The same lane's fix also changes the button's "Send N copies" words.
- The server ends a past-limit reason with "capped at your 25%", though nothing is capped. The mockup
  draws that lane's words, "past your 25% limit".
