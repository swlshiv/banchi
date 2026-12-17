# Reprice one card: design notes

Designer kind: informed. Mockup: `reprice-one.html`. Every figure on it is a sample.

Deep links: `#s=<state>`, with `&w=820`, `&t=dark` (or `light`), `&v=sheet` (the 420px product
sheet), `&tags=off` (hides the dashed Today and New tags), `&h=incell,top,collapse` (hides options).
States: `idle`, `notlive`, `busy`, `confirm`, `typed`, `nosuggest`, `moved`, `floor`, `sending`,
`sent`, `written`, `unknown`, `noread`, `turned`, `undo`, `closed`. With no `t`, the page follows
`prefers-color-scheme`. The caption prints the panel's measured height in each state.

PNGs in this folder: `<state>-<1440|820>-<light|dark>.png` for every state, and
`sheet-<confirm|floor|sent>-<light|dark>.png`. The PNGs hide the tags; the page shows them.

Home: `app/src/PriceFacts.tsx` `PriceFactsBlock`, section "On Your Shelf". `ProductHistoryView`
draws it above `HistoryBody` in both hosts: the `ProductHistory` page and `ProductSheet` (420px).
`HistoryBody` draws the name and charts below it, so it is not the home. Send:
`app/src/server.ts` `sendCopies` with one named price and no run.
The CSS is the branch's own sheets, inlined at the time of drawing. The proposed rules are at the
end of the style block, under "PROPOSED".

1. **The press sits in the "On Your Shelf" head, at the right edge.** It stands over the Your Price
   cell it changes. Gain: the press is next to the figure it changes. Loss: the head grows from the
   h3's line to the small press's height (28px at 1440, 40px at 820). Pick: this.
2. **A card that is not live: the press is off, with its reason beside it.** "No copy is live on
   TCGplayer." The brief asks for two things: show the press only for a live card, and disable it
   with a reason. The two conflict. Gain: the owner learns why there is no reprice
   (house rule `ux-control-earns-place`). Loss: a dead press on most cards that are not listed.
   Pick: off with the reason. Option: absent when not live.
3. **One press at a time.** While any send runs, the press is off: "A send to TCGplayer is running."
   Same wording family as `SendCard`'s `send_in_progress`.
4. **The panel opens inline, under the shelf figures.** No modal and no sheet. Only the Reprice
   press opens it, and only Cancel or Close shuts it, so the content below moves only on the owner's
   press (D313, nothing moves unless the person moved it). From then on the panel holds one height
   in every state. Measured: 338px at 1440, 362px at 820, 522px in the sheet, the same in each of the
   12 panel states. The answer slot is the kit's status slot at its two-row tier
   (`kit.css` `.bn-status-slot`).
5. **What the panel shows.** The photo, the name, the set, printing and condition pills, and "2 live
   copies take this price". Then three figures: "TCGplayer Shows Now" with its read time, "Market",
   and "New Price", the field. Gain: every number the owner checks before a send is in one box.
   The copy count matters: one price moves every live copy of the card. Loss: the market shows
   twice on the view (here and in Prices Now). Pick: this.
6. **Where the number came from.** A pill beside the field: "Suggested", "You Typed", "No
   Suggestion", or "Price Before" in the undo. The pill turns to "You Typed" on the first key.
   "Price Before" is a new label. Owner grant: no, it names a value, not a rule.
7. **The change: "+$0.49, +122%".** Dollars, then percent, from what TCGplayer shows now. Rounded by
   the rule of `app/src/PriceFacts.tsx` `percent`: a whole percent at 10% or more, else one decimal.
   Money is mono and a weight, not a color (`docs/DESIGN.md` tokens, `--bn-money`).
8. **The press names the exact price: "Send $0.89 to TCGplayer".** It keeps the box of its widest
   label, so "Sending $0.89" takes the same box. Enter in the field does not send. Esc is Cancel.
   Focus goes to the field, value selected, when the panel opens, and back to Reprice when it
   closes. Option: Enter sends. Loss: one stray key reaches TCGplayer. Pick: no.
9. **The quiet line before the press:** "Nothing goes to TCGplayer until you press Send. Banchi
   reads TCGplayer again first." It is true: the send reads what is live first
   (`server/send_routes.py`, the live read before the price check).
10. **Refused, price changed** (`#s=moved`). Words from `server/send_routes.py` `_PRICE_REFUSALS`
    `live_moved`, cut for one card: "TCGplayer shows $0.55 now, not $0.40. Nothing was sent. Send
    $0.89?" The first figure takes the new read and says "Read again at 10:14 PM". The press keeps the
    owner's price, so the question and the press name the same figure.
