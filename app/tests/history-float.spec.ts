// Protects: The floating price-history card opens by focus or by its door, sits above its row by default, covers neither the row nor the next price field, keeps focus where its mode says, holds its size while history loads, and draws the product chart with the owner's asking step line and the suggestion dot. Its name carries the full card name as a title. On `#/pricing` it opens above the focused row, follows that row when the list above changes, and stays open while focus is in the list. It reads a row's history and prices once, only for the row where focus rests, and tries a failed sales read again on the next open. A send ends its kept reads, so the next open reads again, and a read begun before the send is not served after it. With no room above a row it opens below, inside the list, ending 8px left of the price column and clear of the sidebar or rail, and opened above it never overlaps the Send bar. Its title names the row whose price field has focus. Esc closes it and leaves focus in the price field. Each `#/pricing` row, a kept-off one too, has a history door that opens the card for that row, takes focus and gives it back on Esc.
// Governs: D313, D278, D227
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { covered, raiseReceipt, raiseRefusal, sealEveryTest, type Control } from './shell'
import { setViewport } from './phoneSwitch'
import { marketVertices, priceScale, productHistory } from './routeFixtures'
import { markNow, readShifts, sumOf, watchShifts } from './layoutShift'
import { afterPaint, settleMotion } from './motionSettled'
import { scanMoneyFace } from './moneyFace'
import { seedPopulatedPricing, order, line, payloadOf, sendSummary } from './routeFixtures'
import { unreadableWords } from './inventoryWire'
import type { AskingPosting, LiveListing, ProductHistoryPayload } from '../src/types'

/* THE CONTRACT THIS FILE PINS. `#/gallery` and `app/src/HistoryFloat.tsx` must match it.
 *
 * GALLERY. `[data-kit-section="history-float"]` on `#/gallery` holds exactly three rows, each
 * `[data-float-row="<i>"]` with one price field `[data-float-price]` and one history door
 * `[data-float-door]`, and one thumb `[data-float-thumb]` (the product photo, `PricingThumb` in the
 * mockup). Row 1 is the anchor in every case, row 0 is above it and row 2 below.
 * The price field is each row's only tab stop, so the door is `tabIndex={-1}`. Row 1 carries a
 * suggestion, and the sales fills are non-empty, so the chart has marks to assert. The section is not the last on the gallery, so a row can scroll to the top.
 *
 * CARD. `[data-history-float]`, mounted only while open (closed means absent). Attributes:
 *   data-mode       "focus" | "door"
 *   data-placement  "above" | "below"
 *   data-state      "loading" | "ready"
 *   data-row        the index of the row it is anchored to
 * A focus-opened card has no tab stop, so its close button is `tabIndex={-1}`.
 * Its close button is `[data-history-float-close]`. Its right edge sits on the row's history door.
 * Its legend and heading name the drawn range's own bucket width and span. "Full History" (a button takes Title Case, docs/DESIGN.md R5) is a
 * text button (`role=button`), and its facts are four `dt` labels: Market, Lowest, Lowest,
 * shipped, and Direct Low.
 *
 * PROPS (HistoryFloat.tsx). `sku`, `anchor` (the row element), `mode` ("focus" | "door"),
 * `fills` (the owner's sales for the chart), `suggestion` (a money string, optional), `onClose`,
 * and `restoreFocus` (the door, which takes focus back in door mode). The card loads history
 * with `getProductHistory(sku)`, so its loading state is the gap before that answer.
 *
 * CHART MARKS INSIDE THE CARD. `.producthistory-chart`, `.producthistory-market-line` and
 * `.producthistory-spread` and `.producthistory-fill-mark` come from `ProductChart`. The asking
 * price is `[data-float="asking"]`, a dashed path with H and V runs (a step). The suggestion is
 * `[data-float="suggestion"]`, one circle.
 */

sealEveryTest({ store: true })

/* The day these cases run on: their fixtures sit inside the card's 90 days of it. */
const ON = new Date('2026-09-05T18:00:00Z')

const GALLERY = '/#/gallery'
const CARD = '[data-history-float]'
const HISTORY = /\/pipeline\/products\/[^/]+\/history$/
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1200, height: 900 },
  { width: 820, height: 900 },
] as const

const row = (page: Page, i: number) => page.locator(`[data-float-row="${i}"]`)
const priceOf = (page: Page, i: number) => row(page, i).locator('[data-float-price]')
const doorOf = (page: Page, i: number) => row(page, i).locator('[data-float-door]')
const card = (page: Page) => page.locator(CARD)

type Box = { x: number; y: number; width: number; height: number }

/* Two boxes share area. Edges that only touch do not count. */
const meets = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

async function boxOf(loc: Locator): Promise<Box> {
  const box = await loc.boundingBox()
  expect(box, 'the element has a box').not.toBeNull()
  return box!
}

/* Rows 0 to 2 in page coordinates, so a scroll that Tab causes does not read as the list moving.
 * Settled first: `bn-page-in` moves the page by a few px over its entry, so a read taken inside
 * that window is a real position the page is still leaving (see `motionSettled.ts`). */
async function listGeometry(page: Page): Promise<Box[]> {
  await settleMotion(page)
  return page.evaluate(() =>
    [0, 1, 2].map((i) => {
      const r = document.querySelector(`[data-float-row="${i}"]`)!.getBoundingClientRect()
      return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }
    }),
  )
}

/* Row 1 at a fixed distance from the viewport top, away from both edges. The sticky banner slot
 * (`.bn-banner-slot`) covers the bottom 144px when a banner shows, and Playwright answers a covered
 * click by scrolling the row somewhere else, which flips the placement the case set up. */
async function placeRow(page: Page, top: number) {
  /* SETTLED BEFORE THE FIRST READ, NOT ONLY AFTER THE SCROLL: `.bn-page` still runs `bn-page-in`, a 6px rise, when the
   * scroll offset is taken off `getBoundingClientRect().top`, so the scroll lands 2.3 to 2.9px off under load. */
  await settleMotion(page)
  await row(page, 1).evaluate((el, t) => window.scrollBy({ top: el.getBoundingClientRect().top - t, behavior: 'instant' }), top)
  await settleMotion(page)
  expect(Math.abs((await boxOf(row(page, 1))).y - top), `row 1 sits ${top}px from the top`).toBeLessThanOrEqual(2)
}

async function openByFocus(page: Page, i = 1) {
  await priceOf(page, i).click()
  await expect(card(page)).toHaveAttribute('data-mode', 'focus')
}

/* THE ONE STEP FOR "THE CARD HAS READ", run before any case that counts or scans what the card draws.
 * The card reads only after focus rests on its row (D278), so right after `openByFocus` it is still
 * "loading" and holds no figure. `data-state` flips when the history lands; the facts come from a
 * second read and each shows its dash until that lands too. A condition, never a pause. */
async function cardLoaded(page: Page) {
  await expect(card(page)).toHaveAttribute('data-state', 'ready')
  await expect(card(page).locator('.hfloat-facts dd:not(:has(.bn-money, .hfloat-quiet))'), 'every fact has its answer, a price or "not carried"').toHaveCount(0)
}

/* The gap between the card's bottom edge and `anchor`'s top edge: positive when the card is above it. */
async function gapAbove(page: Page, anchor: Locator): Promise<number> {
  const c = await boxOf(card(page))
  const a = await boxOf(anchor)
  return a.y - (c.y + c.height)
}

/* A row added in front of `row`, and a row folded away. NO CONTROL FOLDS A GROUP YET, so both change
 * the list in the DOM, the way an added row or a folded group does. The card must follow its row
 * whatever draws the change. */
const addRowAbove = (row: Locator) =>
  row.evaluate((el) => {
    const added = document.createElement('div')
    added.setAttribute('aria-hidden', 'true')
    added.style.height = '96px'
    el.before(added)
  })
const foldRow = (row: Locator) =>
  row.evaluate((el) => {
    el.style.display = 'none'
  })

/* THE ONE STEP FOR "THE LIST ABOVE THE OPEN CARD CHANGED", run on the gallery specimen and on `#/pricing`.
 * Focus the row's price field, change the list so `row` moves in the viewport, and the card is still
 * above `row` at the distance it had (the door-edge tolerance of 1px). The browser's own scroll
 * anchoring is off for the change, so the row really moves. */
async function expectCardFollowsRow(page: Page, row: Locator, price: Locator, change: () => Promise<void>, way: 'down' | 'up') {
  await price.click()
  await expect(card(page)).toHaveAttribute('data-mode', 'focus')
  await expect(card(page)).toHaveAttribute('data-placement', 'above')
  const before = await gapAbove(page, row)
  expect(before, 'the card starts above the row').toBeGreaterThanOrEqual(0)
  const top = (await boxOf(row)).y

  await page.evaluate(() => {
    document.documentElement.style.overflowAnchor = 'none'
  })
  await change()
  const moved = (await boxOf(row)).y - top
  expect(way === 'down' ? moved : -moved, `the row moved ${way} with the list`).toBeGreaterThan(30)

  await expect.poll(async () => Math.abs((await gapAbove(page, row)) - before), `the card moved ${way} with its row`).toBeLessThanOrEqual(1)
  await expect(card(page)).toHaveAttribute('data-placement', 'above')
  expect(await gapAbove(page, row), 'the card still ends above the row').toBeGreaterThanOrEqual(0)
}

/* Two asking postings, so the step line has a change to draw. */
function payloadWithAsking(): ProductHistoryPayload {
  const asking: AskingPosting[] = [
    { at: Date.UTC(2026, 6, 20) / 1000, price: '14.00', source: 'emit', replaced: null },
    { at: Date.UTC(2026, 7, 3) / 1000, price: '16.50', source: 'suggested', replaced: '14.00' },
  ]
  return { ...productHistory(), asking_postings: asking }
}

/* The same history once the owner's price has gone out: one more asking posting, inside the chart's range, so the
 * step line gains a step (a `V` run) the line before it did not have. */
function payloadAfterSend(): ProductHistoryPayload {
  const before = payloadWithAsking()
  const posting: AskingPosting = { at: Date.UTC(2026, 7, 28, 12) / 1000, price: '17.25', source: 'suggested', replaced: '16.50' }
  return { ...before, asking_postings: [...(before.asking_postings ?? []), posting] }
}

