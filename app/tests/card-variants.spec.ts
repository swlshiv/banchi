// Protects: Two SKUs that differ only by set stay two distinguishable tiles in the name-to-variant chooser.
// Governs: D213
import { test, expect, type Page } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { sealEveryTest, expectSizedPhoto } from './shell'
import { card, group } from './cardFixtures'

/* THE NAME -> VARIANT CHOOSER, PROVEN ON THE OWNER'S OWN TWO COLLISIONS
 * (D213).
 *
 * `card-variants.spec.ts` exists apart from `inventory.spec.ts` because its fixture is the
 * point: two SKUs identical in name, number, rarity AND condition, with `set_hint` NULL on
 * both, differing only by `set` — the exact shape measured on the owner's real `Mind Rune`
 * (SKU 9139852 against 9277742) that made the chooser draw two tiles nobody could tell
 * apart. A fixture that gave the chooser an easier field (a populated `set_hint`, a
 * differing number) would prove nothing about the defect it was built to fix.
 *
 * EVERY ASSERTION HERE READS RENDERED TEXT, NEVER THE PROPS PASSED IN. A test that reads the
 * `SearchGroup` object proves the DATA differs; it does not prove the SCREEN shows it — and
 * that gap is the whole reason this task exists (the data always held the set, and the
 * screen never drew it before this item).
 *
 * THREE CASES, ONE FIXTURE:
 *   Mind Rune         two SKUs, set is the ONLY differentiator, set_hint null on both —
 *                     BROKEN before this item, and the case that matters most.
 *   Vanguard Armory    two SKUs, condition is the only differentiator — condition was
 *                     already drawn and already 100% populated on the real store, so this
 *                     is the "prove it already works" case, not a new code path.
 *   Solo Print         one SKU. A single-group search must behave exactly as it did before
 *                     this feature existed: no chooser, no extra press.
 *   Twin Set           two SKUs, TWO DIFFERENT CARD NAMES sharing one `set_hint` — the
 *                     regression case (2026-09-17): a set hint is a fact about the box, not
 *                     the card, and several different cards sharing one must never draw the
 *                     chooser. See `groupsAreSamePrinting` in `BoxBrowse.tsx`.
 */

const CARDS = {
  '1/1': card({ box: 1, index: 1, name: 'Mind Rune', number: 'R03a', sku: '9139852', condition: 'Near Mint Foil' }),
  '1/2': card({ box: 1, index: 2, name: 'Mind Rune', number: 'R03a', sku: '9277742', condition: 'Near Mint Foil' }),
  '1/3': card({ box: 1, index: 3, name: 'Vanguard Armory', number: '168/221', sku: '9035556', condition: 'Near Mint' }),
  '1/4': card({ box: 1, index: 4, name: 'Vanguard Armory', number: '168/221', sku: '9035561', condition: 'Near Mint Foil' }),
  '1/5': card({ box: 1, index: 5, name: 'Solo Print', number: '001', sku: '9000001', condition: 'Near Mint' }),
  '1/6': card({ box: 1, index: 6, name: 'Twin Alpha', number: '010', sku: '9000010', condition: 'Near Mint', setHint: 'TW01' }),
  '1/7': card({ box: 1, index: 7, name: 'Twin Beta', number: '011', sku: '9000011', condition: 'Near Mint', setHint: 'TW01' }),
}

const MIND_RUNE = [
  group({ sku: '9139852', name: 'Mind Rune', number: 'R03a', set: 'Spiritforged', rarity: 'Showcase', condition: 'Near Mint Foil', key: '1/1', box: 1, index: 1 }),
  group({ sku: '9277742', name: 'Mind Rune', number: 'R03a', set: 'Unleashed', rarity: 'Showcase', condition: 'Near Mint Foil', key: '1/2', box: 1, index: 2 }),
]

const VANGUARD_ARMORY = [
  group({ sku: '9035556', name: 'Vanguard Armory', number: '168/221', set: 'Origins', rarity: 'Rare', condition: 'Near Mint', key: '1/3', box: 1, index: 3 }),
  group({ sku: '9035561', name: 'Vanguard Armory', number: '168/221', set: 'Origins', rarity: 'Rare', condition: 'Near Mint Foil', key: '1/4', box: 1, index: 4 }),
]

