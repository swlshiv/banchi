# Riftbound play signal, keyboard-first row: notes

Mockup: `riftbound-signal-row-directed-1.html` in this folder. Designer kind: directed. Direction:
keyboard-first. No column, and no extra line on a quiet row. The play read shows when a price field
takes focus, beside the floating history card (spec `pricing-suggest.md` section 9c), and moves with
Tab. Only outclassed, banned and old reads leave a mark on a resting row.

Base: the signed-off `docs/design/pricing-suggest/list.html` frame and row, unchanged except for the
mark after the name. Rules: spec `pricing-suggest.md` section 9d. Data: `fixture.json` (21 cards),
inlined, since a page opened from disk cannot fetch it. Four cards are this mockup's own: Glass Orchard
and Rustwing Herald (old reads), Quiet Ferryman and Lantern Moth (no read), numbered `SMP-101` to
`SMP-104`. Primal Strength's market is $1.29 here, not the fixture's $0.29, to draw an outclassed card
that market moved raises. The fixture's `reason_note` shows nowhere: it is machine text, and one note
says "cannot". Every line is composed from the fields, by the 9d templates. Prices run through
list.html's rule (market less 5%, floor $0.49).

Sizes: 1440 and 820, light and dark. `layout.py devices` printed `unknown`; the sizes come from
CLAUDE.md.

Deep links (hash keys, joined by `&`; each is compared only with a fixed literal):
`s=focus` (default; Primal Strength's price field), `s=rest`, `s=tab` (Stupefy, a quiet staple row),
`s=unknown` (Hunker Down), `s=old` (Rustwing Herald), `s=none` (Quiet Ferryman), `s=open` (full read
in Primal Strength's row), `s=filter` (Play facet set to Outclassed), `s=failed` (signal not loaded);
`f=1440` or `f=820`; `t=light` or `t=dark`; `hide=<key>,...`; `notes=off`.
Focus ids for the waiting page: `play-mark`, `play-legend`, `play-read`, `play-facet`, `play-open`,
`play-reprice`, `play-failed`. The page is partly live: focus any price field and the read follows it; `Alt+Down`, `Alt+Up` and
`Esc` work. `Alt+Enter` is drawn by `s=open` only.

Each item: what, gain, loss, pick. The cull key is in brackets.

1. **The read lives on focus** [`read`]. When a price field takes focus, a play read card opens
   beside today's floating history card, above the row, over rows already priced. Both cards take no
   focus, so Tab goes on through the tick, name, door and lock to the next price field (9c), and the
   pair moves with it. The field's `aria-describedby` points at the read, so a screen reader hears it
   on focus. Gain: the read sits beside the price decision, at the moment of the decision, and the
   resting list looks as it does today. Loss: on a quiet row the owner sees nothing until he lands on
   it; a scan by eye down the list shows only the three marks. Pick: as drawn.
2. **Beside, at both sizes.** At 1440 the read is 320px and the history card 560px. At 820 they are
   276px and 384px and still fit side by side (708px of list). The pair sits bottom-aligned, so a
   short read (no read, failed) hangs at the row's end, not at the top. Gain: one shape at both sizes.
   Loss: at 820 the read is narrow, and the outclassed sentence runs to three lines. Pick: beside.
3. **Marks on resting rows** [`marks`]. Only outclassed (ring with bar, warn), banned (ring with
   slash, warn) and old read (dashed ring with its old group inside, quiet ink) draw a 16px glyph after
   the name, inside the name line's 40px. No row gains a line or height. The glyph is not a tab stop;
   a press on it focuses the row's price field. Its accessible name and title name the group. Gain:
   the three reads that argue against holding a card show at a glance. Loss: seven shapes become
   three on the list, but the read card and facet still use all seven. Pick: as drawn.
4. **A missing mark is not a clean read** [`legend`]. Owner grant: yes. Departs from: 9d's
   "a missing, stale or low-confidence signal never reads as safe" and its "unknown and none draw
   dashed" on the row. Under this direction a staple, a meta-dependent card, an unknown card, a
   low-confidence card and a card with no read all rest with no mark, so they look alike. The
   mitigation: one quiet line above the captions: "No mark means nothing is flagged, not a clean
   read." Unknown and no-read reads draw dashed and quiet in the read card. Gain: the direction holds,
   and nothing on a resting row says "safe". Loss: a card with no read is found only by focus or by the
   Play facet's "No read" count. Alternative: also mark unknown and no read on resting rows (then five
   marks, and about a third of a Riftbound list carries one).
5. **Group words and reason lines.** The group word shows once, in the read card's heading (and in
   the facet menu when it is open); a row shows only the shape (house rule ux-label-once). Lines follow
   9d: staple "In 19% of decks this week, down from 39% over 3 months"; meta-dependent "Follows Draven,
   Glorious Executioner: rises when it wins more events"; outclassed "Punch First does the same job
   better. Unlikely to rise unless Punch First is banned or leaves Standard"; banned "Banned in
   Standard"; unknown "Too few decks to call", with counts when there are some; old "Read as outclassed
   5 weeks ago. Not read since, so the read may no longer hold"; none "No play read for this card. A
   missing read says nothing about how it plays". The better card is named, never "it". The rarity line
   follows from `moves`. Pick: as drawn.
6. **Rising or falling** [`dir`]. An arrow and "Play rising" or "Play falling" at the read card's
   head, only for a card with a 7-day deck count. Owner grant: yes. 9d says direction "never shows on
   an old or unknown read" and, two sentences later, "an unknown card can be rising: both show". The
   mockup shows it on Hunker Down and Skystrike Squadron (unknown, rising) and never on an old read.
   Pick: show; the owner rules which sentence stands.
