import type { Page, Locator } from '@playwright/test'
import { stubStore } from './shell'

import type {
  CodeEntry,
  CodeLedger,
  LiveListing,
  MatchState,
  OrderLineProgress,
  OrderRow,
  OrdersPayload,
  PickRow,
  Place,
  ProductHistoryPayload,
  ResolvedLine,
  ResolvedOrder,
  ShippingBatch,
  ShippingRow,
  SlabDetail,
  SlabList,
  SlabRow,
  SlabSnapshot,
  WalkPlan,
} from '../src/types'

/* THE BUILDER FUNCTIONS `run-panel.spec.ts`, `orders.spec.ts` AND `shipping.spec.ts` ALREADY
 * WROTE, MOVED HERE SO A FOURTH AND FIFTH FILE CAN REUSE THEM RATHER THAN INVENT A COMPETING
 * SHAPE (D284: the sweep needs one shared fixture set).
 *
 * `app/tests/text-checks.spec.ts` renders `#/runs`,
 * `#/orders`, `#/shipping` and `#/codes` off `sealEveryTest({ store: true,
 * cards: 122 })` alone, which draws no run, no order, no export and no code
 * for any of the four — so a check run only against that state never sees the busiest
 * screen a real store draws, and a repeated sentence or a machine word landing in a populated
 * list could pass unseen. This module is what those routes' POPULATED fixtures are built
 * from: the same shapes `run-panel.spec.ts`'s `runRow`, `orders.spec.ts`'s `place`/`pick`/
 * `line`/`order`/`payloadOf` and `shipping.spec.ts`'s `row`/`batchOf` already prove render
 * correctly, plus `codeEntry`/`codeLedgerOf`, for what no existing spec seeds at all.
 *
 * EVERY SPEC THAT NEEDS ONE OF THESE SHAPES IMPORTS FROM HERE INSTEAD OF DEFINING ITS OWN
 * COPY. A second copy of `runRow` anywhere else is exactly the drift this repo's own rule
 * against a second implementation warns about — see `pipeline/join.py:number_index_key` in
 * `CLAUDE.md`, the same argument one register down.
 */

/* ---------------------------------------------------------------------------- the runs */

/** One run row, in the shape `GET /pipeline/runs` answers with — `run-panel.spec.ts`'s own
 *  fixture, moved here whole. See that file for why each field is what it is; nothing about
 *  the shape changed in the move. */
export function runRow(overrides: Record<string, unknown> = {}) {
  return {
    run: '2026-08-24-box9-01',
    path: '/tmp/runs/2026-08-24-box9-01',
    capture_dir: '/tmp/captures/cards/box9',
    scope: { box: 9, whole_box: true, cards: null },
    box: 9,
    box_name: null,
    live: false,
    pid: null,
    phase: 'join',
    batch_ids: ['msgbatch_x'],
    collected: true,
    joined: false,
    counts: {},
    usage: { input_tokens: 290470, output_tokens: 3761, cost_usd: 0.154638 },
    current_model: true,
    ...overrides,
  }
}

/** Several real-shaped runs across a few boxes and phases, so `#/runs` draws its list rather
 *  than the empty "no runs yet" state — reasoning, review, and a spent one. */
export function severalRuns(): unknown[] {
  return [
    runRow({
      run: '2026-09-10-box9-01',
      box: 9,
      box_name: null,
      phase: 'join',
      collected: true,
      joined: false,
      counts: { queued: 3 },
    }),
    runRow({
      run: '2026-09-09-box12-01',
      box: 12,
      box_name: 'codes',
      path: '/tmp/runs/2026-09-09-box12-01',
      capture_dir: '/tmp/captures/cards/box12',
      scope: { box: 12, whole_box: true, cards: null },
      phase: 'emit',
      collected: true,
      joined: true,
      counts: { listed: 44, sub_threshold: 6 },
      usage: { input_tokens: 41220, output_tokens: 612, cost_usd: 0.0206 },
    }),
    runRow({
      run: '2026-08-22-box1-03',
      box: 1,
      box_name: null,
      box_bid: null,
      box_former: true,
      path: '/tmp/runs/2026-08-22-box1-03',
      capture_dir: '/tmp/captures/cards/box1',
      scope: { box: 1, whole_box: true, cards: null },
      phase: 'identifying',
      live: true,
      pid: 5150,
      collected: false,
      joined: false,
      usage: {},
    }),
  ]
}

/** Stub `GET /pipeline/runs` with a populated list, so `#/runs`'s list state (no run opened)
 *  draws several real rows instead of the "no runs yet" empty state. Every OTHER route `#/runs`
 *  reads — `/boxes`, `/games`, `/search`, `/inventory`, `/pipeline/submissions` — is already
 *  answered by `shell.ts:stubStore`; this is the one route that fixture leaves empty. */
export async function seedPopulatedRuns(page: Page): Promise<void> {
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ runs: severalRuns() }),
    }),
  )
}

/* ------------------------------------------------------------------ the free reader */

/** What `GET /pipeline/match` answers, in the shape the route returns: the free reader is
 *  prepared (model on disk, an index built by it). A case that wants another state overrides the
 *  fields it means, so "not prepared" is `matchState({ ready: false, index_present: false })`
 *  and nothing else about the answer is a second copy of a shape. */
export function matchState(overrides: Partial<MatchState> = {}): MatchState {
  return {
    model_present: true,
    model_ok: true,
    model_bytes: 371_700_983,
    index_present: true,
    index_current: true,
    ready: true,
    fingerprints: 52000,
    no_image: 120,
    sets: 310,
    running: false,
    runtime_missing: false,
    progress: null,
    model_url: 'https://github.com/swlshiv/banchi/releases/download/matcher-model-1/marqo-b-image.onnx',
    margin_min: 0.04,
    floor_min: 0.69,
    ...overrides,
  }
}

/** The preflight total's free-reader fields, all absent: what a paid quote carries. Spread it into
 *  a `total` so a fixture cannot forget one of the seven (a free quote reads `unread` with
 *  `Object.entries`, and a missing one crashes the sheet rather than failing a case). */
export const NO_FREE_FIELDS = {
  matcher_read: null,
  can_read: null,
  free_read: null,
  second_look: null,
  second_look_measured: null,
  unread: {},
  ceiling_usd: null,
} as const

/** Stub `GET /pipeline/match`, the free reader's state, which the Identify sheet reads when it opens.
 *  Free, writes nothing. `POST /pipeline/match/prepare` is NOT answered here: it downloads, and a spec
 *  that presses Prepare stubs it itself, so the seal reports any spec that reaches it by accident. */
export async function stubMatchState(page: Page, state: MatchState = matchState()): Promise<void> {
  await page.route(/\/pipeline\/match$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) }),
  )
}

/* -------------------------------------------------------------------------- the orders */

/** A position block with every field the server sends — `orders.spec.ts`'s own `place`. */
export function place(over: Partial<Place> = {}): Place {
  const base: Place = {
    label: 'Box 3, Section 2, Card 17',
    located: true,
    box: 3,
    index: 21,
    slot: 17,
    section: 2,
    card: 17,
    box_name: 'RB Epics',
    section_start: 12,
    section_end: null,
    box_total: 133,
    fraction: 0.13,
    neighbors: null,
    section_gaps: 0,
  }
  return { ...base, ...over }
}

