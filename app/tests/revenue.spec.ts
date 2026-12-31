// Protects: Sales sorts, filters, cross-filters, drills down and deep-links over the orders payload, on a fixed fake clock, and its Mix view (`#/revenue?lens=mix`) keeps its state in the URL, fires no request on a press and shows its empty states. Its prior comparison window ends where the current window starts, so no sale counts in both.
// Governs: D278, D201, D214, D217, D225, D196, D298
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sealEveryTest, expectSizedPhoto } from './shell'

import type { OrderLineProgress, OrderLineWire, OrderRow, OrdersPayload } from '../src/types'
import { setViewport } from './phoneSwitch'
import { describeShifts, readShifts, watchShifts } from './layoutShift'
import { afterPaint, settleMotion } from './motionSettled'
import { THEMES } from '../src/deviceMemory'
import { wear } from './themeAttrs'

/* `#/revenue` (SALES) BECOMES A TOOL — sort, filter, cross-filter, deep-link and drill down
 * (`D217`), over the same `GET /orders` payload D214 already reshapes. Nothing here
 * touches what counts as revenue: D214's counting rules (gross only, Canceled dropped, no
 * sealed/singles split) are unchanged and this file does not re-test them — `docs/specs/
 * sales-screen.md` is where that argument lives.
 *
 * THE CLOCK IS FAKE AND FIXED, everywhere in this file. `windowsOf` and the in-progress bucket
 * both read the real wall clock (`now`) on purpose — a store that sold nothing this week still
 * has a "this month" that is genuinely in progress today — which means a case about either has
 * to pin what "today" is or it goes stale, and worse, flaky, the day the run crosses a month
 * boundary. `page.clock.install` runs before every `page.goto` below.
 */

const NOW = new Date(2026, 8, 19, 15, 0, 0) // 2026-09-19, matches this repo's own timeline

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
}

function line(over: Partial<OrderLineWire> = {}): OrderLineWire {
  return {
    sku: '9100001',
    quantity: 1,
    name: 'Charizard ex',
    number: '006',
    printing: 'Holo',
    condition: 'Near Mint',
    rarity: 'Rare',
    unit_price: '12.50',
    kind: null,
    ...over,
  }
}

function orderRow(over: Partial<OrderRow> & { lines: OrderLineWire[] }): OrderRow {
  const base: OrderRow = {
    key: `TCGplayer:${over.number ?? 'ORD-0000'}`,
    source: 'TCGplayer',
    number: 'ORD-0000',
    placed_at: '2026-08-01T10:00:00+00:00',
    status: 'Shipped',
    first_seen: '2026-08-01T10:05:00+00:00',
    changed_at: null,
    buyer: 'Ada Lovelace',
    wanted: 1,
    recorded: 1,
    open: false,
    terminal: true,
    progress: [],
    ...over,
  }
  return base
}

function payloadOf(orders: OrderRow[]): OrdersPayload {
  return {
    summary: `${orders.length} order${orders.length === 1 ? '' : 's'}`,
    orders,
    resolution: {
      orders: [],
      counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
}

/** Two Charizard ex orders in July (a real drill-down subject: two orders, two prices), one
 *  Pikachu VMAX order in August, and one order in September whose line carries no name at
 *  all — the SKU-fallback case (defect 2). A Canceled order sits beside them, over a card
 *  named so its ghost would be unmissable if D214's own drop ever broke. */
function generalOrders(): OrderRow[] {
  return [
    orderRow({
      number: 'ORD-1001',
      placed_at: '2026-07-10T10:00:00+00:00',
      status: 'Ready to ship',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 2, unit_price: '12.50' })],
    }),
    orderRow({
      number: 'ORD-1002',
      placed_at: '2026-07-25T14:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
    }),
    orderRow({
      number: 'ORD-1003',
      placed_at: '2026-08-05T09:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9200002', name: 'Pikachu VMAX', quantity: 2, unit_price: '8.00' })],
    }),
    orderRow({
      number: 'ORD-1004',
      placed_at: '2026-09-02T11:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9199999', name: null, quantity: 1, unit_price: '3.25' })],
    }),
    orderRow({
      number: 'ORD-1005',
      placed_at: '2026-09-10T11:00:00+00:00',
      status: 'Canceled',
      lines: [line({ sku: '9300003', name: 'Should never appear', quantity: 5, unit_price: '99.00' })],
    }),
  ]
}

function progressOf(over: Partial<OrderLineProgress> & { sku: string }): OrderLineProgress {
  return {
    wanted: 1,
    recorded: 0,
    outstanding: 1,
    over: 0,
    copies: [],
    by_hand: 0,
    reason: null,
    declared_kind: null,
    closed_at: null,
    closed_reason: null,
    at: null,
    ...over,
  }
}

/** `/orders`, plus the two reads this screen now fires ON ARRIVAL (D298):
 *  the thumbnail lookup and "On the shelf" (moved off its own press, sales-directions.md
 *  finding 3). Every test stubs these through here so `sealEveryTest` sees nothing leak —
 *  neither shape matters to a case that is not testing them, so both default to "nothing
 *  found" rather than a case-specific fixture. */
async function stub(page: Page, orders: OrderRow[]) {
  await page.route(/\/orders$/, (route) => json(route, payloadOf(orders)))
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: {} }))
  await page.route(/\/pipeline\/holdings-value\?/, (route) =>
    json(route, {
      range: 'month',
      width_days: 1,
      history_begins: null,
      at: '2026-09-19T00:00:00+00:00',
      on_hand_names: 0,
      headline: { value: '0.00', priced_names: 0, oldest: null },
      totals: [],
      unmarked: { names: 0 },
      sealed_excluded: { names: 0, reason: 'sealed product has no card record' },
    }),
  )
}

/** Stubs `/pipeline/price-now` and counts how many times it was hit — the press-only
 *  contract (`getSoldPrices`'s own header) needs a positive assertion that it was NOT
 *  called on mount. `source` defaults to `'archive'`; the real route answers the newer of the
 *  reading and the archive (D225). */
function stubPrices(
  page: Page,
  entries: Record<string, { market: string; at: number; source?: 'archive' | 'live' }>,
) {
  let calls = 0
  const prices = Object.fromEntries(
    Object.entries(entries).map(([sku, e]) => [sku, { source: 'archive' as const, ...e }]),
  )
  page.route(/\/pipeline\/price-now\?/, (route) => {
    calls += 1
    json(route, { prices })
  })
  return () => calls
}

async function open(page: Page, query = ''): Promise<void> {
  await page.goto(`/#/revenue${query}`)
  await expect(page.locator('main.revenue')).toBeVisible()
}

/** Every visible (non-detail) product row's Name cell text, top to bottom, in the order the
 *  table currently draws it — locale-agnostic callers compare this array's own SHAPE (does it
 *  reverse, does it narrow) rather than asserting one hard-coded order. Reads `.bn-datalink`
 *  (the `ProductLink` the name sits inside) rather than the whole `<td>`, so a Foil `Pill`
 *  beside the name never concatenates onto it. */
async function productNames(page: Page): Promise<string[]> {
  return page.locator('.revenue-table tbody tr:not(.revenue-detail-row) td:nth-child(2) .bn-datalink').allInnerTexts()
}

sealEveryTest({ store: true })

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: NOW })
})

test('no orders at all draws the empty state, not a table with nothing in it', async ({ page }) => {
  await stub(page, [])
  await open(page)
  await expect(page.getByText('Nothing has sold yet.')).toBeVisible()
  await expect(page.locator('table.revenue-table')).toHaveCount(0)
})

test('a failed read draws the failure notice', async ({ page }) => {
  await stub(page, [])
  await page.route(/\/orders$/, (route) => route.abort('addressunreachable'))
  await page.goto('/#/revenue')
  await expect(page.getByText('Could not read your orders')).toBeVisible()
})

/* ux-w2 B19 (sales-screen.md, signed off). Red on main until the build lands. The sort field and its direction live in ONE menu: one button that
   opens a menu, not a segmented group of sort fields. The Singles, Sealed and All toggles stay as they are. */
test('ux-w2 B19: the sort row is one menu button, not a segmented group, and Singles, Sealed and All stay', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await expect(page.locator('main.revenue')).toBeVisible()

  await expect(page.getByRole('group', { name: /^sort$/i }), 'no segmented group carries the sort fields').toHaveCount(0)
  const trigger = page.getByRole('button', { name: /sort/i })
  await expect(trigger, 'one button names the sort').toHaveCount(1)
  await trigger.click()
  await expect(page.getByRole('menu').or(page.getByRole('listbox')), 'the sort button opens one menu').toBeVisible()

  for (const name of [/^singles$/i, /^sealed$/i, /^all$/i]) {
    await expect(page.getByRole('button', { name }).first(), `the ${name} toggle stays`).toBeVisible()
  }
})

test('gross-descending is the default sort, and its column carries aria-sort', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await expect(page.getByRole('columnheader', { name: 'Revenue' })).toHaveAttribute('aria-sort', 'descending')
  await expect(page.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort', /.+/)
  // Charizard ex ($37.50) > Pikachu VMAX ($16.00) > the SKU fallback ($3.25).
  expect(await productNames(page)).toEqual(['Charizard ex', 'Pikachu VMAX', '9199999'])
})

test('clicking a column sorts by it, and clicking it again reverses the same column', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  await page.getByRole('columnheader', { name: 'Copies' }).getByRole('button').click()
  await expect(page.getByRole('columnheader', { name: 'Copies' })).toHaveAttribute('aria-sort', 'descending')
  // Copies: Charizard 3, Pikachu 2, fallback 1.
  expect(await productNames(page)).toEqual(['Charizard ex', 'Pikachu VMAX', '9199999'])

  await page.getByRole('columnheader', { name: 'Copies' }).getByRole('button').click()
  await expect(page.getByRole('columnheader', { name: 'Copies' })).toHaveAttribute('aria-sort', 'ascending')
  expect(await productNames(page)).toEqual(['9199999', 'Pikachu VMAX', 'Charizard ex'])
})

test('the Name column sorts, and a second click is the exact reverse of the first', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click()
  const ascending = await productNames(page)
  expect(ascending).toHaveLength(3)

  await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click()
  const descending = await productNames(page)
  expect(descending).toEqual([...ascending].reverse())
})

test('the search field narrows the product table by name', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByPlaceholder('Card, set or SKU…').fill('pikachu')
  expect(await productNames(page)).toEqual(['Pikachu VMAX'])
})

/* D271: ONE FORGIVING MATCHER FOR EVERY SEARCH FIELD, ON THE SERVER AND IN THE BROWSER. This
 * screen's own filter once ran a plain `row.name.toLowerCase().includes(q)`, so it answered
 * only the exact word order and never the matcher `app/src/kit/match.ts` already gives every
 * other list. Word order is rule 3 of that matcher: "EVERY TOKEN MUST MATCH, IN ANY ORDER" —
 * a query is never a substring of the whole name. */
test('the search field is the shared matcher, not a substring test (D271)', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByPlaceholder('Card, set or SKU…').fill('ex charizard')
  expect(await productNames(page)).toEqual(['Charizard ex'])
})

/* LANE F11b: this screen's search now also matches the SKU and the set name, not the
 * product name alone. */
test('the search field also finds a row by its set name (F11b)', async ({ page }) => {
  await stub(page, [
    ...generalOrders().slice(0, 2),
    orderRow({
      number: 'ORD-1003',
      placed_at: '2026-08-05T09:00:00+00:00',
      status: 'Shipped',
      lines: [
        line({
          sku: '9200002',
          name: 'Pikachu VMAX',
          quantity: 2,
          unit_price: '8.00',
          set_name: 'Sword & Shield: Vivid Voltage',
        }),
      ],
    }),
    ...generalOrders().slice(3),
  ])
  await open(page, '?period=all')
  await page.getByPlaceholder('Card, set or SKU…').fill('vivid voltage')
  expect(await productNames(page)).toEqual(['Pikachu VMAX'])
})

/* F11c: the SKU half of the same fix, on the fixture's own SKU ('9200002', Pikachu VMAX). */
test('the search field also finds a row by its SKU (F11c)', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByPlaceholder('Card, set or SKU…').fill('9200002')
  expect(await productNames(page)).toEqual(['Pikachu VMAX'])
})

test('a name that fell back to its SKU draws in mono; a real name does not', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  const fallbackRow = page.locator('.revenue-table tbody tr', { hasText: '9199999' })
  await expect(fallbackRow.locator('td').nth(1).locator('.bn-mono')).toHaveText('9199999')
  const realRow = page.locator('.revenue-table tbody tr', { hasText: 'Charizard ex' })
  await expect(realRow.locator('td').nth(1).locator('.bn-mono')).toHaveCount(0)
})

test('clicking a month filters the product table to it, and Clear removes the filter', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  await page.locator('.revenue-month-col', { hasText: 'Jul 2026' }).click()
  /* THE CHOSEN BAR IS THE STATE AND THE CLEAR (the filter pill is gone): pressed, it carries the
     month and a cross, and pressing it again shows every month. */
  const chosen = page.locator('.revenue-month-col[aria-pressed="true"]')
  await expect(chosen).toContainText('Jul 2026')
  await expect(chosen.locator('svg')).toHaveCount(1)
  await expect(chosen).toHaveAttribute('title', 'Show every month')
  await expect(page.getByRole('button', { name: 'Jul 2026, show every month' })).toHaveCount(1)
  expect(await productNames(page)).toEqual(['Charizard ex'])
  const gross = page.locator('.revenue-summary-figure')
  const lead = page.locator('.revenue-summary-lead')
  await expect.soft(gross, 'the headline gross is the pressed month\'s').toHaveText('$37.50')
  await expect.soft(page.locator('.revenue-verdict-said'), 'the headline orders are the pressed month\'s').toContainText('2 orders')
  await expect.soft(lead, 'the headline names the pressed month').toContainText(/Jul/i)

  await chosen.click()
  await expect(page.locator('.revenue-month-col[aria-pressed="true"]')).toHaveCount(0)
  expect(await productNames(page)).toHaveLength(3)
  await expect(gross, 'with no month pressed the headline is the whole period').toHaveText('$56.75')
  await expect(lead, 'and names no month').not.toContainText(/Jul/i)
})

test('the current month is marked in progress on the strip', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  const current = page.locator('.revenue-month-col[data-current="true"]')
  await expect(current).toContainText('Sep 2026')
  await expect(current).toContainText('Partial')
  await expect(page.locator('.revenue-month-col:has-text("Partial")')).toHaveCount(1)
})

test('a drill-down opens a product row into the orders behind it, and closes again', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  const row = page.locator('.revenue-table tbody tr', { hasText: 'Charizard ex' })
  const toggle = row.getByRole('button', { name: /Orders Behind Charizard ex/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const detail = page.locator('.revenue-detail-table')
  await expect(detail).toBeVisible()
  const orderCells = detail.locator('tbody tr td:nth-child(2)')
  await expect(orderCells).toHaveText(['ORD-1002', 'ORD-1001']) // most recent first
  await expect(detail.locator('tbody tr').nth(0).locator('td').nth(2)).toHaveText('1')
  await expect(detail.locator('tbody tr').nth(1).locator('td').nth(2)).toHaveText('2')
  await expect(detail.getByRole('link', { name: 'ORD-1002' }), 'the order number opens its order').toHaveAttribute(
    'href',
    /^#\/orders\?order=(TCGplayer%3A)?ORD-1002$/,
  )

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.revenue-detail-table')).toHaveCount(0)
})

test('sort, search and the month filter all round-trip through the URL, including a reload', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click()
  await page.getByPlaceholder('Card, set or SKU…').fill('char')
  await page.locator('.revenue-month-col', { hasText: 'Jul 2026' }).click()

  await expect(page).toHaveURL(/[?&]sort=name&dir=asc/)
  await expect(page).toHaveURL(/[?&]q=char/)
  await expect(page).toHaveURL(/[?&]month=2026-07/)

  await page.reload()
  await expect(page.locator('main.revenue')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByPlaceholder('Card, set or SKU…')).toHaveValue('char')
  await expect(page.locator('.revenue-month-col[aria-pressed="true"]')).toContainText('Jul 2026')
  expect(await productNames(page)).toEqual(['Charizard ex'])
})

