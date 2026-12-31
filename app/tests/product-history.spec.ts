// Protects: The product history draws market prices and the owner's own sales as two different shapes, and leaves the deep link cleanly.
// Governs: D278, D227
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { sealEveryTest } from './shell'
import { setViewport } from './phoneSwitch'
import { marketVertices, priceScale, seedPopulatedPricing } from './routeFixtures'

import type { OrderRow, OrdersPayload, ProductHistoryPayload, ProductHistoryRange, SearchGroup, SearchResult } from '../src/types'

/* `#/product` — THE PER-PRODUCT VIEW (D227, D278). Off-nav, reached
 * by hash and `?sku=`, so `VIEW_ROUTE` below is the one thing a compiler cannot check for this
 * screen — the same reason `fulfillment.spec.ts` and `gallery.spec.ts` pin their own route
 * verbatim.
 *
 * ASSERTIONS THIS FILE EXISTS FOR, each one this screen's own hard rule:
 *   1. The market series and the owner's own fills draw as two DIFFERENT SVG shapes, never
 *      one mark: a market run is a `<polyline>`, a fill is a `<path>` (a diamond). This spec
 *      counts both by their own class name, which a regression that drew a fill as another
 *      `<polyline>` point on the market series — the exact "one continuous line" the brief
 *      forbids — would fail by miscounting one class or the other.
 *   2. A fill older than `history_begins` is listed under "Sales older than this history"
 *      and NEVER plotted on any chart. The fixture below places one fill six months before
 *      the archive's own earliest bucket for exactly this reason.
 *   3. THE TRAP (`D278`): leaving `#/product?sku=X` by any nav press must
 *      land on the target hash. It must never bounce back to an empty `#/product`.
 *   4. `registerSheet('product', ...)` actually registers — `openSheet('product', …)` opens
 *      this view, not the fallback route change, once a sheet is registered.
 *   5. The name field (`SearchField` + `useSearch`) finds a demo card and loads it.
 *   6. Printings of one name are separately identifiable, with a one-press switch (owner
 *      ruling, 2026-09-23).
 */

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
}

/* A route's hash from its name, so a case names one screen to go to and none of them is a pinned list. */
const hash = (name: string) => `#/${name}`

const VIEW_ROUTE = '/#/product?sku=555123'
const SKU = '555123'

function searchGroup(over: Partial<SearchGroup> & { sku: string; names: string[] }): SearchGroup {
  return {
    number: null,
    printed_total: null,
    number_display: null,
    set_hint: null,
    set: null,
    rarity: null,
    condition: null,
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: 1,
    listable: 1,
    rank: 0,
    copies: [],
    ...over,
  }
}

function searchResult(query: string, groups: SearchGroup[]): SearchResult {
  return { query, groups }
}

function historyPayload(): ProductHistoryPayload {
  return {
    sku: SKU,
    product_id: 42,
    name: 'Vilemaw',
    set_name: 'Twilight Masquerade',
    condition: 'Near Mint',
    source: 'archive',
    history_begins: '2026-03-01',
    never_sold: false,
    ranges: [
      {
        range: 'month',
        width_days: 1,
        buckets: 5,
        from: '2026-08-01',
        to: '2026-08-05',
        latest_market: '16.33',
        points: [
          // Two consecutive priced buckets, so `sparkSegments` has a real run to draw
          // (a lone point either side of a gap has nothing to connect to and correctly
          // draws no line at all — that is `sparkSegments`'s own rule, not this screen's).
          { at: '2026-08-01', market: '15.00', quantity: 2, low: '14.00', high: '16.00' },
          { at: '2026-08-02', market: '15.20', quantity: 1, low: '14.50', high: '16.00' },
          // A bucket with NO price at all — the line must break here, never interpolate.
          { at: '2026-08-03', market: null, quantity: 0, low: null, high: null },
          { at: '2026-08-04', market: '16.00', quantity: 1, low: '15.00', high: '17.00' },
          { at: '2026-08-05', market: '16.33', quantity: 1, low: '12.54', high: '20.35' },
        ],
      },
    ],
  }
}

function orderRow(over: Partial<OrderRow> & { lines: OrderRow['lines'] }): OrderRow {
  return {
    key: `TCGplayer:${over.number ?? 'ORD-0000'}`,
    source: 'TCGplayer',
    number: 'ORD-0000',
    placed_at: '2026-08-02T10:00:00+00:00',
    status: 'Shipped',
    first_seen: '2026-08-02T10:05:00+00:00',
    changed_at: null,
    buyer: 'Ada Lovelace',
    wanted: 1,
    recorded: 1,
    open: false,
    terminal: true,
    progress: [],
    ...over,
  }
}