/** One copy the resolver offered — `orders.spec.ts`'s own `pick`. */
export function pick(over: Partial<PickRow> = {}): PickRow {
  const base: PickRow = {
    box: 3,
    index: 21,
    capture_id: 'cap-a',
    source: 'card',
    run: null,
    card_name: 'Volcanion',
    card_number: '025',
    condition: 'Near Mint',
    state: 'listed',
    held_by: null,
    place: place(),
  }
  return { ...base, ...over }
}

/** One resolved line — `orders.spec.ts`'s own `line`. */
export function line(over: Partial<ResolvedLine> = {}): ResolvedLine {
  const base: ResolvedLine = {
    order: 'A2FFC195-0000F4-006AC',
    order_key: 'TCGplayer:A2FFC195-0000F4-006AC',
    sku: '9191486',
    reason: 'resolved',
    wanted: 1,
    owed: 1,
    fulfilled: 1,
    outstanding: 0,
    on_hand: 1,
    sold: 0,
    retired: 0,
    pooled: 0,
    line: {
      sku: '9191486',
      quantity: 1,
      name: 'Volcanion',
      number: '025',
      printing: 'Normal',
      condition: 'Near Mint',
      rarity: 'Rare',
      unit_price: '1.24',
      kind: 'single',
    },
    picks: [pick()],
  }
  return { ...base, ...over }
}

/** The progress rows of a one-line order, stated from its totals: the one row `_order_progress`
 *  builds for the line. A case that states `wanted`/`recorded` passes this as `progress` too, so
 *  no row says "1 wanted, 0 recorded" under an order stated as done. */
export function progressOf(totals: { wanted: number; recorded: number }): OrderLineProgress[] {
  const { wanted, recorded } = totals
  return [
    {
      sku: '9191486',
      wanted,
      recorded,
      outstanding: Math.max(0, wanted - recorded),
      over: Math.max(0, recorded - wanted),
      copies: [],
      at: null,
      by_hand: 0,
      reason: null,
      declared_kind: null,
      closed_at: null,
      closed_reason: null,
    },
  ]
}

/** One order row — `orders.spec.ts`'s own `order`. */
export function order(over: Partial<OrderRow> = {}): OrderRow {
  const base: OrderRow = {
    key: 'TCGplayer:A2FFC195-0000F4-006AC',
    source: 'TCGplayer',
    number: 'A2FFC195-0000F4-006AC',
    placed_at: '2026-08-29T10:00:00+00:00',
    status: 'Ready to ship',
    first_seen: '2026-08-30T09:00:00+00:00',
    changed_at: null,
    buyer: 'Ada Lovelace',
    wanted: 1,
    recorded: 0,
    open: true,
    terminal: false,
    lines: [line().line],
    progress: progressOf({ wanted: 1, recorded: 0 }),
  }
  return { ...base, ...over }
}

/** The whole `GET /orders` payload, tallied from the lines rather than restated beside them —
 *  `orders.spec.ts`'s own `payloadOf`. */
export function payloadOf(orders: OrderRow[], resolved: ResolvedOrder[]): OrdersPayload {
  const all = resolved.flatMap((one) => one.lines)
  const tally = (reason: ResolvedLine['reason']) => all.filter((one) => one.reason === reason).length
  return {
    summary: `${orders.length} order${orders.length === 1 ? '' : 's'}`,
    orders,
    resolution: {
      orders: resolved,
      counts: {
        resolved: tally('resolved'),
        short: tally('short'),
        no_copies_on_hand: tally('no_copies_on_hand'),
        sku_unknown: tally('sku_unknown'),
        sku_unseen: tally('sku_unseen'),
        not_a_single: tally('not_a_single'),
      },
    },
  }
}

/** The parcel name (D193) per order number. A key left out leaves that order's `ship_to` unset,
 *  which is what every case that does not ask for one gets; `null` says the feed named none. */
export type ShipToByOrder = Partial<Record<string, string | null>>

/** The `ship_to` field an order or a shipping row takes from `ShipToByOrder`, or nothing at all when
 *  the map does not name that order, so an unnamed one carries no `ship_to` key on the wire. */
function shipToOver(map: ShipToByOrder, number: string): { ship_to?: string | null } {
  return number in map ? { ship_to: map[number] } : {}
}

/** A few open orders with different buyers, statuses and reasons, so `#/orders` draws a real
 *  list rather than "0 orders". Three orders: one fully resolved, one short on hand, one with
 *  no buyer name (D20's optional field, one register up). `ship_to` names the parcel name of any
 *  of them, by order number, for a case that wants the Ship To line drawn. */
export function severalOrders(ship_to: ShipToByOrder = {}): OrdersPayload {
  const shortLine = line({
    order: 'B31A0C7D-0001A2-00311',
    order_key: 'TCGplayer:B31A0C7D-0001A2-00311',
    sku: '9191210',
    reason: 'short',
    wanted: 3,
    owed: 3,
    fulfilled: 1,
    outstanding: 2,
    on_hand: 1,
    line: {
      sku: '9191210',
      quantity: 3,
      name: 'Eiscue',
      number: '112',
      printing: 'Normal',
      condition: 'Near Mint',
      rarity: 'Common',
      unit_price: '0.49',
      kind: 'single',
    },
    picks: [pick({ box: 5, index: 1, capture_id: 'cap-b', card_name: 'Eiscue', card_number: '112' })],
  })
  const noBuyerLine = line({
    order: 'C99E4410-0002B8-004F0',
    order_key: 'TCGplayer:C99E4410-0002B8-004F0',
    sku: '8937370',
    line: {
      sku: '8937370',
      quantity: 1,
      name: 'Thievul',
      number: '090',
      printing: 'Normal',
      condition: 'Near Mint',
      rarity: 'Uncommon',
      unit_price: '0.60',
      kind: 'single',
    },
    picks: [pick({ box: 9, index: 1, capture_id: 'cap-c', card_name: 'Thievul', card_number: '090' })],
  })

  const resolvedOrder = order(shipToOver(ship_to, 'A2FFC195-0000F4-006AC'))
  const shortOrder = order({
    key: 'TCGplayer:B31A0C7D-0001A2-00311',
    number: 'B31A0C7D-0001A2-00311',
    ...shipToOver(ship_to, 'B31A0C7D-0001A2-00311'),
    buyer: 'Grace Hopper',
    status: 'Awaiting shipment',
    wanted: 3,
    recorded: 1,
    lines: [shortLine.line],
    progress: [
      {
        sku: '9191210',
        wanted: 3,
        recorded: 1,
        outstanding: 2,
        over: 0,
        copies: [],
        at: null,
        by_hand: 0,
        reason: null,
        declared_kind: null,
        closed_at: null,
        closed_reason: null,
      },
    ],
  })
  const noBuyerOrder = order({
    key: 'TCGplayer:C99E4410-0002B8-004F0',
    number: 'C99E4410-0002B8-004F0',
    ...shipToOver(ship_to, 'C99E4410-0002B8-004F0'),
    buyer: null,
    status: 'Ready to ship',
    lines: [noBuyerLine.line],
    progress: [
      {
        sku: '8937370',
        wanted: 1,
        recorded: 0,
        outstanding: 1,
        over: 0,
        copies: [],
        at: null,
        by_hand: 0,
        reason: null,
        declared_kind: null,
        closed_at: null,
        closed_reason: null,
      },
    ],
  })

  return payloadOf([resolvedOrder, shortOrder, noBuyerOrder], [
    { key: resolvedOrder.key, number: resolvedOrder.number, complete: false, outstanding: 1, lines: [line()] },
    { key: shortOrder.key, number: shortOrder.number, complete: false, outstanding: 2, lines: [shortLine] },
    { key: noBuyerOrder.key, number: noBuyerOrder.number, complete: false, outstanding: 1, lines: [noBuyerLine] },
  ])
}

