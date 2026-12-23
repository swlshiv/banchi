# Capture never loses a card

Mockup: `never-loses-a-card.html`. Designer kind: informed. Sample figures only.

It opens from disk. The hash picks what shows: `s=` the state, `t=` the theme (`light`, `dark`,
`abyssal-bloom`, `carnival-midway`), `view=compare` (today beside new, the default) or
`view=screen` with `v=new|today` (the whole screen). `#chk=1` prints the box of each control
before and after each state.

States: `camera-lost`, `press-camera-off`, `press-saving`, `press-motion`, `section-count`,
`head-unread`, `leave-held`, `leave-saving`, `leave-reload`, `product`, `product-open`.

The page carries the style sheets of `app/src/`, so its classes and tokens are the screen's own.
Its markup follows `app/src/CaptureScreen.tsx` by hand. It is not a render of the app.

`#chk=1` at 1440 and at 820: none of the nine states other than the two product ones moves
Capture, Section, Review, Recent, Stack, Rig, the viewfinder or Last capture. The dispenser line
stays two lines. The product states were checked by eye only.

No item below changes a spec or a ruling, so no item asks the owner.

## The lost camera

1. **A lost camera in motion mode raises the halt** (`camera-lost`). When the video track ends or
   mutes while motion is armed, `.capture-halt` comes up. Today only the viewfinder and Setup say
   it, and nobody at a feeder reads them. Manual mode keeps today's words.
   Headline: "Captures stopped — the camera stopped sending video." Then: "Check the Cam Link
   cable and that the camera is awake, then reopen the camera."
   Gain: the feeder operator is stopped. Loss: one more halt. Pick: the halt
   (`docs/specs/capture-app.md` section 6.2 already says a dead track halts).
2. **It names the last card recorded.** "Set aside any card you fed after the last one recorded:"
   and `PositionLabel` with `flow="run"`. With nothing recorded: "Nothing is recorded yet. Set
   aside every card you fed." It does not say the card at the lens was missed, because the track
   can end between two cards. Gain: the person knows where to restart. Loss: a longer halt.
3. **Two stacked buttons: "Reopen the camera" and "Resume captures".** They sit in
   `.bn-actions-stack`, the way the section halt draws its two. Reopen is primary and runs
   `camera.retry`. Resume is off until `camera.ready`, and the message describes it
   (`aria-describedby`). When the video is back, Resume becomes the primary one. The halt's focus
   goes to Reopen, and moves to Resume when the video is back. Gain: nobody resumes onto a dead camera. Loss: if `camera.ready` never
   returns, the way on is Reopen, the camera list under Rig, or a reload.
4. **No "What the server said" on this halt.** The server said nothing. The position line reads
   the newest recorded card live, so a save that lands after the halt moves it on. The viewfinder
   keeps today's fault panel and its own "Reopen the camera" under the halt.
5. **No Setup block while this halt is up.** The halt already says it, and the block would push
   Section and Review down. Keep the reason as screen-reader text, as `capture-shutter-why` does.
6. **The frame-grab halt stays as it is** ("no frame came from the camera"). Both have
   `where: 'camera'`, so the builder needs one more fact to tell them apart.

## A press that was not taken

7. **The answer goes in the dispenser line** (`.capture-dealer-said`, `shutterNote` in
   `CaptureScreen`). It already answers a refused press and already holds two lines. It gets the
   screen's `.capture-refused` look and an alert icon.
   Gain: nothing moves. Loss: it sits one button below Capture, and it covers the dispenser's own
   line while it stands.
8. **Words.**
   - Camera off: "No photo taken: the camera is off. Turn it on, then press Capture."
   - Still saving: "No photo taken: the last one was still saving. Press Capture again."
   - Camera open with no video (not drawn): "No photo taken: the camera is not sending video.
     Reopen it, then press Capture."
   The words name the button, because a touch screen draws no C key cap.
   A press with no box, a halt, a held photo or no game has its words on screen already. It gets
   no second line.
   Put `role="status"` on the line itself, which is always drawn. A live region that arrives with
   its words may not be read out. The newest-card words (item 13) need the same.
9. **It stays until it stops being true, not for 4 seconds.** The camera words go when the camera
   is ready. The saving words go at the next photo. The dealing note keeps its 4 seconds.
   This is not the standing "Open the camera first" line that the spec removes: it shows only
   after a press.
10. **Swallowed motion fires get a stage warning** (`press-motion`), in `.capture-stage-warn` with
    a "Set aside" press, like the stall warning: "2 cards passed while no photo could be
    taken. Set them aside and feed them again." With one card: "1 card passed while no photo
    could be taken. Set it aside and feed it again."
    "Passed" is the word the section halt already uses, and the word the red case in
    `app/tests/dispenser.spec.ts` looks for.
    The count is the drops in `swallowed` other than `halted`, plus unacknowledged stalls. Draw
    one warning at a time, because each sits at the same place. With stalls only, keep today's
    words. With both: "3 cards were not photographed. Set them aside and feed them again."
    Gain: the card is named while it is still on the table. Loss: it covers the top of the
    viewfinder until pressed.
