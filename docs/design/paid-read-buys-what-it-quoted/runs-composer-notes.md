# Identify sheet: a failed cost check, and the run picker's rows

Mockup: `runs-composer.html` in this folder. Designer kind: informed. It opens from disk.
Deep links take `#s=<failed|picker>&t=<light|dark|abyssal-bloom|carnival-midway>`, plus `v=new` (only the new frames),
`said=1` (open "What the server said") and `long=1` (a box name longer than the sheet).
The repo's style sheets are inlined as they are. The rules under "PROPOSED" in the page's second style block are the
only new ones. Each view prints its own measurements under the frames.

The screen is `app/src/RunsComposer.tsx` `RunsComposer`. There is one version per state.

## Failed cost check (`quote.ok` is false)

1. **The whole quote block goes.** No figure, no counts, no "This press is over", no ask to read matched cards again, no
   claimed or "Nothing to send" notice, no spend button, no cache line. The footer keeps `selectionLine`'s words and
   drops "(quoted for exactly these cards)". Gain: nothing on the step reads as a quote. Loss: the run does not name the
   selection in the body; the footer still does. Pick: gate the block on `quote.ok`, not only the button.
2. **The kit's `Refusal`** (`app/src/kit/index.tsx`), title "The check failed.", with no button of its own. The
   sentence names the press: "Press Photos, then check again." Gain: amber, the tone for a server that declined (D269,
   machine words hide behind a disclosure), and no new control beside the money gate. Loss: a fault that would pass
   takes two presses to try again. `Retry` was not used: the screen cannot tell from an exit code whether a second try
   helps, and on "Nothing to identify" it changes nothing. Pick: `Refusal`.
3. **The reason is the command's own refusal line, then "Nothing was spent."** The screen takes the last line of
   `quote.console` that starts at the left margin, because indented lines continue the one above. It drops a leading
   `refused: ` or `stopped: `, capitalizes the first letter and ends with a period. It draws the line only when the line
   began with `refused: `, `stopped: ` or "Nothing to identify" and holds no `/` and no `--`. Otherwise the sentence is
   "The check stopped before it counted the cards." The whole console goes in `Refusal`'s `detail` and "exit N" in its
   `code`, both behind "What the server said". "What the preflight printed" is not drawn a second time. Gain: the reason
   is on screen with no press, and no server change. Loss: a line from the command can use a command word, and a run
   scope's line holds the run's folder name, as "This press is over" already does. Pick: the command's line.
4. **The step keeps the box of an answered one** (D313, nothing moves unless the person moved it). The notice and an
   invisible copy of the answered layout share one grid cell, the idiom of `.bn-pick-sizer`. The dialog is centered on
   the page, so a shorter body would move its head and its foot. Measured on the page: both frames are 940 x 647 at 1440
   and 788 x 665 at 820. Gain: head, foot and close button stay put when the state appears and when it clears, with no
   typed height. Loss: empty room under the notice. An answered step with extra lines (the matched-cards ask, unread
   counts, a claim) is taller than the copy, so the match holds for the common quote only. Builder: the copy is
   `visibility: hidden`, `aria-hidden` and `inert`, and holds no `button`. A space stands for every figure, so nothing
   from the failed quote is in it. For "Everything that still needs reading" the copy has no cache line, because
   that selection's answered quote commonly has none. It must not carry `.runs-quote-money` or `.run-button-money`, which tests count:
   add `.runs-quote-money-space` as a second selector on the money rule in `app/src/Runs.css`. For the paid read, leave
   out the copy's two free-read lines, as the answered layout does. Pick: hold the box.
5. **The notice sits at the top of that room**, out of the cell's flow (`position: absolute`, at most the room's
   height). Gain: opening "What the server said" grows it downward, and the title stays put. Loss: the room is all
   below, and a long text scrolls inside it. The mockup's own frames do not scroll. Pick: top.

## Run picker rows ("A previous run's cards")

6. **A row reads box, card count, time**: "No box, 68 cards, at 9:06 AM yesterday". The time is `app/src/dates.ts`
   `atClockTime`, which already says today, yesterday, days ago or a date. A run with no answers says which of two it
   is, between the count and the time: "nothing sent" (`run.nothing_sent` is set, or the run's `phase` is `failed`) or
   "answers not in" (`run.answers_not_in`). Gain: rows from one box and one day differ,
   and the picked trigger carries the same words. Loss: two runs of one box, one count and one minute still read alike.
   Pick: box, count, time.
7. **The count is `run.nothing_sent` or else `run.answered`**, the cards that picking the row selects, a card that
   failed before the join included. `nothing_sent` counts the cards of a run that sent nothing. A run with no answers
   file and no `nothing_sent` gives `run.counts.cards_in`, and before a join the row shows no count, never
   0. `app/src/runScope.ts` `runCards` falls back to `scope.cards` and `photographed`; this row does not, because
   `photographed` also holds cards that were never sent and leaves out cards answered from the store. The count is
   written "68 cards" in the label, not as a bare number in the kit's count column, where it could read as a box number
   and the trigger would lose it. Loss: a run not yet joined is told apart by its time alone. Pick: `cards_in`, or no
   count.
8. **This one `Select` is as wide as its widest row.** `.bn-pick` stops at 280px and the list takes the trigger's width,
   which cuts the count and time. A Runs class lifts the cap; in a row only the box name may shrink. Gain: no count or
   time is cut at 820 or 1440, and the trigger has one width from the first paint. Loss: one long box name makes the
   trigger wide for every pick. Pick: widen this one.
   Departs from: the 280px cap on `.bn-pick` in `app/src/kit/data.css`.

## Refusal of a picked run

Built, and in no frame of the mockup.

- **A run whose answers are not in** is refused when its cost is checked. The Photos step shows the kit's `Notice`
  with the server's sentence and one button, "Open That Run", which closes the sheet on that run. The next opening
  reads the run list again and shows no notice.
- **A run that sent nothing and recorded no cards** is refused the same way, with no button. Its sentence names the
  press: Cards, then "Everything that needs it".

## Not drawn

9. The count on Review's "Read the N Left", the started toast's count and the check that an old choice no longer holds
    busy change a figure or a button's state, not a look.
10. Seen and left alone: with a run picked, `selectionLine` puts the run's folder name in the footer ("the cards of
    ..."), and the server's selection sentence does the same under "This press is over". Both are there today.
