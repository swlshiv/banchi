# D277 — Pricing lists all rows, needs first

**The owner's rulings, 2026-09-23, in the Pricing re-interview.** The first round of the UX
review held Pricing back for its own interview. A deliberation walked the screen, drew a
proposal and put ten questions (Q1 to Q10). The owner answered all ten. The owner also ruled
the double-send guard and the refusal when the live check cannot run. The send entry records
those two.

The send itself is the entry with slug
`one-press-sends-and-makes-live`.

### The answers

| Q | Question | The owner's answer |
|---|---|---|
| Q1 | What does Pricing show first? | Every row. The rows that need the owner go on top, then the rest by value. |
| Q2 | Which rows need the owner? | No market price, or worth $5 or more, or a typed price 25% or more away from today's market. Count these on the owner's store first. |
| Q3 | What does Send do when some rows have no price? | It sends every ready copy. The rows with no price stay on the list. |
| Q4 | Where does the slim bar sit? | At the top and sticky at 1440 and 720. On a phone, one line pinned above the tab bar. |
| Q5 | Where do the store rule and the cut-off live? | One line above the list, with "Change". Change opens one sheet: the rule, the cut-off, and a box's own cut-off. |
| Q6 | How does the owner mark down live listings? | Reopened by the owner: live listings join the one list as suggestion rows, with no Live tab (`docs/specs/pricing-suggest.md`, section 5, step 4). Until that build lands, the Live tab stands. |
| Q7 | Does one press also send a mark-down? | Yes, one press. There is no "Put the old prices back" control for a mark-down or a batch Post. A one-card price change has an Undo (D273, one press sends listings live). |
| Q8 | Where does the value list go? | To Inventory, as a "by value" sort in the shared sort control. It leaves Pricing. |
| Q9 | Does Pricing offer to make the owner's pattern the rule? | Measure the typed prices first. If most follow one pattern, Pricing offers "Make this the rule" once. |
| Q10 | What sits beside Send? | Nothing. The caps (at most N per card, only above the cut-off) are removed from beside Send. "Split in two files" moves under "Download the file instead". |

### The premises that no longer hold

**The verdict is stated once.** It kept a four-word legend and a verdict sentence.
The header now reads "22 of 22 decided", so the legend explains words that are not beside it
(TXT-06). The figures have their own lines, so the sentence repeats the heading (TXT-10). The
sticky phone bar is 174px to 186px, a third of the screen (UX-007).

**The screen as a form.** The deliberation measured the demo. The first row sits at y = 680px
at 1440 and 1.4 screens down at 390. A row is 260px tall on a phone. The rule already prices
most rows, and the screen draws every row at full weight. So the owner cannot see which rows
need a hand.

**D9 (the cheap-card figure is the control).** D9 made the cut-off figure a large input on its
own panel. The panel costs the first screen. How often the owner changes the figure is
unmeasured.

**The band is copies, and the drawer is the first answer.** It put the value list on
Pricing as a lens. It prices nothing. It finds cards to pull, and each row already links to
Inventory.

**D105 (the markdown lives where prices are decided).** D105 kept a Mark-down sheet with its own
steps. The sheet opens with 92 words and a shell command (UX-017, UX-120).

### What each decision protected, and what protects it now

- **The slim-bar design** protects one statement of where pricing stands. The slim bar is that statement, and
  the deck, the legend and the sentence go.
- **D9** protects one figure for the cheap half, typed at display size, never a coupling to a
  moving floor. The figure stays the same input. It moves into the one "Change" sheet, beside
  the rule and a box's own cut-off. The line above the list says it in words.
- **The value-list design** protects a list of cards by value, to pull for bulk sale. It becomes a sort on
  Inventory, where the cards are.
- **D105** protects one place where prices are decided and sent. The Live tab keeps mark-downs
  on Pricing, with the same rows and the same Send.
