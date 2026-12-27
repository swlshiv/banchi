# Pricing: what the new design settles

Read on main 4bf1b311d. 42 points stand, 32 lines are done, 2 are ruled, 2 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| blocks | figure | The headline counts copies and price changes, but the button counts SKUs and live copies that are in none of the figures (the price changes now add up). | The button counts in the same units as the headline, and every number on it appears in one breakdown that adds up. | app/src/Pricing.tsx `bar` (`.pricing-figures`); app/src/SendCard.tsx `pressCarries`, `MovesPhrase` | both |
| blocks | row state | The tick under Send both lets a card go and swaps in the suggested price, and under Suggested Changes an unticked new copy still goes (an unticked Needs You copy now stays back). | One control says 'use the suggested price' and names both prices, and whether the card goes is shown apart from it. | app/src/Pricing.tsx `offerable`, `offerPrice`, `waitsForTick`; group sentences in `drawn` | read in code |
| blocks | words | When the send also carries cards, neither the button nor the line '5 copies still for sale' says this press takes those held copies off TCGplayer. | The send summary says how many held copies this press takes off. | app/src/Pricing.tsx `bar` figures line and `tally`; app/src/SendCard.tsx button label | read in code |
| slows | act button | A card's name opens its price history everywhere, but from there he cannot go to the card in its box or to its price row. | From any card, one press opens it where it lives, the same way on every screen. | app/src/ProductHistory.tsx `ProductSheet`; app/src/kit/data.tsx `ProductLink` | read in code |
| slows | card line | Each screen still writes a card its own way, and the one shared card line is used in only one place. | A card shows its name, set, number and finish the same way wherever it is listed. | app/src/kit/data.tsx `CardLine`; app/src/Pricing.tsx `PricingRow`; app/src/Revenue.tsx sales tiles | read in code |
| slows | card line | Long card names are still cut with three dots, so the variant is lost. | A name wraps to a second line and is never cut, at 1440 and at 720. | app/src/Pricing.css `.pricing-name` | read in code |
| slows | chart | Two trend lines sit under one 'Trend' heading with no period shown, and the period is only in hover text. | Each trend line shows its period, and its number agrees with the line or says there is no earlier price. | app/src/PriceTrend.tsx `TrendCell`, `Mini` | both |
| slows | color role | In the two color themes gold or amber is used for money, warnings and, in Carnival, also the main button, links and info notices. | In every theme money is plain ink, warning has its own hue, info is cool, and links do not look like warnings. | app/src/tokens.css `--bn-money`, `--bn-warn`, `--bn-accent` in the two color themes; app/src/kit.css `.bn-notice` | both |
| slows | contrast | Card details on rows with all copies listed are still faded to about 3 to 1. | All words read at 4.5 to 1 or better in every theme, and no text is faded to show state. | app/src/Pricing.css `.pricing-row[data-cap='full']` | both |
| slows | figure | No row shows how big a price change is, and 'past your 25% limit' (the word 'capped' is gone) does not say it means the change from his live price. | Each changed price shows its change in percent from the live price, and large ones stand apart and name the limit they pass. | app/src/Pricing.tsx `PricingRow` (Now price, `fieldState`); pipeline/suggest.py `review` | both |
| slows | figure | A suggested price says why the row was picked but not how the price was worked out. | Each suggestion shows its sum, such as market plus 15%. | app/src/Pricing.tsx `ReasonWithFigure`; pipeline/suggest.py `_reason` | both |
| slows | figure | The Lowest column leaves out shipping and does not say so, so it disagrees with 'others list at ... with shipping' on the same row. | The lowest price states its basis, and the row and its reason use the same one or name both. | app/src/Pricing.tsx column header 'Lowest'; pipeline/suggest.py `_reason` | both |
| slows | figure | Nothing beside the Send button says the prices are old; the date sits in a second panel below it in plain ink. | One price age with its Refresh sits with the Send button and is marked when old. | app/src/PricesAsOf.tsx `PricesAsOf`; app/src/Pricing.tsx `bar` | both |
| slows | overflow | In a narrow window Download and Refresh hide behind three faint dots with no button shape. | Download and Refresh stay as named buttons, or the menu button looks like a button. | app/src/Pricing.css `.pricing-bar .send-more-press` under 900px; app/src/SendCard.tsx `IconButton icon="more"` | both |
| slows | page frame | Column names and group names scroll away, leaving bare prices and unnamed lines. | Column names and the current group name stay in view under the send bar. | app/src/Pricing.css `.pricing-caption`, `.pricing-group-head` | both |
| slows | page frame | The whole send card, about 200 to 340px with its notices and an empty band, stays pinned while he scrolls; it lets go only when it nearly fills the window. | Once scrolled, only one slim line with the count and Send stays pinned. | app/src/Pricing.css `.pricing-bar`; app/src/Pricing.tsx `measureBar`; app/src/SendCard.css `.send-unread` | both |
| slows | page order | The send box stays stuck at the top while he scrolls, and takes about a fifth of the Mac window, more when it carries notices. | Only a slim line with the count and the send press stays stuck, and the rest scrolls away. | app/src/Pricing.css `.pricing-bar`; app/src/SendCard.tsx `SendCard` | both |
| slows | page order | The send card, price panel, rule lines, excluded line and search sit above the list, so the first row starts near the foot of the screen. | The first card row starts in the top third, with summaries folded to single lines. | app/src/Pricing.tsx `Pricing` render order: `bar`, `PricesAsOf`, `ruleLine`, value line, `UnreachableLine`, `FilterBar` | both |
| slows | photo | The card picture is 36px wide and nothing shows that a press enlarges it. | The picture is at least twice this size and shows that it opens large. | app/src/Pricing.tsx `PricingThumb`; app/src/Pricing.css `--pricing-thumb-w` | both |
| slows | row state | Only some rows have a tick box under Send, so a typed, rule or floor row does not say if it goes, and a row with all copies listed is only dimmed. | Every row says in words or by one fixed mark whether it goes, waits for a tick, or stays behind, and why. | app/src/Pricing.tsx `PricingRow` (tick cell), `canTick`, `tickableWith`; app/src/Pricing.css `.pricing-row[data-cap='full']` | both |
| slows | row state | A price he did not type still sits in a gray dashed box that looks off, far from the tick that accepts it. | A suggested price looks like an editable price, and the control that accepts it is beside it. | app/src/Pricing.css `.pricing-price[data-answer='suggested']` | both |
| slows | width | In a narrow window the trend lines leave every row and a sentence says to press T instead. | A narrow row keeps a small trend, or a visible press on the row shows it. | app/src/Pricing.css `.pricing-col-trend` under 900px; app/src/PriceMovers.tsx `trendsLine` | both |
| slows | words | A reload icon, "Refresh" (which he approved, but which checks what is live), "Refresh Now" and "Read Again" do different things, and on an empty list "Refresh" opens the mark-down settings. | Each press says what it reads or changes, and no two different acts share a word. | app/src/SendCard.tsx `SendCard` ("Refresh"); app/src/Pricing.tsx `PricesAsOf`, `readLine` and the empty state | both |
| slows | words | Suggested Changes rows are now gray, but every Needs You row still carries a bold amber run-on sentence joined by semicolons. | Short facts sit in fixed places, and amber marks only the one thing that needs him. | app/src/Pricing.tsx `ReasonLine` and the `listed.tone` it gets; app/src/Pricing.css `.pricing-reason` | both |
| slows | words | The send card still says 'Live prices this press changes.' and carries 'Stand Down 29 Orders', which is about shipping and does not say what it does. | The price list is named plainly, and the orders clean-up names its effect and lives with orders or apart from Send. | app/src/SendCard.tsx `PricesList`, `ShippedLine` | both |
| irritates | act button | Three controls look like refresh (the header icon, Refresh and Refresh Now) and nothing says how they differ. | Each refresh names what it reads, and there is no second way to do the same read. | app/src/Pricing.tsx `actions` (`ReloadButton`); app/src/SendCard.tsx 'Refresh'; app/src/PricesAsOf.tsx 'Refresh Now' | both |
| irritates | act button | The eraser that clears typed prices, Undo and reload are bare icons with no word. | Clear Typed Prices carries its words, and Undo says what it will undo or why it is off. | app/src/Pricing.tsx `actions` | both |
| irritates | act button | Secondary buttons still come gray with no edge and white with an edge side by side, and the gray ones sink into dark themes. | There is one secondary button style with a visible edge in every theme. | app/src/SendCard.tsx `send-door` (quiet); app/src/PricesAsOf.tsx Refresh Now (default); app/src/kit.css `.bn-btn-quiet` | both |
| irritates | act button | The filter is a bare funnel here, and 'Show Kept Off (94)' is its own kind of toggle, unlike other screens. | One filter button and one show-or-hide toggle with a count are used on every screen. | app/src/Pricing.tsx `keptPress` and `FilterBar` | both |
| irritates | card line | The condition, set, number and reason on each price row are still 12 pixels, and the small notes are 11. | Anything he must read is at least 13 pixels, and only short labels are smaller. | app/src/Pricing.css `.pricing-meta`, `.pricing-reason`, `.pricing-state`, `.pricing-ref-age` | both |
| irritates | card line | On Pricing the glued dot is gone, but other screens still each draw their own dot with different spacing. | One shared separator spaces the facts the same way on every screen. | app/src/kit.css `.bn-dotline`, `.bn-facts` and the per-screen dot rules | read in code |
| irritates | card line | In the narrow window the card's condition, set, number and rarity break unevenly while space stays empty beside them. | At 720 and 820 each row has fixed lines for name, printing, stock and market. | app/src/Pricing.css `.pricing-meta` and the 560 to 899px row grid | both |
| irritates | color role | In Carnival every second row is plum red and looks picked out. | Rows share one ground with a divider, or a stripe with no red. | app/src/tokens.css `--bn-row-stripe` (carnival-midway); app/src/Pricing.css `.pricing-row:nth-child(even)` | both |
| irritates | contrast | A price box he has not typed in still has a very faint edge, though other boxes and tick boxes are now easy to see. | Every price box has an edge he can clearly see, typed in or not, in every theme. | app/src/Pricing.css `.pricing-field` | both |
| irritates | exception row | Warnings on this screen are drawn as tinted blocks, a bare triangle line and plain sentences. | One notice part with a fixed look per level draws every warning. | app/src/Pricing.tsx `UnreachableLine`, `status`; app/src/PricesAsOf.tsx `.pricesasof-read`; app/src/SendCard.tsx `.send-orders` | both |
| irritates | figure | Home still says 'N ready' with no unit, though it now counts by the same row rule as Pricing. | Home shows the same number with the same unit as the Pricing headline. | app/src/standing.ts `pricingTileNote`, `sendCounts`; app/src/Home.tsx Pricing tile | read in code |
| irritates | figure | The price date is still said twice ('Prices as of' and 'Prices were read'), and a banner is spent only to hold 'Show Every Price' (the live-copy count is no longer repeated). | Each fact is said once, and the price list opens from a small link by the Send button. | app/src/PricesAsOf.tsx `PricesAsOf`; app/src/PriceMovers.tsx `readLine`; app/src/SendCard.tsx `PricesList` | both |
| irritates | figure | The headline count now has its comma, but group counts, the Sales 'priced' line and a typed '42' on a card not yet listed still print bare. | One number format gives every count its comma and every price two decimals. | app/src/Pricing.tsx `commit`, `.pricing-group-count`, `tally`; app/src/Revenue.tsx priced-names note | both |
| irritates | photo | A missing photo is a bare gray square with an icon on a price row, "No photo found" on other small pictures, and a sentence in the large one. | One "no photo" look is used at every size on every screen. | app/src/Pricing.tsx `PricingThumb`; app/src/kit/data.tsx `Thumb`; app/src/CardHero.tsx `AbsentPhotoNote` | read in code |
| irritates | row state | With the kept-off cards showing, releasing one takes its row away at once and the next row slides under the pointer. | A released row stays where it is, marked as released, until he leaves that view. | app/src/Pricing.tsx `keepRow` and `drawn` (the Show Kept Off view) | read in code |
| irritates | words | The same state reads as "2 listed" on a row and as "live" on the send button and the receipts. | One word means on TCGplayer now, and one means sent but not yet there. | app/src/Pricing.tsx `LiveCount`; app/src/SendCard.tsx receipts | both |
| irritates | words | The line still reads '208 in 5 readings not matched', which he cannot parse. | Each excluded group says how many cards, what is wrong and where to fix it. | app/src/Pricing.tsx `UnreachableLine` | both |

