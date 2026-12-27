# D89 — A sold card's photo is reclaimed deliberately

**`POST /boxes/<box>/photos/reclaim` deletes the photographs of a box's sold cards, keeps every record, and writes the photograph's digest onto the record before the bytes go.** Photographs measure about 1.8 MB each. `captures/` is 2.7 GB for about 1,560 cards, so 100,000 cards would be about 176 GB. If about 95% sell or go out as bulk, and are reclaimed per batch, the retained set is about 9 GB.

This is the second of the two things the owner's 100k plan named as blocking the run.

Ruling: records are permanent. Photographs may be discarded once the card is sold through.

### The operation did not exist, and it is a third shape

`_unlink` ran only in the capture-undo path, which also deletes the RECORD (D10). `sold` and `retired` both keep the photograph (D26). Record kept, photograph reclaimed is the shape between them. It is a new shape, not a softening of either. D10's undo is a card that was never captured. D26's states are a card that left with its evidence intact. This is a card that left, and its evidence is now the digest, not the bytes.

**Sold only, and the boundary is the store's.** A retired card's photograph lets the retirement be questioned later (D26 says so). A card on hand needs its photograph for the pull preview (D6). `Inventory.record_photo_reclaimed` refuses any state but `sold`, with `CardNotSold`. So a caller that bypasses the route cannot reclaim a photograph that a screen still needs. The route filters to sold cards with a photograph on disk before it asks. The sidecar stays. It holds the operator's claims, a few hundred bytes. `identify.sidecar.scan` keys on the photograph, so a sidecar with none beside it is inert.

### What the record keeps, and what D36 gives up

**`photo_sha256` and `photo_reclaimed_at` are set together, by this operation only, and are null while the file is on disk.** While the photograph exists, the file is the fact. A copy of its digest on the record would be a second thing to keep true through D26's re-shoot. Once the bytes are gone, the digest is the only trace of what was photographed. The `photo` path is kept too. So `photo: null` still means "never photographed", and `emit` records such cards. A screen that finds `photo_reclaimed_at` set draws *reclaimed*. That is a different fact from *missing*. One is a store that gave something up on purpose. The other is a store that lost something. `BoxBrowse`'s photo panel says which, with the stamp and the digest.

**D36 made the photograph the truth, and `photo_sha256` the binding between a run and a slot.** A box whose sold photographs are gone can no longer be re-bound that way for those cards. That is given up here on purpose, for cards that have left the box. The cost is smaller than it reads. `cli/resolve.py:realign` reads a reclaimed card as *departed*. The digest on the run record is on no photograph in a box whose other photographs are present. That is the truth: the card sold. T7 holds that outcome. A box reclaimed whole reads as *unverified* and passes through. That is D36's existing answer for a box with nothing to check against.

### It gates, and it is shaped like the release, not the delete

There is no undo. The bytes are gone, and the card is not in hand. So this sits with the whole-box delete under `docs/DESIGN.md`'s "genuinely destructive actions may still gate" clause. The gate is D34's preflight shape. `GET /boxes/<box>/photos` returns the free count. It reports sold cards whose photograph is on disk, and the bytes they hold. It also reports the cards already reclaimed, and the on-hand photographs a reclaim does not touch. The control that fires does not exist until that answer arrives. It is absent, not disabled. Both presses name the box. The wire requires `confirm: true`, for the same reason as the release. The route records a person's decision that these photographs are disposable, so a request must say so on purpose. A second press meets `nothing_to_reclaim`, not a silent zero.

**The press names the count it answers.** The count lists its cards by `cid`, and the press sends that list. A sheet can stand open while another device sells more of the box. Only a card that is in the list and still sold gives up its photograph. A card sold since the count keeps it, and the receipt says how many did. A counted card that came back on hand keeps it too. A press with no list is refused.

**Reachable:** `#/inventory`'s box operations, above the delete and below the release. The control appears only for a box holding a sold card. The route, the client functions, the control, the receipt naming every key, and the panel's reclaimed sentence all shipped together. This meets CLAUDE.md's rule that a route is not a feature.

### What is not built

**No store-wide reclaim.** The plan's shape is per batch. Reclaim each 5,000-card lot as it sells through, so the peak stays near 9 GB rather than climbing to 176 GB. A box is the batch this product has. A whole-store press is one loop over `GET /boxes` away. That holds if the per-box gesture is resented. The history of the box delete shows what a resented gate becomes.

**No probe of the pile.** Neither this entry nor D88 measures whether the 100,000 cards are worth scanning. The 2,000-card probe that decides it is work at the rig, and it needs none of this. At 2,000 cards the JSON store took 25 ms. This is the second half of the plan, built ahead of the first. The owner instructed execution of the plan end to end. The record says so. It does not say the probe was done.
