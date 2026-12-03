// Protects: Enter on an inventory search that names two or more different cards opens a "Which Card?" pick. Choosing a card narrows the box to that card's rows, and Show All or Escape keeps every card.
// Governs: D213
import { test, expect, type Page } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { sealEveryTest } from './shell'
import { card, group } from './cardFixtures'

/* THE WHICH-CARD PICK, PROVEN THROUGH THE KEYBOARD AND THE SCREEN (D213's chooser, extended).
 *
 * A search for "rengar" matches two DIFFERENT cards: Rengar, Unseen (two SKUs, the plain
 * printing and "(Alternate Art)") and Rengar, Pouncing. Enter in the search field opens a
 * listbox named "Which Card?": one option per distinct card, then "Show All". A distinct card
 * folds the trailing "(...)" qualifier, so Unseen's two SKUs are ONE option, not two.
 *
 * THE CASES NEVER ASSUME AN OPTION ORDER. Option names are read off the rendered options, and
 * "first" means the first option drawn. ACTIVE is proved by what Enter does next, never by an
 * ARIA attribute: the contract does not say how the active option is exposed.
 *
 * EVERY ASSERTION READS RENDERED TEXT AND ROWS, NEVER THE PROPS. A test that reads the
 * `SearchGroup` objects proves the data differs; it does not prove the screen draws the pick.
 */

type CardName = 'Rengar, Unseen' | 'Rengar, Pouncing'

const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'

const CARDS = {
  '1/1': { ...card({ box: 1, index: 1, section: 1, name: 'Rengar, Unseen', number: '024', sku: '9300001', condition: 'Near Mint Foil' }), printed_total: '219' },
  '1/2': { ...card({ box: 1, index: 2, section: 1, name: 'Rengar, Unseen (Alternate Art)', number: '024a', sku: '9300002', condition: 'Near Mint Foil' }), printed_total: '219' },
  '1/3': { ...card({ box: 1, index: 3, section: 2, name: 'Rengar, Pouncing', number: '025', sku: '9300003', condition: 'Near Mint' }), printed_total: '221' },
}

/** One `SearchGroup` per SKU, ranked as a name prefix (the server's `_RANK_NAME_PREFIX`, 1).
 *  Rank 0 would be an exact-number tie and would open the old chooser on its own. */
function renGroup(over: {
  sku: string
  name: string
  number: string
  printedTotal: string
  condition: string
  key: string
  index: number
  section: number
}) {
  return {
    ...group({
      sku: over.sku,
      name: over.name,
      number: over.number,
      set: 'Unleashed',
      rarity: 'Rare',
      condition: over.condition,
      key: over.key,
      box: 1,
      index: over.index,
      section: over.section,
    }),
    printed_total: over.printedTotal,
    number_display: `${over.number}/${over.printedTotal}`,
    rank: 1,
  }
}

const UNSEEN_PLAIN = renGroup({ sku: '9300001', name: 'Rengar, Unseen', number: '024', printedTotal: '219', condition: 'Near Mint Foil', key: '1/1', index: 1, section: 1 })
const UNSEEN_ALT = renGroup({ sku: '9300002', name: 'Rengar, Unseen (Alternate Art)', number: '024a', printedTotal: '219', condition: 'Near Mint Foil', key: '1/2', index: 2, section: 1 })
const POUNCING = renGroup({ sku: '9300003', name: 'Rengar, Pouncing', number: '025', printedTotal: '221', condition: 'Near Mint', key: '1/3', index: 3, section: 2 })

function searchAnswer(query: string): { query: string; groups: unknown[] } {
  const asked = query.trim().toLowerCase()
  if (asked === 'rengar') return { query, groups: [UNSEEN_PLAIN, UNSEEN_ALT, POUNCING] }
  if (asked === 'unseen') return { query, groups: [UNSEEN_PLAIN, UNSEEN_ALT] }
  // The side pane re-searches by the picked SKU, so a bare SKU answers with that one group.
  const bySku = [UNSEEN_PLAIN, UNSEEN_ALT, POUNCING].filter((g) => g.sku === query.trim())
  return { query, groups: bySku.slice(0, 1) }
}

