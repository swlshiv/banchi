# Side jobs, directed finish of a blind page

Page: `side-job-blind-1.html`. Designer kind: directed. Direction: finish the page that stands, keep its
idea. First drawn blind. Every figure, card, set, box, order and buyer is a sample. No screen, code or
spec of the app was read, so nothing is labelled as existing today.

Address: `#c=rows|desk&s=<state>&t=light|dark`. With no `c`, the page opens Under your row.
States: rest, orders, fetching, came, signin, box, cost, behind, long, hold.
Also: arrived, nothing, move, detail, holding. Focus ids: `pick-rows`, `pick-desk`.
Sizes: 1440 by 900, light and dark.

At 820 (not drawn): set and number go under the name, the job keys lose their words and keep their
letters, and card tiles wrap to five a line inside a job that scrolls.

## The two concepts

1. **Under your row** (the bold one, my pick). There is no panel or window. Every job starts on the
   chosen row and writes itself into the rows under it, as tall as what it holds, in whole rows.
   - Gain: one place for every job. Nothing above the row changes. The keys are where the eyes are.
   - Loss: the rows under it cannot be read while a big job is open.
   - Pick: yes.
2. **Desk below**. Eight list rows, then a fixed desk that always shows the chosen card's copies.
   Each job takes the desk.
   - Gain: nothing is ever covered, and the copies show with no press.
   - Loss: eight rows in view, not sixteen.
   - Pick: no.

## Choices

3. **The job keys sit on the chosen row** (N, B, H; C is the Have figure). No top bar.
   - Gain: almost no travel, one more row, and the fetch answer lands on the line being read.
   - Loss: fetching is not about one card, yet its key moves with the row.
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
   chosen card's own copies are white in dark and black in light. One section opens as pictures.
   There, the chosen card has a ring outside the picture and the tag "row 14".
   - Gain: 412 cards, 9 sections and 38 sold are one look. The chosen card shows on any art.
   - Loss: an edge is too thin to press; a press takes the section.
   - Pick: keep.
7. **Cards behind a number: four box strips, then 18 pictures a page.** A press on a strip jumps to
   that box. A tile says `Foils #13`. It names its box only where the box starts, and its set only
   where the printing differs. The bar holds Back, the range and `+282` (keys `[` and `]`). A find
   word with no match leaves the bar and the cursor as they are.
   - Gain: 17 cards fit with no scroll, 300 show where they are piled, and a short list takes few rows.
   - Loss: the job's height changes as a find word narrows the list.
   - Pick: keep.
8. **Each row shows where its copies stand** (the hide control is in the bar at the top). One edge for
   each copy, on the same four box shelves as the Cards job. The column header names the boxes.
   - Gain: the right side of the list now says in which box each copy is, with no press.
   - Loss: two copies that stand side by side can read as one edge. The Have figure holds the count.
   - Pick: keep. The other choice is one plain edge for each copy, with no box.
9. **One colour per job**: orders cyan, box violet, cards lime, hold amber, and pink-red for what
   cannot be taken back.
   - Gain: the colour names the open job before a word is read.
   - Loss: five hues.
   - Pick: keep.
10. **A press on N fetches at once.** The key beside it opens the choices: reach, kinds and Paste.
    The same line of choices stays over an answer.
    - Gain: the common fetch is one press, and no rare choice is ever out of reach.
    - Loss: the rare choices have a second key.
    - Pick: keep.
11. **The answer waits in the N key** until it is opened. After that, N fetches again and the key
    beside it reads `15 orders`, which opens the same answer.
    - Gain: nothing changes under the hand, and a read answer has a way back.
    - Loss: a later fetch that finds nothing drops the way back in this mockup. The builder should
      keep the last answer until a newer one has orders.
    - Pick: keep.
12. **Hold is H, then 1 to 4.** The word field then takes the cursor. Return is Done, and Shift Return
    releases. Outside the field, R releases.
    - Gain: two presses, and Release needs no mouse.
    - Loss: the release key differs inside and outside the field. The key cap shows which.
    - Pick: keep. The four reason names are samples.
13. **A question about a lasting act covers its whole job**, shows what it costs, and takes D. Return
    and Escape keep. The keys on the chosen row and the Have figures dim. A press on another row's
    dimmed figure says how to get free.
    - Gain: a stray Return destroys nothing, nothing looks live that is not, and the cards are larger.
    - Loss: the box's own bar is hidden while the question stands.
    - Pick: keep.
14. **A figure pressed on another row marks that row** and opens its cards under the chosen row.
    - Gain: both rows stay in view and the place is not lost.
    - Loss: two marked rows.
    - Pick: keep.
15. **A press behind an open job answers on the pressed row's right side**, and the Esc key in the
    job's bar fills.
    - Gain: the answer is at the press and covers no name.
    - Loss: it covers that row's box edges until the next press.
    - Pick: keep.

## Assumptions for the builder

16. The figure counts cards of one name, so the reasons read this printing, foil or older printing.
17. A move and a delete of photos keep each card's record. The photo question says so. Check it
    before the words ship.
18. Card corners and small tags use radii under 8 px, so they read as cards and marks.

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool). One design pass, then the detector.

Fixed in this pass: the way back to an answer read `15 came`, which is hard to read on a first
meeting; it now reads `15 orders`.

Detector, three hits, all kept: the glow (the dark look is meant to be neon), the stripes (they show a
run), and 4 px as the most used gap (a dense tool on a 4 px step).

Open: font sizes are in px in this mockup. A find word is kept for each row, and a filter is not.