/** THE WALK'S OWN PLAN, over `severalOrders()`'s FIRST order — `resolvedOrder = order()`, the
 *  default fixture's Volcanion / box 3 / index 21 / `cap-a` — which is the one that selects
 *  itself on landing (§13's own fallback-to-first-shown rule): the walk pane is real screen
 *  area on `#/orders` now (`docs/specs/order-walk-plan.md` §13), so a ceiling pinned without it
 *  would bound the screen MINUS the pane it added, not the screen. */
export function severalOrdersWalkPlan(): WalkPlan {
  const p = place()
  return {
    cost: 'default',
    stops: [
      {
        key: `box/${p.box}/section/${p.section}`,
        box: p.box,
        box_name: p.box_name,
        section: p.section,
        section_name: null,
        pooled: false,
        game: null,
        game_display: null,
        order: 1,
        span: { start: p.section_start, end: p.section_end },
        box_total: p.box_total,
        takes: [
          {
            sku: '9191486',
            name: 'Volcanion',
            number_display: '025',
            set: null,
            rarity: null,
            condition: 'Near Mint',
            wanted: 1,
            for: [{ key: 'TCGplayer:A2FFC195-0000F4-006AC', number: 'A2FFC195-0000F4-006AC', buyer: 'Ada Lovelace', owed: 1 }],
            copies: [
              {
                key: `${p.box}/${p.index}`,
                state: 'identified',
                has_photo: false,
                capture_id: 'cap-a',
                cid: null,
                place: p,
                here: true,
              },
            ],
          },
        ],
      },
    ],
    shortfall: [],
    counts: { stops: 1, boxes: 1, copies: 1, sections_considered: 1, sections_candidate: 1, exact: true, solve_ms: 4 },
  }
}

/** Stub `GET /orders` with several real orders, so `#/orders` draws its populated list — and
 *  `POST /orders/walk-plan`, which the sole selected buyer's walk now fetches on landing
 *  (§13: selecting a buyer starts it at once, no separate press). */
export async function seedPopulatedOrders(page: Page, ship_to: ShipToByOrder = {}): Promise<void> {
  await page.route(/\/orders$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(severalOrders(ship_to)),
    }),
  )
  await page.route(/\/orders\/walk-plan$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(severalOrdersWalkPlan()),
    }),
  )
  /* `POST /orders/picks` ANSWERS EVERY KEY THE LEDGER HOLDS, the way `do_order_picks` does.
   * `shell.ts:stubStore`'s own answer is `{ orders: [] }`, right for its empty ledger and
   * wrong for this one: these three orders ARE held. MEASURED 2026-09-24: with the empty
   * answer, `#/orders` re-asks for the missing keys without end (4,934 requests in 10s), so
   * the screen never settles. That loop is a product defect for the orders lane (the screen
   * re-asks forever for a key the answer leaves out), recorded in `D284`. */
  await page.route(/\/orders\/picks$/, (route) => {
    const asked = new Set<string>((route.request().postDataJSON() as { keys?: string[] } | null)?.keys ?? [])
    const held = severalOrders().resolution.orders.filter((one) => asked.has(one.key))
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ orders: held }),
    })
  })
}

/* ------------------------------------------------------------------------- the shipping */

/** One shipping row — `shipping.spec.ts`'s own `row`. */
export function shippingRow(over: Partial<ShippingRow> = {}): ShippingRow {
  const base: ShippingRow = {
    order: 'A2FFC195-0000F4-006AC',
    lane: 'parcel',
    reason: 'value_at_threshold',
    certain: true,
    value: '1750.00',
    weight_per_item_oz: null,
    item_count: 1,
    stamp: null,
  }
  return { ...base, ...over }
}

/** The batch, tallied from the rows rather than restated beside them — `shipping.spec.ts`'s
 *  own `batchOf`. */
export function batchOf(rows: ShippingRow[], over: Partial<ShippingBatch> = {}): ShippingBatch {
  const count = (lane: ShippingRow['lane']) => rows.filter((one) => one.lane === lane).length
  const base: ShippingBatch = {
    /* `shipping.spec.ts`'s own constant, kept as the default here too — that file's cases
       assert this literal id in a download `href` and a `DELETE` path without overriding it,
       so a different default here would be a second batch id quietly disagreeing with the
       first. */
    batch: 'b-2026-08-30-01',
    name: 'TCGplayer_ShippingExport_20260830.csv',
    expires_in: 1800,
    shipments: rows.length,
    rows,
    lane_counts: {
      envelope: count('envelope'),
      parcel: count('parcel'),
      unjudged: count('unjudged'),
    },
    reason_counts: {
      value_at_threshold: rows.filter((one) => one.reason === 'value_at_threshold').length,
      non_card_signal: rows.filter((one) => one.reason === 'non_card_signal').length,
      cards_only: rows.filter((one) => one.reason === 'cards_only').length,
      no_weight_data: rows.filter((one) => one.reason === 'no_weight_data').length,
      no_value_data: rows.filter((one) => one.reason === 'no_value_data').length,
      sub_single_weight: rows.filter((one) => one.reason === 'sub_single_weight').length,
      outside_us: rows.filter((one) => one.reason === 'outside_us').length,
    },
    parcel_count: count('parcel'),
    file: { name: 'pirateship-import.csv', bytes: 2048 },
    stamps: null,
  }
  return { ...base, ...over }
}

/** Rows in all three lanes — envelope, parcel, unjudged — with a certain, an inferred and an
 *  abstained reason among them, so `#/shipping`'s populated state draws every lane it can. */
export function threeLaneBatch(ship_to: ShipToByOrder = {}): ShippingBatch {
  return batchOf([
    shippingRow({
      order: 'A2FFC195-0000F4-006AC',
      lane: 'envelope',
      reason: 'cards_only',
      certain: true,
      value: '4.20',
      weight_per_item_oz: '0.1800',
      item_count: 3,
      ...shipToOver(ship_to, 'A2FFC195-0000F4-006AC'),
    }),
    shippingRow({
      order: 'B31A0C7D-0001A2-00311',
      lane: 'parcel',
      reason: 'non_card_signal',
      certain: false,
      value: '12.40',
      weight_per_item_oz: '2.5000',
      item_count: 1,
      ...shipToOver(ship_to, 'B31A0C7D-0001A2-00311'),
    }),
    shippingRow({
      order: 'C99E4410-0002B8-004F0',
      lane: 'unjudged',
      reason: 'no_weight_data',
      certain: false,
      value: '18.00',
      weight_per_item_oz: null,
      item_count: 2,
      ...shipToOver(ship_to, 'C99E4410-0002B8-004F0'),
    }),
  ])
}

/** A real `File` for the drop zone, the way `shipping.spec.ts:readExport` builds one — a CSV
 *  body with no meaning of its own, since the route that would parse it is stubbed. */
