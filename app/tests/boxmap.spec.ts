// Protects: The box map edit mode queues every drag as a draft, writes nothing until Confirm, and then sends the whole draft as one request with fresh digests.
// Governs: D264
import { test, expect, type Locator, type Page } from '@playwright/test'
import type { BoxRecord, SectionDetail, SectionMoveBatchResult } from '../src/types'
import { settleFonts } from './fontsReady'
import { afterPaint, settleMotion } from './motionSettled'
import { offerKeptUp, offerReload, openScreen, pageBuiltFrom, pageLoads, sealEveryTest, stubStore, unloadPrevented } from './shell'
import { setViewport } from './phoneSwitch'
import { boxesMostRecentFirst } from '../src/kit/dataRules'

/* THE SHELF (D264), horizontal, edit-mode ruling (owner, 2026-09-26): read-only until "Edit
 * layout", every drag queues a draft move with no write, and Confirm sends the whole draft as
 * ONE request to `/boxes/sections/move-batch`, with `digests` — `content_digest`, card-aware,
 * not `layout_token` alone (the strict review's finding, 2026-09-27) — read fresh the moment
 * Edit layout is pressed. Card ranges rejoin edit mode the same way (owner's ruling,
 * 2026-09-27): a range drafts like a section, in the same draft, the same Confirm, the same
 * undo. EVERYTHING IS STUBBED: the routes the view writes through are answered here, and what
 * the screen SENT is what each case asserts. The store is never touched.
 *
 * STALE AGAINST THIS SPEC'S OWN PRIOR VERSION, flagged in the lane's report rather than
 * silently carried over: the old file pinned an immediate per-drag save through
 * `/boxes/<box>/sections/move` and `/boxes/<box>/cards/move`, and a vertical layout. Both
 * single-write routes and their own harness coverage are untouched; only this file changed. */

sealEveryTest()

const ROUTE = '/#/inventory?view=shelf'

/** What a refused draft must say, whatever else the sentence says. */
const NOTHING_APPLIED = /nothing in the draft was applied/i

function section(n: number, name: string | null, count: number): SectionDetail {
  return { section: n, start: 1, end: count, count, name }
}

function box(n: number, name: string, sections: SectionDetail[]): BoxRecord {
  return {
    box: n,
    /* A lower number is the newer box, so the order these fixtures are written in is the map's most-recent-first order. */
    bid: 1000 - n,
    name,
    sections: sections.map((s) => s.section),
    fill: 0,
    next_index: 1,
    cards: 0,
    on_hand: sections.reduce((sum, s) => sum + s.count, 0),
    sold: 0,
    retired: 0,
    moved: 0,
    listed: 0,
    sections_detail: sections,
    layout_token: `tok-${n}`,
    content_digest: `dig-${n}`,
  } as BoxRecord
}

const BOXES: BoxRecord[] = [
  box(1, 'RB Origins', [section(1, 'Commons', 11), section(2, 'Uncommons', 10), section(3, 'Signatures', 13)]),
  box(2, 'Mixed Singles', [section(1, null, 15), section(2, 'Promos', 4)]),
  box(3, 'Old Box', [section(1, 'Old', 5)]),
]

const RESULT: SectionMoveBatchResult = {
  move: 'm1',
  created: null,
  moved: 10,
  receipt: {
    heading: '1 change to make.',
    steps: [
      'In RB Origins, find the divider Uncommons.',
      'Take out that divider and the 10 cards on your side of it, up to the next divider.',
      'In Mixed Singles, find the divider Promos. Put them just on the far side of it, in the same order.',
    ],
    renumbered: ['In Mixed Singles, Promos moves from Section 2 to Section 3.'],
    owed: '3 of these cards are owed to open orders. The orders stay as they are.',
    next_capture: [
      'The next card you capture in RB Origins joins Uncommons, Section 2. Press S first to start a new section.',
    ],
  },
  boxes: [],
}

type Sent = { path: string; body: unknown }

async function openShelf(page: Page, result: SectionMoveBatchResult = RESULT, boxes: BoxRecord[] = BOXES): Promise<Sent[]> {
  const sent: Sent[] = []
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    route.fulfill({ json: { boxes, facets: { games: [], sets: {}, rarities: {} } } }),
  )
  await page.route(/\/boxes\/sections\/move-batch$/, async (route) => {
    sent.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({ json: result })
  })
  await page.route(/\/boxes\/sections\/undo$/, async (route) => {
    sent.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({ json: { move: 'm1', undone: true, boxes: [] } })
  })
  await page.goto(ROUTE)
  await settleFonts(page)
  await expect(page.locator('.shelf-box')).toHaveCount(boxes.length)
  return sent
}

/** From here the boxes read as moved: their digests differ from the ones Layout read, so the read after an Undo with no
 *  answer does not show that the cards are back. */
async function stubMovedBoxes(page: Page, tag = 'moved'): Promise<void> {
  const moved = BOXES.map((entry) => ({ ...entry, content_digest: `${tag}-${entry.box}` }))
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill({ json: { boxes: moved, facets: { games: [], sets: {}, rarities: {} } } }))
}

/** The widths he works at: the full window, and a half window at 820 and at 720. */
const WIDTHS = [1440, 820, 720] as const

/** Each box marks its own Back at its first section and its own Front at its last. */
async function marksItsEnds(page: Page, name: string): Promise<void> {
  const region = page.getByRole('region', { name, exact: true })
  const back = region.getByText(/^back$/i)
  const front = region.getByText(/^front$/i)
  await expect(back, `${name} does not mark its Back`).toBeVisible()
  await expect(front, `${name} does not mark its Front`).toBeVisible()
  const first = (await region.locator('.shelf-block').first().boundingBox())!
  const last = (await region.locator('.shelf-block').last().boundingBox())!
  const backAt = (await back.boundingBox())!
  const frontAt = (await front.boundingBox())!
  expect(Math.abs(backAt.x - first.x), `Back of ${name} stands away from the back end of its row`).toBeLessThanOrEqual(64)
  expect(Math.abs(frontAt.x + frontAt.width - (last.x + last.width)), `Front of ${name} stands away from the front end of its row`).toBeLessThanOrEqual(64)
}

for (const width of WIDTHS) {
  test(`read-only: every box is drawn horizontally, each marks its own Back and Front, no money, no grip (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    const first = page.locator('.shelf-box').first()
    await expect(first.locator('.shelf-block-name')).toHaveText(['Commons', 'Uncommons', 'Signatures'])
    await expect(page.locator('.shelf')).not.toContainText('$')
    await expect(page.locator('.shelf')).not.toContainText('drawn from above')
    await expect(page.getByRole('button', { name: /Move section/i })).toHaveCount(0)
    /* Sections run in one row, left to right: a block's WIDTH follows its count now, not height. */
    const widths = await first.locator('.shelf-block').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width))
    expect(widths[2]).toBeGreaterThan(widths[1] ?? 0)
    for (const entry of BOXES) await marksItsEnds(page, entry.name!)
  })
}

/* A BOX LONGER THAN THE SCREEN. Eleven boxes: one of 13 sections, one of 60 (more than any width can draw with their
   numbers), and short ones. Every count differs, so a wrong sum cannot match. */
const LONG = box(1, 'RB Origins', Array.from({ length: 13 }, (_, i) => section(i + 1, `Part ${i + 1}`, 101 + i * 7)))
const LONGEST = box(3, 'Bulk', Array.from({ length: 60 }, (_, i) => section(i + 1, null, 200 + i)))
const ELEVEN: BoxRecord[] = [
  LONG,
  box(2, 'Mixed Singles', [section(1, null, 15), section(2, 'Promos', 4)]),
  LONGEST,
  ...Array.from({ length: 8 }, (_, i) => box(4 + i, `Shelf ${i + 1}`, [section(1, null, 20 + i)])),
]

/* Sections numbered 10 and above, a few of them full and the rest a few cards: in a wide row the small ones shrink to
   their floor, which is narrower than "Section 10", while the row still holds every section. */
const NUMBERED: BoxRecord[] = [12, 13, 14].flatMap((total, i) =>
  [4, 5].map((full, j) =>
    box(20 + i * 2 + j, `Numbered ${total} of ${full}`, Array.from({ length: total }, (_, k) => section(k + 1, null, k < full ? 900 : 5))),
  ),
)
/* A name the person typed is cut where it does not fit, and takes no room from the row for that. */
const TYPED = box(30, 'Typed', Array.from({ length: 6 }, (_, k) => section(k + 1, `A very long name that the person typed for divider number ${k + 1}, which no row has room for`, 5)))

/** The sections of one box that are drawn whole and in sight: inside every frame that clips them and inside the window.
 *  `squeezed` names those too narrow for their own card count, and `cut` those too narrow for their name. */
async function inSight(page: Page, name: string): Promise<{ seen: number[]; squeezed: number[]; cut: number[] }> {
  return page.getByRole('region', { name, exact: true }).evaluate((region) => {
    const seen: number[] = []
    const squeezed: number[] = []
    const cut: number[] = []
    for (const slot of region.querySelectorAll<HTMLElement>('[data-shelf-slot]')) {
      const block = slot.querySelector<HTMLElement>('.shelf-block')
      if (block === null || !block.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
      const at = block.getBoundingClientRect()
      let left = 0
      let right = document.documentElement.clientWidth
      for (let up = block.parentElement; up !== null && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue
        const frame = up.getBoundingClientRect()
        left = Math.max(left, frame.left)
        right = Math.min(right, frame.right)
      }
      if (at.width === 0 || at.left < left - 1 || at.right > right + 1) continue
      const n = Number(slot.dataset.shelfSlot)
      seen.push(n)
      const label = block.querySelector<HTMLElement>('.shelf-block-name')
      if (label !== null) {
        const text = document.createRange()
        text.selectNodeContents(label)
        if (text.getBoundingClientRect().width > label.getBoundingClientRect().width + 0.25) cut.push(n)
      }
      const count = block.querySelector<HTMLElement>('.shelf-block-count')
      if (count !== null) {
        const c = count.getBoundingClientRect()
        if (c.left < at.left - 1 || c.right > at.right + 1 || count.scrollWidth > count.clientWidth + 1) squeezed.push(n)
      }
    }
    return { seen, squeezed, cut }
  })
}

/** The words that count what is out of sight, as a press: "+3 Sections, 214 Cards". */
const HIDDEN_WORD = /(\d[\d,]*)\s+(?:more\s+|hidden\s+)?sections?\b\D*?(\d[\d,]*)\s+(?:more\s+|hidden\s+)?cards?\b/i

/** What a box holds out of sight, against what its words say is out of sight. */
async function outOfSight(page: Page, entry: BoxRecord) {
  const { seen, squeezed, cut } = await inSight(page, entry.name!)
  const hidden = entry.sections_detail.filter((d) => !seen.includes(d.section))
  const words = page.getByRole('region', { name: entry.name!, exact: true }).getByRole('button', { name: HIDDEN_WORD })
  let sections = 0
  let held = 0
  for (const word of await words.all()) {
    const said = HIDDEN_WORD.exec((await word.getAttribute('aria-label')) ?? (await word.innerText()))
    sections += Number((said?.[1] ?? '0').replaceAll(',', ''))
    held += Number((said?.[2] ?? '0').replaceAll(',', ''))
  }
  return {
    squeezed,
    cut,
    words,
    hidden: hidden.map((d) => d.section),
    is: { sections: hidden.length, cards: hidden.reduce((sum, d) => sum + d.count, 0) },
    said: { sections, cards: held },
  }
}

for (const width of WIDTHS) {
  test(`every section of a long box is in sight or counted, and the count is a press that shows them (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page, RESULT, [...ELEVEN, ...NUMBERED, TYPED])
    await expect
      .poll(async () => {
        const wrong: string[] = []
        for (const entry of [LONG, LONGEST, ...NUMBERED]) {
          const at = await outOfSight(page, entry)
          const unnamed = at.cut.filter((n) => entry.sections_detail.find((d) => d.section === n)!.name === null)
          if (unnamed.length > 0) wrong.push(`${entry.name}: Section ${unnamed.join(', ')} is cut`)
          if (at.is.sections !== at.said.sections || at.is.cards !== at.said.cards) wrong.push(`${entry.name}: hidden sections are not counted`)
        }
        return wrong
      }, { message: 'a section number is cut, or a section is out of sight that no word counts' })
      .toEqual([])
    const typed = await inSight(page, 'Typed')
    expect({ seen: typed.seen, cut: typed.cut }, 'a long typed name is cut in its block, and hides no section').toEqual({ seen: [1, 2, 3, 4, 5, 6], cut: [1, 2, 3, 4, 5, 6] })
    for (const entry of [LONG, LONGEST]) {
      await expect
        .poll(async () => {
          const at = await outOfSight(page, entry)
          return { sections: at.is.sections - at.said.sections, cards: at.is.cards - at.said.cards, squeezed: at.squeezed }
        }, { message: `${entry.name}: sections are out of sight, and no word counts them and their cards` })
        .toEqual({ sections: 0, cards: 0, squeezed: [] })
    }
    await expect(page.getByRole('region', { name: 'Shelf 1', exact: true }).getByRole('button', { name: HIDDEN_WORD }), 'a short box says it hides sections').toHaveCount(0)
    const counted = await page.locator('.shelf-more-sections').allInnerTexts()
    expect(counted.length, 'scope: some box counts hidden sections').toBeGreaterThan(0)
    expect(counted.filter((said) => /,\s*$/.test(said)), 'the count of hidden sections ends in a comma').toEqual([])
    /* The word takes no room of its own: a box that has it is as tall as one that does not. */
    const tall = async (name: string) => Math.round((await page.getByRole('region', { name, exact: true }).boundingBox())!.height)
    expect(await tall('RB Origins'), 'the word about hidden sections made its box taller').toBe(await tall('Shelf 1'))
    expect(await tall('Bulk'), 'the word about hidden sections made its box taller').toBe(await tall('Shelf 1'))

    const rest = await outOfSight(page, LONGEST)
    expect(rest.hidden.length, 'control: 60 sections do not fit in one row').toBeGreaterThan(0)
    await expect(rest.words.first(), 'the word about hidden sections is out of view').toBeInViewport()
    await rest.words.first().click()
    await expect
      .poll(async () => (await inSight(page, 'Bulk')).seen.filter((n) => rest.hidden.includes(n)).length, {
        message: 'the press brought no hidden section into view',
      })
      .toBeGreaterThan(0)
    await expect
      .poll(async () => {
        const at = await outOfSight(page, LONGEST)
        return at.said.sections === at.is.sections && at.said.cards === at.is.cards
      }, { message: 'after the press, sections are out of sight that no word counts' })
      .toBe(true)

    /* By keyboard: the Back word of the second page is not drawn on the first, so focus goes to the word that is. */
    const bulk = page.getByRole('region', { name: 'Bulk', exact: true })
    const toBack = bulk.getByRole('button', { name: /toward the back/ })
    const toFront = bulk.getByRole('button', { name: /toward the front/ })
    await expect(toBack, 'control: the second page has a Back word').toHaveCount(1)
    await toBack.focus()
    await page.keyboard.press('Enter')
    await expect(toBack, 'control: the first page has no Back word').toHaveCount(0)
    await expect(toFront, 'the press left the keyboard on nothing').toBeFocused()
  })
}

