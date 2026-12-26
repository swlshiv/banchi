# Riftbound play read on the pricing list: informed designer 1

Designer kind: informed. Mockup: `riftbound-signal-informed-1.html` in this folder. It builds on the
signed-off one list, `docs/design/pricing-suggest/list.html`, and on `docs/specs/pricing-suggest.md`
section 4b, "Outside signal: a slot". The data is `fixture.json` in this folder: 21 cards, plus four of
the designer's own. Each option has a press in the cull strip that hides it (`#hide=<key>`). "Pick" is
the designer's recommendation, not a ruling.

Deep links (add `&f=1440` or `&f=820` for one frame, `&t=dark` or `&t=light` for a theme):

- `#open=kings-edict`: the list, with King's Edict opened (the default).
- `#open=astral-heron`: a staple, falling, beside the value-line reason in Needs you.
- `#open=hunker-down`: an unknown read with counts and a rising flag.
- `#open=hidden-blade`, `#open=long-sword`: an old read, and no read.
- `#s=failed`: the play read did not load.
- `#play=outclassed`, `#sort=play`, `#hide=col`: the filter, the sort, and the mark with no column.

1. **The play read is a slot, never a trigger.** It never moves a row between groups, never ticks a row,
   and never changes a price or its From chip. The send bar figures do not change with it. Gain: the
   signed-off rules of the list stay whole, and a signal is never a price. Loss: a strongly outclassed card
   gets no suggestion of its own. Departs from: the old `list.html` sample, which put its signal on a
   ticked row in Suggested changes. Pick: a slot only (spec section 4b).
2. **Play column** (`col`). A column between Trend and Price holds one mark per row. Gain: the eye
   scans one column for the read. Loss: the Item column narrows by about 150px at 1440, and the rarity at
   the end of the meta line is cut ("Epi..."). With the column hidden, the mark joins the reason line, as it
   always does at 820. Pick: the column at 1440.
3. **One shape per kind of read.** Staple is a filled grey mark. Meta-dependent is an outlined mark.
   Outclassed takes the kit's warn tone, and Banned its danger tone. Unknown, Old read, No read and Not loaded
   are dashed, with a glyph. No mark is green. Gain: colour marks a problem only, as `PricingRow` in
   `app/src/Pricing.tsx` says of its flags. A missing read never looks like a quiet, confident one, and never
   looks like an empty cell. Loss: Staple and Meta-dependent differ by fill alone, so a glance needs the word.
   Pick: as drawn.
4. **Rising or falling** (`dir`). An arrow in the mark, from the read's own flag only. The screen never
   works out a direction from the counts. Stupefy is in 69% of decks this week and 50% over 3 months,
   but its read has no flag, so it gets no arrow. Gain: no guessed trend. Loss: a reader may see the two
   shares and expect an arrow. Pick: the flag only.
5. **Play reason** (`why`). The reason line keeps the price reason first, in today's tone and weight.
   The play reason follows in a quieter voice, led by the play glyph. Examples: "In 19% of decks this week,
   down from 39% over 3 months."; "Hidden Blade does the same job better."; "Tied to Draven: in 1% of decks
   this week, 2% over 3 months." A thin read (unknown, old, none) is set in italic, in the faintest text
   ink. Shares are the read's own counts over its own totals (500 decks a week, 12,000 in 3 months). Gain: the
   reason sits beside the price, in one sentence. Loss: a row with both reasons wraps to two lines, at 1440
   for Astral Heron and at 820 for every row that has a price reason. Pick: as drawn.
6. **Play key and filter** (`key`). One line under the filter bar says how old the read is, that it is
   for Riftbound only, and that it is not a price. One press per kind of read, with its count, filters the
   list to that kind. A filter that empties the list says so, and its one control shows every card again.
   Gain: the owner reads the whole list's mix in one line, and finds every outclassed card in one press.
   Loss: one more band above the list. Pick: as drawn.
