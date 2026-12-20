// Protects: Enter on an inventory search that names two or more different cards opens a "Which Card?" pick. Choosing a card narrows the box to that card's rows, and Show All or Escape keeps every card.
// Governs: D213
import { test, expect, type Page } from '@playwright/test'
import { sealEveryTest } from './shell'
import { POUNCING, RENGAR_BOXES, RENGAR_CARDS, UNSEEN_ALT, UNSEEN_PLAIN, openInventory, searchFor } from './inventoryWire'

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

function searchAnswer(query: string): { query: string; groups: unknown[] } {
  const asked = query.trim().toLowerCase()
  if (asked === 'rengar') return { query, groups: [UNSEEN_PLAIN, UNSEEN_ALT, POUNCING] }
  if (asked === 'unseen') return { query, groups: [UNSEEN_PLAIN, UNSEEN_ALT] }
  // The side pane re-searches by the picked SKU, so a bare SKU answers with that one group.
  const bySku = [UNSEEN_PLAIN, UNSEEN_ALT, POUNCING].filter((g) => g.sku === query.trim())
  return { query, groups: bySku.slice(0, 1) }
}

function open(page: Page): Promise<void> {
  return openInventory(page, { boxes: RENGAR_BOXES, cards: RENGAR_CARDS, search: searchAnswer })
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
