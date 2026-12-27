import { expect, type Locator, type Page } from '@playwright/test'

/* The Orders page's Filters sheet. One home for the facet picks that `orders.spec.ts` and
 * `order-walk.spec.ts` both make, so a case that asks whether a buyer is under Open or Done calls
 * these instead of copying them. */

/** THE FILTER BAR IS ONE LINE (the owner, 2026-09-24): every facet, the sort and the hide toggle
 *  are in the Filters sheet. Open it, returning the sheet's body. */
export async function openFilters(page: Page): Promise<Locator> {
  await page.locator('main.orders .bn-filterbar-trigger').click()
  const body = page.locator('.bn-filterbar-sheet-body')
  await expect(body).toBeVisible()
  return body
}

/** Close the Filters sheet: a first Escape may only close a pick list inside it. */
export async function closeFilters(page: Page): Promise<void> {
  const body = page.locator('.bn-filterbar-sheet-body')
  await page.keyboard.press('Escape')
  if (await body.isVisible()) await page.keyboard.press('Escape')
  await expect(body).toBeHidden()
}

/** Pick one option of a facet, through the Filters sheet. */
export async function pickFacet(page: Page, facet: string, option: RegExp): Promise<void> {
  const body = await openFilters(page)
  await body.getByRole('button', { name: new RegExp(`^${facet}`) }).click()
  await page.getByRole('listbox', { name: facet }).getByRole('option', { name: option }).click()
  await closeFilters(page)
}

/** Done buyers only: the Open pick comes off, then Done goes on. */
export async function showDoneOnly(page: Page): Promise<void> {
  await pickFacet(page, 'Show', /^Open/)
  await pickFacet(page, 'Show', /^Done/)
}

/** The end of a row's count, as drawn: `.bn-live-count` holds more room than its figures, so the
 *  element's own box says nothing about where they end. */
type Spot = { readonly left: number; readonly right: number; readonly mid: number }
type RowSpots = {
  readonly kind: 'pick' | 'sort' | 'hide'
  readonly name: string
  readonly top: number
  readonly bottom: number
  readonly label: Spot | null
  readonly value: Spot | null
  readonly mark: Spot | null
  readonly cross: Spot | null
  readonly arrow: Spot | null
  readonly direction: Spot | null
  readonly count: Spot | null
}

function measureRows(body: Locator): Promise<RowSpots[]> {
  return body.evaluate((root) => {
    const spot = (rect: DOMRect) => ({ left: rect.left, right: rect.right, mid: rect.top + rect.height / 2 })
    const box = (row: Element, selector: string) => {
      const el = row.querySelector(selector)
      if (el === null || getComputedStyle(el).visibility === 'hidden') return null
      /* The mark as drawn: the pick's arrow carries padding around its glyph. A hide row's mark is a drawn box. */
      const rect = el.getBoundingClientRect()
      const at = getComputedStyle(el)
      const pad = selector === '.bn-hidetoggle-mark' ? [0, 0] : [parseFloat(at.paddingLeft), parseFloat(at.paddingRight)]
      return spot(new DOMRect(rect.left + pad[0]!, rect.top, rect.width - pad[0]! - pad[1]!, rect.height))
    }
    const words = (row: Element, selector: string) => {
      const el = row.querySelector(selector)
      if (el === null) return null
      const range = document.createRange()
      range.selectNodeContents(el)
      return spot(range.getBoundingClientRect())
    }
    return [...root.querySelectorAll('.bn-fchip, .bn-sort, .bn-hidetoggle')].map((row) => {
      const kind = row.classList.contains('bn-sort') ? 'sort' : row.classList.contains('bn-hidetoggle') ? 'hide' : 'pick'
      const rect = row.getBoundingClientRect()
      const label = words(row, kind === 'hide' ? '.bn-hidetoggle-label' : '.bn-pick-label')
      return {
        kind,
        name: (row.querySelector('.bn-pick-label, .bn-hidetoggle-label')?.textContent ?? '').trim(),
        top: rect.top,
        bottom: rect.bottom,
        label,
        value: words(row, '.bn-pick-value'),
        mark: box(row, '.bn-hidetoggle-mark'),
        cross: box(row, '.bn-fchip-clear svg'),
        arrow: kind === 'pick' ? box(row, '.bn-pick-chev') : null,
        direction: box(row, '.bn-sort-dir svg'),
        count: words(row, '.bn-hidetoggle-count'),
      }
    })
  })
}