test('a same-path query change never scrolls the page back to the top (D201)', async ({ page }) => {
  // A short viewport over this fixture's own content — tall enough that the browser's own
  // scroll clamp cannot read 0 by accident of nothing being scrollable (`D201`'s own case
  // names exactly this trap: a destination short enough to fit the viewport passes for the
  // wrong reason).
  await setViewport(page, { width: 390, height: 360 })
  await stub(page, generalOrders())
  await open(page, '?period=all')
  /* THE TABLE FIRST, THEN THE SCROLL (the PR 2 integration's full run, twice under load): a
     scroll sent while the screen still drew its short loading state clamped to 0, and one
     `scrollTo` never repeated, so the wait below timed out before the page was ever tall. */
  await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible()
  await expect
    .poll(async () => page.evaluate(() => (window.scrollTo(0, 400), window.scrollY)))
    .toBeGreaterThan(0)
  await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click()
  const y = await page.evaluate(() => window.scrollY)
  expect(y).toBeGreaterThan(0)
})

test('a custom range shows week buckets for a short span, and states the range in words', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')

  await page.getByRole('button', { name: 'Custom' }).click()
  await page.getByLabel('From', { exact: true }).fill('2026-09-01')
  // { exact: true }: Playwright's substring match otherwise also finds a missing-photo
  // thumbnail's "no photo" aria-label, which contains "to" (defect fix).
  await page.getByLabel('To', { exact: true }).fill('2026-09-15')

  await expect(page.getByText(/from Sep 1, 2026 to Sep 15, 2026/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'By week' })).toBeVisible()

  await expect(page).toHaveURL(/[?&]period=custom/)
  await expect(page).toHaveURL(/[?&]from=2026-09-01/)
  await expect(page).toHaveURL(/[?&]to=2026-09-15/)
})

test('a previous period that sums to exactly zero never renders Infinity% or NaN% (defect fix)', async ({ page }) => {
  await stub(page, [
    // The ONLY sale inside the previous (July) window: a real, free line. `previous` sums to
    // exactly 0 while the row itself is not absent — the case `salesOf`'s own finite-price
    // filter would NOT catch, because 0 is a finite number.
    orderRow({
      number: 'ORD-FREE',
      placed_at: '2026-07-15T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9400004', name: 'Promo card', quantity: 1, unit_price: '0.00' })],
    }),
    // The current (August) window: a real, priced sale.
    orderRow({
      number: 'ORD-PAID',
      placed_at: '2026-08-10T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9500005', name: 'Real sale', quantity: 1, unit_price: '5.00' })],
    }),
  ])
  await open(page, '?period=custom&from=2026-08-01&to=2026-08-31')

  const prior = page.locator('.revenue-verdict-said')
  await expect(prior).toBeVisible()
  const text = await prior.innerText()
  expect(text).not.toContain('Infinity')
  expect(text).not.toContain('NaN')
  expect(text).toContain('$5.00 more')
})

test('the comparison is folded into the order line, and no separate prior line exists (D313)', async ({ page }) => {
  // Every sale is in 2026, so "this year" has nothing before it over the same stretch: the order
  // line says nothing more. A separate line that comes and goes with the period shoves the chart (S10).
  await stub(page, generalOrders())
  await open(page, '?period=ytd')
  await expect(page.locator('.revenue-verdict-prior')).toHaveCount(0)
  await expect(page.locator('.revenue-verdict-said')).toHaveText(/^\d+ orders?, \d+ copies$/)
})

test('no horizontal scroll at 390, with Custom selected — the fifth period option is the widest state', async ({ page }) => {
  // Measured while building this: a fifth Segmented option ("Custom") alone pushed
  // `.bn-head-actions` 11px past 390px width, invisible from the default period alone —
  // the widest state is the one with the extra sort icon's `flex-shrink: 0` PLUS the
  // Custom range fields open, so this checks that state specifically rather than the
  // screen's own resting one.
  await setViewport(page, { width: 390, height: 900 })
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByRole('button', { name: 'Custom' }).click()
  await expect(page.getByLabel('From', { exact: true })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('no PAGE horizontal scroll at 820 with a long month strip of large figures (screen pass F6)', async ({ page }) => {
  // Twelve months of five-figure sales: each column's value and label are `nowrap`, so the strip's
  // own content (not the page) is what must give way. Measured: `.revenue-month-barwrap` and
  // `.revenue-month-label` reached x=828 in an 820px viewport.
  const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']
  const orders = months.map((m, i) =>
    orderRow({
      number: `ORD-${2000 + i}`,
      placed_at: `${m}-05T10:00:00+00:00`,
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: `${12000 + i * 111}.50` })],
    }),
  )
  await setViewport(page, { width: 820, height: 900 })
  await stub(page, orders)
  await open(page, '?period=all')
  await expect(page.locator('.revenue-month-col').first()).toBeVisible()
  const strip = await page.evaluate(() => {
    const cols = [...document.querySelectorAll<HTMLElement>('.revenue-month-col')]
    return {
      tops: new Set(cols.map((c) => Math.round(c.getBoundingClientRect().top))).size,
      spill: cols.filter((c) => {
        const box = c.getBoundingClientRect()
        return [...c.querySelectorAll('.revenue-month-v, .revenue-month-label')].some((e) => e.getBoundingClientRect().right > box.right + 0.5)
      }).length,
    }
  })
  expect(strip.tops, 'the month strip wrapped into rows instead of scrolling in its own box').toBe(1)
  expect(strip.spill, 'a month figure or label runs out of its own column').toBe(0)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('no PAGE horizontal scroll at 390 with the Today column active — it scrolls in its own wrapper', async ({ page }) => {
  // The Today column (D225) is the widest state the product table can be in.
  // `.revenue-table-wrap` is where any overflow belongs, never `document.documentElement`.
  stubPrices(page, { '9100001': { market: '18.00', at: 1_758_000_000 } })
  await setViewport(page, { width: 390, height: 900 })
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
  await expect(page.locator('.revenue-table thead th', { hasText: 'Today' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

/* -------------------------------------------------------------- refunds (D225) */

test('a line closed as refunded is subtracted from the total, and the count is stated', async ({ page }) => {
  await stub(page, [
    orderRow({
      number: 'ORD-REAL',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
    }),
    orderRow({
      number: 'ORD-REFUND',
      placed_at: '2026-08-10T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9200002', name: 'Pikachu VMAX', quantity: 1, unit_price: '20.00' })],
      progress: [progressOf({ sku: '9200002', closed_reason: 'not_shipping' })],
    }),
  ])
  await open(page, '?period=all')
  await expect(page.locator('.revenue-summary-figure')).toContainText('$12.50')
  await expect(page.locator('.revenue-summary-figure')).not.toContainText('$32.50')
  await expect(page.locator('.revenue-verdict-refunded')).toContainText(
    '1 line was marked refunded or canceled during fulfilment and left out.',
  )
  // The two exclusions are NEVER conflated: no order here carries a Canceled status, so
  // that sentence states zero rather than folding this line's count into it.
  await expect(page.locator('.revenue-verdict-canceled')).toContainText(/\b0\b.*cancel|cancel.*\b0\b/i)
  expect(await productNames(page)).toEqual(['Charizard ex'])
})

test('a line closed for a DIFFERENT reason (shipped_elsewhere) is not excluded', async ({ page }) => {
  await stub(page, [
    orderRow({
      number: 'ORD-1010',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
      progress: [progressOf({ sku: '9100001', closed_reason: 'shipped_elsewhere' })],
    }),
  ])
  await open(page, '?period=all')
  await expect(page.locator('.revenue-summary-figure')).toContainText('$12.50')
  // D225's own sentence still renders at zero (the marketplace's own word, never a habit
  // this screen asks the owner to trust). The REFUND sentence is the one D196 overrides
  // (review round, item 6): a note about a habit that has never once caught anything reads
  // as a warning rather than a fact, so it draws only once the count is real.
  await expect(page.locator('.revenue-verdict-refunded')).toHaveCount(0)
  await expect(page.locator('.revenue-verdict-canceled')).toContainText(/\b0\b.*cancel|cancel.*\b0\b/i)
})

test('the owner\'s real store has zero not_shipping lines today, and the screen still says so honestly', async ({ page }) => {
  // Measured 2026-09-19: 796 fulfilment lines (739 shipped_elsewhere, 57 null, 0
  // not_shipping) and 56 Canceled orders ($3,059.07). This fixture mirrors that shape —
  // a real shipped_elsewhere line and a real Canceled order, NEITHER of which is a
  // not_shipping line — so the refund sentence has to state zero over real exclusions
  // already happening for OTHER reasons, not merely an empty fixture.
  await stub(page, [
    orderRow({
      number: 'ORD-SHIPPED-ELSEWHERE',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
      progress: [progressOf({ sku: '9100001', closed_reason: 'shipped_elsewhere' })],
    }),
    orderRow({
      number: 'ORD-CANCELED',
      placed_at: '2026-08-06T10:00:00+00:00',
      status: 'Canceled',
      lines: [line({ sku: '9300003', name: 'Should never appear', quantity: 1, unit_price: '99.00' })],
    }),
  ])
  await open(page, '?period=all')
  await expect(page.locator('.revenue-verdict-canceled')).toContainText(/\b1\b.*cancel|cancel.*\b1\b/i)
  // D196 (review round, item 6): the refund sentence does not draw at zero.
  await expect(page.locator('.revenue-verdict-refunded')).toHaveCount(0)
})

/* ------------------------------------------------------------- the lead-string fix (defect) */

test('the prior-period line never says "So far" about the CLOSED prior period (defect fix)', async ({ page }) => {
  // Default period is 6 months: Apr 1 - Oct 1 2026 (nominal), still forming on 2026-09-19.
  // The prior window (Oct 2025 - Apr 2026) is fully CLOSED, so "so far" belongs to the
  // current window and never to this one.
  await stub(page, [
    orderRow({
      number: 'ORD-PRIOR',
      placed_at: '2025-11-01T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '10.00' })],
    }),
    orderRow({
      number: 'ORD-NOW',
      placed_at: '2026-09-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9200002', name: 'Pikachu VMAX', quantity: 1, unit_price: '5.00' })],
    }),
  ])
  await open(page)
  const prior = page.locator('.revenue-verdict-said')
  await expect(prior).toContainText('down 50% on the same stretch before')
  await expect(page.locator('.revenue-verdict-prior')).toHaveCount(0)
})

/* ------------------------------------------- the prior window never overlaps the current one (D214) */

/* The equal-length prior window is cut `previousStart + elapsedMs`. A calendar-anchored current window
   can run longer than the one before it (March to May is 92 days, December to February is 90), so that
   cut ran on past the current window's start and a sale in the overlap counted in both windows. Each case
   pins a day when the period is about to close, in the rig's zone (America/Chicago), so the overlap is at
   its widest: 3 months on May 31 overlaps by about 1.9 days, 6 months on Aug 31 by about 2.9. The
   overlap sales sit at noon on the window's first days, inside the overlap on current code and inside
   the current window on any correct one. The prior sale sits mid-window, so every fix keeps it.
   Red on main until the window is fixed. */
const OVERLAP_CASES = [
  {
    label: '3 months on May 31',
    period: '3m',
    today: '2026-06-01T02:30:00Z', // May 31, 9:30 PM in Chicago
    prior: '2026-01-15T18:00:00+00:00',
    overlap: [['2026-03-01T18:00:00+00:00', '20.00'], ['2026-03-02T18:00:00+00:00', '30.00']],
    later: ['2026-04-10T17:00:00+00:00', '50.00'],
  },
  {
    label: '6 months on Aug 31',
    period: '6m',
    today: '2026-09-01T02:30:00Z', // Aug 31, 9:30 PM in Chicago
    prior: '2025-11-15T18:00:00+00:00',
    overlap: [['2026-03-01T18:00:00+00:00', '20.00'], ['2026-03-02T18:00:00+00:00', '30.00'], ['2026-03-03T18:00:00+00:00', '40.00']],
    later: ['2026-06-10T17:00:00+00:00', '10.00'],
  },
] as const

for (const c of OVERLAP_CASES) {
  test(`D214: the prior window ends where the current one starts, so no sale counts in both (${c.label})`, async ({ page }) => {
    const sale = (number: string, placed_at: string, unit_price: string) =>
      orderRow({ number, placed_at, status: 'Shipped', lines: [line({ unit_price })] })
    await page.clock.setFixedTime(new Date(c.today))
    await stub(page, [
      sale('ORD-PRIOR', c.prior, '10.00'),
      ...c.overlap.map(([at, price], i) => sale(`ORD-OVERLAP-${i}`, at, price)),
      sale('ORD-LATER', c.later[0], c.later[1]),
    ])
    await open(page, `?period=${c.period}`)

    const orders = c.overlap.length + 1
    // The overlap sales and the later one are the current window: $100.00 over their orders.
    await expect(page.locator('.revenue-summary-figure')).toContainText('$100.00')
    // The prior window is the $10.00 sale alone, so $100.00 is up 900%. Counted in both, the overlap
    // sales would raise the base and shrink this figure.
    await expect(page.locator('.revenue-verdict-said')).toHaveText(
      `${orders} orders, ${orders} copies, up 900% on the same stretch before`,
    )
  })
}

/* --------------------------------------------------------- then against now (D225) */

test('market comparison is a press, never a mount, and draws a sign and a word (D278)', async ({ page }) => {
  const calls = stubPrices(page, { '9100001': { market: '18.00', at: 1_758_000_000 } })
  await stub(page, [
    orderRow({
      number: 'ORD-1001',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
    }),
  ])
  await open(page, '?period=all')

  // Never fetched on mount.
  await page.waitForTimeout(200) // keep: asserts the table is never fetched on mount
  expect(calls()).toBe(0)
  await expect(page.locator('.revenue-table thead th', { hasText: 'Today' })).toHaveCount(0)

  await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
  expect(calls()).toBeGreaterThan(0)

  await expect(page.locator('.revenue-table thead th', { hasText: 'Today' })).toBeVisible()
  const cell = page.locator('.revenue-table tbody tr', { hasText: 'Charizard ex' }).locator('.revenue-market')
  await expect(cell).toContainText('$18.00')
  // A SIGN and a WORD, never a colour (D278) — market is above what it sold for.
  await expect(cell).toContainText('+$5.50 above what it sold for')
  await expect(page.locator('.revenue-market-note')).toContainText('Blind to what any of this cost you')
})

test('a name with no price draws no figure, never a zero, and the coverage is stated', async ({ page }) => {
  stubPrices(page, {}) // neither the archive nor readings has priced anything
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
  await expect(page.locator('.revenue-market-none').first()).toHaveText('no reading')
  await expect(page.locator('.revenue-market-none')).toHaveCount(3)
  await expect(page.locator('.revenue-market-note')).toContainText('0 of 3 names have a price today, 3 do not')
})

test('the Today column draws each price the route answers with, from either source', async ({ page }) => {
  // Charizard ex is answered from the archive, Pikachu VMAX from a `readings` (live) row. The
  // server picks the newer of the two (D225), and the screen draws either.
  stubPrices(page, {
    '9100001': { market: '18.00', at: 1_758_000_000, source: 'archive' },
    '9200002': { market: '9.00', at: 1_758_000_000, source: 'live' },
  })
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
  await expect(page.locator('.revenue-market-note')).toContainText('2 of 3 names have a price today, 1 do not')
  const charizard = page.locator('.revenue-table tbody tr', { hasText: 'Charizard ex' }).locator('.revenue-market')
  await expect(charizard).toContainText('$18.00')
  const pikachu = page.locator('.revenue-table tbody tr', { hasText: 'Pikachu VMAX' }).locator('.revenue-market')
  await expect(pikachu).toContainText('$9.00')
})

/* --------------------------------------------------------- rows by SKU (D298) */

test('a foil and a normal printing sharing a name draw as two rows, never one merged row (defect fix)', async ({ page }) => {
  await stub(page, [
    orderRow({
      number: 'ORD-NORMAL',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', condition: 'Near Mint', quantity: 1, unit_price: '12.50' })],
    }),
    orderRow({
      number: 'ORD-FOIL',
      placed_at: '2026-08-06T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100002', name: 'Charizard ex', condition: 'Near Mint Holofoil', quantity: 1, unit_price: '40.99' })],
    }),
  ])
  await open(page, '?period=all')
  // The old build collapsed these onto one row and compared the wrong printing's price —
  // two SKUs sharing a name now draw as two, both leading with the same name.
  expect(await productNames(page)).toEqual(['Charizard ex', 'Charizard ex'])
  const foilRow = page.locator('.revenue-table tbody tr', { hasText: 'Charizard ex' }).filter({ has: page.getByText('Foil') })
  await expect(foilRow.locator('.bn-money').first()).toHaveText('$40.99')
})

