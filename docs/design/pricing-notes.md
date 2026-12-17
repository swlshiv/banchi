# Pricing, one screen: design notes

Designer: pricing-directed-1. Designer kind: directed. Direction: a screen that is complete
without scrolling. At 820 x 900 the open state shows the send bar, the whole Needs You list (up to
12 rows before it folds) and the summary line. Nothing scrolls inside the page, and nothing sticky
is taller than 48px. Each row is one line, 44px. Everything secondary opens in place.

Mockup: `pricing-directed-1.html`. It opens from disk, with the repo's own fonts and a copy of the
`--bn-*` tokens from `app/src/tokens.css`. Every name and figure on it is made up.

Deep links: `#s=open` (default), `#s=fold`, `#s=few`, `#s=clear`, `#s=moves`, `#s=download`,
`#s=sent`, `#s=row`, `#s=nameless`, `#s=rest`, `#s=settings`, `#s=empty`. Add `&f=1440` or
`&f=820` for one frame, `&t=light` or `&t=dark`, `&notes=off` to hide the dashed tags, and
`&hide=cond,answered,chips` to cull options, and `&y=N` to scroll the page N pixels on load. With
no `t`, the page follows `prefers-color-scheme`. Each frame draws a dashed line at 900px, the
bottom of a 900-high window.

Measured with `shoot` at 820 x 900 and 1440 x 900, light and dark: in `#s=open` the summary
line ends about 90px above the 900px line. The send bar is 48px. In `#s=fold&f=820&y=700` the
bar is the only element pinned at the top.

Focus ids for the waiting page: `#sendbar`, `#needs`, `#row-long`, `#row-nameless`, `#moves`,
`#row-detail`, `#summary`, `#prices-panel`, `#answered` (option "answered"), `#cond-long`
(option "cond"), `#summary` (option "chips").

## Choices

1. **The page opens on Needs You alone.** The other groups fold behind one summary line.
   Gain: the owner sees what waits on them in one screen. A page of about 1,300 rows is no longer
   204,739px tall. Loss: a row that goes at the rule is one press away, and a page search finds it
   only after that press. Pick: yes.
   Departs from: D277 Q1 ("Every row. The rows that need the owner go on top"). `Pricing.tsx`
   `drawn` builds three open groups. Owner grant: yes.

2. **The send bar is one line, 48px, and the only sticky part.** It holds the Send press, the
   "1,089 copies" disclosure, Download and Refresh. At 820, Download and Refresh show their icons
   only, with their names as labels. The Send press keeps its words, "Send All 282 SKUs, 554 Live
   Copies Move to New Prices" (`SendCard.tsx` `MovesPhrase`, the owner's round 7 ruling).
   Gain: today's bar is 214px at 699 wide; this one is 48px at every width. Loss: the figures line
   (new, rises, falls, typed, kept off) is one press away. Pick: yes.

3. **What the bar used to hold opens under it, in the page's flow (`#s=moves`).** The "1,089
   copies" press opens the figures line and the live copies list (`MovesList`). Download opens the
   split option (`#s=download`). A receipt, a refusal, "Take them back", the owed take-offs and
   the staged warning (`SendStanding`, `OwedTakeOffsLine`, `ResendPrices`) draw in the same slot
   (`#s=sent`). None of them grows the sticky bar. When the page scrolls, they scroll away with the
   list, and the 48px bar stays. Gain: no layer covers a row. Loss: a receipt scrolls off the
   screen with the page. Pick: yes.

4. **A row is one line, 44px, in this order: tick, name, price, reason, press.** Gain: one row
   per glance. The price sits next to the name, so the eye does not cross the row to reach it.
   Loss: Market, Lowest, Trend, Qty, Now and From leave the row. They open with the row's press
   (choice 7). Pick: yes.
   Departs from: `PricingRow`, which draws Market, Lowest, Range 7d, Trend, Qty, Now and From
   in the row. Owner grant: yes.