for (const size of SIZES) {
  test.describe(`at ${size.width} wide`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(ON)
      await setViewport(page, size)
      await watchShifts(page)
      await page.route(HISTORY, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }),
      )
      await page.goto(GALLERY)
      await expect(page.locator('[data-kit-section="history-float"]')).toBeVisible()
    })

    test('the card draws the product chart, the asking step line and the suggestion dot', async ({ page }) => {
      await openByFocus(page)
      const c = card(page)
      await expect(c.locator('.producthistory-chart')).toHaveCount(1)
      await expect(c.locator('.producthistory-market-line')).toHaveCount(1)
      await expect(c.locator('.producthistory-spread').first()).toBeAttached()
      await expect(c.locator('.producthistory-fill-mark').first()).toBeAttached()

      const asking = c.locator('[data-float="asking"]')
      await expect(asking).toHaveCount(1)
      const dash = await asking.evaluate((el) => getComputedStyle(el).strokeDasharray)
      expect(dash, 'the asking line is dashed').not.toBe('none')
      const d = (await asking.getAttribute('d')) ?? ''
      expect(d, 'the asking line is a step: M, then only H and V runs').toMatch(/^M[^A-Za-z]*(?:[HV][^A-Za-z]*)+$/)

      await expect(c.locator('[data-float="suggestion"]')).toHaveCount(1)
    })

    test('by default the card opens above its row and never covers the anchor row or its price field', async ({ page }) => {
      await placeRow(page, 600)
      expect((await boxOf(row(page, 1))).y, 'there is room above the row').toBeGreaterThan(400)
      await openByFocus(page)

      await expect(card(page)).toHaveAttribute('data-placement', 'above')
      const c = await boxOf(card(page))
      const anchor = await boxOf(row(page, 1))
      expect(c.y + c.height, 'the card ends above the row').toBeLessThanOrEqual(anchor.y)
      expect(meets(c, anchor), 'the card does not cover the row').toBe(false)
      expect(meets(c, await boxOf(priceOf(page, 1))), 'the card does not cover the anchor price field').toBe(false)
      /* Opened above, the card may cover the price fields of the rows above; nothing is asserted for row 0. */
    })

    test('with no room above, the card opens below and its right edge sits left of the price column', async ({ page }) => {
      await placeRow(page, 100)
      expect((await boxOf(row(page, 1))).y, 'the row sits at the top, so there is no room above').toBeLessThan(120)
      await openByFocus(page)

      await expect(card(page)).toHaveAttribute('data-placement', 'below')
      const c = await boxOf(card(page))
      const anchor = await boxOf(row(page, 1))
      expect(c.y, 'the card starts below the row').toBeGreaterThanOrEqual(anchor.y + anchor.height)
      expect(meets(c, anchor), 'the card does not cover the row').toBe(false)
      expect(meets(c, await boxOf(priceOf(page, 1))), 'the card does not cover the anchor price field').toBe(false)
      expect(meets(c, await boxOf(priceOf(page, 2))), 'the card does not cover the next row price field').toBe(false)
      const next = await boxOf(priceOf(page, 2))
      expect(c.x + c.width, 'the card right edge is left of the price column').toBeLessThanOrEqual(next.x)
      /* At 820 the card may cover names when opened below, so nothing is asserted against names here. */
    })

    test('the next price field stays uncovered in every state that requires it, in rows 1 and 2', async ({ page }) => {
      await placeRow(page, 100)
      for (const i of [1, 2]) {
        await openByFocus(page, i)
        const c = await boxOf(card(page))
        expect(meets(c, await boxOf(priceOf(page, i))), `the card does not cover price field ${i}`).toBe(false)
        if ((await card(page).getAttribute('data-placement')) === 'below' && i < 2) {
          expect(meets(c, await boxOf(priceOf(page, i + 1))), `opened below, the card does not cover price field ${i + 1}`).toBe(false)
        }
        await page.keyboard.press('Escape')
      }
    })

    test('in a short viewport the card takes the side with more room, fits the viewport and keeps Full History reachable', async ({ page }) => {
      await row(page, 1).evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await openByFocus(page)
      const c = await boxOf(card(page))
      const view = page.viewportSize()!
      expect(c.x, 'inside on the left').toBeGreaterThanOrEqual(0)
      expect(c.y, 'inside on the top').toBeGreaterThanOrEqual(0)
      expect(c.x + c.width, 'inside on the right').toBeLessThanOrEqual(view.width)
      expect(c.y + c.height, 'inside on the bottom').toBeLessThanOrEqual(view.height)
      const anchor = await boxOf(row(page, 1))
      const roomAbove = anchor.y
      const roomBelow = view.height - (anchor.y + anchor.height)
      await expect(card(page)).toHaveAttribute('data-placement', roomAbove >= roomBelow ? 'above' : 'below')
      const full = await boxOf(card(page).getByRole('button', { name: 'Full History', exact: true }))
      expect(full.y + full.height, 'Full History is inside the viewport').toBeLessThanOrEqual(view.height)
      expect(full.y, 'Full History is inside the viewport').toBeGreaterThanOrEqual(0)
      expect(meets(c, await boxOf(priceOf(page, 1))), 'the card does not cover the anchor price field').toBe(false)
    })

    test("the chart's top axis label is not clipped by the chart box", async ({ page }) => {
      await openByFocus(page)
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      const chart = await boxOf(card(page).locator('.hfloat-chart'))
      const ticks = card(page).locator('.producthistory-tick-price')
      const n = await ticks.count()
      expect(n, 'the chart has price labels').toBeGreaterThan(0)
      let top: Box | null = null
      for (let i = 0; i < n; i++) {
        const b = await boxOf(ticks.nth(i))
        if (top === null || b.y < top.y) top = b
      }
      expect(top!.y, 'the top label starts inside the chart').toBeGreaterThanOrEqual(chart.y)
      expect(top!.y + top!.height, 'the top label ends inside the chart').toBeLessThanOrEqual(chart.y + chart.height)
    })

    test('a card opened by focus takes no focus, and nothing in the list moves', async ({ page }) => {
      const before = await listGeometry(page)
      await priceOf(page, 1).click()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')

      await expect(priceOf(page, 1)).toBeFocused()
      const focusInCard = await page.evaluate(() => !!document.activeElement?.closest('[data-history-float]'))
      expect(focusInCard, 'focus stayed in the price field').toBe(false)
      expect(await listGeometry(page)).toEqual(before)
    })

    test('Tab moves the card to the next row, and the list does not move', async ({ page }) => {
      await openByFocus(page)
      const before = await listGeometry(page)

      await page.keyboard.press('Tab')
      await expect(priceOf(page, 2)).toBeFocused()
      await expect(card(page)).toHaveAttribute('data-row', '2')
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      expect(await listGeometry(page)).toEqual(before)
    })

    test('the door opens the card and takes focus into it, and Esc gives focus back to the door', async ({ page }) => {
      await doorOf(page, 1).click()
      await expect(card(page)).toHaveAttribute('data-mode', 'door')

      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-history-float]'))
      expect(inside, 'focus moved into the card').toBe(true)

      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await expect(doorOf(page, 1)).toBeFocused()
    })

    test('Esc closes a card opened by focus, and the field keeps focus', async ({ page }) => {
      await openByFocus(page)
      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await expect(priceOf(page, 1)).toBeFocused()
    })

    test('focus leaving the price fields closes a card opened by focus', async ({ page }) => {
      await priceOf(page, 2).click()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')

      await page.keyboard.press('Tab')
      await expect(card(page)).toHaveCount(0)
    })

    test('the close button closes the card and gives focus back to the door', async ({ page }) => {
      await doorOf(page, 1).click()
      await card(page).locator('[data-history-float-close]').click()
      await expect(card(page)).toHaveCount(0)
      await expect(doorOf(page, 1)).toBeFocused()
    })

    test('the card holds its size from first paint while history loads', async ({ page }) => {
      let release!: () => void
      const gate = new Promise<void>((done) => (release = done))
      await page.route(HISTORY, async (route) => {
        await gate
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) })
      })

      const t0 = await markNow(page)
      await priceOf(page, 1).click()
      await expect(card(page)).toHaveAttribute('data-state', 'loading')
      await expect(card(page).locator('.hfloat-h'), 'a range heading is drawn with no range, while loading').toHaveText('')
      const first = await boxOf(card(page))

      release()
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      const loaded = await boxOf(card(page))
      expect(loaded.width, 'width holds while history loads').toBeCloseTo(first.width, 0)
      expect(loaded.height, 'height holds while history loads').toBeCloseTo(first.height, 0)
      const { shifts } = await readShifts(page)
      expect(sumOf(shifts.filter((s) => s.at >= t0)), 'nothing on the page moved while history loaded').toBe(0)
    })

    test('the card draws from --bn tokens, and every price carries bn-money', async ({ page }) => {
      await openByFocus(page)
      await cardLoaded(page)
      /* A probe takes the token's own colour, so the card matches a token and no literal. The
         literal ban itself is `make docs-audit`'s `raw color` row, which reads the source. */
      const surface = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'var(--bn-surface)'
        document.body.appendChild(probe)
        const want = getComputedStyle(probe).backgroundColor
        probe.remove()
        return { got: getComputedStyle(document.querySelector('[data-history-float]')!).backgroundColor, want }
      })
      expect(surface.got, 'the card surface is the --bn-surface token').toBe(surface.want)
      /* Every dollar figure in the card is drawn in the mono face, which is what the owner sees. */
      const face = await page.evaluate(scanMoneyFace, CARD)
      expect(face.noView, 'the card was scanned').toBe(false)
      expect(face.text, 'a dollar figure in the card is not drawn in mono').toEqual([])

      /* And each dollar figure carries the class itself, not only the face it inherits. */
      const bare = await card(page).evaluate((root) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const out: string[] = []
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = n.textContent ?? ''
          if (/\$\d/.test(t) && !n.parentElement?.closest('.bn-money')) out.push(t.trim())
        }
        return out
      })
      expect(bare, 'every dollar figure in the card carries bn-money').toEqual([])
      expect(await card(page).locator('.bn-money').count(), 'the four prices are there').toBeGreaterThanOrEqual(4)
    })

    test("the card's right edge sits on its row's history door", async ({ page }) => {
      /* The door edge is the above placement's rule. Below, the card sits left of the price column (the
       * case above), so put row 1 low enough that there is room above, whatever the load position. */
      await placeRow(page, 600)
      expect((await boxOf(row(page, 1))).y, 'there is room above the row').toBeGreaterThan(400)
      await openByFocus(page)
      await expect(card(page)).toHaveAttribute('data-placement', 'above')
      const c = await boxOf(card(page))
      const door = await boxOf(doorOf(page, 1))
      expect(Math.abs(c.x + c.width - (door.x + door.width)), 'the card right edge is on the door right edge').toBeLessThanOrEqual(1)
    })

    test('the card covers no thumb of any gallery row', async ({ page }) => {
      await openByFocus(page)
      const c = await boxOf(card(page))
      for (const i of [0, 1, 2]) {
        const thumb = row(page, i).locator('[data-float-thumb]')
        await expect(thumb, `row ${i} shows its thumb`).toHaveCount(1)
        expect(meets(c, await boxOf(thumb)), `the card does not cover the thumb in row ${i}`).toBe(false)
      }
    })

    test('Full History is a text button in the card, in Title Case (R5)', async ({ page }) => {
      await openByFocus(page)
      await expect(card(page).getByRole('button', { name: 'Full History', exact: true })).toHaveText('Full History')
    })

    test('the card shows four prices: Market, Lowest, Lowest, shipped, and Direct Low', async ({ page }) => {
      await openByFocus(page)
      await expect(card(page).locator('.hfloat-facts dt')).toHaveText(['Market', 'Lowest', 'Lowest, shipped', 'Direct Low'])
    })

    /* The name is cut to one line by an ellipsis (`.hfloat-name`), so its title is the way to read all of it. */
    test("the card's name carries the full card name as its title once history loads, and no title while it loads", async ({ page }) => {
      const FULL = 'Pikachu with Grey Felt Hat, SVP 085, Black Star Promos, Near Mint Holofoil, a name long enough that the ellipsis cuts it'
      let release!: () => void
      const gate = new Promise<void>((done) => (release = done))
      await page.route(HISTORY, async (route) => {
        await gate
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...payloadWithAsking(), name: FULL }) })
      })

      await priceOf(page, 1).click()
      await expect(card(page)).toHaveAttribute('data-state', 'loading')
      const name = card(page).locator('.hfloat-name')
      expect(await name.getAttribute('title'), 'no title while history loads').toBeNull()

      release()
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      await expect(name, 'the name is the loaded card name').toHaveText(FULL)
      await expect(name, 'its title is the whole name').toHaveAttribute('title', FULL)
    })

    /* The card measures its row when it opens, on resize and on scroll. A row that moves on its own, because
     * the list above it changed, is a move the card must follow, or it floats over the wrong place. */
    test('a row added above the open card keeps the card above its row', async ({ page }) => {
      await placeRow(page, 600)
      await expectCardFollowsRow(page, row(page, 1), priceOf(page, 1), () => addRowAbove(row(page, 1)), 'down')
    })

    test('rows above the open card folding away keep the card above its row', async ({ page }) => {
      await placeRow(page, 600)
      await expectCardFollowsRow(page, row(page, 1), priceOf(page, 1), () => foldRow(row(page, 0)), 'up')
    })
  })
}

/* ---- `#/pricing`: THE CARD'S ONE CALL SITE (spec `docs/specs/pricing-suggest.md` section 9c) --------
 *
 * OWNER RULING. On `#/pricing` the card opens when a price field takes focus, ABOVE its row, and
 * stays open while focus is anywhere in the list (`.pricing-list`). It closes on Esc, on its close
 * button, and when focus leaves the list for anything but the card. The gallery cases above pin the
 * card; these pin the mount, so each reads the real screen over `seedPopulatedPricing` (two rows in
 * "Going at the Rule", the second row has a row above it, and both have room above at every size).
 *
 * A row's tab stops, in order: price field, "Keep <name> off TCGplayer", the next row's photo
 * button, its name link, then its price field. The card keeps its row through the first three.
 *
 * The reflow cases share `expectCardFollowsRow` with the gallery cases above.
 */
const PRICING = '/#/pricing'
const listRow = (page: Page, i: number) => page.locator('.pricing-row').nth(i)
const listPrice = (page: Page, i: number) => listRow(page, i).getByRole('textbox', { name: /^Price for / })

/** The SKU a row's name link opens, so a case can tell which product the card was asked about. */
async function skuOfRow(page: Page, i: number): Promise<string> {
  const href = (await listRow(page, i).locator('a.pricing-name').getAttribute('href')) ?? ''
  const sku = /[?&]sku=([^&]+)/.exec(href)?.[1]
  expect(sku, `row ${i} name link names its SKU (${href})`).toBeTruthy()
  return decodeURIComponent(sku!)
}

/** A live listing whose suggestion starts ticked (Suggested changes). A worklist that carries one draws the Send bar,
 * which `seedPopulatedPricing` alone does not. */
const LIVE_SKU = '8609901'
const liveListing = (over: Partial<LiveListing> = {}): LiveListing => ({
  sku: LIVE_SKU, name: 'Gardevoir ex', set_name: 'Scarlet and Violet', image_url: null, market: '4.22', low: '4.35',
  asking: '3.40', last_sold_at: null, group: 'suggested', price: '4.01', source: 'Suggested', reason: 'Market up 18% since listed.', ...over,
})

