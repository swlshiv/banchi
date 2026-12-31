// Protects: nothing on screen moves unless the person moved it. Case one: a screen holds its final frame from the first paint.
// Governs: D313, D280
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { card, sealEveryTest } from './shell'
import { settleFonts } from './fontsReady'
import { afterPaint, settleMotion } from './motionSettled'
import { routesFromNav } from './routes'
import { POPULATED_ROUTE_SEEDS, PRODUCT_ROUTE, line, order, pricingRow, progressOf, seedPopulatedOrders, seedPopulatedPricing, severalOrders, severalOrdersWalkPlan } from './routeFixtures'
import { EXCLUDED_FROM_SWEEP } from './routeExclusions'
import { setViewport } from './phoneSwitch'
import { stubMatched } from './routeFixtures'
import { describeShifts, markNow, readShifts, sumOf, watchShifts, type Shift } from './layoutShift'
import { connectCanvasCamera, installCanvasCamera } from './canvasCamera'

/* LAYOUT SHIFT, PER CASE. THE FIRST CASE IS LOAD TIME, PER SCREEN, UNDER A SLOW SERVER.
 *
 * Every read the app makes is held 800ms before the stub answers, so an area that draws a
 * different box while it waits shows up as a `layout-shift` entry. The sum is taken with no
 * recent-input exclusion over the first 3s of the document, and the sources name what moved.
 * The measure is the browser's own, so a font or a CI box cannot tune it. */
sealEveryTest({ store: true, cards: 122 })

const HERE = dirname(fileURLToPath(import.meta.url))
const EXCUSED = JSON.parse(readFileSync(resolve(HERE, 'stability-allow.json'), 'utf8')) as Record<string, string>

const SLOW_MS = 800
const WINDOW_MS = 3000
const BUDGET = 0.01

/** A store with priced holdings, so the shelf draws its figure and spark. The shell's default
 *  answers "nothing priced", which is a thinner frame than a real store's. */
async function pricedShelf(page: Page, { earlyLeftOff = false, recentLeftOff = false } = {}): Promise<void> {
  await page.route(/\/pipeline\/holdings-value(\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        range: 'month',
        width_days: 1,
        history_begins: '2026-08-01',
        at: '2026-09-19T00:00:00+00:00',
        on_hand_names: 10,
        headline: { value: '120.00', priced_names: 9, oldest: '2026-08-01' },
        totals: [
          /* A first reading that priced under half as many cards is left off the line too. */
          ...(earlyLeftOff ? [{ start: '2026-07-01', value: '20.00', priced_names: 2, unpriced_names: 8, gap_before: false }] : []),
          { start: '2026-08-01', value: '100.00', priced_names: 8, unpriced_names: 2, gap_before: false },
          { start: '2026-09-01', value: '120.00', priced_names: 9, unpriced_names: 1, gap_before: false },
          /* A newest sweep that priced only some cards is left off the line, and the shelf says so. */
          ...(recentLeftOff ? [{ start: '2026-09-18', value: '60.00', priced_names: 5, unpriced_names: 5, gap_before: false }] : []),
        ],
        unmarked: { names: 1 },
        sealed_excluded: { names: 2, reason: 'sealed product has no card record' },
      }),
    }),
  )
}

async function slowReads(page: Page): Promise<void> {
  await page.route(
    () => true,
    async (route) => {
      const type = route.request().resourceType()
      if (type === 'fetch' || type === 'xhr') await new Promise((r) => setTimeout(r, SLOW_MS)) // keep: stubbed answer held SLOW_MS ms on purpose, a latency fixture
      await route.fallback()
    },
  )
}

async function shiftOf(page: Page, route: string): Promise<{ sum: number; shifts: Shift[] }> {
  /* a hash change alone keeps the document and its old shifts; a blank page first makes a cold load. */
  await page.goto('about:blank')
  await page.goto(`/${route}`)
  await settleFonts(page)
  await page.waitForTimeout(WINDOW_MS) // keep: the window is the measurement, shifts are read over WINDOW_MS
  const shifts = (await readShifts(page)).shifts.filter((s) => s.at < WINDOW_MS)
  return { sum: sumOf(shifts), shifts }
}

/* THE CASE TABLE (D313). A new class of shift is a row here, never a new
 * file. `name` keys `stability-allow.json` as `<name>:<screen>`. The press cases need a screen's
 * own fixtures, so they sit in that screen's spec and read the same observer (`layoutShift.ts`):
 * the sale press is in `inventory.spec.ts`. */
const CASES = [{ name: 'loading', widths: [1440, 820], budget: BUDGET }] as const

for (const one of CASES) {
  for (const width of one.widths) {
    test(`${one.name}: nothing moves while a screen loads under a slow server, at ${width}`, async ({ page }) => {
      test.setTimeout(240_000)
      for (const seed of Object.values(POPULATED_ROUTE_SEEDS)) await seed(page)
      await pricedShelf(page)
      await slowReads(page)
      await watchShifts(page)
      await setViewport(page, { width, height: 1000 })
      /* EVERY NAV SCREEN, PLUS THE FULFILLER'S: `#/fulfillment` is his whole product and has no nav
         row, so it is named. `#/gallery` stays out on purpose: it is the kit's specimen page, reached
         from the palette only, and its specimens loop on their own. */
      const routes = (await routesFromNav(page)).filter((r) => !EXCLUDED_FROM_SWEEP.test(r))
      routes.push(PRODUCT_ROUTE, '#/fulfillment')
      const blank = Object.entries(EXCUSED).filter(([, why]) => why.trim() === '').map(([key]) => key)
      expect(blank, 'an exception with no reason: write why, or delete it').toEqual([])
      const over: string[] = []
      const stale: string[] = []
      const table: string[] = []
      for (const route of routes) {
        const { sum, shifts } = await shiftOf(page, route)
        table.push(`${width} ${route} ${sum.toFixed(4)} ${describeShifts(shifts)}`)
        const key = `${one.name}:${route}`
        if (key in EXCUSED) {
          if (sum < one.budget) stale.push(`${key} now passes: delete its entry in stability-allow.json`)
        } else if (sum >= one.budget) over.push(`${route} ${sum.toFixed(4)}`)
      }
      console.log('SHIFT\n' + table.join('\n'))
      expect(over, 'screens that shift while loading').toEqual([])
      expect(stale, 'a stale exception').toEqual([])
    })
  }
}

/* A FAILED READ HOLDS NO FRAME (D313). The history foot's frame stands for a
   read that is out. A read that failed is not out, so Home draws what it drew before the frame existed
   and never a skeleton that waits for an answer that is not coming. */
test('failed: a failed history read leaves no skeleton on Home', async ({ page }) => {
  await page.route(/\/inventory\/history$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }))
  await page.goto('/#/')
  await expect(page.locator('.home-foot-sum')).toBeVisible()
  await page.waitForTimeout(1500) // keep: asserts no skeleton ever appears after the failed read
  await expect(page.locator('.home-foot .bn-skeleton')).toHaveCount(0)
  await expect(page.locator('.home-hold')).toHaveCount(0)
})

/* READ ORDER MOVES NOTHING ON HOME (D313). The standing line draws as soon as the status lands, as a
   pressable row or as plain prose by what the other reads say. Equal 800ms holds hide that race. Here
   the runs read lands first and the status second, so the line is drawn twice. Its row keeps one
   height, so nothing below it moves. */
/* Both stores: the populated seeds, and the shell's bare store of 122 cards over several boxes. Every
   read lands at its own moment, so the foot's clauses (status, boxes, history) land one after another. */
const LANDS: readonly [RegExp, number][] = [[/\/runs(\?|$)/, 100], [/\/status(\?|$)/, 200], [/\/boxes(\?|$)/, 400], [/\/inventory\/history(\?|$)/, 600]]
/* `wide` blocks the web fonts and draws everything in Verdana, a face wider than the product's, the way a
   Linux box wraps a sentence that a Mac does not. A frame holds only if its text can never outgrow it. */
for (const width of [1440, 820]) for (const seeded of [true, false]) for (const wide of [false, true]) {
  test(`loading: Home holds its frame when its reads land out of order, ${seeded ? 'seeded' : 'bare store'}${wide ? ', wide face' : ''}, at ${width}`, async ({ page }) => {
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    if (seeded) for (const seed of Object.values(POPULATED_ROUTE_SEEDS)) await seed(page)
    await page.route(
      () => true,
      async (route) => {
        const type = route.request().resourceType()
        if (type === 'fetch' || type === 'xhr') {
          const url = route.request().url()
          await new Promise((r) => setTimeout(r, LANDS.find(([re]) => re.test(url))?.[1] ?? SLOW_MS)) // keep: each read lands at its own LANDS delay, a latency fixture
        }
        await route.fallback()
      },
    )
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    const { sum, shifts } = await shiftOf(page, '#/')
    expect(sum, describeShifts(shifts)).toBe(0)
  })
}

// L-fulfiller
/* A RECOVERY DOES NOT WAIT ON THE STATE IT RECOVERS. The orders and walk-plan reads have no
   timeout. When they never answer, the boxes still show and still open, and the Pick list's
   frame is all that waits. */
test('fulfiller: the boxes show and open while the orders read never answers', async ({ page }) => {
  for (const seed of Object.values(POPULATED_ROUTE_SEEDS)) await seed(page)
  await page.route(/\/orders(\/walk-plan)?$/, () => new Promise<void>(() => {}))
  await page.goto('/#/fulfillment')
  const head = page.locator('.ff-box-head').first()
  await expect(head).toBeVisible()
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.ff-owed-wait')).toHaveCount(1)
})

/** A screen's address by name, so this file types no route list of its own (the roster is `ROUTES`). */
const screen = (name: string): string => `/#/${name}`

// L1 held frame
/* A READ AFTER A PRESS HOLDS THE OLD FRAME (D313, class B). A press that needs a read keeps what was
 * on screen, dimmed and busy, until the answer lands, then swaps once. Every row below holds the
 * press's read READ_MS, then asks two things of the browser's own `layout-shift` entries: nothing
 * moved while the read was out, and the swap after it is one cluster (entries under CLUSTER_MS
 * apart), never two layout changes for one press. The new content here is the same shape as the old
 * one on purpose, so any move is the frame and never the content. */
const READ_MS = 700
const CLUSTER_MS = 150
const OUT_SUM = 0.005

/** `served` counts the held reads that have answered, so a press waits on the answer and not on a guessed time. */
type Gate = { on: boolean; served: number }

async function heldReads(page: Page, read: RegExp): Promise<Gate> {
  const gate: Gate = { on: false, served: 0 }
  await page.route(read, async (route) => {
    if (gate.on) await new Promise((r) => setTimeout(r, READ_MS)) // keep: stubbed answer held READ_MS ms on purpose, a latency fixture
    gate.served += 1
    await route.fallback()
  })
  return gate
}

/** Press, then read the shifts of the read-out window and of the swap that follows it. */
async function heldPress(page: Page, gate: Gate, press: () => Promise<void>) {
  await settleMotion(page)
  await afterPaint(page)
  gate.on = true
  const served = gate.served
  const from = await markNow(page)
  await press()
  /* The frame is held: something on screen is marked busy or held. That is asserted, so a press that
     held nothing cannot pass for one that held and swapped. */
  const HELD = '[aria-busy="true"], [data-held="true"]'
  await expect(page.locator(HELD).first(), 'the press held no frame while its read was out').toBeAttached()
  /* The held read answers, then the swap draws: the answer is counted, then the marks come off. Both are
     conditions of the page, so the window cannot close before the swap is drawn. */
  await expect.poll(() => gate.served, { message: 'the held read never answered' }).toBeGreaterThan(served)
  await expect(page.locator(HELD), 'the frame never let go of the old content').toHaveCount(0)
  await settleMotion(page)
  await afterPaint(page)
  await page.waitForTimeout(CLUSTER_MS * 2) // keep: a second layout change within CLUSTER_MS of the swap is a second cluster, and only elapsed time shows it
  gate.on = false
  const all = (await readShifts(page)).shifts.filter((s) => s.at >= from)
  const out = all.filter((s) => s.at < from + READ_MS - 150)
  const swap = all.filter((s) => s.at >= from + READ_MS - 150)
  let clusters = 0
  let last = -Infinity
  for (const s of swap) {
    if (s.at - last > CLUSTER_MS) clusters += 1
    last = s.at
  }
  return { out, swap, clusters }
}

function expectHeld(r: { out: Shift[]; swap: Shift[]; clusters: number }, budget = OUT_SUM): void {
  expect(sumOf(r.out), `it moved while the read was out: ${describeShifts(r.out)}`).toBeLessThan(budget)
  expect(r.clusters, `one press, ${r.clusters} layout changes after the read: ${describeShifts(r.swap)}`).toBeLessThanOrEqual(1)
}

/* ONE STORE FOR THE INVENTORY ROWS: every card carries a SKU, so each one answers a copies read, and
   every card is the same shape, so a card step or a box switch changes the content and nothing else. */
const L1_CARDS = {
  '2/1': card({ box: 2, index: 1, section: 1, card: 1, name: 'Volcanion', state: 'identified', sku: '9000001', boxName: 'SV commons', boxTotal: 4 }),
  '2/2': card({ box: 2, index: 2, section: 1, card: 2, name: 'Thievul', state: 'identified', sku: '9000002', boxName: 'SV commons', boxTotal: 4 }),
  '2/3': card({ box: 2, index: 3, section: 2, card: 3, name: 'Eiscue', state: 'identified', sku: '9000003', boxName: 'SV commons', boxTotal: 4 }),
  '2/4': card({ box: 2, index: 4, section: 2, card: 4, name: 'Pikachu', state: 'identified', sku: '9000004', boxName: 'SV commons', boxTotal: 4 }),
  '5/1': card({ box: 5, index: 1, section: 1, card: 1, name: 'Zacian', state: 'identified', sku: '9000005', boxTotal: 1 }),
}

async function l1Inventory(page: Page): Promise<void> {
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  /* NO CARD IS QUEUED: the shell's seed queues box 2's first card, and a queue notice is content the
     other cards do not have. */
  await page.route(/\/queues$/, (route) => json(route, { review: [], parked: [] }))
  await page.route(/\/inventory\/(\d+)$/, (route) => {
    const box = Number(/\/inventory\/(\d+)$/.exec(route.request().url())?.[1])
    const cards = Object.fromEntries(Object.entries(L1_CARDS).filter(([, c]) => c.box === box))
    return json(route, { version: 2, cards, listings: {} })
  })
  await page.route(/\/search\?/, (route) => {
    const q = (new URL(route.request().url()).searchParams.get('q') ?? '').toLowerCase()
    const hit = Object.values(L1_CARDS).filter((c) => c.sku === q || (c.name ?? '').toLowerCase() === q)
    const skus = [...new Set(hit.map((c) => c.sku))]
    return json(route, {
      query: q,
      groups: skus.map((sku) => {
        const held = Object.entries(L1_CARDS).filter(([, c]) => c.sku === sku)
        const copies = held.map(([key, c]) => ({ key, state: c.state, state_at: c.state_at, has_photo: true, place: c.place }))
        return {
          sku,
          names: [...new Set(held.map(([, c]) => c.name))],
          number: '090',
          printed_total: '132',
          set_hint: 'ME01',
          condition: 'Near Mint',
          listed: { pushed: 0, staged: 0, live: 0 },
          sold_here: 0,
          live_as_of: null,
          on_hand: copies.length,
          listable: copies.length,
          copies,
        }
      }),
    })
  })
}

for (const width of [1440, 820]) {
  test(`held frame: switching the box holds the old box until its read lands, at ${width}`, async ({ page }) => {
    await l1Inventory(page)
    const gate = await heldReads(page, /\/inventory\/\d+$/)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await expect(page.locator('.card-locations').first()).toBeVisible()
    const r = await heldPress(page, gate, () => page.locator('.browse-boxcell', { hasText: 'SV commons' }).click())
    expectHeld(r)
  })

  test(`held frame: stepping to the next card holds the copies until their read lands, at ${width}`, async ({ page }) => {
    await l1Inventory(page)
    const gate = await heldReads(page, /\/search\?/)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await page.locator('.browse-boxcell', { hasText: 'SV commons' }).click()
    await expect(page.locator('.card-locations').first()).toBeVisible()
    await settleMotion(page)
    const r = await heldPress(page, gate, () => page.keyboard.press('ArrowRight'))
    expectHeld(r)
  })
}