function ordersPayload(): OrdersPayload {
  return {
    summary: '2 orders',
    orders: [
      // WITHIN the archive's own history — draws as a fill mark on the chart.
      orderRow({
        number: 'ORD-1001',
        placed_at: '2026-08-02T10:00:00+00:00',
        lines: [{ sku: SKU, quantity: 1, name: 'Vilemaw', number: '123', printing: null, condition: 'Near Mint', rarity: null, unit_price: '15.50', kind: null }],
      }),
      // OLDER than `history_begins` (2026-03-01) — must land in the "older than this
      // history" table and must NEVER be plotted.
      orderRow({
        number: 'ORD-0900',
        placed_at: '2025-09-01T10:00:00+00:00',
        lines: [{ sku: SKU, quantity: 1, name: 'Vilemaw', number: '123', printing: null, condition: 'Near Mint', rarity: null, unit_price: '9.00', kind: null }],
      }),
    ],
    resolution: {
      orders: [],
      counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
}

test.describe('#/product — the per-product view', () => {
  sealEveryTest({ cards: 0 })

  test.beforeEach(async ({ page }) => {
    await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) => json(route, historyPayload()))
    await page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) => json(route, { sku: '0', configured: false }))
    await page.route(/\/orders$/, (route) => json(route, ordersPayload()))
    // THE PRINTINGS SWITCH ASKS `/search` ON ITS OWN (`usePrintings`), as soon as the
    // product's name loads — sealCapture aborts anything a test does not stub. One group
    // by default: fewer than two, so the switch draws nothing unless a case overrides this.
    await page.route(/\/search\?/, (route) =>
      json(route, searchResult('Vilemaw', [searchGroup({ sku: SKU, names: ['Vilemaw'], set: 'Twilight Masquerade', condition: 'Near Mint' })])),
    )
  })

  test('draws the market series and the owner\'s own fills as two different marks, never one line', async ({ page }) => {
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view).toBeVisible()

    // THE PRODUCT LOADED, off the archive, with no host reached.
    await expect(view.getByText('Vilemaw', { exact: false })).toBeVisible()
    // It says what was read and how far it runs, and claims no read today. The archive answered
    // first, so no market site was asked: the screen may not say one failed.
    await expect(view.locator('.producthistory-product-meta'), 'the date the saved archive runs through').toContainText(/saved.*Aug 5/i)
    await expect(view.getByText('could not be reached', { exact: false }), 'a site nobody asked is said to be unreachable').toHaveCount(0)
    await expect(view).not.toContainText(/as read today/i)

    // THE LEGEND NAMES BOTH MARKS — the one place this screen states the distinction in
    // words, beside the shapes.
    await expect(view.locator('.producthistory-legend'), 'the legend does not name the market line').toContainText(/market/i)
    await expect(view.locator('.producthistory-legend'), 'the legend does not name your sale').toContainText(/your sale/i)
    await expect(view.locator('.producthistory-legend'), 'the legend speaks of buckets').not.toContainText(/bucket|aggregate/i)

    // THE MARKET LINE IS BROKEN AT THE NULL BUCKET, never interpolated across it: two
    // buckets on either side of the gap, sharing no run, draw as two separate polylines
    // rather than one. A regression that interpolated would draw exactly one.
    const marketLines = view.locator('svg.producthistory-chart polyline.producthistory-market-line')
    await expect(marketLines).toHaveCount(2)

    // THE OWNER'S OWN FILL, WITHIN HISTORY, DRAWS AS ITS OWN MARK — never merged into the
    // market polyline above. Exactly one: the second order predates `history_begins` and
    // must not appear here at all.
    const fillMarks = view.locator('svg.producthistory-chart path.producthistory-fill-mark')
    await expect(fillMarks).toHaveCount(1)

    // THE OLDER SALE IS LISTED, NAMED AS HAVING NO MARKET DATA, NEVER PLOTTED.
    await expect(view.getByText('Sales older than this history', { exact: false })).toBeVisible()
    await expect(view.getByText('ORD-0900', { exact: false })).toBeVisible()
  })

  test('the trap is fixed: leaving #/product?sku=X lands on the target, never an empty #/product (D278)', async ({ page }) => {
    await page.goto(VIEW_ROUTE)
    await expect(page.locator('main.producthistory')).toBeVisible()

    /* A NAV PRESS AWAY, simulated the way a real one arrives: the hash changes under the
       screen. BEFORE THE FIX, `ProductHistory`'s own `hashchange` listener read this new
       hash, found no `sku` on it, set `sku` to `''`, and the `writeSkuToHash` effect rewrote
       the hash back to an empty `#/product` — the trap `D278` fixed. */
    await page.evaluate((next) => {
      window.location.hash = next
    }, hash('gallery'))
    await expect(page).toHaveURL(/#\/gallery$/)
    // A beat for the OLD defect's own effect to have fired, if it still could.
    await page.waitForTimeout(300) // keep: asserts the old effect never rewrites the hash
    await expect(page).toHaveURL(/#\/gallery$/)
  })

  test('a route change closes an open product sheet, with no failure shown and no console error', async ({ page }) => {
    /* The sheet closes with the screen it was opened over. Its reads are aborted when that screen is left, and an aborted read
       is the app's own doing, never a fault: no red "Reload the page" notice, and no `console.error` from `describeFailure`. */
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    let release: () => void = () => {}
    const held = new Promise<void>((done) => {
      release = done
    })
    const slow = (body: unknown) => async (route: Route) => {
      await held.catch(() => {})
      await json(route, body).catch(() => {})
    }
    // Held reads: registered after the beforeEach stubs, so they win.
    await page.route(/\/pipeline\/products\/[^/]+\/history$/, slow(historyPayload()))
    await page.route(/\/pipeline\/products\/[^/]+\/realized$/, slow({ sku: '0', configured: false }))
    await page.route(/\/orders$/, slow(ordersPayload()))

    await page.goto(`/${hash('gallery')}`)
    await expect(page.locator('.bn-page').first()).toBeVisible()
    await page.evaluate(async () => {
      const mod = await import(('/src/kit/sheets' + '.ts'))
      mod.openSheet('product', { sku: '555123', name: 'Vilemaw' })
    })
    await expect(page.locator('[role="dialog"]')).toBeVisible()

    await page.evaluate((next) => {
      window.location.hash = next
    }, hash('shipping'))
    await expect(page).toHaveURL(/#\/shipping$/)
    await expect(page.locator('[role="dialog"]'), 'the product sheet stayed over the next screen').toHaveCount(0)
    release()
    await page.waitForTimeout(500) // keep: the aborted reads settle in the page after the route change

    await expect(page.getByText('Reload the page', { exact: false }), 'an aborted read drew a failure notice').toHaveCount(0)
    expect(errors.filter((text) => text.includes('The app failed before the server could answer')), 'an aborted read logged a console error').toEqual([])
  })

  const neverSold = (sku: string): ProductHistoryPayload => ({
    sku, product_id: 43, name: 'Vilemaw', set_name: 'Twilight Masquerade', condition: 'Holo',
    source: 'archive', history_begins: null, never_sold: true, ranges: [],
  })
  const openSheetFor = (page: Page, sku: string) =>
    page.evaluate(async (which) => {
      const mod = await import(('/src/kit/sheets' + '.ts'))
      mod.openSheet('product', { sku: which, name: 'Vilemaw' })
    }, sku)

  test('a sheet that switches SKU, is held mid-read across a query change on the same screen, then answered shows the new data and no notice', async ({ page }) => {
    /* A sheet's reads live as long as the sheet. A change of the query alone is the same screen, so the sheet stays. */
    let release: () => void = () => {}
    const held = new Promise<void>((done) => {
      release = done
    })
    await page.route(/\/pipeline\/products\/555999\/history$/, async (route) => {
      await held
      await json(route, neverSold('555999')).catch(() => {})
    })
    await page.route(/\/pipeline\/products\/555999\/realized$/, async (route) => {
      await held
      await json(route, { sku: '555999', configured: false }).catch(() => {})
    })
    await page.goto(`/${hash('gallery')}`)
    await expect(page.locator('.bn-page').first()).toBeVisible()
    await openSheetFor(page, '555123')
    await expect(page.locator('[role="dialog"] .producthistory-chart').first()).toBeVisible()
    await openSheetFor(page, '555999')
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    await page.evaluate((next) => {
      window.location.hash = next
    }, hash('gallery?again=1'))
    await expect(page).toHaveURL(/#\/gallery\?again=1$/)
    release()
    await expect(page.locator('[role="dialog"]').getByText('No sales are on record for this card.'), 'the sheet did not draw the new SKU').toBeVisible()
    /* The fixture's own sentence draws in an info Notice, so the check is for a FAILURE notice: not danger or warn tone,
       no "Reload the page", and no empty Notice (code `aborted`). */
    const sheet = page.locator('[role="dialog"]')
    await expect(sheet.locator('.bn-notice-danger, .bn-notice-warn'), 'the sheet drew a failure Notice').toHaveCount(0)
    await expect(sheet.getByText('Reload the page', { exact: false })).toHaveCount(0)
    await expect(sheet.locator('.bn-notice').filter({ hasNotText: /\S/ }), 'the sheet drew an empty Notice').toHaveCount(0)
  })

  for (const [how, fail] of [
    ['that was dropped', (route: Route) => route.abort()],
    ['answered with no error body', (route: Route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<html>Not Found</html>' })],
  ] as const) {
    test(`a real server failure on a sheet, a read ${how}, shows the failure notice with a retry that draws it`, async ({ page }) => {
      let failing = true
      await page.route(/\/pipeline\/products\/555999\/history$/, (route) => (failing ? fail(route) : json(route, neverSold('555999'))))
      await page.route(/\/pipeline\/products\/555999\/realized$/, (route) => json(route, { sku: '555999', configured: false }))
      await page.goto(`/${hash('gallery')}`)
      await expect(page.locator('.bn-page').first()).toBeVisible()
      await openSheetFor(page, '555999')
      const sheet = page.locator('[role="dialog"]')
      await expect(sheet.locator('.bn-notice').first()).toBeVisible()
      failing = false
      await expect(sheet.getByRole('button', { name: /try again|retry/i }).first(), 'the sheet offers no retry').toBeVisible()
      await sheet.getByRole('button', { name: /try again|retry/i }).first().click()
      await expect(sheet.getByText('No sales are on record for this card.')).toBeVisible()
    })
  }

  test('a sheet for a card whose sales history was read, with no day in it, says none sold', async ({ page }) => {
    await page.route(/\/pipeline\/price-facts/, (route) =>
      json(route, { sku: SKU, name: 'Vilemaw', at: null, through: null, prices: null, shelf: null, days: [], facts: {}, sales_read: true }),
    )
    await page.goto(`/${hash('gallery')}`)
    await expect(page.locator('.bn-page').first()).toBeVisible()
    await openSheetFor(page, SKU)
    const sales = page.locator('[role="dialog"] p.pricefacts-sales-body')
    await expect(sales).toHaveText('No copy sold in the last 30 days.')
  })

  test('registerSheet wires the product sheet, and its fallback route is #/product?sku= (D278)', async ({ page }) => {
    await page.goto(`/${hash('gallery')}`)
    const [registered, href] = await page.evaluate(async () => {
      const mod = await import(('/src/kit/sheets' + '.ts'))
      return [mod.hasSheet('product'), mod.sheetHref('product', { sku: '555123' })]
    })
    expect(registered).toBe(true)
    expect(href).toBe('#/product?sku=555123')
  })

  test('the name field (SearchField + useSearch) finds a demo card and loads it', async ({ page }) => {
    await page.route(/\/search\?q=Charizard/, (route) =>
      json(
        route,
        searchResult('Charizard', [searchGroup({ sku: '777777', names: ['Charizard'], set: 'Base Set', condition: 'Near Mint' })]),
      ),
    )
    await page.route(/\/pipeline\/products\/777777\/history$/, (route) =>
      json(route, {
        sku: '777777',
        product_id: 7,
        name: 'Charizard',
        set_name: 'Base Set',
        condition: 'Near Mint',
        source: 'archive',
        history_begins: null,
        never_sold: true,
        ranges: [],
      } satisfies ProductHistoryPayload),
    )

    await page.goto('/#/product')
    // The field takes a name and a number too, so the empty page may not ask for a SKU alone.
    await expect(page.getByLabel('Find a Product')).toBeVisible()
    await expect(page.getByText('Enter a SKU', { exact: false }), 'the empty page asks for a SKU alone').toHaveCount(0)
    await expect(page.locator('main.producthistory')).toContainText(/search/i)

    await page.getByLabel('Find a Product').fill('Charizard')
    const result = page.locator('.producthistory-result', { hasText: 'Charizard' })
    await expect(result).toBeVisible()
    await result.click()

    await expect(page).toHaveURL(/#\/product\?sku=777777/)
    await expect(page.getByRole('heading', { name: 'Charizard' })).toBeVisible()
  })

  test('printings of one name are separately identifiable, with a one-press switch (owner ruling, 2026-09-23)', async ({ page }) => {
    await page.route(/\/search\?/, (route) =>
      json(
        route,
        searchResult('Vilemaw', [
          searchGroup({ sku: SKU, names: ['Vilemaw'], set: 'Twilight Masquerade', condition: 'Near Mint' }),
          searchGroup({ sku: '555999', names: ['Vilemaw'], set: 'Twilight Masquerade', condition: 'Holo' }),
        ]),
      ),
    )
    await page.route(/\/pipeline\/products\/555999\/history$/, (route) =>
      json(route, {
        sku: '555999',
        product_id: 43,
        name: 'Vilemaw',
        set_name: 'Twilight Masquerade',
        condition: 'Holo',
        source: 'archive',
        history_begins: null,
        never_sold: true,
        ranges: [],
      } satisfies ProductHistoryPayload),
    )

    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view).toBeVisible()

    const switcher = view.locator('.producthistory-printings')
    await expect(switcher).toBeVisible()
    const chips = switcher.locator('.bn-chip')
    await expect(chips).toHaveCount(2)
    await expect(chips.filter({ hasText: 'Near Mint' })).toHaveAttribute('aria-pressed', 'true')
    await expect(chips.filter({ hasText: 'Holo' })).toHaveAttribute('aria-pressed', 'false')

    // ONE PRESS SWITCHES — never a second chart drawn on top of the first.
    await chips.filter({ hasText: 'Holo' }).click()
    await expect(page).toHaveURL(/#\/product\?sku=555999/)
    await expect(view.getByText('No sales are on record for this card.')).toBeVisible()
  })

  /* A FAILED READ SAYS SO AND OFFERS THE READ AGAIN. Every reply below is one the route really sends: `do_product_history`
     refuses with `history_unreachable` (502), `not_catalogued` (409) and `history_unresolved` (409, the reader's own words),
     and any route answers `store_unavailable` (503) when the store cannot be read. */
  const refuse = (route: Route, status: number, code: string, message: string) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) })
  const RETRY = /try again|retry/i
  const HISTORY_URL = /\/pipeline\/products\/[^/]+\/history$/

  /* Every way a read fails that a second press may pass: the mirror's refusal, a dropped connection while `/status`
     answers, and a reply with no error body from something in front of the server. */
  const FAILURES = [
    ['that the mirror did not answer', (route: Route) => refuse(route, 502, 'history_unreachable', 'A public price mirror did not answer, so the reading is missing. Nothing is wrong with this card. Try again.')],
    ['that was dropped', (route: Route) => route.abort()],
    ['answered with no error body', (route: Route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<html>Not Found</html>' })],
  ] as const

  for (const [how, fail] of FAILURES) {
    test(`a price history read ${how} offers a retry that draws it`, async ({ page }) => {
      let failing = true
      await page.route(HISTORY_URL, (route) => (failing ? fail(route) : json(route, historyPayload())))
      await page.goto(VIEW_ROUTE)
      const view = page.locator('main.producthistory')
      const retry = view.getByRole('button', { name: RETRY })
      await expect(retry, 'the failed history offers no retry').toBeVisible()
      failing = false
      await retry.click()
      await expect(view.locator('svg.producthistory-chart').first()).toBeVisible()
    })
  }

  for (const [how, fail] of FAILURES.slice(1)) {
    test(`a sales comparison read ${how} offers a retry that draws it`, async ({ page }) => {
      let failing = true
      await page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) => (failing ? fail(route) : json(route, { sku: SKU, configured: false })))
      await page.goto(VIEW_ROUTE)
      const view = page.locator('main.producthistory')
      await expect(view.getByText('Your sales comparison could not be read.')).toBeVisible()
      failing = false
      await expect(view.getByRole('button', { name: RETRY }), 'the failed comparison offers no retry').toBeVisible()
      await view.getByRole('button', { name: RETRY }).click()
      await expect(view.getByRole('heading', { name: 'What You Got' })).toBeVisible()
    })
  }

  /* TWO READS OF THE PAGE FAIL FOR ONE CAUSE, and what to do about it is said once. */
  for (const [second, path] of [
    ['history', HISTORY_URL],
    ['sales comparison', /\/pipeline\/products\/[^/]+\/realized$/],
  ] as const) {
    for (const [status, code, message] of [
      [507, 'disk_full', "The Mac's disk is full. Free some space, then check what was saved and try again."],
      [500, 'store_damaged', "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup."],
    ] as const) {
      test(`the price facts and the ${second} both failed as ${code} say what to do once`, async ({ page }) => {
        await page.route(/\/pipeline\/price-facts/, (route) => refuse(route, status, code, message))
        await page.route(path, (route) => refuse(route, status, code, message))
        const answered = Promise.all([page.waitForResponse(/\/pipeline\/price-facts/), page.waitForResponse(path)])
        await page.goto(VIEW_ROUTE)
        await answered
        const view = page.locator('main.producthistory')
        await expect(view.getByText(/prices/i).first(), 'the failed price facts are not said').toBeVisible()
        await expect(view.getByText(second === 'history' ? 'Price history could not be read.' : 'Your sales comparison could not be read.'), `the failed ${second} is not said`).toBeVisible()
        await expect(view.getByRole('button', { name: RETRY }), 'nothing to press').not.toHaveCount(0)
        await expect(view.getByText(message).filter({ visible: true }), 'the sentence that says what to do').toHaveCount(1)
      })
    }
  }

  /* "No sale of this card is in the file" is false for a card with no saved market: nothing was compared. The route says
     which with `no_saved_market`. */
  for (const saved of [false, true]) {
    test(`an empty sales comparison says ${saved ? 'no sale of this condition, for a card with a saved market' : 'there is no saved market yet, not that the file holds no sale'}`, async ({ page }) => {
      await page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) =>
        json(route, {
          sku: SKU,
          configured: true,
          file: 'sales.csv',
          product_id: saved ? 4242 : null,
          ...(saved ? {} : { no_saved_market: true }),
          left_out: { not_a_sale: 0, not_usd: 0, unreadable: 0 },
          rows: [],
          other_conditions: saved ? 2 : 0,
          units: 0,
          refunded: 0,
          no_market: 0,
          realized_avg: null,
          market_avg: null,
        }),
      )
      await page.goto(VIEW_ROUTE)
      const section = page.locator('.producthistory-realized')
      await expect(section.getByRole('heading', { name: 'What You Got' })).toBeVisible()
      if (saved) {
        await expect(section).toContainText('No sale of this exact condition and finish')
        await expect(section).not.toContainText(/saved market/i)
      } else {
        await expect(section, 'the section does not say there is no saved market').toContainText(/no saved market/i)
        await expect(section, 'the section says the file holds no sale of this card').not.toContainText(/No sale of this/i)
        await expect(section, 'the sentence is the long one').not.toContainText(/there is no saved market|your sales are not/i)
      }
    })
  }

  for (const width of [1440, 820]) {
    test(`the history of one card says its name once, in plain words, with one caveat and no green date, at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      /* The long ranges, so a sentence under each chart would stand more than once, and two of them are weekly. */
      await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) => {
        const payload = historyPayload()
        const month = payload.ranges[0]!
        return json(route, { ...payload, ranges: [{ ...month, range: 'quarter', width_days: 3 }, { ...month, range: 'semiannual', width_days: 7 }, { ...month, range: 'annual', width_days: 7 }] })
      })
      await page.route(/\/pipeline\/price-facts/, (route) =>
        json(route, {
          sku: SKU, name: 'Vilemaw', at: null, through: '2026-12-22', prices: null, shelf: null, sales_read: true,
          days: [['2026-11-29', 29, 29, '0.27', '0.10', '0.49']],
          facts: { sold_30d: 29, sales_30d: 20, best_day: ['2026-11-29', 29] },
        }),
      )
      await page.goto(`/${hash('gallery')}`)
      await expect(page.locator('.bn-page').first()).toBeVisible()
      await openSheetFor(page, SKU)
      const sheet = page.locator('[role="dialog"]')
      await expect(sheet.locator('.producthistory-range'), 'scope: the long ranges are drawn').toHaveCount(3)
      await expect(sheet.locator('.producthistory-realized'), 'scope: the sales comparison has answered').toContainText('What You Got')

      await expect.soft(sheet.getByText('Vilemaw', { exact: true }), 'the card’s name stands more than once').toHaveCount(1)
      await expect.soft(sheet, 'a range is named by its machine word').not.toContainText(/quarter|semiannual|annual/)
      await expect.soft(sheet.locator('.producthistory-range h3'), 'two weekly charts are headed alike').toHaveText(['3-Day', 'Weekly, 6 Months', 'Weekly, 1 Year'])
      /* A screen reader hears each chart's own name, so it carries the span its heading shows. */
      const charts = sheet.locator('.producthistory-range svg.producthistory-chart')
      await expect(charts, 'scope: each range draws a chart').toHaveCount(3)
      expect
        .soft(await charts.evaluateAll((all) => all.map((el) => el.getAttribute('aria-label'))), 'two weekly charts are named alike')
        .toEqual(['3-Day', 'Weekly, 6 Months', 'Weekly, 1 Year'].map((span) => `${span} market prices, with your sales marked`))
      await expect.soft(sheet, 'the screen speaks of buckets as aggregates').not.toContainText(/market bucket|aggregate/i)
      expect.soft(await sheet.locator('.producthistory-range p').count(), 'sentences repeated under the charts').toBeLessThanOrEqual(1)
      await expect.soft(sheet, 'the best day is not "29 sold Nov 29"').toContainText('29 sold Nov 29')
      await expect.soft(sheet, 'it tells him how to start the app').not.toContainText(/start banchi|orderwand/i)
      const paint = (text: RegExp) =>
        sheet.locator('.producthistory-product-meta .bn-pill').filter({ hasText: text }).evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])
      expect.soft(await paint(/saved history/i), 'the saved history’s date is painted as a good state').toEqual(await paint(/Twilight Masquerade/))
    })
  }

  test('a card with no price catalogue offers no retry', async ({ page }) => {
    const said = 'Vilemaw is not in a product line Banchi has a catalogue for, so there is no price history to look up.'
    await page.route(HISTORY_URL, (route) => refuse(route, 409, 'not_catalogued', said))
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.locator('.bn-notice').first()).toBeVisible()
    await expect(view.getByRole('button', { name: RETRY })).toHaveCount(0)
  })

  test('a history the catalogue cannot place never shows the reader\'s own machine words', async ({ page }) => {
    await page.route(HISTORY_URL, (route) =>
      refuse(route, 409, 'history_unresolved', "No tcgcsv group in category 3 is named 'Twilight Masquerade'. All 19 set names in the committed exports matched exactly, so this is a set the mirror has not published rather than a spelling to fold harder."),
    )
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.locator('.bn-notice').first()).toBeVisible()
    expect(await view.innerText(), 'the screen shows the reader\'s internal words').not.toMatch(/tcgcsv|committed exports/i)
  })

  test('a sale older than the chart is listed where the history has no begin day', async ({ page }) => {
    /* The server states no begin day only where no bucket holds a price or a sale. */
    const held = historyPayload()
    const ranges = held.ranges.map((r) => ({ ...r, latest_market: null, points: r.points.map((p) => ({ ...p, market: null, quantity: 0, low: null, high: null })) }))
    await page.route(HISTORY_URL, (route) => json(route, { ...held, history_begins: null, ranges }))
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.getByText('ORD-0900', { exact: false }), 'an older sale is neither drawn nor listed').toBeVisible()
    await expect(view.locator('.producthistory-outside .producthistory-note'), 'the note names a price that this history does not hold')
      .toContainText('they sold before the oldest day in this history')
  })

  test('a history the demo does not hold is headed as not in the demo, never as a failed read', async ({ page }) => {
    await page.route(HISTORY_URL, (route) => refuse(route, 404, 'demo_not_recorded', 'Not in this demo.'))
    await page.goto(VIEW_ROUTE)
    const wait = page.locator('main.producthistory .producthistory-wait')
    await expect.poll(() => wait.innerText(), { message: 'the page does not say the history is not in the demo' }).toMatch(/not in this demo/i)
    expect(await wait.innerText(), 'the demo heads a history it does not hold as a failed read').not.toMatch(/could not be read/i)
  })

  test('when only the sales cannot be read, the history still draws and says the sales are missing', async ({ page }) => {
    /* A card never sold by the history's own count: the failed read still may not say so. */
    await page.route(HISTORY_URL, (route) => json(route, { ...historyPayload(), never_sold: true }))
    await page.route(/\/orders$/, (route) => refuse(route, 503, 'store_unavailable', 'The store could not be read.'))
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.locator('svg.producthistory-chart').first(), 'a failed sales read hid the whole price history').toBeVisible()
    await expect(view, 'nothing says the sales could not be read').toContainText(/sales[^.]{0,60}(could not|couldn.t|did not|not been)|(could not|couldn.t)[^.]{0,60}sales/i)
    await expect(view, '"No sales are on record" stands beside a failed order read').not.toContainText('No sales are on record')

    /* With no range there is no legend to say it, so the page says it in a notice of its own. */
    await page.route(HISTORY_URL, (route) => json(route, { ...historyPayload(), history_begins: null, never_sold: true, ranges: [] }))
    await page.reload()
    const notice = view.locator('.bn-notice', { hasText: 'Your sales could not be read' })
    await expect(notice, 'a card with no history says nothing of the failed sales read').toBeVisible()
    await expect(notice.getByRole('button', { name: RETRY }), 'the notice offers no retry').toBeVisible()
    await expect(view).not.toContainText('No sales are on record')
  })

  test('price facts that could not be read offer a retry that draws them', async ({ page }) => {
    let failing = true
    await page.route(/\/pipeline\/price-facts/, (route) =>
      failing
        ? refuse(route, 503, 'server_busy', 'The server is busy. Nothing was read or written. Try again in a moment.')
        : json(route, { sku: SKU, name: 'Vilemaw', at: null, through: null, prices: { market: '7.77', low: null, low_with_shipping: null, direct_low: null }, shelf: null, days: [], facts: {} }),
    )
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.locator('svg.producthistory-chart').first()).toBeVisible()
    const retry = view.getByRole('button', { name: RETRY })
    await expect(retry, 'the failed price facts offer no retry').toBeVisible()
    failing = false
    await retry.click()
    await expect(view.locator('.pricefacts')).toContainText('7.77')
  })

  test('a failed search for the other printings says so and offers a retry that draws the switch', async ({ page }) => {
    let failing = true
    await page.route(/\/search\?/, (route) =>
      failing
        ? refuse(route, 503, 'store_unavailable', 'The store could not be read.')
        : json(route, searchResult('Vilemaw', [
            searchGroup({ sku: SKU, names: ['Vilemaw'], condition: 'Near Mint' }),
            searchGroup({ sku: '555999', names: ['Vilemaw'], condition: 'Holo' }),
          ])),
    )
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view.locator('svg.producthistory-chart').first()).toBeVisible()
    const retry = view.getByRole('button', { name: RETRY })
    await expect(retry, 'a failed printings search looks like a card with one printing').toBeVisible()
    failing = false
    await retry.click()
    await expect(view.locator('.producthistory-printings .bn-chip')).toHaveCount(2)
  })

  test('"Refresh now on Pricing" in the sheet closes it, with Pricing already under it', async ({ page }) => {
    await seedPopulatedPricing(page)
    /* The rest of what `#/pricing` reads, answered and not the subject. */
    await page.route(/\/pipeline\/(runs|markdowns|crop-preview)$|\/photo\//, (route) => refuse(route, 404, 'not_in_this_case', 'Not stubbed in this case.'))
    /* A card on the waiting list, the one card a refresh reads, so the block offers the link. */
    await page.route(/\/pipeline\/price-facts/, (route) =>
      json(route, {
        sku: SKU, name: 'Vilemaw', at: null, through: null, prices: null, days: [], facts: { sold_30d: 0 },
        shelf: { on_hand: 1, can_be_sent: 1, listed_now: null, asking: null },
      }),
    )
    await page.goto(`/${hash('pricing')}`)
    await expect(page.locator('.pricing-row').first()).toBeVisible()
    await openSheetFor(page, SKU)
    const sheet = page.locator('[role="dialog"]')
    await sheet.getByRole('link', { name: /Refresh now/i }).click()
    await expect(page).toHaveURL(/#\/pricing$/)
    await expect(sheet, 'the press changed nothing the person can see').toHaveCount(0)
  })

  /* ux-wave1 A18. The range line prints the window's two dates. Raw yyyy-mm-dd reads as a machine
     string on a screen the owner reads, so the window must print as words. The case runs in Los
     Angeles, where a date-only value read as UTC midnight lands on the day before, so it pins the
     literal words the fixture's own dates should print. The expected text is written out, never built
     with the app's formatter. */
  test.describe('in Los Angeles', () => {
    test.use({ timezoneId: 'America/Los_Angeles' })
    test('the history start date prints as words, on its own day', async ({ page }) => {
      await page.goto(VIEW_ROUTE)
      const line = page.locator('main.producthistory .producthistory-begins')
      await expect(line).toBeVisible()
      await expect(line, 'the start date prints as a raw yyyy-mm-dd').not.toContainText(/\d{4}-\d{2}-\d{2}/)
      await expect(line, 'the start date is not "Mar 1, 2026"').toContainText(/Mar(ch)? 1, 2026/)
    })

    test('ux-wave1: the product range prints dates as words, never raw ISO', async ({ page }) => {
      await page.goto(VIEW_ROUTE)
      const view = page.locator('main.producthistory')
      await expect(view).toBeVisible()
      const arrow = view.getByText('→', { exact: false }).first()
      await expect(arrow, 'the range line is drawn').toBeVisible()
      const line = (await arrow.evaluate((el) => el.textContent ?? '')).trim()
      expect(line, 'the range line prints a raw yyyy-mm-dd date').not.toMatch(/\d{4}-\d{2}-\d{2}/)
      expect(line, 'the range start prints as "Aug 1, 2026"').toContain('Aug 1, 2026')
      expect(line, 'the range end prints as "Aug 5, 2026"').toContain('Aug 5, 2026')
    })
  })

  /* ux-wave1 A19. A product with no saved sales keeps the Sales block's reserved height and
     says where to read them. The case asks the empty note to fill its own reserved minimum height, and
     asks for a link whose target is Pricing. The block is fed an empty facts payload, so it draws the
     empty branch and nothing else. */
  test('ux-wave1: an empty Sales block holds its reserved height, and promises no refresh for a card off the list', async ({ page }) => {
    await page.route(/\/pipeline\/price-facts/, (route) =>
      json(route, { sku: SKU, name: 'Vilemaw', at: null, through: null, prices: null, shelf: null, days: [], facts: { sold_30d: 0 } }),
    )
    await page.goto(VIEW_ROUTE)
    const view = page.locator('main.producthistory')
    await expect(view).toBeVisible()
    const empty = view.locator('p.pricefacts-sales-body.pricefacts-none')
    await expect(empty, 'the empty Sales note is drawn').toBeVisible()
    const reserved = await empty.evaluate((el) => parseFloat(getComputedStyle(el).minHeight))
    const box = await empty.boundingBox()
    expect(reserved, 'the Sales block reserves a minimum height').toBeGreaterThan(0)
    /* One pixel of slack for sub-pixel layout: a rem minimum reads back as 191.99997px. */
    expect(box?.height ?? 0, 'the empty note fills its reserved height').toBeGreaterThanOrEqual(reserved - 1)
    /* `shelf: null` is a card on no waiting list, which a refresh never asks about. */
    await expect(view.getByRole('link', { name: /Refresh now/i }), 'no refresh reads this card').toHaveCount(0)
  })

  test('an empty Sales block of a card on the waiting list links to Pricing', async ({ page }) => {
    await page.route(/\/pipeline\/price-facts/, (route) =>
      json(route, {
        sku: SKU, name: 'Vilemaw', at: null, through: null, prices: null, days: [], facts: { sold_30d: 0 },
        shelf: { on_hand: 1, can_be_sent: 1, listed_now: null, asking: null },
      }),
    )
    await page.goto(VIEW_ROUTE)
    await expect(page.locator('main.producthistory').getByRole('link', { name: /Refresh now/i })).toHaveAttribute('href', '#/pricing')
  })

  type Pt = ProductHistoryRange['points'][number]
  const rightDate = (chart: Locator) => chart.locator('text.producthistory-tick:not(.producthistory-tick-price)').last()
  const priced = (at: string, market: string | null): Pt =>
    market === null ? { at, market: null, quantity: 0, low: null, high: null } : { at, market, quantity: 1, low: '1.00', high: '30.00' }
  /** `weekly` adds a second range of 7-day buckets beside the first, and the chart returned is the first. */
  async function openRange(page: Page, begins: string, points: Pt[], { width = 1 as number | null, weekly = [] as Pt[] } = {}) {
    /* The right edge stops at today, so today is pinned after every point. */
    await page.clock.setFixedTime(new Date('2026-09-05T18:00:00Z'))
    const payload: ProductHistoryPayload = {
      ...historyPayload(),
      history_begins: begins,
      ranges: [
        { range: 'month', width_days: width, buckets: points.length, from: points[0]!.at, to: points[points.length - 1]!.at, latest_market: points[points.length - 1]!.market, points },
        ...(weekly.length === 0 ? [] : [{ range: 'quarter' as const, width_days: 7, buckets: weekly.length, from: weekly[0]!.at, to: weekly[weekly.length - 1]!.at, latest_market: weekly[weekly.length - 1]!.market, points: weekly }]),
      ],
    }
    await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) => json(route, payload))
    await page.goto(VIEW_ROUTE)
    const chart = page.locator('main.producthistory svg.producthistory-chart').first()
    await expect(chart).toBeVisible()
    return chart
  }

  test('the market line is drawn on the scale of the price axis', async ({ page }) => {
    const months = ['2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01']
    const chart = await openRange(page, months[0]!, months.map((at, i) => priced(at, `${10 + i}.00`)))
    const y = await priceScale(chart)
    const drawn = await marketVertices(chart)
    expect(drawn, 'the product page keeps every saved point, however old').toHaveLength(5)
    drawn.forEach((point, i) => expect(Math.abs(point.y - y(10 + i)), `the $${10 + i} point sits at its price on the axis`).toBeLessThanOrEqual(1))
  })

  test('after a lone point the market line keeps each point on its own date', async ({ page }) => {
    const chart = await openRange(page, '2026-08-01', [
      priced('2026-08-01', '10.00'), priced('2026-08-02', null), priced('2026-08-03', '11.00'),
      priced('2026-08-04', null), priced('2026-08-05', '12.00'), priced('2026-08-06', '13.00'),
    ])
    // The low-to-high bars stand on their own dates: 1st, 3rd, 5th and 6th.
    const bars = await chart.locator('line.producthistory-spread').evaluateAll((els) => els.map((el) => Number(el.getAttribute('x1'))))
    const xs = (await marketVertices(chart)).map((p) => p.x).slice(-2)
    expect(Math.abs(xs[0]! - bars[2]!), 'the line\'s $12 point stands on August 5').toBeLessThanOrEqual(1)
    expect(Math.abs(xs[1]! - bars[3]!), 'the line\'s $13 point stands on August 6').toBeLessThanOrEqual(1)
  })

  test('the chart starts where the history begins, not at the empty days before it', async ({ page }) => {
    const chart = await openRange(page, '2026-08-04', [
      priced('2026-08-01', null), priced('2026-08-02', null), priced('2026-08-03', null),
      priced('2026-08-04', '10.00'), priced('2026-08-05', '11.00'),
    ])
    await expect(chart).toContainText('Aug 4, 2026')
    await expect(chart).not.toContainText('Aug 1, 2026')
    await expect(rightDate(chart), 'the newest date on the axis is not the newest data\'s day').toHaveText('Aug 5, 2026')
  })

  test('a live range with no stated width ends on the last day its newest week covers', async ({ page }) => {
    const weeks = ['2026-08-03', '2026-08-10', '2026-08-17']
    const chart = await openRange(page, weeks[0]!, weeks.map((at, i) => priced(at, `${10 + i}.00`)), { width: null })
    await expect(rightDate(chart)).toHaveText('Aug 23, 2026')
    const view = page.locator('main.producthistory')
    await expect(view.locator('.producthistory-span'), 'the range header ends on another day than the chart').toContainText('→ Aug 23, 2026')
    await expect(view.locator('.producthistory-product-meta'), 'the saved-history pill names another day than the chart').toContainText('Saved history, through Aug 23, 2026')
  })

  test('a sale two days after the last bucket stands whole inside the drawing, and its day ends the chart', async ({ page }) => {
    const orders = ordersPayload()
    await page.route(/\/orders$/, (route) => json(route, { ...orders, orders: [{ ...orders.orders[0]!, placed_at: '2026-08-07T12:00:00+00:00' }] }))
    const chart = await openRange(page, '2026-08-01', [priced('2026-08-01', '15.00'), priced('2026-08-05', '16.00')])
    const mark = chart.locator('path.producthistory-fill-mark')
    await expect(mark, 'the sale is drawn').toHaveCount(1)
    const drawing = (await chart.boundingBox())!
    const sale = (await mark.boundingBox())!
    expect(sale.x + sale.width, 'the sale mark passes the right side of the drawing').toBeLessThanOrEqual(drawing.x + drawing.width)
    await expect(rightDate(chart), 'the chart does not end on the sale\'s day').toHaveText('Aug 7, 2026')
    await expect(page.locator('main.producthistory .producthistory-span'), 'the range header ends on another day than the chart').toContainText('→ Aug 7, 2026')
  })

  /* The weekly bucket of Aug 14 covers Aug 20, and the saved history reaches Aug 17 only. */
  for (const c of [
    { what: 'the day the saved history reaches', sold: null, ends: 'Aug 17, 2026' },
    { what: 'the day of a sale newer than the history', sold: '2026-08-19T12:00:00+00:00', ends: 'Aug 19, 2026' },
  ]) {
    test(`a weekly range ends on ${c.what}, not on its bucket's last day`, async ({ page }) => {
      const orders = ordersPayload()
      await page.route(/\/orders$/, (route) => json(route, { ...orders, orders: c.sold === null ? [] : [{ ...orders.orders[0]!, placed_at: c.sold }] }))
      await openRange(page, '2026-08-01', [priced('2026-08-15', '15.00'), priced('2026-08-16', '15.50'), priced('2026-08-17', '16.00')], {
        weekly: [priced('2026-08-07', '14.00'), priced('2026-08-14', '15.00')],
      })
      const view = page.locator('main.producthistory')
      await expect(view.locator('.producthistory-product-meta'), 'the pill names another day').toContainText('Saved history, through Aug 17, 2026')
      const weekly = view.locator('.producthistory-range').nth(1)
      await expect(weekly.locator('.producthistory-span'), 'the weekly header ends on a day the history does not reach').toContainText(`→ ${c.ends}`)
      await expect(rightDate(weekly.locator('svg.producthistory-chart')), 'the weekly chart ends on a day the history does not reach').toHaveText(c.ends)
    })
  }

  test('a weekly chart that has grown past its window is headed by the months drawn', async ({ page }) => {
    const points = [priced('2025-06-01', '14.00'), priced('2026-08-01', '15.00')]
    await page.route(HISTORY_URL, (route) =>
      json(route, {
        ...historyPayload(),
        history_begins: '2025-06-01',
        ranges: [{ range: 'annual', width_days: 7, buckets: 2, from: '2025-06-01', to: '2026-08-01', latest_market: '15.00', points }],
      }),
    )
    await page.goto(VIEW_ROUTE)
    const range = page.locator('main.producthistory .producthistory-range')
    await expect(range.locator('.producthistory-span'), 'scope: the chart starts where the saved history does').toContainText('Jun 1, 2025')
    await expect(range.locator('h3'), 'the heading names the window, not the months drawn').toHaveText('Weekly, 14 Months')
  })

  /* A range with no price in it names the newest one only where that is older than the range itself. */
  for (const c of [
    { what: 'gives the day of an older price', at: '2026-06-10', says: 'No price history in this period.The newest price in the history is from Jun 16, 2026.' },
    { what: 'names no day that falls inside it', at: '2026-08-03', says: 'No prices in this period.' },
  ]) {
    test(`an empty range of the product page ${c.what}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-05T18:00:00Z'))
      await page.route(/\/orders$/, (route) => json(route, { ...ordersPayload(), orders: [] }))
      await page.route(HISTORY_URL, (route) =>
        json(route, {
          ...historyPayload(),
          history_begins: '2026-06-01',
          ranges: [
            { range: 'month', width_days: 1, buckets: 2, from: '2026-08-01', to: '2026-08-05', latest_market: null, points: [priced('2026-08-01', null), priced('2026-08-05', null)] },
            { range: 'annual', width_days: 7, buckets: 1, from: c.at, to: c.at, latest_market: '10.00', points: [priced(c.at, '10.00')] },
          ],
        }),
      )
      await page.goto(VIEW_ROUTE)
      const empty = page.locator('main.producthistory .producthistory-range').first().locator('.producthistory-chart-empty')
      await expect(empty).toHaveText(c.says)
    })
  }

  /* ux-w2 B7 (sales-plan.md, signed off). Red on main until the build lands. Each range chart takes three price ticks on its
     value axis and three date ticks on its time axis. A tick is an SVG text node: a price tick carries a
     dollar sign, and a date tick is a digit-bearing label without one. The dates are pinned to Chicago. */
  test.describe('ux-w2: price chart ticks', () => {
    test.use({ timezoneId: 'America/Chicago' })
    test('ux-w2: each price chart carries three price ticks and three date ticks', async ({ page }) => {
      await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) => {
        const payload = historyPayload()
        const [first] = payload.ranges
        payload.ranges.push({ ...first, range: 'annual', width_days: 7, buckets: 5 } as ProductHistoryRange)
        return json(route, payload)
      })
      await page.goto(VIEW_ROUTE)
      const charts = page.locator('main.producthistory svg.producthistory-chart')
      await expect(charts.first()).toBeVisible()
      expect(await charts.count(), 'two range charts are drawn').toBe(2)
      for (let i = 0; i < 2; i += 1) {
        const texts = (await charts.nth(i).locator('text').allTextContents()).map((t) => t.trim())
        const priceTicks = texts.filter((t) => t.includes('$'))
        const dateTicks = texts.filter((t) => /\d/.test(t) && !t.includes('$'))
        expect(priceTicks, `chart ${i + 1} price ticks (reads ${JSON.stringify(texts)})`).toHaveLength(3)
        expect(dateTicks, `chart ${i + 1} date ticks (reads ${JSON.stringify(texts)})`).toHaveLength(3)
      }
    })
  })
})
