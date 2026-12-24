# Orders: a press that fails says so where it was pressed

Designer kind: informed. Mockup: `press-failures.html` beside this file. It opens from disk.
One version per state, so there is nothing to cull. Every name, number and place in it is made up.

## Links

Add `&o=today` or `&o=new` to show one side. Change `t=` to `light`, `dark`, `abyssal-bloom` or
`carnival-midway`, and `w=` to a width in the table.

| State | Link | Widths |
| --- | --- | --- |
| Fetch refused, in Add Orders | `press-failures.html#s=sheet-refused&w=1440&t=light` | 1440, 820 |
| Two years refused, in Add Orders | `press-failures.html#s=sheet-two-years&w=1440&t=light` | 1440, 820 |
| No answer to a fetch, in Add Orders | `press-failures.html#s=sheet-lost&w=1440&t=light` | 1440, 820 |
| Fetch refused, both old-order panels up | `press-failures.html#s=sheet-backlog&w=1440&t=light` | 1440, 820 |
| Fetch refused, on the empty list | `press-failures.html#s=empty&w=1440&t=light` | 1440, 820 |
| Second Already Sent It | `press-failures.html#s=sent&w=1440&t=light` | 1440, 820 |
| Card sheet, sale receipt | `press-failures.html#s=sold&w=520&t=light` | 520, 820, 1440 |
| Card sheet, sale not confirmed | `press-failures.html#s=unsold&w=520&t=light` | 520, 820, 1440 |

The device list of this repo reads "unknown", so the widths are the brief's, plus 520. The heights
are mine: 1440 by 900, 820 by 1180 and 520 by 900. The card sheet at 820 is 800 tall.

The card sheet opens only when the column is narrower than 560 pixels
(`app/src/Orders.tsx` `openCardSheet`). At 520 it is a bottom sheet. At 820 and 1440 the column is
narrowed to open it, as the card-sheet cases in `app/tests/orders.spec.ts` do. It is then a side
sheet.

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

1. **Add Orders: the failure is the last thing in the sheet.** It sits after the old-order panels,
   one `--bn-5` gap down.
   - Gain: nothing moves when it appears or clears, and it covers no control.
   - Loss: it is further from the fetch press than today's notice, and a short window can hide it.
     With one old-order panel it is whole only in a window about 804 pixels tall or more. With both
     panels (`app/src/Orders.tsx` `BacklogPrompt` and `ReconcileBacklogPanel`) it starts at about
     857 pixels: at 900 tall its title shows and 72 pixels are below the fold, and in a window
     shorter than about 857 none of it shows. A browser on a 1440 by 900 laptop gives less than 857.
     Then a failed press looks silent until the person scrolls. At 820 by 1180 it is whole. A longer
     list of live orders in the second panel was not measured.
   - No scroll is added. A scroll would move the sheet under the person's hand.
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
   - Loss: on a short window it can fall below the fold. At 1440 by 900 and 820 by 1180 it is whole.
   - Pick: under the panel. It is drawn only while Add Orders is closed, so it is said once. The
     expired sign-in stays above the panel, where it is today (`app/src/Orders.tsx`
     `signInRefused`).

4. **Second Already Sent It: one notice in the line's own box.** An amber notice (declined, not
   broken) stands where the red banner and its two presses were. It reads "This line was already
   closed" and "Nothing more was written." The server's text is behind "What the server said". The
   line's figure reads "All 1 sold".
   - The old banner stays laid out under the notice, unseen and out of reach, so the line keeps its
     height. The two old presses are not offered.
   - The legend above the order stays too. Today it leaves with the banner and pulls the order up.
   - The state clears when the person presses All Settings or closes the sheet.
   - Nothing is drawn on the list behind the sheet, and nothing at the foot of the editor.
   - A lost answer is not this state. It keeps `app/src/kit/settings.tsx` `SettingsTrouble` in the
     sheet, and it is not drawn on the list behind.
   - If copies are still owed after the re-read, the line draws its ordinary banner with the new
     count. Only the first sentence changes, to "Some copies were already closed". Not drawn.
   - Gain: the answer is where the press was, and no press is offered that cannot work.
   - Loss: the notice is shorter than the banner, so its tint has empty room at the bottom. The line
     shows a state the store no longer holds until the person leaves the order.
   - Pick: in the line.

