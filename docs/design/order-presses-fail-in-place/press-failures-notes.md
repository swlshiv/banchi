# Orders: a press that fails says so where it was pressed

Designer kind: informed. Mockup: `press-failures.html` beside this file. It opens from disk.
One version per state, so there is nothing to cull. Every name, number and place in it is made up.

## Links

Add `&o=today` or `&o=new` to show one side. Change `t=` to `light`, `dark`, `abyssal-bloom` or
`carnival-midway`. The dashed marks take no space.

| State | Link | Sizes |
| --- | --- | --- |
| Fetch refused, in Add Orders | `press-failures.html#s=sheet-refused&w=1440&t=light` | 1440, 820 |
| Two years refused, in Add Orders | `press-failures.html#s=sheet-two-years&w=1440&t=light` | 1440, 820 |
| No answer to a fetch, in Add Orders | `press-failures.html#s=sheet-lost&w=1440&t=light` | 1440, 820 |
| Fetch refused, on the empty list | `press-failures.html#s=empty&w=1440&t=light` | 1440, 820 |
| Second Already Sent It | `press-failures.html#s=sent&w=1440&t=light` | 1440, 820 |
| Card sheet, sale receipt | `press-failures.html#s=sold&t=light` | 520 |
| Card sheet, sale refused | `press-failures.html#s=unsold&t=light` | 520 |

The device list of this repo reads "unknown", so the sizes are the brief's. The heights are mine:
1440 by 900, 820 by 1180 and 520 by 900.

The card sheet opens only when the column is narrower than 560 pixels
(`app/src/Orders.tsx` `openCardSheet`). At 1440 and 820 the card sits beside the walk, so no sheet
exists to draw. The two card states are drawn at 520.

## What the code does today, where it differs from the brief

- **The Add Orders sheet does show the failure.** `app/src/Orders.tsx` `fetchTrouble` is drawn in
  the sheet, between the paste well and the sign-in row. It pushes the sign-in row and all below it
  down, and its title is the server's own sentence. The fix is its place and its words.
- **The second Already Sent It loses its button after a moment.** `app/src/afterWrite.ts`
  `afterWrite` re-reads after a refusal too. The line then reads as resolved, so
  `app/src/Orders.tsx` `LineStandDown` and its banner leave. The button is offered only until that
  read lands. This is read from the code and was not run.

## The choices

Each frame prints what it measured: the parts that moved, and the controls a toast covers.

1. **Add Orders: the failure is the last thing in the sheet.** It sits after the old-orders panel,
   one `--bn-5` gap down.
   - Gain: nothing moves when it appears or clears, and it covers no control.
   - Loss: it is further from the fetch press than today's notice. It is in view at 1440 by 900
     with the old-orders panel (at least 96 pixels above the foot). With the panel of backlog prompts
     (`app/src/Orders.tsx` `BacklogPrompt`) it can fall below the fold. That case was not measured.
   - Rejected: the sheet foot, because an opened "What the server said" grows upward there. A blank
     slot held at rest, because it changes the resting sheet. An overlay, because it covers a press.
   - Pick: the last place.
   - Departs from: today's place between the paste well and the sign-in row (`app/src/Orders.tsx`
     the `Sheet` titled "Add Orders").

2. **Add Orders: plain words, with the server's sentence behind "What the server said".**
   - A refused fetch is titled "No orders were fetched". The body names the press that failed,
     "Fetch from TCGplayer" or "Fetch two years".
   - `order_rate_limited`: "Wait a minute, then press Fetch from TCGplayer again."
   - `order_unavailable`, `order_unreachable`, `order_unexpected_response`: "Press Fetch from
     TCGplayer again later."
   - Any other code: the body is the server's own sentence, because it holds the only remedy.
   - A fetch that read some batches keeps today's title, "The earlier orders came in"
     (`app/src/Orders.tsx` `runFetch`). Never say "No orders were fetched" there.
   - A lost answer keeps today's title, "The store did not confirm the fetch", in red. The body
     adds: "Pressing Fetch from TCGplayer again adds no order twice." The builder confirms that
     sentence against the ingest before it ships (the receipt already counts "already known").
   - An expired sign-in keeps today's notice and place.
   - Gain: a person reads what happened and what to press.
   - Loss: the screen holds one more table of words per code.
   - Pick: as above.

3. **Empty list: the failure sits under the empty state.** It uses the same words, with a small
   "Fetch from TCGplayer" button in the notice.
   - Gain: today the list says nothing. Nothing sits under it, so nothing moves.
   - Loss: on a short window it can fall below the fold. At 1440 by 900 and 820 by 1180 it does not.
   - Pick: under the panel. The expired sign-in stays above the panel, where it is today
     (`app/src/Orders.tsx` `signInRefused`).

