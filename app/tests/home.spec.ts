// Protects: Home's "cannot be filled" figure never counts an order that the feed has already closed.
// Governs: D63, D91, D121, D218
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { card, openScreen, sealEveryTest, stubSignIn, SIGN_IN_PRESS } from './shell'
import { settleFonts } from './fontsReady'
import { NAMED_RUNS, pick, runRow } from './routeFixtures'
import { setViewport } from './phoneSwitch'
import { afterPaint } from './motionSettled'

import type { OrderRow, OrdersPayload, ResolvedLine, ResolvedOrder } from '../src/types'

/* HOME'S "CANNOT BE FILLED" FIGURE, PINNED AGAINST A MIXED LEDGER.
 *
 * `# D121`. `app/src/standing.ts` and `app/src/Home.tsx` both once
 * summed `ResolvedOrder.outstanding` across EVERY row `GET /orders`' `resolution.orders`
 * carried, unconditionally — so an order the feed itself has already closed (Shipped,
 * Delivered, Canceled — `store/orders.py:is_terminal_status`, D63 amended 2026-09-13) still
 * inflated the headline "cannot be found" figure, even though pressing the button Home sends
 * the operator to (`#/orders`) explains, calmly, that a terminal order needs a stand-down and
 * not a search.
 *
 * `server/capture_server.py:do_orders` now excludes a terminal order from `open_keys` before
 * either the wire's per-row `open` field or `resolution.orders` itself is built, so in a real
 * response the two are already the same population. This spec does not trust that invariant
 * blind: it hands the client a `resolution.orders` entry for a row whose own `open` reads
 * `false` — the shape a stale or partially-narrowed response would have — and asserts the
 * client joins by `open` itself rather than assuming the wire pre-filtered it. That is the
 * fix: `standing.ts` and `Home.tsx` now index the open orders by `key` and count a resolved
 * line's `outstanding` only where its own order is in that set.
 *
 * NEITHER FILE MAY READ `status` OR GROW ITS OWN TERMINAL VOCABULARY (D91 — "there is no
 * status vocabulary anywhere in `app/`"). `open` is the one field either module reads.
 */

/* `cards: 4` matches `stubStore`'s own `CARDS` fixture — `#/`'s tone-0 branch ("Nothing yet")
   fires on `status.cards === 0` and would otherwise short-circuit every branch this spec is
   about before `standing()` ever reaches the orders it is given. */
sealEveryTest({ store: true, cards: 4 })

const OPEN_KEY = 'TCGplayer:OPEN-0001'
const TERMINAL_KEY = 'TCGplayer:SHIPPED-0002'

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
}

/** `/status` for four identified cards with `review` of them waiting and `parked` of them set aside. */
const statusWith = (review: number, parked = 0) => ({
  captures_root: 'captures',
  store: 'inventory/store.sqlite',
  store_exists: true,
  cards: 4,
  states: { identified: 4 },
  queues: { review, parked },
  next_index: {},
})

function orderRow(over: Partial<OrderRow>): OrderRow {
  const base: OrderRow = {
    key: OPEN_KEY,
    source: 'TCGplayer',
    number: 'OPEN-0001',
    placed_at: '2026-09-01T10:00:00+00:00',
    status: 'Ready to ship',
    first_seen: '2026-09-01T10:05:00+00:00',
    changed_at: null,
    buyer: 'Ada Lovelace',
    wanted: 2,
    recorded: 0,
    open: true,
    terminal: false,
    lines: [],
    progress: [],
  }
  return { ...base, ...over }
}

function resolvedLine(sku: string, outstanding: number): ResolvedLine {
  return {
    order: '',
    order_key: '',
    sku,
    reason: outstanding > 0 ? 'no_copies_on_hand' : 'resolved',
    wanted: outstanding,
    owed: outstanding,
    fulfilled: 0,
    outstanding,
    on_hand: 0,
    sold: 0,
    retired: 0,
    pooled: 0,
    line: {
      sku,
      quantity: outstanding,
      name: 'Volcanion',
      number: '025',
      printing: 'Normal',
      condition: 'Near Mint',
      rarity: 'Rare',
      unit_price: '1.24',
      kind: 'single',
    },
    picks: [],
  }
}

/** One genuinely open order short 2 copies, and one order the feed has already reported
 *  Shipped — `open: false` — short 5. A response that had not narrowed `resolution.orders`
 *  to the open set would still carry both entries; this fixture hands the client exactly
 *  that shape and lets the CLIENT's own `open` join decide what counts. */
function mixedLedger(): OrdersPayload {
  const open = orderRow({ key: OPEN_KEY, number: 'OPEN-0001', status: 'Ready to ship', open: true, wanted: 2, recorded: 0 })
  const terminal = orderRow({
    key: TERMINAL_KEY,
    number: 'SHIPPED-0002',
    status: 'Shipped - Delivered',
    open: false,
    wanted: 5,
    recorded: 0,
  })
  const resolved: ResolvedOrder[] = [
    { key: OPEN_KEY, number: 'OPEN-0001', complete: false, outstanding: 2, lines: [resolvedLine('9191001', 2)] },
    { key: TERMINAL_KEY, number: 'SHIPPED-0002', complete: false, outstanding: 5, lines: [resolvedLine('9191002', 5)] },
  ]
  return {
    summary: '2 orders',
    orders: [open, terminal],
    resolution: {
      orders: resolved,
      counts: { resolved: 0, short: 0, no_copies_on_hand: 2, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
}

test('a terminal order never inflates the "cannot be filled" figure, and the count is the open orders alone', async ({
  page,
}) => {
  await page.route(/\/orders$/, (route) => json(route, mixedLedger()))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const standing = page.locator('.home-standing')
  await expect(standing).toHaveAttribute('data-tone', 'danger')
  const text = (await standing.locator('.home-standing-say').innerText()).replace(/\s+/g, ' ')

  // The genuine shortfall alone: 2 copies, 1 order. Never 7 copies — the terminal
  // order's 5 must never reach this sentence. (UX-051/TXT-26: one word, "missing", once.)
  expect(text).toMatch(/\b2 unfilled across\b/)
  expect(text).not.toMatch(/\b7 copies\b/)
  expect(text).toMatch(/\b1 order\b/)
  expect(text).not.toMatch(/\b2 orders\b/)
})

test('the Orders stage tile on Home carries the same figure, joined by `open` and not by trust', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, mixedLedger()))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const ordersTile = page.locator('a.home-stage[href="#/orders"]')
  await expect(ordersTile).toBeVisible()
  // The tile loads `/orders` itself, on its own timer (D121 — every panel loads on its own),
  // so this waits for the resolved note rather than reading whatever text painted first.
  // "missing", the same word the standing line now uses (UX-051).
  await expect(ordersTile).toContainText('2 unfilled')
  const text = (await ordersTile.innerText()).replace(/\s+/g, ' ')
  expect(text).not.toContain('7 unfilled')
})

/* UX-077, AMENDED AT THE PR 2 INTEGRATION (the owner's option c): the "Cannot be filled" press
 * opens Orders on the "Show" facet "Missing a copy" (`#/orders?show=missing`), every buyer who
 * owes a copy the store cannot find, whatever that buyer's state. Two ledgers: a buyer who is
 * only short, and `mixedLedger`, whose no-copies line leaves its buyer at "Needs a look". Both
 * land on a list that is not empty. */
const EMPTY_PLAN = {
  cost: 'sections',
  stops: [],
  shortfall: [],
  counts: { stops: 0, boxes: 0, copies: 0, sections_considered: 0, sections_candidate: 0, exact: true, solve_ms: 0 },
}

/** `mixedLedger` with one copy of the open line already pulled for this order, so its line
 *  reads short (`lineReason`, UX-196) and the buyer's worst state is Short. */
function shortLedger(): OrdersPayload {
  const ledger = mixedLedger()
  const progress: OrderRow['progress'] = [
    { sku: '9191001', wanted: 3, recorded: 1, outstanding: 2, over: 0, copies: ['1:1'], by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null, at: null },
  ]
  return {
    ...ledger,
    orders: ledger.orders.map((row) => (row.key === OPEN_KEY ? { ...row, wanted: 3, recorded: 1, progress } : row)),
  }
}

for (const [label, ledger, facet] of [
  ['a buyer who is only short', shortLedger, 'flagged&show=noneleft&show=short'],
  ['a buyer whose missing copy leaves it at Needs a look', mixedLedger, 'flagged&show=noneleft&show=short'],
] as const) {
  test(`the "Cannot be filled" press opens a non-empty Orders list on show=${facet}: ${label}`, async ({ page }) => {
    await page.route(/\/orders$/, (route) => json(route, ledger()))
    await page.route(/\/orders\/walk-plan$/, (route) => json(route, EMPTY_PLAN))
    await page.goto('/#/')
    await expect(page.locator('main.home')).toBeVisible()

    const standingRow = page.locator('a.home-standing-row')
    await expect(standingRow).toContainText('Unfillable')
    await expect(standingRow).toHaveAttribute('href', `#/orders?show=${facet}`)
    await standingRow.click()

    await expect(page).toHaveURL(new RegExp(`#/orders\\?show=${facet}`))
    const rows = page.locator('main.orders .orders-index-row')
    await expect(rows.first()).toBeVisible()
    await expect(rows.first()).toContainText('Ada Lovelace')
  })
}

/* F2, THE OWNER'S STORE IN MINIATURE (PR 2 integration review). Home said "135 copies missing
 * across 71 orders" and opened `show=short`, which held 6 buyers and 10 of those copies. The
 * other 125 sat under "Needs a look", and only 57 open orders missed a copy at all. This ledger
 * has the same split: Ada's two orders miss 5 copies with none recorded ("Needs a look"), Bob's
 * order misses 1 with one copy already pulled ("Short"), and Cy's open order misses nothing.
 * Home counts only the 3 orders that miss a copy, and the "Missing a copy" list adds up to it. */