/* THE CARD PANEL HOLDS ITS LOADED SIZE WHILE ITS OWN SEARCH IS OUT (D313). Opening a card draws the
   panel at once; `/search` answers later. Until then the figures column (`.browse-hero-side[data-pending]`,
   ghost bars) stands in skeleton, and the copies list draws the card's own known copy as a real row
   (inert, `aria-busy`), with no skeleton. The real figures are shorter than the ghosts, so the card, its head and its text column shrank when the answer landed
   (MEASURED 28px locally, 50px in CI). THE ANSWER HERE IS A SEARCH WITH NO GROUP, the shape that
   draws no figures column and no lead at all. One row per skeleton: the boxes the skeleton sits in are
   sampled while it shows, `/search` is released, and the same boxes are sampled again. The group answer
   here holds ONE copy, so it must move nothing; a longer list may grow, and is not asserted. */
const SKELETON_ROWS = [
  { name: 'figures', pending: '.browse-hero-side[data-pending]', parts: ['.browse-card', '.browse-hero-head', '.browse-hero-text', '.browse-hero-side', '.browse-hero-lead', '.browse-hero-fig'] },
  { name: 'copies', pending: '.inventory-copies [aria-busy="true"] .card-locations-row', parts: ['.browse-card', '.inventory-copies'] },
] as const
/* The second answer is the shape real cards get: a group with its copies, from `l1Inventory`'s own stub. */
for (const width of [1440, 820]) for (const one of SKELETON_ROWS) for (const answer of ['no group', 'a group with copies'] as const) {
  test(`held frame: the card panel's ${one.name} skeleton holds the size the answer fills, answered with ${answer}, at ${width}`, async ({ page }) => {
    await l1Inventory(page)
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    await page.route(/\/search\?/, async (route) => { await held
      if (answer === 'a group with copies') return route.fallback()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ query: '', groups: [] }) })
    })
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await page.locator('.browse-boxcell', { hasText: 'SV commons' }).click()
    await expect(page.locator('.browse-hero-name').first()).toBeVisible()
    await expect(page.locator(one.pending).first(), 'the skeleton is not showing, so there is nothing to hold').toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    await afterPaint(page)
    const read = () => page.evaluate((sels) => ({
      height: document.documentElement.scrollHeight,
      boxes: sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? `${s} ${Math.round(r.width)}x${Math.round(r.height)}` : `${s} absent` }),
    }), [...one.parts])
    const before = await read()
    release()
    await expect(page.locator(one.pending), 'the answer never replaced the skeleton').toHaveCount(0)
    await settleMotion(page)
    await afterPaint(page)
    const after = await read()
    expect(after, 'the card panel changed size when its search answered').toEqual(before)
  })
}

/* THE DELETED BOXES SHELF: entering it is one swap with no read behind it, and leaving it for a box
   holds the frame like any other box press. The shelf's records are the same shape as a box's, so
   any move is the frame. */
const L1_BURIED = [
  { name: 'Thievul', index: 1 },
  { name: 'Eiscue', index: 2 },
  { name: 'Pikachu', index: 3 },
].map((c) => ({
  left_at: '2026-09-24T10:00:00+00:00', how: 'sold', box: 7, index: c.index, box_name: 'Old rares', name: c.name,
  number: '025', game: 'pokemon', set_hint: null, sku: '9000001', condition: 'Near Mint', retire_reason: null,
  order: null, run: null, captured_at: '2026-09-01T10:00:00+00:00', photo_sha256: null, buried: true, buried_at: '2026-09-26T00:00:00+00:00',
}))

for (const width of [1440, 820]) {
  test(`held frame: pressing the Deleted boxes shelf swaps the walk once, at ${width}`, async ({ page }) => {
    /* The buried records are read once when Browse opens, so this press has no read to hold: the
       shelf draws from what is already here, and the swap is the only change. */
    await l1Inventory(page)
    await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: L1_BURIED }) }))
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await expect(page.locator('.card-locations').first()).toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    const from = await markNow(page)
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    await page.waitForTimeout(CLUSTER_MS * 2) // keep: a second layout change within CLUSTER_MS of the swap is a second cluster, and only elapsed time shows it
    let clusters = 0
    let last = -Infinity
    const shifts = (await readShifts(page)).shifts.filter((s) => s.at >= from)
    for (const s of shifts) {
      if (s.at - last > CLUSTER_MS) clusters += 1
      last = s.at
    }
    expect(clusters, `one press, ${clusters} layout changes: ${describeShifts(shifts)}`).toBeLessThanOrEqual(1)
  })

  test(`held frame: leaving the Deleted boxes shelf for a box holds the shelf until the read lands, at ${width}`, async ({ page }) => {
    await l1Inventory(page)
    await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: L1_BURIED }) }))
    const gate = await heldReads(page, /\/inventory\/\d+$/)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await expect(page.locator('.card-locations').first()).toBeVisible()
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    const r = await heldPress(page, gate, () => page.locator('.browse-boxcell', { hasText: 'SV commons' }).click())
    expectHeld(r)
  })
}

/* ORDERS: THE WALK OPENS OVER A READ. The `Start Walk` control (three buyers) asks the plan for three buyers' orders, so the walk
   holds the buyer it showed until the answer lands, then swaps once. The answer for several buyers
   is taller than the answer for one, which is content and is why only the read-out window and the
   cluster count are asked of it. */
async function l1Orders(page: Page, strip = false): Promise<Gate & { fail: boolean; asked: string[][] }> {
  await seedPopulatedOrders(page)
  /* `fail` answers the read as `capture_server.py` answers an unhandled fault; `strip` gives every walk three cards. */
  const gate = { on: false, served: 0, fail: false, asked: [] as string[][] }
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if (gate.on) await new Promise((r) => setTimeout(r, READ_MS)) // keep: stubbed answer held READ_MS ms on purpose, a latency fixture
    gate.served += 1
    const keys = (route.request().postDataJSON() as { keys: string[] }).keys
    gate.asked.push(keys)
    if (gate.fail) {
      const error = { code: 'server_error', message: 'Something went wrong inside the server. Try again, and if it repeats, restart the app on the Mac.' }
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error }) })
      return
    }
    const plan = severalOrdersWalkPlan()
    const stop = plan.stops[0]!
    if (strip || keys.length > 1) stop.takes = [0, 1, 2].map((i) => ({ ...stop.takes[0]!, sku: `919148${i}` }))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) })
  })
  return gate
}

for (const width of [1440, 820]) {
  test(`held frame: opening the walk over several buyers holds the walk until its plan lands, at ${width}`, async ({ page }) => {
    const gate = await l1Orders(page)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-walk-list')).toBeVisible()
    const r = await heldPress(page, gate, () => page.getByRole('button', { name: /^start walk/i }).click())
    /* A TIGHTER BUDGET: the walk list is short here, so a head swapped over the old rows moves them
       by a few hundredths at most. Nothing else on this screen moves in the window. */
    expectHeld(r, 0.001)
  })

  /* AND ONE BUYER: under 1000px a buyer press is also the walk's own mode (the page folds to the
     walk), so the fold waits for the plan too and the page changes once. */
  test(`held frame: selecting a buyer holds the screen until the walk's plan lands, at ${width}`, async ({ page }) => {
    const gate = await l1Orders(page)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-walk-list')).toBeVisible()
    const r = await heldPress(page, gate, () => page.getByRole('button', { name: 'Grace Hopper' }).first().click())
    expectHeld(r, 0.001)
  })
}

/* REVIEW: THE LOOKUP OPENS OVER A READ. `Search` replaces the candidate list with the export's rows,
   which are asked for when it opens. The candidates stay, dimmed, until the rows land, so the
   actions under the stage hold their place and the swap is one change. */
/** One review card for each of `reasons`, in queue order. The lookup's gate reads the first card. */
async function l1Review(page: Page, reasons: readonly string[] = ['set_ambiguous']): Promise<Gate> {
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const candidates = [0, 1, 2].map((at) => ({
    sku: `860800${at}`,
    name: 'Snorlax',
    set: 'ME01',
    number: '014/132',
    condition: 'Near Mint',
    market: `${at + 4}.00`,
  }))
  await page.route(/\/queues$/, (route) =>
    json(route, {
      review: reasons.map((reason, at) => ({
        position: `Box 2, Section 1, Card ${at + 1}`,
        box: 2,
        index: at + 1,
        label: `Box 2, Section 1, Card ${at + 1}`,
        photo: `photos/2/${at + 1}.jpg`,
        read: { name: 'Snorlax', number: '014/132', printed_total: '132', set_hint: 'ME01' },
        confidence: 'high',
        reason,
        candidates,
        first_seen: '2026-09-01T12:00:00+00:00',
        market: '4.00',
        cleared_by_human: false,
      })),
      parked: [],
    }),
  )
  const gate: Gate = { on: false, served: 0 }
  await page.route(/\/review\/\d+\/\d+\/catalog/, async (route) => {
    if (gate.on) await new Promise((r) => setTimeout(r, READ_MS)) // keep: stubbed answer held READ_MS ms on purpose, a latency fixture
    gate.served += 1
    json(route, {
      box: 2,
      index: 1,
      game: 'pokemon',
      query: 'Snorlax',
      searched: false,
      rows: candidates.map((one) => ({ ...one, name: 'Snorlax lookup' })),
      found: 3,
      truncated: false,
    })
  })
  return gate
}

for (const width of [1440, 820]) {
  test(`held frame: opening the lookup holds the candidates until its rows land, at ${width}`, async ({ page }) => {
    const gate = await l1Review(page)
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('review'))
    await expect(page.locator('.review-candidates')).toBeVisible()
    const r = await heldPress(page, gate, () => page.getByRole('button', { name: 'Search' }).click())
    expectHeld(r, 0.001)
  })
}

/* THE REASON FILTER KEEPS ITS ROOM. The answer takes the only card of one reason, so one reason is left, and the rows under
   the filter stay where they stood. */
for (const width of [1440, 820]) {
  test(`held frame: answering the only card of one reason moves no row up, at ${width}`, async ({ page }) => {
    await l1Review(page, ['low_confidence', 'set_ambiguous'])
    await page.route(/\/review\/2\/\d+\/answer$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ position: '2/1', cleared: true, restores_to: { sku: null, condition: null } }) }),
    )
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('review'))
    const filter = page.locator('.review-filters')
    await expect(filter, 'two reasons draw no filter').toBeVisible()
    const tops = () =>
      page.evaluate(() =>
        ['.review-body', '.review-candidates'].map((selector) => Math.round(document.querySelector(selector)!.getBoundingClientRect().top + window.scrollY)),
      )
    await settleFonts(page)
    await settleMotion(page)
    await afterPaint(page)
    const before = await tops()
    await page.keyboard.press('1')
    await expect(page.locator('.review-progress-text')).toContainText('Progress 1 of 2')
    await settleMotion(page)
    await afterPaint(page)
    expect(await tops(), 'the card and its choices moved after the answer (tops of .review-body, .review-candidates)').toEqual(before)
  })
}

/* THE KEYS WAIT TOO. `inert` stops the pointer, never a window keydown, so while the walk stands on
   the old buyer's plan a digit would sell a copy of the old buyer's pick. Nothing is written and
   nothing steps until the new plan lands. A READ THAT FAILS LANDS NO PLAN: the old buyer's cards are
   not the new buyer's, so the pane, the strip and the keys keep nothing to sell, the pane says so,
   and Try Again reads again. A failed re-read for the SAME buyer keeps her cards. */
for (const width of [1440, 820]) {
  test(`held frame: no walk key acts on the old plan while the new one is out, or after its read fails, at ${width}`, async ({ page }) => {
    test.slow()
    const gate = await l1Orders(page, true)
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/orders\/pull$/.test(r.url())) writes.push(r.url())
    })
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-walk-list')).toBeVisible()
    const pane = page.locator('.orders-cardcol')
    const sell = pane.getByRole('button', { name: /^Mark Sold/ })
    const strip = page.locator('.orders-strip-card')
    await expect(sell.first(), 'control: the first buyer\u2019s card is ready to sell').toBeVisible()
    await expect(strip, 'control: the first buyer\u2019s three cards draw the strip').toHaveCount(3)

    // ALLOWED: a failed return read for the SAME buyer keeps the cards that were read for her.
    gate.fail = true
    const reread = page.waitForResponse(/\/orders\/walk-plan$/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    expect((await reread).status()).toBe(500)
    await expect(sell.first(), 'a failed re-read of the same buyer keeps her card sellable').toBeVisible()

    gate.on = true
    await page.getByRole('button', { name: 'Grace Hopper' }).first().click()
    await expect(page.locator('.orders-walk[aria-busy="true"]')).toHaveCount(1)
    await page.keyboard.press('1')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('j')
    await page.waitForTimeout(300) // keep: asserts no key writes over 300ms
    expect(writes, 'a key sold a copy from the old plan').toEqual([])
    gate.on = false

    await expect(page.locator('main.orders'), 'the read for Grace failed').toContainText('Could not read where the copies are')
    await expect.soft(sell, 'the pane still offers the last buyer\u2019s card for sale').toHaveCount(0, { timeout: 1000 })
    await expect.soft(strip, 'the strip still draws the last buyer\u2019s cards').toHaveCount(0, { timeout: 1000 })
    await page.keyboard.press('1')
    await expect.soft(pane.getByRole('button', { name: /^Undo sale/ }), 'key 1 marked the last buyer\u2019s copy sold').toHaveCount(0, { timeout: 1000 })
    expect.soft(writes, 'a sale was sent for a buyer who is not on screen').toEqual([])
    await expect.soft(page.getByText(/Could not read where the copies are/).filter({ visible: true }), 'one failed read is said once').toHaveCount(1)

    gate.fail = false
    const failed = gate.asked.at(-1)
    await pane.getByRole('button', { name: /^try again$/i }).click()
    await expect(sell.first(), 'Try Again reads the cards').toBeVisible()
    expect(gate.asked.at(-1), 'Try Again reads the buyer on screen').toEqual(failed)
  })
}

/* WHAT A FAILED READ KEEPS (D313). Ada is walked, then the read for Ben fails. Each has one line: `onHand` puts a card
   in the plan, and without it the one copy is not in boxes, so the walk draws no card. Every read answers from one world. */
async function failedWalk(page: Page, width: number, adaOnHand: boolean, benOnHand = false, adaAlsoMissing = false): Promise<{ fail: () => Promise<void> }> {
  const base = severalOrders()
  const stop = severalOrdersWalkPlan().stops[0]!
  const buyers = [
    { key: 'TCGplayer:ORD-A', buyer: 'Ada Lovelace', onHand: adaOnHand },
    { key: 'TCGplayer:ORD-B', buyer: 'Ben Franklin', onHand: benOnHand },
  ]
  const resolved = buyers.map(({ key, onHand }) => {
    const number = key.split(':')[1]!
    const have = onHand ? 1 : 0
    const lines = [line({ order: number, order_key: key, reason: onHand ? 'resolved' : 'no_copies_on_hand', wanted: 1, owed: 1, fulfilled: have, outstanding: 1 - have, on_hand: have, ...(onHand ? {} : { picks: [] }) })]
    /* A second line with no copy in a box, so a walk with a card to pick also draws its "Not in Boxes" group. */
    if (adaAlsoMissing && key === 'TCGplayer:ORD-A') lines.push(line({ order: number, order_key: key, sku: '9999999', reason: 'no_copies_on_hand', wanted: 1, owed: 1, fulfilled: 0, outstanding: 1, on_hand: 0, picks: [] }))
    return { key, number, complete: false, outstanding: 1 - have, lines }
  })
  const rows = buyers.map(({ key, buyer }) => order({ key, number: key.split(':')[1]!, buyer }))
  let failing = false
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await seedPopulatedOrders(page)
  await page.route(/\/orders$/, (route) => json(route, { ...base, summary: '2 orders', orders: rows, resolution: { ...base.resolution, orders: resolved } }))
  await page.route(/\/orders\/picks$/, (route) => json(route, { orders: resolved }))
  await page.route(/\/orders\/walk-plan$/, (route) => {
    if (failing) return json(route, { error: { code: 'server_error', message: 'Something went wrong inside the server.' } }, 500)
    const asked = (route.request().postDataJSON() as { keys: string[] }).keys
    const stocked = buyers.filter((one) => one.onHand && asked.includes(one.key))
    const takes = stocked.map((one) => ({ ...stop.takes[0]!, wanted: 1, for: [{ key: one.key, number: one.key.split(':')[1]!, buyer: one.buyer, owed: 1 }] }))
    return json(route, { ...severalOrdersWalkPlan(), stops: takes.length === 0 ? [] : [{ ...stop, takes }], shortfall: [] })
  })
  await setViewport(page, { width, height: 1000 })
  await page.goto(`${screen('orders')}?pullable=0`)
  await page.getByRole('button', { name: 'Ada Lovelace' }).first().click()
  await expect(page.locator('.orders-walk-head'), 'control: Ada is walked').toContainText('Ada Lovelace')
  await expect(page.locator('.orders-cardcol')).not.toHaveAttribute('aria-busy', 'true')
  await settleFonts(page)
  await settleMotion(page)
  await afterPaint(page)
  return {
    /* The keys step the buyer at both widths: at 820 the walk folds the buyer list away. */
    fail: async () => {
      failing = true
      await page.keyboard.press('ArrowDown')
      await expect(page.locator('.orders-walk-head')).toContainText('Ben Franklin')
      await expect(page.locator('.orders-walk'), 'control: the read for Ben failed').toContainText('Could not read where the copies are')
      await settleMotion(page)
      await afterPaint(page)
    },
  }
}