## Ruled

- He took the box place off price rows because pricing covers all copies; the photo still opens each copy's place. (No D record; commit f2b284dfe 'Pricing: clean up the Needs you rows' and the comment in app/src/Pricing.tsx `PricingRow` (his review of 2026-09-26); his own words: yes)
- Near Mint stays on every row by his word, a typed row still says You beside a green tick by the spec (not shown as his own pick), and 'of 1' is gone. (D137 Near Mint on every row (September RULINGS.md); docs/specs/pricing-suggest.md section 2, every row says where its price came from; his own words: yes)

## Every state

| Screen | State | Picked by | Drawn by | Today |
|---|---|---|---|---|
| Pricing | first load | loading && table === null, barLoading | Page loading, Loading, tally tiles with pending | skeleton list under a held-height send bar with Send off |
| Pricing | failed read of the list | failure with table === null | empty: Retry | server sentence and Try Again |
| Pricing | empty, nothing ever | roster.length === 0 | EmptyState | 'Empty' with Refresh and Go to Review |
| Pricing | empty, picked batches done | picked.size > 0 | EmptyState | 'Nothing to price in that pick' |
| Pricing | all done | table === null, no failure | EmptyState | 'Everything is sent', or 'Nothing to Price Yet' for an empty table |
| Pricing | empty but the bar is kept | barKept (take-off owed, open receipt, unreadable record, press this visit) | stuckBar over the empty state | send card with its notices above the empty words |
| Pricing | search or filter matches nothing | filtering && order.length === 0 | EmptyState | 'Nothing matches' with a near name |
| Pricing | one row or a few, or an empty group | group.rows.length | pricing-group-head data-empty | group name with 0 and its sentence |
| Pricing | very long list (over 1,000 rows) | rows | pricing-list | every row drawn in one long page |
| Pricing | kept-off view | filterHeld | keptPress and 'Kept Off' group | a group 'No send lists these' |
| Pricing | batch picker open | runsOpen | Popover, PickRuns | floating list of batches |
| Pricing | row: typed price | typeof standing === 'string' | PricingRow pricing-field | solid box with check mark and 'You' |
| Pricing | row: rule, floor or suggested price | data-answer='suggested', fromWord | PricingRow | gray dashed box and a source pill |
| Pricing | row: no price | owesPrice, behindLine, fromWord | ReasonLine, fieldState | 'No market price for your rule. Not in this send.' |
| Pricing | row: waits for a tick | waitsForTick | tick cell and ReasonLine | empty box, 'Tick it to send it.' |
| Pricing | row: all copies already listed | sku.at_cap, nothing_to_add | groupOf heading, data-cap='full' | dimmed row under a heading that says why |
| Pricing | row: kept off | isWithheld(standing) | pricing-held, unlock button | 'Kept off TCGplayer' pill and a short reason |
| Pricing | row: locked | source.locked(sku) | pricing-locked | gray pill with the reason |
| Pricing | row: sent, not yet shown by TCGplayer | sent | fieldState | 'Sent' under the box |
| Pricing | row: saved price no send carries | unsent | fieldState | 'Not sent. Retype it.' |
| Pricing | row: press refused | note | pricing-refusal | amber words under the box |
| Pricing | row: copies held for a disputed read | held_for_read | ReasonLine | added sentence in amber |
| Pricing | row: copies he removed by hand | listing.held_copies | pricing-removed | 'N removed by you' with Unhold |
| Pricing | row: typed price far from market | flagOf drift | pricing-flag | 'N% under market' line |
| Pricing | row figures older than the page | sku.snap_at, ageOf | pricing-ref-age | small amber date under Market |
| Pricing | trend: reading, refused, kept old strip, no sales | TrendRead.kind, kept, ranges.length | TrendCell | skeleton, dash with hover words, or old line with '!' |
| Pricing | history card: loading, failed, no sales | PricingFloat open, mine, salesFailed | HistoryFloat | floating card by the price box; Try Again on failure |
| Pricing | hold panel | holdFor | HoldPanel in Popover, Sheet on a phone | reasons with key letters |
| Pricing | photo opened, or photo missing | openPhoto, image_url | PhotoSheet, PricingThumb | sheet with each copy's place; absent-photo block |
| Pricing | rule sheet, with cards stranded under the floor | ruleOpen, stranded | RuleSheet, BigMoney | sheet with warning notice |
| Pricing | clear typed prices: nothing, waiting for save, failed, undone | clearOpen, going, unsaved, failure, kept clears | ClearPrices; pricing-restore-clear | sheet; then 'Restore N cleared' rows |
| Pricing | save failed | saveFailure | status: SettingsTrouble and toast | notice above the list |
| Pricing | changed on another device or screen | code corpus_moved, suggestion_changed, suggestion_unticked | SettingsTrouble, send card Refusal | 'Read Prices Again', which says what is lost |
| Pricing | batches unreadable, cards waiting in Review, Review count unread | work.skipped, queued, queuedUnread | status: Notice, Retry | warning notices |
| Pricing | cards left out of the list | work.unreachable | UnreachableLine | 'Excluded:' line with links |
| Pricing | price refresh: never, running, failed, skipped | PricesRefreshState | PricesAsOf | one line, progress bar, Try again |
| Pricing | price moves: reading, failed, none, list open | PriceMovers read, open | PriceMovers | summary line with Show |
| Pricing send card | rule or floor change not read back | pricesRead 'reading' or 'unread' | SendCard | Send off; 'Could not read your new prices' with Try Again |
| Pricing send card | nothing to send | empty | RestingLabel | 'Send to TCGplayer' off |
| Pricing send card | take-offs only | takeOnly | RestingLabel | 'Take N Copies Off' |
| Pricing send card | saving, checking, sending, writing a file | phase, running | busy button, send-sending notice | spinner; 'Sending N copies to TCGplayer.' |
| Pricing send card | refused press: retry, refusal, price moved | failure.code, RETRYABLE, confirmable | Retry, Refusal, ResendPrices | titled notice; offer to send again at the live price |
| Pricing send card | TCGplayer signed out, then signing in, failed, saved | isSignInExpired, useSignIn phase, status.on_mac | SignInNotice | notice with a key button and Try again; off when not on the Mac |
| Pricing send card | sent but not confirmed, or file written | send.state 'unknown' or 'written' | SendStanding | amber notice with Take Back time |
| Pricing send card | live, or checked | send.state, check | SendStanding | green notice; gone after a day |
| Pricing send card | not all there | send.state 'short', blocking | SendStanding, OrdersPress | Send off, 'Deal with your last send first.', Send Anyway, Fetch Orders |
| Pricing send card | TCGplayer took fewer cards, or nothing sent | turned_away, stoppedLately | SendStanding | amber notice |
| Pricing send card | staged, rolled back or taken back warning | send.warning | TakenBackWarning | warning with a Dismiss x |
| Pricing send card | Take Back done, partly, or failed | tookBack, undoFailure | Notice, NotTakenBack, Refusal | 'N copies back on the list' |
| Pricing send card | what one send left out | trimmed, gone, disputed, prices_left, left_out, taken_off | TrimList, NotSent, HeldForRead, PricesLeft, SuggestionNotes, TookOff | extra notices under the receipt |
| Pricing send card | more than three open sends | behind.length | OlderSends | 'Show N More Sends' |
| Pricing send card | master-set copies still listed: offer, sent, failed, matches, on the way, signed out, several | owed.owed, viewOf | OwedTakeOffsLine | one line with its own press, or a fold |
| Pricing send card | held copies no send can take off; take-offs unread | owed.unfiled, owed.failure | UnfiledHeld, Retry | 'Take it off at TCGplayer yourself' |
| Pricing send card | a send record cannot be read, armed, released | status.unreadable, armed, freed | Notice | 'Sending stopped' with a two-press release and Undo |
| Pricing send card | sold and shipped but not marked pulled | sold_unpulled | ShippedLine | sentence with Show and Stand Down |
| Pricing send card | send status or live check could not be read | live.unread, live.failure | UnreadSlot, Retry | 'Could not read your last sends, so Send is off.' |
| Pricing live listings (marked-down read) | read open, stale, sent, held, unwritten, failed | readView, staleRead, wasSent, sendHeld, pressTroubles | pricing-bar (its own button), Retry, FailureNotice | 'Send N Prices', or 'Read Again' when older than a day |
| Pricing live listings | reading TCGplayer, settings sheet, read failed or signed out, nothing live | liveBusy, liveSettings, liveFailure | LiveSheet, readLine, Retry, SignInNotice, EmptyState | rule line with Change and Read Again |
| Check what is live (opened from Runs, not Pricing) | waiting for a file, checking, preview, partly, done, failed | busy, report, failure | LiveReconcile | sheet with a two-step press |

