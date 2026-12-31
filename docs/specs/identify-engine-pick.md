# Pick the identification engine for each run

**Status: phase 1 is built (the per-run picker, the free read, the second look). Phase 2, the background reader (section 8), is built and off by default. Its two ship gates are measured and wait for the owner.** D2 (identification is Haiku vision, end to end) carries the owner's ruling. For each run, the owner picks who reads the cards: Haiku or the stock-photo matcher. The owner ruled the free read the default pick.

Six questions frame this spec. Q1: what the matcher cannot do. Q2: when it may decide. Q3: where its candidates come from. Q4: what it weighs. Q5: where the pick sits on screen. Q6: how the pipeline stays one path. Every figure is marked measured or unmeasured.

**The two engines.** `haiku` is the existing paid read. `marqo-b` is Marqo ecommerce-B, an open image-embedding model, run on onnxruntime. It embeds the cropped card photo. It ranks that vector against the embedded stock photos of the cards the run could hold. The wire names are `haiku` and `marqo-b`. The screen uses the operator's words (section 6).

## 1. What the spike measured

The spike ran read-only on the owner's store, on 500 real photographs: 300 Riftbound and 200 Pokemon. Each card has a confirmed SKU. The crop is the one `detect_card` and `registered_card` already cut. `detect_card` found the card in 500 of 500 photographs. The eval scripts and raw results are not in the repo.

- Marqo-B ranks the right card first for 99.2% of the 500 (measured). Riftbound 98.7%, Pokemon 100%.
- It ranks the right card in its first five for 99.8% (measured).
- Near-duplicates share a name with another number in the same set. Marqo-B is right for 99.2% of them (measured).
- The right art with the wrong printing wins for 0.2% of all cards. That is 0.8% of near-duplicates (measured).
- A 256-bit perceptual hash ranks the right card first for 51% (measured). It is not an engine.
- Pokemon is the easy case. The photos cover one set and 109 distinct printings. Photos of one printing can sit on both sides of a split. Treat the 100% as optimistic (measured).
- One Piece is unmeasured. The store holds no One Piece card.
- Haiku's own figure is T1 on 150 official flat images, scored on name and join key. Read it from `make status`, not from this page. The two figures do not compare: the images and the tasks differ. Nobody has run Haiku on these 500 photographs. DEBT63 (T1 never compared with Scan & Identify) is the same gap.
- Haiku 5.5 batch price is $0.05 input and $0.25 output per MTok (`identify.cost`). Per-card cost is unmeasured on Haiku 5.5; `identify.cost` quotes it. The whole-store total is unmeasured on Haiku 5.5.
- Cost is not the reason for the matcher. The reasons are speed with no batch wait, no network for the read, and a second opinion.

## 2. What the Haiku read gives that the matcher does not

| Haiku gives | The matcher | A matcher run does |
|---|---|---|
| Name read from the print | Takes the name from the matched catalog entry | Writes the same fields. No gap when the card is in the pool. |
| Collector `number` and `printed_total`, as printed | Takes both from the matched entry: the tcgcsv `Number` cell, or the vendored set file | Builds the join key with `number_index_key` from catalog data. It is exact. No gap when the card is in the pool. |
| `finish`: normal, holo, reverse holo or unknown | Cannot read foil. It reports `unknown` every time. | The finish ladder (D3, variants resolve by a fixed ladder) runs on the claim and the catalog. See below. |
| `confidence`: high, medium, low | Has a cosine margin and a similarity | The accept rule in section 3 sets `high` or `low`. |
| The set hint, as a prompt hint | The hint narrows the candidate pool | See the set rules below. |
| A read of any card, stock photo or not | Cannot place a card whose printing has no stock photo | Does not accept that card. The paid read gives it a second look. See below. |

**Finish (D3).** The prompt gives Haiku a finish field with an `unknown` member. The ladder already treats no detection as a `detected_finish` of `None`. Rung 1 is the capture-time claim. Rung 2 is the catalog row, when one condition remains. Rung 3 is detection. Rung 4 is review.

A matcher run never reaches rung 3. A card with no claim and more than one stocked finish ends at rung 4 and lands in review with the existing reason `ambiguous_no_signal`. Review gets the cards the matcher accepted that the ladder could not finish (`pipeline/variant.py`), and every second-look card. No new reason code is needed for the first kind.

Detection is weak evidence. On box 2, the owner's measurement put its false contradictions at 42%. That is why the ladder lets a claim outrank it. How many unclaimed multi-finish cards sit in the owner's boxes today is unmeasured.

