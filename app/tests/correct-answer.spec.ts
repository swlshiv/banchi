// Protects: The "this answer was wrong" listing-correction control is reachable on Inventory and sends the correction.
// Governs: D77, D252
import { test, expect, type Page, type Route } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { sealEveryTest } from './shell'

/* THE LISTING-CORRECTION CONTROL — D252, asserted where nothing else can
 * reach it. `app/src/CardHero.tsx:ListingCorrection` is the one control the owner's ruling
 * asked for: "a 'this answer was wrong' press on Review and inventory." This file is the
 * `#/inventory` half — `CLAUDE.md`'s hard rule again, "a route is not a feature... nothing is
 * built until it is reachable from a screen."
 *
 * ITS OWN MINIMAL BOOT, NOT `inventory.spec.ts`'s. That file's `open()` is a module-private
 * helper built for its own ~150 cases; importing a `.spec.ts` file would re-run every `test()`
 * it registers as a module side effect, so this file stubs the small slice of the shell and the
 * walk that one selected, identified card needs to render — one box, one card (`Thievul`,
 * `8937370`, identified — the same fixture card `inventory.spec.ts` uses), auto-selected on
 * arrival exactly as that file's own cases assert it is.
 *
 * EVERYTHING IS STUBBED AND THE REAL STORE IS NEVER TOUCHED, `inventory.spec.ts`'s own rule:
 * every route is intercepted, including `POST /inventory/2/1/correct` — issuing a real one would
 * put this fixture's SKU into the owner's inventory.
 */

const VIEW_ROUTE = '/#/inventory'

const CARD = {
  box: 2,
  index: 1,
  label: 'Box 2, Section 1, Card 1',
  section: 1,
  card: 1,
  place: {
    located: true,
    label: 'Box 2, Section 1, Card 1',
    box: 2,
    index: 1,
    slot: 1,
    section: 1,
    card: 1,
    box_name: 'ME01 commons',
    section_start: 1,
    section_end: 2,
    box_total: 2,
    fraction: 0,
    neighbors: null,
    section_gaps: 0,
  },
  photo: 'photos/2/1.jpg',
  photo_sha256: null,
  photo_reclaimed_at: null,
  set_hint: 'ME01',
  metadata_finish: 'normal',
  game: 'pokemon',
  set_name: null,
  rarity: null,
  rarity_claim: null,
  note: null,
  captured_at: '2026-08-22T12:34:00+00:00',
  capture_id: 'cap-1',
  name: 'Thievul',
  number: '090',
  printed_total: '132',
  number_display: '090/132',
  confidence: null,
  sku: '8937370',
  condition: 'Near Mint',
  state: 'identified',
  state_at: '2026-08-22T12:34:00+00:00',
  retire_reason: null,
  run: null,
}

const BOXES = {
  boxes: [
    {
      box: 2,
      name: 'ME01 commons',
      sections: [1],
      state: 'open',
      capacity: null,
      fill: 1,
      next_index: 2,
      cards: 1,
      on_hand: 1,
      sold: 0,
      retired: 0,
      moved: 0,
      listed: 0,
      sections_detail: [{ section: 1, start: 1, end: 2, count: 1 }],
    },
  ],
}

const GAMES = {
  games: [{ key: 'pokemon', display: 'Pokémon', located: true, products: [] }],
  default: 'pokemon',
}

/** The row `POST /inventory/2/1/correct` hands back once a catalog row is chosen — one member
 *  of `CorrectResult` (`types.ts`), the shape `CardHero.tsx:ListingCorrection` reads. */
function correctedBody() {
  return {
    position: '2/1',
    box: 2,
    index: 1,
    undone: false,
    sku: '8925897',
    condition: 'Near Mint',
    previous_sku: '8937370',
    released: { pushed: 1 },
    restores_to: { sku: '8937370', condition: 'Near Mint', set_name: null, rarity: null, name: 'Thievul' },
    card: { ...CARD, sku: '8925897', name: 'Adaptatron' },
  }
}

