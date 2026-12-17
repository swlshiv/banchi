// Protects: No floating layer that a screen's own disclosure opens draws over text that the person is still reading on that screen.
// Governs: D284, D313

import type { Page } from '@playwright/test'

import { afterPaint, settleMotion } from './motionSettled'
import { openSettled } from './routeSweep'

/* THE OVERLAP CHECK, `layout-checks.spec.ts`'s first check. It OPENS every disclosure on a screen, one at
 * a time, and after each opening reads the floating layers that the opening ADDS. Then it closes the
 * disclosure again (a second click, Escape, or a reload of the screen) before the next one.
 *
 * THE DISCLOSURES. A visible control inside `.bn-view` with `aria-expanded="false"`, and a closed `<details>`
 * (its `<summary>`). Each is marked `data-layout-probe="<n>"` at the landing state and clicked by that
 * mark, so a re-render cannot pick the wrong one. ONE LEVEL ONLY: a disclosure that exists only inside an
 * opened panel is not reached (a Deviation in the spec's header).
 *
 * A PRESS THAT NAVIGATES, OR OPENS A MODAL DIALOG (`role="dialog"` with `aria-modal="true"`), IS NOT A
 * DISCLOSURE. It is skipped and named in `skipped`; a navigation reloads the screen, and a modal is
 * dismissed with Escape.
 *
 * A FLOATING LAYER is a visible element whose computed `position` is `absolute` or `fixed`. Not counted:
 *   - the shell chrome (`CHROME` below: the sidebar, top bar, tab bar, skip link, banner, drawer, toast
 *     stack, the palette, the `?` sheet and anything the shell marks `data-bn-overlay`; the class names are
 *     `App.tsx`'s own);
 *   - a transient picker: `role` menu, listbox, tooltip, dialog or combobox. These may cover the page, by
 *     design. This is the check's decision, and it is named here so the next reader can argue it.
 *   - a layer already shown at the landing state (marked `data-layout-base` by `markLanding`). It is permanent
 *     screen furniture, such as a capture preview or a corner mark, not something a disclosure draws. This
 *     check does not read it; a landing check would have to.
 * A full-viewport fixed layer that an opening adds (a scrim, a full-page backdrop, such as the review
 * rail's) is read as a modal: the opening is skipped and named in `skipped`, the same as an `aria-modal`
 * dialog. Its covered text is not read, so the rail's own text is not reported here.
 * `position: sticky` is NOT a floating layer. A sticky bar holds its own room in the flow (D313), so it
 * covers nothing it did not push out of the way.
 *
 * THE COVER. A text node in `.bn-view`, outside the layer, whose line rect meets the layer's box, is covered
 * when `document.elementFromPoint` at the centre of that overlap is inside the layer. A line rect, not a
 * bounding box, so wrapped text is read line by line. The text of the disclosure that opened the layer is
 * exempt. A text node whose parent is an ancestor of the layer is exempt too: it is the layer's container,
 * not text the layer lies over.
 *
 * FINDING KEY: the layer's tag and first class, plus the first 40 characters of the covered text, for example
 * `ul.send-names Example Card Name`. An allow entry names that key.
 *
 * THE MUTATION PROOF. `LAYOUT_OVERLAP_MUTATE=<route>` makes that route draw a fixed layer over a text line,
 * after its first disclosure opens (`injectOverlapDefect`). Nothing under `app/src` is edited.
 *
 * Every function that runs in the page is self-contained: Playwright serialises it with `toString()`. */

export interface OverlapFinding {
  key: string
  detail: string
}

export interface OverlapRead {
  findings: OverlapFinding[]
  /** Disclosures marked at the landing state. */
  marked: number
  /** Disclosures actually clicked. */
  opened: number
  /** Presses that were not read as disclosures, or could not be clicked, each named. */
  skipped: string[]
}

/** The shell chrome's classes, as `App.tsx` writes them. A layer under any of these is not read. */
export const CHROME =
  '.bn-side, .bn-topbar, .bn-tabbar, .bn-skip, .bn-banner, .bn-banner-slot, .bn-drawer, .kit-toasts, .bn-cmdk, .bn-whichkey, [data-bn-overlay]'

