# Cards to Pull: what the new design settles

Read on main 4bf1b311d. 20 points stand, 6 lines are done, 3 are ruled, 0 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| slows | card line | The heading says '1 of' a card, then each copy has the same Pull button and nothing says they are choices. | The card must say to take that many of these copies, while still showing every copy and choosing none (D279). | app/src/CardLocations.tsx `FulfillerCard` (heading and copies); app/src/Fulfillment.tsx `SaleCell` | both |
| slows | card line | Once the heading scrolls off, a copy shows its place and photo but not its name, condition or number. | The name and finish must stay in view for every copy he can press. | app/src/CardLocations.tsx `FulfillerCard` (`.card-locations-head`); app/src/Fulfillment.css `.ff .card-locations-head` | both |
| slows | exception row | He can press Pull and then 'Mark it sold', but he has no way to say the card is not there. | Each copy must have a quiet 'not here' act that records it and points him to another copy or to help. | app/src/Fulfillment.tsx `SaleCell` | both |
| slows | page order | The boxes come in the order of a hidden number, so their names run in no order he can see. | The boxes must come in an order he can read from their names. | app/src/Fulfillment.tsx `byBox` | both |
| slows | page order | The list shows the first six cards under '105 Left', and the button for the rest and the boxes sit far below every copy. | The top of the screen must say how much of the list is shown and give a short way to the rest and to the boxes. | app/src/Fulfillment.tsx `SHOWN_OWED` and `.ff-browse` | read in code |
| slows | photo | Some photos are cut to the card and others show the whole box slot with black bars, so the card is much smaller. | Every photo must show the card at one size with one framing and no side bars. | server/capture_server.py `_photo_body`; app/src/CardLocations.tsx `CopyPhoto` | both |
| slows | photo | Clicking a photo on the list does nothing, though the single card view opens it bigger. | Every card photo must show that one press opens it bigger. | app/src/CardLocations.tsx `CopyPhoto` (no press handler); app/src/Fulfillment.tsx `.ff-photo-btn` (card view only) | read in code |
| slows | take block | The words say 'Position 6 of 31' for the section, but the mark under them shows the place in the whole box, and nothing says which is which. | The words and the mark must measure the same thing, or each must name what it measures. | app/src/PositionBar.tsx `PositionBar` (marker from the whole box); app/src/position.ts `sentencePartsOf` (words from the section) | both |
| slows | take block | This screen shows the neighbors as a 'Position: A / B' sentence over its own bar, while his other screens draw them another way. | One place block must serve every screen, larger here, with each neighbor tied to Back or Front (the sentence itself is his ruling, so changing it needs his word). | app/src/CardLocations.tsx `FulfillerCard`; app/src/Fulfillment.tsx card view `.ff-where`; app/src/PlaceNeighbors.tsx `PlaceNeighbors` | both |
| slows | take block | One copy fills most of the screen, with a tall photo beside a mostly empty column. | The next few places must be in view together, with each photo still at least 320 px on its short side or one press away. | app/src/Fulfillment.css `.ff .card-locations-copy` (408px photo column) and `.ff .card-locations-photo` | both |
| slows | words | '138 unlocated' does not say what is lost, that it is not part of '105 Left', or what to do (this is still an open pick on his list). | The line must say in plain words how many sold cards cannot be found and what to do next. | app/src/Fulfillment.tsx `Fulfillment` (`.ff-today-warn`) | both |
| irritates | card line | Inside an open box, each row still repeats the box name and the section in large type before the card number. | Say the box once at the top and each section once as a heading, and let each row give only its card number and name. | app/src/Fulfillment.tsx `CardRow` (with `PlaceText`), in the open box list `.ff-box-body` | read in code |
| irritates | card line | Foil is only one more word in a small gray line in the card's heading, and no tile or Pull button shows it. | A foil card must carry its own clear mark beside its name, near the place he presses. | app/src/CardLocations.tsx `FulfillerCard` (about line); app/src/Fulfillment.tsx `.ff-card-about` | both |
| irritates | card line | A card's heading sits about as close to the card above as to its own copies. | Clearly more space must sit above a card's heading than below it. | app/src/Fulfillment.css `.ff-owed-list` and `.ff .card-locations-fulfiller` gaps | seen in a picture |
| irritates | contrast | The empty part of the place bar is barely visible in light and in dark. | The bar's track and edges must reach 3 to 1 against the card in every theme. | app/src/Fulfillment.css `.ff .position-bar-fulfiller .position-bar-segment` | both |
| irritates | page frame | The pinned count and search sit on a flat block whose hard edges cut across the soft glow at the top. | The pinned bar must show no edge until content scrolls under it, or must span the full width. | app/src/Fulfillment.css `.ff-bar` over `.ff-glow` | both |
| irritates | words | The count now restarts at each divider, but one copy still shows "Card 7" in its place and "Position 7 of 31" under it, with a third line that also starts "Position:". | Call the number "Card" everywhere on this screen and say it once for each copy. | app/src/position.ts `sentencePartsOf` (lines 204-206), drawn by app/src/PositionBar.tsx `PositionBar` beside app/src/Fulfillment.tsx `PlaceText` | both |
| irritates | words | With no orders open it still adds "You can still find any card by name.", and above the boxes it still says how many cards and boxes there are and "Tap a box to see what is in it." | Say only "No orders are waiting" and drop the line above the boxes; the September review left this cut to his call. | app/src/Fulfillment.tsx `Fulfillment`, the lines `ff-today-none` and `ff-browse-lede` | read in code |
| irritates | words | A box row says only '697 Cards', and the heading that says what that means has scrolled away. | Each box row must say by itself that the number is what the box holds. | app/src/Fulfillment.tsx `Fulfillment` (`.ff-box-count`) | both |
| irritates | words | This screen says Pull while Orders says 'to pick' and 'Pick' for the same job. | One verb must name this job on every screen. | app/src/Fulfillment.tsx `header` ('Cards to Pull'); app/src/Orders.tsx `HEADLINE_LABELS` ('to pick') | read in code |