function undoneBody() {
  return {
    position: '2/1',
    box: 2,
    index: 1,
    undone: true,
    sku: '8937370',
    condition: 'Near Mint',
    restores_to: null,
    card: { ...CARD },
  }
}

/** `more` registers a case's own routes before the page loads, so they answer the first reads too. */
async function open(page: Page, card: Record<string, unknown> = CARD, more: () => Promise<void> = async () => {}): Promise<void> {
  await page.route(/\/status$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        captures_root: 'captures',
        store: 'inventory/store.sqlite',
        store_exists: true,
        cards: 1,
        states: {},
        queues: { review: 0, parked: 0 },
        next_index: {},
      }),
    })
  })
  await page.route(/\/orders$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ summary: 'no orders', orders: [], resolution: { orders: [], counts: {} } }),
    })
  })
  await page.route(/\/games$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GAMES) })
  })
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BOXES) })
  })
  await page.route(/\/search\?/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ q: '', groups: [] }),
    })
  })
  await page.route(/\/inventory\/\d+$/, async (route) => {
    const request = route.request()
    if (request.method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: { '2/1': card }, boxes: {}, listings: {} }),
    })
  })
  await page.route(/\/inventory$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: { '2/1': card }, boxes: {}, listings: {} }),
    })
  })
  await page.route(/\/pipeline\/runs\/[^/]+\/pricing$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) })
  })
  await page.route(/\/pipeline\/runs$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [] }) })
  })
  // Inventory's Deleted boxes shelf reads the burial lines; this store has none.
  await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"departed":[]}' }))
  await page.route(/\/queues$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ review: [], parked: [] }),
    })
  })
  await page.route(/\/photo\/(by-card\/[0-9a-f]+|\d+\/\d+)/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
    })
  })

  await more()
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(page.locator('.browse-hero-name')).toHaveText('Thievul')
}

sealEveryTest()

test('the listing-correction control is reachable on #/inventory for a card not in any queue', async ({
  page,
}) => {
  await open(page)

  // D77's own search, reused rather than a second lookup — `GET /review/<box>/<index>/catalog`,
  // stubbed as it would answer for a card in no queue at all (card.run is irrelevant here: the
  // server re-reads its own export, and this test asserts the CLIENT reaches the route, not the
  // export logic T7 already covers).
  let catalogQueries: string[] = []
  await page.route(/\/review\/2\/1\/catalog\?/, async (route) => {
    catalogQueries.push(new URL(route.request().url()).searchParams.get('q') ?? '')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        index: 1,
        game: 'riftbound',
        query: '',
        rows: [
          { sku: '8925897', name: 'Adaptatron', set: 'Origins', number: '056/298', condition: 'Near Mint', market: '0.12' },
        ],
        found: 1,
        truncated: false,
      }),
    })
  })

  let corrected: { method: string; body: unknown } | null = null
  let undone: { method: string; body: unknown } | null = null
  await page.route(/\/inventory\/2\/1\/correct$/, async (route) => {
    const request = route.request()
    const body = request.postDataJSON() as { undo?: boolean; sku?: string }
    if (body?.undo === true) {
      undone = { method: request.method(), body }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(undoneBody()) })
    } else {
      corrected = { method: request.method(), body }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(correctedBody()) })
    }
  })

  // The control sits beside the card's identity, inside the Details disclosure this file's
  // sibling already asserts is on screen without a click at desktop width.
  /* D252's words. The card's own menu already has a control named Correct, and two controls never share one name. */
  await expect(page.getByRole('button', { name: 'Correct', exact: true }), 'the listing button shares its name with the card menu item').toHaveCount(0)
  const wrongCard = page.getByRole('button', { name: /^wrong card\?$/i })
  await expect(wrongCard).toBeVisible()
  await wrongCard.click()

  // Opening the panel fires the empty-query suggestion, D77's arriving-at-the-card case.
  await expect.poll(() => catalogQueries.length).toBeGreaterThan(0)
  await expect(page.getByText('Adaptatron')).toBeVisible()

  await page.getByRole('button', { name: /Adaptatron/ }).click()

  await expect.poll(() => corrected).not.toBeNull()
  expect((corrected as unknown as { body: { sku: string } }).body.sku).toBe('8925897')

  // The receipt, with Undo — `Inventory.tsx`'s own toast shape, reused.
  const toast = page.locator('.bn-toast', { hasText: 'Card corrected' })
  await expect(toast).toBeVisible()
  await expect(toast).toContainText('8937370')
  await expect(toast).toContainText('8925897')
  await expect(toast, 'the corrected toast does not say where the card is').toContainText('Box 2, Section 1, Card 1')
  /* The panel reads the card again by itself, and the screen has no button named reload. */
  /* The note alone: the list of copies draws its own warning over this case's empty search. */
  const note = page.locator('.card-correction-note')
  await expect(note).toContainText('SKU 8925897')
  await expect(note, 'the note still tells the person to reload').not.toContainText(/\breload\b/i)

  await toast.getByRole('button', { name: 'Undo' }).click()

  await expect.poll(() => undone).not.toBeNull()
  expect((undone as unknown as { body: { undo: boolean } }).body.undo).toBe(true)
  const undoneToast = page.locator('.bn-toast', { hasText: 'Correction undone' })
  await expect(undoneToast).toBeVisible()
  // The body names the place from the card's own label, never the box and store index alone.
  await expect(undoneToast).toContainText('Box 2, Section 1, Card 1 — back to 8937370')
  await expect(undoneToast).not.toContainText('Box 2, Card 1')
})

