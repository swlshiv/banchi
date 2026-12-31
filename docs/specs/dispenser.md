# Dispenser button

Governed by D316 (a Capture button starts and stops the dispenser). Built: yes.

## What the owner gets

One control under the Capture shutter. **Connect** links the tcg-dealer dispenser. **Start** deals
cards one at a time until the hopper is empty or the owner presses **Stop**. Motion photographs each
card. One dealt card is one photo.

## The link (from tcg-dealer `PROTOCOL.md` and `start.html`)

- Web Bluetooth. Advertised name `ESP_OTA_GATTS`.
- Service `7e8a1e10-1234-4bcd-8aef-1234567890ab`. Command characteristic (write) `7e8a1e11-…`,
  reply characteristic (notify) `7e8a1e12-…`, same suffix. Lowercase in the API.
- Allowed payloads: `MOTOR:START` and `MOTOR:STOP`, UTF-8, no terminator. One constant holds the list.
  Never `MOTOR:START:<n>` (it changed the card length and broke ejection until a power cycle),
  `WIFI:`, `OTA:` or `0x01`.
- Connect: `requestDevice({filters:[{name},{services:[SVC]}], optionalServices:[SVC]})` is the first
  await in the click handler. The device is kept in module memory, so a second Connect in the same
  page load skips the chooser. Then connect, get the service, subscribe to replies, listen for
  `gattserverdisconnected`.

## Every order of one push

One push is one `MOTOR:START`. The dispenser says `MOTOR:COMPLETE`, `MOTOR:END`, `MOTOR:CLEARED`,
`MOTOR:ERROR` or nothing. The camera sees a card arrive (a landing), movement that may be a card, a
shake or nothing, then takes the photo or does not. The owner presses Stop or Start. In every order: a
card that landed is photographed once, or dealing stops and names it. No photo is saved when nothing
landed. Two pushes are never unanswered at once. Nothing starts by itself after a stop (D19).

**Movement that may be a card** is a fire that brought no landing, or a settle the trigger reads as
unchanged, no card or stalled after movement that was more than a change of light. It counts no card.
After a COMPLETE, nothing is pushed on top of it. A fire that comes after an END, before the next
START, holds the push the same way: the picture is still and is not the last photo's. A shake and an
exposure step are no card.

**What the camera cannot see.** A card that never moves the picture enough to be judged, or that moves
less than a landing and looks like the last photo (a shake), reads as no card, and the dealer pushes
again.

| what comes for one push | the card | the photo | the next push |
|---|---|---|---|
| COMPLETE and a landing | counted | one | after the photo is taken and `DEAL_GAP_MS` |
| CLEARED, once or more | none yet: the push stays unanswered and the 5 s clock starts again | none before the last word | waits for the last word |
| a shake (the trigger refuses it) | none | none | unchanged |
| END, after CLEARED or not, and no landing | none | none | an empty push (below) |
| COMPLETE, and no landing or movement that may be a card within `LANDING_WAIT_MS` | none | none | an empty push (below) |
| END after movement that may be a card, and no landing or fire after the END | none | none | an empty push: END says no card came out |
| END, then a fire before the next START | counted | one | held for the photo |
| COMPLETE, movement that may be a card, and no photo within `SAVE_WAIT_MS` | none counted | none | none: "Stopped: no photo came after the last card." |
| a landing after that wait, before the next START | counted | one | held for the photo |
| a landing, then END | counted | one | held for the photo |
| a fire before COMPLETE, and none after it | none counted | none | none: the same stop |
| a landing, and no photo within `SAVE_WAIT_MS` | counted | none | none: the same stop |
| a save that fails twice, or a photo the store already holds | counted | held or let go | none: the stop names it |
| ERROR, or any other word | none | none | none: the run stops, and Start works at once |
| 5 s with no word, or a lost link | none | none | none: the line asks for Connect |
| Stop before the photo, and the card lands | the stopped run's | one, within `SAVE_WAIT_MS` of the landing | none |
| Stop before the photo, and no card lands | none | none | none |
| Start while a push is unanswered | as above | as above | after its last word, or 1 s after the Stop |
| Start before the stopped card's photo | the stopped run's | one | after that photo (frame grabbed) |
| Start, and no card lands for the stopped push | none | none | after the debt runs out |
| Start, and the stopped card gets no photo within `SAVE_WAIT_MS` | none counted by the new run | none | none: "Stopped: no photo came after the last card." |

