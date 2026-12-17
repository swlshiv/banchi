# Riftbound play signal, analysis layer, selection first: notes

Mockup: `riftbound-signal-analysis-directed-1.html` in this folder. Designer kind: directed. Direction:
selection first. The screen is a workbench of a few large linked panels. Every panel can select. The
selection always shows in a tray, and one press opens it in `#/pricing` as a filter.

Base: the signed-off `docs/design/pricing-suggest/list.html` frame (shell, ribbon, cull strip, the repo's
four style sheets), spec `docs/specs/pricing-suggest.md` section 9d (groups, reason lines, fences, stale
rules), and the row-layer shapes of `riftbound-signal-directed-2`. Data: the 21 cards of `fixture.json`,
inlined, plus five of this mockup's own (`SMP-101` to `SMP-105`): two old reads (Gloamwood Archer,
Ashen Herald) and three cards with no read (Brine Lantern, Quarry Golem, Starfall Relic). Copies held,
read ages and last week's groups are samples: the fixture has none of them.

Sizes: 1440 and 820, light and dark. `layout.py devices` printed `unknown`, so the sizes come from the
repo's CLAUDE.md. With no `f=`, the page draws one frame at the window's width.

Deep links (hash keys, joined by `&`; each is matched against a fixed literal):

- `#s=first` (default): nothing selected; Astral Heron open in the detail pane.
- `#s=selected`: one selection made: Outclassed and Old read from Stock by Play, and Starfall Relic
  ticked in the list. King's Edict open.
- `#s=handoff`: Pricing, opened on that selection.
- `#s=empty`, `#s=failed`, `#s=late`, `#s=loading`.
- `t=light` or `t=dark`; `f=1440` or `f=820`; `hide=plot,changes,detail,tail,bars`; `notes=off`.

Focus ids for the waiting page: `tray`, `panel-stock`, `panel-plot`, `panel-changes`, `panel-list`,
`panel-detail`, `handoff-band`, `nav-play`.

Each item: what it is, gain, loss, pick. The cull key is in brackets.

1. **Five panels, in two rows.** Top: Stock by Play (left) and Price Against Play (right), equal in
   height at 1440. Then Since Last Week, full width, as five tiles. Then Cards, full width, with the
   detail pane on its right. At 820 everything is one column. Gain: the owner reads the split and the
   plot side by side; few, large panels, as the direction asks. Loss: the list starts below the fold at
   1440 (about 1,030px down). Pick: as drawn.

2. **The tray** (`tray`). It sits sticky under the ribbon, where Pricing's send bar sits, and it never
   sends. It lists each selection term as a chip: a group, a change, a plot area or one card. Each chip
   has its own remove press. It shows the union's cards, copies and dollars at market, a Clear press and
   "Open N Cards in Pricing". The line under it says "Nothing here changes a price." Gain: the selection
   is always in view and always says how it was made. Loss: about 110px of sticky height at 1440, 130px
   at 820. Pick: as drawn.

3. **Terms add up, they do not narrow.** A second press adds cards (Outclassed, then Old read, gives
   both). Unticking a card takes it out of whichever term brought it in. Gain: "outclassed and banned"
   is two presses. Loss: there is no "outclassed AND over $0.50" in one gesture; the plot area and the
   list's sort cover it. `pipeline/selection.py` narrows only ("every term narrows and none widens"), so
   this screen resolves its union to named cards before the hand-off and never sends its terms. Pick:
   add up.

4. **Stock by Play** (`panel-stock`). It answers question 1 first: one row per group with cards, copies
   and dollars at market, and a total. It is the key to the shapes, the group filter and the selector
   in one. The four read groups sit on top. Unknown, Old read and No read sit under one line that says
   how much money has no current call ("$24.04 of your $113.29"). Gain: missing reads are a visible sum,
   never folded into Staple. Loss: none found. Pick: as drawn.

5. **Dollar bars** [`bars`]. A thin bar under each group row, scaled to the largest group. Outclassed
   and Banned bars are warn; thin, old and missing bars are hatched. Gain: the split reads at a glance.
   Loss: the hatch is a repeating gradient that the detector flags as decoration; here it carries
   meaning. Pick: keep.