for (const size of SIZES) {
  test.describe(`#/pricing at ${size.width} wide`, () => {
    let asked: string[]
    test.beforeEach(async ({ page }) => {
      asked = []
      await setViewport(page, size)
      await seedPopulatedPricing(page)
      await page.route(HISTORY, (route) => {
        asked.push(/\/products\/([^/]+)\/history$/.exec(new URL(route.request().url()).pathname)?.[1] ?? '')
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) })
      })
      await page.goto(PRICING)
      await expect(page.locator('.pricing-row')).toHaveCount(2)
      await settleMotion(page)
    })

    test("focusing a row's price field opens the card above that row, for that row's product", async ({ page }) => {
      for (const i of [0, 1]) {
        await listPrice(page, i).click()
        await expect(card(page), `row ${i}: the price field took focus, so the card is open`).toHaveAttribute('data-mode', 'focus')
        await expect(card(page)).toHaveAttribute('data-placement', 'above')
        const c = await boxOf(card(page))
        const anchor = await boxOf(listRow(page, i))
        expect(c.y + c.height, `row ${i}: the card ends above the row`).toBeLessThanOrEqual(anchor.y)
        expect(meets(c, anchor), `row ${i}: the card does not cover the row`).toBe(false)
        const sku = await skuOfRow(page, i)
        await expect.poll(() => asked.at(-1), `row ${i}: the card asked for this row's history`).toBe(sku)
        await expect(listPrice(page, i)).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(card(page)).toHaveCount(0)
      }
    })

    test('a row added above the open card keeps the card above its row', async ({ page }) => {
      await expectCardFollowsRow(page, listRow(page, 1), listPrice(page, 1), () => addRowAbove(listRow(page, 1)), 'down')
    })

    test('rows above the open card folding away keep the card above its row', async ({ page }) => {
      await expectCardFollowsRow(page, listRow(page, 1), listPrice(page, 1), () => foldRow(listRow(page, 0)), 'up')
    })

    test('Tab to other controls in the list keeps the card open on its row, a press on a message’s Dismiss keeps it and one on its words closes it, and focus leaving the list closes it', async ({ page }) => {
      await listPrice(page, 0).click()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      const home = await gapAbove(page, listRow(page, 0))
      expect(home, 'the card starts above row 0').toBeGreaterThanOrEqual(0)

      /* Tab on until the next price field has focus. Every stop before it is another control in the list. */
      let between = 0
      for (;;) {
        await page.keyboard.press('Tab')
        if (await listPrice(page, 1).evaluate((el) => el === document.activeElement)) break
        between++
        expect(between, 'Tab reaches the next price field within a few stops').toBeLessThan(8)
        const at = await page.evaluate(() => {
          const a = document.activeElement
          return { inList: !!a?.closest('.pricing-list'), price: !!a?.matches('input[aria-label^="Price for "]') }
        })
        expect(at, `stop ${between}: Tab landed on another control in the list`).toEqual({ inList: true, price: false })
        await afterPaint(page)
        await expect(card(page), `stop ${between}: the card is still open`).toHaveAttribute('data-mode', 'focus')
        expect(Math.abs((await gapAbove(page, listRow(page, 0))) - home), `stop ${between}: the card stays on row 0`).toBeLessThanOrEqual(1)
      }
      expect(between, 'the lock, the next photo and the next name sit between the two price fields').toBeGreaterThanOrEqual(1)

      /* The next price field took focus: the card moves to its row. */
      await expect(listPrice(page, 1)).toBeFocused()
      await expect.poll(() => gapAbove(page, listRow(page, 1)), 'the card is above row 1').toBeGreaterThanOrEqual(0)
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')

      /* A press on a message’s Dismiss leaves the focus where it was. */
      const toasts = page.locator('.bn-toasts .bn-toast')
      await raiseRefusal(page)
      await toasts.getByRole('button', { name: 'Dismiss' }).click()
      await expect(toasts, 'the press on Dismiss did not take the message down').toHaveCount(0)
      await afterPaint(page)
      await expect.soft(card(page), 'a press on a message’s Dismiss closed the card').toHaveCount(1)
      await expect.soft(listPrice(page, 1), 'a press on a message’s Dismiss took the focus').toBeFocused()

      /* A press on a message’s words is the browser’s own: a drag selects them, and the focus leaves the list. */
      await listPrice(page, 1).focus()
      await raiseReceipt(page)
      await settleMotion(page)
      const title = page.locator('.bn-toasts .bn-toast-title')
      const said = (await title.textContent())!.trim()
      const words = await boxOf(title)
      await page.mouse.move(words.x + 1, words.y + words.height / 2)
      await page.mouse.down()
      await page.mouse.move(words.x + words.width - 1, words.y + words.height / 2, { steps: 5 })
      await page.mouse.up()
      expect.soft(await page.evaluate(() => window.getSelection()?.toString() ?? ''), 'a drag over a message’s words does not select them').toContain(said.slice(2, -2))
      await expect.soft(card(page), 'the card stayed open after a press on a message’s words').toHaveCount(0)

      /* The keyboard still reaches the message. */
      const dismiss = toasts.getByRole('button', { name: 'Dismiss' })
      await expect(dismiss).not.toHaveAttribute('tabindex', '-1')
      await dismiss.focus()
      await expect(dismiss).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(toasts, 'Enter on the focused Dismiss left the message').toHaveCount(0)
      await listPrice(page, 1).focus()

      /* Focus leaves the list for something that is not the card: the search box above it. */
      await page.getByRole('searchbox', { name: 'Search This List' }).focus()
      await expect(card(page)).toHaveCount(0)
    })
  })
}

/* ---- `#/pricing`: WHERE THE CARD SITS AGAINST THE SHELL (mockup `history-float.html`, items 5 and 6; spec 9c) ----
 *
 * The gallery rows carry `data-float-price` and `data-float-door`, and the card reads its placement off them. A
 * pricing row must carry them too (its price column and its history door, or the card has nothing to sit beside)
 * and the card must keep clear of the one other fixed thing over the list, the sticky Send bar.
 *
 * NO ROOM ABOVE: the card opens below the row, inside the list, and ends 8px left of the row's price column. It
 * never reaches the sidebar (1440) or the rail (1200 and 820). "Price column" is the cell the caption's Price sits
 * over or the field in it: the card's right edge is at the cell's left less 8px or at the field's left less 8px.
 *
 * NO ROOM EITHER SIDE: the card shrinks to the larger side rather than cover its row or the bar.
 *
 * THE BAR: "room above" ends under the Send bar once it has stuck at the top of the viewport. The card above a row
 * never overlaps the bar; a row with no room under the bar opens it below (the first case); a row with room under it
 * opens it above (the second case, which passes today and keeps a fix from always opening below).
 *
 * Sixteen filler rows, the two stored rows and one live listing, so the page scrolls far enough to put a row at any height. The viewport is 1200
 * tall so a card fits below the row at every width: at 900 the card at 820 fits neither above the row under the
 * bar nor below it, and a case that no placement can pass says nothing about the placement. */
for (const size of SIZES) {
  test.describe(`#/pricing card placement at ${size.width} wide`, () => {
    const GAP_PX = 8
    /* A row high enough in the list that the page can scroll it to any height. */
    const ROW = 2
    /* Rows are 83px, so row `ROW` at 150px needs about 1050px of list under it: filler rows past that, plus the two stored rows and the live listing. */
    const FILLER = 16
    const barOf = (page: Page) => page.locator('.pricing-bar')
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(ON)
      await setViewport(page, { width: size.width, height: 1200 })
      await seedPopulatedPricing(page, FILLER, () => [liveListing()])
      await page.route(HISTORY, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }),
      )
      await page.goto(PRICING)
      await expect(page.locator('.pricing-row')).toHaveCount(FILLER + 3)
      await settleMotion(page)
    })

    /* Row `i` at `top` px from the viewport top, with the Send bar stuck above it. */
    async function putRowAt(page: Page, i: number, top: number) {
      await listRow(page, i).evaluate((el, t) => window.scrollBy({ top: el.getBoundingClientRect().top - t, behavior: 'instant' }), top)
      await settleMotion(page)
      expect(Math.abs((await boxOf(listRow(page, i))).y - top), `row ${i} sits ${top}px from the top`).toBeLessThanOrEqual(2)
      expect((await boxOf(barOf(page))).y, 'the Send bar has stuck at the top').toBeLessThanOrEqual(1)
    }

    /** Reads a figure of the card where it has room: row `ROW` stands right under the stuck bar, so the whole card fits below
        it. A card with no room on either side is capped, and its height is then the room's and not its own. The page is put
        back where it was. */
    async function withRoom(page: Page, read: () => Promise<number>): Promise<number> {
      const from = await page.evaluate(() => window.scrollY)
      await putRowAt(page, ROW, Math.round((await boxOf(barOf(page))).height) + 20)
      await listPrice(page, ROW).focus()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      expect(await card(page).evaluate((el) => (el as HTMLElement).style.maxHeight), 'the card that is measured is capped').toBe('')
      const found = await read()
      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await listPrice(page, ROW).blur()
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), from)
      await settleMotion(page)
      return found
    }

    /* The card is one height whoever it is for (it holds its size while history loads), so one open measures it. */
    const cardHeight = (page: Page) => withRoom(page, async () => (await boxOf(card(page))).height)

    test('with no room above, the card opens below the row, inside the list, and ends 8px left of the price column', async ({ page }) => {
      await putRowAt(page, ROW, 150)
      await listPrice(page, ROW).focus()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      await expect(card(page)).toHaveAttribute('data-placement', 'below')

      const c = await boxOf(card(page))
      const side = await boxOf(page.locator('aside.bn-side'))
      const list = await boxOf(page.locator('.pricing-list'))
      expect.soft(meets(c, side), `the card (x ${Math.round(c.x)}) does not cover the sidebar or the rail (to x ${Math.round(side.x + side.width)})`).toBe(false)
      expect.soft(c.x, 'the card sits inside the list').toBeGreaterThanOrEqual(list.x)
      const cell = await boxOf(listRow(page, ROW).locator('.pricing-price'))
      const field = await boxOf(listPrice(page, ROW))
      const right = c.x + c.width
      expect.soft(right, 'the card ends no nearer than 8px to the price field').toBeLessThanOrEqual(field.x - GAP_PX + 1)
      expect.soft(right, 'the card ends 8px left of the price column, not further').toBeGreaterThanOrEqual(cell.x - GAP_PX - 1)
    })

    test('a card opened above a row never overlaps the Send bar: with no room under the bar it opens below', async ({ page }) => {
      const h = await cardHeight(page)
      /* Room above by the viewport alone (the row is `h` + 16 + 20 from the top), none under the 100px-plus bar. */
      await putRowAt(page, ROW, h + 2 * GAP_PX + 20)
      const row = await boxOf(listRow(page, ROW))
      const bar = await boxOf(barOf(page))
      expect(row.y - bar.height - 2 * GAP_PX, 'there is no room above the row under the bar').toBeLessThan(h)
      expect(page.viewportSize()!.height - (row.y + row.height) - 2 * GAP_PX, 'a card fits below the row').toBeGreaterThanOrEqual(h)
      await listPrice(page, ROW).focus()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')

      const c = await boxOf(card(page))
      expect(meets(c, bar), `the card (y ${Math.round(c.y)} to ${Math.round(c.y + c.height)}) does not overlap the Send bar (to y ${Math.round(bar.y + bar.height)})`).toBe(false)
      expect(meets(c, await boxOf(listRow(page, ROW))), 'the card does not cover the row').toBe(false)
      expect(meets(c, await boxOf(listPrice(page, ROW))), 'the card does not cover the price field').toBe(false)
    })

    /* A window's height and the row's place in it. A null place is 40px short of room for the whole card above the
       row, so the card is capped there. At 260 in 660 the card is capped below the row. */
    const above = { 1440: [660, 620], 1200: [660], 820: [800, 660, 620] }[size.width].map((height) => [height, null] as const)
    for (const [height, place] of [...above, [660, 260] as const]) {
      test(`with room on neither side at ${height} tall${place === null ? '' : `, the row at ${place}`}, the card covers neither its row nor the Send bar, and its labels stay full size`, async ({ page }) => {
        const tick = () => card(page).locator('.producthistory-chart text').first()
        const h = await cardHeight(page)
        /* The label of a card with room, to hold the capped card's label against. */
        const full = await withRoom(page, async () => (await boxOf(tick())).height)
        const top = place ?? Math.min(height - 125, Math.round(h + (await boxOf(barOf(page))).height - 40))
        await setViewport(page, { width: size.width, height })
        await settleMotion(page)
        await putRowAt(page, ROW, top)
        const at = await boxOf(listRow(page, ROW))
        const bar = await boxOf(barOf(page))
        expect(at.y - (bar.y + bar.height) - 2 * GAP_PX, 'the whole card does not fit above the row').toBeLessThan(h)
        expect(height - (at.y + at.height) - 2 * GAP_PX, 'the whole card does not fit below the row').toBeLessThan(h)
        await listPrice(page, ROW).focus()
        await expect(card(page)).toHaveAttribute('data-mode', 'focus')
        await expect(card(page)).toHaveAttribute('data-state', 'ready')
        const c = await boxOf(card(page))
        expect(meets(c, await boxOf(listRow(page, ROW))), `the card (y ${Math.round(c.y)} to ${Math.round(c.y + c.height)}) covers its own row`).toBe(false)
        /* Above the row, half a pixel of slack: the card is placed by its whole-pixel height against a fractional row. */
        const under = await boxOf(barOf(page))
        const slack = (await card(page).getAttribute('data-placement')) === 'above' ? 0.5 : 0
        expect(c.y, 'the card covers the Send bar').toBeGreaterThanOrEqual(under.y + under.height - slack)
        /* Where not even the smallest chart fits, the card draws none, so it has no label to measure. */
        if ((await card(page).getAttribute('data-chart')) === 'off') {
          expect(size.width, 'only the narrow card gives up its chart at these sizes').toBe(820)
          return
        }
        await expect.poll(async () => Math.abs((await boxOf(tick())).height - full), 'the capped card draws its chart labels at another size').toBeLessThanOrEqual(1)
      })
    }

    test('with room above under the Send bar, the card opens above the row and clear of the bar', async ({ page }) => {
      const h = await cardHeight(page)
      const bar = await boxOf(barOf(page))
      /* Stuck, the bar ends at its own height. */
      await putRowAt(page, ROW, bar.height + h + 2 * GAP_PX + 40)
      await listPrice(page, ROW).focus()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      await expect(card(page)).toHaveAttribute('data-placement', 'above')
      const c = await boxOf(card(page))
      expect(meets(c, await boxOf(barOf(page))), 'the card does not overlap the Send bar').toBe(false)
    })
  })
}

