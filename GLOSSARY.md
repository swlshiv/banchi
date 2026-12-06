# Glossary

One word per meaning, in every layer: screen, help text, docs, code, wire, store and command
line. A word not here keeps its plain English meaning. TCGplayer's own column, file and button
names stay as TCGplayer spells them.

The terms are grouped by stage of work, in order: capture, read, match to product,
price, post to TCGplayer, sell and ship, and boxes. Words that every stage uses come last.

Each row's Home names the decision that rules the word. Where that decision is not merged yet,
Home cites `glossary-rulings`. A row marked Ruled is an owner ruling. Every other row waits for
pending item 193, the owner's waiting-page item that reviews each row one by one. Pending item
95, also on the owner's page, is the open choice of new words for Box and Run. "(new)" marks a
word the rework proposed. "(fixed)" marks a word that keeps the owner's word, with its meaning
corrected to match the code.

Ids in this file, glossed at their first use:
D2 identification is Haiku vision, end to end. D3 variants resolve by a fixed ladder.
D9 the cut-off is also the price floor. D10 inventory positions and sections.
D15 the catalog is vendored, not fetched. D20 a box is an object with a name.
D23 a rarity claim catches misreads. D26 retired is a terminal card state.
D34 a box releases only its own copies. D35 an unreadable number falls back to the name.
D37 a stand-down writes nothing. D50 feedback belongs to the product.
D56 a run names its drawer at read time. D83 moved is a third way a card leaves.
D86 one pricing file for the store. D90 the resolver is asked what is owed.
D115 the reading is the export plus sales. D145 a box's bid is a hidden identity.
D166 the export belongs to the game. D174 a paid press claims its cards atomically.
D189 the market reading is a table. D196 no screen text names a mechanism.
D214 sales show gross, never profit. D259 boxes show names only.
D260 card numbers count within a section. D271 every search uses one matcher.
D273 one press posts listings live. D284 three text checks replace a ceiling.
D294 each card carries a fraction order key. D321 runs join themselves.

The Not column lists retired phrases and identifiers, matched without case, one name per
comma-separated item. Never list bare words. Bare words like "read", "live" or "pushed" are
correct in their own meaning, so a check must never refuse them. NOT MECHANIZED: no
`make docs-audit` row reads this column yet. A machine would have to read the Not column of
every row below. It would refuse each phrase in screen strings, help text, docs and code, outside
this file.

## Terms