/** Page top and height of the first match, rounded to a pixel. */
const place = (page: Page, selector: string) =>
  page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { y: Math.round(r.top + window.scrollY), height: Math.round(r.height) } : null }, selector)

for (const width of [1440, 820]) {
  test(`held frame: a failed read after a count-only strip keeps the strip height and the panel's place and size, at ${width}`, async ({ page }) => {
    const { fail } = await failedWalk(page, width, false)
    await expect(page.locator('.orders-strip-missing'), 'control: the strip is the count alone').toContainText('1 not in boxes')
    await expect(page.locator('.orders-strip-card'), 'control: no card is in the strip').toHaveCount(0)
    const strip = (await place(page, '.orders-strip'))!
    const panel = (await place(page, ".orders-missing[data-place='pane']"))!
    await fail()
    expect.soft((await place(page, '.orders-strip'))?.height, 'the failed read changed the strip height').toBe(strip.height)
    expect.soft(await place(page, '.orders-pickfail'), 'the failed read moved or resized the card panel').toEqual(panel)
    await expect(page.locator('.orders-pick-nav'), 'an arrows row appeared where no card stood').toHaveCount(0)
  })

  test(`held frame: a failed read after a frame with no strip adds no strip, at ${width}`, async ({ page }) => {
    const { fail } = await failedWalk(page, width, true)
    await expect(page.locator('.orders-cardcol .browse-card'), 'control: Ada has a card').toBeVisible()
    await expect(page.locator('.orders-strip'), 'control: one card and nothing missing draws no strip').toHaveCount(0)
    await fail()
    await expect(page.getByRole('region', { name: 'Missing cards' }), 'control: Ben has a missing card').toBeVisible()
    await expect(page.locator('.orders-strip'), 'the failed read added a strip').toHaveCount(0)
  })
}

test('held frame: the walk column never cuts its failure notice, at 1440 and then 820', async ({ page }) => {
  const { fail } = await failedWalk(page, 1440, false)
  await fail()
  const cut = () =>
    page.evaluate(() => {
      const column = document.querySelector('.orders-walk')!.getBoundingClientRect()
      const notice = document.querySelector('.orders-walk .bn-notice')!.getBoundingClientRect()
      return Math.max(0, Math.round(notice.bottom - column.bottom))
    })
  expect.soft(await cut(), 'pixels of the notice cut off at 1440').toBe(0)
  await setViewport(page, { width: 820, height: 1000 })
  expect(await cut(), 'pixels of the notice cut off at 820').toBe(0)
})

/** Pixels of the walk's first missing card that its group or the column hides. */
const firstMissingCut = (page: Page) =>
  page.evaluate(() => {
    const column = document.querySelector('.orders-walk')!.getBoundingClientRect()
    const group = document.querySelector('.orders-walk > .orders-missing')!
    const card = group.querySelector('.orders-missing-card')!.getBoundingClientRect()
    return Math.max(0, Math.round(card.bottom - Math.min(column.bottom, group.getBoundingClientRect().bottom)))
  })

test('held frame: the first missing card is whole after a failed read, at 1440', async ({ page }) => {
  const { fail } = await failedWalk(page, 1440, false)
  await fail()
  await expect(page.locator('.orders-walk > .orders-missing .orders-missing-card').first(), 'control: the walk lists the missing card').toBeVisible()
  expect(await firstMissingCut(page), 'pixels of the first missing card cut off').toBe(0)
})

test('held frame: a "Not in Boxes" group folded before a failed read opens with its first card whole', async ({ page }) => {
  const { fail } = await failedWalk(page, 1440, true, false, true)
  const head = page.locator('.orders-walk > .orders-missing .orders-missing-grouphead button')
  const card = page.locator('.orders-walk > .orders-missing .orders-missing-card').first()
  await expect(card, 'control: the walk draws the group').toBeVisible()
  await head.click()
  await expect(card, 'control: the group is folded').toBeHidden()
  await fail()
  await head.click()
  await expect(card, 'control: the group is open again').toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  expect(await firstMissingCut(page), 'pixels of the first missing card cut off').toBe(0)
})

test('held frame: after a failed read, pressing the same buyer reads the plan again', async ({ page }) => {
  const gate = await l1Orders(page)
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto(screen('orders'))
  await expect(page.locator('.orders-walk-list')).toBeVisible()
  const grace = page.getByRole('button', { name: 'Grace Hopper' }).first()
  const sell = page.locator('.orders-cardcol').getByRole('button', { name: /^Mark Sold/ }).first()
  gate.fail = true
  await grace.click()
  await expect(page.locator('.orders-walk'), 'control: the read for Grace failed').toContainText('Could not read where the copies are')
  const asked = gate.asked.length
  gate.fail = false
  await grace.click()
  await expect.poll(() => gate.asked.length, { message: 'the press sent no walk-plan read' }).toBe(asked + 1)
  expect(gate.asked.at(-1), 'the read is for the same keys').toEqual(gate.asked.at(-2))
  await expect(sell).toBeVisible()
  /* CONTROL: with a plan on screen, the same press reads nothing. */
  await grace.click()
  await page.waitForTimeout(300) // keep: asserts no read is sent over 300ms
  expect(gate.asked.length, 'a press with a good plan read it again').toBe(asked + 1)
})

// L3 slots
/* RESERVED SLOTS, PILL HEIGHT AND FIXED-WIDTH LIVE COUNTS (D313, stability.md S8-S15 and S20).
 * Each row presses once and reads the rects of what sits BELOW or BESIDE the press: a rect that
 * moves is a slot that was not reserved. Geometry, not a shift sum, so a row names the exact
 * element that moved. */
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })


/** Top, left, width and height of each selector's first match, rounded to a pixel. */
async function boxes(page: Page, selectors: readonly string[]): Promise<Record<string, string>> {
  return page.evaluate((sels) => {
    const out: Record<string, string> = {}
    for (const s of sels) {
      const el = document.querySelector(s)
      const r = el?.getBoundingClientRect()
      out[s] = r ? `${Math.round(r.top)}|${Math.round(r.left)}|${Math.round(r.width)}|${Math.round(r.height)}` : 'absent'
    }
    return out
  }, selectors)
}

test('L3 S8: the In stock only count holds one box at 9, 99 and 1,234', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* With no sold card to hide, the toggle draws no figure. A card counts as sold when its `place.slot` is null, as
     the server sends it. */
  const inBox = { box: 2, section: 1, boxName: 'SV commons', boxTotal: 2 }
  const gone = card({ ...inBox, index: 2, card: 2, name: 'Eiscue', state: 'sold', sku: '8937371' })
  const cards = {
    '2/1': card({ ...inBox, index: 1, card: 1, name: 'Thievul', state: 'identified', sku: '8937370' }),
    '2/2': { ...gone, place: { ...gone.place, slot: null } },
  }
  await page.route(/\/inventory\/2$/, (route) => json(route, { version: 2, cards, listings: {} }))
  await page.goto(`${screen('inventory')}?box=2`)
  /* The toggle is in the rail's Filters popover; the figure is read with it open. */
  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await settleMotion(page)
  const count = '.bn-filterbar-popover .bn-hidetoggle-count'
  await expect(page.locator(count)).toBeVisible()
  await settleFonts(page)
  const seen = await boxPerVariant(page, count, ['9', '99', '1,234'], count)
  expect(seen, 'the count must exist').not.toContain('absent')
  expect(new Set(seen.map((s) => s.split('|')[2])).size, `the count's width: ${seen.join(' ; ')}`).toBe(1)
})

/** Set `selector`'s content to each variant in turn (as HTML) and read the box `read` names after
 *  each. The page's own React never sees it: this asks the STYLESHEET whether the box holds when
 *  its live text changes length, which is the whole of a "fixed line box" (D313, class E). */
async function boxPerVariant(
  page: Page,
  selector: string,
  variants: readonly string[],
  read: string,
): Promise<string[]> {
  return page.evaluate(
    ({ selector, variants, read }) => {
      const el = document.querySelector(selector)
      const target = document.querySelector(read)
      if (!el || !target) return ['absent']
      const keep = el.innerHTML
      const out: string[] = []
      for (const html of variants) {
        el.innerHTML = html
        const r = (document.querySelector(read) ?? target).getBoundingClientRect()
        out.push(`${Math.round(r.left)}|${Math.round(r.top)}|${Math.round(r.width)}|${Math.round(r.height)}`)
      }
      el.innerHTML = keep
      return out
    },
    { selector, variants, read },
  )
}

async function openOrdersWalk(page: Page, width: number): Promise<void> {
  await setViewport(page, { width, height: 1000 })
  await POPULATED_ROUTE_SEEDS[`#/${'orders'}`]?.(page)
  await page.goto(screen('orders'))
  await expect(page.locator('.orders-walk-pick-count').first()).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
}

for (const width of [1440, 820]) {
  test(`L3 S13: the pick count holds one box whatever it says, at ${width}`, async ({ page }) => {
    await openOrdersWalk(page, width)
    const first = '.orders-walk-pick-count'
    await expect(page.locator(first).first(), 'the count is a number alone').toHaveText(/^\d+$/)
    const seen = await boxPerVariant(page, first, ['1', '12'], first)
    expect(seen, 'the element must exist').not.toContain('absent')
    expect(new Set(seen).size, `the pick count's box: ${seen.join(' | ')}`).toBe(1)
  })

}

/** Where the card pane's head, its take line and its first copy row stand, against the pane. `pills` is how many of the
 *  facts' own chips (finish, rarity) to read: a state pill that a sale mounts is not one of them. */
const takeFrame = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.orders-cardcol')!
    const from = pane.getBoundingClientRect()
    const rect = (el: Element | null) => {
      const box = el?.getBoundingClientRect()
      return box === undefined ? 'absent' : `${Math.round(box.x - from.x)},${Math.round(box.y - from.y)} ${Math.round(box.width)}x${Math.round(box.height)}`
    }
    const all = (selector: string) => [...pane.querySelectorAll(selector)].map(rect)
    return {
      name: rect(pane.querySelector('.browse-hero-name')),
      sub: rect(pane.querySelector('.browse-hero-sub')),
      parts: all('.browse-hero-parts > span'),
      pills: all('.browse-hero-sub > .bn-pill-outline'),
      take: rect(pane.querySelector('.orders-take')),
      chip: rect(pane.querySelector('.orders-pick-chip')),
      row: rect(pane.querySelector('.card-locations-row')).split(' ')[0],
    }
  })

/** The lines the card's facts stand on. */
const factLines = (page: Page) =>
  page.evaluate(() => new Set([...document.querySelector('.orders-cardcol .browse-hero-sub')!.children].map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2))).size)

/* The seeded walk is a Riftbound Epic card: the facts hold the parts, then the finish and the rarity, and the pick chip leads
   the take line under the head. The plan has two takes of the same card, so the REAL set text stays and only the pick chip changes: "Pick 1", then "Pick 1" and "2 Short".
   "Pick N" counts only the copies the store can supply, so the second take's two missing copies show only in "2 Short".
   `wide` is Verdana with the web fonts blocked, the face that wraps on Linux. */
for (const width of [1440, 820]) for (const wide of [false, true]) {
  test(`L3 S13: stepping to a bigger pick moves nothing in the card pane, real set text${wide ? ', wide face' : ''}, at ${width}`, async ({ page }) => {
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    const epic = (index: number) => ({ ...card({ box: 3, index, section: 2, card: 17, name: 'Volcanion', state: 'identified', sku: '9191486', boxName: 'RB Epics', boxTotal: 133 }), rarity_claim: 'epic', metadata_finish: null, game: 'riftbound', condition: 'Near Mint' })
    await page.route(/\/inventory\/copies$/, (route) => json(route, { cards: { '3/21': epic(21), '3/22': epic(22) }, listings: {} }))
    await setViewport(page, { width, height: 1000 })
    await seedPopulatedOrders(page)
    const plan = severalOrdersWalkPlan()
    const first = plan.stops[0]!.takes[0]!
    first.finish = 'Foil' // the walk's finish pill is the SKU's finish, off the take
    plan.stops[0]!.takes.push({ ...first, sku: '9191487', wanted: 3, copies: [{ ...first.copies[0]!, key: '3/22', place: { ...first.copies[0]!.place, index: 22 } }] })
    plan.shortfall.push({ sku: '9191487', name: first.name, wanted: 3, on_hand: 1, short: 2, for: first.for })
    await page.route(/\/orders\/walk-plan$/, (route) => json(route, plan))
    /* The second take's card: three owed and one in the boxes, so two are not in boxes. */
    const ledger = severalOrders()
    ledger.resolution.orders[0]!.lines.push(line({ sku: '9191487', wanted: 3, owed: 3, fulfilled: 0, outstanding: 2, on_hand: 1 }))
    await page.route(/\/orders$/, (route) => json(route, ledger))
    await page.route(/\/orders\/picks$/, (route) => json(route, { orders: ledger.resolution.orders }))
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-pick-chip')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    await expect(page.locator('.orders-take > .orders-pick-chip:first-child'), 'the pick chip leads the take line').toHaveCount(1)
    const live = page.locator('.orders-pick-live')
    await expect(live, 'the first pick says Pick 1, with no copy waiting at another stop').toHaveText('Pick 1')
    const before = await takeFrame(page)
    const linesBefore = await factLines(page)
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.orders-pick-chip')).toContainText('2 Short', { ignoreCase: true })
    await settleMotion(page)
    await expect(live, 'the bigger take still says Pick 1, and its two missing copies show only in the short count').toHaveText(/Pick 1\s*2 short/i)
    expect(before.pills.length, 'control: the card has a finish chip').toBeGreaterThan(0)
    expect(await takeFrame(page), 'something in the pane moved or changed size when the pick chip grew').toEqual(before)
    expect([linesBefore, await factLines(page)], 'the facts kept their two lines').toEqual([2, 2])
  })
}

/* A SALE MOUNTS THE STATE PILL AMONG THE FACTS (the card is no longer identified once the store is re-read). Like
   Inventory's S12 it is new content, but the facts hold two fixed lines, so nothing moves, and Sold shows whole. */