/* ----------------------------------------------------------- the $0.00 line (finding 1) */

test('a line with no price from TCGplayer draws "no price", never a false $0.00 (defect fix)', async ({ page }) => {
  await stub(page, [
    orderRow({
      number: 'ORD-NOPRICE',
      placed_at: '2026-08-05T10:00:00+00:00',
      status: 'Shipped',
      // The feed's own way of saying "no price on this line" — an empty string, not `null`.
      lines: [line({ sku: '9600006', name: 'Sizzlipede', quantity: 1, unit_price: '' })],
    }),
    orderRow({
      number: 'ORD-PRICED',
      placed_at: '2026-08-06T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: '12.50' })],
    }),
  ])
  await open(page, '?period=all')
  // Both lines still count as sales — neither is dropped, and the unpriced one is never
  // read as a genuine $0.00 sale.
  expect(await productNames(page)).toEqual(['Charizard ex', 'Sizzlipede'])
  const unpriced = page.locator('.revenue-table tbody tr', { hasText: 'Sizzlipede' })
  await expect(unpriced.locator('.revenue-no-price')).toHaveText('no price')
  await expect(unpriced.locator('.bn-money')).toHaveCount(0)
  await expect(page.locator('.revenue-summary-figure')).toContainText('$12.50')
})

/* --------------------------------------------------------- the shelf spark (round 2 review) */

test('the shelf spark actually paints: its polyline carries a real stroke, not none (defect fix)', async ({ page }) => {
  await stub(page, generalOrders())
  // Override the default empty holdings stub with two real points — `HoldingsSpark` only
  // draws a `<polyline>` once `holdingsSegments` sees 2+ finite values.
  await page.route(/\/pipeline\/holdings-value\?/, (route) =>
    json(route, {
      range: 'month',
      width_days: 1,
      history_begins: '2026-08-01',
      at: '2026-09-19T00:00:00+00:00',
      on_hand_names: 10,
      headline: { value: '120.00', priced_names: 9, oldest: '2026-08-01' },
      totals: [
        { start: '2026-08-01', value: '100.00', priced_names: 8, unpriced_names: 2, gap_before: false },
        { start: '2026-09-01', value: '120.00', priced_names: 9, unpriced_names: 1, gap_before: false },
      ],
      unmarked: { names: 0 },
      sealed_excluded: { names: 0, reason: 'sealed product has no card record' },
    }),
  )
  await open(page, '?period=all')
  const polyline = page.locator('.revenue-spark polyline')
  await expect(polyline).toBeVisible()
  const style = await polyline.evaluate((el) => {
    const s = getComputedStyle(el)
    return { stroke: s.stroke, width: parseFloat(s.strokeWidth) }
  })
  expect(style.stroke).not.toBe('none')
  expect(style.width).toBeGreaterThan(0)
})

test('both themes: the table stays usable and sortable in dark', async ({ page }) => {
  await stub(page, generalOrders())
  await page.emulateMedia({ colorScheme: 'dark' })
  await open(page, '?period=all')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await expect(page.locator('main.revenue')).toBeVisible()

  await page.getByRole('columnheader', { name: 'Copies' }).getByRole('button').click()
  await expect(page.getByRole('columnheader', { name: 'Copies' })).toHaveAttribute('aria-sort', 'descending')
  expect(await productNames(page)).toEqual(['Charizard ex', 'Pikachu VMAX', '9199999'])
})

test('a sold row with no own photo draws the stock photo, not the plain tile (F2)', async ({ page }) => {
  // The owner: "why does the sales page not pull the icons like you are able to do on sets
  // and pricing?" `stub`'s own default answers no photo of either kind (D89 usually reclaims
  // the own one) — this overrides only `stock_photos`, the catalogue photo D301's resolver
  // answers, off `sku='9100001'`, Charizard ex's own SKU and the top podium tile here.
  const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  // THE BROWSER MUST NEVER REACH AN OUTSIDE HOST — `sealEveryTest`'s own `sealOutside`
  // refuses every request that is not this checkout's two ports, so the fixture's own
  // `stock_photos` URL is answered from a route stub, exactly like `pricing.spec.ts`'s own
  // stock-image case.
  await page.route(STOCK_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
    }),
  )
  await stub(page, generalOrders())
  await page.route(/\/skus\/photos\?/, (route) =>
    json(route, { photos: {}, stock_photos: { '9100001': STOCK_URL } }),
  )
  await open(page)
  const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
  await expect(thumb.locator('img')).toHaveAttribute('src', STOCK_URL)
  await expect(thumb).not.toHaveAttribute('data-missing', 'true')
})

/** Whether the window shows the card from its top edge to its bottom edge, for a drawn picture of the frame's own shape
 *  and a card whose box runs from 741 to 2250 of its 3840. */
const wholeCard = (img: Locator) =>
  img.evaluate((el) => {
    const photo = el.getBoundingClientRect()
    const win = el.parentElement!.getBoundingClientRect()
    const near = (got: number, want: number) => Math.abs(got - want) < 0.03
    return {
      cardTopAtWindowTop: near((photo.top + (photo.height * 741) / 3840 - win.top) / win.height, 0),
      cardBottomAtWindowBottom: near((photo.top + (photo.height * 2250) / 3840 - win.top) / win.height, 1),
    }
  })

test('a sold row with his own photo asks for a file of the size the row draws', async ({ page }) => {
  /* The drawn picture has the frame's own shape, so the crop's numbers land on it. */
  await page.route(/\/photo\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="216" height="384"/>' }),
  )
  /* The card is half the frame's width, so the photograph is drawn twice as wide as the tile's art. */
  await page.route(/\/pipeline\/crop-preview$/, (route) =>
    json(route, { sample: { frame: [2160, 3840], rect: [540, 741, 1620, 2250], crop_refused: null } }),
  )
  await stub(page, generalOrders())
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: { '9100001': { box: 3, index: 7, cid: 'a'.repeat(64), capture_id: 'cap-7' } } }))
  await setViewport(page, { width: 820, height: 900 })
  await open(page)
  const tile = page.locator('.revenue-podium .revenue-tile').first()
  const img = tile.locator('.bn-thumb img')
  await expect(img, 'a tile on screen asks for its crop and draws it').toHaveAttribute('data-cropped', 'true')
  const art = await tile.locator('.revenue-tile-art').evaluate((el) => el.clientWidth)
  expect(art, 'the art box alone is a small picture').toBeLessThanOrEqual(240)
  expect(art * 2, 'the cropped photograph is not').toBeGreaterThan(240)
  await expect(img, 'the tile asks for the width its crop draws').toHaveAttribute('src', /[?&]width=960(&|$)/)
  await expectSizedPhoto(img, 'a row of Sales')
  await expect
    .poll(() => wholeCard(img), { message: 'the podium window shows the card from its top edge to its bottom edge' })
    .toEqual({ cardTopAtWindowTop: true, cardBottomAtWindowBottom: true })
})

test('a board thumbnail of his own photo draws the whole card', async ({ page }) => {
  /* The drawn picture has the frame's own shape, so the crop's numbers land on it. */
  await page.route(/\/photo\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="216" height="384"/>' }),
  )
  /* The card's box has a card's own shape, 63 by 88. */
  await page.route(/\/pipeline\/crop-preview$/, (route) =>
    json(route, { sample: { frame: [2160, 3840], rect: [540, 741, 1620, 2250], crop_refused: null } }),
  )
  /* The podium holds the top three, so a fourth printing that sold for less is a board row. */
  await stub(page, [
    ...generalOrders(),
    orderRow({
      number: 'ORD-1006',
      placed_at: '2026-09-12T11:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: '9400004', name: 'Eevee', quantity: 1, unit_price: '1.00' })],
    }),
  ])
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: { '9400004': { box: 3, index: 8, cid: 'b'.repeat(64), capture_id: 'cap-8' } } }))
  await setViewport(page, { width: 820, height: 900 })
  await open(page)
  const img = page.locator('.revenue-board .bn-thumb img')
  /* A row asks for its crop when it comes near the viewport. */
  await page.locator('.revenue-board li').scrollIntoViewIfNeeded()
  await expect(img, 'a board row on screen asks for its crop and draws it').toHaveAttribute('data-cropped', 'true')
  await expectSizedPhoto(img, 'a board row of Sales')
  await expect
    .poll(() => wholeCard(img), { message: 'the board window shows the card from its top edge to its bottom edge' })
    .toEqual({ cardTopAtWindowTop: true, cardBottomAtWindowBottom: true })
})

test('a sold row with no photo of either kind still draws the plain tile', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page)
  const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
  await expect(thumb).toHaveAttribute('data-missing', 'true')
  await expect(thumb.locator('img')).toHaveCount(0)
  // D196: the placeholder says so in a sentence, not a bare label.
  await expect(thumb).toContainText('No photo found')
  await expect(thumb).not.toHaveText(/^\s*None\s*$/i)
})

test('a sold row whose picture did not load says so, never that there is no photo', async ({ page }) => {
  const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  await page.route(STOCK_URL, (route) => route.fulfill({ status: 404, body: '' }))
  await stub(page, generalOrders())
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: {}, stock_photos: { '9100001': STOCK_URL } }))
  await open(page)
  const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
  await expect(thumb).toHaveAttribute('data-missing', 'true')
  await expect(thumb, 'a picture that did not load is called missing').toContainText('Photo did not load')
  await expect(thumb).toHaveAttribute('aria-label', /: photo did not load$/)
})

const SLOT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>'

test('a pending SKU holds its slot, draws no no-photo state, then draws its photo', async ({ page }) => {
  const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  await page.route(STOCK_URL, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SLOT_SVG }))
  await stub(page, generalOrders())
  const asked: string[][] = []
  await page.route(/\/skus\/photos\?/, (route) => {
    const skus = new URL(route.request().url()).searchParams.getAll('sku')
    asked.push(skus)
    // A slow catalogue group: pending for two asks, then the URL.
    return json(
      route,
      asked.length <= 2
        ? { photos: {}, stock_photos: {}, pending: ['9100001'] }
        : { photos: {}, stock_photos: { '9100001': STOCK_URL }, pending: [] },
    )
  })
  await open(page)
  const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
  await expect(thumb).toHaveAttribute('data-pending', 'true')
  await expect(thumb).not.toContainText('No photo found')
  const before = await thumb.boundingBox()
  await page.clock.fastForward(1100)
  await expect.poll(() => asked.length).toBe(2)
  // Still pending after the second ask: same slot, still no no-photo state.
  await expect(thumb).toHaveAttribute('data-pending', 'true')
  const during = await thumb.boundingBox()
  expect(during?.width).toBeCloseTo(before?.width ?? 0, 0)
  expect(during?.height).toBeCloseTo(before?.height ?? 0, 0)
  await page.clock.fastForward(2100)
  await expect(thumb.locator('img')).toHaveAttribute('src', STOCK_URL)
  // Only the pending SKU is asked again.
  expect(asked[1]).toEqual(['9100001'])
})

test('a pending tile holds the box it has with a photo (D313)', async ({ page }) => {
  const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  await page.route(STOCK_URL, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SLOT_SVG }))
  await stub(page, generalOrders())
  let asks = 0
  await page.route(/\/skus\/photos\?/, (route) => {
    asks += 1
    return json(
      route,
      asks <= 1
        ? { photos: {}, stock_photos: {}, pending: ['9100001'] }
        : { photos: {}, stock_photos: { '9100001': STOCK_URL }, pending: [] },
    )
  })
  await open(page)
  const tile = page.locator('.revenue-podium .revenue-tile').first()
  const art = tile.locator('.revenue-tile-art')
  await expect(tile.locator('.bn-thumb')).toHaveAttribute('data-pending', 'true')
  const before = await art.boundingBox()
  await page.clock.fastForward(1100)
  await expect(tile.locator('.bn-thumb img')).toHaveAttribute('src', STOCK_URL)
  const after = await art.boundingBox()
  expect(after?.width).toBeCloseTo(before?.width ?? 0, 0)
  expect(after?.height).toBeCloseTo(before?.height ?? 0, 0)
})

/** Moves the fake clock forward in 5 s pieces until `ms` is spent or `done` holds. A re-ask
 *  timer is armed only after the previous answer lands, so each piece is followed by a short
 *  real wait; a tight fastForward loop outruns the fetch. No step or interval of the product
 *  is assumed, so a longer wait between asks only costs more pieces. */
async function spendFakeTime(page: Page, ms: number, done: () => Promise<boolean> = async () => false): Promise<void> {
  for (let spent = 0; spent < ms && !(await done()); spent += 5000) {
    await page.clock.fastForward(5000)
    await page.waitForTimeout(40) // keep: the stubbed answer lands on the real clock, outside the fake one
  }
}

const SKU_PHOTO_STOCK = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'