## Shared parts drawn by hand here

- take block: app/src/Pricing.tsx `.pricing-held`, `.pricing-locked`. own state pills, not the kit Pill
- row state: app/src/Pricing.tsx `ReasonLine`, `.pricing-flag`, `fieldState`, `behindLine`. four places on one row each word the row's state their own way
- this screen only: app/src/Pricing.tsx `.pricing-field`, `.pricing-input`. own price box, not the kit input (different edge, height and hover)
- this screen only: app/src/Pricing.tsx `BigMoney`. a second own money box for the floor
- act button: app/src/Pricing.tsx `bar`, the barLoading branch. redraws the send card's buttons by hand as a loading twin
- act button: app/src/Pricing.tsx `bar`, the readView branch. own Send button and an icon-only Download, where the send card has a worded Download
- act button: app/src/Pricing.tsx `keptPress`. pressed-state button with a bracketed count, not the hide toggle other screens use
- figure: app/src/Pricing.tsx `.pricing-figures` and `tally`. two different summaries of the same send, one hand-made and one of kit tiles
- figure: app/src/Pricing.tsx `.pricing-group-count`, `tally`, `keptPress`. print raw numbers instead of the shared count format
- card line: app/src/Pricing.tsx `.pricing-meta`; app/src/SendCard.tsx `.send-name`; app/src/PriceMovers.tsx `MoverRow`. three ways to name a card and its printing
- exception row: app/src/Pricing.tsx `UnreachableLine`. bare triangle line, not the kit notice
- exception row: app/src/PricesAsOf.tsx `.pricesasof-read`; app/src/PriceMovers.tsx `.pricemovers-read`. own failed lines, not the kit retry notice
- exception row: app/src/SendCard.tsx `ShippedLine` (`.send-orders`). own sentence-and-buttons row outside the notice part
- overlay: app/src/SendCard.tsx `useFloatingList`, `OlderSends`, `.send-names`. own floating lists, not the kit popover
- overlay: app/src/HistoryFloat.tsx `HistoryFloat`. own floating card
- chart: app/src/PriceTrend.tsx `Mini`. own tiny chart with a hidden period, beside the history card's chart
- photo: app/src/Pricing.tsx `PricingThumb`. own 36px crop
- this screen only: app/src/Pricing.tsx `.pricing-list`, `.pricing-caption`. own grid table with its own header and width rules

