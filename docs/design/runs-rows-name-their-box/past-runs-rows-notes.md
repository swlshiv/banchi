Past Runs rows name their box: design notes

Designer kind: informed. Mockup: `past-runs-rows.html`. Every figure, box name and date in it is a sample.

Open it with `#s=<state>&t=<theme>`. States: `all`, `free`, `boxes`, `deleted`, `nobox`, `sameday`, `minute`. Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`.

No question goes to the owner. Each choice below follows the lane brief or a repo rule.

## Choices

1. **One name for every run: box, card count, day, clock time.** `app/src/runScope.ts` `runPlaceLabel` and `runCardsSaid` build the box and the count, and `app/src/RunsStage.tsx` `runMade` the day and time. Gain: every screen says the same words. Loss: the name is longer. Pick: yes (the brief, points 1, 2 and 4).

2. **The sheet row takes two lines.** Line 1 is the box, with the stage pill. Line 2 is the count, day and time. The age ("2 days ago") leaves the row, because the day and time replace it. The opened run keeps it. Gain: the four facts read in one order and fit the 320px list. Loss: the row no longer says the age. Code: `app/src/RunPanel.tsx` `runRow`. The stage pill follows line 2 in the markup, so a screen reader hears the whole name before the stage. Pick: yes.

3. **"Free Read" is a small note at the end.** On the sheet it sits at the right end of line 2. On Home it is the last part of the line under the box. Gain: a free read and a paid run line up alike. Loss: none seen. Pick: yes (the brief, point 1).

4. **A long name wraps and is never cut.** The words "and 2 More Boxes" and "(Deleted)" stay together. Gain: two long box names with one beginning never read alike. An iPad has no hover to show a cut name. Loss: a long name makes its row taller. The height is set when the list loads, so no press moves it. The rules are `.run-row-scope` in `app/src/RunPanel.css` and `.home-run-box` in `app/src/Home.css`. Pick: wrap.

5. **The first box by name leads, and the run lists them all.** Sort the names in natural order. The row says "WB1 R2 and 2 More Boxes", or "and 1 More Box". The opened run lists every name under the title, and the row's name shows the list on hover. Gain: the order is one a person can guess, and no box number shows (`D259`). Loss: the first box may hold the fewest cards. Pick: by name.

6. **"No Box" and "Card Count Unknown".** A run with no box says "No Box" in the box's place, in the second ink. It replaces the sentence `NO_BOX_SAID`, and Home's word "Run". A run with no count on record says "Card Count Unknown", never 0 and never nothing. Pick: yes.

7. **"1 Card", "41 Cards".** Title Case, as the brief writes it. The "cards wait for Join Again" line stays a sentence in lower case. Pick: yes.

8. **A deleted box keeps its name, then "(Deleted)".** Where the server cannot recover the name, it stays "Box 1 (Deleted)" (`app/src/runScope.ts` `runPlace`). Pick: yes.

9. **One count for a run.** A joined run counts the cards it read, as its own page does (`app/src/runScope.ts` `cardsRead`). Else take `scope.cards`, else `photographed` plus `already_answered`, else `nothing_sent` (`app/src/runScope.ts` `runCards`). Every name of a run uses that one. A picker row of the composer and its line about the pick say the count the pick takes (choice 12). Pick: yes.

10. **The day is the day the run was made.** The day comes from `app/src/RunsStage.tsx` `runDay` through `app/src/dates.ts` `dayDate`, and the time from `clockTime`. Hover on line 2 says "When this run was made". The row's own hover keeps the run id, which the browser cases select by. The server already sorts the list by the made time. Pick: yes.

11. **Two runs that would read alike show seconds.** When box, count, day and minute all match, both rows show the seconds. Gain: they never read alike. Loss: the time changes its form for that pair only. Pick: seconds, because the run id may not show (`D196`).

12. **In a sentence, the same parts join with commas.** For a toast, a refusal or a picker: "WB1 R2 and 2 More Boxes, 124 Cards, Dec 23, 2026 at 11:05 AM", then ", Free Read" for a free read. A toast that holds the name says no second sentence about when the run started. The composer's line about a picked run says the count the pick takes, as its picker row does, and no count where the row states none (`app/src/RunsStage.tsx` `runTitle`). Pick: yes (`D218`: no typed dot).

13. **Every row is built alike.** A state adds or removes words only. Nothing shifts when "Free Read" or "(Deleted)" shows, and no press changes a row's height.

## Beyond the lane's three names

- `server/pipeline_routes.py` `_summary` sends `box_names` with `boxes`, typed in `app/src/types.ts` `RunSummary`.
- The full list of boxes sits under the title of the opened run in `app/src/RunPanel.tsx`, in `.runs-detail-boxes`.
- The toasts (`app/src/RunPanel.tsx` `ranElsewhere`), the Re-Check links (`app/src/ReviewQueue.tsx` `RunLinks`) and the composer's line take `app/src/RunsStage.tsx` `runTitle`. The pickers (`app/src/Pricing.tsx` `PickRuns`, `app/src/RunsComposer.tsx` `runOption`) draw the same parts in their own rows.
- `app/src/dates.ts` `clockTime` gives the seconds for choice 11.

The new rules are in the mockup's style block marked `proposed`. All other style there is the app's own, read from `app/src` with comments removed.

## Read on main

- "(1 cards)" does not happen: `app/src/RunPanel.tsx` `cardsOf` already says "1 card". What changes is the capital.
- The other points hold by reading the code. No store was run.