function lookHeavyLedger(): OrdersPayload {
  const ada1 = orderRow({ key: 'TCGplayer:ADA-1', number: 'ADA-1', buyer: 'Ada Lovelace', wanted: 3, recorded: 0 })
  const ada2 = orderRow({ key: 'TCGplayer:ADA-2', number: 'ADA-2', buyer: 'Ada Lovelace', wanted: 2, recorded: 0 })
  const bobProgress: OrderRow['progress'] = [
    { sku: '9191005', wanted: 2, recorded: 1, outstanding: 1, over: 0, copies: ['1:1'], by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null, at: null },
  ]
  const bob = orderRow({ key: 'TCGplayer:BOB-1', number: 'BOB-1', buyer: 'Bob Babbage', wanted: 2, recorded: 1, progress: bobProgress })
  const cy = orderRow({ key: 'TCGplayer:CY-1', number: 'CY-1', buyer: 'Cy Hopper', wanted: 1, recorded: 0 })
  const resolved: ResolvedOrder[] = [
    { key: 'TCGplayer:ADA-1', number: 'ADA-1', complete: false, outstanding: 3, lines: [resolvedLine('9191003', 3)] },
    { key: 'TCGplayer:ADA-2', number: 'ADA-2', complete: false, outstanding: 2, lines: [resolvedLine('9191004', 2)] },
    { key: 'TCGplayer:BOB-1', number: 'BOB-1', complete: false, outstanding: 1, lines: [resolvedLine('9191005', 1)] },
    { key: 'TCGplayer:CY-1', number: 'CY-1', complete: true, outstanding: 0, lines: [resolvedLine('9191006', 0)] },
  ]
  return {
    summary: '4 orders',
    orders: [ada1, ada2, bob, cy],
    resolution: {
      orders: resolved,
      counts: { resolved: 1, short: 0, no_copies_on_hand: 3, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
}

test('"Cannot be filled" counts only the orders that miss a copy, and the list it opens adds up to it exactly', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, lookHeavyLedger()))
  await page.route(/\/orders\/walk-plan$/, (route) => json(route, EMPTY_PLAN))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const standingRow = page.locator('a.home-standing-row')
  await expect(standingRow).toContainText('Unfillable')
  const said = (await standingRow.innerText()).replace(/\s+/g, ' ')
  expect(said).toContain('6 unfilled across 3 orders')
  await expect(standingRow).toHaveAttribute('href', '#/orders?show=flagged&show=noneleft&show=short')
  await standingRow.click()

  /* FULL EQUALITY (the owner's option c): the "Missing a copy" list holds every buyer Home
     counted and nobody else, across both states. Ada is "Needs a look" and Bob is "Short", and
     Cy, whose open order misses nothing, is not listed. Each row says its own missing copies
     and orders, and they sum to Home's sentence. */
  const rows = page.locator('main.orders .orders-index-row')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('main.orders')).not.toContainText('Cy Hopper')
  const figures = await page.locator('main.orders .orders-index-figure').allInnerTexts()
  const sums = figures.reduce(
    (acc, text) => {
      const m = /(\d+) unfilled in (\d+) orders?/.exec(text.replace(/\s+/g, ' '))
      expect(m, `a row's figure: "${text}"`).not.toBeNull()
      return { copies: acc.copies + Number(m![1]), orders: acc.orders + Number(m![2]) }
    },
    { copies: 0, orders: 0 },
  )
  expect(sums).toEqual({ copies: 6, orders: 3 })
})

/* D218: NO ROUTE TYPES A MIDDLE DOT OR BULLET. `stubStore`'s two boxes carry real
 * `on_hand`/`sold` figures (box 2: 3 on hand, 1 sold), which is what actually puts
 * `.home-box-meta` on screen with something to join — an empty-boxes fixture would let this
 * pass over a screen with nothing rendered at all. */
test('no dot is typed on the box list or the hero deck (D218)', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const meta = page.locator('.home-box-meta').first()
  await expect(meta).toContainText('on hand')
  await expect(meta).not.toContainText('stored')
  await expect(page.locator('.home-box-bar').first()).toHaveAttribute('title', /^\d+% on hand$/)
  const typedDot = /[·•]/
  await expect(page.locator('.bn-view')).not.toContainText(typedDot)
})

/* A match that is out changes the Pricing count, so the tile draws no count: never 0, never "nothing to price". */
async function expectTileMatching(page: Page) {
  const tile = page.locator('a.home-stage[href="#/pricing"]')
  await expect(tile.locator('.home-stage-note'), 'the Pricing tile does not say a match is out').toHaveText('matching cards…')
  await expect(tile.locator('.home-stage-figure'), 'the Pricing tile draws a count while a match is out').toHaveText('—')
}

/* THE OWNER'S Q4 RULING, ON A VISIT TO HOME: a reading that finished while the app was closed is
 * matched here, by itself, and the spine reads the runs again once the match has answered. A
 * run whose match already stopped is NOT asked again: only its own door does that. */
for (const asker of ['#/', '#/runs']) {
  test(`a visit to Home matches a finished reading, and asks nothing over a match that stopped (asked on ${asker})`, async ({ page }) => {
    const posted: unknown[] = []
    const reads = { runs: 0, worklist: 0, book: 0 }
    let matched = false
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/status$/, (route) => json(route, statusWith(matched ? 3 : 0)))
    await page.route(/\/pipeline\/pricing(\?|$)/, (route) => {
      reads.worklist += 1
      return route.fallback()
    })
    await page.route(
      (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
      (route) => {
        reads.book += 1
        return route.fallback()
      },
    )
    await page.route(/\/pipeline\/runs$/, (route) => {
      reads.runs += 1
      return json(route, {
        runs: [
          runRow(matched ? { phase: 'emit', joined: true } : {}),
          runRow({
            run: '2026-09-10-box9-01',
            match_problem: { code: 'export_needs_set_hint', message: 'Every card has to name its set.', step: 'fetch' },
          }),
        ],
      })
    })
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
      posted.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
      await held
      matched = true
      return json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit' }) })
    })
    await page.goto(`/${asker}`)
    await expect.poll(() => posted.length).toBe(1)
    /* The first visit: the match is out before the worklist was ever read. */
    if (asker === '#/') await expectTileMatching(page)
    /* Home mounts again while the match is out, so it did not ask this one itself. */
    if (asker === '#/') {
      await expect(page.locator('main.home')).toBeVisible()
      await page.evaluate(() => (window.location.hash = '#/runs'))
      await expect(page.locator('main.home')).toHaveCount(0)
    }
    await page.evaluate(() => (window.location.hash = '#/'))
    const line = page.locator('.home-standing-say')
    await expect(line, 'a match is out and Home does not say so').toContainText('matching cards')
    await expect(line).not.toContainText('Clear')
    const before = { ...reads }
    release()
    await expect(line, 'the match ended and Home did not read the status again').toContainText('3 cards are waiting in Review')
    for (const which of ['runs', 'worklist', 'book'] as const) {
      await expect.poll(() => reads[which], `the match ended and Home did not read ${which} again`).toBeGreaterThan(before[which])
    }
    expect(posted, 'one ask, and none over the stopped run').toEqual([{ path: `/pipeline/runs/${runRow().run}/match`, body: {} }])
  })
}

/* A read run with no match is counted by no queue, so it may never read as Clear. */
const STOPPED = { match_problem: { code: 'export_needs_set_hint', message: 'Every card has to name its set.', step: 'fetch' } }
for (const [what, runs, want] of [
  ['with no match', [STOPPED], /1 run could not be matched to TCGplayer\./],
  ['with no match beside one that is reading', [STOPPED, { run: '2026-09-10-box9-01', live: true, pid: 1, collected: false }], /identifying/],
  ['that is matched', [{ phase: 'emit', joined: true }], /Clear/],
] as const) {
  test(`an empty store with a run ${what} says so on the standing line`, async ({ page }) => {
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/status$/, (route) => json(route, statusWith(0)))
    await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: runs.map((run) => runRow(run)) }))
    await page.goto('/#/')
    const line = page.locator('.home-standing-say')
    await expect(line).toContainText(want)
    const behind = page.locator('.home-standing-behind')
    if (what === 'with no match') {
      await expect(line).not.toContainText('Clear')
      await expect(page.locator('a.home-standing-row')).toHaveAttribute('href', `#/runs?run=${runRow().run}`)
      await expect(behind, 'the line does not say where the reason is').toContainText('Open the run to see why.')
    }
    if (what === 'with no match beside one that is reading') {
      await expect(behind, 'the stopped run is not named').toContainText('1 run could not be matched to TCGplayer.')
      await expect(behind, 'the line says nothing waits beside a run that stopped').not.toContainText('Nothing is waiting on you.')
    }
  })
}

/** The lines behind the standing line that run past their own box, where an ellipsis hides them and a thumb cannot
 *  reach the hover title. */
const cutLines = (page: Page) =>
  page.locator('.home-standing-behind-lab').evaluateAll((labels) =>
    labels
      .filter((label) => {
        const box = label.closest('p')!.getBoundingClientRect()
        return [...label.getClientRects()].some((r) => r.right > box.right + 1 || r.bottom > box.bottom + 1)
      })
      .map((label) => label.textContent),
  )

/* A run whose match stopped may never be matched, so it may not hold the one line for good. */
test('a stopped match does not hide cards waiting to be identified behind a line with nothing to do', async ({ page }) => {
  const run = { match_problem: { code: 'export_needs_set_hint', message: 'Every card has to name its set.', step: 'fetch' } }
  await page.route(/\/orders$/, (route) => json(route, emptyOrders))
  await page.route(/\/status$/, (route) => json(route, { ...statusWith(0), states: { identified: 1, captured: 3 } }))
  await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: [runRow(run)] }))
  /* The typed prices are refused too, so the line behind holds that note as well as the stopped run. */
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) => route.fulfill(REFUSED),
  )
  await page.goto('/#/')
  await expect(page.locator('.home-standing-say'), 'the line is not drawn').toContainText(/\w/)
  await expect(page.locator('.home-standing'), 'the line names no press for the stopped run and gives the line to nothing else').toContainText(
    /photographed and not identified|try again|open (it|the run|that run)|press/i,
  )
  const behind = page.locator('.home-standing-behind')
  await expect(behind, 'the failed read of the typed prices is not said').toContainText(/typed prices could not be read/i)
  await expect(behind, 'the stopped run is not named').toContainText('1 run could not be matched to TCGplayer.')
  for (const width of [820, 1440]) {
    await setViewport(page, { width, height: 1000 })
    await expect.poll(() => cutLines(page), { message: `at ${width} wide a line behind the standing line is cut` }).toEqual([])
  }
})

test('Try Again on the typed-prices line stays, busy, while it reads', async ({ page }) => {
  let asked = 0
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, (route) => json(route, emptyOrders))
  await page.route(/\/status$/, (route) => json(route, statusWith(0)))
  await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: [] }))
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    async (route) => {
      asked += 1
      if (asked === 1) return route.fulfill(REFUSED)
      await held
      return route.fallback()
    },
  )
  await page.goto('/#/')
  const line = page.locator('.home-standing-say')
  await expect(line).toContainText('your typed prices could not be read')
  const retry = page.locator('.home-standing').getByRole('button', { name: 'Try Again' })
  await retry.click()
  await expect.poll(() => asked).toBe(2)
  await expect(retry, 'the press left no busy button while its read is out').toHaveAttribute('aria-busy', 'true')
  await expect(line).toContainText('your typed prices could not be read')
  await expect(line).not.toContainText('still loading')
  release()
  await expect(line).toContainText('Clear')
})

/* UX-139's anti-pattern reaches the Review tile too: a bare figure with no note reads as an
 * unlabelled number, the same defect the box row's trailing count had. The common case —
 * cards waiting in Review, none parked — must say so, in the standing line's own word. */