5. **The short reason is the server's first clause, word for word.** At 820 the row cuts the
   server's reason at its first comma or semicolon ("Unsold 95 days"). At 1440 it cuts at the first
   semicolon ("Unsold 95 days, priced 18% over market"). The whole sentence opens with the row and
   is the title on hover. The first letter is capitalised by CSS. New copies keep their client
   sentence, with the copy count first ("3 new copies, worth $25.00 or more"), as
   `Pricing.tsx` `fresh.reason` does today. Gain: no three-line reason; no client-made words
   for a live row (D59). Loss: the cut can drop the clause that matters most. A short reason from
   the server would be better; that is a server change, reported below. Pick: yes.

6. **Names cut with an ellipsis, never mid-letter (`#row-long`).** The whole name is the title.
   A 70-character name keeps its condition after it. Gain: today's names clip with no ellipsis.
   Pick: yes.

7. **The rest of a row opens under it, pushing the list down (`#s=row`).** It holds the whole
   reason, the live price and copies ("Listed now"), Market (`M`), Lowest (`L`), the 7-day sold
   range, the trend in words, where the price comes from, the card's set, number and rarity, the
   copies line and the Qty field, the photo with "Next Copy's Photo", the price history chart with
   your sales, "Open Product", and the three hold reasons. The `M` and `L` keys still fill the
   field while the row is closed; the key caps show beside the figures they fill.
   Gain: one place for everything about one card. Loss: the history no longer opens by itself when
   the field takes focus. Pick: yes.
   Departs from: D277 "A row's price history floats over the list" and spec section 9c
   (`PricingFloat`, `HistoryFloat`), and the hold popover (`HoldPanel` in a `Popover`).
   Owner grant: yes.

8. **Opening in place moves the rows below it.** The direction asks for it. Each move is the
   answer to the owner's own press, and the pressed row and the bar do not move. Departs from:
   D118 and D313 as written ("a press never moves other content"). Owner grant: yes.

9. **A row with no name says so, in plain words (`#row-nameless`).** The row reads "No name
   from TCGplayer", in italics, with its live price as the field's grey placeholder. Its details
   offer "Look It Up at TCGplayer" and the hold reasons. The listing number shows only inside
   "What TCGplayer sent". Gain: today's "Listing 8016667" row has no action. Pick: yes.

10. **Prices and rules sit behind one press in the title row (`#s=settings`).** "Prices as of
    5:15 AM" opens a panel in place, above the bar: Refresh Now, the movers line with Show, the
    rule and floor with Change, the value line, the live read with Read Settings and Read Again.
    Change opens the rule editor inside the panel, not in a sheet. Gain: four blocks leave the
    first screen. Loss: the rule line is no longer read at every visit. Pick: yes.
    Departs from: D277 Q5 ("One line above the list, with Change. Change opens one sheet").
    Owner grant: yes.

11. **The summary line closes the screen (`#summary`).** "1,244 more", then four counts as
    presses: suggested, at your rule, kept off, left out. Each opens the rest at its group. "Show
    the Rest" opens all of it (`#s=rest`): the filter bar (search, Filter, Sort, Show Kept Off),
    the left-out line with Go to Review, and the groups, each in pages of 50.
    Option "chips" (hide it with `#opt-chips`): one plain sentence and one press instead.
    Gain of the counts: one press to the group you want. Loss: four presses on one line.
    Pick: the counts.
    The groups in the rest open 50 rows at a time, with "Show 50 more". Gain: an open rest is not
    a 50,000px page. Loss: the browser's own find reaches only the rows drawn; the search field
    reaches all. Departs from: `Pricing.tsx` `drawn`, which draws every row of every group.
    Owner grant: yes.

12. **Needs You folds after 12 rows (`#s=fold`).** "Show 17 more that need you" opens the rest
    in place. On the store's data (9 new copies and 102 live listings), the fold is the normal case.
    `#s=few` draws a list under 12 with no fold. `#s=clear` draws "Nothing needs you" with the
    summary line under it.

