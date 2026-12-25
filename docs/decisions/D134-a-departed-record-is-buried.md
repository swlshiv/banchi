# D134 — A departed record is buried

**Settled by the owner.** A whole-box merge (D83) carries only the on-hand cards. It left sold and retired records behind, in a box that D10 ruling 3 would then refuse to delete forever. The owner wants a history log, and a screen to read it, because a graveyard is worth having for data. The owner also wants the photographs deleted with the box.

This amends D10's owner ruling 3. Ruling 3 blocked a box's delete while any card in it was sold, retired or listing-held. Those records are history and commitments, not clutter. The rule was right, but its remedy was too small. A departed record's history is lost only if nothing keeps the record when the box goes. So ruling 3 keeps its shape and gets a second door. A sold, retired or moved record no longer blocks the delete. It is **buried** first.

### What is built

1. **`DELETE /boxes/<box>` no longer refuses on a departed record.** `do_delete_box` (`server/capture_server.py`) still refuses `box_not_empty_of_commitments` for an on-hand card that an active listing holds. That is D34's ground, untouched. A card in `master.TERMINAL_STATES` (sold, retired, moved) is no longer a blocker.

2. **A departed record is buried before its files go.** One `buried` event is written per record, carrying it whole. A new route-written event, `BURIED = "buried"`, sits beside `BOX_DELETED` in `SERVER_EVENTS`. It is written through the `_history` call that every other route-level event uses. It sits inside the same `Store.write()` as the record's deletion, so the line and the deletion commit together or not at all. The line carries these fields: `box`, `index`, the box's own name as it stood, `state`, `state_at`, `captured_at`, `capture_id`, `run`, `game`, `name`, `number`, `printed_total`. It also carries `set_hint`, `sku`, `condition`, `rarity_claim`, `product`, `note`, `retire_reason`, `moved_to`, `photo_sha256`, `photo_reclaimed_at`, and `order`. `order` is the order this copy was pulled against, if `Ledger.holder_of(capture_id)` finds one.

   **The digest is computed from the photograph's bytes just before they go.** It is computed the same way D89's reclaim computes it, if the record does not already carry one. A moved tombstone's file already relocated with the transplant at move time. So its digest stays whatever the tombstone already had, usually none.

3. **The photographs go, on the owner's word.** Every departed record's photo and sidecar are unlinked in the same loop that unlinks an on-hand junk card's. That loop follows D10's rule, "files inside the block, photo before sidecar", unchanged. This is a real loss, and it is deliberate. It is named here, not discovered later. What is kept is the digest, not the bytes. This decision makes that trade for every door a card can leave a deleted box through. D89 already made it for a sold card's photograph.

4. **`GET /graveyard` merges two sources into one shape.** A departed card either still stands in a box nobody has deleted, or survives only as a `buried` line. A standing record is a `sold`, `retired` or `moved` record. The route reads it by the indexed `state` column, through three `where()` calls. The buried half is read by `store/db.py:events_named` and `store/session.py:Store.buried()`. The latter is `history()`'s narrower sibling. It is an unindexed scan over the `event = 'buried'` rows, not over the whole log. `do_graveyard` merges both into `_departed_row`'s one shape, newest departure first. The two sources never overlap. A record moves from the first to the second exactly once, when its box is deleted. There is no route back.

5. **No tab, on the owner's word. Buried records live on Inventory's Deleted boxes shelf.** There is no Graveyard tab. `app/src/DeletedBoxes.tsx` draws the shelf at the foot of Inventory's box rail. Its walk groups the records of deleted boxes by the box they sat in. Its record pane is `CardPane`. It reads the buried half of `GET /graveyard`. It is read-only: no photograph (it went with the box), and no control that writes. Sold cards stay on Sales and on Inventory with `In stock only` off. Retired cards stay on Inventory. `#/graveyard` is not a route, and an old link shows the not-found page. `docs/specs/graveyard.md` holds the build.

