// Protects: Every screen's text passes the color contrast rule in every theme at 1440 wide, and the screenshot tool's route list names every screen.
// Governs: D50, D313
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { THEMES } from '../src/deviceMemory'
import { addAxe, runAxe } from './axe'
import { settleFonts } from './fontsReady'
import { setViewport } from './phoneSwitch'
import { ROUTE_TABLE } from './routeTable'
import { sealEveryTest } from './shell'
import { wear } from './themeAttrs'

/* EVERY SCREEN, IN EVERY THEME. `ROUTES` and `THEMES` are read from their homes, so a new screen or theme
 * joins with no edit here. Each screen loads once, with the replies `scaffold.spec.ts` draws it with, and is
 * then drawn in each theme by the attributes that theme puts on `<html>`. */

sealEveryTest({ store: true, cards: 40 })

/** A contrast fault that stands, by screen, theme and element, with the reason. An entry that no longer
 *  happens fails its screen's case, so the list only shrinks. */
const PALETTES = ['abyssal-bloom', 'carnival-midway']
const listed = (themes: readonly string[], selectors: readonly string[], why: string) =>
  themes.flatMap((theme) => selectors.map((selector) => ({ route: '/gallery', theme, selector, why })))
const PALETTE_WHY = "the palette's own danger or live color is under 4.5:1 on its tint; the palettes wait for the redesign"
const KNOWN = [
  ...listed(PALETTES, ['.bn-btn-danger', '.bn-pill-danger', 'data-kit-open="confirm"', 'data-kit-open="busy-confirm"'], PALETTE_WHY),
  ...listed(['carnival-midway'], ['.bn-pill-live'], PALETTE_WHY),
  ...listed(['dark', ...PALETTES], ['.bn-set-op-detail'], 'the reason `AXE_KNOWN` in `gallery.spec.ts` gives for the same row'),
  ...listed(['light'], ['aria-label="Delete, Shelf A"] > .bn-set-op-detail'], 'a danger row under the pointer: the detail is 4.14:1; step 1c of the design system mends it'),
  ...listed(['light'], ['[data-force-state="hover"] > .bn-btn-ok'], 'the ok button under the pointer is 4.39:1; step 1c of the design system mends it'),
  ...listed(['abyssal-bloom'], ['.bn-menu-item-danger', 'aria-label="Delete, Shelf A"] > .bn-set-op-label'], 'a danger row under the pointer is 4.24:1; step 1c of the design system mends it'),
  ...listed(['carnival-midway'], ['.bn-menu-item-danger', 'aria-label="Delete, Shelf A"] > .bn-set-op-label'], 'a danger row under the pointer is 4.15:1; step 1c of the design system mends it'),
]

/** The screen's own ready mark: its frame is drawn and nothing but the kit page's busy specimens is still
 *  loading. It fails rather than measure a skeleton. */
async function ready(page: Page, path: string): Promise<void> {
  await page.waitForLoadState('networkidle')
  await settleFonts(page)
  await expect(page.locator('main').first(), `${path} drew no <main>`).toBeVisible()
  await expect(page.locator('[aria-busy="true"]:not([data-specimen] *)'), `${path} is still loading`).toHaveCount(0)
}

for (const route of ROUTE_TABLE) {
  test(`${route.path} keeps its text readable in every theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
    await setViewport(page, { width: 1440, height: 900 })
    await page.goto(`/#${route.path}`)
    await ready(page, route.path)
    await addAxe(page)

    const unlisted: string[] = []
    const seen = new Set<number>()
    const grounds = new Set<string>()
    for (const { id } of THEMES) {
      await wear(page, id)
      grounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor + getComputedStyle(document.documentElement).getPropertyValue('--bn-accent')))
      const { violations, judged } = await runAxe(page, [['body']], {
        runOnly: { type: 'rule', values: ['color-contrast'] },
      })
      expect(judged, `${route.path} in ${id}: the contrast rule judged no text`).toBeGreaterThan(0)
      for (const v of violations) {
        const at = KNOWN.findIndex((k) => k.route === route.path && k.theme === id && v.target.includes(k.selector))
        if (at >= 0) seen.add(at)
        else unlisted.push(`${route.path} ${id}: ${v.target}. ${v.says}`)
      }
    }
    expect(grounds.size, 'control: each theme painted its own colors').toBe(THEMES.length)
    expect(unlisted, `text too faint to read:\n${unlisted.join('\n')}`).toEqual([])
    const stale = KNOWN.filter((k, at) => k.route === route.path && !seen.has(at)).map((k) => `${k.theme} ${k.selector}`)
    expect(stale, 'listed faults that are gone: take them off the list').toEqual([])
  })
}

test('the screenshot tool names every screen, in the two themes it takes', () => {
  const shoot = JSON.parse(readFileSync(fileURLToPath(new URL('../../.claude/shoot.json', import.meta.url)), 'utf8')) as {
    routes: string[]
    themes: string[]
  }
  const named = new Set(shoot.routes.map((r) => r.replace(/^\/#/, '').split('?')[0]))
  expect(ROUTE_TABLE.map((r) => r.path).filter((path) => !named.has(path)), 'screens .claude/shoot.json does not name').toEqual([])
  expect(shoot.themes).toEqual(['light', 'dark'])
})
