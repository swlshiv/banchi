# Pricing, needs you first: notes on the informed mockup

Designer kind: informed. Mockup: `pricing-informed-1.html` in this folder. It draws `#/pricing` at
1440 and 820, light and dark. `layout.py devices` names no device list for this repo, so the sizes
are the brief's. The palettes Abyssal Bloom and Carnival Midway ride on the dark tokens and are not
drawn.

Deep links, joined by `&`:

- `s=open` (Needs You only), `s=detail` (a row's details open, the next row's price focused),
  `s=rest` (everything else open), `s=moves` (live copies, in-page list), `s=moves-filter` (live
  copies, as a list filter), `s=sent` (the send's notices), `s=calm` (nothing needs you).
- `t=light` or `t=dark`. With no `t`, the page follows `prefers-color-scheme`.
- `w=1440` or `w=820` draws one frame. With no `w`, both frames stack.
- `reason=short` or `reason=verbatim`. `hide=short,verbatim,panel,filter` culls an option.
  `tags=off` hides the dashed Today and New tags.

Measured in the mockup, against the brief's figures for today:

| Measure | Today | 1440 | 820 |
|---|---|---|---|
| Send bar height | 214px | 60px | 62px |
| First row, from the page top | 792px | 382px | 458px |
| Row height | about 160px | 52px | 56px |
| Page, Needs You only (14 rows) | 204,739px for every row | about 1,246px | unmeasured |

The rows: the 70-character name (Harvest Moon Collector Tin), the row with no name (item
`4402913`, an invented id) and the row with no market price (Tidewrought Sleeves) are all in
Needs You in `s=open`.

## Choices

1. **Open on Needs You only.** The rest folds behind one line, "Everything Else", with its three
   counts and one press, "Show 953". Open, it draws Suggested Changes, Going at the Rule and Kept
   Off, each with its own lede and "Show N More" after the first rows. Gain: the first screen is
   the work. The page is 1.2k px, not 200k px. Loss: 402 ticked suggestions go with the send
   while folded. The line names that count, and the bar's figures name the rises and falls.
   Departs from: D277 (pricing lists all rows, needs first), its Q1 ruling (every row, Needs You
   on top). Today's home: `app/src/Pricing.tsx` `Pricing`, the `drawn` memo's three groups.
   Owner grant: yes. Pick: as drawn.
2. **One line per row.** The cells are the tick, the photograph, the name with its condition,
   set, number and live or on-hand count, the short reason, the move in percent, one price
   field, where the price comes from, Details, and Keep Off. A name cuts with an ellipsis and
   keeps its whole text in `title`. At 820 the set line sits under the name in the same 56px row.
   The photograph, the move and the From cell leave at 820. Gain: about one third of today's
   height per row. A long name no longer cuts mid-letter. Loss: Market and Lowest leave the
   row (item 4). Today's home: `Pricing.tsx` `PricingRow`. Pick: as drawn.
3. **One shown price.** The row draws only the field. The live price shows as a signed percent
   beside it ("-43%"), worked out from two server figures. Gain: one figure to read, and the size
   of the move at a glance. Loss: the dollar figure of the live price needs Details. Departs
   from: `PricingRow`'s `pricing-now` cell ("Now $95.99" before the field). Pick: as drawn.
4. **Market and Lowest move to the price field's focus and to Details.** While the field has
   focus, the reason cell shows `m` Market and `l` Lowest with their figures (`s=detail`, second
   row). The keys still write them into the field (`SNAPS` in `Pricing.tsx`). Nothing floats, and
   no row moves. Details opens under the row, in the flow, on its own press. It holds the
   server's whole sentence, the live price now, Market, Lowest, Lowest With Shipping, Range 7d,
   the trend, the live count, "Removed by You" with Unhold, "Prices and Sales" (`T`) and Photos.
   Gain: no layer over the list. Loss: focus no longer opens the history card. Departs from:
   `docs/specs/stale-listings.md` section 7b "The row as it opens" (Market, Lowest, Range 7d on
   the row) and the floating history card (`docs/specs/pricing-suggest.md` section 9c, `PricingFloat` with `app/src/HistoryFloat.tsx`), which opens on price focus. Owner grant:
   yes. Pick: as drawn.
5. **The short reason (option `short`).** Each Needs You row says why it waits in three words or
   so: "Worth $25 or more", "Falls past your 25%", "Rise held at your 25%", "No market price",
   "27% under market". These are the clauses that put a row in Needs You: in the live data each
   needs-you sentence ends in "capped at your 25%", "at or above $25.00" or "no market price".
   The full sentence is in `title` and in Details. Suggested rows show the sentence's first
   clause. Gain: one line, no unclear fragment. Loss: the client must not compose a reason
   (`Pricing.tsx`, the comment "THE SERVER'S SENTENCE, VERBATIM"). So the server must send a
   short code per row (for example `over_limit`, `value_line`, `no_market`, `drift`), and the
   client labels it. That is a server change outside this lane. Owner grant: yes. Pick: this one.
6. **The verbatim reason (option `verbatim`).** The row draws the server's sentence in a wider
   cell and cuts it with an ellipsis. Gain: no server change. Loss: at 820 the cell shows about
   twenty characters, usually "market down 26% since listed", which is not why the row waits.
   Pick: no.
7. **The send bar is one line.** It holds the verdict ("1,089 copies ready"), Download, Check
   What Is Live and the press. At 820, Download and Check What Is Live go behind More Send
   Options, as today. The figures (new, rises, falls, typed) move to one line under the bar, in
   the flow, so they scroll away. The kept-off count leaves the figures, because the Everything
   Else line carries it. Gain: 60px sticky, not 214px. Loss: the figures are not in view while
   the owner scrolls. Departs from: `docs/design/pricing-suggest/list-notes.md` items 13 (the
   figures in the sticky bar) and 12 (the kept-off count as the bar's last figure). Owner grant: yes. Pick: as drawn.
8. **The press label at 820.** "Send 282 SKUs, 554 Live Copies Move". Today's full label, "Send
   All 282 SKUs, 554 Live Copies Move to New Prices", does not fit one line beside the verdict.
   The label still names the live copies it moves. Departs from: `SendCard.tsx` `SendCard`, the
   `label` built from `pressCarries` and `MovesPhrase`. Owner grant: yes. Pick: as drawn. At
   1440 the full label stays.
9. **"Check What Is Live", not "Refresh".** The send card's second door calls `live.checkNow()`
   (`SendCard.tsx`). The page already has two refreshes: Reload (`R`) and Refresh Now beside
   "Prices as of". A third "Refresh" names a different act. Its header comment already calls it
   "Check what is live". Pick: rename.
10. **The live-copies list in the page (option `panel`, `s=moves`).** "Show Them" opens
    `ul.send-names` under the figures line, in the flow, in its own 312px scroll box. It pushes the
    list down and covers nothing. The push answers the owner's own press, which D313 (nothing
    moves unless moved) allows. One toggle opens and closes it. Gain: today's list, word for word
    ("2 live copies, $95.99 to $80.98"). Loss: the list's first rows move down 312px while it is
    open. Departs from: `docs/design/pricing-send-notices/send-card-notes.md` item 2 (the list
    floats over the worklist). Pick: this one.
11. **The live-copies list as a filter (option `filter`, `s=moves-filter`).** "Show Them" filters
    the list to the rows this send moves, with the chip "Moves in This Send 554". Each row shows
    its live price, an arrow, then its new price. Gain: one list, not two, and each copy can be
    unticked where it is shown. Loss: a press on the bar changes the list's contents. Pick: no,
    a close second.
12. **The facts line.** One line under the title, two at 820: "Prices as of 5:15 AM" with
    Refresh Now; the rule, floor and value line with Change; "670 moved over 10%" with Show Them;
    "Not on this list" with its two links. These were five blocks: `PricesAsOf`, `PriceMovers`,
    the rule line, `pricing-value-line` and `UnreachableLine`. The price read's own notes (its age,
    the SKUs it could not check) move behind Refresh Now and the T panel. Gain: about 300px.
    Loss: those notes are one press away. Pick: as drawn.
