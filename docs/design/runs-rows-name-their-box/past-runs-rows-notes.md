Past Runs rows name their box: design notes

Designer kind: informed. Mockup: `past-runs-rows.html`. Every figure, box name and date in it is a sample.

Open it with `#s=<state>&t=<theme>`. States: `all`, `free`, `boxes`, `deleted`, `nobox`, `sameday`, `minute`. Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`.

No question goes to the owner. Each choice below follows the lane brief or a repo rule.

## Choices

1. **One name for every run: box, card count, day, clock time.** One function in `app/src/runScope.ts` builds the parts, beside `runBoxLabel` and `runPlaceLabel`. Gain: every screen says the same words. Loss: the name is longer. Pick: yes (the brief, points 1, 2 and 4).

2. **The sheet row takes two lines.** Line 1 is the box, with the stage pill. Line 2 is the count, day and time. The age ("2 days ago") leaves the row, because the day and time replace it. The opened run keeps it. Gain: the four facts read in one order and fit the 320px list. Loss: the row no longer says the age. Code: `app/src/RunPanel.tsx` `runRow`. The stage pill follows line 2 in the markup, so a screen reader hears the whole name before the stage. Pick: yes.

3. **"Free Read" is a small note at the end.** On the sheet it sits at the right end of line 2. On Home it is the last part of the line under the box. Gain: a free read and a paid run line up alike. Loss: none seen. Pick: yes (the brief, point 1).

4. **A long name wraps and is never cut.** The words "and 2 More Boxes" and "(Deleted)" stay together. Gain: two long box names with one beginning never read alike. An iPad has no hover to show a cut name. Loss: a long name makes its row taller. The height is set when the list loads, so no press moves it. Today the row cuts the name with "…" (`app/src/RunPanel.css` `.run-row-scope`, `app/src/Home.css` `.home-run-box`). Pick: wrap.

5. **The first box by name leads, and the run lists them all.** Sort the names in natural order. The row says "WB1 R2 and 2 More Boxes", or "and 1 More Box". The opened run lists every name under the title, and the row's name shows the list on hover. Gain: the order is one a person can guess, and no box number shows (`D259`). Loss: the first box may hold the fewest cards. Pick: by name.

6. **"No Box" and "Card Count Unknown".** A run with no box says "No Box" in the box's place, in the second ink. It replaces the sentence `NO_BOX_SAID`, and Home's word "Run". A run with no count on record says "Card Count Unknown", never 0 and never nothing. Pick: yes.

7. **"1 Card", "41 Cards".** Title Case, as the brief writes it. The "cards wait for Join Again" line stays a sentence in lower case. Pick: yes.

8. **A deleted box keeps its name, then "(Deleted)".** Where the server cannot recover the name, it stays "Box 1 (Deleted)", as today (`app/src/runScope.ts` `runBoxLabel`). Pick: yes.

9. **One count for a run.** Take `counts.cards_in`, else `scope.cards`, else `photographed`, as `app/src/Home.tsx` `runCards` does now. The sheet uses the same source. Today the sheet shows no count for a whole box (`app/src/RunPanel.tsx` `scopeOf`). Pick: yes.

10. **The day is the day the run was made.** The day comes from `app/src/RunsStage.tsx` `runDay` through `app/src/dates.ts` `dayDate`, and the time from `clockTime`. Hover on line 2 says "When this run was made". The row's own hover keeps the run id, which the browser cases select by. The server already sorts the list by the made time. Pick: yes.

11. **Two runs that would read alike show seconds.** When box, count, day and minute all match, both rows show the seconds. Gain: they never read alike. Loss: the time changes its form for that pair only. Pick: seconds, because the run id may not show (`D196`).

12. **In a sentence, the same parts join with commas.** For a toast, a refusal or a picker: "WB1 R2 and 2 More Boxes, 124 Cards, Dec 23, 2026 at 11:05 AM", then ", Free Read" for a free read. A toast that holds the name drops its second sentence "That run started …". Pick: yes (`D218`: no typed dot).

13. **Every row is built alike.** A state adds or removes words only. Nothing shifts when "Free Read" or "(Deleted)" shows, and no press changes a row's height.

## What the builder needs beyond the lane's three names

- `server/pipeline_routes.py` `_summary` sends `boxes` as a count only. The names in `standing` must go on the wire too, with their field in `app/src/types.ts` `RunSummary`.
- The full list of boxes sits under the title of the opened run in `app/src/RunPanel.tsx`, with a new rule `.runs-detail-boxes`.
- `app/src/RunPanel.tsx` `ranElsewhere` still says "a free reader run".
- `app/src/Pricing.tsx` (the run picker), `app/src/ReviewQueue.tsx` `runName`, and `app/src/RunsComposer.tsx` `runSaid` and `runOption` build their own names.
- `app/src/Home.css` needs the wrap rule for the title.
- `app/src/dates.ts` needs a time with seconds for choice 11.

The new rules are in the mockup's style block marked `proposed`. All other style there is the app's own, read from `app/src` with comments removed.

## Read on main

- "(1 cards)" does not happen: `app/src/RunPanel.tsx` `cardsOf` already says "1 card". What changes is the capital.
- The other points hold by reading the code. No store was run.
