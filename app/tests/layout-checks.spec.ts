// Protects: No screen draws a floating layer over text the person is still reading (`layout-overlap`), and no screen clips a text item past its box with no ellipsis, or runs one out over a neighbour (`layout-clip`), at 1440 and 820, in every state a disclosure opens.
// Governs: D284, D313

/* TWO CHECKS, ONE SWEEP (D284, the same pattern as `text-checks.spec.ts`). `routeSweep.ts:sweepEveryRoute`
 * opens every nav route at 1440, then at 820, then at 820 with a coarse (touch) pointer, and every route is read
 * once per arm. Each check has its own measurement module and its own findings, named `[layout-overlap]` or
 * `[layout-clip]`, and each is asserted with `expect.soft`, so one going red never hides the other.
 *
 *   layout-clip     `layoutClip.ts`. Read at the LANDING state, before any disclosure opens. A text item past
 *                   its clipping box with no ellipsis, or unbroken text over a neighbour.
 *   layout-overlap  `layoutOverlap.ts`. Opens EVERY disclosure on the screen, one at a time, reads the
 *                   floating layers each opening draws, and closes it again. Reads after the clip check,
 *                   because it changes the page.
 *
 * PENDING LIST, `layout-allow.json`: route -> check -> finding key -> lane. It only shrinks. A pending entry
 * excuses that ONE finding; an entry that matches nothing this run is stale and red until it is deleted.
 * `#/pricing` is NEVER pending: the shape test below refuses the key, so the Pricing findings stay red until
 * the screen is fixed.
 *
 * DECISIONS OF THE CHECKS (named so the next reader can argue them):
 *   - A layer is `position: absolute` or `fixed`, visible, not under the shell chrome (`CHROME` in
 *     `layoutOverlap.ts`), and not a transient picker (`role` menu, listbox, tooltip, dialog, combobox).
 *   - `position: sticky` is not a layer (D313: a sticky bar holds its own room in the flow).
 *   - A press that navigates or opens a modal dialog is not a disclosure, and is skipped (`layoutOverlap.ts`).
 *   - A text node whose parent is an ancestor of the layer is the layer's container, not text it lies over.
 *   - The 820 arm runs TWICE: with the fine pointer, then with a coarse touch pointer (CDP emulation). `kit/data.css`
 *     makes a link `inline-flex` on a coarse pointer, and that cuts the live-listing names mid-letter; a fine
 *     pointer never shows it. The clip check reads the coarse arm as a cut, since text-overflow does not reach a
 *     flex box.
 *
 * DEVIATIONS FROM THE BRIEF, both named:
 *   - The overlap check reaches one level of disclosures: those visible at the landing state. A disclosure
 *     that exists only inside an opened panel is not opened.
 *   - The two checks share one `Hit` list per run. An identical key found at both widths is one finding,
 *     and the message names both widths.
 *
 * THE MUTATION PROOF, one environment variable per check, each through `page.evaluate` and never an edit
 * under `app/src`. Set it to one route's hash; that route gets that check's own defect, and only that check
 * goes red on it. From `app/`:
 *   LAYOUT_OVERLAP_MUTATE='#/inventory' npx playwright test tests/layout-checks.spec.ts
 *   LAYOUT_CLIP_MUTATE='#/inventory'    npx playwright test tests/layout-checks.spec.ts
 * With neither set, the route named above must carry no finding of that check. That is the green control.
 *
 * `LAYOUT_TIMING=1` prints each route's disclosure count, opened count and time, for measuring the cost.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

import { seedLayoutPricing, seedLayoutSets } from './layoutFixtures'
import { injectClipDefect, measureClip } from './layoutClip'
import { readOverlaps } from './layoutOverlap'
import { routesFromNav } from './routes'
import { sweepEveryRoute, type Visit } from './routeSweep'
import { PRODUCT_ROUTE } from './routeFixtures'
import { setViewport } from './phoneSwitch'
import { sealEveryTest } from './shell'

const HERE = dirname(fileURLToPath(import.meta.url))
const PRICING_ROUTE = '#/pricing'
const CHECKS = ['layout-overlap', 'layout-clip'] as const
const WIDTHS = [1440, 820] as const
const TOUCH_WIDTH = 820
const TIMING = process.env.LAYOUT_TIMING === '1'

type Check = (typeof CHECKS)[number]

/** route -> check -> finding key -> lane. */
type Allow = Record<string, Partial<Record<Check, Record<string, string>>>>

function readAllow(): Allow {
  const { _about, ...rest } = JSON.parse(readFileSync(resolve(HERE, 'layout-allow.json'), 'utf8')) as Allow & { _about?: string }
  void _about
  return rest
}

sealEveryTest({ store: true, cards: 122 })

