# Pricing by suggestion: one list, one rule, you confirm

**STATUS: MOCKUPS SIGNED OFF. BUILD MAY START.** The owner signed off the one-list mockup,
`docs/design/pricing-suggest/list.html`, and picked the floating history card,
`docs/design/pricing-suggest/history-float.html` (section 9c). Section 4b judges each trigger.
The suggestion limit and the value line are owner settings that start at 25% and $25
(section 5, step 3).

The problem: `#/pricing` has two tabs with two rule systems. Unsent cards use a rule and a
cut-off. Live listings use days unsold, a percent under the asking price and a dollar cap. One
price line has many names. The price field does not say whether a price came from the rule or
was typed. Old live listings drift from market and nothing says so. The owner called the tools
"bad and unintuitive".

---

## 1. The owner's rulings

| Question | Ruling |
|---|---|
| Rows shown before a send | **Every row, made clearer.** Not an exceptions-only list. |
| Live listings follow the market | **Suggest, the owner confirms.** No live price moves without a press. |
| Triggers for a suggestion | **All four are candidates**: market moved, unsold for N days, undercut by others, card selling fast. Each is judged with mockups before the build. |
| How far one suggestion may move | **A cap both ways.** Moves inside the cap go in the one-press batch. Bigger moves show apart and need a tick. |
| List layout | **One list, groups on top**: Needs you, Suggested changes, Going at the rule. |
| The rule's anchor price | **Measure first.** Count which anchor, per value band, best matches the owner's typed prices. Then pick. |
| Value bands | One of several aids. Not the whole answer. |
| The floor | **The owner sets it.** The repo holds no derived floor figure. |

## 2. The model

- **One list** holds new copies and live listings. The Unsent and Live tabs merge.
- **One rule** prices both. It starts from Market, the measured anchor (section 5, step 1), and
  clamps to the owner's floor.
- **A suggestion** is a proposed price for a live listing. A trigger raises it. It carries a
  reason in words, such as "market up 18% since listed" or "unsold 14 days".
- **Every row says where its price came from**: Rule, You (typed), Floor, Suggested or Live. "Live"
  marks a live listing with no reason to change: its price is the one set when it was listed. "Live"
  is the orchestrator's pick, reversible, not an owner ruling.
- **Send** is one press. It sends new copies, kept suggestions and typed prices together.
  D273 (one press sends listings live) still holds. A named price whose live price TCGplayer moved since
  the screen drew it stays out of the file and is named (`live_moved`), and the rest goes. The card then
  names each card left out and shows TCGplayer's price now. For price-only rows, one button sends your
  prices again with those live prices named: `Send $Y` for one card, `Send these prices` for several
  (`app/src/SendCard.tsx` `ResendPrices`). A row that adds copies gets no button, because it cannot go
  without its run. A press with nothing else to send refuses `price_refused` and asks per card
  ("TCGplayer shows $X now. Send $Y?").
- **The bar says what the press does before it.** One value (`app/src/SendCard.tsx` `PressCarries`) holds the
  copies that go, the prices that change, the live copies that move and the held copies that come off. The
  headline, the figures, the tiles, the press and its lists draw it, and the press posts it. The press counts
  copies and price changes, never SKUs, and names the copies that come off. From 640 wide up to a column of 899 the press leaves those
  copies out, and the line or the tile beside it says them. "Show" beside that count lists them by card.
  A take-off that is not confirmed, or was turned away, reads as copies that may still be for sale, until a live read
  settles it or finds it still for sale (`taken_off_outstanding`). A price change named as having no file leaves the
  counts and the press, and the card names it, until he picks other batches or reads the list again. A batch that a
  send empties does not change what he picked, so the price stays out. After a rule press, the price list's line says
  how many more price changes a reload adds, from any group: not a card kept off, an unticked listing or a saved
  price. The Review warning counts
  each card of the loaded batches once. A mark-down read of several batches draws no Review warning. Send is off
  while a send record, or the list of what comes off, cannot be read. A typed price on a
  live listing outside the loaded batches goes with the send, and a published send saves it as the card's price
  where a copy of the card is still in a box.
