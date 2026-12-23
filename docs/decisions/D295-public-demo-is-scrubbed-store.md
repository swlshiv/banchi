# D295 — The public demo is the scrubbed real store

**Owner ruling: the published demo (`swlshiv.github.io/banchi`) is a full mirror of the real store, with people scrubbed. Its purpose is that peers browse the app as if in the owner's store, on a public link.** Before this entry, the demo showed an invented store. `scripts/demo-seed.py` writes real catalogue rows out of `fixtures/`. Which card sits in which box, what has sold, and who bought it were all made up (`docs/specs/demo.md` §2). The rulings:

- The full mirror is fine.
- Photos are capped at 512MB.
- An address never appears. Every address field is blank: street lines, city, state and ZIP.
- A buyer shows by full real name, as the feed gave it.
- The mirror refreshes on demand (`make demo-mirror`), and weekly once the hold on the weekly job lifts (`docs/notes/demo-mirror-frozen.md`).
- When the recorded wire digest differs from the tree's, the workflow holds the last good demo and publishes nothing.
- The mechanism is option 1, below.
- No code card's code goes out, and no code card's photograph. A code is redeemed by whoever reads it, and the page is public.
- A CI check on every name and address costs more than it protects. So there is NO CI scrub check. The build itself blanks every address. It ends with one plain assert.

