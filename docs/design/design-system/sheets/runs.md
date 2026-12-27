# Past Runs: what the new design settles

Read on main 4bf1b311d. 28 points stand, 8 lines are done, 0 are ruled, 2 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| blocks | card line | Most rows read 'Free reader run' with no box, card count or time, because that name is chosen before the box is looked at. | Lead each row with its box or boxes, card count, day and time, with 'free reader' as a small note. | app/src/runScope.ts `runBoxLabel`; app/src/RunPanel.tsx `scopeOf` and `runRow` | both |
| slows | act button | Two matching arrows sit side by side: the bare one reloads the list and 'Refresh' opens the TCGplayer live check. | Keep one reload, and remove the live check from here or give it its own name and icon (D273 Q7 puts it on Pricing, which already has it). | app/src/Runs.tsx `RunsContent` (.runs-actions: `ReloadButton` and the 'Refresh' `Button`) | both |
| slows | act button | Pressing a row that says 'Next: Pricing' or '19 to review' opens the run, and he must press again to get there. | Make the named step a press that goes straight to that step, with the row still opening the run. | app/src/RunPanel.tsx `runRow` (onClick) and the step 3 'Price and send on Pricing' link | read in code |
| slows | card line | The next step and the date are the smallest text on the row and sit far to the right of the name. | Put the next step near the name as the row's clear act, and make it and the date easy to read. | app/src/RunPanel.tsx `runRow`; app/src/RunPanel.css `.run-row-side` and `.run-row-when` | both |
| slows | chart | The six bar pieces have no names on screen, and he must point at a 4px bar to learn them. | Write the current step in words on each row and drop the hover sentence. | app/src/RunPanel.tsx `.run-list-key`; app/src/RunsStage.tsx `StageBar` | both |
| slows | color role | Failed wears the same amber as '19 to review', sits close to the gold 'Next: Pricing' in Carnival, and the row gives no reason and no retry. | Give a failed run its own error color in every theme, a short reason and its next act on the row. | app/src/RunsStage.tsx `stageOf` and `StagePill` | both |
| slows | contrast | In the light theme the current and not-yet pieces of the bar are barely visible and look alike. | Make every bar piece reach 3 to 1 contrast and mark the current step by more than a faint tint. | app/src/Runs.css `.runs-stagebar` (data-state current and todo) | both |
| slows | exception row | An old 'Sign in again' row stays until he opens it and presses Try again, even if he has since signed in. | Once he is signed in, try the stopped runs again by itself, or clear all of them with one press. | app/src/autoMatch.ts `waitingForMatch`; server/pipeline_routes.py `_summary` (match_problem) | both |
| slows | exception row | 'Sign in again' is a small tag that looks like a status and does not say TCGplayer; the sign-in button is inside the run. | Name TCGplayer and give a real sign-in button where he sees the problem. | app/src/RunsStage.tsx `matchProblemLabel`; app/src/RunPanel.tsx `matchProblem` | both |
| slows | page order | All the runs are one long list with only a total and a running count, and only runs waiting for Join Again are moved to the top. | Put the runs that need him first, count them by next step, and fold the finished ones. | app/src/RunPanel.tsx `RunPanel` (groups) and `.runs-master-head` | both |
| slows | page order | Runs stopped on a sign-in or a failure sit far below finished runs and nothing at the top says they exist. | Raise stopped runs to the top with one control that acts on them. | app/src/RunPanel.tsx `RunPanel` (groups, waitedAtFirst) | both |
| slows | row state | A run that says Written has a green check but only five of its six bar pieces filled. | Show a written run as finished, with the hand compare drawn apart, or name the step that is left. | app/src/RunsStage.tsx `stageOf` (case 'reconcile') and `StageBar` | both |
| slows | words | The row now shows the day and age the run was made, but nothing says which date it is, it is not the day he photographed the stack, and it has no clock time. | Show when the stack was photographed, with the time, or name the date that is shown. | app/src/RunsStage.tsx `runWhen`; app/src/RunPanel.tsx `runRow` | both |
| slows | words | Identify shows no card count, and what it covers is a tag that says 'reading', two controls away. | Put one verb, the card count and the chosen cards on the button or right beside it. | app/src/Runs.tsx `RunsContent` (.runs-scope pill and the Identify `Button`) | both |
| slows | words | One tag slot mixes counts, next steps, past events and orders, and Written, Failed and Pending name no next step. | Say every row's state one way: the next act, or done. | app/src/RunsStage.tsx `stageOf` | both |
| irritates | act button | The reload arrow does not spin after the first load, R does not press it, and a Refresh button with the same arrow sits beside it. | Give one reload control that shows it is working and answers R, and give no other button the same arrow. | app/src/Runs.tsx `RunsContent` (`ReloadButton` with hotkey off and busy tied to the first load, beside the 'Refresh' button) | both |
| irritates | card line | The row name is sometimes a box name, sometimes '8 boxes', sometimes a deleted box and sometimes a whole sentence, and only some show a card count. | Use one name pattern with the card count always, and a short 'No box' where none is known. | app/src/RunPanel.tsx `scopeOf` and `NO_BOX_SAID`; app/src/runScope.ts `runPlaceLabel` | both |
| irritates | exception row | Runs from September still sit in the list as Failed (or Pending where nothing was tried), with no reason, no next step and no way to clear them on the row. | Say on the row what an old run waits for, and offer to read it again or put it away. | app/src/RunsStage.tsx `stageOf` (cases 'ready' and 'failed'); app/src/RunPanel.tsx `runRow` | both |
| irritates | figure | The live check is now short, but when it opens it does not say when it last ran, only that the time will show after a preview. | Show the date of the last check as soon as the check opens. | app/src/LiveReconcile.tsx `LiveReconcile` (`.livecheck-age`) | read in code |
| irritates | figure | The Match step line repeats the product count and the review count shown in the numbers just above it. | Show each count of a run once. | app/src/RunPanel.tsx `summaryOf` case 'join', against `.runs-figures` | read in code |
| irritates | page frame | Once he scrolls, only the 'Runs' title stays, and Identify, Refresh and the run count are gone. | Keep the main acts and the count in view while the list scrolls. | app/src/Runs.tsx `.runs-actions` inside app/src/ReviewQueue.tsx `Sheet` (.bn-overlay-body scrolls) | both |
| irritates | page frame | The run count line, the step names and the list group names are plain text, not real headings to jump between. | Make each visible section title a real heading. | app/src/RunPanel.tsx `StepCard` (`run-step-title` span) and `.runs-master-head`; app/src/kit/index.tsx `EmptyState` | read in code |
| irritates | row state | Nothing on a run row shows that it opens until the mouse is over it and the row tints. | Show at rest that a row opens, and what its next step will do. | app/src/RunPanel.tsx `runRow`; app/src/RunPanel.css `.run-row:hover` | both |
| irritates | words | When he picks boxes to read, the run list behind still groups the runs under 'Picked drawers' and 'Other drawers'. | Say 'box' everywhere a box is meant, the list group names included. | app/src/RunPanel.tsx `RunPanel` run list groups (captions 'Picked drawers', 'Other drawers', about line 1496) | read in code |
| irritates | words | An open run still shows token counts and long batch codes, and the step called Match has buttons that say Join. | Use one plain name for each step on its title and its buttons, and keep token counts and batch codes out of the main view. | app/src/RunPanel.tsx `RunPanel` Identify step row `.runs-kv-row` and Match step buttons 'Join Again' / 'Join with an export…' | read in code |
| irritates | words | In the paid read box, 'reading' means the photo size and crop choice as well as reading a card. | Use 'read' only for reading a card, and call the size and crop choice 'photo settings'. | app/src/RunsComposer.tsx photo step ('One reading for this press', 'How these cards are read', 'What this reading sends') | read in code |
| irritates | words | An open Match step on a matched run still starts with a long note about what Join Again does and does not change. | Give each step one short line or none. | app/src/RunPanel.tsx `RunPanel` Match `StepCard` lede ('Changed a set, game, rarity or finish on Inventory?...') | read in code |
| irritates | words | The photo step of the paid read names the chosen cards twice, once in the box and once at the bottom, under the heading 'One reading for this press'. | Name the chosen cards once, with no words about how a press works. | app/src/RunsComposer.tsx photo step (`run-read-scope` and the footer `runs-composer-note`) | read in code |

