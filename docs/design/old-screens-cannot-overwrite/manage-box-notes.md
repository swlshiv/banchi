# Manage box: a press on an old sheet

Mockup: `manage-box.html`. Sizes 1440 by 900 and 820 by 1180 (the heights are assumed). Themes
`light`, `dark`, `abyssal-bloom`, `carnival-midway`. No figure on the page is real.

## Deep links

`manage-box.html#s=<state>&p=<moment>&v=<show>&w=<width>&t=<theme>`

- `s`: `delete`, `move`, `claims`, `names`, `sections`.
- `p`: `held` (the refusal stands), `fresh` (after Show It Again), `rest` (before the press).
- `v`: `both`, `new`, `today`. `w`: `1440`, `820`. `bare=1` draws one frame at 1 to 1.

Examples: `manage-box.html#s=delete&p=held`, `manage-box.html#s=names&p=fresh&t=dark&w=820`.

## Choices

The brief asks for one version per state, so no item has an option to hide.

1. **The refusal is the kit `Popover` at the pressed button.** It sits under the button when it
   fits, else above it (`app/src/kit/overlay.tsx` `Popover`). Inside it: a warn `Notice` and one
   press. Departs from: `app/src/BoxOps.tsx` `BoxOps`, which draws a refusal as
   `SettingsTrouble` above the action row. That pushes the buttons down under the pointer, and
   D313 (nothing moves unless the person moved it) forbids it. Gain: nothing on the sheet moves
   when the refusal appears or clears. Loss: where it opens above the button, it covers the
   confirm sentence (Delete) or the Note field (claims) until the person presses or dismisses.
   Pick: the popover.
2. **The sheet draws what it read until Show It Again.** The screen still reads again after the
   write (`app/src/afterWrite.ts` `afterWrite`); the sheet only holds what it draws. The open
   editor, the picks, the armed claim fields and the typed words stay. The same hold is in
   `app/src/changedElsewhere.tsx` `useChangedElsewhere`. Gain: the person reads what changed
   beside what they saw, and loses nothing typed. Loss: old figures stand while the refusal
   stands. Pick: hold.
3. **The sentence says what was not done, then what changed.** Title per press: "Nothing was
   deleted.", "Nothing was moved.", "Nothing was changed.", "Nothing was saved." Body: "This box
   changed since you opened it." and one count: "It had 5 cards. It has 7 now." The move counts
   cards on hand. The names count sections. When both counts are equal, the second sentence is
   "Its cards or sections are not the same." When the box is gone: "This box was deleted in
   another window.", and Show It Again closes the sheet. The browser cases on this branch look for
   "changed since". One home for the sentence: `app/src/server.ts`, beside `sectionGoneLine`, and
   listed in `nonRequests` of `scripts/screen-freshness.mjs`. The pressed button stays busy until
   the new read lands, because the count comes from it. If that read fails, the popover shows the
   title, the first sentence and the press. Gain: the person can judge the press again. Loss: a
   count does not name which card changed. Pick: the count. An answer whose button has closed is a
   toast. It names the box in place of "This box", because it can stand over another screen. It
   leaves when a later answer on that box lands or its sheet opens again (`app/src/BoxOps.tsx`
   `dismissRefusal`).
4. **One press: Show It Again.** Title Case, as R5 (casing) asks of a button. It draws the new
   read and closes the popover. It never repeats the refused press. Gain: the person presses
   Delete or Move again only after they see the new figures. Loss: one more press. Pick: no
   "do it anyway".
5. **Keyboard.** `Popover` puts focus on Show It Again (`useFirstFocus`), and Escape or a press
   outside closes it. The refused button stays enabled. A second press sends the old digest, is
   refused again and opens the same popover. Gain: pressing Enter twice never deletes. Loss:
   after a dismiss, nothing on the sheet marks it as old until the next press.
6. **A typed section name stays on its divider.** After Show It Again, "Rares" is on Section 3,
   because its divider is now the third. A field the person did not type takes the stored name, so
   a name set in another window is not written over. Gain: the word stays with the cards it was
   typed for. Loss: the number beside the field changes. Pick: by divider, as the editor's own
   lead sentence says.
7. **Typed section starts stay.** The preview is kept and its reach is counted again against the
   new read. Starts that no longer fit get the existing validation words. Gain: nothing to type
   again. Loss: none seen. Pick: keep.
8. **One new style rule**, for `app/src/BoxOps.css`: `.boxops-stale`, 428px wide or the window
   less 16px, with the press on its own row. Gain: the popover covers the sheet's column edge to
   edge, with no ragged strip of text beside it. Loss: one more rule. Pick: add it.

## For the builder

- `app/src/BoxBrowse.tsx` reads the boxes for this sheet with `with_digest=1`. Each press sends
  the `content_digest` of the record the sheet draws, not of the newest read.
- `content_digest` is `server/capture_server.py` `_layout_digest`: dividers, section names, and
  each card's `cid`, `order`, section and whether it is on hand. It does not cover claims or notes. Two windows
  that each change claims still end with the later write. The brief names this digest, so this
  lane does not widen it.

## Critique

⚠️ DEGRADED: single-context (no sub-agent tool exposed). The context launcher did not run, so
the project context was read directly. `docs/DESIGN.md` was read; the repo has no PRODUCT.md.
This run covers all three pages of the lane.

| # | Heuristic | Score of 4 |
|---|---|---|
| 1 | Visibility of system status | 3 |
| 2 | Match with the real world | 3 |
| 3 | User control and freedom | 3 |
| 4 | Consistency and standards | 3 |
| 5 | Error prevention | 3 |
| 6 | Recognition over recall | 3 |
| 7 | Flexibility and efficiency | 3 |
| 8 | Minimal design | 3 |
| 9 | Error recovery | 3 |
| 10 | Help | n/a, a refusal has no help surface |

Total 27 of 36. Detector: three findings on each page (Inter as the main font, the skeleton
shimmer, a striped gradient). All three come from the product's own style sheets, which the page
inlines, and none is in a state this lane adds.

Findings and what was done:

- P1, fixed: the first popover was narrower than the sheet's column and cut text beside it (item 8).
- P1, fixed: a capture taken before the fonts loaded showed empty boxes. The page now loads its
  faces first.
- P2, fixed: the page reported "nothing moved" for a state that redraws, with nothing compared.
  It now says the panel drew the new read.
- P2, fixed: the refusals said "another screen" where the app says "another window", the phrase
  in `app/src/changedElsewhere.tsx`.
- P2, kept: the popover covers a sentence or a field at some sizes (item 1).
- P2, kept: no mark remains after a dismiss (item 5).
- P3, outside this lane: the press in `app/src/changedElsewhere.tsx` and
  `app/src/ReviewBandSheet.tsx` reads "Show it again", not Title Case.

Questions skipped: the lane brief says no question goes to the owner, so each was answered from
the repo's rules above.