const TRANSIENT = '[role="menu"], [role="listbox"], [role="tooltip"], [role="dialog"], [role="combobox"]'

const probeOf = (index: number): string => `.bn-view [data-layout-probe="${index}"]`

/** Mark the landing state: every shown absolute or fixed element gets `data-layout-base`, so an opening reads
 *  only the layers it adds. Then mark each visible disclosure from `start`, and return the next free mark.
 *  Self-contained. */
export function markLanding(start: number): number {
  let next = start
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    const position = getComputedStyle(el).position
    if (position !== 'absolute' && position !== 'fixed') continue
    const box = el.getBoundingClientRect()
    if (box.width > 0 && box.height > 0) el.setAttribute('data-layout-base', '1')
  }
  const view = document.querySelector('.bn-view')
  if (view === null) return next
  for (const el of Array.from(view.querySelectorAll('[aria-expanded="false"], details:not([open]) > summary'))) {
    if (el.hasAttribute('data-layout-probe')) continue
    const box = el.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0 || getComputedStyle(el).visibility !== 'visible') continue
    el.setAttribute('data-layout-probe', String(next))
    next += 1
  }
  return next
}

/** Is the disclosure at `probe` open? Self-contained. */
export function isOpen(probe: string): boolean {
  const el = document.querySelector(probe)
  if (el === null) return false
  if (el.getAttribute('aria-expanded') === 'true') return true
  const details = el.closest('details')
  return details !== null && details.open
}

/** Every floating layer on the page, read against the `.bn-view` text it lies over. Self-contained. */
export function readCovered(arg: { chrome: string; probe: string; transient: string }): OverlapFinding[] {
  const view = document.querySelector('.bn-view')
  if (view === null) return []
  const trigger = document.querySelector(arg.probe)
  const shown = (el: Element): boolean => {
    const box = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return box.width > 0 && box.height > 0 && cs.visibility === 'visible' && cs.display !== 'none'
  }
  const floating = Array.from(document.body.querySelectorAll('*')).filter((el) => {
    const position = getComputedStyle(el).position
    return (
      (position === 'absolute' || position === 'fixed') &&
      shown(el) &&
      !el.hasAttribute('data-layout-base') &&
      el.closest(arg.chrome) === null &&
      el.closest(arg.transient) === null
    )
  })
  const layers = floating.filter((el) => !floating.some((other) => other !== el && other.contains(el)))
  const out: OverlapFinding[] = []
  for (const layer of layers) {
    const first = typeof layer.className === 'string' ? layer.className.trim().split(/\s+/)[0] : ''
    const label = first ? `${layer.tagName.toLowerCase()}.${first}` : layer.tagName.toLowerCase()
    layer.scrollIntoView({ block: 'center', inline: 'nearest' })
    const box = layer.getBoundingClientRect()
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      const parent = node.parentElement
      if (text === '' || parent === null) continue
      if (layer.contains(parent) || parent.contains(layer)) continue
      if (trigger !== null && trigger.contains(parent)) continue
      if (!shown(parent)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const covered = Array.from(range.getClientRects()).some((line) => {
        const x0 = Math.max(line.left, box.left)
        const x1 = Math.min(line.right, box.right)
        const y0 = Math.max(line.top, box.top)
        const y1 = Math.min(line.bottom, box.bottom)
        if (x1 <= x0 || y1 <= y0) return false
        const x = (x0 + x1) / 2
        const y = (y0 + y1) / 2
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false
        const top = document.elementFromPoint(x, y)
        return top !== null && layer.contains(top)
      })
      if (covered) out.push({ key: `${label} ${text.slice(0, 40)}`, detail: `${label} covers "${text.slice(0, 80)}"` })
    }
  }
  return out
}

/** Does the opening add a fixed layer that covers the whole viewport (a scrim or a full-page backdrop)? Such an
 *  opening is read as a modal and skipped. Self-contained. */
