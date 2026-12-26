# Riftbound play signal: blind designer 2 notes

Designer kind: blind. I saw no current screen, spec, tokens or other mockup. Type, spacing and radius
come from the house tokens. The colours are my own choice, with a light set and a dark set.

Mockup: `riftbound-signal-blind-2.html`. It opens from disk. The mockup bar picks the concept, state,
theme and frame width, and each concept has a Hide control. Deep links use the hash:

- `#c=ledger&s=loaded`, `#c=field&s=loaded`
- states: `s=loaded`, `s=loading`, `s=failed`, `s=filtered`, `s=empty`
- theme: `t=light` or `t=dark` (no `t` follows the system)
- `w=820` boxes the frame at 820 on a wide screen
- `marks=0` hides the dashed Today and New marks, `hide=field` or `hide=ledger` hides a concept

Sizes: 1440 and 820, light and dark. The repo's device list read "unknown", so the sizes come from
the brief.

Focus ids for the waiting page: `concept-ledger`, `concept-field`.

## Items

1. **Concept: Ledger.** The list stays one long table. Rows are grouped into four bands in the order
   of the job: Widely played, Follows the meta, Outclassed or banned, Data can't call. Each band head
   gives its meaning, its card count and the money held at market. A left rail filters by reading,
   direction and name. A press on a row opens the full reading.
   Gain: it is the shape he works in now, and one scan of 40 rows reads as four answers.
   Loss: grouping fights a free sort, so a column sort sorts inside each band.
   Pick: yes, as the safe concept.

2. **Concept: Field (the bold one).** The first screen is a plot, not a list. Each card is a mark at
   its market price (across) and its share of decks in the last 7 days (up). A tail runs from its
   3-month share, so a tail below the mark means rising. Mark size is money held. Cards with no play
   position (outclassed, banned, no deck count) sit in strips under the plot, by price only, never on
   the play scale. Two zones are named: "In many decks" and "Priced high, rarely played". A drag
   selects a region. The panel beside it lists up to 40 cards in view, grouped like the Ledger, and
   shows the picked card's prices, note and full reading.
   Gain: it answers "is holding this a reasonable gamble" by place. The money that sits in
   "priced high, rarely played" shows at a glance.
   Loss: it is new to learn, marks overlap in crowded strips, and the list is the only text equivalent.
   Pick: keep it as the option to judge. The list beside it carries the 40-row scan.