/* ---- `#/pricing`: THE HISTORY DOOR (`list.html` notes, item 17; `history-float.html`; spec section 9c) ----
 *
 * Each row has a chart button, "Price History for <name>" (Title Case, docs/DESIGN.md R5), and it opens the card for that row. It is the only way in on a
 * row with no price field: a card the owner kept off TCGplayer draws no field, so focus can never open its history.
 * The door carries `data-float-door`, which the card reads to put its right edge on it (the contract at the top). A card
 * the door opens takes focus, and gives it back to the door when it closes (9c). Two widths: the row's layout differs.
 *
 * THE KEPT-OFF ROW IS FOUND BY ITS PILL, and by the one kept-off press when the list does not draw it, so the case
 * stands whether kept-off rows sit in the list or behind that press. */
for (const size of [SIZES[0], SIZES[2]]) {
  test.describe(`#/pricing history door at ${size.width} wide`, () => {
    const KEPT_OFF = '8608459'
    let asked: string[]
    test.beforeEach(async ({ page }) => {
      asked = []
      await setViewport(page, size)
      await seedPopulatedPricing(page, 0, undefined, [KEPT_OFF])
      await page.route(HISTORY, (route) => {
        asked.push(/\/products\/([^/]+)\/history$/.exec(new URL(route.request().url()).pathname)?.[1] ?? '')
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) })
      })
      await page.goto(PRICING)
      await expect(page.locator('.pricing-row').first()).toBeVisible()
      await settleMotion(page)
    })

    /** The door of `scope`, pressed: the card opens for `sku` in door mode, holds focus, and gives it back on Esc. */
    async function expectDoorOpensCard(page: Page, scope: Locator, sku: string) {
      const door = scope.getByRole('button', { name: /^Price History for / })
      await expect(door, 'the row has a history door').toHaveCount(1)
      await expect(door, 'the door is the mark the card sits against').toHaveAttribute('data-float-door', '')
      await door.click()
      await expect(card(page), 'the door opened the card').toHaveAttribute('data-mode', 'door')
      await expect.poll(() => asked.at(-1), "the card asked for this row's history").toBe(sku)
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-history-float]')), 'a card the door opens takes focus').toBe(true)
      if ((await card(page).getAttribute('data-placement')) === 'above') {
        const c = await boxOf(card(page))
        const d = await boxOf(door)
        expect(Math.abs(c.x + c.width - (d.x + d.width)), "the card's right edge sits on the door").toBeLessThanOrEqual(1)
      }
      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await expect(door, 'Esc gives focus back to the door').toBeFocused()
    }

    test("a row's history door opens the card for that row", async ({ page }) => {
      const row = page.locator('.pricing-row', { has: page.getByRole('textbox', { name: 'Price for Articuno' }) })
      await expectDoorOpensCard(page, row, '8608859')
    })

    test('a kept-off row has no price field, and its door opens the card for that row', async ({ page }) => {
      const kept = page.locator('.pricing-row', { has: page.locator('.pricing-held') })
      const press = page.getByRole('button', { name: /kept off/i })
      await expect(kept.or(press).first(), 'the kept-off row, or the press that shows it, is drawn').toBeVisible()
      if ((await kept.count()) === 0) await press.first().click()
      await expect(kept, 'the kept-off row is drawn').toHaveCount(1)
      await expect(kept.getByRole('textbox', { name: /^Price for / }), 'a kept-off row has no price field').toHaveCount(0)
      await expectDoorOpensCard(page, kept, KEPT_OFF)
    })
  })
}

/* ---- `#/pricing`: WHAT THE CARD READS, AND WHEN (D278 "no request per arrow key"; spec section 9c) ----
 *
 * `getPriceHistory`'s docstring in `server.ts` says a walk may never fire it; the card's two reads
 * (`GET /pipeline/products/<sku>/history`, `GET /pipeline/price-facts?sku=`) are the same kind of
 * read, so a walk down the list asks for the row where focus RESTS and nothing on the way. A row
 * read once is not read again. `GET /orders`, the sale marks, is read on an open and, when it
 * failed, again on the next open. Esc closes the card and focus stays in the price field (9c).
 *
 * Ten rows: `seedPopulatedPricing`'s two and eight more. Every read lands in `reads`. The history
 * stub answers `productHistory`, the price read falls through to the shell's own answer, and the
 * orders read is stubbed by the case that needs sale marks. One width is enough: none of this is
 * placement. */
test.describe('#/pricing card reads', () => {
  let reads: { history: string[]; facts: string[]; orders: number }
  const readsOf = (list: string[], sku: string) => list.filter((one) => one === sku).length
  const skuOfRead = (url: string) =>
    new URL(url).searchParams.get('sku') ?? /\/products\/([^/]+)\/history$/.exec(new URL(url).pathname)?.[1] ?? ''

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(ON)
    reads = { history: [], facts: [], orders: 0 }
    await setViewport(page, SIZES[0])
    await seedPopulatedPricing(page, 8)
    await page.route(HISTORY, (route) => {
      reads.history.push(skuOfRead(route.request().url()))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(productHistory()) })
    })
    await page.route(/\/pipeline\/price-facts/, (route) => {
      reads.facts.push(skuOfRead(route.request().url()))
      return route.fallback()
    })
    await page.goto(PRICING)
    await expect(page.locator('.pricing-row')).toHaveCount(10)
    await settleMotion(page)
  })

  /* A card's reads are done: its history is drawn and its price read has gone out. A condition, not a pause. */
  const answered = async (page: Page, sku: string) => {
    await cardLoaded(page)
    await expect.poll(() => readsOf(reads.facts, sku), `the price read for ${sku} went out`).toBeGreaterThanOrEqual(1)
    await afterPaint(page)
  }

  test('a quick walk down ten rows sends one history read and one price read, for the row where focus rests', async ({ page }) => {
    await listPrice(page, 0).focus()
    for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown')
    await expect(listPrice(page, 9)).toBeFocused()
    const rest = await skuOfRow(page, 9)

    await answered(page, rest)
    expect(reads.history, 'one history read, for the row where focus rests').toEqual([rest])
    expect(reads.facts, 'one price read, for the row where focus rests').toEqual([rest])
  })

  test('a row whose card was read once sends no second read when focus comes back to it', async ({ page }) => {
    const skus = { 3: await skuOfRow(page, 3), 4: await skuOfRow(page, 4), 5: await skuOfRow(page, 5) } as const
    for (const i of [3, 4, 3, 5] as const) {
      await listPrice(page, i).click()
      await answered(page, skus[i])
      await page.waitForTimeout(500) // keep: a repeat read has to show itself, and no event says it will not come
    }
    for (const [name, list] of [['history', reads.history], ['price', reads.facts]] as const) {
      expect(readsOf(list, skus[3]), `row 3: one ${name} read over two visits`).toBe(1)
      expect(readsOf(list, skus[4]), `row 4: one ${name} read over one visit`).toBe(1)
      expect(readsOf(list, skus[5]), `row 5: one ${name} read over one visit`).toBe(1)
    }
  })

  test('a failed sales read is tried again on the next open, and the second open draws the sale marks', async ({ page }) => {
    const sku = await skuOfRow(page, 0)
    const sale = order({ placed_at: '2026-08-27T12:00:00+00:00', lines: [{ ...line().line, sku, unit_price: '1.40' }] })
    let failing = true
    await page.route(/\/orders$/, (route) => {
      reads.orders++
      return failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadOf([sale], [])) })
    })

    await listPrice(page, 0).click()
    await expect.poll(() => reads.orders, 'the first open asked for the sales').toBeGreaterThanOrEqual(1)
    await answered(page, sku)
    await expect(card(page).locator('.producthistory-fill-mark'), 'the failed read leaves the chart without sale marks').toHaveCount(0)

    /* Focus leaves the list and the card closes; the price field taking focus again is a new open, and the server answers now. */
    await page.getByRole('searchbox', { name: 'Search This List' }).focus()
    await expect(card(page)).toHaveCount(0)
    const failed = reads.orders
    failing = false
    await listPrice(page, 0).click()
    await expect(card(page)).toHaveAttribute('data-mode', 'focus')

    await expect.poll(() => reads.orders, 'the second open asked for the sales again').toBeGreaterThan(failed)
    await expect(card(page).locator('.producthistory-fill-mark').first(), 'the second open draws the sale mark').toBeAttached()
  })

  test('Esc in a price field closes the card and leaves focus in that field (spec 9c)', async ({ page }) => {
    await listPrice(page, 1).click()
    await expect(card(page)).toHaveAttribute('data-mode', 'focus')
    await expect(listPrice(page, 1)).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(listPrice(page, 1), 'Esc leaves focus in the price field').toBeFocused()
  })

  /* THE TITLE NAMES THE ROW WHOSE PRICE FIELD HAS FOCUS. The block's history stub above answers `productHistory()`
   * for every SKU, so its title reads "Volcanion" over any row: the stub, not the card. This stub answers each SKU
   * with the name of the row that SKU belongs to, which is what the server does, so a title that names another row
   * is the card's. While the next row reads, the title is the quiet "Price history" and never the row left behind. */
  test("the card's title names the row whose price field has focus, and never the row focus left", async ({ page }) => {
    const names = new Map<string, string>()
    for (const i of [0, 1, 2]) names.set(await skuOfRow(page, i), (await listRow(page, i).locator('a.pricing-name').innerText()).trim())
    await page.route(HISTORY, (route) => {
      const sku = skuOfRead(route.request().url())
      reads.history.push(sku)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...productHistory(), sku, name: names.get(sku) }) })
    })
    const title = card(page).locator('.hfloat-name')

    await listPrice(page, 0).click()
    await cardLoaded(page)
    const [first, second] = [await skuOfRow(page, 0), await skuOfRow(page, 1)]
    await expect(title, 'row 0 has focus, so the card names row 0').toHaveText(names.get(first)!)
    await expect(card(page)).toHaveAttribute('aria-label', `Price history for ${names.get(first)}`)

    await page.keyboard.press('ArrowDown')
    await expect(listPrice(page, 1)).toBeFocused()
    expect(await title.textContent(), 'row 1 has focus, so the card does not name row 0 while row 1 reads').not.toBe(names.get(first))
    await cardLoaded(page)
    await expect(title, 'row 1 has focus, so the card names row 1').toHaveText(names.get(second)!)
    await expect(card(page)).toHaveAttribute('aria-label', `Price history for ${names.get(second)}`)
  })

  /* A SEND ENDS EVERY READ BEFORE IT (`server.ts:request`: a write bumps `writeGen`, clears the shared reads, and a read
   * is kept only when no write came while it ran). The card's own kept reads are no exception: what a card read before
   * the owner's price went out is the old store, so the next open reads again and draws the new one.
   *
   * X is a live listing whose kept suggestion rides the send alone (`runs: []`, a ticked price). Its history answers
   * step line A until the send lands and step line B after it (B has one more step, so its `d` has a `V` run). The
   * price read answers one Lowest before the send and another after it. Both stubs answer with what they held WHEN
   * THE READ ARRIVED, so a read held open across the send still carries the old store. The case reloads the page
   * over the block's own setup, so the worklist carries X. */
  test.describe('after a send', () => {
    const X = LIVE_SKU
    const listing = liveListing
    let answer: ProductHistoryPayload
    let lowest: string
    let sends: number
    let hold: Promise<void> | null
    const rowX = (page: Page) => page.locator('.pricing-row', { has: page.locator(`a.pricing-name[href*="sku=${X}"]`) })
    const priceX = (page: Page) => rowX(page).getByRole('textbox', { name: /^Price for / })
    const stepsOf = async (page: Page) => ((await card(page).locator('[data-float="asking"]').getAttribute('d')) ?? '').match(/V/g)?.length ?? 0
    const lowestOf = (page: Page) => card(page).locator('.hfloat-facts div', { has: page.locator('dt', { hasText: /^Lowest$/ }) }).locator('dd')

    test.beforeEach(async ({ page }) => {
      answer = payloadWithAsking()
      lowest = '1.11'
      sends = 0
      hold = null
      await seedPopulatedPricing(page, 8, () => [sends === 0 ? listing() : listing({ asking: '4.01', group: 'at_rule', source: 'Live', reason: '' })])
      await page.route(HISTORY, async (route) => {
        const body = JSON.stringify(answer)
        reads.history.push(skuOfRead(route.request().url()))
        await hold
        await route.fulfill({ status: 200, contentType: 'application/json', body })
      })
      await page.route(/\/pipeline\/price-facts/, (route) => {
        reads.facts.push(skuOfRead(route.request().url()))
        const prices = { market: '1.31', low: lowest, low_with_shipping: null, direct_low: null }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: X, name: null, at: null, through: null, prices, shelf: null, days: [], facts: null }) })
      })
      await page.route(/\/pipeline\/send$/, (route) => {
        sends++
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ send: sendSummary({ copies: 0, prices: 1 }), console: '' }) })
      })
      await page.reload()
      await expect(page.locator('.pricing-row')).toHaveCount(11)
      await settleMotion(page)
    })

    /* The screen's own send: X's suggestion starts ticked, the press sends it alone, and the worklist is read again with X still on it. */
    const sendTheNewPrice = async (page: Page) => {
      await expect(rowX(page).getByRole('checkbox', { name: /^Send the new price for / })).toBeChecked()
      await page.getByRole('button', { name: /^Send .* to TCGplayer$/i }).click()
      await expect.poll(() => sends, 'the send went out').toBe(1)
      await expect(page.getByText('Market up 18% since listed.'), 'the worklist was read again, and X is on it at the sent price').toHaveCount(0)
      await expect(rowX(page)).toHaveCount(1)
    }

    /* THE OPEN AFTER THE SEND: focus comes back to X's price field, the card reads again and draws what the store holds now. */
    const reopenedAfterSend = async (page: Page) => {
      await priceX(page).click()
      await expect(card(page)).toHaveAttribute('data-mode', 'focus')
      await cardLoaded(page)
      await afterPaint(page)
      expect(readsOf(reads.history, X), 'the open after the send read the history again').toBe(2)
      expect(await stepsOf(page), 'the card draws the line the store holds now (B, one step), not the one read before the send (A, none)').toBe(1)
    }

    test('the open after a send reads the history and the prices again, and draws what they now say', async ({ page }) => {
      await priceX(page).click()
      await answered(page, X)
      expect(await stepsOf(page), 'before the send the card draws line A').toBe(0)
      await expect(lowestOf(page)).toHaveText('$1.11')

      await sendTheNewPrice(page)
      answer = payloadAfterSend()
      lowest = '2.22'
      await reopenedAfterSend(page)
      expect(readsOf(reads.facts, X), 'the open after the send read the prices again').toBe(2)
      await expect(lowestOf(page), 'the card draws the Lowest the store holds now').toHaveText('$2.22')
    })

    test('a history read begun before a send and landing after it is not served to the next open', async ({ page }) => {
      let release!: () => void
      hold = new Promise<void>((done) => (release = done))
      await priceX(page).click()
      await expect.poll(() => readsOf(reads.history, X), 'the first history read is out and held').toBe(1)

      await sendTheNewPrice(page)
      answer = payloadAfterSend()
      hold = null
      release()
      await afterPaint(page)
      await reopenedAfterSend(page)
    })
  })
})

