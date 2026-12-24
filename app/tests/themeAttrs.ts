import type { Page } from '@playwright/test'

import { THEMES } from '../src/deviceMemory'
import { afterPaint, settleMotion } from './motionSettled'

/* THE ATTRIBUTES A THEME PUTS ON `<html>`, read from `THEMES`: every theme but light is dark, and a palette
 * rides on top of dark. `themes.spec.ts` holds the app to this. */
export function attrsFor(id: string): { theme: 'dark' | null; palette: string | null } {
  const entry = THEMES.find((t) => t.id === id)
  return { theme: id === 'light' ? null : 'dark', palette: entry && 'palette' in entry ? entry.palette : null }
}

/** Draw the page in this theme, as the app does. A palette set as `data-theme` alone draws light. */
export async function wear(page: Page, theme: string): Promise<void> {
  const want = attrsFor(theme)
  await page.evaluate((attrs) => {
    const root = document.documentElement
    for (const [name, value] of [['data-theme', attrs.theme], ['data-palette', attrs.palette]] as const) {
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }
  }, want)
  await settleMotion(page)
  await afterPaint(page)
}
