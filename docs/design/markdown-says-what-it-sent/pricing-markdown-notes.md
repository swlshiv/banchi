# Pricing: a price change says what it sent, design notes

Designer kind: informed. Mockup: `pricing-markdown.html`. One version per state. No item needs an
owner grant, and no question goes to the owner. It builds on the branch `sends-tell-the-truth`:
"Today" in the mockup is that branch. It redraws no state that
`docs/design/sends-tell-the-truth/pricing-sends.html` owns.

## Deep links

Add a hash to the file. With no `s`, all states show.

| Group | `s` |
|---|---|
| 1 Sent and refused | `part`, `part-one`, `refused-all`, `moved`, `file-moved`, `fewer`, `turned-away`, `file-part`, `file-none`, `reload` |
| 2 The later check | `check-live`, `check-some`, `check-staged`, `check-stale`, `check-readview` |
| 3 A closed read | `closed`, `closed-typed`, `held`, `held-staged` |
| 4 A failed or empty read | `sheet-failed`, `sheet-file`, `sheet-empty`, `readagain`, `stale-failed`, `new-read-failed` |
| 5 Not a price | `bad-price` |
| At rest | `idle` |

- `t=light`, `dark`, `abyssal-bloom`, `carnival-midway`. With no `t`, the page follows `prefers-color-scheme`.
- `open=list` opens each card list. `open=said` opens "What the server said".
- `w=820` draws the page in an 820 frame inside a wider window. `l=0` hides the Today and New tags.
- `check=1` prints the largest move between rest and each state, and any clipped or overflowing box.
  It read 0.00px and no clipping at 1440 and at 820, with the lists closed and open (820).

The sizes are the lane's 1440 and 820. The repo's device list answered unknown. The frame and the
rows are cut down: no side nav, filter bar, price moves or batch tiles.

## Design choices

1. **The read view's reserved line carries every result of a press.** It is the slot
   `sends-tell-the-truth` added (`.pricing-says-slot`), as a compact `warn` notice.
   Gain: nothing moves. Loss: one result at a time. Pick: the line.
2. **The count is what was sent**, in the line and in the toast. It comes from the server's answer,
   never from the screen's own list (`app/src/Pricing.tsx` `Pricing`, the push effect).
3. **One card is named in the sentence. Several open from "Show 2 Cards".** This holds for a card
   left out, refused or unchanged: "Nothing was sent. Iono is under the $0.49 floor." This is the
   screen's own fold (`app/src/SendCard.tsx` `SuggestionNotes`, `.send-moves`). The list floats.
   Gain: nothing moves, and the pattern is known. Loss: with several cards the names are one press
   away. A result's list opens under the whole bar, so it covers none of the bar's presses. Pick:
   closed. A name over 32 characters may be cut in the line. A result with one card folds only where
   its name is cut on the screen. A shorter name is never cut.
4. **Owner words for each reason.** Never `pipeline/reprice.py` `EDIT_SENTENCE` or a server code.
   A card's row holds two lines 112px wide, so a longer reason has row words of its own
   (`app/src/markdownResult.tsx` `why`), with no figure but the floor's: the price field beside it
   shows one. The list and the line keep the full words. A row draws what a send left behind, which
   the server keeps over a reload: the prices the file refused (`pipeline/reprice.py`) and the ones
   the send left out (`pipeline/sendguard.py`). On a read not yet sent, a row also says why the next
   press leaves it out for its price: an old, lower price, under the floor, or not a price
   (`app/src/Pricing.tsx` `staysOut`). A sent read says the same, after a reload too, of each saved
   price under the read's that the send did not carry (`passedBy`), so no such row reads as lowered.
   A moved price stops the whole press, a cleared price leaves no price on the row, and no row judges
   a price saved for want of a market price or a sent suggestion, so none of those has row words.

   | Code | Words in the list | Words on the row, where they differ |
   |---|---|---|
   | `not_live`, `sold_out` | no copy is live now | |
   | `already`, `unchanged` | TCGplayer already shows this price | already at this price |
   | `below_floor` | under the $0.49 floor | under $0.49 floor |
   | held after the read | kept off TCGplayer after this read | kept off after this read |
   | priced after the read | priced after this read, $6.80 kept | priced after this read |
   | price cleared after the read | its saved price was cleared after this read | not on a row |
   | `no_market` | saved as a card with no market price, which a price change does not carry | not on a row |
   | `suggested` | its saved price is a suggestion, not one you typed | not on a row |
   | `earlier_lower` | a lower price from an earlier visit | an old, lower price |
   | `live_moved` | TCGplayer shows $12.00 now, not $11.60 | not on a row |
   | `unreadable` | the saved price is not a price | not a price |
   | `duplicate` | listed twice | |
   | `not_in_worklist`, `not_this_store` | not in this read | |

   With "Not sent: " before them, every row's words are to leave 12px of the 112px to spare, so that a
   wider font still fits them. The browser case `after a reload every reason is whole on its row`
   measures the spare.

