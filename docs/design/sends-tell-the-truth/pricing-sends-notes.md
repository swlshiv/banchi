# Pricing sends: a failed read and a failed send, design notes

Designer kind: informed. Mockup: `pricing-sends.html`. One version per state. No option is left
for the owner to pick, and no item needs an owner grant.

## Deep links

Add a hash to the file. `#s=<state>` shows one state. With no `s`, all states show.

| `s` | State |
|---|---|
| `send-unread` | Send card: the last sends could not be read, nothing known |
| `send-unread-kept` | the same, an unconfirmed send's warning kept |
| `send-unread-short` | the same, Send already off for a short send |
| `send-reading` | Send card: Try Again is reading |
| `file` | Read view: the file step failed |
| `refused` | Read view: send refused, a second press can work |
| `refused-final` | Read view: send refused, no second press |
| `noanswer` | Read view: the send got no answer |
| `checking` | Read view: Check What Is Live is running |
| `checked` | Read view: the check found these prices live |
| `unconfirmed` | Read view: `send_unknown` |
| `unconfirmed-unchecked` | Read view: `send_unknown`, the check or the read failed |
| `rolled-back` | Read view: `send_rolled_back` |
| `idle` | At rest |

- `t=light`, `dark`, `abyssal-bloom`, `carnival-midway`. With no `t`, the page follows `prefers-color-scheme`.
- `w=820` draws the page in an 820 frame inside a wider window.
- `check=1` prints the largest move between rest and each state. It read 0.00px for every state at 1440 and at 820.
- `open=said` opens "What the server said". `l=0` hides the dashed Today and New tags.

The sizes are the lane's 1440 and 820. The repo's device list answered unknown.

## Design choices

1. **The Send card line sits at the free end of the press row** (`app/src/SendCard.tsx`, after the Refresh
   door, inside `.send-act`). Words: "Could not read your last sends, so Send is off." with "Try
   Again". It reuses `.send-why`, the card's own reason style.
   Gain: nothing moves, and the card at rest looks as today. Loss: it is a line, not a notice, so
   the server's words for this read are not offered. A compact notice with "What the server said"
   does not fit that row at 820. At 1440 two doors stand between Send and its reason. "Try Again"
   reads the sends only. "Refresh" beside it also checks what is live. Pick: the line.
2. **The line's box is always mounted and empty.** `flex: 1 1 18rem`, one control high. The bar
   that is still loading draws it too (`UnreadSlot`, `app/src/SendCard.tsx`). Where the doors sit
   behind More (a page column of 899px or less) the box has its own row whatever the press says.
   Gain: neither a failed read nor the worklist landing adds a row. Loss: at that width the bar
   shows an empty row under the press. Pick: mounted.
   From 640px to a page column of 899px the box is the small control's height and the moves panel
   under it has a thinner edge, so the worklist's first row stays in view.
3. **The kept state keeps everything already drawn.** The old receipt stays. "Deal with your last
   send first." stays too, because removing it would move the doors. Both reasons are true.
4. **The read view gets one line of its own for the says text and every failure**, above the
   press. Both sit in one grid cell (the pattern of `.send-owed-cell` in `app/src/SendCard.css`). The
   press label already carries the count, so nothing is lost while a failure covers the says text.
   Gain: the press, Download File and the list never move, and the says text no longer shifts the
   press when its length changes. Loss: the bar is 48px taller at 1440 and 60px at 820 touch
   (58px to 106px and 118px), and the says text moves from beside the press to above it.
   Pick: the shared line. The other choice was an empty line under today's row.
5. **The failure in that line is the compact notice**, with "What the server said" and the button
   on the same row at both widths, at most two rows of text. A title over about 115 characters
   breaks the box at 820. The open disclosure lies over the press until it is closed, as every
   compact notice does.
6. **One title for a failed file: "Nothing was sent. Banchi did not confirm the file."** It is
   true for a refusal and for a lost answer, where the file may exist. "Try Again" repeats the
   press that failed. After Download File it writes the file and never calls the send route.
7. **No answer: "TCGplayer may have taken these prices. Check what is live before you send
   again."** The button is "Check What Is Live", the name D273 gives that press. It runs
   `app/src/liveCheck.ts` `run`, which checks and then reads the sends again. It never sends.
   Send is off.
8. **`send_unknown` keeps today's words, holds Send too, and has "Check What Is Live".** It is a
   409, and it is not a refusal that wrote nothing. With no control, a failed check left no way on.
   After a failed check or a failed read of the sends it says "TCGplayer did not confirm these
   prices, and Banchi could not check. Do not send them again.", since no check may follow. While a
   check runs it says only "TCGplayer did not confirm these prices. Do not send them again."
   The lead confirms the "Check What Is Live" button under `send_unknown`, although the table
   below does not have it: without it the state is a dead end. "Banchi checks after the wait." is
   said only when a check is due (`checkDue`, which `app/src/liveCheck.ts` `schedule` sets); with none due the line ends
   at "Do not send them again."
