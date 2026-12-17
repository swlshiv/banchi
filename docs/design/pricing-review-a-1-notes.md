# Pricing, each row shows its change: design notes

Designer: pricing-review-a-1. Designer kind: directed. Direction: no separate list at all. Each row
shows its own change: TCGplayer's price now, struck, then the new price in the row's field. The send
bar shows only the Send press and counts. A count is a filter on the list, not a popup.

Mockup: `pricing-review-a-1.html`. It opens from disk. It uses the repo's fonts and the `--bn-*`
tokens copied from `pricing.html`. Every name and figure on it is made up. It starts from the kept
mockup `pricing.html` and from the decision against preview popouts (slug no-sidesheet-popouts, on the build branch
`worktree-pricing-needs-today-00a1ff`, not yet on main). It changes only
the send bar, the rows and what a count press shows.

Deep links: `#s=rest` (default), `#s=live`, `#s=all`, `#s=small`, `#s=long`, `#s=falls`, `#s=kept`,
`#s=failed`, `#s=refused`, `#s=sent`. Add `&w=1440` or `&w=820` for one frame, `&t=dark` or
`&t=light`, `&notes=off` to hide the dashed tags, `&hide=edge,strike,livechip` to cull options and
`&y=N` to scroll the page N pixels. With no `t`, the page follows `prefers-color-scheme`. Each frame
draws a dashed line at 900px.

Drawn at 1440 and 820, dark, every state. Light is checked at 1440 in `#s=live`. Each frame has a
dashed line at 900px, the bottom of a 900-high window.

Focus ids for the waiting page: `#sendbar`, `#counts`, `#count-live`, `#count-all`, `#count-kept`,
`#filterhead`, `#row-long`, `#refusal`, `#receipt`, `#needs`, `#summary`. The three options:
`#opt-edge` (option "edge"), `#opt-strike` (option "strike"), `#opt-livechip` (option "livechip").

## Choices

1. **No list opens from the bar.** The "1,089 copies" disclosure, its figures line and the live
   copies list (`SendCard.tsx` `MovesList`) are gone. The same facts are on the rows.
   Gain: no layer, sheet or push-down. The owner sees a change where the card is. Loss: no single
   glance of "every price this press moves". The live count's filter (choice 4) takes that job.
   Pick: yes. This is the first shape the decision against preview popouts names.

2. **Each row shows its own change, between the name and the price field.** The change reads
   "2 live at $0.15" plus an arrow at 1440, and "2 at $0.15" plus an arrow at 820. When this send
   carries the row, the old price is struck and the arrow is accent-coloured. A row that waits for a
   tick shows TCGplayer's price plain, with no strike and no arrow. A new copy with nothing live
   reads "new". A kept-off row shows the lock and its live price. The cell is right-aligned, so each
   arrow meets its field. The figures come from data the client holds already: `Pricing.tsx`
   `liveMoves` (sku, copies, was, price), `priceChanges` and `listedChanges` (was, price).
   Gain: the owner reads a change where it happens, and a tick shows its effect on the row it
   ticked (the strike appears). Loss: the row gets a fifth column. At 820 the reason column narrows to
   8rem and cuts at its first comma. Pick: yes.
   Departs from: `pricing.html` choice 4 (tick, name, price, reason, press). Owner grant: yes.

3. **The bar holds the Send press and the counts, nothing else.** The counts are 1,089 copies, 878
   new, 554 live moves, 19 rises, 65 falls and 127 typed. After a divider comes 38 kept off, with the
   lock. Each count has the summary line's quiet chip fill, so it reads as a press at rest. The Send press keeps its words (`SendCard.tsx` `MovesPhrase`, round 7). At 1440 it is one
   line, 48px. At 820 the bar wraps: the press on line one and the counts on line two, 92px in all,
   still the one sticky part. The same bar wraps by its own width, not by a media query.
   Gain: every figure is one look away, with no press. Loss: at 820 the sticky part is 92px, not 48px.
   Pick: yes.
   Departs from: `pricing.html` choice 2 ("one line, 48px, at every width"). Owner grant: yes.

4. **A count is a filter on the list under the bar (`#s=live`, `#s=all`, `#s=falls`, `#s=kept`).**
   A count press shows the rows that count is made of, from every group, folded or not, under their
   group heads (Needs You, Suggested Changes, Going at the Rule). The rows are the same rows, with the
   same columns, as at rest. A second press on the same count, or "Show Needs You", goes back to
   rest. The pressed count has the accent fill and edge, and `aria-pressed`.
   Gain: "which rows does this send touch" has a one-press answer, and the answer is the worklist
   itself, where a row can be fixed. It also reaches rows that are folded at rest: 513 of the live
   rows sit in Going at the Rule. Loss: a filtered view hides Needs You until the owner goes back.
   Pick: yes.

5. **The list is the last thing on the page.** In a filtered view the summary line is not drawn.
   Nothing sits under the list, so a count press changes only the area it controls and moves nothing
   below it (D118, a press never moves other content; layout rule `ux-control-beside-area`).
   Gain: D118 holds for the new press. Pick: yes.

6. **The count's own sentence heads the filtered list (`#filterhead`).** Examples: "65 falls, down
   $0.98 in all." and "554 live copies move to new prices, in 211 cards." The money lives here, not
   in the bar, so the bar stays counts only. Gain: each figure's money is next to the rows it
   totals. Loss: at rest the money is one press away. Pick: yes.

