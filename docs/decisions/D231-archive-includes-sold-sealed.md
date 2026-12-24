# D231 — Archive subjects include sold and sealed

**MEASURED AGAINST THE OWNER'S REAL STORE, 2026-09-20.** 539 distinct SKUs have sold.
Together they total $66,334.71 gross (canceled excluded, D214's own rule). 270 of them
carry no row in `cards` at all. Those 270 total $61,655.49 — 92.9% of gross.
`pipeline/pricearchive.py:rows_from_store` built its subject dict from `cards` alone. That
is why the archive covered 0.4% of gross before this entry. This closes the gap the ranking design named and left unsolved.

The owner's own word: *"given you have my sealed's export data too with price sold and
what item/sku, you can literally bring just as informative history information on them
despite not having seen them come through the front door."*

### The stale premise, named rather than repealed

The ranking design argued the subject list is `cards.sku`, by D219's own settled argument. It argued no
ranking of that list can put a SKU on it that was never there. That premise held for every
SKU a physical card was ever photographed against. It went stale the moment the owner's
ten biggest sellers turned out to be SKUs with no photograph at all. The ranking design measured this
itself. It proposed two fixes and built neither: give `OrderLine` a `set_name` the feed
already sends, or build a separate resolver for sealed product. This entry takes the
second path. `OrderLine` is untouched — the ranking design's reason still holds, that adding a
column nothing else reads is a schema change past one task's fence. Instead, the `name`
`OrderLine` already carries is parsed.

### `OrderLine.name` already carries every cell an export-shaped row needs

An order line's `name` is TCGplayer's own canonical display string. Its shape is
`<Product Line> - <Group Name>: <Product Name>[ - #<Number>] - <Condition>`. This was
verified across a random sample of 25 of the 270 ledger-only SKUs.
`pipeline/pricearchive.py:parse_ledger_name` is a pure function over this grammar — no
store, no network. `pipeline/pricearchive.py:ledger_subject_rows` is the caller. It
resolves the group boundary against a real `Market.groups(category_id)` answer. It turns
a whole SKU into an export-shaped row, or a named refusal.

**The group boundary is resolved, never guessed by splitting on the first `": "`.** A
group name itself carries a colon (`SV09: Journey Together`). A first-split reads `SV09`
alone. That resolves to nothing. `pipeline/pricearchive.py:_longest_group_prefix` walks
every `": "` in the remainder. It keeps the LAST, and therefore longest, prefix that names
a real group in `Market.groups`'s own answer. `scripts/pricearchive-selftest.py` proves
the naive first-split fails on exactly this case. It then proves the longest-prefix match
succeeds on the same case.

**A blank Number is a correct sealed answer, never a refusal.** Sealed lines carry no
`#<Number>` segment at all. `pipeline/pricehistory.py:ProductIndex`'s own docstring
already argues a blank Number is an expected shape one hop downstream. This entry does not
invent that case.

**An unparseable name is a named refusal, never a drop, when nothing identifies the SKU.**
A sold SKU with a row in the `skus` table (any game, any condition), or with an
archived productId, is read with no name parse. The refusal is `CLAUDE.md`'s
both-directions rule. An unshaped name, an uncatalogued product line, and a group the
mirror's own list does not carry all report the SKU and why. A catalog lookup that the host
did not answer says that instead, and a lost call there fails the pass. It does not where a saved
catalog list holds the set, where a card that covers the sold SKU finds its product, or where the
`skus` table or an archived productId identifies it. A saved set list that lacks the set, or a saved
product list that lacks the card, served because the host did not send a new one, is no answer, for
a card's row too: the refusal says that the catalog did not answer and what the saved list does not
hold, and a lost call there fails the pass too. The ledger row is still tried against the saved
lists. A card row or ledger row that finds no product, beside the other row whose lookup the host
did not answer, keeps the lookup's refusal and does not go to Review. `rows_from_store`'s `refusals`
out-parameter carries the ledger ones, printed by `cli/cmd_pricearchive.py` before the pass begins,
and `fallback_refusals` carries those of a covered SKU to `sweep`.

### `cards` still wins, by construction

`ledger_subject_rows` is only ever asked about a SKU that `rows_from_store`'s own `cards`
walk did not already answer for. There is no later merge step to get backwards. No test
was needed to prove a conflict rule the call order already makes structurally true.
`scripts/pricearchive-selftest.py` still proves it directly. A SKU present as both a card
and a ledger line, under two different names, resolves to the card's own name.

### This amends D224's "no network call" premise, narrowly

D224 argued the preview reads `rows_from_store` — "pure, no network" — and the archive's
own table, and nothing else. That was true when the subject list was `cards` alone. It is
no longer exactly true. Resolving a sealed SKU's own Set Name needs
`Market.category_id`/`.groups`. Both are cached, whole-CATEGORY reads: one request per
distinct Product Line this ledger has ever sold, never per SKU, per D219's own TTL. A
store with no sealed sales, or a mirror already warm on disk, still previews for nothing.
The one exception is the first preview after a genuinely new sealed sale. That exception
is bounded by the number of Product Lines this repo catalogues — three, today.
`cli/cmd_pricearchive.py`'s own docstring says so now. D224's larger claims are untouched:
no re-fetch of the archived buckets themselves, commit-per-chunk, resumable.

### The catalog is the third subject source

`rows_from_store(include_catalog=True)` adds every Riftbound SKU in the store's `skus`
table (the whole catalog, read from catalog exports) in Near Mint, Near Mint Foil or
`Unopened`. Other games and worn conditions stay out. The purpose is a whole-set
sold-price history for the price research in PR #964, not only the owner's own names.
`Unopened` is the orchestrator's reversible pick, not an owner ruling.

- `cards` and the ledger always win a SKU they answer. A sold SKU the store identifies (above)
  is in the head, ranked by revenue. The head is never capped.
- Every other catalog SKU is the tail, after the head, stalest first: SKUs owed an answer or
  never asked about and with no archived bucket, then the newest read, SKU as the tiebreak. A
  SKU's newest read is the later of its newest bucket across all ranges and its last attempt. Newest, not
  oldest: the archive never deletes, so a range that stops answering would pin its SKU to the
  front for good.
- The tail is capped at `CATALOG_SKUS_PER_PASS`. The cap bounds a pass's extra requests
  and how long the sweep holds the refresh lock. Rotation holds because every asked SKU is
  stamped: `archive sweep --write` records each SKU it sent a request for, answered empty or
  refused too, in `archive-attempts.json` beside the throttle pace file. A SKU whose call was
  lost, or whose batch failed (the text of `cli/cmd_pricearchive.py` says what that is), is recorded
  as owed instead (`pipeline/pricearchive.py` `OWED`). It is asked for again first, also when a range
  read before the loss left a new bucket. A SKU a throttle stop never reached is not stamped. The stamp is
  the only per-SKU record of "asked", since an empty
  answer leaves no bucket. A missing or unreadable file reads as empty. A whole batch of at least
  `net.PAUSE_AFTER_FAILURES` products that answers only with a plain server error is asked first at
  every start and fails the pass, and the pass reads on behind it. One limit: the pass stops at
  `REFUSED_BATCHES_TO_STOP` such batches in a row, so the tail behind that many is not read until
  one of them answers.
- `cli/cmd_pricearchive.py:_sweep` passes `include_catalog=True`, so `banchi archive sweep`
  and the daily price job reach it. Pacing, throttle handling, resume and freshness (D222,
  D224) are untouched.

### What this does not touch

`rank_by_revenue`'s own ranking logic is unchanged. It was already handed every key
`revenue_by_sku` can answer for (the ranking design's note). Widening the
subject set only stops most of those keys from being discarded before they reach it.
`chunk_rows` is unchanged. `pipeline/pricearchive.py` adds one import from `store/`: `files`, for the atomic write
of the attempts file. `fixtures/` is untouched.

### The measured reach of this fix

This was measured read-only against the owner's real store, 2026-09-20. Nothing was
written. No `banchi archive` command was run — a live sweep was in progress against the
same store, and only `ledger_subject_rows` was called, never `sweep`. 287 SKUs in the
ledger carry no `cards` row today (the ranking design's count of 270 was taken a day earlier, over a
store that has since sold more). 281 of the 287 resolve to a row. The remaining 6 all
share one reason: an uncatalogued product line this repo does not track at all — `YuGiOh`,
`Card Sleeves`, `Playmats`.

### THAT LAST SENTENCE WAS WRONG, AND THE WRONG PART WAS THE AUTHORITY THIS ASKED (amended
2026-09-20)

*"Every one of those is a real refusal, not a bug"* was checked against the wrong list.
`parse_ledger_name` gated a ledger line's product name against `pipeline/games.py`. That
registry answers which games THIS REPO can photograph, join and list (D21, D22). It is the
right authority for capture and listing. `parse_ledger_name` only needed one different
question answered: does the mirror this archive reads carry a price history for this line
at all.

The owner probed the mirror directly. All three refused lines are real tcgcsv categories:

```
YuGiOh       -> categoryId 2
Card Sleeves -> categoryId 31
Playmats     -> categoryId 35
```

So all six SKUs this entry called a real refusal were archivable the whole time. They
carry $1,094.41 of the owner's own sold history.

**THE FIX GATES ON WHAT THE MIRROR CARRIES, NOT ON WHAT THE REPO CAN CAPTURE.**
`ledger_subject_rows` already asks the right authority one hop earlier. It calls
`Market.category_id(product_line)`, a real mirror lookup that raises and names itself when
the mirror has no such category. `parse_ledger_name`'s own second, redundant check against
`games.py` is deleted. A product line the mirror does not carry is still a refusal, named
exactly as before. Only the wrong extra gate is gone.

**DO NOT ADD YUGIOH TO `pipeline/games.py` TO "FIX" THIS.** That is the obvious-looking
move for a future reader who finds this refusal. It would be wrong. Adding a game to that
registry claims this repo can photograph, join and list it (D21, D22). That is a much
larger act with its own audit. This change is archive-only. It does not touch capture, the
join key, a taxonomy, pricing, or listing for YuGiOh, Card Sleeves, or Playmats.

**THE DEFERRAL, RECORDED RATHER THAN BUILT.** The owner's own words: *"archive only, with
an expansion note to get capture and such going (full fledged)."* Full YuGiOh support is
wanted later: capture, a join key, a taxonomy, pricing, listing. It is deliberately not
part of this change. What exists now is archive price-history resolution alone, over a
product line the mirror carries. What does not exist is everything else D21/D22 govern for
a catalogued game. The archive resolving a line is not evidence that line is supported. It
only means tcgcsv answers a category query for it.

**WHAT PROVES IT.** `scripts/pricearchive-selftest.py` proves a product line absent from
`games.py` but present in the mirror resolves. It proves one absent from the mirror
refuses, with the mirror's own reason. It is mutation-tested: the old `games.py` gate is
reinstated inline and shown to refuse the same YuGiOh line again. The fix above is then
shown to resolve it.

The archive ranks subjects by sold value first.

A card row that refuses retries the ledger's own row. A refusal about the call is not retried.