**An empty push** is pushed again by itself. `EMPTY_PUSHES` (6) empty pushes in a row end the run with
"Out of cards after N". The first three tries go after `DEAL_GAP_MS`, and the last two (`PAUSED_TRIES`) after
`RETRY_PAUSE_MS` (1000). The pause rests on weak evidence: every traced retry that brought a card was by hand,
0.9 s or more after the push before it. The next trace measures both waits. A card that lands sets that count
back to zero. Stop ends it at once. The
dispenser says END when its pushes slip, and COMPLETE when no card came out, so neither word proves
anything about the hopper. The camera has the last word.

**One state machine.** `app/src/dealer.ts` `Push` is what one push has brought: the last word, the
landing, any movement that may be a card, and the photo. The next START, the card count and the ask
before a grab read it. The landing and the shake are the trigger's (`docs/specs/motion-trigger.md` §2,
"A shake is not a card"). It reports each landing and each unchanged, no-card or stalled settle to
`dealer.sighted()`. A fire reaches the dealer through the ask before the grab.

## The loop

One START ejects one card, then `MOTOR:COMPLETE` arrives after about 0.42 s. A burst of STARTs drops
cards. So the loop is: START, wait for the push's `MOTOR:COMPLETE` or `MOTOR:END` and for the photo of any
card it brought, pause `DEAL_GAP_MS`, repeat. The next card is dealt when the photo is taken (frame grabbed), not when the save returns. Saving
finishes in the background. The dealer never deals on a timer alone, and never before the last dealt
card's photo is taken.

- `DEAL_GAP_MS = 50`. It is one exported constant.
- A card counts once the push is answered `MOTOR:COMPLETE` or `MOTOR:END` and the camera saw the card land or
  photographed it. So a card can count after an END (table above). The next START needs that answer and, where
  the push may have brought a card, its photo, then `DEAL_GAP_MS`. An empty push needs no photo. Capture's own fire is gated (next bullets); `photoTaken` counts a photo in either order. `dealer.photoTaken(save)` is the photo: Capture calls it where the frame is grabbed,
  with a closure that posts the already-encoded frame. It calls `save` at once. A second photo for one card,
  if one ever reaches `photoTaken`, lets one card through. A photo while not dealing runs `save` once and counts for nothing.
- Two photos may be unsaved for a moment: card 1 saving while card 2 is photographed. Both are held in
  memory and saved in order, one POST at a time, so the store never commits card 2 before card 1. A START
  waits while an earlier card's save is out. Capture frees the shutter at the grab, and each save carries its
  own capture id. The session key holds every unsaved id, oldest first, and a reload reports each one.
- A photo counts for a card only if it fires after that card's START.
- One card, one photo (an owner trace: 71 deals, 79 photos; the owner granted the gate on page item 173, option A: Capture refuses a fire before COMPLETE). `dealer.mayPhotograph()` is the
  question Capture asks before it grabs a frame. While dealing it is yes only after this card's COMPLETE,
  or for a fire that comes after its END, and before this card's photo. A fire's ask also records that a card may be there, granted or refused.
  The Capture button asks with `mayPhotograph(false)`: a press is no signal from the camera.
  A fire before COMPLETE saw the card before it still on the stand (traced
  fires at 76 and 233 ms after START, real landings 560 ms and later); a fire after the photo is the same card
  settling. A refusal grabs nothing and saves nothing and is marked `photo-refused`. Not dealing, it is yes unless a START is still in the air (then a fire is the card before). A card
  that Stop left unphotographed stays owed its photo, and a new run pushes nothing until that photo is taken or the
  debt ends. The debt lasts `SAVE_WAIT_MS` from the Stop or from the card's landing, or `LANDING_WAIT_MS` after a
  COMPLETE with no sign of a card. A debt that ends with a sign of a card and no photo cancels a waiting Start, with
  the no-photo line. A card that never landed is owed nothing. A card whose only fire came before its COMPLETE ends in the no-photo stop below, never in silence. Where the word is END, a fire before it holds nothing: the push is empty.