const MANY: BoxRecord[] = [...BOXES, ...Array.from({ length: 8 }, (_, i) => box(4 + i, `Shelf ${i + 1}`, [section(1, null, 20)]))]

for (const width of WIDTHS) {
  test(`in the mode for changes Cancel, Confirm and the count of changes stay in one row in view while the boxes scroll (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 700 })
    await openShelf(page, RESULT, MANY)
    await draftOneMove(page)
    await expect(page.getByRole('button', { name: 'Confirm' })).toBeEnabled()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await afterPaint(page)
    await expect(page.getByRole('region', { name: 'Shelf 8', exact: true }), 'control: the last box is at the foot').toBeInViewport()
    expect(await page.evaluate(() => window.scrollY), 'control: the map is taller than the screen').toBeGreaterThan(0)
    /* What a pointer can reach: a thing in the window that nothing lies over. */
    const row = await page.evaluate(() => {
      const reached = (el: Element) => {
        const r = el.getBoundingClientRect()
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return r.width > 0 && top !== null && (el.contains(top) || top.contains(el))
      }
      const press = (name: string) => [...document.querySelectorAll('.shelf button')].find((el) => el.textContent?.trim().startsWith(name) && reached(el))
      const cancel = press('Cancel')
      const confirm = press('Confirm')
      const count = [...document.querySelectorAll('.shelf *')].find(
        (el) => /\b1 change\b/i.test(el.textContent ?? '') && ![...el.children].some((c) => /\b1 change\b/i.test(c.textContent ?? '')) && reached(el),
      )
      let height: number | null = null
      if (cancel && confirm && count) {
        let holder: Element = confirm
        while (!(holder.contains(cancel) && holder.contains(count))) holder = holder.parentElement!
        height = holder.getBoundingClientRect().height
      }
      return { cancel: Boolean(cancel), confirm: Boolean(confirm), count: Boolean(count), height }
    })
    expect(row, 'out of view with the last box at the foot').toMatchObject({ cancel: true, confirm: true, count: true })
    expect(row.height, 'Cancel, Confirm and the count are not one row of at most 52 px').toBeLessThanOrEqual(52)

    /* A press on a box, reached by the keyboard, scrolls to below the stuck bar and never under it. */
    const reached = page.getByRole('region', { name: 'Shelf 4', exact: true }).getByRole('button').first()
    await reached.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await afterPaint(page)
    const stuck = (await page.locator('.shelf-mode-bar').boundingBox())!
    expect((await reached.boundingBox())!.y - (stuck.y + stuck.height), 'a box press does not land below the stuck bar').toBeGreaterThanOrEqual(-0.5)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))

    /* A refused Confirm stands under the bar: brought into view it clears the bar, and the bar stays one row. */
    await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill({ status: 503, json: { error: { code: 'store_busy', message: BUSY } } }))
    await page.getByRole('button', { name: 'Confirm' }).click()
    const notice = page.locator('.shelf-answer .bn-notice')
    await expect(notice).toBeVisible()
    await settleMotion(page)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await afterPaint(page)
    const bar = page.locator('.shelf-mode-bar')
    expect((await bar.boundingBox())!.height, 'with a refusal standing, the stuck bar is more than one row').toBeLessThanOrEqual(52)
    /* Brought into view, it lands clear of the bar. */
    await notice.evaluate((el) => el.closest('.shelf-answer')!.scrollIntoView({ block: 'start' }))
    await afterPaint(page)
    const barAt = (await bar.boundingBox())!
    expect((await notice.boundingBox())!.y - (barAt.y + barAt.height), 'the notice does not land below the stuck bar').toBeGreaterThanOrEqual(-0.5)
  })
}

for (const width of WIDTHS) {
  test(`the boxes run most recent first, as the box list does, and hold still in the mode for changes (${width})`, async ({ page }) => {
    const recency = { '2': '2026-09-20T10:00:00.000Z', '7': '2026-09-22T10:00:00.000Z' }
    /* Newest box is the highest number here, as the store makes them. */
    const boxes = MANY.map((entry) => ({ ...entry, bid: entry.box }))
    const expected = boxesMostRecentFirst(boxes, new Map(Object.entries(recency).map(([n, at]) => [Number(n), at]))).map((entry) => entry.name)
    await page.addInitScript((held) => {
      /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (D132),
         `dataRules.ts:boxesMostRecentFirst`'s own subject. */
      window.localStorage.setItem('banchi.box-recency', held)
    }, JSON.stringify(recency))
    await setViewport(page, { width, height: 900 })
    await openShelf(page, RESULT, boxes)
    const order = () => page.locator('.shelf-box').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
    expect.soft(await order(), 'the map does not run in the box list’s order').toEqual(expected)
    await expect.soft(page.locator('.shelf'), 'no word on the map says the order').toContainText(/recent|newest|latest|last used/i)

    await page.getByRole('button', { name: 'Layout' }).click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
    const entered = await order()
    expect.soft(entered, 'the order changed on the way into the mode for changes').toEqual(expected)
    /* Another tab opens a box while the draft is up. */
    await page.evaluate(() => {
      /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (D132). */
      window.localStorage.setItem('banchi.box-recency', JSON.stringify({ '9': '2026-09-30T10:00:00.000Z' }))
    })
    /* A move's two boxes stand source first. RB Origins is the older of the two, so the words would be false there. */
    const words = page.getByText('Most recent first', { exact: true })
    const line = () => page.locator('.shelf-order').evaluate((el) => el.getBoundingClientRect().height)
    expect(entered.indexOf('Mixed Singles'), 'control: the source is the older box').toBeLessThan(entered.indexOf('RB Origins'))
    const held = await line()
    await queueOneMove(page, async () => {
      expect(await order(), 'control: the two boxes of the move stand source first').toEqual(['RB Origins', 'Mixed Singles'])
      await expect(words, 'the words stand over two boxes that are not in that order').toBeHidden()
      expect(await line(), 'the hidden words gave up their line').toBe(held)
    })
    await expect(page.getByText(/\b1 change\b/i).first()).toBeVisible()
    await expect(words, 'the words did not come back over all the boxes').toBeVisible()
    expect(await order(), 'a box moved under the pointer in the mode for changes').toEqual(entered)
  })
}

async function bandGap(page: Page): Promise<{ gap: number; token: number }> {
  /* The standard gap is the page head's own margin token (--bn-4), read in the browser, never a pixel copy. */
  return page.evaluate(() => {
    const head = document.querySelector('.bn-page-head') as HTMLElement
    const bar = document.querySelector('.shelf-mode-bar') as HTMLElement
    const probe = document.createElement('div')
    probe.style.height = 'var(--bn-4)'
    document.body.append(probe)
    const token = probe.getBoundingClientRect().height
    probe.remove()
    return { gap: bar.getBoundingClientRect().top - head.getBoundingClientRect().bottom, token }
  })
}

for (const [width, scheme] of [[1440, 'light'], [820, 'light'], [1440, 'dark'], [820, 'dark']] as const) {
  test(`the map starts one section gap under the head: no reserved band holds the toolbar down (${width}, ${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    const { gap, token } = await bandGap(page)
    expect(gap).toBeCloseTo(token, 0)
  })
}

/** How many of the elements at `under` the box of `over` lies on. */
async function covered(page: Page, over: string, under: string): Promise<number> {
  return page.evaluate(
    ([top, below]) => {
      const a = document.querySelector(top!)!.getBoundingClientRect()
      return [...document.querySelectorAll(below!)].filter((el) => {
        const b = el.getBoundingClientRect()
        return b.width > 0 && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
      }).length
    },
    [over, under] as const,
  )
}

async function draftOneMove(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Layout' }).click()
  await queueOneMove(page)
}

/** The move itself, in a mode for changes that is already open. `overTwoBoxes` looks while the destination is picked
 *  and the move is not yet queued. */
async function queueOneMove(page: Page, overTwoBoxes?: () => Promise<void>): Promise<void> {
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await overTwoBoxes?.()
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
}

test('a queued move holds the page: Reload of a newer build asks first and keeps the draft', async ({ page }) => {
  await pageBuiltFrom(page, () => 'build-1')
  const loads = pageLoads(page)
  await stubStore(page) // the offer comes on the Gallery, which reads the store
  const sent = await openShelf(page)
  await offerKeptUp(page)
  await openScreen(page, ROUTE.slice(1))
  await expect(page.locator('.shelf-box')).toHaveCount(BOXES.length)
  expect(await unloadPrevented(page), 'nothing is queued, so nothing asks').toBe(false)
  await draftOneMove(page)
  const confirm = page.getByRole('button', { name: 'Confirm' })
  await expect(confirm).toBeEnabled()
  await expect.poll(() => unloadPrevented(page), { message: 'a queued move does not hold the page' }).toBe(true)

  let asked = 0
  page.on('dialog', (dialog) => {
    asked += 1
    void dialog.dismiss()
  })
  const before = loads.count
  await offerReload(page).click()
  await afterPaint(page)
  expect(asked, 'the press did not ask before it dropped the draft').toBe(1)
  expect(loads.count, 'Reload dropped the queued move').toBe(before)
  await expect(confirm, 'the queued move is gone').toBeEnabled()
  expect(sent, 'the draft was written without Confirm').toEqual([])
})

test('a failed Undo moves nothing: the receipt and its Undo stay where they were', async ({ page }) => {
  await openShelf(page)
  /* `do_undo_section_move`'s own refusal. */
  const refused = { status: 409, json: { error: { code: 'box_changed_since', message: 'RB Origins has changed since that move, so it cannot be put back exactly. Move it back instead.' } } }
  let answer: typeof refused | typeof failed | 'lost' = refused
  await page.route(/\/boxes\/sections\/undo$/, (route) => (answer === 'lost' ? route.abort('connectionfailed') : route.fulfill(answer)))
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const undo = page.getByRole('button', { name: /Undo/ })
  await expect(undo).toBeVisible()
  /* Page coordinates, so the browser scrolling a pressed control into view is not read as the page moving. */
  const box = async () =>
    page.evaluate(() => {
      const at = (sel: string) => {
        const r = document.querySelector(sel)!.getBoundingClientRect()
        return [r.left + scrollX, r.top + scrollY, r.width, r.height]
      }
      return { receipt: at('.shelf-receipt'), undo: at('.shelf-receipt-actions .bn-btn, .shelf-receipt-actions button') }
    })
  const before = await box()
  await undo.click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await box()).toEqual(before)
  /* The answer opens under the receipt's presses, so it covers none of the work list above them. */
  const gap = await page.evaluate(
    () =>
      document.querySelector('.shelf-answer')!.getBoundingClientRect().top -
      document.querySelector('.shelf-receipt-actions')!.getBoundingClientRect().bottom,
  )
  expect(gap, 'the answer starts below the receipt’s presses').toBeGreaterThanOrEqual(0)
  /* The layout did save; only the undo was refused. */
  /* The sentence in sight, not the server's words behind "What the server said". */
  const said = page.locator('.shelf-receipt .bn-notice-text')
  await expect(said, 'a refused Undo says the layout did not save').not.toContainText(/did not save|not saved/i)
  await expect(said).toContainText('The move was not undone.')
  await expect(said, 'a refused Undo names no next press').toContainText('Move the cards back by hand or with a new layout.')

  /* A lost reply or a 5xx may have applied the undo, so only an answered refusal may say it did not. A refusal stands between
     the two, so each has to change the sentence itself. The boxes read as moved, so no answer is settled by the read. */
  await stubMovedBoxes(page)
  const unconfirmed = 'The store did not confirm the undo. Check the boxes before you press Undo again.'
  for (const [next, sentence] of [['lost', unconfirmed], [refused, 'The move was not undone.'], [failed, unconfirmed]] as const) {
    answer = next
    await undo.click()
    await expect(said, `after ${next === 'lost' ? 'a lost reply' : `a ${next.status}`}, the sentence does not match the answer`).toContainText(sentence)
  }
  await expect(said, 'an unanswered Undo claims that nothing was undone').not.toContainText('was not undone')
})

