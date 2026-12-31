# Term rename

The rename inventory for the words in the root `GLOSSARY.md`. It holds the code map. The code
map lists each name that changes, its layer, its new name, where it lives and its count.
The spec also holds the names with two meanings and the names not to replace inside. It also
holds the order of the renames, the names not yet mapped, and the count commands and scopes.
Each clash from the terminology audit is mapped below to a glossary row or a row of this spec.

Ids and owner items in this spec, glossed at first use:
- D2, the owner picks the engine for each run, Haiku or the free matcher, and the free read is the default. D3, variants resolve by a fixed ladder.
- D145, a box's bid is a hidden identity. D196, no screen text names a mechanism.
- D9, the cut-off is also the price floor. D50, interactive feedback belongs to the product.
- D76, a set hint's width is per game. D86, one pricing file for the store.
- D89, a sold card's photo is reclaimed deliberately. D113, a line closes three ways.
- D239, four stored-data identity checks. D243, every posted price is recorded once.
- D271, every search uses one matcher. D284, three text checks replace a ceiling.
- D313, nothing on screen moves unless the person moved it. D321, runs join themselves.
- D331, the glossary rulings record.
- Items 94 and 183, the rename is full. Item 184, stored names rename too.
- Item 95, the owner's page item that picks the new words for Box and Run.
- Item 193, the owner's page item that reviews each glossary row.
- Items 194 and 205, the paid reader's name and the words for an owner pause and a fault.
- Item 197 b, stopped on capture faults.
- T1, the read-accuracy test.

## Clashes from the terminology audit

The audit found 25 clashes. 22 are renames of strings, docs or comments only. Clashes 7, 13 and 22
touch code or the wire, and clash 22 does so only if filenames move. 22 of the 25 had a cited
string or line confirmed on main. The other three rested on two or more finders.

