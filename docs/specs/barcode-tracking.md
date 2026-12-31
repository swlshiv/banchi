# Barcode tracking: TCGplayer's, TCGTracking's, and Banchi

**Status: RESEARCH. Nothing here is built, and nothing here is ruled.** Options and open questions go
to the owner's waiting page. This file reads outside vendor pages only. It signed in nowhere and held
no store data.

## 1. The three big findings

1. **TCGplayer's new "barcode" is a shipping barcode, not an inventory barcode.** It is a USPS
   Intelligent Mail barcode (IMb) that TCGplayer prints on its own packing slip. Nothing in the
   sources read says TCGplayer scans cards, prints card or bin labels, or links a barcode to an
   inventory row. A search for an inventory or pick barcode found none (sources S1, S2, S9).
2. **TCGTracking's barcode is the same kind of thing, and older.** It prints an IMb on its own
   envelope PDF. Its card scanner is a separate tool that names cards, and its pick and pack pages
   are empty placeholders (S4, S5, S6, S7). It does have its own inventory with shelf, box and divider
   locations, off by default (S12), and a Chrome extension, the Bridge, that reads and writes the
   TCGplayer seller portal as the seller (S8). None of these pages is TCGTracking's own site: the
   help pages say they are community-run and not affiliated (S12).
3. **They do not clearly work together.** TCGplayer's own help page says the slip must come from
   TCGplayer and no barcode can go on a custom or third-party slip (S11). TCGTracking's changelog
   says it can "add IMB to packslips" it is given (S13, an Aug 2025 entry that predates TCGplayer's
   barcode). A rival says a slip that already has TCGplayer's barcode is left alone, because two
   barcodes in one window can confuse USPS (S14). No page read says TCGTracking syncs TCGplayer's
   tracking number. One envelope carries one barcode, never both (S11, S14).

**D326's own reopen sentence has fired.** `docs/decisions/D326-tcgtracking-pipe.md` says to reopen if
TCGplayer ships its own envelope tracking. TCGplayer did (S1). Banchi's label work (`T4`, `T5` in
`docs/specs/order-pipeline.md`) is still unbuilt, so the reopen costs a decision, not a rewrite.

## 2. The comparison

"Good for Banchi" is the target each row is measured against. A gap is stated in the last column.

| Question | TCGplayer's slip barcode | TCGTracking | Good for Banchi |
|---|---|---|---|
| What is scanned | Nothing by the seller. USPS scans the IMb on the envelope (S1) | Cards: its scanner names a card from the camera (S6). Envelopes: USPS scans the IMb (S7) | Every card's place is known without a human typing it (capture, then identify, then position) |
| What is printed | Packing slip with an IMb below the address, letter paper at 100% scale and at least 300 dpi, #10 window envelope; "no separate label" and no extra postage (S11) | Envelope PDF with a unique IMb per order, in #10, A2, 6x9 and PWE sizes, up to 100 orders a batch (S7); carrier labels bought through EasyPost (S7, S3) | A label per order that Banchi prints from the Orders screen with no retyping |
| Link to an order | Made per order when the seller picks "packing slip with tracking" in the new Orders page, single or bulk; the tracking number shows on the order's details page and goes to the buyer (S11) | Orders come in by CSV, API, packing-slip PDF upload, or the Bridge; the IMb is tied to that order (S3, S6, S8) | The order id on the label is the order id Banchi pulled for |
| Link to inventory | None stated | Built-in inventory with Shelf-Box-Divider locations such as "A-1-A", each with per-marketplace sync toggles, off by default (S12). The Bridge pulls inventory from the portal and pushes quantity and price back (S8). No barcode on any inventory page (S12) | The card's box and position on the slip, and sold copies leave the shelf in one write |
| Cost to the seller | No charge: stamp as before, tracking via USPS at no extra cost (S11) | Core tracking free. Insurance 0.70 to 0.85 percent of value. A $9.99 monthly tier lowers it. Labels billed per the account. Two pages disagree on one figure (S6, S3) | Known cost before a press, shown on the preview (D326 item on the preview) |
| Who gets it | "All sellers" (S1); the help page names no tier. Orders $49.99 and under, USPS-verified domestic address (APO, FPO and territories count), #10 window envelope, new Orders page only, no international (S11) | Any signed-up seller; Bridge needs Chrome and a TCGplayer login (S8) | The owner's own store, today's tier |
| API or export | None stated. Slips print singly or in bulk from the portal; the number is read off the order details page (S1, S11) | REST API for order creation and tracking (S6); no webhooks, no void, masked tracking number (`docs/specs/order-pipeline.md` §"The TCGTracking pipe"); an "APIs" help page reads "Coming soon" (S10) | A call a screen can press, with a free preview and a receipt |
| Seller still does by hand | Pick the slip option, print at 100%, fold so the address and barcode show in the window, stamp, ship; ineligible orders in a bulk print get no barcode and need a standard reprint (S11) | Import orders, print envelopes, add insurance, ship; the Bridge's sync is a manual press and labeled beta (S8) | Pulling and shipping with the walk doing the finding |
| Where the data goes | Stays inside TCGplayer and USPS | To TCGTracking's servers for labels; the Bridge talks from the browser straight to TCGplayer (S8) | Nothing leaves the store that a screen did not name |