export function hasBackdrop(arg: { chrome: string; transient: string }): boolean {
  return Array.from(document.body.querySelectorAll('*')).some((el) => {
    if (getComputedStyle(el).position !== 'fixed' || el.hasAttribute('data-layout-base')) return false
    if (el.closest(arg.chrome) !== null || el.closest(arg.transient) !== null) return false
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && box.left <= 0 && box.top <= 0 && box.right >= innerWidth && box.bottom >= innerHeight
  })
}

/** The mutation proof's defect: a fixed layer over the first line of text outside the disclosure. Self-contained. */
export function injectOverlapDefect(probe: string): void {
  const view = document.querySelector('.bn-view')
  if (view === null) return
  const trigger = document.querySelector(probe)
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement
    if (parent === null || (node.textContent ?? '').trim() === '') continue
    if (trigger !== null && trigger.contains(parent)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const line = range.getBoundingClientRect()
    if (line.width < 4 || line.top < 0 || line.bottom > innerHeight) continue
    const layer = document.createElement('div')
    layer.className = 'layout-mutant'
    layer.setAttribute(
      'style',
      `position:fixed;left:${line.left}px;top:${line.top}px;width:${line.width + 40}px;height:${line.height + 8}px;background:#fff;z-index:50`,
    )
    document.body.appendChild(layer)
    return
  }
}

const firstLine = (error: unknown): string => String(error).split('\n')[0] ?? ''

/** Open every disclosure on the landing state of `route`, one at a time, and read the layers each opening
 *  draws. The page is left as it was found. */
export async function readOverlaps(page: Page, route: string, mutate: boolean): Promise<OverlapRead> {
  const found = new Map<string, OverlapFinding>()
  const skipped: string[] = []
  let opened = 0
  let injected = false
  const modalOpen = async (): Promise<boolean> =>
    (await page.locator('[role="dialog"][aria-modal="true"]').count()) > 0 ||
    (await page.evaluate(hasBackdrop, { chrome: CHROME, transient: TRANSIENT }))
  let marked = await page.evaluate(markLanding, 0)
  for (let index = 0; index < marked; index += 1) {
    const probe = page.locator(probeOf(index))
    if (!(await probe.isVisible())) continue
    const label = ((await probe.textContent()) ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
    const before = page.url()
    try {
      await probe.click({ timeout: 5_000 })
    } catch (error) {
      skipped.push(`"${label}": could not be clicked (${firstLine(error)})`)
      continue
    }
    opened += 1
    await afterPaint(page)
    await settleMotion(page)
    if (page.url() !== before) {
      skipped.push(`"${label}": navigates, so it is not a disclosure`)
      await openSettled(page, route)
      marked = await page.evaluate(markLanding, 0)
      continue
    }
    if (await modalOpen()) {
      skipped.push(`"${label}": opens a modal dialog or a full-page layer, so it is not a disclosure`)
      await page.keyboard.press('Escape')
      await afterPaint(page)
      await settleMotion(page)
      if (await modalOpen()) {
        await openSettled(page, route)
        marked = await page.evaluate(markLanding, 0)
      }
      continue
    }
    if (mutate && !injected) {
      injected = true
      await page.evaluate(injectOverlapDefect, probeOf(index))
    }
    for (const one of await page.evaluate(readCovered, { chrome: CHROME, probe: probeOf(index), transient: TRANSIENT })) {
      if (!found.has(one.key)) found.set(one.key, { key: one.key, detail: `${one.detail}, once "${label}" opens` })
    }
    if (await page.evaluate(isOpen, probeOf(index))) {
      await probe.click({ timeout: 5_000 }).catch(() => undefined)
      await afterPaint(page)
      await settleMotion(page)
    }
    if (await page.evaluate(isOpen, probeOf(index))) {
      await page.keyboard.press('Escape')
      await afterPaint(page)
      await settleMotion(page)
    }
    if (await page.evaluate(isOpen, probeOf(index))) {
      skipped.push(`"${label}": would not close, so the screen was reloaded`)
      await openSettled(page, route)
      marked = await page.evaluate(markLanding, 0)
    }
  }
  return { findings: [...found.values()], marked, opened, skipped }
}
