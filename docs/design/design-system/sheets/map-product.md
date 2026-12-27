# The Box Map and Product History: what the new design settles

Read on main 4bf1b311d. 35 points stand, 2 lines are done, 1 are ruled, 6 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| blocks | page frame | Long box rows still run off the right edge with no count or fade, so a box can look complete while hundreds of its cards are hidden. | Keep one row per box (box-map.md 5.2), and show every section or say at rest how many are hidden. | app/src/BoxShelf.css `.shelf-box-body` (sideways scroll, no cue); app/src/BoxShelf.tsx `BoxRow` | both |
| slows | chart | The empty first months are gone, but one early $9.98 point still flattens a year of prices onto the floor, in a chart squeezed into half its card. | Recent prices stay readable when one point is far out, and the far point is marked. | app/src/ProductHistory.tsx `ProductChart` (straight scale from lowest to highest) | both |
| slows | chart | The 30-day chart has no scale for copies or price and its note sits between the bars and the dates, and the long chart below is narrow and flattened. | Both scales are labeled, dates sit directly under the plot, and every chart is drawn by the same rules. | app/src/PriceFacts.tsx `DayChart` | both |
| slows | chart | The gray upright bars on every history chart are named nowhere. | Every mark is named by a key that he can see beside the chart. | app/src/ProductHistory.tsx `Legend`, `ProductChart` (`producthistory-spread`) | both |
| slows | color role | The false note that the market site could not be reached is gone, but the saved history tag is still success green however old it is, with no way to read again. | Age is told in a neutral or warning tone, beside the figures it affects. | app/src/ProductHistory.tsx `HistoryBody` (archive pill `tone` ok) | both |
| slows | exception row | He sees 13 on hand and 6 listed but no box or section, and no press to change the price or list the rest. | Show where the copies are, with a press to reprice or list from the same block. | app/src/PriceFacts.tsx `PriceFactsBlock` (On Your Shelf); app/src/ProductHistory.tsx `ProductSheet` footer | both |
| slows | figure | His own price sits far below and across from Market and Lowest, with no more weight than any other figure. | His price stands beside Market and Lowest, marked as his. | app/src/PriceFacts.tsx `PriceFactsBlock` (Your Price is the last cell of On Your Shelf) | both |
| slows | figure | The block is headed Prices Now, says in small gray text that it was read 3 days ago, and offers no press to read again. | Say the age with the figures and put a press to read them again beside it. | app/src/PriceFacts.tsx `PriceFactsBlock` (Prices Now) | both |
| slows | page frame | Cancel, Confirm, the editing line and Back and Front all scroll away when he works on a lower box. | Keep Cancel, Confirm, the count of changes and the direction in view while the boxes scroll. | app/src/BoxShelf.tsx `shelf-mode-bar`; app/src/BoxShelf.css `.shelf-mode-bar` (not pinned) | both |
| slows | page order | The boxes stand in the order of a box number he never sees, and no line says what the order is. | Show the boxes in an order he can predict, and name it, the same on the map and the box list. | app/src/BoxShelf.tsx `BoxShelf` (`working.map`); server/capture_server.py `do_boxes` (order by hidden box number) | both |
| slows | page order | On the page, prices, 30 days of sales and shelf counts all come before the card they belong to is named, about two thirds down. | Name, set, finish, condition and photo stand directly under the search box, above every number. | app/src/ProductHistory.tsx `ProductHistoryView` (`PriceFactsBlock` drawn before `HistoryBody`) | both |
| slows | photo | The page shows no photo of the card and no card number, only its name, set and condition. | A photo big enough to match by eye and the card number stand beside the name. | app/src/ProductHistory.tsx `HistoryBody` header | both |
| slows | words | Back and Front are written once above the first box at the screen edges, so Front stands over the middle of a cut row and past the end of a short one. | Each box marks its own back and front at its real ends. | app/src/BoxShelf.tsx `shelf-edges`; app/src/BoxShelf.css `.shelf-edges` | both |
| slows | words | Sold 360 and the sales figures never say they are the whole market's sales and not his. | The heading or figure says these are all sellers' sales. | app/src/PriceFacts.tsx `PriceFactsBlock` (Sales, Last 30 Days) | both |
| slows | words | Header dates now match the chart, but each chart is still tagged month, quarter, semiannual or annual while showing a much longer span. | Name each chart only by the span it really shows, with no internal range word. | app/src/ProductHistory.tsx `RangeSection` (`producthistory-machine`), `RANGE_LABEL` | both |
| irritates | act button | Confirm that cannot be pressed is still a pale blue block that draws the eye more than Cancel, which has almost no button shape. | A button that is off looks off and says why beside it, and Cancel looks like a button. | app/src/BoxShelf.tsx `BoxShelf` mode bar (Confirm `variant="primary"`, Cancel `variant="quiet"`) | both |
| irritates | act button | The rare act of rearranging is the only solid blue button on the map. | Layout is a quiet button, because he mostly comes to look. | app/src/BoxShelf.tsx `BoxShelf` (Layout `variant="primary"`) | both |
| irritates | card line | The box name is the same size as each section name under it, so the box he wants does not stand out. | The box name is the largest text in its box. | app/src/BoxShelf.css `.shelf-box-name`, `.shelf-block-name` | both |
| irritates | card line | Set and condition are gray pills here, a line with dots in the search results and printing buttons, and another form on other screens. | One card line, the same on every screen: number, set, finish and rarity in the same places. | app/src/ProductHistory.tsx `HistoryBody` (`Pill`), `PrintingSwitch` (`FactLine`), `ProductSearchResults` | both |
| irritates | chart | Each section has a large fixed width before its count adds anything, so 437 cards can draw longer than 541. | Length follows the card count in proportion, or the tiles make no claim about size (box-map.md 5.2 sets today's floor and ceiling). | app/src/BoxShelf.css `.shelf-block` (width floor 7rem); app/src/BoxShelf.tsx `blockStyle` | both |
| irritates | chart | The charts come as Weekly, Daily, 3-Day, Weekly, so two share a title and the longest one comes first. | Order the charts from newest span to longest with distinct names, or one chart with a span switch. | app/src/ProductHistory.tsx `HistoryBody` (`ranges.map`), `RANGE_LABEL` | both |
| irritates | chart | Each chart has its own price scale with odd steps such as $0.99 and $2.04, so the same height means a different price. | Charts that are compared share one price scale with round steps. | app/src/ProductHistory.tsx `ProductChart` (`lo`, `hi`, `priceTicks`) | both |
| irritates | chart | On his Mac each history chart uses only the middle half of its card. | The chart fills its card at every width. | app/src/ProductHistory.tsx `ProductChart` (fixed 640 by 160 drawing); app/src/ProductHistory.css `.producthistory-chart` | both |
| irritates | color role | Every section is the same gray striped tile, so the map reads like a wall of blocks that are off or still loading, and Back and Front sit tight on the first box. | Boxes and sections read apart at a glance, with cards still drawn as one pattern and not one by one (box-map.md 5.2). | app/src/BoxShelf.css `.shelf-block`, `.shelf-edges` | both |
| irritates | color role | In the two color themes the current-page mark changes color by menu group, using colors close to success, warning and error. | The you-are-here color never borrows a state color. | app/src/App.css `.bn-nav-group:nth-of-type`; app/src/tokens.css `--bn-nav-accent-2` to `-4` | read in code |
| irritates | contrast | Axis text is about 9 px gray and the gray bars are very faint against the card. | Axis text is at least 11 px, and every data mark reaches 3 to 1 in every theme. | app/src/ProductHistory.css `.producthistory-tick`, `.producthistory-spread` | both |
| irritates | exception row | What You Got asks him to start the app with a sales export and gives no press, while the charts above already mark his sales. | One plain sentence says what is missing and gives a press to add it, or the block stays out. | app/src/ProductHistory.tsx `RealizedSection` (not configured) | both |
| irritates | figure | Charts no longer end after the saved history's date, but the page still gives one date for 30-day sales and an older one for the history, without saying why they differ. | One stated data date, with a plain note only where a block is older. | app/src/PriceFacts.tsx (Sales through); app/src/ProductHistory.tsx `HistoryBody` pill, `historyReach` | both |
| irritates | page frame | Eleven boxes run to about two screens in the mode where he drags sections between them, so a move from top to bottom is a long drag that scrolls. | Rows in edit mode are short enough that the boxes are in view together, or the drag has a shorter path. | app/src/BoxShelf.css `.shelf-box`, `.shelf-block-tools`; app/src/BoxShelf.tsx `BoxShelf` autoscroll | both |
| irritates | page frame | No item in the side bar is marked on Product History, and there is no way back to where he came from. | Mark the section it belongs to and give a named way back, while it stays its own address (D227). | app/src/App.tsx route `/product` (`group: 'aside'`), `NavLink` | both |
| irritates | this screen only | Typing a card's name now finds it, but if you type a bare card number and press Enter or Look Up, the page takes it for a SKU and drops the list of matches. | A number typed in the search box must find the card by card number or SKU, and pressing Enter must never throw the matches away. | app/src/ProductHistory.tsx `ProductHistory` (the search field's `onSubmit`, about line 834) | read in code |
| irritates | words | The same clock still marks a card's price history, the list of past runs and an already recorded capture, while Go to shows the product page with a chart mark. | Give each meaning one mark, so price history always shows the chart and the clock means only past runs. | app/src/ProductHistory.tsx `ProductHistory` and `ProductSheet` (icon="history"); also app/src/Pricing.tsx about line 5600, app/src/HistoryFloat.tsx lines 395 and 514, app/src/ReviewQueue.tsx line 1858, app/src/CaptureScreen.tsx line 7435 | both |
| irritates | words | The empty page's lecture is gone, but a card's page still explains how its data is made, with the same long note under every chart and a wordy key. | Name the lines and bars in a few plain words and drop the notes about how the data is stored. | app/src/ProductHistory.tsx `RangeSection` (about line 435), `Legend` (about line 447) and `HistoryBody` (the history-begins line, about line 618) | both |
| irritates | words | The same long sentence about buckets and precision repeats under all four charts, and the key speaks in system words. | Say once, if at all, that older sales are grouped, and name the marks Market Price and Your Sales. | app/src/ProductHistory.tsx `RangeSection` note, `Legend` | both |
| irritates | words | The history start date is mended, but the What You Got table still prints dates like 2026-09-22, and not carried, Per Sale and Can Be Sent still do not say what they mean. | One date form and one age form, and each figure's label says what it counts. | app/src/ProductHistory.tsx `RealizedSection` table (raw day); app/src/dates.ts `saleDate`; app/src/PriceFacts.tsx cells | both |

