# Pricing chat: notes on the informed mockup

Mockup: `pricing-chat-informed-1.html` in this folder. Designer kind: informed. It builds on the signed-off
one list (`docs/design/pricing-suggest/list.html`) and on today's `app/src/Pricing.tsx`. The spec it serves
is `docs/specs/pricing-suggest.md`, section 9b (plain-words bulk change). Nothing here is built.

Deep links: `#s=closed|filter|explain|draft|applied|noguess`, `t=light|dark`, `f=1440|820`,
`hide=key,did,facets,ctx,deeper`, `notes=off`. Sizes: 1440 and 820, both themes. The layout device list
reads `unknown` for this repo, so the sizes are the ones `CLAUDE.md` names. The 820 pictures are 1000 tall,
the brief's 1440 height; no 820 height is written anywhere.

"Pick" is the designer's recommendation. "Owner grant: yes" marks a change to the spec or a ruling.

## Where it lives

1. **Opener in the page actions.** An "Ask" button sits beside today's Clear typed prices, Undo and Reload
   (`Pricing.tsx` `actions`). It is always drawn and shows pressed while the chat is open. Gain: the closed
   screen is today's screen plus one button. Loss: one more control in the header. Pick: as drawn.
2. **Keycap on Ask** (`key`). The A key opens and closes the chat. Free today: `PRICING_KEYS` in `app/src/App.tsx` uses
   R, T, M, L, N, H, P, U, B, and the route letters sit behind the leader key (`App.tsx`, `LEADER`). Gain: no
   mouse trip. Loss: one more key to learn. Pick: keep.
3. **A side panel at 1440.** 384 px on the right, full height under the ribbon. The list keeps working beside
   it. With the panel open the list is about 760 px wide, so it takes its narrow row shape: Market, Lowest and
   Trend fold under the name. The real rows already fold by the page's own width
   (`app/src/Pricing.css`, `@container bn-page (max-width: 899px)`), and `Pricing.tsx` `NARROW_PX` reads the
   list's measured width, not the window's. So the panel must sit outside `.bn-page`, and the fold then comes
   free. The mockup does the same with a container query. Gain: the chat's effect shows on rows beside it.
   Loss: the reference columns fold while the chat is open. Pick: as drawn.
4. **A sheet under the list at 820.** No room for a side panel (the list would be about 420 px). The sheet
   holds the foot of the screen, 40% of its height, up to 400 px, and the list scrolls above it. Gain: the
   price column stays in view, so a draft shows on the rows. Loss: about three rows show above the sheet.
   Pick: as drawn. Open: should the sheet shrink to its draft card alone once a draft lands?
5. **Not modal.** The panel and the sheet trap no focus. The list, the filters and the send bar stay live
   beside them. Esc in the composer closes the chat. At 1440 the panel sits beside the page, so UX-090 (only
   the top layer listens) does not reach it. At 820 the sheet lies over the foot of the list, so UX-090 does
   reach it. Open: at 820, does the sheet join the layer stack (trap focus, take Esc), or stay a docked part
   of the page that only covers rows? Pick: docked, not in the stack, so a tap on a row above it still works.
6. **Closing keeps the talk and any open draft.** A draft stays on its rows until Apply or Discard. The Ask
   button then needs a mark that a draft waits. Not drawn. Pick: keep, and draw the mark in the build review.

## What it may touch

7. **Only today's controls.** The chat sets filter chips, the sort, ticks, typed prices and the rule, the same
   controls a press sets. Each change shows on the screen. It never sends to TCGplayer; Send stays the send
   bar's one press (D273, one press sends listings live). Pick: as drawn.
8. **Two new filters: Rarity and Unsold** (`facets`). Today's facets are Game, Set and Market price
   (`Pricing.tsx`, the `facets` memo and `BANDS`). "Commons" and "haven't sold in 30 days" have no control, so
   the ask in state 2 cannot be met with today's bar. Rarity is on every row already (`pricing-rarity`). Unsold
   reads the last `sold` event, as the unsold trigger does (spec section 4b). The two chips show only once set,
   so the closed screen stays as today. Culled, the chat sets Market price alone and says in plain words
   that it cannot narrow further; 15 rows show, and the draft covers the 12 it named. Gain: the owner can make the same filter by hand. Loss: two more chips.
   Pick: add them. Owner grant: yes. Departs from: today's FilterBar facets.