test('a card stood down on Review says it is not sent, and Bring Back to Review takes the stand-down back', async ({ page }) => {
  await open(page, { ...CARD, stood_down: true })
  const sent: { method: string; body: unknown }[] = []
  await page.route(/\/review\/2\/1\/stand-down$/, async (route) => {
    const request = route.request()
    sent.push({ method: request.method(), body: request.postDataJSON() })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ position: '2/1', box: 2, index: 1, stood_down: false, undone: true }) })
  })

  await expect(page.locator('.browse-hero-sub').getByText('Closed on Review', { exact: true })).toBeVisible()

  const note = page.locator('.card-stood-down')
  await expect(note).toContainText('Not sent until you bring it back.')
  const back = note.getByRole('button', { name: 'Bring Back to Review' })
  await back.click()

  await expect(note).toContainText('This card is waiting on Review again.')
  await expect(back).toBeDisabled()
  /* The read still says stood down, so only what the press learned can take the head's pill off. */
  await expect(page.locator('.browse-hero-sub').getByText('Closed on Review', { exact: true }), 'the head pill stayed after Bring Back').toHaveCount(0)
  expect(sent).toEqual([{ method: 'POST', body: expect.objectContaining({ undo: true }) }])
})

/* A Bring Back with no answer may have written; only a refusal says that the card was not brought back. */
for (const [how, fail, title] of [
  ['a 502', (route: Route) => route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }), 'The store did not confirm the return to Review'],
  ['a dropped connection', (route: Route) => route.abort(), 'The store did not confirm the return to Review'],
  [
    'a refusal',
    (route: Route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'card_changed', message: 'Nothing was changed.' } }) }),
    'The card was not brought back',
  ],
] as const) {
  test(`Bring Back to Review that meets ${how} says what the store knows`, async ({ page }) => {
    await open(page, { ...CARD, stood_down: true })
    await page.route(/\/review\/2\/1\/stand-down$/, fail)
    const back = page.locator('.card-stood-down').getByRole('button', { name: 'Bring Back to Review' })

    await back.click()

    await expect(page.locator('.bn-toast-title')).toHaveText(title)
    await expect(back).toBeEnabled()
  })
}

