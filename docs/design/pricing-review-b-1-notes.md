# Pricing, review before send: design notes

Designer: pricing-review-b-1. Designer kind: directed. Direction: a review step, like a checkout
page. The worklist's send bar is one line of counts and one press. That press opens a full page
that lists every change the send makes, with grouped totals, search and sort, and two presses:
Send and Back. No overlay, sheet, drawer or popout. This is the second shape that the no-popouts decision
names. That decision is not on main yet: it is on the Pricing build branch,
`worktree-pricing-needs-today-00a1ff`.

Mockup: `pricing-review-b-1.html`. It opens from disk, with the repo's fonts and the `--bn-*`
tokens that `pricing.html` copies from `app/src/tokens.css`, plus `--bn-surface-glass`. Every
name, price and figure is made up from a fixed seed, and the totals are counted from the drawn
rows, so they always agree with the list.

Deep links (add `&w=1440` or `&w=820` for one frame, `&t=dark` or `&t=light`, `&y=N` to scroll):

| State | Link |
|---|---|
| Worklist at rest, the one-line bar | `#s=rest&w=1440&t=dark`, `#s=rest&w=820&t=dark` |
| Review, 527 changes (500+ rows) | `#s=review&w=1440&t=dark`, `#s=review&w=820&t=dark` |
| Review, 12 changes | `#s=few&w=1440&t=dark`, `#s=few&w=820&t=dark` |
| The 70-character name, marked | `#s=long&w=1440&t=dark`, `#s=long&w=820&t=dark` |
| Only the live copies that move | `#s=moves&w=1440&t=dark`, `#s=moves&w=820&t=dark` |
| A search with hits, a search with none | `#s=search`, `#s=nomatch` |
| Sending | `#s=sending` |
| Failed send, with Try Again | `#s=failed&w=1440&t=dark`, `#s=failed&w=820&t=dark` |
| Refused send, no retry | `#s=refused` |
| Sent receipt | `#s=sent&w=1440&t=dark`, `#s=sent&w=820&t=dark` |

Options the owner can cull: `&hide=column`, `&hide=change`, `&hide=moves` (or the strip at the top).

Focus ids for the waiting page: `#sendbar` (the worklist bar), `#to-review` (its press),
`#review-head` (the one sentence), `#summary` (the totals), `#send-press`, `#back`, `#changes`
(the list), `#row-long`, `#refusal`, `#receipt`, `#nomatch`, `#opt-column`, `#opt-change`,
`#opt-moves`.

## Where each figure of today's bar lives

| Today (`Pricing.tsx` `figures`, `SendCard.tsx`) | Now |
|---|---|
| "1,089 copies ready to send" | Worklist bar, first words. Review page, the top sentence. |
| "878 new, listing for $…" | Review totals, word for word. Bar: "878 new" at 1440. |
| "19 rises, up $… in all" | Review totals, word for word. Bar: in "84 price changes" at 1440. |
| "65 falls, down $… in all" | Review totals, word for word. Bar: in "84 price changes" at 1440. |
| "127 typed by you, listing for $…" | Review totals, word for word. Bar: "127 typed by you" at 1440. |
| "38 kept off TCGplayer, not in this send" | Review totals, word for word. Bar: "38 kept off". |
| Send press, "Send All 282 SKUs, 554 Live Copies Move to New Prices" (`MovesPhrase`) | Review page's Send press, same words, same function. |
| "1,089 copies" press and the live copies list (`MovesList`) | Gone from the worklist. The review page lists every change, and its Show menu has "Live Copies That Move". |
| Receipt, refusal, Retry (`SendStanding`, `refusalTitle`, `Retry`) | Under the review page's presses. |

The sample's figures differ from the brief's (the money totals are counted from made-up rows).
The counts are the same: 878, 19, 65, 127, 38, 1,089 and 554. The SKU count on the Send press
is counted as `progress.outRows` counts it (rows that list copies), so it reads 388, not 282: the
sample spreads the 878 new copies over more cards.

## Choices

1. **The worklist bar is one line: counts, then one press, "Review the Send".** 48px, sticky, as
   the kept mockup's bar. At 820 it shows "1,089 copies ready to send", "554 live copies move"
   and "38 kept off". The press opens the review; it never sends. Gain: the bar reads in one
   glance, and no press on the worklist changes TCGplayer. Loss: sending takes two presses, not
   one. Pick: yes.
   Departs from: `SendCard.tsx` `MovesPhrase` and `pressCarries` on the bar's press (the round-7
   words). The words move to the review's Send press; the bar's press says what it does.
   Owner grant: yes.

2. **Download and Refresh move from the bar to the title row.** Words at 1440, icons at 820.
   Gain: the bar keeps one press. Loss: the Refresh icon now sits near the title row's own
   reload icon, so one icon may read two ways (`ux-one-plain-name`).
   Departs from: `pricing-notes.md` choice 2 (Download and Refresh in the bar). Owner grant: yes.

3. **The review is its own page, a route of its own (`#/pricing/review`).** The nav keeps
   Pricing marked. No layer, no scrim, nothing over the worklist. Gain: the list of changes gets
   the whole page, and the browser's Back works. Loss: a new screen to build (a `ROUTES` entry,
   its `Page`, its map line and trace page). Pick: a route, not a step inside `Pricing.tsx`, so a
   reload and the browser's Back land where the owner was. Owner grant: yes (a new screen).

