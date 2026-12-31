// Protects: The Inventory "By set" view shows one set at a time, switches by picker, takes quantity from the server, and opens the box walk on a tap.
// Governs: D172, D264, D285, D293, D301
import { test, expect, type Page } from '@playwright/test'

import { sealEveryTest } from './shell'
import { ordersBody, owedByTwo, TWO_BUYERS_SAID, unreadableWords } from './inventoryWire'
import { setViewport } from './phoneSwitch'
import { sameBox, settleMotion } from './motionSettled'

/* THE OWNER'S "BY SET" VIEW (D293). Read D293 first.
 *
 * `GET /pipeline/sets` IS ALREADY AGGREGATED — grouping, quantities, printed-number order
 * and (as of the 2026-09-27 review) the display name itself are all server work
 * (`server/pipeline_routes.py:do_pipeline_sets`), verified against a `.backup` copy of the
 * owner's own store in that route's own header. What this file can see, that the server-side
 * check cannot, is the CLIENT half: one set on screen at a time, a picker that switches it, a
 * quantity that reads off `qty` rather than off the row count, and a tap that lands on the
 * ordinary box walk through the URL `BoxBrowse.tsx` already reads (`box`/`card`), never a walk
 * this view invents.
 *
 * REBUILT 2026-09-27, TWICE OVER. First for the owner's grid-of-photos rebuild (a picker
 * replaces every set rendering at once under `.bn-section`) — this is the "a set picker"
 * ruling the old "groups by set" case predates, and it is retired below rather than patched,
 * per that ruling. Second for the review round's own fix: the client no longer strips a
 * "CODE: Name" prefix itself, so this file no longer asserts a stripped string — the fixture
 * IS the server's own answer, and it is asserted verbatim.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is Python tests at
 * the Stop hook; this starts a browser, alongside `inventory.spec.ts` and `nav.spec.ts`.
 */

const VIEW_ROUTE = '/#/inventory?view=sets'

type SetCard = {
  sku: string | null
  cid: string | null
  box: number | null
  name: string | null
  number_display: string | null
  qty: number
  image_url: string | null
  printing: string | null
  /** `master_set` (`docs/specs/master-set.md`, section 3): a retired master-set copy of this SKU is held. */
  collected?: boolean
}

/** A `SetCard` with `image_url`/`printing` defaulted, so the cases above this one — written
 *  before `D301` — keep reading exactly as they did. */
function setCard(over: Partial<SetCard> & Pick<SetCard, 'sku' | 'cid' | 'box' | 'name' | 'number_display' | 'qty'>): SetCard {
  return { image_url: null, printing: null, ...over }
}

/** The whole `GET /pipeline/sets` shape, one group out of natural-sort order on purpose in
 *  the SOURCE array — this file must not accidentally pass because the server already
 *  happened to send the right order. A rendering that re-sorted, re-grouped, or dropped a
 *  card would show up here; the SORT ITSELF is the server's own subject, checked against the
 *  owner's real store in `do_pipeline_sets`'s own header (2,455 cards, 6 sets, 771 rows, 4
 *  with no set). `set_name` here is what the SERVER would already have resolved (D-review,
 *  2026-09-27) — this file no longer strips anything of its own, so the fixture carries
 *  whatever string a case wants asserted, unstripped or already clean. */
const SETS_PAYLOAD = {
  at: '2026-09-25T00:00:00+00:00',
  groups: [
    {
      game: 'pokemon',
      set_name: 'ME01: Mega Evolution',
      cards: [
        setCard({ sku: '8937200', cid: 'cid-charmander', box: 2, name: 'Charmander', number_display: '004/132', qty: 2 }),
        setCard({ sku: '8937370', cid: 'cid-thievul', box: 2, name: 'Thievul', number_display: '090/132', qty: 1 }),
      ],
    },
    {
      game: 'riftbound',
      set_name: 'Origins',
      cards: [
        setCard({ sku: '8811100', cid: 'cid-darius', box: 5, name: 'Darius, Blade of Origin', number_display: '001/298', qty: 3 }),
        // A REAL ROW WITH NO BOX (D293): a record whose position will not coerce.
        // `box=<n>&card=<cid>` cannot aim the walk at it, so a tap here falls back to the
        // OTHER existing deep link, `?q=<name>`.
        setCard({ sku: '8811101', cid: 'cid-unplaced', box: null, name: 'Unplaced Card', number_display: '005/298', qty: 1 }),
      ],
    },
  ],
  no_set: [
    setCard({ sku: null, cid: 'cid-blank', box: 2, name: null, number_display: null, qty: 1 }),
  ],
}

