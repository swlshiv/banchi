# Review: clarify

Mockup: `docs/design/review-clarify-control/review-assume.html`. Designer kind: informed. Screen: `#/review`,
`app/src/ReviewQueue.tsx` `ReviewQueue`. Sizes 1440 and 820, light and dark. Deep links set
`#s=<state>&w=<1440|820>&t=<light|dark>`. States: `rest`, `picking`, `adding`, `combined`,
`confirm`, `left-out`, `refused`, `done`, `later`.

The ask: sweeping clarifications at the top of Review. The owner states a fact about the waiting
cards, and every card the fact decides is settled in one sweep. "Not a promo" is one example.

The data: 18 open cards tie between two to four listing rows. The rows differ on rarity (Rare,
Epic, Promo), set (Origins, Unleashed, Spiritforged, and two promo sets) and condition (one card
has a Near Mint and a Near Mint Foil row). The other 11 open cards have no listing rows, so no
fact touches them. Promo rows reach $10,000.00, so nothing is written before a check.

The flow uses parts that exist today. A clarification is a lens: it writes nothing. Once the
facts in force leave a card one row, the card meets the group answer's own test, so today's
"Answer all N together", its photograph grid, its receipt and Undo do the write and the way back.

## Choices

1. **One control, Clarify, in the filter bar's action slot.**
   It sits after the reason lens's Filters trigger (`app/src/kit/filters.tsx` `FilterBar`, prop
   `action`). It opens a popover in the kit's shape, with one `HideToggle`-face row per fact.
   Gain: one general control at the top, on a line the screen already draws.
   Loss: the filter bar is drawn only while more than one reason waits (`ReviewQueue` `lens`).
   Clarify must keep the bar drawn while a tie waits, even with one reason left.
   Other option drawn: inside the Filters popover, under Reason (option "in filters").
   Pick: its own trigger.

2. **Every choice comes from the waiting cards' own rows. Nothing is written by hand.**
   A choice is "Not <value>" for a rarity, set or condition that the rows of some waiting card
   differ on. It rules that value out on every waiting card. The mockup's script computes every
   count from the rows (`offers`, `tally`).
   Gain: "Not Promo" (18 settled) is one row among eight, not a button of its own. A new kind of
   tie brings its own choices with no new code.
   Loss: set names are long. The popover is wide enough for the longest one here; a longer one
   truncates, with the full name in the row's title.
   Pick: derived choices.

3. **A choice shows what it settles and narrows. A choice that does neither is not offered.**
   "Ready" is a card left with one listing. "Narrowed" is a card left with fewer listings, but
   more than one. The popover's hint says both. With a fact in force, each count is what the
   choice adds ("+7 ready"). The count line says "18 of 29 cards ready to answer", not
   "settled", because nothing is written yet. On screen the word is "listing", as today's
   sentences say it; "row" stays out of the screen's copy.
   Gain: the owner sees the reach of each fact before picking it. No dead control (house rule
   ux-control-earns-place).
   Loss: the list changes as facts combine, so a row moves or goes.
   Pick: counts on every row.

4. **A choice that would leave any card with no row is not offered.**
   Example: "Not Near Mint Foil" would empty 17 cards. With "Not Organized Play" in force, "Not
   Epic" would empty Lillia, so it goes from the list.
   Gain: a fact can never contradict a card. Every waiting card keeps a row to answer with.
   Loss: the owner does not see why a choice went.
   Pick: hide it.

5. **Facts combine, and each can be removed.** The facts in force show as chips in the bar's
   wrapping row, where `FilterChips` sit today, with a cross each. The trigger shows how many.
   Gain: two set facts settle all 18, and either one comes off in one press.
   Loss: at 820 the chips take a second line.
   Pick: chips with a cross.

6. **Only "Not" facts. "Is" facts are an option.**
   "Is Promo" settles 12 and narrows 6, but a false "Is" fact empties a card, and such facts are
   hidden by item 4.
   Gain: one kind of fact, always safe to combine.
   Loss: to answer the promo side, the owner uses "Not <main set>" facts instead.
   Other option drawn: "Is" facts too (option "is facts").
   Pick: "Not" only.

7. **On the card, a ruled-out row stays in view, dimmed, with no key, tagged "Ruled out".**
   Gain: the owner sees what the facts took away on every card. The digits still mean the rows
   left (`CandidateButton` keys).
   Loss: to answer one card with a ruled-out row, the owner removes the fact first.
   Pick: dimmed and not pressable.