test('a failed map Undo says the map is current only after the re-read', async ({ page }) => {
  await openShelf(page)
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const undo = page.getByRole('button', { name: /Undo/ })
  await expect(undo).toBeVisible()

  await page.route(/\/boxes\/sections\/undo$/, (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'server_error', message: 'The server failed.' } } }),
  )
  let release = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  let asked = 0
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    asked += 1
    await held
    await route.fallback()
  })
  await undo.click()
  await expect.poll(() => asked, 'the map reads the boxes again').toBeGreaterThan(0)
  await afterPaint(page)
  await expect(page.getByRole('alert'), 'no answer is drawn while the re-read is out').toHaveCount(0)

  release()
  /* The boxes read as before the move, so it was undone: no work list is left to carry out, no Undo, and no answer
     names a second press. */
  await expect(page.locator('.shelf-receipt')).toContainText(/put (them )?back/i)
  await expect(page.locator('.shelf-receipt-steps')).toHaveCount(0)
  await expect(undo).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

/* The read after a lost Undo can fail too. The old map and the steps for the hands still stand then, so the words that
   the map may be out of date, and their press, stand by the Undo: the toolbar is a screen and more above it. */
test('a map Undo with no answer, whose read fails too, offers to read the boxes beside it, in view', async ({ page }) => {
  const filler = Array.from({ length: 14 }, (_, i) => box(10 + i, `Filler ${i + 1}`, [section(1, null, 20)]))
  await setViewport(page, { width: 1440, height: 600 })
  await openShelf(page, RESULT, [...BOXES, ...filler])
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const undo = page.getByRole('button', { name: /Undo/ })
  await expect(undo).toBeVisible()

  let down = true
  let presses = 0
  let release = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/boxes\/sections\/undo$/, async (route) => {
    presses += 1
    if (presses === 2) await held
    await route.abort('connectionfailed')
  })
  await page.route(/\/boxes(\?.*)?$/, (route) => (down ? route.abort('connectionfailed') : route.fallback()))
  await undo.click()
  const again = page.getByRole('button', { name: /^try again$/i })
  await expect(page.locator('.shelf-receipt')).toContainText('did not confirm the undo')
  await expect(page.getByText('This map may be out of date.', { exact: false }), 'the old map is not named as old in view').toBeInViewport()
  await expect(again, 'the failed read is said at two places').toHaveCount(1)
  await expect(again, 'the press that reads the boxes is out of view').toBeInViewport()

  /* A second press while the read still fails: the notice stays by it, so the page does not jump to the toolbar. */
  await undo.click()
  await expect.poll(() => presses, 'the second Undo was not sent').toBe(2)
  await afterPaint(page)
  await expect(undo, 'the page left the press that was made').toBeInViewport()
  await expect(again).toBeInViewport()
  release()
  /* Undo takes a press again only when the failed read is over. Before that, the two lines below describe the screen as
     it was, and Try Again would join the read that is still out. */
  await expect(undo).toBeEnabled()
  await afterPaint(page)
  await expect(page.locator('.shelf-receipt')).toContainText('did not confirm the undo')
  await expect(again, 'the second refusal pushed the notice out of view').toBeInViewport()

  /* The boxes read as before the move, so it was undone, and no step for the hands is left. */
  down = false
  await again.click()
  await expect(page.locator('.shelf-receipt')).toContainText(/put (them )?back/i)
  /* The reply was lost and he may have moved the cards by hand already, so they must go back. */
  await expect(page.locator('.shelf-receipt'), 'it says nothing needs to move after he may have moved cards').not.toContainText(/nothing needs to move/i)
  await expect(page.locator('.shelf-receipt')).toContainText(/if you (have )?moved any( cards)?, put them back/i)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

for (const outcome of ['got no answer and the move stands', 'is refused as already undone'] as const) {
  test(`a map Undo that ${outcome}: the receipt says what the store holds`, async ({ page }) => {
    await openShelf(page)
    await draftOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    const undo = page.getByRole('button', { name: /Undo/ })
    await expect(undo).toBeVisible()
    const stands = outcome === 'got no answer and the move stands'
    await page.route(/\/boxes\/sections\/undo$/, (route) =>
      stands ? route.abort() : route.fulfill({ status: 409, json: { error: { code: 'move_undone', message: 'That move was already undone.' } } }),
    )
    let reads = 0
    page.on('request', (request) => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/boxes') reads += 1
    })
    await stubMovedBoxes(page)
    await undo.click()
    await expect.poll(() => reads, 'the map reads the boxes again').toBeGreaterThan(0)
    if (stands) {
      await expect(page.getByRole('alert')).toContainText('The store did not confirm the undo. Check the boxes before you press Undo again.')
      await expect(page.locator('.shelf-receipt')).toContainText('1 change to make.')
      await expect(undo).toBeVisible()
    } else {
      await expect(page.locator('.shelf-receipt')).toContainText('Already undone.')
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(undo).toHaveCount(0)
    }
  })
}

/* `do_undo_section_move` answers `move_undone` when the move is already back, which is what a second press meets after a
   reply was lost. */
for (const press of ['the button', 'the U key'] as const) {
  test(`a second Undo by ${press}, after a lost reply, that finds the move already undone says so and drops the hand steps`, async ({ page }) => {
    await openShelf(page)
    let sends = 0
    await page.route(/\/boxes\/sections\/undo$/, (route) =>
      ++sends === 1
        ? route.abort('connectionfailed')
        : route.fulfill({ status: 409, json: { error: { code: 'move_undone', message: 'That move is already undone.' } } }),
    )
    await draftOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    const receipt = page.locator('.shelf-receipt')
    const undo = page.getByRole('button', { name: /Undo/ })
    await expect(undo).toBeVisible()
    /* The boxes read as moved, so the read after the lost reply does not settle the receipt by itself. */
    await stubMovedBoxes(page)
    await undo.click()
    await expect(receipt.locator('.bn-notice-text'), 'the lost reply is not said').toContainText('The store did not confirm the undo.')
    await expect(receipt.locator('.shelf-receipt-steps'), 'the hand steps are not drawn before the second press').toHaveCount(1)

    const reread = page.waitForRequest(/\/boxes(\?.*)?$/)
    if (press === 'the button') await undo.click()
    else await page.keyboard.press('u')
    await reread
    await expect.poll(() => sends, { message: 'the second press sent nothing' }).toBe(2)

    const head = receipt.locator('.shelf-receipt-head')
    await expect(head, 'the receipt does not say the move is already undone').toContainText(/already undone/i)
    await expect(head, 'it says nothing needs to move after he may have moved cards').not.toContainText(/nothing needs to move/i)
    await expect(head, 'it does not say what to do with cards he moved').toContainText(/if you (have )?moved any( cards)?, put them back/i)
    await expect(receipt.locator('.shelf-receipt-steps'), 'the steps for moving real cards still stand').toHaveCount(0)
    await expect(undo, 'Undo is still offered for a move that is already back').toHaveCount(0)
    await expect(receipt.locator('.bn-notice'), 'a move that is already back is said to have failed').toHaveCount(0)
  })
}

test('a refused Confirm answers inside the viewport, even when the map is taller than the screen', async ({ page }) => {
  const filler = Array.from({ length: 14 }, (_, i) => box(10 + i, `Filler ${i + 1}`, [section(1, null, 20)]))
  await setViewport(page, { width: 1440, height: 600 })
  await openShelf(page, RESULT, [...BOXES, ...filler])
  await page.route(/\/boxes\/sections\/move-batch$/, (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'draft_stale', message: 'Nothing was moved.' } } }),
  )
  await draftOneMove(page)
  const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)
  expect(tall, 'the map must be taller than the viewport for this case to mean anything').toBe(true)
  await page.getByRole('button', { name: 'Confirm' }).click()
  /* Found by its words, not its role: the sentence is what the owner reads, whichever version draws it. */
  await expect(page.getByText(NOTHING_APPLIED)).toBeInViewport()
  await expect(page.locator('.shelf'), 'the sentence names a press that reads Layout').not.toContainText(/edit layout/i)
})

test('Layout enters edit mode; a queued drop writes nothing until Confirm, which sends the whole draft once', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await expect(page.getByRole('button', { name: 'Old Box', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await expect(page.locator('.shelf-pair .shelf-box')).toHaveCount(2)
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
  expect(sent).toHaveLength(0)
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()

  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toEqual({
    path: '/boxes/sections/move-batch',
    body: {
      digests: { '1': 'dig-1', '2': 'dig-2', '3': 'dig-3' },
      moves: [{ kind: 'section', box: 1, first: 2, last: 2, to_box: 2, before: 2 }],
    },
  })
  await expect(page.locator('.shelf-receipt')).toContainText('1 change to make.')
  await page.keyboard.press('u')
  await expect(page.locator('.shelf-receipt')).toContainText(/put (them )?back/i)
  expect(sent[1]).toEqual({ path: '/boxes/sections/undo', body: { move: 'm1' } })
})

/* A CONFIRM THE SERVER FAILS WITH A 5XX STILL RE-READS THE SHELF. The count is of GET /boxes sent after the POST. That
   read can fail too: the map is then the one from before the Confirm, so nothing may call it what the store holds, or a
   saved move reads as not saved and the cards are never moved by hand. */
test('a Confirm the server fails with a 5xx still re-reads the shelf', async ({ page }) => {
  await openShelf(page)
  let posts = 0
  await page.route(/\/boxes\/sections\/move-batch$/, async (route) => {
    posts += 1
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer. Try again.' } }) })
  })
  let reads = 0
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/boxes') reads += 1
  })
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await expect(page.getByRole('button', { name: 'Old Box', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await expect(page.locator('.shelf-pair .shelf-box')).toHaveCount(2)
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
  /* The boxes read as changed from here, so the Confirm may have saved. */
  await stubMovedBoxes(page)
  const before = reads
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => posts, 'the Confirm reached the server').toBe(1)
  await expect.poll(() => reads, { message: 'the Confirm that failed with a 5xx is followed by a shelf read: no GET /boxes reached the server after it' }).toBeGreaterThan(before)
  /* It may have saved: the words say it is not confirmed, and the draft is gone, so it is not sent a second time. */
  await expect(page.getByRole('alert')).toContainText('did not confirm the layout')
  await expect(page.getByRole('alert')).not.toContainText('did not save')
  await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('open each box you changed')
  /* It stands over the first box row, which it tells the person to read, so it closes. */
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)

  await draftOneMove(page)
  await stubMovedBoxes(page, 'moved-again')
  let release = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  let down = true
  let asked = 0
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (!down) return route.fallback()
    asked += 1
    await held
    await route.fulfill(failed)
  })
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => asked, 'the map reads the boxes again').toBeGreaterThan(0)
  await afterPaint(page)
  const current = page.getByText('The map shows what the store holds now', { exact: false })
  await expect(current, 'the map is called current while the re-read is out').toHaveCount(0)

  release()
  /* The answer box by its class: the failed read's own notice is an alert inside it. */
  const answer = page.locator('.shelf-answer')
  await expect(answer).toContainText('This map may be out of date.')
  await expect(answer).toContainText('did not confirm the layout')
  await expect(current, 'a map that was not read again is called current').toHaveCount(0)

  down = false
  await answer.getByRole('button', { name: /^try again$/i }).click()
  await expect(answer).not.toContainText('This map may be out of date.')
  await expect(answer, 'the steps for the hands are missing once the map is read').toContainText('open each box you changed')
})