test('the Review tile says "waiting", never a bare figure, when the queue is not empty and nothing is parked', async ({
  page,
}) => {
  await page.route(/\/status$/, (route) =>
    json(route, {
      captures_root: 'captures',
      store: 'inventory/store.sqlite',
      store_exists: true,
      cards: 4,
      states: {},
      queues: { review: 9, parked: 0 },
      next_index: {},
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const reviewTile = page.locator('a.home-stage[href="#/review"]')
  await expect(reviewTile).toBeVisible()
  await expect(reviewTile).toContainText('waiting')
  const note = page.locator('a.home-stage[href="#/review"] .home-stage-note')
  await expect(note).not.toHaveText('')
})

/* THE REVIEWER'S MIXED STORE (the delta review, R4 F1): one run, two priced cards and one with
 * no market price. The owner's Q3 ruling sends the two and keeps the third on the list, so
 * Home says "send 2", names the price apart, and never says the run cannot be sent. The count
 * is Pricing's own bar rule, per SKU, never per run. */
function mixedSku(sku: string, bucket: string, add: number, group: 'at_rule' | 'needs_you' = 'at_rule') {
  return {
    sku,
    /* The route names a group on every new copy (`worklist.new_copy_groups`); one under Needs You waits for a tick on Pricing. */
    group,
    game: 'pokemon',
    name: `Card ${sku}`,
    bucket,
    add_to_quantity: add,
    at_cap: false,
    in: [{ run: runRow().run }],
    claimed_add: add,
    over_cap: false,
    row: {},
    snap: { market: bucket === 'no_market_data' ? null : '2.00', direct_low: null, low: null, low_with_shipping: null, now: null },
  }
}

/** One run: two priced copies, four copies that wait for a tick, and one card with no market price. */
function mixedWorklist() {
  return {
    runs: [],
    roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['1 card with no market price needs a price', 'never emitted'], owed: [{ code: 'needs_price', count: 1 }, { code: 'never_emitted', count: null }], open: true, unsent: 7 }],
    skus: [mixedSku('7001', 'listable', 1), mixedSku('7002', 'listable', 1), mixedSku('7003', 'no_market_data', 1), mixedSku('7004', 'listable', 4, 'needs_you')],
    written_at: {},
    skipped: [],
    asked: [],
    threshold: '0.49',
    floor: '0.49',
  }
}

test('a mixed run: Home sends the priced copies and names the unpriced card apart', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) => json(route, mixedWorklist()))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  const say = page.locator('.home-standing .home-standing-say')
  await expect(say).toContainText('send 2 copies to TCGplayer')
  /* THE 4 COPIES THAT WAIT FOR A TICK ARE NOT READY, AND THEY ARE NAMED APART. */
  await expect(page.locator('.home-standing-behind-lab').filter({ hasText: 'tick' }), 'the waiting copies are named').toHaveText('4 copies wait for a tick')
  await expect(page.locator('.home-standing')).toContainText('1 card needs a price')
  await expect(page.locator('.home-standing')).not.toContainText('before it can be sent')
  await expect(page.locator('.home-standing')).not.toContainText('before they can be sent')
  /* THE PRICING TILE COUNTS THE SAME COPIES (the screenshot review, R4): it summed every run's
     unsent copies, the unpriced and the held ones too. It reads the bar's rule now. */
  const tile = page.locator('a.home-stage[href="#/pricing"]')
  await expect(tile).toContainText('to price, 2 ready')
  await expect(tile).not.toContainText('3 ready')
  await expect(tile).not.toContainText('3 copies')
  /* A run list that answered empty is not an unread one. */
  await expect(page.locator('.home-standing'), 'an empty run list is said as unread').not.toContainText(/run list/i)
  await expect(page.locator('.home-standing').getByRole('button', { name: 'Try Again' })).toHaveCount(0)
})

test('every card needs a price: Home says price it, and counts no copy as ready', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['1 card with no market price needs a price', 'never emitted'], owed: [{ code: 'needs_price', count: 1 }, { code: 'never_emitted', count: null }], open: true, unsent: 1 }],
      skus: [mixedSku('7003', 'no_market_data', 1)],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  const say = page.locator('.home-standing .home-standing-say')
  await expect(say).toContainText('price 1 card')
  await expect(say).not.toContainText('send')
  await expect(page.locator('.home-standing')).not.toContainText('before it can be sent')
})

/** One Needs You row of 4 copies, on a card TCGplayer lists, with what the server keeps of its tick. */
async function openOneWaiting(page: Page, ticked: boolean | null): Promise<void> {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 4 }],
      skus: [mixedSku('7004', 'listable', 4, 'needs_you')],
      live: [{ sku: '7004', group: 'needs_you', asking: '1.00', price: '2.00', source: 'Suggested', ticked }],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
}

for (const [kept, what] of [
  [null, 'every copy waits for a tick'],
  [false, 'the kept tick is off'],
] as const) {
  test(`${what}: Home names them, and never calls them ready or the store clear`, async ({ page }) => {
    await openOneWaiting(page, kept)
    const standing = page.locator('.home-standing')
    await expect(standing).toContainText(/\b4\b[^.]*\b(tick|waits?|waiting)\b/i)
    await expect(standing).not.toContainText(/send 4|\bclear\b/i)
    await expect(page.locator('a.home-stage[href="#/pricing"]')).not.toContainText('ready')
  })
}

/* A TICK THE SERVER KEEPS ON THE LISTING'S SUGGESTION IS THE TICK PRICING SHOWS, so its copies go with the next send. */
test('a kept tick on a Needs You card: Home counts its copies as ready, and none as waiting', async ({ page }) => {
  await openOneWaiting(page, true)
  await expect(page.locator('.home-standing .home-standing-say')).toContainText('send 4 copies to TCGplayer')
  await expect(page.locator('.home-standing'), 'no copy waits').not.toContainText(/waits? for a tick/i)
  await expect(page.locator('a.home-stage[href="#/pricing"]')).toContainText('4 ready')
})

/* THE OWNER'S RULING ("Screen shows $5.16"): a typed price on the `price` channel is
 * what the send lists at, even after the card's market went blank. So Home counts that copy as
 * ready and names no card that needs a price. The server's roster already agrees: it owes only
 * the first send. */
test('a typed price on a card whose market went blank counts as ready on Home', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 4 }],
      skus: [mixedSku('7001', 'listable', 1), mixedSku('7002', 'listable', 1), mixedSku('7003', 'no_market_data', 1), mixedSku('7004', 'listable', 1, 'needs_you')],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) =>
      route.request().method() === 'GET'
        ? json(route, { corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: { '7003': { value: '5.16' }, '7004': { value: '30.00' } } }, path: '/tmp/prices.json', revision: 'rev-1' })
        : route.fallback(),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  await expect(page.locator('.home-standing .home-standing-say')).toContainText('send 4 copies to TCGplayer')
  await expect(page.locator('.home-standing')).not.toContainText('needs a price')
})

/* A ROW THE RULE CANNOT PRICE (a rule on TCG Low, and no Low) has a market price and no `rule_price`, and the server files it under
 * Needs You (`worklist.new_copy_groups`). It stays behind a send, and no tick changes that. So Home calls its copies neither ready nor
 * waiting for a tick. */
test('a card the rule cannot price: Home counts its copies as neither ready nor waiting for a tick', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 3 }],
      skus: [
        { ...mixedSku('7001', 'listable', 1), rule_price: '1.50' },
        { ...mixedSku('7005', 'listable', 2, 'needs_you'), rule_price: null, snap: { market: '10.00', direct_low: null, low: null, low_with_shipping: null, now: null } },
      ],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) =>
      route.request().method() === 'GET'
        ? json(route, { corpus: { version: 1, policy: { rule: 'markup:15', basis: 'low', sub_threshold: { flat: '0.49' } }, skus: {} }, path: '/tmp/prices.json', revision: 'rev-1' })
        : route.fallback(),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  await expect(page.locator('.home-standing .home-standing-say'), 'only the priced copy goes').toContainText('send 1 copy to TCGplayer')
  await expect(page.locator('.home-standing'), 'no tick would send the other').not.toContainText(/waits? for a tick/i)
  await expect(page.locator('a.home-stage[href="#/pricing"]')).not.toContainText('3 ready')
})

/* A HELD ROW OWES NOTHING AND SENDS NOTHING (`standing.ts:rowShare`). A hold sits on the
 * `price` channel on every row, one with a market price and one without, because `join` reads
 * it there first. So Home counts only the one unheld copy as ready and names no card that needs
 * a price. */
test('a held card, with or without a market price, is neither ready nor owed on Home', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 3 }],
      skus: [mixedSku('7001', 'listable', 1), mixedSku('7002', 'listable', 1), mixedSku('7003', 'no_market_data', 1)],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) =>
      route.request().method() === 'GET'
        ? json(route, { corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: { '7002': { value: { withheld: 'bullish' } }, '7003': { value: { withheld: 'bullish' } } } }, path: '/tmp/prices.json', revision: 'rev-1' })
        : route.fallback(),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  await expect(page.locator('.home-standing .home-standing-say')).toContainText('send 1 copy to TCGplayer')
  await expect(page.locator('.home-standing')).not.toContainText('needs a price')
})

/* THE SCREEN READS THE CODE, NEVER THE SENTENCE (the coordinator's ruling on R4): the server's
 * words for a price owed may change, and Home must not change with them. The code stays
 * `needs_price`, so the line still sends the priced copies and blames no cut-off. */
test('a reworded owed sentence changes nothing on Home while its code stays', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: ['one card still lacks a market price', 'not written yet'], owed: [{ code: 'needs_price', count: 1 }, { code: 'never_emitted', count: null }], open: true, unsent: 3 }],
      skus: [mixedSku('7001', 'listable', 1), mixedSku('7002', 'listable', 1), mixedSku('7003', 'no_market_data', 1)],
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  await expect(page.locator('.home-standing .home-standing-say')).toContainText('send 2 copies to TCGplayer')
  await expect(page.locator('.home-standing')).toContainText('1 card needs a price')
  await expect(page.locator('.home-standing')).not.toContainText('cut-off')
})

/* ux-wave1 B10. The Pricing tile's headline and its subline must name the same number. A run with
   nothing owing a price and five copies ready reads "0" over "5 ready" today. The case reads the
   count the subline names and asks the headline to match it. */
test('ux-wave1: the Pricing tile headline is the count its subline names', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [{ ...runRow({ joined: true, phase: 'emit' }), owes: [], owed: [], open: true, unsent: 5 }],
      skus: ['7001', '7002', '7003', '7004', '7005'].map((sku) => mixedSku(sku, 'listable', 1)),
      written_at: {},
      skipped: [],
      asked: [],
      threshold: '0.49',
      floor: '0.49',
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  const tile = page.locator('a.home-stage[href="#/pricing"]')
  await expect(tile).toBeVisible()
  /* The note reads "reading the worklist" until the worklist lands, so wait for it to settle. */
  await expect.poll(() => tile.locator('.home-stage-note').innerText(), { message: 'the Pricing note settles' }).not.toMatch(/reading the worklist/)
  const note = await tile.locator('.home-stage-note').innerText()
  const named = /(\d[\d,]*)\s+ready/.exec(note)
  expect(named, `the Pricing tile names a count of ready copies (note reads "${note}")`).not.toBeNull()
  await expect(tile.locator('.home-stage-figure'), 'the headline matches the count the subline names').toHaveText(named?.[1] ?? '')
})