7. **Keys** [`jump`, `open`]. Focus stays in a price field, so no letter key can be used. `Tab` and
   `Shift+Tab`: today's order. `Alt+Down` and `Alt+Up`: go to the next or previous marked row's price
   field; nothing moves (D313, nothing moves unless the person moved it). `Alt+Enter`: open the full
   read in the row. `Esc`: close the cards; focus stays in the field (9c). The read card's foot lists
   them. Owner grant: yes (new key bindings on the pricing screen). Gain: an outclassed sweep with no
   mouse and no filter. Loss: two chords to learn; on macOS, Option+Down in a text field moves the
   caret to the end today, which this replaces in the price field only.
8. **Play facet in the FilterBar** [`facet`]. One chip, "Play", beside Market price (D311, filters
   are one kit control). Its menu lists each group with its glyph and count, and "Every card".
   It doubles as the legend for the seven shapes. The menu's foot says the file's age. Not the
   default. Pick: as drawn.
9. **Bulk hint** [`hint`]. With a group chosen, the FilterBar count reads "4 cards, $1.58 at market.
   Nothing here lowers a price." The figure is the sum of market prices. Pick: as drawn.
10. **No sort by play.** Spec 9d's pick: the sort holds one key (`app/src/kit/data.tsx` `SortValue`).
    `Alt+Down` and the facet do the job. Pick: no sort.
11. **Beside the suggested price and the market-moved reason.** The price reason line stays first and
    unchanged; the play read never enters it. Primal Strength shows both: "Market up 30% since listed"
    on the row, "Outclassed ... For a rare, play has moved price within weeks" in the read beside it.
    The read never changes From, the tick, the group or the send figures. The read card's foot says
    "Card play only. It sets no price." Pick: as drawn.
12. **The full read, opened** [`open`]. `Alt+Enter` opens a panel under the row: the group, the
    sentence, the rarity line, "What would change it" where the file has one, and facts (better card
    with its number, legend tie, decks this week and in 3 months, confidence, read age). The panel is
    a subgrid of the row. Close by its button or `Esc`. Gain: every field one chord away. Loss: no
    mouse door on a quiet row; the mouse reaches it by focusing the price field. Pick: as drawn.
13. **Reprice this card** [`reprice`]. In the opened row, directly under the price field (9d: beside
    the price field). Drawn as a place only: `aria-disabled`, focusable, its reason in its title and in
    text under it: "Comes in a later build. It will ask the suggestion rule about this one card. The
    play read is shown beside it, never fed into it." Lane `one-card-reprice` builds it.
14. **Old read age.** 21 days, from 9d. Rustwing Herald (34 days) and Glass Orchard (63 days) are old.
    Their read card is dashed, and the direction is never shown.
15. **Failed load** (`s=failed`). The legend line becomes "Play signal not loaded: the file is 12
    days old. Every row shows No read until it loads." with a "Read the file again" button (house rule
    ux-no-dead-end). No row carries a mark, the Play chip is disabled with its reason, and a focused
    read says the signal did not load. Old groups never look current.
16. **No green.** Staple and meta-dependent draw in quiet ink. Only outclassed and banned take warn.
    No colour means "safe".

## Critique (impeccable, run on this mockup)

⚠️ DEGRADED: single-context (no sub-agent tool exposed to a designer). Assessment A ran first, from
the renders; Assessment B (the detector) ran after it. Browser overlay: not run; a `file:` page in the
built-in browser is refused (guard `agent-browser-file-open`).

Detector: 4 findings. Fixed: chart axis text at 10px, now 12px. Left: 10px "Today:/New:" tags
(mockup layer only, hidden by `notes=off`); "overused font Inter" and the shimmer "marquee" come from
the repo's own `tokens.css` and `kit.css`, false positives for this mockup.

Design review findings:
- P1, fixed in scope as far as the direction allows: a quiet row with no read looks like a staple
  row. Mitigated by the legend line and the dashed read card; the rest is item 4, for the owner.
- P2, fixed: a short read card stretched to the history card's height and left a blank block. Now
  bottom-aligned.
- P2, fixed: the outclassed panel said the better card twice ("What would change it" repeated the
  sentence). Now the turn line shows only the file's `must_change`.
- P2, fixed: "For a uncommon". Article now follows the word.
- P2, fixed: the Reprice slot sat at the row's right edge, not under the price field.
- P3, left: the facet menu draws "Old read" with a staple dot inside; an old read has no one group.
- P3, left: at 820 the read card's key hints take three lines.
- Label check (`label_once.py`): new hits are key caps ("Alt", 3) and "No count" (fact data). The
  other hits are today's row data.

Scores (Nielsen, 0-4): status 3, real world 3, control 3, consistency 3, error prevention 4,
recognition 2 (three new shapes and two chords to learn), efficiency 4, minimalism 4, recovery 3,
help 2. Total 31/40.

## Input Needed

- Item 4: a resting row shows no mark for unknown, low-confidence and no-read cards. Owner grant: yes.
- Item 6: direction arrow on an unknown read; 9d contradicts itself. Owner grant: yes.
- Item 7: new key bindings `Alt+Down`, `Alt+Up`, `Alt+Enter` in the price field. Owner grant: yes.
- Critique questions: would the owner rather see unknown cards marked too, at the cost of a busier
  list? Should `Alt+Down` also stop on rising cards?