- **A kept suggestion drifts a few cents between the draw and the press** (TCGplayer's market moved 45 of
  1409 rows in 16 minutes). The press rebuilds each one. Within the larger of 5% or $0.05 of the drawn price
  (`sendguard.SUGGESTION_DRIFT_FRACTION`, `SUGGESTION_DRIFT_DOLLARS`) it goes at the fresh price and the answer
  names it under `moved`. A suggestion that changed further, or is gone, stays out and the answer names it under
  `left_out`; the rest still go. A press left with nothing else refuses `suggestion_changed`. A kept suggestion
  in a game no run of the send files goes as a price-only row of its own game. A kept suggestion on a card with
  new copies is judged the same way, and a card left out keeps its new copies back. A card left out whose run has
  copies to add, has live copies and has a saved price other than TCGplayer's has no box on its row: it is named
  `saved_price`, with both prices and no advice to tick. The send card says that sending again adds its new copies and
  moves its live copies to the saved price, and that typing TCGplayer's price keeps it. With a typed quantity of 0 a
  second send does neither, and the card says only that typing a price sends a new one. The screen clears the typed
  quantities that the press carried, as they stood at the press. It keeps one that the press did not carry (the card's
  run was not picked, the card waits for a tick or a price or is kept off, or the figure was typed since), one that the
  answer names under `left_out`, and one that it keeps back as `live_moved`. It keeps a typed 0 on a card with live
  copies until a send takes that card's price; a press that sends left-out prices alone clears no quantity. Under a
  refusal whose own cause still stands (`app/src/SendCard.tsx` `CAUSE_STANDS`) the card says who was left out, and
  nothing about sending again. Once the send is published, the price that went is saved as the card's price (D273).
  It is marked `source: "suggested"`, so no rule for typed
  prices reads it as typed: the mass-clear leaves it, "Mark down" does not skip it, the Live tab does not send it, and
  its row reads "Suggested", or "Last Sent" where today's suggestion is another figure.