**Set hints and widening (D76, a set hint's width is per game; D170, a Pokemon run names its sets).** These rules scope the TCGplayer export fetch, not the Haiku read. They stay unchanged for both engines, because both still join against the export. The matcher adds one use of the same facts: the candidate pool.

**The rule: a printing with no stock image blocks only a match that shares its card name.** The fingerprint index (section 4) lists every numbered product of every set it covers, with or without a photo. The pool is the fingerprinted printings of the sets that apply to the card.

- **A hinted card.** Its pool is its hinted set.
- **An unhinted card.** Its set is unknown, so its pool is every set of its game, except the promo sets (below).
- **The look-alike guard.** After the match, the matcher compares the best answer's card name with the names of the pool's no-image printings. If the best answer shares a name with one, the card is not accepted. Every other card stays eligible, whatever else is missing from its set. A printing a build has planned and not read yet (`match.S_PENDING`) guards its name the same way, in an unreleased set too, and its set still counts as unread. So no card is accepted against a half-built set.
- **The premise, measured:** a no-image printing loses to its same-name twin. When the true printing has no photo, its sibling with the same name wins. In the absent-photo test, 96 of the wrong accepted answers were same-name siblings (section 3). The held-out check (section 3) tests the guard.
- **Sealed product and anything with no number** is never matched. It has no card photo to compare.
- **Promo sets are left out of the pool.** A promo set is a set whose name holds "Promo". A card hinted into a promo set is never matched. It goes to the second look.
- **A pool of one printing** (a set or a card name with a single printing) needs no change. The guard checks the best answer's name against the no-image names, so it still works. A one-printing pool can only mislead when its one printing has no photo, and then the guard blocks the name.
- **A set the index does not cover** cannot be guarded. Every card that needs it goes to the second look until the fingerprint refresh press covers it.
- For Pokemon, D170 already makes every run name its sets. An unhinted Pokemon card cannot reach a matcher run. The pool is therefore never the whole Pokemon category.
- For Riftbound, "every set of its game" is every Riftbound group that holds a numbered product. Riftbound's export scope is `category`, so the pool and the export agree.
- A named set did not help accuracy in the spike. On Riftbound, pool-wide and set-only top-1 were both 98.7% (measured, first round). The pool rule exists for the absent-photo case, not for accuracy.

**Cards the matcher does not accept.** The owner ruled that the free read runs first. Cards it finds under an accuracy threshold get a second look by Haiku, then reach the review queue. Haiku reads only the low-confidence cards, not all of them. One press runs both reads. The matcher reads every selected card first. It stops accepting a card when:

1. The look-alike guard fires.
2. Its pool is not complete, so the guard cannot run.
3. Its margin M is below the rule in section 3.
4. Its floor S is below the rule in section 3.

The first rounds of the spike never tested the absent-photo case. A second test removed the true card's stock photos from the pool, so every answer was wrong by construction. Section 3 gives the result. For a card the matcher does not accept, the same press does this:

1. The matcher writes no identification for it.
2. The press sends the card to a Haiku batch at once. This is the second look. Only these cards are sent.
3. Haiku's answer is not saved as the card's identity. It goes to the review queue. The cache entry for that answer carries the second-look marker. A later press that adopts the entry from the cache keeps the hold. A person's answer in review is what releases it. The entry shows the photo, Haiku's answer and the matcher's top pick. A person decides.
4. The run record keeps the matcher's reason and top three picks (name, number, set, score) for each such card, beside Haiku's answer. The receipt says how many cards the matcher took and how many went to the second look.

Nothing is guessed at any step. A card Haiku answers wrongly cannot reach a listing, because a person sees it first.

**Money is named before it is spent (D180).** The quote states how many cards the matcher will take free, how many go to the second look, and what that costs. The press needs the same confirm as a paid send. When the index is ready, the preflight runs the matcher over the selection and counts the cards. The figure is measured. A dry run over more than 200 cards does not run the matcher, because the screen's request waits for it. Its quote states no count. It says the count waits for the run, and names the most the run can cost: every card a second look. The confirm names that maximum. The real press always counts, in its own child. No figure in a quote comes from an assumed share. Before the index exists, every card is a certain second look, and the quote says "certain". The background reader (section 8) stays free. It never spends. A card it cannot accept waits for a press.

**The owner holds no promos, so promos are out.** Printings with no stock image that are promos are left out of the matcher's pool. Unhinted Riftbound cards match against the main sets. A promo card is never read by the matcher. It goes to the paid read.

**The premise holds today** (measured, store opened read-only). The check joined the `cards` table to the `skus` table. It covered all 2,961 Riftbound cards the store has held in any state, which are 806 distinct SKUs.

- None sits in a set named "Promo". Every card sits in Origins, Spiritforged, Unleashed or Vendetta.
- None has "promo", "prerelease", "judge", "serial", "signature" or "overnumbered" in its name, set, product, printing or rarity.
- None is one of the 229 products that have no photo.

**The known risk, in one line.** If a promo enters the store, the matcher could read it as its main-set twin. Organized Play promos repeat main-set numbers.

**What catches it.** The promo guard is cheap. At queue build and at preflight, the run asks the store one question: does any held card sit in a promo set of this game? If yes, unhinted cards of that game go to the second look. It is one query on `cards.set_name`, which has an index. It is built (`held_promo_games` in `identify/match.py`) and runs once per read and per preflight. The reason code is `promo_held`. A store that cannot be read counts as holding a promo in every game. A promo that is hinted into its promo set goes to the second look without it. Two cases are open items. A promo whose set name does not hold "Promo" is not caught. A card whose `set_name` was never filled in is not seen.

**The 229 products with no photo** (measured). The CDN answers 403 with an XML error for every size of each image URL. The working images answer 200. CloudFront answers 403 for a key that does not exist. So each is a product with a URL and no photo. They count as "no stock image". They sit in the index as no-image printings, and the guard reads their names.

| Group | Products | What they are |
|---|---|---|
| Organized Play Promotional Cards | 174 | Promos. Left out of the pool by the owner's rule. |
| Promotional Cards | 6 | Promos. Left out of the pool. |
| Radiance | 11 | An unreleased set, due in about a month. No special case: its names are blocked by the guard until images exist. |
| Spiritforged, Unleashed, Vendetta | 38 | Runes (numbers such as R01b) and Tokens (numbers such as T01 // T05). Not promos. Not broken links. |

- The owner holds 96 Runes (measured). Their printings all have photos. None of the 38 is held today.
- The fingerprint refresh press picks up Radiance after release. It reads the missing images and clears those names from the guard.

**How many of the owner's cards are eligible today** (measured, before the read). The store holds 3,501 numbered cards with a SKU: 2,959 Riftbound and 542 Pokemon. The guard blocks 163 card names. 479 held cards carry one of those names (414 hinted, 65 unhinted). **Eligible: 3,022 of 3,501 (86.3%).** The 479 go to the second look. This is a pre-read estimate. The guard fires on the best answer, so a card with a blocked name may still be read when its best answer has another name. It is a floor on eligibility. How many of the 479 the real read accepts is unmeasured.

**Games the matcher refuses.** `pokemon_code` and `misc` have no stock photos. Code cards follow their own rules. No code-card photo is ever embedded, copied or matched. The matcher serves `pokemon`, `riftbound` and `one_piece`.

## 3. The accept rule

The matcher ranks every stock photo by a hub-corrected score: `cosine - HUB_BETA * r`, with `HUB_BETA` 0.5. A stock photo's `r` is its mean cosine to its `HUB_K` (10) nearest other photos of the same game, so a photo that sits close to many others ranks lower (`Index.hubness`, cached on the index, read over the whole game and not only the pool). The matcher answers with its best card and two numbers. The margin M is the corrected score of the best match minus the corrected score of the second. The floor S is the raw cosine of the best match.

**Accept only when all three hold:** the look-alike guard does not fire (section 2), M is at least 0.04 (`MARGIN_MIN`), and S is at least 0.69 (`FLOOR_MIN`). An accepted card gets `confidence` of `high` in the identification record. The owner ruled both values: a card under either gets a Haiku second look. Measured with the hub correction on 3,605 filed non-free cards (read-only): all accept rules together took 3,297, 4 wrong, 1 of them human-cleared. The baseline rule alone took 3,006, 1 wrong.

**Every other card gets the second look** (section 2). Haiku's answer for it is held for review, with one exception. If Haiku is `high` and names the same printing as any of the free reader's top three picks, the card is not held. It resolves like an accepted card. Finish and condition rules still apply. Same printing has two guards, applied to each pick on its own. The whole set label folds equal (`pipeline/setnames.py` `fold`, so `Origins` is not `Origins: Proving Grounds`). The number part is present and equal. The printed total, from the pick or the paid read, equals the row's. A missing total holds the card (`join._pick_number_is`; `number_agrees` reads a blank as agreement, so it is not used). A name alone never counts. A readers_disagree card also offers the pick's rows, only those with the pick's number. Every other pairing stays held, with its own reason: `readers_disagree` when both are named and differ, `second_look_unsure` when Haiku is below `high`. Never `low_confidence` over a high read. Measured: the owner took the agreed card 12 of 12, and the free pick 0 of 10 on disagreement. Over 95 past second-look cards, Haiku matched the 2nd pick on 28 of 28 final answers and the 3rd pick on 11 of 11 (6 and 3 of those bound by a person). The rule lives in `pipeline/join.default_router`. An entry with one pick, from before the top three were stored, behaves as the top pick alone. A queue refresh re-reads the picks from the entry (`cli/requeue.py` `plan`). The join marks such a card as a second-look card, and the router sends it to review at any confidence setting.

**The print this Mac reads** (D2) may settle a held Riftbound card too, when the printed set and number are one catalog card and a name agrees. And a card about to be stored as another card than it prints goes to Review as `print_disagrees`. The rule is `pipeline/join.py` `join_batch`; the reader is `identify/printread.py`.

- **A rarity claim settles one card's printing.** When M is under 0.04, the top two are one card. That needs the names to match once a bracketed suffix goes, and the collector numbers to match once an alt-art letter goes. The card's `rarity_claim` equals the catalog `Rarity` of exactly one of the two. The matcher accepts that printing if S holds and both conditions above hold. Different cards, a claim that fits neither or both, and no claim stay refused. The rarity is read at read time from `StockImages.catalog_products`. Pokemon has none there, so it never settles. The result's code is `printing_settled_by_claim`. This is the same pick `variant.resolve` makes from a finish claim.
- **A rarity claim narrows the field (rule 1).** When the baseline refuses, the claim removes every printing whose catalog `Rarity` it contradicts, inside the game's own pool (Riftbound: every set when unhinted; Pokemon: the hinted set, D170). A printing with no rarity stays. The matcher accepts only when all three hold. The narrowed winner is the unnarrowed top-1. That card's own rarity is known and fits. The accept rule holds on the narrowed field. The claim never adds a competitor and never moves the pick. The no-photo guard narrows the same way. Code `narrowed_by_claim`. Measured on 2,953 paid-identified cards: 204 accepted, 0 wrong.
- **Battlefields accept at a lower floor (rule 2).** A card whose catalog `Card Type` is `Battlefield` is accepted at M of 0.10 and S of 0.45 (`BATTLEFIELD_MARGIN_MIN`, `BATTLEFIELD_FLOOR_MIN`). Battlefields print sideways and score low. Code `battlefield_margin`. Measured: 7 accepted, 0 wrong. The type is read with the rarity, from `StockImages.catalog_products`. The tried order is baseline, claim settles a printing, battlefield, then rule 1.
- **An unreleased set trips no guard (rule 4).** A no-photo printing in a set that has no stock photo yet is not a look-alike. `match.unreleased_sets` is the one home: a set the catalog dates after today, else (Pokemon, or no dates) a set with no photographed row in the index. A card accepted only because of it carries `unreleased_twin`. Measured: 20 accepted, 0 wrong.

Measured on the 500 photographs, Marqo-B:

| Rule | Right cards accepted | Wrong among accepted | Wrong answers accepted when the true card has no stock photo |
|---|---|---|---|
| M at least 0.0057 (the 99.5% fit) | 99.4% | 2 of 497 | 76.4% |
| M at least 0.02 | 96.8% | 1 of 484 | 41.6% |
| M at least 0.02 and S at least 0.755 | 91.8% | 0 of 459 | 12.2% |
| M at least 0.02 and S at least 0.80 | 75.4% | 0 of 377 | 4.8% |

- The margin alone filters almost nothing. Marqo-B errs on 4 of 500 cards. It also accepts three of four wrong answers when the true card is absent.
- The right art with the wrong printing is the cause. When a printing is missing, its sibling wins with a high margin. Among the wrong accepted answers in the first row, 96 were siblings with the same name.
- The look-alike guard (section 2) is therefore a hard precondition. A threshold cannot replace it. Even with both thresholds, 12.2% of absent-truth answers pass. The guard removes the same-name case, which is where they come from. The held-out result below measures the guard on real photographs: 3,001 fresh store photographs, 0 wrong among the accepted at a margin of 0.05.
- The spike did not show 99.5% precision. It split the 500 cards at random 20 times, fit the margin on one half and scored the other. Marqo-B accepted 99% of cards at a mean precision of 99.4% and a worst split of 98.8% (measured). A half of 250 cards cannot show 99.5%.
- The spike's 500 cards fit a floor of 0.755. The owner replaced it with 0.69 and a margin of 0.04, measured on the filed cards above. Both values live in one constant, beside the eval that produced them. The record also carries the model file hash.
- **Build-lane gate: a held-out check confirms the thresholds and the look-alike guard before adoption.** The owner supplies photographs that the spike never saw, and the eval scores them with the fixed constants. The set includes cards whose same-name twin has no stock image, and the check must show the guard does not accept each of them. The build lane does not ship the matcher pick until that check reports no wrong answer among the accepted cards, and reports the share accepted. A failed check lowers the constants or ends the build. It never edits the held-out set.
- **Held-out result (measured, 3,001 fresh store photographs).** At a margin of 0.05, 1,876 cards are accepted (62.5%) and 0 are wrong. At 0.02 the check accepted 2,104 cards and found 3 real wrong answers. Correct accepts under a margin of 0.04 are 6.6% of all correct accepts.
- Rotation retries do not help Marqo-B. Take the best of four rotations. Its top-1 on 13 sideways battlefield cards falls from 85% to 77%. Its top-1 on upright Riftbound cards stays at 99% (measured). The retry lowered upright top-1 for each of the nine other models in the first round of ten. Only CLIP L/14 gained, from 92% to 100% on the 13 sideways cards. The matcher does not retry.
- Foil glare does not hurt Marqo-B. It is right for 99% of the brightest 15% of crops in each game, and for 99% of the rest (measured).
- **An empty slot never reaches the paid read, and is retired only when two signals agree (measured).** `identify/match.py`'s `luminance_p99` reads each photograph's 99th-percentile luminance (0 to 255) at full size (about 41 ms a photograph), and `empty_slot` is true below `EMPTY_SLOT_P99` (100). `cli/cmd_identify.py` `run` calls it before the send list is taken, so it holds on every engine, `--engine haiku` too. It also refuses to adopt a blank saved answer for a dark photograph, so a saved blank reply never files the slot as `identified` again. `match.read` ranks a dark photograph like any other and never accepts it: the answer is `empty_slot`, with the photograph's p99 and its best raw cosine (`best_match`, the top candidate's score). Seven empty-slot photographs measure 75 or less, one black photograph of a retired card measures 4, and every other one of the 5,088 stored photographs measures 127 or more (the dimmest real card; 72 real cards sit between 100 and 141). Best raw cosine of the seven empties is 0.2455 to 0.2841 over the whole Riftbound pool, promos included. The lowest real photograph with p99 127 to 141 scores 0.7211, and real cards dimmed to p99 60 score 0.6373 or more (40 cards). **Retirement.** `best_match` is read over the whole pool of the game and never over a hinted or narrowed pool, because a wrong hint or a set the index lacks would give a real dark card a weak score. The whole pool is every set the index serves for the game, promos included, and exists only when the game is served, the index was built by the pinned model and it holds every set the catalog lists for the game (Pokemon lists none, so it has no whole pool). With no whole pool there is no `best_match` and no retirement. When the photograph is dark AND `best_match` is under `EMPTY_SLOT_WEAK_COSINE` (0.40), `identify` retires the card through `Inventory.retire_empty_slot` (no other caller can pass the reason `empty_slot`), and the `retired` store event carries `reason`, `p99`, `best_match` and `identify_run`. Only a `captured` card, or one an earlier paid run filed `identified` with no name, number or SKU, is retired, and never one a person has answered (a review stand-down, a parked answer, or a flag on the saved answer): `identify` asks `cmd_identify.retires_as_empty_slot`, which the dry run's quote asks too, so the quote equals what the press retires. A card with a name, and a sold card, never is. The run summary names each retirement. A dark photograph with a strong match, with no `best_match` (`--engine haiku`, index not ready or stale, a game with no whole pool), or on a card the rule above refuses stays in the main queue as `card_not_detected` with its photograph once the join files it; the summary reads the queues back and never promises the move. A run whose every card was retired fetches no export and ends saying there is nothing to join; `do_run_match` answers it `nothing_to_join`, and the run's manifest gets `nothing_to_join`, which makes its phase `done`: it is never listed as waiting at join, and the run panel says "Every card was an empty slot, so there was nothing to join." and draws no join, file or compare. A wrong retirement is found from the store record, and the retire undo puts the card back in that queue. The same rule reads the card's history, so a retirement that was undone is not repeated until the card is shot again. A dry run prints the empty-slot count and, when the free read ranked them, how many would be retired. A 256-pixel draft decode dilutes thin bright detail, so it is not used. The crop step cannot do this: on an empty slot it returns the whole frame as the card, so `no_card_found` never fires. Ceiling: it assumes the rig's fixed exposure. `MARGIN_MIN`, `FLOOR_MIN` and the scoring are unchanged.

## 4. The candidate pool

**Where the images come from.** `pipeline/stockimages.py` resolves a stock image URL for a card. Riftbound and One Piece use `imageUrl` from the tcgcsv product groups. Those images are 200 pixels wide. Pokemon uses `images.small` from the vendored `vendor/pokemon-tcg-data/` tree. Those are 245 pixels wide. D301 (stock photos are hotlinked, never mirrored) governs how they are used today.

**How many printings lack one** (measured, from the store's `skus` table, through the same resolver):

| Game | Printings | No stock image | SKUs | SKUs with none |
|---|---|---|---|---|
| Riftbound | 1,453 | 10 (0.7%), all with no number | 10,197 | 96 |
| Pokemon | 329 | 76 (23.1%), 30 with no number | 1,815 | 200 |
| One Piece | 37 | 11 (29.7%), all with no number | 43 | 17 |

- The cause of the 46 numbered Pokemon printings with no image is unmeasured.
- Coverage is higher for the cards the owner holds. 1,072 of 1,079 Riftbound photographs map to a catalog entry (99.4%). All 109 distinct Pokemon printings map (measured).

**How fresh they are.** tcgcsv answers come from `Market`. They are cached for `TCGCSV_TTL_SECONDS`, which is one hour. The vendored Pokemon tree is a committed snapshot. `vendor/pokemon-tcg-data/SNAPSHOT.json` records when it was taken. Only `make catalog-refresh` renews it. A set released after the snapshot has no row (DEBT44, the vendored tree lags a new set). The pool index records the snapshot it was built from, so a stale index is visible.

**The index lists every printing.** The index holds each numbered product of each set it covers, with its fingerprint or its no-image mark. It is current when its model file hash matches the matcher's file. A set not in the index cannot be guarded (section 2). The preflight names each such set and the cards it sends to the second look because of it.

**The index.** One stock image becomes one vector of 768 floats, which is 3 KB. The spike's 1,365 images make about 4.2 MB (measured). The index lives under `inventory/`, beside the other derived stores. It is keyed by image URL and model hash.

Building the index needs the image bytes once. The owner amended D301 (stock photos are hotlinked, never mirrored) for this one read. The server reads each stock image, computes its fingerprint, and drops the bytes. Only the fingerprint is stored. A fingerprint records the model file hash and the source URL. **A change of model rebuilds every fingerprint.** An old fingerprint never meets a new model. The read is the matcher's own step. It starts by itself (section 8, Free setup), and the owner's press on a screen (section 6) refreshes it. The spike fetched 1,365 images at a polite pace, which took a few minutes (measured).

**A matcher press never builds or refreshes fingerprints.** It reads only fingerprints that are already stored. A fingerprint is stale when the model file hash differs, or when the set now holds a numbered product with no fingerprint. A stale fingerprint is never read. A missing one leaves its printing as a no-image printing, and the guard blocks its name. Only the free setup (section 8) and the owner's press on the fingerprint control (section 6) read images. A matcher press never downloads, and it never spends money.

## 5. Weight

No ML dependency is installed today. `requirements.txt` holds ruff, anthropic, Pillow, numpy and zxing-cpp.

**The runtime is onnxruntime and nothing else.** The owner chose it as the app's one model runtime. It goes in first for the crop model. The matcher reuses it.

- The installed size of onnxruntime 1.30.0 on this Mac is 80 MB (measured). It requires numpy, packaging, protobuf and flatbuffers. numpy and Pillow are already pinned.
- Not added: torch, torchvision, open_clip, transformers, timm and any tokenizer. The text tower is never used.
- Preprocessing uses Pillow and numpy only. Resize to 224 by 224 with a bicubic filter. Scale to 0 through 1. Subtract 0.5, divide by 0.5, and put the channel axis first. The parity check below proves that this matches the torch path.

**The model file.** Only the image tower is exported. It has 92.9 million parameters (measured).

| File | Size | Top-1 on the 500 | Latency | Parity with torch |
|---|---|---|---|---|
| ONNX fp32 | 372 MB | 99.2%, the same cards as torch | 34 ms | cosine at least 0.999999 on every vector |
| ONNX int8, dynamic quantization | 94 MB | 99.4% | 32 ms | cosine mean 0.994, minimum 0.970 |

All rows are measured. Latency is one photo on four threads, on a busy M5 Pro. Allow 20% either way. The crop adds 70 to 120 ms. A card costs about 0.15 seconds, so 500 cards take about 75 seconds. int8 saves disk and no time, and it moves the cosines. It needs its own threshold fit. Start with fp32.

**The export path.** This is a one-off developer step. Torch is needed here only. It runs in a throwaway venv and never enters `requirements.txt`.

1. Load `hf-hub:Marqo/marqo-ecommerce-embeddings-B` with open_clip.
2. Wrap `model.visual` and an L2 normalization in one module.
3. Call `torch.onnx.export` with opset 17, input `pixels`, output `embedding`, and a dynamic batch axis.
4. Record the SHA-256 of the file. The build pins it in code.

The spike ran this path, and it worked. The committed script will be `scripts/export-matcher-model.py`. It is not part of this design PR.

**The parity check.** A script must pass before the app accepts a model file:

- Embed 50 fixed stock images. Compare each to a stored reference vector. Each cosine must be at least 0.9999.
- Rank a fixed sample of 100 photographs against a small fixed pool. Each top-1 card must equal the stored answer.
- The check records the file hash. A changed file fails until someone regenerates the reference on purpose.

The spike ran the same comparison on all 500 photographs and all 1,365 stock images. It gave the numbers in the table above.

**The first-run download and who triggers it.** The owner ruled that the free setup runs by itself (section 8, Free setup). The 372 MB file downloads once, and the hash is checked. The runs sheet shows a card named "Prepare matching". It states the size and the source. A press there is a manual refresh. Until the download finishes, the matcher pick is dimmed with one sentence.

**The source is a release asset of `swlshiv/banchi`**, with the file's SHA-256 pinned in code. It is one download of 372 MB. The owner chose this source. Marqo's license is Apache-2.0, which allows redistribution with a notice. A legal read is unmeasured. The release does not exist yet. The owner creates it, on the owner's word, when the build lane needs it. This PR creates no release. The export script stays the developer's way to rebuild the file. It needs torch in a throwaway venv.

**Where the runtime loads.** The capture server stays free of ML code. `server/pipeline_routes.py` is stdlib only. onnxruntime loads only in the detached child that runs the identify command. The Anthropic client loads there too.

**Licenses.** Marqo-B is Apache-2.0 (its model card). The card lists Google Shopping and Amazon evaluation sets. It names no TCGplayer data. That is not proof the model saw none. It is unverified. The spike also measured CLIP L/14 (Apache-2.0), SigLIP (Apache-2.0), EVA02-B (MIT) and DINOv2 (Apache-2.0). jina-clip-v2 is CC-BY-NC-4.0, which rules it out for a store. It also failed to load on the installed transformers.

**Other models measured** (top-1 on the same 500, measured): CLIP L/14 99.2% at 187 ms and 1.7 GB. SigLIP-B 98.4% at 45 ms. Marqo-L 98.4% at 164 ms. SigLIP2-B 95.8%. SigLIP2-so400m 95.2% at 205 ms. EVA02-B 92.6%. DINOv2-b 90.2%. DINOv2-s 88.8%. Marqo-B is the best on accuracy for its cost. CLIP L/14 ties it on accuracy at about five times the latency.

## 6. The control

**Where.** The runs sheet. `Runs.tsx` draws `RunsComposer`, the staged composer for the one press that can spend money. Its second stage, "One reading for this press", already holds a per-press choice about how photographs are read. The pick is a segmented control above that choice, labeled "Who reads these cards". The free read is the default pick each time the composer opens. The pick is not stored on the device. It is one term of the press, so the selection stays the cards the operator named (D180, a press names the cards it covers). Nothing else about selection changes.

**What each pick says.** The labels are the operator's words. D196 (no screen string names a mechanism) rules out model names on screen, with one named exception. The owner ruled plain words on the control, and the free pick's model name in its hover tooltip. The paid pick's tooltip reads "Banchi AI" and names no model (D331, the glossary rulings). The two tooltips are the constants `HAIKU_NAME_TOOLTIP` and `MATCHER_NAME_TOOLTIP`, both exported from `app/src/engines.ts`. D196 records the exception. The `no mechanism on screen` row reads both constants and checks both texts as screen strings. It exempts exactly one string, `MATCHER_NAME_TOOLTIP`, and only its `Marqo` word-list hit. The build lane must export both constants under those names, or the row finds nothing to read.

| Pick | Label | Line under it |
|---|---|---|
| `haiku` | Read from the photo | Reads the name, the number and the foil. Costs about the quoted amount. |
| `marqo-b` | Match to stock photos | Reads every card free first. Cards it is unsure of get a second look from the paid read, then wait in your review queue. |

**A tooltip on each pick.** Both picks carry a `title` tooltip. The matcher pick names its model. The Haiku pick says "Banchi AI" and names none. The Haiku pick uses `HAIKU_NAME_TOOLTIP`. The matcher pick uses `MATCHER_NAME_TOOLTIP`.

- The cost line comes from the free preflight. `POST /pipeline/preflight` takes the engine. It returns a dollar amount for both. The matcher's amount covers only the second look.
- The accuracy line carries no percentage. The two figures do not compare. The line names outcomes: what the engine reads, what it cannot read, and where doubt goes.
- The matcher quote adds the cards read free and the cards that go to the second look. Each is measured or certain, and a long selection states neither (section 2). It also adds the pool-rule counts and the setup state.
- **A paid press over cards the free reader matched asks every time, and the default answer is skip.** A selection can hold cards the matcher accepted. Those are answered. The Haiku preflight quote names the count it would bill, and that count excludes them. The ask is a second line on the quote: "Also read again the 412 cards that matching decided". That line shows its own cost. It is off until the owner turns it on, and it asks again at every press. Nothing cross-checks the free read by default.
- The press button names the cards, as D180 requires. It reads "Match 412 cards, then spend $0.17 on the second look" for the matcher. It reads "Read 412 cards, about" plus the `identify.cost` quote for Haiku. The dollar figure is not stated here (unmeasured on Haiku 5.5).
- When the matcher is picked, the crop and size choice is hidden. The matcher always uses the same crop.

**Fingerprint control.** The runs sheet has one card named "Prepare matching" with two parts. Each part shows its size first. The setup also starts by itself (section 8, Free setup). A press is a manual refresh.

- The model file: 372 MB, a download (section 5).
- The fingerprints: the number of stock images to read, one read each, and how many printings still have no image. A press reads the missing and stale images, in memory, and stores the fingerprints (D301, amended). It reports the printings read and the printings still with no image when it ends. A printing with no image is also asked again once a week, with no press (section 8, Weekly re-check). It also reports the sets it did not read, by cause. A card list that could not be read is counted, and the sentence names the press. A set the card catalog does not have is named, and the sentence names no press.

**The receipt.** The run record shows the engine. It then shows the counts: matched, second look, and already answered. A matched card the finish ladder cannot finish goes to Review as before. The run line says where the second-look cards sit only from the run's own join record. Before the join it reads "Matched 412 cards free. 150 cards got a second look from the paid read, waiting to be matched." After the join it reads "Matched 412 cards free. 150 cards got a second look from the paid read: 92 to review, 3 under the threshold, 55 settled." "To review" counts the held and the other second-look cards in the review queue together, as the join left them. The run's "To review" figure counts the run's cards that Review holds now, so it can differ after an answer or a claim change. "Under the threshold" is Review's own label for the low-value queue. A clause at 0 is left out. A card that was not sent, or whose read came back with no answer, got no second look: the line counts it as having none yet. A run joined before the record carried these counts stops after "the paid read" and says nothing about where.

The manifest records the engine in `flags`. It records the model hash and the pool snapshot in the existing `model` field and a new run field. A review queue entry carries the engine that read it, beside the existing read fields. D258 (identity follows the SKU) keeps those read fields as evidence.

**The wire.** `RunSend` gains `engine`, default `marqo-b`. `sendOfKeys` sets it and `onTheWire` in `app/src/server.ts` sends it. The route defaults to `marqo-b` when none is sent, and an explicit `haiku` still passes. `app/src/types.ts` carries its shape. `POST /pipeline/identify` keeps its `confirm` field for both engines. One gate stays one press. The CLI takes `--engine`, default `marqo-b`; `--engine haiku` is the paid read alone. Two free routes serve setup. One reports the matcher state. One downloads on a `confirm`.

**A route is not a feature (hard rule).** The build is done only when the route, the `server.ts` function and this control exist, and a human can reach them. Where it writes, done also needs a receipt and a way back. The way back is the explicit re-read choice on a Haiku press. It overwrites a matcher answer (section 7).

## 7. One path for both engines

**The seam is `identify/batch.py`.** A Haiku run returns a `BatchRun`. Its `outcomes` map a card to an `Outcome`. An `Outcome` carries a status, a parsed `Identification` and an error. `cmd_identify._apply` reads them. The matcher is a new module, `identify/match.py`. It returns the same `BatchRun` shape, with zero usage. Everything after `_apply` is unchanged.

- The run payload records the same `identification` dictionary: name, number, printed total, finish `unknown`, and confidence.
- Collect has nothing to collect. A matcher run finishes in its child process. The run directory is polled as before.
- `join` reads the same `IdentifiedCard`. A matcher record always carries `high`, because a card the matcher doubts is never written. The finish ladder still routes by its own reasons. `emit` is untouched.
- The run is a detached child, like a Haiku run (D33, every pipeline step is reachable from a screen). It outlives a closed tab or a server restart.
- **A run ends joined, or says plainly that it did not, with two exceptions.** A raise in the store write ends the run uncollected, and a resume saves its answers. SIGKILL or SIGTERM after the store write and before the join end the run with no summary and no join; it stays at phase `join`, and the screen's automatic match (`do_run_match`, when the run is shown at `join`) joins it. Every identify run, paid or not, joins itself when it ends, by the screen's automatic match (`do_run_match`: the game's export, reused when fetched on the same US Central day, then `join`). If no export can be had, or the join refuses, the run stays at phase `join` and the summary says why. Its summary reads the queues back for the second-look and failed cards (held for review, in the main queue, settled), or says "held until join". It never claims where a card went before the join has put it there. Only one automatic join of a run runs at a time, across processes (`match.lock` in the run directory, taken in `do_run_match`); a second caller is told it is already joining. The manual `join` step (`do_pipeline_step`) does not take `match.lock`, so a hand-pressed join can overlap an automatic one; join is idempotent and free. The run's `running.pid` is removed when the process ends by a return, an error or SIGTERM. SIGKILL is the exception: the marker stays, and the liveness probe reads it as a dead pid.
- A matcher run takes the same claim on its cards as a Haiku run (D174, the claim that stops two live presses reading one card). No money is at stake. The claim still stops two engines from writing one card at once.

**The cache must learn the engine.** Today `store/cache.py`'s `CacheEntry` holds a prompt fingerprint. It holds nothing about the reader. `_adopt_cached` adopts any entry. A stale entry is kept unless the press asks to re-identify stale answers. Without a change, a Haiku press would adopt a matcher answer as paid for. So:

- Each entry carries `engine`. An entry with no `engine` is `haiku`.
- A Haiku press adopts Haiku entries, human-cleared entries and matcher entries as answered. It does not bill them.
- The explicit re-read choice (section 6) overwrites matcher entries only. It never overwrites a human-cleared entry.
- A matcher press never overwrites any entry. It skips every answered card.
- The way back from a matcher answer is the explicit re-read choice.
- The matcher's fingerprint is the model file hash, the pool snapshot and the thresholds.

**Tests the build must add.**

- A seam test with stubbed embeddings, so CI needs no model.
- A cache test for the accept rules above.
- The parity script.
- The spike's eval, as a script that runs on demand. It is not in `make check`, because it needs the owner's photographs.
- T1 stays the Haiku gate.

## 8. Background reader

**Free setup.** The free setup (`match prepare`) starts by itself, with no press. Nothing in it spends money. `pipeline_routes.ensure_stock_setup` looks once and starts one detached `match prepare` when the model file is missing or a target set has no fingerprints (`match.unread_targets`). It starts none while one runs. `capture_server.serve` calls it at start and runs `pipeline_routes.stock_setup_loop` on a daemon thread, so a card from a new set starts a read. With the model runtime missing (`matchconst.runtime_importable`), nothing starts. The first look and the loop run on the daemon thread, so the server answers at once.

The switch is the env `BANCHI_AUTO_SETUP`: `on` forces auto-start. Unset, it is refused when `CI` or `BANCHI_HARNESS` is set (`make harness` and the Playwright config set it). It is also refused unless the checkout is primary and the store is its own (`BANCHI_HOME` unset or pointing at it). A linked worktree or a demo or throwaway store never auto-starts.

A look that would start the same setup again (a set whose card list cannot be read or that is not found in the card catalog by name, a failed download) waits 30 minutes. A retry downloads the model from zero, because `match prepare` clears the partial file first. `pipeline_routes._spawn_prepare` is the one door: under a lock it writes the running record before it spawns, so a second start is refused. A tried mark made while a Prepare runs never counts once the Prepare ends. `match.index_stamp` changes when the index gains a set or a fingerprint. `sweep.tried` counts a tried mark from an older stamp as empty, so cards tried before their set was read are tried again. A claims correction that changes a card's claim (`do_put_box_claims`, `do_put_card`) calls `sweep.forget_tried` for that card after the store write commits. So a card still `captured` is read again. A card whose product the correction dropped stays `identified`, which the reader does not take. It gets a product when its run is next joined, by Join Again or by the reader, unless its game has no catalog. A set-aside card with no product stays set aside. One that keeps a product only left its run, so a correction to it, its claims or its listing, drops the mark (`sweep.release_aside`).

**Weekly re-check.** A printing with no image is asked again at most once a week, in the background, with no press. Nothing spends. `pipeline_routes.recheck_stock_photos` runs once per look of `stock_setup_loop`, under the same guards as the free setup (`_auto_setup_allowed`, runtime importable, model file present, no Prepare running). It calls `match.recheck_no_photo`. That asks again the oldest `match.RECHECK_ROWS_PER_PASS` `no_photo`, `no_url` and `unreadable` rows whose `vec.at` is over 7 days old (one day where the last failure was transient), and never an `ok` row or a whole set. An `unreadable` row is counted apart from a printing with no photo. It holds no write transaction across a fetch, and it skips a row that is `ok` by write time. With a row due, it holds the Prepare's running record while it looks, so the sweep's tried marks made then are dropped when it ends. With none due it writes nothing. A Prepare that failed or died is put back as it was.

A Prepare that gets no answer for a `no_photo` printing at the same URL keeps that row. A `no_photo` printing is fetched again. A `no_url` printing has its set's catalog listing read once for a URL, then is fetched. A printing that gains an image is fingerprinted and becomes matchable. A row answered with 403, 404 or 410, or a listing with no URL, gets `at` set to now and waits another week. Any other failure (5xx, 429, decode) is transient: the row keeps its status, its `vec.note` names the cause, and it is asked again after one day. A network failure (`URLError`, timeout) ends the pass at once, and dates the row it hit on the same one-day clock. A set whose listing could not be read dates its rows on the same one-day clock. The pass's closing write lands only while the record still names this process.

**The owner ruled that the free read may run in the background, always.** The condition: with an empty queue it uses barely any memory. This section bends two decisions, D1 and D273 (question 3). Both are rewritten in place and cite the owner's word.

**What it is.** A separate child, the CLI command `match` with the `--sweep` flag (`identify/sweep.py`). It lives outside the capture server. It takes no request slot. `REQUEST_SLOTS` and `PHOTO_SLOTS` in `server/capture_server.py` are never spent on it. It reads photographs from disk. It never runs inside a capture request. The capture server starts the watcher when the switch goes on, and once at server start when the switch is already on. Its setup loop starts a missing watcher again. It does nothing else for it.

**The queue.** A card is queued when its state is `captured` and the `identifications` table holds no row for it. The game must be one the matcher serves. An unhinted Pokemon card is never queued. A card the worker looked at and did not accept is recorded as tried, against that photograph and that model file. It leaves the queue until it is re-shot or the model changes. It waits for a press. A captured card whose only row is the reader's own uncleared one is queued again when its game's export folder changes (`sweep.hold`). An answer read under a set hint, rarity claim or game that has changed since is thrown away, and the card is read again.

**What it writes.** For each card it accepts: an `identifications` row with engine `marqo-b`, then the press's own adoption. The card becomes `identified` through `cmd_identify._adopt_cached` and `record_adopted`. Naming and pricing use different exports, because an export is also a price reading (D166). Naming and adopting use the newest export the Mac holds for the game whose scope note covers the whole category, of any age (`pipeline_routes._held_exports` and `_covers`). Anything that prices uses only an export from today (`pipeline_routes._reusable`): a SKU's market price, the threshold routing, the readings, and what `emit` and `#/pricing` read. The join's own write (`cmd_join.apply_join`: SKU table, queues, live counters) runs only when the card's game holds such an export. Every reading and `pricing.json` it writes carries that export's own mtime. It is never the time of the adoption. So the pricing screens see the true age of the prices. The reader never fetches, so a download never blocks naming.

Each adopted card carries a run named `match-sweep`. Each game gets its own run, and the reader takes the newest run of that game. A run waiting to join takes that game's next cards. A joined one closes at 64. A priced run gets a press's join record. With no export from today, or with `prices.json` lost, cards are named into a run that waits to join, and the worker says which. The game's next chunk that can price them does, and so does a press's join (`do_run_match`), which fetches. A failed fetch leaves them waiting, with the problem recorded. A joined run never takes an unpriced card. A chunk's join walks the run's earlier cards too. One whose own data stops it is set aside, logged and taken out of the run, and the rest join. When none is left to join, nothing shows the fault is those cards' own. So the run keeps them and waits for a card that can. A failure that is no card's stops the reader, and the same run is tried again. An older run holding two games is left as it stands. The worklist, the unsent ledger and emit see these cards as a press's. A card whose set hint names no set in the export is not adopted. One the ladder cannot settle goes to review, as from a press (`ambiguous_no_signal`). A free match is one signal, its name and number copied from one catalog row. So a rarity claim that contradicts it sends a card with no product yet to review (D23). One game's part of a chunk is one `Store.write`. With no export for the game, the answer is banked, and the card is read again once the export folder changes. A press adopts it too. An unaccepted card waits for the paid second look. Nothing spends, and a press never bills or adopts an adopted card again. The reader sets no SKU, name or number outside this path (D258).

The row records the card's `cid`. A move or a renumber changes the position key and never the `cid`. The row is keyed like every cache row, by position, and the `cid` lets a reader match it back to the card.

**A re-shoot drops the row.** Today `do_reshoot` writes new bytes and touches neither `cards` nor `identifications` (`store/db.py`, the comment on the naming ladder). A matcher row would then hold the digest of bytes that exist nowhere. So the build makes a re-shoot delete a `marqo-b` row for that card in the same transaction. The sweep then reads the new photograph. A set-aside card with no product that only the reader had named goes back to `captured` in the same transaction, so the sweep takes it. A Haiku row keeps today's behavior.

**What it never reads.**

- An unhinted Pokemon card, because its pool is the whole category (section 2, D170).
- A card whose best answer shares a name with a no-image printing (section 2).
- A card from another game's rules: code cards and `misc`.
- It never borrows a hint from a neighbor or from the box. A hint is evidence about the card that carries it (D76).

**Memory is a ship gate.** Measured on this Mac with onnxruntime 1.30.0 and the fp32 file:

| State | Resident memory |
|---|---|
| Python with sqlite only | 15 MB |
| Plus numpy and Pillow | 29 MB |
| Plus onnxruntime imported | 47 MB |
| Model loaded, after three reads | 454 MB |
| After the session is freed in the same process | 454 MB |

Freeing the session does not return the memory in the same process (measured). So the design is two parts:

- A **watcher** that imports only `sqlite3` and the standard library. It polls the queue. It never imports numpy, Pillow or onnxruntime. Its idle memory is the first row, 15 MB.
- A **worker** that the watcher starts when the queue is not empty. It loads the model, reads the queue to empty, and exits. Exit returns the memory. A cold start to the first vector took 0.26 seconds with the file cached (measured).

The gate is a measurement, and it has no pass mark yet. The owner ruled: measure first. The build lane measures the watcher's idle resident memory, with an empty queue, on the shipped build. It brings the number to the owner before ship, and the owner sets the pass mark then. A queue with cards in it may use the 454 MB peak, in the worker only.

**While cards are being fed (the capture gate).** The owner ruled that the reader reads even mid-feed. The quiet time is 0. The worker starts as soon as a card waits, and a capture never stops it. The gate: 300 feeder-paced captures on a scratch store, run with the reader off and with it on. The metric is the p99 time of a capture request. The measured p99 is 30.5 ms with the reader on and 30.6 ms with it off, so the ruling stands on the figures below. `--quiet N` still exists on the watcher. With N above 0 the worker starts only when the newest capture is N seconds old, and a capture stops it. The measuring script uses it for its third arm.

**Measured (scratch store, `scripts/sweep-memory.py` and `scripts/capture-gate.py`).**

| Measure | Result |
|---|---|
| Watcher idle resident memory, empty queue | 22.1 MB |
| Worker peak resident memory, 20 captured cards | 929 MB |
| Worker peak resident memory, 3000 captured cards | 1103.5 MB |
| Capture request, reader off (300 captures at 623 ms) | p50 20.1 ms, p99 30.6 ms |
| Capture request, reader on, quiet of 3 s | p50 21.0 ms, p99 34.1 ms |
| Capture request, reader on, quiet of 0 (shipped) | p50 16.6 ms, p99 30.5 ms |

With a quiet of 3 s the worker never ran during the feed, because a card arrived every 623 ms. With a quiet of 0 it wrote 139 rows during the feed and the p99 did not move. The first worker peak came from a 20-card store. The second comes from a store of 3000 cards. The worker runs `store.read()` once per chunk of 8 cards. A snapshot loads only the rows it names, so the figure does not grow with the store. The peak is above the 454 MB of the model alone, because the worker also holds the CLI imports and decoded crops.

**It cannot crash-loop.** A worker that exits with any code but 0 or 3 is waited out for longer each time: 30 seconds, doubling to 30 minutes. Exit code 3 means that the model file, the index or the runtime is not ready, and the wait is 300 seconds. The worker writes its log to `.serve/match-sweep.log`. Before each chunk it records the cards in `match-sweep-inflight.json`. On exit 3 from a missing runtime it also writes `match-sweep-blocked.json`. `GET /pipeline/match/sweep` reports `blocked: "runtime_missing"` only while the runtime is not importable now, so the answer follows the present state. `GET /pipeline/match` carries `runtime_missing`, and Prepare refuses with 409 `runtime_missing`.

A card's own failures are one met while its photograph is read, and one in its own data as its answer is put on it, such as a finish claim its game does not have. A failure of the store, the disk, the price file or an export is nobody's card. It clears the file, marks no card, and is named on the band (`fault`) until a chunk succeeds or the queue is empty. A price list that cannot be read holds its own game's cards only. The worker reads the other games, the band names that list and the game whose matching it stops, and a newer capture ends the watcher's wait. A worker that dies while it reads, even by an out-of-memory kill, leaves the file. A crash is not a read, so no card is marked tried and every card stays in the free queue. The next chunk is half the size. A card that crashes a chunk of one is set aside in `match-sweep-crash.json`: out of the free queue, never tried, never paid. `GET /pipeline/match/sweep` counts them as `aside`.

**One watcher runs at a time, by one lock.** The watcher holds an `flock` on `inventory/match-sweep.lock`. A held lock is the only thing that reads as running, so a reused pid cannot. The watcher writes `.serve/match-sweep.json` and a reap owner mark (D305). `make down` and `make reap` stop it, and a SIGTERM stops the worker before the watcher exits. `make down` waits for the lock to come free. `stock_setup_loop` calls `ensure_sweep` at each look, so a switched-on reader with no watcher starts again. It exits when its store or its tree is gone.

**The toggle.** The on and off switch is one row, "Background Match", in the Rig panel of the Capture screen. Its state is the `match_sweep` row in the store's `meta` table. It is not a device key, and it is not in `deviceMemory.ts`. `PUT /pipeline/match/sweep` writes it and starts the watcher. `GET /pipeline/match/sweep` reads it. The row holds its size until the store answers (D313). The reader is off until the owner turns it on. The setup press downloads the model file and builds the fingerprints once (section 6, "Prepare matching"). It asks first, and it shows both sizes. Turning the toggle on never downloads. With no model or no index, the toggle reads as on and the sweep does nothing.

**What the screens show (D313, nothing on screen moves unless the person moved it).**

- The Capture head shows a third counter, "matched", beside "captured" and "next card": how many of this sitting's cards the free reader has matched. It shows only while the Background Match switch is on. It reads `GET /pipeline/match/sweep?keys=<the sitting's position keys>`, which adds `matched_here` (identified cards only) and `worker` (true only while the watcher's process lives), with `usePoll` at about 3 s while a worker runs and 20 s otherwise. That path never probes the watcher's lock, so polling cannot stop the reader from starting. It reads the store read-only, in the cheap photo lane, with no table-wide count. The counter has tabular figures and a slot of fixed width from the first paint. It does not animate, and the switch flipping moves neither other counter.
- The runs sheet shows one snapshot count: how many cards the free reader has matched. It sits on the "Prepare matching" card, read when the sheet opens and when the owner presses refresh. It never ticks. It counts every `marqo-b` row, from a press or from the background reader, whose card is not still `captured`.
- Capture's "Review" button opens Review. The top of Review is the summary band. It replaces the Identify strip, in the same slot.
  - Its scope is this sitting. It uses the same position keys as the Capture head's "matched" counter, so the two numbers agree. With no sitting on this device, the scope is every captured card that has no identification, the held ones included (`POST /pipeline/waiting` answers them apart, in `held`). While the scope is a sitting, the health line says "This sitting".
  - It shows four counts, each a labeled number: matched free, waiting for a paid look, not yet looked at, and waiting for you. The same keys-scoped read adds `paid` and `unread` beside `matched_here`. A card set aside that has no product is in no count, saved answer or not. A card set aside from its run can keep its product, and stays matched. The health line says how many of both are set aside (`aside`), and that part is a press that opens its sheet (10.1). Any other card with a banked free answer that is not identified is in no count and is named on the health line (`unadopted`). That part of the line is a press that opens its sheet (10.1).
  - It shows one health line: matching now, needs setup, not running and starting again, stopped and trying again, one game's matching stopped and trying again, how many cards are being read, how many a stopped run holds, how many are matched but not filed, how many were set aside, that the counts did not load, or that the cost could not be read. A stop has one more press, "Why It Stopped", which gives the cause. A fault of one game's price list names that game (`fault_games`): its matching stopped, and the line still says matching now while the reader reads the other games. The held part is a press that opens the runs sheet, where the cards are released. It reads `running`, `blocked`, `down`, `fault`, `fault_games`, `paid_keys`, `held_keys`, `stuck_keys`, `unadopted` and `aside` from `GET /pipeline/match/sweep`.
  - It has one press, "Read the N left, about $X", or "Read the N left, under a cent" for a cost under half a cent. N is the cards waiting for a paid look that no run holds. The press shows only when N is above 0. It names its count and cost, and it starts the paid look with no confirm. The cost is this store's past cost per card on the model in use. With none, as after a change of model, it is the free check's figure for the same keys on the paid reading. The press is drawn only once its cost is known, and until then its place says that the cost is being read. When the cards change under a free check's figure, the press keeps that figure, and counts and sends only the cards it was read for, until the next check answers. One check runs at a time. Where the cost cannot be read, the health line says so and the press checks it again.
  - It has one way back: "Back to Capture".
  - The band holds its loaded size from the first paint. A count that changes moves nothing. It polls as the Capture counter does.
  - Every card in scope lands in exactly one count, except a card that is set aside, or has a banked free answer and is not identified. The health line names both. A card with an open review row counts only in "waiting for you". A card no reader can read yet shows as "N need a set named". A selection handed to Review wins over the sitting.
  - The photo gives up the band's height, so a card is answered without scrolling.
  - With both queues empty, the header and the empty card say how many cards are still to be read. That count is every captured card with no identification, the held ones included, not this sitting alone. "All caught up." stands only when the count is zero. Above zero, the empty card's primary press is "Check the Cost to Read". It opens the runs sheet's composer and buys nothing. A count that was not read is said to be not read, and is never drawn as zero.
  - A read holds a card from its start to its end, a stopped read until its release. The empty card says how many of the waiting cards are held. "Check the Cost to Read" then opens the composer over the free cards only. With none free, the primary press is "Past Runs".
  - While both queues are empty and cards wait, the screen asks for the waiting list again, and at once after a write. A moved list brings the queues and the counts with it.
  - The same read adds `paid_keys`, the keys counted in `paid`, and `held_keys`, those of them that a live claim or a starting read holds. The band reads again when the list of held waiting cards moves. A held card stays in `paid`. The press sends only the `paid_keys` that are not held, so the spend never exceeds the quote.
- A per-card detail shows on request only: the engine, the match and the margin.

**What a paid press does over matched cards.** Section 6 gives the rule. It asks every time, and the default is skip.

**The Review row of an audit warning** says what the free reader sees and names the card as it is filed (`_queue_row`'s `filed`, read with the queue). On a rarity mismatch, a free reader's row says that it matched the picture, never that a number was misread (`read.free_reader`).

**The audit over filed cards.** A paid read once misread a card's number and the card was filed and sold as another card. The name-dispute guard now stops that at the join, but cards filed before it stay as they were. `./banchi match audit [--write]` runs the free reader over every card that has a photo and a name and number, with or without a SKU. It uses the sweep's request and `match.read`, so section 3's accept rule decides which reads count. A card the reader cannot accept is counted "not checked" and is never a disagreement. Without `--write` it changes nothing. With `--write`, each in-stock card whose free pick disagrees goes back to Review with its photo under the reason `free_reader_disagrees`. A second `--write` queues nothing new. A later join does not release the warning, and neither does a queue refresh. A person's answer does, and so does a join or a refresh that finds the card filed as the free pick. A correction on Inventory that files the card as the free pick counts as the answer, and its undo brings the warning back. A re-shoot drops an unanswered warning, because it was about the old photograph. A card already in review is skipped and counted, whatever its reason, and keeps its entry. A card that a person answered, or closed on Review without an answer, in either list, is not queued. The summary counts each of the two apart. A card with a question still open in one list is not counted as answered, whatever the other list holds. The summary's count of in-stock disagreements holds every one, queued or not, and a preview says how many `--write` would queue. A queued entry offers the listings of the free pick and the filed listing, off the store's SKU table. With no listing of the pick there, the entry keeps its bare name and number, which is no choice. The queue read serves no candidate without a SKU, so the screen opens the catalog search. These entries are never answered as a group. A sold, retired or moved card is only listed, tagged with its state. The "not checked" count is broken down by the reader's own reason codes. The audit takes the background reader's lock, so it refuses while that reader runs. The two never load the model together. It runs at the sweep's nice level. Before each write it re-checks the card's state, photograph, name and number. It never spends, and it refuses with "not ready" when there is no model file or index. The owner ruled that in-stock disagreements go back to Review with their photos, and sold ones are listed only.

## 9. The owner's rulings

- The margin floor is 0.04 and the S floor is 0.69, by owner ruling (section 3).
- One press runs the free reader on every card, then sends each card it does not accept to Haiku for a second look. Haiku is on the low-confidence cards only (section 2).
- Haiku's second-look answer goes to the review queue with the photo, the answer and the matcher's top pick. It is never saved on its own (section 2).
- The quote names the free count, the second-look count and the cost before any spend. The runs sheet's press needs the paid confirm. The Review band's press names its count and cost on the button and needs no confirm. The background reader never spends (section 2, section 8).
- Capture's onward button is "Review" and lands on the Review summary band. The band's scope is the same cards as the Capture "matched" counter (section 8).
- The matcher does not accept a card whose best answer shares a name with a no-image printing (section 2).
- Dropped on the owner's word: the option that skips names with two or more printings, and the twin-margin options.
- D301 is amended for one fingerprint read of each stock image. A model change rebuilds every fingerprint (section 4).
- The model file is a release asset of `swlshiv/banchi`, with a pinned hash, downloaded when the owner presses a control (section 5).
- The control uses plain words. The free pick's model name sits in one hover tooltip, as the one named exception in D196 (section 6).
- Before adoption, a held-out check confirms the thresholds. That is a build-lane gate (section 3).
- Process only: the build starts on fp32. The build lane commits the eval scripts.
- The free read is the default pick. Only its tooltip names a model. D196 holds it as the one named exception (section 6).
- The free read may run in the background, always, if its idle memory is barely any. D1 and D273 are rewritten for it (section 8).
- A printing with no stock image blocks only a match that shares its card name. Radiance is no special case (section 2).
- The pass marks for idle memory and capture speed are not set. Measure first, then bring the numbers to the owner (section 8).
- The reader reads even mid-feed, by owner ruling. The quiet time is 0, from the measured capture gate (section 8).
- A paid press over matched cards asks every time and defaults to skip (section 6).
- The on and off toggle is in the rig settings. Its state is a store row. The setup press downloads once (section 8).
- A selection handed to Review wins over the open Capture sitting, because it is the newer, explicit pick (section 8).

**Open for the owner.** The two gates are measurements with no pass mark. The build lane brings the numbers before ship. The held-out check (section 3) also tests the look-alike guard, with photographs of cards whose same-name twin has no stock image.

## 10. The band's sheets

**The outcome.** The owner sees "N waiting for a paid look" and cannot tell why. A wrong rarity claim or a missing set hint is a free fix. A paid read costs money. Three counts and two lines in the band open a sheet that shows what they are made of. The paid-look sheet is the one that matters. It groups the cards by why the free reader stopped. A sheet points to the fix the app already has. The free reader then reads the card again by itself. The one press a sheet builds is the price list fetch of the not-filed sheet (10.1, item 5).

**What exists today, so it is reused (D275, every screen inherits the page scaffold, and D307, rulings CLAUDE.md carried).**

- The kit's `Sheet` (focus trap, Escape, return focus, leave beat). Review already draws one for Runs, with `review-runs-sheet` for width.
- A card's claims are corrected in `#/inventory`'s card panel, opened by `#/inventory?box=<n>&card=<cid>`. Its `correct` calls `updateCard` for a set hint, a rarity claim and a finish. The same panel has the re-shoot control. Box scale is Manage box, under Set claims, which calls `updateBox`.
- A claims write already makes the free reader read the card again: `_requeue_free_read` in `server/capture_server.py` calls `sweep.forget_tried`. The card leaves "waiting for a paid look" and returns to "not yet looked at". So no sheet needs a "read again" press, and none is built.
- A card photo is `previewUrl(box, index, ref)` in a lazy `<img>`, as `BoxBrowse` draws it.

### 10.1 The sheets

Each opens from its count above zero, or from the set-named, not-filed or set-aside line, in the band (B14, built). Its title is the count's own words with the number, for example "12 waiting for a paid look". Its rows are a snapshot taken at open (D313, nothing on screen moves unless the person moved it, and D181, the order is taken once). The title count is the one exception, by the owner's word: it follows the band's live count, so a count that falls when a run ends shows in the title at once. When the band's count later differs from the rows, the sheet shows one line, "The count has moved", with one press, "Show it again". It never rewrites its rows. A row press leaves the screen for the card's own place. The rows do not change under the person's eyes.

1. **Waiting for a paid look (the main one).** It lists `paid_keys`. Groups are the plain reasons in 10.3, largest first. Each group shows its count and, when one exists, one pointer line to the free fix. A row has the photo (40 by 56 px, held from first paint), the place (box name, section and card number), and the free reader's top two candidates (name, set, number, one line each). Rows inside a group sort by box, then slot, so a pattern in one box reads as a run. A row press opens the card's panel on Inventory. There the claim and the set hint are corrected, and the photo is shot again.
2. **Not yet looked at.** It lists the cards the reader has not tried. No reason exists yet, so groups are by box. A row has the photo and the place. Nothing else is known. A row press opens the same card panel.
3. **Matched free.** It lists `matched_keys`, grouped by set, so a wrong set shows as one odd group. A row has the photo, the matched name, set and number, and the place. A row shows one extra line only when the match was thin: "Chosen by your rarity claim". That covers the accepts `printing_settled_by_claim` and `narrowed_by_claim`. A row press opens the card panel on Inventory, where a wrong match is corrected as any filed card is.
4. **N need a set named.** It lists the Pokemon cards that have no set hint. No reader can read them yet, and they are in none of the three counts. Groups are by box. A row has the photo and the place. The pointer line is "Name the set on the card." A row press opens the card panel on Inventory, where the set hint is written. The line shows only when its count is above 0, so this sheet has no empty state.
5. **N matched but not filed.** It lists the cards with a free answer that are not on the card yet. Groups are by set, each title names the game, and a row is a matched row. The pointer line says what each needs: a TCGplayer price list of its whole game, the free reader on where it is off, and a correction on the card when the set named there is wrong. The sheet has one press for each game, "Fetch <Game> Price List". It fetches that game's whole list with no run (`POST /pipeline/games/<game>/export`), and it is free. A list narrowed to some sets never counts. A refusal names the game, and a list over the download limit is not offered another press as a remedy, and the sheet names what to do instead. A game whose list was downloaded today is shown as here and has no press. The press is on the sheet because a run's own fetch needs a run: a game's first cards have none, and a run over cards that hold a free answer has nothing to send. With the reader off the line names the Background Match switch, under Rig on Capture. The free reader files each one by itself once the list is there and the set is right. The line shows only when its count is above 0.
6. **N set aside.** It lists the cards the free reader set aside. Groups are by whether the card keeps a product. A row has the photo, the place, the card's name where it has one, and the kept cause behind "What the server said". A card with no product comes back when it is shot again, and the group line says so. A card that keeps a product leaves the list when it is corrected. Where the correction drops a product that only a join gave, the card stays set aside as one with no product. The line shows only when its count is above 0.

"Waiting for you" is not pressable, at any width (10.6). Review's rail is its list, and it is unchanged.

**Zero counts open nothing (B14, built).** A zero count is a plain `div`, so no sheet opens from it. The at-zero empty states are retired with it. Those were the sheet copy for paid look, not yet looked at, and matched free at 0.

### 10.2 The data, and where it comes from

| Sheet | Needs | Today |
| --- | --- | --- |
| Paid look | key, box, section, card, photo name, free reader's code, margin, floor, top two candidates, claims | keys only. The code and candidates are dropped |
| Not yet looked at | key, box, section, card, photo name | the count only. The keys are not on the wire |
| Matched free | key, box, section, card, photo name, matched name, set, number, accept rule | the keys. The rest is in the `identifications` payload the free reader writes |
| Unhinted | key, box, section, card, photo name | the count only. The keys are not on the wire |

**The cause.** `identify.match.Result` carries `code`, `margin`, `floor` and `candidates` for a card it does not accept. The sweep worker in `cli/cmd_match.py` notes only `{key: capture id}` through `sweep.remember_tried`. The reason is lost the moment it is known. Nothing recomputes it for free, because a re-read loads the model.

**The smallest server change, in the two homes that already own the fact.**

- **Keep the reason where the mark is kept.** `sweep.remember_tried` gains one optional argument: the unaccepted `Result`s. It writes a `why` map beside `keys`, in the same record and the same atomic write. A `why` entry is `{code, margin, floor, candidates}`, with at most two candidates, each `{name, set, number}`. `sweep.tried` keeps its shape and its validity rules (model and index stamp). A new `sweep.why` reads the same record under the same rules, so a stale mark drops its reason with it. `sweep.forget_tried` drops a key's reason with its mark. The cost is about 250 bytes a card. A mark made before this change has no reason. The sweep clears those marks once, free, so the background reader reads the cards again and they gain a reason. It runs as the watcher's worker starts, before the first chunk. It runs under the watcher's own lock, in one atomic write of the same record. `sweep.clear_unexplained` drops every key in `keys` that has no `why` entry. It leaves set-aside marks alone. It then writes the `why` field, even when empty. A record that carries a `why` field is never cleared again. So the clearing runs once, and a card with no photo is not cleared in a loop. The clearing spends nothing, because the free reader never spends. While it runs, a card with no reason sits under "No reason kept". No owner press is needed.
- **Answer it from the read that already sorts the cards.** `_sweep_poll_state` in `server/pipeline_routes.py` is the one place that sorts a card into paid, unread or matched. It gains one query value, `detail=paid|unread|matched|unhinted|unadopted|aside`, beside `keys=`. With it the answer adds `cards`: the rows of that one count, in position order, in the shape in the table. A row is `{key, box, box_name, index, cid, set_hint, section, card, rarity_claim}`. A paid row adds `code` and `candidates`. A matched row and an unadopted row add `name`, `set`, `number` and `accept`. An unadopted row also adds `game`, its name on screen. A set-aside row adds `cause`, `has_product` and the card's own `name`, `set` and `number`. There is no new route. The poll never sends `detail`, so its payload and its cost do not change. The sheet sends it once, when it opens.

**Read budget (`docs/specs/efficiency.md`).** The detail read stays in the photo lane, because the path still starts with `/pipeline/match/sweep?keys=`. It takes no lock and opens the store read-only. It adds one `cards` select per 500 keys (box, slot, `cid`, `capture_id`, game, claims) and one `boxes` select for the names. For matched it adds one `identifications` select per 500 keys. The selects are chunked by key count. For the section and card numbers it reads the boxes of those rows and no other box (`cli/resolve.py` `box_views`, over the same read-only connection). The statements are equal at S and 2S for a fixed scope, and they grow only with the scope. The read parses no export. It needs its own entry in `harness/tests/t7/read_budget.py` (a test-author's file). The pin is measured, not copied. It returns the rows of one count only. A group shows its first 50 rows and "Show 50 more". A 2,000-card group paints 50 photos.

**The position.** The sheet says a place as Inventory does: the box name, the section and the card number, never the slot (`index`). A pooled card has neither number, and a card that left has no card number. The numbers come from a walk of the rows' own boxes, made once when the sheet opens. The poll makes no walk: a walk on a polled read once made `GET /capture/sitting` take 71.6 s.

### 10.3 Reason codes in plain words

D196 (no screen string names a mechanism) and the reason-code rule in `docs/DESIGN.md` both apply. The group title is plain. No title or hover shows a raw code. The words below are for the owner to rule on. They are one table in `app/src/reasons.ts`, next to the review reasons. An unknown code groups under "Another reason", never as a blank and never as the raw code.

| Code | Group title | Free fix it points to |
| --- | --- | --- |
| `margin_too_small` | Two printings too close to call | "Name the rarity on the card. A claim settles the printing." Card panel. Many in one box: the box |
| `match_too_weak` | A weak match | "Name the set on the card. A narrower set gives a better match." Card panel |
| `lookalike_guard` | A look-alike with no photo of its own | none. It shows the plain line "Only a paid look can tell these apart." under its title: an explanation, not a fix pointer |
| `photo_unreadable`, `no_card_found` | A photo problem | "Shoot the card again." Card panel, re-shoot |
| `empty_slot` | An empty slot | "Put the card in the slot and shoot it again." Never sent to the paid read: it goes to the main queue as `card_not_detected` with its photo, or is retired when the photograph is dark and the best match is weak |
| `set_not_resolved` | The set named matches no set, or more than one | "Correct the set." Card panel |
| `promo_set`, `promo_held`, `set_not_indexed`, `no_index` | The set cannot be read free | none |
| `game_not_served` (from the card's game, not stored) | This game is not read free | none |
| no stored reason | No reason kept | "A free read will fill it in." while the reader is on, "Turn on the free reader (Background Match, under Rig on Capture) to fill it in." while it is off. Shown only while the one-time clearing runs (10.2) |
| `index_stale` | The free reader's data is out of date | "Prepare matching on the runs sheet." |

A group with a free fix shows it once, as one line under the group title, with the count it covers. A group with no free fix shows no pointer line and no empty promise. The one exception is the look-alike group, which shows its plain explanation (10.6, item 7). The pointer is a sentence, never a second control. The press is the row's own. The pattern is read from the rows and never guessed. Say most rows in a group sit in one box and carry no rarity claim. Then the pointer line says so ("9 of 12 are in Box Starter and name no rarity"). The box name links to that box on Inventory (10.6, settled).

### 10.4 How a count reads as pressable

The band has four figures in four equal columns. Three of them become one `button` each while their count is above zero: matched free, waiting for a paid look and not yet looked at. "Waiting for you" stays a plain `div`, because it opens nothing. The "N need a set named" line in the health row becomes a `button` too. No figure changes its size (D313).

**A zero count is plain (B14, built).** A count at zero is a plain `div`, not a `button`. It has no chevron and no hover. Its count is in `--bn-ink-3`. It keeps the same size and box as a live count, so nothing shifts. It leaves the tab order. A count above zero keeps its chevron and its link. Dark contrast for `--bn-ink-3` on `--bn-surface-2` is 5.73:1 (light is 4.55:1).

**The empty card matches the band's width (B13, built).** The band spans the page. The "All caught up" card spans the same width. Both are capped at about 960px and left-aligned to the shell inset. The card's content stays centered inside it.

- The `button` wraps the existing number and label, with the number above the label. Its name is the count and its label, "12 waiting for a paid look". It is a real `button`, not a `role="button"` on a `div`.
- The cursor is a pointer, from the floor in `base.css`. Hover lifts the surface one step with an inset `box-shadow`. Hover moves no layout. The label takes `--bn-ink-2`. A chevron icon from the kit shows at rest at the label's end. A count then reads as a door before the hand is on it. The button is 40 px tall or more (a thumb press, CLAUDE.md).
- Focus is the global `:focus-visible` ring from `base.css`, inset so the band's edge does not clip it. Enter and Space press it. Tab order is the counts above zero and the "N need a set named" line, left to right. Then "Read the N left", then "Back to Capture".
- A press dips by `translate`, as the floor says (D313, a press changes what is on screen). It never moves the figures.
- While the band is not loaded, the counts are `disabled` and keep their size. The sheet never opens on a count the band has not read.
- The button carries `aria-haspopup="dialog"` and `aria-expanded` while its sheet is open. Focus returns to the same count on close, through the kit's `useReturnFocus`.
- No new key binding is added, so nothing enters `SHORTCUTS` in `app/src/keys.ts`.

### 10.5 Checks for the test-author (each can go red)

Server, over a throwaway store and a `Result` fixture.

1. `remember_tried`, given an unaccepted `Result`, writes `why[key]` with the code, margin, floor and at most two candidates. Red on today's code: no `why` exists.
2. `sweep.why` returns `{}` for a record made against another model or another index stamp, as `tried` does. An ignored stamp turns it red.
3. `forget_tried` removes the reason with the mark. A reason that outlives its mark turns it red.
4. `GET /pipeline/match/sweep?keys=<k>&detail=paid` returns `cards` for exactly `paid_keys`. Each row has the box name, the section, the card number, `cid`, the code and two candidates. With no `detail`, the answer has no `cards`, and the poll's budget does not change.
5. A paid card in a game the reader does not serve answers `game_not_served` with no stored reason. A paid card with a mark from before this change answers no code, until the one-time clearing drops that mark. The sheet puts it in "No reason kept".
6. A card in scope is in exactly one of the paid, unread and matched lists. Their counts equal the band's three figures. An unhinted card appears in no one of those lists. It appears only in the `unhinted` list.
7. The read budget has an entry for the `detail` read. It is equal at S and 2S for a fixed scope, in the photo lane, with no lock taken.
8. Every `UNREAD_*` code that `identify.match` can emit has a group in the table in 10.3. A new code with no label turns it red.

Front end.

9. A table test: each code maps to its group title. An unknown code renders as itself. No title has a typed dot or a mechanism word (the `no mechanism on screen` and `typed interpunct` rows).
10. Matched free, waiting for a paid look and not yet looked at are each a `button`. Its name is the count and label. It has `aria-haspopup`, `aria-expanded` and a visible focus ring. It is the same size loaded and unloaded (`stability.spec.ts` style).
11. Enter and Space open the sheet. Escape closes it, and focus returns to that count.
12. The paid sheet groups by reason and orders groups by size. It shows two candidates and the place. A group over 50 rows shows 50 and "Show 50 more".
13. A row press goes to `#/inventory?box=<n>&card=<cid>` for the card, and the card panel opens on it. A group with no free fix shows no pointer line.
14. The sheet holds its rows while the band's count moves behind it, and shows "The count has moved". Its title count follows the band's live count and does not wait for "Show it again". "Show it again" reads once.
15. A claims write on a paid card (`updateCard`) moves the card to "not yet looked at". It leaves "waiting for a paid look" on the next open. This proves the existing requeue, not a new path.
16. The "waiting for you" count is a plain figure at every width. It is not a `button`, has no `aria-haspopup` and opens nothing.
17. The three count sheets show their empty sentence and "Back to Capture" on a zero count. Check both themes, at 1440 and 820 px, with no horizontal scroll.
18. When the count is above 0, the "N need a set named" line is a `button`. It shows only then. Its press opens the set-named sheet, with its title, and focus returns to the line on close.
19. The set-named sheet groups its rows by box. A row has the photo and the place. A row press goes to `#/inventory?box=<n>&card=<cid>`. The pointer line is "Name the set on the card."
20. `GET /pipeline/match/sweep?keys=<k>&detail=unhinted` returns `cards` for exactly the cards the band counts as unhinted. Each row has the box name, the section, the card number and `cid`, and no reason.
21. A set hint written with `updateCard` takes the card out of the set-named sheet. The health line drops it on the next read.
22. On its first run after the change, the sweep drops every tried mark that has no `why` entry. It then writes the `why` field. A second run drops nothing. A mark with a `why` entry stays. A set-aside mark stays. The first run spends nothing. A record that already carries `why` from before the run is not cleared.

### 10.6 Settled by the owner

1. The group titles in 10.3 are approved as written.
2. "Waiting for you" is not pressable, at any width. Only three counts open a sheet: matched free, waiting for a paid look, and not yet looked at. Review's rail stays as it is. The count stays a plain figure.
3. The "N need a set named" line in the health row opens a sheet of those cards, grouped by box (10.1).
4. Cards tried before the `why` map ships are re-read once, free, by the sweep itself (10.2). No owner press is needed.
5. The box name and the slot are enough for a position. The sheets now say the section and card number in place of the slot, as Inventory does (D260, card numbers count within a section).
6. A link to the box on Inventory is enough for many cards in one box. No deep link to Manage box is built.

7. The look-alike group shows the plain line "Only a paid look can tell these apart." under its title. It explains, and points to no fix. Every other group with no free fix shows no line.

Open: none.
