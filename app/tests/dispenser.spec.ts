// Protects: The dispenser control sits under the shutter, gives its reason when it cannot deal, and stops dealing the moment a fire is dropped.
// Governs: D316, D19, D313
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expectRetrySavingFirst, pageLoads, sealEveryTest, unloadPrevented } from './shell'
import { afterPaint } from './motionSettled'
import { setViewport } from './phoneSwitch'
import type { Page } from '@playwright/test'
import { CARD, GAP_LUMA, armMotion, cardLanded, control, crossLens, failedSave, fakeBluetooth, injectScene, slowCapture, stretchWaits, throttleCpu, writes } from './dispenserRig'
import type { Reply } from './dispenserRig'
import { LANDING_WAIT_MS, SAVE_WAIT_MS } from '../src/dealer'

/* THE DISPENSER'S BROWSER HALF, in a real browser against the real capture screen. The unit tier
 * (`unit/dispenser.unit.ts`) holds the loop against tcg-dealer's recorded sequences; this file
 * proves the wiring: the control, its reasons, and the one gate that matters, that dealing stops
 * when a fire is dropped. `navigator.bluetooth` is a fake, installed by an init script, that
 * answers every START with COMPLETE after 420 ms and records every write on `window.__writes`.
 *
 * NO BOX IS EVER SELECTED, like `motion-live.spec.ts`: the first fire is dropped, and that drop
 * must stop dealing. The camera is a canvas stream into the screen's own video element.
 * The fake device and the camera live in `dispenserRig.ts`.
 * REPLAY A LOADED RUNNER: `DISPENSER_CPU_THROTTLE=4 npx playwright test tests/dispenser.spec.ts --repeat-each 20`. */

sealEveryTest({ store: true })

test('in Manual the control is there, and Start is off with its reason', async ({ page }) => {
  await fakeBluetooth(page)
  await page.goto('/#/capture')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')
  await expect(page.locator('.capture-controls').getByText('Not connected')).toBeVisible()
  await control(page, 'Connect Dispenser').click()
  const start = control(page, 'Start dispenser')
  await expect(start).toBeVisible()
  await expect(start).toBeDisabled()
  await expect(page.locator('.capture-controls').getByText('Turn on motion first')).toBeVisible()
  expect(await writes(page)).toEqual([])
})

test('with no navigator.bluetooth the screen says it needs Chrome on the Mac', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: undefined })
  })
  await page.goto('/#/capture')
  await expect(page.locator('.capture-controls').getByText('Needs Chrome on the Mac')).toBeVisible()
  await expect(control(page, 'Connect Dispenser')).toBeDisabled()
})

/* THE WIRE THIS SCREEN NEEDS, stubbed. `POST /capture` answers an ERROR, so a fire with a box
 * picked is a capture that fails: the screen counts it or halts, and either way dealing must stop.
 * Nothing reaches the real store. */
const GAME = {
  key: 'pokemon', display: 'Pokémon', product_line: 'Pokemon', rarities: ['Common'], finishes: ['normal'],
  condition_by_finish: { normal: 'Near Mint' }, finish_by_rarity: { Common: ['normal'] }, located: true,
  join_key: 'number_over_printed_total', prompt: 'pokemon', crop_bands: ['title', 'number'], card_aspect: 0.716,
  unverified: false, catalogued: true,
}
const SPAN = { section: 1, start: 1, end: null, count: 0, name: null, div: '1' }
const BOX = {
  box: 5, bid: 15, name: 'Dispenser box', sections: [1], state: 'open', capacity: null, fill: 0, next_index: 1,
  cards: 0, sold: 0, retired: 0, listed: 0, on_hand: 0, sections_detail: [SPAN], layout_token: 'tok1',
}
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
let capturePosts = 0

async function stubWire(page: Page): Promise<void> {
  capturePosts = 0
  await page.route(/\/games$/, (r) => r.fulfill(json({ default: 'pokemon', products: [], product_game: 'pokemon_code', games: [GAME] })))
  await page.route(/\/status$/, (r) => r.fulfill(json({ cards: 0, next_index: { '5': 1 } })))
  await page.route(/\/boxes(\?.*)?$/, (r) => r.fulfill(json({ boxes: [BOX] })))
  await page.route(/\/capture\/sitting$/, (r) => r.fulfill(json({ open: true, gap_minutes: 30, cards: [] })))
  await page.route(/\/capture$/, (r) => {
    capturePosts += 1
    return r.fulfill(json({ error: { code: 'capture_failed', message: 'The capture failed.' } }, 500))
  })
}

/** Camera picked, optionally a box picked, motion armed, scene injected, dispenser connected. */
async function ready(page: Page, withBox: boolean, manual = false, script?: Reply[][]): Promise<void> {
  await throttleCpu(page)
  await fakeBluetooth(page, script)
  await stubWire(page)
  await page.goto('/#/capture')
  await expect(page.getByLabel('Rig')).toBeVisible()
  await page.keyboard.press('v')
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  await page.keyboard.press('Escape')
  if (withBox) {
    await expect(async () => {
      await page.keyboard.press('b')
      await expect(page.locator('.capture-opt').filter({ hasText: /Dispenser box/ })).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    // a slow first "b" lets the retry press a second one, and that one is typed into the query
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('5')
    // Enter takes the top row; the typed number shows as that row's " Box 5" once the list has narrowed,
    // and a press on a query with no row makes a new box instead
    await expect(page.locator('.capture-opt').filter({ hasText: /Dispenser box\s*Box 5/ })).toBeVisible()
    await page.keyboard.press('Enter')
  }
  if (manual) return // Manual trigger: no motion, no scene, no dispenser
  await armMotion(page)
  await injectScene(page)
  await expect(page.locator('.capture-motion-hud')).toBeAttached({ timeout: 5_000 })
  await control(page, 'Connect Dispenser').click()
}

test('armed with a camera but no box, Start is off and says to pick a box first', async ({ page }) => {
  await ready(page, false)
  await expect(control(page, 'Start dispenser')).toBeDisabled()
  await expect(page.locator('.capture-controls').getByText('Pick a box first')).toBeVisible()
  expect(await writes(page)).toEqual([])
})

test('with a box picked, a capture that fails stops dealing and the last write is STOP', async ({ page }) => {
  await ready(page, true)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  expect((await writes(page))[0]).toBe('MOTOR:START')

  // the card lands in front of the lens: motion fires, the capture POST fails
  await cardLanded(page, 1) // the screen photographs a card only once it has landed
  await page.evaluate((base) => {
    ;(window as unknown as { __scene: { base: number } }).__scene.base = base
  }, CARD)
  await expect(control(page, 'Start dispenser')).toBeVisible({ timeout: 8_000 })
  expect(capturePosts).toBeGreaterThan(0)
  // the failed save is held: no Resume button exists, so Start's reason is the one thing to press
  await expect(page.locator('.capture-controls').getByText('Retry saving first')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Resume captures/ })).toHaveCount(0)

  const sent = await writes(page)
  expect(sent.at(-1)).toBe('MOTOR:STOP')
  await page.waitForTimeout(1_500) // keep: a quiet 1.5 s after STOP
  expect(await writes(page)).toEqual(sent)
  for (const w of sent) expect(['MOTOR:START', 'MOTOR:STOP']).toContain(w)
})

test('a Capture press while the dispenser deals and the card has not landed says why, takes no photo, and dealing goes on', async ({ page }) => {
  await ready(page, true)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  await page.locator('.capture-shutter').click() // the card is still in the air: COMPLETE comes at 420 ms
  await expect(page.locator('.capture-dealer-said')).toHaveText(/takes each photo\./)
  expect(capturePosts).toBe(0) // the refused press grabbed nothing and saved nothing
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  await control(page, 'Stop dispenser').click()
})

test('a fire while the previous save is still out is photographed, not swallowed, and dealing goes on', async ({ page }) => {
  await ready(page, true)
  // Registered after `stubWire`, so it answers first: every save takes 4 s, far past a card's 0.42 s.
  const wire = await slowCapture(page, 4_000)
  await twoCards(page, wire) // card 1 lands and its save is held; card 2 (a different picture, or it would be suppressed as unchanged) fires and is kept behind it
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(2) // fire 2 was saved once save 1 answered, not dropped
  await expect(page.locator('.capture-controls').getByText(/not photographed|Resume captures first/)).toHaveCount(0)
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  await control(page, 'Stop dispenser').click()
})

/* A WAITING START COUNTS AS DEALING FOR THE SHUTTER. Stop then Start with card 2 in the air while card 1 is still
 * saving: card 2 was dealt, so its photo is taken, and nothing is pushed on it first. Every press and the device's
 * word come in one turn of the page, well inside the 1 s that a stopped push is waited for. */
test('Stop then Start with a card in the air and a save still out: that card is photographed before the next push', async ({ page }) => {
  await ready(page, true, false, [[done(CARD)], []])
  const wire = await slowCapture(page, 0)
  wire.hold()
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1) // card 1 is photographed and its save is out
  await expect.poll(async () => (await writes(page)).filter((w) => w === 'MOTOR:START').length).toBe(2)
  const button = await control(page, 'Stop dispenser').elementHandle()
  const pushes = await page.evaluate(
    async ([toggle, level]) => {
      const drawn = () => new Promise((done) => window.requestAnimationFrame(() => window.requestAnimationFrame(done)))
      const press = toggle as HTMLElement
      press.click() // Stop
      await drawn()
      press.click() // Start
      await drawn()
      const w = window as unknown as { __say: (word: string) => void; __writes: string[]; __scene: { path: number[] } }
      w.__say('MOTOR:COMPLETE')
      await drawn()
      const sent = w.__writes.filter((x) => x === 'MOTOR:START').length
      w.__scene.path = [...Array.from({ length: 10 }, (_, i) => 60 + i * 16), level as number] // card 2 lands
      return sent
    },
    [button, CARD - 60] as const,
  )
  expect.soft(pushes, 'the next card was pushed before card 2 was photographed').toBe(2)
  await expect.poll(() => keptIds(page), { message: 'card 2 is photographed behind save 1', timeout: 8_000 }).toBe(2)
  await expect.poll(async () => (await writes(page)).filter((w) => w === 'MOTOR:START').length, { message: 'the waiting Start never went' }).toBe(3)
  wire.release()
  await control(page, 'Stop dispenser').click()
})

/* A START THAT WAITS SHOWS IT, AND CAN BE TAKEN BACK. The waits are stretched, so the stopped card is still owed its
 * photo at each press. The first Start is left alone and goes at the photo, which proves that the photo releases a
 * waiting Start. The second is pressed again, and the same kind of photo then pushes nothing. */
