# Home: a run that stays unmatched, and a count that is read again

Mockup: `home.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/standing.ts` `standing`; `app/src/Home.tsx` `Home`, `StandingLine`; `app/src/Home.css`
`.home-standing`. Record: D121 (Home states what is owed).

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820. States: `stuck`, `stuck-only`,
`counting`, `all`. The sidebar and the card photos are stand-ins, and the two panels are left out.

1. **A stopped match gives the line to work that can move.** When every unmatched run carries a match problem, a live
   run and cards to identify rank above it. The quiet line under them says "1 run could not be matched to TCGplayer."
   Why: D121 asks whether the line changes what the person does next, and a run that waits for good does not.
   Gain: the line is given back. Loss: a stop that a press can fix, such as an expired sign-in, is quieter while
   other cards wait. Pick: this, for every stopped run, because the server sends no sign that a run can never match.
   The block's height already holds that quiet line (`.home-standing` `min-height`).
   - A run that is only "not matched yet" keeps today's rank, because it ends by itself.
   - On the live-run row, drop "Nothing is waiting on you." when a stopped run is named under it.
2. **With nothing else owed, the line keeps the run and its link.** The quiet line says "Open the run to see why."
   For two or more: "Open Runs to see why they stopped." It never says Clear. Gain: it says what to do.
   Loss: none found. Pick: this. The same words on the main line were cut off at 1440.
3. **The Review tile says that it is reading:** "—" and "reading the count…", with a plain icon, on the first read and
   while the card counts are read again. This is what the Pricing tile does (`Home` `recounting`). Gain: no old figure
   stands without a word, at the same size. Loss: a figure that does not change goes away for a moment. Pick: this,
   over the old figure with "reading again…".
4. **The line waits with the tile.** While the card counts are read again, the Review rank does not speak, and the
   line says "Working — reading the counts.", which it already says for the ranks below. Gain: line and tile agree.
   Loss: the row is prose for that moment. Nothing moves. Pick: this.

## Words only, not drawn

- A second read of the counts that fails leaves the old figure on the Review tile today. Use "—" and "status not read",
  the tile's own words for a failed first read.