7. **A filtered group opens 50 rows at a time (`#s=all`, 612 cards).** "Show 50 more, 469 left"
   closes each group. Gain: a 500-row filter is not a 22,000px page. Loss: the browser's find reaches
   only the drawn rows. This is the kept mockup's choice 11, reused. Pick: yes.

8. **A small send draws whole (`#s=small`, 12 rows).** With fewer than 50 rows per group nothing
   folds, so the owner sees every row of the send on about one screen. Pick: yes.

9. **A row that stops matching stays where it is until the next count press.** For example, the
   owner unticks a row inside "554 live moves". Its strike and arrow go, but the row keeps its slot
   (guidance `ux-order-holds-still`). The count in the bar changes at once. Not drawn as its own
   state. Pick: yes.

10. **A press's answer takes the counts' slot in the bar, at the same height.** The refusal
    (`#s=failed`, `#refusal`) reads "Banchi could not read what is live at TCGplayer, so nothing was
    sent." with "Try again" (the kit's `Retry`). The server's text sits behind an info press as a
    tooltip (D196, D269). The receipt (`#s=sent`, `#receipt`) reads "1,089 copies went live at 6:02
    PM. Banchi checks TCGplayer again after 6:32 PM." The kept-off count stays beside it.
    "Take N Copies Back" goes in the same slot when the server says the copies can be taken back
    (not drawn). Gain: the answer is at the press (`ux-answer-at-press`). The bar keeps its height,
    so nothing moves. Loss: while an answer shows, the send counts are not in the bar. They come back
    on the next press or tick. Pick: yes.
    Departs from: `pricing.html` choice 3 (receipts and refusals draw under the bar, in the flow).
    Owner grant: yes.

11. **Refused prices are rows, not a list (`#s=refused`).** "TCGplayer's price is not the one this
    list showed." takes the slot, with a pressed "3 cards" count and "Send These Prices". The list
    shows those three rows. Each row's change shows TCGplayer's price now in amber, struck, with the
    arrow to the price to send. Its reason reads "list showed $24.99".
    Gain: the same pattern as every other change. Loss: "Send $30.00?" per row (`ResendPrices`)
    becomes one press for all three. Pick: yes.
    Departs from: `SendCard.tsx` `ResendPrices` (a named list in a notice). Owner grant: yes.

12. **Download and Refresh move to the title row.** At 1440 they keep their names. At 820 they show
    icons with their names as labels. Gain: the bar has one press. Loss: Download, which is a second
    way to send, is no longer beside Send. Pick: yes.
    Departs from: `pricing.html` choice 2 (the bar holds Download and Refresh). Owner grant: yes.

13. **Kept off moves from the summary line to the bar.** The summary line keeps 402 suggested, 842
    at your rule and 221 left out. The label shows once on the screen (`ux-label-once`). Pick: yes.

14. **Option "edge" (`#opt-edge`): a 2px accent edge on each row this send carries.** Gain: in Needs
    You the owner sees at a glance which rows go. Loss: one more mark. The tick and the strike say
    the same thing. Pick: keep it.

15. **Option "strike" (`#opt-strike`): the old price is struck.** Hidden, the old price is only
    muted. Gain: "this price ends" reads without the arrow. Loss: a struck figure is harder to read.
    Pick: keep it.

16. **Option "livechip" (`#opt-livechip`): a count for the live copies that move.** Gain: the
    one-press answer to the owner's question about the live copies. Loss: 554 shows twice in the bar,
    in the Send press and in the count. Pick: keep it.

17. **The long name (`#s=long`, `#row-long`).** A 70-character name against the widest change, "2
    live at $1,199.99" plus the arrow, cuts with an ellipsis and keeps "Foil". The whole name is the
    title. It fits at 820. Pick: yes.

## Where each figure on today's bar lives

| Today | Now |
|---|---|
| "1,089 copies ready to send" | Bar count "1,089 copies". The sentence heads its filter (`#s=all`). |
| "878 new, listing for $35.42" | Bar count "878 new". The sentence heads its filter. |
| "19 rises, up $0.32 in all" | Bar count "19 rises". The sentence heads its filter. |
| "65 falls, down $0.98 in all" | Bar count "65 falls". The sentence heads its filter (`#s=falls`). |
| "127 typed by you, listing for $929.34" | Bar count "127 typed". The sentence heads its filter. |
| "38 kept off TCGplayer, not in this send" | Bar count "38 kept off", after the divider. The sentence heads its filter (`#s=kept`). |
| Live copies list ("2 live copies, $0.15 to $0.14") | Each row's change cell. The "554 live moves" count filters to them (`#s=live`). |
| Refused prices list | The rows, filtered by the refusal's count (`#s=refused`) |
| Receipt, refusal, Retry | The bar's slot, at the counts' height |
| Download, Refresh | Title row |

## For the builder

- Each count needs the row keys it is made of. `Pricing.tsx` `figures` already walks every row and
  sorts it into fresh, up, down and typed. It can keep the keys as it counts. `liveMoves` already
  holds the live moves by sku. Kept-off rows are the "Show Kept Off" rows. No server change is needed.
- A count's width changes when its number changes on a tick. Give each count tabular figures and a
  minimum width for its widest count, so a tick does not shift its neighbours (D313).
- In a filtered view the page scrolls to the head line, under the sticky bar, so the first matching
  row is in view.