| Term | Meaning | Home | Not |
|---|---|---|---|
| Captured | A card state: photographed, and no reader has answered for it yet. Its name shows as Not read yet. The card leaves this state when its read is recorded. Not to be confused with Photographed. (fixed) Pending item 193. | glossary-rulings | `Cards captured`, `Sold of captured` |
| Photographed | The lifetime count of cards photographed. Not to be confused with Captured. Pending item 193. | glossary-rulings | — |
| Stopped | A fault halt. The screen says "Captures stopped". Its button reads "Start captures again" in the draft. That button text replaces "Resume captures" and is pending item 193. Not to be confused with Paused. Ruled. | glossary-rulings | `Captures are paused` |
| Paused | The motion trigger, turned off by you. The screen says "Pause motion (Space)" and "Resume motion (Space)". Resume motion does not clear a Stopped halt (owner ruling on waiting-page item 197). Not to be confused with Stopped. Ruled. | glossary-rulings | — |
| Photos Folder | `photos/`, where card photos live. Pending item 193. | glossary-rulings | — |
| Legacy Captures | `captures/cards/`, the old photo folder. Not to be confused with Photos Folder. Pending item 193. | glossary-rulings | — |
| Claims | Your labels on a card: game, set hint, finish, rarity and a note. Only the owner's own labels, not a lock and not a listing count. Not to be confused with Lock. Ruled. | glossary-rulings | `Set claims` |
| Finish | Normal, holo or reverse holo for Pokemon. Normal or foil for Riftbound and One Piece. A misc card has none. "Variant" retires: the kit Button's variant prop is a style and keeps its name. Not to be confused with Rarity or Printing. (fixed) Pending item 193. | D3 | — |
| Rarity | The printed rarity, such as hyper rare. As a claim, it catches a misread (D23). Not to be confused with Finish. Pending item 193. | D23 | — |
| Read | The step that looks at each photo and says which card it shows: its name, collector number and set. A read is one reader's answer for one photo, and the word has no other meaning. The Free Reader reads first. The Paid Reader reads the cards it does not accept. Only the Paid Reader costs money. A run then matches by itself (D321). It replaces Identify and Identified, which retire as screen words. Not to be confused with Match, Counted, Market Price or Photo Settings. Pending item 193. | D321 | `only step that spends money`, `Identify it first` |
| Not read yet | A Captured card: no reader has answered for it. Its name shows in muted italic. Pending item 193. | glossary-rulings | `Not Looked at Yet` |
| Free Reader | The image reader on this Mac. It compares a photo with TCGplayer's Stock Photos and reports the closest card. It costs nothing, and it cannot tell foil from normal. Switch: "Free read in background". Setup press: "Set up Free Reader". Its tooltip says "Marqo-B". Not to be confused with Paid Reader. Pending item 193. | glossary-rulings | `Background Match`, `Prepare matching`, `Refresh stock photos`, `Match to stock photos`, `Rig switch`, `Matched Free`, `Matching now` |
| Accepted | The Free Reader is sure of a card: its best Stock Photo beats the next one by the accept margin and clears the score floor (match.MARGIN_MIN, match.FLOOR_MIN). Only an accepted card gets a free read. Not to be confused with Threshold or Matched. Pending item 193. | D2 | `accuracy threshold` |
| Free read | One read from the Free Reader for one photo. Not to be confused with Paid read. Pending item 193. | glossary-rulings | — |
| Paid read | One read from the Paid Reader for one photo. Not to be confused with Free read. Pending item 193. | glossary-rulings | — |
| Paid Reader | Claude, which reads photos in a paid batch. It reads the cards the Free Reader does not accept, and it also reports the finish. Its tooltip says "Claude Haiku", with no version. Not to be confused with Free Reader. Pending item 193. | D2 | `Paid Look`, `second look`, `Read from the photo`, `Claude Haiku 4.5` |
| Paid read batch | One batch of paid reads sent to Claude. Its pill while out says "Paid read out". Not to be confused with Post. Pending item 193. | glossary-rulings | `Nothing in this send was paid` |
| Waiting for a paid read | A Captured card the Free Reader tried and did not accept. The next Read press gives it to the Paid Reader. Not to be confused with Reader failed or Waiting for you. (new) Pending item 193. | glossary-rulings | — |
| Reader failed | The Free Reader crashed on this card's photo. The card leaves the background queue until the photo is taken again or the model changes. A Read press can still read it. Not to be confused with Waiting for a paid read. Ruled. | glossary-rulings | — |
| Photo Settings | The crop and size of each photo the Paid Reader gets. Not to be confused with Read. Pending item 193. | glossary-rulings | — |
| Stock Photo | TCGplayer's product image. Always says "stock". Not to be confused with Card photo. Pending item 193. | glossary-rulings | — |
| Match | The step that finds the SKU for each read card in the Product List, by its collector number. The key is per game (D166). Product Name is only a last resort (D35). A run matches by itself when its read ends. It is free. Button: "Match again". Not to be confused with Read, At Market or search. Pending item 193. | D35, D166 | `Join again`, `Join with an export`, `Match the store` |
| Matched | A card with a SKU. Its name shows in normal ink. Not to be confused with Read, not matched. Pending item 193. | glossary-rulings | — |
| Read, not matched | A card with a read and no SKU. Its name shows in the warning color. The reason, such as "Set not downloaded", shows on hover over the row. Not to be confused with Not read yet or Disputed. Pending item 193. | glossary-rulings | — |
| Not matched yet | A card with no SKU: not read yet, or read and not matched. Not to be confused with Disputed. (fixed) Pending item 193. | glossary-rulings | — |
| Disputed | A card whose read (name or collector number) disagrees with its SKU. A card whose SKU is disputed keeps its read as its identity (stored identity_source read). Not to be confused with Not matched yet. Pending item 193. | glossary-rulings | — |
| SKU | TCGplayer's id for one Product in one condition and finish: the TCGplayer Id column. A matched card carries one. Not to be confused with Product or Key. (new) Pending item 193. | glossary-rulings | — |
| Product | One TCGplayer catalog card: name, set and number. A card's SKU belongs to one Product. Not to be confused with Live or Printing. Pending item 193. | glossary-rulings | `Listed as` |
| Product List | The game's Filtered CSV from TCGplayer. Match reads it, and it carries the Market Price (D166). Not to be confused with Live Listings File or Staged File. Pending item 193. | D166 | — |
| Collector Number | The number printed on the card. Not to be confused with Card 17 or Key. Pending item 193. | glossary-rulings | — |
| Printing | A card's appearance in one set. Not to be confused with Product (TCGplayer's catalog entry for it), or with TCGplayer's own "Printing" field, which is Finish. Pending item 193. | glossary-rulings | — |
| Review | The screen, and both of its piles. Not to be confused with To Review. Pending item 193. | glossary-rulings | — |
| To Review | Review's main pile: cards that owe an answer. Not to be confused with Parked. Pending item 193. | glossary-rulings | `main queue` |
| Parked | Review's low-value pile: cards whose cheapest possible SKU is under the Threshold. You owe them no answer. Bulk Lots is their exit (D9). Not to be confused with To Review. (fixed) Pending item 193. | D9 | — |
| Waiting for you | A Review card that needs your answer. A paid read waits here when it names a different printing from the Free Reader's pick, or is not sure. Not to be confused with Withheld or Waiting for a paid read. Pending item 193. | glossary-rulings | `held for you`, `held for review` |
| Answered | You picked a card's SKU from the candidates Review offered. The card is matched to it. Not to be confused with Closed or Skipped. Pending item 193. | glossary-rulings | — |
| Closed | You ended a Review question without an answer. A reason line says whether the card was kept or retired. Kept: it stays as it was, for one of three reasons (Wasted position, Cannot settle it, or Not listing it). D37 says a stand-down writes nothing. Retired: it leaves its box. Can be undone. Not to be confused with Answered, Skipped, Retired, or the camera's "Closed" on Capture. Pending item 193. | D37 | `Stand down`, `stood down`, `left in place` |
| Skipped | A Review card you put off with S. It comes back in this sitting. Not to be confused with Closed. Pending item 193. | glossary-rulings | — |
| Threshold | The store's one price line (policy.threshold). A card whose Market Price is at or above it is priced by the Price Rule. A card under it goes out at the Flat Price. No rule or price change may set a price under it (D9). Not to be confused with Envelope Limit, Move Size or Accepted. (fixed) Pending item 193. | D9 | `the cut-off`, `cut-off price`, `Cut-off changed`, `Cut-off for this run`, `price floor`, `labor bar`, `import-listed.csv`, `import-subthreshold.csv` |
| Flat Price | The one price every card under the Threshold goes out at (policy.sub_threshold). By default it is the Threshold. Not to be confused with Threshold or Market Price. (new) Pending item 193. | D9 | — |
| Price Rule | How the store prices a card at or above the Threshold: At Market, or a percent under or over the Market Price or TCG Low. Not to be confused with Price change. (new) Ruled. | glossary-rulings | — |
| At Market | The Price Rule that lists at the Market Price (stored rule match). Not to be confused with Match. Pending item 193. | glossary-rulings | `Match market` |
| Market Price | TCGplayer's Market Price for a SKU, as last downloaded (D189). Not to be confused with Read or Counted. Pending item 193. | D189 | — |
| Move Size | The price change that makes a Product a mover (movers.THRESHOLD). Not to be confused with Threshold. Pending item 193. | glossary-rulings | — |
| Withheld | A SKU you chose to keep out of every Post, on Pricing, with a reason: bullish, keeping it, or a later batch. Not to be confused with Trimmed, Reserved for order, Disputed, Counted as listed or Removed by you. Pending item 193. | glossary-rulings | `held back` |
| Price Book | `prices.json`, the store's one pricing answer (D86). Not to be confused with Run Price Table. Pending item 193. | D86 | `no prices file yet` |
| Run Price Table | A run's `pricing.json`. Not to be confused with Price Book. Pending item 193. | glossary-rulings | — |
| Post | The one press that puts copies up for sale on TCGplayer. It reads what is live, trims, uploads the Import File and makes it live (D273). It may also carry price changes for cards already live. Button: "Post 3 copies and 2 price changes". The warning's "Post Anyway" replaces "Send Anyway". "Nothing to post" replaces "Nothing to send", and "Price and post" replaces "Price and send". Not to be confused with Paid read batch or Price change. Pending item 193. | D273 | `Price and send`, `Send Anyway`, `Nothing to send`, `listed-only` |
| Price change | A row that changes the price of a card already live, and adds no copy. The Live tab's Post carries only these. Not to be confused with Post or Price Rule. Pending item 193. | glossary-rulings | — |
| Trimmed | Copies a Post left out because TCGplayer already had them: "Trimmed: TCGplayer already had them". Not to be confused with Withheld or Removed by you. Pending item 193. | glossary-rulings | — |
| Counted as posted | A copy the store wrote into an Import File, by a Post or a download. It may not be on TCGplayer yet. Not to be confused with Live or Not found yet. Pending item 193. | glossary-rulings | — |
| Counted as listed | A box's copies the store counts as listed: posted, staged or live. Button: "Stop counting as listed". It changes nothing at TCGplayer (D34). Not to be confused with Live. Ruled. | D34 | `Listing-held`, `Release the listing hold` |
| Not found yet | Copies counted as posted that no check has found live at TCGplayer. Button: "Take them back": the copies go back on the list for the next Post. Not to be confused with Counted as posted or Removed by you. (new) Pending item 193. | glossary-rulings | — |
| Removed by you | Copies a check saw live that later left TCGplayer with no sale and no open order: you took them down by hand. No Post includes them until you press "Take them back". Its own Undo reverses it (D273, its hand-removal rule). Not to be confused with Withheld, Not found yet or Taken out. (new) Pending item 193. | D273 | — |
| Live | Copies on sale at TCGplayer now: the last Live Listings File's figure, less the copies sold here since (D115). Not to be confused with Running or Counted as posted. Pending item 193. | D115 | — |
| Counted | When the store last wrote a SKU's live figure: "counted 3 days ago", or "Not counted yet". Not to be confused with Read or Market Price. Pending item 193. | glossary-rulings | — |
| Check what is live | The store against the Live Listings File. Writes the live figures. Button: "Update store counts". Not to be confused with Compare. Pending item 193. | glossary-rulings | `Store reconciled` |
| Compare | A run's Import File against the Staged File. Read-only. Not to be confused with Check what is live. Pending item 193. | glossary-rulings | — |
| Waiting to compare | A run whose Import File is written and not yet compared with the Staged File. Not to be confused with Not found yet. Pending item 193. | glossary-rulings | — |
| Live beyond On Hand | Products live on TCGplayer beyond the copies On Hand. Not to be confused with Removed by you. Pending item 193. | glossary-rulings | — |
| Import File | The file a run writes for TCGplayer's import. Not to be confused with Product List. Pending item 193. | glossary-rulings | — |
| Staged File | TCGplayer's Export From Staged file. Not to be confused with Import File. Pending item 193. | glossary-rulings | — |
| Live Listings File | TCGplayer's My Pricing export: what is live now. Not to be confused with Product List. Pending item 193. | glossary-rulings | — |
| Order | A buyer's order. Not to be confused with Sort Key. Pending item 193. | glossary-rulings | — |
| Sold | A buyer bought it, as the order ledger records. Home's sold link must show this count and open Sales. Not to be confused with Sold on Banchi. (fixed) Pending item 193. | glossary-rulings | — |
| Sold on Banchi | The store's own sold flag on a card. It can lag a sale or be set by hand. Not to be confused with Sold. Pending item 193. | glossary-rulings | — |
| Sales | The order ledger, and its screen. Gross only (D214). Not to be confused with Sold on Banchi. Pending item 193. | D214 | — |
| Pull | An order pick, which sells the copy (D90). Not to be confused with Taken out. Pending item 193. | D90 | — |
| Reserved for order | A copy set aside for a buyer's order. Not to be confused with Withheld. Pending item 193. | glossary-rulings | `Held for order` |
| Shipping File | TCGplayer's shipping export of open orders. Not to be confused with Product List. Pending item 193. | glossary-rulings | — |
| Envelope Limit | The order value at or above which TCGplayer requires tracking (shipping.TRACKING_THRESHOLD). Not to be confused with Threshold. (fixed) Pending item 193. | glossary-rulings | — |
| Box | A container of cards, shown and addressed by its unique name (D20, D259). Not to be confused with Panel. Pending item 95. | D20, D259 | `Pick the drawer`, `Fewest drawers` |
| Box Number | A box's number inside the store (--box N). It is the lowest free number, so a deleted box's number is used again. Never shown. Not to be confused with Box ID or Card 17. Pending item 193. | glossary-rulings | — |
| Box ID | A box's never-reused id (bid, --bid N). Runs and buried cards point to it. Never shown (D145). Not to be confused with Box Number. Pending item 193. | D145 | — |
| Run | One pipeline run: one run folder that reads, matches and posts a set of cards. A run folder is an immutable input (D56). Not to be confused with Box. Pending item 95. | D56 | — |
| Section | A stretch of cards in a box, started by a divider. You put a divider in with S on Capture (D10). Not to be confused with Box or Card 17. (new) Pending item 193. | D10 | — |
| Card 17 | A card's count within its section. Card 1 is at the far back, and the count starts again at each divider. When a card ahead of it leaves, the count closes up (D260). Not to be confused with Collector Number or Key. (fixed) Pending item 193. | D260 | `slot numbers are not the truth` |
| Key | A card's stored place in the store, which never moves. Never shown: it stays on the wire and in the route path (D259). Not to be confused with Card 17 or SKU. (fixed) Pending item 193. | D259 | — |
| Sort Key | A card's place in its box's order (Card.order, a fraction). Placing or moving a card changes it. The Key stays (D294). Not to be confused with Order or Key. Pending item 193. | D294 | — |
| Map | The view of boxes. Pending item 193. | glossary-rulings | `on the Shelf`, `Deleted boxes shelf` |
| Deleted Boxes | Boxes deleted and kept for a way back. Not to be confused with Map. Pending item 193. | glossary-rulings | — |
| On Hand | Copies in boxes now. Bare "stock" is never used, and the label is never "Stored" (.claude/rules/app.md, rule One count, one name). Not to be confused with Photographed or Live. Ruled. | glossary-rulings | `In stock`, `On Your Shelf` |
| Retired | A card that left its box without a sale: Taken out, Damaged, Lost or Given away. Its record stays (D26). Not to be confused with Closed, Sold or Moved. (new) Pending item 193. | D26 | — |
| Taken out | The retire reason for a card taken out of its box by hand (stored pulled). Not to be confused with Pull. (fixed) Pending item 193. | glossary-rulings | — |
| Moved | A card that went to another box. Its old place keeps a record (D83). Not to be confused with Retired. (new) Pending item 193. | D83 | — |
| Name | The printed card name. Not to be confused with Card ID. Pending item 193. | glossary-rulings | — |
| Card ID | A card's stable id (cid). Not to be confused with Name, Key or SKU. Pending item 193. | glossary-rulings | — |
| Lock | What a Read press or a Post puts on the cards it covers while it runs, so a second press cannot pay for or post them twice (D174). "Lock" means the hold. Not to be confused with Claims. Ruled. | D174 | `release the claim` |
| Running | A process that is running. Not to be confused with Live. Pending item 193. | glossary-rulings | — |
| Panel | A slide-out part of the screen, the phone's included. Not to be confused with Box. Pending item 193. | glossary-rulings | `queue drawer` |
| Catalog | One spelling: the American "catalog", in every layer. Pending item 193. | glossary-rulings | `catalogue` |
| Card Data | The vendored Pokemon card data (D15). Not to be confused with Product List. Pending item 193. | D15 | — |
| Image Mirror | The local copy of the Card Data's card images, filled by hand (make catalog-mirror). The read-accuracy test (T1) reads it. Not to be confused with Stock Photo. Pending item 193. | glossary-rulings | — |

