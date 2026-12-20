// Protects: The Capture rail says a window changed under it in a toast when the person comes back, at the last-capture column's width at 1440 and at the top right at 820, clear of the camera, the Capture button, the Recent tiles and the note field, with a second toast up, and a label-only change on the rail shows it too. Below 1280 the toast is fixed top right, so with the page scrolled it must stay in the window, though rail content may pass under it. Nothing on screen moves until the press.
// Governs: D313
import { expect, test, type Page } from '@playwright/test'
import { card as sittingCard, sealEveryTest, settleAnimations } from './shell'
import { setViewport } from './phoneSwitch'
import { markNow, watchShifts } from './layoutShift'
import { changedToast, overlaps, rectOf, returnToWindow, shiftsSince, type Rect } from './changedElsewhere'
import { PHOTO_SVG } from './inventoryWire'
import { afterPaint } from './motionSettled'

sealEveryTest({ store: true })

/* THE CAPTURE RAIL. The sitting holds three captures; another window undid two of them. At 1440 the toast fills
 * the last-capture column's width. At 820 it stands at the top right. At both widths it covers none of the
 * camera, the Capture button, a Recent tile or the note field. */
type Sitting = ReturnType<typeof sittingOf>
const sittingOf = (count: number, firstBoxName?: string) => ({
  open: true,
  gap_minutes: 30,
  cards: Array.from({ length: count }, (_, i) =>
    sittingCard({
      box: 2,
      index: i + 1,
      section: 1,
      card: i + 1,
      name: 'Test card',
      boxName: i === 0 ? firstBoxName : undefined,
      boxTotal: 3,
      state: 'captured',
    }),
  ),
})

/** The Recent rail's tiles: the captures themselves, not the spacer or the ghost tiles that pad the rail. */
const recentTiles = (page: Page) =>
  page.locator('footer[aria-label="Recent captures"] ul.capture-undo-list > li:not(.capture-undo-spacer):not(.capture-undo-ghost)')

/** Opens the rail at `width` with a three-capture sitting, waits for its first read and its three tiles, and
 *  returns the setter a case uses to say what the next read finds. */
async function openRail(page: Page, width: number): Promise<{ setSitting: (next: Sitting) => void }> {
  await setViewport(page, { width, height: 900 })
  let sitting: Sitting = sittingOf(3)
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
  return { setSitting: (next) => { sitting = next } }
}

/** The toast is drawn inside the window, where the person can see and press it. A toast that scrolls off the top
 *  or the bottom covers nothing, so the overlap checks below would pass for it. This comes first. */
async function expectOnScreen(page: Page, t: Rect): Promise<void> {
  const view = page.viewportSize()
  expect(
    view !== null && t.left >= 0 && t.top >= 0 && t.right <= view.width && t.bottom <= view.height,
    `the toast is drawn off the window: toast ${JSON.stringify(t)}, window ${JSON.stringify(view)}`,
  ).toBe(true)
}

/** The rail's parts the toast must never cover: the camera, the Capture button, every Recent tile and the note field. */
async function expectClearOfRail(page: Page, t: Rect): Promise<void> {
  await expectOnScreen(page, t)
  const parts: [string, import('@playwright/test').Locator][] = [
    ['the camera', page.locator('.capture-viewfinder').first()],
    ['the Capture button', page.locator('.capture-shutter').first()],
    ['the note field', page.locator('input[name="capture-note"]').first()],
  ]
  const tiles = await recentTiles(page).count()
  for (let i = 0; i < tiles; i += 1) parts.push([`Recent tile ${i + 1}`, recentTiles(page).nth(i)])
  for (const [name, loc] of parts) {
    const other = await rectOf(loc, name)
    expect(overlaps(t, other), `the toast covers ${name}: toast ${JSON.stringify(t)}, ${name} ${JSON.stringify(other)}`).toBe(false)
  }
}

for (const width of [1440, 820]) {
  test(`a return that shortens the sitting shows the toast on the Capture rail at ${width}`, async ({ page }) => {
    const rail = await openRail(page, width)
    rail.setSitting(sittingOf(1))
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
    await expectClearOfRail(page, t)
    await shiftsSince(page, mark)
  })
}

test('a second toast up at 820 does not put the changed toast over the rail', async ({ page }) => {
  const rail = await openRail(page, 820)
  rail.setSitting(sittingOf(1))
  await page.evaluate(async () => {
    const kit = (await import('/src/kit/toast.tsx' as string)) as {
      toast: (input: { kind: 'receipt'; title: string; body: string; ttlMs: number; action: { label: string; onPress: () => void } }) => number
    }
    kit.toast({
      kind: 'receipt',
      title: 'Marked sold',
      body: 'Box 2, Section 1, Card 2, with a note that runs on across the second line, the third and the fourth, the way a long receipt with its place and its note does when the words are many and the toast is narrow.',
      ttlMs: 0,
      action: { label: 'Undo', onPress: () => undefined },
    })
  })
  await expect(page.locator('.bn-toast', { hasText: 'Marked sold' }), 'the second toast is drawn').toBeVisible()
  await settleAnimations(page)
  const mark = await markNow(page)
  await returnToWindow(page)

  await expect(changedToast(page), 'a return that reads a shorter sitting shows the toast beside the second toast').toBeVisible()
  await expectClearOfRail(page, await rectOf(changedToast(page), 'the toast'))
  await shiftsSince(page, mark)
})

/* Below 1280 the toast is fixed to the top right of the window, as the owner-approved mockup draws it, so when the
 * page scrolls the rail's content may pass under it. What must hold is that the toast stays in the window. */
test('a changed toast at 820 stays in the window with the page scrolled 200px', async ({ page }) => {
  const rail = await openRail(page, 820)
  rail.setSitting(sittingOf(1))
  await page.evaluate(() => window.scrollTo(0, 200))
  await expect.poll(() => page.evaluate(() => window.scrollY), 'the page scrolls 200px before the return').toBe(200)
  await afterPaint(page)
  const mark = await markNow(page)
  await returnToWindow(page)

  await expect(changedToast(page), 'a return that reads a shorter sitting shows the toast on the scrolled page').toBeVisible()
  await expectOnScreen(page, await rectOf(changedToast(page), 'the toast'))
  await shiftsSince(page, mark)
})

/* A LABEL-ONLY CHANGE. The first capture keeps its id and its place's numbers, and another window renames the box
 * it sits in. The sitting read sends the place label, so a label that moved alone must still say the rail changed. */
test('a label-only change on the Capture rail shows the toast at 1440', async ({ page }) => {
  const rail = await openRail(page, 1440)
  rail.setSitting(sittingOf(3, 'Renamed box'))
  const mark = await markNow(page)
  await returnToWindow(page)

  await expect(changedToast(page), 'a return that reads a renamed capture shows the toast').toBeVisible()
  await shiftsSince(page, mark)
})