4. **The page opens with one sentence of what will happen.** "1,089 copies ready to send, and
   554 live copies move to new prices with them. Nothing changes at TCGplayer until you press
   Send." Gain: the owner reads the outcome before the detail. Loss: 554 shows in the sentence
   and again in the totals. Pick: yes.

5. **The totals are today's figures line, one figure a line, with a colour mark each.** The mark
   repeats beside each group's heading in the list, so the eye joins a total to its group by
   shape and colour, not by a second label. The totals are text, not presses: a press would need
   Title Case and would lose today's words. Gain: every figure is word for word today's.
   Loss: a total does not filter the list; the Show menu does. Pick: yes.

6. **At 1440 the totals and the two presses sit in a column on the right that stays in view
   (option "column").** The column is part of the page: the page's own ground, no card, no shadow,
   one hairline on its left, no close press, nothing slides in. Gain: Send and Back are always in view, beside the full list, like
   a checkout's order summary. Loss: it can read as the side panel the owner rejected. Cull it
   with `#opt-column`: the totals then sit on top and the presses sit in a bar at the foot, as
   at 820. Pick: keep the column, the owner decides.

7. **At 820 the presses sit in a sticky bar at the foot of the page: Back, then Send.** Glass
   ground (`--bn-surface-glass`), as the shell's sticky bars. Gain: Send is in reach at every
   scroll. Loss: the bar covers about 72px of rows while the page scrolls, and about
   170px while a refusal or a receipt shows in it.

8. **One line per change, 36px: card, copies, now, new price, change.** A card whose new copies
   move live ones reads "3 new, 7 live", with "7 live" in the accent colour, then the live
   price, the new price and the change per copy. A dash under Now means nothing of the card is
   live; a dash under New Price means it stays off. Gain: 527 changes at 36px scan like a
   receipt. Loss: the reason, Market and Lowest are not on the page; they stay on the worklist
   row. Pick: yes.

9. **Option "change": the Change column.** Gain: the size of each move without arithmetic.
   Loss: one more column at 820. Cull with `#opt-change`. Pick: keep.

10. **Groups in today's figure order: New, Rises, Falls, Typed by You, Kept Off TCGplayer.**
    Each heading stays at the top while its rows scroll, under the sticky toolbar. Every row is
    drawn; no group folds, because a fold opened in place moves the rows below (D118).
    Gain: nothing to open. Loss: "All Changes" is a long page (about 20,000px at 527 rows).
    Show and Search make it short. The builder draws it with a virtual list.

11. **Search, Show and Sort sit over the list.** Search reads card names. Show picks one group or
    "Live Copies That Move" (option "moves"). Sort is "Most Money First" (default: copies times
    price, or copies times the change) or "Name, A to Z". Each answers in the list under it.
    A search with no hit says one sentence and offers Clear Search (`#s=nomatch`). Gain: the 554
    moves the owner wanted to see are one pick away. Pick: yes.

12. **Option "moves": the "Live Copies That Move" view and its total line.** Gain: the exact list
    the bar's "N copies" press used to open. Loss: one more item in Show. Cull with
    `#opt-moves`. Pick: keep.

13. **Back returns to the worklist as it was left.** Same scroll, same ticks, same typed prices.
    Esc goes Back (after Esc clears a search). The typed prices are saved on the server already;
    the scroll is kept by the worklist (builder: restore it on return, `ux-keep-what-was-made`).

14. **Keys: `/` searches, Esc goes Back, no key sends.** Tab order: search, Show, Sort, Send,
    Back. Gain: nothing sends by accident. Pick: yes.

15. **The answer to Send shows under the presses, so the presses never move.** At 820 it shows
    above them inside the foot bar, which grows upward and keeps the presses in place.
    - Sending: "Sending 988 copies and 101 price changes to TCGplayer." with its start time.
      Send is busy and keeps its width.
    - Failed: the `refusalTitle` sentence word for word, "Try Again" for a `RETRYABLE` code, and
      the server's text in a closed "What the server said".
    - Refused (not retryable, `send_held`): the sentence, no Try Again, and "See Your Last Send",
      which goes Back to the worklist where that receipt stands.
    Gain: the answer is where the press was (`ux-answer-at-press`). Loss: on a failed send, Send
    and Try Again do the same act. Pick: keep both; Try Again is the kit's `Retry`.

16. **The receipt replaces the page's title and presses (`#s=sent`).** Title "Sent to
    TCGplayer", the `SendStanding` sentence under the press ("988 copies and 101 price changes
    went live at 9:41 PM. Banchi checks TCGplayer again after 9:56 PM."), and one press, "Back
    to Pricing". The list stays as the record of what went. "Take N Copies Back" shows only once
    the server says the copies are takeable, as today; the staged warning keeps its words.
    The worklist's card under the bar keeps the receipt too, as today.
    Departs from: `SendCard.tsx`, which draws the receipt only in the worklist card.
    Owner grant: yes.

17. **The Send press keeps its round-7 words and wraps to two lines in the 1440 column.**
    Gain: the words are the ruling's. Loss: a two-line press.

## For the builder (outside the design folder)

- A route `#/pricing/review` in `app/src/App.tsx` `ROUTES`, a view that returns `<Page>`, its
  `docs/map/` line and trace page.
- The worklist bar in `SendCard.tsx`: remove the "N copies" disclosure (`Disclosed`, `MovesList`)
  and send the press to the route. Move Download and Refresh to the title row.
- The review rows as a table with row and cell roles, drawn with a virtual list.
- The no-popouts decision names the review step as one of two shapes. Once the owner picks, that
  record says which.