test('a Start that waits for the stopped card shows busy, goes at the photo, and a second press takes it back', async ({ page }) => {
  await stretchWaits(page, LANDING_WAIT_MS, SAVE_WAIT_MS)
  await ready(page, true)
  const wire = await slowCapture(page, 0)
  const starts = async () => (await writes(page)).filter((w) => w === 'MOTOR:START').length
  const start = control(page, 'Start dispenser')
  const stop = control(page, 'Stop dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1) // the device's COMPLETE: card 1 is owed a photo from the Stop on
  await stop.click()
  await start.click()
  // read well inside the stretched debt, so a button that shows nothing is still 'Start dispenser' when this fails
  await expect(start, 'the wait does not show on the button').toHaveAttribute('data-busy', 'waiting', { timeout: 5_000 })
  await expect(start, 'the wait is not announced').toHaveAttribute('aria-busy', 'true')
  await sceneTo(page, CARD)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1)
  await expect(stop, 'the waiting Start never went').toBeVisible()
  await expect.poll(starts).toBe(2)

  await cardLanded(page, 2)
  await stop.click()
  await start.click()
  await expect(start).toHaveAttribute('data-busy', 'waiting')
  await start.click()
  await expect(start, 'the second press did not take the Start back').not.toHaveAttribute('data-busy', { timeout: 5_000 })
  await expect(start).not.toHaveAttribute('aria-busy')
  await sceneTo(page, CARD - 40)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(2)
  await afterPaint(page) // a released Start writes before the next frame
  expect(await starts(), 'a Start that was taken back still pushed a card after the photo').toBe(2)
  await expect(start).toBeVisible()
})

test('saves reach the server in capture order: card 2 is sent only after card 1 has answered', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, 2_000)
  await twoCards(page, wire) // card 1: fire 1, its save held; card 2 is photographed while save 1 is still out
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(2)
  // two photos in flight at once may commit out of order: card 2 goes only after card 1 answered
  expect(wire.events()).toEqual(['sent:1', 'answered:1', 'sent:2'])
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(2)
  // the slots came back 1 then 2: the second card's label follows the first
  await expect(page.getByText('Box 5, Card 2').first()).toBeVisible()
  await control(page, 'Stop dispenser').click()
})

/* ---- a save that does not come back: the store must know where every card is ---- */
const sceneTo = (page: Page, base: number) =>
  page.evaluate((b) => {
    ;(window as unknown as { __scene: { base: number } }).__scene.base = b
  }, base)

/** One of the motion readout's counts (`empty`, `fires`, `uniform`): the screen's own tally of its verdicts. The
 *  readout is in the page even while the Tuning panel is shut. */
const hudCount = (page: Page, name: 'empty' | 'fires' | 'uniform') =>
  page.locator('.capture-motion-hud').getByText(new RegExp(`^${name} \\d+$`))

/** Card 1 fires and its save is held; card 2 is photographed behind it (queued, in memory).
 *  The last step waits for the screen's own record of both photos, never a clock: a loaded runner
 *  stretches the screen's reading of a frame, and a fixed sleep then lets the next step (or a reload)
 *  come first. */
async function twoCards(page: Page, wire: Awaited<ReturnType<typeof slowCapture>>): Promise<void> {
  wire.hold() // save 1 stays out until card 2 is photographed: the stub's clock does not slow with a throttled page
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1) // the screen photographs a card only once it has landed
  await sceneTo(page, CARD)
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1)
  // Card 2 follows at once, with no gap between: the dealer gives card 2's photo 3 s (SAVE_WAIT_MS) on the
  // page's own clock, and a throttled page cannot stretch that. A gap that waited for its own settled
  // verdict took a third of it, and card 2 then fired after "no photo came" and was dropped.
  await cardLanded(page, 2) // START 2 went out after photo 1; the screen photographs card 2 only once it has landed
  await sceneTo(page, CARD - 40)
  await expect.poll(() => keptIds(page), { message: 'card 2 is photographed behind save 1' }).toBe(2)
  wire.release()
}

/** How many unsaved photos the screen has kept the ids of (a reload reads them back). */
const keptIds = (page: Page) =>
  page.evaluate(() => (sessionStorage.getItem('banchi.session.captureId') ?? '').split(' ').filter(Boolean).length)

/* CONTRACT: when card 1's save fails twice, the screen says `Box 5, Card 1 was not saved` (its own
 * label, the slot it was to take) and offers a button named `Retry saving` that re-sends it, then card 2,
 * in order. Card 2 is never sent in the meantime. */
test('card 1 fails twice with card 2 queued: card 2 is never sent, the dealer stops, the screen names card 1', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, 1_500, (n) => n <= 2)
  await twoCards(page, wire)
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2) // the save and its one retry, both failed
  await page.waitForTimeout(2_000) // keep: card 2 gets time to be wrongly sent
  expect(wire.events()).toEqual(['sent:1', 'answered:1', 'sent:2', 'answered:2']) // no third POST: card 2 held
  await expect(control(page, 'Start dispenser')).toBeVisible() // the dealer is stopped
  await expect(page.getByText(/Dispenser box\W+(?:Section 1\W+)?Card 1\b.*not saved|not saved.*Dispenser box\W+(?:Section 1\W+)?Card 1\b/i).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry saving' })).toBeVisible()
})

test('the not-saved line names the card that failed, never "the last card"', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, 1_500, (n) => n <= 2)
  await twoCards(page, wire)
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
  await expect(control(page, 'Start dispenser')).toBeVisible()
  await expect(page.getByText(/Dispenser box\W+(?:Section 1\W+)?Card 1\b/).first()).toBeVisible()
  await expect(page.getByText(/last card/i)).toHaveCount(0)
})

/* CONTRACT: a reload with saves out reports every unsaved card, by count, in the carried-over notice. */
test('a reload with two saves in flight reports both unsaved cards', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, 60_000)
  await twoCards(page, wire)
  await page.reload()
  await expect(page.locator('.capture-carried')).toContainText(/\b2\b.*(cards|captures)/i, { timeout: 10_000 })
})

test('Undo pressed while a save is out says so, plainly, and deletes nothing', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, (n) => (n === 1 ? 50 : 6_000))
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1) // the screen photographs a card only once it has landed
  await sceneTo(page, CARD)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1) // card 1 is saved
  await cardLanded(page, 2)
  await sceneTo(page, CARD - 40) // card 2 follows as soon as it has landed: see `twoCards`
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(2) // card 2's save is out
  await page.keyboard.press('u')
  await expect(page.locator('.capture-undo-note')).toContainText(/saving|saved|wait/i, { timeout: 3_000 })
})

/* ---- Retry saving, and a held photo is never dropped ---- */
const slowThenQuick = (n: number) => (n <= 2 ? 1_500 : 150) // posts 1 and 2 are the failing pair
const unsaved = (page: Page) => page.locator('.capture-unsaved')
const captureButton = (page: Page) => page.getByRole('button', { name: 'Capture', exact: true })

/** Card 1's save fails twice, so card 2 is held behind it, and the dealer has stopped. */
async function held(page: Page, failIf: (post: number) => boolean, setup?: () => Promise<void>) {
  await ready(page, true, false)
  await setup?.()
  const wire = await slowCapture(page, slowThenQuick, failIf)
  await twoCards(page, wire)
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
  await expect(unsaved(page)).toBeVisible()
  await expect(control(page, 'Start dispenser')).toBeVisible()
  return wire
}

test('R1: Retry saving sends card 1 then card 2, in order, each once, and the notice clears', async ({ page }) => {
  const wire = await held(page, (n) => n <= 2)
  // A third card passes under the stop, which draws no banner over a held photo in motion mode.
  await sceneTo(page, CARD)
  await expect(hudCount(page, 'fires')).toHaveText('fires 3')
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  await expect(page.locator('.capture-stage-warn'), 'Retry saving lost the count of the card that passed').toContainText(
    '1 card passed',
  )
  await page.waitForTimeout(1_500) // keep: a stray extra POST gets time to show
  expect(wire.events()).toEqual([
    'sent:1', 'answered:1', 'sent:2', 'answered:2', 'sent:3', 'answered:3', 'sent:4', 'answered:4',
  ])
  const bodies = wire.bodies()
  expect(bodies[2]).toBe(bodies[0]) // card 1's own frame goes first
  expect(bodies[3]).not.toBe(bodies[2]) // card 2's own, different frame second
  await expect(unsaved(page)).toHaveCount(0)
})

test('under a stop with no banner the viewfinder counts the card that passed, and Set aside clears it', async ({ page }) => {
  const wire = await held(page, (n) => n <= 2)
  await sceneTo(page, CARD)
  await expect(hudCount(page, 'fires')).toHaveText('fires 3')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  const warn = page.locator('.capture-stage-warn')
  await expect(warn, 'the card passed with no word').toContainText('1 card passed and was not saved.')
  await expect(warn, 'the line asks for a card that cannot be taken yet').toContainText('Set it aside and feed it again after the held photos are saved.')
  await warn.getByRole('button', { name: 'Set aside' }).click()
  await expect(warn, 'Set aside left the card on the stop').toHaveCount(0)
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  await expect(unsaved(page)).toHaveCount(0)
  await expect(warn, 'the card set aside came back with the retry').toHaveCount(0)
})

/** The press that every Reload on screen makes (`useLeaveWarning.ts` `reloadAfterAsking`), refused. Capture draws no
 *  offer of a newer build, so the case calls it. Answers the kinds of question the page asked: its own is `confirm`,
 *  and `beforeunload` is the browser's, which iPhone and iPad Safari never raise. */
async function reloadAndRefuse(page: Page): Promise<() => string[]> {
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.dismiss()
  })
  await pressReload(page)
  await afterPaint(page) // a reload that was asked for has started by now
  return () => asked
}

async function pressReload(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const guard = (await import('/src/useLeaveWarning.ts' as string)) as { reloadAfterAsking: () => void }
    guard.reloadAfterAsking()
  })
}