for (const { short, width } of [{ short: false, width: 820 }, { short: true, width: 820 }, { short: true, width: 1440 }]) {
  test(`L3 S13: a sale mounts Sold among the facts and moves nothing in the card pane${short ? ', on a short card whose set name stays whole' : ''}, at ${width}`, async ({ page }) => {
    const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    let sold = false
    const epic = (state: string) => ({ ...card({ box: 3, index: 21, section: 2, card: 17, name: 'Volcanion', state, sku: '9191486', boxName: 'RB Epics', boxTotal: 133 }), rarity_claim: 'epic', metadata_finish: 'foil', game: 'riftbound', condition: 'Near Mint', ...(short ? { set_name: 'Origins' } : {}) })
    await page.route(/\/inventory\/copies$/, (route) => json(route, { cards: { '3/21': epic(sold ? 'sold' : 'identified') }, listings: {} }))
    await page.route(/\/orders\/pull$/, (route) => {
      sold = true
      return json(route, { undone: false, order_key: severalOrders().orders[0]!.key, sku: '9191486', newly: 1, recorded: 1, outstanding: 0, places: [], sales: [] })
    })
    await setViewport(page, { width, height: 1000 })
    await seedPopulatedOrders(page)
    if (short) {
      /* The buyer wants two and one is in the boxes. After its sale that copy is gone and one is still owed. */
      const plan = severalOrdersWalkPlan()
      const take = plan.stops[0]!.takes[0]!
      const owed = () => (sold ? 1 : 2)
      const owers = () => take.for.map((ref) => ({ ...ref, owed: owed() }))
      const missing = () => ({ sku: take.sku, name: take.name, wanted: owed(), on_hand: sold ? 0 : 1, short: 1, for: owers() })
      const ledger = () => {
        const read = severalOrders()
        const recorded = sold ? 1 : 0
        read.orders[0] = { ...read.orders[0]!, wanted: 2, recorded, progress: progressOf({ wanted: 2, recorded }) }
        read.resolution.orders[0]!.lines = [line({ reason: sold ? 'no_copies_on_hand' : 'short', wanted: 2, owed: owed(), fulfilled: recorded, outstanding: 1, on_hand: 1 - recorded, ...(sold ? { picks: [] } : {}) })]
        return read
      }
      await page.route(/\/orders\/walk-plan$/, (route) =>
        json(route, { ...plan, stops: sold ? [] : [{ ...plan.stops[0]!, takes: [{ ...take, for: owers() }] }], shortfall: [missing()] }),
      )
      await page.route(/\/orders$/, (route) => json(route, ledger()))
      await page.route(/\/orders\/picks$/, (route) => json(route, { orders: ledger().resolution.orders }))
    }
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-pick-chip')).toBeVisible()
    await settleFonts(page)
    if (short) {
      /* A short buyer no longer stands first in the list, so he is picked by name. */
      await page.locator('.orders-index-item', { hasText: 'Ada Lovelace' }).getByRole('button').first().click()
      await expect(page.locator('.orders-pick-live'), 'control: one to pick and one short').toHaveText(/Pick 1\s+1 short/i)
      await settleMotion(page)
      /* The live group stretches to the chip's width, so the room its two pills take is read off the pills. */
      const spare = await page.evaluate(() => {
        const pills = [...document.querySelectorAll('.orders-pick-live .bn-pill')].map((one) => one.getBoundingClientRect())
        return document.querySelector('.orders-pick-chip')!.getBoundingClientRect().width - (pills[pills.length - 1]!.right - pills[0]!.left)
      })
      expect.soft(spare, 'the chip holds no more room than "Pick 1" and "1 short"').toBeLessThanOrEqual(1)
    }
    await expect(page.locator('.orders-take > .orders-pick-chip:first-child'), 'the pick chip leads the take line').toHaveCount(1)
    await settleMotion(page)
    const before = await takeFrame(page)
    await page.keyboard.press('1')
    await expect(page.locator('.browse-hero-sub')).toContainText('Sold')
    await settleMotion(page)
    if (short) {
      await expect(page.locator('.orders-pick-live'), 'control: picked, and one still short').toHaveText(/Picked\s*1 short/i)
      const set = page.locator('.browse-hero-parts > span', { hasText: 'Origins' })
      expect.soft(await set.evaluate((el) => el.scrollWidth - el.clientWidth), 'the set name is not cut').toBeLessThanOrEqual(0)
    }
    expect(await takeFrame(page), 'something in the pane moved or changed size when Sold mounted').toEqual(before)
    const whole = await page
      .locator('.orders-cardcol .browse-hero-sub > .bn-pill', { hasText: 'Sold' })
      .evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 1)
    expect(whole, 'Sold shows whole').toBe(true)
    expect(await factLines(page), 'the facts kept their two lines').toBe(2)
  })
}

for (const width of [1440, 820]) {
  test(`L3 S14: the next card's price holds one box whatever it says, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await POPULATED_ROUTE_SEEDS[`#/${'review'}`]?.(page)
    await page.goto(screen('review'))
    await expect(page.locator('.review-next-price')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const price = '.review-next-price'
    const seen = await boxPerVariant(page, price, ['$0.10', '$4.20', '$1,234.50'], price)
    expect(new Set(seen.map((s) => s.split('|')[2])).size, `the price's width: ${seen.join(' | ')}`).toBe(1)
  })

  test(`L3 S14: the caption keeps its height from a card with no place to one with, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await POPULATED_ROUTE_SEEDS[`#/${'review'}`]?.(page)
    const entry = (index: number, name: string, place: unknown) => ({
      position: `Box 2, Section 1, Card ${index}`, box: 2, index, label: `Box 2, Section 1, Card ${index}`,
      photo: `photos/2/${index}.jpg`, read: { name, number: '025', printed_total: '132', set_hint: 'ME01' },
      confidence: null, reason: 'no_catalog_row', candidates: [], first_seen: '2026-09-01T12:00:00+00:00',
      market: '4.20', cleared_by_human: false, ...(place === null ? {} : { place }),
    })
    const place = {
      label: 'Box 2, Section 1, Card 2', located: true, box: 2, index: 2, slot: 2, section: 1, card: 2, box_name: null,
      section_start: 1, section_end: null, box_total: 3, fraction: 0.5,
      neighbors: { prev: { name: 'Volcanion', unread: 0 }, next: { name: 'Snorlax', unread: 0 } },
    }
    await page.route(/\/queues$/, (route) =>
      json(route, { review: [entry(1, 'Volcanion', null), entry(2, 'Snorlax', place)], parked: [] }),
    )
    await page.goto(screen('review'))
    await expect(page.locator('.review-position')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const height = async () => (await boxes(page, ['.review-position']))['.review-position']?.split('|')[3]
    const without = await height()
    await page.locator('.review-action', { hasText: 'Skip' }).click()
    await expect(page.locator('.review-caption-order')).toHaveCount(1)
    await settleMotion(page)
    expect(await height(), 'the caption changed height when the order line arrived').toEqual(without)
  })
}

for (const width of [1440, 820]) {
  test(`L3 S15: a box figure that gains a digit moves its sibling nowhere, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('inventory'))
    await expect(page.locator('.boxops-stat').first()).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    /* the figure beside a short label ("sold") gains a digit: the next stat keeps its place */
    const seen = await page.evaluate(() => {
      const stats = [...document.querySelectorAll('.boxops-stats > .boxops-stat')]
      const [one, next] = stats
      if (!one || !next) return ['absent']
      const label = one.querySelector('.bn-stat-label')
      const value = one.querySelector('.bn-stat-value')
      if (!label || !value) return ['absent']
      label.textContent = 'sold'
      const out: string[] = []
      for (const text of ['9', '10', '999']) {
        value.textContent = text
        const r = next.getBoundingClientRect()
        out.push(`${Math.round(r.left)}|${Math.round(r.top)}`)
      }
      return out
    })
    expect(seen, 'both figures must exist').not.toContain('absent')
    expect(new Set(seen).size, `the next figure's place: ${seen.join(' ; ')}`).toBe(1)
  })
}

/* S20 CANNOT RUN A CAMERA HEADLESS: the undo needs a capture, and a capture needs a stream. So this
 * reads the RESERVED BOX instead: the footer's height with its note slot empty, and with one note
 * line set into the slot. A slot that holds its room reads the same both times. */
for (const width of [1440, 820]) {
  test(`L3 S20: the Capture undo note has its room before it appears, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('capture'))
    await expect(page.locator('.capture-film')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const heights = await page.evaluate(() => {
      const film = document.querySelector('.capture-film')
      if (!film) return ['absent']
      const home = film.querySelector('.capture-undo-note') ?? film
      const keep = home.innerHTML
      const out: string[] = []
      for (const html of ['', '<p class="capture-quiet">Undid the last capture, back to Box 2, Card 4.</p>']) {
        home.innerHTML = html
        out.push(String(Math.round(film.getBoundingClientRect().height)))
      }
      home.innerHTML = keep
      return out
    })
    expect(new Set(heights).size, `the film strip's height, empty then noted: ${heights.join(' | ')}`).toBe(1)
  })
}

/* S21 THE SECTION NOTE HOLDS ITS ROOM (D313). The note under the Section button is drawn two lines tall, always, so a
 * note that lands after a box change moves neither the Section button above it nor the Review button below. The empty last
 * section that leaving a box drops cannot be asked for headless, so this sets a note into its slot the way S20 sets the undo
 * note, and reads the two buttons with the slot empty and then filled. */
for (const width of [1440, 820]) {
  test(`L3 S21: the Section and Review buttons hold still when the section note appears, at ${width}`, async ({ page }) => {
    // Box 2 is not empty: its next card is 5. The screen reads that from the status answer.
    await page.route(/\/status$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...JSON.parse(STATUS_OK), next_index: { '2': 5 } }) }),
    )
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('capture'))
    await expect(page.locator('.capture-section > button')).toBeVisible()
    // Review is drawn only once a box with cards is on screen, so the case picks one.
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt', { hasText: 'SV commons' }), 'the picker lists box 2 by name').toBeVisible()
    await page.keyboard.type('2')
    await page.keyboard.press('Enter')
    await expect(page.locator('.capture-box-val'), 'box 2 is on screen').toContainText('SV commons')
    await expect(page.locator('.capture-onward > button'), 'Review is drawn for box 2').toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const parts = ['.capture-section > button', '.capture-onward > button'] as const
    const empty = await boxes(page, parts)
    expect(empty['.capture-onward > button'], 'Review is drawn for this box').not.toBe('absent')
    await page.locator('.capture-section-note').evaluate((slot) => {
      // The drop's own note, as the screen draws it: a quiet line, its box name, and the S sentence.
      slot.innerHTML =
        '<p class="capture-quiet">Removed empty <span class="capture-inline-label"><span class="capture-list-part">Section 3</span>' +
        '<span class="capture-list-part" data-typed>Sub-box test</span></span>. Press Section there to put it back. Pull its divider.</p>'
    })
    await afterPaint(page)
    expect(await boxes(page, parts), 'the Section and Review buttons, with the note filled').toEqual(empty)
  })
}

/* S22 THE SECTION ASK MOVES NOTHING (D010, the ask under the Section button). The ask is the sentence S21 reserves a
 * slot for, so it must move neither the Section button above it nor Review below it. It shows 10 seconds after a capture,
 * once the section the next card goes to holds more than 10 cards. The clock is fake, so the pause is run, not waited for.
 * The router answers box 2 with 13 cards in section 2 and one capture; any other capture request is sealed. */
for (const width of [1440, 820]) {
  test(`L3 S22: the section ask moves neither the Section nor the Review button, at ${width}`, async ({ page }) => {
    await page.clock.install()
    await installCanvasCamera(page)
    let held = 15
    await page.route(/\/boxes(\?.*)?$/, (route) =>
      json(route, {
        boxes: [
          {
            box: 2,
            bid: 12,
            name: 'SV commons',
            sections: [1, 2],
            state: 'open',
            capacity: 100,
            fill: held,
            next_index: held + 1,
            cards: held,
            on_hand: held,
            sold: 0,
            retired: 0,
            moved: 0,
            listed: 0,
            sections_detail: [
              { section: 1, start: 1, end: 2, count: 2, div: '1' },
              { section: 2, start: 3, end: null, count: held - 2, div: '3' },
            ],
          },
        ],
      }),
    )
    await page.route(/\/status$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...JSON.parse(STATUS_OK), next_index: { '2': held + 1 } }),
      }),
    )
    await page.route(/\/capture$/, (route) => {
      held += 1
      const label = `Box 2, Section 2, Card ${held}`
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          box: 2,
          index: held,
          key: `2/${held}`,
          label,
          section: 2,
          card: held,
          section_div: '3',
          new_box: false,
          created: true,
          photo: `/tmp/2-${held}.jpg`,
          capture_id: null,
          place: { box_total: held, located: true, label },
        }),
      })
    })
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('capture'))
    await expect(page.locator('.capture-section > button')).toBeVisible()
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt', { hasText: 'SV commons' }), 'the picker lists box 2 by name').toBeVisible()
    await page.keyboard.type('2')
    await page.keyboard.press('Enter')
    await expect(page.locator('.capture-box-val'), 'box 2 is on screen').toContainText('SV commons')
    await connectCanvasCamera(page)
    await page.keyboard.press('c')
    await expect(page.locator('.capture-undo-row').first(), 'the capture lands as Card 16').toHaveAttribute('aria-label', /Card 16$/)
    await settleFonts(page)
    const parts = ['.capture-section > button', '.capture-onward > button'] as const
    const before = await boxes(page, parts)
    expect(before['.capture-onward > button'], 'Review is drawn before the ask').not.toBe('absent')
    await page.clock.runFor(10_000)
    await expect(page.getByText('Start a new section? Section 2 has 14 cards.'), 'the ask shows 10 seconds after the capture').toBeVisible()
    // Two frames of fake time, so the note's own paint lands before the buttons are read.
    await page.clock.runFor(100)
    expect(await boxes(page, parts), 'the Section and Review buttons, with the ask shown').toEqual(before)
  })
}

// L2 shell
/* THE SHELL AND GLOBAL CAUSES OF SHAKE (docs/specs/stability.md classes D, F, G, H, I). Each case
   is red on the code it guards and green after the fix. The browser is the check: a static scan
   cannot read a scrollbar, a banner or a font swap. */
const SHELL_BUDGET = 0.001

const STATUS_OK = JSON.stringify({ captures_root: 'captures', store: 's', store_exists: true, cards: 122, states: {}, queues: { review: 0, parked: 0 }, next_index: {} })

/* Playwright's headless Chromium starts with `--hide-scrollbars`, so a document scrollbar never takes
   width and the case would pass on any code. This case launches its own browser without the flag. A
   platform that draws overlay bars (macOS by default) has no gutter to reserve, so the case skips
   there and runs where bars are classic (Linux CI, Windows). */
test('L2 shell: a scrollbar coming or going moves nothing sideways (S7)', async ({ playwright, baseURL }) => {
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 3000 } })
    await page.goto('/#/')
    await expect(page.locator('.bn-shell-main')).toBeVisible()
    await settleFonts(page)
    const probe = () =>
      page.evaluate(() => ({ main: document.querySelector('.bn-shell-main')!.getBoundingClientRect().width, bar: innerWidth - document.documentElement.clientWidth }))
    const short = await probe()
    await page.evaluate(() => {
      const pad = document.createElement('div')
      pad.style.height = '9000px'
      document.body.append(pad)
    })
    const tall = await probe()
    test.skip(tall.bar === 0 && short.bar === 0, 'this platform draws overlay scrollbars: no width to reserve')
    expect(tall.main, 'the shell is one width with or without a document scrollbar').toBe(short.main)
  } finally {
    await browser.close()
  }
})


/* The server answers again and the banner goes, which the seal asks of a case that ends. */
async function serverBack(page: Page): Promise<void> {
  await page.unroute(/\/status$/)
  await page.route(/\/status$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: STATUS_OK }))
  /* A poll still in flight from the refused answer can land after the first Retry and put the banner back, so the press repeats until the banner stays gone. */
  await expect(async () => {
    const retry = page.locator('.bn-banner').getByRole('button', { name: 'Retry' })
    if ((await retry.count()) > 0) await retry.click()
    await expect(page.locator('.bn-banner')).toHaveCount(0, { timeout: 1500 })
  }).toPass({ timeout: 15_000 })
}

test('L2 shell: the offline banner overlays and moves nothing (S6)', async ({ page }) => {
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 1000 })
  /* A screen whose own content does not read the server's status, so a shift here is the banner's. */
  await page.goto(screen('codes'))
  await settleFonts(page)
  const top = () => page.evaluate(() => document.querySelector('.bn-view')!.getBoundingClientRect().top)
  const before = await top()
  const mark = await markNow(page)
  await page.unroute(/\/status$/)
  await page.route(/\/status$/, (route) => route.abort())
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.bn-banner')).toBeVisible()
  await page.waitForTimeout(600) // keep: asserts the view holds its place for 600ms under the banner
  expect(await top(), 'the view holds its place under the banner').toBe(before)
  const moved = (await readShifts(page)).shifts.filter((s) => s.at >= mark)
  expect(sumOf(moved), describeShifts(moved)).toBeLessThan(SHELL_BUDGET)
  await serverBack(page)
})

