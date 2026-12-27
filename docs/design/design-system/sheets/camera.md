# Capture and Review: what the new design settles

Read on main 4bf1b311d. 33 points stand, 22 lines are done, 5 are ruled, 3 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| blocks | card line | Both answers lead with the same bold name, and the set, the only difference between $7.72 and $195.21, is small gray text with no set code to match against the card. | When answers share a name and number, lead each with what differs: the set name and the code printed on the card. | app/src/ReviewQueue.tsx `CandidateButton`, `sharedHead` | both |
| slows | act button | The off Capture button is still the largest block of color and reads as a pale live button, though it no longer changes under the mouse. | An off button must look off in all four themes and must not be the strongest color on the screen. | app/src/kit.css `.bn-btn:disabled`; app/src/tokens.css `--bn-disabled`; app/src/CaptureScreen.tsx `capture-shutter` | both |
| slows | exception row | Setup names only the box in small gray text under the faded buttons, while the camera button is in the middle column and Set Hint says Needed far below. | Say what is left to do in one plain place at the Capture button, with Set Hint marked as optional or as needed before matching. | app/src/CaptureScreen.tsx `blockers` and the `capture-block` Setup list | both |
| slows | figure | The two answer prices have no word that says which price they are. | Say which price it is, once, beside the answers. | app/src/ReviewQueue.tsx `CandidateButton` (`review-candidate-price`) | both |
| slows | page order | In a narrow window the counts, photo, place and question stack above the answers, so a window of ordinary height can need a scroll to reach them. | In a half-width window the question and every answer must show beside or with the photo without a scroll. | app/src/ReviewQueue.css `@media (max-width: 899px)` (`--rv-photo-h`) | both |
| slows | page order | A tall gray summary box stands above the question and pushes the card and answers down. | Fold the counts and the paid read into a slim line so that the question starts near the top. | app/src/ReviewBand.tsx `ReviewBand`; app/src/ReviewQueue.css `.review-band`, `--rv-band-h` | both |
| slows | photo | In a narrow window the card is about 165 pixels wide with wide blank space beside it, so the small print cannot be read without the hover zoom. | In a narrow window the card takes the free width and is large enough to read at rest. | app/src/ReviewQueue.css `@media (max-width: 899px)` `--rv-photo-h` | both |
| slows | take block | Review now names the card behind and the card in front, but in its own small pill with small type and no box ruler, unlike the place block on other screens. | Review must show the card's place with the same large pick block as every other screen. | app/src/ReviewQueue.tsx `PositionCaption` and `CaptionOrder` | both |
| slows | take block | The place box on the photo still breaks the back-to-front line, so the front neighbor drops to a second line, in text of several sizes, with an arrow that does not say what it opens. | Show box, section and card on one line, then Back, this card and Front in three fixed places, with a word on what opens the card. | app/src/ReviewQueue.tsx `PositionCaption`, `CaptionOrder`; app/src/ReviewQueue.css `.review-caption-order` | both |
| slows | take block | A card's place is still written several ways, and even these two screens use both a box, section and card form and a box and slot form, which he ruled enough for the count sheets. | Draw the place with one part in one order everywhere, and ask him before the count sheets change from box and slot. | app/src/PositionLabel.tsx `PositionLabel`; app/src/ReviewBandSheet.tsx `CardRow` (place = box name, slot n); app/src/ReviewQueue.tsx `Waiting` | read in code |
| slows | this screen only | A Next tag with the same name and price as answer 1 sits on the current card's photo, on two lines in a narrow window. | Move the next-card preview off the photo, or drop it. | app/src/ReviewQueue.tsx `Card` (`review-next`) | both |
| slows | width | An empty Last Capture frame takes about a third of the width while the left column runs off the bottom. | Give width to what he uses, and keep the empty last photo small until there is one. | app/src/CaptureScreen.css `.capture-shell`, `--cap-last-w` | both |
| slows | words | The word Section names both a picker that reads Locked, with an arrow, and a button further down that starts a new one. | The picker names the section in use, and the button says New Section beside it. | app/src/CaptureScreen.tsx Section `Row` and the `capture-section` Button | both |
| irritates | contrast | The empty part of the progress bar is almost the same color as the page in light and dark. | The empty track is plainly visible in every theme, or the bar goes. | app/src/kit.css `.bn-progress`; app/src/ReviewQueue.css `.review-progress-bar` | both |
| irritates | contrast | In dark, Skip, Search and Close have almost no shape against the page and read as loose words. | A second-rank button has a raised fill or edge that shows in every dark theme. | app/src/kit.css `.bn-btn-quiet` (`--bn-surface-2`) | both |
| irritates | figure | The number 38 shows three times: in the progress line, in Waiting for You and on the list icon. | Say each number once. | app/src/ReviewQueue.tsx `ReviewQueue` page head (progress line, Queue badge); app/src/ReviewBand.tsx | both |
| irritates | figure | Capture shows counts as bare figures with small-letter captions, and Review shows them in a gray box with capital captions. | Both screens draw a count with one part in one style. | app/src/CaptureScreen.tsx `odometer`; app/src/ReviewBand.tsx | both |
| irritates | keyboard and focus | Capture's setup rows still show the key to the left of the name, while other buttons show it after the label, against the written rule. | A shortcut key must sit in one place on every control on every screen. | app/src/CaptureScreen.tsx `Row` (`KeyCaps` drawn before the label) | both |
| irritates | overlay | The red stop banner no longer moves anything, but with the dispenser running, or after Resume, the 'photo not saved' notice is added above the camera and pushes the controls down. | No notice about a failed shot may move the camera or the buttons. | app/src/CaptureScreen.tsx `unsavedPanel` above `capture-shell` | read in code |
| irritates | page order | The chips now keep their room, but the answers still start higher or lower when the reason text above them takes more or fewer lines. | The first answer must start at the same spot on every card. | app/src/ReviewQueue.tsx `Card` (`review-question`, `review-sentence`) | read in code |
| irritates | page order | Until a box is picked the camera, rotation and trigger settings sit below the bottom of the window at 1440 and at 820. | The settings or a one-line summary of them are on the first screen, next to the camera view. | app/src/CaptureScreen.css `.capture-shell`; app/src/CaptureScreen.tsx `capture-card-rig`, `rigOpen` | both |
| irritates | photo | In Carnival Midway the theme's red and gold glow shadows tint the mat around the card photo maroon. | The mat around a card photo is one neutral dark with no colored glow in every theme. | app/src/ReviewQueue.css `.review-photo` (`--bn-shadow-3`) and `.review-well` (`--bn-shadow-2`); app/src/tokens.css carnival-midway | both |
| irritates | row state | The Section picker only says Locked, the Section button is gray with no reason on it, and Clear does not say what it clears. | Each off control says why right there, and Clear names what it clears. | app/src/CaptureScreen.tsx Section `Row`, `capture-section` Button, `capture-clear` Button | both |
| irritates | words | Review still says 'export rows', 'Sorted As' and 'Queue', and Inventory still says 'no import row yet' and 'sidecar'. | Every screen must use his words, such as 'listing' and 'TCGplayer's list', and no inner system names. | app/src/ReviewQueue.tsx `CatalogPanel` and `Facts`; app/src/CardHero.tsx; app/src/BoxOps.tsx delete dialog | read in code |
| irritates | words | The button says Close and the receipt says Closed, but the box it opens still says 'Close without answering' and 'Stand down'. | One word must name this act on the button, in the choice box and on the receipt. | app/src/ReviewQueue.tsx `ClosePanel` | read in code |
| irritates | words | Capture still says the camera is off as 'Off', 'Camera is off' and 'Closed', and says there is no box as 'None' twice plus 'Pick a box before you capture'. | Say once that the camera is off and once that no box is picked, each next to its own control. | app/src/CaptureScreen.tsx `blockers`, viewfinder lamps and foot | both |
| irritates | words | The set hint and trigger notes are still long sentences about exports, fetches and runs, and can still end 'The hint is stored exactly as typed'. | Each note must say in a few words what he can do now. | app/src/CaptureScreen.tsx `hintNoteText` and the Trigger field's note | read in code |
| irritates | words | The four counts do not show how they relate, so Not Looked at Yet 0 seems to clash with 68 cards waiting for a paid look. | Show the counts as steps of one total, or name them so that each plainly counts different cards. | app/src/ReviewBand.tsx `COUNTS` | both |
| irritates | words | The button beside Skip says only Close, and only the box that opens says it means close without answering. | The button's words say what it does and how it differs from Skip. | app/src/ReviewQueue.tsx `Card` (`review-action-close`), `ClosePanel` | both |
| irritates | words | The foot of the camera view shows a box icon and the bare word None. | Say No Box, or show nothing until a box is picked. | app/src/CaptureScreen.tsx `boxSentence`, `capture-stage-foot` | both |
| irritates | words | The reason is said as a short line and then again as a two-line sentence, with a tag between them. | Give the reason once, in one short line. | app/src/ReviewQueue.tsx `Card` (`review-question-sub` and `review-sentence`) | both |
| irritates | words | One camera state reads Off on the chip, off in the view and Closed in Rig, and the button that turns it on says only Camera. | One word for the state and a button with a verb. | app/src/CaptureScreen.tsx `lamp`, `capture-frame-note`, Rig Camera `Row` | both |
| irritates | words | Rarity has a tag on Review and sparkles on Capture, the tag also means Pricing and Set Hint, and the layers mean both Slabs and Game. | Each icon means one thing across the app. | app/src/CaptureScreen.tsx Rarity `Row` (sparkles) and app/src/ReviewQueue.tsx `Claims` (tag); app/src/App.tsx `ROUTES` | both |