export const SHIPPING_EXPORT_CSV = 'Order #,FirstName\nA2FFC195-0000F4-006AC,Ada\n'

/** Stub the shipping upload route with a three-lane batch. Registering the stub alone does not
 *  populate the screen — `#/shipping` fetches nothing on mount (`shipping.spec.ts`'s own
 *  header), so the caller must still hand the screen a file through the drop zone, the way
 *  `readExport` does, before counting words. */
export async function seedPopulatedShipping(page: Page, ship_to: ShipToByOrder = {}): Promise<void> {
  await page.route(/\/shipping\/batches$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(threeLaneBatch(ship_to)),
    }),
  )
}

/* ---------------------------------------------------------------------------- the codes */

/** One code, in the shape `GET /codes` answers with. No existing spec seeds this route
 *  richly — `#/codes` has no dedicated spec yet — so this is a fresh fixture rather than an
 *  extraction, built off `types.ts:CodeEntry`'s own field list. */
export function codeEntry(over: Partial<CodeEntry> = {}): CodeEntry {
  const base: CodeEntry = {
    code: 'ME01-AB12-CD34-EF56',
    state: 'held',
    product: 'booster',
    product_display: 'Booster pack',
    premium: false,
    set_hint: 'ME01',
    box: 12,
    index: 1,
    photo: 'photos/12/1.jpg',
    source: 'scan',
    scanned_at: '2026-09-10T12:00:00+00:00',
    state_at: '2026-09-10T12:00:00+00:00',
    order_id: null,
    buyer: null,
    delivered_at: null,
    dead_reason: null,
    well_formed: true,
    duplicate_positions: [],
  }
  return { ...base, ...over }
}

/** A handful of codes across both lanes, so `#/codes` draws its tier table and lane counts
 *  instead of the zero-code empty state. */
export function severalCodes(): CodeEntry[] {
  return [
    codeEntry({ code: 'ME01-AB12-CD34-EF56', product: 'booster', product_display: 'Booster pack', premium: false }),
    codeEntry({
      code: 'ME01-1234-5678-90AB',
      box: 12,
      index: 2,
      photo: 'photos/12/2.jpg',
      product: 'etb',
      product_display: 'Elite Trainer Box',
      premium: true,
    }),
    codeEntry({
      code: 'ME01-9988-7766-5544',
      box: 12,
      index: 3,
      photo: 'photos/12/3.jpg',
      state: 'delivered',
      order_id: 'A2FFC195-0000F4-006AC',
      buyer: 'Ada Lovelace',
      delivered_at: '2026-09-11T09:00:00+00:00',
    }),
  ]
}

/** The whole `GET /codes` ledger, tallied from the entries rather than restated beside them. */
export function codeLedgerOf(entries: CodeEntry[]): CodeLedger {
  /* The server tallies the lanes and the products over held codes only, and a held code with no
     product is its own last row (`codes/products.py` `summarize`). */
  const held = entries.filter((one) => one.state === 'held')
  const byProduct = new Map<string, { product: string; display: string; premium: boolean; count: number }>()
  for (const one of held) {
    const key = one.product ?? 'unclaimed'
    const existing = byProduct.get(key)
    if (existing) existing.count += 1
    else
      byProduct.set(key, {
        product: key,
        display: one.product === null ? 'No product claim' : (one.product_display ?? one.product),
        premium: one.premium,
        count: 1,
      })
  }
  const lanes = { bulk: 0, premium: 0, unclaimed: 0 }
  for (const one of held) {
    if (one.product === null) lanes.unclaimed += 1
    else if (one.premium) lanes.premium += 1
    else lanes.bulk += 1
  }
  const counts: Record<string, number> = {}
  for (const one of entries) counts[one.state] = (counts[one.state] ?? 0) + 1
  return {
    counts,
    total: entries.length,
    lanes,
    by_product: [...byProduct.values()]
      .map((row) => ({ ...row, lane: row.product === 'unclaimed' ? 'none' : row.premium ? 'premium' : 'bulk' }))
      .sort((a, b) => Number(a.lane === 'none') - Number(b.lane === 'none') || Number(b.premium) - Number(a.premium) || b.count - a.count),
    duplicates: entries.filter((one) => one.duplicate_positions.length > 0),
    entries,
    products: [
      { key: 'booster', display: 'Booster pack', premium: false, redeem_limit: 400 },
      { key: 'etb', display: 'Elite Trainer Box', premium: true, redeem_limit: 4 },
      { key: 'other', display: 'Other / unsure', premium: false, redeem_limit: 4 },
    ],
  }
}

/** Stub `GET /codes` and `GET /codes/lots` with a populated ledger, so `#/codes` draws its
 *  tier table and lane chips instead of the zero-code empty state. */
export async function seedPopulatedCodes(page: Page): Promise<void> {
  const entries = severalCodes()
  await page.route(/\/codes$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(codeLedgerOf(entries)),
    }),
  )
  await page.route(/\/codes\/lots$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lots: [] }) }),
  )
}

/* ------------------------------------------------------------------------- the product */

/** `#/product` WITH A SKU, the only state that route draws anything real in. The SKU is
 *  `severalOrders()`'s first line (Volcanion, `9191486`), so the owner's own fill on it comes
 *  off the same `/orders` stub the Orders screen reads, and the page draws both of its marks.
 *  A fresh fixture off `types.ts:ProductHistoryPayload`, not an import of
 *  `product-history.spec.ts`'s own: that file belongs to the product lane. */
export const PRODUCT_SKU = '9191486'

/** The route the three text sweeps append to the nav harvest. `#/product` is off-nav (it is a
 *  deep link by SKU), so no nav or drawer harvest ever returns it. It is kept in this module,
 *  not in a spec, for the reason the roster block below gives. */
export const PRODUCT_ROUTE = `#/product?sku=${PRODUCT_SKU}`

export function productHistory(): ProductHistoryPayload {
  return {
    sku: PRODUCT_SKU,
    product_id: 42,
    name: 'Volcanion',
    set_name: 'Steam Siege',
    condition: 'Near Mint',
    source: 'archive',
    history_begins: '2026-03-01',
    never_sold: false,
    ranges: [
      {
        range: 'month',
        width_days: 1,
        buckets: 4,
        from: '2026-08-26',
        to: '2026-08-29',
        latest_market: '1.31',
        points: [
          { at: '2026-08-26', market: '1.20', quantity: 2, low: '1.05', high: '1.40' },
          { at: '2026-08-27', market: '1.22', quantity: 1, low: '1.10', high: '1.40' },
          { at: '2026-08-28', market: null, quantity: 0, low: null, high: null },
          { at: '2026-08-29', market: '1.31', quantity: 1, low: '1.15', high: '1.52' },
        ],
      },
    ],
  }
}

/** The height a price sits at on a `ProductChart`, read off the chart's own price ticks, so a case
 *  compares a mark with the axis beside it and copies none of the chart's arithmetic. */
export async function priceScale(chart: Locator): Promise<(price: number) => number> {
  const ticks = await chart.locator('text.producthistory-tick-price').evaluateAll((els) =>
    els.map((el) => ({ price: Number((el.textContent ?? '').replace(/[$,]/g, '')), y: Number(el.getAttribute('y')) })),
  )
  const low = ticks[0]!
  const high = ticks[ticks.length - 1]!
  return (price) => low.y + ((price - low.price) / (high.price - low.price)) * (high.y - low.y)
}

