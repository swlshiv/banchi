# Riftbound play signal, analysis layer: informed designer 1 notes

Mockup: `riftbound-signal-analysis-informed-1.html` in this folder. Designer kind: informed. It is the
analysis layer: a new screen, `#/play`, that the owner opens between pricing sessions to study the
whole Riftbound stock by play signal. It reads the same signal file as the row layer (spec
`docs/specs/pricing-suggest.md` section 9d) and uses its group words.

Base: the signed-off `docs/design/pricing-suggest/list.html` frame and the repo style sheets
(`app/src/tokens.css`, `base.css`, `kit.css`). The glyph shapes are the row option's
(`riftbound-signal-directed-2.html` `glyph`), with section 9d's tones. The nav is today's, from
`app/src/App.tsx` `ROUTES` and its group list (`list.html`'s nav is stale).

Data: `fixture.json`'s 21 cards, inlined, plus four of this mockup's own (`SMP-001` to `SMP-004`):
Tidecaller Shrine (old read, 38 days), Ember Courier (old read, 23 days), Hollow Lantern and Vault
Sentry (no read). Copies held are invented: the fixture has none. Every figure is a sample.

Sizes: 1440 and 820, light and dark. `layout.py devices` printed `unknown`; the sizes come from the
repo CLAUDE.md.

Deep links (hash keys, joined by `&`; each value is matched against a fixed list):

- `#s=first` (default): nothing selected, Astral Heron's read open.
- `#s=selected`: the Outclassed group selected, King's Edict's read open.
- `#s=handoff`: Pricing, narrowed to the four selected cards, with Back to Play.
- `#s=failed`: the play file is late; every card shows No read.
- `#s=empty`: no play file yet.
- `t=light` or `t=dark`; `f=1440` or `f=820` for one frame; `notes=off` hides the dashed tags;
  `hide=bar,changes,history,plot,detail` hides culled options.

Focus ids for the waiting page: `play-totals`, `play-bar`, `play-changes`, `play-plot`,
`play-select`, `play-detail`, `play-handoff`.

Each item: what it is, gain, loss, pick. The cull key is in brackets.

1. **What the owner sees first: money by play group.** One sentence leads: "$147.21 held at
   market. $24.07 of it has no current play read." That figure counts Old read and No read only: an
   Unknown card has a current read, "too few decks to call". Under it, a money bar [`bar`] (segment width is
   dollars at market) and a group table: cards, copies, dollars at market, share of dollars, and the
   count rising and falling. Gain: answers "where is my money, by play" in one look, and missing
   money is never folded into a known group. Loss: in the sample one falling staple (Astral Heron,
   2 copies) holds 66% of all dollars, so the bar is mostly one segment. Pick: keep both; the bar is
   the one bold element, and the table carries the exact figures and the legend.
2. **The group word shows once.** The table names each group. Rows, the plot and the bar show the
   shape only (house rule `ux-label-once`). Gain: no word repeated 25 times. Loss: the shapes must be
   learned; the table is the key. Pick: as drawn.
3. **Tones follow section 9d, not the row mockup.** Only outclassed and banned take warn. Unknown,
   Old read and No read are quiet ink and dashed; in the bar and the table they are hatched and
   carry a left rule. No green, and no `--bn-ok` on the screen. Departs from: `directed-2` drew
   unknown and missing in warn. Gain: matches the spec's fence. Loss: missing reads quieter than
   outclassed. The lead sentence and the hatch keep it from reading as fine. Pick: spec tones.
4. **Since last week** [`changes`]. Five press lines: Play rising, Play falling, Read turned old
   this week, Group changed, First read. Each shows the cards and their dollars, and a press selects
   them. Rising and falling come from the file's `direction`. "Turned old" comes from `read_at` and
   the 21-day line. Gain: answers the weekly question without a second screen.
5. **Group changed and First read need last week's file** [`history`]. Section 9d's file has no
   prior group and no first-read date. These two lines need Banchi to keep the previous signal file,
   or the file to carry `prev_group` and `first_read_at`. They are drawn dashed as New. Owner grant:
   yes (a change to the signal file contract or a second machine file).
6. **Direction on an unknown read.** Section 9d says direction "never shows on an old or unknown
   read" and also "an unknown card can be rising: both show". Hunker Down and Skystrike Squadron are
   that case. Pick: show the arrow on an unknown read that has a deck count. The card read adds "Too
   few decks to call a group, but its share of decks rose this week". Never on an old read or no
   read. Owner grant: yes (it settles a spec contradiction).
7. **The plot: price against play** [`plot`]. Market price on a log scale (Astral Heron at $48.92
   sits beside cents cards) against share of decks in the last 7 days. A tail runs back to the
   3-month share, so a tail to the right means falling. Cards with no current deck share
   (outclassed, banned, unknown with no decks, old read, no read) sit in a "No deck share" strip, on
   the price scale only. No named zones. Gain: the only view that shows price and play direction
   together; a press opens a card's read. Loss: spec 9d rejected option E for plotting money
   against play. Most cards cluster under $1, and the strip marks overlap. Pick: keep as optional,
   cull first if the owner wants a lighter page. Does it earn its place? Only at 1440 and only for
   the few cards over $1. At 820 it is the first thing to cull.
8. **Card list.** One row per card, sorted by dollars at market: glyph and arrow, name, number,
   rarity, copies, market, dollars at market, 3-month and 7-day share, read age. The second line is
   the reason line, composed from the fields with section 9d's wording. The list is the text
   equivalent of the plot. Gain: dense, every number visible. Pick: as drawn. At 820 Market and
   3-month share drop.
9. **Read age shows only when it differs.** The page head says when the file was read. A row shows
   an age only when that card was read on another day; an old read is underlined dashed. Gain: no
   "2 days" on 23 rows. Loss: an empty cell must be learned as "same as the file". Pick: as drawn.
10. **Card read pane** [`detail`]. A pane at 1440, under its row at 820. It holds the full reason
    sentence, share bars for 3 months against 7 days, decks, better card, legend, confidence, last
    read, copies held, what would change it, and the rarity line. The fixture's `reason_note` and
    `must_change` are rewritten in plain words (house rule `ux-machine-text-hidden`). Gain: all
    detail one press away. Pick: keep.
11. **Selection.** A press on a group row, a bar segment or a change line selects its cards; the
    list narrows to them, all ticked. Unticking trims. With nothing pressed, a row's box selects one
    card. The selection bar says the count, copies and dollars, and "Nothing here changes a price".
    Its press is "Open 4 cards in Pricing". Off until something is selected, with its reason on hover.
12. **The hand-off is a frozen card list, by `keys`.** `pipeline/selection.py` `Selection` has
    store terms only (`box`, `bid`, `section`, `game`, `state`, `run`, `since`, `keys`), and its
    header says a term must not invent a grouping. A play group comes from an outside file. So the
    press sends the held copies of the selected set numbers as `keys`. Pricing shows a "From Play"
    banner and a pressed From Play chip in the FilterBar, with the four cards in their usual price
    groups and their reason lines (option A's row). The banner says the play group may change at the
    next weekly read and this list does not. Alternative not drawn: section 9d's FilterBar play facet,
    a live filter by group on `#/pricing`. Gain of keys: the list is what the owner saw, and no new
    grammar term. Loss: Pricing reads no selection today (`app/src/Pricing.tsx` has none), so the
    receiving side is builder work. Owner grant: yes (frozen keys against a live play facet; a play
    term in the selection grammar would depart from `pipeline/selection.py`'s rule).
13. **Back to Play.** The banner's Back to Play returns to `#/play` with the same selection and the
    same open card; the chip's close clears the filter and stays in Pricing. Pick: as drawn.
14. **Nav.** A new route `#/play`, labelled Play, in the Library group after Slabs, with page title
    Play (house rule `ux-one-plain-name`). Alternative: a tab inside Pricing. Gain of Library: the
    screen studies what is held, between pricing sessions, and is not a step of the pricing work.
    Loss: one more nav item. Owner grant: yes (a new route and nav item).
15. **Empty and failed states.** No file yet: one sentence and one control, "Look for the play
    file"; the page head drops the read date (house rule `ux-unknown-is-not-empty`). A late file
    (over 10 days) or an unreadable one: "Play signal not loaded" with Read the file again and a
    closed "What the server said". Every card shows No read, the money stays visible under No read,
    other groups show a dash, and the plot and changes hide. A failed load never leaves old groups
    looking current.
16. **Wording.** No buy, sell, invest, safe or good bet. Outclassed reads "Unlikely to rise unless it
    is banned or leaves Standard", never "cannot". The lede says once: "Card play only: never a
    price, and not advice." The rarity line states the research finding ("For rares and epics, play
    has moved price within weeks"), not an act.
17. **Reprice.** Not on this screen. This screen sets no price and holds no reprice slot; the slot
    lives in the Pricing row (section 9d, lane `one-card-reprice`).

## Critique (impeccable, run inline)

DEGRADED: single-context (no agent tool for a designer). Assessment A ran first, then the
detector. The browser overlay was skipped: a `file:` open in the built-in browser is refused.
Context came from `docs/DESIGN.md` and section 9d; the repo has no PRODUCT.md.

Assessment A. Specificity: grounded; the money split, the hatch for missing reads and the keys
hand-off belong to this product only. Heuristics, 0 to 4: status 3, real world 3, control 3,
consistency 3, error prevention 3, recognition 3, efficiency 2 (one fixed sort, no keys), minimal
design 2, error recovery 3, help 2. Total 27 of 40.

- Fixed: the read age showed "2 days" on 23 rows; it now shows only when it differs (item 9).
- Fixed: group table rows were pressable `tr`s with no role; each group name is now a button.
- Fixed: the empty state claimed a read date that did not exist.
- Fixed: the failed state repeated "No play read for this card" on every row.
- Fixed: the 820 card read landed beside its row instead of under it.
- Fixed: names truncated before their number and rarity.
- Open, P2: marks in the plot's No deck share strip still overlap where prices are close.
- Open, P3: the money bar's small segments (banned, 1%) are hard to press; the table row is the
  larger target.

Assessment B. Detector: 2 hits. "Auto-scrolling marquee" is `.bn-skeleton` in the repo's `kit.css`,
not this page: false alarm. "Repeating-gradient stripes" is the hatch that marks banned and missing
reads; it carries meaning, so kept. `label_once` on the renders: card names twice (list and pane)
and "Near Mint" and "Floor" in the Pricing rows are data, not labels. "Held" and "Read" were labels
and are fixed.

## Input needed

- Item 5: keep last week's file, or add prior-group fields to the signal file. Owner grant: yes.
- Item 6: show direction on an unknown read with a deck count. Owner grant: yes.
- Item 12: hand-off as frozen `keys`, against a live play facet. Owner grant: yes.
- Item 14: a new `#/play` route in Library. Owner grant: yes.
- Critique question: should the plot stay at all, given section 9d's reason for rejecting option E?
- Critique question: should the list default to the dollars sort, or to the group order of the table?
