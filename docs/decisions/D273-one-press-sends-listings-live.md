# D273 — One press sends listings live

**The owner's rulings, 2026-09-23, on the flow from captured cards to live listings.** The
owner asked for an agent to review the whole flow in depth, not for a multiple-choice answer.
The agent's report put eight questions (Q1 to Q8). The owner answered each one. This entry
records the answers and the decisions they amend.

### The eight answers

| Q | Question | Ruling |
|---|---|---|
| Q1 | Does Banchi send the listing file to TCGplayer itself? | Yes. "Download the file instead" stays as a second door. |
| Q2 | Is "Put live" its own press? | No. ONE PRESS sends AND makes live. |
| Q3 | How does Banchi check what is live after a publish? | Both ways. An open app checks by itself when the wait ends, with no refresh. A closed app checks on the next visit to Pricing or Home. No server job runs unattended, with one exception on the owner's word: a free background reader of captured cards. It is a separate child that holds almost no memory when its queue is empty (D1, `docs/specs/identify-engine-pick.md`). It reads even while cards are being captured, on the owner's word "Even mid-feed". The capture gate measured a capture request's p99 at 30.5 ms with the reader on and 30.6 ms with it off. |
| Q4 | Does matching run by itself when the reading finishes? | Yes. A problem becomes the run's next step. |
| Q5 | Does the cost check run when the Identify sheet opens? | Yes. Open, then spend: two presses. |
| Q6 | What does the Runs screen become? | Decide after the moves land. The route and its name stay. |
| Q7 | Where does a manual "Check what is live" press live? | On Pricing's send card and on the Live tab, which replaces the Mark-down sheet. |
| Q8 | What happens to copies in a file that was written and never sent? | Pricing names them, with "Take them back". The offer is the send check's snapshot (R-S1 to R-S4, under R15), never a frozen answer. A copy the owner removed by hand after a check saw it is held, not offered back (R-S4). Only the receipt that absorbs the shortfall offers it: the last in the ledger's order (a published send, then an unconfirmed one, then a download; the newest press within a kind). |

### The premise that no longer holds

The two-press design (the push and the publish are two presses) says a single button "would spend that margin
for one saved click". The margin is the gap between Import to Staged and Move to Live.

The flow review counted the real cost of the hand path. From capture to live, the owner makes
about 33 presses. The path has 2 trips into the seller portal, 2 downloads and 2 file pickers.
Of 9 steps, 5 hold a real choice. The review also found three hazards in the code:

1. "Write the import file" marks copies `pushed`. Nothing names a file that never left the
   Mac, so its copies stay held out of the next file.
2. A publish by hand in the portal has no lag guard. `cli/cmd_reprice.py` reads markdown
   receipts only.
3. D100 (nothing is deleted to lower a price) records nine SKUs at `2 x pushed - sold`. One
   file went up twice by hand. The app cannot see a hand upload, so it cannot refuse one.

The review recommended two presses. The owner chose one.

### What the two-press design protected, and what protects it now

The two-press design protects one outcome: a buyer never sees a price the owner did not mean to publish. The
Staged margin was that protection. For the listing file, the margin is gone, and the owner
accepted that cost. These protections stay, and they are the two-press design's own promises:

- The move is scoped to one upload. `SCOPE_THIS_UPLOAD` is a constant, never a parameter.
- The upload id comes off disk, never off the request.
- A failed push rolls back at TCGplayer. Its copies go back to the list ONLY when TCGplayer
  answered the rollback, or when no upload was opened (the 2026-09-24 review).
- The one press and the mark-down press (`send_routes.do_markdown_send`) are the only routes that send listings. The master-set take-off press (`send_routes.do_master_take_off`) also publishes, to lower a live quantity. No session, test or dry run calls them against the real account. The
  repo's rule that a block-list fails open applies here: a dry run uses an allow-list.
- No route pushes or publishes a mark-down without a live read (owner, 2026-11-03 19:05 CST, waiting-page item 185 `oq-publish-route`, pick a). The rollback route stays.

The owner still decides every price on Pricing before the press. The live check after the lag
reports any copy that did not land.

### Every send first reads what is live, and never doubles a quantity