## Ruled


## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Run list | loading | RunPanel `loaded` false | kit Loading (5 rows) | 'Reading the runs' |
| Run list | empty | runs.length === 0 and no failure | kit EmptyState | 'No runs yet' with 'Identify a box' |
| Run list | one or many | runs.length | .runs-master-head + runRow | '1 run' / 'N runs' |
| Run list | some running | row.live | live Pill + StagePill + StageBar | 'N running', 'Running 5m', 'Collecting', pulsing |
| Run list | grouped by picked boxes | RunsContent selection.box (drawers) | .run-group | 'Running', 'Picked drawers', 'Other drawers' |
| Run list | cards wait for Join Again | row.join_again, waitedAtFirst | .run-row-waits | a line on the row, held on top |
| Run list | row open | openRun | .run-row[aria-current] | tint and left bar |
| Run list | not started or unread | row.phase ready/identify, openCounts, unconfirmed | StagePill | 'Pending', 'Not sent', 'Not read', 'N of M read', 'Not confirmed' |
| Run list | failed | row.phase 'failed' | StagePill warn | 'Failed', no reason |
| Run list | match stopped or signed out of TCGplayer | row.match_problem, matchFailure(run) | StagePill warn | 'Sign in again', 'Needs sets', 'Match stopped', 'Not matched' |
| Run list | on the way | row.phase join/emit, counts.queued_main | StagePill | 'Matching…', 'N to review', 'Next: Pricing' |
| Run list | done | phase reconcile/done, nothing_to_join | StagePill ok + StageBar | 'Written', 'Compared', 'Empty slots' |
| Run list | unknown phase | stageOf default | StagePill | 'Unknown' |
| Run list | failed read of the list or the boxes | listDown, pageFailure | RunPanel banner()/Notice | notice; the boxes read retries every 4s; no empty claim |
| Run list | stuck or locked sends | SubmissionClaims claims, unreadable, collected | SubmissionClaims | 'Cards locked by a send', Unlock, 'Release this record?'; nothing when none |
| Run list | locks never read | SubmissionClaims failure and claims null | nothing (returns null) | silent |
| One run | nothing picked | openRun null | EmptyState 'Pick a run' (hidden by CSS at every width) | never seen; the list fills the sheet |
| One run | first open, loading | detail === null | loadingPanel | 'Reading the run' |
| One run | switching runs | loading (placeholder from the row) | dimmed inert panel | old frame, grayed |
| One run | failed read of the run | runDown | runOutage banner | notice with dismiss |
| One run | box deleted or unknown | detail.box_former; runPlaceLabel null | .runs-detail-h, Rebind button | '(deleted)' or 'This run has no box on record.' |
| One run | read running | detail.live, not collecting | RunBecame | 'Running … keeps running if you close this tab' |
| One run | read failed or send refused | phase 'failed', refusedSend | RunBecame Notice | 'Nothing was sent', Identify Again |
| One run | answers to collect, waiting, long wait, stopped, saved | becameState, cutOff, collecting_since | RunBecame | Collect Answers and one sentence; 'Answers saved' |
| One run | send unconfirmed, held, or being read elsewhere | unconfirmed, released, claim_held, read_elsewhere | RunBecame | sentence; Identify Again off while held |
| One run | answers gone or no card list | answers_expired, no_card_list (goneSaid) | RunBecame | 'no longer kept'; Identify Again or Finish This Run |
| One run | cards left waiting or retired as empty | left_waiting; RetiredCards | RunBecame, warn Notice | sentence with links |
| One run | money | identifyCost, moneyLine | Pill and muted line | 'Costs money', 'Spending now', 'Cost $', 'Nothing spent', 'Already paid', 'May be billed' |
| One run | counts after the match | detail.joined | kit Stat x4 | Cards in, Products, To review, Parked |
| One run | match options and what will be asked | scopeInfo, scopeFailed, optionsOpen, setsRead | Match StepCard, Retry, Notice | sentence; set list loading, failed or empty |
| One run | press busy, refused, or changed elsewhere | busy, trouble, fetchRefusal, matchAgain reason 'running'/'cut_off' | banner, Notice, SignInNotice, toast | buttons off; notice; 'already being matched' |
| One run | step result or fetch receipt | stepOut, fetched | .run-result, .run-receipt | 'finished' / refused / differences; 'Export fetched' or 'reused' |
| Run files | none, log, files, copy failed | shownRunFiles; console empty; LogWell failedOn | RunFiles, LogWell | no Files line; 'No log for this run.'; 'Not copied' |
| Rebind sheet | checking, found, nothing, already done, rebound, failed | busy, result, failure | RunRescue | dot line, figures, notice or receipt |
| Paid read composer | picking cards: loading, no boxes, nothing ticked, no runs, failed read | stage 'select', draft.start | RunsComposer | skeleton, EmptyState or Notice |
| Paid read composer | photos: preview loading or failed, cannot decode, matching setup, refused with another run | stage 'read', preview, previewTrouble, refusedRun | RunsComposer, MatchPrepare | notice; 'Open That Run' |
| Paid read composer | cost: check failed, nothing to send, already paid for, part failed, start not confirmed | stage 'quote', quote, partial, lost | RunsComposer | notice; 'Check Cost Again' |
| Paid read composer | started | stage 'started' | receipt | 'The run has started', 'Watch the run' |
| Live check sheet | waiting, preview, refused, failed, partly left, done | LiveReconcile busy, fetching, report, refused, failure | LiveReconcile | notices and a server log |