/* The card's Market figure and its chart, over dates the cases state. The clock is pinned, so the
 * 90 days never depend on the day the run happens. */

/** A quarter range of one point each given day, market rising by one from $10, with a wide spread. */
function quarterOf(days: readonly string[]): ProductHistoryPayload {
  const points = days.map((at, i) => ({ at, market: `${10 + i}.00`, quantity: 1, low: '1.00', high: '30.00' }))
  return {
    ...productHistory(),
    history_begins: days[0]!,
    ranges: [{ range: 'quarter', width_days: 3, buckets: days.length, from: days[0]!, to: days[days.length - 1]!, latest_market: points[points.length - 1]!.market, points }],
  }
}

type MarketFrom = { at: string; source: 'archive' | 'live' } | null

/* One `price-facts` answer. */
const factsBody = (readingAt: string | null, marketNow: string | null, from: MarketFrom, through: string | null = null, live: string | null = null, asking: string | null = null) =>
  JSON.stringify({
    sku: 'GALLERY-1', name: 'Gardevoir ex', at: readingAt === null ? null : Date.parse(readingAt) / 1000, through,
    prices: readingAt === null ? null : { market: '2.72', low: '2.50', low_with_shipping: '3.00', direct_low: null },
    market_now: marketNow, market_now_at: from === null ? null : Date.parse(from.at) / 1000, market_now_source: from?.source ?? null,
    /* `live_price` is the price the card may call live. `shelf.asking` is the Pricing row's figure, which the
       join can leave old, and a card on no run has no `shelf` at all. */
    live_price: live,
    shelf: asking === null ? null : { on_hand: 1, can_be_sent: 0, listed_now: '1', asking }, days: [], facts: {},
  })

/** `rowAt` puts the card's row that far from the top before it opens, so the card has room above whatever font
 *  draws it. `marketNow` is the server's pick of the reading or the archive (`price-facts` `market_now`), and
 *  `from` dates it. With no `readingAt` the card has no saved reading. `fails` answers the price read
 *  with a 503. `whileHeld` runs with the history drawn and the price read still out. */
async function openOver(page: Page, history: ProductHistoryPayload, readingAt: string | null, marketNow: string | null = null, from: { at: string; source: 'archive' | 'live' } | null = null, { fails = false, whileHeld, size = SIZES[0], on = ON, live = null, asking = null, rowAt }: { fails?: boolean; whileHeld?: () => Promise<void>; size?: (typeof SIZES)[number]; on?: Date; live?: string | null; asking?: string | null; rowAt?: number } = {}) {
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  if (whileHeld === undefined) release()
  await page.clock.setFixedTime(on)
  await setViewport(page, size)
  await page.route(HISTORY, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(history) }))
  await page.route(/\/pipeline\/price-facts/, async (route) => {
    await held
    if (fails) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_busy', message: 'The server is busy.' } }) })
    return route.fulfill({
      contentType: 'application/json',
      body: factsBody(readingAt, marketNow, from, null, live, asking),
    })
  })
  await page.goto(GALLERY)
  if (rowAt !== undefined) await placeRow(page, rowAt)
  await openByFocus(page)
  if (whileHeld !== undefined) {
    await expect(card(page)).toHaveAttribute('data-state', 'ready')
    await whileHeld()
    release()
  }
  await cardLoaded(page)
}

const marketFact = (page: Page) => card(page).locator('.hfloat-facts div', { hasText: /^Market/ }).locator('dd')
/* The line under the Market figure. */
const marketDayOf = (page: Page) => marketFact(page).locator('.hfloat-day')

/* The figure beside the asking line, and the date written at the chart's right edge. */
const askingFigure = (page: Page) => card(page).locator('text.producthistory-tick-end:not(.producthistory-tick-suggest)')
const rightDateOf = (page: Page) => card(page).locator('text.producthistory-tick:not(.producthistory-tick-price):not(.producthistory-tick-end)').last()
/* The asking line's last height: its last V, or its M where it has one posting. */
async function lastAskingHeight(chart: Locator): Promise<number> {
  const d = (await chart.locator('[data-float="asking"]').getAttribute('d')) ?? ''
  return Number([...d.matchAll(/(?:V|^M\S+ )([\d.]+)/g)].pop()?.[1])
}

/* The sheet's sales read: no copy sold. */
const answerRealized = (page: Page) =>
  page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ sku: '0', configured: false }) }))

/** The product sheet of the same card, read over the same stubs as the history card. */
async function openSheet(page: Page): Promise<Locator> {
  await answerRealized(page)
  await page.route(/\/orders$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(payloadOf([], [])) }))
  await page.route(/\/search\?/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ query: '', groups: [] }) }))
  await page.goto('/#/product?sku=GALLERY-1')
  const sheet = page.locator('main.producthistory')
  await expect(sheet.locator('.pricefacts-section[aria-labelledby="pricefacts-now"]')).toBeVisible()
  await expect(sheet.locator('.pricefacts[aria-busy]'), 'the sheet has its answer').toHaveCount(0)
  return sheet
}

/* The Sales section has a line of the same class, so this is the one under Prices Now. */
const whenOf = (sheet: Locator) => sheet.locator('.pricefacts-section[aria-labelledby="pricefacts-now"] .pricefacts-when')

const sheetPrice = (sheet: Locator, label: string) =>
  sheet.locator('.pricefacts-cell', { has: sheet.page().locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')

test('the history card and the product sheet show the reading as Market when it is newer than the archive', async ({ page }) => {
  await openOver(page, quarterOf(['2026-08-26', '2026-08-29']), '2026-09-04T12:00:00Z', '2.72', { at: '2026-09-04T12:00:00Z', source: 'live' })
  await expect(marketFact(page)).toContainText('$2.72')
  await expect(marketDayOf(page), 'the reading\'s own figure has its read day under it').toHaveText('Sep 4, 2026')
  const sheet = await openSheet(page)
  await expect(sheetPrice(sheet, 'Market')).toHaveText('$2.72')
  await expect(whenOf(sheet), 'one read dates all four prices').toContainText(/^Read /)
})

test('the history card and the product sheet show the archive as Market when it is newer than the reading', async ({ page }) => {
  // The history ends at $12.00 and the reading is $2.72, so only `market_now` can say $11.00.
  await openOver(page, quarterOf(['2026-08-26', '2026-08-29', '2026-09-01']), '2026-08-01T12:00:00Z', '11.00', { at: '2026-09-01T00:00:00Z', source: 'archive' })
  await expect(marketFact(page)).toContainText('$11.00')
  await expect(marketDayOf(page), 'the archive Market has its day under it').toHaveText('Sep 1, 2026')
  const sheet = await openSheet(page)
  await expect(sheetPrice(sheet, 'Market'), 'the sheet and the history card say one Market').toHaveText('$11.00')
  await expect(whenOf(sheet), 'the Market carries its own day').toContainText('Market from Sep 1, 2026. Other prices read ')
})

test('the product sheet shows the archive Market, dated, for a card with no saved reading', async ({ page }) => {
  await openOver(page, quarterOf(['2026-08-26', '2026-08-29', '2026-09-01']), null, '11.00', { at: '2026-09-01T00:00:00Z', source: 'archive' })
  const sheet = await openSheet(page)
  await expect(whenOf(sheet)).toHaveText('Market from Sep 1, 2026. No other price has been read.')
  await expect(sheetPrice(sheet, 'Market')).toHaveText('$11.00')
  for (const label of ['Lowest', 'Lowest with Shipping', 'Direct Low']) await expect(sheetPrice(sheet, label)).toHaveText('—')
})

/* A Market that is not the saved reading's own, by where it came from. The history's figure is dated by
 * its own point, by the last day that bucket covers: the May points are older than every point the chart draws. */
for (const c of [
  { how: 'a live figure that differs from the saved reading', days: ['2026-08-26', '2026-08-29'], marketNow: '2.90', from: { at: '2026-09-04T12:00:00Z', source: 'live' }, fails: false, market: '$2.90', day: 'Sep 4, 2026' },
  { how: 'the history figure, when the server sends no Market', days: ['2026-05-01', '2026-05-20'], marketNow: null, from: null, fails: false, market: '$11.00', day: 'May 22, 2026' },
  { how: 'the history figure, when the price read fails', days: ['2026-08-26', '2026-08-29'], marketNow: null, from: null, fails: true, market: '$11.00', day: 'Aug 31, 2026' },
  { how: 'the history figure by today at the latest, when its bucket runs past today', days: ['2026-08-26', '2026-09-04'], marketNow: null, from: null, fails: true, market: '$11.00', day: 'Sep 5, 2026' },
] as const) {
  test(`the history card dates ${c.how}`, async ({ page }) => {
    await openOver(page, quarterOf(c.days), '2026-08-01T12:00:00Z', c.marketNow, c.from, { fails: c.fails })
    await expect(marketFact(page)).toContainText(c.market)
    await expect(marketDayOf(page)).toHaveText(c.day)
  })
}

/* Below 1100px the four prices sit two by two, so Market's day line is what holds the card's height. */
for (const size of [SIZES[0], SIZES[2]]) {
  test(`the history card keeps its height and its prices stay put when a dated Market lands, at ${size.width}`, async ({ page }) => {
    /* The card's height, and how far down it the Market label sits. */
    const held = async () => {
      const box = await boxOf(card(page))
      return { height: box.height, label: (await boxOf(card(page).locator('.hfloat-facts dt').first())).y - box.y }
    }
    let before = { height: 0, label: 0 }
    await openOver(page, quarterOf(['2026-08-26', '2026-08-29']), '2026-08-01T12:00:00Z', '11.00', { at: '2026-09-01T00:00:00Z', source: 'archive' }, {
      size,
      whileHeld: async () => {
        await expect(card(page).locator('.producthistory-chart')).toHaveCount(1)
        await settleMotion(page)
        await expect(marketFact(page), 'the price read is still out').not.toContainText('$')
        before = await held()
      },
    })
    await expect(marketFact(page)).toContainText('$11.00')
    await afterPaint(page)
    expect(await held(), 'the card or its prices moved when the facts landed').toEqual(before)
    /* Two by two, the next row's label is under the day. */
    if (size.width < 1100) {
      await expect(marketDayOf(page)).toHaveText('Sep 1, 2026')
      const price = await boxOf(marketFact(page).locator('.bn-money'))
      const day = await boxOf(marketDayOf(page))
      const next = await boxOf(card(page).locator('.hfloat-facts dt', { hasText: 'Lowest, shipped' }))
      const toPrice = day.y - (price.y + price.height)
      const toNext = next.y - (day.y + day.height)
      expect(toPrice, `the day is ${toPrice}px from its price and ${toNext}px from the next row's label`).toBeLessThan(toNext)
    }
  })
}

test('the product sheet\'s price grid stays put when a long dated Market sentence lands', async ({ page }) => {
  /* The 420px sheet a card's name opens, where the sentence wraps. The product page is too wide for that. */
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.clock.setFixedTime(ON)
  await setViewport(page, SIZES[0])
  await seedPopulatedPricing(page)
  await answerRealized(page)
  await page.route(HISTORY, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(productHistory()) }))
  await page.route(/\/pipeline\/price-facts/, async (route) => {
    await held
    await route.fulfill({ contentType: 'application/json', body: factsBody('2026-09-05T17:20:00Z', '2.90', { at: '2026-08-30T12:00:00Z', source: 'live' }, '2026-09-04') })
  })
  await page.goto(PRICING)
  await page.locator('.pricing-row a.pricing-name').first().click()
  const now = page.locator('.bn-sheet .pricefacts-section[aria-labelledby="pricefacts-now"]')
  const gridDrop = async () => (await boxOf(now.locator('.pricefacts-grid'))).y - (await boxOf(now.locator('h3'))).y
  await expect(page.locator('.bn-sheet .pricefacts[aria-busy]'), 'the sheet\'s price read is still out').toHaveCount(1)
  await settleMotion(page)
  const before = await gridDrop()
  release()
  const when = now.locator('.pricefacts-when')
  await expect(when).toHaveText(/^Market from Aug 30, 2026\. Other prices read 40 minutes ago, /)
  const lines = await when.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
  })
  expect(lines, 'the sentence wraps, so the case reaches the second line').toBe(2)
  expect(await gridDrop(), 'the price grid moved when the sentence landed').toBeCloseTo(before, 0)

  /* "Sales through" is one short line, so no line is held empty under it. */
  const sales = page.locator('.bn-sheet .pricefacts-section[aria-labelledby="pricefacts-sales"]')
  await expect(sales.locator('.pricefacts-when')).toHaveText('Sales through Sep 4, 2026')
  const under = await sales.locator('.pricefacts-when').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return {
      gap: el.nextElementSibling!.getBoundingClientRect().top - range.getBoundingClientRect().bottom,
      line: parseFloat(getComputedStyle(el).lineHeight),
    }
  })
  expect(under.gap, 'a blank line stands between "Sales through" and the sales under it').toBeLessThan(under.line)
})

