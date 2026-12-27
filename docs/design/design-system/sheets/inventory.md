# Inventory: what the new design settles

Read on main 4bf1b311d. 37 points stand, 29 lines are done, 8 are ruled, 4 rest on a finger alone, 1 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| slows | act button | The only sign that he can go to another copy's place is a small gray arrow with no word. | A copy that can be opened looks pressable at rest. | app/src/CardLocations.tsx `OwnerRows` (`.card-locations-goto-icon`) | both |
| slows | act button | Mark Sold, which is wordless by his choice, rests as a pale tint that reads as off. | Mark Sold stays one wide wordless press and clearly looks ready to press. | app/src/CardLocations.css `.card-locations-sell.bn-icon-btn` | both |
| slows | card line | Details and Wrong Card? name no box, section or card number, so he cannot tell which copy they act on. | The details and the fix name the copy they act on, or sit beside it. | app/src/CardHero.tsx `CardDetailsSection`, `ListingCorrection` | both |
| slows | chart | Map rows hide sections past the right edge with no count, and one row can look complete. | A row shows all its sections, or says how many are off screen. | app/src/BoxShelf.css `.shelf-box-body`; app/src/BoxShelf.tsx `BoxRow` | both |
| slows | chart | Back and Front are written only above the first Map row and scroll away with it. | Which end is Back is visible wherever he is on the Map. | app/src/BoxShelf.tsx `BoxShelf` (`.shelf-edges`) | both |
| slows | contrast | The box's section strip is nearly invisible in dark and faint in light, and the empty Cap marks are faint. | Strips and empty marks stand clearly off their ground in every theme. | app/src/BoxOps.css `.boxops-span` | both |
| slows | figure | A live count read weeks ago is as big and dark as a fresh one, with only an amber dot and small age text. | An old count looks old on the number itself. | app/src/CardHero.tsx `HeroLead` | both |
| slows | figure | Each box row still has a bar and a second number with no label, beside the labeled on hand count. | A box row shows only counts that say what they count, and any bar has a stated scale. | app/src/BoxBrowse.tsx `BoxBrowse` rail (`.browse-boxcell-bar`, `.browse-boxcell-count`) | both |
| slows | overlay | Wrong card? sits at the very bottom of the card page, and its panel opens there without the page moving to show it. | A panel that he opens is fully in view the moment it opens. | app/src/CardHero.tsx `ListingCorrection` `openPanel` | read in code |
| slows | page frame | On his Mac window only two or three of 9 or 13 copies show, with a faint fade and no count of the rest. | Every copy shows, or the screen says how many are shown of how many. | app/src/CardLocations.css `.card-locations-owner .card-locations-rows`; app/src/BoxBrowse.css `.browse-band` | both |
| slows | page frame | In a narrow window, once he scrolls into the copies, no card name or photo is on screen. | The card's name stays in view beside every Mark Sold, Retire and Move. | app/src/BoxBrowse.css `.browse-band`, `.browse-map` | both |
| slows | page order | The List puts the most recent box first, but the Map keeps its own order, and neither says which. | Every list of boxes uses one order. | app/src/BoxShelf.tsx `baseWorking`; app/src/BoxBrowse.tsx `order` | both |
| slows | page order | Wrong Card? still sits at the bottom of Details, after every copy. | The fix for a wrong reading sits beside the photo. | app/src/CardHero.tsx `CardDetailsSection` | both |
| slows | row state | With sections folded, no section row shows that it holds the card on screen. | The folded section that holds the shown card is marked. | app/src/BoxBrowse.tsx `BoxBrowse` (`.browse-sectfold` rows) | both |
| slows | take block | The position line is still drawn through the number of the current section, so some numbers cannot be read. | The current section number is always whole, with the position mark beside it or under it. | app/src/PositionBar.tsx `boxMarker`; app/src/PositionBar.css `.position-bar-here > .position-bar-marker` | both |
| slows | take block | The section numbers and ruler numbers that he counts by are still 10 px. | The numbers he uses to find a card can be read at arm's length. | app/src/PositionBar.css `.position-bar-segment-num`, `.position-bar-tick-num` | both |
| slows | take block | In a narrow window, picking a card in the list leaves its own copy wherever it falls in the run of copies, often far down. | The copy that matches the chosen card is on screen first, however he got to it. | app/src/Inventory.tsx `InventoryWalk` (the `showRow` effect, `pressRow`) | both |
| slows | take block | Each copy is still about 250 px tall, with an empty line held above its buttons, so few fit. | A copy is compact, with no empty band, so four or five fit on a screen. | app/src/Inventory.css `.inventory-copies .card-locations-state:empty`; app/src/CardLocations.css `.card-locations-row` | both |
| slows | this screen only | When he jumps to a card, the section list starts at that card, so the cards behind it are out of sight. | The chosen card shows with a few cards behind it and in front of it. | app/src/BoxBrowse.tsx `bringInto` (mode 'start') and `.browse-secthead` | both |
| slows | words | Fixing a card is still called Wrong card?, Correct the listing, Correct, Correct Claims and Claims, and nothing says which one fixes a wrong reading. | Two fixes, each with one name that says what it changes. | app/src/CardHero.tsx `ListingCorrection`, app/src/BoxBrowse.tsx `CardOps`, app/src/BoxOps.tsx `BoxOps` | both |
| slows | words | Details can still say Finish 'none recorded' beside Condition 'Near Mint Foil', while the top says Foil. | The screen says one finish, or says plainly which one he claimed and which one the listing holds. | app/src/CardHero.tsx `factGroupsOf` | both |
| irritates | act button | A bare arrow like Back still sits by the search, and the search box names only boxes, not cards. | The button that hides the box list looks like that and nothing else, and the search says it finds cards. | app/src/BoxBrowse.tsx `BoxBrowse` (`FilterBar` `beside`, `search.placeholder`) | both |
| irritates | card line | A search result does not mark what matched, so a hit on a SKU, set or note shows no reason to be in the list. | Mark the matched words, and name the matched field when the row does not show it. | app/src/BoxBrowse.tsx `BoxBrowse` walk row `.browse-row-name` | read in code |
| irritates | chart | Two Map rows are much taller than the rest for no visible reason, and section widths barely follow card counts. | All sections have one height, and their widths either clearly follow the count or are all equal. | app/src/BoxShelf.css `.shelf-block`; app/src/BoxShelf.tsx `blockStyle` | both |
| irritates | contrast | In dark the section strip under the box name almost disappears, and in light it is faint, though the big ruler on each copy now has outlines. | Every section piece and the marked spot stand out clearly in light and in dark. | app/src/BoxOps.css `.boxops-span` (drawn by app/src/BoxOps.tsx `BoxIdentity`) | both |
| irritates | contrast | The card's Actions button is still three tiny pale dots that he can miss. | The Actions button is as clear as the buttons around it. | app/src/kit/Icon.tsx `more`; app/src/BoxBrowse.tsx `CardOps` | both |
| irritates | overlay | Inventory confirms a change in a corner pop-up, and Review confirms it in a bar under the answers. | One kind of receipt, in the same place with the same Undo, for every change to a card. | app/src/Inventory.tsx `remember` (corner toast) and app/src/ReviewQueue.tsx `.review-receipt` | read in code |
| irritates | page frame | The box sort goes back to Most recent on every reload, and In stock only is kept on this Mac, not in the page address like the search and the filters. | Every way of narrowing or sorting the list comes back after a reload, Back or a saved link. | app/src/BoxBrowse.tsx `BoxBrowse` (the box sort held in `useState`) and app/src/Inventory.tsx `storedHideSold` | read in code |
| irritates | row state | In List, Map, Sets the chosen one has a fill that barely differs from the rest, in small type. | The chosen view is plainly filled and easy to read. | app/src/BoxShelf.tsx `ShelfSwitch` | seen in a picture |
| irritates | take block | On the ruler the last tick number still stacks on the end number (70 over 72), and the end number is fainter. | No ruler number sits on or against another, and the end number is as clear as the rest. | app/src/position.ts `rulerTicksOf`; app/src/PositionBar.tsx `PositionBar` | both |
| irritates | take block | Long names still break the neighbor line in two, so the back and front names lose their fixed places. | The back name and the front name keep fixed left and right places, and long names fit inside their own side. | app/src/PlaceNeighbors.css `.nb` | read in code |
| irritates | words | Inventory no longer prints machine codes, but Review's Close box still prints words like wasted_position, and a waiting row shows its code on hover. | Show only plain words, and keep any code behind a details fold. | app/src/ReviewQueue.tsx `CLOSE_CHOICES` drawn as `.review-code`, and `.review-row-reason` title | read in code |
| irritates | words | The same reason reads Removed on Inventory and Pulled on Review, with other sentences, and Review has no Master set. | One list of reasons, with one name and one sentence each, on both screens. | app/src/ReviewQueue.tsx `CLOSE_CHOICES` against app/src/cardState.ts `RETIRE_REASONS` | read in code |
| irritates | words | Details, open by default, repeats the name, number, game, set, finish, rarity, price and live count that the top of the card already shows. | Say each fact about a card once on the page. | app/src/CardHero.tsx `factGroupsOf` and `CardDetailsSection` | both |
| irritates | words | Correct Claims still explains every field and says the ladder infers the finish, and Review's re-check box still opens with a long account of how it works, while the Remove box is now short. | One sentence on what will happen, then the choice. | app/src/BoxOps.tsx `ClaimEditor` and app/src/ReviewQueue.tsx re-check sheet (`.review-recheck-says`) | read in code |
| irritates | words | The card counts Captured, Hidden, Sent, On Hand, Live and Cap, the box counts other words, and the meaning is hover text or nothing. | Card and box use one small set of count words that read without hover. | app/src/CardHero.tsx `CardHeroHead`, `HeroLead`; app/src/BoxOps.tsx `BoxIdentity` | both |
| irritates | words | A raw run code shows in Details, which opens by itself. | System codes stay shut until he asks for them. | app/src/CardHero.tsx `factGroupsOf` (Run), `CardDetailsSection` | both |

