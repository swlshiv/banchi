# D7 — Duplicate copies aggregate by SKU

**Copies of one card and variant collapse into ONE fixture row. `Add to Quantity` = copy count.** Inventory keeps each copy as its own position with its own photo. The app maps SKU to all positions holding it.

Kind: build
Plan: docs/decisions/D147-committed-copies-oldest.md#the-rule (web)

~~**Live quantity caps at 4 per SKU** (a playset; configurable) regardless of copies owned. Rationale: envelope-buster orders; a price spike sells at most 4 stale-priced copies before repricing. TCGplayer's Buylist Max Listing uses the same rationale.~~

**THERE IS NO STANDING CAP (rewritten in place, 2026-09-07, operator's instruction).** Every copy a run holds that TCGplayer does not already have goes out. A cap is something a SEND asks for. That is `emit --cap N`, and the field under the press on `#/pricing`'s send bar. The ordinary press asks for none.

**A send may also take listed copies down to its cap.** The choice beside that field starts off, and the screen counts what would come off. It is `emit --cap N --take-down`, and it writes D100's take-off row for each SKU with more than N live.

**The operator retired both reasons.** Asked whether either still applied, the operator said neither did. The struck text stays as the record of why the bound existed.

**A cap never stopped a copy being sent twice.** That is what makes removing it safe. The unsent count stops that (D147). The cap reads a quantity. Removing the bound removes exposure limiting only. A re-emit is still a no-op.

**The figure survives as an offer, not a default.** `pipeline/pricing.py:LIVE_QUANTITY_CAP` is still 4. A press may still propose it. A send no longer inherits it. ~~`policy.live_cap` remains for a store that wants a standing answer. It reads `None`, meaning no cap, when nothing has written one.~~

**The standing key is deleted (amended 2026-09-08, operator's instruction).** The operator ruled that caps live per send only, with no standing key. The struck clause was the implementer's addition. The operator chose a control on the run. It says "cap this send at N" before the file is written. It is opt-in and per send, so nothing standing changes. A standing key would be a change.

**`--cap N` is the only place a cap is named.** Removed: `Corpus.live_cap`, its `to_payload` write, its `policy_for` entry, and `corpus.live_cap_for()`. `Decisions.live_cap` goes with them. `cli/cmd_emit.py:_cap_for` has one voice, not three. `decisions.parse_live_cap` stays as the validator for the flag. It refuses `0` and a negative, with a sentence.

**A store that still holds the key is refused by name.** It is never silently uncapped. Ignoring the key would drop a bound the operator asked for, and say nothing. This applies D86's rule for a legacy `decisions.json` to a legacy key. Silence is the harder failure here. `Corpus.parse` rebuilds `policy` from named fields. `keep` preserves only unknown TOP-LEVEL keys. So an unrecognised policy key is destroyed on the next write, not carried. `null` passes and is dropped. A store that cleared its cap holds `null`.

**What the deletion kept.** `policy.per_run` survives with its other four keys. `policy_for` folds the override over a `standing` dict. `#/pricing` writes a per-run `threshold`, and narrowing the fold would lose it. `SearchGroup.cap` and `PricingWorklist.live_cap` left the wire. Neither had a reader in `app/src`. `SearchGroup.listable` has one. It is the shelf count now, not `min(cap, on hand)`. The `cap` and `listable` pair let a screen draw the rule or what the rule allowed. With no rule, there is one field.

**A default-built corpus carried the retired bound (fixed 2026-09-08).** `Corpus.parse` read an absent key as `None`. But `Corpus.live_cap`'s dataclass default stayed `LIVE_QUANTITY_CAP`. `to_payload` writes that key unconditionally. So a default-built corpus carried four. The first save of a fresh store wrote the retired bound into `policy`. `server/pipeline_routes.py`'s fallback, for a corpus it could not read, invented a cap nobody set. `live_cap_for`'s except arm was changed to stop doing this.

**It hid a second defect.** `pipeline/merge.py` merged legs' caps with `max(leg.match.live_cap for leg in legs)`. That was total while the field was an `int`. Once this entry was rewritten, it compared against `None`. It raised `TypeError` on the shape a merged send exists for: a SKU held by two or more runs. Nine harness tests and a full `make check` stayed green. Every case ran on a store whose corpus default still answered four. Correcting the default made the crash reachable. `t7:check_merged_emit_uncapped` now reaches it.

**The merge took the wrong cap.** `max` returns the LOOSEST bound. A send spanning a run held to 2 and a run at 4 offered 4. Every other cross-run rule in that module is conservative. `_merged_cap` takes the smallest cap any leg names. `None` never outranks a figure. No bound is not a large bound.

**The figure is a ceiling on copies live (amended 2026-09-08).** `add_to_quantity` is `live_cap - copies_out`. That is D59's arithmetic, and it is right. A SKU with seven copies already at TCGplayer and a figure of four adds **nothing**. The control read "at most N of each card". `--cap N` read "send at most N copies". Both describe a send quantity, which is a different control. Measured on a ten-copy SKU with seven out, every figure from 1 to 7 wrote no row.

**The cap counts the copies the live guard sees (amended 2026-09-25, a defect fix).** `emit --cap N --live-guard F` spent the cap against `copies_out` alone. That figure reads the store and the join's export. When `F` showed more live copies than either, the cap did not move. So `--cap 1` over one live copy sent one more, with two live. `cli/cmd_emit.py:_apply_guard` wrote the guard's count to `SkuMatch.guard_live`. `copies_out` and `live_now` took the larger reading. `pipeline/merge.py:_merged_match` took the largest reading of its legs. The one-run and several-run paths then agreed.  T7's `check_send_matrix` pinned it in the `capguard/*` rows. Those cover live copies below, at and over the cap, on both paths. Each row was red on the unfixed emit.

**Larger reading, not the sum (owner ruled 2026-09-25 to take the larger reading).** For the cap, the sum is the safe direction. The two readings can count different copies, so the true count out is their sum. But a pending copy that has landed is in both readings. The sum counts it twice. It under-sends on each ordinary re-send. The larger reading never counts a landed copy twice. It can overshoot the cap by up to the number of pending copies. The rule below replaces this one.

**The guard's reading is its own field, so a trim stays a trim.** `_would` measures the send without the guard, through `SkuMatch.unguarded_room`. The first version wrote the guard's count into `held_out`. Under a cap, that closed the room before the trim was measured. A card the guard trimmed then read as "asked for none". The headline said every card needed a price. Rows `share/{one,two}/cap1-guardall` pin it. Both were red on that version.

**The mismatch was survivable only while the cap stood.** A bound of four over everything kept `copies_out` near it, so the two readings agreed in practice. A per-send cap made uncapped the default. `copies_out` now grows with every press. The subtraction then answers zero for any SKU ever sent. That is the ordinary case, not the corner.

**The rule above is replaced (owner ruled, 2026-09-27).** The operator ruled that capping is available only once the store is reconciled with live. Asked to choose between "the larger" and this rule, the owner chose this one. It replaces the 2026-09-25 amendment. It does not sit beside it.

**`emit --cap` now refuses a card outright while a copy sent since is still pending.** It no longer spends the cap against either reading. Each reading can be wrong alone. Measured overshoots: one pending copy and one unseen live copy, under a cap of 2, sent a third. Three pending copies with four live, under a cap of 5, sent an eighth. "Pending" is not a new clock. It is `nothing_to_add`'s arithmetic, `copies_out - live_now`. `cli/resolve.py:_copies_out` computes both halves. `SkuMatch._cap_pending` reads that gap as a yes-or-no answer. It is not a second copy of the sum.

**Once a SKU is not pending, the store's `live_now` is the true count.** The cap is spent against it alone. `copies_out` and `live_now` no longer read `guard_live`. `SkuMatch.guard_live` and `unguarded_room` are deleted. No second reading is left to max or sum. The refusal names the remedy in the screen's words: "N copies sent and not yet seen live — read what is live, then send again".

**The refusal is only as true as `_copies_out`.** A zero reading means not live (D150). A copy stuck in TCGplayer's Staged list is out of scope by the owner's choice. So `_cap_pending` can read "not pending" on a card TCGplayer still holds.

**The guard file (`emit --live-guard`) keeps its other job.** `cli/cmd_emit.py:_apply_guard`'s `sendguard.room` trim, applied to `asked`, still bounds a send to what is physically on hand. It runs whether or not a cap is asked for.

**Two wording gaps closed in the same pass.**
1. A guard trim on a SKU the cap had already closed to nothing was invisible as a trim. `sendguard.trims()` never names a `would` that was already zero. So the guard's zeroing of `asked` read as "this send asked for none of this card". Those are the operator's own words, for a zero the operator never typed. `SkuMatch.guard_trimmed` tells the two apart. It is set only in `_apply_guard`. `nothing_to_add` now uses the words the visible trim already uses: "TCGplayer already holds every copy on hand". They replace naming the guard, a mechanism no screen exposes (D196, on review).
2. The empty-send headline had no clause for a card the cap closed. Three places compose it: `pipeline/merge.py:empty_send_sentence`, `server/send_routes.py:_empty_reasons`, and a client-side copy, `app/src/standing.ts:emptySendTitle`. All three counted `needs_price`, `under_cut_off` and `live` (a guard trim). None counted the cap. They now count it apart, as `capped`, over `SkuMatch.capped`.

**Covered by T7's `check_send_matrix`.** The `capguard/*` rows went with the rule they proved. `freshcap/{one,two}/{below,at,over}` prove the replacement: a fresh, reconciled reading still caps exactly. That also proves a stale reading stops under-sending once it is reconciled. `pendingcap/{one,two}` proves the refusal, and that an untouched card in the same send still goes. `capsempty/{one,two}` and `share/{one,two}/cap1-guardall` prove the two wording gaps. The second gap is on the CLI sentence, the route's title and the screen's title. Each new row was red against the unfixed code first. `share/{one,two}/cap1-guardall` is the one row kept from the 2026-09-25 rule. It proves the guard's on-hand trim stays untouched.

**The operator chose the ceiling.** The operator first picked the send-quantity reading. That choice rested on an estimate of implementation cost that was wrong. The ceiling needed four label edits and no test changes. The send quantity needed one arithmetic line and **19 harness assertions rewritten**, because D59's tests encode the ceiling throughout. The estimate was corrected and the choice retaken. The wording is the fix. The arithmetic was never in question.

**A number on each card's row is a send quantity (amended 2026-09-11, on the operator's report).** The operator reported that quantities could no longer be selected to sell. The operator wanted caps removed at store level, and still wanted per-card quantities case by case. The ship-bar field, present on both bars and labelled "hold to N live per card", was a ceiling on copies live. It counted copies already out. It could not say "two of THIS card". On a SKU with copies already out, it said nothing. The Qty column beside it was a read-only "N of M". Nothing had been removed. The owner had been asked to choose on 2026-09-08. The control they now wanted was the other reading, per card.

**The owner ruled that a number on each row means COPIES TO SEND IN THIS FILE.** Type 2 and two copies go, whatever TCGplayer already holds. The bound is the copies on hand that are not already listed. The ceiling stays in the ship bar for a send that wants one. The two compose to the tighter one. This entry names two per-send controls, and still no standing one:
- `--cap N` and the field on the send bar hold every card to a ceiling.
- `--quantity SKU=N`, repeatable, and the Qty field on every `#/pricing` row, send that many of that card.

**Neither is written anywhere.** A quantity is not a fact about the card. D86's hold is a fact, and it lives in the corpus. A quantity is a fact about one press. It is held in the screen as typed, and the write spends it. A send whose answer arrives clears the figures that it carried, as they stood at the press. One that survived would send the same copies again on the next press. Three kinds stay. A figure outside the press stays: one on a card of a run that was not picked, one on a card that waits for a tick or a price or is kept off TCGplayer, and one typed while the send was out. So does a card that the answer names as left out, or whose listing it kept back because the price had moved. A `0` on a card with live copies stays until a send takes that card's price: cleared by any other send, it would let the next press move those copies. A press that sends left-out prices alone clears no figure. `0` is a real answer: none of this card this press. It is not a hold. `pipeline/join.py:SkuMatch.asked` carries it. `add_to_quantity` is `min(asked, room)`, where `room` is what the ceiling and the shelf allow. `nothing_to_add` names a zero in its own words. A figure past what can go is clamped on the way out of the field. The report NAMES the clamp: "asked 9, only 3 can go". A SKU the send does not hold is named back. A typo behind an accepted flag would otherwise vanish. Every leg of a merged send carries the same map. `pipeline/merge.py` spends it once across the union, as it spends the cap. Covered by `harness.tests.t7.emit_pricing.check_emit_send_quantity` and four cases in `app/tests/pricing.spec.ts`. The ship-bar cap field's placeholder was clipped to "no ca" at 56px. It was widened.

**`min` hid the figure that explains a refusal.** `nothing_to_add` printed `min(copies_out, live_cap)`. Five copies out against a cap of two read "2 of the 2 this SKU may have out". That is true of the cap and false of the store. Both arms now name the overrun. One reads "5 live, over the 2 this send asked for". The other reads "5 already out against the 2 this send asked for". The original argument was that "6 of the 4 is not a sentence". That is a reason to word an overrun, not to suppress it.

**A merged send names what it dropped.** `MergedSku.rows()` filters `add_to_quantity == 0` out of the file. `cli/cmd_emit.py` printed the dropped list only inside `if not rows:`. A partial capped send wrote the file, reported `import  10 row(s)`, and named the other forty nowhere. The single-run path had a `no room` block that did this. The two had diverged. That was the silent drop `CLAUDE.md` forbids.

**The cap is asked for at `emit`, not at `join`, on purpose.** `join` reports what the shelf holds. `emit` writes the file. A cap named at join time would be a promise a later emit could break. That is the join/emit disagreement `--split-threshold` already showed once.

**"Configurable" became true on 2026-09-06.** The parameter was threaded from the start: `SkuMatch.live_cap`, `join(live_cap=…)`, `resolve.load(live_cap=…)`. No caller passed anything but the module default. No flag set it. No policy key held it. `server/pipeline_routes.py` read the constant directly in three places. `server/capture_server.py` read it in four. Until 2026-09-08 it was `policy.live_cap` in `inventory/prices.json`, store-wide. It was overridable per run through `policy.per_run`, like `rule`, `basis`, `sub_threshold` and `threshold`. That made it the first writer of the run-level override D86 named as its reopening condition. The figure moved to `pipeline/pricing.py`, which `join` and `corpus` both import. Neither imports the other, so the default and the policy key cannot drift. Every caller and document spells it `join.LIVE_QUANTITY_CAP`. A present-and-unusable value (`0`, `"four"`) is refused at read time by `decisions.parse_live_cap`. It is not clamped. A cap of zero emits nothing for every SKU. It would read as a broken pipeline.

Excess copies are backstock at known positions. Refill on later imports as `Add to Quantity = min(cap - live, backstock)`, with live quantities read from Export From Live. Price is per SKU and shared across copies.

### Copies are fungible, and `live` is a quantity, not a set of addresses

Amended 2026-08-23 by the owner. This entry used to say order pulls select specific positions. `cli/cmd_join.py` implemented that literally. It walked `positions_for_sku`, kept the staged copies, and promoted the first N. So four of seven identical cards were sellable and three were not. The owner ruled that any copy may be live, not specific positions. If 3 of 15 copies are marked live, any 3 are live.

So the three listing stages moved off the card and onto the SKU:

- A position's `state` is `captured`, `identified` or `sold`. It describes one physical card. `pushed`, `staged` and `live` are no longer in `master.STATES`. `check_state` refuses them. That stops a caller using the old `set_state(key, LIVE)` and getting a per-position flag back.
- `store/master.py:Listing` holds `pushed`, `staged` and `live` as counts per SKU.
- **Every unsold copy is sellable.** The pull marks whichever copy the hand reached. A sale is COUNTED AGAINST the SKU's reading. It does not edit that reading (D115, 2026-09-07). `live` is what the last export said. `sold_here` is what has sold here since. The figure on screen is the difference, floored at zero. It decremented `live` directly until then. That is how one copy was subtracted twice. An export that already knew subtracted it once. The sale subtracted it again.
- Copies on hand is a count of unsold positions. Listed quantity is `min(cap, on hand)`.

**That `min` reached the pipeline, not the screen, until the owner caught it (2026-08-25).** `pipeline/join.py:add_to_quantity` has always bounded by copies held (`min(room, uncommitted)`). But `GET /search` sent the bare `LIVE_QUANTITY_CAP`. `CardLocations.tsx` drew it as the denominator of `listed N of ...`. A card the owner had one of read **`listed 0 of 4`**, beside `on hand 1`. The cap was not wrong. The fraction was wrong. A denominator reads as what is achievable. Three of those four copies do not exist. D20 names this failure at box scale. Here it was at SKU scale.

`SearchGroup` now carries **both**. `cap` is the rule. `listable` is `min(cap, on hand)` for that SKU. The server computes it. `app/src/server.ts` records that the app may not compute the live cap. A `Math.min` in TypeScript would keep the rule in two places. T7 asserts the arithmetic, not the literal, so it moves when the cap does.

**The decrement is an optimistic local estimate, and that is not a weakness.** D8 and D11 put the authority in the TCGplayer export's `Total Quantity`. `join` reads it on every run. So this number was never a second source of truth. A run corrects any drift a between-run sale introduced. The failure this ordering prevents is the opposite one. It holds the count back until a join. Then the app disagrees with the shelf the operator is standing in front of.

**Backstock is a number, not a place.** "Excess copies are backstock at known positions" stays true in the only sense that matters. Every copy is at a known position, and the app maps SKU to all of them. No copy is *designated* backstock. Nothing may reintroduce a per-position listing flag to make one.

### The map was false for every copy past the fourth

The owner found this on 2026-08-30. `cli/cmd_emit.py` wrote the card's identity (`sku`, `condition`, `run`) inside a loop. The loop ran over `SkuMatch.live_positions`, which is `uncommitted_positions[:add_to_quantity]`. So it was bounded by the `live_cap` of 4. The cap reached the record. The record is how many copies of a card we know the name of.

The owner ruled that the cap was meant as a gentle heads-up to list four by default, mainly for cheap cards, and was never meant to shape the record. It took a different shape. The cap is a rule about the LISTING, meaning the envelope-buster order and the stale-price spike above. It had become a rule about the RECORD.

**An unstamped copy is not backstock as defined above.** Backstock is a number, and `backstock_positions` is a real answer this pipeline computes. A copy with `sku: null` is something else. It is invisible to `GET /search`, absent from `positions_for_sku`, and uncounted by `copies_on_hand`. The map this entry promises did not contain it.

**Measured on the owner's store the day it was found:** Rengar, Trophy Hunter (9189797, $30.81) holds SEVEN copies (3/1, 3/2, 3/4, 3/17, 3/20, 3/30, 3/36). Four carried the SKU. The screen reported four on hand for a card with seven. The three it could not see were the most valuable cards in the box.

**The stamp runs over `uncommitted_positions`. The count runs over `live_positions`. Keeping them apart is the fix.** `pushed` is a commitment that a CSV row was written. A backstock copy has no row. One increment serving both loops would push the count past `add_to_quantity`. It would double-stage on the next import. `docs/GATES.md` records that failure from the first real post-import re-emit.

**It is `uncommitted_positions`, not `positions`. The other choice would have made the fix worse than the defect.** The obvious repair is to iterate every matched position, and that destroys data. `cli/resolve.py` marks a copy committed when the copy is in a TERMINAL state. So every sold and retired copy of a matched SKU sits in `match.positions`. `store/master.py:set_state` has no terminal guard. Iterating them would move a sold card to `identified`. That loses D10's permanent gap and D26's terminal state, silently. Measured on the same run, **eight of its 33 matched positions are sold**. One re-emit would have resurrected all eight. `uncommitted_positions` cannot contain a departed copy by construction.

**Excluding the committed ones loses nothing.** A copy committed by having LEFT is not this command's to relabel.

**Idempotence is untouched.** It lives in `pipeline/sendguard.py` `unsent`, which takes what the `Listing` counts say is out off the copies on hand and never asks which card was sent. Widening what gets stamped cannot change what gets pushed. D54's rule that a re-emit adds and never subtracts still holds.

**What it recovers is small today and structural from here.** Three cards on the owner's store, Rengar's backstock. Only two runs were ever emitted, and only one SKU in them holds more copies than the cap. Of the 715 records, 502 carry `sku: null`. They are overwhelmingly not this gap: **498 of them are box 2, whose run was joined and never emitted.** That is a different gap with a different remedy.

**A second effect.** An unstamped copy is on hand only for an act that matched it (D147). Full stamping puts every matched copy in the pool for every act.

**Covered by T7's `check_emit_identity_stamp`, in its own isolated home.** Seven copies of a holofoil-only number are the case. Every copy carries the SKU. `pushed` stops at the cap. The import file asks for exactly the cap on one row. A sold copy survives a re-emit. Three mutations were seen failing before it was kept. They were the original `live_positions` loop, the naive `match.positions` loop, and a shared increment. Each was red on a different assertion.

### The cap itself is the owner's next question. Recorded, not built

On 2026-08-30 the owner was shown the fix above. The owner was also shown the note that a value-dependent cap was the other half of their instruction. They would like the cap to depend on value, and ruled that for now what was done is fine. So the flat 4 stands. This paragraph marks that it stands by default, not by argument.

**What is questioned is the flatness, not the cap.** The reasoning above is untouched. A cap still blocks the envelope-buster order. It still bounds how many copies a price spike sells at a stale number. The owner doubts one number serving every card. The concrete case is Rengar at **$30.81**, capped at four by a default reasoned about with commons in mind. D9 draws the same line one register over. There, the threshold and the floor are derived from a labor bar, not picked. A cap derived the same way would be a number with an argument behind it. It would not be a constant nobody has revisited.

**When it is made, it is a change to THIS ENTRY, and the shape is already here.** `SkuMatch.live_cap` is a per-match field, `None` (no cap) by default. `pipeline/join.py:join_batch` takes `live_cap` as an argument. So a rule that reads the row's own market price has a place to live. It needs no schema change and no new wire field. The argument is still open. It needs the bands. It needs the cap in each band. It needs a choice: a per-run setting like D9's sub-threshold disposition, or a standing rule. None of that is argued. A cap that varies is a cap an operator must predict. So the screen half is part of the question, not a follow-up.

**Nothing is blocked on it, and nothing should wait for it.** The defect above was that the cap reached the RECORD. That is fixed, whatever the cap becomes. The identity write no longer reads `live_cap` at all. This decision can be taken later without touching that seam again.

### What is still open

- **A cap that depends on value.** The owner wants one, and the paragraphs above keep the case. The bands, the cap in each band, and a per-run setting against a standing rule are not argued. Nor is how an operator predicts a cap that varies. Owner's ruling, Cockpit item 230 b: kept as an open question.