- **D86 (a missing price is unknown, not low).** A row with no price still cannot go.
  Q3 lets the other rows go without it.
- **D156 (every unsent copy is one worklist).** Kept. The default is still everything unsent.
- **D7 (duplicates aggregate by SKU).** Its per-send cap is removed from beside Send. Where the
  caps live now is not ruled.

### A row's price history floats over the list

The owner ruled that a row's price history shows in a floating card, not a sheet. The card opens
by itself when that row's price field takes focus, and it follows the focused row down the list.
It never covers the focused row or the next price field, and nothing in the list moves.
`docs/specs/pricing-suggest.md`, section 9c, holds the ruling and its behavior. Until that build
lands, the history door opens today's product sheet.

### What is still open

- The count of rows that need the owner on the real store (Q2). If it is short, the review
  proposed a one-card-at-a-time pass instead. The owner sees the count first.
- The share of typed prices that follow one pattern (Q9).
- Where the caps live, now that they are removed from beside Send (Q10). Ask the owner.
- Whether a mark-down with no way back needs a guard of its own. Q7 removed the control, and
  the send guard in the send entry reads what is live before any send.

### What is built

BUILT, 2026-09-25, by the pricing lane. The entry with slug
`pricing-rebuilt-to-the-reinterview` records what was built answer by answer, the calls the
build made, and the send change for Q3. Q9's offer ("Make this the rule") is planned and not
built. It waits on a read of the owner's store.

Value is counted in copies, drawer first; nothing on hand is dropped.

A typed price at the cut-off is not a drift; order is taken once per load.

### The slim bar's three tiles

The owner picked the Preflight design for the Unsent tab's bar. Three tiles replace the one line
of figures, above the press. Each tile is the kit's `Tile` (`#/gallery`, "tile, each tone and
pending"), named `[data-tile]` for the checks.

| Tile | Title | Note | Tone |
|---|---|---|---|
| `priced` | "Every card is priced", or "N need a price" | "N typed." counts rows with a typed price; "N typed quantity." counts quantities typed on rows; "None typed." when neither. With rows owing a price, "Price Them" shows those rows under the "No price yet" filter. | `ok`, or `warn` (amber) while any row owes a price |
| `held` | "N kept off TCGplayer" | With copies this send takes off (D100): "This send takes off N copies.", then "N more copies may still be for sale." while an earlier take-off is out, and a press that lists the copies that come off. With none to take off: "N copies may still be for sale." while a take-off is out, else "Not in this send." With none kept off: "None kept off." | `info` |
| `ready` | "N ready to go" (copies) | "Joins K listings in your store." (the rows at the cap), where any stand. With none ready: "Nothing ready yet", with "K listings in your store." where any stand. | `accent` while N is above 0, else `idle` |

- The counts are the figures the old line gave, save the `held` tile's: it counts every saved hold,
  with a row on the list or not, and every held card still for sale that the server names (D100). No
  row moves between tiles (D86, a missing price is unknown, not low).
- Each link clears the search and every other filter first, so it shows the rows its tile counts.
- The tiles are drawn while the worklist is in flight, pending, above the card's own press (off,
  nothing to send). The bar is the height it will be, so the list lands under it (D313). Each
  tile's caption holds the room of its longest caption at the tile's width, in every state: two
  lines where that caption wraps to two, three where it wraps to three. `Pricing`'s `ROOM_COUNT`
  stands in for the real counts, so a count wider than it can add a line.
- Two rows: tiles above, the press and doors below. The bar is taller, by the owner's choice. The
  tiles wrap only where the column is too narrow for three side by side. The doors stay drawn above
  a phone.
- A phone draws no tiles. The bar stays one line above the tab bar (Q4).
- "Price Them" lists the rows that owe a price at the press (`app/src/standing.ts` `rowShare`):
  no answer, and no market price or none the rule can make. An answered row is not listed. A price
  typed there moves no row (D313).
