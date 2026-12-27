# Orders and Shipping: what the new design settles

Read on main 4bf1b311d. 39 points stand, 32 lines are done, 11 are ruled, 3 rest on a finger alone, 1 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| blocks | take block | With many buyers the long 'For' label runs off the panel and pushes 'Pick N', 'here' and 'short' out of sight, at 1440 and at 820. | The number to take must always show, and the buyer names must wrap or open in full. | app/src/Orders.tsx `OrderPickPane` (postChips); app/src/BoxBrowse.css `.browse-hero-sub > *` | both |
| slows | card line | Foil now shows on the card, but its condition shows only on a list row when the walk holds the same card in two conditions. | Every card to pull must show its condition and finish. | app/src/CardHero.tsx `CardHeroHead`; app/src/OrdersWalkPane.tsx `WalkList` (sayCondition) | both |
| slows | exception row | A missing card shows why it is missing but offers nothing to press, and its detail line ends in a stray dot. | Each missing card must offer its next step, such as open the order or close that line. | app/src/OrdersMissing.tsx `MissingCards` | both |
| slows | figure | The top says 109 buyers, the line under it says 28 of 1,171 buyers, and nothing names the filter that hides the rest. | Count buyers one way on the screen, and name every filter that hides one. | app/src/Orders.tsx `verdictOf`, `passesPullable`; app/src/kit/filters.tsx `FilterBar` count words | both |
| slows | figure | The order shows to pick, not in boxes and sold, plus 'Picked 0', but never how many he ordered. | Show the ordered total and parts that add up to it. | app/src/Orders.tsx `OrderPanel` | both |
| slows | figure | One screen says 109 buyers, 28 buyers and '28 of 1,171 buyers', and a walk repeats 28 buyers. | Each buyer count must appear once and say what it counts. | app/src/Orders.tsx `verdictOf`, `PullStage` (walkAllCaption, FilterBar count, walkHead) | both |
| slows | overflow | The walk is tall now, but for a card with many copies the photo and place scroll away as he goes down the list, and the right side is blank. | Keep the photo, the place and Mark Sold beside whichever card he has picked, however far down the list it is. | app/src/Orders.css `.orders-cardcol[data-tall]`; app/src/Orders.tsx `cardcolRef` | both |
| slows | overflow | Scrolling the long list carries the photo, the place and the section header away and leaves most of the window blank. | The current card, its place and the current section header must stay in view while the list moves. | app/src/Orders.tsx `PullStage` (data-tall watch); app/src/Orders.css `.orders-cardcol[data-tall]`, `.orders-walk-sect` | both |
| slows | overflow | The buyers of a card are one small gray line cut with '...', with no count for each. | Every buyer of the current card must be readable in full with the number each gets. | app/src/Orders.css `.orders-walk-for`; app/src/OrdersWalkPane.tsx `takeBuyers` | both |
| slows | overflow | The buyer list stops on a whole eighth row, so it looks finished while more buyers wait. | The list must use the free height and show that it goes on. | app/src/Orders.css `.orders-buyers-panel` (max-height min(40dvh, 22rem)) | both |
| slows | overflow | The set and the game read 'Un...' and 'Rif...' because the labels on the same line take the room. | Set name and game must show in full. | app/src/BoxBrowse.css `.browse-hero-sub > .browse-hero-parts` | both |
| slows | overflow | The strip of card pictures runs off the side with no sign of how many more there are or where he is in it. | The strip must show its total and position and keep the current card in view. | app/src/OrdersWalkPane.tsx `WalkStrip`; app/src/Orders.css `.orders-strip-row` | both |
| slows | page order | The buyer list sits under the open buyer's cards and shows about eight names in its own small scroll. | Give the buyers their own full-height column, with its own scroll, beside the open buyer's cards. | app/src/Orders.css `.orders-layout`, `.orders-buyers-panel` | both |
| slows | page order | A tall blank block under a small photo pushes the arrows down at 1440, and at 820 pressing a buyer puts the pick list below that blank. | The card panel must be only as tall as its content, and the pick list must be in the first screen. | app/src/Orders.css `.orders-cardcol .browse-band` (min-height 520 to 720px), `.orders-stage.is-walking .orders-layout` | both |
| slows | photo | At 820 the card photo is only 180px wide, and the sign that it opens larger shows only when the pointer is on it. | The photo must be big enough to match the card in his hand and show at rest that it enlarges. | app/src/BoxBrowse.css `@container pane (max-width: 559px) .browse-shot` (180px); app/src/CardHero.tsx `PhotoPanel` | both |
| slows | take block | The box, section and card number are 12px while stock and market price are 28px. | Where the card is must be the largest text when he picks, and stock and price must be small. | app/src/CardLocations.css `.card-locations-identity` (12px); app/src/BoxBrowse.css `.browse-hero-fig-value` (28px) | both |
| slows | take block | In a narrow window the place to go comes below the price figures and the photo, far down the screen. | The place to go must be at the top of the card panel at 820. | app/src/Orders.css `@container pane (max-width: 760px)`; app/src/CardHero.tsx `CardPane` | both |
| slows | take block | One card held in two sections shows as two list rows with 'Pick 2', '1 here' and 'Pick 1 of 2' all on screen (the two identical small pictures are gone). | Say once how many to take in all and how many of them are at this place. | app/src/Orders.tsx `OrderPickPane` (.orders-pick-live); app/src/OrdersWalkPane.tsx `WalkList` | both |
| slows | take block | The big number on each small picture is the total for the whole walk, has no label, and differs from the row's number for this section. | A number on a picture must say what it counts, so it cannot be read as the number to take here. | app/src/OrdersWalkPane.tsx `WalkStrip` (.orders-strip-count) | both |
| slows | take block | The blue place line is drawn over the section number, so a 3 can read as an 8, and two rows of bare numbers sit on top of each other. | The place mark must never cover a number, and a person must be able to tell section numbers from card numbers. | app/src/PositionBar.tsx `PositionBar`; app/src/PositionBar.css `.position-bar-here > .position-bar-marker` | both |
| slows | this screen only | Shipping still has no search and no sort for a file that can hold hundreds of orders. | Give Shipping the same buyer and order search that Orders has. | app/src/OrdersShipStage.tsx `ShipStage` | read in code |
| slows | this screen only | On a wide window a walk changes only the button to a bare 'Stop' and the list, with no walk title and no 'picked N of M'. | The walk must say it is a walk, show picked of total and the current stop, and offer 'Stop Walk'. | app/src/Orders.tsx `PullStage` (walkAll, walkHead) | both |
| slows | words | A card he cannot find is called 'short', 'missing' and 'not in boxes'. | Use one word for this state everywhere and say whether it counts copies or cards. | app/src/OrdersWalkPane.tsx `WalkList` ('N short'); app/src/OrdersMissing.tsx `MissingCards` ('N missing'); app/src/Orders.tsx `HEADLINE_LABELS` ('not in boxes') | both |
| irritates | act button | The trash button on Shipping forgets the loaded file at once, with no question and no Undo. | Follow the one rule for such presses: ask first, or act and offer Undo. | app/src/OrdersShipStage.tsx `onForget` | read in code |
| irritates | act button | Under the card are two bare arrows and two arrow keys, with no words and no position, below all the copies. | Previous and next must be named, show which card of how many, and be in view without scrolling. | app/src/OrdersWalkPane.tsx `PickNav` | both |
| irritates | act button | Start Walk, the main act, is a faint plain button that is taller than the icon buttons beside it and weaker than them. | Start Walk must be the one filled button, the same height as its row. | app/src/Orders.tsx `PullStage` (walkAll); app/src/Orders.css `.orders-walkall` | both |
| irritates | card line | A Shipping card leads with the long order number and puts the buyer's name under it, and a Sales row still opens no order. | Lead every row about an order with the buyer's name, and let the row open that order. | app/src/OrdersShipStage.tsx `ShipStage` (`.shipping-row-top`, `ShipTo`) | read in code |
| irritates | color role | Shipping works, but three explanation boxes look like buttons and 'Needs a Look' is outlined as a warning before any file is loaded. | Explanations must look like text, and warning color must appear only when something needs a look. | app/src/Shipping.css `.shipping-guide`, `.shipping-guide-unjudged`; app/src/OrdersShipStage.tsx `ShipStage` | both |
| irritates | contrast | The buyer names are 11px gray and fall under 4.5 to 1 on the selected row in dark. | Small text must read at 4.5 to 1 or better on every row ground in every theme. | app/src/Orders.css `.orders-walk-for` | read in code |
| irritates | figure | The number on a section header counts card names, not copies to take. | A section header must count copies to take, or name its unit. | app/src/OrdersWalkPane.tsx `WalkGroupHead` (count = shown lines) | both |
| irritates | figure | Counts are drawn number over label in one place and capital label over number in another on the same screen. | One way to draw a count everywhere. | app/src/Orders.tsx `HeadlineStats`, `OrderPanel`; app/src/CardHero.tsx `HeroLead` | both |
| irritates | overflow | When the 'For' label joins the line, the rarity shrinks to one letter. | A label is never cut; the line wraps. | app/src/BoxBrowse.css `.browse-hero-sub > .bn-pill-outline` | both |
| irritates | overflow | In a narrow panel the last sections of a box are hidden behind a faint fade. | All sections must fit, or the strip must say how many more there are. | app/src/PositionBar.tsx `PositionBar` (data-fade-front) | both |
| irritates | page frame | When a press on Shipping fails, a notice drops in above the file cards and pushes the page down. | Answer every press in a place that is already held for it, so nothing under the pointer moves. | app/src/OrdersShipStage.tsx `notices`; app/src/Orders.tsx `OrdersHub` (the ship `Page` passes no status slot) | read in code |
| irritates | page frame | Shipping's content is a narrow centered column that starts well right of its title and touches it. | Content starts on the title's left edge with the same gap as other screens. | app/src/OrdersShipStage.tsx `ShipStage` (EmptyFrame .shipping-empty) | both |
| irritates | photo | His own card photo looks dim, with a lavender margin around the card. | A card photo must show the card on one neutral ground with no tinted margin. | app/src/CardHero.tsx `PhotoPanel`; app/src/BoxBrowse.css `.browse-photo-frame` | seen in a picture |
| irritates | words | The repeated sentences are gone, but once a file is loaded the column heads say only Light, Heavy and Manual, so the $50 rule is shown nowhere. | Say each group's rule once, in full, at the head of its column. | app/src/OrdersShipStage.tsx `LANE_HEAD`, `reasonSentenceOf` | read in code |
| irritates | words | Each buyer row is a tick box, a name and a bare number, with no heading that says what either does. | The number must say cards owed, and the ticks must say they add a buyer to the walk. | app/src/Orders.tsx `BuyerRow`, `tickFor` | both |
| irritates | words | The empty Shipping screen has a heading, two sentences, a dense privacy note and only a small 'choose it' link as a visible control. | One short line and a real 'Choose File' button, with the drop area still working. | app/src/OrdersShipStage.tsx `ShipStage` (.shipping-drop, .shipping-empty-note) | both |