## Ruled

- The grip and arrow are icons with a name on hover by rule. D288 does not list Move by name, so a clearer mark or a word is still worth putting to him. (D288, repeated actions are labeled icons; docs/specs/box-map.md 'Press the arrow beside the grip ("Move Section")'; his own words: no)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| box map | first read loading | records === null && readFailure === null | Page `Loading` | skeleton rows |
| box map | no boxes | records.length === 0 | EmptyState | one sentence and Capture a Card; no Layout button shown per test |
| box map | first read failed | readFailure with records === null | Retry | Could not read your boxes, Try Again |
| box map | re-read failed, old map shown | readFailure with records | mapUnread in Answer or receipt | This map may be out of date, Try Again |
| box map | viewing, one box or many | mode 'view', working | BoxRow | one row per box, name and card count, Layout button, List/Map/Sets switch |
| box map | box with no sections or an empty section | sections_detail empty, count 0 | BoxRow, .shelf-block[data-empty] | bare row, or small dashed tile |
| box map | entering Layout | entering | Button busy | Layout spins |
| box map | Layout press failed | failure while mode 'view' | Answered | Could not open the layout, closable |
| box map | editing, nothing queued | mode 'edit', !dirty | Page verdict, mode bar | Editing the layout. Drag a section to move it; Confirm off; view switch hidden |
| box map | grip clicked without drag | gripHint | verdict | Drag to move it, or press the arrow |
| box map | changes queued | moves.length | verdict | N changes queued; Confirm on |
| box map | section being dragged | dragging | drop mark, box accent edge, autoscroll | tile tinted, bar at the drop place |
| box map | section lifted by arrow or Enter | lifted, dest null | LiftBar | what moves (this, this and after, whole box, some cards) and which box |
| box map | picking cards: loading, none, a range | lifted.scope 'cards', picked | CardPicker | Reading the cards..., This section holds no cards, or a numbered card list |
| box map | card read failed | sourceRead.failure, destRead.failure | CardsUnread | Could not read the cards, Try Again |
| box map | destination chosen, two boxes shown | pairReady | .shelf-pair, Gap | only the two boxes, with plus gaps; New Box row for a split |
| box map | box already changed in this draft | dirtied | LiftBar buttons | off, with '(already changed)' |
| box map | new box not yet made | record.box < 0 | BoxRow | Confirm before you move these again |
| box map | confirming | busy | mode bar | Confirm spins, Cancel off |
| box map | confirm refused: stale or section gone | code draft_stale, section_gone | Answered via failureTitle | A box's cards changed, nothing applied |
| box map | confirm refused: store busy or other | code store_busy or other | Answered | another save is running, or That layout did not save |
| box map | confirm with no answer | failure.unconfirmed, unsettled | unconfirmedLayoutTitle | says it is not known; Confirm held until the boxes are read |
| box map | confirm with no answer, nothing saved | failure.unsaved | unsavedLayoutTitle | Nothing was moved, changes still queued |
| box map | done: receipt | receipt | MoveReceipt | steps for the hands below every box, Undo (U) and Done |
| box map | undone or already undone | undone | MoveReceipt | Undone. If you moved any cards, put them back |
| box map | undo refused or unanswered | undoFailure | Answer under the receipt presses | the move stands, or check the boxes first |
| box map | newer build offered or server lost while a draft is open | shell; test 'a queued move holds the page' | shell banner and toast | Reload asks first and keeps the draft |
| product | nothing looked up | sku empty, no query | EmptyState | Search for a card to see its history |
| product | searching | state.loading | Loading | skeleton rows |
| product | search failed | state.failure | Notice | server message, warn or danger |
| product | no match | groups empty, did_you_mean | note and DidYouMean | No card matches, with a suggestion |
| product | one or many matches | groups | ProductSearchResults | list of name, set, condition |
| product | price facts loading | facts null, not failed | PriceFactsBlock BLANK | headings and dashes |
| product | price facts failed | failure | FailureNotice in sales block | Prices and sales could not be read, Try Again |
| product | no price ever read | prices null and market null | PriceFactsBlock | No price has been read for this card yet |
| product | market from another day | marketDay | PriceFactsBlock | Market from a day; other prices read then |
| product | no Direct price | prices.direct_low empty | Cell | not carried |
| product | no saved sales history | days empty, !sales_read | PriceFactsBlock | sentence, with Refresh now on Pricing only if on the waiting list |
| product | no copy sold in 30 days | days empty, sales_read | PriceFactsBlock | No copy sold in the last 30 days |
| product | card not on the waiting list | shelf null | PriceFactsBlock | This card is not on the waiting list |
| product | history loading | payload null or sales.loading | Loading | Reading the archive |
| product | history failed: unmatched, unknown card, no history, not in demo, other | historyFailureTitle(code) | FailureNotice | one sentence per code, Try Again where it can help |
| product | saved history or live read | payload.source, through | Pill | green 'Saved history, through' or gray 'Read live, just now' |
| product | one or several printings | printings.length | PrintingSwitch | press chips, or nothing |
| product | other printings unreadable | printingsFailed | UnreadLine | line under the name with a retry |
| product | never sold | never_sold and no 30-day sales | Notice info | No sales are on record for this card |
| product | his sales unreadable | sales.failure | Legend or Notice warn | Your sales could not be read, retry |
| product | chart with no price in period | parsed null | ProductChart | No prices in this period, or the newest price's date |
| product | sales older than the history | beforeHistory | table | date, order, copies, price |
| product | What You Got loading or failed | RealizedSection useRead | Loading, FailureNotice | skeleton, or comparison could not be read |
| product | What You Got not set up | !payload.configured | RealizedSection | Start Banchi with an OrderWand export; no press |
| product | What You Got with nothing to compare | rows empty, no_saved_market, other_conditions | RealizedSection | one sentence |
| product | What You Got with rows | rows | RealizedSection | two notes, three totals, table, what was left out |
| product | opened as a sheet over another screen | openSheet('product') from ProductLink or Go To | ProductSheet | same body, name as title, Open as page (D278 says the sheet is to go, not yet built) |
| both | signed out, or changed on another device | no sign-in read in these files; the map refuses a stale draft, the product page does not re-read | none for sign-in | no signed-out state on these screens |