const SOLO_PRINT = [
  group({ sku: '9000001', name: 'Solo Print', number: '001', set: 'Origins', rarity: 'Common', condition: 'Near Mint', key: '1/5', box: 1, index: 5 }),
]

/** Two DIFFERENT cards sharing one `set_hint` — the regression's own shape (the real `ME01`
 *  case has ~110 of these). `names` disagrees across the groups, which is exactly what
 *  `groupsAreSamePrinting` reads to tell this apart from `MIND_RUNE`/`VANGUARD_ARMORY` above. */
const TWIN_SET = [
  group({ sku: '9000010', name: 'Twin Alpha', number: '010', set: null, rarity: null, condition: 'Near Mint', key: '1/6', box: 1, index: 6, setHint: 'TW01' }),
  group({ sku: '9000011', name: 'Twin Beta', number: '011', set: null, rarity: null, condition: 'Near Mint', key: '1/7', box: 1, index: 7, setHint: 'TW01' }),
]

function searchAnswer(query: string): { query: string; groups: unknown[] } {
  const asked = query.trim().toLowerCase()
  if (asked === 'mind rune') return { query, groups: MIND_RUNE }
  if (asked === 'vanguard armory') return { query, groups: VANGUARD_ARMORY }
  if (asked === 'solo print') return { query, groups: SOLO_PRINT }
  if (asked === 'tw01') return { query, groups: TWIN_SET }
  return { query, groups: [] }
}

const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'

async function open(page: Page): Promise<void> {
  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }),
  )
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [] }) }),
  )
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: [
          {
            box: 1, bid: 1, name: null, sections: [], state: 'open', capacity: 100, fill: 7,
            next_index: 8, cards: 7, on_hand: 7, sold: 0, retired: 0, moved: 0, listed: 0,
            sections_detail: [{ section: 1, start: 1, end: 7, count: 7 }],
          },
        ],
      }),
    }),
  )
  await page.route(/\/inventory\/1$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: CARDS, listings: {} }),
    }),
  )
  await page.route(/\/search\?/, (route) => {
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(searchAnswer(asked)) })
  })
  // Inventory's Deleted boxes shelf reads the burial lines; this store has none.
  await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"departed":[]}' }))
  await page.route(/\/queues$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: [], parked: [] }) }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [], updated_at: null }) }),
  )

  await page.goto('/#/inventory')
  await settleFonts(page)
  await expect(page.locator('main').first()).toBeVisible()
}

sealEveryTest()