test('"Last 90 days" draws nothing older than 90 days', async ({ page }) => {
  await openOver(page, quarterOf(['2026-05-01', '2026-05-20', '2026-07-01', '2026-08-01', '2026-09-01']), '2026-09-04T12:00:00Z')
  await expect(card(page).locator('.producthistory-spread'), 'the two May buckets are outside the span').toHaveCount(3)
  await expect(card(page).locator('.producthistory-chart')).not.toContainText('May')
})

/* A range longer than 90 days is cut to 90, so it may never be headed with its own window. */
for (const own of ['semiannual', 'annual'] as const) {
  test(`a ${own} range cut to 90 days is never headed with the longer window`, async ({ page }) => {
    const history = quarterOf(['2026-03-01', '2026-06-10', '2026-07-20', '2026-09-01'])
    history.ranges = [{ ...history.ranges[0]!, range: own, width_days: 7 }]
    await openOver(page, history, '2026-09-04T12:00:00Z')
    await expect(card(page).locator('.producthistory-spread'), 'the March bucket is cut').toHaveCount(3)
    await expect(card(page).locator('.hfloat-h')).toHaveText('Last 90 days')
  })
}

/* An ended history is named to the last day its last bucket covers, which the chart's right edge names too. The
 * gallery card holds a sale of Aug 27, so the ended histories run past it and are read two months later. */
const LATER = new Date('2026-11-01T18:00:00Z')
for (const [what, days, never, says, on, repriced] of [
  ['that begins ten days ago', ['2026-08-26', '2026-08-29', '2026-09-01'], /90/, /\w/, ON, null],
  ['that ended two months ago', ['2026-08-10', '2026-08-20', '2026-08-30'], /\blast\b/i, 'Aug 10 to Sep 1, 2026', LATER, null],
  ['that ended before the newest sale', ['2026-08-05', '2026-08-12', '2026-08-19'], /\blast\b/i, 'Aug 5 to Aug 27, 2026', LATER, null],
  ['that ended and was priced again since', ['2026-08-10', '2026-08-20', '2026-08-30'], /\blast\b/i, 'Aug 10 to Oct 7, 2026', LATER, { day: '2026-10-07', price: '19.00', right: 'Oct 7, 2026' }],
] as const) {
  test(`the heading names the drawn span of a history ${what}`, async ({ page }) => {
    const asking = repriced === null ? {} : { asking_postings: [askingAt(days[0], '14.00'), askingAt(repriced.day, repriced.price)] }
    await openOver(page, { ...quarterOf(days), ...asking }, '2026-09-04T12:00:00Z', null, null, { on })
    await expect(card(page).locator('.producthistory-spread'), 'every point is drawn').toHaveCount(days.length)
    await expect(card(page).locator('.hfloat-h'), "the heading does not end on the day the chart's right edge names").toContainText(says)
    await expect(card(page).locator('.hfloat-h'), 'the heading names a span that is not the one drawn').not.toContainText(never)
    if (repriced === null) return
    await expect(askingFigure(page), 'the end figure is not the price posted after the last bucket').toHaveText(`$${repriced.price}`)
    await expect(rightDateOf(page), "the chart's right edge does not name the posting's day").toHaveText(repriced.right)
    const chart = card(page).locator('.producthistory-chart')
    const y = await priceScale(chart)
    expect(Math.abs((await lastAskingHeight(chart)) - y(Number(repriced.price))), 'the asking line does not reach the new price').toBeLessThanOrEqual(1)
  })
}

/* The card draws the 3-day range, whose last bucket is Aug 29 to 31. A daily range ends on Aug 30, so no date over
 * the chart, at its edge or under Market is later than that. */
test('a finer range that ends inside the drawn coarse bucket ends the heading, the right edge and the Market day', async ({ page }) => {
  const history = quarterOf(['2026-08-26', '2026-08-29'])
  const points = ['2026-08-29', '2026-08-30'].map((at) => ({ at, market: '11.00', quantity: 1, low: '1.00', high: '30.00' }))
  history.ranges.push({ range: 'month', width_days: 1, buckets: points.length, from: points[0]!.at, to: points[1]!.at, latest_market: '11.00', points })
  await openOver(page, history, '2026-09-04T12:00:00Z', null, null, { on: LATER })
  await expect(card(page).locator('.producthistory-spread'), 'the card draws the 3-day range, not the daily one').toHaveCount(2)
  await expect.soft(card(page).locator('.hfloat-h'), 'the heading ends past the newest day of the history').toContainText('Aug 26 to Aug 30, 2026')
  await expect.soft(rightDateOf(page), "the chart's right edge is dated past the newest day of the history").toHaveText('Aug 30, 2026')
  await expect.soft(marketDayOf(page), 'Market is dated past the newest day of the history').toHaveText('Aug 30, 2026')
})

/* With no begin day stated, the history begins at the first day drawn. */
test('a history with no begin day is headed from its first drawn day, not as 90 days', async ({ page }) => {
  const history = { ...quarterOf(['2026-11-01', '2026-11-20', '2026-12-18']), history_begins: null }
  await openOver(page, history, '2026-12-24T12:00:00Z', null, null, { on: new Date('2026-12-25T18:00:00Z') })
  await expect(card(page).locator('.producthistory-spread'), 'every point is drawn').toHaveCount(3)
  await expect(card(page).locator('.hfloat-h'), 'the heading does not count from Nov 1').toHaveText('Last 54 days')
})

test('a saved reading older than the chart is dated, or gives way to the newer figure', async ({ page }) => {
  await openOver(page, quarterOf(['2026-08-26', '2026-08-29']), '2026-08-01T12:00:00Z', '2.72', { at: '2026-08-01T12:00:00Z', source: 'live' })
  await expect(marketFact(page), 'Market is an old figure with no day, and the chart ends on another').toContainText(/Aug 1, 2026|\$11\.00/)
})

/* The window starts on Jun 7. A bucket that ends before it is named by its last day. One that runs into it is
 * named by its first, so a card that says it has nothing in 90 days gives no day inside them. */
for (const c of [
  { what: 'the last day of its bucket', last: '2026-05-20', day: 'May 22, 2026' },
  { what: 'no day inside those 90 days', last: '2026-06-05', day: 'Jun 5, 2026' },
]) {
  test(`a history whose last price is older than 90 days keeps the asking line, and gives ${c.what}`, async ({ page }) => {
    await openOver(page, { ...quarterOf(['2026-04-01', c.last]), asking_postings: payloadWithAsking().asking_postings }, '2026-09-04T12:00:00Z')
    await expect(card(page).locator('.hfloat-legend'), 'the legend names his asking line').toContainText('Price you set')
    await expect(card(page).locator('[data-float="asking"]'), 'the asking line the legend names is not drawn').toHaveCount(1)
    const words = card(page).locator('.hfloat-chart .hfloat-none')
    await expect(words, 'the card does not say its window holds no price').toContainText('No price history in the last 90 days.')
    await expect(words, 'the card does not give the day of the newest price').toContainText(`The newest price in the history is from ${c.day}.`)
    await expect(marketDayOf(page), 'Market is dated another day than the words give').toHaveText(c.day)
  })
}

/** How many lines these boxes draw on: a box that starts under every box before it starts a new one. */
const linesOf = (boxes: Locator) =>
  boxes.evaluateAll((els) => {
    let lines = 0
    let bottom = -Infinity
    for (const box of els.map((el) => el.getBoundingClientRect()).sort((a, b) => a.top - b.top)) {
      if (box.top >= bottom) lines += 1
      bottom = Math.max(bottom, box.bottom)
    }
    return lines
  })

/* The line draws every price he set, which need not be the price that is live. */
for (const c of [
  { what: 'names the live price beside it when the two differ', live: '2.00', asking: '14.00', says: /Price you set, live \$2\.00/ },
  { what: 'names no second price when the live one is the same', live: '16.50', asking: '14.00', says: null },
  { what: 'names the live price of a card on no run', live: '2.00', asking: null, says: /Price you set, live \$2\.00/ },
  { what: 'names no live price where no read can say one', live: null, asking: '14.00', says: null },
]) {
  test(`the card calls its asking line the price you set, and ${c.what}`, async ({ page }) => {
    const history = { ...quarterOf(['2026-08-26', '2026-08-29']), asking_postings: [askingAt('2026-08-20', '14.00'), askingAt('2026-08-28', '16.50')] }
    /* With the price read still out no live price is named, and the card stands above its row. */
    let unnamed = 0
    const whileHeld = async () => {
      await expect(card(page), 'the card does not open above its row').toHaveAttribute('data-placement', 'above')
      unnamed = (await boxOf(card(page))).height
    }
    /* Row 1 low in the window: the card stands above it with either font, so a second legend line grows toward the row. */
    await openOver(page, history, '2026-09-04T12:00:00Z', null, null, { rowAt: 700, live: c.live, asking: c.asking, ...(c.says === null ? {} : { whileHeld }) })
    await expect(askingFigure(page), 'the line no longer ends on the last price he set').toHaveText('$16.50')
    const legend = card(page).locator('.hfloat-legend')
    await expect(legend, 'the legend does not call the line the price he set').toContainText('Price you set')
    await expect(legend, 'the legend still calls a price that may not be live "Your price"').not.toContainText('Your price')
    if (c.says === null) {
      await expect(legend, 'the legend names a second price where it has none to name').not.toContainText(/live \$/i)
      /* At 1440, the size `openOver` draws: no room is held for a price that is not named. */
      expect(await linesOf(legend.locator(':scope > span')), 'the legend wraps with no live price to name').toBe(1)
      /* The Mac draws these words narrower than CI does, so the room it leaves is what keeps the line whole there. */
      if (process.platform === 'darwin') {
        const room = await legend.evaluate((el) => el.getBoundingClientRect().right - Math.max(...[...el.querySelectorAll(':scope > span')].map((s) => s.getBoundingClientRect().right)))
        expect(room, 'the legend items end too near its edge for the wider fonts of another machine').toBeGreaterThanOrEqual(40)
      }
    } else {
      await expect.soft(legend, 'the card tells another price than the live one without a word, or with no space before it').toContainText(c.says)
      expect((await boxOf(card(page))).height, 'the named live price brings no second line, so nothing here moves the card').toBeGreaterThan(unnamed)
      await expect.poll(async () => meets(await boxOf(card(page)), await boxOf(row(page, 1))), { message: 'the card grew over its row' }).toBe(false)
    }
  })
}

