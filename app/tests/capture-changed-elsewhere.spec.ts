// Protects: The Capture rail says a window changed under it in a toast when the person comes back, at the last-capture column's width at 1440 and at the top right at 820, clear of the camera, the shutter and the Recent tiles, and nothing on screen moves until the press.
// Governs: D313
import { expect, test, type Page } from '@playwright/test'
import { card as sittingCard, sealEveryTest, settleAnimations } from './shell'
import { setViewport } from './phoneSwitch'
import { markNow, watchShifts } from './layoutShift'
import { changedToast, overlaps, rectOf, returnToWindow, shiftsSince } from './changedElsewhere'
import { PHOTO_SVG } from './inventoryWire'

sealEveryTest({ store: true })

/* THE CAPTURE RAIL. The sitting holds three captures; another window undid two of them. At 1440 the toast fills
 * the last-capture column's width. At 820 it stands at the top right. At both widths it covers none of the
 * camera, the shutter or the Recent tiles. */
/** The Recent rail's tiles: the captures themselves, not the spacer or the ghost tiles that pad the rail. */
const recentTiles = (page: Page) =>
  page.locator('footer[aria-label="Recent captures"] ul.capture-undo-list > li:not(.capture-undo-spacer):not(.capture-undo-ghost)')

const sittingOf = (count: number) => ({
  open: true,
  gap_minutes: 30,
  cards: Array.from({ length: count }, (_, i) =>
    sittingCard({ box: 2, index: i + 1, section: 1, card: i + 1, name: 'Test card', boxTotal: 3, state: 'captured' }),
  ),
})

for (const width of [1440, 820]) {
  test(`a return that shortens the sitting shows the toast on the Capture rail at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    let sitting = sittingOf(3)
    await page.route(/\/capture\/sitting$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sitting) }),
    )
    await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
    await watchShifts(page)
    // The sitting is drawn when its first read lands and its three Recent tiles are on the rail. Waiting on the
    // shell alone lets the sitting shrink before that first read, and the case would then start from one tile.
    const firstRead = page.waitForResponse(/\/capture\/sitting$/)
    await page.goto('/#/capture')
    await firstRead
    await expect(recentTiles(page), 'the Recent rail draws the three captures of the sitting').toHaveCount(3)
    await settleAnimations(page)

    sitting = sittingOf(1)
    const mark = await markNow(page)
    await returnToWindow(page)

    await expect(changedToast(page), 'a return that reads a shorter sitting shows the toast').toBeVisible()
    const t = await rectOf(changedToast(page), 'the toast')
    if (width === 1440) {
      const last = await rectOf(page.locator('.capture-last'), 'the last-capture column')
      expect(t.left >= last.left - 2 && t.right <= last.right + 2, `the toast sits inside the last-capture column: toast ${t.left}-${t.right}, column ${last.left}-${last.right}`).toBe(true)
    } else {
      // The top right, with the page's 20px gutter and a little slack. The notes give no pixel for the top.
      expect(width - t.right <= 32, `the toast stands at the top right: its right edge is ${t.right} of ${width}`).toBe(true)
      expect(t.top < 200, `the toast stands at the top: its top is ${t.top}`).toBe(true)
    }
    for (const name of ['.capture-viewfinder', '.capture-shutter', 'footer[aria-label="Recent captures"]']) {
      const other = await rectOf(page.locator(name).first(), name)
      expect(overlaps(t, other), `the toast covers ${name}`).toBe(false)
    }
    await shiftsSince(page, mark)
  })
}