/* THE SERVER GOING AWAY MOVES NO CONTENT ON HOME (D313). The standing line reads the status, so an
   offline status changes what it says. It keeps its frame: nothing under it moves. */
test('L2 shell: Home holds its frame when the server goes offline (S6)', async ({ page }) => {
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto(screen(''))
  await settleFonts(page)
  await expect(page.locator('.home-foot .bn-skeleton')).toHaveCount(0)
  await settleMotion(page)
  await afterPaint(page)
  const mark = await markNow(page)
  await page.unroute(/\/status$/)
  await page.route(/\/status$/, (route) => route.abort())
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.bn-banner')).toBeVisible()
  await page.waitForTimeout(800) // keep: asserts Home holds still for 800ms after the banner
  const moved = (await readShifts(page)).shifts.filter((x) => x.at >= mark)
  expect(sumOf(moved), describeShifts(moved)).toBeLessThan(SHELL_BUDGET)
  await serverBack(page)
})

test('L2 shell: a new toast leaves the older ones where they are (S16)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto('/#/')
  await settleFonts(page)
  const send = (n: number) =>
    page.evaluate(async (i) => {
      const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
      toast({ kind: 'receipt', title: `Sold card ${i}`, body: 'Marked sold.', action: { label: 'Undo', kbd: 'U', onPress: () => {} } })
    }, n)
  const first = page.locator('.bn-toast').first()
  await send(1)
  await expect(first).toBeVisible()
  await settleMotion(page)
  const at = await first.boundingBox()
  await send(2)
  await send(3)
  await page.waitForTimeout(500) // keep: asserts the first toast holds still for 500ms under newer ones
  expect(await first.boundingBox(), 'the first toast holds its place under two newer ones').toEqual(at)

  /* A title-only answer takes the taller box of the receipt it answers, and holds that height under later arrivals. */
  await page.reload()
  await settleFonts(page)
  await page.evaluate(async () => {
    const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
    const press = () => window.setTimeout(() => toast({ kind: 'ok', title: 'Sale undone', ttlMs: 600_000 }), 400)
    toast({ kind: 'receipt', title: 'Marked sold', body: 'Charizard ex, box 7, section 1, card 41, is marked sold and left the walk.', action: { label: 'Undo', onPress: press } })
    toast({ kind: 'refusal', title: 'Nothing was paid for', body: 'An older refusal.' })
  })
  const refusal = page.locator('.bn-toast', { hasText: 'An older refusal.' })
  await expect(refusal).toBeVisible()
  await settleMotion(page)
  const [held, box] = [await refusal.boundingBox(), (await page.locator('.bn-toast-receipt').boundingBox())!]
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()
  await expect(page.locator('.bn-toast-ok', { hasText: 'Sale undone' })).toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  expect.soft(await refusal.boundingBox(), 'the answer to the Undo moved the refusal above it').toEqual(held)
  await page.evaluate(async () => {
    const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
    toast({ kind: 'ok', title: 'Saved', ttlMs: 600_000 })
  })
  const later = page.locator('.bn-toast', { hasText: 'Saved' })
  await expect(later).toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  expect(box.height, 'the receipt is no taller than a title-only toast, so no height can be lost').toBeGreaterThan((await later.boundingBox())!.height + 10)
  expect(await refusal.boundingBox(), 'the next arrival dropped the refusal above the answer').toEqual(held)
})

/* The box of a pressed toast waits only for the answer to that press. A toast that answers nothing stacks on top. */
for (const press of [
  { action: 'Show Card', when: 'after Show Card, which nothing answers', waitMs: 0 },
  { action: 'Undo', when: '11 s after an Undo that nothing answered', waitMs: 11_000 },
] as const) {
  test(`L2 shell: a toast ${press.when} stacks on top`, async ({ page }) => {
    await page.clock.install()
    await setViewport(page, { width: 1440, height: 900 })
    await page.goto('/#/')
    await settleFonts(page)
    await page.evaluate(async (label) => {
      const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
      toast({ kind: 'receipt', title: 'Marked sold', action: { label, onPress: () => {} } })
      toast({ kind: 'refusal', title: 'Nothing was paid for', body: 'An older refusal.' })
    }, press.action)
    const refusal = page.locator('.bn-toast', { hasText: 'An older refusal.' })
    await expect(refusal).toBeVisible()
    await settleMotion(page)
    await page.locator('.bn-toast-receipt button.bn-toast-action').click()
    await expect(page.locator('.bn-toast[data-leaving]')).toHaveCount(1)
    await page.clock.runFor(press.waitMs + 500)
    await settleMotion(page)
    await expect(page.locator('.bn-toast[data-leaving]'), 'the pressed toast left no box for a later toast to take').toHaveCount(1)
    await page.evaluate(async () => {
      const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
      toast({ kind: 'ok', title: 'Saved', ttlMs: 600_000 })
    })
    const later = page.locator('.bn-toast', { hasText: 'Saved' })
    await expect(later).toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    const [top, under] = [(await later.boundingBox())!, (await refusal.boundingBox())!]
    expect(top.y + top.height, 'the later toast took the pressed box under the standing refusal').toBeLessThanOrEqual(under.y)
  })
}

const sendToast = (page: Page, i: number, ttlMs: number) =>
  page.evaluate(
    async ([n, ttl]) => {
      const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
      toast({ kind: 'receipt', title: `Sold card ${n}`, body: 'Marked sold.', ttlMs: ttl, action: { label: 'Undo', kbd: 'U', onPress: () => {} } })
    },
    [i, ttlMs] as const,
  )

test('L2 shell: a toast expiring leaves the others where they are (S16)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto('/#/')
  await settleFonts(page)
  await sendToast(page, 1, 900)
  await sendToast(page, 2, 20000)
  const second = page.locator('.bn-toast', { hasText: 'Sold card 2' })
  await expect(second).toBeVisible()
  await settleMotion(page)
  const at = await second.boundingBox()
  /* an expired toast fades and keeps its box (`data-leaving`), so the expiry is the attribute, not the removal. */
  await expect(page.locator('.bn-toast', { hasText: 'Sold card 1' })).toHaveAttribute('data-leaving', 'true')
  await settleMotion(page)
  await afterPaint(page)
  expect(await second.boundingBox(), 'the second toast holds its place when the first expires').toEqual(at)
})

test('L2 shell: a toast past the fifth leaves the others where they are (S16)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto('/#/')
  await settleFonts(page)
  for (const i of [1, 2, 3, 4, 5]) await sendToast(page, i, 20000)
  const second = page.locator('.bn-toast', { hasText: 'Sold card 2' })
  await expect(second).toBeVisible()
  await settleMotion(page)
  const at = await second.boundingBox()
  await sendToast(page, 6, 20000)
  await page.waitForTimeout(600) // keep: asserts the second toast holds still for 600ms after a sixth
  expect(await second.boundingBox(), 'the sixth toast does not move the second').toEqual(at)
})

/* The banner stands over the page, so the page must be able to scroll its last lines out from under it. */
test('at 820 the offline banner leaves the last lines of a long page reachable', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  await page.goto(screen('gallery'))
  await settleFonts(page)
  await page.unroute(/\/status$/)
  await page.route(/\/status$/, (route) => route.abort())
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.bn-banner')).toBeVisible()
  await settleMotion(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await afterPaint(page)
  const under = await page.evaluate(() => {
    const banner = document.querySelector('.bn-banner')!.getBoundingClientRect()
    const words = document.createTreeWalker(document.querySelector('.bn-view')!, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const found: string[] = []
    for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
      if (node.textContent?.trim() === '' || !node.parentElement!.checkVisibility({ visibilityProperty: true })) continue
      range.selectNodeContents(node)
      const hit = [...range.getClientRects()].some((r) => r.width > 0 && r.left < banner.right && r.right > banner.left && r.top < banner.bottom && r.bottom > banner.top)
      if (hit) found.push(node.textContent!.trim().slice(0, 40))
    }
    return found
  })
  expect(under, 'at the end of the page the banner still covers these words').toEqual([])
  /* The server comes back with the window standing in the banner's room: nothing moves, and the room goes once he scrolls clear. */
  const view = page.locator('.bn-view')
  const stands = () => view.evaluate((el) => ({ scroll: window.scrollY, top: el.getBoundingClientRect().top }))
  const before = await stands()
  await serverBack(page)
  await afterPaint(page)
  expect(await stands(), 'the page moved when the banner went').toEqual(before)
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(view, 'the room stays after the scroll has cleared it').toHaveCSS('padding-bottom', '0px')
})

/* Each failed try answers with the same toast after the pressed one has faded. It takes that one's place, so the press
   does not climb away from the pointer. An older refusal
   stands under it, so the pressed toast's box is not the last one in the stack to go. */
test('L2 shell: a Try Again that fails again stands where it stood', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await page.goto('/#/')
  await settleFonts(page)
  await page.evaluate(async () => {
    const { toast } = await import(/* @vite-ignore */ ['/src/kit', 'toast.tsx'].join('/'))
    let tries = 0
    const failed = () =>
      toast({
        kind: 'refusal',
        title: 'Could not read your boxes',
        body: `Try ${tries} failed.`,
        action: {
          label: 'Try Again',
          onPress: () => {
            tries += 1
            window.setTimeout(failed, 400)
          },
        },
      })
    toast({ kind: 'refusal', title: 'Nothing was paid for', body: 'An older refusal.' })
    failed()
  })
  const press = page.locator('.bn-toast:not([data-leaving]) button.bn-toast-action')
  await expect(press).toBeVisible()
  await settleMotion(page)
  const older = page.locator('.bn-toast', { hasText: 'An older refusal.' })
  const [at, under] = [await press.boundingBox(), await older.boundingBox()]
  for (const n of [1, 2]) {
    await press.click()
    await expect(page.locator('.bn-toast:not([data-leaving])', { hasText: `Try ${n} failed.` })).toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    expect.soft(await press.boundingBox(), `after failed try ${n} the press has moved`).toEqual(at)
    expect.soft(await older.boundingBox(), `failed try ${n} moved the older refusal`).toEqual(under)
  }
})

/* A FACE THAT ARRIVES LATE MOVES NOTHING. The web faces are `font-display: optional`: a face not ready for
   first paint is never swapped in, so the page keeps what its stack drew first. The case holds every font
   file until it lets them go, draws one probe line in each of the three stacks, and measures it before and
   after the files land. The boxes must be the same, and no layout-shift entry may follow the release. The
   outcome is the same on every platform, whatever fallback face the system supplies. */
test('L2 shell: web fonts arriving late move nothing (S17)', async ({ page }) => {
  let release: () => void = () => {}
  const gate = new Promise<void>((done) => {
    release = done
  })
  await page.route(/\.woff2(\?|$)/, async (route) => {
    await gate
    await route.fallback()
  })
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 1000 })
  /* `load` waits on the held files (a preload is a load blocker), so the case waits for the commit. */
  await page.goto('/#/', { waitUntil: 'commit' })
  await expect(page.locator('.bn-shell-main')).toBeVisible()
  const read = () =>
    page.evaluate(() => {
      const out: Record<string, { w: number; h: number }> = {}
      for (const [name, weight] of [['display', 700], ['ui', 400], ['ui-bold', 700], ['mono', 400]] as const) {
        let probe = document.getElementById(`l2-${name}`)
        if (probe === null) {
          probe = document.createElement('span')
          probe.id = `l2-${name}`
          probe.textContent = 'Charizard ex 006/165 Near Mint Holo, 12 copies, $12.50 market price'
          probe.style.cssText = `position:absolute;left:0;top:0;white-space:nowrap;font-size:14px;font-weight:${weight};font-family:var(--bn-font-${name.replace('-bold', '')})`
          document.body.append(probe)
        }
        const r = probe.getBoundingClientRect()
        out[name] = { w: r.width, h: r.height }
      }
      return out
    })
  const before = await read()
  /* Past the block period, so a face that lands now would be a late one. */
  await page.waitForTimeout(500) // keep: the block period is a real 100ms+ duration; a face landing after it is a late one
  const mark = await markNow(page)
  release()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500) // keep: asserts no probe line moves after the face lands
  const after = await read()
  const moved = (await readShifts(page)).shifts.filter((x) => x.at >= mark)
  const off = Object.keys(before)
    .filter((k) => Math.abs(after[k]!.w - before[k]!.w) > 0.01 || Math.abs(after[k]!.h - before[k]!.h) > 0.01)
    .map((k) => `${k} ${before[k]!.w}x${before[k]!.h} to ${after[k]!.w}x${after[k]!.h}`)
  expect(off, 'a probe line changes box when the web face lands').toEqual([])
  expect(sumOf(moved), describeShifts(moved)).toBe(0)
})

/** One shipped sale, so Sales draws its totals, its podium and the shelf. */
async function oneSale(page: Page): Promise<void> {
  const order = {
    key: 'TCGplayer:ORD-1', source: 'TCGplayer', number: 'ORD-1', placed_at: '2026-09-10T10:00:00+00:00', status: 'Shipped',
    first_seen: '2026-09-10T10:05:00+00:00', changed_at: null, buyer: 'Ada', wanted: 1, recorded: 1, open: false, terminal: true, progress: [],
    lines: [{ sku: '9100001', quantity: 1, name: 'Charizard ex', number: '006', printing: 'Holo', condition: 'Near Mint', rarity: 'Rare', unit_price: '12.50', kind: null }],
  }
  await page.route(/\/orders$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: '1 order', orders: [order], resolution: { orders: [], counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 } } }) }),
  )
}

test('L2 shell: a Sales podium thumbnail arriving moves nothing (S18)', async ({ page }) => {
  const STOCK = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  await page.route(STOCK, async (route) => {
    await new Promise((r) => setTimeout(r, 2000)) // keep: stubbed answer held 2000 ms on purpose, a latency fixture
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>' })
  })
  await oneSale(page)
  await page.route(/\/skus\/photos\?/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ photos: {}, stock_photos: { '9100001': STOCK } }) }),
  )
  await pricedShelf(page)
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto(`/#/revenue`)
  await expect(page.locator('.revenue-podium .revenue-tile').first()).toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  const mark = await markNow(page)
  await expect(page.locator('.revenue-podium .bn-thumb-img').first()).toBeVisible({ timeout: 8000 })
  await page.waitForTimeout(600) // keep: asserts nothing moves for 600ms after the thumbnail lands
  const moved = (await readShifts(page)).shifts.filter((s) => s.at >= mark)
  expect(sumOf(moved), describeShifts(moved)).toBe(0)
})

/* The shelf says two notes on readings left off, one or none, and ends at the same place in each. */
const LEFT_OFF = [
  { name: 'one recent reading', seed: { recentLeftOff: true }, says: ['1 recent reading left off'] },
  { name: 'no reading', seed: {}, says: [] },
  { name: 'one early and one recent reading', seed: { earlyLeftOff: true, recentLeftOff: true }, says: ['1 early reading left off', '1 recent reading left off'] },
]
for (const state of LEFT_OFF) for (const width of [1440, 820]) {
  test(`held frame: the Sales shelf with ${state.name} left off moves nothing when it lands, at ${width}`, async ({ page }) => {
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    await oneSale(page)
    await pricedShelf(page, state.seed)
    await page.route(/\/pipeline\/holdings-value(\?|$)/, async (route) => {
      await held
      await route.fallback()
    })
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('revenue'))
    const shelf = page.locator('.revenue-shelf')
    /* The shelf's own height, and how far down it its lowest content ends: a shelf stretched by
       its row keeps the first while the second moves. */
    const size = () =>
      shelf.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const ends = Array.from(el.querySelectorAll('*'), (child) => child.getBoundingClientRect())
          .filter((r) => r.height > 0)
          .map((r) => r.bottom - box.top)
        return { height: box.height, end: Math.max(...ends) }
      })
    const hold = shelf.locator('.revenue-shelf-hold')
    await expect(hold, 'the shelf read is still out').toHaveCount(1)
    await expect(page.locator('.revenue-podium .revenue-tile').first()).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const before = await size()
    release()
    await expect(shelf).toContainText('2 sealed')
    await expect(hold).toHaveCount(0)
    for (const says of state.says) await expect(shelf).toContainText(says)
    if (state.says.length === 0) await expect(shelf).not.toContainText('left off')
    await afterPaint(page)
    const after = await size()
    expect(Math.abs(after.end - before.end), `the shelf's content ended at ${before.end}px loading and ${after.end}px loaded`).toBeLessThan(1)
    expect(Math.abs(after.height - before.height), `the shelf was ${before.height}px tall loading and ${after.height}px loaded`).toBeLessThan(1)
  })
}