/** Every vertex of the market line, in the chart's own units. */
export async function marketVertices(chart: Locator): Promise<{ x: number; y: number }[]> {
  const runs = await chart.locator('polyline.producthistory-market-line').evaluateAll((els) => els.map((el) => el.getAttribute('points') ?? ''))
  return runs.flatMap((run) =>
    run
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [x, y] = (pair.match(/[^,]+/g) ?? []).map(Number)
        return { x: x!, y: y! }
      }),
  )
}

/** THE FLOATING PRICE-HISTORY CARD'S TWO READS, which every price-field focus on `#/pricing` opens on first use:
 *  `GET /pipeline/products/<sku>/history` and `GET /orders` (the owner's sale marks), the same pair
 *  `ProductHistory.tsx` reads. The answers are `productHistory()` and `payloadOf([], [])`, the empty orders
 *  `shell.ts:stubStore` also gives. THE ONE HOME of this pair for the specs that mount `#/pricing` without
 *  `{ store: true }` (`pricing.spec.ts`, `pricing-markdown.spec.ts`). It records nothing: the card is not that
 *  screen's wire. A case that asserts the card's own reads stubs them after this, and the later route wins. */
export async function stubHistoryCard(page: Page): Promise<void> {
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(productHistory()) }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadOf([], [])) }),
  )
}

/** Stub the product's own history read. Its fills come off `seedPopulatedOrders`'s `/orders`,
 *  and its printings switch reads `/search`, which `shell.ts:stubStore` already answers. */
export async function seedPopulatedProduct(page: Page): Promise<void> {
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(productHistory()),
    }),
  )
  // The realized-price read: no sales export given, so the section says so and draws no figure.
  await page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: '0', configured: false }) }),
  )
}

/* ------------------------------------------------------------------------ #/review */

/** One export row, in the loose shape `GET /review/<box>/<index>/catalog` answers with —
 *  this module's other builders take their route's own shape rather than the client's
 *  stricter type, `codeEntry`'s own precedent. */
function catalogRow(sku: string, overrides: Record<string, unknown> = {}) {
  return {
    sku,
    name: 'Calm Rune',
    set: 'Spiritforged',
    number: 'R02',
    condition: 'Near Mint',
    market: '0.10',
    ...overrides,
  }
}

/** Replaces `shell.ts:stubStore`'s own EMPTY catalog answer for the same zero-candidate
 *  entry that stub already seeds, with a WIDE one — D23's own review finding:
 *  `routeSweep.ts:sweepEveryRoute`'s one sweep already visits `#/review` with the catalog
 *  open (`showCatalog` is true whenever an entry carries no candidates, D77), but every
 *  route through this fixture answered zero rows, so "Show N more" and the truncation
 *  notice `CatalogPanel` draws for a wide result never rendered anywhere the sweep's own
 *  text checks (`text-checks.spec.ts`) could
 *  see them. 200 rows delivered against 205 found is the same shape a real egregious search
 *  returns (`CATALOG_EGREGIOUS_LIMIT`, `server/capture_server.py`), so this measures BOTH
 *  new strings in the one state: the reveal button (`revealed < rows.length`) and the
 *  truncation notice (`lookup.truncated`). The queue entry itself is untouched — this only
 *  replaces what the SEARCH answers, the way `stubStore`'s own comment says a populated
 *  catalog answer follows from populating the queue at all. */
export async function seedPopulatedReview(page: Page): Promise<void> {
  /* A PRICED SECOND ENTRY BESIDE `stubStore`'s UNPRICED ONE (the PR 2 screen pass, D221): the
     queue's price column (`.review-row-price`) and the "next" line's price
     (`.review-next-price`) draw a dollar figure only for an entry with a market, and the one
     entry the seal seeds has none. So no sweep ever drew either figure, and both sat in the
     display and UI faces unseen. The first entry is unchanged, so the catalog stays open on it. */
  await page.route(/\/queues$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        review: [
          {
            position: 'Box 2, Section 1, Card 1',
            box: 2,
            index: 1,
            label: 'Box 2, Section 1, Card 1',
            photo: 'photos/2/1.jpg',
            read: { name: 'Volcanion', number: '025', printed_total: '132', set_hint: 'ME01' },
            confidence: null,
            reason: 'no_catalog_row',
            candidates: [],
            first_seen: '2026-09-01T12:00:00+00:00',
            market: null,
            cleared_by_human: false,
          },
          {
            position: 'Box 2, Section 1, Card 2',
            box: 2,
            index: 2,
            label: 'Box 2, Section 1, Card 2',
            photo: 'photos/2/2.jpg',
            read: { name: 'Snorlax', number: '051', printed_total: '132', set_hint: 'ME01' },
            confidence: null,
            reason: 'no_catalog_row',
            candidates: [],
            first_seen: '2026-09-01T12:05:00+00:00',
            market: '4.20',
            cleared_by_human: false,
          },
        ],
        parked: [],
      }),
    }),
  )
  const rows = Array.from({ length: 200 }, (_, at) =>
    catalogRow(String(9139800 + at), { market: `${(at % 9) + 1}.00` }),
  )
  await page.route(/\/review\/\d+\/\d+\/catalog/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        index: 1,
        game: 'riftbound',
        query: 'Volcanion',
        searched: false,
        rows,
        found: 205,
        truncated: true,
      }),
    }),
  )
}

/* ------------------------------------------------------------------------- the roster */

/** The routes `shell.ts:stubStore` leaves empty-ish, each mapped to the seed that
 *  populates it — read by `routeSweep.ts:sweepEveryRoute`, which REGISTERS EVERY SEED ONCE,
 *  before the sweep starts, so every route reads the same populated store at both widths.
 *  (Registering each seed on arrival at its route piled the handlers up in nav order: a route
 *  drawn before `#/orders` at 1440 read the empty ledger, and the same route at 390 read the
 *  full one. That was the whole of the run-to-run variation the first build blamed on a
 *  "seeded-random" fixture. Nothing in this fixture is random.)
 *
 *  DELIBERATELY NOT IN A `*.spec.ts` FILE. `scripts/docs-audit.py`'s `route rosters` row
 *  reconciles a hand-typed list of THREE OR MORE route hashes found in a spec against
 *  `App.tsx`'s `all`/`hotkey` rosters, because that is the shape that goes silently stale —
 *  a sweep that is missing a route walks the routes it has and nothing goes red. This map is
 *  a different thing: it is not a sweep roster (every route is still discovered at run time
 *  off `routesFromNav`), it is which of those discovered routes get a second, richer
 *  seed on top of the small store everything else reads. Keeping it in this module, which the
 *  check does not scan, says that plainly rather than asking the check to special-case a
 *  literal that is not the failure it exists for. */
/* ------------------------------------------------------------------------ pricing */

/** One worklist row, the fields `#/pricing` draws. Two copies of it cover the two drawn
 *  columns a dollar figure sits in: Market and Lowest. */
const NAME_A = 'a'.repeat(64)
const NAME_B = 'b'.repeat(64)