## Ruled

- The bare round number is what the record asks for; the heading now says how many to take, and the record never names him as the picker (an older wording called it a taste sign-off). (docs/DESIGN.md, 'Fulfillment (B23), built' (round ordinal badge in place of 'Pick N'); D279 pick a count, show every copy; his own words: unknown)
- He cut the line to 'Position: back / front' and 'Position N of M' came in the same wording pass, so a longer line needs his word, although ruled.md argues the cut lost which side is which. (D260 numbers count within section, 'The neighbor sentence says back and front'; app/src/server.ts comment on `placeParts` (ruling of 2026-09-26); his own words: yes)
- Blue is kept for the press that writes the sale and Pull only reveals it; the comment credits a system review, not him. (docs/DESIGN.md, 'The pull-confirm' (only 'Mark it sold' takes the accent; Pull is solid ink); comment on `.ff-step` in app/src/Fulfillment.css; his own words: no)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| List | First load | cards === null, loadFailed false | Fulfillment (.ff-loading) | 'Getting the cards.', three gray rows, real search |
| List | Card read failed | cards === null && loadFailed | Fulfillment (.ff-empty) | 'The cards did not load. Try again.' and Try Again |
| List | Orders still loading | orders === null && !ordersFailed | Fulfillment (.ff-owed-wait) | One gray card; boxes already shown |
| List | Count not yet known | unknownCount, lastCount | countOf / todayFrame | Last count, a gray block, or '? Left' |
| List | First orders read failed | orders === null && ordersFailed | Fulfillment (.ff-owed-failed) | 'The orders did not load. Press Try Again.' |
| List and card | A later read failed, list may be old | loadFailed or ordersFailed, not dismissed | stale (.ff-notice) | Floating 'These cards may have changed...' with Try Again and X |
| List | No open orders | openOrderKeys.length === 0 | Fulfillment (.ff-today-none) | '0 Left' and 'No orders are waiting...' |
| List | Orders wait but none of their cards is in the boxes | owed.length === 0 | Fulfillment (.ff-today-none data-tone=warn) | 'N orders are waiting... Ask for help finding them.' |
| List | Some owed copies cannot be found | shortfallCount > 0 | Fulfillment (.ff-today-warn) | 'N unlocated' |
| List | One card or many owed | drawn, SHOWN_OWED = 6, allOwed | CardLocations FulfillerCard | Six cards, then 'Show the other N cards' or 'Show fewer cards' |
| List | One card owed by more than one order | item.refs.length >= 2 | Fulfillment (.ff-owed-pick) | 'For N orders' |
| List | Card with no name | group.names empty | FulfillerCard | 'N of a card with no name yet' |
| List | Card kept only for a refusal, no figure owed | wanted undefined | FulfillerCard | Name alone |
| List | A copy sold here since the last count | group.sold_here > 0 and the :last-child hide | FulfillerCard head | Shows 'N copies here, M for sale, counted...', and hides the line that says why |
| List | Photo missing or failed | copy.has_photo, missing | FulfillerCard | A sentence, no frame |
| List | Copy whose place cannot be shown | placeUnread(copy.place) | FulfillerCard (.card-locations-unplaced) | 'Ask for help finding it.', no button |
| List and card | One neighbor, none, or unread neighbors | place.neighbors | placeSentence | 'Previous: X (last in the box)', 'Next: Y (first in the box)', 'N unread cards', or no line |
| List and card | Place in the box not known, or no bar | place.slot, fraction, hasNoBar | PositionBar / sentencePartsOf | 'Where this sits in the box is not known yet' or no bar |
| List, search, card | Ready to pull | faceOf = pull | SaleCell (.ff-step) | Dark Pull button |
| List, search, card | Pulled, ready to sell | faceOf = sell | SaleCell + PullConfirm | 'Pulled.' and blue 'Mark it sold' below |
| List, search, card | Pulled before the orders are known | faceOf = unread or failed | SaleCell (.ff-sale-wait) | 'Getting the orders...' or 'The orders did not load.' with Try Again |
| List, search, card | Sale waits behind another write | waitsOf / queued | PullConfirm + QueuedNote | Queued mark and waiting words |
| List, search, card | Sale failed or not confirmed | trouble.why = unsaved or unconfirmed | SaleCell (.ff-trouble) | Red words with the next press |
| List, search, card | Changed elsewhere since the list was read | PULL_STALE codes | SaleCell / receipt | 'The list has changed...' and back to Pull |
| List, search, card | Refused for good: no longer needed or retired | refused map | SaleCell face refused | 'Put it back where you found it.' |
| All | Sold by somebody else | ALREADY_SOLD / ALREADY_PULLED | receipt sheet, underLines | 'Already sold.' and the card leaves the list |
| All | Press may or may not have saved | unprovenSale / unconfirmedSales | receipt sheet | 'Your press may have saved it...' can join into one long block |
| All | Done: sale saved | newest receipt | sheet (.ff-sheet) | 'Marked sold.', card, place, order, Undo, X; no clock |
| All | Sale that cannot be taken back here | reversible false | sheet | 'Ask for help if it is wrong.', no Undo |
| All | Undo waiting, done or refused | queued, takeUndo | sheet, done rows, QueuedNote | Waiting words, 'Sale undone...', or why it did not come back |
| List | Pulled today and pulled earlier | done sales by day | Fulfillment (.ff-done) | Rows with Undo or a note |
| List | Boxes closed, open, or over 30 cards | openBoxes, SHOWN_PER_BOX | Fulfillment (.ff-box, CardRow) | 'Showing the first 30 of N. Search above to find the rest.' |
| List | No cards for sale at all | cards.length === 0 | Fulfillment (.ff-empty) | 'There is nothing to pull.' |
| List | Cards with no place, left out | unplaced > 0 | Fulfillment (.ff-unplaced) | A sentence at the very foot |
| Search | Searching | loading | Fulfillment (.ff-skel-copy) | 'Looking for that card.' |
| Search | Search failed | failure !== null | Fulfillment | 'The search could not run right now...' |
| Search | No match | found.total === 0 | Fulfillment + DidYouMean | 'No card here has that name.' and a suggestion |
| Search | Card not kept in boxes, or all sold | found.groups empty, pooledAway | Fulfillment | A sentence that there is nothing to pull |
| Search | One copy or many | copiesInWalkOrder first and rest, openMore | CardLocations + .ff-more | First copy in full, then 'N more copies of this card' with box names |
| Card view | One card opened from a box, with or without an order | chosenKey, chosen.order, lateKey | Fulfillment (.ff-card, OrderEyebrow) | Ship-to or 'For buyer' line, photo, place, Pull, 'Back to the cards' |
| Card view | Photo loading, missing or failed | photoReady, photoMissing | Fulfillment (.ff-photo-skel, .ff-empty-well) | Gray shimmer or a sentence in a well |
| Big photo | Photo enlarged | zoom | bigPhoto (.ff-zoom) | Full screen, 'Tap anywhere to go back.' |
| Keys sheet | Shortcuts open | showKeys ('?') | keysSheet (kit Modal) | Esc, ?, U |
| All | Back after a reload | readSitting (restored hand and sales) | Fulfillment | Undo list and card in hand come back, page scrolls to it |
| All | Server gone or a newer build served | App chrome = false | nothing | No offline banner and no Reload offer on this screen |
| All | Signed out | none found in these files | nothing | No such state is drawn |