13. **The filter line sits above Needs You.** It searches every group. A search shows matching
    rows in every group, and opens Everything Else while it holds a query. Run picker ("All"),
    search, Filter and Sort keep their kit controls (`FilterBar`). The lens and kind segments
    (`Pricing.tsx`, the `toolbar`) move into Filter as facets. Today's "Show Kept Off (38)" press
    becomes the Kept Off group under Everything Else. Departs from: `Pricing.tsx` `keptPress`
    (the kept-off rows draw only behind their own press). Pick: as drawn.
14. **A suggestion's field says whether it goes.** In Needs You a suggested price that is not
    ticked has a dashed accent edge. Ticked, it takes the accent fill, so the fill means "this
    goes". The From pill no longer says "Suggested" on every row; Rule, Floor, You, Live and No
    Price Yet keep their pills. Gain: "Suggested" no longer shows ten times on the first screen
    (house rule `ux-label-once`). Loss: the word itself is gone from the row. Departs from:
    `PricingRow`'s `pricing-from` pill. Pick: as drawn.
15. **The row with no name.** It reads "Unnamed listing" in italic, and its set line reads
    "TCGplayer sent no name for item 4402913". The name still links to the product page, and Keep
    Off and Details work as on any row. Today it reads "Listing 8016667" like a name
    (`app/src/pricingSource.ts` `listedRow`). Pick: as drawn.