/* ux-wave1 R3. Each run row on Home names the date and the clock time the run was last touched and the
   quantity it holds. The date and the time come from the app's own formatters, so the case does not
   hard-code a zone. The quantity is read as a number followed by "Cards".

   THE WIRE FIELDS (server/pipeline_routes.py:_summary). A joined run's count is `counts.cards_in`, which
   only `cli/cmd_join.py:record_join` writes. Before the join `counts` is empty, and the only card count
   a run carries is `scope.cards`, which identify writes (null for a whole-box run). The two cases below
   use those fields and no others. */
test('ux-wave1: each Home run row shows a date, a time and a quantity', async ({ page }) => {
  const at = '2026-09-18T14:05:00Z'
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/runs$/, (route) =>
    json(route, {
      runs: [
        runRow({
          updated_at: at,
          created_at: at,
          joined: true,
          phase: 'emit',
          counts: { cards_in: 12, skus: 9, queued_main: 3, queued_parked: 0, no_market_data: 0, sub_threshold: 0 },
          scope: { box: 9, whole_box: true, cards: null },
        }),
        /* A run that keeps its answers: 15 saved, one with no answer, and the last match took 12. */
        runRow({
          run: '2026-09-18-box9-02',
          updated_at: at,
          /* Made in the minute of the first run: the rows say two counts, so neither says its seconds. */
          created_at: at,
          joined: true,
          phase: 'emit',
          counts: { cards_in: 12, skus: 9, queued_main: 3, queued_parked: 0, no_market_data: 0, sub_threshold: 0 },
          answered: 15,
          no_answer: ['9/14'],
        }),
        /* A run over no single box, whose cards stand in two boxes now. */
        /* `box_names` is INTERFACE ASSUMED (see `routeFixtures.ts:NAMED_RUNS`). */
        runRow({ run: '2026-09-18-two-boxes-01', updated_at: at, created_at: at, box: null, scope: null, boxes: 2, box_names: ['WB1 R2', 'WB2 R1'] }),
      ],
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  await expect(
    page.locator('a.home-run[title="2026-09-18-two-boxes-01"] .home-run-box'),
    'a run over two boxes is titled by its first box and how many more',
  ).toHaveText('WB1 R2 and 1 More Box')
  const row = page.locator('a.home-run').first()
  await expect(row, 'Home draws the run row').toBeVisible()
  await expect(row.locator('.bn-pill'), 'the pill says what the last match did, as a closed row of Past Runs does').toHaveText('3 sent to Review')
  const text = await row.innerText()
  /* The browser runs in America/Chicago (playwright.config.ts), so 14:05 UTC on Sep 18 reads 9:05 AM on Sep 18.
     The expected words are literal: a formatter in this process would follow the machine's zone, not the page's. */
  expect(text, 'the row names the date').toContain('Sep 18, 2026')
  expect.soft(text, 'the row says seconds beside a run it does not read alike').toContain('9:05 AM')
  expect(text, 'the row names the quantity the run holds (counts.cards_in)').toMatch(/\b12\s+Cards\b/)
  await expect(
    page.locator('a.home-run[title="2026-09-18-box9-02"]'),
    'a run that keeps its answers says the cards it read, as its own page does',
  ).toContainText(/\b14\s+Cards\b/)
})

/* Home names each kind of run as Past Runs does (`run-panel.spec.ts`, over the same rows). */
test('each Home run row names its run as Past Runs does', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: NAMED_RUNS.map((kind) => kind.row) }))
  await page.goto('/#/')
  await expect(page.locator('.home-run')).toHaveCount(NAMED_RUNS.length)
  for (const kind of NAMED_RUNS) {
    const row = page.locator(`a.home-run[title="${kind.row.run}"]`)
    await expect.soft(row.locator('.home-run-box'), `Home names the run ${kind.kind} another way`).toHaveText(kind.name)
    await expect.soft(row, `Home says words it must not of the run ${kind.kind}`).not.toContainText(/[Ff]ree [Rr]eader|\(deleted\)/)
  }
})

/* ux-wave1 R3, before the join. A run not yet joined has no `counts`, so its card count is the one
   identify wrote into `scope.cards` (a run over a chosen set of cards, not a whole box). Its row still
   shows that count. */
test('ux-wave1: an unjoined Home run row still shows its card count from scope.cards', async ({ page }) => {
  const at = '2026-09-18T14:05:00Z'
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/runs$/, (route) =>
    json(route, {
      runs: [runRow({ updated_at: at, created_at: at, joined: false, counts: {}, scope: { box: 9, whole_box: false, cards: 7 } })],
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  const row = page.locator('a.home-run').first()
  await expect(row, 'Home draws the unjoined run row').toBeVisible()
  expect(await row.innerText(), 'the unjoined row shows scope.cards').toMatch(/\b7\s+Cards\b/)
})

/* ux-wave1 R3b (owner ruling). A whole-box run that has not been joined shows how many of its cards were
   photographed. THE SERVER DOES NOT SEND THAT COUNT TODAY. `_summary` (server/pipeline_routes.py) sends
   `counts` (empty before the join), `scope` (`cards` is null for a whole box) and nothing that holds the
   identified total. The manifest keeps `submitted` (the keys sent to identify) and `matched` (the read
   count), and neither is in the summary. The case is written against the field a builder should add:
   `photographed`, an integer on each run summary, set from the number of cards identify submitted. A card
   answered from the store is not submitted: `already_answered` counts those, and the row adds the two. */
test('ux-wave1: an unjoined whole-box run row shows how many cards it photographed', async ({ page }) => {
  const at = '2026-09-18T14:05:00Z'
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/runs$/, (route) =>
    json(route, {
      runs: [runRow({ updated_at: at, created_at: at, joined: false, counts: {}, scope: { box: 9, whole_box: true, cards: null }, photographed: 9, already_answered: 3 })],
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()
  const row = page.locator('a.home-run').first()
  await expect(row, 'Home draws the whole-box run row').toBeVisible()
  expect(await row.innerText(), 'the whole-box row counts the cards it sent and those answered from the store').toMatch(/\b12\s+Cards\b/)
})

/* ONE COPY THAT SEVERAL ORDERS WANT. The resolver offers it to each of them, so no line is short: the shortage is the
 * card's. Ada holds two orders over one copy and a third over a card with no copy. Ben and Cy share another card with
 * one copy. The open orders owe 3 copies that no box holds, and 5 orders want one of those cards. */
function sharedLedger(): OrdersPayload {
  const wants = [
    { number: 'ADA-1', buyer: 'Ada Lovelace', sku: '9192001', onHand: 1 },
    { number: 'ADA-2', buyer: 'Ada Lovelace', sku: '9192001', onHand: 1 },
    { number: 'ADA-3', buyer: 'Ada Lovelace', sku: '9192002', onHand: 0 },
    { number: 'BEN-1', buyer: 'Ben Franklin', sku: '9192003', onHand: 1 },
    { number: 'CY-1', buyer: 'Cy Hopper', sku: '9192003', onHand: 1 },
  ]
  const rows = wants.map(({ number, buyer }) => orderRow({ key: `TCGplayer:${number}`, number, buyer, wanted: 1 }))
  const resolved: ResolvedOrder[] = wants.map(({ number, sku, onHand }) => {
    const outstanding = onHand === 0 ? 1 : 0
    const one: ResolvedLine = { ...resolvedLine(sku, outstanding), wanted: 1, owed: 1, on_hand: onHand, picks: onHand === 0 ? [] : [pick()] }
    return { key: `TCGplayer:${number}`, number, complete: outstanding === 0, outstanding, lines: [one] }
  })
  return {
    summary: '5 orders',
    orders: rows,
    resolution: {
      orders: resolved,
      counts: { resolved: 4, short: 0, no_copies_on_hand: 1, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
}

test('a copy that several orders want is unfilled on Home, and its list holds every buyer who wants it', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, sharedLedger()))
  await page.route(/\/orders\/walk-plan$/, (route) => json(route, EMPTY_PLAN))
  await page.goto('/#/')
  await expect(page.locator('main.home')).toBeVisible()

  const standing = page.locator('a.home-standing-row')
  const tile = page.locator('a.home-stage[href="#/orders"]')
  await expect(standing, 'control: the standing line is drawn').toBeVisible()
  await expect(tile, 'control: the Orders tile has read the orders').toContainText('5 owed')
  await expect.soft(standing, 'the standing line counts the shared copies').toContainText('3 unfilled across 5 orders', { timeout: 2000 })
  await expect.soft(tile, 'the Orders tile counts them too').toContainText('3 unfilled', { timeout: 2000 })
  await page.goto('/#/orders?show=flagged&show=noneleft&show=short')

  const rows = page.locator('main.orders .orders-index-row')
  await expect(rows.first(), 'control: the list is drawn').toBeVisible()
  /* By name, not by position: a ready buyer leads, and Ben and Cy stay ready. */
  await expect.soft(rows, 'the list holds as many buyers as Home counted').toHaveCount(3, { timeout: 2000 })
  for (const buyer of ['Ben Franklin', 'Cy Hopper']) {
    await expect.soft(rows.filter({ hasText: buyer }), `${buyer}, who shares a copy, is listed`).toHaveCount(1, { timeout: 2000 })
    await expect.soft(rows.filter({ hasText: buyer }).locator('.orders-index-figure'), `${buyer}'s row says why it is listed`).toHaveText('shares a short card', { timeout: 2000 })
  }
  const ada = rows.filter({ hasText: 'Ada Lovelace' })
  await expect.soft(ada.locator('.orders-index-figure'), 'her row counts the copy her own two orders share').toHaveText('2 unfilled in 3 orders', { timeout: 2000 })
  await ada.click()
  await expect(page.locator('.orders-panel-name'), 'control: the panel is Ada\u2019s').toHaveText('Ada Lovelace')
  await expect(page.locator('.orders-panel-facts .bn-pill'), 'her pill counts the shared copy with the one no box holds').toHaveText('2 short', { timeout: 2000 })
})

test('the Capture tile names the newest box by its id, not by the highest number', async ({ page }) => {
  // A freed box number is handed out again, so box 1 here is newer than box 9. Box 3 is newest and empty.
  const box = (number: number, bid: number, name: string, cards: number) => ({
    box: number, bid, name, sections: [], state: 'open', capacity: 100, fill: cards, next_index: cards + 1,
    cards, on_hand: cards, sold: 0, retired: 0, moved: 0, listed: 0, sections_detail: [],
  })
  await page.route(/\/boxes$/, (route) =>
    json(route, { boxes: [box(9, 20, 'Older drawer', 5), box(1, 31, 'Newer drawer', 2), box(3, 40, 'Empty drawer', 0)] }),
  )
  await page.goto('/#/')
  await expect(page.locator('a.home-stage[href="#/capture"] .home-stage-note')).toContainText('Newer drawer')
})

/* A RESTART CUTS OFF WHATEVER WAS BEING READ. The new server's id arrives on the next status poll, which the
 * window's focus asks for at once, and an open Home then reads the worklist and the typed prices again. */
test('after a server restart, an open Home reads a cut-off pricing read again', async ({ page }) => {
  let down = true
  let boot = 'boot-1'
  let pricingReads = 0
  const cutOff = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      /* Cross-origin, so the browser hides the id without the second header. */
      headers: { 'X-Banchi-Boot': boot, 'Access-Control-Expose-Headers': 'X-Banchi-Boot' },
      body: JSON.stringify({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 4, states: {}, queues: { review: 0, parked: 0 }, next_index: {} }),
    }),
  )
  await page.route(/\/orders$/, (route) => json(route, { summary: '', orders: [], resolution: { orders: [], counts: {} } }))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) => {
    pricingReads += 1
    return down ? route.fulfill(cutOff) : json(route, mixedWorklist())
  })
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return down
        ? route.fulfill(cutOff)
        : json(route, { corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: {} }, path: '/tmp/prices.json', revision: 'rev-1' })
    },
  )
  const pollStatus = async () => {
    const answered = page.waitForResponse(/\/status$/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await answered
  }

  await page.goto('/#/')
  const tile = page.locator('a.home-stage[href="#/pricing"]')
  const say = page.locator('.home-standing .home-standing-say')
  await expect(tile).toContainText('worklist not read')
  await expect(say).toBeVisible()

  /* The same server answering again is no restart, so nothing is read again. */
  down = false
  const before = pricingReads
  await pollStatus()
  await expect(tile).toContainText('worklist not read')
  expect(pricingReads, 'a poll of the same server read the worklist again').toBe(before)

  boot = 'boot-2'
  await pollStatus()
  await expect(tile, 'the pricing figure stayed cut off after the restart').toContainText('to price, 2 ready')
  await expect(say, 'the standing line stayed cut off after the restart').toContainText('send 2 copies to TCGplayer')
})