## Shared parts drawn by hand here

- take block: app/src/CardLocations.tsx `FulfillerCard` and app/src/Fulfillment.tsx `.ff-where`. Two hand-built place blocks: the list adds a full stop to the neighbor line by CSS; the card view has a 'Where to find it' label and a box-label sentence. The list's CSS box-label rule no longer matches anything.
- card line: app/src/Fulfillment.tsx `PlaceText`; app/src/CardLocations.tsx `PlaceWords`; app/src/PositionLabel.tsx `PositionLabel`. Three drawings of one place label; the first two are this screen's own and the third is barred from it by record.
- act button: app/src/Fulfillment.css `.ff-step` (Pull). Hand-made 64px ink button, beside PullConfirm's blue 64px button for the next step.
- act button: app/src/Fulfillment.css `.ff-quiet`, `.ff-back`, `.ff-clear`, `.ff-notice-x`, `.ff-receipt-dismiss`, `.ff-box-head`, `.ff-more-head`. Screen-made buttons, not the kit Button.
- act button: app/src/Fulfillment.css `.fulfillment .bn-btn.ff-undo`, `.ff-done-undo`. Kit Buttons with border, shadow, size and hover overridden; the two Undos also differ from each other.
- photo: app/src/CardLocations.tsx `CopyPhoto`; app/src/Fulfillment.tsx `.ff-photo-btn` and `.ff-zoom`. List photo cannot open; card view photo opens in this screen's own full-screen viewer.
- overlay: app/src/Fulfillment.tsx `sheet` (.ff-sheet) and `bigPhoto`. Own receipt sheet instead of the kit toast, and own lightbox; only the keys sheet uses the kit Modal, with its own key caps.
- exception row: app/src/Fulfillment.tsx `.ff-notice`, `.ff-trouble`, `.ff-today-warn`, `.ff-empty`, `.ff-empty-well`. Five screen-made ways to tell a problem or an empty state.
- words: app/src/CardLocations.tsx `FulfillerCard` and app/src/Fulfillment.tsx card view (missing photo). The same sentence says 'in the place below' on one and 'in the place shown here' on the other; the list's fallback press says 'Mark Sold' where the screen says 'Mark it sold'.
- chart: app/src/Fulfillment.css `.ff .position-bar-fulfiller`. The shared position bar re-skinned here: round pieces, thick pin, Back and Front under it, no section ruler.
- figure: app/src/Fulfillment.tsx `countOf` (.ff-count). Own large count that sizes itself to its track.
- motion: app/src/Fulfillment.css `.ff-skel`, `.ff-ghost`. Own loading shapes and unseen space holders.
- page frame: app/src/Fulfillment.tsx `header`; `Page header={false} width={false}`. Own heading, column width, glow and pinned bar.