async function open(page: Page): Promise<void> {
  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }),
  )
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [] }) }),
  )
  await page.route(/\/boxes$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: [
          {
            box: 1, bid: 1, name: null, sections: [], state: 'open', capacity: 100, fill: 3,
            next_index: 4, cards: 3, on_hand: 3, sold: 0, retired: 0, moved: 0, listed: 0,
            sections_detail: [
              { section: 1, start: 1, end: 2, count: 2 },
              { section: 2, start: 3, end: 3, count: 1 },
            ],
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

/** The pick, by its own name. Its absence is an assertion failure, never a crash. */
const pick = (page: Page) => page.getByRole('listbox', { name: 'Which Card?', exact: true })
const pickOptions = (page: Page) => pick(page).getByRole('option')

/** Which distinct card an option's text names, or undefined when it names neither. */
function cardIn(text: string): CardName | undefined {
  if (text.includes('Rengar, Unseen')) return 'Rengar, Unseen'
  if (text.includes('Rengar, Pouncing')) return 'Rengar, Pouncing'
  return undefined
}

/** Types the query and waits for its answer, then for the walk to draw it. */
async function searchFor(page: Page, query: string): Promise<void> {
  const answered = page.waitForResponse(/\/search\?/)
  await page.getByPlaceholder('Search').fill(query)
  await answered
  // Scope before subject: the answer is on screen before any Enter is pressed.
  await expect(page.locator('.browse-row, .browse-variants').first(), 'the search answered and the walk drew it').toBeVisible()
}

/** The box shows every card: both printings of Rengar, Unseen and Rengar, Pouncing. */
async function expectBothCards(page: Page): Promise<void> {
  await expect(page.locator('.browse-row'), 'Show All keeps every row of the box').toHaveCount(3)
  await expect(page.locator('.browse-row', { hasText: 'Rengar, Unseen' }), 'both printings of Rengar, Unseen stay').toHaveCount(2)
  await expect(page.locator('.browse-row', { hasText: 'Rengar, Pouncing' }), 'Rengar, Pouncing stays').toHaveCount(1)
}

/** The box shows only the chosen card: both printings of Unseen, or Pouncing alone. */
async function expectOnlyCard(page: Page, shown: CardName): Promise<void> {
  const unseen = page.locator('.browse-row', { hasText: 'Rengar, Unseen' })
  const pouncing = page.locator('.browse-row', { hasText: 'Rengar, Pouncing' })
  if (shown === 'Rengar, Unseen') {
    await expect(unseen, 'the box keeps both printings of Rengar, Unseen').toHaveCount(2)
    await expect(pouncing, 'the box drops Rengar, Pouncing').toHaveCount(0)
    await expect(page.locator('.browse-row'), 'the box holds only Rengar, Unseen').toHaveCount(2)
  } else {
    await expect(pouncing, 'the box keeps Rengar, Pouncing').toHaveCount(1)
    await expect(unseen, 'the box drops Rengar, Unseen').toHaveCount(0)
    await expect(page.locator('.browse-row'), 'the box holds only Rengar, Pouncing').toHaveCount(1)
  }
}

/** Searches "rengar", opens the pick with Enter and chooses Rengar, Unseen by its option. */
async function chooseUnseen(page: Page): Promise<void> {
  await searchFor(page, 'rengar')
  await page.keyboard.press('Enter')
  await expect(pick(page), 'Enter opens the pick').toBeVisible()
  await pickOptions(page).filter({ hasText: 'Rengar, Unseen' }).click()
  await expect(pick(page), 'choosing an option closes the pick').toHaveCount(0)
  await expectOnlyCard(page, 'Rengar, Unseen')
}

for (const width of [1440, 820]) {
  test.describe(`Enter on a name that matches two cards opens the pick at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('before Enter, no pick is drawn and the walk shows both cards', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')

      await expect(pick(page), 'typing alone must open no pick; only Enter does').toHaveCount(0)
      await expectBothCards(page)
    })

    test('Enter opens "Which Card?" with one option per distinct card, then Show All', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')

      await page.keyboard.press('Enter')

      await expect(pick(page), 'Enter in the search field opens the pick').toBeVisible()
      await expect(pickOptions(page), 'two distinct cards and Show All: the two SKUs of Rengar, Unseen fold into one option').toHaveCount(3)
      await expect(pickOptions(page).filter({ hasText: 'Rengar, Unseen' }), 'one option for Rengar, Unseen, not one per SKU').toHaveCount(1)
      await expect(pickOptions(page).filter({ hasText: 'Rengar, Pouncing' }), 'one option for Rengar, Pouncing').toHaveCount(1)
      await expect(pickOptions(page).filter({ hasText: 'Rengar, Unseen' }), 'the option name starts with the card name, and a count follows').toHaveAccessibleName(/^Rengar, Unseen\b.*\d/)
      await expect(pickOptions(page).filter({ hasText: 'Rengar, Pouncing' }), 'the option name starts with the card name, and a count follows').toHaveAccessibleName(/^Rengar, Pouncing\b.*\d/)
      await expect(pickOptions(page).last(), 'the last option is Show All').toHaveAccessibleName(/^Show All/)
    })

    test('Enter, then Enter: the first option is active and its card narrows the box', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()
      const names = await pickOptions(page).allInnerTexts()
      const first = cardIn(names[0] ?? '')
      expect(first, 'the first option names a card').toBeDefined()

      await page.keyboard.press('Enter')

      await expect(pick(page), 'Enter chooses the active option and closes the pick').toHaveCount(0)
      await expectOnlyCard(page, first!)
    })

    test('Enter, ArrowDown, Enter: ArrowDown makes the second option active and its card narrows the box', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()
      const names = await pickOptions(page).allInnerTexts()
      const second = cardIn(names[1] ?? '')
      expect(second, 'the second option names a card').toBeDefined()

      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await expect(pick(page), 'Enter chooses the moved-to option and closes the pick').toHaveCount(0)
      await expectOnlyCard(page, second!)
    })

    test('Enter, ArrowDown, ArrowUp, Enter: ArrowUp returns the active option to the first', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()
      const names = await pickOptions(page).allInnerTexts()
      const first = cardIn(names[0] ?? '')
      expect(first, 'the first option names a card').toBeDefined()

      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')

      await expect(pick(page), 'Enter chooses the option ArrowUp returned to and closes the pick').toHaveCount(0)
      await expectOnlyCard(page, first!)
    })

    test('clicking Rengar, Unseen narrows the box to its two printings and drops Rengar, Pouncing', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()

      await pickOptions(page).filter({ hasText: 'Rengar, Unseen' }).click()

      await expect(pick(page), 'choosing an option closes the pick').toHaveCount(0)
      await expectOnlyCard(page, 'Rengar, Unseen')
    })

    test('Escape closes the pick as Show All: focus returns to the search field, the query stays, both cards stay', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()

      await page.keyboard.press('Escape')

      await expect(pick(page), 'Escape closes the pick').toHaveCount(0)
      await expect(page.getByPlaceholder('Search'), 'Escape hands focus back to the search field').toBeFocused()
      await expect(page.getByPlaceholder('Search'), 'the query survives Escape').toHaveValue('rengar')
      await expectBothCards(page)
    })

    test('Show All by click closes the pick and keeps both cards', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()

      await pickOptions(page).filter({ hasText: 'Show All' }).click()

      await expect(pick(page), 'Show All closes the pick').toHaveCount(0)
      await expectBothCards(page)
    })

    test('a click on the count line\'s "Which Card?" press opens the same listbox', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      // Scope before subject: the count line's press is drawn before it is clicked, so a
      // missing press fails as an assert, not a click timeout.
      const press = page.getByRole('button', { name: 'Which Card?', exact: true })
      await expect(press, 'two distinct cards: the count line offers the Which Card? press').toBeVisible()

      await press.click()

      await expect(pick(page), 'the count line press opens the pick').toBeVisible()
      await expect(pickOptions(page), 'the same listbox: two distinct cards and Show All').toHaveCount(3)
    })

    test('a query naming one distinct card opens no pick on Enter', async ({ page }) => {
      await open(page)
      await searchFor(page, 'unseen')
      await expect(
        page.getByRole('button', { name: 'Which Card?', exact: true }),
        'one distinct card: the count line offers no Which Card? press',
      ).toHaveCount(0)

      await page.keyboard.press('Enter')

      await expect(pick(page), 'two SKUs of one card are one distinct card: Enter opens no pick').toHaveCount(0)
    })

    test('a query naming no card opens no pick on Enter', async ({ page }) => {
      await open(page)
      const answered = page.waitForResponse(/\/search\?/)
      await page.getByPlaceholder('Search').fill('zzz')
      await answered
      // Scope before subject: the empty answer is on screen.
      await expect(page.getByText('Nothing matches', { exact: false }), 'the empty answer is drawn').toBeVisible()

      await page.keyboard.press('Enter')

      await expect(pick(page), 'an empty answer opens no pick').toHaveCount(0)
    })

    test('with the pick open, a click on the count sentence closes the pick, and ArrowRight and ArrowLeft step the walk', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await page.keyboard.press('Enter')
      await expect(pick(page), 'Enter opens the pick').toBeVisible()

      await page.locator('.bn-filtercount-text').click()

      await expect(pick(page), 'a press outside the pick closes it, as Show All does').toHaveCount(0)
      const selected = page.locator('.browse-row[aria-current="true"]')
      await expect(selected, 'the walk has one selected row to step from').toHaveCount(1)
      const before = (await selected.textContent()) ?? ''
      await page.keyboard.press('ArrowRight')
      await expect(selected, 'ArrowRight steps the walk to another row').not.toHaveText(before)
      await page.keyboard.press('ArrowLeft')
      await expect(selected, 'ArrowLeft steps the walk back to the row it started on').toHaveText(before)
    })

    test('the count line\'s Show All press, after a choice, restores both cards', async ({ page }) => {
      await open(page)
      await chooseUnseen(page)

      const showAll = page.getByRole('button', { name: 'Show All', exact: true })
      await expect(showAll, 'a choice draws the count line\'s Show All press').toBeVisible()
      await showAll.click()

      await expectBothCards(page)
    })

    test('a reload with the pick in the URL keeps the narrowing', async ({ page }) => {
      await open(page)
      await chooseUnseen(page)
      await expect(page, 'the choice is written to the URL as pick=').toHaveURL(/pick=/)

      await page.reload()

      await expect(page.locator('main').first()).toBeVisible()
      await expectOnlyCard(page, 'Rengar, Unseen')
    })

    test('after a choice, typing x and then Backspace drops the choice and both cards show again', async ({ page }) => {
      await open(page)
      await chooseUnseen(page)
      const search = page.getByPlaceholder('Search')
      await search.click()
      await search.press('End')
      await page.keyboard.type('x')

      const restored = page.waitForResponse(/[?&]q=rengar(&|$)/)
      await page.keyboard.press('Backspace')
      await restored

      await expect(search, 'Backspace restores the query').toHaveValue('rengar')
      await expectBothCards(page)
    })

    test('the count sentence is drawn whole while the Which Card? press is shown', async ({ page }) => {
      await open(page)
      await searchFor(page, 'rengar')
      await expect(
        page.getByRole('button', { name: 'Which Card?', exact: true }),
        'two distinct cards: the Which Card? press is shown',
      ).toBeVisible()
      const sentence = page.locator('.bn-filtercount-text')
      await expect(sentence, 'the count sentence is drawn').toBeVisible()

      const truncated = await sentence.evaluate((el) => el.scrollWidth > el.clientWidth)

      expect(truncated, 'the count sentence is not truncated beside the press').toBe(false)
    })
  })
}
