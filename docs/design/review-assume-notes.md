# Review: assume not a promo

Mockup: `docs/design/review-assume.html`. Designer kind: informed. Screen: `#/review`,
`app/src/ReviewQueue.tsx` `ReviewQueue`. Sizes 1440 and 820, light and dark. Deep links set
`#s=<state>&w=<1440|820>&t=<light|dark>`. States: `rest`, `assumed`, `confirm`, `left-out`,
`refused`, `done`, `later`.

The ask: a blanket answer at the top of Review. Pick "not a promo", and every card waiting on
that question is answered. The data: 18 open cards, each a tie between a main-set row and one
to three promo rows (Organized Play or Judge). With the promo rows set aside, each of the 18
has exactly one row left, all Near Mint Foil. The other 11 open cards have no listing and are
not touched. Promo rows reach $10,000.00, so nothing is written before a check.

The flow uses two parts that exist today. The assumption is a lens: it writes nothing. Once it
is on, the 18 cards meet the group answer's own test (one reason, one row each, one grade), so
today's "Answer all N together" and its photograph grid do the write, and today's receipt and
Undo are the way back.

## Choices

1. **Where the assumption lives: the filter bar's own line, in its action slot.**
   It sits after the reason lens's Filters trigger (`app/src/kit/filters.tsx` `FilterBar`,
   prop `action`), drawn with the kit's `HideToggle` face.
   Gain: it is at the top, on a line the screen already draws (`ReviewQueue` renders
   `FilterBar` when more than one reason waits), and the toggle face is one the owner knows.
   Loss: the filter bar disappears when one reason is left (`ReviewQueue` `lens`), so the
   toggle goes with it. Today that only happens after the 18 are answered.
   Other options drawn: on each tie card under its rows (option "on the card"); inside the
   Filters popover as a second group (option "in filters").
   Pick: the action slot.

2. **The toggle writes nothing. It narrows each card to its one row and the list to the 18.**
   Gain: the only write is today's group answer (`ReviewQueue` `answerGroup`, `GroupConfirm`),
   so the check, the receipt and Undo are all today's. The count line reads "18 of 29 cards,
   assumed not a promo" (`FilterBar` `count`).
   Loss: two presses where the ask pictured one (toggle, then G or the header button).
   Pick: lens, then group answer.

3. **The toggle is offered only when it settles at least two cards, and shows how many.**
   Gain: no control that changes nothing (house rule ux-control-earns-place). The count (18) is
   on the control, as `HideToggle` draws its count.
   Loss: none seen.
   Pick: offer with count.

4. **On the card, the promo rows stay in view, dimmed, with no key, tagged "Promo, set aside".**
   Gain: the owner sees what the assumption hid on every card, and the digits still mean the
   first rows (`CandidateButton` keys).
   Loss: to answer one card as a promo the owner clears the toggle first.
   Pick: dimmed and not pressable.

5. **The check before the write is today's `GroupConfirm`, with a new table above the grid.**
   One row per distinct card (7 rows for 18 copies): copies, what it is answered as, and the
   dearest promo set aside. Rows sort by that promo price, dearest first. A row whose promo is
   $1,000 or more takes the warn tint. A line at the top sums it: 18 cards answered, $31.62 at
   market; 25 promo listings set aside, the dearest $10,000.00.
   Gain: the stakes are read before the press, not found in a receipt.
   Loss: the check is taller than today's group answer. At 820 the photographs sit below the
   table, and the press stays reachable in today's sticky bar (`.review-group-bar`).
   Pick: table above the grid, side by side at 1440.

6. **The photograph grid sorts riskiest first, and the copy with the dearest promo carries a
   warn ring and its price.**
   Departs from: `GroupConfirm` draws `offer.rows` in worklist order (price of the card itself).
   Gain: the one copy worth a close look is the first photograph, not the tenth.
   Loss: the grid's order differs from the queue's.
   Pick: riskiest first.

7. **"Leave out" under each photograph.**
   A left-out copy is not answered and keeps every row it had. The title, the sums and the
   button follow the count ("Answer all 16 together").
   Gain: one doubtful copy does not send all 18 back to one at a time.
   Loss: a new press per cell; the group answer must take a list that excludes positions.
   Other option drawn: no Leave out (option "no leave out").
   Pick: Leave out.

8. **The sentence names the risk in plain words.** "A promo answered this way is listed as the
   cheaper card, so look at the photographs first." It replaces nothing: today's group sentence
   stays the model (`GroupConfirm`, `.review-sentence`).
   Gain: the one way this goes wrong is said once, where the press is.
   Loss: one more sentence above the press on a screen that counts its words (D284, three
   checks replace one ceiling).
   Pick: keep.

9. **The receipt names the assumption: "Answered all 18 together", "18 cards, assumed not a
   promo".** Today's receipt label is built from the server's reason
   (`ReviewQueue` `answerGroup`, `label: ${result.count} cards ${result.reason}`), which reads
   as the raw reason code on screen. The mockup draws the plain label.
   Gain: the receipt and This session say what was assumed, with Undo on U.
   Pick: plain label.

10. **Refusal: today's `RefusalNotice` in the tray, with Reload the Queue.** Nothing is written
    when the group is refused (D29, identical entries answer as a group).
    Gain: one refusal pattern on the screen, with its own fix beside it.
    Loss: the notice sits in the tray under the press, below the grid, so on a short window it
    is under the fold until the page scrolls to it.
    Pick: today's.

11. **Key A toggles the assumption.** No key in `ReviewQueue` uses A today (`SKIP_KEY` through
    `GROUP_KEY`). The builder checks `SHORTCUTS` in `app/src/App.tsx` before taking it.
    Gain: the owner works this queue from the keyboard.
    Loss: one more key to learn, and a new line in the keyboard sheet.
    Pick: A.

12. **Split by kind of promo: "Not a judge promo" (7) and "Not an organized play promo" (11).**
    Supported by the data, and drawn only as an option ("kind of promo").
    Gain: the judge promos, the dearer kind here except for one card, can stay one at a time.
    Loss: two toggles where one settles this queue.
    Pick: one toggle; the owner may cull.

13. **The assumption lasts for this sitting only. Owner grant: yes for the other way.**
    Drawn as option "later cards": keep it for cards that arrive later.
    Departs from: CLAUDE.md hard rule "Never guess an identification, a variant or a price";
    cards answered later would get no photograph look and no check. It would also need a stored
    home, and the device-key roster in `.claude/rules/app.md` is fixed.
    Pick: this sitting only.

14. **The bulk write itself. Owner grant: yes.**
    Departs from: D29 (identical entries answer as a group): "Anything looser is a bulk write
    over cards a human has not compared." Each of the 18 offers two to four rows. The
    assumption narrows them to one before the group test runs. The server refuses that today:
    `server/capture_server.py` `do_review_group_answer` requires exactly one candidate row per
    entry. The check table and the photograph grid are the comparison this design offers in
    place of one card at a time.
    Gain: one press answers 18 copies, after one look at what each becomes and what it gives up.
    Loss: the server's one-row test is relaxed, so the group route must take the row the
    assumption kept for each card, and D29 is rewritten to allow it.
    Pick: allow it, behind the check.

## Seen, outside this mockup

- `ReviewQueue` draws the progress lede as answered "of" still-waiting (`everyone.length`), so
  after the group answer it reads "Progress 18 of 11". The mockup draws it as the code does.
- After the group answer the filter bar goes (one reason left), and the content below it moves
  up (D313, nothing moves unless moved). Today's behavior; the mockup draws it.