test('a photo answer that lands after 31 seconds still draws on the open screen', async ({ page }) => {
  test.setTimeout(90_000)
  await page.route(SKU_PHOTO_STOCK, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SLOT_SVG }))
  await stub(page, generalOrders())
  let slow = true
  let asks = 0
  await page.route(/\/skus\/photos\?/, (route) => {
    asks += 1
    return json(route, slow ? { photos: {}, stock_photos: {}, pending: ['9100001'] } : { photos: {}, stock_photos: { '9100001': SKU_PHOTO_STOCK }, pending: [] })
  })
  await open(page)
  const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
  await expect(thumb).toHaveAttribute('data-pending', 'true')
  // The catalogue stays loading while the fake clock runs, up to ten asks or the budget. The old
  // client gave up after seven asks (the first, then six waits that add up to 31 s). A re-ask timer
  // is armed only after the previous answer lands, so on a busy rig the pieces can pass with few
  // asks. The count keeps the asserts below from passing on timers that never fired.
  await spendFakeTime(page, 600_000, async () => asks >= 10)
  expect(asks, 'the client stopped asking for the photo while the screen was open (or the timers never fired)').toBeGreaterThanOrEqual(10)
  await expect(thumb, 'the row gave up on its photo while the screen was open').toHaveAttribute('data-pending', 'true')
  await expect(thumb).not.toHaveAttribute('data-missing', 'true')
  slow = false
  await spendFakeTime(page, 300_000, async () => (await thumb.locator('img').count()) > 0)
  await expect(thumb.locator('img'), 'the late answer never reached the row').toHaveAttribute('src', SKU_PHOTO_STOCK)
})

/** An error answer in the server's own shape (`{ error: { code, message } }`). */
function refuse(route: Route, status: number, code: string) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'Refused.' } }) })
}

// A busy server, a locked store, a request timeout and a rate limit may pass; the ask is repeated.
for (const [status, code] of [[503, 'unavailable'], [429, 'rate_limited'], [423, 'store_busy'], [408, 'request_timeout']] as const) {
  test(`a photo lookup that fails with ${status} is asked again, not left as no photo`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.route(SKU_PHOTO_STOCK, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SLOT_SVG }))
    await stub(page, generalOrders())
    let asks = 0
    await page.route(/\/skus\/photos\?/, (route) => {
      asks += 1
      if (asks === 1) return refuse(route, status, code)
      return json(route, { photos: {}, stock_photos: { '9100001': SKU_PHOTO_STOCK }, pending: [] })
    })
    await open(page)
    const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
    await spendFakeTime(page, 300_000, async () => (await thumb.locator('img').count()) > 0)
    expect(asks, 'the failed lookup was final: it was never asked again').toBeGreaterThan(1)
    await expect(thumb.locator('img')).toHaveAttribute('src', SKU_PHOTO_STOCK)
  })
}

// A refusal that no retry can change (a bad request, a missing route) is final, as "no photo".
for (const [status, code] of [[400, 'bad_request'], [404, 'not_found']] as const) {
  test(`a photo lookup refused with ${status} is not asked again, and settles on no photo`, async ({ page }) => {
    test.setTimeout(90_000)
    await stub(page, generalOrders())
    let asks = 0
    await page.route(/\/skus\/photos\?/, (route) => {
      asks += 1
      return refuse(route, status, code)
    })
    await open(page)
    await expect.poll(() => asks, { message: 'the lookup was never asked' }).toBeGreaterThan(0)
    // Time for a client that settles to settle. Then the count must not move: the loop ends at the
    // first further ask, and a client that keeps asking every few seconds ends it at once.
    await spendFakeTime(page, 20_000)
    const settled = asks
    await spendFakeTime(page, 200_000, async () => asks > settled)
    expect(asks, `a ${status} no retry can change was asked again`).toBe(settled)
    const thumb = page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')
    await expect(thumb).toHaveAttribute('data-missing', 'true')
    await expect(thumb).toContainText('No photo found')
  })
}

test('leaving Sales ends the photo asks for a SKU that is still pending', async ({ page }) => {
  await stub(page, generalOrders())
  let asks = 0
  await page.route(/\/skus\/photos\?/, (route) => {
    asks += 1
    return json(route, { photos: {}, stock_photos: {}, pending: ['9100001'] })
  })
  await open(page)
  await expect(page.locator('.revenue-podium .revenue-tile').first().locator('.bn-thumb')).toHaveAttribute('data-pending', 'true')
  await spendFakeTime(page, 15_000)
  await page.evaluate(() => {
    window.location.hash = '#/mix'
  })
  await expect(page.locator('.revenue-podium')).toBeHidden()
  await page.waitForTimeout(100) // keep: an ask already in flight when the screen closed settles on the real clock
  const final = asks
  await spendFakeTime(page, 120_000)
  expect(asks).toBe(final)
})

/** `count` one-line September orders, each its own SKU and each worth $1 less than the one
 *  before, so gross-descending puts SKU `n` at rank `n` — the board's own row number. */
function skuOf(rank: number): string {
  return `95${String(rank).padStart(5, '0')}`
}
function stockOf(rank: number): string {
  return `https://tcgplayer-cdn.tcgplayer.com/product/${skuOf(rank)}_200w.jpg`
}
function manyOrders(count: number): OrderRow[] {
  return Array.from({ length: count }, (_, i) =>
    orderRow({
      number: `ORD-${3000 + i}`,
      placed_at: '2026-09-05T10:00:00+00:00',
      status: 'Shipped',
      lines: [line({ sku: skuOf(i + 1), name: `Printing ${String(i + 1).padStart(2, '0')}`, unit_price: (100 - i).toFixed(2) })],
    }),
  )
}

function rankOf(sku: string): number {
  return Number(sku.slice(2))
}
/** The SKUs one `/skus/photos` call names. */
function skusOfCall(route: Route): string[] {
  return new URL(route.request().url()).searchParams.getAll('sku')
}
/** A stock photo for each SKU, answered the way `do_skus_photos` answers one. */
function stockFor(skus: string[]) {
  return { photos: {}, stock_photos: Object.fromEntries(skus.map((sku) => [sku, stockOf(rankOf(sku))])), pending: [] }
}
/** What every board row (rank 4 and up; the podium draws the top three) draws right now, by rank:
 *  its photo's URL, `pending` while its SKU is still out, or `none`. One read, so a 120-row board
 *  needs no scrolling: the `<img>` is in the page whether or not it has been fetched. */
async function boardThumbs(page: Page): Promise<Map<number, string>> {
  const rows = await page.locator('.revenue-board li').evaluateAll((items) =>
    items.map((item) => {
      const thumb = item.querySelector('.bn-thumb')
      const state = thumb?.querySelector('img')?.getAttribute('src') ?? (thumb?.getAttribute('data-pending') === 'true' ? 'pending' : 'none')
      return [item.querySelector('.revenue-board-rk')?.textContent?.trim() ?? '', state] as [string, string]
    }),
  )
  return new Map(rows.map(([rank, state]) => [Number(rank), state]))
}
/** The ranks from `from` to `to` whose rows do not draw their own photo. */
async function undrawn(page: Page, from: number, to: number): Promise<number[]> {
  const thumbs = await boardThumbs(page)
  return Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((rank) => thumbs.get(rank) !== stockOf(rank))
}
async function stubStockImages(page: Page) {
  await page.route(/tcgplayer-cdn\.tcgplayer\.com\/product\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SLOT_SVG }),
  )
}

/** `server/capture_server.py`'s `SKUS_PHOTOS_LIMIT`: one call may name this many SKUs and no more. */
const SKUS_PHOTOS_LIMIT = 40

test('under Show all, no photo call names more SKUs than the server answers, and every row draws its photo', async ({ page }) => {
  await stubStockImages(page)
  await stub(page, manyOrders(120))
  const sizes: number[] = []
  const asked = new Set<string>()
  await page.route(/\/skus\/photos\?/, (route) => {
    const skus = skusOfCall(route)
    sizes.push(skus.length)
    // The server's own answer to a call over the limit (`do_skus_photos`).
    if (skus.length > SKUS_PHOTOS_LIMIT) return refuse(route, 400, 'too_many_skus')
    skus.forEach((sku) => asked.add(sku))
    return json(route, stockFor(skus))
  })
  await open(page)
  await page.getByRole('button', { name: 'Show all 120' }).click()
  // Every SKU is asked in lawful calls, or one call is refused: either ends the wait.
  await expect
    .poll(() => Math.max(...sizes) > SKUS_PHOTOS_LIMIT || asked.has(skuOf(120)), { message: 'the last SKU was never asked about' })
    .toBe(true)
  expect(Math.max(...sizes), `one call named ${Math.max(...sizes)} SKUs; the server refuses over ${SKUS_PHOTOS_LIMIT} (too_many_skus)`).toBeLessThanOrEqual(SKUS_PHOTOS_LIMIT)
  await expect.poll(() => undrawn(page, 4, 120), { message: 'rows that did not draw their photo' }).toEqual([])
})

// The next two cases answer a call of any size. They are about WHEN a batch's answer lands and
// WHICH SKUs are asked again; the call-size limit is the case above's.

test('a photo answered by an early batch draws before the later batches answer', async ({ page }) => {
  await stubStockImages(page)
  await stub(page, manyOrders(120))
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const answered: string[] = []
  await page.route(/\/skus\/photos\?/, async (route) => {
    const skus = skusOfCall(route)
    // The call that carries the last SKU does not answer until this case lets it.
    if (skus.includes(skuOf(120))) await held
    else answered.push(...skus)
    return json(route, stockFor(skus))
  })
  try {
    await open(page)
    await page.getByRole('button', { name: 'Show all 120' }).click()
    // A SKU past the first ten (the window the screen asked about on arrival) that a call has answered.
    await expect.poll(() => answered.find((sku) => rankOf(sku) > 10) ?? null, { message: 'no call past the first window was answered' }).not.toBeNull()
    const early = rankOf(answered.find((sku) => rankOf(sku) > 10) ?? '')
    await expect
      .poll(async () => (await boardThumbs(page)).get(early), { message: `row ${early}'s call answered, and the row waited for a later call` })
      .toBe(stockOf(early))
    expect((await boardThumbs(page)).get(120), 'the row still out holds its slot, not a no-photo state').toBe('pending')
  } finally {
    release()
  }
  await expect.poll(() => undrawn(page, 4, 120), { message: 'rows that did not draw their photo' }).toEqual([])
})

test('when one photo batch fails, the batches that answered are not asked again', async ({ page }) => {
  test.setTimeout(90_000)
  await stubStockImages(page)
  await stub(page, manyOrders(120))
  const calls: { skus: string[]; failed: boolean }[] = []
  await page.route(/\/skus\/photos\?/, (route) => {
    const skus = skusOfCall(route)
    // The call that carries the last SKU fails once, as a busy server does.
    const failed = skus.includes(skuOf(120)) && !calls.some((call) => call.failed)
    calls.push({ skus, failed })
    return failed ? refuse(route, 503, 'unavailable') : json(route, stockFor(skus))
  })
  await open(page)
  await page.getByRole('button', { name: 'Show all 120' }).click()
  await spendFakeTime(page, 300_000, async () => (await boardThumbs(page)).get(120) === stockOf(120))
  expect(await undrawn(page, 4, 120), 'rows that did not draw their photo').toEqual([])
  const failedSkus = new Set(calls.find((call) => call.failed)?.skus)
  const times = new Map<string, number>()
  calls.forEach((call) => call.skus.forEach((sku) => times.set(sku, (times.get(sku) ?? 0) + 1)))
  const wrong = [...times]
    .filter(([sku, n]) => n !== (failedSkus.has(sku) ? 2 : 1))
    .map(([sku, n]) => `row ${rankOf(sku)} asked ${n} times`)
  expect(wrong.slice(0, 5), `${wrong.length} SKUs were asked the wrong number of times: each SKU of the failed batch twice, every other SKU once`).toEqual([])
})

test('under Show all, no two photo calls are ever in flight at once, on the first pass or on any retry', async ({ page }) => {
  test.setTimeout(120_000)
  await stub(page, manyOrders(400))
  let calls = 0
  let inFlight = 0
  let peak = 0
  await page.route(/\/skus\/photos\?/, async (route) => {
    const skus = skusOfCall(route)
    calls += 1
    inFlight += 1
    peak = Math.max(peak, inFlight)
    await new Promise((resolve) => setTimeout(resolve, 25)) // keep: real time, so two calls that overlap are both open at once
    // Closed before the answer goes out, so a client that asks again the moment it hears is never counted as overlapping.
    inFlight -= 1
    // Every batch answers pending: each one is asked again, on every retry step.
    return json(route, { photos: {}, stock_photos: {}, pending: skus })
  })
  await open(page)
  // The first window is answered and nothing is in flight when Show all is pressed, so what is
  // counted below is the client's own overlap and not a call the press left behind.
  await expect.poll(() => calls > 0 && inFlight === 0, { intervals: [10, 20], message: 'the first window was never answered' }).toBe(true)
  await page.getByRole('button', { name: 'Show all 400' }).click()
  // The first pass over 400 SKUs, then retry steps. Two full retry rounds of the ten batches
  // (and the first window) is the least that proves a retry was asked at all.
  await spendFakeTime(page, 600_000, async () => peak > 1 || calls >= 31)
  expect(peak, `${peak} photo calls were in flight at once; each call must wait for the one before it, retries included`).toBeLessThanOrEqual(1)
  expect(calls, 'too few photo calls: the retry steps never ran, so no overlap was looked for').toBeGreaterThanOrEqual(31)
})


/* -------------------------------------------- the seven owner-reported Sales defects */

/** A holdings payload whose first day priced 1 of 10 names ($1) — the partial first sweep
 *  that drew a false cliff — then two full days. */
async function stubShelf(page: Page, over: Record<string, unknown> = {}) {
  await page.route(/\/pipeline\/holdings-value\?/, (route) =>
    json(route, {
      range: 'month',
      width_days: 1,
      history_begins: '2026-08-21',
      at: '2026-09-19T00:00:00+00:00',
      on_hand_names: 10,
      totals: [
        { start: '2026-08-21', value: '1.00', priced_names: 1, unpriced_names: 9, gap_before: false },
        { start: '2026-08-22', value: '100.00', priced_names: 9, unpriced_names: 1, gap_before: false },
        { start: '2026-08-23', value: '110.00', priced_names: 8, unpriced_names: 2, gap_before: false },
      ],
      unmarked: { names: 1 },
      sealed_excluded: { names: 0, reason: 'sealed product has no card record' },
      headline: { value: '125.00', priced_names: 9, oldest: '2026-08-01' },
      ...over,
    }),
  )
}

test('the shelf states two distinct counts: priced at the last reading, and never priced (defect 1)', async ({ page }) => {
  await stub(page, generalOrders())
  await stubShelf(page)
  await open(page, '?period=all')
  const shelf = page.locator('.revenue-shelf')
  await expect(shelf, 'the count is the headline\'s, not the last night\'s').toContainText('9 of 10 priced')
  await expect(shelf).toContainText(/\b1 card\b.*never had a price/)
  await expect(shelf).not.toContainText('not yet')
  await expect(shelf).not.toContainText(/\d+ unpriced/)

  await stubShelf(page, { sealed_excluded: { names: 2, reason: 'sealed product has no card record' } })
  await page.reload()
  /* Each note is its own element with no space between two, so a count is matched on its note. */
  const note = (text: RegExp) => shelf.locator('.revenue-shelf-note').filter({ hasText: text })
  await expect(note(/^2 sealed$/), 'a sealed count above zero is said').toHaveCount(1)

  await stubShelf(page, { unmarked: { names: 0 } })
  await page.reload()
  await expect(shelf).toContainText('9 of 10 priced')
  await expect.soft(note(/^0 cards? /), 'a count of zero cards without a price is not drawn').toHaveCount(0)
  await expect.soft(note(/^0 sealed$/), 'a count of zero sealed is not drawn').toHaveCount(0)
})

