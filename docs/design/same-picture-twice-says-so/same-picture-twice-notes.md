# The same picture twice

Mockup: `same-picture-twice.html`. Designer kind: informed. Sample figures only.

It opens from disk. The hash picks what shows: `s=` the state, `t=` the theme (`light`, `dark`,
`abyssal-bloom`, `carnival-midway`), `view=compare` (today beside new, the default) or
`view=screen` with `v=new|today` (the whole screen). `#chk=1` prints which controls move between
the screen before the press and the new state, and the height of the dispenser line.

States: `manual`, `motion`, `other-card`, `next`.

The page carries the style sheets of `app/src/`, so its classes and tokens are the screen's own.
Its markup follows `app/src/CaptureScreen.tsx` by hand. It is not a render of the app. The card
pictures are drawn shapes.

`#chk=1`: no state moves a control at 1440, 1280 or 820 wide, and the dispenser line stays two
lines. The rail is at its narrowest at 1280. The line is 248px there, so longer words do not fit.

## Today, read from the code

`store/master.py` `Inventory`'s `allocate_capture` accepts the second picture, and the unique index on `cid`
refuses the write. `server/capture_server.py` answers 500 `server_error`. The screen holds the
photo as unsaved (`app/src/CaptureScreen.tsx` `doCapture`, `HALT_CODE_INFO`). `Retry saving` sends
the same bytes, so it fails each time. Capture and Section stay off. Only a reload moves on, and it
drops the photo. A sold card keeps its record, so its picture does the same. An undone or removed
card has no record, so its picture saves. These were read from the code, not run.

## Choices

No item changes a ruling, so no item asks the owner. The builder adds the behavior to
`docs/specs/capture-app.md` section 5.5. The words meet `app/tests/canvasCamera.ts`
`SAME_PICTURE_SAID` and `SAME_PICTURE_NEVER`.

1. **A refusal, not a stop.** No halt, no held photo, no `Retry saving`. The capture id is settled
   and the press is marked not recorded, as the section refusal path of `doCapture` does. A save
   waiting behind it is sent.
   Gain: the next card goes on at once. Loss: the words are smaller than a banner. Pick: this.
2. **Manual: the line under the dispenser button** (`pressNote`, kind `next`). Section 5.5 already
   answers a press that takes no photo there. It stands until the next photo, or until a photo is
   held. A second press on a stopped camera shows the busy button, then the line again.
   Gain: nothing moves. Loss: two lines of room, so no card number and no "what to press". Capture
   stays on, directly above.
3. **Two lines of words, by what matched.**
   - The newest card on screen (`last`): "No card saved: same picture as the last card. The camera
     may have stopped."
   - Any other card (older, sold, retired, another box), or an answer that does not name the card:
     "No card saved: same picture as another card. The camera may have stopped."

   "The last card" alone would be false for an older match. Gain: both lines are true and fit.
   Loss: the person is not told which other card. The action is the same: check the camera. To
   pick the first line, the refusal must carry the matched card's box and index.
4. **Motion: the viewfinder warning** (`.capture-stage-warn`). Count the fire in `declined`, not in
   `swallowed`, so it joins `missedNow` and `Set aside` clears it. With such a fire in the count,
   the first sentence reads "passed with no new photo", then `feedAgain` whole, then the cause:
   "1 card passed with no new photo. Set it aside and feed it again. The camera may have stopped:
   it sent the same picture as the last card." With more than one card, or a match that is not the
   last card, it ends "it sent the same picture twice." The cause goes last, so "it" in "Set it
   aside" still means the card.
   Gain: a feeder operator sees it at the stage. Loss: it covers the top of the picture until the
   press.
5. **The dispenser stops with the line it has for a card with no photo**, "Stopped: a card was not
   photographed." (`app/src/dealer.ts` `SAID_DROPPED`). Today's stop for a failed save,
   `SAID_NOT_SAVED`, says a photo was not saved, and nothing is waiting to be saved. `photoTaken`
   must not retry this refusal as a failed save, or must end on this line after the retry. The
   retry writes nothing.
6. **The count does not move.** Odometer, next card, `Recent`, `Last capture` and its `Written`
   mark stay as they were. There is no flash.
7. **`Retry saving` drops such a photo.** A photo held after a failed send can meet this refusal on
   `retrySaving`. Take it out of the held list, take down the stop that was up for it, and say the
   line in item 3. A retry of a capture that did land still answers with its card, because the
   route looks up `capture_id` first.

## Critique

`⚠️ DEGRADED: single-context (no sub-agent tool in this lane)`. The design review ran first, then
`impeccable detect`. No browser overlay ran: the mockup is read from `shoot` renders.

- Fixed: in the motion warning, "Set it aside" followed the camera sentence and read as "set the
  camera aside" (item 4).
- Fixed: the first manual words ran to three lines at 1280 and at 820, and moved `Section`.
- Fixed: the mockup's sidebar name was cut at 820.
- Detector, 2 hits, both false: Inter is the repo's UI face, and `bn-shimmer` is the kit's loading
  skeleton, which no state here draws.
- Scores for the new states, from one reader: status 3, plain words 4, control 3, consistency 4,
  error prevention 2, recognition 3, flexibility 3, minimal 4, recovery 3, help 2. Total 31/40.

## Seen and left

- The `Live` lamp stays on while the picture is frozen: it reads the camera track, not the frames.
- No control on this screen reopens a camera that is open and frozen. The camera list under `Rig`
  and a reload are the ways. Nothing is held, so a reload loses nothing.
- Add a Photo, Replace and the picture import are not drawn: none of them is a Capture state.
