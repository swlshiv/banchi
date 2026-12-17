# Stock study: blind designer 1

Designer kind: blind. Mockup: `riftbound-signal-analysis-blind-1.html`. Every figure in it is sample data.

Sizes: 1440 and 820, from the brief. `layout.py devices` gives no device list for this repo. Themes: light and dark.
I did not read the current screen, the repo's design spec, its tokens or other mockups. Every part is new, so the
mockup marks parts with dashed "New:" tags only, and has no "Today:" tags.

Deep links (hash): `c=workbench|river`, `s=loaded|select|sent|stale|loading|failed|empty|nodata`,
`t=light|dark`, `w=1440|820`, `hide=<concept>`. Example: `#c=river&s=stale&t=dark&w=820`.
Focus ids for the waiting page: `workbench` and `river`.

## Concepts

1. **Workbench.** This is the research workspace that the job describes. There are three linked panes.
   The left rail is "Where the money sits": each signal group shows its dollars, cards and share. Under it,
   "Needs a look" holds stale reads, low confidence and no deck count. The centre is a dense table. The right
   pane is the card detail and "Since last week". When you press a group, the table is filtered. When you press
   a row, the card detail fills. The footer hands the filter or the selection to the pricing list.
   At 820 the rail becomes a money bar with group chips above the table, and the card detail opens under its row.
   - Gain: the person knows this pattern from trading apps. Every number shows, and you get from overview to
     one card in one press.
   - Loss: "what changed" is a side list, not the structure. The first screen is dense.
   - Pick: keep it as the safe concept.

2. **Money river (bold).** The first screen is one flow chart of the dollars held. It has three columns:
   last week's signal, this week's signal, and this week's deck trend (rising, falling, no deck count,
   stale read). The bands are dollars at this week's price, so a band shows a change of signal, not of price.
   The chart is the navigation. Press any block or band to select its cards. The list under the chart then
   shows them, with one button that opens them in the pricing list. The "Needs a look" chips above the chart
   jump to the bands that are not normal.
   - Gain: one view answers "where is my money", "what changed since last week" and "which part is unread".
     A group change, such as meta-dependent to outclassed, is the band you press to act on it. I know of no
     common seller tool that uses this structure.
   - Loss: small bands (under about $20) are drawn at a minimum width, so their size is not to scale. The
     figures carry the truth. Per-card study is one level down. You must learn the chart once.
   - Pick: show it to the owner beside Workbench. A hybrid is possible: the river as Workbench's overview.

## Design choices

3. **Colour never means safe.** The group colours are blue, plum, umber and ink. None is green or red. Each
   group also has its own shape: a filled square, a diamond, a slashed square, a crossed circle and a dotted
   circle. Rising and falling use ink arrows.
   - Gain: no colour reads as "hold". Loss: a person who scans for red and green gets no quick verdict. Pick: keep.
4. **Unread looks unread.** Unknown, stale, low-confidence and no-count reads get a hatched band and a dashed edge,
   with the word beside it. They never get a calm fill. When a signal read fails, the screen says so and shows
   "Not read". It never shows an empty or zero group. Last week's read never stands in for this week's.
   - Gain: the brief's hard limit holds. Loss: the hatching is visual noise on about half the stock (500 cards
     are unknown). Pick: keep. The impeccable detector flags the stripes as decoration. That is a false alarm,
     because the stripes carry meaning.
5. **Outclassed copy.** Each outclassed card names its better card. The detail reads: "Unlikely to rise unless
   <card> is banned or leaves the format." No line says a card cannot rise.
   - Gain: honest words. Loss: none. Pick: keep.
6. **Hand-off to the pricing list.** The button reads "Open these in pricing list" (or "Open selected", or
   "Open all 1,062"). The button is primary only when a filter or a selection exists. After a press, a receipt
   shows beside the button: "Opened N cards in the pricing list as a filter. No price changed." It has an Undo.
   Nothing reprices and nothing is sent.
   - Gain: one step to act on a group, with a way back. Loss: the mockup assumes that the pricing list
     accepts a filter. Pick: keep. Owner grant: yes (it adds an entry point to the pricing list).
7. **Reprice-one-card slot.** Each row has a dashed "Reprice" button that is turned off. On hover and on focus it
   says that it comes in a later build and that nothing reprices from this screen.
   - Gain: the place is kept. Loss: a control that is turned off is on every row. Pick: keep it until
     the feature lands. You can remove the column with one edit.
8. **Share change in points.** The week column shows the change of deck share in percentage points. The card
   detail shows the 3-month share against the 7-day share as two bars. For example, Astral Heron falls from 39%
   to 19%, and Stupefy rises from 50% to 69%.
   - Gain: you compare the two shares at a glance. Loss: "points" is a small word to learn. Pick: keep.
9. **Card figures keep cents. Group totals are whole dollars.** Pick: keep.
10. **Disclaimer.** "Your own play analysis. Not a price, and not advice." It shows once in each pane that gives a
    signal reading.
11. **No-data state.** It shows "Read signals" as its one control. This assumes that a signal read can start from
    this screen. If it cannot, the control must lead to the place that starts it.

## Critique (impeccable, degraded: single context, no agent tool)

Fixed: a total under 1% showed as "0% of the money". The hand-off button was primary when nothing was chosen.
The header "Deck share, week" did not say that it is a change. The Qty and Price columns pushed the reprice
column out of view at 1440, so they are now one line under Held. "Read 2 days, high ago" read badly.
Hatching covered the label text, so it is now a band at the start of the label. At 820 the group chips were cut.
"1 sample rows" was wrong.
Open: there is no keyboard shortcut for range select in the table. The river's smallest bands are hard to hit
with a pointer, and the "Needs a look" chips are the way around that.