/* The newest reading of the line, on a clock of Sep 19: "the last N days" is true of today's only. */
for (const c of [
  { age: 'today', days: ['2026-09-17', '2026-09-18', '2026-09-19'], words: 'Daily, over the last 2 days' },
  { age: 'five days old', days: ['2026-09-12', '2026-09-13', '2026-09-14'], words: 'Daily, 2 days ending Sep 14, 2026' },
]) test(`a partial first sweep is left off the line, never drawn as a zero, and a newest reading of ${c.age} is said as such (defect 2)`, async ({ page }) => {
  await stub(page, generalOrders())
  await stubShelf(page, {
    totals: [
      { start: c.days[0], value: '1.00', priced_names: 1, unpriced_names: 9, gap_before: false },
      { start: c.days[1], value: '100.00', priced_names: 9, unpriced_names: 1, gap_before: false },
      { start: c.days[2], value: '110.00', priced_names: 8, unpriced_names: 2, gap_before: false },
    ],
  })
  await open(page, '?period=all')
  const shelf = page.locator('.revenue-shelf')
  // Two full days draw one polyline of two points; the $1 day is not a point on it.
  const points = await page.locator('.revenue-spark polyline').getAttribute('points')
  expect(points?.trim().split(/\s+/)).toHaveLength(2)
  await expect(shelf).toContainText(/1 early reading left off because too few of your cards had prices\./)
  await expect(shelf.locator('.revenue-shelf-note', { hasText: 'Daily' })).toHaveText(c.words)
})

test('the shelf range uses the page picker words (defect 3)', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  const pageWords = await page.getByRole('group', { name: 'Period' }).getByRole('button').allInnerTexts()
  const shelf = await page.getByRole('group', { name: 'Time range' }).getByRole('button').allInnerTexts()
  expect(shelf.length).toBeGreaterThan(0)
  // Every shelf word except its finest range ("1 month", which the page has no tab for) is one the page says.
  for (const word of shelf.filter((w) => w !== '1 month')) expect(pageWords).toContain(word)
  expect(shelf).not.toContain('Month')
  expect(shelf).not.toContain('Quarter')
})

test('"gross" is said once: the eyebrow, not the subtitle or the sort (defect 4)', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  // The summary renders only once the orders land; count after that, never before.
  await expect(page.locator('.revenue-summary')).toBeVisible()
  const words = await page.locator('main.revenue').innerText()
  expect(words.match(/gross/gi) ?? []).toHaveLength(1)
  await expect(page.locator('.revenue-summary .bn-eyebrow').first()).toContainText(/^gross/i)
})

test('the shelf sits in its own row, so the totals and bars leave no empty band (defect 5)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await stub(page, generalOrders())
  await stubShelf(page)
  await open(page, '?period=all')
  const lead = await page.locator('.revenue-summary-lead').boundingBox()
  const months = await page.locator('.revenue-months').boundingBox()
  const shelf = await page.locator('.revenue-shelf').boundingBox()
  expect(lead && months && shelf).toBeTruthy()
  // Beside each other, not under one another, and the shelf is below both.
  expect(months!.x).toBeGreaterThan(lead!.x + lead!.width - 1)
  expect(shelf!.y).toBeGreaterThanOrEqual(months!.y + months!.height - 1)
  // The strip is no taller than the totals need (a 3x blank block was the defect).
  expect(months!.height).toBeLessThanOrEqual(lead!.height + 60)
  const tallest = await page
    .locator('.revenue-month-bar')
    .evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().height)))
  expect(tallest).toBeGreaterThan(80)
})

test('only leading and trailing partial readings are trimmed, so a thin reading between them stays on the line', async ({ page }) => {
  await stub(page, generalOrders())
  await stubShelf(page, {
    totals: [
      { start: '2026-08-21', value: '1.00', priced_names: 1, unpriced_names: 9, gap_before: false },
      { start: '2026-08-22', value: '100.00', priced_names: 9, unpriced_names: 1, gap_before: false },
      { start: '2026-08-23', value: '50.00', priced_names: 4, unpriced_names: 6, gap_before: false },
      { start: '2026-08-24', value: '110.00', priced_names: 9, unpriced_names: 1, gap_before: false },
      { start: '2026-08-25', value: '20.00', priced_names: 3, unpriced_names: 7, gap_before: false },
    ],
  })
  await open(page, '?period=all')
  const points = await page.locator('.revenue-spark polyline').getAttribute('points')
  expect(points?.trim().split(/\s+/)).toHaveLength(3)
  await expect(page.locator('.revenue-shelf-note', { hasText: 'left off' })).toHaveText([
    '1 early reading left off because too few of your cards had prices.',
    '1 recent reading left off because not all of your cards had prices.',
  ])
  await expect(page.locator('.revenue-shelf'), 'a line that stops short names its last day').toContainText('Daily, 3 days ending Aug 24, 2026')
  await expect(page.locator('.revenue-shelf')).toContainText('9 of 10 priced')
})

test('a sealed line lands on Sealed and an unrecorded rarity is said plainly (defects 7 and 8)', async ({ page }) => {
  await stub(page, [
    orderRow({
      number: 'ORD-2001',
      lines: [
        // The server completes a missing condition from the title's own " - Unopened" (the
        // harness's t7 check pins that); this pins that the screen routes it by that condition.
        line({
          sku: '8609043',
          name: 'Pokemon - SV09: Journey Together: Journey Together Enhanced Booster Box - Unopened',
          condition: 'Unopened',
          rarity: null,
          quantity: 6,
          unit_price: '100.00',
        }),
        // A single whose SKU left the table: no rarity to read.
        line({ sku: '9000001', name: 'Old Card', condition: 'Near Mint', rarity: null, quantity: 1, unit_price: '5.00' }),
        // A title-only line: the set the server matched it in is `matched_set`, which this screen does not read.
        {
          ...line({
            sku: '9000002',
            name: 'Riftbound League of Legends Trading Card Game - Vendetta: Vendetta Booster Box - Unopened',
            condition: 'Unopened',
            rarity: null,
            quantity: 1,
            unit_price: '90.00',
            product_line: null,
            set_name: null,
          }),
          matched_set: 'Vendetta',
        } as OrderLineWire,
      ],
    }),
  ])
  await open(page, '?period=all')
  await expect(page.locator('.revenue-podium .revenue-tile-name')).toHaveText(['Old Card'])
  await expect(page.locator('.revenue-mix')).toContainText('Rarity not recorded')
  await expect(page.locator('.revenue-mix')).not.toContainText('Unknown rarity')
  await page.getByRole('button', { name: 'Sealed' }).click()
  const names = page.locator('.revenue-podium .revenue-tile-name')
  await expect(names.filter({ hasText: 'Journey Together' })).toContainText('Enhanced Booster Box')
  await expect(names.filter({ hasText: 'Riftbound' }), 'the matched set is not cut out of the name').toContainText('Vendetta: Vendetta Booster Box')
})

test('at 820 the newest month, its bar and its label sit whole inside the strip (fix round)', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  // Twelve months of five-figure sales: too wide for the strip, so it must open at the newest.
  const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']
  await stub(
    page,
    months.map((m, i) =>
      orderRow({
        number: `ORD-${3000 + i}`,
        placed_at: `${m}-05T10:00:00+00:00`,
        lines: [line({ sku: '9100001', name: 'Charizard ex', quantity: 1, unit_price: `${12000 + i * 111}.50` })],
      }),
    ),
  )
  await open(page, '?period=all')
  const strip = await page.locator('.revenue-months').boundingBox()
  const col = page.locator('.revenue-month-col').last()
  for (const part of ['.revenue-month-bar', '.revenue-month-label', '.revenue-month-v']) {
    const box = await col.locator(part).first().boundingBox()
    expect(box).toBeTruthy()
    expect(box!.x).toBeGreaterThanOrEqual(strip!.x - 1)
    expect(box!.x + box!.width).toBeLessThanOrEqual(strip!.x + strip!.width + 1)
  }
})

/* D313: A MONTH PRESS AND ITS CLEAR MOVE NOTHING ABOVE OR BESIDE THE PRESS. The state lives on
   the bar itself. The figures below DO change, since one month holds fewer rows (3 become 1) and
   a different mix, so the table and the mix tile may re-flow; that is class B, one swap in one
   frame. What may never shift is the chart, the summary, the Sold row's controls and search.
   Linux measured 0.042 on the mix tile and table cells alone, which is that swap. Read over the
   half second after each press, at both widths. */
const HELD = /revenue-bar-head|revenue-months|revenue-month-col|revenue-summary|revenue-search|bn-segmented|revenue-shelf|revenue-podium/
for (const width of [1440, 820]) {
  test(`D313: choosing a month and clearing it moves nothing at ${width}`, async ({ page }) => {
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    await stub(page, generalOrders())
    await open(page, '?period=all')
    await settleMotion(page)
    await afterPaint(page)
    const bar = page.locator('.revenue-month-col', { hasText: 'Jul 2026' })
    for (const expected of ['true', null]) {
      /* THE SHIFTS THIS PRESS ADDED, not a time window: a shift is stamped at its frame's start,
         which in a headless run can fall well before the task that caused it. */
      const seen = (await readShifts(page)).shifts.length
      await bar.evaluate((el) => (el as HTMLElement).click())
      if (expected === null) await expect(bar).not.toHaveAttribute('aria-pressed', 'true')
      else await expect(bar).toHaveAttribute('aria-pressed', 'true')
      await page.waitForTimeout(600) // keep: asserts no shift over the window after the press
      await expect(page.locator('.revenue-active-filter')).toHaveCount(0)
      const inWindow = (await readShifts(page)).shifts.slice(seen)
      const beside = inWindow.filter((sh) => sh.moved.some((name) => HELD.test(name)))
      expect(beside, `the press moved ${describeShifts(beside)}`).toEqual([])
      expect(inWindow.length, `the swap took more than one frame: ${describeShifts(inWindow)}`).toBeLessThanOrEqual(1)
    }
  })
}

/* D313 (S10): CHOOSING "ALL" AND CHOOSING BACK MOVES NOTHING ABOVE OR BESIDE THE SUMMARY. The
   summary's lines are each stated at every period, so the box never mounts or unmounts. What is
   below the summary may swap once (the figures change). */
for (const width of [1440, 820]) {
  test(`D313: choosing the All period and back moves nothing above the figures at ${width}`, async ({ page }) => {
    await watchShifts(page)
    await setViewport(page, { width, height: 1000 })
    /* PRIOR-PERIOD SALES, so 3 months carries a comparison clause and All carries none. */
    await stub(page, [
      ...generalOrders(),
      orderRow({
        number: 'ORD-PRIOR',
        placed_at: '2026-05-10T10:00:00+00:00',
        status: 'Shipped',
        lines: [line({ sku: '9300003', name: 'Prior sale', quantity: 1, unit_price: '3.00' })],
      }),
    ])
    await open(page, '?period=3m')
    await settleMotion(page)
    await afterPaint(page)
    for (const label of ['All', '3 months']) {
      const seen = (await readShifts(page)).shifts.length
      await page.getByRole('group', { name: 'Period' }).getByText(label, { exact: true }).click()
      await page.waitForTimeout(700) // keep: asserts no shift over the window after the press
      const inWindow = (await readShifts(page)).shifts.slice(seen)
      const beside = inWindow.filter((sh) => sh.moved.some((name) => HELD.test(name)))
      expect(beside, `choosing ${label} moved ${describeShifts(beside)}`).toEqual([])
      const said = page.locator('.revenue-verdict-said')
      if (label === '3 months') await expect(said).toContainText(' on the same stretch before')
      else await expect(said).not.toContainText('before')
      expect((await said.boundingBox())!.height, 'the order line holds one line box').toBeLessThan(24)
    }
  })
}

/* ======================== MIX ========================================================
   THE SCREEN HALF OF `docs/specs/sales-screen.md`'s MIX CHECKS 14 TO 22. Checks 8 to 13 and 23 are
 * `the pivot cases at the foot of `revenue-math.spec.ts``; 1 to 7 are `harness/tests/t7/stock_mix.py`.
 *
 * BUILDER CONTRACT (what this file reads off the page; all of it is kit markup):
 *   - `Sales | Mix` is a `Segmented`: a button named `Mix`, `aria-pressed` when on.
 *   - the nine dimension filters are `FilterChips` facets, `.bn-fchip > .bn-pick`, labelled Game, Set,
 *     Rarity, Finish, State, Box, Capture week, Sale week, Price band. `countOnly` draws
 *     `.bn-pick-value` as the count of picks ("2"), or "Any" with none.
 *   - Rows and Columns are `Select`s labelled `Rows` and `Columns` (Columns has an option `Nothing`).
 *   - Measures is a `FilterFacet` labelled `Measure`. Its list is `aria-multiselectable` when several
 *     picks are allowed and not when a column split limits it to one.
 *   - Sort is a `SortControl` labelled `Sort`; its direction button is `.bn-sort-dir`.
 *   - the pivot is one `<table>`, header cells `th`, an `All` column last when columns split.
 *   - URL keys are the spec's, with `lens` for `view`: `lens by across measure sort dir` and the dimension ids
 *     `game set rarity finish state box capw salew band`.
 *   - empty states: the sentences in the spec, and for "no cards" a link to Capture.
 * ==================================================================================== */


/* ------------------------------------------------- every figure is the figure its label says */

/** One sold line in one order, on the day given. */
const soldOn = (day: string, over: Partial<OrderLineWire> = {}, order: Partial<OrderRow> = {}) =>
  orderRow({ number: `ORD-${day}-${over.sku ?? '9100001'}`, placed_at: `${day}T12:00:00+00:00`, lines: [line(over)], ...order })

test('the shelf headline is the whole held shelf, never the last night that read four cards', async ({ page }) => {
  await stub(page, generalOrders())
  await stubShelf(page, {
    totals: [
      { start: '2026-09-17', value: '5254.59', priced_names: 10, unpriced_names: 0, gap_before: false },
      { start: '2026-09-18', value: '21.32', priced_names: 4, unpriced_names: 6, gap_before: false },
    ],
    unmarked: { names: 0 },
    headline: { value: '5300.10', priced_names: 10, oldest: '2026-08-03' },
  })
  await open(page, '?period=all')
  await expect(page.locator('.revenue-shelf-figure'), 'the headline figure is the server\'s whole shelf').toContainText('$5,300.10')
  await expect(page.locator('.revenue-shelf'), 'the oldest price used is dated').toContainText('Aug 3')
  await expect(page.locator('.revenue-shelf')).not.toContainText('4 of 10')
})

test('the canceled count is the period\'s own, and says canceled', async ({ page }) => {
  await stub(page, [
    soldOn('2026-08-05'),
    soldOn('2026-08-06', { sku: '9300003' }, { status: 'Canceled' }),
    soldOn('2026-06-06', { sku: '9300004' }, { status: 'Canceled' }),
    soldOn('2026-06-07', { sku: '9300005' }, { status: 'Canceled' }),
  ])
  await open(page, '?period=custom&from=2026-08-01&to=2026-08-31')
  const note = page.locator('.revenue-verdict-canceled')
  await expect(note, 'one order was canceled inside August').toContainText(/\b1\b/)
  await expect(note, 'it says what was left out').toContainText(/cancel/i)
})