/* A RESTART CUTS OFF A MATCH AND CAN FAIL THE NEXT READ OF THE RUNS, which leaves the old list drawn. Whether Home
 * asks for the match again or not, it must not go on saying one is out, and the counts must be read. */
for (const listRead of ['is refused', 'lands'] as const) {
  test(`after a restart cuts a match off, an open Home reads the counts again when the run list ${listRead}`, async ({ page }) => {
    let boot = 'boot-1'
    let posted = 0
    let refusedReads = 0
    await page.route(/\/status$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'X-Banchi-Boot': boot, 'Access-Control-Expose-Headers': 'X-Banchi-Boot' },
        body: JSON.stringify(statusWith(0)),
      }),
    )
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/pipeline\/pricing(\?|$)/, (route) => (boot === 'boot-1' ? route.fallback() : json(route, mixedWorklist())))
    await page.route(
      (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
      (route) => {
        if (boot === 'boot-1' || route.request().method() !== 'GET') return route.fallback()
        return json(route, { corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: {} }, path: '/tmp/prices.json', revision: 'rev-1' })
      },
    )
    await page.route(/\/pipeline\/runs$/, (route) => {
      if (boot !== 'boot-1' && listRead === 'is refused') {
        refusedReads += 1
        return route.fulfill(REFUSED)
      }
      return json(route, { runs: [runRow()] })
    })
    /* The first ask is cut off by the restart. A later one, if Home makes it, is answered. */
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, (route) => {
      posted += 1
      return posted === 1 ? route.abort() : json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit' }) })
    })
    await page.goto('/#/')
    const tile = page.locator('a.home-stage[href="#/pricing"]')
    const note = tile.locator('.home-stage-note')
    await expect.poll(() => posted).toBe(1)
    await expect(note, 'the cut-off match left the tile waiting before the restart').toHaveText('nothing to price')

    boot = 'boot-2'
    const answered = page.waitForResponse(/\/status$/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await answered
    if (listRead === 'is refused') await expect.poll(() => refusedReads, { message: 'the run list was not read after the restart' }).toBeGreaterThan(0)
    await expect(tile, 'the counts stay held after the restart, with no match out').toContainText('to price, 2 ready')
    await expect(page.locator('.home-standing-say'), 'Home says cards are being matched while nothing is out').not.toContainText('matching cards')
  })
}

/* A MATCH HOLDS THE TWO COUNT READS, so a failure from before it is not the last word: the read is still to be made. */
for (const [what, path] of [
  ['typed prices', (url: URL) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/')],
  ['pricing worklist', (url: URL) => url.pathname.endsWith('/pipeline/pricing')],
] as const) {
  test(`after a restart, a failed read of the ${what} is not said while a match holds the next one`, async ({ page }) => {
    let boot = 'boot-1'
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    await page.route(/\/status$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'X-Banchi-Boot': boot, 'Access-Control-Expose-Headers': 'X-Banchi-Boot' },
        body: JSON.stringify(statusWith(0)),
      }),
    )
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    /* Refused before the restart. The ask at the restart is still out when the match starts, so it lands for nobody. */
    await page.route(path, async (route) => {
      if (boot === 'boot-1') return route.fulfill(REFUSED)
      await held
      return route.fallback()
    })
    await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: boot === 'boot-1' ? [] : [runRow()] }))
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
      await held
      return json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit' }) })
    })
    await page.goto('/#/')
    const said = page.locator('.home-standing')
    await expect(said).toContainText(new RegExp(`${what} could not be read`))

    boot = 'boot-2'
    const answered = page.waitForResponse(/\/status$/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await answered
    await expect(page.locator('a.home-stage[href="#/pricing"] .home-stage-note')).toHaveText('matching cards…')
    await expect(said, `the match is out and Home does not say so, over an old failure of the ${what}`).toContainText('matching cards')
    await expect(said, `Home says the ${what} could not be read while the next read is held back`).not.toContainText(/could not be read/i)
    release()
  })
}

/* `running` TOOK NOTHING: another tab or a price refresh holds the run's match, so it is still out. */
test('a match someone else holds stays out on Home, is asked again, and the counts are read when it ends', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-10T12:00:00Z') })
  let posted = 0
  let free = false
  let matched = false
  let release!: () => void
  const first = new Promise<void>((done) => (release = done))
  const reads = { status: 0, runs: 0, worklist: 0, book: 0 }
  await page.route(/\/orders$/, (route) => json(route, emptyOrders))
  await page.route(/\/status$/, (route) => {
    reads.status += 1
    return json(route, statusWith(matched ? 3 : 0))
  })
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) => {
    reads.worklist += 1
    return route.fallback()
  })
  await page.route(
    (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
    (route) => {
      reads.book += 1
      return route.fallback()
    },
  )
  await page.route(/\/pipeline\/runs$/, (route) => {
    reads.runs += 1
    return json(route, { runs: [runRow(matched ? { joined: true, phase: 'emit' } : {})] })
  })
  await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
    posted += 1
    await first
    if (!free) return json(route, { ran: false, reason: 'running', summary: runRow() })
    matched = true
    return json(route, { ran: false, reason: 'not_waiting', summary: runRow({ joined: true, phase: 'emit' }) })
  })
  await page.goto('/#/')
  const line = page.locator('.home-standing-say')
  await expect.poll(() => posted).toBe(1)
  await expectTileMatching(page)
  const before = { ...reads }
  release()
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1000)
        return posted
      },
      { message: 'a match answered "running" was not asked again' },
    )
    .toBeGreaterThan(1)
  await expect(line, 'a held match is out and Home does not say so').toContainText('matching cards')
  await expectTileMatching(page)
  expect([reads.worklist, reads.book], 'the counts were read while a held match was still out').toEqual([before.worklist, before.book])
  await expect.poll(() => reads.runs, { message: 'the run list is not watched while a match is out' }).toBeGreaterThan(before.runs)
  const held = { ...reads }
  free = true
  await expect
    .poll(async () => {
      await page.clock.runFor(1000)
      return line.textContent()
    })
    .toContain('3 cards are waiting in Review')
  for (const which of ['status', 'runs', 'worklist', 'book'] as const) {
    await expect.poll(() => reads[which], { message: `the held match ended and Home did not read ${which} again` }).toBeGreaterThan(held[which])
  }
})

/* ---- A SERVER THAT ANSWERED IS NOT ONE THAT DID NOT ------------------------------------------------
 * `store_unavailable` (503) is what every route answers when the store cannot be read. An aborted request is the
 * other case: no answer at all. */
const REFUSED = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) }
const NO_ANSWER = /did not answer|no answer|could not (be )?reach/i
const emptyOrders = { summary: '', orders: [], resolution: { orders: [], counts: {} } }
const panel = (page: Page, which: '.home-boxes' | '.home-runs') => page.locator(which)
/* Something in front of the server replied for it, with no error body. */
const PROXY = { status: 502, contentType: 'text/html', body: '<html>Bad Gateway</html>' }
/* Twenty replies in a row from the server: room for any further read the screen would ask by itself to reach its route. */
const roundTrips = (page: Page, statusUrl: string) =>
  page.evaluate(async (url) => {
    for (let i = 0; i < 20; i++) await (await fetch(url)).text()
  }, statusUrl)

for (const [how, fail, saysNoAnswer, offersPress] of [
  ['answered with a refusal', (route: Route) => route.fulfill(REFUSED), false, false],
  ['gave no answer', (route: Route) => route.abort(), true, true],
  ['was answered for by a proxy', (route: Route) => route.fulfill(PROXY), false, true],
] as const) {
  const judge = (target: Locator, message: string) =>
    saysNoAnswer ? expect(target, message).toContainText(NO_ANSWER) : expect(target, message).not.toContainText(NO_ANSWER)

  test(`the Boxes and Runs panels of a server that ${how} say which it was`, async ({ page }) => {
    let down = true
    let asked = 0
    await page.route(/\/boxes$/, (route) => {
      asked += 1
      return down ? fail(route) : route.fallback()
    })
    await page.route(/\/pipeline\/runs$/, (route) => (down ? fail(route) : json(route, { runs: [runRow({ joined: true })] })))
    const status = page.waitForRequest(/\/status$/)
    await page.goto('/#/')
    for (const which of ['.home-boxes', '.home-runs'] as const) {
      await expect(panel(page, which).locator('.home-empty, .bn-notice').first()).toBeVisible()
      await judge(panel(page, which), `${which}: the panel is wrong about whether the server answered`)
    }
    await roundTrips(page, (await status).url())
    expect(asked, 'the first reply of a page load was taken for the server coming back').toBe(1)
    if (!offersPress) return
    down = false
    for (const [which, row] of [['.home-boxes', '.home-box'], ['.home-runs', '.home-run']] as const) {
      await expect(panel(page, which).getByRole('button', { name: 'Try Again' }), `${which}: the failed panel offers no Try Again`).toBeVisible()
      await panel(page, which).getByRole('button', { name: 'Try Again' }).click()
      await expect(panel(page, which).locator(row).first(), `${which}: Try Again did not read the panel again`).toBeVisible()
    }
  })

  test(`the standing line, when the order ledger's server ${how}, says which it was`, async ({ page }) => {
    let down = true
    await page.route(/\/orders$/, (route) => (down ? fail(route) : json(route, emptyOrders)))
    await page.goto('/#/')
    const line = page.locator('.home-standing-say')
    await expect(line).toContainText(/ledger/i)
    await judge(line, 'the standing line is wrong about whether the server answered')
    if (!offersPress) return
    down = false
    await expect(page.locator('.home-standing').getByRole('button', { name: 'Try Again' }), 'the failed ledger read offers no Try Again').toBeVisible()
    await page.locator('.home-standing').getByRole('button', { name: 'Try Again' }).click()
    await expect(line, 'Try Again did not read the ledger again').not.toContainText(/ledger/i)
  })

  test(`the standing line and the Review tile, when the status server ${how}`, async ({ page }) => {
    let down = true
    await page.route(/\/status$/, (route) => (down ? fail(route) : route.fallback()))
    /* Every read of the page load ends first, probes included: Retry would join one still out. */
    await page.goto('/#/', { waitUntil: 'networkidle' })
    const line = page.locator('.home-standing-say')
    await expect(line).toBeVisible()
    await judge(line, 'the standing line is wrong about whether the server answered')
    await expect(page.locator('a.home-stage[href="#/review"] .home-stage-note'), 'the Review tile shows a dash with no words').toContainText(/\w/)
    if (offersPress) {
      /* A request the server did not answer raises the offline banner. Retry clears it, so the case leaves the screen as it found it. */
      down = false
      await page.locator('.bn-banner').getByRole('button', { name: 'Retry' }).click()
      await expect(page.locator('.bn-banner')).toHaveCount(0)
    }
  })
}

