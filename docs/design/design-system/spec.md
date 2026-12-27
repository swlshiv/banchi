# Banchi's design system: one page, one set of parts, one word list, held by checks

The one text that each screen is built to. Code read at `origin/main` 077cc7628.

**How to use it.** Read sections 1 to 6 once. To build a screen, take its row in section 7 and its part of `points.md`: what stands on it today, what must stay, and every state. Beside them: `importers.md` (who draws each part), `contrast.txt` and `contrast-then.txt` (colors measured on every ground), and the sheets in `sheets/`, one for each group of screens: what stood on the app when it was read, with every state.

## 0. What is true today

- The app has tokens, about 80 kit parts and four checks. **The gap is use.** One screen draws `CardLine`, one draws `Location`, none draws `StatusBadge`. Screens draw 94 buttons, 53 links, 43 inputs, 21 pictures, 9 tables and 7 drawings by hand, and 40 screen stylesheets paint for themselves.
- Where a card is, the most important thing in his day, is drawn by four files outside the kit.
- Tokens hold color, space, corner, type size and duration. Weight, layer, ring and most line heights are typed by hand.

So: **no second kit, no new library, and no look that he has not seen first.** Move the place and the copy into the kit, mend the parts that stand, add eight small ones, and close the doors that let a screen paint for itself.

## 1. What each screen does

1. The card or row that he acts on is the largest thing, and it starts in the top third. A summary is one line.
2. A card reads the same everywhere: whole picture, whole name, set, number, condition, finish.
3. A place reads the same everywhere: box name, section, card number in that section, and the neighbors behind and in front.
4. A figure says what it counts and how old it is, and a press on it shows those cards. One figure and one fact stand once on a page. (Home's ranked line may name a tile's figure.)
5. A row shows its state at rest, and shows that it opens. A row in its normal state shows no word.
6. A failed read never looks like an empty list or a zero. A finished list says where work still waits.
7. A press answers at once, and a press that writes moves nothing (his words, September 7 and October 1). How the room is held is open: he calls the method of D313 stale. Undo stays while it makes sense.
8. Details open where he pressed. Hidden content says how much is hidden. A name wraps and is never cut.
9. One thing has one word, one icon and one format. Every mark, shade, symbol and number column is named in view where it is drawn. No machine word, no box number, no subtitle.
10. Handsome in all four looks. Each color has one meaning, and words, marks and edges can be read on every ground.

## 2. The page

**Frame** (`kit/Page.tsx`), beside the menu as today:
1. **Head, one row:** title, view switch, search, filters, counts, one main press. It ends at the content's edge. In the narrow tier it may take two rows. No subtitle, no icon at the title. Where things stand is said here and nowhere else.
2. **Status slot, one line:** the worst thing wrong with the page beside its press, and "and 2 more" when there are more. It holds its room wherever a press or a late read can fill it.
3. **Body,** one fixed gap below the head, an empty state too.

**Rules**
- *First view.* The first thing that he acts on starts above y = 300 at 1440 by 900, and is in view with no scroll at 820 and 720. The screen marks it (`data-bn-first`), so a check can read it. A person confirms that the right thing is marked.
- *Pinned.* One row of 52 px (counts, the main press), the column heads and the group head. It shows no edge until content scrolls under it. On a `bench` the card area stays in view while the list beside it scrolls, and the card's name and picture stay while its copies scroll. A copy's place and its Mark Sold stand on the copy's own row. On `pull` it holds "N Left" and the search, as tall as they need.
- *Scroll.* The page scrolls. A box list, a card list or a buyer list may scroll in its own rail (D289, D304). A rail takes the free height of the window and says how many rows are below.
- *Width.* 1600 at most, one left edge. Two tiers by the width of the content: wide, and narrow under 900. No screen adds a third. 820 and 720 are his half-width window with a mouse and a keyboard, so a desk (D289). Controls grow for a coarse pointer and in a phone's window (D117). They still grow at 720 today, because `tokens.css` asks for 767 where D289 moved the desk to 640: step 1c moves that edge.
- *Narrow.* On Inventory and the Orders walk the list rail stays beside the card in every window of 640 or more (D289). Inside the card area: what to take or decide and where it is, then the picture, then the rest. A column leaves by its stated priority. A name, a price and a grade never leave. The page never scrolls sideways, and no press folds into a menu of dots. Under 640 today's phone layouts stay as they are until question 6.
- *Sections.* A block is a white card with one corner and one heading.
- *Order.* What needs him first, finished work folded last with its count. Box lists run most recent first everywhere and say so (D263): by the last press on a box in this browser, as today, until question 7. A list keeps its own second rule (Home: cards on hand, D287). The walk's sections run most wanted first (D220, D304), stand open, and hold their order while it runs. Inside a section the walk keeps today's order, most to take first.
- *Address.* Every choice that narrows or lays out a page lives there: period, search, sort, month, layout, hide.
- *Defaults, each with a case:* sold copies hidden (D132), no buyer ticked, a box's sections closed on landing.

| Kind of page | Shape | Screens |
|---|---|---|
| `bench` | list rail and one card area | Inventory, Orders walk, Review |
| `list` | head and one list | Pricing, Sales, Shipping, Slabs, Codes |
| `overview` | blocks in a grid; narrow: blocks with work first | Product History, Box Map, Sets, Mix; Home as he ruled (D287) |
| `station` | one job at fixed places | Capture |
| `pull` | one column, large, no rail | Cards to Pull |
| `plain` | one sentence and its presses | unknown address, crash |

