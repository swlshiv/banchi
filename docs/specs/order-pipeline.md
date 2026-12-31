# The order pipeline — steps 8 to 14

Where a fact came from somewhere this file could not check, section 6 says so. That split is
the point of the file. A number here is either a property of committed code and fixtures, or it
is marked as unmeasured.

**It is not `docs/specs/order-flow.md`.** That file covers search, boxes and the sell path.
There the owner already knows which card they sold. This one is an order that arrives from outside. It covers
four things. How the order gets in. How it becomes a walk to a drawer. How it leaves. How the
tracking number gets back. The two files touch at one function, `do_mark_sold`.

---

## STATUS

A row says `built` only where a human can reach the thing from a screen. That is `CLAUDE.md`'s
rule. `make design-check` is the only check in this repo that can see reachability.

| step | state |
|---|---|
| 8 order in | **built, two ways, reachable at `#/orders`.** Paste, projected client-side by `app/src/orderPaste.ts`. And a fetch behind the same control: `POST /orders/fetch`, `server/order_transport.py` (T3). **The fetch is one press** (D193's amendment of D91). It takes all statuses and skips known orders by default. D91's ticked-status flow is a secondary control, and `{all_statuses: true}` is the explicit body for "every one". `POST /orders/names` writes buyer display names with no detail call. The transport's `detail` half, which carries a buyer's address, is not proven live. Section 6. |
| 9 resolve | **built and reachable.** `pipeline/orders.py`, drawn by `GET /orders` out of one store snapshot. |
| 10 route | **built and reachable at `#/shipping`.** `pipeline/shipping.py` (D61), on its own surface (T2). |
| 11 pull | **built and reachable, in ONE form: the per-copy press.** `POST /orders/pull` writes the ledger and sells in one `Store.write()`, aimed by the row's own `capture_id`. It is pressed a card at a time, from the walk on `#/orders` (`docs/specs/order-walk-plan.md`). The envelope form (T6) is deleted and not built. |
| 12 ship | **the spreadsheet and the stamps are reachable; the tcgtracking call does not exist.** `pipeline/pirateship.py`'s file downloads from `#/shipping`. `POST /shipping/batches/<batch>/stamps` fills the three Rubber Stamp columns from the ledger, and a control on `#/shipping` presses it (T2b). Whether Pirate Ship accepts the file is unknown (section 6). |
| 13 track back | **missing.** |
| 14 tell buyer | **missing.** Deferred behind 13. |

**Step 11 has one form:** the per-copy press, from the walk on `#/orders`. The envelope form is not built (T6).

**`store/orders.py` is written by a screen.** `store/session.py` carries `Ledger` in `Snapshot`
and writes it last on every store write. `pipeline/orders.py` is read by `GET /orders`.
`pipeline/shipping.py` and `pipeline/pirateship.py` are read by `POST /shipping/batches` and
its file route. Each has a route, a client function in `app/src/server.ts`, a control on a
screen, and where it writes, a receipt and a way back. `make harness` and `make check` do not
see reachability. `app/tests/orders.spec.ts` and `app/tests/shipping.spec.ts` do, and `make
design-check` is deliberately off the commit path.

---

## 1. The store this has to run against

**The store is not a fixture, and every measurement taken against it is perishable.** A number
about the owner's store is evidence of one moment. A session that finds one stale has found the
store moving, and not the file lying. So this file records no counts of the live store. Measure
it (`make status`, `banchi` reports) when a number matters.

Four facts about the store outlive any count.

- **Sub-threshold cards carry no SKU, and that is correct.** D9 says they are not listed, and
  no order arrives for a card that was never listed. A screen that reports `sku_unseen` across
  such a box is correct and not broken. What such a box needs is a disposition decision, which
  is not order-pipeline work.
- **A sale from `#/inventory` writes card state and never the ledger.** `POST /orders/pull`
  writes both. Real fulfillment that goes around the order screen leaves the ledger untouched.
  D63's two maps then stay empty. This is the seam that the walk's design is about.
  History positions are not stable identities, because D10 lets a mid-box delete slide every
  higher index down one. So a count re-derived from an old event log can disagree with the
  card states of the same moment.
- **An emit is additive, and the identity stamp is separate from the D7 quantity.** An emit
  can send nothing new and still stamp a card with its SKU and condition. It resurrects no
  sold card (D54, D57).
- **`resolve_all`'s output depends on a store that moves under it.** Any transcript of it is
  perishable by construction. A `resolved` example decays as the copies sell.

## 2. What the built modules do

### The resolver

`pipeline/orders.py:resolve_all` resolves every open order in one pass, and there is
deliberately no `resolve_one`. Each line answers with one of six reasons: `resolved`, `short`,
`no_copies_on_hand`, `sku_unknown`, `sku_unseen` and `not_a_single`.

- **The double-book guard is a property of one pass over the open set.** The first order for a
  SKU takes the copies. The second gets what remains. Since D212 the guard moved to the write:
  no order claims a copy in the resolver's answer, and `record_pull` refuses a full line.
- **`short` and `no_copies_on_hand` differ.** `short` means that copies exist and are spoken
  for. The remedy is to wait. `no_copies_on_hand` means that they have left, and the remedy is
  to stop looking. `on_hand` beside the reason is the STORE's count and not the remaining pool,
  so a reader can tell the two apart. `pipeline/orders.py:_reason` decides which.
- **`not_a_single` is answered from the line's declared kind, with no inventory lookup.** An
  accessory's SKU is not a card's SKU. Asking the inventory about it would produce `sku_unseen`,
  which reads as "we lost track of a card" and sends the owner hunting for a playmat.
- **`sku_unknown` is unreachable from `GET /orders`, and that is a limit of the route.** The
  route passes no `paperwork=`. `cli/resolve.py:paperwork_for` takes one run and calls
  `realign`, which hashes every photograph and raises on an ambiguous digest. One bad run
  would take the whole screen render down. `do_orders`'s docstring argues the same. The zero is
  not a fact about the store.

### The router and the emitter, against the committed fixture

The fixture is committed and the router reads nothing else, so these numbers cannot go stale
the way a store count can. `fixtures/orders-shipping.csv` has 331 shipments. The router answers:

```
lanes:   {'envelope': 166, 'parcel': 126, 'unjudged': 39}
reasons: {'value_at_threshold': 112, 'non_card_signal': 14, 'cards_only': 166,
          'no_weight_data': 39, 'no_value_data': 0, 'sub_single_weight': 0}
certain: 112 of 331
```

**`Routing.certain` is 112 and not 292.** 292 orders are JUDGED, and they got a lane. 112 of
them were answered by a published price against a published threshold, which is a fact. The
other 180 were answered by an 18x weight separation, which is an inference off a catalog
constant. The two produce the same lane without being the same quality of answer.
`Routing.certain` is `reason == VALUE_AT_THRESHOLD` for that reason. Harness T7 asserts that the
only certain rows are the `value_at_threshold` ones.

`pipeline/pirateship.py:render` writes a Pirate Ship import file — **twelve columns**: `Name`,
`Address`, `Address Line 2`, `City`, `State`, `Zipcode`, `Country`, `Package Weight`, `Order ID`
and three `Rubber Stamp` columns. The fixture's parcel lane gives 126 rows, with CRLF line ends
and no BOM. Each data row is fully quoted. `Name` is pre-joined on every row. `Order ID` is
present on every row. `Package Weight` is blank on every row.

---

## 3. The work, in order

**The `T0`–`T6` below are work items in this file and NOT the harness's tests.** The harness's
own T6 is `harness/tests/t6_geometry.py` and its T7 is `harness/tests/t7_store_and_seams.py`.
Every reference to one of those says `harness` in front of the number. A bare `T4` is this
section's.

The order below is D69's, and D69 carries the argument. Three claims decide it. A
transport-first session cannot state a Done that this repo accepts. The shipping lane depends on
neither the screen nor the transport. The transport question is one probe and not one session.

### T0 — free, no code. DISCHARGED

- The auth of `order-management-api` is a cookie session, the same `TCGAuthTicket_Production`
  that the admin portal takes. It does not answer a Bearer challenge. So T3 is a Python client
  and not a browser relay. Section 6, and `server/order_transport.py`'s STATUS block.
- Box 2's disposition (all sub-threshold) is not this pipeline's work. It is the oldest thing
  in the store that waits on a person.

### T1 — the order screen. BUILT (D69)

Route `#/orders`. `GET /orders` answers the order list and the resolution out of ONE store
snapshot, so the two cannot disagree. `POST /orders/ingest` accepts the projection and
nothing else. `POST /orders/pull` records the copies and sells them in one `Store.write()`, and carries
its own reversal. Client functions `getOrders`, `ingestOrders`, `fetchOrders`, `pullCopy` and
`undoPull` are in `app/src/server.ts`. The screen is `app/src/Orders.tsx`. The walk is in
`docs/specs/order-walk-plan.md`.

**Three things it does deliberately.**

- The pull is aimed by the row's own `capture_id`. A mid-box delete or a re-shoot between
  render and press is refused, and it never sells whatever is at that slot.
- The receipt reads `places[]`, the labels as they were BEFORE the write. It never reads
  `sales[].card.place.label`, which reads `Box 3 · departed` by the time the answer is
  composed (D58).
- The undo lives on the receipt and not in the row. A successful pull makes the resolver stop
  offering the copy, so the row unmounts.

**The screen is why the transport is second.** The resolver, the labels and the ledger were
built first. A screen fed by pasted JSON is a complete product with no network in it. The
transport is then a better source behind a control that already exists. The alternative ships
an ingest route that no human can reach, whose Done is satisfiable without a screen. That is
the failure this repo keeps recording.

**What the paste takes.** TCGplayer's own field names read as other names for this repo's
(`app/src/orderPaste.ts`), and only the listed facts cross. A date is stored as a UTC stamp. A
stamp that ends in `Z` or `+00:00` is kept as written. A stamp with another offset is converted to
UTC. A bare date or a time with no zone is read as US Central. Any other shape refuses that order
(`store/clock.py` `utc_stamp`). An order number on two entries of one post stores neither.

**Unmeasured:** whether a real marketplace's pasted JSON survives the projection.
`app/tests/orders.spec.ts` drives the paste against a stubbed `POST /orders/ingest`, which
proves the projection and nothing more.

### T2 — lanes and the Pirate Ship download. BUILT (D69)

The lane badge, the abstention drawn as a third answer, and the CSV as a download. It depends
on neither T1's engine nor the transport. `Shipment` carries no line items, and `to_parcel`'s
`stamps` argument defaults to empty.

**It has its own surface:** route `#/shipping`, `app/src/Shipping.tsx`, `POST
/shipping/batches`, `GET /shipping/batches/<batch>/file` and `DELETE
/shipping/batches/<batch>`. Two reasons. If the badge and the download shared T1's screen, two
branches would revise one file. And **`server/shipping_routes.py` is the one module in this
server that holds a buyer's name and street address.** Containing that at a FILE boundary is what
`server/tcg_export.py` does for the session cookie. An operator who asks "where does the PII
go" reads one file. Folding the lane into the order screen would have put those routes in
`server/capture_server.py` beside forty that hold none. The screen is typed so that it cannot
draw an address: `ShippingRow` carries the ship-to name (D193) and no street, no city and no postcode.
The street, city and postcode cross the wire once, as the CSV download. The read also writes the ship-to name
onto the orders the ledger holds (`ship_to_saved` is its receipt).

### T2b — the rubber stamps. BUILT

`POST /shipping/batches/<batch>/stamps` fills Pirate Ship's three Rubber Stamp columns from the
order ledger. **The label in the operator's hand IS the pick instruction.** It changed no type
and no component. The wire carries `stamp` on every row and `stamps` on the batch, and
`app/src/OrdersShipStage.tsx` draws both. The client call is
`app/src/server.ts:fillShippingStamps`, and the control sits beside the download, placed
BEFORE it. The press re-renders the file, and an operator who grabs the CSV first gets blank
corners.

`server/capture_server.py:_engine_order` is THE ONLY adapter from `store.orders.OrderRecord` to
`pipeline.orders.Order`, so the two-branches-one-file collision cannot happen.

**Done:** a batch whose orders are in the ledger renders with its Rubber Stamp columns filled.
One whose orders are not renders them empty and never guesses. Both halves are asserted in
`harness.tests.t7.shipping.check_shipping_stamps`, over the same 331-order export in
one store.

**The seam is a callable, and what crosses it is order numbers and strings.**
`do_shipping_stamps` takes a `locate` function and never sees a `Snapshot`, an `Inventory` or a
`Ledger`. `server/capture_server.py:_order_stamps` is what is passed in. That keeps the module
that answers "where does the PII go" to one subject. It is also forced, because
`capture_server` imports `shipping_routes`, and the reverse import is the cycle that
`ShippingRefusal` exists for.

#### Three determinations, and the second is the one that will get "fixed"

**A stamp is one position label and it comes from `pipeline/join.py:Position` by way of
`_Places`.** There is no second formula.

**It stamps what is still owed, and never what has already been pulled.** The obvious
alternative stamps every copy of the order at the position that the ledger recorded. That is
actively harmful. A pull sells the copy. A sold card renders `join.departed_label`, and the box
closes up behind it (D58). So that index now holds a DIFFERENT card. Under that mutation the
harness draws `Box 4 · departed · B4 #1` into `Rubber Stamp 1`. That is a pick instruction to a
slot whose occupant changed. An order with nothing outstanding has nothing to pick, and empty
corners are the true answer for it.

**One location for each copy owed.** A line gives as many locations as it still owes, and a
filled or stood-down line gives none. An order with a line that the store cannot cover gets no
location, because a short pick list reads as a complete one. Two orders for one card may name
the same copy, since no order claims a copy (D212). A canceled order gets none and is left out
of the file. The download asks the ledger again, so a cancel that reaches it after the read is
left out too.

**All three corners or none.** An order that needs more positions than the label has corners
gets none, and it is counted unstamped. The answer names it in `over_limit`, and the card says how
many parcel orders need more than three. There is no fourth corner to say "and two more", and a
pick list sliced to fit reads as a complete one. That is the wrong-shelf failure that
`pipeline/pirateship.py` refuses to enforce a stamp LENGTH over, one register up. So this rule
leaves some real orders unstamped, and that is the reopening condition and not a defect to
patch. If the ratio holds as the store deepens, the REGISTER changes. It becomes a stop per box in
the walk plan's vocabulary, and not a card per corner. The refusal to truncate never changes.

**Unmeasured:** a press against the owner's real store.

### T3 — the transport. BUILT (D69)

`server/order_transport.py`. The probe in T0 was answered by measurement in the owner's own
logged-in browser and not by a request from this tree. `POST /orders/fetch` answers EXACTLY the
body that `POST /orders/ingest` accepts. So the fetch needs no adapter, and it enters through
the same one door that the paste does. What is NOT established is in section 6.

**`BANCHI_TCG_ORDERS_URL` re-points the base URL, and it is a test seam with a guard on
it.** T7 aims it at a loopback socket so the refusal codes can run without the live portal.
The module refuses to send the session cookie anywhere but https or loopback. A knob that
redirects a session cookie is an exfiltration channel that looks like a test seam. The variable
can move the endpoint and cannot move the credential off this machine.

**A fetch replaces a paste behind the control T1 built.** Ingest writes no card state and no
listing count, so a replay is a no-op. D63 makes that true by construction, because
`store/orders.py` holds no `Inventory` and imports nothing that can reach one.

**The projection is `{source, number, placed_at, status, buyer, ship_to, lines}`** (D193). `buyer` and
`ship_to` are names; `ship_to` is first and last as TCGplayer gives it, read from the detail's
`shippingAddress.recipientName` and never the street. Address, email, payment and the transaction breakdown are excluded at an
allowlist (`project_summary`, `project_order`). `POST /orders/names` writes names for orders
that the ledger already knows, from search summaries alone. `fetch_open_orders` already parses
`buyerName` off every summary, so a names-only pass costs zero detail calls. `/orders/fetch`
stores no order and no name. The one thing it may write is a complete sync that brought no
order: its time, and the keys of the held orders it could not read (`_note_order_sync`).

**It is two calls, and that is not an optimization failure.** The search result carries no
per-line SKU. Only the order detail does, as `products[].skuId`. The SKU is the join key
(`products[].skuId` is the export's `TCGplayer Id` is `store/master.py:Card.sku`), so an order
without it resolves to nothing. There is no bulk line-item endpoint.

**One credential serves two hosts.** `TCGAuthTicket_Production` is set on `.tcgplayer.com`, so
the same `TCGPLAYER_STORE_COOKIE` that the export reads reaches the order host. A second env
name would be a second thing to rotate. **The body convention does not transfer.** The admin
portal takes Knockout's `model=<json>` form, and this host takes a plain JSON document. A
client that carries D65's shape here fails in a way that reads like an auth problem.

**403 is `order_seller_key_rejected` and not `order_session_expired`.** A missing or wrong
`filters.sellerKey` answers 403 and not 400. Folding it into "sign in again" sends the operator
to re-copy a working cookie over a bug in a request body. That is the defect that D65 recorded
on the other host. The refusal leads with the body and not the credential.

**A count cap on the fetch counts detail calls and not the window** (D91). The summaries are
walked whole and counted by status string. A cap on the window refused every press on a real
account.

**The shape of a second outbound call is `server/tcg_export.py`'s.** It uses stdlib `urllib`
and reaches one host. It reads the secret at call time and leaves it out of every return value,
refusal message and log line. It has named failure codes. It has a control that a person
presses. The order host's cookie session is the admin portal's and does not transfer, so what
carries over is the shape and not the auth.

### Refreshing the session

`./banchi session` (`cli/cmd_session.py`) puts the TCGplayer cookie header in `.env`, so nobody
copies it by hand. Sign in to TCGplayer in Chrome, then run it. It writes `TCGPLAYER_STORE_COOKIE`
by default and has no preview step. `--dry-run` writes nothing. The app rereads `.env` through
`envfile.get_live`, so nothing restarts. The screens do the same act with a press, **Use Chrome's
Sign-in** (`docs/design/session-button/`, the mockup of that press, which the owner approved): on
a sign-in refusal on Orders (the fetch and the count by status), on Pricing (the live read, Refresh Now and the mark-down send), on the send card (Send, Download, Refresh, Fetch Orders and the take-off),
on a retire receipt's take-off, on the capture screen's set list,
in the live listings check, at a price list fetch and in the runs sheet (fetch, match and set list), and before one, in the Add
Orders sheet, which shows how many days ago the sign-in was saved. A refusal for an expired sign-in or for no usable saved one opens with the same words and carries the press (`app/src/SignIn.tsx` `SignInNotice`). A take-off says why in its own words, and the capture screen's set list in those same words. Each draws the press beside them. Such a refusal keeps its own code through the server (`server/tcg_session.py` `SIGN_IN_CODES`), also where the live read or the price refresh before a send is what stopped. Home names one that stopped the live check, and leads to Pricing, also from a line behind a higher one. Pricing says that one with its press, on the send card or, where no card is drawn, above the list. Where another place on Pricing draws the sign-in press, the refresh block says its own line in words and draws none. A save's receipt draws no press, so it does not take the block's press away, and the block draws no second receipt. A live read stopped above the list takes the place of the send card's stopped live check. A take-off press that the sign-in stopped is not said after a save, and is said again after Undo. After a save the screens read again, a run that a sign-in stopped is matched again, and the set list and the set check of the runs sheet are asked again. A run's stopped match and a stopped refresh step carry the time of a later save (`server/pipeline_routes.py` `_later_save`), so this also holds after a reload, on another device, or for a save made outside the page. They name no save while a sign-in set outside the app shadows the saved one, since that save is not in use. Each place that holds a refusal asks one question, whether a save came after it (`app/src/SignIn.tsx` `useSavedSince`). A refusal from before the save is not said again where the press was not made, and Pricing's refresh line then says to press Refresh Now, which forces that refresh. Undo takes the save back, and those refusals are said again with their press.

- **The source is Chrome.** `server/tcg_session.py` reads every unexpired cookie on
  `tcgplayer.com` or a subdomain from the profile that holds `TCGAuthTicket_Production`. Chrome
  locks its cookie file, so the file is copied to a private folder, read there and removed.
  A space at either end of a value is removed.
- **It never picks between profiles** (`server/tcg_session.py` `choose_profile`). With no profile
  named, two that both hold a ticket are refused with their names. So is a profile whose
  cookie file cannot be read (`chrome_db_unreadable`) while another holds a ticket: the unread one
  may be the store's, and the message says so however many others are signed in. The message says
  only why it asks, since the screens show it. The command adds its ways: `--profile NAME`, or the
  store's copied header with `--clipboard` (`cli/cmd_session.py`).
- **A named profile that holds no sign-in is refused with the others that do** (`no_chrome_login`).
  The screen says that the pressed profile, under its button's label, is signed out, and offers the
  others as a choice. With none to offer and another profile's cookie file unread, it says the same
  and offers Use a Copied Header (`state: unreadable`). With none to offer and every file read, it
  says Chrome holds no sign-in. A name that no profile has offers the signed-in profiles the same way. A sign-in that is there and cannot be used is `unusable_login`, not `no_chrome_login`.
- **The press and the command also ask before they take a profile they did not expect.** The folder
  of the last save that both hosts confirmed, by either one, is on record. With no profile named, one
  that would take a different profile writes nothing, lists the signed-in ones, and says the one used
  last is not signed in. The press offers them as a choice. The command exits 2.
- **A choice is a label and a folder.** A `profiles` refusal carries `error.data.profiles` as
  `[{label, folder}]`. The screen draws the label and sends the folder. A sent name picks a folder
  first, then a display name. The store's profile may not be among the choices, so the screen
  keeps Use a Copied Header beside them and, outside the sheet, Use Chrome's Sign-In. A save answers
  the taken profile by its name, or by the choice's label where another profile has that name
  (`server/tcg_session.py` `shown_name`).
- **A Chrome folder or cookie file that may not be read is `chrome_unreadable`, not `no_chrome`.** The message says to allow it under System Settings, Privacy & Security, Full Disk Access. The command adds that the terminal is what to allow, or to run from a terminal that can read the folder. A refusal names no terminal and no `make` target of its own, since the screens show it; the command adds those. A refusal that a sign-in fixes names no `.env` and no network tab either, and the command adds `./banchi session` where it prints one (`cli/cmd_session.py` `with_session_hint`).
- **The decryption is Chrome's on macOS.** A `v10` value is AES-128-CBC with a 16-space IV. The
  key is PBKDF2-HMAC-SHA1 of the Keychain's "Chrome Safe Storage" password, salt `saltysalt`, 1003
  rounds, 16 bytes. A newer Chrome puts SHA-256 of the cookie's host in front of the text, and
  both shapes decrypt. macOS asks the owner to allow the Keychain read. The cipher is the
  `cryptography` package, the one dependency added for this (`requirements.txt`).
- **The clipboard is the fallback, but never for a named profile or a choice of profile.** Without
  `--profile`, when Chrome holds no sign-in or its cookies do not decrypt, `pbpaste` is read, and the output says
  which source was used and why the first failed. With `--profile NAME`, every Chrome failure (no
  profile of that name, no sign-in in it, a Keychain refusal, a failed decrypt) stops the command
  with exit 2, names the profile and the reason, and does not read the clipboard: it could hold
  another account's session. Two profiles with the same name also stop it with exit 2, listing
  both folders. `--clipboard` is the explicit way to read the clipboard, and it is refused with
  `--profile`. A pasted value is accepted only if it parses as a Cookie
  header (a leading `Cookie:`, one pair of quotes and line breaks are tolerated) and holds
  `TCGAuthTicket_Production`.
- **Nothing prints a value.** The output is each cookie's name and the length of its value. A
  failure prints a fixed sentence or an exception's class name, and every printed line passes a
  filter that hides any cookie value of 8 characters or more.
- **The session is checked before it is saved.** The new header is sent to the export host
  (`server/tcg_export.py` `filters`) and the order host (`server/order_transport.py` `search`, a
  page of one). Only a definite dead answer stops the write: a redirect to the logon page, or a
  401. Everything else is reported as "not verified live" and the write goes ahead: a host that
  cannot be reached, a 403 (on the order host that is usually the seller key, not the session),
  and a 200 web page. A login page and a maintenance page both look like that last one, and no
  login-page sample is on record to tell them apart (DEBT134), so the output says
  the host sent a web page, not data, and that the session is dead if the next fetch is refused.
  The first live run against both hosts is the owner's to make.
- **The write is `envfile.set_value`.** It replaces the line `_parse` would read for the name, or
  appends one, and every other line keeps its bytes. A byte that is not UTF-8 stops no read and is
  written back unchanged. It writes a temporary file, gives it the old
  mode, and renames it over `.env`. A value `.env` could not read back is refused. A real
  environment variable of the same name beats `.env`; the command says so when it is set. A
  `set_value` that is killed between its temporary file and the rename leaves a `.env-*` copy
  of the file in the app's folder, which `.gitignore` excludes (`.env*`); delete it by hand. When a
  write fails and that copy cannot be removed, a warning names its path. A
  failed removal of the private copy of Chrome's cookie file prints a warning.
- **The press runs the same read, check and write** (`server/session_routes.py`): `GET /session`,
  `POST /session/save` and `POST /session/undo`. The check is `server/tcg_session.py` `verify`, for
  the command and the route alike. A save answers `saved`, or `unverified` when a host did not
  confirm. A refusal writes nothing and names its state in `error.data.state`. When the order
  host's code is `order_seller_key_missing` or `order_seller_key_rejected`, the screen names the
  seller key, not the sign-in.
- **Save and undo answer on the Mac only** (`server/session_routes.py` `on_mac`), with no
  forwarding header. The caller is either a loopback address with a loopback `Host` and `Origin`,
  or one of the Mac's own addresses with a `Host` and `Origin` that name the Mac on the network
  (the hosts the write gate allows). So a browser on the Mac may open the app by its network name.
  Another device is refused. No press has run against the real Chrome and Keychain yet (DEBT135).
- **The press never falls back to the clipboard**, unlike the command: a clipboard can hold another
  account's sign-in. The screen offers the copied header as its own press.
- **Undo puts back the `.env` bytes the last new sign-in replaced**, once, and only while the file
  is as the last save left it. A press that repeats the saved sign-in keeps the earlier undo. Undo
  also puts back the save time and the recorded profile. The old bytes are held in the server's
  memory and in no file, so a restart ends the undo.
- **Both savers record the save** (`server/tcg_session.py` `record_saved`), in
  `inventory/session-saved.json`. It holds the time and the profile folder of the last confirmed
  save, and no sign-in value. An unconfirmed save and a clipboard save keep the folder.

### The TCGTracking pipe (D326)

D326 (the server calls TCGTracking) holds the owner's rulings. This section is the build.

**TCGTracking's API.** `POST /orders` creates a label and returns its PDF. It is paid after an
account's first 100 orders, and answers `duplicate` for a `source_order_id` it has seen.
`GET /orders/track` reads status and scan events. `GET /orders/{id}/pdf` re-renders a label.
There are no webhooks and no quote call. No documented call voids a label or marks a TCGplayer
order shipped. The create answer's tracking number is masked.

**The address comes from the Export Shipping file**, which `#/shipping` already reads. It
carries every field a label needs, so labels do not wait on the order transport's `detail`
call. `shipping_routes` keeps the envelope-lane shipments it parses today and drops after.

### T4 — labels, under the money gate. NOT BUILT

- **One home for the client:** `server/tcgtracking.py`. Calls go through `pipeline/net.py` `open`
  (D319, one retry home). A create is `idempotent=False` and follows no redirect. The key and
  the shipper number are read at call time with `envfile.get_live`, and the key appears in no
  answer, refusal, log or store row. `BANCHI_TCGTRACKING_URL` is the test seam, https or
  loopback only, and the default host is refused under `BANCHI_HARNESS` or `CI`. Each failure is
  a named refusal: key missing, shipper missing, rejected (401), invalid (400), rate limited
  (429). A 500 that carries an order id means the label was bought.
- **The ledger keeps a label row per order** in `store/orders.py` `Ledger`: TCGTracking's whole
  answer, the label PDF, the insurance switch and the scan status, written in one `Store.write`
  (D88). A claim is written before each create and its answer right after, so a crash loses no
  paid label, and a reload never buys twice. The demo-mirror scrub drops these rows.
- **The preview is free** and shows the count of orders it will label, the orders held back
  and why, the envelope size, each order's insurance switch (off by default), and "fee per your
  TCGTracking account". **The confirm is absent until the preview answers**, and takes the
  preview's order list. Creates run one at a time. The press stops at the first error and
  returns a partial receipt.
- **The screen** is the Envelope lane on `#/shipping`: Make labels, then the receipt with one
  print file and a reprint per order, then a Labels list read from the store. `#/orders` may
  show a status word only (D69). `#/fulfillment` does not change.

**Done:** harness T7 (`harness/tests/t7/labels.py`) runs against a loopback fake that counts
creates: no confirm makes 0, a replay 0, a double press 1, a parcel-lane order 0, a missing key
or shipper 0 requests, a 429 mid-run a partial receipt, and a sentinel key leaks nowhere.
`app/tests/shipping.spec.ts` asserts the confirm is absent before the preview.

### T5 — tracking back. NOT BUILT

**Check scans** is one press that calls `GET /orders/track` for each order with a label row and
stores the answer. On demand only, never on a timer. Scan status shows on `#/shipping` and as a
status word on `#/orders`.

**The owner marks orders shipped on TCGplayer, as today** (D326). The two TCGplayer write
endpoints stay unbuilt, recorded in `server/order_transport.py`'s WHAT IS DELIBERATELY NOT BUILT
block. Who writes tracking back is decided after the first live lookup shows whether the
tracking number comes back whole.

**Live first, in order:** the owner's shipper number beside the key; one free lookup on an
order already shipped through TCGTracking; one paid label and its replay, on its own grant.

### T6 — the order drives the walk. SUPERSEDED, and deleted (D97 amended)

The envelope form is not in the tree. The want is met by the per-copy walk on `#/orders`
(`docs/specs/order-walk-plan.md`, D97). `_prepare_targets` and `_ledger_pull` are `POST
/orders/pull`'s own two phases. `POST /orders/fill` closes copies of a line that have no card
behind them (D113).

---

## 4. What the order screen holds to, and must keep holding to

These are invariants over shipped code. Each is the kind that a later edit quietly undoes.

**The label formula is `pipeline/join.py:Position`, and there is no second one.** D58 makes
drawing one need the box's whole occupancy. A formula on this screen is the second-renderer
failure that this repo has recorded three times. `server/capture_server.py:_Places` is the walk
that feeds it, one renderer made per request. It is per request because `Inventory.box_fill` is
O(cards), and an uncached one would walk the store for every row.

**`do_mark_sold` opens its own store session**, so the pull uses the snapshot-taking form
extracted beside it. The undo scans the ledger and does not make the client name the line it
undoes.

**All six reasons get drawn**, with the machine string small beneath a human label, **including
the ones that are zero**. `app/tests/orders.spec.ts` asserts this by name. An empty result has
several causes with different remedies, and one blank row for all of them throws away the
resolver's best work.

**PII is projected in the client before the POST**, and the server refuses unknown keys BY NAME
and never trims them. `_reject_unknown` answers `field_not_settable` and lists both what was sent
and what the route accepts. `app/src/orderPaste.ts` is the one place in the app that decides
what leaves the browser about a purchase. It draws the top-level keys that it dropped. Keys
inside a LINE are dropped without being listed, and its header says why. A silent trim would
make a broken projection indistinguishable from a working one.

**Fulfillment is a count, never a list of positions**, and the one identity it holds is a
`capture_id`. D10 lets a mid-box delete slide every higher index down one, so a position
written down today names a different card tomorrow (D63).

**Do not write a route count in prose.** `make docs-audit`'s `route rosters` row reconciles each
spec's pinned roster against `App.tsx`'s `ROUTES` table.

---

**The paste guard also covers in-app navigation (R12, built in #838).** Leaving Orders with paste text in the box asks first. The owner keeps this guard on Orders, knowing that the paste survives in-app moves. The prompt says the typing is not saved yet. The same leave guard covers Pricing's unsaved prices (R12b, built in #838): leaving Pricing for another screen with typed, unsaved prices asks first.

## 5. What the shipping lane holds to, and must keep holding to

All three are D61's. Each names the code that enforces it and the test that would catch its
removal, because an invariant with neither is a sentence.

**The abstention is a third answer and is never defaulted into a lane.** Defaulting the
unjudged orders to the envelope ships a playmat in a stamped mailer. Defaulting them to the
parcel spends postage that nobody chose. `pipeline/shipping.py:parcel_lane` leaves them out of
the download entirely. `app/tests/shipping.spec.ts`'s "an unjudged order is not in the parcel
file" case asserts it from the screen's end. `Routing.certain` is the split that the screen
surfaces beside the lane. A published price against a published threshold is a different
quality of claim than an inference off a weight ratio (section 2).

**No weight is ever derived.** `Product Weight` is a catalog constant that counts the cardboard
and not the mailer. Writing it buys postage for less than the parcel weighs, and the bill
arrives weeks later at the far end. No control on the screen can fill it. `app/src/
OrdersShipStage.tsx`'s header says so, and the caption on the download tells the operator that
the column is blank. `Package Weight` ships blank on every row.

**No insurance is ever selected and no label is ever bought.** An insurance-shaped column
raises and is not dropped, and it raises twice over. `pipeline/pirateship.py:render` closes the
column set, so an unknown header is a `MalformedParcel`. A folded deny list stops the
insurance-shaped ones first as `InsuranceRefused`, with a message that says insurance is the
owner's per-order choice inside Pirate Ship. The second is not belt and braces. A refusal that
reads "not a Pirate Ship column" invites the fix of adding it to the column set. One that names
the reason does not. `check_no_insurance` runs over the row's own keys on the way out of
`render`. A row that reached the writer by another path still has to pass it.

**The Shipping lane's "Needs a look" group has a solid warning border while it holds an order (B15, built).** It is the group of unjudged orders above.

---

## 6. Facts this file did not verify

Recorded so that a green harness and a confident table are not mistaken for evidence.

- **The tcgtracking API has never been called from this repo.** `TCG_TRACKING_KEY` is in the
  main checkout's `.env`, and the shipper number the API also requires is not. Every response
  shape is documentation-verified. The rate limit (250 a minute), the free tier (100 orders)
  and the per-label price (shown only in the TCGTracking dashboard) are claims from outside this tree.
- **Unknown: whether Pirate Ship accepts the CSV that `pipeline/pirateship.py` emits.** Their
  importer maps columns on the far side of a seam that no committed fixture can hold. It is
  the same standing as harness T6's synthetic composites. It is why `Name` is pre-joined and
  not left to their mapper.
- **The committed shipping fixture carries no real buyer.** `fixtures/orders-shipping.csv` is
  331 rows in which every buyer is `BuyerNNN Placeholder` at `NNN Example St`. So
  `server/shipping_routes.py` and `pipeline/pirateship.py` `render` have run against placeholders
  shaped like addresses and never against a real one. A real address has never arrived through
  `detail` (below), and one has never left through the CSV.
- **The order transport's status.** `server/order_transport.py`'s STATUS block is the primary
  record. As it stands, the session is proven: a real `search` returned real orders under the
  stored cookie. The paging is proven live. **`detail` is unexercised against the live host.**
  That is the half that carries a buyer's name and address. `project_order`'s drop of
  `buyerName`, `shippingAddress` and `paymentType` is proven against fixtures and against
  nothing that came off the wire.
- **What was measured off the wire, in the owner's logged-in browser:** the two endpoints, their
  methods, the query string and the request bodies. The auth is a cookie session.
  `TCGAuthTicket_Production` is scoped to `.tcgplayer.com` and serves this host and the admin
  portal alike. Omitting `filters.sellerKey` answers 403. `GET /orders` answers 405, because
  `/orders` is a prefix and not a route. Refusals come back as RFC 7807 problem+json. A
  third-party extension that the owner supplied bridges the same flow through
  the same two endpoints. **It is read material and not a component.** It is not in this
  repository, and nothing here calls it or depends on it.
- **A stored cookie can expire.** A session that expires arrives as `order_session_expired`,
  and the message prints the remedy. An agent may not read `.env` in this repo, and
  `.claude/settings.json` denies it. So a live run of the transport is the operator's.
- **Postage economics and account state** (the letter rate, the insurance premium, the seller
  level) are external facts. They decided the lanes, and none of them is checkable from here.
- **Unknown: whether a real order has been pasted, walked and pulled end to end.** The pasted
  JSON being a sufficient input is an argument and not a measurement. Only a session that holds
  a transcript of a real order, pasted or fetched, walked and pulled, may strike this line. It
  is the one event that exercises the ingest, the resolver, the aim check and the ledger in one
  pass. It says nothing about `detail`.

---

## 7. Loose ends found in the store

A count over a store that moves is dated by nature, so none is kept here. Two kinds of loose end
outlive their counts.

- **A sold card can carry an empty `name`.** SKU and number are present, so it resolves. Only
  what a screen would draw is wrong.
- **A live count does not follow a sale, and a reader who expects it will misread both.** A
  sale moves `sold_here` and not `live`, because `live` is the export's READING and a sale is
  not an export (D115). The count that a screen draws is `Listing.live_estimate`, the two
  together. The listing counts are D59's per-SKU quantities and not card states, so a sale
  and a listing stage move for different reasons.

---

## 8. What would reopen this

- **Line items arriving**, which retire D61's weight cut and do not re-fit it.
  `pipeline/orders.py` already answers the same question correctly from declared line kinds.
- **The cookie ceasing to authenticate `order-management-api`.** That is one host policy change
  away, and it would put the browser relay back on the table.
- **tcgtracking answering a real call.** It unblocks T4 and is the only remaining thing in this
  file that would cost money.
- **A real order pulled end to end.** It is the first event that would replace an argument with
  a measurement (section 6).
- **`detail` running against the live host.** It would first put a buyer's name and address
  through `project_order` outside a fixture.
- **Two devices pulling at once.** The write is safe. Phase one re-validates every target
  against the store inside the same `Store.write()` that phase two writes in (D88). A copy that
  the other device already took refuses `copy_already_pulled` or `card_changed`. What
  the loser should then see is undecided. The plain sale settled its own version:
  `docs/specs/order-flow.md` §8.1 rules that a second device's `already_sold` is a receipt for
  a card that leaves your list, and not an error. Nothing reopens until two people actually pull
  at once.