- **A tick on a suggestion is kept** (the owner asked that ticks save, so he never re-ticks). `POST /pricing/ticks`
  keeps `{sku: {price, on, group, asking}}` in `inventory/pricing-ticks.json`, beside `prices.json` and not in it, so a tick moves no
  corpus revision. It answers `ticked`, the tick of each card sent as it is now kept (`null` for a dropped one), and the
  screen lays that on its rows: a kept tick reads no worklist, unless another tab or device changed the kept ticks
  since the screen last laid them (`moved`), and then the worklist is read. `price` is the suggested price the press was made against, `asking` is the price TCGplayer showed
  then, and an untick is kept too. A kept tick holds while the row's suggested price and, for a tick, its asking price
  are each within `sendguard.drift_allowed` of those (the same tolerance a send applies to a drawn price), and
  `GET /pipeline/pricing` says so per row as `ticked`; past it the row reads as not yet ticked, in its group's own
  start. So a price the owner set by hand on TCGplayer is not overwritten on an old tick. An untick keeps holding when
  the asking price moves, and a tick kept with no asking price holds nothing. A send leaves out a row that has no tick to
  go on: an untick that holds, or a Needs you row drawn ticked with no kept tick that holds. It says the tick was taken
  off (`unticked`) only for a kept untick, or a tick that a press dropped since the server started. Any other such row
  reads as no tick held (`no_tick`). A row left out this way keeps its new copies back too. A press left with nothing
  refuses `suggestion_unticked`. The limit check does not judge a row with no tick to go on. A refusal made after a row
  was left out names it under `left_out`. The screen then drops its own press on a row named for its tick, and offers
  no second send of its price. A send carries the revision of the typed
  prices the screen read, and refuses `corpus_moved` when they were saved since. On the screen, an untick pressed in this visit stands until the next
  load, whatever a saved floor does to the price. A send forgets the ticks of the SKUs it priced, and clearing the price
  typed over a suggestion forgets that SKU's tick. Departs from: the screen's comment that "only a hold is ever
  stored" for a live listing, a code comment and no decision record. It stays true of a price typed on a listing
  with no copy in a box. One typed on a card a run holds is saved with that card. A visit is the life of the tab (D273):
  a move to another screen and a reload of the tab keep a price typed on a live listing, and the next send carries
  it. It stops being typed once a published send carried it, the owner took it back, its listing left the list, or
  TCGplayer shows that price. A download and a send without it keep it. For a card a run holds, a price that another
  tab or device saved over it is drawn as a saved one, not as typed. Where TCGplayer's price changed since it was
  typed, the row says "Not sent: new TCGplayer price" and does not send it by itself. It goes once it is
  typed again, or on a Send press of the refusal or left-out note that names both prices. A price typed while no loaded
  batch held the card is saved once a batch holds it, unless a price or a hold was saved for the card since. A later
  visit (a new tab) draws a saved one in the field,
  says "Not sent. Retype it." under it and sends nothing for it: the suggestion starts unticked unless a tick is kept, and its figure is on the reason line. A sent suggestion drawn that way never says so and asks for no typing: it says "Down from" or "Above the live price" against TCGplayer's price, and nothing where the two agree. A price that a send or mark-down took says
  "Sent" there instead (`sent_price`, off the press's receipt), also after a reload and on another device, until TCGplayer
  is read after its publish wait and still does not show that price (`sent_read`). So
  a price typed over a ticked box forgets the tick, and a tick over a typed price puts the suggestion in the field
  instead of it. A release puts back the price a hold replaced for the next send, and forgets the tick. A restore of
  cleared prices draws each as saved, or as typed where it was typed this visit. On a later visit, a saved price that
  is TCGplayer's or the suggestion's changes nothing. So D168 (typed prices clear by press) is untouched: a tick is no answer, the mass-clear does not reach it, and it
  lapses by price drift and never by a clock. A new copy of a listed card that shows the suggestion takes
  the same kept tick. A price saved on such a copy can keep it from the suggestion. Where a tick is kept, a clear or an
  erase of that price gives the suggestion back in the same visit, in the group the row is in. Not covered: the tick on a new copy under Needs you with no suggestion to hold it against,
  which is held for the visit, and only while the figure on its row is the one it was pressed against.
- A suggestion may raise a price, up to the cap. The owner reopened D107 (a typed price goes
  either direction, and only the rule never proposes a raise) for it: section 5, step 4.
  D100 (never delete to lower a price) stands.

## 3. Groups, top to bottom

1. **Needs you.** No market price, a move past the cap, or a card at or above the value line.
2. **Suggested changes.** Live listings with a suggestion inside the cap, ticked by default (section 2 names the
   saved price that starts one unticked).
3. **Going at the rule.** Everything else. It is still on screen, and each row shows its source.

## 4. Data each trigger reads

| Trigger | Data | Exists today |
|---|---|---|
| Market moved | Market at listing day against market now | Yes. The daily catalog read and the price archive (D219, the archive never deletes). The archive sweep runs only on a press (DEBT32, the archive sweep stays a press). |
| Unsold for N days | Listing age and the last sale here | Yes. `first_seen_live` and the order ledger (D109, listing age). |
| Undercut by others | Low With Shipping | Yes. Stored, and read by no rule. |
| Selling fast | 30-day market-wide units sold | Yes, for listed cards. It is market demand, not this listing's sales. A held card that is not listed gets no daily read (DEBT69, the price refresh schedule). |

## 4a. How often each trigger fires

A read-only count over the owner's store and the newest live export, from the main checkout. No
network, no spend. The store held 914 live listings. The export gives our asking price for 901
of them. A live market reading exists for 498. Thresholds here are samples for the count, not
proposals.

| Trigger | Sample threshold | Fires on | Out of |
|---|---|---|---|
| Market moved | 10% / 15% / 25% from listing day | 316 / 244 / 149 | 480 with a reading and a history |
| Unsold for N days | 14 / 30 / 45 / 60 days | 901 / 745 / 383 / 0 | 914 |
| Undercut by others | Low With Shipping 5% / 10% / 20% under ours | 24 / 20 / 15 | 498 with both prices |
| Selling fast | 5 / 10 / 30 units sold market-wide in 30 days, ours under market | 12 / 12 / 10 | 498 |
| Past a 25% cap | market more than 25% from our asking price | 347 | 498 |

Two facts shape these numbers. The listings arrived in waves: 383 first went live on one day
and 370 on another, and no listing is older than 45 days. So none fires at 60 days today, and
the whole first wave crosses 60 days on one day. And `sold_here` reads 0 on every live
listing, so "unsold" here is an upper bound. That is by design: `store/master.py`'s
`Listing.observe_live` resets `sold_here` at each newer live reading (D115, the sale counter holds
only sales since the last reading). The unsold trigger reads the last `sold` event instead.

## 4b. Judgment of each trigger

The owner rules on each from the mockups (`docs/design/pricing-suggest/list.html`). These are the
recommendations.

- **Market moved: keep, as the main trigger.** It is the one signal with volume and meaning.
  At 15% it fires on about half the listings with data, so the cap matters: 149 move more than
  25% from listing day, and 347 sit more than 25% from market now. Those land in Needs you. Each row says the direction and the sold range behind it.
- **Unsold for N days: do not keep alone.** By age alone it fires on 745 of 914 at 30 days, and
  a whole wave crosses any threshold on the same day. It says "time passed", not "price is wrong". Keep
  it as a qualifier: unsold N days AND our price above market. Then it names a real lowering.
  **N is 14 days (owner's answer, queue item 117).** A listing is unsold once 14 days pass with
  no sale here since it went live.
- **Undercut by others: keep, quiet.** It fires on 20 of 498 at 10%. Low With Shipping is already
  stored. It is cheap and rare, so it adds little noise. The row must say the price includes
  shipping.
- **Selling fast: fold into market moved.** It fires on 12 of 498. Its data is market-wide demand, not
  our listing's sales, and an unlisted card gets no daily read (DEBT69, the price refresh
  schedule). Show units sold as evidence on a market-moved raise, not as its own trigger.
- **A suggestion moves in its reason's direction.** Only market moved up may raise; a market-up
  row whose rule price is under its ask stays at its ask. Known limit: when market up fires beside
  unsold or undercut, the lowering is dropped and the row stays at its ask, on screen.
- **Outside signal: a slot, not a trigger.** A reason line such as "meta: played in a winning
  deck" can carry a signal from outside, like the Riftbound meta research. Nothing builds it now.

## 5. Before the build

1. **The anchor is Market, measured.** A read-only count of the owner's 555 typed prices against
   the catalog export read before each was typed. Market is the nearest anchor for 410 of 419
   under $1, 60 of 101 at $1 to $5, and 23 of 29 at $5 to $20. Low and Low With Shipping rarely
   win. Only 6 typed prices are at $20 or more, too few to call. The store rule already starts
   from Market, so the anchor does not change. It extends DEBT41 (pricing never offers "make
   this the rule").
2. **Mockups.** The one list at 1440 and 820, both themes. Show each trigger's suggestion row
   and the cap's flagged row. The owner judges each trigger from the mockups.
3. **The cap and the value line are owner settings.** They start at 25% and $25, and the owner
   changes either in one press, as with the floor. These starting values are the orchestrator's
   pick, not an owner ruling. At 25%, about 347 of 498 priced live listings land in Needs you on
   day one.
4. **Reopened, on the owner's word.** A suggestion may raise a price, up to the cap. New
   copies and live listings share one list. This reopens D107 (only the rule never raises: the
   cap is its raise ceiling), D105 (mark-downs live where prices are decided: they become rows
   of the one list) and D277 (pricing lists all rows: its Q6, the Live tab, goes). D103
   (staleness filters, never gates) stands.

## 6. Clarity fixes that stand alone

These do not wait for the model. Each can land first.

- One name for the price line on screen. "Cut-off" says nothing is cut off. A $0.05 card lists
  at the floor.
- Each row shows its price source.
- A preset shows how many rows change and the dollar difference before the press.
- A crossed hold watch ("alert when market is above") shows on its row. Today only the join
  report prints it.
- One word for the owner's choice to keep a card back. It must differ from the send guard's
  trim, which also says "held back".

## 7. Stale text to rewrite

The owner sets the floor, and it has not been the code default for months. These texts still
present a fixed or derived figure:

- `pipeline/pricing.py`'s module header derives the floor from a $60/hr labor bar at $0.40. It
  also says cheap cards leave through Bulk Lots. `pricing.THRESHOLD` and `pricing.FLOOR` are
  module defaults, and the header must say so.
- D9 (threshold and floor) must say the owner sets the floor, and name the default as a default.
- CLAUDE.md's line "`sub_threshold` defaults to $0.49" is a default, not the floor.

## 8. What this does not do

- No automatic live price change. A bounded automatic mode needs its own decision.
- No fee model. A floor computed from TCGplayer's fees needs the owner's real fee rate.
- No bulk-lot path.

## 9. More tools

The owner asked for "more tools at hand". Several exist already. The owner's rulings and the
open questions:

| Tool | What exists | Status |
|---|---|---|
| Price history | A trend line on each row (`PriceTrend`). The full chart on the product sheet, one press away (D278, one product view, two frames). | **Ruled: the floating card.** It opens by itself when a price field takes focus. Section 9c. |
| Comparable sales | Per period: copies sold, sale count, lowest and highest sale price (`pipeline/pricehistory.py`). No single sales. | **Ruled: both.** Show the sold range on each suggestion, such as "14 sold in 30 days, $3.10 to $4.25". Also plan research into single-sale sources. A separate research lane surveys eBay, PriceCharting and Card Ladder. |
| Drift alerts | `PriceMovers` flags live cards that moved more than 10% since first seen. | **Open.** The owner turned down the first two sets of options. Section 9a rethinks drift from the decision it serves, with a measured count. |
| Net after fees | Nothing. Section 8 leaves out a fee model. | **Ruled: plan it.** Needs the owner's real fee rate. |
| Price many rows at once | Presets on the rule. | **Ruled: plan it.** Select rows, apply one change, preview, confirm. |
| Watch list | A hold watch ("alert when market is above"), printed only by the join report. | **Ruled: plan it.** It grows from the hold watch. |
| Outside signals | Nothing built. | **Ruled: plan it.** A reason slot first, for signals like the Riftbound meta research. Section 9d designs it. |
| AI-assisted tools | Nothing for pricing. | **Ruled: candidates to plan.** See section 9b. |

## 9a. Drift alerts: what decision they serve

The owner turned down four drift options (money at stake, ride the send, a weekly session,
explained moves): none was well thought out. Rethought from the outcome: a drift alert helps
one decision, "should this live price change now?". A measured count over the owner's store
answers which way it changes. Of 832 live listings with an asking price and a market price:

| Direction | Listings | Dollars, asking price against market, across copies |
|---|---|---|
| Under market by more than 10% (sells too cheap) | 7 | $0.46 |
| Over market by more than 10% (does not sell) | 444 | $3,124 |
| Over market by $5 or more a copy | 11 | $2,845 |

So drift costs nothing by selling too cheap. The cost is listings priced over what buyers pay,
and 11 cards hold most of it. The new options, one decision for the owner:

1. **Cut drift as a tool.** The one list already does the job: a live listing over market
   shows as a suggested cut, and one past the cap or at the value line lands in Needs you. The
   11 cards land on top.
2. **The one list, plus a line on Home.** As option 1, and Home says "11 listings priced $2,845
   over market" with one press to them. It shows only when a card at the value line is past the
   cap.
3. **An expensive-card watch.** Only cards at the value line are watched, on each daily price
   refresh. Each crossing names the card. The rest wait for the list.

The pick is option 1. Some of the 11 may be held on purpose; the count cannot tell.

## 9c. The floating history card

The owner picked the floating card over the sheet, the row that opens in place and the side
panel, and asked that it open by itself when a price field takes focus. Mockup:
`docs/design/pricing-suggest/history-float.html`.

- **It opens on focus.** A price field taking focus, by press or by Tab, opens the card for that
  row. The history door opens it too.
- **It follows the focused row.** Tabbing down the list moves the card to each row in turn. Nothing
  in the list moves (D313, nothing moves unless the person moved it).
- **It never covers the focused row or the next price field.** Opened by focus, it sits above the
  row, over rows already priced. Where there is no room above, it opens below and clear of the
  price column.
- **Known limit.** At 820, with no room above and the card opened below and left of the price
  column, it can cover the focused row's thumb and name. No test pins this.
- **Focus stays in the field.** A card opened by focus takes no focus, so Tab goes on to the next
  price. A card opened by the door takes focus and gives it back to the door when it closes.
- **It stays open while focus is in the list.** Tab passes the door, the lock, the next tick and
  the next name between two price fields; the card stays on its row through those and moves when
  the next price field takes focus. It closes on Esc (focus stays in the field), on its close
  button, and when focus leaves the list for anything but the card. This close rule is the
  pricing session's pick, reversible, read from the owner's "closes on blur".
- **It holds its size from its first paint** while the history loads.
- **Market carries its day.** The saved reading's own figure shows the reading's read day, and an archive figure the
  last day its bucket covers, never past today or the newest day the history reaches.
- **The asking line is every price he set that stood at TCGplayer** (D243), so the legend says "Price you set". A price
  that a send or a mark-down wrote and never took there is not on it. A live export that asks a price, read before the
  next price that stood, proves that it stood: that is how a downloaded mark-down, uploaded by hand, gets on the line.
  A live check takes a published price off only where a read before the next price that stood did not find it. It
  counts the first such read, however often it reads again. Where the live price
  differs from the last one, the legend names it beside the line. The live price is the newest live export's. The legend
  names none where the card is not listed in it, or where it was read before a publish could show in it (D273).
- **No range ends past the history.** A coarse bucket's last day is cut at the newest day the whole history reaches, in
  the heading and at the chart's right edge. A newer sale or price still moves the edge out.
- **With no price in the last 90 days** the chart keeps its window, with the asking line, the suggestion and the
  sales in it. Words over them give the day of the last price.
- **With room on neither side of the row** it takes the larger side's height, and only the chart gives up
  height. Where even a small chart does not fit, the chart and legend are left out, the prices stay and the
  heading line says why.
- **The heading and legend name the range it draws:** its span and how wide one bucket is. A history that
  ended more than two weeks ago is headed by its dates.
- **It says why a part is missing.** A price nobody has read is "not read yet". A failed read of the
  history, the listing prices or your sales is said on the card with Try Again.

## 9d. Riftbound play signal beside the price (DRAFT, owner pick open)

**STATUS: DRAFT. Concept and spec only. No product code, no route, no screen change.** Mockups, five
options with the set's fixture: `docs/design/riftbound-signal/` (`riftbound-signal-blind-1`, `-blind-2`,
`-informed-1`, `-directed-1`, `-directed-2`, each with notes; `fixture.json` is the sample data, with
no store rows). The owner has not picked. The rules below hold for every option. The Option rows say
where the options differ. This fills the "outside signal" slot of section 4 and the "Outside signals"
row of section 9.

The job: the owner needs to know at a glance whether holding a card is a reasonable gamble, or
whether a card is outclassed and unlikely ever to be worth more. It is card-play analysis for the
owner's own decisions. It is not investment advice and never a price.

### Fences (every option)

- **A signal is never a price.** Banchi never guesses a price (CLAUDE.md). The signal never sets,
  proposes, ticks, moves a row between groups, or changes the send bar. It is a slot, not a trigger
  (section 4, last bullet).
- **Never "cannot".** An outclassed card reads "unlikely to rise unless Hidden Blade is banned or leaves
  Standard". Rotation of the first five sets may start in 2028 and sources disagree, so no date shows.
- **No advice words** on screen: no buy, sell, invest, "safe", "good bet". Group names describe a card's
  play, never an act. This is why "Let go" and "Worth holding" (blind-1's verdict words) are not
  recommended: they read as advice.
- **A missing, stale or low-confidence signal never reads as "safe".** No green anywhere. Only outclassed
  and banned take a warning tone. Unknown, old and none draw dashed and quiet.
- No send to TCGplayer, no automatic repricing. The signal file lives outside the repo and holds no store
  row.

### Groups the owner sees (question 1)

| Shown as | Meaning | Source group |
|---|---|---|
| Staple | Played in many decks across many legends, steady. | `staple` |
| Meta-dependent | Value follows which legend wins events. | `meta-dependent` |
| Outclassed | A named card does the same job better. | `outclassed` |
| Banned | Not legal in Standard. | `banned` |
| Unknown | Too few decks to call. | `unknown` |
| Old read | The card's read is older than the stale age. Shown instead of its group. | any, by age |
| No read | The file has no row for this card. | none |

Direction (rising, falling) is a mark beside the group, never a group. It shows only for a card with a
deck count, and never on an old or no-read card. A group and a direction may disagree (an unknown card
with a deck count can be rising): both show. This settles a contradiction the mockups found; it is a
pick, reversible.

Old sort sizes (frozen 2 Nov): 59 staple, 112 outclassed, 381 meta-dependent, 503 unknown, 12 banned.

### The reason line (question 2)

Banchi writes the sentence from the fields, so the fence wording lives in one place and a test pins it.
The file carries no sentence.

- Staple: "In 34% of decks, up from 12% a week ago" (when rising); "In 5,957 of about 12,000 decks in 3 months".
- Meta-dependent: "Follows Volibear, Relentless Storm: rises when it wins more events".
- Outclassed: "Outclassed: Hidden Blade does the same job better. Unlikely to rise unless it is banned or leaves Standard".
- Banned: "Banned in Standard".
- Unknown: "Too few decks to call" (with the count when there is one).
- Old read: "Read as a staple 9 weeks ago. Not read since."
- No read: "No play read for this card".
- Rarity: for a common or uncommon, the line says what play moves: "affects how fast it sells, not its price".
  For a rare or epic: "has moved price within weeks". This comes from the file's `moves` field. The
  frozen finding is that play moved price for rares and epics within weeks, and speed of sale for the
  rest (the research session's, not a pre-registered test).

### What the row does (question 3, option-independent parts)

- The row keeps its height and gains **no column** by default. One glyph and the line above fill the
  existing reason slot (`listed.reason`, `fresh.reason`). A card with no price reason gets the line alone.
- **Shape, not colour, carries the group**: filled disc staple, half disc meta-dependent, ring with bar
  outclassed, ring with slash banned, ring with question mark unknown, dashed ring old or none.
- **A filter by play group** with counts, in the existing FilterBar as a facet (D311, filters are one kit
  control), not a second filter row. Not the default. A sort "by play" waits for a later build: the sort
  control holds one key (`app/src/kit/data.tsx` `SortValue`), and "inside the current sort" needs a second
  level. Filter to Outclassed, then sort by price, gives the same view.
- **A bulk hint, not a bulk act.** Selecting the Outclassed filter shows the count and the dollars held at
  market ("112 cards, $X at market"). Nothing lowers a price.
- Opening a row shows the full read: decks in 3 months and 7 days, share, the better card, the legend tie,
  confidence, read date.

### Beside the suggested price and the market-moved reason (question 5)

The price reason stays first and unchanged (section 2: every row says where its price came from). The
signal line is second. The signal never changes From, the tick, the group or the send figures. A row that
the market-moved trigger raises and whose card is outclassed shows both lines, and the owner weighs them.

**Reprice this one card** (lane `one-card-reprice`, separate): attaches in the opened row beside the
price field, labelled "Reprice this card". It reads the suggestion engine only. The signal appears
beside it as evidence. Nothing in the signal is an input to it. This section draws only the place.

### Unknown, old and failed reads (question 4)

- **Old** after 21 days since the card's `read_at` (3 missed weekly runs; an owner setting, a pick, unmeasured).
- The file itself late (its `as_of` over 10 days old) or unreadable: one quiet line on the list, "Play
  signal not loaded", and every row shows No read. A failed load never leaves old groups looking current.
- Low confidence shows as Unknown with the group in the open row only.

### Options: two layers, not five rivals

The play signal has two jobs, so the options split into two layers that read one signal file and share
one set of group words. The owner picks one row option, and separately decides whether the analysis
layer is wanted. Mockups are in `docs/design/riftbound-signal/`, each with notes.

**Row layer (a fast read while pricing, on `#/pricing`):**

| Option | Mockup | What it is | Cost |
|---|---|---|---|
| A. Glyph in the reason line | `riftbound-signal-directed-2` | One glyph and one phrase in the existing reason slot. | A new copy priced by the rule gains one reason line. |
| B. Play column | `riftbound-signal-informed-1` | A mark column between Trend and Price. | Item column narrows by about 150px at 1440. |
| C. Counts strip | `riftbound-signal-directed-1` | Group counts above the list; one press filters. | A second filter row against D311 (filters are one kit control). |
| R1. Lens list | `riftbound-signal-row-blind-1` | The focused card opens wide; other rows shrink to one line. | Rows move as focus moves. |
| R2. Mark under the price | `riftbound-signal-row-informed-1` | Mark and words sit under the price field. No column, no taller row. | Figures move to the name line. |
| R3. Keyboard peek | `riftbound-signal-row-directed-1` | The read shows when a price field takes focus, beside the history float. Only outclassed, banned and old reads mark a resting row. | New keys (Alt+Down, Alt+Up, Alt+Enter). Unknown rows look unmarked at rest, which risks reading as safe. |

**Analysis layer (a new screen, `#/play`, for studying the stock between pricing sessions):**

| Option | Mockup | What it is | Cost |
|---|---|---|---|
| D. Drift lanes | `riftbound-signal-blind-1` | Four lanes per row. | Verdict words read as advice; a green lane breaks the fences. |
| E. Field plot | `riftbound-signal-blind-2` | Price against deck share, with a Ledger of four bands. | Plot marks crowd under $1. |
| N1. Money river | `riftbound-signal-analysis-blind-1` | Dollars held, flowing by group. A Workbench concept beside it. | Hatching for unread cards. |
| N2. Play workbench | `riftbound-signal-analysis-informed-1` | Money bar and group table, "since last week" tiles, a price-against-play plot, a card read pane, and a hand-off to Pricing. | Two tiles need last week's file kept. |
| N3. Selection tray | `riftbound-signal-analysis-directed-1` | Few large linked panels; a tray holds the selection; one press sends it to Pricing. | The hand-off sends named cards, not a live filter. |

The analysis layer is a new screen. Banchi's rule is that nothing is built until a screen reaches it, so
it needs its own nav entry, its own spec and its own build lane. It never changes a price. A selection
made there reaches Pricing through the one selection grammar (`pipeline/selection.py`, D180: a press
names the cards).

**Recommendation: A for the row, with C's counts inside the FilterBar facet; N2 for the analysis layer,
built later, with its own spec.** A adds no column and no row height. N2 answers "where does my money sit"
and "what changed this week", and its wording stays inside the fences. D is not recommended (verdict
words, green). R3's unmarked unknown rows are the risk the fences name.

### The signal file (what the research session writes)

- **Home:** `~/.banchi/riftbound-signal/signal.json`, beside the other machine files (`server/ports.machine_dir`),
  outside the repo. Written to a temp name and renamed, so a read never sees half a file. Banchi reads it,
  never writes it.
- **Rhythm:** weekly, after the weekly script. Banchi rereads on file change time. Stale rules above.
- **Header:** `schema_version` int; `as_of` date; `generated_at` datetime with zone; `decks_total_3m` int;
  `decks_total_7d` int; `sort_baseline` date (the frozen sort the groups come from).
- **Per card, keyed by set number** (`OGN-095`; the join key is the catalog Number column, printings of one
  number share a read):
  - `group`: staple | meta-dependent | outclassed | banned | unknown.
  - `direction`: rise | fall | null. Rule today: rise at 7-day share 1.5 times the 3-month share or more with
    at least 15 decks in 7 days; fall at 0.5 or less; only for cards with 200 or more decks in 3 months.
  - `decks_3m`, `decks_7d`: int or null. `share_3m_pct`, `share_7d_pct`: float or null.
  - `beaten_by`: set number or null; `beaten_by_name`: string or null.
  - `must_change`: string or null (what would lift the card, e.g. a legend winning more).
  - `legend_tie`: string or null.
  - `confidence`: low | medium | high.
  - `read_at`: date of this card's last read.
  - `moves`: price | speed (from rarity and the research finding).
  - `ledger_status`: scored | unscored (whether its call sits in the locked forward ledger).
- The file carries **no sentence and no price**. Banchi composes the words.

### Departs from

- Section 4's "Nothing builds it now": this section designs the slot. Nothing builds yet.
- D311 (filters are one kit control): option C only. The recommendation keeps one control.

### Owner decisions (question form for the report)

Which option (A to E). Two small picks are taken, reversible, and checked by a refuter: no sort "by play" in
the first build; a card's read is old after 21 days. The refuter notes that a card read can lag a fresh file
only if the research session skips cards, so the 21 days matters only then; the file is late after 10 days
whatever a card says. Rarity wording ("moves price" against "moves speed") ships in the first build.

## 9b. AI-assisted candidates

Never guess a price (CLAUDE.md, hard rules). Each candidate gives evidence or a preview. None
sets a price without the owner's press.

- **Why it moved.** Section 9a, option 4.
- **Plain-words bulk change.** The owner types "lower every Riftbound common under $1 by 10%".
  The tool shows the rows and the dollar change, and the owner confirms.
- **Near matches for a card with no market price.** It lists sales of the closest printings
  as evidence in Needs you. The owner types the price.
- **A weekly pricing note.** One paragraph: what moved, what sold, what sits.

## 10. Build lanes

Each lane is its own branch. Screen lanes build from the signed-off mockups and end with a design
review.

| Lane | Goal | Depends on |
|---|---|---|
| `pricing-floor-stale-text` | Section 7: the floor text in `pipeline/pricing.py`, D9 (threshold and floor) and CLAUDE.md. | nothing |
| `pricing-clarity-words` | Section 6, words only: "Floor" for the price line, the hold word. | nothing |
| `suggest-engine` | A new pure module, `suggest` in `pipeline/`: triggers, cap, value line, group and reason words. The cap and value line become policy settings. | nothing |
| `one-list-wire` | The worklist carries live listings, their last sale (from `sold` events) and their suggestions. One send takes new copies, kept suggestions and typed prices. Sole owner of `types.ts` and `server.ts`. | `suggest-engine` |
| `pricing-one-list` | The one list on `#/pricing`, groups on top, no Live tab. | `pricing-clarity-words`, `one-list-wire` |
| `history-float-card` | The floating card (section 9c), with the asking-price line and the suggestion dot. | `one-list-wire` |
| `history-float-mount` | The card's one call site in Pricing. | `pricing-one-list`, `history-float-card` |

The locked pill (`.pricing-locked`) clips its text today, at 1440 and 820, in both themes; it is older
than this work. `pricing-one-list` gives it the held pill's shape: no icon, `--bn-2` side padding.

Tests that pin the two tabs (`pricing-markdown.spec.ts`, parts of `pricing.spec.ts` and
`copy-checks.spec.ts`) are re-pointed in `pricing-one-list`, never deleted.


## 11. Reprice one card (plan, not built)

**STATUS: PLAN.** The owner asked for a way to reprice one listed card on his yes, with a receipt and a
way back. The first use is a meta-shift message from a standing agent. He asked for a plan before more code.

### What exists today

- **The route is already there.** `POST /pipeline/send` with `runs: []` and one row in `prices` is a
  one-card press (`send_routes.do_send`, client `sendCopies([], {prices})`). It takes the owner's confirm,
  refuses a second press at once, reads TCGplayer's live price first (`live_moved`), holds the floor
  (`below_floor`) and writes a receipt under `inventory/sends/<stamp>/`.
- **No screen presses it for one card.** The Pricing send card sends the whole batch. The product view
  (`ProductHistoryView`, opened by a Pricing row's history door) has no control.
- **The receipt keeps the old price** (`record["prices"]`: `{sku: {price, was}}`) but the summary the screen
  reads shows only a count.
- **A typed price with no run is refused past the owner's cap** (`suggestion_past_cap`, queue item 112). A
  meta shift is often far past 25% ($0.40 to $0.89 is +122%), so the press as it stands would refuse.
- **`take-back` is not an undo.** It returns unsent copies to the list and never touches a price.

### What is missing

1. **A control** in the product view: Reprice, then an inline confirm that names the card, the live price,
   the new price and the change, then the receipt. One home for both doors (D278, one product view).
2. **No cap** on a one-card press (below). Main still refuses one past the cap.
3. **Receipt detail on the wire**: the summary carries `price_rows` and `card`, so a reload can still offer the way back.
4. **A way back** (below).

### Undo (ruled)

A one-card price change has an Undo. It is a second one-card press at the receipt's old price. The owner
confirms it, so the live-price guard and a new receipt apply. If TCGplayer moved the price since, the
press refuses. A mark-down or a batch Post still has no put-back control (D273, one press sends
listings live).

### No cap (ruled)

A one-card price change has no cap. The owner reads the exact price on the button, so the change shows
as a percent there. The cap still holds for a batch
Post and for suggestions. The floor, the live-price guard and the one-press lock still apply.

### Reused and new

Reused: the send route, its confirm, lock, floor, live read and receipt. New: a `card` flag on the press (one
price, no run, no download, no suggestion), `price_rows` and `card` in the receipt summary, one product-view
control, and the undo press.

### Where the standing agent would call it

Step 5 (a scheduled task that messages on a real meta shift) would ask the owner, then call this same one-card
press only after his yes on that card and price. It never presses alone.

### Parked work

None of this is on main. Commit `5a6721c10`, on a local branch only, holds the server flag, the
receipt fields, the `repriceCard` client call and their checks. No screen is built.
A mockup of the control is commit `15246ea2d`, also local only. It puts the Reprice
button in `PriceFactsBlock` (`app/src/PriceFacts.tsx`), which both the product page and the sheet draw.

Still open: a sending state with no Stop button, since a send stopped partway leaves TCGplayer unknown.