test.describe('the name -> variant chooser draws real collisions distinctly', () => {
  test('two SKUs identical but for set, with set_hint null on both, render as two tiles a person could tell apart', async ({ page }) => {
    await open(page)
    await page.getByPlaceholder('Search').fill('Mind Rune')

    const chooser = page.locator('.browse-variants')
    await expect(chooser).toBeVisible()
    const tiles = chooser.locator('.browse-variant-tile')
    await expect(tiles).toHaveCount(2)

    const texts = await tiles.allTextContents()
    expect(texts).toHaveLength(2)
    // THE ASSERTION THAT MATTERS: the two tiles' own rendered text must differ. Both cards
    // share a name, a number, a rarity and a condition — `set` is the only field that can
    // make these two sentences unequal, and `set_hint` is null on both, so a chooser that
    // fell back to it would draw the same blank on both rows and this would still fail.
    expect(texts[0]).not.toEqual(texts[1])
    expect(texts.join('\n')).toContain('Spiritforged')
    expect(texts.join('\n')).toContain('Unleashed')
  })

  test('each variant tile asks for the card crop', async ({ page }) => {
    await open(page)
    await page.getByPlaceholder('Search').fill('Mind Rune')

    const thumbs = page.locator('.browse-variants .browse-variant-photo img')
    await expect(thumbs.first()).toBeVisible()
    for (const thumb of await thumbs.all()) {
      await expect(thumb).toHaveAttribute('src', /[?&]crop=card(&|$)/)
      await expect(thumb).toHaveAttribute('loading', 'lazy')
      await expectSizedPhoto(thumb, 'a box picture')
    }
  })

  test('two SKUs identical but for condition render as two tiles — already correct, asserted rather than assumed', async ({ page }) => {
    await open(page)
    await page.getByPlaceholder('Search').fill('Vanguard Armory')

    const chooser = page.locator('.browse-variants')
    await expect(chooser).toBeVisible()
    const tiles = chooser.locator('.browse-variant-tile')
    await expect(tiles).toHaveCount(2)

    const texts = await tiles.allTextContents()
    expect(texts[0]).not.toEqual(texts[1])
    expect(texts.join('\n')).toContain('Near Mint Foil')
    expect(texts.join('\n')).toContain('Near Mint')
  })

  test('a single printing draws no chooser at all — unchanged from before this item', async ({ page }) => {
    await open(page)
    await page.getByPlaceholder('Search').fill('Solo Print')

    await expect(page.locator('.browse-variants')).toHaveCount(0)
    // It drops straight into the walk: the hero card for the one match is on screen with
    // no extra press.
    await expect(page.getByRole('heading', { name: 'Solo Print' })).toBeVisible()
  })

  test('a set hint shared by two different cards draws no chooser — the walk stays as it was', async ({ page }) => {
    await open(page)
    await page.getByPlaceholder('Search').fill('TW01')

    // THE REGRESSION: `results.groups.length > 1` used to be the whole test, and two SKUs
    // sharing nothing but a set hint would draw the chooser and swallow the walk underneath
    // it (`app/tests/inventory.spec.ts`'s `ME01` cases, at real scale — ~110 groups there).
    await expect(page.locator('.browse-variants')).toHaveCount(0)

    // Both matched cards are directly in the walk, not behind a pick.
    await expect(page.locator('.browse-row', { hasText: 'Twin Alpha' })).toBeVisible()
    await expect(page.locator('.browse-row', { hasText: 'Twin Beta' })).toBeVisible()
  })

  test('a set hint shared by two different cards opens no pick on Enter — the walk stays as it was', async ({ page }) => {
    // A copy of the case above with an Enter press. A set hint is a fact about the box, so
    // Enter on it must open no "Which Card?" pick either.
    await open(page)
    const answered = page.waitForResponse(/\/search\?/)
    await page.getByPlaceholder('Search').fill('TW01')
    await answered
    // Scope before subject: both matched cards are in the walk when Enter is pressed.
    await expect(page.locator('.browse-row', { hasText: 'Twin Alpha' })).toBeVisible()
    await expect(page.locator('.browse-row', { hasText: 'Twin Beta' })).toBeVisible()

    await page.keyboard.press('Enter')

    await expect(
      page.getByRole('listbox', { name: 'Which Card?', exact: true }),
      'Enter on a set hint shared by two cards must open no pick',
    ).toHaveCount(0)
    await expect(page.locator('.browse-variants')).toHaveCount(0)
    await expect(page.locator('.browse-row', { hasText: 'Twin Alpha' })).toBeVisible()
    await expect(page.locator('.browse-row', { hasText: 'Twin Beta' })).toBeVisible()
  })

  test('the box rail says a match is pending, not "No match", while the chooser awaits a pick (owner report, 2026-09-28)', async ({
    page,
  }) => {
    // THE OWNER'S REPORT: a search for a card's full name answered "no searches found".
    // MEASURED CAUSE: `activeGroups` (BoxBrowse.tsx) is deliberately EMPTY_GROUPS while a
    // multi-printing chooser awaits a pick — on purpose, so a box is a no-op to enter before
    // one — but the rail's own box count and each box's meta text read `activeGroups` too,
    // so a real match (both `Mind Rune` copies are in Box 1) drew as "0 of 1 box" and
    // "No match". `do_search`/`kit/match.ts` themselves are not the cause: they answer the
    // SAME two groups for the full name and for a truncated one alike (verified against the
    // real Riftbound fixture, both at a handful of cards and at its full ~10,000 rows).
    await open(page)
    await page.getByPlaceholder('Search').fill('Mind Rune')

    const chooser = page.locator('.browse-variants')
    await expect(chooser).toBeVisible()

    await expect(page.getByText('1 of 1 box', { exact: false })).toBeVisible()
    await expect(page.locator('.browse-boxcell', { hasText: 'No match' })).toHaveCount(0)
    await expect(page.locator('.browse-boxcell', { hasText: 'pick a printing' })).toBeVisible()
  })
})

/* THE "N printings · change" CHIP (owner report). Three printings of Dredge Up over two
 * boxes. The chip in the card pane must lead back to the chooser, whether the operator
 * walked away by picking a box-list card or by nothing at all. */
