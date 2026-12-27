# Sales, Mix and Sets: what the new design settles

Read on main 4bf1b311d. 45 points stand, 6 lines are done, 5 are ruled, 2 rest on a finger alone, 1 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| slows | card line | The One Piece row whose name says 'Near Mint Foil' still has no Foil mark, though Breakdown now files its $499 under 'Finish not recorded' instead of Normal. | A row with no recorded finish says so on the row, or gets its finish from TCGplayer's own record, never from the name. | app/src/Revenue.tsx `isFoil`, `mix` | both |
| slows | card line | The top three show set and rarity, ranks 4 to 10 show rarity only, and the table shows neither. | One card line gives the same facts for a product wherever it appears. | app/src/Revenue.tsx `.revenue-tile`, `.revenue-board`, `.revenue-table`, `MetaLine` | both |
| slows | card line | Names are cut in the top tiles and rows 4 to 10, worse at 820, where the table's two-line cut also hides a Foil mark. | The whole name, number and Foil mark show at 1440 and 720, taking width from the bar. | app/src/Revenue.css `.revenue-tile-name`, `.revenue-table-name`, `.revenue-board li` | both |
| slows | chart | The month bars look like a plain chart, and only hovering hints that a press narrows the sold list to that month. | The bars show at rest that a month can be pressed, and which month is chosen. | app/src/Revenue.tsx `.revenue-month-col` buttons; app/src/Revenue.css `.revenue-month-col` | both |
| slows | chart | The shelf line has no values and no dates on it, so he cannot read when or by how much it moved. | The line shows its start and end dates, its high and low and its latest value. | app/src/Revenue.tsx `HoldingsSpark` | both |
| slows | figure | Each cell is a bare percent with no card count, and the dash has no key. | Each percent shows sold out of captured, and the dash is explained once. | app/src/MixView.tsx `MixCell` | both |
| slows | figure | '0 of 109 in your master set' counts the cards he holds, not the set, 'master set' is never explained, and missing numbers leave no gap. | The count says what it is out of, master set is explained in place, and missing cards are marked once a full checklist exists (the spec leaves that for later). | app/src/InventorySets.tsx `.sets-header`, `markOf`; docs/specs/master-set.md sections 4 and 6 | both |
| slows | figure | Each tile ends in a bare price that never says it is the market price of one card. | The price is named once, with its age, for example 'Market, each'. | app/src/InventorySets.tsx `SetCardTile` | both |
| slows | figure | '3% share' is a share of the whole period's gross, sealed included, even under Singles or one pressed month, and Breakdown states no total and no scope. | Every share names its base, and Breakdown says what it covers and shows a total that its rows add up to. | app/src/Revenue.tsx `pctLabel`, `mix`, `.revenue-mix` | both |
| slows | figure | The shelf value sits among up to six gray notes, '1193' has no comma, and it is hard to tell whether the figure is complete or current. | One line gives the value, its date and only what is wrong, with numbers written like the rest of the page. | app/src/Revenue.tsx `shelfColumn`; app/src/Revenue.css `.revenue-shelf-note` | both |
| slows | figure | The shelf value leaves out all unsold sealed stock, and the screen says only '325 sealed'. | Beside the value it says that sealed stock is not counted, and how many names that is. | app/src/Revenue.tsx `shelfColumn` (`sealed_excluded.names`; the server's `reason` is not drawn) | both |
| slows | overflow | When you open a row, each order number is cut off at the end, which is the part that tells orders apart. | Show the whole order number, or its last few characters. | app/src/Revenue.css `.revenue-detail-table td:nth-child(2) .bn-mono` (14 characters); app/src/Revenue.tsx `s.orderNumber` | read in code |
| slows | overflow | Deep in the long table the column names are gone. | Column names stay in view while rows scroll. | app/src/Revenue.css `.revenue-table-wrap`, `.revenue-table` (no stuck header) | both |
| slows | page order | Finding one card in a set of 109 means scrolling about seven screens, with no search, jump or sort. | Typing a name or number goes to the card, and more cards fit on a screen, still in printed order. | app/src/InventorySets.tsx `InventorySets` (only the set picker and one toggle); app/src/InventorySets.css `.sets-grid` | both |
| slows | photo | The three best sellers are tall card pictures, so the first screen shows no name and no money for any of them. | The top three show name, money and copies on the first screen, beside a whole card picture that is smaller and opens larger. | app/src/Revenue.tsx `.revenue-podium`; app/src/Revenue.css `.revenue-tile-art` | both |
| slows | width | In a narrow window ranks 4 to 10 lose their last sold date while the unlabeled bar stays. | At 720 every ranked row keeps its last sold date, and the bar gives way first. | app/src/Revenue.css `.revenue-board-d` (hidden under 899px) | both |
| slows | words | Sales puts every order that was not canceled under 'Sold', even one you have not pulled yet, while Orders uses 'sold' only for cards already marked sold. | Use one word for paid and another for pulled, the same on Sales and on Orders. | app/src/revenueMath.ts `salesOf`; app/src/Revenue.tsx `SalesView` (heading 'Sold') | both |
| slows | words | The line under gross still ends in 'on the same st...' with free space beside it, so he cannot read what 'up 79%' is compared with. | The whole comparison shows at rest at 1440 and 720 and needs no hover. | app/src/Revenue.css `.revenue-verdict-said`; app/src/Revenue.tsx `compareClause`, `saidLine` | both |
| slows | words | The measure still reads 'Sold of capt...', and the table has no title that says it. | The full measure name shows, on the control or as the table's title. | app/src/MixView.css `.mix-controls .mix-grid`; app/src/MixView.tsx `measureFacet` | both |
| irritates | act button | 'Hide your master set 0' looks live although ticking it changes nothing. | At zero the control is off or absent, and it says what puts a card in the master set. | app/src/InventorySets.tsx `HideToggle`; app/src/kit/filters.tsx `HideToggle` | both |
| irritates | act button | 'Compare to Today's Market' is bare bold text with the reload arrow, sitting like a table heading. | It looks like a button, has its own icon and belongs to the table it adds a column to. | app/src/Revenue.tsx `.revenue-market-refresh` Button | both |
| irritates | card line | Most rows now start with the card name, but some still show the whole catalog line with the game first, and the table rows show no set or rarity under the name. | Every row starts with the card name, with set, number and condition small under it. | app/src/Revenue.tsx `shortProductName` and the `.revenue-table-name` cell | both |
| irritates | card line | A single-copy tile says 'Last copy' and also '1 copy'. | One mark says it, and Last copy stays easy to see because he asked to see it fast. | app/src/InventorySets.tsx `markOf`, `SetCardTile` | both |
| irritates | color role | The table's shading steps are very faint and have no key. | The shading steps are easy to tell apart and a small key says what darker means. | app/src/MixView.css `td[data-heat]`; app/src/MixView.tsx `heatOf` | both |
| irritates | contrast | The arrow that folds the side menu is barely visible, though the whole logo block takes the press. | The fold arrow stands out at 3 to 1 or better in every theme. | app/src/App.css `.bn-brand-chevron` | both |
| irritates | contrast | The only sign that a table row opens is a very small pale arrow. | The open mark is at least 3 to 1 and large enough to see, or the whole row shows that it opens. | app/src/Revenue.tsx `IconButton size="sm"` in `.revenue-disclosure-col` | both |
| irritates | contrast | The Foil mark that tells two printings apart is about 10 px, and notes and labels are 11 to 12 px gray. | The Foil mark and anything he must read are clearly larger than today. | app/src/Revenue.css `.revenue-month-label`, `.revenue-shelf-note`; app/src/Revenue.tsx `Pill size="sm"` Foil | both |
| irritates | exception row | A shared shape with 'Try again' now exists, but Sales still shows a failed shelf read and a failed price read as plain red boxes with no 'Try again' on them. | Every failure has one shape beside the thing that failed, with 'Try again' when a second try can work and none when it cannot. | app/src/Revenue.tsx `SalesView` (the shelf and today's-price `Notice`); app/src/kit/index.tsx `Retry` and `Refusal` | read in code |
| irritates | figure | The Graveyard tabs are gone and there is a shared count badge, but Pricing's 'Show kept off' button still puts its count in brackets. | Draw every count on a button or tab in one style. | app/src/Pricing.tsx 'Show kept off' button; app/src/kit/data.tsx `Count` | read in code |
| irritates | keyboard and focus | The arrow column is now narrow, but its heading is still empty, with no hidden name. | Keep the arrow column narrow and give it a name that is read aloud but not shown. | app/src/Revenue.tsx `th.revenue-disclosure-col`; app/src/Revenue.css `.revenue-disclosure-col` | both |
| irritates | overflow | The shelf now sits near the top, but the table under the best sellers still draws every one of hundreds of rows, so the page is very long and 'Show all 470' repeats what is already below (the record for this layout, D298, keeps the full table). | Show one list that starts with the top rows and opens the rest on one press. | app/src/Revenue.tsx `SalesView`, `products.map` in `.revenue-table` and the 'Show all' button | both |
| irritates | page frame | The total, month bars, shelf and table still sit on the bare page between thin lines, while only the best sellers and the breakdown are in cards. | Give each part of Sales the same boxed section and heading that the other screens use. | app/src/Revenue.css `.revenue-summary`, `.revenue-shelf`, `.revenue-products` | both |
| irritates | page frame | 'Sold', the search and sort, and '470 products' sit on three lines, and the controls stop short of the right edge. | Title, tabs, search, sort and count share one row that ends at the content edge. | app/src/Revenue.css `.revenue-bar-head`, `.revenue-search` | both |
| irritates | page frame | The view switch is larger and under the title on Sales, but small and at top right on Inventory. | One view switch of one size sits in one place on every page. | app/src/Revenue.tsx `Page toolbar={<LensSwitch/>}`; app/src/BoxShelf.tsx `ShelfSwitch` in app/src/Inventory.tsx `Page actions` | both |
| irritates | page frame | 'SHELF' is a tiny spaced label while 'Sold' beside it in the page is a large bold heading. | Sections of one level share one heading style. | app/src/Revenue.tsx `shelfColumn` eyebrow, `.revenue-bar-head` h2, `.revenue-mix` h3 | both |
| irritates | row state | Sales and Pricing now mark the sorted column, but Orders and Inventory keep the sort inside the filter button so you cannot see the current order, and Sales has a second sort menu that uses other words than its column heads. | Every list shows its current sort in view, in one control with one set of words. | app/src/kit/filters.tsx `FilterBar` (`SortControl` inside the filter panel); app/src/Orders.tsx `filterBar`; app/src/BoxBrowse.tsx `FilterBar` | both |
| irritates | row state | The current month is now marked 'Partial' instead of looking picked, but the month bars look like a plain chart until the pointer is on one. | The month bars look like something you can press to filter, even before you point at them. | app/src/Revenue.css `.revenue-month-col` | both |
| irritates | this screen only | The dead X is gone, but Measures is still blue like a filter, and a hidden 'Clear all' takes a grid place, so Sort sits apart at 1440 and wraps alone at 820. | Only controls that narrow the table look like filters, and the layout controls sit in one even row or grid with no hidden gap. | app/src/MixView.tsx `MixView` bar (measure `FilterChips`); app/src/kit/data.tsx `FacetChip` (active when anything is picked), `FilterChips` (draws a hidden Clear all) | both |
| irritates | this screen only | The Copies and Revenue headings still stop 9 to 14 px short of their numbers at 1440. | A number column's heading ends on the same edge as its numbers, fixed once in the shared table. | app/src/kit.css `.bn-table th` (left aligned, outranks app/src/kit/filters.css `.bn-sortth-cell-end`) | both |
| irritates | width | In a window about 720 wide the five period buttons break into two rows. | The period choice stays on one row at the narrow window width. | app/src/Revenue.css `.revenue-period .bn-seg` under `max-width: 767px` | read in code |
| irritates | words | The long opening line is gone, but '0 canceled orders excluded' still shows when nothing was left out, and the refund note is still long, although you ruled that each note shows only above zero. | Show a short left-out note only when its count is above zero. | app/src/Revenue.tsx `SalesView`, `.revenue-verdict-canceled` and `.revenue-verdict-refunded` | both |
| irritates | words | Every sale date still ends in the year, even when the whole period is inside one year. | Leave the year off when every date shown is in the same year. | app/src/dates.ts `saleDate`; app/src/Revenue.tsx | both |
| irritates | words | A search that finds nothing now has a clear button on the count line, but with a month picked the sentence still says only 'in this period' and does not name the month. | Name the month or period that was searched and offer to clear it right there. | app/src/Revenue.tsx `SalesView`, the `EmptyState` title beside `activeBucket` | read in code |
| irritates | words | A few rows still print a whole listing string or the card number twice. | Every row reads name, number once, and finish as its mark. | app/src/Revenue.tsx `shortProductName` | both |
| irritates | words | The summary dots stick to the next word, the set name repeats the picker, and the game reads 'Pokemon' without its accent. | Dots have even space, the set is named once, and each game is spelled one way everywhere. | app/src/kit.css `.bn-dotline`; app/src/InventorySets.tsx `.sets-header`, `gameLabel` | both |

## Ruled

- The record says he picked Direction B (09-23): three picture tiles, rows 4 to 10, then the full list; 'Show all 470' now offers what the list below already holds, so ask him before folding them into one. (D298, Sales rows are per printing (Layout: Direction B); his own words: yes)
- His pick puts On the Shelf in the top band with its own range, but nothing in the record says it must sit as a row between the page's range control and the sold list. (D298, Sales rows are per printing (summary band); D236, unsold stock is valued by SKU (ranges never merged); his own words: yes)
- Every tile keeps two empty mark lines so no tile changes height; D313 itself says he holds it stale and that it limits no design proposal. (D313, nothing moves unless the person moved it; docs/specs/master-set.md section 4 (two mark lines); his own words: no)
- The two dark themes paint a chosen second tab another color, so '6 months' turns orange or pink; he praised mockup H as a whole, and no record shows that he picked this. (docs/DESIGN.md palette slots (chosen tab when it is second); docs/design-refs/h-palettes; his own words: unknown)
- In the dark themes a chosen tab is a solid bright fill like a main button; this comes with the H palettes, and no record shows that he picked this detail. (docs/DESIGN.md palette slots (chosen tab ground); docs/design-refs/h-palettes; his own words: unknown)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Sales | loading | orders === null in SalesView | Page loading | skeleton; range switch held hidden; no shelf |
| Sales | failed read of orders | failure | Retry, then shelfColumn | 'Could not read your orders', Try again |
| Sales | nothing sold ever | sales.length === 0 | EmptyState, then shelfColumn | 'Nothing has sold yet.' |
| Sales | one or many orders, copies, canceled | saidLine, canceled | revenue-summary-lead | one line plus 'N canceled orders excluded', shown even at 0 |
| Sales | comparison absent, zero base, or unfinished period | compareClause (inPrevious null or empty, previous 0, partial) | revenue-verdict-said | clause dropped, or '$X more than', or 'same stretch before' |
| Sales | lines with no usable date | dropped > 0 | revenue-verdict-dropped | a sentence saying they are left out |
| Sales | lines marked refunded or not shipping | refundExcluded > 0 | revenue-verdict-refunded | two sentences under the gross |
| Sales | custom range, empty end, or end before start | period === 'custom', rangeInvalid | revenue-range fields | two date fields; 'Pick an end on or after the start.' |
| Sales | week bars or month bars; strip that scrolls | granularity (60 days or fewer is weeks) | revenue-months | opens at the newest bar |
| Sales | unfinished or zero month | Bucket.inProgress, gross === 0 | revenue-month-bar | stripes and 'Partial'; a flat gray stub |
| Sales | one month or week chosen | activeBucket (URL month) | revenue-month-col aria-pressed | tint, ring and an X; gross stays for the whole period |
| Sales | Singles, Sealed or All; none sold in that view | view, NOTHING_SOLD | Segmented, EmptyState | a title saying none sold |
| Sales | search with no match | products.length === 0, query, nearName | EmptyState with DidYouMean | 'Nothing sold under that name in this period.' |
| Sales | 3 or fewer, 4 to 10, over 10 products, all shown | podium, board, boardExpanded, BOARD_SIZE | revenue-podium, revenue-board, Show all | board and 'Show all N' appear only when needed |
| Sales | photo pending, none, failed, or stock photo | pendingSkus, photos, stockPhotos | RowThumb and CardThumb | empty slot; 'No photo found'; 'Photo did not load' (icon only at small size); a failed photo lookup is asked again |
| Sales | no recorded price, all or some copies | gross === 0, unpriced, priceKnown | revenue-no-price | 'no price recorded', 'no price', 'N with no price', 'TCGplayer sent no price' |
| Sales | product with no name | Product.nameIsSku | bn-mono name | its SKU number as the name |
| Sales | no rarity, sealed, no singles money, finish not recorded | MetaLine, mix | revenue-mix | 'Rarity not recorded', 'Sealed', split bar hidden, 'Finish not recorded' |
| Sales | share under one percent | pctLabel | revenue-tile-money | '<1% share' |
| Sales | row opened | expanded | revenue-detail-row | a small table of orders under the row |
| Sales | today's market: not asked, reading, failed, read, no reading for a name | prices, pricesLoading, pricesFailure, marketCompareOf | compare Button, Notice, Today column | 'Reading…', a red notice, a coverage sentence, 'no reading', each price with its age |
| Sales shelf | loading | holdings === null and no failure | revenue-shelf-hold | invisible placeholder that keeps the height |
| Sales shelf | failed read | holdingsFailure | Notice | 'Could not read what's on the shelf'; only the small reload icon tries again |
| Sales shelf | nothing priced | headline.priced_names === 0 | revenue-shelf-note | 'Nothing on hand has a price yet.' |
| Sales shelf | no readings or too few points in the range | drawnDays === 0, holdingsSegments null | HoldingsSpark empty box | gray box and 'No prices were read over this time range.' |
| Sales shelf | readings left off, old end date, gaps | leftNotes, drawnLast, gap_before | leftRow, HoldingsSpark | gray sentences; 'N days ending DATE'; broken line or dots |
| Sales shelf | changing range or reloading | holdingsLoading | ReloadButton busy | old figure stays; only the icon shows work |
| Sales | changed elsewhere | nothing (no return read on Sales or Mix) | none | not told; figures stay until he reloads or returns to the page |
| Sales, Mix, Sets | signed out of TCGplayer | nothing (these reads are the local store) | none | no difference, as read in code |
| Mix | loading | loaded === null | mix-controls data-held, Page loading | controls dimmed and inert over a skeleton |
| Mix | failed read | failure from stock or orders | FailureNotice | 'Could not read your stock', even when orders failed |
| Mix | no cards captured | mix.cards.length === 0 | EmptyState | 'No cards captured yet.' and a capture link |
| Mix | filters match nothing | table.matched === 0, barClears | EmptyState | 'No cards match these filters.'; Clear all there or in the bar |
| Mix | one row, or many with an All row | rows.length > 1 | mix-table | the All row appears only with two or more |
| Mix | split by a column, or several measures | across, split | mix-table, measure FacetChip | one measure when split; several as columns, no shading |
| Mix | cell with no figure | value === null | MixCell mix-dash | a gray dash with no key |
| Mix | table wider or longer than its frame | mix-frame overflow | mix-frame | first column and head stick; frame takes focus |
| Sets | loading | report === null | Loading cards | 12 card skeletons |
| Sets | failed read of sets | failure | FailureNotice | 'Could not read your sets.', Try Again |
| Sets | no cards on hand | rows === 0 | EmptyState | 'No cards on hand yet' |
| Sets | cards with no set | report.no_set | Select option | 'No set on file' |
| Sets | hide master set on; whole set collected | master=open, shown.length === 0 | HideToggle, EmptyState | 'Every card of this set is in your master set.', Show Every Card |
| Sets | tile marks: last copy, in master set, wanted, two at once, zero copies | markOf, wanted, qty | sets-tile-mark | one or two pills; wanted names the buyer |
| Sets | unnamed card, no number, finish, no picture or broken picture | name, number_display, printing, image_url, failed | SetCardTile, SetCardImage | 'Not Identified Yet', a dash, a finish pill, no image and no words |
| Sets | price still reading or none | prices[sku] missing | Money | a dash for both, so they look the same |
| Sets | prices failed | pricesUnread | FailureNotice beside the picker | 'Could not read the prices.', Try Again |
| Sets | orders unread, with or without prices failed | ordersUnread | OrdersUnreadNotice | yellow notice; no tile shows Wanted |
| Sets | full disk or damaged store | failure code | FailureNotice with body | a sentence saying what to do, beside the picker |
| Sets | pressed tile whose card has no box | card.box === null in openInWalk | Inventory search | opens a search for its name |

## Shared parts drawn by hand here

- chart: app/src/Revenue.tsx `.revenue-months`. hand-built bar chart and filter in one, with no shared chart part
- chart: app/src/Revenue.tsx `HoldingsSpark`, `holdingsSegments`. hand-drawn line with no axis, date or value, apart from the price history charts
- chart: app/src/Revenue.tsx `.revenue-mix-split`, `.revenue-mix-track`, `.revenue-board-track`. three hand-made bar styles on one page, although the kit has a Meter
- card line: app/src/Revenue.tsx `.revenue-tile`, `.revenue-board li`, `.revenue-table` row. three drawings of one sold product with different facts and cutting rules; the kit's CardLine is not used
- card line: app/src/InventorySets.tsx `SetCardTile`. its own order of number, name, pills and price
- photo: app/src/InventorySets.tsx `SetCardImage`. a plain image instead of the kit thumb: no no-photo state and no press to enlarge
- photo: app/src/Revenue.tsx `RowThumb`; app/src/Revenue.css `.revenue-tile-art`. own frame and crop focus; three sizes of treatment, none opens the picture larger
- figure: app/src/Revenue.tsx `.revenue-summary-lead`, `shelfColumn`. two headline figures built by hand with different note styles, although the kit has a Stat
- page frame: app/src/Revenue.tsx shelf eyebrow, Sold h2, Breakdown h3; app/src/MixView.tsx `.mix-group-head`. four section heading styles
- page frame: app/src/MixView.tsx `LensSwitch`; app/src/BoxShelf.tsx `ShelfSwitch`. two view switches in two sizes and two places
- overflow: app/src/Revenue.css `.revenue-table`; app/src/MixView.css `.mix-table`. Mix keeps its heading stuck, Sales does not
- row state: app/src/Revenue.css `.revenue-month-col[aria-pressed]`; kit Segmented, HideToggle and filter chip. 'chosen' is drawn four ways on these screens
- color role: app/src/MixView.css `td[data-heat]`. its own tint scale with no key
- act button: app/src/MixView.tsx empty states. raw link and button with kit class names instead of the kit Button
- act button: app/src/Revenue.tsx compare Button. ghost button with the reload arrow, unlike any other act that adds data
- words: app/src/InventorySets.tsx `gameLabel`; app/src/MixView.tsx `gameWords`. two game namers: 'One piece' against 'One Piece'
- words: app/src/Revenue.tsx `copyWord`, shelf counts; app/src/kit/dataRules.ts `count`. Sales writes its own copy word and prints shelf counts with no comma
- words: Revenue `Retry`, MixView `FailureNotice`, InventorySets `retryLabel`. 'Try again' on Sales and Mix, 'Try Again' on Sets
- words: app/src/Revenue.tsx `.revenue-no-price`. four wordings for a missing price
- this screen only: app/src/Revenue.css `.revenue-period .bn-seg`; app/src/MixView.css `.mix-layout > .bn-filterchips`. page rules that reshape shared controls

## Must survive

- Gross only, never profit; canceled orders left out and counted on screen
- Month bars with their values, the unfinished month marked, and a press that narrows the list and a second press that clears it
- One row per printing with a Foil mark, and finish never guessed from a name
- Missing price, finish or rarity said as missing, never shown as zero; a tiny share reads '<1%'
- A sold row opens under itself to the orders behind it
- Today's market is read only when he presses, and each price carries its age
- On the Shelf loads on arrival and is never added to what has sold; its ranges are never merged
- Sold search by name, set or SKU with 'did you mean', sort by four keys, Singles/Sealed/All
- His own photo first, then the stock photo, shown as a whole card
- Period, search, sort, month, view and Mix layout all live in the address, so reload and back keep them
- The Mix table: rows and columns he chooses, filter choices with counts, stuck first column and heading, a note with card count and date
- Sets grid in printed order with large card pictures; a press opens that card in Inventory
- Sets marks Last copy, In master set and Wanted with the buyer; Hide your master set stays in the address
- Empty and failed reads say what happened and offer the next press
- Late reads and presses do not move the controls (the aim; he may hold the reserved-space method stale)
- Money in one fixed-width face, lined up; no sideways page scroll in a narrow window

## A test or a look can check

- At 1440 and 720 the whole line under gross, with what it compares against, shows with no '...'
- Every share names its base, also with a month pressed or Singles chosen
- Breakdown says what it covers and its total equals the sum of its rows
- The shelf value says sealed is not counted, gives its date, and writes 1,193 with a comma
- The shelf line shows start date, end date, high, low and latest value
- At 1440 on arrival the top three show name, money and copies without scrolling
- At 720 no sold name is cut before its number, and no Foil mark is hidden
- A product shows the same facts in every list, and every ranked row at 720 shows its last sold date
- Scrolled to the last sold row, the column names are still in view
- Each number column's heading ends within 1 px of its numbers
- A month bar can be told as pressable without hovering
- Every Mix percent shows its counts, the dash has a key, and the full measure name reads
- On Mix only true filters wear the filter tint, and no layout control wraps alone at 720
- On Sets, typing a name or number brings up that card
- The Sets price is labeled, and a price still being read looks different from no price
- At zero the master set control is off or gone, and a single copy is said once
- The Sales/Mix and List/Map/Sets switches have one size and one place
- Fold arrow, row-open mark and heat steps are clearly visible in all four themes
- No row shows a raw listing string or a doubled number; summary dots are evenly spaced
- The market compare act looks like a button and does not use the reload arrow

## A finger alone

- The '/' key hint is wrong only on a touch screen; with his keyboard at 720 it is right.
- The icon rail shows a name on mouse hover and is the layout he asked for, so only a screen with no hover loses the names.

## Unknown

- UX-093: The column shift was measured only at phone width (390). No case or change on main (4bf1b311d) names it, the opened row still sits as a table inside the table, and no December 25 picture shows an opened row at that width.

## Done since the reviews

- UX-009: app/src/Revenue.css `.revenue-table-name` cuts the name inside the cell, not the cell; case 'every rule line of the Sales table runs level past the name' in app/tests/revenue.spec.ts; one rule per row in the December 25 pictures.
- UX-036: The Graveyard screen is gone: app/src/App.tsx has no such route, and app/src/DeletedBoxes.tsx holds only the records of deleted boxes (commit 49ff483e9).
- UX-162: The Graveyard line that said 'Read-only' went with the screen: no such route in app/src/App.tsx (commit 49ff483e9).
- UX-043: app/src/kit/data.tsx `Money`; the money-face check in app/tests/text-checks.spec.ts (app/tests/moneyFace.ts) with an empty app/tests/money-face-allow.json.
- UX-110: app/src/Revenue.tsx `HOLDINGS_RANGE_OPTIONS` and `PERIOD_TABS` use the same words; case 'the shelf range uses the page picker words (defect 3)'. The two ranges stay separate on purpose.
- UX-112: app/src/Revenue.tsx `.revenue-month-v` and `.revenue-month-label` put an amount and a month on every bar; seen in the December 25 picture.