export function pricingRow(
  sku: string,
  name: string,
  market: string,
  low: string,
  place: { box: number; index: number; label: string; cid?: string; capture_id?: string },
) {
  return {
    sku,
    game: 'pokemon',
    name,
    condition: 'Near Mint',
    set_name: 'SV: Prismatic Evolutions',
    bucket: 'listable',
    copies: 1,
    add_to_quantity: 1,
    backstock: 0,
    live_before: 0,
    committed: 0,
    copies_out: 0,
    nothing_to_add: null,
    at_cap: false,
    row: { 'TCGplayer Id': sku, Number: '161/159', Rarity: 'Secret Rare', 'TCG Market Price': market, 'TCG Low Price': low },
    snap: { market, direct_low: null, low, low_with_shipping: null, now: null },
    presets: { market_match: market, market_undercut_5: market, low_undercut_1: low },
    rule_price: market,
    positions: [place],
    listing: null,
    in: [{ run: '2026-09-10-box2-01', add_to_quantity: 1 }],
    claimed_add: 1,
    over_cap: false,
  }
}

/** `#/pricing` WITH ROWS, so the sweep reads its Market and Lowest figures (the coordinator's
 *  R7 note: money-face drew no Market figure, so a Market chip in Inter was never seen). The
 *  corpus is registered first, because `/\/pricing$/` also matches the worklist's path and the
 *  newest handler wins. `extra` appends that many more listable rows after the two, each with
 *  its own SKU, name and place, for a case that walks a long list. */
export async function seedPopulatedPricing(
  page: Page,
  extra = 0,
  live?: LiveListing[] | (() => LiveListing[]),
  /** SKUs the owner has kept off TCGplayer: each is a stored `withheld` answer in the corpus, there from the first read. */
  keptOff: readonly string[] = [],
  /** The group the server files a new copy under, by SKU (`PricingSku.group`). A row named nowhere here arrives with none. */
  groups: Readonly<Record<string, 'needs_you' | 'suggested' | 'at_rule'>> = {},
  /** A new copy's market price by SKU, which the match rule offers as its suggestion. */
  markets: Readonly<Record<string, string>> = {},
): Promise<void> {
  await page.route(/\/pricing$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: {
          policy: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' } },
          skus: Object.fromEntries(keptOff.map((one) => [one, { value: { withheld: 'keeping' } }])),
        },
        path: 'inventory/prices.json',
        revision: 'r0',
      }),
    }),
  )
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        runs: [],
        roster: [],
        skus: [
          pricingRow('8608859', 'Articuno', markets['8608859'] ?? '22.03', '21.98', { box: 2, index: 1, label: 'Box 2, Section 1, Card 1', cid: NAME_A, capture_id: 'cap-2-1' }),
          pricingRow('8608459', 'Dunsparce', '2.06', '1.48', { box: 3, index: 4, label: 'Box 3, Section 2, Card 4', cid: NAME_B, capture_id: 'cap-3-4' }),
          ...Array.from({ length: extra }, (_, i) =>
            pricingRow(`86090${String(i).padStart(2, '0')}`, `Filler ${i + 1}`, '1.50', '1.10', { box: 4, index: i + 1, label: `Box 4, Section 1, Card ${i + 1}`, cid: NAME_A, capture_id: `cap-4-${i + 1}` }),
          ),
        ].map((row) => (groups[row.sku] === undefined ? row : { ...row, group: groups[row.sku] })),
        written_at: {},
        skipped: [],
        asked: [],
        threshold: '0.49',
        floor: '0.49',
        ...(live === undefined ? {} : { live: typeof live === 'function' ? live() : live }),
      }),
    }),
  )
}

/** One send receipt as `server/send_routes.py:_summary` shapes it. */
export function sendSummary(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    stamp: '20260924-120000',
    kind: 'send',
    state: 'waiting',
    at: '2026-09-24T12:00:00+00:00',
    copies: 3,
    prices: 0,
    price_check: null,
    rows: 2,
    published_at: '2026-09-24T12:00:05+00:00',
    check_after: '2026-09-24T12:15:05+00:00',
    checked_at: null,
    check: null,
    trimmed: [],
    trimmed_copies: 0,
    accepted: 2,
    turned_away: 0,
    failure: null,
    unknown: null,
    held: false,
    takeable: 0,
    take_back_after: null,
    files: ['import.csv'],
    taken_back_at: null,
    warning: null,
    prices_left: [],
    moves: [],
    ...over,
    /* THE SERVER SAYS `staged` WHENEVER `unknown.staged` DOES (`_maybe_staged`), and also for a
       press that died mid-push with no `unknown` (round 6, S2). A case names it only for that. */
    staged: over.staged ?? Boolean((over.unknown as { staged?: boolean } | null | undefined)?.staged),
  }
}

/* ------------------------------------------------------------------------- #/slabs */

/** The five certs of `severalSlabs()`. Each is distinctive on purpose: a cert is never on screen
 *  (spec 4.1, 4.8), so a case greps the page for these. `pikachu`'s keeps its leading zeros. */
export const SLAB_CERT = {
  umbreon: '71234508',
  terapagos: '84520917',
  pikachu: '00481923',
  charizard: '61930458',
  mew: '70418266',
} as const

/** One day's read of a slab, in the wire's shape (`types.ts:SlabSnapshot`). The defaults are the
 *  Terapagos slab's. In every row `severalSlabs()` builds, Card Ladder's two confidences are equal
 *  and its two values are not (here the ladder's 405.00 and the estimate's 412.00), so a case can
 *  tell which of the two a figure was read from. A slab that never sold has neither value. */
export function slabSnapshot(over: Partial<SlabSnapshot> = {}): SlabSnapshot {
  return {
    day: '2026-10-14',
    cl_value: '405.00',
    cl_confidence: 4,
    estimated_value: '412.00',
    estimated_confidence: 4,
    last_sale_price: '398.00',
    last_sale_date: '2026-10-14',
    population: 118,
    gem_rate: 0.62,
    speed: {
      twoWeekData: { velocity: 1.5, averagePrice: '401.00' },
      oneMonthData: { velocity: 4, averagePrice: '396.50' },
      oneQuarterData: { velocity: 11, averagePrice: '380.25' },
      sixMonthData: { velocity: 20, averagePrice: '371.00' },
      oneYearData: { velocity: 41, averagePrice: '352.80' },
    },
    ...over,
  }
}

/** What `POST /slabs` stores for a slab that never sold at its grade: no value, never a number
 *  (`server/slabs_routes.py`, `has_sale`). */
const NO_SALE_SNAPSHOT: Partial<SlabSnapshot> = {
  cl_value: null,
  cl_confidence: null,
  estimated_value: null,
  estimated_confidence: null,
  last_sale_price: null,
  last_sale_date: null,
  speed: null,
}

/** One slab in `GET /slabs`. The defaults are a PSA 10 with a label and a sale. */
export function slabRow(over: Partial<SlabRow> = {}): SlabRow {
  return {
    cert: SLAB_CERT.terapagos,
    grader: 'psa',
    label: 'Terapagos ex Special Illustration Rare',
    grade: 'g10',
    added: '2026-09-02',
    snapshot: slabSnapshot(),
    note: null,
    ...over,
  }
}