| # | Clash | Becomes | Size | Still open |
|---|---|---|---|---|
| 1 | Match: join step, free image read, live check, At Market rule, search | Match, Read, Free read, Check what is live, At Market. Search stays "search". | small | None. The code map renames `banchi join` to `banchi match`. |
| 2 | Free reader: 11 names for one on-Mac image reader | Free Reader, Free read, Free read in background (switch), Set up Free Reader (setup press) | medium | The Free Reader row says "Set up free reader", the code map says "Set up Free Reader". The code map spelling is used. |
| 3 | Paid read: 6 names for one paid Claude read | Paid read, Paid Reader | small | Closed by item 194: the note names the paid reader Banchi AI, and its tooltip names no model (D331). `app/tests/run-panel.spec.ts` still pins Haiku 4.5, so a code lane must move that pin. Retitle D2 (its title is stale, and its body is the source), pending item 193. |
| 4 | Identify: whole step, free first, and "Identified" | Read (replaces Identify and Identified), Matched (has a SKU) | small to medium | None. |
| 5 | Held: eight states with eight fixes | Withheld, Waiting for you, Trimmed, Disputed, Reserved for order, Counted as listed, Removed by you | medium | None. The box action word is ruled by item 195: Counted as listed and Stop counting as listed. |
| 6 | Read: a photo answer, a price snapshot, a count age, a press setting, and `identity_source=read` | Read, Market Price, Counted, Photo Settings, prose "identity_source read" becomes Disputed | medium | Delete `docs/specs/batch-script.md`, which lists a read card state as open. D321 says it was dropped. Not done in this change. |
| 7 | Cut-off: 5 names and 2 defaults on one price line | Threshold, Flat Price, Envelope Limit (the $50 shipping line), Move Size (the 10% movers line), "Parked under the Threshold" | medium (screen small, duplicate wire field and constants medium) | The default value: 0.40 in `pipeline/pricing.py` against 0.49 in `corpus.py` DEFAULT_CUTOFF. Unmeasured: does Review parking follow an edited cut-off? |
| 8 | Review queue, parked, answered: one flag, two meanings | Review, To Review, Parked, Answered, Closed (was stood down), Reader failed (was set aside) | small to medium | None. The code map renames MAIN and `cleared_by_human`. |
| 9 | Send: paid batch, listing press and price-change upload | Post, Paid read batch, Counted as posted (was pushed), Waiting to compare (was Written), price change (was Markdown) | small to medium | The audit wrote "counted as sent", the glossary row says Counted as posted. Server refusals say "Markdown" and then a year, which this spec does not repeat. |
| 10 | Export: four TCGplayer files and a run's output | Product List, Live Listings File, Staged File, Shipping File, Import File | medium | None. TCGplayer's own button names stay. |
| 11 | Catalog: vendored data, product list, image mirror, and a British spelling | Card Data, Product List, Image Mirror, spelling "catalog" | small | None. |
| 12 | Photos: 5 names, and "photo" also means a stock photo | Photos Folder, Legacy Captures, Stock Photo. The RunsComposer step "Photos" becomes "Reader" (screen text, this spec row, since the code map has no row for it). | small | None. A run pointed at the wrong folder is the real harm: `store/photos.py` warns it bills every photo-suffixed file. |
| 13 | Card number: printed number, count in the box, stored key, and "slot" | Card 17, Collector Number, Key, Sort Key, Order (buyer's order). Prose "slot" is banned except EMPTY_SLOT. | docs and strings small, wire large | The wire renames of `slot`, `order` and `order_key` are large. The code map covers them. |
| 14 | Box: "box", "drawer", `--bid` and "box number" name one container | Box, Box ID, Box Number, App.tsx "queue drawer" becomes Panel "queue panel" | small | The new word for Box and Run: item 95. `--box 3` and `--bid 3` stay. |
| 15 | Captured and On Hand: one card state and a lifetime count, and one number under three names | Captured (state pill only), Photographed (lifetime), On Hand (copies in boxes now). Bare "stock" is never used. | small | None. Main's label is "On Hand" with capital H. |
| 16 | Listed and live: four meanings of "live" | Product (the SKU bound), Live (copies on TCGplayer now), Running (a process), `--listed-only` becomes `--above-threshold-only`, `import-listed.csv` becomes `import-above-threshold.csv` | small | None. |
| 17 | Claim: labels, a paid-press lock, a port slot, a listing count | Claims (the owner's own labels), Lock (the paid-press hold). "Set claims" retires. | small | None. Code keeps `claim` and `set_hint`. |
| 18 | Paused: a trigger you chose and a fault halt, both with "Resume" | Paused (you paused it), Stopped (a fault) | small | Items 205 and 197 b rule the words Paused and Stopped. A fault halt says "Captures stopped". Resume motion does not clear a fault halt: `switchTrigger` in `app/src/CaptureScreen.tsx` never clears it, and the "Resume captures" control does. The fault control's text stays "Resume captures" until item 193 decides the draft's "Start captures again". |
| 19 | Sold and Sales: a store flag and an order ledger | Sold (bought, per the order ledger), Sold on Banchi (the store's flag), Sales (the ledger and its screen) | small | None. The audit's first wording, "Sold = marked sold in store", is replaced by the draft. |
| 20 | Pulled: one retire code shown as Pulled and Removed, "Pull" also an order pick | Taken out (retire reason), Pull (order pick only) | small | None. Stored `pulled` becomes `taken_out` (code map). |
| 21 | Name: printed name and card id (`cid`) | Name, Card ID | small | The CLI `cards name` rename is medium. The `types.ts` comment needs a fix (a code comment, not in this change). |
| 22 | Price files: four files that read alike | Price Book (`prices.json`), Run Price Table (`pricing.json`) | small | Filenames keep. Fix D76: it says `decisions.json` is where answers are written, but D86 retired that file. Not done in this change. |
| 23 | Shelf: Map, Deleted boxes shelf, On Your Shelf | Map, Deleted Boxes, On Hand (was On Your Shelf) | small | The draft renames `BoxShelf` to `BoxMap`, the audit kept the component name. |
| 24 | Reconcile: a read-only compare and a ledger write, under three names | Compare (run against staged file, read-only), Check what is live (store against live file, writes counts), Live beyond On Hand (`--phantoms`) | small | None. |
| 25 | Printing: a set appearance and the Normal or Foil finish | Printing (a card in a set), Finish (Normal, Foil or holo), "Variant" retires | small | None. |

Dropped from the audit because they were not found on main: Pricing.tsx "readings not matched"
and "wait on a re-link", and BoxOps.tsx stat "Captured". Also dropped: RunPanel.tsx "Take a new
reading" claim and the Pricing.tsx string "Which live listings to show". Neither was re-checked.

Also not on main, so no row: "N stock photos ready", which the audit proposed as Free Reader wording.

The audit's own glossary table is replaced by the rows of `GLOSSARY.md`.

## Code map

This map lists the names that change when the code adopts the terms above. A rename lane works
through its rows as a find-and-replace, and its reviewer checks the lane row by row. The owner's
sign-off on this spec approves every New name below, except the rows marked UNDECIDED.

Rename by meaning, never by word. Where one old name carries two meanings, each meaning has its
own row. "Names with two meanings", after the tables, tells you which is which.

- **Term** is a term from the tables above. "Another meaning" marks a name whose word means
  something that no term covers, so the name moves out of the way or stays.
- **Layer** is one of these:
  - screen: text on a screen.
  - help: command help text and the keyboard sheet.
  - docs: Markdown, and prose in code comments.
  - code: a name inside one program.
  - wire: a JSON field, a refusal code, a run command or a TypeScript wire type.
  - route: a server path.
  - stored: a value, a key, a table or a folder on disk.
  - file: a module or a file name.
  - CLI: a command, a flag, a make target or text that a command prints.
- **New name** follows the code's own casing: snake_case in Python, camelCase in TypeScript and
  kebab-case for command flags. A note in parentheses says why a name avoids the obvious one.
  These words mark special rows:
  - **migrates**: a stored value. The upgrade step rewrites it after a backup and an undo exist,
    and readers accept both spellings (the rules under Rename order, "Stored values are rewritten").
  - **keep**: a ruling keeps the name. The row names the ruling.
  - **cannot move**: the row says why, in one line.
  - **delete**: the ruling removes the thing, so it gets no new name.
  - **UNDECIDED**: the owner decides. Do not rename it yet.
- **Where** is a `module.symbol`, a module or a file, never a line.
- **Count** is the number of lines that match Name today. It counts the tracked files outside
  `fixtures/`, `vendor/`, `demo-assets/`, the root GLOSSARY.md and this spec. The counts were taken
  before this map was added. An
  identifier counts as a whole word (`git grep -w`), a phrase as exact text (`git grep -F`), and a
  quoted value in either quote. † means the count reads only some files, or leaves some out, so
  that another meaning of the word is not counted. "—" means no count.
- A count is the size of the job, not a list to replace blindly. Before a lane starts, it counts
  its rows again. After the lane, its reviewer counts again: each renamed row reads 0, except the
  lines that a keep row, a cannot-move row or "Names with two meanings" keeps.

### Capture renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Stopped | screen | "Captures are paused" | "Captures stopped" | CaptureScreen | 25 |
| Stopped | screen | "Resume captures" | "Start captures again" (pending item 193) | CaptureScreen | 11 |
| Claims | screen | "Set Claims" | "Claims" | BoxOps, the claim editor title | 1 |
| Finish | wire | `metadata_finish` | `finish` | photos.CLAIM_WIRE_NAMES | 236 |
| Finish | stored | `metadata_finish` (a card's stored field) | `finish`, migrates | master.Card | 2 † |
| Finish | stored | `"variant"` (the finish claim's sidecar and request key) | `"finish"`, migrates | photos.CLAIM_WIRE_NAMES, sidecar | 21 † |
| Finish | file | `variant` (the finish ladder's module, D3) | `finish_ladder` | pipeline/variant.py | 303 |
| Finish | code | `variant_from_flag` | `finish_from_flag` | sidecar | 12 |
| Finish | code | `LogoVariant`, `LOGO_VARIANTS`, `DEFAULT_VARIANT` (the mark's style, not a card) | UNDECIDED: a style like the kit Button prop, but no ruling keeps it | kit, markPalettes, rarityMarks | 26 |
| Finish | code | `variant_default` | `finish_default` | sidecar | 13 |
| Finish | code | `resolvedVariant` | `resolvedFinish` | BoxBrowse | 5 |
| Finish | code | `chosenVariant`, `setChosenVariant` | `chosenFinish`, `setChosenFinish` | BoxBrowse | 9 |
| Finish | code | `variant` (the kit Button's prop) | keep: ruling "The kit Button's variant prop stays" | kit/Button | — |
| Finish | file | `variant` (TCGplayer's field in fixtures/) | keep: CLAUDE.md, "Fixtures are never modified" | fixtures/ | — |
| Photos Folder | CLI | `capture-dir` | `photos-dir` | cli/__main__.py | 15 |

### Read renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Read | CLI | `banchi identify` | `banchi read` | cli/__main__.py | 64 |
| Read | file | `cmd_identify` | `cmd_read` | cli/cmd_identify.py | 348 |
| Read | file | `identify/` (the package of both readers) | `reader/` | identify/ | 318 |
| Read | route | `/pipeline/identify` | `/pipeline/read` | pipeline_routes.do_pipeline_identify | 54 |
| Read | code | `do_pipeline_identify` | `do_pipeline_read` | cli_identify | 11 |
| Read | wire | `"identify"` (run command and step) | `"read"` | RunsStage.COMMANDS, cli/__main__.py | 68 |
| Read | screen | "Identify" | "Read" | RunsStage.STAGES, RunPanel.TITLES | 5 |
| Read | stored | `"identified"` (card state) | `"read"`, migrates | master.IDENTIFIED, cardState.IDENTIFIED | 187 |
| Read | code | `IDENTIFIED` | `READ` | master.IDENTIFIED, cardState.IDENTIFIED | 192 |
| Read | screen | "Identified" | "Read" | cardState.STATE_WORDS | 1 |
| Read | code | `record_identification` | `record_read` | master.Inventory | 116 |
| Read | stored | `identifications` (the cache table of reads) | `reads`, migrates | cache.Cache | 196 |
| Read | file | `identifications.json` (a run's reads) | `reads.json`, migrates | runs.RunDir | 83 |
| Read | code | `IDENTIFICATIONS` (the constant that names identifications.json) | `READS_FILE` | runs.IDENTIFICATIONS | 21 |
| Read | code | `write_identifications` | `write_reads` | runs.RunDir | 47 |
| Read | code | `read_identifications` | `load_reads` | runs.RunDir | 27 |
| Read | code | `IdentifiedCard` | `ReadCard` | join.IdentifiedCard | 92 |
| Read | stored | `"identification_failed"` (review reason) | `"paid_read_failed"`, migrates | routing.IDENTIFICATION_FAILED | 6 |
| Read | code | `IDENTIFICATION_FAILED` | `PAID_READ_FAILED` | routing.IDENTIFICATION_FAILED | 9 |
| Read | code | `identification` (the bare word, meaning a read) | `read` | cmd_identify, resolve, master, cmd_cards.SOURCE_ORDER | 450 |
| Card ID | help | "identification checks" (D239's stored-data checks, not a read, the make target already says identity-checks) | "identity checks" | cli/__main__.py, cmd_cards, Makefile | 4 |
| Read | help | "captured, identified, sold, retired" | "captured, read, sold, retired" | cli/__main__.py | 1 † |
| Read | help | "run directory from `identify`" | "run directory from `read`" | cli/__main__.py | 2 † |
| Free Reader | help | "default: marqo-b, the free stock-photo reader" | "default: free, the Free Reader" | cli/__main__.py | 1 † |
| Read | code | `never_identified`, `not_identified`, `unidentified` | `never_read`, `not_read`, `unread` | capture_server | 46 |
| Read | code | `reidentify`, `reidentify_stale` | `reread`, `reread_stale` | cmd_identify | 15 |
| Not read yet | screen | "Not Looked at Yet" | "Not read yet" | ReviewBand.COUNTS | 2 |
| Free Reader | wire | `"marqo-b"` (engine) | `"free"` | cache.ENGINE_MATCHER, engines.Engine | 97 |
| Free Reader | stored | `"marqo-b"` (the engine in cache rows and run manifests) | `"free"`, migrates | cache.ENGINE_MATCHER | 9 † |
| Free Reader | code | `ENGINE_MATCHER` | `ENGINE_FREE` | cache.ENGINE_MATCHER | 18 |
| Free Reader | code | `matcher` (meaning the Free Reader) | `free_reader` | identify/, cmd_match, server/match.py | 58 † |
| Free Reader | file | `match` (the Free Reader's module) | `free_reader` | identify/match.py | 251 |
| Free Reader | file | `matchconst` | `free_reader_const` | identify/matchconst.py | 28 |
| Free Reader | file | `sweep` (the Free Reader's background module) | `background` | identify/sweep.py | 75 |
| Free Reader | CLI | `banchi match` | `banchi free-reader` | cli/__main__.py, cmd_match | 22 |
| Free Reader | file | `cmd_match` (the Free Reader's setup) | `cmd_free_reader`, it moves before cmd_join takes cmd_match | cli/cmd_match.py | 41 |
| Free Reader | CLI | `--sweep` | `--background` | cmd_match, sweep | 16 |
| Free Reader | code | `sweep_worker` | `background_worker` | cmd_match.sweep_worker | 13 |
| Free Reader | route | `/pipeline/match` (with /prepare and /sweep) | `/pipeline/free-reader` (with /prepare and /background) | pipeline_routes.do_pipeline_match | 82 |
| Free Reader | code | `do_pipeline_match`, `do_pipeline_match_sweep`, `do_pipeline_match_sweep_set`, `do_pipeline_match_prepare` | `do_free_reader`, `do_free_reader_background`, `do_free_reader_background_set`, `do_free_reader_prepare` | pipeline_routes | 15 |
| Free Reader | code | `getMatchState`, `getMatchSweep`, `setMatchSweep`, `prepareMatch` | `getFreeReaderState`, `getFreeReaderBackground`, `setFreeReaderBackground`, `prepareFreeReader` | server.ts | 23 |
| Free Reader | wire | `MatchState`, `MatchSweep`, `MatchSweepDetail`, `MatchSweepCard` | `FreeReaderState`, `FreeReaderBackground`, `FreeReaderBackgroundDetail`, `FreeReaderBackgroundCard` | types.ts | 44 |
| Free Reader | stored | `"match_sweep"` (the switch's meta key) | `"free_reader_background"`, migrates | db.MATCH_SWEEP | 2 |
| Free Reader | code | `MATCH_SWEEP` | `FREE_READER_BACKGROUND` | db.MATCH_SWEEP | 10 |
| Free Reader | code | `match_sweep_on`, `set_match_sweep` | `free_reader_background_on`, `set_free_reader_background` | pipeline_routes | 9 |
| Free Reader | file | `match-sweep` (inventory/match-sweep.json, .lock, -inflight.json, -tried.json, -crash.json, .serve/match-sweep.log) | `free-reader-background`, migrates | sweep | 50 |
| Free Reader | file | `match-prepare.json` | `free-reader-prepare.json`, migrates | match.progress_path | 3 |
| Free Reader | CLI | `match-selftest` (make target) | `free-reader-selftest` | Makefile | 29 |
| Free Reader | code | `held_promo_games` | `unread_promo_games` | match.held_promo_games | 14 |
| Free Reader | wire | `"promo_held"`, `UNREAD_PROMO_HELD` (the reason code for a promo set the Free Reader skips) | `"promo_not_read"`, `UNREAD_PROMO` | match.UNREAD_PROMO_HELD | 8 |
| Free Reader | code | `matcher_pick`, `MatcherPick` | `free_pick`, `FreePick` | engine_pick | 38 |
| Free Reader | code | `reread_matcher`, `rereadMatcher`, `setRereadMatcher` | `reread_free`, `rereadFree`, `setRereadFree` | RunsComposer | 41 |
| Free Reader | code | `MATCHER_NAME_TOOLTIP` | `FREE_READER_TOOLTIP`, with the value "Marqo-B" | engines.MATCHER_NAME_TOOLTIP | 16 |
| Free Reader | screen | "Background Match" | "Free read in background" | CaptureScreen | 8 |
| Free Reader | screen | "Prepare matching" | "Set up Free Reader" | RunsComposer | 11 |
| Free Reader | screen | "Refresh stock photos" | "Set up Free Reader" | RunsComposer | 1 |
| Free Reader | screen | "Match to stock photos" | "Free Reader" | RunsComposer | 7 |
| Free Reader | screen | "Matched Free" | "Read free" | ReviewBand.COUNTS | 2 |
| Free Reader | screen | "Matching now" | "Reading now" | ReviewBand | 1 |
| Free Reader | docs | "Rig switch" | "Free read in background" | CLAUDE.md, cmd_match | 5 |
| Accepted | docs | "accuracy threshold" | "accept margin" | D2 | 2 |
| Reader failed | wire | `aside` (cards the Free Reader crashed on) | `reader_failed` (MatchState.state already has failed) | sweep.aside, types.MatchSweep | 26 † |
| Reader failed | stored | `"aside"` (the key in match-sweep-crash.json) | `"reader_failed"`, migrates | sweep.crash_path | 3 † |
| Reader failed | screen | "set aside" (a Free Reader crash) | "Reader failed" | ReviewBand | 1 † |
| Paid Reader | wire | `"haiku"` (engine) | `"paid"` | cache.ENGINE_HAIKU, engines.Engine | 34 |
| Paid Reader | stored | `"haiku"` (the engine in cache rows and run manifests) | `"paid"`, migrates | cache.ENGINE_HAIKU | 2 † |
| Paid Reader | CLI | `--engine haiku` | `--engine paid` | cli/__main__.py | 13 |
| Paid Reader | code | `ENGINE_HAIKU` | `ENGINE_PAID` | cache.ENGINE_HAIKU | 18 |
| Paid Reader | code | `HAIKU_NAME_TOOLTIP` | `PAID_READER_TOOLTIP`, with a value that names no model (item 194) | engines.HAIKU_NAME_TOOLTIP | 12 |
| Paid Reader | screen | "Claude Haiku 4.5" | "Banchi AI" in the note, and the tooltip names no model (item 194) | engines.HAIKU_NAME_TOOLTIP | 2 |
| Paid Reader | stored | `second_look` (run manifest, cache marker, card field) | `paid_read`, migrates | cmd_identify, join.default_router | 89 |
| Paid Reader | stored | `"second_look_unsure"` (review reason) | `"paid_read_unsure"`, migrates | routing.SECOND_LOOK_UNSURE | 4 |
| Paid Reader | code | `SECOND_LOOK_UNSURE` | `PAID_READ_UNSURE` | routing.SECOND_LOOK_UNSURE | 11 |
| Paid Reader | stored | `second_look_held`, `second_look_main`, `second_look_parked` (run counts) | `paid_read_waiting`, `paid_read_to_review`, `paid_read_parked`, migrates | cmd_join.record_join | 6 |
| Paid Reader | code | `held_second_look` | `paid_read_marker` | cmd_identify.Item | 5 |
| Paid Reader | code | `_second_look_record`, `second_looked`, `_second_look_code`, `second_look_measured`, `second_look_counts`, `_second_look_where` | `_paid_read_record`, `paid_read_done`, `_paid_read_code`, `paid_read_measured`, `paid_read_counts`, `_paid_read_where` | cmd_identify, cmd_join | 29 |
| Paid Reader | screen | "second look", "Second look" | "paid read" | RunsComposer, RunPanel, reasons.ts | 16 † |
| Paid Reader | screen | "Waiting for a Paid Look" | "Waiting for a paid read" | ReviewBand.COUNTS | 3 |
| Paid Reader | screen | "Read from the photo" | "Paid Reader" | RunsComposer | 8 |
| Paid read batch | screen | "Not read" (the pill while a batch is out) | "Paid read out" | RunsStage | 1 † |
| Paid read batch | screen | "Nothing in this send was paid" | "Nothing in this batch was paid" | RunsComposer | 1 |
| Paid read batch | code | `to_send`, `RunSend` (the cards a Read press gives the Paid Reader) | keep: the draft says a Paid read batch is "sent to Claude" (pending item 193) | cmd_identify, types.RunSend | 82 |
| Paid Reader | code | the prompt text that prompt_fingerprint hashes | rename: the prompt is renamed with no re-measure (pending item 193), T1's pinned fingerprint is re-pinned, and its banked score is marked as measured on the old wording | identify.prompt |
| Photo Settings | code | `DEFAULT_READING` | `DEFAULT_PHOTO_SETTINGS` | RunsComposer.DEFAULT_READING | 4 |

### Match to product renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Match | CLI | `banchi join` | `banchi match` | cli/__main__.py | 44 |
| Match | help | "store-backed join" | "store-backed match" | cli/__main__.py | 2 † |
| Match | file | `cmd_join` | `cmd_match`, after the Free Reader leaves it | cli/cmd_join.py | 134 |
| Match | file | `join` (the Match step's module) | `match` | pipeline/join.py | 1077 |
| Match | wire | `"join"` (run command and step) | `"match"` | RunsStage.COMMANDS, pipeline_routes.FREE_STEPS | 150 |
| Match | stored | `"join"` (a card's bound_by act, and the step in a run folder's match record) | `"match"`, migrates | master.BOUND_BY_ACTS, pipeline_routes._write_match | 16 † |
| Match | stored | `joined` (run manifest flag) | `matched`, migrates after the old manifest matched moves to read_free | cmd_join.record_join | 269 † |
| Match | code | `join_batch` | `match_batch` | join.join_batch | 104 |
| Match | code | `record_join` | `record_match` | cmd_join.record_join | 14 |
| Match | code | `_join_now` | `_match_now` | cmd_identify._join_now | 7 |
| Match | code | `join_key`, `JOIN_KEY_STRATEGIES` | `match_key`, `MATCH_KEY_STRATEGIES` | numbers.join_key, join.JOIN_KEY_STRATEGIES | 178 |
| Match | code | `JoinReport`, `NotJoined`, `not_joined`, `PreJoinFailure`, `GameJoin`, `game_join` | `MatchReport`, `NotMatched`, `not_matched`, `PreMatchFailure`, `GameMatch`, `game_match` | join, cmd_join, resolve | 170 |
| Match | wire | `nothing_to_join` | `nothing_to_match` | cmd_join | 24 |
| Match | code | `str.join`, `os.path.join`, `JoinedStr`, `JoinLiteral`, `CommaJoin` | cannot move: Python's and the scanners' own names, not the Match step | everywhere | 1233 |
| Match | screen | "Join Again" | "Match again" | RunPanel | 17 |
| Match | screen | "Join with an export" | "Match with a Product List" | RunPanel | 1 |
| Matched | stored | `matched` (run manifest: the Free Reader's accepted count) | `read_free`, migrates | cmd_identify, RunPanel.matchReceipt | 18 |
| Matched | wire | `matched_here`, `matched_keys` (the Free Reader's accepted cards) | `read_free_here`, `read_free_keys` | pipeline_routes.do_pipeline_match_sweep, types.MatchSweep | 42 |
| Matched | code | `matchReceipt` (what the Free Reader did) | `freeReadReceipt` | RunPanel.matchReceipt | 2 |
| Disputed | code | `hold_sku` | `bind_disputed_sku` | master.Inventory | 48 |
| Disputed | code | `held_review_candidates` | `disputed_review_candidates` | identity_binding.held_review_candidates | 9 |
| Disputed | code | `held_review_entry` | `disputed_review_entry` | identity_binding.held_review_entry | 9 |
| Product | screen | "Listed as" | "Product" | CardHero.listedAsFact | 14 |
| Product | wire | `listing`, `listing_differs` (on a card: its SKU's catalog name and number) | `product`, `product_differs` | types.InventoryCard, capture_server | 35 |
| Read | wire | `reading_differs` (the read disputes the card's shown name or number) | `read_differs` | types.InventoryCard, CardHero | 29 |
| Product List | stored | `.exports` (inventory/.exports/<game>/) | `.product-lists`, migrates | games, pipeline_routes | 96 |
| Product List | wire | `export_needs_hint` | `product_list_needs_hint` | games.export_needs_hint | 42 |
| To Review | code | `MAIN` (the To Review queue) | `TO_REVIEW` | queues.MAIN | 24 |
| To Review | CLI | "main queue" | "to review" | cmd_identify._held_now, cmd_queue | 56 |
| Waiting for you | CLI | "held for review" | "waiting for you" | cmd_identify._held_now | 19 |
| Waiting for you | code | `_held_now` | `_waiting_now` | cmd_identify._held_now | 5 |
| Waiting for you | screen | "held for you" | "Waiting for you" | ReviewQueue | 1 |
| Closed | route | `/review/<box>/<index>/stand-down` | `/review/<box>/<index>/close`, a retire stays on /retire | capture_server.do_review_stand_down | 10 |
| Closed | code | `do_review_stand_down` | `do_review_close` | capture_server.do_review_stand_down | 15 |
| Closed | code | `STAND_DOWN_REASONS`, `check_stand_down_reason`, `UnknownStandDownReason` | `REVIEW_CLOSE_REASONS`, `check_review_close_reason`, `UnknownReviewCloseReason` (orders already own CLOSE_REASONS) | queues.STAND_DOWN_REASONS | 16 |
| Closed | code | `standDown`, `undoStandDown`, `StandDownReason`, `StandDownResult`, `onStandDown`, `'stand_down'` (a close choice) | `closeReview`, `undoCloseReview`, `ReviewCloseReason`, `ReviewCloseResult`, `onCloseReview`, `'close'` (dialogs already own onClose) | server.ts, types.ts, ReviewQueue | 26 † |
| Closed | stored | `stood_down` (event) | `review_closed`, migrates (a sealed box's state is already closed) | capture_server.do_review_stand_down | 28 |
| Closed | screen | "Stand down" (the Close dialog's group) | "Kept" | ReviewQueue | 1 † |
| Closed | screen | "left in place" (the reason line) | "Kept" | ReviewQueue | 3 † |
| Closed | CLI | "answered, left alone" (the `cmd_queue` text, a comma, so the glossary's Not cell cannot hold it) | open: the draft gives no new name | cli/cmd_queue.py | — |
| Closed | stored | `cleared_by_human` (answered or closed) | `resolved_by_you` (Resolved: answered or closed) | queues.QueueEntry | 169 |
| Skipped | code | `deferred` (cards skipped this sitting) | `skipped` | ReviewQueue | 8 † |
| Another meaning | code | `sort_key` (QueueEntry.sort_key: the order of a review queue) | `queue_order`, it moves before the Sort Key takes sort_key | queues.sort_key | 18 |

### Price renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Threshold | code | `DEFAULT_CUTOFF` | `DEFAULT_THRESHOLD` | corpus.DEFAULT_CUTOFF | 12 |
| Threshold | screen | "Cut-off", "cut-off" (the store's price line) | "Threshold" | Pricing, standing | 54 † |
| Threshold | code | `cutoff`, `CUTOFF` (TS names for the store's price line) | `threshold`, `THRESHOLD` | Pricing, standing | 3 † |
| Threshold | docs | "cut-off" | "Threshold" | docs/ | 48 † |
| Threshold | wire | `below_floor`, `BELOW_FLOOR`, `REFUSED_BELOW_FLOOR` | `below_threshold`, `BELOW_THRESHOLD`, `REFUSED_BELOW_THRESHOLD` | pricing, reprice, sendguard | 31 |
| Threshold | code | `clamp_floor` | `clamp_threshold` | pricing.clamp_floor | 12 |
| Threshold | code | `pricing.THRESHOLD`, `pricing.FLOOR` | cannot move: the ruling deletes both constants, and every caller reads the store's Threshold | pricing | 40 |
| Threshold | wire | `"listable"` (the bucket at or above) | `"above_threshold"` | Pricing, pipeline_routes | 21 |
| Threshold | wire | `"under_cut_off"` (a Post row's reason code) | `"below_threshold"` | SendCard, cmd_emit | 11 |
| Threshold | wire | `under_cutoff` (a count of cards under the line) | `below_threshold` | types.ts, value | 16 |
| Threshold | wire | `"sub_threshold"` (the bucket under) | `"below_threshold"` (the join report's below_threshold and the split file already say below) | Pricing, pipeline_routes | 16 |
| Threshold | CLI | `--listed-only`, `listed_only` | `--above-threshold-only` | cli/__main__.py, cmd_emit | 62 |
| Threshold | file | `import-listed.csv` | `import-above-threshold.csv`, migrates | cmd_emit | 25 |
| Threshold | file | `import-subthreshold.csv` | `import-below-threshold.csv`, migrates | cmd_emit | 15 |
| Threshold | docs | "labor bar" | delete: the ruling removes the bar | D9, pricing | 9 |
| Flat Price | stored | `sub_threshold` (policy key) | `flat_price`, migrates | corpus.Policy | 41 |
| Flat Price | stored | `"floor"` (flat at the Threshold) | `"threshold"`, migrates | decisions.FLOOR_CHOICE, readiness.FLOOR_CHOICE | 62 |
| Flat Price | code | `FLOOR_CHOICE` | `THRESHOLD_CHOICE` | decisions.FLOOR_CHOICE, readiness.FLOOR_CHOICE | 24 |
| At Market | stored | `"match"` (price rule) | `"at_market"`, migrates | pricing.RULE_MATCH | 16 † |
| At Market | code | `RULE_MATCH` | `RULE_AT_MARKET` | pricing.RULE_MATCH | 17 |
| At Market | stored | `market_match` (preset key) | `at_market`, migrates | cmd_join.PRESETS, Pricing.PRESETS | 17 |
| At Market | screen | "Match market" | "At Market" | Pricing.PRESETS | 10 |
| Move Size | code | `movers.THRESHOLD` | `MOVE_SIZE` | movers.THRESHOLD | 2 † |
| Envelope Limit | code | `TRACKING_THRESHOLD` | `ENVELOPE_LIMIT` | shipping.TRACKING_THRESHOLD | 4 |
| Envelope Limit | code | `THRESHOLD` (OrdersShipStage's $50 line) | `ENVELOPE_LIMIT` | OrdersShipStage | 4 † |
| Threshold | code | `THRESHOLD` (ReviewQueue's copy of pricing.THRESHOLD) | cannot move: the ruling deletes it, and Review's color bands read the store's Threshold | ReviewQueue | 5 † |
| Envelope Limit | wire | `value_at_threshold`, `VALUE_AT_THRESHOLD` | `value_at_envelope_limit`, `VALUE_AT_ENVELOPE_LIMIT` | shipping.VALUE_AT_THRESHOLD | 29 |
| Market Price | stored | `readings`, `readings_sources` (tables) | `market_prices`, `market_price_sources`, migrates | db, readings | 567 |
| Market Price | CLI | `banchi readings` | `banchi market-prices` | cli/__main__.py | 24 |
| Market Price | help | "the cached market-reading table" | "the cached Market Price table" | cli/__main__.py | 1 † |
| Market Price | file | `cmd_readings`, `readings` (the module) | `cmd_market_prices`, `market_prices` | cli/cmd_readings.py, pipeline/readings.py | 55 |
| Market Price | code | `_readings`, `readings_for_rows`, `readings_walk` | `_market_prices`, `market_prices_for_rows`, `market_prices_walk` | pipeline_routes._readings, readings | 113 |
| Withheld | screen | "held back" (a SKU you keep out) | "withheld" | Pricing, Gallery | 4 † |
| Withheld | CLI | `--held` (banchi prices show) | `--withheld` | cli/__main__.py, cmd_prices | 19 |
| Withheld | help | "list every card held back" | "list every withheld card" | cli/__main__.py | 1 † |
| Withheld | code | `HOLD_SHORT`, `heldReason`, `filterHeld`, `setFilterHeld` | `WITHHOLD_SHORT`, `withheldReason`, `filterWithheld`, `setFilterWithheld` | Pricing | 14 |
| Withheld | code | `is_hold`, `hold_lost`, `_hold_before` (a price answer that withholds) | `is_withheld`, `withheld_lost`, `_withheld_before` | corpus.Answer | 23 |
| Withheld | code | `holdFor`, `setHoldFor`, `holdButtons` | `withholdFor`, `setWithholdFor`, `withholdButtons` | Pricing | 18 |
| Withheld | wire | `held` (Pricing's progress count, and the data-answer and data-tile value) | `withheld` | Pricing | 36 † |
| Withheld | stored | `"unlisted"` (withheld with no reason) | `"withheld"` with reason `none_given` | standing.isWithheld | 19 † |
| On Hand | code | `holdings`, `held_market_cutoff`, `build_holdings_report` (a SKU with a copy on hand) | `on_hand`, `on_hand_top_price`, `build_on_hand_report` | pipeline/holdings.py | 132 |
| On Hand | wire | `held_market_readings` | `on_hand_market_prices` | pipeline_routes, types.InventoryCard | 5 |
| On Hand | route | `/pipeline/holdings-value` | `/pipeline/on-hand-value` | pipeline_routes, server.getHoldingsValue | 14 |

### Post to TCGplayer renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Post | route | `/pipeline/send`, `/pipeline/sends` | `/pipeline/post`, `/pipeline/posts` | send_routes.do_send | 56 |
| Post | route | `/pipeline/markdowns/<stamp>/send` | `/pipeline/markdowns/<stamp>/post` | send_routes | 8 |
| Post | file | `send_routes` | `post_routes` | server/send_routes.py | 435 |
| Post | code | `do_send`, `do_sends` | `do_post`, `do_posts` | send_routes | 129 |
| Post | code | `push_to_staged` (the upload of an Import File to Staged) | `post_to_staged` | tcg_import.push_to_staged | 11 |
| Post | file | `sendguard` | `postguard` | pipeline/sendguard.py | 48 |
| Post | stored | `inventory/sends/` | `inventory/posts/`, migrates | send_routes | 2 |
| Post | code | `sends_dir`, `SENDS_DIR` | `posts_dir`, `POSTS_DIR` | send_routes | 41 |
| Post | CLI | `--send-dir` | `--post-dir` | cmd_emit | 4 |
| Post | help | "read just before this send" | "read just before this post" | cli/__main__.py | 1 † |
| Post | stored | `"sending"` (receipt phase) | `"posting"`, migrates | send_routes.PHASE_SENDING | 30 |
| Post | code | `PHASE_SENDING` | `PHASE_POSTING` | send_routes.PHASE_SENDING | 6 |
| Post | stored | `"send"` (receipt kind) | `"post"`, migrates | send_routes, SendCard | 15 † |
| Post | file | `SendCard` | `PostCard` | app/src/SendCard.tsx | 18 |
| Post | code | `sendCopies`, `sendsStatus`, `takeBackSend`, `dismissSendWarning`, `sendFileUrl`, `sendMarkdown` | `postCopies`, `postsStatus`, `takeBackPost`, `dismissPostWarning`, `postFileUrl`, `postMarkdown` | server.ts | 19 |
| Post | wire | `SendSummary`, `SendsStatus`, `SendTrim` | `PostSummary`, `PostsStatus`, `PostTrim` | types.ts | 34 |
| Post | code | `refresh_before_send`, `send_in_progress`, `send_unknown`, `EmptySend`, `MAX_SEND_QUANTITY`, `sendAnyway`, `lastSend` | `refresh_before_post`, `post_in_progress`, `post_unknown`, `EmptyPost`, `MAX_POST_QUANTITY`, `postAnyway`, `lastPost` | pipeline_routes, send_routes, decisions, SendCard | 62 |
| Post | wire | `nothing_to_send` | `nothing_to_post` | send_routes, reprice | 19 |
| Post | wire | `send_held` (a Post that waits on the live check) | `post_waiting` | send_routes, SendCard | 10 |
| Post | screen | "Send", "Sending" (the listing press) | "Post", "Posting" | SendCard, RunsStage.STAGES, Pricing | 31 † |
| Post | code | `send_response`, `send_header`, `send_error`, `end_headers` (http.server) | cannot move: Python's standard library names them | capture_server | 62 |
| Post | screen | "Send Anyway" | "Post Anyway" | SendCard | 11 |
| Post | screen | "Price and send" | "Price and post" | RunPanel.TITLES | 4 |
| Post | screen | "Nothing to send" | "Nothing to post" | SendCard | 2 † |
| Lock | file | `sendclaims` | `postlocks` | store/sendclaims.py | 21 |
| Lock | stored | `send_claims` (table) | `post_locks`, migrates | sendclaims | 76 |
| Lock | code | `SendClaim`, `SendClaims`, `SendClaimRefused` | `PostLock`, `PostLocks`, `PostLockRefused` | sendclaims | 29 |
| Lock | CLI | `--send-claim` | `--post-lock` | cmd_emit | 4 |
| Lock | code | `UnreadableClaim`, `releaseUnreadableClaim`, `restoreUnreadableClaim` | `UnreadableLock`, `releaseUnreadableLock`, `restoreUnreadableLock` | server.ts, types.ts | 23 |
| Counted as posted | stored | `pushed` (a SKU's copies written into an Import File) | `posted`, migrates | master.Listing | 279 † |
| Counted as posted | stored | `PUSHED` (a v1 card state) | cannot move: v1 files on disk carry it, and the reader accepts both | master.LEGACY_STATES | 51 |
| Waiting to compare | screen | "Written" (run pill) | "Waiting to compare" | RunsStage | 1 † |
| Counted as listed | screen | "Listed" (the census figure) | "Counted as listed" | BoxOps | 1 |
| Counted as listed | screen | "Release the listing hold" | "Stop counting as listed" | BoxOps | 6 |
| Counted as listed | code | `_listing_hold` | `_counted_as_listed` | capture_server._listing_hold | 32 |
| Counted as listed | wire | `still_held` (release plan and receipt) | `still_counted` | master.Listing, capture_server | 23 |
| Counted as listed | stored | `still_held` (a field of the release event in the events log) | `still_counted`, migrates | capture_server, the box release | 7 † |
| Removed by you | stored | `held_copies` | `removed_copies`, migrates | master.Listing | 19 |
| Removed by you | stored | `unheld` (receipt field) | `taken_back_removed`, migrates | send_routes.do_unhold | 46 |
| Removed by you | route | `/pipeline/held/<sku>/unhold`, `/pipeline/held/<sku>/hold` | `/pipeline/removed/<sku>/take-back`, `/pipeline/removed/<sku>/undo` | send_routes.do_unhold, send_routes.do_rehold | 9 |
| Removed by you | code | `do_unhold`, `do_rehold`, `_hold_removed`, `unholdCopies`, `reholdCopies` | `do_take_back_removed`, `do_undo_take_back`, `_mark_removed`, `takeBackRemoved`, `undoTakeBack` | send_routes, server.ts | 30 |
| Removed by you | screen | "Unhold" | "Take them back" | Pricing | 3 † |
| Trimmed | screen | "held back: TCGplayer already had them" | "Trimmed: TCGplayer already had them" | SendCard.TrimList | 4 |
| Running | wire | `live` (a run's process is running) | `running` | types.RunSummary | 9 † |
| Counted | code | `readingAgo`, `readingBound`, `readingDays`, `readingExact`, `ReadingAge`, `STALE_READING_DAYS`, `staleReading` | `countedAgo`, `countedBound`, `countedDays`, `countedExact`, `CountedAge`, `STALE_COUNTED_DAYS`, `staleCounted` (orderView already owns staleCount) | cardState, CardLocations | 45 |
| Counted | screen | "read {ago}", "not read yet" (the age of a live figure) | "counted {ago}", "Not counted yet" | CardLocations.ReadingAge | 1 † |
| Check what is live | CLI | `banchi reconcile --live` | `banchi count-live` | cmd_reconcile | 17 |
| Check what is live | route | `/pipeline/reconcile-live` | `/pipeline/count-live` | pipeline_routes.do_reconcile_live | 11 |
| Check what is live | screen | "Match the store" | "Update store counts" | LiveReconcile | 5 |
| Check what is live | screen | "Store reconciled" | "Store counts updated" | LiveReconcile | 1 |
| Compare | CLI | `banchi reconcile <run-dir>` | `banchi compare` | cmd_reconcile | 12 |
| Compare | wire | `"reconcile"` (run command and step) | `"compare"` | RunsStage.COMMANDS, pipeline_routes.FREE_STEPS | 45 † |
| Live beyond On Hand | CLI | `--phantoms` | `--live-beyond-on-hand` | cmd_reconcile | 11 |

### Sell and ship renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Reserved for order | screen | "Held for order" | "Reserved for order" | Orders | 1 |
| Reserved for order | wire | `held_by` (PickRow: a copy already recorded against an order line) | `reserved_by` | types.PickRow, capture_server | 30 |

### Boxes renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Box | screen | "Pick the drawer" | "Pick the box" | CaptureScreen | 1 |
| Box | screen | "Fewest drawers" | "Fewest boxes" | Orders | 12 |
| Card 17 | wire | `slot` (Place.slot and PlaceNeighbor.slot: the count in the section) | `number_in_section` (PickRow.card_number is the Collector Number) | types.Place, join.Position | 70 † |
| Collector Number | wire | `card_number` (PickRow: the printed number) | `collector_number` | types.PickRow, Orders | 22 |
| Card 17 | docs | "slot numbers are not the truth" | "the Key is not the place" | CLAUDE.md | 5 |
| Sort Key | stored | `ord` (cards column) | `sort_key`, migrates | db, schema 13 | 7 † |
| Sort Key | wire | `order` (Card.order, a fraction) | `sort_key` | master.Card, types.InventoryCard | 13 † |
| Sort Key | code | `order_key` (master.Card's property: the fraction) | `sort_key` | master.Card | 6 |
| Map | code | `BoxShelf` | `BoxMap` | app/src/BoxShelf.tsx | 13 |
| Map | help | "on the Shelf" | "on the Map" | App.SHORTCUTS | 6 |
| Deleted Boxes | screen | "Deleted boxes shelf" | "Deleted Boxes" | BoxShelf | 41 |
| On Hand | screen | "On Your Shelf" | "On Hand" | PriceFacts | 2 |
| On Hand | screen | "In stock" | "On Hand" | Orders, BoxBrowse | 3 † |
| Taken out | stored | `"pulled"` (retire reason) | `"taken_out"`, migrates | master.RETIRE_REASONS, cardState.RETIRE_REASONS | 17 |
| Taken out | screen | "Removed" (the label of pulled) | "Taken out" | cardState.RETIRE_REASONS | 1 |
| Taken out | screen | "Pulled" (the Close dialog's label) | "Taken out" | ReviewQueue.CLOSE_CHOICES | 1 |

### Across the app renames

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Another meaning | docs | "PHONE THRESHOLD" (a comment: the phone layout's width) | "PHONE WIDTH" | Orders | 2 † |
| Panel | help | "queue drawer" | "queue panel" | App.SHORTCUTS | 2 |
| Card ID | CLI | `banchi cards name` | `banchi cards ids` | cmd_cards | 3 |
| Card ID | code | `UnnamedCard` | `NoCardId` | master.UnnamedCard | 6 |
| Lock | code | `SubmissionClaims`, `releaseSubmission`, `ClaimRelease` (the Paid Reader's lock) | `SubmissionLocks`, `releaseSubmissionLock`, `LockRelease` | submissions, server.ts | 24 |
| Lock | screen | "release the claim" | "release the lock" | capture_server | 2 |
| Another meaning | CLI | `banchi archive sweep` (the price-history sweep) | keep: ruling "banchi archive sweep keeps its name" | cmd_pricearchive | 24 |
| Catalog | docs | "`catalogue`" | "catalog" | docs, comments | 553 |
| Finish | docs | "PRINTING" (Normal / Foil, TCGplayer's subTypeName) | "finish" | pricehistory | 3 |

### Term-audit strings

These strings come from the terminology audit. Each one has a row here, or is named under the
dropped paragraph of the clashes table.

| Term | Layer | Name today | New name | Where | Count |
|---|---|---|---|---|---|
| Read | help | "THE ONE THAT COSTS MONEY" (the `identify` command's help) | "Only the paid read costs money." | cli/__main__.py | 1 |
| Read | screen | "Identify it first" (two refusals) | "Match it first" when the card has no SKU, or "Answer it in Review" when Review owes an answer | server/capture_server.py, server/pipeline_routes.py | 2 |
| Match | screen | "Matched N free. N got a second look from the paid read, waiting to be matched." (the run line. The audit wrote "Matched N cards free … waiting to be matched") | open: the audit splits this sentence into two steps and gives no wording | app/src/RunPanel.tsx | 3 |
| Counted as posted | CLI | "pushed" (the emit summary line, `pushed           N copy(ies) across N SKU(s)`) | "wrote the import file" | cli/cmd_emit.py | 2 |
| Card 17 | screen | "A section starts at a card number" (the box hint) | open: the audit gives no wording. Card 17 is the count in the box | app/src/BoxOps.tsx | 1 |
| Photographed | screen | "Cards captured" (the mix pivot label) | "Photographed" | app/src/mixPivot.ts | 5 |
| Captured | screen | "Sold of captured" (the mix pivot label and its help text) | open: the audit gives no wording | app/src/mixPivot.ts, app/src/MixView.tsx | 7 |
| On Hand | screen | "on hand" (the `censusStats` label) | "On Hand" | app/src/BoxOps.tsx | 1 |

### Names with two meanings

Each line names the meanings that share an old name, and how to tell them apart. A meaning that
stays keeps its name.

- `match`: the Free Reader (`identify/match.py`, `cmd_match`, `banchi match`, `/pipeline/match`,
  `MatchState`) moves to free reader names. Then the Match step takes `match`. The route
  `/pipeline/runs/<name>/match` already means the Match step. The price rule `"match"` is At
  Market. The search matcher of D271 (every search uses one matcher) and `difflib.SequenceMatcher`
  stay.
- `matched`: the run manifest's count of the Free Reader's accepted cards, with `matched_here` and
  `matched_keys`, becomes `read_free`. On screen, "Matched" means that a card has a product, and
  it stays.
- `join`: the Match step (`pipeline/join.py`, `cmd_join`, the `"join"` command). `str.join`,
  `os.path.join` and the scanners' `JoinedStr` stay. A call on a string or a path is never the
  Match step.
- `identification`: a read, in most files. In `banchi cards checks` (D239, four stored-data
  checks) it means the identity checks.
- `read`: the new card state `"read"` and `identity_source` `"read"` (a card bound by its read)
  are two fields. Tell them apart by the field name. The `UNREAD_*` reason codes are reads, and
  stay.
- `sweep`: the Free Reader's background (`identify/sweep.py`, `--sweep`, `MATCH_SWEEP`) becomes
  background. `banchi archive sweep` stays.
- `held` and `hold`: each glossary meaning has its own rows.
  The rows are Withheld, Counted as listed, Removed by you, Disputed, Waiting for you, Reserved for
  order and Trimmed. On Hand has its own row too. The promo sets that the Free Reader skips are a
  separate meaning. Plain-English holds stay. A screen area that holds its size keeps the word
  (`useHeld`, D313: nothing on screen moves unless the person moved it). So does a held restart
  (`held_since`).
  Never replace "hold" as a bare word: `threshold` contains it.
- `send`: the listing press becomes Post. The Paid Reader's batch (`to_send`, `RunSend`)
  keeps "send": it is sent to Claude. The `http.server` methods (`send_response`, `send_header`, `send_error`) stay.
- `post` and `posting`: `post` is also an HTTP POST. D243 (a posted price is recorded once)
  already calls a price that reached an Import File a posting, in `cmd_emit`. That is the same
  meaning as Post, so the receipt phase `"posting"` agrees with it.
- `claim`: Claims, a card's set and finish claims (BoxOps, `photos.CLAIM_WIRE_NAMES`), stay. The
  post lock (`send_claims`) and the Paid Reader's lock (`SubmissionClaims`) become Lock. Port-slot
  claims (`scripts/port-slots.py`) and photo reclaim (D89, a sold card's photograph is reclaimed
  on purpose) stay.
- `reading`: Market Price (the `readings` tables, `banchi readings`), Counted (the age of a live
  figure, `readingAgo`), Photo Settings (`DEFAULT_READING`) and a read (`reading_differs`).
- `cutoff` and `cut_off`: only the store's price line becomes Threshold. These are dates and
  stay: reprice's `cut_off`, the Free Reader's `cutoff_day` and the orders backlog's
  `_reconcile_cutoff`. `NAME_MATCH_CUTOFF` (a name-match score) stays. `held_market_cutoff` is
  On Hand's top price.
- `floor`: the Threshold (`clamp_floor`, `below_floor`, the `"floor"` choice) becomes threshold.
  The Free Reader's `FLOOR_MIN` and the design floors (D50, feedback is the product's) stay.
- `THRESHOLD`: `pricing.THRESHOLD` and ReviewQueue's copy go. `movers.THRESHOLD` becomes Move
  Size, and OrdersShipStage's `THRESHOLD` becomes Envelope Limit.
- `stand_down`: Review's Close. An order line's stand-down (D113, a line closes three ways) stays,
  and it owns `CLOSE_REASONS`.
- `closed`: Review's Closed, a sealed box's state `closed` and the camera's closed state on
  Capture. The Review event becomes `review_closed`.
- `variant`: Finish. The kit Button's prop stays. `LogoVariant` is UNDECIDED. `invariant`
  contains the word.
- `order` and `order_key`: `Card.order` and `master.Card`'s `order_key` are the Sort Key. A
  buyer's order stays: `store/orders.order_key`, `ResolvedLine.order` and the Fulfillment screen.
- `sort_key`: today it is the order of a review queue (`queues.sort_key`). It becomes
  `queue_order` first, so that the Sort Key can take the name.
- `slot` and `card_number`: `Place.slot` is Card 17, and becomes `number_in_section`.
  `PickRow.card_number` is the Collector Number. `EMPTY_SLOT`, `REQUEST_SLOTS`, `PHOTO_SLOTS` and
  port slots stay.
- `live`: `RunSummary.live` becomes Running. Copies live on TCGplayer stay, and so does
  `/pipeline/live-check`. `reconcile --live` becomes `count-live`.
- `reconcile`: Compare (`banchi reconcile <run-dir>`, the `"reconcile"` step). `reconcile --live`
  becomes `count-live`. `--phantoms` is Live beyond On Hand. The orders backlog reconcile
  (`/orders/reconcile-backlog`) stays.
- `pushed`: Counted as posted (`Listing.pushed`). `push_to_staged` becomes `post_to_staged`. A
  local `pushed` in ReviewQueue is another word.
- `aside`: Reader failed (`sweep.aside`). Other "set aside" text keeps its plain meaning.
- `listing`: on a card, `listing` is its Product. The `Listing` class (`master.Listing`, a SKU's
  copies) stays.
- `product`: on a card it becomes the Product. On a code card, `product` is the sealed product
  that a stack came out of, and it stays while code cards are dormant.
- `sub_threshold`: the bucket becomes `below_threshold`, and the policy key becomes `flat_price`.
  The key lives in `corpus.Policy` and `prices.json`. The bucket is a value in the pricing payload.
- `free` and `paid`: the engine values `"free"` and `"paid"` are new. `FREE_STEPS` (steps that cost
  nothing) and the money word "paid" stay. Only the `engine` field holds a reader.

### Do not replace inside

These names contain an old word. They are not renames: `identifier`, `identity` and `identity_*`
(Card ID, not a read), `threshold` (contains "hold"), `invariant` (contains "variant").
`threading` and `ThreadingHTTPServer` (contain "reading"), `SequenceMatcher`, `unread` and
`UNREAD_*` are not renames either. Match whole words only (`git grep -w`).

### Rename order

Rules for every rename. They come from the glossary rulings (D331, items 94, 183 and 184) unless
marked pending item 193.

- Every layer is renamed: screen, help, docs, code, wire, stored values and command names. The
  order below governs renames that share a name.
- Stored names rename too. Stored values are rewritten after a backup and an undo exist. Readers
  accept both spellings for old run folders, the events log and sidecars. The events table is
  history, so it is never rewritten. One atomic lane renames stored names and code fields together.
  It runs on the owner's store only at an owner restart, after an owner-run `make backup`. D331
  overrides the add-only migration rule and the lossless rule of D145.
- Route paths are wire, and rename with their fields (pending item 193).
- Old command names refuse and print the new name, with no alias. The command-rename merge comes
  with a planned server restart (pending item 193).
- Every caller reads the store's Threshold, including Review's color bands and Review's parking
  (`routing.route`) (pending item 193).
- "Parked" and "Staged" leave the machine-word list (`scripts/machine-words.json`), amending D196
  and D284 (pending item 193).

Some old names pass to a new meaning. Those renames go in this order, in separate merges:

1. The Free Reader leaves `match` first: its module, `cmd_match`, `banchi match`, `/pipeline/match`
   and the `Match*` wire types. Then the Match step takes `match`: `pipeline/join.py`, `cmd_join`
   and `banchi join`.
2. The manifest's `matched` (the Free Reader's count) becomes `read_free`. Then `joined` becomes
   `matched`.
3. `queues.sort_key` becomes `queue_order`. Then the Sort Key takes `sort_key`.
4. `pricing.THRESHOLD`, `pricing.FLOOR` and ReviewQueue's copy go, and `movers.THRESHOLD`,
   `TRACKING_THRESHOLD` and OrdersShipStage's `THRESHOLD` get their new names. Then the cut-off and
   floor names become threshold, and every threshold left in code is the store's price line.

### Not yet mapped

The tables above hold the names that each term's inventory found, and the names next to them. A
scan for compound names that contain an old word found more.
Some of them are other words that contain the old word, for example `ThreadingHTTPServer`, `isIdentifier` or `useHeld`.
Before a lane renames a name from this list, it adds the name to the tables above as a row. The reviewer checks that row like the others.

| Old word | Names not in a row | Lines | The five largest |
|---|---|---|---|
| send | 142 | 770 | `send_portal`, `sendPosts`, `SENDS_NONE`, `sendSummary`, `_banner_send` |
| identify, identification | 58 | 313 | `isIdentifier`, `IDENTIFY`, `MalformedIdentification`, `identify_images`, `identifications_for` |
| second look | 7 | 22 | `secondLookRows`, `SECOND_LOOK_ENTRY`, `secondLook`, `check_second_look_routing`, `check_second_look_agreement` |
| marqo, haiku | 3 | 20 | `marqo_tip`, `haiku_tip`, `check_haiku_press_never_sends_an_empty_slot` |
| matcher | 13 | 45 | `matcher_read`, `SequenceMatcher`, `_fake_matcher`, `matcherRead`, `matcher_run` |
| sweep | 62 | 252 | `routeSweep`, `sweepEveryRoute`, `engine_sweep`, `EXCLUDED_FROM_SWEEP`, `sweepOn` |
| join | 83 | 322 | `JOINED`, `t3_join_coverage`, `JOINS`, `leave_joined`, `openJoinOptions` |
| cut-off | 16 | 36 | `DID_YOU_MEAN_CUTOFF`, `_reconcile_cutoff`, `cutoff_in_future`, `CutoffPanel`, `check_catalog_claim_rank_and_no_cutoff` |
| stand down | 18 | 64 | `not_stood_down`, `onStandDownOrder`, `_reverse_stand_down`, `standDowns`, `standDownCall` |
| held, hold | 142 | 586 | `holdNow`, `held_out`, `useHeld`, `held_sku`, `photoHeld` |
| reading | 77 | 471 | `live_reading`, `atReading`, `card_reading`, `ThreadingHTTPServer`, `READINGS` |

### Count scopes

A row with a † count, a quoted value, a case-blind phrase or a pattern counts with the command below, run from the repository root. Its output has one line per counted line, so send it to a file and count that file with `wc -l`. Any other row counts with `git grep -h -w` for an identifier or `git grep -h -F` for a phrase, over the same files as the Count column says.

- `metadata_finish` (Finish, stored): `git grep -h -P -e '[\x27"]metadata_finish[\x27"]' -- 'store/*'`
- `"variant"` (Finish, stored): `git grep -h -P -e '["\x27]variant["\x27]' -- 'store/photos.py*' 'identify/sidecar.py*' 'server/capture_server.py*' 'cli/cmd_identify.py*' 'app/src*'`
- `variant` (Finish, file): `git grep -h -P -e '(?<![\w"\x27.])variant\.[A-Za-z_]+|from pipeline import[^\n]*\bvariant\b|pipeline[/]variant\.py' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `LogoVariant`, `LOGO_VARIANTS`, `DEFAULT_VARIANT` (Finish, code): `git grep -h -P -e '\b(?:LogoVariant|LOGO_VARIANTS|DEFAULT_VARIANT)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `chosenVariant`, `setChosenVariant` (Finish, code): `git grep -h -P -e '\b(?:chosenVariant|setChosenVariant)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `identify/` (Read, file): `git grep -h -P -e '\bidentify[/]|from identify\b|import identify\b|\bidentify\.(?:match|matchconst|batch|prompt|images|sidecar|sweep|cost)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"identify"` (Read, wire): `git grep -h -P -e '["\x27]identify["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"Identify"` (Read, screen): `git grep -h -P -e '["\x27]Identify["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"identified"` (Read, stored): `git grep -h -P -e '["\x27]identified["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"Identified"` (Read, screen): `git grep -h -P -e '["\x27]Identified["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"identification_failed"` (Read, stored): `git grep -h -P -e '["\x27]identification_failed["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `identification checks` (Card ID, help): `git grep -h -i -F -e 'identification checks' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `captured, identified, sold, retired` (Read, help): `git grep -h -F -e 'captured, identified, sold, retired' -- 'cli/__main__.py*'`
- `` run directory from `identify` `` (Read, help): `` git grep -h -F -e 'run directory from `identify`' -- 'cli/__main__.py*' ``
- `default: marqo-b, the free stock-photo reader` (Free Reader, help): `git grep -h -F -e 'default: marqo-b, the free stock-photo reader' -- 'cli/__main__.py*'`
- `never_identified`, `not_identified`, `unidentified` (Read, code): `git grep -h -P -e '\b(?:never_identified|not_identified|unidentified)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `reidentify`, `reidentify_stale` (Read, code): `git grep -h -P -e '\breidentify(?:_stale)?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"marqo-b"` (Free Reader, wire): `git grep -h -P -e 'marqo-b(?!-image)' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"marqo-b"` (Free Reader, stored): `git grep -h -P -e 'marqo-b(?!-image)' -- 'store/*' 'cli/*'`
- `matcher` (Free Reader, code): `git grep -h -w -e 'matcher' -- 'identify*' 'cli*' 'server*' 'store*' 'pipeline/selection.py*' 'pipeline/join.py*' 'scripts/capture-gate.py*'`
- `match` (Free Reader, file): `git grep -h -P -e 'identify[/]match\.py|from identify import[^\n]*\bmatch\b|identify\.match\b|(?<![\w"\x27.])match\.(?:status|read|Index|Request|Result|MODEL_\w+|MARGIN_MIN|FLOOR_MIN|HUB_\w+|download_model|build_index|preflight|empty_slot|retires_empty_slot|held_promo_games|progress_path|model_path|index_path|model_ready|recheck_no_photo|unreleased_sets|fetch_bytes|embed|ENGINE)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `sweep` (Free Reader, file): `git grep -h -P -e 'identify[/]sweep\.py|from identify import[^\n]*\bsweep\b|(?<![\w"\x27.])sweep\.(?:settle_inflight|clear_unexplained|aside|tried|remember_tried|EXIT_\w+|QUIET_SECONDS|run|watch|status)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `banchi match` (Free Reader, CLI): `git grep -h -P -e 'banchi match\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `do_pipeline_match`, `do_pipeline_match_sweep`, `do_pipeline_match_sweep_set`, `do_pipeline_match_prepare` (Free Reader, code): `git grep -h -P -e '\bdo_pipeline_match(?:_sweep_set|_sweep|_prepare)?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `getMatchState`, `getMatchSweep`, `setMatchSweep`, `prepareMatch` (Free Reader, code): `git grep -h -P -e '\b(?:getMatchState|getMatchSweep|setMatchSweep|prepareMatch)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `MatchState`, `MatchSweep`, `MatchSweepDetail`, `MatchSweepCard` (Free Reader, wire): `git grep -h -P -e '\bMatch(?:State|Sweep|SweepDetail|SweepCard)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"match_sweep"` (Free Reader, stored): `git grep -h -P -e '["\x27]match_sweep["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `match_sweep_on`, `set_match_sweep` (Free Reader, code): `git grep -h -P -e '\b(?:match_sweep_on|set_match_sweep)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"promo_held"`, `UNREAD_PROMO_HELD` (Free Reader, wire): `git grep -h -P -e 'promo_held|PROMO_HELD' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `matcher_pick`, `MatcherPick` (Free Reader, code): `git grep -h -P -e '\b(?:matcher_pick|MatcherPick)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `reread_matcher`, `rereadMatcher`, `setRereadMatcher` (Free Reader, code): `git grep -h -P -e '\b(?:reread_matcher|rereadMatcher|setRereadMatcher)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `aside` (Reader failed, wire): `git grep -h -w -e 'aside' -- 'identify/sweep.py*' 'server/pipeline_routes.py*' 'app/src/types.ts*' 'app/src/ReviewBand.tsx*' 'app/src/ReviewBandSheet.tsx*' 'cli/cmd_match.py*'`
- `"aside"` (Reader failed, stored): `git grep -h -P -e '["\x27]aside["\x27]' -- 'identify/sweep.py*'`
- `set aside` (Reader failed, screen): `git grep -h -F -e 'set aside' -- 'app/src/ReviewBand.tsx*' 'app/src/ReviewBandSheet.tsx*'`
- `"haiku"` (Paid Reader, wire): `git grep -h -P -e '["\x27]haiku["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"haiku"` (Paid Reader, stored): `git grep -h -P -e '["\x27]haiku["\x27]' -- 'store/*' 'cli/*'`
- `"second_look_unsure"` (Paid Reader, stored): `git grep -h -P -e '["\x27]second_look_unsure["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `second_look_held`, `second_look_main`, `second_look_parked` (Paid Reader, stored): `git grep -h -P -e '\bsecond_look_(?:held|main|parked)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `_second_look_record`, `second_looked`, `_second_look_code`, `second_look_measured`, `second_look_counts`, `_second_look_where` (Paid Reader, code): `git grep -h -P -e '\b_?second_look(?:_record|ed|_code|_measured|_counts|_where)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `second look`, `Second look` (Paid Reader, screen): `git grep -h -P -e '[Ss]econd look(?!up)' -- 'app/src*'`
- `"Not read"` (Paid read batch, screen): `git grep -h -P -e '["\x27]Not\ read["\x27]' -- 'app/src/RunsStage.tsx*'`
- `to_send`, `RunSend` (Paid read batch, code): `git grep -h -P -e '\bto_send\b|\bRunSend\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `store-backed join` (Match, help): `git grep -h -F -e 'store-backed join' -- 'cli/__main__.py*'`
- `join` (Match, file): `git grep -h -P -e 'pipeline[/]join\.py|from pipeline import[^\n]*\bjoin\b|(?<![\w"\x27.)\]])join\.[A-Za-z_]+' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"join"` (Match, wire): `git grep -h -P -e '["\x27]join["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"join"` (Match, stored): `git grep -h -P -e '["\x27]join["\x27]' -- 'store/master.py*' 'server/pipeline_routes.py*'`
- `joined` (Match, stored): `git grep -h -w -e 'joined' -- 'cli/*' 'server/*' 'pipeline/*' 'store/*' 'app/src/*'`
- `join_key`, `JOIN_KEY_STRATEGIES` (Match, code): `git grep -h -P -e '\b(?:join_key|JOIN_KEY_STRATEGIES)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `JoinReport`, `NotJoined`, `not_joined`, `PreJoinFailure`, `GameJoin`, `game_join` (Match, code): `git grep -h -P -e '\b(?:JoinReport|NotJoined|not_joined|PreJoinFailure|GameJoin|game_join)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `str.join`, `os.path.join`, `JoinedStr`, `JoinLiteral`, `CommaJoin` (Match, code): `git grep -h -P -e '\.join\(|\bJoinedStr\b|\bJoinLiteral\b|\bCommaJoin\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `matched` (Matched, stored): `git grep -h -P -e 'manifest\.matched\b|manifest\.get\(["\x27]matched|\[["\x27]matched["\x27]\]|["\x27]matched["\x27]:' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `matched_here`, `matched_keys` (Matched, wire): `git grep -h -P -e '\bmatched_(?:here|keys)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `listing`, `listing_differs` (Product, wire): `git grep -h -P -e '\bcard\.listing\b|\blisting_differs\b|\blistedAsFact\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `MAIN` (To Review, code): `git grep -h -P -e '\bqueues\.MAIN\b|\bMAIN = "review"' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `main queue` (To Review, CLI): `git grep -h -i -F -e 'main queue' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `held for you` (Waiting for you, screen): `git grep -h -i -F -e 'held for you' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `/review/<box>/<index>/stand-down` (Closed, route): `git grep -h -P -e '[/]stand-down' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `STAND_DOWN_REASONS`, `check_stand_down_reason`, `UnknownStandDownReason` (Closed, code): `git grep -h -P -e '\b(?:STAND_DOWN_REASONS|check_stand_down_reason|UnknownStandDownReason)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `standDown`, `undoStandDown`, `StandDownReason`, `StandDownResult`, `onStandDown`, `'stand_down'` (Closed, code): `git grep -h -P -e '\b(?:standDown|undoStandDown|StandDownReason|StandDownResult|onStandDown)\b|\x27stand_down\x27' -- 'app/src*' ':!*Orders*'`
- `Stand down` (Closed, screen): `git grep -h -F -e 'Stand down' -- 'app/src/ReviewQueue.tsx*'`
- `left in place` (Closed, screen): `git grep -h -F -e 'left in place' -- 'app/src*'`
- `deferred` (Skipped, code): `git grep -h -w -e 'deferred' -- 'app/src/ReviewQueue.tsx*'`
- `Cut-off`, `cut-off` (Threshold, screen): `git grep -h -P -e '[Cc]ut-off' -- 'app/src*'`
- `cutoff`, `CUTOFF` (Threshold, code): `git grep -h -P -e '\bcutoff\b|\bCUTOFF\b' -- 'app/src/Pricing.tsx*' 'app/src/standing.ts*' 'app/src/PriceFacts.tsx*' 'app/src/pricingSource.ts*'`
- `cut-off` (Threshold, docs): `git grep -h -P -e '[Cc]ut-off' -- 'docs*' 'CLAUDE.md*' 'README.md*' ':!docs/specs/term-rename.md'`
- `below_floor`, `BELOW_FLOOR`, `REFUSED_BELOW_FLOOR` (Threshold, wire): `git grep -h -P -e '\b(?:below_floor|BELOW_FLOOR|REFUSED_BELOW_FLOOR)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `pricing.THRESHOLD`, `pricing.FLOOR` (Threshold, code): `git grep -h -P -e '\bpricing\.(?:THRESHOLD|FLOOR)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"listable"` (Threshold, wire): `git grep -h -P -e '["\x27]listable["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"under_cut_off"` (Threshold, wire): `git grep -h -P -e '["\x27]under_cut_off["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"sub_threshold"` (Threshold, wire): `git grep -h -P -e 'bucket[^\n]*[\x27"]sub_threshold[\x27"]|[\x27"]sub_threshold[\x27"][^\n]*bucket' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `--listed-only`, `listed_only` (Threshold, CLI): `git grep -h -P -e 'listed-only|listed_only' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `sub_threshold` (Flat Price, stored): `git grep -h -P -e 'policy[^\n]*sub_threshold|\bDEFAULT_SUB_THRESHOLD\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"floor"` (Flat Price, stored): `git grep -h -P -e '["\x27]floor["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"match"` (At Market, stored): `git grep -h -P -e '["\x27]match["\x27]' -- 'pipeline/pricing.py*' 'pipeline/corpus.py*' 'pipeline/decisions.py*' 'cli/cmd_join.py*' 'app/src/Pricing.tsx*'`
- `movers.THRESHOLD` (Move Size, code): `git grep -h -P -e '\bTHRESHOLD\b' -- 'pipeline/movers.py*'`
- `THRESHOLD` (Envelope Limit, code): `git grep -h -w -e 'THRESHOLD' -- 'app/src/OrdersShipStage.tsx*'`
- `THRESHOLD` (Threshold, code): `git grep -h -w -e 'THRESHOLD' -- 'app/src/ReviewQueue.tsx*'`
- `PHONE THRESHOLD` (Another meaning, docs): `git grep -h -F -e 'PHONE THRESHOLD' -- 'app/src/Orders.tsx*'`
- `value_at_threshold`, `VALUE_AT_THRESHOLD` (Envelope Limit, wire): `git grep -h -P -e '\b(?:value_at_threshold|VALUE_AT_THRESHOLD)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `readings`, `readings_sources` (Market Price, stored): `git grep -h -P -e '\breadings(?:_sources)?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `the cached market-reading table` (Market Price, help): `git grep -h -F -e 'the cached market-reading table' -- 'cli/__main__.py*'`
- `cmd_readings`, `readings` (Market Price, file): `git grep -h -P -e '\bcmd_readings\b|pipeline[/]readings\.py|from pipeline import[^\n]*\breadings\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `_readings`, `readings_for_rows`, `readings_walk` (Market Price, code): `git grep -h -P -e '\b(?:_readings|readings_for_rows|readings_walk)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `held back` (Withheld, screen): `git grep -h -i -F -e 'held back' -- 'app/src/Pricing.tsx*' 'app/src/Gallery.tsx*' 'app/src/standing.ts*'`
- `--held` (Withheld, CLI): `git grep -h -P -e '--held(?![\w-])' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `list every card held back` (Withheld, help): `git grep -h -F -e 'list every card held back' -- 'cli/__main__.py*'`
- `HOLD_SHORT`, `heldReason`, `filterHeld`, `setFilterHeld` (Withheld, code): `git grep -h -P -e '\b(?:HOLD_SHORT|heldReason|filterHeld|setFilterHeld)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `is_hold`, `hold_lost`, `_hold_before` (Withheld, code): `git grep -h -P -e '\b(?:is_hold|hold_lost|_hold_before)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `holdFor`, `setHoldFor`, `holdButtons` (Withheld, code): `git grep -h -P -e '\b(?:holdFor|setHoldFor|holdButtons)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `held` (Withheld, wire): `git grep -h -P -e 'progress\.held\b|\bheld:|[\x27"]held[\x27"]' -- 'app/src/Pricing.tsx*' 'app/src/types.ts*' 'app/tests/pricing.spec.ts*' 'app/tests/pricing-markdown.spec.ts*'`
- `"unlisted"` (Withheld, stored): `git grep -h -P -e '["\x27]unlisted["\x27]' -- 'app/src*' 'pipeline*' 'server*'`
- `holdings`, `held_market_cutoff`, `build_holdings_report` (On Hand, code): `git grep -h -P -e '\bholdings\b|\bheld_market_cutoff\b|\bbuild_holdings_report\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `/pipeline/send`, `/pipeline/sends` (Post, route): `git grep -h -P -e '[/]pipeline[/]sends?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `/pipeline/markdowns/<stamp>/send` (Post, route): `git grep -h -P -e 'markdowns[/][^\n]*[/]send\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `do_send`, `do_sends` (Post, code): `git grep -h -P -e '\bdo_sends?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `sends_dir`, `SENDS_DIR` (Post, code): `git grep -h -P -e '\b(?:sends_dir|SENDS_DIR)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `read just before this send` (Post, help): `git grep -h -F -e 'read just before this send' -- 'cli/__main__.py*'`
- `"sending"` (Post, stored): `git grep -h -P -e '["\x27]sending["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"send"` (Post, stored): `git grep -h -P -e '["\x27]send["\x27]' -- 'server/send_routes.py*' 'app/src/SendCard.tsx*' 'app/src/types.ts*' 'app/src/standing.ts*'`
- `sendCopies`, `sendsStatus`, `takeBackSend`, `dismissSendWarning`, `sendFileUrl`, `sendMarkdown` (Post, code): `git grep -h -P -e '\b(?:sendCopies|sendsStatus|takeBackSend|dismissSendWarning|sendFileUrl|sendMarkdown)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `SendSummary`, `SendsStatus`, `SendTrim` (Post, wire): `git grep -h -P -e '\b(?:SendSummary|SendsStatus|SendTrim)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `refresh_before_send`, `send_in_progress`, `send_unknown`, `EmptySend`, `MAX_SEND_QUANTITY`, `sendAnyway`, `lastSend` (Post, code): `git grep -h -P -e '\b(?:refresh_before_send|send_in_progress|send_unknown|EmptySend|MAX_SEND_QUANTITY|sendAnyway|lastSend)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Send`, `Sending` (Post, screen): `git grep -h -P -e '\bSend(?:ing)?\b' -- 'app/src/SendCard.tsx*' 'app/src/RunsStage.tsx*' 'app/src/Pricing.tsx*' 'app/src/standing.ts*' 'app/src/RunPanel.tsx*' 'app/src/LiveReconcile.tsx*'`
- `send_response`, `send_header`, `send_error`, `end_headers` (Post, code): `git grep -h -P -e '\bsend_(?:response|header|error)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Nothing to send` (Post, screen): `git grep -h -F -e 'Nothing to send' -- 'app/src*'`
- `SendClaim`, `SendClaims`, `SendClaimRefused` (Lock, code): `git grep -h -P -e '\bSendClaim(?:s|Refused)?\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `UnreadableClaim`, `releaseUnreadableClaim`, `restoreUnreadableClaim` (Lock, code): `git grep -h -P -e '\b(?:UnreadableClaim|releaseUnreadableClaim|restoreUnreadableClaim)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `pushed` (Counted as posted, stored): `git grep -h -w -e 'pushed' -- 'store*' 'server*' 'cli*' 'pipeline*' 'app/src*'`
- `"Written"` (Waiting to compare, screen): `git grep -h -P -e '["\x27]Written["\x27]' -- 'app/src/RunsStage.tsx*'`
- `still_held` (Counted as listed, stored): `git grep -h -w -e 'still_held' -- 'server/capture_server.py*'`
- `/pipeline/held/<sku>/unhold`, `/pipeline/held/<sku>/hold` (Removed by you, route): `git grep -h -P -e '[/]pipeline[/]held[/]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `do_unhold`, `do_rehold`, `_hold_removed`, `unholdCopies`, `reholdCopies` (Removed by you, code): `git grep -h -P -e '\b(?:do_unhold|do_rehold|_hold_removed|unholdCopies|reholdCopies)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Unhold` (Removed by you, screen): `git grep -h -w -e 'Unhold' -- 'app/src*'`
- `live` (Running, wire): `git grep -h -P -e 'live: boolean|\brun\.live\b|\bsummary\.live\b|\bdetail\.live\b' -- 'app/src*' 'server/pipeline_routes.py*'`
- `readingAgo`, `readingBound`, `readingDays`, `readingExact`, `ReadingAge`, `STALE_READING_DAYS`, `staleReading` (Counted, code): `git grep -h -P -e '\b(?:readingAgo|readingBound|readingDays|readingExact|ReadingAge|STALE_READING_DAYS|staleReading)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `read {ago}`, `not read yet` (Counted, screen): `` git grep -h -P -e '\x27not read yet\x27|`read \$\{ago\}`' -- 'app/src/CardLocations.tsx*' ``
- `banchi reconcile <run-dir>` (Compare, CLI): `git grep -h -P -e 'banchi reconcile(?! --live| --phantoms)' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `"reconcile"` (Compare, wire): `git grep -h -P -e '["\x27]reconcile["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md' ':!*rders*'`
- `slot` (Card 17, wire): `git grep -h -P -e '\.slot\b|\bslot:|["\x27]slot["\x27]' -- 'app/src*' 'pipeline/join.py*' 'server/capture_server.py*'`
- `ord` (Sort Key, stored): `git grep -h -P -e '["\x27]ord["\x27]|\bord REAL\b' -- 'store*'`
- `order` (Sort Key, wire): `git grep -h -P -e '\bcard\.order\b|\bCard\.order\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md' ':!*Fulfillment*'`
- `order_key` (Sort Key, code): `git grep -h -P -e '(card|c|\])\.order_key\b|def order_key\(self\)' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `In stock` (On Hand, screen): `git grep -h -F -e 'In stock' -- 'app/src*'`
- `"pulled"` (Taken out, stored): `git grep -h -P -e '["\x27]pulled["\x27]' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Removed` (Taken out, screen): `git grep -h -P -e 'label: \x27Removed\x27' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Pulled` (Taken out, screen): `git grep -h -P -e 'label: \x27Pulled\x27' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `SubmissionClaims`, `releaseSubmission`, `ClaimRelease` (Lock, code): `git grep -h -P -e '\b(?:SubmissionClaims|releaseSubmission|ClaimRelease)\b' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `release the claim` (Lock, screen): `git grep -h -i -F -e 'release the claim' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `catalogue` (Catalog, docs): `git grep -h -i -F -e 'catalogue' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `PRINTING` (Finish, docs): `git grep -h -P -e 'is the PRINTING' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `THE ONE THAT COSTS MONEY` (Read, help): `git grep -h -F -e 'THE ONE THAT COSTS MONEY' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Identify it first` (Read, screen): `git grep -h -F -e 'Identify it first' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `waiting to be matched` (Match, screen): `git grep -h -F -e 'waiting to be matched' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `pushed           ` (Counted as posted, CLI): `git grep -h -F -e 'pushed           ' -- cli/cmd_emit.py`
- `A section starts at a card number` (Card 17, screen): `git grep -h -F -e 'A section starts at a card number' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Cards captured` (Photographed, screen): `git grep -h -F -e 'Cards captured' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `Sold of captured` (Captured, screen): `git grep -h -F -e 'Sold of captured' -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
- `label: 'on hand'` (On Hand, screen): `git grep -h -F -e "label: 'on hand'" -- . ':!fixtures' ':!vendor' ':!demo-assets' ':!GLOSSARY.md' ':!docs/specs/term-rename.md'`