/* A FULL DISK IS CURED BY NO SECOND PRESS: a lost Confirm and a lost Undo name the disk in its place. */
test('a Confirm and an Undo the server answers with a full disk name the disk and no second press', async ({ page }) => {
  await openShelf(page)
  const full = {
    status: 507,
    json: { error: { code: 'disk_full', message: "The Mac's disk is full. Free some space, then check what was saved and try again." } },
  }
  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill(full))
  await draftOneMove(page)
  await stubMovedBoxes(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('did not confirm the layout')
  await expect(alert).toContainText('The change may or may not be saved.')
  await expect(alert).not.toContainText('press Layout')

  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill({ json: RESULT }))
  await page.route(/\/boxes\/sections\/undo$/, (route) => route.fulfill(full))
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await stubMovedBoxes(page, 'undone')
  await page.getByRole('button', { name: /Undo/ }).click()
  await expect(alert).toContainText('did not confirm the undo')
  await expect(alert).toContainText('The change may or may not be saved.')
  await expect(alert).not.toContainText('press Undo again')
})

/* A CONFIRM THAT NEVER REACHED THE SERVER changed nothing, and the read after it shows that. */
test('a Confirm with no answer, where the boxes read unchanged, keeps the draft and says nothing was saved', async ({ page }) => {
  await openShelf(page)
  /* As `GET /boxes` answers: a box carries its digest only where `with_digest` is asked. */
  await page.route(/\/boxes(\?.*)?$/, (route) => {
    const asked = new URL(route.request().url()).searchParams.has('with_digest')
    const boxes = BOXES.map((entry) => (asked ? entry : { ...entry, content_digest: undefined }))
    return route.fulfill({ json: { boxes, facets: { games: [], sets: {}, rarities: {} } } })
  })
  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.abort('connectionrefused'))
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(page.getByText('1 change queued.', { exact: false }), 'the draft was dropped').toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled()
  await expect(alert, 'it does not say that nothing was saved').toContainText(
    /nothing (was |has been )?(moved|saved|changed)|not saved|did not (save|reach)/i,
  )
  await expect(alert, 'it says the layout may have saved').not.toContainText(/may or may not|may be saved|open each box/i)

  /* The server is down: the read after the Confirm fails too, and nothing was sent. */
  let down = true
  let moved = false
  let hold: Promise<void> | null = null
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (down) return route.abort('connectionrefused')
    await hold
    if (!moved) return route.fallback()
    const boxes = BOXES.map((entry) => ({ ...entry, content_digest: `moved-${entry.box}` }))
    return route.fulfill({ json: { boxes, facets: { games: [], sets: {}, rarities: {} } } })
  })
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true })
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
  const again = page.getByRole('button', { name: /^try again$/i })
  const said = alert.filter({ hasText: 'did not confirm the layout' })
  const queued = page.getByText('1 change queued.', { exact: false })

  await confirm.click()
  await expect(again).toBeVisible()
  await expect(queued, 'a server that is down took the draft with it').toBeVisible()
  await expect(said).toContainText('Your changes are still queued')
  await expect(confirm, 'Confirm can be pressed before the boxes are read').toBeDisabled()

  /* Try Again reads the boxes as before. Cancel waits for that read, then both presses are free. */
  down = false
  let release = (): void => {}
  hold = new Promise<void>((done) => (release = done))
  await again.click()
  await expect(cancel, 'Cancel can be pressed while the read is out').toBeDisabled()
  release()
  await expect(said).toContainText(/nothing was moved/i)
  await expect(queued).toBeVisible()
  await expect(confirm).toBeEnabled()
  await expect(cancel).toBeEnabled()

  /* The same, where the read shows that the boxes changed: the draft goes. The server comes back only once the read that
     follows the Confirm has failed too: let through, that read would show the change itself, and Try Again would never come. */
  down = true
  await confirm.click()
  await expect(confirm).toBeDisabled()
  await expect(again).toBeVisible()
  down = false
  moved = true
  await again.click()
  await expect(said).toContainText('The map shows what the store holds now')
  await expect(queued, 'the draft stayed over boxes that changed').toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeEnabled()
})

test('after a lost Confirm, Layout cannot be pressed while the boxes are read again', async ({ page }) => {
  await openShelf(page)
  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.abort('connectionfailed'))
  await draftOneMove(page)
  await stubMovedBoxes(page)
  let release = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  let asked = 0
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    asked += 1
    await held
    await route.fallback()
  })
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => asked, 'the map reads the boxes again').toBeGreaterThan(0)
  await afterPaint(page)
  const layout = page.locator('.shelf-mode-bar').getByRole('button', { name: 'Layout', exact: true, disabled: false })
  await expect(layout, 'Layout can be pressed before the lost Confirm is answered').toHaveCount(0)

  release()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(layout, 'Layout stays held after the answer').toHaveCount(1)
})

for (const [width, height] of [[1440, 700], [820, 900]] as const) {
  test(`after Confirm the steps for the hands are in view (${width})`, async ({ page }) => {
    const filler = Array.from({ length: 14 }, (_, i) => box(10 + i, `Filler ${i + 1}`, [section(1, null, 20)]))
    await setViewport(page, { width, height })
    await openShelf(page, RESULT, [...BOXES, ...filler])
    await draftOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    const receipt = page.locator('.shelf-receipt')
    await expect(receipt).toContainText('1 change to make.')
    await expect(receipt.locator('.shelf-receipt-head'), 'nothing in view says there is anything to do').toBeInViewport({ ratio: 1 })
    await expect(receipt.locator('.shelf-receipt-steps li').first(), 'the first step is out of view').toBeInViewport({ ratio: 1 })
  })
}

for (const [width, height] of [[1440, 600], [820, 700]] as const) {
  test(`two notices under the receipt stay inside the page, so the sidebar stays at the end of the scroll (${width})`, async ({ page }) => {
    const filler = Array.from({ length: 14 }, (_, i) => box(10 + i, `Filler ${i + 1}`, [section(1, null, 20)]))
    await setViewport(page, { width, height })
    await openShelf(page, RESULT, [...BOXES, ...filler])
    await draftOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    const undo = page.getByRole('button', { name: /Undo/ })
    await expect(undo).toBeVisible()
    const sideTop = async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await afterPaint(page)
      return page.locator('.bn-side').evaluate((el) => Math.round(el.getBoundingClientRect().top))
    }
    expect(await sideTop(), 'control: with no notice the sidebar stays').toBe(0)
    await page.route(/\/boxes\/sections\/undo$/, (route) => route.abort('connectionfailed'))
    await page.route(/\/boxes(\?.*)?$/, (route) => route.abort('connectionfailed'))
    await undo.click()
    await expect(page.locator('.shelf-receipt')).toContainText('did not confirm the undo')
    await expect(page.locator('.shelf-receipt')).toContainText('This map may be out of date.')
    await settleMotion(page)
    expect(await sideTop(), 'the sidebar went up with the notices').toBe(0)
  })
}

test('a second press of Undo keeps the old sentence until the answer comes, so Undo does not move', async ({ page }) => {
  const filler = Array.from({ length: 14 }, (_, i) => box(10 + i, `Filler ${i + 1}`, [section(1, null, 20)]))
  await setViewport(page, { width: 1440, height: 600 })
  await openShelf(page, RESULT, [...BOXES, ...filler])
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  const undo = page.getByRole('button', { name: /Undo/ })
  await expect(undo).toBeVisible()
  let release = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  let sends = 0
  await page.route(/\/boxes\/sections\/undo$/, async (route) => {
    if (++sends > 1) await held
    await route.abort('connectionfailed')
  })
  await page.route(/\/boxes(\?.*)?$/, (route) => route.abort('connectionfailed'))
  await undo.click()
  const receipt = page.locator('.shelf-receipt')
  await expect(receipt).toContainText('This map may be out of date.')
  await settleMotion(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await afterPaint(page)
  const before = await undo.boundingBox()
  await undo.click()
  await expect.poll(() => sends, 'the second press was sent').toBe(2)
  await afterPaint(page)
  await expect(receipt, 'the old sentence went away at the press').toContainText('did not confirm the undo')
  expect(await undo.boundingBox(), 'Undo moved from under the pointer').toEqual(before)
  release()
})

test('the pending new box keeps its card count where every box keeps it', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'New box' }).click()
  await page.getByRole('button', { name: /Put Uncommons into a new box/ }).click()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  await settleMotion(page)
  /* How far each box's count stands from the right end of its head. */
  const gap = (name: string) =>
    page.getByRole('region', { name, exact: true }).locator('.shelf-box-head').evaluate((head) => {
      const tally = [...head.querySelectorAll('span')].find((span) => /^\d+ cards?$/.test(span.textContent ?? ''))!
      return Math.round(head.getBoundingClientRect().right - tally.getBoundingClientRect().right)
    })
  expect(await gap('Old Box'), 'control: a box’s count ends its head').toBe(0)
  expect(await gap('New box'), 'the new box’s count stands inside its head').toBe(0)
})

/* THE GRIP IS A DRAG HANDLE: a real pointer drag from "Drag section <name> of <box>" onto a slot
 * of a box. The left half of a slot drops in front of it, the right half after it. */
async function dragGrip(page: Page, grip: string, boxName: string, slot: number, half: 'left' | 'right') {
  const handle = page.getByRole('button', { name: grip })
  await handle.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const target = page.locator(`section[aria-label="${boxName}"] [data-shelf-slot="${slot}"]`)
  await target.scrollIntoViewIfNeeded()
  const to = (await target.boundingBox())!
  const sx = from.x + from.width / 2
  const sy = from.y + from.height / 2
  const tx = to.x + to.width * (half === 'left' ? 0.25 : 0.75)
  const ty = to.y + to.height / 2
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(sx + ((tx - sx) * i) / 8, sy + ((ty - sy) * i) / 8)
  await page.mouse.up()
}

test('grip drag: a section dropped on the left half of Commons reorders within its box', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await dragGrip(page, 'Drag section Signatures of RB Origins', 'RB Origins', 1, 'left')
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect((sent[0]!.body as { moves: unknown[] }).moves).toEqual([
    { kind: 'section', box: 1, first: 3, last: 3, to_box: 1, before: 1 },
  ])
})

test('grip drag: a section dropped on the right half of Promos moves to the far end of another box', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await dragGrip(page, 'Drag section Uncommons of RB Origins', 'Mixed Singles', 2, 'right')
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect((sent[0]!.body as { moves: unknown[] }).moves).toEqual([
    { kind: 'section', box: 1, first: 2, last: 2, to_box: 2, before: null },
  ])
})

test('grip drag: in a crowded row, a drop on the right half of the last section shown lands before the first hidden one', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  const sent = await openShelf(page, RESULT, ELEVEN)
  await page.getByRole('button', { name: 'Layout' }).click()
  const long = page.getByRole('region', { name: 'RB Origins', exact: true })
  await expect(long.getByRole('button', { name: HIDDEN_WORD }), 'control: the row of 13 sections is crowded').toHaveCount(1)
  const shown = await long.locator('[data-shelf-slot]:not([data-shelf-word])').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-shelf-slot'))))
  const last = Math.max(...shown)
  expect(last, 'control: sections stand hidden past the last one shown').toBeLessThan(13)
  await dragGrip(page, 'Drag section Promos of Mixed Singles', 'RB Origins', last, 'right')
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect((sent[0]!.body as { moves: unknown[] }).moves, 'the drop went past the hidden sections').toEqual([
    { kind: 'section', box: 2, first: 2, last: 2, to_box: 1, before: last + 1 },
  ])
})

test('grip drag: a drop queues and writes nothing; Confirm sends once; u sends the undo', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await dragGrip(page, 'Drag section Uncommons of RB Origins', 'Mixed Singles', 2, 'right')
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  expect(sent).toHaveLength(0)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.locator('.shelf-receipt')).toContainText('1 change to make.')
  expect(sent.filter((s) => s.path === '/boxes/sections/move-batch')).toHaveLength(1)
  await page.keyboard.press('u')
  await expect(page.locator('.shelf-receipt')).toContainText(/put (them )?back/i)
  expect(sent.at(-1)).toEqual({ path: '/boxes/sections/undo', body: { move: 'm1' } })
})

test('grip drag: a plain click on a grip shows the hint and opens no picker', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await expect(page.getByText('Drag a section to move it.')).toBeVisible()
  await page.getByRole('button', { name: 'Drag section Uncommons of RB Origins' }).click()
  await expect(page.getByText('Drag to move it, or press the arrow.')).toBeVisible()
  await expect(page.locator('.shelf-lift')).toHaveCount(0)
  expect(sent).toHaveLength(0)
})

test('grip: Enter on a focused grip opens the destination picker, and the name says so', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  const grip = page.getByRole('button', { name: 'Drag section Uncommons of RB Origins' })
  await expect(grip).toHaveAccessibleName(/Press Enter to choose a box\.$/)
  await grip.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.shelf-lift')).toBeVisible()
})