test('a reload pressed while a photo is held unsaved does not drop the photo, and one said yes to and then stopped leaves the next unload to ask', async ({ page }) => {
  const loads = pageLoads(page)
  await held(page, (n) => n <= 2)
  const before = loads.count
  const asked = await reloadAndRefuse(page)
  expect(asked(), 'the press did not ask by itself before it dropped the photo').toEqual(['confirm'])
  expect(loads.count, 'Reload dropped the photo that is not saved').toBe(before)
  await expect(unsaved(page)).toBeVisible()

  /* Said yes, and then stopped: the reload's navigation is called off before the browser raises anything, as a stop by
     hand can leave it. No event tells the page, so the yes covers the next unload alone, which is raised here. */
  await page.evaluate(() => {
    const host = window as unknown as { navigation: EventTarget; reloads: number }
    host.reloads = 0
    host.navigation.addEventListener('navigate', (event) => {
      host.reloads += 1
      event.preventDefault()
    })
  })
  page.removeAllListeners('dialog')
  page.on('dialog', (dialog) => void dialog.accept())
  await pressReload(page)
  await expect.poll(() => page.evaluate(() => (window as unknown as { reloads: number }).reloads), { message: 'the reload that was said yes to was not asked for' }).toBe(1)
  expect(await unloadPrevented(page), 'the yes did not let its own unload through').toBe(false)
  await expect.poll(() => unloadPrevented(page), 'after a stopped reload, the next unload does not ask').toBe(true)
})

/* A typed note has no other guard on leaving, so the browser asks nothing for it by itself. */
test('a reload pressed with a note typed and not saved, keeps the note', async ({ page }) => {
  const loads = pageLoads(page)
  await ready(page, true, false)
  const wire = await slowCapture(page, 50)
  await control(page, 'Start dispenser').click()
  await cardLanded(page, 1) // the screen photographs a card only once it has landed
  await sceneTo(page, CARD)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1)
  await control(page, 'Stop dispenser').click()
  const note = page.locator('input[name="capture-note"]')
  await note.fill('water damage')
  const before = loads.count
  const asked = await reloadAndRefuse(page)
  expect(asked(), 'the press did not ask by itself before it dropped the note').toEqual(['confirm'])
  expect(loads.count, 'Reload threw away the typed note').toBe(before)
  await expect(note).toHaveValue('water damage')
})

test('R2: on retry card 1 saves and card 2 fails: card 2 stays held, the dealer stays stopped, the notice names card 2', async ({ page }) => {
  const wire = await held(page, (n) => n <= 2 || n === 4)
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  await expect(unsaved(page)).toBeVisible()
  await expect(unsaved(page)).toContainText(/Dispenser box\W+(?:Section 1\W+)?Card 2\b.*not saved|not saved.*Dispenser box\W+(?:Section 1\W+)?Card 2\b/i)
  await expect(unsaved(page)).not.toContainText(/Card 1\b/)
  await expect(control(page, 'Start dispenser')).toBeVisible()
  await page.waitForTimeout(1_500) // keep: the dealer gets time to wrongly restart
  expect((await writes(page)).filter((w) => w === 'MOTOR:START')).toHaveLength(2)
})

test('R3: while a photo is held, Capture and the dispenser do nothing, there is no Resume, and the held frame survives', async ({ page }) => {
  const wire = await held(page, (n) => n <= 2)
  const posts = wire.posts()
  await captureButton(page).click({ force: true })
  await page.waitForTimeout(800) // keep: a wrongly sent POST gets time to land
  expect(wire.posts()).toBe(posts)
  await expect(page.getByRole('button', { name: /^Resume captures/ })).toHaveCount(0) // a failed save has no Resume
  await expect(page.locator('.capture-lamp-mode'), 'the chip reads a motion phase while captures wait').toContainText('Paused')
  await captureButton(page).click({ force: true })
  const start = control(page, 'Start dispenser')
  await expect(start).toBeDisabled() // and so is the dispenser
  await start.click({ force: true })
  await page.waitForTimeout(1_200) // keep: a wrongly sent POST or START gets time to land
  expect(wire.posts()).toBe(posts)
  expect((await writes(page)).filter((w) => w === 'MOTOR:START')).toHaveLength(2)
  // both frames are still there, and Retry saving sends them in order
  await expect(unsaved(page)).toBeVisible()
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  expect(wire.events().slice(4)).toEqual(['sent:3', 'answered:3', 'sent:4', 'answered:4'])
})

/* MANUAL MODE keeps the generic halt: the banner and its Resume stay, and Resume never releases a held photo. */
test('R10: manual mode, a server halt with a held photo keeps its banner and Resume; Resume releases nothing and Retry saving sends it', async ({ page }) => {
  await ready(page, true, true)
  const wire = await slowCapture(page, 300, (n) => n === 1) // the first save fails, later ones succeed
  await captureButton(page).click()
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1)
  await expect(page.getByText(/Captures stopped/i).first()).toBeVisible()
  const resume = page.getByRole('button', { name: /^Resume captures/ })
  await expect(resume).toBeVisible()
  await expect(unsaved(page).first()).toContainText(/Dispenser box\W+(?:Section 1\W+)?Card 1 was not saved/)
  // The halt's own advice: Capture stays blocked while the photo is held, so it must not say to capture again.
  const advice = page.locator('.capture-halt-text')
  await expect(advice).not.toContainText(/capture it again/i)
  await expect(advice).toContainText('Retry saving')
  await expect(advice, 'the advice speaks of the store, not of what he must do').not.toContainText(/second position/i)
  await expect(resume, 'with a photo held, Resume is not the main button').not.toHaveClass(/bn-btn-primary/)
  await resume.click()
  await captureButton(page).click({ force: true })
  await page.waitForTimeout(800) // keep: a wrongly sent POST gets time to land
  expect(wire.posts()).toBe(1) // Resume and Capture released nothing
  await expect(unsaved(page).first()).toContainText(/Dispenser box\W+(?:Section 1\W+)?Card 1 was not saved/)
  await page.getByRole('button', { name: 'Retry saving' }).first().click()
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(2)
  await expect(unsaved(page)).toHaveCount(0)
})

/* A FULL DISK is named in words wherever the failed save is read: a restart frees no space. */
const FULL_DISK = {
  status: 507,
  code: 'disk_full',
  message: "The Mac's disk is full. Free some space, then check what was saved and try again.",
}

test('in Motion a full disk is named on the not-saved notice, which has no halt banner', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, slowThenQuick, (n) => n <= 2, FULL_DISK)
  await twoCards(page, wire)
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
  await expect(unsaved(page)).toContainText('Nothing after it was sent. The disk on the Mac is full. Free some space, then press Retry saving.')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
})

test('in Manual a full disk is named on the halt banner, and the notice does not say it twice', async ({ page }) => {
  await ready(page, true, true)
  await slowCapture(page, 300, () => true, FULL_DISK)
  await captureButton(page).click()
  const halt = page.locator('.capture-halt')
  await expect(halt).toContainText('Captures stopped — the disk on the Mac is full.')
  await expect(halt).toContainText(/free some space/i)
  // ONE FIRST STEP: the one filled press holds the keyboard, and the step is written once on the whole page.
  const primary = halt.locator('.bn-btn-primary')
  await expect.soft(primary, 'the stop offers more than one first step').toHaveCount(1)
  await expect.soft(primary, 'the first step is not Retry saving').toHaveText(/retry saving/i)
  await expect.soft(primary, 'the keyboard is on another press than the first step').toBeFocused()
  const told = await page.evaluate(() => document.body.innerText.match(/press\s+retry saving/gi)?.length ?? 0)
  expect.soft(told, '"press Retry saving" is written more than once').toBeLessThanOrEqual(1)
  await expect(unsaved(page)).toContainText('Nothing after it was sent.')
  await page.getByRole('button', { name: /^Resume captures/ }).click()
  await expect(halt).toHaveCount(0)
  await expect(unsaved(page), 'after Resume drops the banner, the notice still names the full disk').toContainText(
    'The disk on the Mac is full. Free some space, then press Retry saving.',
  )
})

/** The reason of each stop the dealer logged, read from the file Save trace writes. */
async function stopReasons(page: Page): Promise<string[]> {
  await page.locator('.capture-tuning > summary').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Save trace/ }).click()
  const file = JSON.parse(readFileSync(await (await download).path(), 'utf8')) as {
    dispenser: { entries: Array<{ event: string; detail?: string }> }
  }
  return file.dispenser.entries.filter((e) => e.event === 'stop').map((e) => e.detail ?? '')
}

for (const { name, reason, act } of [
  {
    name: 'leaving the tab',
    reason: 'hidden',
    act: (page: Page) =>
      page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
        document.dispatchEvent(new Event('visibilitychange'))
      }),
  },
  { name: 'pausing motion', reason: 'motion-off', act: (page: Page) => control(page, 'Pause motion (Space)').click() },
]) {
  test(`${name} stops dealing, and the last write is STOP`, async ({ page }) => {
    await ready(page, true, false, [[]]) // the START gets no answer, so the run is still dealing
    await control(page, 'Start dispenser').click()
    await expect(control(page, 'Stop dispenser')).toBeVisible()
    await expect.poll(() => writes(page)).toEqual(['MOTOR:START'])
    await act(page)
    await expect.poll(() => writes(page)).toEqual(['MOTOR:START', 'MOTOR:STOP'])
    expect(await stopReasons(page)).toEqual([reason])
  })
}

test('R11: a camera halt keeps its banner and Resume', async ({ page }) => {
  await ready(page, true, true)
  await slowCapture(page, 100)
  // the camera dies under the screen: the next capture has no frame to take
  await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('.capture-media')
    const stream = video?.srcObject as MediaStream | null
    for (const track of stream?.getTracks() ?? []) track.stop()
  })
  await captureButton(page).click({ force: true })
  await expect(page.getByText(/Captures stopped/i).first()).toBeVisible({ timeout: 8_000 })
  await expect(page.getByRole('button', { name: /^Resume captures/ })).toBeVisible()
})

/* A photograph already stored is refused by name (409 `photo_already_stored`). Sending the same frame again
 * can never work, so the screen keeps no frame for Retry saving and the next card can be shot. */
const alreadyStored = json(
  { error: { code: 'photo_already_stored', message: 'That photograph is already stored as Box 3, Card 7. Nothing was saved.' } },
  409,
)
/* The likely cause of the same picture twice: the camera stands still, asleep or with a stalled stream. */
const CAMERA_STOOD_STILL = /camera[^.]*\b(stopped|stalled|froze|frozen|asleep|slept|sleep|still)\b/i