13. **Option "answered" (`#opt-answered`): "14 of 29 answered" with a small meter.** A row counts
    when it is ticked or has a typed price. Gain: the owner sees how far they are. Loss: one more
    thing on the head line. Pick: keep it.

14. **Option "cond" (`#opt-cond`): the condition after the name.** At 1440 it is the whole
    condition ("Near Mint Foil"). At 820 it is "Foil" only, and Near Mint is left unsaid.
    Gain: the name gets the width. Loss: at 820, Near Mint is not on every row.
    Departs from: the `PricingRow` comment that keeps "Near Mint" on every row (cited to D137).
    Owner grant: yes.

15. **Colour marks a row that cannot go.** A row with no price has an amber field edge and an amber
    reason. A typed price has a green edge and a check. Everything else is plain. Pick: yes.

16. **Search moves to the title row's search press and `/`.** The press opens the rest and puts
    focus in its search field. Pick: yes.

## Where each capability lives now

| Today | Now |
|---|---|
| Clear typed prices, Undo (`U`), reload | Title row, same icons |
| Run picker popover | Title row "All", opens a list in place under the title row (not drawn) |
| Lens and kind segmented controls (a read's view) | The rest's filter bar |
| Figures line in the bar | "1,089 copies" disclosure, under the bar |
| Send press and its label | Bar, unchanged words |
| More Send Options, Download, split, Refresh | Bar: Download (opens split in place), Refresh. More is not needed at 820 |
| Live copies list (`MovesList`) | Under the bar, in the flow |
| Owed take-offs, receipts, refusals, staged warning | Under the bar, in the flow |
| Prices as of, Refresh Now, movers | "Prices as of" panel |
| Rule line, Change, rule sheet | "Prices as of" panel; the editor opens in the panel (editor not drawn) |
| Value line | "Prices as of" panel |
| Read line, Read Settings, Read Again, Mark down N | "Prices as of" panel. Mark down N stays on a read opened by its stamp |
| Restore cleared | A notice under the title row, as today, in the flow (not drawn) |
| Unreachable line ("Excluded") | Summary "left out" count; the rest shows the line with Go to Review |
| Status notices (Review queue, unread batches, failed save) | Under the title row, in the flow, only when not normal (not drawn) |
| Filter bar: search, facets, sort, count, Show Kept Off | The rest's filter bar |
| Suggested changes, Going at the rule, closed groups | The rest, pages of 50 |
| Kept off group, Release | "kept off" count opens it; Release is in each row's details |
| Row: product link | The name |
| Row: tick | Row, first cell |
| Row: price field, prefill, first-key clear, refusal note | Row, the one field. A refusal note shows under the row, in the flow |
| Row: drift flag | The short reason ("Typed 40% over market") |
| Row: condition, set, number, rarity | Condition after the name (option); the rest in details |
| Row: copies line, live count, Unhold, why quote | Details |
| Row: Market, Lowest, Range 7d, Trend, Now, From | Details |
| Row: Qty | Details |
| Row: history door and float | Details, the chart |
| Row: hold (`H`) and its popover | `H` keeps working; the reasons are in details |
| Photo sheet | Details, the photo and "Next Copy's Photo" |
| Clear typed prices sheet | A confirm that opens in place under the title row (not drawn) |
| Empty states | `#s=empty`, and "Nothing needs you" in `#s=clear` |
| Stale read ("Read Again" in place of Send) and a read's own Send | Same one-line bar shape, other words |

## Input Needed

- Choices 1, 4, 7, 8, 10, 11 (pages of 50) and 14 depart from a ruling or the spec. Each is marked `Owner grant: yes`.
- A short reason from the server would beat a cut clause (choice 5). That is a change to the
  worklist route, outside the design folder.
