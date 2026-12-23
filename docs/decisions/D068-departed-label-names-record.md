# D68 — A departed card's label names its record

**A departed card's label reads box name, Section n, Card m: the place it left.** `pipeline/join.py` `departed_label` composes it, and it is the one composer for departed records (D259, a box is shown only by its name). The card number is `Position.was_card`, where the card would go back. A caller with no layout gets the box name and Card m.

- **A mark says the card left, never a word.** `app/src/PositionLabel.tsx` marks the label as departed, and the stylesheet strikes the figure through and mutes the block. Its `aria-label` speaks the place in the past tense.
- **D58 holds on the wire.** A departed `Place.slot` is null. `app/src/server.ts` `isDeparted` reads `located`, the null `slot` and the label. So it tells a departed card from a box the server could not count, which answers `label: null`.
- **Two departed copies that stood next to each other can read the same place.** They left the same place, and the owner accepts that nothing on screen tells them apart.
- **The store key is only a client fallback.** It stays on the wire (`Place.index`) and in the route path. A walk row whose label names no card draws `B3 #96` (`app/src/BoxBrowse.tsx` `departedSlot`). `app/src/storeKey.ts` spells the key and reads it.
- **A key is never a bare number.** `PositionLabel.tsx` promotes a bare number to the slot figure, which a departed card does not have. `3/96` reads as a printed card number, so the key wears `B`, the one sigil no count carries.
- **A respelling that misses `STORE_KEY` does not fail.** It silently draws the key as a position part.
- **Unchanged forms.** The pooled label ends on `<box>/<index>` (`pipeline/join.py` `place_text`), and pooled records have their own shelf. So does a `no label` fault row. Every `{box}/{index}` that is a map key stays: the inventory map, the photo route and `<index>.jpg`.

### What the screen needs

- **A departed row keeps the bar and the section ruler with the mark removed** (D313, nothing moves unless the person moved it). The mark cannot draw a card that is in no place. The section the copy was in is still a run of slots, so the box stays drawn. The mark eases out rather than being deleted between two frames, and the press that sells a card moves nothing.

**D58 and D41 stand.** No live slot number belongs to a card that has left.

**What would reopen it:** an operator who reads the muted section as a claim that the copy is still in it. The two states are a marked track against an unmarked one.

**D313 carries the stability rule and its guards.** Nothing about them is restated here.