for (const when of ['on the first send', 'on Retry saving']) {
  test(`a photo the store already holds is let go ${when}`, async ({ page }) => {
    await ready(page, true, true)
    let posts = 0
    await page.route(/\/capture$/, (route) => {
      posts += 1
      if (when === 'on Retry saving' && posts === 1) {
        return route.fulfill(json({ error: { code: 'capture_failed', message: 'The capture failed.' } }, 500))
      }
      if (posts > (when === 'on Retry saving' ? 2 : 1)) {
        return route.fulfill(json({
          box: 5, index: 1, key: '5/1', label: 'Box 5, Card 1', section: 1, card: 1, section_div: '1', new_box: false,
          created: true, photo: '/tmp/5-1.jpg', capture_id: null, place: { box_total: 1, located: true, label: 'Box 5, Card 1' },
        }, 201))
      }
      return route.fulfill(alreadyStored)
    })
    await captureButton(page).click()
    await expect.poll(() => posts).toBeGreaterThan(0)
    if (when === 'on Retry saving') {
      await expect(unsaved(page).first()).toBeVisible()
      await page.getByRole('button', { name: 'Retry saving' }).first().click()
    }
    await expect.soft(page.getByText(/Box 3, Card 7\b/).first(), 'the card that has the photograph is named').toBeVisible()
    await expect(unsaved(page), 'the frame is let go').toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Retry saving' })).toHaveCount(0)
    await expect
      .soft(page.locator('.capture-halt'), 'the stop does not say that the camera may have stopped')
      .toContainText(CAMERA_STOOD_STILL)

    // and the next card is shot, after Resume where the screen stopped captures
    const resume = page.getByRole('button', { name: /^Resume captures/ })
    if ((await resume.count()) > 0) await resume.click()
    const sent = posts
    await captureButton(page).click()
    await expect.poll(() => posts, 'the next photo is sent').toBe(sent + 1)
    await expect(unsaved(page)).toHaveCount(0)
    await expect(page.getByText(CAMERA_STOOD_STILL), 'a new saved card ends the word about the camera').toHaveCount(0)
  })
}

test('a dealt card whose photo the store already holds stops dealing as a card not photographed', async ({ page }) => {
  await ready(page, true)
  await page.route(/\/capture$/, (route) => route.fulfill(alreadyStored))
  await control(page, 'Start dispenser').click()
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  await cardLanded(page, 1)
  await page.evaluate((base) => {
    ;(window as unknown as { __scene: { base: number } }).__scene.base = base
  }, CARD)
  await expect(page.locator('.capture-halt'), 'scope: the refusal stopped captures').toContainText('Box 3, Card 7', {
    timeout: 8_000,
  })
  await expect(control(page, 'Start dispenser')).toBeVisible()
  // While the halt stands, Start's own reason is drawn; the stop sentence shows once captures are resumed.
  await page.getByRole('button', { name: /^Resume captures/ }).click()
  await expect
    .soft(page.getByText('Stopped: a photo was not saved.'), 'the store holds that photo, and the line says one was not saved')
    .toHaveCount(0)
  await expect(page.locator('.capture-controls').getByText('Stopped: a card was not photographed.')).toBeVisible()
})

test('R4: the not-saved notice says what was sent and what to press, with no mechanism word', async ({ page }) => {
  await held(page, (n) => n <= 2)
  const notice = unsaved(page)
  await expect(notice).toContainText(/Dispenser box\W+(?:Section 1\W+)?Card 1 was not saved/)
  await expect(notice).toContainText(/Nothing after it was sent/)
  await expect(notice).toContainText(/Retry saving/)
  await expect(notice).not.toContainText(/held here/i)
})

/* The box after S behind one saved card, as the store sends it: one card in section 1, none in the new one. */
const SPANS_AFTER_S = [{ ...SPAN, count: 1, end: 1 }, { ...SPAN, section: 2, start: 2, div: '2' }]
const BOX_AFTER_S = { ...BOX, sections: [1, 2], sections_detail: SPANS_AFTER_S, fill: 1, cards: 1, on_hand: 1, next_index: 2 }

/** Counts the requests a divider or an undo would send: `POST` and `DELETE /boxes/5/sections`, and
 *  any write to `/inventory/5/<n>`. Answers a POST with the box row after S (two sections). */
async function countWrites(page: Page): Promise<{ opened: () => number; closed: () => number; removed: () => number }> {
  let opened = 0
  let closed = 0
  let removed = 0
  await page.route(/\/boxes\/5\/sections/, (route) => {
    const method = route.request().method()
    if (method === 'POST') {
      opened += 1
      return route.fulfill(json(BOX_AFTER_S))
    }
    if (method === 'DELETE') {
      closed += 1
      return route.fulfill(json(BOX))
    }
    return route.fallback()
  })
  await page.route(/\/inventory\/5\/\d+/, (route) => {
    removed += 1
    return route.fulfill(json({ error: { code: 'refused', message: 'not under test' } }, 409))
  })
  return { opened: () => opened, closed: () => closed, removed: () => removed }
}

test('R5: while held, S and the Section button open no divider; after Retry both cards land in the divider section and S works', async ({ page }) => {
  let w!: Awaited<ReturnType<typeof countWrites>>
  const wire = await held(page, (n) => n <= 2, async () => {
    w = await countWrites(page)
    await page.keyboard.press('s') // the divider first: the held frames claim its section
    await expect.poll(w.opened, { timeout: 5_000 }).toBe(1)
  })
  await page.keyboard.press('s')
  await page.getByRole('button', { name: 'Section', exact: true }).click({ force: true })
  await page.waitForTimeout(800) // keep: a wrongly sent section POST gets time to land
  expect(w.opened()).toBe(1)
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  expect(wire.sections()).toEqual(['2', '2', '2', '2']) // every POST claims the divider's section, so the check can fail
  await expect(unsaved(page)).toHaveCount(0)
  await page.keyboard.press('s')
  await expect.poll(w.opened, { timeout: 5_000 }).toBe(2) // S works again
})

test('R7: while held, undo (divider and back) sends no request and the divider stays; after Retry the cards land in its section and undo works', async ({ page }) => {
  const w = await countWrites(page)
  await ready(page, true)
  // post 1 saves (card 0, a committed shot), posts 2 and 3 fail, later posts save
  const wire = await slowCapture(page, (n) => (n === 1 ? 100 : n <= 3 ? 1_500 : 150), (n) => n === 2 || n === 3)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1) // the screen photographs a card only once it has landed
  await sceneTo(page, CARD)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1) // card 0 is a committed shot
  wire.hold() // the failing saves stay out until card 2 is kept: the stub's clock does not slow with a throttled page
  await page.keyboard.press('s') // a divider after it
  await expect.poll(w.opened, { timeout: 5_000 }).toBe(1)
  // the divider is on screen, so card 1 is captured into it
  await expect(page.locator('.capture-section-slot .capture-row').first()).toContainText(/Section \d of 2/)
  await cardLanded(page, 2)
  await sceneTo(page, CARD - 40)
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(2) // card 1 after the divider, its save held
  await cardLanded(page, 3)
  await sceneTo(page, CARD) // card 2 follows as soon as it has landed: see `twoCards`
  await expect.poll(() => keptIds(page), { message: 'card 2 is photographed behind save 1' }).toBe(2)
  wire.release()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(3)
  await expect(unsaved(page)).toBeVisible()

  await page.keyboard.press('u') // undo the divider
  await page.locator('footer.capture-undo .capture-undo-row').first().click({ force: true }) // undo back
  await page.waitForTimeout(800) // keep: a wrongly sent undo gets time to land
  expect(w.closed() + w.removed()).toBe(0)
  await expect(page.locator('.capture-undo-note')).toContainText(/Retry saving first/)

  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(5)
  expect(wire.sections().slice(3)).toEqual(['2', '2']) // both held cards claim the divider's section
  await expect(unsaved(page)).toHaveCount(0)
  await page.keyboard.press('u')
  await expect.poll(() => w.closed() + w.removed(), { timeout: 5_000 }).toBeGreaterThan(0) // undo works again
})