## Ruled

- A live count read in the last three days still has a still red dot, as the card spec says, while an unread count is now a plain dash and an old one is amber. (docs/specs/card-detail.md, point 4 'The Live dot'; his own words: unknown)
- Copies are ordered by the section with the most of them, on purpose; one box's sections can split apart and the screen does not say the order. (D132, sold is folded away by default (amendment: the fullest section comes first); his own words: yes)
- The record says he ruled that no copy is preselected, not that he picked the gray mark; the mark is weak beside the blue used on box and card rows. (D119, the walk's copy is one row (a gray rail, so no copy reads as the one to take); docs/specs/card-detail.md (no copy is preselected); his own words: no)
- Wordless Mark Sold is his pick, and words show on hover only; he has not named Move, and docs/specs/card-detail.md still calls Mark Sold a worded button, which disagrees with the code. (D288, repeated actions are labeled icons; D155, the section ruler leads the box; his own words: yes)
- The row of pills or dots is the specified meter; its shape changes with the cap, and only 'Cap 9' explains it. (docs/specs/card-detail.md, The band (Live has a meter with one cell for each allowed listing, ending in Cap N); his own words: no)
- The half row is on purpose so the card list is tallest, but space stands empty under it when sections are folded, and each row shows two counts. (D289, the walk list owns the rail (three and a half boxes, then scroll); his own words: unknown)
- The box list and the card list each scroll inside a page that also scrolls, as the record draws it. (D289, the walk list owns the rail; his own words: unknown)
- The narrow photo is 180 px by the spec, which goes against his wish to see the card easily; a press enlarges it, and only hover says so. (docs/specs/card-detail.md, build item 8 (the photo is 180 px wide in a narrow pane); his own words: no)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Inventory List | loading | rows === null, boxesAnswered, buried pending | BoxBrowse `loadingShape` (kit Loading) | skeleton rows and card |
| Inventory List | boxes could not be read | unread | BoxBrowse `Retry` | 'Could not read your boxes', Try Again |
| Inventory List | box's cards read failed | failure | BoxBrowse `Notice` | server sentence, Try Again |
| Inventory List | deleted box records read failed | buriedFailure | BoxBrowse `Notice` | 'The records from deleted boxes could not be read' |
| Inventory List | old box list after a failed re-read | listIsOld / SAYS_BOXES_UNREAD | BoxBrowse `OldBoxList`, `SaidOldList` | toast with Try Again |
| Inventory List | no boxes yet | noBoxesYet | EmptyState | 'No boxes yet', Capture a card |
| Inventory List | no cards captured | storeCards === 0 | EmptyState | 'No cards captured yet' |
| Inventory List | box open, empty | visible.length === 0 and shelfBox | EmptyState | 'Nothing in <box> yet' |
| Inventory List | filter leaves nothing | facetActive | EmptyState | 'Nothing here matches the filter', Clear |
| Inventory List | search running | searching and loading | BoxBrowse status line | 'Looking...' |
| Inventory List | search finds nothing | filtered and no row | EmptyState with did-you-mean | 'Nothing matches', Clear the search |
| Inventory List | search matches several printings or cards | chooserActive, cardPickOpen | VariantChooser, PickPanel | a choose list; a chip to change |
| Inventory List | best match is all sold | topTierSoldOut | compact Notice | 'all sold', Show sold cards |
| Inventory List | box with no match under search | cells[].reachable === false | `.browse-boxcell:disabled` | dimmed, 'No match' |
| Inventory List | sorted by value, value unread or failed | sort.key === 'value', valueByBox, valueFailure | box cell text, FailureNotice | 'Reading value', 'Value not read' |
| Inventory List | box list folded to tiles | railCollapsed | `miniRail` | four letter tiles |
| Inventory List | pooled, no readable box, or deleted boxes shelf | shelf 'pooled', 'unplaced', 'deleted' | `.browse-shelfnote`, DeletedWalk, DeletedPane | a short note and a flat list |
| Inventory List | next box still loading | awaitingRows, dimPanel | held list and card, `aria-busy` | old content dimmed and dead |
| Card open | card not identified | nameOf(card) === null | CardHeroHead | 'Not Identified Yet' |
| Card open | waiting in Review queue | openQuestion | `.browse-queued` Notice and chip | amber notice with a link |
| Card open | stood down on Review | card.stood_down | pill, `StoodDown` | 'Closed on Review', Bring Back |
| Card open | figures loading, or search gave no row | figuresPending, figuresEmpty, figuresNote | HeroLeadPending, Notice | ghost bars; 'Reload the page' |
| Card open | live not read, old, or over cap | listedAt, staleReading, live > cap | HeroLead | dash; amber dot; 'Cap 5, 1 over' |
| Card open | market price read failed or missing | marketUnread, market null | HeroLead `UnreadLine`, Money | 'Could not be read' or a dash |
| Card open | photo missing: never stored, reclaimed, moved, failed to load, box deleted | row.card.photo, photo_reclaimed_at, state, absent, gone | PhotoPanel, AbsentPhotoNote, ReclaimedPhoto | card-shaped box with a sentence; stock photo if any |
| Card open | re-shoot busy or refused | reshootBusy, reshootFailure | ReshootControl | spinner; notice under button |
| Copies | reading copies | group === null and not gaveUp | CopiesPanel held list or Loading | own row or last list, dimmed |
| Copies | copies or orders read failed | failure, ordersUnread | FailureNotice, OrdersUnreadNotice | 'Could not read...', Try Again |
| Copies | no name and no SKU | skuOrName === null | CopiesPanel Notice | 'No name and no SKU yet' |
| Copies | one or many copies; the one being viewed | group.copies, currentKey | CardLocations `OwnerRows` | gray rail on the viewed one |
| Copies | wanted by an open order | claims.get(sku) | `.card-locations-claim` pill | amber 'Wanted' with buyer |
| Copies | just sold, can undo; undo waiting behind a write | soldKeys, undoableSales, queued | Action, UndoSaleButton, QueuedNote | Undo in the same slot; queued note |
| Copies | sold, retired or departed | copy.state, isDeparted | `is-gone` row, PositionBar data-gone | struck number, no pin |
| Copies | moved away | copy.state 'moved', movedWhere | GoToNow | 'Now at...' with arrow, or 'Not in any box now' |
| Copies | pooled or no position | isPooled, hasNoBar, label null | OwnerRows | 'pooled' or 'Place unknown' |
| Copies | press refused or result unknown | report, reportWrite, gone | toast, disabled button | warning toast; Show Card or Show It Again |
| Copies | changed on another screen or device | useChangedElsewhere, SALE_CHANGED | re-read, toast | 'This press undid nothing' or Show It Again |
| Retire | choose a reason; no photo; busy | retiring, busyKey | RetirePanel | dialog, one press on a reason commits |
| Move one copy | pick box and section; no other box; no sections; refused | moving, refused.kind 'pick' or 'final' | MovePanel | dialog; Move off until both picked; amber notice |
| Card Actions | menu: correct, reread, bring back, still here, history unknown | row.card.state, originUnknown, builtOn | CardOps Popover | menu lines and notes |
| Card Actions | delete one card, maybe blocked by a move | open === 'delete', blockingMove | CardOps dialog | red press; undo the move offered |
| Manage box | overview and editors (name, sections, naming, claims, move) | editing | BoxOps sheet | side sheet with back |
| Manage box | release, reclaim, delete box; refused while listed; done receipts | record.listed, receipt | ReleaseListings, ReclaimPhotos, DeleteBox | inline confirm, notices, toast |
| Manage box | box changed since the sheet was read | BOX_CHANGED | BoxOps `guarded` | answer at the button, Show It Again |
| Map | loading, no boxes, read failed, map out of date | records, readFailure | Page, EmptyState, Retry | own empty words; 'This map may be out of date.' |
| Map | editing: dragging, lifted, picking cards, new box, empty section | editing, lifted, dragging, cardMode | LiftBar, CardPicker, BoxRow, Gap | dashed gaps, lift bar, Confirm |
| Map | confirm refused, stale draft, unconfirmed; move receipt and undone | failure, receipt, undone | Answer, Answered, MoveReceipt | notice by the press; list of moves with Undo |
| All | signed out | nothing on these screens | none found | not drawn here |

## Shared parts drawn by hand here

- take block: app/src/Inventory.tsx `RetirePanel` (.inventory-retire-where). Draws the place with PositionLabel, box name and ruler, not the address line the copy rows use, and no neighbors.
- card line: app/src/DeletedBoxes.tsx `DeletedPane`. Says place and history in its own fact list instead of a copy row.
- row state: app/src/BoxBrowse.css `.browse-boxcell[aria-current]` and app/src/CardLocations.css `.card-locations-row.is-current`. 'This one' is a blue tint and bar on a box and a gray rail on a copy.
- card line: app/src/DeletedBoxes.tsx `DeletedWalk`. Rebuilds the section heading and card row of `BoxBrowse` by hand.
- chart: app/src/BoxOps.tsx `BoxIdentity`; app/src/PositionBar.tsx `PositionBar`; app/src/BoxShelf.tsx `BoxRow`; app/src/BoxBrowse.tsx `.browse-boxcell-bar`. A box and its sections are drawn four ways with different sizes, colors and labels.
- figure: app/src/CardHero.tsx `HeroLead`, `FigureChip`; app/src/BoxOps.tsx `BoxIdentity`, `SettingsCensus`. Counts are drawn four ways with different words and label places.
- figure: app/src/CardHero.tsx `.browse-hero-age`; app/src/CardLocations.tsx `ReadingAge`; app/src/BoxOps.tsx `.boxops-readbound`. The age of a reading is said three ways.
- overlay: app/src/Inventory.tsx `.inv-dialog-head`; app/src/BoxOps.tsx `.inv-sheet-head`. Dialog and sheet heads and feet are built by hand in each screen.
- overlay: app/src/BoxOps.tsx `DeleteBox` (.boxops-confirm) and app/src/BoxBrowse.tsx `CardOps` delete dialog. Delete a box confirms inline in the sheet; delete a card confirms in a dialog.
- act button: app/src/Inventory.tsx `.inventory-retire-reason`; app/src/BoxBrowse.tsx `.browse-quiet`. Retire reasons and Expand or Collapse are hand-made buttons with their own looks.
- this screen only: app/src/Inventory.tsx `MovePanel`; app/src/BoxOps.tsx 'move' editor; app/src/BoxShelf.tsx `LiftBar`. Moving cards has three different pickers.
- photo: app/src/Inventory.tsx `RetirePanel` (.inventory-confirm-photo, .inventory-retire-nophoto). Its own picture frame and its own missing-photo box, beside `PhotoPanel` and the kit thumbnail.
- keyboard and focus: app/src/CardHero.tsx `FigureChip`. Its own hover and focus tip, unlike the kit button tip.
- words: app/src/BoxBrowse.tsx `CardOps` delete dialog; 'Correct' menu item; app/src/CardHero.tsx `ListingCorrection`. One dialog is named 'Remove this card' and says 'Delete'; Correct and Wrong Card? are two fixes with unclear names.
- words: app/src/BoxBrowse.tsx and app/src/BoxShelf.tsx 'No boxes yet' states. The same empty state has two wordings and two button labels.
- exception row: app/src/BoxShelf.tsx `CardPicker` (.shelf-cards-empty). Empty and reading states are plain lines, not the kit's empty or loading parts.

## Must survive

- The address line 'box, Section, Card N of M' with the Back-to-Front ruler, each section numbered.
- Named neighbors on each side with the card icon between them (his words: 'its for sure the card icon').
- His own photo of the card beside the copies; a press opens it full size.
- Every copy listed, with sold ones hidden by default behind 'In stock only'.
- One-press Mark Sold, wordless and 128 px, with the flying bills, Undo in the same slot and the U key.
- A sold row stays where it was until the next load, so nothing moves under the pointer.
- The section holding the most copies comes first, and a search lands on copies still in stock.
- Keys: arrows between cards, Home and End, Page Up and Down between sections, U, Esc out of search.
- Most recent box first, with big box counts that read at arm's length.
- Search across boxes: match count per box, dimmed boxes with no match, printing chooser, did-you-mean.
- A failed or unread figure says so and is never drawn as zero or empty.
- The old card stays dimmed and dead while the next one loads.
- Map: one row per box, sections with counts, drafted moves with one Confirm and an Undo.
- A refused press says why where it was pressed and offers the next step.

## A test or a look can check

- At 1440 and 820, a card picked by press, arrow key or link shows its own copy fully on screen.
- At the first, middle and last card of sections of 5, 24, 72 and 400 cards, no ruler number touches another or the pin.
- The current section number can be read whole on every copy row and in the Retire dialog.
- The copy that matches the photo can be picked out at a glance, and no copy reads as the one he must take.
- With every section folded, the section holding the shown card is marked.
- A box opened by its address is visible and marked in the box list.
- The List and the Map show boxes in the same order.
- If any copy is off screen, the screen says how many are shown of how many.
- At 820, scrolled to the last copy, the card's name is still on screen.
- At 820, Wrong Card? can be reached without scrolling past the copies.
- A Map row with sections off screen says how many; Back and Front stay visible after scrolling.
- In dark and light and both color themes, section strips, empty cap marks and the Actions button reach 3 to 1.
- Every count on the card and the box can be understood without hover, with the same word for the same thing.
- A live count 3 days old or more looks different on the number itself.
- Details never shows Finish 'none recorded' beside a Foil condition without saying which holds.
- Mark Sold is one press, the same on every copy, and nobody takes it for switched off.
- After Mark Sold the sold row stays in place and Undo is where the button was.
- No run code shows until he opens it.
- A failed read of boxes, cards, copies, orders or price each says so with Try Again, never as empty or zero.

## A finger alone

- The tick boxes were too small for a finger on a phone; the card list has no ticks now, and the ones left are inside Manage.
- It rests only on a 44 px finger size; this screen is used with a mouse.
- It rests only on there being no hover to name the rail icons.
- It rests only on there being no keyboard; he has one.

## Unknown

- first-glance/inv-open-box-not-in-list: A change since the review (6f28348f9) scrolls the chosen box into view when the box list arrives, but by reading `BoxBrowse` the list may be drawn after that step runs when a box is opened by its address; only a run can settle it.

## Done since the reviews

- UX-173, UX-174: One matcher: server/match.py and app/src/kit/match.ts share match.cases.json; Orders and Sales call matchQuery; BoxBrowse offers did_you_mean.
- UX-176, UX-210: BoxBrowse.tsx `useFacetParams`, `countFacets` with `keepCell`: filters work in any order and counts follow In stock only.
- UX-180: The one kit `FilterBar` is on Inventory, Orders, Pricing, Sales, Review and Codes; no native select is left.
- UX-181, UX-189: BoxBrowse.tsx `visible` (`enteredLive`) keeps a sold row in place; `sectionsOf` keeps departed rows in box order.
- UX-190: Inventory.tsx `renumberNote` says who takes the number; CardHero.tsx `CardHeroHead` and CardLocations.tsx `OwnerRows` show a state only when it is the exception.
- UX-184, UX-185: PositionBar.tsx `PositionBar`: section numbers throughout, the pin on the card itself, Back and Front under the ruler (seen in the pictures).
- UX-186, UX-264: PlaceNeighbors.tsx `PlaceNeighbors`: back-side name, card mark, front-side name, Back or Front at a box end, and 'an unread card' for a nameless one.
- UX-188, UX-225: CardLocations.tsx `RowIdentity` strikes a departed number and drops 'of N'; position.ts `sectionDepthOf` draws no 'left this section' caption; the 'is still at' notice is gone from Inventory.
- UX-187, UX-245: BoxBrowse.tsx `phone = useMediaQuery('(max-width: 639px)')`: a half-width window keeps the list beside the card (seen at 820).
- UX-206: BoxBrowse.css `.browse-boxes` max-height 164px (D289); the card list is now the tallest thing in the column (seen in the pictures).
- UX-215: BoxBrowse.tsx reads box recency once (`useState(() => storedBoxRecency())`), so a press does not reorder the boxes.
- UX-216: scripts/demo-record.py `facet_combos` records the filter counts; app/src/demoServer.ts `applyMove` updates the box figures on a sale.
- UX-220, UX-253: BoxBrowse.tsx `FilterBar compact={phone ? 'sheet' : 'popover'}` replaces the old rail card, and `.browse-list` has `data-autofocus` so the phone sheet opens on the list.
- UX-221: CardHero.tsx `CardHeroHead` and CardLocations.tsx `OwnerRows`: no Identified pill and no eye.
- UX-222: BoxBrowse.tsx departed row draws the `headstone` icon named by its state, not the new-tab arrow.
- UX-223, UX-224: SectionTitle.tsx `SectionTitle`: whole name, one count in cards; the 'slots' caption is no longer drawn (seen in the pictures).
- UX-227: BoxBrowse.tsx opens the section a deliberate step lands in and calls `scrollWithin` on the selected row.
- UX-211, UX-254: BoxBrowse.tsx `FilterBar` `hide` 'In stock only', in the Filters menu, with the count of what it hides.
- UX-244: Inventory.tsx `Action` has a Move button on each copy, which opens `MovePanel`.
- UX-246: CardHero.tsx `.card-correction` inside Details: Wrong card? is inset (seen in the pictures).
- UX-248: Inventory.tsx `remember` gives the receipt a 20 s life (`UNDO_WINDOW_MS`); app/src/kit/toast.tsx `keepToastsOff` keeps the stack off a sheet.
- UX-249, UX-252: Inventory.tsx `Action` puts `UndoSaleButton` where Mark Sold stood; `retireNow` records a receipt with Undo (`canTakeBack`), and says when there is none.
- UX-260, UX-261: BoxBrowse.tsx: the one 'Nothing matches' with Clear is in the card pane, and a box with none reads 'No match' under search and filter alike.
- UX-263: app/src/useSearch.ts `SEARCH_DEBOUNCE_MS`: the wait was measured on a 2,500-card store and kept.
- UX-269: BoxBrowse.tsx has no 'tick shown' row and BoxOps.tsx `BoxIdentity` has no 'open' pill; at 820 the four box figures still wrap to two rows (seen).
- UX-271: BoxBrowse.tsx section header is one button `.browse-sectfold` that says its count once; kit/settings.tsx `SettingsCensus` is a dt/dd pair.
- UX-272: BoxBrowse.tsx draws no key legend under the list.
- UX-092: App.tsx `.bn-skip` button calls `focusScreen` (seen in the control pictures).
- UX-125: app/src/base.css reduced-motion block runs shimmer and pulse once, instantly; only busy rings keep turning.