6. **The Manage box sheet's delete panel draws the new boundary.** `BoxOps.tsx:DeleteBox`'s pre-emptive `Notice` no longer says a sold or retired card refuses the box. It says how many sold or retired records will stay on the Deleted boxes shelf. It names only a listing hold as a real refusal. The success toast's receipt gives the same count. Both read the box's own `sold` and `retired` figures, because `BoxDeleteResult.buried` also counts moved tombstones, and the shelf never shows those.

### What is lost, stated rather than discovered later

**Sale and retirement undo on a deleted box.** Reversing a sale or a retirement is a route over the still-existing record. Once a record is buried, there is no record to reverse, only a line describing what happened. This was already true, because the box could never be deleted while such a record stood. The change is that the box no longer has to stand forever for the undo option to exist. The undo option and the box now go together.

**The departed rows and copies-list entries for that box on `#/inventory`.** A buried record is not a row anywhere a box is rendered. Only the Deleted boxes shelf draws it. A buried sale still counts as a sale of its SKU (`store/master.py` `Inventory`'s `buried_sales`).

**D36's realign by digest, for a run still un-joined over a deleted box.** A moved card's digest and its photograph both travel with the transplant, so realign still works for those. A sold or retired card's digest is kept in the burial line, but the photograph it would be checked against is gone. That is the boundary D89's reclaim already draws, for a sold card whose photograph was reclaimed while its box still stood.

**`next_index` for a deleted box number restarts at 1.** That was already true, and it is unchanged. The rule is "a deleted box is a box the store has never heard of" (D10). This decision only widens which boxes may reach that state. D10's permanent-gap promise holds inside every box that still exists.

### What is recorded rather than mitigated

**Old per-position `sold`/`retired` history lines are not rewritten or removed.** `_state_before_sale` and `_state_before_retirement` scan backwards from the most recent line for a given position key. A box number reused after a delete writes its own newer lines for the same keys, and those readers find the newer lines first. A stale line from a deleted box therefore sits inert beneath a live one. It is not cleaned up. It has the shape that D36's `refuse_reallocated` already treats as a hazard. That hazard is worth refusing a run over, not worth silently repairing.

### Amendment: Moved leaves the Graveyard

A preview found the Graveyard listing the same rows under Moved and under Buried. Measured on a copy of the owner's store: 1,358 departed rows. 264 were `moved`, every one of them out of box 5, later deleted. So all 264 were also `buried`. No `moved` row was ever also sold or retired. **"Buried" is not a way a card left. It means that its old box is gone. A moved card is alive in another box.**

**The owner ruled that Moved leaves the Graveyard.**

This narrows what point 4 above calls a departure. `MOVED` still joins `master.TERMINAL_STATES` (D83, unchanged). A box may still be deleted with a moved tombstone in it, and that tombstone is still buried, as point 2 describes. It is no longer one of the states `GET /graveyard` answers with. A moved record was never a card that left the store. It is a tombstone at its old key. The card is alive at `moved_to`, as sellable as before. Burial still happens to the tombstone when its box goes. The amendment changes which departures `do_graveyard` (`server/capture_server.py`) reads back. It does not change which lines the store writes.

**What changed:**

1. **`GET /graveyard` filters `moved` out of both its sources.** The in-box half reads `master.TERMINAL_STATES` minus `MOVED`. The buried half skips any `buried` event whose `state` is `moved`. A moved record, standing or buried, no longer reaches this route.
2. **A buried record shows as sold or retired, never as a third way a card left.** `buried` is a fact about the box. The screen names the box and never types the pipeline noun "buried" itself (D196).
3. **A moved card is found from the card itself, on `#/inventory`.** `Card.moved_from` (`store/master.py`) was already on the wire, unread by any screen. `CardHero.tsx`'s `CardDetailsSection`, shared by `BoxBrowse.tsx`'s card pane, gains one Provenance fact, "Moved from". It names the old box by name (D259), or "another box" when that box is gone. The fallback is the honest "another box", never the digits.
4. **`docs/specs/` and this entry are the record of the narrowing.**

**What is unchanged:** a moved tombstone is still buried. It still keeps its digest and still loses its photograph. Points 2 and 3 above are untouched. The only door this entry no longer counts as "a departure the graveyard shows" is the one that was never a departure at all.