for (const [width, height] of [[1440, 900], [820, 1100]] as const) {
  test(`R9: after a second save failure the one notice is uncovered and Retry saving is clickable at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height })
    const wire = await held(page, (n) => n <= 2)
    const notice = unsaved(page)
    const title = notice.getByText(/Dispenser box\W+(?:Section 1\W+)?Card 1 was not saved/)
    await expect(title).toBeVisible()
    const retry = page.getByRole('button', { name: 'Retry saving' })
    await expect(retry).toBeVisible()
    await retry.scrollIntoViewIfNeeded()
    // the topmost element at the centre of each is the thing itself, not a banner over it
    const covered = (locator: typeof title, within: string) =>
      locator.evaluate((el, sel) => {
        const box = el.getBoundingClientRect()
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return top === null || top.closest(sel) === null
      }, within)
    expect(await covered(title, '.capture-unsaved'), 'the title is covered').toBe(false)
    expect(await covered(retry, 'button'), 'Retry saving is covered').toBe(false)
    const fits = await retry.evaluate((el) => {
      const b = el.getBoundingClientRect()
      return b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth
    })
    expect(fits, 'Retry saving is clipped by the viewport').toBe(true)
    await expect(page.getByText(/check whether that card was recorded/i)).toHaveCount(0)
    await expect(page.getByText(/Captures stopped/i)).toHaveCount(0)
    await expect(notice).toContainText(/Nothing after it was sent\. Press Retry saving\./)
    await retry.click() // no force: nothing sits over it
    await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  })
}

test('R8: while held, another box and another section are refused and the claim stays put', async ({ page }) => {
  let w!: Awaited<ReturnType<typeof countWrites>>
  await held(page, (n) => n <= 2, async () => {
    w = await countWrites(page)
    await page.route(/\/boxes(\?.*)?$/, (r) => r.fulfill(json({ boxes: [{ ...BOX, sections_detail: SPANS_AFTER_S }, { ...BOX, box: 6, bid: 16, name: 'Other box' }] })))
    await page.keyboard.press('s')
    await expect.poll(w.opened, { timeout: 5_000 }).toBe(1)
  })
  const slot = page.locator('.capture-section-slot .capture-row').first()
  await expect(slot).toContainText(/Section \d of 2/)
  const claim = await slot.innerText()
  await page.keyboard.press('[') // another section, either way
  await page.keyboard.press(']')
  await page.keyboard.press('[')
  await page.keyboard.press('b') // another box
  const other = page.locator('.capture-opt').filter({ hasText: /Other box/ })
  if (await other.isVisible()) await other.click({ force: true })
  await page.waitForTimeout(600) // keep: a wrongly accepted pick gets time to show
  expect(await slot.innerText()).toBe(claim) // one `]` and two `[`: any accepted step would show
  await expect(page.locator('.capture-row').filter({ hasText: /Dispenser box/ }).first()).toBeVisible()
  await expect(page.locator('.capture-row').filter({ hasText: /Other box/ })).toHaveCount(0)
  await expect(page.getByText('Retry saving first').first()).toBeVisible()
  await expect(page.getByText(/Undid \d+ of \d+/), 'a refused press is counted as an undo that failed').toHaveCount(0)
})

test('R6: while held the Capture button is disabled; after a successful Retry Capture and Start are enabled again', async ({ page }) => {
  const wire = await held(page, (n) => n <= 2)
  await expect(captureButton(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(4)
  await expect(unsaved(page)).toHaveCount(0)
  await expect(captureButton(page)).toBeEnabled()
  await expect(control(page, 'Start dispenser')).toBeEnabled()
  await expect(page.getByText('Stopped: a photo was not saved.'), 'every photo is saved, and the line still says one was not').toHaveCount(0)
})

/* The owner's sitting: a baseline taken with a card on the stand reads each similar card as the
   empty stand, and the dealer stops after the first one. The stop must name the baseline there,
   not after three, because dealing never reaches three. */
/** Deal one card that crosses the lens and settles back onto the baseline: one no-card verdict,
 *  then the dealer's no-photo stop. */
async function dealOneEmptyStand(page: Page): Promise<void> {
  await ready(page, true)
  // arming on the bare stand has booked its one verdict, so the next one is the crossing's
  await expect(hudCount(page, 'empty'), 'the arm-time verdict').toHaveText('empty 1')
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await expect(control(page, 'Stop dispenser')).toBeVisible()

  // something crosses the lens and the scene settles back onto the baseline: one no-card verdict
  // and no photograph. The screen's own count says so, so a crossing it photographed fails here.
  await crossLens(page)
  await expect(hudCount(page, 'empty'), 'the crossing books one empty-stand verdict').toHaveText('empty 2')
  await expect(hudCount(page, 'fires'), 'the crossing is not photographed').toHaveText('fires 0')

  // The stop line comes 3 s (SAVE_WAIT_MS) after the dispenser's COMPLETE; the rest of this wait
  // is slack for a loaded runner. Slack cannot bring a stop line that a photograph has replaced
  // with "not saved", which is what the two counts above catch. The case limit leaves room for it.
  test.setTimeout(90_000)
  await expect(emptyStandWarn(page)).toBeVisible({ timeout: 30_000 })
  await expect(control(page, 'Start dispenser'), 'scope: the dealer has stopped').toBeVisible()
}
const emptyStandWarn = (page: Page) => page.locator('.capture-stage-warn[role="alert"]').filter({ hasText: 'empty stand' })

test('a dealing stop after one empty-stand settle offers Re-baseline, and gives no second cause', async ({ page }) => {
  await dealOneEmptyStand(page)
  const warn = emptyStandWarn(page)
  await expect(warn).toBeVisible()
  await expect.soft(page.getByText(/no photo came/), 'the dealer line gives another cause for the same stop').toHaveCount(0)
  // The warning reads across the video, not down it, at both widths.
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: 900 })
    await afterPaint(page)
    const share = await warn.evaluate((el) => el.querySelector('.capture-refused')!.clientWidth / el.clientWidth)
    expect.soft(share, `the warning's words take under half its width at ${width}`).toBeGreaterThan(0.5)
  }
  await warn.getByRole('button', { name: 'Re-baseline' }).click()
  await expect(warn).toHaveCount(0)
  expect(capturePosts).toBe(0)
})

/** How a run of no cards ends: the steps in it are safe to follow in their order. */
const OUT_OF_NONE = 'Out of cards after 0. Card on the stand? Pause motion, take it off, resume, then start.'

/* The false alarm the test above must not buy: arming on an empty stand books one empty-stand
   verdict, so a stop where nothing reached the lens (an empty tray) must not blame the baseline.
   Every push completes with no landing, so the run ends as an empty hopper. */
test('a dealing stop with nothing past the lens runs out of cards and offers no Re-baseline', async ({ page }) => {
  await ready(page, true)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  // six empty pushes, each a COMPLETE and then the wait for a landing; the cap is well above that
  // a card that lay there when motion was armed hides every push, so a run of none says what to do about one
  await expect(page.locator('.capture-controls').getByText(OUT_OF_NONE, { exact: true })).toBeVisible({ timeout: 30_000 })
  expect((await writes(page)).filter((w) => w === 'MOTOR:START')).toHaveLength(6)
  await expect(page.locator('.capture-stage-warn[role="alert"]').filter({ hasText: 'empty stand' })).toHaveCount(0)
})

/* A card that lay there when motion was armed is the baseline, so taking it off while motion is armed would
   photograph the empty stand. The line's steps, pressed in its order, must take no photo. */
test('with a card on the stand at arm time, following the run-of-none line in its order takes no photo', async ({ page }) => {
  test.setTimeout(90_000) // two runs of six empty pushes
  await ready(page, true)
  const wire = await slowCapture(page, 0) // a save succeeds, so a wrong photo does not halt the run before it is read
  const pause = control(page, 'Pause motion (Space)')
  const resume = control(page, 'Resume motion (Space)')
  const start = control(page, 'Start dispenser')
  const said = page.locator('.capture-dealer-said')
  // the card is laid while motion is paused, so motion is armed on it
  await pause.click()
  await sceneTo(page, CARD)
  await resume.click()
  await expect(hudCount(page, 'empty'), 'the card was not taken as the baseline').toHaveText('empty 1')
  await start.click()
  await expect(said).toHaveText(OUT_OF_NONE, { timeout: 30_000 })
  expect(wire.posts(), 'scope: the card under the baseline was photographed').toBe(0)

  await pause.click()
  await sceneTo(page, GAP_LUMA) // the card is taken off
  await resume.click()
  await expect(hudCount(page, 'empty'), 'the empty stand was not taken as the baseline').toHaveText('empty 1')
  await start.click()
  await expect(said).toHaveText(/^Dealing/)
  await expect(said).toHaveText(OUT_OF_NONE, { timeout: 30_000 })
  expect(wire.posts(), 'the empty stand was photographed').toBe(0)
})

/* The warning belongs to the dealt card's verdict, not to the stop line, which stands until the
   next Start. Re-baselining from the tuning panel books one arm-time verdict on the empty stand,
   and that must not bring the warning back. */
test('after the stop, a Re-baseline from the tuning panel does not bring the warning back', async ({ page }) => {
  await dealOneEmptyStand(page)
  const warn = page.locator('.capture-stage-warn[role="alert"]').filter({ hasText: 'empty stand' })
  await expect(warn).toBeVisible()
  const tuning = page.locator('details.capture-tuning')
  await tuning.locator('summary').click()
  await expect(tuning).toHaveAttribute('open', '')
  const empty = tuning.getByText(/^empty \d+$/)
  const before = Number((await empty.textContent())?.split(' ')[1])
  await tuning.getByRole('button', { name: /Re-baseline/ }).click()
  await expect(empty).toHaveText(`empty ${before + 1}`, { timeout: 5_000 }) // the arm-time verdict
  await page.waitForTimeout(500) // keep: a few diagnostics reports after that verdict
  await expect(warn).toHaveCount(0)
})

test('a connect with motion never armed can be saved: Save trace downloads the dispenser log', async ({ page }) => {
  await fakeBluetooth(page)
  await page.goto('/#/capture')
  await control(page, 'Connect Dispenser').click()
  await expect(control(page, 'Start dispenser')).toBeVisible()
  await page.locator('.capture-tuning > summary').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Save trace/ }).click()
  const file = JSON.parse(readFileSync(await (await download).path(), 'utf8')) as {
    frames: unknown[]
    dispenser: { entries: Array<{ event: string }> }
  }
  expect(file.frames).toEqual([])
  expect(file.dispenser.entries.map((e) => e.event)).toEqual(['connect', 'connected'])
})

/* WHY A PUSH GAVE NO PHOTO, read back from the saved trace: each push's part of the dispenser log says how far the
 * picture moved at most and what the camera made of it. */
test('the saved dispenser log says for each push how far the picture moved and what the camera made of it', async ({ page }) => {
  test.setTimeout(90_000)
  const after = (word: string, extra: Partial<Reply>): Reply[] => [{ word: 'MOTOR:CLEARED', at: 400, ...extra }, { word, at: 1_600 }]
  await ready(page, true, false, [
    after('MOTOR:END', { stirs: true }), // the empty stand, nudged and back
    [done(170)], // a card lands
    [done()], // nothing moves
    after('MOTOR:END', { shakes: true }), // the card on the stand, shaken
    gaveUp, gaveUp, gaveUp, gaveUp, gaveUp, gaveUp,
  ])
  await slowCapture(page, 0)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  const said = page.locator('.capture-dealer-said')
  await expect(said).toHaveText(/^Dealing/)
  await expect(said).not.toHaveText(/^Dealing/, { timeout: 45_000 })

  await page.locator('.capture-tuning > summary').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Save trace/ }).click()
  type Entry = Record<string, unknown> & { t: number; event: string; detail?: string }
  const file = JSON.parse(readFileSync(await (await download).path(), 'utf8')) as {
    events: Array<{ t: number; event: string }>
    dispenser: { entries: Entry[] }
  }
  const { entries } = file.dispenser
  const sent = entries.flatMap((e, i) => (e.event === 'sent' && e.detail === 'MOTOR:START' ? [i] : []))
  expect(sent.length, 'the run made fewer pushes than the four this reads').toBeGreaterThanOrEqual(4)
  const push = (n: number) => entries.slice(sent[n - 1], sent[n])
  const seen = (n: number) =>
    file.events.filter((e) => e.t >= (push(n)[0]?.t ?? 0) && e.t < (entries[sent[n] ?? entries.length]?.t ?? Infinity)).map((e) => e.event)
  // the scene did what this case says it did, by the camera's own verdicts
  expect(seen(1), 'push 1 is no nudge of the empty stand').toContain('suppressed:no-card')
  expect(seen(2), 'push 2 is no landing').toContain('fire')
  expect(seen(3), 'push 3 moved something').toEqual([])
  expect(seen(4), 'push 4 is no shake').toContain('suppressed:shake')

  /** The movement the log gives push `n`, in the entry that carries `verdict`, or null. */
  const movement = (n: number, verdict: RegExp): number | null => {
    for (const { t: _t, at: _at, ...rest } of push(n)) {
      if (!verdict.test(JSON.stringify(rest))) continue
      const numbers = [...JSON.stringify(Object.values(rest)).matchAll(/\d+(\.\d+)?/g)].map((m) => Number(m[0]))
      if (numbers.length > 0) return Math.max(...numbers)
    }
    return null
  }
  const baseline = movement(1, /baseline/i)
  const landed = movement(2, /landed/i)
  const still = movement(3, /no[-_ ]?movement/i)
  const shaken = movement(4, /shake/i)
  expect
    .soft({ baseline: baseline !== null, landed: landed !== null, still: still !== null, shaken: shaken !== null },
      'a push whose log entry holds no verdict with its movement')
    .toEqual({ baseline: true, landed: true, still: true, shaken: true })
  expect.soft((landed ?? 0) > (shaken ?? 0) && (shaken ?? 0) > (still ?? 0), `movement: landed ${landed}, shake ${shaken}, none ${still}`).toBe(true)
})