test('the shelf refresh button reads the shelf again, after a failed read and after a good one', async ({ page }) => {
  await stub(page, generalOrders())
  let reads = 0
  let up = false
  await page.route(/\/pipeline\/holdings-value\?/, (route) => {
    reads += 1
    if (!up) return refuse(route, 503, 'store_unreadable')
    return json(route, {
      range: 'month', width_days: 1, history_begins: null, at: '2026-09-19T00:00:00+00:00', on_hand_names: 1,
      headline: { value: '7.00', priced_names: 1, oldest: '2026-09-18' },
      totals: [{ start: '2026-09-18', value: '7.00', priced_names: 1, unpriced_names: 0, gap_before: false }],
      unmarked: { names: 0 }, sealed_excluded: { names: 0, reason: 'x' },
    })
  })
  await open(page, '?period=all')
  await expect(page.getByText('Could not read what\'s on the shelf')).toBeVisible()
  const refresh = page.getByRole('button', { name: 'Refresh What\'s on the Shelf' })
  up = true
  await refresh.click()
  await expect(page.locator('.revenue-shelf-figure'), 'the press after a failed read reads again').toContainText('$7.00')
  const before = reads
  await refresh.click()
  await expect.poll(() => reads, { message: 'the press after a good read reads again' }).toBeGreaterThan(before)
})

test('a failed orders read can be tried again on the screen', async ({ page }) => {
  await stub(page, generalOrders())
  let up = false
  await page.route(/\/orders$/, (route) => (up ? json(route, payloadOf(generalOrders())) : route.abort('addressunreachable')))
  await page.goto('/#/revenue?period=all')
  await expect(page.getByText('Could not read your orders')).toBeVisible()
  const again = page.getByRole('button', { name: /try again/i })
  await expect(again, 'the failure carries a retry').toHaveCount(1)
  up = true
  await again.click()
  await expect(page.locator('.revenue-summary-figure')).toContainText('$56.75')
})

/* One foil single, one plain single, one sealed product. */
const threeKinds = () => [
  soldOn('2026-08-05', { sku: '9100001', condition: 'Near Mint Foil', unit_price: '10.00' }),
  soldOn('2026-08-06', { sku: '9100002', name: 'Plain card', unit_price: '5.00' }),
  soldOn('2026-08-07', { sku: '9100003', name: 'Booster Box', condition: 'Unopened', rarity: null, unit_price: '100.00' }),
]

test('the Breakdown\'s Normal figure leaves out what the view hides', async ({ page }) => {
  await stub(page, threeKinds())
  await open(page, '?period=all')
  const normal = page.locator('.revenue-mix-legend > span', { hasText: 'Normal' })
  await expect(normal, 'Singles: the plain single alone').toContainText('$5.00')

  await open(page, '?period=all&view=all')
  await expect(page.locator('main.revenue'), 'All: the sealed line is listed').toContainText('Booster Box')
  await expect(normal, 'All: the sealed $100.00 is not Normal').toContainText('$5.00')
  await expect(page.locator('.revenue-mix-split'), 'and the bar says the same').toHaveAttribute('aria-label', 'Foil $10.00, normal $5.00')

  await open(page, '?period=all&view=sealed')
  await expect(page.locator('.revenue-mix'), 'Sealed: the tile is drawn').toContainText('Sealed')
  await expect(page.locator('.revenue-mix-split'), 'with no finish split').toHaveCount(0)
  await expect(page.locator('.revenue-mix-legend'), 'and no finish legend').toHaveCount(0)
})

test('a sale with no recorded finish has its own share, never Normal', async ({ page }) => {
  await stub(page, [
    ...threeKinds().slice(0, 2),
    soldOn('2026-08-08', { sku: '9100004', name: 'Old Card Near Mint Foil', condition: null, rarity: null, unit_price: '499.00' }),
    soldOn('2026-08-09', { sku: '9100005', name: 'Old Box', condition: null, rarity: null, kind: 'sealed', unit_price: '100.00' }),
  ])
  await open(page, '?period=all&view=all')
  const legend = page.locator('.revenue-mix-legend > span', { hasText: 'Finish not recorded' })
  await expect(legend, 'the share is in the legend, without the sealed line').toContainText('$499.00')
  await expect(page.locator('.revenue-mix-split'), 'and in the bar\'s own words').toHaveAttribute('aria-label', /finish not recorded \$499\.00/i)
  await expect(page.locator('.revenue-mix-split > span')).toHaveCount(3)
  const grounds = new Set<string>()
  for (const { id } of THEMES) {
    await wear(page, id)
    grounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    const { onCard, fromNormal } = await page.locator('.revenue-mix-split').evaluate(paintedContrast)
    expect(onCard, `${id}: the share's fill on the card`).toBeGreaterThanOrEqual(3)
    expect(fromNormal, `${id}: the share's fill is not Normal's`).toBeGreaterThanOrEqual(2)
  }
  expect(grounds.size, 'control: each theme painted its own ground').toBe(THEMES.length)
})

/* The WCAG contrast of the split bar's third fill, as painted over the card's ground: against that
 * ground, and against the second fill. Painted on a canvas, so any color notation and alpha read true. */
function paintedContrast(split: Element): { onCard: number; fromNormal: number } {
  const clear = (c: string) => c === 'transparent' || /[,/]\s*0\)$/.test(c)
  let ground: Element = split.closest('.revenue-mix')!
  while (clear(getComputedStyle(ground).backgroundColor) && ground.parentElement) ground = ground.parentElement
  const context = document.createElement('canvas').getContext('2d')!
  const luminance = (fill: Element) => {
    for (const color of [getComputedStyle(ground).backgroundColor, getComputedStyle(fill).backgroundColor]) {
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
    }
    const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  const [, normal, unrecorded] = [...split.children]
  const third = luminance(unrecorded!)
  return { onCard: ratio(third, luminance(ground)), fromNormal: ratio(third, luminance(normal!)) }
}

test('the empty list says nothing sold under a name only when a name was typed', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=all')
  await page.getByRole('button', { name: 'Sealed' }).click()
  await expect(page.locator('.revenue-podium')).toHaveCount(0)
  await expect(page.locator('main.revenue'), 'nothing was typed').not.toContainText(/under that name/i)
  await page.getByRole('button', { name: 'Singles' }).click()
  await page.getByPlaceholder('Card, set or SKU…').fill('zzzz')
  await expect(page.locator('main.revenue'), 'a typed name that matches nothing says so').toContainText(/under that name/i)
})

test('an emptied From date totals from the first sale, not from today', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=custom&from=2026-09-01&to=2026-09-19')
  await expect(page.locator('.revenue-summary-figure')).toContainText('$3.25')
  await page.getByLabel('From', { exact: true }).fill('')
  await expect(page.locator('.revenue-summary-figure'), 'every sale up to the To date').toContainText('$56.75')
})

test('a pressed week column keeps its amount in its name and speaks of weeks', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page, '?period=custom&from=2026-09-01&to=2026-09-19')
  await page.locator('.revenue-month-col', { hasText: '$3.25' }).click()
  const chosen = page.locator('.revenue-month-col[aria-pressed="true"]')
  await expect.soft(chosen, 'the hover text speaks of weeks').not.toHaveAttribute('title', /month/i)
  await expect.soft(chosen, 'the accessible name keeps the amount').toHaveAccessibleName(/\$3\.25/)
})

test('places 4 to 10 draw the Foil pill the podium draws', async ({ page }) => {
  await stub(page, [1, 2, 3, 4, 5].map((n) =>
    soldOn('2026-08-05', { sku: `910000${n}`, name: `Card ${n}`, condition: n === 5 ? 'Near Mint' : 'Near Mint Foil', unit_price: `${20 - n}.00` })))
  await open(page, '?period=all')
  const rows = page.locator('.revenue-board > li')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).getByText('Foil', { exact: true }), 'the fourth is a foil').toHaveCount(1)
  await expect(rows.nth(1).getByText('Foil', { exact: true }), 'the fifth is not').toHaveCount(0)
})

for (const width of [1440, 820]) {
  test(`every rule line of the Sales table runs level past the name, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stub(page, [
      soldOn('2026-08-05', { name: 'Ahri' }),
      soldOn('2026-08-06', { sku: '9100002', name: 'A very long card name that runs on and on past any column that this table could give it, and then on again for a second and a third line of the same words' }),
    ])
    await open(page, '?period=all')
    const rows = page.locator('.revenue-table tbody tr')
    await expect(rows).toHaveCount(2)
    await settleMotion(page)
    for (const i of [0, 1]) {
      const bottoms = await rows.nth(i).locator(':scope > td').evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().bottom))
      expect(Math.max(...bottoms) - Math.min(...bottoms), `row ${i + 1}: every cell ends on one line`).toBeLessThanOrEqual(1)
    }
    const long = rows.filter({ hasText: 'A very long card name' }).locator(':scope > td').nth(1).locator('a')
    expect(await long.evaluate((a) => a.getClientRects().length), 'control: the long name wraps onto a second line').toBeGreaterThan(1)
  })
}

test('the Breakdown amounts stay inside their card at 1440', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await stub(page, [
    soldOn('2026-08-05', { condition: 'Near Mint Foil', unit_price: '123456.78' }),
    soldOn('2026-08-06', { sku: '9100002', unit_price: '198765.43' }),
  ])
  await open(page, '?period=all')
  const card = page.locator('.revenue-mix')
  await expect(card.locator('.revenue-mix-legend')).toContainText('$198,765.43')
  await settleMotion(page)
  const past = await card.evaluate((el) => {
    const edge = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight)
    return Math.max(...[...el.querySelectorAll('.revenue-mix-legend > span')].map((s) => s.getBoundingClientRect().right - edge))
  })
  expect(past, 'an amount runs past the card\'s padding').toBeLessThanOrEqual(0.5)
})

test('after a change on Sales, the first press on another screen leaves Sales', async ({ page }) => {
  await stub(page, generalOrders())
  await open(page)
  await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '3 months' }).click()
  await expect(page).toHaveURL(/period=3m/)
  await page.getByRole('link', { name: /^Orders/ }).first().click()
  await settleMotion(page)
  await page.waitForTimeout(300) // keep: asserts Sales never writes its own hash back
  await expect(page).toHaveURL(/#\/orders/)
  await expect(page.locator('main.revenue')).toHaveCount(0)
})

const HERE = dirname(fileURLToPath(import.meta.url))

const DIMENSIONS = ['Game', 'Set', 'Rarity', 'Finish', 'State', 'Box', 'Capture Week', 'Sale Week', 'Price Band']

type Wire = Record<string, unknown>
const wire = (over: Wire = {}): Wire => ({
  game: 'riftbound', set: 'Origins', rarity: 'Rare', finish: 'Near Mint', state: 'On hand', box: 'Alpha',
  capturedWeek: '2026-09-14', soldWeek: null, sku: 'S1', price: 2.5, soldRecent: 0, ...over,
})
/** Riftbound has the most cards, so it is the Game filter's rest pick. */
const CARDS: Wire[] = [
  wire(), wire(), wire({ rarity: 'Epic', sku: 'S2', price: 6 }), wire({ rarity: 'Common', sku: 'S3', price: 0.4 }),
  wire({ set: 'Spirit', rarity: 'Epic', sku: 'S4', price: 12 }), wire({ set: 'Spirit', box: 'Beta', sku: 'S5' }),
  wire({ state: 'Sold', soldWeek: '2026-09-14', soldRecent: 1 }), wire({ state: 'Sold', soldWeek: '2026-08-31', rarity: 'Epic', sku: 'S2', price: 6 }),
  wire({ state: 'Not matched yet', sku: null, price: null, rarity: 'Rare or Epic' }),
  wire({ game: 'pokemon', set: 'Scarlet', rarity: 'Uncommon', sku: 'P1', price: 0.8, box: 'Beta' }),
  wire({ game: 'pokemon', set: 'Scarlet', rarity: 'Rare', sku: 'P2', price: 22, box: 'Beta' }),
]

async function stubMix(page: Page, cards: Wire[] = CARDS) {
  await page.route(/\/stock\/mix$/, (route) => json(route, { asOf: '2026-09-19T15:00:00+00:00', cards }))
  await page.route(/\/orders$/, (route) =>
    json(route, {
      summary: '0 orders', orders: [],
      resolution: { orders: [], counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 } },
    }),
  )
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: {} }))
  await page.route(/\/pipeline\/holdings-value\?/, (route) =>
    json(route, {
      range: 'month', width_days: 1, history_begins: null, at: '2026-09-19T00:00:00+00:00', on_hand_names: 0,
      headline: { value: '0.00', priced_names: 0, oldest: null }, totals: [], unmarked: { names: 0 }, sealed_excluded: { names: 0, reason: 'x' },
    }),
  )
}

async function openMix(page: Page, query = '?lens=mix') {
  await page.goto(`/#/revenue${query}`)
  await expect(page.getByRole('button', { name: 'Mix', exact: true }), 'Sales offers a Mix segment').toBeVisible()
  await expect(page.locator('table')).toBeVisible()
}

const trigger = (page: Page, label: string) =>
  page.locator('.bn-pick', { has: page.locator('.bn-pick-label', { hasText: new RegExp(`^${label}$`) }) })
const valueOf = (page: Page, label: string) => trigger(page, label).locator('.bn-pick-value').innerText()
const option = (page: Page, name: string) =>
  page.getByRole('option', { name: new RegExp(`^${name.replace(/[$]/g, '\\$')}(\\s+\\d+)?$`) })

/** Pick one option from a single-pick control, which closes its own list. */
async function choose(page: Page, label: string, name: string) {
  await trigger(page, label).click()
  await option(page, name).click()
  await settleMotion(page)
}
/** Toggle one option of a multi-pick facet, then close its list. */
async function toggleMulti(page: Page, label: string, name: string) {
  await trigger(page, label).click()
  await option(page, name).click()
  await page.keyboard.press('Escape')
  await settleMotion(page)
}
const queryOf = async (page: Page) => new URLSearchParams(((await hashOf(page)).split('?')[1] ?? ''))
const hashOf = (page: Page) => page.evaluate(() => location.hash)
const tableText = (page: Page) => page.locator('table').innerText()

/* 14 ---------------------------------------------------------------------------------------- */
test('14. nine filter dropdowns draw, and a trigger with picks shows their count', async ({ page }) => {
  await stubMix(page)
  await openMix(page)
  for (const label of DIMENSIONS) {
    await expect(page.locator('.bn-fchip').locator(trigger(page, label)), `${label} is a kit facet`).toHaveCount(1)
  }
  expect(await valueOf(page, 'Rarity'), 'no pick reads Any').toBe('Any')
  await toggleMulti(page, 'Rarity', 'Epic')
  await toggleMulti(page, 'Rarity', 'Common')
  expect(await valueOf(page, 'Rarity'), 'a countOnly trigger shows the count of picks').toBe('2')
  await trigger(page, 'Rarity').click()
  await expect(option(page, 'Rare'), 'every option stays offered').toBeVisible()
})

/* 15 ---------------------------------------------------------------------------------------- */
test('15. a column split limits Measures to one pick, no split allows several', async ({ page }) => {
  await stubMix(page)
  await openMix(page)
  const picked = (label: string) => page.getByRole('listbox', { name: label }).locator('[aria-selected="true"]')
  // Rest view splits columns by Rarity.
  await trigger(page, 'Measure').click()
  await expect(page.getByRole('listbox', { name: 'Measure' })).not.toHaveAttribute('aria-multiselectable', 'true')
  await option(page, 'Sold').click()
  await trigger(page, 'Measure').click()
  await expect(picked('Measure'), 'a pick replaces, never adds').toHaveCount(1)
  await page.keyboard.press('Escape')

  await choose(page, 'Columns', 'Nothing')
  await trigger(page, 'Measure').click()
  await expect(page.getByRole('listbox', { name: 'Measure' })).toHaveAttribute('aria-multiselectable', 'true')
  await option(page, 'On Hand').click()
  await expect(picked('Measure'), 'two picks with no split').toHaveCount(2)
  await page.keyboard.press('Escape')
  // One column per measure, plus the row-name column.
  await expect(page.locator('table thead th')).toHaveCount(3)

  // Splitting again rewrites the picks to one and never leaves two.
  await choose(page, 'Columns', 'Finish')
  await trigger(page, 'Measure').click()
  await expect(picked('Measure')).toHaveCount(1)
})

/* 16, 17 ------------------------------------------------------------------------------------ */
async function countHistory(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __push: number; __replace: number }
    w.__push = 0
    w.__replace = 0
    const push = history.pushState.bind(history)
    const replace = history.replaceState.bind(history)
    history.pushState = (...a) => ((w.__push += 1), push(...a))
    history.replaceState = (...a) => ((w.__replace += 1), replace(...a))
  })
}
const counts = (page: Page) =>
  page.evaluate(() => ({ push: (window as never as { __push: number }).__push, replace: (window as never as { __replace: number }).__replace }))