## Shared parts drawn by hand here

- card line: app/src/RunPanel.tsx `runRow` and app/src/Home.tsx `.home-run`. The same run is drawn two ways: Home shows date, clock time and card count; this list shows day and age, no time, and seldom a count.
- row state: app/src/RunsStage.tsx `StageBar`; app/src/RunPanel.tsx `StepCard`; app/src/RunsComposer.tsx `.runs-stages`. Three hand-made step markers: a six-piece bar, a four-card stepper and a numbered chip row, with different step names.
- this screen only: app/src/RunPanel.css `.runs-stepper*`. A fourth stepper style that no component on main uses.
- act button: app/src/RunsDrop.tsx `FileButton` and `DropZone`. A label dressed as a button and a dashed drop box, each with its own focus and off look.
- act button: app/src/RunPanel.tsx 'Price and send on Pricing' anchor. A link hand-dressed as the blue button.
- exception row: app/src/RunPanel.tsx `banner`, `matchProblem`, `RunBecame`, `.run-result`; app/src/SubmissionClaims.tsx. Problems are drawn as a notice with a bolted-on X, a notice with retry, plain sentences with a button, or a pill block.
- figure: app/src/RunPanel.tsx `identifyCost` and `moneyLine`. The run's cost is worded twice, once in a pill and once in a gray line.
- this screen only: app/src/RunPanel.tsx `.run-receipt`; app/src/RunRescue.tsx `.bn-receipt`; app/src/RunsComposer.tsx `.runs-receipt`. Three receipt looks.
- overlay: app/src/Runs.css `.runs-composer`. Its own head, foot and close, and it turns into a bottom sheet under 767px while the kit switches under 640px, so at about 720 it rises from the bottom.
- width: app/src/ReviewQueue.css `.review-runs-sheet`; app/src/RunPanel.css `@container runs`. Own sheet width and a 700px split: list and run sit side by side at 820, one column at about 720.
- words: app/src/RunPanel.tsx group captions and retry buttons; app/src/Runs.tsx scope pill. 'drawers' for boxes; 'Try again' and 'Try Again'; 'Identify' and 'reading' for one act.
- color role: app/src/RunsStage.tsx `stageOf` tones. Amber covers review work, failure, sign-in and unsent reads.
- chart: app/src/Runs.css `.runs-stagebar`. Hand-made bar with a hover-only key and its own dark-theme track.