6. **Price Against Play** [`plot`] (`panel-plot`). Each card at its market price (log scale, $0.05 to
   $50) against its share of decks this week (square-root scale, 0 to 75%). Cards with no deck count sit
   in five narrow lanes at the left, by price only, under their group's shape: they never sit on the play
   scale. A drag selects an area; a press on a mark opens it. Marks outside the selection dim. Gain: the
   question "what do I hold that is priced high and rarely played" is one drag. Loss: most stock sits
   under $0.50, so the lanes crowd; and a plot of money against play drifts toward advice, which spec
   9d holds against option E. The panel says "A place on this plot is a play fact, not a price." No zone
   is named. Verdict: it earns its place only on this screen, which sets no price. Owner grant: yes
   (spec 9d's recommendation names money-against-play as a reason against option E).

7. **3-month tails** [`tail`]. A line from a card's 3-month share to this week's. Gain: direction shows
   as length, with no word. Loss: overlap in the 10% to 25% band. Pick: keep.

8. **Since Last Week** [`changes`] (`panel-changes`). Five tiles: Rising, Falling, Changed Group, First
   Read, Went Old. Each names its cards and selects them. Gain: question 2 answered with names, one press
   to act on. Loss: "Changed Group" and "Went Old" need last week's read kept; the signal file holds only
   this week's. Owner grant: yes (the research session must keep last week's group and read date per
   card, or Banchi must keep last week's file).

9. **Cards list** (`panel-list`). One flat list, most money at market first. Columns: tick, shape and
   direction, card, copies, market, at market, decks this week, deck share (this week over 3 months, two
   bars), read age. At 820 the decks and read columns go. The list is the plot's text equivalent. Gain:
   every number visible, as a research workspace should. Loss: a long list; the search narrows it.
   Pick: as drawn.

10. **Card detail** [`detail`] (`panel-detail`). The full read of the pressed card: group and direction,
    the composed reason line, decks in 3 months and 7 days, legend tie, what would change it (rewritten
    in plain words from `must_change`), confidence, read age, copies held, and the rarity line. Presses:
    "Add to Selection" and "Price History" (Today: `#/product`). At 1440 it sits beside the list; at 820
    it opens under the pressed row. Pick: as drawn.

11. **Shapes and tone, from the row layer.** Filled disc staple, half disc meta-dependent, ring with bar
    outclassed, ring with slash banned, ring with question mark unknown, dashed ring with a dot old read,
    dashed empty ring no read. Only outclassed and banned are warn. Unknown, old and none are quiet ink-3
    and dashed. No green anywhere; the selection is accent, its documented job. Pick: as drawn.

12. **Honest words.** Outclassed: "Outclassed: Hidden Blade does the same job better. Unlikely to rise
    unless Hidden Blade is banned or leaves Standard." No advice word on the page. The fence shows once,
    in the lede: "Card play only: never a price, and not advice." The fixture's `reason_note` (it holds
    "cannot", W2/W3 shares) and its raw `must_change` text show nowhere. No-read and unknown detail panes
    say "No read is not a sign of steady play" and "Too few decks to call is not steady play". Pick: as
    drawn.