test('16. every control writes the URL with replaceState, and a reload restores the same table', async ({ page }) => {
  await countHistory(page)
  await stubMix(page)
  await openMix(page)
  const steps: Array<[string, () => Promise<void>, (q: URLSearchParams) => boolean]> = [
    ['Rows', () => choose(page, 'Rows', 'Box'), (q) => q.get('by') === 'box'],
    ['Columns', () => choose(page, 'Columns', 'Finish'), (q) => q.get('across') === 'finish'],
    ['a filter', () => toggleMulti(page, 'Rarity', 'Epic'), (q) => q.getAll('rarity').map((v) => v.toLowerCase()).join() === 'epic'],
    ['Measure', () => choose(page, 'Measure', 'Sold'), (q) => q.getAll('measure').join() === 'sold'],
    ['Sort key', () => choose(page, 'Sort', 'Sold'), (q) => q.get('sort') === 'sold'],
    ['Sort direction', () => page.locator('.bn-sort-dir').click(), (q) => q.has('dir')],
  ]
  for (const [name, press, expectQuery] of steps) {
    const before = await counts(page)
    await press()
    await settleMotion(page)
    expect(expectQuery(await queryOf(page)), `${name} writes its key: ${await hashOf(page)}`).toBe(true)
    const after = await counts(page)
    expect(after.push, `${name} never pushes a history entry`).toBe(before.push)
    expect(after.replace, `${name} replaces the entry`).toBeGreaterThan(before.replace)
  }
  const drawn = await tableText(page)
  const hash = await hashOf(page)
  await page.reload()
  await expect(page.locator('table')).toBeVisible()
  expect(await hashOf(page), 'the reload keeps the URL').toBe(hash)
  expect(await tableText(page), 'the reload draws the same table').toBe(drawn)
})

test('17. a rest view writes no query beyond lens=mix', async ({ page }) => {
  await stubMix(page)
  await openMix(page)
  expect(await hashOf(page)).toBe('#/revenue?lens=mix')
  await choose(page, 'Rows', 'Box')
  expect(await hashOf(page)).toContain('by=box')
  await choose(page, 'Rows', 'Set') // back to the rest value
  expect(await hashOf(page), 'a key at rest is omitted again').toBe('#/revenue?lens=mix')
})

/* 18 ---------------------------------------------------------------------------------------- */
test('18. Sales | Mix adds no route: the nav and the path are as they were', async ({ page }) => {
  await stubMix(page)
  await page.goto('/#/revenue')
  const nav = page.locator('.bn-side a.bn-nav-link')
  await expect(nav.first()).toBeVisible()
  const before = await nav.allInnerTexts()
  const mix = page.getByRole('button', { name: 'Mix', exact: true })
  await expect(mix, 'Sales offers a Mix segment').toBeVisible()
  await mix.click()
  await expect(page.locator('table')).toBeVisible()
  expect(await page.evaluate(() => location.hash.split('?')[0])).toBe('#/revenue')
  expect(await nav.allInnerTexts()).toEqual(before)
  expect(before.join(' ')).not.toMatch(/\bMix\b/)
  await page.goto('/#/mix')
  await expect(page.getByRole('button', { name: 'Mix', exact: true }), '#/mix is not a screen').toHaveCount(0)
})

/* 19 ---------------------------------------------------------------------------------------- */
test('19. a press on any control fires no request', async ({ page }) => {
  await stubMix(page)
  await openMix(page)
  await settleMotion(page)
  const sent: string[] = []
  page.on('request', (req) => {
    if (['fetch', 'xhr'].includes(req.resourceType())) sent.push(`${req.method()} ${req.url()}`)
  })
  await choose(page, 'Rows', 'Box')
  await choose(page, 'Columns', 'Finish')
  await toggleMulti(page, 'Rarity', 'Epic')
  await toggleMulti(page, 'Set', 'Spirit')
  await choose(page, 'Measure', 'Sold')
  await choose(page, 'Sort', 'Sold')
  await page.locator('.bn-sort-dir').click()
  await page.waitForTimeout(400) // keep: asserts nothing is sent in the window after the last press
  expect(sent).toEqual([])
})

/* 20 ---------------------------------------------------------------------------------------- */
test('20. the empty store shows one sentence and one action', async ({ page }) => {
  await stubMix(page, [])
  await page.goto('/#/revenue?lens=mix')
  await expect(page.getByText('No cards captured yet. Capture a card and its mix shows here.')).toBeVisible()
  await expect(page.locator('table')).toHaveCount(0)
  const action = page.locator('main').getByRole('link', { name: /capture/i })
  await expect(action).toHaveCount(1)
  await expect(action).toHaveAttribute('href', /#\/capture/)
})

test('20. a filter that matches nothing shows one sentence and one action, Clear all', async ({ page }) => {
  await stubMix(page)
  await openMix(page)
  await toggleMulti(page, 'Set', 'Scarlet') // riftbound (the Game rest pick) has no Scarlet cards
  await expect(page.getByText('No cards match these filters.')).toBeVisible()
  await expect(page.locator('table')).toHaveCount(0)
  const clear = page.getByRole('button', { name: 'Clear all' })
  await expect(clear, 'one action').toHaveCount(1)
  await clear.click()
  await expect(page.locator('table')).toBeVisible()
  await expect(page.getByText('No cards match these filters.')).toHaveCount(0)
})

/* 21 ---------------------------------------------------------------------------------------- */
test('21. the Mix bar is kit controls only: no hand-rolled select, no pill row', async ({ page }) => {
  const file = resolve(HERE, '../src/MixView.tsx')
  expect(existsSync(file), 'app/src/MixView.tsx exists').toBe(true)
  const src = existsSync(file) ? readFileSync(file, 'utf8') : ''
  expect(src).toMatch(/\bFilterChips\b/)
  expect(src, 'no native select').not.toMatch(/<select\b/)
  expect(src, 'no hand-rolled pill row').not.toMatch(/className=["'{`][^>]*\bbn-(pill|fchip|seg)\b/)
  expect(readFileSync(resolve(HERE, '../src/kit/data.tsx'), 'utf8'), 'FilterFacet gains countOnly').toMatch(/countOnly/)
  await stubMix(page)
  await openMix(page)
  const heights = await page.locator('.bn-filterchips .bn-pick').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
  expect(heights.length).toBeGreaterThanOrEqual(DIMENSIONS.length)
  expect(Math.min(...heights), 'every facet is a 40px kit control').toBeGreaterThanOrEqual(40)
})

/* 22 ---------------------------------------------------------------------------------------- */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`22. Mix at ${width} in ${theme}: one page, no sideways scroll, nothing moves on a press`, async ({ page }) => {
      await watchShifts(page)
      await setViewport(page, { width, height: 1000 })
      await page.emulateMedia({ colorScheme: theme })
      await stubMix(page)
      await openMix(page)
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
      await settleMotion(page)
      await expect(page.locator('[data-bn-page]')).toHaveCount(1)
      await expect(page.locator('h1')).toHaveCount(1)
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(sideways, 'no horizontal page scroll').toBeLessThanOrEqual(0)
      const frame = await page.locator('table').evaluate((el) => {
        const box = el.closest('[data-bn-page]')!.getBoundingClientRect()
        const own = el.getBoundingClientRect()
        return { pageRight: box.right, tableRight: own.right }
      })
      expect(frame.tableRight, 'the table scrolls inside its frame, never past the page').toBeLessThanOrEqual(frame.pageRight + 1)
      const seen = (await readShifts(page)).shifts.length
      await choose(page, 'Rows', 'Box')
      await page.waitForTimeout(600) // keep: asserts no shift over the window after the press
      const moved = (await readShifts(page)).shifts.slice(seen).filter((sh) => sh.moved.some((n) => /bn-filterchips|bn-pick|bn-sort|bn-seg/.test(n)))
      expect(moved, `the press moved ${describeShifts(moved)}`).toEqual([])
    })
  }
}

/* A sold card's band and median are what one copy sold for: the SKU's gross over the copies sold,
   not over the few cards the store marked sold. Revenue stays the whole gross. */
test('Mix prices a sold card at the average sale price, and a card with no sale has no price', async ({ page }) => {
  await stubMix(page, [
    wire({ state: 'Sold', soldWeek: '2026-09-14', sku: 'S9', price: 5 }),
    wire({ state: 'Sold', soldWeek: '2026-09-14', sku: 'S9', price: 5 }),
    wire({ state: 'Sold', soldWeek: '2026-09-14', sku: 'S8', price: 5 }),
  ])
  await page.route(/\/orders$/, (route) => json(route, payloadOf([
    soldOn('2026-09-10', { sku: 'S9', quantity: 28, unit_price: '3.00' }),
    soldOn('2026-09-11', { sku: 'S9', quantity: 5, unit_price: null }),
  ])))
  const rowOf = (name: string) => page.locator('table tbody tr', { hasText: name })
  await openMix(page, '?lens=mix&by=band&across=none&measure=sold')
  await expect(rowOf('$1 to $5'), 'two cards at $3.00 each').toContainText('2')
  await expect(rowOf('No price yet'), 'the card no order sold has no price').toContainText('1')
  await openMix(page, '?lens=mix&by=set&across=none&measure=median')
  await expect(rowOf('Origins'), 'the median sale is $3.00').toContainText('$3.00')
  await openMix(page, '?lens=mix&by=set&across=none&measure=revenue')
  await expect(rowOf('Origins'), 'revenue is still the whole gross').toContainText('$84.00')
})

test('the Measures chip draws no X at its rest pick, and the X works on any other', async ({ page }) => {
  await stubMix(page)
  await openMix(page, '?lens=mix&across=none')
  await expect(page.getByRole('button', { name: 'Clear Game' }), 'the Game facet keeps its X at its rest pick').toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Clear Measure' }), 'an X that would do nothing is not drawn').toHaveCount(0)
  await toggleMulti(page, 'Measure', 'Sold')
  const clear = page.getByRole('button', { name: 'Clear Measure' })
  await expect(clear).toHaveCount(1)
  await clear.click()
  await expect(clear).toHaveCount(0)
  expect((await queryOf(page)).get('measure'), 'back to the rest pick').toBeNull()
})