**`pull` differs**, for a person who only pulls (D005): large sizes whatever the pointer, contrast 7 to 1, nothing dimmed, no key that sells, no Move, no Retire, no road to another screen, and its own plain sentences.

## 3. The parts

All in `app/src/kit/`. A part that exists keeps its name, but two: `Section` becomes `Group`, because a Section is a stretch of cards in a box, and `StatusBadge` becomes `Status`. **A new prop starts optional. The pull request that moves the last user makes it required and takes the old way out.**

| Part | Job | Today | Takes over |
|---|---|---|---|
| `Page`, `Group` | the frame; one titled block | mend | `PageHeader`, `Toolbar`, `Verdict` |
| `Button`, `IconButton` | a press | mend | 94 raw buttons; variants `quiet`, `tint`, `ok` |
| `TextLink` | words that go somewhere | **new**; `ProductLink` and `OrderLink` become thin uses | 53 raw links |
| `MarkSold` | the sale and its Undo | moves in from `CardLocations.tsx` | `MarkSoldButton`, `UndoSaleButton`, `PullConfirm` |
| `Segmented`, `HideToggle`, `Select`, `FilterBar`, `Tick` | switch, hide, pick, narrow, tick | keep; `Tick` **new** | `Chip`, `SectionPicker`, `SwitchRow`, Codes' tabs, Capture's setup rows, the age tiles of Clear Prices |
| `Field`, `FilePick` | type a value; choose a file | **new**, from `SearchField` and the price box | the other raw inputs |
| `Answer` | an answer on a key | **new** | Review's answers; close, retire and hold reasons |
| `List` | rows, columns, groups | **new**, from `.bn-table` and `SortHeader` | 9 raw tables, about 15 hand rows |
| `CardLine` | name a card | mend | 10 hand card lines |
| `CardThumb` | a card's picture and the one large viewer | mend | 21 raw pictures, 3 viewers |
| `Place` | where a card is | moves in: `PositionLabel`, `PositionBar`, `PlaceNeighbors`, `Location`, `BoxLabel` | 4 place blocks |
| `CopyRow` | one physical copy | moves in from `CardLocations.tsx` | `OwnerRows`, the Fulfiller's copies, the walk's rows |
| `Stat` | a count or a sum | mend | `Tile`, hand figures |
| `Status` | one state word | mend; its words in `kit/words.ts` | the `Pill`s that name a state |
| `Notice`, `Loaded` | wrong, or needs him; reading, failed, empty, old | mend; `Loaded` **new** | `Refusal`, `Retry`, `FailureNotice`, `UnreadLine`, the screens' own branches |
| `Sheet`, `Modal`, `Popover`, `ConfirmSheet`, `kit/settings.tsx` | forms, one choice, a float | keep | `HistoryFloat` |
| `toast`, `Receipt` | a change with its Undo; what a longer act came to | keep; `Receipt` is cut from `SendCard.tsx`, with the forms `post` and `move` | Review's tray, run receipts, the map's receipt |
| `Chart`, `Meter` | a shape of numbers; a part of a whole | `Chart` **new**; `Meter` mend | 7 raw drawings, `StageBar` |
| `NavLink`, `LogWell` | a row of the menu; a machine's text or a masked code | move from `App.tsx` and `RunsLog.tsx` | the shell's own rows, Codes' strings |

Three live pieces stay their screen's own, each with a stylesheet of its own that the paint check names, each showing at rest what a press on it does, and each on `#/gallery`: Capture's (motion lamp, presence meter, settle ring, stage overlay), Home's card stack, and Home's one ranked line.

Three places are kept for work that has no back end yet, and no part is built for them before it has: a **proposal** (what, how sure, why, Accept, Not Now) on a Pricing row, a place to **ask** on Pricing, and one broad fact that answers many cards at the top of Review.

### Page and Group
- One page title, one group heading, one sub-heading, in three sizes, each a real heading. Sheet titles, list group heads and Review's question take them too. Home's greeting keeps its size.
- A folded group says its count with its unit, and is marked when it holds the current card.
- The Orders walk has a title, "N of M Picked" and Stop Walk. Product History marks its place in the menu and names its way back.