test('Bring Back to Review in a stale tab says that the card is no longer closed, then draws what it is now', async ({ page }) => {
  await open(page, { ...CARD, stood_down: true })
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let refused = false
  await page.route(/\/review\/2\/1\/stand-down$/, async (route) => {
    refused = true
    const error = { code: 'not_stood_down', message: 'Box 2, Section 1, Card 1 is already waiting in its queue.' }
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error }) })
  })
  /* The read after the press is held, so the block is seen before the fresh card replaces it. */
  await page.route(/\/inventory(\/\d+)?$/, async (route) => {
    if (route.request().method() !== 'GET' || !refused) return route.fallback()
    await held
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 3, cards: { '2/1': CARD }, boxes: {}, listings: {} }) })
  })
  const note = page.locator('.card-stood-down')
  const back = note.getByRole('button', { name: 'Bring Back to Review' })
  const pill = page.locator('.browse-hero-sub').getByText('Closed on Review', { exact: true })
  await expect(pill).toBeVisible()

  await back.click()

  await expect(note).toContainText('This card is no longer closed on Review.')
  await expect(back).toBeDisabled()
  await expect(pill, 'the head pill stayed while the block said the card is no longer closed').toHaveCount(0)

  release()

  await expect(note).toHaveCount(0)
  await expect(pill).toHaveCount(0)
})

/* THE DETAILS PANE STANDS WHILE THE WALK MOVES, so what its correction control holds for one card is never drawn for the next. */
const SECOND = {
  ...CARD,
  index: 2,
  card: 2,
  label: 'Box 2, Section 1, Card 2',
  place: { ...CARD.place, index: 2, slot: 2, card: 2, label: 'Box 2, Section 1, Card 2', fraction: 1 },
  photo: 'photos/2/2.jpg',
  capture_id: 'cap-2',
  name: 'Inteleon',
  sku: '8937373',
}

async function openTwoCards(page: Page) {
  await open(page, CARD, async () => {
    await page.route(/\/inventory(\/\d+)?$/, (route) =>
      route.request().method() !== 'GET'
        ? route.fallback()
        : route.fulfill({ json: { version: 2, cards: { '2/1': CARD, '2/2': SECOND }, boxes: {}, listings: {} } }),
    )
    await page.route(/\/review\/2\/1\/catalog\?/, (route) =>
      route.fulfill({
        json: { box: 2, index: 1, game: 'riftbound', query: '', rows: [{ sku: '8925897', name: 'Adaptatron', set: 'Origins', number: '056/298', condition: 'Near Mint', market: '0.12' }], found: 1, truncated: false },
      }),
    )
    await page.route(/\/inventory\/2\/1\/correct$/, (route) => route.fulfill({ json: correctedBody() }))
  })
}

async function walkToSecond(page: Page) {
  await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
  await expect(page.locator('.browse-hero-name')).toHaveText('Inteleon')
}

test('a search for the right card opened on one card is not left open on the next, where a pick would rewrite it', async ({ page }) => {
  await openTwoCards(page)
  await page.getByRole('button', { name: 'Wrong card?' }).click()
  await expect(page.getByRole('button', { name: /Adaptatron/ })).toBeVisible()

  await walkToSecond(page)

  await expect(page.locator('.card-correction').getByRole('button', { name: /Adaptatron/ }), 'the rows found for the first card are offered on this one').toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Wrong card?' })).toBeVisible()
})

test('a corrected card does not lend its new name and SKU to the next card', async ({ page }) => {
  await openTwoCards(page)
  await page.getByRole('button', { name: 'Wrong card?' }).click()
  await page.getByRole('button', { name: /Adaptatron/ }).click()
  await expect(page.locator('.card-correction-note')).toContainText('SKU 8925897')

  await walkToSecond(page)

  await expect(page.locator('.card-correction'), 'this card is said to be the one just corrected').not.toContainText(/Adaptatron|8925897/)
  await expect(page.getByRole('button', { name: 'Wrong card?' })).toBeVisible()
})

/* A CORRECTION MOVES THE CARD TO ANOTHER SET, AND THE HEAD IS READ AGAIN. The server's correction writes the new SKU, name,
 * number and `set_name`, and leaves `set_hint`, the claim typed at the shutter. */