## Words that keep another meaning

These words also name something else, and that use stays:

- `variant`: the kit Button's `variant` prop (a style), and TCGplayer's own `variant` field in
  `fixtures/` (fixtures are never modified).
- "sweep": `banchi archive sweep`, the price-history sweep.
- "matcher": the search matcher of D271 (every search uses one matcher).
- (**new**) "floor": the design floors (D50) and the Free Reader's score floor. The price floor
  is the Threshold.
- (**new**) "Product": the code-card claim for the sealed product a stack came out of. Code
  cards are out of scope while dormant.

## Rulings

Ruled rows are marked Ruled in Meaning: Counted as listed, Claims, Lock, Price Rule, Reader
failed, Paused, Stopped and On Hand. Their Home is `glossary-rulings` until that record lands.
The button text in Stopped stays pending item 193.

- **Read, then Match.** Identify retires as a screen word. `banchi identify` and the stored
  state `identified` are renamed in a later phase. A read is one reader's answer for one photo.
- **The two readers are the Free Reader and the Paid Reader.** Their tooltips say "Marqo-B" and
  "Claude Haiku", with no version.
- **Resolved** (`resolved_by_you`) is a Review card a person ended, Answered or Closed.
- **A withheld record with no reason** stores reason `none_given`.
- **Check What Is Live runs `banchi count-live`** (route `/pipeline/count-live`), beside the Update Store Counts button.
- **The Paid Reader's prompt is renamed with no re-measure.** T1 (the read-accuracy test) re-pins its fingerprint. Its banked score is marked as measured on the old wording.
- **Withheld is the word for a SKU you keep out.** No meaning of "held" remains in this file.
- **Review ends a question as Answered, Closed or Skipped.** A closed card's reason line says
  whether it was kept or retired.