11. **Refused, under the floor** (`#s=floor`). `below_floor`, with the floor named: "$0.35 is under
    the store's floor of $0.40. Nothing was sent." The field is marked, the press is off until the
    price changes, and "Use $0.40" leads on. The sample floor is `pipeline/pricing.py` `THRESHOLD`.
    Option: the screen refuses before the press. Loss: the screen needs the floor from a route
    (`server/pipeline_routes.py` `_markdown_floor`). Pick: refuse at the press, as drawn; a builder
    may add the early check.
12. **Sending** (`#s=sending`). `SendCard`'s `sending` words: "Sending $0.89 to TCGplayer. Started
    at 10:14 PM. The result shows here when TCGplayer answers." The field locks. Cancel hides but
    keeps its box. **No Stop control.** A send stopped partway leaves an unknown state at TCGplayer.
    Departs from: house rule `ux-long-run-stops`. Owner grant: yes.
13. **Sent, the receipt** (`#s=sent`), where the press was (house rule `ux-answer-at-press`):
    "Sent. $0.40 to $0.89 at 10:14 PM. Banchi checks TCGplayer again after 10:24 PM." The third
    figure turns to "Sent $0.89".
    - Departs from: the brief's "at 22:14 CST". The app has one time format,
      `app/src/dates.ts` `clockTime`, "10:14 PM", with no zone.
    - Departs from: the brief's "TCGplayer confirms after its check". Banchi does the check, and
      `SendCard`'s `waiting` receipt says "Banchi checks TCGplayer again after".
    - "to", not an arrow: `send-card-notes.md` item 4 reads "$old to $new".
    - Departs from: `docs/DESIGN.md` "A receipt is a toast". `SendCard` draws send receipts as a
      Notice in place, and a toast would leave the press's place. Pick: Notice in the panel.
14. **Undo: "Undo: Put $0.40 Back"** (`#s=undo`). It opens the same panel, the field at $0.40 with
    "Price Before", and "TCGplayer Shows Now" at $0.89, "Sent at 10:14 PM". The change reads
    "−$0.49, −55%". It is a new send, not a take-back: a live price goes back the way it came
    (`app/src/server.ts` `rollbackMarkdown`'s comment, D100). Undo shows only after "Sent".
15. **Written, not confirmed** (`#s=written`). `SendCard`'s `written` words: "$0.89 written, not
    confirmed at TCGplayer. Banchi wrote the file at 10:14 PM. You can take it back after 10:24 PM,
    once Banchi has checked." No Undo: a second send over an unconfirmed one is what
    `price_change_held` refuses.
16. **Unknown** (`#s=unknown`). From `send_unknown`: "TCGplayer has not confirmed $0.89. It may be
    live. Banchi checks after 10:24 PM. Do not send this card again before then."
17. **Could not read TCGplayer** (`#s=noread`). From `live_check_failed`: "Banchi could not read
    TCGplayer, so nothing was sent. Press Send to try again." The server's own words sit in the kit's
    "What the server said" disclosure (D269).
18. **Turned away** (`#s=turned`). From `send_rolled_back`: "TCGplayer turned it away. Nothing
    changed. Check the Staged list, then send again." with "Open Staged List". The builder needs the
    Staged list's address.
19. **Other refusals, one line each, not drawn.** Same slot, same tone rules.
    - `already_sent`: "This price was already sent, so nothing was sent again."
    - `send_in_progress`: "A send to TCGplayer is already running, so nothing was sent."
    - `price_change_held`: "This card waits on a price change TCGplayer has not confirmed, so
      nothing was sent."
    - `write_refused`: "The file could not be written, so nothing was sent."
    - `read_stale`: "This price comes from an earlier day's read. Nothing was sent. Press Send to
      read again."
    - `move_count`: "TCGplayer holds 3 live copies, not 2. Nothing was sent. Send $0.89 to all 3?"
20. **After Close** (`#s=closed`). One compact receipt line stays under the shelf figures until the
    check, with Undo. The Your Price cell still reads $0.40. Open question: show $0.89 there before
    the check, or keep the store's record until the check.
21. **Option: edit in the Your Price cell.** Gain: nothing moves. Loss: no photo, market or change
    to check the price against, and no line for the answers. Pick: no.
22. **Option: Reprice at the top, beside Prices Now.** Gain: the first thing on the view. Loss: the
    panel pushes the chart and the shelf down, and Your Price is two sections away. Pick: no.
23. **Option: the receipt replaces the panel at once.** Gain: less on screen. Loss: the content
    below moves when TCGplayer answers, not on a press (D313). Pick: no.
24. **The sheet** (`#v=sheet`). The panel reads its own box (`@container bn-page`, the rule
    `PriceFacts.css` already uses): two figures over the field, the press full width, two press rows
    in every state, and the kit's two-row compact notice.
25. **Copy casing** follows `docs/DESIGN.md` R5: Title Case for labels, pills and presses; sentence
    case for notices. No screen string says SKU, route or stamp.
