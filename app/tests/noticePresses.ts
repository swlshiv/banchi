import { expect, type Locator, type Page } from '@playwright/test'
import { settleMotion } from './motionSettled'

/* A CUT BUTTON IS STILL "VISIBLE". Each press of a notice lies inside the notice and inside the window, and a real click at
 * its centre lands on it. The click is stopped at the notice, so it presses nothing in the app. `presses` names every button
 * the notice holds. */
export async function expectPressesReach(page: Page, notice: Locator, presses: (string | RegExp)[], where: string): Promise<void> {
  await expect(notice.getByRole('button'), `${where}: the notice holds these presses and no other`).toHaveCount(presses.length)
  await settleMotion(page)
  await notice.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const view = page.viewportSize()!
  for (const name of presses) {
    const button = notice.getByRole('button', { name, exact: true })
    const what = `${where}: ${String(name)}`
    const outer = (await notice.boundingBox())!
    const box = (await button.boundingBox())!
    const past = (left: number, top: number, right: number, bottom: number) =>
      Math.max(0, Math.round(Math.max(left - box.x, top - box.y, box.x + box.width - right, box.y + box.height - bottom)))
    expect.soft(past(outer.x, outer.y, outer.x + outer.width, outer.y + outer.height), `${what} is inside the notice (px past it)`).toBe(0)
    expect.soft(past(0, 0, view.width, view.height), `${what} is inside the window (px past it)`).toBe(0)

    await notice.evaluate((el) => {
      const seen = el as HTMLElement & { hit?: string; stop?: (event: Event) => void }
      seen.hit = ''
      seen.stop = (event) => {
        seen.hit = (event.target as Element).closest('button')?.textContent ?? ''
        event.preventDefault()
        event.stopPropagation()
      }
      el.addEventListener('click', seen.stop, true)
    })
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const hit = await notice.evaluate((el) => {
      const seen = el as HTMLElement & { hit?: string; stop?: (event: Event) => void }
      el.removeEventListener('click', seen.stop!, true)
      return seen.hit
    })
    expect.soft(hit, `${what} is reached by a click`).toBe(await button.textContent())
  }
}

/** The text of the button a press at `button`'s center would reach, or '' for none. It presses nothing, so a layer
 *  that closes on an outside press stays open. */
export async function buttonOnTop(page: Page, button: Locator): Promise<string> {
  const box = (await button.boundingBox())!
  return page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.textContent ?? '', [box.x + box.width / 2, box.y + box.height / 2])
}

/* PRESSES ON A ROW OF THEIR OWN. Every press starts below the sentence, the sentence keeps most of the notice's width, and
 * no press lies over "What the server said". */
export async function expectPressesUnder(page: Page, notice: Locator, where: string): Promise<void> {
  await settleMotion(page)
  const outer = (await notice.boundingBox())!
  const text = (await notice.locator('.bn-notice-text').boundingBox())!
  const said = (await notice.locator('.bn-notice-said > summary').boundingBox())!
  const presses = await notice.getByRole('button').evaluateAll((buttons) => buttons.map((one) => one.getBoundingClientRect().toJSON() as DOMRect))
  const under = Math.round(Math.min(...presses.map((one) => one.top)) - (text.y + text.height))
  expect.soft(under, `${where}: every press starts below the text (px below it)`).toBeGreaterThanOrEqual(0)
  expect.soft(text.width / outer.width, `${where}: the text keeps most of the notice's width`).toBeGreaterThan(0.75)
  const over = presses.filter(
    (one) => one.left < said.x + said.width && one.right > said.x && one.top < said.y + said.height && one.bottom > said.y,
  )
  expect.soft(over.length, `${where}: no press lies over "What the server said"`).toBe(0)
}
