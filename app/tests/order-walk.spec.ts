// Protects: Undo in the order walk stays on the newest pull and never expires on a clock.
// Governs: D313, D136, D164, D252
import { test, expect, type Page } from '@playwright/test'
import { sealEveryTest, expectSizedPhoto } from './shell'
import { showDoneOnly } from './ordersFilterSheet'
import { line, order, payloadOf, pick, place, progressOf } from './routeFixtures'
import { describeShifts, markNow, readShifts, sumOf, watchShifts } from './layoutShift'
import { heldFocus } from './focusHeld'
import { storeReadsAfter } from './storeReads'

import { afterPaint, settleMotion } from './motionSettled'
import { setViewport } from './phoneSwitch'
import type {
  OrderRow,
  OrdersPayload,
  Place,
  ResolvedLine,
  ResolvedOrder,
  PlaceNeighbor,
  PullResult,
  PullTarget,
  WalkPlan,
  WalkPlanCopy,
  WalkPlanRef,
  WalkPlanShort,
  PullRefresh,
  WalkPlanStop,
  WalkPlanTake,
} from '../src/types'

/* `app/src/OrdersWalkPane.tsx`'s OWN undo, over `docs/specs/undo.md` §2-3 and D164 — NOT the
 * rest of `#/orders`, which `orders.spec.ts` already covers and whose own header explains why
 * this file did not exist until now: the walk's OWN reversal used to be a hole this file did
 * not have to look through, a `UNDO_WINDOW_MS` clock local to the pane. It no longer is one.
 * This file exists for exactly that mechanism and nothing else `orders.spec.ts` already proves.
 *
 * THE DEFECT THIS FIXES. Before this change, `RowAction` dropped a copy's own `Undo` twenty
 * seconds after the pull, clock-timed, whether or not the operator was still mid-walk. That is
 * the shape `docs/specs/undo.md` rules out everywhere: "NO SERVER ANYWHERE ENFORCES A TIME
 * LIMIT... how long an undo stays offered is the screen's business," and §3's own ruling for
 * THIS screen is explicit — "the fast path undoes the newest pull. Anything older is the slow
 * path's job" — a RANK, never a countdown.
 *
 * THE REPLACEMENT. `newestUndoKey` (`OrdersWalkPane.tsx`) tracks which sold copy is newest by
 * `Receipt.at`, and `RowAction` draws `Undo` on that one copy alone, for as long as it stays
 * newest — D164's "the undo stack... counts the sitting," restated over one walk instead of one
 * capture session. An older sold copy draws `Sold`, a dead end IN THIS PANE ON PURPOSE (§4: the
 * way back for it is the card, on `#/inventory`'s own departed row, never a second control here
 * — the owner declined per-copy granularity in the walk).
 *
 * NOTHING ELSE MOVES: what a pull writes, which copy it claims, and what the walk contains are
 * all `Orders.tsx`'s territory and this file does not touch them — every case below asserts
 * only the ROW'S OWN CONTROL, never the wire body a pull sends (`orders.spec.ts` proves that).
 */

const ORDER_NUMBER = 'A2FFC195-0000F4-006AC'
const SKU = '9191486'
const VIEW_ROUTE = '/#/orders'
const VIEW = 'main.orders'
/* A card's cid is its photograph's digest: 64 hex digits (`app/src/server.ts` `PHOTO_CID`). A copy is
 * named by one hex letter, repeated, and its capture id is the same, so its photograph and its aim
 * both resolve. A name that is not a digest draws no photograph at all. */
const cidOf = (letter: string): string => letter.repeat(64)
const CID_A = cidOf('a')
const CID_B = cidOf('b')
const CID_C = cidOf('c')
const CID_D = cidOf('d')

type Wire = { method: string; path: string; body: unknown }

type WalkPlanCopyInput = {
  box?: number
  index?: number
  slot?: number | null
  capture_id?: string | null
  cid?: string | null
  card?: number | null
  label?: string | null
  neighbors?: { prev: PlaceNeighbor | null; next: PlaceNeighbor | null } | null
  box_total?: number
  box_closed?: boolean
  fraction?: number | null
  state?: string
  has_photo?: boolean
  here?: boolean
  key?: string
  place?: Partial<Place>
}

/** `orders.spec.ts`'s own `walkPlanCopy`, restated — not imported, because that file exports
 *  nothing (its own fixtures are private on purpose, one screen's cases beside each other). */
function walkPlanCopy(over: WalkPlanCopyInput = {}): WalkPlanCopy {
  const box = over.box ?? 3
  const index = over.index ?? 21
  const builtPlace = place({
    box,
    index,
    slot: over.slot === undefined ? 17 : over.slot,
    card: over.card === undefined ? 17 : over.card,
    label: over.label === undefined ? 'Box 3, Section 2, Card 17' : over.label,
    section: 2,
    box_name: 'RB Epics',
    section_start: 12,
    section_end: null,
    box_total: over.box_total ?? 133,
    fraction: over.fraction === undefined ? 0.12 : over.fraction,
    neighbors: over.neighbors === undefined ? null : over.neighbors,
    ...over.place,
  })
  return {
    key: over.key ?? `${box}/${index}`,
    state: over.state ?? 'identified',
    has_photo: over.has_photo ?? false,
    capture_id: over.capture_id === undefined ? CID_A : over.capture_id,
    cid: over.cid === undefined ? (over.capture_id === undefined ? CID_A : over.capture_id) : over.cid,
    place: builtPlace,
    here: over.here ?? true,
  }
}

function walkPlanTake(over: Partial<WalkPlanTake> = {}): WalkPlanTake {
  // The default ref's `owed` tracks THIS take's own `wanted` (post-override), not a fixed 1 —
  // a case that raises `wanted` without naming its own `for` (`twoCopyPlan`'s two presses
  // against one order) needs the sole ref to still owe enough for every press `pickOrderFor`
  // makes against it.
  const wanted = over.wanted ?? 1
  const forRef: WalkPlanRef = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: wanted }
  return {
    sku: SKU,
    name: 'Volcanion',
    number_display: '025',
    set: null,
    rarity: null,
    condition: 'Near Mint',
    wanted: 1,
    for: [forRef],
    copies: [walkPlanCopy()],
    ...over,
  }
}

function walkPlanStop(over: Partial<WalkPlanStop> = {}): WalkPlanStop {
  return {
    key: 'box/3/section/2',
    box: 3,
    box_name: 'RB Epics',
    section: 2,
    section_name: null,
    pooled: false,
    game: null,
    game_display: null,
    order: 1,
    span: { start: 12, end: 30 },
    takes: [walkPlanTake()],
    ...over,
  }
}

function walkPlanOf(stops: readonly WalkPlanStop[], shortfall: readonly WalkPlanShort[] = []): WalkPlan {
  const copies = stops.reduce((sum, stop) => sum + stop.takes.reduce((s, take) => s + take.copies.length, 0), 0)
  return {
    cost: 'default',
    stops: [...stops],
    shortfall: [...shortfall],
    counts: {
      stops: stops.length,
      boxes: new Set(stops.filter((s) => !s.pooled).map((s) => s.box)).size,
      copies,
      sections_considered: stops.length,
      sections_candidate: stops.length,
      exact: true,
      solve_ms: 4,
    },
  }
}

/** ONE TAKE, TWO PHYSICAL COPIES, BOTH `here: true` — the shape that puts two rows in the SAME
 *  `CardLocations` panel at once, which is what every case below needs: `wanted: 2` keeps the
 *  walk on this take after the first pull (`advanceAfter` only leaves a take once it is
 *  satisfied), so the second copy's row is still on screen to compare against the first. */
function twoCopyPlan(gone: ReadonlySet<string> = new Set()): WalkPlan {
  /* `gone` names the copies a sale has taken off the server's plan: a sold copy leaves `copies`, and `wanted` and the
     order's `owed` both fall by it (`docs/specs/order-walk-plan.md` §8, the ledger's `outstanding`). With none named the
     plan is exactly the one every existing case is built on. */
  const copies = [
    walkPlanCopy({ box: 3, index: 21, capture_id: CID_A, key: '3/21' }),
    walkPlanCopy({
      box: 5,
      index: 22,
      capture_id: CID_B,
      cid: CID_B,
      key: '5/22',
      slot: 18,
      card: 18,
      label: 'Box 5, Section 2, Card 18',
    }),
  ].filter((copy) => !gone.has(copy.key))
  if (copies.length === 0) return walkPlanOf([])
  return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: copies.length, copies })] })])
}

/** The copies the walk has sold and not undone, as `box/index`. `hooks` goes to `open`: a plan read off `sold` lists no
 *  sold copy, as the server's does (`pipeline/walkplan.py` reads the copies on hand). A plan that still lists one reads to
 *  the walk as a sale taken back on another screen, which drops that sale's receipt. */
function followSales() {
  const sold = new Set<string>()
  const keysOf = (body: unknown) => (body as { targets: PullTarget[] }).targets.map((one) => `${one.box}/${one.index}`)
  return {
    sold,
    hooks: {
      onPull: (body: unknown) => keysOf(body).forEach((key) => sold.add(key)),
      onUndo: (body: unknown) => keysOf(body).forEach((key) => sold.delete(key)),
    },
  }
}

/** `plan` with every box renamed. A case serves this from its Undo on, and waits for the screen to say the new name
 *  (`undoReadDrawn`): the plan read the Undo sends, a moment later, has then landed and is drawn. */
const RENAMED = 'Vintage'
const renamedBoxes = (plan: WalkPlan): WalkPlan => ({
  ...plan,
  stops: plan.stops.map((stop) => ({
    ...stop,
    box_name: RENAMED,
    takes: stop.takes.map((take) => ({ ...take, copies: take.copies.map((copy) => ({ ...copy, place: { ...copy.place, box_name: RENAMED } })) })),
  })),
})
const undoReadDrawn = (page: Page) => expect(page.locator(VIEW), 'the plan read the Undo sends is drawn').toContainText(RENAMED)

/** The place the plan's copy stands at for one pulled target, matched on box, index and capture id.
 *  A target the plan does not hold gets a place with no label, so a toast that reads it says so. */
function placeOfTarget(plan: WalkPlan, target: PullTarget): Place {
  for (const stop of plan.stops) {
    for (const take of stop.takes) {
      for (const copy of take.copies) {
        if (copy.place.box === target.box && copy.place.index === target.index && copy.cid === target.cid) return copy.place
      }
    }
  }
  return place({ box: target.box, index: target.index, label: null, located: false, slot: null, card: null, section: null })
}

/** The answer to one pull or undo: one `places` entry per target in request order, each the place that
 *  copy stood at before the write (`PullResult.places`), read off the plan the walk was served. */
function pullResult(over: Partial<PullResult> = {}, targets: readonly PullTarget[] = [], plan: WalkPlan = twoCopyPlan()): PullResult {
  return {
    undone: false,
    order_key: `TCGplayer:${ORDER_NUMBER}`,
    sku: SKU,
    newly: 1,
    recorded: 1,
    outstanding: 1,
    places: targets.map((target) => placeOfTarget(plan, target)),
    sales: [],
    ...over,
  }
}

/** `owed` is what the two-copy line still owes: 1 once one of its copies is sold. */
function oneOpenOrder(notInBoxes = 2, owed = 2): OrdersPayload {
  return payloadOf(
    [order({ wanted: 2 })],
    [
      {
        key: `TCGplayer:${ORDER_NUMBER}`,
        number: ORDER_NUMBER,
        complete: false,
        outstanding: notInBoxes,
        lines: [line({ wanted: 2, owed, fulfilled: 2 - owed, outstanding: notInBoxes, on_hand: owed, picks: [pick(), pick({ index: 22 })].slice(2 - owed) })],
      },
    ],
  )
}

/** `twoCopyPlan()`'s first copy (`3/21`), in the shape `POST /inventory/copies` answers —
 *  `OrdersWalkPane.tsx`'s `rawCards`, and the ONE thing that makes `currentCard` (and so
 *  `CardDetailsSection`) render at all: without a real card at this key, `row` stays `null`
 *  and the Details panel — and the listing-correction control it may or may not carry — is
 *  never reached, which would make an absence assertion prove nothing. */
const WALK_CARD = {
  box: 3,
  index: 21,
  label: 'Box 3, Section 2, Card 17',
  section: 2,
  card: 17,
  photo: 'photos/3/21.jpg',
  photo_sha256: null,
  photo_reclaimed_at: null,
  set_hint: null,
  metadata_finish: 'normal',
  game: 'pokemon',
  set_name: null,
  rarity: null,
  rarity_claim: null,
  note: null,
  captured_at: '2026-08-22T12:34:00+00:00',
  capture_id: CID_A,
  cid: CID_A,
  name: 'Volcanion',
  number: '025',
  printed_total: null,
  number_display: '025',
  confidence: null,
  sku: SKU,
  condition: 'Near Mint',
  state: 'identified',
  state_at: '2026-08-22T12:34:00+00:00',
  retire_reason: null,
  run: null,
}

/** Land on `#/orders` with a two-copy walk already planned (the sole buyer selects itself on
 *  landing, `docs/specs/order-walk-plan.md` §13) — `open()`'s own `walkPlan`, not a stub called
 *  after, for the reason `orders.spec.ts`'s own `open()` gives at length: the FIRST
 *  `/orders/walk-plan` request fires from inside this call's own render. `plan` and `orders`
 *  default to this file's own fixtures, so every existing case reads exactly as before; A4's own
 *  case below is the one caller that names both. */
/** A fixture one call serves: a value, or a function of what the test has done so far (a sale,
 *  then a re-read of the same route). Every route asks again on each request, so a re-read sees it. */
type Served<T> = T | (() => T)

function served<T>(value: Served<T> | undefined, fallback: () => T): T {
  if (value === undefined) return fallback()
  return typeof value === 'function' ? (value as () => T)() : value
}

async function open(
  page: Page,
  options: {
    /** A function is handed the keys `POST /orders/walk-plan` asked for, so a plan can follow the walked set. */
    plan?: WalkPlan | ((keys: readonly string[]) => WalkPlan)
    orders?: Served<OrdersPayload>
    cards?: Served<Record<string, object>>
    /** Runs when the walk posts a pull, before the answer goes back: a test counts its own sales here. */
    onPull?: (body: unknown) => void
    /** The same for an undo. */
    onUndo?: (body: unknown) => void
    /** `PullResult.refreshed` for the cards a press asked the server to refresh (`body.refresh`). Absent: the answer has none. */
    refreshed?: (refresh: readonly PullRefresh[], undone: boolean) => Place[]
    /** `PullResult.sales`: one entry per target, the card as the write left it. */
    sales?: readonly object[]
    /** A refusal the server gives this pull or undo, as `{ error: { code, message } }` at `status`. Null: the write goes through. */
    refuse?: (body: { undo?: boolean; targets?: PullTarget[] }) => { status: number; code: string; message: string } | null
    /** Holds the two re-reads a write ends with (`GET /orders`, `GET /inventory/copies`) until the promise it returns resolves. */
    holdReads?: () => Promise<void> | null
    /** Holds a pull or undo's answer, by the body it was posted with, until the promise it returns resolves. */
    holdPull?: (body: { undo?: boolean; targets?: PullTarget[] }) => Promise<void> | null
    /** Answers a sale's pull with this failure while it returns non-null: the write did not stand, so the walk drops it. */
    pullFailure?: () => { status: number; body: unknown } | null
  } = {},
): Promise<Wire[]> {
  const ordersAt = () => served(options.orders, oneOpenOrder)
  const planAt = (keys: readonly string[] = []) =>
    withShortfall(typeof options.plan === 'function' ? options.plan(keys) : (options.plan ?? twoCopyPlan()), ordersAt())
  const cardsAt = () => served(options.cards, () => ({ '3/21': WALK_CARD }))
  const wire: Wire[] = []

  await page.route(/\/orders\/pull$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean; targets?: PullTarget[]; refresh?: PullRefresh[] }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    const failure = body.undo === true ? null : (options.pullFailure?.() ?? null)
    if (failure !== null) {
      await route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) })
      return
    }
    // The places are read before the write, as the server answers them: a sale takes its copy out of the plan.
    const places = pullResult({ undone: body.undo === true }, body.targets ?? [], planAt())
    if (body.undo !== true) options.onPull?.(body)
    else options.onUndo?.(body)
    const held = options.holdPull?.(body)
    if (held) await held
    const refusal = options.refuse?.(body) ?? null
    if (refusal !== null) {
      await route.fulfill({
        status: refusal.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: refusal.code, message: refusal.message } }),
      })
      return
    }
    const answer = {
      ...places,
      refreshed: options.refreshed?.(body.refresh ?? [], body.undo === true),
      ...(options.sales === undefined ? {} : { sales: options.sales }),
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  await page.route(/\/inventory\/copies$/, async (route) => {
    const hold = options.holdReads?.()
    if (hold) await hold
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: cardsAt(), listings: {} }),
    })
  })

  // `WALK_CARD` makes `currentCard` real, which makes `PhotoPanel` ask for its photograph —
  // never stubbed here before because no card in this file ever rendered whole until now.
  await page.route(/\/photo\/(by-card\/[0-9a-f]+|\d+\/\d+)/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
    })
  })

  await page.route(/\/orders\/walk-plan$/, async (route) => {
    const { keys } = route.request().postDataJSON() as { keys: string[] }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(planAt(keys)) })
  })

  await page.route(/\/orders\/picks$/, async (route) => {
    const source = ordersAt().resolution.orders
    const body = route.request().postDataJSON() as { keys?: string[] }
    const wanted = new Set(body.keys ?? [])
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ orders: source.filter((one) => wanted.has(one.key)) }),
    })
  })

  await page.route(/\/orders$/, async (route) => {
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body: null })
    const hold = options.holdReads?.()
    if (hold) await hold
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersAt()) })
  })

  // THE BOX REGISTRY (lane A3): the pane's own copies list reads it for the section strip and
  // the ruler, the way `Inventory.tsx` does — never stubbed here before this lane's `getBoxes()`
  // read. Empty is honest: `PositionBar` draws without a layout, and no case in this file needs
  // a real one.
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ boxes: [], facet_cells: [] }),
    })
  })

  await page.goto(`${VIEW_ROUTE}?pullable=0`)
  await expect(page.locator(VIEW)).toBeVisible()
  return wire
}

/** `POST /orders/walk-plan` lists short every printing the boxes cannot fill (`pipeline/walkplan.py:plan`). A plan that
 *  names no shortfall of its own takes it from the open orders' outstanding lines. */
function withShortfall(plan: WalkPlan, payload: OrdersPayload): WalkPlan {
  if (plan.shortfall.length > 0) return plan
  const short = new Map<string, WalkPlanShort>()
  for (const answer of payload.resolution.orders) {
    const row = payload.orders.find((one) => one.key === answer.key)
    if (row?.open !== true) continue
    for (const one of answer.lines) {
      if (one.outstanding <= 0) continue
      const held = short.get(one.sku) ?? { sku: one.sku, name: one.line.name, wanted: 0, on_hand: 0, short: 0, for: [] }
      held.wanted += one.owed
      held.on_hand += one.on_hand
      held.short += one.outstanding
      held.for.push({ key: row.key, number: row.number, buyer: row.buyer ?? '', owed: one.owed })
      short.set(one.sku, held)
    }
  }
  return { ...plan, shortfall: [...short.values()] }
}

/* The pick the walk stands on: its copies' rows and their presses are in the card pane, beside the
   photograph. The rail's line carries the card and its count only. */
const CURRENT_PICK = '.orders-cardcol'

sealEveryTest()

/* ux-w2 B16 (order-walk-plan.md section 14). Asserts each figure chip beside the card names carries a
   text box that explains it. The box opens on hover and on keyboard focus, so a chip is reachable without a pointer.
   The walk's On Hand is the lead figure now, not a band chip (.claude/rules/app.md, One count, one name), so only the band's chips are checked here. */
test('ux-w2 B16: each Hidden and Sent chip opens a text box on hover and on keyboard focus', async ({ page }) => {
  await open(page)
  const side = page.locator('.browse-hero-side').first()
  await expect(side, 'the card figures are drawn').toBeVisible()
  for (const name of [/^\s*Hidden/i, /^\s*Sent/i]) {
    const chip = side.locator(':scope > *').filter({ hasText: name })
    await expect(chip, `a chip for ${name} is drawn`).toHaveCount(1)
    await chip.hover()
    const box = page.getByRole('tooltip')
    await expect(box, `hovering the ${name} chip opens its text box`).toBeVisible()
    await expect(box).toHaveText(/\S/)
    await page.mouse.move(0, 0)
    await chip.focus()
    await expect(chip, `the ${name} chip takes keyboard focus`).toBeFocused()
    await expect(box, `focusing the ${name} chip opens its text box`).toBeVisible()
    await page.keyboard.press('Escape')
  }
})

/* ux-w2 B17 (order-walk-plan.md section 15 rail). Asserts the walk control is a button whose name starts
   with a verb, "Start Walk", and a caption beside it gives the buyer count, "10 buyers". */
/* Two tickable buyers, so the walk control draws (it shows only at two or more). Both buyers take the same on-hand copies. */
function twoBuyersOpen(base: OrdersPayload = oneOpenOrder()): OrdersPayload {
  const first = base.resolution.orders[0]!
  const second = { ...first, key: 'TCGplayer:ORD-B1', number: 'ORD-B1', lines: first.lines.map((one) => ({ ...one, order: 'ORD-B1', order_key: 'TCGplayer:ORD-B1' })) }
  return {
    ...base,
    summary: '2 orders',
    orders: [base.orders[0]!, { ...base.orders[0]!, key: 'TCGplayer:ORD-B1', number: 'ORD-B1', buyer: 'Ben Franklin' }],
    resolution: { ...base.resolution, orders: [first, second] },
  }
}

test('ux-w2 B17: the walk control is a verb-led button with a buyer-count caption', async ({ page }) => {
  /* Start Walk takes only buyers with something to pick: nothing is left out of the boxes here. */
  await open(page, { orders: twoBuyersOpen(oneOpenOrder(0)) })
  const control = page.getByRole('button', { name: /^start walk/i })
  await expect(control, 'the walk control is a button whose name starts with a verb').toBeVisible()
  const bar = page.locator('.orders-filterbar')
  await expect(bar.getByRole('button', { name: /^start walk/i }), 'the verb button sits in the filter bar').toHaveCount(1)
  await expect(bar, 'the caption gives the buyer count').toContainText(/\b\d+\s+buyers?\b/i)
})

/* -------------------------------------------------------------------------------------- 1 */

test('only the newest pull in the walk offers Undo — the older one reads Sold', async ({ page }) => {
  const wire = await open(page)

  /* `.card-locations-row` is `CardLocations.tsx`'s own copy row, reused whole
   * (D304, lane A3) — the old `.orders-card-copy`
   * pane forked its own rows, and that fork is deleted. */
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  /* THE SLOT HOLDS EVERY STATE (D313): the Mark sold icon, the Undo icon and the Sold pill all
     fit the one reserved width, so a press never moves the place beside it. */
  const slotWidth = () => rows.nth(0).locator('.card-locations-action').evaluate((el) => Math.round(el.getBoundingClientRect().width))
  const atRest = await slotWidth()
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)

  // The copy just sold is the only one recorded so far, so it is the newest — and undoable.
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()

  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(2)

  /* THE SECOND PULL IS NOW THE NEWEST, WITH NO CLOCK INVOLVED — this assertion is true the
     instant the second write lands, not twenty seconds later or twenty seconds sooner. */
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(rows.nth(0).locator('.bn-pill', { hasText: 'Sold' })).toBeVisible()
  expect(await slotWidth(), 'the Sold pill widened the action slot').toBe(atRest)
})

/* A PULL PRESS MOVES NOTHING, CHECKED BY THE BROWSER (D313). The
   cases here compare widths; this one reads the browser's own `layout-shift` entries over the
   500 ms after the press, with no input exclusion, so a line that a new string re-flows is seen. */
test('a pull press causes no layout shift in the half second after it', async ({ page }) => {
  await watchShifts(page)
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows.nth(0)).toBeVisible()
  await settleMotion(page)
  await afterPaint(page)

  const from = await markNow(page)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()
  await page.waitForTimeout(600) // keep: shifts are read over the 500ms window after the press

  const inWindow = (await readShifts(page)).shifts.filter((s) => s.at >= from && s.at < from + 500)
  expect(sumOf(inWindow), `the press moved ${describeShifts(inWindow)}`).toBeLessThan(0.0005)
})

/* -------------------------------------------------------------------------------------- 2 */

test('a newer pull is what ends the older one’s Undo, not any span of time', async ({ page }) => {
  /* MUTATION PROOF, READ ALONGSIDE CASE 1: this is case 1's own claim, isolated to the single
     transition it depends on, so a change that made every row keep its own Undo (the bug this
     screen HAD before this fix — per-copy granularity the owner declined) would fail exactly
     here rather than being read as "the newest one also happens to work". */
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()

  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(2)

  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 3 */

test('the newest pull stays undoable well past the old twenty-second window', async ({ page }) => {
  /* NO CLOCK IS A LIMIT HERE (`docs/specs/undo.md`, D136's own discipline: the clock is faked
     and only ever advanced). Before this fix, `UNDO_WINDOW_MS` (20s) turned this row's `Undo`
     into a `Sold` pill on its own, with nothing superseding it. This proves that no longer
     happens: 25 real seconds pass on the fake clock and the newest pull's `Undo` is untouched. */
  await page.clock.install()
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()

  await page.clock.runFor(25_000)

  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(rows.nth(0).locator('.bn-pill', { hasText: 'Sold' })).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 4 */

test('undoing the newest pull returns it to Mark sold, and the older copy stays Sold', async ({ page }) => {
  const sales = followSales()
  let undone = false
  let refusing = false
  await page.clock.install()
  const wire = await open(page, {
    plan: () => (undone ? renamedBoxes(twoCopyPlan(sales.sold)) : twoCopyPlan(sales.sold)),
    onPull: sales.hooks.onPull,
    onUndo: (body) => {
      sales.hooks.onUndo(body)
      undone = true
    },
    refuse: (body) => (refusing && body.undo !== true ? { status: 409, code: 'copy_not_available', message: 'That copy is not available.' } : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(2)

  const sold = page.locator('.bn-toast-receipt', { hasText: 'Marked sold' })
  await expect(sold, 'control: each sale says Marked sold').toHaveCount(2)

  await rows.nth(1).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(3)
  const pullUndone = page.locator('.bn-toast', { hasText: 'Pull undone' })
  await expect(pullUndone, 'control: the Undo says Pull undone').toBeVisible()
  /* The page's clock stops here, so "Pull undone" still stands at the second Undo below, however slow the run is. */
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  /* The sale that was undone takes its own message down. The sale that stands keeps its message. The wait is shorter
     than the message's own clock. */
  await expect.soft(sold.filter({ hasText: 'Card 18' }), 'the undone sale still says Marked sold').toHaveCount(0, { timeout: 3000 })
  await expect.soft(sold.filter({ hasText: 'Card 17' }), 'the sale that stands keeps its message').toHaveCount(1)
  const undoBody = wire.filter((one) => one.path.endsWith('/orders/pull'))[2]?.body as { undo?: boolean; targets?: unknown }
  expect(undoBody?.undo).toBe(true)
  expect(undoBody?.targets).toEqual([{ box: 5, index: 22, cid: CID_B }])

  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()

  /* THE OLDER RECEIPT REGAINS "NEWEST" ONCE IT IS THE ONLY ONE LEFT — a rank, and ranks are
     recomputed each time the set of receipts changes, exactly as a stack's own top does when
     the item above it is popped. It is read after the Undo's own plan read is drawn, which is the last thing to
     change it. */
  await undoReadDrawn(page)
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' })).toBeVisible()

  /* THE SAME COPY SOLD AND UNDONE AGAIN while the first "Pull undone" stands: one message about the card stands at each
     step, the newest one. A toast on its way out is no message. */
  const aboutCopy = page.locator('.bn-toast:not([data-leaving])').filter({ hasText: 'Card 18' })
  await expect(pullUndone, 'control: the first "Pull undone" still stands').toBeVisible()
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(4)
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the second sale has landed').toBeEnabled()
  await expect(sold.filter({ hasText: 'Card 18' }), 'control: the second sale says Marked sold').toHaveCount(1)
  await expect.soft(aboutCopy, 'after the second sale the older "Pull undone" still stands beside it').toHaveCount(1, { timeout: 3000 })
  await page.keyboard.press('u')
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(5)
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ }), 'control: the second Undo is answered').toBeVisible()
  await expect(aboutCopy, 'sold, undone, sold and undone leaves more than one message about the card').toHaveCount(1, { timeout: 3000 })
  await expect(aboutCopy, 'the one message says the sale was undone').toContainText('Pull undone')
  await expect(sold.filter({ hasText: 'Card 17' }), 'the sale that stands keeps its message after the second Undo').toHaveCount(1)

  /* A SALE THAT DID NOT COME BACK MARKED is filed with the copy's other words too. */
  refusing = true
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }), 'control: the refusal is said').toBeVisible()
  await expect(
    page.locator('.bn-toast:not([data-leaving])', { hasText: 'Pull undone' }),
    '"Not marked sold" leaves the older "Pull undone" of that copy standing beside it',
  ).toHaveCount(0, { timeout: 3000 })
})

/* A FAILED UNDO IS FILED WITH THE COPY'S OTHER MESSAGES, and a new "Undo" stands last, so the newest words are the only
 * ones about that copy and `U` under a layer presses the newest Undo (`toastOnce`). The first Undo of `failing` gets a
 * 500; nothing was undone by it, so the plan keeps that copy sold. */
function oneLostUndo(failing: string) {
  const sales = followSales()
  let failed = false
  let failedNow = false
  return {
    plan: () => twoCopyPlan(sales.sold),
    onPull: sales.hooks.onPull,
    onUndo: (body: unknown) => {
      failedNow = !failed && (body as { targets: PullTarget[] }).targets[0]?.cid === failing
      failed ||= failedNow
      if (!failedNow) sales.hooks.onUndo(body)
    },
    refuse: (body: { undo?: boolean }) => (body.undo === true && failedNow ? { status: 500, code: 'server_error', message: 'The store did not answer.' } : null),
  }
}

test('an Undo that works after a failed one leaves only its own words about the card', async ({ page }) => {
  const wire = await open(page, oneLostUndo(CID_B))
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the second sale has landed').toBeEnabled()
  const aboutCopy = page.locator('.bn-toast:not([data-leaving])').filter({ hasText: 'Card 18' })

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  await expect(page.locator('.bn-toast-refusal').filter({ hasText: 'Card 18' }), 'control: the failed Undo is said').toBeVisible()
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the failed Undo has ended').toBeEnabled()

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(2)
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ }), 'control: the second Undo is answered').toBeVisible()
  await expect(aboutCopy, 'the failure of the first Undo still stands beside the words of the one that worked').toHaveCount(1, { timeout: 3000 })
  await expect(aboutCopy, 'the one message says the sale was undone').toContainText('Pull undone')
})

test('a copy sold again posts its receipt last, so U under a layer undoes that sale and not an older failed Undo', async ({ page }) => {
  /* B is sold and undone, then A's Undo fails: A's failure, with its own "Undo", stands after B's "Pull undone". The
     window is tall, so the messages that stand cover no row. */
  await setViewport(page, { width: 1440, height: 1400 })
  const wire = await open(page, oneLostUndo(CID_A))
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the second sale has landed').toBeEnabled()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ }), 'control: the newest sale is undone').toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: 'Undo' }), 'control: the older sale is now the newest').toBeEnabled()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const failedA = page.locator('.bn-toast-refusal').filter({ hasText: 'Card 17' })
  await expect(failedA.locator('button.bn-toast-action'), 'control: the failed Undo of the older sale offers its press again').toBeVisible()

  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the copy is sold again').toBeEnabled()
  await page.getByRole('button', { name: 'Open the photograph full size' }).click()
  await expect(page.getByRole('dialog', { name: 'The photograph, full size' }), 'control: a layer stands over the walk').toBeVisible()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length, { message: 'U under the layer sends no Undo', timeout: 3000 }).toBe(3)
  expect((undosOf(wire)[2]?.body as { targets: PullTarget[] }).targets[0]?.cid, 'U undoes the copy sold last').toBe(CID_B)
})

/* -------------------------------------------------------------------------------------- 5 */

test('the walk\'s card pane carries no listing-correction control — Inventory only', async ({ page }) => {
  /* D252, the owner's ruling verbatim in intent: "Inventory only." The walk's card pane is the
   * photograph, the pick and every copy (UX-169). The card's details, and the correction control
   * `correct-answer.spec.ts` proves on `#/inventory`, are never drawn here. */
  await open(page)

  await expect(page.locator('.browse-card')).toBeVisible()
  // The details table is #/inventory's (UX-169): the walk's pane never draws it, nor its control.
  await expect(page.locator('.browse-details')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /wrong card/i })).toHaveCount(0)
  await expect(page.locator('.card-correction')).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 6 */

test('a walk row fills the pane with the hero head, the photo, and every on-hand copy — the chosen one first, no Details fold', async ({
  page,
}) => {
  /* PLAN.md's point 4 test, answered by D304's
   * Q6 (the owner: "we don't need details on this screen") rather than PLAN.md's own
   * recommendation — the whole Details fold is never drawn here. `twoCopyPlan()` puts two
   * on-hand copies on the current row's take, both `here: true`, `3/21` first. */
  await open(page, { orders: oneOpenOrder(0) })

  // The hero head — `CardHero.tsx:CardHeroHead`, reused whole.
  await expect(page.getByRole('heading', { name: 'Volcanion' })).toBeVisible()
  // The photo — `CardHero.tsx:PhotoPanel`.
  await expect(page.locator('img.browse-photo')).toBeVisible()

  // Every on-hand copy, in `CardLocations`, the walk's chosen copy first and marked current.
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true')
  await expect(rows.nth(1)).not.toHaveAttribute('aria-current', 'true')

  // No Details fold on this screen.
  await expect(page.locator('.browse-details')).toHaveCount(0)

  // One card for one buyer: there is nothing to choose between, so no strip stands above the pane.
  await expect(page.locator('.orders-strip')).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 7 */

/* A take lists every copy on hand, so one may stand in a box whose section layout does not read: the server sends
 * `place: null` for it (`_copy_row`), and the planner never picks it (`here: false`). */
test('a walk copy with no place is listed in the card pane, and the walk still draws', async ({ page }) => {
  const lost = { ...walkPlanCopy({ box: 7, index: 1, key: '7/1', here: false, has_photo: false }), place: null } as unknown as WalkPlanCopy
  const plan = walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies: [walkPlanCopy(), lost] })] })])
  await open(page, { plan, orders: oneOpenOrder(0) })

  await expect(page.getByRole('heading', { name: 'Volcanion' }), 'the walk does not draw its card').toBeVisible()
  await expect(page.getByRole('heading', { name: 'Volcanion' }), 'the walk does not draw its card').toBeVisible()
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ }), 'control: the placed copy can be sold').toBeVisible()
  /* A copy the planner did not pick stands under the fold of spares. */
  await page.getByRole('button', { name: '1 more elsewhere' }).click()
  await expect(rows, 'the two copies are not both listed').toHaveCount(2)
  await expect(rows.nth(1), 'the row with no place does not say so').toContainText('Place unknown')
})

/* PLAN.md's point 3 test (A4): every walk row carries its own here-copies as `CardLocations`
 * rows — box, section and card, the neighbours, the strip and the ruler — and Mark sold on one
 * of THEM records against THAT row's own take, never the pane's current one.
 *
 * TWO STOPS, TWO SKUs, DELIBERATELY: the walk lands on the FIRST stop's take by default
 * (`useOrderWalk`'s own landing rule), so a press on the SECOND stop's own row is the one case
 * that can tell the fix from the bug it replaces. Before A4's `onSell(copy, forTake)`, every
 * press anywhere in the walk list sent `currentRow.take` regardless of which row's button was
 * pressed — this would have sent Volcanion's SKU for a copy that is Tricksy Tentacles. */
function twoStopTwoSkuPlan(): WalkPlan {
  return walkPlanOf([
    walkPlanStop({
      key: 'box/3/section/2',
      box: 3,
      box_name: 'RB Epics',
      section: 2,
      order: 1,
      takes: [
        walkPlanTake({
          wanted: 1,
          copies: [
            walkPlanCopy({
              box: 3,
              index: 21,
              capture_id: CID_A,
              cid: CID_A,
              key: '3/21',
              neighbors: { prev: { slot: 16, index: 20, name: 'Alpha Strike' }, next: { slot: 18, index: 22, name: 'Keeper of Masks' } },
            }),
          ],
        }),
      ],
    }),
    walkPlanStop({
      key: 'box/5/section/4',
      box: 5,
      box_name: 'WB1 R2',
      section: 4,
      order: 2,
      takes: [
        walkPlanTake({
          sku: '9191487',
          name: 'Tricksy Tentacles',
          number_display: '008',
          wanted: 1,
          for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }],
          copies: [
            walkPlanCopy({
              box: 5,
              index: 40,
              capture_id: CID_B,
              cid: CID_B,
              key: '5/40',
              slot: 30,
              card: 30,
              label: 'WB1 R2, Section 4, Card 30',
              box_total: 60,
              neighbors: { prev: { slot: 29, index: 39, name: 'Piercing Light' }, next: { slot: 31, index: 41, name: 'Shadow Veil' } },
              place: { box_name: 'WB1 R2', section: 4, section_start: 25, section_end: 40 },
            }),
          ],
        }),
      ],
    }),
  ])
}

const SKU_B = '9191487'

/** The two-line order `twoStopTwoSkuPlan()` walks: Volcanion (`SKU`) and Tricksy Tentacles (`SKU_B`). */
function twoSkuOrders(): OrdersPayload {
  const lineB = line({
    sku: SKU_B,
    wanted: 1,
    owed: 1,
    fulfilled: 0,
    outstanding: 1,
    on_hand: 1,
    line: { sku: SKU_B, quantity: 1, name: 'Tricksy Tentacles', number: '008', printing: 'Normal', condition: 'Near Mint', rarity: 'Rare', unit_price: '1.24', kind: 'single' },
    picks: [
      pick({
        card_name: 'Tricksy Tentacles',
        card_number: '008',
        box: 5,
        index: 40,
        capture_id: CID_B,
        cid: CID_B,
        place: place({ box: 5, index: 40, slot: 30, card: 30, label: 'WB1 R2, Section 4, Card 30' }),
      }),
    ],
  })
  return payloadOf(
    [
      order({
        wanted: 2,
        lines: [line().line, lineB.line],
        progress: [
          ...order().progress,
          { sku: SKU_B, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null },
        ],
      }),
    ],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [line(), lineB] }],
  )
}

test('walking two cards of one box with no run asks for their store prices once', async ({ page }) => {
  const asked: string[][] = []
  await page.route(/\/pipeline\/price-now\?/, (route) => {
    asked.push(new URL(route.request().url()).searchParams.getAll('sku'))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: {} }) })
  })
  /* The two-stop plan with both takes in box 3. */
  const [first, second] = twoStopTwoSkuPlan().stops
  const near = walkPlanCopy({ box: 3, index: 40, capture_id: CID_B, cid: CID_B, key: '3/40', slot: 30, card: 30, label: 'Box 3, Section 4, Card 30' })
  await open(page, {
    plan: walkPlanOf([first!, { ...second!, key: 'box/3/section/4', box: 3, box_name: 'RB Epics', takes: [{ ...second!.takes[0]!, copies: [near] }] }]),
    orders: twoSkuOrders(),
    cards: { '3/21': WALK_CARD, '3/40': { ...WALK_CARD, index: 40, name: 'Tricksy Tentacles', sku: SKU_B, capture_id: CID_B, cid: CID_B } },
  })
  await expect(page.getByRole('heading', { name: 'Volcanion' })).toBeVisible()
  await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
  await expect(page.getByRole('heading', { name: 'Tricksy Tentacles' })).toBeVisible()
  await expect.poll(() => asked.flat(), { message: 'no price was asked for the second card' }).toContain(SKU_B)
  expect(asked, 'one price request for each card, not one for the box').toEqual([[SKU, SKU_B]])
})

test('a walk row draws no copies, a press shows its card in the pane, and Mark sold there sends that row\'s own take', async ({
  page,
}) => {
  const wire = await open(page, { plan: twoStopTwoSkuPlan(), orders: twoSkuOrders() })

  // THE RAIL LINE IS ONE LINE A CARD: the copies, with box, section, neighbours and ruler, are the pane's
  // (`CardLocations`, reused whole), for the card the walk stands on.
  await expect(page.locator('.orders-walk-list .card-locations-row')).toHaveCount(0)
  const paneRows = page.locator('.orders-cardcol .card-locations-row')
  await expect(paneRows).toHaveCount(1)
  await expect(paneRows.first()).toContainText('RB Epics')
  await expect(paneRows.first().locator('.card-locations-identity')).toBeVisible()
  await expect(paneRows.first().locator('.position-bar[data-depth="on"]')).toBeVisible()

  // THE WALK LANDS ON THE FIRST STOP (Volcanion). A press on the SECOND row shows Tricksy Tentacles in
  // the pane, and Mark sold there must record THAT take's own SKU and THAT copy's own target.
  await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
  await expect(paneRows).toHaveCount(1)
  await expect(paneRows.first()).toContainText('WB1 R2')
  await paneRows.first().getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  const sent = wire.find((one) => one.path.endsWith('/orders/pull'))
  expect(sent?.body).toMatchObject({
    sku: SKU_B,
    targets: [{ box: 5, index: 40, cid: CID_B }],
  })
})

/* -------------------------------------------------------------------------------------- 8 */

/* The strip above the card detail (`OrdersWalkPane.tsx:WalkStrip`) draws each card's STOCK image
 * (`docs/specs/stock-images.md`) in place of the owner's cropped photograph, and falls back
 * to that photograph on a join miss (`image_url: null`) or a load failure, the way
 * `Pricing.tsx:PricingThumb` does. The big photo below it stays the owner's own. The image rides
 * on `POST /inventory/copies`' per-card entry, the same `rawCards` the strip already reads.
 *
 * TWO STOPS, TWO SKUs: the strip draws only with two or more cards. The takes want 3 and 2, so
 * the count badges are told apart from a bare "1". The image is told from the photograph by its
 * `src`: a photograph is always served from `/photo/`. */
const STOCK_A = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
const STOCK_B = 'https://tcgplayer-cdn.tcgplayer.com/product/705997_200w.jpg'
const STOCK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>'

function stripPlan(): WalkPlan {
  const plan = twoStopTwoSkuPlan()
  return walkPlanOf(plan.stops.map((stop, at) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, wanted: at === 0 ? 3 : 2 })) })))
}

function stripCards(imageA: string | null, imageB: string | null): Record<string, object> {
  return {
    '3/21': { ...WALK_CARD, image_url: imageA },
    '5/40': {
      ...WALK_CARD,
      box: 5,
      index: 40,
      label: 'WB1 R2, Section 4, Card 30',
      section: 4,
      card: 30,
      photo: 'photos/5/40.jpg',
      capture_id: CID_B,
      cid: CID_B,
      name: 'Tricksy Tentacles',
      number: '008',
      number_display: '008',
      sku: SKU_B,
      image_url: imageB,
    },
  }
}

async function stubStock(page: Page, url: string, status = 200): Promise<{ hits: () => number }> {
  let hits = 0
  await page.route(url, (route) => {
    hits += 1
    return status === 200
      ? route.fulfill({ status, contentType: 'image/svg+xml', body: STOCK_SVG })
      : route.fulfill({ status, contentType: 'text/plain', body: 'gone' })
  })
  return { hits: () => hits }
}

const STRIP_CARD = '.orders-strip-card'

test('the strip draws each card\'s stock image, keeps its count badge, and leaves the big photo the owner\'s own', async ({ page }) => {
  await stubStock(page, STOCK_A)
  await stubStock(page, STOCK_B)
  await open(page, { plan: stripPlan(), orders: twoSkuOrders(), cards: stripCards(STOCK_A, STOCK_B) })

  const thumbs = page.locator(STRIP_CARD)
  await expect(thumbs).toHaveCount(2)
  await expect(thumbs.nth(0).locator('img')).toHaveAttribute('src', STOCK_A)
  await expect(thumbs.nth(1).locator('img')).toHaveAttribute('src', STOCK_B)
  await expect(thumbs.nth(0).locator('.orders-strip-count')).toHaveText('3')
  await expect(thumbs.nth(1).locator('.orders-strip-count')).toHaveText('2')
  // The big photo below the strip is the owner's own, though its card carries a stock image too.
  await expect(page.locator('img.browse-photo')).toHaveAttribute('src', /\/photo\//)
})

test('a join miss draws the owner\'s own photograph in the strip, and the count badge stays', async ({ page }) => {
  await open(page, { plan: stripPlan(), orders: twoSkuOrders(), cards: stripCards(null, null) })

  const thumbs = page.locator(STRIP_CARD)
  await expect(thumbs).toHaveCount(2)
  await expect(thumbs.nth(0).locator('img')).toHaveAttribute('src', /\/photo\//)
  await expect(thumbs.nth(1).locator('img')).toHaveAttribute('src', /\/photo\//)
  await expect(thumbs.nth(0).locator('.orders-strip-count')).toHaveText('3')
  await expect(thumbs.nth(1).locator('.orders-strip-count')).toHaveText('2')
  await expectSizedPhoto(thumbs.nth(0).locator('img'), 'the first picture in the walk')
  await expectSizedPhoto(thumbs.nth(1).locator('img'), 'the second picture in the walk')
})

test('a stock image that fails to load falls back to the owner\'s photograph, and the other thumbnail keeps its own', async ({ page }) => {
  const gone = await stubStock(page, STOCK_A, 404)
  await stubStock(page, STOCK_B)
  await open(page, { plan: stripPlan(), orders: twoSkuOrders(), cards: stripCards(STOCK_A, STOCK_B) })

  const thumbs = page.locator(STRIP_CARD)
  await expect(thumbs).toHaveCount(2)
  // The strip asked for the stock image (a 404 is only a failure once it was requested), then gave up on it.
  await expect.poll(gone.hits).toBeGreaterThan(0)
  await expect(thumbs.nth(0).locator('img')).toHaveAttribute('src', /\/photo\//)
  await expect(thumbs.nth(1).locator('img')).toHaveAttribute('src', STOCK_B)
  await expect(thumbs.nth(0).locator('.orders-strip-count')).toHaveText('3')
  await expect(thumbs.nth(1).locator('.orders-strip-count')).toHaveText('2')
})

/* ------------------------------------------------- the strip draws one picture per card (SKU)

   `docs/design/orders-strip-per-card/strip-per-card-notes.md`. One SKU stands at two stops; every take of it lists every
   on-hand copy (D212), `here` for the copies its own stop reaches. Copies `a`, `b` are stop 1's, `e`, `f` are stop 3's,
   `d` is a spare no stop reaches, and `c` is the other card, at stop 2 between them. */

const GROUP_PLACES = { a: [3, 21], b: [3, 22], c: [4, 10], d: [6, 50], e: [5, 40], f: [5, 41] } as const
type GroupCopy = keyof typeof GROUP_PLACES

function groupCopy(name: GroupCopy, here: boolean): WalkPlanCopy {
  const [box, index] = GROUP_PLACES[name]
  return walkPlanCopy({ box, index, card: index, capture_id: cidOf(name), key: `${box}/${index}`, label: `Box ${box}, Section 2, Card ${index}`, here })
}

/** Stop 1 takes the card, stop 2 (only when `other` is named) takes another SKU, stop 3 takes the card again. */
function groupedPlan(options: { first: { wanted: number; here: GroupCopy[] }; last: { wanted: number; here: GroupCopy[] }; spare?: boolean; other?: Partial<WalkPlanTake> }): WalkPlan {
  const { first, last, spare = false, other } = options
  const names: GroupCopy[] = [...first.here, ...last.here, ...(spare ? (['d'] as const) : [])]
  const owed = first.wanted + last.wanted
  const takeAt = (at: typeof first) =>
    walkPlanTake({
      wanted: at.wanted,
      for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed }],
      copies: names.map((name) => groupCopy(name, at.here.includes(name))),
    })
  const middle = other === undefined ? [] : [walkPlanStop({ key: 'box/4/section/2', box: 4, order: 2, takes: [walkPlanTake({ sku: SKU_B, copies: [groupCopy('c', true)], ...other })] })]
  return walkPlanOf([walkPlanStop({ takes: [takeAt(first)] }), ...middle, walkPlanStop({ key: 'box/5/section/2', box: 5, order: 3, takes: [takeAt(last)] })])
}

/** A card per copy of the plan, so the pane draws whichever copy the walk stands on. */
function groupedCards(plan: WalkPlan): Record<string, object> {
  const copies = plan.stops.flatMap((stop) => stop.takes.flatMap((take) => take.copies.map((copy) => ({ take, copy }))))
  return Object.fromEntries(
    copies.map(({ take, copy }) => [
      copy.key,
      { ...WALK_CARD, box: copy.place.box, index: copy.place.index, capture_id: copy.capture_id, cid: copy.cid, sku: take.sku, name: take.name },
    ]),
  )
}

/** `missing` is the line's outstanding count: above 0 it draws the "not in boxes" pill, which keeps a one-card strip. */
async function openGrouped(page: Page, plan: WalkPlan, missing = 3): Promise<Wire[]> {
  const wire = await open(page, { plan, orders: oneOpenOrder(missing), cards: groupedCards(plan) })
  await expect(page.locator('.orders-walk-press').first()).toBeVisible()
  return wire
}

const walkLine = (page: Page, at: number) => page.locator('.orders-walk-press').nth(at)

async function sellInPane(page: Page, name: GroupCopy): Promise<void> {
  const [box, index] = GROUP_PLACES[name]
  /* Found by the copy's own row: the card number in a press's name moves as earlier copies are sold. */
  const row = page.locator(`${CURRENT_PICK} [data-copy-key="${box}/${index}"]`)
  await row.getByRole('button', { name: /^Mark Sold: / }).click()
  await expect(
    row.getByRole('button', { name: `Undo sale: Box ${box}, Section 2`, exact: true }),
    'a sold copy\'s Undo names no card number',
  ).toBeVisible()
}

const ONE_AND_ONE = { first: { wanted: 1, here: ['a'] as GroupCopy[] }, last: { wanted: 1, here: ['e'] as GroupCopy[] } }

test('the strip draws one thumbnail per SKU with the summed count, and two conditions of one card stay two', async ({ page }) => {
  // The other card has the same name and number: only its SKU and condition tell it apart.
  await openGrouped(page, groupedPlan({ ...ONE_AND_ONE, other: { condition: 'Lightly Played' } }))

  await expect(page.locator('.orders-walk-press')).toHaveCount(3)
  const thumbs = page.locator(STRIP_CARD)
  await expect(thumbs, 'one thumbnail for each SKU, not one for each take').toHaveCount(2)
  await expect(thumbs.locator('.orders-strip-count'), 'the badge sums the takes, in the walk\'s first-met order').toHaveText(['2', '1'])
  const rows = page.locator('.orders-walk-press')
  await expect.soft(rows.filter({ hasText: /Near Mint|NM(?![a-z])/ }), 'the two Near Mint rows say their condition').toHaveCount(2, { timeout: 2000 })
  await expect.soft(rows.filter({ hasText: /Lightly Played|LP(?![a-z])/ }), 'the Lightly Played row says its condition').toHaveCount(1, { timeout: 2000 })
})

test('one card at two stops with nothing missing draws no strip', async ({ page }) => {
  await openGrouped(page, groupedPlan(ONE_AND_ONE), 0)

  await expect(page.locator('.orders-walk-press')).toHaveCount(2)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).first()).toBeVisible()
  await expect(page.locator('.orders-strip'), 'the hide rule counts cards, not takes').toHaveCount(0)
})

test('one card at two stops with 2 missing keeps one thumbnail showing 2, and only the last row says "2 Short", through a sale and its undo', async ({ page }) => {
  // Four wanted, two in the boxes.
  let sold = 0
  const orders = (): OrdersPayload =>
    payloadOf(
      [order({ wanted: 4 })],
      [
        {
          key: `TCGplayer:${ORDER_NUMBER}`,
          number: ORDER_NUMBER,
          complete: false,
          outstanding: 2,
          lines: [line({ wanted: 4, owed: 4 - sold, fulfilled: sold, outstanding: 2, on_hand: 2 - sold, picks: [pick(), pick({ index: 22 })].slice(sold) })],
        },
      ],
    )
  const full = groupedPlan(ONE_AND_ONE)
  const ref = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 3 }
  /* The plan lists no sold copy: with `e` sold, the walk is the first stop alone. */
  const afterSale = walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [ref], copies: [groupCopy('a', true)] })] })])
  await open(page, {
    plan: () => (sold > 0 ? afterSale : full),
    orders,
    cards: groupedCards(full),
    onPull: () => {
      sold += 1
    },
    onUndo: () => {
      sold -= 1
    },
  })
  const pickOf = (at: number) => walkLines(page).nth(at).locator('.orders-walk-pick')
  const shortOnLastOnly = async (when: string) => {
    await expect.soft(pickOf(0), `${when}: the first row says no shortage`).not.toContainText('Short', { timeout: 2000, ignoreCase: true })
    await expect.soft(pickOf(1), `${when}: the last row says all of it`).toContainText('2 Short', { timeout: 2000, ignoreCase: true })
  }

  await expect(page.locator('.orders-strip-missing')).toContainText('2 not in boxes')
  await expect(page.locator(`${STRIP_CARD} .orders-strip-count`), 'one thumbnail, the count of both stops').toHaveText(['2'])
  await shortOnLastOnly('before any sale')

  const copy = page.locator(`${CURRENT_PICK} [data-copy-key="5/40"]`)
  const sellAndReadAgain = async () => {
    const written = page.waitForResponse(/\/orders\/pull$/)
    await sellInPane(page, 'e')
    await (await written).finished()
    /* The second read is sent once the first is answered, so the first has landed by then. */
    await returnRead(page)
    await returnRead(page)
    await expect(copy.getByRole('button', { name: /^Undo sale: / }), 'a plan read sent after the sale leaves the sale standing').toBeVisible()
  }

  await walkLine(page, 1).click()
  await sellAndReadAgain()
  await expect(pickOf(1), 'control: the last row is picked').toContainText('Picked')
  await shortOnLastOnly('after the sale')

  /* The Undo plans the walk again, a moment later: that read is answered before the next sale. */
  const planned = page.waitForResponse(/\/orders\/walk-plan$/)
  await copy.getByRole('button', { name: /^Undo/ }).click()
  await (await planned).finished()
  /* The first row says the card's total, so a later row that asks again says only what is at its place. */
  await expect(pickOf(1), 'control: the last row asks again').toContainText('1 here')
  await shortOnLastOnly('after the undo')

  /* The picked last line folds with Hide Picked: the shortage it carried is still said on the list. */
  await walkLine(page, 1).click()
  await sellAndReadAgain()
  await expect(pickOf(1), 'control: the last row is picked again').toContainText('Picked')
  /* The toggle is on from the start, and folds the lines picked at the press that turns it on. */
  const hide = page.locator('.orders-walk-tools').getByRole('button', { name: /^Picked/ })
  await hide.click()
  await hide.click()
  await expect(pickOf(0), 'control: the first line still asks').toContainText('Pick 1')
  await expect.soft(walkLines(page).filter({ hasText: /2 short/i }), 'with Picked hidden, one line still says the shortage').toHaveCount(1, { timeout: 2000 })
})

test('a sold spare counts for one line: rows, badge and head agree through a return, the filling sale and its undo', async ({ page }) => {
  const full = groupedPlan({ ...ONE_AND_ONE, spare: true, other: { name: 'Tricksy Tentacles' } })
  const [, middle] = full.stops
  const sold = new Set<string>()
  const targetsOf = (body: unknown) => ((body as { targets?: PullTarget[] }).targets ?? []).map((one) => `${one.box}/${one.index}`)
  /* The server's plan after each write: with the spare sold one copy is still owed at the first stop, then none. */
  const plan = (): WalkPlan => {
    if (sold.size === 0) return full
    if (sold.size === 2) return walkPlanOf([middle!])
    const ref = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }
    return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [ref], copies: [groupCopy('a', true), groupCopy('e', false)] })] }), middle!])
  }
  await open(page, {
    plan,
    orders: () => twoWanted(2 - sold.size),
    cards: groupedCards(full),
    onPull: (body) => targetsOf(body).forEach((key) => sold.add(key)),
    onUndo: (body) => targetsOf(body).forEach((key) => sold.delete(key)),
  })
  const agree = groupedAgrees(page)
  await agree('before any sale', /^Pick 2 1 here$/, /^\s*1 here$/, ['2', '1'], 3)

  await page.getByRole('button', { name: /more elsewhere$/ }).click()
  await sellInPane(page, 'd')
  await agree('after the spare is sold', /Picked/, /^Pick 1$/, ['1', '1'], 2)
  await expect.soft(
    page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`).getByRole('button', { name: /^Mark Sold/ }),
    'a filled line whose card is still owed elsewhere keeps its press',
  ).toBeVisible()
  await expect.soft(page.locator(`${STRIP_CARD}.is-done`), '1 of 2 sold: a spare counts once, so no tick').toHaveCount(0)

  await returnRead(page)
  await agree('after a return read', /Picked/, /^Pick 1$/, ['1', '1'], 2)

  await walkLine(page, 2).click()
  await sellInPane(page, 'e')
  await agree('after the sale that fills the order', /Picked/, /Picked/, ['', '1'], 1)

  await page.locator(`${CURRENT_PICK} [data-copy-key="5/40"]`).getByRole('button', { name: /^Undo/ }).click()
  await agree('after its undo', /Picked/, /^Pick 1$/, ['1', '1'], 2)
})

/** The rows of a `groupedPlan` with an `other` card (its first and last stop), the strip's badges and the walk head. */
function groupedAgrees(page: Page) {
  const pickOf = (at: number) => walkLines(page).nth(at).locator('.orders-walk-pick')
  return async (when: string, first: RegExp, last: RegExp, badges: readonly string[], head: number): Promise<void> => {
    await expect.soft(pickOf(0), `${when}: the first stop's row`).toHaveText(first, { timeout: 2000 })
    await expect.soft(pickOf(2), `${when}: the last stop's row`).toHaveText(last, { timeout: 2000 })
    await expect.soft(page.locator(`${STRIP_CARD} .orders-strip-count`), `${when}: the strip badges`).toHaveText([...badges], { timeout: 2000 })
    await expect.soft(panelFigure(page, 'to pick'), `${when}: the head`).toHaveText(String(head), { timeout: 2000 })
  }
}

test('two sales from a fold where the stop wants one count one for it and one for the next line, after a return read waived a copy', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  const other = { name: 'Tricksy Tentacles' }
  const full = groupedPlan({ first: { wanted: 2, here: ['a', 'b'] }, last: { wanted: 1, here: ['e'] }, spare: true, other })
  /* Another screen sold `a` for this order, so the first stop wants one less. */
  const less = groupedPlan({ first: { wanted: 1, here: ['b'] }, last: { wanted: 1, here: ['e'] }, spare: true, other })
  let elsewhere = false
  let holding = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let undone = false
  const sales = followSales()
  /* The server's plan after each write of the walk: with `b` sold one copy is still owed, at the last stop, and with `e`
     sold too none is, so only the other card is walked. */
  const [, middle, lastStop] = less.stops
  const ref = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }
  const atLast = { ...lastStop!, takes: [walkPlanTake({ wanted: 1, for: [ref], copies: [groupCopy('e', true), groupCopy('d', false)] })] }
  const plan = (): WalkPlan => {
    if (sales.sold.size === 2) return walkPlanOf([middle!])
    if (sales.sold.size === 1) return walkPlanOf([middle!, atLast])
    return elsewhere ? less : full
  }
  await open(page, {
    holdReads: () => (holding ? gate : null),
    plan: () => (undone ? renamedBoxes(plan()) : plan()),
    orders: () => twoWanted((elsewhere ? 2 : 3) - sales.sold.size, 3),
    cards: groupedCards(full),
    onPull: sales.hooks.onPull,
    onUndo: (body) => {
      sales.hooks.onUndo(body)
      undone = true
    },
  })
  const agree = groupedAgrees(page)
  await agree('before the return read', /^Pick 3 2 here$/, /^\s*1 here$/, ['3', '1'], 4)

  elsewhere = true
  await returnRead(page)
  await agree('after the return read', /^Pick 2 1 here$/, /^\s*1 here$/, ['2', '1'], 3)

  const reread = page.waitForResponse(/\/orders$/)
  await sellInPane(page, 'b')
  await (await reread).finished()
  await expect(panelFigure(page, 'sold'), 'control: the orders read counts his sale beside the copy sold elsewhere').toHaveText('2')
  await walkLine(page, 0).click()
  await page.getByRole('button', { name: /more elsewhere$/ }).click()
  holding = true
  try {
    await sellInPane(page, 'e')
    /* Four are wanted: one still to pick, none missing, three sold, before the orders are read again. */
    await expect.soft(panelFigure(page, 'to pick'), 'before the orders are read: to pick').toHaveText('1', { timeout: 2000 })
    await expect.soft(panelFigure(page, 'not in boxes'), 'before the orders are read: not in boxes').toHaveText('0', { timeout: 2000 })
    await expect.soft(panelFigure(page, 'sold'), 'before the orders are read: sold counts his second sale').toHaveText('3', { timeout: 2000 })
  } finally {
    holding = false
    release()
  }
  await agree('after two sales from the first stop', /Picked/, /Picked/, ['', '1'], 1)

  await page.keyboard.press('u')
  await undoReadDrawn(page)
  await agree('after the undo of the last sale', /Picked/, /^Pick 1$/, ['1', '1'], 2)
})

test('a sold spare does not tick the strip while another copy is still to pick', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  await openGrouped(page, groupedPlan({ ...ONE_AND_ONE, spare: true }))

  await page.getByRole('button', { name: /more elsewhere$/ }).click()
  await sellInPane(page, 'd')

  await expect(page.locator(`${STRIP_CARD}.is-done`), '1 of 2 sold: a spare counts once, so no tick').toHaveCount(0)
  await expect(page.locator(STRIP_CARD)).toHaveCount(1)
  await expectOnlyFirstStopPicked(page)
  await page.locator(STRIP_CARD).click()
  await expect.soft(page.locator('img.browse-photo'), 'the strip goes to the stop still to pick').toHaveAttribute('src', new RegExp(cidOf('e')))
  await expect.soft(page.locator('.orders-pick-chip .orders-pick-live'), 'the chip there still reads Pick').toHaveText(/^Pick /)
})

/** One sale pressed at stop 1 picks stop 1 and leaves stop 2 to pick. */
async function expectOnlyFirstStopPicked(page: Page): Promise<void> {
  const figures = page.locator('.orders-walk-line .orders-walk-pick')
  await expect.soft(figures.nth(0), 'the stop the sale was pressed at reads Picked').toHaveText(/^Picked/)
  await expect.soft(figures.nth(1), 'the other stop is still to pick').toHaveText(/^Pick /)
}

test('another stop\'s copy sold from a stop\'s fold counts against the stop it was pressed at', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  await openGrouped(page, groupedPlan({ first: { wanted: 1, here: ['a'] }, last: { wanted: 1, here: ['e', 'f'] } }))

  await page.getByRole('button', { name: /more elsewhere$/ }).click()
  await sellInPane(page, 'e')

  await expectOnlyFirstStopPicked(page)
  await page.locator(STRIP_CARD).click()
  await expect.soft(page.locator('img.browse-photo'), 'the strip goes to the stop still to pick').toHaveAttribute('src', new RegExp(cidOf('f')))
  await expect.soft(page.locator('.orders-pick-chip .orders-pick-live'), 'the chip there still reads Pick').toHaveText(/^Pick /)
})

test('a stop\'s only copy sold from another stop\'s fold moves that stop\'s share at once, and its undo gives it back', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  let sold = false
  const full = groupedPlan(ONE_AND_ONE)
  const ref = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }
  /* With `e` sold the server walks to the first stop alone for the copy still owed. */
  const after = walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [ref], copies: [groupCopy('a', true)] })] })])
  await open(page, {
    plan: () => (sold ? after : full),
    orders: () => oneOpenOrder(0, sold ? 1 : 2),
    cards: groupedCards(full),
    onPull: () => {
      sold = true
    },
    onUndo: () => {
      sold = false
    },
  })
  const pickOf = (at: number) => walkLines(page).nth(at).locator('.orders-walk-pick')
  const slotOf = (at: number) => walkLines(page).nth(at).locator('.orders-walk-slot')
  const movedToFirst = async (when: string) => {
    await expect.soft(pickOf(0), `${when}: the pressed stop takes on the copy still owed`).toHaveText('Pick 1', { timeout: 2000 })
    await expect.soft(slotOf(0), `${when}: it names its card`).toHaveText('#21', { timeout: 2000 })
    await expect.soft(pickOf(1), `${when}: the other stop holds no copy, so nothing is asked of it`).toHaveText('Not needed', { timeout: 2000 })
  }
  await expect(pickOf(1), 'before the sale each stop asks for one').toHaveText('1 here')

  await page.getByRole('button', { name: /more elsewhere$/ }).click()
  await sellInPane(page, 'e')
  await movedToFirst('at the sale')

  await returnRead(page)
  await movedToFirst('after a return read')

  const undone = page.waitForResponse(/\/orders\/pull$/)
  await page.keyboard.press('u')
  await undone
  await expect.soft(pickOf(0), 'after the undo: the first stop asks for one').toHaveText('Pick 2 1 here', { timeout: 2000 })
  await expect.soft(pickOf(1), 'after the undo: the other stop asks for one again').toHaveText('1 here', { timeout: 2000 })
})

test('takes of 2 and 1 filled as 1 and 2 tick the card only when every line of it reads picked', async ({ page }) => {
  await openGrouped(page, groupedPlan({ first: { wanted: 2, here: ['a', 'b'] }, last: { wanted: 1, here: ['e', 'f'] } }))

  await sellInPane(page, 'a')
  await walkLine(page, 1).click()
  await sellInPane(page, 'e')
  await sellInPane(page, 'f')

  await expect(page.locator('.orders-walk-line'), 'control: the card has a line at each stop').toHaveCount(2)
  /* A sale past the second take's count fills the first take, which is one short. */
  await expect(page.locator('.orders-walk-line:not(.is-done)'), 'three copies sold of three wanted: no line asks for another').toHaveCount(0)
  await expect(page.locator(`${STRIP_CARD}.is-done`), 'the strip ticks the card by the same count').toHaveCount(1)
})

test('the strip rings the card while the walk stands on any of its takes', async ({ page }) => {
  await openGrouped(page, groupedPlan({ ...ONE_AND_ONE, other: { name: 'Tricksy Tentacles' } }))
  const thumbs = page.locator(STRIP_CARD)

  await walkLine(page, 1).click()
  await expect(thumbs.nth(1)).toHaveClass(/is-current/)
  await expect(thumbs.nth(0)).not.toHaveClass(/is-current/)

  await walkLine(page, 2).click()
  await expect(thumbs.nth(0), 'the walk stands on the card\'s second take').toHaveClass(/is-current/)
  await expect(thumbs.nth(0)).toHaveAttribute('aria-current', 'true')
})

test('a strip press goes to the first unsold copy of the first unpicked take, else to the first copy', async ({ page }) => {
  await openGrouped(page, groupedPlan({ first: { wanted: 1, here: ['a'] }, last: { wanted: 2, here: ['e', 'f'] }, other: { name: 'Tricksy Tentacles' } }))
  const card = page.locator(STRIP_CARD).first()
  const photo = page.locator('img.browse-photo')

  await sellInPane(page, 'a')
  await walkLine(page, 2).click()
  await sellInPane(page, 'e')

  await walkLine(page, 1).click()
  await expect(photo).toHaveAttribute('src', new RegExp(cidOf('c')))
  await card.click()
  await expect(photo, 'the first take is picked, so the press goes to the second take\'s unsold copy').toHaveAttribute('src', new RegExp(cidOf('f')))

  await walkLine(page, 2).click()
  await sellInPane(page, 'f')
  await walkLine(page, 1).click()
  await expect(photo).toHaveAttribute('src', new RegExp(cidOf('c')))
  await card.click()
  await expect(photo, 'every take is picked, so the press goes to the first row').toHaveAttribute('src', new RegExp(cidOf('a')))
  await expect(page.locator(`${STRIP_CARD}.is-done`), 'every line of the first card is picked, so it is ticked').toHaveCount(1)
})

/* ------------------------------------------------- a shipped order that still owes copies

   A TCGplayer order already at "Shipped - In Transit" when Banchi first fetches it: one line, 4 of
   SKU `SKU`, with 3 copies on hand at stop A (box 3, section 2) and 1 at stop B (box 5, section 1).
   The feed closes the order (`open: false`), but `ownsAWalkableBody` still walks it while copies
   are owed (`terminal && wanted > recorded`). `recorded` is how many of the four are already sold.

   The pick chip, the order panel and the head each read one of these figures.
   The chip cases hold a second, open order for the same buyer (another SKU, no copies on hand), so
   the buyer is under Open. A lone shipped buyer is under Done (D063) and stays walkable from there,
   which the panel cases below read. */

const SHIPPED_STATUS = 'Shipped - In Transit'
const SIBLING_NUMBER = 'ORD-OPEN'

/** The four copies, store-wide. `stop` is the stop whose take reaches the copy (its `here`). */
const FOUR_COPIES = [
  { key: '3/21', box: 3, index: 21, card: 17, slot: 17, capture_id: CID_A, section: 2, stop: 'A' },
  { key: '3/22', box: 3, index: 22, card: 18, slot: 18, capture_id: CID_C, section: 2, stop: 'A' },
  { key: '3/23', box: 3, index: 23, card: 19, slot: 19, capture_id: CID_D, section: 2, stop: 'A' },
  { key: '5/22', box: 5, index: 22, card: 18, slot: 18, capture_id: CID_B, section: 1, stop: 'B' },
] as const

/** The copies still on hand, as one stop's take lists them: every copy in the store, `here` where it stands at that stop. */
function shippedCopies(gone: ReadonlySet<string>, stop: 'A' | 'B'): WalkPlanCopy[] {
  return FOUR_COPIES.filter((copy) => !gone.has(copy.key)).map((copy) =>
    walkPlanCopy({
      box: copy.box,
      index: copy.index,
      slot: copy.slot,
      card: copy.card,
      capture_id: copy.capture_id,
      cid: copy.capture_id,
      label: `Box ${copy.box}, Section ${copy.section}, Card ${copy.card}`,
      here: copy.stop === stop,
      place: { section: copy.section },
    }),
  )
}

/** The walk plan for the shipped order's copies still owed: `aWanted` to take at stop A and `bWanted`
 *  at stop B, with the copies in `gone` already sold. A stop the plan does not visit is left out. */
function shippedPlan(gone: ReadonlySet<string>, aWanted: number, bWanted: number): WalkPlan {
  const forRef: WalkPlanRef = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: aWanted + bWanted }
  const stops = [
    walkPlanStop({
      key: 'box/3/section/2',
      box: 3,
      section: 2,
      order: 1,
      span: { start: 12, end: 30 },
      takes: [walkPlanTake({ finish: 'Foil', wanted: aWanted, for: [forRef], copies: shippedCopies(gone, 'A') } as Partial<WalkPlanTake>)],
    }),
    walkPlanStop({
      key: 'box/5/section/1',
      box: 5,
      box_name: 'RB Epics',
      section: 1,
      order: 2,
      span: { start: 1, end: 11 },
      takes: [walkPlanTake({ finish: 'Foil', wanted: bWanted, for: [forRef], copies: shippedCopies(gone, 'B') } as Partial<WalkPlanTake>)],
    }),
  ].filter((stop) => stop.takes[0]!.wanted > 0)
  return walkPlanOf(stops)
}

/** `POST /inventory/copies` for the copies still on hand. A sold copy has no card in the answer. */
function shippedCards(gone: ReadonlySet<string>): Record<string, object> {
  const out: Record<string, object> = {}
  for (const copy of FOUR_COPIES) {
    if (gone.has(copy.key)) continue
    out[copy.key] = {
      ...WALK_CARD,
      box: copy.box,
      index: copy.index,
      capture_id: copy.capture_id,
      cid: copy.capture_id,
      card: copy.card,
      section: copy.section,
      label: `Box ${copy.box}, Section ${copy.section}, Card ${copy.card}`,
      photo: `photos/${copy.box}/${copy.index}.jpg`,
    }
  }
  return out
}

/** The shipped order with `recorded` of its four copies already sold. */
function shippedOrder(recorded: number): OrderRow {
  return order({
    status: SHIPPED_STATUS,
    open: false,
    terminal: true,
    wanted: 4,
    recorded,
    lines: [{ ...line().line, quantity: 4 }],
    progress: [
      {
        sku: SKU,
        wanted: 4,
        recorded,
        outstanding: 4 - recorded,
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
}

function shippedResolved(recorded: number): ResolvedOrder {
  return {
    key: `TCGplayer:${ORDER_NUMBER}`,
    number: ORDER_NUMBER,
    complete: false,
    outstanding: 0,
    lines: [line({ wanted: 4, owed: 4 - recorded, fulfilled: recorded, outstanding: 0, on_hand: 4 - recorded })],
  }
}

/** The buyer's second order: still open, for another SKU with no copies on hand. It is not walked. */
function siblingOrder(): OrderRow {
  return order({
    key: `TCGplayer:${SIBLING_NUMBER}`,
    number: SIBLING_NUMBER,
    status: 'Ready to ship',
    open: true,
    terminal: false,
    wanted: 1,
    recorded: 0,
    lines: [{ ...line().line, sku: SKU_B, name: 'Dragonite', number: '090' }],
    progress: [],
  })
}

function siblingResolved(): ResolvedOrder {
  return {
    key: `TCGplayer:${SIBLING_NUMBER}`,
    number: SIBLING_NUMBER,
    complete: false,
    outstanding: 1,
    lines: [
      line({
        order: SIBLING_NUMBER,
        order_key: `TCGplayer:${SIBLING_NUMBER}`,
        line: { ...line().line, sku: SKU_B, name: 'Dragonite', number: '090' },
        sku: SKU_B,
        reason: 'no_copies_on_hand',
        wanted: 1,
        owed: 1,
        fulfilled: 0,
        outstanding: 1,
        on_hand: 0,
        picks: [],
      }),
    ],
  }
}

/** The buyer's orders with the shipped order and its open sibling. */
function withSibling(recorded: number): OrdersPayload {
  return payloadOf([shippedOrder(recorded), siblingOrder()], [shippedResolved(recorded), siblingResolved()])
}

/* ---------------------------------------------------------------- 1. the pick chip counts what is still owed */

test('the pick chip says the copies still to pick, and the ones at this stop beside them', async ({ page }) => {
  await open(page, { plan: shippedPlan(new Set(), 3, 1), orders: withSibling(0), cards: shippedCards(new Set()) })
  const chip = page.locator('.orders-pick-chip .orders-pick-live')
  await expect(chip, 'the pick chip is drawn at stop A').toBeVisible()
  await expect(chip, 'four copies are still to pick, three of them here').toHaveText('Pick 4 3 here')
})

test('after one sale at this stop the chip reads Pick 3 and 2 here', async ({ page }) => {
  let gone = new Set<string>()
  const wire = await open(page, {
    plan: () => shippedPlan(gone, gone.has('3/21') ? 2 : 3, 1),
    orders: () => withSibling(gone.size),
    cards: () => shippedCards(gone),
    onPull: () => {
      gone = new Set(['3/21'])
    },
  })
  const chip = page.locator('.orders-pick-chip .orders-pick-live')
  await expect(chip, 'the pick chip is drawn before the sale').toBeVisible()
  await page.locator(`${CURRENT_PICK} .card-locations-row`).nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(chip, 'three copies still to pick, two of them here').toHaveText('Pick 3 2 here')
})

test('one copy left, at this stop, reads Pick 1 alone', async ({ page }) => {
  const gone = new Set(['3/21', '3/22', '3/23'])
  await open(page, { plan: shippedPlan(gone, 0, 1), orders: withSibling(3), cards: shippedCards(gone) })
  await expect(page.locator('.orders-pick-chip .orders-pick-live'), 'the last copy reads alone').toHaveText('Pick 1')
})

test('a copy sold at stop A leaves stop B\'s line and chip unpicked: a sale counts against the stop it was made at', async ({ page }) => {
  let gone = new Set<string>()
  const wire = await open(page, {
    plan: () => shippedPlan(gone, gone.has('3/21') ? 2 : 3, 1),
    orders: () => withSibling(gone.size),
    cards: () => shippedCards(gone),
    onPull: () => {
      gone = new Set(['3/21'])
    },
  })
  // Stop B's line is the one whose only slot is #18, its copy in box 5. Stop A's line lists #17 to #19.
  const stopB = page.locator('.orders-walk-line', { has: page.locator('.orders-walk-slot', { hasText: /^#18$/ }) })
  await expect(stopB, 'stop B\'s line is drawn before the sale').toHaveCount(1)
  await expect(stopB.locator('.orders-walk-pick'), 'stop B reads unpicked before the sale').toHaveText('1 here')
  await page.locator(`${CURRENT_PICK} .card-locations-row`).nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(stopB, 'stop B is not struck through: the copy sold was stop A\'s pick').not.toHaveClass(/is-done/)
  await expect(stopB.locator('.orders-walk-pick'), 'stop B still has its copy to pick, not Picked').toHaveText('1 here')
  await stopB.locator('.orders-walk-press').click()
  await expect(page.locator('.orders-pick-chip .orders-pick-live'), 'the chip at stop B reads Pick, not Picked').toHaveText(/^Pick /)
})

/* ---------------------------------------------------------------- 2. the order panel does not say Done while copies are owed */

/** The lone shipped buyer (no open sibling), with one of its four copies already sold. A shipped
 *  order that still owes copies is under Done, not under Open (D063), and is walkable from there. So
 *  the case checks that the default list has no buyer, then opens the buyer's row under Done. */
async function openLoneShipped(page: Page, plan?: WalkPlan, shipped = 1): Promise<void> {
  const gone = new Set(['3/21'])
  const orders = [shippedOrder(1)]
  const answers = [shippedResolved(1)]
  if (shipped === 2) {
    const number = 'ORD-SHIPPED-2'
    const key = `TCGplayer:${number}`
    orders.push({ ...shippedOrder(1), key, number })
    answers.push({ ...shippedResolved(1), key, number, lines: shippedResolved(1).lines.map((one) => ({ ...one, order: number, order_key: key })) })
  }
  await open(page, { plan: plan ?? shippedPlan(gone, 2, 1), orders: payloadOf(orders, answers), cards: shippedCards(gone) })
  const row = page.locator('.orders-index-row', { hasText: 'Ada Lovelace' })
  /* The empty title is drawn only once the ledger is read, so the absence below is a loaded view's. */
  await expect(page.getByText('Nothing is owed'), 'Open, the default filter, shows no buyer').toBeVisible()
  await expect(row, 'the shipped buyer is not under Open').toHaveCount(0)
  await showDoneOnly(page)
  await expect(row, 'the shipped buyer lists under Done').toHaveCount(1)
  await row.click()
}

test('a shipped order that still owes copies draws no done banner', async ({ page }) => {
  await openLoneShipped(page)
  await expect(page.locator('.orders-walk-done'), 'three copies are still owed, so there is no Shipped or All Sold banner').toHaveCount(0)
})

test('the order panel shows no Done pill while a shipped order still owes copies', async ({ page }) => {
  await openLoneShipped(page)
  const panel = page.locator('.orders-panel-facts')
  await expect(panel, 'the order panel is drawn').toHaveCount(1)
  await expect(panel, 'the status is not Done').not.toContainText('Done')
  /* The one copy sold is on an order the feed has shipped, so there is no parcel to send. */
  await expect(panel.locator('.bn-pill'), 'a buyer of shipped orders only reads Shipped').toContainText('Shipped')
  await expect(page.locator('.orders-walk').getByRole('link', { name: 'Go to Shipping' }), 'nothing of theirs is to send').toHaveCount(0)
})

test('a shipped order that still owes copies is never added to "to pick": its panel says only what was sold, and its rows say shipped', async ({ page }) => {
  await openLoneShipped(page)
  const figures = page.locator('.orders-panel-figures .bn-stat')
  await expect(figures.filter({ hasText: 'sold' }).locator('.bn-stat-value'), 'control: the panel says the one copy sold').toHaveText('1')
  await expect(figures.locator('.bn-stat-label'), 'no "to pick" and no "not in boxes" figure').toHaveText(['sold'])
  const rows = page.locator('.orders-walk-press')
  await expect(rows, 'control: a row at each stop').toHaveCount(2)
  for (const at of [0, 1]) await expect.soft(rows.nth(at), `row ${at + 1} says its pick is on a shipped order`).toContainText(/shipped/i, { useInnerText: true, timeout: 2000 })
})

/* The walk's tools, Fold among them, are drawn only where the page is wide: narrower, an absent Fold proves nothing. */
const DESK = { width: 1440, height: 900 }

test('a shipped order with unmarked cards reads "Shipped" and "not marked sold", in Manage and on its line', async ({ page }) => {
  await setViewport(page, DESK)
  await openLoneShipped(page)
  await expect(page.locator('.orders-walk-tools').getByRole('button', { name: /Sections?$/ }), 'control: a walk with sections offers Fold').toBeVisible()
  await page.locator('main.orders .orders-manage').first().click()
  const row = page.locator('.orders-manage-sheet .bn-set-op').first()
  await expect(row.getByText('Shipped', { exact: true }), 'the order row\'s word').toBeVisible()
  await row.click()
  const sheet = page.locator('.orders-manage-sheet')
  await expect(sheet.locator('.bn-pill').getByText('Shipped', { exact: true }), 'the opened order\'s pill').toBeVisible()
  await expect(sheet.locator('.orders-line-remaining'), 'the line\'s figure').toHaveText('3 not marked sold')
})

for (const shipped of [1, 2]) {
  const title = shipped === 1 ? 'a shipped walk with no card in a box says one sentence and offers no Fold' : 'an empty walk of two shipped orders speaks of two'
  const said = `No unmarked card on ${shipped === 1 ? 'this shipped order' : 'these shipped orders'} is in a box.`
  test(title, async ({ page }) => {
    await setViewport(page, DESK)
    await openLoneShipped(page, walkPlanOf([]), shipped)
    const empty = page.locator('.orders-walk-empty')
    await expect(empty, 'the walk has landed empty, and says why in the shipped words').toHaveText(said)
    await expect(page.getByText(said), 'said once').toHaveCount(1)
    await expect(page.locator('.orders-walk-tools').getByRole('button', { name: /Sections?$/ }), 'no section, so no Fold').toHaveCount(0)
  })
}

/* ---------------------------------------------------------------- 3. the head keeps the card it stands on after a sale */

test('control: the walk head draws the shipped order\'s card before any sale', async ({ page }) => {
  await open(page, { plan: shippedPlan(new Set(), 3, 1), orders: withSibling(0), cards: shippedCards(new Set()) })
  const head = page.locator('.browse-card')
  await expect(head, 'the head is drawn with the card').toContainText('Volcanion')
  await expect(head, 'the head shows its finish').toContainText('Foil')
  await expect(head, 'the head draws a photograph').not.toContainText('No photo was stored')
})

test('after a sale on the copy the head stands on, the head keeps its photograph and finish', async ({ page }) => {
  let gone = new Set<string>()
  let sold = false
  let rereads = 0
  // The copies read that follows the sale: the head is judged once it has landed, never during the
  // gap before it, when the sold copy's card is still the one on screen.
  page.on('request', (request) => {
    if (sold && /\/inventory\/copies$/.test(request.url())) rereads += 1
  })
  const wire = await open(page, {
    plan: () => shippedPlan(gone, gone.has('3/21') ? 2 : 3, 1),
    orders: () => withSibling(gone.size),
    cards: () => shippedCards(gone),
    onPull: () => {
      gone = new Set(['3/21'])
      sold = true
    },
  })
  const head = page.locator('.browse-card')
  await expect(head, 'the head shows its finish before the sale (control)').toContainText('Foil')
  await expect(head, 'the head draws a photograph before the sale (control)').not.toContainText('No photo was stored')
  await page.locator(`${CURRENT_PICK} .card-locations-row`).nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect.poll(() => rereads, 'the copies are read again after the sale').toBeGreaterThan(0)
  // The read has answered and the head has taken it: the settled head, not a frame of the gap.
  await page.waitForLoadState('networkidle')
  await expect(head, 'the head keeps its finish after the sale').toContainText('Foil')
  await expect(head, 'the head keeps its photograph after the sale').not.toContainText('No photo was stored')
})

/* ---------------------------------------------------------------- 4. each receipt names the place its own copy stood at */

test('three digit presses on copies at three places give three receipts, each naming its own place', async ({ page }) => {
  // Three copies of one take, all at stop A: boxes and slots 17, 18 and 19, so three places a receipt can name.
  const wire = await open(page, { plan: shippedPlan(new Set(), 3, 0), orders: withSibling(0), cards: shippedCards(new Set()) })
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull')).length
  // The digits are drawn beside the current pick's presses once the walk has landed; a key pressed before that reaches nothing.
  await expect.poll(() => page.locator(`${CURRENT_PICK} .card-locations-sell`).evaluateAll((els) => els.map((el) => el.getAttribute('aria-keyshortcuts'))), 'the three copies carry their digits').toEqual(['1', '2', '3'])
  for (const [at, key] of (['1', '2', '3'] as const).entries()) {
    await page.keyboard.press(key)
    await expect.poll(pulls, `digit ${key} sent its own pull`).toBe(at + 1)
  }
  const receipts = page.locator('.bn-toast-receipt')
  await expect(receipts, 'one receipt per digit press').toHaveCount(3)
  const cardsNamed = async () => (await receipts.allTextContents()).map((text) => text.match(/Card \d+/)?.[0] ?? text).sort()
  await expect.poll(cardsNamed, 'the three receipts name three different cards, each its own copy\'s place').toEqual(['Card 17', 'Card 18', 'Card 19'])
})

/* A RETURN READ HOLDS THE WALK AND DOES NOT REFUSE THE NEXT SALE. On a return `useOrderWalk`'s `reread` asks the plan
 * again (D73, screens re-read on return), and the server solves it afresh: after a sale it may pick other copies in
 * another section. While the same buyers are walked, the walk keeps its stops and its copies and takes only each held
 * copy's fresh place from the answer, matched by card id (a key is a position, and a removed card slides it). The answer's
 * `owed` already nets out the sales the walk made, so each sale counts once. The control below has no return read. */

/** The copies in the order the rows draw them: row 0 is `3/21`, and a press takes them in this order. */
const PRESS_ORDER = ['3/21', '5/22'] as const

/** A copy in box 4, section 15: the one the solver moves to. */
function otherSectionCopy(here: boolean): WalkPlanCopy {
  return walkPlanCopy({ box: 4, index: 7, capture_id: CID_C, key: '4/7', here, slot: 3, card: 3, label: 'Box 4, Section 15, Card 3', box_total: 40, place: { box_name: 'WB1 R3', section: 15, section_start: 1 } })
}

function otherSectionStop(wanted: number, copies: WalkPlanCopy[]): WalkPlanStop {
  return walkPlanStop({ key: 'box/4/section/15', box: 4, box_name: 'WB1 R3', section: 15, order: 2, takes: [walkPlanTake({ wanted, copies })] })
}

/** Before any write: copies A and B in section 2, and a spare in section 15 that no stop reaches. */
function sectionWithSparePlan(): WalkPlan {
  const [stop] = renumberPlan().stops
  return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 2, copies: [...stop!.takes[0]!.copies, otherSectionCopy(false)] })] })])
}

/** After A's sale, and one card ahead of B removed elsewhere: the solver sends the walk to section 15 for the one copy still
 *  owed, and B, now a spare, has slid to index 21 and card 13 of 32. */
function movedPlan(): WalkPlan {
  const slid = walkPlanCopy({ box: 3, index: 21, capture_id: CID_B, key: '3/21', here: false, place: cardPlace(13, 32, 21) })
  return walkPlanOf([otherSectionStop(1, [otherSectionCopy(true), slid])])
}

const returnToWindow = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })

test('a return read after a sale does not refuse the next sale of the same order', async ({ page }) => {
  let pressed = 0
  const wire = await open(page, {
    plan: () => (pressed === 0 ? sectionWithSparePlan() : movedPlan()),
    refreshed: renumbered,
    onPull: () => {
      pressed += 1
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'before the return read the pane holds both copies').toHaveCount(2)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the first sale reaches the server').toBe(1)

  // A real return fires both events, and the walk's 300ms debounce makes them one read.
  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await returnToWindow(page)
  await landed
  await expect(page.locator('.orders-walk-slot'), 'after the return read the walk lists the held card at the number it has now, and no sold card’s').toHaveText('#13')
  await expect(walkHeads(page), 'the walk keeps its one stop').toHaveCount(1)
  await expect(walkHeads(page), 'the return read does not send the walk to another section').not.toContainText('Section 15')
  await expect(rows, 'the walk keeps both held copies, the sold one too').toHaveCount(2)
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'the sold copy keeps its Undo').toBeVisible()
  await expect(page.locator('.orders-pick-chip .orders-pick-live'), 'one copy is still owed, so the pick is not finished').not.toHaveText(/^Picked/)

  await rows.nth(1).getByRole('button', { name: /^Mark Sold: .*Card 13/ }).click()
  const refusal = page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })
  await expect.poll(() => pullsOf(wire).length, 'the second sale reaches the server').toBe(2)
  expect(await refusal.count(), 'after a return read the next press is not refused').toBe(0)
  expect(pullsOf(wire).map((one) => (one.body as { targets?: unknown }).targets), 'the second sale aims at the position the card has now').toEqual([
    [{ box: 3, index: 21, cid: CID_A }],
    [{ box: 3, index: 21, cid: CID_B }],
  ])
  await expect(page.locator('.orders-pick-chip .orders-pick-live'), 'both copies are picked, so the chip reads Picked').toHaveText(/^Picked/)
})

test('control: with no return read, the next sale of the same order is accepted', async ({ page }) => {
  let pressed = 0
  const wire = await open(page, {
    plan: () => twoCopyPlan(new Set(PRESS_ORDER.slice(0, pressed))),
    onPull: () => {
      pressed += 1
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'before any sale the pane holds both copies').toHaveCount(2)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the first sale reaches the server').toBe(1)
  await expect(rows, 'with no return read the pane still holds both copies').toHaveCount(2)

  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the second sale reaches the server').toBe(2)
  expect(await page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' }).count(), 'no refusal is raised').toBe(0)
  await expect(page.locator('.orders-pick-chip .orders-pick-live'), 'both copies are picked, so the chip reads Picked').toHaveText(/^Picked/)
})

/** The heads of the walk's own stops: the missing cards' group under them draws a head of the same class. */
const walkHeads = (page: Page) => page.getByRole('list', { name: /^The cards to pick/ }).locator('.orders-walk-sect')

/** One take in section 2 with every copy within the stop's reach: `[cid letter, index, card]` each, `total` cards in the section. */
function reachedStop(wanted: number, cards: readonly (readonly [name: string, index: number, card: number])[], total: number): WalkPlanStop {
  const copies = cards.map(([name, index, card]) => walkPlanCopy({ box: 3, index, capture_id: cidOf(name), key: `3/${index}`, place: cardPlace(card, total, index) }))
  return walkPlanStop({ takes: [walkPlanTake({ wanted, copies })] })
}

test('a copy sold elsewhere keeps its row on the walk, marked, and offers no sale', async ({ page }) => {
  // Three copies where two are wanted. Another screen sells A, so B and C each move up one card and still cover the order.
  let elsewhere = false
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([reachedStop(2, [['b', 22, 14], ['c', 23, 15]], 33)])
        : walkPlanOf([reachedStop(2, [['a', 21, 14], ['b', 22, 15], ['c', 23, 16]], 34)]),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'before the return read the pane holds three copies').toHaveCount(3)

  elsewhere = true
  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await returnToWindow(page)
  await landed
  await expect(walkHeads(page), 'the section title counts the cards there now').toContainText('33 cards')
  await expect(rows, 'the copy sold elsewhere keeps its row').toHaveCount(3)
  await expect(rows.nth(0), 'its row says it is gone').toContainText('Gone')
  await expect(rows.nth(0), 'nothing says it was sold: the answer does not say why it left').not.toContainText('Sold')
  await expect(rows.nth(0).getByRole('button', { name: /^(Mark Sold|Undo)/ }), 'its row offers no sale and no Undo').toHaveCount(0)
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold: .*Card 14/ }), 'the next copy is offered at the number it has now').toBeVisible()
  await expect(page.locator('.orders-walk-slot'), 'the list prints only the numbers of copies still there').toHaveText('#14, #15')
  await expect(rows.nth(1).locator('.position-bar-edge-end'), 'control: a copy still there has a ruler that ends at 33').toHaveText('33')
  await expect(rows.nth(0).locator('.position-bar-edge-end'), 'the gone row\'s ruler ends at the section\'s present total').toHaveText('33')
})

test('a return read plans again when the held copies no longer cover what is owed', async ({ page }) => {
  // Two copies held, two owed. Another screen sells A, so only a copy in section 15 can make up the second one.
  let elsewhere = false
  const nowB = (here: boolean) => walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', here, place: cardPlace(14, 33, 22) })
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([
            walkPlanStop({ takes: [walkPlanTake({ wanted: 1, copies: [nowB(true), otherSectionCopy(false)] })] }),
            otherSectionStop(1, [otherSectionCopy(true), nowB(false)]),
          ])
        : sectionWithSparePlan(),
  })
  await expect(walkHeads(page), 'the first plan has one stop').toHaveCount(1)

  elsewhere = true
  await returnToWindow(page)
  await expect(walkHeads(page), 'the walk plans again and adds the second stop').toHaveCount(2)
  await expect(walkHeads(page).nth(1), 'the new stop is the one that holds the other copy').toContainText('Section 15')
})

/** A return to the window, answered: the walk-plan read it starts has reached the page. */
async function returnRead(page: Page): Promise<void> {
  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await returnToWindow(page)
  await (await landed).finished()
}

/** Volcanion the store cannot supply: `onHand` copies for one owed, unless `over` says otherwise. */
const volcanionShort = (onHand: number, over: Partial<WalkPlanShort> = {}): WalkPlanShort => ({
  sku: SKU,
  name: 'Volcanion',
  wanted: 1,
  on_hand: onHand,
  short: 1,
  for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }],
  ...over,
})

const walkLines = (page: Page) => page.locator('.orders-walk-line')
const pickChip = (page: Page) => page.locator('.orders-pick-chip .orders-pick-live')

const owedRef = (owed: number): WalkPlanRef => ({ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed })

/** A walk row, the pane's chip and the strip on one shortage: `n` copies, or none at 0. The pane of a picked line says
 *  Picked and the shortage it holds. */
async function saysShort(page: Page, when: string, n: number, pane: 'asks' | 'picked' = 'asks'): Promise<void> {
  const row = walkLines(page).first().locator('.orders-walk-pick')
  /* A walk with thumbnails holds an unseen count of its own size, which is not a count on screen. */
  const strip = page.locator('.orders-strip-missing:not(.is-held)')
  if (n === 0) {
    await expect.soft(row, `${when}: the row says no shortage`).not.toContainText('Short', { timeout: 2000, ignoreCase: true })
    await expect.soft(pickChip(page), `${when}: the pane says no shortage`).not.toContainText('Short', { timeout: 2000, ignoreCase: true })
    await expect.soft(strip, `${when}: the strip says none is missing`).toHaveCount(0, { timeout: 2000 })
    return
  }
  await expect.soft(row, `${when}: the row says it`).toContainText(`${n} Short`, { timeout: 2000, ignoreCase: true })
  await expect.soft(pickChip(page), `${when}: the pane says it`).toContainText(`${n} Short`, { timeout: 2000, ignoreCase: true })
  if (pane === 'picked') await expect.soft(pickChip(page), `${when}: the pane says the line is picked too`).toContainText('Picked', { timeout: 2000 })
  await expect.soft(strip, `${when}: the strip says no fewer`).toContainText(`${n} not in boxes`, { timeout: 2000 })
}

test('a copy sold on another screen: the row, the pane and the strip say the plan\'s shortfall before the orders are read, through a walk sale and its undo', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  let elsewhere = false
  let sold = false
  const short = volcanionShort(1, { wanted: 2, for: [owedRef(2)] })
  /* The orders read stays as it was until the walk's own sale re-reads it: then one copy is owed and no box holds it. */
  const afterSale = (): OrdersPayload =>
    payloadOf(
      [order({ wanted: 2, recorded: 1 })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line({ wanted: 2, owed: 1, fulfilled: 1, outstanding: 1, on_hand: 0, picks: [] })] }],
    )
  /* The order's own row owes both copies too: the panel counts what is owed from it. */
  const twoOwed = (): OrdersPayload => {
    const payload = oneOpenOrder(0, 2)
    return { ...payload, orders: [{ ...payload.orders[0]!, progress: progressOf({ wanted: 2, recorded: 0 }) }] }
  }
  await open(page, {
    plan: () => (elsewhere ? walkPlanOf(twoCopyPlan(new Set(['3/21'])).stops, [short]) : twoCopyPlan()),
    orders: () => (sold ? afterSale() : twoOwed()),
    cards: groupedCards(twoCopyPlan()),
    onPull: () => {
      sold = true
    },
    onUndo: () => {
      sold = false
    },
  })
  await expect(walkLines(page), 'control: the walk has one line').toHaveCount(1)
  await saysShort(page, 'with both copies in the boxes', 0)
  const pill = page.locator('.orders-panel-facts .bn-pill')
  await expect(pill, 'control: the buyer reads Ready with both copies in the boxes').toHaveText('Ready')
  await expect(panelFigure(page, 'to pick'), 'control: both copies are to pick').toHaveText('2')
  await expect(missingRegion(page), 'control: no card is missing').toHaveCount(0)
  /* The orders read is older than the plan from here on, so every place takes the plan's figure. */
  const oneFigure = async (when: string) => {
    await expect.soft(panelFigure(page, 'not in boxes'), `${when}: the buyer's panel, not in boxes`).toHaveText('1', { timeout: 2000 })
    await expect.soft(panelFigure(page, 'to pick'), `${when}: the buyer's panel, to pick`).toHaveText('1', { timeout: 2000 })
    await expect.soft(page.locator('.orders-buyerchip-text'), `${when}: the narrow chip`).toContainText('1 card to pick', { timeout: 2000 })
    await expect.soft(missingRegion(page).getByRole('listitem'), `${when}: the card has a missing row`).toHaveCount(1, { timeout: 2000 })
    await expect.soft(missingRow(page, 'Volcanion'), `${when}: the row says why, from the copies still on hand`).toContainText('Only 1 on hand', { timeout: 2000 })
    /* He has picked nothing of this buyer's, so the pill cannot say a part is picked. */
    await expect.soft(pill, `${when}: a buyer with a missing copy and nothing picked`).not.toHaveText(/Ready|Done|Partly picked/i, { timeout: 2000 })
  }

  /* The room the head's pill takes in its row. A wider one wraps the figures and moves the walk rows (D313). */
  const pillRoom = async () => {
    await settleMotion(page)
    await afterPaint(page)
    return page.locator('.orders-panel-facts > :first-child').evaluate((node) => Math.round(node.getBoundingClientRect().width))
  }
  const readyRoom = await pillRoom()

  elsewhere = true
  await returnRead(page)
  await saysShort(page, 'after the return read', 1)
  await oneFigure('after the return read')
  expect.soft(await pillRoom(), 'the pill takes the same room when a return turns Ready into a shortage').toBe(readyRoom)

  await page.locator(`${CURRENT_PICK} [data-copy-key="5/22"]`).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: the line is picked').toContainText('Picked')
  await saysShort(page, 'after the walk sale', 1, 'picked')

  await page.keyboard.press('u')
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: the line asks again').toContainText('Pick 1')
  await saysShort(page, 'after the undo', 1)
  await oneFigure('after the undo')
})

test('a shipped order that wants one more is in no "Short"', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  const number = 'ORD-SHIPPED-ONE'
  const key = `TCGplayer:${number}`
  const [progress] = progressOf({ wanted: 1, recorded: 0 })
  const shipped = order({ key, number, status: SHIPPED_STATUS, open: false, terminal: true, wanted: 1, recorded: 0, lines: [{ ...line().line, quantity: 1 }], progress: [progress!] })
  const still = oneOpenOrder(0, 2)
  const payload = payloadOf(
    [still.orders[0]!, shipped],
    [still.resolution.orders[0]!, { key, number, complete: false, outstanding: 0, lines: [line({ order: number, order_key: key, wanted: 1, owed: 1, fulfilled: 0, outstanding: 0, on_hand: 2 })] }],
  )
  const refs = [owedRef(2), { key, number, buyer: 'Ada Lovelace', owed: 1 }]
  const planOf = (gone: ReadonlySet<string>, onHand: number): WalkPlan => {
    const [stop] = twoCopyPlan(gone).stops
    const [take] = stop!.takes
    return walkPlanOf([{ ...stop!, takes: [{ ...take!, for: refs }] }], [volcanionShort(onHand, { wanted: 3, short: 3 - onHand, for: refs })])
  }
  let elsewhere = false
  await open(page, {
    plan: () => (elsewhere ? planOf(new Set(['3/21']), 1) : planOf(new Set(), 2)),
    orders: payload,
    cards: groupedCards(twoCopyPlan()),
  })
  await expect(walkLines(page), 'control: the walk has one line').toHaveCount(1)
  await expect(walkLines(page).first(), 'control: the walk holds the shipped order').toContainText('on shipped orders')
  await saysShort(page, 'with both copies in the boxes', 0)

  elsewhere = true
  await returnRead(page)
  await saysShort(page, 'after one copy is sold elsewhere', 1)
})

/* Three wanted and two in the boxes. By the orders re-read after the sale, the missing copy is stood down, or is back
 * in a box. A copy that came back can leave again on another device: the plan read then says the same shortage as the
 * first one did, and it is the newest word. */
for (const why of ['stood down', 'back in a box'] as const) {
test(`a re-read of the orders that finds one copy ${why} takes the "Short" off the row, the pane and the strip`, async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  let sold = false
  let goneAgain = false
  const orders = (): OrdersPayload =>
    payloadOf(
      [order({ wanted: 3, recorded: sold ? 1 : 0 })],
      [
        {
          key: `TCGplayer:${ORDER_NUMBER}`,
          number: ORDER_NUMBER,
          complete: false,
          outstanding: sold ? 0 : 1,
          lines: [
            line(
              sold
                ? { wanted: 3, owed: 1, fulfilled: 1, outstanding: 0, on_hand: 1, picks: [pick({ index: 22 })] }
                : { wanted: 3, owed: 3, fulfilled: 0, outstanding: 1, on_hand: 2, picks: [pick(), pick({ index: 22 })] },
            ),
          ],
        },
      ],
    )
  await open(page, {
    plan: () =>
      goneAgain
        ? walkPlanOf(twoCopyPlan(new Set(['3/21'])).stops, [volcanionShort(1, { wanted: 2, for: [owedRef(2)] })])
        : walkPlanOf(twoCopyPlan().stops, [volcanionShort(2, { wanted: 3, for: [owedRef(3)] })]),
    orders,
    cards: groupedCards(twoCopyPlan()),
    onPull: () => {
      sold = true
    },
  })
  await saysShort(page, 'before the re-read', 1)

  await page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`).getByRole('button', { name: /^Mark Sold/ }).click()
  await saysShort(page, 'once the orders are read again', 0)

  if (why === 'stood down') return
  goneAgain = true
  await returnRead(page)
  await saysShort(page, 'after the copy left again on another device', 1)
  await expect.soft(panelFigure(page, 'not in boxes'), 'the head counts the copy the newest plan says is missing').toHaveText('1', { timeout: 2000 })
})
}

test('the only copy goes to another buyer: the walk plans again and no line reads Picked', async ({ page }) => {
  let elsewhere = false
  await open(page, {
    plan: () => (elsewhere ? walkPlanOf([twoStopTwoSkuPlan().stops[1]!], [volcanionShort(0)]) : twoStopTwoSkuPlan()),
    orders: allInBoxes(),
  })
  await expect(walkLines(page), 'before the return read the walk lists both cards').toHaveCount(2)
  const pill = page.locator('.orders-panel-facts .bn-pill')
  await expect(pill, 'control: the buyer reads Ready with every copy in the boxes').toHaveText('Ready')

  elsewhere = true
  await returnRead(page)
  await expect(walkLines(page), 'the card the store cannot supply has no line on the new plan').toHaveCount(1)
  await expect(walkLines(page)).toContainText('Tricksy Tentacles')
  await expect(page.locator('.orders-walk-line.is-done'), 'nothing was picked, so no line is done').toHaveCount(0)
  await expect(pickChip(page), 'nothing was picked, so the chip does not read Picked').not.toHaveText(/Picked/)
  await expect(pill, 'nothing was sold and no copy is left, so the buyer is short, not partly picked').toHaveText('1 short')
})

test('a buyer already one card short, a second card then sold on another screen: the pill, the figures, the strip, the missing rows and Manage all say two', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  /* Dragonite has no copy from the start. Volcanion's one copy leaves on another screen. The orders read stays as it was. */
  const none = line({
    sku: '9400002',
    reason: 'no_copies_on_hand',
    fulfilled: 0,
    outstanding: 1,
    on_hand: 0,
    picks: [],
    line: { ...line().line, sku: '9400002', name: 'Dragonite', number: '090' },
  })
  /* A third missing card's line is stood down: it owes nothing, so no "short" count holds it. */
  const stoodDown = line({ sku: '9400003', reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: '9400003', name: 'Dragonair', number: '089' } })
  const base = allInBoxes()
  const [row] = base.orders
  const [answer] = base.resolution.orders
  const closed = { ...row!.progress[1]!, sku: stoodDown.sku, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' as const }
  const orders: OrdersPayload = {
    ...base,
    orders: [{ ...row!, wanted: 4, lines: [...row!.lines, none.line, stoodDown.line], progress: [...row!.progress, { ...row!.progress[1]!, sku: none.sku }, closed] }],
    resolution: { ...base.resolution, orders: [{ ...answer!, outstanding: 2, lines: [...answer!.lines, none, stoodDown] }] },
  }
  const dragonite: WalkPlanShort = { sku: none.sku, name: 'Dragonite', wanted: 1, on_hand: 0, short: 1, for: [owedRef(1)] }
  let elsewhere = false
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([twoStopTwoSkuPlan().stops[1]!], [dragonite, volcanionShort(0)])
        : walkPlanOf(twoStopTwoSkuPlan().stops, [dragonite]),
    orders,
  })
  const pill = page.locator('.orders-panel-facts .bn-pill')
  await expect(pill, 'control: one card is short before the return').toHaveText('1 short')
  await expect(panelFigure(page, 'not in boxes'), 'control: one copy is in no box').toHaveText('1')

  elsewhere = true
  await returnRead(page)
  await expect.soft(pill, 'the buyer pill').toHaveText('2 short', { timeout: 2000 })
  await expect.soft(panelFigure(page, 'not in boxes'), 'the panel, not in boxes').toHaveText('2', { timeout: 2000 })
  await expect.soft(panelFigure(page, 'to pick'), 'the panel, to pick').toHaveText('1', { timeout: 2000 })
  await expect.soft(stripShort(page), 'the strip').toContainText('2 not in boxes', { timeout: 2000 })
  await expect.soft(missingRegion(page).getByRole('listitem'), 'each missing card has its row').toHaveCount(2, { timeout: 2000 })

  await page.locator(`${VIEW} .orders-manage`).first().click()
  const sheet = page.locator('.orders-manage-sheet')
  await expect.soft(sheet, 'the Manage sheet, the figure').toContainText('2 not in boxes', { timeout: 2000 })
  await expect.soft(sheet.locator('.orders-manage-status .bn-pill'), 'the Manage sheet, the pill').toHaveText('2 short', { timeout: 2000 })
  const orderRow = sheet.locator('.bn-set-op', { hasText: ORDER_NUMBER })
  await expect.soft(orderRow, 'the order row under that pill says short (order-walk-plan §14)').toContainText(/short/i, { timeout: 2000 })
  await expect.soft(orderRow, 'a card with no copy left is nothing to check').not.toContainText(/check/i, { timeout: 2000 })
})

test('a card short from the start does not plan the walk again', async ({ page }) => {
  // A is sold here. The answer is short by the same one copy as before, and offers another route that is not needed.
  let pressed = 0
  await open(page, {
    plan: () => walkPlanOf((pressed === 0 ? sectionWithSparePlan() : movedPlan()).stops, [volcanionShort(2)]),
    refreshed: renumbered,
    onPull: () => {
      pressed += 1
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'the sale has landed').toBeEnabled()

  await returnRead(page)
  await expect(page.locator('.orders-walk-slot'), 'the return read has landed').toHaveText('#13')
  await expect(walkHeads(page), 'the walk keeps its one stop').toHaveCount(1)
  await expect(walkHeads(page), 'a shortage the walk started with does not send it to another section').not.toContainText('Section 15')
})

test('a card no order owes any more, its copy still on the shelf, reads Not needed and never Picked', async ({ page }) => {
  // Volcanion's order line is canceled: the answer names it nowhere, and the store still lists its card.
  let canceled = false
  const wire = await open(page, {
    plan: () => (canceled ? walkPlanOf([twoStopTwoSkuPlan().stops[1]!]) : twoStopTwoSkuPlan()),
    orders: twoSkuOrders(),
    /* The store's read of a card carries its place and no neighbors. */
    cards: { '3/21': { ...WALK_CARD, place: walkPlanCopy().place } },
  })
  await expect(walkLines(page)).toHaveCount(2)
  const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await expect(row, 'control: the pane row names its neighbor').toContainText('Keeper of Masks')
  await expect(row.getByRole('button', { name: /^Mark Sold/ }), 'control: the copy is offered for sale').toBeVisible()
  await settleMotion(page)
  const height = Math.round((await row.boundingBox())!.height)

  canceled = true
  await returnRead(page)
  const line = walkLines(page).first()
  await expect(line.locator('.orders-walk-pick'), 'the list line says the card is not needed').toHaveText('Not needed')
  await expect.soft(pickChip(page), 'the pane chip says the same, in title case').toHaveText('Not Needed', { timeout: 2000 })
  await expect.soft(line, 'a line nothing was picked for is not marked done').not.toHaveClass(/is-done/, { timeout: 2000 })
  await expect.soft(page.locator(`${STRIP_CARD}.is-done`), 'and the strip does not tick its card').toHaveCount(0, { timeout: 2000 })
  await expect.soft(line.locator('.orders-walk-slot'), 'the line names no card number').toHaveText('—', { timeout: 2000 })
  await expect.soft(page.locator(`${STRIP_CARD}[title="Volcanion"]`), 'its strip card is muted').toHaveClass(/is-unneeded/, { timeout: 2000 })
  await expect.soft(page.locator(`${STRIP_CARD}[title="Volcanion"] .orders-strip-count`), 'its strip card shows no count').toHaveCount(0, { timeout: 2000 })
  await expect.soft(row, 'the row keeps its neighbor line').toContainText('Keeper of Masks', { timeout: 2000 })
  await expect.soft.poll(async () => Math.round((await row.boundingBox())!.height), { message: 'the row keeps its height', timeout: 2000 }).toBe(height)
  await expect.soft(row.getByRole('button', { name: /^Mark Sold/ }), 'the row offers no sale').toHaveCount(0, { timeout: 2000 })
  await page.keyboard.press('1')
  await afterPaint(page)
  await expect.soft(row.getByRole('button', { name: /^Undo/ }), 'its key sells nothing').toHaveCount(0, { timeout: 2000 })
  expect.soft(pullsOf(wire), 'no pull was sent').toHaveLength(0)
  const refused = page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })
  await expect.soft(refused.first(), 'the key says why it sold nothing').toBeVisible({ timeout: 2000 })
  for (const key of ['1', '1']) await page.keyboard.press(key)
  await afterPaint(page)
  await expect.soft(refused, 'more presses leave one refusal standing, not one for each').toHaveCount(1, { timeout: 2000 })

  /* The Picked toggle folds the picked lines at the press that turns it on. */
  const hide = page.getByRole('button', { name: /^Picked/ })
  await hide.click()
  await hide.click()
  await expect(line, 'the toggle does not fold a line that was not picked').toBeVisible()
})

/** Copy A after a move to another box: the same card id, a new place. */
const movedCopyA = (here: boolean): WalkPlanCopy =>
  walkPlanCopy({
    box: 5,
    index: 9,
    capture_id: CID_A,
    key: '5/9',
    here,
    card: 3,
    label: 'Box Five, Section 2, Card 3',
    place: { box_name: 'Box Five' },
  })

test('a copy moved to another box, with nothing to cover it, plans the walk again at the new box', async ({ page }) => {
  // He stands on the second stop, and it is that stop's card that moves.
  let elsewhere = false
  const other = twoStopTwoSkuPlan().stops[1]!
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([other, walkPlanStop({ key: 'box/5/section/2', box: 5, box_name: 'Box Five', takes: [walkPlanTake({ copies: [movedCopyA(true)] })] })])
        : walkPlanOf([other, walkPlanStop()]),
    orders: allInBoxes(),
  })
  const current = page.locator('.orders-walk-press[aria-current="true"]')
  await page.locator('.orders-walk-press', { hasText: 'Volcanion' }).click()
  await expect(current, 'he stands on the second stop').toContainText('Volcanion')
  await expect(walkHeads(page).nth(1)).toContainText('RB Epics')

  elsewhere = true
  await returnRead(page)
  await expect(walkHeads(page).nth(1), 'the head names the box the card is in now').toContainText('Box Five')
  await expect(walkHeads(page).nth(1)).not.toContainText('RB Epics')
  await expect.soft(current, 'the walk stays on the same card, at the stop it is at now').toContainText('Volcanion', { timeout: 2000 })
})

/* A box the store cannot count has no section, no card number and no label (`capture_server.py`, `_of_uncached`). The server
 * sends a null section start there, which `Place` types as a number. */
const movedToUncounted = (): WalkPlanCopy => {
  const moved = movedCopyA(false)
  return { ...moved, place: { ...moved.place, section: null, section_start: null as unknown as number, section_end: null, card: null, slot: null, label: null, fraction: null, box_total: 0 } }
}

for (const [where, movedAway] of [['', () => movedCopyA(false)], [' whose new place has no section', movedToUncounted]] as const) {
  test(`a copy moved to another box${where}, with a copy left to cover it, leaves the stop its line was at`, async ({ page }) => {
    let elsewhere = false
    const b = walkPlanCopy({ box: 3, index: 22, capture_id: cidOf('b'), key: '3/22', place: cardPlace(14, 33, 22) })
    await open(page, {
      plan: () =>
        elsewhere
          ? walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, copies: [b, movedAway()] })] })])
          : walkPlanOf([reachedStop(1, [['a', 21, 14], ['b', 22, 15]], 34)]),
    })
    const slot = page.locator('.orders-walk-slot')
    await expect(slot).toContainText('#14, #15')

    elsewhere = true
    await returnRead(page)
    await expect(page.locator('.orders-walk-slot'), 'the line lists only the copy still at this stop, not the number the moved one has elsewhere').toHaveText('#14')
    await expect.soft(page.getByRole('button', { name: /1 more elsewhere$/ }), 'the moved copy is offered as one elsewhere, not at this stop').toBeVisible({ timeout: 2000 })
    await expect.soft(page.locator(`${CURRENT_PICK} .card-locations-row`), 'the pane draws only this stop’s copy unfolded').toHaveCount(1, { timeout: 2000 })
    await expect(walkHeads(page), 'the walk keeps its stop').toContainText('RB Epics')
    await expect(walkHeads(page)).toHaveCount(1)
  })
}

/* A sold copy is in no later read, so the walk holds its place, and says it under the names the newest read gives. */
test('a renamed box and section rename the head of the stop the walk holds, and its sold row', async ({ page }) => {
  let sold = false
  let renamed = false
  const names = () => (renamed ? { box_name: 'Vintage', section_name: 'Promos' } : { box_name: 'RB Epics', section_name: 'Rares' })
  const onHand = () =>
    [21, 22]
      .filter((index) => !(sold && index === 21))
      .map((index) =>
        walkPlanCopy({
          index,
          capture_id: index === 21 ? CID_A : CID_B,
          /* The label is the server's: the box's name, then the section and the card (`pipeline/join.py:place_label`). */
          place: { ...names(), label: `${names().box_name}, Section 2, Card ${index - 4}` },
        }),
      )
  await open(page, {
    plan: () => walkPlanOf([walkPlanStop({ ...names(), takes: [walkPlanTake({ wanted: onHand().length, copies: onHand() })] })]),
    orders: () => oneOpenOrder(0, sold ? 1 : 2),
    cards: (): Record<string, object> =>
      Object.fromEntries(onHand().map((copy) => [copy.key, { ...WALK_CARD, index: copy.place.index, cid: copy.cid, capture_id: copy.capture_id, place: copy.place }])),
    onPull: () => {
      sold = true
    },
  })
  const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await expect(row, 'control: the row names the section').toContainText('Rares')
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(row.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
  const photo = page.locator('img.browse-photo')
  await expect(photo, 'control: the sold copy\'s photograph is named by its box and section').toHaveAttribute('alt', /RB Epics, Section 2$/)

  renamed = true
  await returnRead(page)
  await expect.soft(row.getByRole('button', { name: /^Undo/ }), 'the sold row\'s Undo speaks the box\'s new name').toHaveAccessibleName(/Vintage/, { timeout: 2000 })
  await expect.soft(row.getByRole('button', { name: /^Undo/ }), 'the sold row\'s Undo speaks no old box name').not.toHaveAccessibleName(/RB Epics/, { timeout: 2000 })
  await expect.soft(photo, 'the photograph of the sold copy is named by the box\'s new name').toHaveAttribute('alt', /Vintage, Section 2$/, { timeout: 2000 })
  await expect(walkHeads(page), 'the head carries the name the store gives the box now').toContainText('Vintage')
  await expect(walkHeads(page), 'control: the head carries the section’s new name').toContainText('Promos')
  await expect.soft(row, 'the sold row names the section as the head does').toContainText('Promos', { timeout: 2000 })
  await expect.soft(row, 'the sold row names the box as the head does').toContainText('Vintage', { timeout: 2000 })
})

/* The row kept for Undo lists no unsold copy, so its head's name comes from the rest of the answer that names the box. */
test('a renamed box and section rename the head of the stop kept for a sold row, and the row', async ({ page }) => {
  const [epics] = twoStopTwoSkuPlan().stops
  const first = {
    ...epics!,
    section_name: 'Rares',
    takes: epics!.takes.map((take) => ({ ...take, copies: take.copies.map((copy) => ({ ...copy, place: { ...copy.place, section_name: 'Rares' } })) })),
  }
  /* The other card has a spare in the sold copy's section, so the new read names that section. */
  const other = (box_name: string, section_name: string) =>
    walkPlanStop({
      key: 'box/3/section/4',
      section: 4,
      order: 2,
      box_name,
      takes: [
        walkPlanTake({
          sku: SKU_B,
          name: 'Tricksy Tentacles',
          number_display: '008',
          copies: [
            walkPlanCopy({ box: 3, index: 40, capture_id: CID_B, cid: CID_B, key: '3/40', card: 30, place: { section: 4, box_name } }),
            walkPlanCopy({ box: 3, index: 41, capture_id: cidOf('d'), key: '3/41', card: 31, place: { section_name, box_name }, here: false }),
          ],
        }),
      ],
    })
  /* A card the walk does not hold, so the walk takes the new plan. */
  const after = walkPlanOf([other('Vintage', 'Promos'), dragoniteStop()])
  const sold = new Set<string>()
  await open(page, {
    plan: () => (sold.has(SKU) ? after : walkPlanOf([first, other('RB Epics', 'Rares')])),
    orders: () => ordersSold([{ number: ORDER_NUMBER, cards: [[SKU, 'Volcanion'], [SKU_B, 'Tricksy Tentacles']] }], sold),
    /* The store lists no sold copy: a card still on hand would read as the sale taken back elsewhere. */
    cards: (): Record<string, object> => (sold.has(SKU) ? {} : { '3/21': WALK_CARD }),
    onPull: () => {
      sold.add(SKU)
    },
  })
  await expect(walkHeads(page).filter({ hasText: 'Section 2' }), 'control: the stop is titled with its box').toContainText('RB Epics')
  const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(row.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()

  await returnRead(page)
  await expect(walkHeads(page).filter({ hasText: 'Section 4' }), 'control: the answer names the box Vintage now').toContainText('Vintage')
  await expect(walkLines(page).filter({ hasText: 'Dragonite' }), 'control: the walk holds the new plan').toBeVisible()
  await expect.poll(async () => (await walkHeads(page).allTextContents()).join(' | '), { message: 'the kept stop carries the name the store gives the box now', timeout: 2000 }).toMatch(/Vintage\W*Section 2/)
  await expect(walkHeads(page).filter({ hasText: 'Section 2' }), 'control: the kept head carries the section’s new name').toContainText('Promos')
  /* The walk stands on the new plan's card until the kept line is pressed. */
  await walkLines(page).filter({ hasText: 'Volcanion' }).locator('.orders-walk-press').click()
  await expect(row, 'the sold row names the section as the head does').toContainText('Promos', { timeout: 2000 })
})

/* A copy with no label is one of two things, as the server sends them. Pooled (`located: false`) is known, and its key
   tells it from the card's other pooled copies. In a box that cannot be counted (`located: true`) the place cannot be
   read, and a key or an index is no place. */
const NO_LABEL = [
  {
    title: 'a walk copy whose place cannot be read is named "place unknown", never by its key or index',
    place: { located: true },
    pooled: false,
    says: /place unknown/i,
    back: /is back, place unknown\./,
    already: /Another screen already undid it\. Its place is unknown\./,
  },
  {
    title: 'a pooled walk copy is named pooled with its key on the presses, the photograph and both toasts, never "place unknown"',
    place: { located: false, game: 'pokemon_code', game_display: 'Pokémon code cards' },
    pooled: true,
    says: /pooled, 3\/21/,
    back: /is back, pooled, 3\/21\./,
    already: /Another screen already undid it\. It is pooled, 3\/21\./,
  },
]

for (const shape of NO_LABEL) {
  test(shape.title, async ({ page }) => {
    const copy = walkPlanCopy({ label: null, card: null, slot: null, place: { ...shape.place, section: null, section_start: null as unknown as number, fraction: null, box_total: 0 } })
    const stop = walkPlanStop({ takes: [walkPlanTake({ copies: [copy] })], ...(shape.pooled ? { pooled: true, box: null, section: null } : {}) })
    let elsewhere = false
    let sold = false
    /* From the second half on, the reads follow the sale: a plan that still lists a sold copy drops its Undo. */
    const gone = () => elsewhere && sold
    await open(page, {
      plan: () => walkPlanOf(gone() ? [] : [stop]),
      orders: oneOpenOrder(0, 1),
      cards: (): Record<string, object> => (gone() ? {} : { '3/21': { ...WALK_CARD, place: copy.place } }),
      onPull: () => {
        sold = true
      },
      onUndo: () => {
        sold = false
      },
      refuse: (body) => (body.undo === true && elsewhere ? { status: 409, code: 'pull_not_recorded', message: 'That pull is no longer recorded.' } : null),
    })
    const asPlace = /\b\d+\/\d+\b|\bindex \d+/i
    const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
    const sale = row.getByRole('button', { name: /^Mark Sold/ })
    await expect.soft(sale, 'the sale press names the place').toHaveAccessibleName(shape.says, { timeout: 2000 })
    /* A pooled copy's key tells it apart, so only an unread place must name none. */
    if (!shape.pooled) await expect.soft(sale, 'the sale press names no key').not.toHaveAccessibleName(asPlace, { timeout: 2000 })

    const photo = page.locator(`${CURRENT_PICK} img.browse-photo`)
    await expect(photo, 'control: the pane draws the photograph').toBeVisible()
    await expect.soft(photo, 'the pane photograph is named by the place').toHaveAttribute('alt', shape.says, { timeout: 2000 })
    await page.getByRole('button', { name: 'Open the photograph full size' }).click()
    const full = page.getByRole('dialog', { name: 'The photograph, full size' })
    await expect(full, 'control: the full photograph is open').toBeVisible()
    if (!shape.pooled) await expect.soft(full.locator('img'), 'the full photograph is named without a key').not.toHaveAttribute('alt', asPlace, { timeout: 2000 })
    await expect.soft(full.locator('img'), 'the full photograph is named by the place').toHaveAttribute('alt', shape.says, { timeout: 2000 })
    await page.keyboard.press('Escape')
    await expect(full).toHaveCount(0)

    await sale.click()
    const undo = row.getByRole('button', { name: /^Undo/ })
    await expect(undo, 'control: the sale has landed').toBeEnabled()
    await expect.soft(undo, 'the Undo names the place').toHaveAccessibleName(shape.says, { timeout: 2000 })
    if (!shape.pooled) await expect.soft(undo, 'the Undo names no key').not.toHaveAccessibleName(asPlace, { timeout: 2000 })
    const receipt = page.locator('.bn-toast-receipt')
    await expect(receipt, 'control: the sale is receipted').toBeVisible()
    const said = await receipt.innerText() // read once: the toast leaves on its own clock
    expect.soft(said, 'the sale toast names the place').toMatch(shape.says)
    if (!shape.pooled) expect.soft(said, 'the toast gives no key or index as a place').not.toMatch(asPlace)

    await undo.click()
    const undone = page.locator('.bn-toast', { hasText: 'Pull undone' })
    await expect(undone, 'control: the undo is said').toBeVisible()
    expect.soft(await undone.innerText(), 'the undo toast says the card is back, and where').toMatch(shape.back)

    /* The same Undo, once another screen has put the copy back first. */
    elsewhere = true
    await sale.click()
    await expect(undo, 'control: the second sale has landed').toBeEnabled()
    await undo.click()
    const already = page.locator('.bn-toast', { hasText: 'Already undone' })
    await expect(already, 'control: the undo is answered as already undone').toBeVisible()
    expect.soft(await already.innerText(), 'it says who undid it, then where the card is').toMatch(shape.already)
  })
}

test('a copy whose place comes back with no section has not moved', async ({ page }) => {
  // The answer offers another section first, and says A with no section, as it does for a box it cannot count.
  let elsewhere = false
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([otherSectionStop(1, [otherSectionCopy(true), walkPlanCopy({ here: false, card: 9, place: { section: null } })])])
        : walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies: [walkPlanCopy(), otherSectionCopy(false)] })] })]),
  })
  await expect(walkHeads(page)).toHaveCount(1)

  elsewhere = true
  await returnRead(page)
  await expect(page.locator('.orders-walk-slot'), 'the return read has landed, and the copy stays on its line').toHaveText('#9')
  await expect(walkHeads(page), 'the walk does not plan again for a place that names no section').not.toContainText('Section 15')
})

test('once nothing is owed, a return read still moves the card numbers', async ({ page }) => {
  // The walk sells A and fills the order. A card ahead of B is then sold elsewhere. No order owes the card, so only the store names B.
  let sold = false
  let elsewhere = false
  const wire = await open(page, {
    plan: () => {
      if (sold) return walkPlanOf([])
      return walkPlanOf([reachedStop(1, [['a', 21, 14], ['b', 22, 15]], 34)])
    },
    /* Nothing short: a shortfall would name the card, and the store would not be asked about it. */
    orders: oneOpenOrder(0),
    cards: (): Record<string, object> =>
      elsewhere ? { '3/22': { ...WALK_CARD, index: 22, cid: CID_B, capture_id: CID_B, place: cardPlace(13, 32, 22) } } : { '3/21': WALK_CARD },
    refreshed: renumbered,
    onPull: () => {
      sold = true
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'the sale has landed').toBeEnabled()
  await expect(rows.nth(1), 'the sale moves B up').toContainText('Card 14')

  // The read of one box carries each card's neighbors, and the read of the copies does not.
  const now = { ...cardPlace(13, 32, 22), neighbors: { prev: null, next: { slot: 14, index: 23, name: 'Shadow Veil' } } }
  await page.route(/\/inventory\/3(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: { '3/22': { ...WALK_CARD, index: 22, cid: CID_B, capture_id: CID_B, place: now } } }),
    }),
  )
  elsewhere = true
  await returnRead(page)
  await expect(rows.nth(1), 'B reads the number the store gives it now').toContainText('Card 13')
  await expect(page.locator('.orders-walk-slot'), 'a picked line names no card number').toHaveText('—')
  await expect(walkHeads(page), 'the section title counts the cards there now').toContainText('32 cards')
  await expect.soft(rows.nth(1), 'the neighbor line is the one the box read gives').toContainText('Shadow Veil', { timeout: 2000 })
  await expect.soft(rows.nth(1).getByRole('button', { name: /^Mark Sold/ }), 'a filled line whose orders owe nothing offers no sale').toHaveCount(0, { timeout: 2000 })
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await afterPaint(page)
  await expect.soft(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' }).first(), 'its key says why it sold nothing').toBeVisible({ timeout: 2000 })
  expect.soft(pullsOf(wire), 'the keys sent no pull after the one sale').toHaveLength(1)
})

test('a sale taken back on another screen raises what is owed again', async ({ page }) => {
  // No Undo is pressed here: the answers list the sold copy, and its owed figure, again.
  let sold = false
  const wire = await open(page, {
    plan: renumberPlan(),
    orders: () => oneOpenOrder(0, sold ? 1 : 2),
    refreshed: renumbered,
    onPull: () => {
      sold = true
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'the sale has landed').toBeEnabled()
  await expect(pickChip(page), 'one copy is owed after the sale').toHaveText('Pick 1')

  sold = false
  await returnRead(page)
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ }), 'the copy is offered for sale again').toBeVisible()
  await expect(pickChip(page), 'both copies are owed again').toHaveText('Pick 2')
  expect(pullsOf(wire), 'the walk sent no undo of its own').toHaveLength(1)
})

/* A copy sold to someone else lowers what a line wants; one sold to these orders elsewhere counts as picked. One card at two
 * stops: the first stop's only copy, A, leaves on another screen. */
for (const owedAfter of [2, 1]) {
  test(`a copy that left, with ${owedAfter} still owed, leaves its line ${owedAfter === 2 ? 'Not needed' : 'Picked'}`, async ({ page }) => {
    const before = groupedPlan({ first: { wanted: 1, here: ['a'] }, last: { wanted: 1, here: ['e', 'f'] } })
    const ref = { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: owedAfter }
    const after = walkPlanOf([
      walkPlanStop({
        key: 'box/5/section/2',
        box: 5,
        order: 3,
        takes: [walkPlanTake({ wanted: owedAfter, for: [ref], copies: [groupCopy('e', true), groupCopy('f', true)] })],
      }),
    ])
    let elsewhere = false
    /* The orders owe what the plan served beside them owes: an older figure would reach the walk as the shortfall's. */
    const wire = await open(page, { plan: () => (elsewhere ? after : before), orders: () => oneOpenOrder(3, elsewhere ? owedAfter : 2), cards: groupedCards(before) })
    await expect(walkLines(page)).toHaveCount(2)

    elsewhere = true
    await returnRead(page)
    const [first, last] = [walkLines(page).nth(0).locator('.orders-walk-pick'), walkLines(page).nth(1).locator('.orders-walk-pick')]
    if (owedAfter === 2) {
      await expect(last, 'the other stop takes on the copy still owed').toContainText('Pick 2')
      await expect(first, 'the first stop has nothing left to supply, and nothing was picked for it').toHaveText('Not needed')

      /* The card is still owed, so the key on the closed line does not say that nobody owes it. */
      await walkLine(page, 0).click()
      await page.getByRole('button', { name: /more elsewhere$/ }).click()
      await expect(pickChip(page), 'control: the walk stands on the closed line').toHaveText(/^Not needed$/i)
      for (const key of ['1', '2', '3']) await page.keyboard.press(key)
      await expect.soft(page.locator('.bn-toast', { hasText: 'The walk asks for no copy of it here.' }).first(), 'the key says why it sold nothing').toBeVisible({ timeout: 2000 })
      await afterPaint(page)
      await expect.soft(page.locator('.bn-toast', { hasText: 'The walk asks for no copy of it here.' }), 'three presses leave one refusal standing').toHaveCount(1, { timeout: 2000 })
      await expect.soft(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' }), 'and does not say that nobody owes it').toHaveCount(0, { timeout: 2000 })
      expect.soft(pullsOf(wire), 'no pull was sent').toHaveLength(0)
    } else {
      await expect(first, 'the orders owe one less, so the copy that left filled this line').toContainText('Picked')
      await expect(last).toContainText('Pick 1')
      await expect.soft(first, 'the filled line counts the newer owed figure').toHaveText('Picked 1', { timeout: 2000 })
    }
  })
}

/** `twoSkuOrders` with every card in the boxes, so "to pick" counts them all. `volcanion` replaces its first line. */
function allInBoxes(volcanion?: ResolvedLine): OrdersPayload {
  const both = twoSkuOrders()
  const [only] = both.resolution.orders
  const lines = [volcanion ?? only!.lines[0]!, { ...only!.lines[1]!, fulfilled: 1, outstanding: 0 }]
  return { ...both, resolution: { ...both.resolution, orders: [{ ...only!, outstanding: 0, lines }] } }
}

/** `allInBoxes` where Volcanion was wanted twice and `owed` copies are still owed, the order's own row saying so too. */
function twoWanted(owed: number, wanted = 2): OrdersPayload {
  const volcanionLine =
    wanted === 2 ? oneOpenOrder(0, owed).resolution.orders[0]!.lines[0]! : line({ wanted, owed, fulfilled: wanted - owed, outstanding: 0, on_hand: owed + 1, picks: [pick()] })
  const payload = allInBoxes(volcanionLine)
  const [row] = payload.orders
  const [volcanion] = progressOf({ wanted, recorded: wanted - owed })
  return { ...payload, orders: [{ ...row!, wanted: wanted + 1, recorded: wanted - owed, progress: [volcanion!, row!.progress[1]!] }] }
}

/** Volcanion has one copy left to pick and Tricksy Tentacles one, with the walk standing on Volcanion. Every place that
 *  counts them says so: the list, the pane, the strip's badges (two, of 1 each), the chip's line and the buyer's panel, which heads the walk of one buyer. */
async function expectOneFigure(page: Page, listSays: string, when: string): Promise<void> {
  await expect.soft(walkLines(page).first().locator('.orders-walk-pick'), `${when}: the list`).toHaveText(listSays, { timeout: 2000 })
  await expect.soft(pickChip(page), `${when}: the pane`).toHaveText('Pick 1', { timeout: 2000 })
  await expect.soft(page.locator('.orders-strip-count'), `${when}: the badges, which add up to the head's 2`).toHaveText(['1', '1'], { timeout: 2000 })
  await expect.soft(page.locator('.orders-buyerchip-text'), `${when}: the line that heads the walk on a narrow column`).toContainText('2 cards to pick', { timeout: 2000 })
  await expect.soft(panelFigure(page, 'to pick'), `${when}: the buyer's panel`).toHaveText('2', { timeout: 2000 })
}

test('after a sale in the walk, before and after a return, a line that wants two says one figure everywhere, and Picked counts its rows', async ({ page }) => {
  let sold = 0
  const other = walkPlanStop({ key: 'box/4/section/2', box: 4, order: 2, takes: [walkPlanTake({ sku: SKU_B, name: 'Tricksy Tentacles', copies: [groupCopy('c', true)] })] })
  const plan = () => walkPlanOf([...twoCopyPlan(new Set(PRESS_ORDER.slice(0, sold))).stops, other])
  await open(page, {
    plan,
    orders: () => twoWanted(2 - sold),
    cards: groupedCards(walkPlanOf([...twoCopyPlan().stops, other])),
    onPull: () => {
      sold += 1
    },
  })
  const sell = async (key: string) => {
    const row = page.locator(`${CURRENT_PICK} [data-copy-key="${key}"]`)
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    await expect(row.getByRole('button', { name: /^Undo/ }), 'the sale has landed').toBeEnabled()
  }
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'before any sale the line wants both copies').toHaveText('Pick 2')

  await sell('3/21')
  await expectOneFigure(page, 'Pick 1', 'after his sale')

  await returnRead(page)
  await expectOneFigure(page, 'Pick 1', 'after his sale and a return')

  await sell('5/22')
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'both copies are picked').toContainText('Picked')

  /* The line wants two copies and is one row: the toggle counts the row. */
  const hide = page.locator('.orders-walk-tools').getByRole('button', { name: /^Picked/ })
  const count = hide.locator('.bn-hidetoggle-count')
  await hide.click()
  await expect.soft(count, 'with the toggle off, the one row a press would hide').toHaveText('1')
  await hide.click()
  await expect(walkLines(page), 'the press hides the one picked row').toHaveCount(1)
  await expect.soft(count, 'with the toggle on, the one row it hides').toHaveText('1')
})

test('the next place the chip names skips a line that is done, though a spare copy of its card is unsold', async ({ page }) => {
  const plan = walkPlanOf([
    walkPlanStop({ takes: [walkPlanTake({ wanted: 1, copies: [groupCopy('a', true), groupCopy('b', true)] })] }),
    walkPlanStop({ key: 'box/4/section/2', box: 4, order: 2, takes: [walkPlanTake({ sku: SKU_B, name: 'Tricksy Tentacles', copies: [groupCopy('c', true)] })] }),
  ])
  await open(page, { plan, orders: allInBoxes(), cards: groupedCards(plan) })
  const chip = page.locator('.orders-buyerchip-text')
  await expect(chip, 'control: before the sale the next place is in Box 3').toContainText(/next: Box 3/)
  const slot = walkLines(page).first().locator('.orders-walk-slot')
  await expect(slot, 'control: before the sale the line names its numbers').toContainText('#21')

  const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(row.getByRole('button', { name: /^Undo/ }), 'the sale has landed').toBeEnabled()

  await expect(chip, 'the next place is the other card\'s, not the spare of the card just picked').toContainText(/next: Box 4/)
  await expect(slot, 'a picked line names no card number, though a spare is unsold').toHaveText('—')
})

test('a line that wants two, with one copy sold to these orders elsewhere, asks for one in the list and the pane, then reads Picked', async ({ page }) => {
  // Volcanion wants two, A and B. Another screen sells A for this order. His own sale of the other card then reads the orders again.
  let elsewhere = false
  const other = walkPlanStop({ key: 'box/4/section/2', box: 4, order: 2, takes: [walkPlanTake({ sku: SKU_B, name: 'Tricksy Tentacles', copies: [groupCopy('c', true)] })] })
  const plan = () => walkPlanOf([...twoCopyPlan(new Set(elsewhere ? ['3/21'] : [])).stops, other])
  const orders = () => twoWanted(elsewhere ? 1 : 2)
  // A sold card is no longer read back, so the walk cannot find it on hand again.
  await open(page, { plan, orders, cards: () => groupedCards(plan()) })
  const line = walkLines(page).first()
  const pick = line.locator('.orders-walk-pick')
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(pick, 'before the return read the line wants both copies').toHaveText('Pick 2')

  elsewhere = true
  await returnRead(page)
  await walkLine(page, 0).click()
  await expect(rows.first(), 'the return read has landed').toContainText('Gone')
  await expectOneFigure(page, 'Pick 1', 'after a copy was sold elsewhere and a return')

  await walkLine(page, 1).click()
  const reread = page.waitForResponse(/\/orders$/)
  await rows.first().getByRole('button', { name: /^Mark Sold/ }).click()
  await reread
  await walkLine(page, 0).click()
  await expect(pickChip(page), 'the pane asks for the one copy left').toHaveText('Pick 1')
  await expect(pick, 'the list asks for the same one, never more than its own total').toHaveText('Pick 1')
  await expect(line, 'one copy is still to pick, so the line is not done').not.toHaveClass(/is-done/)

  await page.locator(`${CURRENT_PICK} [data-copy-key="5/22"]`).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(pick, 'his sale of the last copy fills the line').toContainText('Picked')
  await expect(line).toHaveClass(/is-done/)
})

/* START WALK LANDS ON THE FIRST STOP. A tick, or a re-read on return, keeps the place the walk stands on. The Start Walk
 * press starts over, both when it changes the walked set and when every other buyer was ticked already. */
for (const ticked of [false, true]) {
  test(`Start Walk stands on the first stop, ${ticked ? 'when the walked set does not change' : 'when the walked set grows'}`, async ({ page }) => {
    // One copy of each card is on hand, so with both buyers walked each take still wants one and names both orders.
    const both = (): WalkPlan =>
      walkPlanOf(
        twoStopTwoSkuPlan().stops.map((stop) => ({
          ...stop,
          takes: stop.takes.map((take) => ({ ...take, for: [...take.for, { key: 'TCGplayer:ORD-B1', number: 'ORD-B1', buyer: 'Ben Franklin', owed: 1 }] })),
        })),
      )
    await open(page, { plan: (keys) => (keys.length > 1 ? both() : twoStopTwoSkuPlan()), orders: twoBuyersOpen(twoSkuOrders()) })
    const current = page.locator('.orders-walk-press[aria-current="true"]')
    await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
    await expect(current, 'he stands on the second stop').toContainText('Tricksy Tentacles')

    if (ticked) {
      const landed = page.waitForResponse(/\/orders\/walk-plan$/)
      await page.locator('.orders-index-item', { hasText: 'Ben Franklin' }).locator('.orders-index-tick input').check()
      await landed
      await afterPaint(page)
      await expect(current, 'a tick keeps the place he stands on').toContainText('Tricksy Tentacles')
    }

    await page.getByRole('button', { name: /^start walk/i }).click()
    await expect(page.getByRole('button', { name: /^stop$/i }), 'the walk is started').toBeVisible()
    await expect(current, 'Start Walk stands on the first stop').toContainText('Volcanion')
    await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).first(), 'the card pane shows the first stop’s card').toContainText('RB Epics')
  })
}

test('a return read that lands after a newer sale keeps that sale’s owed figure, so the copy still owed is offered', async ({ page }) => {
  /* The return read is sent after the first sale and answered after the second. It shows the copies as they stood then:
     two still owed. The second sale's reply says one is owed. The walk keeps the reply's figure, so the third copy is
     offered. On main the stale plan's two, less the two sales the walk tallied, reads none left, and the press is refused. */
  const LATE = ['3/21', '3/22'] as const
  let pressed = 0
  const wire = await open(page, {
    plan: () => sectionPlan(3, new Set(LATE.slice(0, pressed)), 3, true),
    orders: sectionOrders(3),
    // Each sale moves the cards behind it up by one (D58).
    refreshed: (refresh) => refresh.map((one) => cardPlace(14 + one.index - 21 - pressed, 34 - pressed, one.index)),
    onPull: () => {
      pressed += 1
    },
  })
  const sellOf = (key: string) => page.locator(`${CURRENT_PICK} [data-copy-key="${key}"] .card-locations-sell`)
  await expect(sellOf('3/23'), 'before any sale the third copy is offered').toHaveCount(1)

  await sellOf('3/21').click()
  await expect.poll(() => pullsOf(wire).length, 'the first sale reaches the server').toBe(1)

  /* The return read: the first one after the sale is held, and answered with the plan as it stood when it was sent. */
  const late = gate()
  let holdNext = false
  let held = 0
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if (!holdNext) return route.fallback()
    holdNext = false
    held += 1
    const sentAt = JSON.stringify(sectionPlan(3, new Set(LATE.slice(0, pressed)), 3, true))
    await late.promise
    await route.fulfill({ status: 200, contentType: 'application/json', body: sentAt })
  })
  holdNext = true
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => held, 'the return read is out and held at the server').toBe(1)

  await sellOf('3/22').click()
  await expect.poll(() => pullsOf(wire).length, 'the second sale reaches the server').toBe(2)

  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  late.release()
  await (await landed).finished()
  await afterPaint(page)
  await expect(sellOf('3/23'), 'the copy still owed is in the pane once the late read lands').toBeEnabled()
  await expect.soft(page.locator(`${CURRENT_PICK} [data-copy-key="3/23"]`), 'the late read does not wipe the newer number in the pane').toContainText('Card 14')
  await expect.soft(page.locator('.orders-walk-slot'), 'the list prints the newer number of the card left, and no sold card’s').toHaveText('#14')
  await expect.soft(walkHeads(page), 'the section title counts the cards there now').toContainText('32 cards')

  /* The third row sits under the two receipts' toasts, so its digit key sells it. */
  await expect(sellOf('3/23'), 'the third row is sold by the key 3').toHaveAttribute('aria-keyshortcuts', '3')
  await page.keyboard.press('3')
  const refusal = page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })
  await expect.poll(() => pullsOf(wire).length, 'the copy still owed reaches the server: the newer reply says one is owed').toBe(3)
  expect(await refusal.count(), 'the late return read does not overwrite the newer sale’s owed figure, so no refusal is raised for the copy still owed').toBe(0)
  expect((pullsOf(wire)[2]!.body as { targets: PullTarget[] }).targets.map((one) => one.cid), 'the third sale is the third copy’s').toEqual([CID_C])
})

/* A walk pull the server refuses because its order was canceled, or its line stood down, after the walk was
   read. The toast says so in plain words, tells him to put the card back, and names neither the order key
   nor the SKU (D196). The 409 bodies are the server's own words, copied as test data from
   `server/capture_server.py`'s `_ORDER_CANCELED_WORDS` and `_LINE_STOOD_DOWN_WORDS`: neither names the key
   or the SKU, so the toast must show them as they stand. */
const WALK_REFUSALS = [
  {
    code: 'order_canceled',
    message: 'This order was canceled. Put back any card you took for it.',
    sentence: 'This order was canceled. Put back any card you took for it.',
  },
  {
    code: 'line_stood_down',
    message: 'This card is no longer needed for this order. Put it back where you found it.',
    sentence: 'This card is no longer needed for this order. Put it back where you found it.',
  },
]
for (const refusal of WALK_REFUSALS) {
  test(`a walk pull refused as ${refusal.code} toasts the plain sentence, with no order key and no SKU`, async ({ page }) => {
    await open(page)
    // Registered after `open`, so this answer takes precedence over the walk's own success route.
    await page.route(/\/orders\/pull$/, (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: refusal.code, message: refusal.message } }),
      }),
    )
    const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    const toast = page.locator('.bn-toast', { hasText: 'Not marked sold' })
    await expect(toast, `the ${refusal.code} refusal is toasted`).toBeVisible()
    await expect(toast, `the ${refusal.code} toast says what happened and to put the card back`).toContainText(refusal.sentence)
    await expect(toast, `the ${refusal.code} toast names no order key`).not.toContainText(ORDER_NUMBER)
    await expect(toast, `the ${refusal.code} toast names no SKU`).not.toContainText(SKU)
  })
}

/* -------------------------------------------------------------------------------------- undo and the walk's positions */

/* `docs/specs/undo.md` §10 and D58: a pull renumbers every card behind it in the drawer, so a walk row
   still holding that card must be told where it now stands. A press asks for those positions
   (`refresh`) and the answer carries them (`refreshed`). The walk's own row Undo asks; `U` and a
   toast's own Undo go through `undoFromToast` and do not. */

/** One card in box 3, section 2, counted as the server counts it (D58): `card` of `total` cards in the section. */
function cardPlace(card: number, total: number, index: number): Place {
  return place({
    box: 3,
    index,
    slot: card,
    card,
    label: `Box 3, Section 2, Card ${card}`,
    section: 2,
    section_start: 1,
    section_end: null,
    box_total: total,
    box_name: 'RB Epics',
    fraction: 0.2,
    neighbors: null,
  })
}

const COPY_A = { box: 3, index: 21, cid: CID_A }
const COPY_B = { box: 3, index: 22, cid: CID_B }

/** Copy A sits ahead of copy B in one section: a sale of A moves B from card 15 of 34 to card 14 of 33. */
function renumberPlan(gone: ReadonlySet<string> = new Set()): WalkPlan {
  /* `gone` names the copies a sale has taken off the server's plan: the copy left is renumbered (D58). */
  const copies = [
    walkPlanCopy({ box: 3, index: 21, capture_id: CID_A, key: '3/21', place: cardPlace(14, 34, 21) }),
    walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', place: cardPlace(15, 34, 22) }),
  ]
    .filter((copy) => !gone.has(copy.key))
    .map((copy) => (gone.size === 0 ? copy : { ...copy, place: cardPlace(14, 34 - gone.size, copy.place.index!) }))
  if (copies.length === 0) return walkPlanOf([])
  return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: copies.length, copies })] })])
}

/** What the server answers for the copy a press asked it to refresh: B, renumbered by A's sale, and back by A's undo.
 *  A press that did not ask for it gets none. */
function renumbered(refresh: readonly PullRefresh[], undone: boolean): Place[] {
  if (!refresh.some((one) => one.box === COPY_B.box && one.index === COPY_B.index)) return []
  return [undone ? cardPlace(15, 34, 22) : cardPlace(14, 33, 22)]
}

const pullsOf = (wire: Wire[]) => wire.filter((one) => one.path.endsWith('/orders/pull'))

test('the walk row’s own Undo puts the next copy back at its own place and names the sale', async ({ page }) => {
  /* The plan read after the Undo lists no copy sold by then, as the server answers it. */
  const gone = new Set<string>()
  const keyOf = (body: unknown) => `3/${(body as { targets: PullTarget[] }).targets[0]!.index}`
  const wire = await open(page, {
    plan: () => renumberPlan(gone),
    refreshed: renumbered,
    onPull: (body) => gone.add(keyOf(body)),
    onUndo: (body) => gone.delete(keyOf(body)),
    sales: [{ card: { state_at: '2026-09-20T10:00:01.000+00:00' } }],
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const slot = page.locator('.orders-walk-slot')
  const title = walkHeads(page)
  await expect(slot, 'before any sale the list prints both numbers').toHaveText('#14, #15')
  await expect(title, 'before any sale the section holds 34').toContainText('34 cards')

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await expect(rows.nth(1)).toContainText('Card 14')
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold: .*Card 14/ }), 'the button names the number the card has now').toBeVisible()
  await expect.soft(rows.nth(0), 'the sold row names no card number: its old one is the next card’s now').toContainText('Card —')
  await expect.soft(slot, 'the list prints the next card’s number now, and not the sold card’s').toHaveText('#14')
  await expect.soft(title, 'the section title counts the cards there now').toContainText('33 cards')
  await expect.soft(rows.nth(0).locator('.position-bar-edge-end'), 'the sold row\'s ruler ends at the section\'s present total').toHaveText('33')

  await rows.nth(0).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  expect(pullsOf(wire)[1]?.body, 'the row’s Undo names the sale it takes back').toMatchObject({ targets: [{ ...COPY_A, state_at: '2026-09-20T10:00:01.000+00:00' }] })
  await expect(rows.nth(1), 'the row’s own Undo sends the refresh list, so the next copy reads its restored place').toContainText('Card 15')
  await expect(slot, 'after the Undo the list prints both numbers again').toHaveText('#14, #15')
  await expect(title, 'after the Undo the section holds 34 again').toContainText('34 cards')

  // Both copies sold: no copy is left in the section to say where it ends, so the copies that left say it.
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(3)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(4)
  await expect(rows.nth(1), 'control: the second sale has landed').toContainText('Card —')
  await expect(rows.locator('.position-bar-edge-end'), 'each ruler ends one card shorter for each copy that left').toHaveText(['32', '32'])
})

test('after a return read, the list, the title, the pane and the button say the number the card has now', async ({ page }) => {
  // The walk sells A, so B is card 14 of 33. Another screen then sells a card ahead of B: the server now says 13 of 32.
  let elsewhere = false
  const wire = await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, copies: [walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', place: cardPlace(13, 32, 22) })] })] })])
        : renumberPlan(),
    refreshed: renumbered,
  })
  const next = page.locator(`${CURRENT_PICK} [data-copy-key="3/22"]`)
  await page.locator(`${CURRENT_PICK} .card-locations-row`).nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await expect(next, 'the sale moves the next card up').toContainText('Card 14')

  elsewhere = true
  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await returnToWindow(page)
  await landed
  await expect(page.locator('.orders-walk-slot'), 'the list says the number the card has now').toHaveText('#13')
  await expect(walkHeads(page), 'the section title counts the cards there now').toContainText('32 cards')
  await expect(next, 'the pane says the number the card has now, not the sale’s older one').toContainText('Card 13')
  await expect(next.getByRole('button', { name: /^Mark Sold: .*Card 13/ }), 'the button names the number the card has now').toBeVisible()
})

test('a return read that answers the plan already held still replaces the older numbers', async ({ page }) => {
  /* The walk sells A and undoes it. Another screen has sold a card ahead of B meanwhile, so the Undo's answer says B is
     card 14 of 33. That sale is then reversed: the return read answers the very plan the walk holds, B at 15 of 34. */
  const wire = await open(page, {
    plan: renumberPlan(),
    // The sale and its Undo both answer B at 14 of 33.
    refreshed: (refresh) => renumbered(refresh, false),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const next = page.locator(`${CURRENT_PICK} [data-copy-key="3/22"]`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  /* The Undo plans the walk again, a moment later. The plan served here says 15 while the Undo's answer says 14, so that
     read is lost on the way: a failed re-read keeps the held plan, and the return read below is the first to answer. */
  await page.route(/\/orders\/walk-plan$/, (route) => route.abort('connectionreset'), { times: 1 })
  const dropped = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/orders/walk-plan'))
  await rows.nth(0).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ }), 'the Undo has landed').toBeVisible()
  await dropped
  await expect(next, 'the Undo’s answer moves the next card up').toContainText('Card 14')

  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await returnToWindow(page)
  await (await landed).finished()
  await expect(next, 'the pane says the number the card has now, not the Undo’s older one').toContainText('Card 15')
  await expect(next.getByRole('button', { name: /^Mark Sold: .*Card 15/ }), 'the button names the number the card has now').toBeVisible()
  await expect(page.locator('.orders-walk-slot'), 'the list says both numbers as they are now').toHaveText('#14, #15')
  await expect(walkHeads(page), 'the section title counts the cards there now').toContainText('34 cards')
})

test('U puts the next copy back at its own place, as the row’s own Undo does', async ({ page }) => {
  const wire = await open(page, { plan: renumberPlan(), refreshed: renumbered })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await expect(rows.nth(1)).toContainText('Card 14')

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  expect(pullsOf(wire)[1]?.body, 'U names the refresh list the row’s own Undo names, so the answer restores the next copy’s place').toEqual({
    undo: true,
    targets: [COPY_A],
    refresh: expect.arrayContaining([expect.objectContaining({ box: COPY_B.box, index: COPY_B.index })]),
  })
  await expect(rows.nth(1), 'on main U names no refresh list, so the next copy still reads the sale’s place (card 14)').toContainText('Card 15')
})

test('a receipt toast’s Undo puts the next copy back at its own place, as the row’s own Undo does', async ({ page }) => {
  const wire = await open(page, { plan: renumberPlan(), refreshed: renumbered })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await expect(rows.nth(1)).toContainText('Card 14')

  await page.locator('.bn-toast-receipt button.bn-toast-action').click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  expect(pullsOf(wire)[1]?.body, 'a toast’s Undo names the refresh list the row’s own Undo names, so the next copy takes its restored place').toEqual({
    undo: true,
    targets: [COPY_A],
    refresh: expect.arrayContaining([expect.objectContaining({ box: COPY_B.box, index: COPY_B.index })]),
  })
  await expect(rows.nth(1), 'on main a toast’s Undo names no refresh list, so the next copy still reads the sale’s place (card 14)').toContainText('Card 15')
})

/** `count` copies in one section, A, B, C, ... at cards 14, 15, 16, ... (index 21, 22, 23, ...), and an order that owes
 *  all of them. A sale of the first renumbers the rest (D58), and a fixture of four or five copies reaches a sentinel
 *  sale after every write the case queued. */
const COPY_NAMES = ['a', 'b', 'c', 'd', 'e'] as const

function sectionPlan(count: number, gone: ReadonlySet<string> = new Set(), owed = count, renumber = false): WalkPlan {
  /* `gone` names the copies a sale has taken off the server's plan, as `twoCopyPlan`'s does: they leave `copies`, and
     `wanted` and the order's `owed` fall by them. `owed` is what the order wants before any sale; it defaults to every
     copy. With none named the plan is the one every caller above is built on. `renumber` counts the cards as the server
     does once a sale has landed (D58): those behind a sold card move up, and the section holds one fewer. */
  const copies = COPY_NAMES.slice(0, count)
    .map((name, at) => walkPlanCopy({ box: 3, index: 21 + at, capture_id: cidOf(name), key: `3/${21 + at}`, place: cardPlace(14 + at, 34, 21 + at) }))
    .filter((copy) => !gone.has(copy.key))
    .map((copy, at) => (renumber ? { ...copy, place: cardPlace(14 + at, 34 - gone.size, copy.place.index!) } : copy))
  if (copies.length === 0) return walkPlanOf([])
  return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: owed - gone.size, copies })] })])
}

function sectionOrders(count: number): OrdersPayload {
  return payloadOf(
    [order({ wanted: count })],
    [
      {
        key: `TCGplayer:${ORDER_NUMBER}`,
        number: ORDER_NUMBER,
        complete: false,
        outstanding: count,
        lines: [
          line({
            wanted: count,
            owed: count,
            fulfilled: 0,
            outstanding: count,
            on_hand: count,
            picks: COPY_NAMES.slice(0, count).map((_, at) => pick({ index: 21 + at })),
          }),
        ],
      },
    ],
  )
}

const undosOf = (wire: Wire[]) => pullsOf(wire).filter((one) => (one.body as { undo?: boolean }).undo === true)

/* Store reads (`GET /orders`) after the write at `at`: `storeReadsAfter` is the one home of the count (`storeReads.ts`). */
const isOrdersRead = (path: string) => path.endsWith('/orders')

test('an older receipt offers no Undo once a newer pull lands (undo.md §3, D171)', async ({ page }) => {
  /* `docs/specs/undo.md` §3: a toast's own Undo reaches only the newest reversible write. Once B is sold, A's receipt
     has no Undo to offer: a press that silently does nothing would break D171, so the control is gone. */
  const wire = await open(page, { plan: renumberPlan(), refreshed: renumbered })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  const olderReceipt = page.locator('.bn-toast-receipt', { hasText: 'Card 14' })
  await expect(olderReceipt).toBeVisible()
  await expect(olderReceipt.locator('button.bn-toast-action'), 'the older receipt keeps no Undo control').toHaveCount(0)
  expect(undosOf(wire), 'nothing was reversed').toEqual([])
})

/* -------------------------------------------------------------------------------------- a refused sale */

const ALREADY_SOLD =
  'Box 3, Section 2, Card 14 is already sold. Send {"undo": true} to reverse that sale; marking it again would record a second sale of one physical card.'

/** The sale the server refuses as `already_sold` (a second tab sold it first), then copy A is no longer on the shelf. */
function soldElsewhereAfterRefusal(): { refuse: (body: { undo?: boolean }) => { status: number; code: string; message: string } | null; plan: () => WalkPlan } {
  let refused = false
  return {
    refuse: (body) => {
      if (body.undo === true || refused) return null
      refused = true
      return { status: 409, code: 'already_sold', message: ALREADY_SOLD }
    },
    plan: () =>
      refused
        ? walkPlanOf([
            walkPlanStop({
              takes: [walkPlanTake({ wanted: 2, copies: [walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', place: cardPlace(15, 34, 22) })] })],
            }),
          ])
        : renumberPlan(),
  }
}

test('a refused sale says why in plain words, with no JSON in the toast', async ({ page }) => {
  const sold = soldElsewhereAfterRefusal()
  const wire = await open(page, { plan: sold.plan, refuse: sold.refuse })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold: .*Card 14/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  const toast = page.locator('.bn-toast', { hasText: 'Not marked sold' })
  await expect(toast).toBeVisible()

  expect(await toast.innerText(), 'the server’s sentence carries a raw JSON instruction, which a person does not type').not.toMatch(/[{}]|"undo"|Send \{/)
})

test('a sale refused as already sold leaves its copy sold on the walk, not offered Mark sold again', async ({ page }) => {
  /* The losing tab re-reads after a 409: the copy another tab sold is not offered for sale here. On main the
     catch in `onWalkPull` never re-reads, and the row falls back to Mark Sold over a card that is gone. */
  const sold = soldElsewhereAfterRefusal()
  const wire = await open(page, { plan: sold.plan, refuse: sold.refuse })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold: .*Card 14/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' })).toBeVisible()

  await expect(page.getByRole('button', { name: /^Mark Sold: .*Card 14/ }), 'the copy another tab sold is not offered for sale again').toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- the row's Undo while the re-reads run */

test('the row’s Undo is enabled once the sale is written, before its re-reads finish', async ({ page }) => {
  /* `onWalkPull` awaits both re-reads before it returns, and the row stays `sending` until it does, so its
     Undo is disabled for as long as the reads take. The reads are held here, so only the write can end it. */
  let holding = false
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const wire = await open(page, { plan: renumberPlan(), refreshed: renumbered, holdReads: () => (holding ? gate : null) })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  holding = true
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect.poll(() => pullsOf(wire).length).toBe(1)
    await expect(rows.nth(0).getByRole('button', { name: 'Undo' }), 'the write has answered and its re-reads are still held').toBeEnabled()
  } finally {
    release()
  }
})

test('U after an undo reverses the sale still standing before it, the newest one left', async ({ page }) => {
  /* `docs/specs/undo.md` §10: "Undoing the newest pull hands the rank back to the pull before it, if one still stands."
     Two sales stand, A then B on the next row. U takes B; the next U must take A, the newest sale still standing.
     Once B is undone, the pull before it is the newest standing pull, and the second U reverses A. */
  const sales = followSales()
  let undone = false
  const wire = await open(page, {
    plan: () => (undone ? renamedBoxes(renumberPlan(sales.sold)) : renumberPlan(sales.sold)),
    refreshed: renumbered,
    onPull: sales.hooks.onPull,
    onUndo: (body) => {
      sales.hooks.onUndo(body)
      undone = true
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const undos = () => undosOf(wire)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' })).toBeEnabled()

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undos().length).toBe(1)
  expect(undos()[0]?.body, 'the undo asks for the place of the card coming back').toEqual({
    undo: true,
    targets: [COPY_B],
    refresh: [{ box: COPY_B.box, index: COPY_B.index }],
  })
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()

  /* A is still sold when the first U's plan read lands, and the second U is pressed on what that read left. */
  await undoReadDrawn(page)
  await page.keyboard.press('u')
  await expect.poll(() => undos().length, 'the second U finds the sale still standing, A, and reverses it').toBe(2)
  expect(undos()[1]?.body, 'the second U names the refresh list the row’s own Undo names, so the copy after A takes its restored place').toEqual({
    undo: true,
    targets: [COPY_A],
    refresh: expect.arrayContaining([expect.objectContaining({ box: COPY_B.box, index: COPY_B.index })]),
  })
})

const BUILT_ON =
  'Its order now reads \'Shipped\', so the sale can no longer be undone. If the card is still in the box, use "This card is still here".'

/** A gate a case holds open: `open` waits on it, the case lets it through by calling `release`. */
function gate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

test('U does nothing while the newest standing pull’s undo is in flight, even after a sale is queued behind it', async ({ page }) => {
  /* `docs/specs/undo.md` §10: while the newest standing pull is held (its undo or sale is in flight), `U` does nothing.
     Sale C is in flight. U reverses C, which is the newest press, and B's toast Undo queues B's reversal behind it. Once
     C's own reversal has gone out, B's reversal is in flight, and a second U must not queue a second one of B. */
  const sale = gate()
  const undoB = gate()
  const wire = await open(page, {
    plan: sectionPlan(4),
    orders: sectionOrders(4),
    refreshed: renumbered,
    holdPull: (body) => {
      if (body.undo !== true && body.targets?.[0]?.cid === CID_C) return sale.promise
      if (body.undo === true && body.targets?.[0]?.cid === CID_B) return undoB.promise
      return null
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const undoTargets = () => undosOf(wire).map((one) => (one.body as { targets: PullTarget[] }).targets[0]?.cid)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await rows.nth(2).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(3)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await page.locator('.bn-toast-receipt', { hasText: 'Card 15' }).locator('button.bn-toast-action').click()

  sale.release()
  await expect.poll(undoTargets).toEqual([CID_C, CID_B])
  await expect.poll(() => pullsOf(wire).some((one) => (one.body as { targets?: PullTarget[] }).targets?.[0]?.cid === CID_B)).toBe(true)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')

  undoB.release()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('4')
  await expect.poll(() => pullsOf(wire).some((one) => (one.body as { targets?: PullTarget[] }).targets?.[0]?.cid === CID_D)).toBe(true)
  expect(undoTargets(), 'the second U queued no reversal of B, and never reached A').toEqual([CID_C, CID_B])
})

test('U does nothing while the row’s Undo on B is in flight, with sale C queued behind it (control)', async ({ page }) => {
  /* The row's own Undo on B is in flight and held. Sale C queues behind it and `U` twice must not reach A: the first U
     cancels C, which the server never hears of, and the second finds B's reversal in flight. */
  const undoB = gate()
  const wire = await open(page, {
    plan: sectionPlan(4),
    orders: sectionOrders(4),
    refreshed: renumbered,
    holdPull: (body) => (body.undo === true && body.targets?.[0]?.cid === CID_B ? undoB.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const undoTargets = () => undosOf(wire).map((one) => (one.body as { targets: PullTarget[] }).targets[0]?.cid)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await rows.nth(1).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(undoTargets).toEqual([CID_B])
  await rows.nth(2).getByRole('button', { name: /^Mark Sold/ }).click()

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')

  undoB.release()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('4')
  await expect.poll(() => pullsOf(wire).some((one) => (one.body as { targets?: PullTarget[] }).targets?.[0]?.cid === CID_D)).toBe(true)
  expect(undoTargets(), 'the two U presses reversed nothing else, and never reached A').toEqual([CID_B])
})

/* THE ROW'S UNDO AS THE NEXT PAINT SHOWS IT. A press that is taken and waits behind a write says so on its own
 * frame (D329). The read waits one animation frame, the earliest point a person can see it. */
type UndoFace = { busy: string | null; ariaBusy: string | null; ariaDisabled: string | null; disabled: boolean; name: string | null }
async function undoFaceOnNextFrame(page: Page): Promise<UndoFace | null> {
  return page.evaluate((row: string) => new Promise<UndoFace | null>((resolve) => {
    requestAnimationFrame(() => {
      const button = document.querySelector<HTMLButtonElement>(`${row} button[aria-label^="Undo sale"]`)
      if (button === null) return resolve(null)
      resolve({
        busy: button.getAttribute('data-busy'),
        ariaBusy: button.getAttribute('aria-busy'),
        ariaDisabled: button.getAttribute('aria-disabled'),
        disabled: button.disabled,
        name: button.getAttribute('aria-label'),
      })
    })
  }), `${CURRENT_PICK} .card-locations-row`)
}

test('U while the newest sale is still saving marks the row Undo queued on the press frame', async ({ page }) => {
  /* The sale is held until the queued state is read, so the read is the state a person sees, not the write landing. */
  const sale = gate()
  await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    holdPull: (body) => (body.undo !== true ? sale.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    const face = await undoFaceOnNextFrame(page)
    expect(face, 'the row still carries its Undo while the sale saves').not.toBeNull()
    expect(face?.busy, 'a press taken behind the sale reads data-busy queued, not the busy ring').toBe('queued')
    expect(face?.ariaBusy, 'a queued press is announced busy').toBe('true')
    expect(face?.ariaDisabled, 'a queued press is announced refused').toBe('true')
    expect(face?.disabled, 'a queued press is never the disabled attribute, so it keeps its own paint').toBe(false)
    expect(face?.name, 'a queued press keeps its label').toMatch(/^Undo sale/)
  } finally {
    sale.release()
  }
})

test('the words Waits for the sale to save show beside the row while U waits', async ({ page }) => {
  const sale = gate()
  await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    holdPull: (body) => (body.undo !== true ? sale.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect(rows.nth(0).getByRole('status'), 'the words sit in the row, beside the press').toHaveText('Waits for the sale to save.')
    const described = await rows.nth(0).getByRole('button', { name: /^Undo sale/ }).getAttribute('aria-describedby')
    expect(described, 'the queued Undo names the words that say what it waits for').not.toBeNull()
    await expect(page.locator(`[id="${described}"]`), 'aria-describedby resolves to the words beside the queued Undo').toHaveText('Waits for the sale to save.')
  } finally {
    sale.release()
  }
})

test('once the sale lands the queued Undo runs, no Marked sold shows, the words go, and Pull undone shows', async ({ page }) => {
  const sale = gate()
  const undo = gate()
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    holdPull: (body) => (body.undo !== true ? sale.promise : undo.promise),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect.poll(() => pullsOf(wire).length).toBe(1)
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect(rows.nth(0).getByRole('button', { name: /^Undo sale/ }), 'the queued state is on the row before the sale lands').toHaveAttribute('data-busy', 'queued')
    await expect(rows.nth(0).getByRole('status'), 'the words are on the row before the sale lands').toHaveText('Waits for the sale to save.')
    sale.release()
    await expect.poll(() => undosOf(wire).length, 'the queued U runs once the sale lands').toBe(1)
    /* The undo's own write is held, so what the sale's answer said still stands here. */
    await expect.soft(page.locator('.bn-toast:not([data-leaving])', { hasText: 'Marked sold' }), 'a sale whose Undo waits says no Marked sold').toHaveCount(0, { timeout: 2000 })
    undo.release()
    await expect(page.locator('.bn-toast', { hasText: 'Pull undone' })).toBeVisible()
    await expect(page.locator('[data-busy="queued"]'), 'the queued state is gone once the undo has run').toHaveCount(0)
    await expect(rows.nth(0).getByRole('status'), 'the words go with the queued state').toHaveCount(0)
  } finally {
    sale.release()
    undo.release()
  }
})

/** Sell the first card, step to the other card so the sale's own row is gone, and press `U` while the sale is held. */
async function undoWithNoRow(page: Page, refuse?: () => { status: number; code: string; message: string }) {
  const sale = gate()
  const undo = gate()
  const wire = await open(page, {
    plan: twoStopTwoSkuPlan(),
    orders: twoSkuOrders(),
    holdPull: (body) => (body.undo !== true ? sale.promise : undo.promise),
    refuse: (body) => (body.undo !== true ? (refuse?.() ?? null) : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
  await expect(rows.first(), 'the walk stands on the other card, so the sale’s own row is gone').toContainText('WB1 R2')
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const waiting = page.locator('.bn-toast:not([data-leaving])', { hasText: 'Undo waits for the sale to save' })
  await expect(waiting, 'with no row to carry the words, U says so in a toast').toBeVisible()
  return { wire, sale, undo, waiting }
}

test('U after the walk steps off the sale’s row says so in a toast until Pull undone, and no Marked sold shows', async ({ page }) => {
  /* With no row for the sale, nothing is there to carry the words, so `undoWalkSale` answers with a toast
     (OrdersWalkPane.tsx). The queued undo still runs once the sale lands, and its own receipt shows. */
  await page.clock.install()
  const { wire, sale, undo, waiting } = await undoWithNoRow(page)
  try {
    /* The sale saves slowly: longer than a status message's own time. */
    await page.clock.fastForward(8_000)
    await afterPaint(page)
    await expect.soft(waiting, 'the message stands for as long as the Undo waits').toHaveCount(1, { timeout: 2000 })
    sale.release()
    await expect.poll(() => undosOf(wire).length, 'the queued U runs once the sale lands').toBe(1)
    await expect.soft(page.locator('.bn-toast:not([data-leaving])', { hasText: 'Marked sold' }), 'a sale whose Undo waits says no Marked sold').toHaveCount(0, { timeout: 2000 })
    await expect.soft(waiting, 'the message stands until the undo is answered').toHaveCount(1, { timeout: 2000 })
    undo.release()
    await expect(page.locator('.bn-toast', { hasText: 'Pull undone' }), 'the undo that ran shows its own receipt').toBeVisible()
    await expect(waiting, 'Pull undone takes the waiting message\'s place').toHaveCount(0)
  } finally {
    sale.release()
    undo.release()
  }
})

test('a sale refused while its Undo waits takes the waiting message down and says so', async ({ page }) => {
  const { wire, sale, undo, waiting } = await undoWithNoRow(page, () => ({ status: 409, code: 'copy_not_available', message: 'That copy is not available.' }))
  try {
    sale.release()
    await expect(page.locator('.bn-toast:not([data-leaving])', { hasText: 'Not marked sold' }), 'the refusal is said').toBeVisible()
    await expect(waiting, 'the message that the Undo waits has no time limit, so the refusal takes its place').toHaveCount(0)
    expect(undosOf(wire), 'a sale that did not stand has nothing to undo').toHaveLength(0)
  } finally {
    sale.release()
    undo.release()
  }
})

test('the walk row keeps its box while the queued Undo and its words show', async ({ page }) => {
  const sale = gate()
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    holdPull: (body) => (body.undo !== true ? sale.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect.poll(() => pullsOf(wire).length).toBe(1)
    const sending = await rows.nth(0).boundingBox()
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect(rows.nth(0).getByRole('button', { name: /^Undo sale/ }), 'the queued state must be on the row before its box is read').toHaveAttribute('data-busy', 'queued')
    await expect(rows.nth(0).getByRole('status')).toHaveText('Waits for the sale to save.')
    const queued = await rows.nth(0).boundingBox()
    expect(queued, 'the row has a box in the queued state').not.toBeNull()
    expect(queued?.height, 'the queued state and its words keep the row height (D313)').toBe(sending?.height)
    expect(queued?.width, 'the queued state and its words keep the row width (D313)').toBe(sending?.width)
  } finally {
    sale.release()
  }
})

test('a second U while the queued Undo waits sends no second undo', async ({ page }) => {
  const sale = gate()
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    holdPull: (body) => (body.undo !== true ? sale.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  try {
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect.poll(() => pullsOf(wire).length).toBe(1)
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect(rows.nth(0).getByRole('button', { name: /^Undo sale/ }), 'the first U shows the queued state').toHaveAttribute('data-busy', 'queued')
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect(rows.nth(0).getByRole('button', { name: /^Undo sale/ }), 'the second U leaves the queued state on the row').toHaveAttribute('data-busy', 'queued')
    expect(undosOf(wire), 'nothing is posted while the sale saves').toHaveLength(0)
    sale.release()
    await expect.poll(() => undosOf(wire).length, 'the one queued U runs once the sale lands').toBe(1)
    await expect(page.locator('.bn-toast', { hasText: 'Pull undone' })).toBeVisible()
    expect(undosOf(wire), 'the second U added no second undo').toHaveLength(1)
  } finally {
    sale.release()
  }
})

test('a receipt toast’s Undo does nothing while the same pull’s reversal, begun by U, is in flight', async ({ page }) => {
  /* The newest pull's reversal is in flight: `U` began it. Its own receipt's Undo has the same held check as `U`, so
     pressing that receipt's Undo queues no second reversal of the same copy. The sentinel sale C is pressed last, so
     every write queued before it has reached the server. */
  const undoB = gate()
  const wire = await open(page, {
    plan: sectionPlan(4),
    orders: sectionOrders(4),
    refreshed: renumbered,
    holdPull: (body) => (body.undo === true && body.targets?.[0]?.cid === CID_B ? undoB.promise : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  await page.locator('.bn-toast-receipt', { hasText: 'Card 15' }).locator('button.bn-toast-action').click()

  undoB.release()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('3')
  await expect.poll(() => pullsOf(wire).some((one) => (one.body as { targets?: PullTarget[] }).targets?.[0]?.cid === CID_C)).toBe(true)
  expect(undosOf(wire).map((one) => (one.body as { targets: PullTarget[] }).targets[0]?.cid), 'the receipt’s Undo queued no second reversal of B').toEqual([CID_B])
})

test('a refused undo of the newest pull leaves U’s list, and the next U reaches the pull before it', async ({ page }) => {
  /* `docs/specs/undo.md` §3: the fast path undoes the newest pull. When the server refuses that undo as `sale_built_on`,
     the refused pull is no longer one U can take: the next U reaches the standing pull before it, A. */
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) =>
      body.undo === true && body.targets?.[0]?.cid === CID_B
        ? { status: 409, code: 'sale_built_on', message: BUILT_ON }
        : null,
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'The card was not put back' })).toBeVisible()

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(2)
  expect(
    (undosOf(wire)[1]?.body as { targets: PullTarget[] }).targets[0]?.cid,
    'the next U reaches copy A, the pull before the refused one',
  ).toBe(CID_A)
})

test('an undo the server refuses as pull_entry_refused drops the pull: its receipt keeps no Undo, and the next U reaches the pull before it', async ({ page }) => {
  /* `server/capture_server.py` `do_order_pull` folds every refused position into one 409 `pull_entry_refused`, with no
     data. Any final 4xx answer to an undo drops the pull, whatever its code (`isFinalUndoRefusal`). */
  const refusedEntry =
    '1 of 1 positions were refused, so the whole pull was refused and nothing was written. Reload the order screen, then try again. ' +
    'Box 3, Section 2, Card 15: The card at Box 3, Section 2, Card 15 is not the card the screen showed. ' +
    'A delete, an undo or a re-shoot may have changed what sits there. Reload the order screen, then try again.'
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) =>
      body.undo === true && body.targets?.[0]?.cid === CID_B
        ? { status: 409, code: 'pull_entry_refused', message: refusedEntry }
        : null,
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'The card was not put back' })).toBeVisible()
  await expect.soft(
    page.locator('.bn-toast-receipt', { hasText: 'Card 15' }).locator('button.bn-toast-action'),
    'the receipt of the refused pull keeps its Undo control',
  ).toHaveCount(0)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(2)
  expect(
    (undosOf(wire)[1]?.body as { targets: PullTarget[] }).targets[0]?.cid,
    'the next U reaches copy A, the pull before the refused one',
  ).toBe(CID_A)
})

test('a built-on undo says the card stays sold, in plain words, and points to no control on this screen', async ({ page }) => {
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) =>
      body.undo === true && body.targets?.[0]?.cid === CID_B
        ? { status: 409, code: 'sale_built_on', message: BUILT_ON }
        : null,
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const refusal = page.locator('.bn-toast', { hasText: 'The card was not put back' })
  await expect.soft(refusal, 'the refusal says the place stays sold, because its order has moved on').toContainText(
    'Box 3, Section 2, Card 15 stays sold: its order has moved on.',
  )
  const words = await refusal.innerText()
  expect.soft(words, 'the sentence points to a control this screen does not have').not.toContain('This card is still here')
  expect.soft(words, 'the order status reaches the person as a raw quoted word').not.toContain("'Shipped'")
  expect.soft(words, 'the refusal names its code to nobody').not.toMatch(/sale_built_on|\{/)
})

test('an older receipt keeps its height and top edge once a newer pull takes its Undo away (D313)', async ({ page }) => {
  /* D313: nothing on screen moves unless the person moved it. The older receipt loses its Undo control, and its box
     keeps the same height and the same top edge. */
  const wire = await open(page, { plan: renumberPlan(), refreshed: renumbered })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  const olderReceipt = page.locator('.bn-toast-receipt', { hasText: 'Card 14' })
  await expect(olderReceipt.locator('button.bn-toast-action'), 'the older receipt has its Undo first').toHaveCount(1)
  /* The entrance is scaled and shifted until it settles, so the box is read once the motion has finished. */
  await afterPaint(page)
  await settleMotion(page)
  const before = await olderReceipt.boundingBox()

  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await expect(olderReceipt.locator('button.bn-toast-action'), 'the older receipt has lost its Undo').toHaveCount(0)
  await expect.soft(olderReceipt.locator('span.bn-toast-action[data-spent]'), 'the spent Undo stays in the toast, to hold its box').toHaveCount(1)
  await expect.soft(olderReceipt.locator('span.bn-toast-action[data-spent]'), 'the spent Undo is not visible').toBeHidden()
  await settleMotion(page)
  const after = await olderReceipt.boundingBox()

  expect.soft(after?.height, 'the older receipt changed height when its Undo went').toBe(before?.height)
  expect.soft(after?.y, 'the older receipt moved its top edge when its Undo went').toBe(before?.y)
})

test('a receipt whose undo is refused built-on keeps its height and top edge (D313)', async ({ page }) => {
  /* D313 on the refusal path: the newest receipt loses its Undo when the server refuses the reversal as built on. */
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) =>
      body.undo === true && body.targets?.[0]?.cid === CID_B
        ? { status: 409, code: 'sale_built_on', message: BUILT_ON }
        : null,
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  const receipt = page.locator('.bn-toast-receipt', { hasText: 'Card 15' })
  await expect(receipt.locator('button.bn-toast-action'), 'the newest receipt has its Undo first').toHaveCount(1)
  /* The entrance is scaled and shifted until it settles, so the box is read once the motion has finished. */
  await afterPaint(page)
  await settleMotion(page)
  const before = await receipt.boundingBox()

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect(page.locator('.bn-toast', { hasText: 'The card was not put back' })).toBeVisible()
  await expect(receipt.locator('button.bn-toast-action'), 'the refused pull’s receipt has lost its Undo').toHaveCount(0)
  await expect.soft(receipt.locator('span.bn-toast-action[data-spent]'), 'the spent Undo stays in the toast, to hold its box').toHaveCount(1)
  await expect.soft(receipt.locator('span.bn-toast-action[data-spent]'), 'the spent Undo is not visible').toBeHidden()
  await settleMotion(page)
  const after = await receipt.boundingBox()

  expect.soft(after?.height, 'the receipt changed height when its Undo went').toBe(before?.height)
  expect.soft(after?.y, 'the receipt moved its top edge when its Undo went').toBe(before?.y)
})

test('a copy another Orders tab already pulled is refused in plain words, with no order key and no SKU', async ({ page }) => {
  /* `server/capture_server.py` `_ledger_pull` answers 409 `copy_already_pulled` with the store's own sentence, which names
     the order and the SKU. The toast says what happened in the screen's words, as `already_sold` does. */
  const held =
    `That copy is already recorded against order TCGplayer:${ORDER_NUMBER} SKU ${SKU}. ` +
    `Recording it again for TCGplayer:${ORDER_NUMBER} would send the same card to two buyers.`
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) =>
      body.undo !== true && body.targets?.[0]?.cid === CID_A
        ? { status: 409, code: 'copy_already_pulled', message: held }
        : null,
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold: .*Card 14/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  const toast = page.locator('.bn-toast', { hasText: 'Not marked sold' })
  await expect(toast).toBeVisible()

  await expect.soft(toast, 'the copy is said to be already sold, in the screen’s words').toContainText('Box 3, Section 2, Card 14 was already sold.')
  const words = await toast.innerText()
  expect.soft(words, 'the order key reaches the person').not.toContain(ORDER_NUMBER)
  expect.soft(words, 'the SKU reaches the person').not.toContain(SKU)
})

/* THE COPY ON A WRITE THAT GOT NO ANSWER. A toast pins its title and its body on their own elements. Volcanion is the card. */
const NOT_CONFIRMED_UNDO_TITLE = 'The store did not confirm the undo'
/* The undo body names the row's current place. Copy B was pressed at Card 15; once copy A's sale renumbered the section, its row
   reads Card 14, and that is the place the reader is to find. */
const NOT_CONFIRMED_UNDO_BODY =
  'Volcanion, Box 3, Section 2, Card 14. If the hooked arrow button is still on its row, press it again. If the undo went through, the second press says so.'
const NOT_CONFIRMED_SALE_TITLE = 'The store did not confirm the sale'
const NOT_CONFIRMED_SALE_BODY =
  'Volcanion, Box 3, Section 2, Card 17. If the $ button is still on its row, press it again. If the sale went through, the second press says so.'

test('an undo the server fails with a 5xx keeps the pull: each next U retries the same copy, and one failure message about it keeps Undo', async ({ page }) => {
  /* `app/src/server.ts` `isFinalUndoRefusal`: only a 4xx answer takes the pull off the list. A 5xx is a retry kind, so the
     same press can clear it, and the next U reaches the same copy again. */
  let failures = 0
  /* The plan lists no copy sold by then, as the server answers it. A sold copy still listed reads as a sale taken back
     on another screen, and the walk drops its Undo. */
  const gone = new Set<string>()
  const wire = await open(page, {
    plan: () => renumberPlan(gone),
    onPull: (body) => gone.add(`3/${(body as { targets: PullTarget[] }).targets[0]!.index}`),
    refreshed: renumbered,
    refuse: (body) => {
      if (body.undo !== true || body.targets?.[0]?.cid !== CID_B || failures === 2) return null
      failures += 1
      return { status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' }
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)

  /* Every Undo ends by reading the plan again, a moment after its answer. Each press below is judged once that read has
     reached the page, so a read that takes a row's Undo away cannot slip in behind an assert. */
  const planAfterFirst = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  await (await planAfterFirst).finished()
  await afterPaint(page)
  const failedToast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: NOT_CONFIRMED_UNDO_TITLE }) })
  await expect(failedToast.locator('.bn-toast-title'), 'a 5xx may have reversed the copy, so the toast says the store did not confirm the undo').toHaveText(NOT_CONFIRMED_UNDO_TITLE)
  await expect(failedToast.locator('.bn-toast-body'), 'the body names the card and its place, and the press to make again').toHaveText(NOT_CONFIRMED_UNDO_BODY)
  await expect(failedToast.locator('button.bn-toast-action'), 'the failure message offers the Undo again').toHaveText('Undo')
  await expect.soft(
    page.locator('.bn-toast-receipt:not([data-leaving])', { hasText: 'Card 15' }),
    'the failure message takes the place of the copy\u2019s receipt',
  ).toHaveCount(0, { timeout: 3000 })

  const planAfterSecond = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length, { message: 'the next U sends a second undo' }).toBe(2)
  expect(
    (undosOf(wire)[1]?.body as { targets: PullTarget[] }).targets[0]?.cid,
    'the next U retries the same copy, copy B',
  ).toBe(CID_B)
  await (await planAfterSecond).finished()
  await afterPaint(page)
  await expect(rows.nth(1).getByRole('button', { name: 'Undo' }), 'control: the second failed Undo has ended').toBeEnabled()
  await expect(
    page.locator('.bn-toast:not([data-leaving])'),
    'two failed presses stack messages about one card: only copy A\u2019s receipt and one failure stand',
  ).toHaveCount(2, { timeout: 3000 })
})

test('an undo the server fails with a 5xx is followed by a store re-read, as a refused undo is', async ({ page }) => {
  /* `afterWrite` re-reads after every write that settles. A 5xx may still have committed, so the screen cannot know the
     store is unchanged; the re-read is what tells it. A write that got no answer at all re-reads too. */
  let failed = false
  const wire = await open(page, {
    plan: renumberPlan(),
    refreshed: renumbered,
    refuse: (body) => {
      if (body.undo !== true || body.targets?.[0]?.cid !== CID_B || failed) return null
      failed = true
      return { status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' }
    },
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(1)
  /* The first sale's answer renumbered B, so the expected body below is this place. */
  await expect(rows.nth(1).getByRole('group'), 'the row the undo is for draws its place as Card 14, after the renumber').toHaveAccessibleName(
    'Box 3, Section 2, Card 14',
  )
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length).toBe(2)
  await expect(rows.nth(1).getByRole('group'), 'once sold, the row names no card number').toHaveAccessibleName('Was at Box 3, Section 2')

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undosOf(wire).length).toBe(1)
  const undoAt = wire.indexOf(undosOf(wire)[0] as Wire)
  const failedToast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: NOT_CONFIRMED_UNDO_TITLE }) })
  await expect(failedToast.locator('.bn-toast-title'), 'a 5xx may have reversed the copy, so the toast says the store did not confirm the undo').toHaveText(NOT_CONFIRMED_UNDO_TITLE)

  await expect
    .poll(() => storeReadsAfter(wire, undoAt, isOrdersRead), {
      message: 'the 5xx undo is followed by a store re-read: no GET /orders reached the server after the undo',
    })
    .toBeGreaterThan(0)
  /* THE BODY IS READ ONCE THE UNDO HAS SETTLED: the sale renumbered the section before this undo, so the body must name the row's
     place now (Card 14), not the place the copy was sold at (Card 15). */
  await expect(
    failedToast.locator('.bn-toast-body'),
    'after the undo settles the body names the card and the place its row draws now, and the press to make again',
  ).toHaveText(NOT_CONFIRMED_UNDO_BODY)
})

/* ------------------------------------------------------------------ focus after a swap */

/* FOCUS AFTER A SWAP. `RowAction` replaces `MarkSoldButton` with `UndoSaleButton` on a press, and back
 * again on an Undo. The button that is removed held focus, so focus drops to the page unless the button that
 * replaces it takes it. Each case waits for the write to settle before it reads focus, because the write disables
 * the button while it is out. */

test('a Mark sold press leaves focus on the Undo that replaces it, never on the body', async ({ page }) => {
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the row draws Undo after the sale').toHaveCount(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the Undo is enabled again once its write lands').toBeEnabled()

  expect(await heldFocus(page), 'focus lands on the Undo that replaced Mark sold').toContain('card-locations-undo')
})

test('an Undo press leaves focus on the Mark sold that replaces it, never on the body', async ({ page }) => {
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)
  const undo = rows.nth(0).locator('.card-locations-undo')
  await expect(undo, 'the row draws Undo after the sale').toHaveCount(1)
  await expect(undo, 'the Undo is enabled before it is pressed').toBeEnabled()

  await undo.click()
  await expect.poll(() => pullsOf(wire).length, 'the undo reaches the server').toBe(2)
  const sell = rows.nth(0).locator('.card-locations-sell')
  await expect(sell, 'the row draws Mark sold again after the undo').toHaveCount(1)
  await expect(sell, 'the Mark sold is enabled once the undo lands').toBeEnabled()

  expect(await heldFocus(page), 'focus lands on the Mark sold that replaced Undo').toContain('card-locations-sell')
})

/* -------------------------------------------------------------------------------------- 8 */

/* FOCUS ACROSS THE KEYS. A digit key sells the current pick and `U` undoes the newest sale. Neither passes through a
 * button's own press, so neither reaches the note that press leaves for the button that replaces it. */

test('a digit-key sale leaves focus on the pick row that held it, and does not take it for the Undo', async ({ page }) => {
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'the pane holds both copies').toHaveCount(2)

  await page.locator('.orders-walk-line .orders-walk-press').first().click()
  expect(await heldFocus(page), 'a pick row holds focus before the digit').toContain('orders-walk-press')

  await page.keyboard.press('1')
  await expect.poll(() => pullsOf(wire).length, 'the digit sends its sale').toBe(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the copy the digit sold draws Undo').toHaveCount(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the Undo is enabled once its write lands').toBeEnabled()

  expect(await heldFocus(page), 'a digit sale does not take focus from the control that holds it').toContain('orders-walk-press')
})

test('control: a digit-key sale with no control holding focus draws focus onto its Undo', async ({ page }) => {
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'the pane holds both copies').toHaveCount(2)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  expect(await heldFocus(page), 'nothing holds focus before the digit').toBe('BODY')

  await page.keyboard.press('1')
  await expect.poll(() => pullsOf(wire).length, 'the digit sends its sale').toBe(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the copy the digit sold draws Undo').toHaveCount(1)
  await expect(rows.nth(0).locator('.card-locations-undo'), 'the Undo is enabled once its write lands').toBeEnabled()

  expect(await heldFocus(page), 'focus lands on the Undo the digit drew').toContain('card-locations-undo')
})

test('U after a Mark sold leaves focus on the Mark sold that replaces the Undo, never on the body', async ({ page }) => {
  const wire = await open(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)
  const undo = rows.nth(0).locator('.card-locations-undo')
  await expect(undo, 'the row draws Undo after the sale').toHaveCount(1)
  await expect(undo, 'the Undo is enabled once its write lands').toBeEnabled()
  expect(await heldFocus(page), 'the Undo holds focus before U is pressed').toContain('card-locations-undo')

  await page.keyboard.press('u')
  await expect.poll(() => pullsOf(wire).length, 'U sends the reversal').toBe(2)
  const sell = rows.nth(0).locator('.card-locations-sell')
  await expect(sell, 'the row draws Mark sold again after U').toHaveCount(1)
  await expect(sell, 'the Mark sold is enabled once the reversal lands').toBeEnabled()

  expect(await heldFocus(page), 'focus lands on the Mark sold that replaced the Undo, never on the body').toContain('card-locations-sell')
})

test('a failed sale leaves no focus note: a later re-render does not move focus', async ({ page }) => {
  let failing = true
  const wire = await open(page, {
    pullFailure: () => (failing ? { status: 500, body: { error: 'the write did not stand' } } : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the failed sale reaches the server').toBe(1)
  const failedToast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: NOT_CONFIRMED_SALE_TITLE }) })
  await expect(failedToast.locator('.bn-toast-title'), 'a 5xx may have committed the sale, so the toast says the store did not confirm it').toHaveText(NOT_CONFIRMED_SALE_TITLE)
  await expect(failedToast.locator('.bn-toast-body'), 'the body names the card and its place, and the press to make again').toHaveText(NOT_CONFIRMED_SALE_BODY)
  failing = false
  await expect(rows.nth(0).locator('.card-locations-sell'), 'the row is back to Mark sold after the failure').toHaveCount(1)

  await page.locator('.orders-walk-line .orders-walk-press').first().click()
  expect(await heldFocus(page), 'a pick row holds focus after the failure').toContain('orders-walk-press')

  // A LATER RE-RENDER: the return read re-plans the walk, and the answer is the same plan.
  const reread = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await reread

  expect(await heldFocus(page), 'focus stays on the pick row: nothing from the failed sale takes it').toContain('orders-walk-press')

  // The pick row lets go, and a second return read re-renders the walk. A note the failed sale left must not take focus then.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const again = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await again
  expect(await heldFocus(page), 'focus stays on the page after the second re-render: nothing takes it').toBe('BODY')
})

/* FOCUS AFTER A REFUSAL. A refused write leaves the row drawing the button it began from, so a keyboard user is left where
 * they were. The note the press left names the other button, and nothing takes focus from it, so focus falls to the body.
 * The codes are `already_sold` and `sale_built_on`, the values `app/src/server.ts` exports as `ALREADY_SOLD` and
 * `SALE_BUILT_ON`. That module reads `import.meta.env` at load, which this Node process does not have, so it is not imported. */

/** One wanted, A and B. The server refuses the sale of A, and its plan lists A no more: B covers the line, so the walk
 *  holds its rows. */
function refusedWithASpare(code: string, message: string) {
  const gone = new Set<string>()
  return {
    plan: () => sectionPlan(2, gone, 1 + gone.size),
    orders: payloadOf(
      [order({ wanted: 1 })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 0, lines: [line({ wanted: 1, owed: 1, fulfilled: 0, outstanding: 0, on_hand: 2, picks: [pick(), pick({ index: 22 })] })] }],
    ),
    refuse: (body: { undo?: boolean }) => {
      if (body.undo === true) return null
      gone.add('3/21')
      return { status: 409, code, message }
    },
  }
}

test('a Mark sold refused as already sold leaves the row Sold with no Mark sold, and focus on the row', async ({ page }) => {
  /* undo.md §3: the copy another tab sold is not offered for sale here, so the row reads Sold and has no button to
     hold focus. Focus lands on the copy's own row (`landStrandedFocus`), not on the body. */
  const wire = await open(page, refusedWithASpare('already_sold', ALREADY_SOLD))
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const sell = rows.nth(0).locator('.card-locations-sell')
  await expect(sell, 'the row draws Mark sold before the press').toHaveCount(1)

  await sell.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => pullsOf(wire).length, 'the refused sale reaches the server').toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }), 'the refusal says the sale did not stand').toBeVisible()
  await expect(sell, 'the row draws no Mark sold once the refusal lands: another tab sold this copy').toHaveCount(0)
  await expect(rows.nth(0), 'the row reads Sold once the refusal lands').toContainText('Sold')

  await expect(rows.nth(0), 'focus lands on the copy’s own row, the button it began from being gone').toBeFocused()
})

/* undo.md §3: a sale whose Undo is refused for good has no Undo on any row, so the row's button is gone and focus lands on the
 * row. A second press could not say which sale it means, because the refusal drops the pull. */
for (const [why, code, message] of [
  ['as built on', 'sale_built_on', BUILT_ON],
  ['for a card that has changed', 'pull_entry_refused', '1 of 1 positions were refused, so the whole pull was refused and nothing was written.'],
] as const) test(`an Undo refused ${why} takes the row’s Undo away and leaves focus on the row, not the body`, async ({ page }) => {
  const wire = await open(page, {
    refuse: (body) => (body.undo === true ? { status: 409, code, message } : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)
  const undo = rows.nth(0).locator('.card-locations-undo')
  await expect(undo, 'the row draws Undo after the sale').toHaveCount(1)
  await expect(undo, 'the Undo is enabled once its write lands').toBeEnabled()

  await undo.click()
  await expect.poll(() => pullsOf(wire).length, 'the refused undo reaches the server').toBe(2)
  await expect(page.locator('.bn-toast', { hasText: 'The card was not put back' }), 'the refusal says the undo did not stand').toBeVisible()
  await expect(undo, 'the row’s Undo is gone once the refusal lands: no control here can undo the sale').toHaveCount(0)

  await expect(rows.nth(0), 'focus lands on the copy’s own row, the Undo it began from being gone').toBeFocused()
})

test('a Mark sold refused as already sold leaves focus where the person moved it, while the write is out', async ({ page }) => {
  let answer!: () => void
  const held = new Promise<void>((done) => {
    answer = done
  })
  const wire = await open(page, {
    ...refusedWithASpare('already_sold', ALREADY_SOLD),
    holdPull: (body) => (body.undo === true ? null : held),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const sell = rows.nth(0).locator('.card-locations-sell')

  await sell.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => pullsOf(wire).length, 'the sale is out and held at the server').toBe(1)

  /* Another control on the walk, not a row's: the rail's own pick press. */
  const moved = page.locator('.orders-walk-line .orders-walk-press').first()
  await moved.focus()
  answer()
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }), 'the refusal says the sale did not stand').toBeVisible()
  await expect(sell, 'the row draws no Mark sold once the refusal lands: another tab sold this copy').toHaveCount(0)

  await expect(moved, 'focus stays on the control the person moved to, not taken back by the refused sale').toBeFocused()
})

test('an undo of a sale the walk still holds, answered pull_not_recorded, reads the walk again and offers what the store owes', async ({ page }) => {
  /* Another screen has put the copy back, and this walk has read nothing since: its own figure is one short of what the
     store owes. The sale leaves the walk, and the read brings the store's figure. */
  const wire = await open(page, {
    plan: () => sectionPlan(3, new Set(), 2),
    orders: sectionOrders(3),
    refuse: (body) => (body.undo === true ? { status: 409, code: 'pull_not_recorded', message: 'That pull is no longer recorded.' } : null),
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'before any sale the pane holds three copies').toHaveCount(3)
  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'control: the sale has landed and the walk holds it').toBeEnabled()

  const reread = page
    .waitForRequest(/\/orders\/walk-plan$/, { timeout: 5000 })
    .then((request) => request.response())
    .catch(() => null)
  await rows.nth(0).getByRole('button', { name: /^Undo/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the undo reaches the server').toBe(2)
  await expect(page.locator('.bn-toast', { hasText: 'Already undone' }), 'the undo is answered as already undone').toBeVisible()
  expect(await reread, 'the walk reads the store again: the copy went back without it').not.toBeNull()
  await afterPaint(page)

  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ }), 'the copy that went back is offered again').toHaveCount(1)
  for (const [at, sent] of [[0, 3], [1, 4]] as const) {
    await rows.nth(at).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect.poll(() => pullsOf(wire).length, `sale ${at + 1} after the undo reaches the server`).toBe(sent)
    await expect(rows.nth(at).getByRole('button', { name: /^Undo/ }), `control: sale ${at + 1} has landed`).toBeEnabled()
  }
  await expect(rows.nth(2).getByRole('button', { name: /^Mark Sold/ }), 'the store owed two, so no third copy is offered').toHaveCount(0)
})

test('an undo the server answers pull_not_recorded leaves the walk at the store’s owed count, so a copy past it is not offered', async ({ page }) => {
  /* A reply with no `owed` moves the figure by the one copy the press moved (`OrdersWalkPane.tsx`'s `owedNoteOf`). An undo
     answered `pull_not_recorded` means the ledger no longer holds that pull, so it moved nothing: the store owes what it
     owed after the elsewhere reversal, two. The walk has re-read that figure before the undo arrives. On the head the undo
     moves the figure up by one more, to three, and the walk offers a third copy the store says is not owed. */
  let gone = new Set<string>()
  const wire = await open(page, {
    plan: () => sectionPlan(3, gone, 2),
    orders: sectionOrders(3),
    refuse: (body) => (body.undo === true ? { status: 409, code: 'pull_not_recorded', message: 'That pull is no longer recorded.' } : null),
  })
  let walkPlanReads = 0
  let held: Promise<void> | null = null
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    walkPlanReads += 1
    if (held !== null) await held
    await route.fallback()
  })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows, 'before any sale the pane holds three copies').toHaveCount(3)

  await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)

  /* The elsewhere reversal: the store takes the copy back, so it owes two again, and the walk's return read brings its
     figure up to two. */
  gone = new Set()
  const landed = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await landed
  expect(walkPlanReads, 'the return read reached the server').toBeGreaterThan(0)

  await page.getByRole('heading', { name: 'Orders' }).click()
  /* The refused undo reads the plan again. That answer is held, so the figure below is what the undo itself left. */
  let release!: () => void
  held = new Promise<void>((done) => {
    release = done
  })
  await page.keyboard.press('u')
  await expect.poll(() => pullsOf(wire).length, 'the undo reaches the server').toBe(2)
  expect(pullsOf(wire)[1]?.body).toMatchObject({ undo: true, targets: [{ box: 3, index: 21, cid: CID_A }] })
  await expect(page.locator('.bn-toast', { hasText: 'Already undone' }), 'the undo is answered as already undone').toBeVisible()

  /* The store owes two: two more sales fill the line, and it offers no third copy. */
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the first copy after the undo sells').toBe(3)
  await rows.nth(2).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the second copy after the undo sells').toBe(4)
  await expect(rows.nth(2).getByRole('button', { name: /^Undo/ }), 'control: the second sale has landed').toBeEnabled()
  await expect(
    rows.nth(0).getByRole('button', { name: /^Mark Sold/ }),
    'the walk offers no third copy: the store owes two after the undo it could not reverse, and that undo moved nothing',
  ).toHaveCount(0)
  await page.keyboard.press('1')
  await afterPaint(page)
  expect(pullsOf(wire).length, 'its key sends no fifth write').toBe(4)

  /* The held read lands, and the store holds both sales by now. */
  gone = new Set(['3/22', '3/23'])
  const reread = page.waitForResponse(/\/orders\/walk-plan$/)
  release()
  await reread
  await afterPaint(page)
  await expect(rows.nth(2).getByRole('button', { name: /^Undo/ }), 'the second sale stands after the read').toBeEnabled()
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ }), 'the read offers no third copy either').toHaveCount(0)
})

test('a copy another Orders tab already pulled leaves its row Sold with no Mark sold, and focus on the row, as already_sold does', async ({ page }) => {
  /* `copy_already_pulled` is refused the way `already_sold` is: the copy is no longer on offer in this tab. */
  const held =
    `That copy is already recorded against order TCGplayer:${ORDER_NUMBER} SKU ${SKU}. ` +
    `Recording it again for TCGplayer:${ORDER_NUMBER} would send the same card to two buyers.`
  const wire = await open(page, refusedWithASpare('copy_already_pulled', held))
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const sell = rows.nth(0).locator('.card-locations-sell')
  await expect(sell, 'the row draws Mark sold before the press').toHaveCount(1)

  await sell.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => pullsOf(wire).length, 'the refused sale reaches the server').toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }), 'the refusal says the sale did not stand').toBeVisible()
  await expect(sell, 'the row draws no Mark sold once the refusal lands: another tab pulled this copy').toHaveCount(0)
  await expect(rows.nth(0), 'the row reads Sold once the refusal lands').toContainText('Sold')

  await expect(rows.nth(0), 'focus lands on the copy’s own row, the button it began from being gone').toBeFocused()
})

/* ------------------------------------------------- the missing cards

   Every line of the walked orders with `outstanding > 0` is named, with its picture, in a region
   "Missing cards". The walk sections pick its place, not the copies left to pick. `image_url` is
   set on the order's line and on the resolver's line, so the screen may read either. */

const PIC_A = 'https://tcgplayer-cdn.tcgplayer.com/product/700118_200w.jpg'
const PIC_B = 'https://tcgplayer-cdn.tcgplayer.com/product/700900_200w.jpg'

interface Missing {
  readonly sku: string
  readonly name: string
  readonly number: string | null
  readonly condition: string
  readonly image: string | null
  /** What the order still wants. Above `outstanding` where some copies are on hand. */
  readonly owed: number
  readonly outstanding: number
  readonly reason: 'sku_unseen' | 'no_copies_on_hand' | 'short'
  /** The feed's own shape: this whole title, and no number, set or condition beside it. */
  readonly title?: string
  /** The set the server matched a titled line in, sent as `matched_set`; its `set_name` is null. */
  readonly set?: string
}

const UNSEEN: Missing = { sku: '9400001', name: 'Lantern Warden', number: '090/166', condition: 'Near Mint', image: PIC_A, owed: 3, outstanding: 3, reason: 'sku_unseen' }
const PART: Missing = { sku: '9400004', name: 'Tide Caller', number: '071/166', condition: 'Near Mint', image: null, owed: 5, outstanding: 3, reason: 'short' }
const NONE_LEFT: Missing = { sku: '9400002', name: 'Harbor Sprite', number: '044/166', condition: 'Lightly Played', image: null, owed: 1, outstanding: 1, reason: 'no_copies_on_hand' }
const SEALED: Missing = { sku: '9400003', name: 'Vendetta Booster Box - Unopened', number: null, condition: 'Unopened', image: PIC_B, owed: 2, outstanding: 2, reason: 'sku_unseen' }

const TITLE_LEAD = 'Riftbound League of Legends Trading Card Game - Vendetta: '
const TITLED: Missing = { ...UNSEEN, sku: '9400005', name: 'Ash Warden', number: '118a/221', image: null, owed: 1, outstanding: 1, title: `${TITLE_LEAD}Ash Warden - #118a/221 - Near Mint` }
/* A sealed title carries a bare "#". */
const TITLED_SEALED: Missing = { ...SEALED, sku: '9400006', name: 'Vendetta Champion Deck - Unopened', image: null, owed: 1, outstanding: 1, title: `${TITLE_LEAD}Vendetta Champion Deck - # - Unopened` }

/* Names that hold ": " of their own. */
const TYPE_NULL: Missing = { ...TITLED, sku: '9400007', name: 'Type: Null', number: '089/111', set: 'SM - Crimson Invasion', title: 'Pokemon - SM - Crimson Invasion: Type: Null - #089/111 - Near Mint' }
const DECKS: Missing = { ...TITLED_SEALED, sku: '9400008', name: 'Vendetta - Showdown Decks: Zed vs Shen', set: 'Vendetta', title: `${TITLE_LEAD}Vendetta - Showdown Decks: Zed vs Shen - # - Unopened` }
/* The set's own name holds ": " too, so only the server's set says where the name starts. */
const BOTH: Missing = { ...TITLED, sku: '9400010', name: 'Type: Zero', number: '183/165', set: 'SV: Prismatic Evolutions', title: 'Pokemon - SV: Prismatic Evolutions: Type: Zero - #183/165 - Near Mint' }
/* The catalogue matched no set for this one. */
const UNMATCHED: Missing = { ...TITLED, sku: '9400009', name: 'Silvally: Alpha', number: '090/111', set: undefined, title: 'Pokemon - SM - Crimson Invasion: Silvally: Alpha - #090/111 - Near Mint' }

/** One open order per buyer: the missing lines, and (with `onHand`) the two-copy Volcanion line that is all on hand. */
function missingWorld(buyers: readonly { buyer: string; number: string; missing: readonly Missing[]; onHand?: boolean }[]): OrdersPayload {
  const made = buyers.map(({ buyer, number, missing, onHand }) => {
    const key = `TCGplayer:${number}`
    const stocked = onHand
      ? [line({ order: number, order_key: key, wanted: 2, owed: 2, fulfilled: 2, outstanding: 0, on_hand: 2, picks: [pick(), pick({ index: 22 })] })]
      : []
    const short = missing.map((one) => {
      const sealed = one.condition === 'Unopened'
      const titled = one.title !== undefined
      return line({
        order: number,
        order_key: key,
        sku: one.sku,
        reason: one.reason,
        wanted: one.owed,
        owed: one.owed,
        fulfilled: one.owed - one.outstanding,
        outstanding: one.outstanding,
        on_hand: one.owed - one.outstanding,
        picks: [],
        /* The resolver's line is the feed's own: a sealed one carries no condition there. */
        line: { sku: one.sku, quantity: one.owed, name: one.title ?? one.name, number: titled ? null : one.number, printing: null, condition: sealed || titled ? null : one.condition, rarity: null, unit_price: '1.24', kind: 'single', image_url: one.image } as never,
      })
    })
    const lines = [...stocked, ...short]
    const rowLines = lines.map((one) => {
      const own = missing.find((m) => m.sku === one.sku)
      if (own?.title !== undefined) return { ...one.line, image_url: own.image, set_name: null, ...(own.set === undefined ? {} : { matched_set: own.set }) } as never
      return own === undefined ? one.line : ({ ...one.line, condition: own.condition, set_name: 'Vendetta', product_line: 'Riftbound League of Legends Trading Card Game', image_url: own.image } as never)
    })
    const wanted = lines.reduce((sum, one) => sum + one.owed, 0)
    return {
      row: order({
        key,
        number,
        buyer,
        wanted,
        lines: rowLines,
        progress: lines.map((one) => ({ sku: one.sku, wanted: one.owed, recorded: 0, outstanding: one.owed, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null })),
      }),
      resolved: { key, number, complete: false, outstanding: missing.reduce((sum, one) => sum + one.outstanding, 0), lines },
    }
  })
  return payloadOf(made.map((one) => one.row), made.map((one) => one.resolved))
}

/** A count standing alone: `textContent` joins neighbours with no space, so a word boundary is not enough. */
const alone = (n: number) => new RegExp(`(?<![\\d/])${n}(?![\\d/])`)

const missingRegion = (page: Page) => page.getByRole('region', { name: 'Missing cards' })
const missingRow = (page: Page, name: string) => missingRegion(page).getByRole('listitem').filter({ hasText: name })

test('the missing cards name every short line with its count, facts, reason and picture, and no line that is all on hand', async ({ page }) => {
  await stubStock(page, PIC_A)
  await stubStock(page, PIC_B)
  const orders = missingWorld([{ buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [UNSEEN, NONE_LEFT, SEALED, PART, TITLED, TITLED_SEALED, TYPE_NULL, DECKS, UNMATCHED, BOTH], onHand: true }])
  await open(page, { orders })

  await expect(missingRegion(page), 'a region named Missing cards is on the screen, with no sheet opened').toBeVisible()
  await expect(missingRegion(page).getByRole('listitem'), 'one row for each short line').toHaveCount(10)
  await expect(missingRegion(page), 'a line with nothing outstanding is not listed').not.toContainText('Volcanion')

  const unseen = missingRow(page, UNSEEN.name)
  for (const fact of ['Vendetta', '090/166', 'Near Mint']) await expect(unseen, `the row says ${fact}`).toContainText(fact)
  await expect(unseen, 'the count is what is missing').toContainText(alone(3))
  await expect(unseen, 'a single never captured says so').toContainText(/never/i)
  await expect(unseen.locator('img'), "the line's own picture").toHaveAttribute('src', PIC_A)

  const gone = missingRow(page, NONE_LEFT.name)
  await expect(gone).toContainText('Lightly Played')
  await expect(gone).toContainText(alone(1))
  await expect(gone, 'a card with no copy left says so').toContainText(/none left/i)
  await expect(gone.getByRole('img', { name: /no photo/i }), 'no picture draws the placeholder').toBeVisible()

  const sealed = missingRow(page, SEALED.name)
  await expect(sealed).toContainText(alone(2))
  await expect(sealed, 'a sealed product is not called a card never in the store').not.toContainText(/never/i)
  await expect(sealed, 'a sealed product says it is sealed').toContainText(/sealed/i)
  await expect(sealed.locator('img')).toHaveAttribute('src', PIC_B)

  const part = missingRow(page, PART.name)
  await expect(part, 'the count is what is missing').toContainText(alone(3))
  await expect(part, 'the count is not what the order owes').not.toContainText(alone(5))

  /* A title is all the feed sends: its name, set, number and condition are read out of it. */
  const titled = missingRow(page, TITLED.name)
  for (const fact of ['Vendetta', '118a/221', 'Near Mint']) await expect(titled, `the titled row says ${fact}`).toContainText(fact)
  await expect(titled, 'the title is not drawn whole').not.toContainText(/Riftbound|#118a| - /)
  const titledSealed = missingRow(page, 'Vendetta Champion Deck')
  await expect(titledSealed, 'a sealed title says it is sealed').toContainText(/sealed/i)
  await expect(titledSealed, 'a sealed title is not a card never in the store').not.toContainText(/never/i)
  await expect(titledSealed, 'its bare # and title lead are not drawn').not.toContainText(/Riftbound|#/)

  /* A name keeps its own ": ". */
  for (const one of [TYPE_NULL, DECKS, UNMATCHED]) {
    await expect.soft(missingRegion(page), `the whole name ${one.name} is drawn`).toContainText(one.name, { timeout: 500 })
  }

  const both = missingRow(page, '183/165')
  await expect.soft(both.locator('.bn-cardline-name'), 'the name is the whole card name').toHaveText(BOTH.name, { timeout: 500 })
  await expect.soft(both.locator('.bn-cardline-set'), 'the set is the set the server matched').toHaveText(BOTH.set!, { timeout: 500 })

  /* The rows add up to the figure the strip says: 3 + 1 + 2 + 3 + 1 + 1 + 1 + 1 + 1 + 1. */
  await expect(page.locator('.orders-strip-missing')).toContainText('15 not in boxes')
})

test('with two buyers walked, each missing row names its buyer', async ({ page }) => {
  const orders = missingWorld([
    { buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [UNSEEN], onHand: true },
    { buyer: 'Ben Franklin', number: 'ORD-B1', missing: [NONE_LEFT], onHand: true },
  ])
  await stubStock(page, PIC_A)
  await open(page, { orders })
  await page.getByRole('button', { name: /^start walk/i }).click()

  await expect(missingRegion(page)).toBeVisible()
  await expect(missingRow(page, UNSEEN.name)).toContainText('Ada Lovelace')
  await expect(missingRow(page, NONE_LEFT.name)).toContainText('Ben Franklin')
})

for (const width of [1440, 820]) {
  test(`with no walk section the missing cards fill the card pane with large pictures, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await stubStock(page, PIC_A)
    await stubStock(page, PIC_B)
    const orders = missingWorld([{ buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [UNSEEN, SEALED] }])
    await open(page, { plan: walkPlanOf([]), orders })

    await expect(missingRegion(page), 'the region is on the screen').toBeVisible()
    await expect(page.locator('.orders-cardcol').getByRole('region', { name: 'Missing cards' }), 'and it is in the card pane').toHaveCount(1)
    for (const one of [UNSEEN, SEALED]) {
      const picture = missingRow(page, one.name).locator('img')
      await expect.poll(async () => (await picture.boundingBox())?.width ?? 0, { message: `${one.name}: the picture is at least 160px wide` }).toBeGreaterThanOrEqual(160)
    }
  })
}

/** The region stands in the walk column, after the walk list, and the count pill still ends the strip. */
async function expectAtEndOfWalk(page: Page, pill: string): Promise<void> {
  await expect(missingRegion(page), 'the region is on the screen').toBeVisible()
  const inWalk = page.locator('.orders-walk').getByRole('region', { name: 'Missing cards' })
  await expect(inWalk, 'it is in the walk column').toHaveCount(1)
  const after = await inWalk.evaluate((node) => {
    const last = [...document.querySelectorAll('.orders-walk .orders-walk-press')].at(-1)
    return last !== undefined && (last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  })
  expect(after, 'it comes after the last walk row').toBe(true)
  await expect(page.locator('.orders-strip > :last-child'), 'the count pill ends the strip').toHaveText(pill)
}

test('with a walk section the missing cards are the end of the walk list, and stay there once every copy is sold', async ({ page }) => {
  const orders = missingWorld([{ buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [UNSEEN], onHand: true }])
  await stubStock(page, PIC_A)
  const wire = await open(page, { orders })
  await expectAtEndOfWalk(page, '3 not in boxes')

  /* The walk keeps its section after the sales: nothing is left to pick, and the region does not jump to the pane. */
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  for (const sales of [1, 2]) {
    await rows.getByRole('button', { name: /^Mark Sold/ }).first().click()
    await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(sales)
  }
  await expect(rows.getByRole('button', { name: /^Mark Sold/ })).toHaveCount(0)
  await expectAtEndOfWalk(page, '3 not in boxes')
})

test('with the card pane hidden by a narrow column, the missing cards are in the walk column', async ({ page }) => {
  const orders = missingWorld([{ buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [UNSEEN] }])
  await stubStock(page, PIC_A)
  await open(page, { plan: walkPlanOf([]), orders })
  /* Phone-width specs are off, so the column is narrowed instead: the same container query hides the pane. */
  await page.addStyleTag({ content: '.orders-body { width: 500px !important; }' })
  await expect(page.locator('.orders-cardcol'), 'the narrow column hides the card pane').toBeHidden()

  await expect(missingRegion(page), 'the missing cards are still on the screen, once').toHaveCount(1)
  await expect(page.locator('.orders-walk').getByRole('region', { name: 'Missing cards' })).toBeVisible()
})

for (const [kind, answer] of [
  ['the stock picture', (sku: string) => ({ photos: {}, stock_photos: { [sku]: PIC_A }, pending: [] })],
  ['his own photograph', (sku: string) => ({ photos: { [sku]: { box: 3, index: 7, cid: 'a'.repeat(64), capture_id: 'cap-7' } }, stock_photos: {}, pending: [] })],
] as const) {
test(`a missing card whose picture is still pending is asked for again, and draws it when it arrives: ${kind}`, async ({ page }) => {
  const late: Missing = { ...UNSEEN, image: null }
  const orders = missingWorld([{ buyer: 'Ada Lovelace', number: ORDER_NUMBER, missing: [late], onHand: true }])
  orders.orders[0]!.lines = orders.orders[0]!.lines.map((one) => (one.sku === late.sku ? { ...one, image_pending: true } : one))
  await stubStock(page, PIC_A)
  const asked: string[] = []
  let asks = 0
  let release = () => {}
  const arrived = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/skus\/photos\?/, async (route) => {
    asks += 1
    asked.push(new URL(route.request().url()).searchParams.get('exact') ?? 'absent')
    const first = asks === 1
    if (!first) await arrived
    const body = first ? { photos: {}, stock_photos: {}, pending: [late.sku] } : answer(late.sku)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await open(page, { orders })

  const row = missingRow(page, late.name)
  await expect.poll(() => asks, { message: 'the screen asks /skus/photos again after a pending answer' }).toBeGreaterThanOrEqual(2)
  await expect(row.locator('.bn-thumb'), 'the slot waits, and does not say there is no photo').toHaveAttribute('data-pending', 'true')
  release()
  if (kind === 'the stock picture') await expect(row.locator('img'), 'the late picture is drawn').toHaveAttribute('src', PIC_A)
  else await expectSizedPhoto(row.locator('img'), 'a missing card')
  expect([...new Set(asked)], 'every re-ask matches the exact product, by number and name').toEqual(['1'])
})
}

/* ------------------------------------------------- a sale that closes a ticked buyer's order */

/** One open order per buyer, one copy of the same card each. A sale closes the order it names, as `GET /orders` says
 *  once every copy is recorded: `open: false`, and no longer resolved. Answers a press that sells the next copy, and a switch that lets an undo reopen the newest sale. */
async function openClosingWalk(
  page: Page,
  buyers: readonly string[],
): Promise<{ sell: () => Promise<void>; reopenOnUndo: () => void }> {
  const closed = new Set<string>()
  const all = buyers.map((buyer, at) => ({ buyer, number: `ORD-C${at + 1}`, key: `TCGplayer:ORD-C${at + 1}`, index: 21 + at }))
  const openOnes = () => all.filter((one) => !closed.has(one.number))
  const orders = () => {
    const rows = all.map(({ buyer, number, key }) => {
      const sold = closed.has(number) ? 1 : 0
      return order({ key, number, buyer, open: sold === 0, recorded: sold, progress: progressOf({ wanted: 1, recorded: sold }) })
    })
    /* Every open order is offered every copy still on hand (D212). */
    const picks = openOnes().map(({ index }) => pick({ index }))
    const resolved = openOnes().map(({ number, key }) => ({
      key,
      number,
      complete: false,
      outstanding: 0,
      lines: [line({ order: number, order_key: key, on_hand: picks.length, picks })],
    }))
    return payloadOf(rows, resolved)
  }
  const plan = () => {
    const left = openOnes()
    if (left.length === 0) return walkPlanOf([])
    const copies = left.map(({ index }) => walkPlanCopy({ index, key: `3/${index}` }))
    const owers = left.map(({ buyer, number, key }) => ({ key, number, buyer, owed: 1 }))
    return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: left.length, for: owers, copies })] })])
  }
  let undoReopens = false
  await open(page, {
    orders,
    plan,
    /* An undo posts its copy alone, so it reopens the newest sale. */
    refuse: (body) => {
      if (body.undo === true && undoReopens) closed.delete([...closed].at(-1)!)
      return null
    },
    onPull: (body) => {
      const sold = all.find((one) => JSON.stringify(body).includes(one.number))
      if (sold !== undefined) closed.add(sold.number)
    },
  })
  await page.getByRole('button', { name: /^start walk/i }).click()
  await expect(page.locator('.orders-walk-title'), 'the walk starts over every buyer').toHaveText(`${buyers.length} buyers`)
  const sell = async () => {
    const before = closed.size
    await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
    await expect.poll(() => closed.size, { message: 'the sale names one order, and closes it' }).toBe(before + 1)
  }
  return {
    sell,
    reopenOnUndo: () => {
      undoReopens = true
    },
  }
}

test('a multi-buyer walk ends on the done state once every ticked buyer\u2019s last order closes', async ({ page }) => {
  const { sell } = await openClosingWalk(page, ['Ada Lovelace', 'Ben Franklin'])
  const walk = page.locator('.orders-walk')
  const done = walk.getByRole('link', { name: 'Go to Shipping' })
  await sell()
  await expect(page.locator('.orders-buyerchip-text'), 'the first close is on the screen').toContainText('1 card to pick')
  await expect(page.locator('.orders-walk-list'), 'control: an order a sale filled is no shipped order').not.toContainText(/shipped/i, { useInnerText: true })
  await expect(done, 'control: one buyer still owes a card, so the walk is not done').toHaveCount(0)
  await sell()
  await expect(done, 'the walk ends on the done state').toBeVisible()
  await expect(walk, 'the walk head does not count no cards').not.toContainText('0 cards to pick')
  await expect(page.locator('.orders-walkall'), 'the Stop button is on the screen').toHaveText('Stop')
  await expect(page.locator('.orders-walkall-caption'), 'the Start Walk caption is on the screen').toBeVisible()
  await expect(page.locator('.orders-walkall-caption', { hasText: /\b0 buyers\b/ }), 'no caption counts no buyers').toHaveCount(0)
})

test('a ticked buyer whose last order closed leaves every "N buyers" count', async ({ page }) => {
  const { sell } = await openClosingWalk(page, ['Ada Lovelace', 'Ben Franklin', 'Cy Young'])
  const caption = page.locator('.orders-walkall-caption')
  const chip = page.locator('.orders-buyerchip-text')
  await expect(caption).toHaveText('3 buyers')
  await expect(chip).toContainText('3 buyers')
  await sell()
  await expect(page.locator('.orders-walk-sub'), 'the sale reached the walk').toContainText('2 cards to pick')
  await expect.soft(page.locator('.orders-walk-title'), 'the walk head').toHaveText('2 buyers')
  await expect.soft(chip, 'the buyer chip').toContainText('2 buyers')
  await expect.soft(caption, 'the Start Walk caption').toHaveText('2 buyers')
})

/* ------------------------------------------------- one card that several orders want

   The resolver offers every copy on hand to every order that wants it (D212), so no one line is short: two orders
   over one copy both answer `outstanding: 0`. The shortage is the printing's, and the walk plan's `shortfall`
   names it (`POST /orders/walk-plan`). A shipped order is walked and never counted as owed (D063). */

interface Wanting {
  readonly buyer: string
  readonly number: string
  readonly shipped?: boolean
  /** A shipped order that is still open, as the server sends it until it is stood down or completed. */
  readonly stillOpen?: boolean
  /** The copies the order asks for, 1 when left out, and how many of them are recorded as sold. */
  readonly wanted?: number
  readonly recorded?: number
  readonly placedAt?: string
}

/** Orders for copies of `SKU`, with `onHand` copies in the boxes: the ledger's answer and the walk plan the server
 *  gives for them. */
function wanting(wants: readonly Wanting[], onHand: number): { orders: OrdersPayload; plan: WalkPlan; cards: Record<string, object> } {
  const indices = Array.from({ length: onHand }, (_, at) => 22 + at)
  const owedOf = ({ wanted = 1, recorded = 0 }: Wanting) => wanted - recorded
  const rows = wants.map(({ buyer, number, shipped, stillOpen, wanted = 1, recorded = 0, placedAt }) =>
    order({
      ...(placedAt === undefined ? {} : { placed_at: placedAt }),
      key: `TCGplayer:${number}`,
      number,
      buyer,
      wanted,
      recorded,
      progress: progressOf({ wanted, recorded }),
      ...(shipped === true ? { status: SHIPPED_STATUS, open: stillOpen === true, terminal: stillOpen !== true } : {}),
    }),
  )
  const resolved = wants.map((one) => {
    const key = `TCGplayer:${one.number}`
    const picks = indices.map((index) => pick({ index }))
    const held = line({ order: one.number, order_key: key, wanted: one.wanted ?? 1, owed: owedOf(one), on_hand: onHand, picks })
    return { key, number: one.number, complete: false, outstanding: 0, lines: [held] }
  })
  const refs: WalkPlanRef[] = wants.map((one) => ({ key: `TCGplayer:${one.number}`, number: one.number, buyer: one.buyer, owed: owedOf(one) }))
  const asked = refs.reduce((sum, ref) => sum + ref.owed, 0)
  const copies = indices.map((index) => walkPlanCopy({ index, key: `3/${index}`, card: index, slot: index, label: `Box 3, Section 2, Card ${index}` }))
  const stops = [walkPlanStop({ takes: [walkPlanTake({ wanted: Math.min(asked, onHand), for: refs, copies })] })]
  const short = asked - onHand
  const shortfall: WalkPlanShort[] = short > 0 ? [{ sku: SKU, name: 'Volcanion', wanted: asked, on_hand: onHand, short, for: refs }] : []
  const cards = Object.fromEntries(indices.map((index) => [`3/${index}`, { ...WALK_CARD, index }]))
  return { orders: payloadOf(rows, resolved), plan: walkPlanOf(stops, shortfall), cards }
}

const ADA: Wanting = { buyer: 'Ada Lovelace', number: ORDER_NUMBER }
const ADA_AGAIN: Wanting = { buyer: 'Ada Lovelace', number: 'ORD-A2' }
const ADA_SHIPPED: Wanting = { buyer: 'Ada Lovelace', number: 'ORD-A-SHIPPED', shipped: true }
const BEN: Wanting = { buyer: 'Ben Franklin', number: 'ORD-B1' }

/** Shipped long ago and still owing, so it wins the press rule's tie on age against every open order here. */
const OLD_SHIPPED: Wanting = { ...ADA_SHIPPED, placedAt: '2026-07-01T10:00:00+00:00' }
/** The same order, still open. */
const OLD_OPEN_SHIPPED: Wanting = { ...OLD_SHIPPED, stillOpen: true }
/** An open order of the shipped order's buyer with its copy already sold, so she is listed beside Ben. */
const ADA_PULLED: Wanting = { ...ADA_AGAIN, recorded: 1 }

for (const { who, openOne, beside } of [
  { who: 'one buyer', openOne: ADA, beside: [] as readonly Wanting[] },
  { who: 'another buyer', openOne: BEN, beside: [ADA_PULLED] },
]) {
  for (const onHand of [1, 2]) {
    const said = onHand === 1 ? 'the one copy goes to the open order' : 'the open order takes the first copy, and the shipped one the second'
    test(`an old shipped order and an open order of ${who} owe one card: ${said}`, async ({ page }) => {
      const wire = await open(page, wanting([OLD_OPEN_SHIPPED, ...beside, openOne], onHand))
      if (beside.length > 0) {
        await startWalking(page)
        await expect(page.locator('.orders-walk-title'), 'control: the walk holds both buyers').toHaveText('2 buyers')
      }
      const press = page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ })
      for (let sale = 1; sale <= onHand; sale += 1) {
        await press.first().click()
        await expect.poll(() => pullsOf(wire).length, `sale ${sale} reaches the server`).toBe(sale)
      }
      expect(
        pullsOf(wire).map((one) => (one.body as { number: string }).number),
        'the orders the sales are recorded on, in press order',
      ).toEqual([openOne.number, OLD_OPEN_SHIPPED.number].slice(0, onHand))
    })
  }
}

for (const { shipped, head, why, said } of [
  {
    shipped: OLD_SHIPPED,
    head: 'Done',
    why: 'the buyer has a parcel to send, so the head reads Done',
    said: 'a shipped order still owes, the head reads Done',
  },
  {
    shipped: OLD_OPEN_SHIPPED,
    head: 'Shipped',
    why: 'a shipped order still open has a copy to pick, so the head reads Shipped and never Done',
    said: 'a shipped order that is still open owes, the head reads Shipped',
  },
]) {
  for (const width of [820, 1440]) {
    test(`after the open order\u2019s card is picked and ${said} and offers Go to Shipping, over no row, at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      const before = wanting([shipped, ADA], 2)
      /* The reads after the sale: the open order is filled, and its copy has left the plan. */
      const after = wanting([shipped, { ...ADA, recorded: 1 }], 2)
      const filled: OrdersPayload = { ...after.orders, orders: after.orders.orders.map((one) => (one.number === ADA.number ? { ...one, open: false } : one)) }
      const left = after.plan.stops[0]!.takes[0]!
      let sold = false
      const wire = await open(page, {
        orders: () => (sold ? filled : before.orders),
        plan: () => (sold ? walkPlanOf([walkPlanStop({ takes: [{ ...left, wanted: 1, copies: left.copies.slice(1) }] })]) : before.plan),
        cards: before.cards,
        onPull: () => {
          sold = true
        },
      })
      const pill = page.locator('.orders-panel-facts .bn-pill')
      await expect(pill, 'control: with the open order owing, the head is not Done').not.toContainText('Done')
      const press = page.locator('.orders-walk').getByRole('link', { name: 'Go to Shipping' })
      await expect(press, 'control: an order still to send owes, so there is no press to Shipping yet').toHaveCount(0)

      await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
      await expect.poll(() => pullsOf(wire).length, 'the sale reaches the server').toBe(1)

      await expect.soft(pill, why).toHaveText(head)
      await expect.soft(press, 'the press to Shipping stands under the walk').toHaveAttribute('href', /shipping$/)

      /* The walk's one row is all there is to read, and the sale that brings the press holds the column. */
      await expect(walkLines(page), 'control: the walk has one row').toHaveCount(1)
      await expect(walkLines(page), 'control: the row says its copy for the shipped order').toContainText('1 on shipped orders', { useInnerText: true })
      await expect(page.locator('.orders-walk'), 'control: the walk column is held').toHaveAttribute('data-held', '')
      await settleMotion(page)
      await afterPaint(page)
      const [row, foot] = [(await walkLines(page).boundingBox())!, (await press.boundingBox())!]
      expect.soft(row.y + row.height, 'without a scroll, the row stands above Go to Shipping').toBeLessThanOrEqual(foot.y)
    })
  }
}

const headline = (page: Page) => page.locator(`${VIEW} .bn-verdict .bn-stat-value`)
const panelFigure = (page: Page, label: string) =>
  page.locator('.orders-panel-figures .bn-stat').filter({ has: page.locator('.bn-stat-label', { hasText: new RegExp(`^${label}$`) }) }).locator('.bn-stat-value')
const stripShort = (page: Page) => page.locator('.orders-strip-missing:not(.is-held)')
const startWalking = (page: Page) => page.getByRole('button', { name: /^start walk/i }).click()

test('one copy that two buyers want is one to pick and one not in boxes, everywhere the walk says it', async ({ page }) => {
  await open(page, wanting([ADA, BEN], 1))
  await startWalking(page)
  await expect(page.locator('.orders-walk-title'), 'control: the walk holds both buyers').toHaveText('2 buyers')

  await expect.soft(headline(page), 'headline: owed, buyers, to pick, not in boxes').toHaveText(['2', '2', '1', '1'], { timeout: 2000 })
  await expect.soft(page.locator('.orders-walk-sub'), 'the walk head counts the one copy once').toContainText('1 card to pick', { timeout: 2000 })
  await expect.soft(page.locator('.orders-buyerchip-text'), 'the buyer chip says the same').toContainText('1 card to pick', { timeout: 2000 })
  await expect.soft(stripShort(page), 'the strip names the copy no box holds').toContainText('1 not in boxes', { timeout: 2000 })
  const missing = missingRegion(page).getByRole('listitem')
  await expect.soft(missing, 'one missing row for the printing, not one for each order').toHaveCount(1, { timeout: 2000 })
  for (const buyer of [ADA.buyer, BEN.buyer]) {
    await expect.soft(missingRegion(page), `the missing row says ${buyer} wants it`).toContainText(buyer, { timeout: 2000 })
  }
})

test('one copy that two orders of one buyer want is one to pick on the headline and on the buyer\u2019s panel', async ({ page }) => {
  await open(page, wanting([ADA, ADA_AGAIN], 1))
  await expect(page.locator('.orders-walk-press').first(), 'control: the walk is drawn').toBeVisible()

  await expect.soft(headline(page), 'headline: owed, buyers, to pick, not in boxes').toHaveText(['2', '1', '1', '1'], { timeout: 2000 })
  await expect.soft(panelFigure(page, 'to pick'), 'the panel: to pick').toHaveText('1', { timeout: 2000 })
  await expect.soft(panelFigure(page, 'not in boxes'), 'the panel: not in boxes').toHaveText('1', { timeout: 2000 })
  await expect.soft(missingRegion(page).getByRole('listitem'), 'the missing printing is listed once').toHaveCount(1, { timeout: 2000 })

  await page.locator(`${VIEW} .orders-manage`).first().click()
  const rows = page.locator('.orders-manage-sheet .bn-set-op')
  await expect(rows, 'control: the sheet lists both orders').toHaveCount(2)
  await expect.soft(rows, 'a shortage belongs to every order still to send that wants the card').toContainText(['Short, 1 card owed', 'Short, 1 card owed'], { timeout: 2000 })
  const pill = page.locator('.orders-panel-facts .bn-pill')
  await expect.soft(pill, 'nothing is picked, so the head does not say a part is picked').not.toHaveText(/Ready|Done|Partly picked/i, { timeout: 2000 })
})

/* The live order takes the one copy first, so the shipped order that wants it too makes nothing short for the live one. */
test('a live order reads Ready in Manage beside a shipped order that wants the same one copy', async ({ page }) => {
  await open(page, wanting([OLD_OPEN_SHIPPED, ADA], 1))
  await page.locator(`${VIEW} .orders-manage`).first().click()
  const sheet = page.locator('.orders-manage-sheet')
  const rows = sheet.locator('.bn-set-op')
  await expect(rows, 'control: the sheet lists both orders').toHaveCount(2)

  const live = rows.filter({ hasText: ADA.number })
  await expect.soft(live, 'the live order\u2019s row').toContainText('Ready, 1 card owed', { timeout: 2000 })
  await expect.soft(rows.filter({ hasText: OLD_OPEN_SHIPPED.number }), 'the shipped order\u2019s row').toContainText('Shipped, 1 card owed', { timeout: 2000 })
  await expect.soft(sheet.locator('.orders-manage-status .bn-pill'), 'the buyer\u2019s pill').toHaveText('Ready', { timeout: 2000 })

  await live.click()
  const opened = sheet.locator('.orders-order-side .bn-pill').first()
  await expect.soft(opened, 'the opened live order\u2019s pill').toHaveText('Ready', { timeout: 2000 })
})

/* One shortage, one wording: the head's pill and the card pane's chip write "short" the same way. */
test('the head and the card pane write a shortage in the same words', async ({ page }) => {
  /* Volcanion wants four and two are in the boxes. Dragonite has no copy at all. */
  const volcanion = line({ reason: 'short', wanted: 4, owed: 4, fulfilled: 0, outstanding: 2, on_hand: 2, picks: [pick(), pick({ index: 22 })] })
  const none = line({ sku: '9400002', reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: '9400002', name: 'Dragonite', number: '090' } })
  const [row] = payloadOf([order({ wanted: 5 })], []).orders
  const [progress] = progressOf({ wanted: 4, recorded: 0 })
  const orders = payloadOf(
    [{ ...row!, lines: [volcanion.line, none.line], progress: [progress!, { ...progress!, sku: none.sku }] }],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 3, lines: [volcanion, none] }],
  )
  const dragonite: WalkPlanShort = { sku: none.sku, name: 'Dragonite', wanted: 1, on_hand: 0, short: 1, for: [owedRef(1)] }
  const plan = walkPlanOf(
    [walkPlanStop({ takes: [walkPlanTake({ wanted: 2, for: [owedRef(4)], copies: twoCopyPlan().stops[0]!.takes[0]!.copies })] })],
    [volcanionShort(2, { wanted: 4, short: 2, for: [owedRef(4)] }), dragonite],
  )
  await open(page, { plan, orders, cards: groupedCards(plan) })
  const pill = page.locator('.orders-panel-facts .bn-pill')
  await expect(pill, 'control: the head says three are short').toContainText(/3 short/i)
  await expect(pickChip(page), 'control: the card pane says two are short').toContainText(/2 short/i)
  const word = /3 (short)/i.exec((await pill.textContent()) ?? '')![1]!
  await expect.soft(pickChip(page), 'the card pane writes "short" as the head does').toContainText(`2 ${word}`, { timeout: 2000 })
  await expect.soft(walkLines(page).first().locator('.orders-walk-pick'), 'the walk row writes it the same way').toContainText(`2 ${word}`, { timeout: 2000 })
})

test('control: with a copy in a box for each order, both are to pick and none is missing', async ({ page }) => {
  const both = wanting([ADA, BEN], 2)
  /* The plan a return reads once another screen has sold one of the two copies. The orders read stays as it was. */
  let elsewhere = false
  await open(page, { ...both, plan: () => (elsewhere ? wanting([ADA, BEN], 1).plan : both.plan) })
  await startWalking(page)

  await expect(headline(page)).toHaveText(['2', '2', '2', '0'])
  await expect(page.locator('.orders-walk-sub')).toContainText('2 cards to pick')
  await expect(stripShort(page)).toHaveCount(0)
  await expect(missingRegion(page)).toHaveCount(0)

  elsewhere = true
  await returnRead(page)
  await expect.soft(page.locator('.orders-walk-sub'), 'after a copy is sold elsewhere: the head of the two buyers').toContainText('1 card to pick', { timeout: 2000 })
  await expect.soft(page.locator('.orders-buyerchip-text'), 'the narrow chip').toContainText('1 card to pick', { timeout: 2000 })
  await expect.soft(stripShort(page), 'the strip').toContainText('1 not in boxes', { timeout: 2000 })
  await expect.soft(missingRegion(page).getByRole('listitem'), 'the card has a missing row').toHaveCount(1, { timeout: 2000 })
  await expect.soft(missingRegion(page), 'the row says why, from the copies still on hand').toContainText('Only 1 on hand', { timeout: 2000 })
})

for (const onHand of [2, 3]) {
  const spare = onHand === 3
  const title = spare
    ? 'control: a shipped order\u2019s copy that no open order takes is said "on shipped orders"'
    : 'a copy that "to pick" already counts is not counted again as "on shipped orders"'
  test(title, async ({ page }) => {
    await open(page, wanting([ADA, ADA_SHIPPED, BEN], onHand))
    await expect(panelFigure(page, 'to pick'), 'control: the panel counts Ada\u2019s open order').toHaveText('1')
    /* The panel is one buyer's: her open order and her shipped one, with a box copy for each. */
    await startWalking(page)
    await expect(page.locator('.orders-walk-title'), 'control: the walk holds both buyers').toHaveText('2 buyers')
    const sub = page.locator('.orders-walk-sub')
    await expect(sub).toContainText('2 cards to pick')
    if (spare) await expect(sub, 'the third copy is the shipped order\u2019s').toContainText('1 on shipped orders')
    else await expect(sub, 'both copies are the open orders\u2019, so none is left for the shipped one').not.toContainText(/[1-9]\d* on shipped/)
    /* D063: a shipped order is never called short, whatever the plan's shortfall says. */
    await expect(headline(page), 'headline: owed, buyers, to pick, not in boxes').toHaveText(['2', '2', '2', '0'])
    await expect(stripShort(page), 'the strip calls no copy missing').toHaveCount(0)
    await expect(missingRegion(page), 'no missing list').toHaveCount(0)
  })
}

/* "On shipped orders" is one set in the panel and in the head: the orders that went out, one still open too. Its copy
   is in "to pick" as well, since the order is owed. */
for (const { wants, onHand, where, title } of [
  { wants: [ADA, { ...ADA_SHIPPED, stillOpen: true }], onHand: 2, where: 'panel', title: 'the buyer\u2019s panel says the copy of a shipped order that is still open "on shipped orders"' },
  { wants: [ADA, { ...ADA_SHIPPED, stillOpen: true }, BEN], onHand: 3, where: 'head', title: 'the head of several buyers says the copy of a shipped order that is still open "on shipped orders"' },
] as const) {
  test(title, async ({ page }) => {
    await open(page, wanting(wants, onHand))
    await expect(panelFigure(page, 'to pick'), 'control: both of Ada\u2019s open orders are to pick').toHaveText('2')
    if (where === 'panel') {
      await expect(panelFigure(page, 'on shipped orders'), 'the panel says one of them is on a shipped order').toHaveText('1')
      return
    }
    await startWalking(page)
    await expect(page.locator('.orders-walk-title'), 'control: the walk holds both buyers').toHaveText('2 buyers')
    const sub = page.locator('.orders-walk-sub')
    await expect(sub, 'control: every order\u2019s copy is to pick').toContainText('3 cards to pick')
    await expect(sub, 'the head says the one on a shipped order').toContainText('1 on shipped orders')
  })
}

test('a walk of several buyers whose orders have all shipped still says how many cards are on shipped orders', async ({ page }) => {
  await open(page, wanting([{ ...ADA, shipped: true }, { ...BEN, shipped: true }], 2))
  await showDoneOnly(page)
  for (const buyer of ['Ada Lovelace', 'Ben Franklin']) {
    await page.locator('.orders-index-item', { hasText: buyer }).locator('.orders-index-tick input').check()
  }
  await expect(page.locator('.orders-walk-title'), 'control: the walk holds both buyers').toHaveText('2 buyers')

  await expect(page.locator('.orders-walk-sub'), 'the head says the shipped count, and no to-pick count').toHaveText('2 on shipped orders')
})

/* A row says how much of its pick is for an order that already shipped, in words: a parcel already gone takes no
   card without that being said. */
const ONE_SHIPPED = /1[^\d]{0,24}shipped|shipped[^\d]{0,24}1/i

for (const { shipped, title } of [
  { shipped: ADA_SHIPPED, title: 'a walk row says how many of its picks are for an order that already shipped' },
  { shipped: { ...ADA_SHIPPED, stillOpen: true }, title: 'a walk row says how many of its picks are for a shipped order that is still open' },
]) {
  test(title, async ({ page }) => {
    await open(page, wanting([ADA, shipped], 2))
    const row = page.locator('.orders-walk-press')
    await expect(row, 'control: one row for the two orders').toHaveCount(1)
    await expect(row.locator('.orders-walk-pick'), 'control: both picks are on the row').toHaveText('Pick 2')

    await expect(row, 'the row says one of them is on a shipped order').toContainText(ONE_SHIPPED, { useInnerText: true })
  })
}

test('an order that ships while its walk is up has its share said on the row', async ({ page }) => {
  /* One sale for Ada's order, and the read after it says Ben's order has shipped. Both orders still owe, so the walk
     keeps its keys and reads no new plan. Ada was placed first, so the sale is hers. */
  const ada: Wanting = { ...ADA, wanted: 2 }
  const ben: Wanting = { ...BEN, wanted: 2 }
  const before = wanting([ada, ben], 4)
  const after = wanting([{ ...ada, recorded: 1 }, { ...ben, shipped: true }], 3)
  let sold = false
  const placed = (payload: OrdersPayload): OrdersPayload => ({
    ...payload,
    orders: payload.orders.map((row) => (row.number === ada.number ? { ...row, placed_at: '2026-08-01T00:00:00+00:00' } : row)),
  })
  const wire = await open(page, {
    orders: () => placed(sold ? after.orders : before.orders),
    plan: before.plan,
    cards: before.cards,
    onPull: () => {
      sold = true
    },
  })
  await startWalking(page)
  const row = page.locator('.orders-walk-press')
  await expect(row, 'control: one row for the two orders').toHaveCount(1)
  await expect(row, 'control: nothing has shipped yet').not.toContainText(/shipped/i, { useInnerText: true })

  await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect(page.locator('.orders-walk-sub'), 'control: the walk head has read that the order shipped').toContainText('2 on shipped orders')
  expect(pullsOf(wire), 'control: one sale').toHaveLength(1)

  await expect(row, 'the row says which of its picks are for the shipped order').toContainText('2 on shipped orders', { useInnerText: true })
})

test('control: a walk row over open orders alone says nothing about shipped orders', async ({ page }) => {
  await open(page, wanting([ADA, ADA_AGAIN], 2))
  const row = page.locator('.orders-walk-press')
  await expect(row.locator('.orders-walk-pick')).toHaveText('Pick 2')

  await expect(row).not.toContainText(/shipped/i, { useInnerText: true })
})

test('a buyer\u2019s only unsold row for a finished short order says no "next" place beside 0 to pick', async ({ page }) => {
  /* Two copies of the first card are on hand and the order wants one, beside a card with no copy. Selling one
     leaves the order open and nothing to pick, while the other copy still stands on the walk. */
  let sold = false
  const gone = (): OrdersPayload => {
    const none = line({ sku: SKU_B, reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: SKU_B, name: 'Dragonite' } })
    const first = line(
      sold
        ? { owed: 0, fulfilled: 1, on_hand: 1, picks: [pick({ index: 22 })] }
        : { on_hand: 2, picks: [pick(), pick({ index: 22 })] },
    )
    const [done] = progressOf({ wanted: 1, recorded: sold ? 1 : 0 })
    const row = order({ wanted: 2, recorded: sold ? 1 : 0, lines: [first.line, none.line], progress: [done!, { ...done!, sku: SKU_B, recorded: 0, outstanding: 1 }] })
    return payloadOf([row], [{ key: row.key, number: row.number, complete: false, outstanding: 1, lines: [first, none] }])
  }
  const copies = [walkPlanCopy(), walkPlanCopy({ index: 22, key: '3/22', card: 18, slot: 18, label: 'Box 3, Section 2, Card 18' })]
  const short: WalkPlanShort = { sku: SKU_B, name: 'Dragonite', wanted: 1, on_hand: 0, short: 1, for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 1 }] }
  await open(page, {
    orders: gone,
    plan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies })] })], [short]),
    onPull: () => {
      sold = true
    },
  })
  const chip = page.locator('.orders-buyerchip-text')
  await expect(chip, 'control: before the sale the chip names the next place').toContainText('next:')

  await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect(headline(page), 'control: the sale is read, and nothing is left to pick').toHaveText(['1', '1', '0', '1'])

  await expect(chip, 'no next place while nothing is to pick').not.toContainText('next:')
})

test('with the open order\u2019s pick done and a shipped order\u2019s pick left, the narrow chip still names the next place', async ({ page }) => {
  let sold = false
  const before = wanting([ADA, ADA_SHIPPED], 2)
  const after = wanting([{ ...ADA, recorded: 1 }, ADA_SHIPPED], 2)
  await open(page, {
    plan: before.plan,
    orders: () => (sold ? after.orders : before.orders),
    cards: before.cards,
    onPull: () => {
      sold = true
    },
  })
  const chip = page.locator('.orders-buyerchip-text')
  await expect(chip, 'control: before the sale the chip names a next place').toContainText('next: Box 3')

  await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
  await expect(headline(page).nth(2), 'control: nothing is left to pick for the open order').toHaveText('0')
  await expect(chip, 'the shipped order\u2019s pick is still a next place').toContainText('next: Box 3')
  await expect.soft(chip, 'the chip does not count no cards and then name the next one').not.toContainText(/(?<!\d)0 cards? to pick/, { timeout: 2000 })
})

test('undoing the last sale of a finished walk never says "0 buyers" or "0 cards" while the plan is read', async ({ page }) => {
  const { sell, reopenOnUndo } = await openClosingWalk(page, ['Ada Lovelace', 'Ben Franklin'])
  await sell()
  await sell()
  await expect(page.locator('.orders-walk').getByRole('link', { name: 'Go to Shipping' }), 'control: the walk is done').toBeVisible()
  await expect(page.locator('.orders-buyerchip-text'), 'the finished walk\'s chip says only who it was for: the banner says how it finished').toHaveText('2 buyers')

  let asked = 0
  let release = () => {}
  const planned = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    asked += 1
    await planned
    await route.fallback()
  })
  reopenOnUndo()
  await page.keyboard.press('u')
  await expect.poll(() => asked, { message: 'control: the reopened order asks for a new plan' }).toBeGreaterThan(0)
  await expect(page.locator('.orders-buyers .orders-index-row', { hasText: 'Ben Franklin' }), 'control: the reopened buyer is listed').toHaveCount(1)
  await afterPaint(page)

  const said = [await page.locator('.orders-walk-head').textContent(), await page.locator('.orders-buyerchip-text').textContent()].join(' | ')
  expect(said, 'the head and the chip count nobody while the plan is out').not.toMatch(/(?<!\d)0 (buyers|cards?)/)
  release()
  await expect(page.locator('.orders-buyerchip-text'), 'control: the plan lands').toContainText('1 card to pick')
})

/* ------------------------------------------------------------------------ the walk after another screen's change */

/* The two refusals that say the copy is no longer this screen's to sell. The order still owes its copy: the other screen
 * sold it for someone else. */
for (const code of ['already_sold', 'copy_already_pulled'] as const) {
  test(`a press refused as ${code} is no sale of the walk's: it still asks for the copy, after one press, two and a return`, async ({ page }) => {
    test.slow() // each soft assert waits out its own timeout on a red run
    const gone = new Set<string>()
    const names = ['a', 'b', 'c'] as const
    const plan = (): WalkPlan =>
      walkPlanOf([
        walkPlanStop({
          takes: [
            walkPlanTake({
              wanted: 1,
              for: [owedRef(1)],
              copies: names
                .map((name, at) => walkPlanCopy({ box: 3, index: 21 + at, capture_id: cidOf(name), key: `3/${21 + at}`, place: cardPlace(14 + at, 34, 21 + at) }))
                .filter((copy) => !gone.has(copy.key)),
            }),
          ],
        }),
      ])
    const orders = (): OrdersPayload =>
      payloadOf(
        [order({ wanted: 1 })],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 0, lines: [line({ wanted: 1, owed: 1, fulfilled: 0, outstanding: 0, on_hand: 3 - gone.size, picks: [pick({ index: 23 })] })] }],
      )
    const wire = await open(page, {
      plan,
      orders,
      refuse: (body) => {
        if (body.undo === true) return null
        gone.add(`3/${body.targets![0]!.index}`)
        return { status: 409, code, message: 'That copy has already been sold.' }
      },
    })
    const pickOf = walkLines(page).first().locator('.orders-walk-pick')
    const chip = page.locator('.orders-buyerchip-text')
    const stillOwed = async (when: string) => {
      await expect.soft(pickOf, `${when}: the line still asks for the copy`).toContainText('Pick 1', { timeout: 2000 })
      await expect.soft(chip, `${when}: the chip still counts it`).toContainText('1 card to pick', { timeout: 2000 })
      await expect.soft(panelFigure(page, 'to pick'), `${when}: the buyer's panel counts it`).toHaveText('1', { timeout: 2000 })
    }
    await stillOwed('control, before any press')

    for (const [at, index] of [21, 22].entries()) {
      await page.locator(`${CURRENT_PICK} [data-copy-key="3/${index}"]`).getByRole('button', { name: /^Mark Sold/ }).click()
      await expect.poll(() => pullsOf(wire).length, `press ${at + 1} reaches the server`).toBe(at + 1)
      await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }).first(), 'control: the refusal is said').toBeVisible()
      await stillOwed(`after refusal ${at + 1}`)
    }

    await returnRead(page)
    await stillOwed('after one return')
    await expect.soft(page.locator(`${CURRENT_PICK} [data-copy-key="3/23"]`).getByRole('button', { name: /^Mark Sold/ }), 'the copy still in the box is offered').toBeVisible({ timeout: 2000 })
  })
}

test('a sale refused as already sold on the only copy says the copy is not in boxes, and asks to pick none of 0', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  /* One wanted, one copy. Another screen sells it first, so the plan and the orders read after the refusal hold none. A
     second card waits in the walk, with its own Mark Sold for the pane to step to. */
  let refused = false
  const gone = line({ wanted: 1, owed: 1, fulfilled: 0, reason: 'no_copies_on_hand', outstanding: 1, on_hand: 0, picks: [] })
  const both = twoStopTwoSkuPlan()
  const wire = await open(page, {
    plan: () => (refused ? walkPlanOf([both.stops[1]!], [volcanionShort(0)]) : both),
    orders: () => allInBoxes(refused ? gone : undefined),
    cards: () => groupedCards(refused ? walkPlanOf([both.stops[1]!]) : both),
    refuse: (body) => {
      if (body.undo === true) return null
      refused = true
      return { status: 409, code: 'already_sold', message: ALREADY_SOLD }
    },
  })
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: the line asks for the one copy').toContainText('Pick 1')

  const replanned = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pullsOf(wire).length, 'the refused sale reaches the server').toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'Not marked sold' }), 'control: the refusal is said').toBeVisible()
  await (await replanned).finished()

  await expect.soft(page.locator('.orders-walk-pick', { hasText: /Pick\s*0/ }), 'no line asks to pick 0 copies').toHaveCount(0, { timeout: 3000 })
  await expect.soft(page.locator('.orders-pick-chip', { hasText: 'Pick 0' }), 'the pane asks to pick no 0').toHaveCount(0, { timeout: 3000 })
  await expect.soft(panelFigure(page, 'not in boxes'), 'the copy is counted as not in boxes').toHaveText('1', { timeout: 3000 })
  await expect.soft(missingRegion(page).getByRole('listitem'), 'the card has its missing row').toHaveCount(1, { timeout: 3000 })
  await expect.soft(walkLines(page).first().locator('.orders-walk-pick'), 'the refused row stays listed, and says the shortage alone').toHaveText('1 short', { timeout: 3000 })
  await expect.soft(pickChip(page), 'the pane chip says the shortage alone').toHaveText(/^\s*1 short\s*$/i, { timeout: 3000 })
  await expect.soft(page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }), 'no other card’s Mark Sold comes under the pointer').toHaveCount(0, { timeout: 3000 })
})

test('the walk’s own Undo reads the plan again, so a change another screen made is not left in its figures', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  /* Two wanted, A and B. He sells A. Another screen sells B for this order, and the walk reads that on a return. B's sale
     is then taken back, unseen by this walk, and he undoes A: the store owes both again. */
  let stage: 'start' | 'sold' | 'elsewhere' | 'back' = 'start'
  const plan = (): WalkPlan =>
    stage === 'elsewhere' ? walkPlanOf([]) : twoCopyPlan(new Set(stage === 'sold' ? ['3/21'] : []))
  const owed = () => ({ start: 2, sold: 1, elsewhere: 0, back: 2 })[stage]
  const orders = (): OrdersPayload => {
    const payload = oneOpenOrder(0, owed())
    return { ...payload, orders: [{ ...payload.orders[0]!, recorded: 2 - owed(), progress: progressOf({ wanted: 2, recorded: 2 - owed() }) }] }
  }
  const wire = await open(page, {
    plan,
    orders,
    cards: () => (stage === 'elsewhere' ? {} : groupedCards(plan())),
    onPull: () => {
      stage = 'sold'
    },
    onUndo: () => {
      stage = 'back'
    },
  })
  const pickOf = walkLines(page).first().locator('.orders-walk-pick')
  await expect(pickOf, 'control: before any sale the line wants both').toHaveText('Pick 2')
  const first = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await first.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(first.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()

  stage = 'elsewhere'
  await returnRead(page)
  await expect(pickOf, 'control: the return reads the other screen’s sale').toContainText('Picked')

  await first.getByRole('button', { name: /^Undo/ }).click()
  await expect.poll(() => undosOf(wire).length, 'the undo reaches the server').toBe(1)
  await expect.soft(pickOf, 'after his Undo the line asks for both copies the store owes').toHaveText('Pick 2', { timeout: 2000 })
  await expect.soft(page.locator('.orders-buyerchip-text'), 'the chip counts both').toContainText('2 cards to pick', { timeout: 2000 })
  await expect.soft(page.locator(`${CURRENT_PICK} [data-copy-key="5/22"]`).getByRole('button', { name: /^Mark Sold/ }), 'the copy that came back is offered').toBeVisible({ timeout: 2000 })

  await returnRead(page)
  await expect(pickOf, 'control: a return reads the same figure').toHaveText('Pick 2')
})

test('a sale on another screen that leaves the store short keeps the row he sold and its Undo', async ({ page }) => {
  /* Three wanted, A, B and C. He sells A. Another screen sells B for someone else, so one of his two owed has no copy. */
  let elsewhere = false
  const copyC = walkPlanCopy({ box: 3, index: 23, capture_id: cidOf('c'), key: '3/23', place: cardPlace(14, 32, 23) })
  /* Every copy is in the boxes when the walk opens, so no line starts short. */
  const allHere = payloadOf(
    [order({ wanted: 3 })],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 0, lines: [line({ wanted: 3, owed: 3, fulfilled: 0, outstanding: 0, on_hand: 3, picks: [pick(), pick({ index: 22 }), pick({ index: 23 })] })] }],
  )
  const wire = await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [owedRef(2)], copies: [copyC] })] })], [volcanionShort(1, { wanted: 2, for: [owedRef(2)] })])
        : sectionPlan(3),
    orders: allHere,
  })
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: nothing is short at first').not.toContainText(/short/i)
  const mine = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await mine.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(mine.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()

  elsewhere = true
  await returnRead(page)
  await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: the walk reads the shortage').toContainText(/1 short/i)
  await expect.soft(page.locator(`${CURRENT_PICK} [data-copy-key="3/23"]`).getByRole('button', { name: /^Mark Sold/ }), 'the copy left is offered').toBeVisible({ timeout: 2000 })
  await expect(mine, 'the row he sold stays on the walk').toHaveCount(1)
  await mine.getByRole('button', { name: /^Undo/ }).click()
  await expect.poll(() => undosOf(wire).length, 'its Undo reaches the server').toBe(1)
  expect(undosOf(wire)[0]?.body, 'the Undo names the copy he sold').toMatchObject({ undo: true, targets: [COPY_A] })
})

test('a return after a sale moved a copy to another section titles its stop with the new section', async ({ page }) => {
  /* His sale of A answers that B now stands in section 3, and the return read says the same. */
  const movedB: Place = { ...cardPlace(1, 20, 22), section: 3, label: 'Box 3, Section 3, Card 1' }
  let elsewhere = false
  await open(page, {
    plan: () =>
      elsewhere
        ? walkPlanOf([
            walkPlanStop({
              key: 'box/3/section/3',
              section: 3,
              takes: [walkPlanTake({ wanted: 1, for: [owedRef(1)], copies: [walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', place: movedB })] })],
            }),
          ])
        : renumberPlan(),
    orders: () => oneOpenOrder(0, elsewhere ? 1 : 2),
    refreshed: (refresh) => (renumbered(refresh, false).length === 0 ? [] : [movedB]),
  })
  await expect(walkHeads(page), 'control: the stop is titled Section 2').toContainText('Section 2')
  const first = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  await first.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(first.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
  await expect(page.locator(`${CURRENT_PICK} [data-copy-key="3/22"]`), 'control: the pane row has the new place').toContainText('Section 3')

  elsewhere = true
  await returnRead(page)
  await expect(walkHeads(page).filter({ hasText: 'Section 3' }), 'the stop the copy is walked at is titled with its section now').toHaveCount(1)
})

/* One case for a card one copy short and one for a card with no copy left. */
for (const left of [1, 0]) {
  const where = left === 0 ? ', where no copy was left' : ''
  test(`a copy back in the boxes on a return is counted by the head, the strip, the panel and the missing cards${where}`, async ({ page }) => {
    test.slow() // each soft assert waits out its own timeout on a red run
    /* `left` copies are in the boxes and one more is wanted. A copy then comes back: the plan and the orders read both know it. */
    const wanted = left + 1
    const cards = `${wanted} ${wanted === 1 ? 'card' : 'cards'}`
    let back = false
    const orders = (): OrdersPayload => {
      const picks = [pick(), pick({ index: 22 })].slice(0, wanted).slice(back ? 0 : 1)
      const reason = back ? 'resolved' : left === 0 ? 'no_copies_on_hand' : 'short'
      const payload = payloadOf(
        [order({ wanted })],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: back ? 0 : 1, lines: [line({ wanted, owed: wanted, fulfilled: 0, reason, outstanding: back ? 0 : 1, on_hand: picks.length, picks })] }],
      )
      return { ...payload, orders: [{ ...payload.orders[0]!, progress: progressOf({ wanted, recorded: 0 }) }] }
    }
    const stopsOf = (from: WalkPlan) => from.stops.map((stop) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, for: [owedRef(wanted)] })) }))
    const plan = (): WalkPlan => {
      if (back) return walkPlanOf(stopsOf(twoCopyPlan(new Set(left === 0 ? ['5/22'] : []))))
      return walkPlanOf(left === 0 ? [] : stopsOf(twoCopyPlan(new Set(['3/21']))), [volcanionShort(left, { wanted, for: [owedRef(wanted)] })])
    }
    await open(page, { plan, orders, cards: () => groupedCards(plan()) })
    await expect(panelFigure(page, 'not in boxes'), 'control: one copy is missing').toHaveText('1')

    const manage = page.locator(`${VIEW} .orders-manage`).first()
    const sheet = page.locator('.orders-manage-sheet')
    const row = sheet.locator('.bn-set-op', { hasText: ORDER_NUMBER })
    const standDowns = sheet.locator('.orders-line').getByRole('button', { name: /Already Sent|Isn.t Shipping/ })
    if (left === 0) {
      /* Before the return the line has no copy to offer, so it says so and offers both stand-down presses. */
      await manage.click()
      await row.click()
      await expect(sheet.locator('.orders-line'), 'control: the line with no copy says so').toContainText('Every copy has left the boxes')
      await expect(standDowns, 'control: and offers both stand-down presses').toHaveCount(2)
      await expect(sheet.locator('.orders-manage-legend'), 'control: and a legend explains them').toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(sheet, 'control: the sheet closed').toHaveCount(0)
    } else {
      await saysShort(page, 'control, with one copy in the boxes', 1)
    }

    back = true
    await returnRead(page)
    await expect(walkLines(page).first().locator('.orders-walk-pick'), 'control: the row offers every copy').toContainText(`Pick ${wanted}`)
    await saysShort(page, 'after the copy came back', 0)
    await expect.soft(panelFigure(page, 'to pick'), 'the panel: to pick').toHaveText(`${wanted}`, { timeout: 2000 })
    await expect.soft(page.locator('.orders-buyerchip-text'), 'the narrow chip').toContainText(`${cards} to pick`, { timeout: 2000 })
    await expect.soft(missingRegion(page), 'no card is listed as missing').toHaveCount(0, { timeout: 2000 })

    /* The orders read is not asked again, so it still calls the line short: Manage says what the plan says. */
    await manage.click()
    await expect.soft(row, 'the Manage order row says Ready').toContainText(`Ready, ${cards} owed`, { timeout: 2000 })
    await row.click()
    await expect.soft(sheet.locator('.bn-pill').getByText('Ready', { exact: true }), 'the opened order’s pill says Ready').toBeVisible({ timeout: 2000 })
    await expect(sheet.locator('.orders-line'), 'control: the opened order draws its line').toHaveCount(1)
    await expect.soft(sheet.locator('.orders-line'), 'the line under that pill says no shortage').not.toContainText(/fewer copies|not in boxes|short|every copy has left/i, { timeout: 2000 })
    await expect.soft(standDowns, 'and offers no stand-down press').toHaveCount(0, { timeout: 2000 })
    await expect.soft(sheet.locator('.orders-manage-legend'), 'no legend explains a press that is not drawn').toHaveCount(0, { timeout: 2000 })
  })
}

/* The buyer's pill turns from "1 short" into the wider "Partly picked" on the first sale. It holds that width from the
 * start, so the figures beside it never wrap and nothing under them moves (D313). A buyer with two orders that share a
 * card the store is short of turns the other way: the sale leaves "N short" on a buyer who now needs a look, and the
 * pill holds the same width. That holds too where the sale closes one of the two orders. */
const SHORT_BUYERS = [
  { who: 'a short buyer', aWanted: 2, shared: false },
  { who: 'a short buyer of two orders that share a card', aWanted: 2, shared: true },
  { who: 'a short buyer whose sale closes one of two orders', aWanted: 1, shared: true },
  { who: 'with both buyers ticked, a short buyer whose sale closes one of two orders', aWanted: 1, shared: true, ticked: true },
]

/** Every frame from now on: the walk column's height and where the buyer list under it starts. A frame is read by the
 *  page itself, so a height that stands for one frame alone is seen. `untilRows` ends the watch at the first frame that
 *  draws that many walk lines, which it does not record. */
const watchColumn = (page: Page, untilRows = Number.MAX_SAFE_INTEGER) =>
  page.evaluate((until) => {
    const seen = new Set<string>()
    const w = window as unknown as { __column: Set<string> }
    w.__column = seen
    const read = () => {
      if (document.querySelectorAll('.orders-walk-line').length >= until) return
      const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      seen.add(`walk column ${Math.round(top('.orders-walk').height)} high, buyer list at ${Math.round(top('.orders-buyers').top - top('.orders-layout').top)}`)
      requestAnimationFrame(read)
    }
    read()
  }, untilRows)
const columnFrames = (page: Page) => page.evaluate(() => [...(window as unknown as { __column: Set<string> }).__column])
for (const { who, aWanted, shared, ticked, width } of SHORT_BUYERS.flatMap((one) => [820, 1440].map((width) => ({ ...one, width })))) {
  test(`${who}'s first sale and its undo move no walk row, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    /* One copy in the boxes and nothing picked: one order for two, or two orders, the second for one. A second buyer keeps the list beside the walk, so the buyer's panel
       stands in its narrow column at both widths. */
    const flagged = line({ order: 'ORD-B1', order_key: 'TCGplayer:ORD-B1', sku: 'SKU-BEN', reason: 'sku_unseen', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: 'SKU-BEN' } })
    const ben = order({ key: 'TCGplayer:ORD-B1', number: 'ORD-B1', buyer: 'Ben Franklin', placed_at: '2026-08-30T10:00:00+00:00', lines: [flagged.line], progress: [{ ...progressOf({ wanted: 1, recorded: 0 })[0]!, sku: 'SKU-BEN' }] })
    let sold = false
    const orders = (): OrdersPayload => {
      const owed = sold ? 1 : 2
      const benAnswer = { key: ben.key, number: ben.number, complete: false, outstanding: 1, lines: [flagged] }
      if (shared) {
        /* Both orders are offered the one copy (D212). The sale records it for the first. */
        const offered = { on_hand: sold ? 0 : 1, picks: sold ? [] : [pick()] }
        const left = sold ? aWanted - 1 : aWanted
        const closed = left === 0
        const first = line({ wanted: aWanted, owed: left, fulfilled: aWanted - left, reason: sold ? (closed ? 'resolved' : 'no_copies_on_hand') : aWanted > 1 ? 'short' : 'resolved', outstanding: sold ? left : aWanted - 1, ...offered })
        const rest = line({ order: 'ORD-A2', order_key: 'TCGplayer:ORD-A2', wanted: 1, owed: 1, fulfilled: 0, reason: sold ? 'no_copies_on_hand' : 'resolved', outstanding: sold ? 1 : 0, ...offered })
        const payload = payloadOf([order({ wanted: aWanted })], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: closed, outstanding: first.outstanding, lines: [first] }])
        const one = { ...payload.orders[0]!, recorded: aWanted - left, open: !closed, progress: progressOf({ wanted: aWanted, recorded: aWanted - left }) }
        const two = order({ key: 'TCGplayer:ORD-A2', number: 'ORD-A2', wanted: 1 })
        const answers = [...payload.resolution.orders, { key: two.key, number: two.number, complete: false, outstanding: rest.outstanding, lines: [rest] }, benAnswer]
        return { ...payload, orders: [one, two, ben], resolution: { ...payload.resolution, orders: answers } }
      }
      const payload = payloadOf(
        [order({ wanted: 2 })],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line({ wanted: 2, owed, fulfilled: 2 - owed, reason: sold ? 'no_copies_on_hand' : 'short', outstanding: 1, on_hand: owed - 1, picks: sold ? [] : [pick()] })] }],
      )
      const ada = { ...payload.orders[0]!, recorded: 2 - owed, progress: progressOf({ wanted: 2, recorded: 2 - owed }) }
      return { ...payload, orders: [ada, ben], resolution: { ...payload.resolution, orders: [...payload.resolution.orders, benAnswer] } }
    }
    const second: WalkPlanRef = { ...owedRef(1), key: 'TCGplayer:ORD-A2', number: 'ORD-A2' }
    const owing = shared ? [owedRef(aWanted), second] : [owedRef(2)]
    const stillOwing = !shared ? [owedRef(1)] : aWanted > 1 ? [owedRef(aWanted - 1), second] : [second]
    const missing = shared ? aWanted : 1
    await open(page, {
      plan: () =>
        sold
          ? walkPlanOf([], [volcanionShort(0, { wanted: missing, short: missing, for: stillOwing })])
          : walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: owing })] })], [volcanionShort(1, { wanted: missing + 1, short: missing, for: owing })]),
      orders,
      onPull: () => {
        sold = true
      },
      onUndo: () => {
        sold = false
      },
    })
    const pill = page.locator('.orders-panel-facts .bn-pill')
    const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
    if ((await row.count()) === 0) await walkLine(page, 0).click()
    const shortWords = `${shared ? aWanted : 1} short`
    await expect(pill, 'control: short, with nothing picked').toHaveText(shortWords)
    if (ticked) {
      const planned = page.waitForResponse(/\/orders\/walk-plan$/)
      await page.locator('.orders-index-item', { hasText: 'Ben Franklin' }).locator('.orders-index-tick input').check()
      await (await planned).finished()
      await expect(page.locator('.orders-walk-title'), 'control: the walk is for both buyers').toHaveText('2 buyers')
    }
    /* The sale that closes an order: what the walk column shows, before and after. */
    const closes = shared && aWanted === 1
    const inView = [
      ['the pressed row', row],
      ['the walk line', walkLines(page).first()],
      ["'Not in Boxes'", page.locator('.orders-walk .orders-missing-grouphead')],
    ] as const
    if (closes) for (const [what, one] of inView) await expect(one, `control: ${what} is in view before the sale`).toBeInViewport()
    /* Where the figures beside the pill and the first walk row stand, from the head of the buyer's panel, so a page scroll
       is not read as a move. */
    const places = async () => {
      await settleMotion(page)
      await afterPaint(page)
      return page.evaluate(() => {
        const head = document.querySelector('.orders-panel')!.getBoundingClientRect()
        const from = (selector: string) => {
          const box = document.querySelector(selector)?.getBoundingClientRect()
          return box === undefined ? 'not drawn' : [Math.round(box.left - head.left), Math.round(box.top - head.top)]
        }
        /* The room the pill takes in its row. Where a font or a column already puts the figures on their own line,
           this is what says a narrower or wider column would see them move. */
        /* Two ticked buyers draw no buyer's panel. */
        const facts = document.querySelector('.orders-panel-facts > :first-child')
        if (facts === null) return null
        const pillRoom = Math.round(facts.getBoundingClientRect().width)
        return { pillRoom, figures: from('.orders-panel-figures'), walkRow: from('.orders-walk-line') }
      })
    }
    const before = ticked ? null : await places()

    if (closes) {
      await settleMotion(page)
      await watchColumn(page)
    }
    const replanned = closes ? page.waitForResponse(/\/orders\/walk-plan$/) : null
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    await expect(row.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
    if (replanned !== null) {
      await (await replanned).finished()
      await settleMotion(page)
      await afterPaint(page)
      expect.soft(await columnFrames(page), 'across the sale, frame by frame, the walk column keeps its height and the buyer list its top').toHaveLength(1)
    }
    if (!ticked) {
      await expect(pill, 'control: the word the sale leaves on the pill').toHaveText(shared ? shortWords : 'Partly picked')
      expect.soft(await places(), 'the figures and the walk row stay where they were after the sale').toEqual(before)
    }

    await expect(row.getByRole('button', { name: /^Undo/ }), 'the sold row keeps its Undo').toBeEnabled()
    await row.getByRole('button', { name: /^Undo/ }).click()
    await expect(row.getByRole('button', { name: /^Mark Sold/ }), 'control: the undo has landed').toBeEnabled()
    if (!ticked) {
      await expect(pill, 'control: nothing is picked again').toHaveText(shortWords)
      expect.soft(await places(), 'the figures and the walk row stay where they were after the undo').toEqual(before)
    }
    if (closes) {
      await settleMotion(page)
      await afterPaint(page)
      for (const [what, one] of inView) await expect.soft(one, `after the Undo ${what} is in view as before the sale`).toBeInViewport()
    }
  })
}

/* A sale's plan read can find a card another screen took. The column holds its height across the sale (D313). His Undo
 * leaves the walk with no sale, so the column takes its own height back and the missing card is not cut off. */
for (const width of [820, 1440]) {
  test(`an Undo after a sale that left a card missing gives the walk column its height back, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const both = twoStopTwoSkuPlan()
    const tricksy: WalkPlanShort = { sku: SKU_B, name: 'Tricksy Tentacles', wanted: 1, on_hand: 0, short: 1, for: [owedRef(1)] }
    let sold = false
    let taken = false
    /* The orders read after the sale says Tricksy Tentacles has no copy left. */
    const orders = (): OrdersPayload => {
      const read = allInBoxes()
      if (!taken) return read
      const [answer] = read.resolution.orders
      const [volcanion, other] = answer!.lines
      const none = { ...other!, reason: 'no_copies_on_hand' as const, on_hand: 0, fulfilled: 0, outstanding: 1, picks: [] }
      return { ...read, resolution: { ...read.resolution, orders: [{ ...answer!, outstanding: 1, lines: [volcanion!, none] }] } }
    }
    await open(page, {
      plan: () => (!taken ? both : walkPlanOf(sold ? [] : [both.stops[0]!], [tricksy])),
      orders,
      onPull: () => {
        sold = true
        taken = true
      },
      onUndo: () => {
        sold = false
      },
    })
    const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
    if ((await row.count()) === 0) await walkLine(page, 0).click()
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    const missing = page.locator('.orders-walk .orders-missing-card')
    await expect(missing, 'control: the sale’s plan read lists the card as missing').toHaveCount(1)
    await expect(row.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
    await row.getByRole('button', { name: /^Undo/ }).click()
    await expect(row.getByRole('button', { name: /^Mark Sold/ }), 'control: the undo has landed').toBeEnabled()
    await settleMotion(page)
    await afterPaint(page)
    await expect(missing, 'after the Undo the missing card is in view whole').toBeInViewport({ ratio: 1, timeout: 2000 })
  })
}

/* The sale that finishes a walk is his own press too: the walk column keeps its height through the Done state, and the
 * buyer list under it stays where it was, under the column and in the window of a page scrolled to the walk (D313). */
for (const width of [820, 1440]) {
  test(`the sale that finishes a walk keeps the walk column's height and the buyer list's top, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    const { sell } = await openClosingWalk(page, ['Ada Lovelace', 'Ben Franklin'])
    await sell()
    await expect(page.locator('.orders-buyerchip-text'), 'control: one card is left').toContainText('1 card to pick')
    await settleMotion(page)
    /* The page is scrolled to the walk, and the press is in view, so the click scrolls nothing by itself. */
    await page.locator('.orders-walk').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().scrollIntoViewIfNeeded()
    await afterPaint(page)
    expect(await page.evaluate(() => window.scrollY), 'control: the page is scrolled').toBeGreaterThan(0)
    const inWindow = () => page.evaluate(() => Math.round(document.querySelector('.orders-buyers')!.getBoundingClientRect().top))
    const stood = await inWindow()
    await watchColumn(page)
    await sell()
    await expect(page.locator('.orders-walk').getByRole('link', { name: 'Go to Shipping' }), 'control: the walk is done').toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    await expect(page.locator('.orders-buyers'), 'control: the buyer list is drawn').toBeVisible()
    expect.soft(await inWindow(), 'the buyer list stands where it stood in the window').toBe(stood)
    expect(await columnFrames(page), 'across the finishing sale, frame by frame, the column keeps its height and the list its top').toHaveLength(1)
  })
}

/** A walk of one buyer's two cards, both sold, so it is finished, then one `U`: one sale stands and the walk draws one
 *  row. `secondOrder` is the order that takes the second card: the first card's own order, or another. Across the first
 *  Undo nothing under the walk moves. */
async function oneUndoAfterFinishing(page: Page, width: number, secondOrder: string, hold: () => Promise<void> | null = () => null) {
  await setViewport(page, { width, height: 1000 })
  const sold = new Set<string>()
  const skuOf = (body: unknown) => ((body as { targets: PullTarget[] }).targets[0]!.box === 3 ? SKU : SKU_B)
  const [volcanion, tentacles] = twoStopTwoSkuPlan().stops
  const both = [volcanion!, { ...tentacles!, takes: [{ ...tentacles!.takes[0]!, for: [{ ...tentacles!.takes[0]!.for[0]!, key: `TCGplayer:${secondOrder}`, number: secondOrder }] }] }]
  const cardsOf = (number: string) => ([[SKU, 'Volcanion'], [SKU_B, 'Tricksy Tentacles']] as const).filter((_, at) => (at === 0 ? ORDER_NUMBER : secondOrder) === number)
  const wire = await open(page, {
    holdReads: hold,
    plan: (keys) => walkPlanOf(both.filter((stop) => !sold.has(stop.takes[0]!.sku) && keys.includes(stop.takes[0]!.for[0]!.key))),
    orders: () => ordersSold([...new Set([ORDER_NUMBER, secondOrder])].map((number) => ({ number, cards: cardsOf(number) })), sold),
    cards: (): Record<string, object> => (sold.has(SKU) ? {} : { '3/21': WALK_CARD }),
    onPull: (body) => sold.add(skuOf(body)),
    onUndo: (body) => sold.delete(skuOf(body)),
  })
  const first = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
  const second = page.locator(`${CURRENT_PICK} [data-copy-key="5/40"]`)
  const done = page.locator('.orders-walk').getByRole('link', { name: 'Go to Shipping' })
  await first.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(first.getByRole('button', { name: /^Undo/ }), 'control: the first sale has landed').toBeEnabled()
  if ((await second.count()) === 0) await walkLine(page, 1).click()
  await second.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(done, 'control: the walk is done').toBeVisible()
  await settleMotion(page)
  await afterPaint(page)

  await watchColumn(page)
  const replanned = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.keyboard.press('u')
  await (await replanned).finished()
  await expect(done, 'control: the Undo reopens the walk').toHaveCount(0)
  await expect(second.getByRole('button', { name: /^Mark Sold/ }), 'control: the second card can be sold again').toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  expect.soft(await columnFrames(page), 'with one sale standing, the column keeps its height and the buyer list its top').toHaveLength(1)
  await expect(walkLines(page), 'control: before the second Undo the walk draws one row').toHaveCount(1)
  return wire
}

/* A finished walk holds its heights until every sale of it is undone (`docs/specs/order-walk-plan.md`). With two sales,
 * the first Undo leaves one standing, so nothing under the walk moves. The second leaves none, so the column is let go,
 * but only once the orders read after it has answered and the second row is drawn. */
for (const width of [820, 1440]) {
  test(`after a finished walk, an Undo keeps the walk column's height while another sale stands, at ${width}`, async ({ page }) => {
    let held: ReturnType<typeof gate> | null = null
    /* Two orders of one buyer, a card each: the last Undo reopens an order the walk no longer holds, so only the orders
       read after it brings that row back. */
    const wire = await oneUndoAfterFinishing(page, width, 'ORD-SECOND', () => held?.promise ?? null)
    held = gate()
    const reads = () => wire.filter((one) => isOrdersRead(one.path)).length
    const readBefore = reads()
    await watchColumn(page)
    const undone = page.waitForResponse(/\/orders\/pull$/)
    await page.keyboard.press('u')
    await (await undone).finished()
    await expect.poll(reads, 'control: the orders read after the second Undo is out, and held').toBeGreaterThan(readBefore)
    await settleMotion(page)
    await afterPaint(page)
    await expect(walkLines(page), 'control: the second row waits for the held read').toHaveCount(1)
    expect.soft(await columnFrames(page), 'while the read after the last Undo is out, the column keeps its height and the buyer list its top').toHaveLength(1)
    await expect.soft(page.locator('.orders-walk'), 'while that read is out, the walk column stays held').toHaveAttribute('data-held', '', { timeout: 2000 })
    await expect.soft(page.locator('.orders-cardcol'), 'while that read is out, the card column keeps its min-height').toHaveAttribute('style', /min-height/, { timeout: 2000 })

    held.release()
    await expect(walkLines(page), 'once the read answers, the second row is drawn').toHaveCount(2)
    await expect(page.locator('.orders-walk[data-held]'), 'with every sale undone, the column takes its own height').toHaveCount(0)
    await expect(page.locator('.orders-cardcol[data-held]'), 'with every sale undone, the card column takes its own height').toHaveCount(0)
  })
}

/* The same walk with both cards on ONE order: the first Undo reopens the order, so after the second the orders read
 * changes no key of the walk, and only the walk's own plan read, sent after it, brings the second row. */
async function lastUndoWithPlanHeld(page: Page, width: number) {
  const wire = await oneUndoAfterFinishing(page, width, ORDER_NUMBER)
  await settleMotion(page)
  await afterPaint(page)
  const plan = gate()
  let asked = 0
  let failing = false
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    asked += 1
    await plan.promise
    if (failing) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The plan could not be made.' } }) })
    else await route.fallback()
  })
  const reads = () => wire.filter((one) => isOrdersRead(one.path)).length
  const readBefore = reads()
  await watchColumn(page, 2)
  const ordersRead = page.waitForResponse(/\/orders$/)
  await page.keyboard.press('u')
  await (await ordersRead).finished()
  await expect.poll(() => asked, { message: 'control: the walk asks for its plan after the last Undo' }).toBeGreaterThan(0)
  expect(reads(), 'control: the orders were read after the last Undo').toBeGreaterThan(readBefore)
  await settleMotion(page)
  await afterPaint(page)
  await expect(walkLines(page), 'control: the second row waits for the held plan read').toHaveCount(1)
  return {
    answer: () => plan.release(),
    fail: () => {
      failing = true
      plan.release()
    },
  }
}

async function expectColumnsHeld(page: Page): Promise<void> {
  await expect.soft(page.locator('.orders-walk'), 'while the plan read is out, the walk column stays held').toHaveAttribute('data-held', '', { timeout: 2000 })
  await expect.soft(page.locator('.orders-cardcol'), 'while the plan read is out, the card column keeps its min-height').toHaveAttribute('style', /min-height/, { timeout: 2000 })
}

async function expectColumnsLetGo(page: Page, why: string): Promise<void> {
  await expect(page.locator('.orders-walk[data-held]'), `${why}, the walk column takes its own height`).toHaveCount(0)
  await expect(page.locator('.orders-cardcol[data-held]'), `${why}, the card column takes its own height`).toHaveCount(0)
}

for (const width of [820, 1440]) {
  test(`after a finished walk of one order, the last Undo keeps the walk column's height until the plan read draws the second row, at ${width}`, async ({ page }) => {
    const planRead = await lastUndoWithPlanHeld(page, width)
    expect.soft(await columnFrames(page), 'before the second row is drawn, a frame changed the walk column\'s height or the buyer list\'s top').toHaveLength(1)
    await expectColumnsHeld(page)
    planRead.answer()
    await expect(walkLines(page), 'once the plan read answers, the second row is drawn').toHaveCount(2)
    expect.soft(await columnFrames(page), 'every frame before the second row has the height held at the last Undo').toHaveLength(1)
    await expectColumnsLetGo(page, 'with every sale undone')
  })

  test(`after a finished walk of one order, a plan read that fails after the last Undo lets the walk column go, at ${width}`, async ({ page }) => {
    const planRead = await lastUndoWithPlanHeld(page, width)
    await expectColumnsHeld(page)
    planRead.fail()
    await expectColumnsLetGo(page, 'once the plan read has failed')
  })

  test(`after a finished walk of one order, a plan read that never answers lets the walk column go at the round limit, at ${width}`, async ({ page }) => {
    await page.clock.install()
    await lastUndoWithPlanHeld(page, width)
    await expectColumnsHeld(page)
    /* The clock jumps past the limit and fires what is due once. `runFor` runs every frame of those seconds, which takes
       longer than a case may. */
    await page.clock.fastForward(31_000)
    await expectColumnsLetGo(page, 'past the limit of a round with no answer')
  })
}

/* Every open order is filled and a shipped order still owes, so "Go to Shipping" comes under rows that fill the held
 * column. The column holds the press's room from the first paint, so the last row stands above the press with no
 * scroll. Rows that arrive later are more than the held column has room for: the press stays at the column's foot
 * and the rows scroll behind it. */
for (const width of [820, 1440]) {
  test(`under held rows that fill the column, Go to Shipping is whole and takes the press, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const cards = [
      { sku: SKU, name: 'Volcanion', number: 'ORD-A', buyer: 'Ada Lovelace', index: 21, cid: CID_A },
      { sku: SKU_B, name: 'Tricksy Tentacles', number: 'ORD-B', buyer: 'Ben Franklin', index: 22, cid: CID_B },
      { sku: '9400003', name: 'Keeper of Masks', number: 'ORD-A-SHIPPED', buyer: 'Ada Lovelace', index: 23, cid: CID_C },
      { sku: '9400004', name: 'Dragonite', number: 'ORD-A-SHIPPED', buyer: 'Ada Lovelace', index: 24, cid: CID_D },
      /* The shipped order's later cards: no plan lists a copy of them until a later return to the window. */
      ...['Mewtwo', 'Gengar', 'Lapras', 'Snorlax', 'Eevee', 'Ditto'].map((name, at) => ({ sku: `941000${at}`, name, number: 'ORD-A-SHIPPED', buyer: 'Ada Lovelace', index: 25 + at, cid: cidOf(String(at)) })),
    ]
    let found = false
    const sold = new Set<string>()
    const skusOf = (body: unknown) => (body as { targets: PullTarget[] }).targets.map((target) => cards.find((card) => card.index === target.index)!.sku)
    const takes = cards.map(({ sku, name, number, buyer, index, cid }) =>
      walkPlanTake({
        sku,
        name,
        for: [{ key: `TCGplayer:${number}`, number, buyer, owed: 1 }],
        copies: [walkPlanCopy({ index, key: `3/${index}`, capture_id: cid, card: index, slot: index, label: `Box 3, Section 2, Card ${index}` })],
      }),
    )
    const orders = () =>
      ordersSold(
        [...new Set(cards.map((card) => card.number))].map((number) => {
          const own = cards.filter((card) => card.number === number)
          return { number, buyer: own[0]!.buyer, shipped: number === 'ORD-A-SHIPPED', cards: own.map((card) => [card.sku, card.name] as const) }
        }),
        sold,
      )
    await open(page, {
      orders,
      plan: () => walkPlanOf([walkPlanStop({ takes: takes.filter((take, at) => !sold.has(take.sku) && (found || at < 4)) })]),
      cards: groupedCards(walkPlanOf([walkPlanStop({ takes })])),
      onPull: (body) => skusOf(body).forEach((sku) => sold.add(sku)),
    })
    await startWalking(page)
    await expect(walkLines(page), 'control: the walk holds both open cards and the shipped order\'s two').toHaveCount(4)
    const walk = page.locator('.orders-walk')
    const done = walk.getByRole('link', { name: 'Go to Shipping' })
    const copyRow = (index: number) => page.locator(`${CURRENT_PICK} [data-copy-key="3/${index}"]`)
    const sell = async (at: number) => {
      await copyRow(21 + at).getByRole('button', { name: /^Mark Sold/ }).click()
      await expect(copyRow(21 + at).getByRole('button', { name: /^Undo/ }), `control: sale ${at + 1} has landed`).toBeEnabled()
    }
    const tops = () => page.locator('.orders-walk-line').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)))

    await sell(0)
    if ((await copyRow(22).count()) === 0) await walkLine(page, 1).click()
    await expect(done, 'control: an open order still owes, so there is no press to Shipping yet').toHaveCount(0)
    await settleMotion(page)
    await afterPaint(page)
    const stood = await tops()
    await sell(1)
    await expect(done, 'the press to Shipping is drawn once every open order is filled').toHaveCount(1)
    await settleMotion(page)
    await afterPaint(page)

    expect.soft(await tops(), 'the rows keep their places when the press comes').toEqual(stood)
    await expect(walk, 'control: the walk column is held').toHaveAttribute('data-held', '')
    const measured = () => walk.evaluate((el) => ({ bottom: el.getBoundingClientRect().bottom, more: el.scrollHeight - el.clientHeight }))
    /* The sales' messages float over the screen for a moment; the question here is what the column draws over the press. */
    await page.addStyleTag({ content: '.bn-toasts { display: none !important; }' })
    const wholePress = async (when: string) => {
      await expect.soft(done, `${when}: Go to Shipping is whole inside the window`).toBeInViewport({ ratio: 1, timeout: 2000 })
      expect
        .soft(
          await done.evaluate((el) => {
            const box = el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          }),
          `${when}: Go to Shipping takes the press at its center`,
        )
        .toBe(true)
    }
    const lastRowAbove = async (when: string) => {
      const last = page.locator('.orders-walk-line').last()
      await expect.soft(last, `${when}: the last row is whole`).toBeInViewport({ ratio: 1, timeout: 2000 })
      const [row, press] = [(await last.boundingBox())!, (await done.boundingBox())!]
      expect.soft(row.y + row.height, `${when}: the last row stands above Go to Shipping`).toBeLessThanOrEqual(press.y)
    }

    const atRest = await measured()
    expect(atRest.bottom, 'control: the whole walk column is inside the window').toBeLessThanOrEqual(900)
    expect.soft(atRest.more, 'the held column has room for the rows and the press together').toBeLessThanOrEqual(0)
    await wholePress('at rest')
    await lastRowAbove('without a scroll')

    found = true
    await returnRead(page)
    await expect(walkLines(page), 'control: the return read brings the later cards\u2019 rows').toHaveCount(8)
    await settleMotion(page)
    await afterPaint(page)
    await expect(walk, 'control: the walk column is still held').toHaveAttribute('data-held', '')
    expect((await measured()).more, 'control: the later rows are more than the held column has room for').toBeGreaterThan(0)
    await wholePress('with rows past the column')
    await walk.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await afterPaint(page)
    await lastRowAbove('scrolled to the end')
  })
}

/* His own press moves nothing (D313): a row is as tall sold as unsold, so the Undo stands where Mark Sold stood. */
for (const width of [820, 1440]) {
  test(`selling a card keeps its row's height and the rows below it, with both neighbors named, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const beside = { prev: { index: 20, slot: 16, name: 'Keeper of Masks, the Unbroken Vow' }, next: { index: 23, slot: 19, name: 'Tricksy Tentacles, Deep Current' } } as unknown as WalkPlanCopyInput['neighbors']
    const copies = [
      walkPlanCopy({ box: 3, index: 21, capture_id: CID_A, key: '3/21', neighbors: beside }),
      walkPlanCopy({ box: 3, index: 22, capture_id: CID_B, key: '3/22', card: 18, label: 'Box 3, Section 2, Card 18', neighbors: beside }),
    ]
    await open(page, { plan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 2, copies })] })]) })
    const rows = page.locator('.card-locations-row:visible')
    if ((await rows.count()) === 0) await walkLine(page, 0).click()
    await expect(rows.first(), 'control: the row names its neighbor').toContainText('Keeper of Masks')
    await expect(rows).toHaveCount(2)
    await settleMotion(page)
    /* The neighbor line is given the width its two names need and a little over, too little for the card's mark between
       them: the narrow row where the mark is what takes the second line, whatever the fonts measure. */
    const sides = await rows.nth(0).locator('.nb-side').evaluateAll((all) => all.reduce((sum, one) => sum + one.getBoundingClientRect().width, 0))
    await page.addStyleTag({ content: `.card-locations-row > .nb { width: ${Math.ceil(sides) + 14}px !important; justify-self: start; }` })
    const measure = async () => {
      const [first, second] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!]
      return { height: Math.round(first.height), gap: Math.round(second.y - first.y) }
    }
    const before = await measure()
    await rows.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect(rows.nth(0).getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
    await settleMotion(page)
    expect(await measure(), 'the sold row keeps its height, and the row below stays where it was').toEqual(before)
  })
}

const SPARE_CID = cidOf('d')
const DRAGONITE_SKU = '9400002'

/** `twoStopTwoSkuPlan` with a second Volcanion in Box 5 that its stop does not pick. */
function sparedPlan(): WalkPlan {
  const [first, second] = twoStopTwoSkuPlan().stops
  const spare = walkPlanCopy({ box: 5, index: 22, capture_id: SPARE_CID, key: '5/22', label: 'WB1 R2, Section 2, Card 18', here: false })
  return walkPlanOf([{ ...first!, takes: [{ ...first!.takes[0]!, copies: [...first!.takes[0]!.copies, spare] }] }, second!])
}

/** A third card, one copy at a third stop. */
function dragoniteStop(): WalkPlanStop {
  const copy = walkPlanCopy({ box: 7, index: 5, capture_id: cidOf('c'), key: '7/5', label: 'RB Rares, Section 1, Card 5', place: { section: 1, box_name: 'RB Rares' } })
  return walkPlanStop({ key: 'box/7/section/1', box: 7, box_name: 'RB Rares', section: 1, order: 3, takes: [walkPlanTake({ sku: DRAGONITE_SKU, name: 'Dragonite', number_display: '090', copies: [copy] })] })
}

/** Ada's orders, one copy wanted of each card named, every card in the boxes. A card in `sold` is recorded, and an
 *  order with every card recorded is no longer open. */
function ordersSold(
  orders: readonly { number: string; cards: readonly (readonly [sku: string, name: string])[]; buyer?: string; shipped?: boolean }[],
  sold: ReadonlySet<string>,
): OrdersPayload {
  const made = orders.map(({ number, cards, buyer, shipped }) => {
    const key = `TCGplayer:${number}`
    const lines = cards.map(([sku, name]) => {
      const done = sold.has(sku) ? 1 : 0
      return line({ order: number, order_key: key, sku, owed: 1 - done, fulfilled: done, line: { ...line().line, sku, name }, picks: done ? [] : [pick()] })
    })
    const recorded = cards.filter(([sku]) => sold.has(sku)).length
    const progress = cards.map(([sku]) => ({ ...progressOf({ wanted: 1, recorded: sold.has(sku) ? 1 : 0 })[0]!, sku }))
    const base = order({
      key,
      number,
      wanted: cards.length,
      lines: lines.map((one) => one.line),
      progress,
      ...(buyer === undefined ? {} : { buyer }),
      ...(shipped === true ? { status: SHIPPED_STATUS, terminal: true } : {}),
    })
    const row = { ...base, recorded, open: shipped !== true && recorded < cards.length }
    return { row, answer: { key, number, complete: recorded === cards.length, outstanding: 0, lines } }
  })
  return payloadOf(made.map((one) => one.row), made.map((one) => one.answer))
}

/* A new plan lists no take at the stop of a pressed row. The row stays, and the card's other copy stays counted: a
 * refused press reads it from the plan's answer, and a sale that leaves the card owed to no one reads it from the store. */
for (const how of ['refused', 'sold'] as const) {
  test(`a ${how} row kept through a new plan still counts the card's other copy On Hand`, async ({ page }) => {
    const before = sparedPlan()
    const moved = walkPlanCopy({ box: 5, index: 22, capture_id: SPARE_CID, key: '5/22', label: 'WB1 R2, Section 2, Card 18' })
    const elsewhere = walkPlanStop({ key: 'box/5/section/2', box: 5, box_name: 'WB1 R2', order: 4, takes: [walkPlanTake({ copies: [moved] })] })
    /* The new plan holds a card the walk does not, so the walk takes that plan. */
    const after = walkPlanOf([before.stops[1]!, dragoniteStop(), ...(how === 'refused' ? [elsewhere] : [])])
    let pressed = false
    const sold = new Set<string>()
    await open(page, {
      plan: () => (pressed ? after : before),
      orders: () => ordersSold([{ number: ORDER_NUMBER, cards: [[SKU, 'Volcanion'], [SKU_B, 'Tricksy Tentacles']] }], sold),
      cards: () => {
        const all = groupedCards(walkPlanOf([...before.stops, dragoniteStop()]))
        if (pressed) delete all['3/21']
        return all
      },
      onPull: () => {
        pressed = true
        if (how === 'sold') sold.add(SKU)
      },
      refuse: () => (how === 'refused' ? { status: 409, code: 'already_sold', message: ALREADY_SOLD } : null),
    })
    const onHand = page.locator(`${CURRENT_PICK} .browse-hero-fig`).filter({ hasText: 'On Hand' }).locator('.browse-hero-fig-value')
    await expect(onHand, 'control: both copies are in the boxes').toHaveText('2')

    const row = page.locator(`${CURRENT_PICK} [data-copy-key="3/21"]`)
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    if (how === 'sold') {
      await expect(row.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
      await returnRead(page)
    }
    await expect(walkLines(page).filter({ hasText: 'Dragonite' }), 'control: the walk holds the new plan').toBeVisible()
    await page.locator('.orders-walk-press', { hasText: 'Volcanion' }).first().click()
    await expect(row, 'control: the pressed row is kept').toBeVisible()
    await expect(onHand, 'the copy in Box 5 is still on hand').toHaveText('1')
    if (how === 'refused') {
      /* The buyer still needs the card, so the kept row and its chip say the copy is gone. */
      const kept = walkLines(page).filter({ hasText: 'Volcanion' }).first().locator('.orders-walk-pick')
      await expect.soft(kept, 'the kept row says the copy is gone').toHaveText(/gone/i, { timeout: 2000 })
      await expect.soft(kept, 'the card is still needed').not.toContainText(/not needed/i, { timeout: 2000 })
      await expect.soft(pickChip(page), 'its pane chip says the same').toContainText(/gone/i, { timeout: 2000 })
      await expect.soft(pickChip(page), 'its pane chip does not say the card is not needed').not.toContainText(/not needed/i, { timeout: 2000 })
    }
  })
}

/** One buyer, two orders: Volcanion alone on the first, so its sale closes that order; Tricksy Tentacles and Dragonite
 *  on the second. `sold` holds every card the store has recorded, by this screen or another, and the server lists no
 *  sold copy, in the plan or the on-hand read. */
async function openTwoOrderWalk(page: Page, refuse?: (body: { undo?: boolean; targets?: PullTarget[] }) => { status: number; code: string; message: string } | null): Promise<{ sold: Set<string> }> {
  /* Each take names the order that wants it, as the server does: the walk files a press under it. */
  const second: WalkPlanRef = { ...owedRef(1), key: 'TCGplayer:ORD-A2', number: 'ORD-A2' }
  const all = walkPlanOf(
    [...twoStopTwoSkuPlan().stops, dragoniteStop()].map((stop) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, for: [take.sku === SKU ? owedRef(1) : second] })) })),
  )
  const sold = new Set<string>()
  const skuOf: Record<number, string> = { 21: SKU, 40: SKU_B }
  const orders = () =>
    ordersSold(
      [
        { number: ORDER_NUMBER, cards: [[SKU, 'Volcanion']] },
        { number: 'ORD-A2', cards: [[SKU_B, 'Tricksy Tentacles'], [DRAGONITE_SKU, 'Dragonite']] },
      ],
      sold,
    )
  const unsold = () => walkPlanOf(all.stops.filter((stop) => !sold.has(stop.takes[0]!.sku)))
  await open(page, {
    plan: unsold,
    orders,
    cards: () => groupedCards(unsold()),
    onPull: (body) => {
      for (const target of (body as { targets: PullTarget[] }).targets) sold.add(skuOf[target.index]!)
    },
    refuse,
  })
  return { sold }
}

const paneRow = (page: Page, key: string) => page.locator(`${CURRENT_PICK} [data-copy-key="${key}"]`)

/** Press a card's line, then Mark Sold on its copy in the pane. */
async function sellCard(page: Page, name: string, key: string): Promise<void> {
  await page.locator('.orders-walk-press', { hasText: name }).click()
  await paneRow(page, key).getByRole('button', { name: /^Mark Sold/ }).click()
}

test('a sale that closes one of a buyer’s orders keeps the card strip, the sold row’s Undo and the folded picked line', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  await openTwoOrderWalk(page)
  const hide = page.locator('.orders-walk-tools').getByRole('button', { name: /^Picked/ })
  const folded = page.locator('.orders-walk-tools .bn-hidetoggle-count')
  const list = page.locator('.orders-walk-list')
  /* Hide Picked folds at the press: sell Tricksy Tentacles with it off, then press it on. */
  if ((await hide.getAttribute('aria-pressed')) === 'true') await hide.click()
  await sellCard(page, 'Tricksy Tentacles', '5/40')
  await expect(walkLines(page).filter({ hasText: 'Tricksy Tentacles' }), 'control: Tricksy Tentacles is picked').toContainText('Picked')
  await hide.click()
  await expect(folded, 'control: one picked line is folded').toHaveText('1')
  await expect(list, 'control: the folded line is off the list').not.toContainText('Tricksy Tentacles')
  await expect(page.locator(STRIP_CARD), 'control: the strip draws the three cards').toHaveCount(3)

  /* Every copy he owes these orders, whichever of the three figures says it. */
  const inAll = async () => {
    const figures = await Promise.all(['to pick', 'not in boxes', 'sold'].map((label) => panelFigure(page, label).textContent()))
    return figures.reduce((sum, figure) => sum + Number(figure), 0)
  }
  await expect.poll(inAll, { message: 'control: the figures add up to the three cards before the sale' }).toBe(3)

  /* The plan is held while the orders are read, so the frame between the two is on screen. */
  let release = () => {}
  const planned = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    await planned
    await route.fallback()
  })
  const reread = page.waitForResponse((response) => /\/orders$/.test(response.url()))
  const replanned = page.waitForResponse(/\/orders\/walk-plan$/)
  await sellCard(page, 'Volcanion', '3/21')
  await (await reread).finished()
  await settleMotion(page)
  await afterPaint(page)
  expect.soft(await inAll(), 'while the plan is read, to pick, not in boxes and sold still add up to the three cards').toBe(3)
  release()
  await (await replanned).finished()
  await afterPaint(page)
  await expect.soft.poll(inAll, { message: 'once the plan lands they add up again', timeout: 2000 }).toBe(3)

  await expect.soft(page.locator(STRIP_CARD), 'the strip keeps its three cards').toHaveCount(3)
  await expect.soft(folded, 'the picked line stays folded').toHaveText('1')
  await expect.soft(list, 'the folded line stays off the list').not.toContainText('Tricksy Tentacles')
  await expect(walkLines(page).filter({ hasText: 'Volcanion' }), 'the sold line stays on the list').toHaveCount(1)
  /* The sale filled its line, so the walk has stepped to the next card: go back to it. */
  await page.locator('.orders-walk-press', { hasText: 'Volcanion' }).click()
  await expect(paneRow(page, '3/21').getByRole('button', { name: /^Undo/ }), 'the card pane keeps the sold row and its Undo').toBeEnabled()
})

/** Hide Picked off, so a picked line stays on the list and can be pressed. */
async function showPicked(page: Page): Promise<void> {
  const hide = page.locator('.orders-walk-tools').getByRole('button', { name: /^Picked/ })
  if ((await hide.getAttribute('aria-pressed')) === 'true') await hide.click()
}

/* A PRESS KEEPS THE WALK WHATEVER THE STORE ANSWERED. He has sold Tricksy Tentacles. Another screen then has Volcanion,
 * which closes its order, and his own press of it is refused or gets no answer. The accepted press is the control. */
for (const { answer, width } of (['accepted', 'refused as already sold', 'left with no answer'] as const).flatMap((answer) => [820, 1440].map((width) => ({ answer, width })))) {
  test(`a press ${answer} that closes one of two orders keeps the walk, its rows and the sold row's Undo, at ${width}`, async ({ page }) => {
    test.slow() // each soft assert waits out its own timeout on a red run
    await setViewport(page, { width, height: 900 })
    const { sold } = await openTwoOrderWalk(page, (body) =>
      answer === 'refused as already sold' && body.undo !== true && body.targets?.[0]?.index === 21 ? { status: 409, code: 'already_sold', message: ALREADY_SOLD } : null,
    )
    if (answer === 'left with no answer') {
      await page.route(/\/orders\/pull$/, async (route) => {
        const body = route.request().postDataJSON() as { targets?: PullTarget[] }
        if (body.targets?.[0]?.index !== 21) return route.fallback()
        sold.add(SKU)
        await route.abort('connectionreset')
      })
    }
    await showPicked(page)
    await sellCard(page, 'Tricksy Tentacles', '5/40')
    await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
    await expect(paneRow(page, '5/40').getByRole('button', { name: /^Undo/ }), 'control: the sale of Tricksy Tentacles has landed').toBeEnabled()

    /* The read for the orders that are left open. A refused press reads the plan for the old orders first. */
    const replanned = page.waitForResponse(
      (response) => response.url().endsWith('/orders/walk-plan') && !(response.request().postDataJSON() as { keys: string[] }).keys.includes(`TCGplayer:${ORDER_NUMBER}`),
    )
    await sellCard(page, 'Volcanion', '3/21')
    if (answer !== 'accepted') await expect(page.locator('.bn-toast', { hasText: answer === 'left with no answer' ? 'did not confirm the sale' : 'Not marked sold' }), 'control: the failure is said').toBeVisible()
    await (await replanned).finished()
    await settleMotion(page)
    await afterPaint(page)

    await expect.soft(walkLines(page).filter({ hasText: 'Volcanion' }), 'the pressed line stays on the walk').toHaveCount(1, { timeout: 2000 })
    await expect.soft(walkLines(page).filter({ hasText: 'Tricksy Tentacles' }), 'the sold line stays on the walk').toHaveCount(1, { timeout: 2000 })
    if (answer !== 'accepted') {
      /* His press filled nothing, so the pane stays where he pressed: no other card's Mark Sold comes under the pointer. */
      await expect.soft(page.locator(CURRENT_PICK).getByRole('heading', { name: 'Volcanion' }), 'the pane shows the same card').toBeVisible({ timeout: 2000 })
      await expect.soft(paneRow(page, '3/21'), 'the pressed row stands').toBeVisible({ timeout: 2000 })
      /* With no answer the sale may not have been written, so the pressed row alone may still offer it. */
      const offers = page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ })
      const elsewhere = answer === 'left with no answer' ? page.locator(`${CURRENT_PICK} [data-copy-key]:not([data-copy-key="3/21"])`).getByRole('button', { name: /^Mark Sold/ }) : offers
      await expect.soft(elsewhere, 'no other Mark Sold comes under the pointer').toHaveCount(0, { timeout: 2000 })
    }

    /* Only the newest sale offers Undo, so after an accepted press it is that press's own. */
    const [soldName, soldKey] = answer === 'accepted' ? (['Volcanion', '3/21'] as const) : (['Tricksy Tentacles', '5/40'] as const)
    await expect(walkLines(page).filter({ hasText: soldName }), 'the sold card can be pressed').toHaveCount(1)
    await page.locator('.orders-walk-press', { hasText: soldName }).click()
    await expect(paneRow(page, soldKey).getByRole('button', { name: /^Undo/ }), 'the sold row and its Undo stand').toBeEnabled()
  })
}

test('the plan read after a sale that closes an order fails, then Try Again answers: the sold row and its Undo stand', async ({ page }) => {
  await openTwoOrderWalk(page)
  let failing = true
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if (!failing) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The plan could not be made.' } }) })
  })
  await showPicked(page)

  const failed = page.waitForResponse(/\/orders\/walk-plan$/)
  await sellCard(page, 'Volcanion', '3/21')
  await (await failed).finished()
  await afterPaint(page)

  const soldRowStands = async (when: string) => {
    await expect(walkLines(page).filter({ hasText: 'Volcanion' }), `${when}: the sold line is on the walk`).toHaveCount(1)
    await page.locator('.orders-walk-press', { hasText: 'Volcanion' }).click()
    await expect(paneRow(page, '3/21').getByRole('button', { name: /^Undo/ }), `${when}: the sold row keeps its Undo`).toBeEnabled()
  }
  await soldRowStands('after the failed read')

  failing = false
  const answered = page.waitForResponse(/\/orders\/walk-plan$/)
  await page.locator('.bn-toast').getByRole('button', { name: 'Try Again' }).click()
  await (await answered).finished()
  await afterPaint(page)
  await soldRowStands('after Try Again')
})

/* ---------------------------------------------------------------- the number to take always shows

   `docs/specs/order-walk-plan.md` §13. 720 is a half-width Chrome window; `setViewport` skips it while
   `PHONE_SPECS_ON` is off. */

const TAKE_WIDTHS = [1440, 820, 720] as const

/** Long names with no digit in them, so a figure beside one is its count of copies. */
const LONG_BUYERS = [
  /* A last word wider than the names column, which has to wrap inside it. */
  'Alexandrina Konstantinopoulos-Vanderbergheton-Featherstonehaugh-Achterberg',
  'Wilhelmina Oyelaran-Castellanos',
  'Maximiliano Vandenberghe',
  'Persephone Achterberg-Nakamura',
  'Theodosius Krishnamurthy',
  'Anastasia Bellweather-Quintero',
  'Cornelius Abernathy-Oduya',
  'Guinevere Szymanowska',
  'Leopoldine Harrington-Mbeki',
  'Evangeline Thistlethwaite',
  'Ferdinand Oluwaseun-Lindqvist',
  'Seraphina Montgomery-Delacroix',
] as const

/** The first `count` of them on one card: the first wants two copies and the second three, the rest one. */
const longWants = (count: number): Wanting[] =>
  LONG_BUYERS.slice(0, count).map((buyer, at) => ({ buyer, number: `ORD-L${at}`, wanted: count > 1 && at < 2 ? at + 2 : 1 }))

/** Every place `text` is drawn under `scope` is drawn whole: inside each ancestor that clips it, and inside the window.
 *  `none` where it is not drawn at all. A hidden node (a width reserve, a closed list) is not a drawing of it. */
const drawn = (page: Page, scope: string, text: string): Promise<'whole' | 'cut' | 'none'> =>
  page.evaluate(
    ({ scope, text }) => {
      let found: 'whole' | 'cut' | 'none' = 'none'
      for (const root of document.querySelectorAll(scope)) {
        /* The words can sit in several text nodes ("Pick " and "4"), so they are found in the joined text. */
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const parts: { node: Node; from: number; to: number }[] = []
        let joined = ''
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const from = joined.length
          joined += node.textContent ?? ''
          parts.push({ node, from, to: joined.length })
        }
        for (let at = joined.indexOf(text); at >= 0; at = joined.indexOf(text, at + 1)) {
          const first = parts.find((part) => at >= part.from && at < part.to)!
          const last = parts.find((part) => at + text.length > part.from && at + text.length <= part.to)!
          const host = first.node.parentElement
          if (host === null || !host.checkVisibility({ visibilityProperty: true })) continue
          host.scrollIntoView({ block: 'nearest' })
          const range = document.createRange()
          range.setStart(first.node, at - first.from)
          range.setEnd(last.node, at + text.length - last.from)
          const boxes = [...range.getClientRects()]
          let whole = boxes.length > 0
          for (const box of boxes) {
            if (box.left < -0.5 || box.right > window.innerWidth + 0.5) whole = false
            for (let up: Element | null = host; up !== null && up !== document.body; up = up.parentElement) {
              if (getComputedStyle(up).overflowX === 'visible') continue
              const clip = up.getBoundingClientRect()
              if (box.left < clip.left - 1 || box.right > clip.right + 1) whole = false
            }
          }
          if (whole) return 'whole'
          found = 'cut'
        }
      }
      return found
    },
    { scope, text },
  )

/** The card pane, and whatever it opens over the page. */
const PANE_AND_OVERLAYS = `${CURRENT_PICK}, [role="dialog"], [role="tooltip"], [role="menu"], [role="listbox"]`

/** Where everything in the pane that stays when the buyers' names open or close stands, against the pane (D313). */
const paneFrame = (page: Page) =>
  page.locator(CURRENT_PICK).evaluate((pane) => {
    const from = pane.getBoundingClientRect()
    return ['.browse-hero-name', '.browse-hero-side', '.orders-pick-chip', '.card-locations-row'].map((selector) => {
      const box = pane.querySelector(selector)?.getBoundingClientRect()
      return box === undefined ? `${selector}: absent` : `${selector}: ${Math.round(box.x - from.x)},${Math.round(box.y - from.y)} ${Math.round(box.width)}x${Math.round(box.height)}`
    })
  })

async function openWanted(page: Page, width: number, world: ReturnType<typeof wanting>, buyers: number): Promise<void> {
  await setViewport(page, { width, height: 900 })
  await open(page, world)
  if (buyers > 1) await startWalking(page)
  await expect(page.locator(`${CURRENT_PICK} .orders-pick-live`), 'the card pane draws the card').toBeVisible()
}

for (const width of TAKE_WIDTHS) {
  for (const buyers of [1, 3, 12]) {
    test(`the number to take shows first and whole, and every buyer can be read with their copies, with ${buyers} buyers at ${width}`, async ({ page }) => {
      test.slow() // each soft assert waits out its own timeout on a red run
      const wants = longWants(buyers)
      const asked = wants.reduce((sum, one) => sum + (one.wanted ?? 1), 0)
      /* Twelve buyers also leave the store two copies short, so the shortage stands beside the number. */
      const short = buyers === 12 ? 2 : 0
      await openWanted(page, width, wanting(wants, asked - short), buyers)

      const chip = `${CURRENT_PICK} .orders-pick-live`
      await expect.soft(page.locator(chip), 'the pane says how many to take').toContainText(`Pick ${asked - short}`)
      await expect.soft.poll(() => drawn(page, chip, `Pick ${asked - short}`), { message: 'the number to take is inside the pane', timeout: 2000 }).toBe('whole')
      if (short > 0) {
        await expect.soft.poll(() => drawn(page, chip, `${short} short`), { message: 'the shortage is inside the pane', timeout: 2000 }).toBe('whole')
      }

      /* FIRST IN ITS LINE: no fact and no name stands to the left of the number on the line it is on. */
      const ahead = await page.locator(CURRENT_PICK).evaluate(
        (pane, names) => {
          const pick = pane.querySelector('.orders-pick-live')!.getBoundingClientRect()
          return [...pane.querySelectorAll('*')]
            .filter((el) => el.closest('.orders-pick-chip') === null && el.checkVisibility({ visibilityProperty: true }))
            .filter((el) => el.matches('.browse-hero-parts > span, .bn-pill') || names.some((name) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').includes(name))))
            .filter((el) => {
              const box = el.getBoundingClientRect()
              return box.width > 0 && box.top < pick.bottom - 2 && box.bottom > pick.top + 2 && box.left < pick.left - 1
            })
            .map((el) => (el.textContent ?? '').trim())
        },
        [...LONG_BUYERS],
      )
      expect.soft(ahead, 'the number to take is first in its line').toEqual([])

      if (buyers === 1) return
      /* Each name drawn under the number, with its count, stays in the names' column and clear of the buyers button. */
      await expect(page.locator(`${CURRENT_PICK} .orders-take-names li`).first(), 'control: the long name is drawn under the number').toContainText(LONG_BUYERS[0])
      const spilled = await page.locator(CURRENT_PICK).evaluate((pane) => {
        const names = pane.querySelector('.orders-take-names')!
        const column = names.getBoundingClientRect()
        const button = pane.querySelector('.orders-take-all')?.getBoundingClientRect()
        return [...names.querySelectorAll('li')]
          .filter((li) => li.checkVisibility({ visibilityProperty: true }))
          .filter((li) => {
            const range = document.createRange()
            range.selectNodeContents(li)
            return [...range.getClientRects()].some(
              (box) =>
                box.left < column.left - 1 ||
                box.right > column.right + 1 ||
                (button !== undefined && button.width > 0 && box.left < button.right - 1 && box.right > button.left + 1 && box.top < button.bottom - 1 && box.bottom > button.top + 1),
            )
          })
          .map((li) => (li.textContent ?? '').trim())
      })
      expect.soft(spilled, 'no name or count runs out of its column or under the buyers button').toEqual([])
      const closed = await paneFrame(page)
      const more = page.locator(CURRENT_PICK).getByRole('button', { name: /\bbuyers?\b/i })
      const opens = (await more.count()) > 0
      /* Opened and closed once before any name is scrolled to, so only the press can move the pane. */
      if (opens) {
        await more.first().click()
        await settleMotion(page)
        expect.soft(await paneFrame(page), 'opening the names moves nothing in the pane').toEqual(closed)
        await page.keyboard.press('Escape')
        await settleMotion(page)
        expect.soft(await paneFrame(page), 'closing the names moves nothing in the pane').toEqual(closed)
        await more.first().click()
        await settleMotion(page)
      }
      for (const one of wants) {
        await expect.soft.poll(() => drawn(page, PANE_AND_OVERLAYS, one.buyer), { message: `${one.buyer} can be read`, timeout: 1000 }).toBe('whole')
        const said = (await page.locator(PANE_AND_OVERLAYS).allTextContents()).join(' | ')
        const count = one.wanted ?? 1
        expect.soft(said, `${one.buyer} is named with ${count} to take`).toMatch(
          new RegExp(`${one.buyer}[^0-9|]{0,16}${count}(?![0-9])|(?<![0-9])${count}[^0-9|]{0,16}${one.buyer}`),
        )
      }
    })
  }
}

test('a card held in two sections says its total once, and each section says how many are there', async ({ page }) => {
  /* One to take in each of two sections, and another card so the walk draws its strip. */
  await openGrouped(page, groupedPlan({ ...ONE_AND_ONE, other: { name: 'Dragonite' } }), 0)
  const rows = page.locator('.orders-walk-press').filter({ hasText: 'Volcanion' }).locator('.orders-walk-pick')
  await expect(rows, 'control: the card has a row in each section').toHaveCount(2)
  await expect(pickChip(page), 'control: the pane says the total').toContainText('Pick 2')
  await expect(pickChip(page), 'control: the pane says how many are at this place').toContainText(/\b1 here\b/i)
  await expect(page.locator(STRIP_CARD).first().locator('.orders-strip-count'), 'control: the strip counts the total').toHaveText('2')
  for (const at of [0, 1]) {
    await expect.soft(rows.nth(at), `section ${at + 1}: its row says how many are there, in the pane's words`).toContainText(/\b1 here\b/i, { timeout: 2000, useInnerText: true })
    await expect.soft(rows.nth(at), `section ${at + 1}: its row counts nothing "of" the total`).not.toContainText(/\bof\s*2\b/i, { timeout: 2000, useInnerText: true })
  }
  /* One row may lead with the total; a second would say it twice. */
  const totals = (await rows.allInnerTexts()).filter((said) => /\bpick\s*2\b/i.test(said))
  expect.soft(totals.length, 'no more than one row says the total').toBeLessThanOrEqual(1)
})

/* THE CHECK NEEDS PROOF. A buyer owed none reads Picked only where the card was picked for them. */
const takeCountOf = (page: Page, buyer: Wanting) =>
  page.locator(`${CURRENT_PICK} .orders-take-names li`).filter({ hasText: buyer.buyer }).locator('.orders-take-n')

/** The orders read with one order's progress rows changed. */
const progressSays = (payload: OrdersPayload, buyer: Wanting, says: Partial<OrderRow['progress'][number]>): OrdersPayload => ({
  ...payload,
  orders: payload.orders.map((one) => (one.number === buyer.number ? { ...one, progress: one.progress.map((row) => ({ ...row, ...says })) } : one)),
})

/** The walk plan once a buyer asks for none of the card: its takes drop them, ask for `wanted`, and drop a sold copy. */
const planWithout = (plan: WalkPlan, buyer: Wanting, wanted: number, soldKey?: string): WalkPlan => ({
  ...plan,
  stops: plan.stops.map((stop) => ({
    ...stop,
    takes: stop.takes.map((take) => ({
      ...take,
      wanted,
      for: take.for.filter((ref) => ref.number !== buyer.number),
      copies: take.copies.filter((copy) => copy.key !== soldKey),
    })),
  })),
})

test('a buyer whose line was closed with Not Shipping while the walk is up reads Not Needed, never Picked', async ({ page }) => {
  const cara: Wanting = { buyer: 'Cara Nguyen', number: 'ORD-C1' }
  const world = wanting([ADA, BEN, cara], 3)
  let closed = false
  let sold = false
  /* The line is closed on another screen. A return reads the plan alone, so the orders read says so only after the next
     write here. A closed line keeps its outstanding count, as the server answers it. */
  const without = () => planWithout(world.plan, BEN, 2)
  const shut = () => progressSays(world.orders, BEN, { closed_at: '2026-08-30T10:00:00+00:00', closed_reason: 'not_shipping' })
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    cards: world.cards,
    plan: () => (sold ? planWithout(without(), ADA, 1, '3/22') : closed ? without() : world.plan),
    orders: () => (sold ? progressSays(shut(), ADA, { recorded: 1, outstanding: 0, copies: [CID_A] }) : world.orders),
    onPull: () => {
      sold = true
    },
  })
  await startWalking(page)
  await expect(takeCountOf(page, BEN), 'control: Ben is owed one before the close').toHaveText('×1')

  closed = true
  await returnRead(page)
  await expect(pickChip(page), 'control: the plan read after the close has two here').toContainText('2 here')
  await expect.soft(takeCountOf(page, BEN), 'the take line says Ben needs none').toHaveText('Not Needed', { timeout: 2000 })
  await page.locator(CURRENT_PICK).getByRole('button', { name: '+1 Buyer' }).click()
  const listed = page.locator('.orders-take-pop li')
  await expect(listed.filter({ hasText: ADA.buyer }).locator('.orders-take-n'), 'control: the open list still owes Ada one').toHaveText('×1')
  await expect.soft(listed.filter({ hasText: BEN.buyer }).locator('.orders-take-n'), 'the open list says Ben needs none').toHaveText('Not Needed', { timeout: 2000 })
  await expect.soft(page.getByRole('img', { name: 'Picked' }), 'no buyer reads Picked: nothing was picked').toHaveCount(0, { timeout: 2000 })
  await page.keyboard.press('Escape')

  /* A sale for Ada reads the orders again, with Ben's line closed. */
  const reread = page.waitForResponse(/\/orders$/)
  await page.locator(`${CURRENT_PICK} [data-copy-key="3/22"]`).getByRole('button', { name: /^Mark Sold/ }).click()
  await (await reread).finished()
  await afterPaint(page)
  await expect(takeCountOf(page, ADA).and(page.getByRole('img', { name: 'Picked' })), 'control: Ada reads Picked').toBeVisible()
  await expect.soft(takeCountOf(page, BEN), 'the orders read says the line is closed: Ben still needs none').toHaveText('Not Needed', { timeout: 2000 })
})

test('a buyer reads Picked once their copy is sold, while the sale is still out and after it lands', async ({ page }) => {
  const world = wanting([ADA, BEN], 2)
  let sold = false
  let land = () => {}
  const out = new Promise<void>((resolve) => {
    land = resolve
  })
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    cards: world.cards,
    plan: () => (sold ? planWithout(world.plan, ADA, 1, '3/22') : world.plan),
    orders: () => (sold ? progressSays(world.orders, ADA, { recorded: 1, outstanding: 0, copies: [CID_A] }) : world.orders),
    onPull: () => {
      sold = true
    },
    holdPull: () => out,
  })
  await startWalking(page)
  await expect(takeCountOf(page, ADA), 'control: Ada is owed one before the sale').toHaveText('×1')

  const copy = page.locator(`${CURRENT_PICK} [data-copy-key="3/22"]`)
  await copy.getByRole('button', { name: /^Mark Sold/ }).click()
  const check = takeCountOf(page, ADA).and(page.getByRole('img', { name: 'Picked' }))
  await expect.soft(check, 'the sale is still out: Ada reads Picked').toBeVisible({ timeout: 2000 })
  await expect.soft(takeCountOf(page, BEN), 'control: Ben is still owed one').toHaveText('×1', { timeout: 2000 })

  const reread = page.waitForResponse(/\/orders$/)
  land()
  await (await reread).finished()
  await expect(copy.getByRole('button', { name: /^Undo/ }), 'control: the sale has landed').toBeEnabled()
  await afterPaint(page)
  await expect(check, 'the orders read lists the copy: Ada still reads Picked').toBeVisible()
  await expect(takeCountOf(page, BEN), 'control: Ben is still owed one after it lands').toHaveText('×1')
})

test('a buyer whose copy was sold on another screen reads Picked after a return, in the take line and the open list', async ({ page }) => {
  const cara: Wanting = { buyer: 'Cara Nguyen', number: 'ORD-C1' }
  const world = wanting([ADA, BEN, cara], 3)
  let sold = false
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    cards: world.cards,
    plan: () => (sold ? planWithout(world.plan, ADA, 2, '3/22') : world.plan),
    orders: () => (sold ? progressSays(world.orders, ADA, { recorded: 1, outstanding: 0, copies: [CID_A] }) : world.orders),
  })
  await startWalking(page)
  await expect(takeCountOf(page, ADA), 'control: Ada is owed one before the sale').toHaveText('×1')

  sold = true
  await returnRead(page)
  await expect(pickChip(page), 'control: the plan read after the sale has two here').toContainText('2 here')
  await expect.soft(takeCountOf(page, ADA).and(page.getByRole('img', { name: 'Picked' })), 'the take line says Ada reads Picked').toBeVisible({ timeout: 2000 })
  await expect.soft(takeCountOf(page, BEN), 'control: Ben is still owed one').toHaveText('×1')
  await page.locator(CURRENT_PICK).getByRole('button', { name: '+1 Buyer' }).click()
  const listed = page.locator('.orders-take-pop li')
  await expect.soft(listed.filter({ hasText: ADA.buyer }).getByRole('img', { name: 'Picked' }), 'the open list says Ada reads Picked').toBeVisible({ timeout: 2000 })
})

/** Every fact on the pane's facts line that is drawn cut: its words do not fit it, or an ancestor clips it. */
const slivers = (page: Page) =>
  page.locator(`${CURRENT_PICK} .browse-hero-sub`).evaluate((line) =>
    [...line.querySelectorAll('.browse-hero-parts > span, .bn-pill-outline')]
      .filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width >= 1)
      .filter((el) => {
        const box = el.getBoundingClientRect()
        if (el.scrollWidth > el.clientWidth + 1) return true
        for (let up = el.parentElement; up !== null && up !== line.parentElement; up = up.parentElement) {
          if (getComputedStyle(up).overflowX === 'visible') continue
          const clip = up.getBoundingClientRect()
          if (box.left < clip.left - 4 || box.right > clip.right + 4) return true
        }
        return false
      })
      .map((el) => `${(el.textContent ?? '').trim()} at ${Math.round(el.getBoundingClientRect().width)}px`),
  )

const LONG_FACTS = { set_name: 'Scarlet & Violet: Prismatic Evolutions', rarity: 'Special Illustration Rare' }

/** The walk on one card with these facts, wanted by `buyers` buyers. */
async function openFacts(page: Page, width: number, buyers: number, facts: { set_name: string; rarity: string }, finish: string): Promise<void> {
  const world = wanting(longWants(buyers), buyers === 1 ? 1 : 5)
  const cards = Object.fromEntries(Object.entries(world.cards).map(([key, card]) => [key, { ...(card as object), ...facts }]))
  const stops = world.plan.stops.map((stop) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, set: facts.set_name, rarity: facts.rarity, finish })) }))
  await openWanted(page, width, { ...world, cards, plan: { ...world.plan, stops } }, buyers)
  await expect(page.locator(`${CURRENT_PICK} .browse-hero-sub`), 'control: the card facts are read').toContainText(facts.rarity)
}

test('control: short card facts at 1440 are drawn whole', async ({ page }) => {
  await openFacts(page, 1440, 1, { set_name: 'Base', rarity: 'Rare' }, 'Foil')
  await expect.poll(() => slivers(page), { message: 'no fact is drawn cut', timeout: 2000 }).toEqual([])
})

for (const width of TAKE_WIDTHS) {
  for (const buyers of [1, 2]) {
    test(`a set, finish or rarity on the card pane shows whole or leaves, with ${buyers} buyers at ${width}`, async ({ page }) => {
      await openFacts(page, width, buyers, LONG_FACTS, 'Reverse Holofoil')
      await expect.poll(() => slivers(page), { message: 'no fact is drawn cut', timeout: 2000 }).toEqual([])
    })
  }
}