- A save that rejects is retried once with the same bytes. A second failure stops the dealer, sends STOP
  and says "Stopped: a photo was not saved." The screen names the card that failed ("Box 5, Section 1, Card 1 was not
  saved", with the card's number in its section, D260) and offers Retry saving. Saves queued behind a failure never send. Retry saving re-sends the held
  frames in capture order. No card is lost silently. A photo that Retry saving cannot send is offered no
  Retry saving (`docs/specs/capture-app.md`).
- A photo the store already holds (`photo_already_stored`) is not sent again. Where the first save finds it, the
  dealer stops and says "Stopped: a card was not photographed." Where Retry saving finds it, the photo is let go and
  that line is never said. When no other photo stays unsaved, a stop that names the card with that photo takes the
  place of the not-saved notice. The dealer's line then says "Resume captures first", and after that press "Stopped
  after N cards".
- A press that would undo while a save is out says so and does nothing.
- While any photo is unsaved, every control that adds, moves or re-claims cards (Capture, Start, Resume, Section, undo, box and section pick) waits until Retry saving succeeds. A failed save shows one notice that names the card.
- A push that is held for a photo (table above) and gets none within `SAVE_WAIT_MS` (3000, exported): stop,
  send STOP, and say "Stopped: no photo came after the last card. Check the tray." A photo saved after that line, or after the not-saved
  one, clears it. Stop cancels the wait. If the settle after the last
  START read as an empty stand, the stage also says the baseline is likely wrong and offers Re-baseline.
  Dealing stops after one such card, so the three-in-a-row sentence (motion-trigger spec §3) never shows.
  `LANDING_WAIT_MS` (1500) is how long the camera has after COMPLETE. A traced photo followed its COMPLETE by
  at most 591 ms.
- `createDealer({ onMark })` reports `photo-taken`, `save-answered`, `start-sent`, `complete` and `photo-refused` with the card number.
  Capture feeds them to `MotionTrace.mark`, so a downloaded trace carries `marks` and the photo-to-START
  gap reads off the file.
- **The dispenser log.** The dealer records connect, chooser canceled, connect failed (the error name),
  connected, link lost, every command sent or failed, every reply as received (awaited or not) and every
  stop of a dealing run with its reason code (`StopReason`). `empty-push` is a COMPLETE that brought no card,
  and `push-again` is a push the dealer makes by itself. A refused shake is a `suppressed:shake` verdict in the
  trace. `camera` is one push as the camera saw it, from its first frame to the next START: `moved` is the
  largest frame-to-frame difference, and `detail` is `landed` (seen to land, or photographed), `fired` (the
  trigger asked for a photo, with no card seen), `shake` (the last photo's picture still),
  `baseline` (the armed stand), `unsettled` (movement that never settled) or `no movement`. After a run it
  grows only while the stopped push is owed its photo. `scripts/score-trace.py summary` prints them in one line: pushes, slow pushes, empty pushes, CLEARED,
  shakes refused and photos. It starts at the first Connect of the page,
  needs no armed motion, and outlives leaving the Capture screen. **Save trace** puts it in the trace file as `dispenser`, on the frame clock;
  an entry from before arming has a negative `t`. With no frames the button reads "dispenser log".
  Cost: memory only, about three entries a card, at most `DEALER_LOG_MAX`, no request and no storage.
  A reload loses it.
- `MOTOR:END`: an empty push (above). Six empty pushes in a row are a stop, not an error.
- `MOTOR:CLEARED`: the push moved no card and the dispenser tries again by itself. Its last word follows.
- `MOTOR:ERROR`, `MOTOR:CARDLEN_SET` or any other reply: the run stops and the link stays up.
- 5 s with no reply, or a lost link: stop, and Connect again. One `finish(reason)` ends every path.

## When it may deal

- Start is enabled only when motion is armed with a baseline and capture is possible: the Capture
  button's own blockers (a box picked, a game loaded and verified, the camera ready, no halt). Otherwise
  the reason shows, e.g. "Pick a box first", "Turn on motion first". With no `navigator.bluetooth`:
  "Needs Chrome on the Mac".
- A Start pressed while the last START awaits its `MOTOR:COMPLETE` or `MOTOR:END` waits for it, or 1 s after Stop. A
  Start pressed while the stopped card has no photo waits for that photo (table above). Every stop cancels a waiting
  Start. While a Start waits, the button is busy with its words kept (`busy="waiting"`), and a press on it takes the
  Start back.
- Stop sends `MOTOR:STOP` after any write in flight. A card already moving still lands.
- Dealing stops when: Capture unmounts; the tab is hidden; capture halts (`halt !== null`); the
  dropped count rises since Start; the camera stops being ready; motion is switched off.
- Nothing persists. Dealing never resumes on its own (D19, arming is an act).

## Screen

- A Start that finds the stand unlike the armed baseline says "Clear the stand, then press Re-baseline." over
  the viewfinder, with a Re-baseline button. A card that lay there when motion was armed is the baseline, so the
  words claim no card: the stand differs once that card is taken off. The line does not hold the Start: after a
  stop in mid-stack the dealt cards lie there too. It goes when the stand reads as it did at arm time, or a
  landing changes what is there. Another stage warning takes its place.
- That line's button is off while the dispenser deals, or a Start waits, and the line says "Check the
  stand. Stop the dispenser first." in place of its sentence, in the same room. A press there could make a dealt
  card the empty picture.
- No line covers a card that lay there at arm time and still lies there at Start: it reads as the empty stand,
  and the machine has no other picture to compare with. A run that brings no card then ends with no photo of it,
  and the status line says "Out of cards after 0. Card on the stand? Pause motion, take it off, resume, then
  start." Motion is paused first: a card taken off while motion is armed is photographed as the empty stand.
- One full-width kit `Button` `size="lg"` under the shutter in `.capture-controls`. Labels:
  "Connect dispenser", "Connecting", "Start dispenser", "Stop dispenser".
- One reserved status line in a kit `Slot`, always present (D313, nothing moves). Lines:
  "Not connected", "Connected", "Dealing, 12 cards", "Stopped after 12 cards", "Out of cards after 12",
  "Lost the dispenser. Check it is on, then connect again.", "No answer. Check it is on and nothing
  else is using it.", "Stopped: a card was not photographed.", "Stopped: no photo came after the last card. Check the tray.", "The dispenser
  reported a fault. Check it, then start again.", "Bluetooth is off. Turn it on, then connect again.",
  "Could not connect. Check it is on, then try again." A canceled chooser says nothing. The line is
  muted small text with two lines reserved.
- While `state` is `dealing`, the Recent rail (`footer.capture-undo`) stays live but draws only the newest `DEALING_RAIL_TILES` (15) and says so in one reserved line. When dealing ends, including a no-photo stop or an error, the rail still draws only the newest 15, and older tiles load in below while the page is idle, in steps of 25 tiles that shrink to 3 as the rail grows (`BACKFILL_TILES`, `backfillStep`), so a long sitting costs the stop no more than a short one, with no animation and no scroll change. A reload that brings back a long sitting draws the same way: the newest 15 first, the rest in idle steps. `aside.capture-last` stays live. Undo and its keys read the live whole-sitting stack, and a tile names its card.
- Tokens only. No hotkey. No storage key.

## Code

- `app/src/dealer.ts`: local Web Bluetooth types (no `@types` package), `createDealer()` (link and
  loop, no React) and `useDealer({halted, dropped, ready, armed})` returning
  `{state, cards, said, waiting, connect, start, stop, sighted, watched, mayPhotograph, photoTaken, photosSaved, log}`. `state` is `idle | connecting | connected | dealing |
  stopped | error`.
- `app/src/motion.ts`: the landing, the shake, and whether the stand differs from the armed one.
- `app/src/CaptureScreen.tsx`: one hook call and the control. No `server.ts` function, no server change.

## Tests

- Unit (`app/tests/unit/`): a fake `navigator.bluetooth` that replays tcg-dealer's recorded sequences
  (paced loop 10 of 10, COMPLETE after 420 ms; empty hopper, 3 then END after 540 ms). One case plays
  every order of the table above, three pushes deep. It rejects any
  write that is not the next expected one, and any payload off the allow list. Synthetic cases,
  labeled so: ERROR, silence, disconnect mid-loop, Stop while a START is pending (Stop is the next
  write, no START after it). Never replay `bad_card_length.json`.
- Browser: like `motion-live.spec.ts`, the same fake through an init script. Arm motion, Connect, Start.
  No box is picked, so the first fire drops and dealing must stop. Also: disabled with its reason in
  Manual; "Needs Chrome" with `navigator.bluetooth` removed. A stop after one empty-stand settle offers
  Re-baseline; a stop with nothing past the lens (the arm-time verdict only) does not, and a later
  arm-time verdict (Re-baseline from the tuning panel, re-arm) clears it.
- Hardware, manual: load 10 cards, compare cards dealt with the HUD's `fires`.

## Deferred

Dock-app Bluetooth (unverified; the owner uses a Chrome tab). Remembering the dispenser across page
loads. A "dealt minus fires over 3" stop. A 200-card cap.