3. **Four bands from five groups.** Staple and meta-dependent cards with a stale read (older than 3
   weeks) or low confidence move to "Data can't call". Their row names what they were ("Was a staple,
   read 5 weeks ago").
   Gain: a thin, unsure or old reading never sits in the "Widely played" band.
   Loss: band counts differ from the raw group counts in the rail.
   Pick: yes. Owner grant: yes (it sets how stale and low-confidence readings group).

4. **Uncertain readings have their own look.** Shape and colour mark each group: filled dot (widely
   played), half dot (meta), slashed ring (outclassed), crossed square (banned), dashed ring (not enough
   data). "Can't call" rows and marks are grey and hatched, never the "widely played" green.
   Gain: colour-blind safe, and "unknown" never looks like "safe to hold".
   Loss: five shapes to learn. The legend is the rail filter in Ledger and the chips in Field.
   Pick: yes.

5. **Direction rule.** Rising when the 7-day share is at least 15% above the 3-month share. Falling
   when it is at least 15% below. Otherwise steady. Rows show it as an arrow shape. The word shows once,
   in the Direction filter.
   Gain: small weekly noise does not flip a card.
   Loss: the 15% band is my guess. The brief gives no cutoff.
   Pick: yes. Owner grant: yes (the cutoff is a rule of the signal, not of the screen).

6. **Outclassed wording.** The band head and the full reading use the brief's words: "Unlikely to rise
   unless the better card is banned or leaves the format." Each row names the better card. The page
   never says "cannot".
   Pick: yes.

7. **Disclaimer once.** The page header says that the play signal is his own card-play analysis, not
   investment advice, and never a price. No row repeats it.
   Pick: yes.

8. **Reprice slot.** Each row and the Field detail panel keep a dashed "Reprice" button. It is
   disabled, and on hover and on focus it says that it is not built yet, that it will reprice this one
   card, and that nothing reprices on its own.
   Gain: the place is held, so the button can land later and move nothing.
   Loss: 40 inert buttons add noise.
   Pick: yes. Option: show it only on the hovered, focused or open row.

9. **Confidence as three bars.** One to three filled bars beside each reading. The rail explains it once.
   Gain: it is quiet and scannable, and it avoids 40 copies of a word.
   Loss: it needs the legend.
   Pick: yes.

10. **Money held at market per band.** Each Ledger band head totals qty times market price. In the
    sample, "Data can't call" holds the most money.
    Gain: it shows where his uncertainty costs the most.
    Loss: one more number per band.
    Pick: yes.

11. **States.** Loading keeps the prices and shows grey bars where the signal will be. Failed says
    that the signal could not be read, keeps the prices, shows every card with the dashed glyph,
    hides the filters by reading, offers "Read the signal again", and hides the raw server text
    behind "What the server said". A filter that empties the list keeps the filters and offers
    "Clear filters". With no cards, the filters hide, and the page shows one sentence and "Import a
    card list".
    Pick: yes.

12. **Sample rows.** The ten cards in the brief are used as given, plus "Warden's Oath", an invented
    staple whose read is 5 weeks old. The other 29 rows have invented names to make about 40. The
    totals 60, 380, 110, 12 and 500 are from the brief, which sums them to 1,062.
    Pick: sample only.

13. **Field zones state facts, in a neutral tint.** The two named areas read "Above 10% of decks, last
    7 days" and "Above $5, under 2% of decks", in a grey tint. They carry no group colour.
    Gain: a hatched mark that sits in the upper zone (Hunker Down, Warden's Oath) is not vouched for.
    Loss: the zones say less than a verdict would.
    Pick: yes. Alternative: move every "can't call" card to its own strip under the plot.

## Critique (impeccable, run inline)

DEGRADED: single-context (no agent tool for a designer). Assessment A ran first, then the detector.
The browser overlay was skipped, because a `file:` open in the built-in browser is refused.

Assessment A. Specificity: grounded. The bands follow the person's own three answers, and the Field
plots his money against play, which only this job needs. Heuristics, 0 to 4: status 3, real world 3,
control 3, consistency 3, error prevention 3, recognition 3, efficiency 2 (no keyboard shortcut for
a filter), minimal design 3, error recovery 3, help 2 (the legends are short). Total 28 of 40.
Priority issues:

- P1, fixed: the green "In many decks" zone held hatched can't-call marks (item 13).
- P2, fixed: the direction arrows and share bars were too small to read.
- P2, open: at 820, the Field plot scales its axis text to about 8 px.
- P2, open: in Field, marks overlap in the strips at the price where most cards sit.
- P3, open: 40 disabled Reprice buttons add noise (item 8).

Assessment B, the detector and `label_once`:

- Fixed: the mockup bar's dropdown options had 1.2:1 contrast in dark mode (10 detector hits).
- Fixed: the row direction words and "No change suggested" showed up to 40 times (`ux-label-once`).
  They are now an arrow shape and a blank cell.
- Fixed: the filters by reading showed in the failed and loading states, where they change nothing.
- Fixed: the direction arrows and share bars were too small to read. They are now larger.
- Kept: the hatched stripe that the detector flagged. It marks "can't call", so it carries meaning.
- Passes: `label_once` still names a card name twice in Field (the picked card in the panel and in
  the list). That is data, not a label.

## Input needed

- Item 3 and item 5 need an owner grant.
- Should "Data can't call" stay last in the band order? In the sample it holds the most money.
- Should the Reprice slot stay on every row, or show only on the active row?