/** A minimal `InventoryCard`, close kin to `shell.ts`'s own private `card()` but carrying
 *  `cid` — the one field that helper leaves off by default (its own comment says why: most
 *  cases there predate D172). This view's whole "tap lands in the walk" case turns on `cid`
 *  matching, so the fixture has to carry it. */
function boxCard(over: { box: number; index: number; name: string | null; sku: string | null; cid: string }) {
  return {
    box: over.box,
    index: over.index,
    label: `Box ${over.box}, Section 1, Card ${over.index}`,
    section: 1,
    card: over.index,
    place: {
      located: true,
      label: `Box ${over.box}, Section 1, Card ${over.index}`,
      box: over.box,
      index: over.index,
      section: 1,
      card: over.index,
      box_name: null,
      section_start: 1,
      section_end: null,
      box_total: 2,
      box_closed: false,
      fraction: over.index,
      neighbors: null,
      section_gaps: 0,
    },
    photo: `photos/${over.box}/${over.index}.jpg`,
    set_hint: 'ME01',
    set_name: 'ME01: Mega Evolution',
    rarity: null,
    metadata_finish: 'normal',
    game: 'pokemon',
    rarity_claim: null,
    note: null,
    captured_at: '2026-09-25T00:00:00+00:00',
    capture_id: `cap-${over.box}-${over.index}`,
    name: over.name,
    number: '090',
    printed_total: '132',
    number_display: '090/132',
    confidence: null,
    sku: over.sku,
    condition: null,
    state: 'identified',
    state_at: '2026-09-25T00:00:00+00:00',
    retire_reason: null,
    cid: over.cid,
  }
}

const BOX_2_CARDS = {
  '2/1': boxCard({ box: 2, index: 1, name: 'Charmander', sku: '8937200', cid: 'cid-charmander' }),
  '2/2': boxCard({ box: 2, index: 2, name: 'Thievul', sku: '8937370', cid: 'cid-thievul' }),
}

/** Open the set picker and choose one option by its visible label — the one interaction
 *  every case below needs before it can see a set that is not the default (the first array
 *  entry). `.bn-pick`/`.bn-pick-opt` are the kit's own `Select` classes (`app/src/kit/data.tsx`),
 *  the same ones `inventory.spec.ts`'s box-claim cases already drive. */
async function pickSet(page: import('@playwright/test').Page, label: string): Promise<void> {
  await page.locator('.sets-picker .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: label }).click()
}

/* THE MASTER SET ON THIS VIEW (`docs/specs/master-set.md`, section 4). Five rows in printed order:
 * two copies and none collected (no mark); one copy and collected ("In master set"); one copy and not
 * collected ("Last copy"); none on hand and collected ("0 copies"); three copies and not collected. */
const MASTER_PAYLOAD = {
  at: '2026-10-27T00:00:00+00:00',
  groups: [
    {
      game: 'pokemon',
      set_name: 'ME01: Mega Evolution',
      cards: [
        setCard({ sku: '8937100', cid: 'cid-bulbasaur', box: 2, name: 'Bulbasaur', number_display: '001/132', qty: 2 }),
        setCard({ sku: '8937200', cid: 'cid-pikachu', box: 2, name: 'Pikachu', number_display: '025/132', qty: 1, collected: true }),
        setCard({ sku: '8937370', cid: 'cid-thievul', box: 2, name: 'Thievul', number_display: '090/132', qty: 1 }),
        setCard({ sku: '8937450', cid: 'cid-mewtwo', box: null, name: 'Mewtwo', number_display: '150/132', qty: 0, collected: true }),
        setCard({ sku: '8937480', cid: 'cid-ditto', box: 2, name: 'Ditto', number_display: '132/132', qty: 3 }),
      ],
    },
  ],
  no_set: [],
}

/** Every row of the set is in the master set: the view's one-sentence state (section 4). */
const ALL_COLLECTED_PAYLOAD = {
  at: '2026-10-27T00:00:00+00:00',
  groups: [
    {
      game: 'pokemon',
      set_name: 'ME01: Mega Evolution',
      cards: [
        setCard({ sku: '8937200', cid: 'cid-pikachu', box: 2, name: 'Pikachu', number_display: '025/132', qty: 1, collected: true }),
        setCard({ sku: '8937450', cid: 'cid-mewtwo', box: null, name: 'Mewtwo', number_display: '150/132', qty: 0, collected: true }),
      ],
    },
  ],
  no_set: [],
}

/** Answers `GET /pipeline/sets` with `payload` at one width and theme, and waits for the first paint of the grid. */
async function openSetsAt(page: Page, payload: unknown, width: number, theme: 'light' | 'dark'): Promise<void> {
  await setViewport(page, { width, height: 900 })
  await page.emulateMedia({ colorScheme: theme })
  await page.route(/\/pipeline\/sets$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) }),
  )
  await page.goto(VIEW_ROUTE)
  await expect(page.locator('.sets-picker .bn-pick')).toBeVisible()
  await settleMotion(page)
}