/** FIVE SLABS, IN THE ORDER THE ROUTE SENDS THEM, WHICH IS THE REVERSE OF THE ORDER THE LEDGER
 *  SORTS THEM TO. The ledger's order is Card Ladder's value, highest first, and a slab with no
 *  sale at its grade last: Umbreon 1200, Terapagos 412, Pikachu 130, Charizard 95.50, Mew (no
 *  sales). `1200.00` against `95.50` is what a sort on the text would get wrong. Pikachu has no
 *  label, which is what a cert not in Card Ladder's index looks like; Mew never sold at its grade.
 *  The four confidences are four different words, and Charizard's is a warning (2 or less). */
export function severalSlabs(): SlabRow[] {
  return [
    slabRow({
      cert: SLAB_CERT.mew,
      grader: 'sgc',
      label: 'Mew ex 151 Special Illustration Rare',
      grade: 'g9',
      added: '2026-10-01',
      snapshot: slabSnapshot({ ...NO_SALE_SNAPSHOT, population: 301, gem_rate: 0.4 }),
      note: 'no sales',
    }),
    slabRow({
      cert: SLAB_CERT.charizard,
      grader: 'beckett',
      label: 'Charizard ex Obsidian Flames Double Rare',
      grade: 'g9_5',
      added: '2026-09-20',
      snapshot: slabSnapshot({
        cl_value: '97.00',
        cl_confidence: 2,
        estimated_value: '95.50',
        estimated_confidence: 2,
        last_sale_price: '91.00',
        last_sale_date: '2026-10-09',
        population: 2210,
        gem_rate: 0.18,
      }),
    }),
    slabRow({
      cert: SLAB_CERT.pikachu,
      grader: 'cgc',
      label: null,
      grade: 'g10',
      added: '2026-09-11',
      snapshot: slabSnapshot({
        cl_value: '128.00',
        cl_confidence: 3,
        estimated_value: '130.00',
        estimated_confidence: 3,
        last_sale_price: '126.00',
        last_sale_date: '2026-10-12',
        population: 640,
        gem_rate: 0.51,
      }),
    }),
    slabRow(),
    slabRow({
      cert: SLAB_CERT.umbreon,
      label: 'Umbreon VMAX Alternate Art Secret',
      grade: 'g10',
      added: '2026-08-15',
      snapshot: slabSnapshot({
        cl_value: '1190.00',
        cl_confidence: 5,
        estimated_value: '1200.00',
        estimated_confidence: 5,
        last_sale_price: '1175.00',
        last_sale_date: '2026-10-13',
        population: 36,
        gem_rate: 0.7,
      }),
    }),
  ]
}

/** The platform each of `slabDetailOf`'s seven sales carries, newest first (spec 4.8). The third has none: the
 *  field is left off, as the route leaves it off a sale Card Ladder gave no platform for. It is inside the newest
 *  five, and not the second (the sale with no link), so no sale lacks both. */
export const SLAB_SALE_PLATFORMS: ReadonlyArray<string | null> = ['eBay', 'Goldin', null, 'Heritage', 'Fanatics Collect', 'eBay', 'Whatnot']

/** `GET /slabs/<grader>/<cert>`: the row's own snapshot on three days, seven sales newest first
 *  (the second has no link; only the newest five are on screen) and a three-grade ladder. No
 *  field holds the cert except `slab.cert`, which a screen never draws. A slab that never sold
 *  has no sales and a note, as the route sends it. */
export function slabDetailOf(row: SlabRow, over: Partial<SlabDetail> = {}): SlabDetail {
  const sold = row.note === null
  const snapshot = row.snapshot
  const ladder = ['g8', 'g9', 'g10'].map((grade, at) => ({
    grade,
    label: `${row.grader.toUpperCase()} ${at + 8}`,
    cl_value: sold ? (20 + at * 30).toFixed(2) : null,
    cl_confidence: sold ? 3 : null,
  }))
  return {
    slab: { cert: row.cert, grader: row.grader, label: row.label, grade: row.grade, added: row.added },
    snapshots: snapshot === null ? [] : [{ ...snapshot, day: '2026-10-12' }, { ...snapshot, day: '2026-10-13' }, snapshot],
    sales: sold
      ? Array.from({ length: 7 }, (_, at) => {
          const id = `sale-${at + 1}`
          const platform = SLAB_SALE_PLATFORMS[at] ?? null
          return {
            id,
            date: `2026-10-${String(14 - at).padStart(2, '0')}`,
            price: (400 - at * 6).toFixed(2),
            ...(platform === null ? {} : { platform }),
            ...(at === 1 ? {} : { url: `https://sales.example.test/lot/${id}` }),
          }
        })
      : [],
    ladder,
    note: sold ? null : 'no sales',
    ...over,
  }
}

/** The `{ error: { code, message } }` envelope every refusal of this app is sent in. */
export const slabRefusal = (code: string, message: string) => ({ error: { code, message } })

/** `GET /slabs` and `GET /slabs/<grader>/<cert>`, answered from `rows`. READS ONLY: any other method
 *  falls through to the seal, so a screen that writes without a spec saying so is named. Called by
 *  `shell.ts:stubStore`, so every spec that sweeps the owner's screens draws a populated ledger; a spec
 *  about the screen registers its own handlers after this, and the newest wins. */
export async function stubSlabs(page: Page, rows: SlabRow[] = severalSlabs()): Promise<void> {
  await page.route(/\/slabs$/, (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const body: SlabList = { slabs: rows }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route(/\/slabs\/[^/]+\/[^/]+$/, (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const [grader, cert] = new URL(route.request().url()).pathname.split('/').slice(-2).map(decodeURIComponent)
    const row = rows.find((r) => r.grader === grader && r.cert === cert)
    return row === undefined
      ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(slabRefusal('slab_unknown', 'That slab is not in the list. Add it by its cert number first.')) })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(slabDetailOf(row)) })
  })
}

/* ------------------------------------------------------------------------- the roster */

/** The routes `shell.ts:stubStore` leaves empty-ish, each mapped to the seed that
 *  populates it — read by `routeSweep.ts:sweepEveryRoute`, which REGISTERS EVERY SEED ONCE,
 *  before the sweep starts, so every route reads the same populated store at both widths.
 *  (Registering each seed on arrival at its route piled the handlers up in nav order: a route
 *  drawn before `#/orders` at 1440 read the empty ledger, and the same route at 390 read the
 *  full one. That was the whole of the run-to-run variation the first build blamed on a
 *  "seeded-random" fixture. Nothing in this fixture is random.)
 *
 *  DELIBERATELY NOT IN A `*.spec.ts` FILE. `scripts/docs-audit.py`'s `route rosters` row
 *  reconciles a hand-typed list of THREE OR MORE route hashes found in a spec against
 *  `App.tsx`'s `all`/`hotkey` rosters, because that is the shape that goes silently stale —
 *  a sweep that is missing a route walks the routes it has and nothing goes red. This map is
 *  a different thing: it is not a sweep roster (every route is still discovered at run time
 *  off `routesFromNav`), it is which of those discovered routes get a second, richer
 *  seed on top of the small store everything else reads. Keeping it in this module, which the
 *  check does not scan, says that plainly rather than asking the check to special-case a
 *  literal that is not the failure it exists for. */
export const POPULATED_ROUTE_SEEDS: Record<string, (page: Page) => Promise<void>> = {
  '#/runs': seedPopulatedRuns,
  '#/orders': seedPopulatedOrders,
  '#/shipping': seedPopulatedShipping,
  '#/codes': seedPopulatedCodes,
  [PRODUCT_ROUTE]: seedPopulatedProduct,
  '#/review': seedPopulatedReview,
  '#/pricing': seedPopulatedPricing,
}


