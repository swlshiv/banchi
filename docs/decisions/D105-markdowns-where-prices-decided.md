# D105 — Markdowns live where prices are decided

**Live listings are in Pricing's one list, and `Read settings` by the read line opens `What to mark down`** (D277, Pricing lists all rows). `#/pricing?markdown=<stamp>` opens one read. It can be bookmarked, and it has no `ROUTES` row of its own.

A markdown decides a **price** over inventory that is already listed, and `#/pricing` is where prices are decided. D100 put the sheet beside the store-wide reconcile because the two read the same file, TCGplayer's My Pricing export. That is kinship of **implementation**, not of the job.

- **`LiveReconcile` is in Review's runs sheet** (D291, runs fold into Review). It writes `live` onto the store's own listing records (D87): how many copies TCGplayer holds. That is a fact about inventory. It writes no price and reads no corpus. Each sheet sits with the kind of fact it writes.
- **One corpus file, saved before the apply.** `inventory/prices.json` is one file for the whole store (D86). `reprice apply` reads it off disk and refuses a stale digest. `app/src/Pricing.tsx` waits for its own save, then applies, then adopts the new digest. The digest travels beside the document and never inside it (D103).
- **A bare key stands down under the sheet.** `R` typed into `Percent under` must not reload, because that discards an in-flight read. `app/src/kit/index.tsx` `ReloadButton` stands down in an input and under a modal. No test presses it (DEBT117, the markdown sheet's R key).
- **A second pricing route would be two screens for one job.** A `ROUTES` row also moves what `route rosters` and the specs' pinned rosters reconcile.

### What this amends

**D100 §5's placement**, which `docs/specs/stale-listings.md` records. The sheet is a modal and not a route. `#/pricing` hosts it.

### What would reopen this

*The operator wanting the reconcile on `#/pricing` too*: that would say the two sheets are one piece of work, and it is theirs to say. *A third writer of `inventory/prices.json` in one tab*: a digest passed hand to hand stops scaling, and the corpus wants a subscription.
