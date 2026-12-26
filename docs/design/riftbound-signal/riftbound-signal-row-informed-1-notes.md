# Riftbound play signal, row layer: informed designer 1 notes

Mockup: `riftbound-signal-row-informed-1.html` in this folder. Designer kind: informed. It builds on the
signed-off `docs/design/pricing-suggest/list.html` frame and links the repo's own style sheets. The
spec it follows is `docs/specs/pricing-suggest.md` section 9d. Where 9d and the earlier explore set
(`riftbound-signal-directed-2`) disagree, this mockup follows 9d and says so below.

The one idea: the play read sits directly under the price field, in the band that the row's meta line
already makes. The mark starts at the field's left edge on every row, so the marks form one column at the
place the eye already is while pricing. No new column. No row grows.

Data: the explore set's `fixture.json` (21 cards), inlined because a page opened from disk cannot fetch.
Six cards are this mockup's own, numbered `SMP-101` to `SMP-106`: Gilded Watchpost and Ashen Courier
(old reads, 33 and 38 days), Quiet Harbor and Lantern Warden (no read), Riverglass Totem (a low-confidence
meta-dependent read), Warcaller's Horn (outclassed by Ironbound Gauntlet, raised by market moved). Every
price, count and date is a sample. Fixture cards are read "4 days ago", a sample.

Sizes: 1440 and 820, light and dark. `layout.py devices` printed `unknown`, so the sizes come from the
repo's CLAUDE.md.

## Deep links

Hash keys, joined by `&`. Each value is matched against a fixed list; nothing from the address is written
into the page.

- `s=open` (default): the full list, Warcaller's Horn opened.
- `s=list`: the full list, nothing opened.
- `s=float`: Frigid Jewel's price field has focus; the floating history card shows its play block.
- `s=filter`: the Play facet open, Outclassed picked, the bulk hint shown.
- `s=failed`: the play file is late or unreadable.
- `p=under` (default) or `p=reason`: where the play read sits (item 2).
- `t=light`, `t=dark`; `f=1440`, `f=820`; `hide=dir,words,counts,hint,float,key,reprice`; `notes=off`.

Example: `riftbound-signal-row-informed-1.html#f=820&t=dark&s=float`.