test.describe('the set view', () => {
  /* `{ store: true }`: `Inventory.tsx` calls `getOrders()` on mount regardless of which view
   * is showing, and the box-walk case below also needs `getBoxes()`/`getQueues()` answered —
   * `sealEveryTest`'s default (`stubShell` alone) leaves all three unstubbed on purpose, for
   * a spec that never reaches them. This one does. */
  sealEveryTest({ store: true })

  test.beforeEach(async ({ page }) => {
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SETS_PAYLOAD) }),
    )
    // THE MARKET FIGURE ON EACH TILE (`getSoldPrices`, `GET /pipeline/price-now?sku=...`) —
    // fired for every set the picker shows, scoped to that set's own SKUs. Answering none is
    // itself a legal, empty response (`do_pipeline_price_now`'s own "absent, never null"
    // contract), so a tile with no priced answer simply draws no figure; this file's own
    // subject is the picker and the tap, not the number in the corner.
    await page.route(/\/pipeline\/price-now/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: {} }) }),
    )
  })

  const failed = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }

  /* A FAILED READ SAYS SO, WITH TRY AGAIN: the sets themselves, and the prices, which otherwise draw as no price at all. */
  for (const [what, path, said] of [
    ['sets', /\/pipeline\/sets$/, /\bsets?\b/i],
    ['price', /\/pipeline\/price-now/, /price/i],
  ] as const) {
    test(`a failed ${what} read says so with Try Again, and the press reads again`, async ({ page }) => {
      let down = true
      let reads = 0
      await page.route(path, async (route) => {
        reads += 1
        if (down) return route.fulfill(failed)
        return route.fallback()
      })
      const answered = page.waitForResponse(path)
      await page.goto(VIEW_ROUTE)
      await answered
      const again = page.getByRole('button', { name: /^try again$/i })
      await expect(again, 'the failed read offers no Try Again').toHaveCount(1)
      await expect(page.locator('.bn-notice').filter({ has: again })).toContainText(said)
      if (what === 'price') {
        await setViewport(page, { width: 1440, height: 900 })
        await settleMotion(page)
        const lines = await page.locator('.sets-said .bn-notice-text').evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
        expect(Math.round(lines), 'the failed price read wraps beside the set picker').toBe(1)
      }
      down = false
      const before = reads
      await again.click()
      await expect.poll(() => reads, { message: 'Try Again read nothing' }).toBeGreaterThan(before)
      await expect(again).toHaveCount(0)
      await expect(page.locator('.sets-picker .bn-pick')).toBeVisible()
    })
  }

  /* A FULL DISK SAYS WHAT TO DO, so its sentence stands in sight, once, on each read of this view. */
  const diskFull = "The Mac's disk is full. Free some space, then check what was saved and try again."
  for (const [what, path] of [
    ['sets', /\/pipeline\/sets$/],
    ['price', /\/pipeline\/price-now/],
    ['orders', /\/orders$/],
  ] as const) {
    test(`a full disk is named in sight on a failed ${what} read`, async ({ page }) => {
      await page.route(path, (route) =>
        route.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: { code: 'disk_full', message: diskFull } }) }),
      )
      const answered = page.waitForResponse(path)
      await page.goto(VIEW_ROUTE)
      await answered
      await expect(page.getByText(diskFull).filter({ visible: true }), 'the sentence that says what to do').toHaveCount(1)
    })
  }

  const owedThievul = { status: 200, contentType: 'application/json', body: JSON.stringify(ordersBody(owedByTwo('8937370'))) }

  test('a tile for an owed card says Wanted and names who waits', async ({ page }) => {
    await page.route(/\/orders$/, (route) => route.fulfill(owedThievul))
    await page.goto(VIEW_ROUTE)
    const mark = page.locator('.sets-tile', { hasText: 'Thievul' }).locator('.sets-tile-mark .bn-pill', { hasText: 'Wanted' })
    await expect(mark, 'the owed tile has no Wanted mark').toContainText('Wanted')
    await expect(mark.locator('.sets-wanted-buyer'), 'the tile does not name the buyer of the oldest order').toHaveText('Older Buyer')
    await expect(mark.locator('.wanted-more'), 'the tile does not count the second buyer').toHaveText('+1')
    await expect(mark, 'the title of the tile mark does not name every buyer').toHaveAttribute('title', `Wanted. ${TWO_BUYERS_SAID}`)
    await expect(page.locator('.sets-tile', { hasText: 'Charmander' }), 'a card no order owes says Wanted').not.toContainText('Wanted')
  })

  /* A BUYER WAITS, AND HE MAY STILL NEED TO KNOW WHAT ELSE THE COPY IS before he sells it. */
  for (const width of [1440, 820]) {
    test(`a wanted tile still says Last copy and In master set at ${width}`, async ({ page }) => {
      await page.route(/\/orders$/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersBody([{ number: '90201', buyer: 'Older Buyer', lines: [{ sku: '8937370', outstanding: 1 }, { sku: '8937200', outstanding: 1 }] }])) }),
      )
      await openSetsAt(page, MASTER_PAYLOAD, width, 'light')
      for (const [name, mark] of [['Thievul', 'Last copy'], ['Pikachu', 'In master set']] as const) {
        const tile = page.locator('.sets-tile', { hasText: name })
        await expect(tile, `${name} is owed and its tile does not say Wanted`).toContainText('Wanted')
        await expect.poll(() => unreadableWords(tile, mark), { message: `the wanted tile of ${name} does not say ${mark}` }).toBe('')
        expect(await unreadableWords(tile, 'Wanted'), `the tile of ${name} cuts the word Wanted`).toBe('')
      }
    })
  }

  /* THE ROOM BESIDE THE PICKER HAS A FIXED SIZE, and the sentence of a full disk or a damaged store is long. It stays
     inside the bar, over no tile, and can be read whole. */
  for (const width of [1440, 1024, 820]) {
    for (const [what, paths] of [
      ['orders', [/\/orders$/]],
      ['price', [/\/pipeline\/price-now/]],
      ['orders and price', [/\/orders$/, /\/pipeline\/price-now/]],
    ] as const) {
      for (const [code, status, message] of [
        ['disk_full', 507, "The Mac's disk is full. Free some space, then check what was saved and try again."],
        ['store_damaged', 500, "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup."],
      ] as const) {
        test(`the notice of a failed ${what} read, ${code}, stays in the bar at ${width}`, async ({ page }) => {
          await setViewport(page, { width, height: 900 })
          for (const path of paths) {
            await page.route(path, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }))
          }
          await page.goto(VIEW_ROUTE)
          const notice = page.locator('.sets-said .bn-notice')
          await expect(notice).toHaveCount(1)
          await expect(page.locator('.sets-tile').first()).toBeVisible()
          await settleMotion(page)
          const bar = await page.locator('.sets-bar').boundingBox()
          const said = await notice.boundingBox()
          if (bar === null || said === null) throw new Error('the bar or the notice is not drawn')
          expect(said.y + said.height, 'the notice spills past the foot of its bar').toBeLessThanOrEqual(bar.y + bar.height + 0.5)
          expect(await unreadableWords(notice, message), 'the sentence that says what to do cannot be read').toBe('')
        })
      }
    }
  }

  test('a failed orders read says so beside the set picker, and Try Again brings the Wanted mark', async ({ page }) => {
    let down = true
    await page.route(/\/orders$/, (route) => route.fulfill(down ? failed : owedThievul))
    const read = page.waitForResponse(/\/orders$/)
    await page.goto(VIEW_ROUTE)
    await read
    await expect(page.locator('.sets-picker .bn-pick')).toBeVisible()
    const again = page.getByRole('button', { name: /^try again$/i })
    await expect(again, 'the sets view does not offer Try Again for unread orders').toHaveCount(1)
    await expect(page.locator('.bn-notice').filter({ has: again })).toContainText('Could not read your orders.')
    down = false
    await again.click()
    await expect(page.locator('.sets-tile', { hasText: 'Thievul' })).toContainText('Wanted')
    await expect(again).toHaveCount(0)
  })

  /* The room beside the picker holds one notice, so two failed reads share it. */
  test.describe('by touch', () => {
    test.use({ hasTouch: true })
    test('orders and prices both failed at 820 draw one notice inside the bar, and one press reads both', async ({ page }) => {
      await setViewport(page, { width: 820, height: 1180 })
      let down = true
      const reads = { orders: 0, prices: 0 }
      for (const [what, path] of [
        ['orders', /\/orders$/],
        ['prices', /\/pipeline\/price-now/],
      ] as const) {
        await page.route(path, (route) => {
          reads[what] += 1
          return down ? route.fulfill(failed) : route.fallback()
        })
      }
      await page.goto(VIEW_ROUTE)
      const notice = page.locator('.sets-said .bn-notice')
      await expect(notice.first()).toBeVisible()
      await expect(notice, 'two failed reads do not share one notice').toHaveCount(1)
      await expect(notice).toContainText('Could not read your orders or prices.')
      await settleMotion(page)
      const bar = await page.locator('.sets-bar').boundingBox()
      const said = await notice.boundingBox()
      if (bar === null || said === null) throw new Error('the bar or the notice is not drawn')
      expect(said.y + said.height, 'the notice runs past the foot of the bar').toBeLessThanOrEqual(bar.y + bar.height + 0.5)
      const tile = page.locator('.sets-tile').first()
      const stood = await tile.boundingBox()

      down = false
      const before = { ...reads }
      await notice.getByRole('button', { name: 'Try Again', exact: true }).tap()
      await expect.poll(() => reads.orders, { message: 'the press read no orders' }).toBeGreaterThan(before.orders)
      await expect.poll(() => reads.prices, { message: 'the press read no prices' }).toBeGreaterThan(before.prices)
      await expect(notice).toHaveCount(0)
      await settleMotion(page)
      expect(sameBox(await tile.boundingBox(), stood), 'a tile moved when the notice left').toBe(true)
    })
  })

  test('a price read that holds no price for a card says no failure', async ({ page }) => {
    const answered = page.waitForResponse(/\/pipeline\/price-now/)
    await page.goto(VIEW_ROUTE)
    await answered
    await expect(page.locator('.sets-picker .bn-pick')).toBeVisible()
    await expect(page.getByRole('button', { name: /^try again$/i })).toHaveCount(0)
  })

  test('one set is on screen at a time, and the picker switches it', async ({ page }) => {
    // SUPERSEDES the old "groups by set, in the order the server sent" case — the owner's
    // own ruling, "a set picker" (2026-09-26), so every set is no longer rendered at once.
    // Every assertion that case made is still made here, just against one set on screen
    // rather than three at once.
    await page.goto(VIEW_ROUTE)
    await expect(page.getByRole('heading', { name: 'Inventory' })).toBeVisible()

    // THE PICKER ITSELF LISTS EVERY SET, WITH ITS GAME AND COUNT — the owner's ask, "list
    // every set held, with its game and card count."
    await page.locator('.sets-picker .bn-pick').click()
    const options = page.locator('.bn-pick-opt')
    await expect(options).toHaveCount(3) // two named sets, plus "No set on file"
    await expect(options.nth(0)).toContainText('ME01: Mega Evolution')
    await expect(options.nth(0)).toContainText('3') // qty 2 + qty 1
    await expect(options.nth(1)).toContainText('Origins')
    await expect(options.nth(1)).toContainText('4') // qty 3 + qty 1
    await expect(options.nth(2)).toContainText('No set on file')
    await expect(options.nth(2)).toContainText('1')
    await page.keyboard.press('Escape')

    // THE DEFAULT IS THE FIRST SET THE SERVER SENT, AND ONLY ITS OWN CARDS DRAW.
    await expect(page.locator('.sets-header')).toContainText('Pokemon')
    await expect(page.locator('.sets-picker')).toContainText('ME01: Mega Evolution')
    await expect(page.locator('.sets-header'), 'the header repeats the set the picker names').not.toContainText('Mega Evolution')
    const tiles = page.locator('.sets-tile')
    await expect(tiles).toHaveCount(2)
    // ORDER, AS SENT — Charmander before Thievul, the array's own order.
    await expect(tiles.nth(0)).toContainText('Charmander')
    await expect(tiles.nth(0)).toContainText('004/132')
    await expect(tiles.nth(0)).toContainText('2 copies')
    await expect(tiles.nth(1)).toContainText('Thievul')
    await expect(tiles.nth(1)).toContainText('1 copy')
    // THE OTHER SET'S CARDS ARE NOT ON SCREEN AT ALL — the whole point of the picker.
    await expect(page.getByText('Darius, Blade of Origin')).toHaveCount(0)

    // SWITCH TO THE SECOND SET.
    await pickSet(page, 'Origins')
    await expect(page.locator('.sets-header')).toContainText('Riftbound')
    await expect(page.locator('.sets-picker')).toContainText('Origins')
    await expect(page.locator('.sets-header'), 'the header repeats the set the picker names').not.toContainText('Origins')
    const originsTiles = page.locator('.sets-tile')
    await expect(originsTiles).toHaveCount(2)
    await expect(originsTiles.nth(0)).toContainText('Darius, Blade of Origin')
    await expect(originsTiles.nth(0)).toContainText('3 copies')
    // THE FIRST SET'S CARDS ARE GONE NOW — one set at a time, never a merge of both.
    await expect(page.getByText('Charmander')).toHaveCount(0)

    // A CARD WITH NO SET IS A CHOICE IN THE PICKER TOO, NEVER A SILENT DROP.
    await pickSet(page, 'No set on file')
    await expect(page.locator('.sets-picker')).toContainText('No set on file')
    await expect(page.locator('.sets-tile')).toHaveCount(1)
    await expect(page.locator('.sets-tile')).toContainText('Not Identified Yet')
  })

  test('the stock image is the main view, and two variants sharing one keep their own label', async ({ page }) => {
    // `D301`: several SKUs (a foil and a normal printing) may resolve to the SAME
    // photo — the owner's own addition, mid-build — and this asserts the two rows stay
    // distinguishable by `printing` while sharing that one `image_url`. Removing the `<img>`
    // (or the `printing` pill) from `InventorySets.tsx` turns this red.
    const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
    // THE BROWSER MUST NEVER REACH TCGCSV OR ANY OTHER OUTSIDE HOST — `sealEveryTest`'s own
    // `sealOutside` refuses every request that is not this checkout's two ports, so the
    // fixture's own `image_url` is answered from a route stub.
    await page.route(STOCK_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
      }),
    )
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          at: '2026-09-26T00:00:00+00:00',
          groups: [
            {
              game: 'riftbound',
              set_name: 'Vendetta',
              cards: [
                setCard({
                  sku: '705996-normal', cid: 'cid-ahri-normal', box: 5, name: 'Ahri, Inquisitive',
                  number_display: 'SP3/006', qty: 1, image_url: STOCK_URL, printing: null,
                }),
                setCard({
                  sku: '705996-foil', cid: 'cid-ahri-foil', box: 5, name: 'Ahri, Inquisitive',
                  number_display: 'SP3/006', qty: 1, image_url: STOCK_URL, printing: 'Foil',
                }),
              ],
            },
          ],
          no_set: [],
        }),
      }),
    )
    await page.goto(VIEW_ROUTE)

    const tiles = page.locator('.sets-tile')
    await expect(tiles).toHaveCount(2)
    // BOTH TILES DRAW THE SAME PHOTO — never merged or deduped into one row.
    await expect(tiles.nth(0).locator('.sets-card-img')).toHaveAttribute('src', STOCK_URL)
    await expect(tiles.nth(1).locator('.sets-card-img')).toHaveAttribute('src', STOCK_URL)
    // AND EACH KEEPS ITS OWN LABEL — the normal print names none, the foil says so.
    await expect(tiles.nth(0)).not.toContainText('Foil')
    await expect(tiles.nth(1)).toContainText('Foil')
  })

  test('a join miss draws no image, never a guess', async ({ page }) => {
    await page.goto(VIEW_ROUTE)
    // Every row in the default fixture carries `image_url: null` (`setCard`'s own default).
    await expect(page.locator('.sets-card-img')).toHaveCount(0)
  })

  test('an empty store draws the empty state, not a blank page', async ({ page }) => {
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ at: '2026-09-25T00:00:00+00:00', groups: [], no_set: [] }),
      }),
    )
    await page.goto(VIEW_ROUTE)
    await expect(page.getByText('No cards on hand yet')).toBeVisible()
  })

  test('a tap lands on the ordinary box walk, at that card, with Sets left behind', async ({ page }) => {
    await page.route(/\/inventory\/2$/, (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 2, cards: BOX_2_CARDS, listings: {} }),
      })
    })
    await page.route(/\/photo\/(by-card\/[\w-]+|\d+\/\d+)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
      }),
    )

    await page.goto(VIEW_ROUTE)
    // Thievul's set (ME01: Mega Evolution) is already the default, chosen explicitly anyway
    // so this case does not depend on which set the picker happens to open on.
    await pickSet(page, 'ME01: Mega Evolution')
    await page.locator('.sets-tile', { hasText: 'Thievul' }).click()

    // THE URL IS THE WALK'S OWN DEEP LINK (Review's place pill uses the identical shape) —
    // `view` and `set` are gone, `box`/`card` are the pair `BoxBrowse.tsx:wantedCard` already
    // reads.
    await expect(page).toHaveURL(/#\/inventory\?box=2&card=cid-thievul/)
    await expect(page).not.toHaveURL(/[?&]set=/)

    // THE VIEW SWITCH FOLLOWED THE URL, because it reads the same `view` param. One switch
    // serves the walk, the box map (D264) and Sets since the PR 3 integration. Its labels are
    // the owner's, 2026-09-25: "List / Map / Sets".
    const views = page.getByRole('group', { name: 'View' })
    await expect(views.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true')
    await expect(views.getByRole('button', { name: 'Sets' })).toHaveAttribute('aria-pressed', 'false')

    // THE WALK LANDED ON THE NAMED CARD, never merely on the box — `BoxBrowse.tsx`'s own
    // `.browse-row[aria-current]`, the walk's one "this is where you are" mark.
    await expect(page.locator('.browse-row[aria-current="true"]', { hasText: 'Thievul' })).toBeVisible()
  })

  test('a card with no resolvable box is searched by name, never left with nothing to open', async ({ page }) => {
    await page.goto(VIEW_ROUTE)
    // "Unplaced Card" sits in the SECOND set (Origins), never the default — the picker has
    // to switch there before this row exists to click.
    await pickSet(page, 'Origins')
    await page.locator('.sets-tile', { hasText: 'Unplaced Card' }).click()

    // NO box/card PAIR — there is no row this row's own `box: null` could aim the walk at
    // (D293). `q=<name>` is the OTHER existing deep link, D285's own key for a
    // screen's search text, so the tap still lands somewhere useful.
    await expect(page).toHaveURL(/#\/inventory\?q=Unplaced(\+|%20)Card/)
    await expect(page).not.toHaveURL(/[?&]box=/)
    await expect(page).not.toHaveURL(/[?&]card=/)
    await expect(page).not.toHaveURL(/[?&]set=/)

    // AND THE SEARCH FIELD CARRIES THAT TEXT — `BoxBrowse.tsx:qParam`, seeded once on
    // mount, the same store-wide search a person typing the name would have run.
    await expect(page.locator('.search-field-input')).toHaveValue('Unplaced Card')
  })

  test('box panels: Hide your master set with nothing to hide is off, says why and draws no zero', async ({ page }) => {
    await openSetsAt(page, SETS_PAYLOAD, 1440, 'light')
    const toggle = page.locator('.sets-controls .bn-hidetoggle')
    await expect(toggle).toContainText('Hide your master set')
    await expect.soft(toggle.locator('.bn-hidetoggle-count'), 'a lone zero is drawn').toHaveCount(0)
    await expect.soft(toggle, 'a press that hides nothing is offered').toBeDisabled()
    await expect(toggle, 'nothing says why it is off').toHaveAccessibleDescription(/\w/)
  })

  // ------------------------------------------ the master set (docs/specs/master-set.md, section 4)

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1440, 820]) {
      test(`the master-set filter hides collected rows, keeps printed order, and writes ?master=open, at ${width} in ${theme}`, async ({
        page,
      }) => {
        await openSetsAt(page, MASTER_PAYLOAD, width, theme)
        const tiles = page.locator('.sets-tile')
        const names = () => tiles.locator('.sets-tile-name').allTextContents()
        await expect(tiles).toHaveCount(5)
        expect(await names()).toEqual(['Bulbasaur', 'Pikachu', 'Thievul', 'Mewtwo', 'Ditto'])

        // THE CONTROLS ABOVE THE GRID: the filter changes the grid under them and nothing of their own.
        const picker = page.locator('.sets-picker')
        const toggle = page.locator('.sets-controls .bn-hidetoggle')
        const header = page.locator('.sets-header')
        const before = [await picker.boundingBox(), await toggle.boundingBox(), await header.boundingBox()]

        await toggle.click()
        await page.mouse.move(0, 0)
        await settleMotion(page)
        await expect(toggle).toHaveAttribute('aria-pressed', 'true')
        await expect(tiles).toHaveCount(3)
        expect(await names(), 'the collected rows are hidden and the rest keep their printed order').toEqual([
          'Bulbasaur',
          'Thievul',
          'Ditto',
        ])
        await expect(page).toHaveURL(/[?&]master=open(&|$)/)

        const after = [await picker.boundingBox(), await toggle.boundingBox(), await header.boundingBox()]
        expect(after.every((box, at) => sameBox(box, before[at] ?? null)), 'the picker, toggle and header do not move').toBe(true)
      })

      test(`each tile carries one mark in words: Last copy on one copy only, In master set when collected, and 0 copies on none, at ${width} in ${theme}`, async ({
        page,
      }) => {
        // THE ORDERS ARE HELD: they are read apart from the sets, so Wanted can arrive after the tiles.
        let release = (): void => {}
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        const owed = ordersBody([
          { number: '90201', buyer: 'Older Buyer', lines: ['8937100', '8937200', '8937370'].map((sku) => ({ sku, outstanding: 1 })) },
        ])
        await page.route(/\/orders$/, async (route) => {
          await held
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(owed) })
        })
        await openSetsAt(page, MASTER_PAYLOAD, width, theme)
        const tile = (name: string) => page.locator('.sets-tile', { hasText: name })

        await expect(tile('Thievul').locator('.sets-tile-mark')).toHaveText('Last copy')
        await expect(tile('Pikachu').locator('.sets-tile-mark')).toHaveText('In master set')
        await expect(tile('Pikachu')).not.toContainText('Last copy')
        await expect(tile('Mewtwo').locator('.sets-tile-mark')).toHaveText('In master set')
        await expect(tile('Mewtwo')).toContainText('0 copies')
        await expect(tile('Mewtwo')).not.toContainText('Last copy')
        // TWO OR MORE COPIES, NOT COLLECTED: no mark at all.
        await expect(tile('Bulbasaur').locator('.sets-tile-mark')).toBeEmpty()
        await expect(tile('Ditto').locator('.sets-tile-mark')).toBeEmpty()
        await expect(page.locator('.sets-tile-mark', { hasText: 'Last copy' })).toHaveCount(1)

        // THE MARKS HAVE THEIR OWN ROOM, THE SAME HEIGHT ON EVERY TILE: a tile with no mark keeps it empty.
        const sameRoom = async (when: string) => {
          const heights = await page
            .locator('.sets-tile-mark')
            .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
          expect(new Set(heights).size, `mark heights ${when}: ${heights.join(', ')}`).toBe(1)
        }
        await sameRoom('before the orders')

        // THE ORDERS ARRIVE LATE AND NO TILE MOVES: a tile with a mark takes Wanted too, into room already there.
        const places = () =>
          page.locator('.sets-tile').evaluateAll((els) =>
            els.map((el) => {
              const box = el.getBoundingClientRect()
              return [box.x, box.y, box.width, box.height].map(Math.round).join(' ')
            }),
          )
        await expect(page.locator('.sets-tile', { hasText: 'Wanted' }), 'control: the orders are still held').toHaveCount(0)
        const before = await places()
        release()
        await expect(page.locator('.sets-tile', { hasText: 'Wanted' }), 'control: the late orders mark the owed tiles').toHaveCount(3)
        await settleMotion(page)
        expect(await places(), 'a tile moved or grew when the orders arrived (x y width height)').toEqual(before)
        await sameRoom('after the orders')
      })

      test(`the set picker and the hide box are one width, at ${width} in ${theme}`, async ({ page }) => {
        await openSetsAt(page, MASTER_PAYLOAD, width, theme)
        const picker = (await page.locator('.sets-picker .bn-pick').boundingBox())!
        const hide = (await page.locator('.sets-controls .bn-hidetoggle').boundingBox())!
        expect(Math.abs(picker.width - hide.width), `the picker is ${picker.width} px and the hide box ${hide.width} px`).toBeLessThanOrEqual(1)
      })

      test(`when every card of a set is collected, one sentence holds the grid, and Show every card clears the filter, at ${width} in ${theme}`, async ({
        page,
      }) => {
        await openSetsAt(page, ALL_COLLECTED_PAYLOAD, width, theme)
        const tiles = page.locator('.sets-tile')
        await expect(tiles).toHaveCount(2)
        await expect(page.locator('.sets-header')).toContainText('2 of 2 in your master set')

        await page.locator('.sets-controls .bn-hidetoggle').click()
        await expect(tiles).toHaveCount(0)
        const grid = page.locator('.sets-grid')
        await expect(grid).toContainText('Every card of this set is in your master set.')
        await expect(grid.locator('.sets-empty')).toHaveCount(1)
        await expect(page).toHaveURL(/[?&]master=open(&|$)/)

        // TITLE CASE, exact: the control's name is part of what this case asserts.
        await page.getByRole('button', { name: 'Show Every Card', exact: true }).click()
        await expect(tiles).toHaveCount(2)
        await expect(page).not.toHaveURL(/[?&]master=/)
      })
    }
  }
})
