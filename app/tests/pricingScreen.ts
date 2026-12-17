// Protects: The steps that reach a Pricing row behind the folded screen (the rest of the list, a row's details sheet, the sort and filter menu) are one set of calls, so no spec re-states them.
// Governs: D277, D218

import { expect, type Locator, type Page } from '@playwright/test'

const VIEW = 'main.pricing'

/** Opens the rest of the list: the summary line's press. Nothing folded means no summary line, and the call does nothing. A second call finds it open and does nothing. */
export async function showRest(page: Page): Promise<void> {
  /* THE PRESS IS DRAWN WITH THE LIST, a moment after its first row: wait for either before the count, or a press still
   * on its way reads as no press at all and the rest stays folded. */
  await page.locator(`${VIEW} .pricing-summary-press, ${VIEW} .pricing-row`).first().waitFor()
  const press = page.locator(`${VIEW} .pricing-summary-press`)
  if ((await press.count()) === 0) return
  if ((await press.getAttribute('aria-expanded')) !== 'true') await press.click()
  await expect(page.locator(`${VIEW} .pricing-rest`)).toBeVisible()
}

/** Opens the details sheet of the row whose name holds `name` and returns the sheet. Details are a side sheet, never a row's own drawer. */
export async function openDetails(page: Page, name: string): Promise<Locator> {
  await page.locator(`${VIEW} .pricing-row`).filter({ hasText: name }).locator('.pricing-more').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  return sheet
}

/** Opens the sheet that holds the filter bar's facets and sort, and returns its body. */
export async function openFilterSheet(page: Page): Promise<Locator> {
  await page.locator(`${VIEW} .bn-filterbar-trigger`).click()
  const body = page.locator('.bn-filterbar-sheet-body')
  await expect(body).toBeVisible()
  return body
}

/** Picks one option of a facet in the filter sheet, such as the sort ("Sort", "Market price"). Column headers are gone; sort is this menu. */
export async function pickFilter(page: Page, facet: string, option: RegExp): Promise<void> {
  const body = await openFilterSheet(page)
  await body.getByRole('button', { name: new RegExp(`^${facet}`) }).click()
  await page.getByRole('listbox', { name: facet }).getByRole('option', { name: option }).click()
  await page.keyboard.press('Escape')
  if (await body.isVisible()) await page.keyboard.press('Escape')
  await expect(body).toBeHidden()
}

/** Turns the sort over from the Sort menu's sheet: the direction button ("Order: High to Low. Press to reverse.") sits with the menu. */
export async function reverseSort(page: Page): Promise<void> {
  const body = await openFilterSheet(page)
  await body.getByRole('button', { name: /^Order: / }).click()
  await page.keyboard.press('Escape')
  if (await body.isVisible()) await page.keyboard.press('Escape')
  await expect(body).toBeHidden()
}

/** Reloads the list and opens its rest. The list draws its summary line once it has arrived, so the wait is for that line or a row. */
export async function reloadList(page: Page): Promise<void> {
  await page.reload()
  await expect(page.locator(`${VIEW} .pricing-summary-press, ${VIEW} .pricing-row`).first()).toBeVisible()
  await showRest(page)
}