for (const [slot, half] of [[2, 'left'], [2, 'right'], [3, 'left']] as const) {
  test(`grip drag: a drop on its own place (slot ${slot}, ${half}) queues nothing`, async ({ page }) => {
    const sent = await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    await dragGrip(page, 'Drag section Uncommons of RB Origins', 'RB Origins', slot, half)
    await expect(page.getByText('Drag a section to move it.')).toBeVisible()
    await expect(page.getByText('change queued', { exact: false })).toHaveCount(0)
    await expect(page.locator('.shelf-drop-mark')).toHaveCount(0)
    expect(sent).toHaveLength(0)
  })
}

test('grip drag: a drop on an empty box queues a move to that box', async ({ page }) => {
  const empty = box(4, 'Empty Box', [])
  const sent = await openShelf(page, RESULT, [...BOXES, empty])
  await page.getByRole('button', { name: 'Layout' }).click()
  const handle = page.getByRole('button', { name: 'Drag section Uncommons of RB Origins' })
  const target = page.locator('section[aria-label="Empty Box"]')
  // centre it: the shelf autoscrolls while the pointer is within 64px of a window edge, which moves the box under the release
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settleMotion(page) // the new box's entry motion moves it; a rect read inside it misses the drop
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  const edge = 64
  const ty = Math.min(Math.max(to.y + to.height / 2, edge + 1), page.viewportSize()!.height - edge - 1)
  expect(ty, 'the drop point must be inside the box and off the autoscroll band').toBeGreaterThanOrEqual(to.y)
  expect(ty).toBeLessThanOrEqual(to.y + to.height)
  await page.mouse.move(to.x + to.width / 2, ty, { steps: 8 })
  await expect(page.locator('.shelf-drop-mark')).toHaveCount(1) // the empty box took the target before release
  /* A counted mark may still be clipped away: how much of its width its frames leave to be seen. */
  const mark = await page.locator('.shelf-drop-mark').evaluate((el) => {
    const at = el.getBoundingClientRect()
    let left = at.left
    let right = at.right
    for (let up = el.parentElement; up !== null && up !== document.body; up = up.parentElement) {
      if (getComputedStyle(up).overflowX === 'visible') continue
      const frame = up.getBoundingClientRect()
      left = Math.max(left, frame.left)
      right = Math.min(right, frame.right)
    }
    return { wide: at.width, seen: Math.max(0, right - left) }
  })
  expect(mark.wide, 'control: the drop mark has a width').toBeGreaterThan(0)
  expect(mark.seen, 'the drop mark in the empty box is clipped away').toBeCloseTo(mark.wide, 0)
  await page.mouse.up()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm' }).click()
  expect((sent[0]!.body as { moves: unknown[] }).moves).toEqual([
    { kind: 'section', box: 1, first: 2, last: 2, to_box: 4, before: null },
  ])
})

test('grip drag: nothing is sent while the pointer is still down', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  const handle = page.getByRole('button', { name: 'Drag section Uncommons of RB Origins' })
  const target = page.locator('section[aria-label="Mixed Singles"] [data-shelf-slot="2"]')
  await target.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width * 0.75, to.y + to.height / 2, { steps: 8 })
  await expect(page.locator('.shelf-drop-mark')).toHaveCount(1)
  await page.waitForTimeout(300) // keep: a held drag sends nothing for this window
  expect(sent).toHaveLength(0)
  await page.mouse.up()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
  expect(sent).toHaveLength(0)
})

test('grip drag: a lost capture ends the drag, so a later release queues nothing', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  const handle = page.getByRole('button', { name: 'Drag section Uncommons of RB Origins' })
  const target = page.locator('section[aria-label="Mixed Singles"] [data-shelf-slot="2"]')
  await target.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width * 0.75, to.y + to.height / 2, { steps: 8 })
  await expect(page.locator('.shelf-drop-mark')).toHaveCount(1)
  await handle.evaluate((el) => el.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, bubbles: true })))
  await expect(page.locator('.shelf-drop-mark')).toHaveCount(0)
  await page.mouse.up()
  await page.mouse.click(to.x + to.width * 0.75, to.y + to.height / 2)
  await expect(page.getByText('change queued', { exact: false })).toHaveCount(0)
  await expect(page.locator('.shelf-drop-mark')).toHaveCount(0)
  expect(sent).toHaveLength(0)
})

test('grip drag: at 820 wide, a drag held at the bottom edge autoscrolls to a box below the fold', async ({ page }) => {
  await setViewport(page, { width: 820, height: 600 })
  const many = Array.from({ length: 8 }, (_, i) => box(i + 1, `Box ${i + 1}`, [section(1, `Sec ${i + 1}`, 6), section(2, `Part ${i + 1}`, 6)]))
  await openShelf(page, RESULT, many)
  await page.getByRole('button', { name: 'Layout' }).click()
  const handle = page.getByRole('button', { name: 'Drag section Sec 1 of Box 1' })
  const from = (await handle.boundingBox())!
  const last = page.locator('section[aria-label="Box 8"]')
  expect((await last.boundingBox())!.y).toBeGreaterThan(600)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, 590, { steps: 8 })
  await expect.poll(async () => (await last.boundingBox())!.y, { timeout: 8000 }).toBeLessThan(560)
  /* The page keeps scrolling while the pointer is held in the edge band, so a slot read now would be stale at the release. */
  const leftToScroll = () => page.evaluate(() => {
    const d = document.scrollingElement!
    return d.scrollHeight - d.clientHeight - d.scrollTop
  })
  await expect.poll(leftToScroll, { message: 'the autoscroll has not reached the end of the page' }).toBeLessThan(1)
  const slot = last.locator('[data-shelf-slot="2"]')
  const to = (await slot.boundingBox())!
  await page.mouse.move(to.x + to.width * 0.75, to.y + to.height / 2, { steps: 8 })
  await expect(last.locator('.shelf-drop-mark'), 'Box 8 is not the drop target under the held pointer').toHaveCount(1)
  await page.mouse.up()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
})

test('the receipt names the cards owed to open orders and the section the next capture joins, and each line is absent at zero', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
  await page.getByRole('button', { name: 'Confirm' }).click()
  const receipt = page.locator('.shelf-receipt')
  await expect(receipt.locator('.shelf-receipt-note')).toHaveText([
    '3 of these cards are owed to open orders. The orders stay as they are.',
    'The next card you capture in RB Origins joins Uncommons, Section 2. Press S first to start a new section.',
  ])
  await page.keyboard.press('u')
  await expect(receipt).toContainText(/put (them )?back/i)
  await expect(receipt.locator('.shelf-receipt-note')).toHaveCount(0)
})

test('a receipt with nothing owed and no last section moved draws neither line', async ({ page }) => {
  await openShelf(page, { ...RESULT, receipt: { ...RESULT.receipt, owed: null, next_capture: [] } })
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.locator('.shelf-receipt')).toContainText('1 change to make.')
  await expect(page.locator('.shelf-receipt-note')).toHaveCount(0)
})

test('Cancel throws the whole draft away: nothing is sent, and the map returns to read-only', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put Uncommons just on the far side of Promos/ }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  expect(sent).toHaveLength(0)
  await expect(page.getByRole('button', { name: 'Layout' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Move section/i })).toHaveCount(0)
})

test('the keyboard alone moves a section in edit mode, and Esc puts it down', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  const grip = page.getByRole('button', { name: 'Move section Signatures of RB Origins' })
  await grip.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.shelf-lift')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.shelf-lift')).toHaveCount(0)
  await grip.focus()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Another place in RB Origins' }).press('Enter')
  const gap = page.getByRole('button', { name: /Put Signatures just on the far side of Commons/ })
  await gap.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
})

test('a pointer drag queues a drop on the gap under the pointer', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Commons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  const block = page.locator('.shelf-pair .shelf-block[data-lifted="true"]').first()
  const gap = page.getByRole('button', { name: /at the end of Mixed Singles nearest you/ })
  await page.locator('.shelf-pair').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  const from = await block.boundingBox()
  const to = await gap.boundingBox()
  if (from === null || to === null) throw new Error('nothing to drag')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
})

test('the whole box queues as a merge, and New box queues a split', async ({ page }) => {
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'This and the next' }).click()
  await page.getByRole('button', { name: 'New box' }).click()
  await page.getByRole('button', { name: /Put Uncommons into a new box/ }).click()
  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect(sent[0]?.body).toMatchObject({ moves: [{ kind: 'section', first: 2, last: 3, new_box: true }] })
})

/* A split section sits in a box the server has not made yet. The route answers 404 `box_not_found` to a
   move out of it, so the draft must never send one: the lift is not offered, or it confirms. */
test('a section split into a new box and lifted again never leaves a draft that cannot be confirmed', async ({ page }) => {
  const sent = await openShelf(page)
  await page.route(/\/boxes\/sections\/move-batch$/, async (route) => {
    const body = route.request().postDataJSON() as { moves: { box: number }[] }
    if (!body.moves.some((move) => move.box < 0)) return route.fallback()
    sent.push({ path: new URL(route.request().url()).pathname, body })
    await route.fulfill({
      status: 404,
      json: { error: { code: 'box_not_found', message: 'That box does not exist.' } },
    })
  })
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'New box' }).click()
  await page.getByRole('button', { name: /Put Uncommons into a new box/ }).click()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()

  const again = page.getByRole('button', { name: /Move section Uncommons of New box/ })
  if ((await again.count()) > 0) {
    await again.click()
    const destination = page.getByRole('button', { name: 'Mixed Singles', exact: true })
    if ((await destination.count()) > 0) {
      await destination.click()
      await page.getByRole('button', { name: /^Put Uncommons/ }).first().click()
    }
  }
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  const moves = (sent[0]?.body as { moves: { box: number }[] }).moves
  expect(moves.filter((move) => move.box < 0), 'a move out of a box the server has never heard of').toEqual([])
  await expect(page.getByText('That layout did not save.')).toHaveCount(0)
})

test('every press on the map is 40px or more', async ({ page }) => {
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  const sizes = await page
    /* An icon button's 40px is its hit area around a 28px face: `icon-button.spec.ts` owns it. */
    .locator('.shelf .shelf-gap, .shelf .shelf-dests .bn-btn')
    .evaluateAll((els) => els.map((el) => Math.min(el.getBoundingClientRect().height, el.getBoundingClientRect().width)))
  expect(sizes.length).toBeGreaterThan(0)
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(40)
})

/* A box that changed since Layout was pressed (an S on the rig, another device's move): the server refuses the WHOLE
   draft with 409 `draft_stale`, and the map reads its boxes again. The draft was drawn over boxes that are gone, so it
   goes too: a second Confirm of it would be refused again, for ever. */