for (const width of [1440, 820]) {
  test(`the Sales and Mix switch stays under the pointer, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stubMix(page)
    await page.route(/\/orders$/, (route) => json(route, payloadOf(generalOrders())))
    const seg = page.locator('.bn-seg', { has: page.getByRole('button', { name: 'Mix' }) })
    const boxOfSwitch = async () => {
      await settleMotion(page)
      const box = (await seg.boundingBox())!
      return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
    }
    await page.goto('/#/revenue')
    await expect(page.locator('.revenue-summary')).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const onSales = await boxOfSwitch()
    await seg.getByRole('button', { name: 'Mix' }).click()
    await expect(page.locator('main.mix table')).toBeVisible()
    expect(await boxOfSwitch(), 'the switch moved or changed size under the press').toEqual(onSales)
  })
}

/* ux-wave1 B18. The rarity bars share a row with a label column and a figure. With long rarity names
   the label column must not take the row, or every bar collapses to a sliver. The case measures each
   bar's track against its own row at 1440 and asks for at least 40 percent. */
test('ux-wave1: rarity bar tracks keep at least 40% of their row with long rarity names', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await stub(page, [
    orderRow({
      number: 'ORD-3001',
      lines: [
        line({ sku: '7101', name: 'Long Rarity Alpha', condition: 'Near Mint', rarity: 'Special Illustration Rare Holo Gold Secret Edition', quantity: 1, unit_price: '120.00' }),
        line({ sku: '7102', name: 'Long Rarity Beta', condition: 'Near Mint', rarity: 'Hyper Rare Alternate Art Gold Metal Foil Limited', quantity: 1, unit_price: '30.00' }),
      ],
    }),
  ])
  await open(page, '?period=all')
  const mix = page.locator('.revenue-mix-rarity')
  await expect(mix, 'the rarity breakdown is drawn').toHaveCount(1)
  await expect(mix.locator('.revenue-mix-track'), 'both rarities have a bar').toHaveCount(2)
  const shares = await mix.evaluate((grid) => {
    const row = grid.getBoundingClientRect().width
    return [...grid.querySelectorAll('.revenue-mix-track')].map((track) => track.getBoundingClientRect().width / row)
  })
  for (const share of shares) {
    expect.soft(share, `a rarity bar takes ${(share * 100).toFixed(0)}% of its row`).toBeGreaterThanOrEqual(0.4)
  }
})

/* ---- what opens on Sales and Mix reads right -------------------------------------------- */

/** True when the box draws less of its own text than it holds. */
const isCut = (el: Locator) =>
  el.evaluate((node) => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)

/** True when the cell, or any box inside it, clips what it holds. */
const clipsInside = (cell: Locator) =>
  cell.evaluate((td) =>
    [td, ...td.querySelectorAll('*')].some(
      (n) => getComputedStyle(n).overflow !== 'visible' && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1),
    ),
  )

/** The right edge of the words themselves, which is what the eye lines up. */
const inkRight = (cell: Locator) =>
  cell.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().right
  })

const boxOf = async (el: Locator) => (await el.boundingBox())!

const LONG_NAME = 'Ahri, Nine-Tailed Fox (Alternate Art, Overnumbered Signature) - 303/298'
const LONG_PRINTING = 'LeBlanc, Deceiver (Alternate Art, Overnumbered Signature, Launch Exclusive Promo Printing) - 303a/298'

for (const width of [1440, 820]) {
  test(`the headline is whole, and a large percentage has its comma, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await stub(page, [
      soldOn('2025-10-15', { unit_price: '1.00' }),
      soldOn('2026-08-10', { sku: '9100002', unit_price: '22.58' }),
    ])
    await open(page, '?period=6m')
    const said = page.locator('.revenue-verdict-said')
    await expect(said).toContainText('the same stretch before')
    await settleMotion(page)
    expect.soft(await isCut(said), 'the headline is cut').toBe(false)
    await expect.soft(said, 'a percentage in the thousands has its comma').toContainText('2,158%')
  })

  /* The number never breaks. Where the column is short of room, as at 820 with Compare on, its end shows and
     its start is cut, and the link still says the whole number. */
  test(`an order number behind a sale stays on one line with Compare on, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    const number = 'A2FFC195-5EC4A7-8D2B1'
    await stub(page, [
      soldOn('2026-08-10', {}, { number, key: `TCGplayer:${number}` }),
      /* A long name takes the room the number would have. */
      soldOn('2026-08-05', { sku: '9100002', name: LONG_PRINTING, condition: 'Near Mint Foil' }),
    ])
    stubPrices(page, Object.fromEntries(['9100001', '9100002'].map((sku) => [sku, { market: '12345.00', at: NOW.getTime() / 1000 }])))
    await open(page, '?period=all')
    const row = page.locator('.revenue-table > tbody > tr', { hasText: 'Charizard ex' }).first()
    await row.getByRole('button', { name: /Orders Behind Charizard ex/ }).click()
    const line = page.locator('.revenue-detail-table tbody tr')
    await expect(line).toHaveCount(1)
    const inner = line.locator('td')
    const link = inner.nth(1).locator('a')
    await expect(link).toHaveText(number)
    await settleMotion(page)

    /** How many lines the number stands on. */
    const lines = () =>
      link.evaluate((a) => {
        const tops: number[] = []
        const walker = document.createTreeWalker(a, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const box of range.getClientRects()) if (!tops.some((top) => Math.abs(top - box.top) < box.height / 2)) tops.push(box.top)
        }
        return tops.length
      })
    const heightOfLine = async () => (await boxOf(line)).height

    expect.soft(await clipsInside(inner.nth(1)), 'the order number is cut with room for it, Compare off').toBe(false)
    expect.soft(await lines(), 'the order number breaks, Compare off').toBe(1)
    const oneLine = await heightOfLine()

    await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
    await expect(row.locator('.revenue-market')).toContainText('12,345.00')
    await settleMotion(page)
    expect.soft(await lines(), 'the order number breaks, Compare on').toBe(1)
    expect.soft(Math.abs((await heightOfLine()) - oneLine), 'the order line grows when Compare comes on').toBeLessThanOrEqual(1)
    await expect.soft(link, 'the title does not hold the whole number').toHaveAttribute('title', number)
    await expect.soft(link, 'the link is not named by the whole number').toHaveAccessibleName(number)

    const endShows = await link.evaluate((a) => {
      const text = document.createTreeWalker(a, NodeFilter.SHOW_TEXT).nextNode() as Text
      const range = document.createRange()
      range.setStart(text, text.data.lastIndexOf('-') + 1)
      range.setEnd(text, text.data.length)
      const end = range.getBoundingClientRect()
      const box = a.getBoundingClientRect()
      const cell = a.closest('td')!.getBoundingClientRect()
      return end.left >= box.left - 1 && end.right <= Math.min(box.right, cell.right) + 1
    })
    expect.soft(endShows, 'the last part of the number does not show').toBe(true)
    expect(
      await clipsInside(inner.nth(1)),
      width === 1440 ? 'the whole number is not drawn at 1440' : 'control: at 820 with Compare on the column is short of room, so the number is cut',
    ).toBe(width === 820)

    const outer = row.locator(':scope > td')
    expect.soft(Math.abs((await inkRight(inner.nth(2))) - (await inkRight(outer.nth(2)))), 'the copies miss the Copies column').toBeLessThanOrEqual(2)
    expect.soft(Math.abs((await inkRight(inner.nth(3))) - (await inkRight(outer.nth(3)))), 'the price misses the Gross column').toBeLessThanOrEqual(2)
  })

  test(`the orders behind a sale stand under the table's own columns, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    /* Order numbers in the shape the store's own have, which is what leaves the orders short of room. */
    await stub(
      page,
      generalOrders().map((o, n) => ({ ...o, number: `A2FFC195-5EC4A7-8D2B${n}`, key: `TCGplayer:A2FFC195-5EC4A7-8D2B${n}` })),
    )
    stubPrices(page, Object.fromEntries(['9100001', '9200002', '9199999'].map((sku) => [sku, { market: '12345.00', at: NOW.getTime() / 1000 }])))
    await open(page, '?period=all')
    const row = page.locator('.revenue-table > tbody > tr', { hasText: 'Charizard ex' }).first()
    await row.getByRole('button', { name: /Orders Behind Charizard ex/ }).click()
    const inner = page.locator('.revenue-detail-table tbody tr').first().locator('td')
    await expect(inner).toHaveCount(4)
    await settleMotion(page)
    const outer = row.locator(':scope > td')
    const onTheColumns = async (compare: 'off' | 'on') => {
      expect.soft(Math.abs((await inkRight(inner.nth(2))) - (await inkRight(outer.nth(2)))), `the copies miss the Copies column, Compare ${compare}`).toBeLessThanOrEqual(2)
      expect.soft(Math.abs((await inkRight(inner.nth(3))) - (await inkRight(outer.nth(3)))), `the price misses the Gross column, Compare ${compare}`).toBeLessThanOrEqual(2)
    }
    await onTheColumns('off')
    const drawing = (name: string | RegExp) => page.getByRole('button', { name }).locator('svg').first().evaluate((svg) => svg.innerHTML)
    expect.soft(await drawing(/Compare to Today/), 'the compare press wears the reload icon').not.toBe(await drawing(/Refresh What.s on the Shelf/))
    await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
    await expect(row.locator('.revenue-market')).toContainText('12,345.00')
    await settleMotion(page)
    await onTheColumns('on')
  })

  test(`under Show all a name is whole and Show Fewer stays in view, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stub(
      page,
      Array.from({ length: 60 }, (_, at) =>
        /* Ranks 1 to 3 stand in the tiles above the board, and rank 5 is a row of it. */
        soldOn('2026-08-05', {
          sku: `92${String(at).padStart(5, '0')}`,
          name: at < 3 || at === 4 ? LONG_NAME : at === 6 ? LONG_PRINTING : `Card ${at}`,
          condition: at === 6 ? 'Near Mint Foil' : 'Near Mint',
          unit_price: `${100 - at}.00`,
        }),
      ),
    )
    stubPrices(
      page,
      Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`92${String(at).padStart(5, '0')}`, { market: '12345.00', at: NOW.getTime() / 1000 }])),
    )
    await open(page, '?period=all')
    await page.getByRole('button', { name: /show all 60/i }).click()
    const rows = page.locator('.revenue-board > li')
    await expect(rows).toHaveCount(57)
    await settleMotion(page)
    const name = page.locator('.revenue-board .revenue-tile-name', { hasText: 'Ahri' })
    expect.soft(await isCut(name), 'a name is cut before its card number').toBe(false)
    const tiles = page.locator('.revenue-podium .revenue-tile-name', { hasText: 'Ahri' })
    await expect(tiles).toHaveCount(3)
    for (const [at, tile] of (await tiles.all()).entries()) {
      expect.soft(await isCut(tile), `the name in tile ${at + 1} is cut before its card number`).toBe(false)
    }
    await rows.nth(25).evaluate((li) => li.scrollIntoView({ block: 'center' }))
    await expect.soft(page.getByRole('button', { name: /show fewer/i }), 'Show Fewer is out of view in the middle of the list').toBeInViewport()

    /* The product table under the board: the card number and the Foil tag tell two printings apart. */
    const row = page.locator('.revenue-table > tbody > tr', { hasText: 'LeBlanc' })
    const cell = row.locator(':scope > td').nth(1)
    await expect(cell).toContainText('303a/298')
    await expect(cell).toContainText('Foil')
    expect.soft(await clipsInside(cell), 'the product table cuts a name or its Foil tag, Compare off').toBe(false)
    await page.getByRole('button', { name: "Compare to Today's Market", exact: true }).click()
    await expect(row.locator('.revenue-market')).toContainText('12,345.00')
    await settleMotion(page)
    expect.soft(await clipsInside(cell), 'the product table cuts a name or its Foil tag, Compare on').toBe(false)
  })

  test(`From and To end flush with the period control, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await stub(page, generalOrders())
    await open(page, '?period=custom&from=2026-09-02&to=2026-09-19')
    const period = await boxOf(page.locator('.revenue-period .bn-seg'))
    const to = await boxOf(page.getByLabel('To', { exact: true }))
    expect(Math.abs(to.x + to.width - (period.x + period.width)), 'the date fields end short of the period control').toBeLessThanOrEqual(1)
  })

  test(`an upward pick list sits against its press, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 600 })
    await stub(page, generalOrders())
    await open(page, '?period=all')
    const press = page.locator('.revenue-bar-head .bn-sort .bn-pick')
    const panel = page.locator('[data-bn-pick-panel]')
    await expect(page.locator('.revenue-table tbody tr')).toHaveCount(3)

    await press.evaluate((el) => {
      const seen: string[] = []
      const at = () => Math.round(el.getBoundingClientRect().top)
      seen.push('before=' + at())
      el.scrollIntoView({ block: 'start' })
      seen.push('scrolled=' + at() + ' y=' + Math.round(window.scrollY) + ' h=' + document.documentElement.scrollHeight + ' run=' + document.getAnimations().filter((a) => a.playState !== 'finished').map((a) => (a as CSSAnimation).animationName).join('+'))
      window.addEventListener('scroll', () => seen.push('scroll=' + at()), true)
      el.addEventListener('pointerdown', () => seen.push('down=' + at()))
      ;(window as unknown as { seen: string[] }).seen = seen
    })
    await press.click()
    await expect(panel).toBeVisible()
    await settleMotion(page)
    let trigger = await boxOf(press)
    const under = (await boxOf(panel)).y - (trigger.y + trigger.height)
    expect(under, 'DIAG ' + (await page.evaluate(() => (window as unknown as { seen: string[] }).seen.join(' ')))).toBeGreaterThanOrEqual(0)
    expect(under, 'a downward list floats away from its press').toBeLessThanOrEqual(8)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await press.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await press.click()
    await expect(panel).toBeVisible()
    await settleMotion(page)
    trigger = await boxOf(press)
    const list = await boxOf(panel)
    expect(list.y + list.height, 'the list did not open upward').toBeLessThanOrEqual(trigger.y)
    expect(trigger.y - (list.y + list.height), 'an upward list floats away from its press').toBeLessThanOrEqual(8)
  })

  test(`a pick list widens to its longest name and stays in the window, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    const long = 'Riftbound: League of Legends Card Sleeves'
    await stubMix(page, [wire(), wire({ set: long, sku: 'S8' }), wire({ set: `Zed ${'very long '.repeat(30)}`, sku: 'S9' })])
    await openMix(page)
    await trigger(page, 'Set').click()
    const name = page.locator('[data-bn-pick-panel] .bn-pick-name', { hasText: long })
    await expect(name).toBeVisible()
    await settleMotion(page)
    expect.soft(await isCut(name), 'a name is cut with room in the window').toBe(false)
    const list = await boxOf(page.locator('[data-bn-pick-panel]'))
    expect.soft(list.x, 'the list leaves the window on the left').toBeGreaterThanOrEqual(15)
    expect.soft(list.x + list.width, 'the list leaves the window on the right').toBeLessThanOrEqual(width - 15)
  })

  test(`the Measure pick shows its whole measure, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await stubMix(page)
    for (const measure of ['pct', 'recent']) {
      await openMix(page, `?lens=mix&measure=${measure}`)
      const value = page.locator('.mix-layout .bn-fchip .bn-pick-value')
      await expect(value).toContainText('Sold')
      await settleMotion(page)
      expect.soft(await isCut(value), `the ${measure} measure is cut`).toBe(false)
    }
  })
}

test('a week or month the range cuts is marked Partial, and pressed is named by the days it keeps', async ({ page }) => {
  await stub(page, generalOrders())
  const columns = page.locator('.revenue-month-col')
  const eyebrow = page.locator('.revenue-summary-lead .bn-eyebrow')

  /** Presses one column, reads the headline that names it, and lets it go again. */
  const pressed = async (from: string, to: string, at: 'first' | 'last', bucket: string, partial: boolean, said: string) => {
    await open(page, `?period=custom&from=${from}&to=${to}`)
    const column = at === 'first' ? columns.first() : columns.last()
    await expect(column.locator('.revenue-month-label')).toContainText(bucket)
    await expect
      .soft(column.getByText('Partial', { exact: true }), `${from} to ${to}: the Partial mark on ${bucket}`)
      .toHaveCount(partial ? 1 : 0)
    await column.click()
    await expect.soft(eyebrow, `${from} to ${to}: the headline over ${bucket}`).toHaveText(said)
    await column.click()
    await expect(page.locator('.revenue-month-col[aria-pressed="true"]')).toHaveCount(0)
  }

  /* Aug 31, 2026 is a Monday, so this range starts on a whole week. */
  await pressed('2026-08-31', '2026-09-19', 'first', 'Aug 31–Sep 6', false, 'Gross, Aug 31–Sep 6')
  await pressed('2026-09-02', '2026-09-19', 'first', 'Aug 31–Sep 6', true, 'Gross, Sep 2–6')
  await pressed('2026-08-31', '2026-09-02', 'last', 'Aug 31–Sep 6', true, 'Gross, Aug 31–Sep 2')
  await pressed('2026-09-02', '2026-09-02', 'first', 'Aug 31–Sep 6', true, 'Gross, Sep 2')
  /* The week today is in names no day that has not come. */
  await pressed('2026-09-16', '2026-09-19', 'last', 'Sep 14–20', true, 'Gross, Sep 16–19')

  await pressed('2026-06-01', '2026-09-19', 'first', 'Jul 2026', false, 'Gross, Jul 2026')
  await pressed('2026-07-15', '2026-09-19', 'first', 'Jul 2026', true, 'Gross, Jul 15–31, 2026')
  await pressed('2026-06-01', '2026-08-20', 'last', 'Aug 2026', true, 'Gross, Aug 1–20, 2026')
})

test('a set with no card under the Game filter never leads the Set list', async ({ page }) => {
  await stubMix(page, [...CARDS, wire({ game: 'pokemon', set: 'Alpha Strike', sku: 'P3' })])
  await openMix(page)
  const options = page.locator('[data-bn-pick-panel]').getByRole('option')
  const countsOf = async () => (await options.allInnerTexts()).map((t) => Number(/(\d+)\s*$/.exec(t.trim())?.[1] ?? NaN))
  await trigger(page, 'Set').click()
  await expect(options.filter({ hasText: 'Origins' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'Spirit' })).toHaveCount(1)
  const counts = await countsOf()
  const firstZero = counts.indexOf(0)
  expect(
    firstZero === -1 ? [] : counts.slice(firstZero).filter((n) => n !== 0),
    'a set with no card under the filter stands above one that has cards',
  ).toEqual([])
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Clear Game' }).click()
  await trigger(page, 'Set').click()
  await expect(options.filter({ hasText: 'Alpha Strike' }), 'with no Game filter the set is offered').toHaveCount(1)
})

test('a fixed list of words asks for no part of a name', async ({ page }) => {
  const sets = Array.from({ length: 9 }, (_, at) => wire({ set: `Set ${at}`, sku: `T${at}` }))
  await stubMix(page, sets)
  await openMix(page)
  const panel = page.locator('[data-bn-pick-panel]')
  for (const label of ['Rows', 'Columns', 'Measure']) {
    await trigger(page, label).click()
    await expect(panel.getByRole('option').first()).toBeVisible()
    await expect.soft(panel.getByRole('textbox'), `${label} draws a name search over fixed words`).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
  }
  await trigger(page, 'Set').click()
  await expect(panel.getByRole('textbox'), 'a long list of the store\'s own names keeps its search').toHaveCount(1)
})
