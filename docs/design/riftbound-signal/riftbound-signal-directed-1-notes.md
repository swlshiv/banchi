# Riftbound play signal on `#/pricing`: directed designer 1, notes

Mockup: `riftbound-signal-directed-1.html` in this folder. Designer kind: directed. Direction:
filter-first and sort-first. The signal is a control before it is a label. A strip of group counts
filters the list, and a sort orders by bet quality. Rows stay quiet.

Base: the signed-off one-list mockup `docs/design/pricing-suggest/list.html` and spec
`docs/specs/pricing-suggest.md` (sections 2, 3, 4 and 9, row "Outside signals"). Data:
`fixture.json` in this folder (21 cards). The designer added four sample cards: Hidden Blade and
Trifarian War Camp carry an old read; Long Sword and Punch First have no signal row. Their prices are
samples.

Each option has a press in the mockup's cull strip that hides it (`#hide=<key>`). "Pick" is the
designer's recommendation, not a ruling. "Owner grant: yes" marks a change to the spec or a ruling.

States (deep links): `#s=open` (default: the full list with Primal Strength opened), `#s=list`,
`#s=sorted`, `#s=outclassed`, `#s=missing`, `#s=empty`. Add `&t=dark` or `&t=light` for a theme, and
`&f=1440`, `&f=820` or `&f=both` for a frame. With no `f`, the page draws one frame for the window width.
Sizes: 1440 and 820, light and dark (the repo `CLAUDE.md` names them; the layout device list returns
`unknown`).

1. **The Play Signal strip** (`strip`). A panel between the FilterBar and the list. It holds one chip
   per group with its count: Staple, Meta-Dependent, Outclassed, Banned, Unknown, Old Read, No Read.
   Then two direction chips: Play Rising, Play Falling. One press filters the list. Several group
   chips combine. "All" clears them. Gain: the owner sees the whole stock's spread before any row, and
   one press answers "show me what is outclassed". Loss: a second filter row beside the FilterBar.
   Pick: keep.
   Departs from: D311 (filters are one kit control). The other form is a "Play Signal" facet chip in
   the FilterBar, with the same counts in its menu. That form hides the counts behind a press.
   Owner grant: yes.
2. **Stock bar** (`bar`). A thin bar under the chips. Each segment's width is that group's card
   count. Unknown, old and no read are hatched, so missing never reads as a solid group. Gain: the
   spread at a glance. Loss: one more line. Pick: keep.
3. **Market total per group** (`money`). One line under the bar: the sum of market prices per group,
   such as "outclassed $0.58". It is a sum of catalog market prices, never a price for a card, and
   the line says so. Gain: shows where the money sits. Loss: a dollar figure beside a play signal
   could read as a valuation. Pick: hide. It is the one item here that edges toward advice.
4. **Play column** (`col`). One glyph per row, after the photo: three bars. Staple has three solid
   bars. Meta-Dependent has two. Outclassed has one bar, in the warn tone. Banned has three empty
   bars under a red slash. Unknown has three dashed bars. Old Read has dashed bars with a warn dot.
   No Read has three flat stubs. The shape carries the group, and colour only adds to it. No group
   word repeats on the rows: the strip names each group once (house rule `ux-label-once`). The glyph is
   a button: it opens the read (item 9), and its accessible name and hover title give the group.
   Gain: rows stay quiet and still scan. Loss: the owner learns seven shapes, with the strip as the key.
   Pick: keep.
5. **Missing never reads as safe.** Unknown, low confidence, old read and no read each draw as dashed,
   hatched or flat: never as solid bars. An old read does not count under its last group. Old Read
   says "Treat it as unknown until the next read." A low-confidence read of any group would draw its
   bars dashed. The fixture has no such row, because every low read in it is Unknown. In the Play
   Signal sort these rows go last in both directions. That is the rule today's sort uses for a row with
   no market price (`app/src/Pricing.tsx`, the sort-within-group comment). Old means older than 14
   days. That figure is a sample. Owner grant: yes. Open: what age makes a read old?
6. **Play rising and falling** (`dir`). An arrow beside the bars, and two chips in the strip. The
   sample rule: the 7-day share of decks against the 3-month share. Above 1.25 times is rising, and
   under 0.8 times is falling. It agrees with every `flag` in the fixture. The words always say
   "play", never "price", so a rising arrow is never read as a price forecast. Owner grant: yes.
   Open: the thresholds.