for (const width of [1440, 820] as const) {
  test(`a stale draft is refused whole and dropped, and the next move is sent with fresh digests (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const sent = await openShelf(page)
    let changed = false
    let reads = 0
    const fresh = BOXES.map((entry) => ({ ...entry, content_digest: `fresh-${entry.box}` }))
    await page.route(/\/boxes(\?.*)?$/, (route) => {
      reads += 1
      return route.fulfill({ json: { boxes: changed ? fresh : BOXES, facets: { games: [], sets: {}, rarities: {} } } })
    })
    const posts: { digests: Record<string, string>; moves: unknown[] }[] = []
    await page.route(/\/boxes\/sections\/move-batch$/, (route) => {
      posts.push(route.request().postDataJSON() as (typeof posts)[number])
      if (posts.length > 1) return route.fallback()
      changed = true
      return route.fulfill({
        status: 409,
        json: { error: { code: 'draft_stale', message: 'RB Origins changed since the map was drawn, so nothing was moved. The map shows it as it is now.' } },
      })
    })
    await draftOneMove(page)
    await expect(page.getByText('1 change queued.', { exact: false }), 'control: the move is queued').toBeVisible()
    const before = reads
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText(NOTHING_APPLIED)).toBeVisible()
    await expect.poll(() => reads).toBeGreaterThan(before)
    await settleMotion(page)
    await expect(page.locator('.shelf'), 'the refusal says nothing was applied, and a change still reads as queued').not.toContainText(/changes? queued/i)
    await expect(page.getByRole('button', { name: 'Confirm', disabled: false }), 'Confirm still offers the refused draft').toHaveCount(0)
    await expect(page.locator('.shelf')).not.toContainText(/edit layout/i)
    await expect(page.locator('.shelf'), 'a refused Confirm is not a failed Layout press').not.toContainText('Could not open the layout')

    const layout = page.getByRole('button', { name: 'Layout', exact: true })
    if (await layout.isVisible()) await layout.click()
    await queueOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect.poll(() => posts.length, { message: 'the next Confirm sent nothing' }).toBe(2)
    expect(posts[1]!.digests, 'the next Confirm carries the digests from before the refusal').toEqual({ '1': 'fresh-1', '2': 'fresh-2', '3': 'fresh-3' })
    expect(posts[1]!.moves, 'the refused move went out again').toHaveLength(1)
    expect(sent.length, 'control: the second Confirm is saved').toBe(1)
  })
}

const failed = { status: 500, json: { error: { code: 'store_unavailable', message: 'The store did not answer.' } } }

test('a failed Layout press never says a layout did not save', async ({ page }) => {
  await openShelf(page)
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill(failed))
  await page.getByRole('button', { name: 'Layout' }).click()
  const said = page.getByRole('alert')
  await expect(said).toBeVisible()
  await expect(said, 'nothing was being saved').not.toContainText(/save/i, { useInnerText: true })
  await expect(said).toContainText(/layout/i, { useInnerText: true })
})

test('a failed re-read after Confirm keeps the map, the receipt and its Undo, and offers Try Again', async ({ page }) => {
  await openShelf(page)
  let down = false
  await page.route(/\/boxes(\?.*)?$/, (route) => (down ? route.fulfill(failed) : route.fallback()))
  await draftOneMove(page)
  down = true
  const reread = page.waitForResponse((response) => response.status() === 500)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await reread
  await expect(page.getByRole('button', { name: /^try again$/i }), 'the failed re-read says nothing').toBeVisible()
  await expect(page.locator('.shelf-receipt'), 'the receipt of the move is gone').toContainText('1 change to make.')
  await expect(page.getByRole('button', { name: /Undo/ })).toBeVisible()
  await expect(page.locator('.shelf-box'), 'the map is gone').toHaveCount(3)

  down = false
  await page.getByRole('button', { name: /^try again$/i }).click()
  await expect(page.getByRole('button', { name: /^try again$/i })).toHaveCount(0)
})

/* A CONFIRM AND THE RE-READ AFTER IT FAIL FOR ONE CAUSE, and what to do about it is said once under the toolbar. */
for (const [code, status, message] of [
  ['disk_full', 507, "The Mac's disk is full. Free some space, then check what was saved and try again."],
  ['store_damaged', 500, "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup."],
] as const) {
  test(`a Confirm and its re-read that both failed as ${code} say what to do once`, async ({ page }) => {
    await openShelf(page)
    const answer = { status, json: { error: { code, message } } }
    let down = false
    await page.route(/\/boxes(\?.*)?$/, (route) => (down ? route.fulfill(answer) : route.fallback()))
    await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill(answer))
    await draftOneMove(page)
    down = true
    const reread = page.waitForResponse((response) => response.request().method() === 'GET' && response.status() === status)
    await page.getByRole('button', { name: 'Confirm' }).click()
    await reread
    /* The whole answer block: each notice inside it is an alert of its own. */
    const said = page.locator('.shelf-answer')
    await expect(said.getByRole('button', { name: /^try again$/i }), 'the failed re-read offers no Try Again').toHaveCount(1)
    await expect(said, 'the old map is not said to be old').toContainText('out of date')
    await expect(said.getByText(message).filter({ visible: true }), 'the sentence that says what to do').toHaveCount(1)
  })
}

/* A Confirm that met a busy store: the lock was never taken, so nothing was written. The reply is `CaptureHandler`'s own for
   `files.LockTimeout`. */
const BUSY = 'The inventory is being used by another job, most likely an identify or a send that is still running. Wait for it to finish, then try again.'

test('a Confirm that met a busy store says another save is running, nothing moved, and to press Confirm again', async ({ page }) => {
  await openShelf(page)
  const sent: unknown[] = []
  await page.route(/\/boxes\/sections\/move-batch$/, async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 503, json: { error: { code: 'store_busy', message: BUSY } } })
  })
  await draftOneMove(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  /* The sentence in sight: the server's own words, behind "What the server said", do not count. */
  const said = page.locator('.shelf-answer .bn-notice-text')
  await expect(said).toBeVisible()
  await expect(said, 'it does not say nothing moved').toContainText(/nothing (was |has )?(moved|changed)|no card(s)? (was |were )?moved/i)
  await expect(said, 'it does not say another save is running').toContainText(/(another|other) (save|write|change)/i)
  await expect(said).toContainText(/still (running|saving|going)/i)
  await expect(said).toContainText(/Confirm/)
  await expect(said).not.toContainText(/not confirm|unconfirmed|did not save|not saved/i)

  await expect(page.getByText('1 change queued.', { exact: false }), 'the draft was dropped').toBeVisible()
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect.poll(() => sent.length, { message: 'the second Confirm sent nothing' }).toBe(2)
  expect(sent[1]).toEqual(sent[0])
})

test('a Confirm that failed with another 5xx does not claim that nothing moved', async ({ page }) => {
  await openShelf(page)
  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill(failed))
  await draftOneMove(page)
  await stubMovedBoxes(page)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('alert')).not.toContainText(/nothing (was |has )?(moved|changed)|another save/i, { useInnerText: true })
})

test('a map with no boxes says so in one sentence, with one press to Capture and no Layout button', async ({ page }) => {
  /* The press opens Capture, which reads the store. The empty box list below is registered later, so it answers. */
  await stubStore(page)
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill({ json: { boxes: [], facets: { games: [], sets: {}, rarities: {} } } }))
  const read = page.waitForResponse(/\/boxes(\?.*)?$/)
  await page.goto(ROUTE)
  await read
  await settleFonts(page)
  const map = page.locator('.shelf')
  await expect(map.locator('.shelf-mode-bar, .bn-empty-title, .bn-empty').first()).toBeVisible()
  await expect(map.getByRole('button', { name: 'Layout' }), 'Layout is drawn with nothing to lay out').toHaveCount(0)
  await expect(map, 'no sentence says there are no boxes').toContainText(/no box(es)?/i)
  const capture = map.getByRole('button', { name: /capture/i }).or(map.getByRole('link', { name: /capture/i }))
  await expect(capture, 'no press to Capture').toHaveCount(1)
  await capture.click()
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/^#\/capture/)
})

test('a map whose first read failed never offers Capture as if there were no boxes', async ({ page }) => {
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill(failed))
  await page.goto(ROUTE)
  await expect(page.getByRole('button', { name: /^try again$/i })).toBeVisible()
  await expect(page.locator('.shelf').getByRole('button', { name: /capture/i })).toHaveCount(0)
  await expect(page.locator('.shelf')).not.toContainText(/no boxes/i)
})

for (const [side, box] of [['lifted from', 1], ['dropped into', 2]] as const) {
  test(`a failed card read for the box cards are ${side} says so with Try Again, never that the section is empty`, async ({ page }) => {
    await stubCards(page)
    let down = true
    await page.route(new RegExp(`/inventory/${box}$`), (route) => (down ? route.fulfill(failed) : route.fallback()))
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    const answered = page.waitForResponse(new RegExp(`/inventory/${box}$`))
    await page.getByRole('button', { name: 'Some cards' }).click()
    const list = page.getByRole('list', { name: 'The cards in this section' })
    if (box === 2) {
      await list.getByRole('button', { name: /u1/ }).click()
      await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
    }
    await answered
    const again = page.getByRole('button', { name: /^try again$/i })
    await expect(again, 'the failed card read offers no Try Again').toHaveCount(1)
    await expect(page.getByText('This section holds no cards.')).toHaveCount(0)
    down = false
    await again.click()
    await expect(again).toHaveCount(0)
    if (box === 1) await expect(list.getByRole('button')).toHaveText([/u1/, /u2/, /u3/])
    else await expect(page.getByRole('button', { name: /Put u1 at the end of Promos, in Mixed Singles/ })).toBeVisible()
  })
}

/* THE OWNER'S RULING (2026-09-27): card ranges rejoin edit mode. */
function inv(box: number, rows: Array<[index: number, name: string, section: number, order: number, card?: number]>) {
  const cardsOf: Record<string, unknown> = {}
  for (const [index, name, section, order, card = index] of rows) {
    cardsOf[`${box}/${index}`] = {
      box, index, name, state: 'identified', cid: `${box}-${index}`,
      place: { box, index, order, section, card, label: name, slot: index },
    }
  }
  return { version: 2, cards: cardsOf }
}

/** A card name longer than one line of any column. */
const LONG_NAME = 'Orianna, Mechanical Marvel of the Clockwork Court, Alternate Art Signature Showcase Printing'

async function stubCards(page: Page): Promise<void> {
  await page.route(/\/inventory\/1$/, (route) =>
    route.fulfill({ json: inv(1, [[1, 'c1', 1, 1], [12, 'u1', 2, 12], [13, 'u2', 2, 13], [14, 'u3', 2, 14], [30, 's1', 3, 30]]) }),
  )
  await page.route(/\/inventory\/2$/, (route) =>
    route.fulfill({ json: inv(2, [[1, 'm1', 1, 1], [2, 'm2', 1, 2], [16, 'p1', 2, 16]]) }),
  )
  await page.route(/\/inventory\/3$/, (route) => route.fulfill({ json: inv(3, [[1, 'o1', 1, 1]]) }))
}

test('a lifted section shows its cards, and a range queues into the draft (no write until Confirm)', async ({ page }) => {
  await stubCards(page)
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Some cards' }).click()
  const list = page.getByRole('list', { name: 'The cards in this section' })
  await expect(list.getByRole('button')).toHaveText([/u1/, /u2/, /u3/])
  await list.getByRole('button', { name: /u2/ }).click()
  await list.getByRole('button', { name: /u3/ }).click()
  await expect(list.getByRole('button', { pressed: true })).toHaveCount(2)
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put 2 cards just on the far side of m2/ }).click()
  expect(sent).toHaveLength(0)
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()

  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect(sent[0]?.body).toMatchObject({
    moves: [{ kind: 'range', box: 1, indices: [13, 14], to_box: 2, before_card: { index: 2, cid: '2-2' }, section_end: null }],
  })
})

/* A MOVE OF CARDS INTO A LONG BOX. Names that take two lines, and more sections than any width draws in one row. */
const DEST = box(2, 'Mixed Singles', Array.from({ length: 24 }, (_, i) => section(i + 1, null, 16)))

/** A card lifted out of RB Origins with the long box picked for it, so that box draws its cards and their gaps. */
async function openCardDestination(page: Page, width: number) {
  await setViewport(page, { width, height: 700 })
  await stubCards(page)
  const rows = DEST.sections_detail.flatMap((d) =>
    Array.from({ length: 16 }, (_, i): [number, string, number, number] => {
      const index = (d.section - 1) * 16 + i + 1
      return [index, `Ahri, Nine-Tailed Fox Alternate Art ${index}`, d.section, index]
    }),
  )
  await page.route(/\/inventory\/2$/, (route) => route.fulfill({ json: inv(2, rows) }))
  await openShelf(page, RESULT, [BOXES[0]!, DEST, BOXES[2]!])
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Some cards' }).click()
  await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u1/ }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  const dest = page.getByRole('region', { name: 'Mixed Singles', exact: true })
  await expect(dest.locator('.shelf-card-row').first()).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
  expect((await dest.boundingBox())!.height, 'control: the box is taller than the window').toBeGreaterThan(700)
  return dest
}

for (const width of WIDTHS) {
  test(`in a move of cards each name of a long destination box stands beside its own gap (${width})`, async ({ page }) => {
    const dest = await openCardDestination(page, width)
    const seen = await dest.evaluate((region) => ({
      apart: [...region.querySelectorAll<HTMLElement>('.shelf-card-row')].filter((row) => {
        const gap = row.querySelector('button')!.getBoundingClientRect()
        const name = row.querySelector('.shelf-card-line')!.getBoundingClientRect()
        return name.left < gap.right - 0.5 || Math.abs((name.top + name.bottom) / 2 - (gap.top + gap.bottom) / 2) > 2
      }).length,
      narrowest: Math.min(...[...region.querySelectorAll('.shelf-card-gaps')].map((el) => el.getBoundingClientRect().width)),
    }))
    expect.soft(seen.narrowest, 'a column too narrow to read a card name in').toBeGreaterThanOrEqual(150)
    expect(seen.apart, 'card names that do not stand level beside their own gap').toBe(0)
  })

  test(`in a move of cards a long destination box says at its top how many sections are hidden (${width})`, async ({ page }) => {
    const dest = await openCardDestination(page, width)
    const word = dest.getByRole('button', { name: HIDDEN_WORD })
    await expect(word, 'control: the row counts sections').toHaveCount(1)
    await dest.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await afterPaint(page)
    const top = (await dest.boundingBox())!.y
    for (const [what, at] of [['the count of hidden sections', word.getByText(/Sections?/)], ['Back', dest.getByText(/^back$/i)], ['Front', dest.getByText(/^front$/i)]] as const) {
      expect((await at.boundingBox())!.y - top, `${what} stands far below the top of the box`).toBeLessThanOrEqual(120)
    }
  })
}

test('a mixed draft — a section and a range — sends both in one Confirm', async ({ page }) => {
  await stubCards(page)
  const sent = await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Some cards' }).click()
  const list = page.getByRole('list', { name: 'The cards in this section' })
  await list.getByRole('button', { name: /u1/ }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put u1 at the end of Promos, in Mixed Singles/ }).click()

  await page.getByRole('button', { name: 'Move section Old of Old Box' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /at the end of Mixed Singles nearest you/ }).click()

  await page.getByRole('button', { name: 'Confirm' }).click()
  expect(sent).toHaveLength(1)
  expect(sent[0]?.body).toMatchObject({
    moves: [
      { kind: 'range', box: 1, indices: [12] },
      { kind: 'section', box: 3, first: 1, last: 1, to_box: 2 },
    ],
  })
})

test('a box the draft already touched cannot offer Some cards a second time', async ({ page }) => {
  await stubCards(page)
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Commons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /at the end of Mixed Singles nearest you/ }).click()
  await page.getByRole('button', { name: 'Move section Signatures of RB Origins' }).click()
  await expect(page.getByRole('button', { name: 'Some cards' })).toHaveCount(0)
})

/* THE RE-REVIEW'S FINDING (2026-09-28): "dirtied" gated only the SOURCE a range could be
   picked up from. A box the draft already touched as a DESTINATION must be just as
   unreachable for a range: its live card list disagrees with what the earlier queued move
   already did to it. */
test('a box the draft already changed cannot be chosen as a range destination either', async ({ page }) => {
  await stubCards(page)
  await openShelf(page)
  await page.getByRole('button', { name: 'Layout' }).click()
  // Queue a section move that touches Mixed Singles (box 2) as a destination.
  await page.getByRole('button', { name: 'Move section Old of Old Box' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /at the end of Mixed Singles nearest you/ }).click()
  await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()

  // Now lift a card range from an UNTOUCHED box and try to aim it at the touched one.
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Some cards' }).click()
  await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u1/ }).click()
  const dest = page.getByRole('button', { name: /Mixed Singles.*already changed/ })
  await expect(dest).toBeVisible()
  await expect(dest).toBeDisabled()
})

test('a stale draft on the card path is refused whole, the same way a section drop is', async ({ page }) => {
  await stubCards(page)
  let reads = 0
  await page.route(/\/boxes(\?.*)?$/, (route) => {
    reads += 1
    return route.fulfill({ json: { boxes: BOXES, facets: { games: [], sets: {}, rarities: {} } } })
  })
  const sentence = 'RB Origins changed since the map was drawn, so nothing was moved. The map shows it as it is now.'
  await page.route(/\/boxes\/sections\/move-batch$/, (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'draft_stale', message: sentence } } }),
  )
  await page.goto(ROUTE)
  await settleFonts(page)
  await expect(page.locator('.shelf-box')).toHaveCount(3)
  await page.getByRole('button', { name: 'Layout' }).click()
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Some cards' }).click()
  await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u1/ }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await page.getByRole('button', { name: /Put u1 at the end of Promos, in Mixed Singles/ }).click()
  const before = reads
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText(NOTHING_APPLIED)).toBeVisible()
  await expect.poll(() => reads).toBeGreaterThan(before)
  await settleMotion(page)
  await expect(page.locator('.shelf'), 'the refused card move still reads as queued').not.toContainText(/changes? queued/i)
  await expect(page.getByRole('button', { name: 'Confirm', disabled: false }), 'Confirm still offers the refused draft').toHaveCount(0)
})

test('the notice of a failed re-read covers neither a box name nor its sections', async ({ page }) => {
  await openShelf(page)
  let down = false
  await page.route(/\/boxes(\?.*)?$/, (route) => (down ? route.fulfill(failed) : route.fallback()))
  await draftOneMove(page)
  down = true
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.locator('.shelf-mode-bar .shelf-answer')).toBeVisible()
  await settleMotion(page)
  expect(await covered(page, '.shelf-mode-bar .shelf-answer', '.shelf-box-name, .shelf-block'), 'the notice lies over the map').toBe(0)
})

/** Where the bar's press and the first box stand under the page's head, so a scroll is not read as a move. */
async function barAndMap(page: Page, press: string): Promise<{ press: number; map: number }> {
  return page.evaluate((name) => {
    const top = (el: Element) => el.getBoundingClientRect().top
    const head = top(document.querySelector('.bn-page-head')!)
    const button = [...document.querySelectorAll('.shelf-mode-bar .bn-btn')].find((el) => el.textContent?.trim() === name)!
    return { press: top(button) - head, map: top(document.querySelector('.shelf-box')!) - head }
  }, press)
}

/** The rows that the sentence, "What the server said" and Try Again stand on; whether the notice keeps inside the bar;
 *  and whether the bar is at most 8 pixels taller than its own press. */
async function oneLine(page: Page): Promise<{ rows: number; inBar: boolean; barGrowth: boolean }> {
  return page.evaluate(() => {
    const bar = document.querySelector('.shelf-mode-bar')!
    const notice = bar.querySelector('.bn-notice')!
    const parts = ['.bn-notice-text', '.bn-notice-said', '.bn-notice-action'].map((part) => notice.querySelector(part)!.getBoundingClientRect())
    const rows = parts.reduce<number[]>((mids, box) => {
      const mid = (box.top + box.bottom) / 2
      return mids.some((seen) => Math.abs(seen - mid) < 8) ? mids : [...mids, mid]
    }, []).length
    const outer = bar.getBoundingClientRect()
    const inner = notice.getBoundingClientRect()
    const press = bar.querySelector('.bn-btn')!.getBoundingClientRect()
    return { rows, inBar: inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5, barGrowth: outer.height - press.height <= 8.5 }
  })
}

/** Layout and the map stand where they stood, to half a pixel. */
async function heldStill(page: Page, rest: { press: number; map: number }, when: string): Promise<void> {
  const now = await barAndMap(page, 'Layout')
  expect(now.press, `Layout moved ${when}`).toBeCloseTo(rest.press, 0)
  expect(now.map, `the map moved ${when}`).toBeCloseTo(rest.map, 0)
}

/* `narrow`: the page is held under 560 pixels, the width the container query reads. No shipped window that is not a
   phone's gives the page so little, so the case narrows the page itself. */
for (const [width, touch, narrow] of [[1440, false, false], [820, true, false], [820, true, true]] as const) {
  test.describe(`the bar over the map at ${width}${touch ? ', touch' : ''}${narrow ? ', a page under 560' : ''}`, () => {
    test.use({ hasTouch: touch })

    test('the notice of a failed re-read moves neither Layout nor the map, coming or going', async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await openShelf(page)
      if (narrow) {
        await page.addStyleTag({ content: '.bn-page[data-bn-page] { max-width: 540px !important; }' })
        await settleMotion(page)
        const pageWidth = await page.locator('.bn-page[data-bn-page]').evaluate((el) => el.clientWidth)
        expect(pageWidth, 'scope: the page is not under 560').toBeLessThan(560)
      }
      let down = false
      await page.route(/\/boxes(\?.*)?$/, (route) => (down ? route.fulfill(failed) : route.fallback()))
      const rest = await barAndMap(page, 'Layout')
      await draftOneMove(page)
      down = true
      await page.getByRole('button', { name: 'Confirm' }).click()
      const notice = page.locator('.shelf-mode-bar .bn-notice')
      await expect(notice).toContainText(/may be out of date/i)
      await settleMotion(page)
      await heldStill(page, rest, 'when the notice came')
      await expect(notice).toContainText('This map may be out of date.')
      if (!narrow) expect(await oneLine(page), 'the notice is not one line inside the bar').toEqual({ rows: 1, inBar: true, barGrowth: true })

      down = false
      await notice.getByRole('button', { name: /^try again$/i }).click()
      await expect(notice).toHaveCount(0)
      await heldStill(page, rest, 'when the notice went')

      /* In Layout the notice shares the bar with the count of changes: a Confirm and its read that both got no answer,
         with the refusal closed. */
      await page.getByRole('button', { name: 'Done' }).click()
      await draftOneMove(page)
      await page.route(/\/boxes(\?.*)?$/, (route) => route.abort())
      await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.abort())
      await page.getByRole('button', { name: 'Confirm' }).click()
      const bar = page.locator('.shelf-mode-bar')
      const close = page.locator('.shelf').getByRole('button', { name: 'Close' })
      await close.click()
      await expect(close).toHaveCount(0)
      await expect(notice).toContainText('This map may be out of date.')
      await settleMotion(page)
      const sizes = await bar.evaluate((el) => ({
        bar: el.getBoundingClientRect().height,
        sentence: el.querySelector('.bn-notice-text')!.getBoundingClientRect().width,
      }))
      expect.soft(sizes.sentence, 'in Layout the sentence of the notice has no width').toBeGreaterThan(0)
      expect.soft(sizes.bar, 'in Layout the bar with the notice is more than one row of 52 px').toBeLessThanOrEqual(52)
      await expect(bar.getByRole('status').filter({ hasText: '1 change queued.' }), 'the count of changes is out of view').toBeInViewport()
    })
  })
}

test('a refused Confirm answers beside its presses, and they stay where they were', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await openShelf(page)
  await page.route(/\/boxes\/sections\/move-batch$/, (route) => route.fulfill({ status: 503, json: { error: { code: 'store_busy', message: BUSY } } }))
  await draftOneMove(page)
  const before = await barAndMap(page, 'Confirm')
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.locator('.shelf-answer .bn-notice')).toBeVisible()
  await settleMotion(page)
  expect((await barAndMap(page, 'Confirm')).press, 'Confirm moved under the pointer').toBeCloseTo(before.press, 0)
})

test('an empty section’s name and card count each keep to one line', async ({ page }) => {
  await openShelf(page, RESULT, [box(1, 'RB Origins', [section(1, null, 20), section(10, null, 0)])])
  const empty = page.locator('.shelf-block[data-empty="true"]')
  await expect(empty).toHaveCount(1)
  await settleFonts(page)
  const wrapped = await empty.locator('.shelf-block-text > *').evaluateAll((els) =>
    els.filter((el) => el.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(el).lineHeight)).map((el) => el.textContent),
  )
  await expect(empty).toContainText('Section 10')
  expect(wrapped, 'these lines break inside the empty section').toEqual([])
})

const TWO_WIDTHS = [1440, 820] as const

/** Layout is on, Uncommons of RB Origins is lifted and Mixed Singles is picked for it. */
async function liftToMixed(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
  await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
  await expect(page.locator('.shelf-pair .shelf-box')).toHaveCount(2)
}

/** What an element and everything under it is painted with, and the words it holds beyond `known`. Places and sizes are
 *  left out, so two tiles of two widths compare. `skip` leaves a subtree out. */
async function paintOf(at: Locator, known: string, skip = ':not(*)'): Promise<string> {
  return at.evaluate(
    (root, [words, without]) => {
      const out: string[] = []
      const own = new RegExp(words!, 'g')
      for (const el of [root, ...root.querySelectorAll('*')]) {
        if (el !== root && el.closest(without!) !== null) continue
        for (const pseudo of [null, '::before', '::after']) {
          const s = getComputedStyle(el, pseudo)
          if (pseudo !== null && (s.content === 'none' || s.content === 'normal')) continue
          const outline = s.outlineStyle === 'none' ? '' : `${s.outlineStyle} ${s.outlineColor} ${s.outlineWidth}`
          const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').replace(own, '').trim()
          out.push([pseudo ?? el.tagName, s.backgroundColor, s.backgroundImage, s.borderTopStyle, s.borderTopColor, s.borderTopWidth, s.boxShadow, s.opacity, outline, pseudo === null ? text : s.content].join(' | '))
        }
      }
      return out.join('\n')
    },
    [known, skip] as const,
  )
}

for (const width of TWO_WIDTHS) {
  test(`the words for the order of the boxes lie on no box (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    await settleFonts(page)
    await settleMotion(page)
    await expect(page.locator('.shelf-order')).toBeVisible()
    expect(await covered(page, '.shelf-order', '.shelf-box'), 'the words for the order lie on a box').toBe(0)
  })

  test(`in Abyssal Bloom the Cancel over the map is painted as a default press (${width})`, async ({ page }) => {
    await page.addInitScript(() => {
      /* eslint-disable-next-line no-restricted-syntax -- seeds the theme's own device key (deviceMemory.ts) */
      window.localStorage.setItem('banchi.theme', 'abyssal-bloom')
    })
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'abyssal-bloom')
    await page.getByRole('button', { name: 'Layout' }).click()
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await page.mouse.move(0, 0)
    await settleMotion(page)
    const paint = (el: Element) => {
      const s = getComputedStyle(el)
      return { ground: s.backgroundColor, image: s.backgroundImage, edge: s.borderTopColor, shadow: s.boxShadow }
    }
    const usual = await page.getByRole('button', { name: 'Old Box', exact: true }).evaluate(paint)
    const cancel = await page.locator('.shelf-mode-bar').getByRole('button', { name: 'Cancel', exact: true }).evaluate(paint)
    expect(cancel, 'Cancel over the map is not the default press').toEqual(usual)
  })

  test(`with a section lifted there is one Cancel, Put Down puts it down, and the bar asks for no drag (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    const bar = page.locator('.shelf-mode-line')
    await expect(bar, 'control: with nothing lifted the bar says how to start').toContainText('Drag a section')
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await expect(page.getByRole('button', { name: 'Old Box', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Cancel\b/ }), 'two presses read Cancel and mean two acts').toHaveCount(1)
    await expect(bar, 'the bar asks for a drag while the panel asks for a box').not.toContainText('Drag a section')
    await page.getByRole('button', { name: /^Put Down\b/ }).click()
    await expect(page.getByRole('button', { name: 'Old Box', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Confirm' }), 'Put Down left the mode for changes').toBeVisible()
  })

  test(`the choice of what moves stays after a box is picked, until the drop (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stubCards(page)
    const sent = await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    const lift = page.getByRole('region', { name: 'Move sections' })
    const inside = lift.getByRole('button', { name: /^Another Place in/ })
    const down = lift.getByRole('button', { name: /^Put Down\b/ })
    /* A choice that leaves what moves no place in its own box lets that box go, so the bar asks for one again. */
    const asksAgain = async (route: string) => {
      await expect.soft(lift, `${route}: the bar asks for a gap and none is left`).toContainText('Which box does it go to?')
      await expect.soft(inside, `${route}: the box still offers a place inside itself`).toHaveCount(0)
    }

    await page.getByRole('button', { name: 'Move section Old of Old Box' }).click()
    await lift.getByRole('button', { name: 'Some Cards' }).click()
    await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /o1/ }).click()
    await inside.click()
    await lift.getByRole('button', { name: 'This Section' }).click()
    await asksAgain('a box of one section, cards then the section')
    await down.click()

    await page.getByRole('button', { name: 'Move section Commons of RB Origins' }).click()
    await inside.click()
    await lift.getByRole('button', { name: 'This and the 2 After It' }).click()
    await asksAgain('the first section and every one after it')
    await down.click()

    /* Control: sections that are not the whole box keep their place inside it. */
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await inside.click()
    await lift.getByRole('button', { name: 'This and the Next' }).click()
    await expect(inside, 'control: part of a box keeps its own box').toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /just on the far side of Commons/ }), 'control: part of a box keeps a gap').toBeVisible()
    await down.click()

    /* A press on the lit choice changes nothing: the picked card and the picked box stay. */
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    const some = lift.getByRole('button', { name: 'Some Cards' })
    await some.click()
    await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u2/ }).click()
    await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
    const gap = page.getByRole('button', { name: /^Put u2 just on the far side of m2,/ })
    const counted = page.getByRole('region', { name: 'RB Origins', exact: true }).locator('.shelf-block', { hasText: 'Uncommons' })
    await expect(gap, 'control: the picked box draws the gaps of one card').toBeVisible()
    await expect(counted, 'control: the tile counts the picked card').toContainText('1 of 10')
    await expect(some, 'control: the pressed choice is the lit one').toHaveAttribute('aria-pressed', 'true')
    await some.click()
    await afterPaint(page)
    await expect.soft(gap, 'a press on the lit choice dropped the picked box').toBeVisible()
    await expect.soft(counted, 'a press on the lit choice dropped the picked card').toContainText('1 of 10')
    await down.click()

    await liftToMixed(page)
    const whole = page.getByRole('button', { name: 'The Whole Box' })
    await expect(whole, 'the choice of what moves went when the box was picked').toBeVisible()
    await whole.click()
    await page.getByRole('button', { name: /just on the far side of Promos/ }).click()
    await expect(whole, 'control: the choice goes with the drop').toHaveCount(0)
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]!.body).toMatchObject({ moves: [{ kind: 'section', box: 1, first: 1, last: 3, to_box: 2 }] })
  })

  test(`each drop mark stands on the seam between two tiles (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    await liftToMixed(page)
    await settleFonts(page)
    await settleMotion(page)
    const dest = page.getByRole('region', { name: 'Mixed Singles', exact: true })
    const first = (await dest.locator('.shelf-block').first().boundingBox())!
    const last = (await dest.locator('.shelf-block').last().boundingBox())!
    for (const [what, name, seam, tile] of [
      ['before Section 1', /just on the far side of Section 1/, first.x, first],
      ['before Promos', /just on the far side of Promos/, last.x, last],
      ['at the near end', /at the end of Mixed Singles nearest you/, last.x + last.width, last],
    ] as const) {
      const mark = (await dest.getByRole('button', { name }).boundingBox())!
      expect.soft(Math.abs(mark.x + mark.width / 2 - seam), `the mark ${what} stands away from its seam`).toBeLessThanOrEqual(12)
      const middle = mark.y + mark.height / 2
      expect.soft(middle >= tile.y && middle <= tile.y + tile.height, `the mark ${what} stands on a line of its own`).toBe(true)
    }
  })

  test(`the lifted section's cards stand apart, each with its number once (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stubCards(page)
    await page.route(/\/inventory\/1$/, (route) => route.fulfill({ json: inv(1, [[12, 'u1', 2, 12], [13, LONG_NAME, 2, 13], [14, 'u3', 2, 14]]) }))
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await page.getByRole('button', { name: 'Some cards' }).click()
    const list = page.getByRole('list', { name: 'The cards in this section' })
    await expect(list.getByRole('button')).toHaveCount(3)
    await settleMotion(page)
    const seen = await list.evaluate((ol) => {
      const presses = [...ol.querySelectorAll('button')].map((el) => el.getBoundingClientRect())
      const touching = presses.filter((a, i) =>
        presses.some((b, j) => j > i && Math.max(b.left - a.right, a.left - b.right) < 3.5 && Math.max(b.top - a.bottom, a.top - b.bottom) < 3.5),
      ).length
      const marked = [...ol.querySelectorAll('li')].filter((li) => getComputedStyle(li).display === 'list-item' && getComputedStyle(li).listStyleType !== 'none').length
      return { touching, marked }
    })
    expect.soft(seen.marked, 'the list draws its own number beside the number of the card').toBe(0)
    expect.soft(seen.touching, 'card presses that touch the next one').toBe(0)

    /* A long name takes a second line inside its press and carries the whole name. */
    const nameIn = async (card: string | RegExp) => {
      const press = list.getByRole('button', { name: card })
      const outer = (await press.boundingBox())!
      const inner = (await press.locator('.shelf-card-name').boundingBox())!
      return { outer, inner }
    }
    const short = await nameIn(/u1/)
    const long = await nameIn(/Orianna/)
    await expect
      .soft(list.getByRole('button', { name: /Orianna/ }).locator('.shelf-card-name'), 'no title carries the whole of a long card name')
      .toHaveAttribute('title', LONG_NAME)
    expect.soft(long.inner.height, 'a long card name is cut at one line').toBeGreaterThan(short.inner.height * 1.5)
    expect.soft(long.inner.height, 'a long card name takes more than two lines').toBeLessThan(short.inner.height * 2.5)
    expect.soft(long.inner.x + long.inner.width, 'a long card name runs out of its press').toBeLessThanOrEqual(long.outer.x + long.outer.width + 0.5)
    expect.soft(long.inner.y, 'a long card name stands above its press').toBeGreaterThanOrEqual(long.outer.y - 0.5)
    expect(long.inner.y + long.inner.height, 'a long card name runs under its press').toBeLessThanOrEqual(long.outer.y + long.outer.height + 0.5)
  })

  test(`while some cards move, their section is not lit as if it moved whole (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stubCards(page)
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    const source = page.getByRole('region', { name: 'RB Origins', exact: true })
    const tile = async (name: string) => {
      await page.mouse.move(0, 0)
      await settleMotion(page)
      return paintOf(source.locator('.shelf-block', { hasText: name }), `${name}|\\d+ cards?`)
    }
    await liftToMixed(page)
    const whole = await tile('Uncommons')
    const still = await tile('Signatures')
    expect(whole, 'control: a section that moves whole is lit').not.toBe(still)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await page.getByRole('button', { name: 'Some cards' }).click()
    await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u1/ }).click()
    await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
    await expect(page.locator('.shelf-pair .shelf-box')).toHaveCount(2)
    expect(await tile('Signatures'), 'control: a section that stays is not lit').toBe(still)
    expect(await tile('Uncommons'), 'one card of three moves, and the whole section is lit').not.toBe(whole)

    /* The picked count is as wide as its words, in the middle of its tile: a pill across the tile reads as a progress bar. */
    const block = source.locator('.shelf-block', { hasText: 'Uncommons' })
    const counted = block.locator('.bn-pill')
    await expect(counted, 'control: the tile counts the picked card').toHaveText('1 of 10')
    const outer = (await block.boundingBox())!
    const inner = (await counted.boundingBox())!
    expect.soft(inner.width, `the picked count is ${inner.width} px wide on a ${outer.width} px tile`).toBeLessThan(outer.width / 2)
    expect(Math.abs(inner.x + inner.width / 2 - (outer.x + outer.width / 2)), 'the picked count stands off the middle of its tile').toBeLessThanOrEqual(1)
  })

  test(`in a move of cards each gap row shows the number of its card, and every row is one height (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await stubCards(page)
    /* A card's number counts within its section, so it is never its index here. */
    /* Sections enough that the row draws each column at its narrowest, so the long name takes several lines. */
    const narrow = box(2, 'Mixed Singles', Array.from({ length: 24 }, (_, i) => section(i + 1, null, i === 0 ? 2 : 1)))
    await page.route(/\/inventory\/2$/, (route) =>
      route.fulfill({
        json: inv(2, [
          [41, 'Angler Wyrm', 1, 41, 1],
          [42, LONG_NAME, 1, 42, 2],
          ...Array.from({ length: 23 }, (_, i): [number, string, number, number, number] => [57 + i, 'Hunting Blind', i + 2, 57 + i, 1]),
        ]),
      }),
    )
    await openShelf(page, RESULT, [BOXES[0]!, narrow, BOXES[2]!])
    await page.getByRole('button', { name: 'Layout' }).click()
    await page.getByRole('button', { name: 'Move section Uncommons of RB Origins' }).click()
    await page.getByRole('button', { name: 'Some cards' }).click()
    await page.getByRole('list', { name: 'The cards in this section' }).getByRole('button', { name: /u1/ }).click()
    await page.getByRole('button', { name: 'Mixed Singles', exact: true }).click()
    const rows = page.getByRole('region', { name: 'Mixed Singles', exact: true }).locator('.shelf-card-row')
    await expect(rows.nth(2)).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const said = await rows.allInnerTexts()
    for (const [at, number] of [1, 2, 1].entries()) {
      expect.soft(said[at], `the row of card ${number} shows no number`).toMatch(new RegExp(`(^|\\D)${number}(\\D|$)`))
      expect.soft(said[at], 'the row shows the index of the card, not its number').not.toMatch(/41|42|57/)
    }
    const heights = await rows.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
    expect(Math.max(...heights) - Math.min(...heights), `rows of ${heights.join(', ')} px: a long name knocks the columns out of line`).toBeLessThanOrEqual(1)
  })

  test(`a queued move marks the moved section and both of its boxes (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openShelf(page)
    await page.getByRole('button', { name: 'Layout' }).click()
    const boxOf = (name: string) => page.getByRole('region', { name, exact: true })
    const boxPaint = async (name: string) => {
      await page.mouse.move(0, 0)
      await settleMotion(page)
      return paintOf(boxOf(name), 'RB Origins|Mixed Singles|Old Box|\\d+ cards?', '.shelf-box-body')
    }
    const tilePaint = (box: string, name: string) => paintOf(boxOf(box).locator('.shelf-block', { hasText: name }), `${name}|\\d+ cards?`)
    const plain = await boxPaint('Old Box')
    expect(await boxPaint('RB Origins'), 'control: before a move the boxes look alike').toBe(plain)
    expect(await boxPaint('Mixed Singles'), 'control: before a move the boxes look alike').toBe(plain)
    expect(await tilePaint('RB Origins', 'Uncommons'), 'control: before a move the tiles look alike').toBe(await tilePaint('Mixed Singles', 'Promos'))

    await queueOneMove(page)
    await expect(page.getByText('1 change queued.', { exact: false })).toBeVisible()
    const still = await boxPaint('Old Box')
    expect.soft(await boxPaint('RB Origins'), 'the box the section left has no mark').not.toBe(still)
    expect.soft(await boxPaint('Mixed Singles'), 'the box the section joins has no mark').not.toBe(still)
    expect(await tilePaint('Mixed Singles', 'Uncommons'), 'the moved section has no mark').not.toBe(await tilePaint('Mixed Singles', 'Promos'))
  })

  test(`an undone receipt drops the room its hand steps held (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const steps = Array.from({ length: 9 }, (_, i) => `Step ${i + 1}: take out the divider and the cards on your side of it.`)
    await openShelf(page, { ...RESULT, receipt: { ...RESULT.receipt, steps } })
    await draftOneMove(page)
    await page.getByRole('button', { name: 'Confirm' }).click()
    const receipt = page.locator('.shelf-receipt')
    await expect(receipt).toContainText('Step 9')
    await settleMotion(page)
    const full = (await receipt.boundingBox())!.height
    expect(full, 'control: the steps make the receipt tall').toBeGreaterThan(300)
    await page.keyboard.press('u')
    await expect(receipt).not.toContainText('Step 9')
    await settleMotion(page)
    expect((await receipt.boundingBox())!.height, 'the undone receipt keeps the height of the steps').toBeLessThanOrEqual(180)
  })
}
