import { expect, type Locator, type Page } from '@playwright/test'
import { settleAnimations } from './shell'

/* A REFUSAL TOAST STAYS until dismissed, so it must never stand on an open dialog's title, Close or buttons, and it must not
 * move them when it comes or goes. The one home for both readings. */

export type Control = readonly [name: string, at: Locator]

/* The live stack alone: the Kit sheet draws still pictures of toasts on the page itself. */
const STANDING = '.bn-toasts .bn-toast:not([data-leaving])'

/** One refusal that stays, pushed on the product's own stack: a dialog's scrim keeps a case from pressing what raises it. */
export async function raiseRefusal(page: Page): Promise<void> {
  const before = await page.locator(STANDING).count()
  await page.evaluate(async () => {
    const kit = (await import('/src/kit/toast.tsx' as string)) as {
      toast: (input: { kind: 'refusal'; title: string; body: string }) => number
    }
    kit.toast({
      kind: 'refusal',
      title: 'Nothing was paid for',
      body: 'Run 2026-09-25-box9-01 is already paying to read 3 of these cards. Nothing in this send was started.',
    })
  })
  await expect(page.locator(STANDING)).toHaveCount(before + 1)
  await settleAnimations(page)
}

/** The names of the controls that any standing toast overlaps by so much as a pixel. */
async function covered(page: Page, controls: readonly Control[]): Promise<string[]> {
  const toasts = await page.locator(STANDING).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  const names: string[] = []
  for (const [name, at] of controls) {
    const box = await at.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect)
    if (toasts.some((t) => t.left < box.right && t.right > box.left && t.top < box.bottom && t.bottom > box.top)) names.push(name)
  }
  return names
}

/** Where each control stands, read without scrolling anything. */
export async function placesOf(controls: readonly Control[]): Promise<Record<string, string>> {
  const places: Record<string, string> = {}
  for (const [name, at] of controls) {
    places[name] = await at.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n)).join(' ')
    })
  }
  return places
}

/** Whether the newest toast can have its Dismiss pressed: not hidden, off the window or under the dialog. An older one may
 *  stand behind a newer one, so only the newest is asked. */
async function newestPressable(page: Page): Promise<boolean> {
  return page
    .locator(STANDING)
    .last()
    .evaluate((toast) => {
      const close = toast.querySelector('.bn-toast-close')
      if (close === null) return false
      const r = close.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return hit !== null && toast.contains(hit)
    })
}

/** Newest first, the order a person can reach them in when they stand one behind another. */
export async function dismissToasts(page: Page): Promise<void> {
  const open = page.locator(`${STANDING} .bn-toast-close`)
  for (let left = await open.count(); left > 0; left -= 1) await open.last().click()
  await expect(page.locator('.bn-toasts .bn-toast')).toHaveCount(0)
  await settleAnimations(page)
}

/** One, two and three toasts come: none covers a control, none moves one, and the newest can be dismissed. They are left
 *  standing. Returns where the controls stood before the first. */
export async function toastsComeAndKeepClear(page: Page, controls: readonly Control[]): Promise<Record<string, string>> {
  await settleAnimations(page)
  const before = await placesOf(controls)
  for (let standing = 1; standing <= 3; standing += 1) {
    await raiseRefusal(page)
    expect.soft(await covered(page, controls), `${standing} standing toasts cover these controls of the dialog`).toEqual([])
    expect.soft(await placesOf(controls), `toast ${standing} arriving moved a control of the dialog`).toEqual(before)
    expect.soft(await newestPressable(page), `${standing} standing toasts, and the newest cannot be dismissed`).toBe(true)
  }
  return before
}

/** Some scroll of the dialog's own body shows the whole control with no toast on it. */
export async function canBeScrolledClear(body: Locator, target: Locator): Promise<boolean> {
  const element = await target.elementHandle()
  return body.evaluate(
    (scroller, { el, standing }) => {
      if (el === null) return false
      const held = scroller.scrollTop
      let clear = false
      for (let top = 0; !clear && top <= scroller.scrollHeight - scroller.clientHeight + 9; top += 10) {
        scroller.scrollTop = top
        const view = scroller.getBoundingClientRect()
        const r = el.getBoundingClientRect()
        const inView = r.top >= view.top - 1 && r.bottom <= view.bottom + 1
        clear =
          inView &&
          [...document.querySelectorAll(standing)].every((toast) => {
            const t = toast.getBoundingClientRect()
            return !(t.left < r.right && t.right > r.left && t.top < r.bottom && t.bottom > r.top)
          })
      }
      scroller.scrollTop = held
      return clear
    },
    { el: element, standing: STANDING },
  )
}
