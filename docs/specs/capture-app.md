# Capture app

The browser app that photographs each card into a box and section, and the screens around it.
It is the front end of the capture server (`docs/specs/capture-server.md`). Code comments cite
the section numbers below, so they do not change.

---

## STATUS

Built and validated in part. Gate B ran 53 real cards end to end. It covered the capture
screen at feeder pace and the review queue against a real run. The pull preview showed a
stored photo at its correct physical location. The gates corpus's `GateB` record holds the
measurements.

Still unexercised:

- The Fulfillment view against a real order. `make design-check` asserts its floors. Only a
  non-technical person filling a real order can test D5's (two personas) rule: if a flow needs
  explaining twice, redesign it.
- The review screen's price bands against a mixed-value lot. The one real queue held 16 cards
  of one reason code, all priced $0.04 to $0.40.

**A built screen is not a wired one.** A screen can typecheck, lint and pass `make harness`
while nothing routes to it. `make design-check` asserts that a view is on screen before it
measures anything. It is not in `make check`, because it starts a browser and a dev server.

**Reason codes.** Nineteen exist: six ladder reasons (`pipeline/variant.py`'s `LADDER_REASONS`)
and thirteen routing reasons (`pipeline/routing.py`'s `ROUTING_REASONS`). `docs/DESIGN.md` requires
each on screen as a human label with the machine string small beneath. One cannot reach the
queue:

- `no_market_data` is a routing destination of its own. `pipeline/join.py` writes a queue
  entry only for `routing.MAIN` and `routing.PARKED`. A card with a blank or $0.00 market cell
  is priced by hand on `#/pricing` (D9, threshold and floor, and D86, one file for the store).

`card_not_detected` is emitted by `cli/resolve.py` for a photograph the free reader called an
empty slot (`identify/match.py`'s `empty_slot`). The paid read never sees it.

## 0. Scope

Two passes, built and reviewed separately:

- **7a, the Gate B path.** The app shell, the capture screen, undo, the pull preview and the
  undo route. The chain is capture, server save, batch script, join, CSV, import, pull preview.
- **7b.** The review queue, the Fulfillment view, the inventory SKU views, mark-sold, and three
  more server routes.

Gate B predicted close to zero review items at T1's holdout accuracy. It got 16 of 53. T1
cannot warn about this, because it is blind to finish detection (`docs/GATES.md`).

## 2. Settled amendments

### 2.1 — The app has no CSV import

`emit` writes `pushed`. `reconcile` moves `pushed` to `staged` off the Export From Staged.
`join` moves `staged` to `live` off the Filtered Export. Every transition belongs to a command.
The app reads state and never sets it. This is not a deferral, because an import feature would
have nothing left to do. T3 guards against silently skipped cards.

### 2.2 — The feeder exists

Cards are fed onto a tray and land in the same spot each time. Auto-capture is therefore a
matter of tuning a trigger against an existing rhythm (D19, auto-capture fires live).

### 2.3 — The rig's camera

The camera is a Sony RX100 VII or A7C over HDMI into an Elgato Cam Link 4K. D13 (the Mac holds
the one truth) owns the consequences. The browser sees a plain UVC webcam. So the device picker
is required, and `facingMode` is never used.

### 2.4 — Undo is the exception to the no-dialog rule

`docs/DESIGN.md` refuses a confirm on a reversible action. Undo deletes the record, the
sidecar and the photo (D10, inventory model). Even so, it takes one tap and no dialog. The
deleted photo is of a card still in the operator's hand, so the remedy for a wrong undo is to
photograph the card again. An identified card also loses its paid answer (D10 ruling 2), so
the next run pays to identify it again. That loss is bounded in a way a wrong pull or sale is not.

Rejected: a confirm only on a second consecutive undo. If a held key ever walks backwards
through good cards, try that first.

## 3. undo-route

`DELETE /inventory/<box>/<index>`. `docs/specs/undo.md` owns the whole behavior. This screen
depends on these rules:

- It deletes and never tombstones. Nothing in the response hints at a third state between
  captured and absent.
- It removes only the newest card in the box. `next_index` is a high-water mark, so a mid-box
  delete would leave a gap that reads like a sale's permanent gap. The refusal names the
  position that is undoable.
- It removes a `captured` or `identified` card (`UNDOABLE_STATES`), and only inside the open sitting.
  An older card refuses `capture_built_on`. A card whose SKU has a listing and no copy unsent refuses `undo_too_late`,
  which names the SKU (D10 ruling 2).
- It runs in one `Store.write()`. It removes the record, the queue entries and the paid answer.
  It then removes the photo before the sidecar. A stranded sidecar costs nothing. A stranded
  photo is a paid Batch request for a card that no longer exists.
- Repeated calls walk backwards, one card each.

## 4. server-client

`app/src/server.ts` owns every call to the capture server. The failure behavior in §5.5 is then
one decision, applied once.

The base URL is derived per checkout. `vite.config.ts` injects this checkout's own capture port
(D43, the port follows the store), and `VITE_CAPTURE_SERVER` outranks it. A page on another
origin needs an allowed origin to read or write, `GET /status` excepted
(`docs/specs/capture-server.md` §6.4). There is no auth and no TLS. Do not add a login screen.

The app shows the server's own message. That message says what happened and what to do next.
The app must not paraphrase it into something less actionable.

## 5. capture-screen

The owner spends hours on this screen. `docs/map/`'s `CaptureScreen.tsx` line and the
component's own comments carry the current control layout. The SESSION panel is at the top, the
claims are in the middle, and the shutter and undo are at the foot.

### 5.1 — Layout

The live camera is on the left. The photo just taken is on the right, large enough to show a
blur or a finger on the card. Catching a bad photo at once is the reason undo exists. Three
weeks later, the same card cannot be identified, and nobody can correct its position without
handling the box.

The position label of the card just taken sits beside its photo. The renderer that
`pipeline/join.py` uses builds it. The server returns it, and the app never composes a second
one.

### 5.2 — Box selection

The box field is one free-text control. It searches number and name together. It reads
`GET /boxes` on mount and on open. `POST /boxes` creates a box by name and allocates the
lowest free number inside the lock (`next_box_number`), so no number can be mistyped. A
duplicate name refuses `name_taken`. The creation row is drawn last. On a typed name, Enter
takes the top row, so part of a name makes no junk box. A typed number takes that box or makes
it, and never a box whose number only holds those digits. The readout and the note under the
list say which of the two Enter does. A box has no seal and no capacity (D299). New-box entry
has no confirmation.

Box, set hint and finish are client state, resent on every capture. The server holds no notion
of a current box, so two devices can work without a session.

### 5.3 — Set hint and finish

Both are always visible and changeable in one action.

The finish toggle is a claim and not a hint. D3 (variant ladder) treats it as trusted. A
mis-toggled stack therefore goes to review and is never silently corrected.

The set hint breaks a tie when a collector number matches rows in two sets. Without it, the
card reviews as `set_ambiguous` (T3). The field is free text over a real vocabulary
(`GET /tcg/sets`, D65). A `datalist` suggests from it and a `select` never constrains it,
because the rig may not be refused. The field also says whether the typed text names one of the
sets. That fact decides whether the export scopes to a set or widens to the whole game.

### 5.4 — Undo

Undo takes one tap, has no dialog, and is always visible. It shows what it will delete before
you press it: the position and the thumbnail. That is the difference between an undo you aim
and one you fire hopefully.

The stack is the whole sitting's captures, newest first, across drawers. It draws in a strip
that scrolls (D164, the undo stack is the sitting). Row N undoes N cards: that card and every
card captured after it. It walks the undo route N times, because undo reaches only the newest
card in a box. Reverse-chronological order over the sitting is also reverse-chronological
within each drawer, so every target is its box's newest when the walk reaches it. A mid-box
delete is a different operation (D10) and stays on `#/inventory`.

The row draws the count of cards it removes. That count is the guard. The no-dialog rule is
argued for one card within reach of the hand that fed it. A press that deletes five must
therefore make the five visible. `U` and the trigger seam mean exactly one card, the top row.

A refused walk stops at the refusal and says how far it got. With no shots in the sitting (for
example after a reload), the stack is one unlabeled row. It aims at the server's newest card
in the box.

An open Section or Box list shows in front of the Recent strip and scrolls. It stays out of
flow (D313, a press changes what is on screen). When an edge would sit under a bar, opening the
list scrolls the viewport.

### 5.5 — Failure behavior

A failed capture stops the run and says so loudly. A feeder that keeps feeding past a quiet
failure leaves physical cards with no record and no photo. Nothing afterwards says which cards.
Queue-and-continue is rejected. Photos held in the browser make a second place where inventory
lives, and D13 allows one.

Every capture sends a `capture_id`. A response can be lost between commit and client. Resending
the same id then returns the original card with `created` false and burns no index. That is a
retry of one request and not a queue.

A card that passes is recorded, or the screen says why not:

- In motion mode a camera track that ends or mutes raises a halt. It names the last card
  recorded.
- A press that takes no photo while the last one or an undo is still saving, with the camera off or
  not sending video, or with the section pick gone, says so under the dispenser button. A held
  photo, a halt, a missing box or game and a remove that is saving already stand on screen in their
  own words.
- A motion fire that takes no photo leaves a warning on the viewfinder until `Set aside`. A
  fire under a halt is counted on the halt instead, or on that warning where the halt draws no
  banner. While a photo is held, the motion chip says `Paused`, and the not-saved notice says why.
  The Setup block says it too, unless a stop banner is up: the banner then holds the notice, and no
  Setup block is drawn. A fire the dispenser refuses is neither:
  before a push's `MOTOR:COMPLETE` or `MOTOR:END`, or after its card's photo, the fire sees a card that
  is not yet down or is already photographed. After that answer, a card that the camera saw and did not
  photograph ends in the dispenser's no-photo stop (`docs/specs/dispenser.md`, "Every order of one push").
  While the section pick is gone, the viewfinder's warning says that too.
- While a photo or a new section is saving, or a photo is held, leaving the screen or the page
  asks first. It asks too while a card is still owed, counted, in a kept step, asked for by the
  note under Section, or refused at a section stop that is still up.
- A frame that came and could not be made into a photo says to set the card aside, before any
  step that reloads. It does not send the person to the camera.
- A held photo that `Retry saving` cannot send says so, and that a reload drops every held
  photo. Those cards are captured again, in order. It offers `Reload and Drop Photo` and no `Retry saving`.
  A page on the wrong address offers neither, because a reload does not move it. A stop banner
  over such a photo offers `Close`, not `Resume captures`: nothing can resume.
- A held photo whose section moved is refused again until a section is chosen. So while a
  section stop is up, the words ask for the section first, and `Retry saving` is off until then.
  A full disk is still named there.
- While a section stop asks about the box on screen, the Section row shows the section that
  stands now and still opens its list. A section picked in that list, by press or by key, answers
  the stop, with a photo held too. `[` and `]` move nothing then. Every next card number for that
  box reads `?`.
- A held photo that can be sent is saved at once, with no `Resume captures` first. So a server or
  camera stop banner over one holds `Retry saving` itself, first and with the keyboard, and its
  words name that press first. The not-saved notice then only names the photo. A full disk that
  the banner does not name is still named there.
- A restored card does not read `Already recorded`. Only a replayed capture does.
- A failed read of the box list, the set list, the sitting or the newest card says so and
  offers `Ask again`. A held section pick whose box could not be read says `Box not read yet`
  on the Section row and offers `Ask again` there. A pick pressed while the list lags moves
  nothing, and the row says `Not changed` until the next pick or capture, or until a read shows
  that the pick is gone. The last section can still be picked then, with its next card as `?`.
- Cards that pass behind an `S` that started no section, pressed or declined, are counted until
  an `S` lands or the box changes. The note under Section gives that number. A card saved there
  without the `S` does not end the count: the note then says where the saved cards are, and the
  viewfinder and a stop banner say to do what it says before they feed the counted cards again.
  The viewfinder also counts cards missed before the `S`, and says to feed those
  first. No saved card lowers either number, because the screen cannot tell which card it was:
  the lines then ask only for the cards not fed yet. Once the `S` lands, it says to feed
  again the cards not fed yet and then press `Set aside`. While a stop banner is up, it states
  one total for its own cards and the viewfinder's, and the viewfinder warning is not drawn.
  When the banner goes, its cards join that warning's count. A section stop banner that says
  to feed cards from before the `S` first also says to choose a section before that.
- A card that stalled behind such an `S` stays counted behind it after `Set aside`. A card
  refused at a section stop in key mode is asked for in front of an `S` pressed under that stop.
- With another box on screen, the viewfinder warning and a stop banner name the box that the
  counted cards passed in, and say to pick it before those cards are fed. In a box of several
  sections they name the card's section too, because a box opens on its newest pick. Back on that
  box, a card from before an `S` that landed keeps its step, with each section by its number. Where
  leaving the box took the empty new section out, no step names it, and its cards count in the
  section before. A card counted under a section stop, the refused one too, has no section until the
  stop is answered. It is then in the section that the answer chose, where the stop's box is on
  screen at the answer. Else a line that names sections says that this screen cannot tell which one
  it is, and a later stop's answer does not change that. Where a box has saved a card since a counted
  card passed, a line read from another box asks for it only if it is not fed.
- A card that passed behind an `S` that never landed, on a box left since, or behind a section that
  leaving the box took out, is not named with the section before it. A line says to pick the new
  section if it is there, or to press `Section` if it is not, and then to feed it. The same holds for
  a section taken out only where the section before it holds cards. An `S` pressed after that counts
  such a card as behind its divider. So is each card of that box counted after it.
- Where such a line also counts a card of the box on screen, that card's steps come first and the
  other box comes last: a person acts in reading order, and a box change drops an `S` owed on the
  box left.
- While an `S` is still to be pressed with no card behind it, a line that names another box first
  says to press `Section` again, or to do what the note says, before another box is picked.
- Where the line leads to a reload, it opens by saying to keep the cards of the other box apart,
  because the reload drops the line.
- An `S` on the box on screen asks nothing of a card counted in another box. No line, and no
  kept step, counts that card as before or after that `S`. The other steps, such as to set it
  aside, what to feed first and what was fed already, stay.
- Where a line counts cards of the box on screen and of another box, its words to feed name the
  cards of the box on screen alone. Where those words also say to press `Section`, they name that box.
- An `S` with no answer may have written its divider. While a counted card from before it is
  not set aside, the viewfinder, a stop banner and the note say to reload the page, pick the
  old section, feed that card there, and then pick the new section, or press `Section` if it is not
  there. With a card already set aside, the note alone gives every step, and the viewfinder and
  a stop banner send the person to it. With no card from before the `S`, and no counted card
  behind it, they say to do what the note says first.
- Once an `S` lands, a counted card from before it is not fed where the next card now goes. The
  viewfinder and a stop banner say to pick its section, feed it, and then pick the new section.
  Once a card has saved in that section, they add `if you have not`.
- Each counted card keeps the section it passed in. The lines call the section just before the
  new one `the section you were in`, and name any other by its number. Where another box was
  picked while an `S` with no answer was out, they name each section by its number. A section is
  followed by its divider key, so its number is the one it has now.
- A line names the `S` press by the word on its button, `Section`.
- `Set aside` ends the counts and not the step: the note under Section still asks for a card
  from before the `S`, and one that passed after it, if it is not fed yet. A card of another box
  stays owed there: that box's note asks for it, in the section it passed in. Where that box's step
  also holds a card from before an `S` that has not landed, the other card is fed first, and each
  section goes by its number. A kept card that passed after such an `S` goes behind its divider. Where
  the note does not count it, as after a box change or `Clear`, the step asks for it: pick the new
  section if it is there, or press `Section` if it is not, then feed it. Where a later `S` gets no
  answer, the note asks for it and the new cards behind that `S` in one ask. A card fed into the
  section of a kept card and refused is not stored, so the step then asks for that card if it is not
  already saved. The viewfinder does
  not say that a later miss passed `before you pressed Section`. After a later `S`, the note names each section by
  its number and ends on the newest one. The question about a new section covers the note, so
  it waits while that step stands.
- A kept card has no photo, so the screen knows only the section it is from. Once an `S` has landed,
  a card saved in an older section that the step names settles one card of the step there. `U` or a
  remove of that save asks for it again. With no card left, the step says only to pick the newest
  section, and goes once the next card goes there. While that pick is owed, a reload asks, and a
  move to another screen asks nothing for it.
- A save where cards go anyway settles nothing, because it may be the next card of the pile. So the
  step has its own `Done` press. `Done`, a reload or `U` on the divider of the first such `S` drops that step. `U` on a
  later divider keeps it, and the cards from before the earlier `S` are still asked for. A divider
  is a later one where a card of the box was already owed when its `S` landed, as after a box change
  took the first divider out. Each box keeps its own step. A box change or `Clear` keeps it, and it
  then names each section by its number.
- A box left after an `S` with no answer drops that note. Back there, the line for a card from
  before that `S` names its section, and every other card of that line is then named with its own.
- While the kept step stands, a card counted behind an `S` may be the one that step asks for.
  So the viewfinder and a stop banner send the person to the note, and the note asks for any
  card that passed after `S`, not for the cards that it counts.
- While an `S` is still to be pressed, the kept step is read ahead of the note that asks for
  that `S`. After `Done` the note keeps its room until the box changes, so `Review` does not
  move up under the pointer. The `Done` row is under the question's answers.

### 5.6 — New section

`S` puts one divider in front of the next card, as the physical divider goes into the box. It
is an act and not a field. It writes to the store on the press, like the shutter and undo, and
it shares their trigger primitive.

- It sends no index. `POST /boxes/<box>/sections` takes an empty body, and the store reads its
  high-water mark inside the lock. A client-computed index would race the feeder's cadence.
- A capture can name a section. `S` can name the section it goes after. Each names it by
  divider key and never by index (D300). `docs/specs/subbox-capture.md` has the wire contract.
- A second press with nothing captured between refuses `section_empty` (D10). The screen draws
  a quiet sentence and never a halt, because a refused divider changed nothing. No note beside
  a control prints a reason code (D196, no user-visible string may name a decision). Only a
  halt's "What the server said" does.
- A press of `S` that starts no section and leaves the same words on screen adds how many
  presses got them, so each press is seen to be heard.
- The note after an `S` also says how many cards the section it closed holds, to hold against
  the pile in the hand. It reads the number and the count of that section as the box holds it
  now, so a removed card or another window's divider changes the line. Where the screen cannot
  tell which section that is, the line leaves it out.
- The new section's number in that note, and the numbers of the later sections
  that moved up, are read the same way. Where the screen cannot tell which section is the new
  one, as after another device moved its divider, the note says `A section was started.` and
  names no later sections. Where the new divider was taken out, which the screen says only when
  the box also has fewer sections than the note was written with, the note says
  `The new section is gone.`, with no check, no closed count and no later sections.
- The note says the new section starts from card 1, because a card counts within its section
  (D260).
- An `S` on a pick that the box no longer holds, or holds under other dividers, writes no
  divider. The pick goes, as at a capture, and the `S` is owed like any other. The note says to
  choose a section in the Section row, until one is chosen, and the first motion fire after it
  takes no photo.
- `S` and a capture wait for each other, so the divider goes where it was pressed.
- A card pressed behind an `S`, in that box and with no other section picked since, is not sent if the
  server then does not confirm that `S`, and the viewfinder says to feed it again, after the `S`. An empty
  section is the one exception, and takes the card. Where the `S` was refused because the section had
  moved, the section stop goes up too.
- An `S` that got no answer may have written its divider. The cards that the dispenser deals behind it
  wait until an `S` lands, another section is picked, the box changes or the page reloads. A card fed by
  hand after it, or fired by motion with the dispenser not dealing, is sent, and the note says that it
  may be in the old section.
- A later `S` that then refuses `section_empty` shows that the section was started. The note says that
  it was started already, and the wait ends.
- After an `S` that got no answer, the strip and Last capture read `Place not read` for the cards of
  that box until a read of the sitting gives their places. A failed read offers `Ask again`.
- `U` takes the divider back out while it is the last one and no card is behind it (UN-15,
  `DELETE /boxes/<box>/sections?div=<key>`). The tab keeps that undo across a reload. After that, the remedy is the dividers editor on
  `#/inventory`. A `resectioned` history line carries the layout it moved from.
- There is no dialog. A confirm on a screen shot at feeder pace is what `docs/DESIGN.md`
  refuses.

### 5.7 — Layout and control rules

- An empty-section `S` is a normal no-op. The button stays enabled. The server is the judge,
  and a stale client count must not block a good press. `capture-claims.spec.ts` asserts the
  error state.
- There is no "Open the camera first" line under Capture. The disabled button carries the
  reason as its accessible description.
- The closed Rarity row draws bars only. Picked names are screen-reader text.
- Clear (RIG) opens the kit's `ConfirmSheet`. Esc cancels and Enter confirms. The toast Undo
  stays.
- A Recent tile caption names the box through `boxTitle` and the card's number from the
  rendered label. No `B<n> #<n>` key is drawn or spoken (D259).
- On desktop and tablet, the viewfinder panel hugs its portrait frame. Its width derives from
  its height (`--cap-stage-w`) and not from a `1fr` track. On desktop, the last-capture column hugs its
  9:16 photo (`--cap-last-w`), and the freed width goes to the rail. On tablet, the receipt sits
  beside the photo. `capture-width.spec.ts` measures no unpainted band at 1440 and 820.
- At tablet widths, the Last capture frame's height is a third of the stage height. The ratio is chosen here, and this spec owns it. Empty and loaded states share one frame element. Built in #838.
- On a phone (390, 375, 430), the panel hugs the frame. It sits beside the last capture in one
  row, so the shutter stays above the tab bar. The receipt scrolls inside its panel.
- Layout changes never touch capture, the motion trigger or rotation. §5.1's order holds.

## 6. trigger-seam

Whatever fires a capture is one module (`app/src/trigger.ts`) with one job. The capture screen
does not know which implementation is behind it. A manual key and button sit behind the same
seam as the motion state machine (`app/src/motion.ts`, `docs/specs/motion-trigger.md`, D19).
Video frame extraction is rejected, and D19 records why.

The key is shown on screen. An hour at this screen is a keyboard, and the visible hint is what
the no-dialog decision looks like in markup.

### 6.1 — The camera

Nothing touches the camera until someone asks. `useCamera`'s `started` flag gates asking, and
`retry()` is both the opener and the retry. `revealLabels` calls `getUserMedia` only to un-blank
the device labels. An eager mount would therefore raise a permission prompt on every visit that
is not for shooting. An automated browser can never clear that prompt.

Three states must not be collapsed:

- `started === false`: nobody has asked yet. `CameraPicker` draws a plain "Open the camera".
- `missing`: the remembered camera is not connected.
- `error`: the camera was asked for and failed.

A failure reported for a device nobody requested makes a working rig look broken. The flag
gates asking and not requiring. This is never a headless mode. A session that proceeds without
a camera photographs nothing and does not notice.

The picker lists video inputs and selects by `deviceId`, never by `facingMode` (D13). §8 has the
lint rule. The app remembers the chosen device and re-selects it silently. A visible control
changes it. If the remembered device is absent, the app says so and asks. It never falls back
to another camera, because that photographs a box through the wrong lens.

### 6.2 — Why the camera is not driven directly

Tethered capture over USB was rejected. `identify/images.py` downscales every photo to 1568px
on the long edge. Resolution still matters through the crop. `geometry/crop.py` upscales the
collector-number corner to at least 600px, and it can only enlarge pixels that were really
captured. T1's recorded misses are numerator misreads. Roughly, on a 63x88mm card:

| capture | card long edge | number corner |
|---|---|---|
| framed to the 1568px target | 1568px | ~100px |
| 4K, card filling the frame | ~3400px | ~230px |
| full-resolution still | ~5500px | ~370px |

Tethering buys about 1.6x the linear detail of a tightly framed 4K frame. Framing closes most of
that gap for free. Tethering also costs:

- Latency the feeder will not forgive. A PTP shutter-and-download is commonly one to three
  seconds a frame. A video frame is one frame.
- A native dependency and a new failure surface. It also inverts the flow: the Mac would ask for
  a photo and would not receive bytes.
- Refocus on every shot. A video stream holds focus on a fixed tray.

`CLAUDE.md` rules out Sony's Imaging Edge Desktop: no manual third-party UI step inside the
autonomous pipeline.

The Cam Link path requires these settings:

- Frame the card to fill the field. This is the largest accuracy lever at capture time.
- Request the native resolution explicitly. A browser default of 640x480 falls under the 1568px
  target.
- Encode at high JPEG quality. The pipeline re-encodes later.
- Turn clean HDMI output on at the camera. Otherwise the camera's overlays are burned into
  every card.
- Remove the pillarbox. Compare the camera's HDMI resolution and aspect with what the Cam Link
  receives. A black bar wastes the frame.
- Use manual exposure: a fast shutter, a stopped-down aperture and a fixed ISO. A knock then
  does not blur, and a card proud of the tray keeps its corner.
- Lock manual focus at tray distance. The tray does not move.
- Disable auto power off. A sleeping body drops the HDMI signal while the Cam Link stays
  enumerated. When the track dies, the screen halts the run, but the stoppage is avoidable.
- Glare on the number corner is unrecoverable at any resolution. The number corner under
  raking light is unmeasured.

## 7. pull-preview

The pull preview is look-only, with no actions. It shows the photo and the position label from
`join.Position.label`. `GET /photo/<box>/<position>` serves the photo (D6). The view is
`app/src/BoxBrowse.tsx`, reached through `#/inventory` (D31, one owner-side view).

## 8. eslint

`app/eslint.config.js` bans `facingMode` in any camera constraint (v1 bug 3). It also bans
`split(",")` CSV parsing (v1 bug 2). `docs/decisions/`'s v1 bug table names lint as the guard
for both.

## 9. What the app may not build

- No identification, pricing, joining or CSV work of any kind. The four commands own all of it,
  and the app reads state and never sets it.
- No second store in the browser.
- No auth, no login, no TLS.
- No renumbering, compaction or gap-filling, ever.

## 11. What is left open

What the Fulfiller's device points at. The base URL is configurable (§4), so the question stays
answerable later.