/* A STAND THAT DIFFERS FROM THE ARMED BASELINE is said in the open at a Start. The baseline may itself hold a card,
 * so the words claim none, and the line's own Re-baseline clears it. That button is off while the dispenser deals or a
 * Start waits, and the line says so: a press then could make a dealt card the empty picture. Those words do not make
 * the line taller, since it lies over the camera view. A baseline that the camera takes again by itself, after its
 * exposure steps, clears the line too. */
const STANDS = {
  empty: 'Start with empty on the stand does not ask to clear it',
  laid: 'Start with a card on the stand asks to clear it',
  taken: 'armed with a card on the stand, Start after it is taken off claims no card, and its Re-baseline clears the line',
  stepped: 'the line goes when the card is lifted as the exposure steps, and the camera takes the baseline again',
} as const
for (const [stand, title] of Object.entries(STANDS)) {
  test(title, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    // the push gets no reply: the 5 s of silence and the 1 s a stopped push is waited for must not end what is read here
    await stretchWaits(page, 1_000, 5_000)
    await ready(page, true, false, [[]])
    const wire = await slowCapture(page, 0)
    const start = control(page, 'Start dispenser')
    await expect(start).toBeEnabled({ timeout: 5_000 })
    await expect(hudCount(page, 'empty'), 'armed on the empty stand').toHaveText('empty 1')
    if (stand !== 'empty') {
      if (stand === 'stepped') {
        // a dim card: lifting it is no landing, which would clear the line by itself
        await page.evaluate(() => {
          ;(window as unknown as { __scene: { faint: number } }).__scene.faint = 61
        })
      } else await crossLens(page, CARD)
      await expect.poll(wire.posts, { message: 'the card laid by hand was not photographed' }).toBe(1)
    }
    if (stand === 'taken') {
      // the card lies there while the baseline is taken, as when motion is armed on it, and is then taken off
      await page.locator('.capture-tuning > summary').click()
      await page.locator('details.capture-tuning').getByRole('button', { name: /Re-baseline/ }).click()
      await expect(hudCount(page, 'empty'), 'the card was not taken as the baseline').toHaveText('empty 2')
      await crossLens(page)
      await expect.poll(wire.posts, { message: 'the card was not taken off the stand' }).toBe(2)
    }
    await start.click()
    const warn = page.locator('.capture-stage-warn[role="alert"]').filter({ hasText: /the stand/i })
    if (stand === 'empty') {
      await expect(page.locator('.capture-dealer-said')).toHaveText(/^Dealing/)
      await expect(warn).toHaveCount(0)
      return
    }
    // found by its press, not by its words, so a line that stops naming the stand still has its height and button read
    const line = page.locator('.capture-stage-warn[role="alert"]:not(.is-stacked)').filter({ has: page.getByRole('button', { name: 'Re-baseline' }) })
    await expect(line, 'nothing says the stand has changed').toBeVisible({ timeout: 5_000 })
    const again = line.getByRole('button', { name: 'Re-baseline' })
    const clear = 'Clear the stand, then press Re-baseline.'
    const waits = 'Stop the dispenser first.'
    await expect(again, 'the line can be pressed while the dispenser deals').toBeDisabled()
    await expect.soft(line, 'the line does not say why its button is off').toContainText(waits)
    // "press Re-baseline" waits for the stop, but the line still says at the Start what is wrong
    await expect.soft(line, 'the line does not name the stand while the dispenser deals').toContainText(/the stand/i)
    await expect.soft(line, 'the line claims a card the stand may not hold').not.toContainText(/card/i)
    const height = async () => {
      await afterPaint(page)
      return Math.round((await line.boundingBox())!.height)
    }
    await line.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))) // its entrance moves the box
    const dealing = await height()
    await control(page, 'Stop dispenser').click()
    if (stand === 'stepped') {
      await expect(again, 'the line stayed off after the dispenser stopped').toBeEnabled({ timeout: 5_000 })
      await expect(hudCount(page, 'uniform'), 'scope: a step was read before the card was lifted').toHaveText('uniform 0')
      // the card is lifted and the exposure steps in one draw: the stand is the armed one at a new gain
      await page.evaluate(() => {
        const scene = (window as unknown as { __scene: { faint: number; gain: number } }).__scene
        scene.faint = 0
        scene.gain = 1.9
      })
      await expect(hudCount(page, 'uniform'), 'the lifted card was not read as a step of the exposure').toHaveText('uniform 1')
      await expect(line, 'the line stayed after the camera took the baseline again').toHaveCount(0, { timeout: 5_000 })
      return
    }
    if (stand === 'laid') {
      // the stopped push has had no word yet, so a Start now waits for it; a second press takes it back
      await start.click()
      await expect(start).toHaveAttribute('data-busy', 'waiting', { timeout: 5_000 })
      await expect(again, 'the line can be pressed while a Start waits').toBeDisabled({ timeout: 2_000 })
      await expect.soft(line).toContainText(waits)
      await start.click()
      await expect(start).not.toHaveAttribute('data-busy', { timeout: 5_000 })
    }
    await expect(again, 'the line stayed off after the dispenser stopped').toBeEnabled({ timeout: 5_000 })
    await expect.soft(line, 'the line still says it waits').not.toContainText(waits)
    await expect.soft(line, 'the stopped line does not say what to do').toContainText(clear)
    await expect.soft(line, 'the stopped line claims a card the stand may not hold').not.toContainText(/card/i)
    expect.soft(dealing, 'the line is taller while the dispenser runs, over the camera view').toBe(await height())
    await again.click()
    await expect(line, 'the line stayed after its own Re-baseline').toHaveCount(0)
  })
}

test('the dispenser log is still there after leaving Capture and coming back', async ({ page }) => {
  await fakeBluetooth(page)
  await page.goto('/#/capture')
  await control(page, 'Connect Dispenser').click()
  await expect(control(page, 'Start dispenser')).toBeVisible()
  await page.goto('/#/inventory')
  await page.goto('/#/capture')
  await page.locator('.capture-tuning > summary').click()
  await expect(page.getByRole('button', { name: /Save trace/ })).toBeVisible()
})

for (const width of [1440, 820]) {
  test(`the tuning panel stays inside the camera column at ${width}, motion armed`, async ({ page }) => {
    await setViewport(page, { width, height: 1100 })
    await ready(page, false)
    await page.locator('.capture-tuning > summary').click()
    const body = page.locator('.capture-tuning-body')
    await expect(body).toBeVisible()
    await expect
      .poll(async () => {
        const foot = await page.locator('.capture-stage-foot').boundingBox()
        const panel = await body.boundingBox()
        if (foot === null || panel === null) return false
        return panel.x >= foot.x && panel.x + panel.width <= foot.x + foot.width
      })
      .toBe(true)
  })
}

/* A LOST CAMERA AND A SWALLOWED FIRE EACH LEAVE A WORD THAT STAYS. In motion mode no hand is on a button, so
 * the person feeds on unless the screen says stop. */
for (const event of ['ended', 'mute'] as const) {
  test(`with motion armed, a camera track that fires ${event} halts the run and names the camera`, async ({ page }) => {
    await ready(page, true)
    await expect(page.locator('.capture-halt')).toHaveCount(0)
    await page.evaluate(async (name) => {
      // The fake camera hands out one stream: this is the track the screen watches.
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      stream.getVideoTracks()[0]!.dispatchEvent(new Event(name))
    }, event)
    await expect(page.locator('.capture-halt'), 'nothing told the person to stop feeding').toContainText(/camera/i)
  })
}

test('a motion fire swallowed by a save still out leaves a warning that stays after the save', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, 100)
  wire.hold()
  const words = /passed|not (recorded|photographed|captured|taken)|missed/i
  const warned = page.getByText(words).filter({ visible: true })
  await sceneTo(page, CARD)
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1)
  await expect(warned).toHaveCount(0)
  await sceneTo(page, CARD - 40) // a second card, with the first still saving: the fire is dropped
  await expect.poll(() => warned.count(), { timeout: 8_000, message: 'the dropped card shows only in the tuning figures' }).toBeGreaterThan(0)
  wire.release()
  await expect.poll(wire.answered).toBe(1)
  await expect(warned.first()).toBeVisible()
  expect(wire.posts()).toBe(1)
})

/* ---- A held photo that Retry saving cannot send: a claim refusal comes back every time ---- */
test('a held photo refused for its claim names the reload way out, in the halt and after Close', async ({ page }) => {
  await ready(page, true, true)
  const wire = await slowCapture(page, 100, () => true, failedSave('variant_invalid'))
  wire.hold() // S is pressed while this save is out, so S waits on a card that will be refused
  await captureButton(page).click()
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1)
  await page.keyboard.press('s')
  wire.release()
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1)
  await expect(page.locator('.capture-halt-text'), 'the halt names no way out').toContainText('Reload the page')
  await expect(page.getByRole('button', { name: 'Retry saving' }), 'a send that cannot work is offered').toHaveCount(0)
  // The press says what it costs: the photo this page holds goes with the reload.
  const reload = page.getByRole('button', { name: 'Reload and Drop Photo' })
  await expect(reload, 'the way out does not say that it drops the photo').toBeVisible()
  await expect(reload, 'the keyboard is not on the way out').toBeFocused()
  await expect(page.locator('.capture-block'), 'a Setup block repeats the stop').toHaveCount(0)
  await expect(page.locator('p.capture-quiet:has(+ .capture-section-cell)'), 'the line under Section repeats the stop').toHaveCount(0)
  await expect(page.locator('.capture-section-note'), 'the note about the S asks for a send that cannot work').toContainText('cannot be sent')
  await expect(page.getByText(/press Retry saving/i), 'a photo that cannot be sent is told to be sent again').toHaveCount(0)
  const close = page.locator('.capture-halt').getByRole('button', { name: 'Close', exact: true })
  await expect(close, 'the stop offers no Close').toBeVisible()
  await expect(page.getByRole('button', { name: /^Resume captures/ }), 'a Resume that resumes nothing').toHaveCount(0)
  await close.click()
  await expect(unsaved(page), 'Close took the way out off the screen').toContainText('Reload the page')
  await expect(unsaved(page).getByRole('button', { name: 'Reload and Drop Photo' })).toBeVisible()
  await expect(page.getByText('A photo cannot be sent. Read the notice above.').first(), 'with the stop closed, Setup says why Capture is off').toBeAttached()
  await expect(page.getByText(/press Retry saving/i)).toHaveCount(0)
  /* The press asks by itself: iPhone and iPad Safari raise no question of their own before a reload. */
  let question = ''
  page.once('dialog', (dialog) => {
    question = dialog.type()
    void dialog.dismiss()
  })
  await unsaved(page).getByRole('button', { name: 'Reload and Drop Photo' }).click()
  await expect.poll(() => question, { message: 'the reload press did not ask by itself before it dropped the photo' }).toBe('confirm')
  let asked = ''
  page.once('dialog', (dialog) => {
    asked = dialog.message()
    void dialog.dismiss()
  })
  await page.evaluate(() => {
    window.location.hash = '#/inventory'
  })
  await expect.poll(() => asked, { message: 'leaving the screen asks nothing about the photo' }).toContain('cannot be sent')
})

