# Side jobs, blind design

Page: `side-job-blind-1.html`. Designer kind: blind. Every figure, card, set, box and order is a
sample. No current screen was read, so nothing is labelled as existing today.

Address: `#c=rows|desk&s=<state>&t=light|dark`. With no `c`, the page opens Under your row.
States: rest, orders, fetching, came, signin, box, cost, behind, long, hold.
Also: arrived, nothing, move, detail, holding. Focus ids: `pick-rows`, `pick-desk`.

At 820 (not drawn): set and number go under the name, the three job keys lose their words and keep
their letters, and card tiles wrap to five a line inside a job that scrolls.

## The two concepts

1. **Under your row** (the bold one, my pick). There is no panel or window. Every job starts on the
   chosen row and writes itself into the rows under it: one line for a small job, eight rows for a
   large one.
   - Gain: one place for every job. Nothing above the row changes. The keys are where the eyes are.
   - Loss: the rows under it cannot be read while a job is open.
   - Pick: yes.
2. **Desk below**. Eight list rows, then a fixed desk that always shows the chosen card's copies.
   Each job takes the desk.
   - Gain: nothing is ever covered, and the copies show with no press.
   - Loss: eight rows in view, not sixteen.
   - Pick: no.

## Choices

3. **The job keys sit on the chosen row** (N, B, H; C is the Have figure). No top bar.
   - Gain: almost no travel, one more row, and the fetch answer lands on the line being read.
   - Loss: fetching is not about one card, yet its key moves with the row. The other rows are bare
     on the right.
   - Pick: keep.
4. **The job hangs under the row, and over it only when too few rows are under it.**
   - Gain: the row never moves.
   - Loss: two directions to learn.
   - Pick: keep.
5. **Walking down keeps the chosen row in the top half.** The list scrolls under it from the eighth
   row. A click never scrolls.
   - Gain: a job almost always opens downward.
   - Loss: the list moves on each arrow press past the middle.
   - Pick: keep. Drop it if the list must scroll only at its edge.
6. **A box is drawn from above, one edge for each card.** Sold edges are lit and stand taller. The
   copies of the chosen card are white in dark and black in light. One section opens as pictures.
   - Gain: 412 cards, 9 sections and 38 sold are one look. The same drawing shows where cards stand.
   - Loss: an edge is too thin to press; a press takes the section.
   - Pick: keep.
7. **Cards behind a number: four box strips, then 18 pictures a page.** A press on a strip jumps to
   that box.
   - Gain: 17 cards fit with no scroll, and 300 show where they are piled.
   - Loss: 300 cards are 17 pages. The find field narrows by box or section.
   - Pick: keep.
8. **Copy edges in the list** (the hide control is in the bar at the top). Each row shows one edge
   for each copy, at most 40.
   - Gain: stock reads by eye, in the same drawing as the box.
   - Loss: it repeats the Have figure.
   - Pick: keep.
9. **One colour per job**: orders cyan, box violet, cards lime, hold amber, and pink-red for what
   cannot be taken back.
   - Gain: the colour names the open job before a word is read.
   - Loss: five hues.
   - Pick: keep.
10. **A press on N fetches at once.** Older, some kinds and pasted text are behind the dots key or
    Shift N, on one line.
    - Gain: the common fetch is one press.
    - Loss: the rare choices have a second key.
    - Pick: keep.
11. **The answer waits in the N key** until it is opened. No rows open by themselves.
    - Gain: nothing changes under the hand.
    - Loss: it can be missed for a moment.
    - Pick: keep.
12. **Hold is H, then 1 to 4.** The word field then takes the cursor. H on a held card opens the
    word again; R releases and W goes back to the word.
    - Gain: two presses, and a stray H loses nothing.
    - Loss: just after a hold, R types a letter, so its key cap is dimmed.
    - Pick: keep. The four reason names are samples.
13. **A question about a lasting act covers only its own job**, shows what it costs, and takes D.
    Enter and Escape keep.
    - Gain: a stray Enter destroys nothing.
    - Loss: one more key to learn.
    - Pick: keep.
14. **A figure pressed on another row marks that row** and opens its cards under the chosen row.
    - Gain: both rows stay in view and the place is not lost.
    - Loss: two marked rows.
    - Pick: keep.

## Assumptions for the builder

15. The figure counts cards of one name, so the reasons read this printing, foil or older printing.
16. A move and a delete of photos keep each card's record. The photo question says so. Check it
    before the words ship.
17. Card corners and small tags use radii under 8 px, so they read as cards and marks.

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). One design pass, then the detector.

Fixed: cut rows in the cards, orders and photo-cost views; focus rings lost on the dark row and on
a filled bar; a held tag that pushed the name up; bar buttons that shifted when words changed; no
spoken notice for a fetch answer; gaps off the 4 px step; presses that still worked behind a
question.

Detector: the glow stays (the dark look is meant to be neon). The stripes stay (they show a run).

Open: the right side of the other rows is bare (choice 3). Font sizes are in px in this mockup.