const BEFORE = { ...CARD, set_hint: 'SV9', set_name: 'Journey Together' }
const AFTER = { ...BEFORE, sku: '8925897', name: 'Adaptatron', number: '056', printed_total: '298', number_display: '056/298', set_name: 'Origins' }

const groupOf = (card: typeof BEFORE) => ({
  sku: card.sku,
  names: [card.name],
  number: card.number,
  printed_total: card.printed_total,
  game: card.game,
  number_display: card.number_display,
  set_hint: card.set_hint,
  set: card.set_name,
  rarity: null,
  condition: card.condition,
  listed: { pushed: 0, staged: 0, live: 0 },
  sold_here: 0,
  live_as_of: null,
  on_hand: 1,
  listable: 1,
  rank: 0,
  copies: [{ key: '2/1', state: 'identified', state_at: card.state_at, has_photo: true, capture_id: 'cap-1', cid: null, place: card.place }],
})

/** Opens the card, and corrects it with the reads answering as the store would: the card's new row, and a search that finds
 *  it under its new SKU alone. `box` holds the box read after the write. */
async function correctAcrossSets(page: Page, box: () => Promise<void>): Promise<{ searched: string[] }> {
  let corrected = false
  const searched: string[] = []
  await open(page, BEFORE, async () => {
    await page.route(/\/search\?/, async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q') ?? ''
      const card = corrected ? AFTER : BEFORE
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ query: q, groups: q === card.sku ? [groupOf(card)] : [] }) })
      if (corrected) searched.push(q)
    })
    await page.route(/\/inventory(\/\d+)?$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      if (corrected) await box()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: corrected ? 3 : 2, cards: { '2/1': corrected ? AFTER : BEFORE }, boxes: {}, listings: {} }),
      })
    })
    await page.route(/\/review\/2\/1\/catalog\?/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ box: 2, index: 1, game: 'riftbound', query: 'Thievul', rows: [{ sku: AFTER.sku, name: AFTER.name, set: 'Origins', number: '056/298', condition: 'Near Mint', market: '0.12' }], found: 1, truncated: false }),
      }),
    )
    await page.route(/\/inventory\/2\/1\/correct$/, async (route) => {
      corrected = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...correctedBody(), card: AFTER }) })
    })
  })
  /* The old card's search has answered and nothing warns, so a warning from here on is the correction's. */
  await expect(page.locator('.card-locations').first()).toBeVisible()
  await expect(page.getByText('The search did not return')).toHaveCount(0)
  await page.evaluate(() => {
    ;(window as unknown as { warned?: boolean }).warned = false
  })
  await page.getByRole('button', { name: 'Wrong card?' }).click()
  await page.getByRole('button', { name: /Adaptatron/ }).click()
  return { searched }
}

test('after a correction the head of the card does not show the old set beside the new name', async ({ page }) => {
  await correctAcrossSets(page, async () => {})

  await expect(page.locator('.browse-hero-name')).toHaveText('Adaptatron')
  await expect(page.locator('.browse-hero-parts')).toContainText('056/298')
  await expect(page.locator('.browse-hero-parts'), 'the head shows the set the card was corrected out of').not.toContainText('SV9')
})

test('after a correction the search never says that it did not return the card', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.textContent?.includes('The search did not return')) (window as unknown as { warned?: boolean }).warned = true
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
  /* The box read is the slower of the two, so the search of the old SKU answers first. */
  const { searched } = await correctAcrossSets(page, () => held)

  await expect.poll(() => searched.length, 'the write was followed by no search').toBeGreaterThan(0)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  release()
  await expect(page.locator('.browse-hero-name')).toHaveText('Adaptatron')
  await expect.poll(() => searched).toContain(AFTER.sku)

  expect(await page.evaluate(() => (window as unknown as { warned?: boolean }).warned ?? false), 'the warning was drawn').toBe(false)
})