## Shared parts drawn by hand here

- chart: app/src/ProductHistory.tsx `ProductChart`. own axes, ticks and fixed drawing size; also used by the floating card on Pricing
- chart: app/src/PriceFacts.tsx `DayChart`. second hand-drawn chart with no value axis, its own stretch and its own sentence for a key
- chart: app/src/PriceHistory.tsx `sparkSegments`. third line geometry, for the Pricing row trend
- words: app/src/ProductHistory.tsx `RANGE_LABEL` and app/src/PriceHistory.tsx `RANGE_LABEL`. the same list of chart names kept twice
- words: app/src/BoxShelf.tsx `cards`, `sectionName`, `cardName`. own count and name wording; the kit's section picker writes '1 card' again (kit/index.tsx)
- words: app/src/ProductHistory.tsx `saleDate`, raw `r.day`; app/src/PriceFacts.tsx `shortDay`. four date forms on one page
- figure: app/src/PriceFacts.tsx `Cell` (`.pricefacts-grid`). own stat block: small gray label over a 13 px value
- figure: app/src/ProductHistory.css `.producthistory-realized-totals`. a second stat block on the same page with a larger value and another label ink
- card line: app/src/ProductHistory.tsx `HistoryBody` header, `ProductSearchResults`, `PrintingSwitch`. three forms of name, set and condition; no number or photo
- row state: app/src/ProductHistory.tsx `.producthistory-result`. hand-made button row with its own border and no hover style of its own
- act button: app/src/BoxShelf.tsx `CardPicker` (`.shelf-card`). card rows drawn as buttons that turn solid blue when chosen
- page frame: app/src/BoxShelf.css `.shelf-box`, `.shelf-lift`, `.shelf-receipt`; app/src/ProductHistory.css `.producthistory-range`. hand-made panels with differing radius and edge color
- overlay: app/src/BoxShelf.tsx `Answer` (`.shelf-answer`). own placing of a refusal notice over or beside the presses
- exception row: app/src/ProductHistory.tsx `.producthistory-chart-empty`, `.producthistory-note`; app/src/PriceFacts.tsx `.pricefacts-none`; app/src/BoxShelf.tsx `.shelf-cards-empty`. empty and unset states as bare sentences beside the kit's EmptyState and Notice
- motion: app/src/BoxShelf.tsx `gripHandlers`, `dragHandlers`, `.shelf-drop-mark`. two hand-made drag paths, one from the grip and one from a lifted tile
- this screen only: app/src/BoxShelf.tsx `shelf-edges`. own Back and Front labels, not tied to any row

