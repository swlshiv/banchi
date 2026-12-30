// Protects: what opens on Codes waits for a box, lists the most recent box first, warns before a reserve, and keeps its cards apart.
/* What opens on `#/codes`: the three task sheets, the filter row and the screen's stacked cards.
 * Every reply is a mock in the shape `server/codes_routes.py` sends, and every code is made up. */
import { test, expect, type Locator, type Page } from '@playwright/test'
import type { BoxRecord, CodeEntry, LotResult } from '../src/types'
import { codeEntry, codeLedgerOf, severalCodes } from './routeFixtures'
import { settleFonts } from './fontsReady'
import { settleMotion } from './motionSettled'
import { setViewport } from './phoneSwitch'
import { sealEveryTest } from './shell'

sealEveryTest({ store: true })

const WIDTHS = [1440, 820]

const box = (number: number, name: string): BoxRecord => ({
  box: number,
  bid: number,
  name,
  sections: [],
  fill: 4,
  next_index: 5,
  cards: 4,
  on_hand: 4,
  sold: 0,
  retired: 0,
  moved: 0,
  listed: 0,
  sections_detail: [{ section: 1, start: 1, end: 4, count: 4, name: null }],
})

/** Box numbers in an order that is neither the order of the names nor its reverse. */
const BOXES = [box(9, 'Row 2'), box(8, 'Attic'), box(7, 'Row 10'), box(6, 'Row 1')]

const unclaimed = (): CodeEntry[] =>
  [1, 2, 3, 4, 1, 2].map((index, at) =>
    codeEntry({ code: `TEST-NONE-${at}`, product: null, product_display: null, box: 2, index }),
  )

async function open(
  page: Page,
  width: number,
  opts: { entries?: CodeEntry[]; boxes?: BoxRecord[] | 'unread' } = {},
): Promise<void> {
  const { entries = severalCodes(), boxes = BOXES } = opts
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    boxes === 'unread' ? route.abort('failed') : route.fulfill({ json: { boxes } }),
  )
  await page.route(/\/codes$/, (route) => route.fulfill({ json: codeLedgerOf(entries) }))
  await setViewport(page, { width, height: 900 })
  await page.goto('/#/codes')
  await expect(page.getByRole('tablist', { name: 'Ledger' })).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
}

async function openSheet(page: Page, title: string): Promise<Locator> {
  await page.getByRole('region', { name: 'Tasks' }).getByRole('button', { name: new RegExp(title, 'i') }).click()
  const sheet = page.getByRole('dialog', { name: title })
  await expect(sheet).toBeVisible()
  await settleMotion(page)
  return sheet
}

async function chooseBox(page: Page, sheet: Locator, name: string): Promise<void> {
  await sheet.getByRole('button', { name: /^Box/ }).click()
  await page.getByRole('option', { name: new RegExp(`^${name},`) }).click()
}

async function rect(target: Locator): Promise<{ top: number; bottom: number; left: number; right: number; height: number }> {
  return target.evaluate((element) => {
    const { top, bottom, left, right, height } = element.getBoundingClientRect()
    return { top, bottom, left, right, height }
  })
}

/** The nearest box around `inside` that draws a ground or a shadow: the card a person sees. */
async function cardAround(inside: Locator): Promise<{ top: number; bottom: number }> {
  return inside.evaluate((element) => {
    let at = element.parentElement
    while (at !== null) {
      const style = getComputedStyle(at)
      if (style.boxShadow !== 'none' || style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)') break
      at = at.parentElement
    }
    const { top, bottom } = (at ?? document.body).getBoundingClientRect()
    return { top, bottom }
  })
}

/** Width of the words a control draws where a person can see them. A screen-reader copy does not count. */
async function visibleWords(control: Locator, words: RegExp): Promise<boolean> {
  return control.evaluate(
    (element, source) => {
      const pattern = new RegExp(source, 'i')
      return [element, ...element.querySelectorAll('*')].some(
        (node) => pattern.test((node as HTMLElement).innerText ?? '') && node.getBoundingClientRect().width > 40,
      )
    },
    words.source,
  )
}