## Must survive

- The whole row is one button; the open run keeps a tint and a side bar.
- State is a word plus color, with a check on finished runs.
- Matching runs by itself and a problem becomes the run's next step (D273 Q4).
- The paid read shows the cost before the spend press (D273 Q5); free steps say Free; a send that may be billed says so.
- Runs with cards waiting for Join Again stand on top and keep their place after the press.
- A failed read is never drawn as an empty list, the outage is said once, and the run can be retried.
- Sign in to TCGplayer from the problem itself, without leaving the run.
- A deleted box is marked, and Rebind previews for free before it writes.
- Server text and logs stay closed behind 'What the server said'; files stay closed.
- The day said for a run is one Central day, with age beside it for recent runs.
- Old links still land: a named run, the composer, a chosen box, and Join Again.
- The locked-cards block takes no room when nothing is locked.

## A test or a look can check

- With many free-reader runs seeded, every row differs by box or box count, card count, day or time.
- A free-reader run over one box shows that box's name.
- No row name is a sentence about missing data.
- Each row says its current step in words, and no text on screen says 'Hover'.
- A written run looks finished, or the row names the step left.
- In all four themes a failed run's color differs from 'to review' and 'Next', and the row gives reason and act.
- Stopped runs (sign-in, failed, match stopped) stand above finished ones and are counted at the top.
- A sign-in row names TCGplayer and offers the sign-in press.
- Pressing a row's named next step lands on that step in one press.
- Only one reload control shows, and nothing else on this screen is called Refresh.
- The main paid-read press or the text touching it says how many cards it covers.
- After scrolling to the last run, Identify and reload are still in view.
- Bar or step marks measure at least 3 to 1 in all four themes.
- At 1440, 820 and 720 there is no sideways scroll, and an open run always has a way back to the list.
- At 720 the paid-read window is a centered dialog, as other dialogs are.
- A failed list read shows a failure with a retry, never 'No runs yet'.
- No money can be spent before a price is on screen.
- No raw run id or server text shows at rest or on row hover.
- Tab reaches every row, Enter opens it, and the focus ring is not cut.
- Each row's date says what it is the date of.