16. **The row with no market price.** The field is empty with the placeholder "Type a price",
    the reason says "No market price", and the From pill says "No Price Yet". This is today's
    behaviour (`PricingRow`'s placeholder for `no_market_data`).
17. **The send's notices sit under the bar, in the flow (`s=sent`).** "282 SKUs went live at
    2:14 PM.", "TCGplayer has not confirmed 12 copies." with Check What Is Live, and the owed
    master-set take-off with "Take It Off TCGplayer". They are `SendCard`'s notices and the
    page's status slot, moved out of the sticky bar. What went leaves the list. Gain: the bar
    stays one line after a send. Loss: when the owner has scrolled, the notices are above. Pick:
    as drawn.
18. **Nothing needs you (`s=calm`).** The heading reads "Needs You 0" in plain ink. One sentence,
    "Nothing needs you. Every other price goes at your rule or as a ticked suggestion.", and the
    Everything Else line under it is the one control. Pick: as drawn.

## Where each capability lives now

| Capability | Today | In this mockup |
|---|---|---|
| Type a price | `PricingRow` field | Same field, one per row |
| Tick a suggestion | `PricingRow` tick | Same tick, first cell |
| Keep off, and release | the lock, `HoldPanel` | The lock, last cell; Kept Off group under Everything Else |
| History and trend | `PricingFloat` on focus; `TrendCell`; `T` | Details (trend, range, figures) and "Prices and Sales" (`T`) |
| Market and Lowest, `m` and `l` | two columns | The reason cell while the field has focus; Details |
| Qty for several copies | `pricing-qty-input` | Details (styled, not drawn in a sample row) |
| Photo | `PricingThumb` | The thumb at 1440; Photos in Details at both sizes |
| Unhold copies removed by hand | `pricing-removed` | Details, "Removed by You", Unhold |
| Filters, search, sort, run picker | `FilterBar`, `toolbar` | The filter line above Needs You |
| Rule change | the rule line, Change | The facts line, Change |
| Prices as of, Refresh Now | `PricesAsOf` | The facts line |
| Moved over 10% | `PriceMovers` | The facts line, Show Them |
| Not on this list | `UnreachableLine` | The facts line |
| Value line | `pricing-value-line` | The facts line |
| Send, Download, Split, Check live | `SendCard` | The bar; More Send Options at 820; Split stays under Download |
| Live-copies list | `MovesList`, `ul.send-names` | Under the figures line, in the flow (item 10) |
| The send's notices | `SendCard`, `Page` status | Under the bar, in the flow (item 17) |
| Undo (`U`), Clear Typed Prices, Reload (`R`) | `actions` | Same three, beside the title |
| Restore cleared | `pricing-restore-clear` notice | The status slot under the bar, unchanged |

## Outside this lane

- Item 5 needs a short reason code per row from the server, next to the sentence.
- Items 1, 4, 5, 7 and 8 change the spec or a ruling; each is marked `Owner grant: yes`.
- `layout.py devices` printed no device list; the sizes are the brief's.
- The Today and New tags mark what exists and what this option adds; `tags=off` hides them.