## Must survive

- One list with Needs You first, then Suggested Changes, then Going at the Rule; each row's place is fixed at load and no press moves rows.
- The rule and floor said on one line with Change, and the value line that sends costly cards to him.
- Type a price into the box: it selects on focus, saves by itself, shows a check mark, and Enter and the arrows move between rows.
- The history card floats in by itself at the price box, T and the history button open it, and it moves nothing.
- Keep off TCGplayer per row (H) with a reason, Release, and the Show Kept Off view.
- Undo for every write (the U key and toasts) and Restore after Clear Typed Prices.
- One Send that says before the press how many prices and live copies it changes, with every price listed on request.
- After a send, plain receipts: what went live, what did not, Take Back, resend at the live price, and Send held while the last one is short.
- A moved or refused price is never sent unnamed; he confirms it.
- Sign in again right beside the thing that stopped.
- A missing market price is shown as missing, never as zero, and the excluded counts link to where they are fixed.
- Money in one fixed-width face, lined up in columns that sort on press.
- His photo or stock art on each row, opening large with each copy's place.
- A figure the screen could not read turns Send off and says so.

## A test or a look can check

- At 1440x1000 the first card row starts in the top third of the window.
- At 720 and 820 no card name is cut and the page does not scroll sideways.
- Every row shows at rest whether it goes, waits, or stays behind, with no hover.
- No single control both includes a card and changes its price without naming both prices.
- Every changed price shows old price, new price and percent change on its row.
- Each suggested price shows how it was worked out.
- The number and unit on Send match the headline, and the breakdown adds up to it.
- When the press takes held copies off TCGplayer, the summary says how many.
- The price age is written once, beside Send, and looks different when old.
- There is at most one control per kind of refresh, each naming what it reads.
- After scrolling, the pinned part is one line high, and column and group names stay in view.
- Clear Typed Prices, Download and Refresh are readable words at 1440 and at 720.
- A trend with its period can be seen for a row at 720 with the mouse.
- Every count of 1,000 or more has a comma and every price has two decimals.
- All text reads at 4.5 to 1 or better in all four themes.
- In all four themes money is plain ink and a warning, a link and an info notice can be told apart.
- A card picture is at least 72px wide and shows that it opens.
- Rule-priced new copies show a price on the row and are counted in the new-listing total.
- A press, save or refresh moves no row under the pointer.
- Each state of the send (sending, live, short, refused, signed out, unread) is drawn by one notice part.

