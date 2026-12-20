import { expect, type Locator, type Page } from '@playwright/test'
import { describeShifts, readShifts, sumOf } from './layoutShift'

/* THE CHANGED-ELSEWHERE TOAST, ONE HOME for the cases that prove it: `inventory-changed-elsewhere.spec.ts`
 * (search results, the box under the Manage sheet, the control, a later toast) and
 * `capture-changed-elsewhere.spec.ts` (the Capture rail). A case finds the toast by its words and its press
 * by its name, so a builder who moves the toast's markup keeps the cases. */

/** The toast a return to the window shows, found by its words (`kit/toast.tsx` draws one `.bn-toast` per toast). */
export const changedToast = (page: Page): Locator => page.locator('.bn-toast', { hasText: 'This changed in another window.' })

/** Its press: the one control the person uses to show the new answer. */
export const showAgain = (page: Page): Locator => changedToast(page).getByRole('button', { name: 'Show it again' })

/** A RETURN TO THE WINDOW is the two events the return read listens for, fired together, as a focus and a
 *  visibility change are when the person comes back. Nothing is clicked and no clock is advanced: a case waits
 *  on what the screen shows, never on a timer. */
export async function returnToWindow(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

export type Rect = { left: number; top: number; right: number; bottom: number }

/** The drawn box of `loc`. Fails the case, naming `label`, when the element is not drawn. */
export async function rectOf(loc: Locator, label: string): Promise<Rect> {
  await expect(loc, `${label} is drawn`).toBeVisible()
  const b = await loc.boundingBox()
  expect(b, `${label} has a box`).not.toBeNull()
  const { x, y, width, height } = b ?? { x: 0, y: 0, width: 0, height: 0 }
  return { left: x, top: y, right: x + width, bottom: y + height }
}

export const overlaps = (a: Rect, b: Rect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Layout shifts that began at or after `mark`, the page's clock at the moment of the return. Nothing on screen
 *  may move between the return and the press (D313), so the sum is zero. */
export async function shiftsSince(page: Page, mark: number): Promise<void> {
  const { shifts } = await readShifts(page)
  const after = shifts.filter((s) => s.at >= mark)
  expect(sumOf(after), `something on screen moved after the return: ${describeShifts(after)}`).toBe(0)
}

/** A promise a case opens, to hold one read until the case has looked at what the screen shows meanwhile. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, open: () => release() }
}