5. **Moved prices offer "Read Again", not a resend.** The server compares a mark-down with the price
   the read showed (`server/send_routes.py` `_markdown_judge`), so a resend from the same read is
   refused again. Send is off until the new read. Gain: the offered press works. Loss: one more step
   than the listing send's "Send $12.00". Pick: Read Again.

   **A stopped press says "will not go" only of a card that the next press does not carry**
   (`app/src/markdownResult.tsx` `PressResultLine`). One moved card is named with both prices.
   Several are counted: "2 prices moved at TCGplayer.", and any other card as "was not sent", since the
   next step there is a new read. Where the saved prices changed under the press, a
   card priced after the read that the next press carries says "priced after this read, now goes at
   $6.01" (`file-moved`).

   **The list is every card of the read whose saved answer changed under a press**, a card of that
   press or not, and it is kept until another read. Each card says that it goes and at what price, or
   why not: an old, lower price, its price cleared, kept off, under the floor, or already at this
   price. A price typed on a card takes it off the list. **The Send button counts what the next
   press carries** (`staysOut`): a price the server refused is left out until the price or the floor
   changes. One exception: a price under the floor that was typed on this visit is counted. The
   press asks about it, and the result names the card and why it did not go.
6. **"Took fewer" names no card yet.** TCGplayer answers with a count and free-text messages
   (`server/tcg_import.py` `push_to_staged`). The line says "TCGplayer took 2 of 3 prices. Banchi
   names the rest after 2:40 PM." The toast counts what TCGplayer took. The messages sit behind
   "What the server said".
7. **"Took none" and `Success: false` use the card's rolled-back sentence**, as that branch draws it.
   One shared path with `server/send_routes.py` `_push_and_publish`.
8. **The later check has its own row under the presses** (`.send-unread`), with a fold and
   "Dismiss", on the Send card and the stale bar. The row keeps its height before the result comes:
   two close lines or one small press, or three close lines at 899px of page and narrower (looser on a phone).
   Beside the presses the longest result has no room. At 899px and narrower, above a phone, the row also
   takes the gaps above and under it, so the first card stays on a screen 900 high and the price history
   card has room under the bar. The Send press takes its width from the page, and "Deal with your last
   send first." follows every press, so it resizes and moves none. Where the page has no room for that
   sentence beside them, it takes a line of its own and pushes what is under the presses down.
   Gain: a timer can draw the result without moving a button or a row. Loss: the row is blank at rest.
   A normal notice would push the list. Pick: the reserved row. At 900px of page and wider, where a
   block follows, it sits 2px under the presses and takes the card's gap below it, so it adds 18px
   to the bar. Its own presses are lower than the row and leave 2px above and below. On touch they
   keep a thumb's height, and the row takes its own room. The figure here holds for the test store
   at rest with a short first row: at 1280x900, with six checked sends on the card, the first price
   box then ends at 899. A browser read 909 without the 10px this saves, and 899 is that figure less
   10, not a new read. A taller first row goes past 900, and is reached by a scroll.
9. **On the read's own view, the result takes the reserved line.** With no bar at all (nothing to
   send and nothing owed), the builder swaps it into the read line, as item 12 does. That case is
   not drawn.