5. **Second Already Sent It: the order's meter waits.** The order figure updates its words in
   place. The meter under it does not appear until the order is next opened.
   - Gain: the meter is 11 pixels tall and would push every line down.
   - Loss: this order has no meter for one visit.
   - Pick: wait.
   - Departs from: `app/src/Orders.tsx` `OrderDetail`, which draws the meter as soon as one copy is
     recorded.

6. **Card sheet: toasts stand clear of the sheet.** While the card sheet is open:
   - At 640 pixels and up, it is a side sheet. The toast stack moves to the lower left, beside it.
   - Under 640, it is a bottom sheet. The toast stack moves to the top of the screen, and the sheet
     is at most the screen height less two `--bn-10`.
   - `app/src/BoxBrowse.css` already moves the stack for its action bar
     (`body:has(.browse-actionbar) .bn-toasts`), and this is the same move.
   - Gain: no toast covers Mark Sold, Undo or an arrow, so "press it again" can be done.
   - Loss: under 640 the answer is at the top and the press is at the bottom, and the sheet is 20
     pixels shorter at 900 tall. The toast beside a side sheet is narrow at small widths: 188 pixels
     at 640, and full width only from 832.
   - Check at 648 wide. From 640 to 655 the side sheet opens with no narrowed column, and the
     toast is about 200 pixels wide with an icon, Undo and a close button in it. Not drawn.
   - "Today" at 520: the sheet's scroll position was chosen to show the fault. The branch's own run
     found that the refusal toast covers Mark Sold at 820, and the receipt toast covers none there.
   - Pick: clear of the sheet.

7. **Bottom sheet: one toast shows at a time.** Under 640 only. The newest is on top. The older one
   is hidden until the newest is dismissed or times out.
   - Gain: two toasts do not fit above the sheet. A hidden button cannot take focus.
   - Loss: an earlier receipt's Undo is out of sight for that time. Each sold row keeps its own
     Undo button, so the sale can still be taken back.
   - Pick: one at a time.
   - Departs from: `app/src/kit/toast.tsx`, which draws the toasts as a column.

## For the builder

- The sheet and the list share one `failure` state (`app/src/Orders.tsx` `runFetch`, `onFill`).
  Draw it in the sheet only for a press made in the sheet, and clear it at the next press there.
- Remember which fetch was pressed, so the body can name it.
- The new notice needs a `role="status"` element that is there before the press. Focus was on a
  button that leaves: move it to the notice.
- A walk sale refused with a 409 uses the same toast place. Its words must hold no order key and no
  SKU, as the cases in `app/tests/orders.spec.ts` ask. Those words are not drawn here.
- Those cases were read and not run: no product code exists yet.
- The new rules are one block in the mockup's page script, `FRAME_CSS`. The rest of the frame is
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

The single notice of item 4 was drawn after the design review. Only the detector ran again on it.

Fixed after the review:

- A first version kept a pressed "Already Sent It" slot that looked pressable. The slot is gone.
- "Nothing was read" repeated the title "No orders were fetched". It is gone.
- "There is nothing left to press here" sat above two buttons. It is gone.
- Abyssal Bloom and Carnival Midway drew as light. The frames now set `data-theme` and
  `data-palette`, as the app does.

Left, with its reason:

- P2: the Add Orders failure is away from the press (item 1). Every nearer place moves or covers a
  control.
- P2: on a narrow window the sale answer is at the top and the press is at the bottom (item 6). The
  only free room is above the sheet.
- P3: the tint under the second Already Sent It notice has empty room (item 4). It holds the line's
  height.
- Detector: 3 findings (Inter, the skeleton shimmer, repeating stripes). All three are the app's own
  style sheets, inlined. None is new.