test('a card whose month holds no price draws the range that has one, and never says there is none', async ({ page }) => {
  /* A live read: month and annual, no quarter and no stated width. */
  const at = (day: string, market: string | null) =>
    market === null ? { at: day, market: null, quantity: 0, low: null, high: null } : { at: day, market, quantity: 1, low: '1.00', high: '30.00' }
  const range = (name: string, points: ReturnType<typeof at>[], latest: string | null) =>
    ({ range: name, width_days: null, buckets: points.length, from: points[0]!.at, to: points[points.length - 1]!.at, latest_market: latest, points })
  const history: ProductHistoryPayload = {
    ...productHistory(),
    source: 'live',
    history_begins: '2026-06-20',
    ranges: [
      range('month', [at('2026-08-30', null), at('2026-08-31', null), at('2026-09-01', null)], null),
      range('annual', [at('2026-06-20', '10.00'), at('2026-06-27', '11.00')], '11.00'),
    ],
  }
  await openOver(page, history, '2026-09-04T12:00:00Z')
  await expect(card(page).locator('.producthistory-spread'), 'the range with prices is not drawn').toHaveCount(2)
  await expect(card(page), 'the card says there is no price history, and there is').not.toContainText('No price history')
})

/* A window too short for the card caps the chart. Its price labels stay apart, or the card says why it drew none. */
for (const width of [1440, 820]) {
  test(`at ${width} wide a short window draws a chart that can be read, or says why it is gone`, async ({ page }) => {
    await page.clock.setFixedTime(ON)
    await page.route(HISTORY, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }))
    await setViewport(page, { width, height: 900 })
    await page.goto(GALLERY)
    await expect(page.locator('[data-kit-section="history-float"]')).toBeVisible()
    const unread: string[] = []
    let capped = 0
    for (let height = 760; height >= 420; height -= 20) {
      await setViewport(page, { width, height })
      await placeRow(page, Math.round(height / 2) - 20)
      await openByFocus(page)
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      await afterPaint(page)
      const seen = await card(page).evaluate((el) => {
        const chart = el.querySelector<HTMLElement>('.hfloat-chart')
        const shown = chart !== null && chart.offsetHeight > 0
        const ticks = [...el.querySelectorAll('.producthistory-tick-price')].map((t) => t.getBoundingClientRect()).sort((a, b) => a.top - b.top)
        return {
          capped: (el as HTMLElement).style.maxHeight !== '',
          shown,
          overlap: shown && ticks.some((t, i) => i > 0 && t.top < ticks[i - 1]!.bottom - 1),
          words: (el as HTMLElement).innerText,
        }
      })
      if (seen.capped) capped += 1
      if (seen.overlap) unread.push(`${height}: the price labels print over each other`)
      if (!seen.shown && !(/chart/i.test(seen.words) && /window|screen|room|space|taller|short|fit/i.test(seen.words))) {
        unread.push(`${height}: the chart is gone and nothing says why`)
      }
      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await priceOf(page, 1).blur()
    }
    expect(capped, 'no window in the sweep capped the card').toBeGreaterThan(0)
    expect(unread, unread.join('; ')).toEqual([])
  })
}

test('the card draws the market line on the scale of its price axis', async ({ page }) => {
  await openOver(page, quarterOf(['2026-08-26', '2026-08-29']), '2026-09-04T12:00:00Z')
  const chart = card(page).locator('.producthistory-chart')
  const y = await priceScale(chart)
  const drawn = await marketVertices(chart)
  expect(drawn).toHaveLength(2)
  expect(Math.abs(drawn[0]!.y - y(10)), 'the $10 point sits at $10 on the axis').toBeLessThanOrEqual(1)
  expect(Math.abs(drawn[1]!.y - y(11)), 'the $11 point sits at $11 on the axis').toBeLessThanOrEqual(1)
})

test('an asking price replaced before the chart does not stretch the price axis', async ({ page }) => {
  const posting = (at: string, price: string): AskingPosting => ({ at: Date.parse(at) / 1000, price, source: 'emit', replaced: null })
  /* The $500 price was replaced before the first bucket, so the step never draws it. */
  const asking = [posting('2026-05-01T12:00:00Z', '500.00'), posting('2026-06-01T12:00:00Z', '14.00')]
  await openOver(page, { ...quarterOf(['2026-08-26', '2026-08-29']), asking_postings: asking }, '2026-09-04T12:00:00Z')
  await expect(card(page).locator('[data-float="asking"]'), 'the price in force is drawn').toHaveCount(1)
  await expect(card(page).locator('.producthistory-tick-price').last(), 'the price axis reaches a price nothing draws').toHaveText('$30.00')
})

/* ---- `#/pricing`: WHAT THE CARD SAYS ABOUT ITS RANGE AND ITS FAILED READS ----
 *
 * On `#/pricing`, so the card's reads are the mocked ones whatever the gallery specimen draws. */
/* THE MESSAGES KEEP OFF THE CARD TOO. A refusal stays until dismissed, so it must not stand on Full History. */
test('standing refusals leave Full History of the history card reachable', async ({ page }) => {
  await page.clock.setFixedTime(ON)
  /* A window where row 3's card stands where three refusals do. */
  await setViewport(page, { width: 1440, height: 900 })
  await seedPopulatedPricing(page, 8)
  await page.route(HISTORY, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }))
  await page.goto(PRICING)
  await listPrice(page, 3).click()
  await cardLoaded(page)
  const full = card(page).getByRole('button', { name: 'Full History', exact: true })
  const reached = () =>
    full.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return el.contains(hit) ? 'reached' : `covered by ${hit?.closest('.bn-toast') ? 'a message' : (hit?.className ?? 'nothing')}`
    })
  expect(await reached(), 'control: with no message, Full History is reached').toBe('reached')

  for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
  await afterPaint(page)

  const c = await boxOf(card(page))
  const f = await boxOf(full)
  const stack = await boxOf(page.locator('.bn-toasts'))
  expect(await reached(), `Full History at ${JSON.stringify(f)}, card ${JSON.stringify(c)}, stack ${JSON.stringify(stack)}`).toBe('reached')
})

/* NOR ON THE PRICE FIELD THAT OPENED THE CARD, which he retypes in. A card under its row has that field over it, so the
 * place above the card is the field's. The row is scrolled up until there is no room for the card above it. */
for (const { width, height, top } of [
  { width: 1440, height: 900, top: 380 },
  { width: 820, height: 1180, top: 500 },
]) test(`standing refusals leave the price field of a card under its row clear at ${width}x${height}`, async ({ page }) => {
  await page.clock.setFixedTime(ON)
  await setViewport(page, { width, height })
  await seedPopulatedPricing(page, 16)
  await page.route(HISTORY, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }))
  await page.goto(PRICING)
  await expect(listRow(page, 3)).toBeVisible()
  await settleMotion(page)
  await listRow(page, 3).evaluate((el, t) => window.scrollBy({ top: el.getBoundingClientRect().top - t, behavior: 'instant' }), top)
  await settleMotion(page)
  await listPrice(page, 3).focus()
  await cardLoaded(page)
  await expect(card(page), 'scope: the card is under its row, so the field is over the card').toHaveAttribute('data-placement', 'below')

  const field: Control[] = [['the price field', listPrice(page, 3)]]
  expect(await covered(page, field), 'control: with no message, the field is clear').toEqual([])
  for (const count of [1, 2, 3]) {
    await raiseRefusal(page)
    await afterPaint(page)
    expect.soft(await covered(page, field), `messages cover the price field that opened the card, with ${count} standing`).toEqual([])
  }
})

test.describe('#/pricing card words', () => {
  const refuse = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) }
  const SALES_UNREAD = /sales?[^.]{0,60}(could not|couldn.t|did not|not been)|(could not|couldn.t)[^.]{0,60}sales?/i
  /* What any route answers when every request slot is taken. `price-facts` swallows a store it cannot read, so this is a failure it can send. */
  const busy = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_busy', message: 'The server is busy. Nothing was read or written. Try again in a moment.' } }) }
  const factsOf = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sku: new URL(route.request().url()).searchParams.get('sku'), name: null, at: null, through: null, prices: { market: '1.31', low: null, low_with_shipping: null, direct_low: null }, shelf: null, days: [], facts: {} }),
    })

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(ON)
    await setViewport(page, SIZES[0])
    await seedPopulatedPricing(page)
    await page.route(HISTORY, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(productHistory()) }))
    await page.route(/\/pipeline\/price-facts/, factsOf)
  })

  async function openCard(page: Page): Promise<void> {
    await page.goto(PRICING)
    await expect(page.locator('.pricing-row')).toHaveCount(2)
    await settleMotion(page)
    await listPrice(page, 0).click()
    await expect(card(page)).toHaveAttribute('data-state', 'ready')
    await expect(card(page).locator('.producthistory-chart')).toHaveCount(1)
  }

  test('a month of days is not called 90 days or weeks', async ({ page }) => {
    await openCard(page)
    await expect(card(page).locator('.hfloat-h'), 'one month of days is headed as 90 days').not.toContainText('90')
    await expect(card(page).locator('.hfloat-legend'), 'one-day buckets are called weeks').not.toContainText(/week/i)
  })

  test('a 90-day range of 3-day buckets says 90 days and 3 days, never weeks', async ({ page }) => {
    await page.route(HISTORY, (route) => {
      const payload = productHistory()
      const month = payload.ranges[0]!
      payload.ranges = [{ ...month, range: 'quarter', width_days: 3, from: '2026-06-01', to: '2026-08-29' }]
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) })
    })
    await openCard(page)
    await expect(card(page).locator('.hfloat-h')).toContainText('90')
    await expect(card(page).locator('.hfloat-legend'), '3-day buckets are called weeks').not.toContainText(/week/i)
    await expect(card(page), 'the card does not say how wide a bucket is').toContainText(/\b3[ -]days?/i)
  })

  test('prices that answered empty read "not carried", and nothing says the sales failed', async ({ page }) => {
    await openCard(page)
    await expect(card(page).locator('.hfloat-facts .hfloat-quiet').first()).toHaveText('not carried')
    await expect(card(page)).not.toContainText(SALES_UNREAD)
  })

  test('prices that could not be read are never called "not carried", and Try Again draws them', async ({ page }) => {
    let failing = true
    let asked = 0
    await page.route(/\/pipeline\/price-facts/, (route) => {
      asked += 1
      return failing ? route.fulfill(busy) : factsOf(route)
    })
    await openCard(page)
    await expect.poll(() => asked).toBeGreaterThan(0)
    const facts = card(page).locator('.hfloat-facts')
    /* The history still carries Market, so its figure shows the facts have settled. */
    await expect(facts.locator('.bn-money').first()).toBeVisible()
    await expect(facts, 'a failed read says TCGplayer does not carry the price').not.toContainText('not carried')
    failing = false
    await card(page).getByRole('button', { name: /try again|retry/i }).click()
    await expect(facts.locator('.hfloat-quiet').first(), 'Try Again did not read the prices again').toHaveText('not carried')
  })

  test('prices nobody has read are not called "not carried"', async ({ page }) => {
    let asked = 0
    await page.route(/\/pipeline\/price-facts/, (route) => {
      asked += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: 'x', name: null, at: null, through: null, prices: null, shelf: null, days: [], facts: {} }) })
    })
    await openCard(page)
    await expect.poll(() => asked).toBeGreaterThan(0)
    const facts = card(page).locator('.hfloat-facts')
    await expect(facts.locator('.bn-money').first()).toBeVisible()
    await afterPaint(page)
    await expect(facts, 'no price was read, and the card says TCGplayer does not carry it').not.toContainText('not carried')
  })

  test('sales that could not be read are said so on the card, and Try Again draws the sale marks', async ({ page }) => {
    let failing = true
    let sku = ''
    await page.route(/\/orders$/, (route) => {
      const sale = order({ placed_at: '2026-08-27T12:00:00+00:00', lines: [{ ...line().line, sku, unit_price: '1.40' }] })
      return failing ? route.fulfill(refuse) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadOf([sale], [])) })
    })
    await page.goto(PRICING)
    await expect(page.locator('.pricing-row')).toHaveCount(2)
    sku = await skuOfRow(page, 0)
    await openCard(page)
    await expect(card(page), 'the card draws no sale marks and says nothing').toContainText(SALES_UNREAD)
    failing = false
    await card(page).getByRole('button', { name: /try again|retry/i }).click()
    await expect(card(page).locator('.producthistory-fill-mark').first(), 'Try Again did not read the sales again').toBeAttached()
  })

  for (const [how, fail] of [
    ['that the mirror did not answer', (route: Route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'history_unreachable', message: 'A public price mirror did not answer, so the reading is missing. Nothing is wrong with this card. Try again.' } }) })],
    ['that was dropped', (route: Route) => route.abort()],
    ['answered with no error body', (route: Route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<html>Not Found</html>' })],
  ] as const) {
    test(`a history read ${how} offers Try Again, which draws it`, async ({ page }) => {
      let failing = true
      await page.route(HISTORY, (route) =>
        failing ? fail(route) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(productHistory()) }),
      )
      await page.goto(PRICING)
      await expect(page.locator('.pricing-row')).toHaveCount(2)
      await listPrice(page, 0).click()
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      const retry = card(page).getByRole('button', { name: /try again|retry/i })
      await expect(retry, 'the card says Try again and has nothing to press').toBeVisible()
      await expect(card(page).locator('.hfloat-h'), 'a range heading is drawn with no range, after a failed read').toHaveText('')
      failing = false
      await retry.click()
      await expect(card(page).locator('.producthistory-chart')).toHaveCount(1)
    })
  }

  /* THE FAILED CARD HAS A HELD SIZE, and the sentence of a full disk or a damaged store is long. */
  for (const width of [1024, 1099]) {
    for (const [code, status, message] of [
      ['disk_full', 507, "The Mac's disk is full. Free some space, then check what was saved and try again."],
      ['store_damaged', 500, "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup."],
    ] as const) {
      test(`a history read that failed as ${code} keeps its notice inside the card's own room at ${width}`, async ({ page }) => {
        await setViewport(page, { width, height: 900 })
        await page.route(HISTORY, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }))
        await page.goto(PRICING)
        await expect(page.locator('.pricing-row')).toHaveCount(2)
        await settleMotion(page)
        await listPrice(page, 0).click()
        await expect(card(page)).toHaveAttribute('data-state', 'ready')
        const notice = card(page).locator('.hfloat-chart .bn-notice')
        await expect(notice).toHaveCount(1)
        await settleMotion(page)
        const said = await boxOf(notice)
        /* The heading line draws no words on a failed read, so only what the card still says is measured. */
        for (const part of ['.hfloat-name', '.hfloat-legend', '.hfloat-facts']) {
          expect(meets(said, await boxOf(card(page).locator(part))), `the notice lies over ${part}`).toBe(false)
        }
        const room = await boxOf(card(page))
        expect(said.y + said.height, 'the notice spills past the foot of the card').toBeLessThanOrEqual(room.y + room.height + 0.5)
        expect(await unreadableWords(card(page), message), 'the sentence that says what to do cannot be read').toBe('')
      })
    }
  }

  for (const sales of ['read', 'refused'] as const) {
    test(`a card with no history at all, its sales ${sales}, is not said to be unread, and a failed read is never no sales`, async ({ page }) => {
      if (sales === 'refused') await page.route(/\/orders$/, (route) => route.fulfill(refuse))
      await page.route(HISTORY, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...productHistory(), source: 'live', history_begins: null, never_sold: true, ranges: [] }) }),
      )
      await page.goto(PRICING)
      await expect(page.locator('.pricing-row')).toHaveCount(2)
      await listPrice(page, 0).click()
      await expect(card(page)).toHaveAttribute('data-state', 'ready')
      const box = card(page).locator('.hfloat-chart')
      if (sales === 'read') {
        await expect(box).toContainText(/no sales/i)
      } else {
        await expect(card(page), 'the failed sales read is not said').toContainText(SALES_UNREAD)
        await expect(card(page), 'a failed sales read is told as no sales').not.toContainText(/no sales/i)
      }
      await expect(box, 'the history was read and is empty, and the card says it has not been read').not.toContainText(/has been read|not (been )?read/i)
    })
  }

  test('a history the demo does not hold is headed as not in the demo, never as a failed read', async ({ page }) => {
    await page.route(HISTORY, (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'demo_not_recorded', message: 'Not in this demo.' } }) }),
    )
    await page.goto(PRICING)
    await expect(page.locator('.pricing-row')).toHaveCount(2)
    await listPrice(page, 0).click()
    await expect(card(page)).toHaveAttribute('data-state', 'ready')
    const box = card(page).locator('.hfloat-chart')
    await expect.poll(() => box.innerText(), { message: 'the card does not say the history is not in the demo' }).toMatch(/not in this demo/i)
    expect(await box.innerText(), 'the demo heads a history it does not hold as a failed read').not.toMatch(/could not be read/i)
  })
})