test('panels that failed to load read again when the server is back', async ({ page }) => {
  let down = true
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/status$/, async (route) => {
    if (down) return route.abort()
    await held
    return route.fallback()
  })
  await page.route(/\/boxes$/, (route) => (down ? route.abort() : route.fallback()))
  await page.route(/\/pipeline\/runs$/, (route) => (down ? route.abort() : json(route, { runs: [runRow({ joined: true })] })))
  /* Every read of the page load ends first, probes included: Retry would join one still out. */
  await page.goto('/#/', { waitUntil: 'networkidle' })
  const retry = page.locator('.bn-banner').getByRole('button', { name: 'Retry' })
  await expect(retry).toBeVisible()
  await expect(panel(page, '.home-boxes').locator('.home-box')).toHaveCount(0)
  down = false
  await retry.click()
  await expect(retry, 'the banner Retry is not busy while its read is out').toBeDisabled()
  release()
  await expect(page.locator('.bn-banner')).toHaveCount(0)
  await expect(panel(page, '.home-boxes').locator('.home-box').first(), 'the Boxes panel stayed failed').toBeVisible()
  await expect(panel(page, '.home-runs').locator('.home-run').first(), 'the Runs panel stayed failed').toBeVisible()
})

/* The server is gone, then back. The first reply after that lands while the read of the boxes is still out, and the
 * same task ends that read with no answer. The page's fetch keeps the first ask for each of the two, so the case
 * ends both itself. Every later ask goes to its route. */
for (const then of ['is answered', 'gets no answer again'] as const) {
  test(`a read of the boxes still out when the server comes back is asked once more, and that ask ${then}`, async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.fetch.bind(window)
      const held: Record<string, { url: string; resolve: (r: Response) => void; reject: (e: Error) => void }> = {}
      Object.assign(window, { heldReads: held })
      window.fetch = (input, init) => {
        const url = String(input instanceof Request ? input.url : input)
        const path = ['/boxes', '/orders'].find((end) => new URL(url).pathname.endsWith(end))
        if (path === undefined || path in held) return real(input, init)
        return new Promise<Response>((resolve, reject) => {
          held[path] = { url, resolve, reject }
        })
      }
    })
    let down = false
    let asked = 0
    await page.route(/\/status$/, (route) => (down ? route.abort() : route.fallback()))
    await page.route(/\/boxes$/, (route) => {
      asked += 1
      return then === 'is answered' ? route.fallback() : route.abort()
    })
    await page.clock.install({ time: new Date('2026-09-10T12:00:00Z') })
    const status = page.waitForRequest(/\/status$/)
    await page.goto('/#/', { waitUntil: 'networkidle' })
    await page.clock.pauseAt(new Date('2026-09-10T12:01:00Z'))
    down = true
    const banner = page.locator('.bn-banner')
    /* The next status read is timed from when the last reply lands. A reply that lands after a single step sets its
     * timer past the stopped clock, so the clock steps until the banner stands. */
    await expect(async () => {
      await page.clock.runFor(16_000)
      await expect(banner).toBeVisible({ timeout: 1_000 })
    }, 'the server went away and the shell does not say so').toPass({ timeout: 15_000 })
    down = false
    expect(asked, 'the first read of the boxes is not the one the case holds').toBe(0)
    await page.evaluate((body) => {
      const held = (window as unknown as { heldReads: Record<string, { resolve: (r: Response) => void; reject: (e: Error) => void }> }).heldReads
      held['/boxes']!.reject(new TypeError('Failed to fetch'))
      held['/orders']!.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }))
    }, JSON.stringify(emptyOrders))
    await expect(banner, 'the server replied and the banner stayed').toHaveCount(0)
    if (then === 'is answered') {
      await expect(panel(page, '.home-boxes').locator('.home-box').first(), 'the Boxes panel stayed failed').toBeVisible()
      return
    }
    await expect.poll(() => asked, 'the read that failed after the server came back was not asked again').toBeGreaterThan(0)
    await page.clock.runFor(60_000)
    await roundTrips(page, (await status).url())
    expect(asked, 'a read that gets no answer is asked again and again for one return of the server').toBe(1)
    await expect(panel(page, '.home-boxes').getByRole('button', { name: 'Try Again' }), 'the failed panel offers no Try Again').toBeVisible()
  })
}

/* A button that turns off while it is busy drops the keyboard's focus to the page, and the next Enter goes nowhere. */
test('Try Again pressed by keyboard keeps the focus while it reads and after it fails, and sends once', async ({ page }) => {
  let asked = 0
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/boxes$/, async (route) => {
    asked += 1
    if (asked === 2) await held
    await route.fulfill(REFUSED)
  })
  await page.goto('/#/')
  const retry = panel(page, '.home-boxes').getByRole('button', { name: 'Try Again' })
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => asked).toBe(2)
  await expect(retry).toHaveAttribute('aria-busy', 'true')
  await expect.soft(retry, 'the busy press dropped the focus').toBeFocused()
  await page.keyboard.press('Enter')
  await afterPaint(page)
  release()
  await expect(retry).not.toHaveAttribute('aria-busy', 'true')
  expect(asked, 'a second Enter on the busy press read again').toBe(2)
  await expect(retry, 'the failed read left the focus on the page').toBeFocused()
})

for (const ended of ['already matched', 'waiting for its match'] as const) {
  test(`a run that finishes while Home is open, ${ended}, is not read as done before its counts are in`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-09-10T12:00:00Z') })
    const owesMatch = ended === 'waiting for its match'
    let done = false
    let matched = false
    let release!: () => void
    const held = new Promise<void>((go) => (release = go))
    let releaseBook!: () => void
    const bookHeld = new Promise<void>((go) => (releaseBook = go))
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    const reads = { worklist: 0, book: 0 }
    /* With no match to wait for, the status read is held: it is the second read that is still out. */
    await page.route(/\/status$/, async (route) => {
      if (done && !owesMatch) await held
      return json(route, statusWith(done && !owesMatch ? 3 : 0))
    })
    await page.route(/\/pipeline\/pricing(\?|$)/, async (route) => {
      reads.worklist += 1
      if (done && !owesMatch) await held
      return route.fallback()
    })
    await page.route(
      (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
      async (route) => {
        reads.book += 1
        if (done && !owesMatch) await bookHeld
        return route.fallback()
      },
    )
    await page.route(/\/pipeline\/runs$/, (route) => {
      const over = owesMatch && !matched ? runRow() : runRow({ joined: true, phase: 'emit' })
      return json(route, { runs: [done ? over : runRow({ live: true, pid: 1, collected: false, phase: 'identify' })] })
    })
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
      await held
      matched = true
      return json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit' }) })
    })
    await page.goto('/#/')
    const line = page.locator('.home-standing-say')
    const note = page.locator('a.home-stage[href="#/pricing"] .home-stage-note')
    await expect(line).toContainText('identifying')
    await expect(note).toHaveText('nothing to price')
    const before = { ...reads }
    const reviewTile = page.locator('a.home-stage[href="#/review"]')
    const reviewBox = await reviewTile.boundingBox()
    done = true
    await page.clock.runFor(120_000)
    await expect(line, 'the run finished and Home still says it is running').not.toContainText('identifying')
    if (owesMatch) {
      await expect(line, 'the run ended, its match is out, and Home does not say so').toContainText('matching cards')
      await expectTileMatching(page)
      release()
      await expect(note, 'the match ended and the tile still waits').toHaveText('nothing to price')
    } else {
      await expect(line, 'a second read is out and Home does not say it is reading').toContainText('reading the counts')
      await expect(line).not.toContainText('Clear')
      const figure = page.locator('a.home-stage[href="#/pricing"] .home-stage-figure')
      await expect(note, 'the worklist is read again and the tile draws the old answer').toHaveText('reading the worklist…')
      await expect(figure, 'the tile draws an old count while the worklist is read again').toHaveText('—')
      /* The status is out too, so the Review tile holds no count of its own, and keeps its size. */
      await expect(reviewTile.locator('.home-stage-note'), 'the Review tile does not say the count is being read').toContainText(/reading|counting/i)
      await expect(reviewTile.locator('.home-stage-figure'), 'the Review tile draws the old count while the new one is read').not.toHaveText('0')
      expect((await reviewTile.boundingBox())?.height, 'the Review tile changed height while the count is read').toBe(reviewBox?.height)
      /* The worklist answers first: the typed prices are still out, and the tile still waits for them. */
      const answered = page.waitForResponse(/\/pipeline\/pricing(\?|$)/)
      release()
      await (await answered).finished()
      await page.clock.runFor(1000)
      await expect(note, 'the typed prices are read again and the tile draws the old answer').toHaveText('reading the worklist…')
      await expect(figure, 'the tile draws an old count while the typed prices are read again').toHaveText('—')
      releaseBook()
      await expect(note, 'both reads landed and the tile still waits').toHaveText('nothing to price')
      await expect(line, 'the run finished and the status was not read again').toContainText('3 cards are waiting in Review')
    }
    for (const which of ['worklist', 'book'] as const) {
      await expect.poll(() => reads[which], `the run finished and ${which} was not read again`).toBeGreaterThan(before[which])
    }
  })
}

test('each run is dated by when it was made, not by the last save of its file', async ({ page }) => {
  const saved = '2026-09-20T12:00:00+00:00'
  await page.route(/\/pipeline\/runs$/, (route) =>
    json(route, {
      runs: [
        runRow({ joined: true, created_at: '2026-09-01T12:00:00+00:00', updated_at: saved }),
        runRow({ run: '2026-09-02-box9-01', joined: true, created_at: '2026-09-02T12:00:00+00:00', updated_at: saved }),
      ],
    }),
  )
  await page.goto('/#/')
  const meta = page.locator('.home-run-meta')
  await expect(meta).toHaveCount(2)
  await expect(meta.nth(0)).toContainText(/Sep 0?1\b|\b1 Sep/)
  await expect(meta.nth(1)).toContainText(/Sep 0?2\b|\b2 Sep/)
})