Focus ids for the waiting page: `play-under` (the opened row's play read), `play-open` (the opened read),
`play-filter` (the Play chip), `play-float` (the history card), `reprice-slot`. For the placement choice
(item 2), focus `play-under` in `p=under` and in `p=reason`: it is the same row's play read, drawn in each
place.

## Items

Each item: what it is, gain, loss, pick. The cull key is in brackets.

1. **The play read sits under the price field.** One 16px mark, then 2 to 6 plain words, in the
   20px band under the field and the From chip. At 1440 it spans the price, From and button columns from
   the field's left edge (about 300px). At 820 it takes the end of the refs line, from the field's left
   edge (about 210px). The name-line cells (Market, Lowest, Trend, price, From, buttons) move to the top
   of the row so the band is free.
   Gain: no column and no taller row on any row, priced by the rule or not; the mark is at one x down the
   list, next to the price being set. A fast pricer reads it without moving his eyes off the field.
   Loss: at 820 the refs line ends sooner, so its "in 30 days" tail truncates on most rows. At 1440 the
   figures sit on the name line, not centred in the row as today (`list.html` `.row > *`). A play phrase
   right under a price could be read as being about that price (item 9 answers this in words).
   Pick: as drawn. Departs from: `list.html`'s vertical centring of the figures.

2. **Fallback placement: the mark leads the reason line** [`p=reason`]. Directed-2's option A, drawn for
   comparison. Gain: the play read sits beside the price reason. Loss: every new copy priced by the rule
   gains a line, about 20px per row, and the mark column is far from the price field. Pick: under the
   price.

3. **Shape carries the group, never colour alone.** Filled disc staple; half disc meta-dependent; ring
   with bar outclassed; ring with slash banned; ring with question mark unknown; dashed ring with clock
   hands old read; dashed empty ring no read (spec 9d's shapes). Each mark has its group name as its title
   and accessible name. Pick: as drawn.

4. **Tone follows the spec.** Only outclassed and banned marks take warn. Staple and meta-dependent marks
   are plain ink. Unknown, old and no-read marks and words are quiet ink-3, dashed. No green anywhere.
   The words stay plain ink, so orange words still mean "the price needs you".
   Gain: missing is told by a broken outline and its own words ("No play read for this card", "Last read
   5 weeks ago"), never by the absence of a warning. Loss: a quiet dashed mark is easy to pass over.
   Pick: as drawn. Directed-2 drew missing reads in warn; this mockup does not, per spec 9d.

5. **The words never repeat the group name.** The group name shows once, in the Play facet (house rule
   ux-label-once). The row says what the play is: "In 69% of decks this week", "Follows Diana",
   "Hidden Blade does it better", "98 decks this week, too few to call". The full spec sentence is in the
   mark's title, the opened read and the history card. Pick: as drawn.

6. **Rising or falling** [`dir`]. A 10px arrow after the mark, where the card has deck counts and a flag.
   It shows on an Unknown read that has counts (Hunker Down, Skystrike Squadron), never on an old or
   missing read. Spec 9d says both "never shows on an unknown read" and "an unknown card can be rising:
   both show"; this mockup takes the second. Owner grant: yes.

7. **Low confidence shows as Unknown on the row.** Riverglass Totem leans meta-dependent at low
   confidence: the row shows the question-mark ring and "Too few decks to call"; the opened read says
   "Leans meta-dependent, low confidence". Per spec 9d. Pick: as drawn.

8. **Old after 21 days.** Per spec 9d (directed-2 used 30). The opened read says what the card was read
   as and that the read may no longer hold. Pick: as drawn.

9. **Beside the suggested price and the market-moved reason.** The price reason stays on its own line,
   first, unchanged. The play read sits in its own place under the field. Warcaller's Horn shows both:
   "Market up 24% since listed" and "Ironbound Gauntlet does it better". Its opened read restates the
   price reason and says the play read does not change the suggested price, its tick or its group.
   Frigid Jewel shows the other clash: a suggested lowering beside a rising meta read.
   Gain: two reasons, two places, neither cut by the other. Directed-2 put both on one line and cut the
   play words first. Pick: as drawn.

10. **Keyboard: no new Tab stop. D opens the read** [`key`]. The play read is a button with
    `tabindex="-1"`: a pointer opens it, Tab passes it. In a price field, D ("decks") opens and closes the full read
    under the row; Esc closes it; focus stays in the field. The field's alphabet is already closed to
    digits and every letter is a command (`app/src/Pricing.tsx` `onKey`: m, l from `SNAPS`; h, u, p, t,
    n). D is used by no screen's key list (`app/src/App.tsx` key sheet); G is not free, because it opens
    the Game field on Capture and answers a group on Review, and one key keeps one meaning. The field carries the play words as its accessible description, so a screen reader
    hears them on focus. ↑ and ↓ already move field to field (`onKey`), so the read under each field
    passes the eye as the owner walks the list.
    Gain: Tab-to-Tab pricing keeps its pace. Loss: D is one more key to learn; it is taught by the title,
    the history card and the opened read's foot. Owner grant: yes (a new field letter).

11. **The peek is the floating history card** [`float`]. Spec 9c opens it on field focus; a play block
    at its foot shows the mark, group name, the spec sentence and the rarity line. Gain: the full sentence
    is there on every Tab with no press. Loss: the card grows about 90px. Pick: keep.

12. **The Play facet, inside today's FilterBar** [`counts`]. One chip, "Play", carrying each mark and
    its count at rest; its menu lists the seven groups with their meaning and count, and is the key to the
    shapes. Multi-pick, like today's facets (`app/src/Pricing.tsx` `facetValueOf`, `countFacets`); a
    `play` key would be one more facet value. It is not the default, it keeps the three price groups, and
    it never moves a row between them. Gain: spec 9d's "A, with C's counts inside the FilterBar facet",
    with no second filter row (D311, filters are one kit control). Loss: the chip is about 300px wide at
    rest. Pick: as drawn.

13. **The bulk hint** [`hint`]. With Outclassed picked: "5 outclassed cards, $X at market." Nothing
    lowers a price. Pick: keep.

14. **No sort by play.** Spec 9d's taken pick. Filter, then the existing sort, gives the same view.
    Pick: no sort.

15. **The opened read.** Under the row, across the item to the last column: the mark and group, the spec
    sentence, the rarity line, the price reason beside it (on a suggested row), deck share as two bars
    (this week, 3 months) where counts exist, then better card, legend, what would change it, confidence,
    read age and number. The foot says once: "Card play only. It never sets a price, and it is not
    advice." Pick: as drawn.

16. **Reprice This Card** [`reprice`]. In the opened read's right column, which sits under the price
    field at 1440 (beside the read at 820). Disabled, with its reason in its title and in text beside it.
    Its build is lane `one-card-reprice`; this draws the place only. Pick: as drawn.

17. **A late or unreadable file** [`s=failed`]. One quiet dashed line above the list: "Play signal not
    loaded. Every card shows no read until it loads." with "Read Again". Every row shows the dashed empty
    mark with no words, so the sentence is not repeated 24 times; the Play facet hides, because it would
    change nothing (house rule ux-control-earns-place). Pick: as drawn.

18. **Rarity line.** "For a rare, play has moved price within weeks." or "For an uncommon, play affects
    how fast it sells, not its price." It shows in the opened read and the history card only, from the
    card's rarity (the fixture has no `moves` field). The row's meta line keeps today's parts. Pick: as
    drawn.

19. **Machine text stays off screen.** The fixture's `reason_note` and `must_change` show nowhere; the
    "what would change it" lines are rewritten in plain words per card. Pick: as drawn.

## Verdict per screen

- 1440 light, `s=open`: pass. Marks align at one x under the fields; rows keep today's heights.
- 1440 dark, `s=open`: pass. Warn marks and dashed marks read; no colour reads as safe.
- 820 light, `s=open`: pass, with item 1's loss (refs tail truncates; long outclassed words end in an
  ellipsis).
- 820 dark, `s=open`: pass, same loss.
- States also seen, each a pass: `s=float` 1440 light and 820 dark, `s=filter` 1440 light, `s=failed`
  1440 light and 820 dark, `p=reason` 1440 light (rule rows grow one line, as item 2 says).

## Critique (impeccable, run inline)

DEGRADED: single-context (no sub-agent tool for a designer). Assessment A ran first, then the detector.
The browser overlay was skipped, because a `file:` open in the built-in browser is refused; the renders
came from `shoot`. No snapshot was kept.

Assessment A. Specificity: grounded; the placement serves this owner's Tab-to-Tab pricing and nothing
else. Heuristics, 0 to 4: status 3, real world 3, control 3, consistency 3, error prevention 3,
recognition 2 (seven shapes to learn), efficiency 3, minimal design 3, error recovery 3, help 2 (the D key
is taught only in titles, the card and the open read). Total 28 of 40.

- P1, fixed: the reason-line evidence ran into its sentence ("listed.38 sold"); a space was added.
- P1, fixed: the opened read's "New" tag covered the row's reason line; it moved into the read's head.
- P2, fixed: the failed state printed "No play read for this card" on all 24 rows; rows now show the mark
  only, under one line that says why.
- P2, fixed: the failed state still showed the Play chip; it hides.
- P2, fixed: the opened read said "Outclassed" twice (title and sentence); the sentence lost its prefix.
- P2, fixed: rarity in the meta line truncated the copies count; rarity moved to the opened read.
- P2, open: at 820 the refs line truncates (item 1).
- P3, open: a play phrase under a price may read as a price reason (item 1, Input Needed).

Assessment B, the detector and `label_once`:

- `tiny-text` (10px): the mockup's dashed tags and the kit's keycap. The tags are not product; the keycap
  is `app/src/kit.css` `.bn-kbd`. Not fixed here.
- `overused-font` (Inter): the repo's `--bn-font-ui`. Outside this scope.
- `marquee`: `app/src/kit.css` `.bn-skeleton` shimmer, not drawn on this page; DESIGN.md names it as an
  exemption. False positive.
- `label_once`: every hit is today's row data (Floor, Live, Suggested, Near Mint, set names), as in
  `list.html`. No play word is hit.

## Input needed

- Item 6: show the direction arrow on an Unknown read with deck counts? Owner grant: yes.
- Item 10: the D key in the price field. Owner grant: yes.
- Item 1: is a play phrase directly under the price field clear enough as "play, not price"? The answer
  in words is the opened read and the facet's footer. If not, `p=reason` is the fallback.
- The critique's closing questions: should the quiet dashed marks for missing reads be stronger (spec
  9d says quiet)? Should the Play chip show its counts at rest, or only in its menu (`hide=counts`)?
