# Home: a server that does not answer, and a part that could not be read

Mockup: `home.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/Home.tsx` `Home`, `useLoad`, `StandingLine`; `app/src/standing.ts` `standing`;
`app/src/App.tsx` `useServerPresence`.

Deep links: `#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820.
States: `offline`, `retrying`, `panel`, `ledger`, `all`. The sidebar is a stand-in. The card photos are not drawn.
The banner is drawn at the foot of the page; in the app it rides the foot of the window.
The figures and counts on Home belong to lane `sales-and-home-figures`. The ones drawn here are samples.

1. **"Did not answer" only when nothing answered.** A server that answered with an error gets "could not be read".
   The split is the one `useServerPresence` makes for the banner. Gain: true. Loss: `useLoad` must keep the failure.
2. **The standing line's words for an answered error:** "the card counts could not be read.", "the order ledger could not
   be read.", "the pricing worklist could not be read.", "the run list could not be read." The no-answer words stay.
3. **A failed panel keeps the loading size** (`Loading rows={4}`), with its words centered in it.
   Gain: nothing moves when the failure appears or a retry starts. Loss: blank room. Pick: this.
   A panel that then loads more or fewer than four rows changes height, as a first load does today.
4. **One panel refused: "Boxes could not be read." or "Runs could not be read."** with Try Again (`FailureNotice`
   compact). Try Again reads that panel only. Gain: no need to leave Home. Pick: this.
5. **Server unreachable: no press in the panels.** The banner's Retry is the one press. When the server answers again,
   every failed read on Home runs again by itself. A panel keeps its failed words until the new answer lands.
   One dropped read with the server up, or a reply from something in front of it, has no banner to wait on: its panel
   and the standing line carry Try Again.
   Gain: one press, and no skeleton flash. Loss: none found. Pick: this.
6. **Retry shows it is busy** (`Button busy`) at the same size. `.bn-banner .bn-btn` sets `color: inherit`, which beats
   the busy button's transparent label, so the banner needs its own busy rule or the ring sits on the word.
7. **The standing line carries Try Again when the unread part has no panel** (ledger, worklist, card counts). It reads
   every failed part of Home. Gain: a way back without leaving Home. Loss: a prose row now holds a press. Pick: this.
8. **The Review tile says "status not read"** (today it is blank).

## Words only, not drawn

- Runs rows date and age by `created_at`, not `updated_at`, and the run list is polled while a run is live. Same row.
- The "identifying" and "not identified" standing lines lose their `,R` chip, which does nothing.
- Go to: a card search the server refused reads "Card search could not be read." "did not answer" stays for no answer.