## Must survive

- One row per box, Back on the left and Front on the right, with section names, counts and the box total together (D264, box-map.md 5.2).
- No money on the map.
- Look first, then Layout: moves are drafted, one Confirm saves them all, Cancel throws them away.
- The receipt that tells his hands what to move, with Undo on U.
- Drag by the grip, with a full keyboard path (Enter, Esc); a drop mark that moves nothing else.
- A move can be a section, several, the whole box, chosen cards, or a split into a new box.
- A failed or unanswered save says what is known, keeps the draft where nothing was saved, and never claims an empty box.
- Product History keeps its own address with the card in it, and search by name, number or SKU.
- One press to switch printings of the same name.
- His sales as diamonds, apart from the market line; a chart's header date equals its right edge.
- Missing data is said in words, not shown as zero; a failed read of his sales does not hide the price history.
- Money in one fixed-width face; blocks hold their size while loading so nothing jumps (D313).

## A test or a look can check

- Map, 1440 and 720 to 820: every section of every box is visible, or its row shows a count of hidden ones at rest.
- Back and Front sit at each box row's real ends.
- Editing, scrolled to the last box: Cancel, Confirm and the change count are still in view.
- With nothing queued, Confirm is not a filled accent block and its reason stands beside it; Cancel reads as a button.
- Viewing the map, Layout is not the strongest button.
- The box name is larger than any section name in it.
- The box order is named on the screen or is plain name order.
- A box with more cards never draws shorter than one with fewer.
- Product: name, set, finish, condition, number and photo are under the search box, above every number.
- His price sits next to Market and Lowest and is marked as his.
- Prices show their age with a press to read again beside it.
- The 30-day sales block says these are all sellers' sales.
- Every chart has labeled price scale, dates directly under the plot, a key for every mark, and fills its card.
- One far-out price does not flatten the other prices on any chart.
- No two charts share a title, and no internal range word is on screen.
- Old saved data is never shown in success green.
- On Your Shelf shows box and section and has a press to reprice or list.
- Product History marks a place in the menu and has a named way back.
- Every date on the page has one form; no 2026-09-22 form appears.
- Every state in the list is drawn, and none moves the presses or blocks he is using when it appears.

