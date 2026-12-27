# Home, My Slabs and Codes: what the new design settles

Read on main 4bf1b311d. 33 points stand, 14 lines are done, 10 are ruled, 2 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| slows | card line | Times and counts now differ and the box name is right, but most run rows are still titled Free reader run with no box, and each row says its age twice. | Lead each run row with what differs, such as its box and its count, and say when once. | app/src/runScope.ts `runBoxLabel`; app/src/Home.tsx (run rows) | both |
| slows | chart | The box bar shows the unsold share with no words at rest, so a small box with no sales looks full. | Say what the bar means where you see it, or remove it and keep the two counts. | app/src/Home.tsx (box rows, `.home-box-bar`) | both |
| slows | figure | The big numbers count four different things with no unit, and the Capture number is the newest box's card total, not work to do. | Each big number must say what it counts, such as cards, copies or orders. | app/src/Home.tsx `Home` (stages) | both |
| slows | figure | Home's Pricing tile can say "0, nothing to price" while your typed prices are still being read or could not be read. | Until every read it needs has answered, a tile says it is reading or could not read, never zero. | app/src/Home.tsx `Home` Pricing tile; app/src/standing.ts `pricingTileNote` | read in code |
| slows | page order | In a narrow window the runs, which carry the waiting work, sit under all the boxes. | In a narrow window the rows with work must come before the box list. | app/src/Home.css `.home-grid2` (below 900) | both |
| slows | row state | Only the card name opens a slab, it looks like bold text until you point at it, the whole row tints as if it all opens, and Ask and Do are dashes. | Each row must show at rest what opens it, with Remove still inside the opened view. | app/src/Slabs.tsx `LedgerRow`; app/src/Slabs.css `.slabs-card-btn` | both |
| slows | width | In a narrow window the price column is off screen or cut, and dash columns fill the space in front of it. | At 720 wide, card, grade and price must show with no sideways scroll, without changing his column order. | app/src/Slabs.tsx `COLUMNS`, `TABLE_MIN`; app/src/Slabs.css `.slabs-frame` | both |
| slows | words | Cards that are in no box are still called unfillable and unfilled on Home, not in boxes on Orders and unlocated on Cards to Pull; the counts now agree. | Use one word for this state everywhere and say once that the cards are in no box. | app/src/standing.ts `rankOf`; app/src/Home.tsx (Orders note); app/src/Orders.tsx `HEADLINE_LABELS`; app/src/Fulfillment.tsx (unlocated) | both |
| slows | words | Home says "Unfillable" and then "unfilled", while Orders calls such copies "not in boxes" or "Short". | Use one plain word for a copy no box can give, say it once, and use it on Orders too. | app/src/standing.ts `rankOf` (unfindable row); app/src/Home.tsx Orders tile | both |
| irritates | act button | The card stack and the sold count are links that look like plain picture and text until you point at them, and the sold link's press area is larger than its words. | A link must look like a link at rest, and its press area must not cover the words beside it. | app/src/Home.css `.home-foot-sold`, `a.home-deck:hover` | read in code |
| irritates | act button | On the empty Codes page Capture is a faint outline button, while Home draws the same act solid blue. | The same act must look the same on both pages. | app/src/Codes.tsx `Codes` (empty state Capture button) | both |
| irritates | card line | The grade shows in its own column and again at the end of the card name, with the year, so names wrap to four lines, though the spec asks for short names with no year. | Show a short card name, print the grade once, and put set and number in a quieter place. | app/src/Slabs.tsx `NameText`, `LedgerRow` | both |
| irritates | card line | A box looks one way on Home and another on Inventory, with a different bar and a different figure at the right. | Draw a box row with one shared part on both screens. | app/src/Home.tsx (`.home-box`); app/src/BoxBrowse.tsx (`.browse-boxcell`) | both |
| irritates | chart | The strip of blue blocks has no visible key, so you cannot tell what width, height, shade or ticks mean. | Label what the strip shows and mark the sitting named under it, or drop the strip and keep the two sentences. | app/src/Home.tsx `Ribbon` | both |
| irritates | color role | In Carnival the error red and the menu pink are nearly the same color. | The error color must not be used or nearly matched by menu or selection colors in any theme. | app/src/tokens.css carnival-midway `--bn-danger`, `--bn-nav-accent-3` | both |
| irritates | color role | In dark, the box icons sit on white squares that are the brightest things low on the page. | Draw the box icon on a quiet raised square in dark. | app/src/Home.css `.home-box-num` | both |
| irritates | color role | On Home the cards waiting on Pricing sit in a green tile but a blue "Next: Pricing" tag, and blue also fills the main button, box bars and history bars. | Give work that waits on you one color, apart from links, buttons and plain counts. | app/src/Home.tsx Pricing tile tone; app/src/RunsStage.tsx `stageOf` | both |
| irritates | contrast | The arrow that folds the menu is pale gray on white and easy to miss; a code note says he chose it quiet but always shown. | Keep the arrow always shown and quiet, but clear enough to see (3 to 1). | app/src/App.css `.bn-brand-chevron` | both |
| irritates | contrast | The empty part of each box bar almost vanishes into the panel in every theme read. | Every bar track must stand out from its panel at 3 to 1 in all themes. | app/src/Home.css `.home-box-bar` (track is `--bn-surface-2`) | both |
| irritates | figure | With no export read, Shipping shows a dash over the word None while cards are still owed. | Say plainly that no export is loaded, and never show a word that reads as nothing to ship. | app/src/Home.tsx `Home` (stages, Shipping) | both |
| irritates | figure | Photographed less on hand less sold leaves some cards over, because removed cards and deleted boxes' sales are never named. | The parts must add to the total, with the rest named and counted. | app/src/Home.tsx `HistoryFoot` | both |
| irritates | figure | Pricing prints the same number twice, and Orders repeats the missing count that the red line already shows. | Show each number once on the page. | app/src/Home.tsx `Home` (stages); app/src/standing.ts `pricingTileNote` | both |
| irritates | figure | Home's Capture tile shows a bare number that is one box's card count, and the pull screen's card count does not say which cards it counts. | Every card count says what it counts, with the same word on every screen. | app/src/Home.tsx `Home` (stages, Capture tile); app/src/Fulfillment.tsx browse lede | both |
| irritates | figure | Home's sold total comes from cards in your boxes and Sales counts orders, and neither one says so (this is still an open question to you). | Show one sold figure, or have each figure say what it counts. | app/src/Home.tsx `HistoryFoot` (home-foot-sold) | read in code |
| irritates | figure | Home's tiles print the ready count twice on Pricing, say only "waiting" under Review, and say "None" under a dash for Shipping. | A tile has a note only when the note adds a unit or a second number. | app/src/Home.tsx `Home` stages; app/src/standing.ts `pricingTileNote` | both |
| irritates | page frame | Slabs has no icon by its title while Codes has one, and the empty Codes card sits tight under its title. | Every page must use one title line with the same icon rule and the same space below it. | app/src/Slabs.tsx `<Page title="Slabs">`; app/src/Codes.tsx `<Page>`; app/src/kit/Page.tsx `Page` | both |
| irritates | page frame | The top of each page still differs: a big greeting on Home, an icon beside the name on Codes only, and a larger line under the unknown-page title. | Give every page one top: name, one line and one main button in the same place, keeping the Home greeting you ruled to keep. | app/src/Home.tsx, app/src/Slabs.tsx, app/src/Codes.tsx `<Page>`; app/src/App.tsx `NoSuchView` | both |
| irritates | page frame | Home says where things stand in a boxed card under the greeting, Slabs says it in a bold line under the title, and Codes says nothing. | Say where things stand in the same place and the same shape on every work page. | app/src/Home.tsx `StandingLine`; app/src/Slabs.tsx `verdict` | both |
| irritates | row state | Rows run from highest value down and no heading says so or looks sortable. | Mark the sorted column and its direction. | app/src/Slabs.tsx `sorted` and the table head | both |
| irritates | this screen only | Slabs draws its table headings in plain two-line text while the other tables use small capitals. | Use one table heading style on every table. | app/src/Slabs.css `.slabs-table th` | both |
| irritates | words | Home writes dates three ways (Friday, December 25; December 19; Dec 20, 2026) and puts "5 days ago" on the same row as a full date. | Use one short date form and one age form, and never both for one moment. | app/src/Home.tsx `Home` lede, `HistoryFoot` and Runs rows; app/src/dates.ts | both |
| irritates | words | The same review work reads "waiting" on Home's tile, "to review" on Home's run rows and "in Review" on Pricing. | Use one phrase for cards that wait in Review. | app/src/Home.tsx Review tile; app/src/RunsStage.tsx `stageOf`; app/src/Pricing.tsx in-Review link | both |
| irritates | words | Home still shows the date, and the box name under the photo cards, in the typewriter-style lettering. | Keep that lettering for money, card numbers, codes and key names only. | app/src/kit.css `.bn-eyebrow` (Home date); app/src/Home.css `.home-deck-address` | both |