/* A refused run list is said with its press, whatever leads the line. On the second read the first list landed, the
 * match ended, and the old list is still in hand, so the line must not rank on it. */
for (const [which, lead, prices] of [
  ['second', 'nothing', 'read'],
  ['second', 'copies to send', 'read'],
  ['first', 'copies to send', 'read'],
  ['first', 'copies to send', 'unread'],
] as const) {
  const also = prices === 'unread' ? ' and the typed prices unread too' : ''
  test(`a ${which} read of the run list that fails is said as unread, with ${lead} leading${also}, and Try Again reads it again`, async ({ page }) => {
    let matched = false
    let mended = false
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/status$/, (route) => json(route, statusWith(0)))
    if (lead === 'copies to send') await page.route(/\/pipeline\/pricing(\?|$)/, (route) => json(route, mixedWorklist()))
    await page.route(/\/pipeline\/runs$/, (route) => {
      if ((which === 'first' || matched) && !mended) return route.fulfill(REFUSED)
      return json(route, { runs: [runRow(matched || which === 'first' ? { joined: true, phase: 'emit' } : {})] })
    })
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, (route) => {
      matched = true
      return json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit' }) })
    })
    if (prices === 'unread')
      await page.route(
        (url) => url.pathname.endsWith('/pricing') && !url.pathname.includes('/pipeline/'),
        (route) => (mended ? route.fallback() : route.fulfill(REFUSED)),
      )
    await page.goto('/#/')
    const said = page.locator('.home-standing')
    if (lead === 'copies to send') await expect(said).toContainText('send 2 copies')
    await expect(said, 'the failed read of the run list is not said').toContainText(/run list could not be read/i)
    if (prices === 'unread') await expect(said, 'the failed read of the typed prices is not said').toContainText(/typed prices could not be read/i)
    if (lead === 'copies to send') {
      /* Each note is drawn as a line of its own, above other sentences. */
      const notes = said.locator('.home-standing-behind-lab[data-unread="true"]')
      await expect(notes).toHaveCount(prices === 'unread' ? 2 : 1)
      for (const note of await notes.allTextContents()) expect(note.trim(), 'a note about a failed read stops with no period').toMatch(/\.$/)
    }
    for (const width of [820, 1440]) {
      await setViewport(page, { width, height: 1000 })
      await expect.poll(() => cutLines(page), { message: `at ${width} wide a line behind the standing line is cut` }).toEqual([])
      await expect(said.getByRole('button', { name: 'Try Again' }), `at ${width} wide Try Again is not on screen`).toBeInViewport()
    }
    mended = true
    await said.getByRole('button', { name: 'Try Again' }).click()
    await expect(said, 'Try Again did not read the run list again').not.toContainText(/run list/i)
    await expect(said, 'Try Again left a read unread').not.toContainText(/could not be read/i)
    await expect(said).toContainText(lead === 'copies to send' ? 'send 2 copies' : 'Clear')
  })
}

/* PARKED CARDS LEAVE THE STORE CLEAR, since parking is the operator's choice, but not every card is then identified. */
for (const parked of [3, 0]) {
  test(`the clear line says every card is sent only when none is parked: ${parked} parked`, async ({ page }) => {
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/status$/, (route) => json(route, statusWith(0, parked)))
    await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: [] }))
    await page.goto('/#/')
    await expect(page.locator('.home-standing-say')).toContainText('Clear')
    const standing = page.locator('.home-standing')
    const behind = page.locator('.home-standing-behind')
    if (parked === 0) {
      await expect(behind).toContainText('Every card photographed has been identified, priced and sent.')
      return
    }
    await expect(standing, 'the line says every card is identified and sent while cards are parked').not.toContainText(/identified, priced and sent/i)
    await expect(behind, 'the line behind does not say how many cards are parked').toContainText(/\b3\b[^.]*parked|parked[^.]*\b3\b/i)
  })
}

/* `#/runs` binds no `,` letter, so a chip beside a line that opens it names a chord that does nothing. */
for (const [what, live, captured] of [['a run that is reading', true, 0], ['cards photographed and not identified', false, 3]] as const) {
  test(`the standing line for ${what} shows no key that does nothing`, async ({ page }) => {
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: live ? [runRow({ live: true, pid: 1, collected: false })] : [] }))
    await page.route(/\/status$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ cards: 4, states: { identified: 4, captured }, queues: { review: 0, parked: 0 } }),
      })
    })
    await page.goto('/#/')
    const row = page.locator('a.home-standing-row')
    await expect(row).toHaveAttribute('href', /^#\/runs/)
    await expect(row.locator('kbd'), 'the line names a chord that does nothing').toHaveCount(0)
  })
}

/* THE CHECK HOME RUNS BY ITSELF (D273). `server/send_routes.py` `_fetch_live` keeps the dead sign-in's own code. */
const HOME_CHECKS = [
  ['that ran leaves Home silent about the sign-in', null],
  ['an expired sign-in stopped is named on Home', { code: 'tcg_session_expired', says: /sign[- ]?in[^.]*expired|expired[^.]*sign[- ]?in/i }],
  ['stopped with no saved sign-in is named on Home', { code: 'tcg_cookie_missing', says: /no usable TCGplayer sign-in is saved/i }],
  ['stopped with a malformed saved sign-in is named on Home', { code: 'tcg_cookie_malformed', says: /no usable TCGplayer sign-in is saved/i }],
] as const
for (const [what, stopped] of HOME_CHECKS) {
  test(`a live check ${what}`, async ({ page }) => {
    let checks = 0
    await page.route(/\/orders$/, (route) => json(route, emptyOrders))
    await page.route(/\/status$/, (route) => json(route, statusWith(0)))
    await page.route(/\/pipeline\/sends$/, (route) =>
      json(route, { sends: [], unconfirmed: { copies: 0, stamps: [] }, due: checks === 0, check_at: null, now: '2026-09-24T12:00:00+00:00' }),
    )
    await page.route(/\/pipeline\/live-check$/, (route) => {
      checks += 1
      if (stopped === null) return json(route, { ran: true, checked: [] })
      const message = 'Banchi could not read what is live at TCGplayer, so nothing was checked.'
      return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: stopped.code, message } }) })
    })
    await page.goto('/#/')
    await expect.poll(() => checks, { message: 'control: the check ran' }).toBe(1)
    const standing = page.locator('.home-standing')
    await expect(standing.locator('.home-standing-say'), 'control: the standing line is drawn').toContainText(/\w/)
    if (stopped === null) {
      await expect(standing).not.toContainText(/sign[- ]?in/i)
      return
    }
    await expect(standing, 'Home names what is wrong with the sign-in').toContainText(stopped.says)
    /* The way to the press: the line itself leads to Pricing. */
    const way = page.locator('.home-standing a[href="#/pricing"]').first()
    await expect(way, 'and there is a way to fix it').toBeVisible()
    /* The line is clamped to the lines its frame holds, so words past them are lost on screen. */
    const say = standing.locator('.home-standing-say')
    for (const width of [1440, 820]) {
      await setViewport(page, { width, height: 1000 })
      await settleFonts(page)
      await expect
        .poll(() => say.evaluate((el) => el.scrollHeight - el.clientHeight), { message: `at ${width} wide the sign-in line is cut` })
        .toBeLessThanOrEqual(1)
    }
    /* THE WAY ENDS AT THE PRESS: the line is followed, and Pricing has nothing to send, so no send card says it. */
    await stubSignIn(page)
    await way.click()
    await expect(page, 'control: the line leads to Pricing').toHaveURL(/#\/pricing/)
    await expect(page.locator('.bn-notice').filter({ hasText: stopped.says }), 'Pricing says the sign-in once').toHaveCount(1)
    await expect(page.getByRole('button', { name: SIGN_IN_PRESS }), 'and offers one press for it').toHaveCount(1)
  })
}

/* THE SIGN-IN LINE LEADS, AND WHAT WAITS ON PRICING IS STILL COUNTED BEHIND IT: the copies to send, the card that
 * needs a price and the copies written by hand that TCGplayer has not confirmed. */
test('the sign-in line keeps the counts to send, to price and not confirmed behind it', async ({ page }) => {
  await page.route(/\/orders$/, (route) => json(route, emptyOrders))
  await page.route(/\/status$/, (route) => json(route, statusWith(0)))
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) => json(route, mixedWorklist()))
  await page.route(/\/pipeline\/sends$/, (route) =>
    json(route, { sends: [], unconfirmed: { copies: 3, stamps: ['20260924-093000'] }, due: true, check_at: null, now: '2026-09-24T12:00:00+00:00' }),
  )
  await page.route(/\/pipeline\/live-check$/, (route) =>
    route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_session_expired', message: 'Nothing was checked.' } }) }),
  )
  await page.goto('/#/')
  const standing = page.locator('.home-standing')
  await expect(standing.locator('.home-standing-say'), 'control: the sign-in line leads').toContainText(/sign-in expired/i)
  const behind = standing.locator('.home-standing-behind')
  await expect.soft(behind, 'the copies to send are counted').toContainText(/send 2 cop|2 copies[^.]*send/i)
  await expect.soft(behind, 'the card that needs a price is counted').toContainText(/1 card needs a price|price 1 card/i)
  await expect.soft(behind, 'the copies not confirmed are counted').toContainText(/3 [^.]*not confirmed/i)
})

/* A HIGHER-RANKED LINE leads elsewhere, so the sign-in named behind it carries its own way to Pricing. */
type StoppedCheck = Exclude<(typeof HOME_CHECKS)[number][1], null>
/** Home with cards waiting in Review, over a live check that `stopped` ended. Answers the link to Pricing behind that line. */
async function signInBehind(page: Page, stopped: StoppedCheck): Promise<Locator> {
  await page.route(/\/orders$/, (route) => json(route, emptyOrders))
  await page.route(/\/status$/, (route) => json(route, statusWith(3)))
  await page.route(/\/pipeline\/sends$/, (route) =>
    json(route, { sends: [], unconfirmed: { copies: 0, stamps: [] }, due: true, check_at: null, now: '2026-09-24T12:00:00+00:00' }),
  )
  await page.route(/\/pipeline\/live-check$/, (route) =>
    route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: stopped.code, message: 'Nothing was checked.' } }) }),
  )
  await page.goto('/#/')
  const standing = page.locator('.home-standing')
  await expect(standing.locator('.home-standing-say'), 'control: a higher line leads').toContainText('waiting in Review')
  await expect(standing, 'control: the sign-in is named behind it').toContainText(stopped.says)
  const way = standing.locator('.home-standing-behind a[href="#/pricing"]')
  await expect(way, 'and it is a link to Pricing').toContainText(stopped.says)
  return way
}
for (const [what, stopped] of HOME_CHECKS) {
  if (stopped === null) continue
  test(`a live check ${what}, behind a higher line, leads to Pricing, and its focus ring clears the words`, async ({ page }) => {
    const way = await signInBehind(page, stopped)
    for (const width of [1440, 820]) {
      await setViewport(page, { width, height: 1000 })
      await settleFonts(page)
      await way.focus()
      await expect(way, 'control: the link holds the focus').toBeFocused()
      /* In px: how far the ring reaches over the link's words, and how far past the line that cuts what overflows it. */
      const ring = await way.evaluate((link) => {
        const style = getComputedStyle(link)
        const inner = parseFloat(style.outlineOffset)
        const outer = inner + parseFloat(style.outlineWidth)
        const box = link.getBoundingClientRect()
        const line = link.closest('p')!.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(link)
        const words = range.getBoundingClientRect()
        return {
          drawn: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
          overWords: Math.max(box.left - inner - words.left, words.right - box.right - inner, box.top - inner - words.top, words.bottom - box.bottom - inner),
          cut: Math.max(line.left - box.left + outer, box.right + outer - line.right, line.top - box.top + outer, box.bottom + outer - line.bottom),
        }
      })
      expect(ring.drawn, `control: at ${width} wide the focused link draws a ring`).toBe(true)
      expect.soft(ring.overWords, `at ${width} wide the focus ring is drawn over the words`).toBeLessThanOrEqual(0.5)
      expect.soft(ring.cut, `at ${width} wide the focus ring is cut by the line`).toBeLessThanOrEqual(0.5)
    }
  })
}