test('two held photos that cannot be sent are both counted by the way out', async ({ page }) => {
  await ready(page, true)
  const wire = await slowCapture(page, slowThenQuick, () => true, failedSave('variant_invalid'))
  await twoCards(page, wire)
  await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
  await expect(unsaved(page)).toContainText('That drops both photos')
  await expect(page.locator('.capture-controls').getByText('A photo cannot be sent', { exact: true })).toBeVisible()
  await expect(page.locator('.capture-lamp-mode'), 'the chip reads a motion phase while captures wait').toContainText('Paused')
})

/* ---- an S that got no answer, and the card the dispenser brings after it ---- */
/** The dispenser started, and its first card photographed and saved. It is still dealing. */
async function firstDealt(page: Page, wire: Awaited<ReturnType<typeof slowCapture>>): Promise<void> {
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1)
  await sceneTo(page, CARD)
  await expect.poll(wire.answered, { timeout: 8_000 }).toBe(1)
}

async function stopDealing(page: Page): Promise<void> {
  await control(page, 'Stop dispenser').click()
  await expect(control(page, 'Start dispenser')).toBeEnabled({ timeout: 8_000 })
}

/** The stopped dispenser started again, and the card it deals put in front of the lens. */
async function dealAgain(page: Page, level: number): Promise<void> {
  const dealt = await page.evaluate(() => (window as unknown as { __completes: number }).__completes)
  await control(page, 'Start dispenser').click()
  await cardLanded(page, dealt + 1)
  await sceneTo(page, level)
}

test('an S with no answer while the dispenser is stopped: the card it deals next is not sent', async ({ page }) => {
  await ready(page, true)
  await page.route(/\/boxes\/5\/sections/, (route) => route.abort('connectionreset'))
  const wire = await slowCapture(page, 100)
  const note = page.locator('.capture-section-note')
  await firstDealt(page, wire)
  await stopDealing(page)
  await page.keyboard.press('s')
  await expect(note).toContainText('did not confirm')
  await dealAgain(page, CARD - 40)
  // The fire has its end: the card was sent, or the note says that it was not saved.
  await expect
    .poll(async () => wire.posts() === 2 || (await note.innerText()).includes('The next card was not saved'), { timeout: 8_000 })
    .toBe(true)
  expect.soft(wire.posts(), 'the card dealt behind the lost S was sent').toBe(1)
  await expect(note, 'the note does not say that the card was not saved').toContainText('The next card was not saved')
})

test('an S with no answer while the dispenser deals: a card fed by hand is sent, and the next dealt card waits', async ({
  page,
}) => {
  await ready(page, true)
  await page.route(/\/boxes\/5\/sections/, (route) => route.abort('connectionreset'))
  const wire = await slowCapture(page, 100)
  const note = page.locator('.capture-section-note')
  const warn = page.locator('.capture-stage-warn')
  await firstDealt(page, wire)
  await page.keyboard.press('s')
  await expect(note).toContainText('did not confirm')
  await stopDealing(page)
  await sceneTo(page, CARD - 40)
  await expect.poll(wire.answered, { timeout: 8_000, message: 'the card fed by hand was not sent' }).toBe(2)
  await expect(note, 'the note does not say where that card may be').toContainText('Cards saved since may be in the old section')

  await dealAgain(page, CARD - 80)
  await expect
    .poll(async () => wire.posts() === 3 || (await warn.allTextContents()).join(' ').includes('1 card passed'), {
      timeout: 8_000,
    })
    .toBe(true)
  expect(wire.posts(), 'the card dealt behind the lost S was sent').toBe(2)

  // A later S lands: the waiting card passed behind the first one, so no line puts it before S.
  await page.unroute(/\/boxes\/5\/sections/)
  await page.route(/\/boxes\/5\/sections/, (route) =>
    route.fulfill(json(BOX_AFTER_S)),
  )
  await page.keyboard.press('s')
  await expect(note).toContainText('from card')
  await expect(warn).toContainText('1 card passed')
  await expect(warn, 'the waiting card is counted in front of the divider').not.toContainText('passed before you pressed Section')
})

for (const answer of ['lost', 'given'] as const) {
  test(`the card dealt after an S whose answer is ${answer} ${answer === 'lost' ? 'waits, or is named with its section' : 'goes into the new section'}`, async ({ page }) => {
    await ready(page, true)
    await page.route(/\/boxes\/5\/sections/, (route) =>
      answer === 'lost'
        ? route.abort('connectionreset')
        : route.fulfill(json(BOX_AFTER_S)),
    )
    const wire = await slowCapture(page, 100)
    await firstDealt(page, wire)
    await page.keyboard.press('s')
    await expect(page.locator('.capture-section-note')).toContainText(answer === 'lost' ? 'did not confirm' : 'from card 1')
    await cardLanded(page, 2)
    await sceneTo(page, CARD - 40)
    if (answer === 'given') {
      await expect.poll(wire.answered, { timeout: 8_000 }).toBe(2)
      expect(wire.sections()[1]).toBe('2')
      return
    }
    const words = () =>
      page.locator('.capture-section-note, .capture-stage-warn').allTextContents().then((all) => all.join(' '))
    // The fire has its end: the card was answered for, or the screen says it was not saved.
    await expect
      .poll(async () => wire.answered() === 2 || /passed|not (saved|photographed|recorded)/i.test(await words()), { timeout: 8_000 })
      .toBe(true)
    await expect
      .poll(async () => wire.posts() === 1 || /Section 1\b/.test(await words()), {
        message: 'the card was saved behind the S, and the words speak only of the S',
      })
      .toBe(true)
  })
}

/* Only a dealt card is grabbed while a save is out, so only here can a camera stop stand over a held photo. */
async function cameraStopOverHeldPhoto(page: Page, code: string, word: string, fails: 'the grab' | 'the encode' = 'the grab') {
  await ready(page, true)
  const wire = await slowCapture(page, 100, () => true, failedSave(code))
  wire.hold()
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1)
  await sceneTo(page, CARD)
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1)
  await cardLanded(page, 2)
  // Card 2's frame waits, and fails after card 1 has been refused.
  await page.evaluate((what) => {
    const scope = window as unknown as { __dropGrab?: () => void }
    if (what === 'the encode') {
      // With no OffscreenCanvas the page encodes the frame, and its canvas then gives no JPEG.
      Object.defineProperty(window, 'OffscreenCanvas', { configurable: true, value: undefined })
      HTMLCanvasElement.prototype.toBlob = (done: BlobCallback) => {
        scope.__dropGrab = () => done(null)
      }
      return
    }
    window.createImageBitmap = (() =>
      new Promise((_, reject) => {
        scope.__dropGrab = () => reject(new Error('No frame.'))
      })) as typeof window.createImageBitmap
  }, fails)
  await sceneTo(page, CARD - 40)
  await expect.poll(() => page.evaluate(() => '__dropGrab' in window), { message: 'card 2 was not grabbed' }).toBe(true)
  wire.release()
  await expect(unsaved(page)).toContainText(word)
  await page.evaluate(() => (window as unknown as { __dropGrab: () => void }).__dropGrab())
  const stop = page.locator('.capture-halt')
  await expect(stop).toContainText(fails === 'the encode' ? 'could not be made into a photo' : 'no frame came from the camera')
  return stop.locator('.capture-halt-message').first()
}

test('a camera stop over a photo that cannot be sent names no resume', async ({ page }) => {
  const said = await cameraStopOverHeldPhoto(page, 'variant_invalid', 'cannot be sent')
  await expect(said, 'the stop names a resume there is none of').toHaveText('Set aside the card at the lens and check the camera feed.')
})

test('a camera stop over a held photo that can be sent asks for Retry saving before the next capture', async ({ page }) => {
  const said = await cameraStopOverHeldPhoto(page, 'capture_failed', 'Press Retry saving.')
  await expect.soft(said, 'the stop sends the person to a capture that is off').toHaveText(
    'The camera gave no photo. Press Retry saving, resume captures, then capture again.',
  )
  const stop = page.locator('.capture-halt')
  await expectRetrySavingFirst(stop, stop.getByRole('button', { name: /^Resume captures/ }))
})

test('an encode stop over a held photo holds Retry saving before Reload Page', async ({ page }) => {
  const said = await cameraStopOverHeldPhoto(page, 'capture_failed', 'Press Retry saving.', 'the encode')
  await expect.soft(said, 'the words send the person to a reload that drops the held photo').toContainText(
    'Press Retry saving first. Reload the page, then capture the card again.',
  )
  const stop = page.locator('.capture-halt')
  await expectRetrySavingFirst(stop, stop.getByRole('button', { name: 'Reload Page' }))
})

/* ---- S between two cards: only a card pressed before it can stop it ---- */
/** Card 1's save is held and S is pressed behind it. */
async function sectionBehindFirstCard(page: Page, wire: Awaited<ReturnType<typeof slowCapture>>) {
  wire.hold()
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await cardLanded(page, 1)
  await sceneTo(page, CARD)
  await expect.poll(wire.posts, { timeout: 8_000 }).toBe(1)
  await page.keyboard.press('s')
}

/** The same, and card 2 lands while S waits. */
async function sectionBetweenCards(page: Page, wire: Awaited<ReturnType<typeof slowCapture>>, beforeCard2?: () => Promise<void>) {
  await sectionBehindFirstCard(page, wire)
  await beforeCard2?.()
  await cardLanded(page, 2)
  await sceneTo(page, CARD - 40)
}