## 3. What each would change in Banchi

Banchi today: capture, identify, match, price, then list, through the Filtered CSV and the portal's
staged-upload chain (`docs/specs/tcgplayer-portal-api.md`). Boxes, sections and card positions are
Banchi's own (`docs/specs/box-map.md`). Orders arrive by the Export Shipping file and the order
fetch; the walk pulls copies; the Envelope lane on `#/shipping` is to make TCGTracking labels (`T4`),
and the Pirate Ship file covers parcels (`docs/specs/order-pipeline.md`).

- **TCGplayer's slip barcode touches only the ship step.** It could replace the Envelope lane's label
  buy for orders at $49.99 and under: no label cost, no key, no data to a third party. The seller
  prints a slip from the TCGplayer portal. Banchi would only say which orders qualify (the router
  `pipeline/shipping.py` already splits the lane at the $50 line) and link to the portal. It does
  nothing for inventory or positions.
- **TCGTracking's IMb is the same step, with more control.** It prints the envelope itself, so Banchi
  can batch one print file per walk (D326's plan). It costs the key, a fee per account terms, and
  address data held in TCGTracking.
- **TCGTracking's inventory is the nearest rival to Banchi's boxes.** Its Shelf-Box-Divider names are a
  typed location per stock line, with no card position and no photo (S12). Banchi's positions are
  finer, so nothing there is worth adopting.
- **TCGTracking's scanner and Bridge are not a fit.** Banchi already identifies cards with its own
  pipeline and keeps positions the Bridge has no notion of. The Bridge writes to the portal by
  driving the seller's login in the browser; Banchi already calls the portal's own staged-upload
  chain from the server. Two writers to one inventory would collide. Treat the Bridge as a rival
  inventory writer, never a source.
- **Card and bin barcodes are open ground.** Neither vendor offers a scan-to-position or scan-to-pull
  flow today. TCGTracking's pick page says "Coming soon" (S4). If Banchi wants a scan at the shelf,
  it builds it; its own `capture_id` and position key are the natural code. This is the one place
  a "barcode system" would be new surface, and the code-cards feature (DORMANT, `docs/specs/code-cards.md`)
  must not be mistaken for it.

## 4. Risks

- **Lock-in:** a label home in TCGTracking ties the ship step to one vendor's key and one free tier
  (100 free orders per D326's reading of the API). TCGplayer's slip has no key but is a portal press,
  so tracking comes back only by reading the portal.
- **Cost:** TCGplayer: no charge for the slip, stamp as before (S11). TCGTracking: unmeasured for this store (the API shows no
  fee, per D326).
- **Data leaving the store:** TCGTracking holds the buyer address by design (D326 item on what
  Banchi keeps). The public demo scrub drops it (`scripts/demo-mirror.py`). The Bridge exposes the portal session to an
  extension (S8; permissions unread).
- **Staleness:** TCGplayer's rules moved within weeks (the address-check change is reported by a
  competitor, S9). Re-read before a build.
- **Slip conflicts with a third-party barcode:** TCGplayer's slip bars any added barcode (S11). Banchi's
  Envelope lane must choose per order, never print both.
- **Slip and Banchi's data:** the slip's tracking number is only on the portal's order details page
  (S11). Whether Export Shipping's `Tracking #` column fills is unconfirmed, so Banchi may need a
  read of the portal to learn it.
- **Unread:** claim amounts and the Safeguard terms. TCGTracking's own site pages beyond those listed
  in section 6. The community help site may lag the product (S12).
- **Public repo:** this file names no store figure, code or key. Keep it so.

## 5. Plan options

**A. Keep D326, add the slip as the free path.** Build `T4` and `T5` as ruled. Route an order at or
under $49.99 to a "print TCGplayer's slip" step with a link, no label buy; route above that, or a
non-card order, to Pirate Ship as today. Work: a router flag, a button and a receipt on
`#/shipping`; `T5`'s tracking read-back stays TCGTracking-only. Smallest change; leaves two paths.

**B. Make TCGplayer's slip the only envelope path; drop TCGTracking labels.** Retire `T4`; amend
D326. Work: remove the unbuilt label design from the spec, add the slip step, add a tracking read from
the Export Shipping file's `Tracking #` column when TCGplayer fills it (unconfirmed it does). No key,
no third-party data, no fee. Loses TCGTracking's insurance and batched envelope PDFs.

**C. Build Banchi's own shelf scan.** Print a position code per section and card from the store, and
scan to pull in the walk. Independent of A and B. Work: a code format and a print sheet, a camera or
scanner reader in the walk (`docs/specs/order-walk-plan.md`), a route, a screen, a receipt. Largest;
solves "know where every card is" at the shelf, which neither vendor does.

A and C fit together. B and C fit together. Nothing here needs the Bridge or TCGTracking's scanner.

## 6. Sources

Each fact above traces to one of these. "Read" is the day this lane read the page. A page's own
stamp is given when it had one.

| Id | URL | Read | Note |
|---|---|---|---|
| S1 | https://seller.tcgplayer.com/blog/introducing-free-tracking-for-eligible-single-windowed-envelope-orders | 2026-12-05 | TCGplayer's announcement, posted 2026-10-27 |
| S2 | https://www.valueaddedresource.net/tcgplayer-free-pwe-tracking/ | 2026-12-05 | Outside reviewer, posted 2026-11-06 |
| S3 | https://www.tcghaultracker.com/resources/tcghaultracker-vs-tcgtracking | 2026-12-05 | Competitor's page; every TCGTracking claim on it is a rival's |
| S4 | https://tcgt.help/order-management/assisted-pick/ | 2026-12-05 | "Coming soon" |
| S5 | https://tcgt.help/printing-shipping/assisted-pack/ | 2026-12-05 | "Coming soon" |
| S6 | https://tcgtracking.com/ and https://tcgtracking.com/scan/ | 2026-12-05 | Home and scanner, v5.0.0 |
| S7 | https://tcgt.help/printing-shipping/printing/ and https://tcgt.help/printing-shipping/imb-tracking/ | 2026-12-05 | Envelope print and IMb, stamped 2026-12-03 |
| S8 | https://tcgt.help/utilities/tcgtracking-bridge/ | 2026-12-05 | Bridge v2.4.2, stamped 2026-12-03 |
| S9 | https://www.tcghaultracker.com/resources/tcgplayer-tracked-slips | 2026-12-05 | Competitor page on the slip |
| S10 | https://tcgt.help/utilities/apis/ | 2026-12-05 | "Coming soon" |
| S11 | https://help.tcgplayer.com/hc/en-us/articles/44065704451479-How-Does-Envelope-Tracking-Work-for-My-TCGplayer-Orders | 2026-12-05 | TCGplayer's own help article, read in the built-in browser, no sign-in |
| S12 | https://tcgt.help/inventory-management/overview/ , /locations/ , /order-management/importing-orders/ , / | 2026-12-05 | Community help site; says it is not affiliated with TCGTracking; Auto-Price page "Coming soon" |
| S13 | https://tcgtracking.com/update_log.php | 2026-12-05 | Changelog; newest entry Aug 2025; packslip upload and "add IMB" entry Aug 2025 |
| S14 | https://www.tcghaultracker.com/resources/tcgplayer-tracked-slips | 2026-12-05 | Same page as S9, read for the two-barcode claim (competitor) |

Unconfirmed: the address-check change (S9 only); every TCGTracking fee beyond the home page's
figures; whether TCGTracking now handles TCGplayer's new slip (changelog silent); whether `Tracking #`
in the Export Shipping file fills for a slip order. S2's claim about third-party slips is now
confirmed by S11.