## Must survive

- The place (box name, section, card) is the largest text on a copy, at least 32 px with even-width figures.
- One big Pull button in the same spot on every copy.
- Two presses to sell: 'Mark it sold' appears below Pull and never under the second tap.
- The count 'N Left' and the search stay pinned while he scrolls.
- Each card says how many to take ('N of' the name) and shows every copy without choosing one.
- His real photo of the card beside its place.
- Back and Front ends and the two neighbor names for every located copy.
- Undo with no clock, on the receipt and on the Pulled today rows, and U on the keyboard.
- A failed read is never drawn as empty, and 'nothing is waiting' never shows while an order is open.
- Every failure says what happened and what to press, or to ask for help.
- A press moves nothing on the screen.
- Plain words only: no prices, no system words, no road to settings or import.
- Body text at least 20 px at 7 to 1 contrast, and big targets.
- Ship-to name and order number on a card opened alone.

## A test or a look can check

- At 1440 x 900, at least two places to pull are in view together without scrolling.
- On every copy he can press, the card's name and finish are in view, also after scrolling.
- A foil card has a mark that a non-foil card does not have.
- The heading gives the number to take, and the copies read as choices for that number.
- The position words and the position mark agree, or each names what it measures.
- Each neighbor can be told as the Back one or the Front one.
- Every card photo shows the card at one size with no side bars, at least 320 px on its short side when shown large.
- One click on any card photo opens it bigger, and Escape closes it.
- Each copy has an act to say the card is not there.
- The line for cards that cannot be found says how many and what to do next.
- The first view says how many cards the list shows and gives a way to the rest and to the boxes.
- Boxes are listed in name order, and each row says what its number counts.
- There is clearly more space above a card's heading than below it.
- The pinned bar shows no hard edge at the top of the page at 1440 and 820.
- The bar's track reaches 3 to 1 against its card in light, dark and both color themes.
- The second press of a double-click on Pull does not sell the card.
- With the orders read failed, the screen shows no all-done message and gives Try Again.
- Every control is at least 40 px (D117; today's test holds 44 px and 12 px apart), with no sideways scroll at 820.
- No price, listing count, system word or link to an owner screen appears.
- One verb, the same as on Orders, names taking a card.

## A finger alone


## Unknown


## Done since the reviews

- UX-001: app/src/Fulfillment.tsx `owedFrom` builds the list from the walk plan, and the "No orders are waiting" line draws only when `openOrderKeys.length === 0`; otherwise it warns with the missing count. Commit 15a2023ec, merge 943a962b1; app/tests/fulfillment.spec.ts. D279 still says NOT BUILT, which is out of date.
- UX-013: app/src/Fulfillment.tsx `GONE` (sold, retired, moved), used by `forSale` for the box lists and by `stillOwed` for the owed cards. Commit 15a2023ec, merge 943a962b1.
- UX-049: app/src/Fulfillment.tsx now has two different lines: "The search could not run right now. Clear it to look through a box instead." and "No card here has that name. Check the spelling." Cases at app/tests/fulfillment.spec.ts.
- UX-055: app/src/Fulfillment.tsx `SearchField` placeholder is now "Card name or number…"; it shows whole in the December 25 picture at 820 (review/press/slot-27/look-fulfiller-1-820-light.png). 390 was not viewed.
- UX-101: app/src/App.tsx `FULFILLMENT_KEYS` has no "/" row, and app/src/Fulfillment.tsx `useScreenKeys` opens the key list on "?". Case at app/tests/fulfillment.spec.ts.
- UX-229: app/src/Fulfillment.css `.ff-place-part` and app/src/CardLocations.css `.card-locations-place-part` keep each part of the place on one line (a long box name alone may still wrap).
