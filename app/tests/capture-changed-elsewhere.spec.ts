// Protects: The Capture rail says a window changed under it in a toast when the person comes back, at the last-capture column's width at 1440 and at the top right at 820, clear of the camera, the Capture button, the Recent tiles and the note field, with a second toast up, and a label-only change on the rail shows it too. Below 1280 the toast is fixed top right, so with the page scrolled it must stay in the window, though rail content may pass under it. Nothing on screen moves until the press.
// Governs: D313
import { expect, test, type Page } from '@playwright/test'
import { card as sittingCard, sealEveryTest, settleAnimations } from './shell'
import { setViewport } from './phoneSwitch'
import { markNow, watchShifts } from './layoutShift'
import { changedToast, overlaps, rectOf, returnToWindow, shiftsSince, showAgain, type Rect } from './changedElsewhere'
import { PHOTO_SVG } from './inventoryWire'
import { installCanvasCamera } from './canvasCamera'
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

/** Box 3, the one box the picker offers. A case that presses the shutter needs a box picked. */
const BOX_THREE = {
  box: 3,
  bid: 13,
  name: 'S key',
  sections: [],
  state: 'open',
  capacity: null,
  fill: 0,
  next_index: 1,
  cards: 0,
  sold: 0,
  retired: 0,
  listed: 0,
  sections_detail: [],
}

/** Opens the rail at `width` with a three-capture sitting, waits for its first read and its three tiles, and
 *  returns the setter a case uses to say what the next read finds. `capturable` also picks a box and connects a
 *  canvas camera, so the shutter is live and a press reaches the server. */
async function openRail(
  page: Page,
  width: number,
  options: { capturable?: boolean } = {},
): Promise<{ setSitting: (next: Sitting) => void }> {
  await setViewport(page, { width, height: 900 })
  if (options.capturable === true) {
    await installCanvasCamera(page)
    await page.route(/\/boxes$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [BOX_THREE] }) }),
    )
  }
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
  if (options.capturable === true) await readyCapture(page)
  return { setSitting: (next) => { sitting = next } }
}

/** Picks box 3 by its keys and connects the canvas camera, as an operator does, until the shutter is live.
 *  The box field's first key can reach a document nobody is listening to yet, so the `b` press is retried. */
async function readyCapture(page: Page): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /S key/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('3')
  await page.keyboard.press('Enter')
  await page.keyboard.press('v')
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Capture', exact: true }), 'the shutter is live once a box and a camera are picked').toBeEnabled()
}

/** The toast is drawn inside the window, where the person can see and press it. A toast that scrolls off the top
 *  or the bottom covers nothing, so the overlap checks below would pass for it. This comes first. */
async function expectOnScreen(page: Page, t: Rect, name = 'the toast'): Promise<void> {
  const view = page.viewportSize()
  expect(
    view !== null && t.left >= 0 && t.top >= 0 && t.right <= view.width && t.bottom <= view.height,
    `${name} is drawn off the window: ${JSON.stringify(t)}, window ${JSON.stringify(view)}`,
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

/** The server halt's two buttons: Resume captures, and the disclosure that names the server's answer. Each must be
 *  drawn in the window and clear of the toast. */
async function expectHaltClearOfToast(page: Page, t: Rect): Promise<void> {
  await expectOnScreen(page, t)
  const buttons: [string, import('@playwright/test').Locator][] = [
    ['the Resume captures button', page.locator('.capture-resume').first()],
    ['the What the server said disclosure', page.locator('.capture-halt-details > summary').first()],
  ]
  for (const [name, loc] of buttons) {
    const other = await rectOf(loc, name)
    await expectOnScreen(page, other, name)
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

/* A HALT UNDER THE TOAST. Below 1280 the halt banner starts under the toast's slot. A server halt's Resume button and
 * its "What the server said" disclosure must stay in the window and out from under a changed toast, at rest and
 * with the page scrolled 100px. At 100px the buttons sit inside the toast's band. At 200px they have scrolled above
 * the window, so that scroll would prove nothing. One halt covers both states: the return and the scroll are the two
 * places the toast lands. */
test('below 1280 a changed toast covers neither button of a server halt, at rest or scrolled', async ({ page }) => {
  const rail = await openRail(page, 820, { capturable: true })
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'refused: server_error' } }),
    }),
  )
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect(page.locator('.capture-halt-code'), 'the refused capture raises the server halt').toHaveText('server_error')
  await expect(page.locator('.capture-halt'), 'the halt is drawn').toBeVisible()
  rail.setSitting(sittingOf(1))
  await settleAnimations(page)
  const mark = await markNow(page)
  await returnToWindow(page)

  await expect(changedToast(page), 'a return that reads a shorter sitting shows the toast over the halt').toBeVisible()
  await expectHaltClearOfToast(page, await rectOf(changedToast(page), 'the toast'))
  await shiftsSince(page, mark)

  await page.evaluate(() => window.scrollTo(0, 100))
  await expect.poll(() => page.evaluate(() => window.scrollY), 'the page scrolls 100px with the halt up').toBe(100)
  await afterPaint(page)
  await expectHaltClearOfToast(page, await rectOf(changedToast(page), 'the toast'))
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

/* THE SITTING READ SENDS EVERY ROW WITH `created: false`. It is not a replay, so a card taken on this screen
 * keeps the word it had when the read is drawn over it. */
test('Show it again keeps Written on the card captured on this screen', async ({ page }) => {
  const rail = await openRail(page, 1440, { capturable: true })
  const label = 'Box 3, Section 1, Card 1'
  const taken = {
    box: 3, index: 1, key: '3/1', label, section: 1, card: 1, section_div: '1', new_box: false, created: true,
    photo: '/tmp/3-1.jpg', capture_id: '', place: { box_total: 1, located: true, label },
  }
  await page.route(/\/capture$/, (route) => {
    taken.capture_id = (route.request().postDataJSON() as { capture_id: string }).capture_id
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(taken) })
  })
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  const written = page.locator('.capture-written')
  await expect(page.locator('.capture-last')).toContainText(/Card\s*1/i)
  await expect(written).toContainText('Written')

  const renamed = 'Renamed box, Section 1, Card 1'
  const read = sittingOf(3, 'Renamed box')
  rail.setSitting({
    ...read,
    cards: [
      ...read.cards.map((row) => ({ ...row, created: false })),
      {
        ...taken, created: false, label: renamed, place: { ...taken.place, label: renamed },
        captured_at: new Date().toISOString(), set_hint: null, metadata_finish: null, game: 'pokemon', state: 'captured',
      },
    ] as unknown as Sitting['cards'],
  })
  await returnToWindow(page)
  await showAgain(page).click()
  await expect(page.locator('.capture-last'), 'the new read is not drawn').toContainText('Renamed box')
  await expect(written, 'a card taken on this screen reads as a replay').toContainText('Written')
  await expect(page.locator('.capture-last')).not.toContainText('Already recorded')
})
