# Riftbound play signal, densest row: notes

Mockup: `riftbound-signal-directed-2.html` in this folder. Designer kind: directed. Direction: densest
possible row. One glyph plus one short phrase in the existing reason slot, no new column, no new row
height. The detail lives in the floating history card and a row-open panel.

Base: the signed-off `docs/design/pricing-suggest/list.html` frame, and today's `PricingRow` in
`app/src/Pricing.tsx`. The only change to the row is inside its reason line (`.pricing-reason`).
Data: `fixture.json` here, 21 cards. Four cards are this mockup's own, numbered `SMP-001` to `SMP-004`:
Tidecaller Shrine and Ember Courier (stale), Hollow Lantern and Vault Sentry (no read). Sizes: 1440
and 820, light and dark (`layout.py devices` printed `unknown`; the sizes come from CLAUDE.md).

Deep links (hash keys, joined by `&`): `f=1440` or `f=820` for one frame, `t=light` or `t=dark`,
`s=open` (default: King's Edict opened), `s=list` (nothing opened), `s=float` (floating card on King's
Edict), `s=filter` (key pressed on Outclassed), `hide=<key>,...` for culled options, `notes=off`.
Focus ids for the waiting page: `signal-key`, `signal-slot`, `signal-panel`, `signal-float`.

Each item: what it is, gain, loss, pick. The cull key is in brackets.

1. **The glyph leads the reason line.** One 16px glyph per group, at the item column's left edge on
   every row. Gain: the glyphs read down the list as a column without taking a column; the owner scans
   one x. Loss: a glyph beside a price reason can read as part of that reason. Pick: glyph first.
2. **Shape carries the group, not colour.** Staple: filled disc. Meta-dependent: half disc.
   Outclassed: ring with a bar. Banned: ring with a slash. Unknown: ring with a question mark. No read:
   dashed empty ring. Stale: dashed ring with its group's mark inside. Gain: legible without colour,
   and each group word shows once on the screen (house rule ux-label-once). Loss: seven shapes to learn;
   the key and each glyph's title and accessible name teach them. Pick: as drawn.
3. **Tone.** Staple and meta-dependent glyphs are quiet ink: staple is never green, so no row reads as
   "safe". Outclassed, banned, unknown, stale and no-read glyphs are warn. The words stay in plain ink;
   orange words keep today's meaning, "the price needs you" (comment in `PricingRow`: colour marks a
   problem). Gain: missing never reads as safe, and warn words stay rare. Loss: in Going at the rule
   about half the glyphs are warn. Pick: as drawn.
4. **One phrase, priority rule** [`trail`]. With no price reason, the play phrase takes the slot:
   "In 69% of decks this week", "Hidden Blade does its job better", "No play read for this card". With a
   price reason, the price reason keeps its words and a 2 to 3 word play phrase follows it ("Falling
   play", "Rides on Draven", "Read 38 days ago"). The ellipsis cuts the play words first. Gain: fits one
   line at 820 on every sample row. Loss: on a reasoned row the full play phrase is in the title, the
   panel and the floating card only. Pick: as drawn.
5. **Rising or falling** [`dir`]. A 10px arrow after the glyph, only where the fixture's `flag` says
   rise or fall. Gain: answers the brief's direction question with no word. Loss: one more shape. Pick:
   keep.
6. **Row height.** A row with a price reason today keeps its height. A row that had no reason (a new
   copy at the rule) gains the reason line, so every Riftbound row is today's reasoned-row height and the
   list is uniform. Departs from: the direction's "no new row height" for those rows. Alternative not
   drawn: the glyph at the end of the meta line on those rows; it breaks the one-x glyph column. Owner
   grant: yes.
7. **Key and group filter** [`key`]. One line above the captions: each glyph, its group name and its
   count. A press filters the list to that group (`s=filter`) and keeps today's price groups. It ends
   with "Card play only. Never a price, and not advice." Gain: the legend, the filter and the bulk hint
   are one control, and a filtered group can be locked or priced row by row. Loss: one more line on the
   page. Filtering by an outside signal widens spec section 4b's "a slot, not a trigger". Owner grant:
   yes.
8. **No sort.** The list keeps its three price groups (spec section 3). A sort by play would move rows
   the owner did not move (D313, nothing moves unless moved). The filter does the job. Pick: no sort.
9. **The play read never moves a row between price groups, and never sets a price or a tick.** The send
   bar says so once. Gain: the spec's "a signal is never a price" holds by shape. Pick: as drawn.
10. **Row-open panel** [`panel`]. The whole reason line is one button (40px press over the row's own
    padding, so the row grows nothing). It opens a panel under the row: the group, direction,
    confidence and read age as pills; the fixture's reason rewritten in plain words; share of top decks,
    this week against 3 months, as two bars with the counts; legend tie; number. Esc and the close
    button close it, and focus returns to the reason line. Gain: all detail one press away, none on the
    row. Loss: a press on a price reason opens the play read, not a price read. Pick: as drawn.
11. **Honest words for outclassed.** "Unlikely to rise unless Hidden Blade is banned or leaves
    Standard." The better card is a link to its own row. Never "cannot rise". Meta-dependent cards say
    "What would change it:" from the fixture's `must_change`. Pick: as drawn.
12. **Missing, low and stale reads.** Unknown: a question-mark glyph and "No read yet" or "New set, no
    play to read yet"; a Low confidence pill in warn. Stale: dashed ring and "Read 38 days ago"; the panel
    says the read may no longer hold. No read: a dashed empty ring and "No play read for this card"; the
    panel says this is not a sign the card is safe to hold. The stale line is 30 days, a sample. Owner
    grant: yes.
13. **Floating history card play block** [`float`]. Below today's 90-day chart (spec section 9c): the
    glyph, group, phrase, the outclassed sentence where it applies, and "Open the Play Read". Gain: the
    play read shows when a price field takes focus, so it sits beside the price decision. Loss: the card
    grows about 100px. Pick: keep.
14. **Reprice slot** [`reprice`]. In the panel's foot: "Reprice This One Card", disabled with its
    reason on hover, on focus and in text beside it. Its build is a separate lane. Pick: draw the place
    only.
15. **Market and prices.** Fixture market prices run through list.html's sample rule (market less 5%,
    floor $0.49). Most cards land on the floor; that is what the rule does to cents cards. Live "Now"
    prices are samples. Astral Heron ($48.92) sits in Needs you by the value line, with a falling staple
    read beside its price reason: the clearest case of signal next to price.
16. **Machine text.** The fixture's `reason_note` (W2/W3/W4 shares) shows on no screen. The panel
    rewrites it in plain words.

Critique fixes made: outclassed and banned words moved from warn to plain ink (item 3); the unknown
glyph gained a question mark so it no longer matched stale; chart labels moved from 10px to 12px.