test.describe('under a thumb', () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1180 } })

  /* The room is the link's own: the line takes the height of its words and no more. */
  test('the sign-in link behind a higher line is tall enough to press, and moves nothing', async ({ page }) => {
    const way = await signInBehind(page, { code: 'tcg_session_expired', says: /expired/i })
    expect(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches), 'control: the pointer is a thumb').toBe(true)
    await settleFonts(page)
    expect.soft((await way.boundingBox())!.height, 'the link is lower than a thumb needs').toBeGreaterThanOrEqual(40)
    const lines = await page.locator('.home-standing-behind').evaluate((el) => {
      const style = getComputedStyle(el)
      return (el.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom)) / parseFloat(style.lineHeight)
    })
    expect.soft(Math.abs(lines - Math.round(lines)), 'the room for a thumb takes height from the page').toBeLessThanOrEqual(0.1)
  })
})

/* HOME HAS NO SIGN-IN PRESS OF ITS OWN, but a removal message's stands over it. A save there reads the runs again, and
   the run the sign-in stopped is asked for, so "matching" is said only for a match that is out. */
test('a sign-in saved from a removal message while Home is open asks for the stopped match', async ({ page }) => {
  const held = card({ box: 2, index: 2, section: 1, card: 2, name: 'Thievul', state: 'identified', sku: '8937370', boxName: 'SV commons', boxTotal: 3 })
  const saves = await stubSignIn(page)
  await page.route(/\/search\?/, (route) =>
    json(route, {
      query: '',
      groups: [{
        sku: '8937370', names: ['Thievul'], number: '025', printed_total: '132', set_hint: 'ME01', condition: 'Near Mint',
        listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null, on_hand: 1, listable: 1,
        copies: [{ key: '2/2', state: held.state, state_at: held.state_at, has_photo: true, place: held.place, cid: held.cid }],
      }],
    }),
  )
  await page.route(/\/inventory\/2\/2\/retire$/, (route) =>
    json(route, {
      position: '2/2', box: 2, index: 2, undone: false, state: 'retired', previous_state: 'identified', reason: 'master_set',
      restores_to: 'identified', listing: null, card: null,
      take_off: { state: 'no_session', sku: '8937370', excess: 1, taken_off: 0, stamp: null, failure: null, press: false },
    }),
  )
  let matched = false
  let asks = 0
  let release!: () => void
  const out = new Promise<void>((done) => (release = done))
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' }
  await page.route(/\/pipeline\/runs$/, (route) =>
    json(route, { runs: [runRow(matched ? { phase: 'emit', joined: true } : { match_problem: problem })] }),
  )
  await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
    asks += 1
    await out
    matched = true
    return json(route, { ran: true, ok: true, summary: runRow({ phase: 'emit', joined: true }) })
  })

  await page.goto(`/#/inventory?box=2&card=${held.cid}`)
  await page.locator('.card-locations-owner .card-locations-row').getByRole('button', { name: 'Retire' }).click()
  await page.locator('.inventory-retire-reason', { hasText: 'Master set' }).click()
  const receipt = page.locator('.bn-toast').filter({ hasText: 'TCGplayer is not signed in' })
  await expect(receipt, 'control: the removal message waits on the sign-in').toHaveCount(1)
  await openScreen(page, '#/')
  const line = page.locator('.home-standing-say')
  await expect(line, 'control: Home has read its runs').toContainText(/\w/)
  await expect(line, 'control: nothing is matching before the save').not.toContainText('matching cards')
  expect(asks, 'control: the stopped run is not asked before the save').toBe(0)

  await receipt.getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect.poll(() => asks, { message: 'the stopped run is not asked for after the save' }).toBe(1)
  await expect(line, 'a match is out and Home does not say so').toContainText('matching cards')
  release()
  await expect(line, 'the match ended and Home still says it is matching').not.toContainText('matching cards')
  expect(asks, 'the stopped run is asked once').toBe(1)
})

/* THE DECK SAYS THE FINISH THE CARD IS SOLD AS, by the card page's own rule: a card with a SKU is its SKU's finish, a
   plain SKU has none, and the capture claim speaks only where there is no SKU. */
for (const [what, sku, finish, says] of [
  ['a Foil SKU claimed Normal says Foil', '8937370', 'Foil', 'Foil'],
  ['a plain SKU claimed Normal says no finish', '8937370', null, null],
  ['a card with no SKU says its claim', null, null, 'Normal'],
] as const) {
  test(`Home’s front card: ${what}`, async ({ page }) => {
    await page.route(/\/inventory\/recent(\?|$)/, (route) =>
      json(route, {
        cards: {
          '2/1': {
            box: 2, index: 1, state: 'identified', name: 'Volcanion', number: '025', number_display: '025', sku,
            metadata_finish: 'normal', photo: 'photos/2/1.jpg', captured_at: '2026-09-01T10:00:00+00:00', place: { label: 'Box 2, Section 1, Card 1', box_name: 'SV commons' },
            ...(sku === null ? {} : { listing: { name: 'Volcanion', number: '025', printed_total: null, ...(finish === null ? {} : { finish }) }, listing_differs: false, reading_differs: false }),
          },
        },
      }),
    )
    await page.goto('/#/')
    await expect(page.locator('.home-deck-name')).toHaveText('Volcanion')
    const meta = page.locator('.home-deck-meta')
    await expect(meta).toContainText('025')
    if (says !== null) await expect(meta, 'the deck does not say the finish the card is sold as').toContainText(says)
    if (says !== 'Normal') await expect(meta, 'the deck says the capture claim as the finish').not.toContainText('Normal')
  })
}

/* A DELETED BOX KEEPS ITS SOLD RECORDS. The total either counts them or says that it counts the standing boxes alone. */
test('Home’s sold figure does not drop the sales of a deleted box without saying so', async ({ page }) => {
  const standing = (await (async () => {
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/boxes')
    await page.route(/\/graveyard(\?.*)?$/, (route) =>
      json(route, {
        departed: [1, 2].map((index) => ({ how: 'sold', box: 9, index, box_name: 'Deleted', name: 'Eiscue', buried: true, buried_at: '2026-09-26T00:00:00+00:00', left_at: '2026-09-24T10:00:00+00:00' })),
      }),
    )
    await page.goto('/#/')
    return (await (await answered).json()) as { boxes: { sold: number }[] }
  })()).boxes.reduce((n, b) => n + b.sold, 0)
  expect(standing, 'the fixture sold nothing from a standing box').toBeGreaterThan(0)
  const figure = page.locator('.home-foot-sold')
  await expect(figure).toContainText('marked sold')
  await expect(figure.locator('xpath=..'), 'the total leaves out the deleted box’s 2 sales and does not say so').toContainText(
    new RegExp(`\\b${standing + 2} marked sold\\b|[\\d,]+ box(es)?: [\\d,]+ on hand, ${standing.toLocaleString('en-US')} marked sold\\b`, 'i'),
  )
})

/* THE SUM IS ONE LINE AT 1440 in a store of nine thousand cards, and its Sales link never breaks over two lines. */
for (const width of [1440, 820]) {
  test(`Home’s sum keeps its Sales link whole in a store of nine thousand cards, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await page.route(/\/status$/, (route) => json(route, { ...statusWith(0), cards: 8986, states: { identified: 7187, sold: 1771, retired: 28 } }))
    await page.route(/\/boxes$/, (route) =>
      json(route, {
        boxes: Array.from({ length: 11 }, (_, at) => ({
          box: at + 1, bid: at + 1, name: `WB${at + 1}`, sections: [], state: 'open', capacity: null, fill: 700, next_index: 900,
          cards: 800, on_hand: 650, sold: at === 0 ? 1771 : 0, retired: 0, moved: 0, listed: 0, sections_detail: [],
        })),
      }),
    )
    /* Twenty sittings, a day apart, from August 23: the longest words the sum takes in his store. */
    await page.route(/\/inventory\/history$/, (route) =>
      json(route, {
        cards: Object.fromEntries(
          Array.from({ length: 40 }, (_, n) => [
            `1/${n + 1}`,
            { box: 1, state: 'identified', captured_at: new Date(Date.UTC(2026, 7, 23 + Math.floor(n / 2), 18, n % 2)).toISOString() },
          ]),
        ),
      }),
    )
    /* The boxes answer is held, so the room the sum reserves can be read first. */
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/\/boxes$/, async (route) => {
      await held
      await route.fallback()
    })
    await page.goto('/#/')
    const sum = page.locator('.home-foot-sum')
    await expect.soft(sum, 'the room held for the sum is for other words than the sum says').toContainText(/0,000 marked sold$/)
    release()
    const link = sum.locator('.home-foot-sold')
    await expect(link).toHaveText(/^1,771\s+marked sold$/)
    await expect(link, 'the link to Sales is gone').toHaveAttribute('href', /^#\/revenue$/)
    await expect(sum, 'the sum still says a bare "sold"').not.toContainText(/\d\s*sold/)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const lines = (part: Locator) => part.evaluate((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size)
    expect(await lines(link), 'the link breaks over two lines').toBe(1)
    expect(await sum.evaluate((el) => el.scrollWidth - el.clientWidth), 'the sum is cut off').toBeLessThanOrEqual(0)
    if (width === 1440) {
      const [high, line] = await sum.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [range.getBoundingClientRect().height, parseFloat(getComputedStyle(el).lineHeight)]
      })
      expect(high, 'the sum takes more than one line').toBeLessThan(1.5 * line!)
    }
    await expect(sum).toHaveText(/^8,986 photographed over 20 sittings since August 23\s*11 boxes: 7,187 on hand, 1,771 marked sold$/)
  })
}