test('L2 shell: the Fulfiller column does not animate its width (S19)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto('/#/fulfillment')
  const column = page.locator('.ff-column')
  await expect(column).toBeVisible()
  const props = await column.evaluate((el) => getComputedStyle(el).transitionProperty)
  expect(props, 'a layout transition moves the content on every frame').not.toMatch(/max-width|width|height|margin|padding/)
})


/* A SALE NEVER MOVES THE CARD HEADER (D313). The sale press sits in the location panel; the Sold chip it
   draws in the header's facts row used to wrap onto a line of its own and push the stats, the photo and
   the panel down by one line. `wide` is Verdana with the web fonts blocked, the face that wraps on Linux.
   The chip set is a foil finish and a rarity, beside a set name long enough to fill the row, the one place a
   chip arriving wraps. The sidebar is open (it narrows the header); the facts row must stay one pill tall. */
const HERO_PARTS = ['.browse-hero-head', '.browse-hero-sub', '.browse-hero-side', '.browse-photo-frame', '.card-locations'] as const
const HINT = 'Spiritforged Unleashed'
const FOIL_LISTING = { name: 'Volcanion', number: '047', printed_total: '221', finish: 'Foil' }
for (const width of [1440, 820]) for (const wide of [false, true]) {
  test(`held frame: marking a copy sold and undoing it moves nothing in the card header${wide ? ', wide face' : ''}, at ${width}`, async ({ page }) => {
    test.setTimeout(120_000)
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    await l1Inventory(page)
    /* The sidebar open narrows the header, which is where the chip wraps; seeded before first paint. */
    await page.addInitScript((value) => {
      try {
        /* eslint-disable-next-line no-restricted-syntax -- seeding the shell's own device key, as `page-edge.spec.ts:withRail` does. */
        window.localStorage.setItem('banchi.rail', value)
      } catch {
        /* unreadable storage reads as never chosen */
      }
    }, 'wide')
    const mine = L1_CARDS['2/1'] as Record<string, unknown>
    const kept = { listing: null, ...mine }
    /* A card with a SKU draws its finish pill from the SKU's printing, so the claim stays empty. */
    Object.assign(mine, { metadata_finish: null, listing: FOIL_LISTING, rarity_claim: ['Common'], game: 'riftbound', number: '047', printed_total: '221' })
    try {
      const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      await page.route(/\/inventory\/2\/1\/sold$/, (route) => {
        const undo = (route.request().postDataJSON() as { undo?: boolean } | null)?.undo === true
        mine.state = undo ? 'identified' : 'sold'
        return json(route, { position: '2/1', box: 2, index: 1, undone: undo, state: mine.state, previous_state: undo ? 'sold' : 'identified', restores_to: undo ? null : 'identified', listing: null, card: null })
      })
      await setViewport(page, { width, height: 1000 })
      const read = () =>
        page.evaluate((sels) => sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [s, r.x, r.y, r.width, r.height] : [s] }), [...HERO_PARTS])
      const oneRow = () =>
        page.evaluate(() => {
          const sub = document.querySelector('.browse-hero-sub')?.getBoundingClientRect().height ?? 0
          const pill = document.querySelector('.browse-hero-sub .bn-pill')?.getBoundingClientRect().height ?? -1
          return Math.abs(sub - pill) < 1
        })
      const bad: string[] = []
      {
        mine.state = 'identified'
        mine.set_hint = HINT
        await page.goto('about:blank')
        await page.goto(screen('inventory'))
        /* The page starts at the top, and the box click's own scroll-into-view is pinned back to the top, so
           the header is read at rest. Whether a press scrolls the page is owned by the case below
           ("with the control clipped at the bottom edge"), which measures scrollY itself. */
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.locator('.browse-boxcell', { hasText: 'SV commons' }).click()
        await expect(page.locator('.card-locations').first()).toBeVisible()
        await page.evaluate(() => window.scrollTo(0, 0))
        await settleFonts(page)
        await settleMotion(page)
        await afterPaint(page)
        const before = await read()
        if (!(await oneRow())) bad.push('before: the facts row is not one pill tall')
        await page.getByRole('button', { name: /Mark Sold/ }).first().click()
        await expect(page.locator('.browse-hero-sub')).toContainText('Sold')
        await settleMotion(page)
        await afterPaint(page)
        if (JSON.stringify(await read()) !== JSON.stringify(before)) bad.push('sale')
        if (!(await oneRow())) bad.push('sale: the facts row is not one pill tall')
        await page.getByRole('button', { name: /^Undo/ }).first().click()
        await expect(page.locator('.browse-hero-sub')).not.toContainText('Sold')
        await settleMotion(page)
        await afterPaint(page)
        if (JSON.stringify(await read()) !== JSON.stringify(before)) bad.push('undo')
        if (!(await oneRow())) bad.push('undo: the facts row is not one pill tall')
      }
      expect(bad, 'these moved the card header').toEqual([])
    } finally {
      Object.assign(mine, kept)
    }
  })
}

/* A SCROLLED PAGE HOLDS ITS SCROLL THROUGH A SALE AND ITS UNDO (D313). The person scrolls down until
   the Mark sold control is in view, then presses it. The control is in view, so the press needs no
   scroll of its own: any change in scrollY, or in the header's boxes, is the page moving. The
   sale case above used to read the page at whatever scroll the box click left it at; this case owns
   the scroll check. */
for (const width of [1440, 820]) for (const wide of [false, true]) {
  test(`held frame: marking a copy sold and undoing it, with the control clipped at the bottom edge, moves neither the scroll nor the card header, ${wide ? 'wide face, ' : ''}at ${width}`, async ({ page }) => {
    test.setTimeout(120_000)
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    await l1Inventory(page)
    /* The sidebar open narrows the header, which is where the chip wraps; seeded before first paint. */
    await page.addInitScript((value) => {
      try {
        /* eslint-disable-next-line no-restricted-syntax -- seeding the shell's own device key, as `page-edge.spec.ts:withRail` does. */
        window.localStorage.setItem('banchi.rail', value)
      } catch {
        /* unreadable storage reads as never chosen */
      }
    }, 'wide')
    const mine = L1_CARDS['2/1'] as Record<string, unknown>
    const kept = { listing: null, ...mine }
    Object.assign(mine, { state: 'identified', set_hint: HINT, metadata_finish: null, listing: FOIL_LISTING, rarity_claim: ['Common'], game: 'riftbound', number: '047', printed_total: '221' })
    try {
      const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      await page.route(/\/inventory\/2\/1\/sold$/, (route) => {
        const undo = (route.request().postDataJSON() as { undo?: boolean } | null)?.undo === true
        mine.state = undo ? 'identified' : 'sold'
        return json(route, { position: '2/1', box: 2, index: 1, undone: undo, state: mine.state, previous_state: undo ? 'sold' : 'identified', restores_to: undo ? null : 'identified', listing: null, card: null })
      })
      await setViewport(page, { width, height: 1000 })
      await page.goto(screen('inventory'))
      await page.locator('.browse-boxcell', { hasText: 'SV commons' }).click()
      await expect(page.locator('.card-locations').first()).toBeVisible()
      await settleFonts(page)
      await settleMotion(page)
      await afterPaint(page)
      /* Wave 2 capitalised the label ("Mark Sold"), so the name is matched without case. */
      const sell = page.getByRole('button', { name: /Mark sold/i }).first()
      /* The control sits at page y `at`. The window is made short enough that only its top 24px show at scroll 0. */
      await page.evaluate(() => window.scrollTo(0, 0))
      /* The control is briefly unplaced (top 0) while the card settles, so wait for a real position before sizing. */
      let at = 0
      await expect.poll(async () => { at = await sell.evaluate((el) => el.getBoundingClientRect().top + window.scrollY); return at }, { message: 'the control never got a position' }).toBeGreaterThan(100)
      const h = Math.round(at) + 24
      await setViewport(page, { width, height: h })
      await page.evaluate(() => window.scrollTo(0, 0))
      await settleMotion(page)
      await afterPaint(page)
      expect(await page.evaluate(() => window.scrollY), 'the page scrolled before the press').toBe(0)
      const clipped = () => sell.evaluate((el) => Math.round(el.getBoundingClientRect().top))
      await expect.poll(clipped, { message: 'the control never settled at the bottom edge' }).toBeGreaterThan(h - 40)
      expect(await clipped(), 'the control is not clipped at the bottom edge').toBeLessThan(h)
      /* The visible center of a control, and whether the element at that point is the control itself. */
      const center = (el: Element) => {
        const b = el.getBoundingClientRect()
        const x = b.left + b.width / 2
        const y = (Math.max(b.top, 0) + Math.min(b.bottom, window.innerHeight)) / 2
        return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }
      }
      /* The press waits until the control is the element under its visible center, then a real mouse click lands there. */
      const press = async (btn: typeof sell, what: string) => {
        await expect.poll(async () => (await btn.evaluate(center)).hit, { message: `${what} is covered at the bottom edge, so a press would land on something else` }).toBe(true)
        const p = await btn.evaluate(center)
        await page.mouse.click(p.x, p.y)
      }
      const read = () =>
        page.evaluate((sels) => ({
          y: Math.round(window.scrollY),
          boxes: sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [s, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : [s] }),
        }), [...HERO_PARTS])
      const oneRow = () =>
        page.evaluate(() => {
          const sub = document.querySelector('.browse-hero-sub')?.getBoundingClientRect().height ?? 0
          const pill = document.querySelector('.browse-hero-sub .bn-pill')?.getBoundingClientRect().height ?? -1
          return Math.abs(sub - pill) < 1
        })
      const before = await read()
      const bad: string[] = []
      if (!(await oneRow())) bad.push('before: the facts row is not one pill tall')
      const subText = () => page.locator('.browse-hero-sub').innerText()
      await press(sell, 'Mark sold')
      /* A press that does not register fails the case by name, before any move is read: a missed press is never a pass. */
      const sold = await expect.poll(subText, { timeout: 5000 }).toContain('Sold').then(() => true).catch(() => false)
      expect(sold, 'the sale did not register: the Mark sold press never showed Sold').toBe(true)
      await settleMotion(page)
      await afterPaint(page)
      const afterSale = await read()
      if (JSON.stringify(afterSale) !== JSON.stringify(before)) bad.push(`sale ${JSON.stringify(afterSale)}`)
      if (!(await oneRow())) bad.push('sale: the facts row is not one pill tall')
      /* The Undo holds focus after a sale (the card hands it there, for a keyboard user), so Enter presses it. A
         mouse press at the bottom edge can land on the receipt toast, which carries the same Undo action. */
      await page.keyboard.press('Enter')
      const undone = await expect.poll(subText, { timeout: 5000 }).not.toContain('Sold').then(() => true).catch(() => false)
      expect(undone, 'the undo did not register: Sold stayed on the card header').toBe(true)
      await settleMotion(page)
      await afterPaint(page)
      const afterUndo = await read()
      if (JSON.stringify(afterUndo) !== JSON.stringify(before)) bad.push(`undo ${JSON.stringify(afterUndo)}`)
      if (!(await oneRow())) bad.push('undo: the facts row is not one pill tall')
      expect(bad, `these moved the page or the card header (before ${JSON.stringify(before)})`).toEqual([])
    } finally {
      Object.assign(mine, kept)
    }
  })
}

/* ORDERS: A SALE AND ITS UNDO MOVE NOTHING THE PERSON DID NOT MOVE (D313). The list leads with the
   buyers whose every owed copy is in the boxes (D296), so readiness is a sort key a sale can change.
   The sale takes Ada's one copy and leaves her owing one with none on hand: no longer ready. The undo
   gives it back: ready again, the "a buyer becomes ready" case. Neither re-sorts the rows; the order
   is retaken only on the next sort, filter or search press. The headline's figures change, and its
   stats, the filter bar with Walk in it, and every row keep their boxes. `wide` is Verdana with the
   web fonts blocked. */
const ORDERS_PARTS = ['.bn-verdict', '.orders-headline .bn-stat:nth-child(4)', '.orders-filterbar', '.orders-walkall', '.orders-buyers-panel', '.orders-panel'] as const
for (const width of [1440, 820]) for (const wide of [false, true]) {
  test(`held frame: a sale and its undo on Orders move no row, no stat and no press${wide ? ', wide face' : ''}, at ${width}`, async ({ page }) => {
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    await l1Orders(page)
    const ready = severalOrders()
    const sold = severalOrders()
    sold.orders[0] = order({ wanted: 2, recorded: 1 })
    sold.resolution.orders[0] = {
      key: sold.orders[0].key,
      number: sold.orders[0].number,
      complete: false,
      outstanding: 1,
      lines: [line({ reason: 'no_copies_on_hand', owed: 1, outstanding: 1, on_hand: 0, picks: [], fulfilled: 0 })],
    }
    let afterSale = false
    const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(/\/orders$/, (route) => json(route, afterSale ? sold : ready))
    await page.route(/\/orders\/pull$/, (route) => {
      const undo = (route.request().postDataJSON() as { undo?: boolean } | null)?.undo === true
      afterSale = !undo
      return json(route, { undone: undo, order_key: ready.orders[0]!.key, sku: '9191486', newly: undo ? -1 : 1, recorded: undo ? 0 : 1, outstanding: undo ? 1 : 0, places: [], sales: [] })
    })
    await setViewport(page, { width, height: 1000 })
    const read = () =>
      page.evaluate((sels) => {
        const boxes = sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [s, r.x, r.y, r.width, r.height] : [s] })
        const rows = [...document.querySelectorAll('.orders-index-row')].map((row) => { const r = row.getBoundingClientRect(); return [row.querySelector('.orders-index-number')?.textContent, r.x, r.y] })
        return JSON.stringify([boxes, rows])
      }, [...ORDERS_PARTS])
    const pickFigure = page.locator('.orders-headline .bn-stat').nth(2).locator('.bn-stat-value')
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-walk-list')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const before = await read()
    const was = await pickFigure.textContent()
    const bad: string[] = []
    await page.getByRole('button', { name: /Mark Sold/ }).first().click()
    await expect(pickFigure).not.toHaveText(was ?? '')
    await settleMotion(page)
    if ((await read()) !== before) bad.push('sale')
    await page.getByRole('button', { name: /^Undo/ }).first().click()
    await expect(pickFigure).toHaveText(was ?? '')
    await settleMotion(page)
    if ((await read()) !== before) bad.push('undo, the buyer ready again')
    expect(bad, 'these moved something the person did not move').toEqual([])
  })
}

/* ORDERS: THE STRIP, THE HERO AND THE PANEL HOLD THEIR FRAMES (D313). The walk draws the open buyer's
   photographs in a strip over Inventory's card view. Opening a buyer, stepping to the next one, a sale
   and its undo move none of the three until the person moves them: while the plan is out the old buyer
   stands in the same boxes, and a sale or an undo leaves every box where it was. The plan here has
   three takes for every buyer, so the strip is drawn. `wide` is Verdana with the web fonts blocked. */