13. **The hand-off** (`handoff-band`). "Open 7 Cards in Pricing" goes to `#/pricing` with the selection
    frozen as named cards. Pricing shows a band: "Showing the 7 cards you selected on Play", with "Back
    to Play" (the selection is kept) and "Show Every Row". The rows keep their price groups, their From
    chip and the row layer's play line. Gain: a new weekly read cannot change what lands in Pricing.
    Loss: a card that becomes outclassed next week does not join. Alternative not drawn: a Play facet in
    the FilterBar (spec 9d, D311 filters are one kit control), which follows the live group. Owner grant:
    yes (Pricing gains a filter fed by an outside signal; spec 9d calls the signal "a slot, not a
    trigger").

14. **Send scope in the hand-off.** Today a filter on `#/pricing` narrows the view, not the send: the
    drawn list is `app/src/Pricing.tsx` `drawn` (it calls `filterRows`), while the send figures come from
    `progress`, which loops over every row, and `tally` shows those. The band says so: "This narrows the
    list only. Send still sends every ready row, shown or not, as a filter does today." Pick: keep today's
    behaviour (shared rule `building-port-keeps-behaviour`).

15. **Where the screen lives** (`nav-play`). Drawn as `#/play`, nav label "Play", last in the Library
    group. Departs from: the argument of D105 (the markdown sheet stays in Pricing) in `app/src/App.tsx` (comment above `ROUTES`, "a second pricing
    route would be two screens for one job"). The argument for a route: this screen sets no price and
    studies stock, like Inventory. Other places: a lens, `#/pricing?view=play`, which follows D105 and the
    `?markdown=` lens; or off-nav like `#/product` (D227, the product view is off-nav), reached from Pricing's header and the palette.
    A new route also moves the `route census` and `route rosters` rows of `make docs-audit`. Owner grant:
    yes.

16. **Empty, failed and late.** Empty (`s=empty`): no Riftbound cards held. One sentence, one press,
    "Open Inventory"; no panels, no tray. Failed (`s=failed`): a warn line "Play signal not loaded", Read
    Again, and "What the server said" closed. Every card shows No read; deck counts and shares clear; the
    plot and Since Last Week say there is nothing to show without a current read. Late (`s=late`): the
    same, with "The newest weekly read is 12 days old" (spec 9d: late after 10 days). Loading (`s=loading`):
    every panel at its loaded size with kit skeleton rows, and the tray says the read is in flight. Pick: as drawn.

17. **Direction on an unknown card.** Spec 9d says direction "never shows on an old or unknown read",
    and also "an unknown card can be rising: both show". The fixture flags two unknown cards (Hunker
    Down, Skystrike Squadron) as rising. Drawn: both show. Owner grant: yes (the spec contradicts itself;
    one sentence must go).

18. **Old read hides its deck share for this week.** An old read keeps its 3-month share in the list
    and sits in the Old read lane of the plot, never on the play scale. Gain: an old position never looks
    current. Pick: as drawn.

19. **Rarity line.** The detail pane says what play moves, from the file's `moves` field: "For a common
    or uncommon, play affects how fast it sells, not its price" or "For a rare or epic, play has moved
    price within weeks". Pick: as drawn.

## Critique (impeccable, run inline)

DEGRADED: single-context (no sub-agent tool for a designer). Assessment A ran first, then the detector.
The browser overlay was skipped, because a `file:` open in the built-in browser is refused.

Assessment A. Specificity: grounded. The lanes for cards with no deck count, the "no current call" sum
and the frozen hand-off exist only for this job. Heuristics, 0 to 4: status 3, real world 3, control 3,
consistency 3, error prevention 3, recognition 3, efficiency 2 (no keyboard path into plot marks; no
shortcut), minimal design 3, error recovery 3, help 2 (the shapes are taught only by Stock by Play and
titles). Total 28 of 40.

- P1, fixed: in the failed state the list still showed deck counts and shares from a read that did not
  load. They now clear.
- P1, open: the plot lanes crowd under $0.25, and marks overlap (wider jitter helped, not solved).
- P2, fixed: at 820 the detail pane sat under the whole list, far from the pressed row. It now opens
  under the row.
- P2, fixed: the empty tray showed "0 cards, 0 copies, $0.00"; the sums now hide until something is
  selected.
- P2, fixed: the plot's name label sat on Astral Heron's tail; it moved above or below the mark.
- P2, open: plot marks take no keyboard focus. The list is the text equivalent.
- P3, fixed: Since Last Week names cut off with no way to read them; each tile now carries the full list
  as its title.

Assessment B: the detector found two items. "Auto-scrolling marquee" is the kit's `.bn-skeleton`
shimmer in the linked `kit.css`, drawn here only in the loading state, where the shimmer marks a load in flight: kept. "Repeating-gradient
stripes" is the hatch on thin, old and missing reads (item 5): kept, it carries meaning. `label_once`
named "copies", "cards", "at market", "read" and "outclassed": the first three are column captions of two
tables and the tray's figure units; "outclassed" is the opened card's own group, data. The detail pane's
"Copies" row became a sentence.

## Input needed

- Item 6, the plot of price against play: keep on this screen? Owner grant: yes.
- Item 8, last week's read must be kept for Changed Group and Went Old. Owner grant: yes.
- Item 13, hand-off as frozen named cards, or a live Play facet. Owner grant: yes.
- Item 15, `#/play` in Library, a Pricing lens, or off-nav. Owner grant: yes.
- Item 17, direction on an unknown card. Owner grant: yes.
- From the critique: should a plot mark take keyboard focus, or is the list enough? Should the lanes
  give way to a single "No deck count" strip sorted by price?