9. **`send_rolled_back` takes the Send card's sentence.** Today's default does not name the Staged
   list (D273, "A rollback is not proof"). This is a fourth title the brief does not list. Share
   `refusalTitle`, do not copy it.
10. **Buttons read "Try Again".** The kit's `Retry` default is "Try again", so pass `retryLabel`.
    `FailureNotice` does not pass it on today.

11. **A check that settles the send answers with a toast.** Live: "The prices in that send are
    live", then today's success path. No toast promises a later check of a published mark-down: none
    is scheduled. It names no
    count, because the server can leave rows out and the status names none. Not live: "These prices
    did not go live" with "Send is on again." Both leave the line to the says text. Gain: the press
    gets an answer. Loss: the toast leaves by itself. Pick: the toast. It does not point at the list,
    because the read view's rows show the read's own asking prices.
12. **A toast that says Send stays off leaves with the hold.** A check that settles nothing answers
    with one such toast. The next answer replaces it, and the end of the hold dismisses it.

13. **After a send that worked, the line says what was sent and Send is off.** "Sent 2 prices to
    TCGplayer", or "The prices in that send are live" where only the status said so. A read is sent
    once, so Send stays off after a typed price and after a reload. A second sentence says "To change
    a price now, press Read Again."
14. **A press the server refuses as `send_held` holds Send and has "Check What Is Live".** A reload
    loses the hold, and this press brings it back. It keeps the `send_held` sentence, and it carried
    no price. `price_change_held` waits on another read's send, so it holds nothing here.
15. **A send of a published read that gets no answer says `already_published`.** The file's write
    answers when the read was published. The server refuses such a send before anything goes.
    The same write answers `unconfirmed` while nobody has confirmed a send of the read. A send that
    then gets no answer holds with no price, as `send_held` does, and says the `send_held`
    sentence. When that hold ends live, the line counts what the server sent.
16. **From 640 to 1023 wide the line holds three lines.** The longest title beside its two controls
    is three lines, so Send does not move when a check starts or ends. The mockup draws two. Under
    640 a failure takes a full-width row above the Send card. So do a sent read's two sentences.

## For the builder

Classify a failed send by code first, then by status. `failureGotNoAnswer` alone is wrong: the
route answers typed 502s after it released the claim, and nothing was sent.

| Press | Failed step | Answer | Title | Button | Send |
|---|---|---|---|---|---|
| Download File | write | any | "Nothing was sent. Banchi did not confirm the file." | Try Again (write only), if retry kind | on |
| Send | write | any | the same | Try Again (write, then send), if retry kind | on |
| Send | write | `ok: false` | today's "These prices could not be written, so nothing was sent." | none | on |
| Send | send | `send_unknown` | today's words, or "could not check" (choice 8) | Check What Is Live | off |
| Send | send | `send_rolled_back` | the card's words | none | on |
| Send | send | `already_published` | "This read was already sent, so nothing was sent now. Read what is live again to send a new price." | none | on |
| Send | send | `price_change_held` | the card's words | none | on |
| Send | send | `send_held` | "These prices wait on a send TCGplayer has not confirmed, so nothing was sent." | Check What Is Live | off |
| Send | send | no answer, on a published read | the `already_published` sentence | none | on |
| Send | send | `live_check_failed`, `tcg_*`, any other 4xx | today's title for that code | Try Again, if retry kind | on |
| Send | send | `unreachable`, `bad_response`, `origin_blocked`, any other 5xx | "TCGplayer may have taken these prices. ..." | Check What Is Live | off |

- The `ok: false` notice and the unsaved-answers titles go in the same line.
- Under a hold the line keeps the hold. A file or save that fails is a toast that speaks of the file
  or the save only, never of what was sent: the held prices may be live.
- The hold is its own state, not `shipTrouble`. A download that works clears the notice and must
  not turn Send on.
- **`GET /pipeline/sends` lists no mark-down.** `server/send_routes.py` `do_sends` draws listing
  receipts only. A mark-down reaches it as `check_at` and `due`. So "no running or unconfirmed
  send" cannot see this press, and a read with no receipt for it proves nothing. The server must
  add this mark-down's state (running, unknown, live, not live) to that read.
- The hold ends when a "Check What Is Live" press answers and the read after it says this
  mark-down is live or not live. Running or unknown keeps Send off. So does a check or a read that
  fails.
- After a no-answer, read the sends before you draw the notice, as `app/src/SendCard.tsx`
  `DROPPED` is handled. One shared path. The notice stays, with Send off, until that press.
- The read view must follow `useLiveCheck`, or the check after the wait never reaches it.
- On the card, the unread state also holds the other presses that send: the resend presses and the
  notices' own "Try again". "Send Anyway" does not lift it. Take-off presses and Download stay.
- While the status is unknown, Send's `aria-describedby` points at the line.
- A first read still running draws an empty box, not a failure.
- The public demo draws no box at all on the card, so it looks as today.
- At 639 and narrower the bar is fixed to the bottom. There the empty box takes no room, and the
  read view's notice may add height. It moves no row. Phone width is not drawn.
- The new CSS is the block marked PROPOSED in the mockup.