for (const behind of [true, false]) {
  const which = behind ? 'a card pressed behind an S that wrote nothing is neither sent nor held, and the viewfinder says so'
    : 'with no card behind the S, one that passes under the stop over a held photo goes after the S'
  test(which, async ({ page }) => {
    await ready(page, true)
    const writesMade = await countWrites(page)
    const wire = await slowCapture(page, slowThenQuick, (n) => n <= 2)
    if (behind) {
      await sectionBetweenCards(page, wire)
      await expect.poll(() => keptIds(page), { message: 'card 2 is photographed behind the S' }).toBe(2)
    } else await sectionBehindFirstCard(page, wire)
    wire.release()
    await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
    await expect(unsaved(page)).toBeVisible()
    if (behind) {
      await expect(page.locator('.capture-stage-warn'), 'card 2 is not named as unrecorded').toContainText('1 card passed')
      await expect(unsaved(page), 'card 2 is held, to be sent in front of the divider').not.toContainText('2 photos')
      await sceneTo(page, CARD)
    } else {
      await cardLanded(page, 2)
      await sceneTo(page, CARD - 40)
    }
    // One more card passes under the stop, which draws no banner over a held photo in motion mode.
    await expect(hudCount(page, 'fires')).toHaveText(behind ? 'fires 3' : 'fires 2')
    const note = page.locator('.capture-section-note')
    const waiting = behind ? '2 cards were not saved. Capture them after you press Section.' : 'The next card was not saved. Capture it after you press Section.'
    await expect.soft(note, 'the note leaves out a card that passed under the undrawn stop').toContainText(waiting)
    await expect.soft(page.locator('.capture-stage-warn'), 'the viewfinder counts fewer cards than the note').toContainText(
      behind ? '2 cards passed' : '1 card passed',
    )
    await page.getByRole('button', { name: 'Retry saving' }).click()
    await expect.poll(wire.answered, { timeout: 8_000 }).toBe(3)
    await expect(unsaved(page)).toHaveCount(0)
    await expect.soft(note, 'the retried stop dropped its card from the note').toContainText(waiting)
    const warn = page.locator('.capture-stage-warn')
    await expect(warn).toContainText(behind ? '2 cards passed' : '1 card passed')
    await expect(warn, 'the viewfinder does not end at the note that asks for those cards').toContainText('Do what the note under Section says.')
    expect(wire.posts()).toBe(3)
    expect(writesMade.opened()).toBe(0)
  })
}

test('a frame that fails on a card pressed after S does not drop the S', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window)
    window.createImageBitmap = (async (...args: Parameters<typeof real>) => {
      if ((window as unknown as { __failGrab?: boolean }).__failGrab === true) throw new Error('no frame')
      return real(...args)
    }) as typeof window.createImageBitmap
  })
  await ready(page, true)
  const writesMade = await countWrites(page)
  const wire = await slowCapture(page, 100)
  await sectionBetweenCards(page, wire, () =>
    page.evaluate(() => {
      ;(window as unknown as { __failGrab: boolean }).__failGrab = true
    }),
  )
  await expect(page.getByText(/Captures stopped/i).first()).toBeVisible({ timeout: 8_000 })
  wire.release()
  await expect.poll(writesMade.opened, { timeout: 8_000, message: 'the divider the hand placed was not written' }).toBe(1)
})

for (const behind of [true, false]) {
  test(`a lost card ahead of the S, with one ${behind ? 'behind it' : 'under the stop'}: both lines put the lost card and the S first`, async ({ page }) => {
    await ready(page, true)
    const writesMade = await countWrites(page)
    const wire = await slowCapture(page, 100, (n) => n <= 2, failedSave('section_gone')) // the save and its one retry
    if (behind) {
      await sectionBetweenCards(page, wire)
      await expect.poll(() => keptIds(page), { message: 'card 2 is photographed behind the S' }).toBe(2)
    } else await sectionBehindFirstCard(page, wire)
    wire.release()
    await expect.poll(wire.answered, { timeout: 10_000 }).toBe(2)
    if (!behind) {
      await expect(page.locator('.capture-halt')).toBeVisible()
      await cardLanded(page, 2)
      await sceneTo(page, CARD - 40)
      await expect(page.locator('.capture-halt-count')).toContainText('2 cards')
    }
    const note = page.locator('.capture-section-note')
    await expect.soft(note, 'under the stop the note leaves the card out').toContainText('The next card was not saved. Capture it after you press Section.')
    // Under the stop the banner is the one count. The lost card passed in front of the S, so it is not behind it.
    const stop = page.locator('.capture-halt')
    const order = '1 of them passed before you pressed Section. Feed that one first, then do what the note under Section says for the rest.'
    await expect.soft(stop.locator('.capture-halt-count'), 'the stop does not put the lost card and the S first').toContainText(order)
    await stop.getByRole('button', { name: 'Use the last section' }).click()
    await expect(stop).toHaveCount(0)
    await expect.soft(note, 'the answered stop miscounts the cards behind the S').toContainText(
      'The next card was not saved. Capture it after you press Section.',
    )
    const warn = page.locator('.capture-stage-warn')
    await expect(warn, 'the viewfinder does not put the lost card and the S first').toContainText(order)
    await expect(warn, 'the card can be fed before the lost one').not.toContainText('Press Section again first')
    expect(wire.posts(), 'card 2 was sent').toBe(2)
    expect(writesMade.opened()).toBe(0)
  })
}

/* ONE DEALT CARD, ONE ROW, through every small fault of the owner's two dispenser sittings. The fake device moves the
 * drawn stand itself as it replies, so no step here races the dealer's clock. */
const done = (lands?: number, at = 420): Reply => ({ word: 'MOTOR:COMPLETE', at, lands })
const gaveUp: Reply[] = [{ word: 'MOTOR:END', at: 500 }]
const SITTING: Reply[][] = [
  [done(170)],
  // CLEARED: the push that moved no card shakes the one on the stand, and the dispenser tries again by itself
  [{ word: 'MOTOR:CLEARED', at: 400, shakes: true }, done(110, 1_600)],
  gaveUp, // END in mid-stack
  [done(200)],
  [{ word: 'MOTOR:COMPLETE', at: 900, shakes: true }], // a COMPLETE with no card, and the stand shaken
  [done(130)],
  gaveUp,
  gaveUp,
  gaveUp,
  gaveUp,
  gaveUp,
  gaveUp,
]

test('a run that meets CLEARED, an END in mid-stack, a COMPLETE with no card and a shake ends with one row a card', async ({ page }) => {
  await ready(page, true, false, SITTING)
  const wire = await slowCapture(page, 0) // registered after `stubWire`, so it answers: every save succeeds
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  const said = page.locator('.capture-dealer-said')
  await expect(said).toHaveText(/^Dealing/)
  await expect(said).not.toHaveText(/^Dealing/, { timeout: 45_000 }) // the run is over, however it ended
  const pushes = (await writes(page)).filter((w) => w === 'MOTOR:START').length
  // one string, so a red names all three
  expect(`${await said.textContent()} | pushes ${pushes} | rows ${wire.posts()}`, 'the run did not end with one row a card')
    .toBe(`Out of cards after 4 | pushes ${SITTING.length} | rows 4`)
})

/* A PRESS IS NO SIGNAL FROM THE CAMERA. The press and the device's END come in one turn of the page, right after
 * Stop, so both are well inside the time the stopped push is still waited for. */
test('a Capture press after Stop with a push out counts no card when the device says END', async ({ page }) => {
  await ready(page, true, false, [[]])
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  const stop = await control(page, 'Stop dispenser').elementHandle()
  const shutter = await page.locator('.capture-shutter').elementHandle()
  await page.evaluate(
    async ([halt, press]) => {
      ;(halt as HTMLElement).click()
      await new Promise((drawn) => window.requestAnimationFrame(() => window.requestAnimationFrame(drawn)))
      ;(press as HTMLElement).click()
      ;(window as unknown as { __say: (word: string) => void }).__say('MOTOR:END')
    },
    [stop, shutter],
  )
  await expect(page.locator('.capture-dealer-said')).toHaveText('Stopped after 0 cards')
  expect(capturePosts).toBe(0)
})

/* MOVEMENT TOO SMALL TO BE A LANDING, ONTO THE SAME PICTURE, proves no card only when nothing was pushed. After a
 * push's COMPLETE it may be a card, so nothing is pushed on it. */
test('a push that only jolts the card on the stand ends in the no-photo stop, not in another push', async ({ page }) => {
  await ready(page, true, false, [[done(170)], [{ word: 'MOTOR:COMPLETE', at: 420, jolts: true }], gaveUp, gaveUp, gaveUp])
  const wire = await slowCapture(page, 0)
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  const said = page.locator('.capture-dealer-said')
  await expect(said).toHaveText(/^Dealing/)
  await expect(said).not.toHaveText(/^Dealing/, { timeout: 30_000 }) // the run is over, however it ended
  const pushes = (await writes(page)).filter((w) => w === 'MOTOR:START').length
  expect(`${await said.textContent()} | pushes ${pushes} | rows ${wire.posts()}`, 'a card was pushed on top of what may be a card')
    .toBe('Stopped: no photo came after the last card. Check the tray. | pushes 2 | rows 1')
})

/* THE CAMERA'S EXPOSURE IS NO CARD. It steps 1.4x over the card on the stand as a push that moved none is answered.
 * The card stays at 110, so the step clips no band. */
for (const word of ['MOTOR:END', 'MOTOR:COMPLETE']) {
  test(`an exposure step during an empty push that ends in ${word} counts no card`, async ({ page }) => {
    await ready(page, true, false, [[done(110)], [{ word, at: 500, exposes: 1.4 }], gaveUp, gaveUp, gaveUp, gaveUp, gaveUp])
    const wire = await slowCapture(page, 0)
    const start = control(page, 'Start dispenser')
    await expect(start).toBeEnabled({ timeout: 5_000 })
    await start.click()
    const said = page.locator('.capture-dealer-said')
    await expect(said).toHaveText(/^Dealing/)
    await expect(said).not.toHaveText(/^Dealing/, { timeout: 30_000 }) // the run is over, however it ended
    const pushes = (await writes(page)).filter((w) => w === 'MOTOR:START').length
    expect(`${await said.textContent()} | pushes ${pushes} | rows ${wire.posts()}`, 'the exposure step was taken for a card')
      .toBe('Out of cards after 1 | pushes 7 | rows 1')
  })
}