4. **Second Already Sent It: the refusal is written into the line.** The banner stays where it is.
   It turns from red to amber (declined, not broken). Its two sentences change to "This line was
   already closed" and "Nothing more was written." The raw text moves behind "What the server said". The
   Already Sent It slot becomes its result: the same words and box, a check mark, no button face.
   It Isn't Shipping is off. The line's figure reads "All 1 sold".
   - The result stays a `button` with `aria-disabled`, so keyboard focus does not drop. The two new
     sentences need `role="status"` on an element that is already there before the press.
   - Old and new words share one grid cell, so the line keeps the old height. The "Code" column is
     hidden but keeps its width.
   - The state clears when the person presses All Settings or closes the sheet.
   - Nothing is drawn on the list behind the sheet, and nothing is drawn at the foot of the editor.
   - A lost answer is not this state. It keeps `app/src/kit/settings.tsx` `SettingsTrouble` in the
     sheet, and it is not drawn on the list behind.
   - If copies are still owed after the re-read, the line draws its ordinary banner with the new
     count. Only the first sentence changes, to "Some copies were already closed". Not drawn.
   - Gain: the answer is where the press was, and no press is offered that cannot work.
   - Loss: the line shows a state the store no longer holds, until the person leaves the order.
     The builder must keep the refused line's banner through the re-read.
   - Pick: in the line.

5. **Second Already Sent It: the order's meter waits.** The order figure updates its words in
   place. The meter under it does not appear until the order is next opened.
   - Gain: the meter is 11 pixels tall and would push every line down.
   - Loss: this order has no meter for one visit.
   - Pick: wait.
   - Departs from: `app/src/Orders.tsx` `OrderDetail`, which draws the meter as soon as one copy is
     recorded.

6. **Card sheet: toasts stand above the sheet, not over it.** Under 640 pixels, while the card
   sheet is open, the toast stack moves to the top of the screen. The sheet is at most the screen
   height less two `--bn-10`. `app/src/BoxBrowse.css` already moves the stack for its action bar
   (`body:has(.browse-actionbar) .bn-toasts`), and this is the same move.
   - Gain: no toast covers Mark Sold, Undo or an arrow, so "press it again" can be done.
   - Loss: the sheet is 20 pixels shorter at 900 tall. A toast moves to the bottom again when the
     sheet closes, which the person did.
   - Not covered: from 640 to 655 pixels of window the card sheet is a side sheet. Not drawn and
     not measured.
   - Pick: above the sheet.

7. **Card sheet: one toast shows at a time.** The newest one is on top. The older one is hidden
   until the newest is dismissed or times out.
   - Gain: two toasts do not fit above the sheet. A hidden button cannot take focus.
   - Loss: an earlier receipt's Undo is out of sight for that time. Each sold row keeps its own
     Undo button, so the sale can still be taken back.
   - Pick: one at a time.
   - Departs from: `app/src/kit/toast.tsx`, which draws the toasts as a column.

## For the builder

- The sheet and the list share one `failure` state (`app/src/Orders.tsx` `runFetch`, `onFill`).
  Draw it in the sheet only for a press made in the sheet, and clear it at the next press there.
- Remember which fetch was pressed, so the body can name it.
- The "new" rules are one block in the mockup's page script, `FRAME_CSS`. The rest of the frame is
  the app's own style sheets, inlined.
- The page behind a sheet, the card photograph and the card head are simple stand-ins.

## Critique

DEGRADED: single-context (no sub-agent tool in this session). Design review first, then the
detector. The browser overlay was not run: the pane does not open a local file for an agent. The
renders from `shoot` are the visual evidence.

| Heuristic | Score of 4 |
| --- | --- |
| Visibility of system status | 3 |
| Match with the real world | 3 |
| User control and freedom | 3 |
| Consistency and standards | 3 |
| Error prevention | 3 |
| Recognition, not recall | 3 |
| Flexibility and efficiency | 3 |
| Aesthetic and minimal design | 3 |
| Error recovery | 3 |
| Help and documentation | n/a: a failure state has none to give |

Total 27 of 36.

Fixed after the review:

- The pressed "Already Sent It" slot kept a button outline and looked pressable. It now has no face.
- "Nothing was read" repeated the title "No orders were fetched". It is gone.
- "There is nothing left to press here" sat above two buttons. It is gone.
- The three new themes drew as light: the frames set the theme as the app does not. They now set
  `data-theme` and `data-palette`.

Left, with its reason:

- P2: the Add Orders failure is away from the press (item 1). Every nearer place moves or covers a
  control.
- P2: on a narrow window the sale refusal is at the top and the press is at the bottom (item 6). The
  only free room is above the sheet.
- Detector: 3 findings (Inter, the skeleton shimmer, repeating stripes). All three are the app's own
  style sheets, inlined. None is new.