const ALPHA = group({ sku: '7001', name: 'Dredge Up', number: '044', set: 'Alpha Set', rarity: 'Rare', condition: 'Near Mint', key: '1/1', box: 1, index: 1 })
ALPHA.copies.push(group({ sku: '7001', name: 'Dredge Up', number: '044', set: 'Alpha Set', rarity: 'Rare', condition: 'Near Mint', key: '2/2', box: 2, index: 2 }).copies[0]!)
const DREDGE = [
  ALPHA,
  group({ sku: '7002', name: 'Dredge Up', number: '044', set: 'Beta Set', rarity: 'Rare', condition: 'Near Mint', key: '1/2', box: 1, index: 2 }),
  group({ sku: '7003', name: 'Dredge Up', number: '044', set: 'Gamma Set', rarity: 'Rare', condition: 'Near Mint', key: '2/1', box: 2, index: 1 }),
]
const DREDGE_CARDS = {
  1: {
    '1/1': card({ box: 1, index: 1, name: 'Dredge Up', number: '044', sku: '7001', condition: 'Near Mint' }),
    '1/2': card({ box: 1, index: 2, name: 'Dredge Up', number: '044', sku: '7002', condition: 'Near Mint' }),
  },
  2: {
    '2/1': card({ box: 2, index: 1, name: 'Dredge Up', number: '044', sku: '7003', condition: 'Near Mint' }),
    '2/2': card({ box: 2, index: 2, name: 'Dredge Up', number: '044', sku: '7001', condition: 'Near Mint' }),
  },
} as Record<number, Record<string, unknown>>

/* Same query, two cards: a prefix that names Dredge Up twice and Dredger once. */
const DREDGE_MIXED = [
  DREDGE[0],
  DREDGE[1],
  group({ sku: '7100', name: 'Dredger', number: '051', set: 'Alpha Set', rarity: 'Common', condition: 'Near Mint', key: '2/1', box: 2, index: 1 }),
]