7. **Sort: Play** (`sort`). A press beside today's filter chips sorts each group by play, problems
   first: Banned, Outclassed, Old read, No read, Unknown, Meta-dependent, Staple. The groups stay in their
   order. Gain: the cards to think about rise to the top of each group. Loss: one more chip. Pick: keep it.
8. **One row opened** (`open`). A press on a row's mark opens the read under the row: a headline, what
   would change the read, the read's own reason, the deck counts, the legend it is tied to, the confidence and
   the read's age. It closes with "It reads how the card is played. It is not a price." An outclassed card
   says "Unlikely to rise unless Hidden Blade is banned or leaves Standard." No line says a card "cannot"
   rise. Gain: the full argument sits one press away, and the row stays short. Loss: one more panel beside the
   floating history card, which opens on a price field's focus (spec section 9c). Pick: as drawn.
9. **Show the better card.** On an outclassed card, "Show Hidden Blade" scrolls to that card's row and
   lights it for a moment, when the card is on the list. Gain: the owner compares the two at once.
   Pick: as drawn.
10. **Hold with this read** (`hold`). The opened read offers today's "Keep off TCGplayer" (the lock's
    `HoldPanel`). Its caption says the hold can carry the read as its note, beside today's Bullish reason
    (`HOLD_SHORT` in `app/src/Pricing.tsx`). No new hold reason. Gain: the owner's "reasonable bet" goes
    where holds already go. Loss: the builder must pass the read to the hold note. Pick: as drawn.
11. **Reprice slot** (`slot`). A disabled "Reprice This Card" press, in a dashed box, under the hold. Its
    title and caption say: "Comes in a later change. Today, type a price in the field." Another lane builds
    it. Gain: the place for it is set. Pick: as drawn.
12. **Old read.** A read older than the newest read is drawn as "Old read", dashed, with a clock. Its reason
    says "Read as a staple 9 weeks ago. Not read since." It never shows its old group as a current mark.
    Hidden Blade and Punch First are the samples. Owner grant: yes. Open: after how many weeks is a read old?
    The mockup uses "older than the newest read".
13. **No read.** A card with no row in the read is drawn as "No read", dashed, with a slashed circle. The
    opened read says "Treat it as unknown, never as safe." Long Sword and Trifarian War Camp are the samples.
    Pick: as drawn.
14. **The read failed** (`#s=failed`). The key turns to a warn band: "The play read did not load. Every
    row shows Not loaded until it does. Prices and the send are not affected." It has a "Try the Read Again"
    press. Each row's mark reads "Not loaded", dashed, and no play reason draws. Gain: a failed read never
    looks like an empty or a safe list. Pick: as drawn.
15. **Low confidence.** Every low-confidence read in the fixture is Unknown, so its mark is already
    dashed. The opened read names the confidence for every read. Pick: as drawn.
16. **Bulk hint: not drawn.** A line such as "4 outclassed cards under $0.25" verges on advice. The play
    filter, with the planned "price many rows at once" tool (spec section 9), covers the need. Pick: leave it
    out.
17. **Words and register.** The kinds of read are named Staple, Meta-dependent, Outclassed, Banned, Unknown,
    Old read and No read. No screen string says buy, sell, invest or a price to set. Card numbers draw in
    the meta line. Set names are left out: the number carries the set code, and the designer did not guess
    set names. The four extra cards carry no rarity, for the same reason.
18. **Sample figures.** The four extra cards (Hidden Blade, Punch First, Long Sword, Trifarian War Camp) take
    sample prices. "Lowest, shipped" is a sample (market plus $0.99). The floor is a sample $0.10, so that
    most Riftbound cards price by the rule.

Input Needed:

- Item 12: the age at which a read becomes old. Owner grant: yes.
- Hunker Down: the fixture files it as unknown, says "no play to read", and also counts it in 98 of 500
  decks this week, with a rising flag. The mockup draws it as Unknown with the counts and the arrow, and
  does not resolve the conflict. Which is true?
- Skystrike Squadron has the same shape: unknown, with counts and a rising flag.