for (const width of WIDTHS) {
  test(`Read a Box: nothing can be pressed until a box is chosen, at ${width}`, async ({ page }) => {
    await open(page, width)
    const sheet = await openSheet(page, 'Read a Box')
    const preview = sheet.getByRole('button', { name: /^Preview/i })
    const read = sheet.getByRole('button', { name: /^Read the box/i })
    await expect(sheet.getByRole('button', { name: /^Box/ })).toContainText('Choose a box')
    await expect(preview, 'Preview is on with no box chosen').toBeDisabled()
    await expect(read, 'Read the Box is on with no box chosen').toBeDisabled()
    await expect(sheet.getByText('Free.', { exact: true }), 'a lone word stands on the pick').toHaveCount(0)

    await chooseBox(page, sheet, 'Attic')
    await expect(preview, 'Preview stays off with a box chosen').toBeEnabled()
    await expect(read, 'Read the Box stays off with a box chosen').toBeEnabled()
  })

  test(`Read a Box with no box list: a typed number turns the presses on, at ${width}`, async ({ page }) => {
    await open(page, width, { boxes: 'unread' })
    const sheet = await openSheet(page, 'Read a Box')
    const number = sheet.getByRole('textbox', { name: /^Box/ })
    await expect(number).toHaveValue('')
    await expect(sheet.getByRole('button', { name: /^Read the box/i }), 'Read the Box is on with no box named').toBeDisabled()
    await number.fill('7')
    await expect(sheet.getByRole('button', { name: /^Read the box/i }), 'a typed box number leaves Read the Box off').toBeEnabled()
    await expect(sheet.getByRole('button', { name: /^Preview/i }), 'a typed box number leaves Preview off').toBeEnabled()
  })

  test(`the box pick lists the most recent box first, at ${width}`, async ({ page }) => {
    /* Row 1 was reached for after Row 10; the other two never were, so the newer of them leads.
       The order that comes of it is neither the order of the names nor of the box numbers. */
    await page.addInitScript(() => {
      /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST,
         `boxesMostRecentFirst`'s own subject. */
      window.localStorage.setItem(
        'banchi.box-recency',
        JSON.stringify({ '7': '2026-09-20T10:00:00.000Z', '6': '2026-09-22T10:00:00.000Z' }),
      )
    })
    await open(page, width)
    const sheet = await openSheet(page, 'Read a Box')
    await sheet.getByRole('button', { name: /^Box/ }).click()
    const options = page.getByRole('option')
    await expect(options).toHaveCount(BOXES.length)
    const names = (await options.allInnerTexts()).map((text) => text.replace(/,[\s\S]*$/, '').trim())
    expect(names, 'the most recent box does not lead the list').toEqual(['Row 1', 'Row 10', 'Row 2', 'Attic'])
  })

  test(`Hand Codes to a Buyer: one line warns the codes are reserved for good, at ${width}`, async ({ page }) => {
    await open(page, width)
    const sheet = await openSheet(page, 'Hand Codes to a Buyer')
    const warning = sheet.getByText(/for good|permanently|cannot be undone/i).first()
    await expect(warning, 'nothing says the reserve is for good before Preview').toBeVisible()
    await expect(sheet, 'the warning still argues the design').not.toContainText(/stands between|selling one code twice|this pile/i)

    const said = await rect(warning)
    const line = await warning.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight))
    expect(said.height, 'the warning wraps onto a second line').toBeLessThan(line * 1.5)
    const label = await rect(sheet.getByText('Lane', { exact: true }))
    expect(label.top - said.bottom, 'the warning touches the Lane label').toBeGreaterThanOrEqual(15)
    const lanes = await rect(sheet.getByRole('group', { name: 'Lane' }))
    const preview = await rect(sheet.getByRole('button', { name: /^Preview/i }))
    expect(preview.top - lanes.bottom, 'Preview touches the lane segments').toBeGreaterThanOrEqual(15)
  })

  test(`Build a Lot: a physical lot cannot be planned until a box is chosen, at ${width}`, async ({ page }) => {
    await open(page, width)
    /* What `POST /codes/lots` was asked, one entry per press. */
    const asked: Record<string, unknown>[] = []
    await page.route(/\/codes\/lots$/, (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { lots: [] } })
      const body = route.request().postDataJSON() as Record<string, unknown>
      asked.push(body)
      const reply: LotResult = {
        count: 4,
        box: typeof body.box === 'number' ? body.box : null,
        scope: String(body.scope),
        delivery: String(body.delivery),
        venue: 'ebay',
        built: body.confirm === true,
        premium_in_lot: 0,
        by_product: [],
        sets: [],
        note: '',
      }
      return route.fulfill({ json: reply })
    })
    const sheet = await openSheet(page, 'Build a Lot')
    const reserve = sheet.getByRole('button', { name: /^Reserve/ })
    const plan = sheet.getByRole('button', { name: /^Plan the lot/i })
    await expect(sheet.getByRole('button', { name: /^Box/ })).toContainText('Choose a box')
    await expect(plan, 'Plan the Lot is on with no box chosen').toBeDisabled()
    await expect(sheet, 'the lot lede is still the dense paragraph').not.toContainText(/or nothing|strays|parcel anyway/i)
    const lede = await rect(sheet.getByText(/whole box/i).first())
    const delivery = await rect(sheet.getByText('Delivery', { exact: true }))
    expect(delivery.top - lede.bottom, 'the lede sits on Delivery').toBeGreaterThanOrEqual(15)

    await chooseBox(page, sheet, 'Attic')
    await expect(plan, 'Plan the Lot stays off with a box chosen').toBeEnabled()
    const common = { venue: 'ebay', premium: false }
    await plan.click()
    await expect(reserve).toBeVisible()
    expect.soft(asked.at(-1), 'a physical plan does not send the chosen box alone').toEqual({ ...common, scope: 'box', delivery: 'physical', box: 8 })

    await sheet.getByRole('button', { name: 'Digital' }).click()
    await sheet.getByRole('textbox', { name: /How many codes/i }).fill('1000')
    await expect(plan, 'a digital lot with a count cannot be planned').toBeEnabled()
    const digital = { ...common, scope: 'count', delivery: 'digital', count: 1000 }
    await plan.click()
    await expect(reserve).toBeVisible()
    expect.soft(asked.at(-1), 'a digital plan sends its count as a box number').toEqual(digital)
    await reserve.click()
    await expect.poll(() => asked.length).toBe(3)
    expect.soft(asked.at(-1), 'a digital reserve sends its count as a box number').toEqual({ ...digital, confirm: true })
    await sheet.getByRole('button', { name: 'Physical' }).click()
    await expect(sheet.getByRole('button', { name: /^Box/ })).toContainText('Choose a box')
    await expect(plan, 'a digital count is taken for a chosen box').toBeDisabled()
  })

  test.describe(() => {
    /* 820 is a tablet: a finger's pointer brings the kit's thumb floor, which sets a button's min-width. */
    test.use({ hasTouch: width === 820 })

    test(`the filter row stands inside the card and Reveal Codes has its words, at ${width}`, async ({ page }) => {
      await open(page, width)
      const touch = await page.evaluate(() => window.matchMedia('(hover: none) and (pointer: coarse)').matches)
      expect(touch, 'the pointer is not the one this width is measured with').toBe(width === 820)
      const card = page.locator('section').filter({ has: page.getByRole('tablist', { name: 'Ledger' }) })
      const edge = await rect(card)
      const tabs = await rect(card.getByRole('tab', { name: /^Codes/ }))
      const search = await rect(card.locator('.bn-filterbar-search'))
      const counted = await rect(card.locator('[data-bn-filterbar]').getByText(/\bcodes?$/).first())
      const inset = tabs.left - edge.left
      expect(inset, 'the tabs have no inset to compare with').toBeGreaterThan(0)
      expect(search.left - edge.left, 'the search touches the card edge').toBeGreaterThanOrEqual(inset - 1)
      expect(counted.left - edge.left, 'the code count touches the card edge').toBeGreaterThanOrEqual(inset - 1)

      const reveal = card.getByRole('button', { name: 'Reveal Codes' })
      await expect(reveal).toBeVisible()
      expect(await visibleWords(reveal, /reveal codes/), 'Reveal Codes is a bare eye').toBe(true)
      const offered = await reveal.evaluate((element) => element.getBoundingClientRect().width)
      await reveal.click()
      const hide = card.getByRole('button', { name: 'Hide Codes' })
      await expect(hide).toBeVisible()
      expect(await visibleWords(hide, /hide codes/), 'Hide Codes is a bare eye').toBe(true)
      const taken = await hide.evaluate((element) => element.getBoundingClientRect().width)
      expect(Math.abs(taken - offered), 'the press changes width between Reveal Codes and Hide Codes').toBeLessThan(1)
      await expect(card.getByText('ME01-AB12-CD34-EF56')).toBeVisible()
    })
  })

  test(`codes with no product set go by one name, at ${width}`, async ({ page }) => {
    await open(page, width, { entries: [...severalCodes(), ...unclaimed()] })
    await page.getByRole('button', { name: /set the product/i }).click()
    await expect(page.getByRole('button', { name: /^Apply to/i })).toBeVisible()
    await page.getByRole('button', { name: /^Filters/ }).click()
    await page.getByRole('button', { name: /^Lane/ }).click()
    await expect(page.getByRole('option', { name: /No Product/i }), 'the lane filter does not say No Product').toBeVisible()

    /* Every word drawn or spoken: the text, then the names and tips that are attributes. */
    const said = await page.evaluate(() =>
      [
        document.body.innerText,
        ...[...document.querySelectorAll('[aria-label], [title]')].map(
          (node) => `${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('title') ?? ''}`,
        ),
      ].join('\n'),
    )
    expect(said, 'the screen does not say how many codes have no product set').toMatch(/6 codes (have|with) no product/i)
    expect(said.match(/unclaimed|no lane|no claim|product claim|held codes? carr\w*|penny lot/gi) ?? [], 'the same fact has other names').toEqual([])
  })

  test(`the pile's two counts and the stacked cards do not touch, at ${width}`, async ({ page }) => {
    await open(page, width, { entries: [...severalCodes(), ...unclaimed()] })
    const pile = page.getByRole('region', { name: 'The Pile' })
    const onHand = pile.getByText(/on hand/)
    const onFile = pile.getByText(/on file$/)
    const left = await rect(onHand)
    const right = await rect(onFile)
    if (right.top < left.bottom) {
      expect(right.left - left.right, "the header reads 'on hand' and the file count as one word").toBeGreaterThanOrEqual(4)
    }

    const banner = await cardAround(page.getByRole('button', { name: /set the product/i }))
    const hero = await cardAround(onHand)
    expect(hero.top - banner.bottom, 'the warning touches The Pile').toBeGreaterThanOrEqual(15)
    const tasks = await rect(page.getByRole('region', { name: 'Tasks' }))
    const products = await cardAround(page.getByText('By Product', { exact: true }))
    expect(tasks.top - Math.max(hero.bottom, products.bottom), 'The Pile touches the task cards').toBeGreaterThanOrEqual(15)
  })

  test(`showing all nine kinds leaves no hole under the pile's lane bar, at ${width}`, async ({ page }) => {
    const kinds = [
      ['booster', 'Booster pack'],
      ['blister', 'Blister'],
      ['tin', 'Tin'],
      ['theme_deck', 'Theme deck'],
      ['build_battle', 'Build & Battle box'],
      ['collection', 'Collection'],
      ['etb', 'Elite Trainer Box'],
      ['premium_collection', 'Premium collection'],
      ['pc_etb', 'Pokémon Center ETB'],
    ]
    const entries = kinds.map(([product, display], at) =>
      codeEntry({ code: `TEST-KIND-${at}`, product, product_display: display, premium: at > 5, index: at + 1 }),
    )
    await open(page, width, { entries })
    await page.getByRole('button', { name: /show all 9 kinds/i }).click()
    await expect(page.getByText('Pokémon Center ETB', { exact: true }).first()).toBeVisible()
    await settleMotion(page)

    const legend = page.getByText(/^\d+%$/).last()
    const said = await rect(legend)
    const card = await cardAround(legend)
    /* Where the two stack, By Product stands under the legend and ends the blank. */
    const title = await rect(page.getByText('By Product', { exact: true }))
    const under = title.top > said.bottom && title.left < said.right + 100 && title.top < card.bottom
    const end = under ? title.top : card.bottom
    expect(end - said.bottom, 'The Pile is stretched to the height of By Product').toBeLessThanOrEqual(64)
  })
}