## Ruled

- The icon-only head buttons are ruled and show their names on mouse hover; the lone filter funnel on its own row and the count badge covering the list icon are not ruled by these records. (D270 one filter bar (one worded button per page head), D291 runs fold into Review, D288 repeated actions are labeled icons; his own words: yes)
- A zero count keeps the same place and size so that nothing shifts; the record does not say that he picked this. (docs/specs/identify-engine-pick.md sections 8 and 10.4 (four equal columns; a zero is gray, not pressable, same size); his own words: unknown)
- The press that spends is ruled to be the one solid button; its place far from the 68 count is not ruled, and the price it shows is now about one cent, so the reason is weak. (D291 runs fold into Review ('Which press is worded, and which is primary'); identify-engine-pick.md section 8 (one paid press in the band); his own words: no)
- The narrow window has an icon rail on his word, and with a mouse each icon shows its name on hover. (D95 shell rail, palette, sheet; the owner's ruling of September 23 on half-width Chrome (app/src/App.tsx `TABLET_RAIL`); his own words: yes)
- The camera view has its own accent color by design; the record shows that he liked the theme set, not that he picked this cyan. (docs/DESIGN.md (the camera stage is dark in all themes with its own accent); docs/design-refs/h-palettes (Carnival Midway stage accent); his own words: no)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Capture | Camera off | !camera.started | capture-frame-note, stage lamp, Rig Camera Row | 'Off' chip, 'Camera is off', Camera button, 'Closed' |
| Capture | Camera fault or remembered camera missing | cameraFault (camera.missing or camera.error) | capture-frame-note, lamp, blockers | 'Camera fault', Reopen the camera |
| Capture | No camera picked | camera.started && camera.deviceId === null | capture-frame-note | 'Pick a camera', choose under Rig or press V |
| Capture | Camera connecting, no frames yet | !camera.ready | capture-frame-spinner, blockers | 'Waiting for frames.' |
| Capture | Stream below needed size | underTarget | Rig Camera OpenField and Row | Red line about the clean output mode |
| Capture | No box picked (first use) | box === null | Box Row, Setup list, Section Row | 'None', 'Locked', Capture off, 'Pick a box before you capture.' |
| Capture | Game list loading or failed | registry === null, registryNote | blockers, Game OpenField | 'Waiting for the game list' or 'did not load' with a retry |
| Capture | Game has no TCGplayer export | gameEntry.unverified | Setup list | Long sentence in Setup |
| Capture | Box list read failed | boxesFailed | Box OpenField | 'Could not read the box list', Ask again |
| Capture | Picked box not read yet | boxUnread | Section Row | 'Box not read yet', Ask again |
| Capture | Set hint needed, names no set, or set list unreachable | needsHint, hintAlert, hintVerdict | Set Hint Row and OpenField | Orange 'Needed'; does not stop capture |
| Capture | Box name or number offers a new box | boxOffer | Box OpenField | 'New' row with a naming note |
| Capture | Section: default, picked, choose one, pick gone | pickedSection, sectionAsked, pickUndrawn | Section Row | Section n of m, next card |
| Capture | New section: busy, done, refused, renumbered, emptied section removed | sectionBusy, sectionNote | capture-section-note | One or two lines under the button |
| Capture | Kept step for set-aside cards | keptSaid | capture-section-answers | A line with Done |
| Capture | Ask to start a new section | askShown | capture-section-ask | 'Start a new section?' New Section or Not Now |
| Capture | Ready, manual | triggerMode === 'manual', canCapture | mode lamp, shutter | 'Manual', C key on Capture |
| Capture | Motion: no signal, baseline pending, watching, moving, settling, paused | motionDiag, phase, held | modeSaid lamp, presence meter, pause overlay, settle ring | Chip words and a ring |
| Capture | Capture in flight | busy | shutter busy | Spinner on the button |
| Capture | Empty stand read | emptyStand | capture-stage-warn | Red warning with Re-baseline |
| Capture | Cards passed and not photographed or saved | missedNow > 0 | capture-stage-warn is-stacked | Warning with Set aside |
| Capture | Halt: no frame or frame not made into a photo | halt.where === 'camera' | capture-halt | 'Captures stopped', Resume captures |
| Capture | Halt: server answer lost or known refusal | halt.where === 'server', halt.code, haltCodeInfo | capture-halt | Headline, what to do, server words folded |
| Capture | Halt: camera stopped sending video | halt.lost | capture-halt | Reopen the camera, set cards aside |
| Capture | Halt: picked section expired, gone or re-spaced | halt.where === 'section', halt.expired, halt.keepDiv | capture-halt | Keep section or Use the last section |
| Capture | Photo not saved | heldView | unsavedPanel | Retry saving or Reload Page |
| Capture | Unconfirmed capture from before reload | carried > 0 | capture-carried Notice | Capture the same card again; no dismiss |
| Capture | Card already recorded | replayed, last.card.created === false | Notice and two pills | 'Already recorded' said up to three times |
| Capture | Last capture: none, no photo, written, new box | last, lastPhoto, brokenPhoto | capture-last | Empty frame or photo with place and tags |
| Capture | Note: saving, saved, failed, card with no reading | noteBusy, noteSaved, last.game.catalogued | capture-inline form | Line under the note box |
| Capture | Sitting counts: clean, missing, mismatch, matched | runCount, sweepOn | odometer | 'no gaps' or red count |
| Capture | Recent strip: empty, one, hundreds, capped while dealing | undoStack, dealing, hiddenOld | capture-film, UndoCell | Thumbnails; 'Showing the newest' |
| Capture | Recent read failed | readFailed | capture-film-empty | Red line with Ask again |
| Capture | Undo done, partial, refused, built on, move in the way | undoNote | capture-undo-note | Line with Undo Move or Open on Inventory |
| Capture | Remove just this card | removeConfirm, removeBusy | Overlay dialog | Confirm with red Remove |
| Capture | Dispenser: wrong browser, not connected, connecting, ready, dealing, stopped, blocked | dealer.state, dealerReason, pressNote | capture-dealer button and line | Button word and one line |
| Capture | Background Match on, off, unread, unavailable | sweepOn, sweepDown, sweepBusy | SwitchRow | On, Off or Unavailable |
| Capture | Rig folded or open; tuning readout open; clear setup confirm | rigOpen, details, clearOpen | capture-rig-summary, capture-tuning, ConfirmSheet | Disclosures and a confirm |
| Capture | Changed elsewhere | useChangedElsewhere, 'New cards arrived' toast | rail re-read, toast | Strip re-read; press again |
| Review | Loading | rows === null && loading | LoadingCard, pending Stats | Skeletons, 'Reading the queues' |
| Review | Queues failed to read | rows === null && refusal | RefusalNotice in EmptyFrame | 'The queues did not load.', Try Again |
| Review | Nothing waiting, or all answered | everyone.length === 0, tally | Done | 'All caught up.', Price the Answers |
| Review | Filter leaves nothing | reasonFilter, worklist.length === 0 | EmptyState | Show every reason |
| Review | One card left, or many with a queue list | worklist[1], queueOpen | review-next, Waiting | 'Last' or Next tag; side list or drawer |
| Review | Answer many at once | groupOffer, grouping | GroupConfirm | Grid of photos with one press |
| Review | No answer offered, or he searches | entry.candidates.length === 0, looking | CatalogPanel | Search box and rows |
| Review | Search: loading, failed, no price file, no match, more, cut off | lookup, lookupFailed, truncated | CatalogPanel | Skeletons, retry, notice, Show More |
| Review | Retired question, or in both queues | isRetiredReason, row.shadow | Card | Other headline; 'also parked' tag |
| Review | No photo: no place, never stored, moved, failed to load | entry.box, entry.photo, photoAbsent | AbsentPhoto | Sentence in the dark frame |
| Review | Writing or re-reading | busy, loading | Busy, disabled rows | Spinner and 'Writing' |
| Review | Answered, with undo; undo queued or stopped | trayReceipt, queued, receipt.stopped | Tray | Receipt line with Undo |
| Review | Press refused or card changed elsewhere | refusal, STALE_CODES | RefusalNotice | Red notice, Reload the Queue |
| Review | Every card skipped | allSkipped | Tray Notice | Clear skips |
| Review | Close without answering | closing | ClosePanel Modal | Seven reasons with number keys |
| Review | Counts unknown after a failed read | uncounted, sittingUnread, bandUnread, pendingFailure | ReviewBand, UnreadLine, Notice | '?' figures and a retry |
| Review | Free reader: needs setup, down, stopped, matching, locked by a stopped run, set aside | sweep fields | review-band-health | One line with link presses |
| Review | Paid read offered, running, refused | left > 0, spendBusy | ReviewBand button, toasts | 'Read the N Left'; button gone at 0 |
| Review | Count sheet: loading, failed, emptied, count moved | data.failed, cards, moved | BandSheet | Skeleton, Try again, Show it again |
| Review | Price list fetch: busy, fetched, TCGplayer signed out, no answer, too large | lists.busy, failed, expired | PriceLists | Fetch button and notices |
| Review | Re-check: preview, nothing to change, done, refused, price file lost, cards with no list | report, wrote, refused, lost, unread | QueueRefresh | Sheet with notices |
| Review | Past runs, with stuck, running, unlocked or unreadable sends | runsOpen; claims, unreadable, released | RunsContent, SubmissionClaims | Sheet, lock rows, confirm to unlock |

## Shared parts drawn by hand here

- card line: app/src/ReviewQueue.tsx `CandidateButton`, `GroupListing`. Own name, set and number lines; the kit has `CardLine`.
- card line: app/src/ReviewBandSheet.tsx `CardRow`. A third name, set and number line, with 'box, slot n' for the place.
- card line: app/src/ReviewQueue.tsx `Waiting` (review-row). Own list row, own price type ramp and own pills.
- photo: app/src/ReviewBandSheet.css `.rbs-photo`; app/src/CaptureScreen.tsx `UndoFace`; app/src/ReviewQueue.tsx `GroupConfirm`. Three hand-made thumbnails with different sizes and crops; the kit has `CardThumb`.
- photo: app/src/ReviewQueue.tsx `PhotoContent`, `loupeAim`. Own hover loupe; no press to enlarge as Cards to Pull has.
- take block: app/src/ReviewQueue.tsx `CaptionOrder`. Draws the neighbors itself; Inventory and the walk use `PlaceNeighbors`.
- exception row: app/src/CaptureScreen.tsx `capture-halt`, `capture-stage-warn`, `capture-block`, `capture-refused`. Four warning drawings beside the kit `Notice` that the same screen also uses.
- row state: app/src/CaptureScreen.tsx `Row`, `OpenField`, `Opt`. Own picker rows and option list with key caps.
- act button: app/src/CaptureScreen.tsx `SwitchRow`, `Track`. Own switch and own segmented control.
- act button: app/src/ReviewQueue.tsx `GroupConfirm` review-group-confirm. Raw button with kit class names instead of `Button`.
- act button: app/src/ReviewBand.tsx `review-band-named`. Own text press inside the health line.
- overflow: app/src/CaptureScreen.tsx `capture-rig-summary`, `capture-tuning`; app/src/ReviewQueue.tsx `Facts`; app/src/ReviewBandSheet.tsx `rbs-said`. Four ways to fold content away.
- overlay: app/src/ReviewQueue.css `.review-rail` drawer. Own fixed drawer and scrim on the kit layer stack, not the kit `Sheet`.
- overlay: app/src/ReviewQueue.tsx `ClosePanel`. Own menu rows inside the kit dialog.
- figure: app/src/CaptureScreen.tsx `odometer`; app/src/ReviewBand.tsx. Both use `Stat` but wrap, case and box it differently.
- words: app/src/ReviewQueue.tsx `Claims` review-chip. Own chip beside the kit `Pill`.
- this screen only: app/src/ReviewQueue.tsx `Tray`, `SessionList`. Own receipt and undo list beside the kit toast.
- page frame: app/src/CaptureScreen.tsx `capture-frame-note`. Own empty and fault states, not the kit `EmptyState`.
- color role: app/src/CaptureScreen.css `.capture-stage` --vf-* block. Re-points the kit color names by hand for the dark stage.

## Must survive

- The place under the photo: box name, section, card number, Back and Front with neighbor names, and one press to that card in Inventory.
- One plain question and a few large priced answers, each on a number key.
- The hover loupe at real photo pixels.
- Keyboard first: C, S, U, [ ] and the field letters on Capture; 1 to 9, S, L, X, G and Esc on Review.
- Nothing moves unasked: counts, notes, notices and answers land in room that is already held (D313).
- Undo on the answer receipt and on the Recent strip, reaching back over many captures.
- A halt that stops the run, names the cause, says what to do with the card and keeps server words folded.
- The paid read names its card count and cost before the press.
- Search by his own words when no offered answer is right, and Answer all together for one shared reason.
- Close without answering with named reasons.
- The dark camera stage with readable chips in all four themes.
- The box choice is remembered and the settings fold once it is known (D211).
- The ask for a new section after more than 10 cards and a pause; it never presses S itself.
- A count that could not be read shows as unknown, not as zero.

## A test or a look can check

- Review at 1440 and 720: box, section and card are on one line, and no neighbor name or 'Front' wraps.
- Two answers with one name and number each lead with set name and set code.
- Each answer price says which price it is.
- Review says the waiting count once and the reason once.
- Review at 1440x1000: the question, all answers and the whole card show with no scroll.
- Review at 720 wide: the card's printed number can be read by hover or press, with no wide blank beside a small photo.
- Nothing sits on the card photo that repeats an answer.
- In all four themes the photo mat is neutral, with no colored glow.
- Capture with no box: the reason stands at the Capture button.
- In all four themes an off button is not the strongest color and does not change on hover.
- Every gray control says why where it is, and Clear names what it clears.
- The word Section names the picker's value, and the other press says New Section.
- The camera state uses one word, and its button has a verb.
- Capture at 1440x1000 and 720: box, section, Capture, set hint and camera and trigger (or their summary) show with no scroll.
- An empty last capture takes less width than the camera view.
- In every dark theme Skip, Search and Close show a button shape, and the progress track shows.
- Every word on the camera stage reaches 4.5:1 in all four themes.
- Rarity, Set Hint, Game, Pricing and Slabs each have their own icon.
- Capture and Review draw a place and a count with the same shared parts.
- Each key listed under keep still works, and no press or answer moves another control.

## A finger alone

- Skip, Search and Close are 34px only with a mouse; a touch screen already gets 44px, and the close spacing matters for a finger.
- Key letters show on a touch screen; Review and the button keys are already hidden there, the Capture row keys are not.
- A finger cannot enlarge the Review card, because the only zoom follows a moving mouse pointer.

## Unknown


## Done since the reviews

- UX-052: app/src/CaptureScreen.tsx `boxNextText` and `nextCaptureCardNumber`: counts read 'next card N' within the section; 'index' and 'span' are no longer printed.
- UX-191: app/src/ReviewQueue.tsx `PositionCaption` links `#/inventory?box=N&card=<cid>`; app/src/BoxBrowse.tsx reads the card from the address.
- UX-023: app/src/CaptureScreen.tsx: a shot joins `shots` (the Recent strip) only after the server answers; the halt headline says 'check whether that card was recorded'.
- UX-024: app/src/CaptureScreen.tsx `record.sections_detail ?? []`; app/src/server.ts `describeFailure` keeps crash text off the screen.
- UX-030: app/src/CaptureScreen.tsx `capture-onward`: the button now reads 'Review', names no box and opens #/review.
- UX-033: app/src/CaptureScreen.css `@media (max-width: 767px)` sizes the camera to keep the shutter above the tab bar; app/tests/phone.spec.ts 'the shutter clears the phone tab bar on first paint'.
- UX-204: app/src/ReviewQueue.css `.review-tray { position: sticky }` under 767px.
- UX-205: app/src/ReviewQueue.tsx `answer` and `closeCard` always call `remember`; only Undo depends on `canTakeBack` (the list keeps the newest 10, `UNDO_DEPTH`).
- UX-048: app/src/CaptureScreen.tsx draws the title through `Page`, so the 'Capture' heading stays at every width.
- UX-069: app/src/CaptureScreen.css `.capture-open-pinned`: the Box list opens over the page; app/tests/capture-claims.spec.ts UX-069 case.
- UX-076: app/src/CaptureScreen.tsx `HALT_CODE_INFO` gives each known refusal its own headline and next step; app/tests/capture-undo.spec.ts UX-076 case.
- UX-080: app/src/CaptureScreen.tsx: the panel is headed 'Shooting' (seen in the December 25 picture).
- UX-082: app/src/CaptureScreen.tsx: chip, row and menu all say 'Manual'; 'manual:c' is only a hidden `data-trigger` attribute.
- UX-096: app/src/CaptureScreen.tsx `capture-odo-split` now starts with screen-reader text in place of an aria-label.
- UX-256: app/src/ReviewQueue.tsx header reads 'Progress done of total', and total minus done is the Queue badge.
- UX-128: app/src/CaptureScreen.css `.capture-card-run { align-self: stretch }` in the phone block.
- UX-136: app/src/CaptureScreen.css `.capture-shutter:not(:disabled):hover` uses scale, so base.css's 1px press dip lands (the hover scale still outranks the .99 squeeze under a mouse).
- UX-137: app/src/CaptureScreen.css `.capture-row-lg:hover` tints a picked Box row (with no box picked, the stronger `:has(.is-empty)` rule still hides the tint).
- UX-138: app/src/CaptureScreen.tsx `OpenField` focuses the first control; app/tests/capture-claims.spec.ts UX-138 case.
- UX-141: app/src/CaptureScreen.tsx `capture-clear` draws only the 'Clear' button; 'Nothing to clear.' is gone.
- UX-270: app/src/ReviewQueue.tsx has `<strong>Undo</strong>{' '}` before 'reverses', and card names are no longer set in mono.
- camera/A:capture-manual-chip-contrast: app/src/CaptureScreen.css `.capture-stage` now sets the `--bn-pill-ink-*` inks for the dark stage; case 'every chip on the camera stage can be read in the <theme> theme' in app/tests/capture-claims.spec.ts (pull request 1377).