10. **The Staged warning is in the line**: "2 prices sent at 2:25 PM did not change. Do not publish
    the upload in TCGplayer’s Staged list." The full sentence (`STAGED_WARNING`) heads the list. On
    the read view the held title gains "or publish the Staged upload". Beside an unchanged price, an
    unread change is said without its send time and its last sentence ("Banchi could not read 2 price
    changes."), so the longest result fits its row. The list holds it whole.
11. **A closed read says so and turns both presses off**: "These prices went live at 2:25 PM. Your
    next price starts a new read." Download File is off too, also while held, so nothing writes over
    the sent file. The typed price, the focus and the row's place carry into the new read.
    Loss: Send is off for the seconds the read takes. Pick: off.
12. **A failed Read Again is said on the line that held the press.** On the read line the words swap:
    "Could not read what is live. List from 10:14 AM." On the stale bar its sentence swaps. Today's notice
    above the list (`liveFailure`) goes. Gain: the list holds still. Loss: no "Try again" of its own,
    because "Read Again" beside it is that press.
13. **A failed or empty read from the sheet keeps the sheet open** (`LiveSheet`, `readLive`). The
    line takes the place of "Edits live listings. Deletes nothing.", at the top. Gain: it is seen
    without a scroll, and no field moves. Loss: the slot is one control height taller than that
    sentence, so at rest the fields sit about 20px lower than today. The other choice was the foot
    of the sheet's body, which can be out of view. Pick: the top.
14. **The lone dot is refused at the field** (`commit`). The price that stood comes back and the
    row's note says "“.” is not a price". Nothing is written. It uses the price cell's own note line,
    which has a fixed height. Test for a digit, not `priceable`: that refuses "5.", which is a price.
15. **The read view's press keeps one width** (`min-width: 17rem`). Today it grows 11px from
    "0 Prices" to "1 Price". Loss: it is about 20px wider at rest.

16. **Every "did not change" sentence names its send**: "In the price change sent at 2:25 PM, Iono
    did not change, still $11.60."
17. **An unread send file is said as built** (`unreadWords`): "Banchi could not read the price change
    sent at 2:25 PM. Check its prices on TCGplayer." Several: "Banchi could not read 2 price changes,
    the first sent at 2:25 PM. Check their prices on TCGplayer."
18. **A reload says what did not go.** Until the check speaks, the read's line repeats the press:
    "TCGplayer took 8 prices. Iono was left out: under the $0.14 floor." The card's row says "Not
    sent: under $0.14 floor" where "Down from" stood, on two lines, in the row words of item 4,
    until its price changes, it is erased, or a later send takes it. The mockup draws both (`reload`).

## One order for each shared line

| Place | First wins |
|---|---|
| Read view line | held send, failed press, this press's result, failed new read, this read's check result, reading, closed, says text |
| Send card and stale bar, the press row's status line | "Could not read your last sends", then every check result with a card that did not go live, or a warning, not yet dismissed, as one, else the good ones |
| Read line | failed Read Again, then the read's words |

## For the builder

- **A published mark-down gets no later check today.** `server/send_routes.py` `_resolve_markdown`
  only releases it. So "Banchi checks TCGplayer again after the wait" and item 6 are false until a
  published or partial mark-down gets a `check_after` and is checked.
- **The check is all or nothing today.** `_resolve_markdown` must record each card that differs, with
  its live price, on the stored record. `do_sends` must return it, with the Staged flag
  (`app/src/types.ts` `SendsStatus`, today one word per stamp). The lane's red cases name the shapes:
  `markdown_outcomes` with `stamp`, `state`, `unchanged` and `staged`; `refused` on apply's answer; and
  `left` on send's. Each `unchanged` card also needs its `live` price for "still $11.60". With none,
  say "no price live".
- **"Dismiss" is a new write.** It needs a re-read after it, and the dismissal stored on the server.
  An all-live line also leaves after 24 hours, as other checked sends do. A result with a card
  left out or refused is not all live. It counts and lists that card, whatever else it says. It
  leaves at Dismiss, or once every card of it is priced again and no Staged upload or unread send
  remains.
- **The press result needs its own state.** `setApplied(null)` runs when `pushable` changes. Keep the
  result until the next typed price or a new read. A stopped press's list of changed cards is kept
  until a new read.
- **Apply's refusals must come back as data**, per card with a code. `app/src/types.ts`
  `MarkdownAnswer` carries only console text, and `MarkdownPublish` has no `left` list.
- **`wrote` is true only when this press wrote the file.** No `import.csv` link and no "The file is
  written" toast otherwise.
- **`do_markdown_list` needs a code for each failure**: a failed command, a file without the export's
  columns, and a read with no live listing. Titles come from the code, never the server's sentence.
  The empty and wrong-file cases make no new read.
- **The read line is a `<p>` today.** A disclosure cannot sit inside it. Make it a `div`.
- **The save refuses only an answer this write changes** (`do_pricing_corpus_write`), naming the card.
  A stored bad answer must not refuse every later save.
- **An upload that cannot be dated** shows today's stale bar, "This read has no date." with "Read
  Again" and no Download File. It needs no new drawing.
- **A failed list of reads** must not say "Nothing read from TCGplayer yet." Say "Could not load when
  this was read." on the read line.
- **A skipped batch** is named by its box in today's notice: "Box 12 could not be read, and is left
  out of this list." Its reason sits behind "What the server said".
- **A refresh whose listings step worked** still reads them, even when a later step failed. No new
  state is drawn for it.
- "Dismiss" is the kit `IconButton`, so touch keeps the kit's hit size. The fold button names its list
  with `aria-controls`, as `SuggestionNotes` does.
- At 639 and narrower is not drawn.
- The new CSS is the block marked PROPOSED in the mockup.