### Button and IconButton
- Icon, words, key cap. The key cap is last on every control; an `Answer`'s leading number is the one exception.
- `primary` is the act that he comes to the view to do: one in a view, and none where he mostly reads. On Review it stays Read the N Left (D291). The one press of an empty state is `primary`. Default has a surface and a visible edge; Cancel is default. `ghost` stands inside a row. `danger` has red words. `danger-final` has a red fill and is only the last confirm. One act has one variant everywhere.
- **An icon stands alone** only for the repeated acts that D288 lists and for the presses that stay icons as today (Add Orders and Cards to Pull on Orders, Review's head, Move and Move Section), with a spoken name and a tip. Every other press shows its words: Previous and Next, More, a press that folds a list, a press that clears many values.
- **Off:** `off="Nothing ticked"`. A flat surface, quiet words, no fill, no accent, no hover, the reason in view beside it. A press that leans on a figure that was not read is off and names that figure.
- A press that spends money or cannot be undone keeps its words (D288), names its count (D180) and its cost. A free step says Free.
- Two acts never share a word or an icon. There is one Reload (key R), and its arrow stands on no other press. The market price read, the live listings read and the live check each name what they read, in one word everywhere. After any failed read the press says Try Again. A press that opens settings or another page says so, and one that clears names what it clears.
- A count on a press is drawn by `Count`, never in brackets. Sizes 28, 34 and 40, and 64 for Pull and for Mark Sold on a large card.

### MarkSold
- The sale icon and its key in a wide press, **no words** (his word, September 30). 128 px in a copy row, at the same place on each copy. At rest it has a full-strength icon and an accent fill or edge, so it never looks off. Many on one page do not break "one primary".
- Cash flies on the sale. Undo takes the same place, has no clock, and U presses it.
- States: ready, sending, queued, sold with Undo, refused (the words in its place), result not known (what to check), sold with no Undo here (why), gone.
- On `pull` it has words: Pull in solid ink, and then Mark It Sold in accent appears below it, where a double press on Pull cannot hit it. The words for orders that are being read, and for orders that failed to load with Try Again, stand in that place too.

### TextLink
- Accent words at rest, underline on hover. `to: { card | order | box | product | page | outside }`, and a `download` form. A card's name opens the card where it lives. A buyer's name leads every row about an order and opens the order. A press area covers no words beside it.

### Choices: Segmented, HideToggle, Select, FilterBar, Tick
- One view switch, one place, one size, the chosen item plainly filled. It never wraps: with too many choices it is a `Select`. The printings on Product History are the one exception, because one press changes them (D227). It has a tile form with a count.
- A `Select` shows its whole value. Off, it says why beside it. A typed name that matches nothing offers New. Capture's setup rows are this part with a key; the row shows the section in use, and New Section stands beside it.
- A `HideToggle` carries its count, and is off with a reason at zero.
- `FilterBar` (D311): the word Filter beside its funnel; the sort in words outside the popover, in the words of the column heads; "28 of 1,171 Buyers" with every filter and hide that holds a row back, a default one too. A control that does not narrow, such as a measure, never looks like a filter.

### Field and FilePick
- Label, box, unit, note. The edge is visible in every state.
- `price`: a solid edge for a price that goes with the next Post, a dashed one for a price that is only suggested, on the same ground and ink. The word under it says whose price it is: yours, the Price Rule's, or the one price for cheap cards (its name waits for item 189). **The accept press stands against the box, names both prices and changes the price alone. Whether the card goes is the row's tick.** Focus selects the text, Enter and the arrows go to the next row, a saved price shows two decimals and a check. The history card floats in at the box and moves nothing.
- `search` says in its placeholder what it finds: a name, a set, a number or a SKU. It waits until he stops, keeps the old results while it looks, and offers Did You Mean. Enter never drops the results.
- States: rest, typed, suggested, far from the live price (names the limit), needed, no match, searching, saving, saved, not saved (Try Again), refused, held, locked. `FilePick`: rest, a file over it, reading, refused.

### Answer
- The key number, what differs, the price with its word once, what the press does. The first answer starts at the same height on each card. Keys 1 to 9 and Enter. Hold reasons on Pricing keep letters, because digits type prices there.
- Answers that share a name lead with what differs: the set, then the finish, then the number.
- One list of reasons: Review's close reasons join the retire reasons in `cardState.ts`.
- Answer All keeps its grid of pictures and its one press, which names its count.

### List
- A row: tick, picture, `CardLine` or name, facts, number columns (end-aligned, the head on the same edge), state, press, open mark. The row's press stands beside the press that opens the row, never inside it.
- Heads stay while he scrolls. Each column has a name that is read aloud. The sorted head shows its direction. A price column's head names its basis ("Lowest, No Shipping"); on Slabs the heads keep the names of his list (D320), and the tip names the basis.
- A group head has its name, its count with its unit, and its rule once ("Over $50, tracked").
- An item's details unfold under its row, however tall (his word, December 19). A jump shows some rows before the row that it jumped to. "4 of 13 Cards Shown" when cut, with the unit that it counts. A row that he acted on stays until he leaves.
- States: rest, hover, here (a tint and a side bar; on a copy row a gray rail, because no copy is the one to take, D119), open, ticked, busy, refused (words in the row), withheld, done, gone, not read. No row is faded to show a state, but one: a box with no match in a search.
- A cross-table keeps its first column and its heads stuck and scrolls in its own frame. Under 900 a row has fixed lines. The list draws what is in view, for 50,000 cards.

### CardLine
- Line 1: the whole name, and the Foil mark with its word. Line 2: set, number, condition, rarity. Line 3, only when it exists: the buyer, or what differs. Every line wraps.
- The name is the card's own: the kit strips game, set, number and condition from a listing title. A product with no name shows its SKU. A sealed one says Sealed.
- The finish is the listing's. Another claim reads "You claimed". "Finish Not Recorded" shows only when neither holds. Every card to pull shows its condition and finish.
- One separator, "Last Copy" once. `size: row | card | pull`, `differs`, `match` (marks the searched words, names the field when the row does not show it), `count`, `grade` (once, no year), and a slot for the picture.

### CardThumb
- The whole card in its own shape on one quiet ground: no bars, no glow, nothing on top of it. A size is the width of the card, so 320 is 320 by 447: `row` 72, `tile` 160, `side` 240, `hero` 320 and up. A bench's narrow photo stays 180 (`docs/specs/card-detail.md`). Cards to Pull and Review never go under 320.
- Every size opens the one large viewer (Z; Escape closes) and shows a corner mark. Where the picture is a press for another act (open the card, step, undo, choose) it keeps that act, and Z or the mark opens the viewer. On a row that stands for several copies the viewer lists each copy's photo and place. Review's magnifier stays.
- States: reading, his photo, stock art (says so), "No Photo" with why (not taken, moved, removed, a code that is not shown), "No Picture" (none in the catalog), did not load.

### Place
- Order: **box name, Section 12, Card 8 of 37**. Then one line: the name behind, this card's mark, the name in front, each at a fixed place (his pick of September 25). Then the ruler from Back to Front. "Card N of M" means only the card's number in its section.
- Forms: `line` (words alone), `row`, `block` (the place is the largest text beside the picture, and one press opens the card), `box` (one row for a box with its sections), and `short` for the lists that a count on Review opens, which name a card by its box and its number, as today (his ruling, `docs/specs/identify-engine-pick.md` 10.6).
- Words and mark measure the same thing, the section. **The mark stands above or under a number, never on it**; that ends the pin over an end label, which D155 accepts, and its record is rewritten with it. Numbers are 13 or more. One that would touch another is left out; the end numbers stay. A copy's ruler numbers every section. A row of ruler numbers is headed Sections or Cards.
- The mark wears the palette of the card's rarity (D315) and glimmers for the top tenth by price. Neighbors are live cards still in the box. After a sale: "Sold, was Card 11".
- A `box` row is one drawing on Home, Inventory, Cards to Pull and the Box Map: the name as the largest text, the cards on hand and sold with their units, and a `Meter` of on hand against all its cards with that scale in words. The Box Map draws its sections in place of the `Meter`. The icon stands on a quiet surface, and a section tile never looks off or loading. On the map each box marks its own Back and Front; sections have one height, and widths on one scale across boxes; every section shows, or "+3 Sections"; each count has its unit. While he moves things: dragged, drop gap, new box, empty section, empty box, not yet confirmed.
- States: known, one neighbor, none, failed to load, gone, put back, no place.

### CopyRow
- That copy's photo, `Place`, the buyers in full with their counts, `MarkSold`, Move and Retire. A copy elsewhere shows its address as a `TextLink`.
- Over the copies: the total to take, across sections, said once; and how many of them are in view when some are not. No copy is chosen for him (D279).
- Inventory lists every copy in the order of D132 and scrolls the open card's copy into view; it is not moved to the top. The walk folds the copies of another place behind their count. Every copy keeps its ruler and neighbor names (D304). Four fit at 900 where that leaves room.
- States: here, wanted, sending, queued, sold with Undo, moved ("Now at"), place unknown. Keys 1 to 9 sell, arrows step, U undoes.
- The walk adds the **picture strip**: "4 of 28", never "Pick 4 of 28", which would read as copies to take; the current card marked and in view, sold ones checked, and the count of cards that no box can give.
- On `pull` the line over the copies says that any of them will do. Each copy has its round number, none folds, and its box name, section and card number are its largest text, 32 or more. Two places to pull are whole in view at 1440 by 900. Targets are 44 px and 12 apart.

### Stat
- Value, unit, note. `of`, `asOf` (its age), `filtered` (names the filter), `change`, `open` (shows those cards). It has a unit or a basis ("Market, each").
- A page that several reads feed says one date for its data; a block that is older says its own. An old figure is drawn differently itself, not only its age, and says after how long it is old. The limits stand in one list: the live count 3 days and a market price 1 day, as today, and one for each other kind when its screen moves. A date is never green. The Live figure keeps its still red dot for a reading under three days old.
- A figure that needs several reads shows none until all have answered. Failed to load: the words, with Try Again. None: a dash with its reason in view, or the words ("No Sales").
- Parts add up to their total, and the rest is named. A share names its base. A suggestion shows its sum. The shelf value says that sealed products are not in it. A whole market's sales say so. A note is drawn only when it adds a second number or a unit, and one about what was left out never at zero.

### Status and `kit/words.ts`
- `<Status is="notLive" />`, with a count or a time where the word needs one. `words.ts` holds the word, the icon, the tone and the reason on hover. There is no free text.
- A row that needs an act says the act. A finished row says Done with a check. One exception to the quiet normal row: on Pricing every row says whether it goes, needs a tick or stays, because that is the question there.
- Failed is danger, with its short reason in the row. What needs him is warn. What waits on someone else is neutral.

### Notice and Loaded
- `Notice`: icon, one short sentence, the press that helps. `act` holds one or two presses, or the reason that none helps. Three levels, one look each: info, needs you, failed. It stands beside what failed, never over a control or the camera. Server words stay behind a closed line (his answer of September 23, D269).
- Its forms: line, block, `halt` (Capture: the cause, what to do with the card, the presses; it may cover the stage while the run is stopped), `ask` (two presses, never acts by itself), `job` (the step, the time so far, its press).
- A write with no answer says that the result is not known, and what to check by hand.
- `Loaded` has one branch each for reading, failed, old (data stays and says so), signed out, empty, filtered to nothing (names the filter; Clear, Did You Mean), done, done here while work waits elsewhere, and a server that is gone. A failed read cannot reach the empty branch.
- One outage draws one Notice with one Try Again. While the next read runs, the old content stays, dimmed and dead. A skeleton is only for a first read. A block that is usually absent draws nothing while it reads, and one that was never set up is not drawn.

### Sheets and receipts
- A form or a tool that a press opens is in full view at once, or it is a sheet. A sheet that holds a list pins one row, as a page does. A sheet opens with one sentence on what will happen. No field explains how the app works.
- An act has a confirm or an Undo, not both. A confirm is for what cannot be undone, and names its count. Five stay as they are: Pull, Mark It Sold and Undo on Cards to Pull; a price that TCGplayer moved is named and confirmed; a layout drafted on the Box Map has one Confirm and then an Undo; releasing an unreadable send record is armed by a first press and keeps its Undo; a free preview (Rebind, the live check) stays before its write.
- One toast for each change to a card, always at the same spot, over no control, with one Undo. Review keeps its list of recent answers in place. On `pull` it has no clock.
- `Receipt`: a result line, its figures, one press. As `post`, before the press: three lines, copies that go, prices that change, **copies that come off TCGplayer**. Each opens its list with the old and the new price, and the button counts what they count. After it: failures first, each with its reason and one press, then what went live, then what was left out and why. It stands folded to one line for a day. Take Back stays. As `move`: numbered steps, Undo, Done.
- An open run is `Group`s, one for each step that needs him. There is no step bar.

### Chart and Meter
- `line`, `bars`, `spark`, `split`. The widths of `bars` may mean time (Home's strip of sittings), and the key says so. The title is the span that it shows, and no two on a page share one. A key names every mark. Round steps, words of 11 or more, a start and an end date, the full width of its block.
- Each measure has a scale of its own with its name, and the same measure has one scale on a page. The dates stand right under the plot. A change beside a line is the change between its two ends. One far point is cut and marked. A gap breaks the line. Single sales are diamonds and never joined.
- A bar that filters has an edge at rest, shows its value, fills when chosen and clears on a second press. An unfinished period is striped.
- No note on how the data is made. States: reading, no price in this period (names the newest one), one series not read, too few points.
- `Meter`: the filled part, a track, the scale in words. The track is a surface tone with an edge at 3 to 1, so the fill reads on it. The cap keeps one cell for each allowed listing, and says "1 over".

## 4. States

Every part shows every state on `#/gallery`, in all four looks, with one true line of words under each: no file name, no record number, no date, no history. A component that the kit exports with no specimen fails `gallery.spec.ts` (new; hooks, functions and constants are not counted).

| Level | States | Drawn by |
|---|---|---|
| Page, block | reading, next read running, failed, empty, filtered to nothing, done, done with work elsewhere, old, changed elsewhere, a newer build, signed out, server gone, crashed | `Loaded`, `Notice`, `toast` |
| Row | rest, hover, here, open, ticked, busy, refused, withheld, done, gone, not read, part ("N of M"), no match | `List`, `Status` |
| Press | rest, hover, down, ring, off with its reason, busy, queued, done, refused, result not known | `Button`, `IconButton`, `MarkSold`, `Answer` |
| Field, file | section 3 | `Field`, `FilePick` |
| Figure, chart | known, reading, failed to load, old, zero, none, over | `Stat`, `Chart`, `Meter` |
| Picture, place | section 3 | `CardThumb`, `Place` |

## 5. Tokens and color

| Family | Today | Then |
|---|---|---|
| Color | names and values as today | new names: `--bn-link` (accent), `--bn-track`, `--bn-row-here`, and `--bn-word-ok`, `-warn`, `-danger`, `-live` (the plain tone where it reads on every ground of the look, else today's pill ink). Plain tones are for fills and marks |
| Type size | 10, 11, 12, 13, 14, 16, 18, 22, 28, 36, 48, all in px | the same steps until question 1. A word that he must read is 13 or more, a short label 11 or more, and 10 leaves |
| Weight | about 480 numbers by hand | `--bn-w-text` 400, `-medium` 500, `-strong` 600, `-heavy` 700, `-display` 800 |
| Line height | four tokens; about 150 numbers by hand | the four tokens |
| Layer | about 60 numbers, 19 values | `--bn-z-raise`, `-pin`, `-float`, `-overlay`, `-toast`, `-top`. Step 1a writes the map: each selector, its old number, its new name |
| Ring | an `outline` drawn by hand | `--bn-ring-w` 2, `--bn-ring-gap` 2, inside a scrolling list. `--bn-line-focus` leaves (2.2 to 1) |
| Corner | 4, 6, 8, 12, 16, 18, 22, full, and more by hand | 4, 6, 8, 12, full, and one for a card's picture; 16, 18 and 22 leave with the sheets that use them |
| Finger sizes | `--ff-fs-*` in one stylesheet | the `pull` page sets the same tokens larger, words 20 to 56 as today |
| Picture sizes | by screen | 72, 160, 180, 240, 320 |
| Old names | 25 aliases, `--bn-disabled`, `--bn-page-w-rows` | leave with their last reader |

**Contrast.** Words 4.5 to 1, marks and edges 3 to 1, on every ground, measured as drawn (opacity too). Nearly every failure of today is a word on a tint over a tint. Four rules end that:
1. A selected row stands on one opaque ground, `--bn-row-here`: the accent tint over `--bn-surface`, at 10 % in the two bloom looks (16 % today), with its side bar. The hover of a press on it is opaque too.
2. A tag stands on an opaque ground: its tone's tint over `--bn-surface`.
3. So does a notice, and its quiet words are `ink-2`.
4. The Capture stage is a ground of its own: its quiet words and edges rise until they pass.

Then these text colors change. He sees each before and after first, in one page:

| Look | Text | Now | Then |
|---|---|---|---|
| Light | ok, warn and live words that stand alone | #15803d, #b45309, #d63d2b | the inks that tags have today: #11733a, #a14b09, #a53f12 |
| Dark | quiet words, `ink-3` | #838b98 | #88909d |
| Abyssal Bloom | danger; live | #ff2e6d; #ff5a36 | #ff5f81; #fe6644 |
| Carnival Midway | danger; live | #ff1a63; #ff3b3b | #ff4a72; #fe514b |

- The glow, the fills and the marks keep today's reds.
- A hairline (`line-strong`, 1.4 to 1.7) only divides. What can be pressed or typed into has `--bn-field-edge`.
- Accent is for presses, links and what is chosen. Work that waits on him has one color on every tile, tag and row.
- The current row of the menu wears the accent, never the color of a state. In Carnival the menu's pink stands near the red of an error, the row stripes have red in them, and gold is money, the main press, links and nearly the warning; in Abyssal Bloom money is gold beside an amber warning. All of it stands until question 5.
- Money keeps today's color in each look. The mono face is for money, card numbers, codes and key caps (D221).

**His pick lands here:**

| Drawing | Tokens | Layout |
|---|---|---|
| Pulling cards 4 (one flip through each section) | a hero figure | strip of the section with pictures under the card, buyers at the right |
| Pulling cards 5 (shelf, card, envelope) | a hero figure, one paper color | shelf of boxes on top, envelopes of buyers along the foot |
| Pricing 4 (one card in hand) | none | one open card, its group beside it as pictures |
| Pricing 5 (price through its 60 days) | none | one list, the current row tall with its chart running into the price box |
| One card 4 (a lane for each copy) | a narrow display face; an edge color for each box | copies in lanes by box |

A drawing may break a ruling of his (words on the large Mark Sold) or a rule of `DESIGN.md` (money in green). His pick of the drawing is no answer to that: the build keeps the ruling, and the page item asks.

## 6. Words and formats

`kit/words.ts` is the home of state words, `GLOSSARY.md` of terms, `dates.ts` and `money.ts` of formats. **A row with an open item is a proposal: `words.ts` holds today's word until he answers, and where today has several, each stays where it is.** Then the screen changes there alone; the rename in code, store and docs (D331) is a lane of its own. A state with no row here keeps today's word.

| Thing | Today on screen | Proposed, or settled | Item |
|---|---|---|---|
| put up for sale | Send | Post | 193 |
| on sale now | live | Live | 246 |
| posted, not seen there yet | written, not confirmed at TCGplayer | Not Found Yet | 188 |
| kept out of every Post | Keep off TCGplayer, kept off | Withheld | 239 |
| left out, because TCGplayer has them | held back: TCGplayer already had them | Trimmed | 242 |
| in a box now | On Hand; the hide on Inventory says "In stock only" | settled, both as today | |
| taken for an order | Picked on Orders, Pull on Cards to Pull | one verb for both | 258 |
| copies to take | "Pick N of M" on the walk, "2 of X" on Cards to Pull | settled for Cards to Pull (D279) | |
| sold copy that no box can give | not in boxes, unlocated, Unfillable, short | **Not in Boxes** now, from one key, because three words name one state | question 2 may rename it |
| left without a sale | Retired | Retired | 193 |
| taken out by hand, a reason | Removed on Inventory, Pulled on Review | Removed on both, until he answers | 186 |
| waits for him | Waiting for You, Needs you, Needs a Look, held for you; on Home waiting, to review, in Review | Waiting for You | 232 |
| bought; marked as sold | Sold, for both | asked | 193 |
| no reader has answered | Not Looked at Yet, Not Identified Yet | Not Read Yet | 211 |
| answered, no product | not identified | Read, Not Matched | 221 |
| waits for the paid read | Waiting for a Paid Look | asked | 187 |
| the paid reader | names a model in places | Banchi AI | settled (D331) |
| a fetch that failed | Could not read, not read, could not be read | Could Not Load, with Try Again, because "Read" means one reader's answer | new, asked at step 2 |
| on Pricing: will post; waits for his tick; will not | said by groups and faded rows | Goes, Needs a Tick, Stays | new, asked with Pricing |
| leave a Review card for later; end it with no answer | Skip; Close | asked | 235, 234 |
| a run | Free reader run, or its boxes | its box or boxes, its card count, day and time, from one function for Home and Past Runs; "Free Read" small | 95, 214 |
| a container of cards | Box | Box, as today | 95 |
| to fix a card | Correct Claims, Correct the listing (D252) | "Wrong Card?" changes which card the photo is, "Edit Claims" changes his labels | new, asked with Inventory |
| Stopped, Paused, Counted as listed, Claims, Lock, Price Rule, Reader failed | mixed | as D331 rules | settled |

**Formats.** Money that he reads is $1,234.50; a price box keeps 1234.50, because a press sends what it shows. Counts are 1,171 with their unit, copies or cards (item 163). A change is "▲ $2.29 from $4.17"; on Pricing it also has its percent from the live price. A date is "Dec 26", with the year only when it is not this year; an age is "12m ago"; never both for one moment, but a run's row, which keeps its day. A clock time stays "4:12 PM". A share under one percent is "<1%". An order number is never cut. These change `dates.ts` and `money.ts` in one pull request, with pictures before and after.

Labels, buttons and state words take Title Case (`DESIGN.md` R5); full sentences do not. `GLOSSARY.md` still says sentence case for them (item 193): the pull request that adds `words.ts` rewrites that line. The tab title keeps the two kanji and the screen name in small letters (D275). A notice or a hint is one line; explain on a hover or a confirm. A code or a run id stands only in a fold that starts shut; a SKU that stands for a missing name, and the codes on Codes, are outside this rule. Each icon has one meaning: `ICON_MEANINGS` names 38 of 87 today, and its type then refuses an icon with none.

## 7. The screens

The first thing at 1440 by 900, then what changes for him. What each must keep stands in `points.md`.

| Screen | First | What changes for him |
|---|---|---|
| Inventory | the card and its copies | the same card line, place and copy row as everywhere; the wrong-card fix at the picture, naming its copy; details under the row hold only what the head does not |
| Manage Box (sheet) | the box and its acts | one receipt for each act, one word for each count |
| Orders walk | the card to take, its total, its place | the picture strip; buyers in full; Previous Pick and Next Pick above the copies, with "4 of 28" between them; missing cards last, pictured, each with a press. The rail holds the walk, then the buyers, as he picked (direction C), until his pick among the drawings |
| Cards to Pull | how many are left, then the next card | the box heads its open list once, each section once; name, condition and finish in view at each press; the shown count with its unit above the first card, with a press to the rest and one to the boxes. The neighbor line stays as today until question 3 |
| Review | picture, question, answers together, with no scroll at 820 and 720, where the list of waiting cards stays behind its press, as today | four counts become one line; the place as on Inventory; two presses that say how Skip and Close differ |
| Capture | camera and the Capture press | setup folded to one line, what is still needed said under the press, notices in a held place, the last capture in one narrow place, full or empty. Its speed is measured before and after |
| Pricing | the first card that needs him | one pinned row; each row says whether it goes, needs a tick or stays; one age of the prices beside the Post press; the floating history, which also holds the trend that a narrow row has no room for. Its layout is his pick |
| Past Runs, Paid Read (sheets) | the runs that need him, by next step, each with its press; the cards chosen and what they cost | a run named by its box; finished runs folded; the chosen cards named once |
| Shipping | the three lanes, or one real Choose File | each lane's rule in its head; search by buyer; the ordered cards in the row; the labels that he asked for |
| Sales, Mix | gross with its comparison, months, rows | one card line in all three lists; the top three with name and money in view; the blocks, Show All and the full table stay, his pick of September 23 (D298) |
| Sets | card pictures in printed order | a search by name or number; "Last Copy" once |
| Box Map | one row for each box | every section in view or counted; the edit bar pinned; eleven boxes in view while he moves things |
| Product History | the card, his price, the market | his price in one row with Market and Lowest; where the copies are; a press to Pricing |
| Slabs | the table in his column order | details under the row; no sideways scroll |
| Codes | the counts and the next lane | masked strings in one part |
| Sign-in, Live Check, Clear Prices | the one thing to choose | the same parts |
| Home | as it is (D287) | the same parts under the same look |

## 8. How it is held

Four checks exist. They are rebuilt where this section says so. Nothing else runs: no timer, no tracker, no new process.

1. **`tsc`.** The wrong drawing does not compile: a `Stat` with neither unit nor basis, a press off with no reason, a `Notice` with no act, a `Status` with free text, a `Loaded` with no empty branch. Each holds from the pull request that moves the part's last user.
2. **`make kit-adoption`,** new rules for screens. A raw `button`, `a`, `img`, `table`, `input`, `textarea`, `svg` or heading. An import of a replaced part, from a named list. A card's set name, number, condition, rarity or finish written into the page by hand. And **paint**: a screen's stylesheet or `style` prop sets no color, background, border, outline, shadow, corner, font, letter spacing, decoration, fill, stroke, opacity, filter or layer, cuts no text, and names no `.bn-` class.
3. **`make token-literal-check`** refuses any typed number for a weight, a layer, a line height, a corner and a ring (`outline`, `outline-width`, `outline-offset`), not only one that equals a token.
   Both read stylesheets through one parser, so that they see selectors and every declaration. Always legal in both: 0, none, inherit, transparent, currentColor, a corner of 50 %, a line height of 1, and all of `@font-face`.
4. **The browser checks.** `scaffold.spec.ts` (at 1440, 820 and 720, 900 high): first view, pinned row, one primary, nothing cut without its count, picture sizes. `theme-contrast.spec.ts`: four looks, no known failure. `gallery.spec.ts`: every part, every state, edges at 3 to 1 in four looks and on `--bn-row-here`, and every opened sheet, dialog and float (it opens one sheet today).

**The form of a list.** One entry for each offense: its file, the component or selector around it, and the string or property. No line numbers, and a repeated offense is listed once for each copy. A list only shrinks: `scripts/only_shrinks.py` compares it with the merge base, counted by the rule and what was typed, so a renamed selector or a moved rule is no growth. What an open branch adds after a rule has landed it rewrites; it cannot list it. A screen that has not moved keeps its listed offenses, and a new one is red.

**Outside the rules, by a named constant and not by a list:** `Gallery.tsx` and `Gallery.css`, `SearchField.tsx` and its sheet, the three live pieces, and the kit's own sheets (`tokens.css`, `base.css`, `fonts.css`, `kit.css`, `kit/*.css`). Home's `top` stays listed for good, with its reason; Capture's box number stays until its fix lands.

The words check comes with the words: when an item is answered, `make docs-audit` refuses the retired phrases of that row, from its own list.

Each new rule is shown red on the old code first, for the cause that it names, beside a green control. A guard that is red when nothing is wrong goes again.

What no machine sees: whether the right thing comes first, a new synonym, a wrong number that looks right, a dull page. A person looks at each moved screen, at 1440, 820 and 720, in four looks.

## 9. The order of work

**Nothing waits for a pick or an answer.** Every screen moves in today's layout and wording. A pick or an answer then changes that screen in a pull request of its own. The points that stop him do not wait either: each is a fix on today's parts. Four are at work. The two of the Post press, and the tick that swaps a price (section 3, Field), come after the open Pricing fixes.

**How a part moves.** `CopyRow` and `MarkSold` hold live state (fresh sales, shown undos, focus), so they are moved, not copied: one pull request brings the code into the kit, points every screen at it and changes no pixel, which pictures before and after prove in four looks. The look changes after that, once, for all screens. A part with no such state may stand beside the old one until its last user has moved. No pull request deletes a part that a screen still draws. Each leaves the app whole, names the points that it closes, and keeps every key and every Undo.

| Step | What | Meets |
|---|---|---|
| **1. Hold** | **a** token names, the map of layers, and the check on typed numbers; he sees nothing. **b** the doors: raw elements, replaced imports and paint, each offense listed. **c** the four grounds, the text colors of section 5, and the edge at 640; each state word and each selected or tagged ground points at its token; he sees it first. **d** `#/gallery` shows every part that exists, and the opened states are swept | a, c: `docs/DESIGN.md` (six open branches), `kit.css`. They land when the open fixes have |
| **2. Small parts** | one pull request each: `Button` with `off` beside `disabled`; `TextLink`; `Tick`, `Field`, `FilePick`; `Notice` and `Loaded`; `Stat`; `Status` with `words.ts`; the formats; `Page` and `Group`; and after them the page checks, with today's failing routes listed | `kit/settings.tsx`, `kit/toast.tsx`, `kit.css` |
| **3. Card parts** | **a** `CardLocations.tsx`, `PullConfirm.tsx` and their sheets move whole. **b** `Place`. **c** `CardThumb` and the one viewer. **d** `CardLine`. **e** the new look of the copy row | `BoxBrowse.tsx` (five open branches), `Orders.tsx`, `OrdersWalkPane.tsx`, `Fulfillment.tsx` |
| **4. List parts** | `List`, the choices, `Receipt`, `Chart`, `Answer`: each with the first screen that needs it | `Pricing.tsx`, `SendCard.tsx` |
| **5. Screens** | one pull request for each, which takes every part that it draws, in this order: Inventory with Manage Box; the Orders walk; Cards to Pull; Pricing; Shipping; Past Runs and Paid Read; Sales, Mix, Slabs and Codes; Box Map; Review; Capture; Product History; Sets; the sheets of the sign-in, the live check and Clear Prices; the shell; Home | each its own file |
| **6. The rest of the numbers** | the exact ones (a weight of 600, a line height of 1.4) by a script that can be run again; then layers, rings and corners, with pictures of each open float | when no stylesheet has an open branch |

The first pull request puts this text, `points.md` and the sheets into `docs/design/design-system/`, with no quote of his (D318), no buyer's name and no line numbers. `DESIGN.md` is rewritten with each step: a rule that a check holds is one line that names the check, and a rule that nothing holds stays there or goes, with its reason.

## 10. Questions for him

Each comes with a picture of A and B and one short line, when its step is next, never all at once. None stops a step.

1. **How dense.** On September 7 you asked for your 80 % view at 100 %. Still yes? (Words get as small as they look at 80 % today. D123 put it off.)
2. **One word** for a sold copy that no box can give: Not in Boxes, Short or Missing?
3. **Cards to Pull:** the line "Position: card behind / card in front", or the place picture from Inventory, larger? (Items 136, 138, 142 and 166 fold into it.)
4. **Past runs and forms** still slide in from the side, which you dislike for details. Keep them, or open them in the page?
5. **Colors:** these texts get easier to read, and in the two bloom looks the pink, the stripes and the gold get calmer. Take it, or keep today's?
6. **What does your family member pull on:** a phone, a tablet or the Mac?
7. **Box lists:** the box that you opened last on top, or the one that you photographed last?
8. **Home in the half-width window:** Runs above Boxes?

What he sees before a Post, each row with its change, a review step or both, comes with his pick of a Pricing drawing.

## 11. What a part cannot settle

Work on data or behavior. Each goes to a fix lane, not to the design:
- the sum of a suggestion (`pipeline/suggest.py`), and the reasons of a Needs You row sent apart;
- a printed set code for each answer: the catalog holds none;
- a finish for old sales from TCGplayer's own record;
- when a stack was photographed; when the live check last ran; stopped runs that go on after a sign-in; old runs that can be put away;
- side bars inside a photo file (`_photo_body`);
- a slab's name, set and number apart from its one label;
- a price read for one card, for the press on Product History;
- the full list of a set, so that Sets can show which number is missing;
- the ordered cards and the labels of a Shipping row;
- a "not here" act for the family member: a new act, so his word first;
- the hide of picked rows on the walk, which he asked to have back ("Hide Picked", on the owner list);
- which of two sold totals Home and Sales show (item 185).