9. **Chips for what it changed** (`did`). Each answer lists the controls it set, each with its own ×. Gain:
   the owner sees each change and takes one back. Loss: a second × beside the filter bar's own clear for the
   same filter. Culled, the answer says it in a quiet line. Pick: keep. The × runs the same clear as the bar.
10. **The focused row is the context** (`ctx`). "Why is this one suggested?" means the row whose price field has
    focus. The ask carries "About Fidough, the row you are on". Culled, the owner names the card. Gain: no
    typing of names. Loss: a wrong row if focus moved. Pick: keep.

## What it says

11. **An explanation quotes the row** (state 3). It restates the server's reason on the row and the figures
    behind it: live price, market and its read time, the rule's result, the move against the limit. It never
    writes a reason the server did not give (D59, the client never composes a reason). It names what it cannot
    see: sales on other sites. Pick: as drawn.
12. **It will not guess** (state 6). Asked to price a card with no market and no sale, it says so, shows the
    empty figures and points at the row's price field. CLAUDE.md, hard rules: never guess a price. Pick: as drawn.
13. **Where it cannot act, it says so.** A failed read, a question it cannot answer, a request past the owner's
    limit (a typed live price past the cap is refused, `suggestion_past_cap`): the answer says what stopped it,
    in one sentence, with a press that leads on. Not drawn. Pick: draw them in the build review.

## The draft and Apply

14. **A draft sits on the real rows** (state 4). Each changed row shows "Now $0.89" and the drafted price in its
    own field, with a dashed edge and a new source word, **Draft** (today's words come from `Pricing.tsx` `fromWord`). The dashed edge is an outline,
    so a contrast theme keeps it. The send bar does not move until Apply. Pick: as drawn. Owner grant: yes.
    Departs from: spec section 2, which names five sources (Rule, You, Floor, Suggested, Live).
15. **10% off the live price, to the nearest cent, never under the floor.** One row stops at the $0.49 floor and
    says so on its row. Two rows at the floor already stay as they are. Pick: as drawn.
16. **A deeper suggestion is named** (`deeper`). Five of the rows had a suggested cut deeper than 10%. The draft
    replaces it, and says so, with one reply press: "Keep the deeper suggestions on those 5". Gain: no silent
    choice between "off the live price" and "off the suggestion". Loss: one more press in the card. Pick: keep.
17. **Apply and Discard live in the draft card only.** One home for each (ux-label-once). Apply writes the
    drafted prices as typed prices, as one undo entry (`Pricing.tsx` `writeMany`, UN-12). Discard drops the
    draft and changes nothing. Pick: as drawn.
18. **The receipt lands in the chat, with Undo** (state 5). "Applied 10 prices." The rows turn to You, the send
    bar's "typed by you" rises, and the header Undo turns on. Undo and U take back the whole write. Apply can be
    undone, so it asks nothing first (UX-099, ask first or undo after). Today's way is a receipt toast with
    Undo (`Pricing.tsx` `recordUndo`). Here the chat holds the receipt, where the press was (UX-058), and no
    toast shows. Pick: the chat, no toast. Owner grant: yes. Departs from: UX-099's receipt toast and
    `recordUndo`. Kept as today, the toast shows as well, and the chat line drops its Undo.

## Open questions for the owner

19. **Spend per question.** Each ask is a paid model call. The mockup shows no cost. Owner grant: yes. Open:
    show a running cost in the panel, or a monthly line elsewhere?
20. **What leaves the machine.** An ask sends rows of the store (names, prices, dates) to the model's provider.
    No buyer data is needed. Owner grant: yes. Open: is that acceptable?
21. **Does the talk survive a reload?** Pick: the talk goes, an open draft stays on its rows until Apply or
    Discard (ux-keep-what-was-made covers the draft, which no server can return).

On-screen strings the builder uses: "Ask", "Pricing chat", "Reads this list and your store.", "Ask, or say
what to change", "It sets filters and drafts prices. You apply. It sends nothing to TCGplayer.", "Draft: N new
prices", "Apply N prices", "Discard", "Applied N prices.", "Undo".
