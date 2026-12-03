/* THE INVENTORY CARD BUILDERS, ONE HOME for the two inventory-search specs.
 *
 * `card()` is one `InventoryCard` row as `GET /inventory/<box>` sends it. `group()` is one
 * `SearchGroup` as `/search` sends it. Field names are the server's own, in the server's own
 * case (`app/src/types.ts`). A spec asserts what the SCREEN draws over these objects, never
 * what the objects hold.
 *
 * `section` defaults to 1, so a spec that never names one draws the rows it always drew. */

export const NOW = '2026-09-17T12:00:00+00:00'

export function place(box: number, section: number, card: number, boxTotal: number) {
  return {
    located: true,
    label: `Box ${box}, Section ${section}, Card ${card}`,
    box,
    index: card,
    section,
    card,
    box_name: null,
    section_start: 1,
    section_end: null,
    box_total: boxTotal,
    fraction: card,
    neighbors: null,
    section_gaps: 0,
  }
}

/** One `InventoryCard` row, in `GET /inventory/<box>`'s own shape. */
export function card(over: {
  box: number
  index: number
  name: string
  number: string
  sku: string
  condition: string
  setHint?: string | null
  section?: number
}) {
  const section = over.section ?? 1
  return {
    box: over.box,
    index: over.index,
    label: `Box ${over.box}, Section ${section}, Card ${over.index}`,
    section,
    card: over.index,
    place: place(over.box, section, over.index, 5),
    photo: `photos/${over.box}/${over.index}.jpg`,
    set_hint: over.setHint ?? null,
    metadata_finish: 'normal',
    game: 'riftbound',
    rarity_claim: null,
    note: null,
    captured_at: NOW,
    capture_id: `cap-${over.box}-${over.index}`,
    name: over.name,
    number: over.number,
    printed_total: '102',
    confidence: 'high',
    sku: over.sku,
    condition: over.condition,
    state: 'identified',
    state_at: NOW,
    retire_reason: null,
  }
}

/** One `SearchGroup`, built directly rather than derived. A spec's job is to assert the SCREEN
 *  over data the wire has always been able to send, not to re-derive `do_search`'s own
 *  grouping (T7's `check_set_and_rarity` already proves the wire shape against the real route). */
export function group(over: {
  sku: string
  name: string
  number: string
  set: string | null
  rarity: string | null
  condition: string
  key: string
  box: number
  index: number
  setHint?: string | null
  section?: number
}) {
  const section = over.section ?? 1
  return {
    sku: over.sku,
    names: [over.name],
    number: over.number,
    printed_total: '102',
    number_display: `${over.number}/102`,
    set_hint: over.setHint ?? null,
    set: over.set,
    rarity: over.rarity,
    condition: over.condition,
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: 1,
    listable: 1,
    copies: [
      {
        key: over.key,
        state: 'identified',
        state_at: NOW,
        has_photo: true,
        capture_id: `cap-${over.box}-${over.index}`,
        place: place(over.box, section, over.index, 5),
      },
    ],
  }
}