- **Post replaces Send everywhere** for the listing press: screen, help, docs, command flags,
  routes and stored names.
- **Every layer is renamed, in phases:** screen, help, docs, code, wire, stored values and
  command names.
- **"Variant" retires.** Finish is normal, holo or reverse holo for Pokemon, and normal or foil
  for Riftbound and One Piece. Rarity is hyper rare and the like.
- **"Parked" and "Staged" leave the machine-word list** (`scripts/machine-words.json`),
  amending D196 and D284 (three text checks).
- **Stored values are rewritten.** A backup and an undo are built before the first rewriting
  upgrade step. Readers accept both spellings for old run folders, the events log and sidecars.
- **Code `join` becomes `match`**, after the Free Reader leaves the name `match`.
- **Threshold is the one price-line word.** Cut-off retires. (**new**) Code names that say threshold
  for another line rename with the code: `movers.THRESHOLD` (Move Size) and
  `shipping.TRACKING_THRESHOLD` (Envelope Limit).
- **One Threshold, no labor bar.** The fixed $0.40 constants and the below-bar warning go.
  Every caller reads the store's Threshold, and Review's color bands follow it. (**new**)
  Review's parking (`routing.route`) is one such caller. D9 is rewritten in place.
- **Split files are `import-above-threshold.csv` and `import-below-threshold.csv`.** The flag
  `--listed-only` becomes `--above-threshold-only`.
  `banchi archive sweep` keeps its name: it is the only sweep once the Free Reader's loop is renamed.
- **Match state shows as text color, never a pill.** Matched names use normal ink. Read but not
  matched uses the warning color. Not read yet uses muted italic. The reason (for example
  "Set not downloaded") shows only on hover over the row.
- **Named things take Title Case**: Product List, Staged File, Box ID. In these tables that means
  files, images, folders, data sets, screens, Review's piles, the Free Reader, ids and named
  settings. Card states, acts and button text keep sentence case. That boundary is **new**.
- **Route paths are wire**, and rename with their fields.
- **The kit Button's `variant` prop stays**: it is a style, not a card.
- **Code cards are out of scope** while the feature is dormant.
- **Old command names refuse and print the new name.** No alias. The command-rename merge
  comes with a planned server restart.