## A finger alone

- The complaint is 44px for a finger: with a mouse the 34px buttons and the small reload and close icons can be pressed.
- It rests only on a tablet having no hover or keyboard; the missing step names stand for a mouse in the bar-label line.

## Unknown


## Done since the reviews

- UX-010: app/src/RunsComposer.tsx: the cost check runs on opening (`autoQuoted` effect) and `.runs-quote-line` draws the live counts from the quote; the fixed 2,535 survives only in comments.
- UX-038: app/src/kit/index.tsx `Notice` and `ServerSaid`: codes and raw detail stay behind the closed 'What the server said' (D269).
- UX-044: app/src/RunPanel.tsx `TITLES.emit` = 'Price and send' and `summaryOf` 'File written'; app/src/SendCard.tsx 'Write the file'; no visible 'Emit' string found in app/src outside the Gallery and demo files.
- UX-102: app/src/RunPanel.tsx `TITLES.reconcile` = 'Compare'; app/src/LiveReconcile.tsx sheet title 'Check what is live'.
- UX-114: app/src/RunPanel.css `.runs-master` / `.run-list` ('THE LIST SCROLLS WITH THE PAGE (UX-114)'): no sticky box or height cap; the December 25 picture shows the list running on.
- UX-122: app/src/RunPanel.tsx: the rarity tip is gone from above the steps; what remains sits inside the Match `StepCard` body.
- UX-124: app/src/RunPanel.tsx emit `StepCard`: a short summary line and one link 'Price and send on Pricing', no paragraph or note.
- UX-148, UX-151: app/src/RunPanel.css `.runs-body:not([data-open='true'])`: with no run open the list takes the full width and the 'Pick a run' panel is not drawn; seen in the December 25 picture at 1440.