test('one sweep: every route at 1440 and 820 is read by the layout-overlap and layout-clip checks', async ({ page }) => {
  test.setTimeout(15 * 60_000)
  const allow = readAllow()
  const hits = new Map<string, { check: Check; route: string; key: string; detail: string; widths: string[] }>()
  const problems: Record<Check, string[]> = { 'layout-overlap': [], 'layout-clip': [] }
  const used = new Set<string>()
  const timing: string[] = []

  const hit = (check: Check, route: string, arm: string, finding: { key: string; detail: string }): void => {
    const id = `${check}\u0000${route}\u0000${finding.key}`
    const got = hits.get(id) ?? { check, route, key: finding.key, detail: finding.detail, widths: [] }
    got.widths.push(arm)
    hits.set(id, got)
  }

  /* The arm a visit belongs to: a width, and ` (coarse pointer)` on the touch arm. */
  let touch = ''
  const visit: Visit = async (route, width) => {
    const started = Date.now()
    const arm = `${width}${touch}`
    if (process.env.LAYOUT_CLIP_MUTATE === route) await page.evaluate(injectClipDefect)
    const clip = await page.evaluate(measureClip)
    if (clip.noView) problems['layout-clip'].push(`[layout-clip] ${route} at ${arm}: the page drew no .bn-view, so nothing was read.`)
    for (const finding of clip.findings) hit('layout-clip', route, arm, finding)

    const overlap = await readOverlaps(page, route, process.env.LAYOUT_OVERLAP_MUTATE === route)
    for (const finding of overlap.findings) hit('layout-overlap', route, arm, finding)
    if (TIMING) timing.push(`${route} at ${arm}: ${overlap.marked} disclosures, ${overlap.opened} opened, ${Date.now() - started}ms`)
  }

  const swept = await sweepEveryRoute(page, visit, { afterSeeds: [seedLayoutSets, seedLayoutPricing], widths: WIDTHS })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'pointer', value: 'coarse' },
      { name: 'any-pointer', value: 'coarse' },
      { name: 'hover', value: 'none' },
      { name: 'any-hover', value: 'none' },
    ],
  })
  touch = ' (coarse pointer)'
  for (const route of await sweepEveryRoute(page, visit, { afterSeeds: [seedLayoutSets, seedLayoutPricing], widths: [TOUCH_WIDTH] })) swept.add(route)
  if (TIMING) console.log(timing.join('\n'))

  for (const got of hits.values()) {
    const widths = [...new Set(got.widths)].join(' and ')
    const pending = allow[got.route]?.[got.check]?.[got.key]
    if (pending !== undefined && got.route !== PRICING_ROUTE) {
      used.add(`${got.check}\u0000${got.route}\u0000${got.key}`)
      continue
    }
    const owner =
      got.route === PRICING_ROUTE
        ? 'Pricing is never pending: fix the screen.'
        : 'Not on the pending list: fix it, or add a pending entry naming the lane that owes it.'
    problems[got.check].push(`[${got.check}] ${got.route} ${got.key}: ${got.detail} at ${widths}. ${owner}`)
  }

  for (const [route, byCheck] of Object.entries(allow)) {
    for (const check of CHECKS) {
      for (const [key, lane] of Object.entries(byCheck[check] ?? {})) {
        if (!swept.has(route)) {
          problems[check].push(`[${check}] ${route} ${key}: pending for lane ${lane}, but that route was not swept. Delete the entry.`)
        } else if (!used.has(`${check}\u0000${route}\u0000${key}`)) {
          problems[check].push(`[${check}] ${route} ${key}: pending for lane ${lane}, but nothing matched it this run, so the entry is stale. Delete it.`)
        }
      }
    }
  }

  for (const check of CHECKS) expect.soft(problems[check], problems[check].join('\n')).toEqual([])
})

/* THE PENDING LIST HAS ITS OWN SHAPE CHECK, the way `text-checks.spec.ts` has one for its list. Every route
 * is a real nav route (or the product route), every check is a real check, every key names a lane, and
 * `#/pricing` is refused outright. */
test('the layout pending list names only real routes, real checks and a lane, and never Pricing', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 1000 })
  const routes = await routesFromNav(page)
  const problems: string[] = []
  for (const [route, byCheck] of Object.entries(readAllow())) {
    if (route === PRICING_ROUTE) problems.push(`${route}: Pricing findings are never pending`)
    else if (!routes.includes(route) && route !== PRODUCT_ROUTE) problems.push(`${route}: not a route the sweep reads`)
    for (const [check, keys] of Object.entries(byCheck)) {
      if (!(CHECKS as readonly string[]).includes(check)) problems.push(`${route} ${check}: not a real check`)
      if (typeof keys !== 'object' || keys === null) {
        problems.push(`${route} ${check}: not a finding-key -> lane map`)
        continue
      }
      for (const [key, lane] of Object.entries(keys)) {
        if (typeof lane !== 'string' || lane.trim() === '') problems.push(`${route} ${check} ${key}: no lane named`)
      }
    }
  }
  expect(problems, problems.join('\n')).toEqual([])
})