The owner ruled a double-send guard in the Pricing re-interview, in these words:

```
maybe before submitting prices there's a mandatory reconciliation that auto runs seeing my
sales and live inventory
```

So every Send runs a live reconcile first, by itself, for new listings and for mark-downs
alike. It reads the live export and the sales. Then it sends only the copies TCGplayer does not
already hold. A send that would double a quantity is refused or trimmed, and the screen shows
what it trimmed. When the live check cannot run, because the owner is signed out or TCGplayer
is slow, Send refuses. It says why and offers "Try again". It never sends blind.
A signed-out send also offers "Use Chrome's Sign-in" beside it: the owner approved the mockup of that press.

This amends the two-press design further: its two presses were one margin, and this read is another. It amends
D87 (the reconcile is store-wide): the reconcile is no longer only a check after the fact. It
is a gate in front of every send. The guard must go red on a double send before any listing
file uses the transport.

### D100's check on the transport, answered: one press may be mixed

D100 (nothing is deleted to lower a price) makes the transport refuse any row whose Add to
Quantity is not 0. That check is what makes a re-upload of a price file harmless. A listing file
adds quantity, so it cannot pass that check. The price door keeps D100's zero rule whole. The
listing door (`listing=True`) takes a row that adds copies behind the double-send guard.

The owner asked, on 2026-09-24:

```
why can't a send include zeros? like what if i want to edit some prices while also setting
new ones? seems like an odd restriction?
```

Nothing technical prevents it. The owner chose "Allow mixed": one press lists new copies and reprices live
ones. So the listing door also takes a row with Add to Quantity 0, a price-only row. That row is
D100's own shape, so a second upload of it changes nothing. D100's outcome holds: nothing is
deleted to lower a price, and the quantity is not a variable.

- **Where the price-only rows come from.** Amended in round 6, on the orchestrator's ruling on
  the owner's words. Only the SKUs the owner typed a price for on the worklist, in this visit.
  The visit is the life of the tab, not of the screen. A price typed on a live listing stays typed over a
  move to another screen and a reload of the tab, until a published send carries it, the owner takes it
  back, its listing leaves the list, or TCGplayer shows that price. A download and a send without it keep
  it. Where TCGplayer's price changed since it was typed, its row says so and it does not ride by itself: it
  goes when it is typed again, or on a Send press of the refusal or left-out note that names both prices. One
  typed while no loaded batch held the card is saved once a batch holds it, unless a price or a hold was saved
  for the card since. A new tab starts with none (`app/src/PricingTypedStore.ts`, D27).
  The screen sends each one with the price its button counted and the live price the row drew
  (`emit --reprice-live <file>`, `pipeline/sendguard.py:price_changes`). A corpus answer the
  owner did not type there never rides: not a Live tab preset, not `reprice apply --write`, not
  a price typed on an earlier visit. A rule price never reaches a live listing this way. The
  Live tab keeps its own mark-down press.