8. **The check before the write is today's `GroupConfirm`, with the facts and a table added.**
   The facts in force show as pills under the title. One table row per distinct card: copies,
   what it is answered as, and the dearest row ruled out. Rows sort dearest ruled-out first. A
   row whose dearest ruled-out row is $1,000 or more takes the warn tint. A line at the top sums
   it: 18 cards answered, $31.62 at market; 25 rows ruled out, the dearest $10,000.00.
   Gain: the stakes are read before the press, not found in a receipt.
   Loss: the check is taller than today's group answer. At 820 the photographs sit below the
   table, and the press stays in today's sticky bar (`.review-group-bar`).
   Pick: table beside the grid at 1440, above it at 820.

9. **The photograph grid sorts riskiest first, and the copy with the dearest ruled-out row
   carries a warn ring and its price.**
   Departs from: `GroupConfirm` draws `offer.rows` in worklist order (price of the card itself).
   Gain: the one copy worth a close look is the first photograph, not the tenth.
   Loss: the grid's order differs from the queue's.
   Pick: riskiest first.

10. **"Leave out" under each photograph.** A left-out copy is not answered and keeps every row
    it had. The title, the sums and the button follow ("Answer all 16 together").
    Gain: one doubtful copy does not send all 18 back to one at a time.
    Loss: a new press per cell; the group answer must take a list that excludes positions.
    Other option drawn: no Leave out (option "no leave out").
    Pick: Leave out.

11. **The sentence names the risk in plain words.** "If a clarification is wrong for a card, it
    is listed as the wrong row, so look at the photographs first."
    Gain: the one way this goes wrong is said once, where the press is.
    Loss: one more sentence above the press on a screen that counts its words (D284, three
    checks replace one ceiling).
    Pick: keep.

12. **The receipt counts the facts: "Answered all 18 together", "18 cards, 2 clarifications".**
    Today's receipt label is built from the server's reason (`ReviewQueue` `answerGroup`,
    `label: ${result.count} cards ${result.reason}`), which reads as the raw reason code on
    screen. The mockup draws the plain label.
    Gain: the receipt and This session say what swept the cards, with Undo on U.
    Pick: plain label.

13. **Refusal: today's `RefusalNotice` in the tray, with Reload the Queue.** Nothing is written
    when the group is refused (D29, identical entries answer as a group).
    Gain: one refusal pattern on the screen.
    Loss: the notice sits under the press, below the grid, so on a short window the page
    scrolls to it.
    Pick: today's.

14. **No key for Clarify.** The popover is a list of facts, not one toggle, so one key cannot
    pick one. G still opens the group answer once facts settle cards.
    Gain: no new key to learn.
    Loss: the first press is by pointer, or Tab to the trigger.
    Pick: no key.

15. **A clarification lasts for this sitting only. Owner grant: yes for the other way.**
    Drawn as option "later cards": keep the facts for cards that arrive later.
    Departs from: CLAUDE.md hard rule "Never guess an identification, a variant or a price";
    cards answered later would get no photograph look and no check. It would also need a stored
    home, and the device-key roster in `.claude/rules/app.md` is fixed.
    Pick: this sitting only.

16. **The bulk write itself. Owner grant: yes.**
    Departs from: D29 (identical entries answer as a group): "Anything looser is a bulk write
    over cards a human has not compared." Each of the 18 offers two to four rows. The facts
    narrow them to one before the group test runs. The server refuses that today:
    `server/capture_server.py` `do_review_group_answer` requires exactly one candidate row per
    entry. The check table and the photograph grid are the comparison this design offers in
    place of one card at a time.
    Gain: one press answers 18 copies, after one look at what each becomes and what it gives up.
    Loss: the server's one-row test is relaxed, so the group route must take the row the facts
    kept for each card, and D29 is rewritten to allow it.
    Pick: allow it, behind the check.

## Other options drawn

- On the card: "Clarify for all" under a card's rows, offering the fact that rules out the row
  in view. Gain: it shows up when a row looks wrong. Loss: only the card in view, and not at the
  top.

## Seen, outside this mockup

- `ReviewQueue` draws the progress lede as answered "of" still-waiting (`everyone.length`), so
  after the group answer it reads "Progress 18 of 11". The mockup draws it as the code does.
- After the group answer the filter bar goes (one reason left), and the content below it moves
  up (D313, nothing moves unless moved). Today's behavior; the mockup draws it.