## A finger alone

- The narrow rail has no words; a mouse gets each name on hover, and he asked for the icon rail. Its missing current mark on Product History is counted with the menu finding.
- Grip and arrow are 28 px faces with 40 px press areas that overlap by about 8 px; the harm is a finger pressing the wrong one.
- Cancel and Confirm are under 44 px and 8 px apart; under touch the code draws them 42 px, above the 40 px floor.
- The '/' key hint is of no use without a keyboard.
- The search field and Look Up are a few px under 44 under touch.
- Section tiles take the touch gesture, so a finger swipe may not scroll the row; read in code, not tried.

## Unknown


## Done since the reviews

- UX-003: app/src/App.tsx `commands` lists every route in Go to, Product History included (about line 1545), and `CommandPalette` card rows open the product sheet (about line 866); `ProductLink` on Sales (Revenue.tsx), Pricing (Pricing.tsx) and the Inventory card (CardHero.tsx); 'Full History' button in HistoryFloat.tsx. It still has no menu row, on purpose.
- UX-042: app/src/Pricing.tsx now has a search box (FilterBar, matching name, set, number and SKU); app/src/ProductHistory.tsx uses the shared `SearchField`, which says what to type on an empty press; Sales (Revenue.tsx) and the FilterBar lists draw the same `SearchField` (kit/filters.tsx).