/** THE OPEN FILTER WINDOW'S ROWS LINE UP: one gap inside a group and one larger gap between the
 *  picks with the sort and the hide rows, one right edge for every end mark, one height and one
 *  text line. The window must hold a set pick, an unset pick, the sort and at least one hide row.
 *  The hide counts are read as the store gave them, then with five figures written over the last. */
export async function expectFilterRowsLineUp(body: Locator, barHeight: number, hideRows: number): Promise<void> {
  const rows = await measureRows(body)
  const picks = rows.filter((row) => row.kind === 'pick')
  const hides = rows.filter((row) => row.kind === 'hide')
  expect(rows.filter((row) => row.kind === 'sort').length, 'the window has no sort row').toBe(1)
  expect(hides.length, 'the window does not hold its hide rows').toBe(hideRows)
  const crosses = picks.flatMap((row) => (row.cross === null ? [] : [row.cross]))
  const arrows = picks.filter((row) => row.cross === null)
  expect(crosses.length, 'the window has no set pick with a cross').toBeGreaterThan(0)
  expect(arrows.length, 'the window has no unset pick with an arrow').toBeGreaterThan(0)

  const gaps = rows.slice(1).map((row, at) => ({ px: row.top - rows[at]!.bottom, between: row.kind === 'hide' && rows[at]!.kind !== 'hide' }))
  const said = gaps.map((gap) => Math.round(gap.px * 10) / 10).join(', ')
  const within = gaps.filter((gap) => !gap.between).map((gap) => gap.px)
  const between = gaps.filter((gap) => gap.between).map((gap) => gap.px)
  expect(between.length, 'the hide rows are not one group under the picks and the sort').toBe(1)
  expect.soft(Math.max(...within) - Math.min(...within), `the rows of one group stand at different gaps (all gaps: ${said})`).toBeLessThanOrEqual(0.5)
  expect.soft(between[0]! - Math.max(...within), `no larger gap parts the hide rows from the picks and the sort (all gaps: ${said})`).toBeGreaterThan(0.5)

  const edge = crosses[0]!.right
  const offEdge = (spot: Spot | null) => Math.abs((spot?.right ?? Number.NaN) - edge)
  for (const row of arrows) expect.soft(offEdge(row.arrow), `the arrow of ${row.name} is off the cross's right edge`).toBeLessThanOrEqual(0.5)
  expect.soft(offEdge(rows.find((row) => row.kind === 'sort')!.direction), "the sort's direction mark is off the cross's right edge").toBeLessThanOrEqual(0.5)
  for (const row of hides) expect.soft(offEdge(row.count), `the count of ${row.name} is off the cross's right edge`).toBeLessThanOrEqual(0.5)

  const labelStart = picks[0]!.label!.left
  for (const row of hides) {
    expect.soft(Math.abs(row.mark!.left - labelStart), `the mark of ${row.name} does not begin where a pick's label does`).toBeLessThanOrEqual(0.5)
    expect.soft(row.label!.left - row.mark!.right, `the words of ${row.name} left their mark`).toBeLessThanOrEqual(12)
  }
  for (const row of rows) {
    expect.soft(Math.abs(row.bottom - row.top - barHeight), `the row ${row.name} has not the bar's height`).toBeLessThanOrEqual(0.5)
    const middle = (row.top + row.bottom) / 2
    for (const part of ['label', 'value', 'mark', 'cross', 'arrow', 'direction', 'count'] as const) {
      const spot = row[part]
      if (spot !== null) expect.soft(Math.abs(spot.mid - middle), `the ${part} of ${row.name} is off the row's center line`).toBeLessThanOrEqual(1)
    }
  }

  await body.locator('.bn-hidetoggle-count').last().evaluate((el) => {
    el.firstChild!.nodeValue = '12,345'
  })
  const long = (await measureRows(body)).filter((row) => row.kind === 'hide').at(-1)!
  expect.soft(offEdge(long.count), "a five-figure count is off the cross's right edge").toBeLessThanOrEqual(0.5)
}
