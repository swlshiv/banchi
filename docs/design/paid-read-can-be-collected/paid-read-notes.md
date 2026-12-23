# A paid read can be collected: design notes

Designer kind: informed. Mockup: `paid-read.html`. It draws each state beside today's, on today's style sheets, at the
real width, in the four themes. Every figure on it is invented.

States, by hash (`#s=<state>&t=<light|dark|abyssal-bloom|carnival-midway>`): `collect`, `partly`, `waiting`, `long`,
`stopped`, `saved`, `starting`, `failed`, `cost`, `unknown`, `quote`, `lost`, `lost-review`.
`#s=collect&t=light&check=1` lays out every state and compares the boxes that must not move. It passes at 1440 and 820.
It proves the drawing only. The built screen needs its own case in `app/tests/run-panel.spec.ts`.

No question goes to the owner. Each pick below follows the lane brief or a repo rule, named with it.

## The cut-off run

1. **One held place in the Identify step.** The step of the run's own panel holds one block: the press, then the
   sentence, then the send's batch id. All variants share one grid cell, so the block is as tall as the tallest one
   from the first paint, and the log under it never moves. The loading stand-in of the panel draws it too. The sentence
   is a `role="status"` line, so a screen reader hears it change.
   Gain: the answer is at the press (D313, `ux-answer-at-press`). Loss: a short state leaves some blank room.
   Pick: this.
2. **Collect Answers costs nothing, and the sentence says so.** A plain primary button, not the money button, and no
   quote step. The sentence says how many cards were sent, that nothing new is sent, and that nothing more is paid.
   The sentence carries the money words because `.runs-step-cost` is hidden at 820.
   Gain: D291's one spending press stays the only one. Loss: none.
   **Builder requirement:** the sentence is false unless Collect sends nothing. Today a resume in
   `cli/cmd_identify.py` `_run` also sends the cards never sent, and then runs the paid retry rounds. Collect skips
   both. It takes its cards from the run's manifest and is refused while the run is live.
3. **Cards never sent go back to waiting.** The `partly` state says how many. Collect lets their claim go, and a normal
   Identify press reads them later, with its own quote.
   Gain: nothing is bought without a price on screen. Loss: two presses to finish such a run.
4. **The wait.** Header and row pill `Collecting`, step summary "Waiting for the answers", the press held busy. The
   money pill stays `Already paid`. Past an hour the words change to "Still waiting", with the time and "up to a day".
   Nothing gives up.
   Gain: it is true for as long as the service takes. Loss: none.
   **Builder requirement:** the server says a live run is collecting. Without that, `identifyCost` in
   `app/src/RunPanel.tsx` says `Spending now`, and `runningFor` in `app/src/RunsStage.tsx` counts from the day the run
   was made. The wait is counted from the Collect press.
5. **A stopped wait offers the same press again.** One sentence, and the log below holds the reason.
   Gain: no dead end. Loss: the reason is one glance away, not in the sentence.
6. **The receipt takes the press's place** (`Answers saved`). The step stays open.
   Departs from: the step follow in `app/src/RunPanel.tsx` `RunPanel`, which opens the next step when a poll moves the
   phase. It does not do that for the run whose answers this Collect brought in.
   Gain: nothing closes under the person. Loss: they open Match themselves, which runs by itself in any case.
7. **The claims panel keeps its box.** While collecting, its row reads `Running` (today's live holder, so no Release)
   and its warning becomes one plain sentence. After, the row reads `Collected` and stays until the sheet closes, as a
   released row stays today (`app/src/SubmissionClaims.tsx` `SubmissionClaims`). While a run offers Collect, the
   warning says to collect before releasing, because the red Release button sits above the Collect press. With no
   Collect on offer, today's warning stays.
   Gain: the run list below does not jump. Loss: a finished row shows until the sheet closes.
   **Builder requirement:** Collect holds the claim as a live holder.
8. **A send that was not confirmed is left alone.** The base branch's `Not confirmed` and `May be billed` win. Collect
   is offered there only when the run holds a batch id.

## The run that died

9. **It reads `Failed`, with its reason.** Warn pill in the row and the header, step summary "Stopped before anything
   was sent", money pill `Nothing spent` (today's words), and a Notice: what was spent, why, what to press. The raw
   text sits behind "What the server said". `Identify Again` opens the composer (`onIdentify`), which is free. It is
   not a second paid button.
   Gain: the run says what became of it. Loss: the dead run stays in the list. The brief also allows leaving no run;
   keeping it keeps the reason.
   **Builder requirements:** the server sends the reason as a code and a plain sentence. `Nothing spent` needs proof:
   a run that started a send and holds no batch id may be billed, and reads that way. Re-point the case in
   `app/tests/run-panel.spec.ts` named "the warning survives for the one state that has not spent anything".

## Past cost

10. **A known model gives its own price.** Same pill, same line, the right figure. The line's tooltip becomes "These
    tokens at the prices of the model that read these cards", because `costSaid` says "at the rates in force now".
    Gain: true. Loss: none.
11. **An unknown model shows no price.** The pill stays `Already paid` (a spec case pins it) and the body line says
    `Cost not known`, which also shows at 820.
    Gain: no invented figure (`ux-unknown-is-not-empty`). Loss: old runs of that kind show no money.
12. **Review's "about" figure averages only runs of the model the press uses.** With no such run there is no figure,
    which the band already draws. `.review-band-slot` holds the button's width.
    Gain: the figure is near the real price. Loss: no figure until one run of the new model.
    Changes a record sentence: D291 says every recorded run. The lane brief rules this. The builder corrects D291, and
    the backfill sentence in D33, on the same branch.

## The lost reply

13. **At the composer, a free check takes the money button's place.** `Check Cost Again`, the same width, then a
    Notice: "The store did not confirm the start". No Notice at the top of the sheet, which pushes the quote down. The
    room is held under the press from the first paint of the quote. A refusal (4xx) keeps today's Notice.
    Gain: it never says nothing was paid, and a second spend needs a fresh quote that shows what is already claimed.
    Loss: some blank room under the press on every quote.
    **Builder requirements:** `gotNoAnswer` picks this state, in the `unconfirmedWrite` form. It relies on the brief's
    refusal of a second press at the press.
14. **On Review, the toast says the same and leads to the list.** Action `Past Runs`. `identifyNow` in
    `app/src/ReviewQueue.tsx` re-reads the band after it, so the waiting count is true.
    The toast stays until dismissed, because it is about money. Focus at the composer moves to `Check Cost Again`.
    Gain: no false "Nothing was paid for". Loss: one press to clear the toast.

## Left out

15. **No Stop control for the wait.** The house rule `ux-long-run-stops` asks for one. Today's live run has none, the
    brief asks for none, the wait spends nothing and holds no screen, and ending the process during the save could lose
    the answers. Gain: less to build and nothing to break. Loss: the rule is not met for this wait.
16. **Not drawn.** A rebound run reads today's `Matching…`. A refused second press uses today's refusal Notice. The
    quote's retry ceiling, the re-shot card, the kept claims and the join fix add no words to a screen.
17. **Seen, not changed.** After the match, the run's figures appear above the steps and push them down, as after any
    run today.
