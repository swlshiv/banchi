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
| `checked` | Read view: the check came back clean |
| `unconfirmed` | Read view: `send_unknown` |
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
2. **The line's box is always mounted and empty.** `flex: 1 1 18rem`, one control high. A press
   label too long to leave 18rem sends the empty box to its own row from the first paint.
   Gain: the failed read can never add a row. Loss: with such a label the bar shows an empty row.
   "Deal with your last send first." is such a case at 820, and the row then arrives with that
   reason. Pick: mounted.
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
   `app/src/liveCheck.ts` `checkNow`, which checks and then reads the sends again. It never sends.
   Send is off.
8. **`send_unknown` keeps today's words and now holds Send too.** It is a 409, and it is not a
   refusal that wrote nothing.
9. **`send_rolled_back` takes the Send card's sentence.** Today's default does not name the Staged
   list (D273, "A rollback is not proof"). This is a fourth title the brief does not list. Share
   `refusalTitle`, do not copy it.
10. **Buttons read "Try Again".** The kit's `Retry` default is "Try again", so pass `retryLabel`.
    `FailureNotice` does not pass it on today.

11. **A clean check answers with one toast:** "No send is running or unconfirmed", with "Look at
    the live prices in the list before you send again." The failure leaves the line and Send is on.
    Gain: the press gets an answer. Loss: the toast leaves by itself. It says only what the read
    shows, not whether these prices went live. Pick: the toast.

## For the builder

Classify a failed send by code first, then by status. `failureGotNoAnswer` alone is wrong: the
route answers typed 502s after it released the claim, and nothing was sent.

| Press | Failed step | Answer | Title | Button | Send |
|---|---|---|---|---|---|
| Download File | write | any | "Nothing was sent. Banchi did not confirm the file." | Try Again (write only), if retry kind | on |
| Send | write | any | the same | Try Again (write, then send), if retry kind | on |
| Send | write | `ok: false` | today's "These prices could not be written, so nothing was sent." | none | on |
| Send | send | `send_unknown` | today's words | none | off |
| Send | send | `send_rolled_back` | the card's words | none | on |
| Send | send | `live_check_failed`, `tcg_*`, any other 4xx | today's title for that code | Try Again, if retry kind | on |
| Send | send | `unreachable`, `bad_response`, `origin_blocked`, any other 5xx | "TCGplayer may have taken these prices. ..." | Check What Is Live | off |

- The `ok: false` notice and the unsaved-answers titles go in the same line.
- The hold is its own state, not `shipTrouble`. A download that works clears the notice and must
  not turn Send on.
- The hold ends when a read of the sends, made after the failure, shows no `sending` and no
  `unknown` receipt. After a no-answer, read the sends before you draw the notice, as
  `app/src/SendCard.tsx` `DROPPED` is handled. One shared path. The notice stays, with Send off, until a
  "Check What Is Live" press answers and the read after it is such a read. Then the says text
  returns and the toast shows.
- A check or a read that fails keeps the hold.
- The read view must follow `useLiveCheck`, or the check after the wait never reaches it.
- On the card, the unread state also holds the other presses that send: the resend presses and the
  notices' own "Try again". "Send Anyway" does not lift it. Take-off presses and Download stay.
- While the status is unknown, Send's `aria-describedby` points at the line.
- A first read still running draws an empty box, not a failure.
- The public demo draws no box at all on the card, so it looks as today.
- At 639 and narrower the bar is fixed to the bottom. There the empty box takes no room, and the
  read view's notice may add height. It moves no row. Phone width is not drawn.
- The new CSS is the block marked PROPOSED in the mockup.