## Ruled

- He ruled that any copy will do (D212); the record does not say he picked the trailing word '(either)', and a long list of numbers still comes before it. (docs/specs/order-walk-plan.md, the walk rows ('(either)'), after D212 every copy is fungible; his own words: no)
- The wording is the spec's; D279, his ruling for Cards to Pull, says '2 of X' with no 'Pick' label. (docs/specs/order-walk-plan.md, the row's figure 'Pick N of M' (D279 pick a count, D212); his own words: no)
- Rows in a section are ordered by how many to take, not by card position; direction.md open question 1 says he ruled only the section order. (docs/specs/order-walk-plan.md, 'stop.takes rank densest first'; his own words: no)
- Sections come most-wanted first and box name only breaks a tie; the screen does not say so. (D304 orders walk reuses rows, Q5 (and pipeline/walkplan.py `_drawn_key`); his own words: yes)
- The code comment calls the wordless seal his ruling, but the spec text it cites says a worded button and commit e63bbe5ce does not say who picked the icon; confirm with him before the new design keeps or changes it. (`MarkSoldButton` comment citing docs/specs/card-detail.md; D288 repeated actions are labeled icons; D155 '$ stays the sell glyph'; his own words: unknown)
- He asked for Add Orders and Cards to Pull as small icon buttons on the filter line. (D274 orders and shipping separate rows, 'two header presses are small square icon buttons'; D288 for Filter; his own words: yes)
- He approved 'Picked', a ticked box still hides picked rows, and owner-list.md asks him to restore 'Hide Picked' with no answer recorded there. (wording list row 109, approved 2026-09-27 (f32cce6c1); D304 still says 'Hide picked'; his own words: yes)
- The record says he picked C, which puts the buyer list under the walk at 1440 and 820. (docs/specs/order-walk-plan.md section 18, direction C: the walk, then the buyers; his own words: yes)
- The spec places them last; the picked direction names only the count at the end of the picture strip. (docs/specs/order-walk-plan.md section 18, 'The missing cards' are the walk list's last group; his own words: no)
- He asked for box, section, ruler and neighbor names on every copy; the arrows landing below all of them is not ruled (see the arrows line). (D304 orders walk reuses rows, Q3 full detail on every copy; his own words: yes)
- The record accepts it on the reasoning that the line above already says the card number. (D155 the section ruler leads the box, 'the pin eats the near edge label ... accepted, not fixed'; his own words: no)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Orders | loading | payload === null | Loading, VerdictHold | 'Reading orders' rows and skeleton figures |
| Orders | first read failed | failure && payload === null | EmptyState | 'Orders did not answer', Try again |
| Orders | no orders at all | open + done === 0 | EmptyState in EmptyFrame | 'No orders yet', Fetch, paste box |
| Orders | searched buyer is hidden by filters | shownGroups empty && hiddenMatches > 0 | EmptyState | 'That buyer is hidden', Show buyer |
| Orders | search matches nothing | query set, no match | EmptyState | 'No buyer matches', did-you-mean, Clear search |
| Orders | nothing owed | nothingOwed | EmptyState | 'Nothing is owed', Show done buyers |
| Orders | filtered view empty | shows / statuses | EmptyState | 'Nothing done yet' or 'No buyer in this view' |
| Orders | signed out of TCGplayer | isSignInExpired(failure.code) | SignInNotice, SignInRow | 'sign-in has expired, no orders were read', fetch button |
| Orders | fetch or press failed | failure.from / failure.panel | SettingsTrouble (page or sheet) | notice where the press was made |
| Orders | box count for sorting failed or still counting | drawersFailed / drawer sort pending | Notice; Loading | 'Could not count the drawers'; 'Counting orders' |
| Orders | card copies could not be read | storeFailed | Notice | 'Could not read where every copy is' |
| Orders | link to an order number two buyers share | sharedNumber | Notice | 'More than one buyer has order N' |
| Orders | one buyer open, or several ticked | walkedGroups.length, ?buyer | OrderPanel or .orders-walk-crowd | name and figures, or 'N buyers, N cards to pick' |
| Orders | buyer status | statusPill / STATUS_PILL, CANCELED_PILL, SHIPPED_PILL, SHORT_PILL | Pill in OrderPanel | Ready, short, flagged, partly picked, canceled, shipped, done |
| Orders walk | plan loading or being re-read | walk.loading / walkHeld | Loading; aria-busy dim | 'Reading the walk', or old list dimmed and dead |
| Orders walk | plan read failed | walk.failure | WalkList Notice and WalkReadFailed | list says pick again or reload; card panel has Try Again |
| Orders walk | no copy on hand, or only shipped orders | sections.length === 0, saysToPick | WalkList empty line | one gray sentence |
| Orders walk | missing cards, with and without a pick list | missingPlaced / missingInPane | MissingCards (walk or pane) | 'Not in Boxes' group, or large 'Missing Cards' panel |
| Orders walk | buyer dropped from the walk by a filter | walkNote | .orders-walk-note | '1 buyer left the walk' |
| Orders walk | row figure variants | pickFigureOf, done, short, gone, shippedShares, twoConditions | WalkList | Pick N of M, Picked, N short, Gone, Not needed, (either), N on shipped orders, condition |
| Orders walk | card panel count variants | figure.done/here/short, asksNone | OrderPickPane pick pills | Pick N, N here, N short, Picked, Gone, Not Needed |
| Orders walk | copy: not sold, sending, sold with Undo, older sale | walk.receipts, soldKeys, newestUndoKey | RowAction, MarkSoldButton, UndoSaleButton | seal button, busy ring, Undo icon, 'Sold' |
| Orders walk | undo waits for the sale to save | receipt.phase === 'undoQueued' | QueuedNote | queued mark and words beside the button |
| Orders walk | sale refused | refusal from the sale write | saleNotMarkedToast | toast 'Not marked sold: card' |
| Orders walk | no answer to a write | failureGotNoAnswer | noAnswerToast / unconfirmed words | toast that says to check |
| Orders walk | changed on another screen | sold with no receipt; already_undone answers; re-read on window return | RowAction 'Gone', toasts | 'Gone' tag or 'from somewhere else' toast |
| Orders walk | more copies elsewhere, closed or open | walk.currentSpares, openSpares | OrderPickPane ghost button | 'N more elsewhere' |
| Orders walk | picked rows hidden; sections folded | hideSold, foldedSections | HideToggle, fold button | ticked 'Picked N'; 'Fold N Sections' |
| Orders walk | done | walkDone, buyerDoneSay, doneToShip, donePlain | .orders-walk-done | 'All N Sold', 'Shipped', 'Not Shipping' or 'Order Canceled'; Go to Shipping only after a sale |
| Orders walk | picture strip: none, count only, pictures, held blank | WalkStrip shape, notInBoxes, holds | WalkStrip | pictures with numbers, 'N not in boxes' tag |
| Orders walk | narrow window walk after pressing a buyer | ?walk=1 (walkTo when column under 1000px) | header walk line; .orders-stage.is-walking | buyer list and filter hidden; one header line and an X |
| Orders walk | phone width | column under 560px | buyer button, card sheet, buyers sheet | card opens in a sheet |
| Orders walk | card photo absent | card.photo, state 'moved', photo_reclaimed_at, broken | PhotoPanel, AbsentPhotoNote | sentence: never photographed, moved, deleted, not stored |
| Orders walk | card not identified, pooled card, place unknown | take.name === null, pooled, place.label === null | WalkList, CardLocations | 'Not Identified Yet', 'pooled', 'Place unknown' |
| Manage | one buyer's orders: open, stood down, put back, refused | manageKey, order.open, lines, failure.from === 'manage' | ManagePanel, OrderDetail, PutBackList, LineStandDown | sheet with stand-down and undo |
| Add Orders | idle, reading, pasted with problem, unread orders, fields not sent | busy, pasteNote, pasteUnread, dropped | wellOf, UnreadOrders | sheet with a note under the box |
| Add Orders | fetch receipt: continuing, nothing new, more to fetch | receipt.continuingInS, fetched, remaining | FetchReceipt | 'continuing in Ns' with Stop, or 'Fetch the next N' |
| Add Orders | old shipped orders still open | open orders' statuses | BacklogPrompt, ReconcileBacklogPanel | stand-down prompts with Undo |
| Shipping | empty, dragging over, reading | batch === null, over, busy === 'read' | .shipping-drop | drop box and three explanation boxes |
| Shipping | first file refused, or file no longer held | failure, gone | Notice | notice above the drop box |
| Shipping | file with no orders | batch.shipments === 0 | EmptyState | 'Export has no orders', Replace, Forget |
| Shipping | export expired or not held | hub.lost | file card | warning icon, 'Read it again to download' |
| Shipping | loaded, lanes open or folded | batch, hub.lanes | ShipStage lane columns | Envelope, Parcel, Needs a Look with counts |
| Shipping | nothing to download, or download only on the Mac | going === 0, file.downloads_here === false | Pirate Ship card | a sentence in place of or under the button |
| Shipping | filling locations, downloading, replace refused | busy, refused | file cards | busy button, toast, line on the file card |
| Shipping | row canceled, already shipped, closed, pulled in part or whole, in a saved file | row.canceled, known.status, pulledOf, savedOrders | ShipStage row | tag and line on the row |
| Shipping | orders could not be read | failure.from === 'read' | SettingsTrouble | 'The orders could not be read', Try Again |

## Shared parts drawn by hand here

- width: app/src/Orders.css `@container pane (max-width: 760px)`. A hand copy of BoxBrowse.css's stacked card head at a different width (760 against 520).
- take block: app/src/Orders.tsx `OrderPickPane` (.orders-pick-chip). Its own pills with invisible width reserves; the walk row words the same figure as plain text.
- take block: app/src/OrdersWalkPane.tsx `WalkList` (.orders-walk-pick). 'Pick N of M' text where the panel says 'Pick N' plus 'N here'.
- row state: app/src/Orders.css `.orders-index-item.is-selected`. Current buyer is a tint plus a side bar; the walk row is a tint only; the copy row uses a gray ground and rail; the picture strip uses a ring.
- figure: app/src/CardHero.tsx `HeroLead` and `FigureChip`. Its own figures beside the kit Stat used by the headline and order panel, and SettingsCensus in Manage.
- card line: app/src/OrdersWalkPane.tsx `WalkList` (.orders-walk-name) and app/src/CardHero.tsx `CardHeroHead`. Each draws name, number, set and condition its own way; only the missing list uses the kit CardLine.
- act button: app/src/OrdersShipStage.tsx `picker`, `.shipping-download`; app/src/Orders.tsx 'Go to Shipping'. A label or a link dressed with button classes by hand.
- act button: app/src/Orders.css `.orders-filterbar .bn-icon-btn` and `BAR_SQUARE`. Icon buttons given a box and a local size only on this screen.
- act button: app/src/Orders.css `.orders-buyerchip`, `.orders-walkchip`. Two hand-made buttons with the same look for the same job.
- overflow: app/src/Orders.css `.orders-strip-row`, `.orders-walk-for`, `.orders-buyers-panel`; app/src/PositionBar.tsx fade. Four ways to hide content: bare side scroll, '...', height cap, fade.
- page order: app/src/Orders.tsx `PickNav` under `CardPane`. The arrows sit after all the copies, so their place depends on the card.
- exception row: app/src/OrdersWalkPane.tsx `WalkList` failure Notice and `WalkReadFailed`. One failed read is told twice, with different next steps.
- photo: app/src/Orders.tsx `OrderPickPane` Overlay lightbox. The full-size view is built on this screen from a bare image.
- words: app/src/Orders.tsx `ORDER_LANE_LABEL` and app/src/OrdersShipStage.tsx `LANE_LABEL`. The same third lane is 'Lane undecided' on an order and 'Needs a Look' on Shipping (deliberate per the code comment).
- color role: app/src/Shipping.css `.shipping-guide-unjudged`. Warning outline used on an explanation with nothing wrong.
- page frame: app/src/OrdersShipStage.tsx `.shipping-drop` in EmptyFrame. A hand-made empty state and explanation boxes instead of the kit EmptyState.

## Must survive

- The card locator: box, section, card number, Back to Front ruler and named neighbors with the card mark.
- His real photo beside the place, one press to see it full size.
- Every copy listed with its place; no copy claimed; spares behind 'N more elsewhere'.
- One press Mark sold on each copy, with Undo in the same spot and no clock; the panel does not jump to another card by itself.
- A press that writes moves nothing on screen (row, column and figure widths are held).
- Arrow keys step cards, 1 to 9 sell a copy, J and K step the list, up and down change buyer.
- Orders' own shape: buyer search, none ticked at start, press one to walk or tick several.
- Sections most wanted first, held steady during the walk.
- The order's picture strip, a tick when picked and a ring on the current card (his pick, direction C).
- Missing cards named and pictured with the reason, never stopping the walk.
- The walk's plain end line, and Go to Shipping only when something was sold.
- Shipping: one large drop target that names where the file comes from; three lanes with 'Needs a Look' never guessed; canceled orders left out of the file and warned about.
- Notices that say what failed and offer Try Again; a failed read is never drawn as empty.

## A test or a look can check

- At 1440 and 820, box, section and card number are the largest text in the card panel.
- At 820 the place of the current card is visible without scrolling.
- With five buyers on one card, the number to take and any shortage show whole at 1440 and 820.
- No set name, game, rarity or finish is cut or shortened at either width.
- Every number to take says whether it is for this place or the whole walk.
- Each card to pull shows its condition and finish.
- No place mark covers a section or card number at any position, first and last card included unless D155 still stands.
- During a walk the screen says it is a walk and shows picked of total.
- Scrolling to the last row of a long walk keeps the current card and its place in view.
- Previous and next are on screen without scrolling for a card with six copies.
- Each buyer count appears once, with a label that tells it apart from any other.
- Ordered total equals to pick plus not in boxes plus sold on an open order.
- One word names a card that cannot be found, in rows, headers, panel and list.
- Every list or strip that hides items shows that more exist.
- Each missing card has at least one thing to press.
- Start Walk is the only filled button on Orders at rest and matches its row's height.
- Every buyer name of the current card is readable in full with its count, at 4.5 to 1 in every theme.
- Shipping with no file shows no warning color and has a button labeled to choose the file.
- Selecting a buyer at 820 leaves a visible way back to the buyer list.
- Pressing Mark sold moves no other row, figure or button.

## A finger alone

- Small press areas on desktop rest only on the 40 px finger floor; main has mostly raised them anyway (Orders.css, '40px hit areas at every width').
- Small drawn faces for tick boxes, gear, arrows and section boxes matter for a finger; a mouse reaches them.
- The 'choose it' link is small to tap, but the whole drop box already opens the file picker on a click.

## Unknown

- UX-195: Orders still offers Undo on every sale receipt without first checking that it can work (Inventory does check), but whether a pull made on his real store is ever refused is not measured; his one test there (HOR-07) has no recorded result.

## Done since the reviews

- UX-167: Orders.tsx `verdictOf` counts copies owed, buyers, to pick and not in boxes over the same open orders.
- UX-165: Orders.tsx `ReconcileBacklogPanel`, now in the Add Orders sheet: an editable 'Placed before' date, the date span, the statuses and a red list of orders still Ready to ship.
- UX-168: Orders.tsx `figuresOf` and orderBuyers.ts `copiesBySku`: 'not in boxes' counts only missing copies, beside 'to pick' and 'sold'.
- UX-170: Orders.tsx `basisSig` includes the sort key and direction, so `takeOrder` re-ranks on the press; no stale chip is left.
- UX-005: OrdersShipStage.tsx `reasonSentenceOf` and `REASON_SAYS` draw words only; shipping.spec.ts asserts no `.shipping-reason` (UX-005).
- UX-016: OrdersShipStage.tsx `usePhone`: on a phone a newly read file starts with all three lanes folded.
- UX-199: Orders.tsx `BuyerRow`: name, an order count only when above one, and one figure; no dot, chip or bar (D304 Q2b).
- UX-171: Orders.tsx `matchesShow` picks buyers by the same one state (`statusByGroup`) or by copies of that kind; 'Every copy found' is gone.
- UX-175: Orders.tsx `passesSearch` matches the drawn label (`buyerLabel`), the name, the order numbers and the ship-to name.
- UX-178, UX-179: kit/filters.tsx `FilterBar` count: Orders draws '28 of 1,171 buyers, filtered by Open' (seen Dec 25); the picks live in the address (D270).
- UX-182: Orders.tsx `setWalkNote`: 'N buyers left the walk: the filter hides those rows.'
- UX-193: Orders.tsx `storeControls`: an Add Orders button on the filter bar opens fetch, paste and the stand-downs.
- UX-194, UX-202: Orders.css `@container orders (min-width: 560px)` draws the walk, buyers and card on the page at 720 and 820; the sheets exist only below that.
- UX-196: orderBuyers.ts `lineReason`: a line emptied by this order's own pulls reads 'short', not a thing to check.
- UX-197: Orders.tsx `buyerDoneSay` and `walkDone`: 'All N Sold' with a Go to Shipping button.
- UX-198: The walk row reads 'Pick N of M' with a buyer line `.orders-walk-for` when several buyers are walked (seen Dec 25; long name lists are cut).
- UX-200: Orders.tsx `lookWords` says '1 flagged' or 'N short', and the buyer row carries no amber chip (D304 Q2b).
- UX-063: OrdersShipStage.tsx `qualityTitleOf` hover text on each mark, plus `.shipping-quality-legend`.
- UX-064: OrdersShipStage.tsx `figuresOf`: two decimals, and a weight only where it is the reason.
- UX-100: base.css `[aria-pressed]:focus-visible`; gallery.spec.ts 'every toggle shows the focus ring' (UX-100).
- UX-217: Orders.tsx `filterBar` uses `FilterBar`: one row, equal-width pickers in one Filters panel, no system menu (seen Dec 25; Start Walk is still a little taller than the buttons beside it).
- UX-230: Orders.tsx `walkHead`: with more than one buyer walked the head reads 'N buyers, N cards to pick'.
- UX-231, UX-232: Orders.tsx `walkAll`: one Start Walk / Stop button; the 'step through buyers' hint and 'Tick shown' text are gone from main.
- UX-233: D274: two sidebar rows and no tabs; `OrdersHub` draws each route as its own page.
- UX-234: Orders.tsx `PullStage` returns one empty state with Clear search when no row is shown.
- UX-235: Orders.tsx `buyerList` is one flat list, a done buyer reads 'N sold', and the open buyer is always one of the shown rows.
- UX-236, UX-240: Orders.tsx `ManagePanel` is built from the Settings parts with no primary button, and `StandDownLegend` says each press's meaning once per sheet.
- UX-237: Orders.tsx `PullStage`: the Orders `RailFrame` holds only the buyer list and has no collapse control; the walk is outside it.
- UX-238, UX-239: Reason codes sit behind a 'Code' disclosure (`.orders-line-code`), `sourceName` writes TCGplayer, and the 'Why each line' panel is gone; orders.spec.ts holds it.
- UX-150: The Shipping page draws no summary line under its title; shipping.spec.ts holds the count said once (UX-150).
- UX-266: Orders.tsx notice 'Could not read where every copy is' with Try again; OrdersWalkPane.tsx `WalkReadFailed`.
- UX-268: orderView.ts `unnamedOrderLabel`: 'Buyer on Order …00012'.