async function openDredge(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(/\/photo\/\d+\/\d+/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
  await page.route(/\/pipeline\/runs$/, (r) => r.fulfill(json({ runs: [] })))
  await page.route(/\/boxes(\?.*)?$/, (r) =>
    r.fulfill(
      json({
        boxes: [1, 2].map((box) => ({
          box, bid: box, name: null, sections: [], state: 'open', capacity: 100,
          fill: 2, next_index: 3, cards: 2,
          on_hand: 2, sold: 0, retired: 0, moved: 0, listed: 0,
          sections_detail: [{ section: 1, start: 1, end: 2, count: 2 }],
        })),
      }),
    ),
  )
  await page.route(/\/inventory\/(\d+)$/, (r) => {
    const box = Number(/inventory\/(\d+)$/.exec(r.request().url())![1])
    return r.fulfill(json({ version: 2, cards: DREDGE_CARDS[box] ?? {}, listings: {} }))
  })
  await page.route(/\/search\?/, (r) => {
    const q = new URL(r.request().url()).searchParams.get('q') ?? ''
    const asked = q.trim().toLowerCase()
    // The copies panel re-searches by the picked SKU; answer with that printing's group.
    const bySku = [...DREDGE, ...DREDGE_MIXED].filter((g) => g?.sku === q.trim())
    return r.fulfill(json({ query: q, groups: asked === 'dred' ? DREDGE : asked === 'dredg' || asked === 'dredger' ? DREDGE_MIXED : bySku.slice(0, 1) }))
  })
  await page.route(/\/graveyard(\?.*)?$/, (r) => r.fulfill(json({ departed: [] })))
  await page.route(/\/queues$/, (r) => r.fulfill(json({ review: [], parked: [] })))
  await page.route(/\/orders$/, (r) => r.fulfill(json({ orders: [], updated_at: null })))
  await page.goto('/#/inventory')
  await settleFonts(page)
  await expect(page.locator('main').first()).toBeVisible()
}

for (const width of [1440, 820]) {
  test.describe(`the printings chip leads back to the chooser at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    async function pickAndWalk(page: Page): Promise<void> {
      await openDredge(page)
      await page.getByPlaceholder('Search').fill('dred')
      await expect(page.locator('.browse-variants-lede')).toHaveText('3 printings match.')
      await page.locator('.browse-variant-tile').first().click()
      await expect(page.getByRole('heading', { name: 'Dredge Up' })).toBeVisible()
    }
    async function pressChange(page: Page): Promise<void> {
      await page.getByRole('button', { name: /3 printings/ }).click()
      await expect(page.locator('.browse-variants-lede')).toHaveText('3 printings match.')
      await expect(page.locator('.browse-variant-tile')).toHaveCount(3)
      await expect(page.locator('.browse-variants').locator(':focus').or(page.locator('.browse-variants:focus-within'))).toHaveCount(1)
      await page.locator('.browse-variant-tile').nth(2).click()
      await expect(page.locator('.browse-variants')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Dredge Up' })).toBeVisible()
      await expect(page.locator('.browse-side')).toContainText('7003') // the pane draws the SKU, not the set
    }

    test('no row selected by hand: change shows the chooser', async ({ page }) => {
      await pickAndWalk(page)
      await pressChange(page)
    })

    test('a box-list card selected by hand: change still shows the chooser', async ({ page }) => {
      await pickAndWalk(page)
      await page.locator('.browse-boxcell', { hasText: 'Box 2' }).click()
      await page.locator('.browse-row', { hasText: 'Dredge Up' }).last().click()
      await pressChange(page)
    })
  })
}

test('with several different cards matching, the chip says matches and opens the picker, exact name first', async ({ page }) => {
  // OWNER'S RULING: more than one match means "change" opens the same picker as finishes and
  // sets, listing every match, different cards included, the exact name first. The chip may
  // not call different cards "printings". Today the chip is dead here (`groupsAreSamePrinting`
  // keeps `chooserActive` false) and says "printings".
  await openDredge(page)
  const answered = page.waitForResponse(/\/search\?/)
  await page.getByPlaceholder('Search').fill('dredger')
  await answered
  await page.waitForTimeout(500) // keep: half second settle, no loading marker
  const chip = page.getByRole('button', { name: /3 matches/ })
  await expect(chip).toBeVisible()
  await expect(page.getByText('printings', { exact: false })).toHaveCount(0)
  await chip.click()
  const tiles = page.locator('.browse-variants .browse-variant-tile')
  await expect(tiles).toHaveCount(3)
  await expect(tiles.first()).toContainText('Dredger')
  await expect(page.locator('.browse-variants:focus-within')).toHaveCount(1)
  await tiles.nth(1).click()
  await expect(page.locator('.browse-variants')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Dredge Up' })).toBeVisible()
})

/* A BARE NUMBER TIES FIVE DIFFERENT CARDS AT RANK 0 (owner's ruling). "109" is the exact
 * number of four Riftbound cards (box 1) and one Pokemon card (box 2, the bigger pile, which
 * the screen used to open by itself). More than one different card at the top rank opens the
 * picker and no box until a pick; each tile names its set and its game. A top tier of one
 * card still lands as it does today. */
const TIE_SETS: Array<[string, string, string, string, string, number]> = [
  // sku, name, number_display, set, game, box
  ['8101', 'Akshan', '109/221', 'Origins', 'riftbound', 1],
  ['8102', 'Blood Rose', '109/219', 'Spiritforged', 'riftbound', 1],
  ['8103', 'Dr. Mundo', '109/298', 'Unleashed', 'riftbound', 1],
  ['8104', 'Illaoi', '109/166', 'Origins Proving Grounds', 'riftbound', 1],
  ['8105', 'Yungoos', '109/163', 'Guardians Rising', 'pokemon', 2],
]
const TIE_GROUPS = TIE_SETS.map(([sku, name, nd, set, game, box], i) => ({
  ...group({ sku, name, number: nd.split('/')[0]!, set, rarity: 'Common', condition: 'Near Mint', key: `${box}/${i + 1}`, box, index: i + 1 }),
  game, // the new wire field on every search group; the tile reads it
  number_display: nd,
  rank: 0,
}))
// A control: one top-rank card, then a weaker tier.
const LONE_TOP = [
  { ...TIE_GROUPS[4]!, rank: 0 },
  { ...TIE_GROUPS[0]!, rank: 3 },
  { ...TIE_GROUPS[1]!, rank: 3 },
]
const TIE_CARDS = (box: number) =>
  Object.fromEntries(
    TIE_SETS.map(([sku, name, nd, , game, b], i) => [
      `${b}/${i + 1}`,
      { ...card({ box: b, index: i + 1, name, number: nd.split('/')[0]!, sku, condition: 'Near Mint' }), game, printed_total: nd.split('/')[1] },
    ]).filter(([k]) => String(k).startsWith(`${box}/`)),
  )

async function openTie(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(/\/photo\/\d+\/\d+/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
  await page.route(/\/pipeline\/runs$/, (r) => r.fulfill(json({ runs: [] })))
  await page.route(/\/boxes(\?.*)?$/, (r) =>
    r.fulfill(
      json({
        boxes: [1, 2].map((box) => ({
          box, bid: box, name: null, sections: [], state: 'open', capacity: 100,
          fill: box === 1 ? 4 : 5, next_index: 6, cards: box === 1 ? 4 : 5,
          on_hand: box === 1 ? 4 : 5, sold: 0, retired: 0, moved: 0, listed: 0,
          sections_detail: [{ section: 1, start: 1, end: 5, count: box === 1 ? 4 : 5 }],
        })),
      }),
    ),
  )
  await page.route(/\/inventory\/(\d+)$/, (r) => {
    const box = Number(/inventory\/(\d+)$/.exec(r.request().url())![1])
    return r.fulfill(json({ version: 2, cards: TIE_CARDS(box), listings: {} }))
  })
  await page.route(/\/search\?/, (r) => {
    const q = (new URL(r.request().url()).searchParams.get('q') ?? '').trim()
    const bySku = TIE_GROUPS.filter((g) => g.sku === q)
    return r.fulfill(json({ query: q, groups: q === '109' ? TIE_GROUPS : q === '109/163' ? LONE_TOP : bySku.slice(0, 1) }))
  })
  await page.route(/\/graveyard(\?.*)?$/, (r) => r.fulfill(json({ departed: [] })))
  await page.route(/\/queues$/, (r) => r.fulfill(json({ review: [], parked: [] })))
  await page.route(/\/orders$/, (r) => r.fulfill(json({ orders: [], updated_at: null })))
  await page.goto('/#/inventory')
  await settleFonts(page)
  await expect(page.locator('main').first()).toBeVisible()
}

for (const width of [1440, 820]) {
  test.describe(`a tie at the top rank opens the picker at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('five cards tie: picker lists all with set and game, no box or pane until a pick', async ({ page }) => {
      await openTie(page)
      await page.getByPlaceholder('Search').fill('109')

      const tiles = page.locator('.browse-variants .browse-variant-tile')
      await expect(tiles).toHaveCount(5)
      for (const [, name, nd, set, game] of TIE_SETS) {
        const tile = tiles.filter({ hasText: name })
        await expect(tile).toContainText(nd)
        await expect(tile).toContainText(set)
        await expect(tile).toContainText(game === 'pokemon' ? 'Pokémon' : 'Riftbound')
      }
      // No box opened, no card pane drawn, focus inside the picker.
      await expect(page.locator('.browse-row')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Yungoos' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Akshan' })).toHaveCount(0)
      // The owner is still typing: an automatic picker never takes focus (only "change" does).
      const search = page.getByPlaceholder('Search')
      await expect(search).toBeFocused()
      await expect(search).toHaveValue('109')
      await expect(page.locator('.browse-variants:focus-within')).toHaveCount(0)
      await page.keyboard.type('/1')
      await expect(search).toBeFocused()
      await expect(search).toHaveValue('109/1')
      await search.fill('109')
      await expect(tiles).toHaveCount(5)

      await tiles.filter({ hasText: 'Illaoi' }).click()
      await expect(page.locator('.browse-variants')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Illaoi' })).toBeVisible()
      await expect(page.locator('.browse-side')).toContainText('8104')
      await expect(page.locator('.browse-row', { hasText: 'Illaoi' })).toBeVisible()
    })

    test('control: one top-rank card still opens its box directly', async ({ page }) => {
      await openTie(page)
      await page.getByPlaceholder('Search').fill('109/163')

      await expect(page.locator('.browse-variants')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Yungoos' })).toBeVisible()
      await expect(page.locator('.browse-row', { hasText: 'Yungoos' })).toBeVisible()
    })
  })
}