7. **The Play Signal sort** (`sort`). It is a new option in today's Sort field (`SORT_OPTIONS` in
   `app/src/Pricing.tsx`), with the directions Strongest First and Weakest First. Strongest first runs
   Staple, then Meta-Dependent, Outclassed and Banned. Inside a group, rising play goes before steady,
   and steady before falling. Then the higher 7-day share goes first. It orders within each pricing
   group, as every sort does today (D277): Needs you stays on top. You said "bet quality"; the
   sort is named Play Signal, so the screen keeps one name for the thing. Pick: keep, and keep the name.
8. **Reason lines when filtered** (`whyf`). While a strip chip is on, each row shows its one-line
   reason under today's price reason, in quiet ink. Examples: "In 69% of decks this week, 50% over 3
   months." and "Punch First does the same job better. Unlikely to rise unless Punch First is banned
   or leaves Standard." At rest, no row carries a reason line. Gain: a filtered list explains itself.
   Loss: the filtered rows grow by one line. Pick: keep. Rejected: a reason line on every row at rest,
   because it breaks "rows stay quiet".
9. **The opened read.** The glyph opens a panel under its row. It holds the group, the read's age and
   its confidence, then the reason. Under the reason: the better card (a link to its row), the legend
   it is tied to, its decks this week and over 3 months, and what would change it. Today's price
   reason stays on the row line, above the panel and unchanged, so the signal sits beside it and never
   replaces it. Departs from: today's row has no opened state (`PricingRow` in `app/src/Pricing.tsx`).
   The other home is the floating history card (spec section 9c). Owner grant: yes.
10. **How this was read** (`how`). A closed disclosure in the read. It holds the research note
    verbatim, with its window codes such as "W3", so the owner can check the source (house rule
    `ux-machine-text-hidden`). Pick: keep.
11. **Reprice slot** (`reprice`). It is a disabled "Reprice This One Card" button in the read, with
    "Not built yet. Its place, for a later lane." A later lane builds it. Draw no price here. Pick:
    keep the place.
12. **Keep Off in the read** (`keep`). Today's hold (the row's lock and `HoldPanel`, whose reasons
    include `bullish`) shows again in the read. It has no hint text: a "hold this" nudge would be
    advice. Gain: the hold is one press from the evidence. Loss: two controls do one thing. Pick:
    hide. The lock is already on the row.
13. **No word of advice.** No screen string says buy, sell or invest, or that a card cannot rise.
    Outclassed always says "Unlikely to rise unless <the better card> is banned or leaves Standard."
    The strip says "Card play, never a price." A signal never moves a price, never makes a suggestion
    and never ticks a row: the send figures are unchanged by it.
14. **Riftbound only.** The mockup sets the Game filter to Riftbound, and the strip counts Riftbound
    cards only. With other games in the list, their Play cell stays empty, because no signal applies
    to them, and No Read is never drawn for them. Pick: the strip shows only while the list holds a
    Riftbound card. Owner grant: yes.
15. **Sample floor.** The mockup's floor is $0.10, not list.html's $0.49, so Riftbound commons show
    the rule at work. The floor is an owner setting. The repo holds no floor figure.

## Critique (impeccable, run on this mockup)

DEGRADED: single-context (no sub-agent tool exposed to a designer). Browser overlay skipped: the
built-in browser may not open a `file:` page, so the evidence is the detector and the `shoot` renders.

- Detector, 6 findings. Three said the mockup tags' text was under 11px. That is the mockup-only
  layer, raised to `--bn-fs-xs` anyway: fixed. Overused font (Inter): this is the repo's own face,
  outside this scope. Marquee: the kit's `.bn-skeleton` shimmer, which this page does not draw. A
  false alarm. Repeating stripes: the hatch on missing segments, on purpose (item 2).
- Fixed: the strip wrapped onto two lines once the market totals sat in the chips. They moved to one
  line (item 3). The opened read showed the row's price reason a second time, so the copy was
  removed. A Today/New tag covered the reason line. The Play glyph sat out of line with the photo at
  820. The dashed bars were too faint.
- Open: the strip is ten chips, past four choices. At 1440 the two direction chips wrap to a
  second line. The warn tone marks both Outclassed and an Old Read's dot. The disabled Reprice button
  is faint in dark, which is right for a disabled control, and its note carries the meaning.

## Input Needed

- Item 1: the strip as a second filter row, against D311. Owner grant: yes.
- Item 5: the age that makes a read old. Owner grant: yes.
- Item 6: the thresholds for rising and falling play. Owner grant: yes.
- Item 9: an opened state on a pricing row. Owner grant: yes.
- Item 14: the strip only while Riftbound cards are in the list. Owner grant: yes.
- Critique question: should Unknown, Old Read and No Read be one chip, "Can't Lean On", with the
  split shown inside it? That would put the strip at six chips.