/* ---- the two figures at the chart's right edge: his asking price and the suggestion ----
 *
 * On `#/pricing`, where the suggestion is the row's own market price, so a case states both figures. */
const askingAt = (day: string, price: string): AskingPosting => ({ at: Date.parse(`${day}T12:00:00Z`) / 1000, price, source: 'emit', replaced: null })

/** Four weekly buckets whose price axis runs from `low` to `high`. */
function weeklyOf(low: string, high: string, asking: string): ProductHistoryPayload {
  const days = ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24']
  const points = days.map((at) => ({ at, market: low, quantity: 1, low, high }))
  return {
    ...productHistory(),
    history_begins: days[0]!,
    ranges: [{ range: 'quarter', width_days: 7, buckets: days.length, from: days[0]!, to: days[days.length - 1]!, latest_market: low, points }],
    asking_postings: [askingAt(days[0]!, asking)],
  }
}

/* No price inside the 90 days. The two earlier postings widen the axis, so $5.07 and $4.66 are near on it. */
const emptyWindow: ProductHistoryPayload = {
  ...quarterOf(['2026-04-01', '2026-05-20']),
  asking_postings: [askingAt('2026-06-10', '2.00'), askingAt('2026-06-20', '5.95'), askingAt('2026-08-03', '5.07')],
}

/** `soldAt` sells one copy of the card at $6.00 then. */
async function openPriced(page: Page, history: ProductHistoryPayload, suggestion: string, size: (typeof SIZES)[number], { on = ON, soldAt }: { on?: Date; soldAt?: string } = {}): Promise<Locator> {
  await page.clock.setFixedTime(on)
  await setViewport(page, size)
  await seedPopulatedPricing(page, 0, undefined, [], {}, { '8608859': suggestion })
  if (soldAt !== undefined) {
    const sale = order({ placed_at: soldAt, lines: [{ ...line().line, sku: '8608859', unit_price: '6.00' }] })
    await page.route(/\/orders$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(payloadOf([sale], [])) }))
  }
  await page.route(HISTORY, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(history) }))
  await page.route(/\/pipeline\/price-facts/, (route) => route.fulfill({ contentType: 'application/json', body: factsBody(null, null, null) }))
  await page.goto(PRICING)
  await expect(page.locator('.pricing-row')).toHaveCount(2)
  await settleMotion(page)
  await page.locator('.pricing-row', { hasText: 'Articuno' }).getByRole('textbox', { name: /^Price for / }).click()
  await expect(card(page)).toHaveAttribute('data-state', 'ready')
  const chart = card(page).locator('.producthistory-chart')
  await expect(chart.locator('[data-float="suggestion"]'), 'the suggestion is drawn').toHaveCount(1)
  await settleMotion(page)
  return chart
}

for (const size of [SIZES[0], SIZES[2]]) {
  for (const c of [
    { what: 'in a window with no price', history: emptyWindow, price: '5.07', suggestion: '4.66' },
    { what: 'on a weekly card', history: weeklyOf('0.20', '3.00', '0.39'), price: '0.39', suggestion: '0.50' },
    { what: 'at the top of the plot', history: weeklyOf('1.00', '5.00', '5.00'), price: '5.00', suggestion: '4.90' },
    { what: 'at the foot of the plot', history: weeklyOf('1.00', '9.00', '1.00'), price: '1.00', suggestion: '1.10' },
  ]) {
    test(`two near end figures ${c.what} stand apart and inside the drawing, at ${size.width}`, async ({ page }) => {
      const chart = await openPriced(page, c.history, c.suggestion, size)
      const figures = chart.locator('text.producthistory-tick-end')
      await expect(figures, 'two figures are drawn').toHaveText([`$${c.price}`, `$${c.suggestion}`])
      const drawing = await boxOf(chart)
      const boxes = [await boxOf(figures.nth(0)), await boxOf(figures.nth(1))]
      expect(meets(boxes[0]!, boxes[1]!), `the two figures touch: ${JSON.stringify(boxes)}`).toBe(false)
      for (const b of boxes) {
        /* One px for the font's own rounding. */
        expect(b.y, `a figure starts above the drawing: ${JSON.stringify({ b, drawing })}`).toBeGreaterThanOrEqual(drawing.y - 1)
        expect(b.y + b.height, `a figure ends under the drawing: ${JSON.stringify({ b, drawing })}`).toBeLessThanOrEqual(drawing.y + drawing.height + 1)
      }
      /* Only the figures part: the line and the dot keep their prices' heights. */
      const y = await priceScale(chart)
      const dot = Number(await chart.locator('[data-float="suggestion"]').getAttribute('cy'))
      expect(Math.abs(dot - y(Number(c.suggestion))), 'the dot left its price').toBeLessThanOrEqual(1)
      expect(Math.abs((await lastAskingHeight(chart)) - y(Number(c.price))), 'the asking line left its price').toBeLessThanOrEqual(1)
    })
  }
}

test('two end figures that print the same are one', async ({ page }) => {
  const chart = await openPriced(page, weeklyOf('1.00', '9.00', '4.66'), '4.66', SIZES[0])
  await expect(chart.locator('[data-float="asking"]'), 'the asking line is drawn').toHaveCount(1)
  await expect(chart.locator('text.producthistory-tick-end')).toHaveText(['$4.66'])
})

test('a sale at the suggested price is drawn over the suggestion dot', async ({ page }) => {
  const chart = await openPriced(page, weeklyOf('1.00', '9.00', '4.66'), '6.00', SIZES[0], { soldAt: '2026-09-05T12:00:00+00:00' })
  const mark = chart.locator('path.producthistory-fill-mark')
  await expect(mark, 'the sale is drawn').toHaveCount(1)
  const sale = await boxOf(mark)
  const dot = await boxOf(chart.locator('[data-float="suggestion"]'))
  /* A point of the diamond's right half, which the dot covers too. */
  const at = { x: sale.x + sale.width * 0.75, y: sale.y + sale.height / 2 }
  expect(at.x > dot.x && at.x < dot.x + dot.width && at.y > dot.y && at.y < dot.y + dot.height, `the sale and the dot no longer overlap: ${JSON.stringify({ sale, dot })}`).toBe(true)
  const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('class') ?? '', at)
  expect(top, 'the suggestion dot hides the newest sale').toContain('producthistory-fill-mark')
})

/* 9 pm in Chicago on Sep 5 is already Sep 6 in UTC, where the window of an empty chart ends with Sep 5. */
const THIS_EVENING = new Date('2026-09-06T02:00:00Z')

test('a window with no price draws a price posted this evening', async ({ page }) => {
  const evening = { ...askingAt('2026-09-05', '19.00'), at: Date.parse('2026-09-06T01:00:00Z') / 1000 }
  const history = { ...emptyWindow, asking_postings: [askingAt('2026-08-03', '14.00'), evening] }
  await openPriced(page, history, '4.66', SIZES[0], { on: THIS_EVENING })
  await expect(askingFigure(page), "the end figure is not this evening's price").toHaveText('$19.00')
})

test('a window with no price keeps the whole mark of a sale from this evening', async ({ page }) => {
  const chart = await openPriced(page, emptyWindow, '4.66', SIZES[0], { on: THIS_EVENING, soldAt: '2026-09-06T01:30:00+00:00' })
  const mark = chart.locator('path.producthistory-fill-mark')
  await expect(mark, 'the sale is drawn').toHaveCount(1)
  /* A price guide runs the plot's whole width. One px for the mark's outline. */
  const plot = await boxOf(chart.locator('line.producthistory-guide').first())
  const sale = await boxOf(mark)
  expect(sale.x + sale.width, 'the sale mark passes the right side of the plot').toBeLessThanOrEqual(plot.x + plot.width + 1)
})

for (const [width, height, tops] of [[1440, 900, [460, 520, 580, 640, 700, 760]], [820, 1180, [700, 780, 860, 920, 980, 1040]]] as const)
  for (const top of tops)
    for (const long of [false])
      test(`PROBE ${width} ${top} ${long}`, async ({ page }) => {
        await page.clock.setFixedTime(ON)
        await setViewport(page, { width, height })
        await seedPopulatedPricing(page, 16)
        await page.route(HISTORY, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadWithAsking()) }))
        await page.goto(PRICING)
        await expect(listRow(page, 3)).toBeVisible()
        await settleMotion(page)
        await listRow(page, 3).evaluate((el, t) => window.scrollBy({ top: el.getBoundingClientRect().top - t, behavior: 'instant' }), top)
        await settleMotion(page)
        await listPrice(page, 3).focus()
        await cardLoaded(page)
        const f = await boxOf(listPrice(page, 3))
        const c = await boxOf(card(page))
        const cov: string[] = []
        for (let n = 0; n < 3; n += 1) {
          await raiseRefusal(page, long ? 'The store refused this price, and the price it holds is unchanged. Retype it and press Enter to try again. '.repeat(2) : undefined)
          await afterPaint(page)
          const hit = await covered(page, [['f', listPrice(page, 3)]])
          const s = await boxOf(page.locator('.bn-toasts'))
          cov.push(`${hit.length}@${Math.round(s.y)}-${Math.round(s.y + s.height)}x${Math.round(s.x)}`)
        }
        throw new Error(`Error P ${width} t${top} ${long ? 'long' : 'std'} ${await card(page).getAttribute('data-placement')} card ${Math.round(c.y)}-${Math.round(c.y + c.height)} field ${Math.round(f.y)}-${Math.round(f.y + f.height)}x${Math.round(f.x)} ${cov.join(' ')}`)
      })