## Ruled

- The spec sets 'No sales' with Conf and Last Sale left empty, and a dash in unfilled columns. It also says Set shows as a code, which is not built. The new design may still tell 'not read' apart from 'never filled'. (docs/specs/my-slabs.md 4.9 and 4.1 (with D218, typed dash); his own words: no)
- Today it still shows the ready count under Pricing and never says send. The record accepts the change of unit and gives no reason. (D287 (Home keeps shape; five stages), 'The Pricing tile's unit at zero runs', R13; his own words: no)
- All 18 headings show even while unfilled. 12 are built as dashes. The reason was that nothing should move, and leaving them out of the build would move nothing while he looks. (docs/specs/my-slabs.md 4.1 (D320, My Slabs); his own words: unknown)
- The card is eighth because the columns are in his order. Keep the order unless he says otherwise; pinning card and price is not ruled out. (docs/specs/my-slabs.md 4.1 (D320, My Slabs), the 01 Ledger pick; his own words: yes)
- The heading names are in his list and order. Nothing rules out a hover that says what Rate, Top %, Best %, x and Do mean. (docs/specs/my-slabs.md 4.1 (D320, My Slabs); his own words: yes)
- Most recently used first, then most cards on hand, is ruled. No heading says so, and nothing rules out adding one. (D287 (Home keeps shape; five stages), Q5; his own words: yes)
- He said keep Home as is, keep the Home button, and do not redesign the hero. The greeting, date, button and card stack stay. (D287 (Home keeps shape; five stages); his own words: yes)
- The icon rail at 720 is ruled, and the brief says he asked for it on September 23. With a mouse, each icon shows its name on hover. (D95 (shell is rail, palette, sheet), D272 and D276 (rail from 640); his own words: unknown)
- You kept the Capture button as the one big button, whatever the line above it ranks first (September 23 interview: "KEEP AS IS"). (D121, Home states what is owed, as amended by D287, Home keeps shape; his own words: yes)
- You said keep Home as is, and on September 25 "yeah just keep the greeting" (quoted in app/tests/scaffold.spec.ts). (D287, Home keeps shape; five stages; his own words: yes)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Home | loading | each read's state 'loading'; `settled` | StandingLine skeleton, HistoryFootFrame, kit Loading, empty deck frames | gray bars; tiles show a dash and 'reading…' |
| Home | new store, no cards | status.cards === 0; standing key 'fresh' | StandingLine, HistoryFoot, Home | 'Nothing yet', 'Photograph the first box', 'No boxes yet', 'No runs yet' |
| Home | cards in no box | missingCopies > 0 | StandingLine | red 'Unfillable — N unfilled across N orders' |
| Home | pull waiting | openCopiesOwed > 0; key 'pull' | StandingLine | 'pull N copies for N open orders' |
| Home | review waiting | status.queues.review > 0 | StandingLine | 'N cards are waiting in Review' |
| Home | matching or re-reading | input.matching / rereading; key 'checking' | StandingLine | 'Working — matching cards' or 'reading the counts' |
| Home | ready to send | readyCopies > 0; key 'send' | StandingLine | 'send N copies', with ticks, prices or floors owed behind |
| Home | price or floor owed | needsPrice > 0 or blocked > 0 | StandingLine | 'price N cards' or 'set the floor price' |
| Home | waits for a tick | counts.waiting > 0; key 'tick' | StandingLine | 'N copies wait for a tick' |
| Home | sent but not confirmed | liveCheck unconfirmed.copies > 0 | StandingLine | 'N copies written, not confirmed at TCGplayer' |
| Home | run not matched or match stopped | run.phase 'join', match_problem | StandingLine | 'Waiting on you — N runs …' or a line behind |
| Home | run working | run.live | StandingLine, Ribbon live block, StagePill | 'Working — box is identifying' |
| Home | photographed, not identified | states.captured > 0 | StandingLine, Review tile | 'N cards are photographed and not identified' |
| Home | all done | key 'clear' | StandingLine | 'Clear — nothing is owed anywhere' |
| Home | failed read, a count unknown | statusFailed, ordersFailed, pricingFailed, runsFailed, bookFailed | StandingLine `unknown` | 'Cannot tell — …' with Try Again, or a note behind |
| Home | disk full or store damaged | failure.code disk_full / store_damaged | standingReason, PanelUnread | the line says which, on the Mac |
| Home | panel or tile read failed | boxes.state / runs.state 'failed' | PanelUnread, tile note | 'could not be read' with Try Again; tiles say 'not read' |
| Home | server says a problem | status.problem | StandingLine `.home-standing-problem` | the server's own words in mono |
| Home | Pricing tile variants | runsToPrice, readyCopies, waitingCopies, matching | pricingTileNote | 'N runs to price', 'N ready', 'N wait for a tick', 'nothing to price' |
| Home | no open orders / all pulled | openOrders === 0; toPull 0 | Orders tile | 'no open orders' or 'every copy pulled' |
| Home | export in hand or not | hubState().batch | Shipping tile | shipment count, or a dash with 'None' |
| Home | card stack rare cases | card name, photo, place; width under 768 | deckArt | 'Not Identified Yet', hidden photo, box name only, stack hidden |
| Home | run row rare names | runPlaceLabel; box_former | run rows | 'Free reader run', 'N boxes', '(deleted)', 'Run' |
| Home | changed elsewhere or server back | usePoll, onMatches, onServerBoot, useReadAgainWhenServerBack | Home | reads again by itself, no words |
| My Slabs | loading | rows null and no failure | Slabs skeleton rows | gray line and 8 gray rows |
| My Slabs | empty | rows.length === 0 | EmptyState | 'No slabs yet' with Add a Slab |
| My Slabs | one or many | rows, `never` | verdict line, LedgerRow | '5 slabs. 1 has never sold at its grade.' |
| My Slabs | failed read, with or without old rows | failure; rows null or kept | Refused | notice with Try Again; old table stays if there was one |
| My Slabs | signed out or limited at Card Ladder | cardladder_token_missing / rejected / rate_limited | said, Refused | 'needs you to sign in again' or 'slow down … tomorrow' |
| My Slabs | row with no sales, no read, low trust or no name | row.note, snapshot null, confidence <= 2, label empty | LedgerRow, Conf | 'No sales', blanks, dashes, orange word, 'Unnamed Slab' |
| My Slabs | detail loading, loaded, failed | Read detail / failure | SlabSheet, SlabBody | side sheet; gray rows, or notice with Try Again |
| My Slabs | remove busy, off, failed | removing, removeOff, removeFailure | SlabSheet footer | spinner, grayed with no reason, or notice in the foot |
| My Slabs | removed, undo, undo refused | receipt action; undoRefusalToast | toast, Reason | receipt with Undo; refusal with a hover reason |
| My Slabs | add: empty, reading, refused, done | cert, adding, addFailure, receipt.added / restored | Add sheet, toast | Add grayed; 'Reading Card Ladder'; notice; 'Added / Restored / Updated' |
| Codes | loading | ledger null, no failure | kit Loading | gray blocks |
| Codes | first read failed | ledger null and loadFailure | EmptyState | 'Codes could not be read' with Try again |
| Codes | re-read failed or a box not read | loadFailure, unread | Notice | notice 'as they were last read' or 'Not read: …' |
| Codes | empty, with or without lots | ledger.total === 0 | EmptyState, LotsTable | 'No code cards yet' with Capture |
| Codes | duplicate or unclaimed codes | ledger.duplicates, lanes.unclaimed | `.codes-banner`, fix list | red or yellow banner that unfolds |
| Codes | ledger: no match, masked, shown, part shown, no lots | rows, revealed, showAll, tab | table, EmptyState | 'Nothing matches', 'Showing N of M', 'No Lots Built Yet' |
| Codes | sheet press refused | failure | failureNode | notice with a dismiss cross |
| Codes | read, hand and lot sheets: preview, busy, done, warnings, copy refused | scan, preview, committed, lotPlan, lotBuilt, clip.failed | Sheets, Notice, CodeBlock | figures, notices, 'cannot be undone' red button |
| Unknown address | no such page | route undefined | NoSuchView | 'Nothing lives at this address' with Home and Inventory |
| All four | screen crashed | RouteBoundary error | RouteBoundary | 'This screen stopped' with details, reload, Go home |
| All four | server lost | server === 'offline' | App `.bn-banner` | bottom banner with Retry |
| All four | server restarted or newer build | useServerPresence, useNewerBuildOffer | toast | 'Server restarted'; 'A newer Banchi is ready' with Reload |

## Shared parts drawn by hand here

- figure: app/src/Home.tsx `.home-stage`. The five tiles draw label, number and note by hand, not with the kit's figure part.
- figure: app/src/Codes.tsx `Figure`. A second local figure beside the kit's `Stat`, which the same screen also uses.
- take block: app/src/Home.tsx `.home-deck-address`. Builds the card's place chip by hand in dark-stage style.
- photo: app/src/Home.tsx `deckArt`. Its own frame and crop; no press to enlarge, and a lost photo just disappears.
- card line: app/src/Home.tsx `.home-box`. A different box row from Inventory's `.browse-boxcell`: icon tile, bar size and figures.
- card line: app/src/Home.tsx `.home-run`. Its own run row and date format, saying both the date and the age.
- chart: app/src/Home.tsx `Ribbon`. Hand-drawn SVG with no visible axis or key.
- chart: app/src/Home.tsx `.home-box-bar`; app/src/BoxBrowse.tsx `.browse-boxcell-bar`; app/src/Codes.tsx `.codes-lanebar`, `.codes-product-bar`. Four bar drawings with different sizes, tracks and labels.
- exception row: app/src/Home.tsx `StandingLine`. Its own notice with its own Try Again and tone rule.
- exception row: app/src/Codes.tsx `.codes-banner`. Hand-drawn warning banners instead of the kit `Notice`.
- row state: app/src/Home.tsx `PanelUnread`, `HistoryFootFrame`; app/src/Slabs.tsx `SkeletonRows`. Each screen builds its own loading and failed frames.
- row state: app/src/Codes.tsx `codes-unreadable` EmptyState. A failed read drawn as an empty state, while others use the failure notice.
- words: app/src/Codes.tsx 'Try again'; app/src/App.tsx banner 'Retry'; Home and Slabs 'Try Again'. One act, three spellings.
- words: app/src/Slabs.tsx `dash`; app/src/Codes.tsx `.bn-faint` dash; app/src/Home.tsx '—'. The missing-value mark is written by hand in each place.
- act button: app/src/Codes.tsx empty-state Capture; app/src/Home.tsx Capture. One is outlined and small, the other solid blue and large.
- act button: app/src/App.tsx `NoSuchView` `.no-such-view-door`. Its own large link buttons at 20px type and 56px height.
- act button: app/src/Home.css `.home-more`. Gray bold links ('Browse', 'All') where other links are blue.
- overlay: app/src/Slabs.tsx `Reason`. A second hover tip, kept because it wraps and is read aloud.
- overlay: app/src/Slabs.tsx `SlabSheet`. A side sheet for one item, though D313 (details open under the row) is not yet built.
- this screen only: app/src/Slabs.css `.slabs-table th`. Turns off the kit's small-capital table heading.
- this screen only: app/src/Codes.tsx `.bn-tabs.codes-tabs`. Underline tabs, while other screens switch views with segments.

## Must survive

- Home as it is: greeting, date, Capture button and card stack (D287, his ruling)
- One ranked line that says the most urgent thing, is pressable, and says 'Cannot tell' instead of zero when a read failed
- The red alert and all five stage counts on the first screen at 1440 and narrow
- Box names only, never box numbers; most recently used box first
- Run rows that show box, date, time, card count and stage chip
- Nothing jumps while Home loads: loading frames hold the final shape (D313)
- His Slabs column order, default sort by value, and Card Ladder's estimate with its confidence
- 'No sales' said in words; money in one fixed-width face, lined up
- Remove inside the opened slab, never on a row, with Undo
- Slabs detail: worth, last five sales with links, speed, population, grade ladder with this grade marked
- The page never scrolls sideways
- Unknown address keeps the full menu and offers Home and Inventory
- A clear current-page mark, and names on hover in the icon rail
- Keyboard jumps (comma then a letter) and their key hints on his Mac
- Status as a word plus color; empty states that say what to do next
- Codes stay masked until he reveals them; a reserve names that it cannot be undone

## A test or a look can check

- At 1440 and 720 wide, each slab row shows card, grade and Card Ladder value with no sideways scroll
- Slabs columns keep his order
- Each slab row shows at rest what to press to open it
- The sorted Slabs column has a mark with its direction
- Each slab row prints its grade once
- Every big number on Home has its unit beside it
- No number is printed twice on Home
- With no export loaded, Shipping says so and never shows 'None'
- The Home totals line adds up to the photographed count
- Cards in no box have one word on Home, Orders and Cards to Pull
- No two run rows show the same title without a box or other name that tells them apart
- At 720 wide, runs with work come before the box list
- Home still has the greeting, date, Capture button and card stack
- The sittings strip and box bars have words on screen that say what they show, or are gone
- Bar tracks and the menu fold arrow measure at least 3 to 1 in all four themes
- The sold count and card stack look pressable without pointing at them
- In Carnival, the error color is plainly not the menu pink
- Slabs, Codes and the unknown page share one title line; all tables share one heading style
- Capture looks the same on Home and on empty Codes
- A failed read on any of these screens shows words and Try Again, never zero or an all-done line

## A finger alone

- The key hint in the red line on Home shows even on a touch screen. With his keyboard it is a true hint, so only a tablet meets this.
- Key hints show on a touch phone, which matters only with no keyboard.

## Unknown


## Done since the reviews

- UX-006: main 4bf1b311d: `runsOwingPrice` in app/src/standing.ts leaves out runs that only wait on the send; `stageOf` case 'emit' in app/src/RunsStage.tsx says 'Next: Pricing'.
- UX-011: app/src/Home.tsx Capture tile note reads 'newest: <box name>' (D287; he ruled that Capture asks on a new device and Home's tile says what it shows).
- UX-032: app/src/Home.tsx `HistoryFoot` links the sold figure to #/revenue (`a.home-foot-sold`, D287). The link is drawn like plain text and is absent when nothing is sold.
- UX-047: app/src/tokens.css: --bn-ink-4 is 'NOT FOR TEXT' and --bn-pill-ink-* clear 4.5:1; key hints (.bn-kbd in kit.css) and sidebar labels use ink-3 in light; the sidebar card count is gone.
- UX-039: app/src/Home.tsx Orders tile note is the short form '243 owed, 138 unfilled'; it reads whole in the Dec 25 pictures at 1440 and 820 (app/src/Home.css `.home-stage-note` would still cut a longer one).
- UX-046: app/src/App.tsx `TabBar`: `behindMore` marks More as current, and the button has aria-expanded.
- UX-050: app/src/standing.ts `behind` holds plain sentences with no repeated figure (D287); no such line shows in the Dec 25 Home pictures.
- UX-077: app/src/standing.ts href opens `UNFILLABLE_FACETS` (app/src/orderBuyers.ts); app/tests/home.spec.ts checks '6 unfilled across 3 orders' and that address.
- UX-078: app/src/Pricing.tsx: `picked` starts from `runsInHash()`, so Home's plain #/pricing link shows all runs with work ('Showing all N with work left').
- UX-079: app/src/Home.tsx `orderedBoxes` (most recent first, D287) and `boxDisplayName` (name only, never a number). Checked for this group's screens only.
- UX-090: app/src/kit/overlay.tsx `useOverlayLayer` keeps Tab inside the top layer; Read a Box (Codes.tsx) and Clear Typed Prices (ClearPrices.tsx) are kit Sheets, and the Go To box is a kit Modal.
- UX-139: app/src/Home.tsx box rows end in the bar; the bare total is removed (D287), seen in the Dec 25 pictures.
- UX-159: app/src/Codes.tsx hides 'Read a Box' while the code list is empty, so the empty state's 'Capture' is the one first step.
- UX-163: app/src/Codes.tsx has no lede and the Read a Box sheet says only 'Free.'