## A finger alone

- This is only about finger size; the Pricing price box is now 40 pixels tall.
- The claims are 44px sizes, 16px ticks and history and lock buttons 28px apart, which matter to a finger; with his mouse they do not, and the 40px floor (D117) is ruled for Cards to Pull.

## Unknown


## Done since the reviews

- UX-002: app/src/Pricing.css `.pricing-row` --pricing-price-w: 112px; prices read whole in capture/round3/look/shots/look-pricing-1-1440-light.png and the 820 mouse picture.
- UX-017: app/src/Pricing.tsx `LiveSheet`: the form and its press are on screen, and no terminal command is left in any screen text.
- UX-026: app/src/Pricing.css `.pricing-meta` uses --bn-ink-3; app/src/tokens.css gives it #666c76, 4.85:1 or better (dark #838b98).
- UX-027: D278 one product view: app/src/kit/data.tsx `ProductLink` and app/src/HistoryFloat.tsx both draw ProductHistory.tsx `ProductChart`; the old Pricing drawer file is gone.
- UX-031: D273: one press sends and makes live. A downloaded file keeps a receipt in app/src/SendCard.tsx `SendStanding` case 'written', and Home says it too (app/src/standing.ts, 'written, not confirmed at TCGplayer').
- UX-035: app/src/Pricing.tsx `RuleSheet`: the rule choices left the page for a sheet, and Pricing.css `.pricing-tools` wraps.
- UX-045: app/src/Pricing.tsx rule line, `fromWord`, `RuleSheet` and app/src/SendCard.tsx split option all say "floor".
- UX-053: app/src/Pricing.tsx draws no key line; rows use plain words from `fromWord` (You, Rule, Floor, Suggested, Live, No price yet).
- UX-054: D277 Q10: nothing beside Send; app/src/SendCard.tsx keeps 'Split in two files at the floor' under Download, and no shortcut row shows in the Dec 25 pictures.
- UX-057: app/src/kit/overlay.tsx: one header with Close, sheets from the right, footer word Cancel; Pricing's sheets all use it, and history is the floating card of pricing-suggest.md 9c.
- UX-061: app/src/PriceMovers.tsx `trendsLine` says one sentence; app/src/PriceTrend.tsx draws a dash for no sales; there is no Load Trends press.
- UX-070: D313 nothing moves: rule choices live in `RuleSheet`, `PricingRow` keeps its line room per load, and app/tests/stability.spec.ts guards shifts.
- UX-073: app/src/Pricing.css `.pricing-field:focus-within` turns the edge solid accent; case 'the focus ring on a TYPED price field' in app/tests/pricing.spec.ts.
- UX-075: app/src/Pricing.tsx `useUndoHotkey`: U works anywhere outside a field or open layer.
- UX-083: app/src/Pricing.tsx: the floor figure is in the one rule line, and rows carry only the word Floor.
- UX-085: app/src/Pricing.tsx `bar`: the Ready to write panel is gone; one count line and one press remain.
- UX-091: app/src/kit/overlay.tsx `useReturnFocus`: focus goes back to the opener, or the page heading, never to nothing; App.tsx places focus after a screen change (UX-092).
- UX-097: app/src/Pricing.tsx `LiveSheet` footer pins 'Read what is live', with Close in the header.
- UX-105: All counts say 'kept off TCGplayer'; app/src/ClearPrices.tsx asks 'On this list' or 'Everywhere' first and counts the kept-off cards in that choice.
- UX-106: D277 Q8: the value list left Pricing with its four names; the screen says Mark down for marking down.
- UX-107: app/src/Pricing.tsx `actions`: the same icon named 'Clear Typed Prices' at every width (D288 labeled icons).
- UX-109: The 'TCG Market Price: 12.14' tooltip is gone from app/src; app/src/Revenue.tsx says 'no price recorded' and 'N with no price'.
- UX-120: app/src/Pricing.tsx `LiveSheet`: one line, 'Edits live listings. Deletes nothing.', then the form.
- UX-126: app/src/Pricing.tsx empty state: `Retry` with `screenLine(failure)` and Try Again; the 'Waiting on the capture server' sentence is gone.
- UX-131: app/src/Pricing.tsx `HoldPanel` says 'Until you release it, no send lists this card'; Release is the only undo verb.
- UX-135: app/src/Pricing.tsx `actions`: Undo is always drawn and disabled until there is something to undo.
- UX-144: D272 one page width, app/src/kit/Page.tsx, guarded by app/tests/scaffold.spec.ts.
- UX-146: app/src/Pricing.css `.pricing-tools`; the icon presses sit in the page head, and the 820 mouse picture shows no ragged row.
- UX-160: app/src/ClearPrices.tsx: 'Nothing at TCGplayer changes. You can undo this.'
- UX-212: app/src/Pricing.tsx `filterHeld`: Show Kept Off draws only the kept-off rows, under their own heading.
- UX-213: app/src/Pricing.tsx `RuleSheet`: the price rule is now a list of rows in a sheet, unlike a filter bar.
- pricing/A:rule-rows-blank-price, pricing/A:new-total-implausible: server/pipeline_routes.py `_rule_prices` now gives every row its price under a custom rule (pull request 1375); app/tests/pricing.spec.ts 'one price: under a custom rule the field, the send bar and the press carry one figure'; a card the rule cannot price now says 'Not in this send' (`behindLine`).