/* THE MATCHED COUNTER'S WIRE CONTRACT (owner ruling: a third head counter, "matched").
 *   GET /pipeline/match/sweep?keys=<csv of this sitting's position keys, e.g. 3/1,3/2>
 *     -> { on, running, blocked, matched, matched_here }
 *   `matched_here` is how many of the named keys carry a free-reader row. The screen reads it with
 *   `usePoll`, about 3s while `running` is true and 20s otherwise. Shared by `capture-matched.spec.ts`
 *   and the stability row, so the two read one fixture. */
export type Sweep = { on: boolean; running: boolean; matchedHere: number; asked: string[] }

const sittingCard = (index: number) => ({
  box: 3,
  index,
  key: `3/${index}`,
  label: `Box 3, Section 1, Card ${index}`,
  section: 1,
  card: index,
  new_box: index === 1,
  created: true,
  photo: `/tmp/3-${index}.jpg`,
  capture_id: null,
  place: { box_total: index },
  captured_at: '2026-09-25T12:00:00+00:00',
  set_hint: null,
  metadata_finish: null,
  game: 'pokemon',
  state: 'captured',
})

/** A sitting of `n` captured cards, and a sweep route the test steers through the returned object. */
export async function stubMatched(page: Page, n: number, start: Partial<Sweep> = {}): Promise<Sweep> {
  await stubStore(page)
  const sweep: Sweep = { on: true, running: true, matchedHere: 0, asked: [], ...start }
  await page.route(/\/capture\/sitting$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ open: true, gap_minutes: 30, cards: Array.from({ length: n }, (_, i) => sittingCard(i + 1)) }),
    }),
  )
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, async (route) => {
    const request = route.request()
    if (request.method() === 'PUT') sweep.on = (request.postDataJSON() as { on: boolean }).on
    else sweep.asked.push(new URL(request.url()).searchParams.get('keys') ?? '')
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        on: sweep.on,
        running: sweep.on && sweep.running,
        blocked: null,
        matched: 500,
        matched_here: sweep.matchedHere,
      }),
    })
  })
  return sweep
}

/** A 1x1 GIF, standing in for the sent bytes. The assertions here are about GEOMETRY and
 *  about which reading was asked for, never about what a photograph looks like — so the
 *  smallest decodable image is the honest fixture, and a real JPEG would be a large constant
 *  nothing reads. It differs per reading so a case can assert the picture CHANGED. */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

/** What `POST /pipeline/crop-preview` answers, in the shape the route really returns.
 *
 *  ONE CARD, WALKED BY `offset`. `rect` is in the ORIGINAL frame's pixels and the screen turns
 *  it into percentages, so the numbers here are chosen to divide cleanly: 216/2160 is 10%, and
 *  1728/2160 is 80%. An assertion that reads the rendered `left` back out is then checking the
 *  mapping rather than restating a magic string.
 *
 *  `band_absent` is the registry's refusal, and it has a fixture because it is a real state
 *  this route shipped without: `pipeline/games.py` holds which bands a game claims and only
 *  `pokemon` claims a number band, so a Riftbound card gets a cut and no strip. */
export function cropPreviewPayload(crop: boolean, maxEdge: number, offset: number, game = 'pokemon') {
  const claimsBand = game === 'pokemon'
  return {
    scope: { box: 9, whole_box: true, cards: null },
    capture_dir: '/tmp/captures/cards/box9',
    crop,
    max_edge: maxEdge,
    total: 543,
    offset,
    sample: {
      box: 9,
      index: offset + 1,
      game,
      frame: [2160, 3840],
      sent: crop ? [859, maxEdge] : [882, maxEdge],
      rect: crop ? [216, 384, 1944, 3456] : null,
      method: 'edges',
      sent_image: `${PIXEL}#${crop ? 'crop' : 'whole'}-${maxEdge}`,
      band_rect: claimsBand ? [59, 931, 800, 1117] : null,
      band_px: claimsBand ? (crop ? [741, 186] : [704, 177]) : null,
      band_absent: claimsBand
        ? null
        : `\`${game}\` claims no number band. \`geometry/crop.py\`'s bands are fractions measured on a Pokemon card.`,
    },
  }
}

/* One run of each kind Past Runs names, all made at one minute, with the name and the count a screen
 * says for it. A run over several boxes has no one box: the server sends how many in `boxes` and, INTERFACE
 * ASSUMED, their names in `box_names` (`harness/tests/t7/emit_pricing.py` pins the same name). */
const namedRun = (over: Record<string, unknown>) =>
  runRow({ created_at: '2026-08-24T14:05:00Z', box_former: false, boxes: null, ...over })

export const NAMED_RUNS = [
  {
    kind: 'over one box',
    row: namedRun({ box_name: 'WB1 R2', photographed: 40, answered: 40, joined: true, counts: { cards_in: 40 } }),
    name: 'WB1 R2',
    count: /(?<!\d)40 [Cc]ards\b/,
    boxes: ['WB1 R2'],
    free: false,
  },
  {
    kind: 'over one ticked card',
    row: namedRun({ run: '2026-08-24-box10-01', box: 10, box_name: 'WB1 R3', scope: { box: 10, whole_box: false, cards: 1 }, photographed: 1, answered: 1 }),
    name: 'WB1 R3',
    count: /(?<!\d)1 Card\b/,
    boxes: ['WB1 R3'],
    free: false,
  },
  {
    kind: 'over three boxes',
    row: namedRun({ run: '2026-08-24-store-01', box: null, box_name: null, scope: null, boxes: 3, box_names: ['WB1 R2', 'WB2 R1', 'WB3 R4'], photographed: 12, answered: 12 }),
    name: 'WB1 R2 and 2 More Boxes',
    count: /(?<!\d)12 [Cc]ards\b/,
    boxes: ['WB1 R2', 'WB2 R1', 'WB3 R4'],
    free: false,
  },
  {
    kind: 'over a deleted box',
    row: namedRun({ run: '2026-08-24-box1-01', box: 1, box_name: 'WB0 R1', box_former: true, scope: { box: 1, whole_box: true, cards: null }, photographed: 7, answered: 7 }),
    name: 'WB0 R1 (Deleted)',
    count: /(?<!\d)7 [Cc]ards\b/,
    boxes: ['WB0 R1'],
    free: false,
  },
  {
    kind: 'with no box',
    row: namedRun({ run: '2026-08-24-store-02', box: null, box_name: null, scope: null, photographed: 3, answered: 3 }),
    name: 'No Box',
    count: /(?<!\d)3 [Cc]ards\b/,
    boxes: [],
    free: false,
  },
  {
    /* The free reader's own run: no scope, no batch, never collected, no usage and no `submitted`. */
    kind: 'of the free reader',
    row: namedRun({ run: '2026-08-24-match-sweep-01', box: 11, box_name: 'WB4 R1', scope: null, batch_ids: [], collected: false, joined: true, phase: 'emit', counts: { cards_in: 5 }, answered: 5, photographed: null, usage: {} }),
    name: 'WB4 R1',
    count: /(?<!\d)5 [Cc]ards\b/,
    boxes: ['WB4 R1'],
    free: true,
  },
]