const STRIP_PARTS = ['.orders-strip', '.orders-cardcol .browse-band', '.orders-cardcol .browse-photo-frame', '.orders-panel', '.orders-pick-nav'] as const
for (const width of [1440, 820]) for (const wide of [false, true]) {
  const via = (name: string) => `held frame: ${name}${wide ? ', wide face' : ''}, at ${width}`
  const stripScreen = async (page: Page): Promise<{ gate: Gate; boxes: () => Promise<string> }> => {
    if (wide) {
      await page.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort())
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style')
          st.textContent = '*{font-family:Verdana,sans-serif !important}'
          document.head.append(st)
        })
      })
    }
    await seedPopulatedOrders(page)
    const gate: Gate = { on: false, served: 0 }
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      if (gate.on) await new Promise((r) => setTimeout(r, READ_MS)) // keep: stubbed answer held READ_MS ms on purpose, a latency fixture
      gate.served += 1
      const plan = severalOrdersWalkPlan()
      const stop = plan.stops[0]!
      stop.takes = [0, 1, 2].map((i) => ({ ...stop.takes[0]!, sku: `919148${i}` }))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) })
    })
    await setViewport(page, { width, height: 1000 })
    await watchShifts(page)
    const boxes = () =>
      page.evaluate((sels) => JSON.stringify(sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [s, r.x, r.y + window.scrollY, r.width, r.height] : [s] })), [...STRIP_PARTS])
    return { gate, boxes }
  }

  for (const [name, press] of [
    ['opening a buyer', (page: Page) => page.getByRole('button', { name: 'Grace Hopper' }).first().click()],
    ['stepping to the next buyer', (page: Page) => page.keyboard.press('ArrowDown')],
  ] as const) {
    test(via(`${name} holds the strip, the hero and the panel until the plan lands`), async ({ page }) => {
      const { gate, boxes } = await stripScreen(page)
      await page.goto(screen('orders'))
      await expect(page.locator('.orders-strip')).toBeVisible()
      await settleFonts(page)
      await settleMotion(page)
      const before = await boxes()
      const r = await heldPress(page, gate, async () => {
        await press(page)
        await page.waitForTimeout(250) // keep: asserts no box moves for 250ms while the plan is out
        expect(await boxes(), 'a box moved while the plan was out').toBe(before)
      })
      expectHeld(r, 0.001)
    })
  }

  test(via('a sale and its undo move neither the strip, the hero nor the panel'), async ({ page }) => {
    const { boxes } = await stripScreen(page)
    await page.route(/\/orders\/pull$/, (route) => {
      const undo = (route.request().postDataJSON() as { undo?: boolean } | null)?.undo === true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ undone: undo, order_key: severalOrders().orders[0]!.key, sku: '9191480', newly: undo ? -1 : 1, recorded: undo ? 0 : 1, outstanding: undo ? 1 : 0, places: [], sales: [] }) })
    })
    await page.goto(screen('orders'))
    await expect(page.locator('.orders-strip')).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const before = await boxes()
    const bad: string[] = []
    await page.getByRole('button', { name: /Mark Sold/ }).first().click()
    await expect(page.locator('.orders-strip-card.is-done').first()).toBeVisible()
    await settleMotion(page)
    if ((await boxes()) !== before) bad.push('sale')
    await page.getByRole('button', { name: /^Undo/ }).first().click()
    await expect(page.locator('.orders-strip-card.is-done')).toHaveCount(0)
    await settleMotion(page)
    if ((await boxes()) !== before) bad.push('undo')
    expect(bad, 'these moved something the person did not move').toEqual([])
  })
}

/* A TICKING COUNTER MOVES NOTHING (D313). The Capture head's "matched" counter ticks while the free reader
   runs. Its number grows 9 -> 10 -> 99 -> 100 -> 1000 and every step is a poll answer, never a press, so
   the browser's own layout-shift entries over the ticks sum to zero. */
test('ticking: the Capture head\'s matched counter shifts nothing as its number grows a digit', async ({ page }) => {
  const sweep = await stubMatched(page, 12, { matchedHere: 9 })
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 1000 })
  await page.goto(screen('capture'))
  await settleFonts(page)
  const value = page.locator('.capture-odo .bn-stat').filter({ hasText: 'matched' }).locator('.bn-stat-value')
  await expect(value).toHaveText('9')
  const mark = await markNow(page)
  for (const next of [10, 99, 100, 1000]) {
    sweep.matchedHere = next
    await expect(value).toHaveText(String(next), { timeout: 8_000 }) // keep: waits one 3s poll tick per step
  }
  const shifts = (await readShifts(page)).shifts.filter((s) => s.at >= mark)
  expect(sumOf(shifts), describeShifts(shifts)).toBe(0)
})

/* IMAGE SHIFT, PER SITE. An `<img>` with no size of its own draws nothing until its bytes land, so
 * whatever sits after it moves when they do. This probe holds every photograph answer until it
 * releases one card-shaped image. Movement is read in document coordinates, so scroll anchoring
 * cannot hide it. */
const CARD_SHAPED =
  '<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 540 960"><rect width="540" height="960" fill="#6b6b75"/></svg>'

/** Every photograph answer the page asks for, held open until the probe answers it. Only `image`
 *  requests are held, so no script or read waits here. */
async function holdPhotos(page: Page): Promise<Held[]> {
  const held: Held[] = []
  await page.route(
    (url) => /\.(png|jpe?g|webp|gif|svg)$|\/(photo|assets)\//.test(url.pathname) || url.hostname === 'tcgplayer-cdn.tcgplayer.com',
    async (route) => {
      if (route.request().resourceType() !== 'image') return route.fallback()
      held.push({ url: route.request().url(), route })
    },
  )
  return held
}

type Held = { url: string; route: Route }

/** Answers one held photograph with the card-shaped image. */
const answer = (held: Held): Promise<void> => held.route.fulfill({ status: 200, contentType: 'image/svg+xml', body: CARD_SHAPED })

type FrameRead = { found: boolean; loaded: boolean; h: number; tops: (number | null)[] }

/** The image's box, and the top (document coordinates) of every visible element after it in the
 *  document that is neither its ancestor nor inside it. The element list is taken once, on the first read. */
function readFrame(page: Page, selector: string, at: number): Promise<FrameRead> {
  return page.evaluate(([sel, index]) => {
    const w = window as unknown as { __imageSiteAfter?: Element[] }
    const img = document.querySelectorAll<HTMLImageElement>(sel).item(index)
    if (img === null) return { found: false, loaded: false, h: 0, tops: [] }
    if (w.__imageSiteAfter === undefined) {
      w.__imageSiteAfter = Array.from(document.body.querySelectorAll('*')).filter(
        (el) => !img.contains(el) && !el.contains(img) && (img.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      )
    }
    const tops = w.__imageSiteAfter.map((el) => {
      if (!el.isConnected || getComputedStyle(el).position === 'fixed') return null
      const r = el.getBoundingClientRect()
      return r.height > 0 ? r.top + window.scrollY : null
    })
    return { found: true, loaded: img.complete && img.naturalWidth > 0, h: img.getBoundingClientRect().height, tops }
  }, [selector, at] as const)
}

/** The largest move, in px, of any element that was after the image and is still on the page. */
function movedPx(before: FrameRead, after: FrameRead): number {
  let moved = 0
  before.tops.forEach((top, i) => {
    const next = after.tops[i]
    if (top !== null && next !== undefined && next !== null) moved = Math.max(moved, Math.abs(next - top))
  })
  return Math.round(moved)
}

/** One photograph site: how to reach the state that draws it, and which `<img>` it is. */
type ImageSite = { site: string; open: (page: Page) => Promise<void>; img: string; at?: number }

/** The box's first card is the one the panel opens on. The shell's card fixture has no
 *  `photo_reclaimed_at`, which reads as reclaimed, so this re-answers the box with the field null. */
async function openInventoryBox(page: Page): Promise<void> {
  await l1Inventory(page)
  await page.route(/\/inventory\/(\d+)$/, (route) => {
    const box = Number(/\/inventory\/(\d+)$/.exec(route.request().url())?.[1])
    const cards = Object.fromEntries(
      Object.entries(L1_CARDS).filter(([, c]) => c.box === box).map(([key, c]) => [key, { ...c, photo_reclaimed_at: null }]),
    )
    return json(route, { version: 2, cards, listings: {} })
  })
  await page.goto(screen('inventory'))
  await page.locator('.browse-boxcell', { hasText: 'SV commons' }).click()
  await expect(page.locator('.card-locations').first()).toBeVisible()
}

/** One priced row. The populated seed leaves `image_url` undefined, so this row carries `null`. */
async function openPricing(page: Page): Promise<void> {
  const row = { ...pricingRow('8608859', 'Articuno', '22.03', '21.98', { box: 2, index: 1, label: 'Box 2, Section 1, Card 1', cid: 'a'.repeat(64), capture_id: 'cap-2-1' }), image_url: null }
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ runs: [], roster: [], skus: [row], written_at: {}, skipped: [], asked: [], threshold: '0.49', floor: '0.49' }),
    }),
  )
  await page.goto(screen('pricing'))
  await expect(page.locator('.pricing-row').first()).toBeVisible()
}

/** Opens the priced row's photo sheet, which draws `SheetPhoto`. */
async function openPricingSheet(page: Page): Promise<void> {
  await openPricing(page)
  await page.locator('.pricing-thumb').first().click()
  await expect(page.locator('.pricing-photo img').first()).toBeAttached()
}

/** The Fulfiller's list with the populated orders, and its first copy marked as photographed. */
async function openFulfiller(page: Page): Promise<void> {
  await seedPopulatedOrders(page)
  const plan = JSON.stringify(severalOrdersWalkPlan()).replace('"has_photo":false', '"has_photo":true').replace('"cid":null', `"cid":"${'a'.repeat(64)}"`)
  await page.route(/\/orders\/walk-plan$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: plan }))
  await page.goto(screen('fulfillment'))
  await expect(page.locator('.ff-column').first()).toBeVisible()
}

/** The Fulfiller's first card chosen, so its photograph is drawn. */
async function openFulfillerCard(page: Page): Promise<void> {
  await openFulfiller(page)
  /* The boxes arrive shut, and the card's row is inside one. They are waited for first, so the loop never runs before they draw. */
  await expect(page.locator('.ff-box-head').first()).toBeVisible()
  const heads = page.locator('.ff-box-head[aria-expanded="false"]')
  for (let guard = 0; guard < 40; guard += 1) {
    if ((await heads.count()) === 0) break
    await heads.first().click()
  }
  await page.getByRole('button', { name: 'Volcanion' }).first().click()
  await expect(page.locator('.fulfillment-photo').first()).toBeAttached()
}

/** The Fulfiller's chosen photograph, opened full size from its button. */
async function openFulfillerZoom(page: Page): Promise<void> {
  await openFulfillerCard(page)
  await page.locator('.ff-photo-btn').first().click()
  await expect(page.locator('.ff-zoom-img').first()).toBeAttached()
}

const IMAGE_SITES: readonly ImageSite[] = [
  { site: 'Fulfillment .ff-zoom-img', open: openFulfillerZoom, img: '.ff-zoom-img' },
  { site: 'Pricing SheetPhoto', open: openPricingSheet, img: '.pricing-photo img' },
]

for (const one of IMAGE_SITES) {
  for (const width of [1440, 820]) {
    test(`image: ${one.site} holds its frame while its photograph loads, at ${width}`, async ({ page }) => {
      test.setTimeout(120_000)
      const at = one.at ?? 0
      const photos = await holdPhotos(page)
      await setViewport(page, { width, height: 1000 })
      await one.open(page)
      await page.locator(one.img).nth(at).scrollIntoViewIfNeeded()
      await expect.poll(() => photos.length, { message: `${one.site}: no photograph request was held` }).toBeGreaterThan(0)
      /* THIS SITE'S OWN PHOTOGRAPH IS THE ONE THAT WAITS. Every other photograph is answered first and settles. */
      const own = await page.locator(one.img).nth(at).evaluate((e) => (e as HTMLImageElement).src)
      const ownRequest = photos.find((h) => h.url === own)
      expect(ownRequest, `${one.site}: its own photograph (${own}) was not one of the held requests`).toBeDefined()
      for (const h of photos) if (h !== ownRequest) await answer(h)
      await expect.poll(() => page.evaluate((src) => Array.from(document.images).every((i) => i.src === src || i.complete), own), { message: `${one.site}: the other photographs never settled` }).toBe(true)
      await settleFonts(page)
      await settleMotion(page)
      await afterPaint(page)
      const before = await readFrame(page, one.img, at)
      expect(before.found, `${one.site}: the image is not on the page`).toBe(true)
      expect(before.loaded, `${one.site}: the photograph loaded before the first read, so nothing was held`).toBe(false)
      await answer(ownRequest!)
      await expect.poll(async () => (await readFrame(page, one.img, at)).loaded, { message: `${one.site}: the photograph never loaded` }).toBe(true)
      await settleMotion(page)
      await afterPaint(page)
      const after = await readFrame(page, one.img, at)
      const moved = movedPx(before, after)
      expect(moved, `${one.site} moved content ${moved}px when its photograph loaded`).toBeLessThan(1)
    })
  }
}

/* THE PHOTOGRAPH'S OWN SHAPE. A 2:3 photograph (360x540) must end in a box of its own ratio once it loads, so a fixed
 * `9 / 16` box stretches it. The box is read after load and held to 1% of the photograph's natural ratio. */
const TALL_PHOTO =
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="540" viewBox="0 0 360 540"><rect width="360" height="540" fill="#6b6b75"/></svg>'

for (const one of IMAGE_SITES) {
  for (const width of [1440, 820]) {
    test(`image: ${one.site} keeps its own shape once its photograph loads, at ${width}`, async ({ page }) => {
      test.setTimeout(120_000)
      const at = one.at ?? 0
      const photos = await holdPhotos(page)
      await setViewport(page, { width, height: 1000 })
      await one.open(page)
      await page.locator(one.img).nth(at).scrollIntoViewIfNeeded()
      await expect.poll(() => photos.length, { message: `${one.site}: no photograph request was held` }).toBeGreaterThan(0)
      const own = await page.locator(one.img).nth(at).evaluate((e) => (e as HTMLImageElement).src)
      const ownRequest = photos.find((h) => h.url === own)
      expect(ownRequest, `${one.site}: its own photograph (${own}) was not one of the held requests`).toBeDefined()
      for (const h of photos) if (h !== ownRequest) await answer(h)
      await settleFonts(page)
      await settleMotion(page)
      await ownRequest!.route.fulfill({ status: 200, contentType: 'image/svg+xml', body: TALL_PHOTO })
      await expect.poll(async () => (await readFrame(page, one.img, at)).loaded, { message: `${one.site}: the 2:3 photograph never loaded` }).toBe(true)
      await settleMotion(page)
      await afterPaint(page)
      const shape = await page.locator(one.img).nth(at).evaluate((e) => {
        const img = e as HTMLImageElement
        const r = img.getBoundingClientRect()
        return { box: r.width / r.height, photo: img.naturalWidth / img.naturalHeight }
      })
      expect(
        Math.abs(shape.box - shape.photo) / shape.photo,
        `${one.site}: box ratio ${shape.box.toFixed(3)} against a photograph of ${shape.photo.toFixed(3)}`,
      ).toBeLessThan(0.01)
    })
  }
}

/* POSITIVE CONTROL FOR THE IMAGE PROBE. A 200px block above a pending photograph must move the frame measure the rows read. */
test('image probe control: a block above a pending photograph moves the measured frame', async ({ page }) => {
  test.setTimeout(120_000)
  const photos = await holdPhotos(page)
  await setViewport(page, { width: 1440, height: 1000 })
  await openInventoryBox(page)
  await page.getByRole('button', { name: 'Retire' }).first().click()
  const img = page.locator('.inventory-confirm-photo')
  await img.scrollIntoViewIfNeeded()
  await expect.poll(() => photos.length).toBeGreaterThan(0)
  await settleMotion(page)
  await afterPaint(page)
  const before = await readFrame(page, '.inventory-confirm-photo', 0)
  const own = await img.evaluate((e) => (e as HTMLImageElement).src)
  expect(before.loaded).toBe(false)
  await page.evaluate(() => {
    const spacer = document.createElement('div')
    spacer.style.height = '200px'
    document.querySelector('.inventory-confirm-photo')?.parentElement?.before(spacer)
  })
  await afterPaint(page)
  await answer(photos.find((h) => h.url === own)!)
  await expect.poll(async () => (await readFrame(page, '.inventory-confirm-photo', 0)).loaded).toBe(true)
  await settleMotion(page)
  await afterPaint(page)
  const after = await readFrame(page, '.inventory-confirm-photo', 0)
  expect(movedPx(before, after), 'the frame measure saw no move from a 200px block above the photograph').toBeGreaterThan(0)
})

/* A TYPED PRICE MOVES NO COLUMN (D313). The Send column is drawn while any row can carry a tick. A new copy that waits
 * for a tick stops waiting the moment a price is typed into it, so typing into the last waiting row used to take the column away and
 * shift every column right of it left by the column's width. The width is reserved by construction: with no live listing and one waiting
 * row (Articuno, filed under Needs you), the left edge of every column, in the caption and in each row, is the same before and after
 * the price is typed. Dunsparce goes at the rule, so the case also reads a row that never carried a tick. The Send column itself is
 * left out of the read: whether its header stays is not this case's claim. The From chip is left out too: at 820 it hugs the right edge
 * of its track, so its left edge follows its own text and is no column edge. The case sits here, not in pricing.spec.ts, because
 * `seedPopulatedPricing` states the whole state (it takes the group of a new copy as its fifth option). */