- **A new copy of a card already live (the owner's ruling, 2026-09-24, round 7).** Its
  listing row carries Banchi's stored price, as before, so a mark-down already made still sticks.
  TCGplayer lists every copy of one card at one price, so the live copies move with it. The
  button names every live copy that moves and its new price, for example "Send 1 copy, 2 live
  copies move to $19.99". The press refuses a move the button did not name, and the receipt
  records each move (`pipeline/sendguard.py:live_moves`). Round 8 added three rules. A move
  under the store's floor is refused and never offered back. A move carries its count of live
  copies, and a count that is not TCGplayer's is refused. A live row with copies and no price
  is a move too. Every live price the press changes is listed card by card before the press, in a list
  that opens under the button: each listed card's suggested or typed price, and each live copy that moves.
- **A live listing's suggestion sits on its card's one row.** A card with a run row and nothing left to
  add keeps that row, and takes the listing's group, price now, suggestion and tick. A card with copies to
  add, whose own price would move nothing, takes the suggestion with a tick too. Where the screen has no
  figure for such a card, as where the rule has nothing to start from, it takes the suggestion only once the owner has pressed its
  Send box. A kept suggestion goes to the server as a suggestion, so every check on one runs on it, and the
  new copies and the live copies carry it. A card the checks leave out keeps its new copies back too. The
  server saves it as the card's price only after the send is published. A press that is refused or fails, and
  a download, save nothing. The saved answer is marked as a suggestion (`pipeline/corpus.py` `Answer`), so
  it is never counted as a price the owner typed.
  A price saved on an earlier visit, for a listed card a run holds, that is neither TCGplayer's price nor the
  suggestion, is drawn in the field and rides no press. Its suggestion starts unticked unless a tick is kept, with
  the figure on the reason line. A tick puts the suggestion in the field in that price's place, and does the same
  to a price typed this visit, so a saved price gives way only to a suggestion the owner ticked. A release puts
  the price the hold replaced back for the next send, and forgets a kept tick. A restore of cleared prices draws
  each as saved, or as typed where it was typed this visit.
- **The live price the screen shows (round 7).** The worklist reads what TCGplayer holds off
  the newest live export on disk. Every send and every check writes one. A price change and a
  move are named against it. A refusal carries each refused row as data, so the card says
  "TCGplayer shows $22.03 now. Send $30.00?", and one press sends again with that live price
  named. The server still refuses if the price moved again.
- **A new price with no file to ride in** (TCGplayer's row for the card has other columns than the
  file Banchi writes, or, in a press that names a batch, a product line it does not file) is left out
  and named (`no_file`), and the rest goes. A held card's take-off with other columns still refuses
  the press, naming every such card, so no held card stays for sale behind a send.
- **Each named price, checked against the fresh read.** Under the store's floor
  (`policy.threshold`, the mark-down door's `BELOW_FLOOR`): the press refuses and names it. The
  live price is not the one the screen drew (`live_moved`, the owner's ruling): that card is
  left out and named with TCGplayer's price and the drawn one, and the rest goes, so a price the
  button did not name is never sent. A press left with nothing else to send refuses
  `price_refused` over those cards, and the card offers each at the live price ("TCGplayer
  shows $22.03 now. Send $30.00?"), as a press of those prices alone. The mark-down door keeps
  refusing a moved price. A LISTING row (new copies of a card already live) is judged the same
  way, because it too writes over the price TCGplayer shows. The button names the live price it
  drew with each move (`was`). When TCGplayer's price is not that one, the card's whole listing
  row is left out (`live_moved`, with its live `copies`). Its copies stay unsent, and the rest
  goes. A card with no live copy has no price to overwrite and goes as before. A
  listing row left out is named on the Send card with no resend of its own, since its copies ride
  the run. The person sends again from the refreshed list. When nothing else went, the refused
  press's offer sends it. TCGplayer already shows that price, or holds no copy: the row is left
  out and named, and the press goes on. Qty 0 with a typed price on a live card is the owner's
  price-only edit, and the button counts it.
- **What stays whole for the rows that add copies.** The live read first, the double-send guard,
  the claim, the check past the wait, and Take back.
- **What a price-only row does not do.** It counts no copy and is never taken back. It is
  checked against every live claim, and it is claimed at 0 copies (round 6). So it never races
  a mark-down or a send in flight over the same card. The check past the wait
  releases the claim.
- **The check past the wait** compares TCGplayer's price with the file's price, per row, the
  mark-down's own test. A price it does not find is named. A mark-down's card that a later
  send or mark-down has priced since is not named. A card with no copy live at the check
  sold out: it is named and settles. The check offers nothing back. A live price changes again
  only by another price change. A one-card receipt's Undo is such a change (below).
- **A rollback is not proof (round 6).** `rollbackexportcsv` has never run on the real account.
  So a press that Banchi rolled back refuses with its own code, and it never offers a retry.
  It keeps "check the Staged list" until the owner dismisses it. A mark-down's rollback
  is recorded the same way, as not live. Its answers stay in the price file as the owner's
  record. They never ride a send as a price-only row. A listing row for the same card carries
  the stored price, and the button names the live copies it moves (below).
- **A press that died mid-push** leaves a receipt in phase sending or publishing with no record
  of why. It reads as possibly staged, with the Staged warning.
- **A lost answer is settled from the receipt.** Each press of the send card carries an id of its
  own, which its receipt gives back. Send and the file stay off, and the typed numbers stay, until
  the status says that the press went or that nothing went. A send that ended unconfirmed counts
  as gone, so its numbers never ride a second press.
- **The send card** says what the press does in the owner's words: "Send 3 copies and 2 price
  changes".

### Four more answers from the Pricing re-interview

- **Unpriced rows.** Send takes every ready copy. A row with no price stays on the list.
- **Mark-downs.** One press sends a mark-down and makes it live, as for listings. There is no
  "Put the old prices back" control for a mark-down or a batch Post. The Live tab on Pricing
  replaces the Mark-down sheet.
- **One-card undo.** The owner ruled that a one-card price change has an Undo. It is a second
  one-card press at the receipt's old price. The owner confirms it, and the press refuses if
  TCGplayer moved the price since (`docs/specs/pricing-suggest.md`, section 11).
- **One-card price change: no cap.** The owner ruled that the price cap does not hold for a
  one-card press. A batch Post and suggestions keep it.
- **Nothing beside Send.** The caps (at most N per card, only above the cut-off) are removed
  from beside Send. "Split in two files" moves under "Download the file instead". Where the caps
  live now is not ruled.
- The screen shape is the entry with slug `pricing-is-one-list-and-one-send`.

### The last send's warning sits below Send (R14)

While the last send is incomplete, its warning sits below the Send button. Send is disabled, with a line that says why. Send never moves (D313). Ruled and built in #838.

### The Send lock lifts on three things (R15)

The Send lock lifts when the check finds every copy. It also lifts when the person takes the missing copies back, or on a "Send Anyway" press on the warning. A download alone does not release it. Built in #838.

The check is a snapshot, not a stored answer. Four rulings govern it (`send_routes._judge`):

- **R-S1.** In R-S1 and R-S2, an "open order" is one whose cards have not gone out, and "open-order copies" are its copies. Per SKU across the sends still counted out, outstanding = min(copies sent and still on the shelf less the open-order copies placed since the oldest press or with no readable time, copies on the shelf unsold less every open-order copy and every copy a shipped order with no pull placed before that press holds) less the copies sold with no pull recorded (R-S2), because a send leaves out the copy of an order placed before it, and gap = max(0, outstanding - live now), with only the sales that can have been made before the reading (R-S2); missing = min(gap, the copies no check credited), and the rest of the gap is a hand removal (R-S4). A take back leaves the shelf as it is, so where the shelf is the bound a second press can bring back more. Copies sent and still on the shelf = what the receipts sent, plus the copies live when the oldest was pressed, less the copies sold since that press (each sale counted by its own time, a card deleted with its box included, a card pulled for an order placed before the send left out, `send_routes._sold_since`) and the copies a take-off removed (settled or outstanding, not lapsed) and the copies the owner unheld; a card captured and never sent is never counted. It is judged only after the post-send wait, on a live reading later than every wait. The live figure is the store's own (`send_routes._live_reading`), dated by the store, or by the newest check that recorded the SKU while the store has taken no reading since it. A check dates its reading at the end of its fetch, not at the press, so an order placed while the export was fetched can have been made before the reading (`check.read_at`). A live export from any file moves `live` either way. The other writers set the export's figure (a settled take-off), or put back a figure and date it had (the undo of a correction whose history line holds a released live copy, `server/capture_server.py` `_give_back_listing`). A D34 release never lowers it, and a sale never touches it. A figure that fell after the check is a drop, held by R-S4 and never read as missing, because a copy a check credited was live once. Any other figure keeps the store's date, and the wait gate judges it. A SKU that `reconcile --live` kept inside the publish window is not recorded by the check, so a kept figure is never dated as fresh. No answer is frozen. A mistake must hold copies out and never send one twice. Take Back moves the figure read inside its own store write, not the screen's. It takes the copies out of `pushed`, then out of `staged`, and says how many it moved; copies drawn from `staged` keep the Staged warning. While a copy of the send is still held or missing, the receipt keeps what went back per card (`taken_back`), is not marked taken back, and offers the rest once it can be judged. A send that offers copies stays listed past the newest 20 and on the card, and one not confirmed stays listed. The card draws at most three of its open receipts, newest first, so the panel stays compact. With more than three open, those that run, are not confirmed or offer copies back take the places first, then those whose orders were fetched this visit, then those that wait on the orders. An earlier receipt that is open only because a card of it is not judged yet takes no place, however many are free. Beside the three stand the newest receipt, where that one is not open and still says something (`standing` in `app/src/SendCard.tsx`), the one that holds Send, and an open one on which Send Anyway was pressed this visit. Every other open receipt sits behind "More Sends". A live check keeps a Take Back or Dismiss made while it was reading.
- **R-S2.** An order's copies count as sold. An open order owes them (`Ledger.open_quantities`). A copy also sold with no pull recorded (`Ledger.order_sales`), on orders that are not canceled, placed since the oldest press that counts: an outstanding line of a shipped order, a line filled by hand and not as sealed product, and a line stood down for any reason but canceled or refunded (`store/orders.py` `gives_back`). An order with no readable time counts. So does an order with a date and no time on the day of that press, because it may have followed the press (`store/clock.py` `latest_moment`). A card marked sold on Inventory, held by no order line, is taken as one of those copies when it was marked after the order was placed, so one sale is taken off once. A line filled by hand takes such a mark first. An order with no readable time that was filled by hand takes the newest one left. A line stood down as not shipping takes the next, so that mark is given to no other line, then one stood down as shipped elsewhere, then a shipped one. A stood-down line takes one only where it was made before the line was closed, and an order with no readable time is otherwise given none (`store/orders.py` `stands_for`, the one rule that every count asks). The store cannot tell that mark from a sale made elsewhere, nor whose card it was. So the marks are read two more ways (`_other_readings`), the oldest mark first: to the oldest order that can take it, or to a copy that stays on the shelf, else to one of a shipped order that nobody answered, else to the copy that left first. In both, a hand fill takes only a mark made before the fill was recorded. The copies of shipped orders that nobody has answered come from the reading that leaves the most of them. The copies with no card at all come from the reading that leaves the most of those. So a copy that any reading leaves short is held. A retired card stands for none of those copies, whatever its reason: the store has no proof which card an order took. The shelf is lowered for the retirement and again for the order, so the copy stays held. Only a sale that can have been made before the reading lowers the gap: an order whose earliest moment (`store/clock.py` `earliest_moment`) is later is judged with its card back on the shelf, and the gap is never more than the copies still there. The send card names the copies of shipped orders that nobody has answered (not filled by hand, not stood down) and their orders, whether or not a copy of the card is short, on one receipt for each card: the last checked one in the ledger's order that counts it and was not taken back, else the last checked one that counts it. Where the card cannot be judged, as while a newer send of it is in its wait, that receipt still names every such order, from the oldest press that counts (`send_routes._shipped_unjudged`). A take back marks no order: where no checked send still counts the card, the newest one taken back names them, and the presses of the ones taken back count too. That receipt is listed past the newest 20 until those orders are marked. The card says them in one line under its receipts, and none inside one: the total of every receipt, and one list with one row for each order. R-S1 says which receipts the card draws. A card reads by the receipt's own name for it, never the order line's product title, and a row shows each name once. One press on that line stands every order it names down as already shipped, with an Undo. A gap is held, with no Take Back and no hold, while the last complete order sync (`Ledger.last_sync`) is older than the live reading or there is none, and the card says so and offers "Fetch Orders", beside Take Back where a receipt offers both, and after a press that failed. Where another press cannot fix the failure (the seller key, or no usable saved sign-in), the card says what to fix, with "Open Orders" beside it for the sign-in. A complete sync is every status, nothing past the detail cap and no unread order that the store does not hold (`server/capture_server.py` `_note_order_sync`), and one that brought nothing new counts. A narrowed fetch and a paste do not. Each fetch range covers at least three months, so a sale on an older order of a send pressed longer ago can be missed under the default range. An order the store holds and a fetch cannot read holds the gap of the cards on it alone (`Ledger.unread_skus`). One the store does not hold holds every gap. Each is let go when the order is pasted by hand at the status TCGplayer shows and the next fetch, which then skips it, completes. After a fetch from the card, it counts the orders not read, and a list over the worklist names each with its reason and says to paste it on Orders if it stays unread. "Send Anyway" opens Send meanwhile, and the copies stay counted. A held answer is named as held when Take Back is pressed. Where some copies of that send are already back, the answer says how many first.
- **R-S3.** Banchi checks a short send again on its own after each wait period, as it does for a written file (`send_routes._polled`), and stops after three re-reads that find nothing new (`send_routes.RECHECK_LIMIT`). Past that, the manual check settles the store but does not re-record the send's check; the snapshot takes the store's own figure, so copies that show late still read as found.

- **R-S4.** A copy a check credited (it was seen live) that later drops from live, with no sale and no open order, is the owner's hand removal. Banchi holds it per copy on the listing (`Listing.held_copies`, written by the live check, `send_routes._hold_removed`). It is never missing, never offered back, and never sent again until the owner unholds it on Pricing (`send_routes.do_unhold`). The send card counts held copies as found. A copy no check ever saw live stays missing. A credit never falls on a re-read, because the credit is the proof of "seen live". Take Back on a receipt keeps the held count: a taken-back receipt still counts the copies it kept (`send_routes._kept`). A run is open on the worklist while one of its SKUs holds copies, so the Unhold row stays reachable. Unhold and Rehold take the live check's lock. The check judges every count on a read snapshot, which holds no writer up, then judges each count that would change again inside its own store write, and writes that one (`send_routes._hold_removed`). A newly held copy that only the claim's first reading counted moves into `pushed` (`store/master.py` `Listing`'s `hold`), so a Take Back of the copies sent leaves it counted. Where a take-off emptied the claim, the hold starts one. Unhold takes the held copies out of the sent count, `pushed` then `staged`, off the sends pressed before they were held (`Listing`'s `unhold`), records them on the newest receipt that counts the SKU out and whose press is not running (`unheld`) so the next check does not hold them again (a running press writes its whole receipt back, so with no other receipt Unhold refuses), and has a way back (`send_routes.do_rehold`) that a later send refuses. Where every send of the SKU was taken back, no check judges it, and the newest receipt that carried it takes `unheld`. A hold takes nothing else off TCGplayer, and it is not the whole-SKU withhold of D100. The sent count stays high while copies are held, so the cap, and the unexplained list of `reconcile --live`, count them as out. That is a named limit. The count stands until a check judges a different one or the owner unholds it.

The stored `check` stays the double-send ledger (`send_routes._credits`).

### The other decisions this touches

- **D33 (the pipeline is reachable from a screen, and one route can spend).** Kept. The cost
  check starts when the sheet opens. The spend press does not exist before the figure shows.
- **D87 (the reconcile is store-wide).** The live check moves off Runs. It runs after the lag
  and shows a preview only when something needs a decision.
- **D105 (the markdown lives where prices are decided).** Extended: listings are sent from the
  same place. The Live tab on Pricing replaces the Mark-down sheet. The sheet's shell command
  goes, and the "Check what is live" press sits on the Live tab (Q7).
- **D156 (every unsent copy is one worklist).** A run's status names its real next step, for
  example "Ready to write", never "Needs pricing" once pricing is answered.
- **The export fetch and its scope (D65, D76, D166, D170).** The rules stay. The fetch now
  starts when a reading finishes. A refusal becomes the run's next step.
- **D174 (a press claims the cards it is about to buy).** Unchanged for a read. A send now
  claims its SKUs in the same shape (`store/sendclaims.py`, below).

### What is still open

1. D100's check on the transport: ANSWERED 2026-09-24, "Allow mixed" (above).
2. Where the caps live, now that they are removed from beside Send.
3. The Runs screen's final shape (Q6).
4. Whether a run stays open until its copies are live, or only until they are sent.
5. Five measurements the review listed before any build. The first pushes one real row to
   Staged and rolls it back. It touches the real account, so it needs the owner's word.

### What is built

BUILT BY THE RUNS LANE, AND NEVER RUN AGAINST THE REAL ACCOUNT. Every path below is proved on a
loopback portal in T7 (`check_send_guard`, `check_send_press`) and in `pricing.spec.ts`. The
first real send needs the owner's word.

- The double-send guard is `pipeline/sendguard.py`. After a send, the live count at TCGplayer
  plus the copies added may never be more than the copies on hand. It reads the fresh live
  export and the shelf. It does not read the store's listing records. `emit --live-guard`
  lowers each card's send quantity to the room that is left, and it names each trim. An export
  with no `TCGplayer Id` or `Total Quantity` column is refused, never read as zero.
- The one press is `POST /pipeline/send` in `server/send_routes.py`. In order, it fetches the
  live export, runs `reconcile --live --write`, runs `emit --live-guard`, pushes the file and
  publishes the file. If the live read fails, the press refuses and nothing is written. With
  `download: true` it stops after the file.
- The check after the lag is `POST /pipeline/live-check`. It runs only when a request asks.
  `app/src/liveCheck.ts` asks on a visit to Pricing or Home. Otherwise one timer in the page
  asks when the wait ends. The first check is due two minutes past the lag, never at it.
- Matching runs by itself (Q4): `POST /pipeline/runs/<name>/match`, called by `#/runs` for
  every run it sees waiting for a match. A refusal is recorded beside the run and is its next
  step, and it is not asked again until its own "Try again" press. T7 `check_run_match`.
- `cli/cmd_reprice.py:published_recently` now reads the send receipts too. Before, a listing
  that went live had no lag guard.
- A mark-down has one press too: `POST /pipeline/markdowns/<stamp>/send`. It keeps D100's
  zero-quantity rule exactly as it was.
- The transport takes a listing file only through a keyword argument, `listing=True`. Since
  round 5 that door takes a price-only row too (the mixed send, above).

The pricing lane follows, with the rest of the screen and the Live tab.

### The review rounds

Rounds 2 to 6 of the adversarial review, each finding and its fix, are the entry
The send press's review record. Round 5 built the mixed send above.
It also ordered two presses in one second by press time, and it folded the taken-back warning
to one line on a phone. Round 6 limited the price rows to the prices the screen named.

### Amended 2026-09-26: the mark-down press requires a fresh read, and checks each price

The owner's word was "Require a fresh read". Before this, the mark-down press read what is live and then pushed a file judged against
the survey, however old. On the owner's screen that survey was 17 days old.

- **Today.** A read from an earlier US Central day sends nothing (`pipeline/reprice.py:read_is_fresh`,
  the same test as every send's prices, `store/clock.before_today`). The
  rule's window is whole days without a sale, so a card sold since the read is one the read still
  offers. A day keeps that gap under the window's own unit. The screen reads the seconds since
  today began (`fresh_for_s`) off the table route. Past it, the bar offers "Read again" in place of Send, and no count or lens figure
  is offered as current. `reprice apply --write` refuses a stale read too, so "Download the file
  instead" cannot write one. `POST /pipeline/markdowns/<stamp>/send` refuses it as `read_stale`
  before TCGplayer is asked anything.
- **Each price, checked against the fresh read.** The mark-down press now runs
  `pipeline/sendguard.py:price_changes`, the listing send's own rule. The price the screen drew
  is the read's asking price. TCGplayer shows another price: the press refuses and names it. Under
  the floor: refused. TCGplayer holds no copy or already shows the price: the row leaves the file
  and is named, and the press goes on. Nothing left: `nothing_to_send`.

Proof: T7 `check_live_markdown_guards`, each rule red under its own mutation.

### Amended 2026-09-26, second: which stored prices a mark-down press carries

The owner's words, verbatim: "if the price i've typed is higher yea". This entry's round-6 rule
("a corpus answer the owner did not type there never rides") now reaches the Live tab with one
exception. A price stored on an earlier visit rides a mark-down only when it is higher than the
live price. The bar names each such card and its old and new price before the press. So a
price the button did not name is never sent. A lower earlier price goes only when the owner
writes it again on this visit. `reprice apply` refuses it otherwise (`earlier_lower`). The
dollar cap is the rule's only (the owner: "Rule only").

A publish moves one upload, scoped by the receipt's id; reconcile skips SKUs published inside the lag window.