**The mechanism (the owner's "option 1").** A `make` target builds the scrubbed mirror
LOCALLY, from a COPY of the owner's store, on the owner's own Mac. Only the scrubbed
output — the recorded bundle and the QR-cleared photographs — is committed, under
`demo-assets/mirror/`. CI never reads a store. It installs that committed output
(`make demo-mirror-install`) and builds, exactly as `make demo-static` always has.

`scripts/demo-mirror.py` is the whole mechanism:

- `snapshot()` reads the owner's live `inventory/store.sqlite` through a read-only
  `sqlite3` backup, never a plain file copy of a live WAL database. It writes into
  gitignored `demo-mirror/`. The owner's real data never leaves this directory. It is
  never committed — `.gitignore` marks it beside `demo`, `app/demo` and `dist-demo`.
- `build()` copies that snapshot into a working `BANCHI_HOME`. Then, inside one
  `Store().write()`:
  - **Buyers.** Every order's `buyer` is kept whole, accents and all. `#/orders` groups
    by name, and the recorder groups by the same field, folded the way the screen folds it
    (NFKC, then lower-case), so its recorded walk sets match the screen.
  - **Addresses.** The store holds no address, email or phone at all. The one file that
    ever carries one is TCGplayer's Shipping Export, and it is not part of the store
    (D61). So `write_shipping_export()` builds a NEW one from the ledger's own Ready to
    Ship orders. Order number, date, item count and value are real. Every name is the
    buyer's full name. Every address field is blank.
  - **Photographs.** The rule picks cards on hand first, then the rest, each by (box,
    index), until the next photograph would cross the 512 MB cap. Every one is
    QR-checked at full resolution before it is cropped, because a live code card is a
    bearer instrument (D70). A QR refusal is dropped silently rather than published,
    exactly as `demo-photos.py` and `demo-extra-real.py` already do.
  - **Code cards.** Their photographs, numbers and read numbers are left out, with their paid
    answers and queue entries. A code in a copied run record, side file or history line is blanked,
    and the code lists are removed.
- `record()` runs the ordinary `demo-record.py`, in a new `--offline` mode. The server's
  own socket `connect` is patched before its first import to refuse anything not
  loopback. A mirror holds every SKU the owner ever stocked. `#/product`'s history route
  reads TCGplayer live for any SKU its archive lacks. Swept over thousands of SKUs, that
  would be thousands of live requests to a host the owner allows from a browser only
  (D216). Offline makes that impossible rather than merely undesired. A read that needed
  the network answers an error and is never recorded — the same "best effort" rule the
  invented demo already follows for price histories.
- `assert_scrubbed()` is THE ONE CHECK, per the owner's ruling above. Every
  address-shaped field in the recorded bundle, and Address1, Address2, City, State and
  PostalCode in the shipping export, must be blank. The bundle must hold none of the snapshot's
  code values, and nothing in the printed code layout (`scripts/githooks/code_layout.py`). It
  checks no name. It never prints a bad value: a failure here may be a real address or a live code.
- `commit_output()` copies the built bundle and photographs into the tracked
  `demo-assets/mirror/`. It refuses if the photographs are over the 512 MB cap.
- `--install` is CI's only mode. It copies the committed `demo-assets/mirror/` into
  `app/demo/bundle.json` and `app/public/demo/photos/`. It reads no store and touches no <!-- ste-disable-line STALE003 -->
  network.

**One walk-plan subject list change, forced by scale.** The invented demo seeds seven
orders and records every ticked subset (`WALK_PLAN_ORDERS = 7`, §5). The owner's real
ledger holds 834 orders. Recording every subset of that is not a
target to raise. It is a different shape of problem. `sweep_coverage` now reads only the
OPEN orders the recorded `/orders` GET returned. Every caller of `walkPlan` sends open
keys alone: `Fulfillment.tsx` filters `order.open`, and `Orders.tsx` walks
`walkableKeysAll` (D97, D220). A set holding a closed order is a question no screen ever
asks. The recorder still refuses outright past `WALK_PLAN_ORDERS` open orders. A mirror
whose open-order count exceeds that needs a different recording strategy, not a raised
constant. That is left as an open question below.

**Kept, unchanged.** The opsec/QR guard stays ARMED. `scripts/guard-opsec.sh` and
`scripts/githooks/pre-commit`'s re-decode both now cover the new
`demo-assets/mirror/photos/` path, on the curator's own precedent (D70). The 512 MB
photo cap is the owner's own number. `demo-seed`/`demo-record`/`demo` — the invented
flow — are left in place, for anyone who wants a store with no real photographs to
iterate against. `demo-static` no longer builds from them. It now depends on
`demo-mirror-install`.

**Closed by D301.** `image_url` rides the sets and pricing responses, so a recorded bundle carries them.

**Left open, not blocking.** The mirror has no determinism check, because rebuilding it twice
means reading the real store twice. Whether the real ledger's open-order count ever
exceeds `WALK_PLAN_ORDERS` on a future rebuild is unmeasured. If it does, the recorder
refuses loudly rather than guessing.

**Amended (L5).** Ruling (test-audit plan, Q5): cut the old seed guards. `demo-seed`/`demo-record`/`demo` stay, a generator anyone can run on demand.
C4 named three guards over that seed's own bundle. `demo-determinism-selftest` ran in
`make check`. `demo-determinism` ran on every demo publish, `.github/workflows/demo.yml`.
`demo-freshness` gated neither. All three retire together. `demo-determinism.py` and
`demo-freshness.py` are gone from the tree. None of the three ever tested the mirror this
entry publishes. `--install` still writes `app/demo/bundle.json`, rebuilt from the committed <!-- ste-disable-line STALE003 -->
chunks, because `app/tests/demo-coverage.spec.ts` reads one file.

**Amended (the hold).** The committed mirror is a recording, and a recording goes stale when a
wire shape moves. Chunk 0 carries the wire digest it was recorded against. The workflow's
`hold` job runs `scripts/demo-hold.py` and compares that digest with the tree's
(`demo-record.py`'s `wire_digest()`). On a difference, or when the chunk records none,
`build` and `deploy` are skipped, the last good demo stays up, and a notice names both
digests. A hold is a skip and not a failure, so the alarm job stays quiet. A chunk file that
is missing or unreadable fails the job on purpose, so nothing publishes and the alarm opens.
The next refresh ends a hold.

**Amended (standing grant, publishing fresh data).** The owner rules that publishing fresh demo data
is already granted. Any session may publish a refreshed mirror with no ask, buyer full names
included. A mirror-only PR (whole diff under `demo-assets/mirror/`), opened by the weekly script or
by any session after `make demo-mirror`, merges with no ask once `assert_scrubbed` passed and CI is
green. The script fences its own PR: it refuses to merge a diff touching any other path, and never
uses `--admin`. A session checks its own diff. The grant does not lift the hold on the weekly job
(`docs/notes/demo-mirror-frozen.md`), and it covers no other PR. The grant is recorded in D042's
grant terms too.