const COLUMN_PARTS = ['.pricing-thumb', '.pricing-id', '.pricing-col-market', '.pricing-col-low', '.pricing-col-range', '.pricing-col-trend', '.pricing-col-qty', '.pricing-col-price'] as const
async function columnLefts(page: Page): Promise<Record<string, number | null>> {
  return page.evaluate((parts) => {
    const left = (el: Element | null): number | null => (el === null ? null : el.getBoundingClientRect().left)
    const lefts: Record<string, number | null> = {}
    const caption = document.querySelector('.pricing-caption')!
    Array.from(caption.children)
      .filter((cell) => !cell.classList.contains('pricing-send'))
      .forEach((cell, at) => {
        lefts[`caption ${at} ${(cell.textContent ?? '').trim()}`] = left(cell)
      })
    for (const name of ['Articuno', 'Dunsparce']) {
      const row = Array.from(document.querySelectorAll('.pricing-row')).find((one) => one.querySelector(`input[aria-label^="Price for ${name}"]`) !== null)!
      for (const part of parts) lefts[`${name} ${part}`] = left(row.querySelector(part))
    }
    return lefts
  }, COLUMN_PARTS)
}
for (const width of [1440, 820]) {
  test(`pricing: typing a price into the last waiting row moves no other column, at ${width}`, async ({ page }) => {
    await seedPopulatedPricing(page, 0, undefined, [], { '8608859': 'needs_you', '8608459': 'at_rule' })
    /* A focused price field opens the history card, which reads the product's history. The read is refused: the case is about columns. */
    await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'refused', message: 'not asked for' } }) }),
    )
    await setViewport(page, { width, height: 1000 })
    await page.goto(screen('pricing'))
    const tick = page.getByRole('checkbox', { name: /^Send the new price for Articuno/ })
    await expect(tick, 'the last waiting row shows a tick').toBeVisible()
    await expect(page.getByRole('checkbox', { name: /^Send the new price for / }), 'it is the only row that shows one').toHaveCount(1)
    await settleFonts(page)
    await settleMotion(page)
    const before = await columnLefts(page)
    const field = page.getByRole('textbox', { name: /^Price for Articuno/ })
    await field.fill('19.99')
    await field.press('Tab')
    await expect(field).toHaveValue('19.99')
    await settleMotion(page)
    await afterPaint(page)
    const after = await columnLefts(page)
    expect(Object.keys(after), 'the same columns are drawn').toEqual(Object.keys(before))
    const moved = Object.keys(before).filter((key) => before[key] !== after[key] && !(before[key] !== null && after[key] !== null && Math.abs(before[key]! - after[key]!) < 0.5))
    expect(moved.map((key) => `${key}: ${before[key]}px to ${after[key]}px`), 'columns whose left edge moved when the price was typed').toEqual([])
  })
}


/* Two buyers want the last copy and neither line is short. A press sells it to one, which (with `leavesShort`) makes the
   other's line short, so the count pill and the missing card arrive after the press. With `oneBuyer` both orders are one
   buyer's. An undo puts the copy back. With `loner` a third buyer wants one card, the walk plan is for the orders asked,
   and Ada is opened with no Start Walk. Answers the walk's Mark Sold press. */
async function saleOfTheLastCopy(page: Page, width: number, leavesShort: boolean, closes = false, oneBuyer = false, loner = false): Promise<Locator> {
  let sold = false
  const base = severalOrders()
  const stop = severalOrdersWalkPlan().stops[0]!
  const keys = ['TCGplayer:ORD-A', 'TCGplayer:ORD-B', ...(loner ? ['TCGplayer:ORD-C'] : [])]
  const buyers = ['Ada Lovelace', oneBuyer ? 'Ada Lovelace' : 'Ben Franklin', 'Cara Nguyen']
  const world = () => {
    const resolved = keys.map((key, at) => {
      const number = key.split(':')[1]!
      const short = sold && at === 1 && leavesShort ? 1 : 0
      return {
        key,
        number,
        complete: closes && sold && at === 0,
        outstanding: short,
        lines: [line({ order: number, order_key: key, reason: short ? 'no_copies_on_hand' : 'resolved', wanted: 1, owed: sold && at === 0 ? 0 : 1, fulfilled: closes && sold && at === 0 ? 1 : sold ? 0 : 1, outstanding: short, on_hand: sold ? 0 : 1 })],
      }
    })
    /* `GET /orders`: with `closes`, the order whose every copy is recorded is `open: false` and is not resolved. */
    const rows = keys.map((key, at) => {
      const done = closes && sold && at === 0
      const progress = progressOf({ wanted: 1, recorded: done ? 1 : 0 })
      return order({ key, number: key.split(':')[1]!, buyer: buyers[at]!, lines: [line().line], recorded: done ? 1 : 0, open: !done, progress })
    })
    const open = resolved.filter((_, at) => rows[at]!.open)
    return { ...base, summary: `${keys.length} orders`, orders: rows, resolution: { ...base.resolution, orders: open } }
  }
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await seedPopulatedOrders(page)
  await page.route(/\/orders$/, (route) => json(route, world()))
  await page.route(/\/orders\/picks$/, (route) => json(route, { orders: world().resolution.orders }))
  await page.route(/\/orders\/walk-plan$/, (route) => {
    const asked = loner ? (route.request().postDataJSON() as { keys: string[] }).keys : keys
    const wants = keys.map((key, at) => ({ key, number: key.split(':')[1]!, buyer: buyers[at]!, owed: 1 }))
    const take = { ...stop.takes[0]!, wanted: 1, for: wants.filter((one) => asked.includes(one.key)) }
    return json(route, { ...severalOrdersWalkPlan(), stops: [{ ...stop, takes: [take] }], shortfall: [] })
  })
  await page.route(/\/orders\/pull$/, (route) => {
    const undo = (route.request().postDataJSON() as { undo?: boolean } | null)?.undo === true
    sold = !undo
    return json(route, { undone: undo, order_key: keys[0], sku: '9191486', newly: undo ? -1 : 1, recorded: undo ? 0 : 1, outstanding: undo ? 1 : 0, places: [], sales: [] })
  })

  await setViewport(page, { width, height: 1000 })
  await page.goto(screen('orders'))
  /* One buyer draws no Start Walk: opening them starts the walk. */
  if (oneBuyer || loner) await page.getByRole('button', { name: 'Ada Lovelace' }).first().click()
  else await page.getByRole('button', { name: /^start walk/i }).click()
  await expect(page.locator('.orders-walk-list')).toBeVisible()
  const sale = page.locator('.orders-cardcol .card-locations-row').getByRole('button', { name: /^Mark Sold/ }).first()
  await expect(sale).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
  await afterPaint(page)
  return sale
}

/* A SALE THAT CLOSES ADA'S ORDER IS DONE once the walk has drawn the plan asked for without it. The button gone is no
   proof: this mock's plan offers the sold copy again, so the press is back as soon as that plan lands. */
async function sellAndClose(page: Page, sale: Locator): Promise<void> {
  const replanned = page.waitForResponse((response) => /\/orders\/walk-plan$/.test(response.url()) && !(response.request().postDataJSON() as { keys: string[] }).keys.includes('TCGplayer:ORD-A'))
  await sale.click()
  await expect(page.getByText(/^Marked sold:/).first(), 'the sale reached the walk').toBeVisible()
  await replanned
  await expect(page.locator('.orders-cardcol'), 'the walk drew the plan without the closed order').not.toHaveAttribute('aria-busy', 'true')
}

/* A SALE THAT CREATES A MISSING LINE MOVES NOTHING ABOVE IT (D313). */
for (const width of [1440, 820]) {
  test(`held frame: a sale that leaves another buyer's line missing moves nothing above it, at ${width}`, async ({ page }) => {
    const sale = await saleOfTheLastCopy(page, width, true)
    const above = ['.orders-walk-head', '.orders-walk-list', '.orders-cardcol .browse-hero-head', '.orders-cardcol .card-locations-row']
    const corners = () =>
      page.evaluate((sels) => sels.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [s, Math.round(r.x), Math.round(r.y)] : [s] }), above)
    /* The press can start below the window: the person scrolls to it first, so the click itself scrolls nothing. */
    await sale.scrollIntoViewIfNeeded()
    await afterPaint(page)
    const before = await corners()
    expect(before.filter((one) => one.length !== 3), 'a watched element is not on the screen before the sale').toEqual([])

    await sale.click()
    await expect(page.locator('.orders-strip-missing'), 'the sale made a line missing').toContainText('1 not in boxes')
    await settleMotion(page)
    await afterPaint(page)
    expect(await corners(), 'these moved when the missing line arrived').toEqual(before)
    await expect(page.getByRole('region', { name: 'Missing cards' }), 'the new missing line is listed').toContainText('Ben Franklin')
  })
}

/* THE BUYER LIST STANDS UNDER THE WALK, AND THE WALK ENDS WITH THE MISSING CARDS (D313). The first row is the control:
   a sale that leaves no line short. Each of the two shapes, nothing short and one line short, is also run with the
   sold order closing, as `GET /orders` says it does once every copy is recorded. Only a push down is read: the sold walk row is itself 4px shorter than the
   unsold one, so every sale pulls the list up by that much. The card pane's head is read too, and no sale moves it at all. */
for (const [what, leavesShort, closes, oneBuyer] of [
  ['control: a sale that leaves no line missing', false, false],
  ['a sale that adds a missing card at the walk list’s end', true, false],
  ['a sale that closes its order and adds a missing card', true, true],
  ['a sale that closes its order with nothing short', false, true],
  ['a sale that closes one of one buyer’s two orders', false, true, true],
] as const) {
  for (const width of [1440, 820]) {
    test(`held frame: ${what} does not push the buyer list down, at ${width}`, async ({ page }) => {
      const sale = await saleOfTheLastCopy(page, width, leavesShort, closes, oneBuyer)
      const buyers = page.locator('.orders-buyers')
      /* One buyer at 820 is walking with no list beside the walk, so only the pane is read there. */
      const listStands = !(oneBuyer && width === 820)
      await expect(buyers, 'the buyer list stands or not before the sale').toBeVisible({ visible: listStands })
      /* Page coordinates: the rail is sticky and the press may scroll. */
      const top = () => buyers.evaluate((node) => Math.round(node.getBoundingClientRect().y + window.scrollY))
      const head = page.locator('.orders-cardcol .browse-hero-head')
      await expect(head, 'the card pane is on the screen before the sale').toBeVisible()
      const headTop = () => head.evaluate((node) => Math.round(node.getBoundingClientRect().y + window.scrollY))
      const before = await top()
      const headBefore = await headTop()
      if (closes) await sellAndClose(page, sale)
      else {
        await sale.click()
        await expect(sale, 'the sale reached the walk').toHaveCount(0)
      }
      if (leavesShort) await expect(page.getByRole('region', { name: 'Missing cards' })).toContainText('Ben Franklin')
      await settleMotion(page)
      await afterPaint(page)
      if (listStands) expect((await top()) - before, 'pixels the buyer list moved down').toBeLessThanOrEqual(0)
      expect((await headTop()) - headBefore, 'pixels the card pane moved').toBe(0)
    })
  }
}

/* THE UNDO OF A CLOSING SALE REOPENS THE ORDER (D313). The walk plan for the reopened order is out for a moment, and the
   card pane stands where it was, while the plan is out and after it lands. */
for (const width of [1440, 820]) {
  test(`held frame: the undo of a closing sale does not move the card pane, at ${width}`, async ({ page }) => {
    const sale = await saleOfTheLastCopy(page, width, false, true)
    const head = page.locator('.orders-cardcol .browse-hero-head')
    await expect(head, 'the card pane is on the screen before the sale').toBeVisible()
    const headTop = () => head.evaluate((node) => Math.round(node.getBoundingClientRect().y + window.scrollY))
    await sellAndClose(page, sale)
    await settleMotion(page)
    await afterPaint(page)
    const before = await headTop()

    let asked = 0
    let release = () => {}
    const released = new Promise<void>((resolve) => { release = resolve })
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      asked += 1
      await released
      await route.fallback()
    })
    await page.getByRole('button', { name: /^Undo/ }).first().click()
    await expect.poll(() => asked, { message: 'the undo asked for no walk plan' }).toBeGreaterThan(0)
    await settleMotion(page)
    await afterPaint(page)
    expect((await headTop()) - before, 'pixels the card pane moved while the plan was out').toBe(0)

    const reopened = page.waitForResponse(/\/orders\/walk-plan$/)
    release()
    await reopened
    await expect(page.locator('.orders-cardcol'), 'the walk drew the reopened plan').not.toHaveAttribute('aria-busy', 'true')
    await expect(sale, 'the undo reached the walk').toBeVisible()
    await settleMotion(page)
    await afterPaint(page)
    expect((await headTop()) - before, 'pixels the card pane moved once the plan landed').toBe(0)
  })
}

/* THE UNDO REOPENS AN ORDER THE WALK NO LONGER HOLDS (D313). Ada's order closed on the sale, then Ben is opened and Ada
   is unticked. The Undo moves no card pane, and the card strip it stands under stays. */
for (const width of [1440, 820]) {
  test(`held frame: the undo of a closing sale does not move the card pane once that buyer is unticked, at ${width}`, async ({ page }) => {
    const sale = await saleOfTheLastCopy(page, width, false, true)
    await sellAndClose(page, sale)
    const benRow = page.locator('.orders-buyers').getByRole('button', { name: /^Ben Franklin/ })
    await benRow.click()
    await expect(page.locator('.orders-buyers .is-selected'), 'Ben is the open buyer').toContainText('Ben Franklin')
    /* A done buyer's tick box leaves with the tick, so this is a click and a count, not `uncheck`. */
    /* At 820 opening a buyer enters walk mode, which draws no list. Leaving it brings the list back. */
    if (width === 820) await page.getByRole('button', { name: 'Leave the walk' }).click()
    const ada = page.getByRole('checkbox', { name: 'Walk Ada Lovelace' })
    await ada.click()
    await expect(ada, 'Ada is unticked').toHaveCount(0)
    await settleMotion(page)
    await afterPaint(page)

    const head = page.locator('.orders-cardcol .browse-hero-head')
    await expect(head, 'the card pane is on the screen before the undo').toBeVisible()
    await expect(page.locator('.orders-strip'), 'the card strip stands before the undo').toHaveCount(1)
    const headTop = () => head.evaluate((node) => Math.round(node.getBoundingClientRect().y + window.scrollY))
    const before = await headTop()

    const reread = page.waitForResponse((response) => response.request().method() === 'GET' && /\/orders$/.test(response.url()))
    await page.getByRole('button', { name: /^Undo/ }).first().click()
    await reread
    await expect(ada, 'the undo reopened Ada').toHaveCount(1)
    await settleMotion(page)
    await afterPaint(page)
    await expect.soft(page.locator('.orders-strip'), 'the card strip stands after the undo').toHaveCount(1)
    expect((await headTop()) - before, 'pixels the card pane moved on the undo').toBe(0)
  })
}

/* THE HELD STRIP IS LET GO (D313). Ada owns two orders, so opening her walks both. Cara, who wants one card, is opened
   next. One card for one buyer draws no strip. */
test('the card strip of a several-order walk is gone on an unrelated one-card buyer', async ({ page }) => {
  await saleOfTheLastCopy(page, 1440, false, false, true, true)
  const strip = page.locator('.orders-strip')
  await expect(strip, 'the walk of two orders draws the strip').toHaveCount(1)
  const caraRow = page.locator('.orders-buyers').getByRole('button', { name: /^Cara Nguyen/ })
  await caraRow.click()
  await expect(page.locator('.orders-buyers .is-selected'), 'Cara is the open buyer').toContainText('Cara Nguyen')
  await expect(page.locator('.orders-cardcol .browse-hero-head'), 'the card pane is on the screen').toBeVisible()
  await settleMotion(page)
  await afterPaint(page)
  await expect(strip, 'one card for one buyer draws no strip').toHaveCount(0)
})