11. **The warning's button must not shrink:** `.capture-stage-warn > .bn-btn { flex: none; }`.
    At 820 the button's words spill out without it. The stall warning uses the same box.
12. **The section stop counts the cards too** (`section-count`). Count the fire that trips the
    stop in `swallowed.halted`, and show the generic halt's count line on the section halt. Make
    that one line agree with its number on both halts: "1 card may have passed … Set it aside and
    re-feed it after you resume."

## The newest card that cannot be read

13. **Recent says so and offers "Ask again"** (`head-unread`). Today the failed read in
    `CaptureScreen` draws "Your latest captures show up here, ready to undo.", which is false.
    New: "Could not read the newest card, so U cannot undo it." "Ask again" reads again. The
    words go when a read succeeds or the box changes.
14. **The empty strip holds room for both** (`.capture-film-empty`, the rule is in the mockup's
    second style block). Gain: the failure moves no panel. Loss: the empty strip is taller than
    today at rest: two text lines, or the small button's height on touch.

## Leaving with a photo not yet saved

15. **Use the one leave guard** (`app/src/useLeaveWarning.ts`), active while `busy` or a photo is
    held. It takes an optional sentence, which `confirmLeave` asks. Pricing and Orders keep the
    default, "What you typed here is not saved yet.", which is wrong for a photo.
    A `ConfirmSheet` is not used: the router needs an answer at once.
    - Held: "Leave this screen? A photo is not confirmed saved. Stay and press Retry saving, or
      capture that same card again when you come back."
    - Saving: "Leave this screen? A photo is still saving. Stay a moment until it is saved."
    "Not confirmed saved" is exact: a lost reply can follow a write. "Capture that same card
    again" is what the carried notice already asks, and it is safe: `captureIdRef` takes the stored
    capture id back, so a card the store already has is not recorded twice. With more than one held
    photo (not drawn), use the carried notice's plural: "2 photos are not confirmed saved ...
    capture the same 2 cards again, in the order they were taken."
    Gain: the photo cannot vanish in silence. Loss: in motion mode each capture saves for a
    moment, so a screen change in that moment asks.
16. **Reload or close shows the browser's own box** (`leave-reload`). Its words are fixed. The
    mockup's box is a likeness of it.
17. **The divider's undo survives a reload.** Keep `pendingDividerRef` in `sessionStorage` and add
    the key to the storage roster in `.claude/rules/app.md`. Nothing on screen changes, so nothing
    is drawn.

## The product claim

18. **P works only in the product game, and a game change drops the claim.** A stored claim for
    another game is dropped at restore. No row and no claim is what the Pokémon stack shows today,
    so nothing is drawn.
19. **The open list ends in "None"** (`product-open`). It takes the next option key, so the keys
    of the products do not change. Picking the claimed product again still clears it. A mouse pick
    closes the list, as a key pick does.
    Gain: the way to clear is a row you can read. Loss: one more row.
20. **The note under the list:** "The sealed product this stack came from. With None, a code is
    counted on the Codes screen but cannot be listed for sale."
21. **No product pill on Last capture.** The closed row shows the claim (`product`).

## Critique

`⚠️ DEGRADED: single-context (no sub-agent tool in this lane)`. The design review ran first, then
`impeccable detect`. No browser overlay ran: the mockup is read from `shoot` renders.

- Fixed: at 820 the warning's "Set aside" spilled out of its button (item 11).
- Fixed: two product and press captions and words did not match these notes.
- Added for the builder: the live regions (item 8), the focus move (item 3), the live position
  line (item 4).
- Detector, 2 hits, both false: Inter is the repo's UI face, and `bn-shimmer` is the kit's
  loading skeleton, which no state here draws.
- Scores for the new states, from one reader: status 3, plain words 4, control 3, consistency 3,
  error prevention 3, recognition 3, flexibility 3, minimal 3, recovery 4, help 3. Total 32/40.

## Seen and left

- The held-photo notice and the Setup block push the page down today. `#chk=1` compares the leave
  states with the held screen, so it does not count that shift as theirs.
- A second press of C while the words stand gives no new sign.
- The box name in the split line and in the held notice (new side) is this lane's text fix.
  Nothing else about them changes.
- An in-app leave brings back the notice "Unconfirmed capture from before reload", though nothing
  reloaded (`carried` in `CaptureScreen`). Its title could drop "from before reload".
- A stored photo that cannot be read still draws a broken image in Last capture.
- Not drawn, though red cases in `app/tests/` expect words for them: that
  stored photo (the words "no photo"), a sitting that cannot be read (the strip's line and "Ask
  again", as item 13), and a camera that did not open. The design task's list of states does not
  name them.
